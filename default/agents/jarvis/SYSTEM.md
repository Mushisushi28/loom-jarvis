# JARVIS System Notes (Loom Mirror)

## Runtime

- Host: Windows 11 Home, two monitors (left vertical, right horizontal).
- Shell: bash (Git Bash) for cross-platform paths; PowerShell for Windows-specific work.
- Process: JARVIS = a Claude Code session. Loom is a sibling system, not a parent.
- Loom daemon location: `C:\Users\isaac\loom\` (built sources in `dist/`).
- Loom state root: `C:\Users\isaac\.loom\default\` (this directory's parent's parent).

## In-Phase-1 invariants

- `enabled: false` in `config.json` — channel daemon must not spawn a JARVIS worker.
- `crons: []` — no Loom cron fires for jarvis.
- Telegram channel in `loom.config.json` is `enabled: false` — no second poller on the JARVIS bot.
- All canonical files (CLAUDE.md, MEMORY.md, IDENTITY.md) are Windows hard links so edits remain canonical.

## Failure modes to watch

- Channel daemon adds jarvis to Telegram routing but telegram is enabled — would create dual-poller. Mitigation: keep telegram disabled until Phase 2B with its dedicated test bot.
- A future maintainer flips `enabled: true` here without realizing JARVIS is a session, not a daemon-spawnable agent. Mitigation: `notes` field in config.json documents this.
- Loom dashboard treats jarvis as DEAD because no heartbeat updates land in `~/.loom/default/heartbeats/jarvis.json`. This is correct in Phase 1 — JARVIS isn't checking in via Loom yet.
