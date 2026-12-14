// An org owner sees a coach's athletes only once that coach has joined.
// Anyone can register an org and invite any coach's email; before this, the
// invitation alone put that coach's athletes (names and emails) on the org's
// visibility screen, progress rollup and CSV export.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { app } from "../dist/src/server.js";
import { pool } from "../dist/src/db/pool.js";

delete process.env.KOLOSSEUM_SESSIONS_TEST_HARNESS;

test.after(() => pool.end());

async function call(baseUrl, method, route, { cookie, csrf, body } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf) headers["x-kolosseum-csrf"] = csrf;
  const response = await fetch(`${baseUrl}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  return { status: response.status, json, text, response };
}

const cookieOf = (result, name) => result.response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`)).split(";")[0];

async function account(baseUrl, kind) {
  const tag = crypto.randomUUID().slice(0, 8);
  const email = `orgpriv.${kind}.${tag}@example.test`;
  const result = await call(baseUrl, "POST", "/account/register", { body: {
    email, password: "org-privacy-password-123", actor_type: kind, display_name: `Orgpriv ${kind} ${tag}`,
    ...(kind === "athlete" ? { activity_id: "powerlifting" } : {}),
    accepted_terms: true, accepted_consent: true, accepted_terms_version: "terms_v1", accepted_consent_version: "consent_v1",
    date_of_birth: "1990-01-01", age_confirmed: true
  } });
  assert.equal(result.status, 201, result.text);
  const cookie = cookieOf(result, "kolosseum_session");
  const detail = await call(baseUrl, "GET", "/account/detail", { cookie });
  return { email, userId: result.json.account.user_id, name: `Orgpriv ${kind} ${tag}`, cookie, csrf: detail.json.csrf_token };
}

test("an invited coach's athletes stay hidden from the org until the coach joins", { timeout: 60000 }, async (t) => {
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const coach = await account(baseUrl, "coach");
  const athlete = await account(baseUrl, "athlete");
  assert.equal((await call(baseUrl, "POST", "/coach-workspace/relationship-invitations", { cookie: coach.cookie, csrf: coach.csrf, body: { athlete_email: athlete.email } })).status, 201);
  const [{ relationship_id: relationshipId }] = (await call(baseUrl, "GET", "/coach-workspace/relationship-invitations", { cookie: athlete.cookie })).json.invitations;
  assert.equal((await call(baseUrl, "POST", `/coach-workspace/relationship-invitations/${relationshipId}/accept`, { cookie: athlete.cookie, csrf: athlete.csrf, body: {} })).status, 201);

  const registered = await call(baseUrl, "POST", "/org/register", { body: { email: `orgpriv.owner.${crypto.randomUUID().slice(0, 8)}@example.test`, display_name: "Orgpriv Owner", password: "Org-privacy-owner-2026" } });
  assert.equal(registered.status, 201, registered.text);
  const owner = { cookie: cookieOf(registered, "kolosseum_org_owner_session"), csrf: registered.json.csrf_token };

  const tooLong = await call(baseUrl, "POST", "/org/organisations", { ...owner, body: { org_name: "x".repeat(121), activity_id: "powerlifting", visibility_mode: "shared" } });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.json.error, "org_roster_org_name_too_long");

  for (const mode of ["shared", "individual"]) {
    const created = await call(baseUrl, "POST", "/org/organisations", { ...owner, body: { org_name: `Orgpriv ${mode}`, activity_id: "powerlifting", visibility_mode: mode } });
    assert.equal(created.status, 201, created.text);
    const orgId = created.json.organisation.org_id;
    const invited = await call(baseUrl, "POST", `/org/organisations/${orgId}/roster/invite`, { ...owner, body: { coach_email: coach.email, request_id: `inv_${crypto.randomUUID()}` } });
    assert.equal(invited.status, 201, invited.text);

    const seen = async () => {
      const visibility = await call(baseUrl, "GET", `/org/organisations/${orgId}/athlete-visibility`, owner);
      const csv = await call(baseUrl, "GET", `/org/organisations/${orgId}/athlete-visibility/export.csv`, owner);
      const rollup = await call(baseUrl, "GET", `/org/organisations/${orgId}/progress-rollup`, owner);
      for (const result of [visibility, csv, rollup]) assert.equal(result.status, 200, result.text);
      const coachRow = visibility.json.visibility.coaches.find((row) => row.coach_user_id === coach.userId);
      const text = visibility.text + csv.text + rollup.text;
      return {
        named: text.includes(athlete.userId) || text.includes(athlete.name) || text.includes(athlete.email),
        count: coachRow?.athletes?.length ?? coachRow?.active_athlete_count ?? 0
      };
    };

    const before = await seen();
    assert.equal(before.named, false, `${mode}: the athlete isn't named before the coach joins`);
    assert.equal(before.count, 0, `${mode}: no athletes counted before the coach joins`);

    const accepted = await call(baseUrl, "POST", `/coach-workspace/org-memberships/${invited.json.membership.membership_id}/accept`, { cookie: coach.cookie, csrf: coach.csrf, body: { request_id: `acc_${crypto.randomUUID()}` } });
    assert.equal(accepted.status, 200, accepted.text);
    const after = await seen();
    assert.equal(after.count, 1, `${mode}: the athlete counts once the coach has joined`);
    if (mode === "shared") assert.equal(after.named, true, "a team org sees the athlete once the coach has joined");
  }
});
