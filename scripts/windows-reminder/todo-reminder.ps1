param(
  [string]$VaultPath = "",
  [ValidateSet("run", "sync")]
  [string]$Mode = "run",
  [string]$TaskName = "ObsidianJournalTodoReminder",
  [string]$StateFile = "",
  [string]$LogFile = "",
  [int]$MaxLogLines = 200,
  [int]$CatchUpGraceMinutes = 2,
  [string]$NowOverride = "",
  [string]$NodeExe = "",
  [string]$ScheduleCli = "",
  [switch]$SkipTaskUpdate,
  [switch]$DryRun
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

function Format-Win32Arg([string]$value) {
  if ($null -eq $value) { return '""' }
  $clean = $value
  if ($clean -notmatch '^[A-Za-z]:\\$') {
    $clean = $clean.TrimEnd('\')
  }
  if ($clean.Length -eq 0) { return '""' }
  $sb = New-Object System.Text.StringBuilder
  $null = $sb.Append('"')
  $bsCount = 0
  foreach ($ch in $clean.ToCharArray()) {
    if ($ch -eq '\') {
      $bsCount++
    } elseif ($ch -eq '"') {
      $null = $sb.Append('\', $bsCount * 2 + 1)
      $null = $sb.Append('"')
      $bsCount = 0
    } else {
      if ($bsCount -gt 0) {
        $null = $sb.Append('\', $bsCount)
        $bsCount = 0
      }
      $null = $sb.Append($ch)
    }
  }
  if ($bsCount -gt 0) {
    $null = $sb.Append('\', $bsCount * 2)
  }
  $null = $sb.Append('"')
  return $sb.ToString()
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

function Resolve-NodePath([string]$explicitPath) {
  if (-not [string]::IsNullOrWhiteSpace($explicitPath)) {
    $normExplicit = Normalize-AbsPath $explicitPath
    if (Test-Path -LiteralPath $normExplicit -PathType Leaf) {
      return $normExplicit
    }
    if (Test-Path -LiteralPath $explicitPath -PathType Leaf) {
      return $explicitPath
    }
  }
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  $cmd2 = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd2 -and $cmd2.Source) { return $cmd2.Source }
  $candidates = @(
    "C:\Program Files\nodejs\node.exe",
    (Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe")
  )
  foreach ($cand in $candidates) {
    if ($cand -and (Test-Path -LiteralPath $cand -PathType Leaf)) { return $cand }
  }
  throw "node.exe not found in PATH or standard install locations."
}

function Write-TodoLog([string]$path, [int]$maxLines, [datetime]$now, [System.Collections.IDictionary]$data) {
  if ([string]::IsNullOrWhiteSpace($path)) { return }
  if ($maxLines -lt 1) { $maxLines = 200 }
  try {
    $parts = New-Object System.Collections.Generic.List[string]
    $parts.Add($now.ToString("yyyy-MM-ddTHH:mm:sszzz"))
    foreach ($key in @("mode", "action", "reason", "dueCount", "sentCount", "failedCount", "nextTrigger", "taskUpdated", "error")) {
      if ($data.Contains($key) -and $null -ne $data[$key] -and [string]$data[$key] -ne "") {
        $parts.Add($key + "=" + [string]$data[$key])
      }
    }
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

function Read-SentState([string]$path, [string]$todayStr) {
  $map = @{}
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $map }
  try {
    $raw = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
    $obj = $raw | ConvertFrom-Json
    if ($obj.date -eq $todayStr -and $null -ne $obj.sentIds) {
      foreach ($id in @($obj.sentIds)) {
        if (-not [string]::IsNullOrWhiteSpace([string]$id)) {
          $map[[string]$id] = $true
        }
      }
    }
  } catch {
    # Ignore corrupt state file and start fresh for today.
  }
  return $map
}

function Write-SentState([string]$path, [string]$todayStr, [hashtable]$sentMap) {
  $arr = @($sentMap.Keys | Sort-Object)
  $payload = [ordered]@{
    date    = $todayStr
    sentIds = @($arr)
  } | ConvertTo-Json -Compress
  Write-Utf8Atomic $path $payload
}

function Get-ToastTag([string]$id) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($id))
    $hex = -join ($bytes[0..7] | ForEach-Object { $_.ToString("x2") })
    return "todo-" + $hex
  } finally {
    $sha.Dispose()
  }
}

function Build-TodoToastText($item, [int]$nowMin) {
  $isEnd = ($item.mode -eq "end")
  $title = if ($isEnd) {
    Decode-U '\u5f85\u529e\u622a\u6b62\u63d0\u9192'
  } else {
    Decode-U '\u5f85\u529e\u5f00\u59cb\u63d0\u9192'
  }
  $left = [int]$item.targetMin - $nowMin
  $verb = if ($isEnd) { Decode-U '\u622a\u6b62' } else { Decode-U '\u5f00\u59cb' }
  $openBracket = Decode-U '\u300c'
  $closeBracket = Decode-U '\u300d'
  $nameText = $openBracket + [string]$item.displayTitle + $closeBracket
  if ($left -gt 0) {
    $body = $nameText + (Decode-U '\u5c06\u4e8e ') + [string]$item.targetTime + " " + $verb + (Decode-U '\uff08\u8fd8\u5269 ') + $left + (Decode-U ' \u5206\u949f\uff09\u3002')
  } elseif ($left -eq 0) {
    $body = $nameText + (Decode-U '\u5df2\u5230 ') + [string]$item.targetTime + " " + $verb + (Decode-U '\u65f6\u95f4\u3002')
  } else {
    $over = -$left
    $body = $nameText + " " + [string]$item.targetTime + " " + $verb + (Decode-U '\u65f6\u95f4\u5df2\u8fc7 ') + $over + (Decode-U ' \u5206\u949f\u3002')
  }
  return @{ title = $title; body = $body }
}

function Send-TodoToast([string]$tag, [string]$title, [string]$body, [string]$uri) {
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
        [Windows.UI.Notifications.ToastNotificationManager]::History.Remove($tag, "obsidian-journal-todo", $appId)
      } catch {
        # Ignore when no previous toast exists.
      }
      $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
      $toast.Tag = $tag
      $toast.Group = "obsidian-journal-todo"
      $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
      $notifier.Show($toast)
      return $appId
    } catch {
      $lastError = $_
    }
  }
  if ($lastError) { throw $lastError }
}

function Invoke-ScheduleCli([string]$nodePath, [string]$cliPath, [string]$vaultRoot, [string]$dateStr) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $nodePath
  $psi.Arguments = (Format-Win32Arg $cliPath) + " --vault " + (Format-Win32Arg $vaultRoot) + " --date " + (Format-Win32Arg $dateStr)
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $proc = [System.Diagnostics.Process]::Start($psi)
  $stdout = $proc.StandardOutput.ReadToEnd()
  $stderr = $proc.StandardError.ReadToEnd()
  $proc.WaitForExit()
  if ($proc.ExitCode -ne 0) {
    throw ("todo-schedule CLI failed (exit " + $proc.ExitCode + "): " + ($stderr -replace '\r?\n', ' '))
  }
  if ([string]::IsNullOrWhiteSpace($stdout)) {
    throw "todo-schedule CLI returned empty output."
  }
  return ($stdout | ConvertFrom-Json)
}

function Sync-ScheduledTaskTriggers([string]$taskName, [datetime]$now, $nextTriggerMin) {
  $existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if ($null -eq $existing) {
    return "task-missing"
  }
  $desiredNextStr = $null
  $desiredNextDt = $null
  if ($null -ne $nextTriggerMin) {
    $dayStart = [datetime]::new($now.Year, $now.Month, $now.Day, 0, 0, 0)
    $desiredNextDt = $dayStart.AddMinutes([int]$nextTriggerMin)
    $desiredNextStr = $desiredNextDt.ToString("yyyy-MM-ddTHH:mm:00")
  }

  $hasDailyMidnight = $false
  $onceBoundaries = New-Object System.Collections.Generic.List[string]
  foreach ($tr in @($existing.Triggers)) {
    $typeName = $tr.CimClass.CimClassName
    if ($typeName -eq "MSFT_TaskDailyTrigger") {
      try {
        $dt = [datetime]::Parse([string]$tr.StartBoundary)
        if ($dt.Hour -eq 0 -and $dt.Minute -eq 0) {
          $hasDailyMidnight = $true
        }
      } catch {}
    } elseif ($typeName -eq "MSFT_TaskTimeTrigger") {
      try {
        $dt = [datetime]::Parse([string]$tr.StartBoundary)
        $onceBoundaries.Add($dt.ToString("yyyy-MM-ddTHH:mm:00"))
      } catch {}
    }
  }

  $matchesDesired = $false
  if ($hasDailyMidnight) {
    if ($null -eq $desiredNextStr -and $onceBoundaries.Count -eq 0 -and @($existing.Triggers).Count -eq 1) {
      $matchesDesired = $true
    } elseif ($null -ne $desiredNextStr -and $onceBoundaries.Count -eq 1 -and $onceBoundaries[0] -eq $desiredNextStr -and @($existing.Triggers).Count -eq 2) {
      $matchesDesired = $true
    }
  }
  if ($matchesDesired) {
    return "unchanged"
  }

  $triggers = New-Object System.Collections.Generic.List[object]
  $midnight = [datetime]::new($now.Year, $now.Month, $now.Day, 0, 0, 0)
  $triggers.Add((New-ScheduledTaskTrigger -Daily -At $midnight))
  if ($null -ne $desiredNextDt) {
    $triggers.Add((New-ScheduledTaskTrigger -Once -At $desiredNextDt))
  }
  Set-ScheduledTask -TaskName $taskName -Trigger $triggers.ToArray() | Out-Null
  return "updated"
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$VaultPath = Normalize-AbsPath $VaultPath
if ([string]::IsNullOrWhiteSpace($ScheduleCli)) {
  $ScheduleCli = Join-Path $scriptDir "todo-schedule.cjs"
} else {
  $ScheduleCli = Normalize-AbsPath $ScheduleCli
}
if ([string]::IsNullOrWhiteSpace($StateFile)) {
  $StateFile = Join-Path $env:LOCALAPPDATA "ObsidianJournalReminder\todo-state.json"
}
$StateFile = Normalize-AbsPath $StateFile
if ([string]::IsNullOrWhiteSpace($LogFile) -and -not $DryRun) {
  $LogFile = Join-Path ([System.IO.Path]::GetDirectoryName($StateFile)) "todo-reminder.log"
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
$nowMin = ($now.Hour * 60) + $now.Minute
$vaultName = Split-Path -Leaf ($VaultPath.TrimEnd('\', '/'))
$protocolUri = "obsidian://journal-today?vault=" + [System.Uri]::EscapeDataString($vaultName)

try {
  $nodePath = Resolve-NodePath $NodeExe
  if (-not (Test-Path -LiteralPath $ScheduleCli -PathType Leaf)) {
    throw "Missing schedule CLI: $ScheduleCli"
  }
  $schedule = Invoke-ScheduleCli $nodePath $ScheduleCli $VaultPath $todayStr
  $items = if ($null -ne $schedule -and $null -ne $schedule.items) {
    @($schedule.items | Where-Object { $null -ne $_ -and -not [string]::IsNullOrWhiteSpace([string]$_.id) })
  } else {
    @()
  }

  $locked = Invoke-WithFileLock $StateFile 5000 {
    $sentMap = Read-SentState $StateFile $todayStr

    $dueItems = New-Object System.Collections.Generic.List[object]
    $nextTriggerMin = $null

    foreach ($item in $items) {
      if ($null -eq $item.triggerMin -or $null -eq $item.targetMin) { continue }
      $itemId = [string]$item.id
      if ($sentMap.ContainsKey($itemId)) { continue }
      $trig = [int]$item.triggerMin
      $targ = [int]$item.targetMin
      $latestCatchUp = [math]::Max($targ, $trig + $CatchUpGraceMinutes)
      if ($trig -le $nowMin -and $nowMin -le $latestCatchUp) {
        $dueItems.Add($item)
      } elseif ($trig -gt $nowMin) {
        if ($null -eq $nextTriggerMin -or $trig -lt $nextTriggerMin) {
          $nextTriggerMin = $trig
        }
      }
    }

    $sentRecords = New-Object System.Collections.Generic.List[object]
    $failedRecords = New-Object System.Collections.Generic.List[object]
    foreach ($due in $dueItems) {
      $dueId = [string]$due.id
      $msg = Build-TodoToastText $due $nowMin
      $tag = Get-ToastTag $dueId
      try {
        $appId = "dry-run"
        if (-not $DryRun) {
          $appId = Send-TodoToast $tag $msg.title $msg.body $protocolUri
        }
        $sentMap[$dueId] = $true
        if (-not $DryRun) {
          Write-SentState $StateFile $todayStr $sentMap
        }
        $sentRecords.Add([ordered]@{
          id          = $dueId
          title       = [string]$due.displayTitle
          mode        = [string]$due.mode
          targetTime  = [string]$due.targetTime
          triggerTime = [string]$due.triggerTime
          toastTitle  = $msg.title
          toastBody   = $msg.body
          tag         = $tag
          appId       = $appId
        })
      } catch {
        $itemErr = ($_.Exception.Message -replace '\r?\n', ' ')
        $failedRecords.Add([ordered]@{
          id    = $dueId
          title = [string]$due.displayTitle
          error = $itemErr
        })
        Write-TodoLog $LogFile $MaxLogLines $now @{
          mode   = $Mode
          action = "error"
          reason = "toast-send-failed"
          error  = ("id=" + $dueId + " " + $itemErr)
        }
      }
    }

    $taskStatus = "skipped"
    if (-not $DryRun -and -not $SkipTaskUpdate) {
      $taskStatus = Sync-ScheduledTaskTriggers $TaskName $now $nextTriggerMin
    }

    return [ordered]@{
      dueCount       = $dueItems.Count
      sentRecords    = $sentRecords
      failedRecords  = $failedRecords
      nextTriggerMin = $nextTriggerMin
      taskStatus     = $taskStatus
    }
  }

  $sentRecords = $locked.sentRecords
  $failedRecords = $locked.failedRecords
  $nextTriggerMin = $locked.nextTriggerMin
  $taskStatus = $locked.taskStatus

  $nextTriggerLabel = if ($null -ne $nextTriggerMin) {
    ("{0:D2}:{1:D2}" -f [int][math]::Floor($nextTriggerMin / 60), ($nextTriggerMin % 60))
  } else {
    "none"
  }

  $actionLabel = if ($failedRecords.Count -gt 0 -and $sentRecords.Count -gt 0) {
    "partial-error"
  } elseif ($failedRecords.Count -gt 0) {
    "error"
  } elseif ($sentRecords.Count -gt 0) {
    "notify"
  } else {
    "sync"
  }
  $reasonLabel = "all-passed"
  if ($items.Count -eq 0) {
    $reasonLabel = "no-reminders"
  } elseif ($failedRecords.Count -gt 0 -and $sentRecords.Count -gt 0) {
    $reasonLabel = "partial-send-failed"
  } elseif ($failedRecords.Count -gt 0) {
    $reasonLabel = "send-failed"
  } elseif ($sentRecords.Count -gt 0) {
    $reasonLabel = "due-sent"
  } elseif ($null -ne $nextTriggerMin) {
    $reasonLabel = "armed-next"
  }

  $result = [ordered]@{
    mode        = $Mode
    date        = $todayStr
    nowMin      = $nowMin
    action      = $actionLabel
    reason      = $reasonLabel
    dueCount    = $locked.dueCount
    sentCount   = $sentRecords.Count
    failedCount = $failedRecords.Count
    nextTrigger = $nextTriggerLabel
    taskUpdated = $taskStatus
    uri         = $protocolUri
    sent        = $sentRecords.ToArray()
    failed      = $failedRecords.ToArray()
  }

  Write-TodoLog $LogFile $MaxLogLines $now $result
  if ($DryRun) {
    $result | ConvertTo-Json -Depth 5 -Compress
  }
  if ($failedRecords.Count -gt 0) {
    exit 1
  }
  exit 0
} catch {
  $errMsg = ($_.Exception.Message -replace '\r?\n', ' ')
  Write-TodoLog $LogFile $MaxLogLines $now @{
    mode   = $Mode
    action = "error"
    reason = "exception"
    error  = $errMsg
  }
  throw
}
