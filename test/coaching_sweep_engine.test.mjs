// Coaching sweep: generate a session for every sport, level, position or
// competition format, phase, days-per-week and day, and hold each one to the
// rules the hostile coach reviews (2026-12) enforced one case at a time.
// A fix that breaks a rule somewhere nobody pinned a test fails here.
//
// Two heavy squats or pulls in one session is sometimes the plan (a
// powerlifter's full-power day, a forward's one-day week). Those sessions are
// listed in test/fixtures/coaching_sweep/two_heavy_accepted.json. A new one
// fails; one that no longer happens fails too, so the list shrinks with fixes.
//
// Each week's sessions are also held together: no lift is singled at 90%+ on
// two days of a peak week, no week has three heavy pull days, and a taper
// week has at most two heavy squat or pull days.
//
// The week of a meet (peak week 4) stays at or under 80% and RPE 7.
//
// Taper and transition weeks plan two sessions; any other day the athlete
// trains is a recovery session: at most 4 exercises of 2 easy sets.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";
import { cycleModelFor, MACRO_PHASES_BY_MODEL } from "../dist/engine/src/phases/phase4/periodisation.js";

const PROGRAMS = JSON.parse(fs.readFileSync("registries/program/program.registry.json", "utf8")).entries;
const ACCEPTED_PATH = "test/fixtures/coaching_sweep/two_heavy_accepted.json";
const ACCEPTED = JSON.parse(fs.readFileSync(ACCEPTED_PATH, "utf8"));

const OVERLOAD_PULLS = new Set(["snatch_pull", "clean_pull", "snatch_grip_deadlift", "rack_pull", "block_pull", "partial_deadlift"]);
const REACTIVE = new Set(["depth_jump", "hurdle_hop", "repeated_broad_jump", "lateral_bound", "pogo_jump", "drop_jump", "bounding"]);
const HEAVY = new Set(["back_squat", "front_squat", "zercher_squat", "pin_squat", "paused_back_squat", "box_squat", "safety_bar_squat",
  "deadlift", "sumo_deadlift", "deficit_deadlift", "trap_bar_deadlift", "axle_deadlift", "rack_pull"]);
const GENERAL_PREP = new Set(["off_season", "accumulation", "base"]);
const base = (id) => id.replace(/__r[0-9]+$/u, "");
const dose = (x) => `${x.exercise_id} ${x.sets}x${x.reps} @${x.intensity.type === "rpe" ? "RPE " : ""}${x.intensity.value}${x.intensity.type === "percent_1rm" ? "%" : ""}`;

function* sessions() {
  for (const entry of PROGRAMS) {
    const activity = entry.activity_id;
    const variants = [null, ...Object.keys(entry.role_variants ?? {}).map((r) => ["role", r]), ...Object.keys(entry.event_variants ?? {}).map((e) => ["event", e])];
    for (const level of ["beginner", "amateur", "pro"]) for (const variant of variants) for (const phase of MACRO_PHASES_BY_MODEL[cycleModelFor(activity)]) {
      for (const week of [1, 3, 4]) for (const days of [1, 2, 3, 4, 5, 6]) for (let slot = 0; slot < days; slot++) {
        const input = { activity_id: activity, experience_level: level, training_cycle: { macro_phase: phase, meso_week: week, days_per_week: days, session_slot: slot } };
        if (variant?.[0] === "role") input.sport_role_id = `${activity}__${variant[1]}`;
        if (variant?.[0] === "event") input.competition_event = variant[1];
        const where = `${activity}/${variant?.[1] ?? "-"}/${level}/${phase}/d${days}s${slot}`;
        const weekKey = `${activity}/${variant?.[1] ?? "-"}/${level}/${phase}/w${week}/${days} days`;
        yield { where, weekKey, week, level, phase, slot, result: phase4AssembleProgram(input, { constraints: { constraints_version: "1.0.0" } }) };
      }
    }
  }
}

function breaches({ level, phase, week, items }) {
  const out = [];
  // The week of a meet: nothing over 80% or RPE 7 but the overload pulls.
  if (phase === "peak" && week === 4) for (const x of items) {
    if (OVERLOAD_PULLS.has(base(x.exercise_id))) continue;
    if ((x.intensity.type === "percent_1rm" && x.intensity.value > 80) || (x.intensity.type === "rpe" && x.intensity.value > 7)) out.push(`${dose(x)}: over 80% or RPE 7 in the week of a meet`);
  }
  if (items.length === 0) out.push("empty session");
  const seen = new Set();
  for (const x of items) {
    const id = base(x.exercise_id);
    const { type, value } = x.intensity;
    if (seen.has(x.exercise_id)) out.push(`${x.exercise_id} twice`);
    seen.add(x.exercise_id);
    if (x.sets < 1 || x.reps < 1 || x.sets > 8) out.push(`${dose(x)}: sets must be 1-8 and reps at least 1`);
    if (type === "percent_1rm") {
      if (level === "beginner") out.push(`${dose(x)}: beginners never get a percentage`);
      if (value > (OVERLOAD_PULLS.has(id) ? 120 : 95)) out.push(`${dose(x)}: over the ceiling`);
      if (!OVERLOAD_PULLS.has(id) && value >= 80 && x.sets * x.reps > 25) out.push(`${dose(x)}: more than 25 reps at 80%+`);
      if (!OVERLOAD_PULLS.has(id) && value >= 90 && x.reps > 3) out.push(`${dose(x)}: more than 3 reps at 90%+`);
    }
    if (type === "rpe") {
      if (value > 9) out.push(`${dose(x)}: over RPE 9`);
      if (level === "beginner" && value > 7) out.push(`${dose(x)}: beginners stay at RPE 7 or under`);
      if (phase === "specific" && value > 8 && !(x.group_type && x.group_type !== "superset")) out.push(`${dose(x)}: over RPE 8 in the block before a race or fight`);
      if ((phase === "taper" || phase === "transition") && value > 8) out.push(`${dose(x)}: over RPE 8 in a taper or transition`);
      if ((phase === "intensification" || phase === "peak") && value >= 9 && x.reps >= 5 && (x.sets > 4 || x.reps > 5)) out.push(`${dose(x)}: RPE 9 sets of 5+ are capped at 4x5`);
      if (GENERAL_PREP.has(phase) && HEAVY.has(id) && x.sets * x.reps > 32) out.push(`${dose(x)}: more than 32 reps of a heavy lift in general prep`);
    }
    if (level === "beginner" && REACTIVE.has(id)) out.push(`${x.exercise_id}: no reactive jumps for beginners`);
  }
  const supersets = new Map();
  for (const x of items) if (x.group_type === "superset") supersets.set(x.group_id, [...(supersets.get(x.group_id) ?? []), x]);
  for (const group of supersets.values()) if (new Set(group.map((x) => x.sets)).size > 1) out.push(`superset sets differ: ${group.map(dose).join(" / ")}`);
  return out;
}

const HEAVY_PULLS = new Set(["deadlift", "sumo_deadlift", "deficit_deadlift", "trap_bar_deadlift", "axle_deadlift", "rack_pull", "paused_deadlift", "block_pull"]);
const isHard = (x) => (x.intensity.type === "percent_1rm" && x.intensity.value >= 80) || (x.intensity.type === "rpe" && x.intensity.value >= 8);

function weekBreaches(phase, level, week) {
  const out = [];
  if (level === "beginner") return out;
  const days = (test) => week.filter((items) => items.some(test)).length;
  const pullDays = days((x) => HEAVY_PULLS.has(base(x.exercise_id)) && isHard(x));
  if (pullDays > 2) out.push(`${pullDays} heavy pull days`);
  if (phase === "taper") {
    const lowerDays = days((x) => (HEAVY.has(base(x.exercise_id)) || HEAVY_PULLS.has(base(x.exercise_id))) && isHard(x));
    if (lowerDays > 2) out.push(`${lowerDays} heavy squat or pull days in a taper week`);
  }
  if (phase === "peak") {
    const singles = new Map();
    for (const items of week) for (const x of items) if (x.reps === 1 && x.intensity.type === "percent_1rm" && x.intensity.value >= 90) singles.set(x.exercise_id, (singles.get(x.exercise_id) ?? 0) + 1);
    for (const [id, n] of singles) if (n > 1) out.push(`${id} singled at 90%+ on ${n} days`);
  }
  return out;
}

function recoveryBreaches(phase, slot, cycle, items) {
  const out = [];
  if ((phase === "taper" || phase === "transition") && slot >= 2 && cycle?.recovery_session !== true) out.push("a third session in a taper or transition week is not a recovery session");
  if (cycle?.recovery_session !== true) return out;
  if (items.length > 4) out.push(`recovery session has ${items.length} exercises`);
  for (const x of items) {
    if (x.sets > 2 || (x.intensity.type === "rpe" && x.intensity.value > 6) || (x.intensity.type === "percent_1rm" && x.intensity.value > 65)) out.push(`recovery session: ${dose(x)}`);
  }
  return out;
}

const twoHeavy = (items) => items.filter((x) => HEAVY.has(base(x.exercise_id))
  && ((x.intensity.type === "percent_1rm" && x.intensity.value >= 75) || (x.intensity.type === "rpe" && x.intensity.value >= 8))).length > 1;

test("every sport, level, position, phase and week passes the coaching rules", () => {
  const failures = [];
  const heavyPairs = new Set();
  const weeks = new Map();
  let count = 0;
  for (const { where, weekKey, week, level, phase, slot, result } of sessions()) {
    count++;
    if (!result.ok) { failures.push(`${where} w${week}: did not assemble ${JSON.stringify(result.failure_token ?? result).slice(0, 160)}`); continue; }
    const items = result.program.planned_items;
    if (!weeks.has(weekKey)) weeks.set(weekKey, { phase, level, days: [] });
    weeks.get(weekKey).days.push(items);
    for (const b of breaches({ level, phase, week, items })) failures.push(`${where} w${week}: ${b}`);
    for (const b of recoveryBreaches(phase, slot, result.program.training_cycle, items)) failures.push(`${where} w${week}: ${b}`);
    if (twoHeavy(items)) heavyPairs.add(where);
  }
  for (const [key, { phase, level, days }] of weeks) for (const b of weekBreaches(phase, level, days)) failures.push(`${key}: ${b}`);
  assert.ok(count > 20000, `generated ${count} sessions`);
  assert.deepEqual(failures.slice(0, 40), [], `${failures.length} breaches`);

  const accepted = new Set(ACCEPTED);
  const added = [...heavyPairs].filter((k) => !accepted.has(k)).sort();
  const gone = ACCEPTED.filter((k) => !heavyPairs.has(k));
  assert.deepEqual(added, [], `new sessions with two heavy squats or pulls; fix them, or add them to ${ACCEPTED_PATH} if a coach would plan it`);
  assert.deepEqual(gone, [], `these no longer have two heavy squats or pulls; remove them from ${ACCEPTED_PATH}`);
});

// Walkthrough of 14 Dec: a beginner powerlifter's week opened with paused
// bench, a paused squat, Spoto press and close-grip bench. A beginner learns
// the plain lifts first, whatever their event.
test("a beginner powerlifter's plans use plain lifts, not variations for experienced lifters", () => {
  const ADVANCED = /^(paused_|spoto_press$|pin_|close_grip_bench_press$|deficit_deadlift$|block_pull$|board_press$)/u;
  const pl = PROGRAMS.find((entry) => entry.activity_id === "powerlifting");
  const plans = [["full power", pl], ...Object.entries(pl.event_variants ?? {})];
  for (const [event, plan] of plans) {
    const beginner = plan.level_variants?.beginner;
    assert.ok(beginner, `${event} has a beginner plan`);
    const ids = [...(beginner.exercise_eligibility ?? []), ...(beginner.microcycle ?? []).flatMap((day) => day.exercise_eligibility)];
    assert.deepEqual(ids.filter((id) => ADVANCED.test(id)), [], `${event}: beginner plan uses only plain lifts`);
  }
  // Amateurs keep their competition-specific variations.
  assert.ok(JSON.stringify([pl.exercise_eligibility, pl.microcycle]).includes("paused_bench_press"));
});
