// Which max a % of 1RM loads from when the athlete has none for the exercise
// itself, and how far over 100% a coach may write it
// (shared/strength-reference/parentLifts.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { PARENT_LIFT, liftAndParents, maxPercentFor } from "../shared/strength-reference/parentLifts.mjs";
import { resolveStrengthReferenceLoad } from "../shared/strength-reference/strengthReferenceLifecycle.mjs";

const registry = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../registries/exercise/exercise.registry.json", import.meta.url), "utf8")).entries;

test("every variation and its parent is a real exercise", () => {
  for (const [variation, parent] of Object.entries(PARENT_LIFT)) {
    assert.ok(registry[variation], `${variation} is in the exercise registry`);
    assert.ok(registry[parent], `${parent} is in the exercise registry`);
  }
});

test("an IPF lifter's paused bench loads from her bench; a numbered repeat from the same", () => {
  assert.deepEqual(liftAndParents("paused_bench_press"), ["paused_bench_press", "bench_press"]);
  assert.deepEqual(liftAndParents("paused_bench_press__r2"), ["paused_bench_press__r2", "bench_press"]);
  assert.deepEqual(liftAndParents("back_squat"), ["back_squat"]);
});

test("a weightlifter's power clean loads from the clean, then the clean and jerk; front squats need their own max", () => {
  assert.deepEqual(liftAndParents("power_clean"), ["power_clean", "clean", "clean_and_jerk"]);
  assert.deepEqual(liftAndParents("hang_power_snatch"), ["hang_power_snatch", "snatch"]);
  assert.deepEqual(liftAndParents("push_jerk"), ["push_jerk", "clean_and_jerk"]);
  assert.deepEqual(liftAndParents("front_squat"), ["front_squat"]);
});

test("a snatch pull at 110% is 110% of the snatch, not of a pull max; only pulls and partials go over 100%", () => {
  assert.deepEqual(liftAndParents("snatch_pull"), ["snatch", "snatch_pull"]);
  assert.deepEqual(liftAndParents("rack_pull"), ["deadlift", "rack_pull"]);
  assert.equal(maxPercentFor("snatch_pull"), 120);
  assert.equal(maxPercentFor("rack_pull__r2"), 120);
  assert.equal(maxPercentFor("back_squat"), 100);
  assert.equal(maxPercentFor("snatch"), 100);
});

test("110% of a 100 kg snatch is 110 kg; 121% is refused", () => {
  const profile = { preferred_weight_unit: "kg", load_rounding_increment: 2.5, benchmarks: [
    { benchmark_id: "m1", exercise_id: "snatch", value: 100, unit: "kg", basis: "tested_1rm", effective_date: "2026-11-01", source_note: "", replaces_reference_id: null }
  ] };
  assert.equal(Number(resolveStrengthReferenceLoad(profile, "snatch", 110).value), 110);
  assert.throws(() => resolveStrengthReferenceLoad(profile, "snatch", 121), /strength_reference_percentage_invalid/u);
});
