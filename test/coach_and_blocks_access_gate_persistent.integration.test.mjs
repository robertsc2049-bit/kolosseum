// /blocks and coach review/assignment access (src/api/coach_and_blocks_access
// _gate.ts) against a real database: these took an athlete's or coach's user
// id from the request and trusted it with no sign-in - anyone could create
// sessions owned by any athlete, read any coach's reviews, or replace and
// cancel an athlete's programme naming any coach. Now the named athlete or
// coach must be the signed-in account, with the CSRF header for changes.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { app } from "../dist/src/server.js";
import { pool } from "../dist/src/db/pool.js";

delete process.env.KOLOSSEUM_SESSIONS_TEST_HARNESS;

test.after(() => pool.end());

async function listen() {
  return await new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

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

async function register(baseUrl, actorType) {
  const tag = crypto.randomUUID().slice(0, 8);
  const result = await call(baseUrl, "POST", "/account/register", {
    body: {
      email: `gate.${actorType}.${tag}@example.test`,
      password: "gate-test-password-123",
      actor_type: actorType,
      display_name: `Gate ${actorType} ${tag}`,
      ...(actorType === "athlete" ? { activity_id: "powerlifting" } : {}),
      accepted_terms: true,
      accepted_consent: true,
      accepted_terms_version: "terms_v1",
      accepted_consent_version: "consent_v1",
      date_of_birth: "1990-01-01",
      age_confirmed: true
    }
  });
  assert.equal(result.status, 201, `register ${actorType}: ${result.text}`);
  const setCookie = result.response.headers.getSetCookie().find((value) => value.startsWith("kolosseum_"));
  assert.ok(setCookie, "session cookie");
  const cookie = setCookie.split(";")[0];
  const detail = await call(baseUrl, "GET", "/account/detail", { cookie });
  return { userId: result.json.account.user_id, cookie, csrf: detail.json.csrf_token };
}

test("compile, blocks, reviews and assignments need the named athlete or coach signed in", { timeout: 60000 }, async (t) => {
  const server = await listen();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const created = [];
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await pool.query(`DELETE FROM sessions WHERE session_id = ANY($1)`, [created]);
    await pool.query(`DELETE FROM blocks WHERE block_id = ANY($1)`, [created]);
  });

  const athlete = await register(baseUrl, "athlete");
  const stranger = await register(baseUrl, "athlete");
  const coach = await register(baseUrl, "coach");
  const notGate = (result, label) => {
    assert.notEqual(result.status, 401, `${label}: ${result.text}`);
    assert.ok(!/identity_mismatch|block_not_yours|compile_athlete_required/u.test(result.text), `${label}: ${result.text}`);
  };

  // Compile naming an athlete: that athlete, signed in, with CSRF.
  const compile = { phase1_input: {}, beta_user_id: athlete.userId, beta_coach_user_id: coach.userId };
  const compileRoute = "/blocks/compile?create_session=true&beta_path=true";
  assert.equal((await call(baseUrl, "POST", compileRoute, { body: compile })).status, 401, "no sign-in");
  assert.equal((await call(baseUrl, "POST", compileRoute, { cookie: stranger.cookie, csrf: stranger.csrf, body: compile })).status, 403, "someone else");
  assert.equal((await call(baseUrl, "POST", compileRoute, { cookie: athlete.cookie, body: compile })).status, 403, "CSRF needed");
  assert.equal((await call(baseUrl, "POST", compileRoute, { cookie: coach.cookie, csrf: coach.csrf, body: compile })).status, 403, "a coach can't compile as their athlete");
  const selfContext = { phase1_input: {}, beta_path_context: { auth_record: { user_id: athlete.userId } } };
  assert.equal((await call(baseUrl, "POST", compileRoute, { cookie: stranger.cookie, csrf: stranger.csrf, body: selfContext })).status, 403, "a self-coached compile for someone else");
  for (const route of ["/blocks/COMPILE?create_session=true&beta_path=true", "/blocks/compile/?create_session=true&beta_path=true"]) {
    assert.equal((await call(baseUrl, "POST", route, { body: compile })).status, 401, `${route}: any spelling of compile`);
  }
  notGate(await call(baseUrl, "POST", compileRoute, { cookie: athlete.cookie, csrf: athlete.csrf, body: compile }), "the athlete themselves");
  notGate(await call(baseUrl, "POST", "/blocks/compile", { body: { phase1_input: {} } }), "an anonymous engine compile stays open");

  // A block with someone's session in it is theirs (or their coach's).
  const blockId = `gate_block_${crypto.randomUUID()}`;
  const sessionId = `gate_s_${crypto.randomUUID()}`;
  created.push(blockId, sessionId);
  await pool.query(
    `INSERT INTO blocks (block_id, engine_version, canonical_hash, phase1_input, phase2_canonical, phase3_output, phase4_program)
     VALUES ($1, 'test', $2, '{}', '{}', '{}', '{}')`, [blockId, crypto.randomUUID()]);
  await pool.query(
    `INSERT INTO sessions (session_id, block_id, planned_session, beta_subject_user_id, beta_coach_user_id) VALUES ($1, $2, '{"exercises":[]}', $3, $4)`,
    [sessionId, blockId, athlete.userId, coach.userId]);
  for (const route of [`/blocks/${blockId}`, `/blocks/${blockId}/sessions`]) {
    assert.equal((await call(baseUrl, "GET", route)).status, 401, `${route} without sign-in`);
    assert.equal((await call(baseUrl, "GET", route, { cookie: stranger.cookie })).status, 403, `${route} as someone else`);
    notGate(await call(baseUrl, "GET", route, { cookie: athlete.cookie }), `${route} as the athlete`);
    notGate(await call(baseUrl, "GET", route, { cookie: coach.cookie }), `${route} as their coach`);
  }
  assert.equal((await call(baseUrl, "POST", `/blocks/${blockId}/sessions`, { cookie: stranger.cookie, csrf: stranger.csrf, body: {} })).status, 403);
  for (const route of [`/blocks/${blockId}/`, `/blocks/${blockId}/SESSIONS`, `/blocks/${blockId}/sessions/`]) {
    assert.equal((await call(baseUrl, "GET", route, { cookie: stranger.cookie })).status, 403, `${route} as someone else`);
  }
  for (const route of ["/coach-workspace/REVIEWS", "/coach-workspace/reviews/"]) {
    assert.equal((await call(baseUrl, "GET", `${route}?coach_user_id=${encodeURIComponent(coach.userId)}`, { cookie: stranger.cookie })).status, 403, `${route} as someone else`);
  }
  assert.equal((await call(baseUrl, "POST", "/coach-workspace/Athlete-Assignment/assign_x/Cancel/", { cookie: stranger.cookie, csrf: stranger.csrf, body: { coach_user_id: coach.userId } })).status, 403);

  // Reviews and assignment changes name the signed-in coach.
  const reviews = `/coach-workspace/reviews?coach_user_id=${encodeURIComponent(coach.userId)}`;
  assert.equal((await call(baseUrl, "GET", reviews)).status, 401);
  assert.equal((await call(baseUrl, "GET", reviews, { cookie: stranger.cookie })).status, 403, "another account reading this coach's reviews");
  const ownReviews = await call(baseUrl, "GET", reviews, { cookie: coach.cookie });
  assert.equal(ownReviews.status, 200, ownReviews.text);
  for (const route of [`/coach-workspace/session-review/${sessionId}`, "/coach-workspace/athlete-assignment/assign_x/replace", "/coach-workspace/athlete-assignment/assign_x/cancel"]) {
    const change = { coach_user_id: coach.userId, athlete_user_id: athlete.userId };
    assert.equal((await call(baseUrl, "POST", route, { body: change })).status, 401, `${route} without sign-in`);
    assert.equal((await call(baseUrl, "POST", route, { cookie: stranger.cookie, csrf: stranger.csrf, body: change })).status, 403, `${route} naming another coach`);
    assert.equal((await call(baseUrl, "POST", route, { cookie: coach.cookie, body: change })).status, 403, `${route} without CSRF`);
    notGate(await call(baseUrl, "POST", route, { cookie: coach.cookie, csrf: coach.csrf, body: change }), `${route} as the coach`);
  }
});

test("a coach's programme library needs that coach signed in: no one else can list, plant, complete or archive it", { timeout: 60000 }, async (t) => {
  const server = await listen();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); });
  const coach = await register(baseUrl, "coach");
  const other = await register(baseUrl, "coach");
  const list = `/templates?coach_user_id=${encodeURIComponent(coach.userId)}`;
  assert.equal((await call(baseUrl, "GET", list)).status, 401, "no sign-in");
  assert.equal((await call(baseUrl, "GET", list, { cookie: other.cookie })).status, 403, "another coach");
  assert.equal((await call(baseUrl, "GET", list, { cookie: coach.cookie })).status, 200, "the coach");
  assert.equal((await call(baseUrl, "GET", `/Templates/?coach_user_id=${encodeURIComponent(coach.userId)}`, { cookie: other.cookie })).status, 403, "any spelling");
  const named = { coach_user_id: coach.userId };
  for (const route of ["/templates", "/templates/tpl_x/complete", "/templates/tpl_x/activate", "/templates/tpl_x/archive", "/templates/tpl_x/duplicate", "/templates/tpl_x/bind-event", "/templates/tpl_x/ARCHIVE/"]) {
    assert.equal((await call(baseUrl, "POST", route, { body: named })).status, 401, `${route} without sign-in`);
    assert.equal((await call(baseUrl, "POST", route, { cookie: other.cookie, csrf: other.csrf, body: named })).status, 403, `${route} naming another coach`);
    assert.equal((await call(baseUrl, "POST", route, { cookie: coach.cookie, body: named })).status, 403, `${route} without CSRF`);
  }
  assert.equal((await call(baseUrl, "GET", `/templates/tpl_x/event-binding?coach_user_id=${encodeURIComponent(coach.userId)}`, { cookie: other.cookie })).status, 403);
  assert.equal((await call(baseUrl, "GET", "/templates/exercises")).status, 200, "the exercise list stays open");
});

test("an athlete who ended coaching or blocked the coach isn't invited (or notified) again", { timeout: 60000 }, async (t) => {
  const server = await listen();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); });
  const coach = await register(baseUrl, "coach");
  const invite = (email) => call(baseUrl, "POST", "/coach-workspace/relationship-invitations", { cookie: coach.cookie, csrf: coach.csrf, body: { athlete_email: email } });
  const emailOf = async (who) => (await call(baseUrl, "GET", "/account/detail", { cookie: who.cookie })).json.account.email;
  const pending = async (who) => (await call(baseUrl, "GET", "/coach-workspace/relationship-invitations", { cookie: who.cookie })).json.invitations;
  const invitations = async (athleteUserId) => (await pool.query(
    `SELECT count(*)::int AS n FROM beta_product_records WHERE record_type = 'beta17_coach_relationship' AND subject_user_id = $1 AND record_payload->>'relationship_state' = 'invited'`, [athleteUserId])).rows[0].n;

  // Inviting twice is one invitation (one notification).
  const leaver = await register(baseUrl, "athlete");
  const leaverEmail = await emailOf(leaver);
  assert.equal((await invite(leaverEmail)).status, 201);
  assert.equal((await invite(leaverEmail)).status, 201);
  assert.equal(await invitations(leaver.userId), 1, "a second invite writes nothing new");
  const [{ relationship_id: relationshipId }] = await pending(leaver);
  assert.equal((await call(baseUrl, "POST", `/coach-workspace/relationship-invitations/${relationshipId}/accept`, { cookie: leaver.cookie, csrf: leaver.csrf, body: {} })).status, 201);

  // She ends it: no invitation for 30 days.
  assert.equal((await call(baseUrl, "POST", `/coach-workspace/relationships/${relationshipId}/end`, { cookie: leaver.cookie, csrf: leaver.csrf, body: {} })).status, 200);
  const again = await invite(leaverEmail);
  assert.equal(again.status, 409, again.text);
  assert.equal(again.json.error, "relationship_invitation_athlete_said_no_recently");

  // He blocked the coach: he looks like no account at all.
  const blocker = await register(baseUrl, "athlete");
  const blockerEmail = await emailOf(blocker);
  assert.equal((await invite(blockerEmail)).status, 201);
  const [{ relationship_id: blockerRelationship }] = await pending(blocker);
  assert.equal((await call(baseUrl, "POST", `/coach-workspace/relationship-invitations/${blockerRelationship}/decline`, { cookie: blocker.cookie, csrf: blocker.csrf, body: {} })).status, 201);
  await pool.query("INSERT INTO product_user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [blocker.userId, coach.userId]);
  const blocked = await invite(blockerEmail);
  assert.equal(blocked.status, 404, blocked.text);
  assert.equal(blocked.json.error, "relationship_invitation_athlete_not_found");
  await pool.query("DELETE FROM product_user_blocks WHERE blocker_user_id = $1", [blocker.userId]);
});

test("an athlete who declined by mistake can ask the coach, and the coach can take them on straight away", { timeout: 60000 }, async (t) => {
  const server = await listen();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); });
  const coach = await register(baseUrl, "coach");
  const athlete = await register(baseUrl, "athlete");
  const email = (await call(baseUrl, "GET", "/account/detail", { cookie: athlete.cookie })).json.account.email;
  const invite = () => call(baseUrl, "POST", "/coach-workspace/relationship-invitations", { cookie: coach.cookie, csrf: coach.csrf, body: { athlete_email: email } });
  const pending = async () => (await call(baseUrl, "GET", "/coach-workspace/relationship-invitations", { cookie: athlete.cookie })).json.invitations;

  assert.equal((await invite()).status, 201);
  const [{ relationship_id: relationshipId }] = await pending();
  assert.equal((await call(baseUrl, "POST", `/coach-workspace/relationship-invitations/${relationshipId}/decline`, { cookie: athlete.cookie, csrf: athlete.csrf, body: {} })).status, 201);
  assert.equal((await invite()).status, 409, "the coach can't chase them");

  // She meant to accept: she asks from the coach's share link.
  const link = await call(baseUrl, "PUT", "/coach-branding/share-link", { cookie: coach.cookie, csrf: coach.csrf, body: { enabled: true, slug: `undo-${crypto.randomUUID().slice(0, 8)}` } });
  assert.equal(link.status, 200, link.text);
  const asked = await call(baseUrl, "POST", "/account/onboarding/coaching-requests", { cookie: athlete.cookie, csrf: athlete.csrf, body: { coach_link: link.json.share_link.slug } });
  assert.equal(asked.status, 201, asked.text);
  const decided = await call(baseUrl, "POST", `/coach-workspace/coaching-requests/${asked.json.request_id}/decision`, { cookie: coach.cookie, csrf: coach.csrf, body: { decision: "invite" } });
  assert.equal(decided.status, 200, decided.text);
  const [again] = await pending();
  assert.ok(again, "she has the invitation again");
  assert.equal((await call(baseUrl, "POST", `/coach-workspace/relationship-invitations/${again.relationship_id}/accept`, { cookie: athlete.cookie, csrf: athlete.csrf, body: {} })).status, 201);
});
