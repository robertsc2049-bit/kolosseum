// DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts,
// deterministic checks, and developer handover standards. Do not introduce hidden defaults,
// broad discovery, or unreviewed boundary changes.

// Hostile coach review, 2026-12-04: in the block before a race, fight or HYROX
// event, split squats, chin-ups, hip thrusts, calf raises and Pallof presses
// were at RPE 9 - soreness going into race-pace sessions and sparring. In the
// specific phase no set-based gym work goes above RPE 8.

import test from "node:test";
import assert from "node:assert/strict";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

const EVENT_SPORTS = [
  "hyrox", "athletics", "swimming", "cycling", "rowing", "kayaking", "triathlon",
  "boxing", "wrestling", "judo", "brazilian_jiu_jitsu", "muay_thai", "mma"
];

function week(activity, level, phase, mesoWeek) {
  return [0, 1, 2].flatMap((slot) => {
    const r = phase4AssembleProgram(
      { activity_id: activity, experience_level: level, training_cycle: { macro_phase: phase, meso_week: mesoWeek, days_per_week: 3, session_slot: slot } },
      { constraints: { constraints_version: "1.0.0" } }
    );
    assert.equal(r.ok, true, `${activity}/${level}/${phase} must assemble`);
    return r.program.planned_items;
  });
}

const timed = (x) => Boolean(x.group_type) && x.group_type !== "superset";

test("in the block before a race or fight, no set-based gym work is above RPE 8, at any level, even in the hardest week", () => {
  for (const activity of EVENT_SPORTS) {
    for (const level of ["amateur", "pro"]) {
      for (const mesoWeek of [2, 3]) {
        for (const item of week(activity, level, "specific", mesoWeek)) {
          if (timed(item) || item.intensity.type !== "rpe") continue;
          assert.ok(item.intensity.value <= 8, `${activity}/${level} week ${mesoWeek}: ${item.exercise_id} at RPE ${item.intensity.value}`);
        }
      }
    }
  }
});

test("a boxer's split squat in fight camp is RPE 8, not 9", () => {
  const bss = week("boxing", "pro", "specific", 2).find((x) => x.exercise_id === "bulgarian_split_squat");
  assert.deepEqual(bss.intensity, { type: "rpe", value: 8 });
});

test("the cap is only for the specific phase: a pro HYROX athlete can still reach RPE 9 in the build phase's hardest week", () => {
  const build = week("hyrox", "pro", "build", 3).filter((x) => !timed(x) && x.intensity.type === "rpe");
  assert.ok(build.some((x) => x.intensity.value === 9), build.map((x) => `${x.exercise_id} ${x.intensity.value}`).join(", "));
});

test("percentage loads in the specific phase still rise - the cap is on effort, not on getting heavier", () => {
  const pct = week("athletics", "pro", "specific", 2).filter((x) => x.intensity.type === "percent_1rm");
  const base = week("athletics", "pro", "base", 2).filter((x) => x.intensity.type === "percent_1rm");
  assert.ok(pct.length > 0 && base.length > 0);
  assert.ok(Math.max(...pct.map((x) => x.intensity.value)) > Math.max(...base.map((x) => x.intensity.value)));
});
