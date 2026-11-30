# Windows 一键启动：powershell -ExecutionPolicy Bypass -File start.ps1
#   .\start.ps1            查询一次
#   .\start.ps1 --monitor  定时监控
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$needMajor = 20
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host "✗ 未安装 Node.js（需要 >= v$needMajor）" -ForegroundColor Red
    Write-Host "  下载：https://nodejs.org/"
    exit 1
}
$major = [int](node -p 'process.versions.node.split(".")[0]')
if ($major -lt $needMajor) {
    Write-Host "✗ Node.js 版本过低：$(node -v)，需要 >= v$needMajor" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path 'node_modules')) {
    Write-Host "→ 安装依赖…" -ForegroundColor Cyan
    npm.cmd ci
}

if (-not (Test-Path '.env')) {
    Copy-Item '.env.example' '.env'
    Write-Host "→ 已生成 .env（通知渠道密钥可稍后填写）" -ForegroundColor Cyan
}

if (-not (Test-Path 'config.json')) {
    Copy-Item 'config.example.json' 'config.json'
    Write-Host "→ 已生成 config.json" -ForegroundColor Yellow
    Write-Host "  请填写 caseNumber（以及 NIV 的 location / passportNumber / surname），然后重新运行" -ForegroundColor Yellow
    exit 2
}

node src/cli.js @args
exit $LASTEXITCODE
