# vault-subset — curation rules

This directory controls which parts of isaac's live `.claude/` get copied into the LoomCanary user profile.

## Security rule

NEVER include:
- `settings.local.json` (contains live OAuth tokens and API keys)
- `.env` files anywhere
- `channels/.env`, `mcp-servers/loom-channel/.env`, any channel secrets
- `multi-provider/server.mjs` (proxy server — canary gets its own or goes direct)
- `vault/` directory (passwords, credentials)
- `plugins/local/*/` that embed secrets
- `loom-core/logs/` (irrelevant, large)
- Any file matching `*token*`, `*secret*`, `*credential*`, `*password*`, `*oauth*`

## Allowed (read-only copy into canary session)

These are safe because they contain no secrets, only behavior definitions:

- `skills/` — all skill definitions (give canary the same skill set)
- `CLAUDE.md` — but **strip** or replace the Bitwarden master password section before copying
- `hooks/` — hook examples for testing
- `agents/` — agent catalog definitions (not running agents)
- `loom/loom-tick.ps1` — scheduler script (canary can test scheduling)
- `tasks/` — task board structure (not board state, just schema/scripts)
- `memory/project_loom_jarvis_extension_layer.md` — Loom context doc

## manifest.json

See `manifest.json` for the machine-readable include/exclude list consumed by `bootstrap/install-canary.ps1`.

## Exclusion precedence

If a path is listed in both `include` and `exclude`, **exclude wins**.

## Updating

When a new safe resource lands in `.claude/` that canary should also have, add it to manifest.json `include` array. Never add secrets.
