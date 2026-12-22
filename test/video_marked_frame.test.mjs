// The moment a coach marks in a form video (src/api/marked_frame.ts), and that
// the body tracking stays in the coach's browser.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";

import express from "express";

import { parseMarkedFrame } from "../dist/src/api/marked_frame.js";
import { APP_CONTENT_SECURITY_POLICY, CONTENT_SECURITY_POLICY, securityHeaders } from "../dist/src/security_headers.js";

const good = { time_seconds: 5.18, points: { hip: { x: 0.4, y: 0.5 }, knee: { x: 0.123456, y: 1 } }, angles: ["hip", "knee"] };

test("a mark is kept as a time, joints and angles, and nothing else", () => {
  assert.deepEqual(parseMarkedFrame({ ...good, note: "x" }), { time_seconds: 5.18, points: { hip: { x: 0.4, y: 0.5 }, knee: { x: 0.1235, y: 1 } }, angles: ["knee", "hip"] });
  assert.deepEqual(parseMarkedFrame({ time_seconds: 0 }), { time_seconds: 0, points: {}, angles: [] });
  assert.equal(parseMarkedFrame(undefined), null);
  assert.equal(parseMarkedFrame(null), null);
});

test("anything else is refused", () => {
  for (const bad of ["5", 5, [], {}, { time_seconds: "5" }, { time_seconds: -1 }, { time_seconds: 3601 }, { time_seconds: NaN },
    { ...good, points: [] }, { ...good, points: { head: { x: 0, y: 0 } } }, { ...good, points: { hip: { x: 1.1, y: 0 } } }, { ...good, points: { hip: { x: "0", y: 0 } } }, { ...good, points: { hip: null } },
    { ...good, angles: ["ankle"] }, { ...good, angles: "knee" }]) assert.equal(parseMarkedFrame(bad), undefined, JSON.stringify(bad));
});

test("a mark can carry the bar's path through a rep, in order and of a sensible size", () => {
  const bar = [{ t: 1, x: 0.51239, y: 0.2 }, { t: 1.03333, x: 0.5, y: 0.25, note: "x" }];
  assert.deepEqual(parseMarkedFrame({ ...good, bar }).bar, [{ t: 1, x: 0.5124, y: 0.2 }, { t: 1.033, x: 0.5, y: 0.25 }]);
  assert.equal("bar" in parseMarkedFrame(good), false);
  const long = (n) => Array.from({ length: n }, (_, i) => ({ t: i / 30, x: 0.5, y: 0.5 }));
  assert.equal(parseMarkedFrame({ ...good, bar: long(300) }).bar.length, 300);
  for (const bad of [null, "x", {}, [], long(1), long(301), [bar[1], bar[0]], [bar[0], null], [bar[0], { t: 2, x: 1.1, y: 0 }], [bar[0], { t: "2", x: 0, y: 0 }], [bar[0], { t: 3601, x: 0, y: 0 }]]) {
    assert.equal(parseMarkedFrame({ ...good, bar: bad }), undefined, JSON.stringify(bad)?.slice(0, 80));
  }
});

test("only the app may compile WebAssembly, and nothing may connect to another site", async () => {
  const app = express();
  app.use(securityHeaders);
  app.use((_req, res) => res.json({}));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const policy = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`)).headers.get("content-security-policy");
    assert.equal(await policy("/app/"), APP_CONTENT_SECURITY_POLICY);
    for (const path of ["/admin/", "/org/", "/application", "/health"]) assert.equal(await policy(path), CONTENT_SECURITY_POLICY, path);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.match(APP_CONTENT_SECURITY_POLICY, /script-src 'self' 'wasm-unsafe-eval';/u);
  assert.doesNotMatch(APP_CONTENT_SECURITY_POLICY, /'unsafe-eval'/u);
  // The tracking library sends usage figures to Google unless this stops it.
  for (const policy of [APP_CONTENT_SECURITY_POLICY, CONTENT_SECURITY_POLICY]) assert.match(policy, /(?:^|; )connect-src 'self'(?:;|$)/u);
});

test("the tracking model is the one we checked, and its files come from our own site", () => {
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync("public/app/pose/pose_landmarker_full.task")).digest("hex"), "4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad");
  const tracker = fs.readFileSync("public/app-src/utils/poseTracker.ts", "utf8");
  assert.doesNotMatch(tracker, /https?:/u);
  const version = JSON.parse(fs.readFileSync("package.json", "utf8")).devDependencies["@mediapipe/tasks-vision"];
  assert.ok(tracker.includes(`VERSION = "${version}"`), "browsers keep the files under this version");
});
