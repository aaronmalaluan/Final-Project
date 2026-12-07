// Change this URL if your Express backend uses another host or port.
const API_BASE = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? `http://${location.hostname}:4000/api`
  : "/api";
let currentUser = null;
let otpPurpose = null;
let otpSent = false;
let pendingDelete = null;
let logoutTrigger = null;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const AIRPLANE_ORBIT_RADIUS = 320;
const AIRPLANE_ORBIT_CENTER = 340;
const AIRPLANE_ORBIT_START_ANGLE_DEGREES = -52.5;
const AIRPLANE_DURATION_SECONDS = 4;
const AIRPLANE_PAUSE_SECONDS = 0.7;

function configureAirplaneOrbit() {
  const path = $("#informationPath");
  const motion = $(".information-flight animateMotion");
  if (!path || !motion) return;

  const svg = $(".information-flight");
  const angle = window.matchMedia("(max-width: 540px)").matches
    ? (() => {
        const chip = $(".chip-top");
        const matrix = svg.getScreenCTM();
        const bounds = chip.getBoundingClientRect();
        const center = new DOMPoint(
          AIRPLANE_ORBIT_CENTER,
          AIRPLANE_ORBIT_CENTER,
        ).matrixTransform(matrix);
        const screenRadius =
          AIRPLANE_ORBIT_RADIUS * Math.hypot(matrix.a, matrix.b);
        const verticalOffset =
          bounds.top + bounds.height / 2 - center.y;
        const sine = Math.max(-1, Math.min(1, verticalOffset / screenRadius));
        return Math.asin(sine);
      })()
    : (AIRPLANE_ORBIT_START_ANGLE_DEGREES * Math.PI) / 180;
  const startX =
    AIRPLANE_ORBIT_CENTER + AIRPLANE_ORBIT_RADIUS * Math.cos(angle);
  const startY =
    AIRPLANE_ORBIT_CENTER + AIRPLANE_ORBIT_RADIUS * Math.sin(angle);
  const oppositeX = AIRPLANE_ORBIT_CENTER * 2 - startX;
  const oppositeY = AIRPLANE_ORBIT_CENTER * 2 - startY;
  const format = (coordinate) => Number(coordinate.toFixed(3));
  const start = `${format(startX)} ${format(startY)}`;
  const opposite = `${format(oppositeX)} ${format(oppositeY)}`;

  path.setAttribute(
    "d",
    `M ${start} A ${AIRPLANE_ORBIT_RADIUS} ${AIRPLANE_ORBIT_RADIUS} 0 0 1 ${opposite} A ${AIRPLANE_ORBIT_RADIUS} ${AIRPLANE_ORBIT_RADIUS} 0 0 1 ${start}`,
  );
  motion.setAttribute("dur", `${AIRPLANE_DURATION_SECONDS}s`);
  const pauseFraction = AIRPLANE_PAUSE_SECONDS / AIRPLANE_DURATION_SECONDS;
  motion.setAttribute(
    "keyTimes",
    `0;${pauseFraction};0.5;${0.5 + pauseFraction};1`,
  );
}

configureAirplaneOrbit();
window.addEventListener("resize", configureAirplaneOrbit);

function toast(message) {
  const box = $("#toast");
  box.textContent = message;
  box.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove("show"), 3200);
}

async function api(path, options = {}) {
  const config = {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
    credentials: "include",
  };
  const response = await fetch(`${API_BASE}${path}`, config);
  const raw = await response.text();
  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { message: raw };
  }
  if (!response.ok)
    throw new Error(
      data.message || data.error || `Request failed (${response.status})`,
    );
  return data;
}

function escapeHTML(value = "") {
  return String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}
const DELETE_ENDPOINTS = {
  announcement: "/announcements",
  concern: "/concerns",
  event: "/events",
  assistance: "/assistance",
  foundListing: "/lost-found",
};
const DELETE_LABELS = {
  announcement: "announcement",
  concern: "concern report",
  event: "event",
  assistance: "assistance program",
  foundListing: "found listing",
};
function renderDeleteButton(type, id) {
  if (!currentUser || currentUser.role !== "admin") return "";
  return `<button class="btn btn-outline btn-small btn-delete" data-delete-type="${type}" data-delete-id="${escapeHTML(id)}">Delete</button>`;
}
function renderArchiveButton(type, id) {
  if (!currentUser || !["official", "admin"].includes(currentUser.role))
    return "";
  return `<button class="btn btn-outline btn-small" data-archive-type="${type}" data-archive-id="${escapeHTML(id)}">Archive</button>`;
}
function filterSearchResults(input) {
  const box = $(input.dataset.searchTarget);
  if (!box) return;

  const query = input.value.trim().toLowerCase();
  const emptyMessage = box.querySelector(".search-empty-state");
  if (emptyMessage) emptyMessage.remove();

  const items = [...box.children].filter((item) =>
    item.matches(input.dataset.searchItems),
  );
  if (!items.length) return;

  let matches = 0;
  items.forEach((item) => {
    const searchable = item.cloneNode(true);
    searchable.querySelectorAll("button").forEach((button) => button.remove());
    searchable.querySelectorAll("select").forEach((select) => {
      const selectedOption = select.options[select.selectedIndex];
      if (selectedOption) select.replaceWith(selectedOption.textContent);
      else select.remove();
    });
    const isMatch =
      !query || searchable.textContent.toLowerCase().includes(query);
    item.classList.toggle("search-hidden", !isMatch);
    if (isMatch) matches += 1;
  });

  if (query && !matches) {
    const empty = document.createElement("div");
    empty.className = "empty-state search-empty-state";
    empty.textContent = `No results found for "${input.value.trim()}".`;
    box.append(empty);
  }
}
function applySearchToTarget(target) {
  const input = $$("[data-search-target]").find(
    (field) => field.dataset.searchTarget === target,
  );
  if (input) filterSearchResults(input);
}
function openDeleteConfirmation(type, id, trigger) {
  pendingDelete = { type, id, trigger };
  $("#deleteConfirmTitle").textContent = `Delete this ${DELETE_LABELS[type]}?`;
  $("#deleteConfirmMessage").textContent =
    "This action cannot be undone. The item will be removed permanently.";
  $("#deleteConfirmModal").classList.remove("hidden");
  $("#deleteConfirmCancel").focus();
}
function closeDeleteConfirmation(restoreFocus = true) {
  const trigger = pendingDelete && pendingDelete.trigger;
  $("#deleteConfirmModal").classList.add("hidden");
  pendingDelete = null;
  if (restoreFocus && trigger && trigger.isConnected) trigger.focus();
}
function openLogoutConfirmation(trigger) {
  logoutTrigger = trigger;
  $("#logoutConfirmModal").classList.remove("hidden");
  $("#logoutConfirmCancel").focus();
}
function closeLogoutConfirmation(restoreFocus = true) {
  const trigger = logoutTrigger;
  $("#logoutConfirmModal").classList.add("hidden");
  logoutTrigger = null;
  if (restoreFocus && trigger && trigger.isConnected) trigger.focus();
}
function refreshAfterDelete(type) {
  if (type === "announcement") loadAnnouncements();
  if (type === "concern") {
    if ($("#concerns").classList.contains("active-page")) loadMyConcerns();
    if ($("#officials").classList.contains("active-page")) loadDashboard();
  }
  if (type === "event") loadEvents();
  if (type === "assistance") loadAssistance();
  if (type === "foundListing") loadLostFound();
}
function showPage(page) {
  $$(".page").forEach((el) =>
    el.classList.toggle("active-page", el.id === page),
  );
  $$(".nav-link").forEach((el) =>
    el.classList.toggle("active", el.dataset.page === page),
  );
  $("#mainNav").classList.remove("open");
  $("#navOverlay").classList.remove("open");
  $("#menuToggle").setAttribute("aria-expanded", "false");
  document.body.classList.remove("menu-open");
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (page === "announcements") setAnnouncementDateMinimum();
  if (page === "announcements" || page === "home") loadAnnouncements();
  if (page === "concerns") loadMyConcerns();
  if (page === "events") loadEvents();
  if (page === "assistance") loadAssistance();
  if (page === "lostfound") loadLostFound();
  if (page === "officials") loadDashboard();
  if (page === "archive") loadArchivedRecords();
}
function goTo(page) {
  showPage(page);
}
function setAnnouncementDateMinimum() {
  const dateInput = $("#announcementForm [name='event_date']");
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  dateInput.min = `${today.getFullYear()}-${month}-${day}`;
}
function formObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function updateAuthUI() {
  const loggedIn = !!currentUser;
  $("#loginOpen").classList.toggle("hidden", loggedIn);
  $("#registerOpen").classList.toggle("hidden", loggedIn);
  $("#logoutBtn").classList.toggle("hidden", !loggedIn);
  $("#userGreeting").textContent = loggedIn
    ? `Hi, ${currentUser.full_name || currentUser.name || "there"}`
    : "";
  $$(".official-only").forEach((el) =>
    el.classList.toggle(
      "hidden",
      !(loggedIn && ["official", "admin"].includes(currentUser.role)),
    ),
  );
  const isOfficial =
    loggedIn && ["official", "admin"].includes(currentUser.role);
  $("#myConcernsBtn").textContent = isOfficial
    ? "View all concerns"
    : "View my concerns";
  $("#officialDashboard .dashboard-lock").classList.toggle(
    "hidden",
    isOfficial,
  );
  $("#dashboardContent").classList.toggle("hidden", !isOfficial);
  $("#archiveLock").classList.toggle("hidden", isOfficial);
  $("#archiveContent").classList.toggle("hidden", !isOfficial);
  if ($("#events").classList.contains("active-page")) loadEvents();
}

function openAuth(mode = "login") {
  $("#authModal").classList.remove("hidden");
  setAuthTab(mode);
}
function closeAuth() {
  $("#authModal").classList.add("hidden");
}
function setAuthTab(mode) {
  otpPurpose = null;
  otpSent = false;
  $("#authTabs").classList.remove("hidden");
  $$(".auth-tab").forEach((tab) =>
    tab.classList.toggle("active", tab.dataset.auth === mode),
  );
  $("#loginForm").classList.toggle("hidden", mode !== "login");
  $("#registerForm").classList.toggle("hidden", mode !== "register");
  $("#forgotPasswordForm").classList.add("hidden");
  $("#resetPasswordForm").classList.add("hidden");
  $("#otpForm").classList.add("hidden");
  $("#sendOtpBtn").classList.add("hidden");
  setOtpDigitInputsDisabled(true);
  clearOtpDigits();
}
function showOtpChallenge(purpose, message, hasCode) {
  otpPurpose = purpose;
  otpSent = hasCode;
  $("#authTabs").classList.add("hidden");
  $("#loginForm").classList.add("hidden");
  $("#registerForm").classList.add("hidden");
  $("#forgotPasswordForm").classList.add("hidden");
  $("#resetPasswordForm").classList.add("hidden");
  $("#otpForm").classList.remove("hidden");
  $("#otpHeading").textContent =
    purpose === "register" ? "Verify your email." : "Check your email.";
  $("#otpDescription").textContent = message;
  $("#otpSubmitBtn").textContent =
    purpose === "register" ? "Verify email" : "Verify and log in";
  $("#otpBackBtn").textContent =
    purpose === "register" ? "Back to registration" : "Back to login";
  $("#sendOtpBtn").classList.toggle("hidden", purpose !== "register");
  $("#sendOtpBtn").textContent = hasCode ? "Resend OTP" : "Send OTP";
  setOtpDigitInputsDisabled(!hasCode);
  clearOtpDigits();
  if (hasCode) $$(".otp-digit")[0].focus();
}
function setOtpDigitInputsDisabled(disabled) {
  $$(".otp-digit").forEach((input) => {
    input.disabled = disabled;
  });
}
function clearOtpDigits() {
  $$(".otp-digit").forEach((input) => {
    input.value = "";
  });
  $("#otpInput").value = "";
  updateOtpValue();
}
function updateOtpValue() {
  const digits = $$(".otp-digit")
    .map((input) => input.value)
    .join("");
  $("#otpInput").value = digits;
  $("#otpSubmitBtn").disabled = !otpSent || !/^\d{6}$/.test(digits);
}
function fillOtpDigits(startIndex, value) {
  const inputs = $$(".otp-digit");
  const digits = value.replace(/\D/g, "").slice(0, inputs.length - startIndex);
  for (let index = startIndex; index < inputs.length; index += 1) {
    inputs[index].value = digits[index - startIndex] || "";
  }
  updateOtpValue();
  const nextEmpty = inputs.findIndex(
    (input, index) => index >= startIndex && !input.value,
  );
  inputs[nextEmpty === -1 ? inputs.length - 1 : nextEmpty].focus();
}
function updateResetOtpValue() {
  $("#resetPasswordOtp").value = $$(".reset-otp-digit")
    .map((input) => input.value)
    .join("");
}
function fillResetOtpDigits(startIndex, value) {
  const inputs = $$(".reset-otp-digit");
  const digits = value.replace(/\D/g, "").slice(0, inputs.length - startIndex);
  for (let index = startIndex; index < inputs.length; index += 1) {
    inputs[index].value = digits[index - startIndex] || "";
  }
  updateResetOtpValue();
  const nextEmpty = inputs.findIndex(
    (input, index) => index >= startIndex && !input.value,
  );
  inputs[nextEmpty === -1 ? inputs.length - 1 : nextEmpty].focus();
}

async function checkSession() {
  try {
    const result = await api("/auth/me");
    currentUser = result.user || result;
  } catch {
    currentUser = null;
  }
  updateAuthUI();
}

async function loadAnnouncements() {
  const targets = [$("#announcementList"), $("#homeAnnouncements")].filter(
    Boolean,
  );
  try {
    const result = await api("/announcements");
    const items = result.announcements || result.data || result || [];
    const orderedItems = Array.isArray(items)
      ? [...items].sort(
          (a, b) =>
            Number(isAnnouncementPinnedToday(b)) -
            Number(isAnnouncementPinnedToday(a)),
        )
      : [];
    const html =
      orderedItems.length
        ? orderedItems
            .map((item) => {
              const isPinned = isAnnouncementPinnedToday(item);
              const isArchived = Number(item.is_archived) === 1;
              return `
      <article class="content-card content-card-with-bottom-actions${isPinned ? " announcement-pinned" : ""}"><div class="meta">${escapeHTML(item.category || "Barangay update")} · ${formatDate(item.published_at || item.created_at)}${isPinned ? '<span class="announcement-pin">Pinned</span>' : ""}</div>
              <h3>${escapeHTML(item.title)}</h3>${item.event_date ? `<p class="announcement-event-date">Event date: ${formatDateOnly(item.event_date)}</p>` : ""}<p>${escapeHTML(item.content || item.description || "")}</p><div class="content-card-actions">${isArchived ? '<span class="announcement-archived-badge">Archived</span>' : renderArchiveButton("announcement", item.id)}${renderDeleteButton("announcement", item.id)}</div></article>`;
            })
            .join("")
        : '<div class="empty-state">No announcements have been posted yet.</div>';
    targets.forEach((el) => (el.innerHTML = html));
    applySearchToTarget("#announcementList");
  } catch (err) {
    targets.forEach(
      (el) =>
        (el.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}<br>ERROR 502.</div>`),
    );
  }
}

function isAnnouncementPinnedToday(item) {
  const publishedAt = item.published_at || item.created_at;
  if (!publishedAt) return false;

  const publishedDate = new Date(publishedAt);
  const today = new Date();
  return (
    !Number.isNaN(publishedDate.getTime()) &&
    publishedDate.getFullYear() === today.getFullYear() &&
    publishedDate.getMonth() === today.getMonth() &&
    publishedDate.getDate() === today.getDate()
  );
}

function isAssistancePinnedToday(item) {
  const deadline = String(item.deadline || "").slice(0, 10);
  const today = new Date();
  const todayDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return deadline === todayDate;
}

async function loadMyConcerns() {
  const box = $("#myConcernList");
  if (!currentUser) {
    box.innerHTML =
      '<div class="empty-state">Please log in to view your submitted concerns.</div>';
    return;
  }
  const canViewAll = ["official", "admin"].includes(currentUser.role);
  $("#concernListTitle").textContent = canViewAll
    ? "All concern reports"
    : "My concern reports";
  $("#concernListDescription").textContent = canViewAll
    ? "Reports submitted by residents."
    : "Your submitted reports and their latest status.";
  try {
    const result = await api(canViewAll ? "/concerns" : "/concerns/my-reports");
    const items = result.concerns || result.data || result || [];
    box.innerHTML =
      Array.isArray(items) && items.length
        ? items
            .map(
              (item) => `
        <div class="list-item concern-row${item.is_archived ? " archived-concern-row" : ""}">
        <div>
            <h4>${escapeHTML(item.title)}${item.is_archived ? '<span class="concern-archived-badge">Archived</span>' : ""}</h4>
          <p>${escapeHTML(item.category || "General")} · ${escapeHTML(item.location || "")}</p>
          ${item.resident_name ? `<p>Submitted by ${escapeHTML(item.resident_name)}</p>` : ""}
          <p>${escapeHTML(item.description || "")}</p>
        </div>
        <span class="pill ${statusClass(item.status)}">${escapeHTML(item.status || "Pending")}</span>
        <div class="concern-delete-slot">${canViewAll ? renderDeleteButton("concern", item.id) : ""}</div>
      </div>`,
            )
            .join("")
        : `<div class="empty-state">${canViewAll ? "No concern reports have been submitted yet." : "You have not submitted any concerns yet."}</div>`;
    applySearchToTarget("#myConcernList");
  } catch (err) {
    box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}
async function loadEvents() {
  return renderListFromApi("/events", "#eventList", (items) =>
    items
      .map(
        (item) => {
          const registered = Boolean(Number(item.has_registered));
          return `<article class="content-card event-card"><div class="meta">Event date · ${formatDate(item.event_date || item.date)}</div><h3>${escapeHTML(item.title)}</h3><p>${escapeHTML(item.description || "")}</p><p><strong>Location:</strong> ${escapeHTML(item.location || "To be announced")}</p><div class="content-card-actions event-card-actions"><button class="btn btn-outline btn-small event-interest-btn" data-event-register="${escapeHTML(item.id)}" data-event-registered="${registered}" aria-pressed="${registered}">${registered ? "Registered interest" : "Register interest"}</button>${renderDeleteButton("event", item.id)}</div></article>`;
        },
      )
      .join(""),
  );
}
async function loadAssistance() {
  renderListFromApi("/assistance", "#assistanceList", (items) =>
    [...items]
      .sort(
        (a, b) =>
          Number(isAssistancePinnedToday(b)) -
          Number(isAssistancePinnedToday(a)),
      )
      .map((item) => {
        const isPinned = isAssistancePinnedToday(item);
        const isArchived = Number(item.is_archived) === 1;
        return `<article class="content-card content-card-with-bottom-actions assistance-card${isPinned ? " assistance-pinned" : ""}"><div class="meta">${escapeHTML(item.category || "Community program")}${isPinned ? '<span class="assistance-pin">Pinned today</span>' : ""}</div><h3>${escapeHTML(item.title)}</h3><p>${escapeHTML(item.description || "")}</p><p><strong>Eligibility:</strong> ${escapeHTML(item.eligibility || "See program details")}</p><p><strong>Deadline:</strong> ${formatDateOnly(item.deadline)}</p><div class="content-card-actions">${isArchived ? '<span class="announcement-archived-badge">Archived</span>' : renderArchiveButton("assistance", item.id)}${renderDeleteButton("assistance", item.id)}</div></article>`;
      })
      .join(""),
  );
}
async function loadLostFound() {
  renderListFromApi("/lost-found", "#lostFoundList", (items) =>
    items
      .map(
        (item) => {
          const status = item.item_status || item.status || "Lost";
          const statusClassName = statusClass(status);
          const canEditStatus =
            currentUser &&
            ["official", "admin"].includes(currentUser.role);
          const deleteButton =
            item.item_status === "Found"
              ? renderDeleteButton("foundListing", item.id)
              : "";
          const statusControl = canEditStatus
            ? `<div class="lost-found-actions"><select class="status-select lost-found-status-select" aria-label="Update lost and found status" data-lost-found-status-id="${escapeHTML(item.id)}">
                <option ${status === "Lost" ? "selected" : ""}>Lost</option>
                <option ${status === "Found" ? "selected" : ""}>Found</option>
                <option ${status === "Returned" ? "selected" : ""}>Returned</option>
              </select><button class="btn btn-outline btn-small" data-lost-found-update="${escapeHTML(item.id)}">Update</button><button class="btn btn-outline btn-small" data-archive-type="lost_found" data-archive-id="${escapeHTML(item.id)}">Archive</button>${deleteButton}</div>`
            : "";
          const category = item.category
            ? `<p><strong>Category:</strong> ${escapeHTML(item.category)}</p>`
            : "";
          return `<article class="content-card"><div class="meta lost-found-status ${statusClassName}">${escapeHTML(status)}</div><h3>${escapeHTML(item.item_name || item.title)}</h3>${category}<p>${escapeHTML(item.description || "")}</p><p><strong>Location:</strong> ${escapeHTML(item.location || "Not specified")}</p>${statusControl || deleteButton}</article>`;
        },
      )
      .join(""),
  );
}
async function renderListFromApi(path, selector, render) {
  const box = $(selector);
  try {
    const result = await api(path);
    const items =
      result.items ||
      result.events ||
      result.programs ||
      result.listings ||
      result.data ||
      result ||
      [];
    box.innerHTML =
      Array.isArray(items) && items.length
        ? render(items)
        : '<div class="empty-state">Nothing has been posted yet.</div>';
    applySearchToTarget(selector);
  } catch (err) {
    box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}<br>HTTP 404: Not Found</div>`;
  }
}
function statusClass(status = "") {
  return String(status).toLowerCase().replace(/\s+/g, "-");
}
function formatDate(value) {
  if (!value) return "Recently posted";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? escapeHTML(value) : d.toLocaleDateString();
}

function formatDateOnly(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(String(value || ""));
  if (!match) return formatDate(value);

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return escapeHTML(value);
  }
  return date.toLocaleDateString();
}

async function loadDashboard() {
  if (!currentUser || !["official", "admin"].includes(currentUser.role)) return;
  try {
    const result = await api("/analytics/overview");
    const data = result.overview || result;
    $("#statTotal").textContent = data.total_reports ?? data.totalReports ?? 0;
    $("#statPending").textContent =
      data.pending_reports ?? data.pendingReports ?? 0;
    $("#statResolved").textContent =
      data.resolved_reports ?? data.resolvedReports ?? 0;
    $("#statEvents").textContent =
      data.upcoming_events ?? data.upcomingEvents ?? 0;
  } catch (err) {
    toast(`Dashboard summary: ${err.message}`);
  }
  try {
    const result = await api("/analytics/concerns");
    const rows = result.categories || result.data || result || [];
    const max = Math.max(
      1,
      ...rows.map((x) => Number(x.total || x.count || 0)),
    );
    $("#categoryChart").innerHTML =
      Array.isArray(rows) && rows.length
        ? rows
            .map(
              (x) =>
                `<div class="bar-row"><span>${escapeHTML(x.category)}</span><div class="bar-track"><div class="bar-fill" style="width:${(Number(x.total || x.count || 0) / max) * 100}%"></div></div><strong>${Number(x.total || x.count || 0)}</strong></div>`,
            )
            .join("")
        : "No analytics data yet.";
  } catch {
    $("#categoryChart").textContent =
      "Category analytics endpoint is not available yet.";
  }
  try {
    const result = await api("/analytics/events");
    const rows = result.events || result.data || result || [];
    $("#eventInterestList").innerHTML =
      Array.isArray(rows) && rows.length
        ? rows
            .map(
              (event) =>
                `<div class="event-interest-row"><span>${escapeHTML(event.title)}</span><strong>${Number(event.participants || 0)} interested</strong></div>`,
            )
            .join("")
        : '<div class="empty-state">No events have been posted yet.</div>';
  } catch (err) {
    $("#eventInterestList").innerHTML =
      `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
  try {
    const result = await api("/concerns");
    const items = result.concerns || result.data || result || [];
    const recentHtml = Array.isArray(items)
      ? items.map(renderRecentOfficialConcern).join("")
      : "";
    const manageHtml = Array.isArray(items)
      ? items.map(renderManageOfficialConcern).join("")
      : "";
    $("#officialConcernList").innerHTML =
      recentHtml || '<div class="empty-state">No concerns found.</div>';
    $("#manageConcernList").innerHTML =
      manageHtml || '<div class="empty-state">No concerns found.</div>';
    applySearchToTarget("#manageConcernList");
  } catch (err) {
    const error = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
    $("#officialConcernList").innerHTML = error;
    $("#manageConcernList").innerHTML = error;
  }
  await loadFeedback();
}
async function loadArchivedRecords() {
  const box = $("#archiveList");
  if (!box || !currentUser || !["official", "admin"].includes(currentUser.role)) {
    return;
  }
  box.innerHTML = '<div class="empty-state">Loading archived records...</div>';
  try {
    const result = await api("/archive");
    const records = result.records || result.data || result || [];
    box.innerHTML =
      Array.isArray(records) && records.length
        ? records.map(renderArchivedRecord).join("")
        : '<div class="empty-state">No records have been archived.</div>';
    applySearchToTarget("#archiveList");
  } catch (err) {
    box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}
function renderArchivedRecord(archive) {
  const record = archive.record_data || {};
  const isConcern = archive.entity_type === "concern";
  const isAnnouncement = archive.entity_type === "announcement";
  const isAssistance = archive.entity_type === "assistance";
  const title = isAnnouncement
    ? record.title || "Announcement"
    : isAssistance
      ? record.title || "Assistance program"
      : isConcern
      ? record.title || "Concern report"
      : record.item_name || "Lost and found listing";
  const label = isAnnouncement
    ? "Announcement"
    : isAssistance
      ? "Assistance program"
      : isConcern
      ? "Concern report"
      : "Lost &amp; Found";
  const details = isAnnouncement
    ? [
        record.category,
        record.author_name && `Published by ${record.author_name}`,
        record.published_at && `Published ${formatDate(record.published_at)}`,
        record.event_date && `Event date ${formatDateOnly(record.event_date)}`,
      ]
    : isAssistance
      ? [
          record.category,
          record.eligibility && `Eligibility: ${record.eligibility}`,
          (record.deadline_date || record.deadline) &&
            `Deadline ${formatDateOnly(record.deadline_date || record.deadline)}`,
        ]
      : isConcern
      ? [
        record.category,
        record.location,
        record.status,
        record.resident_name && `Submitted by ${record.resident_name}`,
      ]
      : [
        record.category,
        record.location,
        record.item_status,
      ];
  const description = isAnnouncement ? record.content : record.description;
  const descriptionHtml = description
    ? `<p>${escapeHTML(description)}</p>`
    : "";
  return `<div class="list-item archived-record"><div><span class="eyebrow">${label}</span><h4>${escapeHTML(title)}</h4><p>${details.filter(Boolean).map(escapeHTML).join(" · ")}</p>${descriptionHtml}<p class="meta">Archived ${formatDate(archive.archived_at)}</p></div><div class="status-actions"><button class="btn btn-outline btn-small" data-unarchive-id="${escapeHTML(archive.id)}">Unarchive</button></div></div>`;
}
function renderRecentOfficialConcern(item) {
  const details = [item.category, item.location]
    .filter(Boolean)
    .map(escapeHTML)
    .join(" · ");
  const submittedBy = item.resident_name
    ? `Submitted by ${escapeHTML(item.resident_name)}`
    : "Submitted by resident";
  const status = item.status || "Pending";
  return `<div class="list-item"><div><h4>${escapeHTML(item.title)}</h4><p>${details || "General concern"}</p><p>${escapeHTML(item.description || "")}</p><p class="meta">${submittedBy} · ${formatDate(item.created_at)}</p></div><span class="pill ${statusClass(status)}">${escapeHTML(status)}</span></div>`;
}
function renderManageOfficialConcern(item) {
  const details = [item.category, item.location]
    .filter(Boolean)
    .map(escapeHTML)
    .join(" · ");
  const submittedBy = item.resident_name
    ? `Submitted by ${escapeHTML(item.resident_name)}`
    : "Submitted by resident";
  return `<div class="list-item manage-concern-row"><div><h4>${escapeHTML(item.title)}</h4><p>${details || "General concern"}</p><p>${escapeHTML(item.description || "")}</p><p class="meta">${submittedBy} · ${formatDate(item.created_at)}</p></div><div class="status-actions"><select class="status-select" aria-label="Update concern status" data-status-id="${item.id}"><option ${item.status === "Pending" ? "selected" : ""}>Pending</option><option ${item.status === "In Progress" ? "selected" : ""}>In Progress</option><option ${item.status === "Resolved" ? "selected" : ""}>Resolved</option></select><button class="btn btn-outline btn-small" data-update-id="${item.id}">Update</button><button class="btn btn-outline btn-small" data-archive-type="concern" data-archive-id="${escapeHTML(item.id)}">Archive</button>${renderDeleteButton("concern", item.id)}</div></div>`;
}
async function loadFeedback() {
  const box = $("#officialFeedbackList");
  box.innerHTML = '<div class="empty-state">Loading feedback...</div>';
  try {
    const result = await api("/feedback");
    const items = result.feedback || result.data || result;
    if (!Array.isArray(items)) throw new Error("Unexpected feedback response.");
    const sortedItems = [...items].sort(
      (a, b) => Number(b.rating) - Number(a.rating),
    );
    box.innerHTML = sortedItems.length
      ? sortedItems
          .map(
            (item) => `
      <div class="list-item feedback-item" data-feedback-rating-item="${escapeHTML(item.rating)}"><div>
        <h4>${escapeHTML(item.resident_name || "Resident")}</h4>
        <p>Rating: ${escapeHTML(item.rating)} / 5 · ${formatDate(item.created_at)}</p>
        <p>${escapeHTML(item.message || "").replace(/\r?\n/g, "<br>")}</p>
      </div></div>`,
          )
          .join("")
      : "";
    const activeFilter = $("#feedbackRatingFilters .is-active");
    applyFeedbackRatingFilter(
      activeFilter ? activeFilter.dataset.feedbackRating : "all",
    );
  } catch (err) {
    box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

function applyFeedbackRatingFilter(rating) {
  const buttons = $$("#feedbackRatingFilters [data-feedback-rating]");
  buttons.forEach((button) => {
    const isActive = button.dataset.feedbackRating === rating;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });

  const feedbackItems = $$("#officialFeedbackList [data-feedback-rating-item]");
  let visibleCount = 0;
  feedbackItems.forEach((item) => {
    const isVisible =
      rating === "all" || item.dataset.feedbackRatingItem === rating;
    item.hidden = !isVisible;
    if (isVisible) visibleCount += 1;
  });

  let emptyState = $("#feedbackFilterEmptyState");
  if (!emptyState) {
    emptyState = document.createElement("div");
    emptyState.id = "feedbackFilterEmptyState";
    emptyState.className = "empty-state";
    $("#officialFeedbackList").append(emptyState);
  }
  const showEmptyState = feedbackItems.length === 0 || visibleCount === 0;
  emptyState.hidden = !showEmptyState;
  emptyState.textContent =
    rating === "all"
      ? "No resident feedback has been submitted yet."
      : `No feedback has a ${rating} rating yet.`;
}

$("#mainNav").addEventListener("click", (e) => {
  const b = e.target.closest("[data-page]");
  if (b) showPage(b.dataset.page);
});
$$("[data-go]").forEach((b) =>
  b.addEventListener("click", () => showPage(b.dataset.go)),
);
function setMobileMenu(open) {
  $("#mainNav").classList.toggle("open", open);
  $("#navOverlay").classList.toggle("open", open);
  $("#menuToggle").setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("menu-open", open);
  if (open) $("#sidebarClose").focus();
}
$("#menuToggle").setAttribute("aria-expanded", "false");
$("#menuToggle").addEventListener("click", () =>
  setMobileMenu(!$("#mainNav").classList.contains("open")),
);
$("#sidebarClose").addEventListener("click", () => setMobileMenu(false));
$("#navOverlay").addEventListener("click", () => setMobileMenu(false));
window.addEventListener("resize", () => {
  if (window.innerWidth > 820 && $("#mainNav").classList.contains("open")) {
    setMobileMenu(false);
  }
});
$("#loginOpen").addEventListener("click", () => openAuth("login"));
$("#registerOpen").addEventListener("click", () => openAuth("register"));
$("#deleteConfirmCancel").addEventListener("click", () =>
  closeDeleteConfirmation(),
);
$("#deleteConfirmModal").addEventListener("click", (e) => {
  if (e.target.id === "deleteConfirmModal") closeDeleteConfirmation();
});
$("#logoutConfirmCancel").addEventListener("click", () =>
  closeLogoutConfirmation(),
);
$("#logoutConfirmModal").addEventListener("click", (e) => {
  if (e.target.id === "logoutConfirmModal") closeLogoutConfirmation();
});
$("#deleteConfirmDelete").addEventListener("click", async () => {
  if (!pendingDelete) return;

  const { type, id } = pendingDelete;
  const endpoint = DELETE_ENDPOINTS[type];
  const confirmButton = $("#deleteConfirmDelete");
  confirmButton.disabled = true;
  confirmButton.textContent = "Deleting...";

  try {
    await api(`${endpoint}/${encodeURIComponent(id)}`, { method: "DELETE" });
    closeDeleteConfirmation(false);
    toast(`${DELETE_LABELS[type]} deleted.`);
    refreshAfterDelete(type);
  } catch (err) {
    closeDeleteConfirmation();
    toast(err.message);
  } finally {
    confirmButton.disabled = false;
    confirmButton.textContent = "Delete permanently";
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("#mainNav").classList.contains("open")) {
    setMobileMenu(false);
    $("#menuToggle").focus();
  }
  if (
    e.key === "Escape" &&
    !$("#deleteConfirmModal").classList.contains("hidden")
  ) {
    closeDeleteConfirmation();
  }
  if (
    e.key === "Escape" &&
    !$("#logoutConfirmModal").classList.contains("hidden")
  ) {
    closeLogoutConfirmation();
  }
});
$("#officialLoginBtn").addEventListener("click", () => openAuth("login"));
$("#modalClose").addEventListener("click", closeAuth);
let authBackdropPointerDown = false;
$("#authModal").addEventListener("pointerdown", (e) => {
  authBackdropPointerDown = e.button === 0 && e.target === e.currentTarget;
});
$("#authModal").addEventListener("pointerup", (e) => {
  const clickedBackdrop =
    authBackdropPointerDown && e.target === e.currentTarget;
  authBackdropPointerDown = false;
  if (clickedBackdrop) closeAuth();
});
$("#authModal").addEventListener("pointercancel", () => {
  authBackdropPointerDown = false;
});
$$(".auth-tab").forEach((tab) =>
  tab.addEventListener("click", () => setAuthTab(tab.dataset.auth)),
);
$("#forgotPasswordOpen").addEventListener("click", () => {
  $("#forgotPasswordEmail").value = $("#loginForm input[name='email']").value;
  $("#authTabs").classList.add("hidden");
  $("#loginForm").classList.add("hidden");
  $("#forgotPasswordForm").classList.remove("hidden");
});
$("#forgotPasswordBack").addEventListener("click", () => setAuthTab("login"));
$("#resetPasswordBack").addEventListener("click", () => {
  $("#forgotPasswordEmail").value = $("#resetPasswordEmail").value;
  $("#resetPasswordForm").classList.add("hidden");
  $("#forgotPasswordForm").classList.remove("hidden");
});
$("#otpBackBtn").addEventListener("click", () => {
  const returnTab = otpPurpose === "register" ? "register" : "login";
  $("#otpForm").reset();
  setAuthTab(returnTab);
});
$$(".otp-digit").forEach((input, index, inputs) => {
  input.addEventListener("input", () => {
    const value = input.value.replace(/\D/g, "");
    if (value.length > 1) {
      fillOtpDigits(index, value);
      return;
    }
    input.value = value;
    updateOtpValue();
    if (value && inputs[index + 1]) inputs[index + 1].focus();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Backspace" && !input.value && inputs[index - 1]) {
      inputs[index - 1].focus();
    } else if (event.key === "ArrowLeft" && inputs[index - 1]) {
      event.preventDefault();
      inputs[index - 1].focus();
    } else if (event.key === "ArrowRight" && inputs[index + 1]) {
      event.preventDefault();
      inputs[index + 1].focus();
    }
  });
  input.addEventListener("paste", (event) => {
    const value = event.clipboardData.getData("text").replace(/\D/g, "");
    if (!value) return;
    event.preventDefault();
    fillOtpDigits(index, value);
  });
});
$$(".reset-otp-digit").forEach((input, index, inputs) => {
  input.addEventListener("input", () => {
    const value = input.value.replace(/\D/g, "");
    if (value.length > 1) {
      fillResetOtpDigits(index, value);
      return;
    }
    input.value = value;
    updateResetOtpValue();
    if (value && inputs[index + 1]) inputs[index + 1].focus();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Backspace" && !input.value && inputs[index - 1]) {
      inputs[index - 1].focus();
    } else if (event.key === "ArrowLeft" && inputs[index - 1]) {
      event.preventDefault();
      inputs[index - 1].focus();
    } else if (event.key === "ArrowRight" && inputs[index + 1]) {
      event.preventDefault();
      inputs[index + 1].focus();
    }
  });
  input.addEventListener("paste", (event) => {
    const value = event.clipboardData.getData("text").replace(/\D/g, "");
    if (!value) return;
    event.preventDefault();
    fillResetOtpDigits(index, value);
  });
});
$("#sendOtpBtn").addEventListener("click", async () => {
  if (otpPurpose !== "register") return;
  const button = $("#sendOtpBtn");
  button.disabled = true;
  try {
    const result = await api("/auth/register/send-otp", { method: "POST" });
    if (!result.otpSent) throw new Error("The verification code was not sent.");
    otpSent = true;
    setOtpDigitInputsDisabled(false);
    clearOtpDigits();
    button.textContent = "Resend OTP";
    $("#otpDescription").textContent = result.message;
    $$(".otp-digit")[0].focus();
    toast(result.message);
  } catch (err) {
    toast(err.message);
  } finally {
    button.disabled = false;
  }
});
$("#refreshFeedbackBtn").addEventListener("click", loadFeedback);
$("#feedbackRatingFilters").addEventListener("click", (e) => {
  const button = e.target.closest("[data-feedback-rating]");
  if (button) applyFeedbackRatingFilter(button.dataset.feedbackRating);
});
$("#myConcernsBtn").addEventListener("click", async () => {
  if (!currentUser) {
    openAuth("login");
    return;
  }
  const box = $("#myConcernList");
  box.innerHTML = '<div class="empty-state">Loading your concerns...</div>';
  box.scrollIntoView({ behavior: "smooth", block: "center" });
  await loadMyConcerns();
});

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = $("#loginSubmitBtn");
  const buttonLabel = button.querySelector(".login-button-label");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.classList.add("is-loading");
  buttonLabel.textContent = "Logging in...";
  try {
    const result = await api("/auth/login", {
      method: "POST",
      body: JSON.stringify(formObject(e.target)),
    });
    if (!result.user) throw new Error("Login did not complete.");
    currentUser = result.user;
    e.target.reset();
    updateAuthUI();
    closeAuth();
    toast(result.message || "Login successful.");
    showPage("home");
  } catch (err) {
    toast(err.message);
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.classList.remove("is-loading");
    buttonLabel.textContent = "Log in";
  }
});
$("#forgotPasswordForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = formObject(e.target).email.trim();
  try {
    const result = await api("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
    $("#resetPasswordForm").reset();
    $("#resetPasswordEmail").value = email;
    $("#resetPasswordDescription").textContent = result.message;
    $("#forgotPasswordForm").classList.add("hidden");
    $("#resetPasswordForm").classList.remove("hidden");
    $(".reset-otp-digit").focus();
    toast(result.message);
  } catch (err) {
    toast(err.message);
  }
});
$("#resetPasswordForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = formObject(e.target);
  if (data.password !== data.confirm_password) {
    toast("Passwords do not match.");
    return;
  }

  const email = data.email;
  delete data.confirm_password;
  try {
    const result = await api("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(data),
    });
    e.target.reset();
    $("#loginForm input[name='email']").value = email;
    $("#loginForm input[name='password']").value = "";
    setAuthTab("login");
    toast(result.message);
  } catch (err) {
    toast(err.message);
  }
});
$("#otpForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const result = await api("/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify(formObject(e.target)),
    });
    if (!result.registrationComplete)
      throw new Error("Email verification did not complete.");
    e.target.reset();
    $("#registerForm").reset();
    setAuthTab("login");
    toast(result.message);
  } catch (err) {
    toast(err.message);
  }
});
$("#registerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = formObject(e.target);
  if (data.password !== data.confirm_password)
    return toast("Passwords do not match.");
  delete data.confirm_password;
  try {
    const result = await api("/auth/register", {
      method: "POST",
      body: JSON.stringify(data),
    });
    if (!result.requiresOtp || result.purpose !== "register") {
      throw new Error(
        "Email verification is not enabled on the backend. Restart the backend and try again.",
      );
    }
    showOtpChallenge("register", result.message, false);
    toast(result.message);
  } catch (err) {
    toast(err.message);
  }
});
$("#logoutBtn").addEventListener("click", () => {
  openLogoutConfirmation($("#logoutBtn"));
});
$("#logoutConfirmProceed").addEventListener("click", async () => {
  const confirmButton = $("#logoutConfirmProceed");
  confirmButton.disabled = true;
  confirmButton.textContent = "Logging out...";
  try {
    await api("/auth/logout", { method: "POST" });
  } catch {}
  closeLogoutConfirmation(false);
  currentUser = null;
  updateAuthUI();
  toast("You have logged out.");
  confirmButton.disabled = false;
  confirmButton.textContent = "Log out";
});

$("#concernForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return openAuth("login");
  const data = formObject(e.target);
  try {
    await api("/concerns", { method: "POST", body: JSON.stringify(data) });
    e.target.reset();
    toast("Concern submitted successfully.");
    loadMyConcerns();
  } catch (err) {
    toast(err.message);
  }
});
$("#announcementForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  setAnnouncementDateMinimum();
  const eventDateInput = $("#announcementForm [name='event_date']");
  eventDateInput.setCustomValidity("");
  if (eventDateInput.value && eventDateInput.value < eventDateInput.min) {
    eventDateInput.setCustomValidity("Event date cannot be before today.");
    eventDateInput.reportValidity();
    return;
  }
  try {
    await api("/announcements", {
      method: "POST",
      body: JSON.stringify(formObject(e.target)),
    });
    e.target.reset();
    toast("Announcement published.");
    loadAnnouncements();
  } catch (err) {
    toast(err.message);
  }
});
$("#eventForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const eventDate = new Date($("#eventForm input[name='event_date']").value);
  if (Number.isNaN(eventDate.getTime()) || eventDate.getTime() <= Date.now()) {
    toast("Choose a future date and time for the event.");
    return;
  }

  try {
    await api("/events", {
      method: "POST",
      body: JSON.stringify(formObject(e.target)),
    });
    e.target.reset();
    toast("Event created.");
    loadEvents();
  } catch (err) {
    toast(err.message);
  }
});
function updateEventDateMinimum() {
  const minimum = new Date();
  minimum.setMinutes(minimum.getMinutes() + 1, 0, 0);
  const pad = (value) => String(value).padStart(2, "0");
  $("#eventForm input[name='event_date']").min =
    `${minimum.getFullYear()}-${pad(minimum.getMonth() + 1)}-${pad(minimum.getDate())}` +
    `T${pad(minimum.getHours())}:${pad(minimum.getMinutes())}`;
}
const eventDateInput = $("#eventForm input[name='event_date']");
updateEventDateMinimum();
eventDateInput.addEventListener("focus", updateEventDateMinimum);
function updateAssistanceDeadlineMinimum() {
  const today = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  $("#assistanceForm input[name='deadline']").min =
    `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
}
const assistanceDeadlineInput = $("#assistanceForm input[name='deadline']");
updateAssistanceDeadlineMinimum();
assistanceDeadlineInput.addEventListener("focus", updateAssistanceDeadlineMinimum);
function limitDateYear(input) {
  input.addEventListener("input", () => {
    const match = input.value.match(/^(\d{5,})-(.*)$/);
    if (match) input.value = `${match[1].slice(0, 4)}-${match[2]}`;
  });
}
limitDateYear(assistanceDeadlineInput);
limitDateYear($("#eventForm input[name='event_date']"));
limitDateYear($("#lostFoundForm input[name='date_reported']"));
$("#assistanceForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("/assistance", {
      method: "POST",
      body: JSON.stringify(formObject(e.target)),
    });
    e.target.reset();
    toast("Program published.");
    loadAssistance();
  } catch (err) {
    toast(err.message);
  }
});
$("#lostFoundForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return openAuth("login");
  try {
    await api("/lost-found", {
      method: "POST",
      body: JSON.stringify(formObject(e.target)),
    });
    e.target.reset();
    toast("Listing submitted.");
    loadLostFound();
  } catch (err) {
    toast(err.message);
  }
});
$("#feedbackForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return openAuth("login");
  try {
    await api("/feedback", {
      method: "POST",
      body: JSON.stringify(formObject(e.target)),
    });
    e.target.reset();
    toast("Thank you for your feedback.");
  } catch (err) {
    toast(err.message);
  }
});
$("#refreshArchiveBtn").addEventListener("click", loadArchivedRecords);
$("#archiveLoginBtn").addEventListener("click", () => openAuth("login"));
document.addEventListener("click", async (e) => {
  const unarchiveButton = e.target.closest("[data-unarchive-id]");
  if (unarchiveButton) {
    if (!currentUser || !["official", "admin"].includes(currentUser.role)) {
      return;
    }
    unarchiveButton.disabled = true;
    try {
      const result = await api(
        `/archive/${unarchiveButton.dataset.unarchiveId}/restore`,
        { method: "POST" },
      );
      toast("Record restored.");
      loadArchivedRecords();
      if (result.entity_type === "concern") {
        loadDashboard();
        if ($("#concerns").classList.contains("active-page")) loadMyConcerns();
      } else if (result.entity_type === "lost_found") {
        loadLostFound();
      } else if (result.entity_type === "announcement") {
        loadAnnouncements();
      } else if (result.entity_type === "assistance") {
        loadAssistance();
      }
    } catch (err) {
      unarchiveButton.disabled = false;
      toast(err.message);
    }
    return;
  }

  const archiveButton = e.target.closest("[data-archive-type]");
  if (archiveButton) {
    if (!currentUser || !["official", "admin"].includes(currentUser.role)) {
      return;
    }
    archiveButton.disabled = true;
    try {
      const { archiveType, archiveId } = archiveButton.dataset;
      await api(`/archive/${archiveType}/${archiveId}`, { method: "POST" });
      toast("Record archived.");
      if (archiveType === "concern") {
        loadDashboard();
        if ($("#concerns").classList.contains("active-page")) loadMyConcerns();
      } else if (archiveType === "lost_found") {
        loadLostFound();
      } else if (archiveType === "announcement") {
        loadAnnouncements();
      } else if (archiveType === "assistance") {
        loadAssistance();
      }
    } catch (err) {
      archiveButton.disabled = false;
      toast(err.message);
    }
    return;
  }

  const lostFoundUpdate = e.target.closest("[data-lost-found-update]");
  if (lostFoundUpdate) {
    const id = lostFoundUpdate.dataset.lostFoundUpdate;
    const itemStatus = lostFoundUpdate
      .closest(".lost-found-actions")
      .querySelector("[data-lost-found-status-id]").value;
    try {
      await api(`/lost-found/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ item_status: itemStatus }),
      });
      toast("Lost and found status updated.");
      loadLostFound();
    } catch (err) {
      toast(err.message);
    }
    return;
  }

  const deleteButton = e.target.closest("[data-delete-type]");
  if (deleteButton) {
    const type = deleteButton.dataset.deleteType;
    if (!DELETE_ENDPOINTS[type] || !currentUser || currentUser.role !== "admin")
      return;
    openDeleteConfirmation(type, deleteButton.dataset.deleteId, deleteButton);
    return;
  }

  const register = e.target.closest("[data-event-register]");
  if (register) {
    if (!currentUser) return openAuth("login");
    const wasRegistered = register.dataset.eventRegistered === "true";
    register.disabled = true;
    register.textContent = "Saving...";
    try {
      await api(`/events/${register.dataset.eventRegister}/register`, {
        method: wasRegistered ? "DELETE" : "POST",
      });
      toast(
        wasRegistered
          ? "Your event interest was removed."
          : "Your event registration was recorded.",
      );
      loadEvents();
    } catch (err) {
      toast(err.message);
      register.disabled = false;
      register.dataset.eventRegistered = String(wasRegistered);
      register.textContent = wasRegistered
        ? "Registered interest"
        : "Register interest";
    }
  }
  const update = e.target.closest("[data-update-id]");
  if (update) {
    const id = update.dataset.updateId;
    const status = update
      .closest(".list-item")
      .querySelector("[data-status-id]").value;
    const update_message = `Status changed to ${status}.`;
    try {
      await api(`/concerns/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status, update_message }),
      });
      toast("Concern status updated.");
      loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }
});
$("#year").textContent = new Date().getFullYear();
$$("[data-search-target]").forEach((input) => {
  input.addEventListener("input", () => filterSearchResults(input));
});
checkSession().then(() => {
  loadAnnouncements();
});
