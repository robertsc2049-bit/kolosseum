// DEV NOTE: Ported verbatim from public/app/app.js's titleCase()/formatDate()
// so migrated consent-history rendering matches the legacy output exactly.
// escapeHtml() has no equivalent here - React escapes all text content by
// default, which is the same guarantee via a safer default.

// A weight built from the athlete's last session on the lift (see
// src/api/athlete_maxes_service.ts): what to lift and why.
function progressionText(guidance: JsonRecord, intensity: JsonRecord | null): string {
  const reps = Number(guidance.reps) || 5;
  if (guidance.basis === "first_time") {
    return `First time: pick a weight you can lift for all ${reps} reps with clean technique - start lighter than you think`;
  }
  const unit = guidance.unit === "lb" ? "lb" : "kg";
  const weight = `${Number(intensity?.value)} ${unit}`;
  if (guidance.basis === "progress") return `${weight} - up ${Number(guidance.increment)} ${unit}: you made every rep last time`;
  if (guidance.basis === "easy") {
    return Number(intensity?.value) < Number(guidance.previous)
      ? `${weight} - lighter than last time: this is an easier session`
      : `${weight} - same as last time: this is an easier session`;
  }
  if (guidance.basis === "more_reps") return `${weight} - lighter than last time because there are more reps`;
  if (guidance.basis === "deload") return `${weight} - 10% lighter after two sessions short of the reps`;
  return `${weight} - same as last time: make every rep and it goes up`;
}

// A coaching relationship's state in plain words. "revoked" is how either
// side ending the coaching is stored; people call that "Ended" (walkthrough
// of 14 Dec).
export function relationshipStateLabel(value: unknown): string {
  const state = String(value ?? "").toLowerCase();
  if (state === "revoked") return "Ended";
  if (state === "invited") return "Pending";
  if (state === "expired") return "Invite expired";
  return titleCase(state || "unknown");
}

export function titleCase(value: unknown): string {
  return String(value ?? "")
    .replaceAll("_", " ")
    .replace(/\b\w/gu, (letter) => letter.toUpperCase());
}

// "in_progress" -> "In progress", "bench_press" -> "Bench press": how statuses
// and exercises are written everywhere in the app.
export function sentenceCase(value: unknown): string {
  const words = String(value ?? "").replaceAll("_", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function initials(name: unknown): string {
  const words = String(name ?? "").trim().split(/\s+/u).filter(Boolean);
  return (words.slice(0, 2).map((word) => word[0]).join("") || "K").toUpperCase();
}

// DEV NOTE: standard strength-training RPE->reps-in-reserve convention
// (Tuchscherer scale) - shown as a live hint next to the raw 1-10 RPE
// input so athletes unfamiliar with the numeric scale can anchor it to
// a concrete "how many more reps could you have done" feeling.
export function rpeReserveLabel(value: unknown): string {
  const rpe = Number(value);
  if (!Number.isFinite(rpe)) return "";
  if (rpe >= 10) return "0 reps in the tank - maximum effort";
  if (rpe === 9) return "1 rep in the tank";
  if (rpe === 8) return "2 reps in the tank";
  if (rpe === 7) return "3 reps in the tank";
  if (rpe === 6) return "4 reps in the tank";
  if (rpe === 5) return "~5 reps in the tank";
  return "very light effort";
}

// DEV NOTE: linear RPE<->reps-in-reserve conversion (rir = 10 - rpe) so a
// coach can prescribe intensity in whichever scale they think in - only
// rpe_value is ever stored, RIR is purely an alternate input/display for
// that same field, never a separate persisted value.
export function rpeToReserve(value: unknown): number {
  const rpe = Math.max(1, Math.min(10, Math.round(Number(value)) || 8));
  return 10 - rpe;
}

export function reserveToRpe(value: unknown): number {
  const rir = Math.max(0, Math.min(9, Math.round(Number(value)) || 2));
  return 10 - rir;
}

// DEV NOTE: Borg RPE scale (6-20), a well-established perceived-exertion
// scale distinct from the strength-training RPE/RIR scale above. These
// anchor phrases are independently worded, not transcribed from any
// published Borg-scale booklet - the numeric scale itself is public
// domain, specific published wording may not be.
export function borgAnchorLabel(value: unknown): string {
  const borg = Number(value);
  if (!Number.isFinite(borg)) return "";
  if (borg >= 19) return "extremely hard effort";
  if (borg >= 17) return "very hard effort";
  if (borg >= 15) return "hard effort";
  if (borg >= 13) return "somewhat hard effort";
  if (borg >= 11) return "light effort";
  if (borg >= 9) return "very light effort";
  return "extremely light effort";
}

// DEV NOTE: Modified/CR10 Borg scale (0-10, half-point steps) - a
// separate scale from classic Borg (6-20), not a fixed linear transform
// of it, so it gets its own independently-worded anchor text rather than
// a shared conversion.
export function cr10AnchorLabel(value: unknown): string {
  const cr10 = Number(value);
  if (!Number.isFinite(cr10)) return "";
  if (cr10 >= 10) return "maximal effort";
  if (cr10 >= 7) return "very hard effort";
  if (cr10 >= 4) return "somewhat hard effort";
  if (cr10 >= 2) return "light effort";
  if (cr10 > 0) return "very light effort";
  return "no effort at all";
}

export function formatDate(value: unknown): string {
  if (!value) return "Date not recorded";

  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/u.test(String(value));
  const parsed = new Date(isDateOnly ? `${value}T12:00:00.000Z` : String(value));
  if (Number.isNaN(parsed.getTime())) return "Date not recorded";

  return new Intl.DateTimeFormat(
    "en-GB",
    isDateOnly
      ? { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }
      : { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }
  ).format(parsed);
}

// DEV NOTE: ported verbatim from public/app/app.js's BODY_METRIC_TYPE_LABELS
// - shared here once it was needed by a second migrated panel
// (AthleteProgressInsightsPanel, then AthleteGoalsPanel) to avoid two copies
// of this lookup table drifting apart.
export const BODY_METRIC_TYPE_LABELS: Record<string, string> = {
  waist_circumference_cm: "Waist",
  chest_circumference_cm: "Chest",
  arm_circumference_cm: "Arm",
  thigh_circumference_cm: "Thigh",
  hip_circumference_cm: "Hip",
  body_fat_percentage: "Body fat",
  body_weight_kg: "Body weight",
  calories_kcal: "Calories",
  protein_g: "Protein",
  carbs_g: "Carbs",
  fat_g: "Fat"
};

// DEV NOTE: nutrition entries are body_metric_entry records with one of
// these metric_type values - there is no separate nutrition record type or
// route (see app.js's identically-named NUTRITION_METRIC_TYPES constant).
export const NUTRITION_METRIC_TYPES = ["calories_kcal", "protein_g", "carbs_g", "fat_g"];

export const METRIC_UNIT_SUFFIX: Record<string, string> = {
  calories_kcal: " kcal",
  protein_g: "g",
  carbs_g: "g",
  fat_g: "g"
};

// DEV NOTE: ported verbatim from public/app/app.js's formatAttachmentSize()
// - fixes the same "phantom field" bug class as #884: byte_size was always
// computed and returned by the backend but never actually shown to the user.
export function formatAttachmentSize(bytes: unknown): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// DEV NOTE: ported verbatim from public/app/app.js's countdownLabel() -
// extracted here once a third migrated panel needed the identical
// function (AthleteHistoryPanels.tsx and CoachOverviewEventsPanel.tsx
// each carried their own copy first; this is the "Rule of Three" moment
// to stop duplicating it).
function todayDateOnly(): string {
  return new Date().toISOString().slice(0, 10);
}

function dateOnlyEpochDay(value: unknown): number | null {
  const text = String(value ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return null;
  const parsed = Date.parse(`${text}T00:00:00.000Z`);
  return Number.isFinite(parsed) ? Math.floor(parsed / 86400000) : null;
}

export function countdownLabel(eventDate: unknown, fromDate: string = todayDateOnly()): string {
  const from = dateOnlyEpochDay(fromDate);
  const to = dateOnlyEpochDay(eventDate);
  if (from === null || to === null) return "Set dates";
  const days = to - from;
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ago`;
  if (days === 0) return "Today";
  const weeks = Math.floor(days / 7);
  const remainder = days % 7;
  return weeks > 0 ? `${weeks}w ${remainder}d` : `${days} day${days === 1 ? "" : "s"}`;
}

// DEV NOTE: ported verbatim from public/app/app.js's strengthSourceLabel() -
// extracted here once a third migrated panel (AthleteTodayPanel) needed the
// identical lookup; AthleteHistoryPanels.tsx carried its own private copy
// first (Rule of Three, same as countdownLabel above).
export function strengthSourceLabel(sourceType: unknown): string {
  if (sourceType === "estimated_1rm") return "Estimated 1RM";
  if (sourceType === "training_max") return "Training max";
  return "Tested 1RM";
}

type JsonRecord = Record<string, unknown>;

// Rest in minutes and seconds, the way a rest timer shows it: "0:45",
// "1:30", "3:00", "3:30". The same on every coach and athlete screen and
// print sheet (only the coach's input box is in seconds).
export function restDuration(seconds: number | null | undefined): string {
  const value = Math.round(Number(seconds));
  if (!Number.isFinite(value) || value <= 0) return "";
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}

// What a coach types for a rest, in seconds: "1:30" (minutes:seconds),
// "3" (a small bare number is minutes - 3:00) or "90" (a larger one is
// seconds - 1:30). Null when it isn't a rest from 0:00 to 15:00.
export const MAX_REST_SECONDS = 900;
export function parseRest(input: string): number | null {
  const text = input.trim().replace(/\s*(min|m|s|sec)$/iu, "");
  let seconds: number;
  const clock = /^(\d{1,2}):([0-5]\d)$/u.exec(text);
  if (clock) seconds = Number(clock[1]) * 60 + Number(clock[2]);
  else if (/^\d+(\.5)?$/u.test(text)) seconds = Number(text) <= 15 ? Math.round(Number(text) * 60) : Number(text);
  else return null;
  return seconds >= 0 && seconds <= MAX_REST_SECONDS ? seconds : null;
}

export function restLabel(seconds: number | null | undefined): string {
  const duration = restDuration(seconds);
  return duration ? `${duration} rest` : "";
}

// DEV NOTE: ported verbatim from public/app/app.js's exerciseName()/
// exerciseDetails() for FULL-UI-15C session execution
// (AthleteSessionExecutionPanel.tsx) - the exact same prescription-display
// rules the coach template builder and athlete session view have always
// shared, so they live here rather than duplicated a third time.
// Back after a break on a programme, on Today and the session screen. True all
// that week - before the first session back and after it - so it never says
// how long ago the last session was.
export function programmeReentryNote(reentry: JsonRecord): string {
  return `Welcome back - this is your first week back after ${Number(reentry.gap_days)} days away, so this week's sessions are lighter: fewer sets and less weight. Your programme picks up where you left off.`;
}

export function exerciseName(exercise: JsonRecord | null | undefined): string {
  return String(exercise?.display_name ?? exercise?.exercise_name ?? exercise?.exercise_id ?? exercise?.item_id ?? "Exercise");
}

const TIMED_GROUP_TYPES = new Set(["amrap", "emom", "for_time"]);

// DEV NOTE: an AMRAP/EMOM/for-time member's own sets/rest_seconds are
// placeholders (phase6 emits "1 sets"/"0s rest") - the group's cap/rounds
// govern the work, so the per-exercise line leaves them out.
export function isTimedGroupMember(exercise: JsonRecord | null | undefined): boolean {
  return Boolean(exercise?.group_id) && TIMED_GROUP_TYPES.has(String(exercise?.group_type ?? ""));
}

export function shortDurationLabel(seconds: number): string {
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60}s`;
}

// DEV NOTE: one compact label per timed group - "AMRAP 12 min",
// "EMOM 10 × 60s", "For time, 15 min cap". Accepts either a planned
// exercise's group_* fields or a GROUP_WORKOUT step's time_cap_seconds/
// round_seconds/total_rounds (session_state_read_model.ts's
// deriveCurrentStepFromRemaining()). Falls back to the bare type name when
// the coach declared no timing.
export function groupTimingLabel(source: JsonRecord | null | undefined): string {
  const groupType = String(source?.group_type ?? "");
  const capSeconds = Number(source?.group_time_cap_seconds ?? source?.time_cap_seconds ?? 0);
  const roundSeconds = Number(source?.group_round_seconds ?? source?.round_seconds ?? 0);
  const totalRounds = Number(source?.group_total_rounds ?? source?.total_rounds ?? 0);

  if (groupType === "amrap") return capSeconds > 0 ? `AMRAP ${shortDurationLabel(capSeconds)}` : "AMRAP";
  if (groupType === "for_time") {
    const forTime = totalRounds > 1 ? `${totalRounds} rounds for time` : "For time";
    return capSeconds > 0 ? `${forTime}, ${shortDurationLabel(capSeconds)} cap` : forTime;
  }
  if (groupType === "emom") {
    if (totalRounds > 0 && roundSeconds > 0) return `EMOM ${totalRounds} × ${roundSeconds}s`;
    return "EMOM";
  }
  // A pro's contrast pair: the heavy set, a short rest, then the jump.
  if (groupType === "superset" && String(source?.group_id ?? "").startsWith("contrast_")) return "Contrast pair: heavy set, rest 30 s, then the jumps";
  return titleCase(groupType);
}

// Set by set, as the athlete reads it: "5 × 40 kg · 4 × 47.5 kg · 2 × 3 ×
// 55 kg · 5 × 3+ × 60 kg" - each set's reps and weight (never the % behind
// it), the same sets in a row grouped. null when the exercise isn't set by set.
export function setTargetsText(exercise: JsonRecord | null | undefined): string | null {
  const targets = Array.isArray(exercise?.set_targets) ? (exercise?.set_targets as JsonRecord[]) : [];
  if (!targets.length) return null;
  const loadText = (target: JsonRecord): string => {
    const resolved = target.resolved_load && typeof target.resolved_load === "object" ? target.resolved_load as JsonRecord : null;
    const intensity = target.intensity && typeof target.intensity === "object" ? target.intensity as JsonRecord : null;
    if (resolved && Number.isFinite(Number(resolved.value))) return `${Number(resolved.value)} ${resolved.unit === "lb" ? "lb" : "kg"}`;
    if (intensity?.type === "load" && Number.isFinite(Number(intensity.value))) return `${Number(intensity.value)} ${intensity.unit === "lb" ? "lb" : "kg"}`;
    if (intensity?.type === "rpe" && Number.isFinite(Number(intensity.value))) return `RPE ${Number(intensity.value)}`;
    if (intensity?.type === "bodyweight") return "bodyweight";
    return "a weight you choose";
  };
  const parts: { count: number; reps: string; load: string }[] = [];
  for (const target of targets) {
    const reps = `${Number(target.reps)}${target.amrap === true ? "+" : ""}`;
    const load = loadText(target);
    const last = parts[parts.length - 1];
    if (last && last.reps === reps && last.load === load) last.count += 1;
    else parts.push({ count: 1, reps, load });
  }
  return parts.map((part) => `${part.count > 1 ? `${part.count} × ` : ""}${part.reps} × ${part.load}`).join(" · ");
}

export function exerciseDetails(exercise: JsonRecord | null | undefined): string[] {
  const details: string[] = [];
  const bySet = setTargetsText(exercise);
  if (bySet) {
    details.push(bySet);
    const setTempo = String(exercise?.tempo ?? "");
    if (setTempo) details.push(`Tempo ${setTempo}`);
    if (Number.isInteger(exercise?.rest_seconds) && Number(exercise?.rest_seconds) > 0) details.push(restLabel(Number(exercise?.rest_seconds)));
    return details;
  }
  const timedGroupMember = isTimedGroupMember(exercise);

  const setRange = exercise?.set_range && typeof exercise.set_range === "object" ? exercise.set_range as JsonRecord : null;
  if (Number.isInteger(setRange?.minimum) && Number.isInteger(setRange?.maximum) && !timedGroupMember) {
    details.push(`${setRange?.minimum}–${setRange?.maximum} sets`);
  }
  else if (Number.isInteger(exercise?.sets) && !timedGroupMember) {
    details.push(`${exercise?.sets} ${exercise?.sets === 1 ? "set" : "sets"}`);
  }

  const repRange = exercise?.rep_range && typeof exercise.rep_range === "object" ? exercise.rep_range as JsonRecord : null;
  const durationRange = exercise?.duration_range && typeof exercise.duration_range === "object" ? exercise.duration_range as JsonRecord : null;
  const distanceRange = exercise?.distance_range && typeof exercise.distance_range === "object" ? exercise.distance_range as JsonRecord : null;

  if (Number.isInteger(repRange?.minimum) && Number.isInteger(repRange?.maximum)) {
    details.push(`${repRange?.minimum}–${repRange?.maximum} reps`);
  }
  else if (Number.isInteger(durationRange?.minimum) && Number.isInteger(durationRange?.maximum)) {
    details.push(`${durationText(Number(durationRange?.minimum))}–${durationText(Number(durationRange?.maximum))}`);
  }
  else if (Number.isInteger(exercise?.duration_seconds)) {
    details.push(durationText(Number(exercise?.duration_seconds)));
  }
  else if (Number.isFinite(distanceRange?.minimum) && Number.isFinite(distanceRange?.maximum)) {
    const unit = exercise?.distance_unit === "feet" ? "ft" : "m";
    details.push(`${distanceRange?.minimum}–${distanceRange?.maximum}${unit}`);
  }
  else if (Number.isFinite(exercise?.distance_value)) {
    const unit = exercise?.distance_unit === "feet" ? "ft" : "m";
    details.push(`${exercise?.distance_value}${unit}`);
  }
  else if (Number.isInteger(exercise?.reps)) {
    details.push(`${exercise?.reps} reps`);
  }

  const tempo = String(exercise?.tempo ?? "");
  if (tempo) details.push(`Tempo ${tempo}`);

  const intensity = exercise?.intensity && typeof exercise.intensity === "object" ? exercise.intensity as JsonRecord : null;
  const guidance = exercise?.load_guidance && typeof exercise.load_guidance === "object" ? exercise.load_guidance as JsonRecord : null;

  if (guidance?.type === "progression") {
    details.push(progressionText(guidance, intensity));
  }
  else if (intensity?.type === "percent_1rm" && Number.isFinite(Number(intensity.value))) {
    const resolved = exercise?.resolved_load && typeof exercise.resolved_load === "object" ? exercise.resolved_load as JsonRecord : null;

    if (resolved && Number.isFinite(Number(resolved.value))) {
      const unit = resolved.unit === "lb" ? "lb" : "kg";
      // The weight only - not the % of max behind it (the coach's design),
      // nor the max itself, from which the % is one division away.
      details.push(Number(resolved.maximum_value) > Number(resolved.value)
        ? `${Number(resolved.value)}–${Number(resolved.maximum_value)} ${unit}`
        : `${Number(resolved.value)} ${unit}`);

    }
    else if (exercise?.load_guidance && typeof exercise.load_guidance === "object" && Number.isFinite(Number((exercise.load_guidance as JsonRecord).value))) {
      // No max recorded for this lift: an effort target instead of a bare percentage.
      details.push(`No max recorded - choose a weight at about RPE ${Number((exercise.load_guidance as JsonRecord).value)}`);
    }
    else {
      details.push("No max recorded for this lift yet - choose a weight you can lift for every rep with good form");
    }
  }
  else if (intensity?.type === "load" && Number.isFinite(Number(intensity.value))) {
    const unit = intensity.unit === "lb" ? "lb" : "kg";
    details.push(Number(intensity.maximum) > Number(intensity.value) ? `${Number(intensity.value)}–${Number(intensity.maximum)} ${unit}` : `${Number(intensity.value)} ${unit}`);
  }
  else if (intensity?.type === "bodyweight") {
    details.push("Bodyweight");
  }
  else if (intensity?.type === "rpe" && Number.isFinite(Number(intensity.value))) {
    // An effort target with a weight to start at (last time's, or from the max).
    const start = exercise?.starting_load && typeof exercise.starting_load === "object" ? exercise.starting_load as JsonRecord : null;
    details.push(start && Number.isFinite(Number(start.value))
      ? `RPE ${Number(intensity.value)} · start around ${Number(start.value)} ${start.unit === "lb" ? "lb" : "kg"} (${start.basis === "easy" ? "lighter than last time" : start.basis === "more_reps" ? "lighter than last time for more reps" : start.basis === "last_session" ? "last time" : "from your max"})`
      : `RPE ${Number(intensity.value)}`);
  }
  else if (intensity?.type === "borg" && Number.isFinite(Number(intensity.value))) {
    details.push(`Borg ${Number(intensity.value)}`);
  }
  else if (intensity?.type === "cr10" && Number.isFinite(Number(intensity.value))) {
    details.push(`CR10 ${Number(intensity.value)}`);
  }

  if (Number.isInteger(exercise?.rest_seconds) && Number(exercise?.rest_seconds) > 0 && !timedGroupMember) {
    details.push(restLabel(Number(exercise?.rest_seconds)));
  }

  return details;
}

// A timed dose: "30s", "20 min", "1:30" - a plank, an interval or a
// steady row alike (never "Hold 1200s").
export function durationText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 60) return `${seconds}s`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
