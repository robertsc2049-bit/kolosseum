// DEV NOTE: A self-coached athlete's saved starter week follows their plan,
// over HTTP as the app uses it: the meet peak, the week's session limit,
// unstarted sessions, competition day, easier weeks and coming back after a
// break (coach review, 2026-12-09). Server helpers mirror
// set_logging_persistent_http.integration.test.mjs. Direct database access is
// limited to ageing the athlete's sessions and plan, and cleanup.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

// The training itself - a self-directed session also opens with a warm-up and ends with a cool-down.
const training = (exercises) => exercises.filter((e) => e.segment !== "warm_up" && e.segment !== "cool_down");


function repoRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      assert.ok(address && typeof address === "object");
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

function spawnNode(argumentsList, options) {
  const child = spawn(process.execPath, argumentsList, {
    stdio: ["ignore", "pipe", "pipe"],
    ...options
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
  child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
  return {
    child,
    get stdout() { return stdout; },
    get stderr() { return stderr; }
  };
}

async function waitForExit(child) {
  if (child.exitCode !== null) return { code: child.exitCode, signal: child.signalCode ?? null };
  return await new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal: signal ?? null }));
  });
}

async function waitForHealth(processRecord, baseUrl, timeoutMilliseconds = 20000) {
  const deadline = Date.now() + timeoutMilliseconds;
  let lastError = null;

  while (Date.now() < deadline) {
    if (processRecord.child.exitCode !== null) {
      const exit = await waitForExit(processRecord.child);
      throw new Error([
        "Server exited before health became ready.",
        `exit_code=${String(exit.code)}`,
        `signal=${String(exit.signal)}`,
        "stdout:", processRecord.stdout || "<empty>",
        "stderr:", processRecord.stderr || "<empty>"
      ].join("\n"));
    }

    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
      lastError = new Error(`Health returned ${response.status}`);
    }
    catch (error) {
      lastError = error;
    }
    await delay(120);
  }

  throw new Error([
    "Server did not become healthy.",
    `base_url=${baseUrl}`,
    `last_error=${lastError?.message ?? String(lastError)}`,
    "stdout:", processRecord.stdout || "<empty>",
    "stderr:", processRecord.stderr || "<empty>"
  ].join("\n"));
}

async function startServer(root, environment) {
  const mainModule = path.join(root, "dist", "src", "main.js");
  await fs.access(mainModule);
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const processRecord = spawnNode([mainModule], {
    cwd: root,
    // These athletes train on the generated programme: with no catalogue
    // authors, Kolosseum programmes published in this database (a dev
    // database often has some) don't ask them to choose one first.
    env: { ...environment, KOLOSSEUM_PROGRAMME_AUTHORS: "", PORT: String(port) }
  });
  await waitForHealth(processRecord, baseUrl);
  return { ...processRecord, baseUrl, port };
}

async function stopServer(server) {
  if (!server?.child || server.child.exitCode !== null) return;
  if (process.platform === "win32") server.child.kill();
  else server.child.kill("SIGTERM");
  await Promise.race([waitForExit(server.child), delay(3000)]);
  if (server.child.exitCode === null) {
    server.child.kill("SIGKILL");
    await Promise.race([waitForExit(server.child), delay(2000)]);
  }
}

async function restartServer(server, root, environment) {
  await stopServer(server);
  return await startServer(root, environment);
}

async function requestJson(baseUrl, method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  if (options.csrf) headers["x-kolosseum-csrf"] = options.csrf;

  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    redirect: "manual",
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; }
  catch { /* raw text is retained for assertion output */ }
  return { response, text, json };
}

function assertStatus(result, expected, label) {
  assert.equal(
    result.response.status,
    expected,
    `${label}: expected ${expected}, received ${result.response.status}. raw=${result.text}`
  );
}

function sessionCookie(result, label) {
  const values = typeof result.response.headers.getSetCookie === "function"
    ? result.response.headers.getSetCookie()
    : [result.response.headers.get("set-cookie")].filter(Boolean);
  const session = values.find((value) => String(value).startsWith("kolosseum_session="));
  assert.ok(session, `${label}: expected session cookie`);
  return String(session).split(";")[0];
}

async function withClient(databaseUrl, operation) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try { return await operation(client); }
  finally { await client.end(); }
}

// Choose the athlete's own exercise for every open slot of their week (the
// first eligible one not already in that day), as they would in the app.
// Moves a trained session into last week. A self-directed athlete's 2nd
// session in a week on a 1-day plan is a recovery session, so a test of
// "her next session" trains it a week later.
async function toLastWeek(databaseUrl, sessionId) {
  await withClient(databaseUrl, (client) => client.query("UPDATE sessions SET created_at = created_at - interval '7 days' WHERE session_id = $1", [sessionId]));
}

async function chooseAllExercises(baseUrl, cookie, csrf, pick = (options) => options[0]) {
  const listing = await requestJson(baseUrl, "GET", "/account/onboarding/exercises", { cookie });
  assertStatus(listing, 200, "load programme exercises");
  const selections = {};
  for (const day of listing.json.days) {
    const used = new Set(day.items.filter((i) => i.kind === "fixed").map((i) => i.exercise_id));
    for (const item of day.items.filter((i) => i.kind === "slot")) {
      const options = item.options.map((o) => o.exercise_id).filter((id) => !used.has(id));
      const choice = pick(options);
      used.add(choice);
      selections[item.slot_id] = choice;
    }
  }
  const saved = await requestJson(baseUrl, "PUT", "/account/onboarding/exercises", { cookie, csrf, body: { selections } });
  assertStatus(saved, 200, "save programme exercises");
  assert.equal(saved.json.complete, true);
  return { listing: listing.json, selections };
}

async function cleanup(databaseUrl, userId) {
  if (!userId) return;
  await withClient(databaseUrl, async (client) => {
    await client.query("DELETE FROM product_account_events WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM product_accounts WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM beta_product_records WHERE subject_user_id = $1", [userId]);
    await client.query("DELETE FROM beta_accounts WHERE user_id = $1", [userId]);
  });
}

const DATABASE_URL = process.env.DATABASE_URL;
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function withServer(run) {
  assert.ok(typeof DATABASE_URL === "string" && DATABASE_URL.trim().length > 0, "requires DATABASE_URL");
  const environment = { ...process.env, NODE_ENV: "test" };
  delete environment.SMOKE_NO_DB;
  const server = await startServer(repoRoot(), environment);
  const userIds = [];
  try { await run((...args) => athleteWithStarterWeek(server.baseUrl, userIds, ...args)); }
  finally {
    await stopServer(server);
    for (const id of userIds) await cleanup(DATABASE_URL, id);
  }
}

async function athleteWithStarterWeek(base, userIds, activity, level, days, plan) {
  const registered = await requestJson(base, "POST", "/account/register", { body: {
    actor_type: "athlete", display_name: "Own week", email: `own-week-${crypto.randomUUID()}@example.test`, password: "Onboarding-proof-2026", activity_id: activity,
    accepted_terms: true, accepted_consent: true, accepted_terms_version: "terms_v1", accepted_consent_version: "consent_v1", date_of_birth: "1990-01-15"
  } });
  assertStatus(registered, 201, "register");
  const userId = registered.json.account.user_id;
  userIds.push(userId);
  const cookie = sessionCookie(registered, "register");
  const csrf = registered.json.csrf_token;
  const call = (method, route, body) => requestJson(base, method, route, { cookie, csrf, ...(body ? { body } : {}) });
  assertStatus(await call("PATCH", "/account/onboarding/draft", { current_stage: "review", fields: {
    activity_id: activity, experience_level: level, training_days_per_week: days, execution_scope: "individual", product_acknowledged: true,
    jurisdiction_code: "england_wales", jurisdiction_acknowledged: true, instruction_density: "standard",
    accessibility_preferences: { reduced_motion: false, high_contrast: false, larger_text: false, screen_reader_optimised: false }, ...plan
  } }), 200, "draft");
  assertStatus(await call("POST", "/account/onboarding/confirm", { review_confirmed: true }), 200, "confirm");
  await chooseAllExercises(base, cookie, csrf);
  const starter = await call("GET", `/account/onboarding/training-week/starter?days=${days}`);
  assertStatus(starter, 200, "starter week");
  assertStatus(await call("PUT", "/account/onboarding/training-week", { days: starter.json.days }), 200, "save the starter week unedited");
  const { bootstrap } = (await call("GET", "/account/detail")).json;
  return {
    starter: starter.json.days,
    call,
    create: () => call("POST", "/blocks/compile?create_session=true&beta_path=true", {
      phase1_input: bootstrap.declaration_record.engine_phase1_input,
      beta_path_context: { auth_record: bootstrap.auth_record, acknowledgement_record: bootstrap.acknowledgement_record, declaration_record: bootstrap.declaration_record }
    }),
    async train(session, kg) {
      assertStatus(await call("POST", `/sessions/${session.session_id}/start`, {}), 200, "start");
      for (const e of training(session.planned_session.exercises)) {
        for (let i = 1; i <= e.sets; i++) {
          await call("POST", `/sessions/${session.session_id}/events`, { type: "SET_LOG_REPORT", client_request_id: crypto.randomUUID(), exercise_id: e.exercise_id, set_index: i, reps: e.reps ?? 5, load_value: kg, load_unit: "kg" });
        }
      }
    },
    // Their sessions so far as they were before fight week: not easy ones.
    wasNormalTraining: () => withClient(DATABASE_URL, (client) => client.query(
      `UPDATE sessions SET planned_session = jsonb_set(planned_session, '{exercises}', (SELECT jsonb_agg(e - 'easy_load' ORDER BY n) FROM jsonb_array_elements(planned_session->'exercises') WITH ORDINALITY AS x(e, n)))
       WHERE beta_subject_user_id = $1`, [userId])),
    // The same for everything they declared: the plan's start and the meet
    // move back with their sessions, as if n days had gone by.
    timePasses: (n) => withClient(DATABASE_URL, async (client) => {
      await client.query("UPDATE sessions SET created_at = created_at - make_interval(days => $2::int) WHERE beta_subject_user_id = $1", [userId, n]);
      const back = (value) => new Date(Date.parse(value) - n * 86_400_000).toISOString();
      for (const row of (await client.query("SELECT event_id, event_payload FROM product_account_events WHERE user_id = $1", [userId])).rows) {
        const payload = JSON.stringify(row.event_payload)
          .replace(/("effective_at_iso8601":")([^"]+)/gu, (_, key, value) => key + back(value))
          .replace(/("competition_date":")([^"]+)/gu, (_, key, value) => key + back(value).slice(0, 10));
        await client.query("UPDATE product_account_events SET event_payload = $2::jsonb, occurred_at = occurred_at - make_interval(days => $3::int) WHERE event_id = $1", [row.event_id, payload, n]);
      }
    }),
    daysPass: (n) => withClient(DATABASE_URL, (client) => client.query("UPDATE sessions SET created_at = created_at - make_interval(days => $2::int) WHERE beta_subject_user_id = $1", [userId, n]))
  };
}

const created = (result, label) => { assertStatus(result, 201, label); return result.json; };
const own = (session) => session.planned_session.own_training;

test("a pro powerlifter 5 days from a meet does two light sessions, then recovers; an unstarted or empty session doesn't move them on", { timeout: 240000 }, () => withServer(async (athlete) => {
  const a = await athlete("powerlifting", "pro", 3, { competition_event: "full_power", competition_date: inDays(5) });
  const first = created(await a.create(), "day 1");
  // The session shows the week of the meet, as a generated programme's does.
  assert.deepEqual([own(first).peak, own(first).meet_week], [true, true]);
  const squat = training(first.planned_session.exercises).find((e) => e.exercise_id === "back_squat");
  assert.deepEqual([squat.sets, squat.reps], [2, 1]);
  assert.ok(squat.intensity.type !== "percent_1rm" || squat.intensity.value <= 80, JSON.stringify(squat.intensity));
  const again = created(await a.create(), "day 1 again, after leaving the first unstarted");
  assert.equal(own(again).day_number, 1);
  assertStatus(await a.call("POST", `/sessions/${again.session_id}/start`, {}), 200, "started, nothing logged");
  const real = created(await a.create(), "day 1 again, after an empty session");
  assert.equal(own(real).day_number, 1);
  await a.train(real, 100);
  const second = created(await a.create(), "day 2");
  assert.equal(own(second).day_number, 2);
  await a.train(second, 100);
  const next = (await a.call("GET", "/account/onboarding/training-week")).json.next;
  assert.equal(next.recovery, true, "My training says what's next");
  const fourth = created(await a.create(), "a 3rd session that week");
  assert.equal(own(fourth).recovery, true);
  const work = training(fourth.planned_session.exercises);
  assert.ok(work.length >= 1 && work.length <= 4 && work.every((e) => e.sets <= 2), JSON.stringify(work.map((e) => [e.exercise_id, e.sets])));
  assert.ok(!work.some((e) => /squat|deadlift/u.test(e.exercise_id)));
}));

test("a powerlifter doesn't bench the day before the meet, and has no session on meet day", { timeout: 240000 }, () => withServer(async (athlete) => {
  const before = await athlete("powerlifting", "pro", 3, { competition_event: "full_power", competition_date: inDays(1) });
  for (let i = 0; i < 2; i++) {
    const result = await before.create();
    if (result.response.status === 201) {
      const ids = training(result.json.planned_session.exercises).map((e) => e.exercise_id);
      assert.ok(!ids.some((id) => /squat|deadlift|bench|press$/u.test(id)), ids.join(", "));
      await before.train(result.json, 20);
    }
    else assert.match(result.text, /match_day_rest/u);
  }
  const today = await athlete("powerlifting", "pro", 3, { competition_event: "full_power", competition_date: inDays(0) });
  const refused = await today.create();
  assertStatus(refused, 400, "meet day");
  assert.match(refused.text, /match_day_rest/u);
}));

test("a beginner boxer in fight week keeps last week's weights: no more weight in a taper", { timeout: 240000 }, () => withServer(async (athlete) => {
  const a = await athlete("boxing", "beginner", 3, { competition_date: inDays(6) });
  const first = created(await a.create(), "first session");
  await a.train(first, 40);
  await a.wasNormalTraining();
  await a.daysPass(7);
  const back = training(created(await a.create(), "the same day a week later").planned_session.exercises);
  const built = back.filter((e) => e.load_guidance?.type === "progression" && e.load_guidance.basis !== "first_time");
  assert.ok(built.length > 0, "some lifts build from last time");
  for (const e of built) assert.deepEqual([e.load_guidance.basis, e.intensity.value], ["easy", 40], e.exercise_id);
  // They go lighter still that day: the next session goes by their last
  // normal one (40 kg), not by the easy day's 30 kg.
  await a.train(created(await a.create(), "the easy session"), 30);
  await a.daysPass(7);
  const after = training(created(await a.create(), "a week on").planned_session.exercises).filter((e) => e.load_guidance?.basis === "easy");
  assert.ok(after.length > 0);
  for (const e of after) assert.equal(e.intensity.value, 40, e.exercise_id);
}));

test("a beginner who opens a session after 5 weeks off but doesn't train still gets the lighter first week when they do", { timeout: 240000 }, () => withServer(async (athlete) => {
  const a = await athlete("general_strength", "beginner", 1, {});
  assertStatus(await a.call("PUT", "/account/onboarding/break-adjustment", { enabled: true }), 200, "adjust for breaks");
  const first = created(await a.create(), "first session");
  await a.train(first, 40);
  await a.daysPass(35);
  const opened = created(await a.create(), "opened, not started");
  assert.equal(own(opened).reentry.reentry_week, true);
  assert.deepEqual(training(opened.planned_session.exercises).map((e) => e.sets), training(first.planned_session.exercises).map((e) => Math.max(1, Math.ceil(e.sets * 0.5))), "a deload week's sets, not a set off those as well");
  await a.daysPass(8);
  const later = created(await a.create(), "8 days later");
  assert.equal(own(later).reentry?.reentry_week, true, "43 days since they last trained");
  for (const e of training(later.planned_session.exercises)) if (e.intensity?.type === "load") assert.ok(e.intensity.value < 40, `${e.exercise_id} ${e.intensity.value}`);
}));

test("a week with an AMRAP in it saves, and the session runs it as one", { timeout: 240000 }, () => withServer(async (athlete) => {
  const a = await athlete("general_strength", "beginner", 3, { no_fixed_date: true });
  const days = structuredClone(a.starter);
  const dose = { intensity: { type: "bodyweight" }, rest_seconds: 0, group: { group_id: "metcon", group_type: "amrap", time_cap_seconds: 600 } };
  days[0].items.push(...["band_assisted_pull_up", "burpee", "air_squat"].map((exercise_id) => ({ exercise_id, sets: 1, reps: 8, dose })));
  assertStatus(await a.call("PUT", "/account/onboarding/training-week", { days }), 200, "save the week with an AMRAP");
  const workout = training(created(await a.create(), "day 1").planned_session.exercises).filter((e) => e.group_type === "amrap");
  assert.deepEqual(workout.map((e) => e.exercise_id), ["band_assisted_pull_up", "burpee", "air_squat"]);
  assert.ok(workout.every((e) => e.group_time_cap_seconds > 0));
}));

test("a prop and a wing get their own starter weeks, and a bench-only lifter no squat or deadlift day", { timeout: 240000 }, () => withServer(async (athlete) => {
  const week = async (...args) => (await athlete(...args)).starter.map((d) => d.items.map((x) => x.exercise_id));
  const prop = await week("rugby_union", "pro", 3, { no_fixed_date: true, position: "loosehead_prop" });
  const wing = await week("rugby_union", "pro", 3, { no_fixed_date: true, position: "wing" });
  assert.notDeepEqual(prop, wing);
  const bench = await week("powerlifting", "amateur", 3, { no_fixed_date: true, competition_event: "bench_only" });
  for (const day of bench) assert.match(day[0], /bench|press/u, day.join(", "));
  assert.ok(!bench.flat().includes("deadlift"));
}));

test("a powerlifter who changes an accessory midweek carries on at Day 2; changing the number of days starts again", { timeout: 240000 }, () => withServer(async (athlete) => {
  const a = await athlete("powerlifting", "amateur", 3, { competition_event: "full_power", no_fixed_date: true });
  await a.train(created(await a.create(), "day 1"), 100);
  const days = structuredClone(a.starter);
  days[2].items.at(-1).sets += 1;
  assertStatus(await a.call("PUT", "/account/onboarding/training-week", { days }), 200, "edit an accessory");
  assert.equal(own(created(await a.create(), "next")).day_number, 2);
  assertStatus(await a.call("PUT", "/account/onboarding/training-week", { days: days.slice(0, 2) }), 200, "two days");
  assert.equal(own(created(await a.create(), "a new week")).day_number, 1);
}));

test("a lifter who builds from logged weights and peaked on 180 kg singles starts the next block's sets lighter", { timeout: 240000 }, () => withServer(async (athlete) => {
  const a = await athlete("powerlifting", "amateur", 1, { competition_event: "full_power", competition_date: inDays(9) });
  assertStatus(await a.call("PUT", "/account/onboarding/maxes", { preferred_weight_unit: "kg", loading_method: "progression", maxes: [] }), 200, "progression");
  const squatOf = (session) => training(session.planned_session.exercises).find((e) => e.exercise_id === "back_squat");
  const peak = created(await a.create(), "peak");
  assert.equal(squatOf(peak).reps, 1);
  await a.train(peak, 180);
  // 9 days to the meet, the meet week, two weeks easy, then building again:
  // the Wednesday of the first building week, whatever day this runs.
  const meet = Date.parse(`${inDays(9)}T00:00:00Z`);
  const meetWeek = meet - ((new Date(meet).getUTCDay() + 6) % 7) * 86_400_000;
  await a.timePasses(Math.round((meetWeek + 23 * 86_400_000 - Date.parse(`${inDays(0)}T00:00:00Z`)) / 86_400_000));
  const squat = squatOf(created(await a.create(), "a building block"));
  assert.ok(squat.reps >= 4, String(squat.reps));
  assert.equal(squat.load_guidance.basis, "more_reps");
  assert.ok(squat.intensity.value >= 130 && squat.intensity.value <= 155, String(squat.intensity.value));
}));
