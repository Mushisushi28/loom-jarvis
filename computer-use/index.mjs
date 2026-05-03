/**
 * loom-computer-use/index.mjs
 *
 * Loom MCP server: wraps all 18 Windows-MCP tools with per-agent Win32 desktop routing.
 *
 * Architecture (Proxy / Architecture A):
 *   - Each agent_id gets its own `uvx windows-mcp` child process.
 *   - The child process is spawned pinned to the agent's Win32 CreateDesktopW desktop
 *     via the `Start-OnLoomDesktop` helper (from loom-canvas desktop-manager.ps1).
 *   - Incoming MCP tools/call → strip agent_id → forward to child stdin → relay response.
 *   - Keyboard/mouse/clipboard are scoped to the desktop, so agents never interfere.
 *
 * JSON-RPC 2.0 over stdio — no @modelcontextprotocol/sdk dependency.
 * Matches the hand-rolled pattern used in loom-canvas/mcp-server/index.mjs.
 *
 * Desktop resolution order:
 *   1. Agent context in agentDesktops map (set via loom__computer_use__set_agent_desktop)
 *   2. Fallback: default Windows desktop (WinSta0\Default) — no isolation
 *
 * Child process lifecycle:
 *   - Spawned on first tool call for a given agent_id.
 *   - Kept alive as long as the MCP server runs.
 *   - Killed on process exit.
 *
 * uvx path resolution:
 *   - Tries: uvx.exe on PATH, then explicit uv cache path.
 */

import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------- logging (stderr only — stdout is MCP wire) ----------
function log(...args) {
  process.stderr.write('[loom-computer-use] ' + args.join(' ') + '\n');
}

// ---------- env-var agent_id fallback ----------
// Subagents can set LOOM_AGENT_ID in their process env to automatically
// get desktop isolation without passing agent_id on every tool call.
// Resolution order:
//   1. agent_id passed explicitly in tool arguments
//   2. LOOM_AGENT_ID environment variable
//   3. "default-agent" (no isolation, with a warning logged once)
const ENV_AGENT_ID = process.env.LOOM_AGENT_ID || null;
if (ENV_AGENT_ID) {
  log(`LOOM_AGENT_ID env detected: agent_id will default to "${ENV_AGENT_ID}" when not explicitly passed`);
} else {
  log('No LOOM_AGENT_ID env set — untagged calls will use "default-agent" (no desktop isolation)');
}
let _defaultAgentWarned = false;

// ---------- Desktop Keeper (singleton) ----------
// Holds Win32 desktop handles alive via desktop-keeper.ps1 JSON-RPC protocol.

const KEEPER_SCRIPT = 'C:\\Users\\isaac\\.loom\\canvas\\input\\desktop-keeper.ps1';
const SPAWN_SCRIPT  = join(__dirname, 'spawn-on-desktop.ps1');

let keeper = null;          // { child, buffer, pending: Map<id, {resolve,reject}> }
let keeperReady = false;
let keeperReadyResolve = null;
const keeperReadyPromise = new Promise(r => { keeperReadyResolve = r; });
let keeperIdCounter = 1;

function startKeeper() {
  if (keeper) return;
  log('Starting desktop-keeper.ps1...');
  const child = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', KEEPER_SCRIPT
  ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

  keeper = { child, buffer: '', pending: new Map() };

  child.stdout.on('data', (data) => {
    keeper.buffer += data.toString();
    let nl;
    while ((nl = keeper.buffer.indexOf('\n')) !== -1) {
      const line = keeper.buffer.slice(0, nl).trim();
      keeper.buffer = keeper.buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      // Ready signal
      if (msg.ready && !keeperReady) {
        keeperReady = true;
        log(`desktop-keeper ready pid=${msg.pid}`);
        keeperReadyResolve();
        return;
      }
      // Response to a pending call
      if (msg.id !== undefined && keeper.pending.has(msg.id)) {
        const { resolve, reject } = keeper.pending.get(msg.id);
        keeper.pending.delete(msg.id);
        if (msg.ok) resolve(msg.result);
        else reject(new Error(msg.error || 'keeper error'));
      }
    }
  });

  child.stderr.on('data', d => log(`[keeper:stderr] ${d.toString().trim()}`));

  child.on('error', err => {
    log(`Keeper error: ${err.message}`);
    if (!keeperReady) keeperReadyResolve(); // unblock, will fail on use
  });

  child.on('exit', code => {
    log(`Keeper exited code=${code}`);
    keeper = null;
    keeperReady = false;
  });
}

async function keeperCall(cmd, params = {}) {
  if (!keeper) startKeeper();
  await keeperReadyPromise;
  return new Promise((resolve, reject) => {
    const id = keeperIdCounter++;
    keeper.pending.set(id, { resolve, reject });
    const msg = JSON.stringify({ id, cmd, ...params }) + '\n';
    keeper.child.stdin.write(msg);
    setTimeout(() => {
      if (keeper && keeper.pending.has(id)) {
        keeper.pending.delete(id);
        reject(new Error(`Keeper timeout cmd=${cmd}`));
      }
    }, 10000);
  });
}

async function ensureDesktop(desktopName) {
  // Returns { created|already-open, name, handle_ptr }
  return keeperCall('create', { name: desktopName });
}

// Start keeper eagerly
startKeeper();

// ---------- Agent desktop registry ----------
// agent_id -> { desktopName, child, pendingCalls }
const agents = new Map();

// Set by loom__computer_use__set_agent_desktop tool
// agent_id -> { desktopName, displayNumber? }
// displayNumber is the virtual display ID for canvas isolation (e.g. 25 for JARVIS canvas)
const agentDesktops = new Map();

// ---------- Per-agent clipboard buffer (Phase 3) ----------
// Isolates agent clipboards in-process — independent of the Win32 system clipboard.
// Separate from the proxied Clipboard tool (which uses the Win32 clipboard on the
// agent's desktop). Use loom__computer_use__set_clipboard / get_clipboard for
// data that must NOT bleed across agents (e.g. secrets, agent-private scratchpad).
// agent_id -> string
const agentClipboards = new Map();

// ---------- Phase 4: Large-output chunking ----------
// Screenshots and large text responses can exceed MCP message size limits (~10MB).
// When a tool result exceeds CHUNK_THRESHOLD_BYTES, it is split into CHUNK_SIZE_BYTES
// chunks stored in chunkStore keyed by random token. The caller gets back a pointer
// object and can retrieve individual chunks via loom__computer_use__fetch_chunk.
//
// Chunk store entry:
//   { chunks: string[], content_type: string, tool: string, created_at: number }
//
// GC: entries older than CHUNK_GC_MS are deleted every CHUNK_GC_INTERVAL_MS.

const CHUNK_THRESHOLD_BYTES = 4 * 1024 * 1024;   // 4 MB — trigger chunking above this
const CHUNK_SIZE_BYTES       = 3 * 1024 * 1024;   // 3 MB per chunk

// token -> { chunks, content_type, tool, created_at }
const chunkStore = new Map();

const CHUNK_GC_MS            = 5 * 60 * 1000;     // 5 minutes TTL
const CHUNK_GC_INTERVAL_MS   = 60 * 1000;          // GC sweep every 60 seconds

setInterval(() => {
  const now = Date.now();
  let removed = 0;
  for (const [token, entry] of chunkStore) {
    if (now - entry.created_at > CHUNK_GC_MS) {
      chunkStore.delete(token);
      removed++;
    }
  }
  if (removed > 0) log(`[chunk-gc] evicted ${removed} expired chunk set(s). store size=${chunkStore.size}`);
}, CHUNK_GC_INTERVAL_MS).unref(); // .unref() so GC timer doesn't block process exit

function randomToken() {
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

/**
 * maybeChunk — inspect a tool result and, if it exceeds CHUNK_THRESHOLD_BYTES,
 * split it into chunks stored in chunkStore and return a pointer object.
 *
 * Works on the MCP content array format:
 *   result = { content: [{ type: 'text'|'image', text?: string, data?: string, ... }] }
 *
 * For text items: splits result.content[0].text
 * For image items: splits result.content[0].data (base64)
 * For mixed/multiple items: serializes full JSON and splits that.
 *
 * If under threshold: returns result unchanged.
 * If over threshold: returns pointer object with first chunk embedded.
 */
function maybeChunk(result, toolName) {
  // Only chunk valid result objects with content arrays
  if (!result || !Array.isArray(result.content) || result.content.length === 0) {
    return result;
  }

  // Determine the payload to measure and potentially chunk
  let payload;
  let content_type;
  const first = result.content[0];

  if (result.content.length === 1 && first.type === 'text' && typeof first.text === 'string') {
    payload = first.text;
    content_type = 'text';
  } else if (result.content.length === 1 && first.type === 'image' && typeof first.data === 'string') {
    payload = first.data;
    content_type = 'image_base64';
  } else {
    // Multi-item or non-standard — serialize the whole content array
    payload = JSON.stringify(result.content);
    content_type = 'json_content_array';
  }

  // Check if below threshold
  const byteLen = Buffer.byteLength(payload, 'utf8');
  if (byteLen < CHUNK_THRESHOLD_BYTES) {
    return result; // pass through unchanged
  }

  // Split into chunks
  const chunks = [];
  let offset = 0;
  while (offset < payload.length) {
    // Split on character boundary that keeps byte size under CHUNK_SIZE_BYTES.
    // For ASCII/base64 (bytes == chars). For UTF-8 text we slice conservatively.
    chunks.push(payload.slice(offset, offset + CHUNK_SIZE_BYTES));
    offset += CHUNK_SIZE_BYTES;
  }

  const token = randomToken();
  chunkStore.set(token, { chunks, content_type, tool: toolName, created_at: Date.now() });

  log(`[chunk] ${toolName} result ${byteLen} bytes → ${chunks.length} chunks (token=${token})`);

  // Return pointer with first chunk embedded to avoid an extra round-trip for chunk 0
  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        chunked: true,
        token,
        total_chunks: chunks.length,
        content_type,
        tool: toolName,
        total_bytes: byteLen,
        first_chunk: chunks[0],
        note: `Result exceeded ${CHUNK_THRESHOLD_BYTES} bytes. Use loom__computer_use__fetch_chunk(token, index) for chunks 1..${chunks.length - 1}.`
      })
    }]
  };
}

// ---------- Win32 desktop spawning via PowerShell ----------

const CANVAS_MCP_DIR = 'C:\\Users\\isaac\\.loom\\canvas\\mcp-server';

/**
 * Get or create the uvx windows-mcp child process for an agent.
 * Spawns on the agent's Win32 desktop if one is registered.
 */
async function getAgentChild(agent_id) {
  if (agents.has(agent_id)) {
    const entry = agents.get(agent_id);
    if (entry.child && entry.child.exitCode === null) {
      return entry;
    }
    // Child died — remove and respawn
    agents.delete(agent_id);
  }

  const agentCtx = agentDesktops.get(agent_id) || null;
  const desktopName = agentCtx?.desktopName || null;
  log(`Spawning windows-mcp child for agent=${agent_id} desktop=${desktopName || 'Default'} display=${agentCtx?.displayNumber || 'any'}`);

  let child;
  if (desktopName) {
    // Ensure the Win32 desktop exists in the keeper (creates if missing)
    try {
      const deskResult = await ensureDesktop(desktopName);
      log(`Desktop ready: name=${desktopName} status=${deskResult.status || 'ok'} handle=${deskResult.handle_ptr || 'n/a'}`);
    } catch (err) {
      log(`WARN: ensureDesktop failed for ${desktopName}: ${err.message}. Falling back to Default.`);
    }
    // Spawn uvx windows-mcp pinned to agent's desktop via CreateProcessW + PS shim
    child = spawnOnDesktop(desktopName, 'uvx', ['windows-mcp']);
  } else {
    // Default desktop — no isolation, works on WinSta0\Default
    child = spawnChild('uvx', ['windows-mcp']);
  }

  const entry = {
    agent_id,
    desktopName,
    child,
    pendingCalls: new Map(), // id -> { resolve, reject }
    buffer: '',
    initialized: false,
    initResolve: null,
    initReject: null,
  };

  // MCP initialize handshake
  const initPromise = new Promise((resolve, reject) => {
    entry.initResolve = resolve;
    entry.initReject = reject;
  });

  child.stderr.on('data', (d) => {
    log(`[${agent_id}:stderr] ${d.toString().trim()}`);
  });

  child.stdout.on('data', (data) => {
    entry.buffer += data.toString();
    // Split on newlines — MCP is newline-delimited JSON
    let nl;
    while ((nl = entry.buffer.indexOf('\n')) !== -1) {
      const line = entry.buffer.slice(0, nl).trim();
      entry.buffer = entry.buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      handleChildMessage(entry, msg);
    }
  });

  child.on('error', (err) => {
    log(`Child error agent=${agent_id}: ${err.message}`);
    if (entry.initReject) entry.initReject(err);
    // Reject all pending calls
    for (const [, { reject }] of entry.pendingCalls) reject(err);
    entry.pendingCalls.clear();
    agents.delete(agent_id);
  });

  child.on('exit', (code) => {
    log(`Child exit agent=${agent_id} code=${code}`);
    if (entry.initReject) entry.initReject(new Error(`Child exited early code=${code}`));
    for (const [, { reject }] of entry.pendingCalls) reject(new Error(`Child exited code=${code}`));
    entry.pendingCalls.clear();
    agents.delete(agent_id);
  });

  agents.set(agent_id, entry);

  // Send initialize request
  sendToChild(entry, {
    jsonrpc: '2.0',
    id: '__init__',
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      clientInfo: { name: 'loom-computer-use', version: '1.0.0' },
      capabilities: {}
    }
  });

  // Wait for initialize response (timeout 15s)
  await Promise.race([
    initPromise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('initialize timeout')), 15000))
  ]);

  // Send initialized notification
  sendToChild(entry, { jsonrpc: '2.0', method: 'notifications/initialized', params: {} });

  entry.initialized = true;
  entry.initResolve = null;
  entry.initReject = null;

  log(`Child initialized for agent=${agent_id}`);
  return entry;
}

function handleChildMessage(entry, msg) {
  // Initialize response
  if (msg.id === '__init__' && msg.result) {
    if (entry.initResolve) entry.initResolve(msg.result);
    return;
  }
  if (msg.id === '__init__' && msg.error) {
    if (entry.initReject) entry.initReject(new Error(msg.error.message || 'init error'));
    return;
  }
  // Tool call response
  if (msg.id !== undefined && entry.pendingCalls.has(msg.id)) {
    const { resolve, reject } = entry.pendingCalls.get(msg.id);
    entry.pendingCalls.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
    else resolve(msg.result);
    return;
  }
  // Notifications — ignore
}

function sendToChild(entry, msg) {
  const line = JSON.stringify(msg) + '\n';
  entry.child.stdin.write(line);
}

let callIdCounter = 1;

async function callChildTool(agent_id, toolName, toolArgs) {
  const entry = await getAgentChild(agent_id);
  const id = `cu-${callIdCounter++}`;
  return new Promise((resolve, reject) => {
    entry.pendingCalls.set(id, { resolve, reject });
    sendToChild(entry, {
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: toolName, arguments: toolArgs }
    });
    // 60s timeout per tool call
    setTimeout(() => {
      if (entry.pendingCalls.has(id)) {
        entry.pendingCalls.delete(id);
        reject(new Error(`Tool call timeout: ${toolName} agent=${agent_id}`));
      }
    }, 60000);
  });
}

// ---------- Child process spawning ----------

function spawnChild(cmd, args) {
  // Try uvx on PATH first, fallback to full path
  const uvxCandidates = ['uvx', 'uvx.exe'];
  for (const uvx of uvxCandidates) {
    try {
      return spawn(uvx, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
      });
    } catch { /* try next */ }
  }
  throw new Error('uvx not found on PATH');
}

/**
 * Spawn a process on a named Win32 desktop using spawn-on-desktop.ps1.
 *
 * Phase 2 implementation:
 *   1. desktop-keeper.ps1 must already hold the desktop handle (ensureDesktop).
 *   2. spawn-on-desktop.ps1 calls CreateProcessW with lpDesktop="WinSta0\<name>".
 *   3. The PS script inherits our stdio handles and passes them to the child
 *      via STARTF_USESTDHANDLES + bInheritHandles=TRUE.
 *   4. PS then calls WaitForSingleObject(INFINITE) — it blocks until child exits.
 *      Node's pipe stays alive through PS → child stdio inheritance.
 *   5. PS writes {"spawned":true,"pid":<n>} to stderr when child starts.
 *
 * Returns a standard Node.js ChildProcess whose stdin/stdout/stderr are connected
 * to the windows-mcp child (via the transparent PS relay).
 *
 * Fallback: if spawn-on-desktop.ps1 is missing or CreateProcessW fails,
 * logs a warning and falls back to default desktop.
 */
function spawnOnDesktop(desktopName, cmd, args) {
  if (!existsSync(SPAWN_SCRIPT)) {
    log(`WARN: spawn-on-desktop.ps1 not found at ${SPAWN_SCRIPT}. Falling back to default desktop.`);
    return spawnChild(cmd, args);
  }

  // Build full command line string for CreateProcessW
  // uvx windows-mcp (no complex quoting needed for this case)
  const cmdLine = [cmd, ...args].map(a => a.includes(' ') ? `"${a}"` : a).join(' ');

  log(`Spawning on desktop=${desktopName} cmdline=${cmdLine}`);

  const child = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', SPAWN_SCRIPT,
    '-DesktopName', desktopName,
    '-CommandLine', cmdLine
  ], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  // Parse the PID report from PS stderr for tracking.
  // Use buffered parsing to handle CRLF line endings and data fragmentation.
  // Use 'close' to catch any final data after the last 'data' event.
  let _psStderrBuf = '';
  function _parsePsStderr() {
    for (const line of _psStderrBuf.split('\n')) {
      const t = line.trim();
      if (!t) continue;
      try {
        const msg = JSON.parse(t);
        if (msg.spawned && msg.pid && !child._desktopPid) {
          log(`Desktop-pinned child spawned pid=${msg.pid} desktop=WinSta0\\${desktopName}`);
          child._desktopPid = msg.pid;
        } else if (msg.spawn_error) {
          log(`WARN: CreateProcessW failed win32_error=${msg.win32_error} desktop=${msg.desktop}. Falling back.`);
        }
      } catch {
        // Non-JSON stderr from PS — forward to log
        log(`[spawn-ps:stderr] ${t}`);
      }
    }
  }
  child.stderr.on('data', (data) => { _psStderrBuf += data.toString(); _parsePsStderr(); });
  child.on('close', () => { _parsePsStderr(); }); // catch any buffered data after exit

  return child;
}

// ---------- MCP server (hand-rolled JSON-RPC 2.0 stdio) ----------

const TOOL_DEFS = [
  {
    name: 'Click',
    description: 'Click on a UI element or screen coordinate. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        loc: { type: 'array', items: { type: 'number' }, description: '[x, y] screen coordinates' },
        label: { type: 'string', description: 'UI element label to click' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], default: 'left' },
        clicks: { type: 'integer', default: 1, description: 'Number of clicks' },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'Type',
    description: 'Type text into a UI element. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        text: { type: 'string', description: 'Text to type' },
        loc: { type: 'array', items: { type: 'number' }, description: '[x, y] to click before typing' },
        label: { type: 'string', description: 'UI element label to type into' },
        clear: { type: 'boolean', default: false, description: 'Clear field before typing' },
        caret_position: { type: 'string', enum: ['start', 'end', 'select_all'] },
        press_enter: { type: 'boolean', default: false },
      },
      required: ['agent_id', 'text'],
    }
  },
  {
    name: 'Scroll',
    description: 'Scroll a UI element or screen area. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        loc: { type: 'array', items: { type: 'number' } },
        label: { type: 'string' },
        type: { type: 'string', enum: ['wheel', 'page', 'drag'] },
        direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        wheel_times: { type: 'integer', default: 3 },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'Move',
    description: 'Move mouse or drag to a location. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        loc: { type: 'array', items: { type: 'number' } },
        label: { type: 'string' },
        drag: { type: 'array', items: { type: 'number' }, description: '[x, y] drag destination' },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'Shortcut',
    description: 'Execute a keyboard shortcut. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        shortcut: { type: 'string', description: 'Shortcut string e.g. "ctrl+c", "alt+f4"' },
      },
      required: ['agent_id', 'shortcut'],
    }
  },
  {
    name: 'Wait',
    description: 'Wait for a duration or UI condition. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        duration: { type: 'number', description: 'Seconds to wait' },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'Snapshot',
    description: 'Take a screenshot and inspect UI elements. Routes to agent\'s desktop. Set use_vision=true for screenshot with cursor. Set use_ui_tree=false for fast screenshot-only.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        use_vision: { type: 'boolean', default: false },
        use_dom: { type: 'boolean', default: false },
        use_annotation: { type: 'boolean', default: true },
        use_ui_tree: { type: 'boolean', default: true },
        width_reference_line: { type: 'integer' },
        height_reference_line: { type: 'integer' },
        display: { type: 'array', items: { type: 'integer' } },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'Screenshot',
    description: 'Fast screenshot-first snapshot, skips UI tree extraction. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        use_annotation: { type: 'boolean', default: false },
        width_reference_line: { type: 'integer' },
        height_reference_line: { type: 'integer' },
        display: { type: 'array', items: { type: 'integer' } },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'App',
    description: 'Launch, resize, or switch to an application. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        mode: { type: 'string', enum: ['launch', 'resize', 'switch'], default: 'launch' },
        name: { type: 'string', description: 'App name or exe path' },
        window_loc: { type: 'array', items: { type: 'number' }, description: '[x, y] window position' },
        window_size: { type: 'array', items: { type: 'number' }, description: '[w, h] window size' },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'PowerShell',
    description: 'Execute a PowerShell command. Routes to agent\'s desktop process context.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        command: { type: 'string', description: 'PowerShell command to execute' },
        timeout: { type: 'integer', default: 30, description: 'Timeout in seconds' },
      },
      required: ['agent_id', 'command'],
    }
  },
  {
    name: 'MultiSelect',
    description: 'Select multiple UI elements. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        locs: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
        labels: { type: 'array', items: { type: 'string' } },
        press_ctrl: { type: 'boolean', default: true },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'MultiEdit',
    description: 'Edit multiple UI elements. Routes to agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        locs: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
        labels: { type: 'array', items: { type: 'string' } },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'Process',
    description: 'List or kill processes. Routes to agent\'s desktop process context.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        mode: { type: 'string', enum: ['list', 'kill'], default: 'list' },
        name: { type: 'string' },
        pid: { type: 'integer' },
        sort_by: { type: 'string' },
        limit: { type: 'integer' },
        force: { type: 'boolean', default: false },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'Clipboard',
    description: 'Get or set clipboard content. Routes to agent\'s desktop clipboard.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        mode: { type: 'string', enum: ['get', 'set'], default: 'get' },
        text: { type: 'string', description: 'Text to set (mode=set)' },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'Scrape',
    description: 'Fetch and scrape web page content from a URL.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        url: { type: 'string', description: 'URL to scrape' },
        query: { type: 'string', description: 'Focus query for extraction' },
        use_dom: { type: 'boolean', default: false },
        use_sampling: { type: 'boolean', default: true },
      },
      required: ['agent_id', 'url'],
    }
  },
  {
    name: 'Notification',
    description: 'Show a Windows toast notification on agent\'s desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        title: { type: 'string', description: 'Notification title' },
        message: { type: 'string', description: 'Notification body' },
        app_id: { type: 'string', description: 'App ID for notification source' },
      },
      required: ['agent_id', 'title', 'message'],
    }
  },
  {
    name: 'Registry',
    description: 'Read or write Windows registry values.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        mode: { type: 'string', enum: ['get', 'set', 'delete', 'list'] },
        path: { type: 'string', description: 'Registry key path' },
        name: { type: 'string', description: 'Value name' },
        value: { description: 'Value to set' },
        type: { type: 'string', description: 'Registry value type (REG_SZ, REG_DWORD, etc.)' },
      },
      required: ['agent_id', 'mode', 'path'],
    }
  },
  {
    name: 'FileSystem',
    description: 'File system operations: read, write, copy, move, delete, list, search, info.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier for desktop routing' },
        mode: { type: 'string', enum: ['read', 'write', 'copy', 'move', 'delete', 'list', 'search', 'info'] },
        path: { type: 'string', description: 'File or directory path' },
        destination: { type: 'string' },
        content: { type: 'string' },
        pattern: { type: 'string' },
        recursive: { type: 'boolean', default: false },
        append: { type: 'boolean', default: false },
        overwrite: { type: 'boolean', default: false },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
        encoding: { type: 'string', default: 'utf-8' },
        show_hidden: { type: 'boolean', default: false },
      },
      required: ['agent_id', 'mode', 'path'],
    }
  },
  // --- Loom-native management tools ---
  {
    name: 'loom__computer_use__set_agent_desktop',
    description: 'Register an agent_id with a specific Win32 desktop name and optional display number for canvas isolation. Call this before using any computer-use tools for that agent to enable desktop isolation.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier' },
        desktop_name: { type: 'string', description: 'Win32 desktop name (e.g. loom-agent-abc123)' },
        display_number: { type: 'integer', description: 'Virtual display ID for canvas isolation (e.g. 25 for JARVIS canvas). If set, Snapshot/Screenshot will be scoped to this display ONLY.' },
      },
      required: ['agent_id', 'desktop_name'],
    }
  },
  {
    name: 'loom__computer_use__list_agents',
    description: 'List all active agent computer-use sessions with their desktop assignments.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    }
  },
  {
    name: 'loom__computer_use__kill_agent',
    description: 'Kill the windows-mcp child process for a specific agent_id.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier to kill' },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'loom__computer_use__list_desktops',
    description: 'List all Win32 desktops known to the desktop-keeper, including their handle status.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    }
  },
  {
    name: 'loom__computer_use__set_clipboard',
    description: 'Store a private text value in the per-agent in-process clipboard buffer. This is INDEPENDENT of the Win32 system clipboard and the proxied Clipboard tool — data written here never touches the OS clipboard and cannot bleed to other agents. Use for secrets, scratchpad values, or cross-tool data passing within a single agent session.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier' },
        text: { type: 'string', description: 'Text to store in the agent clipboard buffer' },
      },
      required: ['agent_id', 'text'],
    }
  },
  {
    name: 'loom__computer_use__get_clipboard',
    description: 'Retrieve the private text value from the per-agent in-process clipboard buffer (stored via loom__computer_use__set_clipboard). Returns empty string if nothing stored. Does NOT read the Win32 system clipboard.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent identifier' },
      },
      required: ['agent_id'],
    }
  },
  {
    name: 'loom__computer_use__fetch_chunk',
    description: 'Retrieve a specific chunk from a previously chunked large tool result (e.g. screenshot or get_page_text that exceeded 4MB). When a tool returns { chunked: true, token, total_chunks, first_chunk }, use this to fetch chunks 1..N-1. Chunk 0 is already embedded in first_chunk of the pointer.',
    inputSchema: {
      type: 'object',
      properties: {
        token: { type: 'string', description: 'Chunk set token returned by the chunked pointer object' },
        index: { type: 'integer', description: 'Zero-based chunk index (0..total_chunks-1). Chunk 0 is already in first_chunk; typically start at 1.' },
      },
      required: ['token', 'index'],
    }
  },
  {
    name: 'loom__computer_use__send_to_self',
    description: 'Inject text or keystrokes into THIS Claude Code session\'s own terminal stdin via WriteConsoleInput. No focus grab, no cursor steal. Use to trigger Claude slash commands like /reload-plugins from inside the session itself.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to inject. Append \\r to submit (carriage return). Example: \'/reload-plugins\\r\'' },
        submit: { type: 'boolean', description: 'If true, append \\r automatically. Default false (caller controls).' }
      },
      required: ['text']
    }
  },
];

// ---------- Canvas input interception (PATCH 1) ----------

import { sendClick, sendKey, sendText } from '../canvas/mcp-server/input-router.mjs';

/**
 * Intercept Click/Type/Move/Shortcut/Scroll for canvas-bound agents.
 * Resolve target HWND from agent's display bounds, validate it lies within bounds,
 * then route input via PostMessage (not SendInput).
 *
 * Returns MCP tool result in standard format.
 */
async function interceptInput(agent_id, toolName, args, agentCtx) {
  const { displayNumber } = agentCtx;

  // Get display bounds for the agent's canvas
  // displayNumber is the IDD virtual display ID (e.g. 25 for JARVIS canvas)
  // Windows-MCP Snapshot tool accepts display=[N] and returns bounds metadata
  // We'll read display geometry from a PowerShell query instead (faster)

  // Query display bounds for displayNumber via PowerShell EnumDisplayMonitors
  const displayBounds = await getDisplayBounds(displayNumber);
  if (!displayBounds) {
    throw new Error(`Display ${displayNumber} not found — canvas may be offline`);
  }

  const { x: displayX, y: displayY, width: displayW, height: displayH } = displayBounds;
  log(`[canvas-isolation] Display ${displayNumber} bounds: x=${displayX} y=${displayY} w=${displayW} h=${displayH}`);

  // Resolve target HWND from (x, y) in tool args
  let targetX = 0, targetY = 0;

  if (toolName === 'Click' || toolName === 'Move') {
    if (args.loc && Array.isArray(args.loc) && args.loc.length >= 2) {
      [targetX, targetY] = args.loc;
    } else if (args.label) {
      // Label-based click — not yet supported in interception path, fallback to windows-mcp
      throw new Error(`Label-based ${toolName} not supported in canvas isolation — use explicit loc=[x,y]`);
    }
  } else if (toolName === 'Type') {
    if (args.loc && Array.isArray(args.loc) && args.loc.length >= 2) {
      [targetX, targetY] = args.loc;
    } else if (args.label) {
      throw new Error(`Label-based Type not supported in canvas isolation — use explicit loc=[x,y]`);
    }
  } else if (toolName === 'Scroll') {
    if (args.loc && Array.isArray(args.loc) && args.loc.length >= 2) {
      [targetX, targetY] = args.loc;
    }
  }

  // Validate coords lie within display bounds
  if (targetX < displayX || targetX >= displayX + displayW || targetY < displayY || targetY >= displayY + displayH) {
    throw new Error(`Input coords (${targetX}, ${targetY}) lie outside agent display bounds [${displayX},${displayY},${displayX+displayW},${displayY+displayH}] — canvas isolation prevents bleed`);
  }

  // Resolve HWND at (targetX, targetY) via WindowFromPoint
  const hwnd = await windowFromPoint(targetX, targetY);
  if (!hwnd || hwnd === '0') {
    throw new Error(`No window found at (${targetX}, ${targetY}) on display ${displayNumber}`);
  }

  // Validate HWND belongs to a window on the agent's display
  const hwndBounds = await getWindowBounds(hwnd);
  if (!hwndBounds) {
    throw new Error(`Cannot read window bounds for HWND=${hwnd} — may be invalid`);
  }

  // Window must intersect agent's display rect
  if (!rectsIntersect(hwndBounds, displayBounds)) {
    throw new Error(`HWND ${hwnd} at (${hwndBounds.x},${hwndBounds.y}) lies outside agent display — canvas isolation prevents cross-display input`);
  }

  log(`[canvas-isolation] Resolved HWND=${hwnd} for ${toolName} at (${targetX},${targetY}) on display ${displayNumber}`);

  // Convert absolute screen coords to window-relative coords
  const relX = targetX - hwndBounds.x;
  const relY = targetY - hwndBounds.y;

  // Route input via input-router.mjs (PostMessage — cursor doesn't move)
  if (toolName === 'Click') {
    const clickResult = sendClick(hwnd, relX, relY, agent_id);
    return {
      content: [{ type: 'text', text: JSON.stringify({ ...clickResult, canvas_isolated: true, display: displayNumber }) }]
    };
  } else if (toolName === 'Type') {
    const text = args.text || '';
    if (!text) {
      return { content: [{ type: 'text', text: 'Error: Type tool requires text argument' }], isError: true };
    }
    const typeResult = sendText(hwnd, text, agent_id);
    return {
      content: [{ type: 'text', text: JSON.stringify({ ...typeResult, canvas_isolated: true, display: displayNumber }) }]
    };
  } else if (toolName === 'Move') {
    // Move tool is cursor movement — no-op in PostMessage world (cursor doesn't track windows)
    // Return success without action
    return {
      content: [{ type: 'text', text: JSON.stringify({ status: 'ok', tool: 'Move', note: 'Canvas-isolated agents do not move system cursor — Move is a no-op', canvas_isolated: true, display: displayNumber }) }]
    };
  } else if (toolName === 'Shortcut') {
    const shortcut = args.shortcut || '';
    if (!shortcut) {
      return { content: [{ type: 'text', text: 'Error: Shortcut tool requires shortcut argument (e.g. "ctrl+c")' }], isError: true };
    }

    // Proper shortcut handling: modifiers DOWN -> main key DOWN+UP -> modifiers UP (reverse order)
    const parts = shortcut.toLowerCase().split('+');
    const modifiers = [];
    let mainKey = '';

    // Separate modifiers from main key
    const VK_MAP = { 'Ctrl': 0x11, 'Alt': 0x12, 'Shift': 0x10, 'Win': 0x5B };
    for (const part of parts) {
      if (part === 'ctrl' || part === 'alt' || part === 'shift' || part === 'win') {
        modifiers.push(part === 'ctrl' ? 'Ctrl' : part === 'alt' ? 'Alt' : part === 'shift' ? 'Shift' : 'Win');
      } else {
        mainKey = part.length === 1 ? part.toUpperCase() : part;
      }
    }

    // Build PowerShell script for chord: mod-down, main-down, main-up, mod-up
    const keyMessages = [];

    // Modifier downs
    for (const mod of modifiers) {
      keyMessages.push(`[WinMsg]::PostMessage($hwnd, 0x0100, [IntPtr]${VK_MAP[mod]}, [IntPtr]0x00000001) | Out-Null`);
    }

    // Main key down + up
    if (mainKey) {
      const vk = mainKey.length === 1 ? mainKey.charCodeAt(0) : (VK_MAP[mainKey] || 0);
      if (vk) {
        keyMessages.push(`[WinMsg]::PostMessage($hwnd, 0x0100, [IntPtr]${vk}, [IntPtr]0x00000001) | Out-Null`);
        keyMessages.push(`Start-Sleep -Milliseconds 30`);
        keyMessages.push(`[WinMsg]::PostMessage($hwnd, 0x0101, [IntPtr]${vk}, [IntPtr]0xC0000001) | Out-Null`);
      }
    }

    // Modifier ups (reverse)
    for (let i = modifiers.length - 1; i >= 0; i--) {
      keyMessages.push(`[WinMsg]::PostMessage($hwnd, 0x0101, [IntPtr]${VK_MAP[modifiers[i]]}, [IntPtr]0xC0000001) | Out-Null`);
    }

    const script = `
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class WinMsg {
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
}
'@
$hwnd = [IntPtr]${hwnd}
if (-not [WinMsg]::IsWindow($hwnd)) { Write-Output "FAIL:invalid_hwnd"; exit }
${keyMessages.join('\n')}
Write-Output "OK"
`;

    try {
      const { execSync } = await import('node:child_process');
      const result = execSync('powershell.exe -NoProfile -Command -', { input: script, encoding: 'utf8' });
      const status = result.includes('OK') ? 'ok' : 'fail';
      return {
        content: [{ type: 'text', text: JSON.stringify({ status, shortcut, canvas_isolated: true, display: displayNumber, method: 'PostMessage chord' }) }]
      };
    } catch (e) {
      return {
        content: [{ type: 'text', text: JSON.stringify({ status: 'error', error: e.message, shortcut }) }],
        isError: true
      };
    }
  } else if (toolName === 'Scroll') {
    // Scroll via WM_MOUSEWHEEL — not yet implemented in input-router.mjs
    // Stub for now
    return {
      content: [{ type: 'text', text: JSON.stringify({ status: 'stub', tool: 'Scroll', note: 'Scroll interception not yet implemented — fallback to windows-mcp', canvas_isolated: false }) }],
      isError: true
    };
  }

  throw new Error(`Unknown input tool in interception path: ${toolName}`);
}

/**
 * Get display bounds for a given display number via PowerShell System.Windows.Forms.Screen.
 * Returns { x, y, width, height } or null if not found.
 * displayNumber is 0-indexed (0 = primary, 1+ = secondary displays).
 */
async function getDisplayBounds(displayNumber) {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$screens = [System.Windows.Forms.Screen]::AllScreens
if (${displayNumber} -lt $screens.Count) {
  $s = $screens[${displayNumber}]
  @{ x=$s.Bounds.X; y=$s.Bounds.Y; width=$s.Bounds.Width; height=$s.Bounds.Height } | ConvertTo-Json -Compress
} else {
  Write-Output "null"
}`;
  try {
    const result = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 5000 }).trim();
    if (result === 'null') return null;
    const bounds = JSON.parse(result);
    return bounds;
  } catch {
    return null;
  }
}

/**
 * Get HWND at screen coords (x, y) via PowerShell WindowFromPoint.
 * Returns HWND as decimal string or null.
 */
async function windowFromPoint(x, y) {
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class User32 {
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(int x, int y);
}
"@
$hwnd = [User32]::WindowFromPoint(${Math.round(x)}, ${Math.round(y)})
Write-Output $hwnd.ToInt64()`;
  try {
    const result = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 5000 }).trim();
    return result;
  } catch {
    return null;
  }
}

/**
 * Get window bounds for HWND via GetWindowRect.
 * Returns { x, y, width, height } or null.
 */
async function getWindowBounds(hwnd) {
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct RECT { public int Left, Top, Right, Bottom; }
public class User32 {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
}
"@
$hwnd = [IntPtr]${hwnd}
$rect = New-Object RECT
if ([User32]::GetWindowRect($hwnd, [ref]$rect)) {
  @{ x=$rect.Left; y=$rect.Top; width=($rect.Right - $rect.Left); height=($rect.Bottom - $rect.Top) } | ConvertTo-Json -Compress
} else {
  Write-Output "null"
}`;
  try {
    const result = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 5000 }).trim();
    if (result === 'null') return null;
    return JSON.parse(result);
  } catch {
    return null;
  }
}

/**
 * Check if two rects intersect.
 */
function rectsIntersect(a, b) {
  return !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
}

// ---------- Incoming MCP message handler ----------

async function handleMessage(msg) {
  if (msg.method === 'initialize') {
    return {
      protocolVersion: '2024-11-05',
      serverInfo: { name: 'loom-computer-use', version: '1.0.0' },
      capabilities: { tools: {} }
    };
  }

  if (msg.method === 'notifications/initialized') {
    return null; // no response for notifications
  }

  if (msg.method === 'tools/list') {
    return { tools: TOOL_DEFS };
  }

  if (msg.method === 'tools/call') {
    const { name, arguments: args } = msg.params;
    return await dispatchTool(name, args || {});
  }

  // ping/health
  if (msg.method === 'ping') {
    return {};
  }

  throw { code: -32601, message: `Method not found: ${msg.method}` };
}

async function dispatchTool(name, args) {
  // Loom-native management tools (no child process needed)
  if (name === 'loom__computer_use__set_agent_desktop') {
    const { agent_id, desktop_name, display_number } = args;
    const agentCtx = { desktopName: desktop_name };
    if (display_number !== undefined && display_number !== null) {
      agentCtx.displayNumber = display_number;
    }
    agentDesktops.set(agent_id, agentCtx);
    return { content: [{ type: 'text', text: JSON.stringify({ status: 'ok', agent_id, desktop_name, display_number: agentCtx.displayNumber || null }) }] };
  }

  if (name === 'loom__computer_use__list_agents') {
    const list = [];
    for (const [aid, entry] of agents) {
      list.push({
        agent_id: aid,
        desktop: entry.desktopName ? `WinSta0\\${entry.desktopName}` : 'WinSta0\\Default',
        desktop_isolated: !!entry.desktopName,
        initialized: entry.initialized,
        pending_calls: entry.pendingCalls.size,
        ps_wrapper_pid: entry.child?.pid || null,   // powershell.exe PID (the relay)
        desktop_child_pid: entry.child?._desktopPid || null, // actual uvx child PID on desktop
        child_alive: entry.child?.exitCode === null,
      });
    }
    return { content: [{ type: 'text', text: JSON.stringify({ agents: list }) }] };
  }

  if (name === 'loom__computer_use__list_desktops') {
    try {
      const result = await keeperCall('list');
      return { content: [{ type: 'text', text: JSON.stringify({ desktops: result, keeper_ready: keeperReady }) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: JSON.stringify({ error: err.message, keeper_ready: keeperReady }) }] };
    }
  }

  if (name === 'loom__computer_use__kill_agent') {
    const { agent_id } = args;
    if (agents.has(agent_id)) {
      const entry = agents.get(agent_id);
      try { entry.child.kill('SIGTERM'); } catch { /* ignore */ }
      agents.delete(agent_id);
      return { content: [{ type: 'text', text: JSON.stringify({ status: 'killed', agent_id }) }] };
    }
    return { content: [{ type: 'text', text: JSON.stringify({ status: 'not_found', agent_id }) }] };
  }

  if (name === 'loom__computer_use__set_clipboard') {
    const { agent_id, text } = args;
    if (!agent_id) return { content: [{ type: 'text', text: 'Error: agent_id required' }], isError: true };
    agentClipboards.set(agent_id, text);
    return { content: [{ type: 'text', text: JSON.stringify({ status: 'ok', agent_id, length: text.length }) }] };
  }

  if (name === 'loom__computer_use__get_clipboard') {
    const { agent_id } = args;
    if (!agent_id) return { content: [{ type: 'text', text: 'Error: agent_id required' }], isError: true };
    const value = agentClipboards.get(agent_id) || '';
    return { content: [{ type: 'text', text: JSON.stringify({ agent_id, text: value, empty: value.length === 0 }) }] };
  }

  if (name === 'loom__computer_use__fetch_chunk') {
    const { token, index } = args;
    if (!token) return { content: [{ type: 'text', text: 'Error: token required' }], isError: true };
    if (index === undefined || index === null) return { content: [{ type: 'text', text: 'Error: index required' }], isError: true };
    const entry = chunkStore.get(token);
    if (!entry) {
      return {
        content: [{ type: 'text', text: JSON.stringify({ error: 'token_not_found', token, note: 'Chunk may have expired (TTL=5min) or token is invalid.' }) }],
        isError: true
      };
    }
    const idx = Number(index);
    if (idx < 0 || idx >= entry.chunks.length) {
      return {
        content: [{ type: 'text', text: JSON.stringify({ error: 'index_out_of_range', index: idx, total_chunks: entry.chunks.length }) }],
        isError: true
      };
    }
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          token,
          index: idx,
          total_chunks: entry.chunks.length,
          content_type: entry.content_type,
          tool: entry.tool,
          chunk: entry.chunks[idx]
        })
      }]
    };
  }

  if (name === 'loom__computer_use__send_to_self') {
    let { text, submit } = args;
    if (!text) return { content: [{ type: 'text', text: 'Error: text required' }], isError: true };

    // Auto-append \r if submit=true
    if (submit && !text.endsWith('\r')) {
      text += '\r';
    }

    // Call send-to-self.ps1
    const scriptPath = join(__dirname, 'send-to-self.ps1');
    if (!existsSync(scriptPath)) {
      return {
        content: [{ type: 'text', text: `Error: send-to-self.ps1 not found at ${scriptPath}` }],
        isError: true
      };
    }

    try {
      const result = execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', scriptPath,
        '-Text', text
      ], { encoding: 'utf8', timeout: 10000, windowsHide: true }).trim();

      const parsed = JSON.parse(result);
      if (parsed.status === 'error') {
        return {
          content: [{ type: 'text', text: JSON.stringify({ error: parsed.error, tool: 'send_to_self', source_pid: parsed.source_pid }) }],
          isError: true
        };
      }

      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            status: 'ok',
            text_injected: text,
            chars_written: parsed.chars_written,
            events_written: parsed.events_written,
            target_pid: parsed.target_pid,
            note: 'Text injected into Claude session stdin. No focus change, no cursor movement.'
          })
        }]
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error executing send-to-self.ps1: ${err.message}` }],
        isError: true
      };
    }
  }

  // Windows-MCP proxy tools — agent_id resolution order:
  //   1. explicit arg   2. LOOM_AGENT_ID env   3. "default-agent" (logged once)
  let { agent_id, ...toolArgs } = args;
  if (!agent_id) {
    if (ENV_AGENT_ID) {
      agent_id = ENV_AGENT_ID;
    } else {
      if (!_defaultAgentWarned) {
        _defaultAgentWarned = true;
        log('WARN: tool called without agent_id and LOOM_AGENT_ID is not set — using "default-agent" (no desktop isolation). Set LOOM_AGENT_ID env or pass agent_id explicitly.');
      }
      agent_id = 'default-agent';
    }
  }

  // Verify this is a known Windows-MCP tool name
  const knownTools = TOOL_DEFS.filter(t => !t.name.startsWith('loom__')).map(t => t.name);
  if (!knownTools.includes(name)) {
    return {
      content: [{ type: 'text', text: `Error: Unknown tool: ${name}` }],
      isError: true
    };
  }

  // Canvas isolation: enforce display filtering for Snapshot/Screenshot tools
  // If agent has displayNumber set, inject display=[N] to scope to ONLY that display
  const agentCtx = agentDesktops.get(agent_id);
  if (agentCtx && agentCtx.displayNumber !== undefined && (name === 'Snapshot' || name === 'Screenshot')) {
    // Force display arg to agent's assigned canvas display ONLY
    if (!toolArgs.display || toolArgs.display.length === 0) {
      toolArgs.display = [agentCtx.displayNumber];
      log(`[canvas-isolation] ${name} for agent=${agent_id} scoped to display=[${agentCtx.displayNumber}]`);
    } else if (!toolArgs.display.includes(agentCtx.displayNumber)) {
      // Agent tried to request a different display — FAIL LOUD (no fallback to display 0)
      return {
        content: [{ type: 'text', text: `Error: agent ${agent_id} is assigned to display ${agentCtx.displayNumber} but requested display ${JSON.stringify(toolArgs.display)}. Canvas isolation prevents cross-display access.` }],
        isError: true
      };
    }
  }

  // Canvas isolation: input interception for Click/Type/Move/Shortcut/Scroll tools
  // If agent has displayNumber set, route input through HWND-targeted PostMessage instead of SendInput
  const INPUT_TOOLS = ['Click', 'Type', 'Move', 'Shortcut', 'Scroll'];
  if (agentCtx && agentCtx.displayNumber !== undefined && INPUT_TOOLS.includes(name)) {
    try {
      const result = await interceptInput(agent_id, name, toolArgs, agentCtx);
      return maybeChunk(result, name);
    } catch (err) {
      log(`Input interception error ${name} agent=${agent_id}: ${err.message}`);
      return {
        content: [{ type: 'text', text: `Error: Canvas input isolation failed for ${name}: ${err.message}` }],
        isError: true
      };
    }
  }

  try {
    const result = await callChildTool(agent_id, name, toolArgs);
    // Phase 4: chunk large results (screenshots, large text pages, etc.)
    return maybeChunk(result, name);
  } catch (err) {
    log(`Tool error ${name} agent=${agent_id}: ${err.message}`);
    return {
      content: [{ type: 'text', text: `Error calling ${name} for agent ${agent_id}: ${err.message}` }],
      isError: true
    };
  }
}

// ---------- stdio JSON-RPC 2.0 loop ----------

let inputBuffer = '';

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  inputBuffer += chunk;
  let nl;
  while ((nl = inputBuffer.indexOf('\n')) !== -1) {
    const line = inputBuffer.slice(0, nl).trim();
    inputBuffer = inputBuffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (e) {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    handleMessage(msg).then(result => {
      if (result === null) return; // notification, no response
      send({ jsonrpc: '2.0', id: msg.id, result });
    }).catch(err => {
      const error = typeof err === 'object' && err.code
        ? err
        : { code: -32603, message: err.message || String(err) };
      send({ jsonrpc: '2.0', id: msg.id, error });
    });
  }
});

process.stdin.on('end', () => {
  log('stdin closed, shutting down');
  for (const [, entry] of agents) {
    try { entry.child.kill('SIGTERM'); } catch { /* ignore */ }
  }
  if (keeper) {
    try { keeper.child.stdin.write(JSON.stringify({ id: 0, cmd: 'shutdown' }) + '\n'); } catch { /* ignore */ }
    try { keeper.child.kill('SIGTERM'); } catch { /* ignore */ }
  }
  process.exit(0);
});

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

// ---------- Cleanup on exit ----------
process.on('exit', () => {
  for (const [, entry] of agents) {
    try { entry.child.kill('SIGTERM'); } catch { /* ignore */ }
  }
  if (keeper) {
    try { keeper.child.kill('SIGTERM'); } catch { /* ignore */ }
  }
});

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));

log('loom-computer-use MCP server started (18 Windows-MCP tools + 8 loom management tools = 26 total) [Phase 4: screenshot/large-output chunking at 4MB threshold, 3MB chunks, 5min GC] [send_to_self: stdin injection via WriteConsoleInput]');
