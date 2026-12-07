// A contrast pair (heavy lift then jump) is done as pairs, so both halves
// have the same number of sets. When the lift would have more, it comes down
// to the jumps' count rather than adding landings (hostile coach re-review,
// 2026-12-07: 60 sessions had a lift set left over with no jump to pair).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";
import { MACRO_PHASES_BY_MODEL, cycleModelFor } from "../dist/engine/src/phases/phase4/periodisation.js";

const ACTIVITIES = Object.keys(JSON.parse(fs.readFileSync("registries/activity/activity.registry.json", "utf8")).entries);
const PROGRAMS = JSON.parse(fs.readFileSync("registries/program/program.registry.json", "utf8")).entries;
const run = (activity, level, macro_phase, session_slot, role, meso_week = 2) => {
  const input = { activity_id: activity, experience_level: level, training_cycle: { macro_phase, meso_week, days_per_week: 3, session_slot } };
  if (role) input.sport_role_id = `${activity}__${role}`;
  return phase4AssembleProgram(input, { constraints: { constraints_version: "1.0.0" } }).program.planned_items;
};
const pairs = (items) => {
  const g = new Map();
  for (const x of items) if (x.group_type === "superset") g.set(x.group_id, [...(g.get(x.group_id) ?? []), x]);
  return [...g.values()];
};

test("a pro rugby back's off-season contrast is 5 trap bar sets with 5 sets of depth jumps, not 6 with 5", () => {
  const [pair] = pairs(run("rugby_union", "pro", "off_season", 0, "backs").concat(run("rugby_union", "pro", "off_season", 1, "backs"), run("rugby_union", "pro", "off_season", 2, "backs")));
  const lift = pair.find((x) => x.exercise_id === "trap_bar_deadlift");
  const jumps = pair.find((x) => x.exercise_id === "depth_jump");
  assert.deepEqual([lift.sets, lift.reps, jumps.sets, jumps.reps], [5, 4, 5, 3]);
});

test("a pro track sprinter's build-block squat pairs every set with depth jumps", () => {
  const all = [0, 1, 2].flatMap((slot) => pairs(run("cycling", "pro", "build", slot, "track_sprint")));
  const pair = all.find((p) => p.some((x) => x.exercise_id === "back_squat"));
  assert.ok(pair, "track sprint build has a squat contrast");
  assert.equal(new Set(pair.map((x) => x.sets)).size, 1, pair.map((x) => `${x.exercise_id} ${x.sets}x${x.reps}`).join(" | "));
});

test("in every sport, level, position and phase, both halves of a contrast pair have the same sets", () => {
  let checked = 0;
  for (const activity of ACTIVITIES) {
    const entry = PROGRAMS.find((e) => e.activity_id === activity);
    const roles = [null, ...Object.keys(entry?.role_variants ?? {})];
    for (const level of ["beginner", "amateur", "pro"]) for (const role of roles) for (const phase of MACRO_PHASES_BY_MODEL[cycleModelFor(activity)]) {
      for (const week of [1, 2, 4]) for (const slot of [0, 1, 2]) {
        for (const pair of pairs(run(activity, level, phase, slot, role, week))) {
          assert.equal(new Set(pair.map((x) => x.sets)).size, 1, `${activity}/${level}/${role ?? "-"} ${phase} w${week} slot ${slot}: ${pair.map((x) => `${x.exercise_id} ${x.sets}x${x.reps}`).join(" | ")}`);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 100, `checked ${checked} pairs`);
});

test("a pro triathlete's base-block trap bar is 3x5, not 2x5 beside 4 sets of split squats", () => {
  for (const [activity, role] of [["triathlon", null], ["athletics", "endurance"]]) {
    const items = [0, 1, 2].flatMap((slot) => run(activity, "pro", "base", slot, role));
    const lift = items.find((x) => x.exercise_id === "trap_bar_deadlift" && x.group_type === "superset");
    const hops = items.find((x) => x.exercise_id === "hurdle_hop");
    assert.deepEqual([lift.sets, lift.reps, hops.sets, hops.reps], [3, 5, 3, 3], activity);
  }
});
