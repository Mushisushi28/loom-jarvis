# reload-loom-ext.ps1
# Reloads the Loom extension in both Default and "Profile 1" Chrome profiles
# Opens windows at x=3000,y=0 (virtual canvas DISPLAY25) so they don't appear on real monitors

. "C:\Users\isaac\.loom\chrome\scripts\stop-window-flash.ps1"

$LOOM_EXT_ID = "fcoeoabgfenejglbffodgkkbkcdhcgfn"
$CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"

# Find Chrome exe
if (-not (Test-Path $CHROME)) {
    $CHROME = (Get-Command chrome -ErrorAction SilentlyContinue).Source
}
if (-not $CHROME) {
    Write-Output "ERROR: chrome.exe not found"
    exit 1
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Reload-ExtInProfile {
    param(
        [string]$ProfileDir,
        [string]$ProfileLabel
    )

    Write-Output "=== Processing $ProfileLabel ==="

    # Launch Chrome window at virtual canvas position
    $url = "chrome://extensions/?id=$LOOM_EXT_ID"
    $args = @(
        "--new-window",
        "--window-position=3000,0",
        "--window-size=1920,1080",
        "--profile-directory=$ProfileDir",
        $url
    )

    Write-Output "Launching Chrome for $ProfileLabel..."
    $proc = Start-Process -FilePath $CHROME -ArgumentList $args -PassThru

    # Wait for Chrome window to render
    Start-Sleep -Seconds 4

    # Stop taskbar flash on newly spawned window
    if ($proc -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
        Stop-WindowFlash -HWND $proc.MainWindowHandle
        Set-NoActivateOnMove -HWND $proc.MainWindowHandle
    }

    # Find the window by looking for chrome process windows with "Extensions" in title
    $hwnd = $null
    $timeout = 15
    $elapsed = 0
    while ($elapsed -lt $timeout) {
        $chromeProcs = Get-Process chrome -ErrorAction SilentlyContinue
        foreach ($p in $chromeProcs) {
            if ($p.MainWindowTitle -match "Extensions|Chrome") {
                # Check if window is at our virtual canvas position
                $hwnd = $p.MainWindowHandle
                if ($hwnd -ne [IntPtr]::Zero) {
                    break
                }
            }
        }
        if ($hwnd -ne [IntPtr]::Zero) { break }
        Start-Sleep -Seconds 1
        $elapsed++
    }

    if ($hwnd -eq [IntPtr]::Zero) {
        Write-Output "WARNING: Could not find Chrome window HWND for $ProfileLabel"
        # Try to find any new chrome window
        $chromeProcs = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero }
        if ($chromeProcs) {
            $hwnd = ($chromeProcs | Select-Object -Last 1).MainWindowHandle
            Write-Output "Using fallback HWND: $hwnd"
        }
    }

    Write-Output "Using HWND: $hwnd"

    # Use UIA to find the Reload button
    $reloadClicked = $false
    try {
        $root = [System.Windows.Automation.AutomationElement]::RootElement

        # Find window by HWND
        $winCond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty,
            [int]$hwnd
        )
        $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $winCond)

        if ($win -eq $null) {
            Write-Output "UIA: window element not found by HWND, trying by name..."
            $nameCond = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::NameProperty,
                "Extensions - Google Chrome"
            )
            $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $nameCond)
        }

        if ($win -ne $null) {
            Write-Output "UIA: Found window element"
            # Look for the Reload button - it may have name "Reload extension" or similar
            $btnCond = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                [System.Windows.Automation.ControlType]::Button
            )
            $buttons = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
            Write-Output "UIA: Found $($buttons.Count) buttons"

            foreach ($btn in $buttons) {
                $name = $btn.Current.Name
                Write-Output "  Button: '$name'"
                if ($name -match "(?i)reload") {
                    Write-Output "UIA: Clicking reload button: '$name'"
                    $invokePattern = $btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
                    $invokePattern.Invoke()
                    $reloadClicked = $true
                    Write-Output "UIA: Reload invoked for $ProfileLabel"
                    Start-Sleep -Seconds 2
                    break
                }
            }

            if (-not $reloadClicked) {
                Write-Output "UIA: Reload button not found by name. Trying AutomationId..."
                $allDesc = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants,
                    [System.Windows.Automation.Condition]::TrueCondition)
                foreach ($elem in $allDesc) {
                    $aid = $elem.Current.AutomationId
                    $name = $elem.Current.Name
                    if ($aid -match "(?i)reload" -or $name -match "(?i)reload extension") {
                        Write-Output "  Found reload elem: name='$name' aid='$aid' type=$($elem.Current.ControlType.ProgrammaticName)"
                        try {
                            $invokePattern = $elem.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
                            $invokePattern.Invoke()
                            $reloadClicked = $true
                            Write-Output "UIA: Reload invoked via AutomationId for $ProfileLabel"
                            Start-Sleep -Seconds 2
                            break
                        } catch {
                            Write-Output "  Could not invoke: $_"
                        }
                    }
                }
            }
        } else {
            Write-Output "UIA: Could not find window element"
        }
    } catch {
        Write-Output "UIA error: $_"
    }

    # Close the window
    if ($hwnd -ne [IntPtr]::Zero) {
        # Send WM_CLOSE to the window
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinAPI {
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@ -ErrorAction SilentlyContinue
        [WinAPI]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
        Write-Output "Sent WM_CLOSE to window"
    }
    Start-Sleep -Seconds 1

    if ($reloadClicked) {
        Write-Output "RESULT: $ProfileLabel reload SUCCESS"
        return "success"
    } else {
        Write-Output "RESULT: $ProfileLabel reload FAILED - button not found"
        return "fail_no_button"
    }
}

# Process Default profile
$defaultResult = Reload-ExtInProfile -ProfileDir "Default" -ProfileLabel "Default"

# Brief pause between profiles
Start-Sleep -Seconds 3

# Process Profile 1
$profile1Result = Reload-ExtInProfile -ProfileDir "Profile 1" -ProfileLabel "Profile 1"

Write-Output ""
Write-Output "=== SUMMARY ==="
Write-Output "default_reload_status: $defaultResult"
Write-Output "profile_1_reload_status: $profile1Result"
