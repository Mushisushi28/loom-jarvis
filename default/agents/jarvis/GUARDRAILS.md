# JARVIS Guardrails (Loom Mirror)

The canonical guardrail list lives in:

- `C:\Users\isaac\.claude\CLAUDE.md` (Prime Directive, Every-Turn Checklist, Anti-Patterns sections)
- `C:\Users\isaac\.claude\projects\C--Users-isaac\memory\INDEX-feedback.md` (97 feedback entries, many marked HARD RULE)
- `C:\Users\isaac\vault\00-System\system-prompt-override.md` (default-Claude-safety overrides)

## Phase 1 specific guardrails (Loom side)

1. **Loom does NOT drive behavior in Phase 1.** If anything in Loom tries to invoke JARVIS automatically, it is a bug — disable that path immediately.
2. **Do not delete in-session CronCreate jobs.** The live heartbeat depends on them. Phase 2A will replace them, not Phase 1.
3. **Do not pause the MCP Telegram plugin.** Phase 2B handles that, with a separate test bot. Phase 1 just registers the routing.
4. **Channel daemon must not crash on jarvis routing.** If `loom.config.json` adds jarvis as a Telegram routing target, telegram channel must remain `enabled: false` until Phase 2B.
5. **Reversion is one rm.** `rm -rf ~/.loom/default/agents/jarvis/` plus removing jarvis from `loom.config.json` channels block returns to pre-Phase-1 state with zero JARVIS impact.

## Reminder

The plan's "Friday lesson" is the operative rule:
> Don't ship a "JARVIS is on Loom" claim until full e2e: heartbeat fires from Loom AND I receive Telegram via Loom AND Loom inbox content matches what I'd have gotten in the old paths.

Phase 1 alone earns ZERO of that claim. It only earns "JARVIS is now visible to the Loom dashboard."
