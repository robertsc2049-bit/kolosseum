import React, { useEffect, useState } from "react";

import { loadCoachOrgMemberships } from "../../api/accountRelationshipsClient";
import { request, type JsonRecord } from "../../api/transport";
import { TrendChart } from "../../components/TrendChart";
import { Explain } from "./analysisGuide";
import { FindingList, type Finding } from "./FindingList";
import { AvailabilityBadge, SquadTesting, downloadFile, squadCsv } from "./SquadTools";
import { SquadEntry } from "./SquadEntry";
import { TeamMedicalPanel } from "./TeamMedicalPanel";

// A coach's team view on the Analysis page: every athlete in a team org
// they coach in, summed up as a team, by position and by coach, then athlete
// by athlete - the coach's own athletes open in full; a teammate's pain is
// only ever a flag (the detail stays with their own coach).

const rows = (value: unknown) => (Array.isArray(value) ? (value as JsonRecord[]) : []);
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const show = (value: unknown, suffix = "") => (num(value) === null ? "–" : `${num(value)}${suffix}`);

// A team org (shared) the coach is in, or a gym org (individual) they're
// the head coach of.
export type TeamOption = { org_id: string; org_name: string; visibility_mode: "shared" | "individual"; head_coach: boolean };

// The team orgs the coach is an active member of (shared visibility only -
// a gym's coaches each keep their own athletes private).
export function useCoachTeams(): TeamOption[] {
  const [teams, setTeams] = useState<TeamOption[]>([]);
  useEffect(() => {
    let cancelled = false;
    loadCoachOrgMemberships()
      .then((memberships) => {
        if (cancelled) return;
        setTeams(memberships
          .filter((m) => m.membership_status === "active" && (m.visibility_mode === "shared" || m.is_head_coach === true))
          .map((m) => ({ org_id: String(m.org_id), org_name: String(m.org_name ?? "Team"), visibility_mode: m.visibility_mode === "shared" ? "shared" as const : "individual" as const, head_coach: m.is_head_coach === true })));
      })
      .catch(() => { if (!cancelled) setTeams([]); });
    return () => { cancelled = true; };
  }, []);
  return teams;
}

function statusLabel(row: JsonRecord): { label: string; level: string } {
  if (row.unavailable) return { label: "No data", level: "info" };
  const attention = Number(row.attention ?? 0);
  if (!row.last_session && attention === 0) return { label: "No training yet", level: "info" };
  if (attention >= 3) return { label: "Red flag", level: "alert" };
  if (attention >= 1) return { label: "Amber flag", level: "watch" };
  return { label: "No flags", level: "good" };
}

// A position or coach group in one table row.
function GroupTable({ title, groups, testId, minGroups = 2 }: { title: string; groups: JsonRecord[]; testId: string; minGroups?: number }) {
  if (groups.length < minGroups) return null;
  return (
    <section className="panel analysis-section" data-testid={testId}>
      <h3>{title}</h3>
      <div className="analysis-table-wrap">
        <table aria-label="Groups" className="analysis-table">
          <thead><tr><th>Group</th><th>Athletes</th><th>Need a look</th><th>Sessions done</th><th>Load vs usual</th><th>Low readiness</th><th>What stands out</th></tr></thead>
          <tbody>
            {groups.map((group) => {
              const summary = (group.summary ?? {}) as JsonRecord;
              const top = (rows(group.findings) as unknown as Finding[]).find((f) => f.level === "alert" || f.level === "watch");
              return (
                <tr key={String(group.key)}>
                  <td>{String(group.label)}</td>
                  <td>{show(group.athletes)}</td>
                  <td>{group.withheld ? "–" : show((summary.status as JsonRecord | undefined)?.needs_a_look)}</td>
                  <td>{show((summary.adherence as JsonRecord | undefined)?.average_pct, "%")}</td>
                  <td>{num((summary.load as JsonRecord | undefined)?.average_ratio) === null ? "–" : `${(summary.load as JsonRecord).average_ratio}×`}</td>
                  <td>{show((summary.readiness as JsonRecord | undefined)?.low)}</td>
                  <td className="small">{group.withheld ? "Too few athletes to show" : top ? top.text : "Nothing stands out"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function TeamAnalysis({ team, onOpenAthlete }: { team: TeamOption; onOpenAthlete: (athleteUserId: string) => void }) {
  const [data, setData] = useState<JsonRecord | null>(null);
  const [medicalFor, setMedicalFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    request("GET", `/coach-workspace/organisations/${encodeURIComponent(team.org_id)}/team-analysis`)
      .then((result) => { if (!cancelled) setData(result); })
      .catch(() => { if (!cancelled) setError("The team's analysis could not be loaded. Try again."); });
    return () => { cancelled = true; };
  }, [team.org_id]);

  if (error) return <p className="field-error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Working out the team's patterns…</p>;
  const summary = (data.summary ?? {}) as JsonRecord;
  const status = (summary.status ?? {}) as JsonRecord;
  const adherence = (summary.adherence ?? {}) as JsonRecord;
  const load = (summary.load ?? {}) as JsonRecord;
  const readiness = (summary.readiness ?? {}) as JsonRecord;
  const pain = (summary.pain ?? {}) as JsonRecord;
  const lifts = (summary.lifts ?? {}) as JsonRecord;
  const weekly = rows(summary.weekly);
  const weeks = weekly.map((week) => String(week.week_start));
  const athletes = rows(data.athletes);
  const availability = (summary.availability ?? null) as JsonRecord | null;
  const injuries = (summary.injuries ?? null) as JsonRecord | null;
  const teamName = String((data.org as JsonRecord | undefined)?.org_name ?? team.org_name);

  return (
    <div className="analysis-team" data-testid="team-analysis">
      <section className="analysis-summary panel">
        <h3>{`${String((data.org as JsonRecord | undefined)?.org_name ?? team.org_name)}: what stands out`}</h3>
        <FindingList findings={rows(data.findings) as unknown as Finding[]} />
        <Explain id="team" />
      </section>

      <div className="report-tiles" data-testid="team-tiles">
        <div className="report-tile"><span className="report-tile-label">Athletes</span><strong>{`${show(summary.trained)} of ${show(summary.athletes)}`}</strong><span className="report-tile-usual">trained in the last 8 weeks</span></div>
        <div className="report-tile"><span className="report-tile-label">Red flags</span><strong>{show(status.needs_a_look)}</strong><span className="report-tile-usual">{`${show(status.keep_an_eye_on)} to keep an eye on`}</span></div>
        <div className="report-tile"><span className="report-tile-label">Sessions done (avg)</span><strong>{show(adherence.average_pct, "%")}</strong><span className="report-tile-usual">On track: 90%+</span></div>
        <div className="report-tile"><span className="report-tile-label">Load vs usual (avg)</span><strong>{num(load.average_ratio) === null ? "–" : `${load.average_ratio}×`}</strong><span className="report-tile-usual">{`Normal 0.8-1.3× · ${show(load.high)} big jumps`}</span></div>
        <div className="report-tile"><span className="report-tile-label">Low readiness</span><strong>{show(readiness.low)}</strong><span className="report-tile-usual">well below their own normal</span></div>
        <div className="report-tile"><span className="report-tile-label">Recurring pain</span><strong>{show(pain.athletes_with_recurring_pain)}</strong><span className="report-tile-usual">{num(pain.athletes_with_open_pain) ? `${show(pain.athletes_with_open_pain)} not cleared yet · details with their coach` : "details with their coach"}</span></div>
        <div className="report-tile"><span className="report-tile-label">Main lifts</span><strong>{`${show(lifts.rising)} ↑ · ${show(lifts.falling)} ↓`}</strong><span className="report-tile-usual">{`${show(lifts.plateau)} stalled`}</span></div>
        {injuries ? <div className="report-tile" data-testid="team-injuries"><span className="report-tile-label">Injuries (8 weeks)</span><strong>{`${show(injuries.injuries)} · ${show(injuries.days_lost)} days lost`}</strong><span className="report-tile-usual">{num(injuries.burden_per_1000h) === null ? `${show(injuries.out)} out now` : `${injuries.burden_per_1000h} days lost per 1000 h · ${show(injuries.out)} out now`}</span></div> : null}
        {availability ? <div className="report-tile"><span className="report-tile-label">Available today</span><strong>{`${show(availability.available)} of ${show(summary.athletes)}`}</strong><span className="report-tile-usual">{`${show(availability.modified)} modified · ${show(availability.unavailable)} unavailable`}</span></div> : null}
      </div>

      {weeks.length ? (
        <section className="panel analysis-section" data-testid="team-trends">
          <h3>Week by week</h3>
          <TrendChart title="Team sessions done (average %)" weeks={weeks} unit="%" yMin={0} yMax={100} series={[{ id: "adherence", label: "Sessions done (avg)", kind: "bar", values: weekly.map((week) => num(week.adherence_pct)) }]} emptyLabel="Shows once athletes' training days are set." />
          <TrendChart title="Team load against usual (average)" weeks={weeks} band={{ from: 0.8, to: 1.3, label: "0.8-1.3×: normal" }} yMin={0} series={[{ id: "load", label: "Load vs usual (avg)", values: weekly.map((week) => num(week.load_ratio)) }]} />
        </section>
      ) : null}

      <SquadEntry testsAllowed={false} athletes={athletes.filter((athlete) => athlete.yours || data.head_coach).map((athlete) => ({ athlete_user_id: String(athlete.athlete_user_id), display_name: String(athlete.display_name), email: typeof athlete.email === "string" ? athlete.email : null }))} />
      <SquadTesting testing={rows(data.testing)} />
      <GroupTable title="By position" groups={rows(data.by_position)} testId="team-by-position" />
      <GroupTable title="By coach" groups={rows(data.by_coach)} testId="team-by-coach" />

      <section className="panel" data-testid="team-athletes">
        <div className="panel-header">
          <h3>Every athlete</h3>
          <button type="button" className="button secondary small-button" onClick={() => downloadFile(`${teamName.replace(/[^A-Za-z0-9]+/gu, "-")}-squad.csv`, squadCsv(athletes, rows(data.testing), (row) => statusLabel(row).label))}>Download squad (CSV)</button>
        </div>
        <div className="analysis-table-wrap">
          <table className="analysis-table analysis-roster">
            <thead><tr><th>Athlete</th><th>Status</th><th>Available</th><th>What stands out</th><th>Position</th><th>Coach</th><th>Sessions</th><th>Load vs usual</th>{data.medical_lead ? <th>Medical</th> : null}</tr></thead>
            <tbody>
              {athletes.map((athlete) => {
                const statusInfo = statusLabel(athlete);
                const findings = (rows(athlete.findings) as unknown as Finding[]).filter((f) => f.level === "alert" || f.level === "watch");
                const ratio = num((athlete.load as JsonRecord | undefined)?.acute_chronic);
                return (
                  <tr key={String(athlete.athlete_user_id)}>
                    <td data-label="Athlete">{athlete.yours || athlete.openable
                      ? <button type="button" className="analysis-athlete-link" onClick={() => onOpenAthlete(String(athlete.athlete_user_id))}>{String(athlete.display_name)}</button>
                      : <span>{String(athlete.display_name)}</span>}</td>
                    <td data-label="Status"><span className={`analysis-status is-${statusInfo.level}`}>{statusInfo.label}</span></td>
                    <td data-label="Available"><AvailabilityBadge availability={athlete.availability} /></td>
                    <td data-label="What stands out" className="analysis-roster-findings">{findings.length ? <FindingList findings={findings.slice(0, 2)} compact /> : <span className="muted small">{athlete.last_session ? "No flags" : "No sessions logged in the last 8 weeks"}</span>}</td>
                    <td data-label="Position">{athlete.position ? String(athlete.position).replaceAll("_", " ") : "–"}</td>
                    <td data-label="Coach">{athlete.yours ? "You" : String(athlete.coach_name ?? "Coach")}</td>
                    <td data-label="Sessions">{show((athlete.adherence as JsonRecord | undefined)?.latest_pct, "%")}</td>
                    <td data-label="Load vs usual">{ratio === null ? "–" : `${ratio}×`}</td>
                    {data.medical_lead ? <td data-label="Medical"><button type="button" className="text-button" aria-expanded={medicalFor === athlete.athlete_user_id} onClick={() => setMedicalFor(medicalFor === athlete.athlete_user_id ? null : String(athlete.athlete_user_id))}>Injuries</button></td> : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.medical_lead && medicalFor ? <TeamMedicalPanel athleteUserId={medicalFor} name={String(athletes.find((athlete) => athlete.athlete_user_id === medicalFor)?.display_name ?? "Athlete")} /> : null}
        {data.medical_lead ? <p className="muted small" data-testid="medical-lead-note">As the team's medical lead you keep every athlete's injury log and stand-downs - their training stays with their coach.</p> : null}
        <p className="muted small analysis-roster-key">{data.head_coach
          ? "As head coach you can open every athlete in the team in full."
          : "Your own athletes open in full. A teammate's detail - and any pain - stays with their own coach."}</p>
      </section>
    </div>
  );
}

// A gym's head coach: the organisation's analysis on the owner's terms -
// averages for groups of 3 or more athletes training, never an athlete, never
// pain. Your own athletes are in full under "My athletes".
export function GymAnalysis({ team }: { team: TeamOption }) {
  const [data, setData] = useState<JsonRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    request("GET", `/coach-workspace/organisations/${encodeURIComponent(team.org_id)}/organisation-analysis`)
      .then((result) => { if (!cancelled) setData((result.analysis ?? null) as JsonRecord | null); })
      .catch(() => { if (!cancelled) setError("The organisation's analysis could not be loaded. Try again."); });
    return () => { cancelled = true; };
  }, [team.org_id]);
  if (error) return <p className="field-error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Working out the organisation's patterns…</p>;
  const summary = (data.summary ?? null) as JsonRecord | null;
  return (
    <div className="analysis-team" data-testid="gym-analysis">
      <section className="analysis-summary panel">
        <h3>{`${team.org_name}: what stands out`}</h3>
        <p className="muted small">As head coach you see the gym's averages. Each coach's athletes stay private to them, so nothing here names an athlete, and any group with fewer than 3 athletes training isn't shown. Your own athletes are in full under My athletes.</p>
        {summary ? <FindingList findings={rows(data.findings) as unknown as Finding[]} /> : <p className="muted small">Not enough athletes with logged training yet for a privacy-safe summary (fewer than 3).</p>}
      </section>
      {summary ? (
        <div className="report-tiles" data-testid="gym-tiles">
          <div className="report-tile"><span className="report-tile-label">Athletes</span><strong>{`${show(summary.trained)} of ${show(summary.athletes)}`}</strong><span className="report-tile-usual">trained in the last 8 weeks</span></div>
          <div className="report-tile"><span className="report-tile-label">Sessions done (avg)</span><strong>{show((summary.adherence as JsonRecord | undefined)?.average_pct, "%")}</strong><span className="report-tile-usual">On track: 90%+</span></div>
          <div className="report-tile"><span className="report-tile-label">Load vs usual (avg)</span><strong>{num((summary.load as JsonRecord | undefined)?.average_ratio) === null ? "–" : `${(summary.load as JsonRecord).average_ratio}×`}</strong><span className="report-tile-usual">Normal 0.8-1.3×</span></div>
          <div className="report-tile"><span className="report-tile-label">Low readiness</span><strong>{show((summary.readiness as JsonRecord | undefined)?.low)}</strong><span className="report-tile-usual">well below their own normal</span></div>
        </div>
      ) : null}
      <GroupTable title="By coach" minGroups={1} groups={rows(data.by_coach).map((group) => ({ ...group, key: group.coach_user_id, athletes: group.withheld ? "–" : (group.summary as JsonRecord | undefined)?.athletes }))} testId="gym-by-coach" />
    </div>
  );
}
