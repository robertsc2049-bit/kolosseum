// The onboarding/session UI's season-vs-competition split must match the
// engine's cycle models, or athletes would be asked for the wrong dates.
import assert from "node:assert/strict";
import test from "node:test";

import { cycleModelFor } from "../../../engine/src/phases/phase4/periodisation";
import { V1_ACTIVITY_IDS } from "../../../shared/v1-boundary/v1ActivityRegistry.mjs";
import { planDateKind, trainingCycleSummary } from "../utils/trainingPlan";

test("the UI plans each sport towards the dates its engine cycle model uses", () => {
  for (const activity of V1_ACTIVITY_IDS as readonly string[]) {
    const model = cycleModelFor(activity);
    assert.ok(model, `${activity} has an engine cycle model`);
    const expected = activity === "general_strength" ? "none" : model === "season" ? "season" : "competition";
    assert.equal(planDateKind(activity), expected, activity);
  }
});

test("the session summary names the phase, block week, session and focus", () => {
  assert.equal(
    trainingCycleSummary({ macro_phase: "pre_season", meso_week: 2, sessions_per_week: 3, session_slot: 4, day_focus: "upper_body_strength" }),
    "Pre-season · Week 2 of 4 · Session 2 of 3: Upper body strength"
  );
  assert.equal(trainingCycleSummary({ macro_phase: "taper", meso_week: 1, sessions_per_week: 2, session_slot: 0, day_focus: "full_body" }), "Taper · Week 1 of 4 · Session 1 of 2: Full body");
  assert.equal(trainingCycleSummary(null), null);
});

test("an extra session beyond the week's plan is labelled as one, not as session 1 again", () => {
  assert.equal(trainingCycleSummary({ macro_phase: "taper", meso_week: 1, sessions_per_week: 2, session_slot: 2, day_focus: "lower_body_power_and_footwork", extra_session: true, power_work_removed: true }),
    "Taper · Week 1 of 4 · Extra session (no power work): Lower body power and footwork");
  assert.equal(trainingCycleSummary({ macro_phase: "peak", meso_week: 3, sessions_per_week: 3, session_slot: 3, day_focus: "squat_day", extra_session: true, lighter_repeat: true }),
    "Peak · Week 3 of 4 · Extra session, lighter repeat: Squat day");
  assert.match(trainingCycleSummary({ macro_phase: "in_season", meso_week: 2, sessions_per_week: 2, session_slot: 2, day_focus: "upper_body_strength", extra_session: true }) ?? "", /Extra session: Upper body strength/u);
});

test("a session beyond the phase's plan or the declared days is labelled a recovery session", () => {
  assert.equal(trainingCycleSummary({ macro_phase: "taper", meso_week: 1, sessions_per_week: 2, session_slot: 4, day_focus: "strength", extra_session: true, recovery_session: true }),
    "Taper · Week 1 of 4 · Recovery session");
  assert.equal(trainingCycleSummary({ macro_phase: "accumulation", meso_week: 2, sessions_per_week: 3, session_slot: 3, day_focus: "bench_day", recovery_session: true }),
    "Accumulation · Week 2 of 4 · Recovery session");
});
