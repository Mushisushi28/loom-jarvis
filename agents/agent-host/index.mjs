/**
 * loom-agents / agent-host
 *
 * Spawns a single Claude Code REPL inside a node-pty pseudoterminal,
 * captures stdout to a log file, and listens on a TCP control socket
 * (localhost only, port in range 19000-19999).
 *
 * Control socket JSON line protocol:
 *   { "type": "input",  "text": "..." }  -> write to pty stdin
 *   { "type": "kill" }                   -> terminate pty
 *
 * claude binary resolution:
 *   On Windows `where claude` returns the first match on PATH.
 *   C:\Users\isaac\.local\bin\claude.exe is the primary installation
 *   per confirmed `where claude` output. We resolve at runtime so it
 *   works across machines / different PATH orders.
 */

import { spawn as ptySpawn }                       from '@lydell/node-pty';
import { createServer }                             from 'net';
import { randomUUID }                               from 'crypto';
import {
  existsSync, mkdirSync, createWriteStream,
  appendFileSync, writeFileSync, readFileSync,
}                                                   from 'fs';
import { execSync }                                 from 'child_process';
import path                                         from 'path';
import { register, unregister, update }             from '../registry/registry.mjs';

const AGENTS_ROOT = 'C:/Users/isaac/.loom/agents';
const LOG_DIR     = `${AGENTS_ROOT}/state/logs`;
const STATE_DIR   = `${AGENTS_ROOT}/state`;

// ── helpers ────────────────────────────────────────────────────────────────

function ensureDirs() {
  for (const d of [STATE_DIR, LOG_DIR]) {
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
  }
}

/** Resolve `claude` CLI path via `where` on Windows. */
function resolveClaudePath() {
  try {
    const result = execSync('where claude', { encoding: 'utf8' }).trim();
    // where returns newline-separated matches; take the first .exe if present
    const lines = result.split(/\r?\n/).filter(Boolean);
    const exe = lines.find(l => l.toLowerCase().endsWith('.exe')) ?? lines[0];
    return exe.trim();
  } catch {
    // fallback to known path
    return 'C:\\Users\\isaac\\.local\\bin\\claude.exe';
  }
}

/** Load persona JSON from personas/<name>.json */
function loadPersona(personaName) {
  const personaPath = path.join(AGENTS_ROOT, 'personas', `${personaName}.json`);
  if (!existsSync(personaPath)) {
    throw new Error(`Persona not found: ${personaPath}`);
  }
  return JSON.parse(readFileSync(personaPath, 'utf8'));
}

/** Write (or append) a CLAUDE.md into the agent cwd for system-prompt injection. */
function injectSystemPrompt(cwd, systemPrompt) {
  const claudeMdPath = path.join(cwd, 'CLAUDE.md');
  const separator = '\n\n---\n<!-- loom-agents persona injection -->\n';
  if (existsSync(claudeMdPath)) {
    appendFileSync(claudeMdPath, separator + systemPrompt, 'utf8');
  } else {
    writeFileSync(claudeMdPath, systemPrompt, 'utf8');
  }
}

/** Append a line to the agent log file. */
function logLine(logPath, line) {
  const ts = new Date().toISOString();
  appendFileSync(logPath, `[${ts}] ${line}\n`, 'utf8');
}

// ── main export ────────────────────────────────────────────────────────────

/**
 * Spawn one agent.
 *
 * @param {{
 *   agentId:     string,  // caller-provided UUID
 *   persona:     string,  // name of personas/<persona>.json
 *   cwd:         string,  // working directory for the Claude process
 *   controlPort: number,  // TCP port to listen on (19000-19999)
 * }} opts
 *
 * @returns {Promise<{
 *   agentId:     string,
 *   ptyPid:      number,
 *   controlPort: number,
 *   kill:        () => void,
 * }>}
 */
export async function spawnAgent({ agentId, persona: personaName, cwd, controlPort }) {
  ensureDirs();

  // Ensure cwd exists
  if (!existsSync(cwd)) mkdirSync(cwd, { recursive: true });

  // Load persona config
  const persona = loadPersona(personaName);

  // Inject system prompt via CLAUDE.md if persona specifies one
  if (persona.systemPrompt) {
    injectSystemPrompt(cwd, persona.systemPrompt);
  }

  const logPath = path.join(LOG_DIR, `${agentId}.log`);
  logLine(logPath, `[agent-host] spawning agentId=${agentId} persona=${personaName} cwd=${cwd} controlPort=${controlPort}`);

  // Resolve claude binary
  const claudeBin = resolveClaudePath();
  logLine(logPath, `[agent-host] claude binary: ${claudeBin}`);

  // Build args from persona — always include --dangerously-skip-permissions
  const claudeArgs = [
    ...(persona.claudeArgs ?? ['--dangerously-skip-permissions']),
  ];
  if (persona.model) {
    claudeArgs.push('--model', persona.model);
  }
  // Use --append-system-prompt if persona has one AND we also want CLI injection
  // (belt-and-suspenders alongside the CLAUDE.md we already wrote)
  if (persona.systemPrompt) {
    claudeArgs.push('--append-system-prompt', persona.systemPrompt);
  }

  logLine(logPath, `[agent-host] args: ${JSON.stringify(claudeArgs)}`);

  // Spawn inside pty
  const pty = ptySpawn(claudeBin, claudeArgs, {
    name: 'xterm-color',
    cols: 220,
    rows: 50,
    cwd,
    env: {
      ...process.env,
      ...(persona.env ?? {}),
      // Prevent nested agents from inheriting proxy env that could break auth
      FORCE_COLOR: '1',
    },
  });

  logLine(logPath, `[agent-host] pty spawned pid=${pty.pid}`);

  // Pipe pty output to log file
  const logStream = createWriteStream(logPath, { flags: 'a' });
  pty.onData(chunk => {
    logStream.write(chunk);
  });

  // Register in registry
  register({
    agentId,
    persona: personaName,
    cwd,
    ptyPid: pty.pid,
    controlPort,
    status: 'starting',
  });

  // Handle pty exit
  pty.onExit(({ exitCode, signal }) => {
    const reason = signal ? `signal=${signal}` : `exitCode=${exitCode}`;
    logLine(logPath, `[agent-host] pty exit ${reason}`);
    logStream.end();
    try {
      unregister(agentId);
    } catch { /* already gone */ }
  });

  // ── TCP control socket ─────────────────────────────────────────────────

  const controlServer = createServer((socket) => {
    // Refuse connections from non-localhost (belt check — bind already restricts)
    const remoteAddr = socket.remoteAddress ?? '';
    if (remoteAddr !== '127.0.0.1' && remoteAddr !== '::1' && remoteAddr !== '::ffff:127.0.0.1') {
      logLine(logPath, `[agent-host] refused connection from ${remoteAddr}`);
      socket.destroy();
      return;
    }

    let buf = '';
    socket.setEncoding('utf8');

    socket.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop(); // keep incomplete last line
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.type === 'input' && typeof msg.text === 'string') {
            pty.write(msg.text);
            update(agentId, { status: 'working' });
          } else if (msg.type === 'kill') {
            logLine(logPath, '[agent-host] kill requested via control socket');
            pty.kill();
          } else {
            logLine(logPath, `[agent-host] unknown control msg type: ${msg.type}`);
          }
        } catch (err) {
          logLine(logPath, `[agent-host] control parse error: ${err.message}`);
        }
      }
    });

    socket.on('error', (err) => {
      logLine(logPath, `[agent-host] control socket error: ${err.message}`);
    });
  });

  await new Promise((resolve, reject) => {
    controlServer.listen(controlPort, '127.0.0.1', () => {
      logLine(logPath, `[agent-host] control socket listening on 127.0.0.1:${controlPort}`);
      resolve();
    });
    controlServer.on('error', reject);
  });

  // Mark as idle once control socket is up
  update(agentId, { status: 'idle' });

  logLine(logPath, `[agent-host] ready — agentId=${agentId}`);

  return {
    agentId,
    ptyPid: pty.pid,
    controlPort,
    kill: () => {
      try { pty.kill(); } catch { /* already dead */ }
      try { controlServer.close(); } catch { /* ignore */ }
    },
  };
}

export default { spawnAgent };
