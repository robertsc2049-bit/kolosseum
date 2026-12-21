// DEV NOTE: FULL-UI-24 lawful, non-opaque-ID coach-athlete invitation.
// A coach invites an athlete by the athlete's own email address, never by
// typing the athlete's internal user_id. The athlete accepts through their
// own authenticated session using only a relationship_id their own pending-
// invitations list already supplied - never typed, never opaque. This
// reuses the existing beta17_coach_relationship record type and its append-
// only state-transition write path; it adds no new table.

import crypto from "node:crypto";

import { pool } from "../db/pool.js";
import { recipientsWhoBlocked } from "./message_safety_service.js";
import { coachGymsForAthletes } from "./coach_gym_service.js";
import { publicCoachPackages } from "./service_package_service.js";
import { athleteMembershipWith } from "./package_membership_service.js";
import {
  createBeta17RelationshipRecord
} from "./beta17_coach_managed_service.js";
import {
  loadLatestBetaProductRecord,
  persistBetaProductRecord
} from "./beta_product_record_store.js";

type JsonRecord = Record<string, unknown>;

export class RelationshipInvitationError extends Error {
  readonly reason: string;
  readonly status: number;

  constructor(reason: string, status = 400) {
    super(`relationship_invitation_${reason}`);
    this.name = "RelationshipInvitationError";
    this.reason = reason;
    this.status = status;
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

// DEV NOTE: local stable-stringify + sha256 hash, matching the same
// per-file convention every other record-writing service module in src/api
// already follows (e.g. athlete_activity_change_service.ts) rather than a
// shared utility - used only by recordAthleteEndedRelationship below.
function stable(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (typeof value === "object") {
    const item = value as JsonRecord;
    return `{${Object.keys(item).sort().map((key) => `${JSON.stringify(key)}:${stable(item[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function hash(value: unknown): string {
  return crypto.createHash("sha256").update(stable(value), "utf8").digest("hex");
}

function canonicalEmail(value: unknown): string {
  const email = cleanString(value).toLowerCase();

  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    throw new RelationshipInvitationError("athlete_email_invalid");
  }

  return email;
}

async function findActiveAthleteByEmail(
  email: string
): Promise<Readonly<{ user_id: string; display_name: string }>> {
  const result = await pool.query(
    `
    SELECT user_id, display_name
    FROM product_accounts
    WHERE
      email_canonical = $1
      AND (actor_type = 'athlete' OR additional_role = 'athlete')
      AND account_state = 'active'
    `,
    [email]
  );

  const row = result.rows[0];

  if (!row) {
    throw new RelationshipInvitationError("athlete_not_found", 404);
  }

  return Object.freeze({
    user_id: String(row.user_id),
    display_name: String(row.display_name)
  });
}

async function requireActiveCoachProfile(
  coachUserId: string
): Promise<Readonly<JsonRecord>> {
  const profile = await loadLatestBetaProductRecord(
    "beta17_coach_profile",
    coachUserId,
    coachUserId
  );

  if (
    !profile ||
    profile.account_role !== "coach" ||
    profile.account_state !== "active"
  ) {
    throw new RelationshipInvitationError("coach_not_active", 403);
  }

  return profile;
}

async function latestRelationshipRecord(
  coachUserId: string,
  athleteUserId: string
): Promise<Readonly<JsonRecord> | null> {
  const result = await pool.query(
    `
    SELECT record_payload
    FROM beta_product_records
    WHERE
      record_type = 'beta17_coach_relationship'
      AND actor_user_id = $1
      AND subject_user_id = $2
    ORDER BY
      effective_at DESC,
      created_at DESC,
      record_sha256 DESC
    LIMIT 1
    `,
    [coachUserId, athleteUserId]
  );

  const row = result.rows[0];
  return row && isRecord(row.record_payload) ? row.record_payload : null;
}

async function relationshipRecordById(
  relationshipId: string
): Promise<Readonly<JsonRecord> | null> {
  const result = await pool.query(
    `
    SELECT record_payload
    FROM beta_product_records
    WHERE
      record_type = 'beta17_coach_relationship'
      AND record_id = $1
    ORDER BY
      effective_at DESC,
      created_at DESC,
      record_sha256 DESC
    LIMIT 1
    `,
    [relationshipId]
  );

  const row = result.rows[0];
  return row && isRecord(row.record_payload) ? row.record_payload : null;
}

function writeRelationshipTransition(
  input: Readonly<{
    relationship_id: string;
    coach_user_id: string;
    athlete_user_id: string;
    relationship_state: "invited" | "accepted" | "declined" | "revoked";
    created_at_iso8601: string;
    updated_at_iso8601: string;
    accepted_at_iso8601: string | null;
    revoked_at_iso8601?: string | null;
  }>
): Promise<Readonly<JsonRecord>> {
  const result = createBeta17RelationshipRecord({
    relationship_id: input.relationship_id,
    coach_user_id: input.coach_user_id,
    athlete_user_id: input.athlete_user_id,
    relationship_state: input.relationship_state,
    relationship_scope: "individual_coach_athlete",
    accepted_at_iso8601: input.accepted_at_iso8601,
    created_at_iso8601: input.created_at_iso8601,
    updated_at_iso8601: input.updated_at_iso8601,
    revoked_at_iso8601: input.revoked_at_iso8601 ?? null,
    expires_at_iso8601: null
  });

  if (
    result.status !== 201 ||
    result.body.ok !== true ||
    !isRecord(result.body.relationship)
  ) {
    throw new RelationshipInvitationError(
      cleanString(result.body.reason) || "invitation_rejected"
    );
  }

  return persistBetaProductRecord(result.body.relationship);
}

export const REINVITE_AFTER_DAYS = 30;

async function athleteEndedRecently(relationshipId: string): Promise<boolean> {
  if (!relationshipId) return false;
  const result = await pool.query(
    `SELECT 1 FROM beta_product_records
     WHERE record_type = 'beta17_relationship_athlete_ended'
       AND record_payload->>'relationship_id' = $1
       AND effective_at > now() - make_interval(days => $2::int)
     LIMIT 1`,
    [relationshipId, REINVITE_AFTER_DAYS]
  );
  return (result.rowCount ?? 0) > 0;
}

// Coach action: invite an athlete by their own email address. The coach
// never sees or types the athlete's internal user_id.
// athleteAsked: the athlete asked this coach to coach them (a coaching
// request), so the wait after they said no doesn't apply - that wait stops a
// coach chasing someone, not an athlete coming back after a mistaken no.
export async function createRelationshipInvitationByEmail(
  coachUserId: string,
  athleteEmailInput: unknown,
  options: Readonly<{ athleteAsked?: boolean }> = {}
): Promise<Readonly<JsonRecord>> {
  const coachUserIdClean = cleanString(coachUserId);
  if (!coachUserIdClean) {
    throw new RelationshipInvitationError("coach_user_id_required");
  }

  await requireActiveCoachProfile(coachUserIdClean);
  const email = canonicalEmail(athleteEmailInput);
  const athlete = await findActiveAthleteByEmail(email);
  // A coach who also trains coaches themselves by building their own
  // training - never as their own client.
  if (athlete.user_id === coachUserIdClean) {
    throw new RelationshipInvitationError("relationship_self_not_allowed", 409);
  }

  // An athlete who blocked this coach looks like no account at all: the coach
  // learns nothing, and the athlete gets no invitation.
  if ((await recipientsWhoBlocked(coachUserIdClean, [athlete.user_id])).has(athlete.user_id)) {
    throw new RelationshipInvitationError("athlete_not_found", 404);
  }

  const existing = await latestRelationshipRecord(coachUserIdClean, athlete.user_id);

  if (existing && existing.relationship_state === "accepted") {
    throw new RelationshipInvitationError("relationship_already_accepted", 409);
  }
  // Already invited: the same invitation stands, without a second
  // notification to the athlete.
  if (existing && existing.relationship_state === "invited") {
    return existing;
  }
  // The athlete said no, or ended it: no new invitation (and no new push) for
  // REINVITE_AFTER_DAYS. A coach who ended it themselves can invite again.
  if (!options.athleteAsked && existing && (existing.relationship_state === "declined" || (existing.relationship_state === "revoked" && await athleteEndedRecently(cleanString(existing.relationship_id))))) {
    const at = Date.parse(cleanString(existing.updated_at_iso8601));
    if (Number.isFinite(at) && Date.now() - at < REINVITE_AFTER_DAYS * 86_400_000) {
      throw new RelationshipInvitationError("athlete_said_no_recently", 409);
    }
  }

  const timestamp = new Date().toISOString();
  const relationshipId =
    (existing ? cleanString(existing.relationship_id) : "") ||
    `relationship_${crypto.randomUUID().replaceAll("-", "")}`;

  const invitation = await writeRelationshipTransition({
    relationship_id: relationshipId,
    coach_user_id: coachUserIdClean,
    athlete_user_id: athlete.user_id,
    relationship_state: "invited",
    created_at_iso8601: existing ? cleanString(existing.created_at_iso8601) || timestamp : timestamp,
    updated_at_iso8601: timestamp,
    accepted_at_iso8601: null
  });
  // The address the coach typed: all their roster shows of the athlete until
  // they accept (listCoachAthleteRelationships). Erased with the athlete.
  await pool.query(
    `INSERT INTO product_account_events (event_id, user_id, event_type, event_payload, occurred_at)
     VALUES ($1, $2, 'coach_invitation_emailed', $3::jsonb, now())`,
    [`account_event_${crypto.randomUUID().replaceAll("-", "")}`, coachUserIdClean, JSON.stringify({ athlete_user_id: athlete.user_id, athlete_email: email })]
  );
  return invitation;
}

async function latestRelationshipRecordsForAthlete(
  athleteUserId: string
): Promise<readonly Readonly<JsonRecord>[]> {
  const result = await pool.query(
    `
    SELECT DISTINCT ON (actor_user_id)
      actor_user_id,
      record_payload
    FROM beta_product_records
    WHERE
      record_type = 'beta17_coach_relationship'
      AND subject_user_id = $1
    ORDER BY
      actor_user_id,
      effective_at DESC,
      created_at DESC,
      record_sha256 DESC
    `,
    [athleteUserId]
  );

  return result.rows
    .map((row) => (isRecord(row.record_payload) ? row.record_payload : null))
    .filter((relationship): relationship is JsonRecord => relationship !== null);
}

function relationshipExpired(relationship: Readonly<JsonRecord>): boolean {
  if (relationship.relationship_state !== "invited") return false;
  const expiresAt = cleanString(relationship.expires_at_iso8601);
  return Boolean(expiresAt) && Number.isFinite(Date.parse(expiresAt)) && Date.parse(expiresAt) <= Date.now();
}

async function withCoachDisplay(
  relationship: Readonly<JsonRecord>
): Promise<Readonly<JsonRecord>> {
  const coachUserId = cleanString(relationship.coach_user_id);

  // A failure loading one coach's profile/brand records (a malformed
  // relationship row, or just a transient read failure) must never take
  // down the athlete's ENTIRE invitations/relationships list - this runs
  // inside an outer Promise.all across every relationship the athlete has,
  // so an unhandled rejection here would hide every other coach's entry
  // too. Falling back to null degrades this one coach to the same "record
  // doesn't exist yet" defaults used below.
  let coachProfile = null;
  let brandPreference = null;
  let coachGyms: JsonRecord[] = [];
  let coachPackages: JsonRecord[] = [];
  try {
    [coachProfile, brandPreference, coachGyms, coachPackages] = await Promise.all([
      loadLatestBetaProductRecord(
        "beta17_coach_profile",
        coachUserId,
        coachUserId
      ),
      loadLatestBetaProductRecord(
        "coach_brand_preference",
        coachUserId,
        coachUserId
      ),
      coachGymsForAthletes(coachUserId),
      publicCoachPackages(coachUserId)
    ]);
  }
  catch {
    // coachProfile/brandPreference stay null - handled identically to a
    // legitimately absent record by every read below.
  }

  return Object.freeze({
    relationship_id: cleanString(relationship.relationship_id),
    coach_user_id: coachUserId,
    coach_display_name: cleanString(coachProfile?.display_name) || coachUserId,
    coach_email: cleanString(coachProfile?.email) || null,
    coach_brand_color: cleanString(brandPreference?.brand_color) || null,
    coach_brand_tagline: cleanString(brandPreference?.brand_tagline) || null,
    coach_business_name: cleanString(brandPreference?.business_name) || null,
    coach_gyms: coachGyms,
    coach_packages: coachPackages,
    relationship_state: relationshipExpired(relationship) ? "expired" : relationship.relationship_state,
    created_at_iso8601: cleanString(relationship.created_at_iso8601),
    accepted_at_iso8601: cleanString(relationship.accepted_at_iso8601) || null,
    revoked_at_iso8601: cleanString(relationship.revoked_at_iso8601) || null,
    updated_at_iso8601: cleanString(relationship.updated_at_iso8601)
  });
}

// Athlete action: list this athlete's own pending invitations. The athlete
// identity comes only from the caller's resolved session - never a
// client-supplied id.
export async function listPendingRelationshipInvitationsForAthlete(
  athleteUserIdInput: string
): Promise<readonly Readonly<JsonRecord>[]> {
  const athleteUserId = cleanString(athleteUserIdInput);
  if (!athleteUserId) {
    throw new RelationshipInvitationError("athlete_user_id_required");
  }

  const all = await latestRelationshipRecordsForAthlete(athleteUserId);
  const pending = all.filter(
    (relationship) => relationship.relationship_state === "invited" && !relationshipExpired(relationship)
  );

  return Promise.all(pending.map(withCoachDisplay));
}

// Athlete action: list this athlete's own current and past coach
// relationships (accepted, declined, revoked or expired) - history is never
// deleted, only ever appended to, so a relationship that ended remains fully
// visible and queryable here.
export async function listRelationshipsForAthlete(
  athleteUserIdInput: string
): Promise<readonly Readonly<JsonRecord>[]> {
  const athleteUserId = cleanString(athleteUserIdInput);
  if (!athleteUserId) {
    throw new RelationshipInvitationError("athlete_user_id_required");
  }

  const all = await latestRelationshipRecordsForAthlete(athleteUserId);
  const relevant = all.filter((relationship) => relationship.relationship_state !== "invited");

  // A current coach's card also shows the package the athlete is on with
  // them (package_membership_service.ts).
  return Promise.all(relevant.map(async (relationship) => {
    const entry = await withCoachDisplay(relationship);
    if (entry.relationship_state !== "accepted") return entry;
    const myPackage = await athleteMembershipWith(cleanString(relationship.coach_user_id), athleteUserId).catch(() => null);
    return Object.freeze({ ...entry, my_package: myPackage });
  }));
}

// Athlete action: accept a pending invitation. The athlete supplies only the
// relationship_id their own pending-invitations list already gave them; the
// server independently verifies it names this athlete's own session and is
// genuinely still pending before writing an accepted transition.
export async function acceptRelationshipInvitation(
  athleteUserIdInput: string,
  relationshipIdInput: unknown
): Promise<Readonly<JsonRecord>> {
  const athleteUserId = cleanString(athleteUserIdInput);
  const relationshipId = cleanString(relationshipIdInput);

  if (!athleteUserId || !relationshipId) {
    throw new RelationshipInvitationError("relationship_identity_required");
  }

  const current = await relationshipRecordById(relationshipId);

  if (
    !current ||
    cleanString(current.athlete_user_id) !== athleteUserId ||
    current.relationship_state !== "invited"
  ) {
    throw new RelationshipInvitationError("invitation_not_pending", 404);
  }

  const timestamp = new Date().toISOString();

  return writeRelationshipTransition({
    relationship_id: relationshipId,
    coach_user_id: cleanString(current.coach_user_id),
    athlete_user_id: athleteUserId,
    relationship_state: "accepted",
    created_at_iso8601: cleanString(current.created_at_iso8601) || timestamp,
    updated_at_iso8601: timestamp,
    accepted_at_iso8601: timestamp
  });
}

// Athlete action: decline a pending invitation - the symmetric counterpart
// to acceptRelationshipInvitation. The coach is notified of the decline the
// same way they are notified of an acceptance (product_notification_service
// derives relationship_declined from this same record).
export async function declineRelationshipInvitation(
  athleteUserIdInput: string,
  relationshipIdInput: unknown
): Promise<Readonly<JsonRecord>> {
  const athleteUserId = cleanString(athleteUserIdInput);
  const relationshipId = cleanString(relationshipIdInput);

  if (!athleteUserId || !relationshipId) {
    throw new RelationshipInvitationError("relationship_identity_required");
  }

  const current = await relationshipRecordById(relationshipId);

  if (
    !current ||
    cleanString(current.athlete_user_id) !== athleteUserId ||
    current.relationship_state !== "invited"
  ) {
    throw new RelationshipInvitationError("invitation_not_pending", 404);
  }

  const timestamp = new Date().toISOString();

  return writeRelationshipTransition({
    relationship_id: relationshipId,
    coach_user_id: cleanString(current.coach_user_id),
    athlete_user_id: athleteUserId,
    relationship_state: "declined",
    created_at_iso8601: cleanString(current.created_at_iso8601) || timestamp,
    updated_at_iso8601: timestamp,
    accepted_at_iso8601: null,
    revoked_at_iso8601: timestamp
  });
}

// DEV NOTE: written alongside (never instead of) the existing
// beta17_coach_relationship "revoked" transition, purely so
// product_notification_service.ts can tell the coach it was the athlete
// who ended things - the shared beta17_coach_relationship record's
// actor_user_id is always the coach regardless of who acted, so this
// dedicated record type is the only place that distinction is recorded.
// See schema.sql's beta_product_records_full_ui_89_type_migration.
function recordAthleteEndedRelationship(input: Readonly<{
  relationship_id: string;
  coach_user_id: string;
  athlete_user_id: string;
  ended_at_iso8601: string;
}>): Promise<Readonly<JsonRecord>> {
  const core = {
    record_type: "beta17_relationship_athlete_ended" as const,
    relationship_id: input.relationship_id,
    coach_user_id: input.coach_user_id,
    athlete_user_id: input.athlete_user_id,
    ended_at_iso8601: input.ended_at_iso8601
  };

  return persistBetaProductRecord({ ...core, record_sha256: hash(core) });
}

// Athlete action: end an accepted relationship from their own profile - the
// athlete-initiated counterpart to the coach's existing "revoke" control.
// The server independently re-verifies the relationship is currently
// accepted and names this athlete before writing the closure; the prior
// invited/accepted history remains fully preserved and queryable, never
// deleted.
export async function athleteEndsRelationship(
  athleteUserIdInput: string,
  relationshipIdInput: unknown
): Promise<Readonly<JsonRecord>> {
  const athleteUserId = cleanString(athleteUserIdInput);
  const relationshipId = cleanString(relationshipIdInput);

  if (!athleteUserId || !relationshipId) {
    throw new RelationshipInvitationError("relationship_identity_required");
  }

  const current = await relationshipRecordById(relationshipId);

  if (
    !current ||
    cleanString(current.athlete_user_id) !== athleteUserId ||
    current.relationship_state !== "accepted"
  ) {
    throw new RelationshipInvitationError("relationship_not_active", 404);
  }

  const timestamp = new Date().toISOString();
  const coachUserId = cleanString(current.coach_user_id);

  const result = await writeRelationshipTransition({
    relationship_id: relationshipId,
    coach_user_id: coachUserId,
    athlete_user_id: athleteUserId,
    relationship_state: "revoked",
    created_at_iso8601: cleanString(current.created_at_iso8601) || timestamp,
    updated_at_iso8601: timestamp,
    accepted_at_iso8601: cleanString(current.accepted_at_iso8601) || null,
    revoked_at_iso8601: timestamp
  });

  await recordAthleteEndedRelationship({
    relationship_id: relationshipId,
    coach_user_id: coachUserId,
    athlete_user_id: athleteUserId,
    ended_at_iso8601: timestamp
  });

  return result;
}
