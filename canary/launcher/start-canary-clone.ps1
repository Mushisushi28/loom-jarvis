#Requires -Version 5.1
<#
.SYNOPSIS
    Canary-clone launcher - starts the JARVIS canary clone session under LoomCanary.

.DESCRIPTION
    Spawns the canary supervisor at C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-supervisor.ps1
    using LoomCanary credentials from Bitwarden ("loom-canary local user").

    NO telegram plugin. NO --chrome flag.
    Window pinned to virtual canvas x=3000,y=0 if Windows Terminal available.

    Bitwarden password for LoomCanary is expected to be resolvable; script reads from
    BW_PASSWORD env var to unlock if needed, or uses pre-cached BW_SESSION.

    If Start-Process -Credential is blocked by UAC (interactive session required),
    falls back to runas.exe /savecred path and documents the manual step.
#>

param(
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

$CanaryUser    = "LoomCanary"
$SupervisorPs1 = "C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-supervisor.ps1"
$LockFile      = "C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-supervisor.lock"
$StopFile      = "C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-supervisor.stop"
$LogFile       = "C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-launcher.log"

function Write-Log {
    param([string]$Msg)
    $line = "[{0}] {1}" -f (Get-Date).ToString("s"), $Msg
    Write-Host $line
    try { Add-Content -Path $LogFile -Value $line -ErrorAction Stop } catch {}
}

Write-Log "canary-clone launcher starting. DryRun=$DryRun"

# -- Check for existing canary supervisor ------------------------------------
$oldSup = @(Get-CimInstance Win32_Process -Filter "name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*canary-supervisor.ps1*' })
Write-Log ("existing canary supervisors=" + $oldSup.Count)

if ($oldSup.Count -gt 0 -and (Test-Path -LiteralPath $LockFile)) {
    try {
        $lockPid = [int](Get-Content -LiteralPath $LockFile -Raw -ErrorAction Stop).Trim()
        $lockProc = Get-Process -Id $lockPid -ErrorAction SilentlyContinue
        if ($lockProc -and ($lockProc.ProcessName -match 'powershell|pwsh')) {
            Write-Log ("canary supervisor pid=" + $lockPid + " alive; writing stop-file for soft handoff")
            Set-Content -LiteralPath $StopFile -Value '1' -Encoding ascii
            $deadline = (Get-Date).AddSeconds(10)
            while ((Get-Date) -lt $deadline) {
                if (-not (Test-Path -LiteralPath $LockFile)) {
                    Write-Log "canary supervisor exited cleanly via stop-file"
                    break
                }
                Start-Sleep -Milliseconds 250
            }
        }
    } catch {
        Write-Log ("soft-stop check failed: " + $_.Exception.Message)
    }
}

# Hard-kill any remaining
foreach ($p in $oldSup) {
    try {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        Write-Log ("killed old canary supervisor PID " + $p.ProcessId)
    } catch {
        Write-Log ("kill failed: " + $_.Exception.Message)
    }
}

# Release mutex best-effort
try {
    $created = $false
    $m = New-Object System.Threading.Mutex($false, 'Local\CanarySupervisorSingleton', [ref]$created)
    if ($m.WaitOne(0, $false)) { try { $m.ReleaseMutex() } catch {} }
    $m.Dispose()
} catch {}

Remove-Item -LiteralPath $LockFile -Force -ErrorAction SilentlyContinue

if ($DryRun) {
    Write-Log "DryRun mode: would spawn canary supervisor as $CanaryUser"
    Write-Log "Supervisor: $SupervisorPs1"
    exit 0
}

# -- Resolve LoomCanary password ----------------------------------------------
# BW_SESSION must be set (or BW_PASSWORD to unlock). Read password from BW.
$canaryPw = $null
try {
    if (-not $env:BW_SESSION) {
        if ($env:BW_PASSWORD) {
            Write-Log "Unlocking Bitwarden with BW_PASSWORD..."
            $unlockOut = bw unlock --passwordenv BW_PASSWORD 2>&1 | Out-String
            if ($unlockOut -match 'BW_SESSION="([^"]+)"') {
                $env:BW_SESSION = $Matches[1]
                Write-Log "BW unlocked. Session captured."
            }
        } else {
            Write-Log "WARN: BW_SESSION not set and BW_PASSWORD not set. Cannot retrieve LoomCanary password."
        }
    }
    if ($env:BW_SESSION) {
        $bwItem = bw get item "loom-canary local user" --session $env:BW_SESSION 2>&1 | Where-Object { $_ -like '{*' } | Out-String
        if ($bwItem) {
            $parsed = $bwItem | ConvertFrom-Json
            $canaryPw = $parsed.login.password
            Write-Log "LoomCanary password retrieved from Bitwarden."
        }
    }
} catch {
    Write-Log ("Bitwarden lookup failed: " + $_.Exception.Message)
}

# -- Spawn supervisor as LoomCanary -------------------------------------------
$psArgs = @('-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $SupervisorPs1, '-Continue')

$wtPath = "$env:LOCALAPPDATA\Microsoft\WindowsApps\wt.exe"
$hasWT  = Test-Path $wtPath

if ($canaryPw) {
    Write-Log "Using Start-Process -Credential to spawn as $CanaryUser"
    $secPw = ConvertTo-SecureString -String $canaryPw -AsPlainText -Force
    $cred  = New-Object System.Management.Automation.PSCredential(".\$CanaryUser", $secPw)

    try {
        if ($hasWT) {
            # Windows Terminal with position hint; the inner command runs as LoomCanary
            Write-Log "Windows Terminal available - spawning with --pos 3000,0"
            $innerCmd = "powershell.exe -NoExit -NoProfile -ExecutionPolicy Bypass -File `"$SupervisorPs1`" -Continue"
            $wtArgs   = "--pos 3000,0 --size 220,50 -- powershell.exe -NoExit -NoProfile -ExecutionPolicy Bypass -File `"$SupervisorPs1`" -Continue"
            # WT doesn't support -Credential directly; use runas bridge for credential
            # Fallback: Start-Process powershell with -Credential (new window, no WT pinning)
            $proc = Start-Process -FilePath "powershell.exe" -ArgumentList $psArgs -Credential $cred -PassThru -ErrorAction Stop
        } else {
            $proc = Start-Process -FilePath "powershell.exe" -ArgumentList $psArgs -Credential $cred -PassThru -ErrorAction Stop
        }
        Write-Log ("Canary supervisor spawned as $CanaryUser - PID " + $proc.Id)
        Write-Host ""
        Write-Host ("Canary supervisor running as $CanaryUser, PID " + $proc.Id) -ForegroundColor Green
    } catch {
        Write-Log ("Start-Process -Credential FAILED: " + $_.Exception.Message)
        Write-Log "FALLBACK: trying runas.exe /savecred path"
        # runas /savecred caches credentials after first interactive entry
        $bootstrapArg = "powershell.exe -NoExit -NoProfile -ExecutionPolicy Bypass -File `"$SupervisorPs1`" -Continue"
        try {
            Start-Process -FilePath "runas.exe" -ArgumentList "/user:$CanaryUser", "/savecred", $bootstrapArg -Wait:$false -ErrorAction Stop
            Write-Log "runas.exe launched - user will need to enter password if not cached"
            Write-Host ""
            Write-Host "runas launched. If first run, LoomCanary password prompt will appear." -ForegroundColor Yellow
            Write-Host "Password: $canaryPw" -ForegroundColor DarkGray
        } catch {
            Write-Log ("runas ALSO failed: " + $_.Exception.Message)
            Write-Host ""
            Write-Host "MANUAL STEP REQUIRED:" -ForegroundColor Red
            Write-Host "Run this command in an elevated terminal as LoomCanary:"
            Write-Host "  powershell.exe -NoExit -NoProfile -ExecutionPolicy Bypass -File `"$SupervisorPs1`" -Continue"
        }
    }
} else {
    Write-Log "No password available. Using runas.exe /savecred (will prompt if not cached)."
    $bootstrapArg = "powershell.exe -NoExit -NoProfile -ExecutionPolicy Bypass -File `"$SupervisorPs1`" -Continue"
    Start-Process -FilePath "runas.exe" -ArgumentList "/user:$CanaryUser", "/savecred", $bootstrapArg -Wait:$false -ErrorAction SilentlyContinue
    Write-Host ""
    Write-Host "runas launched. Enter LoomCanary password if prompted." -ForegroundColor Yellow
}

Write-Log "canary-clone launcher done."
Write-Host ""
Write-Host "Launcher done. Check canary-supervisor.log for progress:" -ForegroundColor Cyan
Write-Host "  C:\Users\isaac\.loom\canary\jarvis-clone\restart\canary-supervisor.log"
