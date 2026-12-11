// DEV NOTE: The rules of a self-coached athlete's own training week
// (athlete_training_week_service.ts holds and serves it): which exercises they
// can choose, what a valid week is, which day and week a session falls on, and
// that day's session as the engine's planned items, dosed for where the
// athlete is in their plan (phase, week of the block, level). Pure apart from
// reading the registries.

import fs from "node:fs";
import path from "node:path";
import { type Phase4ItemGroup, type Phase4ItemPrescription, type RecoveryChoice, type TrainingCycle, applyLevelCeiling, chooseRecovery, firstRecoverySlot, isPowerOrEccentricWork, periodisePrescriptions, recoveryDose, sessionsPerWeek, withoutLoneSupersets } from "@kolosseum/engine/phases/phase4.js";
import { maxPercentFor } from "../../shared/strength-reference/parentLifts.mjs";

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
// programme does): effort, % of max or bodyweight (jumps, sprints, throws,
// pull-ups), rest, a distance or time for carries, sleds, runs and holds, and
// the superset or timed workout it belongs to. repeat: the day comes round
// for the second time that week, so it stays light in every phase. An
// exercise the athlete chose has none of this.
export type WeekDose = {
  intensity: { type: "rpe" | "percent_1rm"; value: number } | { type: "bodyweight" };
  rest_seconds: number;
  distance_m?: number;
  duration_seconds?: number;
  group?: Phase4ItemGroup;
  repeat?: true;
};
export type WeekItem = { exercise_id: string; sets: number; reps: number; dose?: WeekDose };
export type TrainingWeek = { week_id: string; days: { items: WeekItem[] }[]; lighter_every_fourth: boolean; saved_at: string };
export type OwnTrainingStamp = { week_id: string; day_number: number; days_total: number; week_number: number; lighter: boolean; today?: true;
  // A short recovery session: the week already has the training its phase plans.
  recovery?: true;
  // One lighter session on top of an in-season or peak week's training.
  extra?: true;
  // The plan's peak before a meet, and its last, light week: shown on the
  // session as they are for a generated programme.
  peak?: true;
  meet_week?: true;
};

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

const GROUP_TYPES: ReadonlySet<string> = new Set(["superset", "circuit", "complex", "amrap", "emom", "for_time"]);
function readGroup(raw: unknown): Phase4ItemGroup | null {
  if (!isRecord(raw) || !/^[a-z0-9][a-z0-9_]{0,63}$/u.test(text(raw.group_id)) || !GROUP_TYPES.has(text(raw.group_type))) return null;
  const group: Phase4ItemGroup = { group_id: text(raw.group_id), group_type: raw.group_type as Phase4ItemGroup["group_type"] };
  for (const [key, max] of [["time_cap_seconds", 7200], ["round_seconds", 3600], ["total_rounds", 100]] as const) {
    if (raw[key] === undefined) continue;
    const value = posInt(raw[key], max);
    if (value === null) return null;
    group[key] = value;
  }
  // A timed workout without its clock isn't one.
  if ((group.group_type === "amrap" || group.group_type === "for_time") && group.time_cap_seconds === undefined) return null;
  if (group.group_type === "emom" && (group.round_seconds === undefined || group.total_rounds === undefined)) return null;
  return group;
}

// A starter week's dose as saved and read back; anything that isn't one is
// dropped (the exercise then counts as one the athlete chose). Pulls and
// partials go past the max of the lift they build (a snatch pull at 105% of
// the snatch); nothing else goes over 95%.
export function readWeekDose(raw: unknown, exerciseId: string): WeekDose | undefined {
  if (!isRecord(raw) || !isRecord(raw.intensity)) return undefined;
  const type = raw.intensity.type;
  const value = Number(raw.intensity.value);
  const top = maxPercentFor(exerciseId) > 100 ? maxPercentFor(exerciseId) : 95;
  const intensity: WeekDose["intensity"] | null = type === "bodyweight" ? { type }
    : (type === "rpe" && value >= 5 && value <= 10) || (type === "percent_1rm" && value >= 40 && value <= top) ? { type, value } : null;
  const rest = Number(raw.rest_seconds);
  if (!intensity || !Number.isInteger(rest) || rest < 0 || rest > 600) return undefined;
  const distance = raw.distance_m === undefined ? undefined : posInt(raw.distance_m, 5000);
  const duration = raw.duration_seconds === undefined ? undefined : posInt(raw.duration_seconds, 3600);
  const group = raw.group === undefined ? undefined : readGroup(raw.group);
  if (distance === null || duration === null || group === null || (distance !== undefined && duration !== undefined)) return undefined;
  return {
    intensity,
    rest_seconds: rest,
    ...(distance !== undefined ? { distance_m: distance } : {}),
    ...(duration !== undefined ? { duration_seconds: duration } : {}),
    ...(group ? { group } : {}),
    ...(raw.repeat === true ? { repeat: true } : {})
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
        const dose = readWeekDose(item.dose, id);
        // A starter week's skipping is 100 jump-ropes a set.
        const maxReps = dose ? 100 : 30;
        if (!Number.isInteger(reps) || reps < 1 || reps > maxReps) errors[`${where}_reps`] = `Choose 1 to ${maxReps} reps.`;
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

const isFast = (id: string) => registries().exercises.get(id)?.fast_execution === true;
const patternOf = (id: string) => text(registries().exercises.get(id)?.movement_pattern_id);
const LOWER_OR_IMPACT = /^(squat|hinge|single_leg_|knee_|hip_extension|carry_|jump_|sprint_|deceleration|change_of_direction)/u;

// The week's days, the most upper-body one first.
function upperFirst(week: TrainingWeek): number[] {
  const lower = week.days.map((day) => day.items.filter((item) => LOWER_OR_IMPACT.test(patternOf(item.exercise_id))).length / day.items.length);
  return week.days.map((_, i) => i).sort((a, b) => lower[a] - lower[b] || a - b);
}

// The days a week the athlete trains: their saved week's, or their plan's
// where that is more (a 2-day week gone through twice on a 4-day plan).
const daysAWeek = (week: TrainingWeek, cycle: TrainingCycle) => Math.max(week.days.length, cycle.days_per_week);

function recoveryFrom(week: TrainingWeek, cycle: TrainingCycle): RecoveryChoice | null {
  return chooseRecovery(
    week.days.map((day) => ({ ids: day.items.map((item) => item.exercise_id), prescriptions: day.items.map((item) => ({ group: item.dose?.group })) })),
    cycle.session_slot > firstRecoverySlot(cycle.macro_phase, daysAWeek(week, cycle), cycle.meso_week), isFast, patternOf, upperFirst(week)
  );
}

// The athlete's next session of their own week, held to the sessions their
// plan's phase allows, as the generated programme is (engine templates.ts):
// two a week in season, in a taper, in the transition and in the week of a
// meet, three in the rest of a peak;
// in season and in a peak one lighter session on top, from the most
// upper-body day; anything more in the same week is a short recovery session,
// as is a session beyond their training days. Close to a competition the
// sessions that count are the week's first days; otherwise the days carry on
// in order from the last one trained. trained: their sessions of this week's
// days so far, not counting extra and recovery ones.
export function ownTrainingStampFor(week: TrainingWeek, trained: number, cycle: TrainingCycle | null): OwnTrainingStamp {
  const own = ownTrainingStamp(week, trained);
  if (!cycle) return own;
  // The plan's own deload, taper or transition week is shown as a lighter week.
  const stamp = { ...own, lighter: own.lighter || cycleIsLighter(cycle) };
  const days = daysAWeek(week, cycle);
  const planned = sessionsPerWeek(cycle.macro_phase, days, cycle.meso_week);
  const slot = cycle.session_slot;
  if (slot >= firstRecoverySlot(cycle.macro_phase, days, cycle.meso_week)) {
    const chosen = recoveryFrom(week, cycle);
    return { ...stamp, ...(chosen ? { day_number: chosen.day + 1 } : {}), recovery: true };
  }
  if (slot >= planned) return { ...stamp, day_number: upperFirst(week)[0] + 1, extra: true };
  const firstDays = planned < days && (cycle.macro_phase === "peak" || cycle.macro_phase === "taper");
  return firstDays ? { ...stamp, day_number: (slot % week.days.length) + 1 } : stamp;
}

// Supersets and timed workouts as the athlete left them: an exercise swapped
// in the middle of one takes its place in it, and one whose members no
// longer sit together is straight sets.
function groupsOf(items: WeekItem[]): (Phase4ItemGroup | undefined)[] {
  const own = items.map((item) => item.dose?.group);
  const filled = own.map((g, i) => g ?? (own[i - 1] && own[i - 1]!.group_id === own[i + 1]?.group_id ? own[i - 1] : undefined));
  return filled.map((g, i) => {
    const first = g ? filled.findIndex((x) => x?.group_id === g.group_id) : -1;
    return g && filled.slice(first, i).every((x) => x?.group_id === g.group_id) ? g : undefined;
  });
}

// The second time a starter day comes round in a week stays light whatever
// the phase adds to it: 75% or RPE 7 at most, never a single.
function keepRepeatLight(p: Phase4ItemPrescription, item: WeekItem): Phase4ItemPrescription {
  if (item.dose?.repeat !== true || (p.group && p.group.group_type !== "superset")) return p;
  if (p.intensity.type === "rpe") return { ...p, intensity: { type: "rpe", value: Math.min(7, p.intensity.value) } };
  if (p.intensity.type !== "percent_1rm" || maxPercentFor(item.exercise_id) > 100) return p;
  const perRep = p.distance_m === undefined && p.duration_seconds === undefined;
  return { ...p, reps: perRep ? Math.max(2, p.reps) : p.reps, intensity: { type: "percent_1rm", value: Math.min(75, p.intensity.value) } };
}

// Today's session as the engine's planned items. A starter-week exercise
// keeps the engine's dose; one the athlete chose is an effort target (RPE 8).
// Both then follow the athlete's plan as the generated programme does -
// the phase (more volume off-season, heavier and fewer near a peak, half in a
// taper), the week of the block (easier first week, harder third, deload
// fourth), their sport's meet rules (heavy singles on the competition lifts
// in a peak) and their level's ceiling (beginners at RPE 7 or below, no % of
// max). The athlete's own way of setting weights turns that into a weight,
// a progression or an effort. A lighter week they asked for takes a set off
// everything, unless the plan already makes the week lighter. A session they
// chose for today only keeps the reps they chose: no meet singles.
export function ownTrainingProgram(baseProgram: Json, week: TrainingWeek, stamp: OwnTrainingStamp, cycle: TrainingCycle | null = null, level?: string, activity?: string): Json {
  const { exercises: ex } = registries();
  const recovered = stamp.recovery && cycle ? recoveryFrom(week, cycle) : null;
  // Nothing in their week is easy (one day of snatch, clean and squat): the
  // recovery session the generated programme has for their sport.
  if (stamp.recovery && !recovered && isRecord(baseProgram.training_cycle) && baseProgram.training_cycle.recovery_session === true) return baseProgram;
  const all = week.days[stamp.day_number - 1].items;
  const sessionId = `${week.week_id}_w${stamp.week_number}_d${stamp.day_number}${stamp.recovery ? `_recovery${cycle?.session_slot ?? ""}` : stamp.extra ? "_extra" : ""}`;
  const power = (id: string) => isPowerOrEccentricWork(id, isFast(id));
  const wanted = all.map((item, i) => (recovered ? recovered.keep[i] : stamp.recovery ? !power(item.exercise_id) : stamp.extra ? !isFast(item.exercise_id) : true));
  const keep = wanted.some(Boolean) ? wanted : all.map(() => true);
  const groups = groupsOf(all);
  const items = all.filter((_, i) => keep[i]);
  const base = withoutLoneSupersets(all.map((item, i): Phase4ItemPrescription => ({
    sets: item.sets,
    reps: item.reps,
    intensity: item.dose ? { ...item.dose.intensity } : { type: "rpe", value: 8 },
    rest_seconds: item.dose ? item.dose.rest_seconds : i === 0 ? 180 : 120,
    ...(item.dose?.distance_m !== undefined ? { distance_m: item.dose.distance_m } : {}),
    ...(item.dose?.duration_seconds !== undefined ? { duration_seconds: item.dose.duration_seconds } : {}),
    ...(groups[i] ? { group: { ...groups[i]! } } : {})
  })).filter((_, i) => keep[i]));
  const ids = items.map((item) => item.exercise_id);
  const planned = cycle
    ? periodisePrescriptions(base, cycle, level, ids.map(power), stamp.today ? undefined : activity, ids, stamp.extra === true)
    : base.map((p) => applyLevelCeiling(p, level));
  const dosed = planned.map((p, i) => (stamp.recovery ? recoveryDose(p) : keepRepeatLight(p, items[i])));
  const takeASetOff = stamp.lighter && !stamp.recovery && !cycleIsLighter(cycle);
  const plannedItems = items.map((item, i) => {
    const p = dosed[i];
    const timed = p.group !== undefined && p.group.group_type !== "superset";
    return {
      block_id: `${week.week_id}_block`, item_id: `${sessionId}_${i + 1}`, exercise_id: item.exercise_id, session_id: sessionId,
      role: i === 0 ? "primary" : "accessory", coaching_notes: "", segment: "working",
      group_id: p.group?.group_id ?? "", group_type: p.group?.group_type ?? "straight", group_time_cap_seconds: p.group?.time_cap_seconds ?? 0,
      group_round_seconds: p.group?.round_seconds ?? 0, group_total_rounds: p.group?.total_rounds ?? 0,
      prescription_mode: p.distance_m !== undefined ? "distance" : p.duration_seconds !== undefined ? "duration" : "reps",
      tempo: "", sets: takeASetOff && !timed ? Math.max(1, p.sets - 1) : p.sets, reps: p.reps,
      intensity: p.intensity, resolved_load: null, rest_seconds: p.rest_seconds,
      ...(p.distance_m !== undefined ? { distance_value: p.distance_m, distance_unit: "meters" } : {}),
      ...(p.duration_seconds !== undefined ? { duration_seconds: p.duration_seconds } : {})
    };
  });
  return {
    ...baseProgram,
    program_id: week.week_id,
    planned_items: plannedItems,
    planned_exercise_ids: ids,
    exercise_pool: Object.fromEntries(ids.map((id) => [id, ex.get(id)])),
    target_exercise_id: ids[0]
  };
}

// A day now matches another of the old week's days better than its own, and
// kept under half of its own: the days were moved around, so a place in the
// old order means nothing. Swapping one of two exercises on a day is an edit,
// even when the new one is also on another day.
export function daysReordered(before: readonly { items: readonly { exercise_id: string }[] }[], after: readonly { items: readonly { exercise_id: string }[] }[]): boolean {
  const ids = (day: { items: readonly { exercise_id: string }[] }) => new Set(day.items.map((item) => item.exercise_id));
  const shared = (a: Set<string>, b: Set<string>) => [...a].filter((id) => b.has(id)).length;
  const old = before.map(ids);
  return after.some((day, i) => {
    const now = ids(day);
    const own = shared(now, old[i] ?? new Set());
    return own * 2 < now.size && old.some((other, j) => j !== i && shared(now, other) > own);
  });
}

// The first week back after a break: a deload week's sets (cycle is already
// on its deload week) at an ordinary first week's effort, which
// programme_reentry.ts then lightens by how long they were away. 3 sets
// become 2 and 5 become 3. The week of a meet stays as light as it is. A
// taper or transition week has no deload of its own, so its sets are cut the
// same way here: back from a break in the taper, 24 sets are not 24 sets.
export function firstWeekBackProgram(baseProgram: Json, week: TrainingWeek, stamp: OwnTrainingStamp, cycle: TrainingCycle, level?: string, activity?: string): Json {
  const deload = ownTrainingProgram(baseProgram, week, stamp, cycle, level, activity);
  if (stamp.recovery || cycle.macro_phase === "peak") return deload;
  const ordinary = ownTrainingProgram(baseProgram, week, stamp, { ...cycle, meso_week: 1 }, level, activity).planned_items as Json[];
  const noDeload = cycle.macro_phase === "taper" || cycle.macro_phase === "transition";
  return {
    ...deload,
    planned_items: (deload.planned_items as Json[]).map((item, i) => {
      const timed = item.group_type !== "straight" && item.group_type !== "superset";
      const sets = Number(item.sets);
      return { ...item, intensity: ordinary[i].intensity, ...(noDeload && !timed && Number.isInteger(sets) ? { sets: Math.max(1, Math.round(sets * 0.6)) } : {}) };
    })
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
