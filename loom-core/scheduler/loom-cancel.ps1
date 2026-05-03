# loom-cancel.ps1
# Cancel a pending Loom row by id. Marks cancelled:true + fired:true so tick
# treats it as terminal but the audit trail (cancellation) is preserved.
#
# Usage:
#   .\loom-cancel.ps1 -Id <uuid>
#   .\loom-cancel.ps1 -Id <prefix>     # accepts a unique prefix match

param(
    [Parameter(Mandatory=$true)]
    [string]$Id
)

$ErrorActionPreference = 'Stop'
$Queue = 'C:\Users\isaac\.claude\loom\schedule.jsonl'

if (-not (Test-Path $Queue)) {
    Write-Error "Queue file not found: $Queue"
    exit 1
}

$lines = Get-Content -Path $Queue -Encoding UTF8 -ErrorAction SilentlyContinue
if (-not $lines) {
    Write-Error "(empty queue)"
    exit 1
}

$rewritten = New-Object System.Collections.Generic.List[string]
$matched = 0
$matchedRow = $null

foreach ($line in $lines) {
    $t = $line.Trim()
    if (-not $t) { continue }
    try { $row = $t | ConvertFrom-Json } catch { $rewritten.Add($t); continue }

    if ($row.id -eq $Id -or ($row.id -like "$Id*")) {
        if ($row.fired -eq $true -or $row.routed -eq $true -or $row.cancelled -eq $true) {
            Write-Output "SKIP: id=$($row.id) already terminal (fired/routed/cancelled)"
            $rewritten.Add($t)
            continue
        }
        $row | Add-Member -NotePropertyName cancelled    -NotePropertyValue $true                  -Force
        $row | Add-Member -NotePropertyName cancelled_at -NotePropertyValue (Get-Date -Format 'o') -Force
        $row | Add-Member -NotePropertyName fired        -NotePropertyValue $true                  -Force
        $row | Add-Member -NotePropertyName fired_at     -NotePropertyValue (Get-Date -Format 'o') -Force
        $rewritten.Add(($row | ConvertTo-Json -Compress -Depth 6))
        $matched++
        $matchedRow = $row
    } else {
        $rewritten.Add($t)
    }
}

if ($matched -eq 0) {
    Write-Error "No row matched id='$Id'"
    exit 1
}
if ($matched -gt 1) {
    Write-Error "AMBIGUOUS: id prefix matched $matched rows; refusing to cancel."
    exit 1
}

$tmp = "$Queue.tmp"
Set-Content -Path $tmp -Value ($rewritten -join "`r`n") -Encoding UTF8
Move-Item -Path $tmp -Destination $Queue -Force

Write-Output "CANCELLED: id=$($matchedRow.id) fire_at=$($matchedRow.fire_at) prompt=$($matchedRow.prompt)"
