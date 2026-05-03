# loom-canvas

Virtual monitor layer for JARVIS. Gives agents dedicated display surfaces and per-agent isolated input routing without touching Isaac's physical screen.

**Status:** Phase 1 scaffold-mock. Physical display tools work now. Virtual canvas creation requires VDD driver install (Isaac's action).

**Spec:** `C:/Users/isaac/.claude/projects/C--Users-isaac/memory/spec_loom_canvas_2026-04-28.md`

## Directory layout

```
canvas/
  manifest.json           -- tool inventory + status flags
  README.md               -- this file
  state.json              -- runtime state (active_canvas, agent_contexts, virtual_canvases)
  mcp-server/
    index.mjs             -- MCP server (stdio JSON-RPC, 11 tools)
    input-router.mjs      -- per-agent HWND-targeted input (WM_CHAR, WM_KEYDOWN, WM_LBUTTONDOWN)
  install/
    install-vdd.ps1       -- VDD driver install helper (requires admin, Isaac runs this)
  test/
    proof-of-input.mjs    -- WM_CHAR proof test
    proof-output-2026-04-29.txt -- test results
  screenshots/            -- auto-created by loom__canvas__screenshot
```

## Tools

| Tool | Status | Description |
|---|---|---|
| `loom__canvas__list` | works-now | List all displays (physical + virtual) |
| `loom__canvas__create` | mock-only | Create virtual monitor (needs VDD) |
| `loom__canvas__attach` | works-now | Move window (HWND) onto a display |
| `loom__canvas__screenshot` | works-now | Capture one display by index |
| `loom__canvas__list_windows_on` | works-now | Enumerate windows on a display |
| `loom__canvas__spectate_url` | stub | VNC/RDP spectate URL |
| `loom__input__send_click` | works-now | WM_LBUTTONDOWN/UP to HWND (no cursor move) |
| `loom__input__send_key` | works-now | WM_KEYDOWN/UP to HWND (no focus grab) |
| `loom__input__type` | works-now | WM_CHAR series to HWND |

## Canvas topology

- Canvas 0 = left physical monitor (1536x864, primary)
- Canvas 1 = right physical monitor (1920x1080)
- Canvas 2+ = virtual (available after VDD install)

## Starting the MCP server

```
node C:\Users\isaac\.loom\canvas\mcp-server\index.mjs
```

## Installing the virtual display driver (Isaac's action)

Run as Administrator in PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\isaac\.loom\canvas\install\install-vdd.ps1
```

Requires reboot. After reboot, `loom__canvas__create` becomes functional.
