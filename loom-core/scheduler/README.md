# Loom Persistent Scheduler (Phase 3)

A disk-backed scheduler that survives Claude Code session restarts. Schedule a prompt to fire seconds, days, weeks, or months in the future. A Windows scheduled task (`JARVIS_Loom_Tick`) polls the queue every minute and either drops fired rows into JARVIS's inbox, sends them via Telegram, or pushes them over SSH to a peer agent (M1, Friday).

Phase 3 adds recurring schedules, bidirectional A2A, broadcast, TTL, and list/cancel utilities.

## Files

| Path | Purpose |
|------|---------|
| `schedule.jsonl` | Append-only ndjson queue. One JSON row per scheduled item. |
| `loom-tick.ps1` | Scheduler engine. Reads queue, fires due rows, marks state. |
| `loom-schedule.ps1` | Wrapper to enqueue a row. |
| `loom-list.ps1` | Print queue with status filtering (NEW Phase 3) |
| `loom-cancel.ps1` | Cancel a pending row by id (NEW Phase 3) |
| `lib/cron-next.js` | Cron parser shell-out (NEW Phase 3, uses cron-parser v5) |
| `inbox/` | Where fired local rows land as `<ts>-<id>.md`. |
| `outbound/` | Staging dir for remote (SCP) deliveries. |
| `expired/` | TTL-expired rows are moved here for audit. (NEW Phase 3) |
| `logs/loom-tick.log` | Tick history (every fire, every error). |

## Schema (per row)

```jsonc
{
  "id":           "uuid",
  "fire_at":      "2026-04-30T13:53:00-06:00",
  "prompt":       "the prompt to inject when fired",
  "channel":      "telegram | session_inbox | log",
  "fired":        false,
  "routed":       false,
  "cancelled":    false,                       // Phase 3
  "recurrence":   "*/5 * * * *",               // Phase 3 (cron OR "every Ns")
  "fired_count":  0,                           // Phase 3 (recurring only)
  "last_fired_at":"...",                       // Phase 3 (recurring only)
  "expires_at":   "2026-05-01T00:00:00-06:00", // Phase 3 (optional TTL)
  "owner":        "jarvis",
  "from":         "jarvis",
  "to":           "local | jarvis | m1 | friday | broadcast",
  "reply_to":     "<msg-id>"                   // optional thread ref
}
```

State transitions:
- One-off rows: `fired:true` (local) or `routed:true` (remote) after delivery.
- Recurring rows: `fire_at` advances to next cron occurrence; `fired_count` increments.
- Cancelled rows: `cancelled:true` + `fired:true` (terminal).
- Expired rows: removed from queue, copied to `expired/`.

## Usage

### One-off, fire at absolute time
```powershell
& loom-schedule.ps1 `
    -When "2026-05-03T09:00:00-06:00" `
    -Prompt "remind isaac about X" `
    -Channel session_inbox `
    -Owner jarvis
```

### Relative time
```powershell
& loom-schedule.ps1 -When "+90s" -Prompt "test fire"        # 90 seconds
& loom-schedule.ps1 -When "+5d"  -Prompt "next-week ping"   # 5 days
```
Suffixes: `s`, `m`, `h`, `d`.

### Recurring (Phase 3)
```powershell
# Standard 5-field cron
& loom-schedule.ps1 -Recurrence "*/5 * * * *"  -Prompt "5-min heartbeat"
& loom-schedule.ps1 -Recurrence "0 9 * * 1-5"  -Prompt "weekday 9am" -When "2026-04-28T09:00:00-06:00"

# Convenience: "every Ns/Nm/Nh/Nd"
& loom-schedule.ps1 -Recurrence "every 30s"    -Prompt "tick"
& loom-schedule.ps1 -Recurrence "every 6h"     -Prompt "6-hour ping" -To broadcast
```

When `-Recurrence` is set without `-When`, fire_at is computed from the cron's next occurrence.

### Per-row TTL (Phase 3)
```powershell
& loom-schedule.ps1 -When "+1h" `
                    -Recurrence "every 5m" `
                    -ExpiresAt "2026-05-01T00:00:00-06:00" `
                    -Prompt "stops on May 1"
```

### Agent-to-agent (Phase 1+3)
```powershell
& loom-schedule.ps1 -When "+30s" -Prompt "hello sibling" -To m1
& loom-schedule.ps1 -When "+30s" -Prompt "ack" -To jarvis -ReplyTo "abc123"  # M1 cmd
& loom-schedule.ps1 -When "+30s" -Prompt "fan out" -To broadcast              # all peers
```

### List + cancel (Phase 3)
```powershell
& loom-list.ps1                          # all rows
& loom-list.ps1 -Status pending          # only pending
& loom-list.ps1 -Status recurring        # active recurring
& loom-list.ps1 -Filter "isaac"          # substring match on id or prompt
& loom-list.ps1 -Json                    # raw JSON output

& loom-cancel.ps1 -Id "<uuid>"           # cancel by full id
& loom-cancel.ps1 -Id "migrated-josh"    # cancel by unique prefix
```

### Channels
- `session_inbox` (default): writes a markdown file to `inbox/`. The `loom-channel` MCP injects it as `<channel source="loom" ...>` in the live JARVIS session.
- `telegram`: also POSTs to loom-relay at `127.0.0.1:18766/sendMessage`. Falls back gracefully if relay is down (logs `TG_FAIL`).
- `log`: inbox file only, no extra delivery.

## Windows scheduled task

Task name: `JARVIS_Loom_Tick`

- Schedule: every 1 minute (repeating Once trigger)
- Logon: S4U (service-for-user) - runs without storing password, no interactive session needed
- Battery: allowed to start on batteries
- Multiple instances: IgnoreNew (prevents tick pile-up if one tick takes >60s)

### Inspect
```powershell
Get-ScheduledTaskInfo -TaskName "JARVIS_Loom_Tick"
Get-Content C:\Users\isaac\.claude\loom\logs\loom-tick.log -Tail 30
```

## Mac (M1) sister install

The Mac side ships an equivalent set of bash scripts at `~/.claude/loom/`:
- `loom-tick.sh`, `loom-schedule.sh`, `loom-list.sh`, `loom-cancel.sh`
- Same schema, same protocol, same cron support (uses `node lib/cron-next.js` shell-out).
- Reverse-routes `to=jarvis` over SSH to `isaac@192.168.68.64`, `to=friday` to `root@ayla`.

## Bidirectional A2A reachability matrix

| from \ to | jarvis (Windows) | m1 (Mac) | friday (Linux) |
|-----------|------------------|----------|----------------|
| jarvis    | local           | SCP via OpenSSH | SCP via OpenSSH |
| m1        | SCP via OpenSSH | local    | SCP via OpenSSH |
| friday    | (not yet wired) | (not yet wired) | local |

Friday-side loom-tick is NOT yet installed; `to=friday` rows land in `~/jarvis-bridge/inbox/` and wait there.

## Migration log (2026-04-27)

| Original schtask | Loom row id | Status |
| :-- | :-- | :-- |
| `JARVIS_Isaac_18th_Birthday`     | `migrated-birthday-text-20260428` | DISABLED |
| `JARVIS_Prachands_9AM_Nudge`  | `migrated-josh-9am-nudge-20260428` | DISABLED |
| `JARVIS_Baileys_Wed_2PM_Nudge`| `migrated-baileys-wed-2pm-20260430` | DISABLED |
| `JARVIS_Isaac_Birthday_Voice`    | (kept; voice synth not in Loom yet) | ACTIVE |
| `JARVIS_Loom_Tick`               | (engine, never migrate) | ACTIVE |

## Verified

- 2026-04-27 19:25-19:53 (Phase 1 MVP): one-off fires both manual + autonomous via S4U.
- 2026-04-27 21:02 (Phase 1 A2A): JARVIS -> M1 SCP push.
- 2026-04-27 21:14 (Phase 3 sandbox): one-off + recurring (cron + every Ns) + TTL + cancel + list — all green.
- 2026-04-27 21:28 (Phase 3 reverse): M1 -> JARVIS SCP push.
- 2026-04-27 21:29 (Phase 3 friday): JARVIS -> Friday SCP push.
- 2026-04-27 21:30 (Phase 3 broadcast): single broadcast row landed at both M1 and Friday.
- 2026-04-27 21:31 (Phase 3 live recurring): production queue accepted recurring row, fired once, advanced fire_at, then cancelled cleanly.
