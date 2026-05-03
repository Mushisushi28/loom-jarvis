# Loom Inventory — 2026-05-03

**Inventory Type:** Overnight push readiness assessment  
**Scan Date:** 2026-05-03 ~01:00 UTC  
**Purpose:** Map all Loom subsystems, identify finish-and-test targets for an overnight dev push

---

## File-system map

```
C:\Users\isaac\.loom\                    (Loom canonical root)
├── agents/                              Multi-agent multiplexer
├── bin/                                 CLI entry (loom, loom.cmd)
├── canary/                              Claude Code sandbox
├── canvas/                              Virtual display + input routing
├── chrome/                              Profile-aware Chrome MCP
├── computer-use/                        Per-agent Win32 desktop isolation
├── default/                             Legacy agent config (pre-Loom)
├── loom-core/                           Bootstrap + orchestrator + manifest
├── loom-exec/                           Subagent packaging (multi-provider)
├── loom-io/                             I/O subsystems (screen, sms-inbox)
├── loom-ux/                             UX subsystems (plan, templates, verify)
├── scripts/                             Utility scripts (cc-scrape, etc)
├── tmp/                                 Scratch workspace
└── .bak-pre-canonical-root-20260428/    Backup (pre-migration)

C:\Users\isaac\.claude\loom\             (Scheduler + inbox codebase)
├── inbox/                               Loom-tick job queue
├── inbox/processed/                     Processed tick jobs
├── expired/                             Expired/archived jobs
├── lib/                                 Shared libs
├── logs/                                Runtime logs
├── loom-tick.ps1                        Main scheduler loop
├── loom-schedule.ps1                    Job submission
├── loom-list.ps1                        Job listing
├── loom-cancel.ps1                      Job cancellation
└── node_modules/                        Dependencies (cron-parser, luxon, etc)

C:\Users\isaac\.claude\multi-provider\   (Proxy + subagent dispatch)
├── server.mjs                           Multi-provider proxy server
├── proxy-watchdog.mjs                   Proxy health watchdog
├── subagent-mcp.mjs                     Multi-provider subagent MCP
├── catalog.json                         Model catalog
├── config.json                          Provider configs
└── generate-subagents.mjs               Subagent alias generator
```

**Total subsystem directories:** 15 (including scheduler, proxy, multi-provider)  
**Recent activity (last 14 days):** ~100+ files modified across chrome/, canary/, computer-use/, loom-core/  
**Loom memory files:** 27 (specs, projects, build logs)

---

## Runtime services

| Service | Type | Status | PID / Task Name | Managed By |
|---------|------|--------|-----------------|------------|
| **Loom-Tick** | Scheduled task | Running (Ready) | Task: `Loom-Tick` | Windows Task Scheduler |
| **Loom-Keepalive** | Scheduled task | Running (Ready) | Task: `Loom-Keepalive` | Windows Task Scheduler |
| **Loom-SMS-Poller** | Scheduled task | Running (Ready) | Task: `Loom-SMS-Poller` | Windows Task Scheduler |
| **Loom-Bootstrap** | Scheduled task | Ready (on-demand) | Task: `Loom-Bootstrap` | Windows Task Scheduler |
| **LoomCanaryBootstrap** | Scheduled task | Ready (on-demand) | Task: `LoomCanaryBootstrap` | Windows Task Scheduler |
| **LoomCanaryStartup** | Scheduled task | Ready (on-demand) | Task: `LoomCanaryStartup` | Windows Task Scheduler |
| **LoomProxyWatchdog** | Scheduled task | Running | Task: `LoomProxyWatchdog` | Windows Task Scheduler |
| **Multi-provider proxy** | Node process | Running | PID 19580 | proxy-watchdog.mjs |
| **loom-agents MCP** | Node process | Running | PID 17688 | Claude Code stdio |
| **loom-canary MCP** | Node process | Running | PID 18916 | Claude Code stdio |
| **loom-chrome bridge** | Node process | Running | PID 21648 | Chrome native host |
| **multi-provider-subagents MCP** | Node process | Running | PID 18324 | Claude Code stdio |
| **Mixgram MCP** | Node process | Running | PID 18820 | Claude Code stdio |
| **PM2 daemon** | Node process | Running | PID 19892 | Background service |

**Active MCP servers:** 5 (loom-agents, loom-canary, multi-provider-subagents, mixgram, chrome-bridge)  
**Always-on services:** 8 scheduled tasks (7 active, 1 disabled legacy)

---

## Subsystems

### loom-chrome
- **Source:** `C:\Users\isaac\.loom\chrome\`
- **Description:** Profile-aware Chrome browser automation MCP (native messaging + extension)
- **Status:** ALIVE
- **Spec:** `spec_loom_chrome_unified_2026-04-28.md`, `spec_loom_chrome_rebuild_2026-05-01.md`
- **Components:**
  - Extension: `extension/` (manifest v3, background.js, sidepanel OAuth loader)
  - Native host: `native-host/loom-bridge.mjs` (per-profile pipe bridge)
  - MCP server: `mcp-server/server.mjs` (bun, stdio)
  - Tools: 20+ (navigate, screenshot, click, type, find_element, print_to_pdf, etc)
- **Runtime:** MCP running (PID 21648 bridge active), extension ID `epldcfmkebkhdpkkmhohipdhkcgojhfa`
- **Last modified:** 2026-05-01 (print_to_pdf feature added)
- **Next:** Test print_to_pdf with live Chrome profile, verify PDF output quality, document edge cases

---

### loom-canary
- **Source:** `C:\Users\isaac\.loom\canary\`
- **Description:** Claude Code sandbox for testing canary builds without touching live JARVIS
- **Status:** WIRED-NOT-VERIFIED (Phase 1 complete, auth caveat)
- **Spec:** `spec_loom_canary_2026-04-29.md`, `loom_canary_phase1_complete_2026-04-30.md`
- **Components:**
  - Launcher: `launcher/start-sandbox.ps1` (runas wrapper)
  - Bootstrap: `bootstrap/install-canary.ps1` (claude install inside sandbox)
  - MCP server: `mcp-server/index.mjs` (spawn/status/kill tools)
  - Vault subset: `vault-subset/` (curated 13.5 MB skill/hook/agent subset)
  - Separate user: `LoomCanary` Windows account, claude v2.1.123 installed
- **Runtime:** MCP running, scheduled tasks ready, smoke test passes
- **Last modified:** 2026-04-30 (Phase 1 complete)
- **Auth caveat:** Shares OAuth token with main install (not isolated yet — Phase 2 fix)
- **Next:** Phase 2: dedicate separate Anthropic API key (Bitwarden: `loom-canary anthropic api key`), switch canary to API-key auth, wire MCP tools to Telegram for `test this in canary` jobs

---

### loom-agents
- **Source:** `C:\Users\isaac\.loom\agents\`
- **Description:** Multi-agent multiplexer — spawn N parallel Claude Code REPLs, route jobs to standby personas
- **Status:** SCAFFOLD (MCP wired, agent-host stub only)
- **Spec:** `spec_loom_agents_2026-04-29.md`
- **Components:**
  - agent-host: `agent-host/index.mjs` (pty wrapper stub)
  - registry: `registry/` (planned JSON state catalog)
  - personas: `personas/` (pre-baked agent configs: demo-builder, coder, etc)
  - multiplexer: `multiplexer/` (TUI pane layout, keystroke routing — stub)
  - standby-queue: `standby-queue/inbox/` (job drop zone — stub)
  - MCP server: `mcp-server/index.mjs` (5 tools live: spawn/list/send/kill/attach)
- **Runtime:** MCP running (PID 17688), tools callable but no backing implementation
- **Last modified:** 2026-04-29 (MCP tools wired)
- **Next:** Implement Phase 1 (agent-host pty wrapper + spawn tool), test with single demo-builder agent

---

### loom-canvas
- **Source:** `C:\Users\isaac\.loom\canvas\`
- **Description:** Virtual monitor layer + per-agent input routing (dedicated displays for agents)
- **Status:** WIRED-NOT-VERIFIED (Phase 1 scaffold-mock, VDD install required)
- **Spec:** `spec_loom_canvas_2026-04-28.md`, `loom_canvas_topology_2026-04-29.md`
- **Components:**
  - MCP server: `mcp-server/index.mjs` (11 tools: list, create, attach, screenshot, etc)
  - Input router: `mcp-server/input-router.mjs` (WM_CHAR, WM_KEYDOWN, WM_LBUTTONDOWN)
  - VDD installer: `install/install-vdd.ps1` (requires admin, Isaac action)
  - Test harness: `test/proof-of-input.mjs` (WM_CHAR proof verified)
- **Runtime:** MCP server not registered (no stdio entry), tools untested
- **Current topology:** Canvas 0 (1536x864), Canvas 1 (1920x1080) — physical only
- **Last modified:** 2026-04-30
- **Next:** Register MCP in settings.local.json, test physical display tools (screenshot, list_windows_on), install VDD driver (Isaac action), verify virtual canvas creation

---

### loom-computer-use
- **Source:** `C:\Users\isaac\.loom\computer-use\`
- **Description:** Per-agent Win32 desktop isolation wrapper for Windows-MCP (18 proxied tools + 6 native)
- **Status:** ALIVE (Phase 3 complete, Job Object + clipboard isolation)
- **Spec:** README at `computer-use/README.md` (no separate memory spec)
- **Components:**
  - MCP server: `index.mjs` (proxy router + management tools)
  - PowerShell relay: `spawn-on-desktop.ps1` (CreateProcessW + Job Object)
  - Desktop keeper: `desktop-keeper.ps1` (sourced from loom-canvas)
  - Compiled helper: `spawn-helper.dll` (C# Add-Type cache)
  - Test harness: `test/phase3-uia.mjs` (clipboard, UIA, Job Object kill tests)
- **Runtime:** MCP server registered, tested via phase3-uia harness
- **Last modified:** 2026-05-02 (send_to_self feature added)
- **Phase 3 gaps:** UIA behavior on hidden desktops unverified, base64 chunking not implemented
- **Next:** Run full test/phase3-uia.mjs suite, verify UIA screenshot diff on hidden desktop, implement base64 chunking for Snapshot/Screenshot (Phase 4)

---

### loom-screen
- **Source:** `C:\Users\isaac\.loom\loom-io\screen\`
- **Description:** Unified MCP namespace for browser + OS computer-use (router shim)
- **Status:** SCAFFOLD (manifest only, no implementation)
- **Spec:** `spec_loom_screen_2026-04-28.md`
- **Components:**
  - Manifest: `manifest.json` (subsystem identity)
  - MCP server stub: `mcp-server/index.mjs` (not implemented)
  - Package: `package.json` (deps listed)
- **Runtime:** Not registered, no active runtime
- **Last modified:** 2026-04-28
- **Next:** Phase 1: implement shim router proxying loom__screen__browser__* to loom-chrome and loom__screen__os__* to Windows-MCP

---

### loom-sms-inbox
- **Source:** `C:\Users\isaac\.loom\loom-io\sms-inbox\`
- **Description:** Twilio inbound SMS poller (JARVIS phone number +16696006675)
- **Status:** ALIVE
- **Spec:** `jarvis_phone_number.md` (memory file)
- **Components:**
  - Poller: `poller.mjs` (node script, polls Twilio API, writes to loom-tick inbox)
  - Scheduled task: `loom-sms-poller.ps1` (Windows task wrapper)
  - Log: `sms-poller.log` (79 KB, active)
- **Runtime:** Scheduled task `Loom-SMS-Poller` running (Ready), last log entry 2026-05-03 01:07
- **Last modified:** 2026-05-01
- **Next:** Verify SMS delivery end-to-end (send test SMS to +16696006675, check loom-tick inbox pickup)

---

### loom-tick (scheduler)
- **Source:** `C:\Users\isaac\.claude\loom\`
- **Description:** Cron-style scheduler for JARVIS (job queue + inbox processor)
- **Status:** ALIVE
- **Spec:** `project_loom_jarvis_extension_layer.md` (subsystem listed)
- **Components:**
  - Main loop: `loom-tick.ps1` (PowerShell, runs via scheduled task)
  - Job submission: `loom-schedule.ps1` (CLI tool)
  - Job listing: `loom-list.ps1` (CLI tool)
  - Job cancellation: `loom-cancel.ps1` (CLI tool)
  - Inbox: `inbox/` (JSON job files)
  - Processed: `inbox/processed/` (archived jobs by date)
  - Logs: `logs/loom-tick.log` (active)
- **Runtime:** Scheduled task `Loom-Tick` running (Ready), last log 2026-04-28 11:09
- **Last modified:** 2026-04-27
- **Next:** Verify tick loop is processing new jobs, check for stale processed/ entries, test end-to-end job submission

---

### loom-soft-restart
- **Source:** `C:\Users\isaac\.loom\loom-core\restart\`
- **Description:** Session continuity across JARVIS restarts (snapshot active mp jobs, re-inject on SessionStart)
- **Status:** ALIVE
- **Spec:** `loom_soft_restart_built_2026-04-28.md`
- **Components:**
  - State writer: `state-writer.mjs` (append-only JSONL ledger)
  - Driver: `driver.mjs` (snapshot + spawn jarvis.cmd --soft)
  - Hook: `C:\Users\isaac\.claude\hooks\loom-soft-restart-recover.mjs` (SessionStart recovery)
  - State: `state/jobs.jsonl` (event ledger)
  - Flag: `state/soft-restart.flag` (restart marker)
  - Watchdog: `watchdog.mjs` (hang detection, auto-restart)
  - Smoke test: `smoke-test.mjs` (dry-run harness)
- **Runtime:** Hook registered, state/ directory active
- **Last modified:** 2026-04-28
- **Next:** Trigger soft-restart, verify recovery injects jobs correctly, test watchdog auto-restart on hang

---

### loom-bootstrap
- **Source:** `C:\Users\isaac\.loom\loom-core\`
- **Description:** Orchestrator for all always-on Loom services (proxy, scheduler, watchdog, channels, etc)
- **Status:** ALIVE
- **Spec:** Embedded in `loom-core/manifest.json` + `BUILD_REPORT.md`
- **Components:**
  - Runtime: `runtime.mjs` (CLI entry for loom doctor/status/start/stop)
  - Manifest: `manifest.json` (subsystem registry, healthcheck configs)
  - Bootstrap script: `bootstrap.ps1` (scheduled task wrapper)
  - Scheduled task: `Loom-Bootstrap` (on-demand startup)
  - Logs: `logs/` (proxy.log, scheduler.log, channels.log, etc)
- **Runtime:** Scheduled task ready, `loom` CLI working (`bin/loom` + `bin/loom.cmd`)
- **Last modified:** 2026-05-01
- **Manifest subsystems tracked:** proxy, proxy-watchdog, scheduler, channels (4 core, 3+ pending)
- **Next:** Run `loom doctor` to verify all subsystem healthchecks, wire missing subsystems (loom-chrome, loom-canvas, loom-computer-use) into manifest

---

### loom-exec/subagents (multi-provider)
- **Source:** `C:\Users\isaac\.loom\loom-exec\subagents\multi-provider\` (junction to `.claude\multi-provider\`)
- **Description:** Multi-provider model catalog + subagent dispatch (Z.ai, OpenAI, Anthropic)
- **Status:** ALIVE
- **Spec:** `loom_subagents_packaging_2026-04-28.md`, `loom_packaged_process_codex_2026-04-28.md`
- **Components:**
  - Proxy server: `server.mjs` (127.0.0.1:18765, Anthropic API shim)
  - Proxy watchdog: `proxy-watchdog.mjs` (health monitor, auto-restart)
  - Subagent MCP: `subagent-mcp.mjs` (run_multi_provider_subagent tool)
  - Catalog: `catalog.json` (model definitions: GLM-5, GLM-5.1, Codex, etc)
  - Config: `config.json` (provider API keys, routes)
  - Generator: `generate-subagents.mjs` (alias script)
  - Preflight: `loom-proxy-preflight.mjs` (health check before spawn)
- **Runtime:** Proxy running (PID 19580), MCP running (PID 18324), watchdog active (Task: LoomProxyWatchdog)
- **Last modified:** 2026-04-28
- **Next:** Verify Z.ai credit balance, test Codex subagent spawn, audit catalog.json for stale models

---

### loom-channels
- **Source:** `C:\Users\isaac\.claude\mcp-servers\loom-channel\` (referenced in manifest)
- **Description:** Channel adapter MCP (Telegram + future adapters)
- **Status:** WIRED-NOT-VERIFIED (manifest entry, no confirmed runtime)
- **Spec:** `loom_channels_built_2026-04-28.md`
- **Components:**
  - MCP server: `server.ts` (Bun stdio server)
  - Log: `C:\Users\isaac\.claude\loom\logs\loom-channel.log` (referenced in manifest)
- **Runtime:** Not confirmed in ps output (may be stdio child)
- **Last modified:** 2026-04-28 (per memory)
- **Next:** Verify loom-channel MCP is registered in settings.local.json, test channel__send tool, wire to loom-tick for job routing

---

### loom-ux (plan/templates/verify)
- **Source:** `C:\Users\isaac\.loom\loom-ux\`
- **Description:** UX tooling subsystems (planning, templates, verification)
- **Status:** SCAFFOLD (directories exist, no implementations)
- **Spec:** None (lightweight utility subsystems)
- **Components:**
  - plan/: Planning tools (stub)
  - templates/: Code templates (stub)
  - verify/: Verification harness (stub)
- **Runtime:** No active runtime
- **Last modified:** 2026-04-28
- **Next:** Define scope (likely merge into loom-core or deprecate)

---

### loom-mac-port
- **Source:** N/A (conceptual, deferred to EDITH agent)
- **Description:** macOS port of Loom subsystems (via Cortex OS sibling agent)
- **Status:** IDEA-ONLY
- **Spec:** `project_loom_mac_port_2026-04-28.md`
- **Components:** None
- **Runtime:** N/A
- **Next:** Deferred until EDITH (Mac M1 agent) is stable

---

## Out-of-scope / candidates to drop

1. **`.loom/default/`** — Legacy agent config, pre-Loom migration. Likely safe to archive.
2. **`.loom/.bak-pre-canonical-root-20260428/`** — Backup from Loom root migration (April 28). Can archive after confirming nothing was lost.
3. **`loom-ux/`** — Stub directories with no active work. Either define scope or merge into loom-core.
4. **`JARVIS_Loom_Tick` scheduled task** — Disabled duplicate of `Loom-Tick`. Safe to delete.
5. **Multi-provider tmp files** — `tmp-*.mjs`, `*.bak-*` in `.claude\multi-provider\` — old backups, safe to prune.

---

## Recommended overnight workplan

**Priority order (impact + dependency):**

### Top 3 (finish first):
1. **loom-computer-use Phase 3 verification**
   - **Why:** Already ALIVE, Phase 3 complete, but UIA hidden-desktop gap unverified. Blocks canvas integration.
   - **Task:** Run `test/phase3-uia.mjs` full suite, verify UIA screenshot diff on hidden desktop (if init timeout, document gap and defer), implement base64 chunking for Snapshot/Screenshot.
   - **ETA:** 1-2 hours
   - **Blocker risk:** Low (already works, just missing test coverage)

2. **loom-canvas MCP registration + test**
   - **Why:** WIRED-NOT-VERIFIED. Tools are ready but never registered or tested. Unblocks agent isolation.
   - **Task:** Add loom-canvas MCP to settings.local.json, test physical display tools (list, screenshot, list_windows_on, attach), document VDD install requirement for Isaac.
   - **ETA:** 1 hour
   - **Blocker risk:** Low (physical tools should work immediately, VDD is Isaac's action)

3. **loom-agents Phase 1 (agent-host pty wrapper)**
   - **Why:** MCP tools are wired but agent-host is stub-only. Unblocks multi-agent workflow testing.
   - **Task:** Implement agent-host/index.mjs (node-pty spawn + control socket), wire to spawn tool, test with single `claude` REPL session, verify stdout capture.
   - **ETA:** 2-3 hours
   - **Blocker risk:** Medium (pty + stdio piping, Windows quirks possible)

### Next tier (high value, lower urgency):
4. **loom-canary Phase 2 (API key auth isolation)**
   - **Why:** Phase 1 complete but shares OAuth with main install. Auth isolation is incomplete.
   - **Task:** Provision separate Anthropic API key (Bitwarden: `loom-canary anthropic api key`), update bootstrap to set ANTHROPIC_API_KEY in LoomCanary env, test smoke with API key auth.
   - **ETA:** 1 hour
   - **Blocker risk:** Low

5. **loom-tick end-to-end job test**
   - **Why:** ALIVE but last log entry is April 28 (5 days stale). Need to verify it's still processing jobs.
   - **Task:** Submit test job via loom-schedule.ps1, check inbox pickup, verify processed/ archive, tail logs/loom-tick.log.
   - **ETA:** 30 minutes
   - **Blocker risk:** Low

6. **loom-chrome print_to_pdf verification**
   - **Why:** Feature added May 1 but not tested end-to-end.
   - **Task:** Test print_to_pdf with live Chrome profile (jarvis or default), verify PDF output quality, document edge cases.
   - **ETA:** 30 minutes
   - **Blocker risk:** Low

### Cleanup / hygiene:
7. **loom doctor audit**
   - **Why:** Manifest tracks 4 subsystems (proxy, watchdog, scheduler, channels), but 8+ subsystems are live. Manifest drift.
   - **Task:** Run `loom doctor`, wire missing subsystems (loom-chrome, loom-canvas, loom-computer-use, loom-agents, loom-canary) into manifest.json, verify all healthchecks.
   - **ETA:** 1 hour
   - **Blocker risk:** Low

8. **Archive .bak and default/ dirs**
   - **Why:** Cleanup stale backups and legacy configs.
   - **Task:** Move `.loom/.bak-pre-canonical-root-20260428/` and `.loom/default/` to archive location, verify nothing lost.
   - **ETA:** 15 minutes
   - **Blocker risk:** None

---

## Summary stats

| Metric | Count |
|--------|-------|
| **Total subsystems identified** | 15 |
| **ALIVE (running + healthy)** | 6 (loom-chrome, loom-computer-use, loom-sms-inbox, loom-tick, loom-soft-restart, loom-bootstrap, loom-exec/subagents) |
| **WIRED-NOT-VERIFIED** | 3 (loom-canvas, loom-canary Phase 1, loom-channels) |
| **SCAFFOLD (dirs exist, minimal code)** | 4 (loom-agents, loom-screen, loom-ux) |
| **IDEA-ONLY** | 1 (loom-mac-port) |
| **Candidates to drop** | 5 (default/, .bak/, loom-ux/, JARVIS_Loom_Tick task, mp tmp files) |
| **Scheduled tasks (active)** | 7 |
| **Active MCP servers** | 5 |
| **Memory files (specs + projects)** | 27 |
| **Files modified last 14 days** | 100+ |

---

## Recommended top-3 subsystems to finish first

1. **loom-computer-use** — Phase 3 verification (UIA test, base64 chunking)
2. **loom-canvas** — MCP registration + physical display tool test
3. **loom-agents** — Phase 1 agent-host pty wrapper implementation

**Rationale:** All three are already scaffolded or partially complete, unblock key workflows (agent isolation, multi-agent), and have low blocker risk. Finishing these three tonight would move 3 subsystems from WIRED-NOT-VERIFIED/SCAFFOLD to ALIVE.

---

## Drift detected

1. **loom-tick last log April 28** — Scheduled task shows Ready, but last log entry is 5 days old. Tick loop may be stalled or logging to wrong location.
2. **Manifest drift** — `loom-core/manifest.json` tracks only 4 subsystems (proxy, watchdog, scheduler, channels), but 8+ are live. Needs sync.
3. **loom-channels runtime unconfirmed** — Manifest references it, but no ps output confirms it's running. May be stdio child or deregistered.
4. **loom-canary auth caveat** — Phase 1 complete but shares OAuth token with main install. Not true isolation yet (Phase 2 fix pending).

---

**Inventory file:** `C:\Users\isaac\.loom\LOOM_INVENTORY_2026-05-03.md`  
**Next action:** Review recommended top-3 subsystems, prioritize overnight push targets, run verification tests.
