// Browser security headers (src/security_headers.ts): every response carries
// them, HSTS only over HTTPS, and the server no longer says it runs Express.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import express from "express";

import { CONTENT_SECURITY_POLICY, securityHeaders } from "../dist/src/security_headers.js";

async function headersFor(trustProxy, requestHeaders = {}) {
  const app = express();
  app.set("trust proxy", trustProxy);
  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.get("/x", (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/x`, { headers: requestHeaders });
    await res.text();
    return res.headers;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("every response says what the browser may load, and can't be framed", async () => {
  const h = await headersFor(false);
  assert.equal(h.get("content-security-policy"), CONTENT_SECURITY_POLICY);
  assert.equal(h.get("x-content-type-options"), "nosniff");
  assert.equal(h.get("x-frame-options"), "DENY");
  assert.equal(h.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(h.get("cross-origin-opener-policy"), "same-origin");
  assert.equal(h.get("x-powered-by"), null);
});

test("the policy allows only this site, plus the YouTube and Vimeo demo players", () => {
  assert.match(CONTENT_SECURITY_POLICY, /script-src 'self'(;|$)/u);
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /'unsafe-eval'/u);
  assert.match(CONTENT_SECURITY_POLICY, /frame-src https:\/\/www\.youtube-nocookie\.com https:\/\/player\.vimeo\.com/u);
  assert.match(CONTENT_SECURITY_POLICY, /frame-ancestors 'none'/u);
  assert.match(CONTENT_SECURITY_POLICY, /object-src 'none'/u);
});

test("HSTS only over HTTPS: behind the proxy, not on plain local HTTP", async () => {
  assert.equal((await headersFor(false)).get("strict-transport-security"), null);
  assert.equal((await headersFor(1, { "x-forwarded-proto": "http" })).get("strict-transport-security"), null);
  assert.match((await headersFor(1, { "x-forwarded-proto": "https" })).get("strict-transport-security"), /max-age=31536000/u);
});

test("no page has an inline script the policy would block", () => {
  for (const file of ["public/app/index.html", "public/admin/index.html", "public/org/index.html"]) {
    const html = fs.readFileSync(file, "utf8");
    for (const tag of html.match(/<script\b[^>]*>/giu) ?? []) {
      assert.match(tag, /\bsrc=/u, `${file} has an inline script: ${tag}`);
    }
    assert.doesNotMatch(html, /\son[a-z]+="/u, `${file} has an inline event handler`);
  }
});

test("the server turns the headers on", () => {
  const server = fs.readFileSync("src/server.ts", "utf8");
  assert.match(server, /app\.disable\("x-powered-by"\)/u);
  assert.match(server, /app\.use\(securityHeaders\)/u);
});
