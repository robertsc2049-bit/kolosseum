import React, { useEffect, useRef, useState } from "react";

import { loadStarterTrainingWeek, loadTrainingWeek, saveTrainingWeek } from "../../api/athleteOnboardingClient";
import { loadAccountDetail } from "../../api/client";
import { type JsonRecord } from "../../api/transport";
import { type DayItem, type ExerciseOption, TrainingDayEditor, doseAmount, newDayItem, toExerciseOption } from "../../components/TrainingDayEditor";

// "My training" (src/api/athlete_training_week_service.ts): an athlete without
// a coach builds one week - how many days, and on each day the exercises
// with sets and reps - and their sessions follow it, day by day, week after
// week. Each session follows their plan's phase and block week; weights come
// from their own way of setting them (build from what they lift, % of max, or
// RPE); an optional lighter week every 4th.

type Day = { items: DayItem[] };

const MAX_DAYS = 6;
const asDays = (value: unknown): Day[] => (Array.isArray(value) ? value : []).map((d) => ({
  items: (Array.isArray((d as JsonRecord)?.items) ? ((d as JsonRecord).items as JsonRecord[]) : []).map((i) => ({ exercise_id: String(i.exercise_id ?? ""), sets: Number(i.sets) || 3, reps: Number(i.reps) || 8, ...(i.dose && typeof i.dose === "object" ? { dose: i.dose as JsonRecord } : {}) }))
}));

export function MyTrainingCard() {
  const [data, setData] = useState<JsonRecord | null>(null);
  const [editing, setEditing] = useState(false);
  const [days, setDays] = useState<Day[]>([{ items: [newDayItem()] }, { items: [newDayItem()] }, { items: [newDayItem()] }]);
  const [lighter, setLighter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starterNote, setStarterNote] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const cardRef = useRef<HTMLElement>(null);

  // Saving folds a long form away: bring the card back into view, with its
  // "saved" message, instead of leaving them further down the page.
  useEffect(() => {
    if (saved) cardRef.current?.scrollIntoView?.({ block: "start" });
  }, [saved]);

  function apply(result: JsonRecord) {
    setData(result);
    const week = result.week && typeof result.week === "object" ? (result.week as JsonRecord) : null;
    if (week) {
      setDays(asDays(week.days));
      setLighter(week.lighter_every_fourth === true);
    }
  }

  useEffect(() => {
    let cancelled = false;
    loadTrainingWeek()
      .then((result) => { if (!cancelled) apply(result); })
      .catch(() => { if (!cancelled) setError("Your training could not be loaded. Try again."); });
    return () => { cancelled = true; };
  }, []);

  const options: ExerciseOption[] = Array.isArray(data?.exercise_options) ? (data!.exercise_options as JsonRecord[]).map(toExerciseOption) : [];
  const labelOf = (id: string) => options.find((o) => o.exercise_id === id)?.label ?? id;
  const week = data?.week && typeof data.week === "object" ? (data.week as JsonRecord) : null;
  const next = data?.next && typeof data.next === "object" ? (data.next as JsonRecord) : null;

  function setDayCount(count: number) {
    setDays((current) => Array.from({ length: count }, (_, i) => current[i] ?? { items: [newDayItem()] }));
  }

  // A starting point instead of choosing every exercise from the whole
  // library (walkthrough 11): fills the days in; they change anything, then Save.
  async function fillStarter() {
    const picked = days.some((day) => day.items.some((item) => item.exercise_id));
    if (picked && !window.confirm("Replace the exercises you've chosen with a starter week?")) return;
    setBusy(true);
    setError(null);
    setStarterNote(null);
    try {
      const result = await loadStarterTrainingWeek(days.length);
      const starter = asDays(result.days);
      if (!starter.length) {
        setError("There isn't a starter week for your sport and equipment - choose your exercises below.");
        return;
      }
      setDays(starter);
      setStarterNote(starter.length < days.length
        ? `Filled in ${starter.length} day${starter.length === 1 ? "" : "s"} - there isn't enough for more with your equipment. Change anything, then Save.`
        : "Starter week filled in for your sport and level. Change anything you like, then Save.");
    }
    catch {
      setError("A starter week couldn't be made just now. Try again, or choose your exercises below.");
    }
    finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const account = await loadAccountDetail();
      const csrf = typeof account.csrf_token === "string" ? account.csrf_token : "";
      apply(await saveTrainingWeek({ days, lighter_every_fourth: lighter }, csrf));
      setEditing(false);
      setSaved(true);
    }
    catch (caught) {
      const fields = (caught as { payload?: JsonRecord })?.payload?.field_errors as JsonRecord | undefined;
      setError(fields ? Object.values(fields).map(String).join(" ") : "Your training could not be saved. Try again.");
    }
    finally {
      setBusy(false);
    }
  }

  if (!data && !error) return null;

  return (
    <article className="onboarding-card my-training" data-testid="my-training" ref={cardRef}>
      <p className="eyebrow">My training</p>
      <h3>{week ? `${days.length} day${days.length === 1 ? "" : "s"} a week` : "Build your training"}</h3>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {!editing ? (
        <>
          {saved ? <p className="inline-result" role="status">Your training week is saved. Your next session follows it.</p> : null}
          {week ? (
            <>
              {next ? (
                <p className="programme-position" data-testid="my-training-next">
                  {next.recovery === true ? "Next: a short recovery session - your training for this week is done" : `Next: Day ${Number(next.day_number)} of ${Number(next.days_total)} · week ${Number(next.week_number)}${next.lighter === true ? " (lighter)" : ""}`}
                </p>
              ) : null}
              <ul className="my-training-days">
                {days.map((day, d) => (
                  <li key={d}><strong>{`Day ${d + 1}`}</strong>{` ${day.items.map((item) => `${labelOf(item.exercise_id)} ${item.sets}x${doseAmount(item) || item.reps}`).join(" · ")}`}</li>
                ))}
              </ul>
              <p className="muted small">{lighter ? "Every 4th week is lighter (a set off everything)." : "No extra lighter weeks."} Effort and sets follow your plan, with a lighter week at the end of each block. In season and close to a competition you train fewer times a week: sessions after that are short recovery ones. Your weights come from how you've chosen to set them.</p>
            </>
          ) : (
            <p className="muted">Choose your training days and the exercises for each - your sessions then follow it in order, week after week, with the weights set the way you've chosen. Until you do, you choose the exercises for each session when you start it.</p>
          )}
          <div className="button-row">
            <button className="button primary" type="button" onClick={() => { setSaved(false); setEditing(true); }}>{week ? "Edit my training" : "Build my training"}</button>
          </div>
        </>
      ) : (
        <>
          <label className="field">
            <span>Training days a week</span>
            <select value={days.length} onChange={(event) => setDayCount(Number(event.target.value))}>
              {Array.from({ length: MAX_DAYS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <div className="my-training-starter">
            <button className="button secondary" type="button" disabled={busy} onClick={() => void fillStarter()}>Fill in a starter week</button>
            <p className="muted small">{starterNote ?? "Exercises, sets, reps, distances and times for your sport, position or event, and level, using your equipment - a starting point you can change."}</p>
          </div>
          {days.map((day, d) => (
            <TrainingDayEditor key={d} label={`Day ${d + 1}`} items={day.items} options={options} onChange={(items) => setDays((current) => current.map((x, i) => (i === d ? { items } : x)))} />
          ))}
          <label className="checkbox-field">
            <input type="checkbox" checked={lighter} onChange={(event) => setLighter(event.target.checked)} />
            <span>A lighter week every 4th week (a set off everything)</span>
          </label>
          {week ? <p className="muted small">Changing exercises keeps your place in the week. Changing how many days you train, or moving days around, starts again at Day 1.</p> : null}
          <div className="button-row">
            <button className="button primary" type="button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save my training"}</button>
            <button className="button secondary" type="button" onClick={() => { if (data) apply(data); setError(null); setStarterNote(null); setEditing(false); }}>Cancel</button>
          </div>
        </>
      )}
    </article>
  );
}
