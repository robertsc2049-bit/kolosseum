import React from "react";

import { type JsonRecord } from "../../api/transport";
import { InfoTooltip } from "../../components/InfoTooltip";
import { borgAnchorLabel, cr10AnchorLabel, formatDate, parseRest, reserveToRpe, restDuration, restLabel, rpeReserveLabel, rpeToReserve, sentenceCase, titleCase } from "../../utils/format";
import { lookupPrilepinZones } from "../../../../shared/prilepin-reference/prilepinChartReference.mjs";
import { maxPercentFor } from "../../../../shared/strength-reference/parentLifts.mjs";
import { ExerciseHowtoBody } from "../../components/ExerciseHowtoBody";
import { MuscleGroupSelect } from "../../components/MuscleGroupSelect";
import { PhoneMore, isPhone } from "../../components/PhoneMore";
import { WeeklyMuscleVolume } from "../../components/WeeklyMuscleVolume";
import { ExerciseSearchInput } from "../../components/ExerciseSearchInput";
import { inMuscleGroup, matchesExerciseSearch, musclesText } from "../../utils/muscleGroups";
import {
  EXERCISE_CATEGORY_ORDER,
  exerciseCategory,
  templateCounts,
  type ProgrammeBlockDraft,
  type ProgrammeSessionDraft,
  type ProgrammeWeekDraft,
  type ProgrammeWorkItemDraft,
  MAX_PLANNED_SETS,
  setsWarning
} from "./programmeDraft";
import { BlockProgressionPanel } from "./BlockProgressionPanel";
import { CoachDemoVideoEditor } from "./CoachDemoVideoEditor";
import { useExerciseHowto } from "./useExerciseHowto";
import { useProgrammeBuilderDraft } from "./useProgrammeBuilderDraft";

// DEV NOTE: FULL-UI-05B programme builder tree (block -> week -> session ->
// exercise) - ported field-for-field from public/app/app.js's
// renderTemplateBlocks()/renderTemplateWeek()/renderTemplateSession()/
// renderTemplateWorkItem()/renderTemplateRepControls()/
// DurationControls()/DistanceControls()/PrescriptionControls()/
// LoadControls()/templateExerciseOptions()/templateWorkItemAttributes(),
// mounted DIRECTLY into the existing #templateBlocks container (kept, not
// replaced - same technique as CoachProgrammeBuilderValidationList.tsx).
// #templateBlocks already carries THREE delegated listeners from
// bootstrap - input/change (updateTemplateFieldFromControl(), keyed off
// each control's data-template-kind/data-*-index/data-field attributes)
// and click (branching on ~18 button CSS classes: add/remove/duplicate/
// move-template-block/week/session/work-item, group/ungroup-work-item,
// template-work-item-info-toggle). Every control below carries the EXACT
// SAME attributes/classes the legacy markup did, so real user
// interaction bubbles up to those untouched listeners and drives the
// SAME untouched mutation functions (addTemplateBlock, moveTemplateWeek,
// etc.) - zero mutation logic is ported here, only rendering. Every
// number/text/select/textarea below is deliberately UNCONTROLLED
// (defaultValue, no onChange) so the browser's native typing is never
// fought by React; legacy mutates state.templateDraft then calls
// rerenderTemplateBuilder(), which broadcasts the new draft (see
// useProgrammeBuilderDraft.ts) and this component re-renders from that
// external truth, exactly mirroring the full-teardown-and-rebuild legacy
// used to do with innerHTML.
//
// The one former exception, .template-work-item-info (the "Exercise
// info" toggle's target, previously an empty placeholder div for
// app.js's toggleTemplateWorkItemInfo() to imperatively populate), is now
// fully React too - see useExerciseHowto.ts, a hook (not a self-contained
// component) since BuilderWorkItem needs its button inside
// .builder-action-row (a flex row, alongside Move/Duplicate/Remove) and
// its panel as a standalone block right after - two different DOM
// positions sharing one toggle state. This button is the one exception
// to every other control's data-template-kind/#templateBlocks-delegated-
// click convention: it carries no data-* attributes and a plain onClick,
// since it triggers no draft mutation at all. This was the last
// remaining app.js render call site (loadExerciseHowto()/
// renderExerciseHowto(), now deleted from app.js entirely) - the exact
// same rendering is shared with the athlete session view via
// components/ExerciseHowtoBody.tsx.

function workItemAttrs(blockIndex: number, weekIndex: number, sessionIndex: number, workItemIndex: number, field: string) {
  return {
    "data-template-kind": "work-item",
    "data-block-index": blockIndex,
    "data-week-index": weekIndex,
    "data-session-index": sessionIndex,
    "data-work-item-index": workItemIndex,
    "data-field": field
  };
}

// Rest typed in minutes and seconds ("1:30"). The builder's state is still
// kept in seconds: a hidden number input carries the data-field the legacy
// builder reads, and is updated (with a bubbling input event) whenever the
// coach's minutes:seconds parse to a valid rest. On leaving the box it shows
// what it understood - "3" becomes "3:00", "90" becomes "1:30".
function RestInput({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const hidden = React.useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = React.useState(false);
  const shown = (seconds: number) => restDuration(seconds) || "0:00";
  const apply = (text: string) => {
    const seconds = parseRest(text);
    setInvalid(seconds === null);
    if (seconds === null || !hidden.current || Number(hidden.current.value) === seconds) return seconds;
    hidden.current.value = String(seconds);
    hidden.current.dispatchEvent(new Event("input", { bubbles: true }));
    return seconds;
  };
  return (
    <label className="template-rest-field core-field" data-short="Rest">
      <span>Rest (min:sec)</span>
      <input
        type="text"
        inputMode="numeric"
        placeholder="m:ss"
        defaultValue={shown(Number(workItem.rest_seconds))}
        aria-invalid={invalid || undefined}
        title="Minutes and seconds, e.g. 1:30 or 3:00"
        onChange={(event) => { apply(event.currentTarget.value); }}
        onBlur={(event) => {
          const seconds = apply(event.currentTarget.value);
          if (seconds !== null) event.currentTarget.value = shown(seconds);
        }}
      />
      <input ref={hidden} type="number" hidden readOnly tabIndex={-1} min={0} max={900} defaultValue={workItem.rest_seconds} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "rest_seconds")} />
      {invalid ? <small className="field-error">Minutes:seconds, up to 15:00 - e.g. 1:30</small> : null}
    </label>
  );
}

type WorkItemControlProps = {
  workItem: ProgrammeWorkItemDraft;
  blockIndex: number;
  weekIndex: number;
  sessionIndex: number;
  workItemIndex: number;
};

function RepControls({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const rangeMode = workItem.rep_mode === "range";
  return (
    <fieldset className="template-prescription-card">
      <legend>Repetitions</legend>
      <div className="template-prescription-fields">
        <label className="template-method-field">
          <span>Method</span>
          <select defaultValue={rangeMode ? "range" : "fixed"} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "rep_mode")}>
            <option value="fixed">Fixed reps</option>
            <option value="range">Rep range</option>
          </select>
        </label>
        {rangeMode ? (
          <>
            <label className="core-field" data-short="Min reps"><span>Minimum</span><input type="number" min={1} max={100} step={1} defaultValue={workItem.rep_min} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "rep_min")} /></label>
            <label className="core-field" data-short="Max reps"><span>Maximum</span><input type="number" min={1} max={100} step={1} defaultValue={workItem.rep_max} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "rep_max")} /></label>
          </>
        ) : (
          <label className="core-field" data-short="Reps"><span>Reps</span><input type="number" min={1} max={100} step={1} defaultValue={workItem.planned_reps} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "planned_reps")} /></label>
        )}
        <label className="template-tempo-field">
          <span>Tempo (optional)</span>
          <input type="text" maxLength={7} placeholder="3-1-X-0" defaultValue={workItem.tempo ?? ""} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "tempo")} />
        </label>
      </div>
    </fieldset>
  );
}

function DurationControls({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const rangeMode = workItem.duration_mode === "range";
  return (
    <fieldset className="template-prescription-card">
      <legend>Duration</legend>
      <div className="template-prescription-fields">
        <label className="template-method-field">
          <span>Method</span>
          <select defaultValue={rangeMode ? "range" : "fixed"} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "duration_mode")}>
            <option value="fixed">Fixed hold</option>
            <option value="range">Hold range</option>
          </select>
        </label>
        {rangeMode ? (
          <>
            <label className="core-field" data-short="Min s"><span>Minimum (s)</span><input type="number" min={1} max={1800} step={1} defaultValue={workItem.duration_min_seconds} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "duration_min_seconds")} /></label>
            <label className="core-field" data-short="Max s"><span>Maximum (s)</span><input type="number" min={1} max={1800} step={1} defaultValue={workItem.duration_max_seconds} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "duration_max_seconds")} /></label>
          </>
        ) : (
          <label className="core-field" data-short="Secs"><span>Seconds</span><input type="number" min={1} max={1800} step={1} defaultValue={workItem.planned_duration_seconds} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "planned_duration_seconds")} /></label>
        )}
      </div>
    </fieldset>
  );
}

function DistanceControls({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const rangeMode = workItem.distance_mode === "range";
  return (
    <fieldset className="template-prescription-card">
      <legend>Distance</legend>
      <div className="template-prescription-fields">
        <label className="template-method-field">
          <span>Method</span>
          <select defaultValue={rangeMode ? "range" : "fixed"} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "distance_mode")}>
            <option value="fixed">Fixed distance</option>
            <option value="range">Distance range</option>
          </select>
        </label>
        {rangeMode ? (
          <>
            <label className="core-field" data-short="Min dist"><span>Minimum</span><input type="number" min={0.1} max={10000} step={0.1} defaultValue={workItem.distance_min_value} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "distance_min_value")} /></label>
            <label className="core-field" data-short="Max dist"><span>Maximum</span><input type="number" min={0.1} max={10000} step={0.1} defaultValue={workItem.distance_max_value} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "distance_max_value")} /></label>
          </>
        ) : (
          <label className="core-field" data-short="Dist"><span>Distance</span><input type="number" min={0.1} max={10000} step={0.1} defaultValue={workItem.planned_distance_value} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "planned_distance_value")} /></label>
        )}
        <label>
          <span>Unit</span>
          <select defaultValue={workItem.distance_unit} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "distance_unit")}>
            <option value="meters">meters</option>
            <option value="feet">feet</option>
          </select>
        </label>
      </div>
    </fieldset>
  );
}

// Sets as a fixed count or a range: "3-4 sets" means the athlete does at
// least 3 and may do a 4th. planned_sets is the low end.
function SetControls(props: WorkItemControlProps) {
  if (props.workItem.set_mode === "per_set") {
    return (
      <div className="template-sets-group">
        <SetModeSelect {...props} />
        <SetPlanEditor {...props} />
      </div>
    );
  }
  return <SetCountControls {...props} />;
}

function SetCountControls(props: WorkItemControlProps) {
  const { workItem, blockIndex, weekIndex, sessionIndex, workItemIndex } = props;
  const rangeMode = workItem.set_mode === "range";
  // The inputs stay uncontrolled (the legacy builder reads them); this only
  // follows what the coach types, for the "that's a lot of sets" check.
  const [typed, setTyped] = React.useState({ sets: workItem.planned_sets, most: workItem.planned_sets_max });
  const warning = setsWarning(typed.sets, rangeMode ? typed.most : undefined);
  return (
    <div className="template-sets-group">
      <SetModeSelect {...props} />
      <label className="template-sets-field core-field" data-short={rangeMode ? "Min sets" : "Sets"}>
        <span>{rangeMode ? "Least sets" : "Sets"}</span>
        <input type="number" min={1} max={MAX_PLANNED_SETS} step={1} defaultValue={workItem.planned_sets} onChange={(event) => { const value = Number(event.target.value); setTyped((current) => ({ ...current, sets: value })); }} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "planned_sets")} />
      </label>
      {rangeMode ? (
        <label className="template-sets-max-field core-field" data-short="Max sets">
          <span>Most sets</span>
          <input type="number" min={1} max={MAX_PLANNED_SETS} step={1} defaultValue={workItem.planned_sets_max} onChange={(event) => { const value = Number(event.target.value); setTyped((current) => ({ ...current, most: value })); }} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "planned_sets_max")} />
        </label>
      ) : null}
      {warning ? <p className="template-sets-warning" role="status" data-testid="sets-warning">{warning}</p> : null}
    </div>
  );
}

function SetModeSelect({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const mode = workItem.set_mode === "range" || workItem.set_mode === "per_set" ? workItem.set_mode : "fixed";
  return (
    <label className="template-set-mode-field">
      <span>Sets as</span>
      <select defaultValue={mode} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "set_mode")}>
        <option value="fixed">Fixed sets</option>
        <option value="range">Set range</option>
        <option value="per_set">Set by set</option>
      </select>
    </label>
  );
}

// Set by set: each line is some sets with their own reps and load ("5 @
// 50%", "2 x 3 @ 70%", "5 x 3+ @ 75%"), in the item's loading method. The
// inputs are uncontrolled like the rest of the builder; app.js keeps the
// lines (data-template-kind="set-line", data-line-index) and adds or removes
// them on the buttons.
const SET_LINE_VALUE: Record<string, { label: string; short: string; min: number; max: number; step: number } | null> = {
  percent_1rm: { label: "% 1RM", short: "%", min: 1, max: 100, step: 0.5 },
  fixed_weight: { label: "Weight", short: "Weight", min: 0.25, max: 1000, step: 0.25 },
  rpe: { label: "RPE", short: "RPE", min: 1, max: 10, step: 1 },
  bodyweight: null
};
function SetPlanEditor({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const lines = workItem.set_plan ?? [];
  const baseValueField = SET_LINE_VALUE[workItem.load_mode] ?? null;
  // A pull or partial goes to 120% of the lift's max.
  const valueField = baseValueField && workItem.load_mode === "percent_1rm" ? { ...baseValueField, max: maxPercentFor(workItem.exercise_id) } : baseValueField;
  const unsupported = !(workItem.load_mode in SET_LINE_VALUE);
  const lineAttrs = (lineIndex: number, field: string) => ({
    "data-template-kind": "set-line", "data-block-index": blockIndex, "data-week-index": weekIndex,
    "data-session-index": sessionIndex, "data-work-item-index": workItemIndex, "data-line-index": lineIndex, "data-field": field
  });
  const buttonAttrs = { "data-block-index": blockIndex, "data-week-index": weekIndex, "data-session-index": sessionIndex, "data-work-item-index": workItemIndex };
  // The inputs are uncontrolled; this follows the sets typed, for the total.
  const [typedSets, setTypedSets] = React.useState(() => lines.map((line) => Number(line.sets) || 0));
  const total = lines.reduce((sum, line, lineIndex) => sum + (typedSets[lineIndex] ?? (Number(line.sets) || 0)), 0);
  return (
    <div className="template-set-plan" data-testid="set-plan-editor">
      {unsupported ? <p className="field-warning">Set by set works with % of 1RM, a fixed weight, RPE or bodyweight - choose one of those below.</p> : null}
      <ol className="template-set-plan-lines">
        {lines.map((line, lineIndex) => (
          <li key={`${lineIndex}-${lines.length}`} className="template-set-plan-line">
            <label className="core-field" data-short="Sets"><span>Sets</span><input type="number" min={1} max={MAX_PLANNED_SETS} step={1} defaultValue={line.sets} onChange={(event) => { const value = Number(event.target.value); setTypedSets((current) => current.map((sets, index) => (index === lineIndex ? value : sets))); }} {...lineAttrs(lineIndex, "sets")} /></label>
            <span aria-hidden="true">×</span>
            <label className="core-field" data-short="Reps"><span>Reps</span><input type="number" min={1} max={100} step={1} defaultValue={line.reps} {...lineAttrs(lineIndex, "reps")} /></label>
            {valueField ? (
              <label className="core-field" data-short={valueField.short}><span>{workItem.load_mode === "fixed_weight" ? `${valueField.label} (${workItem.weight_unit})` : valueField.label}</span><input type="number" min={valueField.min} max={valueField.max} step={valueField.step} defaultValue={line.value} {...lineAttrs(lineIndex, "value")} /></label>
            ) : null}
            <label className="template-set-plan-amrap core-field" data-short="AMRAP" title="The last set of this line is as many reps as they can"><input type="checkbox" defaultChecked={line.amrap} aria-label={`Line ${lineIndex + 1}: last set as many reps as they can`} {...lineAttrs(lineIndex, "amrap")} /><span>As many as they can</span></label>
            {lines.length > 1 ? <button className="button danger small-button remove-set-line" type="button" aria-label={`Remove set line ${lineIndex + 1}`} data-line-index={lineIndex} {...buttonAttrs}>Remove</button> : null}
          </li>
        ))}
      </ol>
      <div className="template-set-plan-footer">
        <button className="button secondary small-button add-set-line" type="button" disabled={lines.length >= 12} {...buttonAttrs}>Add set line</button>
        <span className="muted small">{`${total} ${total === 1 ? "set" : "sets"} in all`}</span>
      </div>
    </div>
  );
}

// A % of 1RM or a fixed weight can be one value or a range ("70-75%",
// "100-110 kg"): the athlete picks within it on the day.
function LoadRangeSelect({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  return (
    <label className="template-load-range-field">
      <span>As</span>
      <select defaultValue={workItem.load_range_mode === "range" ? "range" : "fixed"} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "load_range_mode")}>
        <option value="fixed">One value</option>
        <option value="range">Range</option>
      </select>
    </label>
  );
}

function PrescriptionControls(props: WorkItemControlProps) {
  const { workItem, blockIndex, weekIndex, sessionIndex, workItemIndex } = props;
  if (workItem.set_mode === "per_set") return null;
  const prescriptionMode = workItem.prescription_mode === "duration" || workItem.prescription_mode === "distance"
    ? workItem.prescription_mode
    : "reps";

  return (
    <>
      <div className="template-prescription-mode-field">
        <label className="template-method-field">
          <span>Prescribe by</span>
          <select defaultValue={prescriptionMode} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "prescription_mode")}>
            <option value="reps">Reps</option>
            <option value="duration">Duration</option>
            <option value="distance">Distance</option>
          </select>
        </label>
      </div>
      {prescriptionMode === "duration"
        ? <DurationControls {...props} />
        : prescriptionMode === "distance"
          ? <DistanceControls {...props} />
          : <RepControls {...props} />}
    </>
  );
}

function LoadControls({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const loadMode = ["fixed_weight", "bodyweight", "rpe", "borg", "cr10"].includes(workItem.load_mode) ? workItem.load_mode : "percent_1rm";

  return (
    <fieldset className="template-prescription-card">
      <legend>Loading</legend>
      <div className="template-prescription-fields">
        <label className="template-method-field">
          <span>Method<InfoTooltip label="About method">A percentage of the athlete's recorded 1RM, a fixed weight, bodyweight, or one of three independent perceived-exertion scales - RPE, Borg and CR10 aren't interchangeable with each other.</InfoTooltip></span>
          <select defaultValue={loadMode} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "load_mode")}>
            <option value="percent_1rm">% of athlete 1RM</option>
            <option value="fixed_weight">Fixed weight</option>
            <option value="bodyweight">Bodyweight</option>
            <option value="rpe">RPE</option>
            <option value="borg">Borg (6-20)</option>
            <option value="cr10">Modified Borg / CR10 (0-10)</option>
          </select>
        </label>
        {workItem.set_mode === "per_set" ? (
          loadMode === "fixed_weight" ? (
            <label>
              <span>Unit</span>
              <select defaultValue={workItem.weight_unit} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "weight_unit")}>
                <option value="kg">kg</option>
                <option value="lb">lb</option>
              </select>
            </label>
          ) : <div className="template-bodyweight-note">Each set line has its own load.</div>
        ) : null}
        {workItem.set_mode !== "per_set" && (loadMode === "percent_1rm" || loadMode === "fixed_weight") ? (
          <LoadRangeSelect workItem={workItem} blockIndex={blockIndex} weekIndex={weekIndex} sessionIndex={sessionIndex} workItemIndex={workItemIndex} />
        ) : null}
        {workItem.set_mode === "per_set" ? null : loadMode === "percent_1rm" ? (
          <PercentOneRmField workItem={workItem} blockIndex={blockIndex} weekIndex={weekIndex} sessionIndex={sessionIndex} workItemIndex={workItemIndex} />
        ) : loadMode === "fixed_weight" ? (
          <>
            <label className="core-field" data-short={workItem.load_range_mode === "range" ? "Min weight" : "Weight"}><span>{workItem.load_range_mode === "range" ? "Lightest" : "Weight"}<InfoTooltip label="About negative weight values">A negative value records assisted reps, such as help from a resistance band or an assisted-exercise machine.</InfoTooltip></span><input type="number" min={-1000} max={1000} step={0.25} title="Use a negative value for assisted exercises" defaultValue={workItem.weight_value} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "weight_value")} /></label>
            {workItem.load_range_mode === "range" ? (
              <label className="core-field" data-short="Max weight"><span>Heaviest</span><input type="number" min={-1000} max={1000} step={0.25} defaultValue={workItem.weight_value_max} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "weight_value_max")} /></label>
            ) : null}
            <label>
              <span>Unit</span>
              <select defaultValue={workItem.weight_unit} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "weight_unit")}>
                <option value="kg">kg</option>
                <option value="lb">lb</option>
              </select>
            </label>
          </>
        ) : loadMode === "rpe" ? (
          <RpeLoadField workItem={workItem} blockIndex={blockIndex} weekIndex={weekIndex} sessionIndex={sessionIndex} workItemIndex={workItemIndex} />
        ) : loadMode === "borg" ? (
          <BorgLoadField workItem={workItem} blockIndex={blockIndex} weekIndex={weekIndex} sessionIndex={sessionIndex} workItemIndex={workItemIndex} />
        ) : loadMode === "cr10" ? (
          <Cr10LoadField workItem={workItem} blockIndex={blockIndex} weekIndex={weekIndex} sessionIndex={sessionIndex} workItemIndex={workItemIndex} />
        ) : (
          <div className="template-bodyweight-note">No external load is prescribed.</div>
        )}
      </div>
    </fieldset>
  );
}

// DEV NOTE: Prilepin's chart (classic + a commonly used modified/higher-
// rep extension - see shared/prilepin-reference/prilepinChartReference.mjs)
// is a factual reference display only, never an auto-fill. The panel below
// is a live hint keyed off local React state (mirroring RpeLoadField's
// hintRpe pattern immediately below), entirely separate from the
// uncontrolled, delegated-mutation %1RM input itself - the coach always
// types their own planned_sets/planned_reps regardless of what the panel
// shows. If a percentage falls in both the classic and modified table's
// range, both matching zones are shown side by side, clearly labelled -
// there is no auto-selection between them.
// Where Prilepin's table comes from - and that the higher-rep "modified"
// zones have no traceable original.
const PRILEPIN_SOURCE = "Source: A.S. Prilepin's analysis of Soviet weightlifters' training (1970s), as reported in Laputin NP, Oleshko VG. Managing the Training of Weightlifters. Kiev: Zdorov'ya; 1982 (English translation: Sportivny Press). A descriptive guide from weightlifting, not a controlled study. The \"modified chart\" zones are a later coaching extension with no traceable original.";

function PercentOneRmField({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const storedPercent = Number.isFinite(workItem.percent_1rm) ? workItem.percent_1rm : 75;
  const [hintPercent, setHintPercent] = React.useState(storedPercent);
  const percentCap = maxPercentFor(workItem.exercise_id);
  // Prilepin's chart stops at 100%: a pull over the max has no zone.
  const zones = Number.isFinite(hintPercent) && hintPercent >= 1 && hintPercent <= 100 ? lookupPrilepinZones(hintPercent).chart_matches : [];

  return (
    <>
      <label className="core-field" data-short={workItem.load_range_mode === "range" ? "Min %" : "% 1RM"}>
        <span>{workItem.load_range_mode === "range" ? "Lowest % 1RM" : "% 1RM"}<InfoTooltip label="About % 1RM">1RM means one-rep max - the heaviest weight the athlete could lift once. It's resolved from their own recorded strength reference.</InfoTooltip></span>
        <input
          type="number"
          min={1}
          max={percentCap}
          step={0.5}
          defaultValue={storedPercent}
          onChange={(event) => setHintPercent(Number(event.target.value))}
          {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "percent_1rm")}
        />
      </label>
      {workItem.load_range_mode === "range" ? (
        <label className="core-field" data-short="Max %">
          <span>Highest % 1RM</span>
          <input type="number" min={1} max={percentCap} step={0.5} defaultValue={workItem.percent_1rm_max} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "percent_1rm_max")} />
        </label>
      ) : null}
      <div className="template-prilepin-reference muted small">
        {zones.length === 0 ? (
          <p>No Prilepin's chart reference zone for this percentage.</p>
        ) : (
          <>
            {zones.map((zoneRow) => (
              <p key={zoneRow.zone_id}>
                {zoneRow.zone_label}: {zoneRow.reps_per_set_min}-{zoneRow.reps_per_set_max} reps/set, optimal {zoneRow.optimal_total_reps_min} total reps (range {zoneRow.total_reps_min}-{zoneRow.total_reps_max})
              </p>
            ))}
            <details className="hint-more"><summary>Where this comes from</summary><p className="template-prilepin-source">{PRILEPIN_SOURCE}</p></details>
          </>
        )}
      </div>
    </>
  );
}

// DEV NOTE: RPE and reps-in-reserve (RIR) are the same 1-10 effort scale
// read in opposite directions (rir = 10 - rpe) - this toggle lets a coach
// prescribe in whichever one they think in, but only rpe_value is ever
// stored. Switching the "Enter as" select remounts the number input (via
// `key`) so its defaultValue is freshly derived from the current stored
// rpe_value rather than going stale, matching this tree's deliberately-
// uncontrolled-input convention (see LoadControls' own file-level DEV
// NOTE) for the actual data-mutating field, while the toggle itself and
// the live caption below it are ordinary local React state with no
// connection to the legacy delegated mutation pipeline.
function RpeLoadField({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const [entryMode, setEntryMode] = React.useState<"rpe" | "rir">("rpe");
  const storedRpe = Number.isFinite(workItem.rpe_value) ? workItem.rpe_value : 8;
  const [hintRpe, setHintRpe] = React.useState(storedRpe);

  return (
    <>
      <label className="template-method-field">
        <span>Enter as</span>
        <select value={entryMode} onChange={(event) => setEntryMode(event.target.value === "rir" ? "rir" : "rpe")}>
          <option value="rpe">RPE (1-10)</option>
          <option value="rir">Reps in reserve (0-9)</option>
        </select>
      </label>
      {entryMode === "rpe" ? (
        <label className="core-field" data-short="RPE">
          <span>RPE</span>
          <input
            key="rpe-input"
            type="number"
            min={1}
            max={10}
            step={1}
            defaultValue={storedRpe}
            onChange={(event) => setHintRpe(Number(event.target.value))}
            {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "rpe_value")}
          />
        </label>
      ) : (
        <label className="core-field" data-short="RIR">
          <span>Reps in reserve</span>
          <input
            key="rir-input"
            type="number"
            min={0}
            max={9}
            step={1}
            defaultValue={rpeToReserve(storedRpe)}
            onChange={(event) => setHintRpe(reserveToRpe(Number(event.target.value)))}
            {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "rir_value")}
          />
        </label>
      )}
      <p className="muted small">RPE {hintRpe} - {rpeReserveLabel(hintRpe)}</p>
    </>
  );
}

// DEV NOTE: Borg (6-20) is a separate perceived-exertion scale from RPE,
// not a fixed linear transform of it - plain numeric entry only, no
// conversion toggle (unlike RpeLoadField's RPE/RIR toggle above).
function BorgLoadField({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const storedBorg = Number.isFinite(workItem.borg_value) ? workItem.borg_value : 13;
  const [hintBorg, setHintBorg] = React.useState(storedBorg);

  return (
    <>
      <label className="core-field" data-short="Borg">
        <span>Borg (6-20)</span>
        <input
          type="number"
          min={6}
          max={20}
          step={1}
          defaultValue={storedBorg}
          onChange={(event) => setHintBorg(Number(event.target.value))}
          {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "borg_value")}
        />
      </label>
      <p className="muted small">Borg {hintBorg} - {borgAnchorLabel(hintBorg)}</p>
    </>
  );
}

// DEV NOTE: modified Borg / CR10 (0-10, half-point steps) is its own
// scale, not a fixed linear transform of classic Borg - plain numeric
// entry only, no conversion toggle.
function Cr10LoadField({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex }: WorkItemControlProps) {
  const storedCr10 = Number.isFinite(workItem.cr10_value) ? workItem.cr10_value : 5;
  const [hintCr10, setHintCr10] = React.useState(storedCr10);

  return (
    <>
      <label className="core-field" data-short="CR10">
        <span>Modified Borg / CR10 (0-10)</span>
        <input
          type="number"
          min={0}
          max={10}
          step={0.5}
          defaultValue={storedCr10}
          onChange={(event) => setHintCr10(Number(event.target.value))}
          {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "cr10_value")}
        />
      </label>
      <p className="muted small">CR10 {hintCr10} - {cr10AnchorLabel(hintCr10)}</p>
    </>
  );
}

// DEV NOTE: the exercise picker used to be one flat, unlabelled 200+-item
// alphabetical <select> with no indication of what equipment an exercise
// needs - not practical to scan, and gave a coach without (e.g.) a cable
// machine no way to narrow the list. Groups by exerciseCategory() (see
// programmeDraft.ts's own DEV NOTE) via <optgroup>, shows each exercise's
// equipment inline, and adds a local, UI-only equipment filter. The
// filter never removes an <option> from the DOM (only toggles `hidden`)
// so the underlying uncontrolled data-field="exercise_id" select's
// current selection is never silently dropped by React reconciling a
// shorter option list out from under it - the currently-selected
// exercise always stays visible/selectable regardless of the filter.
function exerciseEquipmentIds(exercise: JsonRecord): string[] {
  const required = Array.isArray(exercise.equipment) ? exercise.equipment.map(String) : [];
  const alternatives = Array.isArray(exercise.equipment_alternatives) ? exercise.equipment_alternatives.map(String) : [];
  return [...new Set([...required, ...alternatives])];
}

function ExerciseField({ workItem, blockIndex, weekIndex, sessionIndex, workItemIndex, templateExercises, equipmentCatalog }: WorkItemControlProps & { templateExercises: JsonRecord[]; equipmentCatalog: JsonRecord[] }) {
  const [equipmentFilter, setEquipmentFilter] = React.useState("");
  const [muscleFilter, setMuscleFilter] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [selectedId, setSelectedId] = React.useState(String(workItem.exercise_id ?? ""));
  const selectedMuscles = musclesText(templateExercises.find((exercise) => String(exercise.exercise_id) === selectedId));

  const equipmentLabel = React.useCallback((equipmentId: string) => {
    const match = equipmentCatalog.find((entry) => entry.equipment_id === equipmentId);
    return String(match?.display_label ?? titleCase(equipmentId));
  }, [equipmentCatalog]);

  const equipmentOptions = React.useMemo(() => {
    const tags = new Set<string>();
    for (const exercise of templateExercises) {
      for (const tag of exerciseEquipmentIds(exercise)) tags.add(tag);
    }
    return [...tags].sort((left, right) => equipmentLabel(left).localeCompare(equipmentLabel(right)));
  }, [templateExercises, equipmentLabel]);

  const groupedExercises = React.useMemo(() => {
    const buckets = new Map<string, JsonRecord[]>();
    for (const exercise of templateExercises) {
      const category = exerciseCategory(exercise);
      if (!buckets.has(category)) buckets.set(category, []);
      buckets.get(category)!.push(exercise);
    }
    return EXERCISE_CATEGORY_ORDER
      .map((category) => ({ category, exercises: buckets.get(category) ?? [] }))
      .filter((entry) => entry.exercises.length > 0);
  }, [templateExercises]);

  return (
    <>
      <PhoneMore label="Filter by equipment or muscle" open={Boolean(equipmentFilter || muscleFilter)} className="template-more">
        <label className="template-exercise-filter-field">
          <span>Equipment</span>
          <select value={equipmentFilter} onChange={(event) => setEquipmentFilter(event.target.value)}>
            <option value="">All equipment</option>
            {equipmentOptions.map((tag) => (
              <option key={tag} value={tag}>{equipmentLabel(tag)}</option>
            ))}
          </select>
        </label>
        <MuscleGroupSelect value={muscleFilter} onChange={setMuscleFilter} />
      </PhoneMore>
      <ExerciseSearchInput value={search} onChange={setSearch} />
      <label className="template-exercise-field">
        <span>Exercise</span>
        <select defaultValue={workItem.exercise_id} onChange={(event) => setSelectedId(event.target.value)} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "exercise_id")}>
          <option value="">Choose an exercise</option>
          {groupedExercises.map(({ category, exercises }) => (
            <optgroup label={category} key={category}>
              {exercises.map((exercise) => {
                const exerciseId = String(exercise.exercise_id);
                const equipmentIds = exerciseEquipmentIds(exercise);
                const equipmentTags = equipmentIds.map(equipmentLabel);
                const matchesFilter = (!equipmentFilter || equipmentIds.includes(equipmentFilter)) && inMuscleGroup(exercise, muscleFilter) && matchesExerciseSearch(String(exercise.display_name ?? exerciseId), exercise, search);
                return (
                  <option key={exerciseId} value={exerciseId} hidden={!matchesFilter && exerciseId !== workItem.exercise_id && exerciseId !== selectedId}>
                    {String(exercise.display_name ?? exerciseId)}{equipmentTags.length ? ` (${equipmentTags.join(", ")})` : ""}
                  </option>
                );
              })}
            </optgroup>
          ))}
        </select>
      </label>
      {selectedMuscles ? <p className="muted small exercise-muscles">{selectedMuscles}</p> : null}
    </>
  );
}

// One line a coach can scan on a phone: what, how much, how hard, how long
// a rest - e.g. "4 × 5 @ 80% 1RM · 3:00 rest".
const GROUP_LABELS: Record<string, string> = { superset: "Superset", circuit: "Circuit", complex: "Complex", amrap: "AMRAP", emom: "EMOM", for_time: "For time" };

// Expand all / Collapse all reach every block, week and session.
const BUILDER_EXPAND_EVENT = "kolosseum:builder-expand";

function useCollapsible(initial: boolean) {
  const [open, setOpen] = React.useState(initial);
  React.useEffect(() => {
    const handler = (event: Event) => setOpen(Boolean((event as CustomEvent).detail?.open));
    document.addEventListener(BUILDER_EXPAND_EVENT, handler);
    return () => document.removeEventListener(BUILDER_EXPAND_EVENT, handler);
  }, []);
  return [open, setOpen] as const;
}

function CollapseToggle({ open, onToggle, label }: { open: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      className="builder-collapse-toggle"
      type="button"
      aria-expanded={open}
      aria-label={`${open ? "Collapse" : "Expand"} ${label}`}
      title={open ? "Collapse" : "Expand"}
      onClick={onToggle}
    />
  );
}

function exerciseNameOf(exerciseId: string, templateExercises: JsonRecord[]): string {
  const found = templateExercises.find((exercise) => exercise.exercise_id === exerciseId);
  return String(found?.display_name ?? (exerciseId ? sentenceCase(exerciseId) : "No exercise chosen"));
}

function formatSeconds(total: number): string {
  if (!Number.isFinite(total) || total <= 0) return "0s";
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes ? `${minutes}:${String(seconds).padStart(2, "0")}` : `${seconds}s`;
}

// "5 @ 50%, 4 @ 60%, 2 × 3 @ 70%, 5 × 3+ @ 75%".
export function setPlanSummary(workItem: ProgrammeWorkItemDraft): string {
  const lines = workItem.set_plan ?? [];
  const value = (line: { value: number }) => ({
    percent_1rm: ` @ ${line.value}%`,
    fixed_weight: ` @ ${line.value} ${workItem.weight_unit}`,
    rpe: ` @ RPE ${line.value}`
  }[workItem.load_mode as string] ?? "");
  return lines.map((line) => `${line.sets > 1 ? `${line.sets} × ` : ""}${line.reps}${line.amrap ? "+" : ""}${value(line)}`).join(", ");
}

export function workItemSummary(workItem: ProgrammeWorkItemDraft): string {
  if (workItem.set_mode === "per_set" && workItem.set_plan?.length) {
    const rest = restLabel(workItem.rest_seconds);
    const group = workItem.group_id && GROUP_LABELS[workItem.group_type] ? ` · ${GROUP_LABELS[workItem.group_type]}` : "";
    return `${setPlanSummary(workItem)}${workItem.load_mode === "bodyweight" ? " bodyweight" : ""}${rest ? ` · ${rest}` : ""}${group}`;
  }
  const sets = workItem.set_mode === "range" && workItem.planned_sets_max > workItem.planned_sets
    ? `${workItem.planned_sets}–${workItem.planned_sets_max} ×`
    : `${workItem.planned_sets} ×`;
  const loadRange = workItem.load_range_mode === "range";
  const unit = workItem.distance_unit === "feet" ? "ft" : "m";
  const dose = workItem.prescription_mode === "duration"
    ? (workItem.duration_mode === "range" ? `${formatSeconds(workItem.duration_min_seconds)}–${formatSeconds(workItem.duration_max_seconds)}` : formatSeconds(workItem.planned_duration_seconds))
    : workItem.prescription_mode === "distance"
      ? (workItem.distance_mode === "range" ? `${workItem.distance_min_value}–${workItem.distance_max_value} ${unit}` : `${workItem.planned_distance_value} ${unit}`)
      : (workItem.rep_mode === "range" ? `${workItem.rep_min}–${workItem.rep_max}` : String(workItem.planned_reps));
  const load = {
    percent_1rm: loadRange && workItem.percent_1rm_max > workItem.percent_1rm ? `@ ${workItem.percent_1rm}–${workItem.percent_1rm_max}% 1RM` : `@ ${workItem.percent_1rm}% 1RM`,
    fixed_weight: loadRange && workItem.weight_value_max > workItem.weight_value ? `@ ${workItem.weight_value}–${workItem.weight_value_max} ${workItem.weight_unit}` : `@ ${workItem.weight_value} ${workItem.weight_unit}`,
    bodyweight: "bodyweight",
    rpe: `@ RPE ${workItem.rpe_value}`,
    borg: `@ Borg ${workItem.borg_value}`,
    cr10: `@ CR10 ${workItem.cr10_value}`
  }[workItem.load_mode] ?? "";
  const group = workItem.group_id && GROUP_LABELS[workItem.group_type] ? ` · ${GROUP_LABELS[workItem.group_type]}` : "";
  const rest = restLabel(workItem.rest_seconds);
  return `${sets} ${dose} ${load}${rest ? ` · ${rest}` : ""}${group}`.replace(/\s+/gu, " ").trim();
}

function BuilderWorkItem({
  workItem,
  blockIndex,
  weekIndex,
  sessionIndex,
  workItemIndex,
  workItemCount,
  groupLeadIndex,
  templateExercises,
  equipmentCatalog
}: WorkItemControlProps & { workItemCount: number; groupLeadIndex: number; templateExercises: JsonRecord[]; equipmentCatalog: JsonRecord[] }) {
  const grouped = Boolean(workItem.group_id);
  // A group's type, cap and rounds belong to the whole group, so they are set
  // once - on its first exercise - and builderEdits.js copies them to the rest.
  const groupLead = grouped && groupLeadIndex === workItemIndex;
  // DEV NOTE: local-only state so the timed-group inputs (time cap for
  // amrap/for_time, round length/count for emom) show or hide immediately
  // when the coach changes the Grouping select - independent of the actual
  // data-mutating value, which still flows through the legacy delegated
  // change handler via workItemAttrs' data-field attribute, matching this
  // file's own established uncontrolled-input convention.
  const [groupTypeHint, setGroupTypeHint] = React.useState(workItem.group_type);
  const howto = useExerciseHowto(workItem.exercise_id);
  // Closed, each exercise is one compact row - its name, then its own sets /
  // reps / load / rest inputs (styles.css hides the rest of the editor) - so
  // a week fits on a screen; the name opens the full editor. One with
  // nothing chosen yet - just added - starts open.
  const [open, setOpen] = React.useState(!workItem.exercise_id);
  const exerciseName = String(templateExercises.find((exercise) => exercise.exercise_id === workItem.exercise_id)?.display_name ?? (workItem.exercise_id ? sentenceCase(workItem.exercise_id) : "Choose an exercise"));

  return (
    <div className={`template-work-item${grouped ? " template-work-item-grouped" : ""}`} data-open={String(open)}>
      <button className="template-work-item-summary" type="button" aria-expanded={open} aria-label={`${open ? "Close" : "Edit"} exercise ${workItemIndex + 1}: ${exerciseName}`} onClick={() => setOpen(!open)}>
        <span className="exercise-order" aria-hidden="true">{workItemIndex + 1}</span>
        <span className="template-work-item-summary-text" aria-hidden="true">
          <strong>{exerciseName}</strong>
          <span>{workItemSummary(workItem)}</span>
        </span>
      </button>
      <div className="template-work-item-header">
        <span className="exercise-order">{workItemIndex + 1}</span>
        <ExerciseField
          workItem={workItem}
          blockIndex={blockIndex}
          weekIndex={weekIndex}
          sessionIndex={sessionIndex}
          workItemIndex={workItemIndex}
          templateExercises={templateExercises}
          equipmentCatalog={equipmentCatalog}
        />
        <PhoneMore label="Role, order and how to do it" className="template-more">
          <label className="template-role-field">
            <span>Role</span>
            <select defaultValue={workItem.role} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "role")}>
              <option value="primary">Primary</option>
              <option value="accessory">Accessory</option>
            </select>
          </label>
          <label className="template-segment-field">
            <span>Segment</span>
            <select defaultValue={workItem.segment} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "segment")}>
              <option value="warm_up">Warm-up</option>
              <option value="working">Working</option>
              <option value="cool_down">Cool-down</option>
            </select>
          </label>
          <div className="builder-action-row">
            <button className="button secondary small-button move-template-work-item" type="button" aria-label="Move exercise up" title="Move exercise up" data-direction={-1} data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} data-work-item-index={workItemIndex} disabled={workItemIndex === 0}>↑</button>
            <button className="button secondary small-button move-template-work-item" type="button" aria-label="Move exercise down" title="Move exercise down" data-direction={1} data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} data-work-item-index={workItemIndex} disabled={workItemIndex === workItemCount - 1}>↓</button>
            <button className="button secondary small-button" type="button" onClick={howto.toggle}>Exercise info</button>
            <button className="button secondary small-button duplicate-template-work-item" type="button" data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} data-work-item-index={workItemIndex} disabled={workItemCount >= 12}>Duplicate</button>
            {workItemCount > 1 ? (
              <button className="button danger small-button remove-template-work-item" type="button" data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} data-work-item-index={workItemIndex}>Remove</button>
            ) : null}
          </div>
        </PhoneMore>
      </div>
      <div className="template-work-item-info" hidden={!howto.expanded}>
        {howto.expanded && !workItem.exercise_id ? <p className="muted">Select an exercise to view instructions.</p> : null}
        {howto.expanded && workItem.exercise_id && howto.status === "loading" ? <p className="muted">Loading…</p> : null}
        {howto.expanded && workItem.exercise_id && howto.status === "error" ? <p className="muted">Instructions could not be loaded right now.</p> : null}
        {howto.expanded && workItem.exercise_id && howto.status === "loaded" && howto.result ? (
          <>
            <ExerciseHowtoBody content={howto.result.content} referenceMedia={howto.result.referenceMedia} respectDensity={false} />
            <CoachDemoVideoEditor key={workItem.exercise_id} exerciseId={workItem.exercise_id} referenceMedia={howto.result.referenceMedia} onChanged={howto.reloadReferenceMedia} />
          </>
        ) : null}
      </div>
      <div className="template-prescription-grid">
        <SetControls workItem={workItem} blockIndex={blockIndex} weekIndex={weekIndex} sessionIndex={sessionIndex} workItemIndex={workItemIndex} />
        <PrescriptionControls workItem={workItem} blockIndex={blockIndex} weekIndex={weekIndex} sessionIndex={sessionIndex} workItemIndex={workItemIndex} />
        <LoadControls workItem={workItem} blockIndex={blockIndex} weekIndex={weekIndex} sessionIndex={sessionIndex} workItemIndex={workItemIndex} />
        <RestInput workItem={workItem} blockIndex={blockIndex} weekIndex={weekIndex} sessionIndex={sessionIndex} workItemIndex={workItemIndex} />
      </div>
      <div className="template-grouping-row">
        {grouped && !groupLead ? (
          <>
            <p className="muted small template-group-follower">{`${GROUP_LABELS[workItem.group_type] ?? "Grouped"} with exercise ${groupLeadIndex + 1} - set the grouping there.`}</p>
            <button className="button secondary small-button ungroup-work-item" type="button" data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} data-work-item-index={workItemIndex}>Ungroup</button>
          </>
        ) : grouped ? (
          <>
            <label className="template-group-type-field">
              <span>Grouping</span>
              <select
                defaultValue={workItem.group_type}
                onChange={(event) => setGroupTypeHint(event.target.value as ProgrammeWorkItemDraft["group_type"])}
                {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "group_type")}
              >
                <option value="superset">Superset</option>
                <option value="circuit">Circuit</option>
                <option value="complex">Complex</option>
                <option value="amrap">AMRAP</option>
                <option value="emom">EMOM</option>
                <option value="for_time">For time</option>
              </select>
            </label>
            {groupTypeHint === "amrap" || groupTypeHint === "for_time" ? (
              <label className="template-group-time-cap-field">
                <span>Time cap (seconds)</span>
                <input type="number" min={1} max={7200} step={1} defaultValue={workItem.group_time_cap_seconds || 720} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "group_time_cap_seconds")} />
              </label>
            ) : null}
            {groupTypeHint === "for_time" ? (
              <label className="template-group-total-rounds-field">
                <span>Rounds</span>
                <input type="number" min={1} max={100} step={1} defaultValue={workItem.group_total_rounds || 1} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "group_total_rounds")} />
              </label>
            ) : null}
            {groupTypeHint === "for_time" ? (
              <p className="muted small">More than one round: the athlete does every exercise in order, then starts again.</p>
            ) : null}
            {groupTypeHint === "emom" ? (
              <>
                <label className="template-group-round-seconds-field">
                  <span>Round length (seconds)</span>
                  <input type="number" min={1} max={600} step={1} defaultValue={workItem.group_round_seconds || 60} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "group_round_seconds")} />
                </label>
                <label className="template-group-total-rounds-field">
                  <span>Total rounds</span>
                  <input type="number" min={1} max={100} step={1} defaultValue={workItem.group_total_rounds || 10} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "group_total_rounds")} />
                </label>
              </>
            ) : null}
            {groupTypeHint === "complex" ? (
              <p className="muted small">Complex: every exercise in this group must use the same fixed weight.</p>
            ) : null}
            <button className="button secondary small-button ungroup-work-item" type="button" data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} data-work-item-index={workItemIndex}>Ungroup</button>
          </>
        ) : workItemIndex < workItemCount - 1 ? (
          <button className="button secondary small-button group-with-next-work-item" type="button" data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} data-work-item-index={workItemIndex}>Group with next</button>
        ) : null}
      </div>
      <PhoneMore label="Coaching notes" open={Boolean(workItem.coaching_notes)}>
        <label className="field template-work-item-notes-field">
          <span>Coaching notes</span>
          <textarea maxLength={500} defaultValue={workItem.coaching_notes} {...workItemAttrs(blockIndex, weekIndex, sessionIndex, workItemIndex, "coaching_notes")} />
        </label>
      </PhoneMore>
    </div>
  );
}

// A session's warm-up drills (always first) and cool-down drills (always
// last) fold into one closed line each, so a day column shows its main
// lifts; the drills stay in the page (a closed <details>), never removed.
// Anything out of that order renders flat, exactly as stored.
function bookendGroups(workItems: ProgrammeWorkItemDraft[]): { label: string; indexes: number[] }[] {
  const segments = workItems.map((item) => item.segment);
  let warmEnd = 0;
  while (warmEnd < segments.length && segments[warmEnd] === "warm_up") warmEnd++;
  let coolStart = segments.length;
  while (coolStart > warmEnd && segments[coolStart - 1] === "cool_down") coolStart--;
  const middle = segments.slice(warmEnd, coolStart);
  const all = workItems.map((_, index) => index);
  if (middle.some((segment) => segment !== "working") || (warmEnd === 0 && coolStart === segments.length)) {
    return [{ label: "", indexes: all }];
  }
  return [
    ...(warmEnd ? [{ label: "Warm-up", indexes: all.slice(0, warmEnd) }] : []),
    { label: "", indexes: all.slice(warmEnd, coolStart) },
    ...(coolStart < segments.length ? [{ label: "Cool-down", indexes: all.slice(coolStart) }] : [])
  ];
}

function BuilderSession({
  session,
  blockIndex,
  weekIndex,
  sessionIndex,
  sessionCount,
  templateExercises,
  equipmentCatalog
}: {
  session: ProgrammeSessionDraft;
  blockIndex: number;
  weekIndex: number;
  sessionIndex: number;
  sessionCount: number;
  templateExercises: JsonRecord[];
  equipmentCatalog: JsonRecord[];
}) {
  const [open, setOpen] = useCollapsible(sessionIndex === 0 || !session.session_id || !isPhone());
  // The main work by name; warm-up and cool-down drills just noted.
  const working = session.work_items.filter((item) => item.segment !== "warm_up" && item.segment !== "cool_down");
  const names = working.map((item) => exerciseNameOf(item.exercise_id, templateExercises));
  const bookends = session.work_items.length - working.length;
  return (
    <section className="template-session" data-open={String(open)}>
      <div className="template-session-header">
        <CollapseToggle open={open} onToggle={() => setOpen(!open)} label={`session ${sessionIndex + 1}: ${session.title}`} />
        <label className="field template-session-title-field">
          <span>Session title</span>
          <input
            defaultValue={session.title}
            data-template-kind="session"
            data-block-index={blockIndex}
            data-week-index={weekIndex}
            data-session-index={sessionIndex}
            data-field="title"
            maxLength={100}
          />
        </label>
        <PhoneMore icon="•••" label={`Move, copy or remove session ${sessionIndex + 1}`} className="row-actions">
          <div className="builder-action-row">
            <button className="button secondary small-button move-template-session" type="button" aria-label="Move session up" title="Move session up" data-direction={-1} data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} disabled={sessionIndex === 0}>↑</button>
            <button className="button secondary small-button move-template-session" type="button" aria-label="Move session down" title="Move session down" data-direction={1} data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} disabled={sessionIndex === sessionCount - 1}>↓</button>
            <button className="button secondary small-button duplicate-template-session" type="button" data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex}>Duplicate</button>
            {sessionCount > 1 ? (
              <button className="button danger small-button remove-template-session" type="button" data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex}>Remove</button>
            ) : null}
          </div>
        </PhoneMore>
      </div>
      {open ? null : (
        <p className="builder-collapsed-summary">
          {names.length ? `${names.length} exercise${names.length === 1 ? "" : "s"} · ${names.join(", ")}${bookends ? " · plus warm-up and cool-down" : ""}` : bookends ? "Warm-up and cool-down only" : "No exercises yet"}
        </p>
      )}
      <div className="builder-collapsible-body" hidden={!open}>
      <PhoneMore label="Session coaching notes" open={Boolean(session.coaching_notes)}>
        <label className="field template-session-notes-field">
          <span>Session coaching notes</span>
          <textarea
            maxLength={500}
            defaultValue={session.coaching_notes}
            data-template-kind="session"
            data-block-index={blockIndex}
            data-week-index={weekIndex}
            data-session-index={sessionIndex}
            data-field="coaching_notes"
          />
        </label>
      </PhoneMore>
      <div className="template-work-items">
        {bookendGroups(session.work_items).map((group) => {
          const items = group.indexes.map((workItemIndex) => (
            <BuilderWorkItem
              key={session.work_items[workItemIndex].work_item_id || `new_${workItemIndex}`}
              workItem={session.work_items[workItemIndex]}
              blockIndex={blockIndex}
              weekIndex={weekIndex}
              sessionIndex={sessionIndex}
              workItemIndex={workItemIndex}
              workItemCount={session.work_items.length}
              groupLeadIndex={session.work_items.findIndex((item) => Boolean(item.group_id) && item.group_id === session.work_items[workItemIndex].group_id)}
              templateExercises={templateExercises}
              equipmentCatalog={equipmentCatalog}
            />
          ));
          return group.label ? (
            <details className="builder-bookend" key={group.label}>
              <summary>{`${group.label} · ${group.indexes.length} drill${group.indexes.length === 1 ? "" : "s"}`}</summary>
              {items}
            </details>
          ) : <React.Fragment key="working">{items}</React.Fragment>;
        })}
      </div>
      <button className="button secondary add-template-work-item" type="button" data-block-index={blockIndex} data-week-index={weekIndex} data-session-index={sessionIndex} disabled={session.work_items.length >= 12}>Add exercise</button>
      </div>
    </section>
  );
}

function BuilderWeek({
  week,
  blockIndex,
  weekIndex,
  weekCount,
  templateExercises,
  equipmentCatalog,
  activityId
}: {
  week: ProgrammeWeekDraft;
  blockIndex: number;
  weekIndex: number;
  weekCount: number;
  templateExercises: JsonRecord[];
  equipmentCatalog: JsonRecord[];
  activityId: string;
}) {
  const exercisesById = React.useMemo(() => new Map(templateExercises.map((exercise) => [String(exercise.exercise_id), exercise])), [templateExercises]);
  const weekItems = week.sessions.flatMap((session) => session.work_items);
  const [open, setOpen] = useCollapsible(weekIndex === 0 || !week.week_id);
  return (
    <article className="template-week" data-open={String(open)}>
      <div className="template-week-header">
        <CollapseToggle open={open} onToggle={() => setOpen(!open)} label={`week ${weekIndex + 1}`} />
        <div>
          <p className="eyebrow">Week {weekIndex + 1}</p>
          <h4>Training week</h4>
          {open ? null : (
            <p className="builder-collapsed-summary">
              {`${week.sessions.length} session${week.sessions.length === 1 ? "" : "s"}${week.sessions.length ? ` · ${week.sessions.map((session) => session.title).join(", ")}` : ""}`}
            </p>
          )}
          {week.calendar_start_date ? (
            <p className="template-week-calendar">
              {formatDate(week.calendar_start_date)} – {formatDate(week.calendar_end_date)}
              {Number.isInteger(week.days_until_event_at_week_start) ? ` · ${week.days_until_event_at_week_start} days to event` : ""}
              {week.partial_week ? " · Partial week" : ""}
            </p>
          ) : null}
        </div>
        <PhoneMore icon="•••" label={`Move, copy or remove week ${weekIndex + 1}`} className="row-actions">
          <div className="builder-action-row">
            <button className="button secondary small-button move-template-week" type="button" aria-label="Move week up" title="Move week up" data-direction={-1} data-block-index={blockIndex} data-week-index={weekIndex} disabled={weekIndex === 0}>↑</button>
            <button className="button secondary small-button move-template-week" type="button" aria-label="Move week down" title="Move week down" data-direction={1} data-block-index={blockIndex} data-week-index={weekIndex} disabled={weekIndex === weekCount - 1}>↓</button>
            <button className="button secondary small-button duplicate-template-week" type="button" data-block-index={blockIndex} data-week-index={weekIndex}>Duplicate</button>
            {weekCount > 1 ? (
              <button className="button danger small-button remove-template-week" type="button" data-block-index={blockIndex} data-week-index={weekIndex}>Remove</button>
            ) : null}
          </div>
        </PhoneMore>
      </div>
      <div className="builder-collapsible-body" hidden={!open}>
      <div className="template-sessions">
        {week.sessions.map((session, sessionIndex) => (
          <BuilderSession
            key={session.session_id || `new_${sessionIndex}`}
            session={session}
            blockIndex={blockIndex}
            weekIndex={weekIndex}
            sessionIndex={sessionIndex}
            sessionCount={week.sessions.length}
            templateExercises={templateExercises}
            equipmentCatalog={equipmentCatalog}
          />
        ))}
      </div>
      <WeeklyMuscleVolume items={weekItems} exercises={exercisesById} activityId={activityId} />
      <button className="button secondary add-template-session" type="button" data-block-index={blockIndex} data-week-index={weekIndex} disabled={week.sessions.length >= 7}>Add session</button>
      </div>
    </article>
  );
}

function BuilderBlock({
  block,
  blockIndex,
  blockCount,
  totalWeeks,
  hasEventPlan,
  templateExercises,
  equipmentCatalog,
  activityId
}: {
  block: ProgrammeBlockDraft;
  blockIndex: number;
  blockCount: number;
  totalWeeks: number;
  hasEventPlan: boolean;
  templateExercises: JsonRecord[];
  equipmentCatalog: JsonRecord[];
  activityId: string;
}) {
  const [open, setOpen] = useCollapsible(blockIndex === 0 || !block.block_id || !isPhone());
  // Bumped when the weeks are replaced wholesale (progression), so their
  // inputs remount with the new values.
  const [weeksRevision, setWeeksRevision] = React.useState(0);
  const sessionTotal = block.weeks.reduce((sum, week) => sum + week.sessions.length, 0);
  return (
    <article className="template-block" data-open={String(open)}>
      <div className="template-block-header">
        <CollapseToggle open={open} onToggle={() => setOpen(!open)} label={`block ${blockIndex + 1}: ${block.name}`} />
        <div>
          <p className="eyebrow">Training block {blockIndex + 1}</p>
          <h3>{block.name || `Block ${blockIndex + 1}`}</h3>
          {open ? null : (
            <p className="builder-collapsed-summary">
              {`${block.weeks.length} week${block.weeks.length === 1 ? "" : "s"} · ${sessionTotal} session${sessionTotal === 1 ? "" : "s"}`}
            </p>
          )}
        </div>
        <PhoneMore icon="•••" label={`Move, copy or remove block ${blockIndex + 1}`} className="row-actions">
          <div className="builder-action-row">
            <button className="button secondary small-button move-template-block" type="button" aria-label="Move block up" title="Move block up" data-direction={-1} data-block-index={blockIndex} disabled={blockIndex === 0}>↑</button>
            <button className="button secondary small-button move-template-block" type="button" aria-label="Move block down" title="Move block down" data-direction={1} data-block-index={blockIndex} disabled={blockIndex === blockCount - 1}>↓</button>
            <button className="button secondary small-button duplicate-template-block" type="button" data-block-index={blockIndex} disabled={blockCount >= 12 || totalWeeks + block.weeks.length > 104}>Duplicate block</button>
            {blockCount > 1 ? (
              <button className="button danger small-button remove-template-block" type="button" data-block-index={blockIndex}>Remove block</button>
            ) : null}
          </div>
        </PhoneMore>
      </div>

      <div className="builder-collapsible-body" hidden={!open}>
      <PhoneMore label="Block name, type and weeks" open={!block.block_id}>
      <div className="template-block-settings">
        <label className="field">
          <span>Block name</span>
          <input defaultValue={block.name} maxLength={120} data-template-kind="block" data-block-index={blockIndex} data-field="name" />
        </label>
        <label className="field">
          <span>Block type</span>
          <select defaultValue={block.block_type} data-template-kind="block" data-block-index={blockIndex} data-field="block_type">
            <option value="general">General</option>
            <option value="volume">Volume</option>
            <option value="strength">Strength</option>
            <option value="peak">Peak</option>
            <option value="deload">Deload</option>
            <option value="custom">Custom</option>
          </select>
        </label>
        <label className="field template-block-week-count-field">
          <span>Weeks in block</span>
          <input type="number" min={1} max={52} step={1} defaultValue={block.weeks.length} data-template-kind="block" data-block-index={blockIndex} data-field="week_count" />
        </label>
        <PhoneMore label="Block description" open={Boolean(block.description)} className="template-more">
          <label className="field template-block-description-field">
            <span>Block description</span>
            <input defaultValue={block.description} maxLength={500} data-template-kind="block" data-block-index={blockIndex} data-field="description" placeholder="Optional purpose or phase label" />
          </label>
        </PhoneMore>
      </div>
      </PhoneMore>

      <BlockProgressionPanel
        block={block}
        blockIndex={blockIndex}
        exerciseName={(exerciseId) => exerciseNameOf(exerciseId, templateExercises)}
        onApplied={() => setWeeksRevision((n) => n + 1)}
      />

      {hasEventPlan && block.calendar_start_date ? (
        <div className="block-calendar-strip">
          <span>{formatDate(block.calendar_start_date)}</span>
          <span>→</span>
          <span>{formatDate(block.calendar_end_date)}</span>
          <strong>{block.weeks.length} week{block.weeks.length === 1 ? "" : "s"}</strong>
        </div>
      ) : null}
      <div className="template-weeks">
        {block.weeks.map((week, weekIndex) => (
          <BuilderWeek
            key={`${week.week_id || `new_${weekIndex}`}_${weeksRevision}`}
            week={week}
            blockIndex={blockIndex}
            weekIndex={weekIndex}
            weekCount={block.weeks.length}
            templateExercises={templateExercises}
            equipmentCatalog={equipmentCatalog}
            activityId={activityId}
          />
        ))}
      </div>
      <button className="text-button small-inline-action add-template-week" type="button" data-block-index={blockIndex} disabled={block.weeks.length >= 52 || totalWeeks >= 104}>+ Add week</button>
      </div>
    </article>
  );
}

export function CoachProgrammeBuilderTree() {
  const { draft, templateExercises, equipmentCatalog } = useProgrammeBuilderDraft();
  if (!draft) return null;

  const totalWeeks = templateCounts(draft).weeks;
  const hasEventPlan = Boolean(draft.event_plan);

  const expandAll = (open: boolean) => document.dispatchEvent(new CustomEvent(BUILDER_EXPAND_EVENT, { detail: { open } }));

  return (
    <>
      <div className="builder-expand-controls" data-single={String(totalWeeks === 1)}>
        <button className="button secondary small-button" type="button" onClick={() => expandAll(true)}>Expand all</button>
        <button className="button secondary small-button" type="button" onClick={() => expandAll(false)}>Collapse all</button>
      </div>
      {draft.blocks.map((block, blockIndex) => (
        <BuilderBlock
          key={block.block_id || `new_${blockIndex}`}
          block={block}
          blockIndex={blockIndex}
          blockCount={draft.blocks.length}
          totalWeeks={totalWeeks}
          hasEventPlan={hasEventPlan}
          templateExercises={templateExercises}
          equipmentCatalog={equipmentCatalog}
          activityId={String(draft.activity_id ?? "")}
        />
      ))}
    </>
  );
}
