# loom-screen

*One console for every pixel — browser, desktop, future Mac.*

`loom-screen` is the Loom subsystem for OS-level computer use. It collapses three current MCP surfaces (`Windows-MCP`, `chrome-jarvis`, `claude-in-chrome`) into a single `loom__screen__*` namespace.

- **`loom__screen__browser__*`** — proxies into [loom-chrome](../chrome/) (profile-aware Chrome bridge)
- **`loom__screen__os__*`** — proxies into upstream `windows-mcp` (Windows desktop automation); future macOS via Cortex OS sibling

## Status

**Scaffold only (2026-04-28).** Phase 1 (shim that proxies to existing servers) is design-landed; this directory holds only the stub.

See spec: `C:\Users\isaac\.claude\projects\C--Users-isaac\memory\spec_loom_screen_2026-04-28.md`

## Architecture

```
Claude Code / JARVIS
        │ stdio
        ▼
   loom-screen MCP (router)
   ├─ browser__* → loom-chrome MCP (existing)
   └─ os__*      → windows-mcp (uvx upstream)
                   future: Cortex OS bridge (Mac)
```

## Files

- `manifest.json` — subsystem identity + version
- `mcp-server/index.mjs` — stub MCP server (lists planned tools, returns "not implemented")
- `package.json` — Node deps (@modelcontextprotocol/sdk)

## Phase plan

| Phase | Scope | ETA |
|---|---|---|
| 1 | Shim router proxying to existing servers | 1-2h, deferred |
| 2 | Native loom-screen subsuming both | 1-2 days, later |
| 3 | macOS via Cortex OS sibling | deferred until Edith stable |

## Branding

`loom-screen` ships under the Loom umbrella. Lowercase wordmark, futuristic white, single accent thread. License: MIT (planned).
