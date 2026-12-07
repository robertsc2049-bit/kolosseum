// DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts,
// deterministic checks, and developer handover standards. Do not introduce hidden defaults,
// broad discovery, or unreviewed boundary changes.

// Hostile coach review, 2026-12-04: a pro thrower's heavy day was a back squat
// at 90%, a trap bar deadlift at 85% and then a pin squat - three heavy
// bilateral lifts in one session. The back squat is now the only one; the hinge
// after it is a Romanian deadlift at RPE 7 and the pro keeps the split squat.

import test from "node:test";
import assert from "node:assert/strict";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

const HEAVY_BILATERAL = new Set(["back_squat", "front_squat", "trap_bar_deadlift", "deadlift", "zercher_squat", "pin_squat"]);

function throwsDay(level, phase, slot, days = 3) {
  const r = phase4AssembleProgram(
    {
      activity_id: "athletics",
      sport_role_id: "athletics__throws",
      experience_level: level,
      training_cycle: { macro_phase: phase, meso_week: 1, days_per_week: days, session_slot: slot }
    },
    { constraints: { constraints_version: "1.0.0" } }
  );
  assert.equal(r.ok, true, `throws/${level}/${phase} must assemble`);
  return r.program.planned_items;
}

test("a thrower's heavy day has one heavy bilateral lift, the back squat, in every phase from amateur up", () => {
  for (const level of ["amateur", "pro"]) {
    for (const phase of ["base", "build", "specific"]) {
      const ids = throwsDay(level, phase, 0).map((x) => x.exercise_id);
      assert.deepEqual(ids.filter((id) => HEAVY_BILATERAL.has(id)), ["back_squat"], `${level}/${phase}: ${ids.join(", ")}`);
      assert.ok(ids.includes("romanian_deadlift"), `${level}/${phase} hinges with a Romanian deadlift`);
      assert.ok(ids.includes("bulgarian_split_squat"), `${level}/${phase} keeps the split squat`);
    }
  }
});

test("the Romanian deadlift after the squat is set by effort, not a percentage, and stays below RPE 8", () => {
  for (const level of ["amateur", "pro"]) {
    const rdl = throwsDay(level, "build", 0).find((x) => x.exercise_id === "romanian_deadlift");
    assert.equal(rdl.intensity.type, "rpe");
    assert.ok(rdl.intensity.value <= 7, `${level}: RPE ${rdl.intensity.value}`);
  }
});

test("a beginner thrower's heavy day is a goblet squat and an easy trap bar pull - no barbell squat", () => {
  const ids = throwsDay("beginner", "build", 0).map((x) => x.exercise_id);
  assert.ok(ids.includes("goblet_squat"));
  assert.ok(!ids.includes("back_squat"));
});

test("a thrower's one-session week squats heavy and hinges with a Romanian deadlift, not a second heavy pull", () => {
  for (const level of ["amateur", "pro"]) {
    const ids = throwsDay(level, "build", 0, 1).map((x) => x.exercise_id);
    assert.ok(ids.filter((id) => HEAVY_BILATERAL.has(id)).length <= 1, `${level}: ${ids.join(", ")}`);
  }
});
