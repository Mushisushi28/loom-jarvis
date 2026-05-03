# loom-schedule.ps1 (Phase 4)
# Append a row to the Loom persistent schedule queue.
# Phase 4 adds -Transport supabase to push the row through Supabase Realtime
# (table: public.loom_messages) instead of (or in addition to) local JSONL.
#
# Usage:
#   .\loom-schedule.ps1 -When "2026-05-03T09:00:00-06:00" -Prompt "remind isaac about X"
#   .\loom-schedule.ps1 -When "+90s" -Prompt "test fire"
#   .\loom-schedule.ps1 -When "+5m" -Prompt "..." -Channel session_inbox -Owner jarvis
#   .\loom-schedule.ps1 -When "+30s" -Prompt "hello sibling" -To m1
#   .\loom-schedule.ps1 -When "+2m" -Prompt "ack" -To jarvis -ReplyTo "abc123"
#   .\loom-schedule.ps1 -Recurrence "*/5 * * * *" -Prompt "tick" -When "+10s"
#   .\loom-schedule.ps1 -Recurrence "0 9 * * 1-5" -Prompt "weekday 9am" -When "2026-04-28T09:00:00-06:00"
#   .\loom-schedule.ps1 -When "+1h" -Prompt "x" -ExpiresAt "2026-05-01T00:00:00-06:00"
#
#   # Phase 4 â€” Supabase Realtime transport (cross-network):
#   .\loom-schedule.ps1 -When "+30s" -Prompt "hi mac" -To m1 -Transport supabase
#   .\loom-schedule.ps1 -When "+30s" -Prompt "self loop" -To jarvis -Transport supabase
#
# Transports:
#   local    -> append to schedule.jsonl only (default behavior, unchanged)
#   supabase -> insert one row into public.loom_messages via service-role key.
#               Recurrence + ExpiresAt are not supported on supabase rows yet
#               (one-shot fire only). For recurring rows keep -Transport local.
#
# When formats accepted:
#   ISO8601 with offset (preferred, e.g. 2026-05-03T09:00:00-06:00)
#   +<n>s / +<n>m / +<n>h / +<n>d  (relative to now)

param(
    [string]$When = "",

    [Parameter(Mandatory=$true)]
    [string]$Prompt,

    [ValidateSet('telegram','session_inbox','log')]
    [string]$Channel = 'session_inbox',

    [string]$Owner = 'jarvis',

    [ValidateSet('local','jarvis','m1','friday','edith','broadcast')]
    [string]$To = 'local',

    [string]$ReplyTo = '',

    [string]$Recurrence = '',

    [string]$ExpiresAt = '',

    [ValidateSet('local','supabase')]
    [string]$Transport = 'local',

    [string]$Id = ([guid]::NewGuid().ToString())
)

$ErrorActionPreference = 'Stop'
$Queue       = 'C:\Users\isaac\.claude\loom\schedule.jsonl'
$CronHelper  = 'C:\Users\isaac\.claude\loom\lib\cron-next.js'
$SupabaseDir = 'C:\Users\isaac\.claude\loom\supabase'
$SupabaseEnv = Join-Path $SupabaseDir '.env'
$SupabasePush = Join-Path $SupabaseDir 'loom-supabase-push.js'

function Resolve-FireAt([string]$w) {
    if ($w -match '^\+(\d+)([smhd])$') {
        $n = [int]$Matches[1]
        switch ($Matches[2]) {
            's' { return (Get-Date).AddSeconds($n) }
            'm' { return (Get-Date).AddMinutes($n) }
            'h' { return (Get-Date).AddHours($n) }
            'd' { return (Get-Date).AddDays($n) }
        }
    }
    return [datetimeoffset]::Parse($w).LocalDateTime
}

function Get-NextCronFireAt([string]$expr) {
    if (-not (Test-Path $CronHelper)) {
        throw "Cron helper missing: $CronHelper"
    }
    $now = (Get-Date -Format 'o')
    $out = & node $CronHelper $expr $now 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "Cron parse failed: $out"
    }
    return ($out | Select-Object -First 1).ToString().Trim()
}

function Load-SupabaseEnv() {
    if (-not (Test-Path $SupabaseEnv)) {
        throw "Supabase env missing: $SupabaseEnv"
    }
    Get-Content $SupabaseEnv | ForEach-Object {
        $line = $_.Trim()
        if (-not $line -or $line.StartsWith('#')) { return }
        $eq = $line.IndexOf('=')
        if ($eq -lt 1) { return }
        $k = $line.Substring(0, $eq).Trim()
        $v = $line.Substring($eq + 1).Trim()
        [Environment]::SetEnvironmentVariable($k, $v, 'Process')
    }
}

# Determine fire_at:
#   - If -When given, use that.
#   - Else if -Recurrence given, compute next occurrence.
#   - Else error.
if ($When) {
    $fireAtIso = (Get-Date (Resolve-FireAt $When) -Format 'o')
} elseif ($Recurrence) {
    $fireAtIso = Get-NextCronFireAt $Recurrence
} else {
    throw "Specify -When (ISO or +Ns/Nm/Nh/Nd) or -Recurrence."
}

if ($Transport -eq 'supabase') {
    if ($Recurrence) {
        throw "Supabase transport does not support -Recurrence yet (one-shot rows only). Drop -Recurrence or use -Transport local."
    }
    if ($ExpiresAt) {
        Write-Warning "Supabase transport ignores -ExpiresAt (no TTL field on loom_messages); the row will fire once when due."
    }
    if (-not (Test-Path $SupabasePush)) {
        throw "Supabase push helper missing: $SupabasePush"
    }
    Load-SupabaseEnv

    # Convert local-style 'To' into Supabase to_agent. 'local' is meaningless across
    # the network â€” collapse to the Owner (deliver to self).
    $toAgent = $To
    if ($toAgent -eq 'local') { $toAgent = $Owner }

    $pushArgs = @(
        $SupabasePush,
        '--from',    $Owner,
        '--to',      $toAgent,
        '--content', $Prompt,
        '--channel', $Channel,
        '--fire-at', $fireAtIso,
        '--id',      $Id
    )
    if ($ReplyTo) { $pushArgs += @('--reply-to', $ReplyTo) }

    $out = & node @pushArgs 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "Supabase push failed: $out"
    }
    $insertedId = ($out | Select-Object -First 1).ToString().Trim()
    Write-Output "QUEUED_SUPABASE: id=$insertedId fire_at=$fireAtIso channel=$Channel from=$Owner to=$toAgent"
    return
}

# ---- Default transport: local JSONL (unchanged from Phase 3) ----
$row = [ordered]@{
    id         = $Id
    fire_at    = $fireAtIso
    prompt     = $Prompt
    channel    = $Channel
    fired      = $false
    created_at = (Get-Date -Format 'o')
    owner      = $Owner
    from       = $Owner
    to         = $To
}
if ($ReplyTo)    { $row.reply_to   = $ReplyTo }
if ($Recurrence) { $row.recurrence = $Recurrence; $row.fired_count = 0 }
if ($ExpiresAt)  { $row.expires_at = (Get-Date ([datetimeoffset]::Parse($ExpiresAt).LocalDateTime) -Format 'o') }

$json = ($row | ConvertTo-Json -Compress -Depth 6)
Add-Content -Path $Queue -Value $json -Encoding UTF8

Write-Output "QUEUED: id=$Id fire_at=$fireAtIso channel=$Channel to=$To recurrence='$Recurrence' expires_at='$ExpiresAt'"
