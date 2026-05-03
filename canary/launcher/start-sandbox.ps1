#Requires -Version 5.1
<#
.SYNOPSIS
    loom-canary launcher — starts a Claude Code canary session under the LoomCanary user account.

.DESCRIPTION
    Feature detection at runtime:
      1. Checks for Windows Sandbox (Containers-DisposableClientVM) — unavailable on Win 11 Home.
      2. Checks for Hyper-V — unavailable on Win 11 Home.
      3. Falls back to separate local user account (LoomCanary) — always available.

    On first run: creates LoomCanary account if missing and seeds the vault subset.
    On subsequent runs: opens a new terminal window running as LoomCanary.

.PARAMETER Action
    start   (default) — launch canary session
    teardown — delete LoomCanary account and profile (irreversible, prompts for confirmation)

.EXAMPLE
    .\start-sandbox.ps1
    .\start-sandbox.ps1 -Action teardown
#>

param(
    [ValidateSet("start","teardown")]
    [string]$Action = "start"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# ── Paths ───────────────────────────────────────────────────────────────────
$CanaryUser   = "LoomCanary"
$LoomBase     = "C:\Users\isaac\.loom\canary"
$ScratchDir   = "$LoomBase\scratch"
$VaultSubset  = "$LoomBase\vault-subset"
$Bootstrap    = "$LoomBase\bootstrap\install-canary.ps1"
$LogFile      = "C:\Users\isaac\.loom\loom-core\logs\loom-canary.log"

function Write-Log {
    param([string]$Msg)
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $line = "[$ts] $Msg"
    Write-Host $line
    Add-Content -Path $LogFile -Value $line -ErrorAction SilentlyContinue
}

# ── Feature detection ────────────────────────────────────────────────────────
Write-Log "loom-canary launcher starting. Action=$Action"

$hasSandbox = Test-Path "C:\Windows\System32\WindowsSandbox.exe"
$hasHyperV  = Test-Path "C:\Windows\System32\virtmgmt.msc"

Write-Log "Feature detection: WindowsSandbox=$hasSandbox  Hyper-V=$hasHyperV"

if ($hasSandbox) {
    Write-Log "Windows Sandbox available — would use canary.wsb. HOWEVER: this branch is not yet wired (scaffold pass). Run start-sandbox.ps1 after Phase 2 to activate."
    Write-Log "Falling through to user-account path for now."
}

if ($hasHyperV -and -not $hasSandbox) {
    Write-Log "Hyper-V available but no Sandbox — VM path not yet implemented. Falling through."
}

# ── User-account path (primary on this machine) ──────────────────────────────
Write-Log "Primitive: separate local user account ($CanaryUser)"

if ($Action -eq "teardown") {
    $confirm = Read-Host "This will delete account $CanaryUser and all profile data. Type YES to confirm"
    if ($confirm -ne "YES") { Write-Log "Teardown cancelled."; exit 0 }
    Remove-LocalUser -Name $CanaryUser -ErrorAction SilentlyContinue
    $profilePath = "C:\Users\$CanaryUser"
    if (Test-Path $profilePath) {
        Remove-Item $profilePath -Recurse -Force
    }
    Write-Log "Teardown complete: $CanaryUser removed."
    exit 0
}

# ── Ensure LoomCanary user exists ────────────────────────────────────────────
$existingUser = Get-LocalUser -Name $CanaryUser -ErrorAction SilentlyContinue
if (-not $existingUser) {
    Write-Log "Creating local user $CanaryUser ..."
    # Password stored in vault. TODO: pull from Bitwarden entry "LoomCanary local account"
    # For scaffold: prompt operator. Replace with vault lookup in Phase 2.
    $pw = Read-Host -AsSecureString "Set password for $CanaryUser (stored in Bitwarden after setup)"
    New-LocalUser -Name $CanaryUser -Password $pw -PasswordNeverExpires -UserMayNotChangePassword `
        -Description "loom-canary sandbox account — DO NOT use for real work" | Out-Null
    Write-Log "User $CanaryUser created."
} else {
    Write-Log "User $CanaryUser already exists."
}

# ── Seed vault subset into canary profile ────────────────────────────────────
# We copy selected files from the vault-subset manifest into the canary .claude dir.
# This runs as isaac so we have read access to source paths.
$canaryClaudeDir = "C:\Users\$CanaryUser\.claude"
# Can't write to another user's profile without elevated access — note for Phase 1 real build.
# Scaffold: log the intent, don't fail.
Write-Log "Vault subset seed: target=$canaryClaudeDir (requires elevation or runas setup — see Phase 1 notes)"

# ── Virtual canvas pinning ───────────────────────────────────────────────────
# Loom Canvas virtual-0: DISPLAY25 at x=3000,y=0 1920x1080
# Write target rect to shared location so bootstrap can self-position.
$canvasRectPath = "C:\Users\Public\loom-canvas-rect.json"
$canvasRect = @{
    label  = "loom-virtual-0"
    x      = 3000
    y      = 0
    width  = 1920
    height = 1080
    device = "\\.\DISPLAY25"
} | ConvertTo-Json -Compress
Set-Content -Path $canvasRectPath -Value $canvasRect -Encoding UTF8
Write-Log "Canvas rect written to $canvasRectPath (x=3000 y=0 1920x1080)"

# ── Launch canary session ────────────────────────────────────────────────────
Write-Log "Launching terminal as $CanaryUser ..."
# The bootstrap script reads loom-canvas-rect.json and self-positions using
# GetConsoleWindow + MoveWindow (runs in LoomCanary's own session, avoids
# cross-session HWND permission issues).
# /savecred caches credentials after first entry so re-launches don't prompt.

# Prefer Windows Terminal (wt.exe) which supports --pos for initial placement.
$wtPath = "$env:LOCALAPPDATA\Microsoft\WindowsApps\wt.exe"
$hasWT  = Test-Path $wtPath

if ($hasWT) {
    Write-Log "Windows Terminal found — using --pos for initial canvas placement."
    # WT pos: x=3000 y=0 puts the window on the virtual canvas immediately.
    # Inside WT, run powershell as LoomCanary via runas.
    $wtArgs = "--pos 3000,0 --size 220,50 -- powershell.exe -NoExit -ExecutionPolicy Bypass -Command `"runas /user:$CanaryUser /savecred 'powershell.exe -ExecutionPolicy Bypass -File `"`"$Bootstrap`"`"'`""
    Start-Process -FilePath $wtPath -ArgumentList $wtArgs -Wait:$false
    Write-Log "Windows Terminal launched at pos 3000,0 targeting virtual canvas."
} else {
    Write-Log "Windows Terminal not found — falling back to runas + bootstrap self-position."
    # Bootstrap reads loom-canvas-rect.json and calls MoveWindow on itself.
    $bootstrapArg = "powershell.exe -ExecutionPolicy Bypass -File `"$Bootstrap`""
    Write-Log "CMD: runas /user:$CanaryUser /savecred $bootstrapArg"
    Start-Process -FilePath "runas.exe" `
        -ArgumentList "/user:$CanaryUser", "/savecred", $bootstrapArg `
        -Wait:$false
}

# ── Record run timestamp ──────────────────────────────────────────────────────
$ts      = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
$stateTs = (Get-Date -Format "o")
Set-Content -Path "$ScratchDir\last-run.txt" -Value "last_launch=$ts primitive=local-user user=$CanaryUser pinned_canvas=virtual-0"
Write-Log "Session launched. scratch/last-run.txt updated."

# ── Update canary state.json ──────────────────────────────────────────────────
$canaryStatePath = "$LoomBase\state\state.json"
if (Test-Path $canaryStatePath) {
    try {
        $canaryState = Get-Content $canaryStatePath -Raw | ConvertFrom-Json
        $canaryState | Add-Member -NotePropertyName "pinned_canvas" -NotePropertyValue "virtual-0" -Force
        $canaryState | Add-Member -NotePropertyName "pinned_at"     -NotePropertyValue $stateTs    -Force
        $canaryState | Add-Member -NotePropertyName "canvas_x"      -NotePropertyValue 3000        -Force
        $canaryState | Add-Member -NotePropertyName "canvas_y"      -NotePropertyValue 0           -Force
        $canaryState | ConvertTo-Json -Depth 10 | Set-Content $canaryStatePath -Encoding UTF8
        Write-Log "canary state.json updated: pinned_canvas=virtual-0 pinned_at=$stateTs"
    } catch {
        Write-Log "WARN: Could not update canary state.json: $_"
    }
} else {
    Write-Log "WARN: canary state.json not found at $canaryStatePath — skipping pin record"
}
