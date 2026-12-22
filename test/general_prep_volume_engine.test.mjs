// General preparation raises volume by adding reps at a lighter load, not by
// stacking sets on top of near-build loads: a pro powerlifter's 6x3 squat at
// 85% becomes 5x5 at 75% in accumulation, never 6x5 at 80% (30 reps at 80%+).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";
import { cycleModelFor } from "../dist/engine/src/phases/phase4/periodisation.js";

const ACTIVITIES = Object.keys(JSON.parse(fs.readFileSync("registries/activity/activity.registry.json", "utf8")).entries);
const GENERAL = { season: "off_season", meet: "accumulation", event: "base" };
const BUILD = { season: "pre_season", meet: "intensification", event: "build" };
const run = (activity, level, macro_phase, session_slot = 0) =>
  phase4AssembleProgram(
    { activity_id: activity, experience_level: level, training_cycle: { macro_phase, meso_week: 2, days_per_week: 3, session_slot } },
    { constraints: { constraints_version: "1.0.0" } }
  ).program.planned_items;
const dose = (x) => `${x.exercise_id} ${x.sets}x${x.reps} @${x.intensity.value}`;

test("a pro powerlifter's accumulation squat is 5x5 at 75%, not 6x5 at 80%", () => {
  const build = run("powerlifting", "pro", "intensification").find((x) => x.exercise_id === "back_squat");
  const acc = run("powerlifting", "pro", "accumulation").find((x) => x.exercise_id === "back_squat");
  assert.equal(dose(build), "back_squat 6x3 @85");
  assert.equal(dose(acc), "back_squat 5x5 @75");
});

test("in every sport, a % lift whose reps rise in general prep drops 10% and stays at 25 reps or fewer", () => {
  let checked = 0;
  for (const activity of ACTIVITIES) {
    const model = cycleModelFor(activity);
    for (const level of ["amateur", "pro"]) {
      for (const slot of [0, 1, 2]) {
        const general = run(activity, level, GENERAL[model], slot);
        const build = run(activity, level, BUILD[model], slot);
        for (const [i, it] of general.entries()) {
          const b = build[i];
          if (it.exercise_id !== b.exercise_id || it.intensity.type !== "percent_1rm" || it.reps !== b.reps + 2) continue;
          const label = `${activity}/${level} slot ${slot}: ${dose(b)} -> ${dose(it)}`;
          assert.ok(it.sets * it.reps <= 25, label);
          assert.ok(Math.abs(it.intensity.value - (b.intensity.value - 10)) < 0.01 || it.intensity.value === 40, label);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 50, `checked ${checked} lifts`);
});

test("a pro basketball contrast pair keeps the lift's sets level with the jumps' in the off-season", () => {
  const pair = run("basketball", "pro", "off_season").filter((x) => x.group_id);
  const lift = pair.find((x) => x.exercise_id === "trap_bar_deadlift");
  const jumps = pair.find((x) => x.exercise_id === "depth_jump");
  assert.equal(dose(lift), "trap_bar_deadlift 5x5 @75");
  assert.equal(lift.sets, jumps.sets);
});

test("beginners' general prep is still their authored dose, only lighter", () => {
  for (const activity of ["powerlifting", "rugby_union", "athletics"]) {
    const model = cycleModelFor(activity);
    const general = run(activity, "beginner", GENERAL[model]);
    const build = run(activity, "beginner", BUILD[model]);
    general.forEach((it, i) => assert.deepEqual([it.sets, it.reps], [build[i].sets, build[i].reps], `${activity}: ${dose(build[i])} -> ${dose(it)}`));
  }
});

const HEAVY = new Set(["back_squat", "front_squat", "zercher_squat", "pin_squat", "paused_back_squat", "box_squat", "safety_bar_squat",
  "deadlift", "sumo_deadlift", "deficit_deadlift", "trap_bar_deadlift", "axle_deadlift", "rack_pull"]);
const base = (id) => id.replace(/__r[0-9]+$/u, "");

test("a pro strongman's deficit deadlift is 4x5 in intensification and 4x7 in accumulation, not 5x6 and 6x8", () => {
  const build = run("strongman", "pro", "intensification", 2).find((x) => x.exercise_id === "deficit_deadlift");
  const acc = run("strongman", "pro", "accumulation", 2).find((x) => x.exercise_id === "deficit_deadlift");
  assert.equal(dose(build), "deficit_deadlift 4x5 @8");
  assert.equal(dose(acc), "deficit_deadlift 4x7 @8");
});

test("a pro rugby player's off-season Romanian deadlift is 4x8 at RPE 7, not 5x8 at RPE 8", () => {
  const rdl = [0, 1, 2].flatMap((slot) => run("rugby_union", "pro", "off_season", slot)).find((x) => x.exercise_id === "romanian_deadlift");
  assert.equal(dose(rdl), "romanian_deadlift 4x8 @7");
});

test("an amateur's general-strength accumulation squat by RPE is a notch easier with no extra set", () => {
  const acc = run("general_strength", "amateur", "accumulation", 0).find((x) => x.exercise_id === "back_squat");
  assert.equal(dose(acc), "back_squat 4x8 @6");
});

test("in every sport, a heavy squat or pull set by RPE stays at 32 reps or fewer in general prep and gains no set", () => {
  let checked = 0;
  for (const activity of ACTIVITIES) {
    const model = cycleModelFor(activity);
    for (const level of ["amateur", "pro"]) {
      for (const slot of [0, 1, 2]) {
        const general = run(activity, level, GENERAL[model], slot);
        const build = run(activity, level, BUILD[model], slot);
        for (const [i, it] of general.entries()) {
          const b = build[i];
          if (it.exercise_id !== b?.exercise_id || !HEAVY.has(base(it.exercise_id)) || it.intensity.type !== "rpe") continue;
          const label = `${activity}/${level} slot ${slot}: ${dose(b)} -> ${dose(it)}`;
          assert.ok(it.sets * it.reps <= 32, label);
          assert.ok(it.sets <= b.sets, label);
          checked++;
        }
      }
    }
  }
  assert.ok(checked >= 10, `checked ${checked} lifts`);
});

