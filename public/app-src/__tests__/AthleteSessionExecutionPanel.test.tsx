// DEV NOTE: FULL-UI-15C session execution behavioral proof - replaces the
// source-text regex checks full_ui_15c_session_execution_surface.test.mjs
// used to run against the now-removed app.js
// renderAthleteSession()/renderExerciseFocus()/hideAllActionPanels()/
// confirmSkipWithReason() family. localStorage is seeded with
// kolosseum.product.app.v1's activeSessionId, matching how legacy's own
// saveState() persists it - see useAthleteSessionExecution.ts's
// readActiveSessionId().
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { AthleteSessionExecutionPanel } from "../screens/athlete/AthleteSessionExecutionPanel";

const STORAGE_KEY = "kolosseum.product.app.v1";

function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 400): Response {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body)
  } as Response;
}

function baseExercise(overrides: Record<string, unknown> = {}) {
  return {
    exercise_id: "back_squat",
    display_name: "Back squat",
    segment: "working",
    sets: 4,
    rep_range: { minimum: 5, maximum: 5 },
    rest_seconds: 180,
    ...overrides
  };
}

// Every planned set of the back squat logged.
const ALL_SETS_LOGGED = { back_squat: [1, 2, 3, 4].map((set_index) => ({ set_index, reps: 5, load_value: 100, load_unit: "kg" })) };

function baseSessionState(overrides: Record<string, unknown> = {}) {
  return {
    started: false,
    execution_status: "in_progress",
    current_step: { type: "EXERCISE", exercise: baseExercise() },
    completed_exercises: [],
    remaining_exercises: [baseExercise()],
    dropped_exercises: [],
    ...overrides
  };
}

function installMocks(options: {
  sessionState?: Record<string, unknown> | null;
  sessionFails?: boolean;
  onEvent?: (path: string, method: string, body: unknown) => void;
  extraSetIsPr?: boolean;
  addExerciseIsPr?: boolean;
  // Completing a step leaves another exercise to do (default: the session ends).
  completeLeavesWork?: boolean;
  // The exercise in progress has no swap set up.
  noSubstitutes?: boolean | "main_lift";
}) {
  const { sessionState = baseSessionState(), sessionFails = false, onEvent, extraSetIsPr, addExerciseIsPr, completeLeavesWork, noSubstitutes } = options;
  let currentSessionState = sessionState;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    onEvent?.(path, method, body);

    if (path.startsWith("/account/detail")) {
      return jsonResponse({ account: { user_id: "athlete_1" }, csrf_token: "csrf-abc" });
    }
    if (/\/sessions\/[^/]+\/state$/u.test(path) && method === "GET") {
      if (sessionFails) return jsonResponse({ error: "session_unavailable" }, false, 503);
      return jsonResponse(currentSessionState);
    }
    if (/\/sessions\/[^/]+\/start$/u.test(path)) {
      currentSessionState = { ...currentSessionState, started: true } as Record<string, unknown>;
      return jsonResponse({ ok: true });
    }
    if (/\/sessions\/[^/]+\/events$/u.test(path)) {
      if (
        body?.type === "COMPLETE_STEP" ||
        body?.type === "COMPLETE_EXERCISE" ||
        body?.type === "COMPLETE_GROUP" ||
        body?.type === "AMRAP_RESULT_REPORT" ||
        body?.type === "EMOM_RESULT_REPORT" ||
        body?.type === "FOR_TIME_RESULT_REPORT"
      ) {
        const next = baseExercise({ exercise_id: "bench_press", display_name: "Bench press" });
        currentSessionState = completeLeavesWork
          ? { ...currentSessionState, completed_exercises: [baseExercise()], remaining_exercises: [next], current_step: { type: "EXERCISE", exercise: next } }
          : { ...currentSessionState, completed_exercises: [baseExercise()], remaining_exercises: [], execution_status: "completed" } as Record<string, unknown>;
      }
      if (body?.type === "SKIP_EXERCISE") {
        currentSessionState = {
          ...currentSessionState,
          remaining_exercises: [],
          dropped_exercises: [baseExercise()],
          execution_status: "partial"
        } as Record<string, unknown>;
      }
      if (body?.type === "EXTRA_SET_REPORT") {
        return jsonResponse({ ok: true, is_pr: extraSetIsPr === true });
      }
      if (body?.type === "EXTRA_EXERCISE_REPORT") {
        return jsonResponse({ ok: true, is_pr: addExerciseIsPr === true });
      }
      return jsonResponse({ ok: true });
    }
    if (/\/sessions\/[^/]+\/substitution-options/u.test(path)) {
      if (noSubstitutes) return jsonResponse({ ok: true, equipment: [], has_substitutes: false, ...(noSubstitutes === "main_lift" ? { main_lift: true } : {}) });
      return jsonResponse({ ok: true, equipment: [{ equipment_id: "barbell", label: "Barbell" }, { equipment_id: "squat_rack", label: "Squat rack" }], has_substitutes: true });
    }
    if (/\/sessions\/[^/]+\/substitution-request$/u.test(path)) {
      return jsonResponse({
        ok: true,
        substitute_display_name: "Front squat",
        result: {
          substitution_status: "substitution_applied",
          substitution_output: { target_exercise_id: "front_squat", substitution_edge_id: "edge_1" }
        }
      });
    }
    if (path.startsWith("/templates/exercises")) {
      return jsonResponse({
        ok: true,
        exercises: [
          { exercise_id: "bicep_curl", display_name: "Bicep curl" },
          { exercise_id: "tricep_pushdown", display_name: "Tricep pushdown" }
        ]
      });
    }
    if (/\/exercises\/[^/]+\/content$/u.test(path)) {
      return jsonResponse({ instruction: { detailed: ["Brace and descend."] }, coaching_cues: ["Chest up"], common_faults: [] });
    }
    if (/\/exercises\/[^/]+\/reference-media$/u.test(path)) {
      return jsonResponse({ reference_media: null });
    }
    if (path === "/video-feedback") {
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ error: `unhandled_request_${path}` }, false, 404);
  }) as typeof fetch;
}

function seedActiveSession(sessionId: string | null) {
  if (sessionId) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ activeSessionId: sessionId }));
  }
  else {
    window.localStorage.removeItem(STORAGE_KEY);
  }
}

test.afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

test("shows a factual empty state when there is no active session", async () => {
  seedActiveSession(null);
  installMocks({});
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("No session open"));
  assert.ok(screen.getByText("Start or carry on with your session from Today."));
});

test("shows the service-unavailable state with a working retry button", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionFails: true });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => assert.equal(screen.getAllByText("Session could not be loaded").length, 2));
  assert.ok(screen.getByText("The session record could not be fetched. Try again in a moment."));

  installMocks({ sessionFails: false });
  await act(async () => {
    fireEvent.click(screen.getByText("Retry"));
  });
  await waitFor(() => screen.getByText("Start session"));
});

test("refetches once a same-tab sign-in completes, replacing a pre-auth error with real session state", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionFails: true });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => assert.equal(screen.getAllByText("Session could not be loaded").length, 2));

  installMocks({ sessionFails: false });
  await act(async () => {
    document.dispatchEvent(new CustomEvent("kolosseum:entry-auth-succeeded"));
  });
  await waitFor(() => screen.getByText("Start session"));
});

test("loads the session and shows Start session before the session has started", async () => {
  seedActiveSession("session_1");
  installMocks({});
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => assert.ok(document.querySelector(".exercise-focus h3")));
  assert.equal(document.querySelector(".exercise-focus h3")?.textContent, "Back squat");
  assert.ok(screen.getByText("Start session"));
  assert.equal(screen.queryByText("Mark exercise complete"), null);
  assert.ok(screen.getByText("5–5 reps"));
  assert.ok(screen.getByText("3:00 rest"));
});

// Engine-planned carries, sleds, sprints and holds arrive as reps: 1 plus a
// per-rep distance or duration; the athlete must see the dose, never "1 reps".
test("shows distance- and time-prescribed work by its dose, not as a single rep", async () => {
  const yoke = { exercise_id: "yoke_walk", display_name: "Yoke walk", segment: "working", sets: 4, reps: 1, distance_value: 20, distance_unit: "meters", intensity: { type: "rpe", value: 8 }, rest_seconds: 180 };
  const hold = { exercise_id: "trap_bar_static_hold", display_name: "Trap bar static hold", segment: "working", sets: 3, reps: 1, duration_seconds: 20, rest_seconds: 90 };
  for (const [exercise, sets, dose] of [[yoke, "4 sets", "20m"], [hold, "3 sets", "20s"]] as const) {
    seedActiveSession("session_1");
    installMocks({ sessionState: baseSessionState({ current_step: { type: "EXERCISE", exercise }, remaining_exercises: [exercise] }) });
    render(<AthleteSessionExecutionPanel />);

    await waitFor(() => assert.equal(document.querySelector(".exercise-focus h3")?.textContent, exercise.display_name));
    const details = Array.from(document.querySelectorAll(".exercise-focus .exercise-detail")).map((el) => el.textContent);
    assert.ok(details.includes(sets), details.join(" | "));
    assert.ok(details.includes(dose), details.join(" | "));
    assert.ok(!details.some((d) => /reps?/.test(d ?? "")), details.join(" | "));
    cleanup();
  }
});

test("an exercise held back because of last time says what was planned and why", async () => {
  seedActiveSession("session_1");
  const held = baseExercise({
    intensity: { type: "percent_1rm", value: 72.5 },
    autoregulation: { reason: "missed_reps", detail: "3 of 5 sets short of 5 reps last time", from_session_id: "s1", planned_intensity: { type: "percent_1rm", value: 77.5 } }
  });
  installMocks({ sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: held }, remaining_exercises: [held] }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  assert.ok(screen.getByText("Held back from the planned weight - 3 of 5 sets short of 5 reps last time."));
  cleanup();
});

test("a Kolosseum programme session says which week and block it's in", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ programme_run: {
    run_id: "run_1", listing_id: "programme_run_ride", title: "Run and ride strength", session_number: 13, sessions_total: 24, session_title: "Strength A - squat",
    week_number: 7, weeks_total: 12, block_name: "Heavy strength", block_type: "strength"
  } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-cycle"));
  assert.equal(screen.getByTestId("session-cycle").textContent, "Run and ride strength · Week 7 of 12 · Heavy strength · Session 13 of 24: Strength A - squat");
  cleanup();
});

test("back after two weeks away on a Kolosseum programme, the session says it's lighter this week and the programme picks up where it left off", async () => {
  const run = { run_id: "run_1", listing_id: "programme_fight_camp", title: "Fight camp strength", session_number: 9, sessions_total: 15, session_title: "Camp session A",
    reentry: { returned_on: "2026-10-05", gap_days: 14, long_layoff: false, reentry_week: true } };
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ programme_run: run }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-reentry"));
  assert.equal(screen.getByTestId("session-reentry").textContent, "Welcome back - this is your first week back after 14 days away, so this week's sessions are lighter: fewer sets and less weight. Your programme picks up where you left off.");
  assert.ok(screen.getByText("Re-entry week"));
  assert.equal(screen.getByTestId("session-cycle").textContent, "Fight camp strength · Session 9 of 15: Camp session A");
  cleanup();
});

test("back after 5 weeks away, the session says welcome back and flags a re-entry week instead of a deload", async () => {
  const cycle = {
    macro_phase: "accumulation", meso_week: 4, days_per_week: 3, session_slot: 0, cycle_model: "meet", sessions_per_week: 3, day_index: 0, day_focus: "squat_day", deload: true,
    reentry: { returned_on: "2026-10-19", gap_days: 38, long_layoff: true, reentry_week: true }
  };
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ training_cycle: cycle }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-reentry"));
  assert.equal(screen.getByTestId("session-reentry").textContent, "Welcome back - this is your first week back after 38 days away, so it's a lighter re-entry week. Your training blocks restart from week 1 next week.");
  assert.ok(screen.getByText("Re-entry week"));
  assert.equal(screen.queryByText("Deload week"), null);
  cleanup();

  // In a peak the blocks don't restart: the plan carries on to the meet, light
  // after a long layoff.
  installMocks({ sessionState: baseSessionState({ training_cycle: { ...cycle, macro_phase: "peak" } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-reentry"));
  assert.equal(screen.getByTestId("session-reentry").textContent, "Welcome back - this is your first week back after 38 days away, so it's a lighter re-entry week. Your plan then carries on to your competition, with light sessions until it.");
  cleanup();

  // A self-coached athlete's own week carries the peak on its stamp, not a
  // training_cycle: the same note, not "your programme picks up".
  const own = { week_id: "training_week_1", day_number: 1, days_total: 3, week_number: 1, lighter: true, peak: true, meet_week: true, reentry: cycle.reentry };
  installMocks({ sessionState: baseSessionState({ own_training: own }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-reentry"));
  assert.equal(screen.getByTestId("session-reentry").textContent, "Welcome back - this is your first week back after 38 days away, so it's a lighter re-entry week. Your plan then carries on to your competition, with light sessions until it.");
  assert.equal(screen.queryByText("Light week before your competition"), null);
  cleanup();

  // The weeks after the return carry the anchor but no note.
  installMocks({ sessionState: baseSessionState({ training_cycle: { ...cycle, meso_week: 1, deload: false, reentry: { ...cycle.reentry, reentry_week: false } } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-cycle"));
  assert.equal(screen.queryByTestId("session-reentry"), null);
  cleanup();
});

test("a lifter whose programme skipped or repeated weeks for her meet is told on the session, as her coach is", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ peak_timing: { adjustment: "skipped", weeks: 3, competition_date: "2026-10-24" } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-peak-timing"));
  assert.equal(screen.getByTestId("session-peak-timing").textContent, "Your programme skipped 3 build weeks so its taper lands in the week of your competition on 24 Oct.");
  cleanup();

  installMocks({ sessionState: baseSessionState({ peak_timing: { adjustment: "held", weeks: 1, competition_date: "2026-10-24" } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-peak-timing"));
  assert.equal(screen.getByTestId("session-peak-timing").textContent, "Your programme repeats its last build week until the taper starts for your competition on 24 Oct: 1 week to go.");
  cleanup();

  installMocks({});
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Start session"));
  assert.equal(screen.queryByTestId("session-peak-timing"), null);
  cleanup();
});

test("a substitute for missing equipment says so, and an exercise with nothing to swap to is flagged", async () => {
  seedActiveSession("session_1");
  const press = baseExercise({ exercise_id: "overhead_press", display_name: "Overhead press", equipment_swap: { from_exercise_id: "strongman_log_press", from_display_name: "Strongman log press", missing: ["Strongman log"] } });
  installMocks({ sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: press }, remaining_exercises: [press] }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  assert.ok(screen.getByText("Substitute: no strongman log for Strongman log press - this is not the same exercise."));
  cleanup();

  const stones = baseExercise({ exercise_id: "atlas_stone_carry", display_name: "Atlas stone carry", equipment_missing: ["Atlas stone"] });
  installMocks({ sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: stones }, remaining_exercises: [stones] }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  assert.ok(screen.getByText("You told us you don't have: atlas stone. Swap or skip this exercise, or use what you have."));
  cleanup();

  // A cable exercise done with a band says which kit to use.
  const pallof = baseExercise({ exercise_id: "pallof_press", display_name: "Pallof press", equipment_used: ["Resistance band"] });
  installMocks({ sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: pallof }, remaining_exercises: [pallof] }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  assert.ok(screen.getByText("Use your resistance band for this one."));
  cleanup();
});

test("a periodised session shows where it sits in the plan, and flags a deload week", async () => {
  const cycle = { macro_phase: "in_season", meso_week: 4, days_per_week: 4, session_slot: 1, cycle_model: "season", sessions_per_week: 2, day_index: 1, day_focus: "upper_body_strength", deload: true };
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ training_cycle: cycle }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-cycle"));
  assert.equal(screen.getByTestId("session-cycle").textContent, "In-season · Week 4 of 4 · Session 2 of 2: Upper body strength");
  assert.ok(screen.getByText("Deload week"));
  cleanup();

  // A lifter's last week before a meet isn't called a deload.
  installMocks({ sessionState: baseSessionState({ training_cycle: { ...cycle, macro_phase: "peak", cycle_model: "meet" } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Light week before your competition"));
  assert.equal(screen.queryByText("Deload week"), null);
  cleanup();

  // Nor is a self-coached lifter's, whose own week carries the meet week.
  installMocks({ sessionState: baseSessionState({ own_training: { week_id: "training_week_1", day_number: 1, days_total: 3, week_number: 1, lighter: true, peak: true, meet_week: true } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Light week before your competition"));
  cleanup();

  installMocks({ sessionState: baseSessionState({ training_cycle: { ...cycle, meso_week: 2, deload: false } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-cycle"));
  assert.equal(screen.queryByText("Deload week"), null);
  cleanup();

  // Coach-managed and pre-periodisation sessions carry no cycle.
  installMocks({});
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Start session"));
  assert.equal(screen.queryByTestId("session-cycle"), null);
});

test("starting a session reveals the full action button set", async () => {
  seedActiveSession("session_1");
  installMocks({});
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Start session"));

  await act(async () => {
    fireEvent.click(screen.getByText("Start session"));
  });

  await waitFor(() => screen.getByText("Mark exercise complete"));
  assert.ok(screen.getByText("Skip exercise"));
  assert.ok(screen.getByText("Report pain"));
  assert.ok(screen.getByText("Report RPE"));
  assert.ok(screen.getByText("Report Borg"));
  assert.ok(screen.getByText("Report CR10"));
  assert.ok(screen.getByText("Swap exercise"));
  assert.ok(screen.getByText("Record form-check video"));
  assert.ok(screen.getByText("Stop and return later"));
});

test("the RPE panel shows a live reps-in-the-tank hint next to the raw 1-10 value", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  await act(async () => {
    fireEvent.click(screen.getByText("Report RPE"));
  });

  await waitFor(() => screen.getByText("RPE 8 - 2 reps in the tank"));

  await act(async () => {
    fireEvent.change(screen.getByLabelText("RPE (1-10)"), { target: { value: "10" } });
  });
  assert.ok(screen.getByText("RPE 10 - 0 reps in the tank - maximum effort"));
});

test("what the athlete has rated an exercise is shown, and stays after they rate it again", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: { ...baseSessionState({ started: true }), effort_ratings: { back_squat: { rpe: 9, borg: 15 } } } });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Your rating: RPE 9, Borg 15. Rate it again to change it."));
  await act(async () => { fireEvent.click(screen.getByText("Report RPE")); });
  await act(async () => { fireEvent.click(await screen.findByText("Record RPE")); });
  await waitFor(() => screen.getByText("Your rating: RPE 8, Borg 15. Rate it again to change it."));
});

test("the Borg panel shows a live anchor hint next to the raw 6-20 value", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  await act(async () => {
    fireEvent.click(screen.getByText("Report Borg"));
  });

  await waitFor(() => screen.getByText("Borg 13 - somewhat hard effort"));

  await act(async () => {
    fireEvent.change(screen.getByLabelText("Borg (6-20)"), { target: { value: "19" } });
  });
  assert.ok(screen.getByText("Borg 19 - extremely hard effort"));
});

test("the CR10 panel shows a live anchor hint next to the raw 0-10 half-point value", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  await act(async () => {
    fireEvent.click(screen.getByText("Report CR10"));
  });

  await waitFor(() => screen.getByText("CR10 5 - somewhat hard effort"));

  await act(async () => {
    fireEvent.change(screen.getByLabelText("Modified Borg / CR10 (0-10)"), { target: { value: "7.5" } });
  });
  assert.ok(screen.getByText("CR10 7.5 - very hard effort"));
});

test("completing an exercise with work still to do starts a rest timer and moves to the next exercise", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true, set_logs: ALL_SETS_LOGGED }), completeLeavesWork: true });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  await act(async () => {
    fireEvent.click(screen.getByText("Mark exercise complete"));
  });

  await waitFor(() => screen.getByText("Resting"));
  assert.ok(screen.getByText("3:00"));
  await waitFor(() => assert.ok(screen.getAllByText("Bench press").length > 0, "the next exercise is up"));

  // Stop the real setInterval this starts - it otherwise keeps ticking in
  // the background for the rest of this file's process (matching legacy's
  // own rest timer, which is never cleared on navigation either - see
  // useAthleteSessionExecution.ts's DEV NOTE) and was observed to pollute a
  // later test's timing (see feedback_react_test_act_wrapping_gap.md for
  // the general class of "later test hangs for real seconds" symptom this
  // produces - the fix here is the same: fully settle every timer/promise
  // a test itself started before letting afterEach's cleanup() run).
  await act(async () => {
    fireEvent.click(screen.getByText("Skip rest"));
  });
});

test("completing the last exercise ends the session with no rest timer left running", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true, set_logs: ALL_SETS_LOGGED }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  await act(async () => {
    fireEvent.click(screen.getByText("Mark exercise complete"));
  });
  await waitFor(() => screen.getByText("Session complete"));
  await waitFor(() => assert.equal(screen.queryByText("Resting"), null, "the rest timer stops when the session ends"));
});

test("a lifter who taps Mark exercise complete with no squat sets logged is asked first, and nothing is sent until they say so", async () => {
  seedActiveSession("session_1");
  const posted: unknown[] = [];
  installMocks({ sessionState: baseSessionState({ started: true }), onEvent: (path, method, body) => { if (method === "POST" && path.includes("/events")) posted.push(body); } });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  await act(async () => {
    fireEvent.click(screen.getByText("Mark exercise complete"));
  });
  assert.ok(screen.getByText("Mark done with 0 of 4 sets logged?"));
  assert.equal(posted.length, 0, "nothing is completed before the athlete confirms");
  await act(async () => {
    fireEvent.click(screen.getByText("Keep logging"));
  });
  assert.equal(screen.queryByText("Mark done with 0 of 4 sets logged?"), null);
  await act(async () => {
    fireEvent.click(screen.getByText("Mark exercise complete"));
  });
  await act(async () => {
    fireEvent.click(screen.getByText("Mark done anyway"));
  });
  await waitFor(() => screen.getByText("Session complete"));
  assert.ok(posted.some((body) => JSON.stringify(body).includes("COMPLETE_STEP")), "Mark done anyway completes the exercise");
});

test("skipping an exercise requires a reason and posts SKIP_EXERCISE", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({ started: true }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  fireEvent.click(screen.getByText("Skip exercise"));
  await waitFor(() => screen.getByText("Skip this exercise?"));

  fireEvent.change(document.getElementById("skipReasonSelect") as HTMLSelectElement, { target: { value: "pain_or_discomfort" } });
  await act(async () => {
    fireEvent.click(screen.getByText("Confirm skip"));
  });

  await waitFor(() => assert.equal((lastEventBody as { type?: string } | null)?.type, "SKIP_EXERCISE"));
  assert.equal((lastEventBody as { reason_code?: string } | null)?.reason_code, "pain_or_discomfort");
});

test("out of time, Finish session now keeps what was logged and records the rest as not done in one step", async () => {
  seedActiveSession("session_1");
  const posted: string[] = [];
  installMocks({
    sessionState: baseSessionState({ started: true }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") posted.push(String((body as { type?: string } | undefined)?.type));
    }
  });
  const originalConfirm = window.confirm;
  let asked = "";
  window.confirm = (message?: string) => { asked = String(message); return false; };
  try {
    render(<AthleteSessionExecutionPanel />);
    await waitFor(() => screen.getByText("Finish session now"));
    await act(async () => { fireEvent.click(screen.getByText("Finish session now")); });
    assert.match(asked, /remaining exercises are recorded as not done/);
    assert.deepEqual(posted, [], "cancelling the confirm sends nothing");

    window.confirm = () => true;
    await act(async () => { fireEvent.click(screen.getByText("Finish session now")); });
    await waitFor(() => assert.deepEqual(posted, ["SPLIT_SESSION", "RETURN_SKIP"]));
  }
  finally {
    window.confirm = originalConfirm;
  }
});

test("reporting pain posts a pain_reported flag with no free text", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({ started: true }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  fireEvent.click(screen.getByText("Report pain"));
  await waitFor(() => screen.getByText("Report pain during this exercise?"));
  await act(async () => {
    fireEvent.click(screen.getByText("Record pain reported"));
  });

  await waitFor(() => assert.equal((lastEventBody as { type?: string } | null)?.type, "PAIN_REPORT"));
  assert.equal((lastEventBody as { pain_reported?: boolean } | null)?.pain_reported, true);
  // Walkthrough of 14 Dec: the panel used to close with no sign it was saved.
  const confirmation = await waitFor(() => screen.getByTestId("pain-report-confirmation"));
  assert.equal(confirmation.textContent, "Pain recorded. If your coach set this session, they have been told. Before your next session that loads it, you will be asked how it is.");
  assert.equal(confirmation.getAttribute("role"), "status");
});

test("a pain report can say where it hurts, so it carries forward to every exercise loading that area", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({ started: true }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  fireEvent.click(screen.getByText("Report pain"));
  await waitFor(() => screen.getByText("Report pain during this exercise?"));
  assert.ok(screen.getByText("Before your next session with exercises that load the same area, you will be asked how it is."));
  const area = screen.getByLabelText("Where does it hurt?") as HTMLSelectElement;
  assert.equal(area.value, "", "no area is assumed");
  fireEvent.change(area, { target: { value: "knee" } });
  await act(async () => {
    fireEvent.click(screen.getByText("Record pain reported"));
  });

  await waitFor(() => assert.equal((lastEventBody as { type?: string } | null)?.type, "PAIN_REPORT"));
  assert.deepEqual(
    { ...(lastEventBody as Record<string, unknown>), client_request_id: undefined },
    { type: "PAIN_REPORT", exercise_id: "back_squat", pain_reported: true, pain_area: "knee", client_request_id: undefined }
  );
});

test("an exercise swapped because a pain flag is still sore says what it replaced and why", async () => {
  seedActiveSession("session_1");
  const swapped = baseExercise({
    exercise_id: "chest_supported_row",
    display_name: "Chest-supported row",
    pain_swap: { flag_key: "area:elbow", area: "elbow", from_exercise_id: "band_row", from_display_name: "Band row" }
  });
  installMocks({
    sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: swapped }, remaining_exercises: [swapped] })
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  assert.ok(screen.getByText("Swapped from Band row - your elbow is still sore."));
});

test("adding an extra set to an already-completed exercise posts EXTRA_SET_REPORT with reps and load", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({
      started: true,
      completed_exercises: [baseExercise({ exercise_id: "back_squat", display_name: "Back squat" })],
      remaining_exercises: [baseExercise({ exercise_id: "bench_press", display_name: "Bench press" })],
      current_step: { type: "EXERCISE", exercise: baseExercise({ exercise_id: "bench_press", display_name: "Bench press" }) }
    }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Add extra set"));

  fireEvent.click(screen.getByText("Add extra set"));
  await waitFor(() => screen.getByText("Log extra set"));

  fireEvent.change(screen.getByLabelText("Reps"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Weight (optional)"), { target: { value: "100" } });

  await act(async () => {
    fireEvent.click(screen.getByText("Log extra set"));
  });

  await waitFor(() => assert.equal((lastEventBody as { type?: string } | null)?.type, "EXTRA_SET_REPORT"));
  const posted = lastEventBody as { exercise_id?: string; reps?: number; load_value?: number; load_unit?: string } | null;
  assert.equal(posted?.exercise_id, "back_squat");
  assert.equal(posted?.reps, 3);
  assert.equal(posted?.load_value, 100);
  assert.equal(posted?.load_unit, "kg");

  await waitFor(() => screen.getByText("Extra set logged."));
});

test("adding an extra set with a negative load (assisted exercise) posts EXTRA_SET_REPORT with a negative load_value", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({
      started: true,
      completed_exercises: [baseExercise({ exercise_id: "back_squat", display_name: "Back squat" })],
      remaining_exercises: [baseExercise({ exercise_id: "bench_press", display_name: "Bench press" })],
      current_step: { type: "EXERCISE", exercise: baseExercise({ exercise_id: "bench_press", display_name: "Bench press" }) }
    }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Add extra set"));

  fireEvent.click(screen.getByText("Add extra set"));
  await waitFor(() => screen.getByText("Log extra set"));

  fireEvent.change(screen.getByLabelText("Reps"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Weight (optional)"), { target: { value: "-20" } });

  await act(async () => {
    fireEvent.click(screen.getByText("Log extra set"));
  });

  await waitFor(() => assert.equal((lastEventBody as { type?: string } | null)?.type, "EXTRA_SET_REPORT"));
  const posted = lastEventBody as { exercise_id?: string; reps?: number; load_value?: number; load_unit?: string } | null;
  assert.equal(posted?.load_value, -20);
  assert.equal(posted?.load_unit, "kg");

  await waitFor(() => screen.getByText("Extra set logged."));
});

test("logging an extra set that is a personal record shows a PR badge alongside the confirmation", async () => {
  seedActiveSession("session_1");
  installMocks({
    sessionState: baseSessionState({
      started: true,
      completed_exercises: [baseExercise({ exercise_id: "back_squat", display_name: "Back squat" })],
      remaining_exercises: [baseExercise({ exercise_id: "bench_press", display_name: "Bench press" })],
      current_step: { type: "EXERCISE", exercise: baseExercise({ exercise_id: "bench_press", display_name: "Bench press" }) }
    }),
    extraSetIsPr: true
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Add extra set"));

  fireEvent.click(screen.getByText("Add extra set"));
  await waitFor(() => screen.getByText("Log extra set"));

  fireEvent.change(screen.getByLabelText("Reps"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Weight (optional)"), { target: { value: "120" } });

  await act(async () => {
    fireEvent.click(screen.getByText("Log extra set"));
  });

  await waitFor(() => screen.getByText("Extra set logged."));
  assert.ok(screen.getByText("PR"));
});

test("adding a brand-new exercise not on the prescribed plan posts EXTRA_EXERCISE_REPORT with reps and load", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Add exercise"));

  fireEvent.click(screen.getByText("Add exercise"));
  await waitFor(() => screen.getByRole("option", { name: "Tricep pushdown" }));

  fireEvent.change(screen.getByLabelText("Exercise"), { target: { value: "tricep_pushdown" } });
  fireEvent.change(screen.getByLabelText("Reps"), { target: { value: "12" } });
  fireEvent.change(screen.getByLabelText("Weight (optional)"), { target: { value: "15" } });

  await act(async () => {
    fireEvent.click(screen.getByText("Log exercise"));
  });

  await waitFor(() => assert.equal((lastEventBody as { type?: string } | null)?.type, "EXTRA_EXERCISE_REPORT"));
  const posted = lastEventBody as { exercise_id?: string; reps?: number; load_value?: number; load_unit?: string } | null;
  assert.equal(posted?.exercise_id, "tricep_pushdown");
  assert.equal(posted?.reps, 12);
  assert.equal(posted?.load_value, 15);
  assert.equal(posted?.load_unit, "kg");

  await waitFor(() => screen.getByText("Tricep pushdown added."));
});

test("a squat swapped for a front squat because the rack is taken: the athlete logs the front squat's own sets, then marks it done as the swap", async () => {
  seedActiveSession("session_1");
  const posted: Record<string, unknown>[] = [];
  let substitutionBody: { unavailable_equipment_ids?: string[] } | undefined;
  installMocks({
    sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: baseExercise({ resolved_load: { value: 140, unit: "kg" }, intensity: { type: "percent_1rm", value: 80 } }) } }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") posted.push(body as Record<string, unknown>);
      if (path.endsWith("/substitution-request")) substitutionBody = body as { unavailable_equipment_ids?: string[] };
    }
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  fireEvent.click(screen.getByText("Swap exercise"));
  await waitFor(() => screen.getByText("Squat rack"));
  assert.equal(screen.queryByText("Kettlebell"), null, "only the kit this exercise uses is offered");
  assert.equal((document.getElementById("checkSubstitutionButton") as HTMLButtonElement).disabled, true, "nothing ticked yet");

  await act(async () => {
    fireEvent.click(screen.getByLabelText(/Squat rack/u));
  });
  await act(async () => {
    fireEvent.click(screen.getByText("Find a swap"));
  });

  await waitFor(() => screen.getByText("Use Front squat instead"));
  assert.deepEqual(substitutionBody?.unavailable_equipment_ids, ["squat_rack"]);
  assert.equal(screen.queryByText("Complete with substitute"), null, "a swap isn't marked done before its sets are logged");

  await act(async () => {
    fireEvent.click(screen.getByText("Use Front squat instead"));
  });
  assert.equal(posted.length, 0, "choosing a swap records nothing yet");
  assert.equal(document.querySelector(".exercise-focus h3")?.textContent, "Front squat");
  assert.ok(screen.getByText("In place of Back squat. This is a different exercise, so pick a weight for it."));
  assert.equal((screen.getByLabelText("Set 1 load (kg)") as HTMLInputElement).value, "", "the back squat's 140 kg isn't offered for the front squat");
  assert.equal((screen.getByLabelText("Set 1 load (kg)") as HTMLInputElement).placeholder, "kg", "a weight is asked for, not bodyweight");
  assert.ok(screen.getByText("Enter the weight you lift - it carries over to your next sets."));
  assert.equal(screen.queryByText("Swap exercise"), null);

  await act(async () => {
    fireEvent.change(screen.getByLabelText("Set 1 load (kg)"), { target: { value: "100" } });
  });
  await act(async () => {
    fireEvent.click(screen.getByText("Log set 1"));
  });
  await waitFor(() => assert.equal(posted.length, 1));
  const { client_request_id: _id, ...logged } = posted[0];
  assert.deepEqual(logged, { type: "SET_LOG_REPORT", exercise_id: "front_squat", set_index: 1, reps: 5, load_value: 100, load_unit: "kg", substitute_for: "back_squat", substitution_edge_id: "edge_1" });

  await act(async () => {
    fireEvent.click(screen.getByText("Mark exercise complete"));
  });
  await act(async () => {
    fireEvent.click(screen.getByText("Mark done anyway"));
  });
  await waitFor(() => assert.equal(posted.length, 2));
  const { client_request_id: _completeId, ...completed } = posted[1];
  assert.deepEqual(completed, { type: "COMPLETE_EXERCISE", exercise_id: "back_squat", substituted_exercise_id: "front_squat", substitution_edge_id: "edge_1" });
});

test("an athlete who picks a swap by mistake goes back to the planned exercise before logging a set", async () => {
  seedActiveSession("session_1");
  const posted: unknown[] = [];
  installMocks({ sessionState: baseSessionState({ started: true }), onEvent: (path, method, body) => { if (path.endsWith("/events") && method === "POST") posted.push(body); } });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  fireEvent.click(screen.getByText("Swap exercise"));
  await waitFor(() => screen.getByText("Squat rack"));
  await act(async () => { fireEvent.click(screen.getByLabelText(/Squat rack/u)); });
  await act(async () => { fireEvent.click(screen.getByText("Find a swap")); });
  await waitFor(() => screen.getByText("Use Front squat instead"));
  await act(async () => { fireEvent.click(screen.getByText("Use Front squat instead")); });
  await act(async () => { fireEvent.click(screen.getByText("Do Back squat after all")); });
  assert.equal(document.querySelector(".exercise-focus h3")?.textContent, "Back squat");
  assert.equal(screen.queryByTestId("swap-note"), null);
  assert.equal(posted.length, 0);
});

test("a swap with sets already logged is still shown as the swap after the page reloads", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true, set_logs: { front_squat: [{ set_index: 1, reps: 5, load_value: 100, load_unit: "kg", substitute_for: "back_squat", substitution_edge_id: "edge_1", is_pr: false }] } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("swap-note"));
  assert.equal(document.querySelector(".exercise-focus h3")?.textContent, "Front squat");
  assert.ok(screen.getByText("Sets logged: 1 of 4"));
  assert.equal(screen.queryByText("Do Back squat after all"), null, "no going back once the swap's sets are logged");
});

test("a substitute that's already in today's session can't stand in for another exercise", async () => {
  seedActiveSession("session_1");
  const squat = baseExercise();
  installMocks({ sessionState: baseSessionState({ started: true, remaining_exercises: [squat, baseExercise({ exercise_id: "front_squat", display_name: "Front squat" })] }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  fireEvent.click(screen.getByText("Swap exercise"));
  await waitFor(() => screen.getByText("Squat rack"));
  await act(async () => { fireEvent.click(screen.getByLabelText(/Squat rack/u)); });
  await act(async () => { fireEvent.click(screen.getByText("Find a swap")); });
  await waitFor(() => screen.getByText("Front squat is already in this session, so it can't stand in for this one too. Skip this exercise, or ask your coach what to do instead."));
  assert.equal(screen.queryByText("Use Front squat instead"), null);
});

test("an exercise with no swap set up says so straight away, instead of asking about kit", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true }), noSubstitutes: true });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  fireEvent.click(screen.getByText("Swap exercise"));
  await waitFor(() => screen.getByTestId("no-substitute"));
  assert.equal(document.getElementById("checkSubstitutionButton"), null);
});

test("a main lift (squat, bench, deadlift) is never swapped, and the athlete is told why", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true }), noSubstitutes: "main_lift" });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  fireEvent.click(screen.getByText("Swap exercise"));
  await waitFor(() => screen.getByTestId("main-lift-no-substitute"));
  assert.equal(screen.queryByTestId("no-substitute"), null);
});

test("exercises left out because a knee is still sore are named at the top, so a shorter session never looks broken (walkthrough 13)", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ pain_left_out: [
    { area: "knee", plan: "swap", from_exercise_id: "back_squat", from_display_name: "Back squat" },
    { area: "knee", plan: "swap", from_exercise_id: "paused_back_squat", from_display_name: "Paused back squat" }
  ] }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("pain-left-out-note"));
  assert.equal(screen.getByTestId("pain-left-out-note").textContent, "Left out today because your knee is still sore and there's nothing that trains the same without loading it: Back squat, Paused back squat.");
});

test("a coached athlete back after 10 days is told why their coach's session is lighter (walkthrough 13)", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ coach_programme_reentry: { reentry_week: true, gap_days: 10 } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("session-reentry"));
  assert.match(screen.getByTestId("session-reentry").textContent ?? "", /first week back after 10 days away/);
  assert.ok(screen.getByText("Re-entry week"));
});

test("video upload shows a factual validation error before any request when no file is chosen", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  fireEvent.click(screen.getByText("Record form-check video"));
  await waitFor(() => screen.getByText("Record a form-check video"));

  await act(async () => {
    fireEvent.click(screen.getByText("Upload video"));
  });

  await waitFor(() => screen.getByText("Choose a video to upload."));
});

test("video upload succeeds for a supported file and closes the panel", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  fireEvent.click(screen.getByText("Record form-check video"));
  await waitFor(() => screen.getByText("Record a form-check video"));

  assert.ok(screen.getByText("How to film your lifts"));
  const file = new File(["binary"], "form-check.mp4", { type: "video/mp4" });
  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  assert.equal(fileInput.hasAttribute("capture"), false, "a clip filmed earlier can be picked, not only a new one");
  fireEvent.change(fileInput, { target: { files: [file] } });

  await act(async () => {
    fireEvent.click(screen.getByText("Upload video"));
  });

  await waitFor(() => assert.equal(screen.queryByText("Record a form-check video"), null));
});

test("the return-decision step shows continue/finish controls instead of the usual action buttons", async () => {
  seedActiveSession("session_1");
  installMocks({
    sessionState: baseSessionState({ started: true, current_step: { type: "RETURN_DECISION" } })
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Continue this session?"));
  assert.ok(screen.getByText("Continue remaining work"));
  assert.ok(screen.getByText("Finish without remaining work"));
  assert.equal(screen.queryByText("Mark exercise complete"), null);
});

function groupExercise(overrides: Record<string, unknown> = {}) {
  return {
    exercise_id: "power_clean",
    display_name: "Power clean",
    segment: "working",
    ...overrides
  };
}

test("a complex GROUP_WORKOUT step shows every member exercise and a single Mark complex complete button, posting COMPLETE_GROUP once", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({
      started: true,
      current_step: {
        type: "GROUP_WORKOUT",
        group_id: "complex1",
        group_type: "complex",
        exercises: [groupExercise(), groupExercise({ exercise_id: "thruster", display_name: "Thruster" })]
      }
    }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Power clean + Thruster"));
  assert.ok(screen.getByText("Complex"));
  assert.equal(screen.queryByText("Mark exercise complete"), null);
  assert.ok(screen.getByText("Mark complex complete"));

  await act(async () => {
    fireEvent.click(screen.getByText("Mark complex complete"));
  });

  await waitFor(() => screen.getByText("Session complete"));
  assert.equal((lastEventBody as { type?: string } | null)?.type, "COMPLETE_GROUP");
  assert.equal((lastEventBody as { group_id?: string } | null)?.group_id, "complex1");
});

test("an amrap GROUP_WORKOUT step shows the shared time cap, rounds/extra-reps inputs, and posts AMRAP_RESULT_REPORT with the entered values", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({
      started: true,
      current_step: {
        type: "GROUP_WORKOUT",
        group_id: "amrapA",
        group_type: "amrap",
        time_cap_seconds: 720,
        exercises: [groupExercise({ exercise_id: "toes_to_bar", display_name: "Toes to bar" }), groupExercise({ exercise_id: "pull_up", display_name: "Pull-up" })]
      }
    }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Toes to bar + Pull-up"));
  assert.ok(screen.getByText("AMRAP 12 min"));
  assert.ok(screen.getByText("Time cap: 12 minutes"));

  await act(async () => {
    fireEvent.change(screen.getByLabelText("Rounds completed"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Extra reps"), { target: { value: "4" } });
  });

  await act(async () => {
    fireEvent.click(screen.getByText("Record AMRAP result"));
  });

  await waitFor(() => screen.getByText("Session complete"));
  const amrapBody = lastEventBody as { type?: string; group_id?: string; rounds_completed?: number; extra_reps?: number } | null;
  assert.equal(amrapBody?.type, "AMRAP_RESULT_REPORT");
  assert.equal(amrapBody?.group_id, "amrapA");
  assert.equal(amrapBody?.rounds_completed, 6);
  assert.equal(amrapBody?.extra_reps, 4);
});

test("an emom GROUP_WORKOUT step shows round-length/total-rounds and posts EMOM_RESULT_REPORT with the entered rounds completed/missed", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({
      started: true,
      current_step: {
        type: "GROUP_WORKOUT",
        group_id: "emom1",
        group_type: "emom",
        round_seconds: 60,
        total_rounds: 10,
        exercises: [groupExercise({ exercise_id: "kettlebell_deadlift", display_name: "Kettlebell deadlift" }), groupExercise({ exercise_id: "goblet_squat", display_name: "Goblet squat" })]
      }
    }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Kettlebell deadlift + Goblet squat"));
  assert.ok(screen.getByText("EMOM 10 × 60s"));
  assert.ok(screen.getByText("10 rounds, one every 60 seconds"));

  await act(async () => {
    fireEvent.change(screen.getByLabelText("Rounds completed"), { target: { value: "9" } });
    fireEvent.change(screen.getByLabelText("Rounds missed"), { target: { value: "1" } });
  });

  await act(async () => {
    fireEvent.click(screen.getByText("Record EMOM result"));
  });

  await waitFor(() => screen.getByText("Session complete"));
  const emomBody = lastEventBody as { type?: string; group_id?: string; rounds_completed?: number; rounds_missed?: number } | null;
  assert.equal(emomBody?.type, "EMOM_RESULT_REPORT");
  assert.equal(emomBody?.group_id, "emom1");
  assert.equal(emomBody?.rounds_completed, 9);
  assert.equal(emomBody?.rounds_missed, 1);
});

test("a for_time GROUP_WORKOUT step shows an elapsed-time input by default and posts FOR_TIME_RESULT_REPORT with it", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({
      started: true,
      current_step: {
        type: "GROUP_WORKOUT",
        group_id: "fortime1",
        group_type: "for_time",
        time_cap_seconds: 600,
        exercises: [groupExercise({ exercise_id: "toes_to_bar", display_name: "Toes to bar" }), groupExercise({ exercise_id: "pull_up", display_name: "Pull-up" })]
      }
    }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Toes to bar + Pull-up"));
  assert.ok(screen.getByText("For time, 10 min cap"));
  assert.ok(screen.getByText("Time cap: 10 minutes"));
  assert.equal((screen.getByText("Record for-time result") as HTMLButtonElement).disabled, true, "no time entered yet");

  // 8:00 typed as a clock reads it, not as 480 seconds.
  await act(async () => {
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "8" } });
  });

  await act(async () => {
    fireEvent.click(screen.getByText("Record for-time result"));
  });

  await waitFor(() => screen.getByText("Session complete"));
  const forTimeBody = lastEventBody as { type?: string; group_id?: string; elapsed_seconds?: number; hit_time_cap?: boolean } | null;
  assert.equal(forTimeBody?.type, "FOR_TIME_RESULT_REPORT");
  assert.equal(forTimeBody?.group_id, "fortime1");
  assert.equal(forTimeBody?.elapsed_seconds, 480);
  assert.equal(forTimeBody?.hit_time_cap, false);
});

test("a HYROX compromised run reads as rounds for time, in order", async () => {
  seedActiveSession("session_1");
  installMocks({
    sessionState: baseSessionState({
      started: true,
      current_step: {
        type: "GROUP_WORKOUT",
        group_id: "compromised",
        group_type: "for_time",
        time_cap_seconds: 3000,
        total_rounds: 4,
        exercises: [groupExercise({ exercise_id: "tempo_run", display_name: "Run" }), groupExercise({ exercise_id: "wall_ball", display_name: "Wall ball" })]
      }
    })
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Run + Wall ball"));
  assert.ok(screen.getByText("4 rounds for time, 50 min cap"));
  assert.equal(screen.getByTestId("rounds-for-time-order").textContent, "Do these in order, then start again - 4 times through.");
});

test("checking 'hit the time cap' on a for_time step hides the elapsed-time input and reports the group's own time cap as elapsed_seconds", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({
      started: true,
      current_step: {
        type: "GROUP_WORKOUT",
        group_id: "fortime1",
        group_type: "for_time",
        time_cap_seconds: 600,
        exercises: [groupExercise({ exercise_id: "toes_to_bar", display_name: "Toes to bar" }), groupExercise({ exercise_id: "pull_up", display_name: "Pull-up" })]
      }
    }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Toes to bar + Pull-up"));

  await act(async () => {
    fireEvent.click(screen.getByText("Hit the time cap before finishing"));
  });

  assert.equal(screen.queryByLabelText("Minutes"), null);

  await act(async () => {
    fireEvent.click(screen.getByText("Record for-time result"));
  });

  await waitFor(() => screen.getByText("Session complete"));
  const forTimeCapBody = lastEventBody as { type?: string; group_id?: string; elapsed_seconds?: number; hit_time_cap?: boolean } | null;
  assert.equal(forTimeCapBody?.type, "FOR_TIME_RESULT_REPORT");
  assert.equal(forTimeCapBody?.group_id, "fortime1");
  assert.equal(forTimeCapBody?.elapsed_seconds, 600);
  assert.equal(forTimeCapBody?.hit_time_cap, true);
});

test("a HYROX athlete who finishes in 18:42 types 18 and 42, and a time at or over the cap points them to the cap box", async () => {
  seedActiveSession("session_1");
  let lastEventBody: unknown = null;
  installMocks({
    sessionState: baseSessionState({
      started: true,
      current_step: {
        type: "GROUP_WORKOUT",
        group_id: "compromised",
        group_type: "for_time",
        time_cap_seconds: 1500,
        exercises: [groupExercise({ exercise_id: "tempo_run", display_name: "Tempo run" }), groupExercise({ exercise_id: "wall_ball", display_name: "Wall ball" })]
      }
    }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body;
    }
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Tempo run + Wall ball"));
  const record = () => screen.getByText("Record for-time result") as HTMLButtonElement;

  await act(async () => {
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "25" } });
  });
  assert.ok(screen.getByText(/at or over the 25 min cap/u));
  assert.equal(record().disabled, true);

  await act(async () => {
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "18" } });
  });
  await act(async () => {
    fireEvent.change(screen.getByLabelText("Seconds"), { target: { value: "42" } });
  });
  assert.equal(screen.queryByText(/at or over/u), null);
  assert.equal((screen.getByLabelText("Minutes") as HTMLInputElement).value, "18");
  assert.equal((screen.getByLabelText("Seconds") as HTMLInputElement).value, "42");

  await act(async () => {
    fireEvent.click(record());
  });
  await waitFor(() => screen.getByText("Session complete"));
  assert.equal((lastEventBody as { elapsed_seconds?: number }).elapsed_seconds, 1122);
});

function crossfitAmrapMember(overrides: Record<string, unknown> = {}) {
  return {
    exercise_id: "pull_up",
    display_name: "Pull-up",
    segment: "working",
    sets: 1,
    reps: 5,
    intensity: { type: "bodyweight" },
    rest_seconds: 0,
    group_id: "amrap1",
    group_type: "amrap",
    group_time_cap_seconds: 720,
    ...overrides
  };
}

test("the session order shows a timed group's cap once, on its first member, and hides placeholder sets/rest on its members", async () => {
  seedActiveSession("session_1");
  const warmUp = baseExercise({ exercise_id: "row_erg", display_name: "Row erg", segment: "warm_up" });
  const members = [
    crossfitAmrapMember(),
    crossfitAmrapMember({ exercise_id: "burpee", display_name: "Burpee" }),
    crossfitAmrapMember({ exercise_id: "air_squat", display_name: "Air squat", reps: 15 })
  ];
  installMocks({
    sessionState: baseSessionState({
      current_step: { type: "EXERCISE", exercise: warmUp },
      remaining_exercises: [warmUp, ...members]
    })
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Burpee"));
  assert.equal(screen.getAllByText("AMRAP 12 min").length, 1);
  assert.equal(screen.queryAllByText("Amrap").length, 0);
  assert.equal(screen.getAllByText("5 reps · Bodyweight").length, 2);
  assert.ok(screen.getByText("15 reps · Bodyweight"));
  // Ungrouped work keeps its sets/rest.
  assert.ok(screen.getAllByText("4 sets · 5–5 reps · 3:00 rest").length >= 1);
});

test("the session order labels EMOM and for-time groups with their rounds/cap", async () => {
  seedActiveSession("session_1");
  const emom = [
    crossfitAmrapMember({ exercise_id: "kettlebell_swing", display_name: "Kettlebell swing", group_id: "emom1", group_type: "emom", group_time_cap_seconds: undefined, group_round_seconds: 60, group_total_rounds: 10 }),
    crossfitAmrapMember({ exercise_id: "push_up", display_name: "Push-up", group_id: "emom1", group_type: "emom", group_time_cap_seconds: undefined, group_round_seconds: 60, group_total_rounds: 10 })
  ];
  const forTime = [
    crossfitAmrapMember({ exercise_id: "thruster", display_name: "Thruster", group_id: "ft1", group_type: "for_time", group_time_cap_seconds: 900 }),
    crossfitAmrapMember({ exercise_id: "box_jump", display_name: "Box jump", group_id: "ft1", group_type: "for_time", group_time_cap_seconds: 900 })
  ];
  installMocks({
    sessionState: baseSessionState({
      current_step: { type: "EXERCISE", exercise: baseExercise() },
      remaining_exercises: [baseExercise(), ...emom, ...forTime]
    })
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => screen.getByText("Box jump"));
  assert.equal(screen.getAllByText("EMOM 10 × 60s").length, 1);
  assert.equal(screen.getAllByText("For time, 15 min cap").length, 1);
});

test("a grouped current exercise's badge carries the group's timing, not just its type", async () => {
  seedActiveSession("session_1");
  const member = crossfitAmrapMember({ group_time_cap_seconds: 90 });
  installMocks({
    sessionState: baseSessionState({
      current_step: { type: "EXERCISE", exercise: member },
      remaining_exercises: [member]
    })
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => assert.ok(document.querySelector(".exercise-focus h3")));
  // Once in the current-work view, once in the session order.
  assert.equal(screen.getAllByText("AMRAP 1 min 30s").length, 2);
  assert.equal(screen.queryByText("1 sets"), null);
  assert.equal(screen.queryByText("0s rest"), null);
});

test("expanding how-to loads written instructions for the current exercise", async () => {
  seedActiveSession("session_1");
  installMocks({});
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => assert.ok(document.querySelector(".exercise-focus h3")));

  const details = document.querySelector("details.exercise-howto") as HTMLDetailsElement;
  await act(async () => {
    details.open = true;
    fireEvent(details, new Event("toggle", { bubbles: false }));
  });

  await waitFor(() => screen.getByText("Brace and descend."));
  assert.ok(screen.getByText("Chest up"));
});

test("an exercise name containing markup renders as inert text, never as HTML", async () => {
  seedActiveSession("session_1");
  installMocks({
    sessionState: baseSessionState({
      current_step: { type: "EXERCISE", exercise: baseExercise({ display_name: '<img src=x onerror="window.pwned=true">' }) }
    })
  });
  render(<AthleteSessionExecutionPanel />);

  await waitFor(() => assert.ok(document.querySelector(".exercise-focus h3")?.textContent?.includes("<img")));
  assert.equal((globalThis as Record<string, unknown>).pwned, undefined);
  assert.equal(document.querySelectorAll(".exercise-focus img").length, 0);
});

test("the RPE, Borg and CR10 panels and both Weight (optional) fields each show an info tooltip trigger", async () => {
  seedActiveSession("session_1");
  installMocks({
    sessionState: baseSessionState({
      started: true,
      completed_exercises: [baseExercise({ exercise_id: "back_squat", display_name: "Back squat" })],
      remaining_exercises: [baseExercise({ exercise_id: "bench_press", display_name: "Bench press" })],
      current_step: { type: "EXERCISE", exercise: baseExercise({ exercise_id: "bench_press", display_name: "Bench press" }) }
    })
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));

  fireEvent.click(screen.getByText("Report RPE"));
  await waitFor(() => screen.getByLabelText("About RPE"));
  fireEvent.click(screen.getByText("Cancel"));

  fireEvent.click(screen.getByText("Report Borg"));
  await waitFor(() => screen.getByLabelText("About the Borg scale"));
  fireEvent.click(screen.getByText("Cancel"));

  fireEvent.click(screen.getByText("Report CR10"));
  await waitFor(() => screen.getByLabelText("About CR10"));
  fireEvent.click(screen.getByText("Cancel"));

  fireEvent.click(screen.getByText("Add extra set"));
  await waitFor(() => screen.getByText("Log extra set"));
  assert.ok(screen.getByLabelText("About negative weight values"));
  fireEvent.click(screen.getByText("Cancel"));

  fireEvent.click(screen.getByText("Add exercise"));
  await waitFor(() => screen.getByLabelText("Reps"));
  assert.ok(screen.getByLabelText("About negative weight values"));
});

// --- Per-set logging (what the athlete actually lifted) ---

function squatSession(overrides: Record<string, unknown> = {}) {
  const squat = baseExercise({ sets: 4, rep_range: { minimum: 5, maximum: 5 }, intensity: { type: "percent_1rm", value: 80 }, resolved_load: { value: 144, unit: "kg" } });
  return baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: squat }, remaining_exercises: [squat], ...overrides });
}

test("a powerlifter logs a set as prescribed in one tap: 5 reps at the resolved 144 kg", async () => {
  const events: Record<string, unknown>[] = [];
  seedActiveSession("session_1");
  installMocks({ sessionState: squatSession(), onEvent: (path, method, body) => { if (method === "POST" && path.endsWith("/events")) events.push(body as Record<string, unknown>); } });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Sets logged: 0 of 4"));
  assert.equal((screen.getByLabelText("Set 1 reps") as HTMLInputElement).value, "5");
  assert.equal((screen.getByLabelText("Set 1 load (kg)") as HTMLInputElement).value, "144");

  await act(async () => {
    fireEvent.click(screen.getByText("Log set 1"));
  });
  await waitFor(() => assert.equal(events.length, 1));
  assert.deepEqual(
    { type: events[0].type, exercise_id: events[0].exercise_id, set_index: events[0].set_index, reps: events[0].reps, load_value: events[0].load_value, load_unit: events[0].load_unit },
    { type: "SET_LOG_REPORT", exercise_id: "back_squat", set_index: 1, reps: 5, load_value: 144, load_unit: "kg" }
  );
});

test("logging squat set 1 of 4 starts the rest between sets; logging the last set does not", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: squatSession() });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Sets logged: 0 of 4"));

  await act(async () => {
    fireEvent.click(screen.getByText("Log set 4"));
  });
  assert.equal(screen.queryByText("Resting"), null, "the last set's rest starts on completing the exercise");

  await act(async () => {
    fireEvent.click(screen.getByText("Log set 1"));
  });
  await waitFor(() => screen.getByText("Resting"));
  assert.ok(screen.getByText("3:00"));

  // Stop the real interval (see the rest timer test above).
  await act(async () => {
    fireEvent.click(screen.getByText("Skip rest"));
  });
});

test("a missed rep is one edit: set 3 logged as 3 reps, and 0 reps records a failed set", async () => {
  const events: Record<string, unknown>[] = [];
  seedActiveSession("session_1");
  installMocks({ sessionState: squatSession(), onEvent: (path, method, body) => { if (method === "POST" && path.endsWith("/events")) events.push(body as Record<string, unknown>); } });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Sets logged: 0 of 4"));

  fireEvent.change(screen.getByLabelText("Set 3 reps"), { target: { value: "3" } });
  await act(async () => {
    fireEvent.click(screen.getByText("Log set 3"));
  });
  fireEvent.change(screen.getByLabelText("Set 4 reps"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Set 4 load (kg)"), { target: { value: "147.5" } });
  await act(async () => {
    fireEvent.click(screen.getByText("Log set 4"));
  });
  await waitFor(() => assert.equal(events.length, 2));
  assert.deepEqual([events[0].set_index, events[0].reps, events[0].load_value], [3, 3, 144]);
  assert.deepEqual([events[1].set_index, events[1].reps, events[1].load_value], [4, 0, 147.5]);
});

test("invalid reps are refused on the spot and nothing is sent", async () => {
  const events: unknown[] = [];
  seedActiveSession("session_1");
  installMocks({ sessionState: squatSession(), onEvent: (path, method) => { if (method === "POST" && path.endsWith("/events")) events.push(path); } });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Sets logged: 0 of 4"));
  fireEvent.change(screen.getByLabelText("Set 1 reps"), { target: { value: "-1" } });
  await act(async () => {
    fireEvent.click(screen.getByText("Log set 1"));
  });
  assert.ok(screen.getByRole("alert"));
  assert.equal(events.length, 0);
});

test("logged sets show what was lifted, including a PR, and can be edited", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: squatSession({ set_logs: { back_squat: [
    { set_index: 1, reps: 5, load_value: 144, load_unit: "kg", is_pr: false },
    { set_index: 2, reps: 5, load_value: 147.5, load_unit: "kg", is_pr: true }
  ] } }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Sets logged: 2 of 4"));
  assert.ok(screen.getByText("5 reps × 144 kg"));
  assert.ok(screen.getByText("5 reps × 147.5 kg · PR"));
  assert.ok(screen.getByText("Log set 3"), "unlogged sets stay open");
  await act(async () => {
    fireEvent.click(screen.getAllByText("Edit")[0]);
  });
  assert.equal((screen.getByLabelText("Set 1 reps") as HTMLInputElement).value, "5", "editing starts from what was logged");
});

test("carries and holds are logged by completing them, not per set; nothing is logged before the session starts", async () => {
  const yoke = baseExercise({ exercise_id: "yoke_walk", display_name: "Yoke walk", sets: 4, reps: 1, rep_range: undefined, distance_value: 20, distance_unit: "meters" });
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: yoke }, remaining_exercises: [yoke] }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => assert.equal(document.querySelector(".exercise-focus h3")?.textContent, "Yoke walk"));
  assert.equal(screen.queryByText(/Sets logged/), null);
  cleanup();

  seedActiveSession("session_1");
  installMocks({ sessionState: squatSession({ started: false }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Start session"));
  assert.equal(screen.queryByText(/Sets logged/), null);
});

test("no signal in the gym basement: a logged set is saved on the phone and sent, once, when the connection comes back", async () => {
  const { __resetOfflineQueueForTests } = await import("../api/offlineSessionQueue");
  __resetOfflineQueueForTests();
  const sent: Record<string, unknown>[] = [];
  seedActiveSession("session_1");
  installMocks({ sessionState: squatSession(), onEvent: (path, method, body) => { if (method === "POST" && path.endsWith("/events")) sent.push(body as Record<string, unknown>); } });
  const online = globalThis.fetch;
  let offline = true;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (offline && String(input).endsWith("/events")) throw new TypeError("Failed to fetch");
    return online(input, init);
  }) as typeof fetch;

  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Sets logged: 0 of 4"));
  await act(async () => {
    fireEvent.click(screen.getByText("Log set 1"));
  });
  await screen.findByText("5 reps × 144 kg · saved on this phone");
  assert.equal(screen.getByTestId("offline-pending").textContent, "1 entry saved on this phone - it will send when you are back online.");
  assert.equal(sent.length, 0, "nothing reached the server");
  const queued = JSON.parse(window.localStorage.getItem("kolosseum.offlineSessionEvents.v1") ?? "[]");
  assert.equal(queued.length, 1);

  // A step action can't be queued: it says so, and the set stays saved.
  await act(async () => {
    fireEvent.click(screen.getByText("Mark exercise complete"));
  });
  await act(async () => {
    fireEvent.click(screen.getByText("Mark done anyway"));
  });
  await screen.findByText("No connection. Your sets and ratings are saved on this phone - finish this step when you're back online.");

  offline = false;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  await waitFor(() => assert.equal(screen.queryByTestId("offline-pending"), null));
  const setLogs = sent.filter((e) => e.type === "SET_LOG_REPORT");
  assert.equal(setLogs.length, 1, "sent once");
  assert.equal(setLogs[0].client_request_id, queued[0].client_request_id, "with its original request id, so a repeat is recorded once");
  assert.equal(window.localStorage.getItem("kolosseum.offlineSessionEvents.v1"), null);
  __resetOfflineQueueForTests();
});

test("reloaded upstairs, then no signal at all downstairs: the first set is still saved on the phone, not lost behind a 'saved' message (walkthrough 15)", async () => {
  const { __resetOfflineQueueForTests } = await import("../api/offlineSessionQueue");
  const { __forgetSessionCsrfForTests } = await import("../screens/athlete/useAthleteSessionExecution");
  __resetOfflineQueueForTests();
  __forgetSessionCsrfForTests();
  seedActiveSession("session_1");
  installMocks({ sessionState: squatSession() });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Sets logged: 0 of 4"));
  // Now nothing reaches the server - not even the account details the CSRF token comes from.
  globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
  await act(async () => {
    fireEvent.click(screen.getByText("Log set 1"));
  });
  await screen.findByText("5 reps × 144 kg · saved on this phone");
  const queued = JSON.parse(window.localStorage.getItem("kolosseum.offlineSessionEvents.v1") ?? "[]");
  assert.equal(queued.length, 1, "the set is kept");
  assert.equal(screen.queryByText(/finish this step when you're back online/), null, "no step-failed message for a set that was saved");
  __resetOfflineQueueForTests();
});

test("the day before a match, the session says it is a primer with no heavy leg work", async () => {
  seedActiveSession("session_1");
  const primer = baseExercise({ exercise_id: "countermovement_jump", display_name: "Countermovement jump", sets: 2, match_week: { role: "day_before", match_date: "2026-10-03", label: "Match day" } });
  installMocks({ sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: primer }, remaining_exercises: [primer] }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  assert.ok(screen.getByText("Day before your match - a short primer, no heavy leg work."));
  cleanup();
});

test("a CrossFitter who scaled today's AMRAP records it as scaled, so it is never compared with an Rx score", async () => {
  seedActiveSession("session_1");
  let lastEventBody: Record<string, unknown> | null = null;
  installMocks({
    sessionState: baseSessionState({
      started: true,
      current_step: {
        type: "GROUP_WORKOUT", group_id: "metcon", group_type: "amrap", time_cap_seconds: 720,
        exercises: [groupExercise({ exercise_id: "pull_up", display_name: "Pull-up" }), groupExercise({ exercise_id: "burpee", display_name: "Burpee" })]
      }
    }),
    onEvent: (path, method, body) => {
      if (path.endsWith("/events") && method === "POST") lastEventBody = body as Record<string, unknown>;
    }
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Pull-up + Burpee"));
  assert.equal((screen.getByLabelText("Rx (as prescribed)") as HTMLInputElement).checked, true, "Rx unless she says otherwise");
  await act(async () => {
    fireEvent.change(screen.getByLabelText("Rounds completed"), { target: { value: "7" } });
    fireEvent.click(screen.getByLabelText("Scaled (lighter load or easier movements)"));
  });
  await act(async () => {
    fireEvent.click(screen.getByText("Record AMRAP result"));
  });
  await waitFor(() => screen.getByText("Session complete"));
  assert.equal(lastEventBody?.type, "AMRAP_RESULT_REPORT");
  assert.equal(lastEventBody?.rounds_completed, 7);
  assert.equal(lastEventBody?.scaled, true);
});

test("in fight camp, a cut exercise says what was planned and why", async () => {
  seedActiveSession("session_1");
  const cut = baseExercise({ sets: 3, reps: 6, fight_camp: { fight_date: "2026-10-22", days_out: 21, planned_sets: 4, planned_reps: 10 } });
  installMocks({ sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise: cut }, remaining_exercises: [cut] }) });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  assert.ok(screen.getByText("Fight camp (21 days out): 4 × 10 cut to keep strength without building muscle mass."));
  cleanup();
});

test("how hard it was is one tap, in the programme's own scale, and what comes next is on the button", async () => {
  seedActiveSession("session_1");
  const exercise = { exercise_id: "back_squat", display_name: "Back squat", sets: 3, reps: 5, intensity: { type: "borg", value: 13 }, rest_seconds: 180 };
  installMocks({ sessionState: baseSessionState({ started: true, current_step: { type: "EXERCISE", exercise }, remaining_exercises: [exercise, { exercise_id: "row", display_name: "Barbell row", sets: 3, reps: 8 }] }) });
  const posts: Record<string, unknown>[] = [];
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST" && String(input).includes("/events")) posts.push(JSON.parse(String(init.body)));
    return inner(input, init);
  }) as typeof fetch;
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByTestId("effort-row"));
  assert.ok(screen.getByText("How hard? (Borg)"));
  assert.ok(screen.getByText("Next: Barbell row"));
  await act(async () => { fireEvent.click(screen.getByLabelText("Borg 15")); });
  await waitFor(() => assert.equal(screen.getByLabelText("Borg 15").getAttribute("aria-pressed"), "true"));
  assert.ok(posts.some((body) => JSON.stringify(body).includes('"borg_value":15')));
});

test("a leg curl swapped in for a Nordic curl asks for a leg curl's reps, not the Nordic's", async () => {
  seedActiveSession("session_1");
  installMocks({
    sessionState: baseSessionState({
      started: true,
      current_step: { type: "EXERCISE", exercise: baseExercise({ exercise_id: "nordic_curl", display_name: "Nordic curl", sets: 2, reps: 3, resolved_load: null, intensity: { type: "bodyweight" } }) },
      set_logs: { band_leg_curl: [{ set_index: 1, reps: 12, substitute_for: "nordic_curl", substitution_edge_id: "edge_1" }] }
    })
  });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("In place of Nordic curl. This is a different exercise, so pick a weight for it."));
  assert.equal(document.querySelector(".exercise-focus h3")?.textContent, "Band leg curl");
  const focus = document.querySelector(".exercise-focus")?.textContent ?? "";
  assert.match(focus, /12/u);
  assert.match(focus, /RPE 7/u);
  assert.equal((screen.getByLabelText("Set 2 reps") as HTMLInputElement).value, "12");
});

test("a rest from one session doesn't carry into the next one opened (live walk 21 Dec)", async () => {
  seedActiveSession("session_1");
  installMocks({ sessionState: baseSessionState({ started: true, set_logs: ALL_SETS_LOGGED }), completeLeavesWork: true });
  render(<AthleteSessionExecutionPanel />);
  await waitFor(() => screen.getByText("Mark exercise complete"));
  await act(async () => { fireEvent.click(screen.getByText("Mark exercise complete")); });
  await waitFor(() => screen.getByText("Resting"));

  // The same session refreshing keeps its rest.
  await act(async () => { document.dispatchEvent(new CustomEvent("kolosseum:today-changed")); });
  assert.ok(screen.getByText("Resting"));

  seedActiveSession("session_2");
  installMocks({ sessionState: baseSessionState({ session_id: "session_2" }) });
  await act(async () => { document.dispatchEvent(new CustomEvent("kolosseum:today-changed")); });
  await waitFor(() => assert.equal(screen.queryAllByText("Resting").length, 0));
});
