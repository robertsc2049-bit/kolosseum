// DEV NOTE: FULL-UI-03C athlete onboarding transport (React port). Ported
// from public/app/athlete_onboarding_ui.js's request()/loadAthleteOnboardingState/
// saveAthleteOnboardingDraft/confirmAthleteOnboarding/
// updateAthleteOnboardingPreferences - that file keeps its own copy of
// loadAthleteOnboardingState (and the request()/stored() helpers it needs)
// since resolveAthleteOnboardingGate() there must stay importable by
// route_bootstrap.js as plain JS, independent of this React bundle.

import { type JsonRecord, request } from "./transport";

export function loadAthleteOnboardingState(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/");
}

export function saveAthleteOnboardingDraft(input: JsonRecord, csrfToken: string): Promise<JsonRecord> {
  return request("PATCH", "/account/onboarding/draft", input, csrfToken);
}

export function confirmAthleteOnboarding(csrfToken: string): Promise<JsonRecord> {
  return request("POST", "/account/onboarding/confirm", { review_confirmed: true }, csrfToken);
}

export function updateAthleteOnboardingPreferences(input: JsonRecord, csrfToken: string): Promise<JsonRecord> {
  return request("PATCH", "/account/onboarding/preferences", input, csrfToken);
}

// After coaching ends: carry on training without a coach.
export function trainOnMyOwn(csrfToken: string): Promise<JsonRecord> {
  return request("POST", "/account/onboarding/train-on-my-own", {}, csrfToken);
}

// Fired after the athlete saves their week, weights or kit, so the setup
// guide's ticks follow at once (walkthrough of 14 Dec: it stayed at 0 of 3
// until a reload).
export const TRAINING_SETUP_CHANGED_EVENT = "kolosseum:training-setup-changed";

function setupChanged(result: JsonRecord): JsonRecord {
  globalThis.document?.dispatchEvent?.(new CustomEvent(TRAINING_SETUP_CHANGED_EVENT));
  return result;
}

// Fired when "who sets your sessions" changes, so always-mounted panels
// (My training, the setup guide) reload rather than wait for a sign-in.
export const TRAINING_SCOPE_CHANGED_EVENT = "kolosseum:training-scope-changed";

export function loadActivityChangeState(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/activity-change");
}

export function requestActivityChange(input: JsonRecord, csrfToken: string): Promise<JsonRecord> {
  return request("PATCH", "/account/onboarding/activity", input, csrfToken);
}

export function respondToActivityChangeProposal(input: JsonRecord, csrfToken: string): Promise<JsonRecord> {
  return request("POST", "/account/onboarding/activity-proposal-response", input, csrfToken);
}

export function cancelActivityChange(requestId: string, csrfToken: string): Promise<JsonRecord> {
  return request("POST", "/account/onboarding/activity-proposal-cancel", { request_id: requestId }, csrfToken);
}

// The athlete's programme: fixed exercises, open slots (with what may fill
// each) and their current choices.
export function loadProgrammeExercises(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/exercises");
}

export type CustomExercise = { exercise_id: string; display_name: string };

export function saveProgrammeExercises(selections: Record<string, string>, customExercises: CustomExercise[], csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/exercises", { selections, custom_exercises: customExercises }, csrfToken);
}

// Pain carry-forward: open pain flags and the "how is it now?" check-in the
// athlete answers before a session that loads the same area.
export function loadPainFlags(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/pain-flags");
}

export function savePainCheckIn(
  input: { flag_key: string; status: "pain_free" | "still_sore"; plan?: "swap" | "skip" },
  csrfToken: string
): Promise<JsonRecord> {
  return request("POST", "/account/onboarding/pain-flags/check-in", input, csrfToken);
}

// Today's optional readiness check-in (sleep, soreness, stress; 1 poor - 5 great).
export function loadReadiness(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/readiness");
}

export function saveReadiness(input: { sleep: number; soreness: number; stress: number; fatigue?: number; mood?: number; resting_hr?: number; hrv_ms?: number }, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/readiness", input, csrfToken);
}

// A self-directed athlete's own choice: does a low check-in lighten their sessions?
export function saveOwnLightening(enabled: boolean, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/readiness/lightening", { enabled }, csrfToken);
}

// A self-coached athlete's own choice: does a break make their first week back lighter?
export function loadBreakAdjustment(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/break-adjustment");
}

export function saveBreakAdjustment(enabled: boolean, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/break-adjustment", { enabled }, csrfToken);
}

// Medical stand-down (e.g. after a head injury).
export function loadStandDown(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/stand-down");
}

export function recordStandDown(input: { reason: "head_injury" | "medical"; until_date: string }, csrfToken: string): Promise<JsonRecord> {
  return request("POST", "/account/onboarding/stand-down", input, csrfToken);
}

export function endStandDown(csrfToken: string): Promise<JsonRecord> {
  return request("POST", "/account/onboarding/stand-down/end", { cleared_by_medical_professional: true }, csrfToken);
}

// The equipment a self-directed athlete has (a full gym until they say).
export function loadAthleteEquipment(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/equipment");
}

export function saveAthleteEquipment(input: { full_gym: true } | { available_equipment: string[] }, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/equipment", input, csrfToken).then(setupChanged);
}

// Ask a coach a gym has confirmed to coach them.
export function requestCoaching(coachGymId: string, note: string, csrfToken: string): Promise<JsonRecord> {
  return request("POST", "/account/onboarding/coaching-requests", { coach_gym_id: coachGymId, ...(note ? { note } : {}) }, csrfToken);
}

// Ask the coach whose share link they followed to coach them.
export function requestCoachingViaLink(slug: string, note: string, csrfToken: string): Promise<JsonRecord> {
  return request("POST", "/account/onboarding/coaching-requests", { coach_link: slug, ...(note ? { note } : {}) }, csrfToken);
}

// The requests the athlete has sent and where each stands.
export function loadMyCoachingRequests(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/coaching-requests");
}

export function withdrawCoachingRequest(requestId: string, csrfToken: string): Promise<JsonRecord> {
  return request("POST", `/account/onboarding/coaching-requests/${encodeURIComponent(requestId)}/withdraw`, {}, csrfToken);
}

// Listed gyms by name or area, and the athlete's gyms (up to 3) with their main gym.
export function searchGyms(query: string): Promise<JsonRecord> {
  return request("GET", `/account/onboarding/gyms/search?q=${encodeURIComponent(query)}`);
}

export function saveAthleteGyms(input: { gym_org_ids: string[]; main_org_id: string | null }, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/gyms", input, csrfToken);
}

// The athlete's match week: usual match/race/key-session days plus one-off fixtures.
// A fighter's weight class: fight-camp loading in the 4 weeks before a fight.
export function loadWeightClass(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/weight-class");
}

export function saveWeightClass(input: { competes_at_weight_class: boolean; weight_class_kg: number | null }, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/weight-class", input, csrfToken);
}

export function loadMatchWeek(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/match-week");
}

export function saveMatchWeek(input: { match_days: string[]; fixtures: Array<{ date: string; label: string }> }, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/match-week", input, csrfToken);
}

// A self-directed athlete's own maxes, so "% of 1RM" work becomes a weight.
export function loadAthleteMaxes(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/maxes");
}

export function saveAthleteMaxes(input: { preferred_weight_unit: "kg" | "lb"; maxes: JsonRecord[]; loading_method?: "progression" | "percent_1rm" | "rpe" }, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/maxes", input, csrfToken).then(setupChanged);
}

// Kolosseum programmes that suit the athlete, and the one they're running.
export function loadAthleteProgrammes(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/programmes");
}

// Start a programme (its listing id), or stop the current one (null).
export function setAthleteProgramme(listingId: string | null, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/programme", { listing_id: listingId }, csrfToken);
}

// A self-coached athlete's own training week (days, exercises, sets and reps).
export function loadTrainingWeek(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/training-week");
}
export function saveTrainingWeek(input: { days: { items: { exercise_id: string; sets: number; reps: number; dose?: Record<string, unknown> }[] }[]; lighter_every_fourth: boolean }, csrfToken: string): Promise<JsonRecord> {
  return request("PUT", "/account/onboarding/training-week", input, csrfToken).then(setupChanged);
}

// The athlete's whole current programme, block by block (read-only).
export function loadAthleteMyProgramme(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/my-programme");
}

// Blocks the athlete has finished, newest first.
export function loadBlockAwards(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/block-awards");
}

// Programmes coaches have given the athlete (src/api/programme_grant_service.ts).
export function loadProgrammeGrants(): Promise<JsonRecord> {
  return request("GET", "/account/onboarding/programme-grants");
}

// Accept and start a given programme, or start an owned one again.
export function startProgrammeGrant(grantId: string, csrfToken: string): Promise<JsonRecord> {
  return request("POST", `/account/onboarding/programme-grants/${encodeURIComponent(grantId)}/start`, {}, csrfToken);
}

export function declineProgrammeGrant(grantId: string, csrfToken: string): Promise<JsonRecord> {
  return request("POST", `/account/onboarding/programme-grants/${encodeURIComponent(grantId)}/decline`, {}, csrfToken);
}

// A starter week to edit in My training - quick build's exercises for the
// athlete's sport, level and equipment. Nothing is saved.
export function loadStarterTrainingWeek(days: number): Promise<JsonRecord> {
  return request("GET", `/account/onboarding/training-week/starter?days=${encodeURIComponent(String(days))}`);
}
