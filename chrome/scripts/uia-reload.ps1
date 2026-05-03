Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$wins = $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)

# Find the window at ~X=3788 (the newly opened Profile 1 window)
$targetWin = $null
foreach ($w in $wins) {
    $b = $w.Current.BoundingRectangle
    # Look for window at around X=3788 (Profile 1 window we just opened)
    if ($b.X -ge 3780 -and $b.X -le 3800) {
        $targetWin = $w
        Write-Host "Target window found: '$($w.Current.Name)' X=$($b.X)"
        break
    }
}

if (-not $targetWin) {
    Write-Host "Target window not found, trying all virtual canvas windows"
    foreach ($w in $wins) {
        $b = $w.Current.BoundingRectangle
        if ($b.X -ge 3000 -and $b.X -lt 99999) {
            Write-Host "  Candidate: '$($w.Current.Name)' X=$($b.X)"
        }
    }
    exit 1
}

# Focus window
$targetWin.SetFocus()
Start-Sleep -Milliseconds 500

# Search for buttons named "Reload" within this window
$buttonCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$buttons = $targetWin.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCond)
Write-Host "Found $($buttons.Count) buttons in window"

$reloadBtn = $null
foreach ($btn in $buttons) {
    $name = $btn.Current.Name
    Write-Host "  Button: '$name'"
    if ($name -match 'Reload') {
        $reloadBtn = $btn
        Write-Host "  -> RELOAD BUTTON FOUND: '$name'"
    }
}

if ($reloadBtn) {
    Write-Host "Invoking Reload button..."
    $invokePattern = $reloadBtn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $invokePattern.Invoke()
    Write-Host "Reload invoked!"
} else {
    Write-Host "Reload button NOT found"
    # Try text-based search
    $allElems = $targetWin.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    Write-Host "Total elements: $($allElems.Count)"
    foreach ($el in $allElems) {
        $name = $el.Current.Name
        if ($name -match 'Reload' -or $name -match 'reload') {
            Write-Host "  Element with Reload: '$name' type=$($el.Current.ControlType.ProgrammaticName)"
        }
    }
}
