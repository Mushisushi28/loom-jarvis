# Loom Bootstrap Script
# Fires at user logon via Loom-Bootstrap scheduled task
# Reads manifest.json, checks always_on subsystems, starts any that are not healthy
# Logs to C:\Users\isaac\.loom\loom-core\logs\bootstrap.log

$LogFile = "C:\Users\isaac\.loom\loom-core\logs\bootstrap.log"
$ManifestPath = "C:\Users\isaac\.loom\loom-core\manifest.json"

function Write-Log {
    param([string]$Msg)
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $line = "[$ts] $Msg"
    Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

# Ensure log dir exists
$logDir = Split-Path $LogFile
if (-not (Test-Path $logDir)) {
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
}

Write-Log "=== Loom-Bootstrap START ==="

# Read manifest
if (-not (Test-Path $ManifestPath)) {
    Write-Log "ERROR: manifest.json not found at $ManifestPath"
    exit 1
}

try {
    $manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
} catch {
    Write-Log "ERROR: Failed to parse manifest.json: $_"
    exit 1
}

$alwaysOn = $manifest.subsystems | Where-Object { $_.always_on -eq $true }
Write-Log "Found $($alwaysOn.Count) always_on subsystems"

foreach ($sub in $alwaysOn) {
    $name = $sub.name
    $hc = $sub.healthcheck
    $entry = $sub.entry
    $healthy = $false

    # --- Healthcheck ---
    if ($hc.kind -eq "http") {
        try {
            $resp = Invoke-WebRequest -Uri $hc.url -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
            if ($resp.StatusCode -eq 200) { $healthy = $true }
        } catch {
            $healthy = $false
        }
        $status = if ($healthy) { "healthy" } else { "not healthy" }
        Write-Log "${name} [http $($hc.url)]: $status"
    }
    elseif ($hc.kind -eq "process") {
        if ($hc.path) {
            $healthy = (Test-Path $hc.path)
        }
        $status = if ($healthy) { "healthy" } else { "not healthy" }
        Write-Log "${name} [process lock $($hc.path)]: $status"
    }
    elseif ($hc.kind -eq "file") {
        if (Test-Path $hc.path) {
            if ($hc.tolerance_ms -and $hc.tolerance_ms -gt 0) {
                $fileAge = (Get-Date) - (Get-Item $hc.path).LastWriteTime
                $healthy = ($fileAge.TotalMilliseconds -le $hc.tolerance_ms)
                $status = if ($healthy) { "healthy" } else { "stale" }
                Write-Log "${name} [file $($hc.path) age=$([int]$fileAge.TotalMilliseconds)ms tol=$($hc.tolerance_ms)ms]: $status"
            } else {
                $healthy = $true
                Write-Log "${name} [file $($hc.path)]: exists -> healthy"
            }
        } else {
            Write-Log "${name} [file $($hc.path)]: missing -> not healthy"
            $healthy = $false
        }
    }
    else {
        Write-Log "${name} [unknown healthcheck kind '$($hc.kind)']: skipping"
        continue
    }

    if ($healthy) {
        Write-Log "${name}: ok (already running)"
        continue
    }

    # --- Spawn ---
    $kind = $entry.kind
    $cmd = $entry.command
    $args_ = if ($entry.args) { $entry.args } else { @() }

    Write-Log "${name}: starting (kind=$kind cmd=$cmd)"

    try {
        switch ($kind) {
            "node" {
                $argStr = ($args_ | ForEach-Object { "`"$_`"" }) -join " "
                Start-Process -FilePath "node.exe" `
                    -ArgumentList ("`"$cmd`" $argStr").Trim() `
                    -WindowStyle Hidden `
                    -ErrorAction Stop
            }
            "bun" {
                if ($entry.launcher -and (Test-Path $entry.launcher)) {
                    Start-Process -FilePath "cmd.exe" `
                        -ArgumentList "/c `"$($entry.launcher)`"" `
                        -WindowStyle Hidden `
                        -ErrorAction Stop
                } else {
                    $argStr = ($args_ | ForEach-Object { "`"$_`"" }) -join " "
                    Start-Process -FilePath "bun.exe" `
                        -ArgumentList ("run `"$cmd`" $argStr").Trim() `
                        -WindowStyle Hidden `
                        -ErrorAction Stop
                }
            }
            "powershell" {
                $argStr = ($args_ | ForEach-Object { "`"$_`"" }) -join " "
                Start-Process -FilePath "powershell.exe" `
                    -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$cmd`" $argStr" `
                    -WindowStyle Hidden `
                    -ErrorAction Stop
            }
            default {
                Write-Log "${name}: unknown entry kind '$kind' - skipping"
            }
        }
        Write-Log "${name}: spawned ok"
    } catch {
        Write-Log "${name}: spawn FAILED: $_"
    }
}

Write-Log "=== Loom-Bootstrap END ==="
