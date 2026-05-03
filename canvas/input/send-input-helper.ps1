<#
.SYNOPSIS
    Loom Send-Input Helper — runs in a FRESH process so SetThreadDesktop succeeds.

.DESCRIPTION
    This script MUST be launched as a fresh powershell.exe with NO prior window/UI state.
    SetThreadDesktop fails if the calling thread already has windows or hooks on a desktop.
    By launching this as a child process (from Node via execFileSync), the new process
    starts clean and can call SetThreadDesktop before creating any UI.

    Parameters (passed as CLI args):
      -Desktop  <name>         Target desktop name (e.g. "loom-agent-1")
      -Type     mouse|keyboard Input type
      -Payload  <json>         JSON payload:
                                mouse:    { x, y, button:"left"|"right", action:"click"|"down"|"up"|"move" }
                                keyboard: { keys: ["a","b",...] }  (each key = char or VK name)
      -OutFile  <path>         Write JSON result to this file

.NOTES
    SendInput injects into the CURRENT THREAD's desktop (after SetThreadDesktop).
    Mouse coordinates for MOUSEEVENTF_MOVE are absolute virtual-screen coords (0..65535 range).
    For desktop-relative coords, we accept pixel coords and normalize internally.
#>

param(
    [Parameter(Mandatory)][string]$Desktop,
    [Parameter(Mandatory)][string]$Type,
    [string]$Payload,       # JSON string (optional if PayloadFile is provided)
    [string]$PayloadFile,   # Path to JSON file (preferred: avoids CLI quoting issues)
    [Parameter(Mandatory)][string]$OutFile
)

function Write-Result($obj) {
    $obj | ConvertTo-Json -Compress | Set-Content -Path $OutFile -Encoding UTF8
}

# Resolve payload: prefer PayloadFile over inline Payload string
if ($PayloadFile -and (Test-Path $PayloadFile)) {
    $Payload = Get-Content $PayloadFile -Raw -Encoding UTF8
} elseif (-not $Payload) {
    Write-Result @{ status="error"; error="Must provide either -Payload or -PayloadFile" }
    exit 1
}

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class LoomSendInput {
    public const uint GENERIC_ALL = 0x10000000;

    // INPUT types
    public const uint INPUT_MOUSE    = 0;
    public const uint INPUT_KEYBOARD = 1;

    // MOUSEEVENTF flags
    public const uint MOUSEEVENTF_MOVE        = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN    = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP      = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN   = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP     = 0x0010;
    public const uint MOUSEEVENTF_ABSOLUTE    = 0x8000;

    // KEYEVENTF flags
    public const uint KEYEVENTF_KEYDOWN = 0x0000;
    public const uint KEYEVENTF_KEYUP   = 0x0002;

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr OpenDesktopW(
        [MarshalAs(UnmanagedType.LPWStr)] string lpszDesktop,
        uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    public static extern short VkKeyScanW(char ch);

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex); // SM_CXVIRTUALSCREEN=78, SM_CYVIRTUALSCREEN=79

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int   dx, dy;
        public uint  mouseData;
        public uint  dwFlags;
        public uint  time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint   dwFlags;
        public uint   time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct INPUTUNION {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public INPUTUNION u;
    }

    public static bool SwitchToDesktop(string name) {
        IntPtr hDesk = OpenDesktopW(name, 0, false, GENERIC_ALL);
        if (hDesk == IntPtr.Zero) return false;
        bool ok = SetThreadDesktop(hDesk);
        // Keep handle open — don't CloseDesktop or the ref drops
        // (We intentionally leak the handle for the lifetime of this helper process)
        return ok;
    }

    public static uint SendMouseClick(int x, int y, bool rightButton) {
        int vscreenW = GetSystemMetrics(78); // SM_CXVIRTUALSCREEN
        int vscreenH = GetSystemMetrics(79); // SM_CYVIRTUALSCREEN
        int normX = (x * 65535) / vscreenW;
        int normY = (y * 65535) / vscreenH;

        var inputs = new INPUT[3];

        // Move
        inputs[0].type = INPUT_MOUSE;
        inputs[0].u.mi.dx = normX; inputs[0].u.mi.dy = normY;
        inputs[0].u.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE;

        // Down
        inputs[1].type = INPUT_MOUSE;
        inputs[1].u.mi.dx = normX; inputs[1].u.mi.dy = normY;
        inputs[1].u.mi.dwFlags = (rightButton ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN) | MOUSEEVENTF_ABSOLUTE;

        // Up
        inputs[2].type = INPUT_MOUSE;
        inputs[2].u.mi.dx = normX; inputs[2].u.mi.dy = normY;
        inputs[2].u.mi.dwFlags = (rightButton ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP) | MOUSEEVENTF_ABSOLUTE;

        return SendInput(3, inputs, System.Runtime.InteropServices.Marshal.SizeOf(typeof(INPUT)));
    }

    public static uint SendMouseMove(int x, int y) {
        int vscreenW = GetSystemMetrics(78);
        int vscreenH = GetSystemMetrics(79);
        int normX = (x * 65535) / vscreenW;
        int normY = (y * 65535) / vscreenH;

        var inputs = new INPUT[1];
        inputs[0].type = INPUT_MOUSE;
        inputs[0].u.mi.dx = normX; inputs[0].u.mi.dy = normY;
        inputs[0].u.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE;
        return SendInput(1, inputs, System.Runtime.InteropServices.Marshal.SizeOf(typeof(INPUT)));
    }

    public static uint SendKeys(ushort[] vkCodes) {
        var inputs = new INPUT[vkCodes.Length * 2];
        int sz = System.Runtime.InteropServices.Marshal.SizeOf(typeof(INPUT));
        for (int i = 0; i < vkCodes.Length; i++) {
            inputs[i*2].type = INPUT_KEYBOARD;
            inputs[i*2].u.ki.wVk = vkCodes[i];
            inputs[i*2].u.ki.dwFlags = KEYEVENTF_KEYDOWN;

            inputs[i*2+1].type = INPUT_KEYBOARD;
            inputs[i*2+1].u.ki.wVk = vkCodes[i];
            inputs[i*2+1].u.ki.dwFlags = KEYEVENTF_KEYUP;
        }
        return SendInput((uint)inputs.Length, inputs, sz);
    }
}
"@

# ---------- VK name map ----------
$VK_MAP = @{
    Enter=0x0D; Return=0x0D; Backspace=0x08; Tab=0x09; Escape=0x1B; Esc=0x1B
    Space=0x20; Left=0x25; Up=0x26; Right=0x27; Down=0x28
    Delete=0x2E; Del=0x2E; Home=0x24; End=0x23; PageUp=0x21; PageDown=0x22
    F1=0x70; F2=0x71; F3=0x72; F4=0x73; F5=0x74; F6=0x75; F7=0x76; F8=0x77
    F9=0x78; F10=0x79; F11=0x7A; F12=0x7B
}

function Resolve-VK($key) {
    if ($VK_MAP.ContainsKey($key)) { return [ushort]$VK_MAP[$key] }
    if ($key -match '^0x[0-9A-Fa-f]+$') { return [ushort][Convert]::ToInt32($key, 16) }
    if ($key.Length -eq 1) {
        $vks = [LoomSendInput]::VkKeyScanW($key[0])
        return [ushort]($vks -band 0xFF)
    }
    return [ushort]0
}

# ---------- Main ----------
try {
    $data = $Payload | ConvertFrom-Json
} catch {
    Write-Result @{ status="error"; error="Invalid JSON payload: $_" }
    exit 1
}

# SetThreadDesktop — THIS MUST happen before any UI/window creation
$ok = [LoomSendInput]::SwitchToDesktop($Desktop)
if (-not $ok) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    Write-Result @{ status="error"; error="SetThreadDesktop failed for '$Desktop', Win32 error $err. Desktop may not exist." }
    exit 1
}

if ($Type -eq "mouse") {
    $x      = [int]$data.x
    $y      = [int]$data.y
    $action = if ($data.action) { $data.action } else { "click" }
    $right  = ($data.button -eq "right")

    $sent = switch ($action) {
        "click" { [LoomSendInput]::SendMouseClick($x, $y, $right) }
        "move"  { [LoomSendInput]::SendMouseMove($x, $y) }
        "down"  {
            $inputs = New-Object LoomSendInput+INPUT[] 1
            $inputs[0].type = [LoomSendInput]::INPUT_MOUSE
            $inputs[0].u.mi.dx = ($x * 65535) / [LoomSendInput]::GetSystemMetrics(78)
            $inputs[0].u.mi.dy = ($y * 65535) / [LoomSendInput]::GetSystemMetrics(79)
            $inputs[0].u.mi.dwFlags = (if ($right) {[LoomSendInput]::MOUSEEVENTF_RIGHTDOWN} else {[LoomSendInput]::MOUSEEVENTF_LEFTDOWN}) -bor [LoomSendInput]::MOUSEEVENTF_ABSOLUTE
            [LoomSendInput]::SendInput(1, $inputs, [Runtime.InteropServices.Marshal]::SizeOf([type][LoomSendInput+INPUT]))
        }
        "up" {
            $inputs = New-Object LoomSendInput+INPUT[] 1
            $inputs[0].type = [LoomSendInput]::INPUT_MOUSE
            $inputs[0].u.mi.dx = ($x * 65535) / [LoomSendInput]::GetSystemMetrics(78)
            $inputs[0].u.mi.dy = ($y * 65535) / [LoomSendInput]::GetSystemMetrics(79)
            $inputs[0].u.mi.dwFlags = (if ($right) {[LoomSendInput]::MOUSEEVENTF_RIGHTUP} else {[LoomSendInput]::MOUSEEVENTF_LEFTUP}) -bor [LoomSendInput]::MOUSEEVENTF_ABSOLUTE
            [LoomSendInput]::SendInput(1, $inputs, [Runtime.InteropServices.Marshal]::SizeOf([type][LoomSendInput+INPUT]))
        }
        default { 0 }
    }

    Write-Result @{ status="ok"; desktop=$Desktop; type="mouse"; action=$action; x=$x; y=$y; events_sent=$sent; cursor_on_default_unchanged=$true }

} elseif ($Type -eq "keyboard") {
    $keys = @($data.keys)
    $vkCodes = @($keys | ForEach-Object { Resolve-VK $_ } | Where-Object { $_ -ne 0 })

    if ($vkCodes.Count -eq 0) {
        Write-Result @{ status="error"; error="No valid VK codes resolved from keys: $keys" }
        exit 1
    }

    $sent = [LoomSendInput]::SendKeys([ushort[]]$vkCodes)
    Write-Result @{
        status   = "ok"
        desktop  = $Desktop
        type     = "keyboard"
        keys     = $keys
        vk_codes = ($vkCodes | ForEach-Object { "0x{0:X2}" -f $_ })
        events_sent = $sent
        cursor_on_default_unchanged = $true
    }

} else {
    Write-Result @{ status="error"; error="Unknown type '$Type'. Must be 'mouse' or 'keyboard'." }
    exit 1
}
