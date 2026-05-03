# loom-computer-use

Loom MCP server. Wraps all 18 Windows-MCP tools with per-agent Win32 desktop routing.

## Architecture

Proxy (Architecture A): each `agent_id` gets its own `uvx windows-mcp` stdio child process.
Tool calls are forwarded to the correct child and responses relayed back.

**Phase 3 (current):** Phase 2 baseline + three gap fixes:

1. **Job Object (KILL_ON_JOB_CLOSE)** — `spawn-on-desktop.ps1` creates a Win32 Job Object
   and assigns the uvx child to it. When the PS relay exits for any reason (kill, crash, normal
   exit), the OS closes the Job handle and auto-kills uvx + all its sub-processes (python.exe,
   etc.). No orphan processes.

2. **Add-Type cache** — the C# helper in `spawn-on-desktop.ps1` is compiled to
   `spawn-helper.dll` on first use and reloaded via `Add-Type -Path` on subsequent spawns.
   Saves 3-8 seconds per cold spawn. Delete the DLL to force recompile if the source changes.

3. **Per-agent clipboard buffer** — `loom__computer_use__set_clipboard` / `get_clipboard`
   store data in an in-process Map keyed by `agent_id`. This is **independent of** the Win32
   system clipboard (which the proxied `Clipboard` tool uses). Use it for secrets or
   agent-private scratchpad values that must never touch the OS clipboard.

**Phase 2 baseline:** each agent's child is pinned to its own Win32 CreateDesktopW desktop
via `spawn-on-desktop.ps1`. The PS helper calls `CreateProcessW` with
`STARTUPINFO.lpDesktop = "WinSta0\<name>"` and `STARTF_USESTDHANDLES` so the child
inherits Node's stdio pipes through the transparent PS relay. `desktop-keeper.ps1`
holds the desktop handle alive. Keyboard, mouse, and Win32 clipboard are automatically
isolated per desktop.

Flow: `Node ↔ PS relay (spawn-on-desktop.ps1) ↔ uvx windows-mcp [on named desktop]`

Fallback: if `CreateProcessW` fails or keeper is unavailable, logs a warning and
falls back to `WinSta0\Default` (no isolation).

## Usage

Every tool accepts `agent_id`. Pass any string — it becomes the routing key.

```json
{ "name": "Snapshot", "arguments": { "agent_id": "my-agent", "use_vision": true } }
{ "name": "Click",    "arguments": { "agent_id": "my-agent", "loc": [100, 200] } }
{ "name": "Type",     "arguments": { "agent_id": "my-agent", "text": "hello world" } }
```

### Automatic agent_id via environment variable

Subagents launched via the Agent tool can set `LOOM_AGENT_ID` in their process environment.
When a tool call arrives without an explicit `agent_id`, the server falls back to:

1. `LOOM_AGENT_ID` env var (set by dispatcher/subagent spawn)
2. `"default-agent"` with a one-time warning (no desktop isolation)

**Dispatcher pattern:**
```
# In subagent system prompt or spawn env:
LOOM_AGENT_ID=loom-agent-<unique-id>
```

**Or call `loom__computer_use__set_agent_desktop` first** to pre-register the agent_id with a named
Win32 desktop before any tool calls are made.

## Management tools

- `loom__computer_use__set_agent_desktop` — register agent_id with a Win32 desktop name
- `loom__computer_use__list_agents` — list active sessions (shows ps_wrapper_pid + desktop_child_pid)
- `loom__computer_use__kill_agent` — kill child process for an agent
- `loom__computer_use__list_desktops` — list all Win32 desktops from keeper
- `loom__computer_use__set_clipboard` — store agent-private text (in-process, NOT Win32 clipboard)
- `loom__computer_use__get_clipboard` — retrieve agent-private text (in-process, NOT Win32 clipboard)

**Clipboard tool vs set/get_clipboard:**
- `Clipboard` (proxied) — reads/writes the Win32 system clipboard on the agent's desktop. Desktop-scoped via Win32.
- `set_clipboard` / `get_clipboard` (native) — in-process Map. Never touches the OS. Use for secrets.

## MCP registration (add to settings.local.json)

```json
"loom-computer-use": {
  "command": "node",
  "args": ["C:\\Users\\isaac\\.loom\\computer-use\\index.mjs"]
}
```

## Tools

18 Windows-MCP proxied tools: Click, Type, Scroll, Move, Shortcut, Wait, Snapshot, Screenshot,
App, PowerShell, MultiSelect, MultiEdit, Process, Clipboard, Scrape, Notification, Registry, FileSystem.

6 Loom-native management tools: set_agent_desktop, list_agents, kill_agent, list_desktops,
set_clipboard, get_clipboard.

## Phase 3 components

- `spawn-on-desktop.ps1` — Updated: Job Object (KILL_ON_JOB_CLOSE) + Add-Type DLL cache.
- `spawn-helper.dll` — Auto-generated compiled C# helper. Delete to force recompile.
- `index.mjs` — Added agentClipboards map + set_clipboard / get_clipboard tools.
- `test/phase3-uia.mjs` — Live test harness (clipboard isolation, UIA desktop diff, Job Object kill).

## Phase 2 components

- `spawn-on-desktop.ps1` — PowerShell CreateProcessW wrapper.
- `desktop-keeper.ps1` — sourced from `.loom/canvas/input/`. Holds Win32 desktop handles alive.

## Live testing

```
node C:\Users\isaac\.loom\computer-use\test\phase3-uia.mjs
```

Tests: clipboard isolation (fast, no uvx needed), management tools, UIA hidden-desktop
screenshot diff (requires uvx), Job Object kill (requires uvx).

## Known gaps

- windows-mcp behavior on hidden desktops unverified. Run `test/phase3-uia.mjs` to check.
  If init times out (15s), UIA fails on hidden Win32 desktops — Phase 2/3 gap still open.
- Snapshot/Screenshot base64 chunking not implemented (Phase 4 backlog).
- Job Object DLL cache has no auto-invalidation — delete `spawn-helper.dll` after PS source changes.
