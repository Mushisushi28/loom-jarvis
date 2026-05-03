$ErrorActionPreference = "Stop"

$taskName = "LoomProxyWatchdog"
$rootDir = "C:\Users\isaac\.claude\multi-provider"
$scriptPath = Join-Path $rootDir "proxy-watchdog-v2.mjs"
$nodeExe = (Get-Command node.exe -ErrorAction Stop).Source
$userId = if ($env:USERDOMAIN) { "$($env:USERDOMAIN)\$($env:USERNAME)" } else { $env:USERNAME }
$xmlPath = Join-Path $env:TEMP "LoomProxyWatchdog.xml"

$taskXml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>$userId</Author>
    <Description>Bulletproof Loom proxy watchdog</Description>
  </RegistrationInfo>
  <Triggers>
    <BootTrigger>
      <Enabled>true</Enabled>
    </BootTrigger>
    <LogonTrigger>
      <Enabled>true</Enabled>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>$userId</UserId>
      <LogonType>S4U</LogonType>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <DisallowStartOnRemoteAppSession>false</DisallowStartOnRemoteAppSession>
    <UseUnifiedSchedulingEngine>true</UseUnifiedSchedulingEngine>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>99</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>$nodeExe</Command>
      <Arguments>"$scriptPath"</Arguments>
      <WorkingDirectory>$rootDir</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"@

$taskXml | Out-File -FilePath $xmlPath -Encoding Unicode -Force

cmd.exe /c "schtasks /Delete /TN `"$taskName`" /F" | Out-Null
cmd.exe /c "schtasks /Create /TN `"$taskName`" /XML `"$xmlPath`" /F" | Out-Null
cmd.exe /c "schtasks /Run /TN `"$taskName`"" | Out-Null

cmd.exe /c "schtasks /Query /TN `"$taskName`" /FO LIST /V"
