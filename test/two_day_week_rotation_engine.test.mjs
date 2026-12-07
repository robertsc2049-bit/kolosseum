// An athlete who trains 2 days a week on a 3-day programme works through
// every day of it over the block (A/B, C/A, B/C) instead of losing the third
// day for good (hostile coach review, 2026-12-07: a full-power powerlifter on
// 2 days never deadlifted, not even in the peak).
import assert from "node:assert/strict";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";
import { MACRO_PHASES_BY_MODEL, cycleModelFor } from "../dist/engine/src/phases/phase4/periodisation.js";

const session = (activity, level, macro_phase, meso_week, session_slot, days_per_week, extra = {}) =>
  phase4AssembleProgram(
    { activity_id: activity, experience_level: level, ...extra, training_cycle: { macro_phase, meso_week, days_per_week, session_slot } },
    { constraints: { constraints_version: "1.0.0" } }
  ).program;
const block = (activity, level, phase, days, extra) =>
  [1, 2, 3, 4].flatMap((week) => Array.from({ length: days }, (_, slot) => session(activity, level, phase, week, slot, days, extra)));
const ids = (programs) => new Set(programs.flatMap((p) => p.planned_items.map((x) => x.exercise_id.replace(/__r[0-9]+$/u, ""))));

test("a full-power powerlifter on 2 days a week pulls a heavy deadlift single in the peak", () => {
  const peak = block("powerlifting", "pro", "peak", 2, { competition_event: "full_power" });
  const pulls = peak.flatMap((p) => p.planned_items).filter((x) => x.exercise_id === "deadlift" && x.reps === 1);
  assert.ok(pulls.some((x) => x.intensity.value >= 94.5), JSON.stringify(pulls.map((x) => x.intensity.value)));
});

test("a 2-day week runs squat/bench, deadlift/squat, bench/deadlift through the block", () => {
  const focus = block("powerlifting", "amateur", "accumulation", 2).map((p) => p.training_cycle.day_focus);
  assert.deepEqual(focus.slice(0, 6), ["squat_day", "bench_day", "deadlift_day", "squat_day", "bench_day", "deadlift_day"]);
});

test("a street lifter on 2 days a week squats and a HYROX athlete on 2 days a week runs", () => {
  for (const level of ["beginner", "amateur", "pro"]) {
    assert.ok(ids(block("street_lifting", level, "intensification", 2)).has("back_squat"), `street_lifting ${level}`);
    const hyrox = ids(block("hyrox", level, "build", 2));
    for (const id of ["tempo_run", "rowing_ergometer", "ski_erg"]) assert.ok(hyrox.has(id), `hyrox ${level} ${id}`);
  }
});

test("in strength, hybrid and combat sports, a 2-day week trains every day type of the 3-day week", () => {
  let checked = 0;
  for (const activity of ["powerlifting", "olympic_weightlifting", "strongman", "street_lifting", "grip_sport", "general_strength", "hyrox", "crossfit", "boxing", "muay_thai", "mma", "wrestling", "judo", "brazilian_jiu_jitsu"]) {
    const phase = MACRO_PHASES_BY_MODEL[cycleModelFor(activity)][1];
    for (const level of ["amateur", "pro"]) {
      const three = new Set(block(activity, level, phase, 3).map((p) => p.training_cycle.day_focus));
      const two = new Set(block(activity, level, phase, 2).map((p) => p.training_cycle.day_focus));
      assert.deepEqual([...three].filter((f) => !two.has(f)), [], `${activity}/${level}`);
      checked++;
    }
  }
  assert.equal(checked, 28);
});

test("a rugby player on 2 days a week keeps the lower-body power and upper-body strength days", () => {
  const focus = new Set(block("rugby_union", "pro", "pre_season", 2).map((p) => p.training_cycle.day_focus));
  assert.deepEqual([...focus].sort(), ["lower_body_power", "upper_body_strength"]);
});
