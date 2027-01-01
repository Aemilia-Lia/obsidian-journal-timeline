"use strict";

const { Plugin, PluginSettingTab, Setting, Notice, MarkdownView, Platform, Modal } = require("obsidian");
const {
  extractTimelineMedLabel,
  extractPrevDayCarryChain,
  applyBodyTimestamp,
  dateKeyToDayIndex,
  dayIndexToDateKey,
  reverseDocumentOrder,
  applyTextEdits,
  computeMedListLabel,
  buildTimelineSectionLines,
  formatDateKey,
  formatDuration,
  parseMultiDayLogs,
  applyQuickTimeInsert,
  applyGapIntInsert,
  applyFrontmatterProperty,
  validateProjectShortName,
  normalizeRelPath,
  isProtectedFreeZonePath,
  isKeepFileName,
  findKeepTakeoverPath,
} = require("../core/parser.js");
const {
  DEFAULT_CATEGORIES,
  CATEGORY_DICT_PATH,
  categoryTimestamp,
  normalizeCategories,
  CategoryDictionarySync,
  findExactKeywordCategoryId,
  addKeywordPermanently,
  removeKeywordPermanently,
  enrichDaysWithCategories,
  getWeekBounds,
  buildWeekTracking,
  buildWeeklyTrackingMarkdown,
  buildMonthIndexMarkdown,
} = require("../core/stats.js");
const {
  MONTH_REPORT_FOLDER,
  readScreenLedger,
  buildMonthExportPayload,
  renderMonthReportHtml,
} = require("../core/export.js");
const {
  isScreenTimeLedgerPath,
  parseScreenLedgerTimeline,
  createScreenLedgerTransformer,
} = require("../core/screentime.js");
const { reconcileDiaryTimeline } = require("../core/reconcile.js");
const {
  hasEditorInfoField,
  refreshTimelineDecorationsEffect,
  createTimelineEditorExtension,
  isSectionInfoInTimeline,
  isSectionInfoInMonthIndex,
  decorateReadingParagraph,
  decorateMonthIndexReadingParagraph,
} = require("./editor.js");
const {
  readDiaryTodos,
  closePendingTasks,
  buildTodayTaskLines,
  addMonthTasks,
  planSnapshot,
  mergePlanSnapshots,
  reconcilePlans,
  sortTimelineHourLines,
  reconcilePendingWithDocument,
  reconcileTodoAutoComplete,
  reconcileAutoCompleteAfterEdits,
  reconcilePlansWithAutoComplete,
  collectTodayTodoReminders,
  formatTodoReminderDigest,
} = require("../core/todo.js");
const { VIEW_TYPE_TIMELINE, TimelineStatsView } = require("./view.js");

const WEEKDAY_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const RE_DIARY_BASENAME = /^\d{4}-\d{2}-\d{2}$/;
const RE_MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
const RE_QUIET_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const RE_BINDING_PATH = /^屏幕时间\/item-bindings(?:\.(?:pc|mobile))?\.json$/i;
const PREV_DAY_CARRY_MAX_DAYS = 7;

function isScreenTimeBindingPath(relPath) {
  return RE_BINDING_PATH.test(normalizeRelPath(relPath));
}

function isInScreenTimeDir(relPath) {
  const segments = normalizeRelPath(relPath).split("/").filter(Boolean);
  return segments.some((seg) => seg === "屏幕时间");
}

function formatUpdatedAtClock(isoStr) {
  const m = /T(\d{2}:\d{2})/.exec(String(isoStr || ""));
  return m ? m[1] : "";
}
const LATE_HISTORY_CLOSE_DELAY_MS = 5000;
const TODO_REMINDER_SYNC_DELAY_MS = 2000;
const JOURNAL_REMINDER_SYNC_DELAY_MS = 2500;
const AUTO_COMPLETE_DELAY_MS = 60 * 1000;
const PENDING_AUTO_COMPLETE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function hasParentDirSegment(relPath) {
  return normalizeRelPath(relPath).split("/").some((seg) => seg === "..");
}

function collectionHasItems(val) {
  if (!val) return false;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val.size === "number") return val.size > 0;
  if (typeof val === "object") return Object.keys(val).length > 0;
  return false;
}

function hasCarryContent(carry) {
  return Boolean(
    carry &&
      (carry.open ||
        carry.endAbs != null ||
        collectionHasItems(carry.companions) ||
        collectionHasItems(carry.night) ||
        collectionHasItems(carry.markedPlans))
  );
}

function cloneDefaultSettings() {
  return {
    diaryFolder: "日记",
    rewritableItems: "电脑, 手机",
    hourlyReminder: true,
    doNotDisturb: false,
    quietStart: "23:00",
    quietEnd: "08:00",
    categories: DEFAULT_CATEGORIES.map((c) => ({
      ...c,
      keywords: [...c.keywords],
    })),
  };
}

class TimelineSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  bindQuietTime(field, key) {
    field.inputEl.type = "time";
    field.setValue(this.plugin.settings[key]).onChange(async (value) => {
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return;
      this.plugin.settings[key] = value;
      await this.plugin.saveSettings();
    });
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "日记时间轴与柳比歇夫统计设置" });

    new Setting(containerEl)
      .setName("日记根目录")
      .setDesc("扫描每日日记的基础目录（默认：日记）")
      .addText((text) =>
        text.setValue(this.plugin.settings.diaryFolder).onChange(async (val) => {
          const clean = String(val || "").trim();
          const unsafe = !clean || hasParentDirSegment(clean) || /^[A-Za-z]:/.test(clean) || /^[\\/]/.test(clean);
          this.plugin.settings.diaryFolder = unsafe ? "日记" : clean;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("可改写事项字段")
      .setDesc("供时间轴一键收账识别的可细化占位主事项名称，多项用中文或英文逗号分隔；留空则仅替换空置 int 与 int{...} 占位")
      .addText((text) => {
        text.inputEl.addClass("tj-rewritable-items");
        text.setValue(this.plugin.settings.rewritableItems).onChange(async (value) => {
          this.plugin.settings.rewritableItems = value;
          await this.plugin.saveSettings({ skipViewRefresh: true });
        });
      });

    new Setting(containerEl)
      .setName("本设备启用过零点自动打叉")
      .setDesc("此开关只保存在本设备。手机默认开启，桌面默认关闭。")
      .addToggle((toggle) => toggle.setValue(this.plugin.autoCloseEnabled()).onChange((value) => {
        this.plugin.setAutoCloseEnabled(value);
      }));

    new Setting(containerEl)
      .setName("写日记提醒")
      .setDesc("距今日日记上次保存满 60 分钟时，由本机提醒脚本按动态定点准点发送系统通知，超期后每 15 分钟复催（插件自身不弹窗）。")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.hourlyReminder).onChange(async (value) => {
        this.plugin.settings.hourlyReminder = value;
        await this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName("写日记提醒免打扰")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.doNotDisturb).onChange(async (value) => {
        await this.plugin.setDoNotDisturb(value);
      }));

    new Setting(containerEl)
      .setName("每日免打扰时段")
      .setDesc("使用 24 小时制，支持跨零点。起止相同时关闭该时段。")
      .addText((field) => this.bindQuietTime(field, "quietStart"))
      .addText((field) => this.bindQuietTime(field, "quietEnd"));

    containerEl.createEl("h3", { text: "固定分类配色与事项词典（可自由改名、选色或增删）" });

    this.plugin.settings.categories.forEach((cat, idx) => {
      const setting = new Setting(containerEl)
        .setName(cat.name || "未命名分类")
        .setDesc("改名、固定配色，并用中英文逗号分隔固定事项名称")
        .addText((text) =>
          text
            .setPlaceholder("分类名称")
            .setValue(cat.name || "")
            .onChange(async (val) => {
              const trimmed = val.trim();
              if (!trimmed) return;
              cat.name = trimmed;
              setting.setName(trimmed);
              await this.plugin.saveSettings();
            })
        )
        .addColorPicker((picker) =>
          picker.setValue(cat.color || "#8F8A82").onChange(async (val) => {
            cat.color = val;
            await this.plugin.saveSettings();
          })
        )
        .addTextArea((ta) => {
          ta.setValue((cat.keywords || []).join("，"));
          ta.inputEl.rows = 2;
          ta.inputEl.style.width = "100%";
          ta.onChange(async (val) => {
            cat.keywords = val
              .split(/[，,\n]+/)
              .map((s) => s.trim())
              .filter(Boolean);
            await this.plugin.saveSettings();
          });
        });

      if (cat.id !== "sleep") {
        setting.addExtraButton((btn) =>
          btn
            .setIcon("trash")
            .setTooltip("删除此分类")
            .onClick(async () => {
              this.plugin.settings.categories.splice(idx, 1);
              await this.plugin.saveSettings();
              this.display();
            })
        );
      }
    });

    new Setting(containerEl)
      .setName("新增自定义分类")
      .setDesc("按你当前阶段随时添加新的分类与固定配色")
      .addButton((btn) =>
        btn.setButtonText("+ 新增分类").onClick(async () => {
          this.plugin.settings.categories.push({
            id: "cat_" + Date.now().toString(36),
            name: "新分类",
            color: "#7C9AB2",
            keywords: [],
          });
          await this.plugin.saveSettings();
          this.display();
        })
      );

    new Setting(containerEl)
      .setName("恢复默认词典")
      .setDesc("重置为内置 10 组护眼分类与默认高频事项词")
      .addButton((btn) =>
        btn.setButtonText("恢复默认").onClick(async () => {
          this.plugin.settings.categories = cloneDefaultSettings().categories;
          await this.plugin.saveSettings();
          this.display();
          new Notice("已恢复默认分类词典");
        })
      );
  }
}

class ReconcilePreviewModal extends Modal {
  constructor(app, plugin, payload) {
    super(app);
    this.plugin = plugin;
    this.payload = payload;
    this.showAllRows = !payload?.result?.changed;
    this._submitting = false;
  }

  formatDeviceLine(label, info) {
    if (!info?.available) return `${label}：当日缺失（仅按单端收账）`;
    const activeText = formatDuration(info.activeMin);
    const updatedClock = formatUpdatedAtClock(info.updatedAt);
    const coverageText =
      info.lastActiveLabel && info.lastActiveLabel !== "--"
        ? `最后活跃 ${info.lastActiveLabel}`
        : "暂无活跃记录";
    const syncSuffix = updatedClock ? ` · 同步 ${updatedClock}` : "";
    return `${label}：${coverageText} · 活跃 ${activeText}${syncSuffix}`;
  }

  stripHourPrefix(lineText) {
    const m = /^\s*(?:[01]\d|2[0-3])(?:[:：\s]+)(.*)$/.exec(String(lineText || ""));
    return m ? m[1].trim() : "";
  }

  renderPreviewRows(listEl) {
    listEl.empty();
    const rows = this.payload?.result?.previewRows || [];
    const visible = this.showAllRows ? rows : rows.filter((r) => r.changed);
    if (!visible.length) {
      listEl.createDiv({ cls: "tj-reconcile-empty tj-muted", text: "无改动整点行可展示。" });
      return;
    }
    for (const row of visible) {
      const item = listEl.createDiv({
        cls: "tj-reconcile-row" + (row.changed ? " is-changed" : ""),
      });
      item.createSpan({ cls: "tj-reconcile-hour tj-mono", text: row.hourLabel });
      const body = item.createDiv({ cls: "tj-reconcile-line" });
      if (row.changed) {
        const beforeBody = this.stripHourPrefix(row.beforeText);
        if (beforeBody) {
          body.createDiv({
            cls: "tj-reconcile-before tj-mono tj-muted",
            text: `原：${beforeBody}`,
          });
        }
      }
      const afterEl = body.createDiv({ cls: "tj-reconcile-after tj-mono" });
      if (!row.segments || !row.segments.length) {
        afterEl.createSpan({ cls: "tj-muted", text: "（空）" });
      } else {
        row.segments.forEach((seg, idx) => {
          if (idx > 0) afterEl.appendText("  ");
          if (seg.added) {
            afterEl.createEl("mark", { cls: "tj-reconcile-hl", text: seg.text });
          } else {
            afterEl.appendText(seg.text);
          }
        });
      }
    }
  }

  onOpen() {
    const { contentEl } = this;
    this.modalEl?.addClass?.("tj-reconcile-modal");
    contentEl.empty();
    contentEl.addClass("tj-reconcile-modal-content");

    const { file, date, result } = this.payload;
    contentEl.createEl("h3", {
      cls: "tj-reconcile-title",
      text: `时间轴收账预览（${date}）`,
    });

    // Summary block
    const summary = contentEl.createDiv({ cls: "tj-reconcile-summary" });
    summary.createDiv({ cls: "tj-reconcile-meta", text: `目标日记：${file.path}` });
    summary.createDiv({
      cls: "tj-reconcile-meta",
      text: this.formatDeviceLine("电脑底账", result.ledgerSummary?.pc),
    });
    summary.createDiv({
      cls: "tj-reconcile-meta",
      text: this.formatDeviceLine("手机底账", result.ledgerSummary?.mobile),
    });
    const wlText = result.rewritableItems?.length
      ? result.rewritableItems.join("、")
      : "空（仅替换空置 int / int{...}）";
    summary.createDiv({ cls: "tj-reconcile-meta", text: `可改写白名单：${wlText}` });

    // Priority hint zero-hit warnings
    if (result.priorityWarnings?.length) {
      const box = contentEl.createDiv({ cls: "tj-reconcile-alert is-warn" });
      box.createDiv({
        cls: "tj-reconcile-alert-title",
        text: `优先级提示告警（${result.priorityWarnings.length}）`,
      });
      for (const w of result.priorityWarnings) {
        box.createDiv({
          cls: "tj-reconcile-alert-item",
          text: `${w.slotLabel} · ${w.message}`,
        });
      }
    }

    // Skipped slots (todo/reminder collisions or safety guard)
    const skippedList = [
      ...(result.skippedTodos || []).map((s) => ({ kind: "待办/提醒防撞", ...s })),
      ...(result.skippedSafety || []).map((s) => ({ kind: "安全护栏", ...s })),
    ];
    if (skippedList.length) {
      const box = contentEl.createDiv({ cls: "tj-reconcile-alert is-warn" });
      box.createDiv({
        cls: "tj-reconcile-alert-title",
        text: `已自动跳过时段（${skippedList.length}）`,
      });
      for (const s of skippedList) {
        box.createDiv({
          cls: "tj-reconcile-alert-item",
          text: `[${s.kind}] ${s.slotLabel}：${s.reason}`,
        });
      }
    }

    // Unbound apps / sites list
    if (result.unboundItems?.length) {
      const box = contentEl.createDiv({ cls: "tj-reconcile-alert is-info" });
      box.createDiv({
        cls: "tj-reconcile-alert-title",
        text: `待绑定应用 / 站点（${result.unboundItems.length} 项 · 已按设备前缀兜底）`,
      });
      const chips = box.createDiv({ cls: "tj-reconcile-unbound-list" });
      for (const u of result.unboundItems) {
        const devLabel = u.device === "mobile" ? "手机" : "电脑";
        chips.createSpan({
          cls: "tj-reconcile-unbound-chip",
          text: `${devLabel} · ${u.rawLabel} → ${u.fallbackTitle}（${formatDuration(u.durationMin)}）`,
        });
      }
    }

    // Preview diff toolbar & rows
    const previewWrap = contentEl.createDiv({ cls: "tj-reconcile-preview" });
    const bar = previewWrap.createDiv({ cls: "tj-reconcile-toolbar" });
    bar.createSpan({
      cls: "tj-reconcile-toolbar-label",
      text: result.changed
        ? `改动预览（共 ${result.changedHours.length} 个整点行，高亮为新增/改写片段）`
        : "当前时间轴预览（无改动）",
    });

    if (!result.changed) {
      previewWrap.createDiv({
        cls: "tj-reconcile-nochange",
        text: result.reason || "未找到需要改写的时间轴内容。",
      });
    }

    const listEl = previewWrap.createDiv({ cls: "tj-reconcile-rows" });
    if (result.changed) {
      const toggleBtn = bar.createEl("button", {
        cls: "tj-link-btn",
        text: this.showAllRows ? "仅显示改动行" : "显示全部 24 行",
      });
      toggleBtn.addEventListener("click", () => {
        this.showAllRows = !this.showAllRows;
        toggleBtn.textContent = this.showAllRows ? "仅显示改动行" : "显示全部 24 行";
        this.renderPreviewRows(listEl);
      });
    }
    this.renderPreviewRows(listEl);

    // Footer actions
    const actions = contentEl.createDiv({ cls: "tj-reconcile-actions" });
    const cancelBtn = actions.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());

    const confirmBtn = actions.createEl("button", {
      cls: "mod-cta",
      text: "确认替换",
    });
    confirmBtn.disabled = !result.changed;
    confirmBtn.addEventListener("click", async () => {
      if (this._submitting || !result.changed) return;
      this._submitting = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = "写入中…";
      try {
        const applied = await this.plugin.applyReconcileResult(this.payload);
        if (applied !== undefined) this.close();
      } finally {
        this._submitting = false;
      }
    });
  }

  onClose() {
    this.contentEl?.empty?.();
  }
}

class JournalTimelinePlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this._refreshTimer = null;
    this._pendingRefreshKind = null;
    this._planTimer = null;
    this._planSyncQueued = 0;
    this._syncingPlans = false;
    this._autoCompleteTimer = null;
    this._autoCompleteDelayMs = AUTO_COMPLETE_DELAY_MS;
    this._pendingAutoCompletes = new Map();
    this._todoReminderTimer = null;
    this._pendingTodoReminderForce = false;
    this._lastTodoReminderKey = null;
    this._journalReminderTimer = null;
    this._pendingJournalReminderForce = false;
    this._lastJournalReminderKey = null;
    this._lastSavedJournalSettingsKey = this.getJournalReminderSettingsKey();
    this._lateCloseTimer = null;
    this._lateClosePaths = new Map();
    this._diaryQueue = Promise.resolve();
    this._unloaded = false;
    this._lastKnownToday = formatDateKey(this.now());
    this._planSnapshots = new Map();
    this._prevDayCarryCache = new Map();
    this._prevDayCarryRev = new Map();
    this.loadPendingAutoCompletes();

    this.registerView(VIEW_TYPE_TIMELINE, (leaf) => new TimelineStatsView(leaf, this));

    this.registerEditorExtension(
      createTimelineEditorExtension(() => this.settings.categories, {
        onSelectionChange: (file) => {
          if (this._watchedDiary?.path === file?.path && this._watchedDiary?.retry) this.schedulePlanSync();
        },
        onDocChange: (payload) => this.handleEditorDocChange(payload),
        getPriorForDate: (date) => this.getCachedPriorForDate(date),
      })
    );

    this.registerMarkdownPostProcessor((el, ctx) => {
      const info =
        ctx && typeof ctx.getSectionInfo === "function" ? ctx.getSectionInfo(el) : null;
      const inTimeline = isSectionInfoInTimeline(info);
      const inMonthIndex = !inTimeline && isSectionInfoInMonthIndex(info, ctx?.sourcePath);
      if (!inTimeline && !inMonthIndex) return;
      const diaryDate = inTimeline ? this.getDiaryDateFromPath(ctx?.sourcePath) : null;
      const prior = diaryDate ? this.getCachedPriorForDate(diaryDate) : undefined;
      const paragraphs = el.tagName === "P" ? [el] : el.querySelectorAll("p");
      for (const p of paragraphs) {
        if (inTimeline) {
          decorateReadingParagraph(p, this.settings.categories, info, { date: diaryDate, prior });
        } else {
          decorateMonthIndexReadingParagraph(p, info, ctx?.sourcePath);
        }
      }
    });

    this.addRibbonIcon("clock", "打开时间轴与柳比歇夫统计", () => {
      this.activateStatsView();
    });

    this.addCommand({
      id: "open-timeline-stats",
      name: "打开时间轴与柳比歇夫统计面板",
      icon: "activity",
      callback: () => this.activateStatsView(),
    });

    this.addCommand({
      id: "quick-insert-start",
      name: "一键插入当前开始时间（写入今日时间轴）",
      icon: "play",
      callback: () => this.insertQuickTimeToToday("start"),
    });

    this.addCommand({
      id: "quick-insert-end",
      name: "一键插入当前结束时间（写入今日时间轴）",
      icon: "square",
      callback: () => this.insertQuickTimeToToday("end"),
    });

    this.addCommand({
      id: "open-today-diary",
      name: "打开或新建今日日记",
      icon: "calendar-plus",
      callback: () => this.openTodayDiary(),
    });
    this.addCommand({
      id: "refresh-today-todos",
      name: "刷新今日待办（补拉月索引与未同步项）",
      icon: "refresh-cw",
      callback: () => this.refreshTodayTodos(),
    });
    this.addCommand({
      id: "close-yesterday-todos",
      name: "立即结案昨日未完成待办",
      icon: "circle-x",
      callback: () => this.runDiaryAction(async () => {
        const result = await this.closeHistory(this.now(), 1);
        if (result.changed) this.scheduleViewRefresh();
        new Notice("昨日待办结案 " + result.changed + " 篇" + (result.deferred ? "，有窗格冲突，已暂缓" : ""));
      }),
    });
    this.addCommand({
      id: "insert-timestamp-line",
      name: "插入四位时间戳（正文新起一行）",
      icon: "clock",
      hotkeys: [{ modifiers: ["Shift"], key: "Enter" }],
      editorCallback: (editor, view) => this.insertBodyTimestamp(editor, view),
    });
    this.addCommand({
      id: "sort-timeline-hours",
      name: "整理当前日记时间轴排序",
      icon: "arrow-up-narrow-wide",
      callback: () => this.sortActiveDiaryTimeline(),
    });
    this.addCommand({
      id: "reconcile-diary-timeline",
      name: "时间轴一键收账（预览）",
      icon: "wand-2",
      callback: () => this.openReconcilePreviewForActiveOrToday(),
    });
    this.addCommand({
      id: "toggle-hourly-dnd",
      name: "切换写日记提醒免打扰",
      icon: "bell-off",
      callback: () => this.toggleDoNotDisturb(),
    });

    if (typeof this.registerObsidianProtocolHandler === "function") {
      this.registerObsidianProtocolHandler("journal-today", () => {
        void this.openTodayDiary();
      });
    }

    this._settingsTab = new TimelineSettingTab(this.app, this);
    this.addSettingTab(this._settingsTab);

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file?.path === CATEGORY_DICT_PATH) return this.categorySync.sync();
        if (isScreenTimeLedgerPath(file?.path) || isScreenTimeBindingPath(file?.path)) {
          this.scheduleViewRefresh({ source: "diary" });
          return;
        }
        const diaryDate = this.getDiaryDateFromFile(file);
        if (diaryDate) {
          this.invalidatePrevDayCarryForDate(diaryDate);
          this.scheduleViewRefresh({ source: "diary" });
          if (this._watchedDiary?.path === file.path) this.refreshWatchedPlanSnapshot(file);
          else this._planSnapshots.delete(file.path);
          this.scheduleLateHistoryClose(file, { onlyNonEditing: true });
          this.maybeScheduleDesktopTodoSyncForDate(diaryDate);
          this.maybeScheduleDesktopJournalSyncForDate(diaryDate);
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        this.watchDiary(file);
        this.syncStatsViewsToDiaryFile(file);
      })
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        this.checkDateRollover();
        if (leaf?.view instanceof MarkdownView) {
          this._lastMarkdownView = leaf.view;
          this.watchDiary(leaf.view.file);
          this.syncStatsViewsToDiaryFile(leaf.view.file);
        }
      })
    );

    this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => {
      if (editor?.cm && hasEditorInfoField) return;
      if (this._watchedDiary?.path === info?.file?.path && !this._applyingPlans) this.schedulePlanSync();
    }));
    for (const event of ["create", "delete", "rename"]) {
      this.registerEvent(this.app.vault.on(event, (file, oldPath) => {
        if ((event === "create" || event === "rename") && file?.path === CATEGORY_DICT_PATH) return this.categorySync.sync();
        if (
          isScreenTimeLedgerPath(file?.path) ||
          isScreenTimeLedgerPath(oldPath) ||
          isScreenTimeBindingPath(file?.path) ||
          isScreenTimeBindingPath(oldPath)
        ) {
          this.scheduleViewRefresh({ source: "diary" });
        }
        if (event !== "create") {
          const prevPath = oldPath ?? file.path;
          this._planSnapshots.delete(prevPath);
          if (event === "delete") {
            this.deletePendingAutoCompletes(prevPath);
          } else if (event === "rename" && oldPath && file?.path && oldPath !== file.path) {
            this.renamePendingAutoCompletes(oldPath, file.path);
          }
          if (this._watchedDiary?.path === prevPath) this.cancelPlanSync();
        }
        const diaryDate = this.getDiaryDateFromFile(file);
        const removedDate = event === "create" ? null : this.getDiaryDateFromPath(oldPath ?? file?.path);
        if (diaryDate) this.invalidatePrevDayCarryForDate(diaryDate);
        if (removedDate && removedDate !== diaryDate) this.invalidatePrevDayCarryForDate(removedDate);
        if (diaryDate || removedDate || (oldPath && this.isInDiaryFolder(oldPath))) {
          this.scheduleViewRefresh({ source: "diary" });
          if (event !== "delete" && diaryDate) this.scheduleLateHistoryClose(file);
          this.maybeScheduleDesktopTodoSyncForDate(diaryDate || removedDate);
          this.maybeScheduleDesktopJournalSyncForDate(diaryDate);
          if (removedDate && removedDate !== diaryDate) {
            this.maybeScheduleDesktopJournalSyncForDate(removedDate);
          }
          if (removedDate && (event === "delete" || diaryDate !== removedDate)) {
            const resolved = this.resolveDiaryByDate(removedDate);
            if (resolved.status === "found") {
              this.scheduleLateHistoryClose(resolved.file);
              const activeFile = this.app.workspace.getActiveFile();
              const targetKey = normalizeRelPath(resolved.file.path).toLowerCase();
              if (
                activeFile?.path &&
                normalizeRelPath(activeFile.path).toLowerCase() === targetKey &&
                this._watchedDiary?.path?.toLowerCase() !== targetKey
              ) {
                this.watchDiary(resolved.file);
              }
            }
          }
        }
      }));
    }
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.resumeWatchedAutoCompleteTimer();
      })
    );
    this.app.workspace.onLayoutReady(() => {
      if (this._unloaded) return;
      this.watchDiary(this.app.workspace.getActiveFile());
      this.checkDateRollover();
      this.scheduleDesktopTodoReminderSync({ force: true });
      this.scheduleDesktopJournalReminderSync({ force: true });
      return this.categorySync.sync();
    });
    this.registerDomEvent(window, "focus", () => {
      this.checkDateRollover();
      this.resumeWatchedAutoCompleteTimer();
    });
    if (typeof document !== "undefined") {
      this.registerDomEvent(document, "visibilitychange", () => {
        if (!document.hidden) {
          this.checkDateRollover();
          this.resumeWatchedAutoCompleteTimer();
        }
      });
    }
  }

  onunload() {
    this._unloaded = true;
    this.cancelScheduledViewRefresh();
    this.cancelPlanSync({ flushPending: true });
    const hadPendingTodoSync = Boolean(this._todoReminderTimer);
    window.clearTimeout(this._todoReminderTimer);
    this._todoReminderTimer = null;
    this._pendingTodoReminderForce = false;
    if (hadPendingTodoSync) {
      this.spawnDesktopTodoSyncLauncher();
    }
    const hadPendingJournalSync = Boolean(this._journalReminderTimer);
    window.clearTimeout(this._journalReminderTimer);
    this._journalReminderTimer = null;
    this._pendingJournalReminderForce = false;
    if (hadPendingJournalSync) {
      this.spawnDesktopJournalSyncLauncher();
    }
    window.clearTimeout(this._lateCloseTimer);
    this._lateCloseTimer = null;
    this._lateClosePaths.clear();
  }

  async loadSettings() {
    const saved = await this.loadData();
    const defaults = cloneDefaultSettings();
    const raw =
      saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    const cleanedCategories = normalizeCategories(raw.categories);
    const rawFolder = typeof raw.diaryFolder === "string" ? raw.diaryFolder.trim() : "";
    const safeDiaryFolder =
      rawFolder && !hasParentDirSegment(rawFolder) && !/^[A-Za-z]:/.test(rawFolder) && !/^[\\/]/.test(rawFolder)
        ? rawFolder
        : defaults.diaryFolder;
    this.settings = {
      diaryFolder: safeDiaryFolder,
      rewritableItems: typeof raw.rewritableItems === "string" ? raw.rewritableItems : defaults.rewritableItems,
      hourlyReminder:
        typeof raw.hourlyReminder === "boolean"
          ? raw.hourlyReminder
          : defaults.hourlyReminder,
      doNotDisturb:
        typeof raw.doNotDisturb === "boolean"
          ? raw.doNotDisturb
          : defaults.doNotDisturb,
      quietStart:
        typeof raw.quietStart === "string" && RE_QUIET_TIME.test(raw.quietStart)
          ? raw.quietStart
          : defaults.quietStart,
      quietEnd:
        typeof raw.quietEnd === "string" && RE_QUIET_TIME.test(raw.quietEnd)
          ? raw.quietEnd
          : defaults.quietEnd,
      categories: cleanedCategories.length ? cleanedCategories : defaults.categories,
      categoriesUpdatedAtMs: cleanedCategories.length ? categoryTimestamp(raw.categoriesUpdatedAtMs) : 0,
    };
    this.categorySync = new CategoryDictionarySync(this.settings, {
      persist: (settings) => this.saveData(settings),
      read: async () => {
        const vault = this.app.vault;
        const file = vault.getAbstractFileByPath(CATEGORY_DICT_PATH);
        return file ? vault.read(file) : null;
      },
      write: (content, expected) => this.writeCategoryDictionary(content, expected),
      refresh: () => {
        if (this._unloaded) return;
        this.broadcastEditorRefresh();
        this.scheduleViewRefresh();
        if (this._settingsTab?.containerEl?.isShown?.()) this._settingsTab.display();
      },
    });
  }

  async writeCategoryDictionary(content, expected) {
    const vault = this.app.vault;
    if (expected === null) {
      await this.ensureFolder("屏幕时间");
      try {
        await vault.create(CATEGORY_DICT_PATH, content);
        return true;
      } catch (error) {
        if (!vault.getAbstractFileByPath(CATEGORY_DICT_PATH)) throw error;
        // LiveSync created it while we were preparing the folder. Read its version first.
        void this.categorySync.sync();
        return false;
      }
    }
    const file = vault.getAbstractFileByPath(CATEGORY_DICT_PATH);
    if (!file) {
      void this.categorySync.sync();
      return false;
    }
    const conflict = new Error("分类词典已更新");
    try {
      await vault.process(file, (latest) => {
        if (latest !== expected) throw conflict;
        return content;
      });
      return true;
    } catch (error) {
      if (error !== conflict) throw error;
      void this.categorySync.sync();
      return false;
    }
  }

  async saveSettings(options = {}) {
    await this.categorySync.save();
    this.broadcastEditorRefresh();
    if (!options.skipViewRefresh) {
      this.scheduleViewRefresh();
    }
    const nextJournalSettingsKey = this.getJournalReminderSettingsKey();
    if (nextJournalSettingsKey !== this._lastSavedJournalSettingsKey) {
      this._lastSavedJournalSettingsKey = nextJournalSettingsKey;
      this.scheduleDesktopJournalReminderSync({ force: true });
    }
  }

  async classifyTitlePermanently(categoryId, title, options = {}) {
    const previousCategoryId = findExactKeywordCategoryId(this.settings.categories, title);
    this.settings.categories = addKeywordPermanently(
      this.settings.categories,
      categoryId,
      title
    );
    await this.saveSettings(options);
    return { previousCategoryId };
  }

  async unclassifyTitlePermanently(title, restoreCategoryId = null, options = {}) {
    if (restoreCategoryId) {
      this.settings.categories = addKeywordPermanently(
        this.settings.categories,
        restoreCategoryId,
        title
      );
    } else {
      this.settings.categories = removeKeywordPermanently(this.settings.categories, title);
    }
    await this.saveSettings(options);
  }

  broadcastEditorRefresh() {
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.editor && view.editor.cm) {
        view.editor.cm.dispatch({
          effects: refreshTimelineDecorationsEffect.of(null),
        });
      }
    }
  }

  cancelScheduledViewRefresh() {
    if (this._refreshTimer) {
      window.clearTimeout(this._refreshTimer);
      this._refreshTimer = null;
    }
    this._pendingRefreshKind = null;
  }

  async refreshStatsViewsNow() {
    this.cancelScheduledViewRefresh();
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_TIMELINE);
    for (const leaf of leaves) {
      if (leaf.view && typeof leaf.view.render === "function") {
        await leaf.view.render();
      }
    }
  }

  maybeScheduleDesktopTodoSyncForDate(diaryDate) {
    if (!Platform?.isDesktopApp || !diaryDate) return;
    const today = formatDateKey(this.now());
    const todayIdx = dateKeyToDayIndex(today);
    const fileIdx = dateKeyToDayIndex(diaryDate);
    if (todayIdx == null || fileIdx == null) return;
    if (fileIdx === todayIdx || fileIdx === todayIdx - 1) {
      this.scheduleDesktopTodoReminderSync();
    }
  }

  scheduleDesktopTodoReminderSync(options = {}) {
    if (!Platform?.isDesktopApp || this._unloaded) return;
    if (options.force) this._pendingTodoReminderForce = true;
    if (this._todoReminderTimer) {
      window.clearTimeout(this._todoReminderTimer);
    }
    this._todoReminderTimer = window.setTimeout(() => {
      const force = this._pendingTodoReminderForce;
      this._pendingTodoReminderForce = false;
      this._todoReminderTimer = null;
      void this.syncDesktopTodoReminderNow({ force });
    }, TODO_REMINDER_SYNC_DELAY_MS);
  }

  getJournalReminderSettingsKey() {
    const s = this.settings || {};
    return `${s.hourlyReminder ? 1 : 0}|${s.doNotDisturb ? 1 : 0}|${s.quietStart || ""}|${s.quietEnd || ""}|${s.diaryFolder || ""}`;
  }

  maybeScheduleDesktopJournalSyncForDate(diaryDate) {
    if (!Platform?.isDesktopApp || !diaryDate) return;
    const today = formatDateKey(this.now());
    if (diaryDate === today) {
      this.scheduleDesktopJournalReminderSync();
    }
  }

  scheduleDesktopJournalReminderSync(options = {}) {
    if (!Platform?.isDesktopApp || this._unloaded) return;
    if (options.force) this._pendingJournalReminderForce = true;
    if (this._journalReminderTimer) {
      window.clearTimeout(this._journalReminderTimer);
    }
    this._journalReminderTimer = window.setTimeout(() => {
      const force = this._pendingJournalReminderForce;
      this._pendingJournalReminderForce = false;
      this._journalReminderTimer = null;
      this.syncDesktopJournalReminderNow({ force });
    }, JOURNAL_REMINDER_SYNC_DELAY_MS);
  }

  spawnDesktopReminderLauncher(launcherFileName) {
    if (!Platform?.isDesktopApp || !launcherFileName) return;
    const nodeRequire = typeof window !== "undefined" && typeof window.require === "function"
      ? window.require
      : null;
    if (!nodeRequire) return;
    try {
      const fs = nodeRequire("fs");
      const pathMod = nodeRequire("path");
      const cp = nodeRequire("child_process");
      const localAppData = typeof process !== "undefined" ? process.env?.LOCALAPPDATA : "";
      if (!localAppData) return;
      const launcher = pathMod.join(localAppData, "ObsidianJournalReminder", launcherFileName);
      if (!fs.existsSync(launcher)) return;
      const child = cp.spawn("wscript.exe", ["//B", "//NoLogo", launcher], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      if (child && typeof child.unref === "function") child.unref();
    } catch (_) {
      // Desktop reminder refresh must never disturb Obsidian editing or shutdown.
    }
  }

  spawnDesktopTodoSyncLauncher() {
    this.spawnDesktopReminderLauncher("todo-sync-launcher.vbs");
  }

  spawnDesktopJournalSyncLauncher() {
    this.spawnDesktopReminderLauncher("journal-sync-launcher.vbs");
  }

  syncDesktopJournalReminderNow(options = {}) {
    if (!Platform?.isDesktopApp || this._unloaded) return;
    try {
      const today = formatDateKey(this.now());
      const resolvedToday = this.resolveDiaryByDate(today);
      let minuteBucket = "missing";
      if (resolvedToday.status === "found") {
        const mtimeMs = Number(resolvedToday.file?.stat?.mtime);
        minuteBucket = Number.isFinite(mtimeMs) && mtimeMs > 0
          ? String(Math.floor(mtimeMs / 60000))
          : String(Math.floor(this.now().getTime() / 60000));
      }
      const nextKey = `${today}\0${minuteBucket}\0${this.getJournalReminderSettingsKey()}`;
      if (!options.force && this._lastJournalReminderKey === nextKey) return;
      this._lastJournalReminderKey = nextKey;
      this.spawnDesktopJournalSyncLauncher();
    } catch (_) {
      // Desktop reminder refresh must never disturb Obsidian editing.
    }
  }

  async syncDesktopTodoReminderNow(options = {}) {
    if (!Platform?.isDesktopApp || this._unloaded) return;
    const nodeRequire = typeof window !== "undefined" && typeof window.require === "function"
      ? window.require
      : null;
    if (!nodeRequire) return;
    try {
      const today = formatDateKey(this.now());
      const todayIdx = dateKeyToDayIndex(today);
      const resolvedToday = this.resolveDiaryByDate(today);
      let digest = "";
      if (resolvedToday.status === "found") {
        const todayContent = await this.app.vault.cachedRead(resolvedToday.file);
        let prevDate = null;
        let prevContent;
        if (todayIdx != null) {
          const prevDt = new Date((todayIdx - 1) * 86400000);
          prevDate = `${prevDt.getUTCFullYear()}-${String(prevDt.getUTCMonth() + 1).padStart(2, "0")}-${String(prevDt.getUTCDate()).padStart(2, "0")}`;
          const resolvedPrev = this.resolveDiaryByDate(prevDate);
          if (resolvedPrev.status === "found") {
            prevContent = await this.app.vault.cachedRead(resolvedPrev.file);
          }
        }
        const { items } = collectTodayTodoReminders(todayContent, today, {
          path: resolvedToday.file.path,
          prevDate,
          prevContent,
        });
        digest = formatTodoReminderDigest(items);
      }
      const nextKey = `${today}\0${digest}`;
      if (!options.force && this._lastTodoReminderKey === nextKey) return;
      this._lastTodoReminderKey = nextKey;
      this.spawnDesktopTodoSyncLauncher();
    } catch (_) {
      // Desktop reminder refresh must never disturb Obsidian editing.
    }
  }

  getDiaryDateFromPath(filePath) {
    if (!filePath) return null;
    const normalized = normalizeRelPath(filePath);
    if (hasParentDirSegment(normalized)) return null;
    if (isProtectedFreeZonePath(normalized) || !this.isInDiaryFolder(normalized)) return null;
    const base = normalized.split("/").pop() || "";
    if (!base.toLowerCase().endsWith(".md")) return null;
    const stem = base.slice(0, -3);
    return RE_DIARY_BASENAME.test(stem) && dateKeyToDayIndex(stem) != null ? stem : null;
  }

  getDiaryDateFromFile(file) {
    if (!file || !file.path) return null;
    if (String(file.extension || "").toLowerCase() !== "md") return null;
    return this.getDiaryDateFromPath(file.path);
  }

  isInDiaryFolder(path) {
    const root = normalizeRelPath(this.settings.diaryFolder).toLowerCase();
    const normalized = normalizeRelPath(path).toLowerCase();
    if (!root || hasParentDirSegment(root) || hasParentDirSegment(normalized)) return false;
    return normalized.startsWith(root + "/");
  }

  getProtectionReason(targetPath) {
    if (!targetPath) return null;
    if (hasParentDirSegment(targetPath) || /^[A-Za-z]:/.test(String(targetPath).trim())) {
      return "目标路径包含非法越界片段，已跳过自动写入：" + targetPath;
    }
    if (isProtectedFreeZonePath(targetPath)) {
      return "目标路径位于受保护自由区（自由笔记/、Notes/、可能箱/ 或 屏幕时间/），已跳过自动写入：" + targetPath;
    }
    if (isKeepFileName(targetPath)) {
      return "目标文件带有 _keep 人工接管标记，已跳过自动写入：" + targetPath;
    }
    const files = this.app.vault.getFiles?.() ?? this.app.vault.getMarkdownFiles();
    const takeover = findKeepTakeoverPath(targetPath, files.map((item) => item.path));
    if (takeover) {
      return "同目录存在 _keep 人工接管文件（" + takeover + "），已跳过自动写入：" + targetPath;
    }
    return null;
  }

  resolveDiaryByDate(date) {
    const matches = this.diaryFiles()
      .filter((file) => file.basename === date)
      .sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
    if (matches.length === 0) return { status: "missing", files: [] };
    if (matches.length === 1) return { status: "found", file: matches[0], files: matches };
    return { status: "conflict", files: matches };
  }

  getDiaryWriteConflictReason(file) {
    if (!file?.path) return "目标日记路径无效，已跳过写入。";
    const date = this.getDiaryDateFromFile(file);
    if (!date) return "目标文件不在当前日记根目录或文件名非有效日期，已跳过写入：" + file.path;
    const resolved = this.resolveDiaryByDate(date);
    if (resolved.status === "conflict") {
      return "发现多份同日期日记，已跳过写入：" + resolved.files.map((f) => f.path).join("、");
    }
    if (
      resolved.status !== "found" ||
      normalizeRelPath(resolved.file.path).toLowerCase() !== normalizeRelPath(file.path).toLowerCase()
    ) {
      return "目标日记已不存在于当前日记根目录，已跳过写入：" + file.path;
    }
    return null;
  }

  canonicalDiaryEntries() {
    const byDate = new Map();
    for (const file of this.diaryFiles()) {
      const list = byDate.get(file.basename) ?? [];
      list.push(file);
      byDate.set(file.basename, list);
    }
    const entries = [];
    for (const [date, files] of [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const sorted = [...files].sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
      const standardKey = normalizeRelPath(this.todayPaths(date).diary).toLowerCase();
      const chosen = sorted.find((f) => normalizeRelPath(f.path).toLowerCase() === standardKey) ?? sorted[0];
      entries.push({ date, file: chosen, duplicates: sorted.length > 1 ? sorted : null });
    }
    return entries;
  }

  getActiveDiaryDate() {
    const activeFile =
      this.app.workspace && typeof this.app.workspace.getActiveFile === "function"
        ? this.app.workspace.getActiveFile()
        : null;
    const fromActive = this.getDiaryDateFromFile(activeFile);
    if (fromActive) return fromActive;
    const mdLeaves =
      this.app.workspace && typeof this.app.workspace.getLeavesOfType === "function"
        ? this.app.workspace.getLeavesOfType("markdown")
        : [];
    for (const leaf of mdLeaves) {
      const d = this.getDiaryDateFromFile(leaf.view && leaf.view.file);
      if (d) return d;
    }
    return null;
  }

  syncStatsViewsToDiaryFile(file) {
    const dateStr = this.getDiaryDateFromFile(file);
    if (!dateStr) return;
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_TIMELINE);
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view && typeof view.render === "function" && view.anchorDate !== dateStr) {
        view.anchorDate = dateStr;
        if (view.mode !== "search" && view.mode !== "dict") {
          view.render();
        }
      }
    }
  }

  checkDateRollover() {
    const currentToday = formatDateKey(this.now());
    if (this.autoCloseEnabled() && this._sweptToday !== currentToday && !this._sweepScheduled) {
      this._sweepScheduled = true;
      void this.runDiaryAction(() => this.sweepHistory(this.now())).finally(() => {
        this._sweepScheduled = false;
      });
    }
    if (currentToday === this._lastKnownToday) return;
    this.broadcastEditorRefresh();
    const prevToday = this._lastKnownToday;
    this._lastKnownToday = currentToday;
    this._lastTodoReminderKey = null;
    this._lastJournalReminderKey = null;
    this.scheduleDesktopTodoReminderSync({ force: true });
    this.scheduleDesktopJournalReminderSync({ force: true });
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_TIMELINE);
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view && typeof view.render === "function") {
        if (view.anchorDate === prevToday) {
          view.anchorDate = currentToday;
        }
        view.render();
      }
    }
  }

  scheduleViewRefresh(options = {}) {
    const nextKind = options.source === "diary"
      ? (this._pendingRefreshKind === "all" ? "all" : "diary")
      : "all";
    this.cancelScheduledViewRefresh();
    this._pendingRefreshKind = nextKind;
    this._refreshTimer = window.setTimeout(() => {
      const kind = this._pendingRefreshKind || "all";
      this._refreshTimer = null;
      this._pendingRefreshKind = null;
      const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_TIMELINE);
      for (const leaf of leaves) {
        if (leaf.view && typeof leaf.view.render === "function") {
          if (kind === "diary" && (leaf.view.mode === "dict" || leaf.view.mode === "search")) continue;
          leaf.view.render();
        }
      }
    }, 300);
  }

  async activateStatsView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_TIMELINE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE_TIMELINE, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  async openDiaryByPath(filePath) {
    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (!file) return;
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file);
  }

  now() {
    return new Date();
  }

  get autoCloseStorageKey() {
    return "obsidian-journal-timeline:" + (this.app.appId || this.app.vault.getName()) + ":autoCloseHistory";
  }

  autoCloseEnabled() {
    try {
      const saved = window.localStorage.getItem(this.autoCloseStorageKey);
      if (saved != null) return saved === "true";
    } catch (_) {
      // Storage can be unavailable in a restricted webview.
    }
    return this._autoCloseOverride ?? Boolean(Platform?.isMobile);
  }

  setAutoCloseEnabled(value) {
    this._autoCloseOverride = value;
    try {
      window.localStorage.setItem(this.autoCloseStorageKey, String(value));
    } catch (_) {
      new Notice("此设备无法保存自动结案设置，本次运行期间生效。");
    }
    if (value) this.checkDateRollover();
  }

  async setDoNotDisturb(value) {
    this.settings.doNotDisturb = value;
    await this.saveSettings();
  }

  async toggleDoNotDisturb() {
    const enabled = !this.settings.doNotDisturb;
    await this.setDoNotDisturb(enabled);
    new Notice(enabled ? "已开启写日记提醒免打扰" : "已关闭写日记提醒免打扰");
  }

  insertBodyTimestamp(editor, view = null) {
    const activePath = view?.file?.path || this.app?.workspace?.getActiveFile?.()?.path || "";
    if (isInScreenTimeDir(activePath)) {
      new Notice("屏幕时间目录受保护，禁止插入正文时间戳");
      return;
    }
    const result = applyBodyTimestamp(editor.getValue(), editor.getCursor(), this.now());
    if (!result.edits || !result.edits.length) return;
    const [edit] = result.edits;
    editor.replaceRange(edit.text, edit.from, edit.to);
    const pos = { line: result.cursorLine, ch: result.cursorCh };
    editor.setCursor(pos);
    if (typeof editor.scrollIntoView === "function") {
      editor.scrollIntoView({ from: pos, to: pos }, true);
    }
  }

  diaryFiles() {
    return this.app.vault.getMarkdownFiles().filter((file) => this.getDiaryDateFromFile(file));
  }

  fileByPath(filePath) {
    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (file) return file.extension === "md" ? file : null;
    const key = filePath.toLowerCase();
    return this.app.vault.getMarkdownFiles().find((item) => item.path.toLowerCase() === key) ?? null;
  }

  editingLeaves(file) {
    return this.app.workspace.getLeavesOfType("markdown").filter((leaf) => {
      const view = leaf.view;
      return view instanceof MarkdownView && view.file?.path.toLowerCase() === file.path.toLowerCase() &&
        view.editor && view.getMode() === "source";
    });
  }

  diaryBuffer(file) {
    const editing = this.editingLeaves(file);
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    const view = editing.find((leaf) => leaf.view === active)?.view ?? editing[0]?.view;
    if (!view) return { conflicted: false, hasUnsaved: false };
    const content = view.editor.getValue();
    return {
      view,
      editor: view.editor,
      content,
      leaves: editing,
      conflicted: editing.some((leaf) => leaf.view.editor.getValue() !== content),
      hasUnsaved: editing.some((leaf) => leaf.view.dirty !== false || leaf.view.saving === true),
    };
  }

  async readDiary(file, authoritative = true) {
    const buffer = this.diaryBuffer(file);
    if (buffer.conflicted && authoritative) {
      throw new Error("同一日记在多个编辑窗格中内容不一致，请先保留要使用的版本。");
    }
    return buffer.conflicted || !buffer.editor || !buffer.hasUnsaved
      ? this.app.vault.cachedRead(file)
      : buffer.content;
  }

  async changeDiary(file, transform, guard = () => !this._unloaded) {
    if (!guard()) return { deferred: true };
    const protectedReason = this.getProtectionReason(file?.path);
    if (protectedReason) return { skippedProtected: true, reason: protectedReason, edits: [] };
    const conflictReason = this.getDiaryWriteConflictReason(file);
    if (conflictReason) return { skippedConflict: true, reason: conflictReason, edits: [] };
    const buffer = this.diaryBuffer(file);
    if (buffer.conflicted) return { deferred: true };
    if (buffer.editor) {
      const result = transform(buffer.content, buffer);
      for (const edit of reverseDocumentOrder(result.edits)) {
        buffer.editor.replaceRange(edit.text, edit.from, edit.to);
      }
      return result;
    }

    const snapshot = await this.app.vault.read(file);
    const recheckProtected = this.getProtectionReason(file?.path);
    if (recheckProtected) return { skippedProtected: true, reason: recheckProtected, edits: [] };
    const recheckConflict = this.getDiaryWriteConflictReason(file);
    if (recheckConflict) return { skippedConflict: true, reason: recheckConflict, edits: [] };
    if (!guard() || this.editingLeaves(file).length) return { deferred: true };
    const preview = transform(snapshot, {});
    if (!preview.edits.length) return preview;
    let result = { deferred: true };
    await this.app.vault.process(file, (latest) => {
      const liveProtected = this.getProtectionReason(file?.path);
      if (liveProtected) {
        result = { skippedProtected: true, reason: liveProtected, edits: [] };
        return latest;
      }
      const liveConflict = this.getDiaryWriteConflictReason(file);
      if (liveConflict) {
        result = { skippedConflict: true, reason: liveConflict, edits: [] };
        return latest;
      }
      if (!guard() || this.editingLeaves(file).length) return latest;
      result = transform(latest, {});
      return applyTextEdits(latest, result.edits);
    });
    return result;
  }

  runDiaryAction(action) {
    const task = this._diaryQueue.then(async () => {
      if (this._unloaded) return null;
      try {
        return await action();
      } catch (error) {
        if (!this._unloaded) new Notice("日记操作暂缓：" + error.message);
        return null;
      }
    });
    this._diaryQueue = task;
    return task;
  }

  async closeHistory(now, daysBack) {
    const today = dateKeyToDayIndex(formatDateKey(now));
    const files = this.diaryFiles().filter((file) => {
      const age = today - dateKeyToDayIndex(file.basename);
      return age >= 1 && age <= daysBack;
    });
    let changed = 0;
    let deferred = false;
    const notifiedConflicts = new Set();
    for (const file of files) {
      const result = await this.changeDiary(file, (content) => closePendingTasks(content, file.basename));
      if (result.skippedConflict && !notifiedConflicts.has(file.basename)) {
        notifiedConflicts.add(file.basename);
        new Notice(result.reason);
      }
      changed += Number(Boolean(result.edits?.length));
      deferred ||= Boolean(result.deferred);
    }
    return { changed, deferred };
  }

  async sweepHistory(now) {
    const today = formatDateKey(now);
    if (!this.autoCloseEnabled() || this._sweptToday === today) return;
    const result = await this.closeHistory(now, 30);
    if (!result.deferred) this._sweptToday = today;
    if (result.changed) this.scheduleViewRefresh({ source: "diary" });
  }

  scheduleLateHistoryClose(file, { onlyNonEditing = false } = {}) {
    if (!this.autoCloseEnabled() || this._unloaded) return;
    const date = this.getDiaryDateFromFile(file);
    if (!date) return;
    const todayIndex = dateKeyToDayIndex(formatDateKey(this.now()));
    const age = todayIndex - dateKeyToDayIndex(date);
    if (age < 1 || age > 30) return;
    if (onlyNonEditing && this.editingLeaves(file).length > 0) return;
    if (this.getProtectionReason(file.path)) return;
    const prev = this._lateClosePaths.get(file.path);
    this._lateClosePaths.set(file.path, prev === false ? false : onlyNonEditing);
    window.clearTimeout(this._lateCloseTimer);
    this._lateCloseTimer = window.setTimeout(() => {
      this._lateCloseTimer = null;
      void this.runDiaryAction(() => this.flushLateHistoryClose());
    }, LATE_HISTORY_CLOSE_DELAY_MS);
  }

  async flushLateHistoryClose() {
    if (!this.autoCloseEnabled() || this._unloaded || !this._lateClosePaths.size) {
      this._lateClosePaths.clear();
      return;
    }
    const pending = [...this._lateClosePaths.entries()];
    this._lateClosePaths.clear();
    const todayIndex = dateKeyToDayIndex(formatDateKey(this.now()));
    let changed = 0;
    for (const [filePath, onlyNonEditing] of pending) {
      const file = this.fileByPath(filePath);
      const date = this.getDiaryDateFromFile(file);
      if (!file || !date) continue;
      const age = todayIndex - dateKeyToDayIndex(date);
      if (age < 1 || age > 30) continue;
      if (onlyNonEditing && this.editingLeaves(file).length > 0) continue;
      const result = await this.changeDiary(file, (content) => closePendingTasks(content, date));
      changed += Number(Boolean(result.edits?.length));
    }
    if (changed) this.scheduleViewRefresh({ source: "diary" });
  }

  async readHistory(today) {
    return Promise.all(
      this.canonicalDiaryEntries()
        .filter((entry) => entry.date < today)
        .map(async ({ date, file }) => ({
          date,
          content: await this.readDiary(file),
        }))
    );
  }

  todayPaths(today) {
    const year = today.slice(0, 4);
    const month = today.slice(5, 7);
    const root = normalizeRelPath(this.settings.diaryFolder) || "日记";
    const folder = root + "/" + year + "/" + month;
    return { folder, diary: folder + "/" + today + ".md", month: folder + "/" + today.slice(0, 7) + "-00 月索引.md" };
  }

  async readMonthIndex(paths) {
    const file = this.fileByPath(paths.month);
    return file ? this.readDiary(file) : "";
  }

  async ensureFolder(folderPath) {
    let current = "";
    for (const part of folderPath.split("/").filter(Boolean)) {
      const requested = current ? current + "/" + part : part;
      const key = requested.toLowerCase();
      const lookup = () => this.app.vault.getAbstractFileByPath(requested) ??
        this.app.vault.getAllLoadedFiles?.().find((entry) => entry.path.toLowerCase() === key);
      let folder = lookup();
      if (!folder) {
        try {
          folder = await this.app.vault.createFolder(requested) ?? lookup();
        } catch (error) {
          folder = lookup();
          if (!folder) throw error;
        }
      }
      if (folder?.extension != null) throw new Error("日记目录被同名文件占用：" + folder.path);
      current = folder?.path ?? requested;
    }
    return current;
  }

  medLabelForHistory(today, history) {
    return computeMedListLabel(today, history.map((day) => ({
      date: day.date,
      medLabel: extractTimelineMedLabel(day.content),
    })));
  }

  async getOrCreateDiary(targetDate, { isToday = false, abortOnRollover = false, paths = null } = {}) {
    const existing = this.resolveDiaryByDate(targetDate);
    if (existing.status === "found") return { file: existing.file, created: false };
    if (existing.status === "conflict") {
      throw new Error("发现多份同日期日记，已暂缓自动建档与写入：" + existing.files.map((f) => f.path).join("、"));
    }
    const targetPaths = paths || this.todayPaths(targetDate);
    const protectedReason = this.getProtectionReason(targetPaths.diary);
    if (protectedReason) throw new Error(protectedReason);
    const [history, monthIndex] = await Promise.all([
      this.readHistory(targetDate),
      this.readMonthIndex(targetPaths),
    ]);
    const medLabel = this.medLabelForHistory(targetDate, history);
    const tasks = buildTodayTaskLines(history, targetDate, medLabel, monthIndex);
    const folder = await this.ensureFolder(targetPaths.folder);
    if (this._unloaded) return null;
    let createdAt;
    if (isToday) {
      const liveNow = this.now();
      if (formatDateKey(liveNow) !== targetDate) {
        if (abortOnRollover) return null;
        const [y, m, d] = targetDate.split("-").map(Number);
        createdAt = new Date(y, m - 1, d, 0, 0, 0);
      } else {
        createdAt = liveNow;
      }
    } else {
      const [y, m, d] = targetDate.split("-").map(Number);
      createdAt = new Date(y, m - 1, d, 0, 0, 0);
    }
    const arrivedDuringRead = this.resolveDiaryByDate(targetDate);
    if (arrivedDuringRead.status === "found") return { file: arrivedDuringRead.file, created: false };
    if (arrivedDuringRead.status === "conflict") {
      throw new Error("发现多份同日期日记，已暂缓自动建档与写入：" + arrivedDuringRead.files.map((f) => f.path).join("、"));
    }
    const targetPath = folder + "/" + targetDate + ".md";
    const postReadProtected = this.getProtectionReason(targetPath);
    if (postReadProtected) throw new Error(postReadProtected);
    const initial = [
      "---",
      "date: '" + targetDate + "'",
      "星期: " + WEEKDAY_ZH[createdAt.getDay()],
      "天气: ",
      "夜间睡眠: ",
      "小睡: ",
      "状态: ",
      "---",
      ...buildTimelineSectionLines(null, { nowDate: createdAt, medLabel, taskLines: tasks }),
      "今日状态：",
      "",
    ].join("\n");
    const prior = await this.resolvePriorForDate(targetDate);
    const plans = reconcilePlans(initial, targetDate, new Map(), new Set(), { prior });
    try {
      const file = await this.app.vault.create(targetPath, applyTextEdits(initial, plans.edits));
      return { file, created: true };
    } catch (error) {
      const arrivedDuringCreate = this.resolveDiaryByDate(targetDate);
      if (arrivedDuringCreate.status === "found") return { file: arrivedDuringCreate.file, created: false };
      throw error;
    }
  }

  async getOrCreateTodayDiary(now, paths) {
    const res = await this.getOrCreateDiary(formatDateKey(now), {
      isToday: true,
      abortOnRollover: true,
      paths,
    });
    return res ? res.file : null;
  }

  withTodayDiary(action) {
    return this.runDiaryAction(async () => {
      while (!this._unloaded) {
        const now = this.now();
        const today = formatDateKey(now);
        await this.sweepHistory(now);
        if (formatDateKey(this.now()) !== today) continue;
        const paths = this.todayPaths(today);
        const file = await this.getOrCreateTodayDiary(now, paths);
        const current = this.now();
        if (file && !this._unloaded && formatDateKey(current) === today) {
          return action({ file, now: current, today, paths });
        }
      }
      return null;
    });
  }

  async focusDiary(file, result, source = Boolean(result)) {
    const workspace = this.app.workspace;
    const active = workspace.getActiveViewOfType(MarkdownView);
    const opened = workspace.getLeavesOfType("markdown").filter((leaf) =>
      leaf.view.file?.path.toLowerCase() === file.path.toLowerCase()
    );
    const target = opened.find((leaf) => leaf.view === active) ??
      this.editingLeaves(file)[0] ?? opened[0] ?? workspace.getLeaf(false);
    if (!opened.includes(target)) await target.openFile(file);
    workspace.setActiveLeaf(target, { focus: true });

    if (source) {
      const state = target.getViewState();
      if (state.state?.mode !== "source") {
        await target.setViewState({ ...state, state: { ...state.state, mode: "source" } });
      }
      const editor = target.view.editor;
      if (editor && result) {
        const pos = { line: result.cursorLine, ch: result.cursorCh };
        editor.setCursor(pos);
        editor.scrollIntoView?.({ from: pos, to: pos }, true);
        editor.focus();
      }
    }
  }

  openTodayDiary() {
    return this.withTodayDiary(({ file }) => this.focusDiary(file));
  }

  openOrCreateDiaryForDate(dateStr) {
    const cleanDate = String(dateStr || "").trim();
    if (!RE_DIARY_BASENAME.test(cleanDate) || dateKeyToDayIndex(cleanDate) == null) {
      throw new Error("无效的日期格式：" + dateStr);
    }
    return this.runDiaryAction(async () => {
      const now = this.now();
      const isToday = cleanDate === formatDateKey(now);
      if (isToday) {
        await this.sweepHistory(now);
        if (this._unloaded) return null;
      }
      const stillToday = isToday && formatDateKey(this.now()) === cleanDate;
      const res = await this.getOrCreateDiary(cleanDate, { isToday: stillToday });
      if (!res?.file) return null;
      await this.focusDiary(res.file);
      return { path: res.file.path, created: res.created };
    });
  }

  openOrCreateWeekTracking(anchorDate) {
    const bounds = getWeekBounds(anchorDate);
    if (!bounds) throw new Error("无效的周锚点日期：" + anchorDate);
    return this.runDiaryAction(async () => {
      const folderPath = this.todayPaths(bounds.start).folder;
      const prefixKey = normalizeRelPath(folderPath + "/" + bounds.start + " · 周追踪").toLowerCase();
      const targetName = `${bounds.start} · 周追踪(~${bounds.end.slice(5)}).md`;
      const defaultPath = folderPath + "/" + targetName;
      const existing =
        this.fileByPath(defaultPath) ??
        this.app.vault
          .getMarkdownFiles()
          .find((file) => normalizeRelPath(file.path).toLowerCase().startsWith(prefixKey));
      if (existing) {
        await this.focusDiary(existing);
        return { path: existing.path, created: false };
      }
      const protectedReason = this.getProtectionReason(defaultPath);
      if (protectedReason) throw new Error(protectedReason);
      const allDays = await this.loadAllEnrichedDays();
      const dayByDate = new Map(allDays.map((day) => [day.date, day]));
      const fullWeekDays = bounds.dates.map((date, idx) =>
        dayByDate.get(date) || {
          date,
          weekday: WEEKDAY_ZH[(idx + 1) % 7],
          events: [],
          warnings: [],
          tasks: [],
          mood: "",
          bodyWordCount: null,
          nightSleepMin: null,
          napSleepMin: null,
          wearableSleepMin: null,
          inBedSleepMin: null,
          sleepDiffMin: null,
          bedTimeMin: null,
          wakeTimeMin: null,
          hasTimeline: false,
        }
      );
      const tracking = buildWeekTracking(fullWeekDays, formatDateKey(this.now()));
      const content = buildWeeklyTrackingMarkdown(tracking, bounds);
      const folder = await this.ensureFolder(folderPath);
      const targetPath = folder + "/" + targetName;
      const arrived =
        this.fileByPath(targetPath) ??
        this.app.vault
          .getMarkdownFiles()
          .find((file) => normalizeRelPath(file.path).toLowerCase().startsWith(prefixKey));
      if (arrived) {
        await this.focusDiary(arrived);
        return { path: arrived.path, created: false };
      }
      const created = await this.app.vault.create(targetPath, content);
      await this.focusDiary(created);
      return { path: created.path, created: true };
    });
  }

  openOrCreateMonthIndex(monthPrefix) {
    const cleanMonth = String(monthPrefix || "").trim();
    if (!RE_MONTH_KEY.test(cleanMonth)) {
      throw new Error("无效的月份格式：" + monthPrefix);
    }
    return this.runDiaryAction(async () => {
      const paths = this.todayPaths(`${cleanMonth}-01`);
      const existing = this.fileByPath(paths.month);
      if (existing) {
        await this.focusDiary(existing);
        return { path: existing.path, created: false };
      }
      const protectedReason = this.getProtectionReason(paths.month);
      if (protectedReason) throw new Error(protectedReason);
      const allDays = await this.loadAllEnrichedDays();
      const monthDays = allDays.filter((d) => d.date.startsWith(cleanMonth));
      const content = buildMonthIndexMarkdown({
        month: cleanMonth,
        monthDays,
        categories: this.settings.categories,
        todayStr: formatDateKey(this.now()),
      });
      const folder = await this.ensureFolder(paths.folder);
      const targetPath = `${folder}/${cleanMonth}-00 月索引.md`;
      const arrived = this.fileByPath(targetPath);
      if (arrived) {
        await this.focusDiary(arrived);
        return { path: arrived.path, created: false };
      }
      const created = await this.app.vault.create(targetPath, content);
      await this.focusDiary(created);
      return { path: created.path, created: true };
    });
  }

  sortActiveDiaryTimeline() {
    return this.runDiaryAction(async () => {
      if (this._unloaded) return false;
      const activeFile =
        this.app.workspace?.getActiveFile?.() ?? this._lastMarkdownView?.file ?? null;
      const diaryDate = this.getDiaryDateFromFile(activeFile);
      if (!activeFile || !diaryDate) {
        new Notice("请先打开一篇日记，再整理时间轴排序。");
        return false;
      }
      const prior = await this.resolvePriorForDate(diaryDate);
      if (this._unloaded) return false;
      const prevWatchedCompletion =
        this._watchedDiary?.path === activeFile.path && this._watchedDiary.completion instanceof Map
          ? new Map(this._watchedDiary.completion)
          : null;
      let beforeContent = null;
      this.clearPlanTimer();
      this._applyingPlans = true;
      let sortResult;
      try {
        sortResult = await this.changeDiary(
          activeFile,
          (content) => {
            beforeContent = content;
            return sortTimelineHourLines(content, diaryDate, { prior });
          },
          () => !this._unloaded
        );
      } finally {
        this._applyingPlans = false;
      }
      if (sortResult.skippedProtected || sortResult.skippedConflict) {
        new Notice(sortResult.reason || "当前日记受保护，已跳过时间轴排序。");
        return false;
      }
      if (sortResult.deferred) {
        new Notice("日记编辑窗格存在冲突，时间轴排序已暂缓。");
        return false;
      }
      const latestContent = sortResult.content ?? (await this.readDiary(activeFile, false));
      this.reconcileAutoCompleteAfterCommand(
        activeFile,
        diaryDate,
        beforeContent ?? latestContent,
        latestContent,
        prior,
        prevWatchedCompletion
      );
      if (sortResult.edits?.length) {
        this.scheduleViewRefresh({ source: "diary" });
        new Notice("已整理时间轴排序（更新 " + sortResult.changedHours.length + " 行）。");
      } else {
        new Notice("当前日记时间轴已是正确顺序。");
      }
      return true;
    });
  }

  refreshTodayTodos() {
    return this.withTodayDiary(async ({ file, now, today, paths }) => {
      const [history, monthIndex] = await Promise.all([this.readHistory(today), this.readMonthIndex(paths)]);
      if (formatDateKey(this.now()) !== today) return;
      const guard = () => !this._unloaded && formatDateKey(this.now()) === today;
      const medLabel = this.medLabelForHistory(today, history);
      const updated = await this.changeDiary(file, (content) =>
        addMonthTasks(content, history, today, monthIndex, { nowDate: now, medLabel }), guard);
      if (updated.skippedProtected || updated.skippedConflict) throw new Error(updated.reason);
      if (updated.deferred) throw new Error("日记编辑窗格发生变化，待办刷新已暂缓。");
      if (updated.blocked) throw new Error("日记顶部属性尚未闭合。");
      await this.focusDiary(file, null, true);
      if (this._watchedDiary?.path !== file.path) this.watchDiary(file);
      this.clearPlanTimer();
      await this.syncOpenPlans(this._watchedDiary);
      new Notice("今日待办已刷新。");
    });
  }

  applyQuickAutoCompleteState(file, linked) {
    if (!linked || !file) return;
    const delayMs = this._autoCompleteDelayMs > 0 ? this._autoCompleteDelayMs : 0;
    if (delayMs > 0 && linked.nextPending instanceof Map) {
      this.setPendingAutoCompletes(file.path, linked.nextPending);
    }
    if (this._watchedDiary?.path !== file.path) return;
    this._watchedDiary.snapshotRev = (this._watchedDiary.snapshotRev ?? 0) + 1;
    if (this._watchedDiary.completion instanceof Map) {
      for (const key of linked.checkedKeys || []) {
        this._watchedDiary.completion.set(key, true);
      }
      if (delayMs > 0 && linked.nextPending instanceof Map) {
        for (const key of linked.nextPending.keys()) {
          this._watchedDiary.completion.set(key, false);
        }
      }
    } else if (linked.nextCompletion instanceof Map) {
      this._watchedDiary.completion = linked.nextCompletion;
    }
    if (linked.cleanedPlanSlots?.length && this._watchedDiary.previous instanceof Map) {
      for (const { hour, raw } of linked.cleanedPlanSlots) {
        const hourMap = this._watchedDiary.previous.get(hour);
        if (!hourMap) continue;
        hourMap.delete(raw);
        if (!hourMap.size) this._watchedDiary.previous.delete(hour);
      }
      this._planSnapshots.set(file.path, this._watchedDiary.previous);
    }
    if (delayMs > 0) {
      this.scheduleAutoCompleteTimer(this._watchedDiary);
    }
  }

  insertQuickTimeToToday(mode, optionalShortName, options = {}) {
    if (optionalShortName) {
      const check = validateProjectShortName(optionalShortName);
      if (!check.valid) {
        new Notice("无法插入「" + optionalShortName + "」：" + check.reason);
        return Promise.resolve(false);
      }
    }
    return this.withTodayDiary(async ({ file, now, today }) => {
      const content = await this.readDiary(file);
      const existing = readDiaryTodos(content, today).section.found;
      const medLabel = existing ? null : this.medLabelForHistory(today, await this.readHistory(today));
      const prior = await this.resolvePriorForDate(today);
      let linkedResult = null;
      const result = await this.changeDiary(file, (latest, buffer) => {
        linkedResult = null;
        const active = this.app.workspace.getActiveViewOfType(MarkdownView) ?? this._lastMarkdownView;
        const source = buffer.leaves?.find((leaf) => leaf.view === active);
        const cursor = source?.view.editor.getCursor();
        const inserted = applyQuickTimeInsert(latest, now, mode, optionalShortName, { medLabel, cursor, prior });
        if (!inserted.blocked && inserted.edits?.length) {
          linkedResult = reconcileAutoCompleteAfterEdits(latest, inserted.edits, today, {
            prior,
            cursorLine: inserted.cursorLine,
            cursorCh: inserted.cursorCh,
            delayMs: this._autoCompleteDelayMs,
            recordPendingOnly: this._autoCompleteDelayMs > 0,
            nowMs: this.now().getTime(),
            pendingMap: this.getPendingAutoCompletes(file.path),
          });
          if (linkedResult.autoEdits.length || linkedResult.cleanupEdits.length) {
            return {
              ...inserted,
              edits: linkedResult.edits,
              cursorLine: linkedResult.cursorLine,
              cursorCh: linkedResult.cursorCh,
            };
          }
        }
        return inserted;
      }, () => !this._unloaded && formatDateKey(this.now()) === today);
      if (result.skippedProtected || result.skippedConflict) throw new Error(result.reason);
      if (result.deferred) throw new Error("日期或编辑窗格发生变化，快捷打点已暂缓。");
      if (result.blocked) throw new Error("日记顶部属性尚未闭合。");
      this.applyQuickAutoCompleteState(file, linkedResult);
      await this.focusDiary(file, result);
      if (!options.skipViewRefresh) await this.refreshStatsViewsNow();
      return true;
    });
  }

  insertGapIntForDate(dateStr, gap, options = {}) {
    const cleanDate = String(dateStr || "").trim();
    if (!RE_DIARY_BASENAME.test(cleanDate) || dateKeyToDayIndex(cleanDate) == null) {
      new Notice("无效的日记日期，无法插入 int 时间戳。");
      return Promise.resolve(false);
    }
    if (!gap || typeof gap.startMin !== "number" || typeof gap.endMin !== "number") {
      new Notice("无效的时间轴空白时段。");
      return Promise.resolve(false);
    }
    return this.runDiaryAction(async () => {
      if (this._unloaded) return false;
      const resolved = this.resolveDiaryByDate(cleanDate);
      if (resolved.status === "missing") {
        new Notice("该日期尚无日记，无法插入 int 时间戳。");
        return false;
      }
      if (resolved.status === "conflict") {
        throw new Error("发现多份同日期日记，已跳过写入：" + resolved.files.map((f) => f.path).join("、"));
      }
      const file = resolved.file;
      const prior = await this.resolvePriorForDate(cleanDate);
      let linkedResult = null;
      const result = await this.changeDiary(
        file,
        (latest) => {
          linkedResult = null;
          const inserted = applyGapIntInsert(latest, cleanDate, gap, { prior });
          if (!inserted.blocked && inserted.edits?.length) {
            linkedResult = reconcileAutoCompleteAfterEdits(latest, inserted.edits, cleanDate, {
              prior,
              cursorLine: inserted.cursorLine,
              cursorCh: inserted.cursorCh,
              delayMs: this._autoCompleteDelayMs,
              recordPendingOnly: this._autoCompleteDelayMs > 0,
              nowMs: this.now().getTime(),
              pendingMap: this.getPendingAutoCompletes(file.path),
            });
            if (linkedResult.autoEdits.length || linkedResult.cleanupEdits.length) {
              return {
                ...inserted,
                edits: linkedResult.edits,
                cursorLine: linkedResult.cursorLine,
                cursorCh: linkedResult.cursorCh,
              };
            }
          }
          return inserted;
        },
        () => !this._unloaded
      );
      if (result.skippedProtected || result.skippedConflict) {
        new Notice(result.reason || "目标文件受保护，已跳过插入 int。");
        return false;
      }
      if (result.deferred) {
        new Notice("编辑窗格发生变化，插入 int 已暂缓。");
        return false;
      }
      if (result.blocked) {
        new Notice(result.reason || "该空白时段缺少前后相邻事项，无法插入 int 时间戳。");
        return false;
      }
      this.applyQuickAutoCompleteState(file, linkedResult);
      await this.focusDiary(file, result);
      if (result.alreadyExists) {
        new Notice("该空白时段已有待填的 int，已定位光标。");
      } else if (!options.skipViewRefresh) {
        await this.refreshStatsViewsNow();
      }
      return true;
    });
  }

  setDiaryMood(dateStr, moodValue, options = {}) {
    const cleanMood = String(moodValue ?? "").trim();
    const clickedToday = dateStr === formatDateKey(this.now());
    return this.runDiaryAction(async () => {
      if (this._unloaded) return false;
      let targetFile = null;
      const now = this.now();
      const liveToday = formatDateKey(now);
      if (clickedToday && liveToday === dateStr) {
        await this.sweepHistory(now);
        if (this._unloaded) return false;
        if (formatDateKey(this.now()) === dateStr) {
          targetFile = await this.getOrCreateTodayDiary(now, this.todayPaths(dateStr));
        }
      }
      if (!targetFile) {
        const resolved = this.resolveDiaryByDate(dateStr);
        if (resolved.status === "missing") {
          new Notice("该日期尚无日记，无法写入状态。");
          return false;
        }
        if (resolved.status === "conflict") {
          throw new Error("发现多份同日期日记，已跳过写入：" + resolved.files.map((f) => f.path).join("、"));
        }
        targetFile = resolved.file;
      }
      const guard = () =>
        !this._unloaded && this.getDiaryDateFromFile(targetFile) === dateStr;
      const result = await this.changeDiary(
        targetFile,
        (content) => applyFrontmatterProperty(content, "状态", cleanMood),
        guard
      );
      if (result.skippedProtected || result.skippedConflict) throw new Error(result.reason);
      if (result.deferred) throw new Error("日记编辑窗格发生变化，状态写入已暂缓。");
      if (result.blocked) throw new Error("日记顶部属性结构异常或尚未闭合，请手动修改状态属性。");
      if (!options.skipViewRefresh) await this.refreshStatsViewsNow();
      return true;
    });
  }

  prevDateOf(dateStr) {
    const idx = dateKeyToDayIndex(dateStr);
    return idx == null ? null : dayIndexToDateKey(idx - 1);
  }

  nextDateOf(dateStr) {
    const idx = dateKeyToDayIndex(dateStr);
    return idx == null ? null : dayIndexToDateKey(idx + 1);
  }

  invalidatePrevDayCarryForDate(changedDate) {
    const changedIdx = dateKeyToDayIndex(changedDate);
    if (changedIdx == null) return;
    if (!this._prevDayCarryCache) this._prevDayCarryCache = new Map();
    if (!this._prevDayCarryRev) this._prevDayCarryRev = new Map();
    for (let step = 1; step <= PREV_DAY_CARRY_MAX_DAYS; step++) {
      if (step > 1) {
        const bridgeDate = dayIndexToDateKey(changedIdx + step - 1);
        if (!bridgeDate || this.resolveDiaryByDate(bridgeDate).status !== "found") break;
      }
      const nextDate = dayIndexToDateKey(changedIdx + step);
      if (!nextDate) break;
      const hadPrevNonEmpty = hasCarryContent(this._prevDayCarryCache.get(nextDate));
      this._prevDayCarryCache.delete(nextDate);
      this._prevDayCarryRev.set(nextDate, (this._prevDayCarryRev.get(nextDate) ?? 0) + 1);
      const shouldRefresh =
        this._watchedDiary?.date === nextDate || hadPrevNonEmpty;
      if (shouldRefresh) {
        const watched = this._watchedDiary?.date === nextDate ? this._watchedDiary : null;
        const promise = this.resolvePriorForDate(nextDate, {
          refreshEditors: true,
          forceRefreshIfEmpty: hadPrevNonEmpty,
        });
        const expectedRev = this._prevDayCarryRev.get(nextDate);
        void promise.then(() => {
          if (
            watched &&
            !this._unloaded &&
            this._watchedDiary === watched &&
            this._prevDayCarryRev.get(nextDate) === expectedRev
          ) {
            this.refreshWatchedPlanSnapshot(watched.file);
          }
        });
      }
    }
  }

  getCachedPriorForDate(dateStr) {
    if (!dateStr || dateKeyToDayIndex(dateStr) == null) return undefined;
    if (!this._prevDayCarryCache) this._prevDayCarryCache = new Map();
    if (this._prevDayCarryCache.has(dateStr)) {
      return this._prevDayCarryCache.get(dateStr);
    }
    void this.resolvePriorForDate(dateStr, { refreshEditors: true });
    return undefined;
  }

  async resolvePriorForDate(dateStr, { refreshEditors = false, forceRefreshIfEmpty = false } = {}) {
    if (!dateStr || this._unloaded) return undefined;
    if (!this._prevDayCarryCache) this._prevDayCarryCache = new Map();
    if (!this._prevDayCarryRev) this._prevDayCarryRev = new Map();
    const targetIdx = dateKeyToDayIndex(dateStr);
    if (targetIdx == null) return undefined;
    const rev = (this._prevDayCarryRev.get(dateStr) ?? 0) + 1;
    this._prevDayCarryRev.set(dateStr, rev);

    const prevFiles = [];
    for (let step = 1; step <= PREV_DAY_CARRY_MAX_DAYS; step++) {
      const prevDate = dayIndexToDateKey(targetIdx - step);
      if (!prevDate) break;
      const resolved = this.resolveDiaryByDate(prevDate);
      if (resolved.status !== "found") break;
      prevFiles.unshift({ date: prevDate, file: resolved.file });
    }

    let carry = undefined;
    if (prevFiles.length > 0) {
      const prevDays = [];
      for (const item of prevFiles) {
        try {
          const content = await this.readDiary(item.file, false);
          prevDays.push({ date: item.date, content });
        } catch {
          prevDays.length = 0;
        }
        if (this._unloaded || this._prevDayCarryRev.get(dateStr) !== rev) {
          return undefined;
        }
      }
      if (prevDays.length > 0) {
        try {
          carry = extractPrevDayCarryChain(prevDays);
        } catch {
          carry = undefined;
        }
      }
    }

    if (this._unloaded || this._prevDayCarryRev.get(dateStr) !== rev) {
      return undefined;
    }

    const hadKey = this._prevDayCarryCache.has(dateStr);
    const prevCarry = this._prevDayCarryCache.get(dateStr);
    this._prevDayCarryCache.set(dateStr, carry);
    if (
      refreshEditors &&
      (forceRefreshIfEmpty ||
        (!hadKey
          ? hasCarryContent(carry)
          : prevCarry !== carry && (hasCarryContent(prevCarry) || hasCarryContent(carry))))
    ) {
      this.refreshTimelineEditorDecorations();
    }
    return carry;
  }

  refreshTimelineEditorDecorations() {
    const leaves = this.app.workspace.getLeavesOfType?.("markdown") || [];
    for (const leaf of leaves) {
      const cm = leaf?.view?.editor?.cm;
      if (cm && typeof cm.dispatch === "function") {
        try {
          cm.dispatch({ effects: refreshTimelineDecorationsEffect.of(null) });
        } catch {}
      }
    }
  }

  get pendingAutoCompleteStorageKey() {
    return "obsidian-journal-timeline:" + (this.app.appId || this.app.vault.getName()) + ":pendingAutoComplete";
  }

  pendingPathKey(filePath) {
    return normalizeRelPath(filePath).toLowerCase();
  }

  loadPendingAutoCompletes() {
    this._pendingAutoCompletes = new Map();
    const nowMs = this.now().getTime();
    try {
      const raw = window.localStorage?.getItem(this.pendingAutoCompleteStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      for (const [pathKey, entries] of Object.entries(parsed)) {
        if (!pathKey || !entries || typeof entries !== "object" || Array.isArray(entries)) continue;
        const map = new Map();
        for (const [taskKey, info] of Object.entries(entries)) {
          if (!info || typeof info !== "object") continue;
          const dueAt = Number(info.dueAt);
          if (!Number.isFinite(dueAt) || dueAt < nowMs - PENDING_AUTO_COMPLETE_MAX_AGE_MS) continue;
          map.set(taskKey, { dueAt, signature: String(info.signature || "") });
        }
        if (map.size) this._pendingAutoCompletes.set(pathKey, map);
      }
    } catch (_) {
      // Ignore storage unavailability or corrupted payload.
    }
  }

  savePendingAutoCompletes() {
    const nowMs = this.now().getTime();
    const out = {};
    for (const [pathKey, map] of this._pendingAutoCompletes) {
      if (!(map instanceof Map) || !map.size) continue;
      const obj = {};
      let count = 0;
      for (const [taskKey, info] of map) {
        if (!info || !Number.isFinite(info.dueAt)) continue;
        if (info.dueAt < nowMs - PENDING_AUTO_COMPLETE_MAX_AGE_MS) continue;
        obj[taskKey] = { dueAt: info.dueAt, signature: String(info.signature || "") };
        count++;
      }
      if (count > 0) out[pathKey] = obj;
    }
    try {
      if (Object.keys(out).length) {
        window.localStorage?.setItem?.(this.pendingAutoCompleteStorageKey, JSON.stringify(out));
      } else {
        window.localStorage?.removeItem?.(this.pendingAutoCompleteStorageKey);
      }
    } catch (_) {
      // Ignore storage write failures in restricted environments.
    }
  }

  getPendingAutoCompletes(filePath) {
    if (!filePath || !(this._pendingAutoCompletes instanceof Map)) return new Map();
    const existing = this._pendingAutoCompletes.get(this.pendingPathKey(filePath));
    if (!(existing instanceof Map) || !existing.size) return new Map();
    const copy = new Map();
    for (const [k, v] of existing) {
      copy.set(k, { dueAt: v.dueAt, signature: v.signature });
    }
    return copy;
  }

  setPendingAutoCompletes(filePath, map) {
    if (!filePath) return;
    if (!(this._pendingAutoCompletes instanceof Map)) this._pendingAutoCompletes = new Map();
    const key = this.pendingPathKey(filePath);
    if (map instanceof Map && map.size) {
      const copy = new Map();
      for (const [k, v] of map) {
        if (!v || !Number.isFinite(v.dueAt)) continue;
        copy.set(k, { dueAt: v.dueAt, signature: String(v.signature || "") });
      }
      if (copy.size) this._pendingAutoCompletes.set(key, copy);
      else this._pendingAutoCompletes.delete(key);
    } else {
      this._pendingAutoCompletes.delete(key);
    }
    this.savePendingAutoCompletes();
  }

  deletePendingAutoCompletes(filePath) {
    if (!filePath || !(this._pendingAutoCompletes instanceof Map)) return;
    if (this._pendingAutoCompletes.delete(this.pendingPathKey(filePath))) {
      this.savePendingAutoCompletes();
    }
  }

  renamePendingAutoCompletes(oldPath, newPath) {
    if (!oldPath || !newPath || !(this._pendingAutoCompletes instanceof Map)) return;
    const oldKey = this.pendingPathKey(oldPath);
    const newKey = this.pendingPathKey(newPath);
    if (oldKey === newKey) return;
    const prev = this._pendingAutoCompletes.get(oldKey);
    if (!prev) return;
    this._pendingAutoCompletes.delete(oldKey);
    this._pendingAutoCompletes.set(newKey, prev);
    this.savePendingAutoCompletes();
  }

  clearPlanTimer() {
    window.clearTimeout(this._planTimer);
    this._planTimer = null;
  }

  clearAutoCompleteTimer() {
    window.clearTimeout(this._autoCompleteTimer);
    this._autoCompleteTimer = null;
  }

  hasDirtyEditingLeaf(file) {
    return this.editingLeaves(file).some(
      (leaf) => leaf.view.dirty === true || leaf.view.saving === true
    );
  }

  flushPendingAutoCompletesBeforeLeave(watched) {
    if (
      !watched ||
      !(this._autoCompleteDelayMs > 0) ||
      !(watched.completion instanceof Map) ||
      (!this._planTimer && !this._planSyncQueued && !watched.retry)
    ) {
      return;
    }
    const buf = this.diaryBuffer(watched.file);
    let content = null;
    if (buf.editor && !buf.conflicted) {
      content = buf.content;
    } else if (watched.lastDoc && typeof watched.lastDoc.toString === "function") {
      content = watched.lastDoc.toString();
    }
    if (typeof content !== "string") return;
    const prior = this._prevDayCarryCache?.has(watched.date)
      ? this._prevDayCarryCache.get(watched.date)
      : undefined;
    const preEditSnap = typeof watched.preEditContent === "string"
      ? planSnapshot(watched.preEditContent, watched.date, { prior })
      : null;
    const basePlans = preEditSnap
      ? mergePlanSnapshots(watched.previous, preEditSnap)
      : watched.previous instanceof Map
      ? watched.previous
      : planSnapshot(content, watched.date, { prior });
    const stabilized = reconcilePlans(content, watched.date, basePlans, new Set(), { prior });
    const prevPending = this.getPendingAutoCompletes(watched.path);
    const auto = reconcileTodoAutoComplete(
      stabilized.content,
      watched.date,
      watched.completion,
      new Set(),
      {
        prior,
        delayMs: this._autoCompleteDelayMs,
        recordPendingOnly: true,
        nowMs: this.now().getTime(),
        pendingMap: prevPending,
      }
    );
    this.setPendingAutoCompletes(watched.path, auto.nextPending);
  }

  reconcileAutoCompleteAfterCommand(file, date, beforeContent, afterContent, prior, prevWatchedCompletion = null) {
    const delayMs = this._autoCompleteDelayMs > 0 ? this._autoCompleteDelayMs : 0;
    const nowMs = this.now().getTime();
    const prevPending = this.getPendingAutoCompletes(file.path);
    let baseCompletion;
    if (prevWatchedCompletion instanceof Map) {
      baseCompletion = new Map(prevWatchedCompletion);
      for (const key of prevPending.keys()) {
        if (baseCompletion.has(key)) baseCompletion.set(key, false);
      }
    } else {
      baseCompletion = reconcilePendingWithDocument(beforeContent, date, prevPending, {
        prior,
        delayMs,
        nowMs,
      }).completion;
    }
    const auto = reconcileTodoAutoComplete(afterContent, date, baseCompletion, new Set(), {
      prior,
      delayMs,
      recordPendingOnly: true,
      nowMs,
      pendingMap: prevPending,
    });
    if (delayMs > 0) {
      this.setPendingAutoCompletes(file.path, auto.nextPending);
    } else if (auto.checkedKeys.length) {
      for (const key of auto.checkedKeys) {
        auto.next.set(key, false);
      }
    }
    if (this._watchedDiary?.path === file.path) {
      const watched = this._watchedDiary;
      watched.snapshotRev = (watched.snapshotRev ?? 0) + 1;
      watched.previous = planSnapshot(afterContent, date, { prior });
      watched.completion = auto.next;
      watched.lastDoc = null;
      watched.preEditContent = null;
      this._planSnapshots.set(file.path, watched.previous);
      watched.retry = false;
      if (delayMs > 0 && auto.nextPending.size > 0 && this.editingLeaves(file).length > 0) {
        this.scheduleAutoCompleteTimer(watched);
      } else if (delayMs === 0 && auto.checkedKeys.length > 0 && this.editingLeaves(file).length > 0) {
        this.schedulePlanSync();
      }
    }
  }

  enqueueSyncOpenPlans(watched) {
    if (this._unloaded || !watched || this._watchedDiary !== watched) return;
    this._planSyncQueued = (this._planSyncQueued || 0) + 1;
    void this.runDiaryAction(async () => {
      try {
        await this.syncOpenPlans(watched);
      } finally {
        this._planSyncQueued = Math.max(0, (this._planSyncQueued || 1) - 1);
      }
    });
  }

  resumeWatchedAutoCompleteTimer() {
    const watched = this._watchedDiary;
    if (
      this._unloaded ||
      !watched ||
      !(this._autoCompleteDelayMs > 0) ||
      !this.editingLeaves(watched.file).length
    ) {
      return;
    }
    const pendingMap = this.getPendingAutoCompletes(watched.path);
    if (!pendingMap.size) return;
    const nowMs = this.now().getTime();
    let hasOverdue = false;
    for (const info of pendingMap.values()) {
      if (info && Number.isFinite(info.dueAt) && info.dueAt <= nowMs) {
        hasOverdue = true;
        break;
      }
    }
    if (!this._autoCompleteTimer || (hasOverdue && !watched.retry)) {
      this.scheduleAutoCompleteTimer(watched);
    }
  }

  cancelPlanSync({ flushPending = false } = {}) {
    if (flushPending) {
      this.flushPendingAutoCompletesBeforeLeave(this._watchedDiary);
    }
    this.clearPlanTimer();
    this.clearAutoCompleteTimer();
    this._watchedDiary = null;
  }

  scheduleAutoCompleteTimer(watched) {
    this.clearAutoCompleteTimer();
    if (
      this._unloaded ||
      !watched ||
      this._watchedDiary !== watched ||
      !(this._autoCompleteDelayMs > 0)
    ) {
      return;
    }
    const pendingMap = this.getPendingAutoCompletes(watched.path);
    if (!pendingMap.size) return;
    const nowMs = this.now().getTime();
    let earliestDue = Infinity;
    let earliestFutureDue = Infinity;
    for (const info of pendingMap.values()) {
      if (!info || !Number.isFinite(info.dueAt)) continue;
      if (info.dueAt < earliestDue) earliestDue = info.dueAt;
      if (info.dueAt > nowMs && info.dueAt < earliestFutureDue) earliestFutureDue = info.dueAt;
    }
    if (!Number.isFinite(earliestDue)) return;
    let targetDue = earliestDue;
    if (earliestDue <= nowMs && watched.retry) {
      if (!Number.isFinite(earliestFutureDue)) return;
      targetDue = earliestFutureDue;
    }
    const waitMs = Math.max(0, targetDue - nowMs);
    this._autoCompleteTimer = window.setTimeout(() => {
      this._autoCompleteTimer = null;
      this.enqueueSyncOpenPlans(watched);
    }, waitMs);
  }

  watchDiary(file) {
    if (file && this._watchedDiary?.path === file.path) {
      this.resumeWatchedAutoCompleteTimer();
      return;
    }
    this.cancelPlanSync({ flushPending: true });
    const date = this.getDiaryDateFromFile(file);
    if (!date || this._unloaded || this.getProtectionReason(file.path) || this.getDiaryWriteConflictReason(file)) return;
    const snapshot = this.diaryBuffer(file);
    const hasPriorReady = Boolean(this._prevDayCarryCache?.has(date));
    const cachedPrior = this.getCachedPriorForDate(date);
    const pendingMap = this.getPendingAutoCompletes(file.path);
    const delayMs = this._autoCompleteDelayMs > 0 ? this._autoCompleteDelayMs : 0;
    const nowMs = this.now().getTime();
    let previous;
    let completion;
    if (snapshot.editor && !snapshot.conflicted) {
      const synced = reconcilePendingWithDocument(snapshot.content, date, pendingMap, {
        prior: cachedPrior,
        delayMs,
        nowMs,
      });
      completion = synced.completion;
      if (hasPriorReady) {
        this.setPendingAutoCompletes(file.path, synced.nextPending);
      } else {
        for (const key of pendingMap.keys()) {
          if (completion.has(key)) completion.set(key, false);
        }
      }
    }
    if (snapshot.editor && !snapshot.conflicted && snapshot.hasUnsaved) {
      previous = planSnapshot(snapshot.content, date, { prior: cachedPrior });
      this._planSnapshots.set(file.path, previous);
    } else {
      this._planSnapshots.delete(file.path);
      previous = undefined;
    }
    this._watchedDiary = {
      path: file.path,
      file,
      date,
      previous,
      completion,
      retry: false,
      lastNotice: "",
      snapshotRev: 0,
      lastDoc: null,
      preEditContent: null,
    };
    if (previous === undefined) {
      this.refreshWatchedPlanSnapshot(file);
    } else if (!hasPriorReady && pendingMap.size > 0) {
      const watched = this._watchedDiary;
      void this.resolvePriorForDate(date).then((prior) => {
        if (
          this._unloaded ||
          this._watchedDiary !== watched ||
          this._applyingPlans ||
          this._syncingPlans ||
          this._planSyncQueued > 0 ||
          this._planTimer
        ) {
          return;
        }
        const liveBuf = this.diaryBuffer(file);
        if (!liveBuf.editor || liveBuf.conflicted) return;
        const synced = reconcilePendingWithDocument(liveBuf.content, date, this.getPendingAutoCompletes(file.path), {
          prior,
          delayMs: this._autoCompleteDelayMs > 0 ? this._autoCompleteDelayMs : 0,
          nowMs: this.now().getTime(),
        });
        watched.completion = synced.completion;
        this.setPendingAutoCompletes(file.path, synced.nextPending);
        if (this._autoCompleteDelayMs > 0 && synced.nextPending.size > 0) {
          this.scheduleAutoCompleteTimer(watched);
        }
      });
    }
    if (
      hasPriorReady &&
      this._autoCompleteDelayMs > 0 &&
      this.getPendingAutoCompletes(file.path).size > 0 &&
      this.editingLeaves(file).length > 0
    ) {
      this.scheduleAutoCompleteTimer(this._watchedDiary);
    }
  }

  refreshWatchedPlanSnapshot(file) {
    const watched = this._watchedDiary;
    if (
      this._unloaded ||
      !file ||
      !watched ||
      watched.path !== file.path ||
      this._applyingPlans ||
      this._syncingPlans ||
      this._planSyncQueued > 0 ||
      this._planTimer ||
      watched.retry ||
      this.hasDirtyEditingLeaf(file)
    ) {
      return;
    }
    const rev = (watched.snapshotRev = (watched.snapshotRev ?? 0) + 1);
    void Promise.all([
      Promise.resolve(this.app.vault.cachedRead(file)),
      this.resolvePriorForDate(watched.date),
    ])
      .then(([content, prior]) => {
        if (
          this._unloaded ||
          this._watchedDiary !== watched ||
          watched.snapshotRev !== rev ||
          this._applyingPlans ||
          this._syncingPlans ||
          this._planSyncQueued > 0 ||
          this._planTimer ||
          watched.retry ||
          this.hasDirtyEditingLeaf(file) ||
          typeof content !== "string"
        ) {
          return;
        }
        const liveBuf = this.diaryBuffer(file);
        if (liveBuf.conflicted) return;
        const hasCleanExplicitLeaf = Boolean(
          liveBuf.leaves?.length && liveBuf.leaves.every((leaf) => leaf.view.dirty === false)
        );
        if (hasCleanExplicitLeaf && liveBuf.content !== content) {
          return;
        }
        const next = planSnapshot(content, watched.date, { prior });
        watched.previous = next;
        watched.preEditContent = null;
        const synced = reconcilePendingWithDocument(
          content,
          watched.date,
          this.getPendingAutoCompletes(file.path),
          {
            prior,
            delayMs: this._autoCompleteDelayMs > 0 ? this._autoCompleteDelayMs : 0,
            nowMs: this.now().getTime(),
          }
        );
        watched.completion = synced.completion;
        this.setPendingAutoCompletes(file.path, synced.nextPending);
        this._planSnapshots.set(file.path, next);
        if (this._autoCompleteDelayMs > 0 && synced.nextPending.size > 0 && this.editingLeaves(file).length > 0) {
          this.scheduleAutoCompleteTimer(watched);
        }
      })
      .catch(() => {});
  }

  handleEditorDocChange({ file, view, doc, beforeDoc, isExternalSet } = {}) {
    const watched = this._watchedDiary;
    if (this._unloaded || !watched || watched.path !== file?.path || this._applyingPlans) return;
    if (isExternalSet) {
      const prior = this.getCachedPriorForDate(watched.date);
      const docText = doc.toString();
      const pendingMap = this.getPendingAutoCompletes(watched.path);
      const extSynced = reconcilePendingWithDocument(docText, watched.date, pendingMap, {
        prior,
        delayMs: this._autoCompleteDelayMs > 0 ? this._autoCompleteDelayMs : 0,
        nowMs: this.now().getTime(),
      });
      const hasDirtyLeaf = this.hasDirtyEditingLeaf(watched.file);
      if (!this._planTimer && view?.dirty !== true && view?.saving !== true && !hasDirtyLeaf) {
        watched.snapshotRev = (watched.snapshotRev ?? 0) + 1;
        const next = planSnapshot(docText, watched.date, { prior });
        watched.previous = next;
        watched.completion = extSynced.completion;
        watched.lastDoc = null;
        watched.preEditContent = null;
        this.setPendingAutoCompletes(watched.path, extSynced.nextPending);
        this._planSnapshots.set(watched.path, next);
        watched.retry = false;
        this.scheduleAutoCompleteTimer(watched);
      } else if (!(watched.completion instanceof Map)) {
        watched.completion = extSynced.completion;
        this.setPendingAutoCompletes(watched.path, extSynced.nextPending);
        if (!this._planTimer && extSynced.nextPending.size > 0 && this.editingLeaves(watched.file).length > 0) {
          this.scheduleAutoCompleteTimer(watched);
        }
      } else {
        this.setPendingAutoCompletes(watched.path, extSynced.nextPending);
        for (const [key, completed] of extSynced.completion) {
          if (extSynced.nextPending.has(key)) {
            watched.completion.set(key, false);
          } else if (completed || !watched.completion.has(key)) {
            watched.completion.set(key, completed);
          }
        }
        if (!this._planTimer && extSynced.nextPending.size > 0 && this.editingLeaves(watched.file).length > 0) {
          this.scheduleAutoCompleteTimer(watched);
        }
      }
      return;
    }
    if (watched.preEditContent == null && beforeDoc && typeof beforeDoc.toString === "function") {
      watched.preEditContent = beforeDoc.toString();
    }
    watched.lastDoc = doc ?? null;
    this.schedulePlanSync();
  }

  schedulePlanSync() {
    const watched = this._watchedDiary;
    if (!watched || this._unloaded) return;
    this.clearPlanTimer();
    this._planTimer = window.setTimeout(() => {
      this._planTimer = null;
      this.enqueueSyncOpenPlans(watched);
    }, 600);
  }

  async syncOpenPlans(watched) {
    const guard = () => !this._unloaded && watched && this._watchedDiary === watched;
    if (!guard() || !this.editingLeaves(watched.file).length) return;
    this._syncingPlans = true;
    let synced;
    try {
      const prior = await this.resolvePriorForDate(watched.date);
      if (!guard()) return;
      this._applyingPlans = true;
      try {
        const result = await this.changeDiary(watched.file, (content, buffer) => {
          const busy = new Set();
          const active = this.app.workspace.getActiveViewOfType(MarkdownView) ?? this._lastMarkdownView;
          for (const leaf of buffer.leaves ?? []) {
            const editor = leaf.view.editor;
            if (leaf.view !== active && !editor.hasFocus?.()) continue;
            const selections = editor.listSelections?.() ??
              [{ anchor: editor.getCursor(), head: editor.getCursor() }];
            for (const { anchor, head } of selections) {
              const from = Math.min(anchor.line, head.line);
              const to = Math.max(anchor.line, head.line);
              for (let line = from; line <= to; line++) busy.add(line);
            }
          }
          const pendingMap = this.getPendingAutoCompletes(watched.path);
          const preEditContent = typeof watched.preEditContent === "string"
            ? watched.preEditContent
            : null;
          const preEditSnap = preEditContent != null
            ? planSnapshot(preEditContent, watched.date, { prior })
            : null;
          const basePlans = preEditSnap
            ? mergePlanSnapshots(watched.previous, preEditSnap)
            : watched.previous instanceof Map
            ? watched.previous
            : planSnapshot(content, watched.date, { prior });
          const baseCompletion = watched.completion instanceof Map
            ? watched.completion
            : reconcilePendingWithDocument(preEditContent ?? content, watched.date, pendingMap, {
                prior,
                delayMs: this._autoCompleteDelayMs > 0 ? this._autoCompleteDelayMs : 0,
                nowMs: this.now().getTime(),
              }).completion;
          synced = reconcilePlansWithAutoComplete(
            content,
            watched.date,
            basePlans,
            baseCompletion,
            busy,
            {
              prior,
              delayMs: this._autoCompleteDelayMs,
              nowMs: this.now().getTime(),
              pendingMap,
            }
          );
          return { edits: synced.edits };
        }, guard);
        if (result.skippedProtected) return;
        if (result.skippedConflict) {
          if (result.reason && result.reason !== watched.lastNotice) {
            new Notice(result.reason, 4000);
            watched.lastNotice = result.reason;
          }
          return;
        }
        if (result.deferred) {
          watched.retry = true;
          return;
        }
      } finally {
        this._applyingPlans = false;
      }
      watched.snapshotRev = (watched.snapshotRev ?? 0) + 1;
      watched.previous = synced.nextPlans;
      watched.completion = synced.nextCompletion;
      watched.lastDoc = null;
      watched.preEditContent = null;
      if (this._autoCompleteDelayMs > 0) {
        this.setPendingAutoCompletes(watched.path, synced.nextPending);
      }
      this._planSnapshots.set(watched.path, synced.nextPlans);
      watched.retry = Boolean(synced.deferred);
      this.scheduleAutoCompleteTimer(watched);
      const message = synced.invalid.size
        ? "以下待办保留计划时间，未写入时间轴：" + [...synced.invalid].join("、")
        : "";
      if (message && message !== watched.lastNotice) new Notice(message, 4000);
      watched.lastNotice = message;
      if (synced.edits.length) this.scheduleViewRefresh({ source: "diary" });
    } finally {
      this._syncingPlans = false;
    }
  }

  async readScreenTimeBindings() {
    const { adapter } = this.app.vault;
    const result = { pc: null, mobile: null, legacy: null };
    if (!adapter?.read || !adapter?.exists) return result;
    const readJson = async (relPath, rulesKey = null) => {
      try {
        if (!(await adapter.exists(relPath))) return { status: "missing", data: null };
        const raw = await adapter.read(relPath);
        const parsed = JSON.parse(String(raw || "").replace(/^\uFEFF/, ""));
        if (!parsed || typeof parsed !== "object") return { status: "invalid", data: null };
        if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) {
          return { status: "invalid", data: null };
        }
        if (rulesKey && !Array.isArray(parsed[rulesKey]) && !Array.isArray(parsed.rules)) {
          return { status: "invalid", data: null };
        }
        return { status: "ok", data: parsed };
      } catch {
        return { status: "invalid", data: null };
      }
    };
    const [pcRes, mobileRes] = await Promise.all([
      readJson("屏幕时间/item-bindings.pc.json", "pcRules"),
      readJson("屏幕时间/item-bindings.mobile.json", "mobileRules"),
    ]);
    // Keep missing separate from corrupt/unsupported files so a broken device binding
    // falls back to the ledger's own boundItem instead of reviving legacy rules.
    result.pc = pcRes.status === "ok" ? pcRes.data : (pcRes.status === "invalid" ? { rules: [] } : null);
    result.mobile = mobileRes.status === "ok" ? mobileRes.data : (mobileRes.status === "invalid" ? { rules: [] } : null);
    if (pcRes.status === "missing" || mobileRes.status === "missing") {
      const legacyRes = await readJson("屏幕时间/item-bindings.json");
      if (legacyRes.status === "ok") {
        const { pcRules, mobileRules } = legacyRes.data;
        result.legacy = {};
        if (pcRes.status === "missing" && Array.isArray(pcRules)) result.legacy.pcRules = pcRules;
        if (mobileRes.status === "missing" && Array.isArray(mobileRules)) result.legacy.mobileRules = mobileRules;
      }
    }
    return result;
  }

  async readRawScreenLedgerPair(date) {
    const pair = { pc: null, mobile: null };
    const { adapter } = this.app.vault;
    if (!adapter?.read || !adapter?.exists || !date) return pair;
    const month = date.slice(0, 7);
    await Promise.all(
      ["pc", "mobile"].map(async (device) => {
        const relPath = `屏幕时间/${month}/${date}.${device}.json`;
        try {
          if (!(await adapter.exists(relPath))) return;
          pair[device] = await adapter.read(relPath);
        } catch {
          // Ignore transient read failures while recorder or sync updates the ledger.
        }
      })
    );
    return pair;
  }

  openReconcilePreviewForActiveOrToday() {
    const activeFile =
      this.app.workspace?.getActiveFile?.() ?? this._lastMarkdownView?.file ?? null;
    const targetDate = this.getDiaryDateFromFile(activeFile) || formatDateKey(this.now());
    return this.openReconcilePreviewForDate(targetDate);
  }

  async buildReconcilePreviewForDate(dateStr) {
    const cleanDate = String(dateStr || "").trim();
    if (!RE_DIARY_BASENAME.test(cleanDate) || dateKeyToDayIndex(cleanDate) == null) {
      throw new Error("无效的日记日期：" + dateStr);
    }
    const resolved = this.resolveDiaryByDate(cleanDate);
    if (resolved.status === "missing") {
      throw new Error(`未找到 ${cleanDate} 的日记，无法执行一键收账。`);
    }
    if (resolved.status === "conflict") {
      throw new Error(
        "发现多份同日期日记，已中止收账：" + resolved.files.map((f) => f.path).join("、")
      );
    }
    const file = resolved.file;
    const protectedReason = this.getProtectionReason(file.path);
    if (protectedReason) throw new Error(protectedReason);

    const prevDate = this.prevDateOf(cleanDate);
    const nextDate = this.nextDateOf(cleanDate);
    const prevResolved = prevDate ? this.resolveDiaryByDate(prevDate) : { status: "missing" };
    const nextResolved = nextDate ? this.resolveDiaryByDate(nextDate) : { status: "missing" };

    const [snapshotContent, prevContent, nextContent, todayLedgers, prevLedgers, bindings] =
      await Promise.all([
        this.readDiary(file, true),
        prevResolved.status === "found" ? this.readDiary(prevResolved.file, false) : Promise.resolve(undefined),
        nextResolved.status === "found" ? this.readDiary(nextResolved.file, false) : Promise.resolve(undefined),
        this.readRawScreenLedgerPair(cleanDate),
        prevDate ? this.readRawScreenLedgerPair(prevDate) : Promise.resolve({ pc: null, mobile: null }),
        this.readScreenTimeBindings(),
      ]);

    const result = reconcileDiaryTimeline({
      content: snapshotContent,
      date: cleanDate,
      path: file.path,
      prevDate,
      prevContent,
      nextDate,
      nextContent,
      pcLedger: todayLedgers.pc,
      mobileLedger: todayLedgers.mobile,
      prevPcLedger: prevLedgers.pc,
      prevMobileLedger: prevLedgers.mobile,
      pcBindings: bindings.pc,
      mobileBindings: bindings.mobile,
      legacyBindings: bindings.legacy,
      rewritableItems: this.settings.rewritableItems,
      categories: this.settings.categories,
    });

    return { file, date: cleanDate, snapshotContent, result };
  }

  async openReconcilePreviewForDate(dateStr) {
    if (this._unloaded) return null;
    try {
      const payload = await this.buildReconcilePreviewForDate(dateStr);
      if (this._unloaded) return null;
      if (!payload.result.ok) {
        new Notice("无法预览收账：" + (payload.result.reason || "底账或时间轴异常"), 4500);
        return payload;
      }
      const modal = new ReconcilePreviewModal(this.app, this, payload);
      modal.open();
      return payload;
    } catch (error) {
      if (!this._unloaded) {
        new Notice("时间轴收账预览失败：" + (error?.message || String(error)), 4500);
      }
      return null;
    }
  }

  applyReconcileResult({ file, date, snapshotContent, result }) {
    return this.runDiaryAction(async () => {
      if (this._unloaded || !file || !result?.changed || !result.edits?.length) return false;
      const prior = await this.resolvePriorForDate(date);
      if (this._unloaded) return false;
      const prevWatchedCompletion =
        this._watchedDiary?.path === file.path && this._watchedDiary.completion instanceof Map
          ? new Map(this._watchedDiary.completion)
          : null;
      const planTimer = this._planTimer;
      this._applyingPlans = true;
      let writeResult;
      try {
        writeResult = await this.changeDiary(
          file,
          (latest) => {
            if (latest.replace(/\r\n/g, "\n") !== snapshotContent.replace(/\r\n/g, "\n")) {
              return { edits: [], stale: true };
            }
            return { edits: result.edits, content: result.content };
          },
          () => !this._unloaded
        );
      } finally {
        this._applyingPlans = false;
      }
      if (writeResult.stale) {
        new Notice("日记内容在预览期间已发生变化，已中止写入，请重新打开收账预览。", 5000);
        return false;
      }
      if (writeResult.skippedProtected || writeResult.skippedConflict) {
        new Notice(writeResult.reason || "当前日记受保护或存在同名冲突，已跳过收账写入。", 4500);
        return false;
      }
      if (writeResult.deferred) {
        new Notice("日记编辑窗格存在冲突，收账写入已暂缓。", 4500);
        return false;
      }
      // The vault path validates twice. Only a successful write supersedes this diary's queued sync.
      if (this._watchedDiary?.path === file.path && this._planTimer === planTimer) this.clearPlanTimer();
      const latestContent = writeResult.content ?? (await this.readDiary(file, false));
      this.reconcileAutoCompleteAfterCommand(
        file,
        date,
        snapshotContent,
        latestContent,
        prior,
        prevWatchedCompletion
      );
      this.scheduleViewRefresh({ source: "diary" });
      new Notice(`时间轴一键收账完成（更新 ${result.changedHours.length} 行）。`, 3500);
      return true;
    });
  }

  async readScreenLedgersForDates(dates, options = {}) {
    const map = new Map();
    const { adapter } = this.app.vault;
    if (!adapter?.read || !adapter?.exists || !dates?.size) return map;
    const bindings = options.bindings ?? (await this.readScreenTimeBindings());
    const parseOpts = { bindings, categories: this.settings?.categories };
    await Promise.all([...dates].map(async (date) => {
      const month = date.slice(0, 7);
      const pair = {};
      for (const device of ["pc", "mobile"]) {
        const path = `屏幕时间/${month}/${date}.${device}.json`;
        try {
          if (!await adapter.exists(path)) continue;
          const parsed = parseScreenLedgerTimeline(await adapter.read(path), date, device, parseOpts);
          if (parsed) pair[device] = parsed;
        } catch {
          // Ignore transient read errors while recorder or sync replaces the ledger.
        }
      }
      if (pair.pc || pair.mobile) map.set(date, pair);
    }));
    return map;
  }

  async loadAllEnrichedDays() {
    const entries = this.canonicalDiaryEntries();
    const docs = await Promise.all(entries.map(async ({ date, file, duplicates }) => ({
      date,
      path: file.path,
      duplicates,
      content: await this.readDiary(file, false),
    })));
    const metaByPath = new Map(docs.map((doc) => [doc.path, {
      tasks: readDiaryTodos(doc.content, doc.date).tasks,
      duplicates: doc.duplicates,
    }]));
    const ledgerDates = new Set();
    for (const doc of docs) {
      if (!/\{[^}\n]+m\}/.test(doc.content)) continue;
      ledgerDates.add(doc.date);
      const idx = dateKeyToDayIndex(doc.date);
      if (idx != null) {
        const prev = dayIndexToDateKey(idx - 1);
        const next = dayIndexToDateKey(idx + 1);
        if (prev) ledgerDates.add(prev);
        if (next) ledgerDates.add(next);
      }
    }
    const screenLedgersByDate = await this.readScreenLedgersForDates(ledgerDates);
    const transformDayEvents = createScreenLedgerTransformer(screenLedgersByDate);
    const parsed = parseMultiDayLogs(
      docs,
      transformDayEvents ? { transformDayEvents } : undefined
    ).map((day) => {
      const meta = metaByPath.get(day.path);
      const warnings = [...day.warnings];
      if (meta?.duplicates) {
        warnings.unshift({
          date: day.date,
          lineNumber: null,
          hour: null,
          raw: day.date,
          reason: "发现多份同日期日记（" + meta.duplicates.map((f) => f.path).join("、") + "），当前统一展示 " + day.path,
        });
      }
      return { ...day, warnings, tasks: meta?.tasks };
    });
    return enrichDaysWithCategories(parsed, this.settings.categories);
  }

  async readMonthScreenLedgers(month) {
    // JSON files need not be indexed as Obsidian notes. Read one day/device
    // at a time so raw window titles never accumulate in the report input.
    const { adapter } = this.app.vault;
    const folder = "屏幕时间/" + month;
    const ledgers = [];
    if (!adapter?.list || !await adapter.exists(folder)) return ledgers;
    const { files } = await adapter.list(folder);
    for (const path of files) {
      if (!path.startsWith(folder + "/")) continue;
      const name = path.slice(folder.length + 1);
      if (!name.startsWith(month + "-") || !/^\d{4}-\d{2}-\d{2}\.(pc|mobile)\.json$/.test(name)) continue;
      try {
        const ledger = readScreenLedger(await adapter.read(path), month, name);
        if (ledger) ledgers.push(ledger);
      } catch {
        // A file may disappear while the recorder replaces it.
      }
    }
    return ledgers;
  }

  async exportMonthReportHtml(monthPrefix) {
    const cleanMonth = String(monthPrefix || "").trim();
    if (!RE_MONTH_KEY.test(cleanMonth)) {
      throw new Error("无效的月份格式：" + monthPrefix);
    }
    const allDays = await this.loadAllEnrichedDays();
    const monthDays = allDays.filter((d) => d.date.startsWith(cleanMonth));
    const now = this.now();
    const payload = buildMonthExportPayload({
      month: cleanMonth,
      monthDays,
      screenLedgers: await this.readMonthScreenLedgers(cleanMonth),
      categories: this.settings.categories,
      now,
      todayStr: formatDateKey(now),
    });
    const html = renderMonthReportHtml(payload, monthDays);
    const folder = await this.ensureFolder(MONTH_REPORT_FOLDER);
    const targetPath = folder + "/" + cleanMonth + " 月度统计.html";
    const key = targetPath.toLowerCase();
    const existing =
      this.app.vault.getAbstractFileByPath(targetPath) ??
      this.app.vault.getFiles?.().find((item) => item.path.toLowerCase() === key);
    if (existing) {
      if (existing.extension == null) {
        throw new Error("导出路径被同名文件夹占用：" + existing.path);
      }
      await this.app.vault.modify(existing, html);
      return { path: existing.path, updated: true, dayCount: monthDays.length };
    }
    await this.app.vault.create(targetPath, html);
    return { path: targetPath, updated: false, dayCount: monthDays.length };
  }
}

module.exports = JournalTimelinePlugin;
