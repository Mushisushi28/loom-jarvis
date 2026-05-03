# loom-computer-use: Dispatch Helper

Documents the pattern subagent prompts should use to opt into isolated Win32 desktops.

## How agent_id routing works

Every loom-computer-use tool routes to a per-agent `uvx windows-mcp` child process
pinned to a named Win32 desktop (`WinSta0\<name>`). Isolation means:
- Mouse, keyboard, clipboard are scoped to that desktop
- Agents cannot see or interfere with each other's GUI

## agent_id resolution order (per tool call)

1. `agent_id` passed explicitly in tool arguments  highest priority
2. `LOOM_AGENT_ID` environment variable             automatic if set
3. `"default-agent"` fallback                       no isolation, one-time warning logged

## Opt-in patterns

### Option A: Set LOOM_AGENT_ID in subagent env (recommended)

Set `LOOM_AGENT_ID=<unique-id>` in the subagent's process environment at spawn time.
All computer-use tool calls from that agent will automatically route to that id's desktop.

```
LOOM_AGENT_ID=loom-agent-abc123
```

The dispatcher (parent agent / orchestrator) should:
1. Generate a unique id: `loom-agent-<timestamp>` or `loom-agent-<task-slug>`
2. Pass it as an env var when spawning the subagent
3. Optionally pre-register a desktop name via `loom__computer_use__set_agent_desktop`

### Option B: Pass agent_id explicitly on every call

```json
{ "name": "Click", "arguments": { "agent_id": "loom-agent-abc123", "loc": [100, 200] } }
```

Verbose but always works. Useful for short one-off calls.

### Option C: Pre-register desktop then use env var

```json
{
  "name": "loom__computer_use__set_agent_desktop",
  "arguments": {
    "agent_id": "loom-agent-abc123",
    "desktop_name": "loom-agent-abc123"
  }
}
```

Then set `LOOM_AGENT_ID=loom-agent-abc123`. All subsequent tool calls will spawn the
child process on `WinSta0\loom-agent-abc123` with full CreateDesktopW isolation.

## Env var name

`LOOM_AGENT_ID` — chosen over `CLAUDE_AGENT_ID` because:
- Namespace matches the `loom-*` project convention
- Not ambiguous with any future Claude native env vars
- Clear ownership: this is a Loom routing concern, not a Claude concern

## Example subagent system prompt snippet

```
Your agent id for this session is: loom-agent-XXXXX
The LOOM_AGENT_ID environment variable is set to: loom-agent-XXXXX
All loom__computer_use__* tool calls will automatically route to your isolated Win32 desktop.
You do not need to pass agent_id explicitly — it is inherited from env.
```

## Lifecycle

- First tool call for an agent_id spawns a `uvx windows-mcp` child (optionally pinned to a named desktop)
- Child stays alive for the duration of the MCP server session
- Call `loom__computer_use__kill_agent` to tear down early
- On MCP server exit, all children are SIGTERM'd

## Known gaps

- The Agent tool (Claude Code) does not currently inject LOOM_AGENT_ID automatically.
  The orchestrating agent must set it explicitly in the subagent prompt or env.
- desktop-keeper.ps1 must be running for named desktop creation to succeed.
  Fallback is WinSta0\Default (no isolation) if keeper is unavailable.
