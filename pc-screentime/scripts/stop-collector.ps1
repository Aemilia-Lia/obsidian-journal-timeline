#Requires -Version 5.1
param(
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$PrimaryExe = Join-Path $ProjectRoot 'dist\PcScreenTime.Collector.exe'
$FallbackExe = Join-Path $ProjectRoot 'src\PcScreenTime.Collector\bin\Release\net10.0-windows\PcScreenTime.Collector.exe'
$ProcessName = 'PcScreenTime.Collector'
$GracefulTimeoutMs = 7000
$PollIntervalMs = 150

function Get-DataDirectoryInfo {
    param([string]$OverrideDir)

    $hasCustom = $false
    if (-not [string]::IsNullOrWhiteSpace($OverrideDir)) {
        $rawDir = $OverrideDir
    }
    elseif (-not [string]::IsNullOrWhiteSpace($env:PCSCREENTIME_DATA_DIR)) {
        $hasCustom = $true
        $rawDir = $env:PCSCREENTIME_DATA_DIR
    }
    else {
        $rawDir = Join-Path $env:LOCALAPPDATA 'PcScreenTime'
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

function Test-NamedEventExists {
    param([Parameter(Mandatory = $true)][string]$Name)
    [System.Threading.EventWaitHandle]$handle = $null
    try {
        if ([System.Threading.EventWaitHandle]::TryOpenExisting($Name, [ref]$handle)) {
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
        if ($null -ne $handle) {
            $handle.Dispose()
        }
    }
}

function Send-StopEventDirectly {
    param([Parameter(Mandatory = $true)][string]$EventName)
    [System.Threading.EventWaitHandle]$stopHandle = $null
    try {
        if ([System.Threading.EventWaitHandle]::TryOpenExisting($EventName, [ref]$stopHandle)) {
            $null = $stopHandle.Set()
            return $true
        }
        return $false
    }
    catch {
        return $false
    }
    finally {
        if ($null -ne $stopHandle) {
            $stopHandle.Dispose()
        }
    }
}

function Resolve-StopExePath {
    if (Test-Path -LiteralPath $PrimaryExe) {
        return $PrimaryExe
    }
    if (Test-Path -LiteralPath $FallbackExe) {
        return $FallbackExe
    }
    return $null
}

function Invoke-GracefulStopSignal {
    param([Parameter(Mandatory = $true)][string]$EventName, [string]$FullDir)

    if (Send-StopEventDirectly -EventName $EventName) {
        return $true
    }

    $exePath = Resolve-StopExePath
    if (-not [string]::IsNullOrWhiteSpace($exePath)) {
        try {
            $previousDir = $env:PCSCREENTIME_DATA_DIR
            $env:PCSCREENTIME_DATA_DIR = $FullDir
            $stopProc = Start-Process -FilePath $exePath -ArgumentList '--stop' -WindowStyle Hidden -PassThru -ErrorAction Stop
            if ($null -ne $stopProc) {
                $exited = $stopProc.WaitForExit(2000)
                if ($exited -and $stopProc.ExitCode -eq 0) {
                    return $true
                }
            }
        }
        catch {
            # --stop 回退失败时不抛出，交给外层按互斥体等待与告警逻辑处理
        }
        finally {
            $env:PCSCREENTIME_DATA_DIR = $previousDir
        }
    }

    return $false
}

function Read-PidFromFile {
    param([Parameter(Mandatory = $true)][string]$PidFile)
    if (-not (Test-Path -LiteralPath $PidFile)) {
        return $null
    }

    try {
        $pidText = (Get-Content -LiteralPath $PidFile -Raw -ErrorAction Stop).Trim()
        [int]$recordedPid = 0
        if ([int]::TryParse($pidText, [ref]$recordedPid) -and $recordedPid -gt 0) {
            return $recordedPid
        }
    }
    catch {
        return $null
    }

    return $null
}

function Get-VerifiedForceKillCandidate {
    param([Parameter(Mandatory = $true)]$DataInfo)

    if (-not (Test-NamedMutexExists -Name $DataInfo.MutexName)) {
        return [pscustomobject]@{ Allowed = $false; Reason = '当前数据目录互斥体已释放。'; Process = $null }
    }

    $recordedPid = Read-PidFromFile -PidFile $DataInfo.PidFile
    if ($null -eq $recordedPid) {
        return [pscustomobject]@{ Allowed = $false; Reason = '缺少有效的 collector.pid，无法确认本目录采集器身份。'; Process = $null }
    }

    $proc = Get-Process -Id $recordedPid -ErrorAction SilentlyContinue
    if ($null -eq $proc -or $proc.ProcessName -ne $ProcessName) {
        return [pscustomobject]@{ Allowed = $false; Reason = "collector.pid（$recordedPid）对应的进程不存在或进程名不是 $ProcessName。"; Process = $null }
    }

    try {
        $pidFileWriteUtc = (Get-Item -LiteralPath $DataInfo.PidFile -ErrorAction Stop).LastWriteTimeUtc
        $procStartUtc = $proc.StartTime.ToUniversalTime()
        if ($pidFileWriteUtc -lt $procStartUtc.AddSeconds(-2)) {
            return [pscustomobject]@{ Allowed = $false; Reason = "collector.pid（$recordedPid）写入时间早于进程启动时间，疑似过期或复用 PID。"; Process = $null }
        }
    }
    catch {
        return [pscustomobject]@{ Allowed = $false; Reason = "无法校验 collector.pid（$recordedPid）与进程启动时间关系。"; Process = $null }
    }

    $cimProc = $null
    try {
        $cimProc = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $recordedPid" -ErrorAction Stop
    }
    catch {
        return [pscustomobject]@{ Allowed = $false; Reason = "无法读取进程（PID：$recordedPid）的可执行路径与命令行信息。"; Process = $null }
    }

    if ($null -eq $cimProc -or [string]::IsNullOrWhiteSpace([string]$cimProc.ExecutablePath)) {
        return [pscustomobject]@{ Allowed = $false; Reason = "进程（PID：$recordedPid）缺少可读的可执行路径信息。"; Process = $null }
    }

    $actualExe = [System.IO.Path]::GetFullPath([string]$cimProc.ExecutablePath)
    $knownExes = @()
    if (Test-Path -LiteralPath $PrimaryExe) {
        $knownExes += [System.IO.Path]::GetFullPath($PrimaryExe)
    }
    if (Test-Path -LiteralPath $FallbackExe) {
        $knownExes += [System.IO.Path]::GetFullPath($FallbackExe)
    }

    $exeMatched = $false
    foreach ($candidateExe in $knownExes) {
        if ($actualExe -ieq $candidateExe) {
            $exeMatched = $true
            break
        }
    }
    if (-not $exeMatched) {
        return [pscustomobject]@{ Allowed = $false; Reason = "进程（PID：$recordedPid）的可执行路径与当前项目采集器不匹配（$actualExe）。"; Process = $null }
    }

    $cmdLine = [string]$cimProc.CommandLine
    if (-not [string]::IsNullOrWhiteSpace($cmdLine)) {
        if ($cmdLine -inotlike '*PcScreenTime.Collector*' -or $cmdLine -imatch '(^|\s)--stop(\s|$)') {
            return [pscustomobject]@{ Allowed = $false; Reason = "进程（PID：$recordedPid）命令行与常驻采集器身份不匹配。"; Process = $null }
        }
    }

    $defaultInfo = Get-DataDirectoryInfo -OverrideDir (Join-Path $env:LOCALAPPDATA 'PcScreenTime')
    if ($DataInfo.NormalizedDir -ine $defaultInfo.NormalizedDir -and (Test-NamedMutexExists -Name $defaultInfo.MutexName)) {
        $defaultPid = Read-PidFromFile -PidFile $defaultInfo.PidFile
        if ($null -ne $defaultPid -and $defaultPid -eq $recordedPid) {
            return [pscustomobject]@{ Allowed = $false; Reason = "collector.pid（$recordedPid）与正在运行的默认数据目录采集器重合，已拒绝跨目录强杀。"; Process = $null }
        }
    }

    return [pscustomobject]@{ Allowed = $true; Reason = ''; Process = $proc }
}

$dataInfo = Get-DataDirectoryInfo
$hasMutex = Test-NamedMutexExists -Name $dataInfo.MutexName
$hasEvent = Test-NamedEventExists -Name $dataInfo.StopEventName

if (-not $hasMutex -and -not $hasEvent) {
    Write-Host "当前数据目录未运行采集器（$($dataInfo.FullDir)）。" -ForegroundColor Yellow
    exit 0
}

$trackedPid = $null
$candidatePid = Read-PidFromFile -PidFile $dataInfo.PidFile
if ($null -ne $candidatePid) {
    $candidateProc = Get-Process -Id $candidatePid -ErrorAction SilentlyContinue
    if ($null -ne $candidateProc -and $candidateProc.ProcessName -eq $ProcessName) {
        $trackedPid = $candidatePid
    }
}

$signalSent = Invoke-GracefulStopSignal -EventName $dataInfo.StopEventName -FullDir $dataInfo.FullDir

$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
$mutexReleased = -not (Test-NamedMutexExists -Name $dataInfo.MutexName)
while (-not $mutexReleased -and $stopwatch.ElapsedMilliseconds -lt $GracefulTimeoutMs) {
    if (-not $signalSent) {
        $signalSent = Send-StopEventDirectly -EventName $dataInfo.StopEventName
    }
    Start-Sleep -Milliseconds $PollIntervalMs
    $mutexReleased = -not (Test-NamedMutexExists -Name $dataInfo.MutexName)
}

if ($mutexReleased) {
    if ($null -ne $trackedPid) {
        Write-Host "当前数据目录的采集器已优雅退出（PID：$trackedPid）。" -ForegroundColor Green
    }
    else {
        Write-Host "当前数据目录的采集器已优雅退出（数据目录：$($dataInfo.FullDir)）。" -ForegroundColor Green
    }
    exit 0
}

if (-not $Force) {
    Write-Error -Message "当前数据目录的采集器未在 7 秒内释放互斥体（可能正在执行 SQLite 忙库等待或落盘，数据目录：$($dataInfo.FullDir)）。默认已拒绝强杀；若确认需要强制结束，请显式指定 -Force。" -ErrorAction Continue
    exit 1
}

$check = Get-VerifiedForceKillCandidate -DataInfo $dataInfo
if (-not $check.Allowed) {
    Write-Error -Message "当前数据目录的采集器未在 7 秒内退出，且无法安全强杀：$($check.Reason)" -ErrorAction Continue
    exit 1
}

$targetProc = $check.Process
$targetPid = [int]$targetProc.Id
try {
    Stop-Process -Id $targetPid -Force -ErrorAction Stop
    $null = $targetProc.WaitForExit(1500)
}
catch {
    # 进程可能在强杀瞬间已自行退出，下面统一复核存活与互斥体状态
}

if (-not (Test-NamedMutexExists -Name $dataInfo.MutexName)) {
    Write-Host "当前数据目录的采集器未在 7 秒内响应优雅退出，已按 -Force 强制结束（PID：$targetPid）。" -ForegroundColor Yellow
    exit 0
}

Write-Error -Message "执行 -Force 强制结束（PID：$targetPid）后，当前数据目录互斥体仍未释放，请人工核查。" -ErrorAction Continue
exit 1
