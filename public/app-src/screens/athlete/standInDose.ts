// DEV NOTE: the engine's stand-in dose rule for a swap made on the session
// screen (engine/src/phases/phase4/stand_in_dose.ts has the reasons). The app
// can't import the engine; test/stand_in_dose.test.mjs holds the two together.
type JsonRecord = Record<string, unknown>;

const LEG_CURLS = ["band_leg_curl", "lying_leg_curl", "seated_leg_curl", "stability_ball_leg_curl", "standing_leg_curl", "suspension_leg_curl"];
const ADDUCTIONS = ["cable_hip_adduction", "machine_hip_adduction", "side_lying_hip_adduction"];
const BY_PLANNED: Record<string, { standIns: string[]; reps: number; rpe: number }> = {
  nordic_curl: { standIns: LEG_CURLS, reps: 12, rpe: 7 },
  glute_ham_raise: { standIns: LEG_CURLS, reps: 12, rpe: 7 },
  copenhagen_plank: { standIns: ADDUCTIONS, reps: 10, rpe: 7 }
};
const baseId = (id: string) => id.replace(/__r[0-9]+$/u, "");

export function standInDose(plannedId: string, standInId: string): { reps: number; rpe: number } | null {
  const rule = BY_PLANNED[baseId(plannedId)];
  return rule && rule.standIns.includes(baseId(standInId)) ? { reps: rule.reps, rpe: rule.rpe } : null;
}

export function withStandInDose(planned: JsonRecord, plannedId: string, standInId: string): JsonRecord {
  const dose = standInDose(plannedId, standInId);
  if (!dose || (typeof planned.group_type === "string" && !["", "straight", "superset"].includes(planned.group_type))) return planned;
  const { duration_seconds: _s, duration_range: _sr, rep_range: _rr, set_targets: _t, ...rest } = planned;
  const intensity = planned.intensity as JsonRecord | undefined;
  const plannedRpe = intensity?.type === "rpe" && typeof intensity.value === "number" ? intensity.value : dose.rpe;
  return {
    ...rest,
    reps: dose.reps,
    intensity: { type: "rpe", value: Math.min(plannedRpe, dose.rpe) },
    ...(typeof rest.prescription_mode === "string" ? { prescription_mode: "reps" } : {})
  };
}
