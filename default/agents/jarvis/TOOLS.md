# JARVIS Tools (Loom Mirror)

JARVIS runs inside Claude Code, not under the Loom daemon. The complete tool surface is:

- Claude Code built-ins (Read/Write/Edit/Glob/Grep/Bash/PowerShell/Skill/etc.)
- All MCP servers configured in `C:\Users\isaac\.claude\settings.json` and `C:\Users\isaac\.claude\settings.local.json`
- Notable: Telegram plugin, Windows-MCP, multi-provider-subagents, mempalace, mixgram, claude-in-chrome, vibe-prospecting

This Loom agent directory does NOT need its own tool registration. Phase 2 will introduce a `loom bus` CLI that JARVIS invokes from inside the Claude Code session — that CLI is documented at `C:\Users\isaac\loom\README.md` and `C:\Users\isaac\loom\QUICKSTART.md`.

## Phase 2 tool surface preview

When `loom bus` becomes part of JARVIS's regular toolkit:

- `loom bus check-inbox` — unified inbox across telegram + cron + agent messages
- `loom bus send-message <agent> <priority> '<msg>' [reply_to]` — agent-to-agent
- `loom bus send-telegram <chat_id> "<msg>"` — outbound Telegram via Loom adapter
- `loom bus log-event <category> <type> <severity> --meta '<json>'` — dashboard activity feed
- `loom bus update-heartbeat "<status>"` — heartbeat liveness
- `loom bus list-agents` — discover other agents on the bus
- `loom bus list-tasks --agent jarvis` — task queue
