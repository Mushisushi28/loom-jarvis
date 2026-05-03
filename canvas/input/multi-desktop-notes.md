# Multi-Desktop Input Isolation — Caveats and Architecture Notes

Win32 Desktop objects (`WinSta0\loom-agent-N`) provide true per-agent input isolation: each desktop has its own cursor position, keyboard focus, active window, and clipboard, so multiple agents can drive their own desktop without interfering with Isaac's Default desktop or each other.

## How it works

1. **desktop-keeper.ps1** — a long-running PowerShell process (stdin/stdout JSON protocol) spawned once by the MCP server at startup. It holds `CreateDesktopW` handles open for the lifetime of the session. Without the keeper, handles are dropped when PS subprocesses exit and the OS immediately destroys the orphaned desktop.

2. **CreateProcessW with STARTUPINFOW.lpDesktop** — processes are pinned to a desktop at spawn time via `"WinSta0\<name>"` in the startup info. They cannot see or affect any other desktop.

3. **send-input-helper.ps1** — a fresh `powershell.exe` child process called for each `send_input_to_desktop` invocation. SetThreadDesktop must be called before any USER object (window, hook, message queue) is created on the thread; a fresh process guarantees this. The helper opens the desktop by name, calls `SetThreadDesktop`, then calls `SendInput`, and exits.

## Known constraints

- **SetThreadDesktop / ERROR_BUSY (170)**: If the fresh PS helper somehow initializes UI objects before SetThreadDesktop runs (e.g., via imported assemblies), the call fails with Win32 error 170. Mitigation: the helper uses `-NoProfile` and avoids `Add-Type -AssemblyName System.Windows.Forms`. If error 170 persists, fall back to `PostMessage WM_CHAR/WM_KEYDOWN` (which works without SetThreadDesktop at the cost of being window-targeted rather than desktop-targeted).

- **AllScreens is shared**: `System.Windows.Forms.Screen::AllScreens` enumerates physical/VDD monitors, not Win32 desktops. A process pinned to `loom-agent-1` still sees all monitors via AllScreens; it just cannot interact with windows on other desktops.

- **UAC prompts appear on Default**: Win32 Desktop isolation does not affect UIPI (User Interface Privilege Isolation). Any UAC prompt will appear on the interactive desktop (Default), not on agent desktops. Agents cannot click UAC dialogs.

- **Browser automation**: Chromium-based browsers create their own message loops and may require `--no-sandbox` or matching `--display` arguments to run pinned to a non-Default desktop. Basic desktop pinning via lpDesktop works for Win32 apps (Notepad, cmd.exe, etc.).

- **Desktop lifecycle**: A desktop exists in the OS only while at least one handle is open. The keeper holds the handle; if the keeper crashes and restarts, it loses all handle state. A restart creates new handles by calling `OpenDesktopW` on named desktops that still exist (OS keeps them alive if spawned processes still reference them). Desktops with no remaining handle holders AND no pinned processes are silently destroyed by the OS.

- **WinSta0 only**: Input desktops must be within `WinSta0` (the interactive window station). Session 0 isolation means service accounts cannot reach WinSta0 desktops.
