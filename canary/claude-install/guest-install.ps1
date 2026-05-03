#Requires -Version 5.1
<#
.SYNOPSIS
    Installs claude CLI inside the loom-canary-win Windows VM guest.
    Run this INSIDE the guest VM (not on the host).

.DESCRIPTION
    - Installs Node.js 20 LTS via winget (or direct MSI if winget unavailable)
    - Installs @anthropic-ai/claude-code globally via npm
    - Creates C:\loom-canary\ work directory
    - Copies vault-subset from shared location (if available via network share)
    - Writes a canary-launch.ps1 that JARVIS host can invoke via VBoxManage guestcontrol

    NOTE: This script must be run as Administrator inside the guest.

.NOTES
    After running: claude should be on PATH inside the guest.
    Host triggers claude via:
      VBoxManage guestcontrol loom-canary-win run --exe "powershell.exe" \
        --username WinDev -- -NonInteractive -File C:\loom-canary\canary-launch.ps1
#>

$ErrorActionPreference = "Stop"

function Write-Step { param([string]$Msg) Write-Host "[guest-install] $Msg" -ForegroundColor Cyan }
function Write-OK   { param([string]$Msg) Write-Host "[guest-install] OK: $Msg" -ForegroundColor Green }
function Write-Fail { param([string]$Msg) Write-Host "[guest-install] FAIL: $Msg" -ForegroundColor Red }

Write-Step "loom-canary guest install starting ..."
Write-Step "Running as: $env:USERNAME on $env:COMPUTERNAME"

# ── 1. Node.js ───────────────────────────────────────────────────────────────
Write-Step "Checking Node.js ..."
$nodePath = Get-Command node -ErrorAction SilentlyContinue
if ($nodePath) {
    $nodeVer = node --version
    Write-OK "Node.js already installed: $nodeVer"
} else {
    Write-Step "Installing Node.js 20 LTS via winget ..."
    try {
        winget install OpenJS.NodeJS.LTS --version 20.19.0 --silent --accept-package-agreements --accept-source-agreements
        Write-OK "Node.js installed via winget"
    } catch {
        Write-Step "winget failed. Downloading Node.js MSI directly ..."
        $nodeMsi = "$env:TEMP\node-v20-x64.msi"
        $nodeUrl = "https://nodejs.org/dist/v20.19.0/node-v20.19.0-x64.msi"
        Invoke-WebRequest -Uri $nodeUrl -OutFile $nodeMsi -UseBasicParsing
        Start-Process msiexec.exe -ArgumentList "/i `"$nodeMsi`" /qn" -Wait
        Write-OK "Node.js installed via MSI"
    }
    # Refresh PATH
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
}

$npmVer = npm --version
Write-OK "npm: $npmVer"

# ── 2. claude CLI ────────────────────────────────────────────────────────────
Write-Step "Installing @anthropic-ai/claude-code globally ..."
npm install -g @anthropic-ai/claude-code
$claudeVer = claude --version 2>$null
Write-OK "claude CLI: $claudeVer"

# ── 3. Work directory ────────────────────────────────────────────────────────
Write-Step "Creating C:\loom-canary work directory ..."
New-Item -ItemType Directory -Force -Path "C:\loom-canary" | Out-Null
New-Item -ItemType Directory -Force -Path "C:\loom-canary\scratch" | Out-Null
New-Item -ItemType Directory -Force -Path "C:\loom-canary\vault-subset" | Out-Null
Write-OK "C:\loom-canary created"

# ── 4. canary-launch.ps1 (invoked by host via VBoxManage guestcontrol) ───────
Write-Step "Writing C:\loom-canary\canary-launch.ps1 ..."
$launchScript = @'
# loom-canary-win guest launch script
# Host invokes via: VBoxManage guestcontrol loom-canary-win run --exe powershell.exe -- -File C:\loom-canary\canary-launch.ps1
Set-Location C:\loom-canary
$env:CLAUDE_CANARY = "1"
$env:LOOM_CANARY_VM = "loom-canary-win"
$ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
Add-Content -Path "C:\loom-canary\scratch\last-run.txt" -Value "last_launch=$ts primitive=virtualbox"
# Launch claude in interactive mode
claude
'@
Set-Content -Path "C:\loom-canary\canary-launch.ps1" -Value $launchScript -Encoding UTF8
Write-OK "canary-launch.ps1 written"

# ── 5. eval warning ──────────────────────────────────────────────────────────
Write-Step ""
Write-Step "================================================"
Write-Step "  EVAL LICENSE REMINDER"
Write-Step "  This VM uses a 90-day Windows evaluation."
Write-Step "  To extend: run 'slmgr /rearm' as admin"
Write-Step "  (up to 3 times = ~360 days before re-download)"
Write-Step "================================================"
Write-Step ""
Write-OK "Guest install complete. claude is ready."
Write-Step "Test: claude --version"
