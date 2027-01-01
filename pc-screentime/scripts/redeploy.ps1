#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot

function Invoke-ScreenTimeStep([string]$Name) {
    & (Join-Path $PSScriptRoot $Name)
    if ($LASTEXITCODE -ne 0) { throw "$Name 执行失败（退出码 $LASTEXITCODE）。" }
}

foreach ($viewer in Get-Process -Name 'PcScreenTime.Viewer' -ErrorAction SilentlyContinue) {
    try {
        if (-not $viewer.HasExited) {
            $null = $viewer.CloseMainWindow()
            if (-not $viewer.WaitForExit(5000)) {
                $viewer.Kill()
                if (-not $viewer.WaitForExit(5000)) { throw '查看器仍占用发布目录。' }
            }
        }
    }
    catch [System.InvalidOperationException] {
        if (-not $viewer.HasExited) { throw }
    }
    finally { $viewer.Dispose() }
}

Invoke-ScreenTimeStep 'stop-collector.ps1'
$original = $env:PCSCREENTIME_DATA_DIR
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$testDir = Join-Path $tempRoot ('PcScreenTime-redeploy-' + [Guid]::NewGuid().ToString('N'))
$created = $false
try {
    $null = New-Item -ItemType Directory -Path $testDir
    $created = $true
    $env:PCSCREENTIME_DATA_DIR = $testDir
    Invoke-ScreenTimeStep 'build-app.ps1'
    $exe = Join-Path $project 'dist\PcScreenTime.Viewer.exe'
    $smoke = Start-Process -FilePath $exe -ArgumentList '--smoke' -WindowStyle Hidden -Wait -PassThru
    if ($smoke.ExitCode -ne 0) {
        Get-Content -LiteralPath (Join-Path $testDir 'logs\viewer-smoke.log') -Encoding UTF8 -ErrorAction SilentlyContinue
        throw "查看器布局验证失败（退出码 $($smoke.ExitCode)），已暂停重启。"
    }
    Write-Host '查看器布局验证通过。'
}
finally {
    $env:PCSCREENTIME_DATA_DIR = $original
    if ($created) {
        $item = Get-Item -LiteralPath $testDir -Force
        if ($item.Parent.FullName.TrimEnd('\', '/') -ieq (Get-Item -LiteralPath $tempRoot).FullName.TrimEnd('\', '/') -and
            $item.Name -match '^PcScreenTime-redeploy-[a-f0-9]{32}$' -and
            -not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            Remove-Item -LiteralPath $item.FullName -Recurse -Force
        }
    }
}

Invoke-ScreenTimeStep 'start-collector.ps1'
Invoke-ScreenTimeStep 'status.ps1'
