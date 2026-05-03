// loom-profile-init.js
// Runs as the FIRST module in the Loom Chrome service worker.
// Generates a stable per-profile UUID (once, persisted to chrome.storage.local).
// Sends the UUID to the native messaging host on every connect so the MCP server
// can map this Chrome profile to its named pipe: \\.\pipe\loom-chrome-<uuid>.
//
// The UUID is also exposed as globalThis.LOOM_PROFILE_SLUG for other SW modules.
//
// Self-healing: a single 1-minute periodic alarm fires every 60s for the lifetime
// of Chrome. On each tick it checks if the native port is alive; if not, it
// reconnects. Max disconnect window = 60s. No exp-backoff (MV3 stable Chrome
// silently rounds sub-1-min delayInMinutes to 1 min or drops them entirely).

// --------------------------------------------------------------------------
// TOP-LEVEL alarm + startup listeners (must be synchronous, before any await)
// --------------------------------------------------------------------------

const KEEPALIVE_ALARM = "loom-keepalive";

// Shared mutable state (module-level, survives within a SW lifetime)
let _nativePort = null;

// Ensure the periodic keepalive alarm exists (idempotent — safe to call many times).
function _ensureKeepaliveAlarm() {
  chrome.alarms.get(KEEPALIVE_ALARM, (existing) => {
    if (!existing) {
      chrome.alarms.create(KEEPALIVE_ALARM, {
        // when:Date.now() fires the first tick immediately on Chrome 120+;
        // on older builds it is clamped to 1 min from now — acceptable.
        when: Date.now(),
        periodInMinutes: 1,
      });
      console.log("[loom-profile-init] keepalive alarm created (1 min periodic)");
    }
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    const alive = !!_nativePort;
    const ts = new Date().toISOString();
    console.log("[loom-profile-init] keepalive tick " + ts + " portAlive=" + alive);
    // Stamp storage so we can debug from DevTools
    chrome.storage.local.set({ loom_keepalive_last_tick: ts, loom_keepalive_port_alive: alive });
    if (!alive) {
      console.log("[loom-profile-init] keepalive: port dead — reconnecting");
      _connectNativeHost();
    }
  }
});

// Re-create alarm on Chrome startup (alarm registry is cleared on browser restart).
// NOTE: Do NOT call _connectNativeHost() here — LOOM_PROFILE_SLUG is not yet set
// (the IIFE below resolves it from storage asynchronously). Calling connectNative
// with slug="default" as fallback triggers the native host with wrong profile hint
// and causes a "bad frame length" error that kills the bridge before the IIFE
// can reconnect with the correct slug. The IIFE handles the initial connection.
chrome.runtime.onStartup.addListener(() => {
  console.log("[loom-profile-init] onStartup — ensuring keepalive alarm");
  _ensureKeepaliveAlarm();
});

// Re-create alarm on install/update as well.
chrome.runtime.onInstalled.addListener(() => {
  console.log("[loom-profile-init] onInstalled — ensuring keepalive alarm");
  _ensureKeepaliveAlarm();
});

// _connectNativeHost is idempotent: if port already alive, no-op.
function _connectNativeHost() {
  if (_nativePort) {
    // Already connected — nothing to do.
    return;
  }

  const NATIVE_HOST = "com.loom.chrome";
  const profileUuid = globalThis.LOOM_PROFILE_SLUG || "default";
  const ts = new Date().toISOString();

  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST);
    _nativePort = port;

    chrome.storage.local.set({ loom_last_connect_attempt: ts, loom_last_connect_slug: profileUuid });
    port.postMessage({ type: "hello", profile_hint: profileUuid });
    console.log("[loom-profile-init] connected to native host at " + ts + ", sent hello profile_hint=" + profileUuid);

    port.onMessage.addListener((msg) => {
      if (msg && (msg.type === "bridge_hello" || msg.type === "hello_ack")) {
        console.log("[loom-profile-init] bridge_hello received — connection healthy");
        chrome.storage.local.set({ loom_last_hello_ack: new Date().toISOString() });
      }
      // Tool requests are handled by the IIFE dispatcher below via globalThis
      if (msg && msg.type === "tool_request" && typeof globalThis._loomDispatchTool === "function") {
        const { id, tool, args } = msg;
        globalThis._loomDispatchTool(tool, args || {})
          .then((result) => port.postMessage({ type: "tool_response", id, result }))
          .catch((e) => port.postMessage({ type: "tool_response", id, error: { message: e.message || String(e) } }));
      }
    });

    port.onDisconnect.addListener(() => {
      const err = chrome.runtime.lastError;
      const disconnectTs = new Date().toISOString();
      console.log("[loom-profile-init] native host disconnected at " + disconnectTs + (err ? ": " + err.message : ""));
      chrome.storage.local.set({ loom_last_disconnect: disconnectTs, loom_last_disconnect_reason: (err && err.message) || "unknown" });
      _nativePort = null;
      // Keepalive alarm will reconnect within 60s. No manual scheduling needed.
    });

  } catch (e) {
    const errTs = new Date().toISOString();
    console.log("[loom-profile-init] connectNative failed at " + errTs + ": " + e.message);
    chrome.storage.local.set({ loom_last_connect_error: e.message, loom_last_connect_error_ts: errTs });
    _nativePort = null;
    // Keepalive alarm will retry within 60s.
  }
}

// Expose for external callers (e.g. popup requesting a forced reconnect)
globalThis._loomReconnectNow = function() {
  // Tear down any stale port first so _connectNativeHost doesn't no-op.
  if (_nativePort) {
    try { _nativePort.disconnect(); } catch (_) {}
    _nativePort = null;
  }
  _ensureKeepaliveAlarm();
  _connectNativeHost();
};

// --------------------------------------------------------------------------
// IIFE: profile UUID init + tool dispatcher
// --------------------------------------------------------------------------

(async function loomProfileInit() {
  const STORAGE_KEY = "loom_profile_uuid";
  const NATIVE_HOST = "com.loom.chrome";

  let profileUuid;

  try {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    if (stored[STORAGE_KEY]) {
      profileUuid = stored[STORAGE_KEY];
    } else {
      // Generate a new UUID for this Chrome profile
      profileUuid = crypto.randomUUID();
      await chrome.storage.local.set({ [STORAGE_KEY]: profileUuid });
      console.log("[loom-profile-init] Generated new profile UUID:", profileUuid);
    }
  } catch (e) {
    // Fallback: use "default" so the MCP server always has something to connect to
    console.warn("[loom-profile-init] storage error, using slug 'default':", e);
    profileUuid = "default";
  }

  // Expose for other service worker modules
  globalThis.LOOM_PROFILE_SLUG = profileUuid;

  // ---- Debugger attach/detach tracking ----
  const debugAttached = new Set();

  async function ensureDebuggerAttached(tabId) {
    if (debugAttached.has(tabId)) return;
    await new Promise((resolve, reject) => {
      chrome.debugger.attach({ tabId }, "1.3", () => {
        if (chrome.runtime.lastError) {
          const msg = chrome.runtime.lastError.message || "";
          if (msg.includes("already attached")) {
            debugAttached.add(tabId);
            resolve();
            return;
          }
          reject(new Error(msg));
          return;
        }
        debugAttached.add(tabId);
        resolve();
      });
    });
  }

  chrome.tabs.onRemoved.addListener((tabId) => { debugAttached.delete(tabId); });
  chrome.debugger.onDetach.addListener((src) => { if (src && src.tabId) debugAttached.delete(src.tabId); });

  // ---- Modifier key bitmask (CDP Input spec) ----
  // Alt=1, Ctrl=2, Meta/Cmd=4, Shift=8
  function parseModifiers(keyStr) {
    // Accept: "ctrl+shift+k", "ctrl+a", "Enter", "Tab", etc.
    const parts = keyStr.toLowerCase().split("+");
    const key = parts[parts.length - 1]; // last segment is the actual key
    let modifiers = 0;
    for (const p of parts.slice(0, -1)) {
      if (p === "alt") modifiers |= 1;
      if (p === "ctrl" || p === "control") modifiers |= 2;
      if (p === "meta" || p === "cmd" || p === "win") modifiers |= 4;
      if (p === "shift") modifiers |= 8;
    }
    // Normalise common key names to CDP key names
    const keyMap = {
      "enter": "Return",
      "return": "Return",
      "tab": "Tab",
      "esc": "Escape",
      "escape": "Escape",
      "backspace": "Backspace",
      "delete": "Delete",
      "del": "Delete",
      "arrowup": "ArrowUp",
      "arrowdown": "ArrowDown",
      "arrowleft": "ArrowLeft",
      "arrowright": "ArrowRight",
      "up": "ArrowUp",
      "down": "ArrowDown",
      "left": "ArrowLeft",
      "right": "ArrowRight",
      "home": "Home",
      "end": "End",
      "pageup": "PageUp",
      "pagedown": "PageDown",
      "space": " ",
      "f1": "F1", "f2": "F2", "f3": "F3", "f4": "F4",
      "f5": "F5", "f6": "F6", "f7": "F7", "f8": "F8",
      "f9": "F9", "f10": "F10", "f11": "F11", "f12": "F12",
    };
    const normalised = keyMap[key] || (key.length === 1 ? key : key.charAt(0).toUpperCase() + key.slice(1));
    return { key: normalised, modifiers };
  }

  // ---- Tool dispatcher: handles tool_request messages from MCP via bridge ----
  async function dispatchTool(tool, args) {
    switch (tool) {
      case "list_tabs": {
        const tabs = await chrome.tabs.query({});
        return tabs.map(t => ({
          id: t.id,
          windowId: t.windowId,
          url: t.url,
          title: t.title,
          active: t.active,
        }));
      }
      case "new_tab": {
        const createProps = {};
        if (args.url) createProps.url = args.url;
        if (typeof args.windowId === "number") createProps.windowId = args.windowId;
        if (typeof args.active === "boolean") createProps.active = args.active;
        const tab = await chrome.tabs.create(createProps);
        return { id: tab.id, windowId: tab.windowId, url: tab.url };
      }
      case "close_tab": {
        await chrome.tabs.remove(args.tabId);
        return { success: true };
      }
      case "switch_tab": {
        const tab = await chrome.tabs.get(args.tabId);
        await chrome.tabs.update(args.tabId, { active: true });
        if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
        return { success: true };
      }
      case "navigate": {
        const tabId = args.tabId;
        if (args.url === "back") {
          await chrome.tabs.goBack(tabId);
        } else if (args.url === "forward") {
          await chrome.tabs.goForward(tabId);
        } else {
          await chrome.tabs.update(tabId, { url: args.url });
        }
        return { success: true };
      }
      case "screenshot": {
        const fmt = args.format === "jpeg" ? "jpeg" : "png";
        // captureVisibleTab needs the tab to be active in its window
        const tab = await chrome.tabs.get(args.tabId);
        await chrome.tabs.update(args.tabId, { active: true });
        const data = await chrome.tabs.captureVisibleTab(tab.windowId, { format: fmt, quality: 90 });
        const b64 = data.replace(/^data:[^;]+;base64,/, "");
        return { data: b64, mimeType: fmt === "jpeg" ? "image/jpeg" : "image/png" };
      }
      case "get_page_text": {
        const results = await chrome.scripting.executeScript({
          target: { tabId: args.tabId },
          func: () => document.body ? document.body.innerText : "",
        });
        return { text: (results && results[0] && results[0].result) || "" };
      }
      case "javascript_exec": {
        // Use chrome.debugger Runtime.evaluate — bypasses page CSP (no unsafe-eval needed).
        // chrome.debugger has elevated privileges so it runs in the main world regardless of
        // the page's Content-Security-Policy. This is the same CDP path used by click/key_press.
        const tabId = args.tabId;
        await ensureDebuggerAttached(tabId);
        const { result, exceptionDetails } = await new Promise((resolve, reject) => {
          chrome.debugger.sendCommand(
            { tabId },
            "Runtime.evaluate",
            {
              expression: args.text,
              returnByValue: true,   // JSON-serialize the result
              awaitPromise: true,    // handle async expressions
              userGesture: true,     // treat as user-initiated (needed for some APIs)
            },
            (res) => {
              if (chrome.runtime.lastError) {
                return reject(new Error(chrome.runtime.lastError.message || "debugger error"));
              }
              resolve(res || {});
            }
          );
        });
        if (exceptionDetails) {
          const msg = exceptionDetails.exception?.description || exceptionDetails.text || "evaluation threw";
          return { __error: msg };
        }
        // result.type tells us how to return the value
        return { result: result?.value };
        // Note: do NOT detach debugger — the session is shared with click/type/key_press tools.
      }

      // ---- click: use chrome.debugger Input.dispatchMouseEvent for real CDP events ----
      case "click": {
        const tabId = args.tabId;
        await ensureDebuggerAttached(tabId);
        const [x, y] = args.coordinate || [0, 0];
        const btn = args.button || "left";
        const clicks = args.clicks || 1;
        await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
        for (let i = 0; i < clicks; i++) {
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
            type: "mousePressed", x, y, button: btn, clickCount: i + 1,
          });
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
            type: "mouseReleased", x, y, button: btn, clickCount: i + 1,
          });
        }
        if (btn === "right") {
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
            type: "mousePressed", x, y, button: "right", clickCount: 1,
          });
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
            type: "mouseReleased", x, y, button: "right", clickCount: 1,
          });
        }
        return { success: true, clicked: [x, y], button: btn, clicks };
      }

      // ---- double_click: convenience (2 rapid clicks) ----
      case "double_click": {
        const tabId = args.tabId;
        await ensureDebuggerAttached(tabId);
        const [x, y] = args.coordinate || [0, 0];
        for (let i = 1; i <= 2; i++) {
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
            type: "mousePressed", x, y, button: "left", clickCount: i,
          });
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
            type: "mouseReleased", x, y, button: "left", clickCount: i,
          });
        }
        return { success: true, double_clicked: [x, y] };
      }

      // ---- triple_click: select a line/word in an input ----
      case "triple_click": {
        const tabId = args.tabId;
        await ensureDebuggerAttached(tabId);
        const [x, y] = args.coordinate || [0, 0];
        for (let i = 1; i <= 3; i++) {
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
            type: "mousePressed", x, y, button: "left", clickCount: i,
          });
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
            type: "mouseReleased", x, y, button: "left", clickCount: i,
          });
        }
        return { success: true, triple_clicked: [x, y] };
      }

      // ---- type: use Input.insertText for fast bulk text entry ----
      case "type": {
        const tabId = args.tabId;
        await ensureDebuggerAttached(tabId);
        const text = args.text || "";
        // insertText sends the whole string at once — much faster than char-by-char
        await chrome.debugger.sendCommand({ tabId }, "Input.insertText", { text });
        return { success: true, typed: text.length };
      }

      // ---- key_press: supports modifiers via "ctrl+a", "ctrl+shift+k", etc. ----
      case "key_press": {
        const tabId = args.tabId;
        await ensureDebuggerAttached(tabId);
        const keyStr = args.key || args.text || "Return";
        const { key, modifiers } = parseModifiers(keyStr);

        // Build windowsVirtualKeyCode for common keys so CDP can dispatch OS-level shortcuts
        const vkMap = {
          "Return": 13, "Tab": 9, "Escape": 27, "Backspace": 8, "Delete": 46,
          "ArrowUp": 38, "ArrowDown": 40, "ArrowLeft": 37, "ArrowRight": 39,
          "Home": 36, "End": 35, "PageUp": 33, "PageDown": 34,
          " ": 32, "F1": 112, "F2": 113, "F3": 114, "F4": 115,
          "F5": 116, "F6": 117, "F7": 118, "F8": 119, "F9": 120, "F10": 121, "F11": 122, "F12": 123,
          // alpha: A=65..Z=90
        };
        let windowsVirtualKeyCode = vkMap[key];
        if (!windowsVirtualKeyCode && key.length === 1) {
          windowsVirtualKeyCode = key.toUpperCase().charCodeAt(0);
        }

        const evt = { type: "keyDown", key, modifiers };
        if (windowsVirtualKeyCode) evt.windowsVirtualKeyCode = windowsVirtualKeyCode;
        if (windowsVirtualKeyCode) evt.nativeVirtualKeyCode = windowsVirtualKeyCode;
        // For printable single chars, include text so browser sees the character
        if (key.length === 1 && modifiers === 0) evt.text = key;

        await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", evt);
        await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", {
          ...evt,
          type: "keyUp",
          text: undefined,
        });
        return { success: true, key, modifiers };
      }

      // ---- select_all: selects all text in the focused element ----
      case "select_all": {
        const tabId = args.tabId;
        await ensureDebuggerAttached(tabId);
        // Ctrl+A via CDP
        await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", {
          type: "keyDown", key: "a", modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65,
        });
        await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", {
          type: "keyUp", key: "a", modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65,
        });
        return { success: true };
      }

      // ---- fill: clear + type, handles React-controlled inputs ----
      case "fill": {
        const tabId = args.tabId;
        const value = args.value || "";
        const shouldClear = args.clear !== false; // default true

        // Step 1: click the element to focus it (coordinate or center of find_element result)
        let coords = args.coordinate;
        if (!coords && typeof args.ref === "string") {
          // future: ref-based find; for now require coordinate
          coords = null;
        }
        if (coords) {
          await ensureDebuggerAttached(tabId);
          const [x, y] = coords;
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
        }

        // Step 2: select all existing text and delete it
        if (shouldClear) {
          await ensureDebuggerAttached(tabId);
          // ctrl+a
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", {
            type: "keyDown", key: "a", modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65,
          });
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", {
            type: "keyUp", key: "a", modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65,
          });
          // Backspace to delete selection
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", {
            type: "keyDown", key: "Backspace", windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8,
          });
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", {
            type: "keyUp", key: "Backspace", windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8,
          });

          // Also try the React-native-setter approach via scripting as backup
          await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
              const el = document.activeElement;
              if (!el) return;
              // React-controlled inputs: use native value setter to bypass React's synthetic events
              const inputProto = window.HTMLInputElement ? Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value") : null;
              const textProto = window.HTMLTextAreaElement ? Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value") : null;
              const proto = (el.tagName === "INPUT" ? inputProto : el.tagName === "TEXTAREA" ? textProto : null);
              if (proto && proto.set) {
                proto.set.call(el, "");
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
              } else if (el.isContentEditable) {
                el.textContent = "";
                el.dispatchEvent(new Event("input", { bubbles: true }));
              }
            },
          });
        }

        // Step 3: type the new value via Input.insertText
        await ensureDebuggerAttached(tabId);
        if (value) {
          await chrome.debugger.sendCommand({ tabId }, "Input.insertText", { text: value });
          // Fire input/change events so React sees the update
          await chrome.scripting.executeScript({
            target: { tabId },
            func: (v) => {
              const el = document.activeElement;
              if (!el) return;
              const inputProto = window.HTMLInputElement ? Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value") : null;
              const textProto = window.HTMLTextAreaElement ? Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value") : null;
              const proto = (el.tagName === "INPUT" ? inputProto : el.tagName === "TEXTAREA" ? textProto : null);
              if (proto && proto.set) {
                proto.set.call(el, v);
              }
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
            },
            args: [value],
          });
        }

        return { success: true, filled: value };
      }

      case "scroll": {
        const dx = args.dx || 0;
        const dy = args.dy || 0;
        await chrome.scripting.executeScript({
          target: { tabId: args.tabId },
          func: (dx, dy) => window.scrollBy(dx, dy),
          args: [dx, dy],
        });
        return { success: true };
      }

      // ---- find_element: improved to skip off-screen + iframe elements ----
      case "find_element": {
        const results = await chrome.scripting.executeScript({
          target: { tabId: args.tabId },
          func: (query) => {
            const q = query.toLowerCase();
            const vw = window.innerWidth;
            const vh = window.innerHeight;

            function isVisible(el) {
              // Skip hidden elements
              const style = window.getComputedStyle(el);
              if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
              // Skip elements with zero size
              const r = el.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) return false;
              // Skip elements entirely off viewport
              if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) return false;
              // Skip elements inside iframes (they report iframe-local rects, not page rects)
              // Check if element's root is the main document
              if (el.ownerDocument !== document) return false;
              return true;
            }

            const candidates = Array.from(document.querySelectorAll(
              'a,button,input,select,textarea,[role="button"],[role="link"],[role="menuitem"],[role="option"],[role="checkbox"],[role="radio"],[role="tab"],[tabindex]'
            ));

            let best = null, bestScore = -1;
            for (const el of candidates) {
              if (!isVisible(el)) continue;
              const text = (el.textContent || el.value || "").trim().toLowerCase();
              const label = (el.getAttribute("aria-label") || "").toLowerCase();
              const placeholder = (el.getAttribute("placeholder") || "").toLowerCase();
              const title = (el.getAttribute("title") || "").toLowerCase();
              const name = (el.getAttribute("name") || "").toLowerCase();
              const id = (el.getAttribute("id") || "").toLowerCase();
              const combined = [text, label, placeholder, title, name, id].join(" ");
              let score = 0;
              // Exact full match scores highest
              if (text === q || label === q || placeholder === q) score += 30;
              // Contains full query
              if (combined.includes(q)) score += 10;
              // Word-by-word partial
              for (const word of q.split(/\s+/).filter(Boolean)) {
                if (combined.includes(word)) score += 5;
              }
              // Prefer interactive elements
              const tag = el.tagName.toLowerCase();
              if (tag === "button" || tag === "input" || tag === "textarea" || tag === "select") score += 3;
              if (tag === "a") score += 1;

              if (score > bestScore) { bestScore = score; best = el; }
            }

            if (!best || bestScore <= 0) return null;
            const r = best.getBoundingClientRect();
            // Center uses viewport-relative coords (what CDP Input expects)
            return {
              rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
              center: [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)],
              tag: best.tagName.toLowerCase(),
              text: (best.textContent || best.value || "").trim().slice(0, 100),
              score: bestScore,
            };
          },
          args: [args.query],
        });
        return (results && results[0] && results[0].result) || null;
      }

      // ---- hover: move mouse to coordinate without clicking ----
      case "hover": {
        const tabId = args.tabId;
        await ensureDebuggerAttached(tabId);
        const [x, y] = args.coordinate || [0, 0];
        await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
        return { success: true, hovered: [x, y] };
      }

      // ---- left_click_drag: drag from start to end ----
      case "left_click_drag": {
        const tabId = args.tabId;
        await ensureDebuggerAttached(tabId);
        const [sx, sy] = args.start_coordinate || [0, 0];
        const [ex, ey] = args.coordinate || [0, 0];
        await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mouseMoved", x: sx, y: sy, button: "none" });
        await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mousePressed", x: sx, y: sy, button: "left", clickCount: 1 });
        // Interpolate a few intermediate points for smoother drag
        const steps = 5;
        for (let i = 1; i <= steps; i++) {
          const ix = Math.round(sx + (ex - sx) * i / steps);
          const iy = Math.round(sy + (ey - sy) * i / steps);
          await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mouseMoved", x: ix, y: iy, button: "left" });
        }
        await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", { type: "mouseReleased", x: ex, y: ey, button: "left", clickCount: 1 });
        return { success: true, dragged: { from: [sx, sy], to: [ex, ey] } };
      }

      default:
        throw new Error("Unknown tool: " + tool);
    }
  }

  // Expose dispatchTool globally so the top-level port.onMessage handler can call it
  // (the top-level code runs synchronously before this IIFE resolves, so we assign
  //  globalThis._loomDispatchTool here once dispatchTool is defined above).
  globalThis._loomDispatchTool = dispatchTool;

  // Initial native connection — profile UUID is now resolved, set slug first
  // _connectNativeHost() reads globalThis.LOOM_PROFILE_SLUG which was set above.
  // If a port was opened earlier by onStartup (with slug="default"), tear it down
  // and reconnect with the real UUID now that storage has resolved.
  if (_nativePort) {
    try { _nativePort.disconnect(); } catch (_) {}
    _nativePort = null;
  }
  _connectNativeHost();

  // Ensure keepalive alarm is running (idempotent, safe to call again here).
  _ensureKeepaliveAlarm();

  // Listen for messages from the extension popup/sidepanel requesting the slug
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "LOOM_GET_PROFILE_SLUG") {
      sendResponse({ profileSlug: profileUuid });
      return true;
    }
    // Handle custom provider updates from loom-providers.html
    if (msg && msg.type === "LOOM_PROVIDERS_UPDATED") {
      console.log("[loom-profile-init] custom providers updated:", JSON.stringify(msg.state).slice(0, 200));
      // Future: apply routing override here
      sendResponse({ ok: true });
      return true;
    }
  });
})();
