# Loom Phase 2 — Deferred / Next

MVP shipped 2026-04-27. The following items are explicitly OUT OF SCOPE for the MVP and need separate work.

## 1. Session-start inbox scan

**What:** When a JARVIS Claude Code session starts, scan `C:\Users\isaac\.claude\loom\inbox\` for unread (un-archived) messages and surface them at first heartbeat.

**Why deferred:** Touches Claude Code startup hooks and the working_state regenerator. Higher blast radius than the MVP scheduler itself.

**Sketch:**
- After read, move file to `inbox/processed/<yyyy-mm-dd>/` so it isn''t re-surfaced.
- Could piggyback on the existing `working_state.md` regenerator — append a "Loom messages since last tick" section.
- Or hook into `~/.claude/hooks/SessionStart` if one is wired.

## 2. Persistent heartbeats (recurring schedule)

**What:** Cadence-defined recurring entries — "every 30 min", "every 2h", "every weekday at 9am" — stored in the same queue, fired by the same tick.

**Why deferred:** Different schema (cron expression instead of `fire_at`), needs cursor tracking to avoid double-fires after restart, and conflict logic when a heartbeat fires while a JARVIS session is mid-heartbeat.

**Sketch:**
- New file `heartbeat.jsonl` next to `schedule.jsonl`.
- Schema: `{ id, cron: "0 */2 * * *", prompt, channel, last_fired_at, owner }`.
- Tick walks both files. Heartbeat rows compute "next fire after last_fired_at" via a small cron parser (or use `pwsh-cron` / hand-roll for the simple cases).
- Conflict: if a heartbeat is due AND a JARVIS session is currently heartbeating (detect via lock file or PID check), defer to next tick.

## 3. MCP server wrapper

**What:** Expose `loom.schedule(when, prompt, channel)`, `loom.list()`, `loom.cancel(id)` as MCP tools so JARVIS calls them directly instead of shelling out.

**Why deferred:** MCP wiring is its own project and the PowerShell wrapper is fine for V0.

**Sketch:**
- Tiny Node MCP server that wraps the same JSONL operations.
- Add to `.claude\mcp-servers\loom\`.
- Lazy-load via the existing MCP catalog.

## 4. Multi-channel delivery

**What:** Already partially supports `telegram | session_inbox | log`. Needs:
- Real Telegram retry on relay-down (currently swallows with log).
- `session_inbox` should optionally trigger a notification (toast?) when JARVIS isn''t running, so Isaac knows something is queued waiting for him.
- Add `email` channel via SMTP.

## 5. Conflict resolution: tick fires while JARVIS is heartbeating

**What:** If a Loom-driven heartbeat fires at the same instant the in-session CronCreate heartbeat does, both will run. Need a single-source-of-truth.

**Why deferred:** Phase 2A in the soft-migration plan. Requires Loom-driven heartbeats to be live first (item 2 above).

**Sketch:**
- Lock file at `C:\Users\isaac\.claude\loom\heartbeat.lock` with PID + timestamp.
- Tick acquires lock before firing a heartbeat row; releases after writing inbox.
- In-session heartbeat checks lock before running.

## 6. Migration: existing one-off schtasks → Loom queue

**What:** Tasks like `JARVIS_Isaac_18th_Birthday`, `JARVIS_Prachands_9AM_Nudge`, etc. are hand-crafted PowerShell schtasks. They should migrate into the Loom queue so they''re visible alongside everything else.

**Why deferred:** Existing tasks fire imminently (next 8h). Don''t touch them now. Migrate after they fire OR migrate by adding equivalent Loom rows then deleting the schtasks once verified.

**Sketch:**
- Enumerate `Get-ScheduledTask | Where-Object { $_.TaskName -like "JARVIS_*" -and $_.TaskName -ne "JARVIS_Loom_Tick" }`
- For each, extract trigger time + action body, convert to a Loom row.
- After verifying the Loom row would fire correctly, `Unregister-ScheduledTask` the old one.

## 7. Queue maintenance / log rotation

**What:** `schedule.jsonl` grows forever. Every tick rewrites it. Eventually slow.

**Sketch:**
- Periodic compaction: move rows where `fired==true AND fired_at < now - 30d` to `archive/schedule-<yyyy-mm>.jsonl`.
- `loom-tick.log` rotation by size (>5 MB → roll to `.1`, `.2`, ...).

## 8. Observability dashboard

**What:** A `loom-status.ps1` that prints: how many pending, next 5 to fire, last 5 fired, log tail.

**Trivial; just hasn''t been written.**
