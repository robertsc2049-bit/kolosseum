// A CrossFit or HYROX coach's timed groups - AMRAP, EMOM and rounds for time -
// survive the coach builder: reopening a saved programme, reloading the page
// and saving it again keep the grouping, its cap, round length and rounds.
// Coach review 2026-12-03: the builder kept only superset and circuit, never
// sent the timing, and had no rounds for a for-time group.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { groupTiming, templateRecordToDraft } from "../public/app/coach/draft.js";
import { normalisePersistedTemplateDraft } from "../public/app/core/state.js";

const compromisedRun = [
  { order_index: 1, exercise_id: "tempo_run", group_id: "g1", group_type: "for_time", group_time_cap_seconds: 3000, group_total_rounds: 4 },
  { order_index: 2, exercise_id: "wall_ball", group_id: "g1", group_type: "for_time", group_time_cap_seconds: 3000, group_total_rounds: 4 },
  { order_index: 3, exercise_id: "kettlebell_swing", group_id: "g2", group_type: "emom", group_round_seconds: 60, group_total_rounds: 10 },
  { order_index: 4, exercise_id: "burpee", group_id: "g2", group_type: "emom", group_round_seconds: 60, group_total_rounds: 10 },
  { order_index: 5, exercise_id: "toes_to_bar", group_id: "g3", group_type: "amrap", group_time_cap_seconds: 720 },
  { order_index: 6, exercise_id: "pull_up", group_id: "g3", group_type: "amrap", group_time_cap_seconds: 720 }
];
const record = { template_structure: { blocks: [{ order_index: 1, weeks: [{ order_index: 1, days: [{ order_index: 1, sessions: [{ order_index: 1, work_items: compromisedRun }] }] }] }] } };
const shape = (items) => items.map((i) => [i.exercise_id, i.group_type, i.group_time_cap_seconds, i.group_round_seconds, i.group_total_rounds]);
const expected = [
  ["tempo_run", "for_time", 3000, 0, 4], ["wall_ball", "for_time", 3000, 0, 4],
  ["kettlebell_swing", "emom", 0, 60, 10], ["burpee", "emom", 0, 60, 10],
  ["toes_to_bar", "amrap", 720, 0, 0], ["pull_up", "amrap", 720, 0, 0]
];

test("reopening a saved HYROX programme keeps 4 rounds for time, the EMOM and the AMRAP with their timing", () => {
  const draft = templateRecordToDraft(record);
  assert.deepEqual(shape(draft.blocks[0].weeks[0].sessions[0].work_items), expected);
});

test("reloading the builder mid-edit keeps the same timed groups", () => {
  const draft = templateRecordToDraft(record);
  const restored = normalisePersistedTemplateDraft(JSON.parse(JSON.stringify(draft)));
  assert.deepEqual(shape(restored.blocks[0].weeks[0].sessions[0].work_items), expected);
});

test("group timing is whole positive seconds and rounds, or nothing", () => {
  assert.deepEqual(groupTiming({ group_time_cap_seconds: 3000, group_total_rounds: 4 }), { group_time_cap_seconds: 3000, group_round_seconds: 0, group_total_rounds: 4 });
  assert.deepEqual(groupTiming({ group_time_cap_seconds: -5, group_round_seconds: 1.5, group_total_rounds: "x" }), { group_time_cap_seconds: 0, group_round_seconds: 0, group_total_rounds: 0 });
});

test("saving and checking a programme send each group's timing to the server", () => {
  for (const file of ["public/app/coach/builder.js", "public/app/coach/validation.js"]) {
    const source = fs.readFileSync(file, "utf8");
    assert.match(source, /group_type: [^\n]*,\n\s*\.\.\.groupTiming\(workItem\)/u, file);
  }
});

test("the legacy programme checks accept every grouping the builder offers", () => {
  const source = fs.readFileSync("public/app/coach/programmes.js", "utf8");
  assert.match(source, /\["straight", "superset", "circuit", "complex", "amrap", "emom", "for_time"\]\.includes\(groupType\)/u);
});
