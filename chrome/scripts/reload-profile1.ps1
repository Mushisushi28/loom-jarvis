. "$PSScriptRoot\stop-window-flash.ps1"

$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$extId = 'epldcfmkebkhdpkkmhohipdhkcgojhfa'
$argList = @(
    '--profile-directory=Profile 1',
    '--new-window',
    '--window-position=3000,0',
    '--window-size=1920,1080',
    "chrome://extensions/?id=$extId"
)
$proc = Start-Process -FilePath $chrome -ArgumentList $argList -PassThru
Write-Host "Launched pid=$($proc.Id)"
Start-Sleep -Seconds 6

# Stop taskbar flash after window spawns
if ($proc -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
    Stop-WindowFlash -HWND $proc.MainWindowHandle
    Set-NoActivateOnMove -HWND $proc.MainWindowHandle
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$wins = $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
Write-Host "Chrome windows: $($wins.Count)"
foreach ($w in $wins) {
    $b = $w.Current.BoundingRectangle
    Write-Host "  '$($w.Current.Name)' X=$($b.X) Y=$($b.Y) W=$($b.Width) H=$($b.Height)"
}
