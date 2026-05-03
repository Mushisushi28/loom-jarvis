# loom-canary

Loom subsystem for testing Claude Code canary builds, plugin changes, hook edits, and risky config without touching the live JARVIS install.

## Chosen primitive: Separate Windows user account

Windows 11 Home (EditionID=Core) does not ship Windows Sandbox (`Containers-DisposableClientVM`) or full Hyper-V (`Microsoft-Hyper-V-All`). Feature detection confirmed both absent. Precedent: this machine already uses `CodexSandboxOffline` and `CodexSandboxOnline` local accounts for Codex isolation — same pattern applies here.

## What is isolated

- `C:\Users\LoomCanary\.claude\` — separate from `C:\Users\isaac\.claude\`
- MCP servers, settings.json, settings.local.json, OAuth tokens — all per-user
- Installed npm globals — per-user profile

## What is shared

- Node/npm/bun/git binaries (system-wide installs)
- The `C:\Users\isaac\.loom\canary\scratch\` drop zone (both accounts can write here)
- Internet connectivity

## Quick start

```powershell
# One-time setup (run as isaac, admin prompt needed for New-LocalUser)
C:\Users\isaac\.loom\canary\launcher\start-sandbox.ps1

# Inside the new session window:
C:\Users\isaac\.loom\canary\bootstrap\install-canary.ps1
```

## Directory layout

```
loom-canary/
├── README.md
├── manifest-fragment.json
├── launcher/
│   ├── start-sandbox.ps1       main entry
│   ├── canary.wsb              WSB stub (TODO: Home edition can't use this)
│   └── start-user-fallback.ps1 runas / user-account path (stub)
├── bootstrap/
│   └── install-canary.ps1      runs inside the sandbox session
├── vault-subset/
│   ├── README.md               curation rules
│   └── manifest.json           include/exclude list
├── scratch/
│   └── .gitkeep
└── mcp-server/
    └── index.mjs               stub MCP: spawn / status / bring-down
```

## MCP tool prefix

`loom__canary__*` — tools land when mcp-server/index.mjs is wired into Claude Code.

## Phase plan

| Phase | Goal |
|-------|------|
| 1 | Working launcher + bootstrap: LoomCanary user exists, claude.cmd runs inside |
| 2 | MCP wrapper: spawn/status/bring-down tools live |
| 3 | Test harness: drive a test suite from the host session |
| 4 | Automated regression: nightly canary vs stable diff |
