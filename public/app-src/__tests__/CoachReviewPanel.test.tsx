// DEV NOTE: FULL-UI-17 review queue behavioral proof - replaces the
// source-text regex checks against the now-removed app.js
// renderCoachReviewWorkspace()/renderCoachReviewDetail()/
// setCoachSessionReview()/recordCoachNote() rendering block. Card titles
// are queried via document.querySelectorAll(".review-row h3")
// rather than screen.getByText(), since the auto-selected record's title
// is also rendered in the detail pane - the same card/detail ambiguity
// CoachVideoFeedbackQueuePanel.test.tsx already works around.
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { CoachReviewPanel } from "../screens/coach/CoachReviewPanel";
import { formatDate } from "../utils/format";

function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 400): Response {
  return {
    ok,
    status,
    text: async () => JSON.stringify(body)
  } as Response;
}

function baseRecord(overrides: Record<string, unknown> = {}) {
  return {
    session_id: "session_1",
    artefact_id: "beta_e2e_artefact_session_1",
    athlete_user_id: "athlete_1",
    block_id: "block_1",
    session_title: "Upper body strength",
    session_status: "recorded",
    runtime_event_count: 12,
    planned_work_item_count: 5,
    exercise_ids: ["bench_press", "overhead_press"],
    assignment_id: "assignment_1",
    assignment_provenance: { template_id: "template_1", template_name: "Strength block", template_version: 2, activity_id: "powerlifting" },
    event_provenance: null,
    review_status: "unreviewed",
    notes: [],
    note_count: 0,
    created_at: "2026-08-20T10:00:00.000Z",
    updated_at: "2026-08-20T10:00:00.000Z",
    ...overrides
  };
}

function installMocks(options: {
  records?: Record<string, unknown>[];
  relationships?: Record<string, unknown>[];
  markFails?: boolean;
  noteFails?: boolean;
  onNoteSubmit?: (body: Record<string, unknown>) => void;
  summariesBySessionId?: Record<string, Record<string, unknown>>;
  sessionHistory?: Record<string, unknown>[];
  exercises?: Record<string, unknown>[];
}) {
  const {
    records = [baseRecord()],
    relationships = [{ athlete_user_id: "athlete_1", display_name: "Jordan Athlete", relationship: { relationship_id: "rel_1" } }],
    markFails = false,
    noteFails = false,
    onNoteSubmit,
    summariesBySessionId = {},
    sessionHistory,
    exercises = []
  } = options;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";

    if (path.startsWith("/account/detail")) {
      return jsonResponse({ account: { user_id: "coach_1" }, csrf_token: "csrf-abc", bootstrap: { coach_profile: { coach_user_id: "coach_1" } } });
    }
    if (path.startsWith("/coach-workspace/reviews")) {
      return jsonResponse({ records });
    }
    if (path.startsWith("/coach-workspace/relationships")) {
      return jsonResponse({ relationships });
    }
    if (path.startsWith("/coach-workspace/session-review/")) {
      if (markFails) return jsonResponse({ error: "session_review_stale" }, false, 409);
      return jsonResponse({ ok: true, review: { review_status: "reviewed" } }, true, 201);
    }
    if (path === "/sessions/beta-coach-notes") {
      if (noteFails) return jsonResponse({ error: "coach_note_text_required" }, false, 400);
      if (onNoteSubmit && typeof init?.body === "string") onNoteSubmit(JSON.parse(init.body));
      return jsonResponse({ ok: true, coach_note: { note_id: "note_1" } }, true, 201);
    }
    if (path.startsWith("/coach-workspace/athlete-detail")) {
      return sessionHistory ? jsonResponse({ detail: { session_history: sessionHistory } }) : jsonResponse({ error: "not_found" }, false, 404);
    }
    if (path === "/templates/exercises") return jsonResponse({ exercises });
    const summaryMatch =/^\/sessions\/([^/]+)\/summary$/u.exec(path);
    if (summaryMatch) {
      const summary = summariesBySessionId[summaryMatch[1]];
      return summary ? jsonResponse(summary) : jsonResponse({ error: "not_found" }, false, 404);
    }
    return jsonResponse({ error: `unhandled_request_${path}` }, false, 404);
  }) as typeof fetch;
}

function cardTitles(): string[] {
  return [...document.querySelectorAll(".review-row .review-row-title")].map((element) => element.textContent ?? "");
}

test.afterEach(() => {
  cleanup();
});

test("shows a factual empty state when there are no matching review records", async () => {
  installMocks({ records: [] });
  render(<CoachReviewPanel />);

  await waitFor(() => screen.getByText("No matching sessions"));
});

test("once everything is reviewed, the coach is told they're up to date - not that no records exist", async () => {
  installMocks({ records: [baseRecord({ review_status: "reviewed" })] });
  render(<CoachReviewPanel />);
  await waitFor(() => screen.getByText("You're up to date"));
  assert.equal(screen.queryByText("No matching sessions"), null);
  await act(async () => { fireEvent.click(screen.getByText("Show all sessions")); });
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));
});

test("refetches once a same-tab sign-in completes", async () => {
  installMocks({ records: [] });
  render(<CoachReviewPanel />);
  await waitFor(() => screen.getByText("No matching sessions"));

  installMocks({});
  await act(async () => {
    document.dispatchEvent(new CustomEvent("kolosseum:entry-auth-succeeded"));
  });

  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));
});

test("loads and displays a review record with the resolved athlete name and status badge", async () => {
  installMocks({});
  render(<CoachReviewPanel />);

  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));
  assert.ok(document.querySelector(".review-row")?.textContent?.includes("Jordan Athlete"));
  assert.ok(screen.getAllByText("Awaiting review").length > 0);
});

test("a session the athlete ran on their own is labelled self-directed, with no assignment", async () => {
  installMocks({ records: [baseRecord({ self_directed: true, assignment_id: null, assignment_provenance: null, session_title: "Own squat day" })] });
  render(<CoachReviewPanel />);

  await waitFor(() => assert.deepEqual(cardTitles(), ["Own squat day"]));
  assert.ok(document.querySelector(".review-row")?.textContent?.includes("Self-directed"));
  await waitFor(() => screen.getByText("None - the athlete ran this session themselves"));
});

test("an assigned session carries no self-directed label", async () => {
  installMocks({});
  render(<CoachReviewPanel />);

  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));
  assert.ok(!document.querySelector(".review-row")?.textContent?.includes("Self-directed"));
});

test("search filters the list by athlete name and session title", async () => {
  installMocks({
    records: [
      baseRecord({ session_id: "s1", session_title: "Upper body strength" }),
      baseRecord({ session_id: "s2", session_title: "Lower body power", athlete_user_id: "athlete_2" })
    ],
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Athlete", relationship: { relationship_id: "rel_1" } },
      { athlete_user_id: "athlete_2", display_name: "Sam Athlete", relationship: { relationship_id: "rel_2" } }
    ]
  });
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles().sort(), ["Lower body power", "Upper body strength"]));

  fireEvent.change(screen.getByPlaceholderText("Athlete, session or programme"), { target: { value: "lower" } });

  await waitFor(() => assert.deepEqual(cardTitles(), ["Lower body power"]));
});

test("the status filter defaults to awaiting review and can show all records", async () => {
  installMocks({
    records: [
      baseRecord({ session_id: "s1", review_status: "unreviewed" }),
      baseRecord({ session_id: "s2", session_title: "Reviewed session", review_status: "reviewed" })
    ]
  });
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  fireEvent.change(screen.getByDisplayValue("Awaiting review"), { target: { value: "all" } });

  await waitFor(() => assert.deepEqual(cardTitles().sort(), ["Reviewed session", "Upper body strength"]));
});

test("the kolosseum:open-session-review bridge event preselects the athlete filter", async () => {
  installMocks({
    records: [
      baseRecord({ session_id: "s1", athlete_user_id: "athlete_1" }),
      baseRecord({ session_id: "s2", session_title: "Athlete two session", athlete_user_id: "athlete_2" })
    ],
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Athlete", relationship: { relationship_id: "rel_1" } },
      { athlete_user_id: "athlete_2", display_name: "Sam Athlete", relationship: { relationship_id: "rel_2" } }
    ]
  });
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles().sort(), ["Athlete two session", "Upper body strength"]));

  await act(async () => {
    document.dispatchEvent(new CustomEvent("kolosseum:open-session-review", { detail: { athlete_user_id: "athlete_2" } }));
  });

  await waitFor(() => assert.deepEqual(cardTitles(), ["Athlete two session"]));
});

function twoAthletes() {
  installMocks({
    records: [
      baseRecord({ session_id: "s1", athlete_user_id: "athlete_1", session_title: "Bea squat day", updated_at: "2026-08-21T10:00:00.000Z" }),
      baseRecord({ session_id: "s2", athlete_user_id: "athlete_2", session_title: "Alex squat day" }),
      baseRecord({ session_id: "s3", athlete_user_id: "athlete_2", session_title: "Alex bench day", updated_at: "2026-08-19T10:00:00.000Z" })
    ],
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Bea", relationship: { relationship_id: "rel_1" } },
      { athlete_user_id: "athlete_2", display_name: "Alex", relationship: { relationship_id: "rel_2" } }
    ]
  });
}

test("Review on Alex's session from Overview opens Alex's session, never the first athlete's that was open before the filter applied", async () => {
  twoAthletes();
  render(<CoachReviewPanel />);
  await screen.findByText("What Bea did");

  await act(async () => {
    document.dispatchEvent(new CustomEvent("kolosseum:open-session-review", { detail: { athlete_user_id: "athlete_2" } }));
  });

  await waitFor(() => assert.deepEqual(cardTitles().sort(), ["Alex bench day", "Alex squat day"]));
  await screen.findByText("What Alex did");
  assert.equal(screen.queryByText("What Bea did"), null);
});

test("Review carrying a session id opens that exact session", async () => {
  twoAthletes();
  render(<CoachReviewPanel />);
  await screen.findByText("What Bea did");

  await act(async () => {
    document.dispatchEvent(new CustomEvent("kolosseum:open-session-review", { detail: { athlete_user_id: "athlete_2", session_id: "s3" } }));
  });

  await screen.findByText("What Alex did");
  await waitFor(() => assert.ok(document.querySelector(".review-detail, aside")?.textContent?.includes("Alex bench day")));
});

test("the kolosseum:open-session-review bridge dispatches a not-found event for an unknown athlete", async () => {
  installMocks({});
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  let notFoundFired = false;
  document.addEventListener("kolosseum:coach-review-athlete-not-found", () => {
    notFoundFired = true;
  });

  await act(async () => {
    document.dispatchEvent(new CustomEvent("kolosseum:open-session-review", { detail: { athlete_user_id: "athlete_unknown" } }));
  });

  await waitFor(() => assert.ok(notFoundFired));
});

test("marking a session reviewed asks for confirmation and refreshes the record", async () => {
  installMocks({});
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  const originalConfirm = window.confirm;
  window.confirm = () => true;
  try {
    installMocks({ records: [baseRecord({ review_status: "reviewed" })] });
    fireEvent.click(screen.getAllByText("Mark reviewed")[0]);
    await waitFor(() => assert.ok(screen.getAllByText("Reviewed").length > 0));
  }
  finally {
    window.confirm = originalConfirm;
  }
});

// Regression test: marking a session reviewed/unreviewed used to never
// notify the Coach Overview dashboard (useCoachOverviewMetrics.ts's
// awaitingReviewCount/openSessionCount and
// useCoachOverviewSessionReview.ts's record lists all derive from the
// same GET /coach-workspace/reviews this mutates), so those always-
// mounted dashboard panels went stale after a mark until the coach's
// next full sign-in.
test("marking a session reviewed notifies the Coach Overview dashboard to refresh", async () => {
  installMocks({});
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  let overviewChanged = false;
  document.addEventListener("kolosseum:coach-overview-changed", () => { overviewChanged = true; });

  const originalConfirm = window.confirm;
  window.confirm = () => true;
  try {
    installMocks({ records: [baseRecord({ review_status: "reviewed" })] });
    fireEvent.click(screen.getAllByText("Mark reviewed")[0]);
    await waitFor(() => assert.ok(overviewChanged));
  }
  finally {
    window.confirm = originalConfirm;
  }
});

test("declining the confirmation does not submit the review status change", async () => {
  installMocks({});
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  const originalConfirm = window.confirm;
  let confirmCalled = false;
  window.confirm = () => {
    confirmCalled = true;
    return false;
  };
  try {
    fireEvent.click(screen.getAllByText("Mark reviewed")[0]);
    await waitFor(() => assert.ok(confirmCalled));
    assert.ok(screen.getAllByText("Awaiting review").length > 0);
  }
  finally {
    window.confirm = originalConfirm;
  }
});

test("adding a note requires an accepted relationship, submits, and clears the form on success", async () => {
  installMocks({});
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  fireEvent.click(screen.getAllByText("Add note")[0]);
  await waitFor(() => screen.getByText("Add note for Jordan Athlete"));

  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Great effort today." } });
  await act(async () => {
    fireEvent.submit(screen.getByText("Record note").closest("form")!);
  });

  await waitFor(() => assert.equal(screen.queryByText("Add note for Jordan Athlete"), null));
});

test("a note can be scoped to a specific exercise on the session", async () => {
  let postedBody: Record<string, unknown> | null = null;
  installMocks({ onNoteSubmit: (body) => { postedBody = body; } });
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  fireEvent.click(screen.getAllByText("Add note")[0]);
  await waitFor(() => screen.getByText("Add note for Jordan Athlete"));

  fireEvent.change(screen.getByText("Exercise").closest("label")!.querySelector("select")!, { target: { value: "overhead_press" } });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Depth was shallow on the last set." } });
  await act(async () => {
    fireEvent.submit(screen.getByText("Record note").closest("form")!);
  });

  await waitFor(() => assert.equal(postedBody?.exercise_id, "overhead_press"));
});

test("a whole-session note (no exercise selected) posts a null exercise_id", async () => {
  let postedBody: Record<string, unknown> | null = null;
  installMocks({ onNoteSubmit: (body) => { postedBody = body; } });
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  fireEvent.click(screen.getAllByText("Add note")[0]);
  await waitFor(() => screen.getByText("Add note for Jordan Athlete"));

  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Great effort today." } });
  await act(async () => {
    fireEvent.submit(screen.getByText("Record note").closest("form")!);
  });

  await waitFor(() => assert.equal(postedBody?.exercise_id, null));
});

test("shows an error when the note fails to submit", async () => {
  installMocks({ noteFails: true });
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  fireEvent.click(screen.getAllByText("Add note")[0]);
  await waitFor(() => screen.getByText("Add note for Jordan Athlete"));

  fireEvent.change(screen.getByRole("textbox"), { target: { value: "x" } });
  await act(async () => {
    fireEvent.submit(screen.getByText("Record note").closest("form")!);
  });

  await waitFor(() => screen.getByText("The note could not be recorded."));
});

test("an athlete name and session title containing markup render as inert text, never as HTML", async () => {
  installMocks({
    records: [baseRecord({ session_title: '<img src=x onerror="window.pwned=true">' })],
    relationships: [{ athlete_user_id: "athlete_1", display_name: '<img src=y onerror="window.pwned=true">', relationship: { relationship_id: "rel_1" } }]
  });
  render(<CoachReviewPanel />);

  await waitFor(() => assert.equal(cardTitles().length, 1));
  assert.ok(document.querySelector(".review-row")?.textContent?.includes('<img src=y onerror="window.pwned=true">'));
  assert.equal((globalThis as Record<string, unknown>).pwned, undefined);
  assert.equal(document.querySelectorAll(".review-row img").length, 0);
});

// Regression test: this note-caption line used to be a single hardcoded
// "Private note..." string rendered under EVERY note regardless of its
// actual visibility, directly contradicting the badge right above it
// (which does correctly read note.visibility) for any athlete-visible
// note - found during a live walkthrough.
test("each coach note's caption matches its own visibility badge, not a hardcoded 'Private note' for every note", async () => {
  installMocks({
    records: [baseRecord({
      notes: [
        { note_id: "note_public", note_text: "Great squat depth today.", visibility: "athlete_visible", created_at: "2026-08-20T10:05:00.000Z" },
        { note_id: "note_private", note_text: "Consider a deload next week.", visibility: "coach_private", created_at: "2026-08-20T10:06:00.000Z" }
      ],
      note_count: 2
    })]
  });
  render(<CoachReviewPanel />);

  await screen.findByText("Great squat depth today.");
  const publicCard = screen.getByText("Great squat depth today.").closest(".review-note-card") as HTMLElement;
  assert.ok(publicCard.textContent?.includes("Athlete visible"));
  assert.ok(publicCard.textContent?.includes("Visible to the athlete"));
  assert.equal(publicCard.textContent?.includes("Private note"), false, "an athlete-visible note must never be captioned as private");

  const privateCard = screen.getByText("Consider a deload next week.").closest(".review-note-card") as HTMLElement;
  assert.ok(privateCard.textContent?.includes("Coach only"));
  assert.ok(privateCard.textContent?.includes("Private note"));
});

// DEV NOTE: GET /coach-workspace/reviews already computes reviewed_at_iso8601
// server-side (the coach's own latest product_session_reviews row), distinct
// from the session's updated_at - a reviewed session's own record can be
// edited/updated long after the coach reviewed it, so the two timestamps
// must stay visibly different.
test("a reviewed record's card shows when it was actually reviewed, not just when the session record was last updated", async () => {
  installMocks({
    records: [baseRecord({
      review_status: "reviewed",
      reviewed_at_iso8601: "2026-08-25T09:15:00.000Z",
      updated_at: "2026-08-20T10:00:00.000Z"
    })],
    relationships: [{ athlete_user_id: "athlete_1", display_name: "Jordan Athlete", relationship: { relationship_id: "rel_1" } }]
  });
  render(<CoachReviewPanel />);
  fireEvent.change(await waitFor(() => screen.getByDisplayValue("Awaiting review")), { target: { value: "all" } });

  const card = await waitFor(() => {
    const found = document.querySelector(".review-row");
    assert.ok(found);
    return found as Element;
  });

  assert.ok(card.textContent?.includes(`Reviewed ${formatDate("2026-08-25T09:15:00.000Z")}`));
  assert.equal(card.textContent?.includes(formatDate("2026-08-20T10:00:00.000Z")), false, "the session's own updated_at should not be shown once a real review date exists");
});

test("an awaiting-review record's card still shows the session's own date, since there's no review date yet", async () => {
  installMocks({});
  render(<CoachReviewPanel />);

  const card = await waitFor(() => {
    const found = document.querySelector(".review-row");
    assert.ok(found);
    return found as Element;
  });

  assert.ok(card.textContent?.includes(formatDate("2026-08-20T10:00:00.000Z")));
  assert.equal(card.textContent?.includes("Reviewed"), false);
});

test("the detail panel adds a Reviewed fact distinct from Updated once a session is marked reviewed", async () => {
  installMocks({
    records: [baseRecord({
      review_status: "reviewed",
      reviewed_at_iso8601: "2026-08-25T09:15:00.000Z",
      updated_at: "2026-08-20T10:00:00.000Z"
    })]
  });
  render(<CoachReviewPanel />);
  fireEvent.change(await waitFor(() => screen.getByDisplayValue("Awaiting review")), { target: { value: "all" } });

  const factGrid = await waitFor(() => {
    const grid = document.querySelectorAll(".review-detail .review-fact-grid")[0];
    assert.ok(grid && [...grid.querySelectorAll("dt")].some((dt) => dt.textContent === "Reviewed"));
    return grid;
  });

  const factRows = factGrid.querySelectorAll("dt, dd");
  const facts: Record<string, string> = {};
  for (let i = 0; i < factRows.length; i += 2) {
    facts[factRows[i].textContent ?? ""] = factRows[i + 1].textContent ?? "";
  }

  assert.equal(facts.Updated, formatDate("2026-08-20T10:00:00.000Z"));
  assert.equal(facts.Reviewed, formatDate("2026-08-25T09:15:00.000Z"));
});

test("the detail panel has no Reviewed fact for an awaiting-review session", async () => {
  installMocks({});
  render(<CoachReviewPanel />);
  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  const factGrid = document.querySelectorAll(".review-detail .review-fact-grid")[0];
  assert.equal([...factGrid.querySelectorAll("dt")].some((dt) => dt.textContent === "Reviewed"), false);
});

test("the open review record's detail shows the neutral session summary facts fetched from GET /sessions/:sessionId/summary", async () => {
  installMocks({
    summariesBySessionId: {
      session_1: {
        session_id: "session_1",
        run_id: "session_1",
        status: "completed",
        prescribed_items_total: 5,
        prescribed_items_completed: 4,
        prescribed_items_skipped: 1,
        prescribed_items_remaining: 0,
        extra_work_event_count: 2,
        split_event_count: 3,
        return_continue_count: 7,
        return_skip_count: 1,
        runtime_event_count: 12,
        started_at_utc: "2026-08-20T09:00:00.000Z",
        completed_at_utc: "2026-08-20T10:00:00.000Z"
      }
    }
  });
  render(<CoachReviewPanel />);

  await waitFor(() => assert.deepEqual(cardTitles(), ["Upper body strength"]));

  const factGrids = await waitFor(() => {
    const grids = document.querySelectorAll(".review-detail .review-fact-grid");
    assert.equal(grids.length, 3, "expected the completion summary grid, then (under Session record) the session facts and provenance grids");
    return grids;
  });

  const summaryFacts = Array.from(factGrids[0].querySelectorAll("dd")).map((el) => el.textContent);
  assert.deepEqual(summaryFacts, ["4", "1", "0", "3 times", "7", "1"], "done, skipped, not reached, paused, came back and carried on, came back and skipped the rest");
});

test("a coach reviewing a squat session sees what was actually lifted: each set with its load, the PR, the RPE, a swap, an unlogged exercise and an added one", async () => {
  installMocks({
    exercises: [
      { exercise_id: "back_squat", display_name: "Back Squat" },
      { exercise_id: "paused_bench_press", display_name: "Paused Bench Press" },
      { exercise_id: "barbell_row", display_name: "Barbell Row" },
      { exercise_id: "dumbbell_row", display_name: "Dumbbell Row" }
    ],
    sessionHistory: [{
      session_id: "session_1",
      exercise_ids: ["back_squat", "paused_bench_press", "barbell_row"],
      set_logs: [
        { exercise_id: "back_squat", set_index: 1, reps: 5, load_value: 140, load_unit: "kg", is_pr: false, seq: 3 },
        { exercise_id: "back_squat", set_index: 2, reps: 5, load_value: 142.5, load_unit: "kg", is_pr: false, seq: 4 },
        { exercise_id: "back_squat", set_index: 2, reps: 4, load_value: 142.5, load_unit: "kg", is_pr: false, seq: 5 },
        { exercise_id: "back_squat", set_index: 3, reps: 5, load_value: 145, load_unit: "kg", is_pr: true, seq: 6 }
      ],
      rpe_reports: [{ exercise_id: "back_squat", rpe_value: 8.5 }],
      substitutions: [{ exercise_id: "barbell_row", substituted_exercise_id: "dumbbell_row" }],
      extra_exercise_reports: [{ exercise_id: "custom_farmer_carry", reps: 2, load_value: 40, load_unit: "kg", is_pr: false }],
      skip_reasons: [],
      pain_reported: false
    }]
  });
  render(<CoachReviewPanel />);
  const work = await waitFor(() => screen.getByRole("region", { name: "What Jordan did" }));

  const exercises = [...work.querySelectorAll(".review-work-exercise")];
  assert.deepEqual(exercises.map((item) => item.querySelector("strong")?.textContent), ["Back Squat", "Paused Bench Press", "Barbell Row"], "every planned exercise, in programme order");
  const squatSets = [...exercises[0].querySelectorAll(".review-work-sets li")].map((row) => row.textContent);
  assert.deepEqual(squatSets, ["Set 15 × 140 kg", "Set 24 × 142.5 kg", "Set 35 × 145 kgPR"], "a corrected set shows once, as its latest log");
  assert.ok(within(exercises[0] as HTMLElement).getByText("RPE 8.5"));
  assert.ok(within(exercises[1] as HTMLElement).getByText("No sets logged"));
  assert.ok(within(exercises[2] as HTMLElement).getByText("Swapped for Dumbbell Row"));
  assert.ok(within(work).getByText("Farmer Carry"), "an exercise the athlete added, named from its custom id");
});

test("a coach sees what the app changed on its own - weeks skipped for the meet, a lighter week back - on the review card", async () => {
  installMocks({
    records: [
      baseRecord({ programme_adjustments: ["Skipped 2 build weeks so the taper lands in competition week (24 Oct)", "Back after 15 days away: a lighter first week (a set fewer, lighter loads)"] }),
      baseRecord({ session_id: "s2", programme_adjustments: [] })
    ]
  });
  render(<CoachReviewPanel />);
  await waitFor(() => assert.ok(screen.getAllByText("Skipped 2 build weeks so the taper lands in competition week (24 Oct)").length > 0));
  assert.ok(screen.getAllByText("Back after 15 days away: a lighter first week (a set fewer, lighter loads)").length > 0);
  const cards = [...document.querySelectorAll(".review-row")];
  assert.deepEqual(cards.map((card) => Boolean(card.querySelector("[data-testid=programme-adjustments]"))), [true, false], "only the adjusted session's card shows the list");
});

test("what stands out comes first, and the rest are marked reviewed together", async () => {
  installMocks({
    records: [
      baseRecord({ session_id: "s1", session_title: "As planned one", done_summary: "18 of 18 sets", review_flags: [] }),
      baseRecord({ session_id: "s2", session_title: "Needs a look", updated_at: "2026-08-01T10:00:00.000Z", done_summary: "12 of 18 sets", review_flags: ["Pain reported: knee"] }),
      baseRecord({ session_id: "s3", session_title: "As planned two", review_flags: [] })
    ]
  });
  const submitted: string[] = [];
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") submitted.push(String(input));
    return inner(input, init);
  }) as typeof fetch;
  render(<CoachReviewPanel />);
  await waitFor(() => assert.equal(cardTitles()[0], "Needs a look"));
  assert.ok(screen.getByText("Pain reported: knee"));
  assert.ok(screen.getByText("1 session needs a look"));
  const original = window.confirm;
  window.confirm = () => true;
  try {
    await act(async () => { fireEvent.click(screen.getByText("Mark 2 as reviewed")); });
    await waitFor(() => assert.equal(submitted.length, 2));
    assert.equal(submitted.some((path) => path.includes("s2")), false, "the flagged one is left for the coach");
  }
  finally { window.confirm = original; }
});
