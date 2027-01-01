#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$PrimaryExe = Join-Path $ProjectRoot 'dist\PcScreenTime.Collector.exe'
$FallbackExe = Join-Path $ProjectRoot 'src\PcScreenTime.Collector\bin\Release\net10.0-windows\PcScreenTime.Collector.exe'
$ProcessName = 'PcScreenTime.Collector'

function Get-DataDirectoryInfo {
    $hasCustom = -not [string]::IsNullOrWhiteSpace($env:PCSCREENTIME_DATA_DIR)
    $rawDir = if ($hasCustom) {
        $env:PCSCREENTIME_DATA_DIR
    }
    else {
        Join-Path $env:LOCALAPPDATA 'PcScreenTime'
    }

    $rawDir = $rawDir.Trim()
    if (-not [System.IO.Path]::IsPathRooted($rawDir)) {
        $rawDir = [System.IO.Path]::Combine($ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath, $rawDir)
    }
    $fullDir = [System.IO.Path]::GetFullPath($rawDir)
    $trimmedDir = $fullDir.TrimEnd('\', '/')
    if ([string]::IsNullOrEmpty($trimmedDir)) {
        $trimmedDir = $fullDir
    }
    elseif ($trimmedDir.Length -eq 2 -and $trimmedDir.EndsWith(':')) {
        $trimmedDir = "$trimmedDir\"
    }

    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($trimmedDir.ToUpperInvariant())
        $hashBytes = $sha256.ComputeHash($bytes)
    }
    finally {
        $sha256.Dispose()
    }

    $hashKey = [System.BitConverter]::ToString($hashBytes, 0, 16).Replace('-', '')
    return [pscustomobject]@{
        HasCustomDir  = $hasCustom
        FullDir       = $fullDir
        NormalizedDir = $trimmedDir.ToUpperInvariant()
        HashKey       = $hashKey
        PidFile       = Join-Path $fullDir 'logs\collector.pid'
        StopEventName = "Local\PcScreenTime.Stop.$hashKey"
        MutexName     = "Global\PcScreenTime.Collector.$hashKey"
    }
}

function Test-NamedMutexExists {
    param([Parameter(Mandatory = $true)][string]$Name)
    [System.Threading.Mutex]$mutex = $null
    try {
        if ([System.Threading.Mutex]::TryOpenExisting($Name, [ref]$mutex)) {
            return $true
        }
        return $false
    }
    catch [System.UnauthorizedAccessException] {
        return $true
    }
    catch {
        return $false
    }
    finally {
        if ($null -ne $mutex) {
            $mutex.Dispose()
        }
    }
}

function Get-ValidatedCollectorProcess {
    param([Parameter(Mandatory = $true)][string]$PidFile)
    if (-not (Test-Path -LiteralPath $PidFile)) {
        return $null
    }

    try {
        $pidText = (Get-Content -LiteralPath $PidFile -Raw -ErrorAction Stop).Trim()
        [int]$recordedPid = 0
        if (-not [int]::TryParse($pidText, [ref]$recordedPid) -or $recordedPid -le 0) {
            return $null
        }

        $proc = Get-Process -Id $recordedPid -ErrorAction SilentlyContinue
        if ($null -ne $proc -and $proc.ProcessName -eq $ProcessName) {
            return $proc
        }
    }
    catch {
        return $null
    }

    return $null
}

$dataInfo = Get-DataDirectoryInfo
if (Test-NamedMutexExists -Name $dataInfo.MutexName) {
    $verifiedProc = Get-ValidatedCollectorProcess -PidFile $dataInfo.PidFile
    if ($null -ne $verifiedProc) {
        Write-Host "当前数据目录的采集器已在运行中（PID：$($verifiedProc.Id)，数据目录：$($dataInfo.FullDir)）。" -ForegroundColor Yellow
    }
    else {
        Write-Host "当前数据目录的采集器已在运行中（数据目录：$($dataInfo.FullDir)）。" -ForegroundColor Yellow
    }
    exit 0
}

$exePath = $null
if (Test-Path -LiteralPath $PrimaryExe) {
    $exePath = $PrimaryExe
}
elseif (Test-Path -LiteralPath $FallbackExe) {
    $exePath = $FallbackExe
}
else {
    Write-Error -Message "未找到采集器可执行文件。已检查：`n  - $PrimaryExe`n  - $FallbackExe`n请先运行 scripts\build-app.ps1 进行构建。" -ErrorAction Continue
    exit 1
}

$workingDir = Split-Path -Parent $exePath
$commandLine = '"' + $exePath + '"'

$startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()
$startup.ShowWindow = 0

if ($dataInfo.HasCustomDir) {
    $envTable = [System.Environment]::GetEnvironmentVariables()
    $envList = New-Object System.Collections.Generic.List[string]
    foreach ($entry in $envTable.GetEnumerator()) {
        $key = [string]$entry.Key
        $value = if ($key -ieq 'PCSCREENTIME_DATA_DIR') { $dataInfo.FullDir } else { [string]$entry.Value }
        if (-not [string]::IsNullOrEmpty($key) -and -not $key.StartsWith('=')) {
            $envList.Add("$key=$value")
        }
    }
    $envList.Sort([System.StringComparer]::OrdinalIgnoreCase)
    $startup.EnvironmentVariables = $envList.ToArray()
}

$result = ([wmiclass]'Win32_Process').Create($commandLine, $workingDir, $startup)
if ($null -eq $result -or $result.ReturnValue -ne 0) {
    $retCode = if ($null -eq $result) { '未知' } else { [string]$result.ReturnValue }
    Write-Error -Message "启动采集器失败（Win32_Process.Create 返回值：$retCode）。" -ErrorAction Continue
    exit 1
}

$createdPid = [int]$result.ProcessId
Start-Sleep -Milliseconds 800

$startedProc = Get-Process -Id $createdPid -ErrorAction SilentlyContinue
if ($null -eq $startedProc) {
    if (Test-NamedMutexExists -Name $dataInfo.MutexName) {
        $verifiedProc = Get-ValidatedCollectorProcess -PidFile $dataInfo.PidFile
        if ($null -ne $verifiedProc) {
            Write-Host "当前数据目录的采集器已在运行中（PID：$($verifiedProc.Id)，数据目录：$($dataInfo.FullDir)）。" -ForegroundColor Yellow
        }
        else {
            Write-Host "当前数据目录的采集器已在运行中（数据目录：$($dataInfo.FullDir)）。" -ForegroundColor Yellow
        }
        exit 0
    }

    $logsDir = Join-Path $dataInfo.FullDir 'logs'
    Write-Error -Message "采集器进程启动后立即退出（PID：$createdPid）。请检查本地日志目录：$logsDir" -ErrorAction Continue
    exit 1
}

Write-Host "已无黑框启动采集器（PID：$createdPid，程序：$exePath，数据目录：$($dataInfo.FullDir)）。" -ForegroundColor Green
exit 0
