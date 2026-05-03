# Loom Chrome

Profile-aware Chrome bridge for agentic Claude Code sessions.
One extension. N profiles. Optional OAuth sidepanel for claude.ai or
chatgpt.com.

## What it is

`loom-chrome` is a Loom subsystem that exposes a Chrome browser to a
Claude Code (or compatible MCP host) session through a single set of
`loom__chrome__*` tools. The same unpacked extension is sideloaded into
each Chrome profile you want to control. A native-messaging bridge
auto-detects which profile a given Chrome process is running as (by
walking the parent process and reading its `--profile-directory=` arg)
and routes messages to a per-profile named pipe. The MCP server owns
those pipes and dispatches each tool call to the right profile.

No code is shared with Anthropic's "Claude in Chrome" extension - the
protocol shape is the same length-prefixed JSON over native messaging
(public Chrome contract), but the tool surface, profile detection,
bridge, and MCP server are all original.

### Optional OAuth Sidepanel

As of v1.1.0, the extension includes an **optional** OAuth sidepanel
feature. When configured, a side panel loads the selected provider's
web UI (claude.ai or chatgpt.com) in a panel frame. This is fully
decoupled from the native messaging / browser automation pipeline:

- **Provider = none (default):** Pure browser automation, no sidepanel,
  no OAuth. The popup shows bridge status only.
- **Provider = claude.ai:** Side panel loads claude.ai. User signs in
  directly on the provider's site. The extension never intercepts or
  stores credentials or auth tokens.
- **Provider = chatgpt.com:** Side panel loads chatgpt.com, same flow.

Configure via the extension's Options page (right-click icon > Options,
or chrome://extensions > Loom Chrome > Details > Extension options).

## Architecture

```
                +-------------------------------------+
                |          Claude Code session        |
                +------------+------------------------+
                             | stdio (MCP)
                             v
                +-------------------------------------+
                |     loom-chrome MCP server          |
                |  (mcp-server/server.mjs - bun)      |
                |                                     |
                |  per-profile named-pipe registry    |
                +------+------------+----------+------+
                       |            |          |
                 \\.\pipe\loom-chrome-default
                 \\.\pipe\loom-chrome-profile-1
                 \\.\pipe\loom-chrome-jarvis
                       ^            ^          ^
              clients connect here (one per Chrome profile)
                       |            |          |
   +-------------------+--+   +-----+----+  +--+----------------+
   | loom-bridge.mjs (1)  |   | bridge(2)|  | bridge (3)        |
   | spawned by Chrome    |   |          |  |                   |
   | profile = "default"  |   | "profile-1" | "jarvis"          |
   +----------+-----------+   +-----+----+  +--+----------------+
              | stdio (Chrome native messaging)
              v
   +----------------------+
   | Loom Chrome extension|  (sideloaded once per profile)
   | background.js        |
   |   - chrome.tabs/scripting/debugger
   |   - chrome.identity (profile_hint)
   +----------------------+
```

## Install

```cmd
C:\Users\isaac\.loom\chrome\install\install.cmd
```

Then in each Chrome profile you want to drive:

1. Open `chrome://extensions/`
2. Toggle Developer Mode on
3. Click Load Unpacked
4. Choose `C:\Users\isaac\.loom\chrome\extension`

The extension's `key` field is fixed across machines (RSA pubkey baked
into the manifest), so the extension ID is always
`epldcfmkebkhdpkkmhohipdhkcgojhfa`. The native messaging host JSON
allowlists only that ID.

Verify:

```cmd
claude mcp list
```

You should see `loom-chrome`. After loading the extension in a profile,
calling `loom__chrome__list_tabs` will trigger the bridge to spawn and
connect to the per-profile pipe.

## Profile auto-detection

Two layers, falling back if the first fails:

1. **Win32 + WMI walk (preferred):** the bridge reads its parent PID
   (`ppid`), walks up the process tree until it finds `chrome.exe`,
   then queries WMI for that process's command line and parses the
   `--profile-directory=Default` (or `Profile 1`, etc) flag. The flag
   value is slugified ("Default" -> "default", "Profile 1" -> "profile-1")
   and used as the pipe slug.
2. **Email fallback:** if Win32/WMI fails or no profile flag is found,
   the extension's `chrome.identity.getProfileUserInfo()` email local
   part (`isaac` from `isaac@example.com`) is slugified instead.

The extension does **not** need to know its profile. The bridge is the
single source of truth, so adding new profiles requires zero config.

## Tool reference

All tools take an optional `profile` string parameter. If omitted, it
defaults to `"default"`. To target a different profile, pass the slug
that matches its Chrome profile directory (lowercased,
non-alphanumeric -> `-`).

| Tool                              | Description |
|-----------------------------------|-------------|
| `loom__chrome__list_tabs`         | List all tabs in the profile. |
| `loom__chrome__new_tab`           | Open a new tab. |
| `loom__chrome__close_tab`         | Close a tab. |
| `loom__chrome__switch_tab`        | Activate (focus) a tab. |
| `loom__chrome__navigate`          | Navigate to URL or `back`/`forward`. |
| `loom__chrome__screenshot`        | PNG of the visible viewport. |
| `loom__chrome__get_page_text`     | innerText of the page body. |
| `loom__chrome__javascript_exec`   | Evaluate JS in the page (MAIN world). |
| `loom__chrome__click`             | Click a coordinate (CDP). |
| `loom__chrome__type`              | Type text into focused element. |
| `loom__chrome__key_press`         | Press a single key. |
| `loom__chrome__scroll`            | Scroll the page by `dx`/`dy`. |
| `loom__chrome__find_element`      | NL search for an interactive element; returns center coords. |
| `loom__chrome__list_profiles`     | Diagnostic: which profiles are connected. |

## Layout

```
C:\Users\isaac\.loom\chrome\
  extension/             unpacked Chrome extension (manifest v3)
    manifest.json
    background.js        service worker + provider state management
    popup.html           bridge status popup
    options/             extension settings (OAuth provider config)
      index.html
      index.js
    sidepanel/           optional sidepanel iframe loader
      loader.html
    icon-16/48/128.png
  native-host/
    loom-bridge.mjs      Chrome <-> per-profile pipe bridge
    loom-chrome-host.cmd launcher invoked by Chrome
    com.loom.chrome.json native messaging host registration template
  mcp-server/
    server.mjs           MCP stdio server, owns per-profile pipes
    package.json
    start.cmd            invoked by `claude mcp add loom-chrome ...`
  install/
    install.cmd          register native host + add MCP
    uninstall.cmd        reverse install
  keys/
    loom-extension.pem   RSA private key (DO NOT publish if open-sourced)
    loom-extension-pub.der
    pub-key.txt          base64 pubkey + computed extension ID
  logs/                  runtime logs (bridge, mcp-server)
  README.md
```

## License

MIT - we own this code. Inspired by Anthropic's "Claude in Chrome"
plugin protocol (Chrome native messaging is a public Chrome contract);
no derivative source code from that project is included.

## Status

v1.1.0 - added optional OAuth sidepanel (claude.ai / chatgpt.com),
2026-04-27. Not yet open-sourced; lives at
`C:\Users\isaac\.loom\chrome\` and is the canonical chrome MCP for
this JARVIS instance.
