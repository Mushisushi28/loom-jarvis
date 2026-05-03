$anthropicPath = "$env:APPDATA\Anthropic"
"ANTHROPIC_PATH: $anthropicPath" | Out-File "C:\Users\isaac\.loom\canary\scratch\appdata-check.txt" -Encoding UTF8
if (Test-Path $anthropicPath) {
    Get-ChildItem $anthropicPath -Recurse | Select-Object FullName, Length | Add-Content "C:\Users\isaac\.loom\canary\scratch\appdata-check.txt"
} else {
    "NOT FOUND" | Add-Content "C:\Users\isaac\.loom\canary\scratch\appdata-check.txt"
}
