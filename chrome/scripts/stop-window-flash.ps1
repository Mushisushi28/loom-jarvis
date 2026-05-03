# stop-window-flash.ps1
# Clears taskbar flash/attention state on Chrome windows (or any HWND).
# Uses FlashWindowEx with FLASHW_STOP to stop the orange/red taskbar flash.

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WindowFlashStopper {
  [StructLayout(LayoutKind.Sequential)]
  public struct FLASHWINFO {
    public uint cbSize;
    public IntPtr hwnd;
    public uint dwFlags;
    public uint uCount;
    public uint dwTimeout;
  }

  [DllImport("user32.dll")]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool FlashWindowEx(ref FLASHWINFO pwfi);

  [DllImport("user32.dll")]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll", SetLastError=true)]
  public static extern bool SetWindowPos(
    IntPtr hWnd,
    IntPtr hWndInsertAfter,
    int X,
    int Y,
    int cx,
    int cy,
    uint uFlags
  );

  public const uint FLASHW_STOP = 0;
  public const uint SWP_NOMOVE = 0x0002;
  public const uint SWP_NOSIZE = 0x0001;
  public const uint SWP_NOZORDER = 0x0004;
  public const uint SWP_NOACTIVATE = 0x0010;
}
"@

function Stop-WindowFlash {
    param(
        [Parameter(ValueFromPipeline=$true)]
        [IntPtr]$HWND
    )

    process {
        if ($HWND -eq [IntPtr]::Zero) { return }

        if ([WindowFlashStopper]::IsWindowVisible($HWND)) {
            $flash = New-Object WindowFlashStopper+FLASHWINFO
            $flash.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($flash)
            $flash.hwnd = $HWND
            $flash.dwFlags = [WindowFlashStopper]::FLASHW_STOP
            $flash.uCount = 0
            $flash.dwTimeout = 0
            [WindowFlashStopper]::FlashWindowEx([ref]$flash) | Out-Null
        }
    }
}

function Stop-AllChromeFlash {
    $chromeProcs = Get-Process -Name chrome -ErrorAction SilentlyContinue
    $count = 0

    foreach ($proc in $chromeProcs) {
        if ($proc.MainWindowHandle -ne [IntPtr]::Zero) {
            Stop-WindowFlash -HWND $proc.MainWindowHandle
            $count++
        }
    }

    return $count
}

function Set-NoActivateOnMove {
    param(
        [Parameter(Mandatory=$true)]
        [IntPtr]$HWND
    )

    if ($HWND -eq [IntPtr]::Zero) { return $false }

    # After positioning a window, this prevents it from activating/flashing
    $flags = [WindowFlashStopper]::SWP_NOMOVE -bor `
             [WindowFlashStopper]::SWP_NOSIZE -bor `
             [WindowFlashStopper]::SWP_NOZORDER -bor `
             [WindowFlashStopper]::SWP_NOACTIVATE

    return [WindowFlashStopper]::SetWindowPos($HWND, [IntPtr]::Zero, 0, 0, 0, 0, $flags)
}

# If called directly (not dot-sourced), clear all Chrome flashes
if ($MyInvocation.InvocationName -ne '.') {
    $cleared = Stop-AllChromeFlash
    Write-Host "Cleared flash state on $cleared Chrome windows"
}
