-- ================================
-- KOLOSSEUM DATABASE SCHEMA
-- (idempotent + additive migrations)
-- ================================


-- ----------------
-- UTIL: updated_at trigger function
-- ----------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------
-- BLOCKS
-- ----------------
CREATE TABLE IF NOT EXISTS blocks (
  block_id          TEXT PRIMARY KEY,
  engine_version    TEXT NOT NULL,
  canonical_hash    TEXT NOT NULL UNIQUE,

  phase1_input      JSONB NOT NULL,
  phase2_canonical  JSONB NOT NULL,
  phase3_output     JSONB NOT NULL,
  phase4_program    JSONB NOT NULL,

  phase5_adjustments JSONB NOT NULL DEFAULT '[]'::jsonb,

  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blocks_created_at ON blocks(created_at);

-- ----------------
-- SESSIONS
-- ----------------
CREATE TABLE IF NOT EXISTS sessions (
  session_id            TEXT PRIMARY KEY,
  block_id              TEXT NOT NULL REFERENCES blocks(block_id) ON DELETE CASCADE,

  status                TEXT NOT NULL DEFAULT 'created',

  planned_session       JSONB NOT NULL,

  -- O(1) reads target (API may update this)
  session_state_summary JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- Nullable product/application ownership.
  -- These fields do not enter deterministic engine state.
  beta_subject_user_id  TEXT,
  beta_coach_user_id    TEXT,
  beta_assignment_id    TEXT,

  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_block_id   ON sessions(block_id);
CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON sessions(created_at);

-- Ensure updated_at stays correct
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'sessions_set_updated_at'
  ) THEN
    CREATE TRIGGER sessions_set_updated_at
    BEFORE UPDATE ON sessions
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
  END IF;
END;
$$;

-- Additive migration safety for existing DBs (if sessions was created earlier without the column)
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS session_state_summary JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS beta_subject_user_id TEXT;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS beta_coach_user_id TEXT;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS beta_assignment_id TEXT;

CREATE INDEX IF NOT EXISTS
  idx_sessions_beta_subject_created
ON sessions (
  beta_subject_user_id,
  created_at DESC
);

CREATE INDEX IF NOT EXISTS
  idx_sessions_beta_coach_subject
ON sessions (
  beta_coach_user_id,
  beta_subject_user_id,
  created_at DESC
);

-- ----------------
-- RUNTIME EVENTS
-- ----------------
CREATE TABLE IF NOT EXISTS runtime_events (
  session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  event      JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_runtime_events_session ON runtime_events(session_id);

-- ----------------
-- SESSION EVENT SEQ (O(1) allocator per session)
-- ----------------
CREATE TABLE IF NOT EXISTS session_event_seq (
  session_id TEXT PRIMARY KEY REFERENCES sessions(session_id) ON DELETE CASCADE,
  next_seq   INTEGER NOT NULL DEFAULT 1
);

-- ----------------
-- SESSION EVENT REQUESTS (idempotency dedup for /events retries)
-- ----------------
-- Records which client-supplied request id produced which runtime event
-- sequence number, so a duplicate submission or network retry replays the
-- prior sequence instead of appending a second runtime event.
CREATE TABLE IF NOT EXISTS session_event_requests (
  session_id        TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  client_request_id TEXT NOT NULL,
  seq               INTEGER NOT NULL,
  event_json        JSONB NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, client_request_id)
);

-- ----------------
-- BETA PRODUCT RECORDS
-- ----------------
-- Immutable product/application records only.
-- These records do not enter or modify deterministic engine truth.
CREATE TABLE IF NOT EXISTS beta_product_records (
  record_type       TEXT NOT NULL,
  record_id         TEXT NOT NULL,
  subject_user_id   TEXT NOT NULL,
  actor_user_id     TEXT NOT NULL,
  effective_at      TIMESTAMPTZ NOT NULL,
  record_sha256     TEXT NOT NULL,
  record_payload    JSONB NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (
    record_type,
    record_id,
    record_sha256
  ),

  CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger'
      )
    ),

  CONSTRAINT beta_product_records_hash_check
    CHECK (
      record_sha256 ~ '^[a-f0-9]{64}$'
    ),

  CONSTRAINT beta_product_records_payload_check
    CHECK (
      jsonb_typeof(record_payload) = 'object'
    )
);

CREATE INDEX IF NOT EXISTS
  idx_beta_product_records_subject_type_effective
ON beta_product_records (
  subject_user_id,
  record_type,
  effective_at DESC,
  created_at DESC
);

CREATE INDEX IF NOT EXISTS
  idx_beta_product_records_actor_subject_type
ON beta_product_records (
  actor_user_id,
  subject_user_id,
  record_type,
  effective_at DESC,
  created_at DESC
);


-- beta_product_records_beta18_type_migration
-- Replay-safe superset constraint. BETA-19 rows may already exist when the
-- additive schema is reapplied, so this intermediate migration must not narrow
-- the lawful record-type surface before the BETA-19 migration executes.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link'
      )
    ) NOT VALID;


-- beta_product_records_beta19_type_migration
-- Additive BETA-19 factual athlete strength-reference records. These records
-- are explicit deterministic compile references, not inferred coaching state.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link'
      )
    ) NOT VALID;


-- beta_product_records_full_ui_28_type_migration
-- Additive FULL-UI-28 factual athlete progress-photo records. A progress
-- photo is a single immutable fact (an athlete-declared photo at a point in
-- time), never inferred, scored, or engine-visible.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo'
      )
    ) NOT VALID;


-- beta_product_records_full_ui_29_type_migration
-- Additive FULL-UI-29 factual body-metric and habit records. Each body
-- metric entry and habit completion is an independent immutable fact
-- (never a chained "profile"); habit_definition records the athlete's own
-- self-declared habit, never engine-visible, inferred, or scored - streak
-- counts are computed on read from these raw facts, never persisted.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion'
      )
    ) NOT VALID;


-- beta_product_records_full_ui_31_type_migration
-- Additive FULL-UI-31 / S-V1-P-06 factual device-sync records. A device
-- connection is an append-only fact stream keyed by connection_id (latest
-- row per connection_id wins, mirroring habit_definition's archival
-- pattern) - connect/disconnect never UPDATEs or DELETEs a row, it appends
-- a new fact. A device metric entry is an independent immutable fact for
-- metrics with no body_metric_entry equivalent (heart rate, steps, sleep);
-- overlapping metrics (e.g. weight) route to body_metric_entry with
-- source "device_synced" instead of duplicating the fact type. Neither
-- type is ever engine-visible, inferred, or scored - provider-computed
-- scores are rejected at ingestion, never stored.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion',
        'device_connection_record',
        'device_metric_entry'
      )
    ) NOT VALID;

-- beta_product_records_full_ui_37_type_migration
-- Additive FULL-UI-37 athlete goal-setting record. A goal is a low-frequency
-- self-declared fact, mirroring habit_definition's own shape and archival
-- pattern exactly: one row per goal_id, superseded (never UPDATEd/DELETEd)
-- by a new row when the athlete manually resolves it as achieved or
-- abandoned - the newest row for a goal_id always wins on read. A goal
-- optionally links to an existing body-metric type; when it does, its
-- baseline value is captured once at creation time from the athlete's
-- then-latest body_metric_entry and never backfilled. Progress toward the
-- target is always computed fresh at read time from the athlete's current
-- body_metric_entry rows - never stored, never engine-visible, never
-- inferred.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion',
        'device_connection_record',
        'device_metric_entry',
        'athlete_goal'
      )
    ) NOT VALID;

-- beta_product_records_full_ui_64_type_migration
-- Additive FULL-UI-64 athlete weekly check-in record. A check-in is a
-- self-declared factual wellness snapshot - energy, motivation and
-- sleep-quality ratings plus an optional note - mirroring
-- habit_completion's own append-only, one-row-per-submission shape.
-- Exactly one check-in is accepted per athlete per week_start_date; a
-- second submission for an already-submitted week is rejected at the
-- application layer rather than stored as a second row, so unlike
-- athlete_goal/habit_definition there is never more than one row per
-- checkin_id to disambiguate on read.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion',
        'device_connection_record',
        'device_metric_entry',
        'athlete_goal',
        'weekly_checkin_entry'
      )
    ) NOT VALID;

-- beta_product_records_full_ui_65_type_migration
-- Additive FULL-UI-65 coach branding preference record. A brand
-- preference (accent colour, optional tagline) is a coach's own declared
-- presentation choice, additive to and separate from beta17_coach_profile
-- - it never touches that record's fixed field shape, which the wider
-- test suite creates directly via a strict exact-key contract. One
-- preference exists per coach_user_id, superseded (never UPDATEd/
-- DELETEd) by a new row on save, mirroring athlete_goal's own archival
-- pattern.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion',
        'device_connection_record',
        'device_metric_entry',
        'athlete_goal',
        'weekly_checkin_entry',
        'coach_brand_preference'
      )
    ) NOT VALID;

-- beta_product_records_full_ui_67_type_migration
-- Additive FULL-UI-67 programme template marketplace visibility record.
-- Sharing a template is the owning coach's own declared visibility
-- choice, additive to and separate from beta18_programme_template - it
-- never touches that record's own field contract. One sharing
-- preference exists per template_id, superseded (never UPDATEd/
-- DELETEd) by a new row on save, mirroring coach_brand_preference's own
-- archival pattern.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion',
        'device_connection_record',
        'device_metric_entry',
        'athlete_goal',
        'weekly_checkin_entry',
        'coach_brand_preference',
        'programme_template_sharing_preference'
      )
    ) NOT VALID;

-- beta_product_records_full_ui_68_type_migration
-- Additive FULL-UI-68 programme template release record. A release is a
-- factual, immutable event: the owning coach released a copy of their
-- own shared template to a specific buying coach, after being paid
-- through whatever means the two coaches arranged off-platform - this
-- application never processes, holds, or transmits any payment. Many
-- release rows can exist per template (one per buyer); each is its own
-- append-only record, never UPDATEd or DELETEd.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion',
        'device_connection_record',
        'device_metric_entry',
        'athlete_goal',
        'weekly_checkin_entry',
        'coach_brand_preference',
        'programme_template_sharing_preference',
        'programme_template_release'
      )
    ) NOT VALID;

-- beta_product_records_full_ui_76_type_migration
-- Additive FULL-UI-76 attendance events (a DIFFERENT, unrelated concept
-- from beta19_coach_event/beta19_event_athlete_link - see
-- src/api/attendance_event_service.ts's own DEV NOTE). attendance_event
-- is the series/definition (descriptive fields only); attendance_event_
-- occurrence is one row per computed calendar date, carrying the actual
-- date/time/status; attendance_event_invite is the invited roster (one
-- row per athlete, written once per series); attendance_event_rsvp is
-- written only when an athlete actually responds. All four are
-- append-only, never UPDATEd or DELETEd, "current" state = latest by
-- effective_at, matching every other record type in this table.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion',
        'device_connection_record',
        'device_metric_entry',
        'athlete_goal',
        'weekly_checkin_entry',
        'coach_brand_preference',
        'programme_template_sharing_preference',
        'programme_template_release',
        'attendance_event',
        'attendance_event_occurrence',
        'attendance_event_invite',
        'attendance_event_rsvp'
      )
    ) NOT VALID;

-- beta_product_records_full_ui_83_type_migration
-- Additive FULL-UI-83 athlete_activity_change_request. Tracks a single
-- request/response timeline for changing an athlete's declared activity_id
-- after onboarding - self-service (requested_by='athlete') or coach-proposed
-- (requested_by='coach', requires the athlete's own confirm/decline before
-- anything is applied). request_state transitions proposed -> declined |
-- cancelled | queued | applied, or straight to queued|applied for
-- self-service. Append-only, "current" = latest row by effective_at,
-- matching every other record type in this table (e.g.
-- beta17_coach_relationship's invited/accepted/declined shape).
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion',
        'device_connection_record',
        'device_metric_entry',
        'athlete_goal',
        'weekly_checkin_entry',
        'coach_brand_preference',
        'programme_template_sharing_preference',
        'programme_template_release',
        'attendance_event',
        'attendance_event_occurrence',
        'attendance_event_invite',
        'attendance_event_rsvp',
        'athlete_activity_change_request'
      )
    ) NOT VALID;

-- beta_product_records_full_ui_89_type_migration
-- Additive FULL-UI-89 beta17_relationship_athlete_ended. A narrow marker
-- record written alongside (never instead of) the existing
-- beta17_coach_relationship "revoked" transition whenever an athlete ends an
-- accepted relationship from their own profile
-- (relationship_invitation_service.ts's athleteEndsRelationship). The
-- shared beta17_coach_relationship record type has no way to distinguish
-- an athlete-initiated revoke from the coach's own - its actor_user_id is
-- always the coach regardless of who acted - so this dedicated record type
-- exists purely to let product_notification_service.ts notify the coach
-- when it was the athlete who ended things, the symmetric reverse of the
-- coach's own revoke (which the athlete is already notified of via
-- relationship_revoked). subject_user_id is the coach (the recipient),
-- actor_user_id is the athlete who actually acted - one row per end event,
-- append-only like every other record type here.
ALTER TABLE beta_product_records
  DROP CONSTRAINT IF EXISTS beta_product_records_type_check;

ALTER TABLE beta_product_records
  ADD CONSTRAINT beta_product_records_type_check
    CHECK (
      record_type IN (
        'beta16_auth',
        'beta16_acknowledgement',
        'beta16_phase1_declaration',
        'beta17_coach_profile',
        'beta17_coach_relationship',
        'beta17_assignment_trigger',
        'beta18_programme_template',
        'beta19_athlete_strength_profile',
        'beta19_coach_event',
        'beta19_event_athlete_link',
        'beta_progress_photo',
        'body_metric_entry',
        'habit_definition',
        'habit_completion',
        'device_connection_record',
        'device_metric_entry',
        'athlete_goal',
        'weekly_checkin_entry',
        'coach_brand_preference',
        'programme_template_sharing_preference',
        'programme_template_release',
        'attendance_event',
        'attendance_event_occurrence',
        'attendance_event_invite',
        'attendance_event_rsvp',
        'athlete_activity_change_request',
        'beta17_relationship_athlete_ended'
      )
    );

-- FULL-UI-02 PRODUCT ACCOUNT ACCESS

-- FULL-UI-02 runtime account principal bridge.
CREATE TABLE IF NOT EXISTS beta_accounts (
  user_id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL
    CHECK (
      actor_type IN (
        'individual_user',
        'coach'
      )
    ),
  account_state TEXT NOT NULL
    CHECK (
      account_state IN (
        'active',
        'suspended'
      )
    )
);
CREATE TABLE IF NOT EXISTS product_accounts (
  user_id text PRIMARY KEY,
  email_canonical text NOT NULL UNIQUE,
  display_name text NOT NULL,
  actor_type text NOT NULL
    CHECK (actor_type IN ('athlete', 'coach')),
  account_state text NOT NULL DEFAULT 'active'
    CHECK (
      account_state IN (
        'active',
        'suspended',
        'closed',
        'deleted'
      )
    ),
  password_salt text NOT NULL,
  password_hash text NOT NULL,
  email_verified_at timestamptz,
  accepted_terms_version text NOT NULL,
  accepted_consent_version text NOT NULL,
  failed_sign_in_count integer NOT NULL DEFAULT 0
    CHECK (failed_sign_in_count >= 0),
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS product_auth_sessions (
  session_hash text PRIMARY KEY,
  user_id text NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent_hash text NOT NULL
);

-- One login can be both a coach and an athlete: additional_role is the role
-- the account didn't sign up as (actor_type), once they add it; a signed-in
-- session acts as one of them at a time (active_role; null is actor_type).
ALTER TABLE product_accounts
  ADD COLUMN IF NOT EXISTS additional_role text;
ALTER TABLE product_accounts
  DROP CONSTRAINT IF EXISTS product_accounts_additional_role_check;
ALTER TABLE product_accounts
  ADD CONSTRAINT product_accounts_additional_role_check
  CHECK (additional_role IS NULL OR (additional_role IN ('athlete', 'coach') AND additional_role <> actor_type));
ALTER TABLE product_auth_sessions
  ADD COLUMN IF NOT EXISTS active_role text;

CREATE INDEX IF NOT EXISTS
  product_auth_sessions_user_id_idx
ON product_auth_sessions(user_id);

CREATE INDEX IF NOT EXISTS
  product_auth_sessions_expiry_idx
ON product_auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS product_auth_challenges (
  challenge_id text PRIMARY KEY,
  user_id text NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  challenge_type text NOT NULL
    CHECK (
      challenge_type IN (
        'email_verification',
        'password_reset'
      )
    ),
  token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE INDEX IF NOT EXISTS
  product_auth_challenges_user_idx
ON product_auth_challenges(
  user_id,
  challenge_type,
  created_at DESC
);

CREATE TABLE IF NOT EXISTS product_account_events (
  event_id text PRIMARY KEY,
  user_id text NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  event_type text NOT NULL,
  event_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  product_account_events_user_idx
ON product_account_events(
  user_id,
  occurred_at DESC
);

CREATE TABLE IF NOT EXISTS product_account_closure_requests (
  closure_request_id text PRIMARY KEY,
  user_id text NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  request_state text NOT NULL
    CHECK (
      request_state IN (
        'requested',
        'completed',
        'cancelled'
      )
    ),
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS
  product_account_closure_user_idx
ON product_account_closure_requests(
  user_id,
  requested_at DESC
);

-- FULL-UI-19 DATA RIGHTS AND CONSENT
-- Complete personal-data export requests, generated server-side through the
-- existing sealed S-V1-L-02 GDPR export boundary. This is a lawfully-expiring
-- artefact record only - it never stores credentials, and access is always
-- re-checked against the caller's own authenticated session at download time.
CREATE TABLE IF NOT EXISTS data_export_requests (
  export_request_id text PRIMARY KEY,
  user_id text NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (
      status IN (
        'pending',
        'ready',
        'expired',
        'failed'
      )
    ),
  requested_at timestamptz NOT NULL DEFAULT now(),
  ready_at timestamptz,
  expires_at timestamptz,
  export_payload jsonb,
  export_payload_hash text,
  included_category_counts jsonb,
  downloaded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  data_export_requests_user_idx
ON data_export_requests(
  user_id,
  requested_at DESC
);

-- Deletion (erasure) requests, recorded through the existing sealed S-V1-L-03
-- GDPR delete queue contract. This table only ever persists a queued review
-- state - it never performs or records a hard delete of any row.
CREATE TABLE IF NOT EXISTS data_deletion_requests (
  deletion_request_id text PRIMARY KEY,
  user_id text NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  reason_code text NOT NULL,
  queue_status text NOT NULL DEFAULT 'queued_for_review',
  request_hash text NOT NULL,
  retained_records jsonb NOT NULL DEFAULT '[]'::jsonb,
  retention_boundary jsonb NOT NULL,
  client_request_id text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_request_id)
);

CREATE INDEX IF NOT EXISTS
  data_deletion_requests_user_idx
ON data_deletion_requests(
  user_id,
  requested_at DESC
);

-- FULL-UI-04B COACH NOTE HISTORY
-- Immutable, non-binding coach commentary is stored separately from session
-- artefacts and deterministic engine state.
CREATE TABLE IF NOT EXISTS product_coach_notes (
  note_id          TEXT PRIMARY KEY,
  coach_user_id    TEXT NOT NULL,
  athlete_user_id  TEXT NOT NULL,
  relationship_id  TEXT NOT NULL,
  session_id       TEXT NOT NULL,
  artefact_id      TEXT NOT NULL,
  note_text        TEXT NOT NULL,
  visibility       TEXT NOT NULL
    CHECK (
      visibility IN (
        'coach_private',
        'athlete_visible'
      )
    ),
  record_sha256    TEXT NOT NULL
    CHECK (
      record_sha256 ~ '^[a-f0-9]{64}$'
    ),
  note_payload     JSONB NOT NULL
    CHECK (
      jsonb_typeof(note_payload) =
        'object'
    ),
  created_at       TIMESTAMPTZ NOT NULL
    DEFAULT now()
);

-- Additive migration safety for existing DBs (if product_coach_notes was
-- created earlier without the column).
ALTER TABLE product_coach_notes
  ADD COLUMN IF NOT EXISTS exercise_id TEXT;

CREATE INDEX IF NOT EXISTS
  idx_product_coach_notes_coach_athlete_created
ON product_coach_notes (
  coach_user_id,
  athlete_user_id,
  created_at DESC
);

CREATE INDEX IF NOT EXISTS
  idx_product_coach_notes_session_created
ON product_coach_notes (
  session_id,
  created_at DESC
);

-- FULL-UI-07 DURABLE COACH REVIEW STATE
-- Immutable product review transitions remain separate from session artefacts,
-- runtime events and deterministic engine state.
CREATE TABLE IF NOT EXISTS product_session_reviews (
  review_record_id  TEXT PRIMARY KEY,
  coach_user_id     TEXT NOT NULL,
  athlete_user_id   TEXT NOT NULL,
  relationship_id   TEXT NOT NULL,
  session_id        TEXT NOT NULL,
  artefact_id       TEXT NOT NULL,
  review_status     TEXT NOT NULL
    CHECK (
      review_status IN (
        'reviewed',
        'unreviewed'
      )
    ),
  reviewed_at       TIMESTAMPTZ,
  recorded_at       TIMESTAMPTZ NOT NULL,
  record_sha256     TEXT NOT NULL
    CHECK (
      record_sha256 ~
        '^[a-f0-9]{64}$'
    ),
  review_payload    JSONB NOT NULL
    CHECK (
      jsonb_typeof(
        review_payload
      ) = 'object'
    )
);

CREATE INDEX IF NOT EXISTS
  idx_product_session_reviews_coach_recorded
ON product_session_reviews (
  coach_user_id,
  recorded_at DESC
);

CREATE INDEX IF NOT EXISTS
  idx_product_session_reviews_session_recorded
ON product_session_reviews (
  session_id,
  recorded_at DESC
);

CREATE INDEX IF NOT EXISTS
  idx_product_session_reviews_coach_athlete
ON product_session_reviews (
  coach_user_id,
  athlete_user_id,
  recorded_at DESC
);
-- FULL-UI-08 controlled-launch commercial product records.
-- Commercial state is immutable product state and is never engine input.
CREATE TABLE IF NOT EXISTS product_commercial_records (
  commercial_record_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  record_type TEXT NOT NULL
    CHECK (
      record_type IN (
        'commercial_checkout_requested',
        'commercial_payment_return_recorded',
        'commercial_billing_access_updated',
        'commercial_portal_requested'
      )
    ),
  effective_at TIMESTAMPTZ NOT NULL,
  record_payload JSONB NOT NULL,
  record_sha256 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, request_id)
);

CREATE INDEX IF NOT EXISTS
  idx_product_commercial_records_user_effective
ON product_commercial_records (
  user_id,
  effective_at DESC,
  created_at DESC
);

CREATE INDEX IF NOT EXISTS
  idx_product_commercial_records_type_effective
ON product_commercial_records (
  record_type,
  effective_at DESC
);

-- FULL-UI-18 factual in-product notifications.
-- Every row is derived from an explicit, already-durable product event
-- (relationship, assignment, event, session, coach-note or commercial
-- record). Notifications never carry inferred urgency, priority or risk
-- language. One row per (recipient, notification_type, source_record_id) -
-- ON CONFLICT DO NOTHING makes derivation idempotent and safe to re-run.
CREATE TABLE IF NOT EXISTS product_notifications (
  notification_id      TEXT PRIMARY KEY,
  recipient_user_id     TEXT NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  notification_type     TEXT NOT NULL
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved'
      )
    ),
  source_record_type    TEXT NOT NULL,
  source_record_id      TEXT NOT NULL,
  deep_link_route_id     TEXT NOT NULL,
  deep_link_params       JSONB NOT NULL DEFAULT '{}'::jsonb,
  notification_payload   JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at           TIMESTAMPTZ NOT NULL,
  read_at               TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (recipient_user_id, notification_type, source_record_id)
);

CREATE INDEX IF NOT EXISTS
  idx_product_notifications_recipient_unread
ON product_notifications (
  recipient_user_id,
  read_at,
  occurred_at DESC
);

-- product_notifications_full_ui_68_type_migration
-- Additive FULL-UI-68 marketplace_template_released notification type. The
-- CREATE TABLE IF NOT EXISTS above never re-runs against an
-- already-existing table, so widening its inline notification_type CHECK
-- needs this explicit migration too - the same DROP/ADD pattern already
-- used for beta_product_records_type_check, targeting Postgres's default
-- column-check name for this table.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released'
      )
    ) NOT VALID;

-- product_notifications_full_ui_71_type_migration
-- Additive FULL-UI-71 weekly_checkin_submitted notification type - same
-- reason and same DROP/ADD pattern as the FULL-UI-68 migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted'
      )
    ) NOT VALID;

-- product_notifications_full_ui_72_type_migration
-- Additive FULL-UI-72 video_feedback_received notification type - same
-- reason and same DROP/ADD pattern as the FULL-UI-68 migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received'
      )
    ) NOT VALID;

-- product_notifications_full_ui_73_type_migration
-- Additive FULL-UI-73 athlete_goal_achieved notification type - same
-- reason and same DROP/ADD pattern as the FULL-UI-68 migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved'
      )
    ) NOT VALID;

-- product_notifications_full_ui_74_type_migration
-- Additive FULL-UI-74 video_submitted notification type - same reason and
-- same DROP/ADD pattern as the FULL-UI-73 migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted'
      )
    ) NOT VALID;

-- product_notifications_full_ui_75_type_migration
-- Additive FULL-UI-75 marketplace_template_sold notification type - same
-- reason and same DROP/ADD pattern as the FULL-UI-74 migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold'
      )
    ) NOT VALID;

-- product_notifications_attendance_events_slice_5_type_migration
-- Additive attendance-events slice 5 notification types
-- (attendance_event_invited/attendance_event_cancelled/
-- attendance_event_occurrence_changed) - same reason and same DROP/ADD
-- pattern as the FULL-UI-75 migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed'
      )
    ) NOT VALID;

-- product_notifications_full_ui_83_type_migration
-- Additive FULL-UI-83 activity_change_proposed/activity_change_applied -
-- same DROP/ADD pattern as every migration above. activity_change_proposed
-- alerts the athlete a coach proposed changing their declared activity and
-- is awaiting their confirm/decline; activity_change_applied is a courtesy
-- factual notice once a change (immediate or deferred) actually takes
-- effect, matching session_completed's existing precedent.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied'
      )
    ) NOT VALID;

-- product_notifications_full_ui_86_type_migration
-- Additive FULL-UI-86 athlete_position_overridden - alerts the athlete when
-- a team coach or their org owner has DIRECTLY overridden their declared
-- position (the no-confirmation-needed tier introduced by FULL-UI-85),
-- since that tier previously left the athlete with no signal at all that
-- their own declaration changed - same DROP/ADD pattern as every migration
-- above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden'
      )
    ) NOT VALID;

-- product_notifications_full_ui_87_type_migration
-- Additive FULL-UI-87 attendance_rsvp_declined - alerts the organizing
-- coach when an invited athlete RSVPs "not attending" to one of their
-- attendance-event occurrences, the symmetric reverse of the existing
-- attendance_event_invited/cancelled/occurrence_changed trio (athlete-
-- facing) - the organizer previously had zero passive signal for this,
-- only a manual roster check - same DROP/ADD pattern as every migration
-- above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined'
      )
    ) NOT VALID;

-- product_notifications_full_ui_88_type_migration
-- Additive FULL-UI-88 activity_change_declined - alerts the proposing coach
-- when an athlete declines their coach-proposed activity or position
-- change, the symmetric reverse of the existing activity_change_proposed/
-- applied pair (athlete-facing) - the coach previously had zero signal that
-- their proposal was rejected, only a manual re-check - same DROP/ADD
-- pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined'
      )
    ) NOT VALID;

-- product_notifications_full_ui_89_type_migration
-- Additive FULL-UI-89 relationship_ended_by_athlete - alerts the coach when
-- an athlete ends the relationship themselves (athleteEndsRelationship,
-- writing the new beta17_relationship_athlete_ended marker record above),
-- the symmetric reverse of the athlete's existing relationship_revoked
-- notification for a coach-initiated end - the coach previously had zero
-- signal that an athlete had left, only noticing on their next visit to
-- the athlete list - same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete'
      )
    ) NOT VALID;

-- product_notifications_full_ui_90_type_migration
-- Additive FULL-UI-90 coach_athlete_message_received / org_owner_message_received
-- - alerts a coach or athlete when the other party sends a new direct message
-- (coach_athlete_message_received, both directions), or when their org owner
-- messages them (org_owner_message_received, owner-as-sender only) - every
-- messaging surface previously had zero passive signal outside its own
-- live unread-count badge. Deliberately excludes the 2 directions where an
-- org owner would be the recipient (coach->owner, athlete->owner): org
-- owners live in the separate product_org_owner_accounts table with no
-- notification-bell infrastructure of their own - same DROP/ADD pattern as
-- every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received'
      )
    ) NOT VALID;

-- product_notifications_full_ui_91_recipient_fk_relaxation
-- FULL-UI-91 gives org owners the same bell-notification capability
-- coaches/athletes already have, for messages a coach or athlete sends TO
-- their org owner. Org owners are a wholly separate identity
-- (product_org_owner_accounts, not product_accounts) - recipient_user_id's
-- REFERENCES product_accounts(user_id) FK below must be dropped so an org
-- owner's user_id is a legal recipient too. Confirmed safe: every query
-- against product_notifications already treats recipient_user_id as an
-- opaque TEXT filter key, never joined against product_accounts; no
-- production deletion flow relies on the FK's ON DELETE CASCADE actually
-- firing (coach/athlete self-service deletion only queues a GDPR delete
-- request, never hard-deletes; org-owner closure only sets
-- account_state = 'closed'; the only real DELETE FROM product_accounts is a
-- failed-registration rollback, before any notification could exist for
-- that user_id).
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_recipient_user_id_fkey;

-- product_notifications_full_ui_91_type_migration
-- Additive FULL-UI-91 owner_message_received_from_coach /
-- owner_message_received_from_athlete - alerts an org owner when a coach or
-- athlete sends them a new direct message, the remaining 2 directions
-- FULL-UI-90 deliberately left out (org owners had no notification-bell
-- infrastructure of their own until this migration). Two types, not one,
-- because unlike FULL-UI-90's coach_athlete_message_received (where the
-- RECIPIENT's role alone determined the payload shape), the recipient here
-- is always the owner in both directions - the payload shape differs by
-- SENDER instead - same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete'
      )
    ) NOT VALID;

-- product_notifications_pain_carry_forward_type_migration
-- Additive athlete_pain_reported - alerts a coach when an athlete reports
-- pain in a session the coach assigned (pain carry-forward). Same DROP/ADD
-- pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported'
      )
    ) NOT VALID;

-- product_notifications_strength_reference_missing_type_migration
-- Additive athlete_strength_reference_missing - alerts a coach when an
-- athlete can't start their programme's next session for want of a max.
-- Same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing'
      )
    ) NOT VALID;

-- product_notifications_block_completed_type_migration
-- Additive athlete_block_completed - tells a coach an athlete finished a
-- programme block (or the programme), so its report is ready to send.
-- Same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed'
      )
    ) NOT VALID;

-- product_notifications_coach_gym_type_migration
-- Additive coach-gym link notifications (coach_gym_service.ts): the gym's
-- owner is told a coach says they coach there; the coach is told the gym
-- confirmed or didn't, and when a gym they typed in joins Kolosseum.
-- Same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed'
      )
    ) NOT VALID;

-- product_notifications_coaching_requested_type_migration
-- Additive coaching_requested - tells a coach an athlete who found them at a
-- gym asked to be coached. Same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed',
        'coaching_requested'
      )
    ) NOT VALID;

-- product_notifications_coaching_request_declined_type_migration
-- Additive coaching_request_declined - tells an athlete a coach they asked
-- can't take them on (coaching_request_service.ts). Same DROP/ADD pattern as
-- every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed',
        'coaching_requested',
        'coaching_request_declined'
      )
    ) NOT VALID;

-- product_notifications_coach_checkin_type_migration
-- Additive check-in call notifications (coach_checkin_service.ts): the
-- athlete is told a check-in was booked or cancelled; the coach that the
-- athlete confirmed it or asked to move it. Same DROP/ADD pattern as every
-- migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed',
        'coaching_requested',
        'coaching_request_declined',
        'checkin_scheduled',
        'checkin_cancelled',
        'checkin_confirmed',
        'checkin_move_requested'
      )
    ) NOT VALID;

-- product_notifications_checkin_slot_type_migration
-- Additive: the coach is told an athlete booked one of their open check-in
-- slots, or cancelled a call they'd booked (coach_checkin_service.ts).
-- Same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed',
        'coaching_requested',
        'coaching_request_declined',
        'checkin_scheduled',
        'checkin_cancelled',
        'checkin_confirmed',
        'checkin_move_requested',
        'checkin_booked',
        'checkin_cancelled_by_athlete'
      )
    ) NOT VALID;

-- product_notifications_package_payment_type_migration
-- Additive: package payment reminders - the athlete's paid-up date is close
-- or has passed, and the coach is told an athlete's has lapsed
-- (package_payment_reminders.ts). Same DROP/ADD pattern as every migration
-- above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed',
        'coaching_requested',
        'coaching_request_declined',
        'checkin_scheduled',
        'checkin_cancelled',
        'checkin_confirmed',
        'checkin_move_requested',
        'checkin_booked',
        'checkin_cancelled_by_athlete',
        'package_payment_upcoming',
        'package_payment_due',
        'athlete_package_payment_due'
      )
    ) NOT VALID;

-- product_notifications_package_payment_claim_type_migration
-- Additive: an athlete says they've paid their package (the coach is told)
-- and the coach says it hasn't arrived (the athlete is told) -
-- package_membership_service.ts. Same DROP/ADD pattern as every migration
-- above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed',
        'coaching_requested',
        'coaching_request_declined',
        'checkin_scheduled',
        'checkin_cancelled',
        'checkin_confirmed',
        'checkin_move_requested',
        'checkin_booked',
        'checkin_cancelled_by_athlete',
        'package_payment_upcoming',
        'package_payment_due',
        'athlete_package_payment_due',
        'athlete_package_payment_claimed',
        'package_payment_claim_declined'
      )
    ) NOT VALID;

-- product_notifications_package_payment_recorded_type_migration
-- Additive: the coach recorded the athlete's package payment (the athlete is
-- told, once the undo window has passed) - product_notification_service.ts.
-- Same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed',
        'coaching_requested',
        'coaching_request_declined',
        'checkin_scheduled',
        'checkin_cancelled',
        'checkin_confirmed',
        'checkin_move_requested',
        'checkin_booked',
        'checkin_cancelled_by_athlete',
        'package_payment_upcoming',
        'package_payment_due',
        'athlete_package_payment_due',
        'athlete_package_payment_claimed',
        'package_payment_claim_declined',
        'package_payment_recorded'
      )
    ) NOT VALID;

-- product_notifications_message_safety_type_migration
-- Additive: a user who reported a message is told the outcome, and a sender
-- whose message was removed is told why (message_safety_service.ts).
-- Same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed',
        'coaching_requested',
        'coaching_request_declined',
        'checkin_scheduled',
        'checkin_cancelled',
        'checkin_confirmed',
        'checkin_move_requested',
        'checkin_booked',
        'checkin_cancelled_by_athlete',
        'package_payment_upcoming',
        'package_payment_due',
        'athlete_package_payment_due',
        'athlete_package_payment_claimed',
        'package_payment_claim_declined',
        'package_payment_recorded',
        'message_report_outcome',
        'message_removed'
      )
    ) NOT VALID;

-- product_notifications_org_invite_pain_cleared_type_migration
-- Additive: a coach is told a gym invited them onto its roster, and an
-- athlete is told their coach cleared a pain flag (walkthrough 14).
-- Same DROP/ADD pattern as every migration above.
ALTER TABLE product_notifications
  DROP CONSTRAINT IF EXISTS product_notifications_notification_type_check;

ALTER TABLE product_notifications
  ADD CONSTRAINT product_notifications_notification_type_check
    CHECK (
      notification_type IN (
        'relationship_invited',
        'relationship_accepted',
        'relationship_declined',
        'relationship_revoked',
        'assignment_created',
        'assignment_replaced',
        'assignment_cancelled',
        'event_linked',
        'event_unlinked',
        'event_cancelled',
        'programme_available',
        'session_completed',
        'coach_note_visible',
        'billing_action_required',
        'marketplace_template_released',
        'weekly_checkin_submitted',
        'video_feedback_received',
        'athlete_goal_achieved',
        'video_submitted',
        'marketplace_template_sold',
        'attendance_event_invited',
        'attendance_event_cancelled',
        'attendance_event_occurrence_changed',
        'activity_change_proposed',
        'activity_change_applied',
        'athlete_position_overridden',
        'attendance_rsvp_declined',
        'activity_change_declined',
        'relationship_ended_by_athlete',
        'coach_athlete_message_received',
        'org_owner_message_received',
        'owner_message_received_from_coach',
        'owner_message_received_from_athlete',
        'athlete_pain_reported',
        'athlete_strength_reference_missing',
        'athlete_block_completed',
        'gym_coach_link_requested',
        'coach_gym_confirmed',
        'coach_gym_declined',
        'coach_gym_now_listed',
        'coaching_requested',
        'coaching_request_declined',
        'checkin_scheduled',
        'checkin_cancelled',
        'checkin_confirmed',
        'checkin_move_requested',
        'checkin_booked',
        'checkin_cancelled_by_athlete',
        'package_payment_upcoming',
        'package_payment_due',
        'athlete_package_payment_due',
        'athlete_package_payment_claimed',
        'package_payment_claim_declined',
        'package_payment_recorded',
        'message_report_outcome',
        'message_removed',
        'org_membership_invited',
        'pain_flag_cleared'
      )
    );

-- FULL-UI-20 factual status, support and error-reporting.
-- Every row stores only an explicit, narrow allowlist of caller-supplied
-- context (never a raw error payload, stack trace, header set, cookie or
-- token - that redaction happens in the service layer before this INSERT
-- is ever built). status starts at 'submitted' and only ever changes
-- through direct operator action on this table; the product client never
-- writes 'acknowledged' or 'closed' itself.
CREATE TABLE IF NOT EXISTS product_support_requests (
  correlation_id   TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  route_hash       TEXT NOT NULL,
  occurred_at      TIMESTAMPTZ NOT NULL,
  description      TEXT NOT NULL
    CHECK (
      char_length(description) BETWEEN 1 AND 4000
    ),
  browser_context  JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (
      jsonb_typeof(browser_context) = 'object'
    ),
  failure_context  JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (
      jsonb_typeof(failure_context) = 'object'
    ),
  status           TEXT NOT NULL DEFAULT 'submitted'
    CHECK (
      status IN ('submitted', 'acknowledged', 'closed')
    ),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  idx_product_support_requests_user_created
ON product_support_requests (
  user_id,
  created_at DESC
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'product_support_requests_set_updated_at'
  ) THEN
    CREATE TRIGGER product_support_requests_set_updated_at
    BEFORE UPDATE ON product_support_requests
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
  END IF;
END;
$$;

-- FULL-UI-21 founder/admin operations.
-- Deliberately a wholly separate identity/session surface from
-- product_accounts/product_auth_sessions - a founder/admin account is
-- never an athlete/coach actor_type, is never created through the public
-- /account/register route, and its session cookie is never the same
-- cookie an athlete or coach session uses. This keeps "an admin action can
-- never flow into engine/relationship/session truth" true by physical
-- separation rather than by policing every call site.
CREATE TABLE IF NOT EXISTS product_admin_accounts (
  user_id          TEXT PRIMARY KEY,
  email_canonical  TEXT NOT NULL UNIQUE,
  display_name     TEXT NOT NULL,
  password_salt    TEXT NOT NULL,
  password_hash    TEXT NOT NULL,
  account_state    TEXT NOT NULL DEFAULT 'active'
    CHECK (
      account_state IN ('active', 'suspended')
    ),
  failed_sign_in_count INTEGER NOT NULL DEFAULT 0,
  locked_until     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'product_admin_accounts_set_updated_at'
  ) THEN
    CREATE TRIGGER product_admin_accounts_set_updated_at
    BEFORE UPDATE ON product_admin_accounts
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS product_admin_sessions (
  session_hash  TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL
    REFERENCES product_admin_accounts(user_id)
    ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS
  idx_product_admin_sessions_user
ON product_admin_sessions (
  user_id,
  expires_at DESC
);

-- A marker table, not a column on product_accounts - lower blast radius,
-- and it makes "which accounts are test accounts" its own explicit,
-- append-and-remove record rather than a silent flag threaded through the
-- athlete/coach account model.
CREATE TABLE IF NOT EXISTS product_test_accounts (
  user_id                  TEXT PRIMARY KEY
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  marked_by_admin_user_id  TEXT NOT NULL
    REFERENCES product_admin_accounts(user_id),
  reason                   TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Immutable operational audit trail. Append-only by design - no
-- updated_at, no in-place edits. One row per confirmed admin action, with
-- an explicit before/after factual state and a caller-supplied correlation
-- id so a duplicate submission (e.g. a double-click) replays rather than
-- creating a second audit record for the same action.
CREATE TABLE IF NOT EXISTS product_admin_audit_records (
  audit_record_id      TEXT PRIMARY KEY,
  actor_user_id         TEXT NOT NULL
    REFERENCES product_admin_accounts(user_id),
  action_type           TEXT NOT NULL
    CHECK (
      action_type IN (
        'account_state_change',
        'test_account_marked',
        'test_account_unmarked',
        'support_request_status_change',
        'org_owner_support_request_status_change',
        'data_deletion_executed'
      )
    ),
  target_record_type    TEXT NOT NULL,
  target_record_id      TEXT NOT NULL,
  before_state          JSONB NOT NULL
    CHECK (
      jsonb_typeof(before_state) = 'object'
    ),
  after_state           JSONB NOT NULL
    CHECK (
      jsonb_typeof(after_state) = 'object'
    ),
  correlation_id        TEXT NOT NULL,
  record_sha256         TEXT NOT NULL
    CHECK (
      record_sha256 ~ '^[a-f0-9]{64}$'
    ),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (actor_user_id, correlation_id)
);

CREATE INDEX IF NOT EXISTS
  idx_product_admin_audit_records_target
ON product_admin_audit_records (
  target_record_type,
  target_record_id,
  created_at DESC
);

-- FULL-UI-95 migration for environments that already applied the original
-- product_admin_audit_records shape (before org_owner_support_request_
-- status_change was added to action_type's allowed set).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.constraint_column_usage
    WHERE table_name = 'product_admin_audit_records'
      AND constraint_name = 'product_admin_audit_records_action_type_check'
  ) THEN
    ALTER TABLE product_admin_audit_records
      DROP CONSTRAINT product_admin_audit_records_action_type_check;
    ALTER TABLE product_admin_audit_records
      ADD CONSTRAINT product_admin_audit_records_action_type_check
      CHECK (
        action_type IN (
          'account_state_change',
          'test_account_marked',
          'test_account_unmarked',
          'support_request_status_change',
          'org_owner_support_request_status_change'
        )
      ) NOT VALID;
  END IF;
END;
$$;

-- Organisation/team billing and roster shell (commercial expansion, part B).
-- An org owner is a wholly separate identity/session surface from
-- product_accounts and product_admin_accounts, mirroring the same physical-
-- separation pattern proven for founder/admin accounts. None of these
-- tables carry an athlete_user_id column, a session_id column, or an FK
-- into beta_product_records - an org owner has no schema path to any
-- athlete-scoped data, by construction, not by policy. The actual coach-
-- athlete relationship model is entirely untouched by this expansion; an
-- org only groups EXISTING coach accounts under shared billing/roster
-- management.
CREATE TABLE IF NOT EXISTS product_org_owner_accounts (
  user_id          TEXT PRIMARY KEY,
  email_canonical  TEXT NOT NULL UNIQUE,
  display_name     TEXT NOT NULL,
  password_salt    TEXT NOT NULL,
  password_hash    TEXT NOT NULL,
  account_state    TEXT NOT NULL DEFAULT 'active'
    CHECK (
      account_state IN ('active', 'suspended', 'closed')
    ),
  failed_sign_in_count INTEGER NOT NULL DEFAULT 0,
  locked_until     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The Terms of Service version a gym/organisation owner accepted at sign-up
-- (public/app/legal/terms.html), and when. Null for accounts created before
-- acceptance was recorded.
ALTER TABLE product_org_owner_accounts ADD COLUMN IF NOT EXISTS accepted_terms_version TEXT;
ALTER TABLE product_org_owner_accounts ADD COLUMN IF NOT EXISTS accepted_terms_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'product_org_owner_accounts_set_updated_at'
  ) THEN
    CREATE TRIGGER product_org_owner_accounts_set_updated_at
    BEFORE UPDATE ON product_org_owner_accounts
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS product_org_owner_sessions (
  session_hash  TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL
    REFERENCES product_org_owner_accounts(user_id)
    ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS
  idx_product_org_owner_sessions_user
ON product_org_owner_sessions (
  user_id,
  expires_at DESC
);

-- Org-owner self-service closure/GDPR data rights. Mirrors
-- product_account_closure_requests/data_export_requests/data_deletion_requests
-- exactly (same columns, same CHECK constraints), but FK'd to
-- product_org_owner_accounts instead of product_accounts - an org owner is
-- never a row in that table, by the same physical-separation design already
-- documented above.
CREATE TABLE IF NOT EXISTS org_owner_closure_requests (
  closure_request_id text PRIMARY KEY,
  user_id text NOT NULL
    REFERENCES product_org_owner_accounts(user_id)
    ON DELETE CASCADE,
  request_state text NOT NULL
    CHECK (
      request_state IN (
        'requested',
        'completed',
        'cancelled'
      )
    ),
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS
  org_owner_closure_requests_user_idx
ON org_owner_closure_requests(
  user_id,
  requested_at DESC
);

CREATE TABLE IF NOT EXISTS org_owner_data_export_requests (
  export_request_id text PRIMARY KEY,
  user_id text NOT NULL
    REFERENCES product_org_owner_accounts(user_id)
    ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (
      status IN (
        'pending',
        'ready',
        'expired',
        'failed'
      )
    ),
  requested_at timestamptz NOT NULL DEFAULT now(),
  ready_at timestamptz,
  expires_at timestamptz,
  export_payload jsonb,
  export_payload_hash text,
  included_category_counts jsonb,
  downloaded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  org_owner_data_export_requests_user_idx
ON org_owner_data_export_requests(
  user_id,
  requested_at DESC
);

CREATE TABLE IF NOT EXISTS org_owner_data_deletion_requests (
  deletion_request_id text PRIMARY KEY,
  user_id text NOT NULL
    REFERENCES product_org_owner_accounts(user_id)
    ON DELETE CASCADE,
  reason_code text NOT NULL,
  queue_status text NOT NULL DEFAULT 'queued_for_review',
  request_hash text NOT NULL,
  retained_records jsonb NOT NULL DEFAULT '[]'::jsonb,
  retention_boundary jsonb NOT NULL,
  client_request_id text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_request_id)
);

CREATE INDEX IF NOT EXISTS
  org_owner_data_deletion_requests_user_idx
ON org_owner_data_deletion_requests(
  user_id,
  requested_at DESC
);

-- FULL-UI-95 org-owner support/error-reporting parity - mirrors
-- product_support_requests's exact shape (FULL-UI-20), but FK'd to
-- product_org_owner_accounts instead of product_accounts, matching every
-- other org_owner_* parity table above (never a shared/reused FK target).
CREATE TABLE IF NOT EXISTS org_owner_support_requests (
  correlation_id   TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL
    REFERENCES product_org_owner_accounts(user_id)
    ON DELETE CASCADE,
  route_hash       TEXT NOT NULL,
  occurred_at      TIMESTAMPTZ NOT NULL,
  description      TEXT NOT NULL
    CHECK (
      char_length(description) BETWEEN 1 AND 4000
    ),
  browser_context  JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (
      jsonb_typeof(browser_context) = 'object'
    ),
  failure_context  JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (
      jsonb_typeof(failure_context) = 'object'
    ),
  status           TEXT NOT NULL DEFAULT 'submitted'
    CHECK (
      status IN ('submitted', 'acknowledged', 'closed')
    ),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  idx_org_owner_support_requests_user_created
ON org_owner_support_requests (
  user_id,
  created_at DESC
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'org_owner_support_requests_set_updated_at'
  ) THEN
    CREATE TRIGGER org_owner_support_requests_set_updated_at
    BEFORE UPDATE ON org_owner_support_requests
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS product_organisations (
  org_id        TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL
    REFERENCES product_org_owner_accounts(user_id),
  org_name      TEXT NOT NULL,
  org_state     TEXT NOT NULL DEFAULT 'active'
    CHECK (
      org_state IN ('active', 'suspended', 'closed')
    ),
  -- Real, per-org seat allowance (part B.3, seat-entitlement billing) - set
  -- at creation from the controlled-launch default and changed only
  -- through an explicit, audited seat_plan_changed action. Unlike the
  -- single-coach commercial config (env-var only, one global limit), each
  -- org carries its own persisted limit.
  seat_limit    INTEGER
    CHECK (
      seat_limit IS NULL OR seat_limit > 0
    ),
  -- Part C, org-owner athlete visibility - declared once at creation and
  -- immutable afterward (by design: this makes silent widening of an
  -- already-joined coach's exposure structurally impossible rather than
  -- policed). 'individual' (default) exposes aggregate athlete counts per
  -- coach only, never an athlete_user_id or name - for gyms billing
  -- independent coaches. 'shared' exposes a real per-coach athlete roster -
  -- for teams/units where the org owner already is the coaching authority.
  visibility_mode TEXT NOT NULL DEFAULT 'individual'
    CHECK (
      visibility_mode IN ('individual', 'shared')
    ),
  -- Slice 3 of the sport-declaration redesign - purely informational team
  -- sport, independent of any athlete's own declared activity/position.
  -- Nullable/no-default/no-backfill (mirrors seat_limit's own pattern
  -- above, not visibility_mode's): existing/pre-migration orgs simply have
  -- no declared sport; "required" is enforced at the application level for
  -- new org creation only. The literal list is hand-synced with
  -- V1_ACTIVITY_IDS (shared/v1-boundary/v1ActivityRegistry.mjs) - SQL
  -- can't reference the JS constant, same limitation visibility_mode's own
  -- CHECK already lives with.
  activity_id   TEXT
    CHECK (
      activity_id IS NULL OR activity_id IN (
        'powerlifting', 'general_strength', 'rugby_union', 'strongman',
        'football_soccer', 'netball', 'basketball',
        'rugby_sevens', 'field_hockey', 'ice_hockey', 'volleyball',
        'cricket', 'american_football', 'athletics', 'swimming',
        'olympic_weightlifting', 'cycling', 'rowing', 'kayaking',
        'boxing', 'wrestling', 'judo', 'brazilian_jiu_jitsu',
        'muay_thai', 'mma', 'tennis', 'triathlon', 'rugby_league',
        'street_lifting', 'grip_sport'
      )
    ),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Migration for environments that already applied the original B.1
-- product_organisations shape (no seat_limit column) before this fix
-- landed.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_name = 'product_organisations'
      AND column_name = 'seat_limit'
  ) THEN
    ALTER TABLE product_organisations ADD COLUMN seat_limit INTEGER;
    ALTER TABLE product_organisations
      ADD CONSTRAINT product_organisations_seat_limit_check
      CHECK (seat_limit IS NULL OR seat_limit > 0);
  END IF;
END;
$$;

-- Migration for environments that already applied the product_organisations
-- shape from before Part C (no visibility_mode column).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_name = 'product_organisations'
      AND column_name = 'visibility_mode'
  ) THEN
    ALTER TABLE product_organisations
      ADD COLUMN visibility_mode TEXT NOT NULL DEFAULT 'individual';
    ALTER TABLE product_organisations
      ADD CONSTRAINT product_organisations_visibility_mode_check
      CHECK (visibility_mode IN ('individual', 'shared'));
  END IF;
END;
$$;

-- Migration for environments that already applied the product_organisations
-- shape from before slice 3 of the sport-declaration redesign (no
-- activity_id column).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_name = 'product_organisations'
      AND column_name = 'activity_id'
  ) THEN
    ALTER TABLE product_organisations ADD COLUMN activity_id TEXT;
    ALTER TABLE product_organisations
      ADD CONSTRAINT product_organisations_activity_id_check
      CHECK (
        activity_id IS NULL OR activity_id IN (
          'powerlifting', 'general_strength', 'rugby_union', 'strongman',
          'football_soccer', 'netball', 'basketball',
          'rugby_sevens', 'field_hockey', 'ice_hockey', 'volleyball',
          'cricket', 'american_football', 'athletics', 'swimming',
          'olympic_weightlifting', 'cycling', 'rowing', 'kayaking',
          'boxing', 'wrestling', 'judo', 'brazilian_jiu_jitsu',
          'muay_thai', 'mma', 'tennis', 'triathlon', 'rugby_league',
          'street_lifting', 'grip_sport'
        )
      ) NOT VALID;
  END IF;
END;
$$;

-- product_organisations_activity_id_check_sync
-- Replay-safe: re-create the team-sport CHECK so a database created before an
-- activity was added (the column, and its CHECK, already existed, so the block
-- above did not run) accepts every current V1_ACTIVITY_IDS sport.
ALTER TABLE product_organisations
  DROP CONSTRAINT IF EXISTS product_organisations_activity_id_check;

-- HYROX and CrossFit were removed from the app (2026-12-22: both are registered
-- trade marks). A gym saved with either goes back to
-- no declared sport, or the CHECK below would refuse the row and stop a deploy.
UPDATE product_organisations SET activity_id = NULL WHERE activity_id IN ('hyrox', 'crossfit');

ALTER TABLE product_organisations
  ADD CONSTRAINT product_organisations_activity_id_check
    CHECK (
      activity_id IS NULL OR activity_id IN (
        'powerlifting', 'general_strength', 'rugby_union', 'strongman',
        'football_soccer', 'netball', 'basketball',
        'rugby_sevens', 'field_hockey', 'ice_hockey', 'volleyball',
        'cricket', 'american_football', 'athletics', 'swimming',
        'olympic_weightlifting', 'cycling', 'rowing', 'kayaking',
        'boxing', 'wrestling', 'judo', 'brazilian_jiu_jitsu',
        'muay_thai', 'mma', 'tennis', 'triathlon', 'rugby_league',
        'street_lifting', 'grip_sport'
      )
    );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'product_organisations_set_updated_at'
  ) THEN
    CREATE TRIGGER product_organisations_set_updated_at
    BEFORE UPDATE ON product_organisations
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS
  idx_product_organisations_owner
ON product_organisations (
  owner_user_id
);

-- Roster membership: which EXISTING coach accounts belong to which org.
-- No athlete_user_id anywhere in this table on purpose - membership is a
-- billing/roster fact only, never a data-visibility grant.
CREATE TABLE IF NOT EXISTS product_org_coach_memberships (
  membership_id     TEXT PRIMARY KEY,
  org_id            TEXT NOT NULL
    REFERENCES product_organisations(org_id)
    ON DELETE CASCADE,
  coach_user_id     TEXT NOT NULL
    REFERENCES product_accounts(user_id),
  membership_status TEXT NOT NULL DEFAULT 'invited'
    CHECK (
      membership_status IN ('invited', 'active', 'removed')
    ),
  invited_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at      TIMESTAMPTZ,
  removed_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (org_id, coach_user_id)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'product_org_coach_memberships_set_updated_at'
  ) THEN
    CREATE TRIGGER product_org_coach_memberships_set_updated_at
    BEFORE UPDATE ON product_org_coach_memberships
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS
  idx_product_org_coach_memberships_coach
ON product_org_coach_memberships (
  coach_user_id,
  membership_status
);

-- Immutable operational audit trail for org billing/roster actions,
-- mirroring product_admin_audit_records's shape (append-only, correlation-
-- id deduped, explicit before/after factual state). Unlike the admin audit
-- table, the actor here can be EITHER the org owner (create/invite/remove/
-- billing) OR the invited coach acting on their own membership (accept/
-- leave) - mirroring the coach-athlete relationship ledger's symmetric
-- self-service pattern. actor_user_id therefore carries no single-table FK
-- (same reasoning as beta_product_records.actor_user_id); actor_role
-- records which identity surface the id belongs to.
CREATE TABLE IF NOT EXISTS product_org_audit_records (
  audit_record_id  TEXT PRIMARY KEY,
  org_id           TEXT NOT NULL
    REFERENCES product_organisations(org_id),
  actor_user_id    TEXT NOT NULL,
  actor_role       TEXT NOT NULL
    CHECK (
      actor_role IN ('org_owner', 'coach')
    ),
  action_type      TEXT NOT NULL
    CHECK (
      action_type IN (
        'org_created',
        'coach_invited',
        'coach_membership_activated',
        'coach_membership_removed',
        'coach_membership_left',
        'seat_plan_changed',
        'athlete_position_overridden'
      )
    ),
  before_state     JSONB NOT NULL
    CHECK (
      jsonb_typeof(before_state) = 'object'
    ),
  after_state      JSONB NOT NULL
    CHECK (
      jsonb_typeof(after_state) = 'object'
    ),
  correlation_id   TEXT NOT NULL,
  record_sha256    TEXT NOT NULL
    CHECK (
      record_sha256 ~ '^[a-f0-9]{64}$'
    ),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (actor_user_id, correlation_id)
);

CREATE INDEX IF NOT EXISTS
  idx_product_org_audit_records_org
ON product_org_audit_records (
  org_id,
  created_at DESC
);

-- Migration for environments that already applied the original B.1
-- product_org_audit_records shape (org-owner-only actor FK, no coach-
-- initiated actions in the action_type enum) before this fix landed.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE table_name = 'product_org_audit_records'
      AND constraint_name = 'product_org_audit_records_actor_user_id_fkey'
  ) THEN
    ALTER TABLE product_org_audit_records
      DROP CONSTRAINT product_org_audit_records_actor_user_id_fkey;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_name = 'product_org_audit_records'
      AND column_name = 'actor_role'
  ) THEN
    ALTER TABLE product_org_audit_records
      ADD COLUMN actor_role TEXT;
    UPDATE product_org_audit_records SET actor_role = 'org_owner' WHERE actor_role IS NULL;
    ALTER TABLE product_org_audit_records
      ALTER COLUMN actor_role SET NOT NULL;
    ALTER TABLE product_org_audit_records
      ADD CONSTRAINT product_org_audit_records_actor_role_check
      CHECK (actor_role IN ('org_owner', 'coach'));
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.constraint_column_usage
    WHERE table_name = 'product_org_audit_records'
      AND constraint_name = 'product_org_audit_records_action_type_check'
  ) THEN
    ALTER TABLE product_org_audit_records
      DROP CONSTRAINT product_org_audit_records_action_type_check;
    ALTER TABLE product_org_audit_records
      ADD CONSTRAINT product_org_audit_records_action_type_check
      CHECK (
        action_type IN (
          'org_created',
          'coach_invited',
          'coach_membership_activated',
          'coach_membership_removed',
          'coach_membership_left',
          'seat_plan_changed',
          'athlete_position_overridden'
        )
      ) NOT VALID;
  END IF;
END;
$$;

-- Migration for environments that already applied product_org_audit_records
-- before slice 3 of the sport-declaration redesign (action_type enum
-- missing 'athlete_position_overridden'). Runs unconditionally (the block
-- above only fires once, the first time the actor_role column is added) so
-- every subsequent schema apply keeps the constraint's value list current.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.constraint_column_usage
    WHERE table_name = 'product_org_audit_records'
      AND constraint_name = 'product_org_audit_records_action_type_check'
  ) THEN
    ALTER TABLE product_org_audit_records
      DROP CONSTRAINT product_org_audit_records_action_type_check;
    ALTER TABLE product_org_audit_records
      ADD CONSTRAINT product_org_audit_records_action_type_check
      CHECK (
        action_type IN (
          'org_created',
          'coach_invited',
          'coach_membership_activated',
          'coach_membership_removed',
          'coach_membership_left',
          'seat_plan_changed',
          'athlete_position_overridden'
        )
      ) NOT VALID;
  END IF;
END;
$$;

-- Part D - messaging. thread_type discriminates between coach_athlete
-- threads (a coach and their currently-accepted athlete), org_owner_coach
-- threads (an org owner and an active-member coach of their org), and
-- org_owner_athlete threads (part D.4 - an org owner and an athlete
-- currently coached by one of that org's active coaches, gated by the
-- org's visibility_mode = 'shared' - see org_athlete_messaging_service.ts).
-- Exactly one shape of {coach_user_id, athlete_user_id, org_id} is
-- populated per row, enforced by the CHECK below.
CREATE TABLE IF NOT EXISTS product_message_threads (
  thread_id        TEXT PRIMARY KEY,
  thread_type      TEXT NOT NULL
    CHECK (
      thread_type IN ('coach_athlete', 'org_owner_coach', 'org_owner_athlete')
    ),
  coach_user_id    TEXT
    REFERENCES product_accounts(user_id),
  athlete_user_id  TEXT
    REFERENCES product_accounts(user_id),
  org_id           TEXT
    REFERENCES product_organisations(org_id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (thread_type = 'coach_athlete' AND coach_user_id IS NOT NULL AND athlete_user_id IS NOT NULL AND org_id IS NULL)
    OR
    (thread_type = 'org_owner_coach' AND coach_user_id IS NOT NULL AND org_id IS NOT NULL AND athlete_user_id IS NULL)
    OR
    (thread_type = 'org_owner_athlete' AND coach_user_id IS NULL AND org_id IS NOT NULL AND athlete_user_id IS NOT NULL)
  )
);

-- A plain multi-column UNIQUE would not work here - NULL <> NULL in
-- Postgres, so it would silently allow duplicate org_owner_coach/
-- org_owner_athlete threads (their unused id column is always NULL).
-- Partial unique indexes, scoped per thread_type, are the correct
-- construct.
CREATE UNIQUE INDEX IF NOT EXISTS
  idx_product_message_threads_coach_athlete_unique
ON product_message_threads (coach_user_id, athlete_user_id)
WHERE thread_type = 'coach_athlete';

CREATE UNIQUE INDEX IF NOT EXISTS
  idx_product_message_threads_org_owner_coach_unique
ON product_message_threads (org_id, coach_user_id)
WHERE thread_type = 'org_owner_coach';

CREATE UNIQUE INDEX IF NOT EXISTS
  idx_product_message_threads_org_owner_athlete_unique
ON product_message_threads (org_id, athlete_user_id)
WHERE thread_type = 'org_owner_athlete';

-- Migration for environments that already applied product_message_threads
-- before org_owner_athlete threads (Part D.4) landed. coach_user_id must
-- become nullable before the widened shape CHECK is installed, since the
-- new thread type requires it to be NULL.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.check_constraints
    WHERE constraint_name = 'product_message_threads_thread_type_check'
      AND check_clause LIKE '%org_owner_athlete%'
  ) THEN
    ALTER TABLE product_message_threads ALTER COLUMN coach_user_id DROP NOT NULL;

    ALTER TABLE product_message_threads DROP CONSTRAINT IF EXISTS product_message_threads_thread_type_check;
    ALTER TABLE product_message_threads
      ADD CONSTRAINT product_message_threads_thread_type_check
      CHECK (thread_type IN ('coach_athlete', 'org_owner_coach', 'org_owner_athlete'));

    ALTER TABLE product_message_threads DROP CONSTRAINT IF EXISTS product_message_threads_check;
    ALTER TABLE product_message_threads
      ADD CONSTRAINT product_message_threads_shape_check
      CHECK (
        (thread_type = 'coach_athlete' AND coach_user_id IS NOT NULL AND athlete_user_id IS NOT NULL AND org_id IS NULL)
        OR
        (thread_type = 'org_owner_coach' AND coach_user_id IS NOT NULL AND org_id IS NOT NULL AND athlete_user_id IS NULL)
        OR
        (thread_type = 'org_owner_athlete' AND coach_user_id IS NULL AND org_id IS NOT NULL AND athlete_user_id IS NOT NULL)
      );
  END IF;
END;
$$;

-- Coach-athlete unread tracking. Each side's own last-read marker is
-- null until that side has ever opened the thread; unread count for a
-- viewer is a live COUNT of the peer's messages with created_at after
-- their own marker, never a stored/cached number - re-derived on every
-- read, the same "never a stale cache" posture used throughout this
-- codebase. Originally scoped to coach_athlete threads only;
-- owner_last_read_at (below) extends the same pattern to org_owner_coach
-- and org_owner_athlete threads, reusing these same coach_last_read_at/
-- athlete_last_read_at columns for the coach/athlete side of each -
-- exactly the same column-reuse-across-thread-type convention this
-- table's own coach_user_id/athlete_user_id columns already use.
ALTER TABLE product_message_threads
  ADD COLUMN IF NOT EXISTS coach_last_read_at TIMESTAMPTZ;

ALTER TABLE product_message_threads
  ADD COLUMN IF NOT EXISTS athlete_last_read_at TIMESTAMPTZ;

-- The org owner's own last-read marker - shared across both
-- org_owner_coach and org_owner_athlete threads (the owner is always the
-- opposite party in each), mirroring the two columns above.
ALTER TABLE product_message_threads
  ADD COLUMN IF NOT EXISTS owner_last_read_at TIMESTAMPTZ;

-- No length bound exists on product_coach_notes.note_text (this
-- codebase's only prior free-text precedent) - messages are much
-- higher-frequency, so a deliberate cap is added here rather than
-- blindly copying the unbounded precedent.
--
-- Part D.3 - photo/video attachments. body_text becomes an optional
-- caption when an attachment is present (still bounded/non-blank when
-- it IS present), never both absent. The four core attachment columns
-- are all-NULL or all-NOT-NULL together (no state where only some are
-- set); the thumbnail key is video-only, and nullable even then - a
-- failed poster extraction (message_attachment_storage.ts) is a valid,
-- storable outcome, never a reason to fail the send.
CREATE TABLE IF NOT EXISTS product_messages (
  message_id         TEXT PRIMARY KEY,
  thread_id          TEXT NOT NULL
    REFERENCES product_message_threads(thread_id)
    ON DELETE CASCADE,
  sender_user_id     TEXT NOT NULL,
  sender_role        TEXT NOT NULL
    CHECK (
      sender_role IN ('coach', 'athlete', 'org_owner')
    ),
  body_text          TEXT
    CHECK (
      (body_text IS NULL AND attachment_media_type IS NOT NULL)
      OR
      (body_text IS NOT NULL AND char_length(btrim(body_text)) BETWEEN 1 AND 4000)
    ),
  attachment_media_type             TEXT
    CHECK (
      attachment_media_type IS NULL OR attachment_media_type IN ('image', 'video')
    ),
  attachment_mime_type              TEXT,
  attachment_byte_size              INTEGER
    CHECK (
      attachment_byte_size IS NULL OR attachment_byte_size > 0
    ),
  attachment_storage_key            TEXT,
  attachment_thumbnail_storage_key  TEXT,
  client_request_id  TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (thread_id, sender_user_id, client_request_id),

  CHECK (
    (
      attachment_media_type IS NULL
      AND attachment_mime_type IS NULL
      AND attachment_byte_size IS NULL
      AND attachment_storage_key IS NULL
    )
    OR
    (
      attachment_media_type IS NOT NULL
      AND attachment_mime_type IS NOT NULL
      AND attachment_byte_size IS NOT NULL
      AND attachment_storage_key IS NOT NULL
    )
  ),
  CHECK (
    attachment_thumbnail_storage_key IS NULL OR attachment_media_type = 'video'
  )
);

CREATE INDEX IF NOT EXISTS
  idx_product_messages_thread
ON product_messages (
  thread_id,
  created_at ASC
);

-- Message safety (Online Safety Act 2023; Terms of Service clause 10):
-- blocking, reporting, and removal or restriction by Kolosseum.
-- message_safety_service.ts.
--
-- A removed message stays in the thread as a placeholder ("removed by
-- Kolosseum") for both people; its text and attachment are no longer
-- served. The report keeps a snapshot of what was reported.
ALTER TABLE product_messages ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;
ALTER TABLE product_messages ADD COLUMN IF NOT EXISTS removed_reason TEXT;

-- Who has blocked whom. Either side may be a coach or athlete account or an
-- organisation owner (product_org_owner_accounts), so neither column has a
-- foreign key; account erasure (gdpr_erasure_service.ts) deletes the rows.
CREATE TABLE IF NOT EXISTS product_user_blocks (
  blocker_user_id  TEXT NOT NULL,
  blocked_user_id  TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_user_id, blocked_user_id),
  CHECK (blocker_user_id <> blocked_user_id)
);

CREATE INDEX IF NOT EXISTS
  idx_product_user_blocks_blocked
ON product_user_blocks (blocked_user_id);

-- Organisation owners can block too: drop the original coach/athlete-only
-- foreign key where it was already created.
ALTER TABLE product_user_blocks
  DROP CONSTRAINT IF EXISTS product_user_blocks_blocker_user_id_fkey;

-- A report of one message by someone who received it. message_snapshot keeps
-- what was reported (text, attachment details, when, who sent it), so a
-- later edit or removal can't change the evidence. Decided once, by an
-- admin: dismissed, removed, or removed and the sender restricted. The
-- reporter may be a coach, an athlete or an organisation owner (no foreign
-- key; erasure deletes the rows).
CREATE TABLE IF NOT EXISTS product_message_reports (
  report_id         TEXT PRIMARY KEY,
  message_id        TEXT NOT NULL,
  thread_id         TEXT NOT NULL,
  reporter_user_id  TEXT NOT NULL,
  reported_user_id  TEXT NOT NULL,
  reason            TEXT NOT NULL
    CHECK (
      reason IN ('abuse', 'threat', 'sexual', 'spam', 'illegal', 'other')
    ),
  note              TEXT
    CHECK (note IS NULL OR char_length(note) <= 1000),
  message_snapshot  JSONB NOT NULL,
  status            TEXT NOT NULL DEFAULT 'open'
    CHECK (
      status IN ('open', 'dismissed', 'removed', 'removed_and_restricted')
    ),
  decision_note     TEXT
    CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  decided_by        TEXT,
  decided_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (message_id, reporter_user_id),
  CHECK ((status = 'open') = (decided_at IS NULL))
);

CREATE INDEX IF NOT EXISTS
  idx_product_message_reports_open
ON product_message_reports (status, created_at);

ALTER TABLE product_message_reports
  DROP CONSTRAINT IF EXISTS product_message_reports_reporter_user_id_fkey;

-- People Kolosseum has stopped from sending messages, after a report.
-- Lifted by deleting the row.
CREATE TABLE IF NOT EXISTS product_messaging_restrictions (
  user_id          TEXT PRIMARY KEY,
  report_id        TEXT,
  reason           TEXT NOT NULL
    CHECK (char_length(reason) BETWEEN 1 AND 1000),
  restricted_by    TEXT NOT NULL,
  restricted_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Migration for environments that already applied product_messages before
-- attachment support (Part D.3) landed. Attachment columns must be added
-- BEFORE the body_text CHECK is replaced, since the new CHECK references
-- attachment_media_type.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'product_messages' AND column_name = 'attachment_media_type'
  ) THEN
    ALTER TABLE product_messages ADD COLUMN attachment_media_type TEXT;
    ALTER TABLE product_messages ADD COLUMN attachment_mime_type TEXT;
    ALTER TABLE product_messages ADD COLUMN attachment_byte_size INTEGER;
    ALTER TABLE product_messages ADD COLUMN attachment_storage_key TEXT;
    ALTER TABLE product_messages ADD COLUMN attachment_thumbnail_storage_key TEXT;

    ALTER TABLE product_messages
      ADD CONSTRAINT product_messages_attachment_media_type_check
      CHECK (attachment_media_type IS NULL OR attachment_media_type IN ('image', 'video'));

    ALTER TABLE product_messages
      ADD CONSTRAINT product_messages_attachment_byte_size_check
      CHECK (attachment_byte_size IS NULL OR attachment_byte_size > 0);

    ALTER TABLE product_messages
      ADD CONSTRAINT product_messages_attachment_columns_consistency_check
      CHECK (
        (attachment_media_type IS NULL AND attachment_mime_type IS NULL
          AND attachment_byte_size IS NULL AND attachment_storage_key IS NULL)
        OR
        (attachment_media_type IS NOT NULL AND attachment_mime_type IS NOT NULL
          AND attachment_byte_size IS NOT NULL AND attachment_storage_key IS NOT NULL)
      );

    ALTER TABLE product_messages
      ADD CONSTRAINT product_messages_attachment_thumbnail_video_only_check
      CHECK (attachment_thumbnail_storage_key IS NULL OR attachment_media_type = 'video');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.constraint_column_usage
    WHERE table_name = 'product_messages'
      AND constraint_name = 'product_messages_body_text_check'
  ) THEN
    ALTER TABLE product_messages DROP CONSTRAINT product_messages_body_text_check;
    ALTER TABLE product_messages ALTER COLUMN body_text DROP NOT NULL;
    ALTER TABLE product_messages
      ADD CONSTRAINT product_messages_body_text_check
      CHECK (
        (body_text IS NULL AND attachment_media_type IS NOT NULL)
        OR
        (body_text IS NOT NULL AND char_length(btrim(body_text)) BETWEEN 1 AND 4000)
      );
  END IF;
END;
$$;

-- FULL-UI-32 VIDEO FEEDBACK
-- Athlete-recorded, per-exercise form-check videos and the coach's text
-- reply. A genuinely new grain from product_coach_notes/session review:
-- those are keyed by session_id + a synthetic per-session artefact_id
-- only, with nothing finer-grained than "this session" - work_item_id
-- here is the specific exercise within the session the video is for
-- (same id the athlete-side "today" plan and session-execution client
-- already use, see beta18_programme_template_service.ts and app.js
-- currentFocusExerciseId). Video-only (no photo variant), so unlike
-- product_messages there is no attachment_media_type discriminator
-- column. exercise_label is an immutable snapshot captured at upload
-- time so the coach queue never has to re-derive it from programme
-- state later.
CREATE TABLE IF NOT EXISTS product_video_submissions (
  submission_id                     TEXT PRIMARY KEY,
  athlete_user_id                   TEXT NOT NULL,
  coach_user_id                     TEXT NOT NULL,
  relationship_id                   TEXT NOT NULL,
  session_id                        TEXT NOT NULL,
  work_item_id                      TEXT NOT NULL,
  exercise_label                    TEXT NOT NULL
    CHECK (
      char_length(btrim(exercise_label)) BETWEEN 1 AND 200
    ),
  caption                           TEXT
    CHECK (
      caption IS NULL OR char_length(btrim(caption)) BETWEEN 1 AND 4000
    ),
  attachment_mime_type               TEXT NOT NULL,
  attachment_byte_size               INTEGER NOT NULL
    CHECK (
      attachment_byte_size > 0
    ),
  attachment_storage_key             TEXT NOT NULL,
  attachment_thumbnail_storage_key   TEXT,
  review_status                     TEXT NOT NULL DEFAULT 'pending'
    CHECK (
      review_status IN ('pending', 'reviewed')
    ),
  reviewed_at                       TIMESTAMPTZ,
  client_request_id                 TEXT NOT NULL,
  created_at                        TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (athlete_user_id, client_request_id),

  CHECK (
    (review_status = 'pending' AND reviewed_at IS NULL)
    OR
    (review_status = 'reviewed' AND reviewed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS
  idx_product_video_submissions_coach_queue
ON product_video_submissions (
  coach_user_id,
  review_status,
  created_at ASC
);

CREATE INDEX IF NOT EXISTS
  idx_product_video_submissions_athlete_session
ON product_video_submissions (
  athlete_user_id,
  session_id,
  created_at ASC
);

-- Append-only, immutable coach feedback - mirrors product_coach_notes.
-- Writing the first feedback row for a submission is what flips that
-- submission's review_status to 'reviewed' (video_feedback_service.ts),
-- never a second write path against product_video_submissions itself.
CREATE TABLE IF NOT EXISTS product_video_submission_feedback (
  feedback_id      TEXT PRIMARY KEY,
  submission_id    TEXT NOT NULL
    REFERENCES product_video_submissions(submission_id)
    ON DELETE CASCADE,
  coach_user_id    TEXT NOT NULL,
  feedback_text    TEXT NOT NULL
    CHECK (
      char_length(btrim(feedback_text)) BETWEEN 1 AND 4000
    ),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The moment the coach marked (time, joint points, angles shown), if any.
ALTER TABLE product_video_submission_feedback ADD COLUMN IF NOT EXISTS marked_frame JSONB;

CREATE INDEX IF NOT EXISTS
  idx_product_video_submission_feedback_submission
ON product_video_submission_feedback (
  submission_id,
  created_at ASC
);

-- Web Push: one row per browser/phone that turned notifications on
-- (web_push.ts, product_push_service.ts). The endpoint is unique - signing in
-- as someone else on the same phone moves it to them. last_pushed_at is the
-- created_at of the newest notification already sent, so each is pushed once.
CREATE TABLE IF NOT EXISTS product_push_subscriptions (
  endpoint         TEXT PRIMARY KEY
    CHECK (char_length(endpoint) BETWEEN 1 AND 2048),
  user_id          TEXT NOT NULL
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  p256dh           TEXT NOT NULL
    CHECK (char_length(p256dh) BETWEEN 1 AND 200),
  auth             TEXT NOT NULL
    CHECK (char_length(auth) BETWEEN 1 AND 100),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_pushed_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  idx_product_push_subscriptions_user
ON product_push_subscriptions (user_id);

-- Exercise demo videos (exercise_demo_video_service.ts): a coach's own demo
-- for an exercise (coach_user_id set - shown to them and their athletes) or
-- the platform default (coach_user_id NULL, set by an admin). A YouTube or
-- Vimeo video id, played through the provider's embed player.
CREATE TABLE IF NOT EXISTS product_exercise_demo_videos (
  demo_key        TEXT PRIMARY KEY,
  exercise_id     TEXT NOT NULL
    CHECK (char_length(exercise_id) BETWEEN 1 AND 200),
  coach_user_id   TEXT
    REFERENCES product_accounts(user_id)
    ON DELETE CASCADE,
  provider        TEXT NOT NULL
    CHECK (provider IN ('youtube', 'vimeo')),
  video_id        TEXT NOT NULL
    CHECK (char_length(video_id) BETWEEN 1 AND 20),
  set_by_user_id  TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  idx_product_exercise_demo_videos_exercise
ON product_exercise_demo_videos (exercise_id);

-- Exercise demo video uploads: a coach's own clip (provider 'upload',
-- video_id = the upload's id, files under var/exercise-demo-videos). The
-- table above already exists in databases created before uploads, so the
-- new columns and the widened checks are applied explicitly.
ALTER TABLE product_exercise_demo_videos ADD COLUMN IF NOT EXISTS storage_key TEXT;
ALTER TABLE product_exercise_demo_videos ADD COLUMN IF NOT EXISTS poster_key TEXT;

ALTER TABLE product_exercise_demo_videos
  DROP CONSTRAINT IF EXISTS product_exercise_demo_videos_provider_check;
ALTER TABLE product_exercise_demo_videos
  ADD CONSTRAINT product_exercise_demo_videos_provider_check
    CHECK (provider IN ('youtube', 'vimeo', 'upload'));

ALTER TABLE product_exercise_demo_videos
  DROP CONSTRAINT IF EXISTS product_exercise_demo_videos_video_id_check;
ALTER TABLE product_exercise_demo_videos
  ADD CONSTRAINT product_exercise_demo_videos_video_id_check
    CHECK (char_length(video_id) BETWEEN 1 AND 64);

-- GDPR erasure (gdpr_erasure_service.ts): an admin carrying out a reviewed
-- deletion request is audited as data_deletion_executed. Widens the existing
-- action_type check for databases created before it.
ALTER TABLE product_admin_audit_records
  DROP CONSTRAINT IF EXISTS product_admin_audit_records_action_type_check;
ALTER TABLE product_admin_audit_records
  ADD CONSTRAINT product_admin_audit_records_action_type_check
  CHECK (
    action_type IN (
      'account_state_change',
      'test_account_marked',
      'test_account_unmarked',
      'support_request_status_change',
      'org_owner_support_request_status_change',
      'data_deletion_executed'
    )
  );

-- Org-owner erasure (gdpr_erasure_service.ts): an erased owner's
-- organisation is handed to one of its active coaches, who takes it over
-- from their own signed-in coach account (org_handover_service.ts) - only
-- then does ownership move. NULL = no pending handover.
ALTER TABLE product_organisations
  ADD COLUMN IF NOT EXISTS handover_to_coach_user_id TEXT
    REFERENCES product_accounts(user_id)
    ON DELETE SET NULL;

-- A coach taking over an organisation is audited as org_ownership_handed_over.
ALTER TABLE product_org_audit_records
  DROP CONSTRAINT IF EXISTS product_org_audit_records_action_type_check;
ALTER TABLE product_org_audit_records
  ADD CONSTRAINT product_org_audit_records_action_type_check
  CHECK (
    action_type IN (
      'org_created',
      'coach_invited',
      'coach_membership_activated',
      'coach_membership_removed',
      'coach_membership_left',
      'seat_plan_changed',
      'athlete_position_overridden',
      'org_ownership_handed_over'
    )
  ) NOT VALID;

-- A head coach: one active coach of the organisation the owner names (an
-- owner who also coaches names their own coach account). In a team
-- ('shared') organisation they can open any of the team's athletes in full;
-- in a gym ('individual') organisation they see the organisation's
-- analysis on the owner's terms - averages for groups of 3 or more, never an
-- athlete. NULL = none. Designating and clearing are audited.
ALTER TABLE product_organisations
  ADD COLUMN IF NOT EXISTS head_coach_user_id TEXT
    REFERENCES product_accounts(user_id)
    ON DELETE SET NULL;

ALTER TABLE product_org_audit_records
  DROP CONSTRAINT IF EXISTS product_org_audit_records_action_type_check;
ALTER TABLE product_org_audit_records
  ADD CONSTRAINT product_org_audit_records_action_type_check
  CHECK (
    action_type IN (
      'org_created',
      'coach_invited',
      'coach_membership_activated',
      'coach_membership_removed',
      'coach_membership_left',
      'seat_plan_changed',
      'athlete_position_overridden',
      'org_ownership_handed_over',
      'head_coach_designated',
      'head_coach_cleared'
    )
  ) NOT VALID;

-- A medical lead: one active coach of a team ('shared') organisation the
-- owner names - the team's physio or doctor with a Kolosseum coach account.
-- They see and keep the injury log and medical stand-downs for every athlete
-- on the team, and nothing else of theirs (no programmes, no analysis).
-- NULL = none. Designating and clearing are audited.
ALTER TABLE product_organisations
  ADD COLUMN IF NOT EXISTS medical_lead_user_id TEXT
    REFERENCES product_accounts(user_id)
    ON DELETE SET NULL;

ALTER TABLE product_org_audit_records
  DROP CONSTRAINT IF EXISTS product_org_audit_records_action_type_check;
ALTER TABLE product_org_audit_records
  ADD CONSTRAINT product_org_audit_records_action_type_check
  CHECK (
    action_type IN (
      'org_created',
      'coach_invited',
      'coach_membership_activated',
      'coach_membership_removed',
      'coach_membership_left',
      'seat_plan_changed',
      'athlete_position_overridden',
      'org_ownership_handed_over',
      'head_coach_designated',
      'head_coach_cleared',
      'medical_lead_designated',
      'medical_lead_cleared'
    )
  );

-- Gym listings (gym_listing_service.ts): a gym ('individual') organisation's
-- free listing - its name, area and equipment - so athletes can choose it as
-- their gym. Athletes only find it once a platform admin approves it; the
-- gym sees how many athletes chose it, never who.
CREATE TABLE IF NOT EXISTS product_gym_listings (
  org_id              TEXT PRIMARY KEY
    REFERENCES product_organisations(org_id)
    ON DELETE CASCADE,
  display_name        TEXT NOT NULL
    CHECK (char_length(display_name) BETWEEN 1 AND 120),
  area                TEXT NOT NULL
    CHECK (char_length(area) BETWEEN 1 AND 120),
  equipment           JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(equipment) = 'array'),
  listing_status      TEXT NOT NULL DEFAULT 'pending'
    CHECK (listing_status IN ('pending', 'approved', 'rejected', 'hidden')),
  review_note         TEXT
    CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  reviewed_by_user_id TEXT,
  reviewed_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  idx_product_gym_listings_status
ON product_gym_listings (listing_status);

-- The gyms a coach works out of (coach_gym_service.ts). A gym on Kolosseum
-- (org_id set) waits for the gym to confirm ('pending' -> 'confirmed', or
-- 'declined'); one that isn't on Kolosseum yet is typed in ('unlisted') and
-- linked once the gym joins. A coach lists up to 5.
CREATE TABLE IF NOT EXISTS product_coach_gyms (
  coach_gym_id   TEXT PRIMARY KEY,
  coach_user_id  TEXT NOT NULL,
  org_id         TEXT
    REFERENCES product_organisations(org_id)
    ON DELETE CASCADE,
  gym_name       TEXT NOT NULL
    CHECK (char_length(gym_name) BETWEEN 1 AND 120),
  area           TEXT NOT NULL DEFAULT ''
    CHECK (char_length(area) <= 120),
  link_status    TEXT NOT NULL
    CHECK (link_status IN ('unlisted', 'pending', 'confirmed', 'declined')),
  decided_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((org_id IS NULL) = (link_status = 'unlisted'))
);

CREATE UNIQUE INDEX IF NOT EXISTS
  uq_product_coach_gyms_coach_org
ON product_coach_gyms (coach_user_id, org_id)
WHERE org_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS
  idx_product_coach_gyms_coach
ON product_coach_gyms (coach_user_id);

CREATE INDEX IF NOT EXISTS
  idx_product_coach_gyms_org
ON product_coach_gyms (org_id);

-- Finding a coach by gym (coaching_request_service.ts): an athlete asks a
-- coach a gym has confirmed to coach them; the coach invites them through
-- the usual invitation, or dismisses it. One open request per athlete and
-- coach.
CREATE TABLE IF NOT EXISTS product_coaching_requests (
  request_id      TEXT PRIMARY KEY,
  athlete_user_id TEXT NOT NULL,
  coach_user_id   TEXT NOT NULL,
  org_id          TEXT
    REFERENCES product_organisations(org_id)
    ON DELETE SET NULL,
  note            TEXT
    CHECK (note IS NULL OR char_length(note) <= 300),
  request_status  TEXT NOT NULL
    CHECK (request_status IN ('pending', 'invited', 'dismissed', 'withdrawn')),
  decided_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS
  uq_product_coaching_requests_open
ON product_coaching_requests (athlete_user_id, coach_user_id)
WHERE request_status = 'pending';

CREATE INDEX IF NOT EXISTS
  idx_product_coaching_requests_coach
ON product_coaching_requests (coach_user_id, request_status);

-- A coach's share link (coach_share_link_service.ts): a public page at
-- /c/<slug>, with a QR code, that a coach switches on to bring in new
-- athletes. Asking through it sends the coach a coaching request with
-- source 'share_link' instead of a gym.
CREATE TABLE IF NOT EXISTS product_coach_share_links (
  coach_user_id TEXT PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE
    CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  enabled       BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE product_coaching_requests
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'gym'
    CHECK (source IN ('gym', 'share_link'));

-- The athlete can withdraw a request they're still waiting on
-- (coaching_request_service.ts). Existing databases get the wider check here.
ALTER TABLE product_coaching_requests
  DROP CONSTRAINT IF EXISTS product_coaching_requests_request_status_check;

ALTER TABLE product_coaching_requests
  ADD CONSTRAINT product_coaching_requests_request_status_check
    CHECK (request_status IN ('pending', 'invited', 'dismissed', 'withdrawn'));

-- Check-in calls (coach_checkin_service.ts). A coach saves how athletes
-- reach them for a call - a WhatsApp number and/or a Teams meeting link -
-- and books check-ins with their athletes: one-off, or a weekly or
-- fortnightly run (one row per call, sharing series_id). The athlete
-- confirms or asks to move it, with a short message.
CREATE TABLE IF NOT EXISTS product_coach_call_settings (
  coach_user_id   TEXT PRIMARY KEY,
  whatsapp_number TEXT
    CHECK (whatsapp_number IS NULL OR whatsapp_number ~ '^[0-9]{7,15}$'),
  teams_link      TEXT
    CHECK (teams_link IS NULL OR char_length(teams_link) <= 500),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS product_coach_checkins (
  checkin_id        TEXT PRIMARY KEY,
  series_id         TEXT,
  coach_user_id     TEXT NOT NULL,
  athlete_user_id   TEXT NOT NULL,
  starts_at         TIMESTAMPTZ NOT NULL,
  duration_minutes  INTEGER NOT NULL
    CHECK (duration_minutes IN (15, 30, 45, 60)),
  call_method       TEXT NOT NULL
    CHECK (call_method IN ('whatsapp', 'teams', 'in_person')),
  note              TEXT
    CHECK (note IS NULL OR char_length(note) <= 300),
  checkin_status    TEXT NOT NULL
    CHECK (checkin_status IN ('scheduled', 'confirmed', 'move_requested', 'cancelled')),
  athlete_message   TEXT
    CHECK (athlete_message IS NULL OR char_length(athlete_message) <= 300),
  -- When it was booked or last moved by the coach (one notification each).
  booked_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at      TIMESTAMPTZ,
  cancelled_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  idx_product_coach_checkins_coach
ON product_coach_checkins (coach_user_id, starts_at);

CREATE INDEX IF NOT EXISTS
  idx_product_coach_checkins_athlete
ON product_coach_checkins (athlete_user_id, starts_at);

-- Check-in slots (coach_checkin_service.ts): the hours a coach is free for
-- check-in calls - every week on a weekday, or on one date - split into
-- calls of slot_minutes, each block with its own call method. Times are the
-- coach's local time in time_zone (an IANA name). Days off block every slot
-- between two dates. Athletes book an open slot straight away.
CREATE TABLE IF NOT EXISTS product_coach_availability_blocks (
  block_id       TEXT PRIMARY KEY,
  coach_user_id  TEXT NOT NULL,
  repeats_weekly BOOLEAN NOT NULL,
  weekday        INTEGER
    CHECK (weekday IS NULL OR weekday BETWEEN 0 AND 6),
  on_date        DATE,
  start_minute   INTEGER NOT NULL
    CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute     INTEGER NOT NULL
    CHECK (end_minute BETWEEN 1 AND 1440),
  slot_minutes   INTEGER NOT NULL
    CHECK (slot_minutes IN (15, 30, 45, 60)),
  call_method    TEXT NOT NULL
    CHECK (call_method IN ('whatsapp', 'teams', 'in_person')),
  time_zone      TEXT NOT NULL
    CHECK (char_length(time_zone) BETWEEN 1 AND 64),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_minute - start_minute >= slot_minutes),
  CHECK (repeats_weekly = (weekday IS NOT NULL) AND repeats_weekly = (on_date IS NULL))
);

CREATE INDEX IF NOT EXISTS
  idx_product_coach_availability_blocks_coach
ON product_coach_availability_blocks (coach_user_id);

CREATE TABLE IF NOT EXISTS product_coach_availability_days_off (
  day_off_id    TEXT PRIMARY KEY,
  coach_user_id TEXT NOT NULL,
  from_date     DATE NOT NULL,
  to_date       DATE NOT NULL,
  note          TEXT
    CHECK (note IS NULL OR char_length(note) <= 80),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (to_date >= from_date)
);

CREATE INDEX IF NOT EXISTS
  idx_product_coach_availability_days_off_coach
ON product_coach_availability_days_off (coach_user_id);

-- Who booked a check-in: the coach, or the athlete from an open slot.
ALTER TABLE product_coach_checkins
  ADD COLUMN IF NOT EXISTS booked_by TEXT NOT NULL DEFAULT 'coach'
    CHECK (booked_by IN ('coach', 'athlete'));

-- Who cancelled a check-in (an athlete can cancel a call they booked).
ALTER TABLE product_coach_checkins
  ADD COLUMN IF NOT EXISTS cancelled_by TEXT
    CHECK (cancelled_by IS NULL OR cancelled_by IN ('coach', 'athlete'));

-- Coaching packages (service_package_service.ts): what a coach or a gym
-- offers - a name, a price and how often it's paid, and what's included
-- (programming, check-in calls and in-person sessions a period, session
-- reviews, messaging). Paid outside the app. A coach's packages are theirs;
-- a gym's belong to the gym and name which of its confirmed coaches deliver
-- them. Removing one archives it.
CREATE TABLE IF NOT EXISTS product_service_packages (
  package_id     TEXT PRIMARY KEY,
  coach_user_id  TEXT,
  org_id         TEXT
    REFERENCES product_organisations(org_id)
    ON DELETE CASCADE,
  name           TEXT NOT NULL
    CHECK (char_length(name) BETWEEN 1 AND 80),
  description    TEXT
    CHECK (description IS NULL OR char_length(description) <= 500),
  price_minor    INTEGER NOT NULL
    CHECK (price_minor BETWEEN 0 AND 10000000),
  currency       TEXT NOT NULL DEFAULT 'GBP'
    CHECK (currency IN ('GBP', 'EUR', 'USD')),
  billing        TEXT NOT NULL
    CHECK (billing IN ('monthly', 'weekly', 'one_off')),
  includes       JSONB NOT NULL DEFAULT '{}'::jsonb,
  delivered_by   TEXT[] NOT NULL DEFAULT '{}',
  archived_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((coach_user_id IS NULL) <> (org_id IS NULL))
);

CREATE INDEX IF NOT EXISTS
  idx_product_service_packages_coach
ON product_service_packages (coach_user_id);

CREATE INDEX IF NOT EXISTS
  idx_product_service_packages_org
ON product_service_packages (org_id);

-- Who is on which package (package_membership_service.ts): a coach puts an
-- athlete on one of their packages, or a gym package they deliver, and
-- records how far they've been paid (outside the app). Past paid_until -
-- unless a one-off package is paid in full - payment is due: the athlete
-- can't book that coach's open slots and the coach can cancel what's booked.
-- A gym never sees who is on its packages. One current package per coach and
-- athlete; ending one keeps the row.
CREATE TABLE IF NOT EXISTS product_package_memberships (
  membership_id    TEXT PRIMARY KEY,
  package_id       TEXT NOT NULL
    REFERENCES product_service_packages(package_id)
    ON DELETE CASCADE,
  coach_user_id    TEXT NOT NULL,
  athlete_user_id  TEXT NOT NULL,
  started_on       DATE NOT NULL,
  paid_until       DATE,
  paid_in_full     BOOLEAN NOT NULL DEFAULT false,
  ended_at         TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS
  idx_product_package_memberships_current
ON product_package_memberships (coach_user_id, athlete_user_id)
WHERE ended_at IS NULL;

CREATE INDEX IF NOT EXISTS
  idx_product_package_memberships_athlete
ON product_package_memberships (athlete_user_id);

-- The payment reminder emails already sent for this membership, keyed by the
-- paid-up date they were about (package_payment_reminders.ts), so each goes
-- once.
ALTER TABLE product_package_memberships
  ADD COLUMN IF NOT EXISTS emailed_reminders TEXT[] NOT NULL DEFAULT '{}';

-- The athlete says they've paid (package_membership_service.ts): when, and
-- an optional note, until the coach records the payment - or says it hasn't
-- arrived (declined_at), which the athlete is told.
ALTER TABLE product_package_memberships
  ADD COLUMN IF NOT EXISTS payment_claimed_at TIMESTAMPTZ;
ALTER TABLE product_package_memberships
  ADD COLUMN IF NOT EXISTS payment_claim_note TEXT;
ALTER TABLE product_package_memberships
  ADD COLUMN IF NOT EXISTS payment_claim_declined_at TIMESTAMPTZ;

-- Each payment a coach records against a package (package_membership_
-- service.ts): the paid-up date it moved from and to, and what it's worth at
-- the package price - so what a coach was paid each quarter can be reported
-- (seller_tax_service.ts). A date moved back records a negative amount.
CREATE TABLE IF NOT EXISTS product_package_payments (
  payment_id       TEXT PRIMARY KEY,
  membership_id    TEXT NOT NULL,
  coach_user_id    TEXT NOT NULL,
  athlete_user_id  TEXT NOT NULL,
  paid_until_from  DATE,
  paid_until_to    DATE,
  paid_in_full     BOOLEAN NOT NULL DEFAULT false,
  periods          INTEGER NOT NULL,
  amount_minor     INTEGER NOT NULL,
  currency         TEXT NOT NULL,
  recorded_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  idx_product_package_payments_coach
ON product_package_payments (coach_user_id, recorded_at);

-- A coach's details for reporting what they earn through Kolosseum to HMRC
-- (seller_tax_service.ts). Only the coach and the platform admin see them.
CREATE TABLE IF NOT EXISTS product_coach_tax_details (
  coach_user_id    TEXT PRIMARY KEY,
  seller_type      TEXT NOT NULL CHECK (seller_type IN ('individual', 'company')),
  legal_name       TEXT NOT NULL,
  date_of_birth    DATE,
  company_number   TEXT,
  tax_number_type  TEXT CHECK (tax_number_type IN ('nino', 'utr', 'other')),
  tax_number       TEXT,
  vat_number       TEXT,
  address_line1    TEXT NOT NULL,
  address_line2    TEXT,
  city             TEXT NOT NULL,
  postcode         TEXT NOT NULL,
  country          TEXT NOT NULL DEFAULT 'GB',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The same, for a gym selling its own packages (seller_tax_service.ts) -
-- entered by the gym's owner. Only they and the platform admin see them.
CREATE TABLE IF NOT EXISTS product_gym_tax_details (
  org_id           TEXT PRIMARY KEY
    REFERENCES product_organisations(org_id)
    ON DELETE CASCADE,
  seller_type      TEXT NOT NULL CHECK (seller_type IN ('individual', 'company')),
  legal_name       TEXT NOT NULL,
  date_of_birth    DATE,
  company_number   TEXT,
  tax_number_type  TEXT CHECK (tax_number_type IN ('nino', 'utr', 'other')),
  tax_number       TEXT,
  vat_number       TEXT,
  address_line1    TEXT NOT NULL,
  address_line2    TEXT,
  city             TEXT NOT NULL,
  postcode         TEXT NOT NULL,
  country          TEXT NOT NULL DEFAULT 'GB',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Two-step sign-in for the admin console (admin_two_step.ts). The
-- authenticator secret is encrypted with KOLOSSEUM_ADMIN_TWO_STEP_KEY;
-- totp_last_step stops a used code being used again.
ALTER TABLE product_admin_accounts ADD COLUMN IF NOT EXISTS totp_secret_encrypted TEXT;
ALTER TABLE product_admin_accounts ADD COLUMN IF NOT EXISTS totp_pending_secret_encrypted TEXT;
ALTER TABLE product_admin_accounts ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ;
ALTER TABLE product_admin_accounts ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;

-- Single-use backup codes, stored hashed.
CREATE TABLE IF NOT EXISTS product_admin_backup_codes (
  user_id     TEXT NOT NULL
    REFERENCES product_admin_accounts(user_id)
    ON DELETE CASCADE,
  code_hash   TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at     TIMESTAMPTZ,
  PRIMARY KEY (user_id, code_hash)
);

-- The short-lived step between a right password and the code: 5 minutes,
-- 5 wrong codes, used once.
CREATE TABLE IF NOT EXISTS product_admin_sign_in_challenges (
  challenge_hash   TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL
    REFERENCES product_admin_accounts(user_id)
    ON DELETE CASCADE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  failed_attempts  INTEGER NOT NULL DEFAULT 0,
  used_at          TIMESTAMPTZ
);

-- Two-step sign-in changes on an admin account, shown back to the admin.
CREATE TABLE IF NOT EXISTS product_admin_security_events (
  event_id    TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL
    REFERENCES product_admin_accounts(user_id)
    ON DELETE CASCADE,
  event_type  TEXT NOT NULL
    CHECK (event_type IN ('two_step_turned_on', 'backup_code_used', 'backup_codes_replaced', 'two_step_reset')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_product_admin_security_events_user
  ON product_admin_security_events (user_id, created_at DESC);

-- Server errors (5xx responses) the live app sent, so the admin hears about
-- them (server_error_alerts.ts). Nothing personal: no user id, request body
-- or query string; ids in the route are replaced by ":id". Kept 30 days.
CREATE TABLE IF NOT EXISTS server_error_events (
  event_id     TEXT PRIMARY KEY,
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  method       TEXT NOT NULL,
  route        TEXT NOT NULL,
  status       INTEGER NOT NULL,
  error_code   TEXT NOT NULL,
  alerted_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_server_error_events_occurred
  ON server_error_events (occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_server_error_events_unalerted
  ON server_error_events (occurred_at)
  WHERE alerted_at IS NULL;
