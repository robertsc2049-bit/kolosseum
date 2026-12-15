// The coach's review of a session (ReviewSessionWork.tsx): where it hurt and
// on what, which exercise was skipped and why, and the athlete's own rating
// of the whole session (walkthrough 10).
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { cleanup, render, screen } from "@testing-library/react";

import { ReviewSessionWork } from "../screens/coach/ReviewSessionWork";

const names = new Map([["bulgarian_split_squat", "Bulgarian split squat"], ["trap_bar_deadlift", "Trap-bar deadlift"]]);

test.afterEach(() => cleanup());

test("pain and skips sit on the exercise they happened on, with the session rating at the top", () => {
  render(<ReviewSessionWork athleteName="Alex Rowe" exerciseNames={names} work={{ status: "ready", session: {
    exercise_ids: ["trap_bar_deadlift", "bulgarian_split_squat"],
    set_logs: [{ exercise_id: "trap_bar_deadlift", set_index: 1, reps: 6, load_value: 112.5, load_unit: "kg", seq: 1 }],
    pain_reported: true,
    skip_reasons: ["pain_or_discomfort"],
    skips: [{ exercise_id: "bulgarian_split_squat", reason_code: "pain_or_discomfort" }],
    pain_reports: [{ exercise_id: "bulgarian_split_squat", pain_area: "knee" }],
    session_load: { srpe: 7, minutes: 55 }
  } }} />);

  assert.ok(screen.getByText("Alex rated the session 7 out of 10 (very hard) · 55 min"));
  const split = screen.getByText("Bulgarian split squat").closest("li") as HTMLElement;
  assert.match(split.textContent ?? "", /Pain reported on this exercise - knee/u);
  assert.match(split.textContent ?? "", /Skipped - pain or discomfort/u);
  const deadlift = screen.getByText("Trap-bar deadlift").closest("li") as HTMLElement;
  assert.doesNotMatch(deadlift.textContent ?? "", /Pain|Skipped/u);
  // Not repeated as a vague line at the bottom.
  assert.equal(screen.queryByText("Pain was reported during this session."), null);
});

test("an older record without per-exercise detail still says a skip or pain happened", () => {
  render(<ReviewSessionWork athleteName="Alex Rowe" exerciseNames={names} work={{ status: "ready", session: {
    exercise_ids: ["bulgarian_split_squat"],
    pain_reported: true,
    skip_reasons: ["equipment_unavailable"]
  } }} />);
  assert.ok(screen.getByText("Pain was reported during this session."));
  assert.ok(screen.getByText("Skipped: equipment unavailable"));
});

test("a trap-bar deadlift done as a swap shows its sets under the planned exercise, not as no sets logged", () => {
  const swapNames = new Map([...names, ["romanian_deadlift", "Romanian deadlift"]]);
  render(<ReviewSessionWork athleteName="Alex Rowe" exerciseNames={swapNames} work={{ status: "ready", session: {
    exercise_ids: ["trap_bar_deadlift"],
    set_logs: [
      { exercise_id: "romanian_deadlift", set_index: 1, reps: 8, load_value: 90, load_unit: "kg", substitute_for: "trap_bar_deadlift", seq: 1 },
      { exercise_id: "romanian_deadlift", set_index: 2, reps: 8, load_value: 90, load_unit: "kg", substitute_for: "trap_bar_deadlift", seq: 2 }
    ],
    substitutions: [{ exercise_id: "trap_bar_deadlift", substituted_exercise_id: "romanian_deadlift" }]
  } }} />);
  const row = screen.getByText("Trap-bar deadlift").closest("li") as HTMLElement;
  assert.match(row.textContent ?? "", /Swapped for Romanian deadlift/u);
  assert.match(row.textContent ?? "", /Set 1.*Set 2/u);
  assert.doesNotMatch(row.textContent ?? "", /No sets logged/u);
  assert.equal(screen.getAllByRole("listitem").filter((item) => item.classList.contains("review-work-exercise")).length, 1, "the swap isn't listed again as an extra exercise");
});

test("a swap still in progress (sets logged, not yet marked done) shows on the planned exercise", () => {
  const swapNames = new Map([...names, ["romanian_deadlift", "Romanian deadlift"]]);
  render(<ReviewSessionWork athleteName="Alex Rowe" exerciseNames={swapNames} work={{ status: "ready", session: {
    exercise_ids: ["trap_bar_deadlift"],
    set_logs: [{ exercise_id: "romanian_deadlift", set_index: 1, reps: 8, load_value: 90, load_unit: "kg", substitute_for: "trap_bar_deadlift", seq: 1 }]
  } }} />);
  const row = screen.getByText("Trap-bar deadlift").closest("li") as HTMLElement;
  assert.match(row.textContent ?? "", /Swapped for Romanian deadlift/u);
  assert.match(row.textContent ?? "", /Set 1/u);
});
