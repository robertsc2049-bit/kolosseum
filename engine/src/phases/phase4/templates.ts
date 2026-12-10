
// DEV NOTE: Engine-side implementation surface. Keep this code deterministic, closed-world, and
// free of product/UI/coach-note influence. Engine truth must come from explicit inputs,
// canonical registries, and validated contracts only.

import type { Phase4GroupType, Phase4ItemGroup, Phase4ItemPrescription, Phase4MicrocycleDay, Phase4Template } from "./types.js";
import { OVER_MAX_LIFTS, OVER_MAX_PERCENT, cycleModelFor, isPowerOrEccentricWork, firstRecoverySlot, periodisePrescriptions, recoveryDose, sessionsPerWeek, type TrainingCycle } from "./periodisation.js";
import { defaultPrescription } from "./planned_items.js";
import { loadRegistryBundle } from "../../registries/loadRegistryBundle.js";

type ProgramLevelVariant = {
  exercise_eligibility: string[];
  item_prescriptions: Phase4ItemPrescription[];
  microcycle?: Phase4MicrocycleDay[];
};

// The base entry is the amateur programme; beginner and pro may each declare
// their own session. A level with no variant falls back to the base entry.
export const PROGRAM_LEVELS = ["beginner", "amateur", "pro"] as const;
export type ProgramLevel = (typeof PROGRAM_LEVELS)[number];

// A competition event (powerlifting's single-lift and push-pull divisions) is
// its own programme with its own level variants. The base entry is full power.
export const COMPETITION_EVENTS = ["full_power", "bench_only", "deadlift_only", "push_pull", "squat_only"] as const;
export type CompetitionEvent = (typeof COMPETITION_EVENTS)[number];

type ProgramEventVariant = ProgramLevelVariant & {
  level_variants?: Partial<Record<"beginner" | "pro", ProgramLevelVariant>>;
};

export type ProgramTemplateEntry = {
  activity_id: string;
  template_id: string;
  exercise_eligibility: string[];
  item_prescriptions?: Phase4ItemPrescription[];
  microcycle?: Phase4MicrocycleDay[];
  level_variants?: Partial<Record<"beginner" | "pro", ProgramLevelVariant>>;
  event_variants?: Partial<Record<Exclude<CompetitionEvent, "full_power">, ProgramEventVariant>>;
  // Position-group programmes (e.g. rugby forwards and backs), keyed by role
  // group and selected by sport_role_id "<activity_id>__<role group>".
  role_variants?: Record<string, ProgramEventVariant>;
};

type ProgramTemplateRegistry = {
  registry_id: "program";
  version: string;
  entries: ProgramTemplateEntry[];
};

function die(msg: string): never {
  throw new Error(`PHASE4_TEMPLATE_REGISTRY: ${msg}`);
}

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}

function positiveInt(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x > 0;
}

const GROUP_TYPES: readonly Phase4GroupType[] = ["superset", "circuit", "complex", "amrap", "emom", "for_time"];
const PRIMARY_COUNT = 4;

function nonNegativeInt(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= 0;
}

function validateGroup(raw: unknown, at: string): Phase4ItemGroup {
  if (!isPlainObject(raw)) die(`${at}.group not an object`);
  const { group_id, group_type, time_cap_seconds, round_seconds, total_rounds } = raw;
  if (typeof group_id !== "string" || !/^[a-z0-9][a-z0-9_]*$/.test(group_id)) die(`${at}.group.group_id invalid`);
  if (typeof group_type !== "string" || !GROUP_TYPES.includes(group_type as Phase4GroupType)) die(`${at}.group.group_type invalid`);

  const group: Phase4ItemGroup = { group_id, group_type: group_type as Phase4GroupType };
  if (group_type === "amrap" || group_type === "for_time") {
    if (!positiveInt(time_cap_seconds)) die(`${at}.group.time_cap_seconds required for ${group_type}`);
    group.time_cap_seconds = time_cap_seconds;
  }
  // Rounds for time: the members in order, then again, that many times (a
  // HYROX compromised run: 1 km, a station, 1 km, ...).
  if (group_type === "for_time" && total_rounds !== undefined) {
    if (!positiveInt(total_rounds)) die(`${at}.group.total_rounds must be a positive integer`);
    group.total_rounds = total_rounds;
  }
  if (group_type === "emom") {
    if (!positiveInt(round_seconds) || !positiveInt(total_rounds)) die(`${at}.group emom requires round_seconds and total_rounds`);
    group.round_seconds = round_seconds;
    group.total_rounds = total_rounds;
  }
  return group;
}

// Groups must be contiguous, declared identically on every member, and sit
// entirely within the primaries - timebox pruning only ever drops accessories,
// so this guarantees a group is never split.
function validateGroupLayout(prescriptions: Phase4ItemPrescription[], at: string): void {
  const seen = new Set<string>();
  let previous: Phase4ItemGroup | undefined;
  prescriptions.forEach((p, j) => {
    const g = p.group;
    if (g) {
      if (j >= PRIMARY_COUNT) die(`${at}[${j}].group must be within the first ${PRIMARY_COUNT} (primary) items`);
      if (previous?.group_id === g.group_id) {
        if (JSON.stringify(previous) !== JSON.stringify(g)) die(`${at}[${j}].group must match the rest of group ${g.group_id}`);
      } else {
        if (seen.has(g.group_id)) die(`${at}[${j}].group ${g.group_id} must be contiguous`);
        seen.add(g.group_id);
      }
    }
    previous = g;
  });
}

// item_prescriptions is optional; when present it must align 1:1 with a
// duplicate-free exercise_eligibility so planned item i gets prescription i.
function validateItemPrescriptions(raw: unknown, i: number, eligibility: string[]): Phase4ItemPrescription[] {
  const at = `program.entries[${i}].item_prescriptions`;
  if (!Array.isArray(raw)) die(`${at} must be an array`);
  if (raw.length !== eligibility.length) die(`${at} must align 1:1 with exercise_eligibility`);
  if (new Set(eligibility).size !== eligibility.length) die(`${at} requires a duplicate-free exercise_eligibility`);

  const prescriptions = raw.map((p, j): Phase4ItemPrescription => {
    if (!isPlainObject(p)) die(`${at}[${j}] not an object`);
    const { sets, reps, rest_seconds, intensity } = p;
    if (!positiveInt(sets)) die(`${at}[${j}].sets must be a positive integer`);
    if (!positiveInt(reps)) die(`${at}[${j}].reps must be a positive integer`);
    const group = p["group"] === undefined ? undefined : validateGroup(p["group"], `${at}[${j}]`);
    // Movements inside a timed group run back to back, so 0 rest is valid there.
    if (group ? !nonNegativeInt(rest_seconds) : !positiveInt(rest_seconds)) {
      die(`${at}[${j}].rest_seconds must be a positive integer (or 0 inside a group)`);
    }
    const rest = rest_seconds as number;
    if (!isPlainObject(intensity)) die(`${at}[${j}].intensity not an object`);

    const type = intensity["type"];
    const value = intensity["value"];
    let out: Phase4ItemPrescription;
    if (type === "bodyweight") {
      out = { sets, reps, rest_seconds: rest, intensity: { type } };
    } else if (type === "percent_1rm" && typeof value === "number" && value > 0 && value <= (OVER_MAX_LIFTS.has(eligibility[j]) ? OVER_MAX_PERCENT : 100)) {
      out = { sets, reps, rest_seconds: rest, intensity: { type, value } };
    } else if (type === "rpe" && typeof value === "number" && value >= 1 && value <= 10) {
      out = { sets, reps, rest_seconds: rest, intensity: { type, value } };
    } else {
      die(`${at}[${j}].intensity must be bodyweight, percent_1rm (0-100], up to ${OVER_MAX_PERCENT} for a pull or partial, or rpe [1-10]`);
    }
    if (group) out.group = group;
    const fixed = p["fixed"];
    if (fixed !== undefined) {
      if (fixed !== true) die(`${at}[${j}].fixed may only be true`);
      out.fixed = true;
    }
    const distance = p["distance_m"];
    const duration = p["duration_seconds"];
    if (distance !== undefined && duration !== undefined) die(`${at}[${j}] may declare distance_m or duration_seconds, not both`);
    if (distance !== undefined) {
      if (typeof distance !== "number" || !(distance > 0) || distance > 10000) die(`${at}[${j}].distance_m must be a number in (0, 10000]`);
      out.distance_m = distance;
    }
    if (duration !== undefined) {
      if (!positiveInt(duration) || duration > 3600) die(`${at}[${j}].duration_seconds must be an integer in [1, 3600]`);
      out.duration_seconds = duration;
    }
    return out;
  });
  validateGroupLayout(prescriptions, at);
  return prescriptions;
}

// A training week of 2-4 distinct sessions, in priority order (a two-session
// in-season week uses the first two).
function validateMicrocycle(raw: unknown, i: number, at: string): Phase4MicrocycleDay[] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 4) die(`${at}.microcycle must list 2-4 sessions`);
  const ids = new Set<string>();
  return raw.map((day, d) => {
    const here = `${at}.microcycle[${d}]`;
    if (!isPlainObject(day)) die(`${here} must be an object`);
    const day_id = day["day_id"];
    const focus = day["focus"];
    if (typeof day_id !== "string" || !/^[a-z][a-z0-9_]*$/.test(day_id)) die(`${here}.day_id invalid`);
    if (ids.has(day_id)) die(`${here}.day_id ${day_id} duplicated`);
    ids.add(day_id);
    if (typeof focus !== "string" || !/^[a-z][a-z0-9_]*$/.test(focus)) die(`${here}.focus invalid`);
    const elig = day["exercise_eligibility"];
    if (!Array.isArray(elig) || elig.length === 0 || !elig.every((x) => typeof x === "string" && x.trim() !== "")) {
      die(`${here}.exercise_eligibility must be a non-empty string array`);
    }
    return { day_id, focus, exercise_eligibility: elig as string[], item_prescriptions: validateItemPrescriptions(day["item_prescriptions"], i, elig as string[]) };
  });
}

function validateLevelVariants(raw: unknown, i: number): Partial<Record<"beginner" | "pro", ProgramLevelVariant>> {
  const at = `program.entries[${i}].level_variants`;
  if (!isPlainObject(raw)) die(`${at} must be an object`);
  const out: Partial<Record<"beginner" | "pro", ProgramLevelVariant>> = {};
  for (const [level, variant] of Object.entries(raw)) {
    if (level !== "beginner" && level !== "pro") die(`${at} may only declare beginner or pro (amateur is the base entry), got ${level}`);
    if (!isPlainObject(variant)) die(`${at}.${level} must be an object`);
    const elig = variant["exercise_eligibility"];
    if (!Array.isArray(elig) || elig.length === 0 || !elig.every((x) => typeof x === "string" && x.trim() !== "")) {
      die(`${at}.${level}.exercise_eligibility must be a non-empty string array`);
    }
    out[level] = {
      exercise_eligibility: elig as string[],
      item_prescriptions: validateItemPrescriptions(variant["item_prescriptions"], i, elig as string[])
    };
    if (variant["microcycle"] !== undefined) out[level]!.microcycle = validateMicrocycle(variant["microcycle"], i, `${at}.${level}`);
  }
  return out;
}

function validateEventVariants(raw: unknown, i: number): NonNullable<ProgramTemplateEntry["event_variants"]> {
  const at = `program.entries[${i}].event_variants`;
  if (!isPlainObject(raw)) die(`${at} must be an object`);
  const out: NonNullable<ProgramTemplateEntry["event_variants"]> = {};
  for (const [event, variant] of Object.entries(raw)) {
    if (event === "full_power" || !(COMPETITION_EVENTS as readonly string[]).includes(event)) {
      die(`${at} may only declare bench_only, deadlift_only, push_pull or squat_only (full_power is the base entry), got ${event}`);
    }
    if (!isPlainObject(variant)) die(`${at}.${event} must be an object`);
    const elig = variant["exercise_eligibility"];
    if (!Array.isArray(elig) || elig.length === 0 || !elig.every((x) => typeof x === "string" && x.trim() !== "")) {
      die(`${at}.${event}.exercise_eligibility must be a non-empty string array`);
    }
    const parsed: ProgramEventVariant = {
      exercise_eligibility: elig as string[],
      item_prescriptions: validateItemPrescriptions(variant["item_prescriptions"], i, elig as string[])
    };
    if (variant["microcycle"] !== undefined) parsed.microcycle = validateMicrocycle(variant["microcycle"], i, `${at}.${event}`);
    if (variant["level_variants"] !== undefined) parsed.level_variants = validateLevelVariants(variant["level_variants"], i);
    out[event as Exclude<CompetitionEvent, "full_power">] = parsed;
  }
  return out;
}

const ROLE_GROUP = /^[a-z][a-z_]*$/;

function validateRoleVariants(raw: unknown, i: number): NonNullable<ProgramTemplateEntry["role_variants"]> {
  const at = `program.entries[${i}].role_variants`;
  if (!isPlainObject(raw) || Object.keys(raw).length === 0) die(`${at} must be a non-empty object`);
  const out: NonNullable<ProgramTemplateEntry["role_variants"]> = {};
  for (const [role, variant] of Object.entries(raw)) {
    if (!ROLE_GROUP.test(role)) die(`${at} role group must be lower_snake_case, got ${role}`);
    if (!isPlainObject(variant)) die(`${at}.${role} must be an object`);
    const elig = variant["exercise_eligibility"];
    if (!Array.isArray(elig) || elig.length === 0 || !elig.every((x) => typeof x === "string" && x.trim() !== "")) {
      die(`${at}.${role}.exercise_eligibility must be a non-empty string array`);
    }
    const parsed: ProgramEventVariant = {
      exercise_eligibility: elig as string[],
      item_prescriptions: validateItemPrescriptions(variant["item_prescriptions"], i, elig as string[])
    };
    if (variant["microcycle"] !== undefined) parsed.microcycle = validateMicrocycle(variant["microcycle"], i, `${at}.${role}`);
    if (variant["level_variants"] !== undefined) parsed.level_variants = validateLevelVariants(variant["level_variants"], i);
    out[role] = parsed;
  }
  return out;
}

// Exported for tests: the load-time validator every registry entry passes through.
export function validateProgramRegistry(doc: unknown): ProgramTemplateRegistry {
  if (!isPlainObject(doc)) die(`program registry not an object`);

  const registry_id = doc["registry_id"];
  const version = doc["version"];
  const entries = doc["entries"];

  if (registry_id !== "program") die(`program.registry_id must be "program"`);
  if (typeof version !== "string" || version.trim() === "") die(`program.version must be non-empty string`);
  if (!Array.isArray(entries)) die(`program.entries must be an array`);

  const out: ProgramTemplateEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i];
    if (!isPlainObject(row)) die(`program.entries[${i}] not an object`);

    const activity_id = row["activity_id"];
    const template_id = row["template_id"];
    const exercise_eligibility = row["exercise_eligibility"];

    if (typeof activity_id !== "string" || activity_id.trim() === "") die(`program.entries[${i}].activity_id invalid`);
    if (typeof template_id !== "string" || template_id.trim() === "") die(`program.entries[${i}].template_id invalid`);
    if (!Array.isArray(exercise_eligibility)) die(`program.entries[${i}].exercise_eligibility must be array`);

    const exerciseEligibilityOut: string[] = [];
    for (let j = 0; j < exercise_eligibility.length; j++) {
      const ex = exercise_eligibility[j];
      if (typeof ex !== "string" || ex.trim() === "") die(`program.entries[${i}].exercise_eligibility[${j}] invalid`);
      exerciseEligibilityOut.push(ex);
    }

    const entry: ProgramTemplateEntry = {
      activity_id: activity_id.trim(),
      template_id: template_id.trim(),
      exercise_eligibility: exerciseEligibilityOut
    };
    if (row["item_prescriptions"] !== undefined) {
      entry.item_prescriptions = validateItemPrescriptions(row["item_prescriptions"], i, exerciseEligibilityOut);
    }
    if (row["microcycle"] !== undefined) {
      entry.microcycle = validateMicrocycle(row["microcycle"], i, `program.entries[${i}]`);
    }
    if (row["level_variants"] !== undefined) {
      entry.level_variants = validateLevelVariants(row["level_variants"], i);
    }
    if (row["event_variants"] !== undefined) {
      entry.event_variants = validateEventVariants(row["event_variants"], i);
    }
    if (row["role_variants"] !== undefined) {
      entry.role_variants = validateRoleVariants(row["role_variants"], i);
    }
    out.push(entry);
  }

  return { registry_id: "program", version, entries: out };
}

let _cache: ProgramTemplateRegistry | null = null;

function loadProgramRegistry(): ProgramTemplateRegistry {
  if (_cache) return _cache;

  const bundle = loadRegistryBundle();
  const program = bundle?.registries?.["program"];

  if (!program) {
    die(`registry bundle missing registries["program"]`);
  }

  _cache = validateProgramRegistry(program);
  return _cache;
}

export function selectTemplate(activity: string, level?: string, event?: string, sportRoleId?: string): Phase4Template | null {
  const act = String(activity ?? "").trim();
  if (!act) return null;

  const reg = loadProgramRegistry();
  const hit = reg.entries.find((t) => t.activity_id === act);
  if (!hit) return null;

  return templateForLevel(entryForRole(entryForEvent(hit, event), sportRoleId), level);
}

// Pure role resolution: a sport_role_id "<activity_id>__<role group>" whose
// group this activity programmes separately (rugby forwards, a football
// goalkeeper, an athletics thrower) replaces the base programme; any other
// role, or none, keeps it.
export function entryForRole(entry: ProgramTemplateEntry, sportRoleId?: string): ProgramTemplateEntry {
  const prefix = `${entry.activity_id}__`;
  const group = sportRoleId && sportRoleId.startsWith(prefix) ? sportRoleId.slice(prefix.length) : undefined;
  const variant = group && Object.prototype.hasOwnProperty.call(entry.role_variants ?? {}, group) ? entry.role_variants![group] : undefined;
  if (!variant) return entry;
  const out: ProgramTemplateEntry = {
    activity_id: entry.activity_id,
    template_id: entry.template_id,
    exercise_eligibility: variant.exercise_eligibility,
    item_prescriptions: variant.item_prescriptions
  };
  if (variant.microcycle) out.microcycle = variant.microcycle;
  if (variant.level_variants) out.level_variants = variant.level_variants;
  return out;
}

// The days an athlete trains in their week, for choosing exercises: the
// sport's week, or the single full-body session when they train one day a
// week or the sport declares no week.
export function programmeDays(template: Phase4Template, daysPerWeek?: number): Phase4MicrocycleDay[] {
  if (template.microcycle && daysPerWeek !== 1) return template.microcycle;
  return [{
    day_id: "base",
    focus: "full_body",
    exercise_eligibility: template.intent,
    item_prescriptions: template.prescriptions ?? []
  }];
}

// Pure event resolution: a declared event variant (with its own level variants)
// replaces the base programme; full_power, no event, or an event this activity
// does not declare use the base entry.
export function entryForEvent(entry: ProgramTemplateEntry, event?: string): ProgramTemplateEntry {
  const variant = event && event !== "full_power" ? entry.event_variants?.[event as Exclude<CompetitionEvent, "full_power">] : undefined;
  if (!variant) return entry;
  const out: ProgramTemplateEntry = {
    activity_id: entry.activity_id,
    template_id: entry.template_id,
    exercise_eligibility: variant.exercise_eligibility,
    item_prescriptions: variant.item_prescriptions
  };
  if (variant.microcycle) out.microcycle = variant.microcycle;
  if (variant.level_variants) out.level_variants = variant.level_variants;
  return out;
}

// Pure level resolution for one program entry: a declared beginner/pro variant
// wins; amateur, an unknown level or a missing variant use the base entry.
export function templateForLevel(entry: ProgramTemplateEntry, level?: string): Phase4Template {
  const variant = level === "beginner" || level === "pro" ? entry.level_variants?.[level] : undefined;
  if (variant) {
    const t: Phase4Template = { program_id: entry.template_id, intent: variant.exercise_eligibility, prescriptions: variant.item_prescriptions };
    if (variant.microcycle) t.microcycle = variant.microcycle;
    return t;
  }
  const t: Phase4Template = entry.item_prescriptions
    ? { program_id: entry.template_id, intent: entry.exercise_eligibility, prescriptions: entry.item_prescriptions }
    : { program_id: entry.template_id, intent: entry.exercise_eligibility };
  if (entry.microcycle) t.microcycle = entry.microcycle;
  return t;
}

// A recovery session keeps a day's easy upper-body, trunk, neck, grip and calf
// work - at most 4 exercises - and drops squats, hinges, hip thrusts, hamstring
// and knee work, loaded carries (a yoke is the heaviest thing a strongman puts
// on their back), jumps, sprints, throws, conditioning and timed workouts.
const RECOVERY_DROPS = /^(squat|single_leg_squat|hinge|single_leg_hinge|hip_extension_isolation|knee_flexion_isolation|knee_extension_isolation|carry_|jump_|sprint_|deceleration|change_of_direction|throw_slam|conditioning_|locomotion_run)/u;
// Fast or near-maximal whatever pattern they're filed under.
const RECOVERY_DROP_EXERCISES = /medicine_ball|^muscle_up$|^handstand_push_up$|^rope_climb$|^inch_dumbbell_deadlift$/u;
// At most two presses, pull-ups or rows in the week's first recovery session
// and none in the ones after it: four upper-body days in a row in fight week
// would be more pressing and pulling than the build.
const PRESS_AND_PULL = /_(push|pull)$/u;
const RECOVERY_MAX_PRESS_AND_PULL = 2;
const RECOVERY_MAX_ITEMS = 4;
export type RecoveryDayItems = { ids: readonly string[]; prescriptions: readonly (Pick<Phase4ItemPrescription, "group"> | undefined)[] };
export type RecoveryChoice = { day: number; keep: boolean[] };
// Which day a recovery session comes from and what it keeps of it: the day
// with the most it can keep, the first in "order" on a tie. again: not the
// week's first recovery session. Null when there is nothing easy in the week.
export function chooseRecovery(
  days: readonly RecoveryDayItems[],
  again: boolean,
  isFastExecution: (exerciseId: string) => boolean,
  movementPatternOf: (exerciseId: string) => string,
  order: readonly number[] = days.map((_, i) => i)
): RecoveryChoice | null {
  const choose = (maxPressAndPull: number): RecoveryChoice | null => {
    let best: RecoveryChoice | null = null;
    let most = 0;
    for (const day of order) {
      let room = RECOVERY_MAX_ITEMS;
      let pressAndPull = maxPressAndPull;
      const keep = days[day].ids.map((id, i) => {
        const group = days[day].prescriptions[i]?.group;
        const pattern = movementPatternOf(id);
        const ok = room > 0 && !isPowerOrEccentricWork(id, isFastExecution(id)) && !RECOVERY_DROPS.test(pattern) && !RECOVERY_DROP_EXERCISES.test(id) &&
          (pressAndPull > 0 || !PRESS_AND_PULL.test(pattern)) && !(group && group.group_type !== "superset");
        if (ok) room--;
        if (ok && PRESS_AND_PULL.test(pattern)) pressAndPull--;
        return ok;
      });
      const count = keep.filter(Boolean).length;
      if (count > most) { best = { day, keep }; most = count; }
    }
    return best;
  };
  return (again ? choose(0) : null) ?? choose(RECOVERY_MAX_PRESS_AND_PULL);
}

// A superset whose partner was taken out is a straight set.
export function withoutLoneSupersets(prescriptions: Phase4ItemPrescription[]): Phase4ItemPrescription[] {
  const count = new Map<string, number>();
  for (const p of prescriptions) if (p.group) count.set(p.group.group_id, (count.get(p.group.group_id) ?? 0) + 1);
  return prescriptions.map((p) => {
    if (!p.group || (count.get(p.group.group_id) ?? 0) > 1) return p;
    const { group: _group, ...rest } = p;
    return rest as Phase4ItemPrescription;
  });
}

// An upper-body day by its focus.
const UPPER_DAY = /^upper|(^|_)upper_body/u;

// Pure periodisation of a resolved template: pick this week's session for the
// slot (the single full-body session when the phase allows one session a week
// or the sport declares no microcycle), then apply the macrocycle phase,
// mesocycle week and level ceilings to its prescriptions.
export function templateForCycle(
  template: Phase4Template,
  activity: string,
  cycle: TrainingCycle,
  level?: string,
  isFastExecution: (exerciseId: string) => boolean = () => false,
  movementPatternOf: (exerciseId: string) => string = () => ""
): Phase4Template {
  const model = cycleModelFor(activity);
  if (!model) throw new Error(`PHASE4_TEMPLATE_REGISTRY: activity ${activity} has no cycle model`);
  const perWeek = sessionsPerWeek(cycle.macro_phase, cycle.days_per_week, cycle.meso_week);
  // An athlete who trains fewer days than the template has (2 days on a
  // 3-day week) works through every day of it over the block - A/B, C/A,
  // B/C - rather than losing the last day for good: a full-power
  // powerlifter on 2 days a week still deadlifts, a HYROX athlete still
  // runs. Team sports keep their first days (lower-body power and upper
  // strength), the sound 2-day split around matches; a phase that cuts the
  // sessions (in season, taper) also keeps the first days.
  const rotateAll = model !== "season" && perWeek > 1 && perWeek === cycle.days_per_week && (template.microcycle?.length ?? 0) > perWeek;
  const week = perWeek > 1 && template.microcycle ? (rotateAll ? template.microcycle : template.microcycle.slice(0, Math.min(template.microcycle.length, perWeek))) : null;
  // A session beyond the week's planned count (e.g. a third session in season)
  // takes the upper-body day rather than repeating the lower-body/jump day.
  const extra = week !== null && perWeek < cycle.days_per_week && cycle.session_slot >= perWeek;
  // An upper-body day by its focus - "upper_body_strength", "clinch_and_upper_body",
  // "upper_pull_and_press" - never a lower day that only mentions the upper
  // body ("power_and_upper" opens with the trap bar, "legs_and_upper_back").
  const upperIndex = week ? week.findIndex((d) => UPPER_DAY.test(d.focus)) : -1;
  // The rotation runs on through the block rather than restarting each week,
  // so 3 sessions over a 2-day week go A/B/A then B/A/B and both days get the
  // same work over the block. When the week divides evenly it is unchanged.
  const dayIndexFor = (slot: number) => {
    if (!week) return 0;
    const isExtra = perWeek < cycle.days_per_week && slot >= perWeek;
    return isExtra && upperIndex >= 0 ? upperIndex : ((Math.max(1, cycle.meso_week) - 1) * perWeek + slot) % week.length;
  };
  // Beyond the sessions the phase plans, a recovery session rather than
  // another lighter copy: taper and transition plan no extra session at all,
  // in season and peak allow one, and a session beyond the declared days
  // (a 4th on a 3-day plan) is always recovery. A road cyclist on 7 days
  // trains twice in race week and recovers on the other days.
  const firstRecovery = firstRecoverySlot(cycle.macro_phase, cycle.days_per_week, cycle.meso_week);
  const recovery = cycle.session_slot >= firstRecovery;
  // A recovery session comes from the day of the sport's whole week with the
  // most work it can keep, the upper-body day first. (A week with nothing easy
  // in it at all keeps its strength work at the recovery dose.)
  const recoveryDays = template.microcycle ?? [{ day_id: "base", focus: "full_body", exercise_eligibility: template.intent, item_prescriptions: template.prescriptions ?? [] }];
  const recoveryUpper = recoveryDays.findIndex((d) => UPPER_DAY.test(d.focus));
  const recovered = recovery
    ? chooseRecovery(
        recoveryDays.map((d) => ({ ids: d.exercise_eligibility, prescriptions: d.item_prescriptions ?? [] })),
        cycle.session_slot > firstRecovery, isFastExecution, movementPatternOf,
        [...(recoveryUpper >= 0 ? [recoveryUpper] : []), ...recoveryDays.map((_, i) => i).filter((i) => i !== recoveryUpper)]
      )
    : null;
  const day_index = recovered ? recovered.day : dayIndexFor(cycle.session_slot);
  // A day already trained earlier this week comes round again lighter.
  const repeatedDay = !recovery && week !== null && Array.from({ length: cycle.session_slot }, (_, s) => dayIndexFor(s)).includes(day_index);
  const day = recovered ? template.microcycle?.[day_index] ?? null : week ? week[day_index] : null;
  const dayIntent = day ? day.exercise_eligibility : template.intent;
  const declared = day ? day.item_prescriptions : template.prescriptions;
  const dayBase = declared ?? dayIntent.map((_, i) => defaultPrescription(i));
  // With no upper-body day to fall back on (a taper or transition week in a
  // fight, race or meet calendar), an extra session keeps the day's strength
  // work and drops its power and impact drills - never a second power day.
  const keep = recovery
    ? recovered?.keep ?? dayIntent.map((id) => !isPowerOrEccentricWork(id, isFastExecution(id)))
    : extra && upperIndex < 0 ? dayIntent.map((id) => !isFastExecution(id)) : dayIntent.map(() => true);
  const powerRemoved = keep.some((k) => !k) && keep.some((k) => k);
  const intent = powerRemoved ? dayIntent.filter((_, i) => keep[i]) : dayIntent;
  const kept = powerRemoved ? dayBase.filter((_, i) => keep[i]) : dayBase;
  const base = recovery ? withoutLoneSupersets(kept) : kept;
  const deload = cycle.meso_week === 4 && cycle.macro_phase !== "taper" && cycle.macro_phase !== "transition";
  return {
    program_id: template.program_id,
    intent,
    day_id: day ? day.day_id : "base",
    prescriptions: recovery
      ? periodisePrescriptions(base, cycle, level, intent.map((id) => isPowerOrEccentricWork(id, isFastExecution(id))), activity, intent, false).map(recoveryDose)
      : periodisePrescriptions(base, cycle, level, intent.map((id) => isPowerOrEccentricWork(id, isFastExecution(id))), activity, intent, repeatedDay),
    training_cycle: {
      ...cycle,
      cycle_model: model,
      sessions_per_week: perWeek,
      day_index,
      day_focus: day ? day.focus : "full_body",
      ...(extra ? { extra_session: true } : {}),
      ...(powerRemoved && !recovery ? { power_work_removed: true } : {}),
      ...(recovery ? { recovery_session: true } : {}),
      ...(repeatedDay ? { lighter_repeat: true } : {}),
      deload
    }
  };
}
