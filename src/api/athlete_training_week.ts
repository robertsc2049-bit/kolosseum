// DEV NOTE: The rules of a self-coached athlete's own training week
// (athlete_training_week_service.ts holds and serves it): which exercises they
// can choose, what a valid week is, which day and week a session falls on, and
// that day's session as the engine's planned items, dosed for where the
// athlete is in their plan (phase, week of the block, level). Pure apart from
// reading the registries.

import fs from "node:fs";
import path from "node:path";
import { type TrainingCycle, applyLevelCeiling, isPowerOrEccentricWork, periodisePrescriptions } from "@kolosseum/engine/phases/phase4.js";

import { exerciseMuscleFields } from "./exercise_muscles.js";

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export const MAX_DAYS = 6;
export const MAX_EXERCISES_A_DAY = 10;

export class TrainingWeekError extends Error {
  constructor(public readonly code: string, public readonly status: number, public readonly fieldErrors?: Json) {
    super(code);
  }
}

// The engine's own dose for an exercise in a starter week, as written for a
// building week (it then follows the athlete's plan like the generated
// programme does): effort or % of max, rest, and a distance or time for
// carries, sleds, runs and holds. An exercise the athlete chose has none.
export type WeekDose = {
  intensity: { type: "rpe" | "percent_1rm"; value: number };
  rest_seconds: number;
  distance_m?: number;
  duration_seconds?: number;
};
export type WeekItem = { exercise_id: string; sets: number; reps: number; dose?: WeekDose };
export type TrainingWeek = { week_id: string; days: { items: WeekItem[] }[]; lighter_every_fourth: boolean; saved_at: string };
export type OwnTrainingStamp = { week_id: string; day_number: number; days_total: number; week_number: number; lighter: boolean; today?: true };

// Exercises an athlete can choose: those the registry allows in training for
// their sport (any sport's general strength list when none is declared).
let applicability: Map<string, Set<string>> | null = null;
let exercises: Map<string, Json> | null = null;
function registries() {
  if (!exercises || !applicability) {
    const ex = JSON.parse(fs.readFileSync(path.join(process.cwd(), "registries", "exercise", "exercise.registry.json"), "utf8"));
    exercises = new Map(Object.values(isRecord(ex?.entries) ? ex.entries : {}).filter(isRecord).map((e) => [text(e.exercise_id), e]));
    const ap = JSON.parse(fs.readFileSync(path.join(process.cwd(), "registries", "exercise_activity_applicability", "exercise_activity_applicability.registry.json"), "utf8"));
    applicability = new Map();
    for (const row of Object.values(isRecord(ap?.entries) ? ap.entries : {}).filter(isRecord)) {
      if (row.activity_context !== "training" || row.applicability_state !== "allowed") continue;
      const activity = text(row.activity_id);
      if (!applicability.has(activity)) applicability.set(activity, new Set());
      applicability.get(activity)!.add(text(row.exercise_id));
    }
  }
  return { exercises: exercises!, applicability: applicability! };
}

export function exerciseOptionsFor(activityId: string | undefined): ({ exercise_id: string; label: string; pattern: string } & ReturnType<typeof exerciseMuscleFields>)[] {
  const { exercises: ex, applicability: ap } = registries();
  const allowed = ap.get(activityId ?? "") ?? ap.get("general_strength") ?? new Set<string>();
  return [...allowed]
    .map((id) => ex.get(id))
    .filter((e): e is Json => !!e)
    .map((e) => ({ exercise_id: text(e.exercise_id), label: text(e.display_label) || text(e.exercise_id), pattern: text(e.movement_pattern_id), ...exerciseMuscleFields(text(e.exercise_id), text(e.movement_pattern_id)) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

const posInt = (v: unknown, max: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max ? (v as number) : null);

// A starter week's dose as saved and read back; anything that isn't one is
// dropped (the exercise then counts as one the athlete chose).
export function readWeekDose(raw: unknown): WeekDose | undefined {
  if (!isRecord(raw) || !isRecord(raw.intensity)) return undefined;
  const type = raw.intensity.type;
  const value = Number(raw.intensity.value);
  const intensityOk = (type === "rpe" && value >= 5 && value <= 10) || (type === "percent_1rm" && value >= 40 && value <= 95);
  const rest = Number(raw.rest_seconds);
  if (!intensityOk || !Number.isInteger(rest) || rest < 0 || rest > 600) return undefined;
  const distance = raw.distance_m === undefined ? undefined : posInt(raw.distance_m, 5000);
  const duration = raw.duration_seconds === undefined ? undefined : posInt(raw.duration_seconds, 3600);
  if (distance === null || duration === null || (distance !== undefined && duration !== undefined)) return undefined;
  return {
    intensity: { type: type as "rpe" | "percent_1rm", value },
    rest_seconds: rest,
    ...(distance !== undefined ? { distance_m: distance } : {}),
    ...(duration !== undefined ? { duration_seconds: duration } : {})
  };
}

export function validateTrainingWeek(input: unknown, activityId: string | undefined): Omit<TrainingWeek, "week_id" | "saved_at"> {
  const errors: Json = {};
  if (!isRecord(input) || !Array.isArray(input.days)) throw new TrainingWeekError("training_week_invalid", 422, { days: "Add your training days." });
  const allowed = new Set(exerciseOptionsFor(activityId).map((o) => o.exercise_id));
  if (input.days.length < 1 || input.days.length > MAX_DAYS) errors.days = `Choose 1 to ${MAX_DAYS} training days.`;
  const days = input.days.slice(0, MAX_DAYS).map((rawDay, d) => {
    const items = isRecord(rawDay) && Array.isArray(rawDay.items) ? rawDay.items : [];
    if (items.length < 1) errors[`day_${d + 1}`] = `Add at least one exercise to day ${d + 1}.`;
    if (items.length > MAX_EXERCISES_A_DAY) errors[`day_${d + 1}`] = `Day ${d + 1}: at most ${MAX_EXERCISES_A_DAY} exercises.`;
    const seen = new Set<string>();
    return {
      items: items.slice(0, MAX_EXERCISES_A_DAY).map((raw, i) => {
        const item = isRecord(raw) ? raw : {};
        const id = text(item.exercise_id);
        const sets = Number(item.sets);
        const reps = Number(item.reps);
        const where = `day_${d + 1}_${i + 1}`;
        if (!allowed.has(id)) errors[where] = "Choose an exercise from the list.";
        else if (seen.has(id)) errors[where] = "This exercise is already in this day.";
        seen.add(id);
        if (!Number.isInteger(sets) || sets < 1 || sets > 30) errors[`${where}_sets`] = "Choose 1 to 30 sets.";
        if (!Number.isInteger(reps) || reps < 1 || reps > 30) errors[`${where}_reps`] = "Choose 1 to 30 reps.";
        const dose = readWeekDose(item.dose);
        return { exercise_id: id, sets, reps, ...(dose ? { dose } : {}) };
      })
    };
  });
  if (Object.keys(errors).length) throw new TrainingWeekError("training_week_invalid", 422, errors);
  return { days, lighter_every_fourth: isRecord(input) && input.lighter_every_fourth === true };
}

// Where a session falls: which day of the week, which week, and whether it's
// the lighter 4th week.
export function ownTrainingStamp(week: TrainingWeek, index: number): OwnTrainingStamp {
  const daysTotal = week.days.length;
  const weekNumber = Math.floor(index / daysTotal) + 1;
  return { week_id: week.week_id, day_number: (index % daysTotal) + 1, days_total: daysTotal, week_number: weekNumber, lighter: week.lighter_every_fourth && weekNumber % 4 === 0 };
}

// Whether the athlete's plan already makes this a lighter week: the deload
// week of a block, a taper or the transition.
export function cycleIsLighter(cycle: TrainingCycle | null | undefined): boolean {
  return !!cycle && (cycle.meso_week === 4 || cycle.macro_phase === "taper" || cycle.macro_phase === "transition");
}

// Today's session as the engine's planned items. A starter-week exercise
// keeps the engine's dose; one the athlete chose is an effort target (RPE 8).
// Both then follow the athlete's plan as the generated programme does -
// the phase (more volume off-season, heavier and fewer near a peak, half in a
// taper), the week of the block (easier first week, harder third, deload
// fourth) and their level's ceiling (beginners at RPE 7 or below, no % of
// max). The athlete's own way of setting weights turns that into a weight,
// a progression or an effort. A lighter week they asked for takes a set off
// everything, unless the plan already makes the week lighter.
export function ownTrainingProgram(baseProgram: Json, week: TrainingWeek, stamp: OwnTrainingStamp, cycle: TrainingCycle | null = null, level?: string): Json {
  const { exercises: ex } = registries();
  const day = week.days[stamp.day_number - 1];
  const sessionId = `${week.week_id}_w${stamp.week_number}_d${stamp.day_number}`;
  const base = day.items.map((item, i) => ({
    sets: item.sets,
    reps: item.reps,
    intensity: item.dose ? { ...item.dose.intensity } : { type: "rpe" as const, value: 8 },
    rest_seconds: item.dose ? item.dose.rest_seconds : i === 0 ? 180 : 120,
    ...(item.dose?.distance_m !== undefined ? { distance_m: item.dose.distance_m } : {}),
    ...(item.dose?.duration_seconds !== undefined ? { duration_seconds: item.dose.duration_seconds } : {})
  }));
  const dosed = cycle
    ? periodisePrescriptions(base, cycle, level, day.items.map((item) => isPowerOrEccentricWork(item.exercise_id, ex.get(item.exercise_id)?.fast_execution === true)))
    : base.map((p) => applyLevelCeiling(p, level));
  const takeASetOff = stamp.lighter && !cycleIsLighter(cycle);
  const items = day.items.map((item, i) => {
    const p = dosed[i];
    return {
      block_id: `${week.week_id}_block`, item_id: `${sessionId}_${i + 1}`, exercise_id: item.exercise_id, session_id: sessionId,
      role: i === 0 ? "primary" : "accessory", coaching_notes: "", segment: "working",
      group_id: "", group_type: "straight", group_time_cap_seconds: 0, group_round_seconds: 0, group_total_rounds: 0,
      prescription_mode: p.distance_m !== undefined ? "distance" : p.duration_seconds !== undefined ? "duration" : "reps",
      tempo: "", sets: takeASetOff ? Math.max(1, p.sets - 1) : p.sets, reps: p.reps,
      intensity: p.intensity, resolved_load: null, rest_seconds: p.rest_seconds,
      ...(p.distance_m !== undefined ? { distance_value: p.distance_m, distance_unit: "meters" } : {}),
      ...(p.duration_seconds !== undefined ? { duration_seconds: p.duration_seconds } : {})
    };
  });
  const ids = items.map((i) => i.exercise_id);
  return {
    ...baseProgram,
    program_id: week.week_id,
    planned_items: items,
    planned_exercise_ids: ids,
    exercise_pool: Object.fromEntries(ids.map((id) => [id, ex.get(id)])),
    target_exercise_id: ids[0]
  };
}

// An athlete with no week of their own logs what they train today: the
// exercises they chose for this session only, as a one-day week that isn't
// kept (TrainingWeekError, as for a week, if it isn't valid).
export function todaysSession(items: unknown, activityId: string | undefined, sessionKey: string): { week: TrainingWeek; stamp: OwnTrainingStamp } {
  const valid = validateTrainingWeek({ days: [{ items }] }, activityId);
  const week: TrainingWeek = { week_id: `today_${sessionKey}`, days: valid.days, lighter_every_fourth: false, saved_at: "" };
  return { week, stamp: { ...ownTrainingStamp(week, 0), today: true } };
}
