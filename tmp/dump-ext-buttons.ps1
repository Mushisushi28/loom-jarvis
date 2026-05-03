# dump-ext-buttons.ps1 - diagnostic: dump all buttons on chrome://extensions page

. "C:\Users\isaac\.loom\chrome\scripts\stop-window-flash.ps1"

$LOOM_EXT_ID = "fcoeoabgfenejglbffodgkkbkcdhcgfn"
$CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $CHROME)) {
    $CHROME = (Get-Command chrome -ErrorAction SilentlyContinue).Source
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$url = "chrome://extensions/?id=$LOOM_EXT_ID"
$args = @(
    "--new-window",
    "--window-position=3000,0",
    "--window-size=1920,1080",
    "--profile-directory=Default",
    $url
)

Write-Output "Launching Chrome..."
$proc = Start-Process -FilePath $CHROME -ArgumentList $args -PassThru
Start-Sleep -Seconds 5

# Stop taskbar flash
if ($proc -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
    Stop-WindowFlash -HWND $proc.MainWindowHandle
    Set-NoActivateOnMove -HWND $proc.MainWindowHandle
}

# Find window
$hwnd = [IntPtr]::Zero
foreach ($p in (Get-Process chrome -ErrorAction SilentlyContinue)) {
    if ($p.MainWindowHandle -ne [IntPtr]::Zero) {
        $hwnd = $p.MainWindowHandle
    }
}
Write-Output "HWND: $hwnd"

$root = [System.Windows.Automation.AutomationElement]::RootElement
$winCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty,
    [int]$hwnd
)
$win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $winCond)

if ($win -eq $null) {
    Write-Output "Window not found"
    exit
}

$btnCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
)
$buttons = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
Write-Output "Total buttons: $($buttons.Count)"
Write-Output ""

$i = 0
foreach ($btn in $buttons) {
    $name = $btn.Current.Name
    $aid = $btn.Current.AutomationId
    $cls = $btn.Current.ClassName

    # Get parent chain (2 levels)
    $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
    $p1 = $walker.GetParent($btn)
    $p1Name = if ($p1) { $p1.Current.Name } else { "" }
    $p1Type = if ($p1) { $p1.Current.LocalizedControlType } else { "" }
    $p2 = if ($p1) { $walker.GetParent($p1) } else { $null }
    $p2Name = if ($p2) { $p2.Current.Name } else { "" }

    Write-Output "[$i] Name='$name' AutomationId='$aid' Class='$cls'"
    Write-Output "     Parent: name='$p1Name' type='$p1Type'"
    Write-Output "     Grandparent: name='$p2Name'"
    $i++
}

# Close
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinAPI2 {
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@ -ErrorAction SilentlyContinue
[WinAPI2]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
