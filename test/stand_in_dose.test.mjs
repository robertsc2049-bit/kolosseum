// A swap that can't share the planned exercise's dose gets its own: a leg curl
// for a Nordic curl, hip adduction for a Copenhagen plank. Found 2026-12-21:
// beginners without a glute-ham bench were given band leg curls at 2 x 3.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

import { phase4AssembleProgram, standInDose, withStandInDose } from "../engine/dist/src/phases/phase4.js";

// Loading the service opens no connection; it only needs an address to exist.
process.env.DATABASE_URL ??= "postgres://unused:unused@127.0.0.1:1/unused";
const { starterWeekDays } = await import("../dist/src/api/kolosseum_starter_template_service.js");

const REGISTRY = JSON.parse(fs.readFileSync("registries/exercise/exercise.registry.json", "utf8")).entries;
const PROGRAMMES = JSON.parse(fs.readFileSync("registries/program/program.registry.json", "utf8")).entries;
const LEG_CURL = /leg_curl$/u;
const nordicSports = PROGRAMMES.filter((entry) => JSON.stringify(entry).includes('"nordic_curl"')).map((entry) => entry.activity_id);

// Every dose of every variant the sport has: its own week and each position's.
const variantsOf = (activity) => {
  const entry = PROGRAMMES.find((e) => e.activity_id === activity);
  return [{}, ...Object.keys(entry.role_variants ?? {}).map((role) => ({ sport_role_id: role }))];
};

test("an athlete with bands but no glute-ham bench gets leg curls at a leg curl's dose, in every sport that trains the Nordic", () => {
  assert.equal(nordicSports.length, 12);
  for (const activity of nordicSports) {
    let seen = 0;
    for (const level of ["beginner", "amateur", "pro"]) for (const variant of variantsOf(activity)) {
      const items = starterWeekDays(activity, level, 3, ["bodyweight", "resistance_band"], 12, variant).flatMap((day) => day.items);
      assert.ok(!items.some((item) => item.exercise_id === "nordic_curl"), `${activity} ${level}: no bench, no Nordic`);
      for (const item of items.filter((i) => LEG_CURL.test(i.exercise_id))) {
        seen += 1;
        assert.equal(item.reps, 12, `${activity} ${level} ${JSON.stringify(variant)}: ${item.exercise_id}`);
        assert.deepEqual(item.dose.intensity, { type: "rpe", value: 7 });
        assert.ok(item.sets >= (level === "beginner" ? 2 : 3), `${activity} ${level}: ${item.sets} sets`);
      }
    }
    assert.ok(seen > 0, `${activity}: the leg curl stands in`);
  }
});

test("with the bench, the Nordic keeps its own dose", () => {
  const nordic = starterWeekDays("football_soccer", "beginner", 3, null, 12).flatMap((d) => d.items).find((i) => i.exercise_id === "nordic_curl");
  assert.deepEqual([nordic.sets, nordic.reps, nordic.dose.intensity], [2, 3, { type: "bodyweight" }]);
});

test("a footballer who chose cable hip adduction before the Copenhagen plank came in isn't given a 20-second hold of it", () => {
  const input = { activity_id: "football_soccer", experience_level: "amateur", training_cycle: { macro_phase: "pre_season", meso_week: 2, days_per_week: 3, session_slot: 0 } };
  const phase3 = { constraints: { constraints_version: "1.0.0" } };
  const run = (exercise_selections) => phase4AssembleProgram({ ...input, ...(exercise_selections ? { exercise_selections } : {}) }, phase3);
  const planned = run().program.planned_items;
  const counts = {};
  const selections = Object.fromEntries(planned.map((item) => {
    const pattern = REGISTRY[item.exercise_id].movement_pattern_id;
    counts[pattern] = (counts[pattern] ?? 0) + 1;
    const own = { copenhagen_plank: "cable_hip_adduction", nordic_curl: "band_leg_curl" }[item.exercise_id] ?? item.exercise_id;
    return [`a.${pattern}_${counts[pattern]}`, own];
  }));
  const chosen = run(selections);
  assert.equal(chosen.ok, true, JSON.stringify(chosen.details ?? null));
  const of = (id) => chosen.program.planned_items.find((item) => item.exercise_id === id);
  assert.deepEqual([of("cable_hip_adduction").reps, of("cable_hip_adduction").intensity], [10, { type: "rpe", value: 7 }]);
  assert.ok(!of("cable_hip_adduction").duration_seconds);
  assert.equal(of("band_leg_curl").reps, 12);
});

test("a swap keeps the planned sets, rest and an easier planned effort; other swaps and timed groups keep the planned dose", () => {
  const nordic = { exercise_id: "nordic_curl", sets: 3, reps: 4, rest_seconds: 90, intensity: { type: "bodyweight" }, set_targets: [{ set_index: 1, reps: 4 }] };
  assert.deepEqual(withStandInDose(nordic, "nordic_curl", "lying_leg_curl"), { exercise_id: "nordic_curl", sets: 3, reps: 12, rest_seconds: 90, intensity: { type: "rpe", value: 7 } });
  const easy = withStandInDose({ sets: 2, reps: 1, duration_seconds: 20, prescription_mode: "duration", intensity: { type: "rpe", value: 5 } }, "copenhagen_plank__r2", "machine_hip_adduction");
  assert.deepEqual(easy, { sets: 2, reps: 10, prescription_mode: "reps", intensity: { type: "rpe", value: 5 } });
  assert.equal(withStandInDose(nordic, "nordic_curl", "glute_ham_raise"), nordic);
  assert.equal(withStandInDose(nordic, "back_squat", "band_leg_curl"), nordic);
  const amrap = { ...nordic, group_type: "amrap" };
  assert.equal(withStandInDose(amrap, "nordic_curl", "band_leg_curl"), amrap);
});

test("the session screen's copy of the rule matches the engine's for every pair of exercises that can stand in", async () => {
  const js = ts.transpileModule(fs.readFileSync("public/app-src/screens/athlete/standInDose.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const app = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
  const planned = { sets: 3, reps: 4, duration_seconds: 20, prescription_mode: "duration", rest_seconds: 90, intensity: { type: "bodyweight" } };
  for (const from of ["nordic_curl", "glute_ham_raise", "copenhagen_plank", "back_squat"]) for (const to of Object.keys(REGISTRY)) {
    assert.deepEqual(app.standInDose(from, to), standInDose(from, to), `${from} -> ${to}`);
    assert.deepEqual(app.withStandInDose(planned, from, to), withStandInDose(planned, from, to));
  }
  // Every other leg curl and adduction exercise is covered, or is itself as hard as the Nordic.
  for (const [from, pattern] of [["nordic_curl", "knee_flexion_isolation"], ["copenhagen_plank", "hip_adduction_isolation"]]) {
    for (const [id, entry] of Object.entries(REGISTRY)) if (id !== from && entry.movement_pattern_id === pattern) assert.ok(standInDose(from, id), `${from} -> ${id} has a dose`);
  }
});
