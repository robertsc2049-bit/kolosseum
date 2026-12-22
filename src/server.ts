
// DEV NOTE: Application source surface. Keep product/UI behaviour separated from deterministic
// engine truth. UI, notes, and workflow convenience must not change canonical engine inputs or
// outputs unless routed through an explicit validated contract.

// src/server.ts
import express from "express";
import path from "node:path";

import { sessionsRouter } from "./api/sessions.routes.js";
import { sessionsAccessGate } from "./api/sessions_access_gate.js";
import { accessGateRateLimit, blocksAccessGate, coachIdentityGate, templateIdentityGate } from "./api/coach_and_blocks_access_gate.js";
import { beta17CoachNoteWriteRouter } from "./api/beta17_coach_note_write.routes.js";
import { blocksRouter } from "./api/blocks.routes.js";
import { templatesRouter } from "./api/templates.routes.js";
import { coachWorkspaceRouter } from "./api/coach_workspace.routes.js";
import { productAssignmentRouter } from "./api/product_assignment.routes.js";
import { productReviewRouter } from "./api/product_review.routes.js";
import { productAccountRouter } from "./api/product_account.routes.js";
import { productNotificationRouter } from "./api/product_notification.routes.js";
import { productSupportRouter } from "./api/product_support.routes.js";
import { productAdminRouter } from "./api/product_admin.routes.js";
import { orgOwnerRouter } from "./api/org_owner.routes.js";
import { orgOwnerNotificationRouter } from "./api/org_owner_notification.routes.js";
import { orgOwnerSupportRouter } from "./api/org_owner_support.routes.js";
import { coachOrgMembershipRouter } from "./api/coach_org_membership.routes.js";
import { messagingRouter } from "./api/messaging.routes.js";
import { progressPhotosRouter } from "./api/progress_photos.routes.js";
import { videoFeedbackRouter } from "./api/video_feedback.routes.js";
import { videoFeedbackCoachRouter } from "./api/video_feedback_coach.routes.js";
import { exerciseReferenceMediaRouter } from "./api/exercise_reference_media.routes.js";
import { exerciseContentRouter } from "./api/exercise_content.routes.js";
import { bodyMetricsRouter } from "./api/body_metrics.routes.js";
import { habitTrackingRouter } from "./api/habit_tracking.routes.js";
import { athleteGoalsRouter } from "./api/athlete_goals.routes.js";
import { weeklyCheckinsRouter } from "./api/weekly_checkins.routes.js";
import { coachBrandingRouter } from "./api/coach_branding.routes.js";
import { coachSharePageRouter } from "./api/coach_share_page.routes.js";
import { coachCheckinRouter } from "./api/coach_checkin.routes.js";
import { programmeTemplateSharingRouter } from "./api/programme_template_sharing.routes.js";
import { deviceSyncRouter } from "./api/device_sync.routes.js";
import { progressInsightsRouter } from "./api/progress_insights.routes.js";
import { painFlagsRouter } from "./api/pain_flags.routes.js";
import { standDownRouter } from "./api/medical_stand_down.routes.js";
import { attendanceEventRouter } from "./api/attendance_event.routes.js";
import { athleteOnboardingRouter } from "./api/athlete_onboarding.routes.js";
import { openingRouter } from "./api/opening.routes.js";
import { productAssets, productFilesRateLimit, productPage } from "./api/product_assets.js";
import { coachOnboardingRouter } from "./api/coach_onboarding.routes.js";
import { productCommercialRouter } from "./api/product_commercial.routes.js";
import { productCommercialWebhookRouter } from "./api/product_commercial_webhook.routes.js";
import { v1StatusPageRouter } from "./api/v1_status_page.routes.js";
import { apiErrorMiddleware } from "./api/error_middleware.js";
import { recordServerErrors } from "./api/server_error_alerts.js";
import { initialiseErrorReporting } from "./v1ErrorReportingInitialisation.mjs";

import { VERSION } from "./version.js";
import { trustProxySetting } from "./trust_proxy.js";
import { securityHeaders } from "./security_headers.js";

export const app = express();

// First, so every 5xx response - from any router or the final error
// handler - is recorded for the admin (server_error_alerts.ts).
app.use(recordServerErrors);

// See src/trust_proxy.ts.
app.set("trust proxy", trustProxySetting(process.env.KOLOSSEUM_TRUST_PROXY));

// Don't announce the framework; send browser security headers everywhere
// (src/security_headers.ts).
app.disable("x-powered-by");
app.use(securityHeaders);

// S-V1-O-02: local, factual error-reporting initialisation only (no provider
// SDK, no network transport - see src/v1ErrorReportingInitialisation.mjs).
// Confirms the contract accepts this server's real environment/release at
// startup; per-error envelopes are built in api/error_middleware.ts.
const errorReportingEnvironment =
  process.env.NODE_ENV === "production"
    ? "production"
    : process.env.NODE_ENV === "test"
      ? "test"
      : "development";

const errorReportingInit = initialiseErrorReporting({
  request_id: globalThis.crypto.randomUUID(),
  requested_at: new Date().toISOString(),
  environment: errorReportingEnvironment,
  release: VERSION,
  transport: "local_stub"
});

if (!errorReportingInit.ok) {
  // eslint-disable-next-line no-console
  console.error("WARN: error reporting initialisation rejected input", errorReportingInit.code);
} else {
  // eslint-disable-next-line no-console
  console.log(`OK: error reporting initialised (${errorReportingInit.error_reporting_config_id})`);
}

/**
 * @law: Health Contract
 * @severity: high
 *
 * Must be unauthenticated and must not touch DB.
 * Used by CI + deploy health probes.
 */
app.get("/health", (_req, res) => {
  return res.status(200).json({ status: "ok", version: VERSION });
});

// S-V1-O-01: public, factual, service-state-only status page. See
// src/v1StatusPage.mjs for the boundary this surface must never cross.
app.use(v1StatusPageRouter);

// Stripe webhook signature verification needs the exact raw bytes Stripe
// signed - mounted with a raw body parser, ahead of the global JSON parser
// below, so this one path never gets its body pre-parsed as JSON.
app.use("/webhooks/stripe", express.raw({ type: "application/json" }), productCommercialWebhookRouter);

app.use(express.json({ limit: "1mb" }));

/**
 * Minimal built-in UI (static, no framework)
 * - /ui/session.html?session_id=...
 * - /ui/session/:session_id (redirect convenience)
 * - /ui/decision-summary.html?run_id=...
 * - /ui/decision-summary/:run_id (redirect convenience)
 */
const publicDir = path.resolve(process.cwd(), "public");
const productAppDir = path.join(publicDir, "app");
const adminAppDir = path.join(publicDir, "admin");
const orgAppDir = path.join(publicDir, "org");

/**
 * Product application surface.
 *
 * /app is the production-shaped browser workspace. It uses the public
 * application API and must not expose diagnostic state or engine internals.
 */
app.get("/", (_req, res) => {
  return res.redirect(302, "/app/");
});
// Fonts never change under their name: kept for a year.
app.use("/app/fonts", express.static(path.join(productAppDir, "fonts"), { immutable: true, maxAge: "365d" }));
// Body tracking for form videos: large, and only fetched when a coach turns it on.
app.use("/app/pose", express.static(path.join(productAppDir, "pose"), { maxAge: "30d" }));
// Scripts and styles never change under their name either: the page asks for
// them at /app/v/<version of the files>/..., so nothing is rechecked until an
// update, and then everything is new together.
app.get(["/app/", "/app/index.html"], productFilesRateLimit, productPage(productAppDir));
app.use("/app/v/:version", productFilesRateLimit, productAssets(productAppDir));
app.use("/app", express.static(productAppDir));
/**
 * Founder/admin operations workspace.
 *
 * A wholly separate, minimal, unstyled static page - never part of the
 * athlete/coach SPA shell, never reachable through PRODUCT_ROUTE_MAP. Its
 * own API lives under the same /admin prefix, guarded by its own session
 * cookie (see product_admin_auth.ts) that an athlete/coach session can
 * never satisfy.
 */
app.use("/admin", express.static(adminAppDir));
/**
 * Org-owner workspace surface (part O.1).
 *
 * A wholly separate, minimal static page, mirroring the /admin surface
 * above - never part of the athlete/coach SPA shell, never reachable
 * through PRODUCT_ROUTE_MAP. Its own API lives under the same /org prefix
 * (orgOwnerRouter, below), guarded by its own session cookie that an
 * athlete/coach session can never satisfy. Static files are served here
 * before the API router so a real file always wins, and the router picks
 * up every other /org/* path.
 */
app.use("/org", express.static(orgAppDir));
/**
 * Local diagnostic UI gate.
 *
 * The /ui files are retained for explicit local inspection only.
 * They are disabled unless KOLOSSEUM_ENABLE_DIAGNOSTIC_UI=true.
 */
const diagnosticUiEnabled = process.env.KOLOSSEUM_ENABLE_DIAGNOSTIC_UI === "true";

app.use("/ui", (req, res, next) => {
  if (diagnosticUiEnabled) return next();
  return res.status(404).json({ error: "diagnostic_ui_disabled" });
});
app.use("/ui", express.static(publicDir));

app.get("/ui/session/:session_id", (req, res) => {
  const sid = String(req.params.session_id ?? "").trim();
  if (!sid) return res.redirect("/ui/session.html");
  return res.redirect(`/ui/session.html?session_id=${encodeURIComponent(sid)}`);
});

app.get("/ui/decision-summary/:run_id", (req, res) => {
  const runId = String(req.params.run_id ?? "").trim();
  if (!runId) return res.redirect("/ui/decision-summary.html");
  return res.redirect(`/ui/decision-summary.html?run_id=${encodeURIComponent(runId)}`);
});

app.use("/account/opening", openingRouter);
app.use("/account/commercial", productCommercialRouter);
app.use("/account/coach-onboarding", coachOnboardingRouter);
app.use("/account/onboarding", athleteOnboardingRouter);
app.use("/account", productAccountRouter);
app.use("/account", productNotificationRouter);
app.use("/account", productSupportRouter);
app.use("/admin", productAdminRouter);
app.use("/org", orgOwnerRouter);
app.use("/org", orgOwnerNotificationRouter);
app.use("/org", orgOwnerSupportRouter);
app.use("/messages", messagingRouter);
app.use("/progress-photos", progressPhotosRouter);
app.use("/video-feedback", videoFeedbackRouter);
app.use("/exercises", exerciseReferenceMediaRouter);
app.use("/exercises", exerciseContentRouter);
app.use("/body-metrics", bodyMetricsRouter);
app.use("/habits", habitTrackingRouter);
app.use("/athlete-goals", athleteGoalsRouter);
app.use("/weekly-checkins", weeklyCheckinsRouter);
app.use("/coach-branding", coachBrandingRouter);
// A coach's public share page and QR code, /c/<slug> (public, GET-only).
app.use(coachSharePageRouter);
// Check-in calls between a coach and their athletes.
app.use("/check-ins", coachCheckinRouter);
app.use("/programme-marketplace", programmeTemplateSharingRouter);
app.use("/device-sync", deviceSyncRouter);
app.use("/progress-insights", progressInsightsRouter);
app.use("/pain-flags", painFlagsRouter);
app.use("/stand-down", standDownRouter);
app.use("/attendance-events", attendanceEventRouter);
// The coach a programme-library request names must be the signed-in coach.
app.use("/templates", accessGateRateLimit, templateIdentityGate);
app.use("/templates", templatesRouter);
// The coach named in a review or assignment request must be the signed-in coach.
app.use("/coach-workspace", accessGateRateLimit, coachIdentityGate);
app.use("/coach-workspace", coachWorkspaceRouter);
app.use("/coach-workspace", coachOrgMembershipRouter);
app.use("/coach-workspace", productAssignmentRouter);
app.use("/coach-workspace", productReviewRouter);
app.use("/coach-workspace", videoFeedbackCoachRouter);
// Signed-in owner (or their coach) only - see sessions_access_gate.ts.
app.use("/sessions", sessionsAccessGate);
app.use("/sessions", sessionsRouter);
app.use("/sessions", beta17CoachNoteWriteRouter);
// Compiling for an athlete, or reading their block, needs that athlete signed in.
app.use("/blocks", accessGateRateLimit, blocksAccessGate);
app.use("/blocks", blocksRouter);

app.use(apiErrorMiddleware);
