// DEV NOTE: FULL-UI-05B programme builder tree behavioral proof - covers
// CoachProgrammeBuilderTree.tsx's rendering of the block/week/session/
// work-item structure, driven by the kolosseum:programme-draft-changed
// bridge event the still-legacy builder broadcasts (see
// useProgrammeBuilderDraft.ts's own DEV NOTE). This file asserts markup/
// data-attribute shape (what the still-legacy delegated click/input/
// change listeners on #templateBlocks depend on) - the mutation behavior
// itself was verified live against a real seeded coach account (see PR
// description), since it's all still legacy code, unchanged by this port.
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { CoachProgrammeBuilderTree, workItemSummary } from "../screens/coach/CoachProgrammeBuilderTree";
import { parseRest } from "../utils/format";
import {
  newTemplateBlock,
  newTemplateSession,
  newTemplateWeek,
  storedWorkItemToDraft,
  type ProgrammeBlockDraft,
  type ProgrammeDraft
} from "../screens/coach/programmeDraft";

function draft(overrides: Partial<ProgrammeDraft> = {}): ProgrammeDraft {
  return {
    template_id: "",
    template_family_id: "",
    template_version: 1,
    template_status: "draft",
    template_name: "Base Strength Block",
    description: "",
    activity_id: "powerlifting",
    event_plan: null,
    event_compile_summary: null,
    bound_event_id: "",
    bound_event_record_sha256: "",
    blocks: [newTemplateBlock(1)],
    ...overrides
  };
}

// Builds a draft around one fully-specified work item, avoiding the
// default newTemplateBlock()/Session() scaffolding's four blank work
// items (each missing an exercise_id) - built via intermediate named
// variables rather than one deeply-nested inline literal (see
// CoachProgrammePreviewPanel.test.tsx's own precedent for why).
function draftWithWorkItem(workItemOverrides: Record<string, unknown> = {}, blockOverrides: Partial<ProgrammeBlockDraft> = {}): ProgrammeDraft {
  const item = storedWorkItemToDraft({ exercise_id: "back_squat", ...workItemOverrides }, 0);
  const session = { ...newTemplateSession(1), work_items: [item] };
  const week = { ...newTemplateWeek(1), sessions: [session] };
  const block = { ...newTemplateBlock(1), weeks: [week], ...blockOverrides };
  return draft({ blocks: [block] });
}

function broadcast(value: ProgrammeDraft | null) {
  return act(async () => {
    document.dispatchEvent(new CustomEvent("kolosseum:programme-draft-changed", { detail: { draft: value } }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const realFetch = globalThis.fetch;

function installExerciseRegistryMock(exercises: Record<string, unknown>[], equipmentCatalog: Record<string, unknown>[] = []) {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("/templates/exercises")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, registry_id: "test", registry_version: "1", exercises, equipment_catalog: equipmentCatalog }),
        text: async () => JSON.stringify({ ok: true, exercises, equipment_catalog: equipmentCatalog })
      } as Response;
    }
    throw new Error(`unexpected fetch in test: ${String(input)}`);
  }) as typeof fetch;
}

test.afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

test("renders nothing until the legacy builder broadcasts an open draft", () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  assert.equal(container.innerHTML, "");
});

test("renders one card per block/week/session/work-item with the exact legacy CSS classes", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());

  assert.equal(container.querySelectorAll(".template-block").length, 1);
  assert.equal(container.querySelectorAll(".template-week").length, 1);
  assert.equal(container.querySelectorAll(".template-session").length, 1);
  assert.equal(container.querySelectorAll(".template-work-item").length, 1);
});

test("every field control carries the exact data-template-kind/data-*-index/data-field attributes the legacy delegated handlers key off", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());

  const blockNameInput = container.querySelector('input[data-template-kind="block"][data-field="name"]') as HTMLInputElement;
  assert.ok(blockNameInput);
  assert.equal(blockNameInput.getAttribute("data-block-index"), "0");

  const exerciseSelect = container.querySelector('select[data-template-kind="work-item"][data-field="exercise_id"]') as HTMLSelectElement;
  assert.ok(exerciseSelect);
  assert.equal(exerciseSelect.getAttribute("data-block-index"), "0");
  assert.equal(exerciseSelect.getAttribute("data-week-index"), "0");
  assert.equal(exerciseSelect.getAttribute("data-session-index"), "0");
  assert.equal(exerciseSelect.getAttribute("data-work-item-index"), "0");
});

test("defaults to reps prescription and percent-1RM loading, showing the matching fieldset legends", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());

  const legends = [...container.querySelectorAll("fieldset legend")].map((el) => el.textContent);
  assert.deepEqual(legends, ["Repetitions", "Loading"]);
  assert.ok(screen.getByText("% 1RM"));
  assert.ok(screen.getByLabelText("About % 1RM"));
  assert.ok(screen.getAllByLabelText("About method").length > 0);
});

test("a fixed-weight work item shows the Weight field's info tooltip alongside its existing negative-value hint", async () => {
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ loading_reference: { type: "load" } }));

  assert.ok(screen.getByLabelText("About negative weight values"));
});

test("a duration-prescribed work item shows the duration fieldset instead of reps", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ prescription_mode: "duration" }));

  const legends = [...container.querySelectorAll("fieldset legend")].map((el) => el.textContent);
  assert.ok(legends.includes("Duration"));
  assert.ok(!legends.includes("Repetitions"));
});

test("a bodyweight-loaded work item shows the factual no-load note instead of a numeric field", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ loading_reference: { type: "bodyweight" } }));

  assert.ok(screen.getByText("No external load is prescribed."));
  assert.equal(container.querySelector('input[data-field="percent_1rm"]'), null);
});

test("an RPE-loaded work item defaults to the RPE entry mode, showing the raw rpe_value field and a reps-in-the-tank caption", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ loading_reference: { type: "rpe", value: 8 } }));

  const rpeInput = container.querySelector('input[data-field="rpe_value"]') as HTMLInputElement;
  assert.ok(rpeInput);
  assert.equal(rpeInput.value, "8");
  assert.equal(container.querySelector('input[data-field="rir_value"]'), null);
  assert.ok(screen.getByText("RPE 8 - 2 reps in the tank"));
});

test("switching an RPE work item's entry mode to reps-in-reserve shows a converted, correctly-tagged input instead", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ loading_reference: { type: "rpe", value: 8 } }));

  fireEvent.change(screen.getByText("Enter as").closest("label")!.querySelector("select")!, { target: { value: "rir" } });

  assert.equal(container.querySelector('input[data-field="rpe_value"]'), null);
  const rirInput = container.querySelector('input[data-field="rir_value"]') as HTMLInputElement;
  assert.ok(rirInput);
  assert.equal(rirInput.value, "2", "RPE 8 is 2 reps in reserve (10 - rpe)");
  assert.equal(rirInput.getAttribute("data-template-kind"), "work-item");
  assert.ok(screen.getByText("RPE 8 - 2 reps in the tank"), "the caption still reflects the same underlying effort level");

  fireEvent.change(rirInput, { target: { value: "4" } });
  assert.ok(screen.getByText("RPE 6 - 4 reps in the tank"), "typing a new RIR live-updates the caption to its equivalent RPE");
});

test("a percent-1RM work item shows a Prilepin's chart reference for the current percentage", async () => {
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());

  assert.ok(screen.getByText(/Intermediate \(70-79% 1RM\)/, { exact: false }));
});

test("the Prilepin reference names its source and says the modified zones have no traceable original", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());

  const source = container.querySelector(".template-prilepin-source");
  assert.ok(source);
  assert.match(source.textContent ?? "", /Laputin NP, Oleshko VG\. Managing the Training of Weightlifters/);
  assert.match(source.textContent ?? "", /not a controlled study/);
  assert.match(source.textContent ?? "", /no traceable original/);
});

test("typing a new percent-1RM live-updates the Prilepin reference, showing both tables when their zones overlap", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());

  const percentInput = container.querySelector('input[data-field="percent_1rm"]') as HTMLInputElement;
  assert.ok(percentInput);

  fireEvent.change(percentInput, { target: { value: "60" } });

  assert.ok(screen.getByText(/Sub-maximal \(55-69% 1RM\)/, { exact: false }));
  assert.ok(screen.getByText(/Moderate volume \(50-64% 1RM, modified chart\)/, { exact: false }));
});

test("a percent-1RM value outside both Prilepin tables shows a factual no-match message", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());

  const percentInput = container.querySelector('input[data-field="percent_1rm"]') as HTMLInputElement;
  fireEvent.change(percentInput, { target: { value: "10" } });

  assert.ok(screen.getByText("No Prilepin's chart reference zone for this percentage."));
});

test("a non-percent-1RM loaded work item never shows the Prilepin reference panel", async () => {
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ loading_reference: { type: "rpe", value: 8 } }));

  assert.equal(screen.queryByText(/1RM\)/, { exact: false }), null);
});

test("a Borg-loaded work item shows the raw borg_value field and an anchor caption", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ loading_reference: { type: "borg", value: 15 } }));

  const borgInput = container.querySelector('input[data-field="borg_value"]') as HTMLInputElement;
  assert.ok(borgInput);
  assert.equal(borgInput.value, "15");
  assert.ok(screen.getByText("Borg 15 - hard effort"));
});

test("typing a new Borg value live-updates the anchor caption", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ loading_reference: { type: "borg", value: 15 } }));

  const borgInput = container.querySelector('input[data-field="borg_value"]') as HTMLInputElement;
  fireEvent.change(borgInput, { target: { value: "19" } });

  assert.ok(screen.getByText("Borg 19 - extremely hard effort"));
});

test("a CR10-loaded work item shows the raw cr10_value field and an anchor caption", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ loading_reference: { type: "cr10", value: 5 } }));

  const cr10Input = container.querySelector('input[data-field="cr10_value"]') as HTMLInputElement;
  assert.ok(cr10Input);
  assert.equal(cr10Input.value, "5");
  assert.ok(screen.getByText("CR10 5 - somewhat hard effort"));
});

test("typing a new CR10 value live-updates the anchor caption", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ loading_reference: { type: "cr10", value: 5 } }));

  const cr10Input = container.querySelector('input[data-field="cr10_value"]') as HTMLInputElement;
  fireEvent.change(cr10Input, { target: { value: "10" } });

  assert.ok(screen.getByText("CR10 10 - maximal effort"));
});

test("the exercise picker groups options by movement category and shows each exercise's equipment inline", async () => {
  installExerciseRegistryMock([
    { exercise_id: "back_squat", display_name: "Back Squat", pattern: "squat", equipment: ["barbell", "rack"] },
    { exercise_id: "bench_press", display_name: "Bench Press", pattern: "horizontal_push", equipment: ["barbell", "bench", "rack"] },
    { exercise_id: "push_up", display_name: "Push-Up", pattern: "horizontal_push", equipment: ["bodyweight"] }
  ]);
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "back_squat" }));
  await waitFor(() => assert.ok(container.querySelector('select[data-field="exercise_id"] optgroup')));

  const exerciseSelect = container.querySelector('select[data-field="exercise_id"]') as HTMLSelectElement;
  const optgroups = [...exerciseSelect.querySelectorAll("optgroup")];
  assert.deepEqual(optgroups.map((group) => group.label), ["Squat & knee", "Push"]);

  const pushGroup = optgroups.find((group) => group.label === "Push")!;
  const options = [...pushGroup.querySelectorAll("option")];
  assert.deepEqual(
    options.map((option) => option.textContent),
    ["Bench Press (Barbell, Bench, Rack)", "Push-Up (Bodyweight)"]
  );
});

test("filtering the exercise picker by equipment hides non-matching options but never hides the currently-selected exercise", async () => {
  installExerciseRegistryMock([
    { exercise_id: "back_squat", display_name: "Back Squat", pattern: "squat", equipment: ["barbell", "rack"] },
    { exercise_id: "goblet_squat", display_name: "Goblet Squat", pattern: "squat", equipment: ["dumbbell"] },
    { exercise_id: "push_up", display_name: "Push-Up", pattern: "horizontal_push", equipment: ["bodyweight"] }
  ]);
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "back_squat" }));
  await waitFor(() => assert.ok(container.querySelector('select[data-field="exercise_id"] optgroup')));

  const optionByValue = (value: string) => container.querySelector(`option[value="${value}"]`) as HTMLOptionElement;
  assert.equal(optionByValue("back_squat").hidden, false);
  assert.equal(optionByValue("goblet_squat").hidden, false);
  assert.equal(optionByValue("push_up").hidden, false);

  fireEvent.change(screen.getByLabelText("Equipment"), { target: { value: "dumbbell" } });

  assert.equal(optionByValue("goblet_squat").hidden, false, "matches the selected equipment filter");
  assert.equal(optionByValue("push_up").hidden, true, "does not use a dumbbell");
  assert.equal(optionByValue("back_squat").hidden, false, "the current selection stays visible even though it needs a barbell, not a dumbbell");
});

test("a coach filters the exercise picker by muscle group - hamstring work only, the current squat still there - and sees what the chosen exercise targets", async () => {
  installExerciseRegistryMock([
    { exercise_id: "back_squat", display_name: "Back Squat", pattern: "squat", equipment: ["barbell"], muscle_groups: ["quads", "glutes"], target_muscles: ["Quadriceps", "Glute max"], secondary_muscles: ["Adductors"] },
    { exercise_id: "romanian_deadlift", display_name: "Romanian Deadlift", pattern: "hinge", equipment: ["barbell"], muscle_groups: ["hamstrings", "glutes"], target_muscles: ["Hamstrings", "Glute max"], secondary_muscles: [] },
    { exercise_id: "nordic_curl", display_name: "Nordic Curl", pattern: "knee_flexion_isolation", equipment: ["bodyweight"], muscle_groups: ["hamstrings"], target_muscles: ["Hamstrings"], secondary_muscles: [] },
    { exercise_id: "bench_press", display_name: "Bench Press", pattern: "horizontal_push", equipment: ["barbell"], muscle_groups: ["chest"], target_muscles: ["Chest (lower and mid pec)"], secondary_muscles: [] }
  ]);
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "back_squat" }));
  await waitFor(() => assert.ok(container.querySelector('select[data-field="exercise_id"] optgroup')));
  const optionByValue = (value: string) => container.querySelector(`option[value="${value}"]`) as HTMLOptionElement;
  assert.ok(screen.getByText("Targets: Quadriceps, Glute max · Also works: Adductors"));

  fireEvent.change(screen.getByLabelText("Muscle group"), { target: { value: "hamstrings" } });
  assert.equal(optionByValue("romanian_deadlift").hidden, false);
  assert.equal(optionByValue("nordic_curl").hidden, false);
  assert.equal(optionByValue("bench_press").hidden, true, "a bench press is not hamstring work");
  assert.equal(optionByValue("back_squat").hidden, false, "the exercise already chosen stays visible");

  fireEvent.change(screen.getByLabelText("Search exercises"), { target: { value: "nordic" } });
  assert.equal(optionByValue("nordic_curl").hidden, false, "search narrows within the muscle group");
  assert.equal(optionByValue("romanian_deadlift").hidden, true);
  fireEvent.change(screen.getByLabelText("Search exercises"), { target: { value: "" } });

  fireEvent.change(container.querySelector('select[data-field="exercise_id"]') as HTMLSelectElement, { target: { value: "nordic_curl" } });
  assert.ok(screen.getByText("Targets: Hamstrings"));
});

test("the exercise picker surfaces equipment_alternatives (not just equipment_requirements) and prefers the equipment catalog's own display_label over a titleCased id", async () => {
  installExerciseRegistryMock(
    [
      { exercise_id: "back_squat", display_name: "Back Squat", pattern: "squat", equipment: ["barbell", "rack"], equipment_alternatives: ["squat_bar", "safety_squat_bar"] }
    ],
    [
      { equipment_id: "barbell", display_label: "Barbell" },
      { equipment_id: "rack", display_label: "Rack" },
      { equipment_id: "squat_bar", display_label: "Squat Bar (specialty)" },
      { equipment_id: "safety_squat_bar", display_label: "Safety Squat Bar (specialty)" }
    ]
  );
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "back_squat" }));
  await waitFor(() => assert.ok(container.querySelector('select[data-field="exercise_id"] option')));

  const option = container.querySelector('option[value="back_squat"]') as HTMLOptionElement;
  assert.equal(option.textContent, "Back Squat (Barbell, Rack, Squat Bar (specialty), Safety Squat Bar (specialty))");

  assert.ok(screen.getByText("Squat Bar (specialty)"), "the equipment filter dropdown also uses the catalog display_label");
});

test("a grouped work item shows the grouping-type select and an Ungroup button, not Group with next", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ group_id: "group_1", group_type: "superset" }));

  assert.ok(container.querySelector('select[data-field="group_type"]'));
  assert.ok(screen.getByText("Ungroup"));
  assert.equal(screen.queryByText("Group with next"), null);
});

test("the grouping-type select offers Complex, AMRAP, EMOM and For time alongside the existing Superset/Circuit options", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ group_id: "group_1", group_type: "superset" }));

  const groupTypeSelect = container.querySelector('select[data-field="group_type"]') as HTMLSelectElement;
  const optionValues = [...groupTypeSelect.querySelectorAll("option")].map((option) => option.getAttribute("value"));
  assert.deepEqual(optionValues, ["superset", "circuit", "complex", "amrap", "emom", "for_time"]);
});

test("a complex-grouped work item shows informational same-weight text, not a new numeric input", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ group_id: "group_1", group_type: "complex" }));

  assert.ok(screen.getByText(/complex: every exercise in this group must use the same fixed weight/iu));
  assert.equal(container.querySelector('input[data-field="group_time_cap_seconds"]'), null);
  assert.equal(container.querySelector('input[data-field="group_round_seconds"]'), null);
});

test("an amrap-grouped work item shows a shared time-cap input", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ group_id: "group_1", group_type: "amrap", group_time_cap_seconds: 600 }));

  const timeCapInput = container.querySelector('input[data-field="group_time_cap_seconds"]') as HTMLInputElement;
  assert.ok(timeCapInput);
  assert.equal(timeCapInput.value, "600");
  assert.equal(container.querySelector('input[data-field="group_round_seconds"]'), null);
});

test("a for_time-grouped work item also shows the shared time-cap input", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ group_id: "group_1", group_type: "for_time", group_time_cap_seconds: 480 }));

  const timeCapInput = container.querySelector('input[data-field="group_time_cap_seconds"]') as HTMLInputElement;
  assert.ok(timeCapInput);
  assert.equal(timeCapInput.value, "480");
});

test("a coach writing rounds of running and wall balls sets the rounds on a for-time group, next to its cap", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ group_id: "group_1", group_type: "for_time", group_time_cap_seconds: 3000, group_total_rounds: 4 }));

  const rounds = container.querySelector('input[data-field="group_total_rounds"]') as HTMLInputElement;
  assert.ok(rounds);
  assert.equal(rounds.value, "4");
  assert.equal(rounds.closest("label")?.textContent?.startsWith("Rounds"), true);
  assert.ok(screen.getByText(/does every exercise in order, then starts again/u));
});

test("a for-time group with no rounds set shows one round", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ group_id: "group_1", group_type: "for_time", group_time_cap_seconds: 480 }));
  assert.equal((container.querySelector('input[data-field="group_total_rounds"]') as HTMLInputElement).value, "1");
});

test("a group's type, cap and rounds are set once, on its first exercise; the others say where", async () => {
  const run = storedWorkItemToDraft({ exercise_id: "tempo_run", group_id: "g1", group_type: "for_time", group_time_cap_seconds: 3000, group_total_rounds: 4 }, 0);
  const wallBall = storedWorkItemToDraft({ exercise_id: "wall_ball", group_id: "g1", group_type: "for_time", group_time_cap_seconds: 3000, group_total_rounds: 4 }, 1);
  const session = { ...newTemplateSession(1), work_items: [run, wallBall] };
  const week = { ...newTemplateWeek(1), sessions: [session] };
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draft({ blocks: [{ ...newTemplateBlock(1), weeks: [week] }] }));

  for (const field of ["group_type", "group_time_cap_seconds", "group_total_rounds"]) {
    const controls = container.querySelectorAll(`[data-field="${field}"]`);
    assert.equal(controls.length, 1, `${field} shown once`);
    assert.equal((controls[0] as HTMLElement).dataset.workItemIndex, "0");
  }
  assert.ok(screen.getByText("For time with exercise 1 - set the grouping there."));
  assert.equal(screen.getAllByText("Ungroup").length, 2, "either exercise can still leave the group");
});

test("an emom-grouped work item shows round-length and total-rounds inputs instead of a time cap", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ group_id: "group_1", group_type: "emom", group_round_seconds: 60, group_total_rounds: 10 }));

  const roundSecondsInput = container.querySelector('input[data-field="group_round_seconds"]') as HTMLInputElement;
  const totalRoundsInput = container.querySelector('input[data-field="group_total_rounds"]') as HTMLInputElement;
  assert.ok(roundSecondsInput);
  assert.ok(totalRoundsInput);
  assert.equal(roundSecondsInput.value, "60");
  assert.equal(totalRoundsInput.value, "10");
  assert.equal(container.querySelector('input[data-field="group_time_cap_seconds"]'), null);
});

test("the sole block/week/session cannot be removed, but a second one can", async () => {
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());
  assert.equal(screen.queryByText("Remove block"), null);

  const twoBlocks = draftWithWorkItem();
  twoBlocks.blocks.push(newTemplateBlock(2));
  cleanup();
  render(<CoachProgrammeBuilderTree />);
  await broadcast(twoBlocks);
  assert.equal(screen.getAllByText("Remove block").length, 2);
});

test("move up/down is disabled at the first/last block", async () => {
  const draftWithTwoBlocks = draftWithWorkItem();
  draftWithTwoBlocks.blocks.push(newTemplateBlock(2));
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithTwoBlocks);

  const upButtons = screen.getAllByLabelText("Move block up") as HTMLButtonElement[];
  const downButtons = screen.getAllByLabelText("Move block down") as HTMLButtonElement[];
  assert.equal(upButtons[0].disabled, true);
  assert.equal(downButtons[0].disabled, false);
  assert.equal(upButtons[1].disabled, false);
  assert.equal(downButtons[1].disabled, true);
});

test("Add week is disabled once a block reaches 52 weeks", async () => {
  const fullBlock = draftWithWorkItem();
  fullBlock.blocks[0].weeks = Array.from({ length: 52 }, (_, index) => newTemplateWeek(index + 1));
  render(<CoachProgrammeBuilderTree />);
  await broadcast(fullBlock);

  const addWeekButton = screen.getByText("+ Add week") as HTMLButtonElement;
  assert.equal(addWeekButton.disabled, true);
});

test("shows the event-bound calendar strip only when the draft has an event plan and the block has calendar dates", async () => {
  const boundDraft = draftWithWorkItem({}, { calendar_start_date: "2026-09-01", calendar_end_date: "2026-09-07" });
  boundDraft.event_plan = { event_name: "Nationals" };
  render(<CoachProgrammeBuilderTree />);
  await broadcast(boundDraft);

  assert.ok(document.querySelector(".block-calendar-strip"));
});

test("does not show the calendar strip when there is no bound event, even with calendar dates set", async () => {
  const unboundDraft = draftWithWorkItem({}, { calendar_start_date: "2026-09-01", calendar_end_date: "2026-09-07" });
  render(<CoachProgrammeBuilderTree />);
  await broadcast(unboundDraft);

  assert.equal(document.querySelector(".block-calendar-strip"), null);
});

test("re-renders when the legacy builder broadcasts an updated draft (e.g. a block was added)", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());
  assert.equal(container.querySelectorAll(".template-block").length, 1);

  const twoBlocks = draftWithWorkItem();
  twoBlocks.blocks.push(newTemplateBlock(2));
  await broadcast(twoBlocks);
  assert.equal(container.querySelectorAll(".template-block").length, 2);
});

test("clears back to nothing once the legacy builder broadcasts a null draft (closed)", async () => {
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem());
  assert.equal(container.querySelectorAll(".template-block").length, 1);

  await broadcast(null);
  assert.equal(container.innerHTML, "");
});

// DEV NOTE: FULL-UI-35 coach programme builder exercise-info toggle -
// covers useExerciseHowto.ts, the last remaining app.js render call site
// (formerly toggleTemplateWorkItemInfo()/loadExerciseHowto()/
// renderExerciseHowto(), now deleted). Each test below uses its own
// unique exercise_id, since useExerciseHowto's howtoCache is a shared
// module-level Map that persists across tests in this file.
function installHowtoMock(routes: Record<string, unknown>) {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/templates/exercises")) {
      return {
        ok: true, status: 200,
        json: async () => ({ ok: true, exercises: [], equipment_catalog: [] }),
        text: async () => JSON.stringify({ ok: true, exercises: [], equipment_catalog: [] })
      } as Response;
    }
    for (const [routeFragment, body] of Object.entries(routes)) {
      if (path.includes(routeFragment)) {
        return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } as Response;
      }
    }
    throw new Error(`unexpected fetch in test: ${path}`);
  }) as typeof fetch;
}

test("the exercise-info panel is collapsed by default and expands on click, fetching and showing content", async () => {
  installHowtoMock({
    "/content": {
      instruction: { detailed: ["Set up under the bar.", "Brace and descend."] },
      coaching_cues: ["Knees out"],
      common_faults: ["Heels rising"]
    },
    "/reference-media": { reference_media: null }
  });
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "howto_expand_1" }));

  const panel = document.querySelector(".template-work-item-info") as HTMLElement;
  assert.equal(panel.hidden, true);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Exercise info" }));
  });
  await waitFor(() => assert.ok(screen.queryByText("Set up under the bar.")));

  assert.equal(panel.hidden, false);
  assert.ok(screen.getByText("Brace and descend."));
  assert.ok(screen.getByText("Coaching cues"));
  assert.ok(screen.getByText("Knees out"));
  assert.ok(screen.getByText("Common faults"));
  assert.ok(screen.getByText("Heels rising"));
});

test("the coach's builder call site always shows full content regardless of any athlete's declared instruction density", async () => {
  document.documentElement.dataset.instructionDensity = "minimal";
  installHowtoMock({
    "/content": { instruction: { detailed: ["Step one."] }, coaching_cues: ["Cue one"], common_faults: ["Fault one"] },
    "/reference-media": { reference_media: null }
  });
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "howto_density_1" }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Exercise info" }));
  });
  await waitFor(() => assert.ok(screen.queryByText("Step one.")));

  // "minimal" would normally suppress cues/faults for the athlete's own
  // view - the coach's call site must never be gated by it.
  assert.ok(screen.getByText("Cue one"));
  assert.ok(screen.getByText("Fault one"));
  delete document.documentElement.dataset.instructionDensity;
});

test("clicking Exercise info again while open collapses the panel", async () => {
  installHowtoMock({
    "/content": { instruction: { detailed: ["Step one."] } },
    "/reference-media": { reference_media: null }
  });
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "howto_collapse_1" }));

  const panel = document.querySelector(".template-work-item-info") as HTMLElement;
  const button = screen.getByRole("button", { name: "Exercise info" });

  await act(async () => { fireEvent.click(button); });
  await waitFor(() => assert.equal(panel.hidden, false));

  await act(async () => { fireEvent.click(button); });
  assert.equal(panel.hidden, true);
});

test("reopening after closing reuses the cached content instead of re-fetching", async () => {
  let fetchCount = 0;
  function textOf(body: unknown) {
    return async () => JSON.stringify(body);
  }
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/templates/exercises")) {
      const body = { ok: true, exercises: [], equipment_catalog: [] };
      return { ok: true, status: 200, json: async () => body, text: textOf(body) } as Response;
    }
    if (path.includes("/content")) {
      fetchCount += 1;
      const body = { instruction: { detailed: ["Cached step."] } };
      return { ok: true, status: 200, json: async () => body, text: textOf(body) } as Response;
    }
    if (path.includes("/reference-media")) {
      const body = { reference_media: null };
      return { ok: true, status: 200, json: async () => body, text: textOf(body) } as Response;
    }
    throw new Error(`unexpected fetch in test: ${path}`);
  }) as typeof fetch;

  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "howto_cache_1" }));
  const button = screen.getByRole("button", { name: "Exercise info" });

  await act(async () => { fireEvent.click(button); });
  await waitFor(() => assert.ok(screen.queryByText("Cached step.")));
  await act(async () => { fireEvent.click(button); });
  await act(async () => { fireEvent.click(button); });
  await waitFor(() => assert.ok(screen.queryByText("Cached step.")));

  assert.equal(fetchCount, 1);
});

test("shows a factual error state when the content fetch fails", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/templates/exercises")) {
      return { ok: true, status: 200, json: async () => ({ ok: true, exercises: [], equipment_catalog: [] }), text: async () => "{}" } as Response;
    }
    if (path.includes("/content")) return { ok: false, status: 500, json: async () => ({}), text: async () => "" } as Response;
    if (path.includes("/reference-media")) return { ok: true, status: 200, json: async () => ({ reference_media: null }), text: async () => "{}" } as Response;
    throw new Error(`unexpected fetch in test: ${path}`);
  }) as typeof fetch;

  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "howto_error_1" }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Exercise info" }));
  });
  await waitFor(() => assert.ok(screen.queryByText("Instructions could not be loaded right now.")));
});

test("shows a prompt to select an exercise first, with no fetch, when the work item has none chosen", async () => {
  let fetchedHowtoRoute = false;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/templates/exercises")) {
      return { ok: true, status: 200, json: async () => ({ ok: true, exercises: [], equipment_catalog: [] }), text: async () => "{}" } as Response;
    }
    if (path.includes("/content") || path.includes("/reference-media")) fetchedHowtoRoute = true;
    return { ok: true, status: 200, json: async () => ({}), text: async () => "{}" } as Response;
  }) as typeof fetch;

  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "" }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Exercise info" }));
  });

  assert.ok(screen.getByText("Select an exercise to view instructions."));
  assert.equal(fetchedHowtoRoute, false);
});

// --- Phone summary rows: each exercise reads as one line until opened ---

test("a coach scanning a session on a phone reads each exercise as one line: 4 × 5 @ 80% 1RM · 3:00 rest", () => {
  const base = storedWorkItemToDraft({ exercise_id: "back_squat" }, 0);
  assert.equal(workItemSummary({ ...base, planned_sets: 4, prescription_mode: "reps", rep_mode: "fixed", planned_reps: 5, load_mode: "percent_1rm", percent_1rm: 80, rest_seconds: 180 }), "4 × 5 @ 80% 1RM · 3:00 rest");
  assert.equal(workItemSummary({ ...base, planned_sets: 3, prescription_mode: "reps", rep_mode: "range", rep_min: 8, rep_max: 12, load_mode: "rpe", rpe_value: 8, rest_seconds: 90 }), "3 × 8–12 @ RPE 8 · 1:30 rest");
  assert.equal(workItemSummary({ ...base, planned_sets: 3, prescription_mode: "duration", duration_mode: "fixed", planned_duration_seconds: 45, load_mode: "bodyweight", rest_seconds: 60 }), "3 × 45s bodyweight · 1:00 rest");
  assert.equal(workItemSummary({ ...base, planned_sets: 4, prescription_mode: "distance", distance_mode: "fixed", planned_distance_value: 20, distance_unit: "meters", load_mode: "fixed_weight", weight_value: 120, weight_unit: "kg", rest_seconds: 120 }), "4 × 20 m @ 120 kg · 2:00 rest");
  assert.equal(workItemSummary({ ...base, planned_sets: 5, prescription_mode: "duration", duration_mode: "fixed", planned_duration_seconds: 90, load_mode: "bodyweight", rest_seconds: 0, group_id: "g1", group_type: "emom" }), "5 × 1:30 bodyweight · EMOM");
});

test("a chosen exercise starts as its summary line and opens on tap; one with nothing chosen yet starts open", async () => {
  installExerciseRegistryMock([{ exercise_id: "back_squat", display_name: "Back Squat", pattern: "squat", equipment: ["barbell", "rack"] }]);
  const { container } = render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ exercise_id: "back_squat", planned_sets: 4, planned_reps: 5, load_mode: "percent_1rm", percent_1rm: 80, rest_seconds: 180 }));
  await waitFor(() => assert.ok(screen.getByRole("button", { name: "Edit exercise 1: Back Squat" })));

  const item = container.querySelector(".template-work-item") as HTMLElement;
  assert.equal(item.dataset.open, "false");
  fireEvent.click(screen.getByRole("button", { name: "Edit exercise 1: Back Squat" }));
  assert.equal(item.dataset.open, "true");
  assert.equal(screen.getByRole("button", { name: "Close exercise 1: Back Squat" }).getAttribute("aria-expanded"), "true");

  cleanup();
  const fresh = render(<CoachProgrammeBuilderTree />);
  await broadcast(draft());
  await waitFor(() => assert.ok(fresh.container.querySelector(".template-work-item")));
  assert.equal((fresh.container.querySelector(".template-work-item") as HTMLElement).dataset.open, "true", "a just-added exercise opens straight to its fields");
});

// A saved 12-week programme opened to edit: three saved weeks in one block.
function savedThreeWeekDraft(): ProgrammeDraft {
  const item = (exerciseId: string, index: number, segment = "working") => ({ ...storedWorkItemToDraft({ exercise_id: exerciseId, segment }, index), work_item_id: `wi_${exerciseId}_${index}` });
  const session = (title: string, n: number) => ({ ...newTemplateSession(n), session_id: `s_${title}_${n}`, title, work_items: [item("arm_circles", 0, "warm_up"), item("snatch", 1), item("back_squat", 2)] });
  const week = (n: number) => ({ ...newTemplateWeek(n), week_id: `w_${n}`, sessions: [session("Snatch and back squat", 1), session("Clean and jerk", 2)] });
  return draft({ blocks: [{ ...newTemplateBlock(1), block_id: "b_1", name: "Foundation", weeks: [week(1), week(2), week(3)] }] });
}

test("a long programme opens with only the first week of each block open, each later week a one-line summary, and every exercise a one-line summary", async () => {
  installExerciseRegistryMock([{ exercise_id: "snatch", display_name: "Snatch" }, { exercise_id: "back_squat", display_name: "Back squat" }, { exercise_id: "arm_circles", display_name: "Arm circles" }]);
  render(<CoachProgrammeBuilderTree />);
  await broadcast(savedThreeWeekDraft());
  const weeks = [...document.querySelectorAll(".template-week")];
  assert.deepEqual(weeks.map((week) => week.getAttribute("data-open")), ["true", "false", "false"]);
  assert.equal(weeks[1].querySelector(".builder-collapsed-summary")?.textContent, "2 sessions · Snatch and back squat, Clean and jerk");
  assert.equal((weeks[1].querySelector(".builder-collapsible-body") as HTMLElement).hidden, true, "hidden, not removed - the inputs stay for the legacy listeners");
  assert.ok(weeks[1].querySelector(".template-session-title-field input"), "a collapsed week's inputs are still in the page");
  assert.ok([...document.querySelectorAll(".template-work-item")].every((item) => item.getAttribute("data-open") === "false"), "chosen exercises start as summaries");
});

test("a collapsed day names its main lifts, not its warm-up", async () => {
  installExerciseRegistryMock([{ exercise_id: "snatch", display_name: "Snatch" }, { exercise_id: "back_squat", display_name: "Back squat" }, { exercise_id: "arm_circles", display_name: "Arm circles" }]);
  render(<CoachProgrammeBuilderTree />);
  await broadcast(savedThreeWeekDraft());
  await waitFor(() => assert.ok(document.querySelector(".template-session-title-field")));
  const firstSession = document.querySelector(".template-session") as HTMLElement;
  fireEvent.click(firstSession.querySelector(":scope > .template-session-header .builder-collapse-toggle") as HTMLElement);
  await waitFor(() => assert.equal(firstSession.getAttribute("data-open"), "false"));
  assert.match(firstSession.querySelector(".builder-collapsed-summary")?.textContent ?? "", /^2 exercises · Snatch, Back squat · plus warm-up and cool-down$/u);
});

test("Collapse all folds every block, week and day; Expand all opens them again", async () => {
  installExerciseRegistryMock([]);
  render(<CoachProgrammeBuilderTree />);
  await broadcast(savedThreeWeekDraft());
  await act(async () => { fireEvent.click(screen.getByText("Collapse all")); });
  assert.ok([...document.querySelectorAll(".template-block, .template-week, .template-session")].every((node) => node.getAttribute("data-open") === "false"));
  assert.equal(document.querySelector(".template-block .builder-collapsed-summary")?.textContent, "3 weeks · 6 sessions");
  await act(async () => { fireEvent.click(screen.getByText("Expand all")); });
  assert.ok([...document.querySelectorAll(".template-block, .template-week, .template-session")].every((node) => node.getAttribute("data-open") === "true"));
});

test("a new session starts with one exercise row - the coach adds more as it needs them, nothing presumed", () => {
  assert.equal(newTemplateSession(1).work_items.length, 1);
  assert.equal(newTemplateBlock(1).weeks[0].sessions[0].work_items.length, 1, "a new programme's first session too");
});

test("a closed exercise row keeps its own sets / reps / load / rest inputs editable - the same inputs the full editor uses, never copies", async () => {
  installExerciseRegistryMock([{ exercise_id: "back_squat", display_name: "Back squat" }]);
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ planned_sets: 4, planned_reps: 5, load_mode: "percent_1rm", rest_seconds: 240 }));
  const item = document.querySelector(".template-work-item") as HTMLElement;
  assert.equal(item.getAttribute("data-open"), "false");
  const core = [...item.querySelectorAll(".core-field")].map((label) => [label.getAttribute("data-short"), (label.querySelector("input") as HTMLInputElement).value]);
  assert.deepEqual(core, [["Sets", "4"], ["Reps", "5"], ["% 1RM", "75"], ["Rest", "4:00"]]);
  assert.equal(item.querySelectorAll('[data-field="planned_sets"]').length, 1, "one sets input per exercise");
});

test("a day's warm-up and cool-down drills fold into one closed line each, around its main lifts", async () => {
  installExerciseRegistryMock([]);
  const item = (exerciseId: string, index: number, segment: string) => ({ ...storedWorkItemToDraft({ exercise_id: exerciseId, segment }, index), work_item_id: `wi_${index}` });
  const session = { ...newTemplateSession(1), work_items: [item("arm_circles", 0, "warm_up"), item("leg_swings", 1, "warm_up"), item("back_squat", 2, "working"), item("bench_press", 3, "working"), item("hip_flexor_stretch", 4, "cool_down")] };
  const week = { ...newTemplateWeek(1), sessions: [session] };
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draft({ blocks: [{ ...newTemplateBlock(1), weeks: [week] }] }));
  const bookends = [...document.querySelectorAll(".builder-bookend")] as HTMLDetailsElement[];
  assert.deepEqual(bookends.map((details) => [details.querySelector("summary")?.textContent, details.open, details.querySelectorAll(".template-work-item").length]), [["Warm-up · 2 drills", false, 2], ["Cool-down · 1 drill", false, 1]]);
  assert.equal(document.querySelectorAll(".template-work-item").length, 5, "every drill stays in the page");
});

test("a coach types rest in minutes and seconds; the programme still stores seconds", async () => {
  installExerciseRegistryMock([{ exercise_id: "back_squat", display_name: "Back squat" }]);
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ rest_seconds: 120 }));
  const label = document.querySelector(".template-rest-field") as HTMLElement;
  const typed = label.querySelector('input[type="text"]') as HTMLInputElement;
  const stored = label.querySelector('[data-field="rest_seconds"]') as HTMLInputElement;
  assert.equal(typed.value, "2:00");
  let seen = "";
  document.addEventListener("input", (event) => { if ((event.target as HTMLElement).dataset?.field === "rest_seconds") seen = (event.target as HTMLInputElement).value; });
  for (const [text, seconds, shown] of [["1:30", "90", "1:30"], ["3", "180", "3:00"], ["90", "90", "1:30"], ["0:45", "45", "0:45"]]) {
    await act(async () => { fireEvent.change(typed, { target: { value: text } }); fireEvent.blur(typed); });
    assert.equal(stored.value, seconds, text);
    assert.equal(typed.value, shown, text);
  }
  assert.equal(seen, "45", "the legacy builder hears each change as an input on the seconds field");
  await act(async () => { fireEvent.change(typed, { target: { value: "20:00" } }); fireEvent.blur(typed); });
  assert.equal(stored.value, "45", "more than 15:00 is not taken");
  assert.equal(typed.getAttribute("aria-invalid"), "true");
});

test("rest in minutes:seconds parses the way a coach types it", () => {
  assert.equal(parseRest("1:30"), 90);
  assert.equal(parseRest("3"), 180);
  assert.equal(parseRest("2.5"), 150);
  assert.equal(parseRest("90"), 90);
  assert.equal(parseRest("45s"), 45);
  assert.equal(parseRest("0:00"), 0);
  assert.equal(parseRest("15:00"), 900);
  assert.equal(parseRest("15:01"), null);
  assert.equal(parseRest("1:75"), null);
  assert.equal(parseRest("abc"), null);
});

test("typing more than 12 sets shows a check-it note as the coach types - and saving is never blocked", async () => {
  installExerciseRegistryMock([{ exercise_id: "back_squat", display_name: "Back squat" }]);
  render(<CoachProgrammeBuilderTree />);
  await broadcast(draftWithWorkItem({ planned_sets: 4 }));
  const sets = document.querySelector('[data-field="planned_sets"]') as HTMLInputElement;
  assert.equal(document.querySelector("[data-testid='sets-warning']"), null);
  await act(async () => { fireEvent.change(sets, { target: { value: "12" } }); });
  assert.equal(document.querySelector("[data-testid='sets-warning']"), null, "12 x 2 speed work is normal");
  await act(async () => { fireEvent.change(sets, { target: { value: "20" } }); });
  assert.match(document.querySelector("[data-testid='sets-warning']")?.textContent ?? "", /20 sets is a lot for one exercise/u);
  assert.equal(sets.max, "30");
});

test("a lift written set by set reads as its lines in the summary: 5 @ 50%, 4 @ 60%, 2 × 3 @ 70%, 3+ @ 75%", () => {
  const item = { ...storedWorkItemToDraft({ exercise_id: "back_squat", planned_sets: 5, rest_seconds: 180, loading_reference: { type: "percent_1rm", value: 50, maximum: 75 },
    set_plan: [{ sets: 1, reps: 5, value: 50 }, { sets: 1, reps: 4, value: 60 }, { sets: 2, reps: 3, value: 70 }, { sets: 1, reps: 3, value: 75, amrap: true }] }, 0) };
  assert.equal(item.set_mode, "per_set");
  assert.equal(workItemSummary(item), "5 @ 50%, 4 @ 60%, 2 × 3 @ 70%, 3+ @ 75% · 3:00 rest");
});
