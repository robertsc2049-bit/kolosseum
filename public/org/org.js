// DEV NOTE: Parts O.1/O.2/O.3/O.4/O.5 - org-owner dashboard shell +
// identity, organisation list/create, the coach roster view (invite by
// email, list, remove), the seat-plan billing view (status + update), the
// athlete-visibility view (org_visibility_service.ts's own individual/
// shared boundary - aggregate counts only vs a full per-athlete roster,
// decided entirely server-side by the org's declared visibility_mode), and
// the org<->coach / org<->athlete messaging inboxes. O.5 is text-only -
// it sends no attachment (mirrors sendMessageRequest's own text-only
// branch in public/app/app.js) but still renders any attachment already
// present on a received message (photo/video), read-only. Athlete-thread
// counterpart names reuse O.4's shared-mode visibility data (athlete
// messaging is itself gated to shared orgs only, so this always has
// names to draw from); coach-thread names reuse O.2's roster join.
// Deliberately a standalone module, mirroring
// public/admin/admin.js's shape exactly - it never imports anything from
// public/app/, never reads the athlete/coach session cookie, and never
// calls any /account, /coach-workspace, /sessions, /blocks or /messages
// endpoint (message safety - report and block - is /org/messages/safety). Every route called here already exists and is already
// covered by real Postgres integration tests (parts B.1/B.2) - this file
// adds no new backend routes, only a UI on top of what already worked
// via curl.

const state = {
  csrfToken: "",
  ownerUserId: "",
  selectedOrgId: null,
  selectedThreadKind: null,
  selectedThreadId: null,
  selectedCounterpartId: null,
  selectedCounterpartName: "",
  selectedAttendanceEventId: null,
  reschedulingOccurrenceId: null,
  orgHasSharedVisibility: false,
  coachCounterparts: [],
  athleteCounterparts: [],
  lastBroadcastAudience: null,
  lastBroadcastId: null,
  // Message safety: the open thread's messages, which received message has
  // its Report or Block form open, what's been reported this visit, and
  // who the owner has blocked.
  threadMessages: [],
  safetyOpen: null,
  safetyNotice: null,
  reportedMessageIds: new Set(),
  blockedUserIds: new Set()
};

// Slice 3 of the sport-declaration redesign - org-owner direct position
// override, for athletes already visible on this owner's own
// shared-visibility roster. Hand-synced with ATHLETE_POSITIONS_BY_ACTIVITY
// (src/api/athlete_onboarding_service.ts) and PositionSelect.tsx's own
// POSITION_OPTIONS_BY_ACTIVITY - this file shares no module with the React
// bundle, matching its own established convention.
const POSITION_OPTIONS_BY_ACTIVITY = {
  rugby_union: [
    ["loosehead_prop", "Loosehead prop"], ["tighthead_prop", "Tighthead prop"],
    ["hooker", "Hooker"], ["lock", "Lock"], ["flanker", "Flanker"],
    ["number8", "Number 8"], ["scrum_half", "Scrum-half"], ["fly_half", "Fly-half"],
    ["centre", "Centre"], ["wing", "Wing"], ["fullback", "Fullback"]
  ],
  powerlifting: [["athlete", "Athlete"]],
  general_strength: [["athlete", "Athlete"]],
  strongman: [["athlete", "Athlete"]],
  hyrox: [
    ["athlete", "Not specified"],
    ["women_open", "Women's Open (and women's Doubles)"],
    ["men_open", "Men's Open (and men's or mixed Doubles)"],
    ["women_pro", "Women's Pro"],
    ["men_pro", "Men's Pro"]
  ],
  crossfit: [["athlete", "Athlete"]],
  football_soccer: [
    ["athlete", "Not specified"],
    ["goalkeeper", "Goalkeeper"],
    ["defender", "Defender"],
    ["midfielder", "Midfielder"],
    ["forward", "Forward"]
  ],
  netball: [
    ["athlete", "Not specified"],
    ["goal_shooter", "Goal shooter"],
    ["goal_attack", "Goal attack"],
    ["wing_attack", "Wing attack"],
    ["centre", "Centre"],
    ["wing_defence", "Wing defence"],
    ["goal_defence", "Goal defence"],
    ["goal_keeper", "Goal keeper"]
  ],
  basketball: [
    ["athlete", "Not specified"],
    ["guard", "Guard"],
    ["forward", "Forward"],
    ["centre", "Centre"]
  ],
  rugby_sevens: [["athlete", "Athlete"]],
  field_hockey: [
    ["athlete", "Not specified"],
    ["goalkeeper", "Goalkeeper"],
    ["defender", "Defender"],
    ["midfielder", "Midfielder"],
    ["forward", "Forward"]
  ],
  ice_hockey: [
    ["athlete", "Not specified"],
    ["goaltender", "Goaltender"],
    ["defence", "Defence"],
    ["forward", "Forward"]
  ],
  volleyball: [
    ["athlete", "Not specified"],
    ["outside_hitter", "Outside hitter"],
    ["opposite", "Opposite"],
    ["middle_blocker", "Middle blocker"],
    ["setter", "Setter"],
    ["libero", "Libero"]
  ],
  cricket: [
    ["athlete", "Not specified"],
    ["fast_bowler", "Fast bowler"],
    ["spin_bowler", "Spin bowler"],
    ["batter", "Batter"],
    ["wicketkeeper", "Wicketkeeper"],
    ["all_rounder", "All-rounder"]
  ],
  american_football: [
    ["athlete", "Not specified"],
    ["offensive_lineman", "Offensive lineman"],
    ["defensive_lineman", "Defensive lineman"],
    ["tight_end", "Tight end"],
    ["linebacker", "Linebacker"],
    ["quarterback", "Quarterback"],
    ["running_back", "Running back"],
    ["wide_receiver", "Wide receiver"],
    ["defensive_back", "Defensive back"],
    ["kicker", "Kicker / punter"]
  ],
  athletics: [
    ["athlete", "Not specified"],
    ["sprints", "Sprints"],
    ["hurdles", "Hurdles"],
    ["jumps", "Jumps"],
    ["combined_events", "Combined events"],
    ["throws", "Throws"],
    ["middle_distance", "Middle distance"],
    ["long_distance", "Long distance"]
  ],
  swimming: [
    ["athlete", "Not specified"],
    ["sprint", "Sprint (50-100 m)"],
    ["distance", "Distance (400 m+)"]
  ],
  olympic_weightlifting: [["athlete", "Athlete"]],
  cycling: [
    ["athlete", "Not specified"],
    ["track_sprint", "Track sprint"],
    ["road", "Road / endurance"]
  ],
  rowing: [
    ["athlete", "Not specified"],
    ["sweep", "Sweep"],
    ["sculler", "Sculling"],
    ["lightweight", "Lightweight"]
  ],
  kayaking: [
    ["athlete", "Not specified"],
    ["sprint", "Sprint"],
    ["marathon", "Marathon"]
  ],
  boxing: [["athlete", "Athlete"]],
  wrestling: [["athlete", "Athlete"]],
  judo: [["athlete", "Athlete"]],
  brazilian_jiu_jitsu: [["athlete", "Athlete"]],
  muay_thai: [["athlete", "Athlete"]],
  mma: [["athlete", "Athlete"]],
  tennis: [["athlete", "Athlete"]],
  triathlon: [
    ["athlete", "Not specified"],
    ["short_course", "Sprint / Olympic distance"],
    ["long_course", "70.3 / Ironman"]
  ],
  rugby_league: [
    ["athlete", "Not specified"],
    ["prop", "Prop"],
    ["hooker", "Hooker"],
    ["second_row", "Second row"],
    ["loose_forward", "Loose forward"],
    ["halfback", "Halfback (scrum-half)"],
    ["stand_off", "Stand-off"],
    ["centre", "Centre"],
    ["wing", "Wing"],
    ["fullback", "Fullback"]
  ],
  street_lifting: [["athlete", "Athlete"]],
  grip_sport: [["athlete", "Athlete"]]
};

function positionSelectHtml(activityId, currentPosition, athleteUserId) {
  const options = POSITION_OPTIONS_BY_ACTIVITY[activityId] || [];
  if (options.length === 0) return "";
  return `
    <select data-position-select="${escapeHtml(athleteUserId)}">
      <option value="">Choose</option>
      ${options.map(([id, optionLabel]) => `
        <option value="${escapeHtml(id)}" ${id === currentPosition ? "selected" : ""}>${escapeHtml(optionLabel)}</option>
      `).join("")}
    </select>
    <button type="button" class="button secondary small-button" data-position-override="${escapeHtml(athleteUserId)}">Update position</button>
  `;
}

function el(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function api(method, path, body) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET") headers["x-kolosseum-csrf"] = state.csrfToken;

  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }

  if (!response.ok) {
    const error = new Error(payload?.error ?? payload?.reason ?? `request_failed_${response.status}`);
    error.status = response.status;
    error.fieldErrors = payload?.field_errors ?? null;
    throw error;
  }
  return payload;
}

function showSignedOut() {
  el("orgSignInSection").hidden = false;
  el("orgRegisterSection").hidden = false;
  el("orgWorkspaceSection").hidden = true;
  el("orgAccountSection").hidden = true;
  el("orgSupportSection").hidden = true;
  el("orgListSection").hidden = true;
  el("orgCreateSection").hidden = true;
}

// The "Show me around" tours (org_tours.js, a separate module) listen for
// these two events rather than this file importing anything.
function announce(name, detail) {
  document.dispatchEvent(new CustomEvent(name, { detail }));
}

async function showWorkspace(displayName) {
  announce("kolosseum:org-workspace-shown", { ownerUserId: state.ownerUserId });
  el("orgSignInSection").hidden = true;
  el("orgRegisterSection").hidden = true;
  el("orgWorkspaceSection").hidden = false;
  el("orgAccountSection").hidden = false;
  el("orgSupportSection").hidden = false;
  el("orgListSection").hidden = false;
  el("orgCreateSection").hidden = false;
  el("orgDisplayName").textContent = displayName;

  el("orgAccountExportResult").hidden = true;
  el("orgAccountDeletionReview").hidden = true;
  el("orgAccountDeletionResult").hidden = true;
  el("orgAccountExportError").hidden = true;
  el("orgAccountDeletionError").hidden = true;
  el("orgAccountClosureError").hidden = true;
  el("orgSupportReportPanel").hidden = true;
  el("orgSupportResult").hidden = true;
  el("orgSupportError").hidden = true;

  await Promise.all([
    refreshOrganisations(),
    refreshAccountDataRights().catch(console.error),
    refreshBlockedPeople().catch(console.error),
    refreshOrgSupportHistory().catch(console.error),
    refreshNotificationBadge().catch(console.error)
  ]);
}

// FULL-UI-91 - the org owner's own bell, the mirror of the coach/athlete
// bell's #notification-bell-root (NotificationBellPanel.tsx), reusing the
// same .notification-bell-wrap/.notification-unread-badge/.notification-panel
// CSS already shared via /app/styles.css. Deliberately minimal: no
// per-notification read/unread toggle - the existing per-thread unread
// badge in the Messages section (see renderThreadList's own "badge active")
// already gives that precision once inside one org's thread list; this
// bell's only job is the coarser cross-screen "something happened, go
// look" nudge, grouped by organisation rather than itemised per message.
async function refreshNotificationBadge() {
  const result = await api("GET", "/org/notifications/unread-count");
  const count = Number(result.unread_count ?? 0);
  const badge = el("orgNotificationUnreadBadge");
  badge.hidden = count <= 0;
  badge.textContent = count > 99 ? "99+" : String(count);
}

const MESSAGE_SAFETY_NOTIFICATIONS = new Set(["message_report_outcome", "message_removed"]);

// The same wording as the main app's bell (notificationsClient.ts).
function messageSafetyNotificationText(notification) {
  const payload = notification.notification_payload || {};
  if (notification.notification_type === "message_report_outcome") {
    return payload.outcome === "removed"
      ? "The message you reported was removed - thank you for reporting it"
      : "We looked at the message you reported and found it didn't break our terms";
  }
  const reason = String(payload.reason || "").trim();
  return reason ? `A message you sent was removed by Kolosseum: ${reason}` : "A message you sent was removed by Kolosseum for breaking the Terms of Service";
}

function notificationOrgLabel(notification) {
  const payload = notification.notification_payload || {};
  return String(payload.org_name || "An organisation");
}

function renderNotificationPanel(notifications) {
  const body = el("orgNotificationPanelBody");

  if (notifications.length === 0) {
    body.innerHTML = '<div class="notification-empty">No notifications yet.</div>';
    return;
  }

  // A coach who says they coach at one of the owner's gyms: one line each,
  // opening that gym's coaches to confirm or decline (coach_gym_service.ts).
  const coachRequests = notifications.filter((notification) => notification.notification_type === "gym_coach_link_requested");
  // Message safety: the outcome of a report the owner made, and a message of
  // theirs Kolosseum removed (with the reason) - one line each, opening that
  // gym's messages.
  const safety = notifications.filter((notification) => MESSAGE_SAFETY_NOTIFICATIONS.has(notification.notification_type));
  const countsByOrg = new Map();
  for (const notification of notifications) {
    if (notification.notification_type === "gym_coach_link_requested") continue;
    if (MESSAGE_SAFETY_NOTIFICATIONS.has(notification.notification_type)) continue;
    const payload = notification.notification_payload || {};
    const orgId = String(payload.org_id || "");
    if (!orgId) continue;
    const existing = countsByOrg.get(orgId) || { orgId, orgName: notificationOrgLabel(notification), count: 0 };
    existing.count += 1;
    countsByOrg.set(orgId, existing);
  }

  const groups = [...countsByOrg.values()];
  if (groups.length === 0 && coachRequests.length === 0 && safety.length === 0) {
    body.innerHTML = '<div class="notification-empty">No notifications yet.</div>';
    return;
  }

  body.innerHTML = `
    <ul class="notification-list">
      ${safety.map((notification) => {
        const payload = notification.notification_payload || {};
        return `
        <li class="notification-item">
          <button type="button" class="notification-item-open" data-open-org-notifications="${escapeHtml(payload.org_id || "")}" data-org-name="${escapeHtml(payload.org_name || "")}">
            <span class="notification-item-dot" aria-hidden="true"></span>
            <span class="notification-item-body">
              <span class="notification-item-type">${escapeHtml(payload.org_name || "Messages")}</span>
              <span class="notification-item-subject">${escapeHtml(messageSafetyNotificationText(notification))}</span>
            </span>
          </button>
        </li>`;
      }).join("")}
      ${coachRequests.map((notification) => {
        const payload = notification.notification_payload || {};
        const coach = `${payload.coach_display_name || "A coach"}${payload.coach_business_name ? ` · ${payload.coach_business_name}` : ""}`;
        return `
        <li class="notification-item">
          <button type="button" class="notification-item-open" data-open-gym-coaches="${escapeHtml(payload.org_id || "")}" data-org-name="${escapeHtml(payload.org_name || "")}">
            <span class="notification-item-dot" aria-hidden="true"></span>
            <span class="notification-item-body">
              <span class="notification-item-type">${escapeHtml(payload.org_name || "Your gym")}</span>
              <span class="notification-item-subject">${escapeHtml(coach)} says they coach here - confirm or decline</span>
            </span>
          </button>
        </li>`;
      }).join("")}
      ${groups.map((group) => `
        <li class="notification-item">
          <button type="button" class="notification-item-open" data-open-org-notifications="${escapeHtml(group.orgId)}" data-org-name="${escapeHtml(group.orgName)}">
            <span class="notification-item-dot" aria-hidden="true"></span>
            <span class="notification-item-body">
              <span class="notification-item-type">${escapeHtml(group.orgName)}</span>
              <span class="notification-item-subject">${group.count} unread</span>
            </span>
          </button>
        </li>
      `).join("")}
    </ul>
  `;

  for (const button of body.querySelectorAll("[data-open-gym-coaches]")) {
    button.addEventListener("click", () => {
      closeNotificationPanel();
      showGymListingSection(button.getAttribute("data-open-gym-coaches"), button.getAttribute("data-org-name"));
    });
  }

  for (const button of body.querySelectorAll("[data-open-org-notifications]")) {
    button.addEventListener("click", () => {
      closeNotificationPanel();
      const orgId = button.getAttribute("data-open-org-notifications");
      if (orgId) showMessagesSection(orgId, button.getAttribute("data-org-name"));
    });
  }
}

async function openNotificationPanel() {
  el("orgNotificationPanel").hidden = false;
  el("orgNotificationBellButton").setAttribute("aria-expanded", "true");
  el("orgNotificationPanelBody").innerHTML = '<div class="notification-loading">Loading notifications...</div>';

  try {
    const result = await api("GET", "/org/notifications");
    renderNotificationPanel(Array.isArray(result.notifications) ? result.notifications : []);
    // Opening the panel marks everything read at once - there is no
    // bulk "mark read for org X" endpoint, and building one isn't
    // proportionate for two notification types on a first version.
    await api("POST", "/org/notifications/mark-all-read", {});
    await refreshNotificationBadge();
  }
  catch (error) {
    el("orgNotificationPanelBody").innerHTML = '<div class="notification-unavailable"><p>Notifications are unavailable right now.</p></div>';
    console.error(error);
  }
}

function closeNotificationPanel() {
  el("orgNotificationPanel").hidden = true;
  el("orgNotificationBellButton").setAttribute("aria-expanded", "false");
}

function toggleNotificationPanel() {
  if (el("orgNotificationPanel").hidden) {
    openNotificationPanel().catch(console.error);
  }
  else {
    closeNotificationPanel();
  }
}

function visibilityModeLabel(mode) {
  return mode === "shared" ? "Team" : "Gym";
}

function renderOrganisations(organisations) {
  const container = el("orgList");
  if (organisations.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No organisations yet. Create one below.</p>
      </div>
    `;
    announce("kolosseum:org-organisations-rendered", { organisations: [] });
    return;
  }

  container.innerHTML = organisations.map((organisation) => `
    <article class="record-card">
      <div>
        <h3>${escapeHtml(organisation.org_name)}</h3>
        <p>Created ${escapeHtml(formatDate(organisation.created_at_iso8601))}</p>
      </div>
      <div class="record-meta">
        <span class="badge ${organisation.visibility_mode === "shared" ? "active" : "neutral"}">${visibilityModeLabel(organisation.visibility_mode)}</span>
        <button class="button secondary" type="button" data-manage-roster="${escapeHtml(organisation.org_id)}" data-org-name="${escapeHtml(organisation.org_name)}">Manage roster</button>
        <button class="button secondary" type="button" data-manage-billing="${escapeHtml(organisation.org_id)}" data-org-name="${escapeHtml(organisation.org_name)}">Manage billing</button>
        ${organisation.visibility_mode === "individual" ? `<button class="button secondary" type="button" data-gym-listing="${escapeHtml(organisation.org_id)}" data-org-name="${escapeHtml(organisation.org_name)}">Gym listing</button>` : ""}
        <button class="button secondary" type="button" data-view-athletes="${escapeHtml(organisation.org_id)}" data-org-name="${escapeHtml(organisation.org_name)}">View athletes</button>
        <button class="button secondary" type="button" data-view-progress="${escapeHtml(organisation.org_id)}" data-org-name="${escapeHtml(organisation.org_name)}">Progress</button>
        <button class="button secondary" type="button" data-view-attendance="${escapeHtml(organisation.org_id)}" data-org-name="${escapeHtml(organisation.org_name)}">Attendance</button>
        <button class="button secondary" type="button" data-view-messages="${escapeHtml(organisation.org_id)}" data-org-name="${escapeHtml(organisation.org_name)}">Messages</button>
        <button class="button secondary" type="button" data-view-audit="${escapeHtml(organisation.org_id)}" data-org-name="${escapeHtml(organisation.org_name)}">Activity log</button>
      </div>
    </article>
  `).join("");

  for (const button of container.querySelectorAll("[data-manage-roster]")) {
    button.addEventListener("click", () => {
      showRosterSection(button.getAttribute("data-manage-roster"), button.getAttribute("data-org-name"));
    });
  }

  for (const button of container.querySelectorAll("[data-gym-listing]")) {
    button.addEventListener("click", () => {
      showGymListingSection(button.getAttribute("data-gym-listing"), button.getAttribute("data-org-name"));
    });
  }

  for (const button of container.querySelectorAll("[data-manage-billing]")) {
    button.addEventListener("click", () => {
      showBillingSection(button.getAttribute("data-manage-billing"), button.getAttribute("data-org-name"));
    });
  }

  for (const button of container.querySelectorAll("[data-view-athletes]")) {
    button.addEventListener("click", () => {
      showVisibilitySection(button.getAttribute("data-view-athletes"), button.getAttribute("data-org-name"));
    });
  }

  for (const button of container.querySelectorAll("[data-view-progress]")) {
    button.addEventListener("click", () => {
      showProgressSection(button.getAttribute("data-view-progress"), button.getAttribute("data-org-name"));
    });
  }

  for (const button of container.querySelectorAll("[data-view-attendance]")) {
    button.addEventListener("click", () => {
      showAttendanceSection(button.getAttribute("data-view-attendance"), button.getAttribute("data-org-name"));
    });
  }

  for (const button of container.querySelectorAll("[data-view-messages]")) {
    button.addEventListener("click", () => {
      showMessagesSection(button.getAttribute("data-view-messages"), button.getAttribute("data-org-name"));
    });
  }

  for (const button of container.querySelectorAll("[data-view-audit]")) {
    button.addEventListener("click", () => {
      showAuditSection(button.getAttribute("data-view-audit"), button.getAttribute("data-org-name"));
    });
  }

  announce("kolosseum:org-organisations-rendered", {
    organisations: organisations.map((organisation) => ({ org_id: organisation.org_id, org_name: organisation.org_name, visibility_mode: organisation.visibility_mode }))
  });
}

function membershipStatusLabel(status) {
  if (status === "active") return "Active";
  if (status === "removed") return "Removed";
  return "Invited";
}

function renderRoster(roster) {
  const container = el("orgRosterList");
  if (roster.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No coaches invited yet. Invite one above.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = roster.map((membership) => `
    <article class="record-card">
      <div>
        <h3>${escapeHtml(membership.coach_display_name || membership.coach_user_id)}</h3>
        <p>${escapeHtml(membership.coach_email || "")}</p>
        <p class="muted small">
          Invited ${escapeHtml(formatDate(membership.invited_at_iso8601))}
          ${membership.activated_at_iso8601 ? ` &middot; Joined ${escapeHtml(formatDate(membership.activated_at_iso8601))}` : ""}
          ${membership.removed_at_iso8601 ? ` &middot; Removed ${escapeHtml(formatDate(membership.removed_at_iso8601))}` : ""}
        </p>
      </div>
      <div class="record-meta">
        <span class="badge ${membership.membership_status === "active" ? "active" : "neutral"}">${membershipStatusLabel(membership.membership_status)}</span>
        ${membership.membership_status === "removed"
          ? ""
          : `<button class="button secondary" type="button" data-remove-membership="${escapeHtml(membership.membership_id)}">Remove</button>`}
      </div>
    </article>
  `).join("");

  for (const button of container.querySelectorAll("[data-remove-membership]")) {
    button.addEventListener("click", () => {
      removeMembership(button.getAttribute("data-remove-membership")).catch(console.error);
    });
  }
}

async function refreshRoster() {
  const result = await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/roster`);
  renderRoster(Array.isArray(result.roster) ? result.roster : []);
}

function showRosterSection(orgId, orgName) {
  state.selectedOrgId = orgId;
  el("orgListSection").hidden = true;
  el("orgCreateSection").hidden = true;
  el("orgBillingSection").hidden = true;
  el("orgVisibilitySection").hidden = true;
  el("orgMessagesSection").hidden = true;
  el("orgThreadDetailSection").hidden = true;
  el("orgAuditSection").hidden = true;
  el("orgProgressSection").hidden = true;
  el("orgAttendanceSection").hidden = true;
  el("orgAttendanceDetailSection").hidden = true;
  el("orgGymListingSection").hidden = true;
  el("orgRosterSection").hidden = false;
  el("orgRosterOrgName").textContent = orgName;
  el("orgRosterInviteForm").reset();
  el("orgRosterInviteError").hidden = true;
  el("orgRosterError").hidden = true;
  refreshRoster().catch(console.error);
}

function hideRosterSection() {
  state.selectedOrgId = null;
  el("orgRosterSection").hidden = true;
  el("orgListSection").hidden = false;
  el("orgCreateSection").hidden = false;
}

function renderBillingStatus(billing) {
  const container = el("orgBillingStatus");
  container.innerHTML = `
    <article class="record-card">
      <div>
        <h3>${billing.seat_plan_configured ? `${escapeHtml(billing.seat_limit)} seats` : "No seat plan configured"}</h3>
        <p>${escapeHtml(billing.occupied_seat_count)} occupied${billing.available_seat_count === null ? "" : `, ${escapeHtml(billing.available_seat_count)} available`}</p>
      </div>
      <div class="record-meta">
        <span class="badge ${billing.seat_plan_configured ? "active" : "neutral"}">${billing.seat_plan_configured ? "Configured" : "Unrestricted"}</span>
      </div>
    </article>
  `;
}

async function refreshBilling() {
  const result = await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/billing`);
  renderBillingStatus(result.billing);
}

function showBillingSection(orgId, orgName) {
  state.selectedOrgId = orgId;
  el("orgListSection").hidden = true;
  el("orgCreateSection").hidden = true;
  el("orgRosterSection").hidden = true;
  el("orgVisibilitySection").hidden = true;
  el("orgMessagesSection").hidden = true;
  el("orgThreadDetailSection").hidden = true;
  el("orgAuditSection").hidden = true;
  el("orgProgressSection").hidden = true;
  el("orgAttendanceSection").hidden = true;
  el("orgAttendanceDetailSection").hidden = true;
  el("orgGymListingSection").hidden = true;
  el("orgBillingSection").hidden = false;
  el("orgBillingOrgName").textContent = orgName;
  el("orgBillingSeatPlanForm").reset();
  el("orgBillingError").hidden = true;
  refreshBilling().catch(console.error);
}

function hideBillingSection() {
  state.selectedOrgId = null;
  el("orgBillingSection").hidden = true;
  el("orgListSection").hidden = false;
  el("orgCreateSection").hidden = false;
}

// A gym's free listing: name, area and equipment. Athletes find it once an
// admin approves it; the owner sees how many athletes chose the gym, never
// who (gym_listing_service.ts).
const GYM_LISTING_STATUS = {
  pending: "Waiting for us to check it - athletes can't find it yet.",
  approved: "Listed - athletes can find and choose your gym.",
  rejected: "Not listed - change it and save to send it back to us.",
  hidden: "Hidden from athletes - contact support to have it listed again."
};

function renderGymListing(result) {
  const listing = result.listing;
  const status = listing ? GYM_LISTING_STATUS[listing.listing_status] || "" : "Not listed yet.";
  const note = listing?.review_note ? ` Our note: ${listing.review_note}` : "";
  el("orgGymListingStatus").textContent = `${status}${note} ${result.athletes_label}.`;
  el("orgGymListingName").value = listing?.display_name || el("orgGymListingOrgName").textContent;
  el("orgGymListingArea").value = listing?.area || "";
  const have = new Set(listing?.equipment || []);
  el("orgGymListingEquipment").innerHTML = `<fieldset class="choice-chips equipment-options"><legend>Equipment</legend>${(result.options || []).map((option) => `
    <label class="choice-chip equipment-option"><input type="checkbox" value="${escapeHtml(option.equipment_id)}" ${have.has(option.equipment_id) ? "checked" : ""} /><span>${escapeHtml(option.display_name)}</span></label>`).join("")}</fieldset>`;
}

async function refreshGymListing() {
  renderGymListing(await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/gym-listing`));
  await refreshGymCoaches();
  await refreshGymPackages();
  await refreshGymTaxDetails();
}

// The gym's packages (service_package_service.ts): name, price, what's
// included and which confirmed coaches deliver each. Athletes pay the gym
// directly.
let gymPackagesState = { packages: [], coaches: [], editing: null };

function renderGymPackages(result) {
  gymPackagesState = { ...gymPackagesState, packages: result.packages || [], coaches: result.coaches || [] };
  const packages = gymPackagesState.packages;
  el("orgGymPackages").innerHTML = packages.length === 0
    ? `<p class="muted small">No packages yet.</p>`
    : packages.map((pkg) => `
      <article class="record-row" data-package="${escapeHtml(pkg.package_id)}">
        <div>
          <strong>${escapeHtml(pkg.name)}</strong> <span class="muted">${escapeHtml(pkg.price_label)}</span>
          ${pkg.description ? `<p class="muted small">${escapeHtml(pkg.description)}</p>` : ""}
          <p class="muted small">${(pkg.includes_summary || []).map(escapeHtml).join(" · ")}</p>
          ${(pkg.delivered_by || []).length ? `<p class="muted small">With ${pkg.delivered_by.map((coach) => escapeHtml(coach.display_name)).join(", ")}</p>` : ""}
        </div>
        <div class="button-row">
          <button class="button secondary" type="button" data-edit-package="${escapeHtml(pkg.package_id)}">Edit</button>
          <button class="button secondary" type="button" data-archive-package="${escapeHtml(pkg.package_id)}">Remove</button>
        </div>
      </article>`).join("");
  for (const button of el("orgGymPackages").querySelectorAll("[data-edit-package]")) {
    button.addEventListener("click", () => openGymPackageForm(button.getAttribute("data-edit-package")));
  }
  // Remove asks once: the first tap turns the button into "Yes, remove it".
  for (const button of el("orgGymPackages").querySelectorAll("[data-archive-package]")) {
    button.addEventListener("click", () => {
      if (button.dataset.confirming !== "true") {
        button.dataset.confirming = "true";
        button.textContent = "Yes, remove it";
        return;
      }
      archiveGymPackage(button.getAttribute("data-archive-package")).catch(console.error);
    });
  }
}

async function refreshGymPackages() {
  renderGymPackages(await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/packages`));
}

function openGymPackageForm(packageId) {
  const pkg = gymPackagesState.packages.find((p) => p.package_id === packageId) || null;
  const includes = pkg?.includes || {};
  gymPackagesState.editing = packageId || "new";
  el("orgPackageName").value = pkg?.name || "";
  el("orgPackagePrice").value = pkg ? String(pkg.price) : "";
  el("orgPackageCurrency").value = pkg?.currency || "GBP";
  el("orgPackageBilling").value = pkg?.billing || "monthly";
  el("orgPackageDescription").value = pkg?.description || "";
  el("orgPackageProgramming").checked = includes.programming === true;
  el("orgPackageCheckins").value = String(includes.checkin_calls || 0);
  el("orgPackageInPerson").value = String(includes.in_person_sessions || 0);
  el("orgPackageReviews").value = includes.session_reviews || "none";
  el("orgPackageMessaging").checked = includes.messaging === true;
  const delivering = new Set((pkg?.delivered_by || []).map((coach) => coach.coach_user_id));
  el("orgPackageCoaches").innerHTML = gymPackagesState.coaches.length
    ? `<fieldset class="choice-chips"><legend>Delivered by</legend>${gymPackagesState.coaches.map((coach) => `
      <label class="choice-chip"><input type="checkbox" value="${escapeHtml(coach.coach_user_id)}" ${delivering.has(coach.coach_user_id) ? "checked" : ""} /><span>${escapeHtml(coach.display_name)}</span></label>`).join("")}</fieldset>`
    : `<p class="muted small">Confirm coaches above to name who delivers it.</p>`;
  el("orgGymPackagesError").hidden = true;
  el("orgGymPackageForm").hidden = false;
  el("orgAddPackageButton").hidden = true;
}

function closeGymPackageForm() {
  gymPackagesState.editing = null;
  el("orgGymPackageForm").hidden = true;
  el("orgAddPackageButton").hidden = false;
}

async function saveGymPackageForm(event) {
  event.preventDefault();
  const errorEl = el("orgGymPackagesError");
  const button = event.target.querySelector("button[type=submit]");
  errorEl.hidden = true;
  button.disabled = true;
  const body = {
    name: el("orgPackageName").value,
    price: Number(el("orgPackagePrice").value),
    currency: el("orgPackageCurrency").value,
    billing: el("orgPackageBilling").value,
    description: el("orgPackageDescription").value,
    includes: {
      programming: el("orgPackageProgramming").checked,
      checkin_calls: Number(el("orgPackageCheckins").value || 0),
      in_person_sessions: Number(el("orgPackageInPerson").value || 0),
      session_reviews: el("orgPackageReviews").value,
      messaging: el("orgPackageMessaging").checked
    },
    delivered_by: [...el("orgPackageCoaches").querySelectorAll("input:checked")].map((input) => input.value)
  };
  const editing = gymPackagesState.editing;
  const base = `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/packages`;
  try {
    renderGymPackages(editing && editing !== "new"
      ? await api("PUT", `${base}/${encodeURIComponent(editing)}`, body)
      : await api("POST", base, body));
    closeGymPackageForm();
  }
  catch (error) {
    errorEl.textContent = error.fieldErrors ? Object.values(error.fieldErrors).join(" ") : "The package couldn't be saved. Try again.";
    errorEl.hidden = false;
    console.error(error);
  }
  finally {
    button.disabled = false;
  }
}

async function archiveGymPackage(packageId) {
  const errorEl = el("orgGymPackagesError");
  errorEl.hidden = true;
  try {
    renderGymPackages(await api("POST", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/packages/${encodeURIComponent(packageId)}/archive`, {}));
  }
  catch (error) {
    errorEl.textContent = "That couldn't be removed. Try again.";
    errorEl.hidden = false;
    throw error;
  }
}

// The gym's tax details (seller_tax_service.ts), for Kolosseum's yearly
// report to HMRC of what the gym is paid through its packages. Asked for
// once athletes are on one of its packages. The tax number shows masked.
const GYM_TAX_NUMBER_LABEL = { nino: "National Insurance number", utr: "UTR", other: "Tax number" };
let gymTaxState = { details: null };

function maskTaxNumber(value) {
  const raw = String(value ?? "");
  return raw.length > 4 ? `${raw.slice(0, 2)}${"\u2022".repeat(raw.length - 5)}${raw.slice(-3)}` : raw;
}

function gymTaxSellerType() {
  return document.querySelector("input[name=orgGymTaxSellerType]:checked")?.value || "company";
}

function showGymTaxSellerType() {
  const company = gymTaxSellerType() === "company";
  el("orgGymTaxNameLabel").textContent = company ? "Company name (as registered)" : "Owner's full legal name";
  el("orgGymTaxAddressLabel").textContent = company ? "Registered address" : "Owner's home address";
  el("orgGymTaxCompanyField").hidden = !company;
  el("orgGymTaxBirthField").hidden = company;
}

function renderGymTaxDetails(result, notice) {
  const details = result.tax_details || null;
  gymTaxState = { details };
  el("orgGymTaxStatus").className = !details && result.sells_packages ? "field-error" : "muted small";
  el("orgGymTaxStatus").textContent = notice
    || (details ? "" : result.sells_packages ? "Athletes are on your gym's packages - add its tax details." : "Not added yet. You'll need these once athletes are on your gym's packages.");
  el("orgGymTaxSummary").innerHTML = details ? `
    <p><strong>${escapeHtml(details.legal_name)}</strong>${details.seller_type === "company" ? ` - company ${escapeHtml(details.company_number || "")}` : ""}</p>
    <p class="muted small">${[details.address_line1, details.address_line2, details.city, details.postcode].filter(Boolean).map(escapeHtml).join(", ")}</p>
    ${details.tax_number ? `<p class="muted small">${escapeHtml(GYM_TAX_NUMBER_LABEL[details.tax_number_type] || "Tax number")}: ${escapeHtml(maskTaxNumber(details.tax_number))}</p>` : ""}
    ${details.vat_number ? `<p class="muted small">VAT: ${escapeHtml(details.vat_number)}</p>` : ""}` : "";
  el("orgGymTaxEditButton").textContent = details ? "Change tax details" : "Add tax details";
}

async function refreshGymTaxDetails() {
  closeGymTaxForm();
  renderGymTaxDetails(await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/tax-details`));
}

function openGymTaxForm() {
  const details = gymTaxState.details || {};
  const type = details.seller_type || "company";
  for (const input of document.querySelectorAll("input[name=orgGymTaxSellerType]")) input.checked = input.value === type;
  el("orgGymTaxLegalName").value = details.legal_name || "";
  el("orgGymTaxCompanyNumber").value = details.company_number || "";
  el("orgGymTaxDateOfBirth").value = details.date_of_birth || "";
  el("orgGymTaxNumberType").value = details.tax_number_type || (type === "company" ? "" : "utr");
  el("orgGymTaxNumber").value = details.tax_number || "";
  el("orgGymTaxVat").value = details.vat_number || "";
  el("orgGymTaxAddress1").value = details.address_line1 || "";
  el("orgGymTaxAddress2").value = details.address_line2 || "";
  el("orgGymTaxCity").value = details.city || "";
  el("orgGymTaxPostcode").value = details.postcode || "";
  el("orgGymTaxCountry").value = details.country || "GB";
  showGymTaxSellerType();
  el("orgGymTaxError").hidden = true;
  el("orgGymTaxForm").hidden = false;
  el("orgGymTaxEditButton").hidden = true;
}

function closeGymTaxForm() {
  el("orgGymTaxForm").hidden = true;
  el("orgGymTaxEditButton").hidden = false;
}

async function saveGymTaxForm(event) {
  event.preventDefault();
  const errorEl = el("orgGymTaxError");
  const button = event.target.querySelector("button[type=submit]");
  errorEl.hidden = true;
  button.disabled = true;
  const company = gymTaxSellerType() === "company";
  const body = {
    seller_type: gymTaxSellerType(),
    legal_name: el("orgGymTaxLegalName").value,
    company_number: company ? el("orgGymTaxCompanyNumber").value : "",
    date_of_birth: company ? "" : el("orgGymTaxDateOfBirth").value,
    tax_number_type: el("orgGymTaxNumberType").value,
    tax_number: el("orgGymTaxNumber").value,
    vat_number: el("orgGymTaxVat").value,
    address_line1: el("orgGymTaxAddress1").value,
    address_line2: el("orgGymTaxAddress2").value,
    city: el("orgGymTaxCity").value,
    postcode: el("orgGymTaxPostcode").value,
    country: el("orgGymTaxCountry").value
  };
  try {
    const result = await api("PUT", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/tax-details`, body);
    closeGymTaxForm();
    renderGymTaxDetails(result, "Tax details saved.");
  }
  catch (error) {
    errorEl.textContent = error.fieldErrors ? Object.values(error.fieldErrors).join(" ") : "The tax details couldn't be saved. Try again.";
    errorEl.hidden = false;
    console.error(error);
  }
  finally {
    button.disabled = false;
  }
}

// Coaches who say they work out of the gym: confirm, decline, or remove
// (coach_gym_service.ts). Name and business name only.
const GYM_COACH_ACTIONS = {
  pending: [["confirm", "Confirm", "primary"], ["decline", "Decline", "secondary"]],
  confirmed: [["remove", "Remove", "secondary"]]
};

function renderGymCoaches(result) {
  const coaches = result.coaches || [];
  el("orgGymCoaches").innerHTML = coaches.length === 0
    ? `<p class="muted small">No coaches have linked to your gym yet.</p>`
    : coaches.map((coach) => `
      <article class="record-row">
        <div>
          <strong>${escapeHtml(coach.display_name)}${coach.business_name ? ` · ${escapeHtml(coach.business_name)}` : ""}</strong>
          <p class="muted small">${coach.link_status === "pending" ? "Waiting for you to confirm" : "Confirmed"}</p>
        </div>
        <div class="button-row">${(GYM_COACH_ACTIONS[coach.link_status] || []).map(([decision, label, tone]) => `
          <button class="button ${tone}" type="button" data-gym-coach="${escapeHtml(coach.coach_gym_id)}" data-decision="${decision}">${label}</button>`).join("")}
        </div>
      </article>`).join("");
  for (const button of el("orgGymCoaches").querySelectorAll("[data-gym-coach]")) {
    button.addEventListener("click", () => decideGymCoach(button).catch(console.error));
  }
}

async function refreshGymCoaches() {
  renderGymCoaches(await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/gym-coaches`));
}

async function decideGymCoach(button) {
  const errorEl = el("orgGymCoachesError");
  errorEl.hidden = true;
  button.disabled = true;
  try {
    renderGymCoaches(await api("POST", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/gym-coaches/${encodeURIComponent(button.getAttribute("data-gym-coach"))}/decision`, {
      decision: button.getAttribute("data-decision")
    }));
  }
  catch (error) {
    errorEl.textContent = "That couldn't be saved. Try again.";
    errorEl.hidden = false;
    button.disabled = false;
    console.error(error);
  }
}

function showGymListingSection(orgId, orgName) {
  state.selectedOrgId = orgId;
  for (const id of ["orgListSection", "orgCreateSection", "orgRosterSection", "orgBillingSection", "orgVisibilitySection", "orgMessagesSection", "orgThreadDetailSection", "orgAuditSection", "orgProgressSection", "orgAttendanceSection", "orgAttendanceDetailSection"]) el(id).hidden = true;
  el("orgGymListingSection").hidden = false;
  el("orgGymListingOrgName").textContent = orgName;
  el("orgGymListingError").hidden = true;
  el("orgGymListingStatus").textContent = "Loading...";
  el("orgGymListingEquipment").innerHTML = "";
  el("orgGymCoaches").innerHTML = "";
  el("orgGymCoachesError").hidden = true;
  el("orgGymPackages").innerHTML = "";
  closeGymPackageForm();
  refreshGymListing().catch((error) => {
    el("orgGymListingStatus").textContent = "";
    el("orgGymListingError").textContent = "The listing couldn't be loaded. Try again.";
    el("orgGymListingError").hidden = false;
    console.error(error);
  });
}

function hideGymListingSection() {
  state.selectedOrgId = null;
  el("orgGymListingSection").hidden = true;
  el("orgListSection").hidden = false;
  el("orgCreateSection").hidden = false;
}

async function saveGymListingForm(event) {
  event.preventDefault();
  const errorEl = el("orgGymListingError");
  const button = event.target.querySelector("button[type=submit]");
  errorEl.hidden = true;
  button.disabled = true;
  try {
    const equipment = [...el("orgGymListingEquipment").querySelectorAll("input:checked")].map((input) => input.value);
    renderGymListing(await api("PUT", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/gym-listing`, {
      display_name: el("orgGymListingName").value, area: el("orgGymListingArea").value, equipment
    }));
  }
  catch (error) {
    errorEl.textContent = error.fieldErrors ? Object.values(error.fieldErrors).join(" ") : "The listing couldn't be saved. Try again.";
    errorEl.hidden = false;
    console.error(error);
  }
  finally {
    button.disabled = false;
  }
}

function relationshipStateLabel(relationshipState) {
  if (relationshipState === "accepted") return "Active";
  if (relationshipState === "invited") return "Invited";
  if (relationshipState === "declined") return "Declined";
  if (relationshipState === "revoked") return "Revoked";
  return "Expired";
}

function coachLabel(coachUserId, coachNamesById) {
  return coachNamesById.get(coachUserId) || coachUserId;
}

function renderVisibility(visibility, coachNamesById) {
  const container = el("orgVisibilityList");
  if (visibility.coaches.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No coaches on this organisation's roster yet.</p>
      </div>
    `;
    return;
  }

  if (visibility.visibility_mode === "individual") {
    container.innerHTML = visibility.coaches.map((coach) => `
      <article class="record-card">
        <div>
          <h3>${escapeHtml(coachLabel(coach.coach_user_id, coachNamesById))}</h3>
          <p>${escapeHtml(coach.active_athlete_count)} active, ${escapeHtml(coach.invited_athlete_count)} invited</p>
        </div>
        <div class="record-meta">
          <span class="badge ${coach.membership_status === "active" ? "active" : "neutral"}">${membershipStatusLabel(coach.membership_status)}</span>
        </div>
      </article>
    `).join("");
    return;
  }

  container.innerHTML = visibility.coaches.map((coach) => `
    <article class="record-card">
      <div>
        <h3>${escapeHtml(coachLabel(coach.coach_user_id, coachNamesById))}</h3>
        ${coach.athletes.length === 0 ? "<p>No athletes yet.</p>" : coach.athletes.map((athlete) => `
          <div class="record-row">
            <p>
              ${escapeHtml(athlete.display_name)} (${escapeHtml(athlete.email || "no email")}) - ${escapeHtml(relationshipStateLabel(athlete.relationship_state))}
              ${athlete.activity_id ? ` · ${escapeHtml(String(athlete.activity_id).replaceAll("_", " "))}` : " · No activity declared"}
            </p>
            ${athlete.activity_id ? positionSelectHtml(athlete.activity_id, athlete.position, athlete.athlete_user_id) : ""}
          </div>
        `).join("")}
      </div>
      <div class="record-meta">
        <span class="badge ${coach.membership_status === "active" ? "active" : "neutral"}">${membershipStatusLabel(coach.membership_status)}</span>
      </div>
    </article>
  `).join("");

  for (const button of container.querySelectorAll("[data-position-override]")) {
    button.addEventListener("click", () => {
      const athleteUserId = button.getAttribute("data-position-override");
      const select = container.querySelector(`[data-position-select="${CSS.escape(athleteUserId)}"]`);
      const position = select ? select.value : "";
      if (!position) return;
      updateAthletePosition(athleteUserId, position).catch(console.error);
    });
  }
}

async function updateAthletePosition(athleteUserId, position) {
  el("orgVisibilityError").hidden = true;
  try {
    await api(
      "POST",
      `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/athletes/${encodeURIComponent(athleteUserId)}/position-override`,
      { position }
    );
    await refreshVisibility();
  }
  catch (error) {
    el("orgVisibilityError").hidden = false;
    el("orgVisibilityError").textContent = "Could not update the athlete's position.";
    console.error(error);
  }
}

async function refreshVisibility() {
  const [rosterResult, visibilityResult] = await Promise.all([
    api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/roster`),
    api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/athlete-visibility`)
  ]);

  const coachNamesById = new Map();
  for (const membership of Array.isArray(rosterResult.roster) ? rosterResult.roster : []) {
    if (membership.coach_display_name) coachNamesById.set(membership.coach_user_id, membership.coach_display_name);
  }

  renderVisibility(visibilityResult.visibility, coachNamesById);
}

function showVisibilitySection(orgId, orgName) {
  state.selectedOrgId = orgId;
  el("orgListSection").hidden = true;
  el("orgCreateSection").hidden = true;
  el("orgRosterSection").hidden = true;
  el("orgBillingSection").hidden = true;
  el("orgMessagesSection").hidden = true;
  el("orgThreadDetailSection").hidden = true;
  el("orgAuditSection").hidden = true;
  el("orgProgressSection").hidden = true;
  el("orgAttendanceSection").hidden = true;
  el("orgAttendanceDetailSection").hidden = true;
  el("orgGymListingSection").hidden = true;
  el("orgVisibilitySection").hidden = false;
  el("orgVisibilityOrgName").textContent = orgName;
  el("orgVisibilityRosterExportLink").href = `/org/organisations/${encodeURIComponent(orgId)}/athlete-visibility/export.csv`;
  el("orgVisibilityError").hidden = true;
  refreshVisibility().catch((error) => {
    el("orgVisibilityError").hidden = false;
    el("orgVisibilityError").textContent = "Could not load athlete visibility.";
    console.error(error);
  });
}

function hideVisibilitySection() {
  state.selectedOrgId = null;
  el("orgVisibilitySection").hidden = true;
  el("orgListSection").hidden = false;
  el("orgCreateSection").hidden = false;
}

// Progress graphs slice 4 - an org-wide progress rollup, one compact
// adherence chart per accepted athlete across every coach on this
// organisation's roster. Only ever populated for a 'shared'-mode
// ("team") org - an 'individual'-mode ("gym") org's rollup call always
// rejects with org_progress_rollup_not_available_for_individual_org,
// shown here as a factual explanation rather than a generic error (the
// "Progress" button itself always renders for every organisation,
// matching the existing "View athletes" button precedent - the server
// decides what comes back, never the client).
//
// renderLineChartSvg/adherenceSeriesPoints below deliberately duplicate
// public/app-src/components/LineChart.tsx's geometry and design exactly
// (same viewBox width, same padding, the same single-point-is-a-dot
// rule, the same default color cycle reusing the identical CSS custom
// properties from public/app/styles.css, which this app already links -
// see index.html) rather than being imported from a shared module: this
// file is a deliberately standalone, import-free module (see "org.js is
// wholly separate..." below), and public/org/ has no bundler in any case
// to share a .tsx React component with.
const PROGRESS_CHART_COLORS = ["var(--k-accent)", "var(--k-warning)", "var(--k-danger)", "var(--k-accent-bright)"];
const PROGRESS_CHART_VIEWBOX_WIDTH = 300;

function progressChartCoordinate(point, index, total, height, minValue, valueRange, paddingY) {
  const x = total > 1 ? (index / (total - 1)) * PROGRESS_CHART_VIEWBOX_WIDTH : PROGRESS_CHART_VIEWBOX_WIDTH / 2;
  const y = height - paddingY - ((point.value - minValue) / valueRange) * (height - paddingY * 2);
  return { x, y };
}

function progressChartPathFor(points, height, minValue, valueRange, paddingY) {
  return points
    .map((point, index) => {
      const { x, y } = progressChartCoordinate(point, index, points.length, height, minValue, valueRange, paddingY);
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

// series: [{ id, label, color?, points: [{ date, value }] }]
function renderLineChartSvg(series, options = {}) {
  const height = options.height ?? 80;
  const compact = options.compact ?? false;
  const emptyLabel = options.emptyLabel ?? "Not enough data yet.";

  const nonEmptySeries = series.filter((entry) => entry.points.length > 0);
  if (nonEmptySeries.length === 0) {
    return `<div class="empty-state compact-empty"><p>${escapeHtml(emptyLabel)}</p></div>`;
  }

  const allValues = nonEmptySeries.flatMap((entry) => entry.points.map((point) => point.value));
  const minValue = Math.min(...allValues);
  const maxValue = Math.max(...allValues);
  const valueRange = maxValue - minValue || 1;
  const paddingY = compact ? 4 : 10;

  const marks = nonEmptySeries.map((entry, seriesIndex) => {
    const color = entry.color ?? PROGRESS_CHART_COLORS[seriesIndex % PROGRESS_CHART_COLORS.length];
    if (entry.points.length === 1) {
      const { x, y } = progressChartCoordinate(entry.points[0], 0, 1, height, minValue, valueRange, paddingY);
      return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="3" fill="${color}" />`;
    }
    return `<path d="${progressChartPathFor(entry.points, height, minValue, valueRange, paddingY)}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />`;
  }).join("");

  const legend = !compact && nonEmptySeries.length > 1
    ? `<div class="line-chart-legend">${nonEmptySeries.map((entry, seriesIndex) => {
        const color = entry.color ?? PROGRESS_CHART_COLORS[seriesIndex % PROGRESS_CHART_COLORS.length];
        return `<span class="line-chart-legend-item"><span class="line-chart-legend-swatch" style="background:${color}"></span>${escapeHtml(entry.label)}</span>`;
      }).join("")}</div>`
    : "";

  const ariaLabel = nonEmptySeries.map((entry) => entry.label).join(", ");

  return `
    <div class="line-chart${compact ? " line-chart-compact" : ""}">
      <svg viewBox="0 0 ${PROGRESS_CHART_VIEWBOX_WIDTH} ${height}" preserveAspectRatio="none" style="width:100%;height:${height}px;display:block" role="img" aria-label="${escapeHtml(ariaLabel)}">
        ${marks}
      </svg>
      ${legend}
    </div>
  `;
}

// Mirrors CoachProgressOverviewPanel.tsx's adherenceSeriesPoints() exactly -
// the one compact metric every athlete has data for, filtering out any
// window with no adherence_percentage to plot.
function adherenceSeriesPoints(insights) {
  const series = insights?.session_adherence?.series;
  if (!Array.isArray(series)) return [];
  return series
    .filter((window) => window.adherence_percentage !== null)
    .map((window) => ({ date: String(window.window_end_date ?? ""), value: Number(window.adherence_percentage) }));
}

// Progress graphs slice 5 - an "individual"-mode ("gym") org's rollup
// never carries an athlete_user_id, display_name or email (see
// org_progress_rollup_service.ts's own DEV NOTE) - only a per-coach
// AVERAGE adherence trend, itself withheld (insufficient_cohort) until
// enough athletes contribute that the average could not trivially be
// reverse-engineered to reveal one specific athlete's own number.
function aggregateAdherenceSeriesPoints(coach) {
  return (coach.adherence_series || [])
    .filter((window) => window.average_adherence_percentage !== null)
    .map((window) => ({ date: window.window_end_date, value: window.average_adherence_percentage }));
}

function renderAggregateProgress(coaches, coachNamesById) {
  const container = el("orgProgressList");
  if (coaches.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No coaches on this organisation's roster yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = coaches.map((coach) => `
    <article class="record-card">
      <div class="record-meta">
        <span class="badge ${coach.insufficient_cohort ? "neutral" : "active"}">${coach.insufficient_cohort ? "Unavailable" : "Average adherence"}</span>
      </div>
      <div>
        <h3>${escapeHtml(coachLabel(coach.coach_user_id, coachNamesById))}</h3>
        <p class="muted small">${escapeHtml(coach.active_athlete_count)} active athlete${coach.active_athlete_count === 1 ? "" : "s"}</p>
      </div>
      ${coach.insufficient_cohort
        ? `<div class="empty-state compact-empty"><p>Not enough athletes yet for a privacy-safe average (fewer than 3).</p></div>`
        : renderLineChartSvg(
            [{ id: "average-adherence", label: "Average adherence %", points: aggregateAdherenceSeriesPoints(coach) }],
            { compact: true, emptyLabel: "Not enough sessions to chart yet." }
          )}
    </article>
  `).join("");
}

function renderRosterProgress(coaches, coachNamesById) {
  const container = el("orgProgressList");
  const athleteCount = coaches.reduce((total, coach) => total + coach.athletes.length, 0);

  if (athleteCount === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No connected athletes yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = coaches.flatMap((coach) =>
    coach.athletes.map((athlete) => `
      <article class="record-card">
        <div class="record-meta">
          <span class="badge neutral">${athlete.insights ? "Adherence" : "Unavailable"}</span>
        </div>
        <div>
          <h3>${escapeHtml(athlete.display_name)}</h3>
          <p class="muted small">Coached by ${escapeHtml(coachLabel(coach.coach_user_id, coachNamesById))}</p>
        </div>
        ${renderLineChartSvg(
          [{ id: "adherence", label: "Adherence %", points: adherenceSeriesPoints(athlete.insights) }],
          {
            compact: true,
            emptyLabel: athlete.insights
              ? "Not enough sessions to chart yet."
              : "Progress could not be loaded for this athlete."
          }
        )}
      </article>
    `)
  ).join("");
}

function renderProgress(rollup, coachNamesById) {
  const coaches = Array.isArray(rollup.coaches) ? rollup.coaches : [];
  if (rollup.visibility_mode === "individual") {
    renderAggregateProgress(coaches, coachNamesById);
    return;
  }
  renderRosterProgress(coaches, coachNamesById);
}

// Organisation analysis (getOrgAnalysis): the group summed up with next
// steps, by coach (and by position for a team), and every athlete for a
// team. A gym ('individual') shows averages only, withheld under 3 athletes
// with logged training; pain is never shown beyond a team's count.
const ORG_LEVEL_LABEL = { alert: "Red flag", watch: "Amber flag", good: "Going well", info: "Note" };
const orgShow = (value, suffix = "") => (typeof value === "number" && Number.isFinite(value) ? `${value}${suffix}` : "–");

function renderOrgFindings(findings) {
  if (!findings.length) return `<p class="muted small">Nothing stands out yet - more logged sessions will show patterns.</p>`;
  return `<ul class="analysis-findings">${findings.map((finding) => `
    <li class="analysis-finding is-${escapeHtml(finding.level)}">
      <span class="analysis-finding-level">${escapeHtml(ORG_LEVEL_LABEL[finding.level] || "Note")}</span>
      <span class="analysis-finding-body"><span>${escapeHtml(finding.text)}</span>${finding.evidence ? `<span class="analysis-finding-evidence">${escapeHtml(finding.evidence)}</span>` : ""}</span>
    </li>`).join("")}</ul>`;
}

function renderOrgTiles(summary) {
  const tile = (label, value, note) => `<div class="report-tile"><span class="report-tile-label">${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${note ? `<span class="report-tile-usual">${escapeHtml(note)}</span>` : ""}</div>`;
  const status = summary.status || {};
  const load = summary.load || {};
  const lifts = summary.lifts || {};
  return `<div class="report-tiles">
    ${tile("Athletes", `${orgShow(summary.trained)} of ${orgShow(summary.athletes)}`, "trained in the last 8 weeks")}
    ${tile("Need a look", orgShow(status.needs_a_look), `${orgShow(status.keep_an_eye_on)} to keep an eye on`)}
    ${tile("Sessions done (avg)", orgShow((summary.adherence || {}).average_pct, "%"), "On track: 90%+")}
    ${tile("Load vs usual (avg)", typeof load.average_ratio === "number" ? `${load.average_ratio}×` : "–", `Normal 0.8-1.3× · ${orgShow(load.high)} big jumps`)}
    ${tile("Low readiness", orgShow((summary.readiness || {}).low), "well below their own normal")}
    ${summary.pain ? tile("Recurring pain", orgShow(summary.pain.athletes_with_recurring_pain), "details with their coach") : ""}
    ${tile("Main lifts", `${orgShow(lifts.rising)} ↑ · ${orgShow(lifts.falling)} ↓`, `${orgShow(lifts.plateau)} stalled`)}
  </div>`;
}

function renderOrgGroups(title, groups, labelOf) {
  if (!groups.length) return "";
  return `<h3>${escapeHtml(title)}</h3>
    <div class="analysis-table-wrap"><table class="analysis-table">
      <thead><tr><th>Group</th><th>Need a look</th><th>Sessions done</th><th>Load vs usual</th><th>Low readiness</th><th>What stands out</th></tr></thead>
      <tbody>${groups.map((group) => {
        if (group.withheld) return `<tr><td>${escapeHtml(labelOf(group))}</td><td colspan="5" class="muted small">Fewer than 3 athletes with logged training - not shown, to keep athletes private.</td></tr>`;
        const summary = group.summary || {};
        const top = (group.findings || []).find((finding) => finding.level === "alert" || finding.level === "watch");
        return `<tr><td>${escapeHtml(labelOf(group))}</td><td>${orgShow((summary.status || {}).needs_a_look)}</td><td>${orgShow((summary.adherence || {}).average_pct, "%")}</td><td>${typeof (summary.load || {}).average_ratio === "number" ? `${summary.load.average_ratio}×` : "–"}</td><td>${orgShow((summary.readiness || {}).low)}</td><td class="small">${escapeHtml(top ? top.text : "Nothing stands out")}</td></tr>`;
      }).join("")}</tbody>
    </table></div>`;
}

function renderOrgAthletes(athletes) {
  if (!athletes.length) return "";
  const status = (row) => {
    const attention = Number(row.attention || 0);
    if (!row.last_session && attention === 0) return ["No training yet", "info"];
    return attention >= 3 ? ["Red flag", "alert"] : attention >= 1 ? ["Amber flag", "watch"] : ["No flags", "good"];
  };
  return `<h3>Every athlete</h3>
    <div class="analysis-table-wrap"><table class="analysis-table analysis-roster">
      <thead><tr><th>Athlete</th><th>Status</th><th>What stands out</th><th>Coach</th><th>Sessions</th><th>Load vs usual</th></tr></thead>
      <tbody>${athletes.map((row) => {
        const [label, level] = status(row);
        const top = (row.findings || []).find((finding) => finding.level === "alert" || finding.level === "watch");
        const ratio = (row.load || {}).acute_chronic;
        return `<tr><td>${escapeHtml(row.display_name)}</td><td><span class="analysis-status is-${level}">${label}</span></td><td class="small">${escapeHtml(top ? top.text : row.last_session ? "No flags" : "No sessions logged in the last 8 weeks")}</td><td>${escapeHtml(row.coach_name || "Coach")}</td><td>${orgShow((row.adherence || {}).latest_pct, "%")}</td><td>${typeof ratio === "number" ? `${ratio}×` : "–"}</td></tr>`;
      }).join("")}</tbody>
    </table></div>`;
}

// The head coach: one active coach the owner names. If you coach too, invite
// your own coach account, accept it from that account, then name it here -
// you'll see the organisation from your coaching workspace.
function renderHeadCoach(analysis, activeCoaches, coachNamesById) {
  const gym = analysis.visibility_mode === "individual";
  const current = analysis.head_coach_user_id || "";
  const options = activeCoaches.map((coach) => `<option value="${escapeHtml(coach.coach_user_id)}" ${coach.coach_user_id === current ? "selected" : ""}>${escapeHtml(coachLabel(coach.coach_user_id, coachNamesById))}</option>`).join("");
  return `<div class="org-head-coach" data-testid="org-head-coach">
    <h3>Head coach</h3>
    <p class="muted small">${gym
      ? "The head coach sees this gym's analysis in their own coaching workspace - the same averages you see, never another coach's athletes."
      : "The head coach can open every athlete in the team in full from their coaching workspace."} If you coach too: invite your own coach account, accept it from that account, then choose it here.</p>
    <div class="button-row">
      <select id="orgHeadCoachSelect" aria-label="Head coach"><option value="">No head coach</option>${options}</select>
      <button id="orgHeadCoachSave" class="button secondary" type="button">Save</button>
    </div>
    <p id="orgHeadCoachStatus" class="muted small" role="status"></p>
  </div>`;
}

function wireHeadCoach() {
  const button = el("orgHeadCoachSave");
  if (!button) return;
  button.addEventListener("click", async () => {
    const status = el("orgHeadCoachStatus");
    button.disabled = true;
    try {
      const coachUserId = el("orgHeadCoachSelect").value;
      await api("POST", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/head-coach`, { coach_user_id: coachUserId || null });
      status.textContent = coachUserId ? "Head coach saved." : "Head coach cleared.";
    }
    catch (error) {
      status.textContent = "The head coach couldn't be saved - they must be an active coach of this organisation.";
      console.error(error);
    }
    finally {
      button.disabled = false;
    }
  });
}

// The medical lead: the team's physio or doctor, with a coach account in the
// organisation. They keep the team's injury log and stand-downs and see
// nothing else of the athletes'. Team organisations only.
function renderMedicalLead(analysis, activeCoaches, coachNamesById) {
  if (analysis.visibility_mode !== "shared") return "";
  const current = analysis.medical_lead_user_id || "";
  const options = activeCoaches.map((coach) => `<option value="${escapeHtml(coach.coach_user_id)}" ${coach.coach_user_id === current ? "selected" : ""}>${escapeHtml(coachLabel(coach.coach_user_id, coachNamesById))}</option>`).join("");
  return `<div class="org-head-coach" data-testid="org-medical-lead">
    <h3>Medical lead</h3>
    <p class="muted small">Your physio or doctor, with a coach account in this team. They keep every athlete's injury log and medical stand-downs from their coaching workspace, and see nothing else of the athletes'. You only ever see whether an athlete is available.</p>
    <div class="button-row">
      <select id="orgMedicalLeadSelect" aria-label="Medical lead"><option value="">No medical lead</option>${options}</select>
      <button id="orgMedicalLeadSave" class="button secondary" type="button">Save</button>
    </div>
    <p id="orgMedicalLeadStatus" class="muted small" role="status"></p>
  </div>`;
}

function wireMedicalLead() {
  const button = el("orgMedicalLeadSave");
  if (!button) return;
  button.addEventListener("click", async () => {
    const status = el("orgMedicalLeadStatus");
    button.disabled = true;
    try {
      const coachUserId = el("orgMedicalLeadSelect").value;
      await api("POST", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/medical-lead`, { coach_user_id: coachUserId || null });
      status.textContent = coachUserId ? "Medical lead saved." : "Medical lead cleared.";
    }
    catch (error) {
      status.textContent = "The medical lead couldn't be saved - they must be an active coach of this team.";
      console.error(error);
    }
    finally {
      button.disabled = false;
    }
  });
}

function renderOrgAnalysis(analysis, coachNamesById, activeCoaches = []) {
  const container = el("orgAnalysis");
  const gym = analysis.visibility_mode === "individual";
  const coachName = (group) => {
    const id = group.coach_user_id || group.key;
    return `${coachLabel(id, coachNamesById)}${id && id === analysis.head_coach_user_id ? " (head coach)" : ""}`;
  };
  const intro = gym
    ? `<p class="muted small">A gym's coaches keep their athletes private: this shows averages only, and nothing for a coach with fewer than 3 athletes training.</p>`
    : `<p class="muted small">The whole organisation over the last 8 weeks. Any athlete's pain detail stays with their own coach.</p>`;
  if (gym && !analysis.summary) {
    container.innerHTML = `${intro}<div class="empty-state compact-empty"><p>Not enough athletes with logged training yet for a privacy-safe summary (fewer than 3).</p></div>${renderHeadCoach(analysis, activeCoaches, coachNamesById)}`;
    wireHeadCoach();
    return;
  }
  container.innerHTML = `
    <h3>What stands out</h3>
    ${intro}
    ${renderOrgFindings(analysis.findings || [])}
    ${renderOrgTiles(analysis.summary || {})}
    ${renderOrgGroups("By coach", analysis.by_coach || [], coachName)}
    ${gym ? "" : renderOrgGroups("By position", (analysis.by_position || []).length > 1 ? analysis.by_position : [], (group) => group.label)}
    ${gym ? "" : renderOrgAthletes(analysis.athletes || [])}
    ${renderHeadCoach(analysis, activeCoaches, coachNamesById)}
    ${renderMedicalLead(analysis, activeCoaches, coachNamesById)}
  `;
  wireHeadCoach();
  wireMedicalLead();
}

async function refreshProgress() {
  const rosterResult = await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/roster`);
  const coachNamesById = new Map();
  for (const membership of Array.isArray(rosterResult.roster) ? rosterResult.roster : []) {
    if (membership.coach_display_name) coachNamesById.set(membership.coach_user_id, membership.coach_display_name);
  }
  const activeCoaches = (Array.isArray(rosterResult.roster) ? rosterResult.roster : []).filter((membership) => membership.membership_status === "active");

  const [result, analysis] = await Promise.all([
    api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/progress-rollup`),
    api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/analysis`).catch(() => null)
  ]);
  if (analysis && analysis.analysis) renderOrgAnalysis(analysis.analysis, coachNamesById, activeCoaches);
  else el("orgAnalysis").innerHTML = `<p class="muted small">The analysis could not be loaded.</p>`;
  renderProgress(result.rollup, coachNamesById);
}

function showProgressSection(orgId, orgName) {
  state.selectedOrgId = orgId;
  el("orgListSection").hidden = true;
  el("orgCreateSection").hidden = true;
  el("orgRosterSection").hidden = true;
  el("orgBillingSection").hidden = true;
  el("orgVisibilitySection").hidden = true;
  el("orgMessagesSection").hidden = true;
  el("orgThreadDetailSection").hidden = true;
  el("orgAuditSection").hidden = true;
  el("orgAttendanceSection").hidden = true;
  el("orgAttendanceDetailSection").hidden = true;
  el("orgGymListingSection").hidden = true;
  el("orgProgressSection").hidden = false;
  el("orgProgressOrgName").textContent = orgName;
  el("orgProgressError").hidden = true;
  el("orgProgressList").innerHTML = "";
  el("orgAnalysis").innerHTML = `<p class="muted">Working out the patterns…</p>`;
  refreshProgress().catch((error) => {
    el("orgProgressError").hidden = false;
    el("orgProgressError").textContent = "Could not load progress data.";
    console.error(error);
  });
}

function hideProgressSection() {
  state.selectedOrgId = null;
  el("orgProgressSection").hidden = true;
  el("orgAttendanceSection").hidden = true;
  el("orgAttendanceDetailSection").hidden = true;
  el("orgGymListingSection").hidden = true;
  el("orgListSection").hidden = false;
  el("orgCreateSection").hidden = false;
}

// Attendance events slice 4 - gym-mode (individual-visibility) org-wide
// events, org-owner-only. Mirrors the "View athletes"/"Progress" pattern
// exactly: the Attendance button always renders for every organisation
// (the server decides what's allowed, never the client), and a
// shared-mode org's create attempt is shown as a factual explanation
// rather than a generic error. Creation deliberately has NO athlete
// picker - see attendance_event_gym_roster_service.ts's own DEV NOTE for
// why every currently-accepted athlete across the org's active coaches
// is auto-invited server-side instead.
function attendanceEventStatusLabel(status) {
  return status === "cancelled" ? "Cancelled" : "Active";
}

function occurrenceStatusLabel(status) {
  if (status === "skipped") return "Skipped";
  if (status === "rescheduled") return "Rescheduled";
  return "Scheduled";
}

function rsvpLabel(state_) {
  if (state_ === "attending") return "Attending";
  if (state_ === "maybe") return "Maybe";
  if (state_ === "not_attending") return "Not attending";
  return "No response yet";
}

function formatOccurrence(occurrence) {
  const date = occurrence.occurrence_date || "";
  const start = occurrence.start_time || null;
  const end = occurrence.end_time || null;
  if (start && end) return `${date}, ${start}–${end}`;
  if (start) return `${date}, ${start}`;
  return date;
}

function renderAttendanceEvents(events) {
  const container = el("orgAttendanceList");
  if (events.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No gym-wide events created yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = events.map((eventRecord) => `
    <article class="record-card">
      <div class="record-meta">
        <span class="badge ${eventRecord.status === "cancelled" ? "neutral" : "active"}">${attendanceEventStatusLabel(eventRecord.status)}</span>
      </div>
      <h3>${escapeHtml(eventRecord.title)}</h3>
      <button class="button secondary small-button" type="button" data-open-attendance-event="${escapeHtml(eventRecord.event_id)}">Open event</button>
    </article>
  `).join("");

  for (const button of container.querySelectorAll("[data-open-attendance-event]")) {
    button.addEventListener("click", () => {
      showAttendanceDetail(button.getAttribute("data-open-attendance-event")).catch(console.error);
    });
  }
}

async function refreshAttendanceEvents() {
  const result = await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/attendance-events`);
  renderAttendanceEvents(Array.isArray(result.events) ? result.events : []);
}

function selectedWeekdayTokens() {
  return Array.from(el("orgAttendanceWeekdaysFieldset").querySelectorAll("[data-weekday]"))
    .filter((input) => input.checked)
    .map((input) => input.getAttribute("data-weekday"));
}

function selectedEndsType() {
  const checked = el("orgAttendanceCreateForm").querySelector('input[name="orgAttendanceEndsType"]:checked');
  return checked ? checked.value : "after_count";
}

async function createAttendanceEvent(event) {
  event.preventDefault();
  el("orgAttendanceCreateError").hidden = true;
  el("orgAttendanceCreateSuccess").hidden = true;

  const repeats = el("orgAttendanceRepeats").checked;
  let recurrenceRule = null;
  if (repeats) {
    const endsType = selectedEndsType();
    recurrenceRule = {
      frequency: el("orgAttendanceFrequency").value,
      interval: Number.parseInt(el("orgAttendanceInterval").value, 10) || 1,
      weekdays: el("orgAttendanceFrequency").value === "weekly" ? selectedWeekdayTokens() : [],
      ends: endsType === "on_date"
        ? { type: "on_date", value: el("orgAttendanceEndsOnDate").value }
        : { type: "after_count", value: Number.parseInt(el("orgAttendanceEndsAfterCount").value, 10) || 1 }
    };
  }

  try {
    const result = await api("POST", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/attendance-events`, {
      title: el("orgAttendanceTitle").value.trim(),
      description: el("orgAttendanceDescription").value.trim(),
      location: el("orgAttendanceLocation").value.trim(),
      activity_label: el("orgAttendanceActivity").value.trim(),
      occurrence_date: el("orgAttendanceDate").value,
      start_time: el("orgAttendanceStartTime").value || null,
      end_time: el("orgAttendanceEndTime").value || null,
      recurrence_rule: recurrenceRule
    });

    el("orgAttendanceCreateForm").reset();
    el("orgAttendanceRecurrenceFields").hidden = true;
    el("orgAttendanceCreateSuccess").hidden = false;
    el("orgAttendanceCreateSuccess").textContent =
      `${result.event.title} created (${result.invited_count} athlete${result.invited_count === 1 ? "" : "s"} invited).`;
    await refreshAttendanceEvents();
  }
  catch (error) {
    el("orgAttendanceCreateError").hidden = false;
    el("orgAttendanceCreateError").textContent = error.message;
  }
}

function showAttendanceSection(orgId, orgName) {
  state.selectedOrgId = orgId;
  el("orgListSection").hidden = true;
  el("orgCreateSection").hidden = true;
  el("orgRosterSection").hidden = true;
  el("orgBillingSection").hidden = true;
  el("orgVisibilitySection").hidden = true;
  el("orgMessagesSection").hidden = true;
  el("orgThreadDetailSection").hidden = true;
  el("orgAuditSection").hidden = true;
  el("orgProgressSection").hidden = true;
  el("orgAttendanceDetailSection").hidden = true;
  el("orgGymListingSection").hidden = true;
  el("orgAttendanceSection").hidden = false;
  el("orgAttendanceOrgName").textContent = orgName;
  el("orgAttendanceCalendarExportLink").href = `/org/organisations/${encodeURIComponent(orgId)}/attendance-events/calendar.ics`;
  el("orgAttendanceCreateForm").reset();
  el("orgAttendanceRecurrenceFields").hidden = true;
  el("orgAttendanceCreateError").hidden = true;
  el("orgAttendanceCreateSuccess").hidden = true;
  el("orgAttendanceError").hidden = true;
  refreshAttendanceEvents().catch((error) => {
    el("orgAttendanceError").hidden = false;
    el("orgAttendanceError").textContent = "Could not load attendance events.";
    console.error(error);
  });
}

function hideAttendanceSection() {
  state.selectedOrgId = null;
  el("orgAttendanceSection").hidden = true;
  el("orgListSection").hidden = false;
  el("orgCreateSection").hidden = false;
}

function renderAttendanceOccurrences(occurrences, roster) {
  const container = el("orgAttendanceDetailOccurrences");
  container.innerHTML = occurrences.map((occurrence) => {
    const canAct = occurrence.status !== "skipped";
    return `
      <article class="record-card">
        <div class="button-row" style="justify-content: space-between;">
          <span>
            <span class="badge ${occurrence.status === "skipped" ? "neutral" : occurrence.status === "rescheduled" ? "warning" : "active"}">${occurrenceStatusLabel(occurrence.status)}</span>
            ${escapeHtml(formatOccurrence(occurrence))}
          </span>
          ${canAct ? `
            <div class="button-row">
              <button class="button secondary small-button" type="button" data-reschedule-occurrence="${escapeHtml(occurrence.occurrence_id)}">Reschedule</button>
              <button class="button secondary small-button" type="button" data-skip-occurrence="${escapeHtml(occurrence.occurrence_id)}">Skip</button>
            </div>
          ` : ""}
        </div>
        ${occurrence.status === "rescheduled" && occurrence.rescheduled_to_date
          ? `<p class="muted small">Moved to ${escapeHtml(occurrence.rescheduled_to_date)}${occurrence.rescheduled_to_start_time ? `, ${escapeHtml(occurrence.rescheduled_to_start_time)}` : ""}</p>`
          : ""}
        ${roster.length > 0 ? `
          <div class="record-list">
            ${roster.map((entry) => `
              <div class="record-meta">
                <span>${escapeHtml(entry.display_name)}</span>
                <span class="badge neutral">${rsvpLabel(entry.rsvp_by_occurrence?.[occurrence.occurrence_id] ?? null)}</span>
              </div>
            `).join("")}
          </div>
        ` : ""}
      </article>
    `;
  }).join("");

  for (const button of container.querySelectorAll("[data-skip-occurrence]")) {
    button.addEventListener("click", () => {
      skipAttendanceOccurrence(button.getAttribute("data-skip-occurrence")).catch(console.error);
    });
  }
  for (const button of container.querySelectorAll("[data-reschedule-occurrence]")) {
    button.addEventListener("click", () => {
      openRescheduleForm(button.getAttribute("data-reschedule-occurrence"));
    });
  }
}

function renderAttendanceRoster(roster) {
  const container = el("orgAttendanceDetailRoster");
  if (roster.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No athletes invited yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = roster.map((entry) => `
    <article class="record-card">
      <div>
        <h3>${escapeHtml(entry.display_name)}</h3>
        <p class="muted small">${escapeHtml(entry.email || "no email")}</p>
      </div>
    </article>
  `).join("");
}

async function refreshAttendanceDetail() {
  const result = await api(
    "GET",
    `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/attendance-events/${encodeURIComponent(state.selectedAttendanceEventId)}`
  );
  el("orgAttendanceDetailTitle").textContent = result.event.title;
  renderAttendanceOccurrences(Array.isArray(result.occurrences) ? result.occurrences : [], Array.isArray(result.roster) ? result.roster : []);
  renderAttendanceRoster(Array.isArray(result.roster) ? result.roster : []);
  el("orgAttendanceCancelEventButton").hidden = result.event.status === "cancelled";
}

async function showAttendanceDetail(eventId) {
  state.selectedAttendanceEventId = eventId;
  state.reschedulingOccurrenceId = null;
  el("orgAttendanceSection").hidden = true;
  el("orgAttendanceDetailSection").hidden = false;
  el("orgAttendanceRescheduleForm").hidden = true;
  el("orgAttendanceDetailError").hidden = true;
  try {
    await refreshAttendanceDetail();
  }
  catch (error) {
    el("orgAttendanceDetailError").hidden = false;
    el("orgAttendanceDetailError").textContent = "Could not load event detail.";
    console.error(error);
  }
}

function hideAttendanceDetailSection() {
  state.selectedAttendanceEventId = null;
  state.reschedulingOccurrenceId = null;
  el("orgAttendanceDetailSection").hidden = true;
  el("orgGymListingSection").hidden = true;
  el("orgAttendanceSection").hidden = false;
  refreshAttendanceEvents().catch(console.error);
}

async function skipAttendanceOccurrence(occurrenceId) {
  try {
    await api(
      "POST",
      `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/attendance-events/${encodeURIComponent(state.selectedAttendanceEventId)}/occurrences/${encodeURIComponent(occurrenceId)}/skip`
    );
    await refreshAttendanceDetail();
  }
  catch (error) {
    el("orgAttendanceDetailError").hidden = false;
    el("orgAttendanceDetailError").textContent = error.message;
  }
}

function openRescheduleForm(occurrenceId) {
  state.reschedulingOccurrenceId = occurrenceId;
  el("orgAttendanceRescheduleForm").hidden = false;
  el("orgAttendanceRescheduleDate").value = "";
  el("orgAttendanceRescheduleStartTime").value = "";
  el("orgAttendanceRescheduleEndTime").value = "";
}

function closeRescheduleForm() {
  state.reschedulingOccurrenceId = null;
  el("orgAttendanceRescheduleForm").hidden = true;
}

async function confirmReschedule() {
  const occurrenceId = state.reschedulingOccurrenceId;
  if (!occurrenceId) return;
  try {
    await api(
      "POST",
      `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/attendance-events/${encodeURIComponent(state.selectedAttendanceEventId)}/occurrences/${encodeURIComponent(occurrenceId)}/reschedule`,
      {
        new_date: el("orgAttendanceRescheduleDate").value,
        new_start_time: el("orgAttendanceRescheduleStartTime").value || null,
        new_end_time: el("orgAttendanceRescheduleEndTime").value || null
      }
    );
    closeRescheduleForm();
    await refreshAttendanceDetail();
  }
  catch (error) {
    el("orgAttendanceDetailError").hidden = false;
    el("orgAttendanceDetailError").textContent = error.message;
  }
}

async function cancelAttendanceEventFromDetail() {
  try {
    await api(
      "POST",
      `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/attendance-events/${encodeURIComponent(state.selectedAttendanceEventId)}/cancel`
    );
    await refreshAttendanceDetail();
  }
  catch (error) {
    el("orgAttendanceDetailError").hidden = false;
    el("orgAttendanceDetailError").textContent = error.message;
  }
}

function auditActionTypeLabel(actionType) {
  const labels = {
    org_created: "Organisation created",
    coach_invited: "Coach invited",
    coach_membership_activated: "Coach joined",
    coach_membership_removed: "Coach removed",
    coach_membership_left: "Coach left",
    seat_plan_changed: "Seat plan changed"
  };
  return labels[actionType] || actionType;
}

function auditActorRoleLabel(actorRole) {
  return actorRole === "org_owner" ? "You" : "Coach";
}

function renderAuditLog(auditLog) {
  const container = el("orgAuditList");
  if (auditLog.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No recorded activity yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = auditLog.map((record) => `
    <article class="record-card">
      <div>
        <h3>${escapeHtml(auditActionTypeLabel(record.action_type))}</h3>
        <p>${escapeHtml(auditActorRoleLabel(record.actor_role))} · ${escapeHtml(formatDate(record.created_at))}</p>
      </div>
      <div class="record-meta">
        <span class="badge neutral">${escapeHtml(record.actor_role)}</span>
      </div>
    </article>
  `).join("");
}

async function refreshAuditLog() {
  const result = await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/audit-log`);
  renderAuditLog(Array.isArray(result.audit_log) ? result.audit_log : []);
}

function showAuditSection(orgId, orgName) {
  state.selectedOrgId = orgId;
  el("orgListSection").hidden = true;
  el("orgCreateSection").hidden = true;
  el("orgRosterSection").hidden = true;
  el("orgBillingSection").hidden = true;
  el("orgVisibilitySection").hidden = true;
  el("orgMessagesSection").hidden = true;
  el("orgThreadDetailSection").hidden = true;
  el("orgProgressSection").hidden = true;
  el("orgAttendanceSection").hidden = true;
  el("orgAttendanceDetailSection").hidden = true;
  el("orgGymListingSection").hidden = true;
  el("orgAuditSection").hidden = false;
  el("orgAuditOrgName").textContent = orgName;
  el("orgAuditError").hidden = true;
  refreshAuditLog().catch((error) => {
    el("orgAuditError").hidden = false;
    el("orgAuditError").textContent = "Could not load the activity log.";
    console.error(error);
  });
}

function hideAuditSection() {
  state.selectedOrgId = null;
  el("orgAuditSection").hidden = true;
  el("orgListSection").hidden = false;
  el("orgCreateSection").hidden = false;
}

function formatAttachmentSize(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderMessageAttachment(attachment) {
  if (!attachment) return "";
  const sizeLabel = formatAttachmentSize(attachment.byte_size);
  const sizeCaption = sizeLabel ? `<p class="message-attachment-size muted">${escapeHtml(sizeLabel)}</p>` : "";
  if (attachment.media_type === "image") {
    return `<img class="message-attachment-image" src="${escapeHtml(attachment.url)}" alt="Attached photo" loading="lazy" />${sizeCaption}`;
  }
  return `
    <video class="message-attachment-video" controls preload="metadata"
      ${attachment.thumbnail_url ? `poster="${escapeHtml(attachment.thumbnail_url)}"` : ""}>
      <source src="${escapeHtml(attachment.url)}" />
    </video>
    ${sizeCaption}
  `;
}

// Threads only exist once a first message has been sent (findOrCreateThread
// in both org_coach_messaging_service.ts and org_athlete_messaging_service.ts
// creates them lazily on send). Every messageable counterpart therefore
// needs an entry here whether or not a thread exists yet - "Message" starts
// a new conversation (no thread_id, resolved after the first send), "Open"
// continues an existing one.
function buildCombinedThreadList(counterparts, threadsByCounterpartId) {
  const withThread = [];
  const withoutThread = [];

  for (const counterpart of counterparts) {
    const thread = threadsByCounterpartId.get(counterpart.id) || null;
    (thread ? withThread : withoutThread).push({ ...counterpart, thread });
  }

  withThread.sort((a, b) => (b.thread.updated_at_iso8601 || "").localeCompare(a.thread.updated_at_iso8601 || ""));
  withoutThread.sort((a, b) => a.name.localeCompare(b.name));
  return [...withThread, ...withoutThread];
}

function renderThreadList(container, entries, kind) {
  if (entries.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No ${kind === "coach" ? "coaches" : "athletes"} to message yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = entries.map((entry, index) => `
    <article class="record-card">
      <div>
        <h3>${escapeHtml(entry.name)}</h3>
        <p>${entry.thread ? `Updated ${escapeHtml(formatDate(entry.thread.updated_at_iso8601))}` : "No messages yet"}</p>
      </div>
      <div class="record-meta">
        ${Number(entry.thread?.unread_count) > 0 ? `<span class="badge active">${Number(entry.thread.unread_count)} unread</span>` : ""}
        <button class="button secondary" type="button" data-open-counterpart="${index}">${entry.thread ? "Open" : "Message"}</button>
      </div>
    </article>
  `).join("");

  for (const button of container.querySelectorAll("[data-open-counterpart]")) {
    button.addEventListener("click", () => {
      const entry = entries[Number(button.getAttribute("data-open-counterpart"))];
      if (!entry) return;
      showThreadDetail(kind, entry.thread, entry.id, entry.name);
    });
  }
}

async function refreshMessages() {
  const [rosterResult, coachThreadsResult, athleteThreadsResult] = await Promise.all([
    api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/roster`),
    api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/messages/threads`),
    api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/athlete-messages/threads`)
  ]);

  const coachCounterparts = [];
  for (const membership of Array.isArray(rosterResult.roster) ? rosterResult.roster : []) {
    if (membership.membership_status === "removed") continue;
    coachCounterparts.push({ id: membership.coach_user_id, name: membership.coach_display_name || membership.coach_user_id });
  }

  // Athlete messaging is itself gated to shared-visibility orgs only, so an
  // individual-mode org's visibility call below always resolves to
  // visibility_mode "individual" and simply yields no athlete counterparts
  // to message - matching the same boundary org_athlete_messaging_service.ts
  // enforces server-side. state.orgHasSharedVisibility drives the broadcast
  // audience selector's "All athletes" option the same way.
  const athleteCounterparts = [];
  let orgHasSharedVisibility = false;
  try {
    const visibilityResult = await api("GET", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/athlete-visibility`);
    if (visibilityResult.visibility.visibility_mode === "shared") {
      orgHasSharedVisibility = true;
      for (const coach of visibilityResult.visibility.coaches) {
        for (const athlete of coach.athletes) {
          if (athlete.relationship_state === "accepted") {
            athleteCounterparts.push({ id: athlete.athlete_user_id, name: athlete.display_name });
          }
        }
      }
    }
  }
  catch (error) {
    console.error(error);
  }

  state.coachCounterparts = coachCounterparts;
  state.athleteCounterparts = athleteCounterparts;
  state.orgHasSharedVisibility = orgHasSharedVisibility;
  updateBroadcastAudienceAvailability();

  const coachThreadsByCoachId = new Map();
  for (const thread of Array.isArray(coachThreadsResult.threads) ? coachThreadsResult.threads : []) {
    coachThreadsByCoachId.set(thread.coach_user_id, thread);
  }
  const athleteThreadsByAthleteId = new Map();
  for (const thread of Array.isArray(athleteThreadsResult.threads) ? athleteThreadsResult.threads : []) {
    athleteThreadsByAthleteId.set(thread.athlete_user_id, thread);
  }

  renderThreadList(el("orgCoachThreadList"), buildCombinedThreadList(coachCounterparts, coachThreadsByCoachId), "coach");
  renderThreadList(el("orgAthleteThreadList"), buildCombinedThreadList(athleteCounterparts, athleteThreadsByAthleteId), "athlete");
}

// Kept separate from renderThreadList's counterpart names (which are only
// current the moment refreshMessages() ran) - this reads state.*Counterparts
// fresh each time it's called, so a broadcast sent moments after a roster
// change still resolves the read-status list's display names correctly.
function broadcastCounterpartName(audience, userId) {
  const counterparts = audience === "coaches" ? state.coachCounterparts : state.athleteCounterparts;
  return counterparts.find((entry) => entry.id === userId)?.name || userId;
}

function updateBroadcastAudienceAvailability() {
  const athleteOption = el("orgBroadcastAudienceAthletesOption");
  athleteOption.disabled = !state.orgHasSharedVisibility;
  el("orgBroadcastAthleteHint").hidden = state.orgHasSharedVisibility;
  if (!state.orgHasSharedVisibility && el("orgBroadcastAudience").value === "athletes") {
    el("orgBroadcastAudience").value = "coaches";
  }
}

function broadcastSendRoute(audience) {
  return `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/broadcast/${audience}`;
}

function broadcastReadStatusRoute(audience, broadcastId) {
  return `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/broadcast/${audience}/${encodeURIComponent(broadcastId)}/read-status`;
}

function renderBroadcastReadStatus(status, audience) {
  const container = el("orgBroadcastReadStatus");
  const entries = audience === "coaches" ? status.coaches : status.athletes;
  const idKey = audience === "coaches" ? "coach_user_id" : "athlete_user_id";

  container.hidden = entries.length === 0;
  container.innerHTML = entries.map((entry) => `
    <article class="record-card">
      <div>
        <h3>${escapeHtml(broadcastCounterpartName(audience, entry[idKey]))}</h3>
      </div>
      <div class="record-meta">
        <span class="badge ${entry.read ? "active" : "neutral"}">${entry.read ? "Read" : "Unread"}</span>
      </div>
    </article>
  `).join("");
}

async function refreshBroadcastReadStatus() {
  if (!state.lastBroadcastId || !state.lastBroadcastAudience) return;
  const status = await api("GET", broadcastReadStatusRoute(state.lastBroadcastAudience, state.lastBroadcastId));
  el("orgBroadcastResult").textContent = `Sent to ${status.sent_count} ${state.lastBroadcastAudience === "coaches" ? "coach(es)" : "athlete(s)"}. Read by ${status.read_count} of ${status.sent_count}.`;
  renderBroadcastReadStatus(status, state.lastBroadcastAudience);
}

async function sendBroadcast(event) {
  event.preventDefault();
  el("orgBroadcastError").hidden = true;
  el("orgBroadcastResult").hidden = true;
  el("orgBroadcastRefreshButton").hidden = true;
  el("orgBroadcastReadStatus").hidden = true;

  const audience = el("orgBroadcastAudience").value;
  try {
    const result = await api("POST", broadcastSendRoute(audience), { body_text: el("orgBroadcastText").value });
    el("orgBroadcastForm").reset();

    const label = audience === "coaches" ? "coach(es)" : "athlete(s)";
    el("orgBroadcastResult").hidden = false;
    el("orgBroadcastResult").textContent = `Sent to ${result.sent_count} ${label}.`;

    if (result.sent_count > 0) {
      state.lastBroadcastAudience = audience;
      state.lastBroadcastId = result.broadcast_id;
      el("orgBroadcastRefreshButton").hidden = false;
      await refreshBroadcastReadStatus();
    }
    else {
      state.lastBroadcastAudience = null;
      state.lastBroadcastId = null;
    }

    // A broadcast lazily creates a real thread per recipient, same as any
    // other first send - refresh the coach/athlete thread-list previews so
    // their "No messages yet" placeholders and unread badges reflect that
    // immediately, matching hideThreadDetailSection()'s own precedent.
    await refreshMessages();
  }
  catch (error) {
    el("orgBroadcastError").hidden = false;
    el("orgBroadcastError").textContent = "Could not send that broadcast.";
    console.error(error);
  }
}

function showMessagesSection(orgId, orgName) {
  state.selectedOrgId = orgId;
  el("orgListSection").hidden = true;
  el("orgCreateSection").hidden = true;
  el("orgRosterSection").hidden = true;
  el("orgBillingSection").hidden = true;
  el("orgVisibilitySection").hidden = true;
  el("orgThreadDetailSection").hidden = true;
  el("orgAuditSection").hidden = true;
  el("orgProgressSection").hidden = true;
  el("orgAttendanceSection").hidden = true;
  el("orgAttendanceDetailSection").hidden = true;
  el("orgGymListingSection").hidden = true;
  el("orgMessagesSection").hidden = false;
  el("orgMessagesOrgName").textContent = orgName;
  el("orgMessagesError").hidden = true;
  el("orgBroadcastForm").reset();
  el("orgBroadcastError").hidden = true;
  el("orgBroadcastResult").hidden = true;
  el("orgBroadcastRefreshButton").hidden = true;
  el("orgBroadcastReadStatus").hidden = true;
  state.lastBroadcastAudience = null;
  state.lastBroadcastId = null;
  refreshMessages().catch((error) => {
    el("orgMessagesError").hidden = false;
    el("orgMessagesError").textContent = "Could not load messages.";
    console.error(error);
  });
  refreshNotificationBadge().catch(console.error);
}

function hideMessagesSection() {
  state.selectedOrgId = null;
  el("orgMessagesSection").hidden = true;
  el("orgListSection").hidden = false;
  el("orgCreateSection").hidden = false;
}

function threadMessagesRoute() {
  return state.selectedThreadKind === "coach"
    ? `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/messages/threads/${encodeURIComponent(state.selectedThreadId)}`
    : `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/athlete-messages/threads/${encodeURIComponent(state.selectedThreadId)}`;
}

function threadSendRoute() {
  return state.selectedThreadKind === "coach"
    ? `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/messages/coaches/${encodeURIComponent(state.selectedCounterpartId)}/send`
    : `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/athlete-messages/athletes/${encodeURIComponent(state.selectedCounterpartId)}/send`;
}

function renderThreadMessages(messages) {
  const container = el("orgThreadMessageList");
  if (messages.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No messages yet. Say hello below.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = messages.map((message) => `
    <article class="record-card">
      <div>
        <h3>${message.sender_role === "org_owner" ? "You" : escapeHtml(state.selectedCounterpartName)}</h3>
        ${message.body_text ? `<p>${escapeHtml(message.body_text)}</p>` : ""}
        ${renderMessageAttachment(message.attachment)}
        ${renderMessageSafety(message)}
      </div>
      <div class="record-meta">
        <span class="muted small">${escapeHtml(formatDate(message.created_at_iso8601))}</span>
      </div>
    </article>
  `).join("");
}

// ---------------------------------------------------------------- message safety
// Under a message a coach or athlete sent: report it to Kolosseum, or block
// them so their messages stop reaching the owner's gyms (the same as the
// main app's MessageSafetyActions.tsx). Nothing under the owner's own
// messages or one Kolosseum removed.
const REPORT_REASONS = [
  ["abuse", "Abuse or harassment"],
  ["threat", "Threats or violence"],
  ["sexual", "Sexual content"],
  ["spam", "Spam or scam"],
  ["illegal", "Something illegal"],
  ["other", "Something else"]
];

function renderMessageSafety(message) {
  if (message.sender_role === "org_owner" || message.removed === true) return "";
  const id = escapeHtml(message.message_id);
  const blocked = state.blockedUserIds.has(message.sender_user_id);
  const open = state.safetyOpen?.messageId === message.message_id ? state.safetyOpen : null;
  const notice = state.safetyNotice?.messageId === message.message_id ? state.safetyNotice.text : "";
  const error = open?.error ? `<p class="field-error" role="alert">${escapeHtml(open.error)}</p>` : "";

  if (open?.mode === "report") {
    return `
      <form class="message-safety-form" data-safety-report="${id}">
        <fieldset>
          <legend>Why are you reporting this message?</legend>
          ${REPORT_REASONS.map(([value, label]) => `
            <label class="radio-field">
              <input type="radio" name="report-reason-${id}" value="${value}" />
              <span>${label}</span>
            </label>`).join("")}
        </fieldset>
        <label class="field">
          <span>Anything else we should know (optional)</span>
          <textarea name="note" maxlength="1000"></textarea>
        </label>
        <p class="muted small">The person who sent it isn't told who reported it. If you're in danger, call 999.</p>
        ${error}
        <div class="button-row">
          <button class="button secondary" type="button" data-safety-cancel="${id}">Cancel</button>
          <button class="button primary" type="submit">Send report</button>
        </div>
      </form>`;
  }
  if (open?.mode === "block") {
    return `
      <div class="message-safety-form">
        <p>Block this person? Their messages won't reach any of your gyms or organisations. You can still message them, and nothing else changes - their coaching and membership stay as they are.</p>
        ${error}
        <div class="button-row">
          <button class="button secondary" type="button" data-safety-cancel="${id}">Cancel</button>
          <button class="button primary" type="button" data-safety-confirm-block="${escapeHtml(message.sender_user_id)}" data-message-id="${id}">Block</button>
        </div>
      </div>`;
  }
  const reported = state.reportedMessageIds.has(message.message_id);
  const blockedLine = blocked && !notice ? "<p class=\"muted small\">You've blocked them. Unblock them under Account, Blocked people.</p>" : "";
  return `
    <div class="message-safety">
      ${notice ? `<p class="muted small message-safety-done" role="status">${escapeHtml(notice)}</p>` : ""}
      ${blockedLine}
      <div class="message-safety-actions">
        ${reported ? "" : `<button class="text-button small" type="button" data-safety-report-open="${id}">Report</button>`}
        ${blocked ? "" : `<button class="text-button small" type="button" data-safety-block-open="${id}">Block</button>`}
      </div>
    </div>`;
}

function rerenderThread() {
  renderThreadMessages(state.threadMessages);
}

async function submitMessageReport(form) {
  const messageId = form.getAttribute("data-safety-report");
  const reason = form.querySelector("input[type=radio]:checked")?.value ?? "";
  if (!reason) {
    state.safetyOpen = { messageId, mode: "report", error: "Choose a reason." };
    rerenderThread();
    return;
  }
  const note = String(form.querySelector("textarea[name=note]")?.value ?? "").trim();
  try {
    await api("POST", "/org/messages/safety/reports", { message_id: messageId, reason, ...(note ? { note } : {}) });
    state.reportedMessageIds.add(messageId);
    state.safetyOpen = null;
    state.safetyNotice = { messageId, text: "Reported - thank you. Kolosseum will look at it and let you know the outcome." };
  }
  catch (error) {
    state.safetyOpen = { messageId, mode: "report", error: "Your report could not be sent. Try again." };
    console.error(error);
  }
  rerenderThread();
}

async function confirmMessageBlock(userId, messageId) {
  try {
    const result = await api("POST", "/org/messages/safety/blocks", { user_id: userId });
    renderBlockedPeople(Array.isArray(result.blocks) ? result.blocks : []);
    state.safetyOpen = null;
    state.safetyNotice = { messageId, text: "Blocked. Their messages won't reach your gyms. You can unblock them under Account, Blocked people." };
  }
  catch (error) {
    state.safetyOpen = { messageId, mode: "block", error: "They could not be blocked. Try again." };
    console.error(error);
  }
  rerenderThread();
}

function onThreadMessageClick(event) {
  const target = event.target.closest("button");
  if (!target) return;
  const reportOpen = target.getAttribute("data-safety-report-open");
  const blockOpen = target.getAttribute("data-safety-block-open");
  const cancel = target.getAttribute("data-safety-cancel");
  const confirmBlock = target.getAttribute("data-safety-confirm-block");
  if (reportOpen) state.safetyOpen = { messageId: reportOpen, mode: "report" };
  else if (blockOpen) state.safetyOpen = { messageId: blockOpen, mode: "block" };
  else if (cancel) state.safetyOpen = null;
  else if (confirmBlock) {
    target.disabled = true;
    confirmMessageBlock(confirmBlock, target.getAttribute("data-message-id")).catch(console.error);
    return;
  }
  else return;
  rerenderThread();
}

function onThreadMessageSubmit(event) {
  const form = event.target.closest("[data-safety-report]");
  if (!form) return;
  event.preventDefault();
  const submit = form.querySelector("button[type=submit]");
  if (submit) submit.disabled = true;
  submitMessageReport(form).catch(console.error);
}

// Account, Blocked people: everyone the owner has blocked, with Unblock.
function renderBlockedPeople(blocks) {
  state.blockedUserIds = new Set(blocks.map((block) => block.user_id));
  const list = el("orgBlockedPeopleList");
  if (!list) return;
  list.innerHTML = blocks.length === 0
    ? "<p class=\"muted small\">You haven't blocked anyone.</p>"
    : blocks.map((block) => `
      <div class="record-row">
        <div>
          <strong>${escapeHtml(block.display_name || "Someone")}</strong>
          <p class="muted small">Blocked ${escapeHtml(formatDate(block.blocked_at_iso8601))}</p>
        </div>
        <button class="button secondary small-button" type="button" data-unblock="${escapeHtml(block.user_id)}">Unblock</button>
      </div>`).join("");
}

async function refreshBlockedPeople() {
  const result = await api("GET", "/org/messages/safety/blocks");
  renderBlockedPeople(Array.isArray(result.blocks) ? result.blocks : []);
}

async function unblockPerson(userId) {
  el("orgBlockedPeopleError").hidden = true;
  try {
    const result = await api("POST", `/org/messages/safety/blocks/${encodeURIComponent(userId)}/remove`, {});
    renderBlockedPeople(Array.isArray(result.blocks) ? result.blocks : []);
    if (state.threadMessages.length) rerenderThread();
  }
  catch (error) {
    el("orgBlockedPeopleError").hidden = false;
    el("orgBlockedPeopleError").textContent = "They could not be unblocked. Try again.";
    console.error(error);
  }
}

// Why a message couldn't be sent, in plain words.
function sendErrorText(error) {
  if (error?.message === "message_recipient_unavailable") return "This person isn't accepting messages from you at the moment.";
  if (error?.message === "messaging_restricted") return "Kolosseum has stopped this account sending messages after a report about a message it sent. The reason is in your notifications. If you think this is wrong, use Report a problem.";
  return "Could not send that message.";
}

async function refreshThreadMessages() {
  // No thread exists yet for a not-yet-started conversation - nothing to
  // fetch, the reply form's first successful send resolves this via the
  // sent message's own thread_id (see sendThreadReply).
  if (!state.selectedThreadId) {
    state.threadMessages = [];
    renderThreadMessages([]);
    return;
  }
  const result = await api("GET", threadMessagesRoute());
  state.threadMessages = Array.isArray(result.messages) ? result.messages : [];
  renderThreadMessages(state.threadMessages);
}

function showThreadDetail(kind, thread, counterpartId, counterpartName) {
  state.selectedThreadKind = kind;
  state.selectedThreadId = thread ? thread.thread_id : null;
  state.selectedCounterpartId = counterpartId;
  state.selectedCounterpartName = counterpartName;
  state.safetyOpen = null;
  state.safetyNotice = null;

  el("orgMessagesSection").hidden = true;
  el("orgThreadDetailSection").hidden = false;
  el("orgThreadCounterpartName").textContent = counterpartName;
  el("orgThreadReplyForm").reset();
  el("orgThreadReplyError").hidden = true;
  refreshThreadMessages().catch(console.error);
}

function hideThreadDetailSection() {
  state.selectedThreadKind = null;
  state.selectedThreadId = null;
  state.selectedCounterpartId = null;
  state.selectedCounterpartName = "";
  el("orgThreadDetailSection").hidden = true;
  el("orgMessagesSection").hidden = false;

  // Opening the thread we just left may have marked it read server-side -
  // refresh the list so its unread badge reflects that immediately.
  refreshMessages().catch(console.error);
}

async function sendThreadReply(event) {
  event.preventDefault();
  el("orgThreadReplyError").hidden = true;

  try {
    const result = await api("POST", threadSendRoute(), {
      body_text: el("orgThreadReplyText").value,
      client_request_id: `org_owner_msg_${Date.now()}_${Math.random().toString(36).slice(2)}`
    });
    // A not-yet-started conversation has no thread_id until this first
    // send resolves one via findOrCreateThread - capture it so the
    // now-real thread can be refetched below.
    if (!state.selectedThreadId && result.thread) state.selectedThreadId = result.thread.thread_id;
    el("orgThreadReplyForm").reset();
    await refreshThreadMessages();
  }
  catch (error) {
    el("orgThreadReplyError").hidden = false;
    el("orgThreadReplyError").textContent = sendErrorText(error);
    console.error(error);
  }
}

async function updateSeatPlan(event) {
  event.preventDefault();
  el("orgBillingError").hidden = true;

  try {
    await api("POST", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/billing/seat-plan`, {
      seat_limit: Number(el("orgBillingSeatLimit").value)
    });
    el("orgBillingSeatPlanForm").reset();
    await refreshBilling();
  }
  catch (error) {
    el("orgBillingError").hidden = false;
    el("orgBillingError").textContent = error.message === "org_billing_seat_limit_below_occupied"
      ? "That limit is below the number of coaches already occupying a seat."
      : error.message === "org_billing_seat_limit_invalid"
        ? "Enter a whole number of seats greater than zero."
        : "Could not update the seat plan.";
    console.error(error);
  }
}

async function inviteCoach(event) {
  event.preventDefault();
  el("orgRosterInviteError").hidden = true;

  try {
    await api("POST", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/roster/invite`, {
      coach_email: el("orgRosterInviteEmail").value
    });
    el("orgRosterInviteForm").reset();
    await refreshRoster();
  }
  catch (error) {
    el("orgRosterInviteError").hidden = false;
    el("orgRosterInviteError").textContent = error.message === "org_roster_coach_not_found"
      ? "No active coach account found with that email."
      : error.message === "org_roster_coach_already_member"
        ? "That coach is already on this roster."
        : "Could not invite that coach.";
    console.error(error);
  }
}

async function removeMembership(membershipId) {
  el("orgRosterError").hidden = true;

  try {
    await api("POST", `/org/organisations/${encodeURIComponent(state.selectedOrgId)}/roster/${encodeURIComponent(membershipId)}/remove`, {});
    await refreshRoster();
  }
  catch (error) {
    el("orgRosterError").hidden = false;
    el("orgRosterError").textContent = "Could not remove that coach.";
    console.error(error);
  }
}

function formatDate(iso) {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

async function refreshOrganisations() {
  const result = await api("GET", "/org/organisations");
  renderOrganisations(Array.isArray(result.organisations) ? result.organisations : []);
}

async function signIn(event) {
  event.preventDefault();
  el("orgSignInError").hidden = true;

  try {
    const result = await api("POST", "/org/sign-in", {
      email: el("orgSignInEmail").value,
      password: el("orgSignInPassword").value
    });
    state.csrfToken = result.csrf_token;
    state.ownerUserId = result.org_owner.user_id;
    await showWorkspace(result.org_owner.display_name);
  }
  catch (error) {
    el("orgSignInError").hidden = false;
    el("orgSignInError").textContent = "Sign-in failed.";
    console.error(error);
  }
}

async function register(event) {
  event.preventDefault();
  el("orgRegisterError").hidden = true;

  try {
    const result = await api("POST", "/org/register", {
      display_name: el("orgRegisterDisplayName").value,
      email: el("orgRegisterEmail").value,
      password: el("orgRegisterPassword").value,
      accepted_terms: el("orgRegisterTerms").checked
    });
    state.csrfToken = result.csrf_token;
    state.ownerUserId = result.org_owner.user_id;
    await showWorkspace(result.org_owner.display_name);
  }
  catch (error) {
    el("orgRegisterError").hidden = false;
    el("orgRegisterError").textContent = error.message === "org_owner_email_already_registered"
      ? "An account with that email already exists."
      : "Registration failed. Check the form and try again.";
    console.error(error);
  }
}

async function signOut() {
  await api("POST", "/org/sign-out", {}).catch(() => {});
  location.reload();
}

async function createOrganisation(event) {
  event.preventDefault();
  el("orgCreateError").hidden = true;

  try {
    await api("POST", "/org/organisations", {
      org_name: el("orgCreateName").value,
      activity_id: el("orgCreateActivityId").value,
      visibility_mode: el("orgCreateVisibilityMode").value
    });
    el("orgCreateForm").reset();
    await refreshOrganisations();
  }
  catch (error) {
    el("orgCreateError").hidden = false;
    el("orgCreateError").textContent = error.message === "org_roster_org_name_required"
      ? "Enter an organisation name."
      : error.message === "org_roster_org_name_too_long"
        ? "Use a name of up to 120 characters."
      : error.message === "org_roster_activity_required" || error.message === "org_roster_activity_invalid"
        ? "Choose the organisation's sport."
        : "Could not create the organisation.";
    console.error(error);
  }
}

// FULL-UI-79 data rights and closure - ported from useAccountDataRights.ts's
// exact behavior (refresh via Promise.allSettled so one failing status read
// never hides the other's real data; a real client_request_id idempotency
// key kept in localStorage across a failed deletion submit, cleared only on
// success) into this file's own vanilla state/el()/api() idiom, mirroring
// the broadcast composer's own precedent from the prior slice. The
// deletion-confirm form only exists in the DOM after a successful preview
// fetch, so there is no client-side substitute for the server's own
// "Type DELETE" check to bypass.
const ORG_OWNER_DELETION_CLIENT_REQUEST_ID_KEY = "kolosseum.org_owner.data_rights.deletion_client_request_id";

function newOrgOwnerClientRequestId() {
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  return `crid_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function exportStatusLabel(status) {
  if (status === "ready") return "Ready";
  if (status === "expired") return "Expired";
  if (status === "failed") return "Failed";
  return "Pending";
}

function renderAccountExports(exportRequests) {
  const container = el("orgAccountExportList");
  if (exportRequests.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No exports requested yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = exportRequests.map((exportRequest) => `
    <article class="record-card">
      <div>
        <h3>Requested ${escapeHtml(formatDate(exportRequest.requested_at_iso8601))}</h3>
        ${exportRequest.downloaded_at_iso8601 ? `<p class="muted small">Downloaded ${escapeHtml(formatDate(exportRequest.downloaded_at_iso8601))}</p>` : ""}
      </div>
      <div class="record-meta">
        <span class="badge ${exportRequest.status === "ready" ? "active" : "neutral"}">${exportStatusLabel(exportRequest.status)}</span>
        ${exportRequest.status === "ready"
          ? `<button class="button secondary small-button" type="button" data-download-export="${escapeHtml(exportRequest.export_request_id)}">Download</button>`
          : ""}
      </div>
    </article>
  `).join("");

  for (const button of container.querySelectorAll("[data-download-export]")) {
    button.addEventListener("click", () => {
      downloadAccountExport(button.getAttribute("data-download-export")).catch(console.error);
    });
  }
}

function deletionStatusLabel(status) {
  return status === "queued_for_review" ? "Queued for review" : status;
}

function renderAccountDeletionRequests(deletionRequests) {
  const container = el("orgAccountDeletionList");
  if (deletionRequests.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No deletion requests yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = deletionRequests.map((request) => `
    <article class="record-card">
      <div>
        <h3>Requested ${escapeHtml(formatDate(request.requested_at_iso8601))}</h3>
      </div>
      <div class="record-meta">
        <span class="badge neutral">${escapeHtml(deletionStatusLabel(request.queue_status))}</span>
      </div>
    </article>
  `).join("");
}

async function refreshAccountDataRights() {
  const [exportResult, deletionResult] = await Promise.allSettled([
    api("GET", "/org/data-rights/export"),
    api("GET", "/org/data-rights/deletion")
  ]);

  if (exportResult.status === "fulfilled") {
    renderAccountExports(Array.isArray(exportResult.value.exports) ? exportResult.value.exports : []);
  }
  if (deletionResult.status === "fulfilled") {
    renderAccountDeletionRequests(Array.isArray(deletionResult.value.deletion_requests) ? deletionResult.value.deletion_requests : []);
  }
  if (exportResult.status === "rejected" && deletionResult.status === "rejected") {
    el("orgAccountExportError").hidden = false;
    el("orgAccountExportError").textContent = "Could not load data-rights status.";
  }
}

async function requestAccountExport() {
  el("orgAccountExportError").hidden = true;
  el("orgAccountExportResult").hidden = true;

  try {
    const result = await api("POST", "/org/data-rights/export", {});
    el("orgAccountExportResult").hidden = false;
    el("orgAccountExportResult").textContent = "Your copy is ready - press Download below to save it.";
    await refreshAccountDataRights();
  }
  catch (error) {
    el("orgAccountExportError").hidden = false;
    el("orgAccountExportError").textContent = "The export request could not be completed.";
    console.error(error);
  }
}

async function downloadAccountExport(exportRequestId) {
  el("orgAccountExportError").hidden = true;

  try {
    const payload = await api("GET", `/org/data-rights/export/${encodeURIComponent(exportRequestId)}/download`);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `kolosseum-org-owner-data-export-${exportRequestId}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    await refreshAccountDataRights();
  }
  catch (error) {
    el("orgAccountExportError").hidden = false;
    el("orgAccountExportError").textContent = "Could not download that export.";
    console.error(error);
  }
}

function renderDeletionRetentionNotices(notices) {
  const container = el("orgAccountDeletionRetentionList");
  container.innerHTML = notices.map((notice) => `
    <article class="record-card">
      <div>
        <p>${escapeHtml(notice.copy)}</p>
      </div>
      <div class="record-meta">
        <span class="badge neutral">${escapeHtml(notice.record_count)} record(s)</span>
      </div>
    </article>
  `).join("");
}

async function reviewAccountDeletion() {
  el("orgAccountDeletionError").hidden = true;
  el("orgAccountDeletionResult").hidden = true;

  try {
    const preview = await api("POST", "/org/data-rights/deletion/preview", {});
    el("orgAccountDeletionNotice").textContent = preview.factual_notice || "";
    renderDeletionRetentionNotices(Array.isArray(preview.retention_notices) ? preview.retention_notices : []);
    el("orgAccountDeletionConfirmText").value = "";
    el("orgAccountDeletionReview").hidden = false;
  }
  catch (error) {
    el("orgAccountDeletionError").hidden = false;
    el("orgAccountDeletionError").textContent = "Could not load deletion consequences.";
    console.error(error);
  }
}

async function confirmAccountDeletion(event) {
  event.preventDefault();
  el("orgAccountDeletionError").hidden = true;

  const clientRequestId = window.localStorage.getItem(ORG_OWNER_DELETION_CLIENT_REQUEST_ID_KEY) || newOrgOwnerClientRequestId();
  window.localStorage.setItem(ORG_OWNER_DELETION_CLIENT_REQUEST_ID_KEY, clientRequestId);

  try {
    const result = await api("POST", "/org/data-rights/deletion", {
      confirmation: el("orgAccountDeletionConfirmText").value.trim(),
      reason_code: "user_requested_erasure",
      client_request_id: clientRequestId
    });

    window.localStorage.removeItem(ORG_OWNER_DELETION_CLIENT_REQUEST_ID_KEY);
    el("orgAccountDeletionConfirmForm").reset();
    el("orgAccountDeletionReview").hidden = true;
    el("orgAccountDeletionResult").hidden = false;
    el("orgAccountDeletionResult").textContent = result.replayed
      ? "You've already asked for deletion. We'll review it and then delete your account."
      : "Deletion requested. We'll review it and then delete your account.";
    await refreshAccountDataRights();
  }
  catch (error) {
    el("orgAccountDeletionError").hidden = false;
    el("orgAccountDeletionError").textContent = error.message === "Type DELETE to confirm this request"
      ? 'Type "DELETE" to confirm.'
      : "The deletion request could not be completed.";
    console.error(error);
  }
}

// FULL-UI-95 org-owner support/error-reporting parity - ported from
// useAccountSupport.ts's report-a-problem flow (FULL-UI-20) into this
// file's own vanilla state/el()/api() idiom. Deliberately does not port
// the React panel's separate "check platform status" or "retry the
// failed GET request" features - this org page has no global fetch-error
// interceptor to source a real failure_context from, so only the actual
// identified gap (a report path org owner otherwise entirely lacks) is
// built here; failure_context is simply omitted (the server accepts it as
// optional).
let orgSupportReportContext = null;

function newOrgSupportCorrelationId() {
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  return `corr-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function orgSupportBrowserContextSnapshot() {
  return {
    user_agent: navigator.userAgent ?? "",
    language: navigator.language ?? "",
    viewport_width: window.innerWidth ?? null,
    viewport_height: window.innerHeight ?? null,
    timezone_offset_minutes: new Date().getTimezoneOffset()
  };
}

function openOrgSupportReportForm() {
  orgSupportReportContext = {
    correlation_id: newOrgSupportCorrelationId(),
    route_hash: "#/org",
    occurred_at_iso8601: new Date().toISOString(),
    browser_context: orgSupportBrowserContextSnapshot()
  };

  el("orgSupportResult").hidden = true;
  el("orgSupportError").hidden = true;
  el("orgSupportDescription").value = "";
  el("orgSupportReportContext").innerHTML = `
    <article class="record-card">
      <div>
        <h3>Correlation ID</h3>
        <p class="muted small">${escapeHtml(orgSupportReportContext.correlation_id)}</p>
      </div>
      <div>
        <h3>Timestamp</h3>
        <p class="muted small">${escapeHtml(formatDate(orgSupportReportContext.occurred_at_iso8601))}</p>
      </div>
    </article>
  `;
  el("orgSupportReportPanel").hidden = false;
}

function closeOrgSupportReportForm() {
  el("orgSupportReportPanel").hidden = true;
}

function supportRequestStatusLabel(status) {
  if (status === "acknowledged") return "Acknowledged";
  if (status === "closed") return "Closed";
  return "Submitted";
}

function renderOrgSupportHistory(reports) {
  const container = el("orgSupportHistoryList");
  if (reports.length === 0) {
    container.innerHTML = `
      <div class="empty-state compact-empty">
        <p>No problems reported yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = reports.map((report) => `
    <article class="record-card">
      <div>
        <h3>${escapeHtml(formatDate(report.created_at_iso8601))}</h3>
        <p class="muted small">${escapeHtml(report.description)}</p>
      </div>
      <div class="record-meta">
        <span class="badge neutral">${escapeHtml(supportRequestStatusLabel(report.status))}</span>
      </div>
    </article>
  `).join("");
}

async function refreshOrgSupportHistory() {
  const result = await api("GET", "/org/support/reports");
  renderOrgSupportHistory(Array.isArray(result.reports) ? result.reports : []);
}

async function submitOrgSupportReport(event) {
  event.preventDefault();
  el("orgSupportError").hidden = true;

  const description = el("orgSupportDescription").value.trim();
  if (!description || !orgSupportReportContext) return;

  try {
    const result = await api("POST", "/org/support/reports", {
      correlation_id: orgSupportReportContext.correlation_id,
      route_hash: orgSupportReportContext.route_hash,
      occurred_at_iso8601: orgSupportReportContext.occurred_at_iso8601,
      description,
      browser_context: orgSupportReportContext.browser_context,
      failure_context: {}
    });
    el("orgSupportReportPanel").hidden = true;
    el("orgSupportResult").hidden = false;
    el("orgSupportResult").textContent = `Report submitted. Correlation ID: ${result.report.correlation_id}`;
    await refreshOrgSupportHistory();
  }
  catch (error) {
    el("orgSupportError").hidden = false;
    el("orgSupportError").textContent = "The report could not be submitted.";
    console.error(error);
  }
}

async function closeAccount(event) {
  event.preventDefault();
  el("orgAccountClosureError").hidden = true;

  try {
    await api("POST", "/org/closure", { confirmation: el("orgAccountClosureConfirmText").value.trim() });
    location.reload();
  }
  catch (error) {
    el("orgAccountClosureError").hidden = false;
    el("orgAccountClosureError").textContent = error.message === "org_owner_account_closure_confirmation_required"
      ? 'Type "CLOSE" to confirm.'
      : "Could not close the account.";
    console.error(error);
  }
}

// A reload or a reopened tab: ask the server whether the owner is still
// signed in (GET /org/session hands back the owner and a CSRF token, like the
// admin console since #1389) before showing the sign-in form.
async function restoreSession() {
  el("orgSignInSection").hidden = true;
  el("orgRegisterSection").hidden = true;
  try {
    const result = await api("GET", "/org/session");
    if (!result?.org_owner || !result.csrf_token) throw new Error("org_owner_session_incomplete");
    state.csrfToken = result.csrf_token;
    state.ownerUserId = result.org_owner.user_id;
    await showWorkspace(result.org_owner.display_name);
  }
  catch {
    showSignedOut();
  }
}

function boot() {

  el("orgSignInForm").addEventListener("submit", (event) => signIn(event).catch(console.error));
  el("orgRegisterForm").addEventListener("submit", (event) => register(event).catch(console.error));
  el("orgSignOutButton").addEventListener("click", () => signOut().catch(console.error));
  el("orgNotificationBellButton").addEventListener("click", () => toggleNotificationPanel());
  el("orgCreateForm").addEventListener("submit", (event) => createOrganisation(event).catch(console.error));
  el("orgRosterInviteForm").addEventListener("submit", (event) => inviteCoach(event).catch(console.error));
  el("orgRosterBackButton").addEventListener("click", () => hideRosterSection());
  el("orgBillingSeatPlanForm").addEventListener("submit", (event) => updateSeatPlan(event).catch(console.error));
  el("orgBillingBackButton").addEventListener("click", () => hideBillingSection());
  el("orgGymListingBackButton").addEventListener("click", () => hideGymListingSection());
  el("orgGymListingForm").addEventListener("submit", saveGymListingForm);
  el("orgAddPackageButton").addEventListener("click", () => openGymPackageForm(null));
  el("orgPackageCancelButton").addEventListener("click", closeGymPackageForm);
  el("orgGymPackageForm").addEventListener("submit", saveGymPackageForm);
  el("orgGymTaxEditButton").addEventListener("click", openGymTaxForm);
  el("orgGymTaxCancelButton").addEventListener("click", closeGymTaxForm);
  el("orgGymTaxForm").addEventListener("submit", saveGymTaxForm);
  for (const input of document.querySelectorAll("input[name=orgGymTaxSellerType]")) input.addEventListener("change", showGymTaxSellerType);
  el("orgVisibilityBackButton").addEventListener("click", () => hideVisibilitySection());
  el("orgProgressBackButton").addEventListener("click", () => hideProgressSection());
  el("orgAuditBackButton").addEventListener("click", () => hideAuditSection());
  el("orgAttendanceBackButton").addEventListener("click", () => hideAttendanceSection());
  el("orgAttendanceCreateForm").addEventListener("submit", (event) => createAttendanceEvent(event).catch(console.error));
  el("orgAttendanceRepeats").addEventListener("change", () => {
    el("orgAttendanceRecurrenceFields").hidden = !el("orgAttendanceRepeats").checked;
  });
  el("orgAttendanceDetailBackButton").addEventListener("click", () => hideAttendanceDetailSection());
  el("orgAttendanceRescheduleConfirmButton").addEventListener("click", () => confirmReschedule().catch(console.error));
  el("orgAttendanceRescheduleCancelButton").addEventListener("click", () => closeRescheduleForm());
  el("orgAttendanceCancelEventButton").addEventListener("click", () => cancelAttendanceEventFromDetail().catch(console.error));
  el("orgMessagesBackButton").addEventListener("click", () => hideMessagesSection());
  el("orgBroadcastForm").addEventListener("submit", (event) => sendBroadcast(event).catch(console.error));
  el("orgBroadcastRefreshButton").addEventListener("click", () => refreshBroadcastReadStatus().catch(console.error));
  el("orgThreadDetailBackButton").addEventListener("click", () => hideThreadDetailSection());
  el("orgThreadReplyForm").addEventListener("submit", (event) => sendThreadReply(event).catch(console.error));
  el("orgThreadMessageList").addEventListener("click", onThreadMessageClick);
  el("orgThreadMessageList").addEventListener("submit", onThreadMessageSubmit);
  el("orgBlockedPeopleList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-unblock]");
    if (button) unblockPerson(button.getAttribute("data-unblock")).catch(console.error);
  });
  el("orgAccountExportRequestButton").addEventListener("click", () => requestAccountExport().catch(console.error));
  el("orgAccountDeletionReviewButton").addEventListener("click", () => reviewAccountDeletion().catch(console.error));
  el("orgAccountDeletionConfirmForm").addEventListener("submit", (event) => confirmAccountDeletion(event).catch(console.error));
  el("orgAccountClosureForm").addEventListener("submit", (event) => closeAccount(event).catch(console.error));
  el("orgSupportReportButton").addEventListener("click", () => openOrgSupportReportForm());
  el("orgSupportCancelButton").addEventListener("click", () => closeOrgSupportReportForm());
  el("orgSupportReportForm").addEventListener("submit", (event) => submitOrgSupportReport(event).catch(console.error));
  restoreSession().catch(() => showSignedOut());
}

boot();
