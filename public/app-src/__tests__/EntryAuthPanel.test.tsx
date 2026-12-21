// DEV NOTE: FULL-UI-02D entry (sign-up/sign-in/password-reset) screen
// behavioral proof - covers EntryAuthPanel.tsx/useEntryAuth.ts/
// authClient.ts. The cross-stack bridge (kolosseum:entry-auth-succeeded ->
// app.js's applyAccountSession()/enterApplication(), and the reverse
// kolosseum:entry-auth-session-rejected/kolosseum:entry-bootstrap-notice)
// is exercised here only as far as the dispatched event's detail shape and
// this component's own reaction to the reverse events - the real legacy
// listener is verified live (see the PR description).
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { EntryAuthPanel } from "../screens/entry/EntryAuthPanel";

function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 400): Response {
  return { ok, status, text: async () => JSON.stringify(body) } as Response;
}

const TERMS = { current_terms_version: "v3", current_consent_version: "v2" };

type JsonRecordLike = Record<string, unknown>;

function installMocks(options: { termsUnavailable?: boolean } = {}) {
  const { termsUnavailable = false } = options;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";

    if (path === "/account/terms") {
      return termsUnavailable ? jsonResponse({ error: "terms_unavailable" }, false, 503) : jsonResponse(TERMS);
    }
    return jsonResponse({ error: `unhandled_request_${method}_${path}` }, false, 404);
  }) as typeof fetch;
}

// Fills the day, month and year boxes from an ISO date.
function enterDateOfBirth(iso: string) {
  const [year, month, day] = iso.split("-");
  fireEvent.change(screen.getByLabelText("Date of birth day"), { target: { value: day } });
  fireEvent.change(screen.getByLabelText("Date of birth month"), { target: { value: month } });
  fireEvent.change(screen.getByLabelText("Date of birth year"), { target: { value: year } });
}

test.afterEach(() => {
  cleanup();
});

test("renders create mode by default with role and consent fields - and no sport to choose (that's onboarding)", async () => {
  installMocks();
  render(<EntryAuthPanel />);
  await screen.findByText("v3");

  assert.ok(screen.getByText("Create your account"));
  assert.equal(screen.queryByText("Your sport (optional)"), null);
  assert.equal(screen.queryByText("Powerlifting"), null);
  assert.ok(screen.getByLabelText(/I agree to the Terms of Service/));
});

test("a coach's sign-up link opens with Coach chosen; any other opens with Athlete", async () => {
  installMocks();
  const chosen = () => (document.querySelector("input[name='role']:checked") as HTMLInputElement | null)?.value;
  for (const [query, role] of [["?as=coach", "coach"], ["?as=athlete", "athlete"], ["?as=admin", "athlete"], ["", "athlete"]]) {
    window.history.replaceState(null, "", `/app/${query}`);
    const view = render(<EntryAuthPanel />);
    await screen.findByText("v3");
    assert.equal(chosen(), role, query);
    view.unmount();
  }
});

test("sign-up links to the Terms of Service and the Privacy Notice, and asks for explicit consent to health information", async () => {
  installMocks();
  render(<EntryAuthPanel />);
  await screen.findByText("v3");

  assert.equal(screen.getByRole("link", { name: "Terms of Service" }).getAttribute("href"), "/app/legal/terms.html");
  assert.equal(screen.getByRole("link", { name: "Privacy Notice" }).getAttribute("href"), "/app/legal/privacy.html");
  assert.match(screen.getByLabelText(/explicitly consent/).closest("label")?.textContent ?? "", /I can withdraw this consent at any time/);
});

test("switching to the sign-in tab hides create-only fields and changes the submit label", async () => {
  installMocks();
  render(<EntryAuthPanel />);
  await screen.findByText("v3");

  fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));

  assert.equal(screen.queryByText("Your sport (optional)"), null);
  assert.ok(screen.getByRole("button", { name: "Sign in" }));
  assert.ok(screen.getByText("Forgot password?"));
});


test("the create-account submit button is disabled while terms are unavailable", async () => {
  installMocks({ termsUnavailable: true });
  render(<EntryAuthPanel />);
  await screen.findAllByText("unavailable");

  const submit = screen.getByRole("button", { name: "Create account" });
  assert.equal(submit.hasAttribute("disabled"), true);
});

test("a successful registration dispatches the session bridge event with the raw response and mode", async () => {
  installMocks();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/account/register") {
      return jsonResponse({ account: { user_id: "u1", actor_type: "athlete" }, csrf_token: "csrf1", bootstrap: {} });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  render(<EntryAuthPanel />);
  await screen.findByText("v3");

  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Alex" } });
  enterDateOfBirth("1990-01-15");
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } });
  fireEvent.change(screen.getByLabelText("Password", { exact: false }), { target: { value: "correcthorsebattery" } });
  fireEvent.click(screen.getByLabelText(/I agree to the Terms of Service/));
  fireEvent.click(screen.getByLabelText(/explicitly consent to Kolosseum using the health information/));

  let captured: { response?: JsonRecordLike; mode?: string } | null = null;
  document.addEventListener("kolosseum:entry-auth-succeeded", (event) => {
    captured = (event as CustomEvent).detail;
  }, { once: true });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(captured?.mode, "create");
  assert.equal((captured?.response as JsonRecordLike)?.csrf_token, "csrf1");
});

test("registering an athlete with no activity chosen succeeds - the activity picker starts on 'All sports'/no selection and sport is optional", async () => {
  installMocks();
  let requestBody: JsonRecordLike | null = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/account/register") {
      requestBody = JSON.parse(String(init?.body ?? "{}"));
      return jsonResponse({ account: { user_id: "u1", actor_type: "athlete" }, csrf_token: "csrf1", bootstrap: {} });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  render(<EntryAuthPanel />);
  await screen.findByText("v3");

  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Alex" } });
  enterDateOfBirth("1990-01-15");
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } });
  fireEvent.change(screen.getByLabelText("Password", { exact: false }), { target: { value: "correcthorsebattery" } });
  fireEvent.click(screen.getByLabelText(/I agree to the Terms of Service/));
  fireEvent.click(screen.getByLabelText(/explicitly consent to Kolosseum using the health information/));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(requestBody?.activity_id, null, "no sport at sign-up");
  assert.equal(requestBody?.date_of_birth, "1990-01-15", "the date of birth is sent for the 18+ check");
});

test("sign-up asks for a date of birth and says the beta is for adults, and an under-18 refusal is explained", async () => {
  installMocks();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/account/register") return jsonResponse({ error: "account_under_minimum_age" }, false, 403);
    return originalFetch(input, init);
  }) as typeof fetch;
  render(<EntryAuthPanel />);
  await screen.findByText("v3");
  for (const part of ["day", "month", "year"]) assert.equal((screen.getByLabelText(`Date of birth ${part}`) as HTMLInputElement).inputMode, "numeric", "typed, with the number keypad");
  assert.ok(screen.getByText((text) => text.startsWith("Kolosseum is for adults (18 and over) during the beta. We only keep")));
  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Sam" } });
  enterDateOfBirth("2010-05-01");
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "sam@example.com" } });
  fireEvent.change(screen.getByLabelText("Password", { exact: false }), { target: { value: "correcthorsebattery" } });
  fireEvent.click(screen.getByLabelText(/I agree to the Terms of Service/));
  fireEvent.click(screen.getByLabelText(/explicitly consent to Kolosseum using the health information/));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await screen.findByText("Kolosseum is for adults (18 and over) during the beta.");
});

test("a rejected registration (account already exists) shows the mapped factual message", async () => {
  installMocks();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/account/register") {
      return jsonResponse({ error: "account_email_already_registered" }, false, 400);
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  render(<EntryAuthPanel />);
  await screen.findByText("v3");

  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Alex" } });
  enterDateOfBirth("1990-01-15");
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } });
  fireEvent.change(screen.getByLabelText("Password", { exact: false }), { target: { value: "correcthorsebattery" } });
  fireEvent.click(screen.getByLabelText(/I agree to the Terms of Service/));
  fireEvent.click(screen.getByLabelText(/explicitly consent to Kolosseum using the health information/));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  await screen.findByText("An account already uses this email address.");
});

test("signing in against a suspended account shows the factual account-state message", async () => {
  installMocks();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/account/sign-in") {
      return jsonResponse({ error: "account_unavailable", account_state: "suspended" }, false, 423);
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  render(<EntryAuthPanel />);
  await screen.findByText("v3");
  fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));

  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } });
  fireEvent.change(screen.getByLabelText("Password", { exact: false }), { target: { value: "correcthorsebattery" } });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  await screen.findByText("This account is suspended. Workspace access is unavailable.");
});

test("a session rejected by the legacy bridge (e.g. a data-integrity failure) is shown inline, not left silent", async () => {
  installMocks();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/account/sign-in") {
      return jsonResponse({ account: { user_id: "u1", actor_type: "coach" }, csrf_token: "csrf1", bootstrap: {} });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  function rejectOnSucceeded(event: Event) {
    document.dispatchEvent(new CustomEvent("kolosseum:entry-auth-session-rejected", {
      detail: { message: "The coach profile could not be restored." }
    }));
  }
  document.addEventListener("kolosseum:entry-auth-succeeded", rejectOnSucceeded);

  render(<EntryAuthPanel />);
  await screen.findByText("v3");
  fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } });
  fireEvent.change(screen.getByLabelText("Password", { exact: false }), { target: { value: "correcthorsebattery" } });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  await screen.findByText("The coach profile could not be restored.");
  document.removeEventListener("kolosseum:entry-auth-succeeded", rejectOnSucceeded);
});

test("a bootstrap-time notice from the legacy session-restore check is shown inline on mount", async () => {
  installMocks();
  render(<EntryAuthPanel />);
  await screen.findByText("v3");

  await act(async () => {
    document.dispatchEvent(new CustomEvent("kolosseum:entry-bootstrap-notice", {
      detail: { message: "This account is not currently active." }
    }));
  });

  await screen.findByText("This account is not currently active.");
});

test("forgot password opens the reset-request form pre-filled with the entered email", async () => {
  installMocks();
  render(<EntryAuthPanel />);
  await screen.findByText("v3");
  fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));

  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } });
  fireEvent.click(screen.getByText("Forgot password?"));

  await screen.findByText("Reset password");
  assert.equal((screen.getByLabelText("Email") as HTMLInputElement).value, "alex@example.com");
});

test("requesting a reset code shows the development code and moves to the set-new-password form", async () => {
  installMocks();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/account/password/reset/request") {
      return jsonResponse({ accepted: true, development_code: "123456" });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  render(<EntryAuthPanel />);
  await screen.findByText("v3");
  fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } });
  fireEvent.click(screen.getByText("Forgot password?"));
  await screen.findByText("Reset password");

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Request code" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  await screen.findByText("Development code: 123456");
  await screen.findByRole("heading", { name: "Set new password" });
  assert.equal((screen.getByLabelText("Six-digit code") as HTMLInputElement).value, "123456");
});

test("completing a password reset shows a success message on the sign-in form", async () => {
  installMocks();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/account/password/reset/request") {
      return jsonResponse({ accepted: true, development_code: "654321" });
    }
    if (String(input) === "/account/password/reset/complete") {
      return jsonResponse({});
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  render(<EntryAuthPanel />);
  await screen.findByText("v3");
  fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } });
  fireEvent.click(screen.getByText("Forgot password?"));
  await screen.findByText("Reset password");

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Request code" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await screen.findByRole("heading", { name: "Set new password" });

  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "correcthorsebattery" } });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Set new password" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  await screen.findByText("Password reset complete. Sign in with the new password.");
  assert.ok(screen.getByRole("button", { name: "Sign in" }));
});

test("after signing out the page opens on Sign in, once (live walk 21 Dec)", async () => {
  installMocks();
  window.sessionStorage.setItem("kolosseum_signed_out", "1");
  const view = render(<EntryAuthPanel />);
  await screen.findByText("Forgot password?");
  view.unmount();
  render(<EntryAuthPanel />);
  await screen.findByText("v3");
  assert.equal(screen.queryByText("Forgot password?"), null);
});
