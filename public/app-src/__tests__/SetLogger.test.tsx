// A powerlifter with a VBT device switches on bar speed and logs a squat set
// with its mean velocity; without it, the set logger is unchanged.
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { SetLogger } from "../screens/athlete/SetLogger";

const squat = { exercise_id: "back_squat", sets: 3, reps: 5, resolved_load: { value: 140, unit: "kg" } };

test.beforeEach(() => { try { window.localStorage.clear(); } catch { /* none */ } });
test.afterEach(() => cleanup());

test("bar speed is off until she switches it on; then it's logged with the set and remembered", async () => {
  const calls: unknown[][] = [];
  const logSet = async (...args: unknown[]) => { calls.push(args); return true; };
  render(<SetLogger exercise={squat} setLogs={[]} busy={false} logSet={logSet} />);
  assert.equal(screen.queryByLabelText("Set 1 bar speed (m/s)"), null);
  await act(async () => { fireEvent.click(screen.getByLabelText("Log bar speed")); });
  await act(async () => { fireEvent.change(screen.getByLabelText("Set 1 bar speed (m/s)"), { target: { value: "0.62" } }); });
  await act(async () => { fireEvent.click(screen.getByText("Log set 1")); });
  assert.deepEqual(calls[0], ["back_squat", 1, 5, { value: 140, unit: "kg" }, 0.62, null]);
  assert.equal(window.localStorage.getItem("kolosseum.logBarSpeed"), "1");
  await act(async () => { fireEvent.change(screen.getByLabelText("Set 2 bar speed (m/s)"), { target: { value: "6" } }); });
  await act(async () => { fireEvent.click(screen.getByText("Log set 2")); });
  assert.equal(calls.length, 1, "an impossible speed isn't sent");
  assert.ok(screen.getByText("Bar speed is in m/s, between 0.05 and 3 - or leave it blank."));
});

test("a logged set shows its bar speed; without speed on, a set is logged as before", async () => {
  const calls: unknown[][] = [];
  render(<SetLogger exercise={squat} setLogs={[{ set_index: 1, reps: 5, load_value: 140, load_unit: "kg", velocity_mps: 0.58 }]} busy={false} logSet={async (...args: unknown[]) => { calls.push(args); return true; }} />);
  assert.ok(screen.getByText("5 reps × 140 kg · 0.58 m/s"));
  await act(async () => { fireEvent.click(screen.getByText("Log set 2")); });
  assert.deepEqual(calls[0], ["back_squat", 2, 5, { value: 140, unit: "kg" }, null, null]);
});

test("a weightlifter marks a missed clean & jerk as a missed jerk; other lifts don't ask", async () => {
  const calls: unknown[][] = [];
  render(<SetLogger exercise={{ exercise_id: "clean_and_jerk", sets: 3, reps: 1, resolved_load: { value: 120, unit: "kg" } }} setLogs={[]} busy={false} logSet={async (...args: unknown[]) => { calls.push(args); return true; }} />);
  await act(async () => { fireEvent.change(screen.getByLabelText("Set 1 reps"), { target: { value: "0" } }); });
  await act(async () => { fireEvent.change(screen.getByLabelText("Set 1 missed"), { target: { value: "jerk" } }); });
  await act(async () => { fireEvent.click(screen.getByText("Log set 1")); });
  assert.deepEqual(calls[0], ["clean_and_jerk", 1, 0, { value: 120, unit: "kg" }, null, "jerk"]);
  cleanup();
  render(<SetLogger exercise={squat} setLogs={[]} busy={false} logSet={async () => true} />);
  assert.equal(screen.queryByLabelText("Set 1 missed"), null);
});

test("a pull-up with no weight set says to leave it blank for bodyweight or enter what was added", () => {
  render(<SetLogger exercise={{ exercise_id: "pull_up", sets: 4, reps: 5, intensity: { type: "rpe", value: 8 } }} setLogs={[{ set_index: 1, reps: 4, load_value: 20, load_unit: "kg", missed_part: null }]} busy={false} logSet={async () => true} />);
  assert.ok(screen.getByText(/leave the weight blank for bodyweight, or enter what you added/u));
});

// A Sheiko-style squat written set by set: 5 @ 50%, 4 @ 60%, 2 x 3 @ 70%, 3+ @ 75% of 140 kg.
const bySet = {
  exercise_id: "back_squat", sets: 5, reps: 5, resolved_load: { value: 70, unit: "kg", maximum_value: 105 },
  set_targets: [
    { set_index: 1, reps: 5, intensity: { type: "percent_1rm", value: 50 }, resolved_load: { value: 70, unit: "kg" } },
    { set_index: 2, reps: 4, intensity: { type: "percent_1rm", value: 60 }, resolved_load: { value: 85, unit: "kg" } },
    { set_index: 3, reps: 3, intensity: { type: "percent_1rm", value: 70 }, resolved_load: { value: 97.5, unit: "kg" } },
    { set_index: 4, reps: 3, intensity: { type: "percent_1rm", value: 70 }, resolved_load: { value: 97.5, unit: "kg" } },
    { set_index: 5, reps: 3, amrap: true, intensity: { type: "percent_1rm", value: 75 }, resolved_load: { value: 105, unit: "kg" } }
  ]
};

test("set by set: every row starts at its own reps and weight, and the all-out set says so", async () => {
  const calls: unknown[][] = [];
  render(<SetLogger exercise={bySet} setLogs={[]} busy={false} logSet={async (...args: unknown[]) => { calls.push(args); return true; }} />);
  const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => [value(`Set ${n} reps`), value(`Set ${n} load (kg)`)]), [["5", "70"], ["4", "85"], ["3", "97.5"], ["3", "97.5"], ["3", "105"]]);
  assert.ok(screen.getByText("Set 5 - as many as you can"));
  await act(async () => { fireEvent.click(screen.getByText("Log set 2")); });
  assert.deepEqual(calls[0], ["back_squat", 2, 4, { value: 85, unit: "kg" }, null, null]);
});

// A beginner's first squat with weights built from what they lift: no
// weight is given yet (walkthrough 11).
const firstTimeSquat = { exercise_id: "back_squat", sets: 3, reps: 5, intensity: { type: "rpe", value: 8 }, load_guidance: { reps: 5, type: "progression", basis: "first_time" }, resolved_load: null };

test("the weight just logged carries over to the next set, so 'Log set 2' isn't a bodyweight squat", () => {
  render(<SetLogger exercise={firstTimeSquat} setLogs={[{ set_index: 1, reps: 5, load_value: 60, load_unit: "kg" }]} busy={false} logSet={async () => true} />);
  assert.equal((screen.getByLabelText("Set 2 load (kg)") as HTMLInputElement).value, "60");
  assert.equal((screen.getByLabelText("Set 3 load (kg)") as HTMLInputElement).value, "60");
});

test("a lift whose weights build from what's logged asks for a weight, not bodyweight", async () => {
  const calls: unknown[][] = [];
  render(<SetLogger exercise={firstTimeSquat} setLogs={[]} busy={false} logSet={async (...args: unknown[]) => { calls.push(args); return true; }} />);
  const load = screen.getByLabelText("Set 1 load (kg)") as HTMLInputElement;
  assert.equal(load.placeholder, "kg");
  assert.ok(screen.getByText("Enter the weight you lift - it carries over to your next sets, and your next session builds from it."));
  await act(async () => { fireEvent.click(screen.getByText("Log set 1")); });
  assert.ok(screen.getByText("Enter the weight you lifted - your next session's weight is worked out from it."));
  assert.equal(calls.length, 0, "nothing logged without a weight");
  fireEvent.change(load, { target: { value: "60" } });
  await act(async () => { fireEvent.click(screen.getByText("Log set 1")); });
  assert.deepEqual(calls[0].slice(0, 4), ["back_squat", 1, 5, { value: 60, unit: "kg" }]);
});

test("a paused bench set by % with no max yet asks for the weight in kg, not 'BW' (coach review 2026-12-03)", async () => {
  const calls: unknown[][] = [];
  const pausedBench = { exercise_id: "paused_bench_press", sets: 3, reps: 3, intensity: { type: "percent_1rm", value: 75 }, load_guidance: { type: "rpe", value: 7, reason: "no_max_recorded" }, resolved_load: null };
  render(<SetLogger exercise={pausedBench} setLogs={[]} busy={false} logSet={async (...args: unknown[]) => { calls.push(args); return true; }} />);
  assert.equal((screen.getByLabelText("Set 1 load (kg)") as HTMLInputElement).placeholder, "kg");
  assert.ok(screen.getByText("Enter the weight you lift - it carries over to your next sets."));
  await act(async () => { fireEvent.click(screen.getByText("Log set 1")); });
  assert.ok(screen.getByText("Enter the weight you lifted."));
  assert.equal(calls.length, 0);
});

test("a pull-up by effort still takes a blank weight as bodyweight", () => {
  render(<SetLogger exercise={{ exercise_id: "pull_up", sets: 3, reps: 8, intensity: { type: "rpe", value: 8 }, resolved_load: null }} setLogs={[]} busy={false} logSet={async () => true} />);
  assert.equal((screen.getByLabelText("Set 1 load (kg)") as HTMLInputElement).placeholder, "BW");
});
