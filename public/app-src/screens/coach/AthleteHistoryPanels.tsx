import React from "react";

import { type JsonRecord } from "../../api/transport";
import { InfoTooltip } from "../../components/InfoTooltip";
import { countdownLabel, formatDate, sentenceCase, strengthSourceLabel } from "../../utils/format";
import { useAthleteHistory } from "./useAthleteHistory";
import { topPersonalRecord } from "../../utils/personalRecords";
import { CoachProgrammePrintButton } from "./CoachProgrammePrintButton";
import { AthleteEquipmentView } from "./AthleteEquipmentView";
import { AthleteProgrammeAdjust } from "./AthleteProgrammeAdjust";
import { AthleteReadinessLightening } from "./AthleteReadinessLightening";
import { sportLabel } from "../../utils/sportLabel";

// DEV NOTE: current programme, current event, and the assignment/
// strength/bodyweight/event-link/session history lists from
// public/app.js's renderAthleteDetail() (part of FULL-UI-04B). Note
// history is already React (see AthleteCoachNotesPanel.tsx); the
// metric-card counts (athleteDetailAssignmentCount etc.), the overall
// panel hide/show and the status line stay legacy-owned since they're
// shared with note data that isn't moving. Session history's "Review"
// and "Add note" buttons used to be bound by legacy's
// bindAthleteDetailActions() via data-athlete-detail-action delegation -
// now retired since nothing in a legacy-rendered DOM carries that
// attribute any more - and are replaced by two reverse-bridge custom
// events (kolosseum:open-session-review,
// kolosseum:open-session-note-form) that app.js listens for and handles
// exactly as bindAthleteDetailActions() used to, since both actions
// (switching to the Review view with an athlete pre-selected; revealing
// the legacy note-creation form) reach into legacy-only state/DOM
// (elements.reviewAthlete, loadCoachReview(), elements.athleteDetailNoteForm).

function EmptyState({ heading, detail }: { heading: string; detail: string }) {
  return (
    <div className="empty-state compact-empty">
      <h4>{heading}</h4>
      <p>{detail}</p>
    </div>
  );
}

function recordDate(record: JsonRecord): string {
  return String(
    record.updated_at_iso8601 ??
      record.requested_at_iso8601 ??
      record.created_at_iso8601 ??
      record.stored_effective_at ??
      record.updated_at ??
      record.created_at ??
      ""
  );
}

function titleCase(value: unknown): string {
  return String(value ?? "")
    .replaceAll("_", " ")
    .replace(/\b\w/gu, (letter) => letter.toUpperCase());
}

function findTemplate(templateId: unknown, templates: JsonRecord[]): JsonRecord | null {
  const id = String(templateId ?? "");
  return templates.find((template) => String(template.template_id ?? "") === id) ?? null;
}

function findEvent(eventId: unknown, events: JsonRecord[]): JsonRecord | null {
  const id = String(eventId ?? "");
  return events.find((eventRecord) => String(eventRecord.event_id ?? "") === id) ?? null;
}

function eventPlanOf(eventRecord: JsonRecord | null): JsonRecord | null {
  return eventRecord?.event_plan && typeof eventRecord.event_plan === "object"
    ? (eventRecord.event_plan as JsonRecord)
    : null;
}

// DEV NOTE: click the legacy nav button before setting the hash, not
// after - clicking it also runs legacy's reverse-sync
// (syncRouteFromElement), which serializes the *entityless* route for
// the view being switched to and would otherwise clobber a
// template_id/event_id-bearing hash set beforehand.
function openProgramme(templateId: string) {
  (document.querySelector('[data-view="templates"]') as HTMLElement | null)?.click();
  if (templateId) location.hash = `#/coach/programmes/${encodeURIComponent(templateId)}`;
}

function openEvent(eventId: string) {
  (document.querySelector('[data-view="events"]') as HTMLElement | null)?.click();
  if (eventId) location.hash = `#/coach/events/${encodeURIComponent(eventId)}`;
}

function exerciseDisplayName(exerciseId: unknown, exercises: JsonRecord[]): string {
  const found = exercises.find((exercise) => exercise.exercise_id === exerciseId);
  return String(found?.display_name ?? sentenceCase(exerciseId));
}

function convertedStrengthValue(value: unknown, sourceUnit: string, displayUnit: string): number | null {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  if (sourceUnit === displayUnit) return Number(numeric.toFixed(3));
  const converted = sourceUnit === "kg" ? numeric * 2.2046226218487757 : numeric / 2.2046226218487757;
  return Number(converted.toFixed(3));
}

function formatStrengthReferenceSummary(benchmark: JsonRecord, displayUnit: unknown): string {
  const sourceValue = Number(benchmark.value ?? benchmark.source_value ?? 0);
  const sourceUnit = benchmark.unit === "lb" || benchmark.source_unit === "lb" ? "lb" : "kg";
  const targetUnit = displayUnit === "lb" ? "lb" : "kg";
  const converted = convertedStrengthValue(sourceValue, sourceUnit, targetUnit);
  const conversionText = sourceUnit === targetUnit ? "" : ` · ${converted} ${targetUnit}`;
  const sourceNote = String(benchmark.source_note ?? "").trim();

  return [
    strengthSourceLabel(benchmark.basis ?? benchmark.source_type),
    `${sourceValue} ${sourceUnit}${conversionText}`,
    `Effective ${String(benchmark.effective_date ?? "")}`,
    sourceNote ? `Source: ${sourceNote}` : ""
  ]
    .filter(Boolean)
    .join(" · ");
}

function historyArray(detail: JsonRecord | null, field: string): JsonRecord[] {
  return Array.isArray(detail?.[field]) ? (detail![field] as JsonRecord[]) : [];
}

export function AthleteCurrentProgrammeCard() {
  const { athleteUserId, loading, error, detail, templates } = useAthleteHistory();
  if (!athleteUserId) return null;
  if (error) return <p role="status" className="muted small error">{error}</p>;
  if (loading && !detail) return null;

  const currentAssignment =
    detail?.current_assignment && typeof detail.current_assignment === "object"
      ? (detail.current_assignment as JsonRecord)
      : null;

  if (!currentAssignment) {
    return <EmptyState heading="No programme assignment" detail="No programme assignment exists for this athlete." />;
  }

  const template = findTemplate(currentAssignment.template_id, templates);
  const templateId = String(currentAssignment.template_id ?? "");

  return (
    <article className="record-card">
      <div>
        <h4>{String(template?.template_name ?? currentAssignment.template_id ?? "Programme")}</h4>
        <p>
          Version {Number(currentAssignment.template_version ?? template?.template_version ?? 0)} ·{" "}
          {formatDate(recordDate(currentAssignment))}
        </p>
      </div>
      <div className="record-actions">
        <button className="button secondary small-button" type="button" onClick={() => openProgramme(templateId)}>
          Open programme
        </button>
        <CoachProgrammePrintButton athleteUserId={athleteUserId} />
      </div>
      <AthleteEquipmentView athleteUserId={athleteUserId} />
      <AthleteProgrammeAdjust athleteUserId={athleteUserId} />
      <AthleteReadinessLightening athleteUserId={athleteUserId} />
    </article>
  );
}

export function AthleteCurrentEventCard() {
  const { athleteUserId, loading, error, detail, events } = useAthleteHistory();
  if (!athleteUserId) return null;
  if (error) return <p role="status" className="muted small error">{error}</p>;
  if (loading && !detail) return null;

  const currentEventLink =
    detail?.current_event_link && typeof detail.current_event_link === "object"
      ? (detail.current_event_link as JsonRecord)
      : null;

  if (!currentEventLink) {
    return <EmptyState heading="No event link" detail="The current assignment is not linked to an event." />;
  }

  const linkedEvent = findEvent(currentEventLink.event_id, events);
  const linkedEventPlan = eventPlanOf(linkedEvent);
  const eventId = String(currentEventLink.event_id ?? "");

  return (
    <article className="record-card">
      <div>
        <h4>{String(linkedEventPlan?.event_name ?? currentEventLink.event_id ?? "Event")}</h4>
        <p>
          {linkedEventPlan?.event_date ? formatDate(linkedEventPlan.event_date) : "Date not available"}
          {linkedEventPlan?.event_date ? ` · ${countdownLabel(linkedEventPlan.event_date)}` : ""}
        </p>
      </div>
      <button className="button secondary small-button" type="button" onClick={() => openEvent(eventId)}>
        Open event
      </button>
    </article>
  );
}

export function AthleteAssignmentHistoryList() {
  const { athleteUserId, loading, error, detail, templates } = useAthleteHistory();
  const records = historyArray(detail, "assignment_history");
  if (!athleteUserId) return null;
  if (error) return <p role="status" className="muted small error">{error}</p>;
  if (loading && !detail) return null;

  if (records.length === 0) {
    return <EmptyState heading="No assignment history" detail="Programme assignments will appear here after they are recorded." />;
  }

  return (
    <>
      {records.map((assignment, index) => {
        const template = findTemplate(assignment.template_id, templates);
        const templateId = String(assignment.template_id ?? "");
        return (
          <article className="record-card" key={String(assignment.assignment_id ?? index)}>
            <div>
              <h4>{String(template?.template_name ?? assignment.template_id ?? "Programme")}</h4>
              <p>
                {sportLabel(String(assignment.activity_id ?? ""))} · {formatDate(recordDate(assignment))}
              </p>
            </div>
            <div className="record-meta">
              <span className="badge neutral">
                Version {Number(assignment.template_version ?? template?.template_version ?? 0)}
              </span>
              <button className="button secondary small-button" type="button" onClick={() => openProgramme(templateId)}>
                Open
              </button>
            </div>
          </article>
        );
      })}
    </>
  );
}

export function AthleteStrengthHistoryList() {
  const { athleteUserId, loading, error, detail, exercises } = useAthleteHistory();
  const records = historyArray(detail, "strength_profile_history");
  if (!athleteUserId) return null;
  if (error) return <p role="status" className="muted small error">{error}</p>;
  if (loading && !detail) return null;

  if (records.length === 0) {
    return <EmptyState heading="No strength history" detail="Saved strength-reference profiles will appear here." />;
  }

  return (
    <>
      {records.map((profile, index) => {
        const benchmarks = Array.isArray(profile.benchmarks) ? (profile.benchmarks as JsonRecord[]) : [];
        const benchmarkText = benchmarks.length
          ? benchmarks
              .map(
                (benchmark) =>
                  `${exerciseDisplayName(benchmark.exercise_id, exercises)}: ${formatStrengthReferenceSummary(benchmark, profile.preferred_weight_unit)}`
              )
              .join(" · ")
          : "No strength references";

        return (
          <article className="record-card" key={String(profile.profile_id ?? index)}>
            <div>
              <h4>
                {benchmarks.length} strength reference{benchmarks.length === 1 ? "" : "s"}
              </h4>
              <p>{benchmarkText}</p>
            </div>
            <span className="badge neutral">{formatDate(recordDate(profile))}</span>
          </article>
        );
      })}
    </>
  );
}

export function AthleteBodyweightHistoryList() {
  const { athleteUserId, loading, error, detail } = useAthleteHistory();
  const records = historyArray(detail, "bodyweight_history");
  if (!athleteUserId) return null;
  if (error) return <p role="status" className="muted small error">{error}</p>;
  if (loading && !detail) return null;

  if (records.length === 0) {
    return <EmptyState heading="No bodyweight history" detail="Saved bodyweight records will appear here." />;
  }

  return (
    <>
      {records.map((record, index) => (
        <article className="record-card" key={String(record.record_id ?? index)}>
          <div>
            <h4>
              {Number(record.bodyweight)} {String(record.unit ?? "")}
            </h4>
          </div>
          <span className="badge neutral">{formatDate(record.effective_at as string | undefined)}</span>
        </article>
      ))}
    </>
  );
}

export function AthleteEventLinkHistoryList() {
  const { athleteUserId, loading, error, detail, events } = useAthleteHistory();
  const records = historyArray(detail, "event_link_history");
  if (!athleteUserId) return null;
  if (error) return <p role="status" className="muted small error">{error}</p>;
  if (loading && !detail) return null;

  if (records.length === 0) {
    return <EmptyState heading="No event-link history" detail="Event links will appear here after this athlete is linked to an event." />;
  }

  return (
    <>
      {records.map((link, index) => {
        const linkedEvent = findEvent(link.event_id, events);
        const linkedEventPlan = eventPlanOf(linkedEvent);
        return (
          <article className="record-card" key={String(link.link_id ?? index)}>
            <div>
              <h4>{String(linkedEventPlan?.event_name ?? link.event_id ?? "Event")}</h4>
              <p>
                {titleCase(link.lifecycle_action ?? link.link_state)}
                {link.unlink_reason ? ` · ${titleCase(link.unlink_reason)}` : ""} · {formatDate(recordDate(link))}
              </p>
            </div>
            <span className="badge neutral">{titleCase(link.link_state)}</span>
          </article>
        );
      })}
    </>
  );
}

function openSessionReview(athleteUserId: string) {
  document.dispatchEvent(
    new CustomEvent("kolosseum:open-session-review", { detail: { athlete_user_id: athleteUserId } })
  );
}

function openSessionNoteForm(sessionId: string, artefactId: string, exerciseIds: string[]) {
  document.dispatchEvent(
    new CustomEvent("kolosseum:open-session-note-form", { detail: { session_id: sessionId, artefact_id: artefactId, exercise_ids: exerciseIds } })
  );
}

export function AthleteSessionHistoryList() {
  const { athleteUserId, loading, error, detail } = useAthleteHistory();
  const records = historyArray(detail, "session_history");
  if (!athleteUserId) return null;
  if (error) return <p role="status" className="muted small error">{error}</p>;
  if (loading && !detail) return null;

  if (records.length === 0) {
    return <EmptyState heading="No session history" detail="Coach-managed session records will appear here after execution begins." />;
  }

  return (
    <>
      {records.map((session, index) => {
        const skipReasons = Array.isArray(session.skip_reasons) ? (session.skip_reasons as unknown[]) : [];
        const substitutions = Array.isArray(session.substitutions) ? (session.substitutions as JsonRecord[]) : [];
        const rpeReports = Array.isArray(session.rpe_reports) ? (session.rpe_reports as JsonRecord[]) : [];
        const borgReports = Array.isArray(session.borg_reports) ? (session.borg_reports as JsonRecord[]) : [];
        const cr10Reports = Array.isArray(session.cr10_reports) ? (session.cr10_reports as JsonRecord[]) : [];
        const extraSetReports = Array.isArray(session.extra_set_reports) ? (session.extra_set_reports as JsonRecord[]) : [];
        const setLogs = Array.isArray(session.set_logs) ? (session.set_logs as JsonRecord[]) : [];
        // Logged sets grouped per exercise: "Back Squat 3×144kg, 3×144kg, 2×144kg".
        const setLogsByExercise = new Map<string, JsonRecord[]>();
        for (const log of setLogs) {
          const list = setLogsByExercise.get(String(log.exercise_id)) ?? [];
          list.push(log);
          setLogsByExercise.set(String(log.exercise_id), list);
        }
        const extraExerciseReports = Array.isArray(session.extra_exercise_reports) ? (session.extra_exercise_reports as JsonRecord[]) : [];

        return (
          <article className="record-card" key={String(session.session_id ?? index)}>
            <div>
              <h4>{String(session.session_title || "Training session")}</h4>
              <p>{formatDate(session.updated_at as string | undefined)}</p>
              {skipReasons.length > 0 ? (
                <p className="muted small">Skipped: {skipReasons.map((reason) => titleCase(reason)).join(", ")}</p>
              ) : null}
              {substitutions.length > 0 ? (
                <p className="muted small">
                  Substituted:{" "}
                  {substitutions
                    .map((entry) => `${sentenceCase(entry.exercise_id)} → ${sentenceCase(entry.substituted_exercise_id)}`)
                    .join(", ")}
                </p>
              ) : null}
              {rpeReports.length > 0 ? (
                <p className="muted small">
                  RPE: {rpeReports.map((entry) => `${sentenceCase(entry.exercise_id)} ${Number(entry.rpe_value)}`).join(", ")}
                </p>
              ) : null}
              {borgReports.length > 0 ? (
                <p className="muted small">
                  Borg: {borgReports.map((entry) => `${sentenceCase(entry.exercise_id)} ${Number(entry.borg_value)}`).join(", ")}
                </p>
              ) : null}
              {cr10Reports.length > 0 ? (
                <p className="muted small">
                  CR10: {cr10Reports.map((entry) => `${sentenceCase(entry.exercise_id)} ${Number(entry.cr10_value)}`).join(", ")}
                </p>
              ) : null}
              {setLogsByExercise.size > 0 ? (
                <p className="muted small">
                  Sets:{" "}
                  {[...setLogsByExercise].map(([exerciseId, logs]) => { const record = topPersonalRecord(logs); return `${sentenceCase(exerciseId)} ${logs
                    .map((log) => `${Number(log.reps)}${log.load_value !== null && log.load_value !== undefined ? `×${Number(log.load_value)}${String(log.load_unit ?? "")}` : ""}${log === record ? " (PR)" : ""}`)
                    .join(", ")}`; }).join("; ")}
                </p>
              ) : null}
              {extraSetReports.length > 0 ? (
                <p className="muted small">
                  Extra sets:{" "}
                  {extraSetReports
                    .map((entry) => `${sentenceCase(entry.exercise_id)} ${Number(entry.reps)} reps${entry.load_value !== null && entry.load_value !== undefined ? ` @ ${Number(entry.load_value)}${String(entry.load_unit ?? "")}` : ""}${entry.is_pr === true ? " (PR)" : ""}`)
                    .join(", ")}
                </p>
              ) : null}
              {extraExerciseReports.length > 0 ? (
                <p className="muted small">
                  Added exercises:{" "}
                  {extraExerciseReports
                    .map((entry) => `${sentenceCase(entry.exercise_id)} ${Number(entry.reps)} reps${entry.load_value !== null && entry.load_value !== undefined ? ` @ ${Number(entry.load_value)}${String(entry.load_unit ?? "")}` : ""}${entry.is_pr === true ? " (PR)" : ""}`)
                    .join(", ")}
                </p>
              ) : null}
              {session.split_return_decision ? (
                <p className="muted small">
                  Return decision: {titleCase(session.split_return_decision)}
                  <InfoTooltip label="About return decision">Records whether the athlete continued the remaining work when they came back, or ended the session there.</InfoTooltip>
                </p>
              ) : null}
            </div>

            <div className="record-meta">
              <span className="badge neutral">{sentenceCase(session.session_status ?? "recorded")}</span>
              {session.pain_reported ? <span className="badge partial">Pain reported</span> : null}
              {session.split_entered ? (
                <span className="badge partial">
                  Split session
                  <InfoTooltip label="About split session">A split happens when this session was stopped part-way through with "Stop and return later," then resumed or finished afterward.</InfoTooltip>
                </span>
              ) : null}
              <button
                className="button secondary small-button"
                type="button"
                onClick={() => openSessionReview(athleteUserId)}
              >
                Review
              </button>
              <button
                className="button secondary small-button"
                type="button"
                onClick={() => openSessionNoteForm(
                  String(session.session_id ?? ""),
                  String(session.artefact_id ?? ""),
                  Array.isArray(session.exercise_ids) ? (session.exercise_ids as string[]) : []
                )}
              >
                Add note
              </button>
            </div>
          </article>
        );
      })}
    </>
  );
}
