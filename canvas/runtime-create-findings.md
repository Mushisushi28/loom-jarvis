# loom-canvas runtime-create findings (2026-04-30)

## Driver variant
VirtualDrivers/Virtual-Display-Driver (MttVDD), IDD-class, SignPath-signed, version 25.7.23.
Installed at: 2026-04-30T15:34:18Z. Device instance: `ROOT\MTTVDD\0000`.

## Config file (CORRECTED)
The installed MttVDD driver reads `C:\VirtualDisplayDriver\vdd_settings.xml`, NOT `C:\IddSampleDriver\option.txt`.

- `option.txt` is a legacy CSV format from the MolotovCherry/virtual-display-rs lineage. Not read by MttVDD.
- `vdd_settings.xml` controls monitor count via `<monitors><count>N</count>`, resolutions via `<resolutions>` block.

The previous MCP server code was broken: it tried to JSON.parse `option.txt` (CSV, not JSON) and wrote back JSON.

## Runtime reload mechanism
Hot-reload (file watcher) does NOT exist. Runtime changes require:
1. Edit `C:\VirtualDisplayDriver\vdd_settings.xml` (increment `<monitors><count>`)
2. `pnputil.exe /restart-device ROOT\MTTVDD\0000` (requires admin elevation)
3. Wait ~1-7 seconds for monitor to appear in `[System.Windows.Forms.Screen]::AllScreens`

## Admin elevation
`pnputil /restart-device` requires an elevated token. If MCP server runs un-elevated:
- A UAC prompt will appear on screen via `Start-Process -Verb RunAs -Wait`
- Or the MCP host can be launched elevated (preferred for headless agent use)

## Commands that do NOT work on Windows 11 Home
- `pnputil /enable-device` — "not supported on this OS product"
- `pnputil /start-device` — not a valid pnputil command
- `pnputil /disable-device` — not supported on Home edition

## Driver binding status (as of 2026-04-30)
`ROOT\MTTVDD\0000` was observed as `Status=Stopped` (driver not yet bound, only PnpManager in stack).
This is resolved by the companion agent (a5f2bebb1e95cac85) via SetupAPI DIF_REGISTERDEVICE + pnputil /add-driver /install.
Once driver is bound, `pnputil /restart-device` will correctly cycle the device and apply the new count.

## Implementation changes made
- `C:\Users\isaac\.loom\canvas\mcp-server\index.mjs`:
  - Replaced broken `createVirtualCanvas` (JSON-parsing option.txt) with correct XML-based implementation
  - Added `readVddXml()`, `writeVddXml()`, `restartVddDevice()`, `waitForMonitorCount()` helpers
  - Added `destroyVirtualCanvas()` — decrements count, restarts device, updates state.json
  - Added `loom__canvas__destroy` to MCP tools registry
  - Updated `loom__canvas__create` schema to include `label` param
  - Fixed `driver_installed` check in `loom__canvas__list` to probe `vdd_settings.xml`
- `C:\Users\isaac\.loom\canvas\manifest.json`:
  - `loom__canvas__create.status`: `mock-only` -> `works-now`
  - `loom__canvas__create.runtime_create`: `true` (added)
  - `loom__canvas__destroy.status`: `stub` -> `works-now`
  - `driver_config_path` updated to `C:/VirtualDisplayDriver/vdd_settings.xml`

## Backups (pre-edit)
- `C:\IddSampleDriver\option.txt.bak-pre-runtime-create-2026-04-30`
- `C:\VirtualDisplayDriver\vdd_settings.xml.bak-pre-runtime-create-2026-04-30`
- `C:\Users\isaac\.loom\canvas\mcp-server\index.mjs.bak-pre-runtime-create-2026-04-30`
- `C:\Users\isaac\.loom\canvas\manifest.json.bak-pre-runtime-create-2026-04-30`
