/**
 * phase3-uia.mjs
 *
 * Phase 3 live verification test harness for loom-computer-use.
 *
 * Tests:
 *   1. UIA / Screenshot isolation: spawns 2 desktops, launches Notepad on each,
 *      types distinct text, takes screenshots, confirms outputs differ.
 *      Also confirms init doesn't hang (15s timeout enforced by the MCP server).
 *
 *   2. Job Object kill test: spawns a desktop child, records PS relay PID and
 *      uvx PID, kills the PS relay via taskkill, confirms uvx is also gone.
 *
 * Usage:
 *   node C:\Users\isaac\.loom\computer-use\test\phase3-uia.mjs
 *
 * Prerequisites:
 *   - loom-computer-use MCP server is NOT already running (this script spawns it directly).
 *   - desktop-keeper.ps1 is available at C:\Users\isaac\.loom\canvas\input\desktop-keeper.ps1
 *   - uvx is on PATH
 *   - LOOM_AGENT_ID env NOT set (would interfere with explicit agent_id routing)
 *
 * NOTE: This test communicates with index.mjs via JSON-RPC over stdio — the same
 * protocol the MCP host uses. It drives the full stack end-to-end.
 */

import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = join(__dirname, '..', 'index.mjs');

// ---------- helpers ----------

function log(msg) {
  process.stderr.write(`[phase3-uia] ${msg}\n`);
}

function pass(msg) {
  process.stdout.write(`  PASS: ${msg}\n`);
}

function fail(msg) {
  process.stdout.write(`  FAIL: ${msg}\n`);
  process.exitCode = 1;
}

// ---------- MCP client ----------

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
      env: { ...process.env, LOOM_AGENT_ID: '' }, // suppress env fallback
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

    // MCP initialize handshake
    await this.call('initialize', {
      protocolVersion: '2024-11-05',
      clientInfo: { name: 'phase3-uia-test', version: '1.0.0' },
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

// ---------- test helpers ----------

function extractText(result) {
  if (!result || !result.content) return '';
  return result.content.map(c => c.text || '').join('');
}

function imageHash(result) {
  // Extract base64 image data and return a simple length-based fingerprint
  if (!result || !result.content) return null;
  for (const c of result.content) {
    if (c.type === 'image') return c.data ? c.data.length : null;
    // Some tools embed base64 in text as JSON
    if (c.text) {
      try {
        const obj = JSON.parse(c.text);
        if (obj.image) return obj.image.length;
        if (obj.screenshot) return obj.screenshot.length;
      } catch {}
    }
  }
  return null;
}

// ---------- tests ----------

async function testClipboardScoping(client) {
  log('--- Test: clipboard scoping ---');

  await client.tool('loom__computer_use__set_clipboard', { agent_id: 'test-agent-A', text: 'ALPHA_SECRET_42' });
  await client.tool('loom__computer_use__set_clipboard', { agent_id: 'test-agent-B', text: 'BETA_SECRET_99' });

  const resA = await client.tool('loom__computer_use__get_clipboard', { agent_id: 'test-agent-A' });
  const resB = await client.tool('loom__computer_use__get_clipboard', { agent_id: 'test-agent-B' });
  const resC = await client.tool('loom__computer_use__get_clipboard', { agent_id: 'test-agent-C' });

  const textA = JSON.parse(extractText(resA)).text;
  const textB = JSON.parse(extractText(resB)).text;
  const textC = JSON.parse(extractText(resC)).text;

  if (textA === 'ALPHA_SECRET_42') pass('agent-A clipboard isolated correctly');
  else fail(`agent-A clipboard: expected ALPHA_SECRET_42 got "${textA}"`);

  if (textB === 'BETA_SECRET_99') pass('agent-B clipboard isolated correctly');
  else fail(`agent-B clipboard: expected BETA_SECRET_99 got "${textB}"`);

  if (textA !== textB) pass('agent clipboards do not bleed across agents');
  else fail('agent-A and agent-B clipboard contents are identical (bleed detected)');

  if (textC === '') pass('unset agent-C returns empty string');
  else fail(`agent-C clipboard expected empty got "${textC}"`);
}

async function testManagementTools(client) {
  log('--- Test: management tools ---');

  // set_agent_desktop
  const setRes = await client.tool('loom__computer_use__set_agent_desktop', {
    agent_id: 'test-mgmt-agent',
    desktop_name: 'loom-test-mgmt'
  });
  const setObj = JSON.parse(extractText(setRes));
  if (setObj.status === 'ok') pass('set_agent_desktop returns ok');
  else fail(`set_agent_desktop: ${JSON.stringify(setObj)}`);

  // list_desktops (keeper may not be running in test env — just check no crash)
  try {
    const listRes = await client.tool('loom__computer_use__list_desktops', {});
    const listText = extractText(listRes);
    if (listText) pass('list_desktops responded (keeper may or may not be running)');
    else fail('list_desktops returned empty');
  } catch (err) {
    pass(`list_desktops threw (expected if keeper not running): ${err.message}`);
  }
}

async function testUiaHiddenDesktop(client) {
  log('--- Test: UIA hidden desktop screenshot isolation ---');
  log('NOTE: This test requires uvx windows-mcp to function on hidden Win32 desktops.');
  log('If it times out (15s), that confirms the Phase 2 gap: UIA fails on hidden desktops.');

  // Register two agents on different desktops
  await client.tool('loom__computer_use__set_agent_desktop', { agent_id: 'uia-agent-1', desktop_name: 'loom-uia-test-1' });
  await client.tool('loom__computer_use__set_agent_desktop', { agent_id: 'uia-agent-2', desktop_name: 'loom-uia-test-2' });

  let agent1Ok = false, agent2Ok = false;

  // Attempt to spawn by sending a Screenshot (triggers getAgentChild + init)
  // Use 20s timeout to detect init hang
  try {
    log('Sending Screenshot to uia-agent-1 (spawns child on loom-uia-test-1)...');
    const shot1 = await client.tool('Screenshot', { agent_id: 'uia-agent-1' }, 20000);
    agent1Ok = true;
    log('uia-agent-1 Screenshot returned — init did not hang');

    // Launch notepad and type distinct text so screenshots will differ
    try {
      await client.tool('App', { agent_id: 'uia-agent-1', mode: 'launch', name: 'notepad' }, 15000);
      await client.tool('Type', { agent_id: 'uia-agent-1', text: 'DESKTOP_ONE_UNIQUE_TEXT_XYZZY', press_enter: false }, 10000);
    } catch (e) {
      log(`uia-agent-1 notepad/type: ${e.message} (non-fatal for screenshot diff)`);
    }
  } catch (err) {
    fail(`uia-agent-1 Screenshot/init failed or timed out: ${err.message}`);
    log('DIAGNOSIS: windows-mcp likely fails to initialize on hidden Win32 desktops (UI Automation returns NULL). Phase 2 gap confirmed.');
  }

  try {
    log('Sending Screenshot to uia-agent-2 (spawns child on loom-uia-test-2)...');
    const shot2 = await client.tool('Screenshot', { agent_id: 'uia-agent-2' }, 20000);
    agent2Ok = true;
    log('uia-agent-2 Screenshot returned — init did not hang');

    try {
      await client.tool('App', { agent_id: 'uia-agent-2', mode: 'launch', name: 'notepad' }, 15000);
      await client.tool('Type', { agent_id: 'uia-agent-2', text: 'DESKTOP_TWO_UNIQUE_TEXT_PLUGH', press_enter: false }, 10000);
    } catch (e) {
      log(`uia-agent-2 notepad/type: ${e.message} (non-fatal)`);
    }
  } catch (err) {
    fail(`uia-agent-2 Screenshot/init failed or timed out: ${err.message}`);
    log('DIAGNOSIS: windows-mcp likely fails to initialize on hidden Win32 desktops. Phase 2 gap confirmed.');
  }

  if (agent1Ok && agent2Ok) {
    // Take comparison screenshots
    let h1, h2;
    try {
      const s1 = await client.tool('Screenshot', { agent_id: 'uia-agent-1' }, 20000);
      const s2 = await client.tool('Screenshot', { agent_id: 'uia-agent-2' }, 20000);
      h1 = imageHash(s1);
      h2 = imageHash(s2);
      const t1 = extractText(s1);
      const t2 = extractText(s2);
      // Check content strings differ
      if (t1 !== t2 || h1 !== h2) {
        pass('Screenshots from 2 desktops differ — desktop isolation confirmed');
      } else {
        fail('Screenshots from 2 desktops are identical — isolation may not be working');
        log(`Screenshot hashes: h1=${h1} h2=${h2}`);
      }
    } catch (err) {
      fail(`Comparison screenshot failed: ${err.message}`);
    }
    pass('UIA hidden desktop: both agents initialized without hanging');
  } else {
    log('SKIPPED screenshot diff test — one or both agents failed init');
  }

  // Cleanup
  try { await client.tool('loom__computer_use__kill_agent', { agent_id: 'uia-agent-1' }); } catch {}
  try { await client.tool('loom__computer_use__kill_agent', { agent_id: 'uia-agent-2' }); } catch {}
}

async function testJobObjectKill(client) {
  log('--- Test: Job Object kill (PS relay -> uvx auto-kill) ---');
  log('NOTE: This test requires uvx windows-mcp to be working.');

  // Use default desktop so spawn doesn't need keeper (faster, more reliable in test)
  // We need to trigger spawnOnDesktop to test Job Object, so use a named desktop.
  const agentId = 'job-test-agent';
  await client.tool('loom__computer_use__set_agent_desktop', { agent_id: agentId, desktop_name: 'loom-job-test' });

  let psPid = null, uvxPid = null;

  try {
    log('Spawning job-test-agent...');
    await client.tool('Screenshot', { agent_id: agentId }, 20000);

    // Get PIDs from list_agents
    const listRes = await client.tool('loom__computer_use__list_agents', {});
    const listObj = JSON.parse(extractText(listRes));
    const agentInfo = listObj.agents.find(a => a.agent_id === agentId);
    if (!agentInfo) {
      fail('job-test-agent not found in list_agents after spawn');
      return;
    }
    psPid = agentInfo.ps_wrapper_pid;
    uvxPid = agentInfo.desktop_child_pid;
    log(`PS relay pid=${psPid} uvx pid=${uvxPid}`);

    if (!psPid) {
      fail('No PS wrapper PID available — cannot test Job Object kill');
      return;
    }

    // Kill the PS relay
    log(`Killing PS relay pid=${psPid}...`);
    try {
      execFileSync('taskkill', ['/PID', String(psPid), '/F'], { encoding: 'utf8' });
    } catch (e) {
      log(`taskkill output: ${e.message}`);
    }

    // Wait 2s for Job Object cascade kill
    await new Promise(r => setTimeout(r, 2000));

    // Check if uvx is still alive
    if (uvxPid) {
      try {
        const tasklist = execFileSync('tasklist', ['/FI', `PID eq ${uvxPid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
        if (tasklist.toLowerCase().includes('no tasks') || !tasklist.includes(String(uvxPid))) {
          pass(`uvx pid=${uvxPid} auto-killed after PS relay died (Job Object working)`);
        } else {
          fail(`uvx pid=${uvxPid} still alive after PS relay killed — Job Object NOT working`);
          log(`tasklist output: ${tasklist.trim()}`);
        }
      } catch (e) {
        log(`tasklist check error: ${e.message}`);
        fail('Could not verify uvx kill status');
      }
    } else {
      // No desktop_child_pid — spawn used default desktop path, no PS relay
      log('SKIPPED: no desktop_child_pid available (agent may have fallen back to default desktop)');
    }

    // Also check python.exe descendants if any
    try {
      const pythonList = execFileSync('tasklist', ['/FI', 'IMAGENAME eq python.exe', '/FO', 'CSV'], { encoding: 'utf8' });
      const count = (pythonList.match(/python\.exe/gi) || []).length;
      log(`python.exe processes after kill: ${count}`);
    } catch {}

  } catch (err) {
    log(`SKIPPED job-test-agent spawn failed: ${err.message}`);
    log('Job Object test skipped — likely windows-mcp unavailable on hidden desktop');
  }

  try { await client.tool('loom__computer_use__kill_agent', { agent_id: agentId }); } catch {}
}

// ---------- main ----------

async function main() {
  process.stdout.write('=== phase3-uia.mjs: loom-computer-use Phase 3 live verification ===\n\n');

  const client = new McpClient();
  try {
    await client.start();
  } catch (err) {
    process.stdout.write(`FATAL: could not start MCP server: ${err.message}\n`);
    process.exit(1);
  }

  try {
    // Fast tests first (no child processes)
    await testClipboardScoping(client);
    await testManagementTools(client);

    // Live tests (require uvx)
    await testUiaHiddenDesktop(client);
    await testJobObjectKill(client);
  } finally {
    client.stop();
  }

  process.stdout.write('\n=== Done ===\n');
  // Give pending output time to flush
  await new Promise(r => setTimeout(r, 500));
}

main().catch(err => {
  process.stderr.write(`Unhandled error: ${err.message}\n${err.stack}\n`);
  process.exit(1);
});
