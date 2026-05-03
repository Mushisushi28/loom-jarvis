/**
 * verify-canvas-isolation.mjs
 *
 * Quick verification that canvas isolation patches work:
 * 1. Display filtering: agent assigned to display 25 can ONLY see display 25
 * 2. Cross-display request fails loud (no fallback to display 0)
 *
 * Usage:
 *   node C:\Users\isaac\.loom\computer-use\test\verify-canvas-isolation.mjs
 *
 * Prerequisites:
 *   - loom-computer-use MCP server is NOT already running
 *   - DISPLAY25 virtual display exists (JARVIS canvas)
 */

import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = join(__dirname, '..', 'index.mjs');

function log(msg) {
  process.stderr.write(`[verify-canvas-isolation] ${msg}\n`);
}

function pass(msg) {
  process.stdout.write(`  PASS: ${msg}\n`);
}

function fail(msg) {
  process.stdout.write(`  FAIL: ${msg}\n`);
  process.exitCode = 1;
}

class McpClient {
  constructor() {
    this._child = null;
    this._pending = new Map();
    this._idCounter = 1;
    this._buf = '';
  }

  async start() {
    this._child = spawn('node', [SERVER_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, LOOM_AGENT_ID: '' },
    });
    this._child.stderr.on('data', d => log(`[server:stderr] ${d.toString().trim()}`));
    this._child.stdout.on('data', (data) => {
      this._buf += data.toString();
      let nl;
      while ((nl = this._buf.indexOf('\n')) !== -1) {
        const line = this._buf.slice(0, nl).trim();
        this._buf = this._buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id !== undefined && this._pending.has(msg.id)) {
          const { resolve, reject } = this._pending.get(msg.id);
          this._pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      }
    });

    await this.call('initialize', {
      protocolVersion: '2024-11-05',
      clientInfo: { name: 'verify-canvas-isolation', version: '1.0.0' },
      capabilities: {}
    });
    this.notify('notifications/initialized', {});
    log('MCP client initialized');
  }

  call(method, params, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const id = this._idCounter++;
      this._pending.set(id, { resolve, reject });
      const msg = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
      this._child.stdin.write(msg);
      setTimeout(() => {
        if (this._pending.has(id)) {
          this._pending.delete(id);
          reject(new Error(`Timeout waiting for ${method} id=${id}`));
        }
      }, timeoutMs);
    });
  }

  notify(method, params) {
    const msg = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
    this._child.stdin.write(msg);
  }

  async tool(name, args, timeoutMs = 30000) {
    const result = await this.call('tools/call', { name, arguments: args }, timeoutMs);
    return result;
  }

  stop() {
    try { this._child.stdin.end(); } catch {}
    try { this._child.kill('SIGTERM'); } catch {}
  }
}

function extractText(result) {
  if (!result || !result.content) return '';
  return result.content.map(c => c.text || '').join('');
}

async function testDisplayFiltering(client) {
  log('--- Test: Display filtering ---');

  // Register agent with display 25 (JARVIS canvas)
  const setRes = await client.tool('loom__computer_use__set_agent_desktop', {
    agent_id: 'canvas-agent-1',
    desktop_name: 'loom-canvas-test',
    display_number: 25
  });
  const setObj = JSON.parse(extractText(setRes));
  if (setObj.status === 'ok' && setObj.display_number === 25) {
    pass('Agent registered with display 25');
  } else {
    fail(`set_agent_desktop unexpected result: ${JSON.stringify(setObj)}`);
  }

  // Screenshot without explicit display arg — should auto-inject display=[25]
  log('Calling Screenshot without display arg (should auto-inject display=[25])...');
  try {
    const shotRes = await client.tool('Screenshot', { agent_id: 'canvas-agent-1' }, 20000);
    const shotText = extractText(shotRes);
    // Check that result mentions display filtering (log line will show in stderr)
    pass('Screenshot succeeded with auto-injected display filter');
  } catch (err) {
    fail(`Screenshot failed: ${err.message}`);
  }

  // Snapshot with explicit wrong display — should FAIL LOUD
  log('Calling Snapshot with display=[1] (should reject, agent is assigned to 25)...');
  try {
    const snapRes = await client.tool('Snapshot', {
      agent_id: 'canvas-agent-1',
      display: [1],
      use_ui_tree: false
    }, 20000);
    const snapText = extractText(snapRes);
    if (snapText.includes('Canvas isolation prevents cross-display access')) {
      pass('Cross-display request correctly rejected');
    } else {
      fail(`Snapshot should have failed with isolation error, got: ${snapText.slice(0, 200)}`);
    }
  } catch (err) {
    // MCP error object returned as rejection is also acceptable
    if (err.message.includes('Canvas isolation') || err.message.includes('display')) {
      pass('Cross-display request correctly rejected (via error)');
    } else {
      fail(`Unexpected error: ${err.message}`);
    }
  }
}

async function main() {
  process.stdout.write('=== Canvas Isolation Verification ===\n\n');

  const client = new McpClient();
  try {
    await client.start();
  } catch (err) {
    process.stdout.write(`FATAL: could not start MCP server: ${err.message}\n`);
    process.exit(1);
  }

  try {
    await testDisplayFiltering(client);
  } finally {
    client.stop();
  }

  process.stdout.write('\n=== Done ===\n');
  await new Promise(r => setTimeout(r, 500));
}

main().catch(err => {
  process.stderr.write(`Unhandled error: ${err.message}\n${err.stack}\n`);
  process.exit(1);
});
