import { tryAgain } from "../../utils/friendlyError";
import React, { useEffect, useMemo, useRef, useState } from "react";

import { type JsonRecord } from "../../api/transport";
import { FormVideoViewer } from "../../components/FormVideoViewer";
import { InfoTooltip } from "../../components/InfoTooltip";
import { PhoneDisclosure } from "../../components/PhoneDisclosure";
import { formatDate, sentenceCase, titleCase } from "../../utils/format";
import { type MarkedFrame, clock, markedFrameFrom } from "../../utils/poseAngles";
import { sportLabel } from "../../utils/sportLabel";
import { exercisesDoneLabel } from "./AthleteTodayRecentActivityPanel";
import { useTrainingHistory } from "./useTrainingHistory";
import { topPersonalRecord } from "../../utils/personalRecords";
import { finishedEarly } from "../../utils/sessionSummary";

// DEV NOTE: FULL-UI-16C athlete training history - ported from app.js's
// populateHistoryFilterOptions()/applyHistoryFilters()/
// clearHistoryFilters()/renderHistoryList()/historyRecordCard()/
// openHistoryDetail()/renderHistoryDetail()/renderVideoSubmissionCard().
// Filtering is server-side (a real round-trip per "Apply filters" click,
// unlike Marketplace's client-side search) - draft filter values are only
// sent to the server when Apply is clicked, matching legacy exactly.
// "Clear filters" is a cheap client-side reset back to the last unfiltered
// fetch, no round-trip, also matching legacy.

function exerciseName(exercise: JsonRecord | undefined): string {
  if (exercise?.display_name) return String(exercise.display_name);
  if (exercise?.exercise_name) return String(exercise.exercise_name);
  const id = exercise?.exercise_id ?? exercise?.item_id;
  return id ? sentenceCase(id) : "Exercise";
}

function VideoSubmissionCard({ submission }: { submission: JsonRecord }) {
  const [show, setShow] = useState<{ frame: MarkedFrame } | null>(null);
  const feedback = Array.isArray(submission.feedback) ? (submission.feedback as JsonRecord[]) : [];
  const reviewed = submission.review_status === "reviewed";
  return (
    <div className="history-exercise-row video-feedback-submission">
      <div>
        <strong>{String(submission.exercise_label || "Exercise")}</strong>
        <span className={`badge ${reviewed ? "complete" : "neutral"}`}>{reviewed ? "Reviewed" : "Awaiting review"}</span>
      </div>
      <FormVideoViewer
        src={String(submission.url ?? "")}
        poster={submission.thumbnail_url ? String(submission.thumbnail_url) : undefined}
        label={`${String(submission.exercise_label || "Exercise")} video`}
        show={show}
      />
      {submission.caption ? <p className="muted">{String(submission.caption)}</p> : null}
      {feedback.map((entry, entryIndex) => {
        const frame = markedFrameFrom(entry.marked_frame);
        return (
          <React.Fragment key={entryIndex}>
            <p className="muted exercise-coaching-note">Coach: {String(entry.feedback_text ?? "")}</p>
            {frame ? <button type="button" className="button secondary" onClick={() => setShow({ frame })}>See the moment your coach marked ({clock(frame.time_seconds)})</button> : null}
          </React.Fragment>
        );
      })}
    </div>
  );
}

// A split (stopping part-way) and what came of it, in plain words.
function stoppedPartWay(detail: JsonRecord): string {
  if (!detail.split_entered) return "No";
  const decision = String(detail.split_return_decision ?? "");
  if (/continue/iu.test(decision)) return "Yes - came back and carried on";
  if (/skip/iu.test(decision)) return "Yes - finished there";
  return detail.execution_status === "completed" ? "Yes" : "Yes - not finished yet";
}

function dispatchContinueSession(sessionId: string) {
  document.dispatchEvent(new CustomEvent("kolosseum:continue-history-session", { detail: { session_id: sessionId } }));
}

type DraftFilters = {
  status: string;
  dateFrom: string;
  dateTo: string;
  activityId: string;
  templateId: string;
  eventId: string;
};

const EMPTY_FILTERS: DraftFilters = { status: "", dateFrom: "", dateTo: "", activityId: "", templateId: "", eventId: "" };

export function AthleteHistoryPanel() {
  const { loading, error, sessions, unfilteredSessions, selectedSessionId, detail, detailVideoSubmissions, detailSummary, detailLoading, detailError, applyFilters, clearFilters, refresh, openDetail, closeDetail } = useTrainingHistory();
  const [draft, setDraft] = useState<DraftFilters>(EMPTY_FILTERS);
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selectedSessionId) return;
    if (window.matchMedia?.("(max-width: 900px)").matches) window.scrollTo?.(0, 0);
    else detailRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [selectedSessionId]);

  const filterOptions = useMemo(() => {
    const activities = new Set<string>();
    const programmes = new Map<string, string>();
    const events = new Map<string, string>();

    for (const session of unfilteredSessions) {
      if (session.activity_id) activities.add(String(session.activity_id));
      const provenance = session.provenance as JsonRecord | undefined;
      const programme = provenance?.programme as JsonRecord | undefined;
      if (programme?.template_id) programmes.set(String(programme.template_id), String(programme.template_name || programme.template_id));
      const eventRecord = provenance?.event as JsonRecord | undefined;
      if (eventRecord?.event_id) events.set(String(eventRecord.event_id), String(eventRecord.event_name || eventRecord.event_id));
    }

    return { activities: [...activities], programmes: [...programmes.entries()], events: [...events.entries()] };
  }, [unfilteredSessions]);

  function handleApply() {
    applyFilters({
      status: draft.status,
      date_from: draft.dateFrom,
      date_to: draft.dateTo,
      activity_id: draft.activityId,
      template_id: draft.templateId,
      event_id: draft.eventId
    });
  }

  function handleClear() {
    setDraft(EMPTY_FILTERS);
    clearFilters();
  }

  const selectedSession = sessions.find((session) => session.session_id === selectedSessionId);
  const programme = detail?.provenance ? ((detail.provenance as JsonRecord).programme as JsonRecord | undefined) : undefined;
  const assignment = detail?.provenance ? ((detail.provenance as JsonRecord).assignment as JsonRecord | undefined) : undefined;
  const event = detail?.provenance ? ((detail.provenance as JsonRecord).event as JsonRecord | undefined) : undefined;
  const canContinue = detail?.execution_status === "ready" || detail?.execution_status === "in_progress";
  const exercises = Array.isArray(detail?.exercises) ? (detail!.exercises as JsonRecord[]) : [];
  const addedExercises = Array.isArray(detail?.added_exercises) ? (detail!.added_exercises as JsonRecord[]) : [];
  const splitReturnEvents = Array.isArray(detail?.split_return_events) ? (detail!.split_return_events as JsonRecord[]) : [];

  return (
    <div className="history-layout" data-open={Boolean(selectedSessionId)}>
      <div className="history-filters">
        <PhoneDisclosure label="Filters" openLabel="Hide filters" count={Object.values(draft).filter(Boolean).length}>
        <label className="field">
          <span>Status</span>
          <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
            <option value="">All statuses</option>
            <option value="ready">Ready</option>
            <option value="in_progress">In progress</option>
            <option value="completed">Completed</option>
            <option value="partial">Partial</option>
          </select>
        </label>
        <label className="field">
          <span>From</span>
          <input type="date" value={draft.dateFrom} onChange={(e) => setDraft({ ...draft, dateFrom: e.target.value })} />
        </label>
        <label className="field">
          <span>To</span>
          <input type="date" value={draft.dateTo} onChange={(e) => setDraft({ ...draft, dateTo: e.target.value })} />
        </label>
        <label className="field">
          <span>Activity</span>
          <select value={draft.activityId} onChange={(e) => setDraft({ ...draft, activityId: e.target.value })}>
            <option value="">All activities</option>
            {filterOptions.activities.map((id) => <option value={id} key={id}>{sportLabel(id)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Programme</span>
          <select value={draft.templateId} onChange={(e) => setDraft({ ...draft, templateId: e.target.value })}>
            <option value="">All programmes</option>
            {filterOptions.programmes.map(([id, name]) => <option value={id} key={id}>{name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Event</span>
          <select value={draft.eventId} onChange={(e) => setDraft({ ...draft, eventId: e.target.value })}>
            <option value="">All events</option>
            {filterOptions.events.map(([id, name]) => <option value={id} key={id}>{name}</option>)}
          </select>
        </label>
        <div className="button-row">
          <button className="button primary" type="button" onClick={handleApply}>Apply filters</button>
          <button className="button secondary" type="button" onClick={handleClear}>Clear filters</button>
        </div>
        </PhoneDisclosure>
      </div>

      {loading && sessions.length === 0 ? (
        <div className="panel empty-state">
          <div className="empty-icon">…</div>
          <h3>Loading history…</h3>
          <p>Fetching your session history.</p>
        </div>
      ) : null}

      {error ? (
        <div className="panel empty-state">
          <div className="empty-icon">!</div>
          <h3>History could not be loaded</h3>
          <p>{tryAgain("Training history could not be fetched.")}</p>
          <button className="button primary" type="button" onClick={() => refresh()}>Retry</button>
        </div>
      ) : null}

      <div className="record-list">
        {sessions.length === 0 ? (
          !loading && !error ? (
            <div className="panel empty-state">
              <h3>No sessions recorded</h3>
              <p>Your session history will appear here.</p>
            </div>
          ) : null
        ) : (
          [...sessions].reverse().map((session, index) => {
            const executionStatus = String(session.execution_status ?? session.status ?? "recorded");
            const provenance = session.provenance as JsonRecord | undefined;
            const programmeName = (provenance?.programme as JsonRecord | undefined)?.template_name;
            const eventName = (provenance?.event as JsonRecord | undefined)?.event_name;
            const droppedCount = Number(session.dropped_count ?? 0);

            return (
              <article
                className="history-row interactive"
                key={String(session.session_id ?? index)}
                data-history-detail-id={String(session.session_id ?? "")}
                role="button"
                tabIndex={0}
                onClick={() => openDetail(String(session.session_id))}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    openDetail(String(session.session_id));
                  }
                }}
              >
                <div>
                  <h3>{String(session.session_title || programmeName || "Training session")}</h3>
                  <p className="muted small">
                    {[formatDate(session.updated_at ?? session.created_at), eventName ? String(eventName) : "", executionStatus === "completed" ? "" : sentenceCase(executionStatus === "ready" ? "started" : executionStatus), executionStatus === "completed" ? "" : exercisesDoneLabel(session), droppedCount ? `${droppedCount} dropped` : ""].filter(Boolean).join(" · ")}
                  </p>
                  {session.lifted ? <p className="history-lifted">{String(session.lifted)}</p> : null}
                </div>
                <span className={`history-state is-${executionStatus}`} aria-hidden="true">{executionStatus === "completed" ? "✓" : "›"}</span>
              </article>
            );
          })
        )}
      </div>

      {selectedSessionId ? (
        <div className="panel history-detail-panel" ref={detailRef}>
          {detailLoading ? (
            <div className="panel-header"><div><p className="eyebrow">Session detail</p><h3>Loading…</h3></div></div>
          ) : detailError ? (
            <>
              <div className="panel-header">
                <div><p className="eyebrow">Session detail</p><h3>Could not load this session</h3></div>
                <button className="button secondary" type="button" onClick={closeDetail}>All sessions</button>
              </div>
              <p className="muted">{detailError}</p>
            </>
          ) : detail ? (
            <>
              <div className="panel-header">
                <div>
                  <p className="eyebrow">Session detail</p>
                  <h3>{String(detail.session_title || selectedSession?.session_title || programme?.template_name || "Training session")}</h3>
                  <p className="muted">{formatDate(selectedSession?.updated_at ?? detail.created_at)} · {sentenceCase(detail.execution_status)}</p>
                </div>
                <div className="button-row">
                  {canContinue ? (
                    <button className="button primary" type="button" onClick={() => dispatchContinueSession(String(detail.session_id))}>Continue session</button>
                  ) : null}
                  <button className="button secondary" type="button" onClick={closeDetail}>All sessions</button>
                </div>
              </div>

              <div className="history-facts">
                <div><span>Status</span><strong>{sentenceCase(detail.execution_status)}</strong></div>
                <div><span>Stopped part-way<InfoTooltip label="About stopping part-way">Whether this session was stopped before the end - with "Finish session now", or "Stop and return later" - and what happened after.</InfoTooltip></span><strong>{stoppedPartWay(detail)}</strong></div>
                <div><span>Programme</span><strong>{programme ? `${String(programme.template_name)} (v${String(programme.template_version)})` : "Not recorded"}</strong></div>
                <div><span>Assignment</span><strong>{assignment?.assignment_status ? sentenceCase(assignment.assignment_status) : "Not recorded"}</strong></div>
                <div><span>Event</span><strong>{String(event?.event_name || "No linked event")}</strong></div>
              </div>

              {detailSummary ? (
                <div className="history-facts">
                  <div><span>Exercises done</span><strong>{String(detailSummary.prescribed_items_completed)}</strong></div>
                  <div><span>Skipped or not done</span><strong>{String(detailSummary.prescribed_items_skipped)}</strong></div>
                  <div><span>Not reached</span><strong>{String(detailSummary.prescribed_items_remaining)}</strong></div>
                  {finishedEarly(detailSummary) ? (
                    <div><span>Finished early</span><strong>Yes</strong></div>
                  ) : (
                    <>
                      {Number(detailSummary.split_event_count) > 0 ? (
                        <div><span>Paused</span><strong>{`${String(detailSummary.split_event_count)} time${Number(detailSummary.split_event_count) === 1 ? "" : "s"}`}</strong></div>
                      ) : null}
                      {Number(detailSummary.return_continue_count) > 0 ? (
                        <div><span>Came back and carried on</span><strong>{String(detailSummary.return_continue_count)}</strong></div>
                      ) : null}
                      {Number(detailSummary.return_skip_count) > 0 ? (
                        <div><span>Came back and skipped the rest</span><strong>{String(detailSummary.return_skip_count)}</strong></div>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}

              <div className="panel-header"><div><p className="eyebrow">Planned versus recorded</p><h4>Exercises</h4></div></div>
              <div>
                {exercises.map((exercise, index) => {
                  const planned = exercise.planned as JsonRecord | undefined;
                  const recordedState = String(exercise.recorded_state ?? "");
                  const substitution = exercise.substitution as JsonRecord | undefined;
                  const extraSets = Array.isArray(exercise.extra_sets) ? (exercise.extra_sets as JsonRecord[]) : [];
                  return (
                    <div className="history-exercise-row" key={String(exercise.exercise_id ?? index)}>
                      <strong>{exerciseName(planned)}</strong>
                      <span className={`badge ${recordedState === "completed" ? "complete" : recordedState === "dropped" ? "partial" : "neutral"}`}>
                        {sentenceCase(recordedState)}
                      </span>
                      {exercise.skip_reason ? <small>Skip reason: {sentenceCase(exercise.skip_reason)}</small> : null}
                      {exercise.pain_reported ? <small>{exercise.pain_area && exercise.pain_area !== "other" ? `Pain reported (${String(exercise.pain_area) === "lumbar_low" ? "lower back" : String(exercise.pain_area)})` : "Pain reported"}</small> : null}
                      {exercise.rpe_reported ? <small>RPE reported: {String(exercise.rpe_reported)}</small> : null}
                      {exercise.borg_reported ? <small>Borg reported: {String(exercise.borg_reported)}</small> : null}
                      {exercise.cr10_reported !== null && exercise.cr10_reported !== undefined ? <small>CR10 reported: {String(exercise.cr10_reported)}</small> : null}
                      {substitution ? <small>{`Swapped for ${sentenceCase(String(substitution.substituted_exercise_id).replace(/__r[0-9]+$/u, ""))}`}</small> : null}
                      {(Array.isArray(exercise.set_logs) ? (exercise.set_logs as JsonRecord[]) : []).map((log, _i, logs) => (
                        <small key={`set-${String(log.set_index)}`}>
                          Set {String(log.set_index)}: {String(log.reps)} reps
                          {log.load_value !== null && log.load_value !== undefined ? ` @ ${String(log.load_value)}${String(log.load_unit ?? "")}` : ""}
                          {log === topPersonalRecord([...logs, ...extraSets]) ? <> <span className="badge active">PR</span></> : null}
                        </small>
                      ))}
                      {extraSets.map((extraSet, extraSetIndex) => (
                        <small key={extraSetIndex}>
                          Extra set: {String(extraSet.reps)} reps
                          {extraSet.load_value !== null && extraSet.load_value !== undefined ? ` @ ${String(extraSet.load_value)}${String(extraSet.load_unit ?? "")}` : ""}
                          {extraSet === topPersonalRecord([...(Array.isArray(exercise.set_logs) ? (exercise.set_logs as JsonRecord[]) : []), ...extraSets]) ? <> <span className="badge active">PR</span></> : null}
                        </small>
                      ))}
                    </div>
                  );
                })}
              </div>

              {addedExercises.length > 0 ? (
                <>
                  <div className="panel-header"><div><p className="eyebrow">Extra work</p><h4>Added exercises</h4></div></div>
                  <div>
                    {addedExercises.map((added, index) => {
                      const sets = Array.isArray(added.sets) ? (added.sets as JsonRecord[]) : [];
                      return (
                        <div className="history-exercise-row" key={String(added.exercise_id ?? index)}>
                          <strong>{exerciseName(added)}</strong>
                          {sets.map((set, setIndex) => (
                            <small key={setIndex}>
                              {String(set.reps)} reps
                              {set.load_value !== null && set.load_value !== undefined ? ` @ ${String(set.load_value)}${String(set.load_unit ?? "")}` : ""}
                              {set === topPersonalRecord(sets) ? <> <span className="badge active">PR</span></> : null}
                            </small>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : null}

              {detailVideoSubmissions.length > 0 ? (
                <>
                  <div className="panel-header"><div><p className="eyebrow">Form-check videos</p><h4>Video feedback</h4></div></div>
                  <div>
                    {detailVideoSubmissions.map((submission, index) => <VideoSubmissionCard key={String(submission.submission_id ?? index)} submission={submission} />)}
                  </div>
                </>
              ) : null}

              {splitReturnEvents.length > 0 ? (
                <>
                  <div className="panel-header"><div><p className="eyebrow">Split and return record</p><h4>Events</h4></div></div>
                  <div className="record-list">
                    {splitReturnEvents.map((event, index) => (
                      <div className="history-exercise-row" key={index}>
                        <strong>{titleCase(event.type)}</strong>
                        <small>{formatDate(event.created_at)}</small>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
