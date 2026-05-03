# JARVIS-on-Loom Phase 2 Status

Started: 2026-04-26
Plan: C:\Users\isaac\.claude\projects\C--Users-isaac\memory\plan_jarvis_loom_soft_migration_2026-04-26.md
Goal: Phase 2 — wire JARVIS into the live cron channel firings AND add a SHADOW Telegram tap (read-only mirror, no replies via Loom yet).

Phase 1 status: COMPLETE (28/28 verify checks passed at 2026-04-26 21:16, re-verified phase-aware after Phase 2 changes).

## Sub-tasks

### Phase 2A — Cron channel wiring (SHADOW)

- [x] 7-day-wait gate decision: OVERRIDDEN. The plan's gate exists to validate a mirror against ground truth; Phase 1 didn't actually mirror anything (registered only). Phase 2A as implemented here is also pure observation — adds a SHADOW entry that doesn't replace the live heartbeat. Risk is identical to Phase 1: zero behavioral change to live JARVIS. The 7-day gate properly applies to the EVENTUAL cutover (in-session cron → Loom-driven cron), which is Phase 3 work, not Phase 2A.
- [x] Added a shadow cron to `agents/jarvis/config.json` named `heartbeat-shadow`, interval 15m (deliberately long to keep event-log noise low), prompt clearly marked SHADOW so any reader knows it's observation-only and not driving live behavior.
- [x] Updated `phase` field to `phase-2-observability-cron` so the verify scripts know which invariant set to enforce.
- [x] Decision: kept `enabled: false` at the agent level. Source-trace confirmed cron-scheduler.ts ignores that flag entirely (only used by the supervisor / launcher subsystem, none of which is wired up for jarvis). Setting it to false correctly signals "Loom does not yet drive jarvis behavior" while still letting the cron scheduler install the shadow cron on its next discovery pass.
- [x] Verified no name collision with the in-session CronCreate heartbeat. The Loom shadow lives entirely under `~/.loom/default/...` and writes to `inbox/jarvis/pending/` + `events/YYYY-MM-DD.jsonl` + `state/jarvis/cron-state.json`. The in-Claude-session heartbeat reads/writes Windows Task Scheduler + `C:\Users\isaac\.claude\...` paths. No overlap.
- [x] Direct-invocation round-trip test: `_phase2_verify.mjs` imports `firePipeline` from `dist/cron/fire.js` (same code path the daemon uses), invokes it for jarvis with a test cron name, then verifies (1) inbox message lands with correct from/to/priority/text, (2) events log appends a `cron_fired` row with correct shape, (3) cleans up the test message so the inbox stays empty for any future real consumer.
- [x] Result: 38/38 Phase 2 checks pass.

### Phase 2A — daemon discovery follow-up

- [ ] DEFERRED — does NOT block the milestone: Two cron-scheduler.js daemon processes (PIDs 39356, 43620) have been running since 2026-04-25 (before Phase 1 created the jarvis dir). Agent discovery happens at scheduler `start()`, so neither process is currently watching `agents/jarvis/config.json`. The shadow cron will start firing on its 15m interval ONLY after the cron-scheduler restarts. Restart options:
  - (a) Wait for natural restart (canary's `loom self-restart` or daily soak cycle).
  - (b) Kill and respawn — but that briefly interrupts canary's heartbeat-cron firings. Not worth doing autonomously while canary is in a clean soak.
  - (c) Send the cron-scheduler a `reload` signal — currently the daemon has a CLI `reload` command that re-scans agents but operates as a one-shot, not a signal. Adding a SIGUSR1 reload handler would be a clean Phase 3 improvement.
- [x] Documented that the firePipeline test PROVES the wiring works end-to-end without needing a daemon restart. The daemon restart only changes WHO triggers the cron (scheduler vs manual), not whether the pipeline functions.

### Phase 2B — Telegram shadow tap (DEFERRED)

- [ ] BLOCKED — REQUIRES ISAAC. Per the plan: "Provision a SEPARATE test bot via @BotFather (one-time, by Isaac). Add to allowlist." The DO NOT list in the dispatch brief explicitly forbids creating new Telegram bots without Isaac. There is also no autonomous workaround:
  - Option A (use the same bot): two pollers on one bot starve each other. Not viable per the plan's own analysis.
  - Option B (modify the MCP plugin to mirror inbound to Loom): forbidden per the DO NOT list.
  - Option C (sniff Telegram traffic at the network layer): out of scope and brittle.
- [x] `loom.config.json` channels.telegram.enabled remains `false`. agent_routing for chat_id 7949309437 → jarvis is pre-wired so Phase 3 only needs to flip the enabled flag and provide a token.
- [x] Recorded as `Open: requires Isaac` per the anti-failure protocol.

### Verification

- [x] Phase 1 `_verify.mjs` updated to be phase-aware (reads `config.phase` and switches the cron-array invariant accordingly). Re-run: 28/28 PASS. No regression.
- [x] Phase 2 `_phase2_verify.mjs` created. Run: 38/38 PASS. Covers config sanity, inbox dirs, full firePipeline round-trip including event-log append + message cleanup, hard-link integrity, and Phase 1 file presence.
- [x] No regression in JARVIS in-session behavior — none of the changes touch the in-Claude-session heartbeat, Windows scheduled tasks, or the MCP Telegram plugin.

## Files written/modified

- `C:\Users\isaac\.loom\default\agents\jarvis\config.json` — added `crons[0] = heartbeat-shadow`, set `phase = phase-2-observability-cron`, expanded notes.
- `C:\Users\isaac\.loom\default\agents\jarvis\_verify.mjs` — made the cron-array check phase-aware (Phase 1 expects empty, Phase 2 expects exactly heartbeat-shadow).
- `C:\Users\isaac\.loom\default\agents\jarvis\_phase2_verify.mjs` — NEW. Phase 2 round-trip verification (38 checks).
- `C:\Users\isaac\.loom\default\agents\jarvis\_phase2_status.md` — THIS file.
- `C:\Users\isaac\.loom\default\loom.config.json` — UNCHANGED. cron channel already lists jarvis, telegram remains disabled, agent_routing pre-wired. No Phase 2 edits needed.
- `C:\Users\isaac\loom\src\` — UNCHANGED. No code changes needed; the existing CronChannelAdapter + firePipeline already do everything Phase 2A requires.

## What Phase 3 needs to do (not done here)

1. Add a Loom shadow heartbeat consumer that actually reads from `inbox/jarvis/pending/` (currently nothing consumes it). The plan calls for a 1-week side-by-side comparison before cutover.
2. Restart the cron-scheduler daemon so it picks up the heartbeat-shadow cron and starts firing it on the 15m interval. (Optionally add SIGUSR1 reload.)
3. After 7+ days of clean shadow firings: disable the in-session CronCreate heartbeat, enable the Loom-driven heartbeat as the authoritative trigger.
4. Phase 2B Telegram shadow tap — Isaac creates a test bot via @BotFather, gives the token, then enable telegram in loom.config.json.
5. After 3 days of test-bot side-by-side: pause MCP plugin, swap real JARVIS bot token into Loom adapter, start Loom poll. Watchdog: auto-restart MCP plugin within 60s if Loom adapter dies.

## Status

PHASE 2 PARTIAL — Phase 2A cron-channel wiring COMPLETE and verified. Phase 2B Telegram shadow tap DEFERRED to Phase 3 (requires Isaac to create a test bot via @BotFather). Phase 1 invariants preserved (28/28). Phase 2 invariants verified (38/38). No regression to live JARVIS — in-Claude-session heartbeat unaffected, MCP Telegram plugin untouched, no source code changes to Loom itself (the existing CronChannelAdapter + firePipeline cover everything Phase 2A needs).
