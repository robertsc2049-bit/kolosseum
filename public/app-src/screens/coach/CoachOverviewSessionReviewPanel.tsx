import React from "react";

import { type JsonRecord } from "../../api/transport";
import { formatDate, sentenceCase } from "../../utils/format";
import { reviewFlags, useCoachOverviewSessionReview } from "./useCoachOverviewSessionReview";

const REVIEW_QUEUE_SHOWN = 5;

// DEV NOTE: part of FULL-UI-03's Coach Overview dashboard - ported from
// app.js's (removed) renderCoachDashboard() open-sessions/review-queue
// rendering blocks. See useCoachOverviewSessionReview.ts's DEV NOTE for
// the data-source simplification and why "Connected athletes" stays
// legacy. Both "Open live status" and "Review record" buttons dispatch
// the same kolosseum:open-session-review event the dashboard's removed
// dashboard-action branch used to (app.js's own listener for that event
// still owns the setView("review") navigation).
function openReview(athleteUserId: string, sessionId: string) {
  document.dispatchEvent(
    new CustomEvent("kolosseum:open-session-review", { detail: { athlete_user_id: athleteUserId, ...(sessionId ? { session_id: sessionId } : {}) } })
  );
}

function SessionCard({ record, athleteName, badgeClass, buttonLabel }: {
  record: JsonRecord;
  athleteName: string;
  badgeClass: string;
  buttonLabel: string;
}) {
  const athleteUserId = String(record.athlete_user_id ?? "");
  return (
    <article className="record-card dashboard-record-card">
      <div>
        <h4>{athleteName}</h4>
        <p>{String(record.session_title || "Training session")}</p>
        <p className="muted small">
          {sentenceCase(String(record.session_status ?? "recorded"))}
          {Number(record.planned_work_item_count ?? 0) > 0 ? ` · ${Number(record.planned_work_item_count)} exercises` : ""}
        </p>
        {reviewFlags(record).map((flag) => <p key={flag} className="dashboard-flag">{flag}</p>)}
      </div>
      <div className="record-meta">
        <span className={badgeClass === "complete" ? "muted small" : `badge ${badgeClass}`}>{formatDate(record.updated_at ?? record.created_at)}</span>
        <button className="button secondary small-button" type="button" aria-label={`${buttonLabel}: ${athleteName}, ${String(record.session_title || "Training session")}, ${formatDate(record.updated_at ?? record.created_at)}`} onClick={() => openReview(athleteUserId, String(record.session_id ?? ""))}>
          {buttonLabel}
        </button>
      </div>
    </article>
  );
}

export function CoachOverviewOpenSessionsPanel() {
  const { loading, error, openSessions, athleteNamesById } = useCoachOverviewSessionReview();

  if (loading && openSessions.length === 0) {
    return <p className="muted small">Loading open sessions…</p>;
  }

  if (error) {
    return <p role="status" className="muted small error">{error}</p>;
  }

  if (openSessions.length === 0) {
    return (
      <div className="empty-state dashboard-empty-state">
        <h4>No open sessions</h4>
        <p>No connected athlete currently has an open recorded session.</p>
      </div>
    );
  }

  return (
    <>
      {openSessions.slice(0, 8).map((record, index) => {
        const athleteUserId = String(record.athlete_user_id ?? "");
        return (
          <SessionCard
            key={String(record.artefact_id ?? record.session_id ?? index)}
            record={record}
            athleteName={athleteNamesById[athleteUserId] ?? "Connected athlete"}
            badgeClass="neutral"
            buttonLabel="Open live status"
          />
        );
      })}
    </>
  );
}

export function CoachOverviewReviewQueuePanel() {
  const { loading, error, awaitingReview, athleteNamesById } = useCoachOverviewSessionReview();

  if (loading && awaitingReview.length === 0) {
    return <p className="muted small">Loading completed sessions…</p>;
  }

  if (error) {
    return <p role="status" className="muted small error">{error}</p>;
  }

  if (awaitingReview.length === 0) {
    return (
      <div className="empty-state dashboard-empty-state">
        <h4>No completed session records</h4>
        <p>Completed athlete sessions will appear here once they're recorded.</p>
      </div>
    );
  }

  return (
    <>
      {awaitingReview.slice(0, REVIEW_QUEUE_SHOWN).map((record, index) => {
        const athleteUserId = String(record.athlete_user_id ?? "");
        return (
          <SessionCard
            key={String(record.artefact_id ?? record.session_id ?? index)}
            record={record}
            athleteName={athleteNamesById[athleteUserId] ?? "Connected athlete"}
            badgeClass="complete"
            buttonLabel="Review"
          />
        );
      })}
      {awaitingReview.length > REVIEW_QUEUE_SHOWN ? <p className="muted small dashboard-more">{`${awaitingReview.length - REVIEW_QUEUE_SHOWN} more in Review.`}</p> : null}
    </>
  );
}
