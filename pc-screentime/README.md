# 电脑屏幕时间

面向 Windows 的纯离线、轻量级电脑使用时长记录与可视化工具，与「手机屏幕时间」双端配套使用，但源码、配置与本地数据库完全物理隔离、互不读写。

## 目录结构

```text
电脑屏幕时间/
├── AGENTS.md                        # 子项目约束说明
├── PcScreenTime.sln                 # .NET 解决方案
├── README.md                        # 使用说明
├── src/
│   ├── PcScreenTime.Core/           # 核心库：路径配置、用户设置、时间轴聚合与 SQLite 归档
│   ├── PcScreenTime.Collector/      # 后台采集器：无黑框、纯事件驱动采集并写入本地库
│   └── PcScreenTime.Viewer/         # 桌面查看器：时间条、排行榜与窗口标题明细展示
├── tests/
│   └── PcScreenTime.Core.Tests/     # 核心库单元测试
├── scripts/
│   ├── build-app.ps1                # 运行测试并发布 Collector / Viewer 至 dist/
│   ├── start-collector.ps1          # 无黑框脱离进程组启动采集器
│   ├── stop-collector.ps1           # 优雅停止（超时后清理）采集器
│   ├── status.ps1                   # 查看运行状态、数据库大小与开机自启状态
│   └── create-shortcut.ps1          # 创建桌面快捷方式，可选写入开机自启
└── dist/                            # 构建后的统一绿色发布目录（由脚本生成）
```

## 核心特性

- **纯事件驱动、全程无黑框**：采集器基于系统事件驱动运行，不轮询窗口、不定时扫描进程，也不弹出控制台窗口；可通过 WMI 脱离终端进程组常驻，关闭发起终端不会误杀采集进程。
- **空闲与场景豁免**：默认空闲超时为 `300` 秒（5 分钟），并默认启用全屏与音频播放豁免，减少看视频、听音频等非键鼠操作场景下的误判。
- **24 小时双行时间条与会话聚合**：按天聚合活跃切片与连续会话（默认过滤短于 `3` 秒的碎片切片、默认隐藏系统外壳、相邻间隔在 `180` 秒内合并为同一会话），支持直观查看全天活跃分布与日/周统计。
- **窗口标题下钻**：应用排行支持继续下钻到具体窗口标题的使用时长、切换次数与占比，方便回看时间去向。

## 下载与运行（Release 轻量包）

1. 先安装微软官方 [.NET 10 Desktop Runtime (Windows x64)](https://dotnet.microsoft.com/download/dotnet/10.0)（若已安装 .NET 10 SDK 则无需重复安装）。
2. 前往仓库 [Releases](https://github.com/Aemilia-Lia/obsidian-journal-timeline/releases) 下载并解压 `PcScreenTime-v1.0.0-win-x64.zip`。
3. 运行 `scripts\start-collector.ps1`（或直接运行 `dist\PcScreenTime.Collector.exe`）启动后台无黑框采集，也可运行 `scripts\create-shortcut.ps1 -EnableAutoStart` 创建桌面快捷方式并开启当前用户开机自启；双击 `dist\PcScreenTime.Viewer.exe` 打开桌面查看器并绑定你的 Obsidian 仓库根目录。

## 常用脚本命令（从源码构建）

请在 `pc-screentime` 目录的 Windows PowerShell 5.1 中执行（需要本机已安装 .NET 10 SDK）：

```powershell
# 1. 运行核心库测试并发布 Release 版本到 dist/
.\scripts\build-app.ps1

# 2. 无黑框启动采集器（优先 dist/，回退 Release 输出目录）
.\scripts\start-collector.ps1

# 3. 查看采集器运行状态、内存占用、数据库大小与自启状态
.\scripts\status.ps1

# 4. 停止采集器（先尝试友好关闭并等待 2 秒，未退出再强制清理）
.\scripts\stop-collector.ps1

# 5. 创建桌面快捷方式「电脑屏幕时间.lnk」
.\scripts\create-shortcut.ps1

# 6. 创建桌面快捷方式并同步启用当前用户开机自启（免 UAC）
.\scripts\create-shortcut.ps1 -EnableAutoStart
```

## 数据存储与隐私说明

- **默认数据目录**：`%LOCALAPPDATA%\PcScreenTime`
- **自定义目录**：可通过环境变量 `PCSCREENTIME_DATA_DIR` 指定独立目录
- **目录内文件**：
  - `screentime.db`：本地 SQLite 归档数据库（活动切片、应用元数据等）
  - `settings.json`：本地用户设置（空闲超时、豁免开关、过滤阈值、日记仓库根目录 `DiaryVaultPath` 等）
  - `icons/`：本地提取并缓存的应用图标
  - `logs/`：本地运行日志
- **隐私边界**：运行时完全离线，无广告、无遥测、无第三方追踪；程序路径、图标及原始记录保留在本机。绑定后，底账会包含应用、时段、识别到的浏览器常见站点名及窗口标题（主插件收账默认仅采纳显式绑定的事项名，不会把未脱敏的窗口标题直接写入日记正文）。若仓库另有同步服务，底账也会随仓库同步。

## 日记库同步

在查看器顶栏点击「日记库同步」→「选择仓库根目录」，选择含 `.obsidian` 或 `.obsidian-mobile` 的本地仓库。旧设置若指向日记子目录或其他不合规路径，自动同步会暂停，顶栏会提示重新绑定。

采集器在空闲、锁屏、息屏、挂起、跨日提交、退出以及使用期间每 15 分钟，将已确认的记录同步到 `屏幕时间/YYYY-MM/YYYY-MM-DD.pc.json`，电脑端应用/站点/窗口绑定独立保存于 `屏幕时间/item-bindings.pc.json`（与手机端隔离防冲突）。可随时点击「刷新近 7 天」补写含今天在内的七个自然日。没有有效记录的日期会跳过。底账不随查看器筛选开关变化，不改日记正文。「解除绑定」停止后续写入并保留已有底账。
