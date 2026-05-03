#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Install VirtualDrivers/Virtual-Display-Driver (IDD, SignPath-signed) on Windows 11.
    Idempotent — safe to run twice.

.USAGE
    powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\isaac\.loom\canvas\install\install-vdd.ps1

.WHAT IT DOES
    1. Checks if VDD is already installed (via pnputil + Get-PnpDevice)
    2. Downloads the latest signed release from GitHub
    3. Runs the silent installer (MSI or inf-based)
    4. Verifies installation via Get-PnpDevice -Class Display
    5. Prompts for reboot

.NOTES
    After reboot: open Display Settings and verify the virtual monitor appears.
    Set resolution to 1920x1080 @ 60Hz.
    Update C:\Users\isaac\.loom\canvas\state.json: set driver_installed=true
#>

param(
    [switch]$Force,
    [switch]$SkipDownload,
    [string]$InstallerPath = ''
)

$ErrorActionPreference = 'Stop'

Write-Host "[loom-canvas] VDD Install Helper" -ForegroundColor Cyan
Write-Host "[loom-canvas] Date: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
Write-Host ""

# --- Step 1: Check if already installed ---

Write-Host "[1/5] Checking existing VDD installation..." -ForegroundColor Yellow

$existingDriver = pnputil /enum-drivers 2>$null | Select-String -Pattern "VirtualDisplay|IddSample|Virtual Display" -CaseSensitive:$false
$existingDevice = Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match "Virtual|IDD" }

if ($existingDriver -or $existingDevice) {
    if (-not $Force) {
        Write-Host "[loom-canvas] VDD appears already installed:" -ForegroundColor Green
        if ($existingDevice) { $existingDevice | Format-Table FriendlyName, Status, InstanceId }
        Write-Host "Use -Force to reinstall."
        exit 0
    }
    Write-Host "[loom-canvas] -Force specified, proceeding with reinstall." -ForegroundColor Yellow
}
else {
    Write-Host "[loom-canvas] No existing VDD found. Proceeding with fresh install." -ForegroundColor Green
}

# --- Step 2: Download latest release ---

if ($SkipDownload -and $InstallerPath -and (Test-Path $InstallerPath)) {
    Write-Host "[2/5] Using provided installer: $InstallerPath" -ForegroundColor Yellow
}
else {
    Write-Host "[2/5] Fetching latest release info from GitHub..." -ForegroundColor Yellow

    $releasesUrl = 'https://api.github.com/repos/VirtualDrivers/Virtual-Display-Driver/releases/latest'
    try {
        $release = Invoke-RestMethod -Uri $releasesUrl -UseBasicParsing -Headers @{'User-Agent' = 'loom-canvas/0.1'}
    }
    catch {
        Write-Host "[loom-canvas] ERROR: Cannot reach GitHub releases API." -ForegroundColor Red
        Write-Host "Manual alternative: download from https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/latest"
        Write-Host "Then run: .\install-vdd.ps1 -SkipDownload -InstallerPath 'C:\path\to\installer.exe'"
        exit 1
    }

    $tagName = $release.tag_name
    Write-Host "[loom-canvas] Latest release: $tagName"

    # Find the installer asset (prefer .exe or .msi)
    $asset = $release.assets | Where-Object { $_.name -match '\.(exe|msi)$' } | Select-Object -First 1
    if (-not $asset) {
        # Fallback: look for a zip with 'installer' or 'setup' in name
        $asset = $release.assets | Where-Object { $_.name -match 'install|setup|driver' } | Select-Object -First 1
    }
    if (-not $asset) {
        Write-Host "[loom-canvas] ERROR: No installer asset found in release $tagName" -ForegroundColor Red
        Write-Host "Assets available:" ($release.assets | ForEach-Object { $_.name }) -join ', '
        Write-Host "Download manually from: $($release.html_url)"
        exit 1
    }

    $downloadUrl = $asset.browser_download_url
    $fileName = $asset.name
    $InstallerPath = Join-Path $env:TEMP $fileName

    Write-Host "[loom-canvas] Downloading: $fileName ($([Math]::Round($asset.size / 1MB, 1)) MB)"
    Write-Host "  URL: $downloadUrl"
    Write-Host "  Destination: $InstallerPath"

    $progressPref = $ProgressPreference
    $ProgressPreference = 'SilentlyContinue'  # Speeds up Invoke-WebRequest significantly
    try {
        Invoke-WebRequest -Uri $downloadUrl -OutFile $InstallerPath -UseBasicParsing
    }
    finally {
        $ProgressPreference = $progressPref
    }
    Write-Host "[loom-canvas] Download complete." -ForegroundColor Green
}

# --- Step 3: Install ---

Write-Host "[3/5] Running installer..." -ForegroundColor Yellow
Write-Host "  Installer: $InstallerPath"

$ext = [System.IO.Path]::GetExtension($InstallerPath).ToLower()

try {
    if ($ext -eq '.msi') {
        Start-Process -FilePath 'msiexec.exe' -ArgumentList "/i `"$InstallerPath`" /qn /l*v `"$env:TEMP\vdd-install.log`"" -Wait -NoNewWindow
    }
    elseif ($ext -eq '.exe') {
        # Common silent flags; adjust if VDD uses a different installer framework
        Start-Process -FilePath $InstallerPath -ArgumentList '/S', '/silent', '/quiet' -Wait -NoNewWindow
    }
    else {
        Write-Host "[loom-canvas] WARNING: Unknown installer extension '$ext'. Attempting direct execution." -ForegroundColor Yellow
        Start-Process -FilePath $InstallerPath -Wait
    }
    Write-Host "[loom-canvas] Installer exited." -ForegroundColor Green
}
catch {
    Write-Host "[loom-canvas] ERROR during installation: $_" -ForegroundColor Red
    Write-Host "If the installer opened a UAC dialog, you may need to run this script from an admin terminal."
    exit 1
}

# --- Step 4: Verify ---

Write-Host "[4/5] Verifying installation..." -ForegroundColor Yellow
Start-Sleep -Seconds 3  # Give PnP time to register

$newDevice = Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match "Virtual|IDD" }
if ($newDevice) {
    Write-Host "[loom-canvas] VDD INSTALLED SUCCESSFULLY:" -ForegroundColor Green
    $newDevice | Format-Table FriendlyName, Status, InstanceId
}
else {
    Write-Host "[loom-canvas] VDD device not yet visible. It may appear after reboot." -ForegroundColor Yellow
    Write-Host "All display devices currently found:"
    Get-PnpDevice -Class Display | Format-Table FriendlyName, Status
}

# --- Step 5: Update loom-canvas state + reboot prompt ---

Write-Host "[5/5] Post-install steps..." -ForegroundColor Yellow

# Update state.json
$stateFile = 'C:\Users\isaac\.loom\canvas\state.json'
if (Test-Path $stateFile) {
    $state = Get-Content $stateFile | ConvertFrom-Json
    # Add driver_installed flag
    $state | Add-Member -NotePropertyName 'driver_installed' -NotePropertyValue $true -Force
    $state | Add-Member -NotePropertyName 'driver_installed_at' -NotePropertyValue (Get-Date -Format 'yyyy-MM-ddTHH:mm:ssZ') -Force
    $state | ConvertTo-Json -Depth 5 | Set-Content $stateFile -Encoding UTF8
    Write-Host "[loom-canvas] Updated state.json: driver_installed=true"
}

# Log
$logPath = 'C:\Users\isaac\.loom\canvas\install\install-log.txt'
"$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') VDD installed. Tag: $($release.tag_name ?? 'manual'). Device: $($newDevice.FriendlyName ?? 'pending-reboot')" | Out-File -FilePath $logPath -Append -Encoding UTF8

Write-Host ""
Write-Host "=== NEXT STEPS ===" -ForegroundColor Cyan
Write-Host "1. REBOOT REQUIRED for VDD driver to fully initialize."
Write-Host "2. After reboot: open Display Settings and verify 'Virtual Display' or 'IDD' monitor appears."
Write-Host "3. Set resolution to 1920x1080 @ 60Hz on the virtual monitor."
Write-Host "4. Run: node C:\Users\isaac\.loom\canvas\mcp-server\index.mjs"
Write-Host "   Then call loom__canvas__list to confirm the new display is enumerated."
Write-Host ""

$reboot = Read-Host "Reboot now? (y/N)"
if ($reboot -eq 'y' -or $reboot -eq 'Y') {
    Write-Host "[loom-canvas] Rebooting in 10 seconds..." -ForegroundColor Yellow
    Start-Sleep -Seconds 10
    Restart-Computer -Force
}
else {
    Write-Host "[loom-canvas] Skipping reboot. Remember to reboot before using virtual canvases."
}
