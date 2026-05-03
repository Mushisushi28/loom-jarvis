// Phase 1 verification script. Run: node _verify.mjs
import { readFileSync, existsSync, writeFileSync, renameSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = 'C:\\Users\\isaac\\.loom\\default';
const agentDir = join(root, 'agents', 'jarvis');
const inboxRoot = join(root, 'inbox', 'jarvis');
const pendingDir = join(inboxRoot, 'pending');
const processedDir = join(inboxRoot, 'processed');
const inflightDir = join(inboxRoot, 'inflight');

const checks = [];
const fail = (msg) => checks.push({ ok: false, msg });
const pass = (msg) => checks.push({ ok: true, msg });

// 1. loom.config.json
const loomCfgPath = join(root, 'loom.config.json');
if (!existsSync(loomCfgPath)) fail('loom.config.json missing');
else {
  const cfg = JSON.parse(readFileSync(loomCfgPath, 'utf8'));
  if (cfg.channels?.telegram?.enabled === false) pass('telegram channel disabled (correct for Phase 1)');
  else fail('telegram channel should be disabled in Phase 1');
  if (cfg.channels?.cron?.enabled === true) pass('cron channel enabled');
  else fail('cron channel should be enabled');
  if (cfg.channels?.cron?.agents?.includes('jarvis')) pass('jarvis registered with cron channel');
  else fail('jarvis missing from cron channel agents');
  if (cfg.channels?.telegram?.agent_routing?.['7949309437'] === 'jarvis') pass('telegram routing pre-wired (chat_id 7949309437 -> jarvis)');
  else fail('telegram agent_routing not configured for jarvis');
}

// 2. jarvis config.json
const agentCfgPath = join(agentDir, 'config.json');
if (!existsSync(agentCfgPath)) fail('agents/jarvis/config.json missing');
else {
  const c = JSON.parse(readFileSync(agentCfgPath, 'utf8'));
  if (c.agent_name === 'jarvis') pass('agent_name = "jarvis"');
  else fail(`agent_name unexpected: ${c.agent_name}`);
  if (c.enabled === false) pass('enabled = false (correct for Phase 1+2 — Loom does not drive behavior yet)');
  else fail('enabled should be false');
  // Phase-aware crons check: Phase 1 = empty, Phase 2 = exactly heartbeat-shadow
  const phase = typeof c.phase === 'string' ? c.phase : 'phase-1-observability';
  if (phase === 'phase-1-observability') {
    if (Array.isArray(c.crons) && c.crons.length === 0) pass('crons array empty (correct for Phase 1)');
    else fail('crons should be empty in Phase 1');
  } else if (phase.startsWith('phase-2')) {
    if (Array.isArray(c.crons) && c.crons.length === 1 && c.crons[0]?.name === 'heartbeat-shadow') pass('crons array contains exactly heartbeat-shadow (correct for Phase 2A)');
    else fail(`crons should be exactly [heartbeat-shadow] in Phase 2A, got: ${JSON.stringify(c.crons?.map?.((x) => x.name))}`);
  } else {
    fail(`unknown phase: ${phase}`);
  }
}

// 3. canonical bootstrap files exist
const required = ['AGENTS.md', 'CLAUDE.md', 'GOALS.md', 'GOALS.json', 'GUARDRAILS.md', 'HEARTBEAT.md', 'IDENTITY.md', 'MEMORY.md', 'ONBOARDING.md', 'pending-prompt.json', 'SOUL.md', 'SYSTEM.md', 'TOOLS.md', 'USER.md'];
for (const f of required) {
  if (existsSync(join(agentDir, f))) pass(`exists: ${f}`);
  else fail(`missing: ${f}`);
}

// 4. inbox dirs
for (const [name, path] of [['pending', pendingDir], ['processed', processedDir], ['inflight', inflightDir]]) {
  if (existsSync(path)) pass(`inbox/jarvis/${name}/ exists`);
  else fail(`inbox/jarvis/${name}/ missing`);
}

// 5. pending dir empty
const pendingFiles = readdirSync(pendingDir);
if (pendingFiles.length === 0) pass('inbox/jarvis/pending/ is empty (correct: nothing routes here yet in Phase 1)');
else fail(`inbox/jarvis/pending/ should be empty, found: ${pendingFiles.join(', ')}`);

// 6. ROUND-TRIP SMOKE TEST: write a message, "deliver" it, ack it, ensure final state is clean
console.log('\n--- ROUND-TRIP SMOKE TEST ---');
try {
  const msg = {
    id: `smoke-${Date.now()}`,
    from: 'phase-1-verify',
    to: 'jarvis',
    body: 'Round-trip test message. If you see this in processed/, the inbox layout works.',
    ts: new Date().toISOString(),
  };
  const fname = `${msg.id}.json`;
  const pendingFile = join(pendingDir, fname);
  const inflightFile = join(inflightDir, fname);
  const processedFile = join(processedDir, fname);

  // step 1: write to pending (simulates "channel daemon delivers a message")
  writeFileSync(pendingFile, JSON.stringify(msg, null, 2));
  if (!existsSync(pendingFile)) throw new Error('write to pending failed');
  console.log(`  step 1 OK: wrote ${fname} to pending/`);

  // step 2: move to inflight (simulates "agent picks it up")
  renameSync(pendingFile, inflightFile);
  if (existsSync(pendingFile) || !existsSync(inflightFile)) throw new Error('move to inflight failed');
  console.log(`  step 2 OK: moved ${fname} pending/ -> inflight/`);

  // step 3: ack -> move to processed (simulates "agent finished handling")
  renameSync(inflightFile, processedFile);
  if (existsSync(inflightFile) || !existsSync(processedFile)) throw new Error('move to processed failed');
  console.log(`  step 3 OK: moved ${fname} inflight/ -> processed/`);

  // step 4: read it back and verify content
  const roundTripped = JSON.parse(readFileSync(processedFile, 'utf8'));
  if (roundTripped.id !== msg.id || roundTripped.body !== msg.body) {
    throw new Error('round-tripped message content mismatch');
  }
  console.log(`  step 4 OK: content verified, id=${roundTripped.id}`);

  // step 5: clean up so processed/ doesn't accumulate test garbage
  rmSync(processedFile);
  console.log(`  step 5 OK: cleaned up test message`);

  pass('ROUND-TRIP SMOKE TEST PASSED');
} catch (err) {
  fail(`ROUND-TRIP SMOKE TEST FAILED: ${err.message}`);
}

// 7. Verify hard-link integrity (CLAUDE.md should match canonical)
try {
  const linked = readFileSync(join(agentDir, 'CLAUDE.md'), 'utf8');
  const canonical = readFileSync('C:\\Users\\isaac\\.claude\\CLAUDE.md', 'utf8');
  if (linked === canonical) pass('CLAUDE.md hard-link integrity verified (matches canonical)');
  else fail('CLAUDE.md hard-link diverged from canonical (this should be impossible with mklink /H)');
} catch (err) {
  fail(`CLAUDE.md hard-link check failed: ${err.message}`);
}
try {
  const linked = readFileSync(join(agentDir, 'MEMORY.md'), 'utf8');
  const canonical = readFileSync('C:\\Users\\isaac\\.claude\\projects\\C--Users-isaac\\memory\\MEMORY.md', 'utf8');
  if (linked === canonical) pass('MEMORY.md hard-link integrity verified (matches canonical)');
  else fail('MEMORY.md hard-link diverged from canonical');
} catch (err) {
  fail(`MEMORY.md hard-link check failed: ${err.message}`);
}

// Print final report
console.log('\n--- FINAL REPORT ---');
let okCount = 0, failCount = 0;
for (const c of checks) {
  console.log(`  ${c.ok ? '[OK]' : '[FAIL]'} ${c.msg}`);
  if (c.ok) okCount++; else failCount++;
}
console.log(`\nResult: ${okCount} passed, ${failCount} failed`);
process.exit(failCount === 0 ? 0 : 1);
