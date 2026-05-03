$logPath = "C:\Users\isaac\.loom\canvas\install\pnputil-add-device.log"
function Log($msg) { $line = "[$(Get-Date -Format 'HH:mm:ss')] $msg"; Write-Host $line; $line | Add-Content $logPath }

Log "Removing duplicate ROOT\MTTVDD\0001..."
$result = pnputil /remove-device "ROOT\MTTVDD\0001" 2>&1
Log "pnputil output: $result"
Log "Done."
