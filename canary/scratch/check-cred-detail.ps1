try {
    $credPath = "C:\Users\LoomCanary\.claude\.credentials.json"
    if (Test-Path $credPath) {
        $content = Get-Content $credPath -Raw
        $cred = $content | ConvertFrom-Json
        # Show structure without full tokens
        $at = $cred.claudeAiOauth.accessToken
        Write-Host "accessToken prefix: $($at.Substring(0, [Math]::Min(30, $at.Length)))..."
        Write-Host "expiresAt: $($cred.claudeAiOauth.expiresAt)"
        $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        Write-Host "nowMs: $nowMs"
        Write-Host "token_valid: $($cred.claudeAiOauth.expiresAt -gt $nowMs)"
        Write-Host "subscriptionType: $($cred.claudeAiOauth.subscriptionType)"
        # Check file perms
        $acl = Get-Acl $credPath
        $acl.Access | ForEach-Object { Write-Host "ACL: $($_.IdentityReference) $($_.FileSystemRights)" }
    } else {
        Write-Host 'NOT_FOUND'
    }
} catch {
    Write-Host "ERR: $_"
}
