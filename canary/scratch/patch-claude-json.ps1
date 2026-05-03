$lcJson = Get-Content 'C:\Users\LoomCanary\.claude.json' -Raw | ConvertFrom-Json
$oauthData = '{"accountUuid":"079dd5ea-0d95-4c81-b9eb-b1f3c26da862","emailAddress":"dobsonheadlights@gmail.com","organizationUuid":"b732b21b-7738-4e37-944b-60b2e3b8b06a","hasExtraUsageEnabled":true,"billingType":"stripe_subscription","accountCreatedAt":"2026-01-27T00:07:47.788327Z","subscriptionCreatedAt":"2026-03-13T02:44:43.327884Z","ccOnboardingFlags":{},"claudeCodeTrialEndsAt":null,"claudeCodeTrialDurationDays":null,"displayName":"Isaac","organizationRole":"admin","workspaceRole":null,"organizationName":"dobsonheadlights@gmail.com\u0027s Organization"}' | ConvertFrom-Json
$lcJson | Add-Member -MemberType NoteProperty -Name 'oauthAccount' -Value $oauthData -Force
$lcJson.userID = '79311472953eaba35177e116bdb61fc3bbb45574fb11e58df20f2c5355b1a6bd'
$lcJson | ConvertTo-Json -Depth 10 | Set-Content 'C:\Users\LoomCanary\.claude.json' -Encoding UTF8
Write-Host 'Patched successfully'
Get-Content 'C:\Users\LoomCanary\.claude.json' | Out-File 'C:\Users\isaac\.loom\canary\scratch\lc-claude-json-patched.txt'
