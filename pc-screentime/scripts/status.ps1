#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProcessName = 'PcScreenTime.Collector'
$RunKeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$RunValueName = 'PcScreenTimeCollector'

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
$dataDir = $dataInfo.FullDir
$dbPath = Join-Path $dataDir 'screentime.db'
$walPath = "$dbPath-wal"

Write-Host '=== 电脑屏幕时间状态 ===' -ForegroundColor Cyan
Write-Host "数据目录：$dataDir"

$isRunning = Test-NamedMutexExists -Name $dataInfo.MutexName
if ($isRunning) {
    Write-Host '采集器状态：运行中' -ForegroundColor Green
    $verifiedProc = Get-ValidatedCollectorProcess -PidFile $dataInfo.PidFile
    if ($null -ne $verifiedProc) {
        $memMb = [math]::Round($verifiedProc.WorkingSet64 / 1MB, 2)
        Write-Host ("  - PID：{0} | 工作集内存：{1:N2} MB" -f $verifiedProc.Id, $memMb)
    }
    else {
        Write-Host '  - PID：未能校验（collector.pid 缺失、过期或进程名不匹配）' -ForegroundColor Yellow
    }
}
else {
    Write-Host '采集器状态：未运行' -ForegroundColor Yellow
}

Write-Host "数据库路径：$dbPath"
if (Test-Path -LiteralPath $dbPath) {
    $dbInfo = Get-Item -LiteralPath $dbPath
    $dbKb = [math]::Round($dbInfo.Length / 1KB, 2)
    $walText = ''
    if (Test-Path -LiteralPath $walPath) {
        $walInfo = Get-Item -LiteralPath $walPath
        if ($walInfo.Length -gt 0) {
            $walKb = [math]::Round($walInfo.Length / 1KB, 2)
            $walText = ("（WAL：{0:N2} KB）" -f $walKb)
        }
    }
    Write-Host ("数据库大小：{0:N2} KB{1}" -f $dbKb, $walText)
}
else {
    Write-Host '数据库大小：尚未创建' -ForegroundColor Yellow
}

if ($dataInfo.HasCustomDir) {
    Write-Host '开机自启：自定义数据目录不检查默认自启项'
    exit 0
}

$autoStartValue = $null
if (Test-Path -LiteralPath $RunKeyPath) {
    $runProps = Get-ItemProperty -LiteralPath $RunKeyPath -Name $RunValueName -ErrorAction SilentlyContinue
    if ($null -ne $runProps) {
        $candidate = $runProps.$RunValueName
        if ($null -ne $candidate -and -not [string]::IsNullOrWhiteSpace([string]$candidate)) {
            $autoStartValue = [string]$candidate
        }
    }
}

if ($null -ne $autoStartValue) {
    Write-Host "开机自启：已启用（$autoStartValue）" -ForegroundColor Green
}
else {
    Write-Host '开机自启：未启用' -ForegroundColor Yellow
}

exit 0
