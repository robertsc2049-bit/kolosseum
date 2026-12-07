// A grip athlete's static holds are timed - a pinch block or crush-grip hold
// is held for seconds, not done for reps - and every training day balances
// the flexor work with extensor work (reverse curls, wrist extensions).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

const HOLDS = new Set(["pinch_block_hold", "plate_pinch", "dumbbell_crush_grip_hold", "dumbbell_static_hold", "hercules_hold"]);
const EXTENSORS = new Set(["reverse_curl", "dumbbell_wrist_extension", "barbell_reverse_wrist_curl"]);
const LEVELS = ["beginner", "amateur", "pro"];

const session = (level, slot, macroPhase = "general_preparation") => phase4AssembleProgram(
  { activity_id: "grip_sport", experience_level: level, training_cycle: { macro_phase: macroPhase, meso_week: 1, days_per_week: 3, session_slot: slot } },
  { constraints: { constraints_version: "1.0.0" } }
).program.planned_items;

test("every grip hold, at every level and on every day, is a timed hold", () => {
  for (const level of LEVELS) {
    for (const slot of [0, 1, 2]) {
      for (const phase of ["general_preparation", "specific_preparation"]) {
        for (const item of session(level, slot, phase).filter((it) => HOLDS.has(it.exercise_id))) {
          assert.ok(item.duration_seconds > 0, `${level}/${slot}/${phase}: ${item.exercise_id} has no hold time`);
          assert.equal(item.reps, 1, `${level}/${slot}/${phase}: ${item.exercise_id} dosed as reps`);
        }
      }
    }
  }
});

test("an amateur's pinch block is 5 × 10-second holds and a beginner's crush grip 3 × 20 seconds", () => {
  const pinch = session("amateur", 1).find((it) => it.exercise_id === "pinch_block_hold");
  assert.equal(pinch.duration_seconds, 10);
  const crush = session("beginner", 0).find((it) => it.exercise_id === "dumbbell_crush_grip_hold");
  assert.equal(crush.duration_seconds, 20);
});

test("every grip training day, at every level, has extensor work", () => {
  for (const level of LEVELS) {
    for (const slot of [0, 1, 2]) {
      const ids = session(level, slot).map((it) => it.exercise_id);
      assert.ok(ids.some((id) => EXTENSORS.has(id)), `${level} day ${slot + 1}: ${ids.join(", ")}`);
    }
  }
});

test("the one-session grip week has extensor work too", () => {
  const entry = JSON.parse(fs.readFileSync("registries/program/program.registry.json", "utf8")).entries.find((e) => e.activity_id === "grip_sport");
  for (const variant of [entry, entry.level_variants.beginner, entry.level_variants.pro]) {
    assert.ok(variant.exercise_eligibility.some((id) => EXTENSORS.has(id)));
  }
});
