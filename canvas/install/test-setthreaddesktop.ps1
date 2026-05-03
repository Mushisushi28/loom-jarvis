param([string]$Desktop = "loom-si-final2")

# Test SetThreadDesktop in a fresh PS process
# This script should be the FIRST thing called in a fresh powershell.exe

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class STDTest {
    public const uint GENERIC_ALL = 0x10000000;
    [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    public static extern IntPtr OpenDesktopW(string name, uint flags, bool inherit, uint access);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool CloseDesktop(IntPtr h);
}
"@

$hDesk = [STDTest]::OpenDesktopW($Desktop, 0, $false, [STDTest]::GENERIC_ALL)
$openErr = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
Write-Output "OpenDesktopW: handle=$hDesk err=$openErr"

if ($hDesk -ne [IntPtr]::Zero) {
    $ok = [STDTest]::SetThreadDesktop($hDesk)
    $stdErr = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    Write-Output "SetThreadDesktop: ok=$ok err=$stdErr"
}
