// Every route the server registers, called with no sign-in, must refuse
// (401/403) unless it is one of the public routes below. Routes that took a
// user id from the request without checking who was signed in let anyone
// read or change another account (/sessions, /blocks, then /templates in
// December 2026); a new route that forgets its check fails here.
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

delete process.env.KOLOSSEUM_SESSIONS_TEST_HARNESS;

// Record where each router is mounted, so its routes get their full path.
const originalUse = express.application.use;
express.application.use = function (...args) {
  const path = typeof args[0] === "string" ? args[0] : "";
  for (const handler of args) if (typeof handler === "function" && handler.stack) (handler.mounts ??= []).push(path);
  return originalUse.apply(this, args);
};
const { app } = await import("../dist/src/server.js");
const { pool } = await import("../dist/src/db/pool.js");
express.application.use = originalUse;

test.after(() => pool.end());

// Open on purpose: sign-up and sign-in, password reset, terms, the public
// status page, the app shell, a coach's public share page, the exercise list,
// the payment webhook (signed by Stripe), and engine work that touches no
// account (an anonymous compile; sessions and blocks owned by nobody - the
// gates refuse any that belong to someone, see coach_and_blocks_access_gate).
const PUBLIC = new Set([
  "GET /health", "GET /status", "POST /webhooks/stripe/", "GET /", "GET /app/", "GET /app/index.html",
  "GET /ui/session/:session_id", "GET /ui/decision-summary/:run_id",
  "GET /account/opening/", "GET /account/terms", "POST /account/register",
  "POST /account/password/reset/request", "POST /account/password/reset/complete",
  "POST /admin/sign-out", "POST /org/register", "POST /org/sign-out",
  "GET /c/:slug", "GET /c/:slug/card", "GET /c/:slug/qr.png", "GET /c/:slug/qr.svg",
  "GET /templates/exercises",
  "POST /sessions/beta-auth", "POST /sessions/beta-acknowledgement", "POST /sessions/beta-declaration",
  "POST /sessions/beta-coach-profile", "POST /sessions/beta-coach-assignment", "POST /sessions/plan",
  "GET /sessions/decision-summary/:run_id", "POST /sessions/:session_id/start", "POST /sessions/:session_id/events",
  "GET /sessions/:session_id/events", "GET /sessions/:session_id/state", "POST /sessions/:session_id/substitution-request",
  "GET /sessions/:session_id/substitution-options", "GET /sessions/:sessionId/summary",
  "POST /blocks/compile", "GET /blocks/:block_id", "POST /blocks/:block_id/sessions", "GET /blocks/:block_id/sessions"
]);

function routesOf(stack, prefix, seen, out) {
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        for (const path of [].concat(layer.route.path)) out.push({ method: method.toUpperCase(), path: prefix + path });
      }
    }
    else if (layer.handle?.stack) {
      const mounts = layer.handle.mounts ?? [""];
      const index = seen.get(layer.handle) ?? 0;
      seen.set(layer.handle, index + 1);
      routesOf(layer.handle.stack, prefix + mounts[Math.min(index, mounts.length - 1)], seen, out);
    }
  }
  return out;
}

test("no route answers a caller who isn't signed in, except the public ones", { timeout: 300000 }, async (t) => {
  const routes = routesOf(app.router.stack, "", new Map(), []);
  assert.ok(routes.length > 300, `found ${routes.length} routes`);
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const someone = "user_route_audit_000000";
  const open = [];
  for (const route of routes) {
    const key = `${route.method} ${route.path}`;
    if (PUBLIC.has(key)) continue;
    const path = route.path.replace(/:([A-Za-z_]+)/gu, (_, name) => (/user|athlete|coach/iu.test(name) ? someone : `audit_${name}`));
    const query = `?coach_user_id=${someone}&athlete_user_id=${someone}&user_id=${someone}`;
    const body = route.method === "GET" || route.method === "HEAD" ? undefined : JSON.stringify({ coach_user_id: someone, athlete_user_id: someone, user_id: someone });
    const response = await fetch(base + path + query, { method: route.method, headers: body ? { "content-type": "application/json" } : {}, body, redirect: "manual" });
    const text = await response.text();
    if (response.status === 401 || response.status === 403) continue;
    if (response.status === 429) continue;
    open.push(`${key} -> ${response.status} ${text.slice(0, 120)}`);
  }
  assert.deepEqual(open, [], `these routes answer without sign-in; check them, then gate them or add them to PUBLIC:\n${open.join("\n")}`);
});
