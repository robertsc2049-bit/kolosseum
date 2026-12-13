// DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts,
// deterministic checks, and developer handover standards. Do not introduce hidden defaults,
// broad discovery, or unreviewed boundary changes.

import test from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import { computeTrainingE1rmTrends, epleyE1rm, isE1rmExercise, setE1rmKg } from "../dist/src/api/training_e1rm.js";

const REGISTRY = JSON.parse(fs.readFileSync("registries/exercise/exercise.registry.json", "utf8")).entries;
const patternOf = (id) => REGISTRY[id]?.movement_pattern_id;

const set = (exercise_id, reps, load_value, date = "2026-09-20", load_unit = "kg") => ({ exercise_id, reps, load_value, load_unit, date });

test("training e1RM: Epley, with a single as its own max", () => {
  assert.equal(epleyE1rm(140, 1), 140);
  assert.equal(Math.round(epleyE1rm(144, 3) * 10) / 10, 158.4, "powerlifter squat 3 @ 144 kg");
  assert.equal(Math.round(epleyE1rm(100, 10) * 10) / 10, 133.3);
});

test("training e1RM: failed sets, sets past 10 reps and band-assisted sets never estimate a max", () => {
  assert.equal(setE1rmKg(set("back_squat", 0, 150)), null, "a failed set is not a max");
  assert.equal(setE1rmKg(set("goblet_squat", 15, 32)), null, "15 reps is too far from a single");
  assert.equal(setE1rmKg(set("band_assisted_pull_up", 5, -20)), null, "band assistance is not a max");
  assert.ok(setE1rmKg(set("back_squat", 10, 100)));
});

test("training e1RM: a weighted pull-up or dip counts only the weight added on top, and an unweighted one has no e1RM", () => {
  assert.equal(setE1rmKg(set("pull_up", 1, 40)), 40, "a single pull-up with 40 kg on the belt is a 40 kg max");
  assert.equal(setE1rmKg(set("dip", 5, 30)), 30 * (1 + 5 / 30));
  assert.equal(setE1rmKg(set("pull_up", 8, 0)), null, "bodyweight only: no added load, no max");
});

test("training e1RM: the best set of each day forms the trend, and the change is against 30+ days earlier", () => {
  const trends = computeTrainingE1rmTrends([
    set("back_squat", 5, 130, "2026-08-10"), set("back_squat", 3, 140, "2026-08-10"),
    set("back_squat", 3, 144, "2026-09-20"), set("back_squat", 0, 150, "2026-09-20"),
    set("bench_press", 5, 100, "2026-09-20")
  ], "kg", 30, patternOf);
  const squat = trends.find((t) => t.exercise_id === "back_squat");
  assert.deepEqual(squat.series.map((p) => [p.date, p.e1rm]), [["2026-08-10", 154], ["2026-09-20", 158.4]]);
  assert.equal(squat.current_e1rm, 158.4);
  assert.equal(squat.prior_e1rm, 154);
  assert.equal(squat.delta, 4.4);
  assert.equal(squat.delta_percentage, 2.9);
  assert.equal(squat.method, "epley");
  const bench = trends.find((t) => t.exercise_id === "bench_press");
  assert.equal(bench.has_prior_value, false, "no training 30+ days earlier");
});

test("training e1RM: pounds convert, and the display unit is the athlete's", () => {
  const [lb] = computeTrainingE1rmTrends([set("deadlift", 1, 500, "2026-09-20", "lb")], "kg", 30, patternOf);
  assert.equal(lb.current_e1rm, 226.8);
  const [kgInLb] = computeTrainingE1rmTrends([set("deadlift", 1, 200, "2026-09-20")], "lb", 30, patternOf);
  assert.equal(kgInLb.current_e1rm, 440.9);
  assert.equal(kgInLb.unit, "lb");
});

test("training e1RM: only strength lifts estimate a max - never jumps, sprints, throws, carries, swings or curls", () => {
  for (const id of ["back_squat", "deadlift", "snatch", "bench_press", "pull_up", "dip", "bulgarian_split_squat", "strongman_log_press", "barbell_row"]) {
    assert.equal(isE1rmExercise(id, patternOf), true, id);
  }
  for (const id of ["countermovement_jump", "ten_metre_acceleration", "medicine_ball_rotational_throw", "farmers_carry", "kettlebell_swing", "barbell_curl", "sled_push", "self_resisted_neck_isometric"]) {
    assert.equal(isE1rmExercise(id, patternOf), false, id);
  }
  const trends = computeTrainingE1rmTrends([set("countermovement_jump", 3, 150), set("back_squat", 3, 150)], "kg", 30, patternOf);
  assert.deepEqual(trends.map((t) => t.exercise_id), ["back_squat"]);
});

test("training e1RM: a planned lighter week doesn't bring the estimate down; the last day's own sets are kept apart", () => {
  const [squat] = computeTrainingE1rmTrends([
    set("back_squat", 5, 110, "2026-10-10"), set("back_squat", 5, 117.5, "2026-11-16"), set("back_squat", 5, 105, "2026-11-24")
  ], "kg", 30, patternOf);
  assert.equal(squat.current_e1rm, 137.1);
  assert.equal(squat.current_date, "2026-11-16");
  assert.equal(squat.latest_e1rm, 122.5);
  assert.equal(squat.latest_date, "2026-11-24");
  assert.ok(squat.delta > 0);
  assert.deepEqual(squat.series.map((p) => p.e1rm), [128.3, 137.1, 137.1]);
});

test("a mistyped set (200 kg for 100) is left out of the estimated max", () => {
  const squat = (date, load, reps = 5) => ({ exercise_id: "back_squat", reps, load_value: load, load_unit: "kg", date });
  const [among] = computeTrainingE1rmTrends([squat("2026-12-01", 100), squat("2026-12-13", 200), squat("2026-12-13", 100), squat("2026-12-13", 100)], "kg", 30, patternOf);
  assert.equal(among.latest_e1rm, 116.7);
  const [alone] = computeTrainingE1rmTrends([squat("2026-12-01", 100), squat("2026-12-13", 1000)], "kg", 30, patternOf);
  assert.equal(alone.current_e1rm, 116.7, "a day whose only set was mistyped says nothing");
  const [real] = computeTrainingE1rmTrends([squat("2026-12-01", 100), squat("2026-12-13", 110)], "kg", 30, patternOf);
  assert.equal(real.latest_e1rm, 128.3, "a real 10% better day counts");
});
