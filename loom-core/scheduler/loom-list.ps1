# loom-list.ps1
# Print all rows in schedule.jsonl with status. Filters and pretty output.
#
# Usage:
#   .\loom-list.ps1                  # all rows
#   .\loom-list.ps1 -Status pending  # only un-fired/un-routed/non-cancelled
#   .\loom-list.ps1 -Status fired
#   .\loom-list.ps1 -Status routed
#   .\loom-list.ps1 -Status cancelled
#   .\loom-list.ps1 -Status recurring
#   .\loom-list.ps1 -Filter "isaac"  # substring match on prompt or id
#   .\loom-list.ps1 -Json            # raw json output

param(
    [ValidateSet('all','pending','fired','routed','cancelled','recurring')]
    [string]$Status = 'all',

    [string]$Filter = '',

    [switch]$Json
)

$ErrorActionPreference = 'Stop'
$Queue = 'C:\Users\isaac\.claude\loom\schedule.jsonl'

if (-not (Test-Path $Queue)) {
    Write-Output "Queue file not found: $Queue"
    exit 0
}

$lines = Get-Content -Path $Queue -Encoding UTF8 -ErrorAction SilentlyContinue
if (-not $lines) {
    Write-Output "(empty queue)"
    exit 0
}

$rows = New-Object System.Collections.Generic.List[object]
foreach ($line in $lines) {
    $t = $line.Trim()
    if (-not $t) { continue }
    try { $rows.Add(($t | ConvertFrom-Json)) } catch { }
}

function Row-Status($r) {
    if ($r.cancelled -eq $true) { return 'cancelled' }
    if ($r.PSObject.Properties.Name -contains 'recurrence' -and $r.recurrence) {
        if ($r.fired -eq $true) { return 'recurring-disabled' }
        return 'recurring'
    }
    if ($r.fired -eq $true)  { return 'fired' }
    if ($r.routed -eq $true) { return 'routed' }
    return 'pending'
}

$filtered = $rows | Where-Object {
    $s = Row-Status $_
    $statusOk = switch ($Status) {
        'all'        { $true }
        'pending'    { $s -eq 'pending' }
        'fired'      { $s -eq 'fired' }
        'routed'     { $s -eq 'routed' }
        'cancelled'  { $s -eq 'cancelled' }
        'recurring'  { $s -in @('recurring','recurring-disabled') }
    }
    $filterOk = if ($Filter) {
        ($_.id -like "*$Filter*") -or ($_.prompt -like "*$Filter*")
    } else { $true }
    $statusOk -and $filterOk
}

if ($Json) {
    foreach ($r in $filtered) { Write-Output ($r | ConvertTo-Json -Compress -Depth 6) }
    exit 0
}

if (-not $filtered) {
    Write-Output "(no rows match)"
    exit 0
}

Write-Output ""
Write-Output ("STATUS              FIRE_AT                          TO         OWNER     ID                                    RECURRENCE       PROMPT")
Write-Output ("------              -------                          --         -----     --                                    ----------       ------")
foreach ($r in $filtered) {
    $s = Row-Status $r
    $to = if ($r.PSObject.Properties.Name -contains 'to') { $r.to } else { 'local' }
    $owner = if ($r.PSObject.Properties.Name -contains 'owner') { $r.owner } else { '' }
    $rec = if ($r.PSObject.Properties.Name -contains 'recurrence' -and $r.recurrence) {
        $cnt = if ($r.PSObject.Properties.Name -contains 'fired_count') { $r.fired_count } else { 0 }
        "$($r.recurrence) (#$cnt)"
    } else { '-' }
    $promptShort = $r.prompt
    if ($promptShort.Length -gt 80) { $promptShort = $promptShort.Substring(0, 77) + '...' }
    $line = "{0,-19} {1,-32} {2,-10} {3,-9} {4,-37} {5,-16} {6}" -f $s, $r.fire_at, $to, $owner, $r.id, $rec, $promptShort
    Write-Output $line
}

$summary = @{}
foreach ($r in $rows) {
    $s = Row-Status $r
    if (-not $summary.ContainsKey($s)) { $summary[$s] = 0 }
    $summary[$s]++
}
Write-Output ""
Write-Output "TOTAL: $($rows.Count) | $($summary.Keys | ForEach-Object { "$_=$($summary[$_])" }) -join '  '"
