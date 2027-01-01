<!-- DEV NOTE: Human-maintained repo surface. Keep this file aligned with canonical contracts, deterministic checks, and developer handover standards. Do not introduce hidden defaults, broad discovery, or unreviewed boundary changes. -->

# LOCKFILE CHANGE NOTE

Release: v0.1.24
Commit amended from local release commit: 52342942df6f8572ff7e105e16145a90ede45761

package-lock.json changed because package.json version was bumped from 0.1.23 to 0.1.24 for the immutable release tag.

No dependency additions, removals, or version changes were intended in this release note.
## BETA-28 auth RLS security pass

Commit subject: BETA-28 auth RLS security pass

package-lock.json changed through the non-breaking production dependency remediation command:

`npm audit fix --package-lock-only --omit=dev --audit-level=high`

No direct dependency declaration was intentionally added to or removed from package.json.

Verified production dependency audit:

- high: 0;
- critical: 0.

Verified tracked-file secret scan:

- findings: 0.

This note is committed in the same BETA-28 range as package-lock.json. The remediation does not alter Kolosseum engine law, deterministic output, registry content, sealed artefact bytes, access-policy decisions, or intended user-facing behaviour.

## FULL-UI-02 production dependency audit refresh

Commit subject: fix(ci): bind full UI guard governance

Production dependency audit totals before remediation:

- high: 1;
- critical: 0;
- affected audit entries: fast-uri.

package-lock.json was refreshed through:

`npm audit fix --package-lock-only --omit=dev --audit-level=high`

No direct dependency declaration was added to or removed from package.json by the audit repair.

Verified totals after remediation:

- high: 0;
- critical: 0.

This refresh does not alter Kolosseum engine law, deterministic output, registry content, sealed artefact bytes, access-policy decisions, runtime scope, or intended user-facing behaviour.

## FULL-UI-25 production dependency audit refresh

Commit subject: fix(deps): resolve fast-uri and js-yaml high-severity advisories

Production dependency audit totals before remediation:

- high: 1;
- critical: 0;
- affected audit entries: fast-uri.

package-lock.json was refreshed through:

`npm audit fix --package-lock-only --omit=dev --audit-level=high`

No direct dependency declaration was added to or removed from package.json by the audit repair.

Verified totals after remediation:

- high: 0;
- critical: 0.

This refresh does not alter Kolosseum engine law, deterministic output, registry content, sealed artefact bytes, access-policy decisions, runtime scope, or intended user-facing behaviour.

## Dependency audit refresh: fast-uri and qs

Commit subject: Fix fast-uri and qs transitive dependency vulnerabilities

Production dependency audit totals before remediation:

- high: 1;
- moderate: 1;
- critical: 0;
- affected audit entries: fast-uri (high), qs (moderate).

package-lock.json was refreshed through:

`npm audit fix`

No direct dependency declaration was added to or removed from package.json by the audit repair; both are transitive dependencies.

Verified totals after remediation:

- high: 0;
- moderate: 0;
- critical: 0.

This refresh does not alter Kolosseum engine law, deterministic output, registry content, sealed artefact bytes, access-policy decisions, runtime scope, or intended user-facing behaviour.

## Part E live messaging: add ws dependency

Commit subject: feat(messaging): add live delivery via WebSocket push (part E)

package-lock.json changed because a new direct dependency was added:

- `ws` (`^8.21.2`) added to `dependencies`.
- `@types/ws` (`^8.18.1`) added to `devDependencies`.

`ws` is the minimal, standard native WebSocket server implementation for
Node, used to push coach<->athlete and org-owner<->coach messages live to
connected clients on top of the existing async send/refresh flow. This
matches the repo's existing posture of small, purpose-specific dependencies
(`express`, `pg`, `ajv`, `dotenv`). No other dependency versions were
intentionally changed; any other lockfile movement is transitive
resolution from this addition.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or any
existing user-facing behaviour - it is purely additive.

## Part D.3 messaging attachments: add multer and ffmpeg dependencies

Commit subject: feat(messaging): add photo/video attachments (part D.3)

package-lock.json changed because new direct dependencies were added:

- `multer` (`^2.2.0`) added to `dependencies`.
- `@ffmpeg-installer/ffmpeg` (`^1.1.0`) added to `dependencies`.
- `@types/multer` (`^2.2.0`) added to `devDependencies`.

`multer` is the standard, minimal Express wrapper for multipart/form-data
uploads, used to accept photo/video attachments on the existing message
send routes. `@ffmpeg-installer/ffmpeg` resolves a per-platform prebuilt
ffmpeg binary via `optionalDependencies`, used only to extract a single
poster frame from a video attachment for the message list - no video
transcoding or other processing is performed. Both are new, purpose-
specific dependencies for this one feature, matching the repo's existing
posture of small, single-purpose additions (`ws` for live messaging,
`express`/`pg`/`ajv`/`dotenv` otherwise). No other dependency versions were
intentionally changed; any other lockfile movement is transitive
resolution from this addition.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or any
existing user-facing behaviour - it is purely additive.

## Stripe checkout live: add stripe dependency

Commit subject: feat(commercial): real Stripe Checkout + Billing Portal for coach subscriptions

package-lock.json changed because a new direct dependency was added:

- `stripe` (`^22.5.0`) added to `dependencies`.

`stripe` is the official Node SDK, used to wire real Stripe Checkout
Sessions, Billing Portal Sessions, and webhook signature verification
into the existing (previously fully mocked) coach commercial/billing
surface at `src/api/product_commercial_service.ts`. This is a single,
purpose-specific dependency for the one live-payment-provider
integration point in the product, matching the repo's existing posture
of small, purpose-specific additions (`ws` for live messaging, `multer`
for attachments, `express`/`pg`/`ajv`/`dotenv` otherwise). No other
dependency versions were intentionally changed; any other lockfile
movement is transitive resolution from this addition.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or any
existing user-facing behaviour outside the coach billing surface it
directly wires - it is purely additive.

## React migration foundation: add React, Vite and component-test dependencies

Commit subject: feat(app): React migration foundation + Account identity pilot

package-lock.json changed because new dependencies were added:

- `react` (`^18.3.1`), `react-dom` (`^18.3.1`) added to `dependencies`.
- `vite` (`^6.0.7`), `@vitejs/plugin-react` (`^4.3.4`), `@types/react`
  (`^18.3.18`), `@types/react-dom` (`^18.3.5`) added to `devDependencies`
  - the build toolchain for the new `public/app-src/` React source, which
    compiles to static output served from the existing
    `public/app/react-dist/` directory via the already-in-place
    `express.static("public/app")` mount. No server code changes.
- `jsdom` (`^25.0.1`), `@testing-library/react` (`^16.1.0`), `tsx`
  (`^4.19.2`) added to `devDependencies` - the component-test toolchain
  for the migrated screens, run through the repo's existing `node --test`
  runner (via a `tsx/esm` loader for TSX transformation, not a new test
  framework) in place of the legacy pattern of regex-matching frontend
  source text.

This is the first slice of an explicit, incremental frontend migration
from the existing ~21,000-line hand-written vanilla-JS app to React,
scoped to foundational tooling plus one pilot screen (the Account
identity/profile/security sub-panel). No other dependency versions were
intentionally changed; any other lockfile movement is transitive
resolution from these additions.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or any
backend behaviour - the backend REST API surface is unchanged; React is
purely a new consumer of the same existing routes.

## Coach accessibility preferences: add express-rate-limit dependency

Commit subject: feat(onboarding): add accessibility preferences to coach onboarding

package-lock.json changed because a new direct dependency was added:

- `express-rate-limit` (`^8.7.0`) added to `dependencies`.

`express-rate-limit` is the standard Express rate-limiting middleware,
applied only to the new `PATCH /account/coach-onboarding/accessibility`
route added in this change, to satisfy CodeQL's `js/missing-rate-limiting`
query on a newly-added authorising route. No other route in the codebase
was modified. No other dependency versions were intentionally changed;
any other lockfile movement is transitive resolution from this addition.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or any
existing user-facing behaviour - it is purely additive.

## Coach accessibility preferences: multer dependency audit refresh

Commit subject: fix(deps): resolve multer high-severity advisory

Production dependency audit totals before remediation:

- high: 1;
- critical: 0;
- affected audit entries: multer.

package-lock.json was refreshed through:

`npm audit fix --package-lock-only --omit=dev --audit-level=high`

- `multer` resolved version moved from `2.2.0` to `2.3.0`, within the
  existing declared `^2.2.0` range in `package.json` - no direct
  dependency declaration was added to, removed from, or changed in
  `package.json` by this remediation.

This advisory newly applied to the already-committed `2.2.0` pin between
main's last green CI run and this PR's CI run - it predates and is
unrelated to this PR's own change, but is fixed here because it blocks
the same required CI dependency-audit gate this PR must pass through.

Verified totals after remediation:

- high: 0;
- critical: 0.

This refresh does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, runtime
scope, or intended user-facing behaviour.

## v1.0.0 controlled-launch release tag: version bump

Commit subject: chore(release): bump version to 1.0.0 for the v1.0.0 controlled-launch tag

package-lock.json changed because package.json's `version` field was
bumped from `0.1.24` to `1.0.0`, to satisfy `scripts/version-gate.ps1`
(run as part of `npm run release:tag`) ahead of cutting a fresh
`v1.0.0` release tag for the planned 2026-10-01 founder-group
controlled beta - the prior go-live decision was pinned to a tag 812+
commits stale.

`npm install --package-lock-only` was used to regenerate the lockfile's
own `version` fields to match; no dependency additions, removals, or
version changes were intended by this bump.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or
any existing user-facing behaviour.

## Production dependency audit refresh (2026-10-06)

Commit subject: chore(deps): production dependency audit refresh - proxy-addr critical advisory

Production dependency audit totals before remediation:

- critical: 1 (proxy-addr, GHSA-jqcg-44mw-7w3h: IP spoofing via an IPv4-mapped IPv6 trust subnet);
- moderate: 3 (fast-uri, ip-address, multer).

package-lock.json changed through the non-breaking production dependency remediation command:

`npm audit fix --package-lock-only --omit=dev --audit-level=high`

Resolved versions: proxy-addr 2.0.8, fast-uri 3.1.8, ip-address 10.7.3, multer 2.4.0 (which no longer depends on concat-stream, so concat-stream, buffer-from, readable-stream, safe-buffer, string_decoder, typedarray and util-deprecate leave the tree).

No direct dependency declaration was intentionally added to or removed from package.json.

Verified production dependency audit:

- high: 0;
- critical: 0.

## Dependency audit refresh (2026-10-26)

Commit subject: fix(deps): patch body-parser and multer denial-of-service advisories (npm audit fix)

Dependency audit totals before remediation:

- high: 2 in production (body-parser, GHSA-27r3-jxmh-p828: denial of service via trailing bytes after a compressed request body; multer, GHSA-q7qp-rjg7-q26m: denial of service via a pending asynchronous fileFilter after request teardown) and 3 more in development tooling (vite and its dependencies);
- moderate: 2 (fast-uri, ip-address).

package-lock.json changed through the non-breaking remediation command:

`npm audit fix`

Resolved versions: body-parser 2.4.0 (content-type 2.1.0), multer 2.5.0, fast-uri 3.1.9, ip-address 10.7.5, iconv-lite 0.7.3, qs 6.16.1, js-yaml 4.3.2, source-map-js 1.2.2, vite 6.4.5. Every version is within its existing declared range.

No direct dependency declaration was added to, removed from or changed in package.json.

Verified dependency audit (production and full tree):

- high: 0;
- critical: 0.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or
any existing user-facing behaviour.

## QR codes for coach share links (2026-10-30)

Commit subject: feat(coaches): a share link and QR code that bring new athletes to a coach

package-lock.json changed by adding one direct production dependency:

`npm install --save-exact qrcode-generator@2.0.4`

qrcode-generator (MIT, no dependencies of its own) builds the QR code for a
coach's public share page (src/api/coach_share_link_service.ts), served as
PNG and SVG. Pinned to the exact version. No other package moved.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or
any existing user-facing behaviour beyond the new share link.

## ws security update (2026-12-03)

Commit subject: chore(deps): ws 8.23.1 for GHSA-37g9-w4hg-h9qr (pong memory DoS), dependency audit was failing

package-lock.json changed by `npm audit fix`: ws 8.21.2 -> 8.23.1 (a
transitive dependency, also used by jsdom). GHSA-37g9-w4hg-h9qr (high,
memory exhaustion via unbounded automatic pong responses) covers ws
8.0.0 - 8.22.2 and failed the BETA-28 production dependency audit. No other
package moved.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or
any user-facing behaviour.

## Form video viewer: body tracking library

Commit subject: feat: form video viewer with slow motion, lines, joint angles and marked moments

package-lock.json changed because `@mediapipe/tasks-vision` 1.5.0 (Apache-2.0)
was added to package.json as a dev dependency. Vite bundles it into the coach's
screens; the server does not load it. No other package moved.

This change does not alter Kolosseum engine law, deterministic output,
registry content, or sealed artefact bytes.

## ws security update (2027-01-01)

Commit subject: fix(deps): ws 8.23.4 for four high denial-of-service advisories

package-lock.json changed by `npm update ws`: ws 8.23.1 -> 8.23.4, within the
declared range. ws is a direct production dependency (live messaging,
src/api/realtime_hub.ts) and is also used by jsdom in tests. The advisories
(high, denial of service) are GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr,
GHSA-8862-65x6-997w and GHSA-25qv-j4h4-x525; they failed the BETA-28
production dependency audit. No other package moved.

This change does not alter Kolosseum engine law, deterministic output,
registry content, sealed artefact bytes, access-policy decisions, or
any user-facing behaviour.
