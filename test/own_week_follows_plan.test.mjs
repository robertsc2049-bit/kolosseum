// A self-coached athlete's saved week follows their plan the way the generated
// programme does: the meet peak, the sessions a phase allows, recovery beyond
// them (coach review, 2026-12-09).
import assert from "node:assert/strict";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";
import { progressionPrescription, sessionEase, startingLoadForEffort } from "../dist/src/api/athlete_loading_rules.js";
import { daysReordered, firstWeekBackProgram, ownTrainingProgram, ownTrainingStampFor, readWeekDose } from "../dist/src/api/athlete_training_week.js";
import { localClock, utcOffsetMinutes } from "../dist/src/api/local_day.js";
import { applyMatchWeek } from "../dist/src/api/match_week.js";

const generated = (activity, level, cycle) => phase4AssembleProgram({ activity_id: activity, experience_level: level, training_cycle: cycle }, { constraints: { constraints_version: "1.0.0" } }).program;

// The starter week as the app saves it: the sport's building week.
function starter(activity, level, days, buildPhase) {
  return {
    week_id: "training_week_test", lighter_every_fourth: false, saved_at: "2026-12-09T00:00:00Z",
    days: Array.from({ length: days }, (_, slot) => {
      const program = generated(activity, level, { macro_phase: buildPhase, meso_week: 2, days_per_week: days, session_slot: slot });
      return { items: program.planned_items.map((x) => ({
        exercise_id: x.exercise_id, sets: x.sets, reps: x.reps,
        dose: readWeekDose({
          intensity: x.intensity, rest_seconds: x.rest_seconds,
          ...(x.distance_value ? { distance_m: x.distance_value } : {}), ...(x.duration_seconds ? { duration_seconds: x.duration_seconds } : {}),
          ...(x.group_id ? { group: { group_id: x.group_id, group_type: x.group_type, ...(x.group_time_cap_seconds ? { time_cap_seconds: x.group_time_cap_seconds } : {}) } } : {}),
          ...(level !== "beginner" && program.training_cycle.lighter_repeat ? { repeat: true } : {})
        }, x.exercise_id)
      })) };
    })
  };
}

// One calendar week of sessions from the saved week.
function weekOf(activity, level, days, buildPhase, phase, meso_week, sessions = days) {
  const week = starter(activity, level, days, buildPhase);
  let trained = 0;
  return Array.from({ length: sessions }, (_, session_slot) => {
    const cycle = { macro_phase: phase, meso_week, days_per_week: days, session_slot };
    const stamp = ownTrainingStampFor(week, trained, cycle);
    if (!stamp.recovery && !stamp.extra) trained += 1;
    const base = generated(activity, level, cycle);
    return { stamp, base, items: ownTrainingProgram(base, week, stamp, cycle, level, activity).planned_items };
  });
}
const sets = (items) => items.reduce((n, x) => n + x.sets, 0);
const ids = (items) => items.map((x) => x.exercise_id);

test("a pro powerlifter's saved week peaks with the generated programme's singles and sets", () => {
  const peak = weekOf("powerlifting", "pro", 3, "intensification", "peak", 3);
  for (const day of peak) assert.deepEqual(day.items.map((x) => [x.exercise_id, x.sets, x.reps, x.intensity]), day.base.planned_items.map((x) => [x.exercise_id, x.sets, x.reps, x.intensity]));
  const squat = peak[0].items.find((x) => x.exercise_id === "back_squat");
  assert.deepEqual([squat.sets, squat.reps, squat.intensity.value], [3, 1, 95]);
});

test("a cyclist's saved 6-day week trains legs twice in race week, then recovers", () => {
  const taper = weekOf("cycling", "pro", 6, "build", "taper", 1);
  assert.deepEqual(taper.map((d) => d.stamp.recovery === true), [false, false, true, true, true, true]);
  for (const day of taper.slice(2)) {
    assert.ok(!ids(day.items).some((id) => /squat|deadlift|lunge|jump|thrust/u.test(id)), ids(day.items).join(", "));
    assert.ok(day.items.length <= 4 && day.items.every((x) => x.sets <= 2));
  }
});

test("a rugby player's saved 4-day week in season is two sessions, one lighter extra, then recovery - and the days still come round in turn", () => {
  const season = weekOf("rugby_union", "pro", 4, "pre_season", "in_season", 2);
  assert.deepEqual(season.map((d) => (d.stamp.recovery ? "recovery" : d.stamp.extra ? "extra" : d.stamp.day_number)), [1, 2, "extra", "recovery"]);
  const week = starter("rugby_union", "pro", 4, "pre_season");
  assert.equal(ownTrainingStampFor(week, 2, { macro_phase: "in_season", meso_week: 3, days_per_week: 4, session_slot: 0 }).day_number, 3);
});

test("a 4th session on a 3-day week is recovery, not Day 1 again", () => {
  const four = weekOf("powerlifting", "amateur", 3, "intensification", "accumulation", 2, 4);
  assert.equal(four[3].stamp.recovery, true);
  assert.ok(!ids(four[3].items).some((id) => /squat|deadlift/u.test(id)));
});

test("an Olympic weightlifter on one day a week recovers with easy work, not the snatch and front squat again", () => {
  const extra = weekOf("olympic_weightlifting", "amateur", 1, "intensification", "accumulation", 2, 2)[1];
  assert.equal(extra.stamp.recovery, true);
  assert.ok(!ids(extra.items).some((id) => /snatch|clean|jerk|squat|deadlift/u.test(id)), ids(extra.items).join(", "));
});

test("a strongman's recovery session has no yoke or farmer's walk, and a cricketer's no medicine ball throws", () => {
  for (const [activity, phase] of [["strongman", "transition"], ["cricket", "transition"], ["athletics", "taper"], ["tennis", "transition"]]) {
    for (const level of ["beginner", "amateur", "pro"]) {
      for (let slot = 2; slot < 5; slot++) {
        const program = generated(activity, level, { macro_phase: phase, meso_week: 1, days_per_week: 5, session_slot: slot });
        assert.ok(!ids(program.planned_items).some((id) => /yoke|farmer|carry|medicine_ball|hip_thrust/u.test(id)), `${activity} ${level}: ${ids(program.planned_items)}`);
      }
    }
  }
});

test("a boxer's 6-day fight week doesn't add up to more pressing and pulling than the build", () => {
  const pattern = /press|push_up|row|pull|chin|dip/u;
  for (const level of ["amateur", "pro"]) {
    const upper = (week) => week.reduce((n, d) => n + sets(d.items.filter((x) => pattern.test(x.exercise_id) && !/pressdown|pallof|face_pull/u.test(x.exercise_id))), 0);
    assert.ok(upper(weekOf("boxing", level, 6, "build", "taper", 1)) <= upper(weekOf("boxing", level, 6, "build", "build", 2)));
  }
});

test("a starter week keeps its jumps, and snatch pulls over the snatch max", () => {
  assert.deepEqual(readWeekDose({ intensity: { type: "bodyweight" }, rest_seconds: 120 }, "countermovement_jump"), { intensity: { type: "bodyweight" }, rest_seconds: 120 });
  assert.equal(readWeekDose({ intensity: { type: "percent_1rm", value: 105 }, rest_seconds: 150 }, "snatch_pull").intensity.value, 105);
  assert.equal(readWeekDose({ intensity: { type: "percent_1rm", value: 105 }, rest_seconds: 150 }, "back_squat"), undefined);
  const volleyball = weekOf("volleyball", "amateur", 3, "pre_season", "pre_season", 2);
  for (const day of volleyball) assert.deepEqual(ids(day.items), ids(day.base.planned_items));
});

test("a CrossFit athlete who swaps the middle movement of an AMRAP keeps it in the AMRAP", () => {
  const week = starter("crossfit", "amateur", 3, "build");
  const day = week.days.findIndex((d) => d.items.filter((x) => x.dose?.group?.group_type === "amrap").length >= 3);
  const middle = week.days[day].items.findIndex((x) => x.dose?.group) + 1;
  week.days[day].items[middle] = { exercise_id: "push_up", sets: 1, reps: 10 };
  const items = ownTrainingProgram({}, week, { week_id: week.week_id, day_number: day + 1, days_total: 3, week_number: 1, lighter: false }, null, "amateur", "crossfit").planned_items;
  assert.equal(items[middle].group_type, "amrap");
  assert.equal(items[middle + 1].group_type, "amrap");
});

test("a beginner squatting 40 kg is never asked for more in an easier week", () => {
  const made40 = [{ sets: [{ reps: 5, load: 40, unit: "kg" }, { reps: 5, load: 40, unit: "kg" }] }];
  const next = (session) => { const p = progressionPrescription(made40, 5, 2.5, "kg", sessionEase(session)); return [p.basis, p.value]; };
  assert.deepEqual(next({ macro_phase: "accumulation", meso_week: 2 }), ["progress", 42.5]);
  assert.deepEqual(next({ macro_phase: "accumulation", meso_week: 4 }), ["easy", 35]);
  assert.deepEqual(next({ macro_phase: "accumulation", meso_week: 2, recovery: true }), ["easy", 35]);
  assert.deepEqual(next({ macro_phase: "taper", meso_week: 4 }), ["easy", 40]);
  assert.deepEqual(next({ macro_phase: "build", meso_week: 2, lighterWeek: true }), ["easy", 40]);
  const bar = [{ sets: [{ reps: 8, load: 20, unit: "kg" }] }];
  assert.equal(progressionPrescription(bar, 8, 1.25, "kg", "reduce").value, 20, "never under an empty bar");
  assert.deepEqual(startingLoadForEffort([{ sets: [{ reps: 8, load: 100, unit: "kg" }] }], null, "kg", "reduce"), { value: 90, unit: "kg", basis: "easy" });
});

test("a powerlifter's day before the meet has no bench; a boxer's day before a fight keeps a light primer; nobody trains on the day", () => {
  const patterns = { paused_bench_press: "horizontal_push", barbell_row: "horizontal_pull", front_plank: "core_anti_extension", back_squat: "squat" };
  const session = Object.keys(patterns).map((exercise_id) => ({ exercise_id, sets: 3, reps: 5, intensity: { type: "rpe", value: 7 } }));
  const on = (context) => ids(applyMatchWeek(session, { match_date: "2026-12-12", label: "Competition", competition: true, ...context }, (id) => patterns[id]));
  assert.deepEqual(on({ role: "day_before", meet: true }), ["front_plank"]);
  assert.deepEqual(on({ role: "day_before" }), ["paused_bench_press", "barbell_row", "front_plank"]);
  assert.deepEqual(on({ role: "match_day" }), []);
});

test("Sunday 8pm in New York is still Sunday, not Monday's new training week", () => {
  const offset = utcOffsetMinutes({ headers: { "x-kolosseum-utc-offset": "-300" } });
  assert.equal(localClock(new Date("2026-12-14T01:00:00Z"), offset).toISOString().slice(0, 10), "2026-12-13");
  for (const bad of [undefined, "", "abc", "9000", "900"]) assert.equal(utcOffsetMinutes({ headers: { "x-kolosseum-utc-offset": bad } }), 0);
});

test("the week of the meet is light at every level: no heavy singles two days out, two sessions, then recovery", () => {
  for (const activity of ["powerlifting", "olympic_weightlifting", "strongman", "street_lifting", "grip_sport"]) {
    for (const level of ["beginner", "amateur", "pro"]) {
      const meet = weekOf(activity, level, 4, "intensification", "peak", 4);
      assert.deepEqual(meet.map((d) => d.stamp.recovery === true), [false, false, true, true], `${activity} ${level}`);
      for (const day of meet) for (const items of [day.items, day.base.planned_items]) for (const x of items) {
        const label = `${activity} ${level} ${x.exercise_id} ${x.sets}x${x.reps} ${JSON.stringify(x.intensity)}`;
        assert.ok(x.sets <= 3, label);
        if (x.intensity.type === "percent_1rm") assert.ok(x.intensity.value <= (/_pull$|^snatch_grip_deadlift$/u.test(x.exercise_id) ? 90 : 80), label);
        if (x.intensity.type === "rpe") assert.ok(x.intensity.value <= 7, label);
      }
    }
  }
  const squat = weekOf("powerlifting", "pro", 3, "intensification", "peak", 4)[0].items.find((x) => x.exercise_id === "back_squat");
  assert.deepEqual([squat.sets, squat.reps, squat.intensity.value], [2, 1, 80]);
});

test("180 kg singles at a meet don't become 5x5 at 180 in the next block", () => {
  const did = (target, reps, load) => [{ target, sets: Array(3).fill({ reps, load, unit: "kg" }) }];
  const next = (history, reps, ease) => { const p = progressionPrescription(history, reps, 2.5, "kg", ease); return [p.basis, p.value]; };
  assert.deepEqual(next(did(1, 1, 180), 5), ["more_reps", 147.5]);
  assert.deepEqual(next(did(5, 5, 100), 7), ["more_reps", 90]);
  assert.deepEqual(next(did(5, 5, 100), 3), ["progress", 102.5], "fewer reps goes up one step, not to a heavy triple");
  assert.deepEqual(next(did(8, 8, 100), 8), ["progress", 102.5]);
  assert.deepEqual(next(did(1, 5, 100), 5), ["progress", 102.5], "they did 5s already");
  assert.deepEqual(startingLoadForEffort(did(1, 1, 180), null, "kg", null, 5), { value: 147.5, unit: "kg", basis: "more_reps" });
  // Two sessions of made triples aren't two sessions short of 5.
  assert.equal(next([...did(3, 3, 120), ...did(3, 3, 120)], 5)[0], "more_reps");
});

test("a pro boxer's first week back has a deload week's sets at an easy first week's effort", () => {
  const week = starter("boxing", "pro", 3, "build");
  const cycle = { macro_phase: "build", meso_week: 4, days_per_week: 3, session_slot: 0 };
  const stamp = ownTrainingStampFor(week, 0, cycle);
  const items = (build, meso_week) => build({}, week, stamp, { ...cycle, meso_week }, "pro", "boxing").planned_items;
  const back = items(firstWeekBackProgram, 4);
  assert.deepEqual(back.map((x) => x.sets), items(ownTrainingProgram, 4).map((x) => x.sets));
  assert.deepEqual(back.map((x) => x.intensity), items(ownTrainingProgram, 1).map((x) => x.intensity));
  assert.ok(sets(back) < sets(items(ownTrainingProgram, 1)) - back.length / 2, "more than a token cut");
});

test("a lifter's 5/3/1 ramp to a 120 kg single doesn't make the next 5x5 120 kg", () => {
  // Set by set: no one target, each set its own reps.
  const ramp = { sets: [{ reps: 5, load: 100, unit: "kg" }, { reps: 3, load: 110, unit: "kg" }, { reps: 1, load: 120, unit: "kg" }] };
  const next = progressionPrescription([ramp], 5, 2.5, "kg");
  assert.equal(next.basis, "more_reps");
  assert.ok(next.value <= 100, `5s from a 5/3/1 ramp: ${next.value} kg`);
  assert.ok(progressionPrescription([ramp, ramp], 5, 2.5, "kg").value <= 100, "nor after two ramps");
  assert.ok(startingLoadForEffort([ramp], null, "kg", null, 5).value <= 100);
  // A ramp of 5s that ended in a heavier 5 still progresses from it.
  const fives = { sets: [{ reps: 5, load: 100, unit: "kg" }, { reps: 5, load: 110, unit: "kg" }] };
  assert.deepEqual([progressionPrescription([fives], 5, 2.5, "kg").basis, progressionPrescription([fives], 5, 2.5, "kg").value], ["progress", 112.5]);
});

test("a HYROX athlete back from 5 weeks off in their taper, or a rugby player in the transition, still gets fewer sets", () => {
  for (const [activity, phase, build] of [["hyrox", "taper", "build"], ["rugby_union", "transition", "off_season"], ["athletics", "taper", "build"]]) {
    for (const level of ["beginner", "amateur", "pro"]) {
      const week = starter(activity, level, 3, build);
      const cycle = { macro_phase: phase, meso_week: 4, days_per_week: 3, session_slot: 0 };
      const stamp = ownTrainingStampFor(week, 0, cycle);
      const back = firstWeekBackProgram({}, week, stamp, cycle, level, activity).planned_items;
      const ordinary = ownTrainingProgram({}, week, stamp, { ...cycle, meso_week: 1 }, level, activity).planned_items;
      const counted = (items) => sets(items.filter((x) => x.group_type === "straight" || x.group_type === "superset"));
      assert.ok(counted(back) < counted(ordinary), `${activity} ${level} ${phase}: ${counted(back)} sets back, ${counted(ordinary)} ordinary`);
    }
  }
});

test("swapping Wednesday's row keeps a lifter's place in the week; moving Monday's squats to Friday starts again at Day 1", () => {
  const day = (...ids) => ({ items: ids.map((exercise_id) => ({ exercise_id })) });
  const before = [day("back_squat", "leg_press"), day("bench_press", "barbell_row"), day("deadlift", "pull_up")];
  assert.equal(daysReordered(before, [day("back_squat", "leg_press"), day("bench_press", "dumbbell_row"), day("deadlift", "pull_up")]), false);
  assert.equal(daysReordered(before, [day("deadlift", "pull_up"), day("bench_press", "barbell_row"), day("back_squat", "leg_press")]), true);
  assert.equal(daysReordered(before, [day("front_squat"), day("incline_bench_press"), day("trap_bar_deadlift")]), false, "all new exercises");
  // Monday's leg press becomes the pull-up Friday already has: still Monday.
  assert.equal(daysReordered(before, [day("back_squat", "pull_up"), day("bench_press", "barbell_row"), day("deadlift", "pull_up")]), false, "one swap to another day's exercise");
  assert.equal(daysReordered([day("back_squat", "bench_press"), day("back_squat", "overhead_press", "chin_up")],
    [day("back_squat", "overhead_press"), day("back_squat", "overhead_press", "chin_up")]), false, "one of two swapped");
});
