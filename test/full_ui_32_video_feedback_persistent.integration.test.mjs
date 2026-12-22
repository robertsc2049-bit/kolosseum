// DEV NOTE: FULL-UI-32 exercise video feedback lifecycle proof. Proves an
// athlete can upload a form-check video tied to one exercise in one real
// coach-managed session, that it lands pending in the correct coach's
// queue and nowhere else, that the coach can watch it, reply with text
// feedback (flipping it to reviewed in the same transaction), and that
// the athlete then sees that reply. Also proves the coach is always
// re-derived server-side from the session's own ownership columns (never
// client-supplied), that upload is idempotent, that a revoked
// relationship blocks new uploads against an already-existing session,
// that deterministic compile output is completely unaffected by any of
// this, and that everything survives a fresh-process restart. Every step
// crosses only public HTTP routes.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { app } from "../dist/src/server.js";
import { pool } from "../dist/src/db/pool.js";
import { STORAGE_ROOT } from "../dist/src/api/video_submission_storage.js";


// Seeds coach profiles and relationships through the early beta harness
// routes without an account cookie; sessions_access_gate.ts allows that only
// with this switch, and never in production.
process.env.KOLOSSEUM_SESSIONS_TEST_HARNESS = "1";

function repoRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function listen() {
  return await new Promise((resolve, reject) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
    server.once("error", reject);
  });
}

async function closeServer(server) {
  if (!server) return;
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function request(baseUrl, method, route, body, options = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  if (options.csrf) headers["x-kolosseum-csrf"] = options.csrf;

  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { response, text, json };
}

async function requestMultipart(baseUrl, route, fields, filePart, options = {}) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) formData.append(key, value);
  }
  if (filePart) {
    formData.append(
      "video",
      new Blob([filePart.buffer], { type: filePart.mimeType ?? "application/octet-stream" }),
      filePart.filename ?? "upload.bin"
    );
  }

  const headers = {};
  if (options.cookie) headers.cookie = options.cookie;
  if (options.csrf) headers["x-kolosseum-csrf"] = options.csrf;

  const response = await fetch(`${baseUrl}${route}`, { method: "POST", headers, body: formData });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { response, text, json };
}

function cookieNamed(result, cookieName, label) {
  const values =
    typeof result.response.headers.getSetCookie === "function"
      ? result.response.headers.getSetCookie()
      : [result.response.headers.get("set-cookie")].filter(Boolean);

  const found = values.find((value) => String(value).startsWith(`${cookieName}=`));
  assert.ok(found, `${label}: expected ${cookieName} cookie`);
  return String(found).split(";")[0];
}

function assertStatus(result, status, label) {
  assert.equal(
    result.response.status,
    status,
    `${label}: expected ${status}, received ${result.response.status}. raw=${result.text}`
  );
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
  if (child.exitCode !== null) {
    return { code: child.exitCode, signal: child.signalCode ?? null };
  }
  return await new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal: signal ?? null }));
  });
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function waitForHealth(processRecord, baseUrl, timeoutMilliseconds = 15000) {
  const deadline = Date.now() + timeoutMilliseconds;
  let lastError = null;

  while (Date.now() < deadline) {
    if (processRecord.child.exitCode !== null) {
      const exit = await waitForExit(processRecord.child);
      throw new Error(
        `Server exited before health became ready. exit_code=${exit.code} signal=${exit.signal}\n` +
        `stdout:\n${processRecord.stdout || "<empty>"}\nstderr:\n${processRecord.stderr || "<empty>"}`
      );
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

  throw new Error(
    `Server did not become healthy. base_url=${baseUrl} last_error=${lastError?.message ?? String(lastError)}\n` +
    `stdout:\n${processRecord.stdout || "<empty>"}\nstderr:\n${processRecord.stderr || "<empty>"}`
  );
}

async function startFreshServerProcess(root, environment) {
  const mainModule = path.join(root, "dist", "src", "main.js");
  await fs.access(mainModule);
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const processRecord = spawnNode([mainModule], {
    cwd: root,
    env: { ...environment, PORT: String(port) }
  });
  await waitForHealth(processRecord, baseUrl);
  return { ...processRecord, baseUrl, port };
}

async function stopFreshServerProcess(server) {
  if (!server?.child || server.child.exitCode !== null) return;
  if (process.platform === "win32") server.child.kill();
  else server.child.kill("SIGTERM");
  await Promise.race([waitForExit(server.child), delay(3000)]);
  if (server.child.exitCode === null) {
    server.child.kill("SIGKILL");
    await Promise.race([waitForExit(server.child), delay(2000)]);
  }
}

async function registerCoach(baseUrl, nonce, label) {
  const email = `video_${label}_coach_${nonce}@example.com`;
  const result = await request(baseUrl, "POST", "/account/register", {
    actor_type: "coach",
    display_name: `Video ${label} Coach`,
    email,
    password: `Video${label}Coach!2026`,
    accepted_terms: true,
    accepted_consent: true,
    accepted_terms_version: "terms_v1",
    date_of_birth: "1990-01-15", accepted_consent_version: "consent_v1"
  });
  assertStatus(result, 201, `${label} coach registration`);
  const cookie = cookieNamed(result, "kolosseum_session", `${label} coach registration`);
  const csrf = result.json?.csrf_token;

  assertStatus(await request(
    baseUrl, "PATCH", "/account/coach-onboarding/profile",
    { display_name: `Video ${label} Coach`, email },
    { cookie, csrf }
  ), 200, `${label} coach onboarding profile`);

  assertStatus(await request(
    baseUrl, "POST", "/account/coach-onboarding/terms",
    { accepted: true, terms_version: "terms_v1" },
    { cookie, csrf }
  ), 200, `${label} coach onboarding terms`);

  assertStatus(await request(
    baseUrl, "PATCH", "/account/coach-onboarding/accessibility",
    { accessibility_preferences: { reduced_motion: false, high_contrast: false, larger_text: false, screen_reader_optimised: false } },
    { cookie, csrf }
  ), 200, `${label} coach onboarding accessibility`);

  assertStatus(await request(
    baseUrl, "POST", "/account/coach-onboarding/complete",
    { completion_confirmed: true },
    { cookie, csrf }
  ), 200, `${label} coach onboarding complete`);

  return { userId: result.json?.account?.user_id ?? "", email, cookie, csrf };
}

async function registerAthlete(baseUrl, nonce, label) {
  const email = `video_${label}_athlete_${nonce}@example.com`;
  const result = await request(baseUrl, "POST", "/account/register", {
    actor_type: "athlete",
    display_name: `Video ${label} Athlete`,
    email,
    password: `Video${label}Athlete!2026`,
    activity_id: "powerlifting",
    accepted_terms: true,
    accepted_consent: true,
    accepted_terms_version: "terms_v1",
    date_of_birth: "1990-01-15", accepted_consent_version: "consent_v1"
  });
  assertStatus(result, 201, `${label} athlete registration`);
  return {
    userId: result.json?.account?.user_id ?? "",
    email,
    cookie: cookieNamed(result, "kolosseum_session", `${label} athlete registration`),
    csrf: result.json?.csrf_token
  };
}

async function seedRelationship(baseUrl, { relationshipId, coachUserId, athleteUserId, state }) {
  const now = new Date().toISOString();

  const result = await request(baseUrl, "POST", "/sessions/beta-coach-relationship", {
    relationship_id: relationshipId,
    coach_user_id: coachUserId,
    athlete_user_id: athleteUserId,
    relationship_state: state,
    relationship_scope: "individual_coach_athlete",
    accepted_at_iso8601: state === "accepted" ? now : null,
    created_at_iso8601: now,
    updated_at_iso8601: now,
    revoked_at_iso8601: state === "revoked" ? now : null,
    expires_at_iso8601: null
  });
  assertStatus(result, 201, `seed ${state} relationship ${relationshipId}`);
}

function phase1Input() {
  return {
    consent_granted: true,
    engine_version: "EB2-1.0.0",
    enum_bundle_version: "EB2-1.0.0",
    phase1_schema_version: "1.0.0",
    actor_type: "athlete",
    execution_scope: "individual",
    activity_id: "powerlifting",
    nd_mode: false,
    instruction_density: "standard",
    exposure_prompt_density: "standard",
    bias_mode: "none"
  };
}

function workItems() {
  return [
    ["back_squat", 75],
    ["bench_press", 75]
  ].map(([exerciseId, percent], index) => ({
    work_item_id: "",
    order_index: index + 1,
    exercise_id: exerciseId,
    planned_sets: 3,
    rep_mode: "fixed",
    planned_reps: 5,
    rep_min: 5,
    rep_max: 5,
    load_mode: "percent_1rm",
    percent_1rm: percent,
    weight_value: 20,
    weight_unit: "kg",
    rest_seconds: 120,
    role: index === 0 ? "primary" : "accessory",
    coaching_notes: "",
    segment: "working",
    group_id: "",
    group_type: "straight"
  }));
}

function blockWithSessions() {
  return {
    block_id: "",
    order_index: 1,
    name: "Full-UI-32 Block",
    description: "",
    block_type: "strength",
    week_count: 1,
    weeks: [{
      week_id: "",
      order_index: 1,
      sessions: [{
        session_id: "",
        order_index: 1,
        title: "Session 1",
        work_items: workItems()
      }]
    }]
  };
}

async function setUpStrengthProfile(baseUrl, coach, athleteUserId) {
  const dateOnly = new Date().toISOString().slice(0, 10);
  assertStatus(await request(baseUrl, "POST", "/coach-workspace/athlete-strength-profile", {
    coach_user_id: coach.userId,
    athlete_user_id: athleteUserId,
    preferred_weight_unit: "kg",
    load_rounding_increment: 2.5,
    bodyweight: 90,
    bodyweight_unit: "kg",
    benchmarks: [
      ["back_squat", 160],
      ["bench_press", 110]
    ].map(([exerciseId, value]) => ({
      benchmark_id: "",
      exercise_id: exerciseId,
      value,
      unit: "kg",
      basis: "tested_1rm",
      effective_date: dateOnly,
      source_note: "FULL-UI-32 integration proof"
    })),
    expected_current_record_sha256: null
  }, { cookie: coach.cookie, csrf: coach.csrf }), 201, "strength profile");
}

async function createActivatedTemplate(baseUrl, coachUserId, name) {
  const saved = await request(baseUrl, "POST", "/templates", {
    coach_user_id: coachUserId,
    template_version: 1,
    template_name: name,
    description: "FULL-UI-32 video feedback proof.",
    activity_id: "powerlifting",
    event_plan: null,
    blocks: [blockWithSessions()],
    updated_at_iso8601: new Date().toISOString()
  });
  assertStatus(saved, 201, `${name}: draft save`);
  const template = saved.json.template;

  assertStatus(
    await request(baseUrl, "POST", `/templates/${encodeURIComponent(template.template_id)}/complete`, {
      coach_user_id: coachUserId
    }),
    200,
    `${name}: complete`
  );

  assertStatus(
    await request(baseUrl, "POST", `/templates/${encodeURIComponent(template.template_id)}/activate`, {
      coach_user_id: coachUserId
    }),
    200,
    `${name}: activate`
  );

  return template;
}

async function createSessionForAthlete(baseUrl, coach, athleteUserId, nonce) {
  const template = await createActivatedTemplate(baseUrl, coach.userId, `Full32 Programme ${nonce}`);

  const assignment = await request(
    baseUrl,
    "POST",
    "/coach-workspace/athlete-assignment",
    {
      request_id: `full_ui_32_request_${nonce}`,
      requested_at_iso8601: new Date().toISOString(),
      coach_user_id: coach.userId,
      athlete_user_id: athleteUserId,
      template_id: template.template_id,
      activity_id: "powerlifting",
      event_id: ""
    },
    { cookie: coach.cookie, csrf: coach.csrf }
  );
  assertStatus(assignment, 201, "athlete assignment");

  const compiled = await request(
    baseUrl,
    "POST",
    "/blocks/compile?create_session=true&beta_path=true",
    {
      phase1_input: phase1Input(),
      beta_user_id: athleteUserId,
      beta_coach_user_id: coach.userId
    }
  );
  assertStatus(compiled, 201, "compile session");

  const sessionId = compiled.json.session_id;
  assert.ok(sessionId, "expected a created session id");
  return sessionId;
}

async function compileFixture(baseUrl, fixture) {
  const result = await request(baseUrl, "POST", "/blocks/compile", { phase1_input: fixture });
  assert.ok(
    result.response.status === 200 || result.response.status === 201,
    `deterministic compile: expected 200 or 201, received ${result.response.status}. raw=${result.text}`
  );
  return result.json;
}

function tinyMp4Buffer() {
  // Minimal ISO-BMFF ftyp box header - enough for sniffVideoFile's
  // ascii(4,8) === "ftyp" check, not a playable file.
  return Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
}

test(
  "Exercise video feedback: athlete uploads against a real coach-managed session, coach queue/reply lifecycle, ownership and relationship gating, idempotent upload, deterministic compile untouched, fresh-process restart",
  async (testContext) => {
    const root = repoRoot();
    const nonce = crypto.randomUUID().replaceAll("-", "").slice(0, 12);

    let server = null;
    let restarted = null;
    const coachUserIds = [];
    const athleteUserIds = [];
    const sessionIds = [];

    const cleanup = async () => {
      const allUserIds = [...coachUserIds, ...athleteUserIds].filter(Boolean);
      for (const sessionId of sessionIds) {
        await pool.query("DELETE FROM session_event_requests WHERE session_id = $1", [sessionId]).catch(() => {});
        await pool.query("DELETE FROM runtime_events WHERE session_id = $1", [sessionId]).catch(() => {});
        await pool.query("DELETE FROM session_event_seq WHERE session_id = $1", [sessionId]).catch(() => {});
      }
      if (allUserIds.length > 0) {
        await pool.query(
          `DELETE FROM product_video_submissions WHERE athlete_user_id = ANY($1::text[]) OR coach_user_id = ANY($1::text[])`,
          [allUserIds]
        ).catch(() => {});
        await pool.query(
          `DELETE FROM beta_product_records WHERE subject_user_id = ANY($1::text[]) OR actor_user_id = ANY($1::text[])`,
          [allUserIds]
        ).catch(() => {});
      }
      for (const userId of allUserIds) {
        await pool.query("DELETE FROM product_account_events WHERE user_id = $1", [userId]).catch(() => {});
        await pool.query("DELETE FROM product_auth_sessions WHERE user_id = $1", [userId]).catch(() => {});
        await pool.query("DELETE FROM product_auth_challenges WHERE user_id = $1", [userId]).catch(() => {});
        await pool.query("DELETE FROM product_accounts WHERE user_id = $1", [userId]).catch(() => {});
      }
      await fs.rm(STORAGE_ROOT, { recursive: true, force: true }).catch(() => {});
    };

    testContext.after(async () => {
      await stopFreshServerProcess(restarted);
      await closeServer(server);
      await cleanup();
    });

    server = await listen();
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const coach = await registerCoach(baseUrl, nonce, "a");
    coachUserIds.push(coach.userId);
    const strangerCoach = await registerCoach(baseUrl, nonce, "b");
    coachUserIds.push(strangerCoach.userId);
    const athlete = await registerAthlete(baseUrl, nonce, "1");
    athleteUserIds.push(athlete.userId);
    const strangerAthlete = await registerAthlete(baseUrl, nonce, "2");
    athleteUserIds.push(strangerAthlete.userId);

    await seedRelationship(baseUrl, {
      relationshipId: `video_rel_${nonce}`, coachUserId: coach.userId, athleteUserId: athlete.userId, state: "accepted"
    });
    await setUpStrengthProfile(baseUrl, coach, athlete.userId);

    const sessionId = await createSessionForAthlete(baseUrl, coach, athlete.userId, nonce);
    sessionIds.push(sessionId);

    const fixture = JSON.parse(await fs.readFile(
      path.join(root, "test", "fixtures", "golden", "inputs", "vanilla_minimal.json"), "utf8"
    ));
    const compileBefore = await compileFixture(baseUrl, fixture);

    // ============================================================
    // Athlete uploads a form-check video against one exercise in the
    // session. coach_user_id is never sent by the client - it must come
    // back correctly resolved from the session's own ownership columns.
    // ============================================================
    const firstUpload = await requestMultipart(
      baseUrl, "/video-feedback",
      {
        session_id: sessionId,
        work_item_id: "wi_back_squat",
        exercise_label: "Back Squat",
        caption: "Does my depth look ok?",
        client_request_id: `video_crid_${nonce}_1`
      },
      { buffer: tinyMp4Buffer(), mimeType: "video/mp4", filename: "back_squat.mp4" },
      { cookie: athlete.cookie, csrf: athlete.csrf }
    );
    assertStatus(firstUpload, 201, "athlete uploads a form-check video");
    const submissionId = firstUpload.json?.submission?.submission_id;
    assert.ok(submissionId, "expected a submission_id");
    assert.equal(firstUpload.json?.submission?.exercise_label, "Back Squat");
    assert.equal(firstUpload.json?.submission?.review_status, "pending");
    assert.equal(firstUpload.json?.submission?.coach_user_id, undefined, "coach_user_id must never be exposed to the athlete");
    assert.equal(firstUpload.json?.submission?.attachment_storage_key, undefined, "storage_key must never be exposed to the client");
    assert.ok(firstUpload.json?.submission?.url, "expected a fetchable url");

    // ============================================================
    // Idempotent replay - the same client_request_id must return the
    // same submission, not create a second row.
    // ============================================================
    const replayUpload = await requestMultipart(
      baseUrl, "/video-feedback",
      {
        session_id: sessionId,
        work_item_id: "wi_back_squat",
        exercise_label: "Back Squat",
        caption: "Does my depth look ok?",
        client_request_id: `video_crid_${nonce}_1`
      },
      { buffer: tinyMp4Buffer(), mimeType: "video/mp4", filename: "replay.mp4" },
      { cookie: athlete.cookie, csrf: athlete.csrf }
    );
    assertStatus(replayUpload, 201, "idempotent replay upload");
    assert.equal(replayUpload.json?.submission?.submission_id, submissionId, "replay returns the same submission");

    // ============================================================
    // Athlete lists/reads their own submission history.
    // ============================================================
    const athleteHistory = await request(baseUrl, "GET", "/video-feedback/submissions", undefined, { cookie: athlete.cookie });
    assertStatus(athleteHistory, 200, "athlete lists own video submissions");
    assert.equal(athleteHistory.json?.submissions?.length, 1, "replay did not create a second row");

    const athleteHistoryForSession = await request(
      baseUrl, "GET", `/video-feedback/submissions?session_id=${encodeURIComponent(sessionId)}`, undefined, { cookie: athlete.cookie }
    );
    assertStatus(athleteHistoryForSession, 200, "athlete lists submissions filtered by session");
    assert.equal(athleteHistoryForSession.json?.submissions?.length, 1);

    const athleteDetail = await request(baseUrl, "GET", `/video-feedback/submissions/${encodeURIComponent(submissionId)}`, undefined, { cookie: athlete.cookie });
    assertStatus(athleteDetail, 200, "athlete reads own submission detail");
    assert.deepEqual(athleteDetail.json?.submission?.feedback, [], "no coach feedback yet");

    const athleteMedia = await fetch(`${baseUrl}/video-feedback/submissions/${encodeURIComponent(submissionId)}/media`, {
      headers: { cookie: athlete.cookie }
    });
    assert.equal(athleteMedia.status, 200, "athlete can fetch their own video bytes");
    assert.deepEqual(Buffer.from(await athleteMedia.arrayBuffer()), tinyMp4Buffer());

    // ============================================================
    // An unrelated coach sees nothing and is blocked from reading.
    // ============================================================
    const strangerQueue = await request(baseUrl, "GET", "/coach-workspace/video-feedback/queue", undefined, { cookie: strangerCoach.cookie });
    assertStatus(strangerQueue, 200, "unrelated coach queue call succeeds");
    assert.equal(strangerQueue.json?.submissions?.length, 0, "unrelated coach sees no submissions");

    const strangerDetail = await request(
      baseUrl, "GET", `/coach-workspace/video-feedback/submissions/${encodeURIComponent(submissionId)}`, undefined, { cookie: strangerCoach.cookie }
    );
    assertStatus(strangerDetail, 404, "unrelated coach cannot read this submission's detail");

    const strangerMedia = await fetch(`${baseUrl}/coach-workspace/video-feedback/submissions/${encodeURIComponent(submissionId)}/media`, {
      headers: { cookie: strangerCoach.cookie }
    });
    assert.equal(strangerMedia.status, 404, "unrelated coach cannot fetch this submission's video bytes");

    // ============================================================
    // The correct coach sees it in their pending queue, can watch it,
    // and replies with text feedback.
    // ============================================================
    const coachQueue = await request(baseUrl, "GET", "/coach-workspace/video-feedback/queue", undefined, { cookie: coach.cookie });
    assertStatus(coachQueue, 200, "coach lists their pending video queue");
    assert.equal(coachQueue.json?.submissions?.length, 1);
    assert.equal(coachQueue.json?.submissions?.[0]?.submission_id, submissionId);

    const coachDetail = await request(
      baseUrl, "GET", `/coach-workspace/video-feedback/submissions/${encodeURIComponent(submissionId)}`, undefined, { cookie: coach.cookie }
    );
    assertStatus(coachDetail, 200, "coach reads submission detail");
    assert.equal(coachDetail.json?.submission?.caption, "Does my depth look ok?");

    const coachMedia = await fetch(`${baseUrl}/coach-workspace/video-feedback/submissions/${encodeURIComponent(submissionId)}/media`, {
      headers: { cookie: coach.cookie }
    });
    assert.equal(coachMedia.status, 200, "coach can fetch the real video bytes");
    assert.deepEqual(Buffer.from(await coachMedia.arrayBuffer()), tinyMp4Buffer());

    const missingFeedbackText = await request(
      baseUrl, "POST", `/coach-workspace/video-feedback/submissions/${encodeURIComponent(submissionId)}/feedback`,
      { feedback_text: "" }, { cookie: coach.cookie, csrf: coach.csrf }
    );
    assertStatus(missingFeedbackText, 400, "feedback requires non-empty text");
    assert.equal(missingFeedbackText.json?.error, "video_feedback_feedback_text_required");

    const badMark = await request(
      baseUrl, "POST", `/coach-workspace/video-feedback/submissions/${encodeURIComponent(submissionId)}/feedback`,
      { feedback_text: "Look here", marked_frame: { time_seconds: -1 } }, { cookie: coach.cookie, csrf: coach.csrf }
    );
    assertStatus(badMark, 400, "a mark that isn't one is refused, and nothing is sent");

    const markedFrame = { time_seconds: 5.18, points: { hip: { x: 0.4, y: 0.5 }, knee: { x: 0.5, y: 0.6 }, ankle: { x: 0.45, y: 0.8 } }, angles: ["knee"], bar: [{ t: 4, x: 0.5, y: 0.2 }, { t: 5.18, x: 0.51, y: 0.45 }] };
    const feedbackResult = await request(
      baseUrl, "POST", `/coach-workspace/video-feedback/submissions/${encodeURIComponent(submissionId)}/feedback`,
      { feedback_text: "Nice depth - keep your chest up through the ascent.", marked_frame: markedFrame }, { cookie: coach.cookie, csrf: coach.csrf }
    );
    assertStatus(feedbackResult, 201, "coach submits feedback");
    assert.equal(feedbackResult.json?.submission?.review_status, "reviewed");
    assert.equal(feedbackResult.json?.submission?.feedback?.length, 1);
    assert.equal(feedbackResult.json?.submission?.feedback?.[0]?.feedback_text, "Nice depth - keep your chest up through the ascent.");

    // ============================================================
    // Reviewed submissions fall out of the pending queue.
    // ============================================================
    const coachQueueAfterReview = await request(baseUrl, "GET", "/coach-workspace/video-feedback/queue", undefined, { cookie: coach.cookie });
    assertStatus(coachQueueAfterReview, 200, "coach queue after review");
    assert.equal(coachQueueAfterReview.json?.submissions?.length, 0, "reviewed submission is no longer pending");

    // ============================================================
    // The athlete now sees the coach's reply on their own history.
    // ============================================================
    const athleteDetailAfterFeedback = await request(
      baseUrl, "GET", `/video-feedback/submissions/${encodeURIComponent(submissionId)}`, undefined, { cookie: athlete.cookie }
    );
    assertStatus(athleteDetailAfterFeedback, 200, "athlete rereads submission detail after feedback");
    assert.equal(athleteDetailAfterFeedback.json?.submission?.review_status, "reviewed");
    assert.equal(athleteDetailAfterFeedback.json?.submission?.feedback?.[0]?.feedback_text, "Nice depth - keep your chest up through the ascent.");
    assert.deepEqual(athleteDetailAfterFeedback.json?.submission?.feedback?.[0]?.marked_frame, markedFrame, "the athlete gets the moment the coach marked");

    // ============================================================
    // Ownership / validation gates: unsupported bytes, missing fields, an
    // athlete who does not own this session, and a missing file are all
    // rejected without creating a stored record.
    // ============================================================
    const badBytes = await requestMultipart(
      baseUrl, "/video-feedback",
      { session_id: sessionId, work_item_id: "wi_bench_press", exercise_label: "Bench Press", client_request_id: `video_crid_${nonce}_bad` },
      { buffer: Buffer.from("this is not a video"), mimeType: "video/mp4", filename: "fake.mp4" },
      { cookie: athlete.cookie, csrf: athlete.csrf }
    );
    assertStatus(badBytes, 400, "unsniffable content is rejected regardless of declared type");
    assert.equal(badBytes.json?.error, "video_submission_type_unsupported");

    const missingFile = await requestMultipart(
      baseUrl, "/video-feedback",
      { session_id: sessionId, work_item_id: "wi_bench_press", exercise_label: "Bench Press", client_request_id: `video_crid_${nonce}_nofile` },
      null,
      { cookie: athlete.cookie, csrf: athlete.csrf }
    );
    assertStatus(missingFile, 400, "an upload with no file is rejected");
    assert.equal(missingFile.json?.error, "video_submission_file_required");

    const missingExerciseLabel = await requestMultipart(
      baseUrl, "/video-feedback",
      { session_id: sessionId, work_item_id: "wi_bench_press", client_request_id: `video_crid_${nonce}_nolabel` },
      { buffer: tinyMp4Buffer(), mimeType: "video/mp4", filename: "bench.mp4" },
      { cookie: athlete.cookie, csrf: athlete.csrf }
    );
    assertStatus(missingExerciseLabel, 400, "a missing exercise_label is rejected");
    assert.equal(missingExerciseLabel.json?.error, "video_feedback_exercise_label_invalid");

    const strangerAthleteUpload = await requestMultipart(
      baseUrl, "/video-feedback",
      { session_id: sessionId, work_item_id: "wi_bench_press", exercise_label: "Bench Press", client_request_id: `video_crid_${nonce}_stranger` },
      { buffer: tinyMp4Buffer(), mimeType: "video/mp4", filename: "bench.mp4" },
      { cookie: strangerAthlete.cookie, csrf: strangerAthlete.csrf }
    );
    assertStatus(strangerAthleteUpload, 403, "an athlete who does not own this session is rejected");
    assert.equal(strangerAthleteUpload.json?.error, "video_feedback_session_not_owned_by_athlete");

    const historyAfterRejections = await request(baseUrl, "GET", "/video-feedback/submissions", undefined, { cookie: athlete.cookie });
    assert.equal(historyAfterRejections.json?.submissions?.length, 1, "no rejected upload created a stored record");

    // ============================================================
    // After the relationship is revoked, a brand-new upload against the
    // SAME already-existing session is blocked - the relationship is
    // re-checked live at upload time, not just when the session was
    // created.
    // ============================================================
    await seedRelationship(baseUrl, {
      relationshipId: `video_rel_${nonce}_revoke`, coachUserId: coach.userId, athleteUserId: athlete.userId, state: "revoked"
    });

    const uploadAfterRevoke = await requestMultipart(
      baseUrl, "/video-feedback",
      { session_id: sessionId, work_item_id: "wi_bench_press", exercise_label: "Bench Press", client_request_id: `video_crid_${nonce}_revoked` },
      { buffer: tinyMp4Buffer(), mimeType: "video/mp4", filename: "bench.mp4" },
      { cookie: athlete.cookie, csrf: athlete.csrf }
    );
    assertStatus(uploadAfterRevoke, 403, "upload is blocked once the coach relationship is revoked");
    assert.equal(uploadAfterRevoke.json?.error, "video_feedback_relationship_not_accepted");

    const athleteHistoryAfterRevoke = await request(baseUrl, "GET", "/video-feedback/submissions", undefined, { cookie: athlete.cookie });
    assertStatus(athleteHistoryAfterRevoke, 200, "athlete's own history is unaffected by the coach relationship being revoked");
    assert.equal(athleteHistoryAfterRevoke.json?.submissions?.length, 1);

    // ============================================================
    // Deterministic compile output is completely unaffected by any of
    // this product-side activity - the closed-world engine boundary.
    // ============================================================
    const compileAfter = await compileFixture(baseUrl, fixture);
    assert.deepEqual(compileAfter, compileBefore, "Video feedback mutations altered deterministic compile output.");

    // ============================================================
    // Fresh-process restart: history, detail and file bytes reconstruct
    // identically from Postgres and disk.
    // ============================================================
    restarted = await startFreshServerProcess(root, process.env);
    const restartedHistory = await request(restarted.baseUrl, "GET", "/video-feedback/submissions", undefined, { cookie: athlete.cookie });
    assertStatus(restartedHistory, 200, "athlete history after fresh-process restart");
    assert.equal(restartedHistory.json?.submissions?.length, 1);
    assert.equal(restartedHistory.json?.submissions?.[0]?.submission_id, submissionId);
    assert.equal(restartedHistory.json?.submissions?.[0]?.review_status, "reviewed");

    const restartedMedia = await fetch(`${restarted.baseUrl}/video-feedback/submissions/${encodeURIComponent(submissionId)}/media`, {
      headers: { cookie: athlete.cookie }
    });
    assert.equal(restartedMedia.status, 200, "video file is still readable from disk after a fresh-process restart");
    assert.deepEqual(Buffer.from(await restartedMedia.arrayBuffer()), tinyMp4Buffer());
  }
);
