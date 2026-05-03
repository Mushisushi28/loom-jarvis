#!/usr/bin/env node
// Loom Chrome - native messaging host
// Bridges Chrome extension stdin/stdout to a per-profile named pipe.
//
// Protocol with extension (Chrome native messaging):
//   4-byte LE length + JSON body, both directions.
//
// Protocol with MCP server (named pipe):
//   4-byte LE length + JSON body, both directions.
//
// Profile detection:
//   1. Wait for first {type:"hello", profile_hint} message from extension.
//   2. Walk parent process chain via Win32 API to find Chrome.exe and parse
//      its --profile-directory command-line argument. Use that as the slug.
//   3. Fall back to email-derived slug if Win32 walk fails.
//
// Pipe naming: \\.\pipe\loom-chrome-<slug>
// Bridge ALWAYS connects as a CLIENT to the pipe; the MCP server listens.
// If the MCP server isn't up yet, the bridge retries with backoff.

import { createConnection } from "net";
import { spawnSync, execFileSync } from "child_process";
import { homedir } from "os";
import { basename, dirname, join } from "path";
import { mkdirSync, appendFileSync, readFileSync } from "fs";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOG_DIR = "C:\\Users\\isaac\\.loom\\chrome\\logs";
const LOG_FILE = join(LOG_DIR, "bridge.log");
const PIPE_RETRY_MS = 500;
const PIPE_RETRY_MAX_MS = 8000;

// ---- Logging (stderr + file; never stdout — that's the Chrome wire) ----
function log(msg) {
  const stamp = new Date().toISOString();
  const line = `[${stamp}] [pid=${process.pid}] ${msg}\n`;
  try {
    mkdirSync(LOG_DIR, { recursive: true });
    appendFileSync(LOG_FILE, line, "utf8");
  } catch {}
  try { if (process.stderr.writable) process.stderr.write(line); } catch {}
}

process.on("uncaughtException", (e) => log(`uncaughtException: ${e && e.stack || e}`));
process.on("unhandledRejection", (e) => log(`unhandledRejection: ${e}`));

// ---- Win32: snapshot all processes in ONE call, walk locally ----

/**
 * Fetch a snapshot of ALL running processes in one PowerShell call.
 * Returns Map<pid:number, {pid, ppid, name, cmdline}>.
 * One call avoids per-hop latency and gives a consistent view.
 */
function snapshotAllProcs() {
  const ps = `Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress`;
  const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  let arr = JSON.parse(out);
  if (!Array.isArray(arr)) arr = [arr];
  const map = new Map();
  for (const p of arr) {
    const pid = Number(p.ProcessId);
    map.set(pid, {
      pid,
      ppid: Number(p.ParentProcessId) || 0,
      name: (p.Name || "").toLowerCase(),
      cmdline: p.CommandLine || "",
    });
  }
  return map;
}

function parseProfileDirArg(cmdline) {
  if (!cmdline) return null;
  const m = cmdline.match(/--profile-directory=("([^"]+)"|(\S+))/);
  if (!m) return null;
  return (m[2] || m[3] || "").trim();
}

function slugify(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "default";
}

function isChromeExe(name) {
  return name === "chrome.exe" || name.endsWith("\\chrome.exe");
}

/**
 * Walk THIS bridge's specific ancestor chain to find the Chrome broker for
 * this profile. Returns the profile slug string, or null on failure.
 *
 * Algorithm:
 *   1. Walk from startPid upward via ppid in procMap.
 *   2. Track every chrome.exe seen. Stop when the parent is non-chrome (or
 *      unknown / pid <= 4). The LAST chrome.exe before exiting the chrome
 *      subtree is the broker for this profile.
 *   3. Inspect broker cmdline:
 *      - Has --profile-directory=X  → slugify(X)
 *      - No --profile-directory AND no --type= flag → "default"
 *        (Chrome omits --profile-directory for Default; broker has no --type=)
 *      - Has --type= but no --profile-directory → not a real broker (bail)
 *   4. On bail or walk failure → return null (caller falls back to hint).
 *
 * @param {number} startPid  - bridge's own pid (process.pid)
 * @param {Map}    procMap   - Map<pid, {pid,ppid,name,cmdline}> from snapshotAllProcs()
 * @param {number} [maxHops] - safety cap on walk depth (default 12)
 */
function strictAncestorWalk(startPid, procMap, maxHops = 12) {
  const chainPids = [];        // all pids visited, for logging
  let lastChrome = null;       // last chrome.exe proc seen during walk
  let pid = startPid;

  for (let hop = 0; hop <= maxHops; hop++) {
    const proc = procMap.get(pid);
    if (!proc) {
      // PID not in snapshot (terminated or inaccessible)
      break;
    }
    chainPids.push(pid);

    if (isChromeExe(proc.name)) {
      lastChrome = proc;
    }

    const ppid = proc.ppid;
    const parentProc = procMap.get(ppid);
    const parentIsChrome = parentProc && isChromeExe(parentProc.name);

    if (!ppid || ppid === pid || ppid <= 4 || !parentProc) {
      // Reached the top of the visible process tree
      break;
    }

    if (isChromeExe(proc.name) && !parentIsChrome) {
      // This chrome.exe's parent is NOT chrome — this IS the broker
      break;
    }

    pid = ppid;
  }

  // Build readable chain for log
  const chainStr = chainPids.join("→");

  if (!lastChrome) {
    log(`strictAncestorWalk: no chrome.exe found in ancestor chain from pid=${startPid}. chain=${chainStr}`);
    return null;
  }

  const broker = lastChrome;
  const profileDir = parseProfileDirArg(broker.cmdline);

  if (profileDir) {
    const slug = slugify(profileDir);
    log(`ancestor_chain: ${chainStr}, broker_pid=${broker.pid}, broker_cmdline="${broker.cmdline.slice(0, 120)}..." → slug="${slug}"`);
    return slug;
  }

  // No --profile-directory in broker cmdline. Check whether this looks like
  // a real broker (browser process) vs a utility/renderer/extension child.
  // Real broker: no --type= flag. Child helper: has --type=<something>.
  const hasTypeFlag = /--type=\S+/.test(broker.cmdline);
  if (!hasTypeFlag) {
    // This is the Default profile broker (Chrome omits --profile-directory for Default)
    log(`ancestor_chain: ${chainStr}, broker_pid=${broker.pid}, no --profile-directory, no --type= → slug="default"`);
    return "default";
  }

  // Broker has --type= which means it's not actually the top-level broker
  // (walk may have stopped early). Return null and fall back.
  log(`ancestor_chain: ${chainStr}, broker_pid=${broker.pid}, has --type= but no --profile-directory — walk ambiguous, falling back`);
  return null;
}

// Load UUID-to-slug mapping from uuid-slugs.json (co-located with this script).
// This file maps per-profile chrome.storage.local UUIDs to canonical pipe slugs.
// It allows multi-profile detection when Chrome runs as single-instance (one broker PID
// that always reports --profile-directory=Default regardless of which profile a bridge
// process belongs to).
function loadUuidSlugMap() {
  try {
    const mapPath = join(__dirname, "uuid-slugs.json");
    const raw = readFileSync(mapPath, "utf8");
    return JSON.parse(raw);
  } catch (e) {
    log(`uuid-slugs.json load failed: ${e.message}`);
    return {};
  }
}

function detectProfileSlug(profileHint) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  // Literal slug pattern: "default" or "profile-N" (case-insensitive)
  const literalSlugPattern = /^(default|profile-\d+)$/i;

  // Step 1: Check UUID-to-slug mapping file FIRST (highest priority).
  // This correctly handles Chrome single-instance multi-profile where the Win32
  // ancestor walk always finds the same broker (--profile-directory=Default).
  if (profileHint && uuidPattern.test(profileHint.trim())) {
    const uuidMap = loadUuidSlugMap();
    const mappedSlug = uuidMap[profileHint.trim()];
    if (mappedSlug) {
      log(`profile via uuid-slugs.json: "${profileHint}" -> slug="${mappedSlug}"`);
      return mappedSlug;
    }
    log(`profile hint UUID not in uuid-slugs.json: "${profileHint}", will try Win32 walk`);
  }

  // Step 1.5: Trust literal slug patterns (e.g. "default", "profile-1") sent directly
  // by the extension. When Chrome runs as a single instance, all bridge processes share
  // the same broker PID, so the Win32 ancestor walk always resolves to "default" — it
  // cannot distinguish profiles. The extension's profile_hint IS authoritative here.
  if (profileHint && literalSlugPattern.test(profileHint.trim())) {
    const slug = profileHint.trim().toLowerCase();
    log(`profile via literal slug hint (trusted): "${profileHint}" -> slug="${slug}"`);
    return slug;
  }

  // Step 2: Win32 strict ancestor walk (works when profiles have distinct broker PIDs).
  try {
    log(`profile detect: snapshotting all procs for strict ancestor walk (bridge_pid=${process.pid}, ppid=${process.ppid})`);
    const procMap = snapshotAllProcs();
    const slug = strictAncestorWalk(process.pid, procMap);
    if (slug !== null) {
      return slug;
    }
    log(`profile detect: strictAncestorWalk returned null, falling back to hint`);
  } catch (e) {
    log(`win32 profile detect failed: ${e.message}`);
  }

  // Step 3: UUID-based fallback (unknown UUID — use first 8 chars as slug).
  if (profileHint && uuidPattern.test(profileHint.trim())) {
    const slug = profileHint.trim().slice(0, 8);
    log(`profile via uuid hint (unmapped): "${profileHint}" -> slug="${slug}"`);
    return slug;
  }

  // Step 4: Email-derived slug (legacy) or final default.
  if (profileHint && typeof profileHint === "string") {
    const local = profileHint.split("@")[0];
    const slug = slugify(local);
    log(`profile via fallback email hint: "${profileHint}" -> slug="${slug}"`);
    return slug;
  }

  log("profile detect: no signal, defaulting to 'default'");
  return "default";
}

// ---- Length-prefixed framing ----
function writeFramed(stream, obj) {
  const json = JSON.stringify(obj);
  const buf = Buffer.from(json, "utf-8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(buf.length, 0);
  try { stream.write(Buffer.concat([header, buf])); } catch (e) { log(`writeFramed err: ${e.message}`); }
}

// Generic incremental parser for length-prefixed JSON.
class Framer {
  constructor(onMessage) { this.buf = Buffer.alloc(0); this.onMessage = onMessage; }
  feed(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32LE(0);
      if (len === 0 || len > 50_000_000) {
        log(`bad frame length ${len}, resetting buffer`);
        this.buf = Buffer.alloc(0);
        return;
      }
      if (this.buf.length < 4 + len) return;
      const body = this.buf.subarray(4, 4 + len);
      this.buf = this.buf.subarray(4 + len);
      try {
        const msg = JSON.parse(body.toString("utf-8"));
        this.onMessage(msg);
      } catch (e) {
        log(`JSON parse err: ${e.message}`);
      }
    }
  }
}

// ---- Main ----
let pipeClient = null;
let pipeReady = false;
let pipeQueue = [];
let pipePath = null;
let profileSlug = null;
let helloReceived = false;
let pipeRetryMs = PIPE_RETRY_MS;

function flushPipeQueue() {
  if (!pipeReady || !pipeClient) return;
  while (pipeQueue.length) {
    const m = pipeQueue.shift();
    writeFramed(pipeClient, m);
  }
}

function connectPipe() {
  if (!pipePath) return;
  log(`pipe connect attempt -> ${pipePath}`);
  pipeClient = createConnection(pipePath, () => {
    log(`pipe connected: ${pipePath}`);
    pipeReady = true;
    pipeRetryMs = PIPE_RETRY_MS;
    // Tell MCP about this connection (which profile)
    writeFramed(pipeClient, { type: "bridge_hello", profile: profileSlug, ts: Date.now(), pid: process.pid });
    flushPipeQueue();
  });

  const pipeFramer = new Framer((msg) => {
    // Pipe -> Chrome extension (over stdout). Skip our own internal frames.
    if (msg && (msg.type === "_pipe_internal_" || msg.type === "ping")) {
      if (msg.type === "ping") writeFramed(pipeClient, { type: "pong", ts: Date.now() });
      return;
    }
    writeFramed(process.stdout, msg);
  });
  pipeClient.on("data", (chunk) => pipeFramer.feed(chunk));
  pipeClient.on("error", (err) => {
    log(`pipe error: ${err.message}`);
    pipeReady = false;
  });
  pipeClient.on("close", () => {
    log("pipe closed");
    pipeReady = false;
    pipeClient = null;
    const ms = pipeRetryMs;
    pipeRetryMs = Math.min(pipeRetryMs * 2, PIPE_RETRY_MAX_MS);
    setTimeout(connectPipe, ms);
  });
}

// Stdin <- Chrome extension
const stdinFramer = new Framer((msg) => {
  if (!helloReceived && msg && msg.type === "hello") {
    helloReceived = true;
    profileSlug = detectProfileSlug(msg.profile_hint);
    pipePath = `\\\\.\\pipe\\loom-chrome-${profileSlug}`;
    log(`hello received from ext, profile_hint=${msg.profile_hint || "(none)"}, slug=${profileSlug}`);
    writeFramed(process.stdout, { type: "ack", profile_id: profileSlug, ts: Date.now() });
    connectPipe();
    return;
  }

  // Anything else routes to the pipe
  if (pipeReady && pipeClient) {
    writeFramed(pipeClient, msg);
  } else {
    pipeQueue.push(msg);
    if (pipeQueue.length > 200) pipeQueue.shift();
  }
});

process.stdin.on("data", (chunk) => stdinFramer.feed(chunk));
process.stdin.on("end", () => {
  log("stdin end (Chrome disconnected) — exiting");
  setTimeout(() => process.exit(0), 200);
});
process.stdin.on("close", () => {
  log("stdin close — exiting");
  setTimeout(() => process.exit(0), 200);
});

log(`loom-bridge boot, ppid=${process.ppid}, argv=${JSON.stringify(process.argv.slice(2))}`);

// Heartbeat (debug only — every 60s prove we're alive)
setInterval(() => log(`alive, helloReceived=${helloReceived}, pipeReady=${pipeReady}, profileSlug=${profileSlug}`), 60000).unref?.();
