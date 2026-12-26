# Windows 端零常驻系统提醒套件

本目录提供两项纯本地、无黑框、零常驻后台的 Windows 任务计划提醒：

1. **满一小时写日记提醒**：检测今日日记最新记录时间，超 60 分钟未记录时弹出系统横幅通知（支持插件设置中的免打扰时段，动态 +60 分钟定点 + 15 分钟兜底）。
2. **待办到时前精准提醒**：读取今日（及前日跨夜）日记中带 `(T` / `(T=mm` 标记的未完成待办，采用 `00:00` 换日与下一条最近时刻动态定点触发，点击通知直接回跳 Obsidian 今日日记。

## 前置条件

- Windows 10 / 11（自带 PowerShell 5.1）
- 本机已安装 Node.js（用于运行零依赖的 `todo-schedule.cjs`）

## 安装任务计划

在 PowerShell 中运行（将路径替换为你自己的 Obsidian 仓库绝对路径）：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\windows-reminder\install-task.ps1 -VaultPath "C:\path\to\your\ObsidianVault"
```

也可以先设置环境变量 `OBSIDIAN_VAULT_PATH` 后省略 `-VaultPath` 参数。

状态文件、桌面热刷新启动器与滚动日志统一保存在 `%LOCALAPPDATA%\ObsidianJournalReminder\` 下，**不会修改任何日记正文**。

## 卸载任务计划

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\windows-reminder\uninstall-task.ps1
```

如需保留状态与日志目录，追加 `-KeepState` 参数。
