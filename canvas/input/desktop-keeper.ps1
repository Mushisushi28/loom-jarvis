<#
.SYNOPSIS
    Loom Desktop Keeper - long-running process that holds Win32 Desktop handles alive.

.DESCRIPTION
    Desktop handles must be held open for the desktop to persist.
    This process reads commands from stdin (JSON lines) and responds on stdout.
    It runs as a background subprocess spawned by the MCP server.

    Protocol (stdin/stdout, one JSON line per message):
      Request:  { "id": <n>, "cmd": "create|list|destroy|ping", "name": <str> }
      Response: { "id": <n>, "ok": true|false, "result": <obj>, "error": <str> }

    Commands:
      ping                   -> { pong: true }
      create { name }        -> { name, handle_ptr, status }
      list                   -> [{ name, handle_ptr }]
      destroy { name }       -> { name, status }
      shutdown               -> exits the keeper

.NOTES
    This process is spawned once by the MCP server and kept alive.
    Desktop handles are stored in $desktopHandles hashtable.
    On process exit all handles are released and OS destroys orphaned desktops.
#>

# Ensure no Add-Type loads that create UI before desktop assignment
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class LoomKeeper {
    public const uint GENERIC_ALL = 0x10000000;

    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern IntPtr CreateDesktopW(string name, IntPtr dev, IntPtr pDev,
        uint flags, uint access, IntPtr sa);

    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern IntPtr OpenDesktopW(string name, uint flags, bool inherit, uint access);

    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool CloseDesktop(IntPtr hDesk);

    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool EnumDesktopsW(IntPtr hWinSta,
        EnumDesktopProc cb, IntPtr lParam);

    [DllImport("user32.dll", SetLastError=true)]
    public static extern IntPtr GetProcessWindowStation();

    public delegate bool EnumDesktopProc([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr lParam);

    public static List<string> ListDesktops() {
        var list = new List<string>();
        IntPtr ws = GetProcessWindowStation();
        EnumDesktopsW(ws, (n, _) => { list.Add(n); return true; }, IntPtr.Zero);
        return list;
    }
}
"@

# Desktop handle registry: name -> IntPtr
$desktopHandles = @{}

function Send-Response($id, $ok, $result, $err) {
    $obj = [ordered]@{ id = $id; ok = $ok }
    if ($null -ne $result) { $obj.result = $result }
    if ($err) { $obj.error = $err }
    $obj | ConvertTo-Json -Compress | Write-Output
}

function Process-Command($req) {
    $id  = $req.id
    $cmd = $req.cmd
    $name = $req.name

    switch ($cmd) {
        "ping" {
            Send-Response $id $true @{ pong = $true } $null
        }

        "create" {
            if (-not $name) { Send-Response $id $false $null "name required"; return }

            # If already held, return existing handle
            if ($desktopHandles.ContainsKey($name)) {
                Send-Response $id $true @{
                    name = $name
                    handle_ptr = $desktopHandles[$name].ToString()
                    status = "already-open"
                } $null
                return
            }

            $hDesk = [LoomKeeper]::CreateDesktopW($name, [IntPtr]::Zero, [IntPtr]::Zero,
                0, [LoomKeeper]::GENERIC_ALL, [IntPtr]::Zero)
            $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()

            if ($hDesk -eq [IntPtr]::Zero) {
                Send-Response $id $false $null "CreateDesktopW failed Win32=$err"
                return
            }

            $desktopHandles[$name] = $hDesk
            Send-Response $id $true @{
                name       = $name
                handle_ptr = $hDesk.ToString()
                status     = "created"
                full_name  = "WinSta0\$name"
                note       = "Handle held in keeper process. Desktop persists until destroy or keeper exits."
            } $null
        }

        "list" {
            $allDesktops = [LoomKeeper]::ListDesktops()
            $result = @($allDesktops | ForEach-Object {
                $n = $_
                [ordered]@{
                    name           = $n
                    keeper_managed = $desktopHandles.ContainsKey($n)
                    handle_ptr     = if ($desktopHandles.ContainsKey($n)) { $desktopHandles[$n].ToString() } else { $null }
                }
            })
            Send-Response $id $true $result $null
        }

        "destroy" {
            if (-not $name) { Send-Response $id $false $null "name required"; return }
            if (-not $desktopHandles.ContainsKey($name)) {
                Send-Response $id $false $null "Desktop '$name' not in keeper registry"
                return
            }

            $hDesk = $desktopHandles[$name]
            $ok = [LoomKeeper]::CloseDesktop($hDesk)
            $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
            $desktopHandles.Remove($name)

            Send-Response $id $true @{
                name   = $name
                status = if ($ok) { "destroyed" } else { "close-failed-Win32=$err" }
                note   = "Desktop handle released. OS destroys desktop when all process refs drop."
            } $null
        }

        "shutdown" {
            # Close all held handles
            foreach ($key in @($desktopHandles.Keys)) {
                [LoomKeeper]::CloseDesktop($desktopHandles[$key]) | Out-Null
            }
            $desktopHandles.Clear()
            Send-Response $id $true @{ status = "shutdown" } $null
            exit 0
        }

        default {
            Send-Response $id $false $null "Unknown command: $cmd"
        }
    }
}

# Signal ready
[Console]::Out.WriteLine("{`"ready`":true,`"pid`":$PID}")

# Main loop: read JSON commands from stdin
while ($true) {
    $line = $null
    try { $line = [Console]::In.ReadLine() } catch { break }
    if ($null -eq $line) { break }
    $line = $line.Trim()
    if (-not $line) { continue }
    try {
        $req = $line | ConvertFrom-Json
        Process-Command $req
    } catch {
        @{ id = $null; ok = $false; error = "Parse error: $_" } | ConvertTo-Json -Compress | Write-Output
    }
}

# Cleanup on exit
foreach ($key in @($desktopHandles.Keys)) {
    [LoomKeeper]::CloseDesktop($desktopHandles[$key]) | Out-Null
}
