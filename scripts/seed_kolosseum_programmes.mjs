#!/usr/bin/env node
// Create the Kolosseum programmes (product/programmes/kolosseum_programmes_v1.mjs)
// in a catalogue author's programme library, through the same API the
// builder uses.
//
// By default each programme is created as a DRAFT, for the author to review
// and edit in the builder, then complete, activate and publish to athletes
// from the programme page. Nothing reaches athletes until then.
//
//   KOLOSSEUM_BASE_URL=http://localhost:3000 \
//   KOLOSSEUM_AUTHOR_EMAIL=... KOLOSSEUM_AUTHOR_PASSWORD=... \
//   node scripts/seed_kolosseum_programmes.mjs [--publish]
//
// --publish (local testing only): also completes, activates and lists each
// programme, and sets which programme each one offers next. Programmes the
// author already has (same name) are skipped.
//
// --refresh-drafts: brings the author's existing DRAFTS up to date with the
// programme content (e.g. warm-ups and cool-downs added since they were
// seeded) - but only a draft nobody has saved since it was seeded. A draft
// the author has edited is left as is and listed, as is anything already
// completed or active.
//
// --add-sources: adds what each programme is based on (its sources, from
// product/programmes/programme_sources.mjs) to the author's programmes that
// are already listed for athletes. Everything else on each listing - title,
// summary, levels, whether it's listed, what comes next - stays as it is.
//
// --rename: recognised programmes used to end "(based on <the original>)".
// Gives the published ones their current title and summary, and brings drafts
// nobody has edited up to date. Ones it can't rename are listed at the end.

import { PROGRAMMES } from "../product/programmes/kolosseum_programmes_v1.mjs";
import { templateBody } from "../product/programmes/programme_template_body.mjs";

const base = (process.env.KOLOSSEUM_BASE_URL || "http://localhost:3000").replace(/\/$/u, "");
const email = process.env.KOLOSSEUM_AUTHOR_EMAIL;
const password = process.env.KOLOSSEUM_AUTHOR_PASSWORD;
const publish = process.argv.includes("--publish");
const refreshDrafts = process.argv.includes("--refresh-drafts");
const addSources = process.argv.includes("--add-sources");
const rename = process.argv.includes("--rename");
if (!email || !password) {
  console.error("Set KOLOSSEUM_AUTHOR_EMAIL and KOLOSSEUM_AUTHOR_PASSWORD (the catalogue author's account).");
  process.exit(1);
}

let cookie = "";
let csrf = "";
async function call(method, route, body) {
  const headers = { origin: base };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf && method !== "GET") headers["x-kolosseum-csrf"] = csrf;
  const response = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = response.headers.getSetCookie?.() ?? [];
  const session = set.find((c) => c.startsWith("kolosseum_session="));
  if (session) cookie = session.split(";")[0];
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${text.slice(0, 300)}`);
  return json;
}

await call("POST", "/account/sign-in", { email, password });
let detail = await call("GET", "/account/detail");
csrf = detail.csrf_token;
// An account that's both an athlete and a coach signs in as the role it
// signed up as: act as its coaching side.
const roles = Array.isArray(detail.account?.roles) ? detail.account.roles : [detail.account?.actor_type];
if (detail.account?.actor_type !== "coach" && roles.includes("coach")) {
  await call("POST", "/account/roles/active", { role: "coach" });
  detail = await call("GET", "/account/detail");
  csrf = detail.csrf_token;
}
const coachUserId = detail.account?.user_id;
if (detail.account?.actor_type !== "coach") {
  throw new Error("The author must be a coach account. In the app, open Account and click \"Also coach athletes\", finish the coach setup, then run this again.");
}

// Every exercise must be one the builder offers.
const registry = new Set(((await call("GET", "/templates/exercises")).exercises ?? []).map((e) => e.exercise_id));
const unknown = new Set();
for (const p of PROGRAMMES) for (const b of p.blocks) for (const w of b.weeks) for (const s of w) for (const i of s.items) if (!registry.has(i.id)) unknown.add(`${p.key}: ${i.id}`);
if (unknown.size) throw new Error(`Exercises the builder doesn't offer:\n${[...unknown].join("\n")}`);

// A draft nobody has saved since it was seeded still has its updated time
// equal to its created time; any save in the builder moves it on.
function untouchedSinceSeeded(template) {
  const created = Date.parse(template.created_at_iso8601 ?? "");
  const updated = Date.parse(template.updated_at_iso8601 ?? "");
  return Number.isFinite(created) && Number.isFinite(updated) && Math.abs(updated - created) < 2000;
}

const libraryTemplates = (await call("GET", `/templates?coach_user_id=${encodeURIComponent(coachUserId)}`)).templates ?? [];
// A programme saved under its old name ("... (based on ...)") is still that
// programme, not a missing one.
const FORMER_TITLES = { easy_strength_40_day: "Easy strength, 40 days" };
const existing = new Map(libraryTemplates.map((t) => [t.template_name, t]));
const formerly = new Map();
for (const programme of PROGRAMMES) {
  const old = libraryTemplates.filter((t) => t.template_name.startsWith(`${FORMER_TITLES[programme.key] ?? programme.template_name} (based on `) && t.template_name.endsWith(")"));
  formerly.set(programme.key, old);
  if (old.length && !existing.has(programme.template_name)) existing.set(programme.template_name, old.find((t) => t.template_status === "active") ?? old[0]);
}

if (rename) {
  const left = [];
  let renamed = 0;
  for (const programme of PROGRAMMES) {
    for (const template of formerly.get(programme.key)) {
      if (template.template_status === "active") {
        const { listing } = await call("GET", `/templates/${template.template_id}/catalogue-listing`);
        if (listing && listing.title !== programme.listing.title) {
          await call("PUT", `/templates/${template.template_id}/catalogue-listing`, {
            title: programme.listing.title, summary: programme.listing.summary, levels: listing.levels, activity_ids: listing.activity_ids,
            days_per_week: listing.days_per_week, listed: listing.listed, next_listing_id: listing.next_listing_id, sources: listing.sources
          });
          renamed += 1;
          console.log(`published ${listing.title} -> ${programme.listing.title}`);
        }
        left.push(`${template.template_name} (active: the published title is changed, the name in your own library isn't)`);
      }
      else if (template.template_status === "draft" && untouchedSinceSeeded(template)) {
        await call("POST", "/templates", {
          ...templateBody(programme, coachUserId),
          template_id: template.template_id,
          template_family_id: template.template_family_id,
          template_version: template.template_version
        });
        renamed += 1;
        console.log(`draft     ${template.template_name} -> ${programme.template_name}`);
      }
      else left.push(`${template.template_name} (${template.template_status === "draft" ? "a draft you've edited: rename it in the builder" : template.template_status})`);
    }
  }
  console.log(`${renamed} programme(s) renamed.`);
  if (left.length) console.log(`\nStill carrying the old name:\n  ${left.join("\n  ")}`);
  process.exit(0);
}

if (addSources) {
  let updated = 0;
  for (const programme of PROGRAMMES) {
    const template = existing.get(programme.template_name);
    if (!template || template.template_status !== "active") continue;
    const { listing } = await call("GET", `/templates/${template.template_id}/catalogue-listing`);
    if (!listing) continue;
    await call("PUT", `/templates/${template.template_id}/catalogue-listing`, {
      title: listing.title, summary: listing.summary, levels: listing.levels, activity_ids: listing.activity_ids,
      days_per_week: listing.days_per_week, listed: listing.listed, next_listing_id: listing.next_listing_id,
      sources: programme.listing.sources
    });
    updated += 1;
    console.log(`sources ${programme.template_name} (${programme.listing.sources.length})`);
  }
  console.log(`${updated} listed programme(s) now show what they're based on.`);
  process.exit(0);
}
const edited = [];
for (const programme of PROGRAMMES) {
  const current = existing.get(programme.template_name);
  if (current) {
    const body = templateBody(programme, coachUserId);
    if (!refreshDrafts) {
      console.log(`skip  ${programme.template_name} (already in this library)`);
    }
    else if (current.template_status !== "draft") {
      console.log(`skip  ${programme.template_name} (${current.template_status} - only drafts are refreshed)`);
    }
    else if (!untouchedSinceSeeded(current)) {
      edited.push(programme.template_name);
      console.log(`keep  ${programme.template_name} (you've edited it - left as is)`);
    }
    else {
      await call("POST", "/templates", {
        ...body,
        template_id: current.template_id,
        template_family_id: current.template_family_id,
        template_version: current.template_version
      });
      console.log(`fresh ${programme.template_name} (brought up to date)`);
    }
    continue;
  }
  const saved = await call("POST", "/templates", templateBody(programme, coachUserId));
  let templateId = saved.template.template_id;
  const sessions = programme.blocks.reduce((n, b) => n + b.weeks.reduce((m, w) => m + w.length, 0), 0);
  if (publish) {
    await call("POST", `/templates/${templateId}/complete`, { coach_user_id: coachUserId });
    const active = await call("POST", `/templates/${templateId}/activate`, { coach_user_id: coachUserId });
    templateId = active.template?.template_id ?? templateId;
    const { next: _next, ...listing } = programme.listing;
    await call("PUT", `/templates/${templateId}/catalogue-listing`, listing);
    console.log(`listed ${programme.template_name} (${sessions} sessions)`);
  }
  else {
    console.log(`draft ${programme.template_name} (${sessions} sessions) - review it in the builder, then activate and publish`);
  }
}

if (edited.length) {
  console.log(`
${edited.length} draft(s) you've edited were left as is. To get the latest content for one, delete or rename it and run this again.`);
}

// What each programme offers when an athlete finishes it (listing.next).
const titleOf = Object.fromEntries(PROGRAMMES.map((p) => [p.key, p.listing.title]));
if (publish) {
  const templates = ((await call("GET", `/templates?coach_user_id=${encodeURIComponent(coachUserId)}`)).templates ?? []).filter((t) => t.template_status === "active");
  const listingByKey = {};
  for (const programme of PROGRAMMES) {
    const template = templates.find((t) => t.template_name === programme.template_name);
    if (!template) continue;
    const result = await call("GET", `/templates/${template.template_id}/catalogue-listing`);
    if (result.listing) listingByKey[programme.key] = { template_id: template.template_id, listing: result.listing };
  }
  for (const programme of PROGRAMMES) {
    const from = listingByKey[programme.key];
    const to = listingByKey[programme.listing.next];
    if (!from || !to || from.listing.next_listing_id === to.listing.listing_id) continue;
    const { listing } = from;
    await call("PUT", `/templates/${from.template_id}/catalogue-listing`, {
      title: listing.title, summary: listing.summary, levels: listing.levels, activity_ids: listing.activity_ids,
      days_per_week: listing.days_per_week, listed: listing.listed, sources: listing.sources, next_listing_id: to.listing.listing_id
    });
    console.log(`next   ${programme.template_name} -> ${titleOf[programme.listing.next]}`);
  }
}
else {
  console.log("\nWhen you publish, set \"When athletes finish it, offer next\" on each:");
  for (const programme of PROGRAMMES) if (programme.listing.next) console.log(`  ${programme.listing.title} -> ${titleOf[programme.listing.next]}`);
}
