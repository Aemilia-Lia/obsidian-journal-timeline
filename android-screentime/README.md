# 手机屏幕时间（Android ScreenTime）— Obsidian 日记安卓端底账采集配套

`obsidian-journal-timeline` 的开源原生安卓配套应用（包名 `com.journalscreentime.app`），纯离线、零联网权限、零无障碍权限，基于 Android 系统公开 `UsageStatsManager` 接口采集每日应用使用时间轴，并与 Obsidian 仓库双向共享分类词典、独立绑定表与纯文本 JSON 底账，供主插件「一键收账」使用。

## 核心特性

- **纯公开 API 零常驻采集**：仅需授予系统「使用情况访问权限」，无需无障碍服务、无需 Root / Shizuku，前台基于活跃页面栈与待停止配对窗口还原精确时间切片，并在首页提供与系统日统计桶的对账偏差提示。
- **24 小时时间条与日/周排行**：提供 24 小时双行时间轴、会话聚合明细与日/周应用耗时排行。
- **与 Obsidian 日记库共享词典与绑定**：通过系统文件选择器（SAF）授权 Obsidian 仓库根目录后，自动读取仓库下 `屏幕时间/categories-dict.json` 分类词典，将本机应用到日记事项的绑定独立写入 `屏幕时间/item-bindings.mobile.json`（与电脑端物理隔离防同步冲突）。
- **纯文本底账同步**：启动或点击刷新时自动将今昨两日（或手动刷新的近 7 日）使用明细写入仓库 `屏幕时间/YYYY-MM/YYYY-MM-DD.mobile.json`，绝不修改任何日记正文。

## 安装与使用

1. 前往仓库 [Releases](https://github.com/Aemilia-Lia/obsidian-journal-timeline/releases) 下载 `AndroidScreenTime-v1.0.0-debug.apk` 安装。
2. 首次打开后按引导授予「使用情况访问权限」。
3. 在顶栏绑定你的 Obsidian 仓库根目录（需包含 `.obsidian` 或 `.obsidian-mobile`），完成后即可在应用排行中为常用 App 绑定日记事项，并同步底账供主插件「一键收账」使用。

## 从源码构建

环境要求：JDK 17、Android SDK 34。

```bash
cd android-screentime
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

产物位于 `app/build/outputs/apk/debug/app-debug.apk`。
