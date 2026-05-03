/**
 * loom-agents Phase 2 MCP roundtrip smoke test
 *
 * Starts the MCP server as a child process over stdio, exercises all 5 tools,
 * then reports PASS/FAIL.
 *
 * Exit 0 = PASS, Exit 1 = FAIL
 *
 * Note: spawn tool actually starts a Claude pty. To keep test fast we spawn
 * demo-builder but only check that the agent registers — we don't wait for
 * Claude to fully boot before send/attach (the pty may still be starting).
 * The kill step cleans up regardless.
 */

import { spawn }      from 'child_process';
import { randomUUID } from 'crypto';
import { mkdirSync, rmSync, existsSync } from 'fs';
import path           from 'path';
import os             from 'os';

const MCP_SERVER = 'C:/Users/isaac/.loom/agents/mcp-server/index.mjs';
const PASS_MARK  = '✓';
const FAIL_MARK  = '✗';

let msgId = 0;
let proc;
let tempCwd;

// ── JSON-RPC over stdio ────────────────────────────────────────────────────

function send(obj) {
  const json = JSON.stringify(obj);
  proc.stdin.write(json + '\n');
}

function nextId() { return ++msgId; }

/** Send a request and wait for the response matching that id. */
function request(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId();
    send({ jsonrpc: '2.0', id, method, params });

    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString();
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === id) {
          proc.stdout.off('data', onData);
          if (msg.error) reject(new Error(`RPC error ${msg.error.code}: ${msg.error.message}`));
          else resolve(msg.result);
        }
      }
    };
    proc.stdout.on('data', onData);

    // 20s timeout per call
    setTimeout(() => {
      proc.stdout.off('data', onData);
      reject(new Error(`Timeout waiting for response to id=${id} method=${method}`));
    }, 20_000);
  });
}

function callTool(name, args = {}) {
  return request('tools/call', { name, arguments: args });
}

// ── helpers ────────────────────────────────────────────────────────────────

function parseToolResult(result) {
  // result.content[0].text is JSON string from our handlers
  try {
    return JSON.parse(result?.content?.[0]?.text ?? '{}');
  } catch {
    return result;
  }
}

let passed = 0;
let failed = 0;
const failures = [];

function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ${PASS_MARK} ${label}`);
    passed++;
  } else {
    console.log(`  ${FAIL_MARK} ${label}${detail ? ': ' + detail : ''}`);
    failed++;
    failures.push(`${label}${detail ? ': ' + detail : ''}`);
  }
}

async function cleanup(agentId) {
  try {
    if (agentId) await callTool('loom__agents__kill', { agentId });
  } catch { /* ignore */ }
  try { proc.kill(); } catch { /* ignore */ }
  try {
    if (tempCwd && existsSync(tempCwd)) rmSync(tempCwd, { recursive: true, force: true });
  } catch { /* ignore */ }
}

// ── main ───────────────────────────────────────────────────────────────────

(async () => {
  console.log('\n[mcp-roundtrip] Starting MCP server subprocess...');

  tempCwd = path.join(os.tmpdir(), `loom-mcp-test-${Date.now()}`);
  mkdirSync(tempCwd, { recursive: true });

  proc = spawn('node', [MCP_SERVER], {
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: 'C:/Users/isaac/.loom/agents',
  });

  proc.stderr.on('data', (d) => {
    // Uncomment for debug: process.stderr.write('[mcp-server stderr] ' + d);
  });

  proc.on('error', (err) => {
    console.error('[mcp-roundtrip] process error:', err.message);
    process.exit(1);
  });

  // Give server a moment to boot
  await new Promise(r => setTimeout(r, 1500));

  let agentId;

  try {
    // ── Step 1: tools/list ───────────────────────────────────────────────
    console.log('\n[Step 1] tools/list');
    const toolsResult = await request('tools/list');
    const toolNames = (toolsResult?.tools ?? []).map(t => t.name).sort();
    const expected = [
      'loom__agents__attach',
      'loom__agents__kill',
      'loom__agents__list',
      'loom__agents__send',
      'loom__agents__spawn',
    ].sort();
    check('5 tools returned', toolNames.length === 5, `got ${toolNames.length}: ${toolNames.join(', ')}`);
    for (const n of expected) {
      check(`tool present: ${n}`, toolNames.includes(n));
    }

    // ── Step 2: spawn ────────────────────────────────────────────────────
    console.log('\n[Step 2] loom__agents__spawn');
    const spawnResult = parseToolResult(
      await callTool('loom__agents__spawn', { persona: 'demo-builder', cwd: tempCwd })
    );
    console.log('  spawn result:', JSON.stringify(spawnResult));
    check('no spawn error', !spawnResult.error, spawnResult.error);
    check('agentId returned', typeof spawnResult.agentId === 'string');
    check('controlPort returned', typeof spawnResult.controlPort === 'number');
    check('ptyPid returned', typeof spawnResult.ptyPid === 'number');
    agentId = spawnResult.agentId;

    if (!agentId) {
      console.error('[mcp-roundtrip] Cannot continue without agentId');
      await cleanup(null);
      process.exit(1);
    }

    // ── Step 3: list (agent present) ─────────────────────────────────────
    console.log('\n[Step 3] loom__agents__list (expect new agent)');
    const listResult1 = parseToolResult(await callTool('loom__agents__list'));
    console.log('  list result count:', listResult1.count);
    const found = (listResult1.agents ?? []).some(a => a.agentId === agentId);
    check('new agent in list', found, `agentId=${agentId} agents=[${(listResult1.agents??[]).map(a=>a.agentId).join(',')}]`);

    // ── Step 4: send ──────────────────────────────────────────────────────
    console.log('\n[Step 4] loom__agents__send "say OK"');
    // Give pty 3s to start before sending
    await new Promise(r => setTimeout(r, 3000));
    const sendResult = parseToolResult(
      await callTool('loom__agents__send', { agentId, text: 'hi, just respond with the literal string OK and nothing else\r' })
    );
    console.log('  send result:', JSON.stringify(sendResult));
    check('send ok', sendResult.sent === true || !sendResult.error, sendResult.error);

    // ── Step 5: wait 30s then attach ─────────────────────────────────────
    console.log('\n[Step 5] Waiting 30s for agent to respond...');
    await new Promise(r => setTimeout(r, 30_000));

    console.log('\n[Step 6] loom__agents__attach (lines=10)');
    const attachResult = parseToolResult(
      await callTool('loom__agents__attach', { agentId, lines: 10 })
    );
    console.log('  attach logTail lines:', attachResult.logTail?.length ?? 0);
    console.log('  attach status:', attachResult.status);
    if (attachResult.logTail) {
      console.log('  last 3 lines:', attachResult.logTail.slice(-3).join(' | '));
    }
    check('logTail returned', Array.isArray(attachResult.logTail));
    const logText = (attachResult.logTail ?? []).join('\n');
    check('OK in logTail', /\bOK\b/i.test(logText), 'Did not find "OK" in log — agent may not have responded yet');

    // ── Step 6: kill ──────────────────────────────────────────────────────
    console.log('\n[Step 7] loom__agents__kill');
    const killResult = parseToolResult(await callTool('loom__agents__kill', { agentId }));
    console.log('  kill result:', JSON.stringify(killResult));
    check('killed: true', killResult.killed === true, JSON.stringify(killResult));

    // ── Step 7: list (agent gone) ─────────────────────────────────────────
    console.log('\n[Step 8] loom__agents__list (expect agent gone)');
    await new Promise(r => setTimeout(r, 500));
    const listResult2 = parseToolResult(await callTool('loom__agents__list'));
    const stillThere = (listResult2.agents ?? []).some(a => a.agentId === agentId);
    check('agent removed from list', !stillThere, stillThere ? `agentId=${agentId} still present` : '');

  } catch (err) {
    console.error('[mcp-roundtrip] uncaught error:', err.message);
    failed++;
    failures.push(`uncaught: ${err.message}`);
  }

  // ── cleanup & report ──────────────────────────────────────────────────────
  await cleanup(agentId);

  console.log('\n──────────────────────────────────');
  console.log(`PASSED: ${passed}  FAILED: ${failed}`);
  if (failures.length) {
    console.log('Failures:');
    failures.forEach(f => console.log('  - ' + f));
    console.log('\nRESULT: FAIL');
    process.exit(1);
  } else {
    console.log('\nRESULT: PASS');
    process.exit(0);
  }
})();
