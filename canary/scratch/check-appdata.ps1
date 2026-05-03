$appdataPath = [System.Environment]::GetFolderPath('ApplicationData')
'APPDATA: ' + $appdataPath | Set-Content 'C:\Users\isaac\.loom\canary\scratch\lc-appdata.txt'
$anthropicPath = Join-Path $appdataPath 'Anthropic'
if (Test-Path $anthropicPath) {
    Get-ChildItem $anthropicPath -Recurse | ForEach-Object { $_.FullName | Add-Content 'C:\Users\isaac\.loom\canary\scratch\lc-appdata.txt' }
} else {
    'Anthropic dir NOT FOUND' | Add-Content 'C:\Users\isaac\.loom\canary\scratch\lc-appdata.txt'
}
# Also check HOME
'HOME: ' + $env:HOME | Add-Content 'C:\Users\isaac\.loom\canary\scratch\lc-appdata.txt'
'USERPROFILE: ' + $env:USERPROFILE | Add-Content 'C:\Users\isaac\.loom\canary\scratch\lc-appdata.txt'
