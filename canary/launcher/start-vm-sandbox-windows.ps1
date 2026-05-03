#Requires -Version 5.1
<#
.SYNOPSIS
    loom-canary Windows VM launcher — provisions and launches a Windows 11 guest
    via VirtualBox with the MS WinDev eval OVA.

.DESCRIPTION
    Isolation: Full hardware VM (VirtualBox NAT-only, no shared folders),
    separate Windows disk image, own network stack. Isaac can open the VM
    window to inspect it; JARVIS canary claude runs inside.

    Canvas: VM window placed at x=3000 y=0 (DISPLAY25) matching existing
    canary canvas rect.

    License: MS Windows 11 Dev VM — 90-day eval. Re-arm via `slmgr /rearm`
    inside guest (up to ~3 times). Re-download OVA after eval cycle ends.

.PARAMETER Action
    start     (default) — start VM and place window on canvas
    provision — extract OVA + import into VirtualBox + configure + install claude
    teardown  — shut down and delete VM (irreversible, prompts confirmation)
    status    — print VM state

.PARAMETER VBoxManage
    Path to VBoxManage.exe (auto-detected if not specified)

.EXAMPLE
    .\start-vm-sandbox-windows.ps1
    .\start-vm-sandbox-windows.ps1 -Action provision
    .\start-vm-sandbox-windows.ps1 -Action status
#>

param(
    [ValidateSet("start","provision","teardown","status")]
    [string]$Action = "start",
    [string]$VBoxManage = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# ── Config ───────────────────────────────────────────────────────────────────
$VmName       = "loom-canary-win"
$LoomBase     = "C:\Users\isaac\.loom\canary"
$ScratchDir   = "$LoomBase\scratch"
$LogFile      = "C:\Users\isaac\.loom\loom-core\logs\loom-canary.log"
$VmDiskDir    = "$LoomBase\vm-disk"
$DevVmZip     = "C:\Users\isaac\Downloads\WinDev2407Eval.VirtualBox.zip"
$DevVmExtract = "C:\Users\isaac\Downloads\WinDev2407Eval.VirtualBox"
$VaultSubset  = "$LoomBase\vault-subset"

# Canvas rect matching DISPLAY25 at x=3000,y=0
$CanvasX      = 3000
$CanvasY      = 0
$CanvasW      = 1920
$CanvasH      = 1080

# VBoxManage auto-detect
if (-not $VBoxManage) {
    $candidates = @(
        "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe",
        "C:\Program Files (x86)\Oracle\VirtualBox\VBoxManage.exe"
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { $VBoxManage = $c; break }
    }
    if (-not $VBoxManage) {
        # Try PATH
        $found = Get-Command VBoxManage -ErrorAction SilentlyContinue
        if ($found) { $VBoxManage = $found.Source }
    }
}

# ── Logging ──────────────────────────────────────────────────────────────────
function Write-Log {
    param([string]$Msg, [string]$Level = "INFO")
    $ts   = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $line = "[$ts] [canary-win][$Level] $Msg"
    Write-Host $line
    try { Add-Content -Path $LogFile -Value $line -ErrorAction SilentlyContinue } catch {}
}

function Assert-VBoxManage {
    if (-not $VBoxManage -or -not (Test-Path $VBoxManage)) {
        Write-Log "VBoxManage not found. Install VirtualBox first:" "ERROR"
        Write-Log "  Start-Process -FilePath 'C:\Users\isaac\Downloads\VirtualBox-7.2.8-173730-Win.exe' -ArgumentList '--silent' -Verb RunAs -Wait" "ERROR"
        exit 1
    }
    Write-Log "VBoxManage: $VBoxManage"
}

function Get-VmState {
    try {
        $out = & $VBoxManage showvminfo $VmName --machinereadable 2>&1
        $stateLine = $out | Where-Object { $_ -match "^VMState=" }
        if ($stateLine) { return ($stateLine -replace 'VMState="([^"]+)"','$1') }
        return "unknown"
    } catch {
        return "notfound"
    }
}

function Test-VmExists {
    $list = & $VBoxManage list vms 2>&1
    return ($list -match [regex]::Escape("`"$VmName`""))
}

# ── Win32 window placement helper ────────────────────────────────────────────
$Win32Code = @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class Win32Window {
    [DllImport("user32.dll", SetLastError=true)]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    public static IntPtr FindWindowByPartialTitle(string partialTitle) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((hWnd, lParam) => {
            var sb = new StringBuilder(256);
            GetWindowText(hWnd, sb, 256);
            if (sb.ToString().IndexOf(partialTitle, StringComparison.OrdinalIgnoreCase) >= 0) {
                found = hWnd;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }
}
"@

function Pin-VmWindowToCanvas {
    param([int]$X, [int]$Y, [int]$W, [int]$H, [string]$TitleFragment, [int]$WaitSecs = 15)

    Write-Log "Waiting for VM window '$TitleFragment' to appear (up to ${WaitSecs}s) ..."
    try {
        Add-Type -TypeDefinition $Win32Code -Language CSharp -ErrorAction SilentlyContinue
    } catch {
        Write-Log "WARN: Could not compile Win32 helper. Canvas pin skipped." "WARN"
        return
    }

    $deadline = (Get-Date).AddSeconds($WaitSecs)
    $hwnd = [IntPtr]::Zero
    while ((Get-Date) -lt $deadline -and $hwnd -eq [IntPtr]::Zero) {
        $hwnd = [Win32Window]::FindWindowByPartialTitle($TitleFragment)
        if ($hwnd -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 500 }
    }

    if ($hwnd -ne [IntPtr]::Zero) {
        [Win32Window]::MoveWindow($hwnd, $X, $Y, $W, $H, $true) | Out-Null
        Write-Log "VM window pinned to canvas at x=$X y=$Y ${W}x${H}"
    } else {
        Write-Log "WARN: VM window not found after ${WaitSecs}s. Pin skipped." "WARN"
    }
}

# ── STATUS ───────────────────────────────────────────────────────────────────
if ($Action -eq "status") {
    Assert-VBoxManage
    if (-not (Test-VmExists)) {
        Write-Host "VM '$VmName' does not exist. Run: .\start-vm-sandbox-windows.ps1 -Action provision"
        exit 0
    }
    $state = Get-VmState
    Write-Host "VM: $VmName | State: $state"
    & $VBoxManage showvminfo $VmName | Select-String "Memory|CPU|State|VRAM|Snapshots"
    exit 0
}

# ── PROVISION (one-time setup) ───────────────────────────────────────────────
if ($Action -eq "provision") {
    Assert-VBoxManage
    Write-Log "PROVISION: Setting up $VmName via VirtualBox OVA"

    if (Test-VmExists) {
        Write-Log "ERROR: VM '$VmName' already exists. Teardown first to reprovision." "ERROR"
        exit 1
    }

    # Check OVA zip exists
    if (-not (Test-Path $DevVmZip)) {
        Write-Log "ERROR: Dev VM zip not found at: $DevVmZip" "ERROR"
        Write-Log "Download: Start-BitsTransfer -Source 'https://download.microsoft.com/download/1/4/6/1468925f-d912-4436-8582-4cfdc66e18fc/WinDev2407Eval.VirtualBox.zip' -Destination '$DevVmZip'" "ERROR"
        exit 1
    }

    # Extract zip
    $ovaPath = $null
    if (Test-Path $DevVmExtract) {
        Write-Log "Extract dir exists, scanning for OVA ..."
        $ovaPath = Get-ChildItem $DevVmExtract -Filter "*.ova" -Recurse | Select-Object -First 1 -ExpandProperty FullName
    }

    if (-not $ovaPath) {
        Write-Log "Extracting $DevVmZip -> $DevVmExtract ..."
        New-Item -ItemType Directory -Force -Path $DevVmExtract | Out-Null
        Add-Type -Assembly System.IO.Compression.FileSystem
        [System.IO.Compression.ZipFile]::ExtractToDirectory($DevVmZip, $DevVmExtract)
        $ovaPath = Get-ChildItem $DevVmExtract -Filter "*.ova" -Recurse | Select-Object -First 1 -ExpandProperty FullName
        Write-Log "Extracted OVA: $ovaPath"
    }

    if (-not $ovaPath) {
        Write-Log "ERROR: No .ova file found in $DevVmExtract" "ERROR"
        exit 1
    }

    Write-Log "OVA: $ovaPath"

    # Create VM disk dir
    New-Item -ItemType Directory -Force -Path $VmDiskDir | Out-Null

    # Import OVA
    Write-Log "Importing OVA into VirtualBox as '$VmName' (this takes 5-15 min) ..."
    & $VBoxManage import $ovaPath --vsys 0 --vmname $VmName --basefolder $VmDiskDir
    if ($LASTEXITCODE -ne 0) { Write-Log "ERROR: OVA import failed (exit $LASTEXITCODE)" "ERROR"; exit 1 }
    Write-Log "OVA import complete."

    # Configure VM: NAT network only, 4 GB RAM, 2 CPUs, 128 MB VRAM, GUI display
    Write-Log "Configuring VM resources and network ..."
    & $VBoxManage modifyvm $VmName --memory 4096 --cpus 2 --vram 128
    & $VBoxManage modifyvm $VmName --nic1 nat --nictype1 82540EM
    & $VBoxManage modifyvm $VmName --natdnshostresolver1 on
    # No shared folders — keep isolation
    # Audio off to reduce resource use
    & $VBoxManage modifyvm $VmName --audio none
    # Clipboard and drag-and-drop disabled for isolation
    & $VBoxManage modifyvm $VmName --clipboard disabled --draganddrop disabled
    Write-Log "VM configured: 4GB RAM, 2 CPUs, NAT-only, no shared folders."

    # Write canvas rect file
    $canvasRectPath = "C:\Users\Public\loom-canvas-rect.json"
    $canvasRect = @{
        label  = "loom-virtual-0"
        x      = $CanvasX
        y      = $CanvasY
        width  = $CanvasW
        height = $CanvasH
        device = "\\.\DISPLAY25"
    } | ConvertTo-Json -Compress
    Set-Content -Path $canvasRectPath -Value $canvasRect -Encoding UTF8
    Write-Log "Canvas rect written: x=$CanvasX y=$CanvasY ${CanvasW}x${CanvasH}"

    Write-Log "PROVISION COMPLETE."
    Write-Log ""
    Write-Log "Next steps inside the Windows guest:"
    Write-Log "  1. Boot VM: .\start-vm-sandbox-windows.ps1"
    Write-Log "  2. Inside guest: run C:\loom-canary-setup\install-claude.ps1"
    Write-Log "     (copy it from $LoomBase\claude-install\guest-install.ps1)"
    Write-Log "  3. Eval license note: 90-day. Run 'slmgr /rearm' inside guest to extend."
    Write-Log ""

    # Update state.json
    $statePath = "$LoomBase\state\state.json"
    if (Test-Path $statePath) {
        try {
            $st = Get-Content $statePath -Raw | ConvertFrom-Json
            $st | Add-Member -NotePropertyName "primitive"    -NotePropertyValue "virtualbox"         -Force
            $st | Add-Member -NotePropertyName "vm_mode"      -NotePropertyValue "virtualbox"         -Force
            $st | Add-Member -NotePropertyName "vm_name"      -NotePropertyValue $VmName              -Force
            $st | Add-Member -NotePropertyName "provisioned_at" -NotePropertyValue (Get-Date -Format "o") -Force
            $st | ConvertTo-Json -Depth 10 | Set-Content $statePath -Encoding UTF8
            Write-Log "state.json updated: vm_mode=virtualbox vm_name=$VmName"
        } catch {
            Write-Log "WARN: Could not update state.json: $_" "WARN"
        }
    }
    exit 0
}

# ── TEARDOWN ─────────────────────────────────────────────────────────────────
if ($Action -eq "teardown") {
    Assert-VBoxManage
    $confirm = Read-Host "TEARDOWN will DELETE VM '$VmName' and its disk. Type YES to confirm"
    if ($confirm -ne "YES") { Write-Log "Teardown cancelled."; exit 0 }

    $state = Get-VmState
    if ($state -ne "notfound") {
        if ($state -eq "running") {
            Write-Log "Stopping VM ..."
            & $VBoxManage controlvm $VmName poweroff
            Start-Sleep -Seconds 5
        }
        Write-Log "Unregistering and deleting VM '$VmName' ..."
        & $VBoxManage unregistervm $VmName --delete
        Write-Log "VM deleted."
    } else {
        Write-Log "VM '$VmName' not found."
    }

    if (Test-Path $VmDiskDir) {
        Remove-Item $VmDiskDir -Recurse -Force
        Write-Log "Removed $VmDiskDir"
    }
    exit 0
}

# ── START (default) ──────────────────────────────────────────────────────────
Assert-VBoxManage

if (-not (Test-VmExists)) {
    Write-Log "ERROR: VM '$VmName' not found. Run provision first:" "ERROR"
    Write-Log "  .\start-vm-sandbox-windows.ps1 -Action provision" "ERROR"
    exit 1
}

$state = Get-VmState
Write-Log "VM '$VmName' current state: $state"

# Write canvas rect
$canvasRectPath = "C:\Users\Public\loom-canvas-rect.json"
$canvasRect = @{
    label  = "loom-virtual-0"
    x      = $CanvasX
    y      = $CanvasY
    width  = $CanvasW
    height = $CanvasH
    device = "\\.\DISPLAY25"
} | ConvertTo-Json -Compress
Set-Content -Path $canvasRectPath -Value $canvasRect -Encoding UTF8
Write-Log "Canvas rect written."

if ($state -eq "running") {
    Write-Log "VM already running. Pinning window to canvas ..."
    Pin-VmWindowToCanvas -X $CanvasX -Y $CanvasY -W $CanvasW -H $CanvasH -TitleFragment $VmName
    exit 0
}

# Start VM in GUI mode (Isaac may want to look at it)
Write-Log "Starting VM '$VmName' in GUI mode ..."
& $VBoxManage startvm $VmName --type gui
if ($LASTEXITCODE -ne 0) {
    Write-Log "ERROR: startvm failed (exit $LASTEXITCODE)" "ERROR"
    exit 1
}

Write-Log "VM starting. Waiting for VirtualBox GUI window ..."
# Give VirtualBox a moment to open the window
Start-Sleep -Seconds 5
Pin-VmWindowToCanvas -X $CanvasX -Y $CanvasY -W $CanvasW -H $CanvasH -TitleFragment $VmName -WaitSecs 30

# Update scratch + state
$ts    = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
$tsISO = Get-Date -Format "o"
Set-Content -Path "$ScratchDir\last-run.txt" -Value "last_launch=$ts primitive=virtualbox vm=$VmName pinned_canvas=virtual-0"
Write-Log "Session launched. scratch/last-run.txt updated."

$statePath = "$LoomBase\state\state.json"
if (Test-Path $statePath) {
    try {
        $st = Get-Content $statePath -Raw | ConvertFrom-Json
        $st | Add-Member -NotePropertyName "last_launch"    -NotePropertyValue $tsISO       -Force
        $st | Add-Member -NotePropertyName "pinned_canvas"  -NotePropertyValue "virtual-0"  -Force
        $st | Add-Member -NotePropertyName "vm_mode"        -NotePropertyValue "virtualbox"  -Force
        $st | ConvertTo-Json -Depth 10 | Set-Content $statePath -Encoding UTF8
        Write-Log "state.json updated: last_launch=$tsISO"
    } catch {
        Write-Log "WARN: Could not update state.json: $_" "WARN"
    }
}

Write-Log "Done. VM '$VmName' running. Window pinned to DISPLAY25 at x=$CanvasX y=$CanvasY."
