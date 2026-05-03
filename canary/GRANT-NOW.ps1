# GRANT-NOW.ps1
# Run this in an ELEVATED (Run as Administrator) PowerShell terminal.
# Grants SeBatchLogonRight ("Log on as a batch job") to the LoomCanary local user.
#
# LoomCanary SID: S-1-5-21-2761842439-3072175254-1864124046-1016
#
# HOW TO RUN:
#   1. Press Win+X -> "Terminal (Admin)" or "Windows PowerShell (Admin)"
#   2. Paste and run this script:
#      powershell -ExecutionPolicy Bypass -File "C:\Users\isaac\.loom\canary\GRANT-NOW.ps1"
#
# WHAT IT DOES:
#   1. Exports current Local Security Policy to a temp .inf
#   2. Parses SeBatchLogonRight line -- preserves all existing grantees
#   3. Appends LoomCanary SID if not already present
#   4. Applies via secedit /configure
#   5. Re-exports and prints verification

$ErrorActionPreference = "Stop"
$LoomCanarySID = "S-1-5-21-2761842439-3072175254-1864124046-1016"
$TempExport   = "$env:TEMP\sec_export_canary.inf"
$TempGrant    = "$env:TEMP\sec_grant_canary.inf"
$SeceditDB    = "$env:windir\security\Database\secedit.sdb"

Write-Host "=== LoomCanary SeBatchLogonRight Grant Script ===" -ForegroundColor Cyan

# Step 1: Export current policy
Write-Host "[1/5] Exporting current security policy..."
secedit /export /cfg $TempExport /quiet
if (-not (Test-Path $TempExport)) {
    throw "secedit export failed -- are you running as Administrator?"
}
Write-Host "      Exported to: $TempExport"

# Step 2: Parse the SeBatchLogonRight line
Write-Host "[2/5] Parsing SeBatchLogonRight..."
$content = Get-Content $TempExport -Raw
$batchLine = ""
if ($content -match '(?m)^SeBatchLogonRight\s*=\s*(.+)$') {
    $batchLine = $matches[1].Trim()
    Write-Host "      Current value: $batchLine"
} else {
    Write-Host "      SeBatchLogonRight not found in export -- will create entry"
}

# Step 3: Check if already granted
if ($batchLine -match [regex]::Escape("*$LoomCanarySID")) {
    Write-Host "[3/5] LoomCanary already has SeBatchLogonRight -- no change needed." -ForegroundColor Green
    Write-Host "grant_status: already_granted"
    exit 0
}

# Step 4: Build new value preserving existing grantees
Write-Host "[3/5] Building grant inf..."
if ($batchLine -eq "") {
    $newBatchLine = "*$LoomCanarySID"
} else {
    $newBatchLine = "$batchLine,*$LoomCanarySID"
}
Write-Host "      New value: $newBatchLine"

$infContent = @"
[Unicode]
Unicode=yes

[Version]
signature="`$CHICAGO`$"
Revision=1

[Privilege Rights]
SeBatchLogonRight = $newBatchLine
"@

$infContent | Out-File -FilePath $TempGrant -Encoding Unicode
Write-Host "      Grant inf written to: $TempGrant"

# Step 5: Apply via secedit
Write-Host "[4/5] Applying security policy..."
secedit /configure /db $SeceditDB /cfg $TempGrant /areas USER_RIGHTS /quiet
Write-Host "      secedit /configure completed (exit: $LASTEXITCODE)"

# Step 6: Verify
Write-Host "[5/5] Verifying grant..."
$VerifyExport = "$env:TEMP\sec_verify_canary.inf"
secedit /export /cfg $VerifyExport /quiet
$verifyContent = Get-Content $VerifyExport -Raw
if ($verifyContent -match [regex]::Escape("*$LoomCanarySID")) {
    Write-Host "VERIFIED: LoomCanary SID found in SeBatchLogonRight" -ForegroundColor Green
    Write-Host "grant_status: applied"
} else {
    Write-Host "WARNING: LoomCanary SID NOT found after apply -- check manually" -ForegroundColor Red
    Write-Host "grant_status: unknown -- verify failed"
    # Print the relevant line for debugging
    if ($verifyContent -match '(?m)^SeBatchLogonRight\s*=\s*(.+)$') {
        Write-Host "Current SeBatchLogonRight line: $($matches[1])"
    }
}

Write-Host ""
Write-Host "=== Done. Next step: credential cache for scheduled task ===" -ForegroundColor Cyan
Write-Host "See: C:\Users\isaac\.loom\canary\NEXT-STEPS.md"
