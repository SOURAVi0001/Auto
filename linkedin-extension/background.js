const BASE_BRIDGE_PORT = 8765;
const MAX_PORT_SCAN = 50;
let cachedBridgeUrl = null;

async function probeBridgePort(port) {
  const url = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(`${url}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(500)
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.ok && data.service === "sde-autoapply-linkedin-bridge") {
      return url;
    }
  } catch {
    return null;
  }
  return null;
}

async function resolveBridgeUrl(forceRescan = false) {
  if (cachedBridgeUrl && !forceRescan) {
    return cachedBridgeUrl;
  }
  cachedBridgeUrl = null;
  for (let offset = 0; offset < MAX_PORT_SCAN; offset++) {
    const found = await probeBridgePort(BASE_BRIDGE_PORT + offset);
    if (found) {
      cachedBridgeUrl = found;
      return found;
    }
  }
  throw new Error(
    `Could not find running LinkedIn Automator Bridge on 127.0.0.1:${BASE_BRIDGE_PORT}-${BASE_BRIDGE_PORT + MAX_PORT_SCAN - 1}`
  );
}

async function callBridge(path, opts) {
  let bridgeUrl = await resolveBridgeUrl();
  try {
    const res = await fetch(`${bridgeUrl}${path}`, opts);
    return await res.json();
  } catch (err) {
    // Server may have restarted on a different port; rescan once
    bridgeUrl = await resolveBridgeUrl(true);
    const res = await fetch(`${bridgeUrl}${path}`, opts);
    return await res.json();
  }
}

let pendingPortalResolve = null;
let watchedTabId = null;

chrome.tabs.onCreated.addListener((tab) => {
  if (pendingPortalResolve && watchedTabId === null && tab.id) {
    watchedTabId = tab.id;
    // Keep newly opened portal tab in background so it does not interrupt the user's current screen
    chrome.tabs.update(tab.id, { active: false }).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (pendingPortalResolve && tabId === watchedTabId) {
    const resolve = pendingPortalResolve;
    pendingPortalResolve = null;
    watchedTabId = null;
    chrome.storage.local.remove(["activeExternalJob", "autoApplySessionActive"]);
    resolve({ ok: true, reason: "tab_closed" });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "BRIDGE_CALL") {
    const method = msg.method || "POST";
    const opts = {
      method,
      headers: { "Content-Type": "application/json" }
    };
    if (method !== "GET" && msg.payload !== undefined) {
      opts.body = JSON.stringify(msg.payload);
    }

    callBridge(msg.path, opts)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === "START_EXTERNAL_PORTAL_WAIT") {
    watchedTabId = null;
    chrome.storage.local.set({
      activeExternalJob: msg.job || {},
      autoApplySessionActive: true
    });
    pendingPortalResolve = sendResponse;
    return true;
  }

  if (msg.type === "OPEN_EXTERNAL_PORTAL_TAB") {
    chrome.storage.local.set({
      activeExternalJob: msg.job || {},
      autoApplySessionActive: true
    });
    pendingPortalResolve = sendResponse;
    chrome.tabs.create({ url: msg.url, active: false }, (tab) => {
      if (tab && tab.id) watchedTabId = tab.id;
    });
    return true;
  }

  if (msg.type === "EXTERNAL_PORTAL_DONE" || msg.type === "STOP_AUTO_APPLY") {
    if (pendingPortalResolve) {
      const resolve = pendingPortalResolve;
      pendingPortalResolve = null;
      watchedTabId = null;
      resolve({ ok: true, reason: msg.type === "STOP_AUTO_APPLY" ? "stopped" : "user_marked_done" });
    }
    chrome.storage.local.remove(["activeExternalJob", "autoApplySessionActive"]);
    sendResponse({ ok: true });
    return false;
  }
});
