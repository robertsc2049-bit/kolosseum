// DEV NOTE: How a self-directed athlete's weights are set - pure rules, no
// database (see athlete_maxes_service.ts for where they're applied).

import { OVER_MAX_PERCENT, maxPercentFor } from "../../shared/strength-reference/parentLifts.mjs";
import { epleyE1rm, plausibleSets } from "./training_e1rm.js";

export type LoadingMethod = "progression" | "percent_1rm" | "rpe";
export const LOADING_METHODS: ReadonlySet<string> = new Set(["progression", "percent_1rm", "rpe"]);

export function defaultLoadingMethod(level: string | undefined): LoadingMethod {
  return level === "beginner" ? "progression" : "percent_1rm";
}

// How much a lift goes up after a session where every rep was made: lower
// body (squat, hinge, single-leg, carries) 2.5 kg / 5 lb, everything else
// 1.25 kg / 2.5 lb.
export function progressionIncrement(movementPattern: string, unit: "kg" | "lb"): number {
  const lower = /^(squat|hinge|single_leg_|carry_)/u.test(movementPattern);
  return unit === "lb" ? (lower ? 5 : 2.5) : (lower ? 2.5 : 1.25);
}

// %1RM against effort, from the standard RPE chart (RTS): one step down the
// chart is half an RPE, and one more rep is a whole RPE - a single at RPE 10 is 100%, a single
// at RPE 8 or a double at RPE 9 92.2%, 5 reps at RPE 8 81.1%. Past the chart
// (high reps at low effort) the last few steps carry on.
const RPE_CHART = [
  100, 97.8, 95.5, 93.9, 92.2, 90.7, 89.2, 87.8, 86.3, 85.0, 83.7, 82.4, 81.1, 79.9, 78.6,
  77.4, 76.2, 75.1, 73.9, 72.3, 70.7, 69.4, 68.0, 66.7, 65.3, 64.0, 62.6, 61.3, 59.9, 58.6
];
const LAST = RPE_CHART.length - 1;
const TAIL_STEP = (RPE_CHART[LAST - 5] - RPE_CHART[LAST]) / 5;

function chartPercent(step: number): number {
  if (step <= 0) return 100;
  if (step >= LAST) return RPE_CHART[LAST] - TAIL_STEP * (step - LAST);
  const lo = Math.floor(step);
  return RPE_CHART[lo] + (RPE_CHART[lo + 1] - RPE_CHART[lo]) * (step - lo);
}

function chartStep(percent: number): number {
  if (percent >= 100) return 0;
  for (let i = 0; i < LAST; i++) {
    if (percent >= RPE_CHART[i + 1]) return i + (RPE_CHART[i] - percent) / (RPE_CHART[i] - RPE_CHART[i + 1]);
  }
  return LAST + (RPE_CHART[LAST] - percent) / TAIL_STEP;
}

// An effort target for a % of 1RM prescription: from the chart, to the half
// RPE, no harder than RPE 9. Light work - a deload or the easy end of a wave -
// stays visible as RPE 5 (about 5 reps in the tank) rather than vanishing
// into the same number as moderate work.
// A pull or partial is written as a % of the lift it builds and goes past
// that lift's max (a snatch pull at 105% of the snatch): its effort is read
// against roughly its own max (120% of the lift) and never asks for more
// than RPE 8 - a pull is speed and position work, not a grinder.
export function rpeForPercentage(percent: number, reps: number, exerciseId?: string): number {
  const overMax = exerciseId !== undefined && maxPercentFor(exerciseId) > 100;
  const basis = overMax ? (percent * 100) / OVER_MAX_PERCENT : percent;
  const rpe = 10 - (chartStep(basis) - 2 * (reps - 1)) / 2;
  return Math.min(overMax ? 8 : 9, Math.max(5, Math.round(rpe * 2) / 2));
}

// The %1RM for an effort target: the inverse of rpeForPercentage, kept
// between 50% and 90%.
export function percentForRpe(rpe: number, reps: number): number {
  const percent = chartPercent(2 * (reps - 1) + 2 * (10 - rpe));
  return Math.min(90, Math.max(50, Math.round(percent * 2) / 2));
}

// The effort target for an athlete with no max for a lift: the one the
// programme wrote, if it wrote one. Converting it to a % and back drifts at
// high reps (15 reps at RPE 6 would come back as RPE 8.5).
export function effortWithoutMax(intensity: { type?: unknown; value?: unknown }, percent: number, reps: number, exerciseId?: string): number {
  return intensity.type === "rpe" ? Number(intensity.value) : rpeForPercentage(percent, reps, exerciseId);
}

// The max a % is taken from: the athlete's entered max, raised when what they
// have logged since shows they're stronger (a rep-out set at the end of a wave
// does exactly this). Never lowered by one bad session - a missed day is for
// autoregulation, not a smaller max.
export type MaxReading = { value: number; unit: "kg" | "lb"; date: string };
// Raised by at most MAX_RAISE at a time without the athlete saying so: a real
// 10% jump in a block is rare, and a mistyped set must never put tomorrow's
// weights above what they can lift. A bigger estimate is still shown on
// Training details for them to use.
export const MAX_RAISE = 1.1;
export function effectiveMax(entered: MaxReading, estimate: MaxReading | null | undefined): MaxReading & { raised: boolean } {
  if (!estimate || !(estimate.value > 0) || !estimate.date || estimate.date < entered.date) return { ...entered, raised: false };
  const inUnit = estimate.unit === entered.unit ? estimate.value : entered.unit === "kg" ? estimate.value / 2.20462 : estimate.value * 2.20462;
  const raised = Math.min(inUnit, entered.value * MAX_RAISE);
  return raised > entered.value ? { value: Math.round(raised * 10) / 10, unit: entered.unit, date: estimate.date, raised: true } : { ...entered, raised: false };
}

// target: the reps that session asked for.
export type LiftSession = { target?: number; sets: { reps: number; load: number; unit: "kg" | "lb" }[] };
export type ProgressionPrescription =
  | { basis: "first_time" }
  | { basis: "progress" | "repeat" | "deload" | "easy" | "more_reps"; value: number; unit: "kg" | "lb"; previous: number; increment: number };

const toUnit = (value: number, from: "kg" | "lb", to: "kg" | "lb") => (from === to ? value : to === "kg" ? value / 2.20462 : value * 2.20462);
const roundTo = (value: number, step: number) => Math.round(value / step) * step;
const downToStep = (value: number, step: number) => Math.max(step, Math.floor(value / step + 1e-9) * step);

const setStrength = (set: LiftSession["sets"][number]): number | null => (set.load > 0 && set.reps >= 1 ? epleyE1rm(toUnit(set.load, set.unit, "kg"), set.reps) : null);
const sessionStrength = (session: LiftSession | undefined): number | null => {
  const strengths = plausibleSets(session?.sets ?? [], setStrength).map(setStrength).filter((value): value is number => value !== null);
  return strengths.length ? Math.max(...strengths) : null;
};

// Sessions whose every loaded set was a typo say nothing about the lift: the
// one before them stands in.
function withoutTypoSessions(history: LiftSession[]): LiftSession[] {
  return history.filter((session, i) => {
    const loaded = session.sets.filter((set) => set.load > 0);
    return loaded.length === 0 || plausibleSets(loaded, setStrength, sessionStrength(history[i + 1])).length > 0;
  });
}

function sessionOutcome(session: LiftSession, target: number, unit: "kg" | "lb", previous: LiftSession | undefined = undefined): { top: number; madeEveryRep: boolean; forTarget: number } | null {
  // A mistyped set (200 kg for 100) is left out: the next weight builds from
  // what was really lifted.
  const loaded = plausibleSets(session.sets.filter((set) => set.load > 0), setStrength, sessionStrength(previous));
  if (loaded.length === 0) return null;
  const top = Math.max(...loaded.map((set) => toUnit(set.load, set.unit, unit)));
  const atTop = loaded.filter((set) => Math.abs(toUnit(set.load, set.unit, unit) - top) < 0.01);
  // Judged by the reps it asked for, not by today's: singles made in a peak
  // are not sets of 5 missed.
  const asked = session.target ?? target;
  const madeEveryRep = atTop.every((set) => set.reps >= asked);
  // Set by set (no one target), each set asked for its own reps: a ramp to a
  // single of 120 kg is not 120 kg for 5s. Every set is converted to today's
  // reps from the reps it was lifted for, and the heaviest of those counts.
  if (session.target === undefined) {
    const forTarget = Math.max(...loaded.map((set) => forMoreReps(toUnit(set.load, set.unit, unit), set.reps, target)));
    return { top, madeEveryRep, forTarget: Math.min(top, forTarget) };
  }
  return { top, madeEveryRep, forTarget: forMoreReps(top, madeEveryRep ? Math.min(...atTop.map((set) => set.reps)) : asked, target) };
}

// More reps is a lighter weight: from 2 reps in reserve last time, to a little
// easier than that for sets across at the start of a block - the bigger the
// jump in reps, the easier (up to 4 in reserve). 180 kg for a single is about
// 145 kg for 5. Fewer reps never raises a weight - that is left to progression.
function forMoreReps(load: number, from: number, to: number): number {
  if (!(from > 0) || to <= from) return load;
  const half = (reps: number) => 2 * (reps - 1) + 4;
  return load * Math.max(0.4, chartPercent(half(to) + Math.min(4, to - from)) / chartPercent(half(from)));
}

// How an easier session changes a weight that builds from what was lifted
// last: "reduce" takes 10% off (a deload week, the transition, a recovery
// session, a lighter repeat, the day after a match); "hold" keeps the weight
// with fewer sets (a taper, a lighter week the athlete asked for, the day
// before a match). Neither ever adds weight.
export type Ease = "reduce" | "hold" | null;
export function sessionEase(session: { macro_phase?: unknown; meso_week?: unknown; recovery?: boolean; lighterRepeat?: boolean; lighterWeek?: boolean }): Ease {
  if (session.recovery || session.lighterRepeat || session.macro_phase === "transition") return "reduce";
  if (session.macro_phase === "taper") return "hold";
  if (session.meso_week === 4) return "reduce";
  return session.lighterWeek ? "hold" : null;
}

// 10% off, down to the plate step - but not under an empty bar for someone
// lifting one.
function easyLoad(top: number, step: number, unit: "kg" | "lb"): number {
  const bar = unit === "lb" ? 45 : 20;
  return Math.max(top >= bar ? bar : Math.min(step, top), Math.floor((top * 0.9) / step + 1e-9) * step);
}

// Where to start on an exercise the programme set by effort (a row at RPE 8)
// for an athlete on % of their max: the heaviest weight they used on it last
// time, or - before they've logged it - the weight their max gives at that
// effort. The effort target stays the prescription, so the weight moves with
// them; a fixed % of an old max would hold it still for the whole programme.
// On an easy day it starts about 10% lighter than last time.
export type StartingLoad = { value: number; unit: "kg" | "lb"; basis: "last_session" | "max" | "easy" | "more_reps" };
export function startingLoadForEffort(logged: LiftSession[], fromMax: { value: number; unit: "kg" | "lb" } | null, unit: "kg" | "lb", ease: Ease = null, reps = 0): StartingLoad | null {
  const history = withoutTypoSessions(logged);
  const last = history.length ? sessionOutcome(history[0], reps, unit, history[1]) : null;
  const step = unit === "lb" ? 5 : 2.5;
  if (last && ease === "reduce") return { value: easyLoad(last.forTarget, step, unit), unit, basis: "easy" };
  if (last && last.forTarget < last.top) return { value: downToStep(last.forTarget, step), unit, basis: "more_reps" };
  if (last) return { value: roundTo(last.top, step), unit, basis: "last_session" };
  return fromMax ? { value: fromMax.value, unit: fromMax.unit, basis: "max" } : null;
}

// The next weight for a lift from its last two sessions (newest first):
// every rep made at the top weight - add the increment; short of the reps -
// the same weight; short at the same weight twice running - 10% off,
// rounded down to the plate step. More reps than last time (a new block) is
// the weight that matches them, before anything is added. An easier session
// never adds weight.
export function progressionPrescription(logged: LiftSession[], targetReps: number, increment: number, unit: "kg" | "lb", ease: Ease = null): ProgressionPrescription {
  const history = withoutTypoSessions(logged);
  const last = history[0] ? sessionOutcome(history[0], targetReps, unit, history[1]) : null;
  if (!last) return { basis: "first_time" };
  const step = increment;
  const moreReps = last.forTarget < last.top;
  if (ease) return { basis: "easy", value: ease === "reduce" ? easyLoad(last.forTarget, step, unit) : moreReps ? downToStep(last.forTarget, step) : roundTo(last.top, step / 2), unit, previous: roundTo(last.top, step / 2), increment };
  if (moreReps) return { basis: "more_reps", value: downToStep(last.forTarget, step), unit, previous: roundTo(last.top, step / 2), increment };
  if (last.madeEveryRep) return { basis: "progress", value: roundTo(last.top + increment, step / 2), unit, previous: roundTo(last.top, step / 2), increment };
  const before = history[1] ? sessionOutcome(history[1], targetReps, unit, history[2]) : null;
  if (before && !before.madeEveryRep && Math.abs(before.top - last.top) < 0.01) {
    return { basis: "deload", value: Math.floor((last.top * 0.9) / step + 1e-9) * step, unit, previous: roundTo(last.top, step / 2), increment };
  }
  return { basis: "repeat", value: roundTo(last.top, step / 2), unit, previous: roundTo(last.top, step / 2), increment };
}
