import { useCallback, useEffect, useRef, useState } from "react";

import { loadAccountDetail } from "../../api/client";
import {
  loadAthleteSessionState,
  loadExerciseCatalog,
  loadExerciseContent,
  loadExerciseReferenceMedia,
  newClientRequestId,
  postAthleteSessionEvent,
  loadSessionSubstitutionOptions,
  requestSessionSubstitution,
  startAthleteSession,
  uploadSessionVideoFeedback,
  validateSessionVideoFeedbackClientSide
} from "../../api/athleteSessionClient";
import { type JsonRecord } from "../../api/transport";
import {
  QUEUEABLE_EVENT_TYPES,
  enqueueSessionEvent,
  flushSessionEvents,
  isNetworkError,
  pendingSessionEvents
} from "../../api/offlineSessionQueue";

// Offline tolerance (see offlineSessionQueue.ts): what the athlete records
// about their sets is kept on the phone with no signal and sent in order when
// it's back. The last CSRF token is remembered so a queued log needs no
// network round trip.
const QUEUED = Symbol("queued");
let lastCsrfToken = "";
// For tests: a page that has just loaded, with no token remembered yet.
export function __forgetSessionCsrfForTests(): void { lastCsrfToken = ""; }
async function csrfTokenOrCached(): Promise<string> {
  try {
    const account = await loadAccountDetail();
    lastCsrfToken = typeof account.csrf_token === "string" ? account.csrf_token : "";
    return lastCsrfToken;
  }
  catch (error) {
    if (isNetworkError(error) && lastCsrfToken) return lastCsrfToken;
    throw error;
  }
}

// Post a session event; a fact about what was done (set log, rating, pain
// report, extra set) that can't reach the server is queued on the phone.
async function postOrQueue(sessionId: string, event: JsonRecord, csrfToken: string): Promise<JsonRecord | typeof QUEUED> {
  const clientRequestId = newClientRequestId();
  try {
    return await postAthleteSessionEvent(sessionId, event, csrfToken, clientRequestId);
  }
  catch (error) {
    if (isNetworkError(error) && QUEUEABLE_EVENT_TYPES.has(String(event.type))) {
      enqueueSessionEvent({ session_id: sessionId, event, client_request_id: clientRequestId, queued_at: new Date().toISOString() });
      return QUEUED;
    }
    throw error;
  }
}

const OFFLINE_STEP_MESSAGE = "No connection. Your sets and ratings are saved on this phone - finish this step when you're back online.";
import { ENTRY_AUTH_SUCCEEDED_EVENT } from "../entry/useEntryAuth";
import { keepScreenOn, playRestCompleteCue as playRestCue, unlockRestAudio } from "../../utils/sessionDevice";

// DEV NOTE: FULL-UI-15C session execution - ported from app.js's
// startSession()/postSessionEvent()/loadSessionState()/
// confirmSkipWithReason()/confirmPainReport()/confirmRpeReport()/
// confirmBorgReport()/confirmCr10Report()/
// checkSubstitution()/applySubstitution()/uploadExerciseVideo()/
// startRestTimer() family/renderExerciseFocus() family. createSession() and
// loadAthleteToday() stay fully legacy (they reach into
// state.phase1Input/state.coachCode/state.authRecord bootstrap fields no
// other migrated screen needs) - this hook only owns the Session view once
// a session already exists. It independently fetches the session's own
// /state (same pattern as useAthleteToday.ts) rather than trusting
// legacy's cached copy, and listens for the same kolosseum:today-changed
// event legacy's notifyTodayChanged() already dispatches after every
// loadSessionState() call (on view entry, after loadAthleteToday(), and -
// once wired below - after every mutation this hook performs), so no new
// read-direction bridge event is needed.
//
// For the write direction, a single kolosseum:athlete-session-mutated event
// tells legacy to bump its own state.localSessions runtime_event_count
// cache and re-run its own (now-trimmed) loadSessionState() - which keeps
// state.history/state.activeSessionState/Today's "recent activity" preview
// in sync exactly as it was before this migration, just triggered from
// React instead of from app.js's own action handlers.
const TODAY_CHANGED_EVENT = "kolosseum:today-changed";
const SESSION_MUTATED_EVENT = "kolosseum:athlete-session-mutated";
const STORAGE_KEY = "kolosseum.product.app.v1";

function readActiveSessionId(): string | null {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as { activeSessionId?: unknown };
    return typeof stored.activeSessionId === "string" && stored.activeSessionId ? stored.activeSessionId : null;
  }
  catch {
    return null;
  }
}

function notifyMutated(sessionId: string, refreshHistory: boolean) {
  document.dispatchEvent(new CustomEvent(SESSION_MUTATED_EVENT, { detail: { session_id: sessionId, refreshHistory } }));
}

export type ActionPanelKind = "skip" | "pain" | "rpe" | "borg" | "cr10" | "substitution" | "video" | null;

export type HowtoState = {
  exerciseId: string;
  status: "loading" | "loaded" | "error";
  content?: JsonRecord;
  referenceMedia?: JsonRecord | null;
} | null;

export type SubstitutionResultState = { exerciseId: string; outcome: JsonRecord } | null;

export type AthleteSessionExecutionState = {
  loading: boolean;
  error: boolean;
  sessionId: string | null;
  sessionState: JsonRecord | null;
  busy: boolean;
  actionPanel: ActionPanelKind;
  skipReasonCode: string;
  rpeValue: number;
  borgValue: number;
  cr10Value: number;
  // Ratings recorded on this screen, by exercise (the server's copy comes
  // with the session state).
  effortRatings: Record<string, { rpe?: number; borg?: number; cr10?: number }>;
  extraSetTargetExerciseId: string | null;
  extraSetReps: number;
  extraSetLoadValue: string;
  extraSetLoadUnit: "kg" | "lb";
  extraSetJustLoggedExerciseId: string | null;
  extraSetJustLoggedIsPr: boolean;
  // The exercise the athlete just reported pain on, for the confirmation.
  painReportedExerciseId: string | null;
  exerciseCatalog: JsonRecord[];
  addExercisePanelOpen: boolean;
  addExerciseSelectedId: string;
  addExerciseReps: number;
  addExerciseLoadValue: string;
  addExerciseLoadUnit: "kg" | "lb";
  addExerciseJustLoggedLabel: string | null;
  addExerciseJustLoggedIsPr: boolean;
  substitutionUnavailableEquipment: string[];
  substitutionResult: SubstitutionResultState;
  substitutionChecking: boolean;
  // Swaps the athlete chose this session (planned exercise id -> swap) and
  // hasn't logged a set of yet; once a set is logged the server's set logs
  // say so (see activeSwap).
  chosenSwaps: Record<string, ExerciseSwap>;
  // The kit the exercise in progress uses, and whether a swap exists for it.
  substitutionOptions: { exerciseId: string; status: "loading" | "loaded" | "error"; equipment: { equipment_id: string; label: string }[]; hasSubstitutes: boolean; mainLift?: boolean } | null;
  videoUploading: boolean;
  videoError: string | null;
  mutationError: string | null;
  // Set logs and ratings saved on the phone, waiting for a connection.
  offlinePending: number;
  // Entries the server definitely refused when they were sent from the queue.
  offlineDropped: number;
  restRemainingSeconds: number | null;
  restDone: boolean;
  howto: HowtoState;
  groupAmrapRoundsCompleted: number;
  groupAmrapExtraReps: number;
  groupEmomRoundsCompleted: number;
  groupEmomRoundsMissed: number;
  groupForTimeElapsedSeconds: number;
  groupForTimeHitTimeCap: boolean;
  // Whether a timed-group result was scaled rather than as prescribed (Rx).
  groupScaled: boolean;
};

const initialState: AthleteSessionExecutionState = {
  loading: true,
  error: false,
  sessionId: null,
  sessionState: null,
  busy: false,
  actionPanel: null,
  skipReasonCode: "equipment_unavailable",
  rpeValue: 8,
  borgValue: 13,
  cr10Value: 5,
  effortRatings: {},
  extraSetTargetExerciseId: null,
  extraSetReps: 1,
  extraSetLoadValue: "",
  extraSetLoadUnit: "kg",
  extraSetJustLoggedExerciseId: null,
  extraSetJustLoggedIsPr: false,
  painReportedExerciseId: null,
  exerciseCatalog: [],
  addExercisePanelOpen: false,
  addExerciseSelectedId: "",
  addExerciseReps: 1,
  addExerciseLoadValue: "",
  addExerciseLoadUnit: "kg",
  addExerciseJustLoggedLabel: null,
  addExerciseJustLoggedIsPr: false,
  substitutionUnavailableEquipment: [],
  substitutionResult: null,
  substitutionChecking: false,
  chosenSwaps: {},
  substitutionOptions: null,
  videoUploading: false,
  videoError: null,
  mutationError: null,
  offlinePending: 0,
  offlineDropped: 0,
  restRemainingSeconds: null,
  restDone: false,
  howto: null,
  groupAmrapRoundsCompleted: 0,
  groupAmrapExtraReps: 0,
  groupEmomRoundsCompleted: 0,
  groupEmomRoundsMissed: 0,
  groupForTimeElapsedSeconds: 0,
  groupForTimeHitTimeCap: false,
  groupScaled: false
};

// A swap: the athlete hasn't the kit for the planned exercise, so does the
// registry's substitute in its place and logs the substitute's own sets.
export type ExerciseSwap = Readonly<{ exerciseId: string; substituteId: string; edgeId: string; name: string }>;

const swapName = (id: string) => {
  const words = id.replace(/__r[0-9]+$/u, "").replaceAll("_", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// The swap in progress for the current exercise: one just chosen, or one
// whose sets are already logged (on the server, or saved on this phone).
export function activeSwap(sessionState: JsonRecord | null, chosen: Record<string, ExerciseSwap>, sessionId: string | null): ExerciseSwap | null {
  const id = currentExerciseId(sessionState);
  if (!id) return null;
  if (chosen[id]) return chosen[id];
  const logs = (sessionState?.set_logs ?? {}) as Record<string, unknown>;
  for (const [substituteId, list] of Object.entries(logs)) {
    const log = (Array.isArray(list) ? list as JsonRecord[] : []).find((entry) => entry.substitute_for === id && typeof entry.substitution_edge_id === "string");
    if (log) return { exerciseId: id, substituteId, edgeId: String(log.substitution_edge_id), name: swapName(substituteId) };
  }
  const queued = sessionId ? pendingSessionEvents(sessionId).map((item) => item.event).find((event) => event.type === "SET_LOG_REPORT" && event.substitute_for === id && typeof event.substitution_edge_id === "string") : undefined;
  return queued ? { exerciseId: id, substituteId: String(queued.exercise_id), edgeId: String(queued.substitution_edge_id), name: swapName(String(queued.exercise_id)) } : null;
}

export function currentStepExercise(sessionState: JsonRecord | null): JsonRecord | null {
  const step = sessionState?.current_step as JsonRecord | undefined;
  if (!step || step.type === "RETURN_DECISION") return null;
  return (step.exercise as JsonRecord | undefined) ?? null;
}

export function currentExerciseId(sessionState: JsonRecord | null): string | null {
  const exercise = currentStepExercise(sessionState);
  const id = exercise?.exercise_id ?? exercise?.item_id;
  return id ? String(id) : null;
}

// DEV NOTE: a complex/AMRAP/EMOM/for-time work-item group surfaces as its
// own current_step shape (see session_state_read_model.ts's
// deriveCurrentStepFromRemaining) instead of the plain single-exercise step
// - this reads that shape back out, mirroring currentStepExercise() above.
export function currentStepGroup(sessionState: JsonRecord | null): JsonRecord | null {
  const step = sessionState?.current_step as JsonRecord | undefined;
  if (!step || step.type !== "GROUP_WORKOUT") return null;
  return step;
}

const howtoCache = new Map<string, { content: JsonRecord; referenceMedia: JsonRecord | null }>();

export function useAthleteSessionExecution() {
  const [state, setState] = useState<AthleteSessionExecutionState>(initialState);
  const restIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const restTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The session the running rest belongs to.
  const restSessionRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const sessionId = readActiveSessionId();

    if (!sessionId) {
      setState((current) => ({
        ...current,
        loading: false,
        error: false,
        sessionId: null,
        sessionState: null,
        actionPanel: null,
        substitutionResult: null,
        videoError: null,
        mutationError: null,
        howto: null
      }));
      return;
    }

    setState((current) => ({ ...current, loading: true, sessionId }));

    try {
      const sessionState = await loadAthleteSessionState(sessionId);
      setState((current) => ({
        ...current,
        loading: false,
        error: false,
        sessionId,
        sessionState,
        effortRatings: current.sessionId === sessionId ? current.effortRatings : {},
        chosenSwaps: current.sessionId === sessionId ? current.chosenSwaps : {},
        actionPanel: null,
        skipReasonCode: "equipment_unavailable",
        rpeValue: 8,
        borgValue: 13,
        cr10Value: 5,
        extraSetTargetExerciseId: null,
        extraSetReps: 1,
        extraSetLoadValue: "",
        addExercisePanelOpen: false,
        addExerciseSelectedId: "",
        addExerciseReps: 1,
        addExerciseLoadValue: "",
        substitutionUnavailableEquipment: [],
        substitutionResult: null,
        videoError: null,
        mutationError: null,
        howto: null,
        groupAmrapRoundsCompleted: 0,
        groupAmrapExtraReps: 0,
        groupEmomRoundsCompleted: 0,
        groupEmomRoundsMissed: 0,
        groupForTimeElapsedSeconds: 0,
        groupForTimeHitTimeCap: false,
        groupScaled: false
      }));
    }
    catch {
      setState((current) => ({ ...current, loading: false, error: true }));
    }
  }, []);

  useEffect(() => {
    refresh();
    document.addEventListener(TODAY_CHANGED_EVENT, refresh);
    document.addEventListener(ENTRY_AUTH_SUCCEEDED_EVENT, refresh);
    return () => {
      document.removeEventListener(TODAY_CHANGED_EVENT, refresh);
      document.removeEventListener(ENTRY_AUTH_SUCCEEDED_EVENT, refresh);
    };
  }, [refresh]);

  const loadCatalog = useCallback(async () => {
    try {
      const catalog = await loadExerciseCatalog();
      const exercises = Array.isArray(catalog.exercises) ? (catalog.exercises as JsonRecord[]) : [];
      setState((current) => ({ ...current, exerciseCatalog: exercises }));
    }
    catch {
      // Exercise catalog is optional decoration for the "Add exercise"
      // picker - leave it empty on failure rather than blocking the
      // session view.
    }
  }, []);


  const stopRestTimer = useCallback(() => {
    if (restIntervalRef.current !== null) {
      clearInterval(restIntervalRef.current);
      restIntervalRef.current = null;
    }
    if (restTimeoutRef.current !== null) {
      clearTimeout(restTimeoutRef.current);
      restTimeoutRef.current = null;
    }
    setState((current) => ({ ...current, restRemainingSeconds: null, restDone: false }));
  }, []);

  // Opening another session ends the rest from the one before.
  useEffect(() => {
    if (restSessionRef.current && restSessionRef.current !== state.sessionId) {
      restSessionRef.current = null;
      stopRestTimer();
    }
  }, [state.sessionId, stopRestTimer]);

  const playRestCompleteCue = useCallback(() => playRestCue(), []);

  const startRestTimer = useCallback((totalSeconds: number) => {
    if (restIntervalRef.current !== null) clearInterval(restIntervalRef.current);
    if (restTimeoutRef.current !== null) clearTimeout(restTimeoutRef.current);

    restSessionRef.current = readActiveSessionId();

    // Count down to a fixed end time, not by ticks: a phone throttles timers
    // when the screen dims, and the rest must still end on time.
    const endsAt = Date.now() + totalSeconds * 1000;
    let remaining = totalSeconds;
    setState((current) => ({ ...current, restRemainingSeconds: remaining, restDone: false }));

    restIntervalRef.current = setInterval(() => {
      const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      if (left === remaining) return;
      remaining = left;

      if (remaining <= 0) {
        if (restIntervalRef.current !== null) clearInterval(restIntervalRef.current);
        restIntervalRef.current = null;
        setState((current) => ({ ...current, restRemainingSeconds: 0, restDone: true }));
        playRestCompleteCue();
        restTimeoutRef.current = setTimeout(() => {
          setState((current) => ({ ...current, restRemainingSeconds: null, restDone: false }));
        }, 2500);
        return;
      }

      setState((current) => ({ ...current, restRemainingSeconds: remaining }));
    }, 250);
  }, [playRestCompleteCue]);

  // While a session is under way: keep the screen on, and unlock the rest
  // cue's audio on the athlete's taps (iOS only plays sound started by one).
  const sessionRunning = state.sessionId !== null && String(state.sessionState?.execution_status ?? "") === "in_progress";
  useEffect(() => {
    if (!sessionRunning) return undefined;
    const release = keepScreenOn();
    document.addEventListener("pointerdown", unlockRestAudio);
    return () => {
      release();
      document.removeEventListener("pointerdown", unlockRestAudio);
    };
  }, [sessionRunning]);

  const maybeStartRestTimer = useCallback((sessionState: JsonRecord | null) => {
    const exercise = currentStepExercise(sessionState);
    const restSeconds = Number(exercise?.rest_seconds);
    if (Number.isInteger(restSeconds) && restSeconds > 0) startRestTimer(restSeconds);
  }, [startRestTimer]);

  useEffect(() => () => {
    if (restIntervalRef.current !== null) clearInterval(restIntervalRef.current);
    if (restTimeoutRef.current !== null) clearTimeout(restTimeoutRef.current);
  }, []);

  // Send anything saved on the phone while offline, in order, then refresh.
  const flushOffline = useCallback(async () => {
    if (!pendingSessionEvents().length) return;
    try {
      const csrfToken = await csrfTokenOrCached();
      const result = await flushSessionEvents((item) => postAthleteSessionEvent(item.session_id, item.event, csrfToken, item.client_request_id));
      setState((current) => ({ ...current, offlinePending: result.waiting, offlineDropped: current.offlineDropped + result.dropped }));
      if (result.sent) await refresh();
    }
    catch {
      // Still offline: try again when the connection comes back.
    }
  }, [refresh]);

  useEffect(() => {
    setState((current) => ({ ...current, offlinePending: pendingSessionEvents().length }));
    const onOnline = () => { void flushOffline(); };
    // The "online" event doesn't always fire (wifi with no internet, a phone
    // waking up): also try on opening the screen and on coming back to it.
    const onVisible = () => { if (document.visibilityState === "visible") void flushOffline(); };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    void flushOffline();
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [flushOffline]);

  const runMutation = useCallback(async (perform: (sessionId: string, csrfToken: string) => Promise<unknown>, refreshHistory: boolean) => {
    const sessionId = readActiveSessionId();
    if (!sessionId) return false;

    setState((current) => ({ ...current, busy: true, mutationError: null }));
    try {
      await flushOffline();
      // Offline with no token cached yet (the page was reloaded before going
      // down to a basement gym): a set can still be saved on the phone - it
      // needs no token until the queue is sent, which fetches a fresh one.
      // Walkthrough 15: this used to fail the set and still say it was saved.
      let csrfToken = "";
      try { csrfToken = await csrfTokenOrCached(); }
      catch (error) { if (!isNetworkError(error)) throw error; }
      const outcome = await perform(sessionId, csrfToken);
      if (outcome === QUEUED) {
        setState((current) => ({ ...current, busy: false, offlinePending: pendingSessionEvents().length }));
        return true;
      }
      notifyMutated(sessionId, refreshHistory);
      await refresh();
      setState((current) => ({ ...current, busy: false }));
      return true;
    }
    catch (error) {
      setState((current) => ({
        ...current,
        busy: false,
        mutationError: isNetworkError(error)
          ? OFFLINE_STEP_MESSAGE
          : error instanceof Error ? error.message : "This action could not be completed. Try again."
      }));
      return false;
    }
  }, [refresh, flushOffline]);

  const startSession = useCallback(async () => {
    return runMutation(async (sessionId, csrfToken) => {
      await startAthleteSession(sessionId, csrfToken);
    }, false);
  }, [runMutation]);

  const completeStep = useCallback(async () => {
    maybeStartRestTimer(state.sessionState);
    // Done as a swap: the exercise is marked done with the swap it was done as.
    const swap = activeSwap(state.sessionState, state.chosenSwaps, readActiveSessionId());
    const ok = await runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, swap
        ? { type: "COMPLETE_EXERCISE", exercise_id: swap.exerciseId, substituted_exercise_id: swap.substituteId, substitution_edge_id: swap.edgeId }
        : { type: "COMPLETE_STEP" }, csrfToken);
    }, true);
    // Didn't move on (no connection): no rest countdown for a step not done.
    if (!ok) stopRestTimer();
    return ok;
  }, [runMutation, maybeStartRestTimer, stopRestTimer, state.sessionState, state.chosenSwaps]);

  const openActionPanel = useCallback((panel: ActionPanelKind) => {
    const exerciseId = currentExerciseId(state.sessionState);
    if (!exerciseId) return;
    setState((current) => ({ ...current, actionPanel: panel }));
    const sessionId = readActiveSessionId();
    if (panel !== "substitution" || !sessionId) return;
    setState((current) => ({ ...current, substitutionUnavailableEquipment: [], substitutionOptions: { exerciseId, status: "loading", equipment: [], hasSubstitutes: false } }));
    loadSessionSubstitutionOptions(sessionId, exerciseId)
      .then((options) => {
        const equipment = Array.isArray(options.equipment)
          ? (options.equipment as JsonRecord[]).map((entry) => ({ equipment_id: String(entry.equipment_id ?? ""), label: String(entry.label ?? entry.equipment_id ?? "") })).filter((entry) => entry.equipment_id)
          : [];
        setState((current) => (current.substitutionOptions?.exerciseId === exerciseId
          ? { ...current, substitutionOptions: { exerciseId, status: "loaded", equipment, hasSubstitutes: options.has_substitutes === true, mainLift: options.main_lift === true } }
          : current));
      })
      .catch(() => {
        setState((current) => (current.substitutionOptions?.exerciseId === exerciseId
          ? { ...current, substitutionOptions: { exerciseId, status: "error", equipment: [], hasSubstitutes: false } }
          : current));
      });
  }, [state.sessionState]);

  const closeActionPanel = useCallback(() => {
    setState((current) => ({ ...current, actionPanel: null, substitutionResult: null }));
  }, []);

  const setSkipReasonCode = useCallback((code: string) => {
    setState((current) => ({ ...current, skipReasonCode: code }));
  }, []);

  const confirmSkipWithReason = useCallback(async () => {
    const exerciseId = currentExerciseId(state.sessionState);
    if (!exerciseId) return false;
    const reasonCode = state.skipReasonCode;
    setState((current) => ({ ...current, actionPanel: null }));
    return runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, { type: "SKIP_EXERCISE", exercise_id: exerciseId, reason_code: reasonCode }, csrfToken);
    }, true);
  }, [runMutation, state.sessionState, state.skipReasonCode]);

  // painArea: where it hurt, if the athlete said - a joint carries the pain
  // flag forward to every exercise loading it; "other"/none to this one only.
  const confirmPainReport = useCallback(async (painArea?: string) => {
    const exerciseId = currentExerciseId(state.sessionState);
    if (!exerciseId) return false;
    // Skipping straight after reporting pain is usually because of it.
    setState((current) => ({ ...current, actionPanel: null, skipReasonCode: "pain_or_discomfort", painReportedExerciseId: null }));
    const saved = await runMutation(async (sessionId, csrfToken) => {
      return postOrQueue(sessionId, { type: "PAIN_REPORT", exercise_id: exerciseId, pain_reported: true, ...(painArea ? { pain_area: painArea } : {}) }, csrfToken);
    }, true);
    // Walkthrough of 14 Dec: the panel closed with no sign it was recorded.
    if (saved) setState((current) => ({ ...current, painReportedExerciseId: exerciseId }));
    return saved;
  }, [runMutation, state.sessionState]);

  // One tap on the rating row under the sets.
  const rateEffort = useCallback(async (scale: "rpe" | "borg" | "cr10", value: number) => {
    const exerciseId = currentExerciseId(state.sessionState);
    if (!exerciseId) return false;
    return runMutation(async (sessionId, csrfToken) => {
      const outcome = await postOrQueue(sessionId, { type: `${scale.toUpperCase()}_REPORT`, exercise_id: exerciseId, [`${scale}_value`]: value }, csrfToken);
      setState((current) => ({ ...current, effortRatings: { ...current.effortRatings, [exerciseId]: { ...current.effortRatings[exerciseId], [scale]: value } } }));
      return outcome;
    }, true);
  }, [runMutation, state.sessionState]);

  const setRpeValue = useCallback((value: number) => {
    setState((current) => ({ ...current, rpeValue: value }));
  }, []);

  const confirmRpeReport = useCallback(async () => {
    const exerciseId = currentExerciseId(state.sessionState);
    if (!exerciseId) return false;
    const rpeValue = state.rpeValue;
    setState((current) => ({ ...current, actionPanel: null }));
    return runMutation(async (sessionId, csrfToken) => {
      const outcome = await postOrQueue(sessionId, { type: "RPE_REPORT", exercise_id: exerciseId, rpe_value: rpeValue }, csrfToken);
      // Shown at once, offline too; the session state has it after a reload.
      setState((current) => ({ ...current, effortRatings: { ...current.effortRatings, [exerciseId]: { ...current.effortRatings[exerciseId], rpe: rpeValue } } }));
      return outcome;
    }, true);
  }, [runMutation, state.sessionState, state.rpeValue]);

  const setBorgValue = useCallback((value: number) => {
    setState((current) => ({ ...current, borgValue: value }));
  }, []);

  const confirmBorgReport = useCallback(async () => {
    const exerciseId = currentExerciseId(state.sessionState);
    if (!exerciseId) return false;
    const borgValue = state.borgValue;
    setState((current) => ({ ...current, actionPanel: null }));
    return runMutation(async (sessionId, csrfToken) => {
      const outcome = await postOrQueue(sessionId, { type: "BORG_REPORT", exercise_id: exerciseId, borg_value: borgValue }, csrfToken);
      // Shown at once, offline too; the session state has it after a reload.
      setState((current) => ({ ...current, effortRatings: { ...current.effortRatings, [exerciseId]: { ...current.effortRatings[exerciseId], borg: borgValue } } }));
      return outcome;
    }, true);
  }, [runMutation, state.sessionState, state.borgValue]);

  const setCr10Value = useCallback((value: number) => {
    setState((current) => ({ ...current, cr10Value: value }));
  }, []);

  const confirmCr10Report = useCallback(async () => {
    const exerciseId = currentExerciseId(state.sessionState);
    if (!exerciseId) return false;
    const cr10Value = state.cr10Value;
    setState((current) => ({ ...current, actionPanel: null }));
    return runMutation(async (sessionId, csrfToken) => {
      const outcome = await postOrQueue(sessionId, { type: "CR10_REPORT", exercise_id: exerciseId, cr10_value: cr10Value }, csrfToken);
      // Shown at once, offline too; the session state has it after a reload.
      setState((current) => ({ ...current, effortRatings: { ...current.effortRatings, [exerciseId]: { ...current.effortRatings[exerciseId], cr10: cr10Value } } }));
      return outcome;
    }, true);
  }, [runMutation, state.sessionState, state.cr10Value]);

  const confirmCompleteGroup = useCallback(async () => {
    const group = currentStepGroup(state.sessionState);
    if (!group?.group_id) return false;
    const groupId = String(group.group_id);
    return runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, { type: "COMPLETE_GROUP", group_id: groupId }, csrfToken);
    }, true);
  }, [runMutation, state.sessionState]);

  const setGroupAmrapRoundsCompleted = useCallback((value: number) => {
    setState((current) => ({ ...current, groupAmrapRoundsCompleted: value }));
  }, []);

  const setGroupAmrapExtraReps = useCallback((value: number) => {
    setState((current) => ({ ...current, groupAmrapExtraReps: value }));
  }, []);

  const setGroupScaled = useCallback((value: boolean) => {
    setState((current) => ({ ...current, groupScaled: value }));
  }, []);

  const confirmAmrapResult = useCallback(async () => {
    const group = currentStepGroup(state.sessionState);
    if (!group?.group_id) return false;
    const groupId = String(group.group_id);
    const roundsCompleted = state.groupAmrapRoundsCompleted;
    const extraReps = state.groupAmrapExtraReps;
    const scaled = state.groupScaled;
    return runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, { type: "AMRAP_RESULT_REPORT", group_id: groupId, rounds_completed: roundsCompleted, extra_reps: extraReps, scaled }, csrfToken);
    }, true);
  }, [runMutation, state.sessionState, state.groupAmrapRoundsCompleted, state.groupAmrapExtraReps, state.groupScaled]);

  const setGroupEmomRoundsCompleted = useCallback((value: number) => {
    setState((current) => ({ ...current, groupEmomRoundsCompleted: value }));
  }, []);

  const setGroupEmomRoundsMissed = useCallback((value: number) => {
    setState((current) => ({ ...current, groupEmomRoundsMissed: value }));
  }, []);

  const confirmEmomResult = useCallback(async () => {
    const group = currentStepGroup(state.sessionState);
    if (!group?.group_id) return false;
    const groupId = String(group.group_id);
    const roundsCompleted = state.groupEmomRoundsCompleted;
    const roundsMissed = state.groupEmomRoundsMissed;
    const scaled = state.groupScaled;
    return runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, { type: "EMOM_RESULT_REPORT", group_id: groupId, rounds_completed: roundsCompleted, rounds_missed: roundsMissed, scaled }, csrfToken);
    }, true);
  }, [runMutation, state.sessionState, state.groupEmomRoundsCompleted, state.groupEmomRoundsMissed, state.groupScaled]);

  const setGroupForTimeElapsedSeconds = useCallback((value: number) => {
    setState((current) => ({ ...current, groupForTimeElapsedSeconds: value }));
  }, []);

  const setGroupForTimeHitTimeCap = useCallback((value: boolean) => {
    setState((current) => ({ ...current, groupForTimeHitTimeCap: value }));
  }, []);

  const confirmForTimeResult = useCallback(async () => {
    const group = currentStepGroup(state.sessionState);
    if (!group?.group_id) return false;
    const groupId = String(group.group_id);
    const timeCapSeconds = Number(group.time_cap_seconds ?? 0);
    const hitTimeCap = state.groupForTimeHitTimeCap;
    const elapsedSeconds = hitTimeCap && timeCapSeconds > 0 ? timeCapSeconds : state.groupForTimeElapsedSeconds;
    const scaled = state.groupScaled;
    return runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, { type: "FOR_TIME_RESULT_REPORT", group_id: groupId, elapsed_seconds: elapsedSeconds, hit_time_cap: hitTimeCap, scaled }, csrfToken);
    }, true);
  }, [runMutation, state.sessionState, state.groupForTimeElapsedSeconds, state.groupForTimeHitTimeCap, state.groupScaled]);

  const openExtraSetPanel = useCallback((exerciseId: string) => {
    if (!exerciseId) return;
    setState((current) => ({
      ...current,
      extraSetTargetExerciseId: exerciseId,
      extraSetReps: 1,
      extraSetLoadValue: "",
      extraSetJustLoggedExerciseId: null,
      extraSetJustLoggedIsPr: false
    }));
  }, []);

  const closeExtraSetPanel = useCallback(() => {
    setState((current) => ({ ...current, extraSetTargetExerciseId: null }));
  }, []);

  const setExtraSetReps = useCallback((value: number) => {
    setState((current) => ({ ...current, extraSetReps: value }));
  }, []);

  const setExtraSetLoadValue = useCallback((value: string) => {
    setState((current) => ({ ...current, extraSetLoadValue: value }));
  }, []);

  const setExtraSetLoadUnit = useCallback((value: "kg" | "lb") => {
    setState((current) => ({ ...current, extraSetLoadUnit: value }));
  }, []);

  const confirmExtraSetReport = useCallback(async () => {
    const exerciseId = state.extraSetTargetExerciseId;
    if (!exerciseId) return false;

    const reps = state.extraSetReps;
    const trimmedLoad = state.extraSetLoadValue.trim();
    const loadValue = trimmedLoad.length > 0 ? Number(trimmedLoad) : null;
    if (!Number.isInteger(reps) || reps < 1) return false;
    if (trimmedLoad.length > 0 && (!Number.isFinite(loadValue) || (loadValue as number) === 0)) return false;

    const event: JsonRecord = { type: "EXTRA_SET_REPORT", exercise_id: exerciseId, reps };
    if (loadValue !== null) {
      event.load_value = loadValue;
      event.load_unit = state.extraSetLoadUnit;
    }

    setState((current) => ({ ...current, extraSetTargetExerciseId: null }));

    let isPr = false;
    const ok = await runMutation(async (sessionId, csrfToken) => {
      const response = await postOrQueue(sessionId, event, csrfToken);
      if (response === QUEUED) return QUEUED;
      isPr = response?.is_pr === true;
      return undefined;
    }, true);

    if (ok) {
      setState((current) => ({ ...current, extraSetJustLoggedExerciseId: exerciseId, extraSetJustLoggedIsPr: isPr }));
    }

    return ok;
  }, [runMutation, state.extraSetTargetExerciseId, state.extraSetReps, state.extraSetLoadValue, state.extraSetLoadUnit]);

  // Log what was actually done on one prescribed set (re-logging a set
  // replaces it). Resolves to whether the load was a personal record, or
  // null when the log was not recorded.
  const logSet = useCallback(async (exerciseId: string, setIndex: number, reps: number, load: { value: number; unit: "kg" | "lb" } | null, velocity: number | null = null, missedPart: "clean" | "jerk" | null = null) => {
    if (!exerciseId || !Number.isInteger(setIndex) || setIndex < 1 || !Number.isInteger(reps) || reps < 0) return null;
    const event: JsonRecord = { type: "SET_LOG_REPORT", exercise_id: exerciseId, set_index: setIndex, reps };
    // A swap's set: logged as the substitute, naming the exercise it replaces.
    const swap = activeSwap(state.sessionState, state.chosenSwaps, readActiveSessionId());
    if (swap && swap.substituteId === exerciseId) {
      event.substitute_for = swap.exerciseId;
      event.substitution_edge_id = swap.edgeId;
    }
    if (load) {
      event.load_value = load.value;
      event.load_unit = load.unit;
    }
    if (velocity !== null) event.velocity_mps = velocity;
    if (missedPart) event.missed_part = missedPart;
    let isPr = false;
    const ok = await runMutation(async (sessionId, csrfToken) => {
      const response = await postOrQueue(sessionId, event, csrfToken);
      if (response === QUEUED) return QUEUED;
      isPr = response?.is_pr === true;
      return undefined;
    }, true);
    // Rest between sets: a newly logged set that isn't the last starts the
    // exercise's rest timer (the last set's rest starts on completing the
    // exercise); correcting an already-logged set doesn't.
    const exercise = currentStepExercise(state.sessionState);
    const earlierLogs = (state.sessionState?.set_logs as JsonRecord | undefined)?.[exerciseId];
    const alreadyLogged = Array.isArray(earlierLogs) && earlierLogs.some((entry) => Number((entry as JsonRecord).set_index) === setIndex);
    const forCurrent = String(exercise?.exercise_id ?? exercise?.item_id ?? "") === exerciseId || swap?.substituteId === exerciseId;
    if (ok && !alreadyLogged && forCurrent && setIndex < Number(exercise?.sets)) {
      maybeStartRestTimer(state.sessionState);
    }
    return ok ? isPr : null;
  }, [runMutation, maybeStartRestTimer, state.sessionState, state.chosenSwaps]);

  // Once the list arrives, the first exercise that isn't already in the session.
  useEffect(() => {
    if (!state.addExercisePanelOpen || state.addExerciseSelectedId || state.exerciseCatalog.length === 0) return;
    const planned = new Set(["completed_exercises", "remaining_exercises", "dropped_exercises"].flatMap((key) => (Array.isArray(state.sessionState?.[key]) ? (state.sessionState![key] as JsonRecord[]) : []).map((row) => String(row.exercise_id ?? row.item_id ?? ""))));
    const first = state.exerciseCatalog.find((exercise) => !planned.has(String(exercise.exercise_id)));
    // Never over an exercise the athlete picked while this was on its way.
    if (first) setState((current) => (current.addExerciseSelectedId ? current : { ...current, addExerciseSelectedId: String(first.exercise_id) }));
  }, [state.addExercisePanelOpen, state.addExerciseSelectedId, state.exerciseCatalog, state.sessionState]);

  const openAddExercisePanel = useCallback((defaultExerciseId: string) => {
    // The exercise list is read when it's first needed, not with the session.
    if (state.exerciseCatalog.length === 0) void loadCatalog();
    setState((current) => ({
      ...current,
      addExercisePanelOpen: true,
      addExerciseSelectedId: defaultExerciseId,
      addExerciseReps: 1,
      addExerciseLoadValue: "",
      addExerciseJustLoggedLabel: null,
      addExerciseJustLoggedIsPr: false
    }));
  }, [state.exerciseCatalog.length, loadCatalog]);

  const closeAddExercisePanel = useCallback(() => {
    setState((current) => ({ ...current, addExercisePanelOpen: false }));
  }, []);

  const setAddExerciseSelectedId = useCallback((value: string) => {
    setState((current) => ({ ...current, addExerciseSelectedId: value }));
  }, []);

  const setAddExerciseReps = useCallback((value: number) => {
    setState((current) => ({ ...current, addExerciseReps: value }));
  }, []);

  const setAddExerciseLoadValue = useCallback((value: string) => {
    setState((current) => ({ ...current, addExerciseLoadValue: value }));
  }, []);

  const setAddExerciseLoadUnit = useCallback((value: "kg" | "lb") => {
    setState((current) => ({ ...current, addExerciseLoadUnit: value }));
  }, []);

  const confirmAddExercise = useCallback(async () => {
    const exerciseId = state.addExerciseSelectedId;
    if (!exerciseId) return false;

    const reps = state.addExerciseReps;
    const trimmedLoad = state.addExerciseLoadValue.trim();
    const loadValue = trimmedLoad.length > 0 ? Number(trimmedLoad) : null;
    if (!Number.isInteger(reps) || reps < 1) return false;
    if (trimmedLoad.length > 0 && (!Number.isFinite(loadValue) || (loadValue as number) === 0)) return false;

    const catalogEntry = state.exerciseCatalog.find((exercise) => String(exercise.exercise_id) === exerciseId);
    const label = String(catalogEntry?.display_name ?? exerciseId);

    const event: JsonRecord = { type: "EXTRA_EXERCISE_REPORT", exercise_id: exerciseId, reps };
    if (loadValue !== null) {
      event.load_value = loadValue;
      event.load_unit = state.addExerciseLoadUnit;
    }

    setState((current) => ({ ...current, addExercisePanelOpen: false }));

    let isPr = false;
    const ok = await runMutation(async (sessionId, csrfToken) => {
      const response = await postOrQueue(sessionId, event, csrfToken);
      if (response === QUEUED) return QUEUED;
      isPr = response?.is_pr === true;
      return undefined;
    }, true);

    if (ok) {
      setState((current) => ({ ...current, addExerciseJustLoggedLabel: label, addExerciseJustLoggedIsPr: isPr }));
    }

    return ok;
  }, [runMutation, state.addExerciseSelectedId, state.addExerciseReps, state.addExerciseLoadValue, state.addExerciseLoadUnit, state.exerciseCatalog]);

  const toggleSubstitutionEquipment = useCallback((equipmentId: string) => {
    setState((current) => {
      const has = current.substitutionUnavailableEquipment.includes(equipmentId);
      return {
        ...current,
        substitutionUnavailableEquipment: has
          ? current.substitutionUnavailableEquipment.filter((id) => id !== equipmentId)
          : [...current.substitutionUnavailableEquipment, equipmentId]
      };
    });
  }, []);

  const checkSubstitution = useCallback(async () => {
    const exerciseId = currentExerciseId(state.sessionState);
    const sessionId = readActiveSessionId();
    if (!exerciseId || !sessionId) return;

    setState((current) => ({ ...current, substitutionChecking: true }));
    try {
      const account = await loadAccountDetail();
      const csrfToken = typeof account.csrf_token === "string" ? account.csrf_token : "";
      const outcome = await requestSessionSubstitution(sessionId, exerciseId, state.substitutionUnavailableEquipment, csrfToken);
      setState((current) => ({ ...current, substitutionChecking: false, substitutionResult: { exerciseId, outcome } }));
    }
    catch {
      setState((current) => ({ ...current, substitutionChecking: false, substitutionResult: { exerciseId, outcome: { ok: false } } }));
    }
  }, [state.sessionState, state.substitutionUnavailableEquipment]);

  // "Use this instead": the athlete then logs the substitute's own sets and
  // marks the exercise done as usual - nothing is recorded until a set is.
  const chooseSubstitute = useCallback(() => {
    const result = state.substitutionResult;
    const exerciseId = currentExerciseId(state.sessionState);
    if (!result || !exerciseId || result.exerciseId !== exerciseId) return false;
    const outcome = result.outcome as JsonRecord;
    const output = (outcome?.result as JsonRecord | undefined)?.substitution_output as JsonRecord | undefined;
    if (outcome?.ok !== true || (outcome.result as JsonRecord | undefined)?.substitution_status !== "substitution_applied" || !output) {
      return false;
    }
    const substituteId = String(output.target_exercise_id ?? "");
    const edgeId = String(output.substitution_edge_id ?? "");
    if (!substituteId || !edgeId) return false;
    const name = typeof outcome.substitute_display_name === "string" && outcome.substitute_display_name ? outcome.substitute_display_name : swapName(substituteId);
    setState((current) => ({
      ...current,
      actionPanel: null,
      substitutionResult: null,
      chosenSwaps: { ...current.chosenSwaps, [exerciseId]: { exerciseId, substituteId, edgeId, name } }
    }));
    return true;
  }, [state.sessionState, state.substitutionResult]);

  // Back to the planned exercise (before any of the swap's sets are logged).
  const cancelSubstitute = useCallback((exerciseId: string) => {
    setState((current) => {
      const { [exerciseId]: _dropped, ...rest } = current.chosenSwaps;
      return { ...current, chosenSwaps: rest };
    });
  }, []);

  const uploadVideo = useCallback(async (file: File | undefined, caption: string) => {
    const exerciseId = currentExerciseId(state.sessionState);
    const sessionId = readActiveSessionId();
    const exercise = currentStepExercise(state.sessionState);
    if (!exerciseId || !sessionId) return false;

    const validationError = validateSessionVideoFeedbackClientSide(file);
    if (validationError) {
      setState((current) => ({ ...current, videoError: validationError }));
      return false;
    }

    setState((current) => ({ ...current, videoUploading: true, videoError: null }));
    try {
      const account = await loadAccountDetail();
      const csrfToken = typeof account.csrf_token === "string" ? account.csrf_token : "";
      const exerciseLabel = String(exercise?.display_name ?? exercise?.exercise_name ?? exerciseId ?? "Exercise");
      await uploadSessionVideoFeedback({ sessionId, exerciseId, exerciseLabel, file: file as File, caption }, csrfToken);
      setState((current) => ({ ...current, videoUploading: false, actionPanel: null }));
      return true;
    }
    catch (error) {
      setState((current) => ({
        ...current,
        videoUploading: false,
        videoError: error instanceof Error ? error.message : "Video could not be uploaded."
      }));
      return false;
    }
  }, [state.sessionState]);

  const splitSession = useCallback(async () => {
    return runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, { type: "SPLIT_SESSION" }, csrfToken);
    }, true);
  }, [runMutation]);

  // Out of time or done for the day: keep what was logged and record the rest
  // as not done, in one step. The same events as "Stop and return later"
  // then "Finish without remaining work" - if the second fails, the session
  // waits at that return choice, so nothing is lost.
  const finishNow = useCallback(async () => {
    if (!window.confirm("Finish this session now? What you've logged is kept and the remaining exercises are recorded as not done.")) return false;
    return runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, { type: "SPLIT_SESSION" }, csrfToken);
      await postAthleteSessionEvent(sessionId, { type: "RETURN_SKIP" }, csrfToken);
    }, true);
  }, [runMutation]);

  const returnContinue = useCallback(async () => {
    return runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, { type: "RETURN_CONTINUE" }, csrfToken);
    }, true);
  }, [runMutation]);

  const returnSkip = useCallback(async () => {
    return runMutation(async (sessionId, csrfToken) => {
      await postAthleteSessionEvent(sessionId, { type: "RETURN_SKIP" }, csrfToken);
    }, true);
  }, [runMutation]);

  const loadHowto = useCallback(async (exerciseId: string) => {
    if (!exerciseId) return;

    const cached = howtoCache.get(exerciseId);
    if (cached) {
      setState((current) => ({ ...current, howto: { exerciseId, status: "loaded", ...cached } }));
      return;
    }

    setState((current) => ({ ...current, howto: { exerciseId, status: "loading" } }));
    try {
      // A repeat of an exercise in the session ("back_squat__r2") shows its exercise's how-to.
      const contentId = exerciseId.replace(/__r[0-9]+$/, "");
      const [content, referenceMediaResult] = await Promise.all([
        loadExerciseContent(contentId),
        loadExerciseReferenceMedia(contentId).catch(() => null)
      ]);
      const referenceMedia = (referenceMediaResult?.reference_media as JsonRecord | undefined) ?? null;
      howtoCache.set(exerciseId, { content, referenceMedia });
      setState((current) => (current.howto?.exerciseId === exerciseId
        ? { ...current, howto: { exerciseId, status: "loaded", content, referenceMedia } }
        : current));
    }
    catch {
      setState((current) => (current.howto?.exerciseId === exerciseId
        ? { ...current, howto: { exerciseId, status: "error" } }
        : current));
    }
  }, []);

  return {
    ...state,
    refresh,
    startSession,
    completeStep,
    openActionPanel,
    closeActionPanel,
    setSkipReasonCode,
    confirmSkipWithReason,
    confirmPainReport,
    setRpeValue,
    rateEffort,
    confirmRpeReport,
    setBorgValue,
    confirmBorgReport,
    setCr10Value,
    confirmCr10Report,
    confirmCompleteGroup,
    setGroupAmrapRoundsCompleted,
    setGroupAmrapExtraReps,
    confirmAmrapResult,
    setGroupEmomRoundsCompleted,
    setGroupEmomRoundsMissed,
    confirmEmomResult,
    setGroupForTimeElapsedSeconds,
    setGroupForTimeHitTimeCap,
    confirmForTimeResult,
    setGroupScaled,
    openExtraSetPanel,
    closeExtraSetPanel,
    setExtraSetReps,
    setExtraSetLoadValue,
    setExtraSetLoadUnit,
    confirmExtraSetReport,
    logSet,
    openAddExercisePanel,
    closeAddExercisePanel,
    setAddExerciseSelectedId,
    setAddExerciseReps,
    setAddExerciseLoadValue,
    setAddExerciseLoadUnit,
    confirmAddExercise,
    toggleSubstitutionEquipment,
    checkSubstitution,
    chooseSubstitute,
    cancelSubstitute,
    uploadVideo,
    splitSession,
    finishNow,
    returnContinue,
    returnSkip,
    stopRestTimer,
    loadHowto
  };
}
