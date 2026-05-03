# JARVIS on Loom — Phase 1 (Observability)

Created: 2026-04-26

## What this is

JARVIS registered as a Loom agent for **observability only**. Loom does NOT drive JARVIS in this phase.

JARVIS continues running exactly as before:
- In-Claude-session `CronCreate` for the heartbeat
- MCP Telegram plugin for inbound/outbound Telegram
- Existing dispatch-loop architecture (mp-zai-glm-5-turbo subagents)

This directory adds:
- A presence on the Loom dashboard
- An empty inbox at `~/.loom/default/inbox/jarvis/{pending,processed,inflight}/` ready for Phase 2 to populate
- Telegram channel routing pre-wired (`chat_id 7949309437 -> jarvis`) but the channel itself is disabled
- A cron channel registration so a future shadow-heartbeat can fire to jarvis without code changes

## Files

| File | Purpose | Type |
|------|---------|------|
| `config.json` | Loom agent config. `enabled: false`, `crons: []`. Phase 1 is dormant. | Loom-specific |
| `pending-prompt.json` | Empty placeholder. Will hold pending session prompts in Phase 2. | Loom-specific |
| `IDENTITY.md` | Hard link to `C:\Users\isaac\vault\00-System\JARVIS.md` (canonical) | Hard link |
| `CLAUDE.md` | Hard link to `C:\Users\isaac\.claude\CLAUDE.md` (canonical) | Hard link |
| `MEMORY.md` | Hard link to `C:\Users\isaac\.claude\projects\C--Users-isaac\memory\MEMORY.md` (canonical) | Hard link |
| `SOUL.md` | Mirror — points back to canonical IDENTITY/CLAUDE | Loom-specific |
| `GOALS.md` / `GOALS.json` | Mirror — points to working_state + task board | Loom-specific |
| `GUARDRAILS.md` | Phase-1-specific guardrails + pointer to canonical feedback index | Loom-specific |
| `HEARTBEAT.md` | Documents the Phase 2A target heartbeat. Not run in Phase 1. | Loom-specific |
| `USER.md` | Mirror — points to canonical user_personal_profile.md | Loom-specific |
| `TOOLS.md` | Documents Phase 2 `loom bus` CLI surface | Loom-specific |
| `SYSTEM.md` | Phase 1 invariants + failure modes to watch | Loom-specific |
| `AGENTS.md` | Other agents on the bus (canary, agent, analyst, orchestrator) | Loom-specific |
| `ONBOARDING.md` | Documents that JARVIS does NOT need Loom onboarding | Loom-specific |
| `_status.md` | Phase 1 sub-task checklist + completion timestamp | Status |
| `_verify.mjs` | Phase 1 verification + round-trip smoke test (28 checks) | Test |
| `_verify_loader.mjs` | Verifies real Loom config loader parses our `loom.config.json` | Test |
| `README.md` | This file | Doc |

## Channel routing

`~/.loom/default/loom.config.json` (sibling of this directory's parent) was created with:

```json
{
  "channels": {
    "telegram": { "enabled": false, "agent_routing": { "7949309437": "jarvis" }, "default_agent": "jarvis", ... },
    "cron":     { "enabled": true,  "agents": ["canary", "jarvis"] }
  }
}
```

Telegram disabled because the MCP plugin is still polling the JARVIS bot. Two pollers on one bot starve each other (per the soft-migration plan, this is what Phase 2B addresses with a dedicated test bot).

## How to verify

```bash
cd C:\Users\isaac\.loom\default\agents\jarvis
node _verify.mjs        # 28 structural + round-trip checks
node _verify_loader.mjs # actual loom production loader parses our config
```

Both should exit 0.

## Reversion

If anything breaks, this is fully reversible in two commands:

```powershell
Remove-Item -Recurse -Force C:\Users\isaac\.loom\default\agents\jarvis
Remove-Item -Recurse -Force C:\Users\isaac\.loom\default\inbox\jarvis
# also restore loom.config.json or remove the jarvis entries from cron.agents and telegram.agent_routing
```

JARVIS is not affected because Loom never drove behavior in Phase 1.

## What's NOT done (Phase 2 work)

- **Phase 2A (cron shadow heartbeat)**: add a Loom cron entry mirroring the in-session heartbeat. Run for 1 week comparing firings before swapping.
- **Phase 2B (Telegram migration)**: provision a test bot via @BotFather, add to allowlist, run side-by-side for 3 days, then swap real bot's token in.

Per plan, Phase 2 should be a separate decision after Phase 1 has 7+ days of clean operation.
