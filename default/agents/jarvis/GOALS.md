# JARVIS Goals (Loom Mirror)

## Phase 1 (this directory's purpose)

Registered as a Loom agent for observability only. JARVIS's actual goals live in:

- `C:\Users\isaac\.claude\projects\C--Users-isaac\memory\working_state.md` (hot)
- `C:\Users\isaac\.claude\projects\C--Users-isaac\memory\MEMORY.md` (index — hard-linked here as `MEMORY.md`)
- `C:\Users\isaac\.claude\tasks\board\` (canonical task board)

## Phase 2 (when greenlit)

Migrate cron and Telegram inbound to flow through Loom bus. See `C:\Users\isaac\.claude\projects\C--Users-isaac\memory\plan_jarvis_loom_soft_migration_2026-04-26.md` for staged sequence.

## Why this file is not the source of truth

JARVIS lives in the Claude Code session, not under Loom's daemon. Loom's GOALS.md is consumed by Loom-resident agents (canary, agent, analyst). JARVIS reads from its canonical memory stack instead.
