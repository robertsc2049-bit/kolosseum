// A day that comes round twice in one week (a fourth session on a three-day
// programme, an extra session in a peak or taper week) is served lighter, so
// the week never repeats its top sets (hostile coach review, 2026-12-08).
import assert from "node:assert/strict";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

const week = (input, phase, meso_week, days) => Array.from({ length: days }, (_, slot) => {
  const r = phase4AssembleProgram(
    { ...input, training_cycle: { macro_phase: phase, meso_week, days_per_week: days, session_slot: slot } },
    { constraints: { constraints_version: "1.0.0" } }
  );
  assert.equal(r.ok, true, JSON.stringify(r.failure_token ?? r).slice(0, 200));
  return r.program;
});
const find = (program, id) => program.planned_items.find((x) => x.exercise_id === id);
const dose = (x) => [x.sets, x.reps, x.intensity.type === "rpe" ? `rpe${x.intensity.value}` : x.intensity.value];

test("a pro powerlifter training 4 days singles the squat at 95% once in peak week; the repeat is 2x2 at 75%", () => {
  const days = week({ activity_id: "powerlifting", experience_level: "pro" }, "peak", 3, 4);
  assert.deepEqual(dose(find(days[0], "back_squat")), [3, 1, 95]);
  assert.deepEqual(dose(find(days[3], "back_squat")), [2, 2, 75]);
  assert.equal(days[3].training_cycle.lighter_repeat, true);
  assert.equal(days[0].training_cycle.lighter_repeat, undefined);
});

test("a pro powerlifter training 4 days pulls 5x3 at 89.5% once in intensification, not twice", () => {
  const pulls = week({ activity_id: "powerlifting", experience_level: "pro" }, "intensification", 3, 4)
    .map((d) => find(d, "deadlift")).filter(Boolean).map(dose);
  assert.deepEqual(pulls, [[5, 3, 89.5], [4, 3, 75]]);
});

test("a pro strongman training 4 days pulls and log-presses heavy singles once in peak week", () => {
  const days = week({ activity_id: "strongman", experience_level: "pro" }, "peak", 3, 4);
  const singles = days.flatMap((d) => d.planned_items).filter((x) => x.reps === 1 && x.intensity.type === "percent_1rm" && x.intensity.value >= 90);
  assert.deepEqual(singles.map((x) => x.exercise_id).sort(), ["deadlift", "strongman_log_press"]);
});

test("a track sprint cyclist's 4-day taper week has heavy trap bar work once, not three times", () => {
  const heavy = week({ activity_id: "cycling", experience_level: "pro", sport_role_id: "cycling__track_sprint" }, "taper", 1, 4)
    .filter((d) => d.planned_items.some((x) => x.exercise_id === "trap_bar_deadlift" && x.intensity.value >= 80));
  assert.equal(heavy.length, 1);
});

test("a 3-day week on a 3-day programme repeats nothing, and beginners keep their dose", () => {
  for (const d of week({ activity_id: "powerlifting", experience_level: "pro" }, "intensification", 3, 3)) assert.equal(d.training_cycle.lighter_repeat, undefined);
  const beginner = week({ activity_id: "powerlifting", experience_level: "beginner" }, "intensification", 3, 4);
  assert.deepEqual(beginner[3].planned_items.map(dose), beginner[beginner.findIndex((d) => d.training_cycle.day_index === beginner[3].training_cycle.day_index)].planned_items.map(dose));
});
