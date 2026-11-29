/* KuttyBaby Web / iOS PWA — 4-Tab Controller synced via Google Drive kuttybaby-family.json */

(function () {
  let state = KuttyDrive.loadState();
  let activeTab = "now"; // now | history | journey | profile
  let activeModal = null; // null | { kind: 'log', type, eventId? } | { kind: 'sleep-start' } | { kind: 'baby', babyId? } | { kind: 'prefs' }
  let histFilter = "ALL";
  let histSearch = "";
  let journeyDays = 7;
  let growthTab = "WEIGHT"; // WEIGHT | LENGTH | HEAD
  let rhythmFilter = "All"; // All | Sleep | Feeds | Diapers
  let rhythmDays = 7;
  let syncBusy = false;
  let apiReady = false;
  let toastTimer = null;

  // Read incoming invite params from join.html -> ./app/?familyId=...&ownerName=...&inviteeName=...&baby=...&role=...
  const urlParams = new URLSearchParams(window.location.search);
  const incomingInvite = urlParams.get("familyId") || urlParams.get("owner") || urlParams.get("inviteeName")
    ? {
        familyId: urlParams.get("familyId") || "",
        owner: urlParams.get("owner") || "",
        ownerName: urlParams.get("ownerName") || "",
        inviteeName: urlParams.get("inviteeName") || "",
        baby: urlParams.get("baby") || "",
        role: (urlParams.get("role") || "EDITOR").toUpperCase()
      }
    : null;

  if (incomingInvite?.inviteeName && !state.caregiverName) {
    state.caregiverName = normalizeName(incomingInvite.inviteeName);
    KuttyDrive.saveState(state);
  }

  const appEl = document.getElementById("app");
  const modalRoot = document.getElementById("modal-root");
  const toastEl = document.getElementById("toast");

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 3200);
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function normalizeName(s) {
    return String(s || "").trim().split(/\s+/).filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ");
  }

  // --- Units (#3) ---
  function fmtVol(ml) {
    if (state.units.volume === "OZ") return (ml / 29.5735).toFixed(1).replace(/\.0$/, "") + " oz";
    return Math.round(ml) + " ml";
  }
  function parseVolToMl(v) {
    const n = parseFloat(v);
    if (isNaN(n)) return null;
    return state.units.volume === "OZ" ? Math.round(n * 29.5735) : Math.round(n);
  }
  function fmtVolInput(ml) {
    if (ml == null) return "";
    return state.units.volume === "OZ" ? (ml / 29.5735).toFixed(1).replace(/\.0$/, "") : String(Math.round(ml));
  }
  function fmtWeight(kg) {
    if (state.units.weight === "LB") return ((kg * 1000) / 453.59237).toFixed(2) + " lb";
    return kg.toFixed(2) + " kg";
  }
  function weightVal(kg) {
    return state.units.weight === "LB" ? (kg * 1000) / 453.59237 : kg;
  }
  function parseWeightToKg(v) {
    const n = parseFloat(v);
    if (isNaN(n)) return null;
    return state.units.weight === "LB" ? (n * 453.59237) / 1000 : n;
  }
  function fmtLen(cm) {
    if (state.units.length === "IN") return (cm / 2.54).toFixed(1).replace(/\.0$/, "") + " in";
    return cm.toFixed(1).replace(/\.0$/, "") + " cm";
  }
  function lenVal(cm) {
    return state.units.length === "IN" ? cm / 2.54 : cm;
  }
  function parseLenToCm(v) {
    const n = parseFloat(v);
    if (isNaN(n)) return null;
    return state.units.length === "IN" ? n * 2.54 : n;
  }
  function fmtTemp(c) {
    if (state.units.temp === "F") return (c * 9 / 5 + 32).toFixed(1) + " °F";
    return c.toFixed(1) + " °C";
  }
  function parseTempToC(v) {
    const n = parseFloat(v);
    if (isNaN(n)) return null;
    return state.units.temp === "F" ? (n - 32) * 5 / 9 : n;
  }

  // --- Sleep Schedule (#5) ---
  function isDaytimeHour(h) {
    const s = state.sleepSchedule.dayStartHour;
    const e = state.sleepSchedule.nightStartHour;
    if (s === e) return true;
    return s < e ? (h >= s && h < e) : (h >= s || h < e);
  }
  function defaultSleepTypeForHour(h) {
    return isDaytimeHour(h) ? "SLEEP_NAP" : "SLEEP_NIGHT";
  }
  function fmtHour(h) {
    const hh = ((h % 24) + 24) % 24;
    const ampm = hh >= 12 ? "PM" : "AM";
    const h12 = hh === 0 ? 12 : hh > 12 ? hh - 12 : hh;
    return h12 + " " + ampm;
  }

  // --- WHO Sex-Specific Percentiles (#4) ---
  const WHO = {
    WEIGHT_boy: [[0,3500,450],[1,4500,550],[2,5600,650],[3,6400,700],[4,7000,750],[5,7500,800],[6,7900,850],[9,8900,950],[12,9600,1050],[18,10900,1200],[24,12200,1400]],
    WEIGHT_girl: [[0,3300,430],[1,4200,520],[2,5100,620],[3,5800,670],[4,6400,720],[5,6900,770],[6,7300,820],[9,8200,900],[12,8900,1000],[18,10200,1150],[24,11500,1300]],
    LENGTH_boy: [[0,49.9,1.9],[1,54.7,1.9],[2,58.4,2.0],[3,61.4,2.1],[6,67.6,2.2],[9,72.0,2.4],[12,75.7,2.5],[18,82.3,2.8],[24,87.8,3.1],[36,96.1,3.7]],
    LENGTH_girl: [[0,49.1,1.9],[1,53.7,2.0],[2,57.1,2.1],[3,59.8,2.2],[6,65.7,2.3],[9,70.1,2.5],[12,74.0,2.6],[18,80.7,2.9],[24,86.4,3.2],[36,95.1,3.8]],
    HEAD_boy: [[0,34.5,1.2],[1,37.3,1.2],[2,39.1,1.2],[3,40.5,1.2],[6,43.3,1.2],[9,45.0,1.3],[12,46.1,1.3],[18,47.4,1.3],[24,48.3,1.4]],
    HEAD_girl: [[0,33.9,1.2],[1,36.5,1.2],[2,38.3,1.2],[3,39.5,1.2],[6,42.2,1.3],[9,43.8,1.3],[12,44.9,1.3],[18,46.2,1.4],[24,47.2,1.4]]
  };

  function normalCdf(z) {
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const d = 0.3989423 * Math.exp(-z * z / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }

  function whoPercentile(metric, valCanonical, ageMonths, sex) {
    const key = metric + "_" + (sex === "girl" ? "girl" : "boy");
    const tbl = WHO[key] || WHO.WEIGHT_boy;
    let med = tbl[tbl.length - 1][1], sd = tbl[tbl.length - 1][2];
    if (ageMonths <= tbl[0][0]) { med = tbl[0][1]; sd = tbl[0][2]; }
    else {
      for (let i = 0; i < tbl.length - 1; i++) {
        if (ageMonths >= tbl[i][0] && ageMonths <= tbl[i + 1][0]) {
          const f = (ageMonths - tbl[i][0]) / (tbl[i + 1][0] - tbl[i][0]);
          med = tbl[i][1] + f * (tbl[i + 1][1] - tbl[i][1]);
          sd = tbl[i][2] + f * (tbl[i + 1][2] - tbl[i][2]);
          break;
        }
      }
    }
    const z = (valCanonical - med) / sd;
    return Math.max(0, Math.min(100, Math.round(normalCdf(z) * 100)));
  }

  // --- Helpers ---
  function liveBabies() {
    return (state.familyFile.babies || []).filter((b) => !b.isDeleted);
  }
  function currentBaby() {
    const list = liveBabies();
    return list.find((b) => b.id === state.selectedBabyId) || list[0] || null;
  }
  function babyEvents(babyId) {
    return (state.familyFile.events || [])
      .filter((e) => !e.isDeleted && e.babyId === babyId)
      .sort((a, b) => b.startUtcMillis - a.startUtcMillis);
  }
  function parsePayload(e) {
    try { return JSON.parse(e.payloadJson || "{}"); } catch { return {}; }
  }
  function fmtClock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const mm = String(m).padStart(2, "0"), ss = String(sec).padStart(2, "0");
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  function fmtDurMin(min) {
    const m = Math.max(0, Math.round(min));
    if (m < 1) return "just now";
    if (m < 60) return m + "m";
    const h = Math.floor(m / 60), rem = m % 60;
    return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
  }
  function fmtAgo(ms, now) {
    const d = now - ms;
    if (d < 45000) return "just now";
    return fmtDurMin(d / 60000) + " ago";
  }
  function fmtTime(ms) {
    return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  function ageLabel(baby) {
    const dobMs = baby.dateOfBirthEpochDay * 86400000;
    const days = Math.max(0, Math.floor((Date.now() - dobMs) / 86400000));
    if (days < 14) return days + " days";
    if (days < 60) return Math.floor(days / 7) + "w " + (days % 7) + "d";
    const mo = Math.floor(days / 30.44);
    return mo < 24 ? mo + " months" : Math.floor(mo / 12) + "y " + (mo % 12) + "m";
  }
  function authorDisplayName() {
    return state.caregiverName || state.userName || (state.userEmail ? state.userEmail.split("@")[0] : "Caregiver");
  }
  function authorId() {
    return state.userEmail || authorDisplayName();
  }

  // --- Nursing Timer State (#1) ---
  function getNursingState(ev) {
    const p = parsePayload(ev);
    const activeSide = p.activeSide || p.lastSide || (p.side === "right" ? "right" : "left");
    const isPaused = Boolean(p.isPaused);
    return {
      activeSide,
      isPaused,
      leftAcc: Number(p.leftActiveMillis || 0),
      rightAcc: Number(p.rightActiveMillis || 0),
      segStart: isPaused ? null : Number(p.segmentStartUtcMillis || ev.startUtcMillis)
    };
  }
  function nursingMillis(ns, now) {
    const add = (!ns.isPaused && ns.segStart) ? Math.max(0, now - ns.segStart) : 0;
    const left = ns.leftAcc + (ns.activeSide === "left" ? add : 0);
    const right = ns.rightAcc + (ns.activeSide === "right" ? add : 0);
    return { left, right, total: left + right };
  }
  function resolveLastNursingCue(events) {
    const last = events.find((e) => e.type === "FEED_BREAST" && e.endUtcMillis != null) ||
      events.find((e) => e.type === "FEED_BREAST");
    if (!last) return null;
    const p = parsePayload(last);
    const side = (p.lastSide || p.side || "").toLowerCase();
    if (!side) return null;
    return { lastSide: side, nextSide: side === "left" ? "right" : "left" };
  }

  function describeEvent(e) {
    const p = parsePayload(e);
    const parts = [];
    if (e.type === "FEED_BREAST") {
      if (p.side) parts.push(p.side === "both" ? "Both sides" : p.side[0].toUpperCase() + p.side.slice(1) + " side");
      const l = Number(p.leftActiveMillis || 0), r = Number(p.rightActiveMillis || 0);
      const tot = Number(p.activeMillis || (l + r));
      if (l > 0 && r > 0) parts.push(`L ${Math.max(1, Math.round(l / 60000))}m · R ${Math.max(1, Math.round(r / 60000))}m`);
      else if (tot > 0) parts.push(Math.max(1, Math.round(tot / 60000)) + "m");
    } else if (e.type === "FEED_BOTTLE") {
      if (p.amountMl) parts.push(fmtVol(p.amountMl));
      if (p.milkType) parts.push(p.milkType === "breast_milk" ? "Breast milk" : p.milkType === "formula" ? "Formula" : "Fortified");
    } else if (e.type === "PUMPING") {
      if (p.side) parts.push(p.side === "both" ? "Both sides" : p.side[0].toUpperCase() + p.side.slice(1) + " side");
      if (p.amountMl) parts.push(fmtVol(p.amountMl));
    } else if (e.type === "FEED_SOLIDS") {
      if (p.food) parts.push(p.food);
    } else if (e.type.startsWith("DIAPER_")) {
      const kind = p.diaperKind || (e.type === "DIAPER_DIRTY" ? "dirty" : e.type === "DIAPER_BOTH" ? "both" : "wet");
      parts.push(kind[0].toUpperCase() + kind.slice(1));
      if (p.stoolColour) parts.push(p.stoolColour);
      if (p.stoolConsistency) parts.push(p.stoolConsistency);
      if (p.blowout) parts.push("💥 Blowout");
      if (p.rash) parts.push("Rash");
    } else if (e.type === "GROWTH") {
      const w = p.weightKg || (p.valueCanonical > 200 ? p.valueCanonical / 1000 : p.valueCanonical);
      if (w) parts.push(fmtWeight(w));
      if (p.lengthCm) parts.push(fmtLen(p.lengthCm));
      if (p.headCm) parts.push("Head " + fmtLen(p.headCm));
    } else if (e.type === "TEMPERATURE" && p.tempC != null) {
      parts.push(fmtTemp(p.tempC));
    } else if (e.type === "MEDICINE") {
      if (p.medicineName) parts.push(p.medicineName);
      if (p.dose) parts.push(p.dose);
    } else if (e.type === "VACCINE" && p.vaccineName) {
      parts.push(p.vaccineName);
    } else if (e.type === "ACTIVITY" && p.activityKind) {
      parts.push(p.activityKind);
    } else if (e.type === "MILESTONE" && p.title) {
      parts.push(p.title);
    } else if ((e.type === "SLEEP_NAP" || e.type === "SLEEP_NIGHT") && e.endUtcMillis) {
      parts.push(fmtDurMin((e.endUtcMillis - e.startUtcMillis) / 60000));
    }
    return parts.join(" · ");
  }

  function typeTitle(type) {
    const map = {
      FEED_BREAST: "Breast feed", FEED_BOTTLE: "Bottle", FEED_SOLIDS: "Solids",
      SLEEP_NAP: "Nap", SLEEP_NIGHT: "Night sleep",
      DIAPER_WET: "Diaper (Wet)", DIAPER_DIRTY: "Diaper (Dirty)", DIAPER_BOTH: "Diaper (Both)",
      PUMPING: "Pump", GROWTH: "Growth", TEMPERATURE: "Temperature",
      MEDICINE: "Medicine", VACCINE: "Vaccine", ACTIVITY: "Activity", MILESTONE: "Milestone"
    };
    return map[type] || type;
  }

  // --- Mutations + Immediate Drive Sync ---
  function mutateEvent(ev) {
    if (KuttyDrive.isReadOnly(state)) {
      toast("View-only access: cannot edit entries.");
      return;
    }
    const now = Date.now();
    const stamped = {
      ...ev,
      id: ev.id || KuttyDrive.uuid(),
      timezoneId: ev.timezoneId || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      createdBy: ev.createdBy || authorDisplayName(),
      updatedBy: authorId(),
      updatedAtUtcMillis: now
    };
    const idx = state.familyFile.events.findIndex((x) => x.id === stamped.id);
    if (idx >= 0) state.familyFile.events[idx] = stamped;
    else state.familyFile.events.push(stamped);
    state.familyFile.updatedAtUtcMillis = now;
    state.localDirty = true;
    KuttyDrive.saveState(state);
    render();
    triggerBackgroundSync();
  }

  function mutateBaby(baby) {
    if (KuttyDrive.isReadOnly(state)) return;
    const now = Date.now();
    const stamped = {
      ...baby,
      id: baby.id || KuttyDrive.uuid(),
      familyId: state.familyFile.familyId,
      name: normalizeName(baby.name),
      caregiverName: baby.caregiverName ? normalizeName(baby.caregiverName) : null,
      updatedBy: authorId(),
      updatedAtUtcMillis: now,
      isDeleted: Boolean(baby.isDeleted)
    };
    const idx = state.familyFile.babies.findIndex((x) => x.id === stamped.id);
    if (idx >= 0) state.familyFile.babies[idx] = stamped;
    else state.familyFile.babies.push(stamped);
    state.selectedBabyId = stamped.id;
    state.familyFile.updatedAtUtcMillis = now;
    state.localDirty = true;
    KuttyDrive.saveState(state);
    render();
    triggerBackgroundSync();
  }

  async function triggerBackgroundSync(interactive = false) {
    if (!state.driveFileId || syncBusy) return;
    syncBusy = true;
    try {
      await KuttyDrive.syncNow(state, { interactive });
      render();
    } catch (err) {
      state.lastError = err.message || "Sync failed";
      KuttyDrive.saveState(state);
      if (interactive) toast(state.lastError);
      render();
    } finally {
      syncBusy = false;
    }
  }

  async function signInAndPickFile() {
    try {
      const token = await KuttyDrive.requestToken({ prompt: state.userEmail ? "" : "select_account", loginHint: state.userEmail || "" });
      const profile = await KuttyDrive.fetchUserProfile(token);
      state.userEmail = (profile.email || "").toLowerCase();
      state.userName = profile.name || profile.given_name || state.userEmail;
      if (!state.caregiverName) state.caregiverName = normalizeName(profile.given_name || profile.name || "");
      KuttyDrive.saveState(state);

      const doc = await KuttyDrive.openFamilyPicker(token);
      state.driveFileId = doc.id;
      state.lastError = null;
      KuttyDrive.saveState(state);
      toast("Connected! Syncing family log…");
      await triggerBackgroundSync(false);
    } catch (err) {
      if (err.code !== "CANCELLED") toast(err.message || "Sign-in / Picker failed.");
    }
  }

  async function signInAndCreateOwnerDrive() {
    try {
      const token = await KuttyDrive.requestToken({ prompt: "select_account" });
      const profile = await KuttyDrive.fetchUserProfile(token);
      state.userEmail = (profile.email || "").toLowerCase();
      state.userName = profile.name || profile.given_name || state.userEmail;
      if (!state.caregiverName) state.caregiverName = normalizeName(profile.given_name || profile.name || "");
      state.familyFile.ownerGoogleAccount = state.userEmail;
      const created = await KuttyDrive.createOwnerFamilyFile(state.familyFile, token);
      state.driveFolderId = created.folderId;
      state.driveFileId = created.fileId;
      state.localDirty = true;
      KuttyDrive.saveState(state);
      toast("Google Drive folder 'KuttyBaby' connected!");
      await triggerBackgroundSync(false);
    } catch (err) {
      toast(err.message || "Could not connect Google Drive.");
    }
  }

  // --- Rendering ---
  function render() {
    const baby = currentBaby();
    const g = baby && (baby.sex === "boy" || baby.sex === "girl") ? baby.sex : "";
    if (g) document.documentElement.setAttribute("data-gender", g);
    else document.documentElement.removeAttribute("data-gender");

    // 1. Waiting for Primary Parent Approval screen
    if (KuttyDrive.isPendingApproval(state)) {
      const owner = state.familyFile.ownerGoogleAccount || incomingInvite?.ownerName || "the primary parent";
      appEl.innerHTML = `
        <div class="card" style="margin-top:32px;text-align:center;">
          <div style="font-size:44px;margin-bottom:8px;">⏳</div>
          <h2 class="h2">Waiting for Approval</h2>
          <p class="sub" style="margin:10px 0 16px;">
            You're connected to the shared file! Ask <strong>${esc(owner)}</strong> to tap <strong>Approve</strong> in KuttyBaby → Manage Caregivers.
            This page checks automatically every few seconds.
          </p>
          <button class="btn" data-action="sync-now">🔄 Check Now</button>
          <button class="btn btn-outline" style="margin-top:8px;" data-action="disconnect-drive">Disconnect</button>
        </div>`;
      return;
    }

    // 2. Onboarding / Connect Family screen when no baby loaded yet
    if (!baby) {
      const greeting = incomingInvite?.inviteeName
        ? `Hi ${esc(incomingInvite.inviteeName)}!`
        : "KuttyBaby for iPhone & Web";
      const inviteSub = incomingInvite
        ? `${esc(incomingInvite.ownerName || incomingInvite.owner || "Your family")} invited you to ${esc(incomingInvite.baby || "their baby")}'s KuttyBaby family.`
        : "Syncs directly with your Android KuttyBaby app via your own Google Drive — zero developer servers, 100% free.";

      appEl.innerHTML = `
        <div class="card card-accent" style="margin-top:14px;">
          <div style="font-size:36px;margin-bottom:6px;">👶☁️</div>
          <h2 class="h2">${greeting}</h2>
          <p class="sub" style="margin:6px 0 14px;color:var(--text);">${inviteSub}</p>
          <button class="btn" data-action="connect-picker" ${apiReady ? "" : "disabled"}>
            ${apiReady ? "🔗 Sign in & Connect kuttybaby-family.json" : "Loading Google Drive…"}
          </button>
          <p class="sub" style="margin:10px 0 0;">
            Select <strong>kuttybaby-family.json</strong> once from <em>Shared with me</em> (or <em>My Drive</em>) to sync live with Android.
          </p>
        </div>

        <div class="card">
          <h3 class="h3" style="margin-bottom:8px;">Starting a new family on iPhone / Web?</h3>
          <p class="sub" style="margin:0 0 12px;">Create your baby profile locally and optionally back up to your own Google Drive.</p>
          <button class="btn btn-outline" data-action="open-add-baby">➕ Add Baby Profile</button>
        </div>
        ${iosInstallHintHtml()}`;
      return;
    }

    const events = babyEvents(baby.id);
    const now = Date.now();
    const ro = KuttyDrive.isReadOnly(state);

    let html = topBarHtml(baby, ro);
    if (activeTab === "now") html += nowTabHtml(baby, events, now, ro);
    else if (activeTab === "history") html += historyTabHtml(baby, events, now, ro);
    else if (activeTab === "journey") html += journeyTabHtml(baby, events, now);
    else if (activeTab === "profile") html += profileTabHtml(baby, events, ro);

    html += bottomNavHtml();
    appEl.innerHTML = html;

    const searchInput = document.getElementById("hist-search");
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        histSearch = searchInput.value;
        const pos = searchInput.selectionStart;
        render();
        const s2 = document.getElementById("hist-search");
        if (s2) { s2.focus(); try { s2.setSelectionRange(pos, pos); } catch {} }
      });
    }
  }

  function iosInstallHintHtml() {
    const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    const isStandalone = window.navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
    if (!isIos || isStandalone) return "";
    return `
      <div class="card" style="font-size:12px;color:var(--dim);">
        📱 <strong>Tip for iPhone:</strong> Tap Safari's <strong>Share</strong> icon → <strong>Add to Home Screen</strong> to use KuttyBaby full-screen like a native app.
      </div>`;
  }

  function topBarHtml(baby, ro) {
    const h = new Date().getHours();
    const greet = h < 5 ? "🌙 You've got this" : h < 12 ? "☀️ Good morning" : h < 17 ? "🌤️ Good afternoon" : h < 21 ? "🌆 Good evening" : "🌙 Winding down";
    const syncBadge = !state.driveFileId
      ? `<span class="pill pill-sm" data-action="go-profile">☁️ Local</span>`
      : state.lastError
        ? `<span class="pill pill-sm danger active" data-action="sync-now">⚠️ Sync</span>`
        : `<span class="pill pill-sm" data-action="sync-now">${syncBusy ? "⏳" : "✅"} Sync</span>`;

    return `
      <div class="topbar">
        <div>
          <div class="row">
            <span class="brand">KuttyBaby</span>
            ${ro ? `<span class="pill pill-sm">👁️ View-only</span>` : ""}
          </div>
          <div class="sub">${greet}, ${esc(authorDisplayName())}</div>
        </div>
        ${syncBadge}
      </div>
      <div class="card">
        <div class="row-between">
          <div>
            <div class="h2">${esc(baby.name)}</div>
            <div class="sub">${esc(ageLabel(baby))}</div>
          </div>
          ${liveBabies().length > 1 ? `<div class="wrap-chips">${liveBabies().map((b) => `<span class="pill pill-sm ${b.id === baby.id ? "active" : ""}" data-action="switch-baby" data-id="${esc(b.id)}">${esc(b.name)}</span>`).join("")}</div>` : ""}
        </div>
      </div>`;
  }

  function nowTabHtml(baby, events, now, ro) {
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const t0 = todayStart.getTime();
    const todayEv = events.filter((e) => e.startUtcMillis >= t0);
    const feeds = todayEv.filter((e) => e.type === "FEED_BREAST" || e.type === "FEED_BOTTLE" || e.type === "FEED_SOLIDS").length;
    const bottleMl = todayEv.filter((e) => e.type === "FEED_BOTTLE").reduce((s, e) => s + Number(parsePayload(e).amountMl || 0), 0);
    const napMin = todayEv.filter((e) => e.type === "SLEEP_NAP").reduce((s, e) => s + Math.max(0, (e.endUtcMillis || now) - e.startUtcMillis) / 60000, 0);
    const nightMin = todayEv.filter((e) => e.type === "SLEEP_NIGHT").reduce((s, e) => s + Math.max(0, (e.endUtcMillis || now) - e.startUtcMillis) / 60000, 0);
    const sleepMin = napMin + nightMin;
    const diapers = todayEv.filter((e) => e.type.startsWith("DIAPER_")).length;

    const lastFeed = events.find((e) => e.type === "FEED_BREAST" || e.type === "FEED_BOTTLE" || e.type === "FEED_SOLIDS");
    const lastPump = events.find((e) => e.type === "PUMPING");
    const lastDiaper = events.find((e) => e.type.startsWith("DIAPER_"));

    const activeNursing = events.find((e) => e.type === "FEED_BREAST" && e.endUtcMillis == null);
    const nursingCue = resolveLastNursingCue(events);
    const activeSleep = events.find((e) => (e.type === "SLEEP_NAP" || e.type === "SLEEP_NIGHT") && e.endUtcMillis == null);
    const lastSleep = events.find((e) => (e.type === "SLEEP_NAP" || e.type === "SLEEP_NIGHT") && e.endUtcMillis != null);

    let nursingHtml = "";
    if (activeNursing) {
      const ns = getNursingState(activeNursing);
      const t = nursingMillis(ns, now);
      const other = ns.activeSide === "left" ? "right" : "left";
      nursingHtml = `
        <div class="card card-accent col">
          <div class="row-between">
            <div class="h3" style="color:var(--accent);">${ns.isPaused ? "⏸️ Nursing paused" : "❤️ Nursing · " + ns.activeSide[0].toUpperCase() + ns.activeSide.slice(1)}${activeNursing.createdBy ? " · by " + esc(activeNursing.createdBy) : ""}</div>
            <div class="h2">${fmtClock(t.total)}</div>
          </div>
          <div class="nursing-sides">
            <div class="side-box ${ns.activeSide === "left" ? "active" : ""}" data-action="nursing-switch" data-side="left">
              <div class="sub">Left</div><strong>${fmtClock(t.left)}</strong>
            </div>
            <div class="side-box ${ns.activeSide === "right" ? "active" : ""}" data-action="nursing-switch" data-side="right">
              <div class="sub">Right</div><strong>${fmtClock(t.right)}</strong>
            </div>
          </div>
          ${ro ? "" : `
          <div class="row">
            <button class="btn btn-outline btn-sm flex1" data-action="nursing-pause">${ns.isPaused ? "▶ Resume" : "⏸ Pause"}</button>
            <button class="btn btn-outline btn-sm flex1" data-action="nursing-switch" data-side="${other}">⇄ ${other[0].toUpperCase() + other.slice(1)}</button>
            <button class="btn btn-sm flex1" data-action="nursing-finish">✓ Done</button>
          </div>`}
        </div>`;
    }

    const sleepHtml = activeSleep
      ? `<div class="card col">
           <div class="sub">${activeSleep.type === "SLEEP_NIGHT" ? "🌙 Night sleep" : "☀️ Nap"} since ${fmtTime(activeSleep.startUtcMillis)}${activeSleep.createdBy ? " · by " + esc(activeSleep.createdBy) : ""}</div>
           <div class="timer-big">${fmtClock(now - activeSleep.startUtcMillis)}</div>
           ${ro ? "" : `<button class="btn" data-action="sleep-wake" data-id="${esc(activeSleep.id)}">Wake up — end sleep</button>`}
         </div>`
      : `<div class="card col">
           <div class="sub">Sleep Status</div>
           <div class="h2">☀️ ${lastSleep ? "Awake for " + fmtDurMin((now - lastSleep.endUtcMillis) / 60000) + " (" + fmtTime(lastSleep.endUtcMillis) + ")" : "Awake"}</div>
           ${ro ? "" : `<button class="btn" data-action="open-sleep-start">Start sleep</button>`}
         </div>`;

    const breastBadge = activeNursing ? "● Live" : nursingCue ? "Last: " + nursingCue.lastSide[0].toUpperCase() : "";
    const tiles = [
      ["FEED_BREAST", "❤️", "Breast", breastBadge],
      ["FEED_BOTTLE", "🍼", "Bottle", ""],
      ["DIAPER_WET", "🧷", "Diaper", ""],
      ["PUMPING", "💧", "Pump", ""],
      ["FEED_SOLIDS", "🥣", "Solids", ""],
      ["SLEEP_NAP", "🌙", "Sleep", ""],
      ["GROWTH", "📈", "Growth", ""],
      ["TEMPERATURE", "🌡️", "Temp", ""],
      ["MEDICINE", "💊", "Medicine", ""],
      ["VACCINE", "💉", "Vaccine", ""],
      ["ACTIVITY", "⭐", "Activity", ""],
      ["MILESTONE", "🚩", "Milestone", ""]
    ];

    return `
      <div>
        <div class="section-title">Today So Far (Since Midnight)</div>
        <div class="card">
          <div class="summary-grid">
            <div><div class="summary-val">${feeds}</div><div class="summary-lbl">Feeds</div></div>
            <div><div class="summary-val">${bottleMl > 0 ? fmtVol(bottleMl) : "—"}</div><div class="summary-lbl">Bottle</div></div>
            <div><div class="summary-val">${sleepMin > 0 ? fmtDurMin(sleepMin) : "—"}</div><div class="summary-lbl">Sleep</div></div>
            <div><div class="summary-val">${diapers}</div><div class="summary-lbl">Diapers</div></div>
          </div>
          ${(napMin > 0 || nightMin > 0) ? `<div class="sub" style="text-align:center;margin-top:8px;">☀️ Naps: ${napMin > 0 ? fmtDurMin(napMin) : "0m"} · 🌙 Night: ${nightMin > 0 ? fmtDurMin(nightMin) : "0m"}</div>` : ""}
        </div>
      </div>

      <div>
        <div class="section-title">Since Last</div>
        <div class="card since-grid">
          <div class="since-col" data-action="open-log" data-type="FEED_BOTTLE">
            <div class="sub">🍼 Feed</div>
            <strong style="color:var(--accent);font-size:13px;">${lastFeed ? fmtAgo(lastFeed.startUtcMillis, now) : "—"}</strong>
            <div class="sub">${lastFeed ? fmtTime(lastFeed.startUtcMillis) : ""}</div>
            <div class="sub">${lastFeed ? esc(describeEvent(lastFeed)) : ""}</div>
          </div>
          <div class="since-col" data-action="open-log" data-type="PUMPING">
            <div class="sub">🥛 Pump</div>
            <strong style="color:var(--accent);font-size:13px;">${lastPump ? fmtAgo(lastPump.startUtcMillis, now) : "—"}</strong>
            <div class="sub">${lastPump ? fmtTime(lastPump.startUtcMillis) : ""}</div>
            <div class="sub">${lastPump ? esc(describeEvent(lastPump)) : ""}</div>
          </div>
          <div class="since-col" data-action="open-log" data-type="DIAPER_WET">
            <div class="sub">🧷 Diaper</div>
            <strong style="color:var(--accent);font-size:13px;">${lastDiaper ? fmtAgo(lastDiaper.startUtcMillis, now) : "—"}</strong>
            <div class="sub">${lastDiaper ? fmtTime(lastDiaper.startUtcMillis) : ""}</div>
            <div class="sub">${lastDiaper ? esc(describeEvent(lastDiaper)) : ""}</div>
          </div>
        </div>
      </div>

      ${nursingHtml}
      ${sleepHtml}

      ${ro ? `<div class="card sub">👁️ View-only access to ${esc(baby.name)}'s timeline.</div>` : `
      <div>
        <div class="section-title">Activities</div>
        <div class="tile-grid">
          ${tiles.map(([t, ic, lbl, badge]) => `
            <div class="tile" data-action="open-log" data-type="${t}">
              ${badge ? `<span class="tile-badge">${esc(badge)}</span>` : ""}
              <div class="tile-icon">${ic}</div>
              <div class="tile-label">${lbl}</div>
            </div>`).join("")}
        </div>
      </div>`}
      ${iosInstallHintHtml()}`;
  }

  function historyTabHtml(baby, events, now, ro) {
    const filters = [
      ["ALL", "All"], ["FEED_BREAST", "Breast"], ["FEED_BOTTLE", "Bottle"],
      ["SLEEP", "Sleep"], ["DIAPER", "Diaper"], ["PUMPING", "Pump"],
      ["GROWTH", "Growth"], ["TEMPERATURE", "Temp"], ["MEDICINE", "Medicine"], ["VACCINE", "Vaccine"]
    ];
    const filtered = events.filter((e) => {
      if (histFilter === "SLEEP") return e.type === "SLEEP_NAP" || e.type === "SLEEP_NIGHT";
      if (histFilter === "DIAPER") return e.type.startsWith("DIAPER_");
      if (histFilter !== "ALL") return e.type === histFilter;
      return true;
    }).filter((e) => {
      if (!histSearch.trim()) return true;
      const q = histSearch.toLowerCase();
      return typeTitle(e.type).toLowerCase().includes(q) ||
        describeEvent(e).toLowerCase().includes(q) ||
        (e.note || "").toLowerCase().includes(q);
    });

    const groups = new Map();
    for (const e of filtered) {
      const d = new Date(e.startUtcMillis);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(e);
    }

    let listHtml = "";
    if (filtered.length === 0) {
      listHtml = `<div class="card sub" style="text-align:center;">No entries match your filter.</div>`;
    } else {
      for (const [dayKey, list] of groups.entries()) {
        const dLabel = new Date(dayKey + "T12:00:00").toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
        const napM = list.filter((e) => e.type === "SLEEP_NAP").reduce((s, e) => s + Math.max(0, (e.endUtcMillis || now) - e.startUtcMillis) / 60000, 0);
        const nightM = list.filter((e) => e.type === "SLEEP_NIGHT").reduce((s, e) => s + Math.max(0, (e.endUtcMillis || now) - e.startUtcMillis) / 60000, 0);
        listHtml += `
          <div>
            <div class="row-between" style="margin-bottom:6px;">
              <strong style="font-size:14px;">${esc(dLabel)}</strong>
              <span class="sub">${(napM > 0 || nightM > 0) ? `☀️ ${fmtDurMin(napM)} · 🌙 ${fmtDurMin(nightM)}` : ""}</span>
            </div>
            <div class="card" style="padding:4px 14px;">
              ${list.map((e) => {
                const live = e.endUtcMillis == null && (e.type === "SLEEP_NAP" || e.type === "SLEEP_NIGHT" || e.type === "FEED_BREAST");
                return `
                  <div class="event-row" data-action="${ro ? "" : "edit-event"}" data-id="${esc(e.id)}">
                    <div>
                      <div class="row">
                        <strong style="font-size:14px;">${esc(typeTitle(e.type))}</strong>
                        ${live ? `<span class="pill pill-sm active">Live</span>` : ""}
                      </div>
                      <div class="sub">${esc(describeEvent(e))}</div>
                      ${e.note ? `<div class="sub">${esc(e.note)}</div>` : ""}
                    </div>
                    <div style="text-align:right;">
                      <div class="sub" style="color:var(--text);">${fmtTime(e.startUtcMillis)}</div>
                      ${e.createdBy ? `<div class="sub">by ${esc(e.createdBy)}</div>` : ""}
                    </div>
                  </div>`;
              }).join("")}
            </div>
          </div>`;
      }
    }

    return `
      <input id="hist-search" class="input" placeholder="Search feeds, formula, blowout, vaccine…" value="${esc(histSearch)}" />
      <div class="wrap-chips">
        ${filters.map(([k, lbl]) => `<span class="pill pill-sm ${histFilter === k ? "active" : ""}" data-action="hist-filter" data-val="${k}">${lbl}</span>`).join("")}
      </div>
      ${listHtml}`;
  }

  function journeyTabHtml(baby, events, now) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const startMs = today.getTime() - (journeyDays - 1) * 86400000;
    const rangeEv = events.filter((e) => e.startUtcMillis >= startMs);
    const spanDays = Math.max(1, journeyDays);

    const avgFeeds = (rangeEv.filter((e) => e.type === "FEED_BREAST" || e.type === "FEED_BOTTLE" || e.type === "FEED_SOLIDS").length / spanDays).toFixed(1);
    const avgDiapers = (rangeEv.filter((e) => e.type.startsWith("DIAPER_")).length / spanDays).toFixed(1);
    const napH = rangeEv.filter((e) => e.type === "SLEEP_NAP").reduce((s, e) => s + Math.max(0, (e.endUtcMillis || now) - e.startUtcMillis) / 3600000, 0) / spanDays;
    const nightH = rangeEv.filter((e) => e.type === "SLEEP_NIGHT").reduce((s, e) => s + Math.max(0, (e.endUtcMillis || now) - e.startUtcMillis) / 3600000, 0) / spanDays;

    // Stacked Sleep Bars (#5)
    const sleepBars = [];
    const barDays = Math.min(journeyDays, 7);
    for (let i = barDays - 1; i >= 0; i--) {
      const d0 = today.getTime() - i * 86400000;
      const d1 = d0 + 86400000;
      const dEv = events.filter((e) => e.startUtcMillis >= d0 && e.startUtcMillis < d1);
      const nH = dEv.filter((e) => e.type === "SLEEP_NAP").reduce((s, e) => s + Math.max(0, (e.endUtcMillis || now) - e.startUtcMillis) / 3600000, 0);
      const niH = dEv.filter((e) => e.type === "SLEEP_NIGHT").reduce((s, e) => s + Math.max(0, (e.endUtcMillis || now) - e.startUtcMillis) / 3600000, 0);
      const lbl = new Date(d0).toLocaleDateString([], { weekday: "short" }).slice(0, 2);
      sleepBars.push({ lbl, nap: nH, night: niH, total: nH + niH });
    }
    const maxSleep = Math.max(8, ...sleepBars.map((b) => b.total));

    // Daily Rhythm 24-Hour Heatmap (#6)
    const rhythmRows = [];
    for (let i = rhythmDays - 1; i >= 0; i--) {
      const d0 = today.getTime() - i * 86400000;
      const d1 = d0 + 86400000;
      const spans = [];
      const feeds = [];
      const diapers = [];
      for (const e of events) {
        if (e.type === "SLEEP_NAP" || e.type === "SLEEP_NIGHT") {
          const s = e.startUtcMillis, en = Math.max(s, e.endUtcMillis || now);
          if (en <= d0 || s >= d1) continue;
          const cs = Math.max(s, d0), ce = Math.min(en, d1);
          spans.push({
            leftPct: ((cs - d0) / 86400000) * 100,
            widthPct: Math.max(1.2, ((ce - cs) / 86400000) * 100),
            kind: e.type === "SLEEP_NIGHT" ? "night" : "nap"
          });
        } else if (e.startUtcMillis >= d0 && e.startUtcMillis < d1) {
          const pct = ((e.startUtcMillis - d0) / 86400000) * 100;
          if (e.type === "FEED_BREAST" || e.type === "FEED_BOTTLE" || e.type === "FEED_SOLIDS") feeds.push(pct);
          else if (e.type.startsWith("DIAPER_")) diapers.push(pct);
        }
      }
      rhythmRows.push({
        label: new Date(d0).toLocaleDateString([], { weekday: "short", day: "numeric" }),
        spans, feeds, diapers
      });
    }

    // WHO Growth Curve SVG (#4)
    const dobMs = baby.dateOfBirthEpochDay * 86400000;
    const growthEv = events.filter((e) => e.type === "GROWTH").slice().reverse();
    const pts = [];
    for (const e of growthEv) {
      const p = parsePayload(e);
      const ageM = Math.max(0, (e.startUtcMillis - dobMs) / (86400000 * 30.44));
      const lbl = new Date(e.startUtcMillis).toLocaleDateString([], { month: "short", day: "numeric" });
      if (growthTab === "WEIGHT") {
        const kg = p.weightKg || (p.valueCanonical > 200 ? p.valueCanonical / 1000 : p.valueCanonical);
        if (kg > 0) pts.push({ lbl, v: weightVal(kg), unit: state.units.weight.toLowerCase(), pct: whoPercentile("WEIGHT", kg * 1000, ageM, baby.sex) });
      } else if (growthTab === "LENGTH" && p.lengthCm > 0) {
        pts.push({ lbl, v: lenVal(p.lengthCm), unit: state.units.length.toLowerCase(), pct: whoPercentile("LENGTH", p.lengthCm, ageM, baby.sex) });
      } else if (growthTab === "HEAD" && p.headCm > 0) {
        pts.push({ lbl, v: lenVal(p.headCm), unit: state.units.length.toLowerCase(), pct: whoPercentile("HEAD", p.headCm, ageM, baby.sex) });
      }
    }

    let growthSvg = `<div class="sub">Log a ${growthTab.toLowerCase()} measurement to view the WHO curve.</div>`;
    if (pts.length > 0) {
      const minV = Math.min(...pts.map((p) => p.v)) * 0.92;
      const maxV = Math.max(...pts.map((p) => p.v)) * 1.08 + 0.1;
      const coords = pts.map((p, i) => {
        const x = pts.length === 1 ? 180 : 36 + (i / (pts.length - 1)) * 300;
        const y = 135 - ((p.v - minV) / (maxV - minV)) * 110;
        return { ...p, x, y };
      });
      const poly = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
      const latest = coords[coords.length - 1];
      growthSvg = `
        <div class="sub" style="margin-bottom:6px;">Latest (${esc(latest.lbl)}): <strong>${latest.v.toFixed(1)} ${latest.unit}</strong> · <strong>${latest.pct}th percentile (WHO)</strong></div>
        <svg viewBox="0 0 360 155" class="svg-chart">
          <polyline fill="none" stroke="var(--accent)" stroke-width="3" points="${poly}" />
          ${coords.map((c) => `
            <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.5" fill="var(--accent)" stroke="#fff" stroke-width="2" />
            <text x="${c.x.toFixed(1)}" y="150" text-anchor="middle" font-size="10" fill="var(--dim)">${esc(c.lbl)}</text>
          `).join("")}
        </svg>`;
    }

    const showSleep = rhythmFilter === "All" || rhythmFilter === "Sleep";
    const showFeeds = rhythmFilter === "All" || rhythmFilter === "Feeds";
    const showDiapers = rhythmFilter === "All" || rhythmFilter === "Diapers";

    return `
      <div class="wrap-chips">
        ${[7, 30, 90].map((d) => `<span class="pill pill-sm ${journeyDays === d ? "active" : ""}" data-action="journey-days" data-val="${d}">${d} days</span>`).join("")}
      </div>

      <div class="stat-2x2">
        <div class="card"><div class="sub">Feeds / day</div><div class="h2">${avgFeeds}</div></div>
        <div class="card"><div class="sub">Sleep / day</div><div class="h2">${(napH + nightH).toFixed(1)}h</div><div class="sub">☀️ ${napH.toFixed(1)}h · 🌙 ${nightH.toFixed(1)}h</div></div>
        <div class="card"><div class="sub">Diapers / day</div><div class="h2">${avgDiapers}</div></div>
        <div class="card"><div class="sub">Entries</div><div class="h2">${rangeEv.length}</div></div>
      </div>

      <div class="card">
        <div class="h3">Daily Sleep — Naps vs. Night</div>
        <div class="bar-chart">
          ${sleepBars.map((b) => `
            <div class="bar-col">
              <div class="sub" style="font-size:10px;">${b.total > 0 ? b.total.toFixed(1) + "h" : ""}</div>
              <div class="bar-stack" style="height:${Math.round((b.total / maxSleep) * 86)}px;">
                <div style="height:${b.total > 0 ? Math.round((b.night / b.total) * 100) : 0}%;background:var(--night);"></div>
                <div style="height:${b.total > 0 ? Math.round((b.nap / b.total) * 100) : 0}%;background:var(--nap);"></div>
              </div>
              <div class="sub" style="font-size:10px;">${b.lbl}</div>
            </div>`).join("")}
        </div>
        <div class="row sub" style="margin-top:8px;">
          <span><span class="dot" style="background:var(--nap);"></span> Naps</span>
          <span><span class="dot" style="background:var(--night);"></span> Night</span>
        </div>
      </div>

      <div class="card col">
        <div class="row-between">
          <div class="h3">Daily Rhythm (24-Hour)</div>
          <div class="row">
            ${[7, 14].map((d) => `<span class="pill pill-sm ${rhythmDays === d ? "active" : ""}" data-action="rhythm-days" data-val="${d}">${d}d</span>`).join("")}
          </div>
        </div>
        <div class="wrap-chips">
          ${["All", "Sleep", "Feeds", "Diapers"].map((f) => `<span class="pill pill-sm ${rhythmFilter === f ? "active" : ""}" data-action="rhythm-filter" data-val="${f}">${f}</span>`).join("")}
        </div>
        <div>
          <div class="rhythm-axis"><div></div><div class="rhythm-axis-marks"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span></div></div>
          ${rhythmRows.map((r) => `
            <div class="rhythm-row">
              <div class="sub" style="font-size:10px;">${esc(r.label)}</div>
              <div class="rhythm-track">
                ${showSleep ? r.spans.map((s) => `<div class="rhythm-span ${s.kind}" style="left:${s.leftPct}%;width:${s.widthPct}%;"></div>`).join("") : ""}
                ${showDiapers ? r.diapers.map((p) => `<div class="rhythm-diaper" style="left:${p}%;"></div>`).join("") : ""}
                ${showFeeds ? r.feeds.map((p) => `<div class="rhythm-dot" style="left:${p}%;"></div>`).join("") : ""}
              </div>
            </div>`).join("")}
        </div>
      </div>

      <div class="card col">
        <div class="row-between">
          <div class="h3">Growth Curve (WHO)</div>
          <div class="row">
            ${growthTab === "WEIGHT"
              ? ["KG", "LB"].map((u) => `<span class="pill pill-sm ${state.units.weight === u ? "active" : ""}" data-action="set-unit" data-k="weight" data-v="${u}">${u.toLowerCase()}</span>`).join("")
              : ["CM", "IN"].map((u) => `<span class="pill pill-sm ${state.units.length === u ? "active" : ""}" data-action="set-unit" data-k="length" data-v="${u}">${u.toLowerCase()}</span>`).join("")}
          </div>
        </div>
        <div class="row">
          ${["WEIGHT", "LENGTH", "HEAD"].map((t) => `<span class="pill pill-sm flex1 ${growthTab === t ? "active" : ""}" style="justify-content:center;" data-action="growth-tab" data-val="${t}">${t[0] + t.slice(1).toLowerCase()}</span>`).join("")}
        </div>
        ${growthSvg}
      </div>`;
  }

  function profileTabHtml(baby, events, ro) {
    const isMetric = state.units.volume === "ML" && state.units.weight === "KG" && state.units.length === "CM" && state.units.temp === "C";
    const isImp = state.units.volume === "OZ" && state.units.weight === "LB" && state.units.length === "IN" && state.units.temp === "F";
    const syncedStr = state.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Not synced yet";

    return `
      <div class="card col">
        <div class="row-between">
          <div>
            <div class="h2">${esc(baby.name)}</div>
            <div class="sub">Caregiver: ${esc(authorDisplayName())} · ${events.length} entries</div>
          </div>
          ${ro ? "" : `<button class="btn btn-outline btn-sm" style="width:auto;" data-action="open-edit-baby">Edit</button>`}
        </div>
        <div class="sub">Birth weight: <strong>${baby.birthWeightGrams ? fmtWeight(baby.birthWeightGrams / 1000) : "—"}</strong> · Length: <strong>${baby.birthLengthCm ? fmtLen(baby.birthLengthCm) : "—"}</strong> · Head: <strong>${baby.birthHeadCm ? fmtLen(baby.birthHeadCm) : "—"}</strong></div>
      </div>

      <div class="card col">
        <div class="row-between">
          <div>
            <div class="h3">⚙️ Default Units & Sleep Schedule</div>
            <div class="sub">${state.units.volume.toLowerCase()} · ${state.units.weight.toLowerCase()} · ${state.units.length.toLowerCase()} · °${state.units.temp} · Nap ${fmtHour(state.sleepSchedule.dayStartHour)}–${fmtHour(state.sleepSchedule.nightStartHour)}</div>
          </div>
          <button class="btn btn-outline btn-sm" style="width:auto;" data-action="open-prefs">Customize</button>
        </div>
        <div class="row">
          <button class="btn btn-sm ${isMetric ? "" : "btn-outline"} flex1" data-action="preset-units" data-v="metric">Metric</button>
          <button class="btn btn-sm ${isImp ? "" : "btn-outline"} flex1" data-action="preset-units" data-v="imperial">Imperial</button>
        </div>
      </div>

      <div class="card col ${state.lastError ? "card-warn" : ""}">
        <div class="h3">☁️ Google Drive Sync</div>
        <div class="sub">Account: <strong>${esc(state.userEmail || "Not signed in")}</strong></div>
        <div class="sub">Status: <strong>${esc(state.lastError || (state.driveFileId ? "Synced · " + syncedStr : "Local only"))}</strong></div>
        <div class="row">
          ${state.driveFileId
            ? `<button class="btn btn-sm flex1" data-action="sync-now">🔄 Sync Now</button>
               <button class="btn btn-outline btn-sm flex1" data-action="connect-picker">Switch File</button>`
            : `<button class="btn btn-sm flex1" data-action="connect-picker">Connect Shared File</button>
               <button class="btn btn-outline btn-sm flex1" data-action="create-owner-drive">Create New on Drive</button>`}
        </div>
        ${state.driveFileId ? `<button class="btn btn-danger btn-sm" data-action="disconnect-drive">Sign Out / Disconnect</button>` : ""}
      </div>

      <div class="card col">
        <div class="h3">Backup & Caregiver</div>
        <div class="row">
          <button class="btn btn-outline btn-sm flex1" data-action="export-json">📤 Export JSON</button>
          ${ro ? "" : `<button class="btn btn-outline btn-sm flex1" data-action="open-add-baby">➕ Add Baby</button>`}
        </div>
      </div>
      ${iosInstallHintHtml()}`;
  }

  function bottomNavHtml() {
    const items = [
      ["now", "🏠", "Now"],
      ["history", "📋", "History"],
      ["journey", "📈", "Journey"],
      ["profile", "⚙️", "Profile"]
    ];
    return `
      <nav class="bottom-nav">
        ${items.map(([id, ic, lbl]) => `
          <button class="nav-btn ${activeTab === id ? "active" : ""}" data-action="tab" data-tab="${id}">
            <span class="ic">${ic}</span><span>${lbl}</span>
          </button>`).join("")}
      </nav>`;
  }

  // --- Modals ---
  function renderModal() {
    if (!activeModal) { modalRoot.innerHTML = ""; return; }
    const baby = currentBaby();
    const events = baby ? babyEvents(baby.id) : [];

    if (activeModal.kind === "sleep-start") {
      const defType = activeModal.sleepType || defaultSleepTypeForHour(new Date().getHours());
      modalRoot.innerHTML = `
        <div class="modal-backdrop" data-action="close-modal">
          <div class="sheet" onclick="event.stopPropagation()">
            <div class="row-between"><div class="h2">Start Sleep Tracking</div><button class="pill pill-sm" data-action="close-modal">✕</button></div>
            <div class="row">
              <button class="btn btn-sm ${defType === "SLEEP_NAP" ? "" : "btn-outline"} flex1" data-action="modal-sleep-type" data-val="SLEEP_NAP">☀️ Nap</button>
              <button class="btn btn-sm ${defType === "SLEEP_NIGHT" ? "" : "btn-outline"} flex1" data-action="modal-sleep-type" data-val="SLEEP_NIGHT">🌙 Night sleep</button>
            </div>
            <div class="sub">Auto-selected from schedule (Nap ${fmtHour(state.sleepSchedule.dayStartHour)}–${fmtHour(state.sleepSchedule.nightStartHour)})</div>
            <button class="btn" data-action="confirm-sleep-start" data-val="${defType}">Start ${defType === "SLEEP_NIGHT" ? "night sleep" : "nap"} NOW</button>
          </div>
        </div>`;
      return;
    }

    if (activeModal.kind === "prefs") {
      const u = state.units;
      const s = state.sleepSchedule;
      modalRoot.innerHTML = `
        <div class="modal-backdrop" data-action="close-modal">
          <div class="sheet" onclick="event.stopPropagation()">
            <div class="row-between"><div class="h2">Units & Sleep Schedule</div><button class="pill pill-sm" data-action="close-modal">✕</button></div>
            <div class="row-between"><span>Bottle & Pump</span><div class="row">${["ML","OZ"].map((x)=>`<span class="pill pill-sm ${u.volume===x?"active":""}" data-action="set-unit" data-k="volume" data-v="${x}">${x.toLowerCase()}</span>`).join("")}</div></div>
            <div class="row-between"><span>Weight</span><div class="row">${["KG","LB"].map((x)=>`<span class="pill pill-sm ${u.weight===x?"active":""}" data-action="set-unit" data-k="weight" data-v="${x}">${x.toLowerCase()}</span>`).join("")}</div></div>
            <div class="row-between"><span>Length & Head</span><div class="row">${["CM","IN"].map((x)=>`<span class="pill pill-sm ${u.length===x?"active":""}" data-action="set-unit" data-k="length" data-v="${x}">${x.toLowerCase()}</span>`).join("")}</div></div>
            <div class="row-between"><span>Temperature</span><div class="row">${["C","F"].map((x)=>`<span class="pill pill-sm ${u.temp===x?"active":""}" data-action="set-unit" data-k="temp" data-v="${x}">°${x}</span>`).join("")}</div></div>
            <hr style="border:none;border-top:1px solid var(--border);width:100%;" />
            <div class="h3">Daytime (Nap) vs. Nighttime Window</div>
            <div class="row">
              ${[[6,18,"6 AM–6 PM"],[7,19,"7 AM–7 PM"],[8,20,"8 AM–8 PM"]].map(([a,b,lbl]) =>
                `<span class="pill pill-sm flex1 ${s.dayStartHour===a&&s.nightStartHour===b?"active":""}" style="justify-content:center;" data-action="set-schedule" data-d="${a}" data-n="${b}">${lbl}</span>`
              ).join("")}
            </div>
            <div class="row-between">
              <span class="sub">☀️ Day starts</span>
              <div class="row">
                <button class="pill pill-sm" data-action="step-hour" data-k="dayStartHour" data-delta="-1">−</button>
                <strong>${fmtHour(s.dayStartHour)}</strong>
                <button class="pill pill-sm" data-action="step-hour" data-k="dayStartHour" data-delta="1">+</button>
              </div>
            </div>
            <div class="row-between">
              <span class="sub">🌙 Night starts</span>
              <div class="row">
                <button class="pill pill-sm" data-action="step-hour" data-k="nightStartHour" data-delta="-1">−</button>
                <strong>${fmtHour(s.nightStartHour)}</strong>
                <button class="pill pill-sm" data-action="step-hour" data-k="nightStartHour" data-delta="1">+</button>
              </div>
            </div>
            <button class="btn" data-action="close-modal">Done</button>
          </div>
        </div>`;
      return;
    }

    if (activeModal.kind === "baby") {
      const existing = activeModal.babyId ? liveBabies().find((b) => b.id === activeModal.babyId) : null;
      const dobVal = existing ? new Date(existing.dateOfBirthEpochDay * 86400000).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
      modalRoot.innerHTML = `
        <div class="modal-backdrop" data-action="close-modal">
          <div class="sheet" onclick="event.stopPropagation()">
            <div class="row-between"><div class="h2">${existing ? "Edit Baby" : "Add Baby"}</div><button class="pill pill-sm" data-action="close-modal">✕</button></div>
            <div><label class="field-lbl">Baby's name *</label><input id="b-name" class="input" value="${esc(existing?.name || "")}" placeholder="e.g. Viyan or Rachel" /></div>
            <div><label class="field-lbl">Date of birth *</label><input id="b-dob" type="date" class="input" value="${dobVal}" /></div>
            <div><label class="field-lbl">Gender *</label>
              <select id="b-sex" class="input">
                <option value="girl" ${existing?.sex === "girl" ? "selected" : ""}>Girl</option>
                <option value="boy" ${existing?.sex === "boy" ? "selected" : ""}>Boy</option>
              </select>
            </div>
            <div><label class="field-lbl">Your name (Caregiver) *</label><input id="b-cg" class="input" value="${esc(state.caregiverName || existing?.caregiverName || "")}" placeholder="e.g. Srija or Kumar" /></div>
            <div class="row">
              <div class="flex1"><label class="field-lbl">Weight (${state.units.weight.toLowerCase()})</label><input id="b-w" type="number" step="0.01" class="input" value="${existing?.birthWeightGrams ? weightVal(existing.birthWeightGrams / 1000).toFixed(2) : ""}" /></div>
              <div class="flex1"><label class="field-lbl">Length (${state.units.length.toLowerCase()})</label><input id="b-l" type="number" step="0.1" class="input" value="${existing?.birthLengthCm ? lenVal(existing.birthLengthCm).toFixed(1) : ""}" /></div>
            </div>
            <button class="btn" data-action="save-baby-form">Save Profile</button>
          </div>
        </div>`;
      return;
    }

    if (activeModal.kind === "log") {
      const existing = activeModal.eventId ? events.find((x) => x.id === activeModal.eventId) : null;
      const p = existing ? parsePayload(existing) : {};
      const type = activeModal.type;
      const f = activeModal.form;
      const nursingCue = resolveLastNursingCue(events);

      let bodyHtml = "";
      if (type === "FEED_BREAST") {
        bodyHtml = `
          ${!existing ? `
            ${nursingCue ? `<div class="card card-accent sub" style="color:var(--accent);">💡 Last nursing side: <strong>${nursingCue.lastSide}</strong> · Try <strong>${nursingCue.nextSide}</strong> next</div>` : ""}
            <div class="row">
              <button class="btn btn-sm flex1" data-action="nursing-start" data-side="left">▶ Start Left Timer</button>
              <button class="btn btn-sm btn-outline flex1" data-action="nursing-start" data-side="right">▶ Start Right Timer</button>
            </div>
            <div class="sub">Or log manually:</div>` : ""}
          <div class="wrap-chips">
            ${["left","right","both"].map((s) => `<span class="pill ${f.side === s ? "active" : ""}" data-action="f-set" data-k="side" data-v="${s}">${s[0].toUpperCase() + s.slice(1)}</span>`).join("")}
          </div>
          <div><label class="field-lbl">Duration (minutes, optional)</label><input id="f-dur" type="number" class="input" value="${esc(f.dur || "")}" placeholder="e.g. 12" /></div>`;
      } else if (type === "FEED_BOTTLE" || type === "PUMPING") {
        const quickVals = state.units.volume === "OZ" ? [1,2,3,4,5,6,7,8] : [30,60,90,120,150,180,210];
        bodyHtml = `
          ${type === "FEED_BOTTLE" ? `<div class="wrap-chips">${[["breast_milk","Breast milk"],["formula","Formula"],["fortified","Fortified"]].map(([k,l])=>`<span class="pill ${f.milkType===k?"active":""}" data-action="f-set" data-k="milkType" data-v="${k}">${l}</span>`).join("")}</div>` : `<div class="wrap-chips">${["left","right","both"].map((s)=>`<span class="pill ${f.side===s?"active":""}" data-action="f-set" data-k="side" data-v="${s}">${s[0].toUpperCase()+s.slice(1)}</span>`).join("")}</div>`}
          <div class="row-between">
            <label class="field-lbl" style="margin:0;">Amount (${state.units.volume.toLowerCase()})</label>
            <div class="row">${["ML","OZ"].map((u)=>`<span class="pill pill-sm ${state.units.volume===u?"active":""}" data-action="modal-unit-vol" data-v="${u}">${u.toLowerCase()}</span>`).join("")}</div>
          </div>
          <input id="f-amount" type="number" step="0.1" class="input" value="${esc(f.amount || "")}" />
          <div class="wrap-chips">${quickVals.map((q)=>`<span class="pill pill-sm" data-action="f-amount" data-v="${q}">${q} ${state.units.volume.toLowerCase()}</span>`).join("")}</div>`;
      } else if (type.startsWith("DIAPER_")) {
        const colors = [["Yellow","#facc15"],["Mustard","#ca8a04"],["Brown","#78350f"],["Green","#15803d"],["Dark","#1f2937"],["Red / Pale","#dc2626"]];
        bodyHtml = `
          <div class="wrap-chips">
            ${[["wet","💧 Wet"],["dirty","💩 Dirty"],["both","💧💩 Both"],["dry","✨ Dry"]].map(([k,l])=>`<span class="pill ${f.diaperKind===k?"active":""}" data-action="f-set" data-k="diaperKind" data-v="${k}">${l}</span>`).join("")}
          </div>
          ${(f.diaperKind === "dirty" || f.diaperKind === "both") ? `
            <div><label class="field-lbl">Stool color (optional)</label><div class="wrap-chips">${colors.map(([n,c])=>`<span class="pill pill-sm ${f.stoolColour===n?"active":""}" data-action="f-toggle" data-k="stoolColour" data-v="${n}"><span class="dot" style="background:${c};"></span>${n}</span>`).join("")}</div></div>
            <div><label class="field-lbl">Consistency (optional)</label><div class="wrap-chips">${["Seedy","Soft","Pasty","Runny","Firm"].map((c)=>`<span class="pill pill-sm ${f.stoolConsistency===c?"active":""}" data-action="f-toggle" data-k="stoolConsistency" data-v="${c}">${c}</span>`).join("")}</div></div>` : ""}
          <div><label class="field-lbl">Flags (optional)</label><div class="wrap-chips">
            <span class="pill pill-sm danger ${f.blowout ? "active" : ""}" data-action="f-bool" data-k="blowout">💥 Blowout</span>
            <span class="pill pill-sm danger ${f.rash ? "active" : ""}" data-action="f-bool" data-k="rash">🔴 Diaper rash</span>
          </div></div>`;
      } else if (type === "SLEEP_NAP" || type === "SLEEP_NIGHT") {
        bodyHtml = `
          <div class="row">
            <span class="pill flex1 ${f.sleepType==="SLEEP_NAP"?"active":""}" style="justify-content:center;" data-action="f-set" data-k="sleepType" data-v="SLEEP_NAP">☀️ Nap</span>
            <span class="pill flex1 ${f.sleepType==="SLEEP_NIGHT"?"active":""}" style="justify-content:center;" data-action="f-set" data-k="sleepType" data-v="SLEEP_NIGHT">🌙 Night sleep</span>
          </div>
          <div><label class="field-lbl">Wake up time (optional)</label><input id="f-end" type="time" class="input" value="${esc(f.endTime || "")}" /></div>`;
      } else if (type === "GROWTH") {
        bodyHtml = `
          <div class="row-between">
            <label class="field-lbl" style="margin:0;">Weight (${state.units.weight.toLowerCase()})</label>
            <div class="row">${["KG","LB"].map((u)=>`<span class="pill pill-sm ${state.units.weight===u?"active":""}" data-action="set-unit" data-k="weight" data-v="${u}">${u.toLowerCase()}</span>`).join("")}</div>
          </div>
          <input id="f-w" type="number" step="0.01" class="input" value="${esc(f.w || "")}" />
          <div class="row-between">
            <label class="field-lbl" style="margin:0;">Length & Head (${state.units.length.toLowerCase()})</label>
            <div class="row">${["CM","IN"].map((u)=>`<span class="pill pill-sm ${state.units.length===u?"active":""}" data-action="set-unit" data-k="length" data-v="${u}">${u.toLowerCase()}</span>`).join("")}</div>
          </div>
          <div class="row">
            <input id="f-l" type="number" step="0.1" class="input" placeholder="Length" value="${esc(f.l || "")}" />
            <input id="f-h" type="number" step="0.1" class="input" placeholder="Head" value="${esc(f.h || "")}" />
          </div>`;
      } else if (type === "TEMPERATURE") {
        bodyHtml = `
          <div class="row-between">
            <label class="field-lbl" style="margin:0;">Temperature (°${state.units.temp})</label>
            <div class="row">${["C","F"].map((u)=>`<span class="pill pill-sm ${state.units.temp===u?"active":""}" data-action="set-unit" data-k="temp" data-v="${u}">°${u}</span>`).join("")}</div>
          </div>
          <input id="f-temp" type="number" step="0.1" class="input" value="${esc(f.temp || "")}" placeholder="${state.units.temp === "F" ? "98.6" : "37.2"}" />`;
      } else if (type === "FEED_SOLIDS") {
        bodyHtml = `<div><label class="field-lbl">Food</label><input id="f-text" class="input" value="${esc(f.text || "")}" placeholder="e.g. Banana purée" /></div>`;
      } else if (type === "MEDICINE") {
        bodyHtml = `
          <div><label class="field-lbl">Medicine</label><input id="f-text" class="input" value="${esc(f.text || "")}" placeholder="e.g. Vitamin D drops" /></div>
          <div><label class="field-lbl">Dose</label><input id="f-dose" class="input" value="${esc(f.dose || "")}" placeholder="e.g. 1 drop" /></div>`;
      } else if (type === "VACCINE" || type === "MILESTONE") {
        bodyHtml = `<div><label class="field-lbl">${type === "VACCINE" ? "Vaccine" : "Milestone"}</label><input id="f-text" class="input" value="${esc(f.text || "")}" /></div>`;
      } else if (type === "ACTIVITY") {
        bodyHtml = `<div class="wrap-chips">${["Tummy time","Bath","Walk","Play","Reading","Massage"].map((a)=>`<span class="pill ${f.activityKind===a?"active":""}" data-action="f-set" data-k="activityKind" data-v="${a}">${a}</span>`).join("")}</div>`;
      }

      modalRoot.innerHTML = `
        <div class="modal-backdrop" data-action="close-modal">
          <div class="sheet" onclick="event.stopPropagation()">
            <div class="row-between"><div class="h2">${existing ? "Edit" : "Log"} ${esc(typeTitle(type))}</div><button class="pill pill-sm" data-action="close-modal">✕</button></div>
            <div class="row">
              <div class="flex1"><label class="field-lbl">Date</label><input id="f-date" type="date" class="input" value="${esc(f.date)}" /></div>
              <div class="flex1"><label class="field-lbl">Time</label><input id="f-time" type="time" class="input" value="${esc(f.time)}" /></div>
            </div>
            ${bodyHtml}
            <div><label class="field-lbl">Notes (optional)</label><textarea id="f-note" rows="2" class="input">${esc(f.note || "")}</textarea></div>
            <button class="btn" data-action="save-log-form">${existing ? "Save Changes" : "Save Entry"}</button>
            ${existing ? `<button class="btn btn-danger" data-action="delete-log-entry">Delete Entry</button>` : ""}
          </div>
        </div>`;
    }
  }

  function syncLogModalInputs() {
    if (!activeModal || activeModal.kind !== "log") return;
    const f = activeModal.form;
    const get = (id) => document.getElementById(id)?.value;
    if (get("f-date") != null) f.date = get("f-date");
    if (get("f-time") != null) f.time = get("f-time");
    if (get("f-end") != null) f.endTime = get("f-end");
    if (get("f-amount") != null) f.amount = get("f-amount");
    if (get("f-dur") != null) f.dur = get("f-dur");
    if (get("f-w") != null) f.w = get("f-w");
    if (get("f-l") != null) f.l = get("f-l");
    if (get("f-h") != null) f.h = get("f-h");
    if (get("f-temp") != null) f.temp = get("f-temp");
    if (get("f-text") != null) f.text = get("f-text");
    if (get("f-dose") != null) f.dose = get("f-dose");
    if (get("f-note") != null) f.note = get("f-note");
  }

  function openLogModal(type, existing = null) {
    const d = new Date(existing ? existing.startUtcMillis : Date.now());
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const timeStr = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const p = existing ? parsePayload(existing) : {};
    const endStr = existing?.endUtcMillis ? (() => { const ed = new Date(existing.endUtcMillis); return `${String(ed.getHours()).padStart(2, "0")}:${String(ed.getMinutes()).padStart(2, "0")}`; })() : "";
    const baby = currentBaby();
    const cue = baby ? resolveLastNursingCue(babyEvents(baby.id)) : null;

    activeModal = {
      kind: "log",
      type: existing ? existing.type : type,
      eventId: existing ? existing.id : null,
      form: {
        date: dateStr,
        time: timeStr,
        endTime: endStr,
        side: p.side || (type === "FEED_BREAST" ? (cue?.nextSide || "left") : "left"),
        dur: p.activeMillis ? String(Math.max(1, Math.round(p.activeMillis / 60000))) : "",
        milkType: p.milkType || "breast_milk",
        amount: fmtVolInput(p.amountMl),
        diaperKind: p.diaperKind || (existing?.type === "DIAPER_DIRTY" ? "dirty" : existing?.type === "DIAPER_BOTH" ? "both" : "wet"),
        stoolColour: p.stoolColour || null,
        stoolConsistency: p.stoolConsistency || null,
        blowout: Boolean(p.blowout),
        rash: Boolean(p.rash),
        sleepType: existing && (existing.type === "SLEEP_NAP" || existing.type === "SLEEP_NIGHT") ? existing.type : defaultSleepTypeForHour(d.getHours()),
        w: p.weightKg ? weightVal(p.weightKg).toFixed(2) : "",
        l: p.lengthCm ? lenVal(p.lengthCm).toFixed(1) : "",
        h: p.headCm ? lenVal(p.headCm).toFixed(1) : "",
        temp: p.tempC != null ? (state.units.temp === "F" ? (p.tempC * 9 / 5 + 32).toFixed(1) : String(p.tempC)) : "",
        text: p.food || p.medicineName || p.vaccineName || p.title || "",
        dose: p.dose || "",
        activityKind: p.activityKind || "Tummy time",
        note: existing?.note || ""
      }
    };
    renderModal();
  }

  // --- Event Delegation ---
  document.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-action]");
    if (!el) return;
    const action = el.getAttribute("data-action");
    if (!action) return;
    const baby = currentBaby();

    if (action === "tab") { activeTab = el.getAttribute("data-tab"); render(); window.scrollTo(0, 0); }
    else if (action === "go-profile") { activeTab = "profile"; render(); }
    else if (action === "switch-baby") { state.selectedBabyId = el.getAttribute("data-id"); KuttyDrive.saveState(state); render(); }
    else if (action === "connect-picker") { signInAndPickFile(); }
    else if (action === "create-owner-drive") { signInAndCreateOwnerDrive(); }
    else if (action === "sync-now") { triggerBackgroundSync(true); }
    else if (action === "disconnect-drive") {
      KuttyDrive.signOut();
      state.driveFileId = null; state.lastVersion = null; state.lastError = null;
      KuttyDrive.saveState(state); render(); toast("Disconnected Google Drive.");
    }
    else if (action === "close-modal") { activeModal = null; renderModal(); }
    else if (action === "open-prefs") { activeModal = { kind: "prefs" }; renderModal(); }
    else if (action === "open-add-baby") { activeModal = { kind: "baby" }; renderModal(); }
    else if (action === "open-edit-baby" && baby) { activeModal = { kind: "baby", babyId: baby.id }; renderModal(); }
    else if (action === "open-sleep-start") { activeModal = { kind: "sleep-start" }; renderModal(); }
    else if (action === "modal-sleep-type") { activeModal.sleepType = el.getAttribute("data-val"); renderModal(); }
    else if (action === "confirm-sleep-start" && baby) {
      const sType = el.getAttribute("data-val") || "SLEEP_NAP";
      mutateEvent({ babyId: baby.id, type: sType, startUtcMillis: Date.now(), endUtcMillis: null, payloadJson: "{}" });
      activeModal = null; renderModal();
    }
    else if (action === "sleep-wake" && baby) {
      const id = el.getAttribute("data-id");
      const found = babyEvents(baby.id).find((e) => e.id === id);
      if (found) { mutateEvent({ ...found, endUtcMillis: Date.now() }); toast("Wake up recorded"); }
    }
    else if (action === "nursing-start" && baby) {
      const side = el.getAttribute("data-side") || "left";
      const now = Date.now();
      mutateEvent({
        babyId: baby.id, type: "FEED_BREAST", startUtcMillis: now, endUtcMillis: null,
        payloadJson: JSON.stringify({ side, activeSide: side, lastSide: side, isPaused: false, leftActiveMillis: 0, rightActiveMillis: 0, segmentStartUtcMillis: now })
      });
      activeModal = null; renderModal(); toast("Nursing timer started (" + side + ")");
    }
    else if (action === "nursing-pause" && baby) {
      const active = babyEvents(baby.id).find((e) => e.type === "FEED_BREAST" && e.endUtcMillis == null);
      if (!active) return;
      const now = Date.now(), ns = getNursingState(active), m = nursingMillis(ns, now);
      const next = ns.isPaused
        ? { side: ns.activeSide, activeSide: ns.activeSide, lastSide: ns.activeSide, isPaused: false, leftActiveMillis: ns.leftAcc, rightActiveMillis: ns.rightAcc, segmentStartUtcMillis: now }
        : { side: ns.activeSide, activeSide: ns.activeSide, lastSide: ns.activeSide, isPaused: true, leftActiveMillis: m.left, rightActiveMillis: m.right, segmentStartUtcMillis: null };
      mutateEvent({ ...active, payloadJson: JSON.stringify(next) });
    }
    else if (action === "nursing-switch" && baby) {
      const active = babyEvents(baby.id).find((e) => e.type === "FEED_BREAST" && e.endUtcMillis == null);
      if (!active) return;
      const target = el.getAttribute("data-side") || "left";
      const now = Date.now(), ns = getNursingState(active), m = nursingMillis(ns, now);
      mutateEvent({
        ...active,
        payloadJson: JSON.stringify({ side: target, activeSide: target, lastSide: target, isPaused: false, leftActiveMillis: m.left, rightActiveMillis: m.right, segmentStartUtcMillis: now })
      });
    }
    else if (action === "nursing-finish" && baby) {
      const active = babyEvents(baby.id).find((e) => e.type === "FEED_BREAST" && e.endUtcMillis == null);
      if (!active) return;
      const now = Date.now(), ns = getNursingState(active), m = nursingMillis(ns, now);
      const summarySide = (m.left > 0 && m.right > 0) ? "both" : m.right > 0 ? "right" : m.left > 0 ? "left" : ns.activeSide;
      mutateEvent({
        ...active, endUtcMillis: now,
        payloadJson: JSON.stringify({ side: summarySide, lastSide: ns.activeSide, leftActiveMillis: m.left, rightActiveMillis: m.right, activeMillis: m.total })
      });
      toast("Nursing session saved");
    }
    else if (action === "open-log" && baby) {
      if (KuttyDrive.isReadOnly(state)) return;
      openLogModal(el.getAttribute("data-type"), null);
    }
    else if (action === "edit-event" && baby) {
      const found = babyEvents(baby.id).find((e) => e.id === el.getAttribute("data-id"));
      if (found) openLogModal(found.type, found);
    }
    else if (action === "hist-filter") { histFilter = el.getAttribute("data-val"); render(); }
    else if (action === "journey-days") { journeyDays = Number(el.getAttribute("data-val")); render(); }
    else if (action === "rhythm-days") { rhythmDays = Number(el.getAttribute("data-val")); render(); }
    else if (action === "rhythm-filter") { rhythmFilter = el.getAttribute("data-val"); render(); }
    else if (action === "growth-tab") { growthTab = el.getAttribute("data-val"); render(); }
    else if (action === "preset-units") {
      state.units = el.getAttribute("data-v") === "imperial"
        ? { volume: "OZ", weight: "LB", length: "IN", temp: "F" }
        : { volume: "ML", weight: "KG", length: "CM", temp: "C" };
      KuttyDrive.saveState(state); render(); renderModal();
    }
    else if (action === "set-unit") {
      syncLogModalInputs();
      state.units[el.getAttribute("data-k")] = el.getAttribute("data-v");
      KuttyDrive.saveState(state); render(); renderModal();
    }
    else if (action === "modal-unit-vol") {
      syncLogModalInputs();
      const ml = parseVolToMl(activeModal.form.amount);
      state.units.volume = el.getAttribute("data-v");
      if (ml != null) activeModal.form.amount = fmtVolInput(ml);
      KuttyDrive.saveState(state); render(); renderModal();
    }
    else if (action === "set-schedule") {
      state.sleepSchedule = { dayStartHour: Number(el.getAttribute("data-d")), nightStartHour: Number(el.getAttribute("data-n")) };
      KuttyDrive.saveState(state); render(); renderModal();
    }
    else if (action === "step-hour") {
      const k = el.getAttribute("data-k"), d = Number(el.getAttribute("data-delta"));
      state.sleepSchedule[k] = (state.sleepSchedule[k] + d + 24) % 24;
      KuttyDrive.saveState(state); render(); renderModal();
    }
    else if (action === "f-set") { syncLogModalInputs(); activeModal.form[el.getAttribute("data-k")] = el.getAttribute("data-v"); renderModal(); }
    else if (action === "f-toggle") {
      syncLogModalInputs();
      const k = el.getAttribute("data-k"), v = el.getAttribute("data-v");
      activeModal.form[k] = activeModal.form[k] === v ? null : v;
      renderModal();
    }
    else if (action === "f-bool") {
      syncLogModalInputs();
      const k = el.getAttribute("data-k");
      activeModal.form[k] = !activeModal.form[k];
      renderModal();
    }
    else if (action === "f-amount") { syncLogModalInputs(); activeModal.form.amount = el.getAttribute("data-v"); renderModal(); }
    else if (action === "save-baby-form") {
      const name = document.getElementById("b-name").value.trim();
      const dob = document.getElementById("b-dob").value;
      const sex = document.getElementById("b-sex").value;
      const cg = document.getElementById("b-cg").value.trim();
      if (!name || !dob || !cg) { toast("Please enter baby name, DOB, and caregiver name."); return; }
      state.caregiverName = normalizeName(cg);
      const existing = activeModal.babyId ? liveBabies().find((b) => b.id === activeModal.babyId) : null;
      const epochDay = Math.floor(new Date(dob + "T00:00:00Z").getTime() / 86400000);
      const wKg = parseWeightToKg(document.getElementById("b-w").value);
      const lCm = parseLenToCm(document.getElementById("b-l").value);
      mutateBaby({
        ...(existing || {}),
        name, dateOfBirthEpochDay: epochDay, sex,
        caregiverName: cg,
        birthWeightGrams: wKg ? Math.round(wKg * 1000) : existing?.birthWeightGrams || null,
        birthLengthCm: lCm || existing?.birthLengthCm || null
      });
      activeModal = null; renderModal(); toast("Baby profile saved!");
    }
    else if (action === "save-log-form" && baby) {
      syncLogModalInputs();
      const f = activeModal.form;
      const existing = activeModal.eventId ? babyEvents(baby.id).find((e) => e.id === activeModal.eventId) : null;
      const startMs = new Date(`${f.date}T${f.time || "12:00"}`).getTime();
      let endMs = existing?.endUtcMillis ?? null;
      let resolvedType = activeModal.type;
      const payload = {};

      if (resolvedType === "FEED_BREAST") {
        payload.side = f.side;
        if (f.side === "left" || f.side === "right") payload.lastSide = f.side;
        const durMin = parseInt(f.dur, 10);
        if (!isNaN(durMin) && durMin > 0) { payload.activeMillis = durMin * 60000; endMs = startMs + durMin * 60000; }
        else if (!existing) endMs = startMs;
      } else if (resolvedType === "FEED_BOTTLE") {
        const ml = parseVolToMl(f.amount);
        if (ml != null) payload.amountMl = ml;
        payload.milkType = f.milkType;
      } else if (resolvedType === "PUMPING") {
        payload.side = f.side;
        const ml = parseVolToMl(f.amount);
        if (ml != null) payload.amountMl = ml;
      } else if (resolvedType.startsWith("DIAPER_")) {
        resolvedType = f.diaperKind === "dirty" ? "DIAPER_DIRTY" : f.diaperKind === "both" ? "DIAPER_BOTH" : "DIAPER_WET";
        payload.diaperKind = f.diaperKind;
        if (f.stoolColour) payload.stoolColour = f.stoolColour;
        if (f.stoolConsistency) payload.stoolConsistency = f.stoolConsistency;
        if (f.blowout) payload.blowout = true;
        if (f.rash) payload.rash = true;
      } else if (resolvedType === "SLEEP_NAP" || resolvedType === "SLEEP_NIGHT") {
        resolvedType = f.sleepType || "SLEEP_NAP";
        if (f.endTime) {
          let eMs = new Date(`${f.date}T${f.endTime}`).getTime();
          if (eMs < startMs) eMs += 86400000;
          endMs = eMs;
        }
      } else if (resolvedType === "GROWTH") {
        const wKg = parseWeightToKg(f.w), lCm = parseLenToCm(f.l), hCm = parseLenToCm(f.h);
        payload.measureType = "WEIGHT";
        if (wKg != null) { payload.weightKg = wKg; payload.valueCanonical = wKg * 1000; }
        if (lCm != null) payload.lengthCm = lCm;
        if (hCm != null) payload.headCm = hCm;
      } else if (resolvedType === "TEMPERATURE") {
        const c = parseTempToC(f.temp);
        if (c != null) payload.tempC = Number(c.toFixed(2));
      } else if (resolvedType === "FEED_SOLIDS") { payload.food = f.text; }
      else if (resolvedType === "MEDICINE") { payload.medicineName = f.text; if (f.dose) payload.dose = f.dose; }
      else if (resolvedType === "VACCINE") { payload.vaccineName = f.text; }
      else if (resolvedType === "MILESTONE") { payload.title = f.text; }
      else if (resolvedType === "ACTIVITY") { payload.activityKind = f.activityKind; }

      mutateEvent({
        ...(existing || {}),
        babyId: baby.id,
        type: resolvedType,
        startUtcMillis: startMs,
        endUtcMillis: endMs,
        payloadJson: JSON.stringify(payload),
        note: f.note?.trim() || null
      });
      activeModal = null; renderModal(); toast(existing ? "Entry updated" : "Entry logged");
    }
    else if (action === "delete-log-entry" && baby) {
      const existing = babyEvents(baby.id).find((e) => e.id === activeModal.eventId);
      if (existing) {
        mutateEvent({ ...existing, isDeleted: true, deletedAtUtcMillis: Date.now() });
        activeModal = null; renderModal(); toast("Entry deleted");
      }
    }
    else if (action === "export-json") {
      const blob = new Blob([JSON.stringify(state.familyFile, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "kuttybaby-family.json";
      a.click();
    }
  });

  // Live 1s clock tick for active sleep/nursing timers
  setInterval(() => {
    const baby = currentBaby();
    if (!baby || activeTab !== "now" || activeModal) return;
    const evs = babyEvents(baby.id);
    if (evs.some((e) => e.endUtcMillis == null && (e.type === "SLEEP_NAP" || e.type === "SLEEP_NIGHT" || e.type === "FEED_BREAST"))) {
      render();
    }
  }, 1000);

  // Lightweight 3-second foreground Drive version poll
  setInterval(async () => {
    if (document.visibilityState !== "visible" || syncBusy || !state.driveFileId || !KuttyDrive.hasValidToken()) return;
    syncBusy = true;
    try {
      const changed = await KuttyDrive.pollIfChanged(state);
      if (changed) render();
    } catch {}
    finally { syncBusy = false; }
  }, 3000);

  KuttyDrive.initGoogleApis(() => {
    apiReady = true;
    render();
  });

  render();
})();
