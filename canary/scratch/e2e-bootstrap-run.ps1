# End-to-end bootstrap run as LoomCanary
# 1. Copy credentials from isaac to LoomCanary .claude dir
$isaacCred = Get-Content 'C:\Users\isaac\.claude\.credentials.json' -Raw | ConvertFrom-Json
$token = $isaacCred.claudeAiOauth.accessToken

# Set env var for auth
$env:CLAUDE_CODE_OAUTH_TOKEN = $token

# Run the bootstrap script
$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
& powershell.exe -ExecutionPolicy Bypass -File 'C:\Users\isaac\.loom\canary\bootstrap\install-canary.ps1'
