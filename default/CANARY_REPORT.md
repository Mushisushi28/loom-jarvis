# Loom Canary Report
Generated: 2026-04-25T11:41:30Z

## Summary
LOOM CANARY: STABLE

## Build Status
- typecheck: pass (1 bug fixed: approval-bridge.ts imported BusPaths/Approval from bus/index.ts which doesn't export them — fixed to import from types/index.ts)
- build: pass (dist/cli/index.js and dist/daemon/cron-scheduler.js produced)
- tests: pass 11/11

## Round Results
- round1_liveness: pass — Claude stable (PID 144332 in Round 1, 59724 in soak). Heartbeat seeded via CLI. Supervisor log clean (no errors).
- round2_bus_roundtrip: pass — send-message queued, task created (task_1777116370454_723), event logged. All confirmed in filesystem.
- round3_cron: pass — heartbeat-cron installed [node-schedule] 1m, manual fire succeeded, cron-state/canary.json has last_fire timestamp.
- round4_restart: pass — killed Claude PID 144332, supervisor detected exit=-1, restarted in 2s, new Claude PID 142320 started successfully.
- round5_stop: pass — supervisor.stop file created, Claude killed, supervisor logged "stop file detected after exit; supervisor exiting", lock file removed, both processes confirmed gone.
- soak_10min: pass — Claude alive all 10 checks (05:31:30–05:41:24), 0 supervisor exits, disk grew 221KB→233KB (+12KB over 10min from cron inbox messages, linear/predictable), heartbeat fresh throughout.

## Process IDs (soak run)
- agent_pid: 59724 (Claude, soak run)
- supervisor_pid: 143440 (soak run)
- state_root: ~/.loom/default

## Bugs Fixed
1. **approval-bridge.ts type imports** (antigravity bug): `BusPaths` and `Approval` types imported from `../bus/index.js` which doesn't export them. Fixed: import from `../types/index.js`.
2. **canary config.json interval "60s"** (config error): `parseDurationMs` only supports m/h/d/w units. Fixed: changed to `"1m"`.
3. **parseDurationMs missing "s" support** (source bug): regex `^(\d+)(m|h|d|w)$` rejected seconds. Fixed: regex now `^(\d+)(s|m|h|d|w)$` with `s: 1_000` multiplier.
4. **templates/analyst/config.json BOM** (antigravity bug): file had UTF-8 BOM (EF BB BF) causing JSON.parse failure in cron scheduler. Fixed: stripped BOM.
5. **templates/orchestrator/config.json BOM** (antigravity bug): same issue. Fixed: stripped BOM.
6. **Claude exits immediately when spawned hidden** (operational): `Start-Process -WindowStyle Hidden` with stdout/stderr redirect removes TTY, Claude exits code=1. Fix: spawn with `-WindowStyle Normal`. Supervisor's interactive loop requires a real console.

## Flagged Issues (not blocking, for week 2)
- **Cron double-fire**: Each supervisor restart spawns a fresh cron scheduler. Dev-mode template discovery causes analyst/orchestrator crons to also be installed. Result: heartbeat-cron fires ~2x/min instead of 1x/min during the soak. Mitigation: set `LOOM_CRON_BACKEND=task-scheduler` for production (deduplicated via Windows Task Scheduler), or disable dev-mode template discovery when live agents dir exists.
- **Inbox accumulates unread messages**: Claude (interactive mode, no real Telegram token) doesn't process inbox. 28 messages accumulated over 10min. Not pathological but needs real token for agent to consume messages.
- **loom crash-alert command not found**: SessionEnd hook tries to run `loom crash-alert` which doesn't exist in the CLI. Results in a hook error on every Claude exit. Non-fatal but noisy.
- **No claude.pid file**: `isAgentClaudeRunning()` in fire.ts checks for `agents/canary/claude.pid` which the supervisor doesn't write. The supervisor writes `supervisor.lock` (supervisor PID) but not Claude's PID. Wake-up trigger always falls through to `writePendingPrompt`. Low priority for solo mode.

## NEXT
safe to add bridge week 2 — provided real BOT_TOKEN is wired before bridge activation. Fix cron double-fire first (it will double-bill tokens when real Claude responds to every cron message).
