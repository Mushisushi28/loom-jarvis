"USERPROFILE=" + $env:USERPROFILE | Out-File "C:\Users\isaac\.loom\canary\scratch\lc-env.txt" -Encoding UTF8
"APPDATA=" + $env:APPDATA | Add-Content "C:\Users\isaac\.loom\canary\scratch\lc-env.txt"
"USERNAME=" + $env:USERNAME | Add-Content "C:\Users\isaac\.loom\canary\scratch\lc-env.txt"
$claudeDir = "$env:USERPROFILE\.claude"
"CLAUDE_DIR=" + $claudeDir | Add-Content "C:\Users\isaac\.loom\canary\scratch\lc-env.txt"
if (Test-Path "$claudeDir\.credentials.json") {
    "CREDS_EXISTS=true" | Add-Content "C:\Users\isaac\.loom\canary\scratch\lc-env.txt"
    (Get-Item "$claudeDir\.credentials.json").Length.ToString() + " bytes" | Add-Content "C:\Users\isaac\.loom\canary\scratch\lc-env.txt"
} else {
    "CREDS_EXISTS=false" | Add-Content "C:\Users\isaac\.loom\canary\scratch\lc-env.txt"
}
