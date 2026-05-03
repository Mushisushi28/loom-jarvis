// Phase 2 verification script. Run: node _phase2_verify.mjs
//
// Goal: prove that a cron firing for jarvis (1) writes a message to
// inbox/jarvis/pending/, (2) appends a cron_fired event to events/, and
// (3) is readable by the bus. We invoke firePipeline directly so we
// don't need to restart the long-running cron-scheduler daemon (which
// would also disrupt canary). Once the daemon is restarted (planned, not
// urgent), it will pick up the heartbeat-shadow entry from config.json
// and start firing it on the configured 15m interval automatically.

import { readFileSync, existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = 'C:\\Users\\isaac\\.loom\\default';
const agentDir = join(root, 'agents', 'jarvis');
const inboxRoot = join(root, 'inbox', 'jarvis');
const pendingDir = join(inboxRoot, 'pending');
const inflightDir = join(inboxRoot, 'inflight');
const processedDir = join(inboxRoot, 'processed');
const eventsDir = join(root, 'events');

const checks = [];
const fail = (msg) => checks.push({ ok: false, msg });
const pass = (msg) => checks.push({ ok: true, msg });

// 1. Phase 2 config sanity
const agentCfgPath = join(agentDir, 'config.json');
const cfg = JSON.parse(readFileSync(agentCfgPath, 'utf8'));
if (cfg.agent_name === 'jarvis') pass('agent_name = "jarvis"');
else fail(`agent_name unexpected: ${cfg.agent_name}`);
if (Array.isArray(cfg.crons) && cfg.crons.length === 1) pass('crons array has exactly 1 entry (heartbeat-shadow)');
else fail(`crons should have 1 entry, found: ${cfg.crons?.length}`);
const shadow = cfg.crons?.find?.((c) => c.name === 'heartbeat-shadow');
if (shadow) pass('heartbeat-shadow cron present');
else fail('heartbeat-shadow cron missing');
if (shadow?.interval === '15m') pass('heartbeat-shadow interval = 15m');
else fail(`heartbeat-shadow interval unexpected: ${shadow?.interval}`);
if (typeof shadow?.prompt === 'string' && shadow.prompt.includes('SHADOW')) pass('heartbeat-shadow prompt marked SHADOW');
else fail('heartbeat-shadow prompt should be marked SHADOW');

// 2. Phase 1 invariants still hold (except crons-empty, which is by design now)
if (cfg.enabled === false) pass('agent enabled = false (intentional — Loom does not drive jarvis behavior yet)');
else fail('enabled should remain false in Phase 2');

const loomCfg = JSON.parse(readFileSync(join(root, 'loom.config.json'), 'utf8'));
if (loomCfg.channels?.cron?.agents?.includes('jarvis')) pass('jarvis still registered with cron channel');
else fail('jarvis missing from cron channel agents');
if (loomCfg.channels?.telegram?.enabled === false) pass('telegram channel still disabled (Phase 2B requires Isaac for test bot)');
else fail('telegram channel should still be disabled in Phase 2');

// 3. Inbox dirs intact
for (const [name, path] of [['pending', pendingDir], ['inflight', inflightDir], ['processed', processedDir]]) {
  if (existsSync(path)) pass(`inbox/jarvis/${name}/ exists`);
  else fail(`inbox/jarvis/${name}/ missing`);
}

// 4. ROUND-TRIP: invoke firePipeline directly, then check inbox + events
console.log('\n--- PHASE 2 ROUND-TRIP: firePipeline -> inbox + events ---');
let firedAt;
try {
  // Snapshot pending count + today's event count BEFORE the fire
  const pendingBefore = readdirSync(pendingDir).filter((f) => f.endsWith('.json')).length;
  const today = new Date().toISOString().slice(0, 10);
  const eventsFile = join(eventsDir, `${today}.jsonl`);
  const eventLinesBefore = existsSync(eventsFile)
    ? readFileSync(eventsFile, 'utf8').split('\n').filter((l) => l.includes('"agent":"jarvis"')).length
    : 0;

  // Dynamically import firePipeline from the dist build (so we use the same
  // code path the daemon uses)
  const fireModUrl = pathToFileURL('C:\\Users\\isaac\\loom\\dist\\cron\\fire.js').href;
  const fireMod = await import(fireModUrl);
  const { firePipeline } = fireMod;
  if (typeof firePipeline !== 'function') throw new Error('firePipeline not exported from dist/cron/fire.js');
  pass('imported firePipeline from dist/cron/fire.js');

  firedAt = new Date().toISOString();
  await firePipeline(
    { instanceId: 'default', agent: 'jarvis', org: 'default' },
    {
      name: 'phase2-verify-fire',
      interval: '15m',
      prompt: `Phase 2 verify fire (test-only, no consumer). fired_at=${firedAt}`,
    },
  );
  pass('firePipeline invocation completed without throwing');

  // Verify (1) message in pending inbox
  const pendingAfter = readdirSync(pendingDir).filter((f) => f.endsWith('.json'));
  const newPending = pendingAfter.filter((f) => f.includes('-from-loom-cron-'));
  if (newPending.length >= 1) {
    pass(`inbox/jarvis/pending/ has new message from loom-cron (count: ${newPending.length})`);
    // Read the most recent one to confirm content
    const mostRecent = newPending
      .map((f) => ({ name: f, mtime: statSync(join(pendingDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)[0];
    const msgContent = JSON.parse(readFileSync(join(pendingDir, mostRecent.name), 'utf8'));
    if (msgContent.from === 'loom-cron') pass(`message.from = 'loom-cron'`);
    else fail(`message.from unexpected: ${msgContent.from}`);
    if (msgContent.to === 'jarvis') pass(`message.to = 'jarvis'`);
    else fail(`message.to unexpected: ${msgContent.to}`);
    if (msgContent.text?.includes(firedAt)) pass(`message.text echoes the fire timestamp`);
    else fail(`message.text doesn't contain the expected timestamp`);
    if (msgContent.priority === 'normal') pass(`message.priority = 'normal'`);
    else fail(`message.priority unexpected: ${msgContent.priority}`);

    // CLEANUP: move it through inflight -> processed -> rm so the inbox
    // doesn't accumulate unconsumed test messages
    const inflightPath = join(inflightDir, mostRecent.name);
    const processedPath = join(processedDir, mostRecent.name);
    renameSync(join(pendingDir, mostRecent.name), inflightPath);
    renameSync(inflightPath, processedPath);
    rmSync(processedPath);
    pass('cleaned up test message from inbox (pending -> inflight -> processed -> rm)');
  } else {
    fail(`expected new message in inbox/jarvis/pending/, found 0 new (delta: ${pendingAfter.length - pendingBefore})`);
  }

  // Verify (2) events log appended
  if (existsSync(eventsFile)) {
    const eventLinesAfter = readFileSync(eventsFile, 'utf8').split('\n').filter((l) => l.includes('"agent":"jarvis"')).length;
    if (eventLinesAfter > eventLinesBefore) {
      pass(`events log appended for jarvis (${eventLinesBefore} -> ${eventLinesAfter} lines)`);
      // Confirm the line shape is right
      const lines = readFileSync(eventsFile, 'utf8').split('\n').filter((l) => l.includes('"agent":"jarvis"'));
      const last = JSON.parse(lines[lines.length - 1]);
      if (last.event === 'cron_fired') pass(`event.event = 'cron_fired'`);
      else fail(`event.event unexpected: ${last.event}`);
      if (last.metadata?.cron_name === 'phase2-verify-fire') pass(`event.metadata.cron_name = 'phase2-verify-fire'`);
      else fail(`event.metadata.cron_name unexpected: ${last.metadata?.cron_name}`);
    } else {
      fail(`expected events log to grow for jarvis, but ${eventLinesBefore} == ${eventLinesAfter}`);
    }
  } else {
    fail(`expected events file ${eventsFile} to exist`);
  }
} catch (err) {
  fail(`Phase 2 round-trip failed: ${err.message}`);
}

// 5. Hard-link integrity (still matches canonical)
try {
  const linked = readFileSync(join(agentDir, 'CLAUDE.md'), 'utf8');
  const canonical = readFileSync('C:\\Users\\isaac\\.claude\\CLAUDE.md', 'utf8');
  if (linked === canonical) pass('CLAUDE.md hard-link integrity verified');
  else fail('CLAUDE.md hard-link diverged from canonical');
} catch (err) {
  fail(`CLAUDE.md check failed: ${err.message}`);
}
try {
  const linked = readFileSync(join(agentDir, 'MEMORY.md'), 'utf8');
  const canonical = readFileSync('C:\\Users\\isaac\\.claude\\projects\\C--Users-isaac\\memory\\MEMORY.md', 'utf8');
  if (linked === canonical) pass('MEMORY.md hard-link integrity verified');
  else fail('MEMORY.md hard-link diverged from canonical');
} catch (err) {
  fail(`MEMORY.md check failed: ${err.message}`);
}

// 6. Did NOT break Phase 1 dirs
for (const f of ['AGENTS.md', 'CLAUDE.md', 'GOALS.md', 'GOALS.json', 'GUARDRAILS.md', 'HEARTBEAT.md', 'IDENTITY.md', 'MEMORY.md', 'ONBOARDING.md', 'pending-prompt.json', 'SOUL.md', 'SYSTEM.md', 'TOOLS.md', 'USER.md']) {
  if (existsSync(join(agentDir, f))) pass(`Phase 1 file still present: ${f}`);
  else fail(`Phase 1 file MISSING: ${f}`);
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
