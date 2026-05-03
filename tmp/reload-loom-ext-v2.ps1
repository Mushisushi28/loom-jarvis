# reload-loom-ext-v2.ps1
# Fix: chrome://extensions URL not loading from CLI. Use SendKeys to address bar instead.
# Also correctly targets extension card Reload, not toolbar Reload.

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
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")]
    public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
}
"@ -ErrorAction SilentlyContinue

function Get-ChromeHwndForNewWindow {
    param([string]$ProfileDir, [int]$WaitSec = 8)

    # Get existing Chrome HWNDs before launch
    $beforeHwnds = @(Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | ForEach-Object { $_.MainWindowHandle })

    # Open new Chrome window at virtual canvas
    $launchArgs = @(
        "--new-window",
        "--window-position=3000,0",
        "--window-size=1920,1080",
        "--profile-directory=$ProfileDir"
    )
    Start-Process -FilePath $CHROME -ArgumentList $launchArgs

    # Wait for new window to appear
    $newHwnd = [IntPtr]::Zero
    $deadline = (Get-Date).AddSeconds($WaitSec)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
        $current = @(Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })
        foreach ($p in $current) {
            if ($beforeHwnds -notcontains $p.MainWindowHandle) {
                $newHwnd = $p.MainWindowHandle
                Write-Output "Found new Chrome window HWND: $newHwnd (pid=$($p.Id))"
                # Stop taskbar flash immediately
                Stop-WindowFlash -HWND $newHwnd
                Set-NoActivateOnMove -HWND $newHwnd
                break
            }
        }
        if ($newHwnd -ne [IntPtr]::Zero) { break }
    }

    return $newHwnd
}

function Navigate-ToExtensions {
    param([IntPtr]$Hwnd)

    # Ensure window is positioned on virtual canvas (x=3000)
    [Win32]::MoveWindow($Hwnd, 3000, 0, 1920, 1080, $true) | Out-Null
    Start-Sleep -Milliseconds 300

    # Bring to foreground for SendKeys
    [Win32]::SetForegroundWindow($Hwnd) | Out-Null
    Start-Sleep -Milliseconds 500

    # Focus address bar with Ctrl+L
    [System.Windows.Forms.SendKeys]::SendWait("^l")
    Start-Sleep -Milliseconds 400

    # Type the URL and press Enter
    [System.Windows.Forms.SendKeys]::SendWait("chrome://extensions/")
    Start-Sleep -Milliseconds 300
    [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")

    # Wait for page to load
    Start-Sleep -Seconds 4
    Write-Output "Navigated to chrome://extensions/"
}

function Find-ExtensionReloadButton {
    param([IntPtr]$Hwnd, [string]$ProfileLabel)

    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $winCond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty,
        [int]$Hwnd
    )
    $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $winCond)

    if ($win -eq $null) {
        Write-Output "UIA: Window element not found"
        return $null
    }

    # Get all buttons and find the one that is NOT in the toolbar
    # The extension card Reload button has parent type != 'tool bar'
    $btnCond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button
    )
    $buttons = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
    Write-Output "UIA: Total buttons found: $($buttons.Count)"

    $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker

    $reloadButtons = @()
    foreach ($btn in $buttons) {
        $name = $btn.Current.Name
        if ($name -match "(?i)^reload") {
            $parent = $walker.GetParent($btn)
            $parentType = if ($parent) { $parent.Current.LocalizedControlType } else { "" }
            $parentName = if ($parent) { $parent.Current.Name } else { "" }
            $class = $btn.Current.ClassName
            Write-Output "  Reload button: name='$name' class='$class' parentType='$parentType' parentName='$parentName'"
            $reloadButtons += $btn
        }
    }

    Write-Output "Total 'Reload' buttons: $($reloadButtons.Count)"

    # The toolbar Reload has class 'ReloadButton' and parent type 'tool bar'
    # The extension card Reload is different
    foreach ($btn in $reloadButtons) {
        $class = $btn.Current.ClassName
        $parent = $walker.GetParent($btn)
        $parentType = if ($parent) { $parent.Current.LocalizedControlType } else { "" }
        if ($class -ne "ReloadButton" -and $parentType -ne "tool bar") {
            Write-Output "Found extension card Reload button (class='$class' parentType='$parentType')"
            return $btn
        }
    }

    # Fallback: if only one non-toolbar reload exists among multiple, take it
    # If there's exactly 2 reloads (toolbar + ext card), take index 1
    if ($reloadButtons.Count -ge 2) {
        Write-Output "Fallback: taking reload button at index 1"
        return $reloadButtons[1]
    }

    Write-Output "No extension card Reload button found"
    return $null
}

function Reload-ExtInProfile {
    param([string]$ProfileDir, [string]$ProfileLabel)

    Write-Output ""
    Write-Output "=== $ProfileLabel ==="

    $hwnd = Get-ChromeHwndForNewWindow -ProfileDir $ProfileDir

    if ($hwnd -eq [IntPtr]::Zero) {
        Write-Output "ERROR: No new Chrome window appeared"
        return "fail_no_window"
    }

    Navigate-ToExtensions -Hwnd $hwnd

    # Check window title to confirm page loaded
    $winTitle = ""
    foreach ($p in Get-Process chrome -ErrorAction SilentlyContinue) {
        if ($p.MainWindowHandle -eq $hwnd) {
            $winTitle = $p.MainWindowTitle
            break
        }
    }
    Write-Output "Window title: '$winTitle'"

    # Try to find extension reload button
    $reloadBtn = Find-ExtensionReloadButton -Hwnd $hwnd -ProfileLabel $ProfileLabel

    $result = "fail_no_button"
    if ($reloadBtn -ne $null) {
        try {
            $invokePattern = $reloadBtn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
            $invokePattern.Invoke()
            Write-Output "Reload invoked for $ProfileLabel"
            $result = "success"
            Start-Sleep -Seconds 2
        } catch {
            Write-Output "ERROR invoking reload: $_"
            $result = "fail_invoke_error"
        }
    } else {
        # Last resort: use keyboard Tab navigation to find and click reload
        Write-Output "Trying keyboard fallback: Ctrl+F to search for reload..."
        # Developer mode toggle is at known position - skip, just try SendKeys approach
        # Focus the page first
        [Win32]::SetForegroundWindow($hwnd) | Out-Null
        Start-Sleep -Milliseconds 300
        # Tab through the page - extension card reload is typically after dev mode toggle
        # Send Tab 3 times and Enter (rough but may work if page is focused)
        # This is brittle, skip for now
        Write-Output "Keyboard fallback skipped (brittle)"
        $result = "fail_no_button"
    }

    # Close window
    [Win32]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    Start-Sleep -Milliseconds 500

    return $result
}

$defaultResult = Reload-ExtInProfile -ProfileDir "Default" -ProfileLabel "Default"

Start-Sleep -Seconds 3

$profile1Result = Reload-ExtInProfile -ProfileDir "Profile 1" -ProfileLabel "Profile 1"

Write-Output ""
Write-Output "=== FINAL SUMMARY ==="
Write-Output "default_reload_status: $defaultResult"
Write-Output "profile_1_reload_status: $profile1Result"
