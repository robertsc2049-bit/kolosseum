// DEV NOTE: API boundary surface. "Start from a Kolosseum programme": a
// coach gets a draft template built from the engine's own programme for a
// sport, level and training days a week - one 4-week block (three loading
// weeks and a deload, periodised exactly as a self-directed athlete's), one
// session per training day - instead of a blank builder. Open exercise slots
// are filled with the engine's first recommendation; named competition lifts
// stay. The coach then edits it like any other draft; nothing is assigned.

import fs from "node:fs";
import path from "node:path";

import {
  MACRO_PHASES_BY_MODEL,
  cycleModelFor,
  sessionsPerWeek,
  describeProgrammeSlots,
  phase4AssembleProgram
} from "@kolosseum/engine/phases/phase4.js";
import { V1_ACTIVITIES } from "../../shared/v1-boundary/v1ActivityRegistry.mjs";
import { SPORT_ROLE_GROUP_BY_POSITION } from "./athlete_onboarding_service.js";
import { type WeekDose, readWeekDose } from "./athlete_training_week.js";
import { saveCoachProgrammeTemplate } from "./beta18_programme_template_service.js";
import { CONDITIONING_EXERCISE_IDS, type GeneralShape, generalBlockLabel, shapeGeneralSession } from "./general_training_goals.js";

// The method references these generated programmes rest on: progressive
// loading by level, blocks ending in a deload, RPE where chosen (the same
// sources as the catalogue's general programmes, programme_sources.mjs).
const METHOD_SOURCES = "Method based on: ACSM 2009 (progression models in resistance training); Haff & Triplett 2016 (NSCA Essentials); Helms 2016 (RPE by reps in reserve); Bell 2023 (deloading).";

type Json = Record<string, unknown>;

const LEVELS = new Set(["beginner", "amateur", "pro"]);
const LEVEL_LABEL: Record<string, string> = { beginner: "Beginner", amateur: "Amateur", pro: "Pro" };
const isRecord = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const titleCase = (id: string) => id.replaceAll("_", " ").replace(/\b\w/gu, (c) => c.toUpperCase());

// Someone not training for a sport is "General training" in a programme's name.
// Otherwise the sport's own name as the registry writes it ("Football", "MMA").
const SPORT_LABEL = new Map(V1_ACTIVITIES.map((activity) => [activity.activity_id, activity.display_label]));
const sportName = (id: string) => SPORT_LABEL.get(id) ?? titleCase(id);
const activityName = (id: string) => (id === "general_strength" ? "General training" : sportName(id));

export class StarterTemplateError extends Error {
  constructor(public readonly code: string, public readonly status: number, public readonly fieldErrors?: Json) {
    super(code);
  }
}

type SlotConstraints = { available_equipment?: string[] };
// Whose programme of the sport: a position or event group with its own (a
// rugby forward, a thrower) or a powerlifter's event (bench only).
export type SportVariant = { sport_role_id?: string; competition_event?: string };
const variantInput = (variant: SportVariant): SportVariant => ({
  ...(variant.sport_role_id ? { sport_role_id: variant.sport_role_id } : {}),
  ...(variant.competition_event ? { competition_event: variant.competition_event } : {})
});

// The position and event groups of a sport that have their own programme.
const EVENT_LABEL: Record<string, string> = { bench_only: "Bench only", squat_only: "Squat only", deadlift_only: "Deadlift only", push_pull: "Push-pull (bench and deadlift)" };
function sportVariants(activity: string): { variant_id: string; label: string; variant: SportVariant }[] {
  if (activity === "powerlifting") return Object.entries(EVENT_LABEL).map(([id, label]) => ({ variant_id: id, label, variant: { competition_event: id } }));
  return [...new Set(Object.values(SPORT_ROLE_GROUP_BY_POSITION[activity] ?? {}))].map((group) => {
    const words = group.replaceAll("_", " ");
    return { variant_id: group, label: words[0].toUpperCase() + words.slice(1), variant: { sport_role_id: `${activity}__${group}` } };
  });
}

// One distinct recommended exercise per open slot of each training day.
function defaultSelections(activity: string, level: string, daysPerWeek: number, constraints: SlotConstraints = {}, variant: SportVariant = {}): Record<string, string> {
  const days = describeProgrammeSlots({ activity_id: activity, experience_level: level, days_per_week: daysPerWeek, constraints, ...variantInput(variant) }) ?? [];
  const selections: Record<string, string> = {};
  for (const day of days) {
    const used = new Set(day.items.filter((i) => i.kind === "fixed").map((i) => (i as { exercise_id: string }).exercise_id));
    for (const item of day.items) {
      if (item.kind !== "slot") continue;
      const pick = item.recommended_exercise_ids.find((id) => !used.has(id)) ?? item.recommended_exercise_ids[0];
      if (pick) { selections[item.slot_id] = pick; used.add(pick); }
    }
  }
  return selections;
}

// Picks within the equipment, plus the slots nothing in it can fill. The
// engine needs every slot chosen, so those get the full-gym pick as a
// stand-in and the work items for them are taken out afterwards; the
// movements left out are named ("throw slam") for the coach.
function selectionsWithinEquipment(activity: string, level: string, daysPerWeek: number, constraints: SlotConstraints, variant: SportVariant = {}) {
  const selections = defaultSelections(activity, level, daysPerWeek, constraints, variant);
  const listing = describeProgrammeSlots({ activity_id: activity, experience_level: level, days_per_week: daysPerWeek, constraints, ...variantInput(variant) }) ?? [];
  const unfilled = listing.flatMap((day) => day.items.filter((item) => item.kind === "slot" && !selections[item.slot_id]).map((item) => (item as { slot_id: string }).slot_id));
  if (!unfilled.length) return { selections, standIns: new Set<string>(), leftOut: [] as string[] };
  const fullGym = defaultSelections(activity, level, daysPerWeek, {}, variant);
  const kept = new Set([...Object.values(selections), ...listing.flatMap((day) => day.items.filter((i) => i.kind === "fixed").map((i) => (i as { exercise_id: string }).exercise_id))]);
  const standIns = new Set<string>();
  for (const slotId of unfilled) {
    const standIn = fullGym[slotId];
    if (!standIn) continue;
    selections[slotId] = standIn;
    if (!kept.has(standIn)) standIns.add(standIn);
  }
  const leftOut = [...new Set(unfilled.map((slotId) => slotId.replace(/^[^.]*\./u, "").replace(/_\d+$/u, "").replaceAll("_", " ")))];
  return { selections, standIns, leftOut };
}

// An engine planned item as a template work item.
function workItem(item: Json, index: number): Json {
  const intensity = isRecord(item.intensity) ? item.intensity : { type: "bodyweight" };
  const distance = Number(item.distance_value ?? item.distance_m);
  const duration = Number(item.duration_seconds);
  const reps = Number(item.reps ?? 1);
  const mode = Number.isFinite(distance) && distance > 0 ? "distance" : Number.isFinite(duration) && duration > 0 ? "duration" : "reps";
  const load = intensity.type === "percent_1rm" ? "percent_1rm" : intensity.type === "rpe" ? "rpe" : intensity.type === "load" ? "fixed_weight" : "bodyweight";
  return {
    work_item_id: "",
    order_index: index + 1,
    exercise_id: String(item.exercise_id),
    planned_sets: Number(item.sets ?? 1),
    prescription_mode: mode,
    rep_mode: "fixed",
    planned_reps: reps,
    rep_min: reps,
    rep_max: reps,
    tempo: "",
    duration_mode: "fixed",
    planned_duration_seconds: mode === "duration" ? duration : 30,
    duration_min_seconds: mode === "duration" ? duration : 30,
    duration_max_seconds: mode === "duration" ? duration : 30,
    distance_mode: "fixed",
    distance_unit: item.distance_unit === "feet" ? "feet" : "meters",
    planned_distance_value: mode === "distance" ? distance : 20,
    distance_min_value: mode === "distance" ? distance : 20,
    distance_max_value: mode === "distance" ? distance : 20,
    load_mode: load,
    percent_1rm: load === "percent_1rm" ? Number(intensity.value) : 70,
    weight_value: load === "fixed_weight" ? Number(intensity.value) : 20,
    weight_unit: intensity.unit === "lb" ? "lb" : "kg",
    rpe_value: load === "rpe" ? Number(intensity.value) : 7,
    borg_value: 13,
    cr10_value: 5,
    rest_seconds: Number(item.rest_seconds ?? 90),
    role: item.role === "primary" ? "primary" : "accessory",
    coaching_notes: "",
    segment: "working",
    group_id: typeof item.group_id === "string" ? item.group_id : "",
    group_type: typeof item.group_type === "string" ? item.group_type : "straight",
    group_time_cap_seconds: Number(item.group_time_cap_seconds ?? 0),
    group_round_seconds: Number(item.group_round_seconds ?? 0),
    group_total_rounds: Number(item.group_total_rounds ?? 0)
  };
}

export async function createKolosseumStarterTemplate(coachUserId: string, input: unknown): Promise<Readonly<Json>> {
  if (!isRecord(input)) throw new StarterTemplateError("starter_template_invalid", 422);
  const activity = String(input.activity_id ?? "");
  const level = String(input.experience_level ?? "");
  const days = Number(input.days_per_week);
  const errors: Json = {};
  const model = cycleModelFor(activity);
  if (!model) errors.activity_id = "Choose a supported sport.";
  if (!LEVELS.has(level)) errors.experience_level = "Choose beginner, amateur or pro.";
  if (!Number.isInteger(days) || days < 1 || days > 6) errors.days_per_week = "Choose 1 to 6 training days a week.";
  if (Object.keys(errors).length || !model) throw new StarterTemplateError("starter_template_invalid", 422, errors);

  const phase = MACRO_PHASES_BY_MODEL[model][0];
  const selections = defaultSelections(activity, level, days);
  const weeks = [1, 2, 3, 4].map((week) => ({
    week_id: "",
    order_index: week,
    sessions: Array.from({ length: days }, (_, slot) => {
      const result = phase4AssembleProgram(
        { activity_id: activity, experience_level: level, training_cycle: { macro_phase: phase, meso_week: week, days_per_week: days, session_slot: slot }, exercise_selections: selections },
        { constraints: { constraints_version: "1.0.0" } } as never
      ) as unknown as Json;
      const program = isRecord(result.program) ? result.program : null;
      if (result.ok !== true || !program) throw new StarterTemplateError("starter_template_unavailable", 409);
      const items = Array.isArray(program.planned_items) ? program.planned_items.filter(isRecord) : [];
      return { session_id: "", order_index: slot + 1, title: `Day ${slot + 1}`, work_items: items.map(workItem) };
    })
  }));

  return saveCoachProgrammeTemplate({
    coach_user_id: coachUserId,
    template_version: 1,
    template_name: `Kolosseum ${sportName(activity)} - ${LEVEL_LABEL[level]}, ${days} day${days === 1 ? "" : "s"}`,
    description: `Started from the Kolosseum ${sportName(activity)} programme (${LEVEL_LABEL[level].toLowerCase()}): one 4-week block - three loading weeks and a deload. ${METHOD_SOURCES} Change anything before assigning it.`,
    activity_id: activity,
    event_plan: null,
    blocks: [{
      block_id: "",
      order_index: 1,
      name: "Kolosseum block",
      description: "Weeks 1-3 build, week 4 is a deload.",
      block_type: "general",
      week_count: 4,
      weeks
    }],
    updated_at_iso8601: new Date().toISOString()
  }) as Promise<Readonly<Json>>;
}

// --- Quick build -----------------------------------------------------------
// One short form - sport, level, days a week, length, goal, session length
// and equipment - builds a whole periodised draft: one 4-week block per four
// weeks (three loading weeks and a deload each), the blocks running through
// the goal's phases in order. Equipment narrows the exercise picks the way
// an athlete's own equipment does; a session length trims accessory work
// (never the main lifts) until the estimated session fits.

type Goal = { goal_id: string; label: string; summary: string; phases: (blocks: number) => string[]; shape?: GeneralShape };

const repeatTo = (pattern: string[], blocks: number) => Array.from({ length: blocks }, (_, n) => pattern[n % pattern.length]);

// The last block is the goal's own phase; the blocks before it lead up to
// it in order, earliest phase first (["acc", "int"] + "peak" over 4 blocks:
// acc, acc, int, peak).
function endingIn(lead: string[], last: string) {
  return (blocks: number): string[] => {
    const before = blocks - 1;
    if (before <= 0) return [last];
    const tail = lead.slice(Math.max(0, lead.length - before));
    const fill = Array(Math.max(0, before - tail.length)).fill(tail[0]);
    return [...fill, ...tail, last];
  };
}

export const QUICK_BUILD_GOALS: Readonly<Record<string, readonly Goal[]>> = Object.freeze({
  meet: [
    { goal_id: "build", label: "Get stronger", summary: "Volume then intensity blocks, repeating.", phases: (b) => repeatTo(["accumulation", "intensification"], b) },
    { goal_id: "peak", label: "Peak for a competition", summary: "Volume, then intensity, then a peak block to finish.", phases: endingIn(["accumulation", "intensification"], "peak") }
  ],
  season: [
    { goal_id: "off_season", label: "Off-season", summary: "Build strength while there are no matches.", phases: (b) => repeatTo(["off_season"], b) },
    { goal_id: "pre_season", label: "Pre-season", summary: "Off-season strength into pre-season to finish.", phases: endingIn(["off_season"], "pre_season") },
    { goal_id: "in_season", label: "In-season", summary: "Keep strength with two sessions a week around matches.", phases: (b) => repeatTo(["in_season"], b) }
  ],
  event: [
    { goal_id: "base", label: "Build a base", summary: "Base then build blocks.", phases: (b) => Array.from({ length: b }, (_, n) => (n < Math.ceil(b / 2) ? "base" : "build")) },
    { goal_id: "event_prep", label: "Prepare for an event", summary: "Base and build blocks, then event-specific work to finish.", phases: endingIn(["base", "build"], "specific") }
  ]
});

// Not training for a sport: get stronger, build muscle, general fitness or
// lose fat (general_training_goals.ts), or peak for a test day.
const GENERAL_GOALS: readonly Goal[] = Object.freeze([
  QUICK_BUILD_GOALS.meet[0],
  { goal_id: "muscle", label: "Build muscle", summary: "More sets of 6-12 reps; blocks alternate higher reps and heavier.", phases: (b) => repeatTo(["accumulation"], b), shape: "muscle" },
  { goal_id: "fitness", label: "General fitness", summary: "Strength work and conditioning every session - intervals one day, steady work the next.", phases: (b) => repeatTo(["accumulation"], b), shape: "fitness" },
  { goal_id: "fat_loss", label: "Lose fat", summary: "Strength work to hold on to muscle, plus more conditioning. Training only - Kolosseum gives no diet advice.", phases: (b) => repeatTo(["accumulation"], b), shape: "fat_loss" },
  { ...QUICK_BUILD_GOALS.meet[1], label: "Peak for a test day or competition" }
]);

function goalsFor(activity: string): readonly Goal[] {
  const model = cycleModelFor(activity);
  if (!model) return [];
  return activity === "general_strength" ? GENERAL_GOALS : QUICK_BUILD_GOALS[model];
}

const PHASE_LABEL: Record<string, string> = {
  accumulation: "Volume", intensification: "Intensity", peak: "Peak", off_season: "Off-season", pre_season: "Pre-season",
  in_season: "In-season", base: "Base", build: "Build", specific: "Event-specific"
};
const PHASE_BLOCK_TYPE: Record<string, string> = { accumulation: "volume", intensification: "strength", peak: "peak", specific: "peak" };

export const QUICK_BUILD_WEEKS: readonly number[] = Object.freeze([4, 8, 12, 16]);
export const QUICK_BUILD_SESSION_MINUTES: readonly number[] = Object.freeze([45, 60, 75, 90]);
// Always available, then what a home gym usually has (AthleteEquipmentCard).
const ALWAYS = ["bodyweight", "open_floor_space"];
const EQUIPMENT: Record<string, string[] | null> = {
  full_gym: null,
  home_gym: [...ALWAYS, "barbell", "rack", "bench", "plate", "dumbbell", "pull_up_bar", "resistance_band"],
  bodyweight: ALWAYS
};

export function quickBuildGoals(activityId: unknown): Json {
  const goals = goalsFor(String(activityId ?? ""));
  if (!goals.length) throw new StarterTemplateError("starter_template_invalid", 422, { activity_id: "Choose a supported sport." });
  return {
    ok: true,
    goals: goals.map(({ goal_id, label, summary }) => ({ goal_id, label, summary })),
    variants: sportVariants(String(activityId ?? "")).map(({ variant_id, label }) => ({ variant_id, label }))
  };
}

// Roughly how long a session takes: each set's work plus its rest, and ten
// minutes for the warm-up and changeovers.
function estimatedMinutes(items: Json[]): number {
  const seconds = items.reduce((sum, item) => {
    const sets = Number(item.planned_sets ?? 1);
    const work = item.prescription_mode === "duration" ? Number(item.planned_duration_seconds ?? 30) : 40;
    return sum + sets * (work + Number(item.rest_seconds ?? 90));
  }, 0);
  return Math.ceil(seconds / 60) + 10;
}

// Drop accessory work from the end until the session fits; the main lifts stay.
// The conditioning a general goal adds is part of the goal, so it stays too.
export function fitToSession(items: Json[], minutes: number | null): Json[] {
  if (!minutes) return items;
  const kept = [...items];
  while (estimatedMinutes(kept) > minutes) {
    const last = kept.map((item) => (item.role === "accessory" && !CONDITIONING_EXERCISE_IDS.has(String(item.exercise_id)) ? "accessory" : "")).lastIndexOf("accessory");
    if (last < 0 || kept.length <= 2) break;
    kept.splice(last, 1);
  }
  return kept.map((item, index) => ({ ...item, order_index: index + 1 }));
}

// Weights by RPE instead of % of max, so a programme can be assigned before
// the athlete's maxes are known: each % of max line becomes the RPE it
// works out at for its reps - reps to failure at that % from the Epley
// estimate (30 x (1/p - 1)), less the reps done, as reps in reserve - kept
// between 5 and 10 in whole numbers.
export function rpeForPercent(percent: number, reps: number): number {
  const repsToFailure = 30 * (100 / percent - 1);
  return Math.min(10, Math.max(5, Math.round(10 - (repsToFailure - reps))));
}

function byRpe(item: Json): Json {
  if (item.load_mode !== "percent_1rm") return item;
  return { ...item, load_mode: "rpe", rpe_value: rpeForPercent(Number(item.percent_1rm), Number(item.planned_reps ?? 1)) };
}

// Barbell and trap-bar lifts: the ones a % of max is written for.
let barbellLifts: Set<string> | null = null;
function isBarbellLift(exerciseId: string): boolean {
  if (!barbellLifts) {
    const doc = JSON.parse(fs.readFileSync(path.join(process.cwd(), "registries", "exercise", "exercise.registry.json"), "utf8")) as Json;
    const entries = isRecord(doc.entries) ? Object.values(doc.entries).filter(isRecord) : [];
    barbellLifts = new Set(entries
      .filter((entry) => Array.isArray(entry.equipment_requirements) && entry.equipment_requirements.some((kit) => kit === "barbell" || kit === "trap_bar"))
      .map((entry) => String(entry.exercise_id)));
  }
  return barbellLifts.has(exerciseId);
}

export const QUICK_BUILD_WEIGHTS: readonly string[] = Object.freeze(["percent_1rm", "rpe"]);

export async function createQuickBuildProgramme(coachUserId: string, input: unknown): Promise<Readonly<Json>> {
  if (!isRecord(input)) throw new StarterTemplateError("starter_template_invalid", 422);
  const activity = String(input.activity_id ?? "");
  const level = String(input.experience_level ?? "");
  const days = Number(input.days_per_week);
  const totalWeeks = Number(input.weeks);
  const goalId = String(input.goal ?? "");
  const minutes = input.session_minutes === null || input.session_minutes === undefined || input.session_minutes === "" ? null : Number(input.session_minutes);
  const equipmentId = String(input.equipment ?? "full_gym");
  const errors: Json = {};
  const model = cycleModelFor(activity);
  const goal = goalsFor(activity).find((g) => g.goal_id === goalId);
  if (!model) errors.activity_id = "Choose a supported sport.";
  if (!LEVELS.has(level)) errors.experience_level = "Choose beginner, amateur or pro.";
  if (!Number.isInteger(days) || days < 1 || days > 6) errors.days_per_week = "Choose 1 to 6 training days a week.";
  if (!QUICK_BUILD_WEEKS.includes(totalWeeks)) errors.weeks = "Choose 4, 8, 12 or 16 weeks.";
  if (model && !goal) errors.goal = "Choose a goal for this sport.";
  if (minutes !== null && !QUICK_BUILD_SESSION_MINUTES.includes(minutes)) errors.session_minutes = "Choose 45, 60, 75 or 90 minutes, or no limit.";
  if (!(equipmentId in EQUIPMENT)) errors.equipment = "Choose full gym, home gym or bodyweight.";
  const variantId = String(input.variant ?? "");
  const chosen = variantId ? sportVariants(activity).find((v) => v.variant_id === variantId) : undefined;
  if (variantId && !chosen) errors.variant = "Choose a position or event for this sport.";
  const variant = chosen?.variant ?? {};
  const weights = String(input.weights ?? "percent_1rm");
  if (!QUICK_BUILD_WEIGHTS.includes(weights)) errors.weights = "Choose % of max or RPE.";
  if (Object.keys(errors).length || !model || !goal) throw new StarterTemplateError("starter_template_invalid", 422, errors);

  const available = EQUIPMENT[equipmentId];
  const constraints: SlotConstraints = available ? { available_equipment: available } : {};
  const { selections, standIns, leftOut } = selectionsWithinEquipment(activity, level, days, constraints, variant);
  const phases = goal.phases(totalWeeks / 4);
  const blocks = phases.map((phase, blockIndex) => ({
    block_id: "",
    order_index: blockIndex + 1,
    name: `Block ${blockIndex + 1} - ${goal.shape ? generalBlockLabel(goal.shape, blockIndex) : PHASE_LABEL[phase] ?? titleCase(phase)}`,
    description: `${goal.shape ? generalBlockLabel(goal.shape, blockIndex) : PHASE_LABEL[phase] ?? titleCase(phase)}: ${phase === "peak" ? "weeks 1-3 build to the heaviest work, week 4 is the light week of the competition" : "weeks 1-3 build, week 4 is a deload"}.`,
    block_type: PHASE_BLOCK_TYPE[phase] ?? "general",
    week_count: 4,
    weeks: [1, 2, 3, 4].map((week) => ({
      week_id: "",
      order_index: week,
      sessions: Array.from({ length: sessionsPerWeek(phase, days, week) }, (_, slot) => {
        const result = phase4AssembleProgram(
          { activity_id: activity, experience_level: level, training_cycle: { macro_phase: phase, meso_week: week, days_per_week: days, session_slot: slot }, exercise_selections: selections, ...variantInput(variant) },
          // The picks were already made within the equipment (stand-ins included).
          { constraints: { constraints_version: "1.0.0" } } as never
        ) as unknown as Json;
        const program = isRecord(result.program) ? result.program : null;
        if (result.ok !== true || !program) throw new StarterTemplateError("starter_template_unavailable", 409);
        // With little kit two slots can land on the same exercise; the engine
        // marks the second one a repeat (<id>__r2) - one is enough here.
        const items = (Array.isArray(program.planned_items) ? program.planned_items.filter(isRecord) : [])
          .filter((item) => !standIns.has(String(item.exercise_id)) && !/__r\d+$/u.test(String(item.exercise_id)));
        const converted = items.map(workItem);
        const shaped = goal.shape
          ? shapeGeneralSession(converted, { shape: goal.shape, blockIndex, week, sessionIndex: slot, level, weights, equipment: equipmentId, percentLift: isBarbellLift })
          : converted;
        return { session_id: "", order_index: slot + 1, title: `Day ${slot + 1}`, work_items: fitToSession(shaped.map((item, index) => ({ ...(weights === "rpe" ? byRpe(item) : item), order_index: index + 1 })), minutes) };
      })
        // A day whose every exercise needs kit that isn't there is dropped.
        .filter((session) => session.work_items.length > 0)
        .map((session, index) => ({ ...session, order_index: index + 1, title: `Day ${index + 1}` }))
    }))
  }));
  if (blocks.some((block) => block.weeks.some((week) => week.sessions.length === 0))) {
    throw new StarterTemplateError("quick_build_equipment_too_limited", 422, { equipment: "There isn't enough to do for this sport with that equipment - choose more." });
  }

  const equipmentLabel = equipmentId === "home_gym" ? "home gym" : equipmentId === "bodyweight" ? "bodyweight only" : "full gym";
  return saveCoachProgrammeTemplate({
    coach_user_id: coachUserId,
    template_version: 1,
    // Says how weights are set, so a %-of-max and an RPE build don't share a name.
    template_name: `${activityName(activity)}${chosen ? ` (${chosen.label})` : ""} - ${goal.label}, ${LEVEL_LABEL[level]}, ${totalWeeks} weeks, ${weights === "rpe" ? "by effort (RPE)" : "% of max"}`,
    description: `Quick build: ${goal.label.toLowerCase()} for ${activityName(activity)}${chosen ? `, ${chosen.label.toLowerCase()}` : ""} (${LEVEL_LABEL[level].toLowerCase()}), ${days} day${days === 1 ? "" : "s"} a week, ${equipmentLabel}${minutes ? `, about ${minutes} minutes a session` : ""}, weights by ${weights === "rpe" ? "RPE (no maxes needed)" : "% of max (needs each athlete's maxes)"}. ${phases.length} block${phases.length === 1 ? "" : "s"} of 4 weeks, each ending in ${phases.includes("peak") ? (phases.length === 1 ? "the light week of the competition" : "a deload, the last in the light week of the competition") : "a deload"}.${leftOut.length ? ` Left out - needs equipment that isn't there: ${leftOut.join(", ")}.` : ""} ${METHOD_SOURCES} Change anything before assigning it.`,
    activity_id: activity,
    event_plan: null,
    blocks,
    updated_at_iso8601: new Date().toISOString()
  }) as Promise<Readonly<Json>>;
}

// A self-coached athlete's starter week (My training, walkthrough 11): the
// exercises quick build would give each training day of the sport (the
// athlete's position or event where it has its own programme), within
// the athlete's equipment, each with the engine's dose as written for a
// building week (the phase that leaves it as written, block week 2) - sets,
// reps, effort or % of max, rest, and the distance or time of carries, sleds,
// runs and holds. The athlete's sessions then move that dose through their
// own plan (athlete_training_week.ts). One of each exercise a day, at most
// `maxPerDay`; days the equipment leaves empty are left out. The athlete
// edits it before saving; weights still follow how they set them.
export type StarterWeekItem = { exercise_id: string; sets: number; reps: number; dose: WeekDose };
export function starterWeekDays(
  activity: string,
  level: string,
  daysPerWeek: number,
  availableEquipment: string[] | null,
  maxPerDay: number,
  variant: SportVariant = {}
): { items: StarterWeekItem[] }[] {
  const model = cycleModelFor(activity);
  if (!model || !LEVELS.has(level) || !Number.isInteger(daysPerWeek) || daysPerWeek < 1 || daysPerWeek > 6) return [];
  const phase = MACRO_PHASES_BY_MODEL[model][1];
  const constraints: SlotConstraints = availableEquipment ? { available_equipment: availableEquipment } : {};
  const { selections, standIns } = selectionsWithinEquipment(activity, level, daysPerWeek, constraints, variant);
  const days: { items: StarterWeekItem[] }[] = [];
  for (let slot = 0; slot < sessionsPerWeek(phase, daysPerWeek); slot += 1) {
    const result = phase4AssembleProgram(
      { activity_id: activity, experience_level: level, training_cycle: { macro_phase: phase, meso_week: 2, days_per_week: daysPerWeek, session_slot: slot }, exercise_selections: selections, ...variantInput(variant) },
      { constraints: { constraints_version: "1.0.0" } } as never
    ) as unknown as Json;
    const program = isRecord(result.program) ? result.program : null;
    if (result.ok !== true || !program) continue;
    const lighterRepeat = level !== "beginner" && isRecord(program.training_cycle) && program.training_cycle.lighter_repeat === true;
    const seen = new Set<string>();
    const items = (Array.isArray(program.planned_items) ? program.planned_items.filter(isRecord) : [])
      .filter((item) => {
        const id = String(item.exercise_id ?? "");
        if (!id || standIns.has(id) || /__r\d+$/u.test(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map((item): StarterWeekItem | null => {
        const distance = Number(item.distance_value ?? item.distance_m);
        const duration = Number(item.duration_seconds);
        const group = item.group_id && item.group_type !== "straight"
          ? {
              group_id: item.group_id, group_type: item.group_type,
              ...(item.group_time_cap_seconds ? { time_cap_seconds: item.group_time_cap_seconds } : {}),
              ...(item.group_round_seconds ? { round_seconds: item.group_round_seconds } : {}),
              ...(item.group_total_rounds ? { total_rounds: item.group_total_rounds } : {})
            }
          : null;
        const dose = readWeekDose({
          intensity: item.intensity,
          rest_seconds: Math.round(Number(item.rest_seconds ?? 90)),
          ...(distance > 0 ? { distance_m: Math.round(distance) } : duration > 0 ? { duration_seconds: Math.round(duration) } : {}),
          ...(group ? { group } : {}),
          ...(lighterRepeat ? { repeat: true } : {})
        }, String(item.exercise_id));
        if (!dose) return null;
        return { exercise_id: String(item.exercise_id), sets: Math.max(1, Math.round(Number(item.sets ?? 3))), reps: Math.max(1, Math.round(Number(item.reps ?? 8))), dose };
      })
      .filter((item): item is StarterWeekItem => item !== null)
      .slice(0, maxPerDay);
    if (items.length) days.push({ items });
  }
  return days;
}
