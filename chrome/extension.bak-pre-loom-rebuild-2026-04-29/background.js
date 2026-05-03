// Loom Chrome - background service worker
// Connects to native host com.loom.chrome and proxies tool requests
// from the bridge to chrome.* APIs (tabs/scripting/debugger).
//
// Optional OAuth sidepanel: when a provider (claude.ai, chatgpt.com) is
// configured in options, the sidePanel API loads an iframe pointing at
// the provider. This is fully decoupled from the native messaging pipe.

const NATIVE_HOST = "com.loom.chrome";
const RECONNECT_BASE_MS = 2000;
const MAX_RECONNECT_MS = 30000;
const STORAGE_KEY = "loom_provider";
const PERSIST_KEY = "loom_persist_session";

let nativePort = null;
let reconnectMs = RECONNECT_BASE_MS;
let helloSent = false;
let profileEmail = null;

// ---- Profile hint via chrome.identity ----
function getProfileHint() {
  return new Promise((resolve) => {
    try {
      chrome.identity.getProfileUserInfo({ accountStatus: "ANY" }, (info) => {
        if (chrome.runtime.lastError) {
          resolve({ email: "", id: "" });
          return;
        }
        resolve(info || { email: "", id: "" });
      });
    } catch (e) {
      resolve({ email: "", id: "" });
    }
  });
}

// ---- Native host connection ----
async function connectNative() {
  try {
    console.log("[loom-chrome] connectNative()");
    nativePort = chrome.runtime.connectNative(NATIVE_HOST);
    nativePort.onMessage.addListener(onNativeMessage);
    nativePort.onDisconnect.addListener(onNativeDisconnect);
    helloSent = false;

    if (!profileEmail) {
      const hint = await getProfileHint();
      profileEmail = hint.email || "";
    }

    nativePort.postMessage({
      type: "hello",
      profile_hint: profileEmail,
      ext_version: chrome.runtime.getManifest().version,
      ts: Date.now(),
    });
    helloSent = true;
    console.log("[loom-chrome] hello sent, profile_hint=", profileEmail);
  } catch (e) {
    console.error("[loom-chrome] connectNative failed:", e);
    scheduleReconnect();
  }
}

function onNativeDisconnect() {
  const err = chrome.runtime.lastError ? chrome.runtime.lastError.message : "(no error)";
  console.warn("[loom-chrome] native disconnected:", err);
  nativePort = null;
  scheduleReconnect();
}

function scheduleReconnect() {
  const ms = reconnectMs;
  reconnectMs = Math.min(reconnectMs * 2, MAX_RECONNECT_MS);
  console.log(`[loom-chrome] reconnect in ${ms}ms`);
  setTimeout(() => connectNative(), ms);
}

function send(msg) {
  if (!nativePort) return false;
  try {
    nativePort.postMessage(msg);
    return true;
  } catch (e) {
    console.error("[loom-chrome] send failed:", e);
    return false;
  }
}

// ---- Tool dispatch ----
function onNativeMessage(msg) {
  // ack from host
  if (msg && msg.type === "ack") {
    reconnectMs = RECONNECT_BASE_MS;
    console.log("[loom-chrome] ack from host, profile_id=", msg.profile_id);
    return;
  }

  if (msg && msg.type === "ping") {
    send({ type: "pong", ts: Date.now() });
    return;
  }

  if (msg && msg.type === "tool_request") {
    handleToolRequest(msg).catch((err) => {
      send({
        type: "tool_response",
        id: msg.id,
        error: { message: String(err && err.message || err) },
      });
    });
    return;
  }
}

async function handleToolRequest(msg) {
  const { id, tool, args } = msg;
  const a = args || {};
  let result;

  try {
    switch (tool) {
      case "list_tabs": {
        const tabs = await chrome.tabs.query({});
        result = tabs.map((t) => ({
          id: t.id,
          windowId: t.windowId,
          index: t.index,
          url: t.url,
          title: t.title,
          active: t.active,
          status: t.status,
          pinned: t.pinned,
        }));
        break;
      }

      case "new_tab": {
        const opts = { url: a.url || "about:blank" };
        if (typeof a.windowId === "number") opts.windowId = a.windowId;
        if (typeof a.active === "boolean") opts.active = a.active;
        const t = await chrome.tabs.create(opts);
        result = { id: t.id, windowId: t.windowId, url: t.url };
        break;
      }

      case "close_tab": {
        await chrome.tabs.remove(a.tabId);
        result = { closed: a.tabId };
        break;
      }

      case "switch_tab": {
        await chrome.tabs.update(a.tabId, { active: true });
        const t = await chrome.tabs.get(a.tabId);
        if (t.windowId) await chrome.windows.update(t.windowId, { focused: true });
        result = { id: t.id, windowId: t.windowId, active: true };
        break;
      }

      case "navigate": {
        if (a.url === "back" || a.url === "forward") {
          await chrome.scripting.executeScript({
            target: { tabId: a.tabId },
            func: (dir) => { history[dir](); },
            args: [a.url],
          });
          result = { ok: true, action: a.url };
        } else {
          await chrome.tabs.update(a.tabId, { url: a.url });
          result = { ok: true, url: a.url };
        }
        break;
      }

      case "screenshot": {
        // Chrome MV3: captureVisibleTab needs windowId
        let windowId = a.windowId;
        if (typeof windowId !== "number" && typeof a.tabId === "number") {
          const t = await chrome.tabs.get(a.tabId);
          windowId = t.windowId;
        }
        const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: a.format || "png" });
        const b64 = dataUrl.replace(/^data:image\/[a-z]+;base64,/, "");
        result = { mimeType: `image/${a.format || "png"}`, data: b64 };
        break;
      }

      case "get_page_text": {
        const [{ result: txt } = {}] = await chrome.scripting.executeScript({
          target: { tabId: a.tabId },
          func: () => {
            try {
              return document.body ? document.body.innerText : "";
            } catch (e) { return ""; }
          },
        });
        result = { text: typeof txt === "string" ? txt : "" };
        break;
      }

      case "javascript_exec": {
        const [{ result: v } = {}] = await chrome.scripting.executeScript({
          target: { tabId: a.tabId },
          world: "MAIN",
          func: (code) => {
            try {
              // eslint-disable-next-line no-new-func
              const fn = new Function(`return (${code});`);
              const out = fn();
              if (out && typeof out.then === "function") return out;
              return out;
            } catch (e) {
              return { __loom_error__: String(e && e.message || e) };
            }
          },
          args: [a.text || a.code || "undefined"],
        });
        result = { value: v };
        break;
      }

      case "click": {
        // Click by coordinate via debugger Input.dispatchMouseEvent.
        // For label/ref-based clicking, JARVIS should call find_element first
        // and use the returned coordinates.
        await ensureAttached(a.tabId);
        const [x, y] = a.coordinate || [0, 0];
        const button = a.button || "left";
        const clicks = a.clicks || 1;
        await chrome.debugger.sendCommand({ tabId: a.tabId }, "Input.dispatchMouseEvent", {
          type: "mouseMoved", x, y,
        });
        await chrome.debugger.sendCommand({ tabId: a.tabId }, "Input.dispatchMouseEvent", {
          type: "mousePressed", x, y, button, clickCount: clicks,
        });
        await chrome.debugger.sendCommand({ tabId: a.tabId }, "Input.dispatchMouseEvent", {
          type: "mouseReleased", x, y, button, clickCount: clicks,
        });
        result = { clicked: [x, y], button, clicks };
        break;
      }

      case "type": {
        await ensureAttached(a.tabId);
        const text = a.text || "";
        for (const ch of text) {
          await chrome.debugger.sendCommand({ tabId: a.tabId }, "Input.insertText", { text: ch });
        }
        result = { typed: text.length };
        break;
      }

      case "key_press": {
        await ensureAttached(a.tabId);
        const key = a.key || a.text || "Enter";
        await chrome.debugger.sendCommand({ tabId: a.tabId }, "Input.dispatchKeyEvent", {
          type: "keyDown", key,
        });
        await chrome.debugger.sendCommand({ tabId: a.tabId }, "Input.dispatchKeyEvent", {
          type: "keyUp", key,
        });
        result = { key };
        break;
      }

      case "scroll": {
        const dx = a.dx || 0;
        const dy = a.dy || 0;
        await chrome.scripting.executeScript({
          target: { tabId: a.tabId },
          func: (dx, dy) => window.scrollBy(dx, dy),
          args: [dx, dy],
        });
        result = { scrolled: [dx, dy] };
        break;
      }

      case "find_element": {
        // Lightweight find: returns the first element matching natural-language
        // keywords against text content, aria-label, placeholder, or selector.
        const query = String(a.query || "");
        const [{ result: hit } = {}] = await chrome.scripting.executeScript({
          target: { tabId: a.tabId },
          func: (q) => {
            try {
              const lower = q.toLowerCase();
              const els = Array.from(document.querySelectorAll("button,a,input,select,textarea,[role=button],[role=link]"));
              const score = (el) => {
                const blobs = [
                  el.innerText || "",
                  el.getAttribute("aria-label") || "",
                  el.getAttribute("placeholder") || "",
                  el.getAttribute("name") || "",
                  el.getAttribute("title") || "",
                ].join(" ").toLowerCase();
                if (!blobs) return 0;
                if (blobs.includes(lower)) return 100;
                const words = lower.split(/\s+/).filter(Boolean);
                let s = 0;
                for (const w of words) if (blobs.includes(w)) s += 10;
                return s;
              };
              let best = null;
              let bestScore = 0;
              for (const el of els) {
                const sc = score(el);
                if (sc > bestScore) { bestScore = sc; best = el; }
              }
              if (!best) return null;
              const r = best.getBoundingClientRect();
              return {
                tag: best.tagName.toLowerCase(),
                text: (best.innerText || "").trim().slice(0, 200),
                rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
                center: [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)],
                score: bestScore,
              };
            } catch (e) { return null; }
          },
          args: [query],
        });
        result = hit || { match: null };
        break;
      }

      case "ping_ext": {
        result = { pong: true, ts: Date.now(), profile_hint: profileEmail };
        break;
      }

      default:
        throw new Error(`Unknown tool: ${tool}`);
    }
  } catch (err) {
    send({ type: "tool_response", id, error: { message: String(err && err.message || err) } });
    return;
  }

  send({ type: "tool_response", id, result });
}

const attached = new Set();
async function ensureAttached(tabId) {
  if (attached.has(tabId)) return;
  await new Promise((resolve, reject) => {
    chrome.debugger.attach({ tabId }, "1.3", () => {
      if (chrome.runtime.lastError) {
        // already attached is OK
        if ((chrome.runtime.lastError.message || "").includes("already attached")) {
          attached.add(tabId);
          resolve();
          return;
        }
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      attached.add(tabId);
      resolve();
    });
  });
}

chrome.tabs.onRemoved.addListener((tabId) => { attached.delete(tabId); });
chrome.debugger.onDetach.addListener((src) => { if (src.tabId) attached.delete(src.tabId); });

// ---- Provider / sidepanel management (decoupled from native messaging) ----

async function getCurrentProvider() {
  const data = await chrome.storage.local.get([STORAGE_KEY]);
  return data[STORAGE_KEY] || "none";
}

// Set default on install
chrome.runtime.onInstalled.addListener(async () => {
  const existing = await getCurrentProvider();
  if (!existing || existing === undefined) {
    await chrome.storage.local.set({ [STORAGE_KEY]: "none" });
  }
});

// Handle sidePanel click -- only open if provider != none
chrome.sidePanel
  ? chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {})
  : null;

chrome.action.onClicked.addListener(async (tab) => {
  const provider = await getCurrentProvider();
  if (provider !== "none") {
    // Provider active: open sidepanel instead of popup
    // This overrides the default_popup when sidepanel is active.
    // Note: MV3 action.onClicked only fires if no default_popup is set.
    // Since we have a popup, the sidepanel is opened via the toolbar button
    // or keyboard shortcut. We handle the toggle here for programmatic access.
    await chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  }
  // If no provider, the default popup handles it.
});

// Handle messages from options page
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "provider_changed") {
    const provider = msg.provider || "none";
    console.log(`[loom-chrome] provider changed to: ${provider}`);
    // Sidepanel behavior change is handled reactively by the sidepanel loader.
    sendResponse({ ok: true });
    return false;
  }

  if (msg && msg.type === "ping_options") {
    // Options page asking if native host is alive
    sendResponse({ ok: nativePort !== null });
    return false;
  }
});

// Boot
chrome.runtime.onStartup.addListener(connectNative);
chrome.runtime.onInstalled.addListener(connectNative);
// Also try immediately when service worker first loads
connectNative();
