// DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts,
// deterministic checks, and developer handover standards. Do not introduce hidden defaults,
// broad discovery, or unreviewed boundary changes.

// Hostile coach review, 2026-12-04: a pro rugby forward's heavy day was a trap
// bar deadlift at 85% then a front squat at RPE 8, and a pro lineman's was a
// back squat at 85% then a trap bar deadlift - two heavy bilateral lifts on the
// spine in one session during a contact week. The second lower-body lift is now
// single-leg (forwards) or a hip thrust (linemen).

import test from "node:test";
import assert from "node:assert/strict";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

const HEAVY_BILATERAL = new Set(["back_squat", "front_squat", "trap_bar_deadlift", "deadlift", "zercher_squat", "pin_squat"]);

function heavyDay(activity, role, level, phase = "off_season") {
  const r = phase4AssembleProgram(
    {
      activity_id: activity,
      sport_role_id: `${activity}__${role}`,
      experience_level: level,
      training_cycle: { macro_phase: phase, meso_week: 2, days_per_week: 3, session_slot: 0 }
    },
    { constraints: { constraints_version: "1.0.0" } }
  );
  assert.equal(r.ok, true, `${activity}/${role}/${level} must assemble`);
  return r.program.planned_items;
}

const CASES = [
  ["rugby_league", "forwards", "trap_bar_deadlift", "bulgarian_split_squat"],
  ["rugby_union", "forwards", "trap_bar_deadlift", "bulgarian_split_squat"],
  ["american_football", "linemen", "back_squat", "barbell_hip_thrust"]
];

for (const [activity, role, main, second] of CASES) {
  test(`${activity} ${role}: the heavy day has at most one heavy bilateral lift (${main} from amateur up), then ${second}, at every level and phase`, () => {
    for (const level of ["beginner", "amateur", "pro"]) {
      for (const phase of ["off_season", "pre_season", "in_season"]) {
        const ids = heavyDay(activity, role, level, phase).map((x) => x.exercise_id);
        const heavy = ids.filter((id) => HEAVY_BILATERAL.has(id));
        assert.ok(heavy.length <= 1, `${activity}/${role}/${level}/${phase}: ${ids.join(", ")}`);
        if (level !== "beginner") assert.deepEqual(heavy, [main], `${activity}/${role}/${level}/${phase}: ${ids.join(", ")}`);
        assert.ok(ids.includes(second), `${activity}/${role}/${level}/${phase} trains ${second}`);
      }
    }
  });
}

test("a beginner forward's split squat stays at RPE 7 or below; a pro's is set by RPE, not a percentage", () => {
  const dose = (level) => {
    const it = heavyDay("rugby_league", "forwards", level, "in_season").find((x) => x.exercise_id === "bulgarian_split_squat");
    return it.intensity;
  };
  assert.equal(dose("beginner").value <= 7, true);
  assert.equal(dose("pro").type, "rpe");
});

test("a pro forward's contrast jump lands on a box: 2 box jumps a set beside the trap bar, no depth jumps, in every phase", () => {
  for (const activity of ["rugby_league", "rugby_union"]) {
    for (const phase of ["off_season", "pre_season", "in_season"]) {
      const items = heavyDay(activity, "forwards", "pro", phase);
      assert.ok(!items.some((x) => x.exercise_id === "depth_jump"), `${activity}/${phase}: no depth jumps`);
      const jump = items.find((x) => x.exercise_id === "box_jump");
      assert.ok(jump, `${activity}/${phase}: box jump`);
      assert.equal(jump.reps, 2);
      assert.ok(jump.sets * jump.reps <= 12, `${activity}/${phase}: ${jump.sets}x${jump.reps} contacts`);
    }
  }
});
