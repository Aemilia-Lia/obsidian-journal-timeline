# 安卓端（MacroDroid）待办到时前精准提醒配置手册

本方案**纯离线、零 Root、零 Termux、零无障碍权限、零高频息屏唤醒**，与电脑端保持一致的 `(T` / `(T=mm` 语法与精确到分体验。

---

## 一、部署手机端脚本

将仓库中的 `scripts/android-reminder/todo-reminder.sh` 复制到手机固定目录（下文以 `/sdcard/ObsidianJournalReminder/` 为例，请将 `<YourVaultPath>` 和 `<YourVaultName>` 替换为你的实际 Obsidian 仓库路径与 URL 编码后的库名）：

```text
/sdcard/ObsidianJournalReminder/todo-reminder.sh
```

若通过 `adb` 推送：

```powershell
adb shell mkdir -p /sdcard/ObsidianJournalReminder
adb push scripts/android-reminder/todo-reminder.sh /sdcard/ObsidianJournalReminder/todo-reminder.sh
```

> 脚本默认读取 `--vault`（或环境变量 `OBSIDIAN_VAULT_DIR`，未传时默认 `/sdcard/Documents/ObsidianVault`），并在 `/sdcard/ObsidianJournalReminder/` 下自动维护当日已提醒去重表与最新输出缓存，**不会改写任何日记正文**。

---

## 二、新建 MacroDroid 宏（共 3 个极简宏，零无障碍且解耦防取消冲突）

> 说明：把「闹钟等待」拆成独立的 2 动作宏，避免「取消本宏动作」在某些版本里打断当前执行流程。
> 先新建 1 个**全局变量**：`todo_next_wait`（整数，默认 `0`）。

### 宏 1：`待办闹钟等待`（纯定时接力器，先建好供宏 2 调用）

- **触发器**：`MacroDroid 特定 → 空触发器`（仅由宏 2 调用）
- **动作**：
  1. `MacroDroid 特定 → 等待下一个动作之前` → 单位选 **秒** → 选择全局变量 `{v=todo_next_wait}` → **务必勾选「使用闹钟（Use Alarm）」**（穿透系统深度息屏休眠）
  2. `MacroDroid 特定 → 运行宏` → 选择 `待办到时提醒`（勾选「忽略触发条件」）
- **约束条件**：留空

---

### 宏 2：`待办到时提醒`（主调度与推送宏）

1. **触发器（Triggers）**，添加以下 2 项（**不添加**依赖无障碍的「应用已关闭」触发器）：
   - **日期/时间 → 日期/时间触发器（每日时间）**：勾选周一至周日全 7 天、`00:00`，**务必勾选「使用闹钟（Use Alarm）」**（换日准点核验 `00:00` 到期项）
   - **日期/时间 → 定期间隔**：每 `15 分钟`（**不要**加夜间免打扰约束；不勾选使用闹钟，兜底同步落盘）

2. **动作（Actions）**，严格按顺序添加以下 7 步（MacroDroid 的「Shell 脚本」动作只能把输出保存到**字符串**变量，故先存局部字符串再转为全局整数供闹钟等待使用）：
   - **局部变量**（新建 3 个，均为**字符串**）：`todo_wait_str`、`todo_msg`、`todo_nid`
   - **动作 1**：`MacroDroid 特定 → 取消宏动作` → 选择宏 1 `待办闹钟等待`（改期或提前做完后，先安全清掉旧闹钟等待）
   - **动作 2**：`设备动作 → Shell 脚本`（非 Root，**务必勾选「阻塞下一个动作直到完成」**）：
     - 脚本：`sh /sdcard/ObsidianJournalReminder/todo-reminder.sh step --vault "/sdcard/Documents/<YourVaultPath>"`
     - 将输出保存至局部变量：`todo_wait_str`
   - **动作 3**：`变量 → 设置变量` → 将全局变量 `todo_next_wait`（整数）设为表达式 `{lv=todo_wait_str}`
   - **动作 4**：`设备动作 → Shell 脚本`（非 Root，**务必勾选「阻塞下一个动作直到完成」**）：
     - 脚本：`sh /sdcard/ObsidianJournalReminder/todo-reminder.sh due-msg`
     - 将输出保存至局部变量：`todo_msg`
   - **动作 5**：`设备动作 → Shell 脚本`（非 Root，**务必勾选「阻塞下一个动作直到完成」**）：
     - 脚本：`sh /sdcard/ObsidianJournalReminder/todo-reminder.sh due-id`
     - 将输出保存至局部变量：`todo_nid`
   - **动作 6**：`条件/循环 → 如果条件`：`todo_msg` 不等于空字符串 `""`
     - 子动作：`通知 → 显示通知`
       - 通知标题：`待办提醒`
       - 通知文本：`{lv=todo_msg}`
       - 通知频道：新建高优先级频道 `待办提醒`（允许声音/横幅/锁屏显示）
       - 自定义通知 ID：`{lv=todo_nid}`（脚本自动在 `7401–7499` 顺序分配，与写日记提醒隔离且不互相吞并）
       - 勾选「覆盖现有通知」并开启防系统通知分组合并
       - 点击通知动作：`打开网页 / URI` → `obsidian://journal-today?vault=<YourVaultName>`
     - `结束如果`
   - **动作 7**：`条件/循环 → 如果条件`：全局变量 `todo_next_wait > 0`
     - 子动作：`MacroDroid 特定 → 运行宏` → 选择宏 1 `待办闹钟等待`（挂上下一条精确到秒的系统闹钟）
     - `结束如果`

3. **约束条件（Constraints）**：**留空**（确保夜间免打扰时段内带 `(T` 标记的待办仍照常触发）。

---

### 宏 3：`待办前台热刷新`（亮屏 1 分钟轻检，零无障碍覆盖编辑、退出与同步落盘）

1. **触发器（Triggers）**：
   - **日期/时间 → 定期间隔**：每 `1 分钟`（**不勾选**「使用闹钟」，零额外唤醒开销）
2. **约束条件（Constraints）**：
   - **设备状态 → 屏幕开/关**：屏幕开启（**不添加**依赖无障碍的「应用正在运行」约束；仅在亮屏时对比两份日记文件的修改时间，息屏零执行）
3. **动作（Actions）**：
   - 局部变量：`is_dirty`（字符串）
   - **动作 1**：`设备动作 → Shell 脚本`（非 Root，**务必勾选「阻塞下一个动作直到完成」**）：
     - 脚本：`sh /sdcard/ObsidianJournalReminder/todo-reminder.sh dirty --vault "/sdcard/Documents/<YourVaultPath>"`
     - 将输出保存至变量：`is_dirty`
   - **动作 2**：`条件/循环 → 如果条件`：`is_dirty` 包含 `1`
     - 子动作：`MacroDroid 特定 → 运行宏` → 选择 `待办到时提醒`
     - `结束如果`

> **极限锁屏窗口说明**：若仅保留上述 3 宏，在 15 分钟兜底巡检刚过后新增未来 ≤15 分钟内的极近待办并立刻锁屏，可能尚未等到下一分钟的亮屏脏检就已息屏。若希望彻底堵住此窗口，可按下方可选宏 4 补充零无障碍息屏瞬间脏检。

---

### 可选强化宏 4：`待办息屏瞬间补检`（零无障碍，堵住立刻锁屏窗口）

1. **触发器（Triggers）**：
   - **设备事件 → 屏幕开/关**：选择 **屏幕关闭**（走系统原生广播，**不依赖任何无障碍服务**，仅在锁屏瞬间触发一次）
2. **约束条件（Constraints）**：留空
3. **动作（Actions）**：先等待 `2 秒`（确保 Obsidian 刚编辑的日记已写入磁盘），其余与宏 3 完全一致（运行 `dirty` 检查存入局部变量 `is_dirty`，若包含 `1` 再运行宏 `待办到时提醒`；平时未编辑日记仅耗时约 0.1 秒即退出，零常驻开销）。

---

## 三、关键避坑清单（逐条核对）

- [ ] **无需开启任何无障碍权限**：系统无障碍里的 `MacroDroid` 相关开关均保持关闭，避免部分安卓 ROM 无障碍脱钩报错与空回调保活耗电。
- [ ] **立刻锁屏极限边界**：新增未来 ≤15 分钟内极近待办后立刻锁屏时，建议配置上方零无障碍「宏 4：待办息屏瞬间补检」。
- [ ] 所有 Shell 动作均已勾选 **「阻塞下一个动作直到完成」**（否则会滞后一拍读到旧值）。
- [ ] `00:00` 触发器与宏 1 的等待均已勾选 **「使用闹钟（Use Alarm）」**（否则息屏 Doze 会推迟数分钟）。
- [ ] 主宏**未添加**夜间时间段约束，通知 ID 使用 `{lv=todo_nid}`，与「一小时写日记提醒」彻底隔离。
- [ ] 系统后台权限保持开启：MacroDroid 具备「所有文件访问权限」「允许完全后台行为 / 无限制省电」「允许自启动」「允许通知与悬浮横幅」，并在多任务界面加锁防杀后台。
