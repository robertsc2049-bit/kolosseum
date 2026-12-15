import React from "react";

import { type JsonRecord } from "../../api/transport";
import { titleCase } from "../../utils/format";
import { topPersonalRecord } from "../../utils/personalRecords";

// What the athlete actually did in a session, for the coach reviewing it:
// every planned exercise in programme order with the sets logged against it
// ("Set 1 · 5 × 102.5 kg", PRs marked), their effort ratings, any swap, any
// extra sets, then exercises they added and anything skipped. Read from the
// session's entry in /coach-workspace/athlete-detail's session_history - the
// same record the athlete profile's history shows.

export type SessionWorkState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; session: JsonRecord | null };

const list = (value: unknown): JsonRecord[] => (Array.isArray(value) ? (value as JsonRecord[]) : []);

// "custom_farmer_carry" -> "Farmer Carry"; a repeat "back_squat__r2" -> "Back Squat".
export function exerciseLabel(exerciseId: string, names: ReadonlyMap<string, string>): string {
  const base = exerciseId.replace(/__r\d+$/u, "");
  return names.get(exerciseId) ?? names.get(base) ?? titleCase(base.replace(/^custom_/u, ""));
}

function formatNumber(value: unknown): string {
  const n = Number(value);
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

export function setDose(entry: JsonRecord): string {
  const reps = Number(entry.reps);
  const repsText = `${reps} rep${reps === 1 ? "" : "s"}`;
  if (entry.load_value === null || entry.load_value === undefined || entry.load_value === "") return repsText;
  return `${reps} × ${formatNumber(entry.load_value)} ${String(entry.load_unit ?? "kg")}`;
}

const SKIP_REASONS: Record<string, string> = {
  equipment_unavailable: "equipment unavailable",
  time_constraint: "short of time",
  pain_or_discomfort: "pain or discomfort",
  fatigue: "fatigue",
  other: "other reason"
};
export const skipReasonText = (code: string) => SKIP_REASONS[code] ?? (code ? titleCase(code).toLowerCase() : "no reason given");

export function painText(area: string): string {
  if (!area || area === "unspecified" || area === "not_sure") return "Pain reported on this exercise";
  if (area === "other") return "Pain reported on this exercise (somewhere else)";
  return `Pain reported on this exercise - ${area.replaceAll("_", " ")}`;
}

// The CR10 words the athlete chose from (SessionEffortCard.tsx).
function effortWord(value: number): string {
  const words = ["rest", "very, very easy", "easy", "moderate", "somewhat hard", "hard", "hard+", "very hard", "very hard+", "near max", "maximal"];
  return words[Math.max(0, Math.min(10, Math.round(value)))];
}

// One row per set: an edited set appears once, as its latest log.
function latestSets(logs: JsonRecord[]): JsonRecord[] {
  const bySet = new Map<number, JsonRecord>();
  for (const log of [...logs].sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0))) bySet.set(Number(log.set_index), log);
  return [...bySet.values()].sort((a, b) => Number(a.set_index) - Number(b.set_index));
}

export function ReviewSessionWork({ athleteName, work, exerciseNames }: {
  athleteName: string;
  work: SessionWorkState;
  exerciseNames: ReadonlyMap<string, string>;
}) {
  const firstName = athleteName.split(" ")[0] || "The athlete";
  const heading = <h4>{`What ${firstName} did`}</h4>;
  if (work.status === "loading") {
    return <section className="review-session-work">{heading}<p className="muted small">Loading the logged work…</p></section>;
  }
  if (work.status === "error" || !work.session) {
    return <section className="review-session-work">{heading}<p className="muted small">The logged work for this session isn't available right now.</p></section>;
  }

  const session = work.session;
  const setLogs = list(session.set_logs);
  const extraSets = list(session.extra_set_reports);
  const ratings = [
    ...list(session.rpe_reports).map((entry) => [String(entry.exercise_id), `RPE ${formatNumber(entry.rpe_value)}`]),
    ...list(session.borg_reports).map((entry) => [String(entry.exercise_id), `Borg ${formatNumber(entry.borg_value)}`]),
    ...list(session.cr10_reports).map((entry) => [String(entry.exercise_id), `CR10 ${formatNumber(entry.cr10_value)}`])
  ];
  // A swap: the planned exercise -> what was done instead (from the swap's
  // sets too, for an exercise not yet marked done).
  const swaps = new Map([
    ...setLogs.filter((log) => typeof log.substitute_for === "string" && log.substitute_for).map((log) => [String(log.substitute_for), String(log.exercise_id)] as [string, string]),
    ...list(session.substitutions).map((entry) => [String(entry.exercise_id), String(entry.substituted_exercise_id)] as [string, string])
  ]);
  const swappedIn = new Set(swaps.values());
  const planned = (Array.isArray(session.exercise_ids) ? (session.exercise_ids as unknown[]) : []).map(String);
  // Sets logged against an exercise that isn't in the plan still show, after
  // the planned ones; a swap's sets show under the exercise it replaced.
  const order = [...planned, ...setLogs.map((log) => String(log.exercise_id)).filter((id) => !planned.includes(id) && !swappedIn.has(id))]
    .filter((id, index, all) => all.indexOf(id) === index);
  const added = list(session.extra_exercise_reports);
  const skipped = (Array.isArray(session.skip_reasons) ? (session.skip_reasons as unknown[]) : []).map(String);
  // Per exercise (newer records): why it was skipped, and where it hurt.
  const skipsById = new Map(list(session.skips).map((entry) => [String(entry.exercise_id), String(entry.reason_code ?? "")]));
  const painById = new Map(list(session.pain_reports).map((entry) => [String(entry.exercise_id), String(entry.pain_area ?? "")]));
  const load = session.session_load && typeof session.session_load === "object" ? (session.session_load as JsonRecord) : null;

  return (
    <section className="review-session-work" aria-label={`What ${firstName} did`}>
      {heading}
      {load ? (
        <p className="review-session-load">{`${firstName} rated the session ${formatNumber(load.srpe)} out of 10 (${effortWord(Number(load.srpe))}) · ${formatNumber(load.minutes)} min`}</p>
      ) : null}
      {order.length === 0 ? <p className="muted small">No exercises are recorded for this session.</p> : null}
      <ol className="review-work-list">
        {order.map((exerciseId) => {
          const swappedFor = swaps.get(exerciseId);
          const sets = latestSets(setLogs.filter((log) => String(log.exercise_id) === exerciseId && !log.substitute_for));
          const swapSets = swappedFor ? latestSets(setLogs.filter((log) => String(log.exercise_id) === swappedFor && String(log.substitute_for ?? "") === exerciseId)) : [];
          const extras = extraSets.filter((entry) => String(entry.exercise_id) === exerciseId);
          const record = topPersonalRecord([...sets, ...extras]);
          const swapRecord = topPersonalRecord(swapSets);
          const effort = ratings.filter(([id]) => id === exerciseId).map(([, text]) => text);
          return (
            <li className="review-work-exercise" key={exerciseId}>
              <div className="review-work-head">
                <strong>{exerciseLabel(exerciseId, exerciseNames)}</strong>
                {effort.map((text) => <span className="badge neutral" key={text}>{text}</span>)}
              </div>
              {swappedFor ? <p className="muted small">{`Swapped for ${exerciseLabel(swappedFor, exerciseNames)}`}</p> : null}
              {painById.has(exerciseId) ? (
                <p className="inline-result" data-tone="warning">{painText(painById.get(exerciseId) ?? "")}</p>
              ) : null}
              {skipsById.has(exerciseId) ? (
                <p className="muted small">{`Skipped - ${skipReasonText(skipsById.get(exerciseId) ?? "")}`}</p>
              ) : null}
              {sets.length === 0 && extras.length === 0 && swapSets.length === 0 ? (
                <p className="muted small">No sets logged</p>
              ) : (
                <ul className="review-work-sets">
                  {swapSets.map((log) => (
                    <li key={`swap-${String(log.set_index)}`}>
                      <span>{`Set ${String(log.set_index)}`}</span>
                      <strong>{setDose(log)}</strong>
                      {log === swapRecord ? <span className="badge complete">PR</span> : null}
                    </li>
                  ))}
                  {sets.map((log) => (
                    <li key={`set-${String(log.set_index)}`}>
                      <span>{`Set ${String(log.set_index)}`}</span>
                      <strong>{setDose(log)}</strong>
                      {log === record ? <span className="badge complete">PR</span> : null}
                    </li>
                  ))}
                  {extras.map((entry, index) => (
                    <li key={`extra-${index}`}>
                      <span>Extra</span>
                      <strong>{setDose(entry)}</strong>
                      {entry === record ? <span className="badge complete">PR</span> : null}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
      {added.length > 0 ? (
        <div className="review-work-added">
          <p className="eyebrow">Added by the athlete</p>
          <ul className="review-work-sets">
            {added.map((entry, index) => (
              <li key={`added-${index}`}>
                <span>{exerciseLabel(String(entry.exercise_id), exerciseNames)}</span>
                <strong>{setDose(entry)}</strong>
                {entry.is_pr === true ? <span className="badge complete">PR</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {/* Older records only say a skip or pain happened, not on what. */}
      {skipped.length > 0 && skipsById.size === 0 ? <p className="muted small">{`Skipped: ${skipped.map(skipReasonText).join(", ")}`}</p> : null}
      {session.pain_reported === true && painById.size === 0 ? <p className="inline-result" data-tone="warning">Pain was reported during this session.</p> : null}
    </section>
  );
}
