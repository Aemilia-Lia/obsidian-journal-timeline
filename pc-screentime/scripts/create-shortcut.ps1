#Requires -Version 5.1
param(
    [switch]$EnableAutoStart
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DistDir = Join-Path $ProjectRoot 'dist'
$ViewerExe = Join-Path $DistDir 'PcScreenTime.Viewer.exe'
$CollectorExe = Join-Path $DistDir 'PcScreenTime.Collector.exe'
$RunKeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$RunValueName = 'PcScreenTimeCollector'

if (-not (Test-Path -LiteralPath $ViewerExe)) {
    Write-Error -Message "未找到查看器可执行文件：$ViewerExe。请先运行 scripts\build-app.ps1 进行构建。" -ErrorAction Continue
    exit 1
}

if ($EnableAutoStart -and -not (Test-Path -LiteralPath $CollectorExe)) {
    Write-Error -Message "未找到采集器可执行文件：$CollectorExe。请先运行 scripts\build-app.ps1 进行构建。" -ErrorAction Continue
    exit 1
}

$desktopDir = [Environment]::GetFolderPath('Desktop')
if ([string]::IsNullOrWhiteSpace($desktopDir) -or -not (Test-Path -LiteralPath $desktopDir)) {
    Write-Error -Message "无法定位桌面目录：$desktopDir" -ErrorAction Continue
    exit 1
}

$shortcutPath = Join-Path $desktopDir '电脑屏幕时间.lnk'
$shell = $null
$shortcut = $null
try {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $ViewerExe
    $shortcut.WorkingDirectory = $DistDir
    $shortcut.Description = '电脑屏幕时间查看器'
    $shortcut.IconLocation = "$ViewerExe,0"
    $shortcut.Save()
    try {
        Add-Type -Namespace 'PcScreenTimeShell' -Name 'IconNotify' -MemberDefinition '[System.Runtime.InteropServices.DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, int uFlags, System.IntPtr dwItem1, System.IntPtr dwItem2);' -ErrorAction SilentlyContinue
        [PcScreenTimeShell.IconNotify]::SHChangeNotify(0x08000000, 0x0000, [System.IntPtr]::Zero, [System.IntPtr]::Zero)
    } catch { }
    Write-Host "已创建桌面快捷方式：$shortcutPath -> $ViewerExe" -ForegroundColor Green
}
finally {
    if ($null -ne $shortcut) {
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shortcut)
    }
    if ($null -ne $shell) {
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
    }
}

if ($EnableAutoStart) {
    if (-not (Test-Path -LiteralPath $RunKeyPath)) {
        New-Item -Path $RunKeyPath -Force | Out-Null
    }
    $runCommand = '"' + $CollectorExe + '"'
    Set-ItemProperty -LiteralPath $RunKeyPath -Name $RunValueName -Value $runCommand
    Write-Host "已启用当前用户开机自启（免 UAC）：$RunKeyPath\$RunValueName = $runCommand" -ForegroundColor Green
}

exit 0
