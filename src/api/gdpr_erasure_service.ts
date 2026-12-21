// DEV NOTE: GDPR erasure - carrying out a reviewed athlete/coach deletion
// request (data_deletion_requests), run only by a platform admin pressing
// Erase (product_admin_action_service.ts eraseAccountForDeletionRequest).
//
// What the person was told when they asked (data_rights_service.ts
// buildRetentionCopy) is exactly what happens:
// - KEPT: their training sessions and runtime events (audit integrity /
//   engine-truth immutability), billing records, and terms/consent
//   acknowledgements. They stay keyed by the person's opaque user id, which
//   after erasure leads to nobody - the account row is kept only as a
//   tombstone with no email, name or password.
// - DELETED: everything else that is theirs - profile, sign-in sessions,
//   onboarding declarations, relationships, assignments' links to them,
//   messages they sent (and attachments), notifications, pain/readiness/
//   maxes/stand-down events, body metrics, habits, goals, check-ins, progress
//   photos, device data, video submissions, coach notes and reviews about
//   them, push subscriptions, demo videos and clips, org memberships, support
//   reports, export/closure requests - database rows and files on disk.
// - Records about OTHER people that the erased person created (a coach's
//   programme templates and their released versions, events, an athlete's
//   strength profile or assignment a coach set) stay - they're the other
//   person's training record - now attributed to "Erased account".

import fs from "node:fs";
import path from "node:path";

import type { PoolClient } from "pg";

import { STORAGE_ROOT as MESSAGE_ATTACHMENT_ROOT } from "./message_attachment_storage.js";
import { STORAGE_ROOT as VIDEO_SUBMISSION_ROOT } from "./video_submission_storage.js";
import { STORAGE_ROOT as PROGRESS_PHOTO_ROOT } from "./progress_photo_storage.js";
import { STORAGE_ROOT as DEMO_UPLOAD_ROOT } from "./exercise_demo_video_storage.js";

// Kept whoever they belong to: legal acknowledgements and audit records.
const ALWAYS_KEPT_RECORD_TYPES = ["beta16_acknowledgement", "audit_record"];
// A coach's content other people train from - kept when they're erased.
const AUTHORED_CONTENT_RECORD_TYPES = [
  "beta18_programme_template",
  "programme_template_release",
  "beta19_coach_event",
  "attendance_event",
  "attendance_event_occurrence"
];
// A relationship can't outlive one side of it.
const RELATIONSHIP_RECORD_TYPES = ["beta17_coach_relationship", "beta17_relationship_athlete_ended"];

export type ErasureFiles = Readonly<{
  messageIds: readonly string[];
  submissionIds: readonly string[];
  demoStorageKeys: readonly string[];
  userId: string;
}>;

export type ErasureCounts = Readonly<Record<string, number>>;

const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/u;

async function count(client: PoolClient, sql: string, params: unknown[]): Promise<number> {
  return (await client.query(sql, params)).rowCount ?? 0;
}

// Delete everything erasable for this user inside the caller's transaction,
// returning what was deleted (row counts) and which files to remove once the
// transaction has committed.
export async function eraseUserData(client: PoolClient, userId: string): Promise<{ counts: ErasureCounts; files: ErasureFiles }> {
  const files: ErasureFiles = Object.freeze({
    userId,
    messageIds: (await client.query(
      `SELECT message_id FROM product_messages WHERE sender_user_id = $1 AND attachment_storage_key IS NOT NULL`, [userId]
    )).rows.map((row) => String(row.message_id)),
    submissionIds: (await client.query(
      `SELECT submission_id FROM product_video_submissions WHERE athlete_user_id = $1`, [userId]
    )).rows.map((row) => String(row.submission_id)),
    demoStorageKeys: (await client.query(
      `SELECT storage_key FROM product_exercise_demo_videos WHERE coach_user_id = $1 AND storage_key IS NOT NULL`, [userId]
    )).rows.map((row) => String(row.storage_key))
  });

  const counts: Record<string, number> = {};
  counts.messages = await count(client, `DELETE FROM product_messages WHERE sender_user_id = $1`, [userId]);
  counts.video_submissions = await count(client, `DELETE FROM product_video_submissions WHERE athlete_user_id = $1`, [userId]);
  counts.coach_notes_about_them = await count(client, `DELETE FROM product_coach_notes WHERE athlete_user_id = $1`, [userId]);
  counts.session_reviews_about_them = await count(client, `DELETE FROM product_session_reviews WHERE athlete_user_id = $1`, [userId]);
  counts.notifications = await count(client, `DELETE FROM product_notifications WHERE recipient_user_id = $1`, [userId]);
  counts.push_subscriptions = await count(client, `DELETE FROM product_push_subscriptions WHERE user_id = $1`, [userId]);
  counts.demo_videos = await count(client, `DELETE FROM product_exercise_demo_videos WHERE coach_user_id = $1`, [userId]);
  counts.org_memberships = await count(client, `DELETE FROM product_org_coach_memberships WHERE coach_user_id = $1`, [userId]);
  counts.coach_gyms = await count(client, `DELETE FROM product_coach_gyms WHERE coach_user_id = $1`, [userId]);
  counts.coach_share_link = await count(client, `DELETE FROM product_coach_share_links WHERE coach_user_id = $1`, [userId]);
  counts.coach_call_settings = await count(client, `DELETE FROM product_coach_call_settings WHERE coach_user_id = $1`, [userId]);
  counts.package_payments = await count(client, `DELETE FROM product_package_payments WHERE coach_user_id = $1 OR athlete_user_id = $1`, [userId]);
  counts.coach_tax_details = await count(client, `DELETE FROM product_coach_tax_details WHERE coach_user_id = $1`, [userId]);
  counts.package_memberships = await count(client, `DELETE FROM product_package_memberships WHERE coach_user_id = $1 OR athlete_user_id = $1`, [userId]);
  counts.coach_packages = await count(client, `DELETE FROM product_service_packages WHERE coach_user_id = $1`, [userId]);
  counts.coach_availability = await count(client, `DELETE FROM product_coach_availability_blocks WHERE coach_user_id = $1`, [userId]);
  counts.coach_days_off = await count(client, `DELETE FROM product_coach_availability_days_off WHERE coach_user_id = $1`, [userId]);
  counts.coach_checkins = await count(client, `DELETE FROM product_coach_checkins WHERE coach_user_id = $1 OR athlete_user_id = $1`, [userId]);
  counts.coaching_requests = await count(client, `DELETE FROM product_coaching_requests WHERE athlete_user_id = $1 OR coach_user_id = $1`, [userId]);
  counts.account_events = await count(client, `DELETE FROM product_account_events WHERE user_id = $1`, [userId]);
  // Message safety (message_safety_service.ts): who they blocked or were
  // blocked by, reports they made or that were made about their messages,
  // and any restriction on them.
  counts.blocks = await count(client, `DELETE FROM product_user_blocks WHERE blocker_user_id = $1 OR blocked_user_id = $1`, [userId]);
  counts.message_reports = await count(client, `DELETE FROM product_message_reports WHERE reporter_user_id = $1 OR reported_user_id = $1`, [userId]);
  counts.messaging_restriction = await count(client, `DELETE FROM product_messaging_restrictions WHERE user_id = $1`, [userId]);
  counts.support_reports = await count(client, `DELETE FROM product_support_requests WHERE user_id = $1`, [userId]);
  counts.export_requests = await count(client, `DELETE FROM data_export_requests WHERE user_id = $1`, [userId]);
  counts.closure_requests = await count(client, `DELETE FROM product_account_closure_requests WHERE user_id = $1`, [userId]);
  counts.sign_in_sessions = await count(client, `DELETE FROM product_auth_sessions WHERE user_id = $1`, [userId]);
  counts.auth_challenges = await count(client, `DELETE FROM product_auth_challenges WHERE user_id = $1`, [userId]);
  counts.test_account_marks = await count(client, `DELETE FROM product_test_accounts WHERE user_id = $1`, [userId]);
  counts.legacy_account = await count(client, `DELETE FROM beta_accounts WHERE user_id = $1`, [userId]);

  // Product records about them (every record has a subject - their own
  // records have themselves), except kept types and content they authored
  // that others train from; plus relationships they started with others.
  counts.product_records = await count(
    client,
    `
    DELETE FROM beta_product_records
    WHERE record_type <> ALL($2::text[])
      AND (
        (subject_user_id = $1 AND NOT (actor_user_id = $1 AND record_type = ANY($3::text[])))
        OR (actor_user_id = $1 AND record_type = ANY($4::text[]))
      )
    `,
    [userId, ALWAYS_KEPT_RECORD_TYPES, AUTHORED_CONTENT_RECORD_TYPES, RELATIONSHIP_RECORD_TYPES]
  );

  // Programmes coaches gave them (programme_grant_service.ts), and the
  // invitations coaches sent to their address, are the coach's records: their
  // email comes off them.
  counts.programme_grants_to_them = await count(
    client,
    `
    UPDATE product_account_events
    SET event_payload = (event_payload - 'athlete_email') || '{"athlete_erased": true}'::jsonb
    WHERE event_type IN ('programme_grant_given', 'coach_invitation_emailed')
      AND event_payload->>'athlete_email' = (SELECT email_canonical FROM product_accounts WHERE user_id = $1)
    `,
    [userId]
  );

  // The tombstone: nothing left that identifies them, and no way to sign in.
  counts.account_scrubbed = await count(
    client,
    `
    UPDATE product_accounts
    SET email_canonical = 'erased+' || user_id || '@erased.invalid',
        display_name = 'Erased account',
        account_state = 'deleted',
        password_salt = md5(random()::text || clock_timestamp()::text),
        password_hash = md5(random()::text || clock_timestamp()::text) || md5(random()::text),
        email_verified_at = NULL,
        locked_until = NULL,
        failed_sign_in_count = 0,
        updated_at = now()
    WHERE user_id = $1
    `,
    [userId]
  );

  return { counts: Object.freeze(counts), files };
}

async function removeDir(root: string, child: string): Promise<boolean> {
  if (!SAFE_ID.test(child)) return false;
  const dir = path.join(root, child);
  if (!fs.existsSync(dir)) return false;
  await fs.promises.rm(dir, { recursive: true, force: true });
  return true;
}

// After the transaction commits: remove their files. Best effort per file -
// a leftover is reported, never a reason to undo the erasure.
export async function eraseUserFiles(files: ErasureFiles): Promise<ErasureCounts> {
  const removed = { message_attachments: 0, video_submissions: 0, progress_photo_folders: 0, demo_clips: 0, failed: 0 };
  const attempt = async (key: keyof typeof removed, fn: () => Promise<boolean>) => {
    try { if (await fn()) removed[key]++; }
    catch { removed.failed++; }
  };
  for (const id of files.messageIds) await attempt("message_attachments", () => removeDir(MESSAGE_ATTACHMENT_ROOT, id));
  for (const id of files.submissionIds) await attempt("video_submissions", () => removeDir(VIDEO_SUBMISSION_ROOT, id));
  await attempt("progress_photo_folders", () => removeDir(PROGRESS_PHOTO_ROOT, files.userId));
  for (const key of files.demoStorageKeys) await attempt("demo_clips", () => removeDir(DEMO_UPLOAD_ROOT, key.split("/")[0] ?? ""));
  return Object.freeze(removed);
}

// --- Org owners ------------------------------------------------------------
//
// An org owner is a separate account (product_org_owner_accounts). Erasing
// one deletes their sign-in sessions, closure/export requests, support
// reports, notifications and the messages they sent (with attachments), and leaves their
// account as a tombstone. Each organisation they own is either handed to one
// of its active coaches - who takes it over from their own coach account
// (org_handover_service.ts) - or, with no coach to hand it to, closed. The
// organisation's audit trail, billing and coaches' work stay.

export type OrgHandoverChoice = Readonly<Record<string, string | null>>;

// What an admin chooses between before erasing: each organisation the owner
// owns and its active coaches.
export async function orgOwnerErasurePlan(client: PoolClient, orgOwnerUserId: string): Promise<readonly Readonly<{
  org_id: string;
  org_name: string;
  org_state: string;
  coaches: readonly Readonly<{ coach_user_id: string; display_name: string; email: string }>[];
}>[]> {
  const orgs = (await client.query(
    `SELECT org_id, org_name, org_state FROM product_organisations WHERE owner_user_id = $1 ORDER BY created_at, org_id`,
    [orgOwnerUserId]
  )).rows;
  const plan = [];
  for (const org of orgs) {
    const coaches = (await client.query(
      `
      SELECT a.user_id AS coach_user_id, a.display_name, a.email_canonical AS email
      FROM product_org_coach_memberships m
      JOIN product_accounts a ON a.user_id = m.coach_user_id
      WHERE m.org_id = $1 AND m.membership_status = 'active' AND a.account_state = 'active'
      ORDER BY a.display_name, a.user_id
      `,
      [org.org_id]
    )).rows;
    plan.push(Object.freeze({
      org_id: String(org.org_id),
      org_name: String(org.org_name),
      org_state: String(org.org_state),
      coaches: coaches.map((c) => Object.freeze({ coach_user_id: String(c.coach_user_id), display_name: String(c.display_name), email: String(c.email) }))
    }));
  }
  return plan;
}

export class OrgHandoverChoiceError extends Error {}

export async function eraseOrgOwnerData(
  client: PoolClient,
  orgOwnerUserId: string,
  handovers: OrgHandoverChoice
): Promise<{ counts: ErasureCounts; files: ErasureFiles; organisations: readonly Readonly<{ org_id: string; outcome: "handed_over" | "closed"; coach_user_id: string | null }>[] }> {
  const plan = await orgOwnerErasurePlan(client, orgOwnerUserId);
  const organisations = [];
  for (const org of plan) {
    const chosen = Object.prototype.hasOwnProperty.call(handovers, org.org_id) ? handovers[org.org_id] : undefined;
    if (chosen === undefined) throw new OrgHandoverChoiceError(`org_handover_choice_missing:${org.org_id}`);
    if (chosen === null) {
      if (org.coaches.length > 0) throw new OrgHandoverChoiceError(`org_handover_coach_required:${org.org_id}`);
      await client.query(`UPDATE product_organisations SET org_state = 'closed', handover_to_coach_user_id = NULL WHERE org_id = $1`, [org.org_id]);
      organisations.push(Object.freeze({ org_id: org.org_id, outcome: "closed" as const, coach_user_id: null }));
      continue;
    }
    if (!org.coaches.some((c) => c.coach_user_id === chosen)) throw new OrgHandoverChoiceError(`org_handover_coach_not_active_member:${org.org_id}`);
    await client.query(`UPDATE product_organisations SET handover_to_coach_user_id = $2 WHERE org_id = $1`, [org.org_id, chosen]);
    organisations.push(Object.freeze({ org_id: org.org_id, outcome: "handed_over" as const, coach_user_id: chosen }));
  }

  const files: ErasureFiles = Object.freeze({
    userId: orgOwnerUserId,
    messageIds: (await client.query(
      `SELECT message_id FROM product_messages WHERE sender_user_id = $1 AND attachment_storage_key IS NOT NULL`, [orgOwnerUserId]
    )).rows.map((row) => String(row.message_id)),
    submissionIds: [],
    demoStorageKeys: []
  });

  const counts: Record<string, number> = {};
  counts.messages = await count(client, `DELETE FROM product_messages WHERE sender_user_id = $1`, [orgOwnerUserId]);
  counts.blocks = await count(client, `DELETE FROM product_user_blocks WHERE blocker_user_id = $1 OR blocked_user_id = $1`, [orgOwnerUserId]);
  counts.message_reports = await count(client, `DELETE FROM product_message_reports WHERE reporter_user_id = $1 OR reported_user_id = $1`, [orgOwnerUserId]);
  counts.messaging_restriction = await count(client, `DELETE FROM product_messaging_restrictions WHERE user_id = $1`, [orgOwnerUserId]);
  // The tax details they gave for their gyms are theirs (a sole trader's date
  // of birth and tax number); whoever takes a gym over gives their own.
  counts.gym_tax_details = await count(client, `DELETE FROM product_gym_tax_details WHERE org_id IN (SELECT org_id FROM product_organisations WHERE owner_user_id = $1)`, [orgOwnerUserId]);
  // Their bell (support, safety and gym notifications).
  counts.notifications = await count(client, `DELETE FROM product_notifications WHERE recipient_user_id = $1`, [orgOwnerUserId]);
  counts.sign_in_sessions = await count(client, `DELETE FROM product_org_owner_sessions WHERE user_id = $1`, [orgOwnerUserId]);
  counts.closure_requests = await count(client, `DELETE FROM org_owner_closure_requests WHERE user_id = $1`, [orgOwnerUserId]);
  counts.export_requests = await count(client, `DELETE FROM org_owner_data_export_requests WHERE user_id = $1`, [orgOwnerUserId]);
  counts.support_reports = await count(client, `DELETE FROM org_owner_support_requests WHERE user_id = $1`, [orgOwnerUserId]);
  counts.account_scrubbed = await count(
    client,
    `
    UPDATE product_org_owner_accounts
    SET email_canonical = 'erased+' || user_id || '@erased.invalid',
        display_name = 'Erased account',
        account_state = 'closed',
        password_salt = md5(random()::text || clock_timestamp()::text),
        password_hash = md5(random()::text || clock_timestamp()::text) || md5(random()::text),
        locked_until = NULL,
        failed_sign_in_count = 0
    WHERE user_id = $1
    `,
    [orgOwnerUserId]
  );
  counts.organisations_handed_over = organisations.filter((o) => o.outcome === "handed_over").length;
  counts.organisations_closed = organisations.filter((o) => o.outcome === "closed").length;
  return { counts: Object.freeze(counts), files, organisations };
}
