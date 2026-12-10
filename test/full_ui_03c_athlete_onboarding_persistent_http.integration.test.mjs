// DEV NOTE: FULL-UI-03C persistent HTTP proof.
// Product actions cross authenticated HTTP routes. Direct database access is
// limited to proof inspection and cleanup.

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

const accessibilityA = Object.freeze({
  reduced_motion: true,
  high_contrast: false,
  larger_text: false,
  screen_reader_optimised: true
});

const accessibilityB = Object.freeze({
  reduced_motion: false,
  high_contrast: true,
  larger_text: true,
  screen_reader_optimised: true
});

// A session counts as trained once something is logged in it.
async function logOneSet(baseUrl, session, cookie, csrf) {
  const exercise = session.planned_session.exercises.find((e) => e.segment !== "warm_up" && e.segment !== "cool_down");
  const logged = await requestJson(baseUrl, "POST", `/sessions/${session.session_id}/events`, { cookie, csrf, body: {
    type: "SET_LOG_REPORT", client_request_id: crypto.randomUUID(), exercise_id: exercise.exercise_id, set_index: 1, reps: exercise.reps ?? 5, load_value: 60, load_unit: "kg"
  } });
  assert.ok(logged.response.ok, logged.text);
}

test(
  "FULL-UI-03C draft progression confirmation history and fresh-process reconstruction are persistent",
  { timeout: 180000 },
  async (testContext) => {
    const root = repoRoot();
    const databaseUrl = process.env.DATABASE_URL;
    assert.ok(
      typeof databaseUrl === "string" && databaseUrl.trim().length > 0,
      "FULL-UI-03C integration proof requires DATABASE_URL"
    );

    const environment = { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "test" };
    delete environment.SMOKE_NO_DB;

    const nonce = crypto.randomUUID().replaceAll("-", "");
    const email = `onboarding-${nonce}@example.test`;
    const password = "Onboarding-proof-2026";
    let userId = "";
    let server = await startServer(root, environment);

    testContext.after(async () => {
      await stopServer(server);
      await cleanup(databaseUrl, userId);
    });

    const registration = await requestJson(server.baseUrl, "POST", "/account/register", {
      body: {
        actor_type: "athlete",
        display_name: "Onboarding Proof Athlete",
        email,
        password,
        activity_id: "powerlifting",
        accepted_terms: true,
        accepted_consent: true,
        accepted_terms_version: "terms_v1",
        date_of_birth: "1990-01-15", accepted_consent_version: "consent_v1"
      }
    });
    assertStatus(registration, 201, "register athlete");
    userId = registration.json?.account?.user_id ?? "";
    assert.ok(userId);
    let cookie = sessionCookie(registration, "register athlete");
    let csrf = registration.json?.csrf_token;
    assert.ok(csrf);

    const initial = await requestJson(server.baseUrl, "GET", "/account/onboarding/", { cookie });
    assertStatus(initial, 200, "initial onboarding");
    assert.equal(initial.json.onboarding_status, "incomplete");
    assert.equal(initial.json.current_stage, "activity");
    assert.equal(initial.json.saved_draft_state, false);
    assert.equal(initial.json.current_effective_declaration, null);

    const inferenceFailure = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", {
      cookie,
      csrf,
      body: {
        current_stage: "activity",
        fields: { readiness: "ready" }
      }
    });
    assertStatus(inferenceFailure, 422, "reject inference field");
    assert.equal(inferenceFailure.json.error, "athlete_onboarding_inference_field_prohibited");

    const activity = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", {
      cookie,
      csrf,
      body: {
        current_stage: "execution_scope",
        fields: { activity_id: "general_strength", experience_level: "amateur", training_days_per_week: 3 }
      }
    });
    assertStatus(activity, 200, "save activity");
    assert.equal(activity.json.saved_draft_state, true);
    assert.equal(activity.json.current_stage, "execution_scope");

    const execution = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", {
      cookie,
      csrf,
      body: {
        current_stage: "product_acknowledgement",
        fields: {
          activity_id: "general_strength",
          experience_level: "amateur",
          training_days_per_week: 3,
          execution_scope: "coach_managed"
        }
      }
    });
    assertStatus(execution, 200, "save execution scope");

    const backwards = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", {
      cookie,
      csrf,
      body: {
        current_stage: "activity",
        fields: {
          activity_id: "general_strength",
          experience_level: "amateur",
          training_days_per_week: 3,
          execution_scope: "coach_managed"
        }
      }
    });
    assertStatus(backwards, 200, "move backwards");
    assert.equal(backwards.json.current_stage, "activity");
    assert.equal(backwards.json.draft.fields.execution_scope, "coach_managed");

    const product = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", {
      cookie,
      csrf,
      body: {
        current_stage: "jurisdiction",
        fields: {
          activity_id: "general_strength",
          experience_level: "amateur",
          training_days_per_week: 3,
          execution_scope: "coach_managed",
          product_acknowledged: true
        }
      }
    });
    assertStatus(product, 200, "save product acknowledgement");

    const jurisdiction = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", {
      cookie,
      csrf,
      body: {
        current_stage: "accessibility",
        fields: {
          ...product.json.draft.fields,
          jurisdiction_code: "scotland",
          jurisdiction_acknowledged: true
        }
      }
    });
    assertStatus(jurisdiction, 200, "save jurisdiction");

    const accessibility = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", {
      cookie,
      csrf,
      body: {
        current_stage: "instruction_density",
        fields: {
          ...jurisdiction.json.draft.fields,
          accessibility_preferences: accessibilityA
        }
      }
    });
    assertStatus(accessibility, 200, "save accessibility");

    const review = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", {
      cookie,
      csrf,
      body: {
        current_stage: "review",
        fields: {
          ...accessibility.json.draft.fields,
          instruction_density: "minimal"
        }
      }
    });
    assertStatus(review, 200, "save instruction density and open review");
    assert.equal(review.json.current_stage, "review");

    const invalidConfirmation = await requestJson(server.baseUrl, "POST", "/account/onboarding/confirm", {
      cookie,
      csrf,
      body: { review_confirmed: false }
    });
    assertStatus(invalidConfirmation, 422, "reject unconfirmed review");
    assert.ok(invalidConfirmation.json.field_errors.review_confirmed);

    const confirmation = await requestJson(server.baseUrl, "POST", "/account/onboarding/confirm", {
      cookie,
      csrf,
      body: { review_confirmed: true }
    });
    assertStatus(confirmation, 200, "confirm onboarding");
    assert.equal(confirmation.json.onboarding_status, "completed");
    assert.equal(confirmation.json.completion_persisted, true);
    assert.equal(confirmation.json.saved_draft_state, false);
    assert.equal(confirmation.json.current_effective_declaration.declaration_status, "current");
    assert.equal(confirmation.json.current_effective_declaration.fields.activity_id, "general_strength");
    assert.equal(confirmation.json.current_effective_declaration.fields.execution_scope, "coach_managed");
    assert.equal(confirmation.json.historical_declaration_count, 0);
    const originalDeclarationId = confirmation.json.current_effective_declaration.declaration_id;

    const postCompletionDraft = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", {
      cookie,
      csrf,
      body: {
        current_stage: "activity",
        fields: { activity_id: "powerlifting" }
      }
    });
    assertStatus(postCompletionDraft, 409, "reject declaration draft after completion");

    const unlawfulEdit = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie,
      csrf,
      body: {
        activity_id: "powerlifting",
        accessibility_preferences: accessibilityB,
        instruction_density: "detailed"
      }
    });
    assertStatus(unlawfulEdit, 422, "reject immutable field edit");
    assert.ok(unlawfulEdit.json.field_errors.activity_id);

    // training_focus is optional on this endpoint - an omitted key must not
    // reset it (there is none declared yet). Sending the other two fields
    // unchanged too makes this a true no-op (matching every other
    // already-current value) - proves omission falls back to the previous
    // value, not just "doesn't error," since a genuine no-op never creates
    // a new declaration version.
    const preferenceUpdateWithoutTrainingFocus = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie,
      csrf,
      body: {
        accessibility_preferences: accessibilityA,
        instruction_density: "minimal"
      }
    });
    assertStatus(preferenceUpdateWithoutTrainingFocus, 200, "update preferences without training_focus");
    assert.equal(preferenceUpdateWithoutTrainingFocus.json.current_effective_declaration.declaration_id, originalDeclarationId, "a true no-op must not create a new declaration version");
    assert.deepEqual(preferenceUpdateWithoutTrainingFocus.json.current_effective_declaration.fields.training_focus ?? [], []);

    const invalidTrainingFocus = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie,
      csrf,
      body: {
        accessibility_preferences: accessibilityA,
        instruction_density: "standard",
        training_focus: ["not_a_real_focus"]
      }
    });
    assertStatus(invalidTrainingFocus, 422, "reject an unsupported training_focus token");
    assert.ok(invalidTrainingFocus.json.field_errors.training_focus);

    const preferenceUpdate = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie,
      csrf,
      body: {
        accessibility_preferences: accessibilityB,
        instruction_density: "detailed",
        training_focus: ["strength", "power", "power"]
      }
    });
    assertStatus(preferenceUpdate, 200, "update lawful preferences");
    assert.equal(preferenceUpdate.json.current_effective_declaration.declaration_version, 2);
    assert.notEqual(preferenceUpdate.json.current_effective_declaration.declaration_id, originalDeclarationId);
    assert.equal(preferenceUpdate.json.current_effective_declaration.fields.activity_id, "general_strength");
    assert.equal(preferenceUpdate.json.current_effective_declaration.fields.execution_scope, "coach_managed");
    assert.deepEqual(preferenceUpdate.json.current_effective_declaration.fields.accessibility_preferences, accessibilityB);
    assert.deepEqual(preferenceUpdate.json.current_effective_declaration.fields.training_focus, ["strength", "power"]);
    assert.equal(preferenceUpdate.json.historical_declaration_count, 1);
    assert.equal(preferenceUpdate.json.historical_declarations[0].declaration_id, originalDeclarationId);
    assert.equal(preferenceUpdate.json.historical_declarations[0].declaration_status, "superseded");
    assert.equal(preferenceUpdate.json.historical_declarations[0].immutable, true);

    const databaseProof = await withClient(databaseUrl, async (client) => {
      return await client.query(
        `
        SELECT event_type, event_payload
        FROM product_account_events
        WHERE
          user_id = $1
          AND event_type IN (
            'athlete_onboarding_draft_saved',
            'athlete_declaration_confirmed'
          )
        ORDER BY occurred_at ASC, event_id ASC
        `,
        [userId]
      );
    });
    assert.ok(databaseProof.rows.filter((row) => row.event_type === "athlete_onboarding_draft_saved").length >= 7);
    assert.equal(databaseProof.rows.filter((row) => row.event_type === "athlete_declaration_confirmed").length, 2);

    server = await restartServer(server, root, environment);

    const reconstructed = await requestJson(server.baseUrl, "GET", "/account/onboarding/", { cookie });
    assertStatus(reconstructed, 200, "fresh-process reconstruction");
    assert.equal(reconstructed.json.onboarding_status, "completed");
    assert.equal(reconstructed.json.current_effective_declaration.declaration_version, 2);
    assert.deepEqual(reconstructed.json.current_effective_declaration.fields.training_focus, ["strength", "power"]);
    assert.equal(reconstructed.json.historical_declarations[0].declaration_id, originalDeclarationId);

    const signOut = await requestJson(server.baseUrl, "POST", "/account/sign-out", {
      cookie,
      csrf,
      body: {}
    });
    assertStatus(signOut, 204, "sign out");

    const signIn = await requestJson(server.baseUrl, "POST", "/account/sign-in", {
      body: { email, password }
    });
    assertStatus(signIn, 200, "sign in after restart");
    cookie = sessionCookie(signIn, "sign in after restart");
    csrf = signIn.json.csrf_token;

    const signedInReconstruction = await requestJson(server.baseUrl, "GET", "/account/onboarding/", { cookie });
    assertStatus(signedInReconstruction, 200, "sign-in reconstruction");
    assert.equal(signedInReconstruction.json.current_effective_declaration.declaration_version, 2);
    assert.equal(signedInReconstruction.json.historical_declaration_count, 1);
    assert.deepEqual(signedInReconstruction.json.inference_boundary, {
      ability_inferred: false,
      safety_inferred: false,
      readiness_inferred: false,
      suitability_inferred: false
    });

    // Training level: the declared level reaches the engine's phase-1 input
    // (it selects the level programme), and stays editable via preferences.
    const current = signedInReconstruction.json.current_effective_declaration.fields;
    assert.equal(current.experience_level, "amateur");
    const detailBefore = await requestJson(server.baseUrl, "GET", "/account/detail", { cookie });
    assertStatus(detailBefore, 200, "account detail before level change");
    assert.equal(detailBefore.json.bootstrap?.declaration_record?.engine_phase1_input?.experience_level, "amateur");

    const levelChange = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie,
      csrf,
      body: {
        accessibility_preferences: current.accessibility_preferences,
        instruction_density: current.instruction_density,
        experience_level: "pro"
      }
    });
    assertStatus(levelChange, 200, "change training level");
    assert.equal(levelChange.json.current_effective_declaration.fields.experience_level, "pro");
    const detailAfter = await requestJson(server.baseUrl, "GET", "/account/detail", { cookie });
    assert.equal(detailAfter.json.bootstrap?.declaration_record?.engine_phase1_input?.experience_level, "pro");

    const invalidLevel = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie,
      csrf,
      body: {
        accessibility_preferences: current.accessibility_preferences,
        instruction_density: current.instruction_density,
        experience_level: "expert"
      }
    });
    assertStatus(invalidLevel, 422, "reject unknown training level");
  }
);

test(
  "FULL-UI-03C a powerlifter must declare a competition event, which reaches the engine and stays editable",
  { timeout: 180000 },
  async (testContext) => {
    const root = repoRoot();
    const databaseUrl = process.env.DATABASE_URL;
    assert.ok(typeof databaseUrl === "string" && databaseUrl.trim().length > 0, "requires DATABASE_URL");
    const environment = { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "test" };
    delete environment.SMOKE_NO_DB;

    const nonce = crypto.randomUUID().replaceAll("-", "");
    let userId = "";
    const server = await startServer(root, environment);
    testContext.after(async () => {
      await stopServer(server);
      await cleanup(databaseUrl, userId);
    });

    const registration = await requestJson(server.baseUrl, "POST", "/account/register", {
      body: {
        actor_type: "athlete", display_name: "Powerlifting Event Athlete", email: `pl-event-${nonce}@example.test`,
        password: "Onboarding-proof-2026", activity_id: "powerlifting", accepted_terms: true, accepted_consent: true,
        accepted_terms_version: "terms_v1", date_of_birth: "1990-01-15", accepted_consent_version: "consent_v1"
      }
    });
    assertStatus(registration, 201, "register powerlifter");
    userId = registration.json?.account?.user_id ?? "";
    const cookie = sessionCookie(registration, "register powerlifter");
    const csrf = registration.json?.csrf_token;
    const draft = (current_stage, fields) => requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", { cookie, csrf, body: { current_stage, fields } });

    const base = { activity_id: "powerlifting", experience_level: "amateur", training_days_per_week: 4, competition_date: "2026-12-05" };
    const missingEvent = await draft("execution_scope", base);
    assertStatus(missingEvent, 422, "a powerlifter cannot pass the training-level stage without an event");
    assert.ok(missingEvent.json.field_errors?.competition_event, "the refusal names competition_event");
    assertStatus(await draft("execution_scope", { ...base, competition_event: "bench" }), 422, "unknown event refused");
    // A draft saved before the training-level stage can't be confirmed
    // without the event either.
    const allButEvent = {
      ...base, execution_scope: "individual", product_acknowledged: true, jurisdiction_code: "england_wales", jurisdiction_acknowledged: true,
      accessibility_preferences: { reduced_motion: false, high_contrast: false, larger_text: false, screen_reader_optimised: false },
      instruction_density: "standard"
    };
    assertStatus(await draft("experience_level", allButEvent), 200, "early draft saved");
    const earlyConfirm = await requestJson(server.baseUrl, "POST", "/account/onboarding/confirm", { cookie, csrf, body: { review_confirmed: true } });
    assertStatus(earlyConfirm, 422, "confirm refused without an event");
    assert.equal(earlyConfirm.json.field_errors?.competition_event, "Choose your competition event before continuing.");
    const { experience_level: _level, ...noLevelFields } = allButEvent;
    assertStatus(await draft("experience_level", noLevelFields), 200, "draft before the level");
    const noLevel = await requestJson(server.baseUrl, "POST", "/account/onboarding/confirm", { cookie, csrf, body: { review_confirmed: true } });
    assertStatus(noLevel, 422, "confirm refused without a training level");
    assert.equal(noLevel.json.field_errors?.experience_level, "Choose your training level to continue.");

    const fields = {
      ...base,
      competition_event: "bench_only",
      execution_scope: "individual",
      product_acknowledged: true,
      jurisdiction_code: "england_wales",
      jurisdiction_acknowledged: true,
      accessibility_preferences: { reduced_motion: false, high_contrast: false, larger_text: false, screen_reader_optimised: false },
      instruction_density: "standard"
    };
    assertStatus(await draft("review", fields), 200, "complete draft with an event");
    const confirmed = await requestJson(server.baseUrl, "POST", "/account/onboarding/confirm", { cookie, csrf, body: { review_confirmed: true } });
    assertStatus(confirmed, 200, "confirm");
    assert.equal(confirmed.json.current_effective_declaration.fields.competition_event, "bench_only");

    const engineEvent = async () => {
      const detail = await requestJson(server.baseUrl, "GET", "/account/detail", { cookie });
      assertStatus(detail, 200, "account detail");
      return detail.json.bootstrap?.declaration_record?.engine_phase1_input?.competition_event;
    };
    assert.equal(await engineEvent(), "bench_only", "the event reaches the engine's phase-1 input");

    const prefs = (extra) => requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie, csrf, body: { accessibility_preferences: fields.accessibility_preferences, instruction_density: "standard", ...extra }
    });
    const changed = await prefs({ competition_event: "squat_only" });
    assertStatus(changed, 200, "change event");
    assert.equal(changed.json.current_effective_declaration.fields.competition_event, "squat_only");
    assert.equal(await engineEvent(), "squat_only", "an event change refreshes the engine declaration");
    assertStatus(await prefs({ competition_event: "strongman_medley" }), 422, "unknown event refused in preferences");
    // A lifter who doesn't compete trains all three lifts: no event reaches the engine.
    const notCompeting = await prefs({ competition_event: "not_competing" });
    assertStatus(notCompeting, 200, "not competing");
    assert.equal(notCompeting.json.current_effective_declaration.fields.competition_event, "not_competing");
    assert.equal(await engineEvent(), undefined, "not competing builds the base (full power) programme");

    // Switching sport drops the event: it only applies to powerlifting.
    const switched = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/activity", {
      cookie, csrf, body: { new_activity_id: "general_strength", apply_at: "immediately" }
    });
    assertStatus(switched, 200, "switch to general strength");
    const after = await requestJson(server.baseUrl, "GET", "/account/onboarding/", { cookie });
    assert.equal(after.json.current_effective_declaration.fields.activity_id, "general_strength");
    assert.equal(after.json.current_effective_declaration.fields.competition_event, undefined, "event dropped with the sport");
    assert.equal(await engineEvent(), undefined, "the engine input no longer carries an event");
    assertStatus(await prefs({ competition_event: "bench_only" }), 422, "a general-strength athlete cannot declare an event");
  }
);

test(
  "FULL-UI-03C a self-directed athlete's sessions follow their periodised training plan",
  { timeout: 180000 },
  async (testContext) => {
    const root = repoRoot();
    const databaseUrl = process.env.DATABASE_URL;
    assert.ok(typeof databaseUrl === "string" && databaseUrl.trim().length > 0, "requires DATABASE_URL");
    const environment = { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "test" };
    delete environment.SMOKE_NO_DB;

    const nonce = crypto.randomUUID().replaceAll("-", "");
    let userId = "";
    const server = await startServer(root, environment);
    testContext.after(async () => {
      await stopServer(server);
      await cleanup(databaseUrl, userId);
    });

    const registration = await requestJson(server.baseUrl, "POST", "/account/register", {
      body: {
        actor_type: "athlete", display_name: "Periodised Athlete", email: `periodised-${nonce}@example.test`,
        password: "Onboarding-proof-2026", activity_id: "rugby_union", accepted_terms: true, accepted_consent: true,
        accepted_terms_version: "terms_v1", date_of_birth: "1990-01-15", accepted_consent_version: "consent_v1"
      }
    });
    assertStatus(registration, 201, "register rugby athlete");
    userId = registration.json?.account?.user_id ?? "";
    const cookie = sessionCookie(registration, "register rugby athlete");
    const csrf = registration.json?.csrf_token;
    const draft = (current_stage, fields) => requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", { cookie, csrf, body: { current_stage, fields } });

    const base = { activity_id: "rugby_union", experience_level: "amateur" };
    const noPlan = await draft("execution_scope", base);
    assertStatus(noPlan, 422, "training days are required before later stages");
    assert.ok(noPlan.json.field_errors?.training_days_per_week);
    const noDates = await draft("execution_scope", { ...base, training_days_per_week: 3 });
    assertStatus(noDates, 422, "a team athlete declares season dates or no fixed season");
    assert.ok(noDates.json.field_errors?.season_start_date);

    // Season opens 5 weeks from today: pre-season.
    const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    const fields = {
      ...base,
      training_days_per_week: 3,
      season_start_date: day(35),
      season_end_date: day(250),
      execution_scope: "individual",
      product_acknowledged: true,
      jurisdiction_code: "england_wales",
      jurisdiction_acknowledged: true,
      accessibility_preferences: { reduced_motion: false, high_contrast: false, larger_text: false, screen_reader_optimised: false },
      instruction_density: "standard"
    };
    assertStatus(await draft("review", fields), 200, "complete draft");
    assertStatus(await requestJson(server.baseUrl, "POST", "/account/onboarding/confirm", { cookie, csrf, body: { review_confirmed: true } }), 200, "confirm");

    const compile = async () => {
      const detail = await requestJson(server.baseUrl, "GET", "/account/detail", { cookie });
      const bootstrap = detail.json.bootstrap;
      assert.equal(bootstrap.declaration_record.engine_phase1_input.training_cycle, undefined, "the cycle is never part of the declaration");
      return requestJson(server.baseUrl, "POST", "/blocks/compile?create_session=true&beta_path=true", {
        cookie, csrf,
        body: {
          phase1_input: bootstrap.declaration_record.engine_phase1_input,
          beta_path_context: {
            auth_record: bootstrap.auth_record,
            acknowledgement_record: bootstrap.acknowledgement_record,
            declaration_record: bootstrap.declaration_record
          }
        }
      });
    };

    // A session never starts with an empty slot: the athlete chooses first.
    const unchosen = await compile();
    assertStatus(unchosen, 400, "no session before exercises are chosen");
    assert.equal(unchosen.json?.details?.failure_token, "exercise_selection_required");
    assert.ok(unchosen.json.details.details.missing_slot_ids.length > 0);
    const { selections: chosen } = await chooseAllExercises(server.baseUrl, cookie, csrf);

    const sessions = [];
    for (let i = 0; i < 4; i++) {
      const created = await compile();
      assertStatus(created, 201, `create session ${i + 1}`);
      sessions.push(created.json);
      // Only a started session moves the week on.
      assertStatus(await requestJson(server.baseUrl, "POST", `/sessions/${created.json.session_id}/start`, { cookie, csrf, body: {} }), 200, `start session ${i + 1}`);
      await logOneSet(server.baseUrl, created.json, cookie, csrf);
    }
    const cycles = sessions.map((s) => s.planned_session.training_cycle);
    for (const c of cycles) {
      assert.equal(c.macro_phase, "pre_season", "5 weeks before the season is pre-season");
      assert.equal(c.cycle_model, "season");
      assert.equal(c.days_per_week, 3);
      assert.equal(c.meso_week, 1, "a new plan starts on week 1 of its first block, never on a deload");
      assert.equal(c.deload, false);
    }
    assert.deepEqual(cycles.map((c) => c.session_slot), [0, 1, 2, 3], "the week rotates through the declared days, then keeps counting");
    const focus = cycles.map((c) => c.day_focus);
    assert.deepEqual(focus.slice(0, 3), ["lower_body_power", "upper_body_strength", "full_body_power"]);
    // A 4th session on a 3-day plan is a recovery session, not day 1 again at full load.
    assert.deepEqual(cycles.map((c) => c.recovery_session === true), [false, false, false, true]);
    assert.ok(training(sessions[3].planned_session.exercises).every((e) => e.sets <= 2), "a recovery session is easy sets");
    // A session created and left unstarted (an abandoned start) doesn't move her on a day.
    const leftUnstarted = await compile();
    const again = await compile();
    assertStatus(again, 201, "create again after an unstarted session");
    assert.equal(leftUnstarted.json.planned_session.training_cycle.session_slot, 4);
    assert.equal(again.json.planned_session.training_cycle.session_slot, 4);
    const ids = sessions.map((s) => s.planned_session.exercises.map((e) => e.exercise_id).join(","));
    assert.equal(new Set(ids.slice(0, 3)).size, 3, "three different sessions in the week");
    // Every exercise in the sessions is the athlete's own choice (rugby names nothing).
    const chosenIds = new Set(Object.values(chosen));
    for (const s of sessions) for (const e of training(s.planned_session.exercises)) assert.ok(chosenIds.has(e.exercise_id), `${e.exercise_id} was chosen by the athlete`);

    // The session state the athlete trains from carries the same plan position.
    const state = await requestJson(server.baseUrl, "GET", `/sessions/${sessions[1].session_id}/state`, { cookie });
    assertStatus(state, 200, "session state");
    assert.equal(state.json.training_cycle?.day_focus, "upper_body_strength");

    // Moving the season start into the past puts the athlete in-season, with a
    // two-session strength week whatever days they have.
    const prefs = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie, csrf,
      body: {
        accessibility_preferences: fields.accessibility_preferences, instruction_density: "standard",
        training_days_per_week: 5, season_start_date: day(-14), season_end_date: day(200)
      }
    });
    assertStatus(prefs, 200, "update the training plan");
    assert.equal(prefs.json.current_effective_declaration.fields.training_days_per_week, 5);
    const inSeason = await compile();
    assertStatus(inSeason, 201, "in-season session");
    assert.equal(inSeason.json.planned_session.training_cycle.macro_phase, "in_season");
    assert.equal(inSeason.json.planned_session.training_cycle.sessions_per_week, 2);

    // Dates or "no fixed season" are replaced as a whole, never both.
    const noFixed = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie, csrf,
      body: { accessibility_preferences: fields.accessibility_preferences, instruction_density: "standard", training_days_per_week: 5, no_fixed_date: true }
    });
    assertStatus(noFixed, 200, "switch to no fixed season");
    const noFixedFields = noFixed.json.current_effective_declaration.fields;
    assert.equal(noFixedFields.no_fixed_date, true);
    assert.equal(noFixedFields.season_start_date, undefined);
    assertStatus(await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie, csrf,
      body: { accessibility_preferences: fields.accessibility_preferences, instruction_density: "standard", training_days_per_week: 5, competition_date: day(40) }
    }), 422, "a team athlete cannot plan to a competition date");
  }
);

test(
  "FULL-UI-03C a self-directed athlete chooses their own exercises; only competition lifts are named, nothing is chosen for them, nothing is locked out, and they can add their own or repeat one",
  { timeout: 180000 },
  async (testContext) => {
    const root = repoRoot();
    const databaseUrl = process.env.DATABASE_URL;
    assert.ok(typeof databaseUrl === "string" && databaseUrl.trim().length > 0, "requires DATABASE_URL");
    const environment = { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "test" };
    delete environment.SMOKE_NO_DB;

    const nonce = crypto.randomUUID().replaceAll("-", "");
    let userId = "";
    const server = await startServer(root, environment);
    testContext.after(async () => {
      await stopServer(server);
      await cleanup(databaseUrl, userId);
    });

    const registration = await requestJson(server.baseUrl, "POST", "/account/register", {
      body: {
        actor_type: "athlete", display_name: "Choosing Powerlifter", email: `choosing-${nonce}@example.test`,
        password: "Onboarding-proof-2026", activity_id: "powerlifting", accepted_terms: true, accepted_consent: true,
        accepted_terms_version: "terms_v1", date_of_birth: "1990-01-15", accepted_consent_version: "consent_v1"
      }
    });
    assertStatus(registration, 201, "register powerlifter");
    userId = registration.json?.account?.user_id ?? "";
    const cookie = sessionCookie(registration, "register powerlifter");
    const csrf = registration.json?.csrf_token;
    const fields = {
      activity_id: "powerlifting", experience_level: "amateur", competition_event: "full_power",
      training_days_per_week: 3, no_fixed_date: true, execution_scope: "individual", product_acknowledged: true,
      jurisdiction_code: "england_wales", jurisdiction_acknowledged: true,
      accessibility_preferences: { reduced_motion: false, high_contrast: false, larger_text: false, screen_reader_optimised: false },
      instruction_density: "standard"
    };
    assertStatus(await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", { cookie, csrf, body: { current_stage: "review", fields } }), 200, "draft");
    assertStatus(await requestJson(server.baseUrl, "POST", "/account/onboarding/confirm", { cookie, csrf, body: { review_confirmed: true } }), 200, "confirm");

    const listing = await requestJson(server.baseUrl, "GET", "/account/onboarding/exercises", { cookie });
    assertStatus(listing, 200, "programme exercises");
    assert.equal(listing.json.status, "ok");
    assert.equal(listing.json.complete, false);
    const days = listing.json.days;
    assert.deepEqual(days.map((d) => d.day_id), ["squat", "bench", "deadlift"]);
    const fixed = days.flatMap((d) => d.items.filter((i) => i.kind === "fixed").map((i) => i.exercise_id));
    for (const lift of ["back_squat", "paused_bench_press", "deadlift"]) assert.ok(fixed.includes(lift), `${lift} is named`);
    const slots = days.flatMap((d) => d.items.filter((i) => i.kind === "slot").map((i) => ({ ...i, day: d.day_id })));
    assert.ok(slots.length >= 10, "everything else is the athlete's to choose");
    assert.ok(slots.every((slot) => slot.selected_exercise_id === null), "nothing is chosen for them");
    assert.ok(slots.every((slot) => slot.options.length > 0 && slot.options.every((o) => o.display_name)), "every slot recommends named options");
    assert.ok(listing.json.all_exercises.length > 100 && listing.json.all_exercises.every((o) => o.display_name), "every exercise can be chosen");
    assert.equal(listing.json.missing_slot_ids.length, slots.length);

    const squatSlot = slots.find((slot) => slot.day === "squat" && slot.movement_pattern_id === "squat");
    const put = (selections) => requestJson(server.baseUrl, "PUT", "/account/onboarding/exercises", { cookie, csrf, body: { selections } });
    for (const [selections, label] of [
      [{ "squat.made_up_1": "front_squat" }, "a slot that is not in the programme"],
      [{ [squatSlot.slot_id]: "made_up_lift" }, "an exercise that does not exist"],
      [{ [squatSlot.slot_id]: "custom_never_added" }, "an own exercise that was never added"]
    ]) {
      const refused = await put(selections);
      assertStatus(refused, 422, `refuse ${label}`);
      assert.ok(Object.keys(refused.json.field_errors ?? {}).length === 1, label);
    }

    // Nothing is locked out: an exercise the programme would not recommend for
    // the slot can still be chosen, and the athlete is told why it is not one.
    const offPlan = await put({ [squatSlot.slot_id]: "bench_press" });
    assertStatus(offPlan, 200, "choose an exercise outside the recommendations");
    const offPlanSlot = offPlan.json.days.flatMap((d) => d.items).find((i) => i.slot_id === squatSlot.slot_id);
    assert.equal(offPlanSlot.selected_exercise_id, "bench_press");
    assert.equal(offPlanSlot.selected_fit_note, "Trains a different movement from this slot.");

    // Partial progress saves, and the session names exactly what is still empty.
    const partial = await put({ [squatSlot.slot_id]: "front_squat" });
    assertStatus(partial, 200, "save one choice");
    assert.equal(partial.json.complete, false);
    assert.equal(partial.json.selections[squatSlot.slot_id], "front_squat");
    assert.equal(partial.json.days.flatMap((d) => d.items).find((i) => i.slot_id === squatSlot.slot_id).selected_fit_note, null, "a recommended choice has no note");
    const detail = await requestJson(server.baseUrl, "GET", "/account/detail", { cookie });
    const compile = () => requestJson(server.baseUrl, "POST", "/blocks/compile?create_session=true&beta_path=true", {
      cookie, csrf,
      body: {
        phase1_input: detail.json.bootstrap.declaration_record.engine_phase1_input,
        beta_path_context: { auth_record: detail.json.bootstrap.auth_record, acknowledgement_record: detail.json.bootstrap.acknowledgement_record, declaration_record: detail.json.bootstrap.declaration_record }
      }
    });
    const refused = await compile();
    assertStatus(refused, 400, "no session with empty slots");
    assert.equal(refused.json.details.failure_token, "exercise_selection_required");
    const squatDayMissing = slots.filter((slot) => slot.day === "squat" && slot.slot_id !== squatSlot.slot_id).map((slot) => slot.slot_id);
    assert.deepEqual(refused.json.details.details.missing_slot_ids, squatDayMissing, "names the squat day's empty slots only");

    // Choose everything - including back-off sets of the named back squat and
    // an exercise of her own - and the session is the named lifts plus her choices.
    const pick = (options) => options[options.length - 1];
    const { selections: chosenAll } = await chooseAllExercises(server.baseUrl, cookie, csrf, pick);
    const ownSlot = slots.find((slot) => slot.day === "squat" && slot.slot_id !== squatSlot.slot_id);
    const selections = { ...chosenAll, [squatSlot.slot_id]: "back_squat", [ownSlot.slot_id]: "custom_zercher_squat" };
    const zercher = { exercise_id: "custom_zercher_squat", display_name: "Zercher squat" };
    const mismatched = await requestJson(server.baseUrl, "PUT", "/account/onboarding/exercises", { cookie, csrf,
      body: { selections, custom_exercises: [{ exercise_id: "custom_front_squat", display_name: "Zercher squat" }] } });
    assertStatus(mismatched, 422, "an own exercise whose id does not match its name");
    const withOwn = await requestJson(server.baseUrl, "PUT", "/account/onboarding/exercises", { cookie, csrf, body: { selections, custom_exercises: [zercher] } });
    assertStatus(withOwn, 200, "add her own exercise and repeat the back squat");
    assert.deepEqual(withOwn.json.custom_exercises, [zercher]);
    assert.equal(withOwn.json.complete, true);
    const ownListed = withOwn.json.days.flatMap((d) => d.items).find((i) => i.slot_id === ownSlot.slot_id);
    assert.equal(ownListed.selected_fit_note, "Your own exercise - make sure it trains what this slot is for.");
    const reloaded = await requestJson(server.baseUrl, "GET", "/account/onboarding/exercises", { cookie });
    assert.deepEqual(reloaded.json.custom_exercises, [zercher], "her own exercises are kept");

    const created = await compile();
    assertStatus(created, 201, "session with every slot chosen");
    const squatDay = days.find((d) => d.day_id === "squat");
    const seen = new Map();
    const expected = squatDay.items.map((i) => (i.kind === "fixed" ? i.exercise_id : selections[i.slot_id])).map((id) => {
      const n = (seen.get(id) ?? 0) + 1;
      seen.set(id, n);
      return n === 1 ? id : `${id}__r${n}`;
    });
    const sessionExercises = training(created.json.planned_session.exercises);
    assert.deepEqual(sessionExercises.map((e) => e.exercise_id), expected);
    const named = (id) => sessionExercises.find((e) => e.exercise_id === id)?.display_name;
    const backSquatLabel = squatDay.items.find((i) => i.exercise_id === "back_squat").display_name;
    assert.equal(named("back_squat__r2"), `${backSquatLabel} (2)`, "the repeat is its own, numbered entry");
    assert.equal(named("custom_zercher_squat"), "Zercher squat", "her own exercise by its name");
    assert.equal(named("back_squat"), backSquatLabel, "registry exercises carry their registry name");

    // Becoming a beginner keeps every choice - nothing is locked out - and
    // flags any that are no longer recommended for the new level.
    const prefs = await requestJson(server.baseUrl, "PATCH", "/account/onboarding/preferences", {
      cookie, csrf, body: { accessibility_preferences: fields.accessibility_preferences, instruction_density: "standard", experience_level: "beginner" }
    });
    assertStatus(prefs, 200, "change to beginner");
    const after = await requestJson(server.baseUrl, "GET", "/account/onboarding/exercises", { cookie });
    assert.equal(after.json.complete, true, "no choice is dropped");
    for (const day of after.json.days) {
      for (const item of day.items.filter((i) => i.kind === "slot")) {
        assert.equal(item.selected_exercise_id, selections[item.slot_id], `${item.slot_id} keeps the athlete's choice`);
        const recommended = item.options.some((o) => o.exercise_id === item.selected_exercise_id);
        assert.equal(item.selected_fit_note === null, recommended, `${item.slot_id} is flagged only when no longer recommended`);
      }
    }
  }
);

test(
  "FULL-UI-03C layoff: a powerlifter back after 5 weeks away gets a lighter re-entry week and a welcome-back note, not the block's heaviest week",
  { timeout: 180000 },
  async (testContext) => {
    const root = repoRoot();
    const databaseUrl = process.env.DATABASE_URL;
    assert.ok(typeof databaseUrl === "string" && databaseUrl.trim().length > 0, "requires DATABASE_URL");
    const environment = { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "test" };
    delete environment.SMOKE_NO_DB;

    const nonce = crypto.randomUUID().replaceAll("-", "");
    let userId = "";
    const server = await startServer(root, environment);
    testContext.after(async () => {
      await stopServer(server);
      await cleanup(databaseUrl, userId);
    });

    const registration = await requestJson(server.baseUrl, "POST", "/account/register", {
      body: {
        actor_type: "athlete", display_name: "Returning Powerlifter", email: `returning-${nonce}@example.test`,
        password: "Onboarding-proof-2026", activity_id: "powerlifting", accepted_terms: true, accepted_consent: true,
        accepted_terms_version: "terms_v1", date_of_birth: "1990-01-15", accepted_consent_version: "consent_v1"
      }
    });
    assertStatus(registration, 201, "register powerlifter");
    userId = registration.json?.account?.user_id ?? "";
    const cookie = sessionCookie(registration, "register powerlifter");
    const csrf = registration.json?.csrf_token;
    const fields = {
      activity_id: "powerlifting", experience_level: "amateur", competition_event: "full_power",
      training_days_per_week: 3, no_fixed_date: true, execution_scope: "individual", product_acknowledged: true,
      jurisdiction_code: "england_wales", jurisdiction_acknowledged: true,
      accessibility_preferences: { reduced_motion: false, high_contrast: false, larger_text: false, screen_reader_optimised: false },
      instruction_density: "standard"
    };
    assertStatus(await requestJson(server.baseUrl, "PATCH", "/account/onboarding/draft", { cookie, csrf, body: { current_stage: "review", fields } }), 200, "draft");
    assertStatus(await requestJson(server.baseUrl, "POST", "/account/onboarding/confirm", { cookie, csrf, body: { review_confirmed: true } }), 200, "confirm");
    await chooseAllExercises(server.baseUrl, cookie, csrf);
    const detail = await requestJson(server.baseUrl, "GET", "/account/detail", { cookie });
    const compile = () => requestJson(server.baseUrl, "POST", "/blocks/compile?create_session=true&beta_path=true", {
      cookie, csrf,
      body: {
        phase1_input: detail.json.bootstrap.declaration_record.engine_phase1_input,
        beta_path_context: { auth_record: detail.json.bootstrap.auth_record, acknowledgement_record: detail.json.bootstrap.acknowledgement_record, declaration_record: detail.json.bootstrap.declaration_record }
      }
    });

    const first = await compile();
    assertStatus(first, 201, "first session");
    assert.equal(first.json.planned_session.training_cycle?.reentry, undefined, "a first session is not a return");
    // She trained it: a session opened and left unstarted is not training.
    assertStatus(await requestJson(server.baseUrl, "POST", `/sessions/${first.json.session_id}/start`, { cookie, csrf, body: {} }), 200, "start the first session");
    await logOneSet(server.baseUrl, first.json, cookie, csrf);

    // She ticked "Adjust for breaks" for herself: off until then, and logged.
    const breakCsrf = (await requestJson(server.baseUrl, "GET", "/account/detail", { cookie })).json.csrf_token;
    assert.deepEqual((await requestJson(server.baseUrl, "GET", "/account/onboarding/break-adjustment", { cookie })).json, { enabled: false, changed_at: null });
    assertStatus(await requestJson(server.baseUrl, "PUT", "/account/onboarding/break-adjustment", { cookie, csrf: breakCsrf, body: { enabled: "yes" } }), 422, "on or off only");
    const ticked = await requestJson(server.baseUrl, "PUT", "/account/onboarding/break-adjustment", { cookie, csrf: breakCsrf, body: { enabled: true } });
    assertStatus(ticked, 200, "ticked");
    assert.equal(ticked.json.enabled, true);
    assertStatus(await requestJson(server.baseUrl, "PUT", "/account/onboarding/break-adjustment", { cookie, csrf: breakCsrf, body: { enabled: true } }), 200, "the same again");
    const logged = await withClient(databaseUrl, (client) => client.query(
      "SELECT event_payload, occurred_at FROM product_account_events WHERE user_id = $1 AND event_type = 'break_adjustment_set'", [userId]
    ));
    assert.deepEqual(logged.rows.map((row) => row.event_payload), [{ enabled: true, previous: false, set_by: "athlete", schema_version: "break_adjustment_v1" }], "one change, logged once");
    assert.equal(new Date(logged.rows[0].occurred_at).toISOString(), ticked.json.changed_at);

    // Her last session was 5 weeks ago.
    await withClient(databaseUrl, (client) => client.query(
      "UPDATE sessions SET created_at = now() - interval '38 days' WHERE beta_subject_user_id = $1", [userId]
    ));
    const back = await compile();
    assertStatus(back, 201, "session after the layoff");
    const cycle = back.json.planned_session.training_cycle;
    assert.equal(cycle.meso_week, 4, "re-entry at deload level");
    assert.equal(cycle.deload, true);
    assert.equal(cycle.reentry.gap_days, 38);
    assert.equal(cycle.reentry.long_layoff, true);
    assert.equal(cycle.reentry.reentry_week, true);
    const squat = back.json.planned_session.exercises.find((e) => e.exercise_id === "back_squat");
    const firstSquat = first.json.planned_session.exercises.find((e) => e.exercise_id === "back_squat");
    assert.ok(squat.sets < firstSquat.sets, `fewer sets on return (${squat.sets} vs ${firstSquat.sets})`);

    // The session screen gets the same record.
    const state = await requestJson(server.baseUrl, "GET", `/sessions/${back.json.session_id}/state`, { cookie });
    assertStatus(state, 200, "session state");
    assert.equal(state.json.training_cycle?.reentry?.gap_days, 38);
  }
);
