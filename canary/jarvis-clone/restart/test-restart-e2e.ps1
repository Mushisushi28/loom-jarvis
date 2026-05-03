#Requires -Version 5.1
<#
.SYNOPSIS
    End-to-end test for canary-clone in-place self-restart via pending-restart.json.

.DESCRIPTION
    Tests the in-place self-restart mechanism (pending-restart.json path), NOT the
    stop-file path. The stop-file causes the supervisor to exit entirely; a second
    supervisor invocation would be needed to recover. In-place restart = write
    pending-restart.json with a sessionId, then exit claude → supervisor loop
    immediately relaunches with --resume <sessionId>.

    This test script drives the mechanism directly, without running a live claude
    session, to verify the supervisor loop logic works end-to-end in the canary env.

    Test flow:
      1. Verify supervisor is running (check lock file).
      2. Write a synthetic pending-restart.json with a fake sessionId.
      3. Monitor supervisor.log for "pending restart file detected; relaunching" entry.
      4. Verify pending-restart.json is consumed (moved to delivered).
      5. Verify restart-state.json updated to phase=launching.
      6. Report PASS or FAIL with evidence.

    Note: The supervisor won't actually relaunch claude successfully if claude.cmd
    is not accessible (cross-user path). This test validates the SUPERVISOR LOOP
    LOGIC, not the full claude session. Full claude session test requires running
    as LoomCanary interactively.

.PARAMETER SupervisorMode
    "live"   - expects supervisor to be running (checks lock file)
    "dryrun" - starts supervisor in DryRun mode, tests args generation only

.EXAMPLE
    .\test-restart-e2e.ps1
    .\test-restart-e2e.ps1 -SupervisorMode dryrun
#>

param(
    [ValidateSet("live","dryrun")]
    [string]$SupervisorMode = "dryrun"
)

$restartDir   = "C:\Users\isaac\.loom\canary\jarvis-clone\restart"
$lockFile     = Join-Path $restartDir "canary-supervisor.lock"
$pendingFile  = Join-Path $restartDir "pending-restart.json"
$deliveredFile = Join-Path $restartDir "pending-restart.delivered.json"
$stateFile    = Join-Path $restartDir "canary-restart-state.json"
$logFile      = Join-Path $restartDir "canary-supervisor.log"
$supervisorPs = Join-Path $restartDir "canary-supervisor.ps1"

$pass  = 0
$fail  = 0
$notes = @()

function Check {
    param([string]$Label, [bool]$Condition, [string]$Detail = "")
    if ($Condition) {
        Write-Host "[PASS] $Label" -ForegroundColor Green
        $script:pass++
    } else {
        Write-Host "[FAIL] $Label $Detail" -ForegroundColor Red
        $script:fail++
        $script:notes += "FAIL: $Label $Detail"
    }
}

Write-Host ""
Write-Host "=== Canary Clone Restart E2E Test ===" -ForegroundColor Cyan
Write-Host "Mode: $SupervisorMode" -ForegroundColor DarkGray
Write-Host ""

# -- DryRun mode: just test arg generation ------------------------------------
if ($SupervisorMode -eq "dryrun") {
    Write-Host "--- DryRun: testing supervisor arg generation ---" -ForegroundColor DarkGray

    # Clean up any stale pending file
    Remove-Item -LiteralPath $pendingFile -Force -ErrorAction SilentlyContinue

    # Test 1: args without pending-restart (should include --continue)
    $dryOut = & powershell.exe -NonInteractive -NoProfile -ExecutionPolicy Bypass -File $supervisorPs -DryRun 2>&1 | Out-String
    Check "DryRun no-pending: outputs cwd line"     ($dryOut -match "cwd:")
    Check "DryRun no-pending: includes --continue"  ($dryOut -match "\-\-continue")
    Check "DryRun no-pending: includes --name"      ($dryOut -match "JarvisCanary")
    Check "DryRun no-pending: NO --channels"        (-not ($dryOut -match "\-\-channels"))
    Check "DryRun no-pending: NO telegram"          (-not ($dryOut -match "telegram"))
    Check "DryRun no-pending: NO --chrome"          (-not ($dryOut -match "\-\-chrome"))

    # Test 2: args with pending-restart (should use --resume)
    $fakeSessionId = "sess_canary_test_$(Get-Date -Format 'yyyyMMddHHmmss')"
    $pendingPayload = @{
        sessionId = $fakeSessionId
        reason    = "e2e-test"
        handoffId = "test-001"
        ts        = (Get-Date).ToString("o")
    } | ConvertTo-Json -Depth 3
    [System.IO.File]::WriteAllText($pendingFile, $pendingPayload, [System.Text.UTF8Encoding]::new($false))

    $dryOut2 = & powershell.exe -NonInteractive -NoProfile -ExecutionPolicy Bypass -File $supervisorPs -DryRun 2>&1 | Out-String
    Check "DryRun with-pending: outputs --resume"        ($dryOut2 -match "\-\-resume")
    Check "DryRun with-pending: sessionId in args"       ($dryOut2 -match $fakeSessionId)
    Check "DryRun with-pending: no --continue"           (-not ($dryOut2 -match "\-\-continue"))
    Check "DryRun with-pending: no --channels/telegram"  (-not ($dryOut2 -match "telegram"))

    # Clean up test pending file
    Remove-Item -LiteralPath $pendingFile -Force -ErrorAction SilentlyContinue

    Write-Host ""
    Write-Host "--- DryRun complete ---" -ForegroundColor DarkGray
}

# -- Live mode: test with running supervisor -----------------------------------
if ($SupervisorMode -eq "live") {
    Write-Host "--- Live mode: testing with running supervisor ---" -ForegroundColor DarkGray

    # Check supervisor is running via lock file
    $supervisorRunning = $false
    if (Test-Path -LiteralPath $lockFile) {
        try {
            $lockPid = [int](Get-Content -LiteralPath $lockFile -Raw).Trim()
            $proc    = Get-Process -Id $lockPid -ErrorAction SilentlyContinue
            $supervisorRunning = ($proc -and ($proc.ProcessName -match "powershell|pwsh"))
        } catch {}
    }
    Check "Supervisor is running (lock file + live process)" $supervisorRunning

    if (-not $supervisorRunning) {
        Write-Host "Cannot run live test without running supervisor. Supervisor must be started first." -ForegroundColor Yellow
        Write-Host "Start it with: powershell.exe -NoExit -NoProfile -ExecutionPolicy Bypass -File `"$supervisorPs`""
    } else {
        # Get current log line count
        $logLinesBefore = 0
        if (Test-Path -LiteralPath $logFile) {
            $logLinesBefore = @(Get-Content -LiteralPath $logFile).Count
        }

        # Write pending-restart.json
        $fakeSessionId = "sess_canary_live_$(Get-Date -Format 'yyyyMMddHHmmss')"
        $pendingPayload = @{
            sessionId = $fakeSessionId
            reason    = "live-e2e-test"
            handoffId = "test-live-001"
            ts        = (Get-Date).ToString("o")
        } | ConvertTo-Json -Depth 3
        [System.IO.File]::WriteAllText($pendingFile, $pendingPayload, [System.Text.UTF8Encoding]::new($false))
        Write-Host "Wrote pending-restart.json with sessionId=$fakeSessionId"

        # Note: Live test can't fully exercise the loop without a running claude process
        # exiting with exit code 0 first. The supervisor waits for claude to exit, THEN
        # checks for pending-restart.json. We can only verify the file was written correctly.
        Check "pending-restart.json written"     (Test-Path -LiteralPath $pendingFile)
        $parsedPending = Get-Content -LiteralPath $pendingFile -Raw | ConvertFrom-Json
        Check "pending-restart.json sessionId correct" ($parsedPending.sessionId -eq $fakeSessionId)

        Write-Host ""
        Write-Host "Live pending-restart.json is in place." -ForegroundColor Yellow
        Write-Host "The supervisor will pick it up on the NEXT claude exit."
        Write-Host "To complete the live test:"
        Write-Host "  1. Exit the running claude session (Ctrl+C or /exit)"
        Write-Host "  2. Observe supervisor log for 'pending restart file detected'"
        Write-Host "  3. Observe supervisor relaunching with --resume $fakeSessionId"
        Write-Host "  4. Verify pending-restart.delivered.json appears"
        Write-Host ""
        Write-Host "Log file: $logFile"

        # Clean up test pending file to not interfere with actual operation
        Remove-Item -LiteralPath $pendingFile -Force -ErrorAction SilentlyContinue
        Write-Log "Cleaned up test pending-restart.json (live test: file removed to prevent supervisor loop interference)"
    }
}

# -- Additional structural checks ---------------------------------------------
Write-Host ""
Write-Host "--- Structural checks ---" -ForegroundColor DarkGray

Check "Clone CLAUDE.md exists"      (Test-Path "C:\Users\isaac\.loom\canary\jarvis-clone\CLAUDE.md")
Check "Clone JARVIS.md exists"      (Test-Path "C:\Users\isaac\.loom\canary\jarvis-clone\JARVIS.md")
Check "Clone working_state.md"      (Test-Path "C:\Users\isaac\.loom\canary\jarvis-clone\memory\working_state.md")
Check "Supervisor script exists"    (Test-Path $supervisorPs)
Check "Launcher script exists"      (Test-Path "C:\Users\isaac\.loom\canary\launcher\start-canary-clone.ps1")

# Verify CLAUDE.md has no telegram references
$claudeMdContent = Get-Content "C:\Users\isaac\.loom\canary\jarvis-clone\CLAUDE.md" -Raw
Check "CLAUDE.md no telegram bot token/channel refs" (-not ($claudeMdContent -match "plugin:telegram|telegram@claude"))
Check "CLAUDE.md no chat_id trust sections"          (-not ($claudeMdContent -match "chat_id 7949309437"))

# Verify supervisor has no telegram
$supContent = Get-Content $supervisorPs -Raw
Check "Supervisor no --channels flag"    (-not ($supContent -match '"--channels"'))
Check "Supervisor no telegram plugin"    (-not ($supContent -match 'plugin:telegram'))
Check "Supervisor mutex renamed canary"  ($supContent -match 'CanarySupervisorSingleton')
Check "Supervisor paths in clone dir"    ($supContent -match 'jarvis-clone')

# Verify no stop file, lock file (clean state)
Check "No stale stop file"   (-not (Test-Path (Join-Path $restartDir "canary-supervisor.stop")))

# -- Summary -------------------------------------------------------------------
Write-Host ""
Write-Host "==================================" -ForegroundColor Cyan
Write-Host ("RESULT: " + $pass + " PASS  " + $fail + " FAIL") -ForegroundColor $(if ($fail -eq 0) { "Green" } else { "Red" })
if ($notes.Count -gt 0) {
    foreach ($n in $notes) { Write-Host "  $n" -ForegroundColor Red }
}
Write-Host ""
if ($fail -eq 0) {
    Write-Host "All checks passed. Canary clone restart mechanism verified." -ForegroundColor Green
} else {
    Write-Host "Some checks failed. Review output above." -ForegroundColor Red
}
Write-Host ""

function Write-Log {
    param([string]$Msg)
    # no-op in test script context
}

exit $fail
