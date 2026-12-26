param(
  [string]$TaskName = "ObsidianJournalHourlyReminder",
  [string]$TodoTaskName = "ObsidianJournalTodoReminder",
  [switch]$KeepState
)

$ErrorActionPreference = "Stop"

foreach ($name in @($TaskName, $TodoTaskName)) {
  $existing = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  if ($existing) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Output "Removed scheduled task: $name"
  } else {
    Write-Output "Scheduled task not found: $name"
  }
}

$stateDir = Join-Path $env:LOCALAPPDATA "ObsidianJournalReminder"
foreach ($launcherName in @("todo-sync-launcher.vbs", "journal-sync-launcher.vbs")) {
  $launcherPath = Join-Path $stateDir $launcherName
  if (Test-Path -LiteralPath $launcherPath -PathType Leaf) {
    Remove-Item -LiteralPath $launcherPath -Force
    Write-Output "Removed desktop sync launcher: $launcherPath"
  }
}

if (-not $KeepState) {
  if (Test-Path -LiteralPath $stateDir -PathType Container) {
    Remove-Item -LiteralPath "$env:LOCALAPPDATA\ObsidianJournalReminder" -Recurse -Force
    Write-Output "Cleaned state directory: $stateDir"
  }
}
