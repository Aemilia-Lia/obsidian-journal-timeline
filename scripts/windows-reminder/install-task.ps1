param(
  [string]$TaskName = "ObsidianJournalHourlyReminder",
  [string]$TodoTaskName = "ObsidianJournalTodoReminder",
  [int]$IntervalMinutes = 15,
  [string]$VaultPath = ""
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($VaultPath)) {
  $VaultPath = $env:OBSIDIAN_VAULT_PATH
}
if ([string]::IsNullOrWhiteSpace($VaultPath)) {
  throw 'Please specify your Obsidian vault path via -VaultPath "C:\path\to\your\vault" or set OBSIDIAN_VAULT_PATH.'
}

function Normalize-TaskArg([string]$text) {
  if ($null -eq $text) { return "" }
  $clean = $text.Replace('"', '')
  if ($clean -match '^[A-Za-z]:\\+$') {
    return $clean.Substring(0, 3)
  }
  return $clean.TrimEnd('\', '/')
}

function Format-Win32ArgForCmd([string]$text) {
  $clean = Normalize-TaskArg $text
  if ($clean -match '^[A-Za-z]:\\$') {
    return $clean + '\'
  }
  return $clean
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$vbsPath = Join-Path $scriptDir "run-hidden.vbs"
$journalPsPath = Join-Path $scriptDir "journal-reminder.ps1"
$todoVbsPath = Join-Path $scriptDir "run-todo-hidden.vbs"
$todoPsPath = Join-Path $scriptDir "todo-reminder.ps1"

$VaultPath = Normalize-TaskArg $VaultPath
if (-not [string]::IsNullOrWhiteSpace($VaultPath)) {
  $VaultPath = Normalize-TaskArg ($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($VaultPath))
}
$TaskName = Normalize-TaskArg $TaskName
$TodoTaskName = Normalize-TaskArg $TodoTaskName
$vbsPathArg = Format-Win32ArgForCmd $vbsPath
$journalPsPathArg = Format-Win32ArgForCmd $journalPsPath
$todoVbsPathArg = Format-Win32ArgForCmd $todoVbsPath
$psPathArg = Format-Win32ArgForCmd $todoPsPath
$vaultArg = Format-Win32ArgForCmd $VaultPath
$taskArg = Format-Win32ArgForCmd $TodoTaskName
$hourlyTaskArg = Format-Win32ArgForCmd $TaskName

if (-not (Test-Path -LiteralPath $vbsPath -PathType Leaf)) {
  throw "Missing launcher script: $vbsPath"
}
if (-not (Test-Path -LiteralPath $journalPsPath -PathType Leaf)) {
  throw "Missing journal reminder script: $journalPsPath"
}
if (-not (Test-Path -LiteralPath $todoVbsPath -PathType Leaf)) {
  throw "Missing todo launcher script: $todoVbsPath"
}
if (-not (Test-Path -LiteralPath $todoPsPath -PathType Leaf)) {
  throw "Missing todo reminder script: $todoPsPath"
}

$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 2)

$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

# 1. Hourly diary reminder task (dynamic +60m trigger + 15-min fallback polling, forwards custom VaultPath, TodoTaskName & TaskName)
$hourlyAction = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "//B //NoLogo `"$vbsPathArg`" `"$vaultArg`" `"$taskArg`" `"$hourlyTaskArg`""
$triggerPeriodic = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
  -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
$triggerLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $hourlyAction `
  -Trigger @($triggerPeriodic, $triggerLogon) `
  -Settings $settings `
  -Principal $principal `
  -Description "Obsidian journal hourly reminder (dynamic +60m trigger with 15-min fallback, zero background daemon)." `
  -Force | Out-Null

# 2. Exact-minute todo reminder task (daily 00:00 + dynamic next reminder trigger, forwards custom VaultPath & TodoTaskName)
$todoAction = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "//B //NoLogo `"$todoVbsPathArg`" run `"$vaultArg`" `"$taskArg`""
$todayMidnight = (Get-Date).Date
$triggerMidnight = New-ScheduledTaskTrigger -Daily -At $todayMidnight

Register-ScheduledTask `
  -TaskName $TodoTaskName `
  -Action $todoAction `
  -Trigger @($triggerMidnight) `
  -Settings $settings `
  -Principal $principal `
  -Description "Obsidian journal exact-minute todo reminder (00:00 rollover + dynamic next trigger, zero polling)." `
  -Force | Out-Null

function ConvertTo-VbsStringExpr([string]$text) {
  $parts = New-Object System.Collections.Generic.List[string]
  $buf = New-Object System.Text.StringBuilder
  foreach ($ch in $text.ToCharArray()) {
    $code = [int][char]$ch
    if ($code -eq 34) {
      $null = $buf.Append('""')
    } elseif ($code -ge 32 -and $code -le 126) {
      $null = $buf.Append($ch)
    } else {
      if ($buf.Length -gt 0) {
        $parts.Add('"' + $buf.ToString() + '"')
        $null = $buf.Clear()
      }
      $parts.Add("ChrW($code)")
    }
  }
  if ($buf.Length -gt 0 -or $parts.Count -eq 0) {
    $parts.Add('"' + $buf.ToString() + '"')
  }
  return [string]::Join(" & ", $parts)
}

# 3. Install hidden sync launchers into %LOCALAPPDATA% for desktop Obsidian instant refresh
$stateDir = Join-Path $env:LOCALAPPDATA "ObsidianJournalReminder"
if (-not (Test-Path -LiteralPath $stateDir -PathType Container)) {
  New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
}
$syncLauncher = Join-Path $stateDir "todo-sync-launcher.vbs"
$journalSyncLauncher = Join-Path $stateDir "journal-sync-launcher.vbs"
$psExpr = ConvertTo-VbsStringExpr $psPathArg
$journalPsExpr = ConvertTo-VbsStringExpr $journalPsPathArg
$vaultExpr = ConvertTo-VbsStringExpr $vaultArg
$taskExpr = ConvertTo-VbsStringExpr $taskArg
$hourlyTaskExpr = ConvertTo-VbsStringExpr $hourlyTaskArg
$syncVbsContent = "psPath = $psExpr`nvaultPath = $vaultExpr`ntaskName = $taskExpr`ncmd = ""powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """""" & psPath & """""" -VaultPath """""" & vaultPath & """""" -TaskName """""" & taskName & """""" -Mode sync""`nCreateObject(""WScript.Shell"").Run cmd, 0, False`n"
$journalSyncVbsContent = "psPath = $journalPsExpr`nvaultPath = $vaultExpr`ntaskName = $hourlyTaskExpr`ntodoTaskName = $taskExpr`ncmd = ""powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """""" & psPath & """""" -VaultPath """""" & vaultPath & """""" -TaskName """""" & taskName & """""" -TodoTaskName """""" & todoTaskName & """""" -Mode sync""`nCreateObject(""WScript.Shell"").Run cmd, 0, False`n"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($syncLauncher, $syncVbsContent, $utf8NoBom)
[System.IO.File]::WriteAllText($journalSyncLauncher, $journalSyncVbsContent, $utf8NoBom)

# Run initial sync so today's next reminder triggers are armed immediately
& $todoPsPath -VaultPath $VaultPath -TaskName $TodoTaskName -Mode sync
& $journalPsPath -Mode sync -VaultPath $VaultPath -TaskName $TaskName -TodoTaskName $TodoTaskName

$regHourly = Get-ScheduledTask -TaskName $TaskName
$infoHourly = Get-ScheduledTaskInfo -TaskName $TaskName
$regTodo = Get-ScheduledTask -TaskName $TodoTaskName
$infoTodo = Get-ScheduledTaskInfo -TaskName $TodoTaskName

@(
  [PSCustomObject]@{
    TaskName     = $regHourly.TaskName
    State        = $regHourly.State.ToString()
    NextRunTime  = $infoHourly.NextRunTime
    IntervalMins = "dynamic (+60m) + $IntervalMinutes m fallback"
    Launcher     = $vbsPath
  },
  [PSCustomObject]@{
    TaskName     = $regTodo.TaskName
    State        = $regTodo.State.ToString()
    NextRunTime  = $infoTodo.NextRunTime
    IntervalMins = "dynamic (00:00 + next)"
    Launcher     = $todoVbsPath
  }
) | Format-List
