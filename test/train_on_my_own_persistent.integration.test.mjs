// After coaching ends an athlete can keep training on their own (walkthrough
// of 14 Dec: Today only said "contact your coach"). The switch is refused
// while a coach still has them, changes only who sets their sessions, and
// asking twice changes nothing more.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { app } from "../dist/src/server.js";
import { applyAthleteEquipment, coachViewOfEquipment } from "../dist/src/api/athlete_equipment_service.js";
import { pool } from "../dist/src/db/pool.js";

async function request(base, method, route, body, options = {}) {
  const headers = { origin: base };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  if (options.csrf) headers["x-kolosseum-csrf"] = options.csrf;
  const response = await fetch(`${base}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { response, text, json };
}

function cookieOf(result) {
  const found = result.response.headers.getSetCookie().find((value) => value.startsWith("kolosseum_session="));
  assert.ok(found, "expected a session cookie");
  return found.split(";")[0];
}

function expect(result, status, label) {
  assert.equal(result.response.status, status, `${label}: ${result.text.slice(0, 300)}`);
  return result.json;
}

test("a powerlifter whose coach stops coaching her carries on training on her own", { timeout: 180000 }, async (t) => {
  const nonce = crypto.randomUUID().replaceAll("-", "").slice(0, 10);
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const userIds = [];
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await pool.query("DELETE FROM product_notifications WHERE recipient_user_id = ANY($1::text[])", [userIds]).catch(() => {});
    for (const id of userIds) for (const table of ["product_account_events", "product_auth_sessions", "product_auth_challenges", "product_accounts", "beta_accounts"]) await pool.query(`DELETE FROM ${table} WHERE user_id = $1`, [id]).catch(() => {});
    await pool.query("DELETE FROM beta_product_records WHERE subject_user_id = ANY($1::text[]) OR actor_user_id = ANY($1::text[])", [userIds]).catch(() => {});
    await pool.end();
  });

  const register = async (actor, name) => {
    const email = `own_${actor}_${nonce}@example.com`;
    const reg = await request(base, "POST", "/account/register", {
      actor_type: actor, display_name: name, email, password: `OwnTraining${nonce}!2026`, ...(actor === "athlete" ? { activity_id: "powerlifting" } : {}),
      accepted_terms: true, accepted_consent: true, accepted_terms_version: "terms_v1", accepted_consent_version: "consent_v1", date_of_birth: "1992-05-05"
    });
    expect(reg, 201, `${name} registers`);
    userIds.push(reg.json.account.user_id);
    return { userId: reg.json.account.user_id, email, cookie: cookieOf(reg), csrf: reg.json.csrf_token };
  };

  const coach = await register("coach", "Jo Coach");
  for (const [method, path, body] of [["PATCH", "/account/coach-onboarding/profile", { display_name: "Jo Coach", email: coach.email }], ["POST", "/account/coach-onboarding/terms", { accepted: true, terms_version: "terms_v1" }], ["PATCH", "/account/coach-onboarding/accessibility", { accessibility_preferences: { larger_text: false, high_contrast: false, reduced_motion: false, screen_reader_optimised: false } }], ["POST", "/account/coach-onboarding/complete", { completion_confirmed: true }]]) {
    const result = await request(base, method, path, body, coach);
    assert.ok(result.response.status < 300, `${path}: ${result.text}`);
  }

  // She chose "My coach sets them" at onboarding.
  const athlete = await register("athlete", "Ria Lifter");
  const fields = {
    activity_id: "powerlifting", experience_level: "amateur", competition_event: "full_power",
    training_days_per_week: 3, no_fixed_date: true, execution_scope: "coach_managed", product_acknowledged: true,
    jurisdiction_code: "england_wales", jurisdiction_acknowledged: true,
    accessibility_preferences: { reduced_motion: false, high_contrast: false, larger_text: false, screen_reader_optimised: false },
    instruction_density: "standard"
  };
  expect(await request(base, "PATCH", "/account/onboarding/draft", { current_stage: "review", fields }, athlete), 200, "draft");
  expect(await request(base, "POST", "/account/onboarding/confirm", { review_confirmed: true }, athlete), 200, "confirm");
  const scope = async () => expect(await request(base, "GET", "/account/onboarding", undefined, athlete), 200, "onboarding state").current_effective_declaration;

  const invite = await request(base, "POST", "/coach-workspace/relationship-invitations", { athlete_email: athlete.email }, coach);
  assert.ok(invite.response.status < 300, `invite: ${invite.text}`);
  // Until she accepts, Jo sees only the address Jo typed.
  const rosterEntry = async () => expect(await request(base, "GET", "/coach-workspace/relationships", undefined, coach), 200, "roster").relationships.find((r) => r.athlete_user_id === athlete.userId);
  const pending = await rosterEntry();
  assert.deepEqual([pending.display_name, pending.email, pending.activity_id, pending.position, pending.details_hidden], [athlete.email, athlete.email, null, null, true]);
  assert.ok(!JSON.stringify(pending).includes("Ria Lifter"));
  const invitation = expect(await request(base, "GET", "/coach-workspace/relationship-invitations", undefined, athlete), 200, "invitations").invitations.find((i) => i.coach_user_id === coach.userId);
  expect(await request(base, "POST", `/coach-workspace/relationship-invitations/${invitation.relationship_id}/accept`, {}, athlete), 201, "accept");
  const accepted = await rosterEntry();
  assert.deepEqual([accepted.display_name, accepted.email, accepted.activity_id], ["Ria Lifter", athlete.email, "powerlifting"]);

  // Her kit, for the coach who coaches her only.
  const kitPath = `/coach-workspace/athletes/${athlete.userId}/equipment`;
  assert.equal(expect(await request(base, "GET", kitPath, undefined, coach), 200, "kit not given").given, false);
  expect(await request(base, "PUT", "/account/onboarding/equipment", { available_equipment: ["resistance_band"] }, athlete), 200, "bands only");
  assert.deepEqual(expect(await request(base, "GET", kitPath, undefined, coach), 200, "kit").equipment, ["Resistance band"]);

  // While Jo coaches her, Jo sets her sessions: no switching around it.
  const refused = await request(base, "POST", "/account/onboarding/train-on-my-own", {}, athlete);
  assert.equal(refused.response.status, 409, refused.text);
  assert.match(refused.text, /athlete_onboarding_coach_still_active/u);
  assert.equal((await scope()).fields.execution_scope, "coach_managed");

  // Not without her session's CSRF token either.
  const forged = await request(base, "POST", "/account/onboarding/train-on-my-own", {}, { cookie: athlete.cookie });
  assert.ok(forged.response.status >= 400, forged.text);

  // With bands only: Jo's exercises are marked, never swapped; a cable one done
  // with the band says so; and Jo is told which don't fit.
  const planned = [{ exercise_id: "back_squat" }, { exercise_id: "pallof_press" }, { exercise_id: "assisted_pull_up" }];
  const marked = await applyAthleteEquipment(athlete.userId, { activity_id: "powerlifting" }, planned, { swap: false });
  assert.deepEqual(marked.map((e) => e.exercise_id), planned.map((e) => e.exercise_id));
  assert.ok(marked[0].equipment_missing.length > 0 && marked[2].equipment_missing.length > 0);
  assert.deepEqual([marked[1].equipment_missing, marked[1].equipment_used], [undefined, ["Resistance band"]]);
  assert.deepEqual((await coachViewOfEquipment(athlete.userId, planned.map((e) => e.exercise_id))).cannot_do.map((e) => e.exercise_id), ["back_squat", "assisted_pull_up"]);

  expect(await request(base, "POST", `/coach-workspace/relationships/${encodeURIComponent(invitation.relationship_id)}/end`, {}, athlete), 200, "she ends the coaching");
  // Jo's own records keep her name; her sport and kit are no longer Jo's to see.
  const ended = await rosterEntry();
  assert.deepEqual([ended.display_name, ended.activity_id], ["Ria Lifter", null]);
  assert.equal((await request(base, "GET", kitPath, undefined, coach)).response.status, 403);

  const before = await scope();
  const switched = expect(await request(base, "POST", "/account/onboarding/train-on-my-own", {}, athlete), 200, "train on my own");
  const after = switched.current_effective_declaration;
  assert.equal(after.fields.execution_scope, "individual");
  assert.equal(after.declaration_version, before.declaration_version + 1);
  // Nothing else she declared changes.
  assert.deepEqual({ ...after.fields, execution_scope: "coach_managed" }, before.fields);

  // Asking again adds nothing.
  const again = expect(await request(base, "POST", "/account/onboarding/train-on-my-own", {}, athlete), 200, "again");
  assert.equal(again.current_effective_declaration.declaration_version, after.declaration_version);

  // Today now treats her as training on her own.
  const today = expect(await request(base, "POST", "/sessions/beta-athlete-today", { athlete_user_id: athlete.userId }, athlete), 200, "today");
  assert.equal(today.state, "no_current_assignment");

  // And no ex-coach's programme on the Programme page.
  const programme = expect(await request(base, "GET", "/account/onboarding/my-programme", undefined, athlete), 200, "my programme");
  assert.deepEqual([programme.status, programme.own_week], ["none", false]);
});
