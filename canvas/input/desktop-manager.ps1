<#
.SYNOPSIS
    Loom Desktop Manager - Win32 Desktop object isolation for per-agent input.

.DESCRIPTION
    Each agent can run on its own Win32 Desktop object (within WinSta0).
    Each Desktop has its own keyboard focus, cursor position, and clipboard.
    Multiple agents drive their own mouse/keyboard simultaneously without
    touching Isaac's Default desktop or each other.

    Win32 API used:
      CreateDesktopW    - create a named desktop on WinSta0
      OpenDesktopW      - open an existing desktop by name
      CloseDesktop      - release handle (desktop persists until ref=0)
      EnumDesktopsW     - list all desktops in WinSta0
      CreateProcessW    - spawn a process pinned to a named desktop via STARTUPINFOW.lpDesktop
      SetThreadDesktop  - switch current thread's desktop (for input injection helpers)
      SendInput         - inject real OS-level input events (scope to desktop via SetThreadDesktop)

    NOTE: SetThreadDesktop fails if the calling thread already has windows/hooks
    on its current desktop. SendInput injection must always happen in a fresh,
    clean child process (send-input-helper.ps1) that has never created UI.

    Access mask for CreateDesktopW: GENERIC_ALL (0x10000000) — simplest, full access.
    Processes spawned on the desktop inherit its environment; they see their own cursor.

    Desktop names are scoped to WinSta0. Recommended pattern: "loom-agent-<id>".

.NOTES
    File:    C:\Users\isaac\.loom\canvas\input\desktop-manager.ps1
    Created: 2026-04-30
    Phase:   phase2-multi-desktop
#>

Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Diagnostics;

public class LoomDesktop {
    // ---- Desktop constants ----
    public const uint GENERIC_ALL = 0x10000000;
    public const uint DF_ALLOWOTHERACCOUNTHOOK = 0x0001;

    // ---- CreateProcess constants ----
    public const uint CREATE_NEW_CONSOLE      = 0x00000010;
    public const uint CREATE_NEW_PROCESS_GROUP = 0x00000200;
    public const uint NORMAL_PRIORITY_CLASS   = 0x00000020;
    public const uint STARTF_USESTDHANDLES    = 0x00000100;

    // STARTUPINFOW with explicit field offsets for correct 64-bit layout (size=104).
    // lpDesktop and other pointer fields use IntPtr so null marshaling is exact.
    // String fields are set via Marshal.AllocHGlobal (see SpawnOnDesktop helper below).
    [StructLayout(LayoutKind.Explicit, Size = 104)]
    public struct STARTUPINFOW {
        [FieldOffset(0)]  public uint   cb;
        [FieldOffset(8)]  public IntPtr lpReserved;   // must be IntPtr.Zero
        [FieldOffset(16)] public IntPtr lpDesktop;    // pointer to Unicode "WinSta0\<name>" — set via AllocHGlobal
        [FieldOffset(24)] public IntPtr lpTitle;      // IntPtr.Zero = use exe name
        [FieldOffset(32)] public uint   dwX;
        [FieldOffset(36)] public uint   dwY;
        [FieldOffset(40)] public uint   dwXSize;
        [FieldOffset(44)] public uint   dwYSize;
        [FieldOffset(48)] public uint   dwXCountChars;
        [FieldOffset(52)] public uint   dwYCountChars;
        [FieldOffset(56)] public uint   dwFillAttribute;
        [FieldOffset(60)] public uint   dwFlags;
        [FieldOffset(64)] public ushort wShowWindow;
        [FieldOffset(66)] public ushort cbReserved2;
        [FieldOffset(72)] public IntPtr lpReserved2;
        [FieldOffset(80)] public IntPtr hStdInput;
        [FieldOffset(88)] public IntPtr hStdOutput;
        [FieldOffset(96)] public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess;
        public IntPtr hThread;
        public uint   dwProcessId;
        public uint   dwThreadId;
    }

    // ---- Win32 imports ----
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr CreateDesktopW(string lpszDesktop, IntPtr lpszDevice,
        IntPtr pDevmode, uint dwFlags, uint dwDesiredAccess, IntPtr lpsa);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr OpenDesktopW(string lpszDesktop, uint dwFlags,
        bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SwitchDesktop(IntPtr hDesktop);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool EnumDesktopsW(IntPtr hWinSta,
        EnumDesktopProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr GetProcessWindowStation();

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool EnumDesktopWindows(IntPtr hDesktop,
        EnumWindowsProc lpfn, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr FindWindowEx(IntPtr hWndParent, IntPtr hWndChildAfter,
        string lpszClass, string lpszWindow);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetCursorPos(out POINT lpPoint);

    // CreateProcessW with IntPtr for app name and cwd so PowerShell passes true null pointers.
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CreateProcessW(
        IntPtr lpApplicationName,   // IntPtr.Zero = search PATH from cmdLine
        string lpCommandLine,
        IntPtr lpProcessAttributes,
        IntPtr lpThreadAttributes,
        bool bInheritHandles,
        uint dwCreationFlags,
        IntPtr lpEnvironment,
        IntPtr lpCurrentDirectory,  // IntPtr.Zero = inherit caller's cwd
        ref STARTUPINFOW lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll")]
    public static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    // Allocate a Unicode string in unmanaged memory (for lpDesktop field).
    // Caller must free with Marshal.FreeHGlobal.
    public static IntPtr AllocUnicodeString(string s) {
        byte[] bytes = System.Text.Encoding.Unicode.GetBytes(s + "\0");
        IntPtr ptr = Marshal.AllocHGlobal(bytes.Length);
        Marshal.Copy(bytes, 0, ptr, bytes.Length);
        return ptr;
    }

    // Convenience: spawn a process on a named desktop.
    // Returns (pid, error) pair where pid=0 on failure.
    public static Tuple<uint, string> SpawnOnDesktop(string desktopName, string cmdLine) {
        IntPtr lpDesktopStr = AllocUnicodeString("WinSta0\\" + desktopName);
        try {
            var si = new STARTUPINFOW();
            si.cb = 104;
            si.lpDesktop = lpDesktopStr;
            var pi = new PROCESS_INFORMATION();
            bool ok = CreateProcessW(IntPtr.Zero, cmdLine, IntPtr.Zero, IntPtr.Zero,
                false, NORMAL_PRIORITY_CLASS, IntPtr.Zero, IntPtr.Zero, ref si, out pi);
            if (!ok) {
                int err = Marshal.GetLastWin32Error();
                return Tuple.Create((uint)0, "CreateProcessW failed Win32=" + err);
            }
            uint pid = pi.dwProcessId;
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
            return Tuple.Create(pid, (string)null);
        } finally {
            Marshal.FreeHGlobal(lpDesktopStr);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    public delegate bool EnumDesktopProc([MarshalAs(UnmanagedType.LPWStr)] string lpszDesktop, IntPtr lParam);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    // ---- Enumerate all desktops in current WinSta0 ----
    public static List<string> ListDesktops() {
        var desktops = new List<string>();
        IntPtr hWinSta = GetProcessWindowStation();
        EnumDesktopsW(hWinSta, (name, _) => { desktops.Add(name); return true; }, IntPtr.Zero);
        return desktops;
    }

    // ---- Enumerate visible windows on a named desktop ----
    public static List<string[]> ListWindowsOnDesktop(string name) {
        IntPtr hDesk = OpenDesktopW(name, 0, false, GENERIC_ALL);
        if (hDesk == IntPtr.Zero) return null;
        var windows = new List<string[]>();
        EnumDesktopWindows(hDesk, (hWnd, _) => {
            if (!IsWindowVisible(hWnd)) return true;
            var sb = new StringBuilder(256);
            GetWindowText(hWnd, sb, 256);
            if (sb.Length > 0) {
                windows.Add(new string[] { hWnd.ToString(), sb.ToString() });
            }
            return true;
        }, IntPtr.Zero);
        CloseDesktop(hDesk);
        return windows;
    }

    // ---- Get Default desktop cursor position ----
    public static POINT GetCursorPosition() {
        POINT pt;
        GetCursorPos(out pt);
        return pt;
    }
}
"@

# ---------- State file for desktop tracking ----------
$StateFile = "C:\Users\isaac\.loom\canvas\state.json"

function Get-LoomDesktopState {
    if (Test-Path $StateFile) {
        $s = Get-Content $StateFile -Raw | ConvertFrom-Json
    } else {
        $s = [pscustomobject]@{ loom_desktops = @() }
    }
    if (-not $s.loom_desktops) {
        $s | Add-Member -MemberType NoteProperty -Name loom_desktops -Value @() -Force
    }
    return $s
}

function Save-LoomDesktopState($state) {
    $state | ConvertTo-Json -Depth 10 -Compress | Set-Content -Path $StateFile -Encoding UTF8
}

# ---------- New-LoomDesktop ----------
# Creates a new Win32 Desktop object on WinSta0.
# Returns: @{ name; handle_ptr; status; error? }
function New-LoomDesktop {
    param([Parameter(Mandatory)][string]$Name)

    $hDesk = [LoomDesktop]::CreateDesktopW(
        $Name,
        [IntPtr]::Zero,
        [IntPtr]::Zero,
        0,
        [LoomDesktop]::GENERIC_ALL,
        [IntPtr]::Zero
    )

    if ($hDesk -eq [IntPtr]::Zero) {
        $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
        return [pscustomobject]@{ status = "error"; name = $Name; error = "CreateDesktopW failed, Win32 error $err" }
    }

    # Record in state
    $state = Get-LoomDesktopState
    $desktops = @($state.loom_desktops | Where-Object { $_.name -ne $Name })
    $desktops += [pscustomobject]@{
        name    = $Name
        created = (Get-Date -Format "o")
        spawned_pids = @()
    }
    $state.loom_desktops = $desktops
    Save-LoomDesktopState $state

    # Note: we intentionally do NOT close hDesk here — the handle keeps the desktop alive.
    # The MCP server process holds it open. On process exit the desktop ref-count drops.
    # For explicit cleanup, call Stop-LoomDesktop which enumerates + kills processes first.

    return [pscustomobject]@{
        status      = "created"
        name        = $Name
        handle_ptr  = $hDesk.ToString()
        winsta      = "WinSta0"
        full_name   = "WinSta0\$Name"
        note        = "Desktop created. Use Start-OnLoomDesktop to spawn processes on it."
    }
}

# ---------- Start-OnLoomDesktop ----------
# Launches an executable pinned to a named desktop via CreateProcessW + STARTUPINFOW.lpDesktop.
# Returns: @{ pid; process_handle; status; error? }
function Start-OnLoomDesktop {
    param(
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][string]$Exe,
        [string]$Args = "",
        [string]$Cwd  = $null
    )

    $cmdLine   = if ($Args) { "`"$Exe`" $Args" } else { "`"$Exe`"" }
    $spawnResult = [LoomDesktop]::SpawnOnDesktop($Name, $cmdLine)
    $spawnPid  = $spawnResult.Item1
    $spawnErr  = $spawnResult.Item2

    if ($spawnPid -eq 0) {
        return [pscustomobject]@{ status = "error"; error = $spawnErr; exe = $Exe; desktop = $Name }
    }

    # Record PID in state
    $state = Get-LoomDesktopState
    $desk  = $state.loom_desktops | Where-Object { $_.name -eq $Name } | Select-Object -First 1
    if ($desk) {
        $trackedPids = @($desk.spawned_pids) + @($spawnPid)
        $desk.spawned_pids = $trackedPids
        Save-LoomDesktopState $state
    }

    return [pscustomobject]@{
        status     = "spawned"
        pid        = $spawnPid
        exe        = $Exe
        args       = $Args
        desktop    = $Name
        full_name  = "WinSta0\$Name"
        note       = "Process spawned on isolated desktop. Use Get-LoomDesktops to verify; use Stop-LoomDesktop to teardown."
    }
}

# ---------- Get-LoomDesktops ----------
# Enumerates all Win32 Desktop objects in WinSta0.
# Returns: list of desktop names.
function Get-LoomDesktops {
    $names = [LoomDesktop]::ListDesktops()
    $state = Get-LoomDesktopState
    $result = @()
    foreach ($n in $names) {
        $entry = $state.loom_desktops | Where-Object { $_.name -eq $n } | Select-Object -First 1
        $result += [pscustomobject]@{
            name         = $n
            loom_managed = ($null -ne $entry)
            spawned_pids = if ($entry) { $entry.spawned_pids } else { @() }
            created      = if ($entry) { $entry.created } else { $null }
        }
    }
    return $result
}

# ---------- Stop-LoomDesktop ----------
# Kill all tracked processes on the desktop, then release the kernel handle.
# NOTE: If the caller spawned processes whose handles were closed (CloseHandle called
# after CreateProcess), we use Get-Process to find by PID and kill them.
function Stop-LoomDesktop {
    param([Parameter(Mandatory)][string]$Name)

    $state = Get-LoomDesktopState

    # Kill tracked PIDs
    $desk = $state.loom_desktops | Where-Object { $_.name -eq $Name } | Select-Object -First 1
    $killed = @()
    $errors = @()
    if ($desk -and $desk.spawned_pids) {
        foreach ($spawnedPid in @($desk.spawned_pids)) {
            try {
                $proc = Get-Process -Id $spawnedPid -ErrorAction SilentlyContinue
                if ($proc) {
                    $proc | Stop-Process -Force -ErrorAction SilentlyContinue
                    $killed += $spawnedPid
                }
            } catch {
                $errors += "PID $spawnedPid : $_"
            }
        }
    }

    # Also kill any windows visible on this desktop (belt-and-suspenders)
    $windows = [LoomDesktop]::ListWindowsOnDesktop($Name)
    if ($windows) {
        # Windows on foreign desktop — get owning PIDs via Get-Process (best-effort)
        # We can't easily get PID from HWND without PInvoke here; rely on tracked PIDs above
    }

    # Short wait for processes to exit
    Start-Sleep -Milliseconds 500

    # Open and close the desktop handle — if ref-count hits 0 it's destroyed
    $hDesk = [LoomDesktop]::OpenDesktopW($Name, 0, $false, [LoomDesktop]::GENERIC_ALL)
    if ($hDesk -ne [IntPtr]::Zero) {
        [LoomDesktop]::CloseDesktop($hDesk) | Out-Null
    }

    # Remove from state
    $state.loom_desktops = @($state.loom_desktops | Where-Object { $_.name -ne $Name })
    Save-LoomDesktopState $state

    return [pscustomobject]@{
        status      = "stopped"
        name        = $Name
        killed_pids = $killed
        errors      = $errors
        note        = "Desktop handle released. Desktop will be destroyed by OS once all process refs drop."
    }
}

# ---------- Get-WindowsOnLoomDesktop ----------
# Returns HWND + title pairs for all visible windows on a named desktop.
function Get-WindowsOnLoomDesktop {
    param([Parameter(Mandatory)][string]$Name)
    $windows = [LoomDesktop]::ListWindowsOnDesktop($Name)
    if ($null -eq $windows) {
        return [pscustomobject]@{ error = "OpenDesktopW failed for '$Name' - desktop may not exist" }
    }
    return $windows | ForEach-Object {
        [pscustomobject]@{ hwnd = $_[0]; title = $_[1] }
    }
}

# ---------- Get-DefaultCursorPos ----------
# Snapshot cursor position on Default (Isaac's) desktop for isolation verification.
function Get-DefaultCursorPos {
    $pt = [LoomDesktop]::GetCursorPosition()
    return [pscustomobject]@{ x = $pt.X; y = $pt.Y }
}
