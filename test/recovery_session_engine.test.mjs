// Beyond the sessions a phase plans, a day the athlete trains is a short
// recovery session, not another lighter copy of a strength day: a taper or
// transition week has two strength sessions, in season and peak allow one
// extra, and a session past the declared days is always recovery (hostile
// coach review, 2026-12-09).
import assert from "node:assert/strict";
import test from "node:test";

import { phase4AssembleProgram } from "../dist/engine/src/phases/phase4.js";

const session = (input, phase, meso_week, days, slot) => {
  const r = phase4AssembleProgram(
    { ...input, training_cycle: { macro_phase: phase, meso_week, days_per_week: days, session_slot: slot } },
    { constraints: { constraints_version: "1.0.0" } }
  );
  assert.equal(r.ok, true, JSON.stringify(r.failure_token ?? r).slice(0, 200));
  return r.program;
};
const week = (input, phase, meso_week, days) => Array.from({ length: days }, (_, slot) => session(input, phase, meso_week, days, slot));
const LOWER = /squat|deadlift|lunge|step_up|rdl|jump|hop|bound|nordic|swing|clean|snatch/u;
const easy = (x) => x.sets <= 2 && !(x.intensity.type === "rpe" && x.intensity.value > 6) && !(x.intensity.type === "percent_1rm" && x.intensity.value > 65);

test("a pro road cyclist on 6 days trains legs twice in race week and recovers on the other days", () => {
  const days = week({ activity_id: "cycling", experience_level: "pro" }, "taper", 1, 6);
  const legDays = days.filter((d) => d.planned_items.some((x) => LOWER.test(x.exercise_id)));
  assert.equal(legDays.length, 2);
  for (const d of days.slice(2)) {
    assert.equal(d.training_cycle.recovery_session, true);
    assert.ok(d.planned_items.length <= 4 && d.planned_items.every(easy), JSON.stringify(d.planned_items));
  }
  const sets = days.reduce((n, d) => n + d.planned_items.reduce((m, x) => m + x.sets, 0), 0);
  assert.ok(sets <= 40, `race week has ${sets} sets`);
});

test("a track sprint cyclist's 4-day taper week has no trap bar or jumps after the two planned days", () => {
  const days = week({ activity_id: "cycling", sport_role_id: "cycling__track_sprint", experience_level: "pro" }, "taper", 1, 4);
  for (const d of days.slice(2)) {
    assert.equal(d.training_cycle.recovery_session, true);
    assert.deepEqual(d.planned_items.filter((x) => LOWER.test(x.exercise_id)).map((x) => x.exercise_id), []);
  }
});

test("a pro rugby player on 6 days in season has one lighter extra upper day, then recovery", () => {
  const days = week({ activity_id: "rugby_union", experience_level: "pro" }, "in_season", 1, 6);
  assert.equal(days[2].training_cycle.lighter_repeat, true);
  assert.equal(days[2].training_cycle.recovery_session, undefined);
  for (const d of days.slice(3)) {
    assert.equal(d.training_cycle.recovery_session, true);
    assert.ok(d.planned_items.every(easy));
  }
  const benchDays = days.filter((d) => d.planned_items.some((x) => x.exercise_id === "bench_press" && x.sets > 2));
  assert.equal(benchDays.length, 2);
});

test("a powerlifter's 4th session on a 3-day plan is recovery, not the squat day again at full load", () => {
  const fourth = session({ activity_id: "powerlifting", experience_level: "pro" }, "accumulation", 2, 3, 3);
  assert.equal(fourth.training_cycle.recovery_session, true);
  assert.equal(fourth.planned_items.some((x) => x.exercise_id === "back_squat"), false);
  assert.ok(fourth.planned_items.every(easy));
});

test("a 3-day transition week's third session is recovery, for a beginner too", () => {
  for (const experience_level of ["beginner", "amateur", "pro"]) {
    const third = session({ activity_id: "football_soccer", experience_level }, "transition", 1, 3, 2);
    assert.equal(third.training_cycle.recovery_session, true, experience_level);
    assert.ok(third.planned_items.length >= 1 && third.planned_items.every(easy), experience_level);
  }
});

test("the planned sessions of a week are unchanged: a 3-day accumulation week has no recovery session", () => {
  for (const slot of [0, 1, 2]) {
    assert.equal(session({ activity_id: "powerlifting", experience_level: "pro" }, "accumulation", 1, 3, slot).training_cycle.recovery_session, undefined);
  }
});
