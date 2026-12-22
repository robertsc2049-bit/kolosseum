import { tryAgain } from "../../utils/friendlyError";
import React, { useEffect, useRef, useState } from "react";

import { withPendingSetLogs } from "../../api/offlineSessionQueue";
import { type JsonRecord } from "../../api/transport";
import { ExerciseHowtoBody } from "../../components/ExerciseHowtoBody";
import { InfoTooltip } from "../../components/InfoTooltip";
import { MuscleGroupSelect } from "../../components/MuscleGroupSelect";
import { ExerciseSearchInput } from "../../components/ExerciseSearchInput";
import { inMuscleGroup, matchesExerciseSearch, musclesText } from "../../utils/muscleGroups";
import { PlateWarmupCalculator } from "../../components/PlateWarmupCalculator";
import { FilmingGuide } from "../../components/FilmingGuide";
import { borgAnchorLabel, cr10AnchorLabel, exerciseDetails, exerciseName, groupTimingLabel, programmeReentryNote, rpeReserveLabel, shortDurationLabel, titleCase } from "../../utils/format";
import { trainingCycleSummary } from "../../utils/trainingPlan";
import { programmePositionLine } from "./AthleteProgrammeCard";
import { SetLogger, setsToLog } from "./SetLogger";
import { activeSwap, currentExerciseId, currentStepExercise, type ExerciseSwap, useAthleteSessionExecution } from "./useAthleteSessionExecution";
import { withStandInDose } from "./standInDose";
import { SessionEffortCard } from "./SessionEffortCard";

// DEV NOTE: FULL-UI-15C session execution - ported from app.js's
// renderAthleteSession()/renderExerciseFocus()/renderExerciseQueue()/
// renderSessionCompletionSummary() plus the action-panel/rest-timer
// markup in index.html's old #view-session. createSession()/
// loadAthleteToday() stay legacy - see useAthleteSessionExecution.ts's own
// DEV NOTE for why and how the two stacks stay in sync.

function goToToday() {
  (document.querySelector('[data-view="today"]') as HTMLElement | null)?.click();
}

function countsFromSession(sessionState: JsonRecord | null) {
  return {
    completed: Array.isArray(sessionState?.completed_exercises) ? (sessionState!.completed_exercises as JsonRecord[]) : [],
    remaining: Array.isArray(sessionState?.remaining_exercises) ? (sessionState!.remaining_exercises as JsonRecord[]) : [],
    dropped: Array.isArray(sessionState?.dropped_exercises) ? (sessionState!.dropped_exercises as JsonRecord[]) : []
  };
}

function sessionClassification(sessionState: JsonRecord | null): { label: string; className: string; key: string } {
  const counts = countsFromSession(sessionState);
  const total = counts.completed.length + counts.remaining.length + counts.dropped.length;
  const currentStep = sessionState?.current_step as JsonRecord | undefined;

  if (currentStep?.type === "RETURN_DECISION") return { label: "Return decision", className: "active", key: "return" };
  if (total > 0 && counts.remaining.length === 0 && counts.dropped.length > 0) {
    return { label: "Partially completed", className: "partial", key: "partial" };
  }
  if (total > 0 && counts.remaining.length === 0) return { label: "Completed", className: "complete", key: "complete" };
  if (sessionState?.started === true) return { label: "In progress", className: "active", key: "active" };
  return { label: "Planned", className: "neutral", key: "planned" };
}

function ExerciseHowto({ exerciseId, howto, onOpen }: {
  exerciseId: string;
  howto: ReturnType<typeof useAthleteSessionExecution>["howto"];
  onOpen: (exerciseId: string) => void;
}) {
  const active = howto?.exerciseId === exerciseId ? howto : null;

  return (
    <details
      className="exercise-howto"
      onToggle={(event) => {
        if ((event.target as HTMLDetailsElement).open) onOpen(exerciseId);
      }}
    >
      <summary>How to perform this exercise</summary>
      <div className="exercise-howto-body">
        {!active || active.status === "loading" ? <p className="muted">Loading…</p> : null}
        {active?.status === "error" ? <p className="muted">Instructions could not be loaded right now.</p> : null}
        {active?.status === "loaded" ? <ExerciseHowtoBody content={active.content ?? {}} referenceMedia={active.referenceMedia ?? null} /> : null}
      </div>
    </details>
  );
}

// DEV NOTE: a complex/AMRAP/EMOM/for-time group executes as one continuous
// unit, so this replaces the plain single-exercise focus view (never both
// at once) - see useAthleteSessionExecution.ts's currentStepGroup() and
// session_state_read_model.ts's deriveCurrentStepFromRemaining() for where
// this step shape comes from. No in-app countdown timer is shown here
// deliberately - the athlete times themselves, exactly like RPE/Borg/CR10
// are logged after the fact rather than enforced in real time.
function GroupWorkoutFocus({ step }: { step: JsonRecord }) {
  const groupType = String(step.group_type ?? "");
  const exercises = Array.isArray(step.exercises) ? (step.exercises as JsonRecord[]) : [];
  const timeCapSeconds = Number(step.time_cap_seconds ?? 0);
  const roundSeconds = Number(step.round_seconds ?? 0);
  const totalRounds = Number(step.total_rounds ?? 0);

  return (
    <div className="exercise-focus group-workout-focus">
      <p className="eyebrow">{groupType ? groupTimingLabel(step) : "Group"}</p>
      <h3>{exercises.map((exercise) => exerciseName(exercise)).join(" + ")}</h3>
      {timeCapSeconds > 0 ? <p className="muted">{`Time cap: ${Math.round(timeCapSeconds / 60)} minute${timeCapSeconds === 60 ? "" : "s"}`}</p> : null}
      {roundSeconds > 0 && totalRounds > 0 ? (
        <p className="muted">{`${totalRounds} rounds, one every ${roundSeconds} second${roundSeconds === 1 ? "" : "s"}`}</p>
      ) : null}
      {groupType === "for_time" && totalRounds > 1 ? (
        <p className="muted" data-testid="rounds-for-time-order">{`Do these in order, then start again - ${totalRounds} times through.`}</p>
      ) : null}
      <ul className="group-workout-exercise-list">
        {exercises.map((exercise, index) => (
          <li key={String(exercise.exercise_id ?? index)}>
            <span>{exerciseName(exercise)}</span>
            {exerciseDetails(exercise).map((detail, detailIndex) => <span className="exercise-detail" key={detailIndex}>{detail}</span>)}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Rx or scaled: CrossFit scores are only comparable like for like.
function ScaledToggle({ session }: { session: ReturnType<typeof useAthleteSessionExecution> }) {
  return (
    <fieldset className="rx-scaled-toggle">
      <legend>How did you do it?</legend>
      <label className="check-line">
        <input type="radio" name="rxScaled" checked={!session.groupScaled} onChange={() => session.setGroupScaled(false)} />
        <span>Rx (as prescribed)</span>
      </label>
      <label className="check-line">
        <input type="radio" name="rxScaled" checked={session.groupScaled} onChange={() => session.setGroupScaled(true)} />
        <span>Scaled (lighter load or easier movements)</span>
      </label>
    </fieldset>
  );
}

function GroupWorkoutActions({ step, session }: { step: JsonRecord; session: ReturnType<typeof useAthleteSessionExecution> }) {
  const groupType = String(step.group_type ?? "");

  if (groupType === "complex") {
    return (
      <button id="completeGroupButton" className="button primary wide" type="button" disabled={session.busy} onClick={() => session.confirmCompleteGroup()}>Mark complex complete</button>
    );
  }

  if (groupType === "amrap") {
    return (
      <div className="group-workout-result-form">
        <label><span>Rounds completed</span><input type="number" min={0} step={1} value={session.groupAmrapRoundsCompleted} onChange={(event) => session.setGroupAmrapRoundsCompleted(Math.max(0, Number(event.target.value) || 0))} /></label>
        <label><span>Extra reps</span><input type="number" min={0} step={1} value={session.groupAmrapExtraReps} onChange={(event) => session.setGroupAmrapExtraReps(Math.max(0, Number(event.target.value) || 0))} /></label>
        <ScaledToggle session={session} />
        <button id="confirmAmrapResultButton" className="button primary wide" type="button" disabled={session.busy} onClick={() => session.confirmAmrapResult()}>Record AMRAP result</button>
      </div>
    );
  }

  if (groupType === "emom") {
    return (
      <div className="group-workout-result-form">
        <label><span>Rounds completed</span><input type="number" min={0} step={1} value={session.groupEmomRoundsCompleted} onChange={(event) => session.setGroupEmomRoundsCompleted(Math.max(0, Number(event.target.value) || 0))} /></label>
        <label><span>Rounds missed</span><input type="number" min={0} step={1} value={session.groupEmomRoundsMissed} onChange={(event) => session.setGroupEmomRoundsMissed(Math.max(0, Number(event.target.value) || 0))} /></label>
        <ScaledToggle session={session} />
        <button id="confirmEmomResultButton" className="button primary wide" type="button" disabled={session.busy} onClick={() => session.confirmEmomResult()}>Record EMOM result</button>
      </div>
    );
  }

  if (groupType === "for_time") {
    // The finishing time as a clock reads it - minutes and seconds - not a
    // count of seconds the athlete has to work out between breaths.
    const elapsed = session.groupForTimeElapsedSeconds;
    const minutes = Math.floor(elapsed / 60);
    const seconds = elapsed % 60;
    const whole = (value: string, max: number) => Math.min(max, Math.max(0, Math.floor(Number(value) || 0)));
    const capSeconds = Number(step.time_cap_seconds ?? 0);
    const overCap = !session.groupForTimeHitTimeCap && capSeconds > 0 && elapsed >= capSeconds;
    const noTime = !session.groupForTimeHitTimeCap && elapsed <= 0;
    return (
      <div className="group-workout-result-form">
        <label className="check-line">
          <input type="checkbox" checked={session.groupForTimeHitTimeCap} onChange={(event) => session.setGroupForTimeHitTimeCap(event.target.checked)} />
          <span>Hit the time cap before finishing</span>
        </label>
        {!session.groupForTimeHitTimeCap ? (
          <fieldset className="for-time-clock" data-testid="for-time-clock">
            <legend>Your time</legend>
            <label><span>Minutes</span><input type="number" inputMode="numeric" min={0} step={1} value={minutes || ""} placeholder="0" onChange={(event) => session.setGroupForTimeElapsedSeconds(whole(event.target.value, 600) * 60 + seconds)} /></label>
            <label><span>Seconds</span><input type="number" inputMode="numeric" min={0} max={59} step={1} value={seconds || ""} placeholder="00" onChange={(event) => session.setGroupForTimeElapsedSeconds(minutes * 60 + whole(event.target.value, 59))} /></label>
          </fieldset>
        ) : null}
        {overCap ? <p className="muted" role="status">That is at or over the {shortDurationLabel(capSeconds)} cap - tick "Hit the time cap" instead.</p> : null}
        <ScaledToggle session={session} />
        <button id="confirmForTimeResultButton" className="button primary wide" type="button" disabled={session.busy || overCap || noTime} onClick={() => session.confirmForTimeResult()}>Record for-time result</button>
      </div>
    );
  }

  return null;
}

// Where it hurt (optional). Values match the pain carry-forward areas.
const PAIN_AREA_OPTIONS: Array<[string, string]> = [
  ["knee", "Knee"], ["hip", "Hip"], ["lumbar_low", "Lower back"], ["shoulder", "Shoulder"], ["elbow", "Elbow"],
  ["wrist", "Wrist"], ["ankle", "Ankle"], ["neck", "Neck"], ["other", "Somewhere else"]
];

function PainAreaPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="field">
      <span>Where does it hurt? (optional)</span>
      <select aria-label="Where does it hurt?" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Not sure / prefer not to say</option>
        {PAIN_AREA_OPTIONS.map(([area, label]) => <option key={area} value={area}>{label}</option>)}
      </select>
    </label>
  );
}

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// How today's match week shaped this exercise.
function peakTimingLine(timing: JsonRecord): string | null {
  const weeks = Number(timing.weeks);
  if (!(weeks > 0)) return null;
  const date = new Date(`${String(timing.competition_date ?? "")}T00:00:00Z`);
  const on = Number.isNaN(date.getTime()) ? "" : ` on ${date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return timing.adjustment === "skipped"
    ? `Your programme skipped ${plural(weeks, "build week")} so its taper lands in the week of your competition${on}.`
    : timing.adjustment === "held"
      ? `Your programme repeats its last build week until the taper starts for your competition${on}: ${plural(weeks, "week")} to go.`
      : null;
}

function matchWeekNote(context: JsonRecord): string {
  const what = String(context.label ?? "match");
  if (context.role === "day_after") return `Day after your ${what === "Match day" ? "match" : what} - a recovery session: fewer sets, easy effort.`;
  if (context.meet === true && context.role === "day_before") return "The day before you compete - light work only, none of your competition lifts.";
  if (context.role === "match_day") return `${what === "Match day" ? "Match" : what} today - a short primer only, no heavy leg work.`;
  return `Day before your ${what === "Match day" ? "match" : what} - a short primer, no heavy leg work.`;
}

// An exercise held back because of what the athlete did last time.
function autoregulationNote(hold: JsonRecord): string {
  const planned = hold.planned_intensity as JsonRecord | undefined;
  const plannedText = planned?.type === "percent_1rm" ? "the planned weight" : planned?.type === "rpe" ? `RPE ${Number(planned.value)}` : "the plan";
  return `Held back from ${plannedText} - ${String(hold.detail ?? "last time was hard")}.`;
}

// An exercise swapped because an open pain flag is still sore.
function painSwapNote(swap: JsonRecord): string {
  const area = PAIN_AREA_OPTIONS.find(([key]) => key === swap.area)?.[1]?.toLowerCase();
  const from = String(swap.from_display_name ?? swap.from_exercise_id ?? "an exercise");
  return area ? `Swapped from ${from} - your ${area} is still sore.` : `Swapped from ${from} - it is still sore.`;
}

// Exercises left out because a pain flag is still sore - said once, at the
// top, so a shorter session never looks like something went missing.
function painLeftOutNote(leftOut: JsonRecord[]): string | null {
  if (!leftOut.length) return null;
  const names = [...new Set(leftOut.map((entry) => String(entry.from_display_name ?? entry.from_exercise_id ?? "")).filter(Boolean))];
  const area = PAIN_AREA_OPTIONS.find(([key]) => key === leftOut[0].area)?.[1]?.toLowerCase();
  const asked = leftOut.every((entry) => entry.plan === "skip");
  const why = area ? `your ${area} is still sore` : "it is still sore";
  return asked
    ? `Left out today because ${why}: ${names.join(", ")}.`
    : `Left out today because ${why} and there's nothing that trains the same without loading it: ${names.join(", ")}.`;
}

// What they've rated this exercise, so a rating is never a guess ("did that
// save?") and a wrong one is easy to see and rate again.
// How hard it was, in one tap and in the scale the programme uses (RPE when it
// doesn't name one). Any other value or scale is under More.
const EFFORT_CHOICES = { rpe: [5, 6, 7, 8, 9, 10], cr10: [4, 5, 6, 7, 8, 9, 10], borg: [9, 11, 13, 15, 17, 19] } as const;
const EFFORT_NAMES = { rpe: "RPE", cr10: "CR10", borg: "Borg" } as const;
function EffortRow({ exercise, ratings, busy, onRate }: { exercise: JsonRecord; ratings: JsonRecord; busy: boolean; onRate: (scale: "rpe" | "borg" | "cr10", value: number) => void }) {
  const type = String((exercise.intensity as JsonRecord | undefined)?.type ?? "");
  const scale = type === "borg" || type === "cr10" ? type : "rpe";
  const rated = typeof ratings[scale] === "number" ? Number(ratings[scale]) : null;
  const says = rated === null ? "" : scale === "rpe" ? rpeReserveLabel(rated) : scale === "borg" ? borgAnchorLabel(rated) : cr10AnchorLabel(rated);
  return (
    <div className="effort-row" role="group" aria-label={`How hard was it? (${EFFORT_NAMES[scale]})`} data-testid="effort-row">
      <p className="effort-row-label"><strong>{`How hard? (${EFFORT_NAMES[scale]})`}</strong><span className="muted">{says}</span></p>
      <div className="effort-chips">
        {EFFORT_CHOICES[scale].map((value) => (
          <button key={value} type="button" className="effort-chip" disabled={busy} aria-label={`${EFFORT_NAMES[scale]} ${value}`} aria-pressed={rated === value} onClick={() => onRate(scale, value)}>{value}</button>
        ))}
      </div>
    </div>
  );
}

function EffortRatingNote({ ratings }: { ratings: JsonRecord }) {
  const said = [["rpe", "RPE"], ["borg", "Borg"], ["cr10", "CR10"]]
    .filter(([key]) => typeof ratings[key] === "number")
    .map(([key, label]) => `${label} ${String(ratings[key])}`);
  if (!said.length) return null;
  return <p className="muted small" role="status" data-testid="effort-rating-note">{`Your rating: ${said.join(", ")}. Rate it again to change it.`}</p>;
}

// A swap is a different exercise: the planned sets, reps, rest and effort
// target carry over, but not its weight (or a % of a max), which was for
// the planned lift - the athlete picks a weight for the substitute. A few
// swaps can't share the planned dose and get their own (standInDose.ts).
const EFFORT_INTENSITY = new Set(["rpe", "rir", "borg", "cr10", "bodyweight"]);
function swapExercise(plannedExercise: JsonRecord, swap: ExerciseSwap): JsonRecord {
  const planned = withStandInDose(plannedExercise, swap.exerciseId, swap.substituteId);
  const out: JsonRecord = { exercise_id: swap.substituteId, display_name: swap.name };
  for (const key of ["sets", "set_range", "reps", "rep_range", "rest_seconds", "tempo", "segment", "duration_seconds", "duration_range", "distance_value", "distance_range", "distance_unit"]) {
    if (planned[key] !== undefined) out[key] = planned[key];
  }
  const effort = (intensity: unknown) => (isRecord(intensity) && EFFORT_INTENSITY.has(String(intensity.type)) ? { intensity } : {});
  Object.assign(out, effort(planned.intensity));
  // A swap for a loaded lift asks for the weight lifted, not bodyweight.
  const plannedIntensity = isRecord(planned.intensity) ? String(planned.intensity.type ?? "") : "";
  if ((isRecord(planned.load_guidance) && planned.load_guidance.type === "progression") || plannedIntensity === "percent_1rm" || plannedIntensity === "load" || isRecord(planned.resolved_load)) {
    out.weight_needed = true;
  }
  if (Array.isArray(planned.set_targets)) {
    out.set_targets = (planned.set_targets as JsonRecord[]).map((target) => ({ set_index: target.set_index, reps: target.reps, ...(target.amrap === true ? { amrap: true } : {}), ...effort(target.intensity) }));
  }
  return out;
}

export function AthleteSessionExecutionPanel() {
  const session = useAthleteSessionExecution();
  const [painArea, setPainArea] = useState("");
  const [addMuscleFilter, setAddMuscleFilter] = useState("");
  const [addSearch, setAddSearch] = useState("");
  // The exercise the athlete is being asked about marking done short of its sets.
  const [shortConfirm, setShortConfirm] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captionInputRef = useRef<HTMLTextAreaElement | null>(null);
  // A panel just opened (pain, skip, swap...) comes into view and takes focus.
  const actionPanelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const panel = session.actionPanel ? actionPanelRef.current?.firstElementChild : null;
    if (!(panel instanceof HTMLElement)) return;
    panel.scrollIntoView?.({ block: "center" });
    panel.tabIndex = -1;
    panel.focus({ preventScroll: true });
  }, [session.actionPanel]);
  // No rest after the last exercise: an ended session stops any rest timer.
  const sessionEnded = ["completed", "partial"].includes(String(session.sessionState?.execution_status ?? ""));
  const { restRemainingSeconds, stopRestTimer } = session;
  useEffect(() => {
    if (sessionEnded && restRemainingSeconds !== null) stopRestTimer();
  }, [sessionEnded, restRemainingSeconds, stopRestTimer]);

  if (session.loading && !session.sessionState) {
    return (
      <>
        <div className="page-heading session-heading">
          <div>
            <p className="eyebrow">Session</p>
            <h2>Loading session…</h2>
          </div>
        </div>
        <div className="panel empty-state">
          <div className="empty-icon">…</div>
          <h3>Loading session…</h3>
          <p>Fetching the current session record.</p>
        </div>
      </>
    );
  }

  if (session.error) {
    return (
      <>
        <div className="page-heading session-heading">
          <div>
            <p className="eyebrow">Session</p>
            <h2>Session could not be loaded</h2>
          </div>
        </div>
        <div className="panel empty-state">
          <div className="empty-icon">!</div>
          <h3>Session could not be loaded</h3>
          <p>{tryAgain("The session record could not be fetched.")}</p>
          <button id="sessionRetryButton" className="button primary" type="button" onClick={() => session.refresh()}>Retry</button>
        </div>
      </>
    );
  }

  if (!session.sessionId || !session.sessionState) {
    return (
      <>
        <div className="panel empty-state">
          <h2>No session open</h2>
          <p>Start or carry on with your session from Today.</p>
          <button className="button primary" type="button" onClick={goToToday}>Go to Today</button>
        </div>
      </>
    );
  }

  const sessionState = session.sessionState;
  const counts = countsFromSession(sessionState);
  const total = counts.completed.length + counts.remaining.length + counts.dropped.length;
  const classification = sessionClassification(sessionState);
  const activity = titleCase("training");
  const currentId = currentExerciseId(sessionState);
  // Swapped for what the athlete has the kit for: its own sets are logged.
  const swap = activeSwap(sessionState, session.chosenSwaps, session.sessionId ? String(session.sessionId) : null);
  const loggingId = swap ? swap.substituteId : currentId;
  const currentSetLogs = withPendingSetLogs(String(session.sessionId ?? ""), loggingId ?? "", Array.isArray((sessionState.set_logs as JsonRecord | undefined)?.[loggingId ?? ""]) ? ((sessionState.set_logs as JsonRecord)[loggingId ?? ""] as JsonRecord[]) : []);
  const plannedExercise = currentStepExercise(sessionState);
  const exercise = swap && plannedExercise ? swapExercise(plannedExercise, swap) : plannedExercise;
  const setsPlanned = setsToLog(exercise);
  const setsLogged = new Set(currentSetLogs.map((log) => Number(log.set_index)).filter((index) => Number.isInteger(index) && index >= 1 && index <= setsPlanned)).size;
  const step = sessionState.current_step as JsonRecord | undefined;
  const started = sessionState.started === true;
  const progress = total === 0 ? 0 : Math.round((counts.completed.length / total) * 100);
  const executionStatus = sessionState.execution_status;
  const isEnded = executionStatus === "completed" || executionStatus === "partial";
  // Where this session sits in the athlete's periodised plan (self-directed only).
  const cycle = sessionState.training_cycle as JsonRecord | undefined;
  const programmeRun = isRecord(sessionState.programme_run) ? (sessionState.programme_run as JsonRecord) : null;
  // The athlete's own week (MyTrainingCard): which day of it, which week.
  const ownTraining = isRecord(sessionState.own_training) ? (sessionState.own_training as JsonRecord) : null;
  const cycleSummary = ownTraining?.today === true
    ? "Today's session - your own exercises"
    : ownTraining?.recovery === true
    ? "My training · Recovery session - short and easy"
    : ownTraining
    ? `My training · Day ${Number(ownTraining.day_number)} of ${Number(ownTraining.days_total)} · week ${Number(ownTraining.week_number)}${ownTraining.lighter === true ? " (lighter)" : ""}`
    : programmeRun
    ? [String(programmeRun.title ?? ""), programmePositionLine(programmeRun), `Session ${Number(programmeRun.session_number)}${Number(programmeRun.sessions_total) > 0 ? ` of ${Number(programmeRun.sessions_total)}` : ""}${programmeRun.session_title ? `: ${String(programmeRun.session_title)}` : ""}`].filter(Boolean).join(" · ")
    : trainingCycleSummary(cycle);
  // A self-coached athlete's own week carries the plan's peak and meet week
  // on its stamp, as the generated programme's cycle does.
  const peak = cycle?.macro_phase === "peak" || ownTraining?.peak === true;
  const deload = cycle?.deload === true || ownTraining?.meet_week === true;
  const injuryModified = isRecord(sessionState.injury_modified) ? (sessionState.injury_modified as JsonRecord) : null;
  // Back after a break: a lighter re-entry week, then blocks restart at week 1
  // - or, on a Kolosseum programme, the programme carries on where it left off.
  // (A coach's programme carries on where it left off too, a set fewer and lighter.)
  const runReentry = isRecord(programmeRun?.reentry) ? (programmeRun?.reentry as JsonRecord)
    : isRecord(ownTraining?.reentry) ? (ownTraining?.reentry as JsonRecord)
    : isRecord(sessionState.coach_programme_reentry) ? (sessionState.coach_programme_reentry as JsonRecord)
    : null;
  const reentry = runReentry ?? (isRecord(cycle?.reentry) ? (cycle?.reentry as JsonRecord) : null);
  const reentryNote = reentry && reentry.reentry_week === true
    ? runReentry && !(ownTraining?.reentry && peak)
      ? programmeReentryNote(reentry)
      : peak
        ? `Welcome back - this is your first week back after ${Number(reentry.gap_days)} days away, so it's a lighter re-entry week. Your plan then carries on to your competition${reentry.long_layoff === true ? ", with light sessions until it" : ""}.`
        : `Welcome back - this is your first week back after ${Number(reentry.gap_days)} days away, so it's a lighter re-entry week. Your training blocks restart from week 1 next week.`
    : null;

  // Weeks a programme skipped or repeated so its taper lands in the
  // competition week - the coach's review says so too.
  const peakTiming = isRecord(sessionState.peak_timing) ? (sessionState.peak_timing as JsonRecord) : null;
  const peakTimingNote = peakTiming ? peakTimingLine(peakTiming) : null;

  const rows: { exercise: JsonRecord; status: "complete" | "current" | "remaining" | "dropped" }[] = [
    ...counts.completed.map((row) => ({ exercise: row, status: "complete" as const })),
    ...counts.remaining.map((row, index) => ({
      exercise: row,
      status: ((row.exercise_id ?? row.item_id) === currentId || index === 0 ? "current" : "remaining") as "current" | "remaining"
    })),
    ...counts.dropped.map((row) => ({ exercise: row, status: "dropped" as const }))
  ];

  const nextRow = rows.find(({ status }) => status === "remaining");
  const nextName = nextRow ? exerciseName(nextRow.exercise) : "";

  const prescribedExerciseIds = new Set(
    rows.map(({ exercise: row }) => String(row?.exercise_id ?? row?.item_id ?? ""))
  );
  const substitutionOutput = isRecord((session.substitutionResult?.outcome?.result as JsonRecord | undefined)?.substitution_output)
    ? ((session.substitutionResult?.outcome?.result as JsonRecord).substitution_output as JsonRecord)
    : null;
  const substituteId = String(substitutionOutput?.target_exercise_id ?? "");
  const substituteName = String(session.substitutionResult?.outcome?.substitute_display_name ?? substituteId);
  const addableExercises = session.exerciseCatalog.filter(
    (option) => !prescribedExerciseIds.has(String(option.exercise_id))
  );

  return (
    <>
      <div className="page-heading session-heading">
        <div>
          <p className="eyebrow">{activity}</p>
          <h2>{typeof sessionState.session_title === "string" && sessionState.session_title ? sessionState.session_title : `${activity} session`}</h2>
          <p className="muted">{total ? `${total} ${total === 1 ? "exercise" : "exercises"} in this session.` : ""}</p>
          {cycleSummary && cycleSummary !== sessionState.session_title ? <p className="session-cycle" data-testid="session-cycle">{cycleSummary}</p> : null}
          {painLeftOutNote(Array.isArray(sessionState.pain_left_out) ? (sessionState.pain_left_out as JsonRecord[]) : []) ? (
            <p className="inline-result" data-tone="warning" data-testid="pain-left-out-note">{painLeftOutNote(sessionState.pain_left_out as JsonRecord[])}</p>
          ) : null}
          {injuryModified ? <p className="inline-result" data-tone="warning" data-testid="injury-modified-note">{`Training modified for your ${String(injuryModified.injury ?? "injury")}: follow your physio's plan, and stop anything that hurts.`}</p> : null}
            {reentryNote ? <p className="inline-result" data-tone="warning" data-testid="session-reentry">{reentryNote}</p> : null}
          {peakTimingNote ? <p className="inline-result" data-testid="session-peak-timing">{peakTimingNote}</p> : null}
        </div>
        {deload && !reentryNote
          ? peak
            ? <span className="badge" title="Light sessions until your competition, so you are fresh for it">Light week before your competition</span>
            : <span className="badge" title="A lighter week to absorb the last three weeks of training">Deload week</span>
          : null}
        {reentryNote ? <span className="badge" title="A lighter week to ease back in after a break">Re-entry week</span> : null}
        <span className={`badge ${classification.className}`}>{classification.label}</span>
      </div>

      <div className="session-layout session-layout-single">
        <article className="panel current-work">
          <div className="panel-kicker">
            <span>{`${counts.completed.length} of ${total} complete`}</span>
            {counts.dropped.length ? <span>{`${counts.dropped.length} not done`}</span> : null}
          </div>
          <div className="progress-track" aria-hidden="true"><span style={{ width: `${progress}%` }}></span></div>

          <p className="sr-only" role="status">{session.restRemainingSeconds === null ? "" : session.restDone ? "Rest complete" : "Rest started"}</p>
          {session.restRemainingSeconds !== null ? (
            <div className={`rest-timer-panel${session.restDone ? " rest-timer-done" : ""}`}>
              <p className="eyebrow">Resting</p>
              <p className="rest-timer-remaining">{session.restDone ? "Rest complete" : formatRestClock(session.restRemainingSeconds)}</p>
              <div className="button-row">
                <button id="skipRestButton" className="button secondary" type="button" onClick={() => session.stopRestTimer()}>Skip rest</button>
              </div>
            </div>
          ) : null}

          <div>
            {!step ? (
              <div className="exercise-focus">
                <p className="eyebrow">{classification.label}</p>
                <h3>Session finished</h3>
                <p className="muted">{counts.dropped.length > 0
                  ? "Everything you logged is saved. Exercises you didn't get to are marked not done."
                  : "Everything you logged is saved."}</p>
              </div>
            ) : step.type === "RETURN_DECISION" ? null : step.type === "GROUP_WORKOUT" ? (
              <GroupWorkoutFocus step={step} />
            ) : (
              <div className="exercise-focus">
                <h3>{exerciseName(exercise)}</h3>
                {swap ? (
                  <div className="inline-result swap-note" data-tone="warning" data-testid="swap-note">
                    <p>{`In place of ${exerciseName(plannedExercise)}. This is a different exercise, so pick a weight for it.`}</p>
                    {currentSetLogs.length === 0 ? (
                      <button className="text-button" type="button" onClick={() => session.cancelSubstitute(swap.exerciseId)}>{`Do ${exerciseName(plannedExercise)} after all`}</button>
                    ) : null}
                  </div>
                ) : null}
                <div className="exercise-detail-row">
                  {String(exercise?.segment ?? "working") !== "working" ? (
                    <span className="badge neutral">{titleCase(exercise?.segment)}</span>
                  ) : null}
                  {exercise?.group_id ? <span className="badge neutral">{groupTimingLabel(exercise)}</span> : null}
                  {exerciseDetails(exercise).map((detail, index) => <span className="exercise-detail" key={index}>{detail}</span>)}
                </div>
                {isRecord(exercise?.readiness) ? (
                  <p className="inline-result readiness-note" data-tone="warning">
                    {`Lighter today - ${(exercise.readiness as JsonRecord).rule === "coach" ? "your coach's rule" : "the rule you turned on"} for a low check-in (sleep ${Number((exercise.readiness as JsonRecord).sleep)}/5, soreness ${Number((exercise.readiness as JsonRecord).soreness)}/5, stress ${Number((exercise.readiness as JsonRecord).stress)}/5).`}
                  </p>
                ) : null}
                {isRecord(exercise?.equipment_swap) ? (
                  <p className="inline-result equipment-note" data-tone="warning">
                    {`Substitute: no ${((exercise.equipment_swap as JsonRecord).missing as string[] ?? []).join(" or ").toLowerCase() || "equipment"} for ${String((exercise.equipment_swap as JsonRecord).from_display_name)} - this is not the same exercise.`}
                  </p>
                ) : null}
                {Array.isArray(exercise?.equipment_missing) && (exercise.equipment_missing as string[]).length ? (
                  <p className="inline-result equipment-note" data-tone="warning">
                    {`You told us you don't have: ${(exercise.equipment_missing as string[]).join(", ").toLowerCase()}. Swap or skip this exercise, or use what you have.`}
                  </p>
                ) : null}
                {Array.isArray(exercise?.equipment_used) && (exercise.equipment_used as string[]).length ? (
                  <p className="inline-result equipment-note">{`Use your ${(exercise.equipment_used as string[]).join(" or ").toLowerCase()} for this one.`}</p>
                ) : null}
                {isRecord(exercise?.fight_camp) ? (
                  <p className="inline-result fight-camp-note" data-tone="warning">
                    {`Fight camp (${Number((exercise.fight_camp as JsonRecord).days_out)} days out): ${Number((exercise.fight_camp as JsonRecord).planned_sets)} × ${Number((exercise.fight_camp as JsonRecord).planned_reps)} cut to keep strength without building muscle mass.`}
                  </p>
                ) : null}
                {isRecord(exercise?.match_week) ? (
                  <p className="inline-result match-week-note" data-tone="warning">
                    {matchWeekNote(exercise.match_week as JsonRecord)}
                  </p>
                ) : null}
                {isRecord(exercise?.autoregulation) ? (
                  <p className="inline-result autoregulation-note" data-tone="warning">
                    {autoregulationNote(exercise.autoregulation as JsonRecord)}
                  </p>
                ) : null}
                {isRecord(exercise?.pain_swap) ? (
                  <p className="inline-result pain-swap-note" data-tone="warning">
                    {painSwapNote(exercise.pain_swap as JsonRecord)}
                  </p>
                ) : null}
                {String(exercise?.coaching_notes ?? "").trim() ? (
                  <p className="muted exercise-coaching-note">{String(exercise?.coaching_notes).trim()}</p>
                ) : null}
                {String(exercise?.sport_load_note ?? "").trim() ? (
                  <p className="inline-result" data-tone="info" data-testid="sport-load-note">{String(exercise?.sport_load_note).trim()}</p>
                ) : null}
                {String(exercise?.race_standard ?? "").trim() ? (
                  <p className="muted exercise-race-standard" data-testid="race-standard">{String(exercise?.race_standard).trim()}</p>
                ) : null}
                {loggingId ? (
                  <ExerciseHowto exerciseId={loggingId} howto={session.howto} onOpen={session.loadHowto} />
                ) : null}
                <PlateWarmupCalculator exercise={exercise} />
                {started && exercise && currentId ? (
                  <SetLogger
                    exercise={exercise}
                    setLogs={currentSetLogs}
                    busy={session.busy}
                    logSet={session.logSet}
                  />
                ) : null}
                {started && exercise && currentId && !["warm_up", "cool_down"].includes(String(exercise.segment ?? "")) ? (
                  <EffortRow
                    exercise={exercise}
                    ratings={{ ...((sessionState.effort_ratings as JsonRecord | undefined)?.[currentId] as JsonRecord | undefined), ...session.effortRatings[currentId] }}
                    busy={session.busy}
                    onRate={(scale, value) => { void session.rateEffort(scale, value); }}
                  />
                ) : null}
                {currentId ? <EffortRatingNote ratings={{ ...((sessionState.effort_ratings as JsonRecord | undefined)?.[currentId] as JsonRecord | undefined), ...session.effortRatings[currentId] }} /> : null}
              </div>
            )}
          </div>

          {step && step.type !== "RETURN_DECISION" ? (
            <div className="session-actions">
              {!started ? (
                <button id="startSessionButton" className="button primary wide" type="button" disabled={session.busy} onClick={() => session.startSession()}>Start session</button>
              ) : step.type === "GROUP_WORKOUT" ? (
                <>
                  <GroupWorkoutActions step={step} session={session} />
                  <button id="splitSessionButton" className="button secondary wide" type="button" disabled={session.busy} onClick={() => session.splitSession()}>Stop and return later</button>
                  <button id="finishSessionNowButton" className="button secondary wide" type="button" disabled={session.busy} onClick={() => { session.finishNow().catch(() => {}); }}>Finish session now</button>
                </>
              ) : (
                <>
                  <div className="session-quick">
                    <button id="reportPainButton" className="button secondary" type="button" onClick={() => session.openActionPanel("pain")}>Report pain</button>
                    {swap ? null : <button id="requestSubstitutionButton" className="button secondary" type="button" onClick={() => session.openActionPanel("substitution")}>Swap exercise</button>}
                    <button id="skipExerciseButton" className="button secondary" type="button" onClick={() => session.openActionPanel("skip")}>Skip exercise</button>
                  </div>
                  {session.painReportedExerciseId && session.painReportedExerciseId === currentExerciseId(session.sessionState) && !session.actionPanel ? (
                    <p className="pain-report-confirmation" role="status" data-testid="pain-report-confirmation">Pain recorded. If your coach set this session, they have been told. Before your next session that loads it, you will be asked how it is.</p>
                  ) : null}
                  <details className="session-more">
                    <summary>More</summary>
                    <div className="session-more-list">
                      <button id="recordVideoFeedbackButton" className="text-button" type="button" onClick={() => session.openActionPanel("video")}>Record form-check video</button>
                      <button id="reportRpeButton" className="text-button" type="button" onClick={() => session.openActionPanel("rpe")}>Report RPE</button>
                      <button id="reportBorgButton" className="text-button" type="button" onClick={() => session.openActionPanel("borg")}>Report Borg</button>
                      <button id="reportCr10Button" className="text-button" type="button" onClick={() => session.openActionPanel("cr10")}>Report CR10</button>
                      <button id="splitSessionButton" className="text-button" type="button" disabled={session.busy} onClick={() => session.splitSession()}>Stop and return later</button>
                      <button id="finishSessionNowButton" className="text-button" type="button" disabled={session.busy} onClick={() => { session.finishNow().catch(() => {}); }}>Finish session now</button>
                    </div>
                  </details>
                </>
              )}
            </div>
          ) : null}

          <div ref={actionPanelRef}>
          {step?.type === "RETURN_DECISION" ? (
            <div className="return-decision">
              <h3>Continue this session?</h3>
              <p>The session was stopped with work remaining. Choose how to record the return.</p>
              <div className="button-row">
                <button id="returnContinueButton" className="button primary" type="button" disabled={session.busy} onClick={() => session.returnContinue()}>Continue remaining work</button>
                <button id="returnSkipButton" className="button secondary" type="button" disabled={session.busy} onClick={() => session.returnSkip()}>Finish without remaining work</button>
              </div>
            </div>
          ) : (
            <>
              {session.actionPanel === "skip" ? (
                <div className="skip-reason-panel">
                  <h3>Skip this exercise?</h3>
                  <p>Choose the reason for the skip.</p>
                  <select id="skipReasonSelect" value={session.skipReasonCode} onChange={(event) => session.setSkipReasonCode(event.target.value)}>
                    <option value="equipment_unavailable">Equipment unavailable</option>
                    <option value="time_constraint">Time constraint</option>
                    <option value="pain_or_discomfort">Pain or discomfort</option>
                    <option value="fatigue">Fatigue</option>
                    <option value="other">Other</option>
                  </select>
                  <div className="button-row">
                    <button id="confirmSkipButton" className="button primary" type="button" disabled={session.busy} onClick={() => session.confirmSkipWithReason()}>Confirm skip</button>
                    <button id="cancelSkipButton" className="button secondary" type="button" onClick={() => session.closeActionPanel()}>Cancel</button>
                  </div>
                </div>
              ) : null}

              {session.actionPanel === "pain" ? (
                <div className="pain-report-panel">
                  <h3>Report pain during this exercise?</h3>
                  <p>This records only that pain was reported for this exercise. It does not diagnose, score risk, or provide treatment advice.</p>
                  <PainAreaPicker value={painArea} onChange={setPainArea} />
                  <p className="muted">Before your next session with exercises that load the same area, you will be asked how it is.</p>
                  <div className="button-row">
                    <button id="confirmPainReportButton" className="button primary" type="button" disabled={session.busy} onClick={() => { void session.confirmPainReport(painArea || undefined); setPainArea(""); }}>Record pain reported</button>
                    <button id="cancelPainReportButton" className="button secondary" type="button" onClick={() => session.closeActionPanel()}>Cancel</button>
                  </div>
                </div>
              ) : null}

              {session.actionPanel === "rpe" ? (
                <div className="pain-report-panel">
                  <h3>Report RPE for this exercise?</h3>
                  <p>This records your own effort rating for this exercise. It doesn't judge your readiness or risk. A coach's programme isn't changed by it; in sessions the app plans for you, a 10 makes this exercise a little lighter next time.</p>
                  <label><span>RPE (1-10)<InfoTooltip label="About RPE">RPE stands for Rate of Perceived Exertion - how hard this set felt to you, on a 1-10 scale.</InfoTooltip></span><input type="number" min={1} max={10} step={1} value={session.rpeValue} onChange={(event) => session.setRpeValue(Number(event.target.value))} /></label>
                  <p className="muted small">RPE {session.rpeValue} - {rpeReserveLabel(session.rpeValue)}</p>
                  <div className="button-row">
                    <button id="confirmRpeReportButton" className="button primary" type="button" disabled={session.busy} onClick={() => session.confirmRpeReport()}>Record RPE</button>
                    <button id="cancelRpeReportButton" className="button secondary" type="button" onClick={() => session.closeActionPanel()}>Cancel</button>
                  </div>
                </div>
              ) : null}

              {session.actionPanel === "borg" ? (
                <div className="pain-report-panel">
                  <h3>Report Borg rating for this exercise?</h3>
                  <p>This only records your own effort rating for this exercise. It doesn't judge your readiness or risk, or change your programme.</p>
                  <label><span>Borg (6-20)<InfoTooltip label="About the Borg scale">Borg is a separate perceived-exertion scale from RPE, not a conversion of it - 6 means no exertion at all, 20 means maximal effort.</InfoTooltip></span><input type="number" min={6} max={20} step={1} value={session.borgValue} onChange={(event) => session.setBorgValue(Number(event.target.value))} /></label>
                  <p className="muted small">Borg {session.borgValue} - {borgAnchorLabel(session.borgValue)}</p>
                  <div className="button-row">
                    <button id="confirmBorgReportButton" className="button primary" type="button" disabled={session.busy} onClick={() => session.confirmBorgReport()}>Record Borg</button>
                    <button id="cancelBorgReportButton" className="button secondary" type="button" onClick={() => session.closeActionPanel()}>Cancel</button>
                  </div>
                </div>
              ) : null}

              {session.actionPanel === "cr10" ? (
                <div className="pain-report-panel">
                  <h3>Report modified Borg / CR10 rating for this exercise?</h3>
                  <p>This only records your own effort rating for this exercise. It doesn't judge your readiness or risk, or change your programme.</p>
                  <label><span>Modified Borg / CR10 (0-10)<InfoTooltip label="About CR10">CR10 is its own 0-10, half-point scale for perceived exertion - it's not a conversion of RPE or the Borg scale.</InfoTooltip></span><input type="number" min={0} max={10} step={0.5} value={session.cr10Value} onChange={(event) => session.setCr10Value(Number(event.target.value))} /></label>
                  <p className="muted small">CR10 {session.cr10Value} - {cr10AnchorLabel(session.cr10Value)}</p>
                  <div className="button-row">
                    <button id="confirmCr10ReportButton" className="button primary" type="button" disabled={session.busy} onClick={() => session.confirmCr10Report()}>Record CR10</button>
                    <button id="cancelCr10ReportButton" className="button secondary" type="button" onClick={() => session.closeActionPanel()}>Cancel</button>
                  </div>
                </div>
              ) : null}

              {session.actionPanel === "video" ? (
                <div className="pain-report-panel">
                  <h3>Record a form-check video</h3>
                  <p>Upload a short video of this exercise for your coach to review and reply to.</p>
                  <FilmingGuide exercise={exerciseName(exercise)} />
                  <label><span>Video (MP4/MOV, up to 50MB)</span><input ref={fileInputRef} type="file" accept="video/mp4,video/quicktime" /></label>
                  <label><span>Note for your coach (optional)</span><textarea ref={captionInputRef} rows={2} maxLength={4000}></textarea></label>
                  {session.videoError ? <p className="muted">{session.videoError}</p> : null}
                  <div className="button-row">
                    <button
                      id="uploadVideoFeedbackButton"
                      className="button primary"
                      type="button"
                      disabled={session.videoUploading}
                      onClick={() => session.uploadVideo(fileInputRef.current?.files?.[0], captionInputRef.current?.value ?? "")}
                    >
                      Upload video
                    </button>
                    <button id="cancelVideoFeedbackButton" className="button secondary" type="button" onClick={() => session.closeActionPanel()}>Cancel</button>
                  </div>
                </div>
              ) : null}

              {session.actionPanel === "substitution" ? (
                <div className="substitution-panel">
                  <h3>Swap this exercise</h3>
                  {session.substitutionOptions?.exerciseId !== currentId || session.substitutionOptions?.status === "loading" ? (
                    <p className="muted" role="status">Checking what this exercise needs...</p>
                  ) : session.substitutionOptions.status === "error" ? (
                    <p role="status">{tryAgain("Couldn't check the swaps for this exercise.")}</p>
                  ) : session.substitutionOptions.mainLift ? (
                    <p role="status" data-testid="main-lift-no-substitute">This is one of your main lifts, so it isn't swapped for something else. If the kit is busy, wait for it - or skip it with a reason so your coach can see why.</p>
                  ) : !session.substitutionOptions.hasSubstitutes ? (
                    <p role="status" data-testid="no-substitute">No swap is set up for this exercise. Skip it, or ask your coach what to do instead.</p>
                  ) : (
                    <>
                      <p>What's taken or missing right now?</p>
                      <div className="button-row substitution-equipment-options">
                        {session.substitutionOptions.equipment.map(({ equipment_id: equipmentId, label }) => (
                          <label key={equipmentId}>
                            <input
                              type="checkbox"
                              className="substitution-equipment-option"
                              checked={session.substitutionUnavailableEquipment.includes(equipmentId)}
                              onChange={() => session.toggleSubstitutionEquipment(equipmentId)}
                            />
                            {" "}{label}
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                  <div className="button-row">
                    {session.substitutionOptions?.exerciseId === currentId && session.substitutionOptions.status === "loaded" && session.substitutionOptions.hasSubstitutes ? (
                      <button id="checkSubstitutionButton" className="button primary" type="button" disabled={session.substitutionChecking || session.substitutionUnavailableEquipment.length === 0} onClick={() => session.checkSubstitution()}>Find a swap</button>
                    ) : null}
                    <button id="cancelSubstitutionButton" className="button secondary" type="button" onClick={() => session.closeActionPanel()}>Cancel</button>
                  </div>
                  {session.substitutionResult && session.substitutionResult.exerciseId === currentId ? (
                    <div className="substitution-result">
                      {session.substitutionResult.outcome?.ok === true && (session.substitutionResult.outcome.result as JsonRecord | undefined)?.substitution_status === "substitution_applied" ? (
                        <>
                          <p><strong>Do this instead:</strong> {substituteName}</p>
                          {prescribedExerciseIds.has(substituteId) ? (
                            <p className="muted">{`${substituteName} is already in this session, so it can't stand in for this one too. Skip this exercise, or ask your coach what to do instead.`}</p>
                          ) : (
                            <div className="button-row">
                              <button id="useSubstituteButton" className="button primary" type="button" disabled={session.busy} onClick={() => session.chooseSubstitute()}>{`Use ${substituteName} instead`}</button>
                            </div>
                          )}
                        </>
                      ) : session.substitutionResult.outcome?.ok === true ? (
                        <p>Nothing you ticked is needed for this exercise, so there's nothing to swap.</p>
                      ) : (
                        <p>There's no swap that avoids what you ticked. Skip it, or ask your coach what to do instead.</p>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
          </div>

          {session.mutationError ? <p className="muted" role="status" aria-live="polite">{session.mutationError}</p> : null}
          {session.offlinePending > 0 ? (
            <p className="inline-result" data-tone="warning" role="status" data-testid="offline-pending">
              {`${session.offlinePending} ${session.offlinePending === 1 ? "entry" : "entries"} saved on this phone - ${session.offlinePending === 1 ? "it" : "they"} will send when you are back online.`}
            </p>
          ) : null}
          {session.offlineDropped > 0 ? (
            <p className="inline-result" data-tone="warning" role="alert" data-testid="offline-dropped">
              {`${session.offlineDropped} ${session.offlineDropped === 1 ? "entry" : "entries"} saved on this phone couldn't be recorded - check this session's sets and log ${session.offlineDropped === 1 ? "it" : "them"} again if needed.`}
            </p>
          ) : null}
          {step && step.type !== "RETURN_DECISION" && step.type !== "GROUP_WORKOUT" && started ? (
            <div className="session-next">
              {shortConfirm === currentId && setsPlanned > 0 && setsLogged < setsPlanned ? (
                <div className="short-sets-panel" role="alertdialog" aria-labelledby="shortSetsTitle" data-testid="short-sets-confirm">
                  <h3 id="shortSetsTitle">{`Mark done with ${setsLogged} of ${setsPlanned} sets logged?`}</h3>
                  <p>Sets you don't log aren't saved, and your coach will see them as not done.</p>
                  <div className="button-row">
                    <button id="confirmShortCompleteButton" className="button primary" type="button" disabled={session.busy} onClick={() => { setShortConfirm(""); void session.completeStep(); }}>Mark done anyway</button>
                    <button id="keepLoggingButton" className="button secondary" type="button" onClick={() => setShortConfirm("")}>Keep logging</button>
                  </div>
                </div>
              ) : (
                <button id="completeExerciseButton" className="button primary wide" type="button" disabled={session.busy} onClick={() => { if (setsPlanned > 0 && setsLogged < setsPlanned) setShortConfirm(currentId); else void session.completeStep(); }}>Mark exercise complete{nextName ? <small>{`Next: ${nextName}`}</small> : null}</button>
              )}
            </div>
          ) : null}
        </article>

      </div>

      {isEnded ? (
        <article id="sessionCompletionSummary" className="panel session-completion-summary">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Session ended</p>
              <h3>{executionStatus === "completed" ? "Session complete" : "Session partially completed"}</h3>
            </div>
          </div>
          <p className="muted">
            {executionStatus === "completed" ? "Every exercise in this session was completed." : "This session ended with one or more exercises dropped."}
          </p>
          {counts.dropped.length ? <p className="muted">{`${counts.completed.length} done, ${counts.dropped.length} not done.`}</p> : null}
          <SessionEffortCard sessionId={String(session.sessionId)} />
        </article>
      ) : null}

      <article className="panel">
        <div className="panel-header">
          <div>
            <h3>Exercises</h3>
          </div>
        </div>
        <div className="exercise-list">
          {rows.length ? rows.map(({ exercise: row, status }, index) => {
            // The group's cap/rounds badge shows once, on its first listed member.
            const groupId = String(row?.group_id ?? "");
            const firstInGroup = groupId.length > 0 && !rows.slice(0, index).some(({ exercise: earlier }) => String(earlier?.group_id ?? "") === groupId);
            const statusLabel = status === "complete" ? "Completed" : status === "dropped" ? "Dropped" : status === "current" ? "Current" : "Upcoming";
            const segment = String(row?.segment ?? "working");
            const exerciseId = String(row?.exercise_id ?? row?.item_id ?? "");
            const canAddExtraSet = exerciseId.length > 0 && (status === "complete" || status === "dropped");
            const extraSetPanelOpen = canAddExtraSet && session.extraSetTargetExerciseId === exerciseId;
            const justLoggedExtraSet = canAddExtraSet && session.extraSetJustLoggedExerciseId === exerciseId;
            return (
              <div className={`exercise-row ${status} ${row?.group_id ? "exercise-row-grouped" : ""}`} key={`${row?.exercise_id ?? row?.item_id ?? index}_${index}`}>
                <span className="exercise-order">{index + 1}</span>
                <div>
                  <strong>{exerciseName(row)}</strong>
                  {segment !== "working" ? <span className="badge neutral">{titleCase(segment)}</span> : null}
                  {firstInGroup ? <span className="badge neutral group-timing-badge">{groupTimingLabel(row)}</span> : null}
                  <small>{exerciseDetails(row).join(" · ") || "Recorded exercise"}</small>
                  {String(row?.coaching_notes ?? "").trim() ? <small className="exercise-coaching-note">{String(row?.coaching_notes).trim()}</small> : null}
                  {String(row?.race_standard ?? "").trim() ? <small className="exercise-race-standard">{String(row?.race_standard).trim()}</small> : null}
                  {canAddExtraSet && !extraSetPanelOpen ? (
                    <button
                      className="button secondary small"
                      type="button"
                      onClick={() => session.openExtraSetPanel(exerciseId)}
                    >
                      Add extra set
                    </button>
                  ) : null}
                  {justLoggedExtraSet ? (
                    <small className="extra-set-confirmation">
                      Extra set logged.{" "}
                      {session.extraSetJustLoggedIsPr ? <span className="badge active">PR</span> : null}
                    </small>
                  ) : null}
                  {extraSetPanelOpen ? (
                    <div className="extra-set-panel">
                      <label className="field">
                        <span>Reps</span>
                        <input
                          type="number"
                          min={1}
                          step={1}
                          value={session.extraSetReps}
                          onChange={(event) => session.setExtraSetReps(Math.max(1, Math.round(Number(event.target.value) || 1)))}
                        />
                      </label>
                      <label className="field">
                        <span>Weight (optional)<InfoTooltip label="About negative weight values">A negative value records assisted reps, such as help from a resistance band or an assisted-exercise machine.</InfoTooltip></span>
                        <input
                          type="number"
                          step="any"
                          title="Use a negative value to record assisted reps (e.g. band or machine assistance)"
                          value={session.extraSetLoadValue}
                          onChange={(event) => session.setExtraSetLoadValue(event.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span>Unit</span>
                        <select
                          value={session.extraSetLoadUnit}
                          onChange={(event) => session.setExtraSetLoadUnit(event.target.value === "lb" ? "lb" : "kg")}
                        >
                          <option value="kg">kg</option>
                          <option value="lb">lb</option>
                        </select>
                      </label>
                      <div className="extra-set-actions">
                        <button className="button secondary" type="button" disabled={session.busy} onClick={() => session.closeExtraSetPanel()}>Cancel</button>
                        <button className="button primary" type="button" disabled={session.busy} onClick={() => session.confirmExtraSetReport()}>Log extra set</button>
                      </div>
                    </div>
                  ) : null}
                </div>
                <span className={`badge ${status === "complete" ? "complete" : status === "dropped" ? "partial" : status === "current" ? "active" : "neutral"}`}>{statusLabel}</span>
              </div>
            );
          }) : <div className="empty-state"><p>No exercise records are available.</p></div>}
        </div>
      </article>

      <article className="panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Extra work</p>
            <h3>Extra exercise</h3>
          </div>
        </div>
        {!session.addExercisePanelOpen ? (
          <button
            className="button secondary"
            type="button"
            onClick={() => session.openAddExercisePanel(String(addableExercises[0]?.exercise_id ?? ""))}
          >
            Add exercise
          </button>
        ) : (
          <div className="extra-set-panel">
            <MuscleGroupSelect value={addMuscleFilter} onChange={setAddMuscleFilter} />
            <ExerciseSearchInput value={addSearch} onChange={setAddSearch} />
            <label className="field">
              <span>Exercise</span>
              <select
                value={session.addExerciseSelectedId}
                onChange={(event) => session.setAddExerciseSelectedId(event.target.value)}
              >
                {addableExercises.filter((option) => String(option.exercise_id) === session.addExerciseSelectedId || (inMuscleGroup(option, addMuscleFilter) && matchesExerciseSearch(String(option.display_name ?? option.exercise_id), option, addSearch))).map((option) => (
                  <option key={String(option.exercise_id)} value={String(option.exercise_id)}>
                    {String(option.display_name ?? option.exercise_id)}
                  </option>
                ))}
              </select>
              {session.addExerciseSelectedId ? <small className="muted exercise-muscles">{musclesText(addableExercises.find((option) => String(option.exercise_id) === session.addExerciseSelectedId))}</small> : null}
            </label>
            <label className="field">
              <span>Reps</span>
              <input
                type="number"
                min={1}
                step={1}
                value={session.addExerciseReps}
                onChange={(event) => session.setAddExerciseReps(Math.max(1, Math.round(Number(event.target.value) || 1)))}
              />
            </label>
            <label className="field">
              <span>Weight (optional)<InfoTooltip label="About negative weight values">A negative value records assisted reps, such as help from a resistance band or an assisted-exercise machine.</InfoTooltip></span>
              <input
                type="number"
                step="any"
                title="Use a negative value to record assisted reps (e.g. band or machine assistance)"
                value={session.addExerciseLoadValue}
                onChange={(event) => session.setAddExerciseLoadValue(event.target.value)}
              />
            </label>
            <label className="field">
              <span>Unit</span>
              <select
                value={session.addExerciseLoadUnit}
                onChange={(event) => session.setAddExerciseLoadUnit(event.target.value === "lb" ? "lb" : "kg")}
              >
                <option value="kg">kg</option>
                <option value="lb">lb</option>
              </select>
            </label>
            <div className="extra-set-actions">
              <button className="button secondary" type="button" disabled={session.busy} onClick={() => session.closeAddExercisePanel()}>Cancel</button>
              <button
                className="button primary"
                type="button"
                disabled={session.busy}
                onClick={() => session.confirmAddExercise()}
              >
                Log exercise
              </button>
            </div>
          </div>
        )}
        {session.addExerciseJustLoggedLabel ? (
          <small className="extra-set-confirmation">
            {session.addExerciseJustLoggedLabel} added.{" "}
            {session.addExerciseJustLoggedIsPr ? <span className="badge active">PR</span> : null}
          </small>
        ) : null}
      </article>
    </>
  );
}

function formatRestClock(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
