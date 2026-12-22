// DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts,
// deterministic checks, and developer handover standards. Do not introduce hidden defaults,
// broad discovery, or unreviewed boundary changes.

// Hostile coach review, 2026-12-04: strongman never trained a stone.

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

test("every strongman's event day loads stones - a light stone at RPE 6 for a beginner, 5 sets of 3 for a pro", () => {
  const stone = (level) => item(session("strongman", level, "accumulation", 2, 1), "atlas_stone_load");
  assert.deepEqual([stone("beginner").sets, stone("beginner").reps, stone("beginner").intensity], [3, 3, { type: "rpe", value: 6 }]);
  assert.deepEqual([stone("amateur").sets, stone("amateur").reps], [4, 3]);
  assert.deepEqual([stone("pro").sets, stone("pro").reps], [5, 3]);
  assert.ok(item(session("strongman", "pro", "peak", 2, 1), "atlas_stone_load"), "stones stay in through the peak");
});

