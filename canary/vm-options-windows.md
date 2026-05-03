# Loom Canary — Windows VM Decision
Generated: 2026-04-30
Supersedes: vm-options.md (WSL2 path — overruled by Isaac)

## Decision: VirtualBox + MS Windows 11 Dev VM OVA

### Options Evaluated

| Option | Verdict | Reason |
|---|---|---|
| **Hyper-V DISM hack** | REJECTED | Requires reboot (deadlocks immediate budget); reverted by cumulative updates; conflicts with VirtualBox if we add it later; no clean window placement API for VMConnect |
| **VirtualBox + MS Dev VM OVA** | CHOSEN | Officially supported on Win11 Home; MS distributes free 90-day Win11 eval OVA directly; VBoxManage gives full scriptable control; VM window is a standard Win32 window (moveable to canvas at 3000,0); one-step OVA import |
| **VMware Workstation Pro** | DEFERRED | Also valid, but VirtualBox chosen first — same isolation, simpler scripting |
| **Windows Sandbox** | N/A | Not available on Home edition |
| **WSL2 distro** | OVERRULED | Linux guest — Isaac requires real Windows guest OS |

### Why VirtualBox Wins Over Hyper-V Hack

1. No reboot required to implement (VirtualBox installs in-session)
2. Survives Windows Updates — not an unofficial tweak
3. VM window is a normal Win32 HWND: can be placed at x=3000,y=0 on DISPLAY25
4. Hyper-V + VirtualBox can coexist (VBox uses Hyper-V Platform backend silently)
5. Microsoft distributes the Win11 Dev VM as a VirtualBox OVA — one-command import

### Windows 11 Dev VM — License / Eval Cycle

- Source: https://aka.ms/windev_VM_virtualbox (resolves to MS Download Center)
- Filename: WinDev2407Eval.VirtualBox.zip (contains a .ova)
- License: 90-day evaluation — Windows boots with eval license, no key required
- Re-arm: `slmgr /rearm` inside the guest extends eval up to ~3 times (~360 days total)
- Cycle: when eval expires, re-download OVA (MS periodically refreshes the build)
- VM Name: loom-canary-win

### Download Sizes

- VirtualBox 7.2.8 installer: ~178 MB
- WinDev2407Eval.VirtualBox.zip: ~23.7 GB (large — plan download time)

### Canvas Placement

VM window title is the VM name ("loom-canary-win"). Launcher uses Win32
`FindWindow` + `MoveWindow` to place at x=3000, y=0, 1920x1080 on DISPLAY25.
Same canvas coordinate system as existing canary state.json.

---

## Files Changed

- `vm-options-windows.md` — this document
- `launcher\start-vm-sandbox-windows.ps1` — new VirtualBox launcher (provision/start/teardown)
- `launcher\start-vm-sandbox-wsl2.ps1.disabled` — WSL2 launcher renamed, preserved for reference
- `manifest-fragment.json` — updated: status=phase2-windows-vm, vm_mode=virtualbox
- `manifest-fragment.json.bak-pre-windows-vm-2026-04-30` — backup before this pivot

## What Isaac Must Run Manually (UAC Required)

1. Install VirtualBox (once, after download completes ~178 MB):
   ```
   Start-Process -FilePath "C:\Users\isaac\Downloads\VirtualBox-7.2.8-173730-Win.exe" -ArgumentList "--silent" -Verb RunAs -Wait
   ```

2. After WinDev2407Eval.VirtualBox.zip download completes (~23.7 GB), provision:
   ```
   & "C:\Users\isaac\.loom\canary\launcher\start-vm-sandbox-windows.ps1" -Action provision
   ```

3. Launch:
   ```
   & "C:\Users\isaac\.loom\canary\launcher\start-vm-sandbox-windows.ps1"
   ```
