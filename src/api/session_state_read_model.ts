
// DEV NOTE: API boundary surface. This file may expose or transport engine results, but must
// not bypass engine package boundaries, infer hidden truth, or let UI/product state mutate
// deterministic engine behaviour.

/* eslint-disable @typescript-eslint/no-explicit-any */
// src/api/session_state_read_model.ts
import { sessionStateCache } from "./session_state_cache.js";
import { plannedSessionTitle } from "./session_title.js";

export type PlannedExercise = {
  exercise_id: string;
  source: "program";
  [k: string]: unknown;
};

export type PlannedSession = {
  exercises: PlannedExercise[];
  notes?: unknown[];
  [k: string]: unknown;
};

const SESSION_STATE_CACHE_TTL_MS = 2000;

export function readCachedSessionState(session_id: string) {
  return sessionStateCache.get(session_id);
}

export function writeCachedSessionState(session_id: string, payload: unknown): void {
  sessionStateCache.set(session_id, payload, SESSION_STATE_CACHE_TTL_MS);
}

export function invalidateSessionStateCache(session_id: string): void {
  sessionStateCache.del(session_id);
}

export async function loadSessionStateRow(client: any, session_id: string) {
  const r = await client.query(
    `SELECT session_id, planned_session, session_state_summary
     FROM sessions
     WHERE session_id = $1`,
    [session_id]
  );
  return (r.rowCount ?? 0) > 0 ? r.rows[0] : null;
}

// What the athlete has logged on each prescribed set (latest entry per
// exercise and set), keyed by exercise_id - a swap's sets under the
// substitute's id; empty when nothing is logged.
export async function loadSessionSetLogs(client: any, session_id: string): Promise<Record<string, unknown[]>> {
  const logs = await client.query(
    `SELECT DISTINCT ON (event->>'exercise_id', (event->>'set_index')::int)
       event->>'exercise_id' AS exercise_id, (event->>'set_index')::int AS set_index,
       (event->>'reps')::int AS reps, (event->>'load_value')::numeric AS load_value,
       event->>'load_unit' AS load_unit, (event->>'is_pr')::boolean AS is_pr, (event->>'velocity_mps')::numeric AS velocity_mps, event->>'missed_part' AS missed_part,
       event->>'substitute_for' AS substitute_for, event->>'substitution_edge_id' AS substitution_edge_id
     FROM runtime_events
     WHERE session_id = $1 AND event->>'type' = 'SET_LOG_REPORT'
     ORDER BY event->>'exercise_id', (event->>'set_index')::int, seq DESC`,
    [session_id]
  );
  const setLogs: Record<string, unknown[]> = {};
  for (const row of logs.rows ?? []) {
    (setLogs[row.exercise_id] ??= []).push({
      set_index: row.set_index,
      reps: row.reps,
      load_value: row.load_value === null ? null : Number(row.load_value),
      load_unit: row.load_unit ?? null,
      ...(row.velocity_mps === null || row.velocity_mps === undefined ? {} : { velocity_mps: Number(row.velocity_mps) }),
      ...(row.missed_part ? { missed_part: row.missed_part } : {}),
      // A swap's set: the planned exercise it was done in place of.
      ...(row.substitute_for ? { substitute_for: row.substitute_for, substitution_edge_id: row.substitution_edge_id } : {}),
      is_pr: row.is_pr === true
    });
  }
  return setLogs;
}

// How hard the athlete rated each exercise (the latest rating in each scale),
// keyed by exercise_id; empty when nothing is rated.
export async function loadSessionEffortRatings(client: any, session_id: string): Promise<Record<string, Record<string, number>>> {
  const result = await client.query(
    `SELECT DISTINCT ON (event->>'exercise_id', event->>'type')
       event->>'exercise_id' AS exercise_id, event->>'type' AS type,
       COALESCE(event->>'rpe_value', event->>'borg_value', event->>'cr10_value')::numeric AS value
     FROM runtime_events
     WHERE session_id = $1 AND event->>'type' IN ('RPE_REPORT', 'BORG_REPORT', 'CR10_REPORT')
     ORDER BY event->>'exercise_id', event->>'type', seq DESC`,
    [session_id]
  );
  const scales: Record<string, string> = { RPE_REPORT: "rpe", BORG_REPORT: "borg", CR10_REPORT: "cr10" };
  const ratings: Record<string, Record<string, number>> = {};
  for (const row of result.rows ?? []) {
    if (!row.exercise_id || row.value === null) continue;
    (ratings[row.exercise_id] ??= {})[scales[row.type]] = Number(row.value);
  }
  return ratings;
}

export function uniqStable(ids: unknown): string[] {
  const arr = Array.isArray(ids) ? ids : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of arr) {
    const s = typeof v === "string" ? v : String(v ?? "");
    if (!s) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function toPlannedExercisesFromIds(planned: PlannedSession, ids: string[]): PlannedExercise[] {
  const exs = Array.isArray(planned?.exercises) ? planned.exercises : [];
  const byId = new Map<string, PlannedExercise>();

  for (const ex of exs) {
    if (ex && typeof ex.exercise_id === "string" && ex.exercise_id.length > 0) {
      byId.set(ex.exercise_id, ex);
    }
  }

  const out: PlannedExercise[] = [];
  for (const id of ids) {
    const ex = byId.get(id);
    if (ex) out.push(ex);
  }
  return out;
}

const GROUP_WORKOUT_TYPES = new Set(["complex", "amrap", "emom", "for_time"]);

// DEV NOTE: a complex/AMRAP/EMOM/for-time group executes and completes as
// one unit, not one exercise at a time - when the next unfinished exercise
// belongs to such a group, the step bundles every remaining member of that
// group together instead of surfacing just remaining_exercises[0] alone.
function deriveCurrentStepFromRemaining(remaining_exercises: PlannedExercise[]): unknown {
  if (remaining_exercises.length === 0) return null;

  const first = remaining_exercises[0];
  const groupType = typeof first.group_type === "string" ? first.group_type : "";
  const groupId = typeof first.group_id === "string" ? first.group_id : "";

  if (!groupId || !GROUP_WORKOUT_TYPES.has(groupType)) {
    return { type: "EXERCISE", exercise: first };
  }

  const members = remaining_exercises.filter((exercise) => exercise.group_id === groupId);
  const timeCapSeconds = Number(first.group_time_cap_seconds ?? 0);
  const roundSeconds = Number(first.group_round_seconds ?? 0);
  const totalRounds = Number(first.group_total_rounds ?? 0);

  return {
    type: "GROUP_WORKOUT",
    group_id: groupId,
    group_type: groupType,
    exercises: members,
    ...(timeCapSeconds > 0 ? { time_cap_seconds: timeCapSeconds } : {}),
    ...(roundSeconds > 0 ? { round_seconds: roundSeconds } : {}),
    ...(totalRounds > 0 ? { total_rounds: totalRounds } : {})
  };
}

export function ensureReturnDecisionContract(
  summary: any,
  deriveTraceFn: (summary: any) => any
): { summary: any; changed: boolean } {
  const rt: any = summary?.runtime;
  if (!rt || typeof rt !== "object") return { summary, changed: false };

  const hasRequired = typeof rt.return_decision_required === "boolean";
  const hasOptions = Array.isArray(rt.return_decision_options);

  let changed = false;

  const runtimeSplitActivePresent = typeof rt.split_active === "boolean";
  const runtimeSplitActive = runtimeSplitActivePresent ? rt.split_active : undefined;

  let derivedSplitActive: boolean | undefined = undefined;
  if (typeof runtimeSplitActive !== "boolean") {
    try {
      const t: any = deriveTraceFn(summary as any) as any;
      const coerceLegacyBool = (v: unknown): boolean | undefined => {
        if (typeof v === "boolean") return v;
        if (typeof v === "number") {
          if (v === 1) return true;
          if (v === 0) return false;
        }
        if (typeof v === "string") {
          if (v === "true") return true;
          if (v === "false") return false;
          if (v === "1") return true;
          if (v === "0") return false;
        }
        return undefined;
      };

      const rg = coerceLegacyBool(t?.return_gate_required);
      const sa = coerceLegacyBool(t?.split_active);
      if (typeof rg === "boolean") derivedSplitActive = rg;
      else if (typeof sa === "boolean") derivedSplitActive = sa;
    } catch {
      derivedSplitActive = undefined;
    }
  }

  const splitActive: boolean =
    typeof runtimeSplitActive === "boolean"
      ? runtimeSplitActive
      : (typeof derivedSplitActive === "boolean" ? derivedSplitActive : false);

  if (!hasRequired) {
    rt.return_decision_required = splitActive === true;
    changed = true;
  }

  if (!hasOptions) {
    rt.return_decision_options = rt.return_decision_required === true ? ["RETURN_CONTINUE", "RETURN_SKIP"] : [];
    changed = true;
  } else {
    rt.return_decision_options = (rt.return_decision_options as any[])
      .map((x) => String(x))
      .filter((x) => x === "RETURN_CONTINUE" || x === "RETURN_SKIP");
  }

  return { summary, changed };
}

function readSplitReturnDecision(
  summary: any,
  trace?: Record<string, any>
): "continue" | "skip" | null {
  const runtime = summary?.runtime ?? {};
  const raw =
    runtime?.split_return_decision ??
    runtime?.return_decision ??
    summary?.split_return_decision ??
    summary?.return_decision ??
    null;

  if (!(raw === null || typeof raw === "undefined")) {
    const s = String(raw).trim().toLowerCase();
    if (s.includes("continue")) return "continue";
    if (s.includes("skip")) return "skip";
  }

  const splitEntered =
    runtime?.split_entered === true ||
    summary?.split_entered === true ||
    (Array.isArray(runtime?.remaining_at_split_ids) && runtime.remaining_at_split_ids.length > 0) ||
    typeof runtime?.split_active === "boolean";

  if (!splitEntered) return null;

  const droppedIds = uniqStable(trace?.dropped_ids ?? runtime?.dropped_ids);
  const completedIds = uniqStable(trace?.completed_ids ?? runtime?.completed_ids);
  const returnDecisionRequired =
    typeof runtime?.return_decision_required === "boolean"
      ? runtime.return_decision_required
      : false;

  if (returnDecisionRequired === true) return null;
  if (droppedIds.length > 0) return "skip";
  if (completedIds.length > 0) return "continue";

  return null;
}

function readSplitEntered(summary: any): boolean {
  const runtime = summary?.runtime ?? {};
  if (runtime?.split_entered === true) return true;
  if (readSplitReturnDecision(summary) !== null) return true;
  if (typeof runtime?.split_active === "boolean") return true;
  if (Array.isArray(runtime?.remaining_at_split_ids) && runtime.remaining_at_split_ids.length > 0) return true;
  if (summary?.split_entered === true) return true;
  return false;
}

export function deriveExecutionStatus(
  remainingIds: string[],
  completedIds: string[],
  droppedIds: string[],
  started: boolean
): "ready" | "in_progress" | "completed" | "partial" {
  const doneCount = completedIds.length;
  const droppedCount = droppedIds.length;
  const remainingCount = remainingIds.length;
  const total = doneCount + droppedCount + remainingCount;

  if (!started) return "ready";
  if (remainingCount > 0) return "in_progress";
  if (total > 0 && droppedCount === 0 && doneCount === total) return "completed";
  return "partial";
}

function buildSessionExecutionSummary(
  trace: Record<string, any>,
  executionStatus: "ready" | "in_progress" | "completed" | "partial",
  splitEntered: boolean,
  splitReturnDecision: "continue" | "skip" | null
) {
  const remainingIds = uniqStable(trace.remaining_ids);
  const completedIds = uniqStable(trace.completed_ids);
  const droppedIds = uniqStable(trace.dropped_ids);

  const work_items_done = completedIds.length;
  const work_items_total = completedIds.length + droppedIds.length + remainingIds.length;

  return [
    {
      session_ended: executionStatus === "completed" || executionStatus === "partial",
      work_items_done,
      work_items_total,
      split_entered: splitEntered,
      split_return_decision: splitReturnDecision,
      execution_status: executionStatus
    }
  ];
}

function buildBlockExecutionSummary(
  trace: Record<string, any>,
  executionStatus: "ready" | "in_progress" | "completed" | "partial"
) {
  const remainingIds = uniqStable(trace.remaining_ids);
  const completedIds = uniqStable(trace.completed_ids);
  const droppedIds = uniqStable(trace.dropped_ids);

  return [
    {
      sessions_total: 1,
      sessions_ended: executionStatus === "completed" || executionStatus === "partial" ? 1 : 0,
      work_items_done: completedIds.length,
      work_items_total: completedIds.length + droppedIds.length + remainingIds.length
    }
  ];
}

function readNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function readExplicitExecutionStatus(value: unknown): "ready" | "in_progress" | "completed" | "partial" | null {
  return value === "ready" || value === "in_progress" || value === "completed" || value === "partial"
    ? value
    : null;
}

function deriveTotalEvents(
  trace: Record<string, any>,
  runtime: Record<string, any>,
  eventLog: unknown
): number {
  const traceEventCount = readNumberOrNull(trace.event_count);
  if (traceEventCount !== null) return traceEventCount;

  const runtimeEventCount = readNumberOrNull(runtime.event_count);
  if (runtimeEventCount !== null) return runtimeEventCount;

  if (Array.isArray(eventLog)) return eventLog.length;

  const eventTypeCounts =
    trace.event_type_counts && typeof trace.event_type_counts === "object" && !Array.isArray(trace.event_type_counts)
      ? trace.event_type_counts
      : runtime.event_type_counts && typeof runtime.event_type_counts === "object" && !Array.isArray(runtime.event_type_counts)
        ? runtime.event_type_counts
        : null;

  if (eventTypeCounts) {
    let total = 0;
    for (const value of Object.values(eventTypeCounts)) {
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        total += value;
      }
    }
    return total;
  }

  return 0;
}

function deriveSplitCount(
  trace: Record<string, any>,
  runtime: Record<string, any>
): number {
  const eventTypeCounts =
    trace.event_type_counts && typeof trace.event_type_counts === "object" && !Array.isArray(trace.event_type_counts)
      ? trace.event_type_counts
      : runtime.event_type_counts && typeof runtime.event_type_counts === "object" && !Array.isArray(runtime.event_type_counts)
        ? runtime.event_type_counts
        : null;

  const splitFromCounts =
    eventTypeCounts && typeof eventTypeCounts.SPLIT_SESSION === "number" && Number.isFinite(eventTypeCounts.SPLIT_SESSION)
      ? Math.max(0, Math.trunc(eventTypeCounts.SPLIT_SESSION))
      : null;

  if (splitFromCounts !== null) return splitFromCounts;

  if (runtime.split_entered === true || runtime.split_active === true) return 1;

  return 0;
}

export type NeutralSessionAggregation = {
  total_events: number;
  total_completed_exercises: number;
  total_dropped_exercises: number;
  split_count: number;
  has_return_decision: boolean;
  last_event_seq: number | null;
  completed_ids_count: number;
  dropped_ids_count: number;
  remaining_ids_count: number;
  execution_status: "ready" | "in_progress" | "completed" | "partial" | null;
};

export function buildNeutralSessionAggregation(source: {
  trace?: unknown;
  runtime?: unknown;
  execution_status?: unknown;
  event_log?: unknown;
}): NeutralSessionAggregation {
  const trace =
    source?.trace && typeof source.trace === "object" && !Array.isArray(source.trace)
      ? (source.trace as Record<string, any>)
      : {};
  const runtime =
    source?.runtime && typeof source.runtime === "object" && !Array.isArray(source.runtime)
      ? (source.runtime as Record<string, any>)
      : {};

  const completedIds = uniqStable(trace.completed_ids ?? runtime.completed_ids);
  const droppedIds = uniqStable(trace.dropped_ids ?? runtime.dropped_ids);
  const remainingIds = uniqStable(trace.remaining_ids ?? runtime.remaining_ids);

  const returnDecisionRequired =
    typeof runtime.return_decision_required === "boolean"
      ? runtime.return_decision_required
      : (typeof trace.return_decision_required === "boolean" ? trace.return_decision_required : false);

  const lastEventSeq = readNumberOrNull(trace.last_seq_no) ?? readNumberOrNull(runtime.last_seq_no);
  const executionStatus =
    readExplicitExecutionStatus(source?.execution_status) ??
    readExplicitExecutionStatus(runtime.execution_status) ??
    readExplicitExecutionStatus(trace.execution_status);

  return {
    total_events: deriveTotalEvents(trace, runtime, source?.event_log),
    total_completed_exercises: completedIds.length,
    total_dropped_exercises: droppedIds.length,
    split_count: deriveSplitCount(trace, runtime),
    has_return_decision: returnDecisionRequired,
    last_event_seq: lastEventSeq,
    completed_ids_count: completedIds.length,
    dropped_ids_count: droppedIds.length,
    remaining_ids_count: remainingIds.length,
    execution_status: executionStatus
  };
}

export function projectSessionStatePayload(
  session_id: string,
  planned: PlannedSession,
  summary: any,
  derivedTrace: any
) {
  const rt: any = summary?.runtime ?? {};

  const return_decision_required: boolean =
    typeof rt?.return_decision_required === "boolean" ? rt.return_decision_required : false;

  const return_decision_options: Array<"RETURN_CONTINUE" | "RETURN_SKIP"> =
    Array.isArray(rt?.return_decision_options)
      ? rt.return_decision_options
          .map((x: any) => String(x))
          .filter((x: string) => x === "RETURN_CONTINUE" || x === "RETURN_SKIP")
      : [];

  const {
    split_active: _legacySplitActive,
    remaining_at_split_ids: _legacyRemainingAtSplitIds,
    return_gate_required: _legacyReturnGateRequired,
    return_decision_required: _derivedReturnDecisionRequired,
    return_decision_options: _derivedReturnDecisionOptions,
    ...traceBase
  } = (derivedTrace && typeof derivedTrace === "object" ? derivedTrace : {}) as Record<string, any>;

  const trace: Record<string, any> = {
    ...traceBase,
    return_decision_required,
    return_decision_options
  };

  const remainingIds = uniqStable(trace.remaining_ids);
  const completedIds = uniqStable(trace.completed_ids);
  const droppedIds = uniqStable(trace.dropped_ids);

  const remaining_exercises = toPlannedExercisesFromIds(planned, remainingIds);
  const completed_exercises = toPlannedExercisesFromIds(planned, completedIds);
  const dropped_exercises = toPlannedExercisesFromIds(planned, droppedIds);

  const current_step =
    return_decision_required === true
      ? { type: "RETURN_DECISION", options: return_decision_options }
      : deriveCurrentStepFromRemaining(remaining_exercises);

  const execution_status = deriveExecutionStatus(
    remainingIds,
    completedIds,
    droppedIds,
    trace.started === true
  );

  const split_return_decision = readSplitReturnDecision(summary, trace);
  const split_entered = readSplitEntered(summary);

  const session_execution_summary = buildSessionExecutionSummary(
    trace,
    execution_status,
    split_entered,
    split_return_decision
  );

  const block_execution_summary = buildBlockExecutionSummary(
    trace,
    execution_status
  );

  return {
    session_id,
    started: trace.started,
    current_step,
    remaining_exercises,
    completed_exercises,
    dropped_exercises,
    trace,
    execution_status,
    session_execution_summary,
    block_execution_summary,
    event_log: [],
    // Where the session sits in the athlete's periodised plan (self-directed
    // sessions only), so the session screen can show phase, week and day.
    ...(planned?.training_cycle && typeof planned.training_cycle === "object"
      ? { training_cycle: planned.training_cycle }
      : {}),
    // A Kolosseum programme session: which programme, and which session of it.
    ...(planned?.programme_run && typeof planned.programme_run === "object"
      ? { programme_run: planned.programme_run }
      : {}),
    // A session from the athlete's own week (or today's own exercises).
    ...(planned?.own_training && typeof planned.own_training === "object"
      ? { own_training: planned.own_training }
      : {}),
    // Training modified for an injury: the session screen reminds them.
    ...(planned?.injury_modified && typeof planned.injury_modified === "object"
      ? { injury_modified: planned.injury_modified }
      : {}),
    // A coached athlete back after a break: their coach's programme is made
    // lighter (blocks.handlers.ts gapReentryForAthlete) - the screen says why.
    ...(planned?.template_position && typeof planned.template_position === "object" &&
      (planned.template_position as any).reentry && typeof (planned.template_position as any).reentry === "object" &&
      (planned.template_position as any).reentry.reentry_week === true
      ? { coach_programme_reentry: (planned.template_position as any).reentry }
      : {}),
    // A programme (a coach's or a Kolosseum one) that skipped or repeated
    // weeks to time its taper to the athlete's competition (peak_timing.ts):
    // the coach's review says so, and so does the athlete's session.
    ...(planned?.template_position && typeof planned.template_position === "object" &&
      (planned.template_position as any).peak_timing && typeof (planned.template_position as any).peak_timing === "object"
      ? { peak_timing: (planned.template_position as any).peak_timing }
      : {}),
    // Exercises left out because an open pain flag is still sore.
    ...(Array.isArray(planned?.pain_left_out) && planned.pain_left_out.length
      ? { pain_left_out: planned.pain_left_out }
      : {}),
    // The programme's own name for it ("Squat day"), when it has one.
    ...(plannedSessionTitle(planned) !== "Training session"
      ? { session_title: plannedSessionTitle(planned) }
      : {})
  };
}

// ============================
// v1 TICKET-A PROJECTION BUILDER (RUN_ID HAPPY PATH)
// ============================

export type CoachSessionDecisionSummary = {
  schema: Record<string, unknown>
  identity: {
    run_id: string
  }
  currentness: {
    state: "current" | "stale" | "superseded" | "incomplete"
  }
  outcome: Record<string, unknown>
  drivers: unknown[]
  timeline: Record<string, unknown>
  audit: Record<string, unknown>
  issues: unknown[]
}

type NormalizedDecisionSummaryRun = {
  run_id: string
  created_at: unknown
  completed_at: unknown
  decision: unknown
  drivers: unknown[]
  issues: unknown[]
  is_stale: boolean
  is_superseded: boolean
  is_incomplete: boolean
}

function coerceBooleanFlag(value: unknown): boolean {
  return value === true;
}

function normalizeDecisionSummarySource(rawRun: any, runId: string): NormalizedDecisionSummaryRun {
  const output = rawRun?.output;

  if (!output || typeof output !== "object" || Array.isArray(output)) {
    throw new Error("invalid_source: engine_run output required");
  }

  const timeline =
    output.timeline && typeof output.timeline === "object" && !Array.isArray(output.timeline)
      ? output.timeline
      : {};

  return {
    run_id: runId,
    created_at: rawRun.created_at ?? timeline.created_at ?? null,
    completed_at: output.completed_at ?? timeline.completed_at ?? null,
    decision: output.decision ?? null,
    drivers: Array.isArray(output.drivers) ? output.drivers : [],
    issues: Array.isArray(output.issues) ? output.issues : [],
    is_stale: coerceBooleanFlag(output.is_stale ?? rawRun.is_stale),
    is_superseded: coerceBooleanFlag(output.is_superseded ?? rawRun.is_superseded),
    is_incomplete: coerceBooleanFlag(output.is_incomplete ?? rawRun.is_incomplete)
  };
}

export async function buildCoachSessionDecisionSummaryFromRunId(
  runId: string
): Promise<CoachSessionDecisionSummary> {
  if (!runId || runId.trim() === "") {
    throw new Error("invalid_input: run_id required")
  }

  const rawRun = await getEngineRunById(runId)

  if (!rawRun) {
    throw new Error("not_found: run_id")
  }

  const run = normalizeDecisionSummarySource(rawRun, runId)

  const isStale = Boolean(run.is_stale)
  const isSuperseded = Boolean(run.is_superseded)
  const isIncomplete = Boolean(run.is_incomplete)

  let currentness: "current" | "stale" | "superseded" | "incomplete" = "current"

  if (isIncomplete) {
    currentness = "incomplete"
  } else if (isSuperseded) {
    currentness = "superseded"
  } else if (isStale) {
    currentness = "stale"
  }

  return {
    schema: {
      version: "v1"
    },

    identity: {
      run_id: runId
    },

    currentness: {
      state: currentness
    },

    outcome: {
      decision: run.decision ?? null
    },

    drivers: run.drivers ?? [],

    timeline: {
      created_at: run.created_at ?? null,
      completed_at: run.completed_at ?? null
    },

    audit: {
      source: "engine_run",
      resolved_from: "run_id"
    },

    issues: run.issues ?? []
  }
}

async function getEngineRunById(runId: string): Promise<any> {
  const svc = await import("./engine_run_persistence_service")
  return svc.getEngineRunById
    ? svc.getEngineRunById(runId)
    : null
}
