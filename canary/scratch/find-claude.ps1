$locations = @(
    'C:\Users\LoomCanary\.npm-canary\bin\claude.cmd',
    'C:\Users\LoomCanary\.npm-canary\claude.cmd',
    'C:\Users\LoomCanary\.npm-canary\node_modules\.bin\claude.cmd'
)
foreach ($loc in $locations) {
    $exists = Test-Path $loc -ErrorAction SilentlyContinue
    ($loc + ': ' + $exists) | Add-Content 'C:\Users\isaac\.loom\canary\scratch\claude-find.txt'
}
# Also find it
Get-ChildItem 'C:\Users\LoomCanary\.npm-canary' -Filter 'claude.cmd' -Recurse -ErrorAction SilentlyContinue | 
    ForEach-Object { $_.FullName | Add-Content 'C:\Users\isaac\.loom\canary\scratch\claude-find.txt' }
