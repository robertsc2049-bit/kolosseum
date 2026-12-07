// DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts,
// deterministic checks, and developer handover standards. Do not introduce hidden defaults,
// broad discovery, or unreviewed boundary changes.

// Hostile coach review, 2026-12-04: a 3-day week over a 2-day rotation ran
// A/B/A every week, so the B day (strength endurance for a swimmer, rower or
// cyclist) was trained half as often as A all block. The rotation now runs on
// through the block: A/B/A, B/A/B, A/B/A, B/A/B.

import test from "node:test";
import assert from "node:assert/strict";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

function dayOf(activity, phase, week, days, slot) {
  const r = phase4AssembleProgram(
    { activity_id: activity, experience_level: "amateur", training_cycle: { macro_phase: phase, meso_week: week, days_per_week: days, session_slot: slot } },
    { constraints: { constraints_version: "1.0.0" } }
  );
  assert.equal(r.ok, true, `${activity}/${phase} w${week} s${slot} must assemble`);
  return r.program.training_cycle?.day_index ?? r.training_cycle?.day_index;
}

function blockCounts(activity, phase, days, sessions) {
  const counts = {};
  for (const week of [1, 2, 3, 4]) for (let slot = 0; slot < sessions; slot++) {
    const d = dayOf(activity, phase, week, days, slot);
    counts[d] = (counts[d] ?? 0) + 1;
  }
  return counts;
}

test("a swimmer training 3 days a week does A/B/A then B/A/B, so both days get six sessions in a 4-week block", () => {
  const order = [1, 2].map((week) => [0, 1, 2].map((slot) => dayOf("swimming", "build", week, 3, slot)));
  assert.deepEqual(order, [[0, 1, 0], [1, 0, 1]]);
  for (const activity of ["athletics", "swimming", "cycling", "rowing", "kayaking", "triathlon"]) {
    assert.deepEqual(blockCounts(activity, "build", 3, 3), { 0: 6, 1: 6 }, activity);
  }
});

test("a 4-day week on a 3-day rotation reaches every day within one session of the others over a block", () => {
  for (const activity of ["powerlifting", "rugby_union", "boxing"]) {
    const phase = { powerlifting: "accumulation", rugby_union: "pre_season", boxing: "build" }[activity];
    const counts = Object.values(blockCounts(activity, phase, 4, 4));
    assert.equal(counts.length, 3, activity);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `${activity}: ${counts.join(", ")}`);
  }
});

test("when the week divides evenly the order is the same every week: a 3-day week on a 3-day rotation is always A/B/C", () => {
  for (const week of [1, 2, 3, 4]) {
    assert.deepEqual([0, 1, 2].map((slot) => dayOf("rugby_union", "pre_season", week, 3, slot)), [0, 1, 2], `week ${week}`);
  }
});
