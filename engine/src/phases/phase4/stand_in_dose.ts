// DEV NOTE: Engine-side implementation surface. Keep this code deterministic, closed-world, and
// free of product/UI/coach-note influence. Engine truth must come from explicit inputs,
// canonical registries, and validated contracts only.
//
// The dose of an exercise that stands in for one it can't share a dose with.
// A swap normally keeps the planned sets, reps and effort. That is wrong for
// a leg curl in place of a Nordic curl (a few hard lowerings: 2 sets of 3
// band curls train nothing) and for hip adduction in place of a Copenhagen
// plank (a timed hold). Those keep the planned sets and rest with ordinary
// reps at a moderate effort. The session screen has the same rule for swaps
// made mid-session (public/app-src/screens/athlete/standInDose.ts); a test
// holds the two together.

export type StandInDose = { reps: number; rpe: number };

const LEG_CURL: StandInDose = { reps: 12, rpe: 7 };
const ADDUCTION: StandInDose = { reps: 10, rpe: 7 };
const LEG_CURLS = ["band_leg_curl", "lying_leg_curl", "seated_leg_curl", "stability_ball_leg_curl", "standing_leg_curl", "suspension_leg_curl"];
const ADDUCTIONS = ["cable_hip_adduction", "machine_hip_adduction", "side_lying_hip_adduction"];

const BY_PLANNED: Readonly<Record<string, { standIns: readonly string[]; dose: StandInDose }>> = {
  nordic_curl: { standIns: LEG_CURLS, dose: LEG_CURL },
  glute_ham_raise: { standIns: LEG_CURLS, dose: LEG_CURL },
  copenhagen_plank: { standIns: ADDUCTIONS, dose: ADDUCTION }
};

const baseId = (id: string) => id.replace(/__r[0-9]+$/u, "");

// null: the planned dose carries over as it is.
export function standInDose(plannedId: string, standInId: string): StandInDose | null {
  const rule = BY_PLANNED[baseId(plannedId)];
  return rule && rule.standIns.includes(baseId(standInId)) ? { ...rule.dose } : null;
}

// The planned exercise's prescription as the stand-in does it. An effort
// already planned below the stand-in's (an easy week) is kept. Anything with
// its own reps per round (a timed group) keeps them.
export function withStandInDose<T extends object>(planned: T, plannedId: string, standInId: string): T {
  const dose = standInDose(plannedId, standInId);
  const p = planned as T & { intensity?: { type?: unknown; value?: unknown }; group_type?: unknown };
  if (!dose || (typeof p.group_type === "string" && !["", "straight", "superset"].includes(p.group_type))) return planned;
  const { duration_seconds: _s, duration_range: _sr, rep_range: _rr, set_targets: _t, ...rest } = planned as Record<string, unknown>;
  const plannedRpe = p.intensity?.type === "rpe" && typeof p.intensity.value === "number" ? p.intensity.value : dose.rpe;
  return {
    ...rest,
    reps: dose.reps,
    intensity: { type: "rpe", value: Math.min(plannedRpe, dose.rpe) },
    ...(typeof rest.prescription_mode === "string" ? { prescription_mode: "reps" } : {})
  } as unknown as T;
}
