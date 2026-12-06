// DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts,
// deterministic checks, and developer handover standards. Do not introduce hidden defaults,
// broad discovery, or unreviewed boundary changes.

// Hostile coach review, 2026-12-04: strongman never trained a stone, and
// CrossFit ran the same 12-minute AMRAP in every phase, identical for
// amateurs and pros, with unloaded thrusters.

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
const cap = (items, groupId) => items.find((x) => x.group_id === groupId).group_time_cap_seconds;

test("every strongman's event day loads stones - a light stone at RPE 6 for a beginner, 5 sets of 3 for a pro", () => {
  const stone = (level) => item(session("strongman", level, "accumulation", 2, 1), "atlas_stone_load");
  assert.deepEqual([stone("beginner").sets, stone("beginner").reps, stone("beginner").intensity], [3, 3, { type: "rpe", value: 6 }]);
  assert.deepEqual([stone("amateur").sets, stone("amateur").reps], [4, 3]);
  assert.deepEqual([stone("pro").sets, stone("pro").reps], [5, 3]);
  assert.ok(item(session("strongman", "pro", "peak", 2, 1), "atlas_stone_load"), "stones stay in through the peak");
});

test("a CrossFit AMRAP is longer in base, shorter in the specific phase, a primer in the taper", () => {
  const caps = ["base", "build", "specific", "taper"].map((phase) => cap(session("crossfit", "amateur", phase, 2, 0), "metcon"));
  assert.deepEqual(caps, [900, 720, 480, 360]);
  assert.equal(cap(session("crossfit", "amateur", "build", 4, 0), "metcon"), 480, "a deload week cuts it by a third");
});

test("a CrossFit chipper is two rounds in base and two-thirds of the work in a deload week", () => {
  const base = session("crossfit", "amateur", "base", 2, 2);
  assert.equal(item(base, "thruster").group_total_rounds, 2);
  assert.equal(cap(base, "chipper"), 1800);
  const deload = session("crossfit", "amateur", "build", 4, 2);
  assert.deepEqual([item(deload, "rowing_ergometer").distance_value, item(deload, "thruster").reps, cap(deload, "chipper")], [350, 10, 600]);
});

test("a pro's CrossFit week is not an amateur's: muscle-ups and heavier thrusters in the AMRAP, a longer chipper", () => {
  const am = session("crossfit", "amateur", "build", 2, 0).filter((x) => x.group_id === "metcon").map((x) => x.exercise_id);
  const pro = session("crossfit", "pro", "build", 2, 0).filter((x) => x.group_id === "metcon").map((x) => x.exercise_id);
  assert.deepEqual(am, ["pull_up", "burpee", "air_squat"]);
  assert.deepEqual(pro, ["muscle_up", "thruster", "burpee"]);
  const chipper = session("crossfit", "pro", "build", 2, 2);
  assert.deepEqual([item(chipper, "rowing_ergometer").distance_value, item(chipper, "thruster").reps, item(chipper, "pull_up").reps], [1000, 21, 21]);
});

test("loaded metcon movements carry an effort, and go up a notch in the specific phase", () => {
  assert.deepEqual(item(session("crossfit", "amateur", "build", 2, 2), "thruster").intensity, { type: "rpe", value: 7 });
  assert.deepEqual(item(session("crossfit", "pro", "specific", 2, 0), "thruster").intensity, { type: "rpe", value: 9 });
  assert.deepEqual(item(session("crossfit", "beginner", "build", 2, 2), "dumbbell_overhead_press").intensity, { type: "rpe", value: 6 });
  assert.equal(item(session("crossfit", "beginner", "specific", 2, 2), "dumbbell_overhead_press").intensity.value, 7, "a beginner stays at RPE 7 or below");
});

test("other sports' timed groups are untouched: a HYROX compromised run is the same in base and specific", () => {
  const ids = (items) => items.filter((x) => x.group_id).map((x) => [x.exercise_id, x.reps, x.distance_value, x.group_time_cap_seconds, x.group_total_rounds]);
  assert.deepEqual(ids(session("hyrox", "amateur", "base", 2, 2)), ids(session("hyrox", "amateur", "specific", 2, 2)).map((x) => x));
});
