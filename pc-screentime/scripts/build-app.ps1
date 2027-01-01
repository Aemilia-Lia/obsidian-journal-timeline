#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$TestProj = Join-Path $ProjectRoot 'tests\PcScreenTime.Core.Tests\PcScreenTime.Core.Tests.csproj'
$CollectorProj = Join-Path $ProjectRoot 'src\PcScreenTime.Collector\PcScreenTime.Collector.csproj'
$ViewerProj = Join-Path $ProjectRoot 'src\PcScreenTime.Viewer\PcScreenTime.Viewer.csproj'
$DistDir = Join-Path $ProjectRoot 'dist'

if (-not (Get-Command -Name 'dotnet' -ErrorAction SilentlyContinue)) {
    Write-Error -Message '未找到 dotnet CLI，请先安装 .NET 10 SDK 并确认已加入 PATH。' -ErrorAction Continue
    exit 1
}

function Invoke-DotNetStep {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Title,
        [Parameter(Mandatory = $true)]
        [string[]]$Arguments
    )

    Write-Host "[构建] $Title ..." -ForegroundColor Cyan
    & dotnet @Arguments
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        Write-Error -Message "[失败] $Title 未通过（退出码：$exitCode）。若目标程序正在运行并占用 dist 目录文件，请先执行 scripts\stop-collector.ps1 或关闭查看器后重试。" -ErrorAction Continue
        exit $exitCode
    }
}

Push-Location -LiteralPath $ProjectRoot
try {
    if (Test-Path -LiteralPath $TestProj) {
        Invoke-DotNetStep -Title '运行核心库单元测试' -Arguments @('test', $TestProj, '-c', 'Release')
    }
    else {
        Write-Warning "未找到测试项目（$TestProj），已跳过测试步骤。"
    }

    if (-not (Test-Path -LiteralPath $CollectorProj)) {
        Write-Error -Message "未找到采集器项目：$CollectorProj" -ErrorAction Continue
        exit 1
    }

    if (-not (Test-Path -LiteralPath $ViewerProj)) {
        Write-Error -Message "未找到查看器项目：$ViewerProj" -ErrorAction Continue
        exit 1
    }

    if (-not (Test-Path -LiteralPath $DistDir)) {
        New-Item -ItemType Directory -Path $DistDir -Force | Out-Null
    }

    Invoke-DotNetStep -Title '发布采集器（Release -> dist）' -Arguments @(
        'publish', $CollectorProj, '-c', 'Release', '-o', $DistDir, '--no-self-contained'
    )

    Invoke-DotNetStep -Title '发布查看器（Release -> dist）' -Arguments @(
        'publish', $ViewerProj, '-c', 'Release', '-o', $DistDir, '--no-self-contained'
    )

    Write-Host "[完成] 已发布至：$DistDir" -ForegroundColor Green
    exit 0
}
finally {
    Pop-Location
}
