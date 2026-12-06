// DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts,
// deterministic checks, and developer handover standards. Do not introduce hidden defaults,
// broad discovery, or unreviewed boundary changes.

// Hostile coach re-review, 2026-12-06: weightlifting is the snatch and the
// clean and jerk, but no session at any level trained the clean and jerk.
// Amateurs did power cleans and push jerks; pros did the clean and the split
// jerk separately, so the jerk was never done after a heavy clean. The clean
// day now trains the clean and jerk itself, then extra jerks.

import test from "node:test";
import assert from "node:assert/strict";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

function day(level, phase, week, slot, days = 3) {
  const r = phase4AssembleProgram(
    { activity_id: "olympic_weightlifting", experience_level: level, training_cycle: { macro_phase: phase, meso_week: week, days_per_week: days, session_slot: slot } },
    { constraints: { constraints_version: "1.0.0" } }
  );
  assert.equal(r.ok, true, `${level}/${phase} must assemble`);
  return r.program.planned_items;
}
const cleanDay = (level, phase, week = 1) => day(level, phase, week, 1);

test("an amateur and a pro weightlifter train the clean and jerk on the clean day, in every phase, first in the session", () => {
  for (const level of ["amateur", "pro"]) {
    for (const phase of ["accumulation", "intensification", "peak"]) {
      const items = cleanDay(level, phase);
      assert.equal(items[0].exercise_id, "clean_and_jerk", `${level}/${phase}: ${items.map((x) => x.exercise_id).join(", ")}`);
      assert.equal(items[0].intensity.type, "percent_1rm", "loaded from the athlete's clean and jerk max");
    }
  }
});

test("after the clean and jerk, the amateur adds push jerks and the pro split jerks - fewer sets than the main lift", () => {
  const am = cleanDay("amateur", "intensification");
  const pro = cleanDay("pro", "intensification");
  assert.equal(am[1].exercise_id, "push_jerk");
  assert.equal(pro[1].exercise_id, "split_jerk");
  for (const items of [am, pro]) assert.ok(items[1].sets < items[0].sets, `${items[1].sets} jerk sets after ${items[0].sets} clean and jerks`);
  assert.ok(!am.some((x) => x.exercise_id === "power_clean"), "the amateur trains the full lift, not a power clean");
  assert.ok(!pro.some((x) => x.exercise_id === "clean"), "the pro's clean is part of the clean and jerk, not on its own");
});

test("a one-session week still trains both competition lifts, the snatch and the clean and jerk", () => {
  for (const level of ["amateur", "pro"]) {
    const ids = day(level, "accumulation", 1, 0, 1).map((x) => x.exercise_id);
    assert.ok(ids.includes("snatch") && ids.includes("clean_and_jerk"), `${level}: ${ids.join(", ")}`);
  }
});

test("a beginner still learns the clean and the jerk separately, from the hang - no clean and jerk from the floor yet", () => {
  const ids = cleanDay("beginner", "accumulation").map((x) => x.exercise_id);
  assert.ok(ids.includes("hang_power_clean") && ids.includes("push_jerk"), ids.join(", "));
  assert.ok(!ids.includes("clean_and_jerk"));
});

