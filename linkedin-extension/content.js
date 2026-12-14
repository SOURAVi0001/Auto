(() => {
  if (document.getElementById("sde-autoapply-popover")) return;

  let stopRequested = false;
  let autoScanEnabled = false;
  let activeTab = "connect";
  const sessionRecords = [];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isExtensionContextValid() {
    try {
      return typeof chrome !== "undefined" && Boolean(chrome?.runtime?.id);
    } catch {
      return false;
    }
  }

  function bridgeCall(path, payload = undefined, method = "POST") {
    return new Promise((resolve, reject) => {
      if (!isExtensionContextValid()) {
        reject(new Error("Extension reloaded — please refresh this LinkedIn tab."));
        return;
      }
      try {
        chrome.runtime.sendMessage({ type: "BRIDGE_CALL", path, payload, method }, (resp) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!resp || !resp.ok) {
            reject(new Error((resp && resp.error) || "Bridge request failed"));
            return;
          }
          if (resp.data && resp.data.error) {
            reject(new Error(resp.data.error));
            return;
          }
          resolve(resp.data);
        });
      } catch (err) {
        reject(new Error(err?.message || "Extension context invalidated — refresh this tab."));
      }
    });
  }

  // Build floating popover
  const root = document.createElement("div");
  root.id = "sde-autoapply-popover";
  root.classList.add("minimized");
  root.innerHTML = `
    <button class="sde-quick-autoconnect-orb on" id="sde-quick-autoconnect-orb" title="Auto Connection (Auto-Send): ON across all tabs — Click to turn OFF">⚡</button>
    <button class="sde-quick-mail-orb" id="sde-quick-mail-orb" title="Quick Mail: Send SDE / AI Engineer Email">M</button>
    <button class="sde-quick-connect-orb" id="sde-quick-connect-orb" title="Quick Connect: Analyze &amp; Copy Note">C</button>
    <div class="sde-icon-only" id="sde-restore-icon" title="Expand SDEAutoApply">
      A
      <button class="sde-icon-close" id="sde-close-icon" title="Hide extension">×</button>
    </div>
    <div class="sde-header sde-header-full" id="sde-toggle-header">
      <span class="sde-title">SDEAutoApply</span>
      <div class="sde-header-actions">
        <span class="sde-badge offline" id="sde-bridge-badge">...</span>
        <button class="sde-mini-btn" id="sde-autoscan-btn" title="Toggle Auto-Scan">Auto: OFF</button>
        <button class="sde-mini-btn" id="sde-minimize-btn" title="Minimize to icon">–</button>
        <button class="sde-mini-btn" id="sde-close-btn" title="Hide extension">×</button>
      </div>
    </div>
    <div class="sde-body">
      <div class="sde-tabs">
        <button class="sde-tab" data-tab="feed">Feed Email</button>
        <button class="sde-tab" data-tab="jobs">Jobs Apply</button>
        <button class="sde-tab active" data-tab="connect">Connect</button>
      </div>

      <div id="sde-panel-feed" style="display:none;">
        <div class="sde-field">
          <label>Posts to scan</label>
          <input id="sde-feed-limit" type="number" value="25" min="5" max="150" />
        </div>
        <label class="sde-row" style="margin:6px 0;">
          <input id="sde-feed-dry" type="checkbox" />
          <span>Dry run (preview only, do not send emails)</span>
        </label>
        <button class="sde-btn" id="sde-run-feed">Scan Feed & Email</button>
      </div>

      <div id="sde-panel-jobs" style="display:none;">
        <div class="sde-field">
          <label>Job Keywords</label>
          <input id="sde-job-keywords" type="text" value="SDE OR Backend Engineer OR AI Engineer" />
        </div>
        <div class="sde-row" style="margin-top:6px;">
          <div class="sde-field" style="flex:1;">
            <label>Time Filter (f_TPR=r&lt;sec&gt;)</label>
            <input id="sde-job-tpr" type="number" value="86400" min="60" />
          </div>
          <div class="sde-field" style="width:76px;">
            <label>Max Apps</label>
            <input id="sde-job-limit" type="number" value="10" min="1" max="30" />
          </div>
        </div>
        <label class="sde-row" style="margin:6px 0;">
          <input id="sde-easy-auto-submit" type="checkbox" />
          <span>Auto-submit Easy Apply (unchecked = pause before Submit)</span>
        </label>
        <div class="sde-row">
          <button class="sde-btn secondary" id="sde-open-search" style="flex:1;">Open Search</button>
          <button class="sde-btn" id="sde-run-jobs" style="flex:1;">Start Auto-Apply</button>
        </div>
      </div>

      <div id="sde-panel-connect">
        <div class="sde-connect-toggles" style="margin-bottom:6px;">
          <div class="sde-connect-toggle-row">
            <span>Auto-analyze profiles</span>
            <button type="button" class="sde-pill-toggle on" id="sde-connect-auto-analyze">ON</button>
          </div>
          <div class="sde-connect-toggle-row">
            <span>Auto-prepare connection note</span>
            <button type="button" class="sde-pill-toggle on" id="sde-connect-auto-prepare">ON</button>
          </div>
          <div class="sde-connect-toggle-row">
            <span>Auto-send connection (all tabs)</span>
            <button type="button" class="sde-pill-toggle on" id="sde-connect-auto-send">ON</button>
          </div>
        </div>
        <div class="sde-connect-status" id="sde-connect-status">
          Open a LinkedIn profile to analyze &amp; generate a note.
        </div>
        <div class="sde-approval-box" id="sde-connect-approval-box" style="margin-top:6px;display:none;">
          <div class="sde-approval-title">Approve &amp; Send Connection Request?</div>
          <div class="sde-approval-person" id="sde-approval-person"></div>
          <div class="sde-approval-note" id="sde-approval-note"></div>
          <div class="sde-row">
            <button type="button" class="sde-btn" id="sde-approval-send" style="flex:1;">Approve &amp; Send</button>
            <button type="button" class="sde-btn secondary" id="sde-approval-cancel" style="flex:1;">Cancel</button>
          </div>
        </div>
        <div class="sde-connect-card" id="sde-connect-card" style="margin-top:6px;display:none;">
          <div class="sde-connect-name" id="sde-connect-name"></div>
          <div class="sde-connect-meta" id="sde-connect-role"></div>
          <div class="sde-connect-angle" id="sde-connect-angle"></div>
        </div>
        <div class="sde-extracted-wrap" id="sde-extracted-wrap" style="margin-top:6px;display:none;">
          <button type="button" class="sde-extracted-toggle" id="sde-extracted-toggle">
            <span id="sde-extracted-summary">Extracted Profile</span>
            <span id="sde-extracted-chevron">▾</span>
          </button>
          <div class="sde-extracted-drawer" id="sde-extracted-drawer"></div>
        </div>
        <div class="sde-field" style="margin-top:6px;">
          <div class="sde-char-row">
            <label for="sde-connect-note">Personalized Connection Note</label>
            <span class="sde-char-counter" id="sde-connect-counter">0/280</span>
          </div>
          <textarea
            id="sde-connect-note"
            class="sde-connect-textarea"
            placeholder="Your personalized connection note will appear here..."
          ></textarea>
        </div>
        <div class="sde-row" style="margin-top:6px;">
          <button class="sde-btn" id="sde-connect-copy" style="flex:1;">Copy Note</button>
          <button class="sde-btn secondary" id="sde-connect-regen" style="flex:1;">Regenerate</button>
          <button class="sde-btn secondary" id="sde-connect-reanalyze" style="flex:1;">Analyze Again</button>
        </div>
        <div class="sde-row" style="margin-top:6px;">
          <button class="sde-btn" id="sde-connect-prepare" style="flex:1;">Prepare Note</button>
          <button class="sde-btn danger" id="sde-connect-cancel" style="flex:1;" disabled>Cancel</button>
        </div>
      </div>

      <div class="sde-row">
        <button class="sde-btn secondary" id="sde-refresh-btn" style="width:72px;">Refresh</button>
        <button class="sde-btn secondary" id="sde-send-summary" style="flex:1;">Summary</button>
        <button class="sde-btn danger" id="sde-stop-btn" style="flex:1;">Turn Off Auto-Apply</button>
      </div>
      <div class="sde-extracted-wrap" style="margin-top:4px;">
        <button type="button" class="sde-extracted-toggle" id="sde-bridge-toggle">
          <span>Server Settings (Local / Render)</span>
          <span id="sde-bridge-chevron">▸</span>
        </button>
        <div id="sde-bridge-drawer" style="display:none;padding:7px 9px;flex-direction:column;gap:5px;border-top:1px solid rgba(255,255,255,0.08);">
          <div class="sde-field">
            <label for="sde-bridge-url">Server URL (default: https://auto-g5ih.onrender.com)</label>
            <input id="sde-bridge-url" type="text" placeholder="https://auto-g5ih.onrender.com" />
          </div>
          <div class="sde-field">
            <label for="sde-bridge-token">Bridge Token (X-Bridge-Token)</label>
            <input id="sde-bridge-token" type="password" placeholder="Optional secret token" />
          </div>
          <button type="button" class="sde-btn secondary" id="sde-bridge-save">Save Server Config</button>
        </div>
      </div>
      <div id="sde-page-trace" style="font-size:10.5px;color:#9ca3af;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></div>
      <div class="sde-log" id="sde-log">Ready. Start scripts/linkedin_server.py + LM Studio.</div>
    </div>
  `;
  document.body.appendChild(root);

  const mailModal = document.createElement("div");
  mailModal.id = "sde-mail-modal";
  mailModal.innerHTML = `
    <div class="sde-mail-title">Send Cold Email (SDE / AI Engineer)</div>
    <div class="sde-mail-sub" id="sde-mail-sub">Target: Current LinkedIn Profile</div>
    <div class="sde-field">
      <label for="sde-mail-input">Recipient Email</label>
      <input id="sde-mail-input" type="email" placeholder="name@company.com" />
    </div>
    <div class="sde-field">
      <label for="sde-mail-role">Target Role</label>
      <input id="sde-mail-role" type="text" value="SDE / AI Engineer" />
    </div>
    <div class="sde-connect-status" id="sde-mail-status" style="display:none;"></div>
    <div class="sde-row">
      <button type="button" class="sde-btn" id="sde-mail-send" style="flex:1;">Send Email</button>
      <button type="button" class="sde-btn secondary" id="sde-mail-close" style="flex:1;">Cancel</button>
    </div>
  `;
  document.body.appendChild(mailModal);

  const quickMailOrb = document.getElementById("sde-quick-mail-orb");
  const mailSubEl = document.getElementById("sde-mail-sub");
  const mailInputEl = document.getElementById("sde-mail-input");
  const mailRoleEl = document.getElementById("sde-mail-role");
  const mailStatusEl = document.getElementById("sde-mail-status");
  const mailSendBtn = document.getElementById("sde-mail-send");
  const mailCloseBtn = document.getElementById("sde-mail-close");

  function setMailModalStatus(msg, kind = "") {
    if (!mailStatusEl) return;
    if (!msg) {
      mailStatusEl.style.display = "none";
      mailStatusEl.textContent = "";
      return;
    }
    mailStatusEl.style.display = "block";
    mailStatusEl.textContent = msg;
    mailStatusEl.className = "sde-connect-status" + (kind ? ` ${kind}` : "");
  }

  async function handleProfileMailSend() {
    const recipientEmail = (mailInputEl?.value || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      setMailModalStatus("Please enter a valid email address.", "error");
      mailInputEl?.focus();
      return;
    }

    const role = (mailRoleEl?.value || "SDE / AI Engineer").trim();
    if (mailSendBtn) mailSendBtn.disabled = true;
    if (quickMailOrb) {
      quickMailOrb.classList.add("loading");
      quickMailOrb.textContent = "…";
    }

    try {
      let profile = connectState.profileData;
      const profileUrl = getCanonicalProfileUrl();
      if (!profile && profileUrl) {
        setMailModalStatus("Extracting LinkedIn profile...", "loading");
        profile = await extractLinkedInProfile(profileUrl, connectState.token);
        if (profile && getCanonicalProfileUrl() === profileUrl) {
          connectState.profileData = profile;
        }
      }

      const prepared =
        connectState.preparedEmail &&
        connectState.preparedEmailRole.toLowerCase() === role.toLowerCase()
          ? connectState.preparedEmail
          : null;

      setMailModalStatus(
        prepared ? "Sending pre-generated email..." : "Generating & sending email via LM Studio...",
        "loading"
      );
      const res = await bridgeCall("/send-profile-email", {
        recipient_email: recipientEmail,
        profile: profile || {},
        role,
        ...(prepared ? { prepared_email: prepared } : {})
      });

      sessionRecords.push({
        company: profile?.current_company || "LinkedIn Profile",
        role,
        sent_to: recipientEmail,
        compensation: "Not mentioned",
        time: new Date().toLocaleTimeString([], { hour12: false })
      });

      setMailModalStatus(`Email sent to ${recipientEmail}!`, "success");
      log(`[MAIL] Sent ${role} outreach email to ${recipientEmail} (Subject: ${res?.email?.subject || "sent"})`);
      if (quickMailOrb) {
        quickMailOrb.textContent = "✓";
        setTimeout(() => {
          quickMailOrb.textContent = "M";
        }, 2000);
      }
      setTimeout(() => {
        mailModal.style.display = "none";
        setMailModalStatus("");
      }, 1200);
    } catch (err) {
      const msg = err?.message || "Failed to send email.";
      setMailModalStatus(`Failed: ${msg}`, "error");
      log(`[MAIL] Error sending to ${recipientEmail}: ${msg}`);
      if (quickMailOrb) {
        quickMailOrb.textContent = "!";
        setTimeout(() => {
          quickMailOrb.textContent = "M";
        }, 2000);
      }
    } finally {
      if (mailSendBtn) mailSendBtn.disabled = false;
      if (quickMailOrb) quickMailOrb.classList.remove("loading");
    }
  }

  if (quickMailOrb) {
    quickMailOrb.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = mailModal.style.display === "flex";
      if (isOpen) {
        mailModal.style.display = "none";
        return;
      }
      const nameGuess =
        connectState.profileData?.full_name ||
        cleanText(findProfileNameElement()) ||
        parseNameFromDocumentTitle().name ||
        "Current Profile";
      const companyGuess = connectState.profileData?.current_company || "";
      if (mailSubEl) {
        const readyTag = connectState.preparedEmail ? " • Email Ready (Instant Send)" : "";
        mailSubEl.textContent = companyGuess
          ? `Target: ${nameGuess} (${companyGuess})${readyTag}`
          : `Target: ${nameGuess}${readyTag}`;
      }
      setMailModalStatus("");
      if (mailInputEl) mailInputEl.value = "";
      mailModal.style.display = "flex";
      mailInputEl?.focus();
    });
  }

  if (mailCloseBtn) {
    mailCloseBtn.addEventListener("click", () => {
      mailModal.style.display = "none";
      setMailModalStatus("");
    });
  }

  if (mailSendBtn) {
    mailSendBtn.addEventListener("click", handleProfileMailSend);
  }

  if (mailInputEl) {
    mailInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleProfileMailSend();
      }
    });
  }

  const logEl = document.getElementById("sde-log");
  const badgeEl = document.getElementById("sde-bridge-badge");
  const traceEl = document.getElementById("sde-page-trace");
  const bridgeToggleBtn = document.getElementById("sde-bridge-toggle");
  const bridgeChevronEl = document.getElementById("sde-bridge-chevron");
  const bridgeDrawerEl = document.getElementById("sde-bridge-drawer");
  const bridgeUrlInput = document.getElementById("sde-bridge-url");
  const bridgeTokenInput = document.getElementById("sde-bridge-token");
  const bridgeSaveBtn = document.getElementById("sde-bridge-save");

  if (bridgeToggleBtn && bridgeDrawerEl) {
    bridgeToggleBtn.addEventListener("click", () => {
      const open = bridgeDrawerEl.style.display === "none";
      bridgeDrawerEl.style.display = open ? "flex" : "none";
      if (bridgeChevronEl) bridgeChevronEl.textContent = open ? "▾" : "▸";
    });
  }

  if (isExtensionContextValid()) {
    chrome.runtime.sendMessage({ type: "GET_BRIDGE_CONFIG" }, (resp) => {
      if (chrome.runtime.lastError || !resp?.ok || !resp.config) return;
      if (bridgeUrlInput) bridgeUrlInput.value = resp.config.url || "https://auto-g5ih.onrender.com";
      if (bridgeTokenInput) bridgeTokenInput.value = resp.config.token || "";
    });
  }

  if (bridgeSaveBtn) {
    bridgeSaveBtn.addEventListener("click", () => {
      if (!isExtensionContextValid()) return;
      const url = (bridgeUrlInput?.value || "").trim();
      const token = (bridgeTokenInput?.value || "").trim();
      chrome.runtime.sendMessage({ type: "SET_BRIDGE_CONFIG", url, token }, (resp) => {
        if (chrome.runtime.lastError || !resp?.ok) {
          log("Failed to save server config.");
          return;
        }
        log(url ? `Server URL saved: ${url}` : "Server URL cleared (using localhost:8765).");
        if (typeof refreshHealth === "function") refreshHealth();
      });
    });
  }

  function log(msg) {
    const ts = new Date().toLocaleTimeString([], { hour12: false });
    logEl.textContent += `\n[${ts}] ${msg}`;
    logEl.scrollTop = logEl.scrollHeight;
  }

  function getCanonicalProfileUrl() {
    const match = window.location.pathname.match(/^\/in\/([^/?#]+)/i);
    if (match) return `https://www.linkedin.com/in/${match[1].toLowerCase()}/`;

    // LinkedIn's "Add a note" is an <a> that routes to /preload/custom-invite/?vanityName=<slug>
    // while the profile stays rendered behind the modal. Treat that route as the same profile,
    // otherwise every token/URL staleness check cancels the workflow mid-dialog.
    if (/^\/preload\/custom-invite\/?/i.test(window.location.pathname)) {
      try {
        const vanity = new URLSearchParams(window.location.search).get("vanityName");
        if (vanity) return `https://www.linkedin.com/in/${encodeURIComponent(vanity).toLowerCase()}/`;
      } catch {
        // ignore
      }
      try {
        if (connectState && connectState.profileUrl) return connectState.profileUrl;
      } catch {
        // connectState not initialised yet
      }
    }
    return "";
  }

  function updatePageTrace(announce = false) {
    const path = window.location.pathname;
    let pageType = "LinkedIn";
    if (path.startsWith("/in/")) {
      const slug = path.split("/")[2] || "profile";
      pageType = `Profile (${slug})`;
    } else if (path.startsWith("/jobs")) {
      const cards = findJobCards();
      pageType = `Jobs (${cards.length} card(s))`;
    } else if (path.startsWith("/feed") || path === "/") {
      const posts = document.querySelectorAll("div.feed-shared-update-v2, div[data-urn^='urn:li:activity']").length;
      pageType = `Feed (${posts} post(s))`;
    }
    const label = `Tracked: ${pageType} • ${path}`;
    if (traceEl) traceEl.textContent = label;
    if (announce) log(`Refreshed page tracking -> ${label}`);
  }

  let lastHref = window.location.href;
  let spaUrlTimer = null;
  let urlCheckTimer = null;
  let spaUrlObserver = null;

  function teardownStaleExtensionContext() {
    if (spaUrlTimer) {
      clearInterval(spaUrlTimer);
      spaUrlTimer = null;
    }
    if (urlCheckTimer) {
      clearTimeout(urlCheckTimer);
      urlCheckTimer = null;
    }
    if (spaUrlObserver) {
      spaUrlObserver.disconnect();
      spaUrlObserver = null;
    }
    if (typeof setConnectStatus === "function") {
      setConnectStatus("Extension reloaded — please refresh this LinkedIn tab.", "error");
    }
  }

  function checkSpaUrlChange() {
    if (!isExtensionContextValid()) {
      teardownStaleExtensionContext();
      return;
    }
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      handleProfileUrlChange();
      if (autoScanEnabled) {
        updatePageTrace(true);
      }
    }
  }
  spaUrlTimer = setInterval(checkSpaUrlChange, 1500);
  window.addEventListener("popstate", () => setTimeout(checkSpaUrlChange, 60));
  spaUrlObserver = new MutationObserver(() => {
    if (!isExtensionContextValid()) {
      teardownStaleExtensionContext();
      return;
    }
    if (window.location.href !== lastHref && !urlCheckTimer) {
      urlCheckTimer = setTimeout(() => {
        urlCheckTimer = null;
        checkSpaUrlChange();
      }, 120);
    }
  });
  spaUrlObserver.observe(document.body, { childList: true, subtree: true });

  const headerEl = document.getElementById("sde-toggle-header");
  const iconEl = document.getElementById("sde-restore-icon");
  const quickConnectOrb = document.getElementById("sde-quick-connect-orb");
  const minBtn = document.getElementById("sde-minimize-btn");
  const autoScanBtn = document.getElementById("sde-autoscan-btn");
  let isDragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let origLeft = 0;
  let origTop = 0;

  function startDrag(e) {
    if (e.button !== 0 || e.target.tagName === "BUTTON") return;
    isDragging = true;
    moved = false;
    const rect = root.getBoundingClientRect();
    startX = e.clientX;
    startY = e.clientY;
    origLeft = rect.left;
    origTop = rect.top;
    root.style.right = "auto";
    root.style.bottom = "auto";
    root.style.left = `${origLeft}px`;
    root.style.top = `${origTop}px`;
    headerEl.style.cursor = "grabbing";
    e.preventDefault();
  }

  headerEl.style.cursor = "grab";
  headerEl.addEventListener("mousedown", startDrag);
  iconEl.addEventListener("mousedown", startDrag);

  window.addEventListener("mousemove", (e) => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    const maxLeft = Math.max(0, window.innerWidth - root.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - 48);
    root.style.left = `${Math.min(maxLeft, Math.max(0, origLeft + dx))}px`;
    root.style.top = `${Math.min(maxTop, Math.max(0, origTop + dy))}px`;
  });

  window.addEventListener("mouseup", () => {
    if (!isDragging) return;
    isDragging = false;
    headerEl.style.cursor = "grab";
  });

  minBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    root.classList.add("minimized");
  });

  iconEl.addEventListener("click", (e) => {
    if (e.target.id === "sde-close-icon") return;
    if (!moved) {
      root.classList.remove("minimized");
      if (activeTab === "connect") {
        onConnectTabOpened();
      }
    }
  });

  function hideCompletely(e) {
    e.stopPropagation();
    stopRequested = true;
    autoScanEnabled = false;
    root.style.display = "none";
  }

  document.getElementById("sde-close-btn").addEventListener("click", hideCompletely);
  document.getElementById("sde-close-icon").addEventListener("click", hideCompletely);

  autoScanBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    autoScanEnabled = !autoScanEnabled;
    if (!autoScanEnabled) {
      stopRequested = true;
      chrome.runtime.sendMessage({ type: "STOP_AUTO_APPLY" });
    } else {
      stopRequested = false;
    }
    syncAutoToggleUI();
    log(`Auto-Apply ${autoScanEnabled ? "turned ON" : "turned OFF"}.`);
  });

  document.querySelectorAll(".sde-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.tab;
      document.querySelectorAll(".sde-tab").forEach((b) => b.classList.toggle("active", b === btn));
      ["feed", "jobs", "connect"].forEach((t) => {
        document.getElementById(`sde-panel-${t}`).style.display = t === activeTab ? "block" : "none";
      });
      if (activeTab === "connect") {
        onConnectTabOpened();
      }
    });
  });

  const stopBtn = document.getElementById("sde-stop-btn");
  function syncAutoToggleUI() {
    autoScanBtn.textContent = autoScanEnabled ? "Auto: ON" : "Auto: OFF";
    autoScanBtn.classList.toggle("active", autoScanEnabled);
    stopBtn.textContent = autoScanEnabled ? "Turn Off Auto-Apply" : "Turn On Auto-Apply";
    stopBtn.classList.toggle("danger", autoScanEnabled);
    stopBtn.classList.toggle("secondary", !autoScanEnabled);
    stopBtn.style.background = autoScanEnabled ? "#dc2626" : "#059669";
  }

  stopBtn.addEventListener("click", () => {
    autoScanEnabled = !autoScanEnabled;
    if (!autoScanEnabled) {
      stopRequested = true;
      chrome.runtime.sendMessage({ type: "STOP_AUTO_APPLY" });
      log("Auto-Apply turned OFF (session cleared).");
    } else {
      stopRequested = false;
      log("Auto-Apply turned ON.");
    }
    syncAutoToggleUI();
  });

  async function refreshHealth() {
    try {
      const h = await bridgeCall("/health", undefined, "GET");
      badgeEl.textContent = `LM Studio (${h.provider})`;
      badgeEl.classList.remove("offline");
    } catch {
      badgeEl.textContent = "Server Offline";
      badgeEl.classList.add("offline");
    }
  }
  refreshHealth();
  updatePageTrace(false);
  setInterval(refreshHealth, 15000);

  document.getElementById("sde-refresh-btn").addEventListener("click", () => {
    refreshHealth();
    updatePageTrace(true);
  });

  // ---------------- Mode 1: Feed Scanner & Email ----------------
  async function runFeedScan() {
    stopRequested = false;
    const limit = parseInt(document.getElementById("sde-feed-limit").value, 10) || 25;
    const dryRun = document.getElementById("sde-feed-dry").checked;
    const seenTexts = new Set();
    let analyzed = 0;

    log(`Starting LinkedIn Feed scan (target ${limit} posts, dryRun=${dryRun})...`);

    for (let scrollRound = 0; scrollRound < 20 && analyzed < limit && !stopRequested; scrollRound++) {
      const posts = Array.from(
        document.querySelectorAll("div.feed-shared-update-v2, div[data-urn^='urn:li:activity']")
      );

      for (const postEl of posts) {
        if (stopRequested || analyzed >= limit) break;

        // Expand "...more" / "See more" inside the feed post before reading text
        const seeMoreBtn = Array.from(postEl.querySelectorAll("button, a")).find((b) =>
          /(…|\.\.\.)?\s*(see\s*)?more$/i.test((b.innerText || "").trim())
        );
        if (seeMoreBtn) {
          seeMoreBtn.click();
          await sleep(300);
        }

        const text = (postEl.innerText || "").trim();
        if (text.length < 60) continue;
        const fingerprint = text.slice(0, 140);
        if (seenTexts.has(fingerprint)) continue;
        seenTexts.add(fingerprint);

        // Quick pre-filter: only send posts containing an email address or hiring/referral keywords
        if (!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)) continue;

        analyzed++;
        log(`[Feed ${analyzed}/${limit}] Analyzing post with email...`);
        try {
          const res = await bridgeCall("/analyze-feed-post", { text });
          if (res.relevant && res.recipient_email) {
            log(`MATCH: ${res.company || "?"} — ${res.role || "?"} (${res.recipient_email})`);
            await bridgeCall("/send-feed-email", {
              post_text: text,
              recipient_email: res.recipient_email,
              recipient_name: res.recipient_name || "",
              company: res.company || "",
              role: res.role || "",
              compensation: res.compensation || "Not mentioned",
              dry_run: dryRun
            });
            log(dryRun ? `Dry-run email generated for ${res.recipient_email}` : `Email SENT to ${res.recipient_email}`);
            if (!dryRun) {
              sessionRecords.push({
                company: res.company || "Unknown",
                role: res.role || "Software Role",
                sent_to: res.recipient_email,
                compensation: res.compensation || "Not mentioned",
                time: new Date().toLocaleTimeString([], { hour12: false })
              });
            }
          }
        } catch (err) {
          log(`Error: ${err.message}`);
        }
      }

      window.scrollBy(0, 1400);
      await sleep(1800);
    }

    log(`Feed scan finished. Total sent this session: ${sessionRecords.length}`);
  }

  // ---------------- Mode 2: Jobs Search & Easy/External Apply ----------------
  document.getElementById("sde-open-search").addEventListener("click", () => {
    const kw = encodeURIComponent(document.getElementById("sde-job-keywords").value.trim());
    const tpr = parseInt(document.getElementById("sde-job-tpr").value, 10) || 86400;
    const url = `https://www.linkedin.com/jobs/search/?keywords=${kw}&location=India&f_TPR=r${tpr}&sortBy=DD`;
    window.location.href = url;
  });

  function setNativeValue(el, val) {
    const tracker = el._valueTracker;
    if (tracker) {
      tracker.setValue("");
    }
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, val);
    else el.value = val;
    try {
      el.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, inputType: "insertText", data: val }));
    } catch {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
  }

  function findModalButtonAnyState(modal, pattern) {
    return Array.from(modal.querySelectorAll("button, input[type='submit']")).find((b) => {
      const txt = (b.innerText || b.value || b.getAttribute("aria-label") || "").trim();
      return pattern.test(txt);
    });
  }

  function extractModalFields(modal) {
    const fields = [];
    let idx = 0;

    modal.querySelectorAll("input, textarea, select").forEach((el) => {
      if (el.type === "hidden" || el.type === "file" || el.disabled) return;
      if (el.type === "radio") return; // handled per fieldset below
      const id = el.id || `sde_f_${idx++}`;
      el.dataset.sdeFieldId = id;
      const labelEl =
        (el.id && modal.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
        el.closest(".fb-dash-form-element, .artdeco-text-input--container")?.querySelector("label, span");
      const label = (labelEl?.innerText || el.placeholder || el.name || "Question").trim();
      const options =
        el.tagName === "SELECT"
          ? Array.from(el.options).map((o) => o.text.trim()).filter(Boolean)
          : [];
      const currentVal = el.type === "checkbox" ? String(el.checked) : (el.value || "").trim();
      if (!currentVal || el.tagName === "SELECT") {
        fields.push({ id, label, type: el.tagName === "SELECT" ? "select" : el.type || "text", options });
      }
    });

    modal.querySelectorAll("fieldset").forEach((fs) => {
      const radios = Array.from(fs.querySelectorAll("input[type='radio']"));
      if (!radios.length) return;
      if (radios.some((r) => r.checked)) return;
      const id = `sde_radio_${idx++}`;
      fs.dataset.sdeFieldId = id;
      const legend = (fs.querySelector("legend, span")?.innerText || "Choose option").trim();
      const options = radios.map((r) => {
        const lbl = r.id ? fs.querySelector(`label[for="${CSS.escape(r.id)}"]`) : r.closest("label");
        return (lbl?.innerText || r.value || "").trim();
      });
      fields.push({ id, label: legend, type: "radio", options });
    });

    return fields;
  }

  function applyModalAnswers(modal, answers) {
    if (!answers) return;
    for (const [id, ans] of Object.entries(answers)) {
      const el = modal.querySelector(`[data-sde-field-id="${CSS.escape(id)}"]`);
      if (!el) continue;

      if (el.tagName === "FIELDSET") {
        const target = String(ans).trim().toLowerCase();
        const radios = Array.from(el.querySelectorAll("input[type='radio']"));
        for (const r of radios) {
          const lbl = r.id ? el.querySelector(`label[for="${CSS.escape(r.id)}"]`) : r.closest("label");
          const txt = (lbl?.innerText || r.value || "").trim().toLowerCase();
          if (txt === target || txt.includes(target)) {
            r.click();
            break;
          }
        }
      } else if (el.tagName === "SELECT") {
        const target = String(ans).trim().toLowerCase();
        const opt = Array.from(el.options).find(
          (o) => o.text.trim().toLowerCase() === target || o.text.trim().toLowerCase().includes(target)
        );
        if (opt) {
          el.value = opt.value;
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      } else if (el.type === "checkbox") {
        const want = ["true", "yes", "1"].includes(String(ans).toLowerCase());
        if (el.checked !== want) el.click();
      } else {
        setNativeValue(el, String(ans));
      }
    }
  }

  function findModalButton(modal, pattern) {
    return Array.from(modal.querySelectorAll("button, input[type='submit']")).find((b) => {
      if (b.disabled) return false;
      const txt = (b.innerText || b.value || b.getAttribute("aria-label") || "").trim();
      return pattern.test(txt);
    });
  }

  async function handleEasyApplyModal(company, role, jdText, autoSubmit) {
    for (let step = 0; step < 10; step++) {
      await sleep(1100);
      const modal = document.querySelector(".jobs-easy-apply-modal, div[role='dialog']");
      if (!modal) return false;

      // Select latest resume if resume radio/card exists and none selected
      const resumeRadio = modal.querySelector(".jobs-document-upload-redesign-card__container input[type='radio'], input[name*='resume']");
      if (resumeRadio && !resumeRadio.checked) {
        resumeRadio.click();
      }

      for (let retry = 0; retry < 3; retry++) {
        const fields = extractModalFields(modal);
        if (fields.length > 0) {
          log(`Easy Apply step ${step + 1}: filling ${fields.length} field(s) via AI...`);
          const resp = await bridgeCall("/answer-questions", { company, role, jd: jdText, fields });
          applyModalAnswers(modal, resp.answers || {});
          await sleep(500);
        }

        const submitBtn = findModalButton(modal, /\bsubmit(\s+application)?\b/i);
        if (submitBtn) {
          if (autoSubmit) {
            log("Submitting Easy Apply application...");
            submitBtn.click();
            await sleep(1800);
            const dismiss = document.querySelector("button[aria-label='Dismiss'], button[data-test-modal-close-btn]");
            if (dismiss) dismiss.click();
            return true;
          } else {
            log("Paused before Submit (check 'Auto-submit Easy Apply' to auto-submit).");
            return false;
          }
        }

        const nextBtn = findModalButton(modal, /\b(next|review|continue)\b/i);
        if (!nextBtn) {
          log("No Next/Review/Submit button found in Easy Apply modal.");
          return false;
        }

        nextBtn.click();
        await sleep(1200);

        const hasErrors = modal.querySelector(".artdeco-inline-feedback--error, [aria-invalid='true']");
        if (!hasErrors) break;
        log("Easy Apply validation error detected, retrying fields...");
      }
    }
    return false;
  }

  function findJobCards() {
    const direct = Array.from(
      document.querySelectorAll(
        "[data-occludable-job-id], li.jobs-search-results__list-item, div.job-card-container, div[data-job-id], div[data-view-name='job-card']"
      )
    );
    if (direct.length > 0) return direct;

    // Fallback for LinkedIn's /jobs/search-results/ layout: find job links in left list
    const links = Array.from(
      document.querySelectorAll('a[href*="/jobs/view/"], a[href*="currentJobId="]')
    );
    const seen = new Set();
    const cards = [];
    for (const a of links) {
      const card = a.closest("li, [data-view-name], [role='listitem'], div") || a;
      if (!seen.has(card) && (card.innerText || "").trim().length > 10) {
        seen.add(card);
        cards.push(card);
      }
    }
    return cards;
  }

  function findApplyControl() {
    // Avoid clicking the top filter pill ("Easy Apply" filter) by checking right-pane / non-pill buttons
    const candidates = Array.from(
      document.querySelectorAll(
        ".jobs-apply-button, button[aria-label*='Easy Apply'], button[aria-label*='Apply'], a[aria-label*='Apply']"
      )
    ).filter((el) => !el.closest("#search-reusables__filters-bar, .search-reusables__filter-list"));

    if (candidates.length > 0) return candidates[0];

    return Array.from(document.querySelectorAll("button, a")).find((el) => {
      if (el.closest("#sde-autoapply-popover, #search-reusables__filters-bar, .search-reusables__filter-list")) {
        return false;
      }
      const txt = (el.innerText || "").trim();
      return /^(easy apply|apply)$/i.test(txt);
    });
  }

  async function runJobsAutoApply() {
    stopRequested = false;
    const maxApps = parseInt(document.getElementById("sde-job-limit").value, 10) || 10;
    const autoSubmit = document.getElementById("sde-easy-auto-submit").checked;
    let appliedCount = 0;

    const cards = findJobCards();
    log(`Found ${cards.length} visible job card(s). Target max: ${maxApps}.`);

    for (const card of cards) {
      if (stopRequested || appliedCount >= maxApps) break;
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      const clickTarget = card.querySelector("a[href*='/jobs/'], a") || card;
      clickTarget.click();
      await sleep(1800);

      // Expand "...more" / "See more" in the Job Description before reading text
      const jdContainer = document.querySelector(".jobs-description__content, #job-details, article, main");
      if (jdContainer) {
        const jdMoreBtn = Array.from(jdContainer.querySelectorAll("button")).find((b) =>
          /see more|show more|…more|\.\.\.more/i.test((b.innerText || b.getAttribute("aria-label") || "").trim())
        );
        if (jdMoreBtn) {
          jdMoreBtn.click();
          await sleep(350);
        }
      }

      const title = (
        document.querySelector(".job-details-jobs-unified-top-card__job-title, h1, main h2")?.innerText || ""
      ).trim();
      const company = (
        document.querySelector(
          ".job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, main a[href*='/company/']"
        )?.innerText || ""
      ).trim();
      const jdText = (
        document.querySelector(".jobs-description__content, #job-details, article, main")?.innerText || ""
      ).trim();

      if (!title) continue;
      log(`Scoring: ${company} — ${title}`);
      let score;
      try {
        score = await bridgeCall("/score-job", { title, company, jd: jdText });
      } catch (err) {
        log(`Score error: ${err.message}`);
        continue;
      }

      if (!score.relevant) {
        log(`Skipped (${score.reason || "not a match"})`);
        continue;
      }

      const applyBtn = findApplyControl();
      if (!applyBtn) {
        log("No Apply button found.");
        continue;
      }

      const isEasy = /easy apply/i.test(applyBtn.innerText || "");

      if (isEasy) {
        applyBtn.click();
        const submitted = await handleEasyApplyModal(company, title, jdText, autoSubmit);
        if (submitted) {
          appliedCount++;
          const rec = {
            company,
            role: title,
            sent_to: "LinkedIn Easy Apply",
            compensation: score.compensation || "Not mentioned",
            time: new Date().toLocaleTimeString([], { hour12: false })
          };
          sessionRecords.push(rec);
          await bridgeCall("/log-applied", rec);
          log(`Easy Applied (${appliedCount}/${maxApps}): ${company}`);
        }
      } else {
        log(`Opening external portal in background tab for ${company} (keeping LinkedIn tab open)...`);
        const externalHref = applyBtn.tagName === "A" ? applyBtn.href : "";
        await new Promise((resolve) => {
          if (externalHref) {
            chrome.runtime.sendMessage(
              {
                type: "OPEN_EXTERNAL_PORTAL_TAB",
                url: externalHref,
                job: { company, role: title, jd: jdText, autoSubmit }
              },
              () => resolve()
            );
          } else {
            chrome.runtime.sendMessage(
              {
                type: "START_EXTERNAL_PORTAL_WAIT",
                job: { company, role: title, jd: jdText, autoSubmit }
              },
              () => resolve()
            );
            applyBtn.click();
          }
        });
        appliedCount++;
        const rec = {
          company,
          role: title,
          sent_to: "External Portal",
          compensation: score.compensation || "Not mentioned",
          time: new Date().toLocaleTimeString([], { hour12: false })
        };
        sessionRecords.push(rec);
        await bridgeCall("/log-applied", rec);
        log(`External Portal completed (${appliedCount}/${maxApps}): ${company}`);
        await sleep(1200);
      }
    }

    if (sessionRecords.length > 0) {
      log(`Sending summary report (${sessionRecords.length} apps) to souravhr94@gmail.com...`);
      await bridgeCall("/send-summary", { records: sessionRecords });
      log("Summary email sent!");
    }
  }

  // ---------------- Mode 3: AI-Personalized LinkedIn Connection Notes ----------------
  const connectStatusEl = document.getElementById("sde-connect-status");
  const connectCardEl = document.getElementById("sde-connect-card");
  const connectNameEl = document.getElementById("sde-connect-name");
  const connectRoleEl = document.getElementById("sde-connect-role");
  const connectAngleEl = document.getElementById("sde-connect-angle");
  const connectNoteEl = document.getElementById("sde-connect-note");
  const connectCounterEl = document.getElementById("sde-connect-counter");
  const connectCopyBtn = document.getElementById("sde-connect-copy");
  const connectRegenBtn = document.getElementById("sde-connect-regen");
  const connectReanalyzeBtn = document.getElementById("sde-connect-reanalyze");
  const connectPrepareBtn = document.getElementById("sde-connect-prepare");
  const connectCancelBtn = document.getElementById("sde-connect-cancel");
  const quickAutoConnectOrb = document.getElementById("sde-quick-autoconnect-orb");
  const connectAutoAnalyzeBtn = document.getElementById("sde-connect-auto-analyze");
  const connectAutoPrepareBtn = document.getElementById("sde-connect-auto-prepare");
  const connectAutoSendBtn = document.getElementById("sde-connect-auto-send");
  const approvalBoxEl = document.getElementById("sde-connect-approval-box");
  const approvalPersonEl = document.getElementById("sde-approval-person");
  const approvalNoteEl = document.getElementById("sde-approval-note");
  const approvalSendBtn = document.getElementById("sde-approval-send");
  const approvalCancelBtn = document.getElementById("sde-approval-cancel");
  const extractedWrapEl = document.getElementById("sde-extracted-wrap");
  const extractedToggleBtn = document.getElementById("sde-extracted-toggle");
  const extractedSummaryEl = document.getElementById("sde-extracted-summary");
  const extractedChevronEl = document.getElementById("sde-extracted-chevron");
  const extractedDrawerEl = document.getElementById("sde-extracted-drawer");

  const CONNECT_SETTINGS_KEY = "sdeConnectSettings";
  const CONNECT_HISTORY_KEY = "sdeConnectHistory";
  const MAX_HISTORY_ENTRIES = 500;

  let connectSettings = {
    autoAnalyze: true,
    autoPrepare: true,
    autoSend: true
  };
  let connectHistory = {};

  const CONNECT_STATES = {
    IDLE: "IDLE",
    PROFILE_DETECTED: "PROFILE_DETECTED",
    PROFILE_VALIDATED: "PROFILE_VALIDATED",
    MESSAGE_GENERATING: "MESSAGE_GENERATING",
    MESSAGE_READY: "MESSAGE_READY",
    LOCATING_CONNECT: "LOCATING_CONNECT",
    CONNECT_MENU_OPEN: "CONNECT_MENU_OPEN",
    INVITATION_DIALOG_OPEN: "INVITATION_DIALOG_OPEN",
    NOTE_EDITOR_OPEN: "NOTE_EDITOR_OPEN",
    MESSAGE_INSERTED: "MESSAGE_INSERTED",
    AWAITING_USER_CONFIRMATION: "AWAITING_USER_CONFIRMATION",
    COMPLETED: "COMPLETED",
    FAILED: "FAILED",
    CANCELLED: "CANCELLED"
  };

  const connectState = {
    profileUrl: "",
    profileData: null,
    result: null,
    preparedEmail: null,
    preparedEmailRole: "",
    isPreparingEmail: false,
    isRunning: false,
    isPreparing: false,
    workflowState: CONNECT_STATES.IDLE,
    token: 0
  };

  function logConnect(category, message) {
    const line = `[${category}] ${message}`;
    log(line);
    console.log(`[SDEAutoApply] ${line}`);
  }

  function logConnectError({ url = "", state = "", expected = "", found = false, visible = false, timedOut = false, detail = "" }) {
    const line = `[ERROR] url=${url || getCanonicalProfileUrl()} state=${state || connectState.workflowState} expected="${expected}" found=${found} visible=${visible} timedOut=${timedOut}${detail ? ` detail="${detail}"` : ""}`;
    log(line);
    console.warn(`[SDEAutoApply] ${line}`);
  }

  function setConnectWorkflowState(nextState, detail = "") {
    connectState.workflowState = nextState;
    logConnect("STATE", `${nextState}${detail ? ` (${detail})` : ""}`);
  }

  function syncConnectSettingsUI() {
    if (connectAutoAnalyzeBtn) {
      connectAutoAnalyzeBtn.textContent = connectSettings.autoAnalyze ? "ON" : "OFF";
      connectAutoAnalyzeBtn.classList.toggle("on", connectSettings.autoAnalyze);
    }
    if (connectAutoPrepareBtn) {
      connectAutoPrepareBtn.textContent = connectSettings.autoPrepare ? "ON" : "OFF";
      connectAutoPrepareBtn.classList.toggle("on", connectSettings.autoPrepare);
    }
    if (connectAutoSendBtn) {
      connectAutoSendBtn.textContent = connectSettings.autoSend ? "ON" : "OFF";
      connectAutoSendBtn.classList.toggle("on", connectSettings.autoSend);
    }
    if (quickAutoConnectOrb) {
      quickAutoConnectOrb.classList.toggle("on", connectSettings.autoSend);
      quickAutoConnectOrb.title = connectSettings.autoSend
        ? "Auto Connection (Auto-Send): ON across all tabs — Click to turn OFF"
        : "Auto Connection (Auto-Send): OFF — Click to turn ON across all tabs";
    }
  }

  function loadConnectStorage() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([CONNECT_SETTINGS_KEY, CONNECT_HISTORY_KEY], (data) => {
          if (chrome.runtime.lastError) {
            resolve();
            return;
          }
          if (data && data[CONNECT_SETTINGS_KEY]) {
            connectSettings = {
              autoAnalyze: data[CONNECT_SETTINGS_KEY].autoAnalyze !== false,
              autoPrepare: data[CONNECT_SETTINGS_KEY].autoPrepare !== false,
              autoSend: data[CONNECT_SETTINGS_KEY].autoSend !== false
            };
          }
          if (data && data[CONNECT_HISTORY_KEY] && typeof data[CONNECT_HISTORY_KEY] === "object") {
            connectHistory = data[CONNECT_HISTORY_KEY];
          }
          syncConnectSettingsUI();
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  function saveConnectSettings() {
    syncConnectSettingsUI();
    try {
      chrome.storage.local.set({ [CONNECT_SETTINGS_KEY]: connectSettings });
    } catch {
      // ignore storage errors
    }
  }

  function getProfileHistory(profileUrl) {
    if (!profileUrl) return null;
    return connectHistory[profileUrl] || null;
  }

  function saveProfileHistory(profileUrl, patch) {
    if (!profileUrl) return;
    const prev = connectHistory[profileUrl] || {};
    connectHistory[profileUrl] = {
      ...prev,
      ...patch,
      updatedAt: Date.now()
    };
    const keys = Object.keys(connectHistory);
    if (keys.length > MAX_HISTORY_ENTRIES) {
      keys
        .sort((a, b) => (connectHistory[a]?.updatedAt || 0) - (connectHistory[b]?.updatedAt || 0))
        .slice(0, keys.length - MAX_HISTORY_ENTRIES)
        .forEach((k) => delete connectHistory[k]);
    }
    try {
      chrome.storage.local.set({ [CONNECT_HISTORY_KEY]: connectHistory });
    } catch {
      // ignore storage errors
    }
  }

  function setConnectStatus(message, kind = "") {
    if (connectStatusEl) {
      connectStatusEl.textContent = message;
      connectStatusEl.className = "sde-connect-status" + (kind ? ` ${kind}` : "");
    }
    if (quickConnectOrb) {
      quickConnectOrb.title = `Quick Connect: ${message}`;
      quickConnectOrb.classList.toggle("loading", kind === "loading");
      if (kind === "loading") {
        quickConnectOrb.textContent = "…";
      } else if (kind === "success") {
        quickConnectOrb.textContent = "✓";
      } else if (kind === "error") {
        quickConnectOrb.textContent = "!";
      } else {
        quickConnectOrb.textContent = "C";
      }
    }
  }

  async function copyNoteToClipboard(text, silent = false) {
    if (!text) return false;
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      try {
        if (connectNoteEl && connectNoteEl.offsetParent !== null) {
          connectNoteEl.focus();
          connectNoteEl.select();
          copied = document.execCommand("copy");
          window.getSelection()?.removeAllRanges();
        } else {
          const tmp = document.createElement("textarea");
          tmp.value = text;
          tmp.style.position = "fixed";
          tmp.style.opacity = "0";
          document.body.appendChild(tmp);
          tmp.select();
          copied = document.execCommand("copy");
          tmp.remove();
        }
      } catch {
        copied = false;
      }
    }
    if (copied && connectCopyBtn) {
      const orig = "Copy Note";
      connectCopyBtn.textContent = "Copied ✓";
      setTimeout(() => {
        connectCopyBtn.textContent = orig;
      }, 1800);
    }
    if (!silent && !copied) {
      log("Clipboard auto-copy blocked by browser; click Copy Note.");
    }
    return copied;
  }

  function triggerGoldenSprinkles() {
    const targetEl =
      connectNoteEl && connectNoteEl.offsetParent !== null ? connectNoteEl : quickConnectOrb;
    if (!targetEl) return;
    if (connectNoteEl && connectNoteEl.offsetParent !== null) {
      connectNoteEl.classList.remove("sde-golden-shimmer");
      void connectNoteEl.offsetWidth;
      connectNoteEl.classList.add("sde-golden-shimmer");
    }

    const rect = targetEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const glyphs = ["✦", "✧", "•", "⋆", "✨"];

    for (let i = 0; i < 22; i++) {
      const p = document.createElement("span");
      p.className = "sde-sprinkle-particle";
      p.textContent = glyphs[i % glyphs.length];
      p.style.fontSize = `${10 + (i % 4) * 3}px`;
      p.style.left = `${rect.left + Math.random() * rect.width}px`;
      p.style.top = `${rect.top + Math.random() * rect.height}px`;
      p.style.setProperty("--tx", `${(Math.random() - 0.5) * 90}px`);
      p.style.setProperty("--ty", `${-25 - Math.random() * 65}px`);
      p.style.setProperty("--rot", `${(Math.random() - 0.5) * 240}deg`);
      document.body.appendChild(p);
      setTimeout(() => p.remove(), 1100);
    }
  }
  function updateConnectCounter() {
    if (!connectNoteEl || !connectCounterEl) return;
    const len = connectNoteEl.value.length;
    connectCounterEl.textContent = `${len}/280`;
    connectCounterEl.className =
      "sde-char-counter " + (len > 280 ? "over" : len > 0 ? "valid" : "");
  }

  function setConnectButtonsDisabled(disabled) {
    [connectCopyBtn, connectRegenBtn, connectReanalyzeBtn, connectPrepareBtn].forEach((btn) => {
      if (btn) btn.disabled = disabled;
    });
    async function approveAndSendConnection(isAuto = false, overrideNote = "", overridePerson = "") {
    const profileUrl = getCanonicalProfileUrl();
    if (!profileUrl || profileUrl !== connectState.profileUrl) {
      setConnectStatus("Failed: Profile changed before sending.", "error");
      hideConnectApprovalPrompt();
      return false;
    }

    const modal = findConnectionDialog();
    if (!modal) {
      setConnectStatus("Failed: LinkedIn invitation dialog is no longer open.", "error");
      hideConnectApprovalPrompt();
      return false;
    }

    const noteField =
      (typeof findNoteEditorElement === "function" ? findNoteEditorElement(modal) : null) ||
      modal.querySelector("textarea[name='message'], textarea#custom-message, textarea");
    const currentFieldVal =
      typeof readNoteField === "function" ? readNoteField(noteField) : (noteField?.value || "");
    const approvedNote = (
      overrideNote ||
      connectNoteEl?.value ||
      approvalNoteEl?.textContent ||
      currentFieldVal
    ).trim();

    if (!noteField || !approvedNote) {
      setConnectStatus("Failed: Connection note textarea or text missing.", "error");
      return false;
    }

    const same =
      typeof sameNoteText === "function"
        ? sameNoteText(currentFieldVal, approvedNote)
        : currentFieldVal.trim() === approvedNote;
    if (!same) {
      if (typeof writeNoteField === "function") {
        writeNoteField(noteField, approvedNote);
      } else {
        noteField.focus();
        setNativeValue(noteField, approvedNote);
      }
      await sleep(100);
    }

    const sendBtn = findModalButtonAnyState(modal, /^Send( now| invitation)?$/i);
    if (!sendBtn || sendBtn.disabled || sendBtn.getAttribute("aria-disabled") === "true") {
      setConnectStatus("Failed: LinkedIn Send button is not enabled.", "error");
      return false;
    }

    if (approvalSendBtn) approvalSendBtn.disabled = true;
    if (approvalCancelBtn) approvalCancelBtn.disabled = true;
    setConnectStatus(isAuto ? "Auto-sending connection request..." : "Sending connection request...", "loading");

    triggerSafeClick(sendBtn);
    const closed = await waitForDomCondition(
      () => (!findConnectionDialog() ? true : null),
      5000,
      document.body,
      profileUrl,
      connectState.token
    );

    if (!closed) {
      if (approvalSendBtn) approvalSendBtn.disabled = false;
      if (approvalCancelBtn) approvalCancelBtn.disabled = false;
      setConnectStatus("Send clicked — check LinkedIn dialog for confirmation.", "loading");
      return false;
    }

    hideConnectApprovalPrompt();
    saveProfileHistory(profileUrl, {
      status: "pending",
      note: approvedNote,
      ...(overridePerson ? { recipientName: overridePerson } : {})
    });
    const sentName =
      overridePerson ||
      connectState.profileData?.full_name ||
      connectState.result?.recipient_name ||
      "LinkedIn Member";
    const sentCompany =
      connectState.profileData?.current_company ||
      connectState.result?.recipient_company ||
      "";
    bridgeCall("/log-connect", {
      name: sentName,
      profile_url: profileUrl,
      company: sentCompany
    }).catch(() => {});
    setConnectWorkflowState(CONNECT_STATES.COMPLETED, isAuto ? "Auto-sent" : "Sent after user approval");
    logConnect("INVITATION", isAuto ? "Connection request auto-sent" : "Connection request sent after user approval");
    setConnectStatus(isAuto ? "Connection request auto-sent!" : "Connection request sent!", "success");
    return true;
  }

  async function toggleAutoSendAcrossTabs() {
    connectSettings.autoSend = !connectSettings.autoSend;
    if (connectSettings.autoSend) {
      connectSettings.autoAnalyze = true;
      connectSettings.autoPrepare = true;
    }
    saveConnectSettings();
    log(`Connect: Auto Connection (all tabs) ${connectSettings.autoSend ? "ON" : "OFF"}.`);

    const profileUrl = getCanonicalProfileUrl();
    if (connectSettings.autoSend && profileUrl && !connectState.isRunning && !connectState.isPreparing) {
      if (connectState.workflowState === CONNECT_STATES.AWAITING_USER_CONFIRMATION || findConnectionDialog()) {
        await approveAndSendConnection(true);
      } else {
        const noteText = (connectNoteEl?.value || connectState.result?.connection_note || "").trim();
        if (noteText) {
          await prepareConnectionWorkflow(noteText, profileUrl, connectState.token);
        } else {
          await runConnectAnalysis({ forceExtract: false, autoPrepareAfter: true });
        }
      }
    }
  }

  if (quickAutoConnectOrb) {
    quickAutoConnectOrb.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleAutoSendAcrossTabs();
    });
  }

  if (connectAutoSendBtn) {
    connectAutoSendBtn.addEventListener("click", () => {
      toggleAutoSendAcrossTabs();
    });
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !isExtensionContextValid()) return;
      if (changes[CONNECT_HISTORY_KEY]?.newValue && typeof changes[CONNECT_HISTORY_KEY].newValue === "object") {
        connectHistory = changes[CONNECT_HISTORY_KEY].newValue;
      }
      if (changes[CONNECT_SETTINGS_KEY]?.newValue) {
        const next = changes[CONNECT_SETTINGS_KEY].newValue;
        const prevAutoSend = connectSettings.autoSend;
        connectSettings = {
          autoAnalyze: next.autoAnalyze !== false,
          autoPrepare: next.autoPrepare !== false,
          autoSend: next.autoSend !== false
        };
        syncConnectSettingsUI();
        const profileUrl = getCanonicalProfileUrl();
        if (!prevAutoSend && connectSettings.autoSend && profileUrl && !connectState.isRunning && !connectState.isPreparing) {
          if (connectState.workflowState === CONNECT_STATES.AWAITING_USER_CONFIRMATION || findConnectionDialog()) {
            approveAndSendConnection(true);
          } else {
            const noteText = (connectNoteEl?.value || connectState.result?.connection_note || "").trim();
            if (noteText) {
              prepareConnectionWorkflow(noteText, profileUrl, connectState.token);
            } else {
              runConnectAnalysis({ forceExtract: false, autoPrepareAfter: true });
            }
          }
        }
      }
    });
  } catch {
    // ignore if storage.onChanged unavailable
  }

  if (approvalSendBtn) {
    approvalSendBtn.addEventListener("click", () => {
      approveAndSendConnection();
    });
  }

  if (approvalCancelBtn) {
    approvalCancelBtn.addEventListener("click", () => {
      hideConnectApprovalPrompt();
      setConnectWorkflowState(CONNECT_STATES.CANCELLED, "User cancelled approval");
      setConnectStatus("Send cancelled — LinkedIn dialog left open for manual review.", "");
    });
  }

  if (connectCancelBtn) {
      connectCancelBtn.disabled = !(connectState.isRunning || connectState.isPreparing);
    }
  }

  function showConnectApprovalPrompt(personName, noteText) {
    if (!approvalBoxEl) return;
    if (approvalPersonEl) approvalPersonEl.textContent = `Person: ${personName || "LinkedIn Member"}`;
    if (approvalNoteEl) approvalNoteEl.textContent = noteText || "";
    approvalBoxEl.style.display = "flex";
    if (approvalSendBtn) approvalSendBtn.disabled = false;
    if (approvalCancelBtn) approvalCancelBtn.disabled = false;
    // Expand popover on Connect tab so user can review & approve immediately
    if (root && root.style.display !== "none") {
      root.classList.remove("minimized");
      if (activeTab !== "connect") {
        document.querySelector(".sde-tab[data-tab='connect']")?.click();
      }
    }
  }

  function hideConnectApprovalPrompt() {
    if (approvalBoxEl) approvalBoxEl.style.display = "none";
    if (approvalPersonEl) approvalPersonEl.textContent = "";
    if (approvalNoteEl) approvalNoteEl.textContent = "";
  }

  function clearConnectUI(statusMsg = "Open a LinkedIn profile to analyze & generate a note.") {
    setConnectStatus(statusMsg);
    hideConnectApprovalPrompt();
    if (connectCardEl) connectCardEl.style.display = "none";
    if (connectNameEl) connectNameEl.textContent = "";
    if (connectRoleEl) connectRoleEl.textContent = "";
    if (connectAngleEl) connectAngleEl.textContent = "";
    if (extractedWrapEl) extractedWrapEl.style.display = "none";
    if (extractedDrawerEl) extractedDrawerEl.innerHTML = "";
    if (connectNoteEl) connectNoteEl.value = "";
    updateConnectCounter();
  }

  function appendExtractedSection(parent, title, lines) {
    if (!lines || !lines.length) return;
    const sec = document.createElement("div");
    const heading = document.createElement("div");
    heading.className = "sde-ext-sec-title";
    heading.textContent = title;
    sec.appendChild(heading);

    for (const line of lines) {
      const item = document.createElement("div");
      item.className = "sde-ext-item";
      item.textContent = line;
      sec.appendChild(item);
    }
    parent.appendChild(sec);
  }

  function renderExtractedPreview(profileData) {
    if (!extractedWrapEl || !extractedDrawerEl || !profileData) return;
    const expCount = (profileData.experiences || []).length;
    const actCount = (profileData.activities || []).length;
    const eduCount = (profileData.education || []).length;
    const skillCount = (profileData.skills || []).length;

    if (extractedSummaryEl) {
      extractedSummaryEl.textContent = `Extracted Profile (exp:${expCount} · act:${actCount} · edu:${eduCount} · skills:${skillCount})`;
    }

    extractedDrawerEl.innerHTML = "";
    const headerLines = [
      profileData.full_name && `Name: ${profileData.full_name}`,
      profileData.headline && `Headline: ${profileData.headline}`,
      profileData.current_designation && `Role: ${profileData.current_designation}`,
      profileData.current_company && `Company: ${profileData.current_company}`,
      profileData.location && `Location: ${profileData.location}`,
      profileData.hiring_callout && `Hiring: ${profileData.hiring_callout}`
    ].filter(Boolean);
    appendExtractedSection(extractedDrawerEl, "Header", headerLines);

    if (profileData.about) {
      appendExtractedSection(extractedDrawerEl, "About", [profileData.about]);
    }

    if (expCount) {
      const expLines = profileData.experiences.map((e) => {
        const top = [e.title, e.company].filter(Boolean).join(" @ ");
        const meta = e.duration ? ` (${e.duration})` : "";
        const desc = e.description ? `\n${e.description}` : "";
        return `${top}${meta}${desc}`;
      });
      appendExtractedSection(extractedDrawerEl, `Experience (${expCount})`, expLines);
    }

    if (actCount) {
      const actLines = profileData.activities.map((a) => {
        const tag = a.type === "featured_post" ? "[Featured]" : a.type === "hiring_callout" ? "[Hiring]" : a.is_repost ? "[Repost]" : "[Post]";
        return `${tag} ${a.text}`;
      });
      appendExtractedSection(extractedDrawerEl, `Activity & Featured (${actCount})`, actLines);
    }

    if (eduCount) {
      const eduLines = profileData.education.map((ed) =>
        [ed.school, ed.degree, ed.dates].filter(Boolean).join(" · ")
      );
      appendExtractedSection(extractedDrawerEl, `Education (${eduCount})`, eduLines);
    }

    if (skillCount) {
      appendExtractedSection(extractedDrawerEl, `Skills (${skillCount})`, [
        profileData.skills.join(", ")
      ]);
    }

    if (profileData.full_profile_text) {
      appendExtractedSection(extractedDrawerEl, "Complete Profile Text", [
        profileData.full_profile_text
      ]);
    }

    extractedWrapEl.style.display = "block";
  }

  function renderConnectResult(profileData, result) {
    const name = result?.recipient_name || profileData?.full_name || "Unknown";
    const role = result?.recipient_role || profileData?.current_designation || profileData?.headline || "";
    const company = result?.recipient_company || profileData?.current_company || "";
    const roleLine = [role, company].filter(Boolean).join(" @ ");

    if (connectNameEl) connectNameEl.textContent = name;
    if (connectRoleEl) connectRoleEl.textContent = roleLine || "LinkedIn Member";
    if (connectAngleEl) {
      connectAngleEl.textContent = result?.personalization_angle
        ? `Angle: ${result.personalization_angle}`
        : "";
    }
    if (connectCardEl) connectCardEl.style.display = "flex";

    if (connectNoteEl && result?.connection_note !== undefined) {
      connectNoteEl.value = result.connection_note;
      updateConnectCounter();
    }
  }

  function cleanText(el) {
    return (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
  }

  function getVisibleSpanText(container) {
    if (!container) return "";
    const hiddenSpans = Array.from(container.querySelectorAll("span[aria-hidden='true']"));
    if (hiddenSpans.length > 0) {
      const parts = [];
      const seen = new Set();
      for (const sp of hiddenSpans) {
        if (sp.closest(".visually-hidden")) continue;
        const txt = cleanText(sp);
        if (txt && !seen.has(txt)) {
          seen.add(txt);
          parts.push(txt);
        }
      }
      if (parts.length > 0) return parts.join(" ");
    }
    return cleanText(container);
  }

  function findProfileNameElement() {
    const selectors = [
      "main h1",
      ".pv-text-details__left-panel h1",
      "div[data-view-name='profile-card'] h1",
      "div[data-view-name='profile-card'] h2",
      "a[href*='/overlay/about-this-profile/'] h1",
      "a[href*='/overlay/about-this-profile/'] h2",
      "main section:first-of-type h1",
      "main section:first-of-type h2"
    ];
    for (const sel of selectors) {
      const candidates = Array.from(document.querySelectorAll(sel));
      for (const el of candidates) {
        if (el.closest("#sde-autoapply-popover, nav, header, aside, [role='dialog']")) continue;
        const txt = cleanText(el);
        if (txt && txt.length > 1 && !/^(linkedin|notifications|messaging|feed)$/i.test(txt)) {
          return el;
        }
      }
    }
    return null;
  }

  function parseNameFromDocumentTitle() {
    let title = (document.title || "").trim();
    title = title.replace(/^\(\d+\)\s*/, "");
    title = title.replace(/\s*\|\s*LinkedIn.*$/i, "").trim();
    if (!title || /^linkedin$/i.test(title)) return { name: "", headline: "" };
    const dashIdx = title.indexOf(" - ");
    if (dashIdx > 0) {
      return {
        name: title.slice(0, dashIdx).trim(),
        headline: title.slice(dashIdx + 3).trim()
      };
    }
    return { name: title, headline: "" };
  }

  function getItemTextLines(item) {
    if (!item) return [];
    const ariaSpans = Array.from(item.querySelectorAll("span[aria-hidden='true']"))
      .filter((s) => !s.closest(".visually-hidden"))
      .map((s) => cleanText(s))
      .filter(Boolean);
    if (ariaSpans.length > 0) {
      return Array.from(new Set(ariaSpans));
    }
    const rawLines = (item.innerText || "")
      .split(/\n+/)
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    return Array.from(new Set(rawLines));
  }

  function findProfileSection(sectionId, headingPattern) {
    const main = document.querySelector("main") || document.body;
    if (!main) return null;

    const anchor = main.querySelector(`#${sectionId}, div[id='${sectionId}']`);
    if (anchor) {
      const sec = anchor.closest("section, div[data-view-name='profile-card'], div.artdeco-card");
      if (sec && !sec.closest("#sde-autoapply-popover, aside")) return sec;
    }

    // Find the exact heading element first, then walk up to its section/card container.
    const headings = Array.from(main.querySelectorAll("h2, h3, p, span")).filter(
      (el) => !el.closest("#sde-autoapply-popover, aside, nav")
    );
    for (const h of headings) {
      const hText = cleanText(h);
      if (!hText || hText.length > 35) continue;
      if (headingPattern && headingPattern.test(hText)) {
        const card = h.closest("section, div[data-view-name='profile-card'], div.artdeco-card");
        if (card && card !== main && !card.closest("#sde-autoapply-popover, aside")) {
          return card;
        }
        let cur = h.parentElement;
        while (cur && cur !== main && cur !== document.body) {
          const txtLen = cleanText(cur).length;
          if (
            txtLen > hText.length + 30 &&
            (cur.querySelector("ul, a[href*='/company/'], a[href*='/school/']") || cur.children.length >= 2)
          ) {
            return cur;
          }
          cur = cur.parentElement;
        }
      }
    }
    return null;
  }

  async function expandInlineSeeMore(sectionEl) {
    if (!sectionEl) return;
    const buttons = Array.from(sectionEl.querySelectorAll("button")).filter((btn) => {
      if (btn.closest("#sde-autoapply-popover")) return false;
      const txt = cleanText(btn);
      return /^(…|\.\.\.)?\s*(see\s*more|show\s*more)$/i.test(txt);
    });
    for (const btn of buttons.slice(0, 6)) {
      try {
        btn.click();
        await sleep(180);
      } catch {
        // ignore non-clickable buttons
      }
    }
  }

  async function waitForProfileHeader(expectedUrl, token, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (stopRequested || connectState.token !== token || getCanonicalProfileUrl() !== expectedUrl) {
        return false;
      }
      if (findProfileNameElement() || parseNameFromDocumentTitle().name) return true;
      await sleep(250);
    }
    return Boolean(findProfileNameElement() || parseNameFromDocumentTitle().name);
  }

  async function ensureLazySectionsLoaded(expectedUrl, token) {
    const prevY = window.scrollY;
    window.scrollTo(0, 0);
    await sleep(250);

    let currentY = 0;
    for (let step = 0; step < 14; step++) {
      if (stopRequested || connectState.token !== token || getCanonicalProfileUrl() !== expectedUrl) {
        return;
      }
      const totalH = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      if (currentY + window.innerHeight >= totalH - 40) {
        break;
      }
      currentY = Math.min(totalH, currentY + 750);
      window.scrollTo(0, currentY);
      await sleep(420);
    }

    await sleep(400);
    window.scrollTo(0, prevY);
    await sleep(250);
  }

  function extractHeaderInfo(profileUrl) {
    const main = document.querySelector("main") || document.body;
    const nameEl = findProfileNameElement();
    const topCard =
      nameEl?.closest("section, div[data-view-name='profile-card'], div.artdeco-card") ||
      main.querySelector("section, div[data-view-name='profile-card']");
    const titleFallback = parseNameFromDocumentTitle();
    const fullName = cleanText(nameEl) || titleFallback.name;

    let headline = "";
    if (topCard) {
      const headlineEl = topCard.querySelector(".text-body-medium.break-words, .text-body-medium");
      headline = cleanText(headlineEl);

      if (!headline) {
        const lines = (topCard.innerText || "")
          .split(/\n+/)
          .map((s) => s.replace(/\s+/g, " ").trim())
          .filter(Boolean);
        const nameIdx = lines.findIndex((l) => fullName && l.includes(fullName));
        const searchLines = nameIdx >= 0 ? lines.slice(nameIdx + 1) : lines;
        for (const line of searchLines) {
          if (
            line.length < 4 ||
            line.length > 240 ||
            /^(he\/him|she\/her|they\/them|connect|message|follow|more|contact info|highlights|activity)$/i.test(line) ||
            /^·\s*(1st|2nd|3rd|\d+)/i.test(line) ||
            /\b(connections?|followers?|mutual)\b/i.test(line)
          ) {
            continue;
          }
          headline = line;
          break;
        }
      }
    }
    if (!headline && titleFallback.headline) {
      headline = titleFallback.headline;
    }

    let location = "";
    if (topCard) {
      const smallEls = Array.from(topCard.querySelectorAll(".text-body-small"));
      for (const el of smallEls) {
        const txt = cleanText(el);
        if (!txt || /connections|followers|contact info|mutual/i.test(txt)) continue;
        location = txt;
        break;
      }
      if (!location) {
        const lines = (topCard.innerText || "")
          .split(/\n+/)
          .map((s) => s.replace(/\s+/g, " ").trim())
          .filter(Boolean);
        const hlIdx = headline ? lines.indexOf(headline) : -1;
        const afterHl = hlIdx >= 0 ? lines.slice(hlIdx + 1, hlIdx + 5) : lines;
        for (const line of afterHl) {
          if (
            line.length > 2 &&
            line.length < 80 &&
            !/^(·|contact info|message|pending|connect|follow|more|\d+\s+followers|\d+\+? connections)/i.test(line) &&
            (/,/.test(line) || /\b(india|bengaluru|bangalore|delhi|mumbai|hyderabad|pune|chennai|usa|uk|canada|remote)\b/i.test(line))
          ) {
            location = line;
            break;
          }
        }
      }
    }

    // Try extracting current company from top-card right-side experience badge or company link
    let topCompany = "";
    if (topCard) {
      const rightItems = Array.from(
        topCard.querySelectorAll(
          "ul.pv-text-details__right-panel li, button[aria-label*='Current company'], a[href*='/company/']"
        )
      );
      for (const item of rightItems) {
        const txt = cleanText(item).replace(/^Current company:\s*/i, "");
        if (txt && txt.length < 80 && !/^hiring:/i.test(txt)) {
          topCompany = txt;
          break;
        }
      }
      if (!topCompany && headline) {
        const atMatch = headline.match(/\b(?:at|@)\s+([^|·,]+)$/i);
        if (atMatch) topCompany = atMatch[1].trim();
      }
    }

    // Extract Hiring callout card in top card if present (e.g. "Hiring: ... FM · Bengaluru")
    let hiringCallout = "";
    if (topCard) {
      const hiringLinks = Array.from(topCard.querySelectorAll("a, div")).filter((el) => {
        if (el.closest("#sde-autoapply-popover")) return false;
        const txt = cleanText(el);
        return /^Hiring:\s+/i.test(txt) && txt.length < 220;
      });
      if (hiringLinks.length > 0) {
        hiringCallout = cleanText(hiringLinks[0]);
      }
    }

    return {
      profile_url: profileUrl,
      full_name: fullName,
      headline,
      location,
      current_company: topCompany,
      current_designation: "",
      hiring_callout: hiringCallout
    };
  }

  function extractAboutSection() {
    const sec = findProfileSection("about", /^about(\b|\s*\()/i);
    if (!sec) return "";
    const textBox =
      sec.querySelector(".pv-shared-text-with-see-more, .inline-show-more-text") ||
      sec.querySelector("div.display-flex.ph5.pv3");
    let text = getVisibleSpanText(textBox || sec);
    text = text.replace(/^About\s*/i, "").replace(/(…|\.\.\.)\s*see more$/i, "").trim();
    return text.slice(0, 2500);
  }

  function extractExperienceSection() {
    const sec = findProfileSection("experience", /^experience(\s*\(\d+\))?$/i);
    if (!sec) return [];

    const list = sec.querySelector("ul");
    let topItems = list
      ? Array.from(list.children).filter((el) => el.tagName === "LI" && cleanText(el).length > 10)
      : [];

    if (!topItems.length) {
      topItems = Array.from(
        sec.querySelectorAll("div[role='listitem'], div[data-view-name='profile-component-entity']")
      ).filter((el) => cleanText(el).length > 10);
    }

    // SDUI fallback: each experience entry typically wraps an <a href*="/company/"> or date range
    if (!topItems.length) {
      const companyLinks = Array.from(sec.querySelectorAll("a[href*='/company/']")).filter(
        (a) => !a.closest("#sde-autoapply-popover") && cleanText(a).length > 8
      );
      if (companyLinks.length > 0) {
        const rows = [];
        for (const a of companyLinks) {
          let row = a;
          if (a.parentElement && a.parentElement !== sec && cleanText(a.parentElement).length < 900) {
            const otherLinks = a.parentElement.querySelectorAll("a[href*='/company/']");
            if (otherLinks.length === 1) row = a.parentElement;
          }
          if (!rows.includes(row)) rows.push(row);
        }
        topItems = rows;
      }
    }

    if (!topItems.length) {
      const candidateBlocks = Array.from(sec.querySelectorAll("div, li")).filter((el) => {
        if (el.closest("#sde-autoapply-popover")) return false;
        const txt = cleanText(el);
        if (txt.length < 15 || txt.length > 900) return false;
        return /\b(19|20)\d{2}\b|present|\b\d+\s*(yrs?|mos?)\b/i.test(txt);
      });
      topItems = candidateBlocks.filter(
        (el) => !candidateBlocks.some((other) => other !== el && other.contains(el))
      );
    }

    if (!topItems.length) return [];

    const experiences = [];
    const seen = new Set();

    for (const item of topItems) {
      const nestedList = item.querySelector("ul");
      const nestedRoles = nestedList
        ? Array.from(nestedList.children).filter((el) => el.tagName === "LI" && getItemTextLines(el).length > 0)
        : [];

      // Grouped multi-role company entry
      if (nestedRoles.length > 1) {
        const companyHeader = item.querySelector("a span[aria-hidden='true'], div.t-bold span[aria-hidden='true'], a, div.t-bold");
        const companyName = cleanText(companyHeader).split("·")[0].trim();

        for (const sub of nestedRoles) {
          const spans = getItemTextLines(sub);
          if (!spans.length) continue;

          const title = spans[0] || "";
          const duration = spans.find((s) => /\b(19|20)\d{2}\b|present|mos?|yrs?/i.test(s)) || "";
          const descEl = sub.querySelector(".inline-show-more-text, .pv-shared-text-with-see-more");
          const description = descEl ? getVisibleSpanText(descEl) : spans.slice(3).join(" ");
          const key = `${title}|${companyName}|${duration}`;
          if (title && !seen.has(key)) {
            seen.add(key);
            experiences.push({
              title,
              company: companyName,
              duration,
              description: description.slice(0, 600),
              is_current: /present/i.test(duration)
            });
          }
        }
        continue;
      }

      // Single-role experience entry
      const spans = getItemTextLines(item);
      if (!spans.length) continue;

      const title = spans[0] || "";
      const companyRaw = spans[1] || "";
      const company = companyRaw.split("·")[0].trim();
      const duration = spans.find((s) => /\b(19|20)\d{2}\b|present|mos?|yrs?/i.test(s)) || "";
      const descEl = item.querySelector(".inline-show-more-text, .pv-shared-text-with-see-more");
      let description = descEl ? getVisibleSpanText(descEl) : "";
      if (!description) {
        description = spans
          .filter(
            (s) =>
              s !== title &&
              s !== companyRaw &&
              s !== duration &&
              s.length > 35 &&
              !/\+\d+\s+skills/i.test(s)
          )
          .join(" ");
      }

      const key = `${title}|${company}|${duration}`;
      if (title && !seen.has(key)) {
        seen.add(key);
        experiences.push({
          title,
          company,
          duration,
          description: description.slice(0, 600),
          is_current: /present/i.test(duration)
        });
      }
    }

    return experiences.slice(0, 10);
  }

  function extractFeaturedSection() {
    const sec = findProfileSection("featured", /^featured(\b|\s*\()/i);
    if (!sec) return [];
    const items = Array.from(sec.querySelectorAll("li, div.artdeco-carousel__item, a[href*='/pulse/'], a[href*='/feed/update/']"));
    const featured = [];
    const seen = new Set();
    for (const item of items) {
      const txt = cleanText(item).slice(0, 400);
      if (txt.length < 20) continue;
      const fp = txt.slice(0, 80);
      if (seen.has(fp)) continue;
      seen.add(fp);
      featured.push({ text: txt, is_repost: false, type: "featured_post" });
      if (featured.length >= 4) break;
    }
    return featured;
  }

  function extractActivitySection() {
    const sec = findProfileSection("content_collections", /^activity(\b|\s*\()/i) ||
      findProfileSection("recent-activity", /^activity(\b|\s*\()/i);
    if (!sec) return [];

    const items = Array.from(
      sec.querySelectorAll("li.profile-creator-shared-feed-update__mini-container, div.feed-shared-update-v2, ul > li")
    );
    const activities = [];
    const seen = new Set();

    for (const item of items) {
      const fullTxt = cleanText(item);
      if (fullTxt.length < 30) continue;
      const headerEl = item.querySelector(".update-components-header, .feed-shared-actor__sub-description");
      const isRepost = /reposted/i.test(cleanText(headerEl) || fullTxt.slice(0, 120));

      const bodyEl = item.querySelector(
        ".feed-shared-update-v2__description, .update-components-text, .inline-show-more-text"
      );
      const text = (bodyEl ? getVisibleSpanText(bodyEl) : fullTxt).slice(0, 500);
      if (text.length < 25) continue;

      const fp = text.slice(0, 100);
      if (seen.has(fp)) continue;
      seen.add(fp);

      activities.push({
        text,
        is_repost: isRepost,
        type: isRepost ? "repost" : "original_post"
      });
      if (activities.length >= 6) break;
    }

    return activities;
  }

  function extractEducationSection() {
    const sec = findProfileSection("education", /^education(\b|\s*\()/i);
    if (!sec) return [];

    const items = Array.from(sec.querySelectorAll("ul > li, div[role='listitem'], div[data-view-name='profile-component-entity']"));
    const education = [];
    const seen = new Set();

    for (const item of items) {
      const spans = getItemTextLines(item);
      if (!spans.length) continue;

      const school = spans[0] || "";
      const degree = spans[1] && !/\b(19|20)\d{2}\b/.test(spans[1]) ? spans[1] : "";
      const dates = spans.find((s) => /\b(19|20)\d{2}\b/.test(s)) || "";
      const key = `${school}|${degree}`;
      if (school && !seen.has(key)) {
        seen.add(key);
        education.push({ school, degree, dates });
      }
      if (education.length >= 4) break;
    }

    return education;
  }

  function extractSkillsSection() {
    const sec = findProfileSection("skills", /^skills(\b|\s*\()/i);
    if (!sec) return [];

    const items = Array.from(sec.querySelectorAll("ul > li, div[role='listitem'], div[data-view-name='profile-component-entity']"));
    const skills = [];
    const seen = new Set();

    for (const item of items) {
      const lines = getItemTextLines(item);
      const skill = lines[0] || "";
      if (!skill || /endorsement|show all/i.test(skill) || skill.length > 60) continue;
      if (!seen.has(skill.toLowerCase())) {
        seen.add(skill.toLowerCase());
        skills.push(skill);
      }
      if (skills.length >= 15) break;
    }

    return skills;
  }

  function getMainCleanLines() {
    const rootEl = document.querySelector("main") || document.body;
    if (!rootEl) return [];

    // Collect text from visible blocks inside main, skipping sidebar/ads/extension UI
    const blocks = [];
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (
          node.id === "sde-autoapply-popover" ||
          node.tagName === "ASIDE" ||
          node.tagName === "NAV" ||
          node.tagName === "FOOTER" ||
          node.tagName === "SCRIPT" ||
          node.tagName === "STYLE"
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        const cls = typeof node.className === "string" ? node.className : "";
        if (cls.includes("visually-hidden")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    // Simpler & exact: use innerText on top-level non-aside sections/cards inside main
    const topCards = Array.from(rootEl.children).filter(
      (el) =>
        el.id !== "sde-autoapply-popover" &&
        el.tagName !== "ASIDE" &&
        el.tagName !== "NAV" &&
        el.tagName !== "FOOTER"
    );
    const sourceText =
      topCards.length > 0
        ? topCards.map((c) => c.innerText || "").join("\n")
        : rootEl.innerText || "";

    const rawLines = sourceText
      .split(/\n+/)
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);

    // Deduplicate consecutive identical lines (screen-reader / aria-hidden duplicates)
    for (const line of rawLines) {
      if (blocks[blocks.length - 1] !== line) {
        blocks.push(line);
      }
    }
    return blocks;
  }

  function parseSectionsFromLines(lines) {
    const knownHeadings = [
      { key: "highlights", re: /^highlights$/i },
      { key: "about", re: /^about$/i },
      { key: "featured", re: /^featured$/i },
      { key: "activity", re: /^activity$/i },
      { key: "experience", re: /^experience$/i },
      { key: "education", re: /^education$/i },
      { key: "licenses", re: /^licenses\s*&\s*certifications(\s*\(\d+\))?$/i },
      { key: "skills", re: /^skills(\s*\(\d+\))?$/i },
      { key: "recommendations", re: /^recommendations(\s*\(\d+\))?$/i },
      { key: "honors", re: /^honors\s*&\s*awards(\s*\(\d+\))?$/i },
      { key: "languages", re: /^languages(\s*\(\d+\))?$/i },
      { key: "interests", re: /^interests$/i },
      { key: "stop", re: /^(people similar to|people also viewed|more profiles for you|explore premium profiles)/i }
    ];

    const sections = { header: [] };
    let currentKey = "header";

    for (const line of lines) {
      let matchedKey = null;
      for (const h of knownHeadings) {
        if (h.re.test(line)) {
          matchedKey = h.key;
          break;
        }
      }
      if (matchedKey === "stop") {
        // Skip recommendation carousel lines until next real profile heading
        currentKey = "_skip";
        continue;
      }
      if (matchedKey) {
        currentKey = matchedKey;
        if (!sections[currentKey]) sections[currentKey] = [];
        continue;
      }
      if (currentKey !== "_skip") {
        if (!sections[currentKey]) sections[currentKey] = [];
        sections[currentKey].push(line);
      }
    }
    return sections;
  }

  function parseExperiencesFromTextLines(lines) {
    if (!lines || !lines.length) return [];
    const cleaned = lines.filter(
      (l) => !/^(show all.*|see more|\.\.\.\s*more|present|hybrid|on-site|remote)$/i.test(l)
    );
    const dateRe = /\b(19|20)\d{2}\b|\b\d+\s*(yrs?|mos?)\b|-\s*present/i;
    const experiences = [];
    let buffer = [];

    for (const line of cleaned) {
      buffer.push(line);
      if (dateRe.test(line) && buffer.length >= 2) {
        const title = buffer[0] || "";
        const companyLine = buffer.length >= 3 ? buffer[1] : "";
        const company = companyLine.split("·")[0].trim();
        experiences.push({
          title,
          company,
          duration: line,
          description: "",
          is_current: /present/i.test(line)
        });
        buffer = [];
      } else if (buffer.length >= 4 && !dateRe.test(line)) {
        // Attach description to previous experience if one exists
        if (experiences.length > 0 && line.length > 25) {
          const prev = experiences[experiences.length - 1];
          prev.description = prev.description ? `${prev.description} ${line}` : line;
        }
        buffer = [];
      }
    }
    return experiences.slice(0, 10);
  }

  function parseEducationFromTextLines(lines) {
    if (!lines || !lines.length) return [];
    const cleaned = lines.filter((l) => !/^(show all.*|see more)$/i.test(l));
    const education = [];
    for (let i = 0; i < cleaned.length && education.length < 4; i += 2) {
      const school = cleaned[i] || "";
      const next = cleaned[i + 1] || "";
      if (school) {
        education.push({
          school,
          degree: /\b(19|20)\d{2}\b/.test(next) ? "" : next,
          dates: /\b(19|20)\d{2}\b/.test(next) ? next : ""
        });
      }
    }
    return education;
  }

  async function extractLinkedInProfile(profileUrl, token) {
    await waitForProfileHeader(profileUrl, token);
    if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
      return null;
    }

    await ensureLazySectionsLoaded(profileUrl, token);
    if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
      return null;
    }

    await expandInlineSeeMore(findProfileSection("about", /^about(\b|\s*\()/i));
    await expandInlineSeeMore(findProfileSection("experience", /^experience(\s*\(\d+\))?$/i));

    const header = extractHeaderInfo(profileUrl);
    let about = extractAboutSection();
    let experiences = extractExperienceSection();
    const featured = extractFeaturedSection();
    let activities = [...extractActivitySection(), ...featured].slice(0, 8);
    let education = extractEducationSection();
    let skills = extractSkillsSection();

    const mainLines = getMainCleanLines();
    const textSections = parseSectionsFromLines(mainLines);
    const fullProfileText = Object.entries(textSections)
      .filter(([k, v]) => k !== "stop" && k !== "_skip" && Array.isArray(v) && v.length > 0)
      .map(([k, v]) => (k === "header" ? v.join("\n") : `${k.toUpperCase()}:\n${v.join("\n")}`))
      .join("\n\n")
      .slice(0, 7500);
    if (!header.location && textSections.header?.length) {
      const locLine = textSections.header.find(
        (l) =>
          l.length > 2 &&
          l.length < 80 &&
          !/^(·|contact info|message|pending|connect|follow|more|\d+\s+followers|\d+\+? connections)/i.test(l) &&
          (/,/.test(l) || /\b(india|bengaluru|bangalore|karnataka|delhi|mumbai|hyderabad|pune|chennai|usa|uk|canada|remote)\b/i.test(l))
      );
      if (locLine) header.location = locLine;
    }
    if (!about && textSections.about?.length) {
      about = textSections.about.join(" ").slice(0, 2500);
    }
    if (!experiences.length && textSections.experience?.length) {
      experiences = parseExperiencesFromTextLines(textSections.experience);
    }
    if (!education.length && textSections.education?.length) {
      education = parseEducationFromTextLines(textSections.education);
    }
    if (!skills.length && textSections.skills?.length) {
      skills = textSections.skills
        .filter((s) => s.length < 55 && !/^(show all|.* at .*|\d+\s+endorsement)/i.test(s))
        .slice(0, 15);
    }
    if (!activities.length && textSections.activity?.length) {
      const actText = textSections.activity
        .filter((l) => !/^(show all|\d+\s+followers|.*has no recent posts|recent posts .* will be displayed)/i.test(l))
        .join(" ")
        .trim();
      if (actText.length > 25) {
        activities = [{ text: actText.slice(0, 500), is_repost: false, type: "original_post" }];
      }
    }

    if (header.hiring_callout) {
      activities.unshift({ text: header.hiring_callout, is_repost: false, type: "hiring_callout" });
    }

    const currentExp = experiences.find((e) => e.is_current) || experiences[0];
    if (currentExp) {
      if (!header.current_designation) header.current_designation = currentExp.title || "";
      if (!header.current_company) header.current_company = currentExp.company || "";
    }

    return {
      ...header,
      about,
      experiences,
      activities,
      education,
      skills,
      full_profile_text: fullProfileText
    };
  }

  const EXCLUDED_PROFILE_CONTAINERS = [
    ".pvs-sticky-header-profile-card",
    ".pv-top-card-sticky-header",
    "aside",
    ".scaffold-layout__aside",
    "[data-view-name*='similar']",
    "[data-view-name*='browsemap']",
    "[data-view-name*='recommendation']",
    ".msg-overlay-list-bubble",
    ".msg-convo-wrapper",
    "#msg-overlay",
    "#sde-autoapply-popover"
  ].join(", ");

  function isElementVisible(el) {
    if (!el || el.closest("#sde-autoapply-popover")) return false;
    if (el.closest("[aria-hidden='true'], [hidden]")) return false;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function extractSlugFromProfileUrl(profileUrl) {
    const m = String(profileUrl || "").match(/\/in\/([^/?#]+)/i);
    return m ? m[1].toLowerCase() : "";
  }

  function triggerSafeClick(el) {
    if (!el) return;
    el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    el.click();
  }

  function getValidatedPrimaryProfileHeader(profileUrl, expectedName = "") {
    const targetSlug = extractSlugFromProfileUrl(profileUrl);
    const main = document.querySelector("main") || document.body;
    const nameEl = findProfileNameElement();

    if (!nameEl || nameEl.closest(EXCLUDED_PROFILE_CONTAINERS)) {
      logConnectError({
        url: profileUrl,
        expected: "Primary profile h1/h2 inside main",
        found: Boolean(nameEl),
        visible: nameEl ? isElementVisible(nameEl) : false,
        detail: "Name element missing or inside excluded container"
      });
      return { ok: false, reason: "header_not_found", message: "Primary profile header not found." };
    }

    const displayedName = cleanText(nameEl);
    if (!displayedName) {
      return { ok: false, reason: "empty_name", message: "Displayed profile name is empty." };
    }

    if (expectedName) {
      const expFirst = expectedName.trim().toLowerCase().split(/\s+/)[0];
      const dispLower = displayedName.toLowerCase();
      if (expFirst && !dispLower.includes(expFirst)) {
        logConnectError({
          url: profileUrl,
          expected: `Profile name matching "${expectedName}"`,
          found: true,
          visible: isElementVisible(nameEl),
          detail: `Displayed "${displayedName}" did not match`
        });
        return { ok: false, reason: "identity_mismatch", message: "Displayed profile name does not match extracted profile." };
      }
    }

    // Walk up from nameEl inside main to find the closest card/section containing both the name and primary action controls
    let bestCard = null;
    let firstCard = null;
    let fallbackActionContainer = null;
    let cur = nameEl.parentElement;
    while (cur && cur !== main && cur !== document.body) {
      if (cur.closest(EXCLUDED_PROFILE_CONTAINERS)) break;
      const hasPrimaryActions = Array.from(cur.querySelectorAll("button, a")).some((b) => {
        if (!isElementVisible(b)) return false;
        const txt = cleanText(b);
        const aria = b.getAttribute("aria-label") || "";
        return (
          /^(Connect|Follow|Message|Pending|More)$/i.test(txt) ||
          /^(Invite .+ to connect|Connect with .+|More actions|Pending|Message )/i.test(aria)
        );
      });
      const isCard = cur.matches?.("section, div[data-view-name='profile-card'], div.artdeco-card");
      if (isCard) {
        if (!firstCard) firstCard = cur;
        if (hasPrimaryActions) {
          bestCard = cur;
          break;
        }
      } else if (hasPrimaryActions && !fallbackActionContainer && cur.querySelectorAll("h1").length <= 1) {
        fallbackActionContainer = cur;
      }
      cur = cur.parentElement;
    }

    const topCard = bestCard || fallbackActionContainer || firstCard;
    if (!topCard || topCard.closest(EXCLUDED_PROFILE_CONTAINERS)) {
      logConnectError({
        url: profileUrl,
        expected: "Primary profile card container",
        found: Boolean(topCard),
        visible: topCard ? isElementVisible(topCard) : false
      });
      return { ok: false, reason: "header_not_found", message: "Primary profile card container not found." };
    }

    // Validate profile links inside topCard don't exclusively belong to a different /in/ slug
    if (targetSlug) {
      const profileLinks = Array.from(topCard.querySelectorAll("a[href*='/in/']"))
        .map((a) => extractSlugFromProfileUrl(a.getAttribute("href") || ""))
        .filter(Boolean);
      if (profileLinks.length > 0 && !profileLinks.includes(targetSlug)) {
        logConnectError({
          url: profileUrl,
          expected: `Profile link containing /in/${targetSlug}/`,
          found: true,
          visible: true,
          detail: `Found mismatched slugs: ${profileLinks.join(", ")}`
        });
        return { ok: false, reason: "identity_mismatch", message: "Primary header links do not match current profile URL." };
      }
    }

    logConnect("PROFILE", `Primary profile identified: "${displayedName}" (/in/${targetSlug}/)`);
    logConnect("PROFILE", `Profile identity validated against URL`);
    return { ok: true, topCard, displayedName, slug: targetSlug };
  }

  function waitForDomCondition(predicate, timeoutMs = 4000, rootEl = document.body, expectedUrl = "", token = 0) {
    return new Promise((resolve) => {
      const checkStale = () =>
        (token && connectState.token !== token) ||
        (expectedUrl && getCanonicalProfileUrl() !== expectedUrl);

      if (checkStale()) {
        resolve(null);
        return;
      }
      const initial = predicate();
      if (initial) {
        resolve(initial);
        return;
      }

      let settled = false;
      let pollTimer = null;
      const done = (val) => {
        if (settled) return;
        settled = true;
        observer.disconnect();
        clearTimeout(timer);
        if (pollTimer) clearInterval(pollTimer);
        resolve(val);
      };

      const observer = new MutationObserver(() => {
        if (checkStale()) {
          done(null);
          return;
        }
        const res = predicate();
        if (res) done(res);
      });

      observer.observe(rootEl || document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "aria-hidden", "aria-expanded", "disabled", "aria-disabled"]
      });

      pollTimer = setInterval(() => {
        if (checkStale()) {
          done(null);
          return;
        }
        const res = predicate();
        if (res) done(res);
      }, 150);

      const timer = setTimeout(() => {
        if (checkStale()) {
          done(null);
          return;
        }
        done(predicate() || null);
      }, timeoutMs);
    });
  }

  function detectProfileRelationshipState(topCard) {
    if (!topCard) return "unknown";
    const buttons = Array.from(topCard.querySelectorAll("button, a")).filter(isElementVisible);
    const hasPending = buttons.some((b) => {
      const txt = cleanText(b);
      const aria = b.getAttribute("aria-label") || "";
      return /^Pending$/i.test(txt) || /^(Pending|Withdraw)/i.test(aria);
    });
    if (hasPending) return "pending";

    const distBadge = topCard.querySelector("span.dist-value");
    if (distBadge && /\b1st\b/i.test(cleanText(distBadge))) {
      return "connected";
    }
    return "unknown";
  }

  function findScopedDropdownForMoreButton(moreBtn, topCard) {
    const controlsId = moreBtn?.getAttribute("aria-controls");
    if (controlsId) {
      const controlled = document.getElementById(controlsId);
      if (controlled && isElementVisible(controlled)) return controlled;
    }

    const dropdownRoot = moreBtn?.closest(".artdeco-dropdown");
    if (dropdownRoot) {
      const localMenu = dropdownRoot.querySelector(
        ".artdeco-dropdown__content--is-open, div[role='menu'], ul[role='menu'], .artdeco-dropdown__content"
      );
      if (localMenu && isElementVisible(localMenu)) return localMenu;
    }

    const candidateMenus = Array.from(
      document.querySelectorAll(
        ".artdeco-dropdown__content--is-open, .artdeco-dropdown__content, div[role='menu'], ul[role='menu'], div[role='listbox'], div[data-testid*='popover']"
      )
    ).filter((m) => {
      if (!isElementVisible(m)) return false;
      if (m.closest(EXCLUDED_PROFILE_CONTAINERS)) return false;
      if (topCard && topCard.contains(m)) return true;
      const txt = cleanText(m);
      return /send profile in a message|save to pdf|remove connection|report|block/i.test(txt);
    });

    return candidateMenus[0] || null;
  }

  async function locateAndClickConnect(topCard, profileUrl, token) {
    setConnectWorkflowState(CONNECT_STATES.LOCATING_CONNECT, "Inspecting primary profile header");
    logConnect("CONNECT", "Inspecting primary profile header");

    const rel = detectProfileRelationshipState(topCard);
    if (rel === "pending") {
      return { ok: false, reason: "pending", message: "Invitation already pending." };
    }
    if (rel === "connected") {
      return { ok: false, reason: "connected", message: "Already connected (1st degree)." };
    }

    const topButtons = Array.from(topCard.querySelectorAll("button, a")).filter(isElementVisible);
    const btnSummary = topButtons
      .map((b) => cleanText(b) || b.getAttribute("aria-label") || "")
      .filter(Boolean)
      .slice(0, 8)
      .join(" | ");
    logConnect("CONNECT", `Header controls: [${btnSummary}]`);

    // Layout A: Direct Connect button in primary profile header (never confuse with Follow)
    const directConnectBtn = topButtons.find((b) => {
      const txt = cleanText(b);
      const aria = b.getAttribute("aria-label") || "";
      if (/^Follow$/i.test(txt) || /^Follow /i.test(aria)) return false;
      return /^Connect$/i.test(txt) || /^(Invite .+ to connect|Connect with .+)/i.test(aria);
    });

    if (directConnectBtn) {
      const aria = directConnectBtn.getAttribute("aria-label") || "";
      const txt = cleanText(directConnectBtn);
      logConnect("CONNECT", `Direct Connect detected (text="${txt}", aria="${aria}")`);
      if (directConnectBtn.disabled || directConnectBtn.getAttribute("aria-disabled") === "true") {
        logConnectError({
          url: profileUrl,
          expected: "Enabled Connect button",
          found: true,
          visible: true,
          detail: "Connect button is disabled"
        });
        return { ok: false, reason: "disabled", message: "Connect button is disabled." };
      }
      triggerSafeClick(directConnectBtn);
      return { ok: true, layout: "A" };
    }

    // Layout B: More (...) menu -> Connect
    const moreBtn =
      topButtons.find((b) => {
        const txt = cleanText(b);
        const aria = b.getAttribute("aria-label") || "";
        return /^More(\s+(actions|options))?$/i.test(txt) || /^More(\s+(actions|options))?/i.test(aria);
      }) ||
      topButtons.find((b) => {
        const hasPopup = b.getAttribute("aria-haspopup");
        const isTrigger = b.classList.contains("artdeco-dropdown__trigger");
        const hasOverflowIcon = Boolean(b.querySelector("svg[id*='overflow'], use[href*='overflow'], [data-test-icon*='overflow']"));
        return (hasPopup === "menu" || hasPopup === "true" || isTrigger || hasOverflowIcon) && !/message|follow|connect/i.test(cleanText(b));
      });

    if (!moreBtn) {
      logConnectError({
        url: profileUrl,
        expected: "Connect or More button in primary profile header",
        found: false,
        visible: false
      });
      return { ok: false, reason: "no_connect", message: "Connect button not found on primary profile header." };
    }

    logConnect("CONNECT", "More menu detected in primary profile header");
    triggerSafeClick(moreBtn);

    const menu = await waitForDomCondition(
      () => findScopedDropdownForMoreButton(moreBtn, topCard),
      4000,
      document.body,
      profileUrl,
      token
    );

    if (!menu || connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
      logConnectError({
        url: profileUrl,
        expected: "Visible More dropdown menu",
        found: Boolean(menu),
        visible: menu ? isElementVisible(menu) : false,
        timedOut: !menu
      });
      return { ok: false, reason: "cancelled_or_timeout", message: "More menu did not open." };
    }

    setConnectWorkflowState(CONNECT_STATES.CONNECT_MENU_OPEN, "More menu visible");

    const menuItems = Array.from(
      menu.querySelectorAll("[role='button'], [role='menuitem'], button, a, .artdeco-dropdown__item, li")
    ).filter(isElementVisible);

    const connectItem = menuItems.find((item) => {
      const txt = cleanText(item);
      const aria = item.getAttribute("aria-label") || "";
      return /^Connect$/i.test(txt) || /^(Invite .+ to connect|Connect with .+)/i.test(aria);
    });

    if (!connectItem) {
      const hasRemoveConn = menuItems.some((item) => /remove connection/i.test(cleanText(item)));
      triggerSafeClick(moreBtn); // close dropdown cleanly
      if (hasRemoveConn) {
        return { ok: false, reason: "connected", message: "Already connected (1st degree)." };
      }
      logConnectError({
        url: profileUrl,
        expected: "Connect option inside More dropdown",
        found: false,
        visible: false
      });
      return { ok: false, reason: "no_connect", message: "Connect option unavailable in More menu." };
    }

    logConnect("CONNECT", "Connect option located inside More menu");
    triggerSafeClick(connectItem);
    return { ok: true, layout: "B" };
  }

  function checkSecurityOrLimitGate(container) {
    if (!container) return { blocked: false };
    const txt = cleanText(container);
    if (container.querySelector("input[type='email']") || /how do you know/i.test(txt)) {
      return { blocked: true, reason: "email_required", message: "LinkedIn requires recipient email to connect." };
    }
    if (/weekly invitation limit|reached the monthly limit|security verification|quick security check|captcha/i.test(txt)) {
      return {
        blocked: true,
        reason: "limit_or_security",
        message: "LinkedIn limit or security check detected. Automation halted."
      };
    }
    return { blocked: false };
  }

  const NOTE_FIELD_SELECTOR =
    "textarea[name='message'], textarea#custom-message, textarea, [contenteditable='true'], [contenteditable='plaintext-only'], div[role='textbox'], input[type='text']";
  const DIALOG_ANCESTOR_SELECTOR = "div[role='dialog'], div.artdeco-modal, dialog[open], [aria-modal='true']";

  // Finds the note field in a root, descending into open shadow roots when nothing is in the light DOM.
  function queryNoteField(root) {
    if (!root) return null;
    const direct = Array.from(root.querySelectorAll(NOTE_FIELD_SELECTOR)).find((e) => !e.closest("#sde-autoapply-popover"));
    if (direct) return direct;
    for (const host of root.querySelectorAll("*")) {
      if (host.shadowRoot) {
        const found = queryNoteField(host.shadowRoot);
        if (found) return found;
      }
    }
    return null;
  }

  function readNoteField(el) {
    if (!el) return "";
    if (typeof el.value === "string") return el.value;
    return (el.innerText || el.textContent || "").replace(/\u200b/g, "");
  }

  const normNoteText = (t) => String(t || "").replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
  const sameNoteText = (a, b) => normNoteText(a) === normNoteText(b);

  function placeCaretIn(el) {
    el.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // Writes into a textarea/input, or a ProseMirror/TipTap contenteditable (LinkedIn's note editor:
  // div[contenteditable][role=textbox].ProseMirror > p). ProseMirror owns the DOM, so we go through
  // editing commands/paste first and only touch the inner <p> as a last resort (never the editor root).
  function writeNoteField(el, text) {
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      el.focus();
      setNativeValue(el, text);
      return "native";
    }

    placeCaretIn(el);
    try {
      document.execCommand("insertText", false, text);
    } catch {
      // ignore
    }
    if (sameNoteText(readNoteField(el), text)) return "execCommand";

    try {
      placeCaretIn(el);
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    } catch {
      // ignore
    }
    if (sameNoteText(readNoteField(el), text)) return "paste";

    let para = el.querySelector("p");
    if (!para) {
      para = document.createElement("p");
      el.appendChild(para);
    }
    para.textContent = text;
    try {
      el.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, inputType: "insertText", data: text }));
    } catch {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return "paragraph";
  }

  function describeDialogFields(root) {
    if (!root) return "none";
    const items = Array.from(root.querySelectorAll("textarea, input, [contenteditable], [role='textbox'], iframe"))
      .slice(0, 8)
      .map((e) => {
        const r = e.getBoundingClientRect();
        return `${e.tagName.toLowerCase()}[type=${e.getAttribute("type") || ""},role=${e.getAttribute("role") || ""},ce=${e.getAttribute("contenteditable") || ""},ph=${(e.getAttribute("placeholder") || e.getAttribute("data-placeholder") || "").slice(0, 30)},aria=${(e.getAttribute("aria-label") || "").slice(0, 30)},size=${Math.round(r.width)}x${Math.round(r.height)}]`;
      });
    const shadowHosts = Array.from(root.querySelectorAll("*")).filter((e) => e.shadowRoot).length;
    return `${items.join(";") || "no-fields"} shadowHosts=${shadowHosts}`;
  }

  function findConnectionDialog() {
    const dialogs = Array.from(
      document.querySelectorAll("#artdeco-modal-outlet div[role='dialog'], div[role='dialog'], div.artdeco-modal, dialog[open], [aria-modal='true']")
    ).filter((d) => {
      if (!d || d.closest("#sde-autoapply-popover")) return false;
      const st = getComputedStyle(d);
      return st.display !== "none" && st.visibility !== "hidden";
    });
    const withTextarea = dialogs.find((d) =>
      Boolean(d.querySelector(NOTE_FIELD_SELECTOR))
    );
    if (withTextarea) return withTextarea;
    return (
      dialogs.find((d) => {
        const txt = cleanText(d);
        return (
          Boolean(d.querySelector(NOTE_FIELD_SELECTOR)) ||
          Boolean(findModalButtonAnyState(d, /add\s*a\s*note/i)) ||
          Boolean(findModalButtonAnyState(d, /^Send( now| invitation| without a note)?$/i)) ||
          /add a note|invitation|how do you know|weekly invitation limit|monthly limit/i.test(txt)
        );
      }) || null
    );
  }

  function readDialogCharacterLimit(modal, textarea) {
    const attrMax = Number(textarea?.getAttribute("maxlength") || textarea?.maxLength || 0);
    const counterText = cleanText(modal);
    const match = counterText.match(/\b\d+\s*\/\s*(\d{2,3})\b/);
    const visibleMax = match ? Number(match[1]) : 0;
    if (attrMax > 0 && visibleMax > 0) return Math.min(attrMax, visibleMax);
    return attrMax || visibleMax || 300;
  }

  function readDialogCounterCount(modal) {
    const candidates = Array.from(modal.querySelectorAll("span, div, p")).filter((el) => {
      if (el.children.length > 2) return false;
      return /^\s*\d+\s*\/\s*\d{2,3}\s*$/.test(cleanText(el));
    });
    if (!candidates.length) return null;
    const m = cleanText(candidates[0]).match(/(\d+)\s*\/\s*(\d{2,3})/);
    return m ? { current: Number(m[1]), max: Number(m[2]) } : null;
  }

  async function prepareConnectionNoteDialog(note, profileUrl, token) {
    let modal = await waitForDomCondition(findConnectionDialog, 5000, document.body, profileUrl, token);
    if (!modal) {
      logConnectError({
        url: profileUrl,
        expected: "Connection invitation dialog",
        found: false,
        visible: false,
        timedOut: true
      });
      return { ok: false, reason: "no_dialog", message: "Connection dialog did not appear." };
    }
    if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
      return { ok: false, reason: "cancelled", message: "Cancelled due to navigation." };
    }

    setConnectWorkflowState(CONNECT_STATES.INVITATION_DIALOG_OPEN, "Dialog detected");
    logConnect("INVITATION", "Dialog detected");

    const gate = checkSecurityOrLimitGate(modal);
    if (gate.blocked) {
      if (gate.reason === "limit_or_security") {
        connectSettings.autoAnalyze = false;
        connectSettings.autoPrepare = false;
        saveConnectSettings();
      }
      logConnectError({
        url: profileUrl,
        expected: "Normal invitation dialog",
        found: true,
        visible: true,
        detail: gate.message
      });
      return { ok: false, reason: gate.reason, message: gate.message };
    }

    const isTextareaUsable = (ta) => {
      if (!ta || ta.closest("#sde-autoapply-popover")) return false;
      const st = getComputedStyle(ta);
      return st.display !== "none" && st.visibility !== "hidden" && !ta.disabled && !ta.readOnly;
    };

    let textarea = queryNoteField(modal);
    if (!isTextareaUsable(textarea)) {
      const addNoteBtn =
        modal.querySelector("button[aria-label*='Add a note' i], a[aria-label*='Add a note' i]") ||
        Array.from(modal.querySelectorAll("button, a, [role='button']")).find((b) => {
          if (!isElementVisible(b)) return false;
          const txt = cleanText(b);
          const aria = b.getAttribute("aria-label") || "";
          return /add\s*a\s*note/i.test(txt) || /add\s*a\s*note/i.test(aria);
        });

      if (!addNoteBtn || !isElementVisible(addNoteBtn) || addNoteBtn.disabled) {
        logConnectError({
          url: profileUrl,
          expected: "Add a note button",
          found: Boolean(addNoteBtn),
          visible: addNoteBtn ? isElementVisible(addNoteBtn) : false
        });
        return {
          ok: false,
          reason: "note_unavailable",
          message: "Add a note option unavailable or restricted. Stopped without sending."
        };
      }

      const btnInfo = `<${addNoteBtn.tagName.toLowerCase()}> text="${cleanText(addNoteBtn)}" aria="${addNoteBtn.getAttribute("aria-label") || ""}"`;
      logConnect("INVITATION", `Add a note selected (${btnInfo})`);
      await sleep(120);
      triggerSafeClick(addNoteBtn);

      const findNoteTextarea = () => {
        const liveModal = findConnectionDialog() || modal;
        let ta = queryNoteField(liveModal);
        if (!ta) {
          // document-wide fallback (incl. shadow roots): only accept fields that look like the invite note editor
          const cand = queryNoteField(document);
          if (
            cand &&
            (cand.tagName === "TEXTAREA" ||
              cand.closest(DIALOG_ANCESTOR_SELECTOR) ||
              /note|message|know each other/i.test(`${cand.getAttribute("placeholder") || ""} ${cand.getAttribute("aria-label") || ""} ${cand.getAttribute("data-placeholder") || ""}`))
          ) {
            ta = cand;
          }
        }
        if (isTextareaUsable(ta)) {
          modal = ta.closest(DIALOG_ANCESTOR_SELECTOR) || liveModal;
          return ta;
        }
        return null;
      };

      textarea = await waitForDomCondition(findNoteTextarea, 1800, document.body, profileUrl, token);
      if (!textarea && addNoteBtn.isConnected && isElementVisible(addNoteBtn) && !queryNoteField(findConnectionDialog())) {
        logConnect("INVITATION", "Retrying Add a note click with pointer/mouse sequence");
        try {
          addNoteBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
          addNoteBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
          addNoteBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true }));
          addNoteBtn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
        } catch {
          // ignore
        }
        addNoteBtn.click();
        textarea = await waitForDomCondition(findNoteTextarea, 8000, document.body, profileUrl, token);
      }
    }

    if (!textarea) {
      const activeDlg = findConnectionDialog();
      const allTa = Array.from(document.querySelectorAll("textarea")).filter((t) => !t.closest("#sde-autoapply-popover")).length;
      const dlgBtns = activeDlg
        ? Array.from(activeDlg.querySelectorAll("button, a, [role='button']"))
            .map((b) => cleanText(b) || b.getAttribute("aria-label") || "")
            .filter(Boolean)
            .join(" | ")
        : "no-dialog";
      const anyTa = Array.from(document.querySelectorAll("textarea")).find((t) => !t.closest("#sde-autoapply-popover"));
      logConnectError({
        url: profileUrl,
        expected: "Note editor textarea",
        found: allTa > 0,
        visible: anyTa ? isTextareaUsable(anyTa) : false,
        timedOut: true,
        detail: `totalTextareas=${allTa}, fields=[${describeDialogFields(activeDlg)}], dialogButtons=[${dlgBtns}], path=${window.location.pathname}, tokenMatch=${connectState.token === token}, urlMatch=${getCanonicalProfileUrl() === profileUrl}`
      });
      try {
        console.warn("[SDEAutoApply] note dialog HTML:", (activeDlg?.outerHTML || "no-dialog").replace(/<svg[\s\S]*?<\/svg>/g, "<svg/>").slice(0, 3000));
      } catch {
        // ignore
      }
      return { ok: false, reason: "no_textarea", message: "Connection note textarea did not appear." };
    }
    if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
      return { ok: false, reason: "cancelled", message: "Cancelled due to navigation." };
    }

    setConnectWorkflowState(CONNECT_STATES.NOTE_EDITOR_OPEN, "Textarea detected");
    logConnect("INVITATION", "Textarea detected");

    let activeNote = note.trim();
    const dialogLimit = readDialogCharacterLimit(modal, textarea);
    if (activeNote.length > dialogLimit) {
      logConnect("LLM", `Note (${activeNote.length} chars) exceeds dialog limit (${dialogLimit}). Requesting regeneration...`);
      try {
        const regenPayload = {
          profile: connectState.profileData,
          previous_angle: connectState.result?.personalization_angle || "",
          previous_note: activeNote,
          max_length: dialogLimit
        };
        const regenResult = await bridgeCall("/generate-connect-note", regenPayload);
        if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
          return { ok: false, reason: "cancelled", message: "Cancelled due to navigation." };
        }
        const candidate = (regenResult?.connection_note || "").trim();
        if (!candidate || candidate.length > dialogLimit) {
          return {
            ok: false,
            reason: "over_limit",
            message: `Regenerated note (${candidate.length} chars) still exceeds ${dialogLimit}-char limit.`
          };
        }
        activeNote = candidate;
        connectState.result = regenResult;
        renderConnectResult(connectState.profileData, regenResult);
        logConnect("LLM", `Message length validated (${activeNote.length}/${dialogLimit} chars)`);
      } catch (err) {
        return {
          ok: false,
          reason: "regen_failed",
          message: `Message exceeds ${dialogLimit} chars and regeneration failed: ${err?.message || err}`
        };
      }
    }

    const writeMethod = writeNoteField(textarea, activeNote);
    logConnect("INVITATION", `Note written via ${writeMethod} into <${textarea.tagName.toLowerCase()}>`);
    await sleep(80);
    if (!sameNoteText(readNoteField(textarea), activeNote)) {
      try {
        textarea.focus();
        document.execCommand("selectAll", false, null);
        document.execCommand("insertText", false, activeNote);
      } catch {
        // ignore execCommand fallback error
      }
    }

    const verifiedInsert = await waitForDomCondition(
      () => (sameNoteText(readNoteField(textarea), activeNote) ? true : null),
      1500,
      modal,
      profileUrl,
      token
    );

    if (!verifiedInsert) {
      logConnectError({
        url: profileUrl,
        expected: "Textarea value matching generated note",
        found: true,
        visible: true,
        detail: `Actual length=${readNoteField(textarea).length}, expected=${activeNote.length}`
      });
      return { ok: false, reason: "verify_failed", message: "Failed to verify inserted note text." };
    }

    setConnectWorkflowState(CONNECT_STATES.MESSAGE_INSERTED, `${activeNote.length} chars`);
    logConnect("INVITATION", "Message inserted");

    const counterInfo = readDialogCounterCount(modal);
    if (counterInfo) {
      logConnect("INVITATION", `Character count verified (${counterInfo.current}/${counterInfo.max})`);
    } else {
      logConnect("INVITATION", `Character count verified (${activeNote.length}/${dialogLimit})`);
    }

    const findEnabledSend = () => {
      const liveModal = findConnectionDialog() || modal;
      const btn = findModalButtonAnyState(liveModal, /^Send( now| invitation)?$/i);
      if (!btn) return null;
      const st = getComputedStyle(btn);
      if (st.display === "none" || st.visibility === "hidden") return null;
      if (btn.disabled || btn.getAttribute("aria-disabled") === "true") return null;
      return btn;
    };

    let enabledSendBtn = await waitForDomCondition(findEnabledSend, 1200, document.body, profileUrl, token);
    if (!enabledSendBtn) {
      // Value is in the DOM but the framework didn't register it: re-insert via real editing commands.
      logConnect("INVITATION", "Send still disabled; re-inserting note via execCommand");
      try {
        textarea.focus();
        if (typeof textarea.select === "function") textarea.select();
        else document.execCommand("selectAll", false, null);
        document.execCommand("delete", false, null);
        document.execCommand("insertText", false, activeNote);
      } catch {
        // ignore
      }
      if (!sameNoteText(readNoteField(textarea), activeNote)) writeNoteField(textarea, activeNote);
      enabledSendBtn = await waitForDomCondition(findEnabledSend, 2500, document.body, profileUrl, token);
    }

    if (!enabledSendBtn) {
      const rawSend = findModalButtonAnyState(modal, /^Send( now| invitation)?$/i);
      logConnectError({
        url: profileUrl,
        expected: "Enabled Send button",
        found: Boolean(rawSend),
        visible: rawSend ? isElementVisible(rawSend) : false,
        timedOut: true,
        detail: rawSend?.disabled ? "Send button remained disabled" : "Send button missing"
      });
      return { ok: false, reason: "no_send_btn", message: "Send button did not become enabled after inserting note." };
    }

    return { ok: true, note: activeNote, limit: dialogLimit };
  }

  async function prepareConnectionWorkflow(noteText, profileUrl, token) {
    if (!noteText || connectState.isPreparing) return false;
    if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) return false;

    const history = getProfileHistory(profileUrl);
    if (history?.status === "pending" || history?.status === "connected") {
      setConnectWorkflowState(CONNECT_STATES.COMPLETED, history.status);
      setConnectStatus(
        history.status === "pending" ? "Invitation already pending." : "Already connected (1st degree).",
        "success"
      );
      return false;
    }

    connectState.isPreparing = true;
    setConnectButtonsDisabled(true);

    try {
      setConnectStatus("Locating Connect button...", "loading");
      const headerCheck = getValidatedPrimaryProfileHeader(
        profileUrl,
        connectState.profileData?.full_name || connectState.result?.recipient_name || ""
      );
      if (!headerCheck.ok) {
        setConnectWorkflowState(CONNECT_STATES.FAILED, headerCheck.message);
        setConnectStatus(`Failed: ${headerCheck.message}`, "error");
        return false;
      }

      const clickRes = await locateAndClickConnect(headerCheck.topCard, profileUrl, token);
      if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
        setConnectWorkflowState(CONNECT_STATES.CANCELLED, "Navigation changed");
        return false;
      }

      if (!clickRes.ok) {
        if (clickRes.reason === "pending" || clickRes.reason === "connected" || clickRes.reason === "no_connect") {
          saveProfileHistory(profileUrl, { status: clickRes.reason });
        }
        const isDone = clickRes.reason === "pending" || clickRes.reason === "connected";
        setConnectWorkflowState(isDone ? CONNECT_STATES.COMPLETED : CONNECT_STATES.FAILED, clickRes.message);
        setConnectStatus(isDone ? clickRes.message : `Failed: ${clickRes.message}`, isDone ? "success" : "error");
        return false;
      }

      setConnectStatus("Preparing connection note...", "loading");
      const dialogRes = await prepareConnectionNoteDialog(noteText, profileUrl, token);
      if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
        setConnectWorkflowState(CONNECT_STATES.CANCELLED, "Navigation changed");
        return false;
      }

      if (!dialogRes.ok) {
        setConnectWorkflowState(CONNECT_STATES.FAILED, dialogRes.message);
        setConnectStatus(`Failed: ${dialogRes.message}`, "error");
        return false;
      }

      const finalNote = dialogRes.note || noteText;
      const personName =
        headerCheck.displayedName ||
        connectState.profileData?.full_name ||
        connectState.result?.recipient_name ||
        "LinkedIn Member";

      if (connectSettings.autoSend) {
        logConnect("INVITATION", "Auto Connection ON — clicking Send automatically");
        connectState.isPreparing = false;
        const sentOk = await approveAndSendConnection(true, finalNote, personName);
        return sentOk;
      }

      saveProfileHistory(profileUrl, { status: "ready_for_review", note: finalNote, recipientName: personName });
      setConnectWorkflowState(CONNECT_STATES.AWAITING_USER_CONFIRMATION, "Awaiting user approval in popup");
      logConnect("INVITATION", "Awaiting manual confirmation");
      setConnectStatus("Ready for review — approve below to send.", "success");
      showConnectApprovalPrompt(personName, finalNote);
      return true;
    } catch (err) {
      if (connectState.token !== token) return false;
      const msg = err?.message || "Preparation failed.";
      setConnectWorkflowState(CONNECT_STATES.FAILED, msg);
      setConnectStatus(`Failed: ${msg}`, "error");
      logConnectError({ url: profileUrl, detail: msg });
      return false;
    } finally {
      if (connectState.token === token) {
        connectState.isPreparing = false;
        setConnectButtonsDisabled(connectState.isRunning);
      }
    }
  }

  async function pregenerateProfileEmail(profileData, profileUrl, token, role = "SDE / AI Engineer") {
    if (!profileData || !profileUrl || connectState.isPreparingEmail) return;
    if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) return;
    if (connectState.preparedEmail && connectState.preparedEmailRole === role) return;

    connectState.isPreparingEmail = true;
    try {
      const res = await bridgeCall("/send-profile-email", {
        profile: profileData,
        role,
        dry_run: true
      });
      if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) return;
      if (res?.email?.subject && res?.email?.plain_text && res?.email?.html_body) {
        connectState.preparedEmail = res.email;
        connectState.preparedEmailRole = role;
        saveProfileHistory(profileUrl, { preparedEmail: res.email, preparedEmailRole: role });
        if (quickMailOrb) {
          quickMailOrb.title = `Quick Mail: Email Ready (${res.email.subject})`;
        }
        log(`[MAIL] Pre-generated referral email in background (${res.email.subject})`);
      }
    } catch (err) {
      log(`[MAIL] Background email pre-generation skipped: ${err?.message || err}`);
    } finally {
      if (connectState.token === token) {
        connectState.isPreparingEmail = false;
      }
    }
  }

  async function runConnectAnalysis({ forceExtract = false, isRegenerate = false, autoPrepareAfter = false } = {}) {
    const profileUrl = getCanonicalProfileUrl();
    if (!profileUrl) {
      setConnectWorkflowState(CONNECT_STATES.IDLE);
      clearConnectUI("Open a LinkedIn profile (/in/...) to generate a personalized connection note.");
      return;
    }

    if (connectState.isRunning || connectState.isPreparing) return;

    const history = getProfileHistory(profileUrl);
    if (!forceExtract && !isRegenerate && (history?.status === "pending" || history?.status === "connected")) {
      connectState.profileUrl = profileUrl;
      setConnectWorkflowState(CONNECT_STATES.COMPLETED, history.status);
      setConnectStatus(
        history.status === "pending" ? "Invitation already pending." : "Already connected (1st degree).",
        "success"
      );
      return;
    }
    if (!forceExtract && !isRegenerate && history?.note) {
      connectState.profileUrl = profileUrl;
      if (history.preparedEmail) {
        connectState.preparedEmail = history.preparedEmail;
        connectState.preparedEmailRole = history.preparedEmailRole || "SDE / AI Engineer";
      }
      connectState.result = {
        recipient_name: history.recipientName || "",
        recipient_role: history.recipientRole || "",
        recipient_company: history.recipientCompany || "",
        personalization_angle: history.angle || "",
        connection_note: history.note,
        character_count: history.note.length,
        within_limit: history.note.length <= 280
      };
      renderConnectResult(connectState.profileData, connectState.result);
      if (history.status === "ready_for_review") {
        setConnectWorkflowState(CONNECT_STATES.AWAITING_USER_CONFIRMATION, "Restored from cache");
        setConnectStatus("Ready for review", "success");
        return;
      }
      if (history.status === "pending" || history.status === "connected") {
        setConnectWorkflowState(CONNECT_STATES.COMPLETED, history.status);
        setConnectStatus(
          history.status === "pending" ? "Invitation already pending." : "Already connected (1st degree).",
          "success"
        );
        return;
      }
      setConnectWorkflowState(CONNECT_STATES.MESSAGE_READY, "Restored from cache");
      await copyNoteToClipboard(history.note, true);
      setConnectStatus("Loaded saved note & copied to clipboard!", "success");
      if (autoPrepareAfter) {
        await prepareConnectionWorkflow(history.note, profileUrl, connectState.token);
      }
      return;
    }

    const token = ++connectState.token;
    connectState.profileUrl = profileUrl;
    connectState.isRunning = true;
    setConnectButtonsDisabled(true);

    try {
      let profileData = !forceExtract && connectState.profileData ? connectState.profileData : null;

      if (!profileData) {
        setConnectWorkflowState(CONNECT_STATES.PROFILE_DETECTED, profileUrl);
        logConnect("PROFILE", `Current URL detected: ${profileUrl}`);
        setConnectStatus("Detecting profile...", "loading");
        await sleep(100);
        if (connectState.token !== token) {
          setConnectWorkflowState(CONNECT_STATES.CANCELLED);
          return;
        }

        setConnectStatus("Extracting profile...", "loading");
        profileData = await extractLinkedInProfile(profileUrl, token);
        if (!profileData || connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
          setConnectWorkflowState(CONNECT_STATES.CANCELLED);
          return;
        }
        connectState.profileData = profileData;
      }

      if (!profileData.full_name) {
        setConnectWorkflowState(CONNECT_STATES.FAILED, "Missing profile name");
        setConnectStatus("Failed: Unable to extract profile information.", "error");
        logConnectError({ url: profileUrl, expected: "Profile full_name", found: false, visible: false });
        return;
      }

      setConnectWorkflowState(CONNECT_STATES.PROFILE_VALIDATED, profileData.full_name);
      if (profileData.about) {
        logConnect("PROFILE", `About section extracted (${profileData.about.length} chars)`);
      }

      renderExtractedPreview(profileData);
      renderConnectResult(profileData, connectState.result);

      const payload = {
        profile: profileData,
        previous_angle: isRegenerate ? connectState.result?.personalization_angle || "" : "",
        previous_note: isRegenerate ? connectState.result?.connection_note || "" : ""
      };

      setConnectWorkflowState(CONNECT_STATES.MESSAGE_GENERATING);
      logConnect("LLM", "Gemma generation started");
      setConnectStatus("Generating message...", "loading");
      const result = await bridgeCall("/generate-connect-note", payload);
      if (connectState.token !== token || getCanonicalProfileUrl() !== profileUrl) {
        setConnectWorkflowState(CONNECT_STATES.CANCELLED);
        return;
      }

      connectState.result = result;
      setConnectWorkflowState(CONNECT_STATES.MESSAGE_READY, `${result.character_count} chars`);
      logConnect("LLM", `Message generated (${result.character_count}/280 chars)`);
      logConnect("LLM", `Message length validated (within_limit=${result.within_limit})`);

      renderConnectResult(profileData, result);
      triggerGoldenSprinkles();
      const copied = await copyNoteToClipboard(result.connection_note, true);

      saveProfileHistory(profileUrl, {
        status: "generated",
        note: result.connection_note,
        angle: result.personalization_angle || "",
        recipientName: result.recipient_name || profileData.full_name || "",
        recipientRole: result.recipient_role || "",
        recipientCompany: result.recipient_company || ""
      });

      setConnectStatus(
        copied
          ? "Note generated & copied to clipboard! (Ctrl+V ready)"
          : "Note generated successfully.",
        "success"
      );

      // Pre-generate personalized referral email in background without blocking Connect dialog prep
      pregenerateProfileEmail(profileData, profileUrl, token);

      if (autoPrepareAfter && result.connection_note) {
        connectState.isRunning = false;
        await prepareConnectionWorkflow(result.connection_note, profileUrl, token);
      }
    } catch (err) {
      if (connectState.token !== token) return;
      const msg = err?.message || "Generation failed.";
      setConnectWorkflowState(CONNECT_STATES.FAILED, msg);
      if (/insufficient profile/i.test(msg)) {
        setConnectStatus("Failed: Unable to extract sufficient profile info.", "error");
      } else {
        setConnectStatus(`Failed: ${msg}`, "error");
      }
      logConnectError({ url: profileUrl, detail: msg });
    } finally {
      if (connectState.token === token) {
        connectState.isRunning = false;
        setConnectButtonsDisabled(connectState.isPreparing);
      }
    }
  }

  function handleProfileUrlChange(forceInitial = false) {
    const newProfileUrl = getCanonicalProfileUrl();
    if (!forceInitial && newProfileUrl === connectState.profileUrl) return;

    const wasBusy = connectState.isRunning || connectState.isPreparing;
    connectState.token++;
    connectState.profileUrl = newProfileUrl;
    connectState.profileData = null;
    connectState.result = null;
    connectState.preparedEmail = null;
    connectState.preparedEmailRole = "";
    connectState.isPreparingEmail = false;
    connectState.isRunning = false;
    connectState.isPreparing = false;
    if (wasBusy) {
      setConnectWorkflowState(CONNECT_STATES.CANCELLED, "Profile navigation changed");
    }
    setConnectButtonsDisabled(false);

    if (!newProfileUrl) {
      setConnectWorkflowState(CONNECT_STATES.IDLE);
      clearConnectUI("Open a LinkedIn profile (/in/...) to generate a personalized connection note.");
      return;
    }

    clearConnectUI("Detecting profile...");
    const isVisiblePopover =
      activeTab === "connect" && !root.classList.contains("minimized") && root.style.display !== "none";
    const shouldAutoRun = (connectSettings.autoAnalyze || isVisiblePopover) && root.style.display !== "none";
    if (shouldAutoRun) {
      runConnectAnalysis({ forceExtract: false, autoPrepareAfter: connectSettings.autoPrepare });
    }
  }

  function onConnectTabOpened() {
    const profileUrl = getCanonicalProfileUrl();
    if (!profileUrl) {
      clearConnectUI("Open a LinkedIn profile (/in/...) to generate a personalized connection note.");
      return;
    }

    if (connectState.profileUrl !== profileUrl) {
      handleProfileUrlChange();
      return;
    }

    if (connectState.result && connectState.profileData) {
      renderExtractedPreview(connectState.profileData);
      renderConnectResult(connectState.profileData, connectState.result);
      setConnectStatus("Note generated successfully.", "success");
      return;
    }

    if (!connectState.isRunning && !connectState.isPreparing) {
      runConnectAnalysis({ forceExtract: false, autoPrepareAfter: connectSettings.autoPrepare });
    }
  }

  if (quickConnectOrb) {
    quickConnectOrb.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (connectState.isRunning || connectState.isPreparing) return;
      quickConnectOrb.classList.add("loading");
      quickConnectOrb.textContent = "…";
      try {
        const profileUrl = getCanonicalProfileUrl();
        if (!profileUrl) {
          quickConnectOrb.textContent = "!";
          setTimeout(() => {
            quickConnectOrb.textContent = "C";
          }, 1500);
          return;
        }
        if (connectState.profileUrl === profileUrl && connectState.result?.connection_note) {
          await copyNoteToClipboard(connectState.result.connection_note, false);
          triggerGoldenSprinkles();
        } else {
          await runConnectAnalysis({
            forceExtract: false,
            isRegenerate: false,
            autoPrepareAfter: connectSettings.autoPrepare
          });
        }
        if (connectState.result?.connection_note) {
          quickConnectOrb.textContent = "✓";
          setTimeout(() => {
            quickConnectOrb.textContent = "C";
          }, 1800);
        } else {
          quickConnectOrb.textContent = "!";
          setTimeout(() => {
            quickConnectOrb.textContent = "C";
          }, 1800);
        }
      } finally {
        quickConnectOrb.classList.remove("loading");
      }
    });
  }

  if (extractedToggleBtn && extractedDrawerEl) {
    extractedToggleBtn.addEventListener("click", () => {
      const isHidden = extractedDrawerEl.style.display === "none";
      extractedDrawerEl.style.display = isHidden ? "flex" : "none";
      if (extractedChevronEl) extractedChevronEl.textContent = isHidden ? "▾" : "▸";
    });
  }

  if (connectNoteEl) {
    connectNoteEl.addEventListener("input", updateConnectCounter);
  }

  if (connectAutoAnalyzeBtn) {
    connectAutoAnalyzeBtn.addEventListener("click", () => {
      connectSettings.autoAnalyze = !connectSettings.autoAnalyze;
      saveConnectSettings();
      log(`Connect: Auto-analyze profiles ${connectSettings.autoAnalyze ? "ON" : "OFF"}.`);
      if (connectSettings.autoAnalyze && getCanonicalProfileUrl() && !connectState.result && !connectState.isRunning) {
        runConnectAnalysis({ forceExtract: false, autoPrepareAfter: connectSettings.autoPrepare });
      }
    });
  }

  if (connectAutoPrepareBtn) {
    connectAutoPrepareBtn.addEventListener("click", async () => {
      connectSettings.autoPrepare = !connectSettings.autoPrepare;
      saveConnectSettings();
      log(`Connect: Auto-prepare connection note ${connectSettings.autoPrepare ? "ON" : "OFF"}.`);
      const profileUrl = getCanonicalProfileUrl();
      if (connectSettings.autoPrepare && profileUrl && !connectState.isRunning && !connectState.isPreparing) {
        const noteText = (connectNoteEl?.value || connectState.result?.connection_note || "").trim();
        if (noteText) {
          await prepareConnectionWorkflow(noteText, profileUrl, connectState.token);
        } else {
          await runConnectAnalysis({ forceExtract: false, autoPrepareAfter: true });
        }
      }
    });
  }

  if (connectPrepareBtn) {
    connectPrepareBtn.addEventListener("click", async () => {
      const profileUrl = getCanonicalProfileUrl();
      if (!profileUrl) return;
      const noteText = (connectNoteEl?.value || connectState.result?.connection_note || "").trim();
      if (!noteText) {
        await runConnectAnalysis({ forceExtract: false, isRegenerate: false, autoPrepareAfter: true });
        return;
      }
      await prepareConnectionWorkflow(noteText, profileUrl, connectState.token);
    });
  }

  async function approveAndSendConnection(isAuto = false, overrideNote = "", overridePerson = "") {
    const profileUrl = getCanonicalProfileUrl();
    if (!profileUrl || profileUrl !== connectState.profileUrl) {
      setConnectStatus("Failed: Profile changed before sending.", "error");
      hideConnectApprovalPrompt();
      return false;
    }

    const modal = findConnectionDialog();
    if (!modal) {
      setConnectStatus("Failed: LinkedIn invitation dialog is no longer open.", "error");
      hideConnectApprovalPrompt();
      return false;
    }

    const noteField =
      (typeof findNoteEditorElement === "function" ? findNoteEditorElement(modal) : null) ||
      modal.querySelector("textarea[name='message'], textarea#custom-message, textarea");
    const currentFieldVal =
      typeof readNoteField === "function" ? readNoteField(noteField) : (noteField?.value || "");
    const approvedNote = (
      overrideNote ||
      connectNoteEl?.value ||
      approvalNoteEl?.textContent ||
      currentFieldVal
    ).trim();

    if (!noteField || !approvedNote) {
      setConnectStatus("Failed: Connection note textarea or text missing.", "error");
      return false;
    }

    const same =
      typeof sameNoteText === "function"
        ? sameNoteText(currentFieldVal, approvedNote)
        : currentFieldVal.trim() === approvedNote;
    if (!same) {
      if (typeof writeNoteField === "function") {
        writeNoteField(noteField, approvedNote);
      } else {
        noteField.focus();
        setNativeValue(noteField, approvedNote);
      }
      await sleep(100);
    }

    const sendBtn = findModalButtonAnyState(modal, /^Send( now| invitation)?$/i);
    if (!sendBtn || sendBtn.disabled || sendBtn.getAttribute("aria-disabled") === "true") {
      setConnectStatus("Failed: LinkedIn Send button is not enabled.", "error");
      return false;
    }

    if (approvalSendBtn) approvalSendBtn.disabled = true;
    if (approvalCancelBtn) approvalCancelBtn.disabled = true;
    setConnectStatus(isAuto ? "Auto-sending connection request..." : "Sending connection request...", "loading");

    triggerSafeClick(sendBtn);
    const closed = await waitForDomCondition(
      () => (!findConnectionDialog() ? true : null),
      5000,
      document.body,
      profileUrl,
      connectState.token
    );

    if (!closed) {
      if (approvalSendBtn) approvalSendBtn.disabled = false;
      if (approvalCancelBtn) approvalCancelBtn.disabled = false;
      setConnectStatus("Send clicked — check LinkedIn dialog for confirmation.", "loading");
      return false;
    }

    hideConnectApprovalPrompt();
    saveProfileHistory(profileUrl, {
      status: "pending",
      note: approvedNote,
      ...(overridePerson ? { recipientName: overridePerson } : {})
    });
    const sentName =
      overridePerson ||
      connectState.profileData?.full_name ||
      connectState.result?.recipient_name ||
      "LinkedIn Member";
    const sentCompany =
      connectState.profileData?.current_company ||
      connectState.result?.recipient_company ||
      "";
    bridgeCall("/log-connect", {
      name: sentName,
      profile_url: profileUrl,
      company: sentCompany
    }).catch(() => {});
    setConnectWorkflowState(CONNECT_STATES.COMPLETED, isAuto ? "Auto-sent" : "Sent after user approval");
    logConnect("INVITATION", isAuto ? "Connection request auto-sent" : "Connection request sent after user approval");
    setConnectStatus(isAuto ? "Connection request auto-sent!" : "Connection request sent!", "success");
    return true;
  }

  async function toggleAutoSendAcrossTabs() {
    connectSettings.autoSend = !connectSettings.autoSend;
    if (connectSettings.autoSend) {
      connectSettings.autoAnalyze = true;
      connectSettings.autoPrepare = true;
    }
    saveConnectSettings();
    log(`Connect: Auto Connection (all tabs) ${connectSettings.autoSend ? "ON" : "OFF"}.`);

    const profileUrl = getCanonicalProfileUrl();
    if (connectSettings.autoSend && profileUrl && !connectState.isRunning && !connectState.isPreparing) {
      if (connectState.workflowState === CONNECT_STATES.AWAITING_USER_CONFIRMATION || findConnectionDialog()) {
        await approveAndSendConnection(true);
      } else {
        const noteText = (connectNoteEl?.value || connectState.result?.connection_note || "").trim();
        if (noteText) {
          await prepareConnectionWorkflow(noteText, profileUrl, connectState.token);
        } else {
          await runConnectAnalysis({ forceExtract: false, autoPrepareAfter: true });
        }
      }
    }
  }

  if (quickAutoConnectOrb) {
    quickAutoConnectOrb.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleAutoSendAcrossTabs();
    });
  }

  if (connectAutoSendBtn) {
    connectAutoSendBtn.addEventListener("click", () => {
      toggleAutoSendAcrossTabs();
    });
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !isExtensionContextValid()) return;
      if (changes[CONNECT_HISTORY_KEY]?.newValue && typeof changes[CONNECT_HISTORY_KEY].newValue === "object") {
        connectHistory = changes[CONNECT_HISTORY_KEY].newValue;
      }
      if (changes[CONNECT_SETTINGS_KEY]?.newValue) {
        const next = changes[CONNECT_SETTINGS_KEY].newValue;
        const prevAutoSend = connectSettings.autoSend;
        connectSettings = {
          autoAnalyze: next.autoAnalyze !== false,
          autoPrepare: next.autoPrepare !== false,
          autoSend: next.autoSend !== false
        };
        syncConnectSettingsUI();
        const profileUrl = getCanonicalProfileUrl();
        if (!prevAutoSend && connectSettings.autoSend && profileUrl && !connectState.isRunning && !connectState.isPreparing) {
          if (connectState.workflowState === CONNECT_STATES.AWAITING_USER_CONFIRMATION || findConnectionDialog()) {
            approveAndSendConnection(true);
          } else {
            const noteText = (connectNoteEl?.value || connectState.result?.connection_note || "").trim();
            if (noteText) {
              prepareConnectionWorkflow(noteText, profileUrl, connectState.token);
            } else {
              runConnectAnalysis({ forceExtract: false, autoPrepareAfter: true });
            }
          }
        }
      }
    });
  } catch {
    // ignore if storage.onChanged unavailable
  }

  if (approvalSendBtn) {
    approvalSendBtn.addEventListener("click", () => {
      approveAndSendConnection();
    });
  }

  if (approvalCancelBtn) {
    approvalCancelBtn.addEventListener("click", () => {
      hideConnectApprovalPrompt();
      setConnectWorkflowState(CONNECT_STATES.CANCELLED, "User cancelled approval");
      setConnectStatus("Send cancelled — LinkedIn dialog left open for manual review.", "");
    });
  }

  if (connectCancelBtn) {
    connectCancelBtn.addEventListener("click", () => {
      connectState.token++;
      connectState.isRunning = false;
      connectState.isPreparing = false;
      setConnectWorkflowState(CONNECT_STATES.CANCELLED, "User cancelled");
      setConnectButtonsDisabled(false);
      setConnectStatus("Preparation cancelled.", "");
    });
  }

  if (connectCopyBtn) {
    connectCopyBtn.addEventListener("click", async () => {
      const text = (connectNoteEl?.value || "").trim();
      await copyNoteToClipboard(text, false);
    });
  }

  if (connectRegenBtn) {
    connectRegenBtn.addEventListener("click", () => {
      runConnectAnalysis({
        forceExtract: false,
        isRegenerate: true,
        autoPrepareAfter: connectSettings.autoPrepare
      });
    });
  }

  if (connectReanalyzeBtn) {
    connectReanalyzeBtn.addEventListener("click", () => {
      connectState.profileData = null;
      connectState.result = null;
      runConnectAnalysis({
        forceExtract: true,
        isRegenerate: false,
        autoPrepareAfter: connectSettings.autoPrepare
      });
    });
  }

  loadConnectStorage().then(() => {
    if (connectSettings.autoAnalyze && getCanonicalProfileUrl()) {
      handleProfileUrlChange(true);
    }
  });

  document.getElementById("sde-run-feed").addEventListener("click", runFeedScan);
  document.getElementById("sde-run-jobs").addEventListener("click", runJobsAutoApply);
  document.getElementById("sde-send-summary").addEventListener("click", async () => {
    if (!sessionRecords.length) {
      log("No applications recorded in this session yet.");
      return;
    }
    await bridgeCall("/send-summary", { records: sessionRecords });
    log(`Summary email sent (${sessionRecords.length} item(s))!`);
  });
})();