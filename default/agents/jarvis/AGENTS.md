# Agents on the Bus (from JARVIS's perspective)

## JARVIS

This agent. See `IDENTITY.md` (linked to `C:\Users\isaac\vault\00-System\JARVIS.md`).

Phase 1: registered, dormant, observability only.

## Loom-resident peers

- **canary** — heartbeat sentinel + bus tester. Currently active. See `~/.loom/default/agents/canary/`.
- **agent** — generic worker template. See `~/.loom/default/agents/agent/`.
- **analyst** — analysis worker template. See `~/.loom/default/agents/analyst/`.
- **orchestrator** — coordinator template. See `~/.loom/default/agents/orchestrator/`.

When Phase 2 lands, JARVIS can message these peers via:
```bash
loom bus send-message canary normal '<msg>'
loom bus send-message orchestrator high '<urgent task>'
```

In Phase 1, JARVIS does NOT participate in agent-to-agent messaging. It dispatches via the multi-provider-subagents MCP tool instead (mp-zai-glm-5-turbo default).
