# Launch Chrome on a hidden Windows desktop and enable the remote debugging port.
# Purpose: run Chrome "headed" (so it is not identified as headless) while the
# window never appears on the user's desktop. Connect over CDP afterwards.
param(
    [Parameter(Mandatory = $true)][string]$ChromePath,
    [Parameter(Mandatory = $true)][string]$UserDataDir,
    [Parameter(Mandatory = $true)][int]$Port,
    [string]$Url = 'about:blank',
    [string]$DesktopName = 'VisaBotDesktop',
    [string]$ProxyServer = ''
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class HiddenDesktop {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr CreateDesktop(string lpszDesktop, string lpszDevice, IntPtr pDevmode, int dwFlags, uint dwDesiredAccess, IntPtr lpsa);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CreateProcess(string lpApplicationName, string lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll")]
    public static extern bool CloseHandle(IntPtr h);
}
"@

# [NullString]::Value is required: PowerShell would otherwise marshal $null as an empty string,
# which CreateDesktop rejects with ERROR_INVALID_PARAMETER (87).
$desktop = [HiddenDesktop]::CreateDesktop($DesktopName, [NullString]::Value, [IntPtr]::Zero, 0, 0x000F01FF, [IntPtr]::Zero)
if ($desktop -eq [IntPtr]::Zero) {
    throw "CreateDesktop failed, error $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
}

$si = New-Object HiddenDesktop+STARTUPINFO
$si.cb = [Runtime.InteropServices.Marshal]::SizeOf($si)
$si.lpDesktop = $DesktopName

$chromeArgs = @(
    '--remote-debugging-port=' + $Port
    '--user-data-dir=' + $UserDataDir
    '--no-first-run'
    '--no-default-browser-check'
    '--disable-blink-features=AutomationControlled'
    '--disable-background-timer-throttling'
    '--disable-backgrounding-occluded-windows'
    '--disable-renderer-backgrounding'
    '--window-size=1440,900'
    $Url
)
if ($ProxyServer) { $chromeArgs += ('--proxy-server=' + $ProxyServer) }
$commandLine = '"' + $ChromePath + '" ' + ($chromeArgs -join ' ')

$pi = New-Object HiddenDesktop+PROCESS_INFORMATION
$ok = [HiddenDesktop]::CreateProcess(
    [NullString]::Value,
    $commandLine,
    [IntPtr]::Zero,
    [IntPtr]::Zero,
    $false,
    0,
    [IntPtr]::Zero,
    (Split-Path -Parent $ChromePath),
    [ref]$si,
    [ref]$pi
)
if (-not $ok) {
    throw "CreateProcess failed, error $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
}

[Console]::Out.WriteLine((@{ pid = $pi.dwProcessId; port = $Port; desktop = $DesktopName } | ConvertTo-Json -Compress))
[HiddenDesktop]::CloseHandle($desktop) | Out-Null
