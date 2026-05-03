$canaryPrefix = "C:\Users\LoomCanary\.npm-canary"
Write-Host "Canary prefix contents:"
Get-ChildItem $canaryPrefix -Recurse -Filter "claude*" | Select-Object FullName, Length
$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
# Also check if maybe claude runs from nodejs path
Write-Host "nodejs bin contents:"
Get-ChildItem "C:\Program Files\nodejs" -Filter "claude*" -ErrorAction SilentlyContinue
