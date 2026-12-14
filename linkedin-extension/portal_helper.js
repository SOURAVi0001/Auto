(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let agentRunning = false;
  let stopAgent = false;

  function bridgeCall(path, payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: "BRIDGE_CALL", path, payload, method: "POST" }, (resp) => {
        if (!resp || !resp.ok) {
          reject(new Error((resp && resp.error) || "Bridge request failed"));
          return;
        }
        resolve(resp.data);
      });
    });
  }

  function ensureAICursor() {
    let cursor = document.getElementById("sde-ai-cursor");
    if (cursor) return cursor;
    cursor = document.createElement("div");
    cursor.id = "sde-ai-cursor";
    cursor.style.cssText =
      "position:fixed;left:24px;top:24px;width:20px;height:20px;border-radius:999px;" +
      "background:rgba(250,204,21,0.92);border:2px solid #111827;box-shadow:0 0 12px rgba(250,204,21,0.9);" +
      "pointer-events:none;z-index:2147483647;transition:left 0.28s ease, top 0.28s ease, transform 0.12s ease;" +
      "display:none;";
    document.body.appendChild(cursor);
    return cursor;
  }

  async function moveCursorTo(el) {
    if (!el) return;
    el.scrollIntoView({ behavior: "auto", block: "nearest" });
    const rect = el.getBoundingClientRect();
    const cursor = ensureAICursor();
    cursor.style.display = "block";
    cursor.style.left = `${Math.max(4, rect.left + Math.min(rect.width / 2, 24))}px`;
    cursor.style.top = `${Math.max(4, rect.top + rect.height / 2 - 10)}px`;
    await sleep(160);
    cursor.style.transform = "scale(0.75)";
    await sleep(60);
    cursor.style.transform = "scale(1)";
  }

  function setNativeValue(el, val) {
    // Avoid el.focus() so background tabs do not steal OS/window focus
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  let autoScanEnabled = true;

  function createBanner(job, startExpanded) {
    if (document.getElementById("sde-portal-banner")) return;
    const bar = document.createElement("div");
    bar.id = "sde-portal-banner";
    bar.style.cssText = startExpanded
      ? "position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#111827;color:#f9fafb;" +
        "border:1px solid #374151;border-radius:10px;padding:10px 12px;font-family:sans-serif;font-size:12px;" +
        "box-shadow:0 8px 24px rgba(0,0,0,0.4);width:340px;"
      : "position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#facc15;color:#111827;" +
        "border:1px solid #eab308;border-radius:999px;padding:0;font-family:sans-serif;font-size:12px;" +
        "box-shadow:0 8px 24px rgba(0,0,0,0.4);width:48px;overflow:visible;";

    bar.innerHTML = `
      <div id="sde-portal-icon" style="display:${startExpanded ? "none" : "flex"};position:relative;width:48px;height:48px;align-items:center;justify-content:center;font-weight:900;font-size:20px;color:#111827;cursor:pointer;" title="Expand Portal Helper">
        A
        <button id="sde-portal-close-icon" style="position:absolute;top:-4px;right:-4px;width:16px;height:16px;border-radius:999px;border:1px solid #374151;background:#111827;color:#f9fafb;font-size:10px;line-height:14px;padding:0;cursor:pointer;" title="Hide extension">×</button>
      </div>
      <div id="sde-portal-content" style="display:${startExpanded ? "block" : "none"};color:#f9fafb;">
        <div id="sde-portal-handle" style="display:flex;justify-content:space-between;align-items:center;font-weight:700;color:#60a5fa;margin-bottom:4px;cursor:grab;user-select:none;">
          <span>SDEAutoApply • Agentic Portal</span>
          <div style="display:flex;gap:4px;">
            <button id="sde-portal-autoscan" style="padding:2px 6px;background:#059669;color:#fff;border:none;border-radius:5px;cursor:pointer;font-size:10.5px;font-weight:700;">Auto: ON</button>
            <button id="sde-portal-refresh" style="padding:2px 6px;background:#374151;color:#e5e7eb;border:none;border-radius:5px;cursor:pointer;font-size:10.5px;">Refresh</button>
            <button id="sde-portal-min" style="padding:2px 7px;background:#374151;color:#e5e7eb;border:none;border-radius:5px;cursor:pointer;font-size:11px;font-weight:700;" title="Minimize to icon">–</button>
            <button id="sde-portal-close" style="padding:2px 7px;background:#374151;color:#e5e7eb;border:none;border-radius:5px;cursor:pointer;font-size:11px;font-weight:700;" title="Hide extension">×</button>
          </div>
        </div>
        <div style="color:#d1d5db;margin-bottom:4px;">${job.company || "Career Portal"} — ${job.role || ""}</div>
        <div id="sde-portal-trace" style="font-size:10.5px;color:#9ca3af;margin-bottom:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></div>
        <div id="sde-portal-status" style="color:#a7f3d0;margin-bottom:8px;max-height:110px;overflow-y:auto;white-space:pre-wrap;">Agentic session active...</div>
        <div style="display:flex;gap:6px;">
          <button id="sde-portal-fill" style="flex:1;padding:6px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;">Run Agent</button>
          <button id="sde-portal-off" style="padding:6px 8px;background:#dc2626;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;">Turn Off</button>
          <button id="sde-portal-done" style="flex:1;padding:6px;background:#059669;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;">Done (Next)</button>
        </div>
      </div>
    `;
    document.body.appendChild(bar);

    const handle = document.getElementById("sde-portal-handle");
    const icon = document.getElementById("sde-portal-icon");
    const content = document.getElementById("sde-portal-content");
    let dragging = false;
    let moved = false;
    let sx = 0, sy = 0, ol = 0, ot = 0;

    function startDrag(e) {
      if (e.button !== 0 || e.target.tagName === "BUTTON") return;
      dragging = true;
      moved = false;
      const rect = bar.getBoundingClientRect();
      sx = e.clientX;
      sy = e.clientY;
      ol = rect.left;
      ot = rect.top;
      bar.style.right = "auto";
      bar.style.bottom = "auto";
      bar.style.left = `${ol}px`;
      bar.style.top = `${ot}px`;
      handle.style.cursor = "grabbing";
      e.preventDefault();
    }

    handle.addEventListener("mousedown", startDrag);
    icon.addEventListener("mousedown", startDrag);
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      bar.style.left = `${Math.max(0, Math.min(window.innerWidth - bar.offsetWidth, ol + dx))}px`;
      bar.style.top = `${Math.max(0, Math.min(window.innerHeight - 44, ot + dy))}px`;
    });
    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      handle.style.cursor = "grab";
    });

    document.getElementById("sde-portal-min").addEventListener("click", () => {
      content.style.display = "none";
      icon.style.display = "flex";
      bar.style.width = "48px";
      bar.style.padding = "0";
      bar.style.borderRadius = "999px";
      bar.style.background = "#facc15";
      bar.style.borderColor = "#eab308";
    });

    icon.addEventListener("click", (e) => {
      if (moved || e.target.id === "sde-portal-close-icon") return;
      icon.style.display = "none";
      content.style.display = "block";
      bar.style.width = "340px";
      bar.style.padding = "10px 12px";
      bar.style.borderRadius = "10px";
      bar.style.background = "#111827";
      bar.style.borderColor = "#374151";
    });

    function hidePortal(e) {
      e.stopPropagation();
      autoScanEnabled = false;
      stopAgent = true;
      bar.style.display = "none";
    }

    document.getElementById("sde-portal-close").addEventListener("click", hidePortal);
    document.getElementById("sde-portal-close-icon").addEventListener("click", hidePortal);

    const offBtn = document.getElementById("sde-portal-off");
    const autoBtn = document.getElementById("sde-portal-autoscan");
    function syncPortalAutoUI() {
      autoBtn.textContent = autoScanEnabled ? "Auto: ON" : "Auto: OFF";
      autoBtn.style.background = autoScanEnabled ? "#059669" : "#374151";
      offBtn.textContent = autoScanEnabled ? "Turn Off" : "Turn On";
      offBtn.style.background = autoScanEnabled ? "#dc2626" : "#059669";
    }

    autoBtn.addEventListener("click", () => {
      autoScanEnabled = !autoScanEnabled;
      if (!autoScanEnabled) {
        stopAgent = true;
        chrome.runtime.sendMessage({ type: "STOP_AUTO_APPLY" });
      } else {
        stopAgent = false;
      }
      syncPortalAutoUI();
    });

    offBtn.addEventListener("click", () => {
      autoScanEnabled = !autoScanEnabled;
      if (!autoScanEnabled) {
        stopAgent = true;
        chrome.runtime.sendMessage({ type: "STOP_AUTO_APPLY" });
        if (statusEl) statusEl.textContent = "Auto-Apply turned OFF (session cleared).";
      } else {
        stopAgent = false;
        if (statusEl) statusEl.textContent = "Auto-Apply turned ON. Resuming agent...";
        runAgenticPortalLoop(job, statusEl, traceEl).catch((err) => {
          if (statusEl) statusEl.textContent = `Error: ${err.message}`;
        });
      }
      syncPortalAutoUI();
    });
  }

  function updateTrace(traceEl) {
    if (!traceEl) return;
    const totalInputs = document.querySelectorAll("input, textarea, select, [role='combobox']").length;
    traceEl.textContent = `Page: ${window.location.hostname}${window.location.pathname} • ${totalInputs} input(s)`;
  }

  async function waitForAutofillExtension(statusEl) {
    for (let i = 0; i < 25; i++) {
      const bodyText = (document.body.innerText || "").toLowerCase();
      if (bodyText.includes("autofill in progress") || bodyText.includes("autofilling")) {
        if (statusEl) statusEl.textContent = "Waiting for autofill extension to finish...";
        await sleep(1000);
      } else {
        break;
      }
    }
    await sleep(1200);
  }

  function isVisible(el) {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  async function collectMissingOrErrorFields() {
    const fields = [];
    let idx = 0;

    document.querySelectorAll("input, textarea, select").forEach((el) => {
      if (el.closest("#sde-portal-banner") || !isVisible(el)) return;
      if (["hidden", "file", "submit", "button", "reset"].includes(el.type) || el.disabled) return;
      if (el.type === "radio") return;

      const isCheckbox = el.type === "checkbox";
      const isEmpty = isCheckbox ? !el.checked : !(el.value || "").trim();
      const hasError =
        el.getAttribute("aria-invalid") === "true" ||
        Boolean(el.closest("[class*='error'], [data-invalid='true']"));

      if (!isEmpty && !hasError) return;

      const id = el.id || `portal_f_${idx++}`;
      el.dataset.sdePortalId = id;
      const labelEl =
        (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
        el.closest("div, fieldset, section")?.querySelector("label, [data-automation-id='formLabel']");
      const errEl = el.closest("div, fieldset")?.querySelector("[class*='error'], [role='alert']");
      const errTxt = errEl ? ` (Error: ${errEl.innerText.trim()})` : "";
      const label = ((labelEl?.innerText || el.getAttribute("aria-label") || el.placeholder || el.name || "Field").trim() + errTxt).slice(0, 200);
      const options =
        el.tagName === "SELECT"
          ? Array.from(el.options).map((o) => o.text.trim()).filter(Boolean)
          : [];
      fields.push({
        id,
        label,
        type: el.tagName === "SELECT" ? "select" : isCheckbox ? "checkbox" : el.type || "text",
        options
      });
    });

    document.querySelectorAll("fieldset, [role='radiogroup']").forEach((fs) => {
      if (!isVisible(fs)) return;
      const radios = Array.from(fs.querySelectorAll("input[type='radio'], [role='radio']"));
      if (!radios.length || radios.some((r) => r.checked || r.getAttribute("aria-checked") === "true")) return;
      const id = `portal_radio_${idx++}`;
      fs.dataset.sdePortalId = id;
      const legend = (fs.querySelector("legend, span, label")?.innerText || fs.getAttribute("aria-label") || "Choose option").trim();
      const options = radios.map((r) => {
        const lbl = r.id ? fs.querySelector(`label[for="${CSS.escape(r.id)}"]`) : r.closest("label");
        return (lbl?.innerText || r.getAttribute("aria-label") || r.value || "").trim();
      });
      fields.push({ id, label: legend, type: "radio", options });
    });

    // Custom ARIA dropdowns / comboboxes (Workday, Greenhouse, Lever, Google Forms)
    const customDropdowns = document.querySelectorAll(
      "[role='combobox'], button[aria-haspopup='listbox'], [role='listbox']:not([aria-hidden='true'])"
    );
    for (const dd of customDropdowns) {
      if (dd.closest("#sde-portal-banner") || !isVisible(dd)) continue;
      if (dd.tagName === "INPUT" && (dd.value || "").trim()) continue;
      const currentTxt = (dd.innerText || "").trim();
      if (currentTxt && !/select|choose|--|please/i.test(currentTxt)) continue;

      const id = `portal_dd_${idx++}`;
      dd.dataset.sdePortalId = id;
      const labelEl = dd.closest("div, fieldset, section")?.querySelector("label, [data-automation-id='formLabel']");
      const label = (labelEl?.innerText || dd.getAttribute("aria-label") || "Dropdown").trim().slice(0, 200);

      dd.click();
      await sleep(300);
      const optEls = Array.from(document.querySelectorAll("[role='option'], li[data-value], .select__option"))
        .filter((o) => isVisible(o));
      const options = optEls.map((o) => (o.innerText || "").trim()).filter(Boolean).slice(0, 30);
      // Close dropdown if needed by clicking body
      if (options.length) {
        fields.push({ id, label, type: "custom_dropdown", options });
      }
    }

    return fields;
  }

  async function fillFieldsWithCursor(job, fields, statusEl) {
    if (!fields.length) return 0;
    if (statusEl) statusEl.textContent = `AI filling ${fields.length} field(s)...`;

    const resp = await bridgeCall("/answer-questions", {
      company: job.company || document.title,
      role: job.role || "Software / AI Role",
      jd: (job.jd || document.body.innerText || "").slice(0, 3500),
      fields
    });

    const answers = resp.answers || {};
    let filled = 0;

    for (const [id, val] of Object.entries(answers)) {
      if (stopAgent) break;
      const el = document.querySelector(`[data-sde-portal-id="${CSS.escape(id)}"]`);
      if (!el) continue;

      if (id.startsWith("portal_dd_")) {
        const target = String(val).trim().toLowerCase();
        await moveCursorTo(el);
        el.click();
        await sleep(300);
        const optEls = Array.from(document.querySelectorAll("[role='option'], li[data-value], .select__option"))
          .filter((o) => isVisible(o));
        const match = optEls.find(
          (o) => (o.innerText || "").trim().toLowerCase() === target || (o.innerText || "").trim().toLowerCase().includes(target)
        );
        if (match) {
          match.click();
          filled++;
        }
      } else if (el.tagName === "FIELDSET" || el.getAttribute("role") === "radiogroup") {
        const target = String(val).trim().toLowerCase();
        const radios = Array.from(el.querySelectorAll("input[type='radio'], [role='radio']"));
        for (const r of radios) {
          const lbl = r.id ? el.querySelector(`label[for="${CSS.escape(r.id)}"]`) : r.closest("label");
          const txt = (lbl?.innerText || r.getAttribute("aria-label") || r.value || "").trim().toLowerCase();
          if (txt === target || txt.includes(target)) {
            await moveCursorTo(r);
            r.click();
            filled++;
            break;
          }
        }
      } else if (el.tagName === "SELECT") {
        const target = String(val).trim().toLowerCase();
        const opt = Array.from(el.options).find(
          (o) => o.text.trim().toLowerCase() === target || o.text.trim().toLowerCase().includes(target)
        );
        if (opt) {
          await moveCursorTo(el);
          el.value = opt.value;
          el.dispatchEvent(new Event("change", { bubbles: true }));
          filled++;
        }
      } else if (el.type === "checkbox") {
        const want = ["true", "yes", "1", "agree", "checked"].includes(String(val).trim().toLowerCase());
        if (el.checked !== want) {
          await moveCursorTo(el);
          el.click();
          filled++;
        }
      } else {
        await moveCursorTo(el);
        el.click();
        setNativeValue(el, String(val));
        filled++;
      }
    }
    return filled;
  }

  function findActionButton(pattern) {
    return Array.from(document.querySelectorAll("button, input[type='submit'], a[role='button'], div[role='button'], a")).find((b) => {
      if (b.closest("#sde-portal-banner") || !isVisible(b) || b.disabled) return false;
      const txt = (b.innerText || b.value || b.getAttribute("aria-label") || "").trim();
      if (!txt || txt.length > 50) return false;
      if (/\b(back|previous|cancel|sign in|log in|privacy|cookie|help)\b/i.test(txt)) return false;
      return pattern.test(txt);
    });
  }

  async function runAgenticPortalLoop(job, statusEl, traceEl) {
    if (agentRunning) return;
    agentRunning = true;
    stopAgent = false;

    try {
      for (let step = 0; step < 12 && !stopAgent; step++) {
        updateTrace(traceEl);

        // Check if already on confirmation/thank-you page
        const bodyLow = (document.body.innerText || "").toLowerCase();
        if (
          /thank you for applying|application submitted|we have received your application|application complete/.test(bodyLow)
        ) {
          if (statusEl) statusEl.textContent = "Application submitted! Returning to LinkedIn...";
          await sleep(1200);
          chrome.runtime.sendMessage({ type: "EXTERNAL_PORTAL_DONE" }, () => window.close());
          return;
        }

        // If landing page has an initial Apply / Start button before the form
        const initialApply = findActionButton(/\b(apply now|apply for this job|start application|apply)\b/i);
        const existingInputs = document.querySelectorAll("input:not([type='hidden']), textarea, select").length;
        if (initialApply && existingInputs < 3) {
          if (statusEl) statusEl.textContent = "Clicking portal Apply button...";
          await moveCursorTo(initialApply);
          initialApply.click();
          await sleep(2200);
          continue;
        }

        await waitForAutofillExtension(statusEl);
        window.scrollTo(0, document.body.scrollHeight / 2);
        await sleep(350);
        window.scrollTo(0, 0);
        await sleep(250);

        for (let retry = 0; retry < 3 && !stopAgent; retry++) {
          const fields = await collectMissingOrErrorFields();
          if (fields.length > 0) {
            await fillFieldsWithCursor(job, fields, statusEl);
            await sleep(500);
          }

          const submitBtn = findActionButton(/\b(submit(\s+application)?|send\s+application|finish)\b/i);
          if (submitBtn) {
            if (job.autoSubmit) {
              if (statusEl) statusEl.textContent = "Submitting application...";
              await moveCursorTo(submitBtn);
              submitBtn.click();
              await sleep(2500);
              break;
            } else {
              await moveCursorTo(submitBtn);
              if (statusEl) statusEl.textContent = "All fields filled! Paused before Submit (enable Auto-submit to auto-send).";
              return;
            }
          }

          const nextBtn = findActionButton(/\b(next|continue|save\s*(&|and)\s*continue|review|proceed)\b/i);
          if (!nextBtn) {
            if (statusEl) statusEl.textContent = "No Next/Submit button found. Review page and click Done when ready.";
            return;
          }

          if (statusEl) statusEl.textContent = `Clicking "${(nextBtn.innerText || nextBtn.value).trim()}"...`;
          await moveCursorTo(nextBtn);
          nextBtn.click();
          await sleep(1800);

          const remainingErrors = await collectMissingOrErrorFields();
          if (remainingErrors.length === 0) break;
          if (statusEl) statusEl.textContent = `Detected ${remainingErrors.length} error/missing field(s), fixing...`;
        }
      }
    } finally {
      agentRunning = false;
      const cursor = document.getElementById("sde-ai-cursor");
      if (cursor) cursor.style.display = "none";
    }
  }

  chrome.storage.local.get(["activeExternalJob", "autoApplySessionActive"], (res) => {
    const job = res && res.activeExternalJob;
    const active = Boolean(res && res.autoApplySessionActive);
    if (!job) return;

    // Auto-expand when an active LinkedIn -> Portal session is running so user never has to click 'A' again
    createBanner(job, active);
    const statusEl = document.getElementById("sde-portal-status");
    const traceEl = document.getElementById("sde-portal-trace");
    updateTrace(traceEl);

    let lastUrl = window.location.href;
    setInterval(() => {
      if (!autoScanEnabled) return;
      if (window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        updateTrace(traceEl);
        if (!agentRunning) {
          runAgenticPortalLoop(job, statusEl, traceEl).catch((err) => {
            if (statusEl) statusEl.textContent = `Error: ${err.message}`;
          });
        }
      }
    }, 1500);

    document.getElementById("sde-portal-refresh").addEventListener("click", () => {
      updateTrace(traceEl);
      runAgenticPortalLoop(job, statusEl, traceEl).catch((err) => {
        if (statusEl) statusEl.textContent = `Error: ${err.message}`;
      });
    });

    document.getElementById("sde-portal-fill").addEventListener("click", () => {
      runAgenticPortalLoop(job, statusEl, traceEl).catch((err) => {
        if (statusEl) statusEl.textContent = `Error: ${err.message}`;
      });
    });

    document.getElementById("sde-portal-done").addEventListener("click", () => {
      stopAgent = true;
      chrome.runtime.sendMessage({ type: "EXTERNAL_PORTAL_DONE" }, () => {
        window.close();
      });
    });

    setTimeout(() => {
      if (!autoScanEnabled) return;
      runAgenticPortalLoop(job, statusEl, traceEl).catch((err) => {
        if (statusEl) statusEl.textContent = `Error: ${err.message}`;
      });
    }, 2200);
  });
})();
