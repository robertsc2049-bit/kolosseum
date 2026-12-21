// DEV NOTE: athlete Today screen behavioral proof - replaces the source-text
// regex checks against the now-removed app.js renderToday()/
// renderTodayProgramme()/renderTodayResolvedLoad()/renderTodayNotes()/
// renderTodayEvent() rendering block.
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import {
  AthleteTodayCreateSessionButton,
  AthleteTodayEventCard,
  AthleteTodaySessionCard
} from "../screens/athlete/AthleteTodayPanel";

const ATHLETE_USER_ID = "athlete_test123";

function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 400): Response {
  return {
    ok,
    status,
    text: async () => JSON.stringify(body)
  } as Response;
}

function installMocks(today: Record<string, unknown>, sessionState?: Record<string, unknown>, trainingWeek?: Record<string, unknown>, relationships?: Array<Record<string, unknown>>) {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (trainingWeek && path === "/account/onboarding/training-week") return jsonResponse(trainingWeek);
    if (relationships && path === "/coach-workspace/relationships/mine") return jsonResponse({ ok: true, relationships });
    if (path.startsWith("/account/detail")) return jsonResponse({ account: { user_id: ATHLETE_USER_ID } });
    if (path.startsWith("/sessions/beta-athlete-today")) return jsonResponse({ ok: true, ...today });
    if (/\/sessions\/.+\/state$/u.test(path)) return jsonResponse(sessionState ?? {});
    return jsonResponse({ error: `unhandled_request_${path}` }, false, 404);
  }) as typeof fetch;
}

test.afterEach(() => {
  cleanup();
});

test("shows the unavailable empty state and a working retry when the fetch fails", async () => {
  globalThis.fetch = (async () => {
    throw new Error("network down");
  }) as typeof fetch;

  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByText("Today is unavailable right now"));
  assert.ok(screen.getByText("Your current programme could not be loaded. Try again in a moment."));

  installMocks({ state: "no_session", assignment: null, session: null, event: null, notes: [] });
  const retryButton = screen.getByText("Retry");
  await act(async () => {
    retryButton.click();
  });

  await waitFor(() => screen.getByText("No session is open"));
});

test("shows the correct copy and badge for every declared message state", async () => {
  const cases: Array<[string, string, string]> = [
    ["no_current_assignment", "No programme yet", "No programme"],
    ["relationship_ended", "Your coaching has ended", "Coaching ended"],
    ["missing_strength_reference", "Waiting on a strength reference", "Reference needed"],
    ["programme_complete", "Programme complete", "Complete"],
    ["no_session", "No session is open", "No session"],
    ["session_already_complete", "Session done", "Session done"]
  ];

  for (const [stateValue, heading, badgeLabel] of cases) {
    installMocks({ state: stateValue, assignment: null, session: null, event: null, notes: [] });
    const { unmount } = render(<AthleteTodaySessionCard />);
    await waitFor(() => screen.getByRole("heading", { name: heading }));
    const badge = document.querySelector(".badge");
    assert.equal(badge?.textContent, badgeLabel);
    unmount();
  }
});

// Walkthrough of 14 Dec: after coaching ended, Today only said "contact your
// coach" - no way to keep training.
test("after coaching ends the athlete can choose to train on their own, and My training reloads", async () => {
  installMocks({ state: "relationship_ended", coach_user_id: "coach_1", assignment: null, session: null, event: null, notes: [] });
  const base = globalThis.fetch;
  const posted: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/account/onboarding/train-on-my-own" && init?.method === "POST") {
      posted.push(path);
      return jsonResponse({ current_effective_declaration: { fields: { execution_scope: "individual" } } });
    }
    return base(input, init);
  }) as typeof fetch;
  let scopeChanged = 0;
  const onScope = () => { scopeChanged += 1; };
  document.addEventListener("kolosseum:training-scope-changed", onScope);
  try {
    render(<AthleteTodaySessionCard />);
    await waitFor(() => screen.getByRole("heading", { name: "Your coaching has ended" }));
    assert.match(screen.getByText(/Your coach no longer sets your sessions/u).textContent ?? "", /keep training on your own/u);
    assert.equal(screen.queryByText(/Contact your coach/u), null);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Train on my own" })); });
    await waitFor(() => assert.deepEqual(posted, ["/account/onboarding/train-on-my-own"]));
    await waitFor(() => assert.equal(scopeChanged, 1));
  }
  finally {
    document.removeEventListener("kolosseum:training-scope-changed", onScope);
  }
});

test("while a coach still has them, the switch is refused in plain words", async () => {
  installMocks({ state: "relationship_ended", coach_user_id: "coach_1", assignment: null, session: null, event: null, notes: [] });
  const base = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/account/onboarding/train-on-my-own") return jsonResponse({ ok: false, error: "athlete_onboarding_coach_still_active" }, false, 409);
    return base(input, init);
  }) as typeof fetch;
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByRole("button", { name: "Train on my own" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Train on my own" })); });
  const alert = await waitFor(() => screen.getByRole("alert"));
  assert.equal(alert.textContent, "You still have a coach, so they set your sessions. End the coaching on your profile first.");
});

test("a coached athlete with today's session open is not offered a second session", async () => {
  installMocks({
    state: "ok",
    coach_user_id: "coach_1",
    assignment: { template_name: "Base Block", activity_id: "powerlifting" },
    session: { session_id: "session_1", template_session_title: "Squat day" },
    event: null,
    notes: []
  }, {});
  const { container, unmount } = render(<AthleteTodayCreateSessionButton />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  assert.equal(container.querySelector("button"), null);
  unmount();
});

test("the create-session button reflects each state's label and dispatches the reverse bridge on click", async () => {
  const cases: Array<[string, string]> = [
    ["no_current_assignment", "Create session"],
    ["no_session", "Start session"],
    ["session_already_complete", "Start next session"],
    ["ok", "Create another session"]
  ];

  for (const [stateValue, label] of cases) {
    installMocks({
      state: stateValue,
      assignment: stateValue === "ok" ? { template_name: "Base Block", activity_id: "powerlifting" } : null,
      session: stateValue === "ok" ? { session_id: "session_1", template_session_title: "Squat day" } : null,
      event: null,
      notes: []
    }, {});
    const { unmount } = render(<AthleteTodayCreateSessionButton />);
    await waitFor(() => screen.getByText(label));
    unmount();
  }

  installMocks({ state: "no_current_assignment", assignment: null, session: null, event: null, notes: [] });
  render(<AthleteTodayCreateSessionButton />);
  const button = await screen.findByText("Create session");

  let dispatched = false;
  document.addEventListener("kolosseum:create-session", () => {
    dispatched = true;
  });

  await act(async () => {
    button.click();
  });

  assert.equal(dispatched, true);
});

test("an active session shows activity, title, real completed/remaining/dropped counts and resolved load", async () => {
  installMocks(
    {
      state: "ok",
      assignment: { template_name: "Peak Block", template_version: 2, activity_id: "powerlifting" },
      session: {
        session_id: "session_1",
        template_session_title: "Heavy squat day",
        template_session_coaching_notes: "Focus on bar speed",
        template_block_name: "Block 2",
        template_week_index_global: 3,
        template_session_index: 1,
        total_session_count: 12,
        planned_items: [
          {
            resolved_load: {
              value: 120,
              unit: "kg",
              source: { source_type: "training_max", effective_date: "2026-01-01" }
            }
          }
        ]
      },
      event: null,
      notes: []
    },
    {
      completed_exercises: ["a", "b"],
      remaining_exercises: ["c"],
      dropped_exercises: [],
      started: true
    }
  );

  render(<AthleteTodaySessionCard />);

  await waitFor(() => screen.getByText("Heavy squat day"));

  assert.ok(screen.getByText("Peak Block"));
  assert.match(document.body.textContent ?? "", /Block: Block 2/u);
  assert.match(document.body.textContent ?? "", /Week 3/u);
  assert.match(document.body.textContent ?? "", /Session 2 of 12/u);
  assert.ok(screen.getByText("Focus on bar speed"));
  assert.ok(screen.getByText("2 of 3 exercises done"));
  assert.match(document.body.textContent ?? "", /120 kg/u);
  assert.ok(screen.getByText("Continue session"));
  assert.match(document.body.textContent ?? "", /worked out from your max/u);
  assert.doesNotMatch(document.body.textContent ?? "", /training max|tested max/u, "the max itself is not shown beside the weight");
  assert.ok(screen.getByText("In progress"));
  assert.ok(screen.getByLabelText("About today's working weight"));
});

test("the 'Open session' button clicks the sidebar's session nav item rather than reimplementing navigation", async () => {
  document.body.innerHTML = '<button data-view="session"></button>';
  const navButton = document.querySelector('[data-view="session"]') as HTMLButtonElement;
  let navClicked = false;
  navButton.addEventListener("click", () => {
    navClicked = true;
  });

  installMocks(
    {
      state: "ok",
      assignment: { template_name: "Peak Block", activity_id: "powerlifting" },
      session: { session_id: "session_1", template_session_title: "Squat day" },
      event: null,
      notes: []
    },
    { completed_exercises: [], remaining_exercises: [], dropped_exercises: [] }
  );

  render(<AthleteTodaySessionCard />);
  const openButton = await screen.findByText("Open session");

  await act(async () => {
    openButton.click();
  });

  assert.equal(navClicked, true);
});

test("advisory notes from the coach render as inert text with their date, never as HTML", async () => {
  installMocks({
    state: "no_current_assignment",
    assignment: null,
    session: null,
    event: null,
    notes: [
      { note_id: "note_1", note_text: '<img src=x onerror="window.pwned=true">', created_at_iso8601: "2026-01-05T10:00:00.000Z" }
    ]
  });

  render(<AthleteTodaySessionCard />);

  await waitFor(() => screen.getByText(/img src=x/iu));

  assert.equal((globalThis as Record<string, unknown>).pwned, undefined);
  assert.equal(document.querySelectorAll("img").length, 0);
});

test("the event card is absent when there is no event, and shows the unavailable variant separately from an active one", async () => {
  installMocks({ state: "no_current_assignment", assignment: null, session: null, event: null, notes: [] });
  const { container, unmount } = render(<AthleteTodayEventCard />);
  await waitFor(() => {
    assert.equal(container.textContent, "");
  });
  unmount();

  installMocks({
    state: "no_current_assignment",
    assignment: null,
    session: null,
    notes: [],
    event: { status: "unavailable", event_id: "event_1", reason: "event_cancelled" }
  });
  render(<AthleteTodayEventCard />);
  await waitFor(() => screen.getByText("This event is no longer available"));
  assert.ok(screen.getByText("Event Cancelled"));
});

test("an active event shows its type, countdown, name and date/location", async () => {
  const eventDate = new Date();
  eventDate.setUTCDate(eventDate.getUTCDate() + 10);

  installMocks({
    state: "no_current_assignment",
    assignment: null,
    session: null,
    notes: [],
    event: {
      status: "active",
      event_id: "event_1",
      event_type: "powerlifting_meet",
      event_name: "Regional Meet",
      event_date: eventDate.toISOString().slice(0, 10),
      location: "Sheffield"
    }
  });

  render(<AthleteTodayEventCard />);

  await waitFor(() => screen.getByText("Regional Meet"));
  assert.ok(screen.getByText("Powerlifting Meet"));
  assert.match(document.body.textContent ?? "", /Sheffield/u);
});

test("a self-coached athlete with nothing assigned is pointed at building their training, not told to ask a coach", async () => {
  installMocks({ state: "no_current_assignment", assignment: null, session: null, event: null, notes: [] }, undefined, undefined, []);
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByRole("heading", { name: "Your training" }));
  assert.equal(document.querySelector(".badge")?.textContent, "Self-coached");
  assert.doesNotMatch(document.body.textContent ?? "", /Ask your coach/u);

  let opened = false;
  const nav = document.createElement("button");
  nav.id = "athleteOnboardingNav";
  nav.addEventListener("click", () => { opened = true; });
  document.body.appendChild(nav);
  await act(async () => { screen.getByRole("button", { name: "My training" }).click(); });
  assert.equal(opened, true, "Build your training opens Declarations");
  nav.remove();
});

test("a coach session (the card is always mounted) never requests the athlete-only relationships/mine endpoint", async () => {
  const requested: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    requested.push(path);
    if (path.startsWith("/account/detail")) return jsonResponse({ account: { user_id: "coach_1", actor_type: "coach" } });
    if (path.startsWith("/sessions/beta-athlete-today")) return jsonResponse({ ok: true, state: "no_current_assignment", assignment: null, session: null, event: null, notes: [] });
    return jsonResponse({ error: "forbidden" }, false, 403);
  }) as typeof fetch;
  render(<AthleteTodaySessionCard />);
  await waitFor(() => assert.ok(requested.some((path) => path.startsWith("/sessions/beta-athlete-today"))));
  await act(async () => {
    document.dispatchEvent(new CustomEvent("kolosseum:today-changed"));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  assert.deepEqual(requested.filter((path) => path.includes("/relationships/mine")), []);
});

test("a coached athlete still waiting for a programme is told to ask their coach", async () => {
  installMocks({ state: "no_current_assignment", assignment: null, session: null, event: null, notes: [] }, undefined, undefined, [{ relationship_state: "accepted", coach_display_name: "Sam Carter" }]);
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByRole("heading", { name: "No programme yet" }));
  assert.match(document.body.textContent ?? "", /Ask them to assign one/u);
  assert.equal(screen.queryByRole("button", { name: "My training" }), null);
});

test("refetches when kolosseum:today-changed fires", async () => {
  installMocks({ state: "no_current_assignment", assignment: null, session: null, event: null, notes: [] });
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByText("No programme yet"));

  installMocks({ state: "no_session", assignment: null, session: null, event: null, notes: [] });

  act(() => {
    document.dispatchEvent(new CustomEvent("kolosseum:today-changed"));
  });

  await waitFor(() => screen.getByText("No session is open"));
});

test("refetches once a same-tab sign-in completes", async () => {
  installMocks({ state: "no_current_assignment", assignment: null, session: null, event: null, notes: [] });
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByText("No programme yet"));

  installMocks({ state: "no_session", assignment: null, session: null, event: null, notes: [] });

  act(() => {
    document.dispatchEvent(new CustomEvent("kolosseum:entry-auth-succeeded"));
  });

  await waitFor(() => screen.getByText("No session is open"));
});

test("a self-coached athlete with no week chooses today's exercises before the session starts, and they go with the request", async () => {
  installMocks({ state: "no_session", coach_user_id: null, assignment: null, session: null, event: null, notes: [] }, {},
    { week: null, programme_in_progress: false, exercise_options: [{ exercise_id: "back_squat", label: "Back squat" }, { exercise_id: "pull_up", label: "Pull-up" }] });
  let detail: unknown = null;
  const listener = (event: Event) => { detail = (event as CustomEvent).detail; };
  document.addEventListener("kolosseum:create-session", listener);
  render(<AthleteTodayCreateSessionButton />);
  const startButton = await screen.findByText("Start session");
  await act(async () => {
    startButton.click();
  });
  await screen.findByText("What are you training today?");
  assert.equal(detail, null, "nothing starts until they've chosen");
  fireEvent.change(screen.getByLabelText("Today exercise 1"), { target: { value: "back_squat" } });
  fireEvent.change(screen.getByLabelText("Today exercise 1 reps"), { target: { value: "5" } });
  fireEvent.click(screen.getByText("Add exercise"));
  fireEvent.change(screen.getByLabelText("Today exercise 2"), { target: { value: "pull_up" } });
  await act(async () => {
    fireEvent.click(screen.getByText("Start session"));
  });
  assert.deepEqual(detail, { todays_exercises: [{ exercise_id: "back_squat", sets: 3, reps: 5 }, { exercise_id: "pull_up", sets: 3, reps: 8 }] });
  document.removeEventListener("kolosseum:create-session", listener);
});

test("an athlete with a coach, or with a week of their own, starts straight away", async () => {
  for (const [today, week] of [
    [{ state: "no_session", coach_user_id: "coach_1", assignment: null, session: null, event: null, notes: [] }, { week: null, programme_in_progress: false, exercise_options: [] }],
    [{ state: "no_session", coach_user_id: null, assignment: null, session: null, event: null, notes: [] }, { week: { week_id: "w", days: [] }, programme_in_progress: false, exercise_options: [] }]
  ] as const) {
    installMocks(today, {}, week);
    let dispatched = false;
    const listener = () => { dispatched = true; };
    document.addEventListener("kolosseum:create-session", listener);
    const { unmount } = render(<AthleteTodayCreateSessionButton />);
    const startButton = await screen.findByText("Start session");
    await act(async () => {
      startButton.click();
    });
    await waitFor(() => assert.equal(dispatched, true));
    assert.equal(screen.queryByText("What are you training today?"), null);
    document.removeEventListener("kolosseum:create-session", listener);
    unmount();
  }
});

test("an athlete who chose a coach and is waiting for one isn't told they train without a coach (walkthrough 10)", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/coach-workspace/relationships/mine") return jsonResponse({ ok: true, relationships: [] });
    if (path === "/account/onboarding/") return jsonResponse({ current_effective_declaration: { fields: { execution_scope: "coach_managed" } } });
    if (path.startsWith("/account/detail")) return jsonResponse({ account: { user_id: ATHLETE_USER_ID } });
    if (path.startsWith("/sessions/beta-athlete-today")) return jsonResponse({ ok: true, state: "no_current_assignment", assignment: null, session: null, event: null, notes: [] });
    return jsonResponse({ error: `unhandled_request_${path}` }, false, 404);
  }) as typeof fetch;
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByRole("heading", { name: "Waiting for your coach" }));
  assert.equal(document.querySelector(".badge")?.textContent, "Waiting for coach");
  assert.doesNotMatch(document.body.textContent ?? "", /training without a coach/u);
  assert.equal(screen.queryByRole("button", { name: "My training" }), null);
});

test("an athlete waiting for a coach can accept the coach's invitation right on Today, where the invitation notification lands (walkthrough 12)", async () => {
  let accepted = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/coach-workspace/relationships/mine") return jsonResponse({ ok: true, relationships: [] });
    if (path === "/coach-workspace/relationship-invitations" && (init?.method ?? "GET") === "GET") {
      return jsonResponse({ ok: true, invitations: accepted ? [] : [{ relationship_id: "rel_1", coach_user_id: "coach_1", coach_display_name: "Casey Coach", coach_email: "casey@example.test" }] });
    }
    if (path === "/coach-workspace/relationship-invitations/rel_1/accept") { accepted = "rel_1"; return jsonResponse({ ok: true }); }
    if (path === "/account/onboarding/") return jsonResponse({ current_effective_declaration: { fields: { execution_scope: "coach_managed" } } });
    if (path.startsWith("/account/detail")) return jsonResponse({ account: { user_id: ATHLETE_USER_ID }, csrf_token: "csrf" });
    if (path.startsWith("/sessions/beta-athlete-today")) return jsonResponse({ ok: true, state: "no_current_assignment", assignment: null, session: null, event: null, notes: [] });
    return jsonResponse({ error: `unhandled_request_${path}` }, false, 404);
  }) as typeof fetch;
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByText("Casey Coach invited you to train with them"));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Accept" })); });
  await waitFor(() => assert.equal(accepted, "rel_1"));
});

test("a self-coached athlete a coach invites sees the invitation on Today too, where the notification lands (live walk 17 Dec)", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/coach-workspace/relationships/mine") return jsonResponse({ ok: true, relationships: [] });
    if (path === "/coach-workspace/relationship-invitations" && (init?.method ?? "GET") === "GET") {
      return jsonResponse({ ok: true, invitations: [{ relationship_id: "rel_1", coach_user_id: "coach_1", coach_display_name: "Casey Coach", coach_email: "casey@example.test" }] });
    }
    if (path === "/account/onboarding/") return jsonResponse({ current_effective_declaration: { fields: { execution_scope: "individual" } } });
    if (path.startsWith("/account/detail")) return jsonResponse({ account: { user_id: ATHLETE_USER_ID }, csrf_token: "csrf" });
    if (path.startsWith("/sessions/beta-athlete-today")) return jsonResponse({ ok: true, state: "no_current_assignment", own_week: true, assignment: null, session: null, event: null, notes: [] });
    return jsonResponse({ error: `unhandled_request_${path}` }, false, 404);
  }) as typeof fetch;
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByText("Casey Coach invited you to train with them"));
  assert.ok(screen.getByRole("button", { name: "Accept" }));
});

test("a self-coached session that's started but not finished is continued, never started again on top (walkthrough 11)", async () => {
  installMocks({ state: "no_current_assignment", assignment: null, session: { action: "continue", session_id: "s_half_done" }, event: null, notes: [] }, undefined, undefined, []);
  let created = 0;
  const onCreate = () => { created += 1; };
  document.addEventListener("kolosseum:create-session", onCreate);
  try {
    render(<><AthleteTodayCreateSessionButton /><AthleteTodaySessionCard /></>);
    await waitFor(() => screen.getByRole("heading", { name: "Session in progress" }));
    assert.equal(document.querySelector(".badge")?.textContent, "In progress");
    const buttons = screen.getAllByRole("button", { name: "Continue session" });
    assert.equal(buttons.length, 1, "one way back in, no Create session");
    assert.equal(screen.queryByRole("button", { name: "Create session" }), null);

    let opened = false;
    const nav = document.createElement("button");
    nav.dataset.view = "session";
    nav.addEventListener("click", () => { opened = true; });
    document.body.prepend(nav);
    await act(async () => { buttons[0].click(); });
    assert.equal(opened, true, "opens the session screen");
    assert.equal(created, 0, "no new session");
    nav.remove();
  }
  finally {
    document.removeEventListener("kolosseum:create-session", onCreate);
  }
});

// 2026-11-22 walkthrough: the self-coached card still said generated sessions
// "fill in until you do" after the athlete had built their week.
test("once a self-coached athlete has built their week, the card says their sessions follow it", async () => {
  installMocks({ state: "no_current_assignment", own_week: true, assignment: null, session: null, event: null, notes: [] }, undefined, undefined, []);
  render(<AthleteTodaySessionCard />);
  await screen.findByText(/your sessions follow the training week you built in My training/u);
  assert.doesNotMatch(document.body.textContent ?? "", /fill in until you do/u);
});

// 2026-11-22 walkthrough: back after 12 days, the athlete only learned their
// session was lighter once they had started it.
test("back after a break, the card says the next sessions are lighter before they start", async () => {
  // It stays up for the rest of that week, after they've trained again too, so
  // it can't say how long ago their last session was.
  installMocks({ state: "session_already_complete", reentry: { gap_days: 12, long_layoff: false }, assignment: { template_name: "Strength block", activity_id: "powerlifting" }, session: { action: "start_next" }, event: null, notes: [] });
  render(<AthleteTodaySessionCard />);
  const note = await screen.findByTestId("today-reentry-note");
  assert.match(note.textContent ?? "", /first week back after 12 days away, so this week's sessions are lighter: fewer sets and less weight/u);
  assert.doesNotMatch(note.textContent ?? "", /since your last session/u);
});

test("no break, no welcome-back note", async () => {
  installMocks({ state: "session_already_complete", assignment: { template_name: "Strength block", activity_id: "powerlifting" }, session: { action: "start_next" }, event: null, notes: [] });
  render(<AthleteTodaySessionCard />);
  await screen.findByText("Session done", { selector: "h3" });
  assert.equal(screen.queryByTestId("today-reentry-note"), null);
});

test("Today lists a sprint's distance and a hold's time, by the names the session uses (live walk 21 Dec)", async () => {
  installMocks({
    state: "ok", coach_user_id: "coach_1", assignment: { template_name: "Off-season", activity_id: "football_soccer" }, event: null, notes: [],
    session: { action: "start", session_id: "session_1", planned_items: [
      { exercise_id: "ten_metre_acceleration", display_name: "10-metre acceleration", sets: 4, distance_value: 10, distance_unit: "metres", intensity: { type: "bodyweight" } },
      { exercise_id: "copenhagen_plank", display_name: "Copenhagen plank", sets: 2, duration_seconds: 20, intensity: { type: "rpe", value: 6 } }
    ] }
  });
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByText("10-metre acceleration"));
  assert.ok(screen.getByText("4 × 10 m"));
  assert.ok(screen.getByText("2 × 20 s, RPE 6"));
});

test("a session open when the coaching ended can still be finished from Today (live walk 21 Dec)", async () => {
  installMocks({ state: "relationship_ended", coach_user_id: "coach_1", assignment: null, session: { action: "continue", session_id: "session_1" }, event: null, notes: [] });
  render(<AthleteTodaySessionCard />);
  await waitFor(() => screen.getByRole("button", { name: "Finish the session you started" }));
  assert.ok(screen.getByRole("button", { name: "Train on my own" }));
  cleanup();
  render(<AthleteTodayCreateSessionButton />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  assert.deepEqual(screen.queryAllByRole("button", { name: /session/iu }).map((node) => node.textContent), [], "no new session from a programme that has stopped");
});
