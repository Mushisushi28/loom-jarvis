# loom-tick.ps1 (Phase 3)
# JARVIS Loom persistent scheduler - runs every minute via Windows Task Scheduler.
# Reads schedule.jsonl, fires due rows. Local rows -> inbox/<ts>-<id>.md.
# Remote rows (to=m1, friday, edith, broadcast) -> SCP to peer host's ~/.claude/loom/inbox/.
# Marks one-off rows fired=true (local) or routed=true (remote) in-place.
# Recurring rows (recurrence=<cron>) get fire_at advanced to next occurrence and
# fired_count incremented; they remain pending.
#
# Phase 3 fields per row:
#   recurrence    : standard 5-field cron OR "every Ns/Nm/Nh/Nd" OR null/missing
#   fired_count   : how many times this recurring row has fired (one-offs ignore)
#   expires_at    : ISO timestamp; rows past this are dropped without firing (logged)
#   cancelled     : true => skip and mark fired=true (terminal)
#
# Storage: C:\Users\isaac\.claude\loom\schedule.jsonl
# Inbox:   C:\Users\isaac\.claude\loom\inbox\<ts>-<id>.md
# Log:     C:\Users\isaac\.claude\loom\logs\loom-tick.log

$ErrorActionPreference = 'Stop'

$LoomDir   = 'C:\Users\isaac\.claude\loom'
$Queue     = Join-Path $LoomDir 'schedule.jsonl'
$InboxDir  = Join-Path $LoomDir 'inbox'
$LogDir    = Join-Path $LoomDir 'logs'
$LogFile   = Join-Path $LogDir 'loom-tick.log'
$StagingDir = Join-Path $LoomDir 'outbound'
$ExpiredDir = Join-Path $LoomDir 'expired'
$CronHelper = Join-Path $LoomDir 'lib\cron-next.js'

if (-not (Test-Path $InboxDir))   { New-Item -ItemType Directory -Force -Path $InboxDir   | Out-Null }
if (-not (Test-Path $LogDir))     { New-Item -ItemType Directory -Force -Path $LogDir     | Out-Null }
if (-not (Test-Path $StagingDir)) { New-Item -ItemType Directory -Force -Path $StagingDir | Out-Null }
if (-not (Test-Path $ExpiredDir)) { New-Item -ItemType Directory -Force -Path $ExpiredDir | Out-Null }
if (-not (Test-Path $Queue))      { Set-Content -Path $Queue -Value '' -Encoding UTF8 -NoNewline; exit 0 }

# Peer routing table. Add hosts here as new agents come online.
$Peers = @{
    'm1'     = @{ ssh_target = 'jesse.dobson@192.168.68.77'; remote_inbox = '.claude/loom/inbox' }
    'friday' = @{ ssh_target = 'root@ayla';                   remote_inbox = 'jarvis-bridge/inbox' }
}
$BroadcastTargets = @('m1','friday')  # excludes self ("jarvis")

function Write-Log([string]$msg) {
    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz'
    Add-Content -Path $LogFile -Value "[$stamp] $msg" -Encoding UTF8
}

function Get-NextCronOccurrence([string]$expr, [datetime]$anchor) {
    # Shells out to lib/cron-next.js. Returns DateTime or $null on failure.
    if (-not (Test-Path $CronHelper)) {
        Write-Log "CRON_HELPER_MISSING: $CronHelper"
        return $null
    }
    $anchorIso = (Get-Date $anchor -Format 'o')
    try {
        $out = & node $CronHelper $expr $anchorIso 2>&1
        if ($LASTEXITCODE -ne 0) {
            Write-Log "CRON_PARSE_FAIL: expr='$expr' err=$out"
            return $null
        }
        $line = ($out | Select-Object -First 1).ToString().Trim()
        return [datetimeoffset]::Parse($line).LocalDateTime
    } catch {
        Write-Log "CRON_HELPER_EXCEPTION: $($_.Exception.Message)"
        return $null
    }
}

function Build-InboxBody($row) {
    $body = @()
    $body += "# Loom Inbox Message"
    $body += ""
    $body += "- id: $($row.id)"
    $body += "- scheduled_for: $($row.fire_at)"
    $body += "- fired_at: $(Get-Date -Format 'o')"
    $body += "- channel: $($row.channel)"
    $body += "- owner: $($row.owner)"
    if ($row.PSObject.Properties.Name -contains 'from' -and $row.from) {
        $body += "- from: $($row.from)"
    }
    if ($row.PSObject.Properties.Name -contains 'to' -and $row.to) {
        $body += "- to: $($row.to)"
    }
    if ($row.PSObject.Properties.Name -contains 'reply_to' -and $row.reply_to) {
        $body += "- reply_to: $($row.reply_to)"
    }
    if ($row.PSObject.Properties.Name -contains 'recurrence' -and $row.recurrence) {
        $body += "- recurrence: $($row.recurrence)"
    }
    if ($row.PSObject.Properties.Name -contains 'fired_count') {
        $body += "- fired_count: $($row.fired_count)"
    }
    $body += ""
    $body += "## Prompt"
    $body += ""
    $body += "$($row.prompt)"
    return ($body -join "`r`n")
}

function Push-ToPeer([string]$peerName, [string]$localFile, [string]$fileName) {
    $peer = $Peers[$peerName]
    if (-not $peer) {
        Write-Log "PEER_UNKNOWN: $peerName"
        return $false
    }
    $sshTarget   = $peer.ssh_target
    $remoteInbox = $peer.remote_inbox
    $remoteFinal   = "$remoteInbox/$fileName"
    $remotePartial = "$remoteFinal.partial"
    try {
        & scp -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new $localFile "${sshTarget}:${remotePartial}" 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Log "SCP_FAIL: peer=$peerName file=$fileName exit=$LASTEXITCODE"
            return $false
        }
        $mvCmd = "mv $remotePartial $remoteFinal"
        & ssh -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new $sshTarget $mvCmd 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Log "SSH_MV_FAIL: peer=$peerName file=$fileName exit=$LASTEXITCODE"
            return $false
        }
        Write-Log "ROUTED: peer=$peerName -> ${sshTarget}:${remoteFinal}"
        return $true
    } catch {
        Write-Log "ROUTE_EXCEPTION: peer=$peerName err=$($_.Exception.Message)"
        return $false
    }
}

function Deliver-Local($row) {
    $ts = (Get-Date -Format 'yyyyMMddHHmmss')
    $safeId = ($row.id -replace '[^a-zA-Z0-9-]', '')
    # If this is a recurring fire, suffix the file with fire count to avoid clobber.
    $fc = 0
    if ($row.PSObject.Properties.Name -contains 'fired_count') { $fc = [int]$row.fired_count }
    $suffix = if ($fc -gt 0) { "-r$($fc + 1)" } else { '' }
    $inboxFile = Join-Path $InboxDir "$ts-$safeId$suffix.md"
    Set-Content -Path $inboxFile -Value (Build-InboxBody $row) -Encoding UTF8

    if ($row.channel -eq 'telegram') {
        try {
            $relayUrl = 'http://127.0.0.1:18766/sendMessage'
            $payload = @{
                chat_id = 7949309437
                text    = "[Loom] $($row.prompt)"
            } | ConvertTo-Json -Compress
            Invoke-RestMethod -Uri $relayUrl -Method POST -Body $payload -ContentType 'application/json' -TimeoutSec 5 | Out-Null
            Write-Log "TG_SENT: id=$($row.id)"
        } catch {
            Write-Log "TG_FAIL: id=$($row.id) err=$($_.Exception.Message)"
        }
    }
    Write-Log "FIRED: id=$($row.id) -> $inboxFile"
    return $inboxFile
}

function Deliver-Remote($row, [string]$peerName) {
    $ts = (Get-Date -Format 'yyyyMMddHHmmss')
    $safeId = ($row.id -replace '[^a-zA-Z0-9-]', '')
    $fc = 0
    if ($row.PSObject.Properties.Name -contains 'fired_count') { $fc = [int]$row.fired_count }
    $suffix = if ($fc -gt 0) { "-r$($fc + 1)" } else { '' }
    $stagingFile = Join-Path $StagingDir "$ts-$safeId$suffix.md"
    Set-Content -Path $stagingFile -Value (Build-InboxBody $row) -Encoding UTF8
    return Push-ToPeer -peerName $peerName -localFile $stagingFile -fileName "$ts-$safeId$suffix.md"
}

$now = Get-Date
$lines = Get-Content -Path $Queue -Encoding UTF8 -ErrorAction SilentlyContinue
if (-not $lines) { exit 0 }

$rewritten = New-Object System.Collections.Generic.List[string]
$firedCount    = 0
$routedCount   = 0
$recurredCount = 0
$expiredCount  = 0
$cancelledCount = 0

foreach ($line in $lines) {
    $trimmed = $line.Trim()
    if (-not $trimmed) { continue }

    try {
        $row = $trimmed | ConvertFrom-Json
    } catch {
        Write-Log "SKIP_BAD_JSON: $trimmed"
        $rewritten.Add($trimmed)
        continue
    }

    # Cancelled rows: terminal, just keep marker.
    if ($row.cancelled -eq $true) {
        if ($row.fired -ne $true) {
            $row | Add-Member -NotePropertyName fired    -NotePropertyValue $true                  -Force
            $row | Add-Member -NotePropertyName fired_at -NotePropertyValue (Get-Date -Format 'o') -Force
            Write-Log "CANCELLED: id=$($row.id)"
            $cancelledCount++
            $rewritten.Add(($row | ConvertTo-Json -Compress -Depth 6))
            continue
        }
        $rewritten.Add($trimmed)
        continue
    }

    if ($row.fired -eq $true -or $row.routed -eq $true) {
        # Terminal one-off row already done. Recurring rows never get fired=true so
        # they continue to be evaluated. Keep as-is.
        $rewritten.Add($trimmed)
        continue
    }

    # TTL check.
    if ($row.PSObject.Properties.Name -contains 'expires_at' -and $row.expires_at) {
        try {
            $expDt = [datetimeoffset]::Parse($row.expires_at).LocalDateTime
            if ($now -gt $expDt) {
                # Move row out of active queue into expired/.
                $expFile = Join-Path $ExpiredDir ("expired-{0}-{1}.json" -f (Get-Date -Format 'yyyyMMddHHmmss'), ($row.id -replace '[^a-zA-Z0-9-]', ''))
                Set-Content -Path $expFile -Value $trimmed -Encoding UTF8
                Write-Log "EXPIRED: id=$($row.id) expires_at=$($row.expires_at) -> $expFile"
                $expiredCount++
                # Drop from active queue (do NOT add to $rewritten).
                continue
            }
        } catch {
            Write-Log "BAD_EXPIRES_AT: id=$($row.id) val=$($row.expires_at)"
        }
    }

    $fireAt = $null
    try { $fireAt = [datetimeoffset]::Parse($row.fire_at).LocalDateTime } catch {
        Write-Log "SKIP_BAD_DATE: id=$($row.id) fire_at=$($row.fire_at)"
        $rewritten.Add($trimmed)
        continue
    }

    if ($now -lt $fireAt) {
        $rewritten.Add($trimmed)
        continue
    }

    # ----- DUE: figure out destinations -----
    $to = $null
    if ($row.PSObject.Properties.Name -contains 'to') { $to = $row.to }

    $isRecurring = ($row.PSObject.Properties.Name -contains 'recurrence' -and $row.recurrence)

    # Local + jarvis + (unset) -> local delivery
    $isLocal = (-not $to -or $to -eq '' -or $to -eq 'local' -or $to -eq 'jarvis')
    $isBroadcast = ($to -eq 'broadcast')

    $deliverySucceeded = $true

    if ($isLocal) {
        Deliver-Local $row | Out-Null
        $firedCount++
    }
    elseif ($isBroadcast) {
        $allOk = $true
        foreach ($peer in $BroadcastTargets) {
            $ok = Deliver-Remote $row $peer
            if (-not $ok) {
                Write-Log "BROADCAST_PEER_FAIL: id=$($row.id) peer=$peer"
                $allOk = $false
            } else {
                $routedCount++
            }
        }
        $deliverySucceeded = $allOk
    }
    else {
        # Single remote peer
        $ok = Deliver-Remote $row $to
        if ($ok) {
            $routedCount++
        } else {
            $deliverySucceeded = $false
        }
    }

    if (-not $deliverySucceeded) {
        # Leave row un-marked so next tick retries; do not advance recurrence.
        $rewritten.Add($trimmed)
        Write-Log "DELIVERY_RETRY: id=$($row.id) to=$to (will retry next tick)"
        continue
    }

    if ($isRecurring) {
        # Compute next occurrence anchored at the FIRE TIME (not now) so cadence
        # stays true to the cron expression even if a tick was late.
        $nextDt = Get-NextCronOccurrence $row.recurrence $fireAt
        if (-not $nextDt) {
            # Fall back to anchoring at now to avoid infinite recompute on bad parse.
            $nextDt = Get-NextCronOccurrence $row.recurrence (Get-Date)
        }
        if ($nextDt) {
            $newCount = 1
            if ($row.PSObject.Properties.Name -contains 'fired_count') { $newCount = ([int]$row.fired_count) + 1 }
            $row | Add-Member -NotePropertyName fired_count -NotePropertyValue $newCount                          -Force
            $row | Add-Member -NotePropertyName last_fired_at -NotePropertyValue (Get-Date -Format 'o')           -Force
            $row | Add-Member -NotePropertyName fire_at      -NotePropertyValue (Get-Date $nextDt -Format 'o')    -Force
            $rewritten.Add(($row | ConvertTo-Json -Compress -Depth 6))
            $recurredCount++
            Write-Log "RECUR_RESCHED: id=$($row.id) next=$($row.fire_at) count=$newCount"
        } else {
            # Couldn't compute next — disable to prevent infinite retry firing.
            $row | Add-Member -NotePropertyName fired       -NotePropertyValue $true                   -Force
            $row | Add-Member -NotePropertyName fired_at    -NotePropertyValue (Get-Date -Format 'o')  -Force
            $row | Add-Member -NotePropertyName cron_error  -NotePropertyValue $true                   -Force
            $rewritten.Add(($row | ConvertTo-Json -Compress -Depth 6))
            Write-Log "RECUR_DISABLED: id=$($row.id) (cron parse failed)"
        }
    } else {
        # One-off: mark terminal.
        if ($isLocal) {
            $row | Add-Member -NotePropertyName fired    -NotePropertyValue $true                   -Force
            $row | Add-Member -NotePropertyName fired_at -NotePropertyValue (Get-Date -Format 'o')  -Force
        } else {
            $row | Add-Member -NotePropertyName routed    -NotePropertyValue $true                  -Force
            $row | Add-Member -NotePropertyName routed_at -NotePropertyValue (Get-Date -Format 'o') -Force
        }
        $rewritten.Add(($row | ConvertTo-Json -Compress -Depth 6))
    }
}

# Atomically rewrite queue (only if any state changed this tick).
if ($firedCount -gt 0 -or $routedCount -gt 0 -or $recurredCount -gt 0 -or $expiredCount -gt 0 -or $cancelledCount -gt 0) {
    $tmp = "$Queue.tmp"
    Set-Content -Path $tmp -Value ($rewritten -join "`r`n") -Encoding UTF8
    Move-Item -Path $tmp -Destination $Queue -Force
    Write-Log "TICK_DONE: fired=$firedCount routed=$routedCount recurred=$recurredCount expired=$expiredCount cancelled=$cancelledCount"
}

# ===== Phase 4: Supabase Realtime poll =====
# Pull any new rows addressed to this agent from Supabase loom_messages,
# deliver them locally as if they arrived via the normal queue, and let the
# poller mark them fired in Supabase atomically.
$SupabaseDir    = Join-Path $LoomDir 'supabase'
$SupabaseEnv    = Join-Path $SupabaseDir '.env'
$SupabasePoller = Join-Path $SupabaseDir 'loom-supabase-poll.js'
$SelfAgent      = 'jarvis'

if ((Test-Path $SupabaseEnv) -and (Test-Path $SupabasePoller)) {
    try {
        # Load .env values into the current process env
        Get-Content $SupabaseEnv | ForEach-Object {
            $line = $_.Trim()
            if (-not $line -or $line.StartsWith('#')) { return }
            $eq = $line.IndexOf('=')
            if ($eq -lt 1) { return }
            $k = $line.Substring(0, $eq).Trim()
            $v = $line.Substring($eq + 1).Trim()
            [Environment]::SetEnvironmentVariable($k, $v, 'Process')
        }

        $sbOut = & node $SupabasePoller --agent $SelfAgent 2>&1
        $sbExit = $LASTEXITCODE
        if ($sbExit -ne 0) {
            Write-Log "SB_POLL_ERR: exit=$sbExit out=$sbOut"
        } else {
            $sbCount = 0
            foreach ($jsonLine in $sbOut) {
                $t = "$jsonLine".Trim()
                if (-not $t -or -not $t.StartsWith('{')) { continue }
                try {
                    $sbRow = $t | ConvertFrom-Json
                } catch {
                    Write-Log "SB_POLL_BAD_JSON: $t"
                    continue
                }
                # Adapt Supabase row to local row shape expected by Deliver-Local.
                $local = [pscustomobject]@{
                    id          = $sbRow.id
                    fire_at     = $sbRow.fire_at
                    prompt      = $sbRow.content
                    channel     = $sbRow.channel
                    owner       = $sbRow.from_agent
                    from        = $sbRow.from_agent
                    to          = $sbRow.to_agent
                    reply_to    = $sbRow.reply_to
                    transport   = 'supabase'
                }
                Deliver-Local $local | Out-Null
                $sbCount++
            }
            if ($sbCount -gt 0) {
                Write-Log "SB_POLL_DELIVERED: count=$sbCount"
            }
        }
    } catch {
        Write-Log "SB_POLL_EXCEPTION: $($_.Exception.Message)"
    }
}
