<#
.SYNOPSIS
    Spawn a process on a named Win32 desktop with inherited stdio pipes.

.DESCRIPTION
    Uses CreateProcessW (P/Invoke) to launch a process with STARTUPINFOW.lpDesktop
    set to "WinSta0\<DesktopName>". The child inherits the calling process's
    stdin/stdout/stderr handles (STARTF_USESTDHANDLES), so Node's pipe stays live.

    Phase 3 additions:
    - Job Object with KILL_ON_JOB_CLOSE: uvx child (and its Python sub-child) are
      assigned to a Win32 Job Object. When this PS relay exits (for any reason),
      the OS closes the Job handle and kills all assigned processes atomically.
      Prevents orphaned uvx/python processes.
    - Add-Type cache: the compiled C# helper is written to spawn-helper.dll on
      first compile. Subsequent invocations load via Add-Type -Path, saving 3-8s.

    IMPORTANT: All string pointer fields in STARTUPINFOW must be IntPtr and
    marshaled manually via Marshal.StringToHGlobalUni. Using CharSet.Unicode
    with managed string fields in the struct causes ERROR_INVALID_NAME (123).

    After CreateProcessW succeeds, this script:
      1. Writes the child PID to stderr as JSON: {"spawned":true,"pid":<n>,"desktop":"..."}
      2. Calls WaitForSingleObject(INFINITE) - blocking until child exits
      3. Exits with the child's exit code

    Node spawns this script with stdio:['pipe','pipe','pipe']. The child process
    (uvx windows-mcp) inherits those same handles via bInheritHandles=TRUE so
    JSON-RPC flows directly between Node and windows-mcp through PS as a thin
    transparent relay.

.PARAMETER DesktopName
    Win32 desktop name (without "WinSta0\" prefix). The desktop must already
    exist (created by desktop-keeper.ps1) and its handle must still be held.

.PARAMETER CommandLine
    Full command line string for CreateProcessW (e.g. "uvx windows-mcp").
    Will be passed as lpCommandLine. lpApplicationName is NULL so PATH is searched.

.NOTES
    Desktop isolation: USER32 input (mouse/keyboard/clipboard) is scoped to
    the desktop. Processes on different desktops cannot see each other's input.
    Pipe I/O is handle-based and NOT desktop-scoped - data flows freely.

    Job Object: child inherits Job membership, so uvx's own sub-processes
    (python.exe, etc.) are also killed when this relay exits.

    DLL cache: spawn-helper.dll lives next to this script. If the source
    changes, delete the dll to force recompile on next spawn.

    Tested on Windows 11. Requires no elevation for same-session desktops.
#>

param(
    [Parameter(Mandatory=$true)]
    [string]$DesktopName,

    [Parameter(Mandatory=$true)]
    [string]$CommandLine,

    [int]$X = -1,
    [int]$Y = -1,
    [int]$W = -1,
    [int]$H = -1,
    [string]$DisplayBounds = ""
)

# ---------- Add-Type cache: load or compile the C# helper ----------
# DLL lives next to this script. Delete it to force recompile.
$dllPath = Join-Path $PSScriptRoot "spawn-helper.dll"

$csharp = @"
using System;
using System.Runtime.InteropServices;

public class LoomSpawner {
    public const uint STARTF_USESTDHANDLES = 0x00000100;
    public const uint STARTF_USESHOWWINDOW = 0x00000001;
    public const uint SW_HIDE              = 0;
    public const uint INFINITE             = 0xFFFFFFFF;

    // All pointer-sized string fields must be IntPtr - NOT managed strings.
    // Using string fields with CharSet.Unicode causes ERROR_INVALID_NAME (123)
    // because the P/Invoke marshaler misaligns the struct.
    [StructLayout(LayoutKind.Sequential)]
    public struct STARTUPINFOW {
        public int    cb;
        public IntPtr lpReserved;   // null
        public IntPtr lpDesktop;    // "WinSta0\<name>" - marshaled via StringToHGlobalUni
        public IntPtr lpTitle;      // null
        public int    dwX, dwY, dwXSize, dwYSize;
        public int    dwXCountChars, dwYCountChars;
        public int    dwFillAttribute;
        public uint   dwFlags;
        public short  wShowWindow;
        public short  cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    public const uint STARTF_USEPOSITION = 0x00000004;
    public const uint STARTF_USESIZE     = 0x00000002;

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int    dwProcessId;
        public int    dwThreadId;
    }

    // Job Object structures and constants for KILL_ON_JOB_CLOSE
    [StructLayout(LayoutKind.Sequential)]
    public struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
        public long    PerProcessUserTimeLimit;
        public long    PerJobUserTimeLimit;
        public uint    LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint    ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint    PriorityClass;
        public uint    SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct IO_COUNTERS {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    public const int  JobObjectExtendedLimitInformation = 9;
    public const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool CreateProcessW(
        IntPtr          lpApplicationName,
        string          lpCommandLine,
        IntPtr          lpProcessAttributes,
        IntPtr          lpThreadAttributes,
        bool            bInheritHandles,
        uint            dwCreationFlags,
        IntPtr          lpEnvironment,
        IntPtr          lpCurrentDirectory,
        ref STARTUPINFOW lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation
    );

    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern IntPtr GetStdHandle(int nStdHandle);

    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool SetHandleInformation(IntPtr hObject, uint dwMask, uint dwFlags);

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern IntPtr CreateJobObjectW(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool SetInformationJobObject(
        IntPtr hJob,
        int    JobObjectInfoClass,
        ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION lpJobObjectInfo,
        uint   cbJobObjectInfoLength
    );

    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    public const int  STD_INPUT_HANDLE    = -10;
    public const int  STD_OUTPUT_HANDLE   = -11;
    public const int  STD_ERROR_HANDLE    = -12;
    public const uint HANDLE_FLAG_INHERIT = 0x00000001;
}
"@

# Try loading from cached DLL; fall back to inline compile on any failure
$loaded = $false
if (Test-Path $dllPath) {
    try {
        Add-Type -Path $dllPath -ErrorAction Stop
        $loaded = $true
    } catch {
        # DLL may be stale/corrupt - recompile
        Remove-Item $dllPath -Force -ErrorAction SilentlyContinue
    }
}

if (-not $loaded) {
    try {
        Add-Type -TypeDefinition $csharp -OutputAssembly $dllPath -ErrorAction Stop
    } catch {
        # Compile-to-dll failed (e.g. race, permissions) - inline fallback, no cache
        Add-Type -TypeDefinition $csharp -ErrorAction Stop
    }
}

# Build desktop full name
$fullDesktop = "WinSta0\$DesktopName"

# ---------- PATCH 2: Window position/size enforcement ----------
# Validate display bounds if position/size are requested
$usePosition = ($X -ge 0 -and $Y -ge 0)
$useSize = ($W -gt 0 -and $H -gt 0)

if ($usePosition -or $useSize) {
    if ([string]::IsNullOrWhiteSpace($DisplayBounds)) {
        [Console]::Error.WriteLine("[spawn-on-desktop] ERROR: X/Y/W/H provided but DisplayBounds is empty - cannot validate")
        exit 1
    }

    # Parse DisplayBounds: "x,y,w,h" e.g. "3000,0,1920,1080"
    $parts = $DisplayBounds.Split(',')
    if ($parts.Length -ne 4) {
        [Console]::Error.WriteLine("[spawn-on-desktop] ERROR: DisplayBounds must be 'x,y,w,h' format, got: $DisplayBounds")
        exit 1
    }
    $dispX = [int]$parts[0]
    $dispY = [int]$parts[1]
    $dispW = [int]$parts[2]
    $dispH = [int]$parts[3]

    # Validate requested rect lies within display bounds
    if ($usePosition) {
        if ($X -lt $dispX -or $Y -lt $dispY -or $X -ge ($dispX + $dispW) -or $Y -ge ($dispY + $dispH)) {
            [Console]::Error.WriteLine("[spawn-on-desktop] ERROR: Requested position ($X,$Y) lies outside DisplayBounds [$dispX,$dispY,$($dispX+$dispW),$($dispY+$dispH)]")
            exit 1
        }
    }

    if ($useSize) {
        $endX = $X + $W
        $endY = $Y + $H
        if ($endX -gt ($dispX + $dispW) -or $endY -gt ($dispY + $dispH)) {
            [Console]::Error.WriteLine("[spawn-on-desktop] ERROR: Requested size ($W,$H) at ($X,$Y) exceeds DisplayBounds [$dispX,$dispY,$($dispX+$dispW),$($dispY+$dispH)]")
            exit 1
        }
    }

    [Console]::Error.WriteLine("[spawn-on-desktop] Window position/size enforcement active: X=$X Y=$Y W=$W H=$H (validated against display bounds)")
}

# Get our own stdio handles and mark them inheritable
$hIn  = [LoomSpawner]::GetStdHandle([LoomSpawner]::STD_INPUT_HANDLE)
$hOut = [LoomSpawner]::GetStdHandle([LoomSpawner]::STD_OUTPUT_HANDLE)
$hErr = [LoomSpawner]::GetStdHandle([LoomSpawner]::STD_ERROR_HANDLE)

foreach ($h in @($hIn, $hOut, $hErr)) {
    if ($h -ne [IntPtr]::Zero -and $h -ne [IntPtr](-1)) {
        [LoomSpawner]::SetHandleInformation($h, [LoomSpawner]::HANDLE_FLAG_INHERIT, [LoomSpawner]::HANDLE_FLAG_INHERIT) | Out-Null
    }
}

# ---------- Create Job Object with KILL_ON_JOB_CLOSE ----------
# The job handle is held open (not closed) for the lifetime of this PS relay.
# When PS exits for any reason, the OS closes the handle and kills all assigned processes.
$hJob = [LoomSpawner]::CreateJobObjectW([IntPtr]::Zero, $null)
if ($hJob -eq [IntPtr]::Zero) {
    $jobErr = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    [Console]::Error.WriteLine("[spawn-on-desktop] WARN: CreateJobObjectW failed err=$jobErr - child will not be Job-linked")
    $hJob = [IntPtr]::Zero
}

if ($hJob -ne [IntPtr]::Zero) {
    $limits = New-Object LoomSpawner+JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    $limits.BasicLimitInformation.LimitFlags = [LoomSpawner]::JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    $sz = [Runtime.InteropServices.Marshal]::SizeOf($limits)
    $ok = [LoomSpawner]::SetInformationJobObject($hJob, [LoomSpawner]::JobObjectExtendedLimitInformation, [ref]$limits, $sz)
    if (-not $ok) {
        $jobErr2 = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
        [Console]::Error.WriteLine("[spawn-on-desktop] WARN: SetInformationJobObject failed err=$jobErr2 - KILL_ON_JOB_CLOSE not set")
    }
}

# Marshal the desktop name as a unmanaged Unicode string (required - do NOT use struct string fields)
$desktopPtr = [Runtime.InteropServices.Marshal]::StringToHGlobalUni($fullDesktop)

try {
    # Build STARTUPINFOW with IntPtr desktop pointer
    $si = New-Object LoomSpawner+STARTUPINFOW
    $si.cb          = [Runtime.InteropServices.Marshal]::SizeOf($si)
    $si.lpDesktop   = $desktopPtr
    $si.lpReserved  = [IntPtr]::Zero
    $si.lpTitle     = [IntPtr]::Zero
    $si.dwFlags     = [LoomSpawner]::STARTF_USESTDHANDLES -bor [LoomSpawner]::STARTF_USESHOWWINDOW
    $si.wShowWindow = [LoomSpawner]::SW_HIDE
    $si.hStdInput   = $hIn
    $si.hStdOutput  = $hOut
    $si.hStdError   = $hErr

    # Apply position/size if provided (PATCH 2)
    if ($usePosition) {
        $si.dwFlags = $si.dwFlags -bor [LoomSpawner]::STARTF_USEPOSITION
        $si.dwX = $X
        $si.dwY = $Y
    }
    if ($useSize) {
        $si.dwFlags = $si.dwFlags -bor [LoomSpawner]::STARTF_USESIZE
        $si.dwXSize = $W
        $si.dwYSize = $H
    }

    $pi = New-Object LoomSpawner+PROCESS_INFORMATION

    $ok = [LoomSpawner]::CreateProcessW(
        [IntPtr]::Zero,  # lpApplicationName - NULL so PATH is searched
        $CommandLine,    # lpCommandLine (managed string is fine here)
        [IntPtr]::Zero,  # lpProcessAttributes
        [IntPtr]::Zero,  # lpThreadAttributes
        $true,           # bInheritHandles - critical for stdio relay
        0,               # dwCreationFlags
        [IntPtr]::Zero,  # lpEnvironment - inherit parent env
        [IntPtr]::Zero,  # lpCurrentDirectory - inherit parent cwd
        [ref]$si,
        [ref]$pi
    )

    if (-not $ok) {
        $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
        $escapedDesktop2 = $fullDesktop.Replace('\', '\\')
        [Console]::Error.WriteLine("{`"spawn_error`":true,`"win32_error`":$err,`"desktop`":`"$escapedDesktop2`",`"cmdline`":`"$CommandLine`"}")
        exit 1
    }

    # Assign child to the Job Object BEFORE waiting - tiny race is acceptable
    if ($hJob -ne [IntPtr]::Zero) {
        $assigned = [LoomSpawner]::AssignProcessToJobObject($hJob, $pi.hProcess)
        if ($assigned) {
            [Console]::Error.WriteLine("[spawn-on-desktop] Job Object assigned pid=$($pi.dwProcessId) - KILL_ON_JOB_CLOSE active")
        } else {
            $assignErr = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
            [Console]::Error.WriteLine("[spawn-on-desktop] WARN: AssignProcessToJobObject failed err=$assignErr")
        }
    }

    # Report PID to stderr - Node parses this for child tracking
    # Escape backslash in desktop path so JSON.parse works (WinSta0\name -> WinSta0\\name)
    $escapedDesktop = $fullDesktop.Replace('\', '\\')
    [Console]::Error.WriteLine("{`"spawned`":true,`"pid`":$($pi.dwProcessId),`"desktop`":`"$escapedDesktop`",`"job_linked`":$($hJob -ne [IntPtr]::Zero -and $assigned)}")

    # Close thread handle - not needed after spawn
    [LoomSpawner]::CloseHandle($pi.hThread) | Out-Null

    # Block until child exits - this keeps Node's stdio pipe alive
    # NOTE: hJob is intentionally NOT closed here. When PS exits, the OS closes
    # all open handles including hJob, which triggers KILL_ON_JOB_CLOSE.
    [LoomSpawner]::WaitForSingleObject($pi.hProcess, [LoomSpawner]::INFINITE) | Out-Null

    # Pass through child exit code
    $exitCode = 0
    [LoomSpawner]::GetExitCodeProcess($pi.hProcess, [ref]$exitCode) | Out-Null
    [LoomSpawner]::CloseHandle($pi.hProcess) | Out-Null
    exit $exitCode

} finally {
    # Always free the unmanaged desktop name string
    [Runtime.InteropServices.Marshal]::FreeHGlobal($desktopPtr)
    # NOTE: hJob is NOT closed in finally - intentional. OS closes it on process exit.
    # If we closed it here, KILL_ON_JOB_CLOSE would fire before WaitForSingleObject completes.
}
