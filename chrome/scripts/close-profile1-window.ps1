Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$wins = $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)

foreach ($w in $wins) {
    $b = $w.Current.BoundingRectangle
    $name = $w.Current.Name
    # Close the extensions window at ~X=3788 (Profile 1 reload window)
    if ($b.X -ge 3780 -and $b.X -le 3810) {
        Write-Host "Closing window: '$name' X=$($b.X)"
        $btnCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'Close')
        $closeBtn = $w.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
        if ($closeBtn) {
            $ip = $closeBtn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
            $ip.Invoke()
            Write-Host "Closed"
        } else {
            Write-Host "Close button not found"
        }
    }
}
