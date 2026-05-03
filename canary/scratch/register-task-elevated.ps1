$taskName = 'LoomCanaryBootstrapP1'
$pw = 'Lc!9KGS3RfMxM4FHeU6vp43^'
$scriptPath = 'C:\Users\isaac\.loom\canary\scratch\bootstrap-phase1.ps1'

# Remove old
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue

$action = New-ScheduledTaskAction `
    -Execute 'powershell.exe' `
    -Argument "-ExecutionPolicy Bypass -NonInteractive -File `"$scriptPath`""

$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddSeconds(3)

$settings = New-ScheduledTaskSettingsSet `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10) `
    -StartWhenAvailable

$principal = New-ScheduledTaskPrincipal -UserId 'ISAAC\LoomCanary' -LogonType Password -RunLevel Highest

Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Principal $principal `
    -Password $pw `
    -Force | Out-Null

Write-Host "Task registered as LoomCanary"
Start-Sleep -Seconds 2
$info = Get-ScheduledTaskInfo -TaskName $taskName
Write-Host "Last result: $($info.LastTaskResult)"

# Manually run it now
Start-ScheduledTask -TaskName $taskName
Write-Host "Task started"
Set-Content -Path 'C:\Users\isaac\.loom\canary\scratch\task-register-result.txt' -Value "REGISTERED_AND_STARTED: $(Get-Date)"
