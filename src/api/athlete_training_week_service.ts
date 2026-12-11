// DEV NOTE: API boundary surface. An athlete without a coach builds their own
// training: one week - how many days, and on each day the exercises with sets
// and reps - which repeats. Their sessions follow it day by day; the weights
// come from their own way of setting them (athlete_maxes_service.ts: build
// from what they lift, % of their max, or RPE), and every safety step (pain,
// stand-down, readiness, match and competition days, equipment, coming back
// after a break) still applies. Each session follows the athlete's plan like
// the generated programme (athlete_training_week.ts ownTrainingProgram). An
// optional lighter week every 4th week takes a set off everything.
//
// Kolosseum programmes are for coaches (programme_catalogue_service.ts); this
// is the self-coached athlete's own builder.
//
// The week is an account event (latest wins). Changing its exercises keeps the
// athlete's place in it; a different number of days starts again at Day 1.

import crypto from "node:crypto";

import { pool } from "../db/pool.js";
import { getAthleteTrainingProfile } from "./athlete_onboarding_service.js";
import { getCurrentProgrammeRun } from "./programme_catalogue_service.js";
import { MAX_EXERCISES_A_DAY, type TrainingWeek, TrainingWeekError, daysReordered, exerciseOptionsFor, ownTrainingStampFor, readWeekDose, validateTrainingWeek } from "./athlete_training_week.js";
import { getAthleteEquipment } from "./athlete_equipment_service.js";
import { starterWeekDays } from "./kolosseum_starter_template_service.js";
import { TRAINED_SESSION_SQL } from "./trained_session.js";
import { trainingCycleForAthlete } from "./training_cycle_service.js";

export { type OwnTrainingStamp, type TrainingWeek, TrainingWeekError, cycleIsLighter, firstWeekBackProgram, ownTrainingProgram, ownTrainingStampFor, todaysSession } from "./athlete_training_week.js";

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const WEEK_EVENT = "athlete_training_week";

export async function getCurrentTrainingWeek(userId: string): Promise<TrainingWeek | null> {
  const result = await pool.query(
    `SELECT event_payload, occurred_at FROM product_account_events WHERE user_id = $1 AND event_type = $2 ORDER BY occurred_at DESC, event_id DESC LIMIT 1`,
    [userId, WEEK_EVENT]
  );
  const row = result.rows?.[0];
  if (!row || !isRecord(row.event_payload) || !Array.isArray(row.event_payload.days)) return null;
  const p = row.event_payload;
  return {
    week_id: text(p.week_id),
    days: (p.days as unknown[]).filter(isRecord).map((d) => ({ items: (Array.isArray(d.items) ? d.items : []).filter(isRecord).map((i) => { const dose = readWeekDose(i.dose, text(i.exercise_id)); return { exercise_id: text(i.exercise_id), sets: Number(i.sets), reps: Number(i.reps), ...(dose ? { dose } : {}) }; }) })),
    lighter_every_fourth: p.lighter_every_fourth === true,
    saved_at: row.occurred_at instanceof Date ? row.occurred_at.toISOString() : text(row.occurred_at)
  };
}

// Sessions of this week's days the athlete has trained (the next one's
// index). One opened and left empty doesn't move them on a day; nor does
// a recovery or extra session, which is on top of the week's own order.
export async function trainingWeekSessionCount(userId: string, weekId: string): Promise<number> {
  const result = await pool.query(
    `SELECT count(*)::integer AS n FROM sessions WHERE beta_subject_user_id = $1 AND planned_session->'own_training'->>'week_id' = $2
       AND ${TRAINED_SESSION_SQL} AND NOT (planned_session->'own_training' ?| array['recovery', 'extra'])`,
    [userId, weekId]
  );
  return Number(result.rows?.[0]?.n ?? 0);
}

export async function getAthleteTrainingWeek(userId: string, utcOffsetMinutes = 0): Promise<Readonly<Json>> {
  const [profile, week, run] = await Promise.all([getAthleteTrainingProfile(userId), getCurrentTrainingWeek(userId), getCurrentProgrammeRun(userId)]);
  const next = week ? ownTrainingStampFor(week, await trainingWeekSessionCount(userId, week.week_id), await trainingCycleForAthlete(userId, new Date(), utcOffsetMinutes)) : null;
  // Without a week (or a programme still running), Today asks what they're
  // training today instead.
  return Object.freeze({ week, next, programme_in_progress: !!run, exercise_options: exerciseOptionsFor(profile.activity_id) });
}

export async function saveAthleteTrainingWeek(userId: string, input: unknown, utcOffsetMinutes = 0): Promise<Readonly<Json>> {
  const profile = await getAthleteTrainingProfile(userId);
  const valid = validateTrainingWeek(input, profile.activity_id);
  // Swapping an exercise on Wednesday mustn't bring Monday's squats round
  // again: the same number of days keeps their place in the week - unless the
  // days were reordered, which starts again at Day 1.
  const current = await getCurrentTrainingWeek(userId);
  const sameDays = !!current && current.days.length === valid.days.length && !daysReordered(current.days, valid.days);
  const weekId = sameDays ? current!.week_id : `training_week_${crypto.randomUUID().replace(/-/gu, "")}`;
  const payload = { week_id: weekId, ...valid, schema_version: "athlete_training_week_v1" };
  await pool.query(
    `INSERT INTO product_account_events (event_id, user_id, event_type, event_payload, occurred_at) VALUES ($1, $2, $3, $4::jsonb, now())`,
    [`account_event_${crypto.randomUUID().replace(/-/gu, "")}`, userId, WEEK_EVENT, JSON.stringify(payload)]
  );
  return getAthleteTrainingWeek(userId, utcOffsetMinutes);
}

// A starting point for an athlete's own week (walkthrough 11): what quick
// build would give each training day for their sport, position or event, and level, within their
// equipment, limited to exercises they can choose in My training. Nothing is
// saved - they edit it and press Save as usual.
export async function starterTrainingWeek(userId: string, daysInput: unknown): Promise<Readonly<Json>> {
  const days = Number(daysInput);
  if (!Number.isInteger(days) || days < 1 || days > 6) throw new TrainingWeekError("training_week_days_invalid", 422, { days: "Choose 1 to 6 training days a week." });
  const profile = await getAthleteTrainingProfile(userId);
  if (!profile.activity_id) throw new TrainingWeekError("training_week_sport_required", 409);
  const options = new Set(exerciseOptionsFor(profile.activity_id).map((option) => option.exercise_id));
  const equipment = await getAthleteEquipment(userId);
  const built = starterWeekDays(profile.activity_id, profile.experience_level ?? "beginner", days, equipment, MAX_EXERCISES_A_DAY, { sport_role_id: profile.sport_role_id, competition_event: profile.competition_event })
    .map((day) => ({ items: day.items.filter((item) => options.has(item.exercise_id)) }))
    .filter((day) => day.items.length > 0);
  return Object.freeze({ ok: true, days: built });
}
