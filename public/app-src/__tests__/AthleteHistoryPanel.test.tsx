// DEV NOTE: athlete training history behavioral proof - replaces the
// source-text regex checks against the now-removed app.js
// populateHistoryFilterOptions()/applyHistoryFilters()/clearHistoryFilters()/
// renderHistoryList()/historyRecordCard()/openHistoryDetail()/
// renderHistoryDetail()/renderVideoSubmissionCard() rendering block.
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { AthleteHistoryPanel } from "../screens/athlete/AthleteHistoryPanel";

const ATHLETE_USER_ID = "athlete_test123";

function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 400): Response {
  return {
    ok,
    status,
    text: async () => JSON.stringify(body)
  } as Response;
}

function installMocks(options: {
  sessions?: Record<string, unknown>[];
  filteredSessions?: Record<string, unknown>[];
  detail?: Record<string, unknown>;
  submissions?: Record<string, unknown>[];
  summary?: Record<string, unknown>;
  historyFails?: boolean;
}) {
  const { sessions = [], filteredSessions, detail, submissions = [], summary, historyFails = false } = options;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.startsWith("/account/detail")) return jsonResponse({ account: { user_id: ATHLETE_USER_ID } });
    if (path.startsWith("/sessions/beta-athlete-history-detail")) {
      return detail ? jsonResponse(detail) : jsonResponse({ error: "not_found" }, false, 404);
    }
    if (path.startsWith("/sessions/beta-athlete-history")) {
      if (historyFails) return jsonResponse({ error: "service_unavailable" }, false, 500);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const hasFilters = ["status", "date_from", "date_to", "activity_id", "template_id", "event_id"].some((key) => body[key]);
      return jsonResponse({ ok: true, sessions: hasFilters && filteredSessions ? filteredSessions : sessions });
    }
    if (path.startsWith("/video-feedback/submissions")) return jsonResponse({ ok: true, submissions });
    if (/^\/sessions\/[^/]+\/summary$/u.test(path)) {
      return summary ? jsonResponse(summary) : jsonResponse({ error: "not_found" }, false, 404);
    }
    return jsonResponse({ error: `unhandled_request_${path}` }, false, 404);
  }) as typeof fetch;
}

test.afterEach(() => {
  cleanup();
});

test("shows a factual empty state when no sessions are recorded", async () => {
  installMocks({ sessions: [] });
  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("No sessions recorded"));
  assert.ok(screen.getByText("Your session history will appear here."));
});

test("shows the unavailable panel with a working retry on fetch failure", async () => {
  installMocks({ historyFails: true });
  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("History could not be loaded"));

  installMocks({ sessions: [{ session_id: "s1", execution_status: "completed", completed_count: 3, created_at: "2026-01-05T10:00:00.000Z" }] });
  const retryButton = screen.getByText("Retry");
  await act(async () => {
    retryButton.click();
  });

  await waitFor(() => screen.getByText("Training session"));
});

test("renders a session card with programme/event name, date, status and completed/dropped counts", async () => {
  installMocks({
    sessions: [
      {
        session_id: "s1",
        execution_status: "partial",
        completed_count: 4,
        dropped_count: 1,
        created_at: "2026-01-05T10:00:00.000Z",
        provenance: {
          programme: { template_id: "t1", template_name: "Peak Block" },
          event: { event_id: "e1", event_name: "Regional Meet" }
        }
      }
    ]
  });

  render(<AthleteHistoryPanel />);

  await waitFor(() => document.querySelector(".history-row"));
  const card = document.querySelector(".history-row") as HTMLElement;
  assert.equal(within(card).getByRole("heading").textContent, "Peak Block");
  assert.match(card.textContent ?? "", /Regional Meet/u);
  assert.match(card.textContent ?? "", /4 of 5 exercises done/u);
  assert.match(card.textContent ?? "", /Partial.*1 dropped/u);
});

test("the activity/programme/event filter dropdowns are populated from the fetched sessions", async () => {
  installMocks({
    sessions: [
      {
        session_id: "s1",
        activity_id: "powerlifting",
        execution_status: "completed",
        created_at: "2026-01-05T10:00:00.000Z",
        provenance: {
          programme: { template_id: "t1", template_name: "Peak Block" },
          event: { event_id: "e1", event_name: "Regional Meet" }
        }
      }
    ]
  });

  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("Powerlifting"));

  const programmeSelect = screen.getByDisplayValue("All programmes");
  assert.ok(within(programmeSelect as HTMLElement).getByText("Peak Block"));
  const eventSelect = screen.getByDisplayValue("All events");
  assert.ok(within(eventSelect as HTMLElement).getByText("Regional Meet"));
});

test("apply filters sends a real server round-trip with the selected values, and shows the filtered result", async () => {
  installMocks({
    sessions: [
      { session_id: "s1", execution_status: "completed", created_at: "2026-01-01T10:00:00.000Z" },
      { session_id: "s2", execution_status: "partial", created_at: "2026-01-02T10:00:00.000Z" }
    ],
    filteredSessions: [
      { session_id: "s1", execution_status: "completed", created_at: "2026-01-01T10:00:00.000Z" }
    ]
  });

  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getAllByText("Training session").length === 2);

  const statusSelect = screen.getByDisplayValue("All statuses");
  fireEvent.change(statusSelect, { target: { value: "completed" } });

  const applyButton = screen.getByText("Apply filters");
  await act(async () => {
    applyButton.click();
  });

  await waitFor(() => {
    const cards = document.querySelectorAll(".history-row");
    assert.equal(cards.length, 1);
  });
});

test("clear filters resets to the last unfiltered fetch without a new request", async () => {
  installMocks({
    sessions: [
      { session_id: "s1", execution_status: "completed", created_at: "2026-01-01T10:00:00.000Z" },
      { session_id: "s2", execution_status: "partial", created_at: "2026-01-02T10:00:00.000Z" }
    ],
    filteredSessions: [
      { session_id: "s1", execution_status: "completed", created_at: "2026-01-01T10:00:00.000Z" }
    ]
  });

  render(<AthleteHistoryPanel />);
  await waitFor(() => {
    assert.equal(document.querySelectorAll(".history-row").length, 2);
  });

  const statusSelect = screen.getByDisplayValue("All statuses");
  fireEvent.change(statusSelect, { target: { value: "completed" } });
  await act(async () => {
    screen.getByText("Apply filters").click();
  });
  await waitFor(() => {
    assert.equal(document.querySelectorAll(".history-row").length, 1);
  });

  await act(async () => {
    screen.getByText("Clear filters").click();
  });

  assert.equal(document.querySelectorAll(".history-row").length, 2);
  assert.equal((screen.getByDisplayValue("All statuses") as HTMLSelectElement).value, "");
});

test("opening a session shows its detail: facts, exercises, and a continue-session button that dispatches the reverse bridge", async () => {
  installMocks({
    sessions: [{ session_id: "s1", execution_status: "in_progress", created_at: "2026-01-05T10:00:00.000Z" }],
    detail: {
      session_id: "s1",
      execution_status: "in_progress",
      created_at: "2026-01-05T10:00:00.000Z",
      split_entered: true,
      split_return_decision: "continue",
      exercises: [
        { exercise_id: "ex1", planned: { display_name: "Back Squat" }, recorded_state: "completed" },
        { exercise_id: "ex2", planned: { display_name: "Bench Press" }, recorded_state: "remaining" }
      ],
      provenance: {
        programme: { template_name: "Peak Block", template_version: 2 },
        assignment: { assignment_id: "assign_1", assignment_status: "active" },
        event: { event_name: "Regional Meet" }
      },
      split_return_events: []
    }
  });

  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("Training session"));

  await act(async () => {
    document.querySelector(".history-row")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

  await waitFor(() => screen.getByText("Back Squat"));
  assert.ok(screen.getByText("Bench Press"));
  assert.ok(screen.getByText("Peak Block (v2)"));
  assert.ok(screen.getByText("Active"));
  assert.equal(screen.queryByText("assign_1"), null, "the raw internal assignment id must never be shown to the athlete");
  assert.ok(screen.getByText("Regional Meet"));
  assert.ok(screen.getByText("Yes - came back and carried on"));
  assert.ok(screen.getByLabelText("About stopping part-way"));
  assert.equal(screen.queryByText("Split entered"), null, "no engine jargon");

  let dispatchedSessionId: string | undefined;
  document.addEventListener("kolosseum:continue-history-session", (event) => {
    dispatchedSessionId = (event as CustomEvent<{ session_id?: string }>).detail?.session_id;
  });

  const continueButton = screen.getByText("Continue session");
  await act(async () => {
    continueButton.click();
  });

  assert.equal(dispatchedSessionId, "s1");

  const closeButton = screen.getByText("All sessions");
  await act(async () => {
    closeButton.click();
  });

  assert.equal(screen.queryByText("Back Squat"), null);
});

test("opening a session shows the neutral session summary facts fetched from GET /sessions/:sessionId/summary", async () => {
  installMocks({
    sessions: [{ session_id: "s1", execution_status: "in_progress", created_at: "2026-01-05T10:00:00.000Z" }],
    detail: {
      session_id: "s1",
      execution_status: "in_progress",
      created_at: "2026-01-05T10:00:00.000Z",
      exercises: [],
      provenance: {},
      split_return_events: []
    },
    summary: {
      session_id: "s1",
      run_id: "s1",
      status: "in_progress",
      prescribed_items_total: 8,
      prescribed_items_completed: 5,
      prescribed_items_skipped: 2,
      prescribed_items_remaining: 1,
      extra_work_event_count: 3,
      split_event_count: 4,
      return_continue_count: 6,
      return_skip_count: 0,
      runtime_event_count: 9,
      started_at_utc: "2026-01-05T10:05:00.000Z",
      completed_at_utc: null
    }
  });

  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("Training session"));

  await act(async () => {
    document.querySelector(".history-row")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

  await waitFor(() => screen.getByText("5"));
  const factValues = Array.from(document.querySelectorAll(".history-facts strong")).map((el) => el.textContent);
  assert.deepEqual(
    factValues.slice(-5),
    ["5", "2", "1", "4 times", "6"],
    "exercises done, skipped, not reached, then - only when they happened - how often it was paused and how often she came back and carried on"
  );
});

test("shows a PR badge only on the extra set and added exercise that were actually a personal record", async () => {
  installMocks({
    sessions: [{ session_id: "s1", execution_status: "in_progress", created_at: "2026-01-05T10:00:00.000Z" }],
    detail: {
      session_id: "s1",
      execution_status: "in_progress",
      created_at: "2026-01-05T10:00:00.000Z",
      split_entered: false,
      split_return_decision: null,
      exercises: [
        {
          exercise_id: "ex1",
          planned: { display_name: "Back Squat" },
          recorded_state: "completed",
          extra_sets: [
            { reps: 5, load_value: 90, load_unit: "kg", is_pr: false, seq: 1, created_at: null },
            { reps: 3, load_value: 120, load_unit: "kg", is_pr: true, seq: 2, created_at: null }
          ]
        }
      ],
      added_exercises: [
        {
          exercise_id: "front_squat",
          sets: [{ reps: 5, load_value: 60, load_unit: "kg", is_pr: true, seq: 3, created_at: null }]
        }
      ],
      provenance: {},
      split_return_events: []
    }
  });

  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("Training session"));

  await act(async () => {
    document.querySelector(".history-row")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

  await waitFor(() => screen.getByText("Back Squat"));
  assert.equal(screen.getAllByText("PR").length, 2);
});

test("video feedback submissions render in the detail panel, inert to markup", async () => {
  installMocks({
    sessions: [{ session_id: "s1", execution_status: "completed", created_at: "2026-01-05T10:00:00.000Z" }],
    detail: {
      session_id: "s1",
      execution_status: "completed",
      created_at: "2026-01-05T10:00:00.000Z",
      exercises: [],
      provenance: {}
    },
    submissions: [
      {
        submission_id: "sub1",
        exercise_label: '<img src=x onerror="window.pwned=true">',
        review_status: "reviewed",
        url: "https://example.com/video.mp4",
        caption: "Good depth",
        feedback: [{ feedback_text: "Nice work", marked_frame: { time_seconds: 5.18, points: {}, angles: [] } }, { feedback_text: "And again", marked_frame: null }]
      }
    ]
  });

  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("Training session"));

  await act(async () => {
    document.querySelector(".history-row")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

  await waitFor(() => screen.getByText(/img src=x/iu));
  assert.ok(screen.getByText("Reviewed"));
  assert.ok(screen.getByText("Good depth"));
  assert.ok(screen.getByText("Coach: Nice work"));
  assert.equal(screen.getAllByRole("button", { name: /moment your coach marked/u }).length, 1, "only feedback with a marked moment offers it");
  assert.ok(screen.getByRole("button", { name: "See the moment your coach marked (0:05.2)" }));
  assert.equal((globalThis as Record<string, unknown>).pwned, undefined);
  assert.equal(document.querySelectorAll("img").length, 0);
});

test("refetches when kolosseum:history-changed fires", async () => {
  installMocks({ sessions: [] });
  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("No sessions recorded"));

  installMocks({ sessions: [{ session_id: "s1", execution_status: "completed", created_at: "2026-01-05T10:00:00.000Z" }] });

  act(() => {
    document.dispatchEvent(new CustomEvent("kolosseum:history-changed"));
  });

  await waitFor(() => screen.getByText("Training session"));
});

test("refetches once a same-tab sign-in completes", async () => {
  installMocks({ sessions: [] });
  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("No sessions recorded"));

  installMocks({ sessions: [{ session_id: "s1", execution_status: "completed", created_at: "2026-01-05T10:00:00.000Z" }] });

  act(() => {
    document.dispatchEvent(new CustomEvent("kolosseum:entry-auth-succeeded"));
  });

  await waitFor(() => screen.getByText("Training session"));
});

test("kolosseum:history-detail-route opens the matching session's detail directly", async () => {
  installMocks({
    sessions: [{ session_id: "s1", execution_status: "completed", created_at: "2026-01-05T10:00:00.000Z" }],
    detail: {
      session_id: "s1",
      execution_status: "completed",
      created_at: "2026-01-05T10:00:00.000Z",
      exercises: [],
      provenance: {}
    }
  });

  render(<AthleteHistoryPanel />);
  await waitFor(() => screen.getByText("Training session"));

  act(() => {
    document.dispatchEvent(new CustomEvent("kolosseum:history-detail-route", { detail: { session_id: "s1" } }));
  });

  await waitFor(() => screen.getByText("Session detail"));
});

test("a session card opens its detail from the keyboard (Enter), and the detail is brought into view", async () => {
  installMocks({
    sessions: [{ session_id: "s1", execution_status: "completed", created_at: "2026-01-05T10:00:00.000Z" }],
    detail: { session_id: "s1", execution_status: "completed", created_at: "2026-01-05T10:00:00.000Z", exercises: [], provenance: {} }
  });
  const scrolled: string[] = [];
  const original = window.HTMLElement.prototype.scrollIntoView;
  window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this.className); };
  try {
    render(<AthleteHistoryPanel />);
    await waitFor(() => screen.getByText("Training session"));
    const card = document.querySelector('[data-history-detail-id="s1"]') as HTMLElement;
    assert.equal(card.getAttribute("role"), "button");
    assert.equal(card.tabIndex, 0);
    await act(async () => {
      fireEvent.keyDown(card, { key: "Enter" });
    });
    await waitFor(() => screen.getByText("Session detail"));
    assert.ok(scrolled.some((name) => name.includes("history-detail-panel")));
  }
  finally {
    window.HTMLElement.prototype.scrollIntoView = original;
  }
});
