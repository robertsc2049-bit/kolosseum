import React, { useEffect, useRef, useState } from "react";

import { MessageSafetyActions } from "../../components/MessageSafetyActions";
import { claimPackagePayment } from "../../api/checkinsClient";
import { loadAccountDetail } from "../../api/client";
import { type JsonRecord } from "../../api/transport";
import { revealSection } from "../../components/GuideChecklist";
import { PackageList } from "../../components/PackageList";
import { coachLabel } from "../../utils/coachName";
import { formatAttachmentSize, formatDate, relationshipStateLabel } from "../../utils/format";
import { paidLabel, paymentLine, periodLine, usageLines } from "../../utils/packages";
import { useRole } from "../../utils/role";
import { useAccountCoachRelationship } from "./useAccountCoachRelationship";

// DEV NOTE: FULL-UI-25 - the athlete's own current and past coach
// relationships. A closed relationship is never deleted, only ever
// appended to, so its history remains visible here even after the athlete
// or coach ends it.

// The package the athlete is on with this coach, whether it's paid, and
// what they've used this period (package_membership_service.ts). When
// payment is due (or nearly), they can tell their coach they've paid.
function MyPackage({ membership: initial, coachUserId, coachName }: { membership: JsonRecord; coachUserId: string; coachName: string }) {
  const [membership, setMembership] = useState<JsonRecord>(initial);
  // A fresh load of the relationships replaces what this card last saw.
  useEffect(() => { setMembership(initial); }, [initial]);
  const [telling, setTelling] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pkg = (membership.package ?? {}) as JsonRecord;
  const claim = (membership.payment_claim ?? null) as JsonRecord | null;

  async function tellCoach(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const account = await loadAccountDetail();
      const payload = await claimPackagePayment(coachUserId, note.trim(), typeof account.csrf_token === "string" ? account.csrf_token : "");
      if (payload.membership) setMembership(payload.membership as JsonRecord);
      setTelling(false);
      setNote("");
    }
    catch {
      setError("That didn't send. Try again.");
    }
    finally {
      setBusy(false);
    }
  }

  return (
    <div className="my-package" data-testid="my-package">
      <p className="small"><strong>{`Your package: ${String(pkg.name ?? "")}`}</strong>{` ${String(pkg.price_label ?? "")}`}</p>
      <p className={membership.payment_due ? "field-error" : "muted small"}>{membership.payment_due ? `${paidLabel(membership)} - pay your coach directly; booking calls opens again once they've recorded it.` : paidLabel(membership)}</p>
      {(Array.isArray(pkg.includes_summary) ? (pkg.includes_summary as string[]) : []).length ? <p className="muted small">{`Includes: ${(pkg.includes_summary as string[]).join(" · ")}`}</p> : null}
      {periodLine(membership) ? <p className="muted small">{periodLine(membership)}</p> : null}
      {usageLines(membership).map((line) => <p className="muted small" key={line}>{line}</p>)}
      {claim ? (
        <p className="muted small" role="status">{`You told ${coachName} you've paid - waiting for them to confirm.`}</p>
      ) : membership.payment_claim_declined_at ? (
        <p className="field-error">{`${coachName} hasn't received your payment yet - check with them.`}</p>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {membership.can_claim_payment && !telling ? (
        <button className="button secondary small" type="button" onClick={() => setTelling(true)}>I've paid</button>
      ) : null}
      {telling ? (
        <form className="claim-payment-form" onSubmit={tellCoach}>
          <label className="field">
            <span>How did you pay? (optional)</span>
            <input type="text" maxLength={200} placeholder="Bank transfer on Friday" value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
          <div className="inline-controls">
            <button className="button primary small" type="submit" disabled={busy}>{`Tell ${coachName}`}</button>
            <button className="button secondary small" type="button" disabled={busy} onClick={() => setTelling(false)}>Cancel</button>
          </div>
        </form>
      ) : null}
      {Array.isArray(membership.payments) && membership.payments.length ? (
        <details className="payment-history">
          <summary>{`Payments recorded (${(membership.payments as JsonRecord[]).length})`}</summary>
          <ul className="muted small">
            {(membership.payments as JsonRecord[]).map((payment) => <li key={String(payment.payment_id)}>{paymentLine(payment, String(pkg.billing))}</li>)}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function MessageAttachment({ attachment }: { attachment: JsonRecord | null | undefined }) {
  if (!attachment) return null;
  const sizeLabel = formatAttachmentSize(attachment.byte_size);
  const sizeCaption = sizeLabel ? <p className="message-attachment-size muted">{sizeLabel}</p> : null;

  if (attachment.media_type === "image") {
    return (
      <>
        <img className="message-attachment-image" src={String(attachment.url ?? "")} alt="Attached photo" loading="lazy" />
        {sizeCaption}
      </>
    );
  }
  return (
    <>
      <video className="message-attachment-video" controls preload="metadata" poster={attachment.thumbnail_url ? String(attachment.thumbnail_url) : undefined}>
        <source src={String(attachment.url ?? "")} />
      </video>
      {sizeCaption}
    </>
  );
}

const PACKAGE_NOTIFICATIONS = new Set(["package_payment_upcoming", "package_payment_due", "package_payment_claim_declined", "package_payment_recorded"]);

export function AccountCoachRelationshipPanel() {
  const isAthlete = useRole() === "athlete";
  const { loading, error, relationships, endingId, endError, messages, sending, sendError, endRelationship, sendMessage } = useAccountCoachRelationship();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // A package payment notification opens Account: open My coach (collapsed
  // on a phone) at the package, where "I've paid" is; a message, at the messages.
  useEffect(() => {
    const onOpenTarget = (event: Event) => {
      const type = String(((event as CustomEvent).detail as JsonRecord | undefined)?.notification_type ?? "");
      if (PACKAGE_NOTIFICATIONS.has(type)) revealSection("[data-testid=\"my-package\"]");
      // A message from their coach: open My coach at the newest message (the
      // list runs oldest first), not the top of Account with the section shut.
      else if (type === "coach_athlete_message_received") revealSection("[data-testid=\"coach-messages\"] > article:last-child");
    };
    document.addEventListener("kolosseum:open-notification-target", onOpenTarget);
    return () => document.removeEventListener("kolosseum:open-notification-target", onOpenTarget);
  }, []);

  if (!isAthlete) return null;
  if (loading && relationships.length === 0) return null;
  if (error) return <p role="status" className="muted small error">{error}</p>;
  if (relationships.length === 0) return null;

  const current = relationships.filter((entry) => entry.relationship_state === "accepted");
  const past = relationships.filter((entry) => entry.relationship_state !== "accepted");
  const currentCoach = current[0] ?? null;
  // Shown on the section's heading, so it's seen while My coach is collapsed.
  const paymentDue = current.some((entry) => ((entry.my_package ?? null) as JsonRecord | null)?.payment_due === true);

  const handleEnd = (relationshipId: string) => {
    if (!window.confirm("End this relationship with your coach? Historical records will be preserved.")) return;
    endRelationship(relationshipId);
  };

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!currentCoach) return;
    const bodyText = textareaRef.current?.value ?? "";
    const file = fileInputRef.current?.files?.[0] ?? null;
    const ok = await sendMessage(String(currentCoach.coach_user_id), bodyText, file);
    if (ok) {
      if (textareaRef.current) textareaRef.current.value = "";
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <article className="panel">
      <p className="eyebrow">Coach relationships</p>
      <h3>My coach{paymentDue ? <> <span className="badge partial">Payment due</span></> : null}</h3>
      {endError ? <p role="status" className="muted small error">{endError}</p> : null}
      <div className="record-list">
        {current.length > 0 ? current.map((entry: JsonRecord) => {
          const relationshipId = String(entry.relationship_id ?? "");
          return (
            <article
              className="record-row"
              key={relationshipId}
              style={entry.coach_brand_color ? { borderLeft: `3px solid ${String(entry.coach_brand_color)}` } : undefined}
            >
              <div>
                <strong>{coachLabel(entry)}</strong>
                <p className="muted small">{String(entry.coach_email ?? "")}</p>
                {entry.coach_brand_tagline ? <p className="muted small">{String(entry.coach_brand_tagline)}</p> : null}
                {Array.isArray(entry.coach_gyms) && entry.coach_gyms.length > 0 ? (
                  <p className="muted small" data-testid="coach-gyms">
                    {`Coaches at ${(entry.coach_gyms as JsonRecord[]).map((gym) => (gym.area ? `${String(gym.gym_name)}, ${String(gym.area)}` : String(gym.gym_name))).join("; ")}`}
                  </p>
                ) : null}
                {entry.my_package ? <MyPackage membership={entry.my_package as JsonRecord} coachUserId={String(entry.coach_user_id ?? "")} coachName={coachLabel(entry)} /> : null}
                {Array.isArray(entry.coach_packages) && entry.coach_packages.length > 0 ? (
                  <details className="coach-packages" data-testid="coach-packages-list">
                    <summary>{`Packages (${entry.coach_packages.length})`}</summary>
                    <PackageList packages={entry.coach_packages as JsonRecord[]} />
                    <p className="muted small">Paid to your coach directly.</p>
                  </details>
                ) : null}
              </div>
              <button type="button" className="button secondary" disabled={endingId === relationshipId} onClick={() => handleEnd(relationshipId)}>
                End relationship
              </button>
            </article>
          );
        }) : <p className="muted small">No current coach.</p>}
      </div>

      {past.length > 0 ? (
        <>
          <p className="eyebrow">Past relationships</p>
          <div className="record-list">
            {past.map((entry: JsonRecord, index) => (
              <article className="record-row" key={String(entry.relationship_id ?? index)}>
                <div>
                  <strong>{coachLabel(entry)}</strong>
                  <p className="muted small">{relationshipStateLabel(entry.relationship_state)}</p>
                </div>
              </article>
            ))}
          </div>
        </>
      ) : null}

      {currentCoach ? (
        <>
          <p className="eyebrow">Messages</p>
          <div className="record-list" data-testid="coach-messages">
            {messages.length === 0 ? (
              <div className="empty-state compact-empty"><p>No messages yet.</p></div>
            ) : messages.map((message: JsonRecord, index) => (
              <article className="review-note-card" key={String(message.message_id ?? index)}>
                <div className="record-meta">
                  <span className="badge neutral">{message.sender_role === "athlete" ? "You" : "Coach"}</span>
                  <span className="muted small">{formatDate(message.created_at_iso8601)}</span>
                </div>
                <MessageAttachment attachment={message.attachment as JsonRecord | null | undefined} />
                {message.body_text ? <p className={message.removed === true ? "muted message-removed" : undefined}>{String(message.body_text)}</p> : null}
                <MessageSafetyActions message={message} received={message.sender_role !== "athlete"} />
              </article>
            ))}
          </div>
          <form className="athlete-detail-note-form" onSubmit={handleSend}>
            <label className="field">
              <span>Message your coach</span>
              <textarea ref={textareaRef} maxLength={4000}></textarea>
            </label>
            <label className="field">
              <span>Attach photo or video (optional)</span>
              <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" capture="environment" />
            </label>
            {sendError ? <p role="status" className="muted small error">{sendError}</p> : null}
            <div className="inline-controls">
              <button className="button primary" type="submit" disabled={sending}>Send</button>
            </div>
          </form>
        </>
      ) : null}
    </article>
  );
}
