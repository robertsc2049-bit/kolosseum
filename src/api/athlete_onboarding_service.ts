// DEV NOTE: FULL-UI-03C staged athlete onboarding persistence.
// Records are explicit user declarations. No ability, safety, readiness,
// suitability, risk or recommendation is inferred here.

import { getAthleteEquipment } from "./athlete_equipment_service.js";
import { CUSTOM_EXERCISE_PREFIX, cycleModelFor, describeProgrammeSlots, isCustomExerciseId, repeatOf, type SlotListing, type TrainingCycle } from "@kolosseum/engine/phases/phase4.js";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db/pool.js";
import {
  createBeta16AcknowledgementRecord,
  createBeta16Phase1DeclarationRecord
} from "./beta16_app_path_service.js";
import { V1_ACTIVITY_IDS } from "../../shared/v1-boundary/v1ActivityRegistry.mjs";
import {
  type AccessibilityPreferences,
  parseAccessibilityPreferences
} from "./accessibility_preferences_service.js";
import { exerciseMuscleFields } from "./exercise_muscles.js";
import { listRelationshipsForAthlete } from "./relationship_invitation_service.js";

type Json = Record<string, unknown>;
type QueryClient = Pick<PoolClient, "query">;

export const ATHLETE_ONBOARDING_STAGES = Object.freeze([
  "activity", "experience_level", "training_plan", "execution_scope", "product_acknowledgement", "jurisdiction",
  "accessibility", "instruction_density", "review"
] as const);
export type AthleteOnboardingStage = (typeof ATHLETE_ONBOARDING_STAGES)[number];
export const ATHLETE_ACTIVITY_IDS = V1_ACTIVITY_IDS;
export const ATHLETE_EXECUTION_SCOPES = Object.freeze([
  "individual", "coach_managed"
] as const);
// "other" is kept only for athletes who declared it before the beta was for
// the UK alone: their stored declaration still reads, but nobody new can
// choose it (assertUkJurisdiction).
export const ATHLETE_JURISDICTIONS = Object.freeze([
  "england_wales", "scotland", "northern_ireland", "other"
] as const);
export const ATHLETE_INSTRUCTION_DENSITIES = Object.freeze([
  "minimal", "standard", "detailed"
] as const);
// Same ids/labels as public/app-src/components/ActivityCategoryFilter.tsx's
// CATEGORIES - a deliberately unrelated, non-persisted sport-picker filter -
// kept matching purely for consistent language across the app. Training
// focus is a genuinely persisted, zero-or-more preference with no
// connection to activity_id/compile at all.
export const ATHLETE_TRAINING_FOCUS_OPTIONS = Object.freeze([
  "strength", "body_composition", "conditioning", "strength_and_conditioning",
  "power", "plyometric"
] as const);
// Every activity gets a position field. Sports whose positions or event
// groups train differently get a real list (rugby, American football,
// football and field hockey, ice hockey, cricket, athletics, netball,
// basketball, volleyball, swimming, cycling, rowing, kayaking, triathlon); the others
// get a single generic "Athlete" option, which the listed sports keep too
// ("not specified"). Position is driven entirely by the athlete's own
// declared activity_id, independent of any team/org.
export const ATHLETE_POSITIONS_BY_ACTIVITY: Readonly<Record<string, readonly string[]>> = Object.freeze({
  rugby_union: Object.freeze([
    "loosehead_prop", "tighthead_prop", "hooker", "lock", "flanker", "number8",
    "scrum_half", "fly_half", "centre", "wing", "fullback"
  ]),
  powerlifting: Object.freeze(["athlete"]),
  general_strength: Object.freeze(["athlete"]),
  strongman: Object.freeze(["athlete"]),
  // HYROX: the division decides the race weights (hyrox_race_standards.ts).
  hyrox: Object.freeze([
    "athlete", "women_open", "men_open", "women_pro", "men_pro"
  ]),
  crossfit: Object.freeze(["athlete"]),
  football_soccer: Object.freeze([
    "athlete", "goalkeeper", "defender", "midfielder", "forward"
  ]),
  netball: Object.freeze([
    "athlete", "goal_shooter", "goal_attack", "wing_attack", "centre", "wing_defence", "goal_defence", "goal_keeper"
  ]),
  basketball: Object.freeze([
    "athlete", "guard", "forward", "centre"
  ]),
  rugby_sevens: Object.freeze(["athlete"]),
  field_hockey: Object.freeze([
    "athlete", "goalkeeper", "defender", "midfielder", "forward"
  ]),
  ice_hockey: Object.freeze([
    "athlete", "goaltender", "defence", "forward"
  ]),
  volleyball: Object.freeze([
    "athlete", "outside_hitter", "opposite", "middle_blocker", "setter", "libero"
  ]),
  cricket: Object.freeze([
    "athlete", "fast_bowler", "spin_bowler", "batter", "wicketkeeper", "all_rounder"
  ]),
  american_football: Object.freeze([
    "athlete", "offensive_lineman", "defensive_lineman", "tight_end", "linebacker", "quarterback", "running_back", "wide_receiver", "defensive_back", "kicker"
  ]),
  athletics: Object.freeze([
    "athlete", "sprints", "hurdles", "jumps", "combined_events", "throws", "middle_distance", "long_distance"
  ]),
  swimming: Object.freeze([
    "athlete", "sprint", "distance"
  ]),
  olympic_weightlifting: Object.freeze(["athlete"]),
  cycling: Object.freeze([
    "athlete", "track_sprint", "road"
  ]),
  rowing: Object.freeze([
    "athlete", "sweep", "sculler", "lightweight"
  ]),
  kayaking: Object.freeze([
    "athlete", "sprint", "marathon"
  ]),
  boxing: Object.freeze(["athlete"]),
  wrestling: Object.freeze(["athlete"]),
  judo: Object.freeze(["athlete"]),
  brazilian_jiu_jitsu: Object.freeze(["athlete"]),
  muay_thai: Object.freeze(["athlete"]),
  mma: Object.freeze(["athlete"]),
  tennis: Object.freeze(["athlete"]),
  triathlon: Object.freeze([
    "athlete", "short_course", "long_course"
  ]),
  rugby_league: Object.freeze([
    "athlete", "prop", "hooker", "second_row", "loose_forward", "halfback", "stand_off", "centre", "wing", "fullback"
  ]),
  street_lifting: Object.freeze(["athlete"]),
  grip_sport: Object.freeze(["athlete"])
});
// The position groups that have their own Kolosseum programme (the engine's
// program registry role_variants): a position here selects that programme
// through the phase1 sport_role_id "<activity_id>__<group>". Any position not
// listed trains the sport's own programme.
const RUGBY_ROLES = {
  loosehead_prop: "forwards", tighthead_prop: "forwards", prop: "forwards", hooker: "forwards", lock: "forwards",
  second_row: "forwards", flanker: "forwards", number8: "forwards", loose_forward: "forwards",
  scrum_half: "backs", halfback: "backs", fly_half: "backs", stand_off: "backs", centre: "backs", wing: "backs", fullback: "backs"
};
export const SPORT_ROLE_GROUP_BY_POSITION: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  rugby_union: Object.freeze({ ...RUGBY_ROLES }),
  rugby_league: Object.freeze({ ...RUGBY_ROLES }),
  american_football: Object.freeze({
    offensive_lineman: "linemen", defensive_lineman: "linemen",
    quarterback: "skill", running_back: "skill", wide_receiver: "skill", defensive_back: "skill", tight_end: "skill", linebacker: "skill", kicker: "skill"
  }),
  football_soccer: Object.freeze({ goalkeeper: "goalkeeper" }),
  field_hockey: Object.freeze({ goalkeeper: "goalkeeper" }),
  ice_hockey: Object.freeze({ goaltender: "goaltender" }),
  cricket: Object.freeze({ fast_bowler: "fast_bowler", batter: "batter", wicketkeeper: "wicketkeeper" }),
  athletics: Object.freeze({ throws: "throws", middle_distance: "endurance", long_distance: "endurance", jumps: "jumps" }),
  netball: Object.freeze({ wing_attack: "midcourt", centre: "midcourt", wing_defence: "midcourt" }),
  basketball: Object.freeze({ centre: "centre" }),
  volleyball: Object.freeze({ libero: "libero" }),
  swimming: Object.freeze({ sprint: "sprint", distance: "distance" }),
  cycling: Object.freeze({ track_sprint: "track_sprint" }),
  rowing: Object.freeze({ sweep: "sweep", lightweight: "lightweight" }),
  kayaking: Object.freeze({ sprint: "sprint" }),
  triathlon: Object.freeze({ long_course: "long_course" })
});

// The engine sport_role_id for a declared position, or undefined when the
// position trains the sport's own programme.
export function sportRoleIdFor(activityId: string | undefined, position: string | undefined): string | undefined {
  if (!activityId || !position) return undefined;
  const group = SPORT_ROLE_GROUP_BY_POSITION[activityId]?.[position];
  return group ? `${activityId}__${group}` : undefined;
}

const ATHLETE_POSITION_IDS = Object.freeze(
  [...new Set(Object.values(ATHLETE_POSITIONS_BY_ACTIVITY).flat())]
);

const FIELD_KEYS = new Set([
  "activity_id", "execution_scope", "product_acknowledged", "jurisdiction_code",
  "jurisdiction_acknowledged", "accessibility_preferences", "instruction_density",
  "training_focus", "position", "experience_level", "competition_event",
  "training_days_per_week", "season_start_date", "season_end_date", "competition_date", "no_fixed_date"
]);
const INFERENCE_KEYS = new Set([
  "ability", "ability_score", "readiness", "readiness_score", "safety",
  "safety_score", "suitability", "suitability_score", "risk", "risk_score",
  "recommendation", "clearance", "fitness_to_train"
]);
const DRAFT_EVENT = "athlete_onboarding_draft_saved";
// The athlete's own exercise for each open slot of their programme (the
// latest saved map wins; it is athlete-declared, never engine-inferred).
const EXERCISE_SELECTIONS_EVENT = "athlete_exercise_selections_saved";
const DECLARATION_EVENT = "athlete_declaration_confirmed";
const BETA_VERSION = "september_beta_2026";
const JURISDICTION_VERSION = "jurisdiction_v1";
const SCHEMA_VERSION = "full_ui_03c_v1";

type Accessibility = AccessibilityPreferences;
type Fields = Readonly<{
  activity_id?: string;
  execution_scope?: string;
  product_acknowledged?: boolean;
  jurisdiction_code?: string;
  jurisdiction_acknowledged?: boolean;
  accessibility_preferences?: Accessibility;
  instruction_density?: string;
  training_focus?: readonly string[];
  position?: string;
  experience_level?: string;
  competition_event?: string;
  training_days_per_week?: number;
  season_start_date?: string;
  season_end_date?: string;
  competition_date?: string;
  no_fixed_date?: true;
}>;
type StoredEvent = Readonly<{
  event_id: string;
  event_type: string;
  event_payload: Json;
  occurred_at: string;
}>;

export class AthleteOnboardingError extends Error {
  readonly code: string;
  readonly status: number;
  readonly field_errors: Readonly<Record<string, string>>;
  constructor(code: string, status = 400, fields: Record<string, string> = {}) {
    super(code);
    this.name = "AthleteOnboardingError";
    this.code = code;
    this.status = status;
    this.field_errors = Object.freeze({ ...fields });
  }
}

function record(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
function id(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/gu, "")}`;
}
function stable(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (typeof value === "object") {
    const item = value as Json;
    return `{${Object.keys(item).sort().map(
      (key) => `${JSON.stringify(key)}:${stable(item[key])}`
    ).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
function hash(value: unknown): string {
  return crypto.createHash("sha256").update(stable(value), "utf8").digest("hex");
}
function fail(field: string, message: string): never {
  throw new AthleteOnboardingError(
    "athlete_onboarding_validation_failed", 422, { [field]: message }
  );
}
function enumValue(value: unknown, values: readonly string[], field: string, message: string): string {
  const clean = text(value);
  if (!values.includes(clean)) fail(field, message);
  return clean;
}
function trueValue(value: unknown, field: string, message: string): true {
  if (value !== true) fail(field, message);
  return true;
}
function noInference(value: unknown, path: string[] = []): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => noInference(entry, [...path, String(index)]));
    return;
  }
  if (!record(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    if (INFERENCE_KEYS.has(key)) {
      const field = [...path, key].join(".");
      throw new AthleteOnboardingError(
        "athlete_onboarding_inference_field_prohibited", 422,
        { [field]: "This field is not part of athlete declarations." }
      );
    }
    noInference(entry, [...path, key]);
  }
}

export function validateAthleteActivityId(value: unknown): string {
  return enumValue(value, ATHLETE_ACTIVITY_IDS, "activity_id", "Choose a supported activity.");
}
export function validateAthleteExecutionScope(value: unknown): string {
  return enumValue(value, ATHLETE_EXECUTION_SCOPES, "execution_scope", "Choose an execution scope.");
}
export function validateAthleteJurisdiction(value: unknown): string {
  return enumValue(value, ATHLETE_JURISDICTIONS, "jurisdiction_code", "Choose the jurisdiction you are acknowledging.");
}
export function assertUkJurisdiction(value: unknown): void {
  if (value === "other") fail("jurisdiction_code", "Kolosseum is only for people in the UK during the beta.");
}
export const ATHLETE_EXPERIENCE_LEVELS = Object.freeze(["beginner", "amateur", "pro"] as const);
export function validateAthleteExperienceLevel(value: unknown): string {
  return enumValue(value, ATHLETE_EXPERIENCE_LEVELS, "experience_level", "Choose your training level.");
}
// Powerlifting's competition divisions; each selects its own programme.
// "not_competing" is a lifter who doesn't compete (yet): they train all three
// lifts, so the engine gets no event and builds the base programme.
export const ATHLETE_COMPETITION_EVENTS = Object.freeze(["full_power", "bench_only", "deadlift_only", "push_pull", "squat_only", "not_competing"] as const);
export const NOT_COMPETING = "not_competing";
function engineCompetitionEvent(declared: { activity_id?: string; competition_event?: string }): string | undefined {
  if (declared.activity_id !== COMPETITION_EVENT_ACTIVITY || !declared.competition_event || declared.competition_event === NOT_COMPETING) return undefined;
  return declared.competition_event;
}
export const COMPETITION_EVENT_ACTIVITY = "powerlifting";
export const TRAINING_PLAN_KEYS: readonly string[] = Object.freeze([
  "training_days_per_week", "season_start_date", "season_end_date", "competition_date", "no_fixed_date"
]);
function pickTrainingPlan(declared: Fields): Fields {
  return Object.fromEntries(TRAINING_PLAN_KEYS.filter((key) => (declared as Json)[key] !== undefined).map((key) => [key, (declared as Json)[key]])) as Fields;
}
function withoutTrainingPlan(): Json {
  return Object.fromEntries(TRAINING_PLAN_KEYS.map((key) => [key, undefined]));
}
export function validateAthleteCompetitionEvent(value: unknown): string {
  return enumValue(value, ATHLETE_COMPETITION_EVENTS, "competition_event", "Choose your competition event.");
}
// Like position: a cross-field check made at each declaration-write boundary.
export function assertCompetitionEventMatchesActivity(event: string | undefined, activityId: string | undefined): void {
  if (event && activityId !== COMPETITION_EVENT_ACTIVITY) {
    fail("competition_event", "A competition event only applies to powerlifting.");
  }
}
// Training plan: how many days a week the athlete trains, and the dates their
// year builds towards - a season (team sports) or a competition (strength,
// endurance, hybrid and combat sports). "No fixed date" is an explicit choice,
// never a default. General strength has no competition, so no date is asked.
export function validateAthleteTrainingDaysPerWeek(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 6) {
    fail("training_days_per_week", "Choose how many days a week you train (1-6).");
  }
  return value as number;
}
function isoDate(field: string, message: string) {
  return (value: unknown): string => {
    const clean = text(value);
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(clean) ? new Date(`${clean}T00:00:00Z`) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== clean) fail(field, message);
    return clean;
  };
}
export const validateAthleteSeasonStartDate = isoDate("season_start_date", "Enter your season start date.");
export const validateAthleteSeasonEndDate = isoDate("season_end_date", "Enter your season end date.");
export const validateAthleteCompetitionDate = isoDate("competition_date", "Enter your next competition date.");
// Which dates an activity's plan builds towards.
export function trainingPlanDateKind(activityId: string | undefined): "season" | "competition" | "none" {
  if (!activityId || activityId === "general_strength") return "none";
  return cycleModelFor(activityId) === "season" ? "season" : "competition";
}
// Cross-field check at each declaration-write boundary. When requireComplete,
// the plan must be fully declared for the activity (days, plus dates or an
// explicit "no fixed date"); otherwise only contradictions are refused.
export function assertTrainingPlanMatchesActivity(declared: Fields, requireComplete: boolean): void {
  const kind = trainingPlanDateKind(declared.activity_id);
  const hasSeason = declared.season_start_date !== undefined || declared.season_end_date !== undefined;
  const hasCompetition = declared.competition_date !== undefined;
  if (hasSeason && kind !== "season") fail("season_start_date", "Season dates only apply to team and racket sports.");
  if (hasCompetition && kind !== "competition") fail("competition_date", "A competition date only applies to competitive strength, endurance, hybrid and combat sports.");
  if (declared.no_fixed_date && kind === "none") fail("no_fixed_date", "This activity has no season or competition to plan towards.");
  if (declared.no_fixed_date && (hasSeason || hasCompetition)) fail("no_fixed_date", "Choose either your dates or \"no fixed date\", not both.");
  if (declared.season_start_date && declared.season_end_date && declared.season_end_date < declared.season_start_date) {
    fail("season_end_date", "The season must end on or after it starts.");
  }
  if (!requireComplete) return;
  if (declared.training_days_per_week === undefined) fail("training_days_per_week", "Choose how many days a week you train (1-6).");
  if (kind === "season" && !declared.no_fixed_date && (!declared.season_start_date || !declared.season_end_date)) {
    fail("season_start_date", "Enter your season dates, or choose \"no fixed season\".");
  }
  if (kind === "competition" && !declared.no_fixed_date && !declared.competition_date) {
    fail("competition_date", "Enter your next competition date, or choose \"no fixed date\".");
  }
}
export function validateAthleteInstructionDensity(value: unknown): string {
  return enumValue(value, ATHLETE_INSTRUCTION_DENSITIES, "instruction_density", "Choose an instruction-density preference.");
}
export function validateAthleteAccessibilityPreferences(value: unknown): Accessibility {
  return parseAccessibilityPreferences(value, fail);
}
// Zero or more selections from ATHLETE_TRAINING_FOCUS_OPTIONS - unlike
// attendance_event_service.ts's weekdays (the closest existing precedent
// for a persisted string[] tag array), an empty array is a valid,
// meaningful state here ("no training focus declared"), not an error.
export function validateAthleteTrainingFocus(value: unknown): readonly string[] {
  if (!Array.isArray(value)) fail("training_focus", "Choose zero or more training focus areas.");
  const selected = [...new Set((value as unknown[]).map((entry) => text(entry).toLowerCase()))];
  if (selected.some((token) => !ATHLETE_TRAINING_FOCUS_OPTIONS.includes(token as typeof ATHLETE_TRAINING_FOCUS_OPTIONS[number]))) {
    fail("training_focus", "Choose zero or more training focus areas.");
  }
  return Object.freeze(selected);
}
export function validateAthletePosition(value: unknown): string {
  return enumValue(value, ATHLETE_POSITION_IDS, "position", "Choose a position.");
}
// Semantic cross-check that fields()'s single-field validators can't
// express on their own - called at each declaration-write boundary, not
// inside fields() itself. A no-op when no position is declared.
export function assertPositionMatchesActivity(position: string | undefined, activityId: string | undefined): void {
  if (!position) return;
  if (!activityId) fail("position", "Choose an activity before choosing a position.");
  const allowed = ATHLETE_POSITIONS_BY_ACTIVITY[activityId as string] ?? [];
  if (!allowed.includes(position)) {
    fail("position", "This position is not available for the declared activity.");
  }
}

function stage(value: unknown): AthleteOnboardingStage {
  return enumValue(
    value, ATHLETE_ONBOARDING_STAGES, "current_stage", "Choose a valid onboarding stage."
  ) as AthleteOnboardingStage;
}
function fields(value: unknown, partial: boolean): Fields {
  if (!record(value)) fail("fields", "Declaration fields are required.");
  noInference(value);
  for (const key of Object.keys(value)) {
    if (!FIELD_KEYS.has(key)) fail(key, "This field is not part of athlete onboarding.");
  }
  const out: Json = {};
  const add = (key: string, validator: (entry: unknown) => unknown, missing: string) => {
    if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = validator(value[key]);
    else if (!partial) fail(key, missing);
  };
  // Sport is validated if present but not required of a stored declaration:
  // athletes who finished onboarding before sport was required may have
  // none, and declare it later via the self-service activity-change flow
  // (src/api/athlete_activity_change_service.ts). New onboarding requires it
  // - see REQUIRED_BEFORE and confirmAthleteOnboarding.
  const addOptional = (key: string, validator: (entry: unknown) => unknown) => {
    if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = validator(value[key]);
  };
  addOptional("activity_id", validateAthleteActivityId);
  add("execution_scope", validateAthleteExecutionScope, "Choose an execution scope.");
  add("product_acknowledged", (entry) => trueValue(
    entry, "product_acknowledged", "Acknowledge the controlled-beta product boundary."
  ), "Acknowledge the controlled-beta product boundary.");
  add("jurisdiction_code", validateAthleteJurisdiction, "Choose a jurisdiction.");
  add("jurisdiction_acknowledged", (entry) => trueValue(
    entry, "jurisdiction_acknowledged", "Acknowledge the selected jurisdiction."
  ), "Acknowledge the selected jurisdiction.");
  add("accessibility_preferences", validateAthleteAccessibilityPreferences, "Choose your accessibility preferences.");
  add("instruction_density", validateAthleteInstructionDensity, "Choose an instruction-density preference.");
  // Never required, even for a complete declaration - zero selections is a
  // valid, meaningful state, not an incomplete one.
  addOptional("training_focus", validateAthleteTrainingFocus);
  // Optional here too - structural validity only; assertPositionMatchesActivity
  // (called separately at each write boundary) enforces the semantic link to
  // whatever activity_id is actually declared.
  addOptional("position", validateAthletePosition);
  // Optional on a stored declaration so pre-level declarations still validate;
  // REQUIRED_BEFORE makes it mandatory for every new onboarding, and existing
  // athletes declare it through the preferences editor before their next session.
  addOptional("experience_level", validateAthleteExperienceLevel);
  // Optional on a stored declaration (only powerlifters declare one, and
  // pre-event powerlifters declare it via preferences before their next session).
  addOptional("competition_event", validateAthleteCompetitionEvent);
  // Optional on a stored declaration (pre-plan athletes declare it via
  // preferences before their next session); REQUIRED_BEFORE and
  // assertTrainingPlanMatchesActivity make it mandatory for new onboarding.
  addOptional("training_days_per_week", validateAthleteTrainingDaysPerWeek);
  addOptional("season_start_date", validateAthleteSeasonStartDate);
  addOptional("season_end_date", validateAthleteSeasonEndDate);
  addOptional("competition_date", validateAthleteCompetitionDate);
  addOptional("no_fixed_date", (entry) => trueValue(entry, "no_fixed_date", "Choose \"no fixed date\" or enter your dates."));
  return Object.freeze(out) as Fields;
}
// Sport comes first: it decides the athlete's programmes (their sport's
// Kolosseum programmes, positions, training plan), so it's chosen before
// any later stage.
const REQUIRED_BEFORE: Record<AthleteOnboardingStage, readonly string[]> = {
  activity: [],
  experience_level: ["activity_id"],
  training_plan: ["activity_id", "experience_level"],
  execution_scope: ["activity_id", "experience_level", "training_days_per_week"],
  product_acknowledgement: ["activity_id", "experience_level", "training_days_per_week", "execution_scope"],
  jurisdiction: ["activity_id", "experience_level", "training_days_per_week", "execution_scope", "product_acknowledged"],
  accessibility: [
    "activity_id", "experience_level", "training_days_per_week", "execution_scope", "product_acknowledged",
    "jurisdiction_code", "jurisdiction_acknowledged"
  ],
  instruction_density: [
    "activity_id", "experience_level", "training_days_per_week", "execution_scope", "product_acknowledged", "jurisdiction_code",
    "jurisdiction_acknowledged", "accessibility_preferences"
  ],
  review: [
    "activity_id", "experience_level", "training_days_per_week", "execution_scope", "product_acknowledged", "jurisdiction_code",
    "jurisdiction_acknowledged", "accessibility_preferences", "instruction_density"
  ]
};

// What to do about a missing answer - the athlete is usually looking at the
// very stage it belongs to (moving on saves the draft as the next stage).
const MISSING_ANSWER: Readonly<Record<string, string>> = Object.freeze({
  activity_id: "Choose your sport to continue.",
  experience_level: "Choose your training level to continue.",
  training_days_per_week: "Choose how many days a week you train to continue.",
  execution_scope: "Choose how you'll train to continue.",
  product_acknowledged: "Tick the box to acknowledge the beta to continue.",
  jurisdiction_code: "Choose where you live to continue.",
  jurisdiction_acknowledged: "Tick the box to acknowledge where you live to continue.",
  accessibility_preferences: "Choose your display preferences to continue.",
  instruction_density: "Choose how much instruction you want to continue."
});

// Every answer a stage needs before it: the draft can't move on, and
// onboarding can't be confirmed (as at "review"), without them. Powerlifters
// declare their competition event on the training-level stage.
function assertAnsweredBefore(currentStage: AthleteOnboardingStage, declared: Fields): void {
  for (const key of REQUIRED_BEFORE[currentStage]) {
    if (!Object.prototype.hasOwnProperty.call(declared, key)) {
      fail(key, MISSING_ANSWER[key] ?? "Answer this to continue.");
    }
  }
  if (REQUIRED_BEFORE[currentStage].includes("experience_level") &&
      declared.activity_id === COMPETITION_EVENT_ACTIVITY && !declared.competition_event) {
    fail("competition_event", "Choose your competition event before continuing.");
  }
}

export function validateAthleteOnboardingDraftInput(value: unknown): Readonly<{
  current_stage: AthleteOnboardingStage;
  fields: Fields;
}> {
  if (!record(value)) throw new AthleteOnboardingError("athlete_onboarding_draft_invalid", 422);
  for (const key of Object.keys(value)) {
    if (key !== "current_stage" && key !== "fields") fail(key, "This draft field is not supported.");
  }
  const currentStage = stage(value.current_stage);
  const validatedFields = fields(value.fields, true);
  assertUkJurisdiction(validatedFields.jurisdiction_code);
  assertAnsweredBefore(currentStage, validatedFields);
  assertCompetitionEventMatchesActivity(validatedFields.competition_event, validatedFields.activity_id);
  // The training plan (days, and dates or "no fixed date") is complete before
  // any later stage.
  assertTrainingPlanMatchesActivity(validatedFields, REQUIRED_BEFORE[currentStage].includes("training_days_per_week"));
  return Object.freeze({ current_stage: currentStage, fields: validatedFields });
}
export function validateAthleteOnboardingConfirmation(value: unknown): true {
  if (!record(value)) throw new AthleteOnboardingError("athlete_onboarding_confirmation_invalid", 422);
  for (const key of Object.keys(value)) {
    if (key !== "review_confirmed") fail(key, "This confirmation field is not supported.");
  }
  return trueValue(value.review_confirmed, "review_confirmed", "Confirm that you reviewed the declaration.");
}
export function validateCompleteAthleteDeclaration(value: unknown): Fields {
  return fields(value, false);
}

function iso(value: unknown): string {
  const date = value instanceof Date ? value : new Date(String(value ?? ""));
  return Number.isNaN(date.getTime()) ? text(value) : date.toISOString();
}
async function events(client: QueryClient, userId: string): Promise<StoredEvent[]> {
  const result = await client.query(
    `SELECT event_id, event_type, event_payload, occurred_at
     FROM product_account_events
     WHERE user_id = $1 AND event_type = ANY($2::text[])
     ORDER BY occurred_at ASC, event_id ASC`,
    [userId, [DRAFT_EVENT, DECLARATION_EVENT]]
  );
  return (result.rows ?? []).flatMap((row: any) => record(row?.event_payload) ? [{
    event_id: text(row.event_id), event_type: text(row.event_type),
    event_payload: row.event_payload as Json, occurred_at: iso(row.occurred_at)
  }] : []);
}
function declaration(payload: Json, status: "current" | "superseded"): Readonly<Json> {
  return Object.freeze({
    declaration_id: text(payload.declaration_id),
    declaration_version: Number(payload.declaration_version ?? 1),
    declaration_status: status,
    effective_at_iso8601: text(payload.effective_at_iso8601),
    supersedes_declaration_id: text(payload.supersedes_declaration_id) || null,
    fields: clone(payload.fields),
    product_acknowledgement_version: text(payload.product_acknowledgement_version),
    jurisdiction_acknowledgement_version: text(payload.jurisdiction_acknowledgement_version),
    declaration_schema_version: text(payload.declaration_schema_version),
    immutable: true,
    user_declared_factual_state: true
  });
}
function state(all: readonly StoredEvent[]): Readonly<Json> {
  const declarations = all.filter((entry) => entry.event_type === DECLARATION_EVENT)
    .map((entry) => entry.event_payload);
  const currentPayload = declarations.at(-1) ?? null;
  const declarationTime = currentPayload ? text(currentPayload.effective_at_iso8601) : "";
  const draftEvent = [...all].reverse().find((entry) =>
    entry.event_type === DRAFT_EVENT && (!declarationTime || entry.occurred_at > declarationTime)
  );
  const draft = draftEvent?.event_payload ?? null;
  const completed = Boolean(currentPayload);
  const history = declarations.slice(0, -1).reverse().map((entry) => declaration(entry, "superseded"));
  return Object.freeze({
    service_state: "available",
    onboarding_status: completed ? "completed" : "incomplete",
    completion_persisted: completed,
    current_stage: completed ? "completed" : text(draft?.current_stage) || "activity",
    saved_draft_state: Boolean(draft),
    saved_draft_at_iso8601: text(draft?.saved_at_iso8601) || null,
    draft: draft ? Object.freeze({
      draft_id: text(draft.draft_id), revision: Number(draft.revision ?? 1),
      current_stage: text(draft.current_stage), fields: clone(draft.fields)
    }) : null,
    current_effective_declaration: currentPayload ? declaration(currentPayload, "current") : null,
    historical_declarations: Object.freeze(history),
    historical_declaration_count: history.length,
    inference_boundary: Object.freeze({
      ability_inferred: false, safety_inferred: false,
      readiness_inferred: false, suitability_inferred: false
    })
  });
}

async function account(client: QueryClient, userId: string, lock = false): Promise<void> {
  const result = await client.query(
    `SELECT actor_type, additional_role, account_state FROM product_accounts
     WHERE user_id = $1 ${lock ? "FOR UPDATE" : ""}`,
    [userId]
  );
  const row = result.rows?.[0];
  if (!row) throw new AthleteOnboardingError("athlete_onboarding_account_not_found", 404);
  // An athlete, or a coach who also trains (the athlete role added).
  if (row.actor_type !== "athlete" && row.additional_role !== "athlete") throw new AthleteOnboardingError("athlete_onboarding_athlete_required", 403);
  if (row.account_state !== "active") throw new AthleteOnboardingError("athlete_onboarding_service_unavailable", 423);
}
async function append(client: QueryClient, userId: string, eventType: string, payload: Json, at: string): Promise<void> {
  await client.query(
    `INSERT INTO product_account_events
      (event_id, user_id, event_type, event_payload, occurred_at)
     VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)`,
    [id("account_event"), userId, eventType, JSON.stringify(payload), at]
  );
}
async function currentPhase1(client: QueryClient, userId: string): Promise<Json> {
  const result = await client.query(
    `SELECT record_payload -> 'engine_phase1_input' AS phase1_input
     FROM beta_product_records
     WHERE subject_user_id = $1 AND record_type = 'beta16_phase1_declaration'
     ORDER BY effective_at DESC, created_at DESC LIMIT 1`,
    [userId]
  );
  if (record(result.rows?.[0]?.phase1_input)) return clone(result.rows[0].phase1_input);
  return {
    consent_granted: true, engine_version: "EB2-1.0.0", enum_bundle_version: "EB2-1.0.0",
    phase1_schema_version: "1.0.0", actor_type: "athlete", execution_scope: "individual",
    activity_id: "powerlifting", nd_mode: false, instruction_density: "standard",
    exposure_prompt_density: "standard", bias_mode: "none"
  };
}
async function terms(client: QueryClient, userId: string): Promise<string> {
  const result = await client.query(
    "SELECT accepted_terms_version FROM product_accounts WHERE user_id = $1 LIMIT 1", [userId]
  );
  return text(result.rows?.[0]?.accepted_terms_version) || "terms_v1";
}
async function insertBeta(client: QueryClient, item: Json): Promise<void> {
  const acknowledgement = item.record_type === "beta16_acknowledgement";
  const recordId = text(acknowledgement ? item.acknowledgement_id : item.declaration_id);
  const userId = text(acknowledgement ? item.user_id : item.subject_user_id);
  const actorId = text(acknowledgement ? item.user_id : item.declared_by_user_id);
  const effectiveAt = text(acknowledgement ? item.accepted_at_iso8601 : item.declared_at_iso8601);
  if (!recordId || !userId || !actorId || !effectiveAt || !text(item.record_sha256)) {
    throw new AthleteOnboardingError("athlete_onboarding_beta_record_invalid", 500);
  }
  await client.query(
    `INSERT INTO beta_product_records
      (record_type, record_id, subject_user_id, actor_user_id, effective_at, record_sha256, record_payload)
     VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7::jsonb)
     ON CONFLICT (record_type, record_id, record_sha256) DO NOTHING`,
    [item.record_type, recordId, userId, actorId, effectiveAt, item.record_sha256, JSON.stringify(item)]
  );
}
async function effectiveBetaDeclaration(client: QueryClient, userId: string, declared: Fields, at: string): Promise<void> {
  const phase1 = await currentPhase1(client, userId);
  Object.assign(phase1, {
    consent_granted: true,
    actor_type: "athlete",
    // BETA-16 compile admission remains individual; product scope does not broaden engine law.
    execution_scope: "individual",
    activity_id: declared.activity_id,
    instruction_density: declared.instruction_density
  });
  if (declared.experience_level) phase1.experience_level = declared.experience_level;
  else delete phase1.experience_level;
  // A position whose group has its own programme selects it (sport_role_id).
  const sportRoleId = sportRoleIdFor(declared.activity_id, declared.position);
  if (sportRoleId) phase1.sport_role_id = sportRoleId;
  else delete phase1.sport_role_id;
  // The engine admits an event only with activity_id powerlifting.
  const engineEvent = engineCompetitionEvent(declared);
  if (engineEvent) phase1.competition_event = engineEvent;
  else delete phase1.competition_event;
  const acknowledgement = createBeta16AcknowledgementRecord({
    acknowledgement_id: id("beta16_ack"), user_id: userId, beta_id: BETA_VERSION,
    accepted: true, jurisdiction_acknowledged: true, accepted_at_iso8601: at,
    copy_acknowledgement_id: "BETA16_COPY_ACKNOWLEDGEMENT_LABEL"
  });
  const declarationRecord = createBeta16Phase1DeclarationRecord({
    declaration_id: id("beta16_declaration"), user_id: userId, phase1_input: phase1,
    jurisdiction_acknowledged: true, declared_at_iso8601: at,
    accepted_terms_version: await terms(client, userId),
    copy_acknowledgement_id: "BETA16_COPY_DECLARATION_ACKNOWLEDGEMENT"
  });
  const ack = acknowledgement.body.acknowledgement_record;
  const declarationValue = declarationRecord.body.declaration_record;
  if (acknowledgement.status !== 201 || declarationRecord.status !== 201 ||
      !record(ack) || !record(declarationValue)) {
    throw new AthleteOnboardingError("athlete_onboarding_beta_record_invalid", 500);
  }
  await insertBeta(client, ack);
  await insertBeta(client, declarationValue);
}

export async function getAthleteOnboardingState(userId: string): Promise<Readonly<Json>> {
  const client = await pool.connect();
  try {
    await account(client, userId);
    return state(await events(client, userId));
  }
  finally { client.release(); }
}

export async function saveAthleteOnboardingDraft(userId: string, input: unknown): Promise<Readonly<Json>> {
  const valid = validateAthleteOnboardingDraftInput(input);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await account(client, userId, true);
    const existing = state(await events(client, userId));
    if (existing.onboarding_status === "completed") {
      throw new AthleteOnboardingError("athlete_onboarding_already_completed", 409);
    }
    const previous = record(existing.draft) ? existing.draft : null;
    const at = new Date().toISOString();
    const core = {
      draft_id: text(previous?.draft_id) || id("onboarding_draft"),
      revision: Number(previous?.revision ?? 0) + 1,
      current_stage: valid.current_stage, fields: clone(valid.fields),
      saved_at_iso8601: at, declaration_schema_version: SCHEMA_VERSION,
      immutable_event: true
    };
    await append(client, userId, DRAFT_EVENT, { ...core, record_sha256: hash(core) }, at);
    await client.query("COMMIT");
    return state(await events(client, userId));
  }
  catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  finally { client.release(); }
}

export async function confirmAthleteOnboarding(userId: string, input: unknown): Promise<Readonly<Json>> {
  validateAthleteOnboardingConfirmation(input);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await account(client, userId, true);
    const existing = state(await events(client, userId));
    if (existing.onboarding_status === "completed") {
      await client.query("COMMIT");
      return existing;
    }
    const draft = record(existing.draft) ? existing.draft : null;
    if (!draft || !record(draft.fields)) {
      throw new AthleteOnboardingError("athlete_onboarding_draft_required", 409);
    }
    const declared = validateCompleteAthleteDeclaration(draft.fields);
    // A draft saved before the beta was for the UK alone.
    assertUkJurisdiction(declared.jurisdiction_code);
    // A draft saved before sport was required can reach review without one.
    if (!declared.activity_id) fail("activity_id", MISSING_ANSWER.activity_id);
    // A draft saved at an earlier stage, or one whose later saves were
    // refused, is confirmed only with every answer review needs - training
    // level, and a powerlifter's competition event, included.
    assertAnsweredBefore("review", declared);
    assertPositionMatchesActivity(declared.position, declared.activity_id);
    assertCompetitionEventMatchesActivity(declared.competition_event, declared.activity_id);
    assertTrainingPlanMatchesActivity(declared, true);
    const at = new Date().toISOString();
    const core = {
      declaration_id: id("athlete_declaration"), declaration_version: 1,
      supersedes_declaration_id: null, effective_at_iso8601: at,
      fields: clone(declared), product_acknowledgement_version: BETA_VERSION,
      jurisdiction_acknowledgement_version: JURISDICTION_VERSION,
      declaration_schema_version: SCHEMA_VERSION,
      declaration_source: "athlete_confirmed_onboarding", immutable: true,
      user_declared_factual_state: true, engine_visible: false
    };
    // The beta16 compile-admission records require a real activity_id
    // (assertPhase1Input rejects a missing one) - skip creating them until
    // the athlete actually declares one, here or later via the
    // self-service activity-change flow. Onboarding still completes from
    // the product's own perspective either way (see state() above, which
    // derives onboarding_status from this DECLARATION_EVENT alone).
    if (declared.activity_id) {
      await effectiveBetaDeclaration(client, userId, declared, at);
    }
    await append(client, userId, DECLARATION_EVENT, { ...core, record_sha256: hash(core) }, at);
    await client.query("COMMIT");
    return state(await events(client, userId));
  }
  catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  finally { client.release(); }
}

export async function updateAthleteOnboardingPreferences(userId: string, input: unknown): Promise<Readonly<Json>> {
  if (!record(input)) throw new AthleteOnboardingError("athlete_onboarding_preferences_invalid", 422);
  for (const key of Object.keys(input)) {
    if (key !== "accessibility_preferences" && key !== "instruction_density" &&
        key !== "training_focus" && key !== "position" && key !== "experience_level" &&
        key !== "competition_event" && !TRAINING_PLAN_KEYS.includes(key)) {
      fail(key, "Only accessibility, instruction-density, training-focus, position, training-level, competition-event and training-plan preferences are editable after confirmation.");
    }
  }
  const accessibility = validateAthleteAccessibilityPreferences(input.accessibility_preferences);
  const density = validateAthleteInstructionDensity(input.instruction_density);
  // training_focus and position are both optional on this endpoint, unlike
  // the other two - a caller that doesn't know about them yet (an older
  // client, an existing integration) must not have them silently reset;
  // only a caller that actually supplies the key can change it.
  const trainingFocusProvided = Object.prototype.hasOwnProperty.call(input, "training_focus");
  const trainingFocusInput = trainingFocusProvided ? validateAthleteTrainingFocus(input.training_focus) : undefined;
  const positionProvided = Object.prototype.hasOwnProperty.call(input, "position");
  const positionInput = positionProvided ? validateAthletePosition(input.position) : undefined;
  // Optional like position: an older client that doesn't send it must not reset it.
  const levelProvided = Object.prototype.hasOwnProperty.call(input, "experience_level");
  const levelInput = levelProvided ? validateAthleteExperienceLevel(input.experience_level) : undefined;
  const eventProvided = Object.prototype.hasOwnProperty.call(input, "competition_event");
  const eventInput = eventProvided ? validateAthleteCompetitionEvent(input.competition_event) : undefined;
  // The training plan is replaced as a whole when any part of it is supplied
  // (so switching between dates and "no fixed date" never leaves both).
  const planProvided = TRAINING_PLAN_KEYS.some((key) => Object.prototype.hasOwnProperty.call(input, key));
  const planInput = planProvided ? fields(Object.fromEntries(TRAINING_PLAN_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(input, key)).map((key) => [key, input[key]])), true) : undefined;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await account(client, userId, true);
    const existing = state(await events(client, userId));
    const current = record(existing.current_effective_declaration)
      ? existing.current_effective_declaration : null;
    if (!current || !record(current.fields)) {
      throw new AthleteOnboardingError("athlete_onboarding_completion_required", 409);
    }
    const previous = validateCompleteAthleteDeclaration(current.fields);
    const trainingFocus = trainingFocusProvided ? trainingFocusInput as readonly string[] : (previous.training_focus ?? []);
    const position = positionProvided ? positionInput as string : previous.position;
    const experienceLevel = levelProvided ? levelInput as string : previous.experience_level;
    const competitionEvent = eventProvided ? eventInput as string : previous.competition_event;
    if (positionProvided) {
      assertPositionMatchesActivity(position, previous.activity_id);
    }
    if (eventProvided) {
      assertCompetitionEventMatchesActivity(competitionEvent, previous.activity_id);
    }
    const plan = planProvided ? (planInput as Fields) : pickTrainingPlan(previous);
    if (planProvided) {
      assertTrainingPlanMatchesActivity({ activity_id: previous.activity_id, ...plan }, true);
    }
    if (stable(previous.accessibility_preferences) === stable(accessibility) &&
        previous.instruction_density === density &&
        stable(previous.training_focus ?? []) === stable(trainingFocus) &&
        stable(previous.position ?? null) === stable(position ?? null) &&
        stable(previous.experience_level ?? null) === stable(experienceLevel ?? null) &&
        stable(previous.competition_event ?? null) === stable(competitionEvent ?? null) &&
        stable(pickTrainingPlan(previous)) === stable(plan)) {
      await client.query("COMMIT");
      return existing;
    }
    const declared = Object.freeze({
      ...previous, accessibility_preferences: accessibility, instruction_density: density,
      training_focus: trainingFocus, position,
      ...(experienceLevel ? { experience_level: experienceLevel } : {}),
      ...(competitionEvent ? { competition_event: competitionEvent } : {}),
      ...withoutTrainingPlan(), ...plan
    });
    const at = new Date().toISOString();
    const core = {
      declaration_id: id("athlete_declaration"),
      declaration_version: Number(current.declaration_version ?? 1) + 1,
      supersedes_declaration_id: text(current.declaration_id),
      effective_at_iso8601: at, fields: clone(declared),
      product_acknowledgement_version: BETA_VERSION,
      jurisdiction_acknowledgement_version: JURISDICTION_VERSION,
      declaration_schema_version: SCHEMA_VERSION,
      declaration_source: "athlete_editable_preferences_updated", immutable: true,
      user_declared_factual_state: true, engine_visible: false
    };
    // Instruction density, training level and competition event are engine inputs, so a
    // change to any refreshes the engine-side declaration (level and event select the programme).
    const levelChanged = (previous.experience_level ?? null) !== (experienceLevel ?? null);
    const eventChanged = (previous.competition_event ?? null) !== (competitionEvent ?? null);
    const roleChanged = sportRoleIdFor(previous.activity_id, previous.position) !== sportRoleIdFor(declared.activity_id, declared.position);
    if (previous.instruction_density !== density || ((levelChanged || eventChanged || roleChanged) && declared.activity_id)) {
      await effectiveBetaDeclaration(client, userId, declared, at);
    }
    await append(client, userId, DECLARATION_EVENT, { ...core, record_sha256: hash(core) }, at);
    await client.query("COMMIT");
    return state(await events(client, userId));
  }
  catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  finally { client.release(); }
}

// DEV NOTE: shared primitive for any caller that needs to amend an athlete's
// declaration outside the plain preferences-editing flow above (e.g.
// FULL-UI-83's activity-change request/response/deferred-apply state
// machine in athlete_activity_change_service.ts). Takes an already-open
// client/transaction - it never manages its own BEGIN/COMMIT, matching
// effectiveBetaDeclaration()'s own convention - and does not re-verify
// account state itself; the caller is responsible for whatever
// authorization/locking its own context requires before calling this.
export async function amendAthleteDeclaration(
  client: QueryClient,
  userId: string,
  changes: Partial<Pick<Fields, "activity_id" | "instruction_density" | "accessibility_preferences" | "position" | "execution_scope">>,
  declarationSource: string
): Promise<Readonly<Json>> {
  const existing = state(await events(client, userId));
  const current = record(existing.current_effective_declaration)
    ? existing.current_effective_declaration : null;
  if (!current || !record(current.fields)) {
    throw new AthleteOnboardingError("athlete_onboarding_completion_required", 409);
  }
  const previous = validateCompleteAthleteDeclaration(current.fields);
  const merged = Object.freeze({ ...previous, ...changes });
  // A position change never blocks an activity change - if the activity
  // just moved and the previously-declared position no longer fits it
  // (e.g. a rugby_union position surviving a switch to powerlifting),
  // silently drop it rather than reject the write. JSON serialization
  // already drops an undefined key cleanly, so this needs no further
  // special-casing downstream.
  const positionCompatible = !merged.position ||
    (ATHLETE_POSITIONS_BY_ACTIVITY[merged.activity_id ?? ""] ?? []).includes(merged.position);
  // Same for a competition event after a switch away from powerlifting.
  const eventCompatible = !merged.competition_event || merged.activity_id === COMPETITION_EVENT_ACTIVITY;
  // And for plan dates the new activity doesn't plan towards (e.g. season
  // dates after a switch to powerlifting); the athlete re-declares them.
  const planCompatible = (() => {
    try { assertTrainingPlanMatchesActivity(merged, false); return true; } catch { return false; }
  })();
  const declared = Object.freeze({
    ...merged,
    ...(positionCompatible ? {} : { position: undefined }),
    ...(eventCompatible ? {} : { competition_event: undefined }),
    ...(planCompatible ? {} : { season_start_date: undefined, season_end_date: undefined, competition_date: undefined, no_fixed_date: undefined })
  });
  const at = new Date().toISOString();
  const core = {
    declaration_id: id("athlete_declaration"),
    declaration_version: Number(current.declaration_version ?? 1) + 1,
    supersedes_declaration_id: text(current.declaration_id),
    effective_at_iso8601: at, fields: clone(declared),
    product_acknowledgement_version: BETA_VERSION,
    jurisdiction_acknowledgement_version: JURISDICTION_VERSION,
    declaration_schema_version: SCHEMA_VERSION,
    declaration_source: declarationSource, immutable: true,
    user_declared_factual_state: true, engine_visible: false
  };
  // A position change only reaches the engine when it moves the athlete into
  // or out of a position group with its own programme (sport_role_id); any
  // other position-only change must not create a redundant beta16 record pair.
  const roleChanged = sportRoleIdFor(previous.activity_id, previous.position) !== sportRoleIdFor(declared.activity_id, declared.position);
  if (changes.activity_id !== undefined || changes.instruction_density !== undefined || roleChanged) {
    await effectiveBetaDeclaration(client, userId, declared, at);
  }
  await append(client, userId, DECLARATION_EVENT, { ...core, record_sha256: hash(core) }, at);
  return state(await events(client, userId));
}

// After coaching ends (or while still waiting for a coach), the athlete can
// carry on training on their own: their sessions then follow the week they
// build in My training. Only "who sets your sessions" changes - the engine
// side is individual either way. Refused while a coach still has them, so a
// coach's programme is never sidestepped.
export async function trainOnMyOwn(userId: string): Promise<Readonly<Json>> {
  const relationships = await listRelationshipsForAthlete(userId);
  if (relationships.some((relationship) => text(relationship.relationship_state) === "accepted")) {
    throw new AthleteOnboardingError("athlete_onboarding_coach_still_active", 409);
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await account(client, userId, true);
    const existing = state(await events(client, userId));
    const current = record(existing.current_effective_declaration) ? existing.current_effective_declaration : null;
    if (!current || !record(current.fields)) {
      throw new AthleteOnboardingError("athlete_onboarding_completion_required", 409);
    }
    if (current.fields.execution_scope === "individual") {
      await client.query("COMMIT");
      return existing;
    }
    const next = await amendAthleteDeclaration(client, userId, { execution_scope: "individual" }, "athlete_chose_to_train_on_own");
    await client.query("COMMIT");
    return next;
  }
  catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  finally { client.release(); }
}

// Whether the athlete trains on their own ("I train myself").
export async function athleteTrainsOnOwn(userId: string): Promise<boolean> {
  const current = (await getAthleteOnboardingState(userId)).current_effective_declaration;
  return record(current) && record(current.fields) && current.fields.execution_scope === "individual";
}

// position and training_focus are deliberately never projected into the
// phase1/engine record (see effectiveBetaDeclaration above) - coach/org-
// roster views need a dedicated read of the athlete's own current
// declaration to see them.
// The declared training plan for periodisation, or null when the athlete has
// no current declaration, no activity or no training days declared yet.
export async function getAthleteTrainingPlan(userId: string): Promise<Readonly<{
  activity_id: string; training_days_per_week: number;
  season_start_date?: string; season_end_date?: string; competition_date?: string; no_fixed_date?: true;
  plan_started_on: string;
}> | null> {
  const client = await pool.connect();
  try {
    const existing = state(await events(client, userId));
    const current = record(existing.current_effective_declaration) ? existing.current_effective_declaration : null;
    if (!current || !record(current.fields)) return null;
    const declared = validateCompleteAthleteDeclaration(current.fields);
    if (!declared.activity_id || declared.training_days_per_week === undefined) return null;
    // The plan started with the first declaration that declared training days.
    const all = await events(client, userId);
    const first = all.find((entry) => entry.event_type === DECLARATION_EVENT &&
      record(entry.event_payload.fields) && (entry.event_payload.fields as Json).training_days_per_week !== undefined);
    const started = text(first?.event_payload.effective_at_iso8601) || text(current.effective_at_iso8601);
    return Object.freeze({
      activity_id: declared.activity_id, training_days_per_week: declared.training_days_per_week, ...pickTrainingPlan(declared),
      plan_started_on: started.slice(0, 10)
    });
  }
  finally { client.release(); }
}

// --- Programme exercise choices ---

let exerciseLabels: Map<string, string> | null = null;
let exercisePatterns: Map<string, string> | null = null;
function exerciseLabel(exerciseId: string): string {
  if (!exerciseLabels) {
    const doc = JSON.parse(fs.readFileSync(path.join(process.cwd(), "registries", "exercise", "exercise.registry.json"), "utf8"));
    const entries = Object.values(record(doc?.entries) ? doc.entries : {}).filter(record);
    exerciseLabels = new Map(entries.map((entry: Json) => [text(entry.exercise_id), text(entry.display_label) || text(entry.exercise_id)] as [string, string]));
    exercisePatterns = new Map(entries.map((entry: Json) => [text(entry.exercise_id), text(entry.movement_pattern_id)] as [string, string]));
  }
  return exerciseLabels.get(exerciseId) ?? exerciseId;
}

// The athlete's own exercises: a name they type, kept for reuse in any slot.
// Its id is derived from the name, so the same name is always the same exercise.
const MAX_CUSTOM_EXERCISES = 50;
const MAX_CUSTOM_NAME = 60;
export function customExerciseIdFor(name: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48).replace(/_+$/g, "");
  return slug ? `${CUSTOM_EXERCISE_PREFIX}${slug}` : "";
}
type CustomExercise = { exercise_id: string; display_name: string };

// How a session entry that is not a plain registry exercise is named: the
// athlete's own exercise by the name they gave it, and a repeat of an
// exercise already in the session numbered after it ("Back squat (2)").
export function sessionExerciseDisplayNames(ids: string[], custom: Record<string, string>): Record<string, string> {
  const names: Record<string, string> = {};
  for (const id of ids) {
    const repeat = repeatOf(id);
    const base = repeat?.base ?? id;
    const label = isCustomExerciseId(base) ? custom[base] ?? base : exerciseLabel(base);
    // An id with no registry name gains nothing from being "named" after itself.
    if (!label || (!repeat && !isCustomExerciseId(base) && label === base)) continue;
    names[id] = repeat ? `${label} (${repeat.n})` : label;
  }
  return names;
}

// Every exercise the athlete may choose from, by name: nothing is locked out.
function muscleFieldsOf(exerciseId: string) {
  exerciseLabel("");
  return exerciseMuscleFields(exerciseId, exercisePatterns?.get(exerciseId));
}
function allExercises(): Array<{ exercise_id: string; display_name: string }> {
  exerciseLabel("");
  return [...(exerciseLabels as Map<string, string>).entries()]
    .filter(([id]) => id)
    .map(([exercise_id, display_name]) => ({ exercise_id, display_name, ...muscleFieldsOf(exercise_id) }))
    .sort((a, b) => a.display_name.localeCompare(b.display_name));
}

// Why a chosen exercise is not one the programme recommends for its slot.
const FIT_NOTES: Record<string, string> = {
  movement_pattern_mismatch: "Trains a different movement from this slot.",
  work_type_mismatch: "A different kind of work from this slot (explosive vs strength).",
  not_allowed_for_activity: "Not usually part of training for your sport.",
  above_athlete_level: "Usually for lifters more experienced than your level.",
  joint_stress_avoided: "Loads a joint you asked to protect.",
  custom_exercise: "Your own exercise - make sure it trains what this slot is for.",
  equipment_banned: "Needs equipment you have said you cannot use.",
  equipment_unavailable: "Needs equipment you have said you do not have."
};

async function latestExerciseSelections(client: QueryClient, userId: string): Promise<Record<string, string>> {
  return (await latestExerciseChoices(client, userId)).selections;
}

async function latestExerciseChoices(client: QueryClient, userId: string): Promise<{ selections: Record<string, string>; custom_exercises: CustomExercise[] }> {
  const result = await client.query(
    `SELECT event_payload FROM product_account_events
     WHERE user_id = $1 AND event_type = $2
     ORDER BY occurred_at DESC, event_id DESC LIMIT 1`,
    [userId, EXERCISE_SELECTIONS_EVENT]
  );
  const payload = result.rows?.[0]?.event_payload;
  const selections = record(payload) && record(payload.selections) ? payload.selections : {};
  const custom = record(payload) && Array.isArray(payload.custom_exercises) ? payload.custom_exercises : [];
  return {
    selections: Object.fromEntries(Object.entries(selections).filter(([k, v]) => typeof k === "string" && typeof v === "string")) as Record<string, string>,
    custom_exercises: custom.filter(record).map((c: Json) => ({ exercise_id: text(c.exercise_id), display_name: text(c.display_name) })).filter((c) => isCustomExerciseId(c.exercise_id) && c.display_name)
  };
}

// The athlete's programme as it stands today (sport, level, event, training
// days), or null before they have declared a sport.
// Where the athlete is in their plan right now, so the doses they choose from
// are this week's - the same cycle their next session is built from. The
// cycle service imports this module, so it's loaded on use.
async function currentTrainingCycle(userId: string): Promise<TrainingCycle | null> {
  try {
    const { trainingCycleForAthlete } = await import("./training_cycle_service.js");
    const cycle = await trainingCycleForAthlete(userId);
    if (!cycle) return null;
    const { reentry: _reentry, ...rest } = cycle;
    return rest;
  }
  catch {
    return null;
  }
}

// "This week" for the choices screen: the plan phase and the week of its 4-week wave.
function thisWeek(cycle: TrainingCycle | null): Json | null {
  return cycle ? { macro_phase: cycle.macro_phase, meso_week: cycle.meso_week } : null;
}

function programmeSlotsFor(declared: Fields, selections: Record<string, string> = {}, availableEquipment: string[] | null = null, trainingCycle: TrainingCycle | null = null): SlotListing[] | null {
  if (!declared.activity_id) return null;
  return describeProgrammeSlots({
    ...(trainingCycle ? { training_cycle: trainingCycle } : {}),
    activity_id: declared.activity_id,
    experience_level: declared.experience_level,
    competition_event: engineCompetitionEvent(declared),
    sport_role_id: sportRoleIdFor(declared.activity_id, declared.position),
    days_per_week: declared.training_days_per_week,
    selections,
    // Recommendations only offer what the athlete can do with their equipment.
    ...(availableEquipment ? { constraints: { available_equipment: availableEquipment } } : {})
  });
}

async function currentDeclaredFields(client: QueryClient, userId: string): Promise<Fields | null> {
  const existing = state(await events(client, userId));
  const current = record(existing.current_effective_declaration) ? existing.current_effective_declaration : null;
  return current && record(current.fields) ? validateCompleteAthleteDeclaration(current.fields) : null;
}

// Choices for slots that still exist in the athlete's current programme
// count; a slot that no longer exists (a new sport, level, event or week)
// must be chosen again. Any exercise may be chosen - the recommended ones are
// offered first, and a choice outside them carries a note saying why.
function projectExerciseChoices(days: SlotListing[], custom: CustomExercise[]): Readonly<Json> {
  const selections: Record<string, string> = {};
  const missing: string[] = [];
  let open = 0;
  const outDays = days.map((day) => ({
    day_id: day.day_id,
    focus: day.focus,
    items: day.items.map((item) => {
      if (item.kind === "fixed") {
        return { kind: "fixed", exercise_id: item.exercise_id, display_name: exerciseLabel(item.exercise_id), prescription: item.prescription };
      }
      open++;
      const choice = item.selected_exercise_id ?? null;
      if (choice) selections[item.slot_id] = choice;
      else missing.push(item.slot_id);
      const issue = choice ? item.selected_fit_issue ?? null : null;
      return {
        kind: "slot",
        slot_id: item.slot_id,
        movement_pattern_id: item.movement_pattern_id,
        explosive: item.explosive,
        prescription: item.prescription,
        selected_exercise_id: choice,
        selected_fit_note: issue ? FIT_NOTES[issue] ?? "Not one of the recommended exercises for this slot." : null,
        options: item.recommended_exercise_ids.map((id) => ({ exercise_id: id, display_name: exerciseLabel(id), programme_pick: id === item.programme_pick_exercise_id, ...muscleFieldsOf(id) }))
      };
    })
  }));
  return Object.freeze({ days: outDays, selections, open_slot_count: open, missing_slot_ids: missing, complete: missing.length === 0, all_exercises: allExercises(), custom_exercises: custom });
}

// The athlete's declared training level (beginner, amateur or pro) and
// sport, if any.
export async function getAthleteTrainingProfile(userId: string): Promise<{ experience_level?: string; activity_id?: string; sport_role_id?: string; competition_event?: string }> {
  const client = await pool.connect();
  try {
    const declared = await currentDeclaredFields(client, userId);
    const activity = typeof declared?.activity_id === "string" && declared.activity_id ? declared.activity_id : undefined;
    return {
      experience_level: typeof declared?.experience_level === "string" ? declared.experience_level : undefined,
      activity_id: activity,
      // Which of the sport's programmes is theirs, as the engine names it.
      sport_role_id: sportRoleIdFor(activity, typeof declared?.position === "string" ? declared.position : undefined),
      competition_event: engineCompetitionEvent({ activity_id: activity, competition_event: typeof declared?.competition_event === "string" ? declared.competition_event : undefined })
    };
  }
  finally { client.release(); }
}

export async function getAthleteExperienceLevel(userId: string): Promise<string | undefined> {
  return (await getAthleteTrainingProfile(userId)).experience_level;
}

export async function getAthleteProgrammeExercises(userId: string): Promise<Readonly<Json>> {
  const client = await pool.connect();
  try {
    const declared = await currentDeclaredFields(client, userId);
    const saved = await latestExerciseChoices(client, userId);
    const cycle = declared ? await currentTrainingCycle(userId) : null;
    const days = declared ? programmeSlotsFor(declared, saved.selections, await getAthleteEquipment(userId), cycle) : null;
    if (!declared || !days) return Object.freeze({ status: "no_programme", days: [], selections: {}, open_slot_count: 0, missing_slot_ids: [], complete: false, all_exercises: [], custom_exercises: [] });
    return Object.freeze({ status: "ok", ...projectExerciseChoices(days, saved.custom_exercises), this_week: thisWeek(cycle) });
  }
  finally { client.release(); }
}

// Save the athlete's choices (the whole map; partial progress is allowed).
// Every key must be an open slot of their current programme and every value
// a real exercise or one of the athlete's own - recommended or not, nothing is
// locked out. The same exercise may fill more than one slot of a day (the
// session tracks each repeat as its own entry). The athlete's own exercises
// are saved with the choices, as the whole list.
export async function saveAthleteProgrammeExercises(userId: string, input: unknown): Promise<Readonly<Json>> {
  if (!record(input)) throw new AthleteOnboardingError("athlete_exercise_selections_invalid", 422);
  for (const key of Object.keys(input)) if (key !== "selections" && key !== "custom_exercises") fail(key, "Only exercise selections can be saved here.");
  if (!record(input.selections)) fail("selections", "Choose an exercise for each slot.");
  const incoming = input.selections as Json;
  const incomingCustom = input.custom_exercises;
  if (incomingCustom !== undefined && !Array.isArray(incomingCustom)) fail("custom_exercises", "Your own exercises must be a list.");
  const cycle = await currentTrainingCycle(userId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await account(client, userId, true);
    const declared = await currentDeclaredFields(client, userId);
    const days = declared ? programmeSlotsFor(declared) : null;
    if (!declared || !days) throw new AthleteOnboardingError("athlete_programme_not_declared", 409);
    const custom: CustomExercise[] = [];
    if (Array.isArray(incomingCustom)) {
      if (incomingCustom.length > MAX_CUSTOM_EXERCISES) fail("custom_exercises", `You can keep up to ${MAX_CUSTOM_EXERCISES} of your own exercises.`);
      for (const entry of incomingCustom) {
        const name = record(entry) ? text(entry.display_name).replace(/\s+/g, " ") : "";
        const id = customExerciseIdFor(name);
        if (!name || name.length > MAX_CUSTOM_NAME || !id) fail("custom_exercises", `Name your exercise in 1 to ${MAX_CUSTOM_NAME} characters, using letters or numbers.`);
        if (record(entry) && text(entry.exercise_id) && text(entry.exercise_id) !== id) fail("custom_exercises", `"${name}" does not match its exercise.`);
        if (!custom.some((c) => c.exercise_id === id)) custom.push({ exercise_id: id, display_name: name });
      }
    }
    else custom.push(...(await latestExerciseChoices(client, userId)).custom_exercises);
    const customIds = new Set(custom.map((c) => c.exercise_id));
    const slots = new Map<string, { day: string }>();
    for (const day of days) for (const item of day.items) if (item.kind === "slot") slots.set(item.slot_id, { day: day.day_id });
    const known = new Set(allExercises().map((e) => e.exercise_id));
    const clean: Record<string, string> = {};
    for (const [slotId, value] of Object.entries(incoming)) {
      if (!slots.has(slotId)) fail(slotId, "This slot is not part of your current programme.");
      const exerciseId = text(value);
      if (!known.has(exerciseId) && !customIds.has(exerciseId)) fail(slotId, "Choose an exercise from the list, or add your own.");
      clean[slotId] = exerciseId;
    }
    const at = new Date().toISOString();
    await append(client, userId, EXERCISE_SELECTIONS_EVENT, { selections: clean, custom_exercises: custom, saved_at_iso8601: at, schema_version: "exercise_selections_v2" }, at);
    await client.query("COMMIT");
    return Object.freeze({ status: "ok", ...projectExerciseChoices(programmeSlotsFor(declared, clean, null, cycle) as SlotListing[], custom), this_week: thisWeek(cycle) });
  }
  catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  finally { client.release(); }
}

// The athlete's saved choices for the engine (the engine validates the
// session's own slots and refuses an empty one or an unknown exercise).
// The names of the athlete's own exercises, for naming them in a session.
export async function getAthleteCustomExerciseNames(userId: string): Promise<Record<string, string>> {
  const client = await pool.connect();
  try { return Object.fromEntries((await latestExerciseChoices(client, userId)).custom_exercises.map((c) => [c.exercise_id, c.display_name])); }
  finally { client.release(); }
}

export async function getAthleteExerciseSelections(userId: string): Promise<Record<string, string>> {
  const client = await pool.connect();
  try { return await latestExerciseSelections(client, userId); }
  finally { client.release(); }
}

export async function getAthleteDeclaredActivityAndPosition(
  userId: string
): Promise<Readonly<{ activity_id: string | null; position: string | null; training_focus: readonly string[] }>> {
  const client = await pool.connect();
  try {
    const existing = state(await events(client, userId));
    const current = record(existing.current_effective_declaration)
      ? existing.current_effective_declaration : null;
    if (!current || !record(current.fields)) {
      return Object.freeze({ activity_id: null, position: null, training_focus: Object.freeze([]) });
    }
    const fieldsValue = current.fields as Json;
    const trainingFocusRaw = fieldsValue.training_focus;
    const trainingFocus = Array.isArray(trainingFocusRaw)
      ? Object.freeze(trainingFocusRaw.filter((entry): entry is string => typeof entry === "string"))
      : Object.freeze([]);
    return Object.freeze({
      activity_id: text(fieldsValue.activity_id) || null,
      position: text(fieldsValue.position) || null,
      training_focus: trainingFocus
    });
  }
  finally { client.release(); }
}
