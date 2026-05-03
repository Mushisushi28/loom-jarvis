#Requires -Version 5.1
<#
.SYNOPSIS
    STUB — start-user-fallback.ps1
    Explicit runas / New-LocalUser fallback path.
    Logic is already embedded in start-sandbox.ps1 (user-account branch).
    This file exists as a named stub so the manifest and spec can reference it cleanly.

.TODO (Phase 1)
    - Pull LoomCanary password from Bitwarden vault entry instead of prompting.
    - Use a Windows Scheduled Task running as LoomCanary (no interactive password prompt).
    - Wire PID of spawned session back to scratch/canary-pid.txt.
    - Add --no-login or profile-minimal flag if Claude Code ever supports it.
#>

Write-Host "start-user-fallback.ps1: STUB. Use start-sandbox.ps1 instead (contains live user-account logic)." -ForegroundColor Yellow
Write-Host "See Phase 1 TODO comments in this file for what needs to be wired."
