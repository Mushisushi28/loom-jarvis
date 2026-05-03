# Loom Chrome — Multi-Profile MCP Wiring

## How profiles are identified

Each Chrome profile gets a stable UUID on first extension load.

1. **loom-profile-init.js** runs as the first import in the service worker
   (`service-worker-loader.js`).
2. On startup it reads `chrome.storage.local["loom_profile_uuid"]`. If missing
   it calls `crypto.randomUUID()` and persists the new UUID.
3. `chrome.storage.local` is profile-isolated by Chrome — different profiles
   get independent storage, so UUIDs never collide.
4. The UUID is exposed as `globalThis.LOOM_PROFILE_SLUG` for other SW modules.

## Native host handshake

After UUID generation the script opens a native messaging port to
`com.loom.chrome` and sends:

```json
{ "type": "loom_profile_hello", "profileSlug": "<uuid>" }
```

The native bridge (`loom-bridge.mjs`) already detects the Chrome
`--profile-directory` flag from the Win32 process tree as a secondary
signal. Both signals converge to select the named pipe:

```
\\.\pipe\loom-chrome-<slug>
```

The MCP server (`server.mjs`) opens one pipe server per slug via
`startPipeServerForProfile(slug)` and routes tool calls through
`callExtensionTool(slug, tool, args)`.

## Brand bar

`loom-theme-bar.js` injects `#loom-brand-bar` into extension pages.
It is listed in `web_accessible_resources`. Sidepanel and options pages
can load it via `<script src="...loom-theme-bar.js">` once the compiled
HTML templates are patched.
