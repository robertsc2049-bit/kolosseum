// DEV NOTE: Engine-side implementation surface. Keep this code deterministic, closed-world, and
// free of product/UI/coach-note influence. Engine truth must come from explicit inputs,
// canonical registries, and validated contracts only.

// Periodisation: where an athlete is in their year (macrocycle phase), in their
// 4-week block (mesocycle week) and in their week (microcycle session slot).
// The engine never reads a clock - the caller declares the position explicitly
// and the engine turns it into a session deterministically.

import type { Phase4ItemPrescription, PlannedItemIntensity } from "./types.js";

// How each sport's year is organised.
// - season: a fixture season (team sports, tennis) - build in the off-season,
//   sharpen in pre-season, maintain in-season, recover in transition.
// - meet: strength sports peaking for a meet (general strength cycles
//   accumulation/intensification with no meet).
// - event: a dated race, competition or fight (endurance, hybrid, combat).
export type CycleModel = "season" | "meet" | "event";

export const MACRO_PHASES_BY_MODEL: Readonly<Record<CycleModel, readonly string[]>> = Object.freeze({
  season: Object.freeze(["off_season", "pre_season", "in_season", "transition"]),
  meet: Object.freeze(["accumulation", "intensification", "peak", "transition"]),
  event: Object.freeze(["base", "build", "specific", "taper", "transition"])
});

export const ALL_MACRO_PHASES: readonly string[] = Object.freeze(
  [...new Set(Object.values(MACRO_PHASES_BY_MODEL).flat())]
);

const MODEL_BY_ACTIVITY: Readonly<Record<string, CycleModel>> = Object.freeze({
  powerlifting: "meet",
  olympic_weightlifting: "meet",
  strongman: "meet",
  street_lifting: "meet",
  grip_sport: "meet",
  general_strength: "meet",
  hyrox: "event",
  crossfit: "event",
  athletics: "event",
  swimming: "event",
  cycling: "event",
  rowing: "event",
  kayaking: "event",
  triathlon: "event",
  boxing: "event",
  muay_thai: "event",
  mma: "event",
  wrestling: "event",
  judo: "event",
  brazilian_jiu_jitsu: "event",
  rugby_union: "season",
  rugby_league: "season",
  rugby_sevens: "season",
  american_football: "season",
  ice_hockey: "season",
  football_soccer: "season",
  basketball: "season",
  netball: "season",
  volleyball: "season",
  field_hockey: "season",
  cricket: "season",
  tennis: "season"
});

export function cycleModelFor(activity: string): CycleModel | undefined {
  return MODEL_BY_ACTIVITY[activity];
}

export type TrainingCycle = {
  macro_phase: string;
  meso_week: number;
  days_per_week: number;
  session_slot: number;
};

// Structural and activity checks for a declared cycle. Returns a reason or null.
export function trainingCycleProblem(activity: string, cycle: TrainingCycle): string | null {
  const model = cycleModelFor(activity);
  if (!model) return `activity ${activity} has no cycle model`;
  if (!MACRO_PHASES_BY_MODEL[model].includes(cycle.macro_phase)) {
    return `macro_phase ${cycle.macro_phase} is not a ${model} phase (${MACRO_PHASES_BY_MODEL[model].join(", ")})`;
  }
  // A slot past the declared days is a session beyond the plan (a 4th
  // session on a 3-day week): it is served as a recovery session.
  if (cycle.session_slot >= cycle.days_per_week + MAX_SESSIONS_BEYOND_PLAN) return `session_slot must be below days_per_week + ${MAX_SESSIONS_BEYOND_PLAN}`;
  return null;
}

export const MAX_SESSIONS_BEYOND_PLAN = 6;

// Strength sessions a week the phase supports, whatever the athlete has free:
// in-season and taper keep strength to maintenance, transition is recovery,
// and a peak keeps the competition lifts sharp without extra fatigue. The
// last week before a meet (a peak's week 4) is two light sessions.
export function sessionsPerWeek(macroPhase: string, daysPerWeek: number, mesoWeek?: number): number {
  if (isMeetWeek(macroPhase, mesoWeek)) return Math.min(daysPerWeek, 2);
  if (macroPhase === "in_season" || macroPhase === "taper" || macroPhase === "transition") return Math.min(daysPerWeek, 2);
  if (macroPhase === "peak") return Math.min(daysPerWeek, 3);
  return daysPerWeek;
}

// A peak's 4th week is the week of the meet itself.
export function isMeetWeek(macroPhase: string, mesoWeek: number | undefined): boolean {
  return macroPhase === "peak" && mesoWeek === 4;
}

// The first session of the week that is a recovery session rather than
// training: after the sessions the phase plans (in season and peak allow one
// lighter extra on top; taper, transition and meet week none), and always
// past the athlete's own training days.
export function firstRecoverySlot(macroPhase: string, daysPerWeek: number, mesoWeek?: number): number {
  const perWeek = sessionsPerWeek(macroPhase, daysPerWeek, mesoWeek);
  if (perWeek >= daysPerWeek) return daysPerWeek;
  return perWeek + (macroPhase === "taper" || macroPhase === "transition" || isMeetWeek(macroPhase, mesoWeek) ? 0 : 1);
}

const PRIMARY_COUNT = 4;
// A timed group (AMRAP, EMOM, for time, a complex, a circuit) is the workout
// itself and is never altered. A superset is just two exercises done
// back-to-back (a contrast pair: heavy lift then jump) - it periodises like
// any other sets, so its heavy lift still deloads and tapers.
const isTimedGroup = (p: Phase4ItemPrescription) => Boolean(p.group) && p.group!.group_type !== "superset";
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const round1 = (x: number) => Math.round(x * 10) / 10;

// Pulls and partials are written as a % of the lift they build and go above
// its max (a snatch pull at 105-110% of the snatch, as
// shared/strength-reference/parentLifts.mjs loads them); every other % stays
// at or below 95% when a phase or week shifts it.
export const OVER_MAX_LIFTS: ReadonlySet<string> = new Set(["snatch_pull", "clean_pull", "snatch_grip_deadlift", "rack_pull", "block_pull", "partial_deadlift"]);
export const OVER_MAX_PERCENT = 120;
const percentCeiling = (exerciseId: string | undefined) => (exerciseId && OVER_MAX_LIFTS.has(exerciseId) ? OVER_MAX_PERCENT : 95);

function shiftIntensity(intensity: PlannedItemIntensity, percent: number, rpe: number, top = 95): PlannedItemIntensity {
  if (intensity.type === "percent_1rm") return { type: "percent_1rm", value: round1(clamp(intensity.value + percent, 40, top)) };
  if (intensity.type === "rpe") return { type: "rpe", value: clamp(intensity.value + rpe, 5, 10) };
  return { ...intensity } as PlannedItemIntensity;
}

// Distance- and time-dosed items keep one rep per length or hold.
const repsLocked = (p: Phase4ItemPrescription) => p.distance_m !== undefined || p.duration_seconds !== undefined;

// Macrocycle phase: turns the authored (build/pre-season/intensification)
// session into that phase's version. Timed groups are never altered - their
// structure is the workout (supersets periodise as normal sets).
// Power work (jumps, sprints, throws, Olympic lifts, conditioning) and
// eccentric overload (Nordics) keep their authored sets and reps in general
// preparation: power is low-volume, full-recovery quality work, and doubling
// eccentric volume invites exactly the injury it is there to prevent.
// A beginner's volume isn't raised either: their programme's sets and reps
// are already a novice dose, and they progress by adding weight, not sets.
// Barbell squats and pulls that load the spine heaviest, and the Romanian
// deadlift (the hamstring hinge that sits beside sprints and Nordics):
// their general-prep volume is capped whether they are written as a % or an
// RPE - a pro rugby player's off-season RDL is 4x8 at RPE 8, not 5x8.
const HEAVY_BARBELL_LIFTS: ReadonlySet<string> = new Set([
  "back_squat", "front_squat", "zercher_squat", "pin_squat", "paused_back_squat", "box_squat", "safety_bar_squat",
  "deadlift", "sumo_deadlift", "deficit_deadlift", "trap_bar_deadlift", "axle_deadlift", "rack_pull", "romanian_deadlift"
]);
const isHeavyBarbellLift = (exerciseId: string | undefined) =>
  exerciseId !== undefined && HEAVY_BARBELL_LIFTS.has(exerciseId.replace(/__r[0-9]+$/u, ""));

function applyPhase(p: Phase4ItemPrescription, i: number, phase: string, powerWork: boolean, beginner: boolean, top: number, exerciseId?: string): Phase4ItemPrescription {
  if (isTimedGroup(p)) return p;
  const q: Phase4ItemPrescription = { ...p, intensity: { ...p.intensity } as PlannedItemIntensity };
  const primary = i < PRIMARY_COUNT;
  switch (phase) {
    // General preparation: more sets and reps at slightly lower loads.
    case "off_season":
    case "accumulation":
    case "base":
      // A % load whose reps go up by 2 comes down 10%, not 5% (two more reps
      // is about 5-7.5% on a rep max; the rest keeps it a volume block), and
      // keeps its sets to a total of 25 reps or fewer -
      // 5x3 at 85% becomes 5x5 at 75%, not 6x5 at 80% (30 reps at 80%+).
      // A heavy barbell squat or pull set by effort does the same in RPE
      // terms: the reps go up 2 but not the sets, a notch easier, and no more
      // than 32 reps - a strongman's deficit deadlift 5x6 at RPE 8 becomes
      // 4x8 at RPE 7, not 6x8 at RPE 8 (48 reps of the hardest pull).
      if (!powerWork && !beginner) {
        const repsUp = !repsLocked(q) && q.reps >= 2 && q.reps <= 6;
        const reps = repsUp ? q.reps + 2 : q.reps;
        const sets = Math.min(primary ? 6 : 4, q.sets + 1);
        const percent = q.intensity.type === "percent_1rm";
        const heavyByEffort = q.intensity.type === "rpe" && isHeavyBarbellLift(exerciseId);
        if (heavyByEffort) {
          q.sets = Math.min(repsUp ? q.sets : sets, Math.max(3, Math.floor(32 / reps)));
          q.reps = reps;
          q.intensity = shiftIntensity(q.intensity, 0, repsUp ? -1 : 0, top);
          return q;
        }
        q.sets = percent && repsUp ? Math.min(sets, Math.max(2, Math.floor(25 / reps))) : sets;
        q.reps = reps;
        q.intensity = shiftIntensity(q.intensity, percent && repsUp ? -10 : -5, 0, top);
        return q;
      }
      q.intensity = shiftIntensity(q.intensity, -5, 0, top);
      return q;
    // Competition-specific: heavier, fewer reps on the primaries, less accessory work.
    case "peak":
    case "specific":
      if (primary) {
        if (!repsLocked(q) && q.reps >= 2 && q.reps <= 6) q.reps -= 1;
        q.intensity = shiftIntensity(q.intensity, 5, 1, top);
      }
      else q.sets = Math.max(2, q.sets - 1);
      return q;
    // Maintain strength around fixtures: intensity held, volume down.
    case "in_season":
      q.sets = Math.max(2, q.sets - 1);
      return q;
    // Taper: roughly half the volume, intensity held, so the athlete arrives fresh.
    case "taper":
      q.sets = Math.max(2, Math.ceil(q.sets / 2));
      return q;
    // Transition: active recovery - two easy sets by effort, no % 1RM.
    case "transition":
      q.sets = 2;
      q.intensity = q.intensity.type === "percent_1rm" || q.intensity.type === "rpe" ? { type: "rpe", value: 6 } : q.intensity;
      return q;
    default:
      return q;
  }
}

// Mesocycle week: 3 loading weeks (introduce, build, overreach) then a deload.
// Not applied in taper or transition, which already set their own load.
function applyMesoWeek(p: Phase4ItemPrescription, week: number, top: number): Phase4ItemPrescription {
  if (isTimedGroup(p)) return p;
  const q: Phase4ItemPrescription = { ...p, intensity: { ...p.intensity } as PlannedItemIntensity };
  if (week === 1) q.intensity = shiftIntensity(q.intensity, -5, -1, top);
  else if (week === 3) q.intensity = shiftIntensity(q.intensity, 2.5, 1, top);
  else if (week === 4) {
    q.sets = Math.max(1, Math.round(q.sets * 0.6));
    q.intensity = shiftIntensity(q.intensity, -10, -2, top);
  }
  return q;
}

// Strength sports on a meet calendar (not beginners, whose ceiling is
// already RPE 7, and not timed groups):
// - accumulation builds volume, so nothing in it goes past RPE 8 - six sets
//   at RPE 9 on grippers, pulls or events every week is how tendons go;
// - intensification keeps RPE 9 for the day's first lift only, everything
//   else RPE 8, and general strength's main lifts come down to 6 reps;
// - the peak rehearses the competition: each competition lift among the
//   day's main lifts becomes heavy singles - 3, or 5 for the Olympic lifts,
//   which are practised more often - a notch heavier than the phase's top
//   work: about 92.5% in its second week, 95% in its third. In powerlifting,
//   whose lifts each have their own day, and grip sport, whose every
//   implement is an event, only the day's first lift - unless the day holds
//   every lift of the meet (a one-day full-power or push-pull week), when
//   each is a single, as on the platform. The other main lifts
//   lose a set, the next two come down to 5 reps at most, and everything that
//   isn't a single stays at RPE 8 or below, so the athlete arrives fresh for
//   the attempts. General strength has no meet: its peak is heavier sets of
//   5, its first lift still up to RPE 9, never singles.
const COMPETITION_LIFTS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  powerlifting: new Set(["back_squat", "bench_press", "paused_bench_press", "deadlift", "sumo_deadlift"]),
  olympic_weightlifting: new Set(["snatch", "clean", "clean_and_jerk", "clean_jerk", "split_jerk", "jerk"]),
  strongman: new Set(["deadlift", "strongman_log_press", "axle_bar_press", "axle_deadlift"]),
  street_lifting: new Set(["pull_up", "dip", "back_squat", "muscle_up"])
});
const POWERLIFTING_LIFT: Readonly<Record<string, string>> = Object.freeze({
  back_squat: "squat", bench_press: "bench", paused_bench_press: "bench", deadlift: "deadlift", sumo_deadlift: "deadlift"
});
// A powerlifting day whose main lifts include the bench and the deadlift:
// a one-day week's whole meet (squat, bench and deadlift, or push-pull's
// bench and deadlift). A squat day's paused bench at second is not a meet.
export function isWholeMeetDay(exerciseIds: readonly string[]): boolean {
  const lifts = new Set(exerciseIds.slice(0, PRIMARY_COUNT).map((id) => POWERLIFTING_LIFT[id.replace(/__r[0-9]+$/u, "")]));
  return lifts.has("bench") && lifts.has("deadlift");
}
function isCompetitionLift(activity: string, exerciseId: string | undefined, i: number, wholeMeet = false): boolean {
  if (activity === "grip_sport") return i === 0;
  if (activity === "powerlifting" && i > 0 && !wholeMeet) return false;
  const id = String(exerciseId ?? "").replace(/__r[0-9]+$/u, "");
  return i < PRIMARY_COUNT && COMPETITION_LIFTS[activity]?.has(id) === true;
}

// Heavy barbell pulls other than the competition deadlift: in a peak block
// they are kept to two easy triples, so they keep the groove without eating
// into recovery for the heavy singles - a pro strongman's deficit deadlift is
// 2x3 at RPE 7 in peak week, not 4x5 at RPE 8 three days after a 92.5% pull.
const HEAVY_PULLS: ReadonlySet<string> = new Set(["deadlift", "sumo_deadlift", "deficit_deadlift", "trap_bar_deadlift", "axle_deadlift", "rack_pull"]);
const isSupplementaryHeavyPull = (activity: string, exerciseId: string | undefined, i: number, wholeMeet: boolean) =>
  activity !== "grip_sport" && i > 0 && !isCompetitionLift(activity, exerciseId, i, wholeMeet) &&
  HEAVY_PULLS.has(String(exerciseId ?? "").replace(/__r[0-9]+$/u, ""));

// The week of the meet: the work is done, so the athlete only keeps the
// groove and arrives fresh. The competition lifts are two light singles (three
// for the Olympic lifts), 10% under the peak's and never over 80%; a beginner
// does easy triples. Everything else is two easy sets. A pro powerlifter two
// days out squats 2x1 at 80%, not 3x1 at 95%.
function applyMeetWeek(p: Phase4ItemPrescription, i: number, activity: string, level: string | undefined, powerWork: boolean, exerciseId: string | undefined, wholeMeet: boolean): Phase4ItemPrescription {
  if (isTimedGroup(p)) return p;
  const q: Phase4ItemPrescription = { ...p, intensity: { ...p.intensity } as PlannedItemIntensity };
  const contested = isCompetitionLift(activity, exerciseId, i, wholeMeet);
  q.sets = Math.min(q.sets, contested && powerWork ? 3 : 2);
  if (!repsLocked(q)) {
    if (contested && level !== "beginner") q.reps = 1;
    else if (i < PRIMARY_COUNT) q.reps = Math.min(q.reps, level === "beginner" ? 3 : 5);
  }
  if (q.intensity.type === "rpe") q.intensity = { type: "rpe", value: Math.min(q.intensity.value, contested && level !== "beginner" ? 7 : 6) };
  else if (q.intensity.type === "percent_1rm") {
    const most = exerciseId && OVER_MAX_LIFTS.has(exerciseId) ? 90 : contested ? 80 : 70;
    q.intensity = { type: "percent_1rm", value: round1(clamp(q.intensity.value - 10, 40, most)) };
  }
  return q;
}

function applyMeetRules(p: Phase4ItemPrescription, i: number, phase: string, activity: string | undefined, level: string | undefined, powerWork: boolean, exerciseId: string | undefined, wholeMeet = false): Phase4ItemPrescription {
  if (!activity || cycleModelFor(activity) !== "meet" || level === "beginner" || isTimedGroup(p)) return p;
  const q: Phase4ItemPrescription = { ...p, intensity: { ...p.intensity } as PlannedItemIntensity };
  const capRpe = (max: number) => {
    if (q.intensity.type === "rpe" && q.intensity.value > max) q.intensity = { type: "rpe", value: max };
  };
  const primary = i < PRIMARY_COUNT;
  if (phase === "accumulation") capRpe(8);
  else if (phase === "intensification") {
    if (activity === "general_strength" && i < 3 && !repsLocked(q) && q.reps > 6 && q.reps <= 10) q.reps = 6;
    if (i > 0) capRpe(8);
  }
  else if (phase === "peak") {
    if (isCompetitionLift(activity, exerciseId, i, wholeMeet) && !repsLocked(q)) {
      q.reps = 1;
      q.sets = Math.min(q.sets, powerWork ? 5 : 3);
      q.intensity = shiftIntensity(q.intensity, 2.5, 0);
      return q;
    }
    if (isSupplementaryHeavyPull(activity, exerciseId, i, wholeMeet) && !repsLocked(q)) {
      q.sets = Math.min(q.sets, 2);
      q.reps = Math.min(q.reps, 3);
      if (q.intensity.type === "rpe") q.intensity = { type: "rpe", value: Math.min(q.intensity.value, 7) };
      else q.intensity = shiftIntensity(q.intensity, -5, 0);
      return q;
    }
    if (primary) {
      q.sets = Math.max(2, q.sets - 1);
      if (i < 3 && !repsLocked(q) && q.reps > 5 && q.reps <= 10) q.reps = 5;
    }
    if (!(activity === "general_strength" && i === 0)) capRpe(8);
  }
  // Straight sets of 5 or more at RPE 9 stay short: fatigue builds set to
  // set, so RPE 9 on set 1 of 5x6 is a grind to failure by set 4. A pro's
  // overreach-week squat is 4x5 at RPE 9, not 5x6 (30 reps near failure).
  // Doubles and triples at RPE 9 build little fatigue and are left alone.
  if ((phase === "intensification" || phase === "peak") && q.intensity.type === "rpe" && q.intensity.value >= 9 && q.reps >= 5 && !repsLocked(q)) {
    q.sets = Math.min(q.sets, 4);
    q.reps = Math.min(q.reps, 5);
  }
  return q;
}

// CrossFit's conditioning pieces (AMRAPs and workouts for time) change with
// the cycle the way a CrossFit coach changes them - the template is the
// build-phase workout:
// - base: longer and aerobic - an AMRAP runs a quarter longer, a single-pass
//   workout for time becomes two rounds (with twice the cap);
// - specific: shorter and harder - an AMRAP runs two-thirds as long and the
//   loaded movements go up a notch of effort;
// - taper: a primer - half the AMRAP, half the work for time;
// - a deload week (week 4): two-thirds of the AMRAP or of the work.
// Caps stay whole minutes. Other sports' timed groups are never altered.
const capMinutes = (seconds: number) => Math.max(60, Math.round(seconds / 60) * 60);
function applyConditioning(p: Phase4ItemPrescription, cycle: TrainingCycle): Phase4ItemPrescription {
  const g = { ...p.group! };
  const q: Phase4ItemPrescription = { ...p, group: g, intensity: { ...p.intensity } as PlannedItemIntensity };
  const amrap = g.group_type === "amrap";
  const forTime = g.group_type === "for_time";
  const scaleCap = (f: number) => { if (g.time_cap_seconds !== undefined) g.time_cap_seconds = capMinutes(g.time_cap_seconds * f); };
  const scaleWork = (f: number) => {
    if (q.distance_m !== undefined) q.distance_m = Math.max(100, Math.round((q.distance_m * f) / 50) * 50);
    else if (q.duration_seconds !== undefined) q.duration_seconds = Math.max(10, Math.round(q.duration_seconds * f));
    else q.reps = Math.max(1, Math.round(q.reps * f));
  };
  if (cycle.macro_phase === "base") {
    if (amrap) scaleCap(1.25);
    if (forTime && g.total_rounds === undefined) { g.total_rounds = 2; scaleCap(2); }
  } else if (cycle.macro_phase === "specific") {
    if (amrap) scaleCap(2 / 3);
    q.intensity = shiftIntensity(q.intensity, 0, 1);
  } else if (cycle.macro_phase === "taper") {
    if (amrap) scaleCap(0.5);
    if (forTime) { scaleWork(0.5); scaleCap(0.5); }
  }
  if (cycle.meso_week === 4 && cycle.macro_phase !== "taper" && cycle.macro_phase !== "transition") {
    if (amrap) scaleCap(2 / 3);
    if (forTime) { scaleWork(2 / 3); scaleCap(2 / 3); }
  }
  return q;
}

// Level ceilings survive every phase and week: beginners stay at or below
// RPE 7 and never get % 1RM work (no tested max); nobody exceeds RPE 9.
export function applyLevelCeiling(p: Phase4ItemPrescription, level: string | undefined): Phase4ItemPrescription {
  const q: Phase4ItemPrescription = { ...p, intensity: { ...p.intensity } as PlannedItemIntensity };
  if (q.intensity.type === "rpe") q.intensity = { type: "rpe", value: Math.min(level === "beginner" ? 7 : 9, q.intensity.value) };
  if (level === "beginner" && q.intensity.type === "percent_1rm") q.intensity = { type: "rpe", value: 6 };
  return q;
}

// Specific phase (the block before a race, fight or HYROX event): the gym
// work keeps the athlete strong without leaving them sore for race-pace
// sessions or sparring, so no set-based work goes above RPE 8. Timed groups
// keep their own effort - their structure is the workout.
function capSpecificEffort(p: Phase4ItemPrescription): Phase4ItemPrescription {
  if (isTimedGroup(p) || p.intensity.type !== "rpe" || p.intensity.value <= 8) return p;
  return { ...p, intensity: { type: "rpe", value: 8 } };
}

// Exercises whose volume never grows in general preparation: registry
// fast-execution work (jumps, sprints, throws, Olympic lifts, conditioning)
// plus eccentric overload.
const ECCENTRIC_OVERLOAD: ReadonlySet<string> = new Set(["nordic_curl", "glute_ham_raise"]);
// Stone loads: every rep is a maximal pick, lap and extend - sets of 5 at
// RPE 8-9 in a volume block is how biceps tear.
const NO_VOLUME_GROWTH: ReadonlySet<string> = new Set(["atlas_stone_load"]);
export function isPowerOrEccentricWork(exerciseId: string, fastExecution: boolean): boolean {
  return fastExecution || ECCENTRIC_OVERLOAD.has(exerciseId) || NO_VOLUME_GROWTH.has(exerciseId);
}

// A recovery session's dose: two easy sets, never above RPE 6 or 65%.
export function recoveryDose(p: Phase4ItemPrescription): Phase4ItemPrescription {
  const q: Phase4ItemPrescription = { ...p, sets: Math.min(2, p.sets), intensity: { ...p.intensity } as PlannedItemIntensity };
  if (q.intensity.type === "rpe") q.intensity = { type: "rpe", value: Math.min(q.intensity.value, 6) };
  else if (q.intensity.type === "percent_1rm") q.intensity = { type: "percent_1rm", value: Math.min(q.intensity.value, 65) };
  return q;
}

// A day the athlete has already trained this week, served again (a fourth
// session on a three-day week, or an extra session in a peak or taper week)
// is a lighter day, never a second set of top sets: loads come down 10%, to
// 75% at most, effort comes down a notch, to RPE 7 at most, singles become
// doubles and each lift loses a set. A pro powerlifter's second squat day in
// peak week is 2x2 at 75%, not 3x1 at 95% again. Power work loses a set (periodisePrescriptions).
export function lightenRepeat(p: Phase4ItemPrescription, exerciseId: string | undefined): Phase4ItemPrescription {
  if (isTimedGroup(p) || (p.intensity.type !== "percent_1rm" && p.intensity.type !== "rpe")) return p;
  const q: Phase4ItemPrescription = { ...p, intensity: { ...p.intensity } as PlannedItemIntensity };
  if (q.intensity.type === "percent_1rm") {
    const top = exerciseId && OVER_MAX_LIFTS.has(exerciseId) ? OVER_MAX_PERCENT : 75;
    q.intensity = { type: "percent_1rm", value: round1(clamp(q.intensity.value - 10, 40, top)) };
    if (q.reps === 1 && !repsLocked(q)) q.reps = 2;
  } else if (q.intensity.type === "rpe") {
    q.intensity = { type: "rpe", value: clamp(Math.min(q.intensity.value - 1, 7), 5, 10) };
  }
  q.sets = Math.max(2, q.sets - 1);
  return q;
}

export function periodisePrescriptions(
  prescriptions: Phase4ItemPrescription[],
  cycle: TrainingCycle,
  level: string | undefined,
  powerWork: readonly boolean[] = [],
  activity?: string,
  exerciseIds: readonly string[] = [],
  repeatedDay = false
): Phase4ItemPrescription[] {
  const meso = cycle.macro_phase !== "taper" && cycle.macro_phase !== "transition";
  const wholeMeet = activity === "powerlifting" && isWholeMeetDay(exerciseIds);
  return levelSupersetSets(prescriptions.map((p, i) => {
    if (activity === "crossfit" && isTimedGroup(p)) return applyLevelCeiling(applyConditioning(p, cycle), level);
    const top = percentCeiling(exerciseIds[i]);
    let q = applyPhase(p, i, cycle.macro_phase, powerWork[i] === true, level === "beginner", top, exerciseIds[i]);
    if (activity && isMeetWeek(cycle.macro_phase, cycle.meso_week)) return applyLevelCeiling(applyMeetWeek(q, i, activity, level, powerWork[i] === true, exerciseIds[i], wholeMeet), level);
    if (meso) q = applyMesoWeek(q, cycle.meso_week, top);
    q = applyMeetRules(q, i, cycle.macro_phase, activity, level, powerWork[i] === true, exerciseIds[i], wholeMeet);
    if (cycle.macro_phase === "specific") q = capSpecificEffort(q);
    q = applyLevelCeiling(q, level);
    if (!repeatedDay || level === "beginner") return q;
    // Jumps, sprints and throws stay fast on the repeat but lose a set: fewer
    // landings the second time round.
    return powerWork[i] === true ? (isTimedGroup(q) ? q : { ...q, sets: Math.min(q.sets, Math.max(2, q.sets - 1)) }) : lightenRepeat(q, exerciseIds[i]);
  }));
}

// A superset (a contrast pair: heavy lift then jump) is done as pairs, so
// every exercise in it has the same number of sets - the fewest any of them
// has. Power work keeps its sets while the lift gains one in general prep,
// and some pairs are written with fewer jump sets; the lift comes down to
// match rather than the jumps going up (no extra landings).
function levelSupersetSets(items: Phase4ItemPrescription[]): Phase4ItemPrescription[] {
  const fewest = new Map<string, number>();
  for (const p of items) {
    if (p.group?.group_type !== "superset") continue;
    fewest.set(p.group.group_id, Math.min(fewest.get(p.group.group_id) ?? Infinity, p.sets));
  }
  return items.map((p) => {
    const sets = p.group?.group_type === "superset" ? fewest.get(p.group.group_id) : undefined;
    return sets !== undefined && sets !== p.sets ? { ...p, sets } : p;
  });
}

// The session output's record of where this session sits in the plan.
export type TrainingCycleOutput = TrainingCycle & {
  cycle_model: CycleModel;
  sessions_per_week: number;
  day_index: number;
  day_focus: string;
  // A session beyond the week's planned count (it takes the upper-body day).
  extra_session?: true;
  // The extra session had its power and impact drills taken out.
  power_work_removed?: true;
  // The day was already trained this week, so it is served lighter.
  lighter_repeat?: true;
  // A short recovery session: beyond the phase's planned sessions in a taper,
  // transition, in-season or peak week, or beyond the declared days.
  recovery_session?: true;
  deload: boolean;
};
