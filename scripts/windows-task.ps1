# 注册"登录时自动启动"的计划任务，并立即启动监控。
#
#   powershell -ExecutionPolicy Bypass -File scripts\windows-task.ps1
#
# 说明：
#  - 任务在用户登录时启动，运行 scripts\run-monitor.cmd，日志追加到 out\console.log
#  - MultipleInstances=IgnoreNew：不会重复启动第二个监控进程
#  - 停止：Stop-ScheduledTask -TaskName VisaStatusChecker
#  - 取消自启：Unregister-ScheduledTask -TaskName VisaStatusChecker -Confirm:$false
$ErrorActionPreference = 'Stop'

$taskName = 'VisaStatusChecker'
$project = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $project 'scripts\run-monitor.cmd'

if (-not (Test-Path $runner)) {
    throw "找不到启动脚本：$runner"
}

$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c "' + $runner + '"')
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -MultipleInstances IgnoreNew `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Description 'CEAC 美签状态查询监控' -Force | Out-Null

Start-ScheduledTask -TaskName $taskName
Write-Host "已注册并启动计划任务：$taskName"
Write-Host "查看状态：Get-ScheduledTask -TaskName $taskName | Select State"
Write-Host "查看日志：Get-Content out\console.log -Tail 50 -Wait"
