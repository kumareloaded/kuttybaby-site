/* KuttyBaby Zero-Backend Google Drive Sync Engine (100% compatible with Android SyncFileCodec v1) */

(function (global) {
  const CONFIG = {
    WEB_CLIENT_ID: "804843237025-r8grjgk1qummmmlsn59rfsu5i97uqskb.apps.googleusercontent.com",
    API_KEY: "AIzaSyAJWefBbxkp4VOUGtxZ7AP_aj_06SMgqc0",
    APP_ID: "804843237025",
    SCOPE: "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile",
    FOLDER_NAME: "KuttyBaby",
    FILE_NAME: "kuttybaby-family.json"
  };

  const LS_STATE = "kuttybaby.pwa.state.v1";
  const LS_DEVICE = "kuttybaby.pwa.deviceId.v1";

  function uuid() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function getDeviceId() {
    let id = localStorage.getItem(LS_DEVICE);
    if (!id) {
      id = "pwa-" + uuid();
      localStorage.setItem(LS_DEVICE, id);
    }
    return id;
  }

  function defaultState() {
    return {
      userEmail: null,
      userName: null,
      caregiverName: null,
      caregiverRelation: null,
      driveFileId: null,
      driveFolderId: null,
      lastVersion: null,
      lastSyncedAt: null,
      lastError: null,
      canEditRemote: true,
      selectedBabyId: null,
      units: { volume: "ML", weight: "KG", length: "CM", temp: "C" },
      sleepSchedule: { dayStartHour: 7, nightStartHour: 19 },
      familyFile: {
        schemaVersion: 1,
        familyId: uuid(),
        ownerGoogleAccount: "",
        updatedAtUtcMillis: 0,
        updatedByDeviceId: getDeviceId(),
        babies: [],
        caregivers: [],
        duty: null,
        events: []
      },
      localDirty: false
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(LS_STATE);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const base = defaultState();
      return {
        ...base,
        ...parsed,
        units: { ...base.units, ...(parsed.units || {}) },
        sleepSchedule: { ...base.sleepSchedule, ...(parsed.sleepSchedule || {}) },
        familyFile: {
          ...base.familyFile,
          ...(parsed.familyFile || {}),
          babies: Array.isArray(parsed.familyFile?.babies) ? parsed.familyFile.babies : [],
          caregivers: Array.isArray(parsed.familyFile?.caregivers) ? parsed.familyFile.caregivers : [],
          events: Array.isArray(parsed.familyFile?.events) ? parsed.familyFile.events : []
        }
      };
    } catch {
      return defaultState();
    }
  }

  function saveState(state) {
    try {
      localStorage.setItem(LS_STATE, JSON.stringify(state));
    } catch {}
  }

  // Conflict-free LWW merge matching Android EventMerger / DriveSyncEngine
  function mergeByIdLww(localList, remoteList) {
    const map = new Map();
    for (const item of remoteList || []) {
      if (item && item.id) map.set(item.id, item);
    }
    for (const item of localList || []) {
      if (!item || !item.id) continue;
      const prev = map.get(item.id);
      if (!prev || (item.updatedAtUtcMillis || 0) >= (prev.updatedAtUtcMillis || 0)) {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values());
  }

  function mergeCaregivers(localList, remoteList, currentEmail, canEditRemote) {
    const map = new Map();
    for (const c of remoteList || []) {
      if (c && c.email) map.set(c.email.toLowerCase(), { ...c, email: c.email.toLowerCase() });
    }
    for (const c of localList || []) {
      if (!c || !c.email) continue;
      const key = c.email.toLowerCase();
      if (!map.has(key)) map.set(key, { ...c, email: key });
    }
    // Transition INVITED -> PENDING_APPROVAL automatically when an invited editor connects
    if (currentEmail && canEditRemote) {
      const me = map.get(currentEmail.toLowerCase());
      if (me && me.status === "INVITED") {
        map.set(currentEmail.toLowerCase(), { ...me, status: "PENDING_APPROVAL" });
      }
    }
    return Array.from(map.values());
  }

  function mergeFamilyFiles(localFile, remoteFile, currentEmail, canEditRemote) {
    const babies = mergeByIdLww(localFile.babies, remoteFile.babies);
    const events = mergeByIdLww(localFile.events, remoteFile.events);
    const caregivers = mergeCaregivers(localFile.caregivers, remoteFile.caregivers, currentEmail, canEditRemote);

    let duty = remoteFile.duty || null;
    if (localFile.duty && (!duty || (localFile.duty.sinceUtcMillis || 0) >= (duty.sinceUtcMillis || 0))) {
      duty = localFile.duty;
    }

    return {
      schemaVersion: 1,
      familyId: remoteFile.familyId || localFile.familyId || uuid(),
      ownerGoogleAccount: remoteFile.ownerGoogleAccount || localFile.ownerGoogleAccount || currentEmail || "",
      updatedAtUtcMillis: Math.max(localFile.updatedAtUtcMillis || 0, remoteFile.updatedAtUtcMillis || 0, Date.now()),
      updatedByDeviceId: getDeviceId(),
      babies,
      caregivers,
      duty,
      events
    };
  }

  let accessToken = null;
  let tokenExpiresAt = 0;
  let tokenClient = null;
  let pickerLoaded = false;
  let pendingTokenResolve = null;
  let pendingTokenReject = null;

  function initGoogleApis(onReady) {
    if (window.gapi) {
      gapi.load("picker", () => {
        pickerLoaded = true;
        onReady && onReady();
      });
    }
    const timer = setInterval(() => {
      if (window.google && google.accounts && google.accounts.oauth2) {
        clearInterval(timer);
        tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: CONFIG.WEB_CLIENT_ID,
          scope: CONFIG.SCOPE,
          callback: (resp) => {
            if (resp.error) {
              const err = new Error(resp.error_description || resp.error);
              if (pendingTokenReject) pendingTokenReject(err);
            } else {
              accessToken = resp.access_token;
              tokenExpiresAt = Date.now() + ((resp.expires_in || 3500) - 60) * 1000;
              if (pendingTokenResolve) pendingTokenResolve(accessToken);
            }
            pendingTokenResolve = null;
            pendingTokenReject = null;
          }
        });
        onReady && onReady();
      }
    }, 150);
  }

  function hasValidToken() {
    return Boolean(accessToken && Date.now() < tokenExpiresAt);
  }

  function requestToken({ prompt = "", loginHint = "" } = {}) {
    return new Promise((resolve, reject) => {
      if (!tokenClient) {
        reject(new Error("Google Sign-In is still loading. Try again in a moment."));
        return;
      }
      pendingTokenResolve = resolve;
      pendingTokenReject = reject;
      const opts = {};
      if (prompt) opts.prompt = prompt;
      if (loginHint) opts.hint = loginHint;
      tokenClient.requestAccessToken(opts);
    });
  }

  async function ensureToken(loginHint = "", interactive = false) {
    if (hasValidToken()) return accessToken;
    if (!interactive) throw new Error("Sign-in session expired. Tap Sync or Sign in with Google.");
    return requestToken({ prompt: loginHint ? "" : "select_account", loginHint });
  }

  async function fetchUserProfile(token) {
    const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: "Bearer " + token }
    });
    if (!res.ok) throw new Error("Failed to read Google account profile.");
    return res.json();
  }

  async function fetchFileMeta(fileId, token) {
    const url = "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(fileId) +
      "?fields=id,name,version,trashed,capabilities(canEdit)";
    const res = await fetch(url, { headers: { Authorization: "Bearer " + token } });
    if (res.status === 401) {
      accessToken = null;
      throw Object.assign(new Error("Google session expired. Please sign in again."), { code: "NEEDS_AUTH" });
    }
    if (res.status === 403 || res.status === 404) {
      throw Object.assign(new Error("Cannot access shared family file. Re-select kuttybaby-family.json or check access."), { code: "ACCESS_REVOKED" });
    }
    if (!res.ok) throw new Error("Drive metadata check failed (HTTP " + res.status + ").");
    const meta = await res.json();
    if (meta.trashed) {
      throw Object.assign(new Error("kuttybaby-family.json is in Google Drive Trash."), { code: "ACCESS_REVOKED" });
    }
    return meta;
  }

  async function downloadFamilyFile(fileId, token) {
    const url = "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(fileId) + "?alt=media";
    const res = await fetch(url, { headers: { Authorization: "Bearer " + token } });
    if (!res.ok) throw new Error("Failed to download family file (HTTP " + res.status + ").");
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text);
  }

  async function uploadFamilyFile(fileId, familyFile, token) {
    const url = "https://www.googleapis.com/upload/drive/v3/files/" + encodeURIComponent(fileId) +
      "?uploadType=media&fields=id,version";
    const res = await fetch(url, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json; charset=UTF-8"
      },
      body: JSON.stringify(familyFile)
    });
    if (!res.ok) throw new Error("Drive upload failed (HTTP " + res.status + ").");
    return res.json();
  }

  async function createOwnerFamilyFile(familyFile, token) {
    // 1. Find or create KuttyBaby folder
    const q = encodeURIComponent("name = '" + CONFIG.FOLDER_NAME + "' and mimeType = 'application/vnd.google-apps.folder' and trashed = false");
    const listRes = await fetch("https://www.googleapis.com/drive/v3/files?q=" + q + "&fields=files(id,name)", {
      headers: { Authorization: "Bearer " + token }
    });
    const listData = listRes.ok ? await listRes.json() : { files: [] };
    let folderId = listData.files?.[0]?.id || null;

    if (!folderId) {
      const folderRes = await fetch("https://www.googleapis.com/drive/v3/files?fields=id", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          name: CONFIG.FOLDER_NAME,
          mimeType: "application/vnd.google-apps.folder"
        })
      });
      if (!folderRes.ok) throw new Error("Could not create KuttyBaby folder on Drive.");
      const f = await folderRes.json();
      folderId = f.id;
    }

    // 2. Check if kuttybaby-family.json already exists in folder
    const fq = encodeURIComponent("name = '" + CONFIG.FILE_NAME + "' and '" + folderId + "' in parents and trashed = false");
    const fListRes = await fetch("https://www.googleapis.com/drive/v3/files?q=" + fq + "&fields=files(id,version)", {
      headers: { Authorization: "Bearer " + token }
    });
    const fList = fListRes.ok ? await fListRes.json() : { files: [] };
    if (fList.files && fList.files[0]) {
      return { folderId, fileId: fList.files[0].id };
    }

    // 3. Create multipart file
    const boundary = "kuttybaby_boundary_" + Date.now();
    const metadata = {
      name: CONFIG.FILE_NAME,
      mimeType: "application/json",
      parents: [folderId]
    };
    const body =
      "--" + boundary + "\r\n" +
      "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
      JSON.stringify(metadata) + "\r\n" +
      "--" + boundary + "\r\n" +
      "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
      JSON.stringify(familyFile) + "\r\n" +
      "--" + boundary + "--";

    const createRes = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "multipart/related; boundary=" + boundary
      },
      body
    });
    if (!createRes.ok) throw new Error("Could not create kuttybaby-family.json on Drive.");
    const created = await createRes.json();
    return { folderId, fileId: created.id };
  }

  function openFamilyPicker(token) {
    return new Promise((resolve, reject) => {
      if (!pickerLoaded || !window.google || !google.picker) {
        reject(new Error("Google Drive Picker is still loading. Try again."));
        return;
      }
      const sharedView = new google.picker.DocsView(google.picker.ViewId.DOCS)
        .setOwnedByMe(false)
        .setMimeTypes("application/json")
        .setQuery(CONFIG.FILE_NAME);
      const myDriveView = new google.picker.DocsView(google.picker.ViewId.DOCS)
        .setOwnedByMe(true)
        .setMimeTypes("application/json")
        .setQuery(CONFIG.FILE_NAME);

      const picker = new google.picker.PickerBuilder()
        .setAppId(CONFIG.APP_ID)
        .setDeveloperKey(CONFIG.API_KEY)
        .setOAuthToken(token)
        .addView(sharedView)
        .addView(myDriveView)
        .setTitle("Select kuttybaby-family.json")
        .setCallback((data) => {
          if (data.action === google.picker.Action.PICKED) {
            const doc = data.docs && data.docs[0];
            if (doc && doc.id) resolve(doc);
            else reject(new Error("No file selected."));
          } else if (data.action === google.picker.Action.CANCEL) {
            reject(Object.assign(new Error("Picker cancelled."), { code: "CANCELLED" }));
          }
        })
        .build();
      picker.setVisible(true);
    });
  }

  function isOwner(state) {
    const owner = (state.familyFile?.ownerGoogleAccount || "").toLowerCase();
    const me = (state.userEmail || "").toLowerCase();
    return !owner || (me && owner === me);
  }

  function myMembership(state) {
    const me = (state.userEmail || "").toLowerCase();
    if (!me) return null;
    return (state.familyFile?.caregivers || []).find((c) => (c.email || "").toLowerCase() === me) || null;
  }

  function isReadOnly(state) {
    if (!state.driveFileId) return false;
    if (isOwner(state)) return false;
    if (state.canEditRemote === false) return true;
    const mem = myMembership(state);
    return mem?.role === "VIEWER";
  }

  function isPendingApproval(state) {
    if (!state.driveFileId || isOwner(state)) return false;
    const mem = myMembership(state);
    if (!mem) return false;
    return mem.status === "PENDING_APPROVAL" || mem.status === "INVITED";
  }

  async function syncNow(state, { interactive = false } = {}) {
    if (!state.driveFileId) throw new Error("Connect Google Drive first.");
    const token = await ensureToken(state.userEmail || "", interactive);

    for (let attempt = 0; attempt < 3; attempt++) {
      const meta = await fetchFileMeta(state.driveFileId, token);
      const canEdit = meta.capabilities ? meta.capabilities.canEdit !== false : true;
      state.canEditRemote = canEdit;

      const remote = await downloadFamilyFile(state.driveFileId, token);
      const baseRemote = remote || {
        schemaVersion: 1,
        familyId: state.familyFile.familyId,
        ownerGoogleAccount: state.userEmail || "",
        updatedAtUtcMillis: 0,
        updatedByDeviceId: "",
        babies: [],
        caregivers: [],
        duty: null,
        events: []
      };

      const merged = mergeFamilyFiles(state.familyFile, baseRemote, state.userEmail, canEdit);
      const remoteStr = JSON.stringify(baseRemote);
      const mergedCheck = JSON.stringify({
        ...merged,
        updatedAtUtcMillis: baseRemote.updatedAtUtcMillis,
        updatedByDeviceId: baseRemote.updatedByDeviceId
      });

      const needsUpload = canEdit && (state.localDirty || remoteStr !== mergedCheck);
      if (needsUpload) {
        // Optimistic version check before write
        const freshMeta = await fetchFileMeta(state.driveFileId, token);
        if (String(freshMeta.version) !== String(meta.version) && attempt < 2) {
          continue;
        }
        const uploaded = await uploadFamilyFile(state.driveFileId, merged, token);
        state.lastVersion = String(uploaded.version || freshMeta.version);
      } else {
        state.lastVersion = String(meta.version);
      }

      state.familyFile = merged;
      state.localDirty = false;
      state.lastSyncedAt = Date.now();
      state.lastError = null;
      const liveBabies = merged.babies.filter((b) => !b.isDeleted);
      if (!state.selectedBabyId || !liveBabies.some((b) => b.id === state.selectedBabyId)) {
        state.selectedBabyId = liveBabies[0]?.id || null;
      }
      saveState(state);
      return { synced: true, version: state.lastVersion };
    }
    throw new Error("Sync conflict after 3 retries. Tap Sync Now to retry.");
  }

  async function pollIfChanged(state) {
    if (!state.driveFileId || !hasValidToken()) return false;
    const meta = await fetchFileMeta(state.driveFileId, accessToken);
    if (state.localDirty || String(meta.version) !== String(state.lastVersion)) {
      await syncNow(state, { interactive: false });
      return true;
    }
    return false;
  }

  global.KuttyDrive = {
    CONFIG,
    uuid,
    getDeviceId,
    loadState,
    saveState,
    initGoogleApis,
    hasValidToken,
    requestToken,
    fetchUserProfile,
    openFamilyPicker,
    createOwnerFamilyFile,
    syncNow,
    pollIfChanged,
    isOwner,
    isReadOnly,
    isPendingApproval,
    signOut() {
      accessToken = null;
      tokenExpiresAt = 0;
    }
  };
})(window);
