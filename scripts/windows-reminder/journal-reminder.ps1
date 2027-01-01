param(
  [string]$VaultPath = "",
  [ValidateSet("run", "sync")]
  [string]$Mode = "run",
  [string]$TaskName = "ObsidianJournalHourlyReminder",
  [string]$TodoTaskName = "ObsidianJournalTodoReminder",
  [string]$StateFile = "",
  [string]$LogFile = "",
  [int]$MaxLogLines = 200,
  [int]$ThresholdMinutes = 60,
  [int]$RepeatNotifyMinutes = 15,
  [string]$NowOverride = "",
  [switch]$SkipTaskUpdate,
  [switch]$DryRun,
  [switch]$ForceNotify
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($VaultPath)) {
  $VaultPath = $env:OBSIDIAN_VAULT_PATH
}
if ([string]::IsNullOrWhiteSpace($VaultPath)) {
  throw 'Please specify your Obsidian vault path via -VaultPath "C:\path\to\your\vault" or set OBSIDIAN_VAULT_PATH.'
}

function Decode-U([string]$escaped) {
  return [regex]::Unescape($escaped)
}

function Normalize-AbsPath([string]$path) {
  if ([string]::IsNullOrWhiteSpace($path)) { return "" }
  $abs = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($path)
  if ($abs -match '^[A-Za-z]:\\+$') {
    return $abs.Substring(0, 3)
  }
  return $abs.TrimEnd('\', '/')
}

function Escape-XmlText([string]$text) {
  if ($null -eq $text) { return "" }
  $sanitized = [regex]::Replace($text, '[\x00-\x08\x0B\x0C\x0E-\x1F]', '')
  return [System.Security.SecurityElement]::Escape($sanitized)
}

function Write-Utf8Atomic([string]$path, [string]$content) {
  $dir = [System.IO.Path]::GetDirectoryName($path)
  if ($dir -and -not (Test-Path -LiteralPath $dir -PathType Container)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $tmpPath = $path + "." + [guid]::NewGuid().ToString("N") + ".tmp"
  try {
    [System.IO.File]::WriteAllText($tmpPath, $content, $utf8NoBom)
    if ([System.IO.File]::Exists($path)) {
      [System.IO.File]::Replace($tmpPath, $path, [NullString]::Value, $true)
    } else {
      [System.IO.File]::Move($tmpPath, $path)
    }
  } finally {
    if ([System.IO.File]::Exists($tmpPath)) {
      [System.IO.File]::Delete($tmpPath)
    }
  }
}

function Invoke-WithFileLock([string]$targetPath, [int]$timeoutMs, [scriptblock]$action) {
  $normPath = [System.IO.Path]::GetFullPath($targetPath).ToLowerInvariant()
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($normPath))
    $hex = -join ($bytes[0..7] | ForEach-Object { $_.ToString("x2") })
  } finally {
    $sha.Dispose()
  }
  $mutexName = "Local\ObsidianJournalReminder_" + $hex
  $mutex = New-Object System.Threading.Mutex($false, $mutexName)
  $acquired = $false
  try {
    try {
      $acquired = $mutex.WaitOne($timeoutMs)
    } catch [System.Threading.AbandonedMutexException] {
      $acquired = $true
    }
    if (-not $acquired) {
      throw "Timed out waiting for lock: $targetPath"
    }
    return (& $action)
  } finally {
    if ($acquired) {
      try { $mutex.ReleaseMutex() } catch {}
    }
    $mutex.Dispose()
  }
}

function Parse-ClockMinutes([string]$text) {
  if ([string]::IsNullOrWhiteSpace($text)) { return $null }
  $m = [regex]::Match($text.Trim(), '^([01]?\d|2[0-3]):([0-5]\d)$')
  if (-not $m.Success) { return $null }
  return ([int]$m.Groups[1].Value * 60) + [int]$m.Groups[2].Value
}

function Test-InQuietWindow([datetime]$now, [string]$startText, [string]$endText) {
  $start = Parse-ClockMinutes $startText
  $end = Parse-ClockMinutes $endText
  if ($null -eq $start -or $null -eq $end -or $start -eq $end) { return $false }
  $minute = $now.Hour * 60 + $now.Minute
  if ($start -gt $end) {
    return ($minute -ge $start) -or ($minute -lt $end)
  }
  return ($minute -ge $start) -and ($minute -lt $end)
}

function Test-ProtectedPath([string]$relPath) {
  if ([string]::IsNullOrWhiteSpace($relPath)) { return $false }
  $protected = @(
    (Decode-U '\u81ea\u7531\u7b14\u8bb0'),
    'notes',
    (Decode-U '\u53ef\u80fd\u7bb1'),
    (Decode-U '\u5c4f\u5e55\u65f6\u95f4')
  )
  $segments = ($relPath -replace '\\', '/').Split('/', [System.StringSplitOptions]::RemoveEmptyEntries)
  foreach ($seg in $segments) {
    if ($protected -contains $seg.ToLowerInvariant()) { return $true }
  }
  return $false
}

function Get-RelativePath([string]$root, [string]$fullPath) {
  $normRoot = [System.IO.Path]::GetFullPath($root).TrimEnd('\', '/')
  $normFull = [System.IO.Path]::GetFullPath($fullPath)
  if ($normFull.StartsWith($normRoot + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
    return $normFull.Substring($normRoot.Length + 1)
  }
  return $normFull
}

function Find-TodayDiary([string]$vaultRoot, [string]$diaryFolder, [datetime]$now) {
  $todayStr = $now.ToString("yyyy-MM-dd")
  $cleanFolder = ($diaryFolder -replace '/', '\').Trim('\')
  if ([string]::IsNullOrWhiteSpace($cleanFolder)) {
    $cleanFolder = Decode-U '\u65e5\u8bb0'
  }
  $diaryRoot = Join-Path $vaultRoot $cleanFolder
  $standardPath = Join-Path (Join-Path (Join-Path $diaryRoot $now.ToString("yyyy")) $now.ToString("MM")) ($todayStr + ".md")
  if (Test-Path -LiteralPath $standardPath -PathType Leaf) {
    $rel = Get-RelativePath $vaultRoot $standardPath
    if (-not (Test-ProtectedPath $rel)) {
      return Get-Item -LiteralPath $standardPath
    }
  }
  if (-not (Test-Path -LiteralPath $diaryRoot -PathType Container)) { return $null }
  $foundFiles = @(Get-ChildItem -LiteralPath $diaryRoot -Filter ($todayStr + ".md") -File -Recurse -ErrorAction SilentlyContinue |
    Where-Object { -not (Test-ProtectedPath (Get-RelativePath $vaultRoot $_.FullName)) } |
    Sort-Object LastWriteTime -Descending)
  if ($foundFiles.Count -gt 0) { return $foundFiles[0] }
  return $null
}

function Format-ElapsedText([double]$minutes) {
  $total = [int][math]::Floor($minutes)
  if ($total -lt 1) { $total = 1 }
  $hours = [int][math]::Floor($total / 60)
  $mins = $total % 60
  $hLabel = Decode-U '\u5c0f\u65f6'
  $mLabel = Decode-U '\u5206\u949f'
  if ($hours -le 0) { return "$mins $mLabel" }
  if ($mins -eq 0) { return "$hours $hLabel" }
  return "$hours $hLabel $mins $mLabel"
}

function Read-PluginSettings([string]$vaultRoot) {
  $defaults = [ordered]@{
    diaryFolder    = Decode-U '\u65e5\u8bb0'
    hourlyReminder = $true
    doNotDisturb   = $false
    quietStart     = "23:00"
    quietEnd       = "08:00"
  }
  $dataPath = Join-Path $vaultRoot ".obsidian\plugins\obsidian-journal-timeline\data.json"
  if (-not (Test-Path -LiteralPath $dataPath -PathType Leaf)) {
    return $defaults
  }
  try {
    $raw = [System.IO.File]::ReadAllText($dataPath, [System.Text.Encoding]::UTF8)
    $parsed = $raw | ConvertFrom-Json
    if ($null -ne $parsed.diaryFolder -and -not [string]::IsNullOrWhiteSpace([string]$parsed.diaryFolder)) {
      $defaults.diaryFolder = [string]$parsed.diaryFolder
    }
    if ($null -ne $parsed.hourlyReminder) { $defaults.hourlyReminder = [bool]$parsed.hourlyReminder }
    if ($null -ne $parsed.doNotDisturb) { $defaults.doNotDisturb = [bool]$parsed.doNotDisturb }
    if ($null -ne $parsed.quietStart) { $defaults.quietStart = [string]$parsed.quietStart }
    if ($null -ne $parsed.quietEnd) { $defaults.quietEnd = [string]$parsed.quietEnd }
  } catch {
    # Keep defaults if settings JSON is temporarily unreadable.
  }
  return $defaults
}

function Get-QuietWindowResumeTime([datetime]$dt, [string]$startText, [string]$endText) {
  $end = Parse-ClockMinutes $endText
  if ($null -eq $end) { return $null }
  $endHour = [int][math]::Floor($end / 60)
  $endMin = $end % 60
  $resume = [datetime]::new($dt.Year, $dt.Month, $dt.Day, $endHour, $endMin, 5)
  if ($resume -le $dt) {
    $resume = $resume.AddDays(1)
  }
  return $resume
}

function Get-NextDueTriggerTime([datetime]$anchor, [int]$thresholdMinutes) {
  $anchorMin = [datetime]::new($anchor.Year, $anchor.Month, $anchor.Day, $anchor.Hour, $anchor.Minute, 0)
  return $anchorMin.AddMinutes($thresholdMinutes + 1).AddSeconds(5)
}

function Adjust-TriggerForQuietWindow($candidate, [datetime]$now, $settings) {
  if ($null -eq $candidate) { return $null }
  $target = [datetime]$candidate
  if (Test-InQuietWindow $target $settings.quietStart $settings.quietEnd) {
    $target = Get-QuietWindowResumeTime $target $settings.quietStart $settings.quietEnd
  }
  if ($null -eq $target -or $target -le $now) { return $null }
  return $target
}

function Read-HourlyState([string]$path, [string]$todayStr) {
  $state = @{
    firstWake          = $null
    lastNotifiedAt     = $null
    lastNotifiedAnchor = $null
  }
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $state }
  try {
    $raw = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
    $obj = $raw | ConvertFrom-Json
    if ($obj.date -eq $todayStr) {
      if ($obj.firstWake) {
        try { $state.firstWake = [datetime]::Parse([string]$obj.firstWake) } catch {}
      }
      if ($obj.lastNotifiedAt) {
        try { $state.lastNotifiedAt = [datetime]::Parse([string]$obj.lastNotifiedAt) } catch {}
      }
      if ($obj.lastNotifiedAnchor) {
        $state.lastNotifiedAnchor = [string]$obj.lastNotifiedAnchor
      }
    }
  } catch {
    # Ignore corrupt state file and start fresh for today.
  }
  return $state
}

function Write-HourlyState([string]$path, [string]$todayStr, [hashtable]$state) {
  $payload = [ordered]@{
    date = $todayStr
  }
  if ($null -ne $state.firstWake) {
    $payload["firstWake"] = ([datetime]$state.firstWake).ToString("yyyy-MM-ddTHH:mm:sszzz")
  }
  if ($null -ne $state.lastNotifiedAt) {
    $payload["lastNotifiedAt"] = ([datetime]$state.lastNotifiedAt).ToString("yyyy-MM-ddTHH:mm:sszzz")
  }
  if (-not [string]::IsNullOrWhiteSpace([string]$state.lastNotifiedAnchor)) {
    $payload["lastNotifiedAnchor"] = [string]$state.lastNotifiedAnchor
  }
  $json = $payload | ConvertTo-Json -Compress
  Write-Utf8Atomic $path $json
}

function Sync-HourlyTaskTriggers([string]$taskName, $desiredNextDt) {
  try {
    $existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($null -eq $existing) {
      return "task-missing"
    }
    $desiredNextStr = if ($null -ne $desiredNextDt) {
      ([datetime]$desiredNextDt).ToString("yyyy-MM-ddTHH:mm:ss")
    } else {
      $null
    }

    $preserved = New-Object System.Collections.Generic.List[object]
    $dynamicBoundaries = New-Object System.Collections.Generic.List[string]
    foreach ($tr in @($existing.Triggers)) {
      $typeName = $tr.CimClass.CimClassName
      $hasRepetition = ($null -ne $tr.Repetition -and -not [string]::IsNullOrWhiteSpace([string]$tr.Repetition.Interval))
      if ($typeName -eq "MSFT_TaskTimeTrigger" -and -not $hasRepetition) {
        try {
          $dt = [datetime]::Parse([string]$tr.StartBoundary)
          $dynamicBoundaries.Add($dt.ToString("yyyy-MM-ddTHH:mm:ss"))
        } catch {
          $dynamicBoundaries.Add([string]$tr.StartBoundary)
        }
      } else {
        $preserved.Add($tr)
      }
    }

    $matchesDesired = $false
    if ($null -eq $desiredNextStr -and $dynamicBoundaries.Count -eq 0) {
      $matchesDesired = $true
    } elseif ($null -ne $desiredNextStr -and $dynamicBoundaries.Count -eq 1 -and $dynamicBoundaries[0] -eq $desiredNextStr) {
      $matchesDesired = $true
    }
    if ($matchesDesired) {
      return "unchanged"
    }

    $triggers = New-Object System.Collections.Generic.List[object]
    foreach ($baseTr in $preserved) {
      $triggers.Add($baseTr)
    }
    if ($null -ne $desiredNextDt) {
      $triggers.Add((New-ScheduledTaskTrigger -Once -At ([datetime]$desiredNextDt)))
    }
    if ($triggers.Count -eq 0) {
      return "no-base-triggers"
    }
    Set-ScheduledTask -TaskName $taskName -Trigger $triggers.ToArray() | Out-Null
    return "updated"
  } catch {
    return ("error:" + ($_.Exception.Message -replace '\r?\n', ' '))
  }
}

function Write-ReminderLog([string]$path, [int]$maxLines, [datetime]$now, [hashtable]$data) {
  if ([string]::IsNullOrWhiteSpace($path)) { return }
  if ($maxLines -lt 1) { $maxLines = 200 }
  try {
    $parts = New-Object System.Collections.Generic.List[string]
    $parts.Add($now.ToString("yyyy-MM-ddTHH:mm:sszzz"))
    if ($data.ContainsKey("mode") -and $data["mode"] -eq "sync") { $parts.Add("mode=sync") }
    if ($data.ContainsKey("action")) { $parts.Add("action=" + $data["action"]) }
    if ($data.ContainsKey("reason")) { $parts.Add("reason=" + $data["reason"]) }
    if ($data.ContainsKey("diaryMtime")) { $parts.Add("mtime=" + $data["diaryMtime"]) }
    if ($data.ContainsKey("firstWake")) { $parts.Add("firstWake=" + $data["firstWake"]) }
    if ($data.ContainsKey("elapsedMinutes")) { $parts.Add("elapsed=" + $data["elapsedMinutes"] + "m") }
    if ($data.ContainsKey("quietStart") -and $data.ContainsKey("quietEnd")) {
      $parts.Add("quiet=" + $data["quietStart"] + "-" + $data["quietEnd"])
    }
    $taskUpd = if ($data.ContainsKey("taskUpdated")) { [string]$data["taskUpdated"] } else { "" }
    $logScheduleMeta = ($data.ContainsKey("mode") -and $data["mode"] -eq "sync") -or
      ($taskUpd -eq "updated" -or $taskUpd.StartsWith("error:"))
    if ($logScheduleMeta) {
      if ($data.ContainsKey("nextTrigger") -and -not [string]::IsNullOrWhiteSpace([string]$data["nextTrigger"])) {
        $parts.Add("nextTrigger=" + $data["nextTrigger"])
      }
      if (-not [string]::IsNullOrWhiteSpace($taskUpd)) {
        $parts.Add("taskUpdated=" + $taskUpd)
      }
    }
    if ($data.ContainsKey("error")) { $parts.Add("error=" + $data["error"]) }
    $entry = [string]::Join(" | ", $parts)

    $null = Invoke-WithFileLock $path 5000 {
      $lines = New-Object System.Collections.Generic.List[string]
      if (Test-Path -LiteralPath $path -PathType Leaf) {
        $existing = [System.IO.File]::ReadAllLines($path, [System.Text.Encoding]::UTF8)
        foreach ($line in $existing) {
          if (-not [string]::IsNullOrWhiteSpace($line)) {
            $lines.Add($line)
          }
        }
      }
      $lines.Add($entry)
      if ($lines.Count -gt $maxLines) {
        $startIdx = $lines.Count - $maxLines
        $trimmed = New-Object System.Collections.Generic.List[string]
        for ($i = $startIdx; $i -lt $lines.Count; $i++) {
          $trimmed.Add($lines[$i])
        }
        $lines = $trimmed
      }
      $content = ([string]::Join("`n", $lines)) + "`n"
      Write-Utf8Atomic $path $content
    }
  } catch {
    # Logging must never break reminder delivery.
  }
}

function Send-JournalToast([string]$title, [string]$body, [string]$uri) {
  $null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
  $null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]

  $escTitle = Escape-XmlText $title
  $escBody = Escape-XmlText $body
  $escUri = Escape-XmlText $uri
  $btnText = Escape-XmlText (Decode-U '\u6253\u5f00\u4eca\u65e5\u65e5\u8bb0')
  $dismissText = Escape-XmlText (Decode-U '\u5173\u95ed')

  $template = @"
<toast scenario="reminder" launch="$escUri" activationType="protocol">
  <visual>
    <binding template="ToastGeneric">
      <text>$escTitle</text>
      <text>$escBody</text>
    </binding>
  </visual>
  <actions>
    <action content="$btnText" arguments="$escUri" activationType="protocol" />
    <action content="$dismissText" arguments="dismiss" activationType="system" />
  </actions>
</toast>
"@

  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
  $xml.LoadXml($template)

  $appIds = @(
    "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe",
    "Microsoft.PowerShell_8wekyb3d8bbwe!App",
    "electron.app.Obsidian"
  )
  $lastError = $null
  foreach ($appId in $appIds) {
    try {
      try {
        [Windows.UI.Notifications.ToastNotificationManager]::History.Remove("journal-hourly", "obsidian-journal", $appId)
      } catch {
        # Ignore when no previous toast exists.
      }
      $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
      $toast.Tag = "journal-hourly"
      $toast.Group = "obsidian-journal"
      $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
      $notifier.Show($toast)
      return $appId
    } catch {
      $lastError = $_
    }
  }
  if ($lastError) { throw $lastError }
}

$customStateFile = -not [string]::IsNullOrWhiteSpace($StateFile)
$customLogFile = -not [string]::IsNullOrWhiteSpace($LogFile)

$VaultPath = Normalize-AbsPath $VaultPath
if (-not $customStateFile) {
  $StateFile = Join-Path $env:LOCALAPPDATA "ObsidianJournalReminder\state.json"
}
$StateFile = Normalize-AbsPath $StateFile
if (-not $customLogFile -and -not $DryRun) {
  $LogFile = Join-Path ([System.IO.Path]::GetDirectoryName($StateFile)) "reminder.log"
}
if (-not [string]::IsNullOrWhiteSpace($LogFile)) {
  $LogFile = Normalize-AbsPath $LogFile
}

$now = if (-not [string]::IsNullOrWhiteSpace($NowOverride)) {
  [datetime]::Parse($NowOverride)
} else {
  Get-Date
}
$todayStr = $now.ToString("yyyy-MM-dd")
$vaultName = Split-Path -Leaf ($VaultPath.TrimEnd('\', '/'))
$protocolUri = "obsidian://journal-today?vault=" + [System.Uri]::EscapeDataString($vaultName)
$titleText = Decode-U '\u5199\u65e5\u8bb0\u63d0\u9192'

function Emit-Result([hashtable]$data) {
  Write-ReminderLog $LogFile $MaxLogLines $now $data
  if ($DryRun) {
    $data | ConvertTo-Json -Compress
  }
}

function Invoke-Notify([string]$body, [hashtable]$payload) {
  if ($DryRun) {
    $payload["appId"] = "dry-run"
    Emit-Result $payload
    return
  }
  try {
    $payload["appId"] = Send-JournalToast $titleText $body $protocolUri
    Emit-Result $payload
  } catch {
    $errData = @{
      action = "error"
      reason = $payload["reason"]
      error  = ($_.Exception.Message -replace '\r?\n', ' ')
    }
    if ($payload.ContainsKey("diaryMtime")) { $errData["diaryMtime"] = $payload["diaryMtime"] }
    if ($payload.ContainsKey("elapsedMinutes")) { $errData["elapsedMinutes"] = $payload["elapsedMinutes"] }
    Write-ReminderLog $LogFile $MaxLogLines $now $errData
    throw
  }
}

function Format-NextTriggerLabel($dt) {
  if ($null -eq $dt) { return "none" }
  return ([datetime]$dt).ToString("yyyy-MM-ddTHH:mm:ss")
}

function Apply-ScheduleUpdate($desiredNextDt) {
  if ($DryRun -or $SkipTaskUpdate) {
    return "skipped"
  }
  return Sync-HourlyTaskTriggers $TaskName $desiredNextDt
}

function Test-InNotifyCooldown($state, [string]$anchorKey, [datetime]$now, [int]$repeatMinutes) {
  if ($null -eq $state -or $null -eq $state.lastNotifiedAt) { return $false }
  if ([string]$state.lastNotifiedAnchor -ne $anchorKey) { return $false }
  $sinceSec = ($now - [datetime]$state.lastNotifiedAt).TotalSeconds
  $cooldownSec = [math]::Max(60, ($repeatMinutes * 60) - 30)
  return ($sinceSec -ge 0 -and $sinceSec -lt $cooldownSec)
}

function Get-PendingSyncTriggerTime([datetime]$anchorTime, $state, [string]$anchorKey, [datetime]$now, [int]$thresholdMinutes, [int]$repeatMinutes, $settings) {
  if ($null -ne $state -and $null -ne $state.lastNotifiedAt -and [string]$state.lastNotifiedAnchor -eq $anchorKey) {
    $pendingRepeat = Adjust-TriggerForQuietWindow (([datetime]$state.lastNotifiedAt).AddMinutes($repeatMinutes)) $now $settings
    if ($null -ne $pendingRepeat) { return $pendingRepeat }
  }
  return Adjust-TriggerForQuietWindow (Get-NextDueTriggerTime $anchorTime $thresholdMinutes) $now $settings
}

if ($ForceNotify) {
  $body = Decode-U '\u8fd9\u662f\u4e00\u6761\u6d4b\u8bd5\u63d0\u9192\uff0c\u70b9\u51fb\u53ef\u76f4\u63a5\u6253\u5f00\u4eca\u65e5\u65e5\u8bb0\u3002'
  Invoke-Notify $body @{ mode = $Mode; action = "notify"; reason = "force"; uri = $protocolUri; body = $body }
  exit 0
}

# Fallback sync for todo due-before reminders runs in scheduled run mode before hourly DND / quiet-window exits.
if ($Mode -eq "run" -and -not $DryRun) {
  try {
    $todoScript = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "todo-reminder.ps1"
    if (Test-Path -LiteralPath $todoScript -PathType Leaf) {
      $todoArgs = @{
        VaultPath = $VaultPath
        TaskName  = $TodoTaskName
        Mode      = "sync"
      }
      if ($customStateFile) {
        $todoArgs["StateFile"] = Join-Path ([System.IO.Path]::GetDirectoryName($StateFile)) "todo-state.json"
      }
      if ($customLogFile) {
        $todoArgs["LogFile"] = Join-Path ([System.IO.Path]::GetDirectoryName($LogFile)) "todo-reminder.log"
      }
      $global:LASTEXITCODE = 0
      & $todoScript @todoArgs
      if ($LASTEXITCODE -ne 0) {
        Write-ReminderLog $LogFile $MaxLogLines $now @{
          action = "error"
          reason = "todo-fallback-error"
          error  = "todo-reminder exited with code $LASTEXITCODE"
        }
      }
    }
  } catch {
    # Todo reminder fallback must never interrupt hourly diary reminder.
    Write-ReminderLog $LogFile $MaxLogLines $now @{
      action = "error"
      reason = "todo-fallback-error"
      error  = ($_.Exception.Message -replace '\r?\n', ' ')
    }
  }
}

$settings = Read-PluginSettings $VaultPath
if (-not $settings.hourlyReminder) {
  $taskUpd = Invoke-WithFileLock $StateFile 5000 { Apply-ScheduleUpdate $null }
  Emit-Result @{ mode = $Mode; action = "skip"; reason = "disabled"; nextTrigger = "none"; taskUpdated = $taskUpd }
  exit 0
}
if ($settings.doNotDisturb) {
  $taskUpd = Invoke-WithFileLock $StateFile 5000 { Apply-ScheduleUpdate $null }
  Emit-Result @{ mode = $Mode; action = "skip"; reason = "dnd"; nextTrigger = "none"; taskUpdated = $taskUpd }
  exit 0
}
if (Test-InQuietWindow $now $settings.quietStart $settings.quietEnd) {
  $resumeAt = Get-QuietWindowResumeTime $now $settings.quietStart $settings.quietEnd
  if ($null -ne $resumeAt -and $resumeAt -le $now) { $resumeAt = $null }
  $taskUpd = Invoke-WithFileLock $StateFile 5000 { Apply-ScheduleUpdate $resumeAt }
  Emit-Result @{
    mode        = $Mode
    action      = "skip"
    reason      = "quiet-window"
    quietStart  = $settings.quietStart
    quietEnd    = $settings.quietEnd
    nextTrigger = (Format-NextTriggerLabel $resumeAt)
    taskUpdated = $taskUpd
  }
  exit 0
}

$diary = Find-TodayDiary $VaultPath $settings.diaryFolder $now

$outcome = Invoke-WithFileLock $StateFile 5000 {
  $state = Read-HourlyState $StateFile $todayStr

  if ($null -ne $diary) {
    $diaryMtimeStr = $diary.LastWriteTime.ToString("yyyy-MM-ddTHH:mm:sszzz")
    $anchorKey = "diary:" + $diaryMtimeStr
    $elapsedMin = ($now - $diary.LastWriteTime).TotalMinutes
    if ($elapsedMin -lt $ThresholdMinutes) {
      $nextAt = Adjust-TriggerForQuietWindow (Get-NextDueTriggerTime $diary.LastWriteTime $ThresholdMinutes) $now $settings
      $taskUpd = Apply-ScheduleUpdate $nextAt
      return @{
        notify  = $false
        payload = @{
          mode           = $Mode
          action         = "skip"
          reason         = "recent-edit"
          diaryPath      = $diary.FullName
          diaryMtime     = $diaryMtimeStr
          elapsedMinutes = [math]::Round($elapsedMin, 2)
          nextTrigger    = (Format-NextTriggerLabel $nextAt)
          taskUpdated    = $taskUpd
        }
      }
    }

    if (Test-InNotifyCooldown $state $anchorKey $now $RepeatNotifyMinutes) {
      $nextAt = Adjust-TriggerForQuietWindow (([datetime]$state.lastNotifiedAt).AddMinutes($RepeatNotifyMinutes)) $now $settings
      $taskUpd = Apply-ScheduleUpdate $nextAt
      return @{
        notify  = $false
        payload = @{
          mode           = $Mode
          action         = "skip"
          reason         = "notify-cooldown"
          diaryPath      = $diary.FullName
          diaryMtime     = $diaryMtimeStr
          elapsedMinutes = [math]::Round($elapsedMin, 2)
          nextTrigger    = (Format-NextTriggerLabel $nextAt)
          taskUpdated    = $taskUpd
        }
      }
    }

    if ($Mode -eq "sync") {
      $pendingNext = Get-PendingSyncTriggerTime $diary.LastWriteTime $state $anchorKey $now $ThresholdMinutes $RepeatNotifyMinutes $settings
      $taskUpd = Apply-ScheduleUpdate $pendingNext
      return @{
        notify  = $false
        payload = @{
          mode           = $Mode
          action         = "sync"
          reason         = "diary-stale-deferred"
          diaryPath      = $diary.FullName
          diaryMtime     = $diaryMtimeStr
          elapsedMinutes = [math]::Round($elapsedMin, 2)
          nextTrigger    = (Format-NextTriggerLabel $pendingNext)
          taskUpdated    = $taskUpd
        }
      }
    }

    $elapsedLabel = Format-ElapsedText $elapsedMin
    $body = (Decode-U '\u8ddd\u4e0a\u6b21\u66f4\u65b0\u4eca\u65e5\u65e5\u8bb0\u5df2\u8fc7 ') + $elapsedLabel + (Decode-U '\uff0c\u70b9\u51fb\u8bb0\u4e00\u7b14\u521a\u8fc7\u53bb\u7684\u65f6\u95f4\u3002')
    $nextAt = Adjust-TriggerForQuietWindow ($now.AddMinutes($RepeatNotifyMinutes)) $now $settings
    $payload = @{
      mode           = $Mode
      action         = "notify"
      reason         = "diary-stale"
      diaryPath      = $diary.FullName
      diaryMtime     = $diaryMtimeStr
      elapsedMinutes = [math]::Round($elapsedMin, 2)
      nextTrigger    = (Format-NextTriggerLabel $nextAt)
      uri            = $protocolUri
      body           = $body
    }
    if (-not $DryRun) {
      try {
        $payload["appId"] = Send-JournalToast $titleText $body $protocolUri
      } catch {
        $errData = @{
          action         = "error"
          reason         = "diary-stale"
          diaryMtime     = $diaryMtimeStr
          elapsedMinutes = [math]::Round($elapsedMin, 2)
          error          = ($_.Exception.Message -replace '\r?\n', ' ')
        }
        Write-ReminderLog $LogFile $MaxLogLines $now $errData
        throw
      }
      $state.lastNotifiedAt = $now
      $state.lastNotifiedAnchor = $anchorKey
      Write-HourlyState $StateFile $todayStr $state
    } else {
      $payload["appId"] = "dry-run"
    }
    $payload["taskUpdated"] = Apply-ScheduleUpdate $nextAt
    return @{ notify = $true; payload = $payload }
  }

  $firstWake = $state.firstWake
  if ($null -eq $firstWake) {
    $firstWake = $now
    $state.firstWake = $firstWake
    if (-not $DryRun -or $customStateFile) {
      Write-HourlyState $StateFile $todayStr $state
    }
  }
  $firstWakeStr = $firstWake.ToString("yyyy-MM-ddTHH:mm:sszzz")
  $anchorKey = "wake:" + $firstWakeStr
  $wakeElapsedMin = ($now - $firstWake).TotalMinutes
  if ($wakeElapsedMin -lt $ThresholdMinutes) {
    $nextAt = Adjust-TriggerForQuietWindow (Get-NextDueTriggerTime $firstWake $ThresholdMinutes) $now $settings
    $taskUpd = Apply-ScheduleUpdate $nextAt
    return @{
      notify  = $false
      payload = @{
        mode           = $Mode
        action         = "skip"
        reason         = "awaiting-first-diary"
        firstWake      = $firstWakeStr
        elapsedMinutes = [math]::Round($wakeElapsedMin, 2)
        nextTrigger    = (Format-NextTriggerLabel $nextAt)
        taskUpdated    = $taskUpd
      }
    }
  }

  if (Test-InNotifyCooldown $state $anchorKey $now $RepeatNotifyMinutes) {
    $nextAt = Adjust-TriggerForQuietWindow (([datetime]$state.lastNotifiedAt).AddMinutes($RepeatNotifyMinutes)) $now $settings
    $taskUpd = Apply-ScheduleUpdate $nextAt
    return @{
      notify  = $false
      payload = @{
        mode           = $Mode
        action         = "skip"
        reason         = "notify-cooldown"
        firstWake      = $firstWakeStr
        elapsedMinutes = [math]::Round($wakeElapsedMin, 2)
        nextTrigger    = (Format-NextTriggerLabel $nextAt)
        taskUpdated    = $taskUpd
      }
    }
  }

  if ($Mode -eq "sync") {
    $pendingNext = Get-PendingSyncTriggerTime $firstWake $state $anchorKey $now $ThresholdMinutes $RepeatNotifyMinutes $settings
    $taskUpd = Apply-ScheduleUpdate $pendingNext
    return @{
      notify  = $false
      payload = @{
        mode           = $Mode
        action         = "sync"
        reason         = "missing-diary-deferred"
        firstWake      = $firstWakeStr
        elapsedMinutes = [math]::Round($wakeElapsedMin, 2)
        nextTrigger    = (Format-NextTriggerLabel $pendingNext)
        taskUpdated    = $taskUpd
      }
    }
  }

  $elapsedLabel = Format-ElapsedText $wakeElapsedMin
  $body = (Decode-U '\u4eca\u5929\u5c1a\u672a\u521b\u5efa\u65e5\u8bb0\uff08\u5df2\u8fc7 ') + $elapsedLabel + (Decode-U '\uff09\uff0c\u70b9\u51fb\u6253\u5f00\u4eca\u65e5\u65e5\u8bb0\u3002')
  $nextAt = Adjust-TriggerForQuietWindow ($now.AddMinutes($RepeatNotifyMinutes)) $now $settings
  $payload = @{
    mode           = $Mode
    action         = "notify"
    reason         = "missing-diary-stale"
    firstWake      = $firstWakeStr
    elapsedMinutes = [math]::Round($wakeElapsedMin, 2)
    nextTrigger    = (Format-NextTriggerLabel $nextAt)
    uri            = $protocolUri
    body           = $body
  }
  if (-not $DryRun) {
    try {
      $payload["appId"] = Send-JournalToast $titleText $body $protocolUri
    } catch {
      $errData = @{
        action         = "error"
        reason         = "missing-diary-stale"
        firstWake      = $firstWakeStr
        elapsedMinutes = [math]::Round($wakeElapsedMin, 2)
        error          = ($_.Exception.Message -replace '\r?\n', ' ')
      }
      Write-ReminderLog $LogFile $MaxLogLines $now $errData
      throw
    }
    $state.lastNotifiedAt = $now
    $state.lastNotifiedAnchor = $anchorKey
    Write-HourlyState $StateFile $todayStr $state
  } else {
    $payload["appId"] = "dry-run"
  }
  $payload["taskUpdated"] = Apply-ScheduleUpdate $nextAt
  return @{ notify = $true; payload = $payload }
}

Emit-Result $outcome.payload
exit 0
