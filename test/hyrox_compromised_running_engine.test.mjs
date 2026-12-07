// A HYROX athlete's compromised-running day alternates the run with the
// stations, as the race does: rounds for time of 1 km run, wall balls, row
// and ski - never four fresh 1 km runs followed by the stations as sets.
import assert from "node:assert/strict";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

const compromisedDay = (level, macroPhase = "general_preparation") => phase4AssembleProgram(
  { activity_id: "hyrox", experience_level: level, training_cycle: { macro_phase: macroPhase, meso_week: 1, days_per_week: 3, session_slot: 2 } },
  { constraints: { constraints_version: "1.0.0" } }
).program.planned_items;

test("a HYROX amateur's compromised run is 4 rounds for time: 1 km run, 15 wall balls, 300 m row, 300 m ski", () => {
  const items = compromisedDay("amateur");
  const round = items.filter((item) => item.group_id === "compromised");
  assert.deepEqual(round.map((item) => item.exercise_id), ["tempo_run", "wall_ball", "rowing_ergometer", "ski_erg"], "run first, then the stations, in race order");
  for (const item of round) {
    assert.equal(item.group_type, "for_time");
    assert.equal(item.group_total_rounds, 4);
    assert.equal(item.group_time_cap_seconds, 3000);
    assert.equal(item.sets, 1, "one pass per round - the rounds repeat it");
  }
  assert.equal(round[0].distance_value, 1000);
  assert.equal(round[1].reps, 15);
  assert.equal(round[2].distance_value, 300);
  assert.equal(round[3].distance_value, 300);
});

test("a HYROX beginner does 3 rounds and a pro 5, with the time cap kept per round", () => {
  const rounds = (level) => {
    const first = compromisedDay(level).find((item) => item.group_id === "compromised");
    return [first.group_total_rounds, first.group_time_cap_seconds];
  };
  assert.deepEqual(rounds("beginner"), [3, 2280]);
  assert.deepEqual(rounds("pro"), [5, 3780]);
});

test("the compromised run is never turned back into straight sets by the training phase", () => {
  for (const phase of ["general_preparation", "specific_preparation"]) {
    const round = compromisedDay("amateur", phase).filter((item) => item.group_id === "compromised");
    assert.equal(round.length, 4, phase);
    assert.ok(round.every((item) => item.sets === 1 && item.group_total_rounds === 4), phase);
  }
});
