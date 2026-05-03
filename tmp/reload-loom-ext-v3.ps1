# reload-loom-ext-v3.ps1
# Fix: separate log output from return values. Use $script: scope for logging.

. "C:\Users\isaac\.loom\chrome\scripts\stop-window-flash.ps1"

$LOOM_EXT_ID = "fcoeoabgfenejglbffodgkkbkcdhcgfn"
$CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $CHROME)) {
    $CHROME = (Get-Command chrome -ErrorAction SilentlyContinue).Source
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
}
"@ -ErrorAction SilentlyContinue

$LOG = [System.Collections.Generic.List[string]]::new()
function Log { param($msg) $LOG.Add($msg); Write-Host $msg }

$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker

# ---- Step 1: Launch Chrome window for a profile ----
function Launch-ChromeAndGetHwnd {
    param([string]$ProfileDir)

    # Capture existing HWNDs
    $before = @{}
    foreach ($p in (Get-Process chrome -ErrorAction SilentlyContinue)) {
        if ($p.MainWindowHandle -ne [IntPtr]::Zero) {
            $before["$($p.MainWindowHandle)"] = $true
        }
    }

    Log "Launching Chrome profile='$ProfileDir' at x=3000,y=0"
    Start-Process -FilePath $CHROME -ArgumentList @(
        "--new-window",
        "--window-position=3000,0",
        "--window-size=1920,1080",
        "--profile-directory=$ProfileDir"
    )

    # Wait for new window
    $found = [IntPtr]::Zero
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline -and $found -eq [IntPtr]::Zero) {
        Start-Sleep -Milliseconds 500
        foreach ($p in (Get-Process chrome -ErrorAction SilentlyContinue)) {
            if ($p.MainWindowHandle -ne [IntPtr]::Zero -and -not $before.ContainsKey("$($p.MainWindowHandle)")) {
                $found = $p.MainWindowHandle
                Log "New window HWND=$found pid=$($p.Id)"
                # Stop taskbar flash immediately
                Stop-WindowFlash -HWND $found
                Set-NoActivateOnMove -HWND $found
                break
            }
        }
    }
    return $found
}

# ---- Step 2: Navigate to chrome://extensions ----
function Navigate-ToExtensions {
    param([IntPtr]$Hwnd)
    [Win32]::MoveWindow($Hwnd, 3000, 0, 1920, 1080, $true) | Out-Null
    Start-Sleep -Milliseconds 200
    [Win32]::SetForegroundWindow($Hwnd) | Out-Null
    Start-Sleep -Milliseconds 500
    [System.Windows.Forms.SendKeys]::SendWait("^l")
    Start-Sleep -Milliseconds 400
    [System.Windows.Forms.SendKeys]::SendWait("chrome://extensions/")
    Start-Sleep -Milliseconds 200
    [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
    Start-Sleep -Seconds 4
    Log "Navigation sent to chrome://extensions/"
}

# ---- Step 3: Find & click extension Reload (non-toolbar) ----
function Click-ExtensionReload {
    param([IntPtr]$Hwnd)

    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $winCond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty,
        [int]$Hwnd
    )
    $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $winCond)
    if (-not $win) { Log "UIA: window not found"; return $false }

    $btnCond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button
    )
    $buttons = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
    Log "UIA: $($buttons.Count) buttons total"

    # Collect all Reload-named buttons with metadata
    $reloadBtns = [System.Collections.Generic.List[object]]::new()
    foreach ($btn in $buttons) {
        $name = $btn.Current.Name
        if ($name -match "(?i)^reload") {
            $parent = $walker.GetParent($btn)
            $pType  = if ($parent) { $parent.Current.LocalizedControlType } else { "" }
            $cls    = $btn.Current.ClassName
            Log "  Reload candidate: name='$name' class='$cls' parentType='$pType'"
            $reloadBtns.Add([PSCustomObject]@{ Btn=$btn; Name=$name; Class=$cls; ParentType=$pType })
        }
    }
    Log "Reload candidates: $($reloadBtns.Count)"

    # Pick the extension card one: not ReloadButton class, not tool bar parent
    $target = $null
    foreach ($r in $reloadBtns) {
        if ($r.Class -ne "ReloadButton" -and $r.ParentType -ne "tool bar") {
            $target = $r.Btn
            Log "Selected ext-card Reload: name='$($r.Name)'"
            break
        }
    }

    # Fallback: if 2+ candidates, take index 1 (index 0 = toolbar)
    if (-not $target -and $reloadBtns.Count -ge 2) {
        $target = $reloadBtns[1].Btn
        Log "Fallback: using reload[1] name='$($reloadBtns[1].Name)'"
    }

    if (-not $target) {
        Log "ERROR: No extension Reload button found"
        return $false
    }

    try {
        $ip = $target.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
        $ip.Invoke()
        Log "Reload Invoked OK"
        Start-Sleep -Seconds 3
        return $true
    } catch {
        Log "Invoke failed: $_"
        return $false
    }
}

# ---- Step 4: Close window ----
function Close-Window {
    param([IntPtr]$Hwnd)
    [Win32]::PostMessage($Hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    Start-Sleep -Milliseconds 500
}

# ---- Main ----
function Reload-Profile {
    param([string]$ProfileDir, [string]$Label)
    Log ""
    Log "===== $Label ====="
    $hwnd = Launch-ChromeAndGetHwnd -ProfileDir $ProfileDir
    if ($hwnd -eq [IntPtr]::Zero) {
        Log "FAIL: no new Chrome window"
        return "fail_no_window"
    }
    Navigate-ToExtensions -Hwnd $hwnd
    $ok = Click-ExtensionReload -Hwnd $hwnd
    Close-Window -Hwnd $hwnd
    if ($ok) { return "success" } else { return "fail_no_button" }
}

$r1 = Reload-Profile -ProfileDir "Default"   -Label "Default"
Start-Sleep -Seconds 3
$r2 = Reload-Profile -ProfileDir "Profile 1" -Label "Profile 1"

Log ""
Log "===== FINAL RESULTS ====="
Log "default_reload_status:   $r1"
Log "profile_1_reload_status: $r2"
