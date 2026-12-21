import { tryAgain } from "../../utils/friendlyError";
import React, { useEffect, useState } from "react";

import { loadAthleteRelationshipsMine } from "../../api/accountRelationshipsClient";
import { loadAthleteOnboardingState, loadTrainingWeek, trainOnMyOwn, TRAINING_SCOPE_CHANGED_EVENT } from "../../api/athleteOnboardingClient";
import { loadAccountDetail } from "../../api/client";
import { type JsonRecord } from "../../api/transport";
import { revealSection } from "../../components/GuideChecklist";
import { InfoTooltip } from "../../components/InfoTooltip";
import { InstallAppPrompt } from "../../components/InstallAppPrompt";
import { type DayItem, type ExerciseOption, TrainingDayEditor, newDayItem, toExerciseOption } from "../../components/TrainingDayEditor";
import { countdownLabel, formatDate, programmeReentryNote, sentenceCase, titleCase } from "../../utils/format";
import { useAthleteToday } from "./useAthleteToday";
import { TodayCoachInvitations } from "../account/AccountCoachInvitationsPanel";

// DEV NOTE: FULL-UI-14C Today screen - ported from app.js's renderToday()/
// renderTodayProgramme()/renderTodayResolvedLoad()/renderTodayNotes()/
// renderTodayEvent(). Session execution (createSession/startSession/the
// Session view itself) stays fully legacy - see the "Create session" and
// "Continue session" handlers below, both of which trigger the existing
// legacy flow rather than reimplementing it. "Recent activity"
// (today-history-count-root/today-recent-activity-root) is its own React
// island now too - see AthleteTodayRecentActivityPanel.tsx/
// useAthleteTodayRecentActivity.ts.

const MESSAGE_STATE_COPY: Record<string, { icon: string; heading: string; body: string; badgeLabel: string; badgeClass: string }> = {
  no_current_assignment: {
    icon: "P",
    heading: "No programme yet",
    body: "Your coach hasn't assigned you a programme yet. Ask them to assign one - your sessions show here once they do.",
    badgeLabel: "No programme",
    badgeClass: "neutral"
  },
  relationship_ended: {
    icon: "C",
    heading: "Your coaching has ended",
    body: "Your coach no longer sets your sessions, so their programme has stopped. You can keep training on your own: build your week in My training and your sessions follow it. If a new coach invites you, the invitation shows here.",
    badgeLabel: "Coaching ended",
    badgeClass: "partial"
  },
  missing_strength_reference: {
    icon: "!",
    heading: "Waiting on a strength reference",
    body: "This programme needs a working-max reference your coach hasn't recorded yet. Ask your coach to add it to your profile before you can continue.",
    badgeLabel: "Reference needed",
    badgeClass: "partial"
  },
  programme_complete: {
    icon: "✓",
    heading: "Programme complete",
    body: "You've completed every session in this programme. Your coach will assign what's next.",
    badgeLabel: "Complete",
    badgeClass: "complete"
  },
  no_session: {
    icon: "+",
    heading: "No session is open",
    body: "Start your next session from this programme when you're ready to train.",
    badgeLabel: "No session",
    badgeClass: "neutral"
  },
  session_already_complete: {
    icon: "✓",
    heading: "Session done",
    body: "You've finished your last session. Start the next one from this programme when you're ready.",
    badgeLabel: "Session done",
    badgeClass: "complete"
  }
};

// An athlete with nothing assigned and no accepted coach is training on their
// own: "ask your coach" is the wrong message - point them at building their
// week instead.
const SELF_COACHED_COPY = {
  icon: "P",
  heading: "Your training",
  body: "You're training without a coach: your sessions follow the training week you set up in My training. Until you build one, you choose the exercises for each session when you start it.",
  badgeLabel: "Self-coached",
  badgeClass: "neutral"
};

// Once they've built their own week, their sessions follow it - no more
// "you choose the exercises for each session".
const OWN_WEEK_COPY = {
  ...SELF_COACHED_COPY,
  body: "You're training without a coach: your sessions follow the training week you built in My training. Start a session when you're ready to train, or change your week there."
};

// Chose "My coach sets them" at onboarding but no coach has been accepted
// yet: not self-coached, and nobody to "ask to assign" yet either.
const WAITING_FOR_COACH_COPY = {
  icon: "C",
  heading: "Waiting for your coach",
  body: "You chose to have a coach set your sessions. When a coach invites you, the invitation shows here - accept it and they assign your programme.",
  badgeLabel: "Waiting for coach",
  badgeClass: "neutral"
};

const SESSION_IN_PROGRESS_COPY = {
  icon: "▶",
  heading: "Session in progress",
  body: "You've started a session and not finished it yet - carry on where you left off.",
  badgeLabel: "In progress",
  badgeClass: "active"
};

type CoachState = "coached" | "waiting" | "self";

// Whether an athlete with nothing assigned has an accepted coach, is
// waiting for one, or trains on their own - asked only in that state. Null
// while unknown, so no message shows early.
function useCoachState(needed: boolean, refreshKey: unknown): CoachState | null {
  const [coachState, setCoachState] = useState<CoachState | null>(null);
  useEffect(() => {
    if (!needed) return undefined;
    let cancelled = false;
    (async () => {
      const relationships = await loadAthleteRelationshipsMine();
      if (relationships.some((relationship) => relationship.relationship_state === "accepted")) return "coached" as const;
      const onboarding = await loadAthleteOnboardingState().catch(() => ({} as JsonRecord));
      const fields = (((onboarding.current_effective_declaration ?? {}) as JsonRecord).fields ?? {}) as JsonRecord;
      return fields.execution_scope === "coach_managed" ? "waiting" as const : "self" as const;
    })()
      .then((next) => { if (!cancelled) setCoachState(next); })
      .catch(() => { if (!cancelled) setCoachState("coached"); });
    return () => { cancelled = true; };
  }, [needed, refreshKey]);
  return needed ? coachState : null;
}

const isRecord = (value: unknown): value is JsonRecord => value !== null && typeof value === "object" && !Array.isArray(value);

// My training itself, opened - not just the top of the page it's on.
function openTrainingSetup() {
  (document.getElementById("athleteOnboardingNav") as HTMLElement | null)?.click();
  revealSection('[data-testid="my-training"]');
}

// After coaching ends, or while still waiting for a coach: switch to
// training on their own, then open My training to build their week.
function TrainOnMyOwnButton({ label }: { label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function choose() {
    setBusy(true);
    setError(null);
    try {
      const account = await loadAccountDetail();
      await trainOnMyOwn(typeof account.csrf_token === "string" ? account.csrf_token : "");
      document.dispatchEvent(new CustomEvent("kolosseum:data-changed"));
      document.dispatchEvent(new CustomEvent(TRAINING_SCOPE_CHANGED_EVENT));
      document.dispatchEvent(new CustomEvent("kolosseum:today-changed"));
      openTrainingSetup();
    }
    catch (caught) {
      const code = (caught as { code?: string } | null)?.code ?? (caught instanceof Error ? caught.message : "");
      setError(String(code).includes("coach_still_active") ? "You still have a coach, so they set your sessions. End the coaching on your profile first." : tryAgain("That didn't save."));
    }
    finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button className="button primary" type="button" disabled={busy} onClick={() => void choose()}>{label}</button>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </>
  );
}

function todaySessionLabel(session: JsonRecord | null): string {
  if (!session) return "";
  const parts: string[] = [];
  if (session.template_block_name) parts.push(`Block: ${String(session.template_block_name)}`);
  if (Number.isInteger(session.template_week_index_global)) {
    parts.push(`Week ${session.template_week_index_global}`);
  }
  if (Number.isInteger(session.template_session_index) && session.total_session_count) {
    parts.push(`Session ${Number(session.template_session_index) + 1} of ${session.total_session_count}`);
  }
  return parts.join(" · ");
}

function countsFromSession(sessionState: JsonRecord | null) {
  return {
    completed: Array.isArray(sessionState?.completed_exercises) ? (sessionState!.completed_exercises as unknown[]) : [],
    remaining: Array.isArray(sessionState?.remaining_exercises) ? (sessionState!.remaining_exercises as unknown[]) : [],
    dropped: Array.isArray(sessionState?.dropped_exercises) ? (sessionState!.dropped_exercises as unknown[]) : []
  };
}

function sessionClassification(sessionState: JsonRecord | null): { label: string; className: string } {
  const counts = countsFromSession(sessionState);
  const total = counts.completed.length + counts.remaining.length + counts.dropped.length;
  const currentStep = sessionState?.current_step as JsonRecord | undefined;

  if (currentStep?.type === "RETURN_DECISION") return { label: "Return decision", className: "active" };
  if (total > 0 && counts.remaining.length === 0 && counts.dropped.length > 0) {
    return { label: "Partially completed", className: "partial" };
  }
  if (total > 0 && counts.remaining.length === 0) return { label: "Completed", className: "complete" };
  if (sessionState?.started === true) return { label: "In progress", className: "active" };
  return { label: "Planned", className: "neutral" };
}

function statusBadge(today: JsonRecord | null, sessionState: JsonRecord | null): { label: string; className: string } {
  const stateKey = String(today?.state ?? "service_unavailable");
  if (stateKey === "service_unavailable") return { label: "Unavailable", className: "partial" };
  const messageCopy = MESSAGE_STATE_COPY[stateKey];
  if (messageCopy) return { label: messageCopy.badgeLabel, className: messageCopy.badgeClass };
  return sessionClassification(sessionState);
}

function createSessionButtonLabel(today: JsonRecord | null): string {
  const stateKey = String(today?.state ?? "service_unavailable");
  if (stateKey === "session_already_complete") return "Start next session";
  if (stateKey === "no_session") return "Start session";
  if (stateKey === "ok") return "Create another session";
  return "Create session";
}

function requestCreateSession() {
  document.dispatchEvent(new CustomEvent("kolosseum:create-session"));
}

// DEV NOTE: reuses the sidebar's own always-bound [data-view="session"] nav
// item rather than reimplementing setView("session") - same pure-navigation
// pattern used elsewhere (see AthleteHistoryPanels.tsx's openProgramme).
function continueToSession() {
  (document.querySelector('[data-view="session"]') as HTMLElement | null)?.click();
}

// A self-coached athlete's session that's started but not finished (the
// server reports it as "continue"): carry on with it, never start another
// on top - that stranded the half-logged one (walkthrough 11).
function selfCoachedOpenSession(today: JsonRecord | null): boolean {
  const session = today?.session && typeof today.session === "object" ? (today.session as JsonRecord) : null;
  return !today?.coach_user_id && today?.state === "no_current_assignment" && session?.action === "continue" && Boolean(session.session_id);
}

export function AthleteTodayCreateSessionButton() {
  const { today } = useAthleteToday();
  const coachedWithOpenSession = Boolean(today?.coach_user_id) && today?.state === "ok";
  const [picking, setPicking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [options, setOptions] = useState<ExerciseOption[]>([]);

  // A self-coached athlete with no week of their own (and no programme still
  // running) logs what they train today: they choose today's exercises first.
  async function start() {
    if (today?.coach_user_id) { requestCreateSession(); return; }
    setChecking(true);
    try {
      const week = await loadTrainingWeek();
      if (week.week || week.programme_in_progress === true) { requestCreateSession(); return; }
      setOptions(Array.isArray(week.exercise_options) ? (week.exercise_options as JsonRecord[]).map(toExerciseOption) : []);
      setPicking(true);
    }
    catch {
      requestCreateSession();
    }
    finally {
      setChecking(false);
    }
  }

  if (picking) {
    return (
      <TodaysSessionPicker
        options={options}
        onStart={(items) => { setPicking(false); document.dispatchEvent(new CustomEvent("kolosseum:create-session", { detail: { todays_exercises: items } })); }}
        onCancel={() => setPicking(false)}
      />
    );
  }
  // A coached athlete with today's session open just opens it (the card
  // below); a second session would skip them ahead in their programme.
  // Likewise a self-coached session in progress: the card's "Continue
  // session" carries on with it.
  // And nothing while Today itself couldn't be loaded (the card has Retry),
  // or once the coaching has ended (the card has Train on my own).
  if (today?.state === "relationship_ended" || coachedWithOpenSession || selfCoachedOpenSession(today) || String(today?.state ?? "service_unavailable") === "service_unavailable") return null;
  return (
    <button className="button primary" type="button" disabled={checking} onClick={() => void start()}>
      {createSessionButtonLabel(today)}
    </button>
  );
}

// "What are you training today?": the exercises, sets and reps for this
// session only - logged set by set like any session, more can be added as
// they go. Building a week in My training makes this unnecessary.
export function TodaysSessionPicker({ options, onStart, onCancel }: {
  options: ExerciseOption[];
  onStart: (items: DayItem[]) => void;
  onCancel: () => void;
}) {
  const [items, setItems] = useState<DayItem[]>([newDayItem()]);
  const ready = items.length > 0 && items.every((item) => item.exercise_id);
  return (
    <div className="panel my-training todays-session" data-testid="todays-session">
      <h3>What are you training today?</h3>
      <p className="muted small">Choose today's exercises - you log what you actually lift, set by set, and can add more as you go. Build your week in My training to have your sessions planned for you.</p>
      <TrainingDayEditor label="Today" items={items} options={options} onChange={setItems} />
      <div className="button-row">
        <button className="button primary" type="button" disabled={!ready} onClick={() => onStart(items)}>Start session</button>
        <button className="button secondary" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function todayItemName(item: JsonRecord): string {
  return String(item.display_name ?? "") || sentenceCase(String(item.exercise_id ?? "").replace(/__r[0-9]+$/u, ""));
}

// "3 x 5, 70 kg": sets and reps, then the weight or effort if there is one.
function todayItemWork(item: JsonRecord): string {
  const range = isRecord(item.rep_range) ? item.rep_range : null;
  const span = (value: unknown, one: unknown, unit: string) => isRecord(value) ? `${Number(value.minimum)}-${Number(value.maximum)}${unit}` : Number(one) > 0 ? `${Number(one)}${unit}` : "";
  // A sprint's distance or a hold's time, where that's the work.
  const reps = item.distance_value ? span(item.distance_range, item.distance_value, item.distance_unit === "feet" ? " ft" : " m")
    : item.duration_seconds ? span(item.duration_range, item.duration_seconds, " s")
    : range ? `${Number(range.minimum)}-${Number(range.maximum)}` : item.reps !== undefined && item.reps !== null ? String(item.reps) : "";
  const load = isRecord(item.resolved_load) ? (item.resolved_load as JsonRecord) : null;
  const intensity = isRecord(item.intensity) ? (item.intensity as JsonRecord) : null;
  const work = item.sets ? `${Number(item.sets)}${reps ? ` × ${reps}` : ` set${Number(item.sets) === 1 ? "" : "s"}`}` : "";
  const weight = load && Number.isFinite(Number(load.value)) ? `${Number(load.maximum_value) > Number(load.value) ? `${load.value}–${load.maximum_value}` : load.value} ${String(load.unit ?? "kg")}`
    : intensity?.type === "load" ? `${intensity.value} ${String(intensity.unit ?? "kg")}`
      : ["rpe", "borg", "cr10"].includes(String(intensity?.type)) ? `${String(intensity!.type) === "borg" ? "Borg" : String(intensity!.type).toUpperCase()} ${intensity!.value}` : "";
  return [work, weight].filter(Boolean).join(", ");
}

export function AthleteTodaySessionCard() {
  const { loading, today, sessionState, actorType, refresh } = useAthleteToday();
  const unassigned = today?.state === "no_current_assignment";
  // /coach-workspace/relationships/mine is athlete-only (403 for anyone else).
  const coachState = useCoachState(unassigned && (actorType === "" || actorType === "athlete"), today);
  const selfCoached = unassigned && coachState === "self";
  const waitingForCoach = unassigned && coachState === "waiting";
  const inProgress = unassigned && selfCoachedOpenSession(today);
  const unassignedCopy = inProgress ? SESSION_IN_PROGRESS_COPY : selfCoached ? (today?.own_week === true ? OWN_WEEK_COPY : SELF_COACHED_COPY) : waitingForCoach ? WAITING_FOR_COACH_COPY : null;
  const badge = unassignedCopy ? { label: unassignedCopy.badgeLabel, className: unassignedCopy.badgeClass } : statusBadge(today, sessionState);

  if (loading && !today) {
    return (
      <div className="panel session-hero">
        <div className="panel-kicker">
          <span>Your session</span>
          <span className="badge neutral">Loading…</span>
        </div>
      </div>
    );
  }

  const stateKey = String(today?.state ?? "service_unavailable");

  if (stateKey === "service_unavailable") {
    return (
      <div className="panel session-hero">
        <div className="panel-kicker">
          <span>Your session</span>
          <span className={`badge ${badge.className}`}>{badge.label}</span>
        </div>
        <div className="empty-state">
          <div className="empty-icon">!</div>
          <h3>Today is unavailable right now</h3>
          <p>{tryAgain("Your current programme could not be loaded.")}</p>
          <button className="button secondary" type="button" onClick={() => refresh()}>Retry</button>
        </div>
      </div>
    );
  }

  const assignment = (today?.assignment ?? null) as JsonRecord | null;
  const session = (today?.session ?? null) as JsonRecord | null;
  const notes = Array.isArray(today?.notes) ? (today!.notes as JsonRecord[]) : [];
  const messageCopy = unassignedCopy ?? MESSAGE_STATE_COPY[stateKey];
  const plannedItems = (Array.isArray(session?.planned_items) ? (session!.planned_items as JsonRecord[]) : []).filter((item) => !["warm_up", "cool_down"].includes(String(item.segment ?? "")));
  const resolvedLoad = plannedItems.find((item) => isRecord(item.resolved_load))?.resolved_load as JsonRecord | undefined;
  const activityId = String(assignment?.activity_id ?? "training");
  const sessionNotes = session?.template_session_coaching_notes;

  return (
    <div className="panel session-hero">
      <div className="panel-kicker">
        <span>Your session</span>
        <span className={`badge ${badge.className}`}>{badge.label}</span>
      </div>

      {assignment ? (
        <div className="today-programme-summary">
          <p className="muted"><strong>{String(assignment.template_name || "Assigned programme")}</strong></p>
          <p className="muted">{todaySessionLabel(session)}</p>
        </div>
      ) : null}

      {messageCopy && !(unassigned && coachState === null) ? (
        <div className="empty-state">
          <div className="empty-icon">{messageCopy.icon}</div>
          <h3>{messageCopy.heading}</h3>
          <p>{messageCopy.body}</p>
          {stateKey === "session_already_complete" && isRecord(today?.reentry) ? (
            <p className="today-reentry-note" data-testid="today-reentry-note">{programmeReentryNote(today!.reentry as JsonRecord)}</p>
          ) : null}
          {inProgress
            ? <button className="button primary" type="button" onClick={continueToSession}>Continue session</button>
            : selfCoached ? <button className="button secondary" type="button" onClick={openTrainingSetup}>My training</button> : null}
          {(waitingForCoach || selfCoached) && !inProgress ? <TodayCoachInvitations /> : null}
          {stateKey === "relationship_ended" ? (
            <>
              {session?.action === "continue" ? <button className="button secondary" type="button" onClick={continueToSession}>Finish the session you started</button> : null}
              <TrainOnMyOwnButton label="Train on my own" />
              <TodayCoachInvitations />
            </>
          ) : null}
          {waitingForCoach && !inProgress ? <TrainOnMyOwnButton label="Train on my own for now" /> : null}
        </div>
      ) : null}

      {stateKey === "ok" ? (
        <div>
          <h3 className="today-session-title">{session?.template_session_title ? String(session.template_session_title) : `${titleCase(activityId)} session`}</h3>
          {sessionNotes ? <p className="muted">{String(sessionNotes)}</p> : null}
          {(() => {
            const { completed, remaining, dropped } = countsFromSession(sessionState);
            const total = completed.length + remaining.length + dropped.length;
            return completed.length > 0 ? <p className="muted">{`${completed.length} of ${total} exercises done`}</p> : null;
          })()}
          {plannedItems.length ? (
            <ul className="today-exercises">
              {plannedItems.map((item, index) => (
                <li key={`${String(item.exercise_id ?? index)}_${index}`}><span>{todayItemName(item)}</span><strong>{todayItemWork(item)}</strong></li>
              ))}
            </ul>
          ) : null}
          {resolvedLoad ? (
            <p className="muted small today-resolved-load-note">Weights worked out from your max<InfoTooltip label="About today's working weight">This is calculated from your recorded strength reference and the programme's prescribed percentage for today's session.</InfoTooltip></p>
          ) : null}
          <button className="button primary wide" type="button" onClick={continueToSession}>{sessionState?.started === true ? "Continue session" : "Open session"}</button>
        </div>
      ) : null}

      {notes.length > 0 ? (
        <div className="today-notes">
          <p className="eyebrow">From your coach</p>
          <ul className="today-notes-list">
            {notes.map((note) => (
              <li key={String(note.note_id ?? note.created_at_iso8601)}>
                {String(note.note_text ?? "")}
                <br />
                <small className="muted">{formatDate(note.created_at_iso8601)}</small>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

    </div>
  );
}

// Kept below everything to do with today's training.
export function AthleteTodayInstallPrompt() {
  const { today } = useAthleteToday();
  return today ? <InstallAppPrompt /> : null;
}

export function AthleteTodayEventCard() {
  const { today } = useAthleteToday();
  const stateKey = String(today?.state ?? "service_unavailable");
  if (stateKey === "service_unavailable") return null;

  const event = (today?.event ?? null) as JsonRecord | null;
  if (!event) return null;

  if (event.status === "unavailable") {
    return (
      <div className="panel compact-panel event-countdown-card">
        <div className="panel-kicker">
          <span>Next event</span>
          <span className="badge neutral">Unavailable</span>
        </div>
        <strong className="large-number">—</strong>
        <h3>This event is no longer available</h3>
        <p className="muted">{titleCase(event.reason ?? "event_unavailable")}</p>
      </div>
    );
  }

  return (
    <div className="panel compact-panel event-countdown-card">
      <div className="panel-kicker">
        <span>Next event</span>
        <span className="badge neutral">{titleCase(event.event_type ?? "event")}</span>
      </div>
      <strong className="large-number">{countdownLabel(event.event_date)}</strong>
      <h3>{String(event.event_name || "Event")}</h3>
      <p className="muted">
        {formatDate(event.event_date)}
        {event.location ? ` · ${String(event.location)}` : ""}
      </p>
      <a className="button secondary small-button" href="/account/events/calendar.ics">Export calendar (.ics)</a>
    </div>
  );
}
