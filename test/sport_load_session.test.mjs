// The gym fits around the sport: the day after a match a self-directed
// winger gets no jumps and lighter legs; after 250 jumps at volleyball
// practice, no plyometrics; an ordinary week changes nothing. Fast bowlers'
// and jumpers' counts show in the coach's load table, with spikes flagged.
import assert from "node:assert/strict";
import test from "node:test";

import { applySportLoad, sportLoadNote, sportLoadToday } from "../dist/src/api/sport_load_session.js";
import { analyseAthlete, findings } from "../dist/src/api/coach_analysis_metrics.js";

const TODAY = "2026-10-18";
const day = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const PATTERN = { countermovement_jump: "jump_vertical", drop_to_stick: "jump_vertical", trap_bar_deadlift: "hinge", split_squat: "lunge", bench_press: "horizontal_push" };
const session = [
  { exercise_id: "countermovement_jump", sets: 4, reps: 3, intensity: { type: "bodyweight" } },
  { exercise_id: "drop_to_stick", sets: 3, reps: 4, intensity: { type: "bodyweight" } },
  { exercise_id: "trap_bar_deadlift", sets: 4, reps: 4, intensity: { type: "percent_1rm", value: 80 } },
  { exercise_id: "split_squat", sets: 3, reps: 6, intensity: { type: "rpe", value: 8 } },
  { exercise_id: "bench_press", sets: 4, reps: 5, intensity: { type: "percent_1rm", value: 78 } }
];
const practice = (n, extra = {}) => ({ date: day(n), kind: "practice", minutes: 75, srpe: 5, ...extra });

test("the day after a match: no jumps (landing drills stay), heavy legs a set shorter and lighter, upper body untouched", () => {
  const today = sportLoadToday([practice(3), { date: day(1), kind: "match", minutes: 80, srpe: 8 }], TODAY);
  assert.equal(today.reason, "match");
  const { exercises, adjustment } = applySportLoad(session, today, (id) => PATTERN[id]);
  assert.deepEqual(exercises.map((x) => x.exercise_id), ["drop_to_stick", "trap_bar_deadlift", "split_squat", "bench_press"]);
  assert.deepEqual([exercises[1].sets, exercises[1].intensity.value], [3, 75]);
  assert.deepEqual([exercises[2].sets, exercises[2].intensity.value], [2, 7]);
  assert.deepEqual(exercises[3], session[4]);
  assert.deepEqual(adjustment.removed, ["countermovement_jump"]);
  assert.equal(sportLoadNote(adjustment), "Lighter today after your match: no jumps today, and your heavy leg work a set shorter and a little lighter.");
});

test("a big practice day against their usual, or 200+ jumps in two days, does the same; a normal week doesn't", () => {
  const usual = Array.from({ length: 20 }, (_, i) => practice(i + 3));
  assert.equal(sportLoadToday([...usual, practice(1, { minutes: 120, srpe: 8 })], TODAY).reason, "big_sport_day");
  assert.equal(sportLoadToday([...usual, practice(1, { jumps: 250 })], TODAY).reason, "jump_load");
  const normal = sportLoadToday([...usual, practice(1)], TODAY);
  assert.equal(normal.reason, null);
  assert.equal(applySportLoad(session, normal, (id) => PATTERN[id]).adjustment, null);
});

// A heavy sport week (coach review 2026-12-03, pro athletes): a rugby player
// whose last 7 days carried well over their usual sport load gets the week's
// leg work and jumps a set shorter, at the same weight; a first week of
// logging, or an ordinary week, changes nothing; a match yesterday still wins.
const weekly = (load, weeksAgo) => ({ date: day(weeksAgo * 7 + 2), kind: "practice", minutes: load / 5, srpe: 5 });
const usualMonth = [weekly(400, 1), weekly(400, 1), weekly(400, 2), weekly(400, 2), weekly(400, 3), weekly(400, 3)];
const heavyDays = [day(2), day(3), day(4), day(5)].map((date) => ({ date, kind: "practice", minutes: 90, srpe: 6 }));

test("a pro winger's heavy sport week: leg work and jumps a set shorter at the same weight, upper body and landing drills as written", () => {
  const today = sportLoadToday([...usualMonth, ...heavyDays], TODAY);
  assert.equal(today.reason, "heavy_week");
  assert.equal(today.last_7d_load, 2160);
  assert.equal(today.usual_weekly_load, 700);
  const { exercises, adjustment } = applySportLoad(session, today, (id) => PATTERN[id]);
  assert.deepEqual(exercises.map((x) => [x.exercise_id, x.sets, x.intensity.value]), [
    ["countermovement_jump", 3, undefined], ["drop_to_stick", 3, undefined], ["trap_bar_deadlift", 3, 80], ["split_squat", 2, 8], ["bench_press", 4, 78]
  ]);
  assert.deepEqual(adjustment.lightened, ["countermovement_jump", "trap_bar_deadlift", "split_squat"]);
  assert.equal(sportLoadNote(adjustment), "Lighter this week: 2160 sport load points in the last 7 days, against about 700 a week usually - your leg work and jumps a set shorter, at the same weight.");
});

test("a first week of logging, or a week like their usual, is never a heavy week", () => {
  assert.equal(sportLoadToday(heavyDays, TODAY).reason, null, "nothing to compare against");
  assert.equal(sportLoadToday([weekly(400, 1), ...heavyDays], TODAY).reason, null, "only one earlier week logged");
  const ordinary = [day(2), day(4)].map((date) => ({ date, kind: "practice", minutes: 80, srpe: 5 }));
  assert.equal(sportLoadToday([...usualMonth, ...ordinary], TODAY).reason, null);
});

test("a match yesterday in a heavy week is still the day-after-match session, not stacked on top", () => {
  const today = sportLoadToday([...usualMonth, ...heavyDays, { date: day(1), kind: "match", minutes: 80, srpe: 8 }], TODAY);
  assert.equal(today.reason, "match");
  const { exercises } = applySportLoad(session, today, (id) => PATTERN[id]);
  assert.equal(exercises.find((x) => x.exercise_id === "trap_bar_deadlift").sets, 3);
});

// A fast bowler (coach review 2026-12-03): balls bowled were logged but never
// changed the gym. After a long day's bowling - 120+ balls (20 overs) in the
// last two days - the next session drops the reactive jumps and takes a set
// and a notch off the heavy leg work, like the day after a match; a short
// spell changes nothing.
test("a fast bowler the day after 22 overs: no jumps, heavy legs a set shorter and lighter, bench as written", () => {
  const today = sportLoadToday([...Array.from({ length: 20 }, (_, i) => practice(i + 3)), practice(1, { minutes: 60, srpe: 6, balls_bowled: 132 })], TODAY);
  assert.equal(today.reason, "bowling_load");
  assert.equal(today.balls_48h, 132);
  const { exercises, adjustment } = applySportLoad(session, today, (id) => PATTERN[id]);
  assert.deepEqual(exercises.map((x) => [x.exercise_id, x.sets, x.intensity.value]), [
    ["drop_to_stick", 3, undefined], ["trap_bar_deadlift", 3, 75], ["split_squat", 2, 7], ["bench_press", 4, 78]
  ]);
  assert.equal(sportLoadNote(adjustment), "Lighter today after 132 balls bowled in the last two days: no jumps today, and your heavy leg work a set shorter and a little lighter.");
});

test("a short spell - 8 overs across two days - changes nothing", () => {
  const usual = Array.from({ length: 20 }, (_, i) => practice(i + 3));
  assert.equal(sportLoadToday([...usual, practice(1, { balls_bowled: 30 }), practice(2, { balls_bowled: 18 })], TODAY).reason, null);
});

test("the coach sees jumps and balls bowled per week, and a fast bowler's spike is an alert", () => {
  const other = [];
  for (let w = 6; w >= 1; w -= 1) other.push({ id: `b${w}`, date: day(w * 7 + 1), kind: "match", minutes: 90, srpe: 6, balls_bowled: w === 1 ? 240 : 90, jumps: 60 });
  const a = analyseAthlete({ today: TODAY, weeks: 4, sessions: [], readiness: [], checkins: [], planned_days_per_week: 3, exercise_name: (id) => id, is_strength_lift: () => false, other_training: other });
  const rows = a.load.rows.filter((row) => row.balls_bowled !== null && row.balls_bowled !== undefined);
  assert.ok(rows.length >= 2);
  const spike = findings(a).find((f) => f.id === "bowling_spike");
  assert.ok(spike, "240 balls against 90 a week");
  assert.equal(spike.level, "alert");
  // Findings state what happened, with no advice (the app gives none).
  assert.match(spike.text, /240 balls/u);
});
