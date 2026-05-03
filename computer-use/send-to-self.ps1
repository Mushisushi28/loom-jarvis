# send-to-self.ps1
# Inject text into this Claude Code session's own terminal stdin via WriteConsoleInput.
# Called by the loom__computer_use__send_to_self MCP tool.
#
# Usage: send-to-self.ps1 -Text "/reload-plugins\r"

param(
  [string]$Text
)

$ErrorActionPreference = 'Stop'

# Win32 API for console input injection
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Explicit)]
public struct INPUT_RECORD {
    [FieldOffset(0)] public ushort EventType;
    [FieldOffset(4)] public KEY_EVENT_RECORD KeyEvent;
}

[StructLayout(LayoutKind.Sequential)]
public struct KEY_EVENT_RECORD {
    public bool bKeyDown;
    public ushort wRepeatCount;
    public ushort wVirtualKeyCode;
    public ushort wVirtualScanCode;
    public ushort UnicodeChar;
    public uint dwControlKeyState;
}

public class ConApi {
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool AttachConsole(uint dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool FreeConsole();

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr GetStdHandle(int nStdHandle);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool WriteConsoleInputW(IntPtr hConsoleInput, INPUT_RECORD[] lpBuffer, uint nLength, out uint lpNumberOfEventsWritten);
}
"@

# Constants
$STD_INPUT_HANDLE = -10
$KEY_EVENT = 1

# Walk up the parent chain to find the Claude session process
# The loom-computer-use MCP is spawned by Claude Code → its parent is claude.exe/node.exe
function Find-ClaudeSessionPid {
  $currentPid = $PID
  $visited = @()
  while ($true) {
    if ($visited -contains $currentPid) {
      throw "Parent chain loop detected at PID $currentPid"
    }
    $visited += $currentPid

    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $currentPid" -ErrorAction SilentlyContinue
    if (-not $proc) {
      throw "Cannot find process PID=$currentPid (walked from $PID)"
    }

    $parentPid = $proc.ParentProcessId
    if (-not $parentPid -or $parentPid -eq 0) {
      throw "Reached root process (no parent) without finding claude session"
    }

    $parent = Get-CimInstance Win32_Process -Filter "ProcessId = $parentPid" -ErrorAction SilentlyContinue
    if (-not $parent) {
      throw "Parent PID=$parentPid not found"
    }

    $parentName = $parent.Name
    $parentCmd = $parent.CommandLine

    # Match: claude.exe, claude.cmd, or node.exe running 'claude' or '@claude-ai/cli'
    if ($parentName -match '^(claude\.exe|claude\.cmd|node\.exe)$') {
      if ($parentName -eq 'node.exe' -and $parentCmd -notmatch 'claude') {
        # node.exe but not running claude — keep walking
        $currentPid = $parentPid
        continue
      }
      # Found it
      return $parentPid
    }

    # Keep walking
    $currentPid = $parentPid
  }
}

# Inject text into the console input buffer of the target PID
function Send-ConsoleInput {
  param([uint32]$TargetPid, [string]$InputText)

  # Attach to the target console
  $attached = [ConApi]::AttachConsole($TargetPid)
  if (-not $attached) {
    throw "AttachConsole($TargetPid) failed: Win32Error=$([System.Runtime.InteropServices.Marshal]::GetLastWin32Error())"
  }

  try {
    $hStdIn = [ConApi]::GetStdHandle($STD_INPUT_HANDLE)
    if ([IntPtr]::Zero -eq $hStdIn) {
      throw "GetStdHandle(STD_INPUT_HANDLE) returned NULL"
    }

    # Build INPUT_RECORD array for each char in InputText
    $records = @()
    foreach ($char in $InputText.ToCharArray()) {
      $unicode = [uint16][char]$char
      $vk = 0 # VkKeyScan not needed for Unicode injection — set VK=0

      # KeyDown event
      $keyDown = New-Object KEY_EVENT_RECORD
      $keyDown.bKeyDown = $true
      $keyDown.wRepeatCount = 1
      $keyDown.wVirtualKeyCode = $vk
      $keyDown.wVirtualScanCode = 0
      $keyDown.UnicodeChar = $unicode
      $keyDown.dwControlKeyState = 0

      $recDown = New-Object INPUT_RECORD
      $recDown.EventType = $KEY_EVENT
      $recDown.KeyEvent = $keyDown
      $records += $recDown

      # KeyUp event
      $keyUp = New-Object KEY_EVENT_RECORD
      $keyUp.bKeyDown = $false
      $keyUp.wRepeatCount = 1
      $keyUp.wVirtualKeyCode = $vk
      $keyUp.wVirtualScanCode = 0
      $keyUp.UnicodeChar = $unicode
      $keyUp.dwControlKeyState = 0

      $recUp = New-Object INPUT_RECORD
      $recUp.EventType = $KEY_EVENT
      $recUp.KeyEvent = $keyUp
      $records += $recUp
    }

    # Write to console input buffer
    $written = 0
    $success = [ConApi]::WriteConsoleInputW($hStdIn, $records, [uint32]$records.Count, [ref]$written)
    if (-not $success) {
      throw "WriteConsoleInputW failed: Win32Error=$([System.Runtime.InteropServices.Marshal]::GetLastWin32Error())"
    }

    return @{
      status = 'ok'
      chars_written = $InputText.Length
      events_written = $written
      target_pid = $TargetPid
    }
  } finally {
    [ConApi]::FreeConsole() | Out-Null
  }
}

# Main
try {
  $claudePid = Find-ClaudeSessionPid
  $result = Send-ConsoleInput -TargetPid $claudePid -InputText $Text
  Write-Output ($result | ConvertTo-Json -Compress)
} catch {
  $errObj = @{
    status = 'error'
    error = $_.Exception.Message
    source_pid = $PID
  }
  Write-Output ($errObj | ConvertTo-Json -Compress)
  exit 1
}
