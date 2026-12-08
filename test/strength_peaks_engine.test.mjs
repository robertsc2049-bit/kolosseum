// DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts,
// deterministic checks, and developer handover standards. Do not introduce hidden defaults,
// broad discovery, or unreviewed boundary changes.

// Strength-sport peaks and effort caps (hostile coach review, 2026-12-04).
// A meet peak rehearses the competition lifts as heavy singles instead of
// doubles at 90%; accumulation never asks for RPE 9; only the competition
// work goes past RPE 8 once the block gets heavy. Beginners are unchanged.

import test from "node:test";
import assert from "node:assert/strict";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

function session(activity, level, phase, week, slot) {
  const r = phase4AssembleProgram(
    { activity_id: activity, experience_level: level, training_cycle: { macro_phase: phase, meso_week: week, days_per_week: 3, session_slot: slot } },
    { constraints: { constraints_version: "1.0.0" } }
  );
  assert.equal(r.ok, true, JSON.stringify(r.failure_token ?? r).slice(0, 200));
  return r.program.planned_items;
}
const item = (items, id) => items.find((x) => x.exercise_id === id);
const dose = (x) => [x.sets, x.reps, x.intensity.type === "rpe" ? `rpe${x.intensity.value}` : x.intensity.value];

test("a pro powerlifter three weeks out squats, benches and pulls heavy singles at 92.5-95%, not doubles at 90%", () => {
  assert.deepEqual(dose(item(session("powerlifting", "pro", "peak", 2, 0), "back_squat")), [3, 1, 92.5]);
  assert.deepEqual(dose(item(session("powerlifting", "pro", "peak", 3, 0), "back_squat")), [3, 1, 95]);
  assert.deepEqual(dose(item(session("powerlifting", "pro", "peak", 3, 1), "paused_bench_press")), [3, 1, 95]);
  assert.deepEqual(dose(item(session("powerlifting", "pro", "peak", 3, 2), "deadlift")), [3, 1, 95]);
  // The squat day's bench is the lighter variation, not a second set of singles; rows drop to RPE 8.
  const d1 = session("powerlifting", "pro", "peak", 3, 0);
  assert.ok(item(d1, "paused_bench_press").reps > 1);
  assert.deepEqual(dose(item(d1, "barbell_row")), [3, 8, "rpe8"]);
});

test("an amateur powerlifter's peak is singles too, a notch lighter than a pro's", () => {
  assert.deepEqual(dose(item(session("powerlifting", "amateur", "peak", 2, 0), "back_squat")), [3, 1, 87.5]);
});

test("a pro weightlifter's peak is singles on the snatch and the clean and jerk, then single jerks, at 90%", () => {
  assert.deepEqual(dose(item(session("olympic_weightlifting", "pro", "peak", 3, 0), "snatch")), [5, 1, 90]);
  const d2 = session("olympic_weightlifting", "pro", "peak", 3, 1);
  assert.deepEqual(dose(item(d2, "clean_and_jerk")), [5, 1, 90]);
  assert.deepEqual(dose(item(d2, "split_jerk")), [4, 1, 90]);
});

test("a pro strongman peaks with deadlift and log singles; their front squat stays sets of 4", () => {
  const d1 = session("strongman", "pro", "peak", 3, 0);
  assert.deepEqual(dose(item(d1, "deadlift")), [3, 1, 95]);
  assert.deepEqual(dose(item(d1, "strongman_log_press")), [3, 1, 93]);
  assert.equal(item(session("strongman", "pro", "peak", 3, 2), "front_squat").reps, 4);
});

test("pro accumulation never asks for RPE 9: grippers, weighted pulls and strongman events stop at RPE 8", () => {
  const all = [
    ...session("grip_sport", "pro", "accumulation", 3, 0), ...session("grip_sport", "pro", "accumulation", 3, 1),
    ...session("street_lifting", "pro", "accumulation", 3, 0), ...session("street_lifting", "pro", "accumulation", 3, 1),
    ...session("strongman", "pro", "accumulation", 3, 1)
  ];
  const over = all.filter((x) => x.intensity.type === "rpe" && x.intensity.value > 8).map((x) => x.exercise_id);
  assert.deepEqual(over, []);
});

test("pro intensification keeps RPE 9 for the day's first lift only", () => {
  const d1 = session("grip_sport", "pro", "intensification", 2, 0);
  assert.deepEqual(dose(item(d1, "gripper_close")), [4, 5, "rpe9"]);
  assert.equal(item(d1, "axle_deadlift").intensity.value, 8);
  assert.equal(item(session("strongman", "pro", "intensification", 2, 0), "barbell_row").intensity.value, 8);
});

test("a street lifter's peak is pull-up and dip singles, and a mock meet day of squat, pull-up and dip singles", () => {
  assert.deepEqual(dose(item(session("street_lifting", "pro", "peak", 3, 0), "pull_up")), [3, 1, "rpe9"]);
  const d3 = session("street_lifting", "pro", "peak", 3, 2);
  assert.deepEqual(["back_squat", "pull_up", "dip"].map((id) => item(d3, id).reps), [1, 1, 1]);
});

test("a grip athlete's peak is 3 single attempts on the day's event, everything else RPE 8", () => {
  const d1 = session("grip_sport", "pro", "peak", 3, 0);
  assert.deepEqual(dose(item(d1, "gripper_close")), [3, 1, "rpe9"]);
  assert.ok(d1.slice(1).every((x) => x.intensity.type !== "rpe" || x.intensity.value <= 8));
});

test("general strength has no meet: its peak gets heavier sets of 5, never singles, and intensification drops to 6 reps", () => {
  const peak = session("general_strength", "pro", "peak", 2, 0);
  assert.deepEqual(dose(item(peak, "back_squat")), [4, 5, "rpe9"]);
  assert.ok(peak.every((x) => x.reps !== 1));
  assert.equal(item(session("general_strength", "pro", "intensification", 2, 0), "back_squat").reps, 6);
});

test("beginners in a strength sport are unchanged: no singles, nothing past RPE 7", () => {
  for (const activity of ["powerlifting", "olympic_weightlifting", "strongman", "street_lifting", "grip_sport", "general_strength"]) {
    const peak = session(activity, "beginner", "peak", 3, 0);
    assert.ok(peak.every((x) => x.intensity.type !== "percent_1rm"), activity);
    assert.ok(peak.every((x) => x.intensity.type !== "rpe" || x.intensity.value <= 7), activity);
    assert.ok(peak.some((x) => x.reps > 1), activity);
  }
});

test("a pro strongman's peak-week deficit deadlift is two easy triples, not 4x5 at RPE 8 after a 92.5% pull", () => {
  assert.deepEqual(dose(item(session("strongman", "pro", "peak", 2, 0), "deadlift")), [3, 1, 92.5]);
  assert.deepEqual(dose(item(session("strongman", "pro", "peak", 2, 2), "deficit_deadlift")), [2, 3, "rpe7"]);
});

test("a pro powerlifter's bench day in the peak block pulls 2x3 at RPE 7 from a deficit, not 3x5 at RPE 8", () => {
  assert.deepEqual(dose(item(session("powerlifting", "pro", "peak", 2, 1), "deficit_deadlift")), [2, 3, "rpe7"]);
});

test("in every meet sport's peak block, a heavy pull that isn't the competition lift is at most 2 sets of 3 at RPE 7", () => {
  const PULLS = new Set(["deficit_deadlift", "trap_bar_deadlift", "rack_pull", "sumo_deadlift", "deadlift", "axle_deadlift"]);
  const COMP = { powerlifting: ["deadlift", "sumo_deadlift"], strongman: ["deadlift", "axle_deadlift"], street_lifting: [], general_strength: [] };
  let checked = 0;
  for (const activity of Object.keys(COMP)) for (const level of ["amateur", "pro"]) for (const week of [1, 2, 3]) for (const slot of [0, 1, 2]) {
    session(activity, level, "peak", week, slot).forEach((x, i) => {
      const id = x.exercise_id.replace(/__r[0-9]+$/u, "");
      if (i === 0 || !PULLS.has(id) || COMP[activity].includes(id)) return;
      const label = `${activity}/${level} w${week} slot ${slot}: ${id} ${dose(x).join(" ")}`;
      assert.ok(x.sets <= 2 && x.reps <= 3, label);
      if (x.intensity.type === "rpe") assert.ok(x.intensity.value <= 7, label);
      checked++;
    });
  }
  assert.ok(checked >= 2, `checked ${checked} pulls`);
});

test("a pro general-strength overreach week squats 4x5 at RPE 9, not 5x6 at RPE 9 on every set", () => {
  assert.deepEqual(dose(item(session("general_strength", "pro", "intensification", 3, 0), "back_squat")), [4, 5, "rpe9"]);
  assert.deepEqual(dose(item(session("general_strength", "pro", "intensification", 2, 0), "back_squat")), [5, 6, "rpe8"]);
});

test("a pro grip athlete's intensification gripper work at RPE 9 is 4x5, not 6x5", () => {
  assert.deepEqual(dose(item(session("grip_sport", "pro", "intensification", 2, 0), "gripper_close")), [4, 5, "rpe9"]);
});

test("a street lifter's RPE 9 pull-up doubles keep all their sets", () => {
  const pull = item(session("street_lifting", "pro", "intensification", 2, 0), "pull_up") ?? item(session("street_lifting", "pro", "intensification", 2, 1), "pull_up");
  assert.deepEqual(dose(pull), [6, 2, "rpe9"]);
});

test("in every meet sport, no straight sets of 5 or more reps at RPE 9 run past 4 sets", () => {
  let checked = 0;
  for (const activity of ["powerlifting", "olympic_weightlifting", "street_lifting", "strongman", "general_strength", "grip_sport"]) {
    for (const level of ["amateur", "pro"]) for (const phase of ["intensification", "peak"]) for (const week of [1, 2, 3]) for (const slot of [0, 1, 2]) {
      for (const x of session(activity, level, phase, week, slot)) {
        if (x.intensity.type !== "rpe" || x.intensity.value < 9 || x.group_type) continue;
        checked++;
        if (x.reps >= 5) assert.ok(x.sets <= 4, `${activity}/${level} ${phase} w${week} s${slot}: ${x.exercise_id} ${dose(x).join(" ")}`);
      }
    }
  }
  assert.ok(checked > 10, `checked ${checked}`);
});

test("a deadlift-only pro's peak week pulls heavy twice, and the posterior chain day opens with a Romanian deadlift", () => {
  const day = (phase, slot) => {
    const r = phase4AssembleProgram(
      { activity_id: "powerlifting", experience_level: "pro", competition_event: "deadlift_only", training_cycle: { macro_phase: phase, meso_week: 3, days_per_week: 3, session_slot: slot } },
      { constraints: { constraints_version: "1.0.0" } }
    );
    assert.equal(r.ok, true, JSON.stringify(r.failure_token ?? r).slice(0, 200));
    return r.program.planned_items;
  };
  const third = day("peak", 2);
  assert.equal(third[0].exercise_id, "romanian_deadlift");
  assert.deepEqual(dose(third[0]), [3, 5, "rpe8"]);
  for (const phase of ["accumulation", "intensification", "peak"]) {
    const ids = day(phase, 2).map((x) => x.exercise_id);
    assert.ok(!ids.includes("deficit_deadlift") && !ids.includes("deadlift"), `${phase}: ${ids.join(", ")}`);
  }
});

test("a squat-only, bench-only or push-pull pro hinges with a Romanian deadlift, never a deficit deadlift at build volume", () => {
  const day = (event, phase, slot) => {
    const r = phase4AssembleProgram(
      { activity_id: "powerlifting", experience_level: "pro", competition_event: event, training_cycle: { macro_phase: phase, meso_week: 3, days_per_week: 3, session_slot: slot } },
      { constraints: { constraints_version: "1.0.0" } }
    );
    assert.equal(r.ok, true, JSON.stringify(r.failure_token ?? r).slice(0, 200));
    return r.program.planned_items;
  };
  assert.deepEqual(dose(item(day("squat_only", "intensification", 1), "romanian_deadlift")), [4, 6, "rpe8"]);
  for (const event of ["squat_only", "bench_only", "push_pull"]) {
    for (const phase of ["accumulation", "intensification", "peak"]) {
      for (const slot of [0, 1, 2]) {
        const ids = day(event, phase, slot).map((x) => x.exercise_id);
        assert.ok(!ids.includes("deficit_deadlift"), `${event} ${phase} day ${slot + 1}: ${ids.join(", ")}`);
      }
    }
  }
});

test("a powerlifter training once a week peaks the squat, bench and deadlift as singles, not bench doubles and deadlift doubles at 84.5%", () => {
  const oneDay = (level, event) => {
    const r = phase4AssembleProgram(
      { activity_id: "powerlifting", experience_level: level, ...(event ? { competition_event: event } : {}), training_cycle: { macro_phase: "peak", meso_week: 3, days_per_week: 1, session_slot: 0 } },
      { constraints: { constraints_version: "1.0.0" } }
    );
    assert.equal(r.ok, true, JSON.stringify(r.failure_token ?? r).slice(0, 200));
    return r.program.planned_items;
  };
  const amateur = oneDay("amateur");
  assert.deepEqual(dose(item(amateur, "back_squat")), [3, 1, 90]);
  assert.deepEqual(dose(item(amateur, "paused_bench_press")), [3, 1, 87]);
  assert.deepEqual(dose(item(amateur, "deadlift")), [3, 1, 92]);
  const pushPull = oneDay("amateur", "push_pull");
  assert.deepEqual(dose(item(pushPull, "deadlift")), [3, 1, 92]);
  // A squat day's paused bench is still a secondary lift, not a single.
  assert.notEqual(item(session("powerlifting", "amateur", "peak", 3, 0), "paused_bench_press").reps, 1);
});
