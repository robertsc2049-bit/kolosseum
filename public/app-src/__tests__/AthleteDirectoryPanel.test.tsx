// DEV NOTE: FULL-UI-04A coach athlete directory behavioral proof -
// replaces the source-text regex checks
// test/full_ui_04a_coach_athlete_directory.test.mjs previously ran
// against the now-removed app.js renderCoachAthleteDirectory() rendering
// block.
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { AthleteDirectoryPanel } from "../screens/coach/AthleteDirectoryPanel";

const COACH_USER_ID = "coach_test123";

type FetchCall = { input: RequestInfo | URL; init?: RequestInit };

function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 400): Response {
  return {
    ok,
    status,
    text: async () => JSON.stringify(body)
  } as Response;
}

function installMocks(options: {
  relationships?: Record<string, unknown>[];
  assignments?: Record<string, unknown>[];
  templates?: Record<string, unknown>[];
  threads?: Record<string, unknown>[];
  members?: Record<string, unknown>[];
}) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.startsWith("/account/detail")) return jsonResponse({ account: { user_id: COACH_USER_ID } });
    if (path.startsWith("/coach-workspace/relationships")) return jsonResponse({ relationships: options.relationships ?? [] });
    if (path.startsWith("/coach-workspace/assignments")) return jsonResponse({ assignments: options.assignments ?? [] });
    if (path.startsWith("/templates")) return jsonResponse({ templates: options.templates ?? [] });
    if (path.startsWith("/messages/coach/threads")) return jsonResponse({ threads: options.threads ?? [] });
    if (path.startsWith("/check-ins/package-members")) return jsonResponse({ members: options.members ?? [] });
    return jsonResponse({ error: `unhandled_request_${path}` }, false, 404);
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = original; } };
}

test.afterEach(() => {
  cleanup();
});

test("displays relationship counts and a roster card for an accepted athlete", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" }
    ]
  });

  render(<AthleteDirectoryPanel />);

  await waitFor(() => screen.getByText("Jordan Lee"));

  const card = within(screen.getByText("Jordan Lee").closest("article") as HTMLElement);
  assert.ok(card.getByText("jordan@example.com"));
  assert.ok(card.getByText("Powerlifting"));
  assert.ok(card.getByText("No programme assigned"));
  assert.ok(card.getByText("Accepted"));
  assert.ok(card.getByText("Open profile"));
  assert.ok(card.getByText("History"));

  const counts = document.querySelectorAll(".relationship-metric-card strong");
  const values = Array.from(counts).map((node) => node.textContent);
  assert.deepEqual(values, ["1", "0", "0", "0", "0"]);
});

test("says the sport isn't set when the relationship record's activity_id is null - never a made-up Powerlifting", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: null, relationship_state: "accepted" }
    ]
  });

  render(<AthleteDirectoryPanel />);

  await waitFor(() => screen.getByText("Jordan Lee"));
  const card = within(screen.getByText("Jordan Lee").closest("article") as HTMLElement);
  assert.ok(card.getByText("Sport not set"));
  assert.equal(card.queryByText("Powerlifting"), null);
});

test("resolves the programme label from the athlete's current assignment and templates", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" }
    ],
    assignments: [
      { assigned_athlete_id: "athlete_1", template_id: "template_1", template_version: 2 }
    ],
    templates: [{ template_id: "template_1", template_name: "Base Strength Block" }]
  });

  render(<AthleteDirectoryPanel />);

  await waitFor(() => screen.getByText("Base Strength Block · v2"));
});

test("shows an unread-messages badge only when the athlete has unread messages", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" },
      { athlete_user_id: "athlete_2", display_name: "Sam Rivera", email: "sam@example.com", activity_id: "powerlifting", relationship_state: "accepted" }
    ],
    threads: [{ athlete_user_id: "athlete_1", unread_count: 3 }]
  });

  render(<AthleteDirectoryPanel />);

  await waitFor(() => screen.getByText("Jordan Lee"));

  assert.ok(screen.getByText("3 unread"));
  assert.equal(screen.queryAllByText(/unread$/u).length, 1);
});

test("an invited (pending) relationship never renders an Open profile button", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "invited" }
    ]
  });

  render(<AthleteDirectoryPanel />);

  await waitFor(() => screen.getByText("Jordan Lee"));

  const card = within(screen.getByText("Jordan Lee").closest("article") as HTMLElement);
  assert.equal(card.queryByText("Open profile"), null);
  assert.ok(card.getByText("Invited"));
});

test("an expired invitation is classified by its expiry date, not the raw stored state", async () => {
  installMocks({
    relationships: [
      {
        athlete_user_id: "athlete_1",
        display_name: "Jordan Lee",
        email: "jordan@example.com",
        activity_id: "powerlifting",
        relationship_state: "invited",
        relationship: { relationship_state: "invited", expires_at_iso8601: "2020-01-01T00:00:00.000Z" }
      }
    ]
  });

  render(<AthleteDirectoryPanel />);

  await waitFor(() => screen.getByText("Jordan Lee"));
  const card = within(screen.getByText("Jordan Lee").closest("article") as HTMLElement);
  assert.ok(card.getByText("Expired"));
});

test("a declined invitation is counted in its own metric card, filterable, and never renders an Open profile button", async () => {
  // Regression test: relationship_state "declined" is a real, distinct
  // server state (see FULL-UI-24's decline route), but the directory's
  // EffectiveState type, its metric-card tally and its filter <select>
  // previously only knew about accepted/invited/expired/revoked - a
  // declined relationship fell through the tally's `if (state in tally)`
  // check uncounted, so the summary counts silently didn't add up to the
  // total relationship count, and there was no way to filter to just
  // declined athletes.
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" },
      { athlete_user_id: "athlete_2", display_name: "Sam Rivera", email: "sam@example.com", activity_id: "powerlifting", relationship_state: "declined" }
    ]
  });

  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("Jordan Lee"));

  const declinedCard = within(screen.getByText("Sam Rivera").closest("article") as HTMLElement);
  assert.ok(declinedCard.getByText("Declined"));
  assert.equal(declinedCard.queryByText("Open profile"), null);

  const counts = document.querySelectorAll(".relationship-metric-card strong");
  const values = Array.from(counts).map((node) => node.textContent);
  assert.deepEqual(values, ["1", "0", "0", "0", "1"]);

  const filterSelect = screen.getByLabelText("Show") as HTMLSelectElement;
  fireEvent.change(filterSelect, { target: { value: "declined" } });
  await waitFor(() => screen.getByText("Sam Rivera"));
  assert.equal(screen.queryByText("Jordan Lee"), null);
});

test("the History button carries the relationship-action data attributes the existing global click delegation relies on", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" }
    ]
  });

  render(<AthleteDirectoryPanel />);

  await waitFor(() => screen.getByText("Jordan Lee"));

  const button = screen.getByText("History");
  assert.equal(button.getAttribute("data-relationship-action"), "audit");
  assert.equal(button.getAttribute("data-relationship-athlete-id"), "athlete_1");
});

test("the Open profile button dispatches kolosseum:open-athlete-profile-request with the athlete's id", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" }
    ]
  });

  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("Open profile"));

  let received: unknown;
  document.addEventListener("kolosseum:open-athlete-profile-request", (event) => {
    received = (event as CustomEvent).detail;
  });

  act(() => {
    screen.getByText("Open profile").click();
  });

  assert.deepEqual(received, { athlete_user_id: "athlete_1" });
});

test("searching filters the roster by name, email, athlete id and activity", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" },
      { athlete_user_id: "athlete_2", display_name: "Sam Rivera", email: "sam@example.com", activity_id: "rugby_union", relationship_state: "accepted" }
    ]
  });

  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("Jordan Lee"));
  assert.ok(screen.getByText("Sam Rivera"));

  fireEvent.change(screen.getByPlaceholderText("Name, email or account code"), { target: { value: "rivera" } });

  await waitFor(() => assert.equal(screen.queryByText("Jordan Lee"), null));
  assert.ok(screen.getByText("Sam Rivera"));
});

test("shows a factual empty state when no relationship matches the search or filter", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" }
    ]
  });

  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("Jordan Lee"));

  fireEvent.change(screen.getByPlaceholderText("Name, email or account code"), { target: { value: "nobody-matches-this" } });

  await waitFor(() => screen.getByText("No matching relationships"));
});

test("a display name and email containing markup are rendered as inert text, never as HTML", async () => {
  installMocks({
    relationships: [
      {
        athlete_user_id: "athlete_1",
        display_name: '<img src=x onerror="window.pwned=true">',
        email: "jordan@example.com",
        activity_id: "powerlifting",
        relationship_state: "accepted"
      }
    ]
  });

  render(<AthleteDirectoryPanel />);

  await waitFor(() => screen.getByText(/img src=x/iu));

  assert.equal((globalThis as Record<string, unknown>).pwned, undefined);
  assert.equal(document.querySelectorAll("img").length, 0);
});

test("refetches when kolosseum:athlete-directory-changed fires", async () => {
  installMocks({ relationships: [] });
  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("No athletes yet"));

  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" }
    ]
  });

  act(() => {
    document.dispatchEvent(new CustomEvent("kolosseum:athlete-directory-changed"));
  });

  await waitFor(() => screen.getByText("Jordan Lee"));
});

test("refetches once a same-tab sign-in completes", async () => {
  installMocks({ relationships: [] });
  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("No athletes yet"));

  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" }
    ]
  });

  act(() => {
    document.dispatchEvent(new CustomEvent("kolosseum:entry-auth-succeeded"));
  });

  await waitFor(() => screen.getByText("Jordan Lee"));
});

test("an athlete on a package shows it, and payment due stands out", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" },
      { athlete_user_id: "athlete_2", display_name: "Sam Paid", email: "sam@example.com", activity_id: "powerlifting", relationship_state: "accepted" }
    ],
    members: [
      { athlete_user_id: "athlete_1", payment_due: true, package: { name: "Online coaching" } },
      { athlete_user_id: "athlete_2", payment_due: false, package: { name: "PT block" } }
    ]
  });
  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("Package: Online coaching"));
  const due = within(screen.getByText("Jordan Lee").closest("article") as HTMLElement);
  assert.ok(due.getByText("Payment due"));
  const paid = within(screen.getByText("Sam Paid").closest("article") as HTMLElement);
  assert.ok(paid.getByText("Package: PT block"));
  assert.equal(paid.queryByText("Payment due"), null);
});

test("an athlete who says they've paid shows that instead of payment due", async () => {
  installMocks({
    relationships: [{ athlete_user_id: "athlete_1", display_name: "Jordan Lee", email: "jordan@example.com", activity_id: "powerlifting", relationship_state: "accepted" }],
    members: [{ athlete_user_id: "athlete_1", payment_due: true, payment_claim: { claimed_at: "2026-11-03T10:00:00Z", note: null }, package: { name: "Online coaching" } }]
  });
  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("Package: Online coaching"));
  const card = within(screen.getByText("Jordan Lee").closest("article") as HTMLElement);
  assert.ok(card.getByText("Says they've paid"));
  assert.equal(card.queryByText("Payment due"), null);
});

test("a coach with no athletes yet is pointed to inviting one or sharing their link, not told to change a filter", async () => {
  installMocks({ relationships: [] });
  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("No athletes yet"));
  assert.ok(screen.getByRole("button", { name: "Invite an athlete" }));
  assert.ok(screen.getByRole("button", { name: "Share your link" }));
  assert.equal(screen.queryByText("No matching relationships"), null);
});

// Live walk of 21 Dec: an invited athlete's email and sport showed before they
// accepted.
test("an athlete who hasn't accepted shows only what the coach typed to invite them", async () => {
  installMocks({
    relationships: [
      { athlete_user_id: "athlete_1", display_name: "sam@example.com", email: "sam@example.com", activity_id: null, details_hidden: true, relationship_state: "invited" },
      { athlete_user_id: "athlete_2", display_name: "Invited athlete", email: null, activity_id: null, details_hidden: true, relationship_state: "invited" }
    ]
  });
  render(<AthleteDirectoryPanel />);
  await waitFor(() => screen.getByText("Invited athlete"));
  assert.equal(screen.getAllByText("sam@example.com").length, 1);
  assert.ok(screen.getByText("Account code athlete_2"));
  assert.equal(screen.getAllByText("Details show once they accept").length, 2);
  assert.equal(screen.queryByText("No programme assigned"), null);
});
