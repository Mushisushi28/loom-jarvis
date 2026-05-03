# loom-agents

Multi-agent multiplexer for JARVIS — spawn N parallel Claude Code REPLs, manage
them from one terminal, and point standby personas at incoming jobs.

**Spec:** `C:\Users\isaac\.claude\projects\C--Users-isaac\memory\spec_loom_agents_2026-04-29.md`

## Status

`scaffold` — stubs only. See spec for phasing plan.

## Structure

```
agents/
├── agent-host/       Phase 1 — pty wrapper for one agent process
├── registry/         Phase 2 — JSON state catalog of running agents
├── personas/         Phase 4 — pre-baked agent configs (demo-builder, etc.)
├── multiplexer/      Phase 3 — TUI pane layout + keystroke routing
├── standby-queue/    Phase 4 — file-bus inbox for incoming jobs
│   └── inbox/        drop a job JSON here; standby agent picks it up
└── mcp-server/       Phase 2 — loom__agents__* MCP tools
```

## Quick start (once Phase 2 ships)

```bash
# Spawn a demo-builder agent
loom agents spawn demo-builder

# List agents
loom agents list

# Open multiplexer TUI
loom agents attach
```

## Job format (standby-queue)

Drop a JSON file into `standby-queue/inbox/` with shape:
```json
{
  "jobId": "<uuid>",
  "persona": "demo-builder",
  "payload": {
    "businessName": "High Level Automotive",
    "phone": "403-555-1234",
    "industry": "auto-shop"
  }
}
```
A standby agent matching the persona will pick it up, execute, and report back
via loom-channel.
