/**
 * loom-agents / mcp-server  (Phase 2 — real implementation)
 *
 * MCP server exposing 5 loom__agents__* tools over stdio.
 * Speaks JSON-RPC via @modelcontextprotocol/sdk StdioServerTransport.
 *
 * Tools:
 *   loom__agents__spawn   — spawn agent from persona, auto-allocate port
 *   loom__agents__list    — list registry entries
 *   loom__agents__send    — send stdin to agent via control socket
 *   loom__agents__kill    — terminate agent via control socket, wait for unregister
 *   loom__agents__attach  — tail last N lines from agent log file
 *
 * Health: writes timestamp to state/mcp-heartbeat.txt every 30s.
 */

import { Server }               from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
}                               from '@modelcontextprotocol/sdk/types.js';
import { createConnection, createServer } from 'net';
import { randomUUID }           from 'crypto';
import {
  existsSync, mkdirSync, readFileSync, writeFileSync,
}                               from 'fs';
import path                     from 'path';

// ── paths ──────────────────────────────────────────────────────────────────
const AGENTS_ROOT    = 'C:/Users/isaac/.loom/agents';
const STATE_DIR      = `${AGENTS_ROOT}/state`;
const LOG_DIR        = `${STATE_DIR}/logs`;
const HEARTBEAT_FILE = `${STATE_DIR}/mcp-heartbeat.txt`;

// ── registry helpers (inline import — avoids CJS/ESM mismatch in hot-reload)
// We import the registry module directly.
const { register, unregister, update, list: listRegistry, get: getEntry } =
  await import('../registry/registry.mjs');

// ── agent-host
const { spawnAgent } = await import('../agent-host/index.mjs');

// ── helpers ────────────────────────────────────────────────────────────────

function ensureDirs() {
  for (const d of [STATE_DIR, LOG_DIR]) {
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
  }
}

/** Find a free TCP port in range 19000–19999. */
async function allocatePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => {
        // Fall back to a port in our preferred range
        // OS may give us any port; we use it directly since we just want "free"
        resolve(port);
      });
    });
    srv.on('error', reject);
  });
}

/** Send one JSON message to an agent's control socket and close. */
function sendControl(controlPort, msg) {
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host: '127.0.0.1', port: controlPort }, () => {
      sock.write(JSON.stringify(msg) + '\n', 'utf8', () => {
        sock.end();
        resolve();
      });
    });
    sock.on('error', reject);
    sock.setTimeout(5000, () => {
      sock.destroy();
      reject(new Error(`Control socket connect timeout on port ${controlPort}`));
    });
  });
}

/** Poll registry every 200ms for up to timeoutMs; resolve true when agentId gone. */
function waitForUnregister(agentId, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const poll = () => {
      const entry = getEntry(agentId);
      if (!entry) { resolve(true); return; }
      if (Date.now() >= deadline) { resolve(false); return; }
      setTimeout(poll, 200);
    };
    setTimeout(poll, 200);
  });
}

/** Read last N lines from a file. Returns [] if file missing. */
function tailFile(filePath, lines = 20) {
  if (!existsSync(filePath)) return [];
  const content = readFileSync(filePath, 'utf8');
  const all = content.split('\n');
  return all.slice(-lines).filter(l => l.length > 0);
}

// ── tool definitions ───────────────────────────────────────────────────────

const TOOL_DEFS = [
  {
    name: 'loom__agents__spawn',
    description: 'Spawn a new loom agent from a named persona in a working directory. Auto-allocates a TCP control port. Returns agentId, controlPort, ptyPid.',
    inputSchema: {
      type: 'object',
      properties: {
        persona: {
          type: 'string',
          description: 'Persona name matching a file in personas/<name>.json (e.g. "demo-builder")',
        },
        cwd: {
          type: 'string',
          description: 'Working directory for the agent. Uses OS temp dir if omitted.',
        },
        agentId: {
          type: 'string',
          description: 'Optional agent UUID. Auto-generated if omitted.',
        },
      },
      required: ['persona'],
    },
  },
  {
    name: 'loom__agents__list',
    description: 'List all running loom agents from the registry. Returns an array of agent entries.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['starting', 'idle', 'working', 'exited', 'error'],
          description: 'Filter by status. Omit to list all agents.',
        },
      },
    },
  },
  {
    name: 'loom__agents__send',
    description: "Send text to a running agent's stdin via its TCP control socket. Text is forwarded to the agent's pty as keystrokes.",
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Target agent UUID' },
        text:    { type: 'string', description: 'Text to send (include \\r to submit as Enter)' },
      },
      required: ['agentId', 'text'],
    },
  },
  {
    name: 'loom__agents__kill',
    description: 'Terminate a running agent. Sends kill over the control socket, waits up to 3s for the registry to show it gone.',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Agent UUID to terminate' },
      },
      required: ['agentId'],
    },
  },
  {
    name: 'loom__agents__attach',
    description: 'Read the last N lines from the agent log file. Returns logTail array and current status.',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Agent UUID to read log for' },
        lines:   {
          type: 'number',
          description: 'Number of log lines to return (default 20)',
          default: 20,
        },
      },
      required: ['agentId'],
    },
  },
];

// ── tool handlers ──────────────────────────────────────────────────────────

async function handleSpawn({ persona, cwd, agentId }) {
  if (!persona || typeof persona !== 'string') {
    return { error: 'persona is required and must be a string' };
  }

  const personaPath = path.join(AGENTS_ROOT, 'personas', `${persona}.json`);
  if (!existsSync(personaPath)) {
    return { error: `Persona not found: ${personaPath}` };
  }

  const resolvedAgentId = agentId && typeof agentId === 'string' ? agentId : randomUUID();

  // Resolve cwd
  let resolvedCwd = cwd;
  if (!resolvedCwd) {
    const { tmpdir } = await import('os');
    resolvedCwd = path.join(tmpdir(), `loom-agent-${resolvedAgentId.slice(0, 8)}`);
  }
  if (!existsSync(resolvedCwd)) mkdirSync(resolvedCwd, { recursive: true });

  const controlPort = await allocatePort();

  let result;
  try {
    result = await spawnAgent({
      agentId: resolvedAgentId,
      persona,
      cwd: resolvedCwd,
      controlPort,
    });
  } catch (err) {
    return { error: `spawnAgent failed: ${err.message}` };
  }

  return {
    agentId:     result.agentId,
    controlPort: result.controlPort,
    ptyPid:      result.ptyPid,
    cwd:         resolvedCwd,
    persona,
  };
}

async function handleList({ status } = {}) {
  try {
    const agents = listRegistry(status ?? null);
    return { agents, count: agents.length };
  } catch (err) {
    return { error: `registry.list failed: ${err.message}` };
  }
}

async function handleSend({ agentId, text }) {
  if (!agentId || typeof agentId !== 'string') return { error: 'agentId required' };
  if (typeof text !== 'string') return { error: 'text required and must be a string' };

  const entry = getEntry(agentId);
  if (!entry) return { error: `Agent not found in registry: ${agentId}` };

  try {
    await sendControl(entry.controlPort, { type: 'input', text });
    return { sent: true, agentId };
  } catch (err) {
    return { error: `sendControl failed: ${err.message}`, agentId };
  }
}

async function handleKill({ agentId }) {
  if (!agentId || typeof agentId !== 'string') return { error: 'agentId required' };

  const entry = getEntry(agentId);
  if (!entry) return { killed: false, reason: `Agent not found in registry: ${agentId}` };

  try {
    await sendControl(entry.controlPort, { type: 'kill' });
  } catch (err) {
    // Socket may already be dead — that's fine, still try to wait
  }

  const gone = await waitForUnregister(agentId, 3000);
  if (gone) {
    return { killed: true, agentId };
  }

  // Force-unregister if still there
  try {
    unregister(agentId);
    return { killed: true, agentId, note: 'force-unregistered after 3s timeout' };
  } catch (err) {
    return { killed: false, reason: `Still in registry after 3s: ${err.message}`, agentId };
  }
}

async function handleAttach({ agentId, lines = 20 }) {
  if (!agentId || typeof agentId !== 'string') return { error: 'agentId required' };

  const entry = getEntry(agentId);
  const status = entry ? entry.status : 'not-found';

  const logPath = path.join(LOG_DIR, `${agentId}.log`);
  const logTail = tailFile(logPath, Math.max(1, Math.min(lines, 500)));

  return { agentId, status, logTail, logPath };
}

const HANDLERS = {
  loom__agents__spawn:  handleSpawn,
  loom__agents__list:   handleList,
  loom__agents__send:   handleSend,
  loom__agents__kill:   handleKill,
  loom__agents__attach: handleAttach,
};

// ── heartbeat ──────────────────────────────────────────────────────────────

function startHeartbeat() {
  ensureDirs();
  const write = () => {
    try {
      writeFileSync(HEARTBEAT_FILE, new Date().toISOString() + '\n', 'utf8');
    } catch { /* ignore */ }
  };
  write();
  setInterval(write, 30_000);
}

// ── MCP server ─────────────────────────────────────────────────────────────

async function main() {
  ensureDirs();
  startHeartbeat();

  const server = new Server(
    { name: 'loom-agents', version: '0.2.0' },
    { capabilities: { tools: {} } },
  );

  // List tools
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_DEFS,
  }));

  // Call tool
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    const handler = HANDLERS[name];
    if (!handler) {
      return {
        content: [{ type: 'text', text: JSON.stringify({ error: `Unknown tool: ${name}` }) }],
        isError: true,
      };
    }
    try {
      const result = await handler(args);
      const isError = typeof result === 'object' && result !== null && 'error' in result;
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError,
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: JSON.stringify({ error: err.message }) }],
        isError: true,
      };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Server runs until stdin closes
}

main().catch(err => {
  process.stderr.write(`[loom-agents mcp-server] fatal: ${err.message}\n`);
  process.exit(1);
});
