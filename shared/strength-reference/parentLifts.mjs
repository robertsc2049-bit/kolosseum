// DEV NOTE: Pure, shared by the server and the app. Which max a % of 1RM is
// a % of, when the athlete has no max for the exercise itself, and how far
// over 100% a coach may write it.
//
// Coaches load a competition-lift variation from the competition lift (paused
// bench at 70% means 70% of their bench), Olympic lift variations from the
// snatch or the clean (a power clean at 80% of their clean), and a clean from
// the clean and jerk when there's no clean max. Front squats and other lifts
// with their own strength curve have no parent: a % needs their own max.

export const PARENT_LIFT = Object.freeze({
  // Powerlifting variations
  paused_bench_press: "bench_press", spoto_press: "bench_press", close_grip_bench_press: "bench_press", pin_press: "bench_press", tempo_bench_press: "bench_press",
  paused_back_squat: "back_squat", pin_squat: "back_squat", box_squat: "back_squat", tempo_back_squat: "back_squat", high_bar_back_squat: "back_squat", low_bar_back_squat: "back_squat",
  deficit_deadlift: "deadlift", block_pull: "deadlift", paused_deadlift: "deadlift", rack_pull: "deadlift", tempo_deadlift: "deadlift", partial_deadlift: "deadlift",
  paused_overhead_press: "overhead_press",
  // Olympic weightlifting variations
  power_snatch: "snatch", hang_snatch: "snatch", hang_power_snatch: "snatch", snatch_balance: "snatch", overhead_squat: "snatch", snatch_pull: "snatch", snatch_grip_deadlift: "snatch",
  power_clean: "clean", hang_clean: "clean", hang_power_clean: "clean", clean_pull: "clean", clean_high_pull: "clean",
  clean: "clean_and_jerk", push_jerk: "clean_and_jerk", split_jerk: "clean_and_jerk"
});

// Pulls and partials are written above the lift's max (a snatch pull at 110%
// of the snatch, a rack pull at 115% of the deadlift); every other lift tops
// out at 100%.
export const OVER_MAX_LIFTS = Object.freeze(new Set(["snatch_pull", "clean_pull", "snatch_grip_deadlift", "rack_pull", "block_pull", "partial_deadlift"]));
export const OVER_MAX_PERCENT = 120;

const baseId = (exerciseId) => String(exerciseId ?? "").trim().replace(/__r[0-9]+$/u, "");

// The maxes to load a % from, in order: the exercise's own, then each parent
// in turn (power clean, clean, clean and jerk). A pull or partial is written
// as a % of the lift it builds, so that comes first and its own max last.
export function liftAndParents(exerciseId) {
  const own = String(exerciseId ?? "").trim();
  const parents = [];
  let next = PARENT_LIFT[baseId(own)];
  while (next && next !== own && !parents.includes(next) && parents.length < 3) {
    parents.push(next);
    next = PARENT_LIFT[next];
  }
  return OVER_MAX_LIFTS.has(baseId(own)) ? [...parents, own] : [own, ...parents];
}

export function maxPercentFor(exerciseId) {
  return OVER_MAX_LIFTS.has(baseId(exerciseId)) ? OVER_MAX_PERCENT : 100;
}
