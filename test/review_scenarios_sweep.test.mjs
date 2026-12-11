// The cases the 2026-12 hostile coach reviews found one athlete at a time,
// swept across every sport and level so a later change can't quietly bring
// them back: a layoff before a meet, a ramp read as next week's working
// weight, and a first week back that isn't lighter.
import assert from "node:assert/strict";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";
import { cycleModelFor, MACRO_PHASES_BY_MODEL } from "../dist/engine/src/phases/phase4/periodisation.js";
import { progressionPrescription } from "../dist/src/api/athlete_loading_rules.js";
import { firstWeekBackProgram, ownTrainingProgram, ownTrainingStampFor, readWeekDose } from "../dist/src/api/athlete_training_week.js";
import { lighterForReentry } from "../dist/src/api/programme_reentry.js";
import { computeTrainingCycle, reentryFor } from "../dist/src/api/training_cycle.js";
import fs from "node:fs";

const PROGRAMS = JSON.parse(fs.readFileSync("registries/program/program.registry.json", "utf8")).entries;
const MEET_SPORTS = PROGRAMS.map((e) => e.activity_id).filter((a) => cycleModelFor(a) === "meet");
const LEVELS = ["beginner", "amateur", "pro"];
const generated = (activity, level, cycle) => phase4AssembleProgram({ activity_id: activity, experience_level: level, training_cycle: cycle }, { constraints: { constraints_version: "1.0.0" } }).program;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86400000;
const dose = (x) => `${x.exercise_id} ${x.sets}x${x.reps} ${x.intensity.type} ${x.intensity.value}`;

test("every meet sport and level: back from 4+ weeks off in the last month, the peak stays at meet-week loads for three weeks", () => {
  assert.ok(MEET_SPORTS.length >= 6, MEET_SPORTS.join(", "));
  const meet = Date.parse("2027-02-27T12:00:00Z"); // a Saturday
  const bad = [];
  let checked = 0;
  for (const activity of MEET_SPORTS) for (const level of LEVELS) for (const gap of [28, 35, 56]) {
    // Back on a Monday 5 to 33 days out, then Monday, Wednesday, Friday.
    for (const back of ["2027-01-25", "2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"]) {
      const returned = Date.parse(`${back}T12:00:00Z`);
      const plan = { activity_id: activity, training_days_per_week: 3, competition_date: "2027-02-27", plan_started_on: "2026-09-07" };
      const done = [iso(returned - gap * DAY)];
      for (let week = 0; week < 3; week++) for (const [slot, offset] of [[0, 0], [1, 2], [2, 4]]) {
        const day = returned + (week * 7 + offset) * DAY;
        if (day >= meet) continue;
        const reentry = reentryFor(new Date(day), done);
        const cycle = computeTrainingCycle(plan, new Date(day), slot, reentry);
        done.push(iso(day));
        if (cycle.macro_phase !== "peak") continue;
        let items = generated(activity, level, cycle).planned_items;
        if (reentry?.reentry_week) items = lighterForReentry(items, reentry);
        if (!reentry?.reentry_week) checked += 1;
        for (const x of items) {
          const pull = /pull|snatch_grip|block/u.test(x.exercise_id);
          if (x.intensity.type === "percent_1rm" && x.intensity.value > 80 && !pull) bad.push(`${activity} ${level} ${gap}d off, back ${back}, ${iso(day)}: ${dose(x)}`);
          if (x.intensity.type === "rpe" && x.intensity.value > 7) bad.push(`${activity} ${level} ${gap}d off, back ${back}, ${iso(day)}: ${dose(x)}`);
        }
      }
    }
  }
  assert.ok(checked > 500, `only ${checked} peak sessions after the re-entry week`);
  assert.deepEqual([...new Set(bad)].slice(0, 20), []);
});

test("a ramp's heaviest set is never next session's working weight for more reps", () => {
  const ramps = [[[5, 100], [3, 110], [1, 120]], [[8, 80], [5, 95], [3, 105], [1, 115]], [[10, 60], [8, 70], [6, 80], [4, 90]],
    [[3, 140], [3, 150], [1, 165]], [[1, 180], [5, 150], [5, 150]], [[5, 100], [5, 105], [5, 110]], [[2, 120], [2, 125], [1, 135]]];
  const bad = [];
  for (const sets of ramps) for (const target of [1, 2, 3, 5, 8, 10]) {
    const history = [{ sets: sets.map(([reps, load]) => ({ reps, load, unit: "kg" })) }];
    const next = progressionPrescription(history, target, 2.5, "kg");
    // Each set's weight for today's reps by Epley (1 + reps/30), plus the
    // increment when it was lifted for at least that many reps.
    const ceiling = Math.max(...sets.map(([reps, load]) => (reps >= target ? load + 2.5 : (load * (1 + reps / 30)) / (1 + target / 30))));
    if (next.value > ceiling) bad.push(`${sets.map(([r, l]) => `${r}@${l}`).join(", ")} then ${target}s: ${next.value} kg (${next.basis})`);
  }
  assert.deepEqual(bad, []);
});

// The starter week as the app saves it, as in own_week_follows_plan.
function starter(activity, level, days, buildPhase) {
  return {
    week_id: "training_week_test", lighter_every_fourth: false, saved_at: "2026-12-11T00:00:00Z",
    days: Array.from({ length: days }, (_, slot) => {
      const program = generated(activity, level, { macro_phase: buildPhase, meso_week: 2, days_per_week: days, session_slot: slot });
      return { items: program.planned_items.map((x) => ({
        exercise_id: x.exercise_id, sets: x.sets, reps: x.reps,
        dose: readWeekDose({
          intensity: x.intensity, rest_seconds: x.rest_seconds,
          ...(x.distance_value ? { distance_m: x.distance_value } : {}), ...(x.duration_seconds ? { duration_seconds: x.duration_seconds } : {}),
          ...(x.group_id ? { group: { group_id: x.group_id, group_type: x.group_type, ...(x.group_time_cap_seconds ? { time_cap_seconds: x.group_time_cap_seconds } : {}) } } : {})
        }, x.exercise_id)
      })) };
    })
  };
}

test("every sport, level and phase: a self-coached athlete's first week back has fewer sets than an ordinary week", () => {
  const reentry = { returned_on: "2026-12-07", gap_days: 35, long_layoff: true, reentry_week: true };
  const sets = (items) => items.filter((x) => x.group_type === "straight" || x.group_type === "superset").reduce((n, x) => n + x.sets, 0);
  const bad = [];
  for (const { activity_id: activity } of PROGRAMS) for (const level of LEVELS) {
    const phases = MACRO_PHASES_BY_MODEL[cycleModelFor(activity)];
    const week = starter(activity, level, 3, phases[0]);
    for (const phase of phases) {
      let back = 0;
      let ordinary = 0;
      for (let slot = 0; slot < 3; slot++) {
        const deload = { macro_phase: phase, meso_week: 4, days_per_week: 3, session_slot: slot };
        const first = { ...deload, meso_week: 1 };
        const stamp = ownTrainingStampFor(week, slot, deload);
        if (stamp.recovery) continue;
        back += sets(lighterForReentry(firstWeekBackProgram(generated(activity, level, deload), week, stamp, deload, level, activity).planned_items, reentry, true));
        ordinary += sets(ownTrainingProgram(generated(activity, level, first), week, ownTrainingStampFor(week, slot, first), first, level, activity).planned_items);
      }
      if (!(back < ordinary)) bad.push(`${activity} ${level} ${phase}: ${back} sets back, ${ordinary} ordinarily`);
    }
  }
  assert.deepEqual(bad, []);
});
