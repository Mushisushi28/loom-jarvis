Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$wins = $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)

# Find the Profile 1 window at ~X=3788
$targetWin = $null
foreach ($w in $wins) {
    $b = $w.Current.BoundingRectangle
    if ($b.X -ge 3780 -and $b.X -le 3810) {
        $targetWin = $w
        Write-Host "Target window: '$($w.Current.Name)' X=$($b.X)"
        break
    }
}

if (-not $targetWin) {
    # Fallback: look for extensions page by title
    foreach ($w in $wins) {
        $b = $w.Current.BoundingRectangle
        $name = $w.Current.Name
        if ($b.X -ge 3000 -and $b.X -lt 99999) {
            Write-Host "Virtual canvas window: '$name' X=$($b.X)"
            if (-not $targetWin) { $targetWin = $w }
        }
    }
}

if (-not $targetWin) { Write-Host "ERROR: no target window"; exit 1 }

$buttonCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$buttons = $targetWin.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCond)

$reloadBtns = @()
foreach ($btn in $buttons) {
    if ($btn.Current.Name -eq 'Reload') {
        $reloadBtns += $btn
        Write-Host "Reload button at: $($btn.Current.BoundingRectangle)"
    }
}

Write-Host "Total Reload buttons: $($reloadBtns.Count)"

# The extension card Reload is the LAST one (not the browser reload in toolbar)
# Browser reload is near top (Y ~= 60-80), extension reload is lower in page
$extReload = $null
foreach ($btn in $reloadBtns) {
    $y = $btn.Current.BoundingRectangle.Y
    Write-Host "  Reload Y=$y"
    if ($y -gt 200) {
        $extReload = $btn
        Write-Host "  -> This is the extension Reload (Y > 200)"
    }
}

if (-not $extReload -and $reloadBtns.Count -ge 2) {
    # Use second reload button
    $extReload = $reloadBtns[1]
    Write-Host "Using second Reload button (index 1)"
}

if ($extReload) {
    Write-Host "Invoking extension Reload..."
    $invokePattern = $extReload.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $invokePattern.Invoke()
    Write-Host "Extension Reload invoked!"
} else {
    Write-Host "Extension Reload button not found"
    exit 1
}
