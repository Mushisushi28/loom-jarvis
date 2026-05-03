#!/usr/bin/env bun
// Loom Chrome MCP Server
// Exposes loom__chrome__* tools to JARVIS / Claude Code over stdio.
// Owns per-profile named pipes; bridges connect as clients.
//
// Hard rules from spec:
//  - DO NOT emit notifications/claude/channel — tool-call responses only.
//  - Use parent-pid stdin EOF workaround (Anthropic 2.1.119 stdio bug).
//  - Stable per-profile pipe names: \\.\pipe\loom-chrome-<slug>

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createServer } from "net";
import { mkdirSync, appendFileSync, statSync, renameSync, existsSync } from "fs";
import { join } from "path";

const LOG_DIR = "C:\\Users\\isaac\\.loom\\chrome\\logs";
const LOG_FILE = join(LOG_DIR, "mcp-server.log");
const LOG_OLD_FILE = join(LOG_DIR, "mcp-server.log.old");
const LOG_MAX_BYTES = 50 * 1024 * 1024; // 50MB
const REQUEST_TIMEOUT_MS = 60_000;

// ---- Log rotation at startup ----
try {
  mkdirSync(LOG_DIR, { recursive: true });
  if (existsSync(LOG_FILE)) {
    const st = statSync(LOG_FILE);
    if (st.size > LOG_MAX_BYTES) {
      try { renameSync(LOG_FILE, LOG_OLD_FILE); } catch {}
    }
  }
} catch {}

// ---- EPIPE-safe stderr/log scaffolding ----
let inUncaughtHandler = false;
let stderrBroken = false;

function safeStderrWrite(text) {
  if (stderrBroken) return;
  try {
    if (process.stderr && process.stderr.writable) {
      process.stderr.write(text);
    }
  } catch (e) {
    // Any error while writing stderr -> never try again. Silent.
    stderrBroken = true;
  }
}

function log(msg) {
  const stamp = new Date().toISOString();
  const line = `[${stamp}] ${msg}\n`;
  try {
    appendFileSync(LOG_FILE, line, "utf8");
  } catch {}
  safeStderrWrite(`loom-chrome-mcp: ${msg}\n`);
}

process.on("unhandledRejection", (e) => {
  if (inUncaughtHandler) return;
  inUncaughtHandler = true;
  try {
    const code = e && (e.code || (e.cause && e.cause.code));
    if (code === "EPIPE") {
      try { appendFileSync(LOG_FILE, `[${new Date().toISOString()}] EPIPE in unhandledRejection, exiting\n`, "utf8"); } catch {}
      process.exit(1);
      return;
    }
    log(`unhandledRejection: ${e && e.stack || e}`);
  } catch {} finally {
    inUncaughtHandler = false;
  }
});

process.on("uncaughtException", (e) => {
  if (inUncaughtHandler) return;
  inUncaughtHandler = true;
  try {
    const code = e && e.code;
    if (code === "EPIPE") {
      try { appendFileSync(LOG_FILE, `[${new Date().toISOString()}] EPIPE in uncaughtException, exiting\n`, "utf8"); } catch {}
      process.exit(1);
      return;
    }
    log(`uncaughtException: ${e && e.stack || e}`);
  } catch {} finally {
    inUncaughtHandler = false;
  }
});

// ---- Per-profile pipe registry ----
// Map<profileSlug, { socket, pending: Map<id, {resolve, reject, timer}>, requestId }>
const profiles = new Map();

function ensureProfileEntry(slug) {
  if (!profiles.has(slug)) {
    profiles.set(slug, {
      socket: null,
      pending: new Map(),
      requestId: 1,
      pipeServer: null,
    });
  }
  return profiles.get(slug);
}

function writeFramed(stream, obj) {
  const json = JSON.stringify(obj);
  const buf = Buffer.from(json, "utf-8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(buf.length, 0);
  try { stream.write(Buffer.concat([header, buf])); } catch (e) { log(`writeFramed err: ${e.message}`); }
}

class Framer {
  constructor(onMessage) { this.buf = Buffer.alloc(0); this.onMessage = onMessage; }
  feed(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32LE(0);
      if (len === 0 || len > 50_000_000) {
        log(`bad frame len ${len}, resetting buf`);
        this.buf = Buffer.alloc(0);
        return;
      }
      if (this.buf.length < 4 + len) return;
      const body = this.buf.subarray(4, 4 + len);
      this.buf = this.buf.subarray(4 + len);
      try { this.onMessage(JSON.parse(body.toString("utf-8"))); }
      catch (e) { log(`json parse err: ${e.message}`); }
    }
  }
}

// Open a named-pipe SERVER for one profile slug. Returns when listening.
function startPipeServerForProfile(slug) {
  const entry = ensureProfileEntry(slug);
  if (entry.pipeServer) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const path = `\\\\.\\pipe\\loom-chrome-${slug}`;
    const server = createServer((socket) => {
      log(`pipe[${slug}] bridge connected`);
      // Replace any prior socket
      if (entry.socket) {
        try { entry.socket.destroy(); } catch {}
      }
      entry.socket = socket;

      const framer = new Framer((msg) => {
        // bridge -> mcp
        if (msg && msg.type === "bridge_hello") {
          log(`pipe[${slug}] bridge_hello pid=${msg.pid}`);
          return;
        }
        if (msg && msg.type === "tool_response") {
          const p = entry.pending.get(msg.id);
          if (!p) {
            log(`pipe[${slug}] tool_response for unknown id ${msg.id}`);
            return;
          }
          clearTimeout(p.timer);
          entry.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || "tool error"));
          else p.resolve(msg.result);
          return;
        }
        if (msg && msg.type === "ack") {
          log(`pipe[${slug}] ack from extension`);
          return;
        }
        if (msg && msg.type === "pong") return;
        log(`pipe[${slug}] unhandled inbound type=${msg && msg.type}`);
      });
      socket.on("data", (chunk) => framer.feed(chunk));
      socket.on("close", () => {
        log(`pipe[${slug}] bridge socket closed`);
        if (entry.socket === socket) entry.socket = null;
        // Reject all pending
        for (const [id, p] of entry.pending) {
          clearTimeout(p.timer);
          p.reject(new Error(`bridge disconnected for profile=${slug}`));
        }
        entry.pending.clear();
      });
      socket.on("error", (err) => log(`pipe[${slug}] socket err: ${err.message}`));
    });

    server.on("error", (err) => {
      log(`pipe[${slug}] server error: ${err.message}`);
      reject(err);
    });

    server.listen(path, () => {
      entry.pipeServer = server;
      log(`pipe[${slug}] listening at ${path}`);
      resolve();
    });
  });
}

async function callExtensionTool(slug, tool, args, timeoutMs = REQUEST_TIMEOUT_MS) {
  await startPipeServerForProfile(slug);
  const entry = profiles.get(slug);
  if (!entry || !entry.socket) {
    throw new Error(`No bridge connected for profile="${slug}". Make sure the Loom Chrome extension is loaded in that Chrome profile and the profile has been opened at least once.`);
  }
  const id = entry.requestId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      entry.pending.delete(id);
      reject(new Error(`tool ${tool} (profile=${slug}) timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    entry.pending.set(id, { resolve, reject, timer });
    writeFramed(entry.socket, { type: "tool_request", id, tool, args: args || {} });
  });
}

function textResult(obj) {
  return {
    content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }],
  };
}

function imageResult(b64, mime) {
  return {
    content: [
      { type: "image", data: b64, mimeType: mime || "image/png" },
    ],
  };
}

// ---- Tool registration ----
const TOOLS = [
  {
    name: "loom__chrome__list_tabs",
    description: "List all tabs across all windows for the given Chrome profile. Returns array of {id,windowId,url,title,active}. Required first call before any tab-targeted op.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string", description: "Chrome profile slug (e.g. 'default', 'profile-1', 'jarvis'). Defaults to 'default'." },
      },
    },
  },
  {
    name: "loom__chrome__new_tab",
    description: "Open a new tab in the given Chrome profile. Returns the new {id,windowId,url}.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        url: { type: "string", description: "URL to open. Defaults to about:blank." },
        windowId: { type: "number", description: "Existing window to open in. Optional." },
        active: { type: "boolean", description: "Make the new tab active. Default true." },
      },
    },
  },
  {
    name: "loom__chrome__close_tab",
    description: "Close a tab by id in the given profile.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
      },
      required: ["tabId"],
    },
  },
  {
    name: "loom__chrome__switch_tab",
    description: "Activate (focus) a tab and bring its window to front in the given profile.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
      },
      required: ["tabId"],
    },
  },
  {
    name: "loom__chrome__navigate",
    description: "Navigate a tab to a URL, or 'back'/'forward' through history.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        url: { type: "string", description: "Target URL, or the literal string 'back'/'forward'." },
      },
      required: ["tabId", "url"],
    },
  },
  {
    name: "loom__chrome__screenshot",
    description: "Capture a PNG screenshot of the visible area of the given tab. Returns image content.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        format: { type: "string", enum: ["png", "jpeg"], description: "Image format (default png)." },
      },
      required: ["tabId"],
    },
  },
  {
    name: "loom__chrome__get_page_text",
    description: "Get the visible text content (innerText of body) of the tab.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
      },
      required: ["tabId"],
    },
  },
  {
    name: "loom__chrome__javascript_exec",
    description: "Execute a JavaScript expression in the page's MAIN world. The expression's value is returned.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        text: { type: "string", description: "JavaScript expression to evaluate (no 'return' needed)." },
      },
      required: ["tabId", "text"],
    },
  },
  {
    name: "loom__chrome__click",
    description: "Click at a coordinate inside the tab's viewport via the Chrome DevTools Protocol. Use loom__chrome__find_element first to get the coordinates.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "[x, y] in CSS pixels." },
        button: { type: "string", enum: ["left", "right", "middle"], description: "Mouse button. Default left." },
        clicks: { type: "number", description: "Click count (1=single, 2=double). Default 1." },
      },
      required: ["tabId", "coordinate"],
    },
  },
  {
    name: "loom__chrome__type",
    description: "Type text into the currently-focused element of the tab via Input.insertText (DevTools Protocol). Click first if needed.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        text: { type: "string" },
      },
      required: ["tabId", "text"],
    },
  },
  {
    name: "loom__chrome__key_press",
    description: "Press a single key in the focused element (e.g. 'Enter', 'Tab', 'Backspace', 'ArrowDown'). Supports modifier combos: 'ctrl+a' (select all), 'ctrl+shift+k', 'ctrl+c', 'ctrl+v', etc. Uses CDP Input.dispatchKeyEvent for OS-level modifier support.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        key: { type: "string", description: "Key name or modifier+key combo. E.g. 'Enter', 'Tab', 'ctrl+a', 'ctrl+shift+k', 'Escape'." },
      },
      required: ["tabId", "key"],
    },
  },
  {
    name: "loom__chrome__scroll",
    description: "Scroll the page by (dx, dy) pixels.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        dx: { type: "number" },
        dy: { type: "number" },
      },
      required: ["tabId"],
    },
  },
  {
    name: "loom__chrome__find_element",
    description: "Find an interactive element in the tab whose text/aria-label/placeholder/title best matches a natural-language query. Returns rect + center coords for clicking.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        query: { type: "string", description: "What to find, e.g. 'sign in button'." },
      },
      required: ["tabId", "query"],
    },
  },
  {
    name: "loom__chrome__double_click",
    description: "Double-click at a coordinate inside the tab's viewport via CDP. Useful for opening files, selecting words.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "[x, y] in CSS pixels." },
      },
      required: ["tabId", "coordinate"],
    },
  },
  {
    name: "loom__chrome__triple_click",
    description: "Triple-click at a coordinate — selects a line or paragraph in an input. Use on text inputs to select all existing text before typing.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "[x, y] in CSS pixels." },
      },
      required: ["tabId", "coordinate"],
    },
  },
  {
    name: "loom__chrome__select_all",
    description: "Select all text in the currently focused element via Ctrl+A (CDP). Call after clicking an input to select its contents.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
      },
      required: ["tabId"],
    },
  },
  {
    name: "loom__chrome__fill",
    description: "Clear an input and fill it with a value, handling React-controlled inputs by dispatching native input/change events. Optionally click coordinate first to focus. Best choice for form fields on SPAs (Supabase, Gmail, etc).",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "[x, y] to click/focus the input first. Optional if already focused." },
        value: { type: "string", description: "Value to fill into the input." },
        clear: { type: "boolean", description: "Clear existing content first (default: true)." },
      },
      required: ["tabId", "value"],
    },
  },
  {
    name: "loom__chrome__hover",
    description: "Move the mouse cursor to a coordinate without clicking. Useful for triggering hover states, tooltips, or dropdown menus.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "[x, y] in CSS pixels." },
      },
      required: ["tabId", "coordinate"],
    },
  },
  {
    name: "loom__chrome__left_click_drag",
    description: "Drag from start_coordinate to coordinate with the left mouse button held. Use for sliders, drag-and-drop targets.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number" },
        start_coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "Drag start [x, y]." },
        coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "Drag end [x, y]." },
      },
      required: ["tabId", "start_coordinate", "coordinate"],
    },
  },
  {
    name: "loom__chrome__list_profiles",
    description: "List the Chrome profiles currently connected to the loom-chrome MCP server (i.e. profiles that have the Loom Chrome extension loaded and active).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "loom__chrome__print_to_pdf",
    description: "Render the tab to a PDF using Chrome DevTools Protocol Page.printToPDF. Returns base64-encoded PDF bytes in {data: string}. The tab must be fully loaded before calling.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        tabId: { type: "number", description: "Tab to print." },
        options: {
          type: "object",
          description: "Page.printToPDF options (landscape, displayHeaderFooter, printBackground, scale, paperWidth, paperHeight, marginTop, marginBottom, marginLeft, marginRight, pageRanges, headerTemplate, footerTemplate, preferCSSPageSize, transferMode, generateTaggedPDF, generateDocumentOutline). All optional. Defaults match Chrome's print-to-PDF defaults.",
          properties: {
            landscape: { type: "boolean" },
            displayHeaderFooter: { type: "boolean" },
            printBackground: { type: "boolean" },
            scale: { type: "number" },
            paperWidth: { type: "number" },
            paperHeight: { type: "number" },
            marginTop: { type: "number" },
            marginBottom: { type: "number" },
            marginLeft: { type: "number" },
            marginRight: { type: "number" },
            pageRanges: { type: "string" },
            headerTemplate: { type: "string" },
            footerTemplate: { type: "string" },
            preferCSSPageSize: { type: "boolean" },
          },
        },
      },
      required: ["tabId"],
    },
  },
];

const TOOL_DISPATCH = {
  loom__chrome__list_tabs:      (p, a) => callExtensionTool(p, "list_tabs", a),
  loom__chrome__new_tab:        (p, a) => callExtensionTool(p, "new_tab", a),
  loom__chrome__close_tab:      (p, a) => callExtensionTool(p, "close_tab", a),
  loom__chrome__switch_tab:     (p, a) => callExtensionTool(p, "switch_tab", a),
  loom__chrome__navigate:       (p, a) => callExtensionTool(p, "navigate", a),
  loom__chrome__screenshot:     (p, a) => callExtensionTool(p, "screenshot", a, 30000),
  loom__chrome__get_page_text:  (p, a) => callExtensionTool(p, "get_page_text", a),
  loom__chrome__javascript_exec:(p, a) => callExtensionTool(p, "javascript_exec", a),
  loom__chrome__click:          (p, a) => callExtensionTool(p, "click", a),
  loom__chrome__double_click:   (p, a) => callExtensionTool(p, "double_click", a),
  loom__chrome__triple_click:   (p, a) => callExtensionTool(p, "triple_click", a),
  loom__chrome__type:           (p, a) => callExtensionTool(p, "type", a),
  loom__chrome__key_press:      (p, a) => callExtensionTool(p, "key_press", a),
  loom__chrome__select_all:     (p, a) => callExtensionTool(p, "select_all", a),
  loom__chrome__fill:           (p, a) => callExtensionTool(p, "fill", a),
  loom__chrome__scroll:         (p, a) => callExtensionTool(p, "scroll", a),
  loom__chrome__find_element:   (p, a) => callExtensionTool(p, "find_element", a),
  loom__chrome__hover:          (p, a) => callExtensionTool(p, "hover", a),
  loom__chrome__left_click_drag:(p, a) => callExtensionTool(p, "left_click_drag", a),
  loom__chrome__print_to_pdf:   (p, a) => callExtensionTool(p, "print_to_pdf", a, 45000),
};

// ---- MCP server wiring ----
const server = new Server(
  { name: "loom-chrome", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const name = req.params.name;
  const args = req.params.arguments || {};
  const profile = args.profile || "default";
  // strip "profile" from args we forward
  const { profile: _p, ...forward } = args;

  log(`call ${name} profile=${profile} args=${JSON.stringify(forward).slice(0,200)}`);

  try {
    if (name === "loom__chrome__list_profiles") {
      const slugs = [];
      for (const [slug, e] of profiles) {
        slugs.push({
          profile: slug,
          connected: !!e.socket,
          pending: e.pending.size,
        });
      }
      return textResult({ profiles: slugs });
    }

    const fn = TOOL_DISPATCH[name];
    if (!fn) throw new Error(`Unknown tool: ${name}`);

    const r = await fn(profile, forward);

    if (name === "loom__chrome__screenshot" && r && r.data) {
      return imageResult(r.data, r.mimeType);
    }
    return textResult(r);
  } catch (err) {
    log(`call ${name} error: ${err.message}`);
    return {
      isError: true,
      content: [{ type: "text", text: `Error in ${name}: ${err.message}` }],
    };
  }
});

// Pre-listen on the default-profile pipe so the bridge has somewhere to land
// even before the first MCP call. Other profiles spin up lazily on first call.
startPipeServerForProfile("default").catch((e) => log(`pre-listen default failed: ${e.message}`));

// ---- Main ----
async function main() {
  log("loom-chrome MCP boot");
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // brief grace for initialized handshake (matches loom-channel pattern)
  await new Promise((r) => setTimeout(r, 250));
  log("MCP transport connected");

  // ---- Anthropic Claude Code 2.1.119 stdin EOF workaround ----
  // (matches loom-channel server.ts — DO NOT shut down on stdin end/close)
  const parentPid = process.ppid;
  log(`stdin lifecycle handlers replaced; watching parent pid=${parentPid}`);

  process.stdin.on("end", () => log("stdin end (ignored)"));
  process.stdin.on("close", () => log("stdin close (ignored)"));

  let shutdownArmed = false;
  function shutdown(reason) {
    if (shutdownArmed) return;
    shutdownArmed = true;
    log(`shutdown (${reason})`);
    for (const [, e] of profiles) {
      try { e.pipeServer && e.pipeServer.close(); } catch {}
      try { e.socket && e.socket.destroy(); } catch {}
    }
    setTimeout(() => process.exit(0), 250);
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  const watcher = setInterval(() => {
    try { process.kill(parentPid, 0); }
    catch { shutdown(`parent pid ${parentPid} gone`); }
  }, 5000);
  watcher.unref?.();
}

main().catch((e) => { log(`fatal: ${e.stack || e}`); process.exit(1); });
