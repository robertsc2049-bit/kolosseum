// A pro rugby player who skips the position question may be a 120 kg prop:
// their heavy pull is contrasted with box jumps, not depth jumps. A general
// strength amateur's main squat is a barbell squat they can load for 6.
import assert from "node:assert/strict";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

const run = (activity, level, macro_phase = "pre_season", session_slot = 0) =>
  phase4AssembleProgram(
    { activity_id: activity, experience_level: level, training_cycle: { macro_phase, meso_week: 2, days_per_week: 3, session_slot } },
    { constraints: { constraints_version: "1.0.0" } }
  ).program.planned_items;

test("a pro rugby union or league player with no position pairs the trap bar with box jumps, not depth jumps", () => {
  for (const activity of ["rugby_union", "rugby_league"]) {
    for (const slot of [0, 1, 2]) {
      const items = run(activity, "pro", "pre_season", slot);
      assert.ok(!items.some((x) => x.exercise_id === "depth_jump"), `${activity} slot ${slot}`);
    }
    const day = run(activity, "pro");
    const lift = day.findIndex((x) => x.exercise_id === "trap_bar_deadlift");
    assert.equal(day[lift + 1].exercise_id, "box_jump", activity);
    assert.equal(day[lift].sets, day[lift + 1].sets, `${activity}: every heavy set has its jumps`);
  }
});

test("a general strength amateur's lower day starts with a barbell back squat, 4x6", () => {
  const day = run("general_strength", "amateur", "intensification");
  assert.equal(day[0].exercise_id, "back_squat");
  assert.deepEqual([day[0].sets, day[0].reps], [4, 6]);
  assert.ok(!day.some((x) => x.exercise_id === "goblet_squat"));
});
