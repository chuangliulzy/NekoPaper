# Tavern-Gemini-Desktop · Mode C One-Click Windows Launcher
$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
Set-Location $RootDir

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host '[错误] 未检测到 Node.js，请先安装 Node.js 20+（推荐 v24 LTS）。' -ForegroundColor Red
    Read-Host '按回车键退出'
    exit 1
}

$Launcher = Join-Path $ScriptDir 'start-mode-c.mjs'
if (-not (Test-Path $Launcher)) {
    Write-Host "[错误] 未找到启动脚本：$Launcher" -ForegroundColor Red
    Read-Host '按回车键退出'
    exit 1
}

try {
    & node $Launcher @args
    $code = $LASTEXITCODE
    if ($code -ne 0) {
        Write-Host "[提示] Mode C 启动器已退出，退出码：$code" -ForegroundColor Yellow
        Read-Host '按回车键退出'
        exit $code
    }
} catch {
    Write-Host "[错误] 启动失败：$_" -ForegroundColor Red
    Read-Host '按回车键退出'
    exit 1
}
