# Stop running monitor processes and clear the single-instance lock.
#   powershell -ExecutionPolicy Bypass -File scripts\stop-monitor.ps1
$ErrorActionPreference = 'SilentlyContinue'

$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like '*src\cli.js*--monitor*' }
foreach ($p in $procs) {
    Write-Host "Stopping monitor process $($p.ProcessId)"
    Stop-Process -Id $p.ProcessId -Force
}

$project = Split-Path -Parent $PSScriptRoot
Remove-Item (Join-Path $project 'data\monitor.lock') -Force
Write-Host 'Monitor stopped.'
