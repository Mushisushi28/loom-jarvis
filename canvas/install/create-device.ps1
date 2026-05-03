$logPath = "C:\Users\isaac\.loom\canvas\install\pnputil-add-device.log"
function Log($msg) {
    $line = "[$(Get-Date -Format 'HH:mm:ss')] $msg"
    Write-Host $line
    $line | Add-Content -Path $logPath
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]'Administrator')
Log "create-device.ps1 starting (elevated=$isAdmin)"

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public class SetupApi2 {
    public const uint DIF_REGISTERDEVICE = 0x19;
    public const uint DIF_INSTALLDEVICE = 0x02;
    public const uint DICD_GENERATE_ID = 0x0001;
    public const uint SPDRP_HARDWAREID = 0x00000001;

    [StructLayout(LayoutKind.Sequential)]
    public struct SP_DEVINFO_DATA {
        public uint cbSize;
        public Guid ClassGuid;
        public uint DevInst;
        public IntPtr Reserved;
    }

    [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)]
    public static extern IntPtr SetupDiCreateDeviceInfoList(ref Guid ClassGuid, IntPtr hwndParent);

    [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)]
    public static extern bool SetupDiCreateDeviceInfo(
        IntPtr DeviceInfoSet,
        string DeviceName,
        ref Guid ClassGuid,
        string DeviceDescription,
        IntPtr hwndParent,
        uint CreationFlags,
        ref SP_DEVINFO_DATA DeviceInfoData);

    [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)]
    public static extern bool SetupDiSetDeviceRegistryProperty(
        IntPtr DeviceInfoSet,
        ref SP_DEVINFO_DATA DeviceInfoData,
        uint Property,
        byte[] PropertyBuffer,
        uint PropertyBufferSize);

    [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)]
    public static extern bool SetupDiCallClassInstaller(
        uint InstallFunction,
        IntPtr DeviceInfoSet,
        ref SP_DEVINFO_DATA DeviceInfoData);

    [DllImport("setupapi.dll", CharSet=CharSet.Auto, SetLastError=true)]
    public static extern bool SetupDiDestroyDeviceInfoList(IntPtr DeviceInfoSet);
}
"@

$DisplayClassGuid = [Guid]"{4D36E968-E325-11CE-BFC1-08002BE10318}"
$hwId = "Root\MttVDD"

Log "Creating device info list for Display class..."
$devInfoSet = [SetupApi2]::SetupDiCreateDeviceInfoList([ref]$DisplayClassGuid, [IntPtr]::Zero)
if ($devInfoSet -eq [IntPtr](-1)) {
    Log "ERROR: SetupDiCreateDeviceInfoList failed, LastError=$([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
    exit 1
}

$devInfoData = New-Object SetupApi2+SP_DEVINFO_DATA
$devInfoData.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($devInfoData)

Log "Calling SetupDiCreateDeviceInfo (DICD_GENERATE_ID)..."
$ok = [SetupApi2]::SetupDiCreateDeviceInfo(
    $devInfoSet,
    "MttVDD",
    [ref]$DisplayClassGuid,
    "Virtual Display Driver",
    [IntPtr]::Zero,
    [SetupApi2]::DICD_GENERATE_ID,
    [ref]$devInfoData)

if (-not $ok) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    Log "ERROR: SetupDiCreateDeviceInfo failed, LastError=$err (0x$("{0:X}" -f $err))"
    [SetupApi2]::SetupDiDestroyDeviceInfoList($devInfoSet) | Out-Null
    exit 1
}
Log "SetupDiCreateDeviceInfo: OK"

Log "Setting HardwareID registry property to 'Root\MttVDD'..."
$hwIdBytes = [Text.Encoding]::Unicode.GetBytes($hwId + "`0`0")
$ok2 = [SetupApi2]::SetupDiSetDeviceRegistryProperty(
    $devInfoSet,
    [ref]$devInfoData,
    [SetupApi2]::SPDRP_HARDWAREID,
    $hwIdBytes,
    [uint32]$hwIdBytes.Length)

if (-not $ok2) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    Log "ERROR: SetupDiSetDeviceRegistryProperty failed, LastError=$err (0x$("{0:X}" -f $err))"
    [SetupApi2]::SetupDiDestroyDeviceInfoList($devInfoSet) | Out-Null
    exit 1
}
Log "SetDeviceRegistryProperty HwID: OK"

Log "Calling DIF_REGISTERDEVICE..."
$ok3 = [SetupApi2]::SetupDiCallClassInstaller([SetupApi2]::DIF_REGISTERDEVICE, $devInfoSet, [ref]$devInfoData)
if (-not $ok3) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    Log "ERROR: DIF_REGISTERDEVICE failed, LastError=$err (0x$("{0:X}" -f $err))"
    [SetupApi2]::SetupDiDestroyDeviceInfoList($devInfoSet) | Out-Null
    exit 1
}
Log "DIF_REGISTERDEVICE: OK"

Log "Calling DIF_INSTALLDEVICE (matches oem347.inf)..."
$ok4 = [SetupApi2]::SetupDiCallClassInstaller([SetupApi2]::DIF_INSTALLDEVICE, $devInfoSet, [ref]$devInfoData)
if (-not $ok4) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    Log "WARN: DIF_INSTALLDEVICE returned false (err=$err / 0x$("{0:X}" -f $err))"
} else {
    Log "DIF_INSTALLDEVICE: OK"
}

[SetupApi2]::SetupDiDestroyDeviceInfoList($devInfoSet) | Out-Null
Log "Script complete. Run Get-PnpDevice -Class Display to verify."
