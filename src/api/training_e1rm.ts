// DEV NOTE: Product-side training e1RM (pure: no clock, no database). Turns
// what an athlete actually lifted - prescribed-set logs and extra sets - into
// an estimated one-rep max per exercise per training day, so a coach can see
// the trend from training rather than only from maxes they typed in.

type JsonRecord = Record<string, unknown>;

export type LoggedSet = Readonly<{
  exercise_id: string;
  reps: number;
  load_value: number;
  load_unit: "kg" | "lb";
  date: string; // YYYY-MM-DD (the day the set was logged, UTC)
  // A bodyweight lift (pull-up, dip...): its max is bodyweight + added, when
  // the athlete's bodyweight is known.
  bodyweight_lift?: boolean;
  bodyweight_kg?: number | null;
}>;

const LB_PER_KG = 2.2046226218;
// Estimates past 10 reps are too unreliable to trend a max from.
export const E1RM_MAX_REPS = 10;

// An estimated max only means something for strength lifts: squat, hinge,
// single-leg and pushing/pulling patterns. Jumps, sprints, throws, carries,
// conditioning, isolation and ballistic work (a loaded extra set of jumps or
// kettlebell swings) never produce an e1RM.
export const E1RM_STRENGTH_PATTERNS: ReadonlySet<string> = new Set([
  "squat", "hinge", "single_leg_squat", "single_leg_hinge",
  "horizontal_push", "incline_push", "decline_push", "vertical_push", "angled_push",
  "horizontal_pull", "vertical_pull"
]);
const E1RM_EXCLUDED_EXERCISES: ReadonlySet<string> = new Set(["kettlebell_swing", "tire_flip"]);

export function isE1rmExercise(exerciseId: string, patternOf: (exerciseId: string) => string | undefined): boolean {
  if (E1RM_EXCLUDED_EXERCISES.has(exerciseId)) return false;
  const pattern = patternOf(exerciseId);
  return pattern !== undefined && E1RM_STRENGTH_PATTERNS.has(pattern);
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const toKg = (value: number, unit: "kg" | "lb") => unit === "lb" ? value / LB_PER_KG : value;
const fromKg = (kg: number, unit: "kg" | "lb") => unit === "lb" ? kg * LB_PER_KG : kg;

// Epley: load x (1 + reps / 30); a single is its own max.
export function epleyE1rm(load: number, reps: number): number {
  return reps === 1 ? load : load * (1 + reps / 30);
}

// The e1RM of one set in kg, or null when the set cannot estimate a max
// (a failed set, more than 10 reps, or no load). A bodyweight lift moves
// bodyweight + what was added, so with a known bodyweight even an unweighted
// pull-up has a max; without it, only the added weight is known.
export function setE1rmKg(set: LoggedSet): number | null {
  if (!Number.isInteger(set.reps) || set.reps < 1 || set.reps > E1RM_MAX_REPS) return null;
  const added = toKg(set.load_value, set.load_unit);
  const loadKg = set.bodyweight_lift && set.bodyweight_kg && set.bodyweight_kg > 0 ? set.bodyweight_kg + (Number.isFinite(added) ? added : 0) : added;
  if (!(loadKg > 0)) return null;
  return epleyE1rm(loadKg, set.reps);
}

// A set whose estimated max is far above the rest of what the athlete lifted
// is a typo (200 kg typed for 100), not strength, and must never raise a max
// or a next weight. Compared with the other sets of the same lift that day -
// or, with none, the day before - with room for a real top single before
// lighter back-off work (a single at 100% then 5s at 67% is 1.28x).
export const IMPLAUSIBLE_SET_RATIO = 1.4;
const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
export function plausibleSets<T>(sets: readonly T[], strengthOf: (set: T) => number | null, previous: number | null = null): T[] {
  const strengths = sets.map(strengthOf);
  return sets.filter((_, i) => {
    const own = strengths[i];
    if (own === null || !(own > 0)) return true;
    const others = strengths.filter((other, j) => j !== i && other !== null && other > 0) as number[];
    const reference = others.length ? median(others) : previous;
    return reference === null || !(reference > 0) || own <= reference * IMPLAUSIBLE_SET_RATIO;
  });
}

// Per exercise: the best estimate over windowDays, against the best of the
// windowDays before. A planned lighter week isn't a weaker athlete, so one
// day's lighter sets never bring the estimate down on their own.
// latest_e1rm / latest_date stay the last day's own best set.
export function computeTrainingE1rmTrends(
  sets: readonly LoggedSet[],
  displayUnit: "kg" | "lb",
  windowDays: number,
  patternOf: (exerciseId: string) => string | undefined
): JsonRecord[] {
  const estimates = new Map<string, Map<string, number[]>>();
  for (const logged of sets) {
    // A repeat of an exercise in a session ("back_squat__r2") is that exercise.
    const set = { ...logged, exercise_id: logged.exercise_id.replace(/__r[0-9]+$/, "") };
    if (!isE1rmExercise(set.exercise_id, patternOf)) continue;
    const est = setE1rmKg(set);
    if (est === null) continue;
    const days = estimates.get(set.exercise_id) ?? new Map<string, number[]>();
    days.set(set.date, [...(days.get(set.date) ?? []), est]);
    estimates.set(set.exercise_id, days);
  }
  // Each day's best plausible set, oldest first (a typo'd set is left out).
  const byExercise = new Map<string, Map<string, number>>();
  for (const [exerciseId, days] of estimates) {
    const best = new Map<string, number>();
    let previous: number | null = null;
    for (const date of [...days.keys()].sort()) {
      const kept = plausibleSets(days.get(date) as number[], (est) => est, previous);
      if (!kept.length) continue;
      previous = Math.max(...kept);
      best.set(date, previous);
    }
    if (best.size) byExercise.set(exerciseId, best);
  }

  const trends: JsonRecord[] = [];
  for (const exerciseId of [...byExercise.keys()].sort()) {
    const days = [...(byExercise.get(exerciseId) as Map<string, number>).entries()]
      .sort(([a], [b]) => a.localeCompare(b));
    const [latestDate, latest] = days[days.length - 1];
    const dayMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
    const windowMs = windowDays * 86_400_000;
    const bestOf = (from: number, to: number) => days
      .filter(([date]) => dayMs(date) > from && dayMs(date) <= to)
      .reduce<[string, number] | null>((best, day) => (best === null || day[1] >= best[1] ? day : best), null);
    const cutoffMs = dayMs(latestDate) - windowMs;
    const best = bestOf(cutoffMs, dayMs(latestDate)) ?? [latestDate, latest] as [string, number];
    // The month before, or the nearest training before that.
    const prior = bestOf(cutoffMs - windowMs, cutoffMs) ?? [...days].reverse().find(([date]) => dayMs(date) <= cutoffMs) ?? null;
    const value = (kg: number) => round1(fromKg(kg, displayUnit));
    const current = value(best[1]);
    const priorValue = prior ? value(prior[1]) : null;
    trends.push(Object.freeze({
      exercise_id: exerciseId,
      unit: displayUnit,
      method: "epley",
      includes_bodyweight: sets.some((logged) => logged.exercise_id.replace(/__r[0-9]+$/, "") === exerciseId && logged.bodyweight_lift === true && Boolean(logged.bodyweight_kg)),
      current_e1rm: current,
      current_date: best[0],
      latest_e1rm: value(latest),
      latest_date: latestDate,
      has_prior_value: prior !== null,
      prior_e1rm: priorValue,
      prior_date: prior ? prior[0] : null,
      delta: priorValue !== null ? round1(current - priorValue) : null,
      delta_percentage: priorValue ? round1((100 * (current - priorValue)) / priorValue) : null,
      series: Object.freeze(days.map(([date]) => Object.freeze({ date, e1rm: value((bestOf(dayMs(date) - windowMs, dayMs(date)) as [string, number])[1]) })))
    }));
  }
  return trends;
}
