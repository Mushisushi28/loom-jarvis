# Personas

A persona is a pre-baked agent configuration that defines how a standby agent
should behave, what model and tools it uses, and where it works.

## Format

Each persona is a JSON file at `.loom/agents/personas/<name>.json`:

```jsonc
{
  "name": "string",                  // unique, kebab-case
  "description": "string",
  "model": "string",                 // e.g. "claude-sonnet-4-6"
  "systemPrompt": "string | null",   // null = Claude Code default
  "tools": ["Bash", "Read", ...],    // tool allowlist
  "env": {},                         // extra env vars injected into the agent process
  "workingDirTemplate": "string",    // may contain {jobId}
  "idleTimeoutMs": 0,                // 0 = never timeout
  "standby": true,                   // if true, agent waits in standby-queue for jobs
  "notes": "string"
}
```

## Bundled personas

| Name           | Purpose                                          |
|----------------|--------------------------------------------------|
| demo-builder   | End-to-end demo site build + deploy for Chinook  |

## Adding a persona

1. Create `<name>.json` following the format above.
2. If `standby: true`, the agent-host will subscribe to `standby-queue/inbox/`
   for job files matching `persona: "<name>"`.
3. Restart loom-agents MCP server to register the new persona.
