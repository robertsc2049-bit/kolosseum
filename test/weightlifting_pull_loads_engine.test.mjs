// Snatch pulls and snatch-grip deadlifts are written as a % of the snatch and
// go past it: a pro's snatch pull at 105-110% of their snatch, not 90% (a
// 120 kg snatcher pulling 108 kg is a warm-up). Nothing else goes over 95%
// when a phase shifts it, and an athlete with no snatch max isn't told to
// pull at RPE 9.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";
import { validateProgramRegistry } from "../dist/engine/src/phases/phase4/templates.js";
import { OVER_MAX_LIFTS } from "../dist/engine/src/phases/phase4/periodisation.js";
import { rpeForPercentage } from "../dist/src/api/athlete_loading_rules.js";

const run = (activity, level, macro_phase, session_slot = 0) =>
  phase4AssembleProgram(
    { activity_id: activity, experience_level: level, training_cycle: { macro_phase, meso_week: 2, days_per_week: 3, session_slot } },
    { constraints: { constraints_version: "1.0.0" } }
  ).program.planned_items;
const pull = (items) => items.find((x) => x.exercise_id === "snatch_pull" || x.exercise_id === "snatch_grip_deadlift");

test("a weightlifter's pulls in intensification are 100-110% of the snatch", () => {
  assert.deepEqual([pull(run("olympic_weightlifting", "pro", "intensification", 0)).intensity.value, pull(run("olympic_weightlifting", "pro", "intensification", 2)).intensity.value], [105, 110]);
  assert.deepEqual([pull(run("olympic_weightlifting", "amateur", "intensification", 0)).intensity.value, pull(run("olympic_weightlifting", "amateur", "intensification", 2)).intensity.value], [100, 105]);
});

test("pulls stay at or under 120% in every phase; every other lift in every sport at or under 95%", () => {
  const PHASES = ["accumulation", "intensification", "peak", "off_season", "pre_season", "base", "build", "specific"];
  const activities = Object.keys(JSON.parse(fs.readFileSync("registries/activity/activity.registry.json", "utf8")).entries);
  let checked = 0;
  for (const activity of activities) {
    for (const level of ["amateur", "pro"]) {
      for (const phase of PHASES) {
        let items;
        try { items = run(activity, level, phase); } catch { continue; } // not this sport's phase
        for (const it of items.filter((x) => x.intensity.type === "percent_1rm")) {
          const top = OVER_MAX_LIFTS.has(it.exercise_id) ? 120 : 95;
          assert.ok(it.intensity.value <= top, `${activity}/${level}/${phase} ${it.exercise_id} at ${it.intensity.value}%`);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 200, `checked ${checked} % lifts`);
});

test("the programme registry accepts 110% on a snatch pull and still rejects it on a back squat", () => {
  const doc = JSON.parse(fs.readFileSync("registries/program/program.registry.json", "utf8"));
  const wl = doc.entries.find((e) => e.activity_id === "olympic_weightlifting");
  const i = wl.exercise_eligibility.indexOf("snatch_grip_deadlift");
  wl.item_prescriptions[i].intensity.value = 110;
  assert.doesNotThrow(() => validateProgramRegistry(doc));
  const squat = wl.exercise_eligibility.findIndex((id) => id === "back_squat" || id === "front_squat");
  wl.item_prescriptions[squat].intensity.value = 105;
  assert.throws(() => validateProgramRegistry(doc), /up to 120 for a pull or partial/);
});

test("with no snatch max, a 3-rep snatch pull at 105% is an effort target of RPE 8 at most, not 9", () => {
  assert.ok(rpeForPercentage(105, 3, "snatch_pull") <= 8);
  assert.ok(rpeForPercentage(90, 3, "snatch_pull") < rpeForPercentage(110, 3, "snatch_pull"));
  assert.equal(rpeForPercentage(105, 3), 9, "a lift with no over-max rule is unchanged");
  assert.equal(rpeForPercentage(80, 5, "back_squat"), rpeForPercentage(80, 5));
});
