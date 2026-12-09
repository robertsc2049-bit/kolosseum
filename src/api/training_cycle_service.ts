// DEV NOTE: Loads a self-directed athlete's declared training plan and this
// week's session count, and computes the cycle for their next session. The date
// logic lives in training_cycle.ts; this is the only place "today" enters.

import type { TrainingCycle } from "@kolosseum/engine/phases/phase4.js";
import { pool } from "../db/pool.js";
import { getAthleteTrainingPlan } from "./athlete_onboarding_service.js";
import { ownReentry } from "./break_adjustment_service.js";
import { computeTrainingCycle, reentryFor, weekStartMs, type Reentry } from "./training_cycle.js";

// A return from 10+ days away from training (the gap between sessions), for
// any athlete - self-directed or coached. What follows from it is the choice of
// whoever's training it is (break_adjustment_service.ts).
export async function gapReentryForAthlete(userId: string, now: Date = new Date()): Promise<Reentry | null> {
  const history = await pool.query(
    `SELECT created_at FROM sessions WHERE beta_subject_user_id = $1 ORDER BY created_at`,
    [userId]
  );
  return reentryFor(now, (history.rows ?? []).map((row: { created_at: Date | string }) => new Date(row.created_at).toISOString()));
}

// The cycle for a self-directed athlete's next session, or null when they have
// not declared a training plan (the engine then serves the single session).
// A return from a break of 10+ days is carried as reentry (for the athlete's
// "welcome back" note); it is not part of the engine input.
export async function trainingCycleForAthlete(userId: string, now: Date = new Date()): Promise<(TrainingCycle & { reentry?: Reentry }) | null> {
  const plan = await getAthleteTrainingPlan(userId);
  if (!plan) return null;
  const result = await pool.query(
    // Only sessions the athlete started: one created and left unstarted (an
    // abandoned start) doesn't move them on a day.
    `SELECT COUNT(*)::int AS n FROM sessions WHERE beta_subject_user_id = $1 AND created_at >= $2::timestamptz AND status <> 'created'`,
    [userId, new Date(weekStartMs(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))).toISOString()]
  );
  const sessionsThisWeek = Number(result.rows?.[0]?.n ?? 0);
  // Only where the athlete ticked "Adjust for breaks" for themselves.
  const reentry = await ownReentry(userId, await gapReentryForAthlete(userId, now), now);
  const cycle = computeTrainingCycle(plan, now, sessionsThisWeek, reentry);
  return reentry ? { ...cycle, reentry } : cycle;
}
