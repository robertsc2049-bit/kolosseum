import React, { useRef, useState } from "react";

import { type JsonRecord } from "../../api/transport";
import { AccessibilityCheckboxes } from "../../components/AccessibilityCheckboxes";
import { accessibilityLabel, accessibilityOf, type AccessibilityPreferences } from "../../utils/accessibilityPreferences";
import { FRIENDLY_ERROR_MESSAGES } from "../../utils/friendlyError";
import { useCoachOnboarding } from "./useCoachOnboarding";
import { formatDate as formatRecordedDate } from "../../utils/format";

// DEV NOTE: FULL-UI-04C coach onboarding profile/terms/completion view -
// ported field-for-field from public/app/coach_onboarding_ui.js's
// render()/renderHistory()/showMessage()/errorMessage().

function clean(value: unknown): string {
  return String(value ?? "").trim();
}

function humanise(value: unknown): string {
  const text = clean(value);
  return text ? text.replaceAll("_", " ").replace(/\b\w/gu, (letter) => letter.toUpperCase()) : "—";
}

function formatDate(value: unknown): string {
  const date = new Date(clean(value));
  return Number.isNaN(date.getTime()) ? clean(value) : formatRecordedDate(value);
}

const ERROR_MESSAGES: Record<string, string> = {
  account_session_missing: "Sign in to continue coach onboarding.",
  account_session_invalid: "The sign-in session has expired.",
  coach_onboarding_coach_required: "Coach onboarding is available to coach accounts only.",
  coach_onboarding_profile_invalid: "Check the coach profile details.",
  coach_onboarding_profile_required: "Save the coach profile before accepting coach terms.",
  coach_terms_invalid: "The current coach terms must be explicitly accepted.",
  coach_onboarding_accessibility_invalid: "Check the accessibility preferences.",
  coach_onboarding_terms_required: "Accept coach terms before saving accessibility preferences.",
  coach_onboarding_incomplete: "Complete every coach onboarding step.",
  account_email_already_registered: "That email address is already registered."
};

function errorMessage(error: { message: string; payload: unknown } | null): string {
  if (!error) return "";
  const code = clean((error.payload as JsonRecord | undefined)?.error ?? error.message);
  return ERROR_MESSAGES[code] ?? FRIENDLY_ERROR_MESSAGES[code] ?? humanise(code);
}

function ProfileForm({ profile, busy, onSave, formRef }: {
  profile: JsonRecord;
  busy: boolean;
  onSave: (input: JsonRecord) => void;
  formRef: React.RefObject<HTMLFormElement>;
}) {
  const [displayName, setDisplayName] = useState(clean(profile.display_name));
  const [email, setEmail] = useState(clean(profile.email));

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    onSave({ display_name: displayName, email });
  }

  return (
    <form className="panel form-panel" ref={formRef} onSubmit={handleSubmit}>
      <div>
        <p className="eyebrow">Coach profile</p>
        <h3>Your name and email</h3>
      </div>
      <label className="field">
        <span>Display name</span>
        <input autoComplete="name" required value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
      </label>
      <label className="field">
        <span>Email</span>
        <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <button className="button primary" type="submit" disabled={busy}>Save coach profile</button>
    </form>
  );
}

function TermsForm({ termsVersion, busy, onAccept }: { termsVersion: string; busy: boolean; onAccept: () => void }) {
  const [accepted, setAccepted] = useState(false);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (accepted) onAccept();
  }

  return (
    <form className="panel form-panel" onSubmit={handleSubmit}>
      <div>
        <p className="eyebrow">Coach terms</p>
        <h3>Explicit acceptance</h3>
        {termsVersion ? null : <p className="muted">The terms are unavailable right now - try again shortly.</p>}
        <p className="muted small">
          As a coach you run your own business: you set and collect your own fees, and you are responsible for your coaching
          and for your athletes' data you use outside Kolosseum. The business-user terms are in the Schedule to the{" "}
          <a href="/app/legal/terms.html#schedule" target="_blank" rel="noopener">Terms of Service</a>.
        </p>
      </div>
      <label className="checkbox-field">
        <input type="checkbox" required checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
        <span>I accept the current coach terms for product access.</span>
      </label>
      <button className="button primary" type="submit" disabled={busy}>Accept coach terms</button>
    </form>
  );
}

function AccessibilityForm({ preferences, busy, onSave }: {
  preferences: AccessibilityPreferences;
  busy: boolean;
  onSave: (input: JsonRecord) => void;
}) {
  const [value, setValue] = useState(preferences);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    onSave({ accessibility_preferences: value });
  }

  return (
    <form className="panel form-panel" onSubmit={handleSubmit}>
      <div>
        <p className="eyebrow">Accessibility</p>
        <h3>How the app looks for you</h3>
      </div>
      <AccessibilityCheckboxes value={value} onChange={setValue} />
      <button className="button primary" type="submit" disabled={busy}>Save accessibility preferences</button>
    </form>
  );
}

function ReviewPanel({ profile, termsAccepted, accessibilityPreferences, busy, onComplete }: {
  profile: JsonRecord;
  termsAccepted: boolean;
  acceptedTermsVersion: string;
  accessibilityPreferences: AccessibilityPreferences;
  busy: boolean;
  onComplete: () => void;
}) {
  return (
    <section className="panel">
      <p className="eyebrow">Review</p>
      <h3>Confirm coach onboarding</h3>
      <div className="commercial-fact-grid">
        <div className="commercial-fact"><span>Profile</span><strong>{clean(profile.display_name) || "Not saved"}</strong></div>
        <div className="commercial-fact"><span>Coach terms</span><strong>{termsAccepted ? "Accepted" : "Not accepted"}</strong></div>
        <div className="commercial-fact"><span>Accessibility</span><strong>{accessibilityLabel(accessibilityPreferences)}</strong></div>
        <div className="commercial-fact"><span>Workspace</span><strong>Coach overview</strong></div>
      </div>
      <p className="muted">Completing this gives you access to the coach workspace. It doesn't change any training, eligibility or legal rules.</p>
      <button className="button primary" type="button" disabled={busy} onClick={onComplete}>Complete coach onboarding</button>
    </section>
  );
}

// Setup steps in plain words, not the stored event names.
const SETUP_STEP_LABELS: Record<string, string> = {
  coach_onboarding_profile_saved: "Profile saved",
  coach_terms_accepted: "Coach terms accepted",
  coach_accessibility_preferences_saved: "Display settings saved",
  coach_onboarding_completed: "Setup finished"
};

function setupStepLabel(eventType: unknown): string {
  return SETUP_STEP_LABELS[String(eventType ?? "")] ?? humanise(eventType);
}

function HistoryList({ items }: { items: JsonRecord[] }) {
  if (!items.length) {
    return (
      <div className="empty-state compact-empty">
        <p>Nothing saved yet.</p>
      </div>
    );
  }
  return (
    <>
      {items.map((record, index) => (
        <article key={index}>
          <strong>{setupStepLabel(record.event_type)}</strong>
          <p className="muted">{formatDate(record.occurred_at_iso8601)}</p>
        </article>
      ))}
    </>
  );
}

export function CoachOnboardingPanel() {
  const { loading, unavailableError, serverState, busy, validationError, refresh, saveProfile, acceptTerms, saveAccessibilityPreferences, complete } = useCoachOnboarding();
  const profileFormRef = useRef<HTMLFormElement>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);

  async function handleSaveProfile(input: JsonRecord) {
    setConfirmation(null);
    const result = await saveProfile(input);
    if (result) {
      setConfirmation(
        result.onboarding_status === "completed"
          ? "Coach profile updated. Your completed setup is still saved."
          : "Coach profile saved."
      );
    }
  }

  async function handleAcceptTerms() {
    setConfirmation(null);
    const result = await acceptTerms();
    if (result) setConfirmation("Coach terms accepted.");
  }

  async function handleSaveAccessibilityPreferences(input: JsonRecord) {
    setConfirmation(null);
    const result = await saveAccessibilityPreferences(input);
    if (result) setConfirmation("Accessibility preferences saved.");
  }

  async function handleComplete() {
    setConfirmation(null);
    const result = await complete();
    if (result) {
      setConfirmation("Coach onboarding completed. Opening the coach workspace.");
      window.location.hash = "#/coach/overview";
    }
  }

  if (loading && !serverState) {
    return <div className="panel">Loading coach onboarding state…</div>;
  }

  if (unavailableError) {
    return (
      <div className="panel">
        <p>{errorMessage(unavailableError)}</p>
        <button className="button primary" type="button" onClick={() => refresh()}>Retry</button>
      </div>
    );
  }

  if (!serverState) return null;

  const completed = serverState.onboarding_status === "completed";
  const stage = clean(serverState.current_stage) || "profile";
  const profile = serverState.profile && typeof serverState.profile === "object" ? (serverState.profile as JsonRecord) : {};
  const termsAccepted = serverState.terms_accepted === true;
  const accessibilityPreferences = accessibilityOf(serverState.accessibility_preferences);
  const history = Array.isArray(serverState.history) ? (serverState.history as JsonRecord[]) : [];

  return (
    <>
      {completed ? null : (
        <>
          <span className="badge warning">Setup not finished</span>
          <div className="panel coach-onboarding-progress">{`Current step: ${humanise(stage)}`}</div>
        </>
      )}
      {validationError ? <p className="inline-result" data-tone="error">{errorMessage(validationError)}</p> : null}
      {!validationError && confirmation ? <p className="inline-result" data-tone="success">{confirmation}</p> : null}
      {/* The forms start from the saved values and are remounted (keyed) when
          those change. They used to copy them in with an effect, which could
          run after the coach had already typed or ticked - silently wiping
          their unsaved input (and, with a required field emptied, blocking
          the save) - or on any re-render that rebuilt the preferences object. */}
      {(stage === "profile" || completed) ? (
        <ProfileForm key={`profile:${clean(profile.display_name)}|${clean(profile.email)}`} profile={profile} busy={busy} onSave={handleSaveProfile} formRef={profileFormRef} />
      ) : null}
      {stage === "terms" ? (
        <TermsForm termsVersion={clean(serverState.current_terms_version)} busy={busy} onAccept={handleAcceptTerms} />
      ) : null}
      {(stage === "accessibility" || completed) ? (
        <AccessibilityForm key={`a11y:${JSON.stringify(accessibilityPreferences)}`} preferences={accessibilityPreferences} busy={busy} onSave={handleSaveAccessibilityPreferences} />
      ) : null}
      {stage === "review" ? (
        <ReviewPanel
          profile={profile}
          termsAccepted={termsAccepted}
          acceptedTermsVersion={clean(serverState.accepted_terms_version)}
          accessibilityPreferences={accessibilityPreferences}
          busy={busy}
          onComplete={handleComplete}
        />
      ) : null}
      {completed ? null : (
        <section className="panel">
          <p className="eyebrow">Setup so far</p>
          <div className="record-list compact-record-list">
            <HistoryList items={history} />
          </div>
        </section>
      )}
    </>
  );
}
