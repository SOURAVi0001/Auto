const BASE_BRIDGE_PORT = 8765;
const MAX_PORT_SCAN = 50;
const BRIDGE_CONFIG_KEY = "sdeBridgeConfig";
let cachedBridgeUrl = null;

function getBridgeConfig() {
  return new Promise((resolve) => {
    chrome.storage.local.get([BRIDGE_CONFIG_KEY], (res) => {
      if (chrome.runtime.lastError || !res || !res[BRIDGE_CONFIG_KEY]) {
        resolve({ url: "", token: "" });
        return;
      }
      const cfg = res[BRIDGE_CONFIG_KEY];
      resolve({
        url: String(cfg.url || "").trim().replace(/\/+$/, ""),
        token: String(cfg.token || "").trim()
      });
    });
  });
}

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
  const cfg = await getBridgeConfig();
  if (cfg.url) {
    return cfg.url;
  }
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
  const cfg = await getBridgeConfig();
  let bridgeUrl = await resolveBridgeUrl();
  const headers = { ...(opts.headers || {}) };
  if (cfg.token) {
    headers["X-Bridge-Token"] = cfg.token;
  }
  const reqOpts = { ...opts, headers };

  try {
    const res = await fetch(`${bridgeUrl}${path}`, reqOpts);
    return await res.json();
  } catch (err) {
    if (cfg.url) {
      throw err;
    }
    // Local server may have restarted on a different port; rescan once
    bridgeUrl = await resolveBridgeUrl(true);
    const res = await fetch(`${bridgeUrl}${path}`, reqOpts);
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
  if (msg.type === "SET_BRIDGE_CONFIG") {
    cachedBridgeUrl = null;
    const nextCfg = {
      url: String(msg.url || "").trim().replace(/\/+$/, ""),
      token: String(msg.token || "").trim()
    };
    chrome.storage.local.set({ [BRIDGE_CONFIG_KEY]: nextCfg }, () => {
      sendResponse({ ok: true, config: nextCfg });
    });
    return true;
  }

  if (msg.type === "GET_BRIDGE_CONFIG") {
    getBridgeConfig().then((config) => sendResponse({ ok: true, config }));
    return true;
  }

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
