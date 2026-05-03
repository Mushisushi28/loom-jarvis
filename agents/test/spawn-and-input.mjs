/**
 * loom-agents Phase 1 POC test
 *
 * Spawns one demo-builder agent in a temp cwd, sends a simple input via the
 * control socket, waits for "OK" in the log, then kills the agent and cleans up.
 *
 * Exit code 0 = PASS, 1 = FAIL
 */

import { spawnAgent }                from '../agent-host/index.mjs';
import { randomUUID }                from 'crypto';
import { createConnection }          from 'net';
import { existsSync, readFileSync, rmSync, mkdirSync } from 'fs';
import path                          from 'path';
import os                            from 'os';

const CONTROL_PORT  = 19001;   // use 19001 to avoid collision with any prior run
const TIMEOUT_MS    = 60_000;
const POLL_INTERVAL = 500;
const LOG_DIR       = 'C:/Users/isaac/.loom/agents/state/logs';

const agentId = randomUUID();
const tempCwd = path.join(os.tmpdir(), `loom-agents-poc-${Date.now()}`);
mkdirSync(tempCwd, { recursive: true });

console.log(`[poc-test] agentId=${agentId}`);
console.log(`[poc-test] tempCwd=${tempCwd}`);
console.log(`[poc-test] controlPort=${CONTROL_PORT}`);

let agent;

async function cleanup() {
  try { agent?.kill(); } catch { /* ignore */ }
  try { rmSync(tempCwd, { recursive: true, force: true }); } catch { /* ignore */ }
  console.log('[poc-test] cleanup done');
}

async function sendInput(text) {
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host: '127.0.0.1', port: CONTROL_PORT }, () => {
      const msg = JSON.stringify({ type: 'input', text }) + '\n';
      sock.write(msg, 'utf8', () => {
        sock.end();
        resolve();
      });
    });
    sock.on('error', reject);
  });
}

async function sendKill() {
  return new Promise((resolve) => {
    try {
      const sock = createConnection({ host: '127.0.0.1', port: CONTROL_PORT }, () => {
        sock.write(JSON.stringify({ type: 'kill' }) + '\n', 'utf8', () => {
          sock.end();
          resolve();
        });
      });
      sock.on('error', () => resolve()); // already dead is fine
    } catch { resolve(); }
  });
}

function waitForOkInLog(logPath) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + TIMEOUT_MS;

    const poll = () => {
      if (Date.now() > deadline) {
        let tail = '';
        try {
          const lines = readFileSync(logPath, 'utf8').split('\n');
          tail = lines.slice(-50).join('\n');
        } catch { tail = '(log unreadable)'; }
        reject(new Error(`TIMEOUT — last 50 log lines:\n${tail}`));
        return;
      }

      if (existsSync(logPath)) {
        const content = readFileSync(logPath, 'utf8');
        if (/\bOK\b/i.test(content)) {
          resolve(content);
          return;
        }
      }

      setTimeout(poll, POLL_INTERVAL);
    };

    setTimeout(poll, POLL_INTERVAL);
  });
}

// ── main ──────────────────────────────────────────────────────────────────

(async () => {
  try {
    console.log('[poc-test] spawning agent...');
    agent = await spawnAgent({
      agentId,
      persona: 'demo-builder',
      cwd: tempCwd,
      controlPort: CONTROL_PORT,
    });
    console.log(`[poc-test] spawned — ptyPid=${agent.ptyPid}`);

    // Give claude REPL time to boot (loads MCP servers, auth, splash)
    await new Promise(r => setTimeout(r, 8000));

    const logPath = path.join(LOG_DIR, `${agentId}.log`);
    console.log(`[poc-test] log file: ${logPath}`);

    console.log('[poc-test] sending input: hi, just respond with the literal string OK and nothing else');
    // Use \r (carriage return) as Enter in a pty — standard terminal convention
    await sendInput('hi, just respond with the literal string OK and nothing else\r');

    console.log(`[poc-test] waiting up to ${TIMEOUT_MS / 1000}s for "OK" in log...`);
    await waitForOkInLog(logPath);

    console.log('[poc-test] PASS — found "OK" in log output');

    console.log('[poc-test] sending kill...');
    await sendKill();
    await new Promise(r => setTimeout(r, 1500));

    await cleanup();
    console.log('[poc-test] RESULT: PASS');
    process.exit(0);

  } catch (err) {
    console.error(`[poc-test] FAIL: ${err.message}`);
    await cleanup();
    process.exit(1);
  }
})();
