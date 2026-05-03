# JARVIS Heartbeat (Loom Mirror)

## Status: NOT WIRED IN PHASE 1

JARVIS's live heartbeat runs via in-Claude-session `CronCreate` (Windows scheduled task driving the heartbeat skill). It does NOT execute the Loom heartbeat protocol below.

This file documents what the equivalent Loom heartbeat WILL look like when Phase 2A (cron migration) ships.

## Phase 2A target heartbeat (DEFERRED — do not run yet)

Mirror of canary's heartbeat with JARVIS-specific steps:

1. `loom bus update-heartbeat "<1-sentence summary of current dispatch state>"`
2. Sweep inbox: `loom bus check-inbox` then ack/process. Inbox feeds from Telegram + cron + agent-to-agent.
3. Re-read working_state.md for hot context (don't just trust last-write timestamp).
4. Check task board: `node C:\\Users\\isaac\\.claude\\tasks\\rebuild-board-summary.mjs --check`
5. Log heartbeat event: `loom bus log-event heartbeat agent_heartbeat info --meta '{"agent":"jarvis"}'`
6. Append daily memory entry under `C:\\Users\\isaac\\.claude\\projects\\C--Users-isaac\\memory\\episodes\\YYYY-MM-DD\\loom-heartbeat-HHMM.md`
7. Read GOALS / working_state. If working_state is stale (>4h), refresh.
8. Resume highest-priority task.
9. Guardrail self-check (especially the dispatch / Telegram-reply rules in CLAUDE.md).

## Phase 1 actual behavior

Nothing. Loom cron is disabled for jarvis (`crons: []`, `enabled: false`).
