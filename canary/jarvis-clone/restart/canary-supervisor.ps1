param(
  [string]$Cwd = "C:\Users\LoomCanary",
  [switch]$DryRun,
  [switch]$Continue,
  [string]$ClaudeOverride = ""
)

$ErrorActionPreference = "Stop"

# -- Canary clone supervisor --------------------------------------------------
# Cloned from C:\Users\isaac\.claude\restart\jarvis-supervisor.ps1 on 2026-04-30
# Changes vs host:
#   - All paths rewritten to C:\Users\isaac\.loom\canary\jarvis-clone\restart\
#   - Telegram --channels flag REMOVED
#   - --chrome flag REMOVED
#   - bw_secure.xml import REMOVED (canary doesn't need BW_PASSWORD)
#   - Mutex renamed: Local\CanarySupervisorSingleton (no collision with host)
#   - Banner updated to reflect canary instance
#   - $claudeExe points to LoomCanary's npm-canary claude.cmd (via cmd /c wrapper)
#   - $jarvisPromptFile points to clone JARVIS.md
#   - ContinueFailed logic preserved
# -----------------------------------------------------------------------------

# LoomCanary claude is a .cmd wrapper; we invoke via cmd /c to handle that
# $ClaudeOverride allows test-rig stub injection without touching live paths
$claudeCmd   = if ($ClaudeOverride) { $ClaudeOverride } else { "C:\Users\LoomCanary\.npm-canary\claude.cmd" }
$restartDir  = "C:\Users\isaac\.loom\canary\jarvis-clone\restart"
$jarvisPromptFile = "C:\Users\isaac\.loom\canary\jarvis-clone\JARVIS.md"
$lockFile    = Join-Path $restartDir "canary-supervisor.lock"
$pendingFile = Join-Path $restartDir "pending-restart.json"
$deliveredPendingFile = Join-Path $restartDir "pending-restart.delivered.json"
$consumedPendingFile  = Join-Path $restartDir "pending-restart.consumed.json"
$restartStateFile = Join-Path $restartDir "canary-restart-state.json"
$stopFile    = Join-Path $restartDir "canary-supervisor.stop"
$logFile     = Join-Path $restartDir "canary-supervisor.log"
$maxRestartDelaySeconds = 30
$jarvisModel  = "claude-sonnet-4-6"
$jarvisEffort = "high"
$supervisorMutexName = "Local\CanarySupervisorSingleton"
$script:SupervisorMutex = $null
$script:ContinueFailed = $false

function Write-DirectLog {
  param([string]$Message)
  try {
    Add-Content -Path $logFile -Value ("[{0}] pid={1} {2}" -f (Get-Date).ToString("s"), $PID, $Message)
  } catch {}
}

function Show-CanaryBanner {
  $banner = @'
   [ J A R V I S   C A N A R Y ]
        .-"""-.
       / .===. \
       \/ 6 6 \/
       ( \___/ )
  ___ooo__V__ooo___
'@
  Write-Host ""
  Write-Host $banner -ForegroundColor Yellow
  Write-Host (" model={0}  telegram=OFF  permissions=bypass " -f $jarvisModel) -ForegroundColor DarkGray
  Write-Host ""
}

function Write-Log {
  param([string]$Message)
  Add-Content -Path $logFile -Value ("[{0}] pid={1} {2}" -f (Get-Date).ToString("s"), $PID, $Message)
}

function Acquire-SupervisorMutex {
  try {
    $createdNew = $false
    $mutex = New-Object System.Threading.Mutex($false, $supervisorMutexName, [ref]$createdNew)
    try {
      $acquired = $mutex.WaitOne(0, $false)
    } catch [System.Threading.AbandonedMutexException] {
      # Previous supervisor was hard-killed without releasing; we own the mutex now
      Write-DirectLog "supervisor mutex was abandoned (previous supervisor killed); treating as acquired"
      $acquired = $true
    }
    if (-not $acquired) {
      try { $mutex.Dispose() } catch {}
      return $false
    }
    $script:SupervisorMutex = $mutex
    return $true
  } catch {
    Write-DirectLog ("failed to acquire supervisor mutex: " + $_.Exception.Message)
    return $false
  }
}

function Release-SupervisorMutex {
  if (-not $script:SupervisorMutex) { return }
  try { $script:SupervisorMutex.ReleaseMutex() | Out-Null } catch {}
  try { $script:SupervisorMutex.Dispose() } catch {}
  $script:SupervisorMutex = $null
}

function Write-Utf8NoBom {
  param([string]$Path, [string]$Value)
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Value, $encoding)
}

function Normalize-WorkingDirectory {
  param([string]$WorkingDirectory)
  $fallback = "C:\Users\LoomCanary"
  if (-not $WorkingDirectory) { return $fallback }
  try {
    $candidate = [System.IO.Path]::GetFullPath($WorkingDirectory)
  } catch {
    return $fallback
  }
  if (Test-Path -LiteralPath $candidate) {
    $item = Get-Item -LiteralPath $candidate -ErrorAction SilentlyContinue
    if ($item -and $item.PSIsContainer) { return $candidate }
    if ($item) { return Split-Path -Path $candidate -Parent }
  }
  if ([System.IO.Path]::HasExtension($candidate)) {
    return Split-Path -Path $candidate -Parent
  }
  return $candidate
}

function Write-RestartState {
  param(
    [string]$Phase,
    [string]$WorkingDirectory,
    [string]$SessionId,
    [string]$Reason = "",
    [string]$HandoffId = "",
    [int]$ExitCode = 0
  )
  $payload = @{
    phase = $Phase
    updatedAt = (Get-Date).ToString("o")
    cwd = (Normalize-WorkingDirectory -WorkingDirectory $WorkingDirectory)
    sessionId = $SessionId
    reason = $Reason
    handoffId = $HandoffId
    exitCode = $ExitCode
  }
  Write-Utf8NoBom -Path $restartStateFile -Value (($payload | ConvertTo-Json -Depth 5) + "`n")
}

function Test-SameScriptProcessAlive {
  param([int]$ProcessId)
  try {
    $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $proc) { return $false }
    return ($proc.ProcessName -match "powershell|pwsh")
  } catch {
    return $false
  }
}

function Get-LaunchArgs {
  param([string]$WorkingDirectory)

  $pending = $null
  if (Test-Path -LiteralPath $pendingFile) {
    try {
      $pending = ((Get-Content -LiteralPath $pendingFile -Raw).TrimStart([char]0xFEFF) | ConvertFrom-Json)
    } catch {
      Write-Log ("failed to parse pending restart payload: " + $_.Exception.Message)
    }
  }

  $sessionId = ""
  if ($pending -and $pending.sessionId) {
    $sessionId = [string]$pending.sessionId
  }

  # NO --channels (telegram stripped), NO --chrome
  $launchArgs = @(
    "--name",    "JarvisCanary",
    "--dangerously-skip-permissions",
    "--append-system-prompt-file", $jarvisPromptFile,
    "--effort",  $jarvisEffort,
    "--model",   $jarvisModel
  )

  if ($sessionId) {
    $launchArgs += "--resume"
    $launchArgs += $sessionId
  } elseif (-not $script:ContinueFailed) {
    $launchArgs += "--continue"
  }

  return @{
    Args = $launchArgs
    SessionId = $sessionId
  }
}

# -- Main entry -------------------------------------------------------------

if (-not $DryRun) {
  if (-not (Acquire-SupervisorMutex)) {
    Write-DirectLog "exiting because canary supervisor mutex is already held by another instance"
    exit 0
  }

  if (Test-Path -LiteralPath $lockFile) {
    try {
      $existingPid = [int](Get-Content -LiteralPath $lockFile -Raw).Trim()
      if ($existingPid -and $existingPid -ne $PID -and (Test-SameScriptProcessAlive -ProcessId $existingPid)) {
        Write-Log ("exiting because canary supervisor lock is already held by pid=" + $existingPid)
        Release-SupervisorMutex
        exit 0
      }
    } catch {}
  }

  Set-Content -LiteralPath $lockFile -Value $PID -Encoding ascii
  Write-Log "canary supervisor start"
}

$launchCwd = Normalize-WorkingDirectory -WorkingDirectory $Cwd
$restartDelaySeconds = 2

while ($true) {
  if (Test-Path -LiteralPath $stopFile) {
    Write-Log "stop file detected; canary supervisor exiting"
    Remove-Item -LiteralPath $stopFile -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue
    Release-SupervisorMutex
    exit 0
  }

  if (-not $DryRun) {
    Set-Content -LiteralPath $lockFile -Value $PID -Encoding ascii
  }

  $launchPlan = Get-LaunchArgs -WorkingDirectory $launchCwd
  $args = @($launchPlan.Args)
  $stableSessionId = [string]$launchPlan.SessionId
  Write-Log ("launching Claude in cwd=" + $launchCwd + " args=" + ($args -join " "))

  if ($DryRun) {
    Write-Output ("cwd: " + $launchCwd)
    Write-Output ("args: " + ($args -join " "))
    break
  }

  Push-Location $launchCwd
  try {
    # Canary: no bw_secure.xml, no BW_PASSWORD injection
    Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:ANTHROPIC_BASE_URL -ErrorAction SilentlyContinue
    Show-CanaryBanner
    if (Test-Path -LiteralPath $pendingFile) {
      try {
        $pendingForState = ((Get-Content -LiteralPath $pendingFile -Raw).TrimStart([char]0xFEFF) | ConvertFrom-Json)
        Write-RestartState -Phase "launching" -WorkingDirectory $launchCwd -SessionId $stableSessionId -Reason ([string]$pendingForState.reason) -HandoffId ([string]$pendingForState.handoffId)
      } catch {
        Write-RestartState -Phase "launching" -WorkingDirectory $launchCwd -SessionId $stableSessionId
      }
      try {
        Move-Item -LiteralPath $pendingFile -Destination $deliveredPendingFile -Force -ErrorAction Stop
        Write-Log "moved pending restart to delivered before launch"
      } catch {
        Write-Log ("failed to move pending restart: " + $_.Exception.Message)
      }
    }

    # claude.cmd is a .cmd wrapper; use cmd.exe /c to invoke it properly
    # Build a properly quoted argument string so paths with spaces survive shell expansion
    $quotedArgs = ($args | ForEach-Object { if ($_ -match '\s') { "`"$_`"" } else { $_ } }) -join ' '
    cmd.exe /c "`"$claudeCmd`" $quotedArgs"
    $exitCode = $LASTEXITCODE
  } finally {
    Pop-Location
  }

  Write-Log ("Claude exited with code=" + $exitCode)

  if ($exitCode -ne 0 -and -not $script:ContinueFailed -and -not $stableSessionId) {
    $script:ContinueFailed = $true
    Write-Log "--continue produced exit=1 with no resumable session; disabling --continue for subsequent restarts"
  }

  $hasPendingRestart = Test-Path -LiteralPath $pendingFile
  if ($hasPendingRestart) {
    Write-RestartState -Phase "scheduled" -WorkingDirectory $launchCwd -SessionId $stableSessionId
    Write-Log "pending restart file detected; relaunching in same terminal"
    Start-Sleep -Milliseconds 500
    continue
  }

  if ($exitCode -ne 0) {
    Write-Log ("unexpected Claude exit; auto-restarting in " + $restartDelaySeconds + "s")
  } else {
    Write-Log ("Claude exited cleanly; auto-restarting in " + $restartDelaySeconds + "s")
  }

  Start-Sleep -Seconds $restartDelaySeconds
  if ($restartDelaySeconds -lt $maxRestartDelaySeconds) {
    $restartDelaySeconds = [Math]::Min($restartDelaySeconds * 2, $maxRestartDelaySeconds)
  }
}
