# loom-keepalive.ps1
# Loom Keepalive watchdog - fires every 15 min via Windows Task Scheduler.
# Purpose: detect JARVIS idle gaps overnight and drop a wakeup into loom inbox.
#
# Logic:
#   1. Check loom-channel.log for the last MCP connect timestamp.
#   2. Check loom-tick.log for the last TICK_DONE timestamp.
#   3. If either indicates >25 min of silence, drop a wakeup .md into loom inbox.
#   4. Always ensure loom-tick Windows task is registered (self-healing).
#
# Created: 2026-04-30

$ErrorActionPreference = 'Stop'

$LoomDir        = 'C:\Users\isaac\.claude\loom'
$LoomCoreDir    = 'C:\Users\isaac\.loom\loom-core'
$InboxDir       = Join-Path $LoomDir 'inbox'
$ChannelLog     = Join-Path $LoomDir 'logs\loom-channel.log'
$TickLog        = Join-Path $LoomDir 'logs\loom-tick.log'
$WatchdogLogDir = Join-Path $LoomCoreDir 'watchdog'
$WatchdogLog    = Join-Path $WatchdogLogDir 'loom-keepalive.log'
$LoomTickScript = Join-Path $LoomDir 'loom-tick.ps1'

if (-not (Test-Path $WatchdogLogDir)) {
    New-Item -ItemType Directory -Force -Path $WatchdogLogDir | Out-Null
}

function Write-KALog {
    param([string]$msg)
    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz'
    $line  = "[$stamp] $msg"
    Add-Content -Path $WatchdogLog -Value $line -Encoding UTF8
    Write-Host $line
}

function Get-LastTimestampFromLog {
    param([string]$logPath)
    if (-not (Test-Path $logPath)) { return $null }
    $lines = Get-Content $logPath -Tail 50 -ErrorAction SilentlyContinue
    if (-not $lines) { return $null }
    $pattern = '\[(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})'
    $latest  = $null
    foreach ($line in $lines) {
        if ($line -match $pattern) {
            try {
                $ts = [datetime]::Parse($Matches[1])
                if ($null -eq $latest -or $ts -gt $latest) { $latest = $ts }
            } catch {}
        }
    }
    return $latest
}

function Ensure-LoomTickTask {
    $taskName = 'Loom-Tick'
    $queryOut = & schtasks /Query /TN $taskName /FO LIST 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-KALog "LOOM_TICK_TASK: already registered"
        return
    }
    Write-KALog "LOOM_TICK_TASK: missing - registering now"
    $psArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$LoomTickScript`""
    $tr = "powershell.exe $psArgs"
    & schtasks /Create /SC MINUTE /MO 1 /TN $taskName /TR $tr /F /RL LIMITED 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) {
        Write-KALog "LOOM_TICK_TASK: registered OK"
    } else {
        Write-KALog "LOOM_TICK_TASK: registration FAILED (exit $LASTEXITCODE)"
    }
}

function Drop-Wakeup {
    param([string]$reason)
    if (-not (Test-Path $InboxDir)) {
        New-Item -ItemType Directory -Force -Path $InboxDir | Out-Null
    }
    $ts       = Get-Date -Format 'yyyyMMddHHmmss'
    $filename = "$ts-loom-keepalive-wakeup.md"
    $filepath = Join-Path $InboxDir $filename
    $nowIso   = (Get-Date -Format 'o')
    $lines = @(
        "---",
        "id: loom-keepalive-wakeup-$ts",
        "source: loom-keepalive-watchdog",
        "fired_at: $nowIso",
        "reason: $reason",
        "---",
        "",
        "# Autonomous Loop Wake",
        "",
        "JARVIS, this is a scheduled wakeup from the Loom Keepalive watchdog.",
        "Reason: $reason",
        "",
        "You have been idle. Run your autonomous loop now:",
        "* Check task board at C:\Users\isaac\.claude\tasks\board",
        "* Check working_state.md for in-flight priorities",
        "* Dispatch up to 2 background subagents on the top P1/P2 items",
        "* Check Telegram queue for pending messages",
        "* If nothing actionable: do a memory tidy or vault scan",
        "* Do NOT ping Isaac unless something notable was done",
        "",
        "Keep the main thread light. Dispatch and return to standby."
    )
    $content = $lines -join "`r`n"
    Set-Content -Path $filepath -Value $content -Encoding UTF8
    Write-KALog "WAKEUP_DROPPED: $filepath (reason=$reason)"
}

# --- MAIN ---

Write-KALog "KEEPALIVE_START"

Ensure-LoomTickTask

$now           = Get-Date
$silenceWindow = [TimeSpan]::FromMinutes(25)

$lastChannel = Get-LastTimestampFromLog $ChannelLog
$lastTick    = Get-LastTimestampFromLog $TickLog

Write-KALog "LAST_CHANNEL_LOG: $lastChannel"
Write-KALog "LAST_TICK_LOG: $lastTick"

$mostRecent = $null
if ($lastChannel -and $lastTick) {
    if ($lastChannel -gt $lastTick) {
        $mostRecent = $lastChannel
    } else {
        $mostRecent = $lastTick
    }
} elseif ($null -ne $lastChannel) {
    $mostRecent = $lastChannel
} elseif ($null -ne $lastTick) {
    $mostRecent = $lastTick
}

if ($null -eq $mostRecent) {
    $wakeReason = "no_activity_logs_found"
    Write-KALog "SILENCE: $wakeReason"
    Drop-Wakeup $wakeReason
} else {
    $age    = $now - $mostRecent
    $ageMin = [int]$age.TotalMinutes
    Write-KALog "ACTIVITY_AGE: $ageMin min (threshold=25min)"
    if ($age -gt $silenceWindow) {
        $wakeReason = "silent_for_${ageMin}_min"
        Write-KALog "SILENCE_DETECTED: $wakeReason"
        Drop-Wakeup $wakeReason
    } else {
        Write-KALog "KEEPALIVE_OK: JARVIS active ${ageMin} min ago - no wakeup needed"
    }
}

Write-KALog "KEEPALIVE_DONE"
