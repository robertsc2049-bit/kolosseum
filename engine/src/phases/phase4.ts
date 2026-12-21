
// DEV NOTE: Engine-side implementation surface. Keep this code deterministic, closed-world, and
// free of product/UI/coach-note influence. Engine truth must come from explicit inputs,
// canonical registries, and validated contracts only.

import { loadRegistryBundle } from "../registries/loadRegistryBundle.js";
import { withStandInDose } from "./phase4/stand_in_dose.js";
import { applySelectionsToDay, canDoWith, listProgrammeSlots, recommendedExercisesForSlot, type ExerciseSelections, type SlotConstraints, type SlotContext, type SlotListing } from "./phase4/exercise_slots.js";
import path from "node:path";
import { loadExerciseEntriesFromPath } from "../registries/loadExerciseEntries.js";
import type { ExerciseSignature } from "../substitution/types.js";
import type { Phase3Output } from "./phase3.js";
import {
  assembleBeta11Phase4Program,
  hasBeta11Phase4Enumeration
} from "./beta11Phase4Enumeration.js";

import {
  assembleSupportedProgram,
  selectTemplate,
  templateForCycle,
  programmeDays,
  type Phase4Options,
  type Phase4Result,
  type RegistryLoad,

  // re-exported public types
  type PlannedItem,
  type PlannedItemIntensity,
  type PlannedItemRole,
  type Phase4Program,
  type Beta11ActivityId,
  type Phase4StructuralCandidate,
  type Phase4EnumerationOutput,
  type Beta11Phase4EnumerationResult
} from "./phase4_builders.js";

export type { Beta11ActivityId, Phase4StructuralCandidate, Phase4EnumerationOutput, Beta11Phase4EnumerationResult, PlannedItemRole, PlannedItemIntensity, PlannedItem, Phase4Program, Phase4Result, Phase4Options };

function repoRoot(): string {
  return process.cwd();
}

function loadEntriesFromDisk(): RegistryLoad {
  const regPath = path.join(repoRoot(), "registries", "exercise", "exercise.registry.json");
  const entries = loadExerciseEntriesFromPath(regPath);
  return { entries, registry_path: regPath };
}

function loadRegistry(opts: Phase4Options): RegistryLoad {
  return opts.entries
    ? { entries: opts.entries as Record<string, ExerciseSignature>, registry_path: "INJECTED_ENTRIES" }
    : loadEntriesFromDisk();
}

export function phase4AssembleProgram(
  phase3: Phase3Output,
  opts?: Phase4Options
): Phase4Result;
export function phase4AssembleProgram(
  canonicalInput: any,
  phase3: Phase3Output,
  opts?: Phase4Options
): Phase4Result;
export function phase4AssembleProgram(
  canonicalInputOrPhase3: any,
  phase3OrOpts: Phase3Output | Phase4Options = {},
  maybeOpts: Phase4Options = {}
): Phase4Result {
  const directPhase3 =
    canonicalInputOrPhase3 &&
    typeof canonicalInputOrPhase3 === "object" &&
    canonicalInputOrPhase3.constraints_resolved === true
      ? canonicalInputOrPhase3 as Phase3Output
      : null;

  const legacyPhase3 =
    phase3OrOpts &&
    typeof phase3OrOpts === "object" &&
    "constraints" in phase3OrOpts
      ? phase3OrOpts as Phase3Output
      : null;

  const betaPhase3 =
    directPhase3 && hasBeta11Phase4Enumeration(directPhase3)
      ? directPhase3
      : null;

  // BETA-11 runs before canonical input, registry, or template access.
  if (betaPhase3) {
    return assembleBeta11Phase4Program(betaPhase3);
  }

  const canonicalInput = canonicalInputOrPhase3;
  const phase3 = legacyPhase3;
  const opts = legacyPhase3
    ? maybeOpts
    : phase3OrOpts as Phase4Options;

  if (!phase3) {
    return {
      ok: false,
      failure_token: "phase4_binding_mismatch"
    };
  }

  const activity = String(canonicalInput?.activity_id ?? "");

  // Registry source for the unchanged legacy path.
  const registry = loadRegistry(opts);
  const level = typeof canonicalInput?.experience_level === "string" ? canonicalInput.experience_level : undefined;
  const event = typeof canonicalInput?.competition_event === "string" ? canonicalInput.competition_event : undefined;
  const role = typeof canonicalInput?.sport_role_id === "string" ? canonicalInput.sport_role_id : undefined;
  const selected = selectTemplate(activity, level, event, role);
  const cycle = canonicalInput?.training_cycle;
  const fastExecution = (exerciseId: string) => (registry.entries[exerciseId] as { fast_execution?: unknown } | undefined)?.fast_execution === true;
  const movementPattern = (exerciseId: string) => String((registry.entries[exerciseId] as { movement_pattern_id?: unknown } | undefined)?.movement_pattern_id ?? "");
  const cycled = selected && cycle ? templateForCycle(selected, activity, cycle, level, fastExecution, movementPattern) : selected;

  // A caller that declares exercise choices gets the athlete's own exercises
  // in every open slot - and a refusal, never a default, for an empty one.
  let template = cycled;
  let registryForSession = registry;
  const selections = canonicalInput?.exercise_selections;
  if (cycled && selections && typeof selections === "object") {
    const applied = applySelectionsToDay(cycled.day_id ?? "base", cycled.intent, cycled.prescriptions, selections,
      slotContext(activity, level, registry.entries, phase3?.constraints));
    // A recovery session can come from a day the athlete never had to choose
    // for (someone on 1 day a week only chooses that day's): it keeps the
    // programme's own easy exercises.
    const unchosenRecovery = !applied.ok && applied.failure_token === "exercise_selection_required" && cycled.training_cycle?.recovery_session === true;
    if (!applied.ok && !unchosenRecovery) return { ok: false, failure_token: applied.failure_token, details: applied.details };
    if (applied.ok) {
      // A stand-in that can't share the programme exercise's dose (a leg curl
      // for a Nordic curl) gets its own.
      const prescriptions = cycled.prescriptions?.map((p, i) => withStandInDose(p, cycled.intent[i], applied.intent[i]));
      template = { ...cycled, intent: applied.intent, ...(prescriptions ? { prescriptions } : {}) };
      // The athlete's own exercises and numbered repeats join the session's pool.
      registryForSession = { ...registry, entries: { ...registry.entries, ...(applied.exercises as Record<string, ExerciseSignature>) } };
    }
  }

  if (!template) {
    return {
      ok: false,
      failure_token: "phase4_unsupported_activity"
    };
  }

  return assembleSupportedProgram({
    canonicalInput,
    phase3,
    template,
    registry: registryForSession
  });
}

// The slot context: the exercise registry, the sport's training applicability,
// the athlete's level and their declared constraints.
function slotContext(activity: string, level: string | undefined, exercises: Record<string, unknown>, constraints: unknown): SlotContext {
  const bundle = loadRegistryBundle() as { registries?: Record<string, { entries?: Record<string, unknown> }> };
  const applicability = (bundle?.registries?.["exercise_activity_applicability"]?.entries ?? {}) as SlotContext["applicability"];
  return { activity, level, exercises: exercises as SlotContext["exercises"], applicability, constraints: (constraints ?? {}) as SlotConstraints };
}

// Every day of an athlete's programme with its fixed exercises and open slots
// (and the exercises recommended for each), so they can choose before
// training; with their saved choices, whether each is a recommended one.
export function describeProgrammeSlots(input: {
  activity_id: string;
  experience_level?: string;
  competition_event?: string;
  sport_role_id?: string;
  days_per_week?: number;
  constraints?: SlotConstraints;
  selections?: ExerciseSelections;
  // The athlete's current place in their plan: each day's doses are shown as
  // this week's - periodised exactly as the session will serve them.
  training_cycle?: TrainingCycle;
}): SlotListing[] | null {
  const template = selectTemplate(input.activity_id, input.experience_level, input.competition_event, input.sport_role_id);
  if (!template) return null;
  const registry = loadEntriesFromDisk();
  const fastExecution = (exerciseId: string) => (registry.entries[exerciseId] as { fast_execution?: unknown } | undefined)?.fast_execution === true;
  const days = programmeDays(template, input.days_per_week).map((day) => (input.training_cycle && day.item_prescriptions
    ? {
        ...day,
        item_prescriptions: periodisePrescriptions(day.item_prescriptions, input.training_cycle, input.experience_level,
          day.exercise_eligibility.map((id) => isPowerOrEccentricWork(id, fastExecution(id))), input.activity_id, day.exercise_eligibility)
      }
    : day));
  return listProgrammeSlots(days, slotContext(input.activity_id, input.experience_level, registry.entries, input.constraints), input.selections);
}

// Exercises that could stand in for another: what the engine recommends for
// the same purpose (movement pattern and kind of work, suited to the sport and
// level) under the athlete's constraints - joints to protect, equipment they
// have - leaving out the exercise itself. Empty when nothing fits.
export function alternativesFor(input: {
  activity_id: string;
  experience_level?: string;
  exercise_id: string;
  constraints: SlotConstraints;
}): string[] {
  const registry = loadEntriesFromDisk();
  if (!registry.entries[input.exercise_id]) return [];
  const ctx = slotContext(input.activity_id, input.experience_level, registry.entries, input.constraints);
  return recommendedExercisesForSlot(input.exercise_id, ctx).filter((id) => id !== input.exercise_id);
}

// Pain carry-forward: the alternatives that don't load a sore joint.
export function painFreeAlternatives(input: {
  activity_id: string;
  experience_level?: string;
  exercise_id: string;
  avoid_joint_stress_tags: string[];
}): string[] {
  return alternativesFor({ ...input, constraints: { avoid_joint_stress_tags: input.avoid_joint_stress_tags } });
}

// Whether the athlete can do an exercise with the equipment they have.
export function canDoWithEquipment(exerciseId: string, available: readonly string[]): boolean {
  return canDoWith(loadEntriesFromDisk().entries[exerciseId] as SlotContext["exercises"][string] | undefined, available);
}

export default phase4AssembleProgram;

// Periodisation vocabulary for callers that declare an athlete's training cycle.
export { ALL_MACRO_PHASES, MACRO_PHASES_BY_MODEL, MAX_SESSIONS_BEYOND_PLAN, applyLevelCeiling, cycleModelFor, firstRecoverySlot, isPowerOrEccentricWork, lightenRepeat, periodisePrescriptions, recoveryDose, sessionsPerWeek } from "./phase4/periodisation.js";
export { chooseRecovery, withoutLoneSupersets } from "./phase4/templates.js";
export type { RecoveryChoice } from "./phase4/templates.js";
export type { Phase4ItemGroup, Phase4ItemPrescription } from "./phase4/types.js";
export type { CycleModel, TrainingCycle, TrainingCycleOutput } from "./phase4/periodisation.js";
import { isPowerOrEccentricWork, periodisePrescriptions, type TrainingCycle } from "./phase4/periodisation.js";
export { CUSTOM_EXERCISE_PREFIX, baseExerciseId, isCustomExerciseId, recommendedExercisesForSlot, repeatOf, slotFitIssue, slotIdsForDay } from "./phase4/exercise_slots.js";
export type { ExerciseSelections, SlotListing } from "./phase4/exercise_slots.js";
export { standInDose, withStandInDose } from "./phase4/stand_in_dose.js";
