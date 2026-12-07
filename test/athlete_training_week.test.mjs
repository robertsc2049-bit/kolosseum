// An athlete without a coach builds their own week (src/api/
// athlete_training_week_service.ts): it repeats day by day, with a lighter
// 4th week if they want one.
import test from "node:test";
import assert from "node:assert/strict";

const { validateTrainingWeek, ownTrainingStamp, ownTrainingProgram, exerciseOptionsFor } = await import(new URL("../dist/src/api/athlete_training_week.js", import.meta.url).href);

const threeDays = {
  week_id: "training_week_1", lighter_every_fourth: true, saved_at: "2026-10-07T00:00:00Z",
  days: [
    { items: [{ exercise_id: "back_squat", sets: 3, reps: 5 }, { exercise_id: "bench_press", sets: 3, reps: 5 }] },
    { items: [{ exercise_id: "deadlift", sets: 1, reps: 5 }] },
    { items: [{ exercise_id: "back_squat", sets: 3, reps: 5 }, { exercise_id: "walking_lunge", sets: 3, reps: 10 }] }
  ]
};

test("a rugby player can choose from the exercises the registry allows for rugby in training", () => {
  const rugby = exerciseOptionsFor("rugby_union").map((o) => o.exercise_id);
  assert.ok(rugby.includes("back_squat") && rugby.includes("nordic_curl"));
  assert.ok(exerciseOptionsFor(undefined).length > 0, "no sport yet: the general strength list");
});

test("a week that would confuse a session is refused: the same lift twice in a day, an empty day, silly sets or reps, an exercise not for their sport", () => {
  assert.throws(() => validateTrainingWeek({ days: [{ items: [{ exercise_id: "back_squat", sets: 3, reps: 5 }, { exercise_id: "back_squat", sets: 3, reps: 5 }] }] }, "rugby_union"),
    (e) => e.fieldErrors.day_1_2 === "This exercise is already in this day.");
  assert.throws(() => validateTrainingWeek({ days: [{ items: [] }] }, "rugby_union"), (e) => Boolean(e.fieldErrors.day_1));
  assert.throws(() => validateTrainingWeek({ days: [{ items: [{ exercise_id: "back_squat", sets: 31, reps: 0 }] }] }, "rugby_union"), (e) => Boolean(e.fieldErrors.day_1_1_sets && e.fieldErrors.day_1_1_reps));
  assert.throws(() => validateTrainingWeek({ days: [{ items: [{ exercise_id: "not_an_exercise", sets: 3, reps: 5 }] }] }, "rugby_union"), (e) => Boolean(e.fieldErrors.day_1_1));
  assert.throws(() => validateTrainingWeek({ days: Array.from({ length: 7 }, () => ({ items: [{ exercise_id: "back_squat", sets: 3, reps: 5 }] })) }, "rugby_union"), (e) => Boolean(e.fieldErrors.days));
  assert.deepEqual(validateTrainingWeek({ days: threeDays.days, lighter_every_fourth: true }, "rugby_union"), { days: threeDays.days, lighter_every_fourth: true });
});

test("sessions follow the week in order - Day 1, 2, 3, then Day 1 of week 2 - and every 4th week is lighter if chosen", () => {
  assert.deepEqual([0, 1, 2, 3].map((i) => ownTrainingStamp(threeDays, i)).map((s) => [s.day_number, s.week_number]), [[1, 1], [2, 1], [3, 1], [1, 2]]);
  assert.equal(ownTrainingStamp(threeDays, 9).lighter, true, "session 10 is week 4");
  assert.equal(ownTrainingStamp(threeDays, 12).lighter, false, "week 5");
  assert.equal(ownTrainingStamp({ ...threeDays, lighter_every_fourth: false }, 9).lighter, false);
});

test("today's session is the day's exercises as written, each an effort target the athlete's own loading turns into weights; a set off in the lighter week", () => {
  const program = ownTrainingProgram({ program_id: "engine" }, threeDays, ownTrainingStamp(threeDays, 0));
  assert.deepEqual(program.planned_items.map((i) => [i.exercise_id, i.sets, i.reps, i.intensity.type]), [["back_squat", 3, 5, "rpe"], ["bench_press", 3, 5, "rpe"]]);
  assert.deepEqual(program.planned_exercise_ids, ["back_squat", "bench_press"]);
  assert.ok(program.exercise_pool.back_squat);
  const lighter = ownTrainingProgram({}, threeDays, ownTrainingStamp(threeDays, 9));
  assert.deepEqual(lighter.planned_items.map((i) => i.sets), [2, 2]);
});

test("with no week of their own, an athlete logs what they train today: today's exercises as a one-off session, checked like a week", async () => {
  const { todaysSession } = await import(new URL("../dist/src/api/athlete_training_week.js", import.meta.url).href);
  const { week, stamp } = todaysSession([{ exercise_id: "back_squat", sets: 5, reps: 5 }, { exercise_id: "pull_up", sets: 3, reps: 8 }], "rugby_union", "abc");
  assert.equal(week.week_id, "today_abc");
  assert.deepEqual(stamp, { week_id: "today_abc", day_number: 1, days_total: 1, week_number: 1, lighter: false, today: true });
  const program = ownTrainingProgram({}, week, stamp);
  assert.deepEqual(program.planned_items.map((i) => [i.exercise_id, i.sets, i.reps]), [["back_squat", 5, 5], ["pull_up", 3, 8]]);
  assert.throws(() => todaysSession([], "rugby_union", "x"), (e) => Boolean(e.fieldErrors.day_1));
  assert.throws(() => todaysSession([{ exercise_id: "back_squat", sets: 3, reps: 5 }, { exercise_id: "back_squat", sets: 3, reps: 5 }], "rugby_union", "x"), (e) => Boolean(e.fieldErrors.day_1_2));
});

// Coach review 2026-12-03: the own week flattened every exercise to RPE 8 with
// fixed rest, no phase, no deload, and lost timed and distance work.
const hyroxWeek = {
  week_id: "training_week_hyrox", lighter_every_fourth: false, saved_at: "2026-12-03T00:00:00Z",
  days: [{ items: [
    { exercise_id: "trap_bar_deadlift", sets: 4, reps: 5, dose: { intensity: { type: "rpe", value: 8 }, rest_seconds: 150 } },
    { exercise_id: "sled_push", sets: 4, reps: 1, dose: { intensity: { type: "rpe", value: 8 }, rest_seconds: 120, distance_m: 25 } },
    { exercise_id: "front_plank", sets: 3, reps: 1, dose: { intensity: { type: "rpe", value: 7 }, rest_seconds: 60, duration_seconds: 45 } }
  ] }]
};
const cycle = (macro_phase, meso_week) => ({ macro_phase, meso_week, days_per_week: 3, session_slot: 0 });
const dosed = (week, c, level) => ownTrainingProgram({}, week, ownTrainingStamp(week, 0), c, level).planned_items
  .map((i) => [i.exercise_id, i.sets, i.distance_value ?? i.duration_seconds ?? i.reps, i.intensity.value, i.rest_seconds]);

test("a HYROX athlete's starter week keeps the sled push as 25 m and the plank as 45 s, with the engine's rest", () => {
  assert.deepEqual(validateTrainingWeek(hyroxWeek, "hyrox").days, hyroxWeek.days);
  const items = ownTrainingProgram({}, hyroxWeek, ownTrainingStamp(hyroxWeek, 0), cycle("build", 2), "amateur").planned_items;
  assert.deepEqual(items.map((i) => [i.prescription_mode, i.distance_value, i.distance_unit, i.duration_seconds, i.rest_seconds]), [
    ["reps", undefined, undefined, undefined, 150], ["distance", 25, "meters", undefined, 120], ["duration", undefined, undefined, 45, 60]
  ]);
});

test("a HYROX amateur's own week follows the block: easier week 1, harder week 3, deload week 4 - not RPE 8 every week", () => {
  assert.deepEqual(dosed(hyroxWeek, cycle("build", 1), "amateur").map((i) => i[3]), [7, 7, 6]);
  assert.deepEqual(dosed(hyroxWeek, cycle("build", 3), "amateur").map((i) => i[3]), [9, 9, 8]);
  assert.deepEqual(dosed(hyroxWeek, cycle("build", 4), "amateur").map((i) => [i[1], i[3]]), [[2, 6], [2, 6], [2, 5]]);
});

test("a powerlifter's own week tapers before the meet: half the sets, effort held", () => {
  const meet = { ...hyroxWeek, days: [{ items: [{ exercise_id: "back_squat", sets: 5, reps: 3, dose: { intensity: { type: "percent_1rm", value: 85 }, rest_seconds: 240 } }] }] };
  assert.deepEqual(dosed(meet, cycle("taper", 2), "pro"), [["back_squat", 3, 3, 85, 240]]);
});

test("a beginner's own week never goes above RPE 7 or uses % of max, even in a hard week", () => {
  const own = { ...hyroxWeek, days: [{ items: [
    { exercise_id: "back_squat", sets: 3, reps: 5 },
    { exercise_id: "bench_press", sets: 3, reps: 5, dose: { intensity: { type: "percent_1rm", value: 80 }, rest_seconds: 180 } }
  ] }] };
  const items = ownTrainingProgram({}, own, ownTrainingStamp(own, 0), cycle("build", 3), "beginner").planned_items;
  assert.deepEqual(items.map((i) => i.intensity), [{ type: "rpe", value: 7 }, { type: "rpe", value: 6 }]);
});

test("the lighter 4th week the athlete chose doesn't stack on the plan's own deload", () => {
  const week = { ...threeDays, days: [threeDays.days[1]] };
  const stamp = ownTrainingStamp(week, 3);
  assert.equal(stamp.lighter, true);
  assert.deepEqual(ownTrainingProgram({}, week, stamp, cycle("build", 4), "amateur").planned_items.map((i) => i.sets), [1], "deload only, not a set off on top");
  assert.deepEqual(ownTrainingProgram({}, { ...week, days: [{ items: [{ exercise_id: "back_squat", sets: 4, reps: 5 }] }] }, stamp, cycle("build", 2), "amateur").planned_items.map((i) => i.sets), [3]);
});

test("a saved dose that isn't one is dropped, not trusted", () => {
  const week = validateTrainingWeek({ days: [{ items: [
    { exercise_id: "back_squat", sets: 3, reps: 5, dose: { intensity: { type: "percent_1rm", value: 120 }, rest_seconds: 180 } },
    { exercise_id: "bench_press", sets: 3, reps: 5, dose: { intensity: { type: "rpe", value: 8 }, rest_seconds: 120, distance_m: 20, duration_seconds: 30 } }
  ] }] }, "powerlifting");
  assert.deepEqual(week.days[0].items.map((i) => i.dose), [undefined, undefined]);
});
