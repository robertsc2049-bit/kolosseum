
// DEV NOTE: API boundary surface. This file may expose or transport engine results, but must
// not bypass engine package boundaries, infer hidden truth, or let UI/product state mutate
// deterministic engine behaviour.

/* eslint-disable @typescript-eslint/no-explicit-any */
// src/api/session_state_write_service.ts
import { pool } from "../db/pool.js";
import { assertNextSessionEventSequence } from "../domain/session_event_sequence.js";
import {
  badRequest,
  notFound,
  internalError,
  conflict
} from "./http_errors.js";
import {
  type PlannedSession,
  deriveExecutionStatus,
  ensureReturnDecisionContract,
  invalidateSessionStateCache,
  uniqStable
} from "./session_state_read_model.js";
import {
  applyWireEvent,
  deriveTrace,
  normalizeSummary,
  validateWireRuntimeEvent
} from "@kolosseum/engine/runtime/session_summary.js";
import { findSubstitutionRegistryEdge, isKnownExerciseRegistryId } from "./session_substitution_registry.js";
import { convertStrengthValue } from "../../shared/strength-reference/strengthReferenceLifecycle.mjs";
import { applyQueuedActivityChangeIfDue } from "./athlete_activity_change_service.js";

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function ensureRuntimeCarrier(summary: any): any {
  if (!summary || typeof summary !== "object") return { runtime: {} };
  if (!summary.runtime || typeof summary.runtime !== "object" || Array.isArray(summary.runtime)) {
    summary.runtime = {};
  }
  return summary.runtime;
}

function readSummaryTrace(summary: any): any {
  try {
    return deriveTrace(summary as any) as any;
  } catch {
    return {};
  }
}

function runtimeIds(summary: any, key: string): string[] {
  const runtime = ensureRuntimeCarrier(summary);
  const direct = uniqStable(runtime?.[key]);
  if (direct.length > 0) return direct;
  const trace = readSummaryTrace(summary);
  return uniqStable(trace?.[key]);
}

function writeRuntimeIds(summary: any, key: string, ids: string[]): void {
  const runtime = ensureRuntimeCarrier(summary);
  runtime[key] = uniqStable(ids);
}

function writeRuntimeSetAlias(summary: any, key: string, ids: string[]): void {
  const runtime = ensureRuntimeCarrier(summary);
  runtime[key] = uniqStable(ids);
}

function unionStable(a: string[], b: string[]): string[] {
  return uniqStable([...(a ?? []), ...(b ?? [])]);
}

function stampSplitLifecycle(summary: any, decision: "continue" | "skip" | null): any {
  const runtime = ensureRuntimeCarrier(summary);
  runtime.split_entered = true;
  if (decision) {
    runtime.split_return_decision = decision;
    runtime.return_decision = decision;
  }
  return summary;
}

function readPersistedSplitDecision(summary: any): "continue" | "skip" | null {
  const runtime = ensureRuntimeCarrier(summary);
  const raw =
    runtime.split_return_decision ??
    runtime.return_decision ??
    null;

  if (raw === null || typeof raw === "undefined") return null;
  const s = String(raw).trim().toLowerCase();
  if (s.includes("continue")) { return "continue"; }
  if (s.includes("skip")) { return "skip"; }
  return null;
}

function preserveSplitLifecycle(beforeSummary: any, afterSummary: any): any {
  const next = cloneJson(afterSummary);
  const beforeRt = ensureRuntimeCarrier(beforeSummary);
  const nextRt = ensureRuntimeCarrier(next);

  if (beforeRt.split_entered === true) {
    nextRt.split_entered = true;
  }

  const priorDecision = readPersistedSplitDecision(beforeSummary);
  if (priorDecision) {
    nextRt.split_return_decision = priorDecision;
    nextRt.return_decision = priorDecision;
  }

  return next;
}

function normalizeIncomingExerciseId(exerciseId: string, planned: PlannedSession, summary: any): string {
  const raw = String(exerciseId ?? "").trim();
  if (!raw) return raw;

  const trace = readSummaryTrace(summary);
  const knownIds = new Set<string>([
    ...uniqStable(trace?.remaining_ids),
    ...uniqStable(trace?.completed_ids),
    ...uniqStable(trace?.dropped_ids)
  ]);

  const plannedExercises = Array.isArray(planned?.exercises) ? planned.exercises : [];
  for (const ex of plannedExercises) {
    const plannedId = typeof ex?.exercise_id === "string" ? ex.exercise_id : "";
    if (plannedId) knownIds.add(plannedId);
  }

  if (knownIds.has(raw)) return raw;

  if (raw.startsWith("ex_barbell_")) {
    const candidate = raw.substring("ex_barbell_".length);
    if (knownIds.has(candidate)) return candidate;
  }

  if (raw.startsWith("ex_")) {
    const candidate = raw.substring(3);
    if (knownIds.has(candidate)) return candidate;
  }

  return raw;
}

function repairReturnDecisionSummary(beforeSummary: any, afterSummary: any, eventType: string): any {
  const next = cloneJson(afterSummary);
  const runtime = ensureRuntimeCarrier(next);

  const beforeRemaining = runtimeIds(beforeSummary, "remaining_ids");
  const beforeCompleted = runtimeIds(beforeSummary, "completed_ids");
  const beforeDropped = unionStable(
    runtimeIds(beforeSummary, "dropped_ids"),
    runtimeIds(beforeSummary, "skipped_ids")
  );

  if (eventType === "RETURN_CONTINUE") {
    stampSplitLifecycle(next, "continue");
    runtime.split_active = false;
    runtime.remaining_at_split_ids = [];
    runtime.return_decision_required = false;
    runtime.return_decision_options = [];
    writeRuntimeIds(next, "remaining_ids", beforeRemaining);
    writeRuntimeIds(next, "completed_ids", beforeCompleted);
    writeRuntimeIds(next, "dropped_ids", beforeDropped);
    writeRuntimeSetAlias(next, "skipped_ids", beforeDropped);
    return next;
  }

  if (eventType === "RETURN_SKIP") {
    const frozenRemainingAtSplit = runtimeIds(beforeSummary, "remaining_at_split_ids");
    const idsToDrop = frozenRemainingAtSplit.length > 0 ? frozenRemainingAtSplit : beforeRemaining;
    const resumedRemaining = beforeRemaining.filter((id) => !idsToDrop.includes(id));
    const repairedDropped = unionStable(beforeDropped, idsToDrop);

    stampSplitLifecycle(next, "skip");
    runtime.split_active = false;
    runtime.remaining_at_split_ids = [];
    runtime.return_decision_required = false;
    runtime.return_decision_options = [];
    writeRuntimeIds(next, "remaining_ids", resumedRemaining);
    writeRuntimeIds(next, "completed_ids", beforeCompleted);
    writeRuntimeIds(next, "dropped_ids", repairedDropped);
    writeRuntimeSetAlias(next, "skipped_ids", repairedDropped);
    return next;
  }

  return next;
}

function __kolosseumWireSentinel(evt: any) {
  if (process.env.KOLOSSEUM_TEST_FORCE_WIRE_APPLY_THROW !== "1") return;
  const t = typeof evt?.type === "string" ? String(evt.type).toUpperCase() : "";
  if (!t.includes("START")) {
    throw new Error("KOLOSSEUM_TEST_FORCE_WIRE_APPLY_THROW: unhandled wire apply failure sentinel");
  }
}

function mapEngineWireApplyError(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e);

  if (msg.startsWith("PHASE6_RUNTIME_AWAIT_RETURN_DECISION")) {
    throw badRequest("Runtime event rejected (await return decision)", {
      failure_token: "phase6_runtime_await_return_decision",
      cause: msg
    });
  }
  if (msg.startsWith("PHASE6_RUNTIME_UNKNOWN_EVENT")) {
    throw badRequest("Runtime event rejected (unknown event type)", {
      failure_token: "phase6_runtime_unknown_event",
      cause: msg
    });
  }
  if (msg.startsWith("PHASE6_RUNTIME_INVALID_EVENT")) {
    throw badRequest("Runtime event rejected (invalid event shape)", {
      failure_token: "phase6_runtime_invalid_event",
      cause: msg
    });
  }

  throw internalError("Runtime event rejected (unexpected engine error)", { cause: msg });
}

async function allocNextSeq(client: any, session_id: string): Promise<number> {
  await client.query(
    `INSERT INTO session_event_seq(session_id, next_seq)
     VALUES ($1, 0)
     ON CONFLICT (session_id) DO NOTHING`,
    [session_id]
  );

  const r = await client.query(
    `UPDATE session_event_seq
     SET next_seq = next_seq + 1
     WHERE session_id = $1
     RETURNING next_seq`,
    [session_id]
  );

  const rowCount = Number(r?.rowCount ?? 0);
  if (rowCount !== 1) throw internalError("allocNextSeq invariant violated (expected 1 row)", { rowCount });

  const nextSeq = Number(r.rows?.[0]?.next_seq);
  if (!Number.isFinite(nextSeq) || nextSeq < 1) {
    throw internalError("allocNextSeq invariant violated (invalid next_seq)", { next_seq: r.rows?.[0]?.next_seq });
  }

  assertNextSessionEventSequence(nextSeq - 1, nextSeq);

  return nextSeq;
}

async function loadSessionForUpdate(client: any, session_id: string) {
  const r = await client.query(
    `SELECT session_id, block_id, status, planned_session, session_state_summary, beta_subject_user_id
     FROM sessions
     WHERE session_id = $1
     FOR UPDATE`,
    [session_id]
  );
  return (r.rowCount ?? 0) > 0 ? r.rows[0] : null;
}

async function loadBlockActivityId(client: any, block_id: string): Promise<string> {
  const r = await client.query(
    `SELECT phase1_input ->> 'activity_id' AS activity_id
     FROM blocks
     WHERE block_id = $1`,
    [block_id]
  );
  return typeof r.rows[0]?.activity_id === "string" ? r.rows[0].activity_id : "";
}

// A logged extra set/exercise is a personal record when it beats every prior
// logged weight for the same exercise - not an estimated-1RM/rep-max claim,
// just the heaviest single weight this athlete has ever recorded. No prior
// weight to beat means no PR (a first-ever entry has nothing to compare to).
async function computeIsPersonalRecord(
  client: any,
  athleteUserId: string | null,
  exerciseId: string,
  newLoadValue: number,
  newLoadUnit: "kg" | "lb"
): Promise<boolean> {
  if (!athleteUserId) return false;

  const result = await client.query(
    `SELECT re.event->>'load_value' AS load_value, re.event->>'load_unit' AS load_unit
     FROM runtime_events re
     JOIN sessions s ON s.session_id = re.session_id
     WHERE s.beta_subject_user_id = $1
       AND re.event->>'exercise_id' = $2
       AND re.event->>'type' IN ('EXTRA_SET_REPORT', 'EXTRA_EXERCISE_REPORT', 'SET_LOG_REPORT')
       AND re.event->>'load_value' IS NOT NULL
       AND COALESCE((re.event->>'reps')::int, 1) >= 1`,
    [athleteUserId, exerciseId]
  );

  if ((result.rowCount ?? 0) === 0) return false;

  const newLoadKg = convertStrengthValue(newLoadValue, newLoadUnit, "kg");
  const priorMaxKg = Math.max(
    ...result.rows.map((row: any) =>
      convertStrengthValue(Number(row.load_value), row.load_unit === "lb" ? "lb" : "kg", "kg")
    )
  );

  return newLoadKg > priorMaxKg;
}

function rawEventType(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const t = (raw as any).type;
  if (typeof t !== "string" || t.length === 0) return null;
  return t;
}

function isApiCompleteStep(raw: unknown): boolean {
  const t = rawEventType(raw);
  return t === "COMPLETE_STEP";
}

function isReturnDecisionEventType(t: string | null): t is "RETURN_CONTINUE" | "RETURN_SKIP" {
  return t === "RETURN_CONTINUE" || t === "RETURN_SKIP";
}

function isExerciseProgressEventType(t: string | null): t is "COMPLETE_EXERCISE" | "SKIP_EXERCISE" {
  return t === "COMPLETE_EXERCISE" || t === "SKIP_EXERCISE";
}

function isReturnDecisionGateOpen(summary: any): boolean {
  const explicit = summary?.runtime?.return_decision_required;
  if (typeof explicit === "boolean") return explicit;

  try {
    return deriveTrace(summary as any)?.return_decision_required === true;
  } catch {
    return false;
  }
}

function ensureResolvedReturnDecisionReplayRejected(summary: any, raw: unknown): void {
  const t = rawEventType(raw);
  if (!isReturnDecisionEventType(t)) return;
  if (isReturnDecisionGateOpen(summary)) return;

  throw conflict("Runtime event rejected (resolved return decision replay)", {
    failure_token: "phase6_runtime_resolved_return_decision_replay",
    cause: `PHASE6_RUNTIME_RESOLVED_RETURN_DECISION_REPLAY: ${t}`
  });
}

function ensureExerciseReplayRejected(summary: any, raw: unknown): void {
  const t = rawEventType(raw);
  if (!isExerciseProgressEventType(t)) return;

  const exerciseId = typeof (raw as any)?.exercise_id === "string" ? String((raw as any).exercise_id) : "";
  if (!exerciseId) {
    throw badRequest("Missing/invalid event");
  }

  const trace = readSummaryTrace(summary);
  const remainingIds = uniqStable(trace?.remaining_ids);
  const completedIds = uniqStable(trace?.completed_ids);
  const droppedIds = uniqStable(trace?.dropped_ids);

  if (completedIds.includes(exerciseId) || droppedIds.includes(exerciseId)) {
    throw conflict("Runtime event rejected (exercise replay after resolution)", {
      failure_token: "phase6_runtime_resolved_exercise_replay",
      cause: `PHASE6_RUNTIME_RESOLVED_EXERCISE_REPLAY: ${t}:${exerciseId}`
    });
  }

  if (remainingIds.length === 0) {
    throw conflict("Runtime event rejected (terminal exercise replay)", {
      failure_token: "phase6_runtime_terminal_exercise_replay",
      cause: `PHASE6_RUNTIME_TERMINAL_EXERCISE_REPLAY: ${t}:${exerciseId}`
    });
  }
}

function canonicalStableJson(value: unknown): string {
  const sort = (v: any): any => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === "object") {
      const out: Record<string, any> = {};
      for (const key of Object.keys(v).sort()) out[key] = sort(v[key]);
      return out;
    }
    return v;
  };
  return JSON.stringify(sort(value));
}

async function findCachedEventRequest(client: any, session_id: string, clientRequestId: string) {
  const r = await client.query(
    `SELECT seq, event_json
     FROM session_event_requests
     WHERE session_id = $1 AND client_request_id = $2`,
    [session_id, clientRequestId]
  );
  return (r.rowCount ?? 0) > 0 ? r.rows[0] : null;
}

async function recordEventRequest(
  client: any,
  session_id: string,
  clientRequestId: string,
  seq: number,
  raw: unknown
): Promise<void> {
  await client.query(
    `INSERT INTO session_event_requests(session_id, client_request_id, seq, event_json)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (session_id, client_request_id) DO NOTHING`,
    [session_id, clientRequestId, seq, JSON.stringify(raw)]
  );
}

const SKIP_REASON_CODES = Object.freeze([
  "equipment_unavailable",
  "time_constraint",
  "pain_or_discomfort",
  "fatigue",
  "other"
]);

export const skipReasonCodes = SKIP_REASON_CODES;

function ensureSkipReasonValid(event: unknown): void {
  const t = rawEventType(event);
  if (t !== "SKIP_EXERCISE") return;

  const reasonCode = typeof (event as any)?.reason_code === "string" ? (event as any).reason_code : "";
  if (!SKIP_REASON_CODES.includes(reasonCode as any)) {
    throw badRequest("Runtime event rejected (missing/invalid skip reason)", {
      failure_token: "phase6_runtime_skip_reason_invalid",
      cause: `PHASE6_RUNTIME_SKIP_REASON_INVALID: ${reasonCode || "missing"}`
    });
  }
}

const PAIN_REPORT_ALLOWED_KEYS = new Set(["type", "exercise_id", "pain_reported", "pain_area", "client_request_id"]);
// Where it hurt, if the athlete said (optional). A joint carries the pain
// flag forward to every exercise loading it; "other" to this exercise only.
const PAIN_REPORT_AREAS = new Set(["knee", "hip", "lumbar_low", "shoulder", "elbow", "wrist", "ankle", "neck", "other"]);

function ensurePainReportShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  const t = rawEventType(event);
  if (t !== "PAIN_REPORT") return;

  const obj = event as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!PAIN_REPORT_ALLOWED_KEYS.has(key)) {
      throw badRequest("Runtime event rejected (pain report must record only the permitted factual input)", {
        failure_token: "phase6_runtime_pain_report_invalid_shape",
        cause: `PHASE6_RUNTIME_PAIN_REPORT_INVALID_SHAPE: ${key}`
      });
    }
  }

  const exerciseId = typeof obj.exercise_id === "string" ? obj.exercise_id.trim() : "";
  if (!exerciseId) {
    throw badRequest("Runtime event rejected (missing pain report exercise_id)", {
      failure_token: "phase6_runtime_pain_report_invalid_shape",
      cause: "PHASE6_RUNTIME_PAIN_REPORT_INVALID_SHAPE: exercise_id"
    });
  }

  if (obj.pain_reported !== true) {
    throw badRequest("Runtime event rejected (pain report must be a factual true flag)", {
      failure_token: "phase6_runtime_pain_report_invalid_shape",
      cause: "PHASE6_RUNTIME_PAIN_REPORT_INVALID_SHAPE: pain_reported"
    });
  }

  if (obj.pain_area !== undefined && !(typeof obj.pain_area === "string" && PAIN_REPORT_AREAS.has(obj.pain_area))) {
    throw badRequest("Runtime event rejected (unknown pain area)", {
      failure_token: "phase6_runtime_pain_report_invalid_shape",
      cause: "PHASE6_RUNTIME_PAIN_REPORT_INVALID_SHAPE: pain_area"
    });
  }

  const trace = readSummaryTrace(summary);
  const knownIds = new Set<string>([
    ...uniqStable(trace?.remaining_ids),
    ...uniqStable(trace?.completed_ids),
    ...uniqStable(trace?.dropped_ids)
  ]);
  for (const ex of Array.isArray(planned?.exercises) ? planned.exercises : []) {
    const id = typeof (ex as any)?.exercise_id === "string" ? (ex as any).exercise_id : "";
    if (id) knownIds.add(id);
  }

  if (!knownIds.has(exerciseId)) {
    throw badRequest("Runtime event rejected (pain report exercise_id not part of this session)", {
      failure_token: "phase6_runtime_pain_report_unknown_exercise",
      cause: `PHASE6_RUNTIME_PAIN_REPORT_UNKNOWN_EXERCISE: ${exerciseId}`
    });
  }
}

const RPE_REPORT_ALLOWED_KEYS = new Set(["type", "exercise_id", "rpe_value", "client_request_id"]);

function ensureRpeReportShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  const t = rawEventType(event);
  if (t !== "RPE_REPORT") return;

  const obj = event as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!RPE_REPORT_ALLOWED_KEYS.has(key)) {
      throw badRequest("Runtime event rejected (RPE report must record only the permitted factual input)", {
        failure_token: "phase6_runtime_rpe_report_invalid_shape",
        cause: `PHASE6_RUNTIME_RPE_REPORT_INVALID_SHAPE: ${key}`
      });
    }
  }

  const exerciseId = typeof obj.exercise_id === "string" ? obj.exercise_id.trim() : "";
  if (!exerciseId) {
    throw badRequest("Runtime event rejected (missing RPE report exercise_id)", {
      failure_token: "phase6_runtime_rpe_report_invalid_shape",
      cause: "PHASE6_RUNTIME_RPE_REPORT_INVALID_SHAPE: exercise_id"
    });
  }

  const rpeValue = obj.rpe_value;
  if (!Number.isInteger(rpeValue) || (rpeValue as number) < 1 || (rpeValue as number) > 10) {
    throw badRequest("Runtime event rejected (RPE report must be a whole number between 1 and 10)", {
      failure_token: "phase6_runtime_rpe_report_invalid_shape",
      cause: "PHASE6_RUNTIME_RPE_REPORT_INVALID_SHAPE: rpe_value"
    });
  }

  const trace = readSummaryTrace(summary);
  const knownIds = new Set<string>([
    ...uniqStable(trace?.remaining_ids),
    ...uniqStable(trace?.completed_ids),
    ...uniqStable(trace?.dropped_ids)
  ]);
  for (const ex of Array.isArray(planned?.exercises) ? planned.exercises : []) {
    const id = typeof (ex as any)?.exercise_id === "string" ? (ex as any).exercise_id : "";
    if (id) knownIds.add(id);
  }

  if (!knownIds.has(exerciseId)) {
    throw badRequest("Runtime event rejected (RPE report exercise_id not part of this session)", {
      failure_token: "phase6_runtime_rpe_report_unknown_exercise",
      cause: `PHASE6_RUNTIME_RPE_REPORT_UNKNOWN_EXERCISE: ${exerciseId}`
    });
  }
}

const BORG_REPORT_ALLOWED_KEYS = new Set(["type", "exercise_id", "borg_value", "client_request_id"]);

function ensureBorgReportShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  const t = rawEventType(event);
  if (t !== "BORG_REPORT") return;

  const obj = event as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!BORG_REPORT_ALLOWED_KEYS.has(key)) {
      throw badRequest("Runtime event rejected (Borg report must record only the permitted factual input)", {
        failure_token: "phase6_runtime_borg_report_invalid_shape",
        cause: `PHASE6_RUNTIME_BORG_REPORT_INVALID_SHAPE: ${key}`
      });
    }
  }

  const exerciseId = typeof obj.exercise_id === "string" ? obj.exercise_id.trim() : "";
  if (!exerciseId) {
    throw badRequest("Runtime event rejected (missing Borg report exercise_id)", {
      failure_token: "phase6_runtime_borg_report_invalid_shape",
      cause: "PHASE6_RUNTIME_BORG_REPORT_INVALID_SHAPE: exercise_id"
    });
  }

  const borgValue = obj.borg_value;
  if (!Number.isInteger(borgValue) || (borgValue as number) < 6 || (borgValue as number) > 20) {
    throw badRequest("Runtime event rejected (Borg report must be a whole number between 6 and 20)", {
      failure_token: "phase6_runtime_borg_report_invalid_shape",
      cause: "PHASE6_RUNTIME_BORG_REPORT_INVALID_SHAPE: borg_value"
    });
  }

  const trace = readSummaryTrace(summary);
  const knownIds = new Set<string>([
    ...uniqStable(trace?.remaining_ids),
    ...uniqStable(trace?.completed_ids),
    ...uniqStable(trace?.dropped_ids)
  ]);
  for (const ex of Array.isArray(planned?.exercises) ? planned.exercises : []) {
    const id = typeof (ex as any)?.exercise_id === "string" ? (ex as any).exercise_id : "";
    if (id) knownIds.add(id);
  }

  if (!knownIds.has(exerciseId)) {
    throw badRequest("Runtime event rejected (Borg report exercise_id not part of this session)", {
      failure_token: "phase6_runtime_borg_report_unknown_exercise",
      cause: `PHASE6_RUNTIME_BORG_REPORT_UNKNOWN_EXERCISE: ${exerciseId}`
    });
  }
}

const CR10_REPORT_ALLOWED_KEYS = new Set(["type", "exercise_id", "cr10_value", "client_request_id"]);

function ensureCr10ReportShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  const t = rawEventType(event);
  if (t !== "CR10_REPORT") return;

  const obj = event as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!CR10_REPORT_ALLOWED_KEYS.has(key)) {
      throw badRequest("Runtime event rejected (CR10 report must record only the permitted factual input)", {
        failure_token: "phase6_runtime_cr10_report_invalid_shape",
        cause: `PHASE6_RUNTIME_CR10_REPORT_INVALID_SHAPE: ${key}`
      });
    }
  }

  const exerciseId = typeof obj.exercise_id === "string" ? obj.exercise_id.trim() : "";
  if (!exerciseId) {
    throw badRequest("Runtime event rejected (missing CR10 report exercise_id)", {
      failure_token: "phase6_runtime_cr10_report_invalid_shape",
      cause: "PHASE6_RUNTIME_CR10_REPORT_INVALID_SHAPE: exercise_id"
    });
  }

  const cr10Value = obj.cr10_value;
  if (
    typeof cr10Value !== "number" ||
    !Number.isFinite(cr10Value) ||
    cr10Value < 0 ||
    cr10Value > 10 ||
    !Number.isInteger(cr10Value * 2)
  ) {
    throw badRequest("Runtime event rejected (CR10 report must be between 0 and 10 in half-point steps)", {
      failure_token: "phase6_runtime_cr10_report_invalid_shape",
      cause: "PHASE6_RUNTIME_CR10_REPORT_INVALID_SHAPE: cr10_value"
    });
  }

  const trace = readSummaryTrace(summary);
  const knownIds = new Set<string>([
    ...uniqStable(trace?.remaining_ids),
    ...uniqStable(trace?.completed_ids),
    ...uniqStable(trace?.dropped_ids)
  ]);
  for (const ex of Array.isArray(planned?.exercises) ? planned.exercises : []) {
    const id = typeof (ex as any)?.exercise_id === "string" ? (ex as any).exercise_id : "";
    if (id) knownIds.add(id);
  }

  if (!knownIds.has(exerciseId)) {
    throw badRequest("Runtime event rejected (CR10 report exercise_id not part of this session)", {
      failure_token: "phase6_runtime_cr10_report_unknown_exercise",
      cause: `PHASE6_RUNTIME_CR10_REPORT_UNKNOWN_EXERCISE: ${exerciseId}`
    });
  }
}

const EXTRA_SET_LOAD_UNITS = new Set(["kg", "lb"]);

// SET_LOG_REPORT: what the athlete actually did on one prescribed set - the
// reps achieved (0 records a failed set) and, for loaded work, the load (a
// negative load is band/machine assistance, as for extra sets). Logging the
// same set again replaces the earlier entry, so a mistyped set can be fixed.
// A swapped exercise (the athlete hasn't the kit for the planned one) is
// logged as what was actually done: exercise_id is the substitute, and
// substitute_for/substitution_edge_id name the planned exercise and the
// registry swap - so the substitute's weights never count as the planned lift's.
const SET_LOG_REPORT_ALLOWED_KEYS = new Set(["type", "exercise_id", "set_index", "reps", "load_value", "load_unit", "velocity_mps", "missed_part", "substitute_for", "substitution_edge_id", "client_request_id"]);
// A missed clean & jerk: was it the clean or the jerk.
const CLEAN_AND_JERK = /^clean_and_jerk(__r[0-9]+)?$/u;
const SET_LOG_MAX_SET_INDEX = 30;
const SET_LOG_MAX_REPS = 100;

function ensureSetLogReportShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  const t = rawEventType(event);
  if (t !== "SET_LOG_REPORT") return;

  const obj = event as Record<string, unknown>;
  const invalid = (field: string, message: string): never => {
    throw badRequest(`Runtime event rejected (${message})`, {
      failure_token: "phase6_runtime_set_log_report_invalid_shape",
      cause: `PHASE6_RUNTIME_SET_LOG_REPORT_INVALID_SHAPE: ${field}`
    });
  };
  for (const key of Object.keys(obj)) {
    if (!SET_LOG_REPORT_ALLOWED_KEYS.has(key)) invalid(key, "set log must record only the permitted factual input");
  }

  const exerciseId = typeof obj.exercise_id === "string" ? obj.exercise_id.trim() : "";
  if (!exerciseId) invalid("exercise_id", "missing set log exercise_id");

  const setIndex = obj.set_index;
  if (!Number.isInteger(setIndex) || (setIndex as number) < 1 || (setIndex as number) > SET_LOG_MAX_SET_INDEX) {
    invalid("set_index", `set log set_index must be a whole number from 1 to ${SET_LOG_MAX_SET_INDEX}`);
  }
  const reps = obj.reps;
  if (!Number.isInteger(reps) || (reps as number) < 0 || (reps as number) > SET_LOG_MAX_REPS) {
    invalid("reps", `set log reps must be a whole number from 0 to ${SET_LOG_MAX_REPS}`);
  }

  const hasLoadValue = obj.load_value !== undefined;
  const hasLoadUnit = obj.load_unit !== undefined;
  if (hasLoadValue !== hasLoadUnit) invalid("load", "set log load_value and load_unit must both be present or both absent");
  if (hasLoadValue) {
    const loadValue = obj.load_value;
    if (typeof loadValue !== "number" || !Number.isFinite(loadValue) || loadValue === 0 || Math.abs(loadValue) > 1000) {
      invalid("load_value", "set log load_value must be a non-zero number no larger than 1000");
    }
    if (typeof obj.load_unit !== "string" || !EXTRA_SET_LOAD_UNITS.has(obj.load_unit)) invalid("load_unit", "set log load_unit must be kg or lb");
  }
  if (obj.missed_part !== undefined) {
    if (obj.missed_part !== "clean" && obj.missed_part !== "jerk") invalid("missed_part", "set log missed_part must be clean or jerk");
    if (!CLEAN_AND_JERK.test(String(obj.exercise_id ?? ""))) invalid("missed_part", "set log missed_part is only for the clean and jerk");
  }
  // Bar speed: the set's mean velocity from a VBT device, in m/s.
  if (obj.velocity_mps !== undefined) {
    const velocity = obj.velocity_mps;
    if (typeof velocity !== "number" || !Number.isFinite(velocity) || velocity < 0.05 || velocity > 3) invalid("velocity_mps", "set log velocity_mps must be a number from 0.05 to 3");
  }

  const substituteFor = typeof obj.substitute_for === "string" ? obj.substitute_for.trim() : "";
  const edgeId = typeof obj.substitution_edge_id === "string" ? obj.substitution_edge_id.trim() : "";
  if ((obj.substitute_for !== undefined || obj.substitution_edge_id !== undefined) && (!substituteFor || !edgeId)) {
    invalid("substitute_for", "set log substitute_for and substitution_edge_id must both be present");
  }

  // Only a prescribed exercise of this session that has not been skipped
  // (or a swap for one).
  const plannedIds = new Set<string>();
  for (const ex of Array.isArray(planned?.exercises) ? planned.exercises : []) {
    const id = typeof (ex as any)?.exercise_id === "string" ? (ex as any).exercise_id : "";
    if (id) plannedIds.add(id);
  }
  const trace = readSummaryTrace(summary);
  const dropped = new Set<string>(uniqStable(trace?.dropped_ids));
  const slot = substituteFor || exerciseId;
  // A substitute already in this session would mix its own sets with the swap's.
  if (!plannedIds.has(slot) || dropped.has(slot) || (substituteFor && plannedIds.has(exerciseId))) {
    throw badRequest("Runtime event rejected (set log exercise_id is not a prescribed, unskipped exercise in this session)", {
      failure_token: "phase6_runtime_set_log_report_unknown_exercise",
      cause: `PHASE6_RUNTIME_SET_LOG_REPORT_UNKNOWN_EXERCISE: ${exerciseId}`
    });
  }
}

const EXTRA_SET_REPORT_ALLOWED_KEYS = new Set(["type", "exercise_id", "reps", "load_value", "load_unit", "client_request_id"]);

function ensureExtraSetReportShapeValid(event: unknown, summary: any): void {
  const t = rawEventType(event);
  if (t !== "EXTRA_SET_REPORT") return;

  const obj = event as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!EXTRA_SET_REPORT_ALLOWED_KEYS.has(key)) {
      throw badRequest("Runtime event rejected (extra set report must record only the permitted factual input)", {
        failure_token: "phase6_runtime_extra_set_report_invalid_shape",
        cause: `PHASE6_RUNTIME_EXTRA_SET_REPORT_INVALID_SHAPE: ${key}`
      });
    }
  }

  const exerciseId = typeof obj.exercise_id === "string" ? obj.exercise_id.trim() : "";
  if (!exerciseId) {
    throw badRequest("Runtime event rejected (missing extra set report exercise_id)", {
      failure_token: "phase6_runtime_extra_set_report_invalid_shape",
      cause: "PHASE6_RUNTIME_EXTRA_SET_REPORT_INVALID_SHAPE: exercise_id"
    });
  }

  const reps = obj.reps;
  if (!Number.isInteger(reps) || (reps as number) < 1 || (reps as number) > SET_LOG_MAX_REPS) {
    throw badRequest(`Runtime event rejected (extra set report reps must be a whole number from 1 to ${SET_LOG_MAX_REPS})`, {
      failure_token: "phase6_runtime_extra_set_report_invalid_shape",
      cause: "PHASE6_RUNTIME_EXTRA_SET_REPORT_INVALID_SHAPE: reps"
    });
  }

  const hasLoadValue = obj.load_value !== undefined;
  const hasLoadUnit = obj.load_unit !== undefined;
  if (hasLoadValue !== hasLoadUnit) {
    throw badRequest("Runtime event rejected (extra set report load_value and load_unit must both be present or both absent)", {
      failure_token: "phase6_runtime_extra_set_report_invalid_shape",
      cause: "PHASE6_RUNTIME_EXTRA_SET_REPORT_INVALID_SHAPE: load"
    });
  }

  if (hasLoadValue) {
    const loadValue = obj.load_value;
    // The same limits as a prescribed set: 1e300 kg or a billion reps would
    // otherwise reach history, estimated maxes and the coach's Analysis.
    if (typeof loadValue !== "number" || !Number.isFinite(loadValue) || loadValue === 0 || Math.abs(loadValue) > 1000) {
      throw badRequest("Runtime event rejected (extra set report load_value must be a non-zero number no larger than 1000)", {
        failure_token: "phase6_runtime_extra_set_report_invalid_shape",
        cause: "PHASE6_RUNTIME_EXTRA_SET_REPORT_INVALID_SHAPE: load_value"
      });
    }

    const loadUnit = obj.load_unit;
    if (typeof loadUnit !== "string" || !EXTRA_SET_LOAD_UNITS.has(loadUnit)) {
      throw badRequest("Runtime event rejected (extra set report load_unit must be kg or lb)", {
        failure_token: "phase6_runtime_extra_set_report_invalid_shape",
        cause: "PHASE6_RUNTIME_EXTRA_SET_REPORT_INVALID_SHAPE: load_unit"
      });
    }
  }

  const trace = readSummaryTrace(summary);
  const resolvedIds = new Set<string>([
    ...uniqStable(trace?.completed_ids),
    ...uniqStable(trace?.dropped_ids)
  ]);

  if (!resolvedIds.has(exerciseId)) {
    throw badRequest("Runtime event rejected (extra set report exercise_id is not an already-resolved exercise in this session)", {
      failure_token: "phase6_runtime_extra_set_report_unknown_exercise",
      cause: `PHASE6_RUNTIME_EXTRA_SET_REPORT_UNKNOWN_EXERCISE: ${exerciseId}`
    });
  }
}

const EXTRA_EXERCISE_REPORT_ALLOWED_KEYS = new Set(["type", "exercise_id", "reps", "load_value", "load_unit", "client_request_id"]);

function ensureExtraExerciseReportShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  const t = rawEventType(event);
  if (t !== "EXTRA_EXERCISE_REPORT") return;

  const obj = event as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!EXTRA_EXERCISE_REPORT_ALLOWED_KEYS.has(key)) {
      throw badRequest("Runtime event rejected (extra exercise report must record only the permitted factual input)", {
        failure_token: "phase6_runtime_extra_exercise_report_invalid_shape",
        cause: `PHASE6_RUNTIME_EXTRA_EXERCISE_REPORT_INVALID_SHAPE: ${key}`
      });
    }
  }

  const exerciseId = typeof obj.exercise_id === "string" ? obj.exercise_id.trim() : "";
  if (!exerciseId) {
    throw badRequest("Runtime event rejected (missing extra exercise report exercise_id)", {
      failure_token: "phase6_runtime_extra_exercise_report_invalid_shape",
      cause: "PHASE6_RUNTIME_EXTRA_EXERCISE_REPORT_INVALID_SHAPE: exercise_id"
    });
  }

  const reps = obj.reps;
  if (!Number.isInteger(reps) || (reps as number) < 1 || (reps as number) > SET_LOG_MAX_REPS) {
    throw badRequest(`Runtime event rejected (extra exercise report reps must be a whole number from 1 to ${SET_LOG_MAX_REPS})`, {
      failure_token: "phase6_runtime_extra_exercise_report_invalid_shape",
      cause: "PHASE6_RUNTIME_EXTRA_EXERCISE_REPORT_INVALID_SHAPE: reps"
    });
  }

  const hasLoadValue = obj.load_value !== undefined;
  const hasLoadUnit = obj.load_unit !== undefined;
  if (hasLoadValue !== hasLoadUnit) {
    throw badRequest("Runtime event rejected (extra exercise report load_value and load_unit must both be present or both absent)", {
      failure_token: "phase6_runtime_extra_exercise_report_invalid_shape",
      cause: "PHASE6_RUNTIME_EXTRA_EXERCISE_REPORT_INVALID_SHAPE: load"
    });
  }

  if (hasLoadValue) {
    const loadValue = obj.load_value;
    // The same limits as a prescribed set: 1e300 kg or a billion reps would
    // otherwise reach history, estimated maxes and the coach's Analysis.
    if (typeof loadValue !== "number" || !Number.isFinite(loadValue) || loadValue === 0 || Math.abs(loadValue) > 1000) {
      throw badRequest("Runtime event rejected (extra exercise report load_value must be a non-zero number no larger than 1000)", {
        failure_token: "phase6_runtime_extra_exercise_report_invalid_shape",
        cause: "PHASE6_RUNTIME_EXTRA_EXERCISE_REPORT_INVALID_SHAPE: load_value"
      });
    }

    const loadUnit = obj.load_unit;
    if (typeof loadUnit !== "string" || !EXTRA_SET_LOAD_UNITS.has(loadUnit)) {
      throw badRequest("Runtime event rejected (extra exercise report load_unit must be kg or lb)", {
        failure_token: "phase6_runtime_extra_exercise_report_invalid_shape",
        cause: "PHASE6_RUNTIME_EXTRA_EXERCISE_REPORT_INVALID_SHAPE: load_unit"
      });
    }
  }

  const trace = readSummaryTrace(summary);
  const prescribedIds = new Set<string>([
    ...uniqStable(trace?.remaining_ids),
    ...uniqStable(trace?.completed_ids),
    ...uniqStable(trace?.dropped_ids)
  ]);
  for (const ex of Array.isArray(planned?.exercises) ? planned.exercises : []) {
    const id = typeof (ex as any)?.exercise_id === "string" ? (ex as any).exercise_id : "";
    if (id) prescribedIds.add(id);
  }

  if (prescribedIds.has(exerciseId)) {
    throw badRequest("Runtime event rejected (extra exercise report exercise_id is already part of this session's prescribed plan)", {
      failure_token: "phase6_runtime_extra_exercise_report_already_prescribed",
      cause: `PHASE6_RUNTIME_EXTRA_EXERCISE_REPORT_ALREADY_PRESCRIBED: ${exerciseId}`
    });
  }

  if (!isKnownExerciseRegistryId(exerciseId)) {
    throw badRequest("Runtime event rejected (extra exercise report exercise_id is not a recognized exercise)", {
      failure_token: "phase6_runtime_extra_exercise_report_unknown_exercise",
      cause: `PHASE6_RUNTIME_EXTRA_EXERCISE_REPORT_UNKNOWN_EXERCISE: ${exerciseId}`
    });
  }
}

// DEV NOTE: complex/AMRAP/EMOM/for-time work items execute and complete as
// one group, not one exercise at a time. These helpers resolve a reported
// group_id back to its member exercise_ids (and the group's own declared
// group_type) from the frozen planned session - the only source of truth
// for which work items belong to which group, since runtime state itself
// only ever tracks flat exercise_id lists.
function groupMembersFromPlanned(planned: PlannedSession, groupId: string): { exerciseIds: string[]; groupType: string | null } {
  const exerciseIds: string[] = [];
  let groupType: string | null = null;
  for (const ex of Array.isArray(planned?.exercises) ? planned.exercises : []) {
    const record = ex as Record<string, unknown>;
    if (typeof record?.exercise_id === "string" && record.group_id === groupId) {
      exerciseIds.push(record.exercise_id);
      if (typeof record.group_type === "string") groupType = record.group_type;
    }
  }
  return { exerciseIds, groupType };
}

function ensureGroupResultReportShapeValid(
  event: unknown,
  planned: PlannedSession,
  summary: any,
  eventType: string,
  allowedKeys: Set<string>,
  expectedGroupType: string
): void {
  const t = rawEventType(event);
  if (t !== eventType) return;

  const obj = event as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      throw badRequest(`Runtime event rejected (${eventType} must record only the permitted factual input)`, {
        failure_token: "phase6_runtime_group_result_report_invalid_shape",
        cause: `PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: ${key}`
      });
    }
  }

  const groupId = typeof obj.group_id === "string" ? obj.group_id.trim() : "";
  if (!groupId) {
    throw badRequest(`Runtime event rejected (missing ${eventType} group_id)`, {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: group_id"
    });
  }

  const { exerciseIds, groupType } = groupMembersFromPlanned(planned, groupId);
  if (exerciseIds.length === 0 || groupType !== expectedGroupType) {
    throw badRequest(`Runtime event rejected (${eventType} group_id does not match a ${expectedGroupType} group in this session)`, {
      failure_token: "phase6_runtime_group_result_report_unknown_group",
      cause: `PHASE6_RUNTIME_GROUP_RESULT_REPORT_UNKNOWN_GROUP: ${groupId}`
    });
  }

  const trace = readSummaryTrace(summary);
  const remainingIds = uniqStable(trace?.remaining_ids);
  const stillRemaining = exerciseIds.some((id) => remainingIds.includes(id));
  if (!stillRemaining) {
    throw conflict(`Runtime event rejected (${eventType} group already resolved)`, {
      failure_token: "phase6_runtime_resolved_group_replay",
      cause: `PHASE6_RUNTIME_RESOLVED_GROUP_REPLAY: ${groupId}`
    });
  }
}

const COMPLETE_GROUP_ALLOWED_KEYS = new Set(["type", "group_id", "client_request_id"]);

function ensureCompleteGroupShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  ensureGroupResultReportShapeValid(event, planned, summary, "COMPLETE_GROUP", COMPLETE_GROUP_ALLOWED_KEYS, "complex");
}

// CrossFit scoring keeps Rx and scaled results apart: a timed-group result may
// say it was scaled (absent means as prescribed, Rx).
function ensureScaledFlagValid(obj: Record<string, unknown>): void {
  if (obj.scaled !== undefined && typeof obj.scaled !== "boolean") {
    throw badRequest("Runtime event rejected (result scaled must be a boolean)", {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: scaled"
    });
  }
}

const AMRAP_RESULT_REPORT_ALLOWED_KEYS = new Set(["type", "group_id", "rounds_completed", "extra_reps", "scaled", "client_request_id"]);

function ensureAmrapResultReportShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  ensureGroupResultReportShapeValid(event, planned, summary, "AMRAP_RESULT_REPORT", AMRAP_RESULT_REPORT_ALLOWED_KEYS, "amrap");
  const t = rawEventType(event);
  if (t !== "AMRAP_RESULT_REPORT") return;

  const obj = event as Record<string, unknown>;
  ensureScaledFlagValid(obj);
  const roundsCompleted = obj.rounds_completed;
  if (!Number.isInteger(roundsCompleted) || (roundsCompleted as number) < 0) {
    throw badRequest("Runtime event rejected (AMRAP result rounds_completed must be a non-negative whole number)", {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: rounds_completed"
    });
  }
  const extraReps = obj.extra_reps;
  if (!Number.isInteger(extraReps) || (extraReps as number) < 0) {
    throw badRequest("Runtime event rejected (AMRAP result extra_reps must be a non-negative whole number)", {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: extra_reps"
    });
  }
}

const EMOM_RESULT_REPORT_ALLOWED_KEYS = new Set(["type", "group_id", "rounds_completed", "rounds_missed", "scaled", "client_request_id"]);

function ensureEmomResultReportShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  ensureGroupResultReportShapeValid(event, planned, summary, "EMOM_RESULT_REPORT", EMOM_RESULT_REPORT_ALLOWED_KEYS, "emom");
  const t = rawEventType(event);
  if (t !== "EMOM_RESULT_REPORT") return;

  const obj = event as Record<string, unknown>;
  ensureScaledFlagValid(obj);
  const roundsCompleted = obj.rounds_completed;
  if (!Number.isInteger(roundsCompleted) || (roundsCompleted as number) < 0) {
    throw badRequest("Runtime event rejected (EMOM result rounds_completed must be a non-negative whole number)", {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: rounds_completed"
    });
  }
  const roundsMissed = obj.rounds_missed;
  if (!Number.isInteger(roundsMissed) || (roundsMissed as number) < 0) {
    throw badRequest("Runtime event rejected (EMOM result rounds_missed must be a non-negative whole number)", {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: rounds_missed"
    });
  }
}

const FOR_TIME_RESULT_REPORT_ALLOWED_KEYS = new Set(["type", "group_id", "elapsed_seconds", "hit_time_cap", "scaled", "client_request_id"]);

function ensureForTimeResultReportShapeValid(event: unknown, planned: PlannedSession, summary: any): void {
  ensureGroupResultReportShapeValid(event, planned, summary, "FOR_TIME_RESULT_REPORT", FOR_TIME_RESULT_REPORT_ALLOWED_KEYS, "for_time");
  const t = rawEventType(event);
  if (t !== "FOR_TIME_RESULT_REPORT") return;

  const obj = event as Record<string, unknown>;
  ensureScaledFlagValid(obj);
  const elapsedSeconds = obj.elapsed_seconds;
  if (!Number.isInteger(elapsedSeconds) || (elapsedSeconds as number) <= 0) {
    throw badRequest("Runtime event rejected (for-time result elapsed_seconds must be a positive whole number)", {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: elapsed_seconds"
    });
  }
  const hitTimeCap = obj.hit_time_cap;
  if (typeof hitTimeCap !== "boolean") {
    throw badRequest("Runtime event rejected (for-time result hit_time_cap must be a boolean)", {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: hit_time_cap"
    });
  }

  const groupId = String(obj.group_id ?? "");
  const { exerciseIds } = groupMembersFromPlanned(planned, groupId);
  const capSeconds = exerciseIds.length > 0 ? Number((planned?.exercises ?? []).find((ex: any) => ex?.group_id === groupId)?.group_time_cap_seconds ?? 0) : 0;
  if (hitTimeCap === true && capSeconds > 0 && elapsedSeconds !== capSeconds) {
    throw badRequest("Runtime event rejected (for-time result elapsed_seconds must equal the group's time cap when hit_time_cap is true)", {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: elapsed_seconds_vs_time_cap"
    });
  }
  if (hitTimeCap === false && capSeconds > 0 && (elapsedSeconds as number) >= capSeconds) {
    throw badRequest("Runtime event rejected (for-time result elapsed_seconds must be less than the group's time cap when hit_time_cap is false)", {
      failure_token: "phase6_runtime_group_result_report_invalid_shape",
      cause: "PHASE6_RUNTIME_GROUP_RESULT_REPORT_INVALID_SHAPE: elapsed_seconds_vs_time_cap"
    });
  }
}

const GROUP_COMPLETION_EVENT_TYPES = new Set(["COMPLETE_GROUP", "AMRAP_RESULT_REPORT", "EMOM_RESULT_REPORT", "FOR_TIME_RESULT_REPORT"]);

function isGroupCompletionEventType(t: string | null): boolean {
  return typeof t === "string" && GROUP_COMPLETION_EVENT_TYPES.has(t);
}

async function ensureSubstitutionTagValid(event: unknown, client: any, block_id: string): Promise<void> {
  const t = rawEventType(event);
  if (t === "SET_LOG_REPORT") {
    // A swap's set: the planned exercise -> the substitute must be a
    // declared registry swap (the shape check made sure both are present).
    const log = event as Record<string, unknown>;
    if (typeof log.substitute_for !== "string") return;
    const activityId = await loadBlockActivityId(client, block_id);
    const from = String(log.substitute_for).trim();
    const to = String(log.exercise_id ?? "").trim();
    if (!findSubstitutionRegistryEdge(String(log.substitution_edge_id ?? "").trim(), from, to, activityId)) {
      throw conflict("Runtime event rejected (substitution not declared by the substitution registry)", {
        failure_token: "phase6_runtime_substitution_tag_unlawful",
        cause: `PHASE6_RUNTIME_SUBSTITUTION_TAG_UNLAWFUL: ${from}->${to}`
      });
    }
    return;
  }
  if (!isExerciseProgressEventType(t)) return;

  const obj = event as Record<string, unknown>;
  const substitutedExerciseId =
    typeof obj.substituted_exercise_id === "string" ? obj.substituted_exercise_id.trim() : "";
  const substitutionEdgeId =
    typeof obj.substitution_edge_id === "string" ? obj.substitution_edge_id.trim() : "";

  if (!substitutedExerciseId && !substitutionEdgeId) return;

  if (!substitutedExerciseId || !substitutionEdgeId) {
    throw badRequest("Runtime event rejected (incomplete substitution annotation)", {
      failure_token: "phase6_runtime_substitution_tag_invalid",
      cause: "PHASE6_RUNTIME_SUBSTITUTION_TAG_INVALID: substituted_exercise_id/substitution_edge_id must both be present"
    });
  }

  const sourceExerciseId = typeof obj.exercise_id === "string" ? obj.exercise_id : "";
  const activityId = await loadBlockActivityId(client, block_id);
  const edge = findSubstitutionRegistryEdge(substitutionEdgeId, sourceExerciseId, substitutedExerciseId, activityId);
  if (!edge) {
    throw conflict("Runtime event rejected (substitution not declared by the substitution registry)", {
      failure_token: "phase6_runtime_substitution_tag_unlawful",
      cause: `PHASE6_RUNTIME_SUBSTITUTION_TAG_UNLAWFUL: ${sourceExerciseId}->${substitutedExerciseId}`
    });
  }
}

function ensureTerminalSessionEventRejected(summary: any, raw: unknown): void {
  const t = rawEventType(raw);
  // EXTRA_SET_REPORT/EXTRA_EXERCISE_REPORT are deliberately exempt: an
  // athlete may log extra work (against an already-resolved prescribed
  // exercise, or a brand-new one entirely) even after the whole session is
  // terminal - see ensureExtraSetReportShapeValid/
  // ensureExtraExerciseReportShapeValid, which independently scope which
  // exercise_ids are eligible for each.
  if (isExerciseProgressEventType(t) || isReturnDecisionEventType(t) || t === "EXTRA_SET_REPORT" || t === "EXTRA_EXERCISE_REPORT") return;

  const trace = readSummaryTrace(summary);
  const started = trace?.started === true;
  const remainingIds = uniqStable(trace?.remaining_ids);

  if (started && remainingIds.length === 0) {
    throw conflict("Runtime event rejected (session already terminal)", {
      failure_token: "phase6_runtime_terminal_session_event_rejected",
      cause: `PHASE6_RUNTIME_TERMINAL_SESSION_EVENT_REJECTED: ${t ?? "unknown"}`
    });
  }
}

export function extractRawEventFromBody(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;

  const directType = (body as any).type;
  if (typeof directType === "string" && directType.length > 0) {
    return body;
  }

  const nested = (body as any).event;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const nestedType = (nested as any).type;
    if (typeof nestedType === "string" && nestedType.length > 0) {
      return nested;
    }
  }

  return null;
}

export function extractClientRequestIdFromBody(body: unknown): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const id = (body as any).client_request_id;
  return typeof id === "string" && id.trim().length > 0 ? id.trim() : null;
}

export async function startSessionMutation(session_id: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const s = await loadSessionForUpdate(client, session_id);
    if (!s) throw notFound("Session not found");

    const planned = s.planned_session as PlannedSession;
    const { summary: normalized, needsUpgrade } = normalizeSummary(planned as any, s.session_state_summary);

    const upgraded0 = ensureReturnDecisionContract(normalized, deriveTrace);
    const shouldPersist0 = needsUpgrade || upgraded0.changed;

    if (upgraded0.summary.started === true) {
      await client.query(
        `UPDATE sessions
         SET status = 'in_progress',
             session_state_summary = $2::jsonb,
             updated_at = now()
         WHERE session_id = $1`,
        [session_id, JSON.stringify(shouldPersist0 ? upgraded0.summary : (s.session_state_summary ?? upgraded0.summary))]
      );

      await client.query("COMMIT");
      invalidateSessionStateCache(session_id);
      return { ok: true, session_id, started: true };
    }

    const seq = await allocNextSeq(client, session_id);
    const ev = { type: "START_SESSION" };

    await client.query(
      `INSERT INTO runtime_events(session_id, seq, event)
       VALUES ($1, $2, $3::jsonb)`,
      [session_id, seq, JSON.stringify(ev)]
    );

    let nextSummary: any;
    try {
      __kolosseumWireSentinel(ev as any);
      nextSummary = applyWireEvent(upgraded0.summary as any, ev as any, planned as any) as any;
    } catch (e: unknown) {
      mapEngineWireApplyError(e);
    }

    nextSummary.last_seq = seq;
    nextSummary = preserveSplitLifecycle(upgraded0.summary, nextSummary);
    const upgraded1 = ensureReturnDecisionContract(nextSummary, deriveTrace);

    await client.query(
      `UPDATE sessions
       SET status = 'in_progress',
           session_state_summary = $2::jsonb,
           updated_at = now()
       WHERE session_id = $1`,
      [session_id, JSON.stringify(upgraded1.summary)]
    );

    await client.query("COMMIT");
    invalidateSessionStateCache(session_id);

    return { ok: true, session_id, started: true, seq };
  } catch (err: unknown) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export async function appendRuntimeEventMutation(
  session_id: string,
  raw: unknown,
  clientRequestId?: string | null
): Promise<{ ok: boolean; session_id: string; seq: number; replayed?: boolean; is_pr?: boolean }> {
  if (!raw) throw badRequest("Missing/invalid event");

  if (rawEventType(raw) === "START_SESSION") {
    throw badRequest("START_SESSION must be created via /start");
  }

  const requestId =
    typeof clientRequestId === "string" && clientRequestId.trim().length > 0
      ? clientRequestId.trim()
      : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const s = await loadSessionForUpdate(client, session_id);
    if (!s) throw notFound("Session not found");

    if (requestId) {
      const cached = await findCachedEventRequest(client, session_id, requestId);
      if (cached) {
        if (canonicalStableJson(cached.event_json) !== canonicalStableJson(raw)) {
          throw conflict("Runtime event rejected (client_request_id reused for a different event)", {
            failure_token: "phase6_runtime_request_id_conflict",
            cause: `PHASE6_RUNTIME_REQUEST_ID_CONFLICT: ${requestId}`
          });
        }

        await client.query("COMMIT");
        return { ok: true, session_id, seq: Number(cached.seq), replayed: true };
      }
    }

    if (
      process.env.KOLOSSEUM_HTTP_E2E_UNKNOWN_ENGINE_500 === "1" &&
      rawEventType(raw) === "E2E_FORCE_UNKNOWN_ENGINE_ERROR"
    ) {
      mapEngineWireApplyError(new Error("E2E_FORCED_UNKNOWN_ENGINE_EXCEPTION"));
    }

    const planned = s.planned_session as PlannedSession;
    const { summary: normalized, needsUpgrade } = normalizeSummary(planned as any, s.session_state_summary);

    const upgraded0 = ensureReturnDecisionContract(normalized, deriveTrace);
    const shouldPersist0 = needsUpgrade || upgraded0.changed;

    let workingSummary: any = upgraded0.summary;

    if (workingSummary.started !== true) {
      const startSeq = await allocNextSeq(client, session_id);
      const startEv = { type: "START_SESSION" };

      await client.query(
        `INSERT INTO runtime_events(session_id, seq, event)
         VALUES ($1, $2, $3::jsonb)`,
        [session_id, startSeq, JSON.stringify(startEv)]
      );

      try {
        __kolosseumWireSentinel(startEv as any);
        workingSummary = applyWireEvent(workingSummary, startEv as any, planned as any);
      } catch (e: unknown) {
        mapEngineWireApplyError(e);
      }

      workingSummary.last_seq = startSeq;
      workingSummary = preserveSplitLifecycle(upgraded0.summary, workingSummary);
      workingSummary = ensureReturnDecisionContract(workingSummary, deriveTrace).summary;

      await client.query(
        `UPDATE sessions
         SET status = 'in_progress',
             session_state_summary = $2::jsonb,
             updated_at = now()
         WHERE session_id = $1`,
        [session_id, JSON.stringify(workingSummary)]
      );
    } else if (shouldPersist0) {
      await client.query(
        `UPDATE sessions
         SET session_state_summary = $2::jsonb,
             updated_at = now()
         WHERE session_id = $1`,
        [session_id, JSON.stringify(workingSummary)]
      );
    }

    let event: any;

    if (isApiCompleteStep(raw)) {
      const trace0: any = deriveTrace(workingSummary as any) as any;
      const remaining = uniqStable(trace0?.remaining_ids);
      const nextId = remaining.length > 0 ? remaining[0] : null;
      if (!nextId) {
        throw badRequest("COMPLETE_STEP rejected (no remaining exercise)", {
          failure_token: "no_remaining_exercise"
        });
      }
      event = { type: "COMPLETE_EXERCISE", exercise_id: nextId };
    } else {
      const validated = validateWireRuntimeEvent(raw);
      if (!validated) throw badRequest("Missing/invalid event");
      event = validated;
    }

    if (typeof event?.exercise_id === "string" && event.exercise_id.length > 0) {
      event = {
        ...event,
        exercise_id: normalizeIncomingExerciseId(event.exercise_id, planned, workingSummary)
      };
    }

    ensureSkipReasonValid(event);
    ensurePainReportShapeValid(event, planned, workingSummary);
    ensureRpeReportShapeValid(event, planned, workingSummary);
    ensureBorgReportShapeValid(event, planned, workingSummary);
    ensureCr10ReportShapeValid(event, planned, workingSummary);
    ensureExtraSetReportShapeValid(event, workingSummary);
    ensureSetLogReportShapeValid(event, planned, workingSummary);
    ensureExtraExerciseReportShapeValid(event, planned, workingSummary);
    ensureCompleteGroupShapeValid(event, planned, workingSummary);
    ensureAmrapResultReportShapeValid(event, planned, workingSummary);
    ensureEmomResultReportShapeValid(event, planned, workingSummary);
    ensureForTimeResultReportShapeValid(event, planned, workingSummary);
    await ensureSubstitutionTagValid(event, client, s.block_id);
    ensureResolvedReturnDecisionReplayRejected(workingSummary, event);
    ensureExerciseReplayRejected(workingSummary, event);
    ensureTerminalSessionEventRejected(workingSummary, event);

    let isPrResult: boolean | undefined;
    if (
      (event.type === "EXTRA_SET_REPORT" || event.type === "EXTRA_EXERCISE_REPORT" ||
        (event.type === "SET_LOG_REPORT" && event.reps >= 1)) &&
      typeof event.load_value === "number"
    ) {
      isPrResult = await computeIsPersonalRecord(
        client,
        s.beta_subject_user_id ?? null,
        event.exercise_id,
        event.load_value,
        event.load_unit === "lb" ? "lb" : "kg"
      );
      event = { ...event, is_pr: isPrResult };
    }

    const seq = await allocNextSeq(client, session_id);

    await client.query(
      `INSERT INTO runtime_events(session_id, seq, event)
       VALUES ($1, $2, $3::jsonb)`,
      [session_id, seq, JSON.stringify(event)]
    );

    let nextSummary: any;
    try {
      __kolosseumWireSentinel(event as any);

      if (isGroupCompletionEventType(rawEventType(event))) {
        // The one persisted runtime_events row above is the athlete's own
        // reported fact (a complex mark-complete, or an AMRAP/EMOM/for-time
        // result) - it never mutates reducer truth on its own (matching
        // every other *_REPORT type, see toEngineEvent's default case).
        // Completion is instead driven from here: every group member still
        // in remaining_ids is folded through the exact same COMPLETE_EXERCISE
        // path a single exercise already uses, so no new engine reducer
        // case or export is needed for this.
        const groupId = typeof (event as any)?.group_id === "string" ? (event as any).group_id : "";
        const { exerciseIds: groupExerciseIds } = groupMembersFromPlanned(planned, groupId);
        const trace0: any = deriveTrace(workingSummary as any) as any;
        const remaining0 = new Set(uniqStable(trace0?.remaining_ids));

        let folded = workingSummary;
        for (const memberId of groupExerciseIds) {
          if (!remaining0.has(memberId)) continue;
          folded = applyWireEvent(folded, { type: "COMPLETE_EXERCISE", exercise_id: memberId } as any, planned as any) as any;
        }
        nextSummary = folded;
      } else {
        nextSummary = applyWireEvent(workingSummary, event as any, planned as any) as any;
      }
    } catch (e: unknown) {
      mapEngineWireApplyError(e);
    }

    nextSummary = preserveSplitLifecycle(workingSummary, nextSummary);

    const eventType = rawEventType(event);
    if (eventType === "SPLIT_SESSION") {
      nextSummary = stampSplitLifecycle(nextSummary, null);
    } else if (eventType === "RETURN_CONTINUE" || eventType === "RETURN_SKIP") {
      nextSummary = repairReturnDecisionSummary(workingSummary, nextSummary, eventType);
    }

    nextSummary = preserveSplitLifecycle(workingSummary, nextSummary);
    nextSummary.last_seq = seq;
    nextSummary = ensureReturnDecisionContract(nextSummary, deriveTrace).summary;

    // The coach-facing review surface (product_review.routes.ts) reads this
    // column directly to decide whether a session is still "open" (live) or
    // eligible for review - it must leave 'in_progress' once execution
    // actually reaches a terminal state, using the exact same derivation the
    // read-side state endpoint uses, or a finished session would appear
    // permanently live.
    const nextTrace: any = deriveTrace(nextSummary as any) as any;
    const terminalStatus = deriveExecutionStatus(
      uniqStable(nextTrace?.remaining_ids),
      uniqStable(nextTrace?.completed_ids),
      uniqStable(nextTrace?.dropped_ids),
      nextTrace?.started === true
    );

    if (terminalStatus === "completed" || terminalStatus === "partial") {
      await client.query(
        `UPDATE sessions
         SET session_state_summary = $2::jsonb,
             status = $3,
             updated_at = now()
         WHERE session_id = $1`,
        [session_id, JSON.stringify(nextSummary), terminalStatus]
      );

      // FULL-UI-83: apply any activity change the athlete or their coach
      // deferred until this session finished - same transaction, so it
      // commits atomically with the session reaching its terminal state.
      // Cheap no-op the overwhelming majority of the time.
      if (s.beta_subject_user_id) {
        await applyQueuedActivityChangeIfDue(client, s.beta_subject_user_id, session_id);
      }
    } else {
      await client.query(
        `UPDATE sessions
         SET session_state_summary = $2::jsonb,
             updated_at = now()
         WHERE session_id = $1`,
        [session_id, JSON.stringify(nextSummary)]
      );
    }

    if (requestId) {
      await recordEventRequest(client, session_id, requestId, seq, raw);
    }

    await client.query("COMMIT");
    invalidateSessionStateCache(session_id);

    return {
      ok: true,
      session_id,
      seq,
      ...(typeof isPrResult === "boolean" ? { is_pr: isPrResult } : {})
    };
  } catch (err: unknown) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}
