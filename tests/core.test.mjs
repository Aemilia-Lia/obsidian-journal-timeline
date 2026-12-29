import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { assertSafeRealPath } from "../scripts/build.mjs";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const {
  extractTimelineMedLabel,
  computeMedListLabel,
  buildTimelineHeading,
  buildTimelineSectionLines,
  parseEventToken,
  extractMainTitle,
  extractSubTitle,
  stripTrailingLinkMarker,
  formatEventDisplayTitle,
  validateProjectShortName,
  isProtectedFreeZonePath,
  tokenizeHourLineWithSpans,
  extractPrevDayCarry,
  extractPrevDayCarryChain,
  resolveTimelinePairs,
  findCrossHourBareRangePairs,
  findUpRefPairs,
  parseMultiDayLogs,
  applyQuickTimeInsert,
  applyGapIntInsert,
  applyFrontmatterProperty,
  applyTextEdits,
  applyBodyTimestamp,
  formatDateKey,
} = require("../src/core/parser.js");
const {
  DEFAULT_CATEGORIES,
  migrateLegacyCategories,
  classifyEventTitle,
  findExactKeywordCategoryId,
  addKeywordPermanently,
  removeKeywordPermanently,
  enrichDaysWithCategories,
  aggregateRange,
  buildCoverageDonut,
  buildCategoryBreakdown,
  buildWeekTracking,
  buildMonthTracking,
  buildWeeklySleepMarkdown,
  buildWeeklyTrackingMarkdown,
  buildMonthIndexMarkdown,
  countElapsedNaturalDays,
  daysInMonth,
  MOOD_COLORS,
} = require("../src/core/stats.js");

const TEST_CATEGORIES = [
  { id: "core", name: "工作学习", color: "#3B82B8", keywords: ["编程", "科研", "待办整理", "写报告"] },
  { id: "life", name: "生活起居", color: "#86BC60", keywords: ["起床", "洗漱", "洗澡", "喝药", "吃饭", "做饭"] },
  { id: "sleep", name: "睡眠", color: "#5C6B9E", keywords: ["睡觉", "午睡", "小睡"] },
  { id: "browse", name: "休闲娱乐", color: "#C4639A", keywords: ["看视频", "听歌", "发呆", "游戏"] },
  { id: "chores", name: "日常杂务", color: "#786E65", keywords: ["打扫", "通勤", "拿快递"] },
];
const {
  MONTH_REPORT_FOLDER,
  buildMonthExportPayload,
  renderMonthReportHtml,
} = require("../src/core/export.js");
const {
  stripTrailingReminder, splitTaskPlan, parseTaskLine, readDiaryTodos, closePendingTasks, buildTodayTaskLines,
  addMonthTasks, parseMonthIndex, planSnapshot, reconcilePlans, sortTimelineHourLines, targetCountdown,
  todoCompletionSnapshot, reconcileTodoAutoComplete, reconcileAutoCompleteAfterEdits,
  reconcilePlansWithAutoComplete,
  collectTodayTodoReminders, formatTodoReminderDigest,
} = require("../src/core/todo.js");
const {
  DAY_TIMELINE_LAYOUT,
  WEEKLY_SLEEP_LAYOUT,
  resolveDayTimelinePointer,
  computeWeeklySleepScale,
  resolveWeeklySleepPointer,
  renderDayTimelineSvg,
  renderDonutSvg,
  renderStackedBarsSvg,
  renderWeeklySleepSvg,
} = require("../src/core/svg.js");
const {
  getPresetDateRange,
  collectSearchFacetOptions,
  searchDiaries,
} = require("../src/core/search.js");

function makeProjectTempDir(t, prefix) {
  const base = path.join(ROOT, ".tmp-test");
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    try {
      if (fs.existsSync(base) && fs.readdirSync(base).length === 0) {
        fs.rmdirSync(base);
      }
    } catch (_) {}
  });
  return dir;
}

test("A1: fenced/body `## 时间轴` example after prose is NEVER parsed as real timeline or overwritten by quick-insert", () => {
  const proseWithCodeExample = [
    "---",
    "date: '2026-12-10'",
    "---",
    "0900正文开始，下面贴一段示例：",
    "```markdown",
    "## 时间轴",
    "09 00.10正文哨兵",
    "```",
  ].join("\n");

  const days = parseMultiDayLogs([{ date: "2026-12-10", content: proseWithCodeExample }]);
  assert.equal(days[0].hasTimeline, false);
  assert.equal(days[0].events.length, 0);

  const enriched = enrichDaysWithCategories(days, DEFAULT_CATEGORIES);
  const agg = aggregateRange(enriched, DEFAULT_CATEGORIES);
  assert.equal(JSON.stringify(agg).includes("正文哨兵"), false);

  const inserted = applyQuickTimeInsert(
    proseWithCodeExample,
    new Date(2026, 11, 10, 14, 25, 0),
    "start",
    undefined,
    { medLabel: "B" }
  );
  // Real timeline is created right after frontmatter with HHmm A/B heading, 00~23 lines, and blank line before `---`
  assert.ok(inserted.content.includes("---\n## 1425 B 今日待办\n00 \n"));
  assert.ok(inserted.content.includes("\n14 25\n15 \n"));
  assert.ok(inserted.content.includes("\n23 \n\n---\n0900正文开始"));
  assert.equal(inserted.cursorLine, 3 + 1 + 14);
  assert.equal(inserted.content.split("\n")[inserted.cursorLine], "14 25");
  assert.ok(inserted.content.includes("09 00.10正文哨兵\n```"));
});

test("Full 00~23 timeline scaffold, HHmm A/B alternating med marker, empty hour span styling, and Setext H2 heading guard", () => {
  const scaffold = buildTimelineSectionLines(null, {
    nowDate: new Date(2026, 11, 13, 8, 5, 0),
    medLabel: "A",
  });
  assert.equal(scaffold.length, 27); // heading + 24 hours + blank + ---
  assert.equal(scaffold[0], "## 0805 A 今日待办");
  assert.equal(scaffold[1], "00 ");
  assert.equal(scaffold[24], "23 ");
  assert.equal(scaffold[25], "");
  assert.equal(scaffold[26], "---");

  // Strict A <-> B day alternation (including gap days)
  const refs = [{ date: "2026-12-09", medLabel: "A" }];
  assert.equal(computeMedListLabel("2026-12-10", refs), "B");
  assert.equal(computeMedListLabel("2026-12-11", refs), "A");
  assert.equal(computeMedListLabel("2026-12-12", refs), "B");
  assert.equal(computeMedListLabel("2026-12-13", refs), "A");
  assert.equal(
    extractTimelineMedLabel("---\ndate: '2026-12-10'\n---\n## 0720 B 时间轴\n07 .15起床\n\n---\n今日状态：\n"),
    "B"
  );
  assert.equal(buildTimelineHeading(new Date(2026, 11, 10, 7, 20, 0), "B"), "## 0720 B 今日待办");

  // Fresh note with no trailing prose gets `今日状态：` automatically after `---`
  const freshInserted = applyQuickTimeInsert(
    "---\ndate: '2026-12-14'\n---\n",
    new Date(2026, 11, 14, 9, 5, 0),
    "start",
    undefined,
    { medLabel: "B" }
  );
  assert.ok(freshInserted.content.includes("## 0905 B 今日待办\n00 \n"));
  assert.ok(freshInserted.content.includes("23 \n\n---\n今日状态：\n"));

  // Empty hour lines (with or without trailing space) must receive gutter spans for uniform alignment
  const bareSlot = tokenizeHourLineWithSpans("00");
  assert.ok(bareSlot);
  assert.equal(bareSlot.hour, 0);
  assert.deepEqual(bareSlot.hourSpan, { from: 0, to: 2 });
  assert.equal(bareSlot.tokens.length, 0);

  const spacedSlot = tokenizeHourLineWithSpans("23 ");
  assert.ok(spacedSlot);
  assert.equal(spacedSlot.hour, 23);
  assert.deepEqual(spacedSlot.hourSpan, { from: 0, to: 2 });
  assert.equal(spacedSlot.tokens.length, 0);

  // Legacy note where `23 ...` sits directly above `---` gets auto-healed with a blank line
  const legacyTight = [
    "---",
    "date: '2026-12-10'",
    "---",
    "## 时间轴",
    "23 10.30洗漱",
    "---",
    "2335正文",
  ].join("\n");
  const healed = applyQuickTimeInsert(
    legacyTight,
    new Date(2026, 11, 10, 23, 40, 0),
    "start"
  );
  assert.ok(healed.content.includes("23 10.30洗漱  40\n\n---\n2335正文"));
});

test("A2: aggregateRange preserves allEvents while topEvents caps UI list at 15", () => {
  const labels = ["甲","乙","丙","丁","戊","己","庚","辛","壬","癸","子","丑","寅","卯","辰","巳"];
  const lines = [];
  for (let i = 0; i < 16; i++) {
    const h = String(6 + i).padStart(2, "0");
    lines.push(`${h} 00.10任务${labels[i]}`);
  }
  const content = `---\ndate: '2026-12-10'\n---\n## 时间轴\n${lines.join("\n")}\n---`;
  const days = parseMultiDayLogs([{ date: "2026-12-10", content }]);
  const enriched = enrichDaysWithCategories(days, DEFAULT_CATEGORIES);
  const agg = aggregateRange(enriched, DEFAULT_CATEGORIES);

  assert.equal(agg.topEvents.length, 15);
  assert.equal(agg.allEvents.length, 16);
  const sumMin = agg.allEvents.reduce((acc, e) => acc + e.minutes, 0);
  assert.equal(sumMin, 160);
  assert.equal(agg.totalMinutes, 160);
});

test("A3: reversed inputs preserve active pendingOpen and do not consume first-event nocturnal wake eligibility", () => {
  // Case 1: reversed close-only `.03` must NOT discard pending `05甲`
  const d1 = parseMultiDayLogs([
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n09 05甲  .03  .30\n---",
    },
  ]);
  assert.equal(d1[0].warnings.length, 1);
  assert.equal(d1[0].warnings[0].hour, 9);
  assert.equal(d1[0].events.length, 1);
  assert.equal(d1[0].events[0].title, "甲");
  assert.equal(d1[0].events[0].durationMin, 25);

  // Case 2: reversed explicit range `20.10乙` must NOT discard pending `05甲`
  const d2 = parseMultiDayLogs([
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n09 05甲  20.10乙  .30\n---",
    },
  ]);
  assert.equal(d2[0].warnings.length, 1);
  assert.equal(d2[0].events.length, 1);
  assert.equal(d2[0].events[0].durationMin, 25);

  // Case 3: reversed first item on day 2 must NOT spoil valid sleep close right after it
  const d3 = parseMultiDayLogs([
    {
      date: "2026-12-09",
      content: "---\ndate: '2026-12-09'\n---\n## 时间轴\n23 30睡觉\n---",
    },
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n07 40.10坏记录 .25睡觉\n---",
    },
  ]);
  assert.equal(d3[1].inBedSleepMin, 7 * 60 + 55);
  assert.equal(d3[1].events[0].title, "睡觉");
});

test("A4: explicit range cannot roll back lastEndAbs; inherited single-point rejects >1440m span", () => {
  const d1 = parseMultiDayLogs([
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n09 20.40甲  05.15乙  .45丙\n---",
    },
  ]);
  assert.equal(d1[0].warnings.length, 1);
  assert.equal(d1[0].events.length, 2);
  assert.equal(d1[0].events[1].title, "丙");
  assert.equal(d1[0].events[1].durationMin, 5); // 09:40 -> 09:45, NOT 30m

  const d2 = parseMultiDayLogs([
    {
      date: "2026-12-09",
      content: "---\ndate: '2026-12-09'\n---\n## 时间轴\n06 00.30甲\n---",
    },
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n07 .00起床\n---",
    },
  ]);
  assert.equal(d2[1].warnings.length, 1);
  assert.equal(d2[1].events.length, 0);
  assert.equal(d2[1].inBedSleepMin, null);
});

test("A5: closing planStart override and cross-hour reliable inheritance both compute exact planStartDelta", () => {
  // Closing side overrides planStartMin 10 -> 20: actual 23:15 vs 23:20 = -5m
  const d1 = parseMultiDayLogs([
    {
      date: "2026-12-09",
      content: "---\ndate: '2026-12-09'\n---\n## 时间轴\n23 15入睡10\n---",
    },
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n06 .35睡觉20\n---",
    },
  ]);
  assert.equal(d1[1].events[0].planStartMin, 20);
  assert.equal(d1[1].events[0].planStartDelta, -5);

  // Cross-hour reliable inheritance: 09:58 -> planned 10:05 = -7m
  const d2 = parseMultiDayLogs([
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n09 02.58甲\n10 .20乙05\n---",
    },
  ]);
  assert.equal(d2[0].events[1].planStartDelta, -7);

  // Zero-anchor single-point still produces null planStartDelta
  const d3 = parseMultiDayLogs([
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n09 .40乙20\n---",
    },
  ]);
  assert.equal(d3[0].events[0].planStartDelta, null);
});

test("A6: exact sleep action matching blocks substring false positives like `上床前洗漱` / `整理起床记录`", () => {
  const days = parseMultiDayLogs([
    {
      date: "2026-12-09",
      content: "---\ndate: '2026-12-09'\n---\n## 时间轴\n23 30上床前洗漱#健康作息\n---",
    },
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n00 .05\n---",
    },
  ]);
  assert.equal(days[1].inBedSleepMin, null);

  const days2 = parseMultiDayLogs([
    {
      date: "2026-12-09",
      content: "---\ndate: '2026-12-09'\n---\n## 时间轴\n23 50编程\n---",
    },
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n00 .15整理起床记录\n---",
    },
  ]);
  assert.equal(days2[1].inBedSleepMin, null);
});

test("A7: cross-midnight event ending at 00:00 renders on previous day's tail and does not duplicate on next day", () => {
  const days = parseMultiDayLogs([
    {
      date: "2026-12-09",
      content: "---\ndate: '2026-12-09'\n---\n## 时间轴\n23 30编程\n---",
    },
    {
      date: "2026-12-10",
      content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n00 .00\n---",
    },
  ]);
  const enriched = enrichDaysWithCategories(days, DEFAULT_CATEGORIES);

  // Statistics count it once on closing day (30m)
  assert.equal(enriched[0].events.length, 0);
  assert.equal(enriched[1].events.length, 1);
  assert.equal(enriched[1].events[0].durationMin, 30);

  // Visual dayBarSegments places 23:30-24:00 on Day 1, and nothing on Day 2
  assert.equal(enriched[0].dayBarSegments.length, 1);
  assert.equal(enriched[0].dayBarSegments[0].startMinOfDay, 23 * 60 + 30);
  assert.equal(enriched[0].dayBarSegments[0].endMinOfDay, 1440);
  assert.equal(enriched[1].dayBarSegments.length, 0);

  const svgDay1 = renderDayTimelineSvg(enriched[0]);
  const svgDay2 = renderDayTimelineSvg(enriched[1]);
  assert.ok(svgDay1.includes("<g><rect "));
  assert.equal(svgDay1.includes("</rect><text "), false);
  assert.equal(svgDay2.includes("<g><rect "), false);
});

test("A1-blank + A6-version + A8-bare + B2 + B5 + B6 core regressions remain green", () => {
  const blankMid = parseMultiDayLogs([
    { date: "2026-12-01", content: "---\ndate: '2026-12-01'\n---\n## 时间轴\n22 00.30洗漱\n---" },
    { date: "2026-12-02", content: "---\ndate: '2026-12-02'\n---\n空日记" },
    { date: "2026-12-03", content: "---\ndate: '2026-12-03'\n---\n## 时间轴\n06 .30起床\n---" },
  ]);
  assert.equal(blankMid[2].inBedSleepMin, null);

  assert.equal(parseEventToken("12.24编辑v20", 9).title, "编辑v20");
  assert.equal(parseEventToken("20.45", 9).kind, "warning");
  assert.equal(parseEventToken("40.到家", 17).title, "到家");
  assert.equal(validateProjectShortName("知识库整理").valid, true);
  assert.equal(validateProjectShortName("方案30").valid, false);

  const updated = addKeywordPermanently(DEFAULT_CATEGORIES, "chores", "修路由器");
  assert.equal(classifyEventTitle("修路由器", null, updated, false).classified, true);
  assert.equal(findExactKeywordCategoryId(updated, "修路由器"), "chores");
  const undone = removeKeywordPermanently(updated, "修路由器");
  assert.equal(findExactKeywordCategoryId(undone, "修路由器"), null);
  assert.equal(classifyEventTitle("修路由器", null, undone, false).classified, false);

  // Two-row 12h timeline splits a noon-crossing event cleanly across upper (00-12) and lower (12-24) rows
  const noonSpanSvg = renderDayTimelineSvg({
    dayBarSegments: [
      {
        title: "跨午专注",
        startLabel: "11:30",
        endLabel: "12:30",
        startMinOfDay: 11 * 60 + 30,
        endMinOfDay: 12 * 60 + 30,
        durationMin: 60,
        categoryName: "工作学习",
        categoryColor: "#3B82B8",
      },
    ],
  });
  const rectCount = (noonSpanSvg.match(/<g><rect /g) || []).length;
  assert.equal(rectCount, 2);
  assert.ok(noonSpanSvg.includes(">02<") && noonSpanSvg.includes(">14<") && noonSpanSvg.includes(">24<"));
  assert.equal(classifyEventTitle("编程", null, DEFAULT_CATEGORIES, false).name, "待归类");
  assert.equal(classifyEventTitle("编程", null, TEST_CATEGORIES, false).name, "工作学习");
  assert.equal(classifyEventTitle("折腾编程", null, TEST_CATEGORIES, false).name, "待归类");
  assert.equal(classifyEventTitle("做饭", null, TEST_CATEGORIES, false).name, "生活起居");
  assert.equal(classifyEventTitle("洗澡", null, TEST_CATEGORIES, false).name, "生活起居");
  assert.equal(classifyEventTitle("看视频", null, TEST_CATEGORIES, false).name, "休闲娱乐");
  assert.equal(classifyEventTitle("打扫", null, TEST_CATEGORIES, false).name, "日常杂务");
  assert.equal(tokenizeHourLineWithSpans("08 29.50吃早餐30  .55修路由器").tokens.length, 2);

  const svgBars = renderStackedBarsSvg(
    [{ date: "2026-12-10", weekday: "周四", totalMinutes: 65, byCategory: { core: 65 } }],
    DEFAULT_CATEGORIES
  );
  assert.ok(svgBars.includes(">0h<") && svgBars.includes(">1h<") && svgBars.includes(">2h<"));
});

test("Build utility assertSafeRealPath blocks path escape outside trusted root", (t) => {
  const tmpDir = makeProjectTempDir(t, "path-guard-");
  const inner = path.join(tmpDir, "nested", "file.txt");
  assert.equal(assertSafeRealPath(inner, tmpDir), path.resolve(inner));
  assert.throws(() => assertSafeRealPath(path.join(tmpDir, "..", "outside.txt"), tmpDir));
});

function mockPluginHost({ mobile = false, timers, editorInfoField } = {}) {
  const registeredCommands = new Map();
  const domEvents = [];
  const storage = new Map();
  const notices = [];
  class MarkdownView {
    constructor(file, editor, mode = "source") {
      Object.assign(this, { file, editor, mode });
    }
    getMode() { return this.mode; }
  }
  const fakeWindow = {
    setTimeout, clearTimeout,
    ...timers,
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  const fakeRequire = (id) => {
    if (id === "obsidian") {
      return {
        Plugin: class Plugin {
          constructor(app) {
            this.app = app;
          }
          registerView() {}
          registerEditorExtension(extension) { this.editorExtension = extension; }
          registerMarkdownPostProcessor(handler) { this.postProcess = handler; }
          addRibbonIcon() {}
          addSettingTab() {}
          registerEvent() {}
          registerDomEvent(target, event, handler) { domEvents.push({ target, event, handler }); }
          addCommand(command) { registeredCommands.set(command.id, command); }
          async loadData() {
            return null;
          }
          async saveData(data) { this.savedData = structuredClone(data); }
        },
        ItemView: class ItemView {},
        PluginSettingTab: class PluginSettingTab {},
        Setting: class Setting {},
        Notice: class Notice { constructor(message) { notices.push(message); } hide() {} },
        MarkdownView,
        Platform: { isMobile: mobile, isDesktopApp: !mobile },
        ...(editorInfoField !== undefined ? { editorInfoField } : {}),
      };
    }
    if (id === "@codemirror/view") {
      return {
        WidgetType: class WidgetType {},
        ViewPlugin: { fromClass: (extension) => extension },
        Decoration: {
          line: (spec) => spec, mark: (spec) => spec, widget: (spec) => spec,
        },
      };
    }
    if (id === "@codemirror/state") {
      return {
        RangeSetBuilder: class RangeSetBuilder {
          ranges = [];
          add(from, to, decoration) { this.ranges.push({ from, to, decoration }); }
          finish() { return this.ranges; }
        },
        StateEffect: { define: () => ({ of: () => ({}) }) },
      };
    }
    throw new Error("Unexpected external require in bundle: " + id);
  };

  return { fakeRequire, registeredCommands, domEvents, MarkdownView, storage, notices, fakeWindow };
}

function loadPluginRuntime(options) {
  const distPath = path.join(ROOT, "dist", "main.js");
  assert.equal(fs.existsSync(distPath), true, "dist/main.js must exist (run npm run build)");
  const code = fs.readFileSync(distPath, "utf8");
  const fakeModule = { exports: {} };
  const { fakeRequire, registeredCommands, domEvents, MarkdownView, storage, notices, fakeWindow } = mockPluginHost(options);
  const fn = new Function("require", "module", "exports", "window", code);
  fn(fakeRequire, fakeModule, fakeModule.exports, fakeWindow);
  assert.equal(typeof fakeModule.exports, "function");
  assert.equal(fakeModule.exports.name, "JournalTimelinePlugin");

  return { Plugin: fakeModule.exports, registeredCommands, domEvents, MarkdownView, storage, notices, fakeWindow };
}

test("V2 B7 desktop and mobile share all commands, timestamp hotkey and sandbox plugin", async (t) => {
  const { Plugin, registeredCommands } = loadPluginRuntime();
  const fakeApp = {
    vault: { on: () => ({}) },
    workspace: { on: () => ({}), onLayoutReady() {} },
  };
  const plugin = new Plugin(fakeApp);
  await plugin.onload();
  t.after(() => plugin.onunload());
  assert.deepEqual([...registeredCommands.keys()].sort(), [
    "close-yesterday-todos", "insert-timestamp-line", "open-timeline-stats", "open-today-diary",
    "quick-insert-end", "quick-insert-start", "refresh-today-todos", "sort-timeline-hours", "toggle-hourly-dnd",
  ]);
  for (const cmd of registeredCommands.values()) {
    assert.equal(typeof cmd.icon, "string");
    assert.ok(cmd.icon.trim().length > 0, `Command ${cmd.id} must have a non-empty icon`);
  }

  const stamp = registeredCommands.get("insert-timestamp-line");
  assert.equal(stamp.icon, "clock");
  assert.deepEqual(stamp.hotkeys, [{ modifiers: ["Shift"], key: "Enter" }]);

  const rootManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.equal(rootManifest.id, "obsidian-journal-timeline");
  assert.equal(rootManifest.isDesktopOnly, false);
  const distDir = path.join(ROOT, "dist");
  assert.equal(fs.existsSync(path.join(distDir, "main.js")), true);
  assert.equal(fs.existsSync(path.join(distDir, "manifest.json")), true);
  assert.equal(fs.existsSync(path.join(distDir, "styles.css")), true);
});

const TODAY = "2026-12-13";
const at = (hour, minute = 0, day = 13) => new Date(2026, 11, day, hour, minute);
const diary = (tasks = [], hours = [], body = [], heading = "## 0830 A 今日待办") =>
  [heading, ...tasks, "", ...hours, "", "---", ...body].join("\n");

test("V2 A3/A6/A11 task grammar, gold ranges and target-day-only plans", () => {
  const task = parseTaskLine("- [X] 【1/3】 深度阅读10:00-11:30", TODAY);
  assert.equal(task.kind, "interval");
  assert.equal(task.period, 3);
  assert.equal(task.remaining, 1);
  assert.equal(task.inactive, false);
  assert.equal(task.status, "x");
  assert.deepEqual([task.plan.start, task.plan.end], [600, 690]);
  assert.equal(parseTaskLine("- [ ] [日] 喝药A 0920", TODAY).plan.start, 560);
  const sleepInterval = parseTaskLine("- [ ] [3/3] 换床单", TODAY);
  assert.equal(sleepInterval.kind, "interval");
  assert.equal(sleepInterval.inactive, true);
  const countdownTask = parseTaskLine("- [ ] [3] 交房租0900", TODAY);
  assert.equal(countdownTask.kind, "countdown");
  assert.equal(countdownTask.countdown, 3);
  assert.equal(countdownTask.inactive, true);
  // Old `[濮?婢额煠` / `[3婢额煠` and invalid `[1/1]` / `[4/3]` / `[0]` fall back to plain once tasks
  assert.equal(parseTaskLine("- [ ] [正:天] 换床单", TODAY).kind, "once");
  assert.equal(parseTaskLine("- [ ] [3天] 换床单", TODAY).kind, "once");
  assert.equal(parseTaskLine("- [ ] [1/1] 写日记", TODAY).kind, "once");
  assert.equal(parseTaskLine("- [ ] [4/3] 越界", TODAY).kind, "once");
  assert.equal(parseTaskLine("- [ ] [0] 零天", TODAY).kind, "once");
  assert.equal(parseTaskLine("- [-] 拿快递", TODAY).status, "-");
  for (const name of ["整理2026年", "版本v1430", "编号V1430", "前缀31430", "小数1.1430",
    "版本1.0830", "版本v.0830", "编号1.0830", "看剧：1200", "拿快递1500.1400",
    "编号/1430", "编号:1430", "编号-1430", "拿快递2460", "拿快递1430-1380", "拿快递1500-1400"]) {
    assert.equal(parseTaskLine("- [ ] " + name, TODAY).plan, null, name);
  }
  const content = diary([
    "- [ ] 12月账单1430", "- [ ] 户外 散步1430", "- [ ] 拿快递1430-1500",
    "- [ ] 看书1410.1450", "- [ ] [12-14] 明日1420", "- [ ] [12-12] 逾期1420",
    "- [ ] [12-13] 到期1450",
  ], ["14", "15"]);
  const result = reconcilePlans(content, TODAY);
  assert.deepEqual([...result.invalid], ["12月账单", "户外 散步"]);
  const updated = applyTextEdits(content, result.edits);
  assert.match(updated, /\n14 看书10\.50  拿快递30  到期50\n15 拿快递\.00/);
  assert.doesNotMatch(updated, /\n14 .*?(?:明日|逾期|12月账单|户外 散步)/);
  assert.equal(reconcilePlans(updated, TODAY, result.next).edits.length, 0);
  assert.deepEqual(["12-17", "12-14", "12-13", "12-11"]
    .map((date) => targetCountdown("2026-" + date, TODAY)), ["剩4天", "明天", "今天", "逾期2天"]);
});

test("V2 A1/A2/A4 plan-only tokens exit before anchors and cursor starts the exact slot", () => {
  const content = diary([], [
    "10 阅读00  05阅读00", "11 阅读.30  .35阅读.30",
    "14 40晚饭50", "15 .05晚饭.50",
    "16 同名15  同名35", "22 高亮59",
  ]);
  const [day] = parseMultiDayLogs([{ date: TODAY, content }]);
  assert.deepEqual(day.events.map((e) => [e.title, e.durationMin, e.planEndDelta]), [
    ["阅读", 90, 5], ["晚饭", 25, 15],
  ]);
  assert.equal(day.warnings.length, 0);
  assert.equal(day.latestTimelineMin, 905);
  const line = content.split("\n").findIndex((text) => text.startsWith("16 "));
  const converted = applyQuickTimeInsert(content, at(16, 38), "start", undefined, {
    cursor: { line, ch: 10 },
  });
  assert.match(converted.content, /\n16 38同名35  同名15\n/);
  assert.equal(converted.edits.length, 1);
  const offToken = applyQuickTimeInsert(content, at(16, 38), "start", undefined, {
    cursor: { line, ch: 2 },
  });
  assert.match(offToken.content, /\n16 38  同名15  同名35\n/);
});

test("V2 B5 local plan edits use the fresh snapshot and preserve manual, busy and actual tokens", () => {
  const original = diary(["- [ ] 拿快递1430"], ["14 拿快递30"]);
  const latest = original.replace("1430", "1445").replace("14 拿快递30", "14 05.22吃饭  拿快递30  阅读25");
  const line = latest.split("\n").findIndex((text) => text.startsWith("14 "));
  const previous = planSnapshot(original, TODAY);
  const busy = reconcilePlans(latest, TODAY, previous, new Set([line]));
  assert.equal(busy.edits.length, 0);
  assert.equal(busy.deferred, true);
  const update = reconcilePlans(latest, TODAY, busy.next);
  assert.ok(update.edits.every((edit) => edit.from.line === line && edit.to.line === line));
  const content = applyTextEdits(latest, update.edits);
  assert.match(content, /14 05\.22吃饭 +阅读25 +拿快递45/);
  assert.doesNotMatch(content, /拿快递30/);
  const actual = latest.replace("拿快递30", "32拿快递45");
  assert.equal(reconcilePlans(actual, TODAY, previous).edits.length, 0);
  assert.equal(reconcilePlans(latest.replace("拿快递30", "32拿快递30"), TODAY, previous).edits.length, 0);
  const sparse = diary(["- [ ] 拿快递1430-1500"], ["10"]);
  assert.match(reconcilePlans(sparse, TODAY).content, /\n14 拿快递30\n15 拿快递\.00\n\n---/);
});

test("V2 A7–A10/B6 replay preserves duplicates, long cycles, dismissal and locked years", () => {
  const history = [
    { date: "2026-08-13", content: diary(["- [x] [1/120] 长周期", "- [x] [1/30] 已停用"]) },
    { date: "2026-12-12", content: diary([
      "- [ ] [日] 喝药B0920", "- [x] [每日] 记账",
      "- [-] 看书1000", "- [ ] 看书1500", "- [x] 已完成",
      "- [-] [1/3] 换床单1000", "- [ ] [01-02] 跨年预约0730",
    ]) },
  ];
  const carried = buildTodayTaskLines(history, TODAY, "A", "");
  assert.deepEqual(carried, [
    "- [ ] [日] 喝药A0920", "- [ ] [每日] 记账", "- [ ] 看书", "- [ ] 看书",
    "- [ ] [1/3] 换床单1000", "- [ ] [2027-01-02] 跨年预约0730",
  ]);
  const longCycle = buildTodayTaskLines([history[0]], TODAY, "A", "");
  assert.ok(longCycle.includes("- [ ] [1/120] 长周期"));
  assert.equal(parseTaskLine("- [ ] [02-29] 闰日", "2027-12-01").targetDate, "2028-02-29");
  assert.equal(parseTaskLine("- [ ] [01-02] 逾期", "2027-01-05").targetDate, "2027-01-02");
  const locks = buildTodayTaskLines([{ date: TODAY, content: diary(carried) }], "2027-07-15", "B", "");
  assert.ok(locks.includes("- [ ] [2027-01-02] 跨年预约0730"));
});

test("V2 A8/B2/B6 closing only edits historic top checkboxes and month pull is idempotent", () => {
  const text = diary(["- [ ] 待办", "- [X] 完成"], ["14"], ["- [ ] 正文事项"], "## B 时间轴");
  const closed = closePendingTasks(text, "2026-12-12");
  assert.equal(closed.content, text.replace("- [ ] 待办", "- [-] 待办"));
  assert.equal(closePendingTasks(closed.content, "2026-12-12").edits.length, 0);
  const index = [
    "12 昨天", "- [ ] 13 已提前完成0930；已顺延；月索引新增",
    "  - [ ] 子项1440", "  普通子行", "- [ ] 不缩进复选框", "14 明天",
  ].join("\n");
  const history = [{ date: "2026-12-12", content: diary(["- [X] [12-13] 已提前完成"]) }];
  const existing = diary(["- [ ] [12-13] 已顺延"], ["14"], ["- [ ] 正文"]);
  assert.deepEqual(parseMonthIndex(index, TODAY).map((item) => item.title), [
    "已提前完成", "已顺延", "月索引新增", "子项", "普通子行", "不缩进复选框",
  ]);
  const pulled = addMonthTasks(existing, history, TODAY, index);
  assert.deepEqual(readDiaryTodos(pulled.content, TODAY).tasks.map((task) => task.title), [
    "已顺延", "月索引新增", "子项", "普通子行", "不缩进复选框",
  ]);
  assert.equal(addMonthTasks(pulled.content, history, TODAY, index).edits.length, 0);
  const legacy = "---\n状态: 自填\n---\n1130旧版正文\n- [ ] 正文待办\n";
  const upgraded = addMonthTasks(legacy, history, TODAY, index, { nowDate: at(12, 5), medLabel: "A" });
  assert.equal(upgraded.edits.length, 1);
  assert.match(upgraded.content, /\n## 1205 A 今日待办\n- \[ \] \[2026-12-13\] 已顺延/);
  assert.ok(upgraded.content.endsWith("1130旧版正文\n- [ ] 正文待办\n"));
});

test("V2 B7 timestamp insertion redirects from protected header/timeline regions directly into body", () => {
  for (const heading of ["## 0830 A 今日待办", "## 0830 A 时间轴", "## B 时间轴", "## 时间轴"]) {
    const text = ["---", "状态: 困倦", "---", heading, "- [ ] 事项", "13", "", "---", "一句话", ""].join("\n");
    for (const line of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const redirected = applyBodyTimestamp(text, { line, ch: 0 }, at(12, 37));
      assert.equal(redirected.blocked, false);
      assert.equal(applyTextEdits(text, redirected.edits), text.replace("一句话\n", "一句话\n1237"));
      assert.equal(redirected.cursorLine, 9);
      assert.equal(redirected.cursorCh, 4);
    }
    const result = applyBodyTimestamp(text, { line: 8, ch: 1 }, at(12, 37));
    assert.equal(applyTextEdits(text, result.edits), text.replace("一句话", "一句话\n1237"));
  }
  // Empty body after separator fills first body line cleanly
  const emptyBody = ["---", "状态: 困倦", "---", "## 0830 A 今日待办", "13 ", "", "---", ""].join("\n");
  const emptyRes = applyBodyTimestamp(emptyBody, { line: 4, ch: 2 }, at(12, 37));
  assert.equal(applyTextEdits(emptyBody, emptyRes.edits), emptyBody + "1237");
  assert.equal(emptyRes.cursorLine, 7);

  // Document ending right at `---` separator appends newline + timestamp
  const endsAtHr = ["---", "状态: 困倦", "---", "## 0830 A 今日待办", "13 ", "", "---"].join("\n");
  const hrRes = applyBodyTimestamp(endsAtHr, { line: 4, ch: 0 }, at(12, 37));
  assert.equal(applyTextEdits(endsAtHr, hrRes.edits), endsAtHr + "\n1237");
  assert.equal(hrRes.cursorLine, 7);

  // Timeline without `---` separator appends blank line + `---` + timestamp (avoiding Setext H2)
  const noHr = ["## 0830 A 时间轴", "13 "].join("\n");
  const noHrRes = applyBodyTimestamp(noHr, { line: 1, ch: 0 }, at(12, 37));
  assert.equal(applyTextEdits(noHr, noHrRes.edits), "## 0830 A 时间轴\n13 \n\n---\n1237");
  assert.equal(noHrRes.cursorLine, 4);

  // Cursor on a body subheading inserts directly below that heading
  const withSubheading = ["## 时间轴", "13 ", "", "---", "### 下午小结", "其他内容"].join("\n");
  const subRes = applyBodyTimestamp(withSubheading, { line: 4, ch: 2 }, at(12, 37));
  assert.equal(
    applyTextEdits(withSubheading, subRes.edits),
    ["## 时间轴", "13 ", "", "---", "### 下午小结", "1237", "其他内容"].join("\n")
  );
  assert.equal(subRes.cursorLine, 5);

  // Ordinary note with frontmatter redirects from frontmatter into body
  const ordinaryFm = ["---", "tags: note", "---", "普通笔记"].join("\n");
  const ordRes = applyBodyTimestamp(ordinaryFm, { line: 1, ch: 0 }, at(12, 37));
  assert.equal(applyTextEdits(ordinaryFm, ordRes.edits), ordinaryFm + "\n1237");
  assert.equal(ordRes.cursorLine, 4);

  assert.equal(applyTextEdits("普通笔记\n", applyBodyTimestamp("普通笔记\n", { line: 1, ch: 0 }, at(12, 37)).edits),
    "普通笔记\n1237");
});

test("V2 B7 editor colors top tasks and highlights stamps in ordinary notes", async (t) => {
  const { plugin } = await mockJournal(t);
  const decorate = (content) => {
    let offset = 0;
    const lines = content.split("\n").map((text, index) => {
      const line = { text, number: index + 1, from: offset, to: offset + text.length };
      offset = line.to + 1;
      return line;
    });
    const doc = {
      lines: lines.length, length: content.length,
      line: (number) => lines[number - 1],
      lineAt: (pos) => lines.find((line) => pos >= line.from && pos <= line.to),
    };
    return new plugin.editorExtension({
      state: { doc },
      visibleRanges: [{ from: 0, to: content.length }],
    }).decorations;
  };
  const ordinary = "---\n0825: YAML\n---\n0931一笔\n1900另一笔";
  assert.deepEqual(decorate(ordinary).filter((range) => range.decoration.class === "tj-body-stamp")
    .map((range) => ordinary.slice(range.from, range.to)), ["0931", "1900"]);
  const text = diary(["- [-] [日] 倒水", "- [ ] [2026-12-13] 预约1430"], ["14 预约30"], ["1502正文"]);
  const decorations = decorate(text);
  assert.ok(decorations.some((range) => range.decoration.class === "tj-task-crossed"));
  assert.ok(decorations.some((range) => range.decoration.class === "tj-task-label tj-task-daily tj-task-label-start"));
  assert.ok(decorations.some((range) => range.decoration.class === "tj-task-label tj-task-daily"));
  assert.ok(decorations.some((range) => range.decoration.class === "tj-task-label tj-task-daily tj-task-label-end"));
  assert.ok(decorations.some((range) => range.decoration.widget?.text));
  assert.deepEqual(decorations.filter((range) => range.decoration.class === "tj-time-plan")
    .map((range) => text.slice(range.from, range.to)), ["1430", "预约30"]);
});

test("V2 natural-day coverage and week tracking count only dated diaries and scheduled days", () => {
  const docs = [
    { date: "2026-12-07", content: ["---", "入睡: 2340", "起床: '0715'", "实睡: 7h", "状态: 困倦", "---",
      diary(["- [x] [日] 倒水"], ["23 50睡觉"], ["今日状态：字 数", "0930 甲乙"])].join("\n") },
    { date: "2026-12-08", content: ["---", "入睡: '00:20'", "起床: '08点15'", "状态: 困倦", "---",
      diary(["- [-] [每日] 倒水", "- [x] [1/3] 换床单"], ["08 .15睡觉"], ["今日状态："])].join("\n") },
    { date: "2026-12-09", content: diary(["- [ ] [每日] 倒水"], [], ["今日状态：安静"]) },
  ];
  const parsed = enrichDaysWithCategories(parseMultiDayLogs(docs), DEFAULT_CATEGORIES);
  for (const [i, day] of parsed.entries()) day.tasks = readDiaryTodos(docs[i].content, day.date).tasks;
  assert.equal(parsed[0].bodyWordCount, 4);
  assert.equal(parsed[1].inBedSleepMin, 505);
  const coverage = buildCoverageDonut(parsed);
  assert.equal(coverage.recordedMinutes, 505);
  assert.equal(coverage.categorySummary.find((c) => c.name === "未记录").minutes, 3 * 1440 - 505);
  assert.equal(buildCoverageDonut([parsed[0]]).categorySummary.at(-1).minutes, 1430);
  assert.equal(buildCoverageDonut([]).categorySummary.length, 0);
  const fullWeek = [...parsed, ...Array.from({ length: 4 }, (_, i) => ({ date: "2026-12-" + (i + 10) }))];
  const tracking = buildWeekTracking(fullWeek, "2026-12-09");
  assert.deepEqual(tracking.rows[0].cells.map((cell) => cell.state),
    ["done", "missed", "today", "none", "none", "none", "none"]);
  assert.equal(tracking.rows[0].rate, 33);
  assert.equal(tracking.rows[1].rate, 100);
  assert.equal(tracking.means.bedTimeMin, 0);
  assert.equal(tracking.means.wakeTimeMin, 465);
  assert.deepEqual(tracking.means.moods, ["困倦"]);
  assert.equal(Object.keys(MOOD_COLORS).length, 10);
  assert.match(buildWeeklySleepMarkdown(tracking), /00:00/);
});

test("V2 Windows external reminder script enforces mtime, first-wake, quiet window, DND and protected folders", { skip: process.platform !== "win32" }, (t) => {
  const scriptPath = path.join(ROOT, "scripts", "windows-reminder", "journal-reminder.ps1");
  const tmpVault = makeProjectTempDir(t, "win-reminder-vault-");
  const stateFile = path.join(tmpVault, "state.json");
  const pluginDir = path.join(tmpVault, ".obsidian", "plugins", "obsidian-journal-timeline");
  fs.mkdirSync(pluginDir, { recursive: true });
  const writeCfg = (cfg) => {
    fs.writeFileSync(path.join(pluginDir, "data.json"), JSON.stringify(cfg, null, 2), "utf8");
  };
  const runCheck = (nowIso) => {
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath,
        "-VaultPath", tmpVault,
        "-StateFile", stateFile,
        "-NowOverride", nowIso,
        "-DryRun",
      ],
      { encoding: "utf8" }
    ).trim();
    return JSON.parse(out);
  };

  writeCfg({ diaryFolder: "日记", hourlyReminder: true, doNotDisturb: false, quietStart: "23:00", quietEnd: "08:00" });

  // Quiet window crosses midnight and MUST NOT stamp firstWake
  assert.equal(runCheck("2026-12-23T02:15:00+08:00").reason, "quiet-window");
  assert.equal(fs.existsSync(stateFile), false);
  assert.equal(runCheck("2026-12-23T23:30:00+08:00").reason, "quiet-window");
  assert.equal(fs.existsSync(stateFile), false);

  // Missing today diary: first non-quiet run records firstWake, triggers once 60m elapsed and repeats every check
  const firstRun = runCheck("2026-12-23T09:10:00+08:00");
  assert.equal(firstRun.action, "skip");
  assert.equal(firstRun.reason, "awaiting-first-diary");
  assert.equal(runCheck("2026-12-23T10:05:00+08:00").reason, "awaiting-first-diary");
  const staleMissing1 = runCheck("2026-12-23T10:10:00+08:00");
  assert.equal(staleMissing1.action, "notify");
  assert.equal(staleMissing1.reason, "missing-diary-stale");
  const staleMissing2 = runCheck("2026-12-23T10:25:00+08:00");
  assert.equal(staleMissing2.action, "notify");

  // Protected folder file with today's date MUST be ignored
  const protectedFile = path.join(tmpVault, "日记", "可能箱", "2026-12-23.md");
  fs.mkdirSync(path.dirname(protectedFile), { recursive: true });
  fs.writeFileSync(protectedFile, "ignore me\n", "utf8");
  const protectedTime = new Date("2026-12-23T10:24:00+08:00");
  fs.utimesSync(protectedFile, protectedTime, protectedTime);
  assert.equal(runCheck("2026-12-23T10:25:00+08:00").reason, "missing-diary-stale");

  // Real today diary switches anchor to file mtime
  const realDiary = path.join(tmpVault, "日记", "2026", "12", "2026-12-23.md");
  fs.mkdirSync(path.dirname(realDiary), { recursive: true });
  fs.writeFileSync(realDiary, "## 1020 A 今日待办\n", "utf8");
  const editTime = new Date("2026-12-23T10:20:00+08:00");
  fs.utimesSync(realDiary, editTime, editTime);
  assert.equal(runCheck("2026-12-23T11:19:00+08:00").reason, "recent-edit");
  const staleDiary1 = runCheck("2026-12-23T11:20:00+08:00");
  assert.equal(staleDiary1.action, "notify");
  assert.equal(staleDiary1.reason, "diary-stale");
  assert.ok(staleDiary1.uri.startsWith("obsidian://journal-today?vault="));
  assert.equal(runCheck("2026-12-23T11:35:00+08:00").action, "notify");

  // Manual DND and disabled toggle silence reminders immediately
  writeCfg({ diaryFolder: "日记", hourlyReminder: true, doNotDisturb: true, quietStart: "23:00", quietEnd: "08:00" });
  assert.equal(runCheck("2026-12-23T11:35:00+08:00").reason, "dnd");
  writeCfg({ diaryFolder: "日记", hourlyReminder: false, doNotDisturb: false, quietStart: "23:00", quietEnd: "08:00" });
  assert.equal(runCheck("2026-12-23T11:35:00+08:00").reason, "disabled");

  // Rolling log records mtime/reason and caps line count at MaxLogLines
  const logFile = path.join(tmpVault, "reminder.log");
  writeCfg({ diaryFolder: "日记", hourlyReminder: true, doNotDisturb: false, quietStart: "23:00", quietEnd: "08:00" });
  const runLogged = (nowIso) => JSON.parse(execFileSync(
    "powershell.exe",
    [
      "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath,
      "-VaultPath", tmpVault,
      "-StateFile", stateFile,
      "-LogFile", logFile,
      "-MaxLogLines", "3",
      "-NowOverride", nowIso,
      "-DryRun",
    ],
    { encoding: "utf8" }
  ).trim());
  runLogged("2026-12-23T10:30:00+08:00");
  runLogged("2026-12-23T10:45:00+08:00");
  runLogged("2026-12-23T11:19:00+08:00");
  runLogged("2026-12-23T11:20:00+08:00");
  const logLines = fs.readFileSync(logFile, "utf8").trim().split("\n");
  assert.equal(logLines.length, 3);
  assert.match(logLines[0], /^2026-12-23T10:45:00\+08:00 \| action=skip \| reason=recent-edit \| mtime=2026-12-23T10:20:00\+08:00 \| elapsed=25m$/);
  assert.match(logLines[2], /^2026-12-23T11:20:00\+08:00 \| action=notify \| reason=diary-stale \| mtime=2026-12-23T10:20:00\+08:00 \| elapsed=60m$/);
});

function editorBuffer(initial) {
  let text = initial;
  const editor = {
    cursor: { line: 0, ch: 0 },
    changes: [],
    getValue: () => text,
    getCursor: () => editor.cursor,
    setCursor: (cursor) => { editor.cursor = cursor; },
    focus() {},
    replaceRange(nextText, from, to = from) {
      editor.changes.push({ text: nextText, from, to });
      text = applyTextEdits(text, [{ text: nextText, from, to }]);
    },
  };
  return editor;
}

async function mockJournal(t, mobile = false, timers, options = {}) {
  const runtime = loadPluginRuntime({ mobile, timers, editorInfoField: options.editorInfoField });
  const records = new Map();
  const leafs = [];
  const creates = [];
  const writes = [];
  const workspaceEvents = new Map();
  const vaultEvents = new Map();
  const layoutReadyCallbacks = [];
  const statsLeaves = [];
  let active;
  function note(filePath, content) {
    const ext = path.posix.extname(filePath).slice(1);
    const basename = ext ? path.posix.basename(filePath, "." + ext) : path.posix.basename(filePath);
    const file = { basename, path: filePath, extension: ext };
    records.set(filePath, { file, content });
    return file;
  }
  const leaf = {
    view: new runtime.MarkdownView(null, null),
    async openFile(file) {
      this.view = new runtime.MarkdownView(file, editorBuffer(records.get(file.path).content));
      workspaceEvents.get("file-open")?.(file);
    },
    getViewState() { return { state: { mode: this.view.mode } }; },
    async setViewState(state) { this.view.mode = state.state.mode; },
  };
  leafs.push(leaf);
  const app = {
    appId: "temp-diary-vault",
    workspace: {
      on: (event, handler) => workspaceEvents.set(event, handler),
      onLayoutReady(cb) { layoutReadyCallbacks.push(cb); },
      getLeavesOfType: (type) => type === "markdown" ? leafs : type === "obsidian-journal-timeline-view" ? statsLeaves : [],
      getActiveViewOfType: () => active?.view,
      getActiveFile: () => active?.view.file,
      getLeaf: () => leaf,
      setActiveLeaf: (target) => {
        active = target;
        workspaceEvents.get("active-leaf-change")?.(target);
      },
    },
    vault: {
      on: (event, handler) => vaultEvents.set(event, handler),
      getFiles: () => [...records.values()].map((item) => item.file).filter((file) => file.extension),
      getMarkdownFiles: () => [...records.values()].map((item) => item.file).filter((file) => file.extension === "md"),
      getAbstractFileByPath: (filePath) => records.get(filePath)?.file,
      cachedRead: async (file) => records.get(file.path).content,
      read: async (file) => records.get(file.path).content,
      async createFolder(filePath) { records.set(filePath, { file: { path: filePath } }); },
      async create(filePath, content) {
        assert.equal(records.has(filePath), false);
        creates.push(filePath);
        const file = note(filePath, content);
        vaultEvents.get("create")?.(file);
        return file;
      },
      async modify(file, content) {
        const record = records.get(file.path);
        assert.ok(record, "modify target must exist: " + file.path);
        record.content = content;
        writes.push(file.path);
        vaultEvents.get("modify")?.(file);
      },
      async process(file, transform) {
        const record = records.get(file.path);
        record.content = transform(record.content);
        writes.push(file.path);
        vaultEvents.get("modify")?.(file);
        return record.content;
      },
    },
  };
  const plugin = new runtime.Plugin(app);
  plugin.now = () => at(10, 17);
  if (options.initialData !== undefined) {
    plugin.loadData = async () => structuredClone(options.initialData);
  }
  await plugin.onload();
  t.after(() => plugin.onunload());
  return { ...runtime, app, plugin, note, records, leaf, leafs, statsLeaves, creates, writes, workspaceEvents, vaultEvents, layoutReadyCallbacks };
}

test("V2 B2–B4 serial creation shares manual open, timestamp commands and quick title insert with local-only rollover", async (t) => {
  const env = await mockJournal(t, true);
  const { plugin, note, creates, writes, leaf, records, registeredCommands } = env;
  const yesterday = note("日记/2026/12/2026-12-12.md", diary(["- [ ] 拿快递"], [], ["- [ ] 正文"]));
  const older = note("日记/2026/11/2026-11-12.md", diary(["- [ ] 超出范围"]));
  note(plugin.todayPaths(TODAY).month, "13 月索引事项1530");
  assert.equal(plugin.autoCloseEnabled(), true);
  await Promise.all([
    registeredCommands.get("open-today-diary").callback(),
    registeredCommands.get("quick-insert-start").callback(),
    registeredCommands.get("quick-insert-end").callback(),
    plugin.insertQuickTimeToToday("start", "整理笔记"),
  ]);
  assert.deepEqual(creates, [plugin.todayPaths(TODAY).diary]);
  assert.deepEqual(writes, [yesterday.path]);
  assert.match(records.get(yesterday.path).content, /- \[-\] 拿快递[\s\S]*- \[ \] 正文/);
  assert.match(records.get(older.path).content, /- \[ \] 超出范围/);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 拿快递[\s\S]*10 17\.17  17整理笔记[\s\S]*15 月索引事项30/);
  assert.ok(leaf.view.editor.changes.every((change) => change.from.line === change.to.line));
  plugin.setAutoCloseEnabled(false);
  await plugin.saveSettings();
  assert.equal(plugin.autoCloseEnabled(), false);
  assert.equal(env.storage.get(plugin.autoCloseStorageKey), "false");
  assert.equal(Object.keys(plugin.savedData).some((key) => /close/i.test(key)), false);
});

test("V2 B4/B5 reading mode uses vault.process, conflicting editors defer, and DND persists without built-in timer", async (t) => {
  const { plugin, note, leaf, leafs, app, writes, MarkdownView, workspaceEvents, notices } = await mockJournal(t);
  assert.equal(plugin.autoCloseEnabled(), false);
  const file = note(plugin.todayPaths(TODAY).diary, diary(["- [ ] 写字1200"], ["10 00.09读书", "12 写字00"]));
  await leaf.openFile(file);
  leaf.view.mode = "preview";
  app.workspace.setActiveLeaf(leaf);
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.deepEqual(writes, []);
  await plugin.insertQuickTimeToToday("start", "写计划");
  assert.deepEqual(writes, [file.path]);
  assert.equal(leaf.view.mode, "source");
  const buffer = editorBuffer(diary(["- [ ] 写字1200"], ["10 00.09读书  17写计划", "12 写字00"]));
  leaf.view.editor = buffer;
  const competing = { view: new MarkdownView(file, editorBuffer("窗格内容冲突")) };
  leafs.push(competing);
  assert.equal(await plugin.insertQuickTimeToToday("end"), null);
  assert.ok(notices.some((notice) => /多个编辑窗格/.test(notice)));
  assert.equal(buffer.changes.length, 0);
  leafs.pop();
  buffer.replaceRange("\n1034正文", { line: 6, ch: 3 });
  workspaceEvents.get("editor-change")(buffer, leaf.view);
  await new Promise(setImmediate);
  assert.equal(plugin._reminder, undefined);
  await plugin.setDoNotDisturb(true);
  assert.equal(plugin.savedData.doNotDisturb, true);
});

test("V2 B2/B5 manual desktop close is limited to yesterday and changing files cancels queued plan edits", async (t) => {
  const { plugin, note, leaf, app, records, writes, registeredCommands } = await mockJournal(t);
  const today = note(plugin.todayPaths(TODAY).diary, diary(["- [ ] 翻书1200"], ["12"]));
  const before = note("日记/2026/12/2026-12-11.md", diary(["- [ ] 前天挂起"]));
  const prior = note("日记/2026/12/2026-12-12.md", diary(["- [ ] 昨天挂起"]));
  await leaf.openFile(today);
  app.workspace.setActiveLeaf(leaf);
  const candidate = plugin._watchedDiary;
  const stoppedBuffer = leaf.view.editor;
  await leaf.openFile(note("其他.md", "非日记"));
  await plugin.syncOpenPlans(candidate);
  assert.equal(stoppedBuffer.changes.length, 0);
  assert.deepEqual(writes, []);
  await registeredCommands.get("close-yesterday-todos").callback();
  assert.deepEqual(writes, [prior.path]);
  assert.match(records.get(prior.path).content, /\[-\] 昨天挂起/);
  assert.match(records.get(before.path).content, /\[ \] 前天挂起/);
});

test("V2 B3 reuses a diary created by sync during history reads", async (t) => {
  const { plugin, note, records, app, creates, leaf } = await mockJournal(t);
  const yesterday = note("日记/2026/12/2026-12-12.md", diary(["- [ ] 还有待办"]));
  const todayPath = plugin.todayPaths(TODAY).diary;
  const cachedRead = app.vault.cachedRead;
  let synced = false;
  app.vault.cachedRead = async (file) => {
    if (file === yesterday && !synced) {
      synced = true;
      note(todayPath, diary(["- [ ] 已同步待办"], [], ["同步来的正文"]));
    }
    return cachedRead(file);
  };
  await plugin.openTodayDiary();
  assert.ok(synced);
  assert.deepEqual(creates, []);
  assert.match(records.get(todayPath).content, /同步来的正文/);
  assert.equal(leaf.view.file.path, todayPath);
});

test("V2 B5 delayed plan writes skip a busy line, re-read current edits, and cancel when switching files", async (t) => {
  const timers = new Map();
  let timerId = 0;
  const env = await mockJournal(t, false, {
    setTimeout(callback, delay) {
      timers.set(++timerId, { callback, delay });
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  const { plugin, note, leaf, app, workspaceEvents } = env;
  const file = note(plugin.todayPaths(TODAY).diary, diary(["- [ ] 写字1200"], ["12 写字00"]));
  const other = note("旁注.md", "普通笔记");
  await leaf.openFile(file);
  app.workspace.setActiveLeaf(leaf);
  const editor = leaf.view.editor;
  const line = editor.getValue().split("\n").findIndex((row) => row.startsWith("12 "));
  const nextPlanTimer = () => [...timers.values()].find((timer) => timer.delay === 600);
  const firePlanTimer = async () => {
    const [id, timer] = [...timers].find(([, value]) => value.delay === 600);
    timers.delete(id);
    timer.callback();
    await plugin._diaryQueue;
  };

  editor.setCursor({ line, ch: 5 });
  editor.replaceRange("30", { line: 1, ch: 10 }, { line: 1, ch: 12 });
  workspaceEvents.get("editor-change")(editor, leaf.view);
  assert.equal(nextPlanTimer().delay, 600);
  await firePlanTimer();
  assert.match(editor.getValue(), /^12 写字00$/m);
  assert.equal(plugin._watchedDiary.retry, true);

  editor.setCursor({ line: 1, ch: 0 });
  editor.replaceRange("  40.50实际", { line, ch: editor.getValue().split("\n")[line].length });
  workspaceEvents.get("editor-change")(editor, leaf.view);
  await firePlanTimer();
  assert.match(editor.getValue(), /^12 +40\.50实际 +写字30$/m);
  assert.doesNotMatch(editor.getValue(), /写字00/);

  editor.replaceRange("35", { line: 1, ch: 10 }, { line: 1, ch: 12 });
  workspaceEvents.get("editor-change")(editor, leaf.view);
  const stale = nextPlanTimer();
  await leaf.openFile(other);
  assert.equal(nextPlanTimer(), undefined);
  stale.callback();
  await plugin._diaryQueue;
  assert.match(editor.getValue(), /^12 +40\.50实际 +写字30$/m);
  assert.equal(leaf.view.editor.getValue(), "普通笔记");
});

test("Final Review A1/A6/A8: chronological in-place conversion, inherited same-hour early delta, and CRLF preservation", () => {
  // A1: start second plan-only -> end -> start earlier plan-only -> end; re-parse must preserve both events cleanly
  let doc = diary([], ["16 拿快递10  写报告30"]);
  const hourLine = (text) => text.split("\n").findIndex((row) => row.startsWith("16 "));
  let step = applyQuickTimeInsert(doc, at(16, 25), "start", undefined, {
    cursor: { line: hourLine(doc), ch: doc.split("\n")[hourLine(doc)].indexOf("写报告30") },
  });
  doc = step.content;
  step = applyQuickTimeInsert(doc, at(16, 40), "end");
  doc = step.content;
  step = applyQuickTimeInsert(doc, at(16, 45), "start", undefined, {
    cursor: { line: hourLine(doc), ch: doc.split("\n")[hourLine(doc)].indexOf("拿快递10") },
  });
  doc = step.content;
  step = applyQuickTimeInsert(doc, at(16, 55), "end");
  doc = step.content;
  const [parsedSeq] = parseMultiDayLogs([{ date: TODAY, content: doc }]);
  assert.equal(parsedSeq.warnings.length, 0);
  assert.deepEqual(parsedSeq.events.map((e) => [e.title, e.durationMin]), [
    ["写报告", 15],
    ["拿快递", 10],
  ]);

  // A1: plan-only before manual backfilled actual token moves to end instead of breaking order
  const backfilled = diary([], ["16 拿快递30  05.20吃饭"]);
  const bLine = hourLine(backfilled);
  const bStart = applyQuickTimeInsert(backfilled, at(16, 25), "start", undefined, {
    cursor: { line: bLine, ch: backfilled.split("\n")[bLine].indexOf("拿快递30") },
  });
  const bEnd = applyQuickTimeInsert(bStart.content, at(16, 35), "end");
  const [parsedBackfill] = parseMultiDayLogs([{ date: TODAY, content: bEnd.content }]);
  assert.equal(parsedBackfill.warnings.length, 0);
  assert.deepEqual(parsedBackfill.events.map((e) => [e.title, e.durationMin]), [
    ["吃饭", 15],
    ["拿快递", 10],
  ]);

  // A6: inherited-start full same-hour plan ending >30m early yields negative (early) delta, not +20
  const earlyDoc = diary([], ["09 00.59准备", "10 .10读书00.50"]);
  const [parsedEarly] = parseMultiDayLogs([{ date: TODAY, content: earlyDoc }]);
  assert.equal(parsedEarly.warnings.length, 0);
  assert.equal(parsedEarly.events[1].title, "读书");
  assert.equal(parsedEarly.events[1].planEndDelta, -40);

  // A8: closePendingTasks preserves CRLF verbatim outside the changed checkbox character
  const crlfDiary = [
    "---",
    "date: '2026-12-12'",
    "---",
    "## 0830 A 今日待办",
    "- [ ] 历史未完成",
    "- [x] 历史已完成",
    "10 00.30读书",
    "",
    "---",
    "- [ ] 正文复选框",
    "",
  ].join("\r\n");
  const closedCrlf = closePendingTasks(crlfDiary, "2026-12-12");
  assert.equal(closedCrlf.content, crlfDiary.replace("- [ ] 历史未完成", "- [-] 历史未完成"));
  assert.equal(closedCrlf.content.includes("\r\n"), true);
  assert.equal(closedCrlf.content.replace(/\r\n/g, "").includes("\n"), false);
});

test("Final Review A2/A3/A4/A5/A7: multi-day duplicate identity, uncompleted deletion, multi-med, month pull, and idempotent plan sync", () => {
  // A2: same-name scheduled reminders across multiple days (partial complete -> carry -> final complete)
  const sDay1 = { date: "2026-12-10", content: diary(["- [x] [12-15] 复诊1000", "- [ ] [12-15] 复诊1400"]) };
  const sDay2Lines = buildTodayTaskLines([sDay1], "2026-12-11", "A", "");
  assert.deepEqual(sDay2Lines, ["- [ ] [2026-12-15] 复诊1400"]);
  const sDay2Open = { date: "2026-12-11", content: diary(sDay2Lines) };
  assert.deepEqual(buildTodayTaskLines([sDay1, sDay2Open], "2026-12-12", "A", ""), [
    "- [ ] [2026-12-15] 复诊1400",
  ]);
  const sDay2Done = { date: "2026-12-11", content: diary(["- [x] [2026-12-15] 复诊1400"]) };
  assert.deepEqual(buildTodayTaskLines([sDay1, sDay2Done], "2026-12-12", "A", ""), []);

  // A2: fraction interval [M/N] holds at [1/N] until completed, resets to [N/N] on next day, and advances across gaps
  const iDay1 = { date: "2026-12-10", content: diary(["- [x] [1/3] 浇花", "- [ ] [1/3] 换水"]) };
  const iDay2Lines = buildTodayTaskLines([iDay1], "2026-12-11", "A", "");
  assert.deepEqual(iDay2Lines, ["- [ ] [3/3] 浇花", "- [ ] [1/3] 换水"]);
  const iDay2 = { date: "2026-12-11", content: diary(["- [ ] [3/3] 浇花", "- [x] [1/3] 换水"]) };
  assert.deepEqual(buildTodayTaskLines([iDay1, iDay2], "2026-12-12", "A", ""), [
    "- [ ] [2/3] 浇花",
    "- [ ] [3/3] 换水",
  ]);
  // Missing a diary day (2 days gap): [3/3] -> [1/3], completed [1/3] -> [2/3]
  assert.deepEqual(buildTodayTaskLines([iDay1, iDay2], "2026-12-13", "A", ""), [
    "- [ ] [1/3] 浇花",
    "- [ ] [2/3] 换水",
  ]);

  // A3: uncompleted interval/scheduled deleted in newer existing diary stays stopped; missing diary day still carries
  const uDay1 = { date: "2026-12-10", content: diary(["- [-] [1/3] 换床单", "- [-] [12-18] 交水电"]) };
  const uDay2Empty = { date: "2026-12-11", content: diary([]) };
  assert.deepEqual(buildTodayTaskLines([uDay1, uDay2Empty], "2026-12-12", "A", ""), []);
  assert.deepEqual(buildTodayTaskLines([uDay1], "2026-12-12", "A", ""), [
    "- [ ] [1/3] 换床单",
    "- [ ] [2026-12-18] 交水电",
  ]);

  // A4: multi-slot daily medication under same label all flip to today's label; mixed A+B stays untouched
  const multiMed = [{ date: "2026-12-12", content: diary(["- [ ] [每日] 喝药A0800", "- [x] [日] 喝药A2000"]) }];
  assert.deepEqual(buildTodayTaskLines(multiMed, TODAY, "B", ""), [
    "- [ ] [每日] 喝药B0800",
    "- [ ] [日] 喝药B2000",
  ]);
  const mixedMed = [{ date: "2026-12-12", content: diary(["- [ ] [每日] 喝药A0800", "- [ ] [每日] 喝药B2000"]) }];
  assert.deepEqual(buildTodayTaskLines(mixedMed, TODAY, "B", ""), [
    "- [ ] [每日] 喝药A0800",
    "- [ ] [每日] 喝药B2000",
  ]);

  // A7: month index first pull preserves same-name multi-slot tasks in order and repeated refresh adds nothing
  const multiIndex = "13 复诊0900；复诊1500；复诊0900";
  const blankToday = diary([], ["09", "15"]);
  const firstPull = addMonthTasks(blankToday, [], TODAY, multiIndex);
  assert.deepEqual(readDiaryTodos(firstPull.content, TODAY).tasks.map((task) => [task.title, task.plan?.raw]), [
    ["复诊", "0900"],
    ["复诊", "1500"],
  ]);
  assert.equal(addMonthTasks(firstPull.content, [], TODAY, multiIndex).edits.length, 0);

  // A5: repeated reconcilePlans and rebuilt planSnapshot remain idempotent after actual conversion + time edit
  const orig = diary(["- [ ] 拿快递1430"], ["14 拿快递30"]);
  const prevSnap = planSnapshot(orig, TODAY);
  const editedAfterActual = diary(["- [ ] 拿快递1445"], ["14 32拿快递30"]);
  const sync1 = reconcilePlans(editedAfterActual, TODAY, prevSnap);
  assert.equal(sync1.edits.length, 0);
  const sync2 = reconcilePlans(editedAfterActual, TODAY, sync1.next);
  assert.equal(sync2.edits.length, 0);
  const rebuiltSnap = planSnapshot(editedAfterActual, TODAY);
  assert.equal(reconcilePlans(editedAfterActual, TODAY, rebuiltSnap).edits.length, 0);

  // A5: two same-hour same-title todos (one converted to actual, one pending) still sync the second slot
  const twoSame = diary(["- [ ] 喝水1410", "- [ ] 喝水1440"], ["14 12喝水10"]);
  const syncedTwo = reconcilePlans(twoSame, TODAY);
  assert.match(syncedTwo.content, /\n14 12喝水10  喝水40\n/);
  const editedFirst = syncedTwo.content.replace("喝水1410", "喝水1415");
  assert.equal(reconcilePlans(editedFirst, TODAY, syncedTwo.next).edits.length, 0);
});

test("Final Review B1/B2/B3/B5: host protection, late Syncthing close, non-standard & conflict diaries, and dict refresh guard", async (t) => {
  const timers = new Map();
  let nextId = 0;
  const env = await mockJournal(t, true, {
    setTimeout(callback, delay) {
      timers.set(++nextId, { callback, delay });
      return nextId;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  const { plugin, note, records, creates, writes, vaultEvents, statsLeaves, notices } = env;

  // B2: initial startup sweep finds no yesterday diary yet, marks _sweptToday; late Syncthing create closes it
  await plugin.sweepHistory(at(10, 17));
  assert.equal(plugin._sweptToday, TODAY);
  const lateYesterday = note("日记/2026/12/2026-12-12.md", diary(["- [ ] 迟到待办"]));
  vaultEvents.get("create")(lateYesterday);
  for (const [id, timer] of [...timers]) {
    if (timer.delay === 5000) {
      timers.delete(id);
      timer.callback();
    }
  }
  await plugin._diaryQueue;
  assert.match(records.get(lateYesterday.path).content, /- \[-\] 迟到待办/);
  const writeCountAfterCreate = writes.length;
  // External modify with no pending tasks causes zero writes
  vaultEvents.get("modify")(lateYesterday);
  for (const [id, timer] of [...timers]) {
    if (timer.delay === 5000) {
      timers.delete(id);
      timer.callback();
    }
  }
  await plugin._diaryQueue;
  assert.equal(writes.length, writeCountAfterCreate);

  // B3: existing today diary at non-standard path is reused without creating a second file
  const nonStdToday = note("日记/2026-12-13.md", diary(["- [ ] 已有非标准路径"], ["10"]));
  await plugin.openTodayDiary();
  assert.deepEqual(creates, []);
  await plugin.insertQuickTimeToToday("start");
  assert.deepEqual(creates, []);
  assert.match(env.leaf.view.editor.getValue(), /10 17/);

  // B3: duplicate same-date diaries block creation/write with conflict notice and unify loadAllEnrichedDays
  note("日记/2026/12/2026-12-13.md", diary([], ["10 00.15标准路径"]));
  await plugin.openTodayDiary();
  assert.ok(notices.some((msg) => /发现多份同日期日记/.test(msg)));
  const enriched = await plugin.loadAllEnrichedDays();
  const todayDays = enriched.filter((d) => d.date === TODAY);
  assert.equal(todayDays.length, 1);
  assert.equal(todayDays[0].path, "日记/2026/12/2026-12-13.md");
  assert.ok(todayDays[0].warnings.some((w) => /发现多份同日期日记/.test(w.reason)));

  // B1: sibling _keep takeover skips automatic close and blocks recreating taken-over today diary
  records.delete(nonStdToday.path);
  records.delete("日记/2026/12/2026-12-13.md");
  note("日记/2026/12/2026-12-13_KEEP.md", diary(["- [ ] 人工接管"]));
  await plugin.openTodayDiary();
  assert.deepEqual(creates, []);
  assert.ok(notices.some((msg) => /_keep 人工接管/.test(msg)));

  // B1: diaryFolder pointed at 自由笔记/ or Notes/ skips auto-close and auto-create
  plugin.settings.diaryFolder = "自由笔记";
  const freeNote = note("自由笔记/2026-12-12.md", diary(["- [ ] 自由区待办"]));
  const closeRes = await plugin.closeHistory(at(10, 17), 30);
  assert.equal(closeRes.changed, 0);
  assert.match(records.get(freeNote.path).content, /- \[ \] 自由区待办/);
  await plugin.openTodayDiary();
  assert.deepEqual(creates, []);

  // B5: diary refresh skips dictionary view, while saveSettings still refreshes it
  let dictRenders = 0;
  let dayRenders = 0;
  statsLeaves.push(
    { view: { mode: "dict", render: () => { dictRenders++; } } },
    { view: { mode: "day", render: () => { dayRenders++; } } }
  );
  plugin.scheduleViewRefresh({ source: "diary" });
  for (const [id, timer] of [...timers]) {
    if (timer.delay === 300) {
      timers.delete(id);
      timer.callback();
    }
  }
  assert.equal(dictRenders, 0);
  assert.equal(dayRenders, 1);
  await plugin.saveSettings();
  for (const [id, timer] of [...timers]) {
    if (timer.delay === 300) {
      timers.delete(id);
      timer.callback();
    }
  }
  assert.equal(dictRenders, 1);
  assert.equal(dayRenders, 2);
});

test("V2.1 B2/B3/B4: 可能箱/ is excluded from diary discovery, stats, carryover, conflict detection, auto-close, while manual Shift+Enter and legacy data.json stay compatible", async (t) => {
  // Path protection checks using real exported isProtectedFreeZonePath
  assert.equal(isProtectedFreeZonePath("可能箱/愿望与点子清单.md"), true);
  assert.equal(isProtectedFreeZonePath("可能箱/2026-12-13.md"), true);
  assert.equal(isProtectedFreeZonePath("日记/可能箱/2026-12-13.md"), true);
  assert.equal(isProtectedFreeZonePath("日记/2026/12/2026-12-13.md"), false);

  // Case 1 (B2): 可能箱 nested inside diaryFolder with NEWER date (with tasks) must not leak into stats or carryover
  const env1 = await mockJournal(t, true);
  const realPrev1 = env1.note("日记/2026/12/2026-12-11.md", diary(["- [ ] 真正未完成待办"], ["09 00.30写论文"]));
  const maybeWithTasks = env1.note(
    "日记/可能箱/2026-12-12.md",
    diary(["- [ ] 可能箱假待办"], ["10 00.45可能箱假事件"])
  );
  const beforeMaybe1 = env1.records.get(maybeWithTasks.path).content;

  const days1 = await env1.plugin.loadAllEnrichedDays();
  assert.deepEqual(days1.map((d) => d.date), ["2026-12-11"]);
  assert.equal(JSON.stringify(days1).includes("可能箱假事件"), false);

  await env1.plugin.openTodayDiary();
  const createdToday1 = env1.leaf.view.file;
  assert.equal(createdToday1.path, "日记/2026/12/2026-12-13.md");
  const todayContent1 = env1.records.get(createdToday1.path).content;
  assert.match(todayContent1, /- \[ \] 真正未完成待办/);
  assert.doesNotMatch(todayContent1, /可能箱假待办/);
  assert.equal(env1.records.get(maybeWithTasks.path).content, beforeMaybe1);
  assert.match(env1.records.get(realPrev1.path).content, /- \[-\] 真正未完成待办/);

  // Case 2 (B2 & B4): 可能箱 nested inside diaryFolder with NEWER date (NO tasks) must not leak into stats or block carryover
  const env2 = await mockJournal(t, true);
  env2.note("日记/2026/12/2026-12-11.md", diary(["- [ ] 断更顺延待办"]));
  const maybeNoTasks = env2.note("日记/可能箱/2026-12-12.md", "# 以后想做的事\n- 学插画\n");
  const beforeMaybe2 = env2.records.get(maybeNoTasks.path).content;

  const days2 = await env2.plugin.loadAllEnrichedDays();
  assert.deepEqual(days2.map((d) => d.date), ["2026-12-11"]);

  await env2.plugin.openTodayDiary();
  const createdToday2 = env2.leaf.view.file;
  assert.equal(createdToday2.path, "日记/2026/12/2026-12-13.md");
  assert.match(env2.records.get(createdToday2.path).content, /- \[ \] 断更顺延待办/);
  assert.equal(env2.records.get(maybeNoTasks.path).content, beforeMaybe2);

  // Case 3 (B3): 可能箱 same-date file alone does NOT block creating real today diary;
  // coexisting same-date 可能箱 file does NOT trigger conflict against real diary close / plan sync
  const env3 = await mockJournal(t, true);
  const maybeToday = env3.note("日记/可能箱/2026-12-13.md", diary(["- [ ] 可能箱今日假待办"]));
  const maybeYesterday = env3.note("日记/可能箱/2026-12-12.md", diary(["- [ ] 可能箱昨日假待办"]));
  const realYesterday = env3.note("日记/2026/12/2026-12-12.md", diary(["- [ ] 正式昨日待办"]));
  const beforeMaybeToday = env3.records.get(maybeToday.path).content;
  const beforeMaybeYesterday = env3.records.get(maybeYesterday.path).content;

  await env3.plugin.openTodayDiary();
  const createdToday3 = env3.leaf.view.file;
  assert.equal(createdToday3.path, "日记/2026/12/2026-12-13.md");
  assert.equal(env3.creates.includes("日记/2026/12/2026-12-13.md"), true);
  assert.match(env3.records.get(realYesterday.path).content, /- \[-\] 正式昨日待办/);
  assert.equal(env3.records.get(maybeToday.path).content, beforeMaybeToday);
  assert.equal(env3.records.get(maybeYesterday.path).content, beforeMaybeYesterday);

  // Manual plan sync on real today diary works cleanly despite coexisting 可能箱/2026-12-13.md
  env3.records.get(createdToday3.path).content = diary([], ["14 "]);
  env3.plugin.cancelPlanSync();
  await env3.leaf.openFile(createdToday3);
  env3.app.workspace.setActiveLeaf(env3.leaf);
  env3.leaf.view.editor.replaceRange("- [ ] 拿快递1430\n", { line: 1, ch: 0 }, { line: 1, ch: 0 });
  env3.leaf.view.editor.setCursor({ line: 0, ch: 0 });
  await env3.plugin.syncOpenPlans(env3.plugin._watchedDiary);
  assert.match(env3.leaf.view.editor.getValue(), /14 拿快递30/);
  assert.equal(env3.records.get(maybeToday.path).content, beforeMaybeToday);

  // Manual Shift+Enter body timestamp command remains allowed inside 可能箱/
  const maybeIdea = env3.note("日记/可能箱/想法.md", "# 愿望清单\n随便写点想法");
  await env3.leaf.openFile(maybeIdea);
  env3.app.workspace.setActiveLeaf(env3.leaf);
  env3.leaf.view.editor.setCursor({ line: 1, ch: 6 });
  env3.registeredCommands.get("insert-timestamp-line").editorCallback(env3.leaf.view.editor);
  assert.match(env3.leaf.view.editor.getValue(), /随便写点想法\n1017/);

  // Case 4 (Final Review B2): real 5000ms late-history close fires when formal yesterday arrives after sweep while same-date 可能箱exists
  const lateTimers = new Map();
  let lateTimerId = 0;
  const envLate = await mockJournal(t, true, {
    setTimeout(callback, delay) {
      lateTimers.set(++lateTimerId, { callback, delay });
      return lateTimerId;
    },
    clearTimeout(id) { lateTimers.delete(id); },
  });
  const maybeLate = envLate.note("日记/可能箱/2026-12-12.md", diary(["- [ ] 可能箱迟到对照"]));
  const beforeMaybeLate = envLate.records.get(maybeLate.path).content;
  await envLate.plugin.openTodayDiary(); // completes initial sweepHistory for TODAY
  assert.equal(envLate.writes.length, 0);
  const arrivedYesterday = envLate.note("日记/2026/12/2026-12-12.md", diary(["- [ ] 迟到正式昨日待办"]));
  envLate.vaultEvents.get("create")?.(arrivedYesterday);
  for (const [id, timer] of [...lateTimers]) {
    if (timer.delay === 5000) {
      lateTimers.delete(id);
      timer.callback();
    }
  }
  await envLate.plugin._diaryQueue;
  assert.deepEqual(envLate.writes, [arrivedYesterday.path]);
  assert.match(envLate.records.get(arrivedYesterday.path).content, /- \[-\] 迟到正式昨日待办/);
  assert.equal(envLate.records.get(maybeLate.path).content, beforeMaybeLate);

  // Case 5 (Final Review B1): moving duplicate diary into 可能箱/ resolves conflict and resumes late close + watchDiary plan sync
  const conflictTimers = new Map();
  let conflictTimerId = 0;
  const envConflict = await mockJournal(t, true, {
    setTimeout(callback, delay) {
      conflictTimers.set(++conflictTimerId, { callback, delay });
      return conflictTimerId;
    },
    clearTimeout(id) { conflictTimers.delete(id); },
  });
  const dupYesterday = envConflict.note("日记/2026-12-12.md", diary(["- [ ] 重复昨日待办"]));
  const realConflictYesterday = envConflict.note("日记/2026/12/2026-12-12.md", diary(["- [ ] 冲突后应补查待办"]));
  const dupToday = envConflict.note("日记/2026-12-13.md", diary([], ["14 "]));
  const realConflictToday = envConflict.note("日记/2026/12/2026-12-13.md", diary([], ["14 "]));
  await envConflict.plugin.sweepHistory(at(10, 17));
  assert.equal(envConflict.writes.length, 0);
  assert.match(envConflict.records.get(realConflictYesterday.path).content, /- \[ \] 冲突后应补查待办/);

  // Open real today while conflict exists -> watchDiary refuses
  await envConflict.leaf.openFile(realConflictToday);
  envConflict.app.workspace.setActiveLeaf(envConflict.leaf);
  assert.equal(envConflict.plugin._watchedDiary, null);

  // Move duplicate yesterday into 可能箱/ -> triggers late close on remaining formal yesterday
  const dupYContent = envConflict.records.get(dupYesterday.path).content;
  envConflict.records.delete(dupYesterday.path);
  const movedYesterday = envConflict.note("日记/可能箱/2026-12-12.md", dupYContent);
  envConflict.vaultEvents.get("rename")?.(movedYesterday, dupYesterday.path);
  for (const [id, timer] of [...conflictTimers]) {
    if (timer.delay === 5000) {
      conflictTimers.delete(id);
      timer.callback();
    }
  }
  await envConflict.plugin._diaryQueue;
  assert.deepEqual(envConflict.writes, [realConflictYesterday.path]);
  assert.match(envConflict.records.get(realConflictYesterday.path).content, /- \[-\] 冲突后应补查待办/);
  assert.equal(envConflict.records.get(movedYesterday.path).content, dupYContent);

  // Move duplicate today into 可能箱/ -> restores watchDiary on open formal today and enables plan sync
  const dupTContent = envConflict.records.get(dupToday.path).content;
  envConflict.records.delete(dupToday.path);
  const movedToday = envConflict.note("日记/可能箱/2026-12-13.md", dupTContent);
  envConflict.vaultEvents.get("rename")?.(movedToday, dupToday.path);
  assert.equal(envConflict.plugin._watchedDiary?.path, realConflictToday.path);
  envConflict.leaf.view.editor.replaceRange("- [ ] 恢复同步1430\n", { line: 1, ch: 0 }, { line: 1, ch: 0 });
  envConflict.leaf.view.editor.setCursor({ line: 0, ch: 0 });
  await envConflict.plugin.syncOpenPlans(envConflict.plugin._watchedDiary);
  assert.match(envConflict.leaf.view.editor.getValue(), /14 恢复同步30/);
  assert.equal(envConflict.records.get(movedToday.path).content, dupTContent);

  // Case 6 (Final Review B3): legacy data.json containing obsolete bridgePath loads cleanly BEFORE initial onload + onLayoutReady
  const env4 = await mockJournal(t, false, undefined, {
    initialData: {
      diaryFolder: "日记",
      bridgePath: "_bridge/gtd-next.json",
      hourlyReminder: false,
    },
  });
  for (const cb of env4.layoutReadyCallbacks) cb();
  assert.equal(env4.plugin.settings.diaryFolder, "日记");
  assert.equal(env4.plugin.settings.hourlyReminder, false);
  assert.ok(env4.registeredCommands.has("open-today-diary"));
  assert.ok(env4.registeredCommands.has("insert-timestamp-line"));
  assert.equal(classifyEventTitle("待办整理", null, TEST_CATEGORIES).id, "core");

  // Case 7 (Final Review A2): cross-midnight sleep natural-day recordedMinutes aligns timeline title & donut (30m + 450m)
  const crossSleep = enrichDaysWithCategories(
    parseMultiDayLogs([
      { date: "2026-12-11", content: diary([], ["23 30睡觉"]) },
      { date: "2026-12-12", content: diary([], ["07 .30睡觉"]) },
    ]),
    DEFAULT_CATEGORIES
  );
  assert.equal(buildCoverageDonut([crossSleep[0]]).recordedMinutes, 30);
  assert.equal(buildCoverageDonut([crossSleep[1]]).recordedMinutes, 450);
});

test("Re-Review A-1/A-2/B-1/B-5: completed actual reservation, cross-midnight same-hour delta, conflict write guard, and cancelled refresh kind reset", async (t) => {
  // A-1: completed first task's actual does not swallow a second open task edited to a new slot
  const beforeEdit = diary(["- [x] 喝水1410", "- [ ] 喝水1440"], ["14 12喝水10  .15  喝水40"]);
  const snap = planSnapshot(beforeEdit, TODAY);
  const editedSecond = beforeEdit.replace("喝水1440", "喝水1445");
  const sync1 = reconcilePlans(editedSecond, TODAY, snap);
  assert.match(sync1.content, /\n14 12喝水10  \.15 +喝水45\n/);
  assert.doesNotMatch(sync1.content, /喝水40/);
  assert.equal(reconcilePlans(sync1.content, TODAY, sync1.next).edits.length, 0);
  const rebuilt = planSnapshot(sync1.content, TODAY);
  assert.equal(reconcilePlans(sync1.content, TODAY, rebuilt).edits.length, 0);

  // A-2: cross-midnight inherited start with complete same-hour plan on 00 hour line yields -40
  const midnightDays = parseMultiDayLogs([
    { date: "2026-12-12", content: diary([], ["23 50.59准备"]) },
    { date: "2026-12-13", content: diary([], ["00 .10读书00.50"]) },
  ]);
  assert.equal(midnightDays[1].events[0].title, "读书");
  assert.equal(midnightDays[1].events[0].crossDay, true);
  assert.equal(midnightDays[1].events[0].planEndDelta, -40);

  // B-1 & B-5: conflict guard blocks historic close & plan sync; cancelled all-refresh resets pending kind
  const timers = new Map();
  let nextId = 0;
  const env = await mockJournal(t, true, {
    setTimeout(callback, delay) {
      timers.set(++nextId, { callback, delay });
      return nextId;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  const { plugin, note, records, leaf, app, statsLeaves, writes } = env;

  const y1 = note("日记/2026-12-12.md", diary(["- [ ] 冲突旧日记A"]));
  const y2 = note("日记/2026/12/2026-12-12.md", diary(["- [ ] 冲突旧日记B"]));
  const okDay = note("日记/2026/12/2026-12-11.md", diary(["- [ ] 正常旧日记"]));
  const closeRes = await plugin.closeHistory(at(10, 17), 30);
  assert.equal(closeRes.changed, 1);
  assert.deepEqual(writes, [okDay.path]);
  assert.match(records.get(y1.path).content, /- \[ \] 冲突旧日记A/);
  assert.match(records.get(y2.path).content, /- \[ \] 冲突旧日记B/);
  assert.match(records.get(okDay.path).content, /- \[-\] 正常旧日记/);

  // B-1: switching diaryFolder prevents watched old diary from being mutated by syncOpenPlans
  const oldToday = note("日记/2026/12/2026-12-13.md", diary(["- [ ] 写字1200"], ["12"]));
  await leaf.openFile(oldToday);
  app.workspace.setActiveLeaf(leaf);
  const watchedBeforeSwitch = plugin._watchedDiary;
  plugin.settings.diaryFolder = "新日记目录";
  await plugin.syncOpenPlans(watchedBeforeSwitch);
  assert.equal(leaf.view.editor.changes.length, 0);

  // B-5: saveSettings queues 'all' -> immediate cancelScheduledViewRefresh clears kind -> diary change skips dict
  let dictRenders = 0;
  statsLeaves.push({ view: { mode: "dict", render: () => { dictRenders++; } } });
  await plugin.saveSettings();
  plugin.cancelScheduledViewRefresh();
  plugin.scheduleViewRefresh({ source: "diary" });
  for (const [id, timer] of [...timers]) {
    if (timer.delay === 300) {
      timers.delete(id);
      timer.callback();
    }
  }
  assert.equal(dictRenders, 0);
});

test("33. Bare timestamp & invalid minute warning messages stay human-readable", () => {
  const bareStart = parseEventToken("02", 0);
  assert.equal(bareStart.kind, "warning");
  assert.equal(bareStart.reason, "空时间戳，缺少事项名称");

  const bareRange = parseEventToken("02.15", 0);
  assert.equal(bareRange.kind, "warning");
  assert.equal(bareRange.reason, "空时间段，缺少事项名称");

  const badMin = parseEventToken("65睡觉", 0);
  assert.equal(badMin.kind, "warning");
  assert.equal(badMin.reason, "时间戳格式有误（分钟须为 00–59）");

  const missingPrefix = parseEventToken("喝水", 0);
  assert.equal(missingPrefix.kind, "warning");
  assert.equal(missingPrefix.reason, "缺少时间戳前缀");

  // Bare `02` still feeds latestTimelineMin in multi-day parsing while showing the clear reason
  const [day] = parseMultiDayLogs([
    { date: "2026-12-10", content: "---\ndate: '2026-12-10'\n---\n## 时间轴\n00 02\n---" },
  ]);
  assert.equal(day.warnings.length, 1);
  assert.equal(day.warnings[0].reason, "空时间戳，缺少事项名称");
  assert.equal(day.latestTimelineMin, 2);
});

test("34. URI handler journal-today opens today diary and built-in OS reminder is removed", async (t) => {
  const { Plugin } = loadPluginRuntime();
  const handlers = new Map();
  let openedToday = 0;
  const fakeApp = {
    vault: { on: () => ({}) },
    workspace: { on: () => ({}), onLayoutReady() {} },
  };
  const plugin = new Plugin(fakeApp);
  plugin.registerObsidianProtocolHandler = (action, cb) => handlers.set(action, cb);
  plugin.openTodayDiary = async () => { openedToday++; };
  await plugin.onload();
  t.after(() => plugin.onunload());

  assert.equal(handlers.has("journal-today"), true);
  handlers.get("journal-today")({});
  assert.equal(openedToday, 1);
  assert.equal(plugin._reminder, undefined);
  assert.equal(plugin.showJournalReminder, undefined);
});

test("36. Month index day axis shares timeline gutter & line styling without affecting ordinary notes", async (t) => {
  const { plugin } = await mockJournal(t);
  const decorate = (content) => {
    let offset = 0;
    const lines = content.split("\n").map((text, index) => {
      const line = { text, number: index + 1, from: offset, to: offset + text.length };
      offset = line.to + 1;
      return line;
    });
    const doc = {
      lines: lines.length,
      length: content.length,
      line: (number) => lines[number - 1],
      lineAt: (pos) => lines.find((line) => pos >= line.from && pos <= line.to),
    };
    return new plugin.editorExtension({
      state: { doc },
      visibleRanges: [{ from: 0, to: content.length }],
    }).decorations;
  };

  const monthDoc = [
    "---",
    "date: '2026-12-01'",
    "tags:",
    "- 月索引",
    "---",
    "",
    "01 ",
    "02 体检0930",
    "31 跨年",
  ].join("\n");
  const decos = decorate(monthDoc);
  assert.deepEqual(
    decos.filter((r) => r.decoration.class === "tj-hour-gutter").map((r) => monthDoc.slice(r.from, r.to)),
    ["01", "02", "31"]
  );
  assert.equal(decos.filter((r) => r.decoration.class === "tj-timeline-line").length, 3);

  const ordinary = "---\ntags:\n- 随笔\n---\n01 第一条\n02 第二条";
  const ordDecos = decorate(ordinary);
  assert.equal(ordDecos.filter((r) => r.decoration.class === "tj-hour-gutter").length, 0);
  assert.equal(ordDecos.filter((r) => r.decoration.class === "tj-timeline-line").length, 0);
});

test("37. Plan auto-sync sorts by minute ascending and quick time insert lands before trailing plans", () => {
  // Bug 1: reverse-ordered todos sync in ascending minute order, including incremental additions
  const initial = diary(["- [ ] A事件0830", "- [ ] B事件0800"], ["08 "]);
  const firstSync = reconcilePlans(initial, TODAY);
  assert.match(firstSync.content, /\n08 B事件00  A事件30\n/);
  assert.equal(reconcilePlans(firstSync.content, TODAY, firstSync.next).edits.length, 0);

  const addedEarly = firstSync.content.replace("- [ ] B事件0800", "- [ ] B事件0800\n- [ ] C事件0815");
  const secondSync = reconcilePlans(addedEarly, TODAY, firstSync.next);
  assert.match(secondSync.content, /\n08 B事件00  C事件15  A事件30\n/);

  // Existing out-of-order plans on a line are also normalized to ascending minute order
  const legacyUnsorted = diary(["- [ ] A事件0830", "- [ ] B事件0800"], ["08 A事件30  B事件00"]);
  const fixedOrder = reconcilePlans(legacyUnsorted, TODAY, planSnapshot(legacyUnsorted, TODAY));
  assert.match(fixedOrder.content, /\n08 B事件00  A事件30\n/);

  // Bug 2: quick end/start inserts between actual zone and trailing plan-only zone
  const mixed = diary([], ["08 .05起床  起床喝药30  早餐45"]);
  const insEnd = applyQuickTimeInsert(mixed, at(8, 21), "end");
  assert.match(insEnd.content, /\n08 \.05起床  \.21  起床喝药30  早餐45\n/);
  assert.equal(insEnd.content.split("\n")[insEnd.cursorLine].slice(0, insEnd.cursorCh), "08 .05起床  .21");

  // Bare start followed by quick end joins cleanly into mm.mm before trailing plans
  const bareWithPlans = diary([], ["08 10  起床喝药30  早餐45"]);
  const joined = applyQuickTimeInsert(bareWithPlans, at(8, 21), "end");
  assert.match(joined.content, /\n08 10\.21  起床喝药30  早餐45\n/);
  assert.equal(joined.content.split("\n")[joined.cursorLine].slice(0, joined.cursorCh), "08 10.21");

  // Quick insert on a plan-only-only line places timestamp before all plans
  const plansOnly = diary([], ["08 起床喝药30  早餐45"]);
  const startBefore = applyQuickTimeInsert(plansOnly, at(8, 5), "start");
  assert.match(startBefore.content, /\n08 05  起床喝药30  早餐45\n/);
  assert.equal(startBefore.content.split("\n")[startBefore.cursorLine].slice(0, startBefore.cursorCh), "08 05");
});

test("38. Sleep uses 睡觉~睡觉 (same-day + cross-day + nap separation), 起床 is life event, and props split night/nap", async (t) => {
  const docs = [
    {
      date: "2026-12-10",
      content: [
        "---",
        "date: '2026-12-10'",
        "夜间睡眠: 6h30m",
        "小睡: 30m",
        "状态: 平稳",
        "---",
        "## 0800 A 今日待办",
        "00 30睡觉",
        "07 .30睡觉  .45起床",
        "13 30睡觉",
        "14 .15睡觉",
        "",
        "---",
      ].join("\n"),
    },
    {
      date: "2026-12-11",
      content: [
        "---",
        "date: '2026-12-11'",
        "夜间睡眠: 7h",
        "小睡: ",
        "---",
        "## 0800 B 今日待办",
        "13 30.55睡觉",
        "",
        "---",
      ].join("\n"),
    },
    {
      date: "2026-12-12",
      content: [
        "---",
        "date: '2026-12-12'",
        "实睡: 8h",
        "---",
        "## 0800 A 今日待办",
        "23 30睡觉",
        "",
        "---",
      ].join("\n"),
    },
    {
      date: "2026-12-13",
      content: [
        "---",
        "date: '2026-12-13'",
        "夜间睡眠: 7h30m",
        "小睡: 45m",
        "---",
        "## 0800 B 今日待办",
        "07 .30睡觉  .45起床",
        "",
        "---",
      ].join("\n"),
    },
  ];
  const parsed = enrichDaysWithCategories(parseMultiDayLogs(docs), TEST_CATEGORIES);
  assert.equal(parsed[0].inBedSleepMin, 420);
  assert.equal(parsed[0].bedTimeMin, 30);
  assert.equal(parsed[0].wakeTimeMin, 450);
  assert.equal(parsed[0].nightSleepMin, 390);
  assert.equal(parsed[0].napSleepMin, 30);
  assert.equal(parsed[0].wearableSleepMin, 420); // merged night + nap
  assert.equal(parsed[0].sleepDiffMin, 30); // inBed (420) - nightSleep (390), unaffected by nap
  const wakeEv = parsed[0].events.find((e) => e.title === "起床");
  assert.equal(wakeEv.durationMin, 15);
  assert.equal(wakeEv.categoryId, "life");
  assert.equal(wakeEv.isSleepInBed, false);
  const napEv = parsed[0].events.find((e) => e.startMinOfDay === 13 * 60 + 30);
  assert.equal(napEv.durationMin, 45);
  assert.equal(napEv.categoryId, "sleep");
  assert.equal(napEv.isSleepInBed, false);

  // Day 2: afternoon-only short sleep does NOT pollute nocturnal bed/wake/inBed
  assert.equal(parsed[1].inBedSleepMin, null);
  assert.equal(parsed[1].bedTimeMin, null);
  assert.equal(parsed[1].wakeTimeMin, null);
  assert.equal(parsed[1].nightSleepMin, 420);
  assert.equal(parsed[1].wearableSleepMin, 420);

  // Day 3: legacy `实睡` property remains backward-compatible
  assert.equal(parsed[2].nightSleepMin, 480);
  assert.equal(parsed[2].wearableSleepMin, 480);

  // Day 4: cross-day 睡觉~睡觉 works and 起床is independent
  assert.equal(parsed[3].inBedSleepMin, 480);
  assert.equal(parsed[3].bedTimeMin, 23 * 60 + 30);
  assert.equal(parsed[3].wakeTimeMin, 450);
  assert.equal(parsed[3].nightSleepMin, 450);
  assert.equal(parsed[3].napSleepMin, 45);
  assert.equal(parsed[3].wearableSleepMin, 495);
  assert.equal(parsed[3].sleepDiffMin, 30);

  // Weekly sleep markdown uses 入睡| 醒来and merges night + nap into 实睡& mean
  const week = [...parsed, ...Array.from({ length: 3 }, (_, i) => ({ date: "2026-12-" + (14 + i) }))];
  const tracking = buildWeekTracking(week, "2026-12-13");
  assert.equal(tracking.means.wearableSleepMin, Math.round((420 + 420 + 480 + 495) / 4));
  const md = buildWeeklySleepMarkdown(tracking);
  assert.match(md, /^\| 日期 \| 入睡 \| 醒来 \| 实睡 \| 在床 \| 差值 \|/);

  // New diary creation template drops 入睡/起床 and uses 夜间睡眠/小睡
  const { plugin, records } = await mockJournal(t);
  await plugin.openTodayDiary();
  const created = records.get("日记/2026/12/2026-12-13.md").content;
  assert.match(created, /^夜间睡眠: $/m);
  assert.match(created, /^小睡: $/m);
  assert.doesNotMatch(created, /^入睡:/m);
  assert.doesNotMatch(created, /^起床:/m);
  assert.doesNotMatch(created, /^实睡:/m);
});

test("39. Mood property writer (set/toggle/guard) and inline body timestamp CSS stay clean", async (t) => {
  const base = "---\ndate: '2026-12-13'\n状态: \n---\n## 0800 A 今日待办\n";
  const setMood = applyFrontmatterProperty(base, "状态", "平稳");
  assert.equal(setMood.blocked, false);
  assert.match(setMood.content, /^状态: 平稳$/m);

  const clearMood = applyFrontmatterProperty(setMood.content, "状态", "");
  assert.match(clearMood.content, /^状态: $/m);

  const missingKey = applyFrontmatterProperty("---\ndate: '2026-12-13'\n---\n正文", "状态", "愉悦");
  assert.match(missingKey.content, /^状态: 愉悦\n---/m);

  const unclosed = applyFrontmatterProperty("---\ndate: '2026-12-13'\n状态: \n", "状态", "平稳");
  assert.equal(unclosed.blocked, true);

  // Plugin setDiaryMood writes directly into today's diary frontmatter and reports missing history
  const { plugin, records, notices } = await mockJournal(t);
  assert.equal(await plugin.setDiaryMood(TODAY, "和谐", { skipViewRefresh: true }), true);
  assert.match(records.get("日记/2026/12/2026-12-13.md").content, /^状态: 和谐/m);
  assert.equal(await plugin.setDiaryMood(TODAY, "", { skipViewRefresh: true }), true);
  assert.match(records.get("日记/2026/12/2026-12-13.md").content, /^状态: $/m);
  assert.equal(await plugin.setDiaryMood("2026-12-01", "平稳", { skipViewRefresh: true }), false);
  assert.ok(notices.some((msg) => msg.includes("尚无日记")));

  // Body timestamp CSS has no hanging indent or trailing gap
  const css = fs.readFileSync(path.join(ROOT, "src", "plugin", "styles.css"), "utf8");
  assert.doesNotMatch(css, /\.tj-body-stamp-line\s*\{/);
  const stampBlock = /\.tj-body-stamp\s*\{[^}]*\}/.exec(css)?.[0] || "";
  assert.doesNotMatch(stampBlock, /min-width|margin-right|inline-block|text-indent/);
});

test("40. Review regressions: unclosed sleep does not leak to 起床 nocturnal tier priority, legacy mixed-row self-heal, YAML & race guards", async (t) => {
  // #2: unclosed 睡觉 must NOT allow next-day 起床to inherit older 23:20 anchor as 490m life event
  const legacyWake = enrichDaysWithCategories(
    parseMultiDayLogs([
      { date: "2026-12-11", content: diary([], ["23 00.20看书  30睡觉"]) },
      { date: "2026-12-12", content: diary([], ["07 .30起床 .45洗漱"]) },
    ]),
    DEFAULT_CATEGORIES
  );
  assert.equal(legacyWake[1].inBedSleepMin, null);
  assert.equal(legacyWake[1].warnings.length, 1);
  assert.equal(legacyWake[1].events[0].title, "起床");
  assert.equal(legacyWake[1].events[0].durationMin, 0);
  assert.equal(legacyWake[1].events[1].title, "洗漱");
  assert.equal(legacyWake[1].events[1].durationMin, 15);

  // #5: morning 15m nap must not become primary nocturnal sleep; overnight 2.5h beats 3.5h afternoon nap
  const napChecks = parseMultiDayLogs([
    {
      date: "2026-12-10",
      content: "---\n夜间睡眠: 7h\n---\n## 0800 A 今日待办\n09 10.25睡觉\n\n---",
    },
    {
      date: "2026-12-11",
      content: "---\n夜间睡眠: 2h\n---\n## 0800 B 今日待办\n23 50睡觉\n\n---",
    },
    {
      date: "2026-12-12",
      content: "---\n夜间睡眠: 2h15m\n小睡  3h\n---\n## 0800 A 今日待办\n02 .20睡觉\n13 00睡觉\n16 .30睡觉\n\n---",
    },
  ]);
  assert.equal(napChecks[0].inBedSleepMin, null);
  assert.equal(napChecks[0].sleepDiffMin, null);
  assert.equal(napChecks[2].inBedSleepMin, 150); // 23:50-02:20 overnight wins over 13:00-16:30 nap
  assert.equal(napChecks[2].bedTimeMin, 23 * 60 + 50);
  assert.equal(napChecks[2].wakeTimeMin, 2 * 60 + 20);
  assert.equal(napChecks[2].sleepDiffMin, 15);

  // #4: legacy mixed row `08 喝药30  早餐45  10` self-heals on quick end and on plan sync
  const mixedLegacy = diary(["- [ ] 喝药0830", "- [ ] 早餐0845"], ["08 喝药30  早餐45  10"]);
  const healedEnd = applyQuickTimeInsert(mixedLegacy, at(8, 21), "end");
  assert.match(healedEnd.content, /\n08 10\.21  喝药30  早餐45\n/);
  const syncedMixed = reconcilePlans(mixedLegacy, TODAY, planSnapshot(mixedLegacy, TODAY));
  assert.match(syncedMixed.content, /\n08 10  喝药30  早餐45\n/);

  // #3: YAML guard rejects list/multiline/duplicate/unclosed-into-timeline frontmatter and preserves inline comment
  assert.equal(applyFrontmatterProperty("---\n状态:\n  - 平稳\n---\n", "状态", "疲乏").blocked, true);
  assert.equal(applyFrontmatterProperty("---\n状态: 平稳\n状态: 困倦\n---\n", "状态", "疲乏").blocked, true);
  assert.equal(applyFrontmatterProperty("---\ndate: '2026-12-13'\n## 0800 A 今日待办\n08 \n\n---\n", "状态", "疲乏").blocked, true);
  const commented = applyFrontmatterProperty("---\n状态: 平稳 # 备注\n---\n", "状态", "疲乏");
  assert.equal(commented.blocked, false);
  assert.match(commented.content, /^状态: 疲乏 # 备注/m);

  // #1: midnight rollover while queued does not create or edit next day's diary
  const env = await mockJournal(t);
  let fakeNow = new Date(2026, 11, 13, 23, 59);
  env.plugin.now = () => fakeNow;
  env.note("日记/2026/12/2026-12-13.md", "---\ndate: '2026-12-13'\n状态: \n---\n## 0800 A 今日待办\n");
  let releaseQueue;
  const blocker = new Promise((r) => { releaseQueue = r; });
  env.plugin.runDiaryAction(() => blocker);
  const moodPromise = env.plugin.setDiaryMood("2026-12-13", "平稳", { skipViewRefresh: true });
  fakeNow = new Date(2026, 11, 14, 0, 1);
  releaseQueue();
  assert.equal(await moodPromise, true);
  assert.equal(env.records.has("日记/2026/12/2026-12-14.md"), false);
  assert.match(env.records.get("日记/2026/12/2026-12-13.md").content, /^状态: 平稳$/m);
});

function timelineDecorations(plugin, content) {
  let offset = 0;
  const lines = content.split("\n").map((text, index) => {
    const line = { text, number: index + 1, from: offset, to: offset + text.length };
    offset = line.to + 1;
    return line;
  });
  const doc = {
    lines: lines.length,
    length: content.length,
    line: (n) => lines[n - 1],
    lineAt: (p) => lines.find((l) => p >= l.from && p <= l.to),
  };
  return new plugin.editorExtension({
    state: { doc },
    visibleRanges: [{ from: 0, to: content.length }],
  }).decorations;
}

test("41. Dictionary classification uses exact match only so `起床喝药` stays unclassified until explicitly added", async (t) => {
  const cls = classifyEventTitle("起床喝药", null, TEST_CATEGORIES, false);
  assert.equal(cls.classified, false);
  assert.equal(cls.id, "unclassified");

  // Editor marks `起床喝药` as unclassified (not bold classified), while `喝药` and `起床` remain classified
  const { plugin } = await mockJournal(t, false, undefined, { initialData: { categories: TEST_CATEGORIES } });
  const content = diary([], ["08 .05起床 .36起床喝药  .40喝药"]);
  const decos = timelineDecorations(plugin, content);
  const classifiedTitles = decos
    .filter((r) => r.decoration.class === "tj-title-classified")
    .map((r) => content.slice(r.from, r.to));
  const unclassifiedTitles = decos
    .filter((r) => r.decoration.class === "tj-title-unclassified")
    .map((r) => content.slice(r.from, r.to));
  assert.deepEqual(classifiedTitles, ["起床", "喝药"]);
  assert.deepEqual(unclassifiedTitles, ["起床喝药"]);

  // Once explicitly added to dictionary, it becomes classified
  const updated = addKeywordPermanently(TEST_CATEGORIES, "life", "起床喝药");
  assert.equal(classifyEventTitle("起床喝药", null, updated, false).classified, true);
});

test("主事项按首个冒号切分，行内标签优先，规划时间保留数字子事项", () => {
  for (const sep of [":", "："]) {
    for (const sub of ["画图", "画图:初稿：修改", ""]) {
      const title = "科研" + sep + sub;
      assert.equal(classifyEventTitle(title, null, TEST_CATEGORIES).id, "core");
    }
    assert.equal(extractMainTitle(sep + "科研:画图"), sep + "科研:画图");
    assert.equal(parseEventToken("12看剧" + sep + "01", 12).title, "看剧" + sep + "01");
    assert.equal(splitTaskPlan("看剧" + sep + "1200").plan, null);
    assert.equal(splitTaskPlan("科研" + sep + "画图1200").plan.start, 720);
  }
  const tagged = parseEventToken("12科研：画图30#生活起居", 12);
  assert.equal(tagged.title, "科研：画图");
  assert.equal(tagged.planStartMin, 30);
  assert.equal(classifyEventTitle(tagged.title, tagged.inlineCategory, TEST_CATEGORIES).name, "生活起居");
  assert.equal(parseEventToken("12科研：画图.40", 12).planEndMin, 40);
  const plain = tokenizeHourLineWithSpans("12 12科研").tokens[0];
  assert.deepEqual(plain.mainTitleSpan, plain.titleSpan);
});

test("带子事项的睡眠跨日配对，同小时快捷结束保留原题", () => {
  const days = parseMultiDayLogs([
    { date: "2026-12-11", content: diary([], ["23 30睡觉：很困"]) },
    { date: "2026-12-12", content: diary([], ["07 .00睡觉：自然醒"]) },
  ]);
  assert.equal(days[1].inBedSleepMin, 450);
  const result = applyQuickTimeInsert(diary([], ["12 12科研：画图"]), new Date(2026, 11, 23, 12, 30), "end");
  assert.equal(result.content, diary([], ["12 12.30科研：画图"]));
});

test("待归类与本月排行合并主事项时长，偏差与明细保留子事项", () => {                                                                  
  const days = parseMultiDayLogs([{
    date: "2026-12-11",
    content: diary([], ["12 00.10修路由器：排查05  10.30修路由器:重启  30.45修路由器  45.55修路由器：买线#生活起居"]),
  }]);
  const summary = (cats) => aggregateRange(enrichDaysWithCategories(days, cats), cats);
  const before = summary(DEFAULT_CATEGORIES);
  assert.deepEqual(before.unclassifiedItems, [
    { title: "修路由器", count: 3, totalMinutes: 45, latestDate: "2026-12-11" },
  ]);
  assert.equal(before.planDeviations[0].title, "修路由器：排查");
  assert.deepEqual(
    days[0].events.map((e) => e.title),
    ["修路由器：排查", "修路由器:重启", "修路由器", "修路由器：买线"]
  );
  const after = summary(addKeywordPermanently(DEFAULT_CATEGORIES, "chores", before.unclassifiedItems[0].title));
  assert.deepEqual(after.unclassifiedItems, []);
  for (const events of [after.allEvents, after.topEvents]) {
    assert.deepEqual(
      events.map((e) => ({ title: e.title, categoryId: e.categoryId, minutes: e.minutes, count: e.count })),
      [
        { title: "修路由器", categoryId: "chores", minutes: 45, count: 3 },
        { title: "修路由器", categoryId: "life", minutes: 10, count: 1 },
      ]
    );
  }
});

test("编辑器和阅读视图只标记主事项，保留冒号、子事项与空格", async (t) => {
  const { plugin } = await mockJournal(t, false, undefined, { initialData: { categories: TEST_CATEGORIES } });
  const line = "12 12科研：画图30  35修路由器:重启";
  const content = diary([], [line]);
  const token = tokenizeHourLineWithSpans(line).tokens[0];
  assert.equal(line.slice(token.titleSpan.from, token.titleSpan.to), "科研：画图");
  const expected = [["tj-title-classified", "科研"], ["tj-title-unclassified", "修路由器"]];
  const editor = timelineDecorations(plugin, content)
    .filter(r => r.decoration.class?.startsWith("tj-title-"))
    .map(r => [r.decoration.class, content.slice(r.from, r.to)]);
  assert.deepEqual(editor, expected);
  const parts = [];
  const lineStart = content.split("\n").indexOf(line);
  plugin.postProcess({
    tagName: "P", textContent: line, empty() {}, addClass() {},
    createDiv: () => ({
      appendText: text => parts.push(["", text]),
      createSpan: ({ cls, text }) => parts.push([cls, text]),
    }),
  }, { getSectionInfo: () => ({ text: content, lineStart, lineEnd: lineStart }) });
  assert.deepEqual(parts.filter(([cls]) => cls.startsWith("tj-title-")), expected);
  assert.equal(parts.map(([, text]) => text).join(""), line);
});

test("42. Interpolated `int` timestamp spans prev-end to next-start, rejects all other placements, and shares numeric stamp styling", async (t) => {
  // Valid case 1: `.36起床喝药  int编程  52早餐` + subsequent close `.58`
  const [d1] = parseMultiDayLogs([{
    date: TODAY,
    content: diary([], ["08 .05起床 .36起床喝药  int编程  52早餐 .58"]),
  }]);
  assert.equal(d1.warnings.length, 0);
  assert.deepEqual(
    d1.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin]),
    [
      ["起床", "08:05", "08:05", 0],
      ["起床喝药", "08:05", "08:36", 31],
      ["编程", "08:36", "08:52", 16],
      ["早餐", "08:52", "08:58", 6],
    ]
  );

  // Valid case 2: explicit closed range after `int` + cross-hour `int`
  const [d2] = parseMultiDayLogs([{
    date: TODAY,
    content: diary([], ["08 00.36起床喝药  int编程", "09 15.40早餐"]),
  }]);
  assert.equal(d2.warnings.length, 0);
  assert.deepEqual(
    d2.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin]),
    [
      ["起床喝药", "08:00", "08:36", 36],
      ["编程", "08:36", "09:15", 39],
      ["早餐", "09:15", "09:40", 25],
    ]
  );

  // Illegal placements:
  // (a) No prior ended event; (b) bare `int`; (c) trailing `int` with no next event
  const [badStart] = parseMultiDayLogs([{ date: TODAY, content: diary([], ["08 int编程  52.58早餐"]) }]);
  assert.equal(badStart.warnings.length, 1);
  assert.deepEqual(badStart.events.map((e) => e.title), ["早餐"]);

  const [badBare] = parseMultiDayLogs([{ date: TODAY, content: diary([], ["08 00.36洗漱 int  52.58早餐"]) }]);
  assert.equal(badBare.warnings.length, 1);

  const [badTrail] = parseMultiDayLogs([{ date: TODAY, content: diary([], ["08 00.36洗漱 int编程"]) }]);
  assert.equal(badTrail.warnings.length, 1);
  assert.deepEqual(badTrail.events.map((e) => e.title), ["洗漱"]);

  // (d) Prior event is still open (no end time)
  const [badAfterOpen] = parseMultiDayLogs([{ date: TODAY, content: diary([], ["08 10写字 int编程  52.58早餐"]) }]);
  assert.ok(badAfterOpen.warnings.length >= 1);
  assert.deepEqual(badAfterOpen.events.map((e) => e.title), ["早餐"]);

  // (e) Next event has no explicit start time (`.52早餐`) -> invalid, and `.52早餐` does NOT inherit 08:36
  const [badNextDot] = parseMultiDayLogs([{ date: TODAY, content: diary([], ["08 00.36洗漱 int编程 .52早餐"]) }]);
  assert.equal(badNextDot.warnings.length, 1);
  assert.equal(badNextDot.events.find((e) => e.title === "编程"), undefined);
  assert.equal(badNextDot.events.find((e) => e.title === "早餐").durationMin, 0);

  // (f) Consecutive `int` tokens -> both invalid
  const [badDouble] = parseMultiDayLogs([{ date: TODAY, content: diary([], ["08 00.36洗漱 int编程 int阅读  52.58早餐"]) }]);
  assert.equal(badDouble.warnings.length, 2);
  assert.deepEqual(badDouble.events.map((e) => e.title), ["洗漱", "早餐"]);

  // Styling & short name guard: `int` gets `.tj-time-actual` just like numeric stamps
  assert.equal(validateProjectShortName("int测试").valid, false);
  const lineTokens = tokenizeHourLineWithSpans("08 .36起床喝药  int编程  52早餐");
  const intTok = lineTokens.tokens[1];
  assert.equal(intTok.kind, "interpolated");
  assert.equal("08 .36起床喝药  int编程  52早餐".slice(intTok.actualSpan.from, intTok.actualSpan.to), "int");
  assert.equal("08 .36起床喝药  int编程  52早餐".slice(intTok.titleSpan.from, intTok.titleSpan.to), "编程");

  const { plugin } = await mockJournal(t);
  const styledDoc = diary([], ["08 .36起床喝药  int编程  52早餐"]);
  let offset = 0;
  const lines = styledDoc.split("\n").map((text, index) => {
    const line = { text, number: index + 1, from: offset, to: offset + text.length };
    offset = line.to + 1;
    return line;
  });
  const doc = {
    lines: lines.length,
    length: styledDoc.length,
    line: (n) => lines[n - 1],
    lineAt: (p) => lines.find((l) => p >= l.from && p <= l.to),
  };
  const decos = new plugin.editorExtension({
    state: { doc },
    visibleRanges: [{ from: 0, to: styledDoc.length }],
  }).decorations;
  assert.deepEqual(
    decos.filter((r) => r.decoration.class === "tj-time-actual").map((r) => styledDoc.slice(r.from, r.to)),
    [".36", "int", "52"]
  );
});

test("Passive open, focus, and external sync modify never auto-write plans, while user edit and manual refresh still sync", async (t) => {
  const scheduled = [];
  let nextId = 1;
  const timers = {
    setTimeout(fn, delay) {
      const id = nextId++;
      scheduled.push({ id, fn, delay, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const entry = scheduled.find((item) => item.id === id);
      if (entry) entry.cleared = true;
    },
  };
  const {
    plugin,
    note,
    records,
    leaf,
    app,
    writes,
    workspaceEvents,
    vaultEvents,
    layoutReadyCallbacks,
    domEvents,
  } = await mockJournal(t, false, timers);

  const staleContent = diary(
    ["- [ ] 拿快递1400", "- [ ] 看书1430"],
    ["14 看书00  拿快递00"]
  );
  const file = note(plugin.todayPaths(TODAY).diary, staleContent);

  // 1. Passive open, active-leaf-change, onLayoutReady, and window focus must NOT schedule plan sync or write
  await leaf.openFile(file);
  app.workspace.setActiveLeaf(leaf);
  for (const cb of layoutReadyCallbacks) cb();
  for (const ev of domEvents) {
    if (ev.event === "focus") ev.handler();
  }
  assert.equal(plugin._planTimer, null);
  assert.equal(scheduled.filter((item) => !item.cleared && item.delay === 600).length, 0);
  assert.equal(leaf.view.editor.changes.length, 0);
  assert.deepEqual(writes, []);

  // 2. External sync modify must NOT schedule plan sync or write, but refreshes in-memory baseline snapshot
  const syncedFromPhone = diary(
    ["- [ ] 拿快递1400", "- [ ] 看书1430", "- [ ] 浇花1500"],
    ["14 拿快递00  看书00", "15 浇花00"]
  );
  records.get(file.path).content = syncedFromPhone;
  vaultEvents.get("modify")?.(file);
  await new Promise(setImmediate);
  assert.equal(plugin._planTimer, null);
  assert.equal(scheduled.filter((item) => !item.cleared && item.delay === 600).length, 0);
  assert.equal(leaf.view.editor.changes.length, 0);
  assert.deepEqual(writes, []);
  assert.equal(plugin._watchedDiary.previous.get(15)?.has("浇花00"), true);

  // 3. Explicit user edit triggers debounced plan sync (600ms) and removes synced plan using refreshed baseline
  const editedContent = diary(
    ["- [ ] 拿快递1400", "- [ ] 看书1430", "- [ ] 散步1600"],
    ["14 拿快递00  看书30", "15 浇花00", "16"]
  );
  leaf.view.editor = editorBuffer(editedContent);
  workspaceEvents.get("editor-change")?.(leaf.view.editor, leaf.view);
  const planJobs = scheduled.filter((item) => !item.cleared && item.delay === 600);
  assert.equal(planJobs.length, 1);
  planJobs[0].fn();
  await plugin._diaryQueue;
  assert.equal(plugin._planTimer, null);
  assert.doesNotMatch(leaf.view.editor.getValue(), /15 浇花00/);
  assert.match(leaf.view.editor.getValue(), /16 散步00/);

  // 4. Manual refreshTodayTodos command still syncs immediately
  const unaligned = diary(["- [ ] 拿快递1400", "- [ ] 午休1410"], ["14 午休10  拿快递00"]);
  leaf.view.editor = editorBuffer(unaligned);
  await plugin.refreshTodayTodos();
  assert.match(leaf.view.editor.getValue(), /14 拿快递00  午休10/);
});

test("44. Natural-day donut capacity and 3-day grouped month sleep/mental tracking tables", () => {
  assert.equal(daysInMonth("2026-12"), 31);
  assert.equal(daysInMonth("2024-02"), 29);
  assert.equal(daysInMonth("2026-02"), 28);
  assert.equal(countElapsedNaturalDays("2026-12-21", "2026-12-27", "2026-12-23"), 3);
  assert.equal(countElapsedNaturalDays("2026-12-01", "2026-12-31", "2026-12-23"), 23);
  assert.equal(countElapsedNaturalDays("2026-11-01", "2026-11-30", "2026-12-23"), 30);
  assert.equal(countElapsedNaturalDays("2027-01-01", "2027-01-31", "2026-12-23"), 0);

  const docs = [
    {
      date: "2026-12-01",
      content: [
        "---", "date: '2026-12-01'", "夜间睡眠: 7h", "小睡: 30m", "状态: 平稳", "---",
        "## 0800 A 今日待办", "- [x] 读书", "00 00.30睡觉", "08 00.30吃早餐", "10 00.30编程", "", "---", "今日状态：第一天正文",
      ].join("\n"),
    },
    {
      date: "2026-12-02",
      content: [
        "---", "date: '2026-12-02'", "夜间睡眠: 6h30m", "状态: 疲乏", "---",
        "## 0800 B 今日待办", "00 30.00睡觉", "07 .30睡觉", "09 00.40编程", "", "---", "今日状态：第二天字数多一点",
      ].join("\n"),
    },
    {
      date: "2026-12-03",
      content: [
        "---", "date: '2026-12-03'", "夜间睡眠: 8h", "状态: 平稳", "---",
        "## 0800 A 今日待办", "01 00睡觉", "09 .00睡觉", "", "---", "今日状态：第三天",
      ].join("\n"),
    },
    {
      date: "2026-12-31",
      content: [
        "---", "date: '2026-12-31'", "夜间睡眠: 7h30m", "状态: 愉悦", "---",
        "## 0800 B 今日待办", "00 00睡觉", "08 .00睡觉", "", "---", "今日状态：跨月",
      ].join("\n"),
    },
  ];
  const parsed = enrichDaysWithCategories(parseMultiDayLogs(docs), DEFAULT_CATEGORIES);

  // Elapsed natural days capacity (e.g. 23 days -> 23 * 1440m = 552h)
  const monthDonut = buildCoverageDonut(parsed.slice(0, 2), 23);
  assert.equal(monthDonut.capacityDays, 23);
  assert.equal(monthDonut.capacityMinutes, 23 * 1440);
  const unrecorded = monthDonut.categorySummary.find((c) => c.id === "unrecorded");
  assert.equal(unrecorded.minutes, 23 * 1440 - monthDonut.recordedMinutes);

  // 31-day month -> 11 groups, final single day 12-31 on its own row
  const tracking = buildMonthTracking("2026-12", parsed);
  assert.equal(tracking.groups.length, 11);
  assert.equal(tracking.groups[0].label, "12-01~03");
  assert.equal(tracking.groups[0].dayCount, 3);
  assert.equal(tracking.groups[10].label, "12-31");
  assert.equal(tracking.groups[10].dayCount, 1);

  // 3-day additive sleep & word count, non-merged moods side-by-side
  assert.equal(tracking.groups[0].wearableSleepMin, 450 + 390 + 480);
  assert.equal(tracking.groups[0].bodyWordCount, parsed[0].bodyWordCount + parsed[1].bodyWordCount + parsed[2].bodyWordCount);
  assert.deepEqual(tracking.groups[0].moods, ["平稳", "疲乏", "平稳"]);

  // Empty 3-day group stays null / empty
  assert.equal(tracking.groups[1].wearableSleepMin, null);
  assert.equal(tracking.groups[1].bodyWordCount, null);
  assert.deepEqual(tracking.groups[1].moods, []);

  // Totals & means
  assert.equal(tracking.totals.recordedDays, 4);
  assert.equal(tracking.totals.wearableSleepMin, 450 + 390 + 480 + 450);
  assert.equal(tracking.means.wearableSleepMin, Math.round((450 + 390 + 480 + 450) / 4));
  assert.deepEqual(tracking.means.moods, ["平稳"]);

  // Leap-year February (29 days) -> 10 groups, last group 02-28~29 (2 days)
  const feb = buildMonthTracking("2024-02", []);
  assert.equal(feb.groups.length, 10);
  assert.equal(feb.groups[9].label, "02-28~29");
  assert.equal(feb.groups[9].dayCount, 2);
});

test("45. Month HTML export embeds complete day-view JSON safely and writes to dedicated vault root folder", async (t) => {
  const { plugin, note, records, creates, writes } = await mockJournal(t);
  plugin.now = () => new Date(2026, 11, 23, 13, 5, 0);
  const secretBody = "私密日记正文不应泄露到导出报告";
  note(
    "日记/2026/12/2026-12-22.md",
    [
      "---", "date: '2026-12-22'", "夜间睡眠: 7h15m", "小睡: 20m", "状态: 平稳", "---",
      "## 0800 A 今日待办", "- [x] [每日] 喝药", "- [ ] 编程1000",
      "00 30睡觉", "08 .00睡觉  .15吃早餐", "10 05编程00  .50  int阅读", "11 10.30</script><img>",
      "", "---", "今日状态：" + secretBody,
    ].join("\n")
  );
  note(
    "日记/2026/12/2026-12-23.md",
    [
      "---", "date: '2026-12-23'", "夜间睡眠: 8h", "状态: 愉悦", "---",
      "## 0800 B 今日待办", "00 00睡觉", "08 .00睡觉  10.40编程", "", "---", "今日状态：轻松",
    ].join("\n")
  );

  const first = await plugin.exportMonthReportHtml("2026-12");
  const expectedPath = `${MONTH_REPORT_FOLDER}/2026-12 月度统计.html`;
  assert.equal(first.path, expectedPath);
  assert.equal(first.updated, false);
  assert.equal(first.dayCount, 2);
  assert.ok(creates.includes(expectedPath));

  const html = records.get(expectedPath).content;
  assert.doesNotMatch(html, new RegExp(secretBody));
  const scriptMatches = [...html.matchAll(/<script id="journal-month-data" type="application\/json">([\s\S]*?)<\/script>/g)];
  assert.equal(scriptMatches.length, 1);

  const parsed = JSON.parse(scriptMatches[0][1]);
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.month, "2026-12");
  assert.equal(parsed.elapsedNaturalDays, 23);
  assert.equal(parsed.recordedDiaryDays, 2);
  assert.equal(parsed.monthSummary.coverage.capacityDays, 23);
  assert.equal(parsed.monthSummary.sleepTracking.groups.length, 11);
  assert.equal(parsed.days.length, 2);

  const d1 = parsed.days[0];
  assert.equal(d1.date, "2026-12-22");
  assert.equal(d1.mood, "平稳");
  assert.equal(d1.sleep.nightSleepMin, 435);
  assert.equal(d1.sleep.napSleepMin, 20);
  assert.equal(d1.sleep.wearableSleepMin, 455);
  assert.equal(d1.sleep.inBedSleepMin, 450);
  assert.equal(d1.sleep.bedTimeLabel, "00:30");
  assert.equal(d1.sleep.wakeTimeLabel, "08:00");
  assert.equal(d1.coverage.capacityMinutes, 1440);
  assert.ok(d1.dayBarSegments.length > 0);
  assert.ok(d1.tasks.some((task) => task.name === "喝药" && task.status === "x"));
  const specialEv = d1.events.find((ev) => ev.title === "</script><img>");
  assert.ok(specialEv, "escaped script tag title must round-trip cleanly in JSON");
  const intEv = d1.events.find((ev) => ev.title === "阅读");
  assert.equal(intEv.isInterpolated, true);

  // Second export updates the same report in-place without touching any diary .md
  const second = await plugin.exportMonthReportHtml("2026-12");
  assert.equal(second.updated, true);
  assert.deepEqual(writes, [expectedPath]);

  // Direct pure helper sanity check
  const directPayload = buildMonthExportPayload({
    month: "2026-12",
    monthDays: [],
    categories: DEFAULT_CATEGORIES,
    todayStr: "2026-12-23",
  });
  const emptyHtml = renderMonthReportHtml(directPayload, []);
  assert.match(emptyHtml, /本月暂无日记记录/);
});

test("46. Quick end-time insert attaches .mm onto open same-hour event instead of appending at line tail", () => {
  const base1 = diary([], ["12 12午餐"]);
  const r1 = applyQuickTimeInsert(base1, new Date(2026, 11, 23, 12, 30, 0), "end");
  assert.match(r1.content, /\n12 12\.30午餐\n/);

  // Preserves plan suffix and keeps trailing plans on the right
  const base2 = diary([], ["12 05.10洗漱  12午餐10  午休40"]);
  const r2 = applyQuickTimeInsert(base2, new Date(2026, 11, 23, 12, 30, 0), "end");
  assert.match(r2.content, /\n12 05\.10洗漱  12\.30午餐10  午休40\n/);
  assert.equal(r2.cursorCh, "12 05.10洗漱  12.30午餐10".length);

  // Bare start time still joins normally
  const baseBare = diary([], ["12 12"]);
  const rBare = applyQuickTimeInsert(baseBare, new Date(2026, 11, 23, 12, 30, 0), "end");
  assert.match(rBare.content, /\n12 12\.30\n/);

  // Must NOT attach onto closed event, dot-only event, interpolated event, backward minute, or custom-titled end
  const rClosed = applyQuickTimeInsert(diary([], ["12 12.20午餐"]), new Date(2026, 11, 23, 12, 30, 0), "end");
  assert.match(rClosed.content, /\n12 12\.20午餐  \.30\n/);

  const rDotOnly = applyQuickTimeInsert(diary([], ["12 .15午餐"]), new Date(2026, 11, 23, 12, 30, 0), "end");
  assert.match(rDotOnly.content, /\n12 \.15午餐  \.30\n/);

  const rInt = applyQuickTimeInsert(diary([], ["12 00.10洗漱  int阅读"]), new Date(2026, 11, 23, 12, 30, 0), "end");
  assert.match(rInt.content, /\n12 00\.10洗漱  int阅读  \.30\n/);

  const rBackward = applyQuickTimeInsert(diary([], ["12 45午餐"]), new Date(2026, 11, 23, 12, 10, 0), "end");
  assert.match(rBackward.content, /\n12 45午餐  \.10\n/);

  const rNamed = applyQuickTimeInsert(diary([], ["12 12午餐"]), new Date(2026, 11, 23, 12, 30, 0), "end", "收尾");
  assert.match(rNamed.content, /\n12 12午餐  \.30收尾\n/);
});

test("47. Plus creation creates/opens dated diary, 3-table week tracking, and month index with stats; copy button removed", async (t) => {
  const { plugin, note, records, creates } = await mockJournal(t);
  plugin.now = () => new Date(2026, 11, 23, 13, 15, 0);

  note(
    "日记/2026/12/2026-12-22.md",
    [
      "---", "date: '2026-12-22'", "夜间睡眠: 7h", "状态: 平稳", "---",
      "## 0800 A 今日待办", "- [x] [每日] 喝药", "00 00睡觉", "07 .30睡觉", "09 00.50编程", "", "---", "今日状态：周二记录",
    ].join("\n")
  );
  note(
    "日记/2026/12/2026-12-23.md",
    [
      "---", "date: '2026-12-23'", "夜间睡眠: 8h", "状态: 愉悦", "---",
      "## 0800 B 今日待办", "- [ ] [每日] 喝药", "00 10睡觉", "08 .10睡觉", "10 00.30编程", "", "---", "今日状态：周三记录",
    ].join("\n")
  );

  // 1. Non-today diary create & idempotent open
  const dCreate = await plugin.openOrCreateDiaryForDate("2026-12-25");
  assert.equal(dCreate.path, "日记/2026/12/2026-12-25.md");
  assert.equal(dCreate.created, true);
  const dReopen = await plugin.openOrCreateDiaryForDate("2026-12-25");
  assert.equal(dReopen.created, false);

  // 2. Week tracking create with all 3 tables (tasks, sleep, mental/words) & idempotent reopen
  const wCreate = await plugin.openOrCreateWeekTracking("2026-12-23");
  assert.equal(wCreate.path, "日记/2026/12/2026-12-21 · 周追踪(~12-27).md");
  assert.equal(wCreate.created, true);
  const wContent = records.get(wCreate.path).content;
  assert.match(wContent, /## 每周任务打卡[\s\S]*喝药/);
  assert.match(wContent, /## 周睡眠[\s\S]*\| 日期 \| 入睡 \| 醒来 \| 实睡 \| 在床 \| 差值 \|/);
  assert.match(wContent, /## 周精神状态与日记字数[\s\S]*\| 日均 \/ 高频 \|/);
  const wReopen = await plugin.openOrCreateWeekTracking("2026-12-24");
  assert.equal(wReopen.path, wCreate.path);
  assert.equal(wReopen.created, false);

  // 3. Month index create with exact 01..31 day axis + stats tables, zero parseMonthIndex leakage
  const mCreate = await plugin.openOrCreateMonthIndex("2026-12");
  assert.equal(mCreate.path, "日记/2026/12/2026-12-00 月索引.md");
  assert.equal(mCreate.created, true);
  const mContent = records.get(mCreate.path).content;
  assert.match(mContent, /\n01 \n02 /);
  assert.match(mContent, /\n31 \n\n---\n\n## 2026-12 月度统计/);
  assert.match(mContent, /### 本月分类耗时[\s\S]*### 本月事项耗时排行[\s\S]*### 月睡眠（3日汇总）[\s\S]*### 月精神状态与日记字数（3日汇总）/);
  assert.deepEqual(parseMonthIndex(mContent, "2026-12-23"), []);
  const mReopen = await plugin.openOrCreateMonthIndex("2026-12");
  assert.equal(mReopen.created, false);
  assert.equal(creates.filter((p) => p === mCreate.path).length, 1);

  // 4. UI source checks: copy-to-weekly and header DND bell buttons removed, plus button present
  const viewSource = fs.readFileSync(path.join(ROOT, "src", "plugin", "view.js"), "utf8");
  assert.doesNotMatch(viewSource, /复制给周追踪/);
  assert.doesNotMatch(viewSource, /toggleDoNotDisturb|切换写日记提醒免打扰/);
  assert.match(viewSource, /text:\s*"\+"/);
});

test("48. Final Audit audit fixes #1/#5/#6/#7: truncated-stamp redaction, clipped cross-midnight dayBarSegments, task plan/targetDate export, and 3-day mood placeholders", () => {
  // #1: Legacy diary truncated by 4-digit body timestamp keeps only 4-digit stamp in warning.raw (no body leak)
  const secretSentence = "这是绝对不能出现在月报里的隐私正文内容";
  const legacyTruncated = [
    "---",
    "date: '2026-12-20'",
    "状态 平稳",
    "---",
    "## 0800 A 今日待办",
    "08 00.10吃早餐",
    `0812 ${secretSentence}`,
    "09 00.30编程",
  ].join("\n");
  const [truncDay] = enrichDaysWithCategories(
    parseMultiDayLogs([{ date: "2026-12-20", content: legacyTruncated }]),
    DEFAULT_CATEGORIES
  );
  assert.equal(truncDay.warnings.length, 1);
  assert.equal(truncDay.warnings[0].raw, "0812");
  assert.equal(truncDay.warnings[0].hour, 8);
  assert.equal(truncDay.warnings[0].lineNumber, 6);
  assert.match(truncDay.warnings[0].reason, /截断/);

  const truncPayload = buildMonthExportPayload({
    month: "2026-12",
    monthDays: [truncDay],
    categories: DEFAULT_CATEGORIES,
    todayStr: "2026-12-23",
  });
  const truncHtml = renderMonthReportHtml(truncPayload, [truncDay]);
  assert.equal(truncHtml.includes(secretSentence), false);
  assert.equal(truncPayload.days[0].warnings[0].raw, "0812");

  // #5: Cross-midnight event dayBarSegments recompute clipped durationMin and startLabel/endLabel per day
  const crossDocs = [
    { date: "2026-12-21", content: diary([], ["23 30睡觉"]) },
    { date: "2026-12-22", content: diary([], ["07 .30睡觉  .45起床"]) },
  ];
  const crossParsed = enrichDaysWithCategories(parseMultiDayLogs(crossDocs), DEFAULT_CATEGORIES);
  const prevSeg = crossParsed[0].dayBarSegments[0];
  assert.equal(prevSeg.startMinOfDay, 23 * 60 + 30);
  assert.equal(prevSeg.endMinOfDay, 1440);
  assert.equal(prevSeg.durationMin, 30);
  assert.equal(prevSeg.startLabel, "23:30");
  assert.equal(prevSeg.endLabel, "24:00");

  const nextSeg = crossParsed[1].dayBarSegments[0];
  assert.equal(nextSeg.startMinOfDay, 0);
  assert.equal(nextSeg.endMinOfDay, 450);
  assert.equal(nextSeg.durationMin, 450);
  assert.equal(nextSeg.startLabel, "00:00");
  assert.equal(nextSeg.endLabel, "07:30");

  // Full day.events retains total cross-day duration (480m) and "前日 23:30" label
  const fullCrossEv = crossParsed[1].events[0];
  assert.equal(fullCrossEv.durationMin, 480);
  assert.equal(fullCrossEv.startLabel, "前日 23:30");
  assert.equal(fullCrossEv.endLabel, "07:30");
  assert.match(renderDayTimelineSvg(crossParsed[0]), /23:30 - 24:00, 30m/);
  assert.match(renderDayTimelineSvg(crossParsed[1]), /00:00 - 07:30, 7h30m/);

  // #6: Month export JSON tasks forward targetDate and planStartMin/planEndMin without leaking raw line text
  const taskDoc = [
    "---", "date: '2026-12-22'", "状态: 平稳", "---",
    "## 0800 A 今日待办",
    "- [ ] [2026-12-25] 复习0930-1100",
    "- [ ] 编程1000",
    "- [x] [每日] 喝药",
    "10 00.30编程",
    "", "---",
  ].join("\n");
  const [taskDay] = enrichDaysWithCategories(
    parseMultiDayLogs([{ date: "2026-12-22", content: taskDoc }]),
    DEFAULT_CATEGORIES
  );
  taskDay.tasks = readDiaryTodos(taskDoc, "2026-12-22").tasks;
  const taskPayload = buildMonthExportPayload({
    month: "2026-12",
    monthDays: [taskDay],
    categories: DEFAULT_CATEGORIES,
    todayStr: "2026-12-23",
  });
  assert.deepEqual(taskPayload.days[0].tasks, [
    {
      title: "复习",
      name: "复习",
      kind: "scheduled",
      status: " ",
      tag: "2026-12-25",
      period: null,
      targetDate: "2026-12-25",
      planStartMin: 570,
      planEndMin: 660,
      plans: [{ linkMarker: null, startMin: 570, endMin: 660 }],
    },
    {
      title: "编程",
      name: "编程",
      kind: "once",
      status: " ",
      tag: "",
      period: null,
      targetDate: null,
      planStartMin: 600,
      planEndMin: null,
      plans: [{ linkMarker: null, startMin: 600, endMin: null }],
    },
    {
      title: "喝药",
      name: "喝药",
      kind: "daily",
      status: "x",
      tag: "每日",
      period: null,
      targetDate: null,
      planStartMin: null,
      planEndMin: null,
      plans: [],
    },
  ]);

  // #7: 3-day mood summary preserves missing-day `--` placeholders while empty groups show single `--`
  const moodDocs = [
    { date: "2024-02-01", content: "---\ndate: '2024-02-01'\n状态: 平稳\n---\n## 0800 A 今日待办\n" },
    { date: "2024-02-03", content: "---\ndate: '2024-02-03'\n状态: 疲乏\n---\n## 0800 A 今日待办\n" },
    { date: "2024-02-29", content: "---\ndate: '2024-02-29'\n状态: 愉悦\n---\n## 0800 B 今日待办\n" },
  ];
  const moodParsed = enrichDaysWithCategories(parseMultiDayLogs(moodDocs), DEFAULT_CATEGORIES);
  const tracking = buildMonthTracking("2024-02", moodParsed);
  assert.deepEqual(tracking.groups[0].moods, ["平稳", "疲乏"]);
  assert.deepEqual(tracking.means.moods, ["平稳", "疲乏", "愉悦"]);

  const mdIndex = buildMonthIndexMarkdown({
    month: "2024-02",
    monthDays: moodParsed,
    categories: DEFAULT_CATEGORIES,
    todayStr: "2024-02-29",
  });
  assert.match(mdIndex, /\| 02-01~03 \| 0 \| 平稳 -- 疲乏 \|/);
  assert.match(mdIndex, /\| 02-04~06 \| -- \| -- \|/);
  assert.match(mdIndex, /\| 02-28~29 \| 0 \| -- 愉悦 \|/);

  const moodPayload = buildMonthExportPayload({
    month: "2024-02",
    monthDays: moodParsed,
    categories: DEFAULT_CATEGORIES,
    todayStr: "2024-02-29",
  });
  const moodHtml = renderMonthReportHtml(moodPayload, moodParsed);
  assert.match(
    moodHtml,
    /02-01~03<\/th><td class="mono">0<\/td><td class="mood-cell"><div class="mood-list"><span class="mood is-sage">平稳<\/span><span class="muted">--<\/span><span class="mood is-sand">疲乏<\/span><\/div><\/td>/
  );
  assert.match(
    moodHtml,
    /02-04~06<\/th><td class="mono">--<\/td><td class="mood-cell"><span class="muted">--<\/span><\/td>/
  );
  assert.match(
    moodHtml,
    /02-28~29<\/th><td class="mono">0<\/td><td class="mood-cell"><div class="mood-list"><span class="muted">--<\/span><span class="mood is-mint">愉悦<\/span><\/div><\/td>/
  );
});

test("49. Final Audit audit fixes #2/#3/#4: unified non-today diary creation, 3-path plan cache/timer hygiene, and strict elapsed-day donut denominator", async (t) => {
  // #4: buildCoverageDonut obeys explicit totalDays strictly and excludes future diaries in month index / export
  const futureMixDocs = [
    { date: "2026-12-22", content: diary([], ["10 00.30编程"]) },
    { date: "2026-12-23", content: diary([], ["10 00.20编程"]) },
    { date: "2026-12-25", content: diary([], ["10 00.40编程"]) },
  ];
  const futureParsed = enrichDaysWithCategories(parseMultiDayLogs(futureMixDocs), DEFAULT_CATEGORIES);
  // Explicit totalDays = 2 must NOT stretch to 3 even if 3 days are passed; excess minutes do not emit negative unrecorded
  const strictDonut = buildCoverageDonut(futureParsed, 2);
  assert.equal(strictDonut.capacityDays, 2);
  assert.equal(strictDonut.capacityMinutes, 2 * 1440);
  assert.equal(buildCoverageDonut(futureParsed).capacityDays, 3); // omitted totalDays keeps legacy behavior
  const overCapDonut = buildCoverageDonut(
    [{ date: "2026-12-22", events: [{ startMinOfDay: 0, endMinOfDay: 1440, categoryId: "core", categoryName: "专注投入", categoryColor: "#3B82B8" }] },
     { date: "2026-12-23", events: [{ startMinOfDay: 0, endMinOfDay: 60, categoryId: "core", categoryName: "专注投入", categoryColor: "#3B82B8" }] }],
    1
  );
  assert.equal(overCapDonut.categorySummary.some((c) => c.id === "unrecorded"), false);

  const exportPayload = buildMonthExportPayload({
    month: "2026-12",
    monthDays: futureParsed,
    categories: DEFAULT_CATEGORIES,
    todayStr: "2026-12-23",
  });
  assert.equal(exportPayload.monthSummary.coverage.capacityDays, 23);
  assert.equal(exportPayload.monthSummary.coverage.recordedMinutes, 50); // 30m + 20m, excluding future 12-25 (40m)

  const mdStats = buildMonthIndexMarkdown({
    month: "2026-12",
    monthDays: futureParsed,
    categories: DEFAULT_CATEGORIES,
    todayStr: "2026-12-23",
  });
  assert.match(mdStats, /统计口径：23 天（552h） · 已有日记 3 \/ 31 天 · 本月已记 50m/);

  // #2: Unified creation for future & missing historical dates carries over tasks, month index, and plans without sweeping history
  const envCreate = await mockJournal(t, true);
  envCreate.plugin.now = () => new Date(2026, 11, 23, 10, 15, 0);
  envCreate.plugin.checkDateRollover = () => {}; // isolate openOrCreateDiaryForDate from leaf-change global rollover
  let sweepCalls = 0;
  const origSweep = envCreate.plugin.sweepHistory.bind(envCreate.plugin);
  envCreate.plugin.sweepHistory = async (nowArg) => {
    sweepCalls++;
    return origSweep(nowArg);
  };
  const histPrev = envCreate.note(
    "日记/2026/12/2026-12-20.md",
    diary(["- [ ] [每日] 喝药A0800", "- [ ] 未完成顺延事项"])
  );
  const yesterdayDoc = envCreate.note(
    "日记/2026/12/2026-12-22.md",
    diary(["- [ ] [每日] 喝药A0800", "- [ ] 昨日待办"])
  );
  envCreate.note(
    "日记/2026/12/2026-12-00 月索引.md",
    "---\ndate: '2026-12-01'\ntags:\n- 月索引\n---\n21 补建任务1430\n25 圣诞体检0930\n"
  );

  // Creating future diary (2026-12-25) carries tasks + month index + reconciles plans, does NOT sweep yesterday
  const futureCreate = await envCreate.plugin.openOrCreateDiaryForDate("2026-12-25");
  assert.equal(futureCreate.created, true);
  assert.equal(sweepCalls, 0);
  const futureText = envCreate.records.get(futureCreate.path).content;
  assert.match(futureText, /- \[ \] \[每日\] 喝药[AB]0800/);
  assert.match(futureText, /- \[ \] 昨日待办/);
  assert.match(futureText, /- \[ \] \[2026-12-25\] 圣诞体检0930/);
  assert.match(futureText, /\n08 喝药[AB]00\n/);
  assert.match(futureText, /\n09 圣诞体检30\n/);
  // History must NOT have been swept by creating a future diary
  assert.match(envCreate.records.get(yesterdayDoc.path).content, /- \[ \] 昨日待办/);

  // Creating missing historical diary (2026-12-21) also carries from <= 2026-12-20 + month index + plans, without sweeping
  const histCreate = await envCreate.plugin.openOrCreateDiaryForDate("2026-12-21");
  assert.equal(histCreate.created, true);
  assert.equal(sweepCalls, 0);
  const histText = envCreate.records.get(histCreate.path).content;
  assert.match(histText, /- \[ \] 未完成顺延事项/);
  assert.match(histText, /- \[ \] \[2026-12-21\] 补建任务1430/);
  assert.match(histText, /\n14 补建任务30\n/);
  assert.match(envCreate.records.get(histPrev.path).content, /- \[ \] 未完成顺延事项/);
  assert.match(envCreate.records.get(yesterdayDoc.path).content, /- \[ \] 昨日待办/);

  // Opening an existing diary keeps content untouched and returns created: false
  const reopenExisting = await envCreate.plugin.openOrCreateDiaryForDate("2026-12-25");
  assert.equal(reopenExisting.created, false);
  assert.equal(envCreate.records.get(futureCreate.path).content, futureText);
  assert.equal(sweepCalls, 0);

  // Opening today via openOrCreateDiaryForDate DOES sweep history
  const todayCreate = await envCreate.plugin.openOrCreateDiaryForDate("2026-12-23");
  assert.equal(todayCreate.created, true);
  assert.equal(sweepCalls, 1);
  assert.match(envCreate.records.get(yesterdayDoc.path).content, /- \[-\] 昨日待办/);

  // #3: Three-path plan timer & snapshot cache hygiene
  const scheduled = [];
  let nextId = 1;
  const timers = {
    setTimeout(fn, delay) {
      const id = nextId++;
      scheduled.push({ id, fn, delay, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const entry = scheduled.find((item) => item.id === id);
      if (entry) entry.cleared = true;
    },
  };
  const envPlan = await mockJournal(t, false, timers);
  const { plugin, note, records, leaf, app, vaultEvents, workspaceEvents, writes } = envPlan;
  const dayA = note(plugin.todayPaths(TODAY).diary, diary(["- [ ] 拿快递1400"], ["14 拿快递00"]));
  const dayB = note("日记/2026/12/2026-12-12.md", diary(["- [ ] 跑步1500"], ["15 跑步00"]));

  // Path 1: schedulePlanSync -> refreshTodayTodos clears _planTimer to null so subsequent external modify refreshes snapshot
  await leaf.openFile(dayA);
  app.workspace.setActiveLeaf(leaf);
  workspaceEvents.get("editor-change")?.(leaf.view.editor, leaf.view);
  assert.notEqual(plugin._planTimer, null);
  await plugin.refreshTodayTodos();
  assert.equal(plugin._planTimer, null);
  records.get(dayA.path).content = diary(["- [ ] 拿快递1400", "- [ ] 浇花1600"], ["14 拿快递00", "16 浇花00"]);
  vaultEvents.get("modify")?.(dayA);
  await new Promise(setImmediate);
  assert.equal(plugin._watchedDiary.previous.get(16)?.has("浇花00"), true);

  // Path 2: Switching to dayB and receiving external modify for unwatched dayA invalidates dayA's cached snapshot
  assert.equal(plugin._planSnapshots.has(dayA.path), true);
  await leaf.openFile(dayB);
  app.workspace.setActiveLeaf(leaf);
  vaultEvents.get("modify")?.(dayA);
  assert.equal(plugin._planSnapshots.has(dayA.path), false);

  // Path 3a: watchDiary in editing mode prefers live editor buffer over stale _planSnapshots entry
  plugin._planSnapshots.set(dayA.path, new Map([[19, new Map([["旧缓存30", "旧缓存"]])]]));
  records.get(dayA.path).content = diary(["- [ ] 新任务1700"], ["17 新任务00"]);
  await leaf.openFile(dayA);
  app.workspace.setActiveLeaf(leaf);
  assert.equal(plugin._watchedDiary.previous.get(19), undefined);
  assert.equal(plugin._watchedDiary.previous.get(17)?.has("新任务00"), true);
  assert.equal(plugin._planSnapshots.get(dayA.path)?.get(17)?.has("新任务00"), true);

  // Path 3b: watchDiary in reading mode clears stale cache and initializes baseline asynchronously with zero writes
  const writesBeforeReadOpen = writes.length;
  plugin.cancelPlanSync();
  plugin._planSnapshots.set(dayB.path, new Map([[19, new Map([["过期缓存00", "过期缓存"]])]]));
  leaf.view.mode = "preview";
  leaf.view.file = dayB;
  plugin.watchDiary(dayB);
  assert.equal(plugin._planSnapshots.has(dayB.path), false);
  assert.equal(plugin._watchedDiary.previous, undefined);
  await new Promise(setImmediate);
  assert.equal(plugin._watchedDiary.previous?.get(19), undefined);
  assert.equal(plugin._watchedDiary.previous?.get(15)?.has("跑步00"), true);
  assert.equal(plugin._planSnapshots.get(dayB.path)?.get(15)?.has("跑步00"), true);
  assert.equal(writes.length, writesBeforeReadOpen);
});

test("50. End-only task plan (.HHmm), cross-hour bare range + next-hour plan pairing, and stale clean editor guard on diary switch", async (t) => {
  // 1) End-only task plan: `起床.0830` -> syncs `08 起床.30`, carries over, exports cleanly
  const wakeTask = parseTaskLine("- [ ] 起床.0830", TODAY);
  assert.equal(wakeTask.title, "起床");
  assert.deepEqual(wakeTask.plan, { start: null, end: 8 * 60 + 30, raw: ".0830", offset: 2 });
  assert.deepEqual(wakeTask.planSpan, { from: 8, to: 13 });
  assert.equal(parseTaskLine("- [ ] 起床.08:30", TODAY).plan.end, 8 * 60 + 30);
  assert.equal(parseTaskLine("- [ ] [每日] 洗漱：刷牙.0900", TODAY).plan.end, 9 * 60);

  const endPlanDoc = diary(["- [ ] 起床.0830", "- [ ] 喝水0810", "- [ ] 洗漱.0900"], ["08", "09"]);
  const endSynced = reconcilePlans(endPlanDoc, TODAY);
  assert.match(endSynced.content, /\n08 喝水10  起床\.30\n09 洗漱\.00\n/);
  assert.equal(reconcilePlans(endSynced.content, TODAY, endSynced.next).edits.length, 0);

  // Month index + carryover preserve end-only `.HHmm` plans
  const monthIdx = "---\ndate: '2026-12-01'\ntags:\n- 月索引\n---\n13 提交材料.1530\n";
  const carried = buildTodayTaskLines(
    [{ date: "2026-12-12", content: diary(["- [ ] [每日] 起床.0830"]) }],
    TODAY,
    "A",
    monthIdx
  );
  assert.deepEqual(carried, ["- [ ] [每日] 起床.0830", "- [ ] [2026-12-13] 提交材料.1530"]);

  // 2) Cross-hour bare range (`08 47.57`) + next-hour plan-only (`09 洗漱00`)
  const [crossDay] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 47.57", "09 洗漱.00"]) },
  ]);
  assert.equal(crossDay.warnings.length, 0);
  assert.equal(crossDay.events.length, 1);
  assert.equal(crossDay.events[0].title, "洗漱");
  assert.equal(crossDay.events[0].startLabel, "08:47");
  assert.equal(crossDay.events[0].endLabel, "08:57");
  assert.equal(crossDay.events[0].durationMin, 10);
  assert.equal(crossDay.events[0].planStartDelta, null);
  assert.equal(crossDay.events[0].planEndDelta, -3);

  // Cross-hour bare range with planned start, planned range, sub-title + tag, prior `int`, and follow-up `.15`
  const [crossRich] = parseMultiDayLogs([
    {
      date: TODAY,
      content: diary([], [
        "08 10.30起床  int发呆  47.57",
        "09 .15吃早饭  洗漱：刷牙.00#饮食起居",
        "10 50.55",
        "11 开会05.20",
      ]),
    },
  ]);
  assert.equal(crossRich.warnings.length, 0);
  assert.deepEqual(
    crossRich.events.map((e) => [e.title, e.startLabel, e.endLabel, e.planStartDelta, e.planEndDelta]),
    [
      ["起床", "08:10", "08:30", null, null],
      ["发呆", "08:30", "08:47", null, null],
      ["洗漱：刷牙", "08:47", "08:57", null, -3],
      ["吃早饭", "08:57", "09:15", null, null],
      ["开会", "10:50", "10:55", -15, -25],
    ]
  );
  assert.equal(crossRich.events[2].inlineCategory, "饮食起居");

  // Quick-insert on hour 09 lands chronologically AFTER paired `洗漱.00`
  const pairedDoc = diary(["- [ ] 洗漱.0900"], ["08 47.57", "09 洗漱.00"]);
  const afterQuick = applyQuickTimeInsert(pairedDoc, at(9, 5), "start");
  assert.match(afterQuick.content, /\n09 洗漱\.00  05\n/);

  // Paired cross-hour item moves to position 0 of hour H+1 on reconcile AND quick-insert,
  // and does not block same-hour quick-end attachment onto the last open event
  const outOfOrderDoc = diary(
    ["- [x] 喝药:起床0900", "- [ ] 喝药:早餐后.0940"],
    [
      "08 17.21起床.30  .36洗漱  47.54",
      "09 00.09吃:早餐15  int刷手机  29编程  喝药:起床00  喝药:早餐后.40",
    ]
  );
  const reordered = reconcilePlans(outOfOrderDoc, TODAY, planSnapshot(outOfOrderDoc, TODAY));
  assert.match(
    reordered.content,
    /\n09 喝药:起床00  00\.09吃:早餐15  int刷手机  29编程  喝药:早餐后\.40\n/
  );
  assert.equal(reconcilePlans(reordered.content, TODAY, reordered.next).edits.length, 0);
  const quickEnded = applyQuickTimeInsert(outOfOrderDoc, at(9, 45), "end");
  assert.match(
    quickEnded.content,
    /\n09 喝药:起床00  00\.09吃:早餐15  int刷手机  29\.45编程  喝药:早餐后\.40\n/
  );

  // Checking off `- [x] 洗漱.0900` NEVER deletes `洗漱.00` once paired with `08 47.57`
  const beforeDone = diary(["- [ ] 洗漱.0900"], ["08", "09 洗漱.00"]);
  const snapBefore = planSnapshot(beforeDone, TODAY);
  const doneDoc = diary(["- [x] 洗漱.0900"], ["08 47.57", "09 洗漱.00"]);
  const afterCheck = reconcilePlans(doneDoc, TODAY, snapBefore);
  assert.equal(afterCheck.edits.length, 0);
  assert.match(afterCheck.content, /\n09 洗漱\.00\n/);

  // Audit #1 fix: recording another event later in hour 08 (e.g. `08 47.57  58倒水` or `58.59喝水`)
  // keeps `47.57` paired with `09 洗漱.00` and preserves `洗漱.00` when checking off todo
  const [sameHourContinuation] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 47.57  58倒水", "09 洗漱.00  .02"]) },
  ]);
  assert.equal(sameHourContinuation.warnings.length, 0);
  assert.deepEqual(
    sameHourContinuation.events.map((e) => [e.title, e.startLabel, e.endLabel, e.planEndDelta]),
    [["洗漱", "08:47", "08:57", -3], ["倒水", "08:58", "09:02", null]]
  );
  const contChecked = reconcilePlans(
    diary(["- [x] 洗漱.0900"], ["08 47.57  58倒水", "09 洗漱.00"]),
    TODAY,
    snapBefore
  );
  assert.equal(contChecked.edits.length, 0);
  assert.match(contChecked.content, /\n09 洗漱\.00\n/);

  // Audit #3 fix: manually tagging an unpaired plan-only token (`09 洗漱.00#饮食起居`) does not duplicate `洗漱.00`
  const taggedPlanDoc = diary(["- [ ] 洗漱.0900"], ["08", "09 洗漱.00#饮食起居"]);
  const taggedSync = reconcilePlans(taggedPlanDoc, TODAY);
  assert.equal(taggedSync.edits.length, 0);
  const taggedChecked = reconcilePlans(
    diary(["- [x] 洗漱.0900"], ["08", "09 洗漱.00#饮食起居"]),
    TODAY,
    taggedSync.next
  );
  assert.equal(taggedChecked.edits.length, 0);
  assert.match(taggedChecked.content, /\n09 洗漱\.00#饮食起居\n/);

  // Bare ranges now match the first later plan across arbitrary hour gaps; reversed and overlapping ranges remain guarded
  const [isolated] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 47.57", "12 午饭00"]) },
  ]);
  assert.deepEqual(isolated.events.map((e) => e.title), ["午饭"]);
  assert.equal(isolated.warnings.length, 0);

  const [reversedBare] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 57.47", "09 洗漱.00"]) },
  ]);
  assert.equal(reversedBare.events.length, 0);
  assert.equal(reversedBare.warnings.length, 1);

  const [backwardBare] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 00.55早餐  20.40", "09 洗漱.00"]) },
  ]);
  assert.deepEqual(backwardBare.events.map((e) => e.title), ["早餐"]);
  assert.equal(backwardBare.warnings.length, 1);

  // Editor & Reading view decorations style paired `08 47.57` and `09 洗漱：刷牙00` (including when separated by a blank line)
  const { plugin: decoPlugin } = await mockJournal(t, false, undefined, { initialData: { categories: TEST_CATEGORIES } });
  const samplePaired = diary([], ["08 47.57", "09 洗漱：刷牙.00"]);
  const decos = timelineDecorations(decoPlugin, samplePaired)
    .map((r) => [r.decoration.class, samplePaired.slice(r.from, r.to)]);
  assert.ok(decos.some(([cls, txt]) => cls === "tj-time-actual" && txt === "47.57"));
  assert.ok(decos.some(([cls, txt]) => cls === "tj-title-classified" && txt === "洗漱"));
  assert.ok(decos.some(([cls, txt]) => cls === "tj-time-plan" && txt === ".00"));

  // Audit #4 fix: reading view pairs across a blank line separating two <p> paragraphs
  const sampleBlankSep = diary([], ["08 47.57", "", "09 洗漱：刷牙.00"]);
  const sepLines = sampleBlankSep.split("\n");
  const idx08 = sepLines.indexOf("08 47.57");
  const idx09 = sepLines.indexOf("09 洗漱：刷牙.00");
  const runReading = (lineText, lineIdx) => {
    const out = [];
    decoPlugin.postProcess({
      tagName: "P",
      textContent: lineText,
      empty() {},
      addClass() {},
      createDiv: () => ({
        setText: (text) => out.push(["", text]),
        appendText: (text) => out.push(["", text]),
        createSpan: ({ cls, text }) => out.push([cls, text]),
      }),
    }, { getSectionInfo: () => ({ text: sampleBlankSep, lineStart: lineIdx, lineEnd: lineIdx }) });
    return out;
  };
  const reading08 = runReading("08 47.57", idx08);
  const reading09 = runReading("09 洗漱：刷牙.00", idx09);
  assert.ok(reading08.some(([cls, txt]) => cls === "tj-time-actual" && txt === "47.57"));
  assert.ok(reading09.some(([cls, txt]) => cls === "tj-title-classified" && txt === "洗漱"));
  assert.ok(reading09.some(([cls, txt]) => cls === "tj-time-plan" && txt === ".00"));

  // 3) Switching diary files via File Explorer when `file-open` fires before `onLoadFile` updates editor
  const envSwitch = await mockJournal(t, false);
  const d12 = envSwitch.note("日记/2026/12/2026-12-12.md", diary(["- [ ] 跑步0800"], ["08 00.40跑步"]));
  const d13 = envSwitch.note("日记/2026/12/2026-12-13.md", diary(["- [ ] 写文档1000"], ["09 00.30编程", "10 写文档00"]));
  const renderedLog = [];
  const fakeStatsView = {
    mode: "day",
    anchorDate: "2026-12-13",
    async render() {
      const days = await envSwitch.plugin.loadAllEnrichedDays();
      const target = days.find((d) => d.date === this.anchorDate);
      renderedLog.push({ date: this.anchorDate, titles: target?.events.map((e) => e.title) ?? [] });
    },
  };
  envSwitch.statsLeaves.push({ view: fakeStatsView });

  // Simulate Obsidian FileExplorer.onSelfClick: view.file is already d12, dirty=false,
  // while editor.getValue() STILL holds previous d13 content until onLoadFile finishes.
  const staleEditor = editorBuffer(envSwitch.records.get(d13.path).content);
  envSwitch.leaf.view = new envSwitch.MarkdownView(d12, staleEditor);
  envSwitch.leaf.view.dirty = false;
  envSwitch.leaf.view.saving = false;
  envSwitch.workspaceEvents.get("file-open")?.(d12);
  await new Promise(setImmediate);

  assert.equal(fakeStatsView.anchorDate, "2026-12-12");
  assert.equal(renderedLog.length, 1);
  assert.deepEqual(renderedLog[0], { date: "2026-12-12", titles: ["跑步"] });
  // watchDiary must NOT have polluted d12's planSnapshot with d13's `10 写文档0`
  assert.equal(envSwitch.plugin._watchedDiary?.previous?.get(10), undefined);

  // When editor genuinely HAS unsaved edits (`dirty = true`), readDiary still uses live buffer
  envSwitch.leaf.view.editor = editorBuffer(diary([], ["08 00.40跑步  45.55喝水"]));
  envSwitch.leaf.view.dirty = true;
  const liveDays = await envSwitch.plugin.loadAllEnrichedDays();
  assert.deepEqual(liveDays.find((d) => d.date === "2026-12-12").events.map((e) => e.title), ["跑步", "喝水"]);
});

test("51. Numeric binding markers (`1)`, `2)`, fullwidth `1）`) link cross-hour plans, preserve parens, and keep markers only in timeline/details", async (t) => {
  // 1) Late cross-hour execution (`08 喝药:早餐后1)50` + `09 05.15喝药:早餐后1)`), including fullwidth `1）` equivalence
  for (const [planToken, actualToken] of [
    ["喝药:早餐后1)50", "05.15喝药:早餐后1)"],
    ["喝药:早餐后1）50", "05.15喝药:早餐后1)"],
    ["喝药:早餐后1)50", "05.15喝药:早餐后1）"],
  ]) {
    const [day] = parseMultiDayLogs([
      { date: TODAY, content: diary([], ["08 " + planToken, "09 " + actualToken]) },
    ]);
    assert.equal(day.warnings.length, 0, planToken + " / " + actualToken);
    assert.equal(day.events.length, 1, planToken);
    assert.equal(day.events[0].title, "喝药:早餐后");
    assert.equal(day.events[0].linkMarker, "1)");
    assert.equal(formatEventDisplayTitle(day.events[0]), "喝药:早餐后1)");
    assert.equal(day.events[0].startLabel, "09:05");
    assert.equal(day.events[0].endLabel, "09:15");
    assert.equal(day.events[0].planStartDelta, 15);
    assert.equal(day.events[0].planEndDelta, null);
    const enriched = enrichDaysWithCategories([day], TEST_CATEGORIES);
    assert.equal(enriched[0].events[0].classified, true);
    assert.equal(enriched[0].events[0].categoryId, "life");
    // 24h timeline SVG tooltip keeps binding marker
    assert.match(renderDayTimelineSvg(enriched[0]), /喝药:早餐后1\)/);
    // Month ranking / range stats strip binding marker and aggregate under main title
    const agg = aggregateRange(enriched, TEST_CATEGORIES);
    assert.equal(agg.topEvents[0].title, "喝药");
  }

  // 2) Paired parentheses like `运动(1)` are NEVER stripped; `运动(有氧)1)` strips only trailing `1)`; `01)` / `100)` rejected
  const [parenDay] = parseMultiDayLogs([
    {
      date: TODAY,
      content: diary([], [
        "08 00.15运动(1)  20.35运动(有氧)1)  40.50项目01)",
      ]),
    },
  ]);
  assert.equal(parenDay.warnings.length, 0);
  assert.deepEqual(
    parenDay.events.map((e) => [e.title, e.linkMarker, formatEventDisplayTitle(e)]),
    [
      ["运动(1)", null, "运动(1)"],
      ["运动(有氧)", "1)", "运动(有氧)1)"],
      ["项目01)", null, "项目01)"],
    ]
  );

  // 3) Same-day disambiguation, split start/end plan across hours, unmarked bare range does NOT steal `1)`-reserved plan,
  //    and mismatched marker does NOT close an open event of a different segment
  const [multi] = parseMultiDayLogs([
    {
      date: TODAY,
      content: diary([], [
        "08 47.54",
        "09 吃:早餐1)15  喝药:起床00",
        "10 05.20吃:早餐1)  写报告1)30  写报告2)50",
        "11 05.25写报告1).10  30.40写报告2)",
        "14 00.10拿快递1)  拿快递1)20",
      ]),
    },
  ]);
  assert.equal(multi.warnings.length, 0);
  assert.deepEqual(
    multi.events.map((e) => [e.title, e.linkMarker, e.startLabel, e.endLabel, e.planStartDelta, e.planEndDelta]),
    [
      ["喝药:起床", null, "08:47", "08:54", -13, null],
      ["吃:早餐", "1)", "10:05", "10:20", 50, null],
      ["写报告", "1)", "11:05", "11:25", 35, 15],
      ["写报告", "2)", "11:30", "11:40", 40, null],
      ["拿快递", "1)", "14:00", "14:10", -20, null],
    ]
  );

  // 4) Cross-midnight sleep (`23 睡觉1)50` -> next day `00 10睡觉1)` -> `07 .30睡觉`) + open/close & single-point & int
  const crossMid = parseMultiDayLogs([
    { date: "2026-12-12", content: diary([], ["23 睡觉1)50"]) },
    {
      date: "2026-12-13",
      content: diary([], [
        "00 10睡觉1)",
        "07 .30睡觉  洗漱1)50",
        "08 00.05喝水  .12洗漱1)  读书2)50",
        "09 00.05整理  int读书2)  20.30出门",
      ]),
    },
  ]);
  assert.equal(crossMid[1].warnings.length, 0);
  assert.equal(crossMid[1].inBedSleepMin, 440);
  assert.deepEqual(
    crossMid[1].events.map((e) => [e.title, e.linkMarker, e.startLabel, e.endLabel, e.planStartDelta]),
    [
      ["睡觉", "1)", "00:10", "07:30", 20],
      ["喝水", null, "08:00", "08:05", null],
      ["洗漱", "1)", "08:05", "08:12", 15],
      ["整理", null, "09:00", "09:05", null],
      ["读书", "2)", "09:05", "09:20", 15],
      ["出门", null, "09:20", "09:30", null],
    ]
  );

  // 5) reconcilePlans neither duplicates nor deletes `1)`-marked plan tokens (both manual and todo-synced)
  const beforeMark = diary(["- [ ] 喝药:起床0850"], ["08 喝药:起床50"]);
  const snap = planSnapshot(beforeMark, TODAY);
  const markedUnchecked = diary(["- [ ] 喝药:起床0850"], ["08 喝药:起床1)50", "09 05.15喝药:起床1)"]);
  assert.equal(reconcilePlans(markedUnchecked, TODAY, snap).edits.length, 0);
  const markedChecked = diary(["- [x] 喝药:起床0850"], ["08 喝药:起床1)50", "09 05.15喝药:起床1)"]);
  const afterDone = reconcilePlans(markedChecked, TODAY, snap);
  assert.equal(afterDone.edits.length, 0);
  assert.match(afterDone.content, /\n08 喝药:起床1\)50\n/);

  // 6) Editor & Reading view spans keep exact offsets around `1)` / `2）` (after-title only)
  const { plugin } = await mockJournal(t, false, undefined, { initialData: { categories: TEST_CATEGORIES } });
  const line = "09 05.15喝药:起床1).10#生活起居  20.30喝药:午后2）40";
  const content = diary([], [line]);
  const decos = timelineDecorations(plugin, content)
    .map((r) => [r.decoration.class, content.slice(r.from, r.to)]);
  assert.deepEqual(
    decos.filter(([cls]) => cls !== "tj-timeline-line" && cls !== "tj-hour-gutter"),
    [
      ["tj-time-actual", "05.15"],
      ["tj-title-classified", "喝药"],
      ["tj-time-plan", "1)"],
      ["tj-time-plan", ".10"],
      ["tj-inline-tag", "#生活起居"],
      ["tj-time-actual", "20.30"],
      ["tj-title-classified", "喝药"],
      ["tj-time-plan", "2）"],
      ["tj-time-plan", "40"],
    ]
  );
  const parts = [];
  const lineIdx = content.split("\n").indexOf(line);
  plugin.postProcess({
    tagName: "P",
    textContent: line,
    empty() {},
    addClass() {},
    createDiv: () => ({
      setText: (text) => parts.push(["", text]),
      appendText: (text) => parts.push(["", text]),
      createSpan: ({ cls, text }) => parts.push([cls, text]),
    }),
  }, { getSectionInfo: () => ({ text: content, lineStart: lineIdx, lineEnd: lineIdx }) });
  assert.equal(parts.map(([, text]) => text).join(""), line);
  assert.ok(parts.some(([cls, text]) => cls === "tj-title-classified" && text === "喝药"));
  assert.ok(parts.some(([cls, text]) => cls === "tj-time-plan" && text === "1)"));
  assert.ok(parts.some(([cls, text]) => cls === "tj-time-plan" && text === "2）"));
});

test("52. Multi-segment todo splitting (`浇花1)2)3)=0900).1800)2150.2200)`), week/month filtering, carry-over, and export details", async (t) => {
  // 1) Parse multi-segment todo (ASCII and fullwidth) and single-segment bound todo
  const tMulti = parseTaskLine("- [ ] [每日] 浇花1)2)3)=0900).1800)2150.2200)", TODAY, 1);
  assert.equal(tMulti.title, "浇花");
  assert.equal(tMulti.name, "浇花");
  assert.equal(tMulti.plans.length, 3);
  assert.deepEqual(
    tMulti.plans.map((p) => [p.linkMarker, p.start, p.end]),
    [
      ["1)", 9 * 60, null],
      ["2)", null, 18 * 60],
      ["3)", 21 * 60 + 50, 22 * 60],
    ]
  );
  assert.equal(
    "- [ ] [每日] 浇花1)2)3)=0900).1800)2150.2200)".slice(tMulti.planSpan.from, tMulti.planSpan.to),
    "1)2)3)=0900).1800)2150.2200)"
  );

  const tFullwidth = parseTaskLine("- [ ] [每日] 浇花1）2）＝0900）.18:00）", TODAY, 1);
  assert.equal(tFullwidth.title, "浇花");
  assert.deepEqual(
    tFullwidth.plans.map((p) => [p.linkMarker, p.start, p.end]),
    [
      ["1)", 9 * 60, null],
      ["2)", null, 18 * 60],
    ]
  );

  const tSingle = parseTaskLine("- [ ] [每日] 喝药:早餐后1)0850", TODAY, 1);
  assert.equal(tSingle.title, "喝药:早餐后");
  assert.deepEqual(tSingle.plans.map((p) => [p.linkMarker, p.start, p.end]), [["1)", 8 * 60 + 50, null]]);
  assert.equal("- [ ] [每日] 喝药:早餐后1)0850".slice(tSingle.planSpan.from, tSingle.planSpan.to), "1)0850");

  // Incomplete multi-segment edit produces no plans and no planSpan yet, while keeping clean title
  const tIncomplete = parseTaskLine("- [ ] [每日] 浇花1)2)3)=0900).1800)", TODAY, 1);
  assert.equal(tIncomplete.title, "浇花");
  assert.equal(tIncomplete.plans.length, 0);
  assert.equal(tIncomplete.planSpan, null);

  // 2) Sync multi-segment todo into timeline hours, edit one segment, and protect cross-hour linked segment
  const doc0 = diary(
    ["- [ ] [每日] 浇花1)2)3)=0900).1800)2150.2200)", "- [ ] [每日] 喝药:早餐后1)0850"],
    ["08 ", "09 ", "18 ", "21 ", "22 "]
  );
  const sync1 = reconcilePlans(doc0, TODAY);
  assert.match(sync1.content, /\n08 喝药:早餐后1\)50\n/);
  assert.match(sync1.content, /\n09 浇花1\)00\n/);
  assert.match(sync1.content, /\n18 浇花2\)\.00\n/);
  assert.match(sync1.content, /\n21 浇花3\)50\n/);
  assert.match(sync1.content, /\n22 浇花3\)\.00\n/);
  // Idempotent on re-sync & snapshot rebuild
  assert.equal(reconcilePlans(sync1.content, TODAY, sync1.next).edits.length, 0);
  assert.equal(reconcilePlans(sync1.content, TODAY, planSnapshot(sync1.content, TODAY)).edits.length, 0);

  // Same-hour multi-segment (`0910)` + `0940)`) does NOT let segment 1 actual swallow segment 2 plan
  const sameHrDoc = diary(["- [ ] 浇花1)2)=0910)0940)"], ["09 12.18浇花1)10  浇花2)40"]);
  assert.equal(reconcilePlans(sameHrDoc, TODAY, planSnapshot(sameHrDoc, TODAY)).edits.length, 0);
  const sameHrEdited = sameHrDoc.replace("0940)", "0945)");
  const sameHrSync = reconcilePlans(sameHrEdited, TODAY, planSnapshot(sameHrDoc, TODAY));
  assert.match(sameHrSync.content, /\n09 12\.18浇花1\)10  浇花2\)45\n/);
  assert.doesNotMatch(sameHrSync.content, /浇花2\)40/);

  // Updating segment 1 from `0900` to `0915` replaces unlinked `09 浇花1)00` cleanly
  const editedSeg1 = sync1.content.replace("=0900)", "=0915)");
  const sync2 = reconcilePlans(editedSeg1, TODAY, sync1.next);
  assert.match(sync2.content, /\n09 浇花1\)15\n/);
  assert.doesNotMatch(sync2.content, /浇花1\)00/);

  // Executing segment 3 across hours (`21 55浇花3)` -> `22 .08`) calculates both start & end deltas from `21 浇花3)50` & `22 浇花3).00`
  const executedDoc = sync2.content
    .replace("\n21 浇花3)50\n", "\n21 55浇花3)  浇花3)50\n")
    .replace("\n22 浇花3).00\n", "\n22 .08  浇花3).00\n")
    .replace("- [ ] [每日] 浇花1)2)3)=", "- [x] [每日] 浇花1)2)3)=");
  const afterDone = reconcilePlans(executedDoc, TODAY, sync2.next);
  // Linked segment 3 plans remain preserved after checking todo
  assert.match(afterDone.content, /21 55浇花3\)  浇花3\)50/);
  assert.match(afterDone.content, /22 \.08  浇花3\)\.00/);
  const [execDay] = parseMultiDayLogs([{ date: TODAY, content: afterDone.content }]);
  const seg3 = execDay.events.find((e) => e.title === "浇花" && e.linkMarker === "3)");
  assert.ok(seg3);
  assert.equal(seg3.planStartDelta, 5);
  assert.equal(seg3.planEndDelta, 8);
  assert.equal(formatEventDisplayTitle(seg3), "浇花3)");

  // 3) Carry-over: [每日] and [M/N] preserve binding + multi-segment plans (and med A/B swaps cleanly);
  //    unfinished plain todos strip binding + plans back to pure title
  const carried = buildTodayTaskLines(
    [
      {
        date: "2026-12-12",
        content: diary([
          "- [x] [每日] 喝药A1)0850",
          "- [x] [每日] 整理1)2)=1000)2000)",
          "- [x] [1/3] 浇花1)2)=0900)1800)",
          "- [ ] 临时事项1)2)=1400)1500)",
        ]),
      },
    ],
    "2026-12-13",
    "B",
    ""
  );
  assert.deepEqual(carried, [
    "- [ ] [每日] 喝药B1)0850",
    "- [ ] [每日] 整理1)2)=1000)2000)",
    "- [ ] [3/3] 浇花1)2)=0900)1800)",
    "- [ ] 临时事项",
  ]);

  // 4) Week tracking & weekly Markdown filter out binding numbers and merge `浇花` / `浇花1)` / `浇花1)2)3)=...`
  const weekDays = [
    { date: "2026-12-07", tasks: readDiaryTodos(diary(["- [x] [每日] 浇花0900", "- [x] [每日] 喝药:早餐后0850"]), "2026-12-07").tasks },
    { date: "2026-12-08", tasks: readDiaryTodos(diary(["- [x] [每日] 浇花1)2)3)=0900).1800)2150.2200)", "- [x] [每日] 喝药:早餐后1)0850"]), "2026-12-08").tasks },
    { date: "2026-12-09", tasks: readDiaryTodos(diary(["- [ ] [每日] 浇花1)"]), "2026-12-09").tasks },
    { date: "2026-12-10", tasks: [] },
    { date: "2026-12-11", tasks: [] },
    { date: "2026-12-12", tasks: [] },
    { date: "2026-12-13", tasks: [] },
  ];
  const tracking = buildWeekTracking(weekDays, "2026-12-13");
  assert.deepEqual(
    tracking.rows.map((r) => [r.title, r.rate]),
    [
      ["浇花", 67],
      ["喝药:早餐后", 100],
    ]
  );
  const weekMd = buildWeeklyTrackingMarkdown(tracking, { start: "2026-12-07" });
  assert.match(weekMd, /\| 浇花 \| 每日 \|/);
  assert.match(weekMd, /\| 喝药:早餐后 \| 每日 \|/);
  assert.doesNotMatch(weekMd, /浇花1\)|喝药:早餐后1\)/);

  // 5) Month export & month index: monthly ranking strips binding markers, while per-day event details keep them
  const [mDayRaw] = parseMultiDayLogs([
    {
      date: "2026-12-13",
      content: diary(
        ["- [x] [每日] 浇花1)2)=0900)1800)"],
        ["08 50.55喝药:早餐后1)", "09 00.15浇花1)00", "18 05.20浇花2)00"]
      ),
    },
  ]);
  const [mDay] = enrichDaysWithCategories(
    [{ ...mDayRaw, tasks: readDiaryTodos(diary(["- [x] [每日] 浇花1)2)=0900)1800)"]), "2026-12-13").tasks }],
    DEFAULT_CATEGORIES
  );
  const monthIndexMd = buildMonthIndexMarkdown({
    month: "2026-12",
    monthDays: [mDay],
    categories: DEFAULT_CATEGORIES,
    todayStr: "2026-12-13",
  });
  assert.match(monthIndexMd, /\| 浇花 \|/);
  assert.match(monthIndexMd, /\| 喝药 \|/);
  assert.doesNotMatch(monthIndexMd, /浇花1\)|浇花2\)|喝药:早餐后1\)/);

  const payload = buildMonthExportPayload({
    month: "2026-12",
    monthDays: [mDay],
    categories: DEFAULT_CATEGORIES,
    todayStr: "2026-12-13",
  });
  assert.deepEqual(payload.monthSummary.allEvents.map((e) => [e.title, e.count, e.minutes]), [
    ["浇花", 2, 30],
    ["喝药", 1, 5],
  ]);
  assert.equal(payload.days[0].tasks[0].title, "浇花");
  assert.equal(payload.days[0].tasks[0].plans.length, 2);
  const reportHtml = renderMonthReportHtml(payload, [mDay]);
  // Ranking table keeps clean title without binding marker, daily details keep `浇花1)` / `浇花2)` / `喝药:早餐后1)`
  assert.match(reportHtml, /class="event-title[^"]*">浇花1\)<\/span>/);
  assert.match(reportHtml, /class="event-title[^"]*">浇花2\)<\/span>/);
  assert.match(reportHtml, /class="event-title[^"]*">喝药:早餐后1\)<\/span>/);
  assert.doesNotMatch(reportHtml, /<tr><td><span class="dot"[^>]*><\/span>浇花1\)<\/td>/);

  // 6) Editor decorates multi-segment suffix with `tj-time-plan`
  const { plugin } = await mockJournal(t);
  const todoDoc = diary(["- [ ] [每日] 浇花1)2)3)=0900).1800)2150.2200)"], ["09 "]);
  const todoDecos = timelineDecorations(plugin, todoDoc)
    .map((r) => [r.decoration.class, todoDoc.slice(r.from, r.to)]);
  assert.ok(
    todoDecos.some(([cls, txt]) => cls === "tj-time-plan" && txt === "1)2)3)=0900).1800)2150.2200)")
  );
});

test("53. Audit review fixes (#1/#2/#3/#4/#7/#8/#9): trailing V with marker, cross-marker sleep, residual guard, multi-day closest match, int sync, quick-insert protection, dict strip", () => {
  // #1: Titles ending in V/v with explicit binding marker (`看MV1)0850`, `看MV1)=0850)`) sync idempotently
  for (const todoLine of ["- [ ] 看MV1)0850", "- [ ] 看MV1)=0850)"]) {
    const doc = diary([todoLine], ["08 "]);
    const r1 = reconcilePlans(doc, TODAY);
    assert.match(r1.content, /\n08 看MV1\)50\n/, todoLine);
    const r2 = reconcilePlans(r1.content, TODAY, r1.next);
    assert.equal(r2.edits.length, 0, todoLine);
    const r3 = reconcilePlans(r1.content, TODAY, planSnapshot(r1.content, TODAY));
    assert.equal(r3.edits.length, 0, todoLine);
  }
  const mvParsed = parseEventToken("看MV1)50", 8);
  assert.equal(mvParsed.kind, "plan-only");
  assert.equal(mvParsed.title, "看MV");
  assert.equal(mvParsed.linkMarker, "1)");
  assert.equal(mvParsed.planStartMin, 50);

  // #2: Cross-day sleep closes even when start/end carry different numeric markers (`23 50睡觉1)` -> `07 .30睡觉2)`)
  const sleepCrossMarker = parseMultiDayLogs([
    { date: "2026-12-12", content: diary([], ["23 50睡觉1)"]) },
    { date: "2026-12-13", content: diary([], ["07 .30睡觉2)"]) },
  ]);
  assert.equal(sleepCrossMarker[1].warnings.length, 0);
  assert.equal(sleepCrossMarker[1].inBedSleepMin, 460);
  assert.equal(sleepCrossMarker[1].events[0].durationMin, 460);

  // #3: Unmarked todo edit (`0940` -> `0945`) does NOT borrow a different-time cross-hour linked `浇花1)10`
  const mixedDoc = diary(["- [ ] 浇花0940"], ["09 浇花1)10  浇花40", "10 05.15浇花1)"]);
  const mixedSnap = planSnapshot(mixedDoc, TODAY);
  const editedMixed = mixedDoc.replace("浇花0940", "浇花0945");
  const mixedSync = reconcilePlans(editedMixed, TODAY, mixedSnap);
  assert.match(mixedSync.content, /\n09 浇花1\)10  浇花45\n/);
  assert.doesNotMatch(mixedSync.content, /浇花40/);

  // #4: Two consecutive days with `23 睡觉1)50` bind `00 10睡觉1)` to previous night (+20m), preserving tonight's slot
  const twoNightSleep = parseMultiDayLogs([
    { date: "2026-12-12", content: diary([], ["23 睡觉1)50"]) },
    { date: "2026-12-13", content: diary([], ["00 10睡觉1)", "07 .30睡觉1)", "23 睡觉1)50"]) },
    { date: "2026-12-14", content: diary([], ["00 05睡觉1)", "07 .20睡觉"]) },
  ]);
  assert.equal(twoNightSleep[1].warnings.length, 0);
  assert.equal(twoNightSleep[1].events[0].planStartDelta, 20);
  assert.equal(twoNightSleep[1].inBedSleepMin, 440);
  assert.equal(twoNightSleep[2].warnings.length, 0);
  assert.equal(twoNightSleep[2].events[0].planStartDelta, 15);
  assert.equal(twoNightSleep[2].inBedSleepMin, 435);

  // #7: `reconcilePlans` recognizes `int` interpolated events (`09 int复习1)00`) without duplicating `复习1)00`
  const intDoc = diary(["- [ ] 复习1)0900"], ["08 50.55出门", "09 int复习1)00  20.30回家"]);
  const intSync = reconcilePlans(intDoc, TODAY, planSnapshot(intDoc, TODAY));
  assert.equal(intSync.edits.length, 0);
  assert.equal((intSync.content.match(/复习1\)00/g) || []).length, 1);

  // #8: Quick start insert with cursor on a cross-hour linked plan (`09 浇花1)10` linked by `08 50.58浇花1)`) preserves it
  const linkedQuickDoc = diary([], ["08 50.58浇花1)", "09 浇花1)10"]);
  const lineIdx09 = linkedQuickDoc.split("\n").indexOf("09 浇花1)10");
  const quickRes = applyQuickTimeInsert(linkedQuickDoc, new Date(2026, 11, 13, 9, 7, 0), "start", "", {
    cursor: { line: lineIdx09, ch: 4 },
  });
  assert.match(quickRes.content, /\n09 07  浇花1\)10\n/);

  // #9: Dictionary title normalization strips trailing binding marker before extracting main title
  assert.equal(extractMainTitle(stripTrailingLinkMarker("写作业1)").cleanPrefix), "写作业");
  assert.equal(extractMainTitle(stripTrailingLinkMarker("喝药:早餐后2）").cleanPrefix), "喝药");
  assert.equal(extractMainTitle(stripTrailingLinkMarker("运动(1)").cleanPrefix), "运动(1)");
});

test("54. Countdown [N] and fraction interval [M/N]: rollover, early done, midnight close skip, plan sync gate, week tracking, and inactive gray styling", async (t) => {
  // 1) [N] countdown decrements daily, converts to plain once task at 0 (preserving plan), drops plan on subsequent plain carry, stops on early completion
  const d1 = {
    date: "2026-12-10",
    content: diary([
      "- [ ] [3] 交房租0900",
      "- [ ] [1] 寄快递1400",
      "- [x] [2] 提前办完1000",
    ]),
  };
  const d2Lines = buildTodayTaskLines([d1], "2026-12-11", "A", "");
  assert.deepEqual(d2Lines, [
    "- [ ] [2] 交房租0900",
    "- [ ] 寄快递1400",
  ]);
  // Missing 2 days (12-10 -> 12-13): [3] hits 0 and becomes plain once task preserving plan
  const gapLines = buildTodayTaskLines([d1], "2026-12-13", "A", "");
  assert.deepEqual(gapLines, [
    "- [ ] 交房租0900",
    "- [ ] 寄快递1400",
  ]);
  // Once converted to plain task, unfinished next-day carry drops plan as usual
  const d3Lines = buildTodayTaskLines([{ date: "2026-12-11", content: diary(d2Lines) }], "2026-12-12", "A", "");
  assert.deepEqual(d3Lines, [
    "- [ ] [1] 交房租0900",
    "- [ ] 寄快递",
  ]);

  // 2) [M/N] fraction cycle: sleep decrements, active [1/N] holds until checked, checked resets to [N/N], early done on [M/N] resets to [N/N], gap days advance cleanly
  const f1 = {
    date: "2026-12-10",
    content: diary([
      "- [ ] [3/3] 浇花1)2)=0900)1800)",
      "- [x] [2/3] 提前换滤芯0830",
      "- [-] [1/3] 拖地1500",
      "- [x] [1/3] 洗床单1100",
    ]),
  };
  assert.deepEqual(buildTodayTaskLines([f1], "2026-12-11", "A", ""), [
    "- [ ] [2/3] 浇花1)2)=0900)1800)",
    "- [ ] [3/3] 提前换滤芯0830",
    "- [ ] [1/3] 拖地1500",
    "- [ ] [3/3] 洗床单1100",
  ]);
  // 2-day gap (12-10 -> 12-12): [3/3]->[1/3], early [x] [2/3]->[2/3], missed [1/3]->[1/3], done [1/3]->[2/3]
  assert.deepEqual(buildTodayTaskLines([f1], "2026-12-12", "A", ""), [
    "- [ ] [1/3] 浇花1)2)=0900)1800)",
    "- [ ] [2/3] 提前换滤芯0830",
    "- [ ] [1/3] 拖地1500",
    "- [ ] [2/3] 洗床单1100",
  ]);

  // 3) closePendingTasks skips inactive [N] and [M/N] (M > 1), but crosses active [1/N] and plain/daily tasks
  const closeDoc = diary([
    "- [ ] [2] 交房租0900",
    "- [ ] [2/3] 浇花0900",
    "- [ ] [1/3] 拖地1500",
    "- [ ] 普通任务",
  ]);
  const closed = closePendingTasks(closeDoc, "2026-12-12");
  assert.match(closed.content, /- \[ \] \[2\] 交房租0900/);
  assert.match(closed.content, /- \[ \] \[2\/3\] 浇花0900/);
  assert.match(closed.content, /- \[-\] \[1\/3\] 拖地1500/);
  assert.match(closed.content, /- \[-\] 普通任务/);

  // 4) reconcilePlans skips inactive [N] and [M/N] (M > 1), syncs active [1/N] (including multi-segment)
  const syncDoc = diary(
    [
      "- [ ] [2] 交房租0900",
      "- [ ] [2/3] 换床单1000",
      "- [ ] [1/3] 浇花1)2)=0900)1800)",
    ],
    ["09 ", "10 ", "18 "]
  );
  const synced = reconcilePlans(syncDoc, TODAY);
  assert.match(synced.content, /\n09 浇花1\)00\n/);
  assert.match(synced.content, /\n18 浇花2\)00\n/);
  assert.doesNotMatch(synced.content, /\n(?:09|10|18) .*(?:交房租|换床单)/);

  // 5) buildWeekTracking ignores [N] and uncompleted sleeping [M/N], counts active [1/N] and early-completed [M/N], labels as `每N天`
  const weekDays = [
    { date: "2026-12-07", tasks: readDiaryTodos(diary(["- [ ] [3/3] 浇花", "- [ ] [2] 交房租"]), "2026-12-07").tasks },
    { date: "2026-12-08", tasks: readDiaryTodos(diary(["- [ ] [2/3] 浇花"]), "2026-12-08").tasks },
    { date: "2026-12-09", tasks: readDiaryTodos(diary(["- [x] [1/3] 浇花"]), "2026-12-09").tasks },
    { date: "2026-12-10", tasks: readDiaryTodos(diary(["- [ ] [3/3] 浇花"]), "2026-12-10").tasks },
    { date: "2026-12-11", tasks: readDiaryTodos(diary(["- [x] [2/3] 浇花"]), "2026-12-11").tasks },
    { date: "2026-12-12", tasks: readDiaryTodos(diary(["- [-] [1/3] 拖地"]), "2026-12-12").tasks },
    { date: "2026-12-13", tasks: [] },
  ];
  const tracking = buildWeekTracking(weekDays, "2026-12-13");
  assert.equal(tracking.rows.length, 2);
  assert.equal(tracking.rows[0].title, "浇花");
  assert.equal(tracking.rows[0].label, "每3天");
  assert.deepEqual(tracking.rows[0].cells.map((c) => c.state), [
    "none", "none", "done", "none", "done", "none", "none",
  ]);
  assert.equal(tracking.rows[0].rate, 100);
  assert.equal(tracking.rows[1].title, "拖地");
  assert.equal(tracking.rows[1].label, "每3天");
  assert.equal(tracking.rows[1].rate, 0);

  // 6) Editor decorates inactive [N] and [M/N] (M > 1) lines with `tj-task-inactive`, uses `tj-task-delay` for [N], leaves active [1/N] bright
  const { plugin } = await mockJournal(t);
  const decoDoc = diary([
    "- [ ] [3] 交房租0900",
    "- [ ] [2/3] 换床单1000",
    "- [ ] [1/3] 浇花0900",
  ], ["09 "]);
  const decos = timelineDecorations(plugin, decoDoc);
  const lineStart = (substr) => decoDoc.indexOf(substr);
  const hasLineClass = (substr, cls) =>
    decos.some((r) => r.from === lineStart(substr) && r.to === lineStart(substr) && r.decoration.class === cls);
  assert.equal(hasLineClass("- [ ] [3] 交房租0900", "tj-task-inactive"), true);
  assert.equal(hasLineClass("- [ ] [2/3] 换床单1000", "tj-task-inactive"), true);
  assert.equal(hasLineClass("- [ ] [1/3] 浇花0900", "tj-task-inactive"), false);
  assert.ok(decos.some((r) => r.decoration.class?.includes("tj-task-delay") && decoDoc.slice(r.from, r.to) === "["));
  assert.ok(!decos.some((r) => r.decoration.class?.includes("tj-task-countdown") && decoDoc.slice(r.from, r.to) === "["));
});

test("55. CM6 external set reload blocks 0.6s plan sync race, refreshes snapshot, invalidates stale reads, keeps local edits working", async (t) => {
  const editorInfoField = Symbol("editorInfoField");
  const makeDoc = (content) => {
    let offset = 0;
    const lines = content.split("\n").map((text, index) => {
      const line = { text, number: index + 1, from: offset, to: offset + text.length };
      offset = line.to + 1;
      return line;
    });
    return {
      lines: lines.length,
      length: content.length,
      line: (number) => lines[number - 1],
      lineAt: (pos) => lines.find((line) => pos >= line.from && pos <= line.to) || lines.at(-1),
      toString: () => content,
    };
  };
  const makeTx = (userEvent, docChanged = true) => ({
    docChanged,
    effects: [],
    isUserEvent: (ev) => Boolean(userEvent) && (userEvent === ev || userEvent.startsWith(ev + ".")),
  });
  const createHarness = async (initialContent) => {
    const timers = new Map();
    let timerId = 0;
    const env = await mockJournal(t, false, {
      setTimeout(callback, delay) {
        timers.set(++timerId, { callback, delay });
        return timerId;
      },
      clearTimeout(id) { timers.delete(id); },
    }, { editorInfoField });
    const file = env.note(env.plugin.todayPaths(TODAY).diary, initialContent);
    await env.leaf.openFile(file);
    env.leaf.view.dirty = false;
    env.leaf.view.saving = false;
    env.leaf.view.editor.cm = {};
    env.app.workspace.setActiveLeaf(env.leaf);
    const viewPlugin = new env.plugin.editorExtension({
      state: {
        doc: makeDoc(initialContent),
        field: (field) => (field === editorInfoField ? env.leaf.view : undefined),
      },
      visibleRanges: [{ from: 0, to: initialContent.length }],
    });
    const dispatchUpdate = ({ content, txs, docChanged = true, selectionSet = false }) => {
      viewPlugin.update({
        docChanged,
        selectionSet,
        viewportChanged: false,
        transactions: txs,
        state: {
          doc: makeDoc(content),
          field: (field) => (field === editorInfoField ? env.leaf.view : undefined),
        },
        view: {
          state: {
            doc: makeDoc(content),
            field: (field) => (field === editorInfoField ? env.leaf.view : undefined),
          },
          visibleRanges: [{ from: 0, to: content.length }],
        },
      });
    };
    const planTimers = () => [...timers.values()].filter((timer) => timer.delay === 600);
    const firePlanTimer = async () => {
      const entry = [...timers].find(([, timer]) => timer.delay === 600);
      if (!entry) return false;
      timers.delete(entry[0]);
      entry[1].callback();
      await env.plugin._diaryQueue;
      return true;
    };
    return { ...env, file, dispatchUpdate, planTimers, firePlanTimer };
  };

  // 1) Single & repeated external `set` reloads (with intermediate unsynced state + selectionSet drift):
  //    never schedule 0.6s plan sync, refresh watched.previous synchronously, invalidate stale async read, clear old retry
  const initial = diary(["- [ ] 拿快递1400"], ["14 拿快递00"]);
  const h1 = await createHarness(initial);
  let resolveStaleRead;
  const origCachedRead = h1.app.vault.cachedRead;
  h1.app.vault.cachedRead = (f) => {
    if (f.path === h1.file.path) {
      return new Promise((resolve) => { resolveStaleRead = resolve; });
    }
    return origCachedRead(f);
  };
  // Kick off an in-flight async snapshot read & set a stale retry flag on clean view
  h1.plugin.refreshWatchedPlanSnapshot(h1.file);
  h1.plugin._watchedDiary.retry = true;

  const syncedV1 = diary(["- [ ] 拿快递1430"], ["14 拿快递00"]); // intermediate unsynced save point
  h1.dispatchUpdate({ content: syncedV1, txs: [makeTx("set")], selectionSet: true });
  assert.equal(h1.planTimers().length, 0);
  assert.equal(h1.plugin._watchedDiary.retry, false);
  assert.equal(h1.plugin._watchedDiary.previous.get(14), undefined);

  const syncedV2 = diary(["- [ ] 拿快递1430", "- [ ] 看书1510"], ["14 拿快递30", "15 看书10"]);
  h1.dispatchUpdate({ content: syncedV2, txs: [makeTx("set")], selectionSet: true });
  assert.equal(h1.planTimers().length, 0);
  assert.deepEqual([...h1.plugin._watchedDiary.previous.get(14).keys()], ["拿快递30"]);
  assert.deepEqual([...h1.plugin._watchedDiary.previous.get(15).keys()], ["看书10"]);

  // Resolving stale async read MUST NOT overwrite the newer synchronous external snapshot
  resolveStaleRead(initial);
  await new Promise(setImmediate);
  assert.deepEqual([...h1.plugin._watchedDiary.previous.get(14).keys()], ["拿快递30"]);
  assert.deepEqual([...h1.plugin._watchedDiary.previous.get(15).keys()], ["看书10"]);

  // 2) Real local edits after external reload (input.type, no userEvent programmatic edit, undo) trigger 0.6s sync using fresh baseline
  for (const [label, userEvent] of [["input.type", "input.type"], ["none", null], ["undo", "undo"]]) {
    const base = diary(["- [ ] 拿快递1430"], ["14 拿快递30"]);
    const h2 = await createHarness(base);
    const external = diary(["- [ ] 拿快递1445"], ["14 拿快递45"]);
    h2.dispatchUpdate({ content: external, txs: [makeTx("set")], selectionSet: true });
    assert.equal(h2.planTimers().length, 0, label);
    // Replace editor buffer with synced content + user edit changing 1445 -> 1450
    const editor = h2.leaf.view.editor;
    const prevLines = editor.getValue().split("\n");
    editor.replaceRange(
      external.replace("1445", "1450"),
      { line: 0, ch: 0 },
      { line: prevLines.length - 1, ch: prevLines.at(-1).length }
    );
    h2.dispatchUpdate({ content: editor.getValue(), txs: [makeTx(userEvent)] });
    assert.equal(h2.planTimers().length, 1, label);
    assert.equal(await h2.firePlanTimer(), true, label);
    assert.match(editor.getValue(), /\n14 拿快递50\n/, label);
    assert.doesNotMatch(editor.getValue(), /拿快递45/, label);
  }

  // 3) External `set` while local edit is uncommitted (`_planTimer` active OR `view.dirty === true`) MUST preserve local `watched.previous`
  const h3 = await createHarness(diary(["- [ ] 拿快递1400"], ["14 拿快递00"]));
  await new Promise(setImmediate); // flush initial cachedRead
  const baselineBefore = h3.plugin._watchedDiary.previous;
  assert.deepEqual([...baselineBefore.get(14).keys()], ["拿快递00"]);
  const revBefore = h3.plugin._watchedDiary.snapshotRev;
  h3.plugin.schedulePlanSync(); // _planTimer active
  h3.dispatchUpdate({
    content: diary(["- [ ] 拿快递1450"], ["14 拿快递00"]),
    txs: [makeTx("set")],
    selectionSet: true,
  });
  assert.equal(h3.plugin._watchedDiary.previous, baselineBefore);
  assert.equal(h3.plugin._watchedDiary.snapshotRev, revBefore);

  h3.plugin.clearPlanTimer();
  h3.leaf.view.dirty = true;
  h3.plugin._watchedDiary.retry = true;
  h3.dispatchUpdate({
    content: diary(["- [ ] 拿快递1455"], ["14 拿快递05"]),
    txs: [makeTx("set")],
    selectionSet: true,
  });
  assert.equal(h3.plugin._watchedDiary.previous, baselineBefore);
  assert.equal(h3.plugin._watchedDiary.snapshotRev, revBefore);
  assert.equal(h3.plugin._watchedDiary.retry, true);

  // 4) When editor.cm AND editorInfoField exist, workspace.on("editor-change") must NOT bypass CM6 filter
  const h4 = await createHarness(diary(["- [ ] 拿快递1400"], ["14 拿快递00"]));
  assert.equal(h4.planTimers().length, 0);
  h4.workspaceEvents.get("editor-change")(h4.leaf.view.editor, h4.leaf.view);
  assert.equal(h4.planTimers().length, 0);
});

test("56. Auto-close pendingOpen by next dated start and renderDonutSvg exact path sectors", () => {
  // 1) Screenshot 1 scenario: `09 29编程` auto-closes at `10 31.38喝药:早餐后1)`
  const [shot1] = parseMultiDayLogs([
    {
      date: TODAY,
      content: diary(
        [],
        [
          "08 17.21起床.30  .36洗漱  47.54",
          "09 喝药:起床00  00.09吃:早餐15  int刷手机  29编程  喝药:早餐后1).40",
          "10 31.38喝药:早餐后1)",
        ]
      ),
    },
  ]);
  assert.equal(shot1.warnings.length, 0);
  const coding = shot1.events.find((e) => e.title === "编程");
  const med = shot1.events.find((e) => e.title === "喝药:早餐后");
  assert.ok(coding);
  assert.equal(coding.startLabel, "09:29");
  assert.equal(coding.endLabel, "10:31");
  assert.equal(coding.durationMin, 62);
  assert.equal(coding.raw, "29编程");
  assert.ok(med);
  assert.equal(med.startLabel, "10:31");
  assert.equal(med.endLabel, "10:38");
  assert.equal(med.durationMin, 7);
  assert.equal(med.linkMarker, "1)");
  assert.equal(med.planEndDelta, 58);

  // 2) Consecutive open starts (`09 29编程` -> `10 31开会` -> `11 .00`)
  const [chain] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["09 29编程", "10 31开会", "11 .00"]) },
  ]);
  assert.equal(chain.warnings.length, 0);
  assert.deepEqual(
    chain.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin]),
    [
      ["编程", "09:29", "10:31", 62],
      ["开会", "10:31", "11:00", 29],
    ]
  );

  // 3) Bare cross-hour range closes preceding pendingOpen (`08 20看书  47.54` + `09 喝药0`)
  const [bareClose] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 20看书  47.54", "09 喝药00"]) },
  ]);
  assert.equal(bareClose.warnings.length, 0);
  assert.deepEqual(
    bareClose.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin]),
    [
      ["看书", "08:20", "08:47", 27],
      ["喝药", "08:47", "08:54", 7],
    ]
  );

  // 4) Cross-day sleep interrupted by closed event (`23 50睡觉` -> `03 10.15上厕所` -> `08 .00睡觉`)
  const crossSleep = parseMultiDayLogs([
    { date: "2026-12-12", content: diary([], ["23 50睡觉"]) },
    { date: "2026-12-13", content: diary([], ["03 10.15上厕所", "08 .00睡觉"]) },
  ]);
  assert.equal(crossSleep[1].warnings.length, 0);
  assert.deepEqual(
    crossSleep[1].events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin]),
    [
      ["睡觉", "前日 23:50", "03:10", 200],
      ["上厕所", "03:10", "03:15", 5],
      ["睡觉", "03:15", "08:00", 285],
    ]
  );

  // 5) Reversed open start still warns without producing negative duration (`09 40编程  10.20喝水`? / `09 40编程  10喝水`)
  const [revStart] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["09 40编程  10喝水 .20"]) },
  ]);
  assert.equal(revStart.warnings.length, 1);
  assert.equal(revStart.events.every((e) => e.durationMin >= 0), true);
  assert.deepEqual(
    revStart.events.map((e) => [e.title, e.durationMin]),
    [["喝水", 10]]
  );

  // 6) `int` and `.mm异名事项` must NOT auto-close pendingOpen by swallowing intermediate events
  const [intGuard] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 10写字 int编程  52.58早餐"]) },
  ]);
  assert.ok(intGuard.warnings.length >= 1);
  assert.deepEqual(intGuard.events.map((e) => e.title), ["早餐"]);

  const [diffDot] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 10写字 .30喝水"]) },
  ]);
  assert.equal(diffDot.warnings.length, 1);
  assert.deepEqual(
    diffDot.events.map((e) => [e.title, e.durationMin, e.hasReliableStart]),
    [["喝水", 0, false]]
  );

  // 7) renderDonutSvg uses exact <path> sectors without stroke-dasharray/dashoffset for multi-slice
  const multiSvg = renderDonutSvg(
    [
      { name: "饮食起居", minutes: 300, percent: 20.8, color: "#509C8B" },
      { name: "专注投入", minutes: 202, percent: 14.0, color: "#3B82B8" },
      { name: "未记录", minutes: 938, percent: 65.1, color: "#CBD5E1" },
    ],
    "总覆盖",
    "24h"
  );
  assert.equal((multiSvg.match(/<path /g) || []).length, 3);
  assert.equal(multiSvg.includes("stroke-dasharray"), false);
  assert.equal(multiSvg.includes("stroke-dashoffset"), false);
  assert.equal(multiSvg.includes("rotate(-90"), false);
  assert.equal((multiSvg.match(/A 71 71 0 0 1 /g) || []).length, 4); // >180鎺?`未记录` split into 2 outer arcs
  assert.match(multiSvg, /<title>未记录: 15h38m \(65\.1%\)<\/title>/);

  // Near-100% extreme slice (99.9% + 0.1%) still uses split <path> without dasharray
  const extremeSvg = renderDonutSvg(
    [
      { name: "主类", minutes: 999, percent: 99.9, color: "#3B82B8" },
      { name: "极短", minutes: 1, percent: 0.1, color: "#CBD5E1" },
    ],
    "总计",
    "16h40m"
  );
  assert.equal((extremeSvg.match(/<path /g) || []).length, 2);
  assert.equal(extremeSvg.includes("stroke-dasharray"), false);
  assert.equal((extremeSvg.match(/A 71 71 0 0 1 /g) || []).length, 3);

  // Single 100% slice renders plain <circle> without stroke-dasharray
  const singleSvg = renderDonutSvg(
    [{ name: "专注投入", minutes: 120, percent: 100, color: "#3B82B8" }],
    "总计",
    "2h"
  );
  assert.equal(singleSvg.includes("<path "), false);
  assert.equal(singleSvg.includes("stroke-dasharray"), false);
  assert.match(singleSvg, /<circle cx="84" cy="84" r="60" fill="none" stroke="#3B82B8" stroke-width="22"><title>专注投入: 2h \(100%\)<\/title><\/circle>/);
});

function timelineSpan(start, end) {
  return { startMinOfDay: start, endMinOfDay: end, durationMin: end - start, title: "事项" };
}

test("Day timeline shares segment identity across noon and keeps pointer head symmetric on midline", () => {
  const { padL, trackW, height, barH, midY, rows } = DAY_TIMELINE_LAYOUT;
  const noon = timelineSpan(690, 750);
  const day = { dayBarSegments: [timelineSpan(1, 1), noon] };
  const svg = renderDayTimelineSvg(day);
  assert.equal(svg.match(/class="tj-timeline-seg" data-seg-index="0"/g).length, 2);
  assert.match(svg, /<g class="tj-timeline-pointer" aria-hidden="true" hidden><line [^>]+><line [^>]+><circle /);
  // Symmetric midline between upper and lower tracks
  assert.equal(midY - (rows[0].barY + barH), rows[1].barY - midY);
  const at = (x, y) => resolveDayTimelinePointer(day, x, y);
  const upper = at(999, 10), lower = at(-20, 100);
  assert.equal(upper.svgX, padL + trackW);
  assert.equal(lower.svgX, padL);
  assert.equal(at(-1, 0).timeLabel, "00:00");
  assert.equal(at(999, 130).timeLabel, "24:00");
  assert.equal(at(padL + trackW / 2, midY - 1).minute, 360);
  assert.equal(at(padL + trackW / 2, midY).minute, 1080);
  // Upper pointer spans top edge (0) to midline; lower pointer spans midline to bottom edge (height)
  assert.equal(upper.headY, midY);
  assert.equal(lower.headY, midY);
  assert.equal(upper.connectY, 0);
  assert.equal(lower.connectY, height);
  assert.equal(upper.y1, 0);
  assert.equal(upper.y2, midY);
  assert.equal(lower.y1, midY);
  assert.equal(lower.y2, height);
  for (const p of [upper, lower]) {
    assert.equal(p.segment, noon);
    assert.equal(p.timeLabel, "12:00");
    assert.ok(p.y2 - p.y1 > 2 * barH);
  }
});

test("Timeline uses continuous minutes, shorter overlaps and later ties before endpoint fallback", () => {
  const { padL, trackW } = DAY_TIMELINE_LAYOUT;
  const day = { events: [timelineSpan(60, 61), timelineSpan(60, 61), timelineSpan(30, 90), timelineSpan(90, 200)] };
  const at = (minute) => resolveDayTimelinePointer(day, padL + minute / 720 * trackW, 30);
  assert.equal(at(59.99).segmentIndex, 2);
  assert.equal(at(60).segmentIndex, 1);
  assert.equal(at(60.99).segmentIndex, 1);
  assert.equal(at(60.99).timeLabel, "01:00");
  assert.equal(at(61).segmentIndex, 2);
  assert.equal(at(90).segmentIndex, 3);
  assert.equal(at(200).segmentIndex, 3);
  assert.equal(at(200.01).segment, null);
});

test("Timeline gaps span noon and touch lock changes only within the other track tolerance", () => {
  const { padL, trackW, barH, rows } = DAY_TIMELINE_LAYOUT;
  const day = { events: [timelineSpan(960, 980), timelineSpan(600, 660), timelineSpan(700, 700)] };
  const at = (y, lockedRowIndex) => resolveDayTimelinePointer(day, padL + trackW, y, { lockedRowIndex });
  assert.deepEqual(at(rows[0].barY + 4, null).gap, {
    startMin: 660, endMin: 960, startLabel: "11:00", endLabel: "16:00", durationMin: 300,
  });
  assert.equal(at(rows[1].barY - 3, 0).rowIndex, 0);
  assert.equal(at(rows[1].barY - 2, 0).rowIndex, 1);
  assert.equal(at(rows[1].barY + barH + 2, 0).rowIndex, 1);
  assert.equal(at(rows[1].barY + barH + 3, 0).rowIndex, 0);
  assert.equal(at(rows[0].barY + barH + 3, 1).rowIndex, 1);
  assert.equal(at(rows[0].barY + barH + 2, 1).rowIndex, 0);
  assert.equal(at(rows[0].barY - 3, 1).rowIndex, 1);
  assert.equal(at(rows[1].barY + 10).gap.endLabel, "24:00");
  assert.equal(resolveDayTimelinePointer({}, 0, 0).gap.durationMin, 1440);
});

test("Overlapping timeline entries warn and are skipped without corrupting anchors", () => {
  // 1) Explicit range starting before previous end (`12.50编程` overlaps `10.20吃早餐`
  const [explicitOverlap] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["09 10.20吃早餐  12.50编程 .55喝水"]) },
  ]);
  assert.equal(explicitOverlap.warnings.length, 1);
  assert.match(explicitOverlap.warnings[0].reason, /时间重叠/);
  assert.deepEqual(
    explicitOverlap.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin]),
    [
      ["吃早餐", "09:10", "09:20", 10],
      ["喝水", "09:20", "09:55", 35],
    ]
  );

  // 2) Open start starting before previous end (`15看书` overlaps `10.20吃早餐`
  const [openOverlap] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["09 10.20吃早餐  15看书  30.40散步"]) },
  ]);
  assert.equal(openOverlap.warnings.length, 1);
  assert.match(openOverlap.warnings[0].reason, /时间重叠/);
  assert.deepEqual(
    openOverlap.events.map((e) => [e.title, e.startLabel, e.endLabel]),
    [
      ["吃早餐", "09:10", "09:20"],
      ["散步", "09:30", "09:40"],
    ]
  );

  // 3) Cross-hour bare range overlapping previous end (`52.58` overlaps `50.55甲`)
  const [bareOverlap] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 50.55甲  52.58", "09 乙00"]) },
  ]);
  assert.equal(bareOverlap.warnings.length, 1);
  assert.match(bareOverlap.warnings[0].reason, /时间重叠/);
  assert.deepEqual(
    bareOverlap.events.map((e) => [e.title, e.startLabel, e.endLabel]),
    [["甲", "08:50", "08:55"]]
  );
});

const parseUpDay = (...hours) => parseMultiDayLogs([{ date: TODAY, content: diary([], hours) }])[0];
const upPairsFor = (...hours) => {
  const rows = hours.map((text, lineNumber) => ({ text, lineNumber, ...tokenizeHourLineWithSpans(text) }));
  return findUpRefPairs(rows, findCrossHourBareRangePairs(rows));
};

test("↑ supports bare and named actuals with precise title, suffix and category offsets", () => {
  const line = " 09：05.15↑.20#饮食起居  05喝药:早餐后↑30  .15读书↑  15.↑  int倒水↑#饮食起居  int↑  05↑  05.15倒水↑10.20";
  const tokens = tokenizeHourLineWithSpans(line).tokens;
  assert.deepEqual(tokens.map((t) => [t.actualRaw, t.title, t.planRaw, t.tagRaw]), [
    ["05.15", "", ".20", "#饮食起居"], ["05", "喝药:早餐后", "30", ""],
    [".15", "读书", "", ""], ["15.", "", "", ""],
    ["int", "倒水", "", "#饮食起居"], ["int", "", "", ""],
    ["05", "", "", ""], ["05.15", "倒水", "10.20", ""],
  ]);
  for (const t of tokens) {
    assert.equal(t.upRef, true);
    assert.equal(t.linkMarker, null);
    let cursor = t.span.from;
    for (const [span, text] of [[t.actualSpan, t.actualRaw], [t.titleSpan, t.title],
      [t.upRefSpan, "↑"], [t.planSpan, t.planRaw], [t.tagSpan, t.tagRaw]]) {
      if (!span) { assert.equal(text, ""); continue; }
      assert.equal(span.from, cursor);
      assert.equal(line.slice(span.from, span.to), text);
      cursor = span.to;
    }
    assert.equal(cursor, t.span.to);
  }
  for (const raw of ["↑", "↑30", "倒水↑30", "读书↑.20#学习"]) {
    assert.equal(parseEventToken(raw, 9).reason, "缺少时间戳前缀");
  }
  for (const raw of ["05.15↑↑", "05.15喝↑水", "05.15喝药1)↑", "int喝药↑1）", ".15↑#生活↑", "05↑1)"]) {
    assert.equal(parseEventToken(raw, 9).kind, "warning", raw);
    assert.match(parseEventToken(raw, 9).reason, /↑/);
  }
  assert.equal(parseEventToken("05读书(1)↑", 9).title, "读书(1)");
  assert.equal(validateProjectShortName("倒↑水").valid, false);
});

test("↑ consumes nearest earlier hours left to right, exact titles before main titles", () => {
  const day = parseUpDay(
    "00 读书15", "07 甲45  乙10", "08 读书：小说30#饮食起居  读书:论文40  丙50",
    "09 00.05读书↑  05.10读书↑  10.15读书:论文↑#工作  15.20↑  20.25↑  25.30↑  30.35↑  丁40", "10 戊10"
  );
  assert.deepEqual(day.events.map((e) => [e.title, e.inlineCategory, e.planStartDelta]), [
    ["读书", null, 525], ["读书：小说", "饮食起居", 35], ["读书:论文", "工作", 30],
    ["丙", null, 25], ["甲", null, 95], ["乙", null, 135],
  ]);
  assert.equal(day.warnings.length, 1);
  assert.equal(day.warnings[0].reason, "找不到更早时段对应的未完成计划事项");
  assert.equal(day.latestTimelineMin, 9 * 60 + 35);
  const exactOnly = parseUpDay("08 喝药:晚餐后40", "09 00.05喝药:早餐后↑  05.10↑");
  assert.deepEqual(exactOnly.events.map((e) => e.title), ["喝药:早餐后", "喝药:晚餐后"]);
  assert.equal(exactOnly.warnings.length, 1);
});

test("↑ merges split plans, keeps absolute deviations and honors local overrides", () => {
  const rows = ["08 写报告50#工作", "09 写报告.20", "10 05.30↑"];
  const day = parseUpDay(...rows);
  assert.deepEqual(day.warnings, []);
  const [event] = day.events;
  assert.deepEqual([event.title, event.inlineCategory, event.planStartDelta, event.planEndDelta],
    ["写报告", "工作", 75, 70]);
  const pairs = upPairsFor(...rows);
  assert.deepEqual([...pairs.byPlanToken.keys()].map((t) => t.raw), ["写报告50#工作", "写报告.20"]);
  assert.equal(pairs.byRefToken.size, 1);
  const other = parseUpDay("07 甲50", "08 甲00.40", "09 甲.30", "10 05.15↑  15.25↑.20#学习  25.30↑");
  assert.deepEqual(other.events.map((e) => [e.planStartDelta, e.planEndDelta, e.inlineCategory]),
    [[null, 45, null], [135, 5, "学习"], [155, null, null]]);
});

test("↑ handles open and closing actuals, legacy end points and interpolated spans", () => {
  const day = parseUpDay("08 甲10  乙20  丙30  丁40  戊50  己55", "09 00↑  .05  05乙  .10↑  15.↑  int丁↑  25戊↑  35.40收尾  int↑  50.55结束");
  assert.deepEqual(day.warnings, []);
  assert.deepEqual(day.events.map((e) => [e.title, e.durationMin, e.planStartDelta]), [
    ["甲", 5, 50], ["乙", 5, 45], ["丙", 5, 40], ["丁", 10, 35],
    ["戊", 10, 35], ["收尾", 5, null], ["己", 10, 45], ["结束", 5, null],
  ]);
  const closed = parseUpDay("08 看书20.35", "09 05看书  .30看书↑");
  assert.deepEqual([closed.events[0].planStartDelta, closed.events[0].planEndDelta], [45, 55]);
});

test("↑ crosses only consecutive nights, prioritizing today and ignoring abandoned or consumed plans", () => {
  const overnight = (before, after, date = "2026-12-12") => parseMultiDayLogs([
    { date, content: diary([], before) }, { date: TODAY, content: diary([], after) },
  ])[1];
  const slept = overnight(["23 睡觉50"], ["00 10↑", "07 .30"]);
  assert.deepEqual(slept.warnings, []);
  assert.equal(slept.inBedSleepMin, 440);
  assert.equal(slept.events[0].planStartDelta, 20);
  const night = overnight(["17 白天30", "18 傍晚30", "22 读书10", "23 00.10↑  散步30  洗漱40"],
    ["00 早饭15", "01 00.10↑  10.20↑  20.30↑  30.40↑  40.50↑"]);
  assert.deepEqual(night.events.map((e) => e.title), ["早饭", "散步", "洗漱", "傍晚"]);
  assert.equal(night.warnings.length, 1);
  assert.equal(overnight(["23 睡觉50"], ["06 10.20↑"]).events.length, 0);
  assert.equal(overnight(["23 睡觉50"], ["00 10.20↑"], "2026-12-11").events.length, 0);
});

test("↑ leaves numeric bindings and early bare ranges alone", () => {
  const rows = ["07 47.57", "08 洗漱.00  读书1)10  运动20", "09 05.15↑  15.25读书1)  25.35↑"];
  const day = parseUpDay(...rows);
  assert.deepEqual(day.events.map(formatEventDisplayTitle), ["洗漱", "运动", "读书1)"]);
  assert.equal(day.warnings.length, 1);
  assert.deepEqual([...upPairsFor(...rows).byPlanToken.keys()].map((t) => t.raw), ["运动20"]);
});

test("↑ invalid ranges, overlaps and invalid int never take a slot from the next valid reference", () => {
  const rows = ["08 甲20  乙30", "09 int↑  00.15起床  25.20↑  10.20↑  05↑  .10↑  15.25↑  30乙  int↑  .40↑"];
  const day = parseUpDay(...rows);
  assert.deepEqual(day.events.map((e) => [e.title, e.durationMin]), [["起床", 15], ["甲", 10], ["乙", 10]]);
  assert.equal(day.warnings.length, 6);
  assert.ok(day.warnings.some((w) => w.reason.includes("重叠")));
  assert.deepEqual([...upPairsFor(...rows).byRefToken.keys()].map((t) => t.raw), ["15.25↑", ".40↑"]);
  assert.equal(upPairsFor("08 甲20", "09 00.10乙  int↑").byPlanToken.size, 0);
  const failed = ["08 甲20", "09 00.10乙  int↑  .15丙  20.30↑"];
  assert.deepEqual([...upPairsFor(...failed).byRefToken.keys()].map((t) => t.raw), ["20.30↑"]);
  assert.deepEqual(parseUpDay(...failed).events.map((e) => e.title), ["乙", "丙", "甲"]);
});

test("↑ explicit suffix stays in the reference hour and failed int releases before the next named end", () => {
  const day = parseUpDay("08 甲30  乙40  丙50", "09 00.05↑.55  05乙↑.55  .10  int↑  .15丙↑.55");
  assert.deepEqual(day.events.map((e) => [e.title, e.planEndDelta]), [["甲", -50], ["乙", -45], ["丙", -40]]);
  assert.deepEqual(day.warnings.map((w) => w.raw), ["int↑"]);
  const pairs = upPairsFor("08 丙50", "09 00.10乙  int↑  .15丙↑");
  assert.deepEqual([...pairs.byRefToken.keys()].map((t) => t.raw), [".15丙↑"]);
});

test("↑ misses leave anchors alone, named misses remain real events", () => {
  const day = parseUpDay("09 00起床  02.04↑  .05  .07↑  .10穿衣  int洗漱  15↑  20.25早餐  25.30倒水↑  .35读书↑  int出门↑  45散步↑  .55");
  assert.equal(day.warnings.length, 7);
  assert.ok(day.warnings.every((w) => w.reason === "找不到更早时段对应的未完成计划事项"));
  assert.deepEqual(day.events.map((e) => [e.title, e.durationMin]), [
    ["起床", 5], ["穿衣", 5], ["洗漱", 10], ["早餐", 5], ["倒水", 5], ["读书", 5], ["出门", 10], ["散步", 10],
  ]);
});

test("↑ protects both plan halves across sync and check-off without sorting away the original binding", () => {
  const tasks = ["- [ ] 写报告0850-0920"];
  const hours = ["08 写报告50  读书10", "09 写报告.20", "10 05.30↑"];
  const before = planSnapshot(diary(tasks, hours.slice(0, 2)), TODAY);
  assert.equal(before.size, 2);
  const content = diary(tasks, hours);
  assert.equal(planSnapshot(content, TODAY).size, 0);
  const sync = reconcilePlans(content, TODAY, before);
  assert.equal(sync.next.size, 0);
  assert.equal(sync.content, content);
  const done = content.replace("[ ]", "[x]");
  assert.equal(reconcilePlans(done, TODAY, before).content, done);
  const withExtra = diary([...tasks, "- [ ] 浇花0805"], hours);
  const added = reconcilePlans(withExtra, TODAY, before);
  assert.match(added.content, /08 写报告50  读书10  浇花05/);
  assert.equal(reconcilePlans(added.content, TODAY, added.next).edits.length, 0);
  assert.equal(parseMultiDayLogs([{ date: TODAY, content: added.content }])[0].events[0].title, "写报告");
});

test("↑ same-hour actual does not suppress inserting or retiming a separate same-name plan", () => {
  const content = diary(["- [ ] 喝药0850", "- [ ] 喝药0930"], ["08 喝药50", "09 05.15喝药↑"]);
  const sync = reconcilePlans(content, TODAY);
  assert.match(sync.content, /09 05\.15喝药↑  喝药30\n/);
  assert.deepEqual([...sync.next.keys()], [9]);
  const moved = reconcilePlans(sync.content.replace("0930", "0945"), TODAY, sync.next);
  assert.match(moved.content, /09 05\.15喝药↑  喝药45\n/);
  assert.equal(reconcilePlans(moved.content, TODAY, moved.next).edits.length, 0);
  const local = content.replace("05.15喝药↑", "05.15喝药↑30");
  assert.equal(reconcilePlans(local, TODAY).edits.length, 0);
});

test("↑ quick start skips bound plans and quick end keeps the reference, suffix and tag", () => {
  for (const body of ["↑", "倒水↑", "倒水↑.20#饮食起居"]) {
    const content = diary([], ["08 倒水50", "09 05" + body + "  其他30"]);
    const cursor = { line: content.split("\n").indexOf("08 倒水50"), ch: 4 };
    const started = applyQuickTimeInsert(content, at(8, 55), "start", "", { cursor });
    assert.match(started.content, /08 55  倒水50\n/);
    const ended = applyQuickTimeInsert(content, at(9, 15), "end");
    assert.equal(ended.content, content.replace("09 05", "09 05.15"));
  }
});

test("↑ CM6 and reading paragraphs share inherited classification, plan time and tag spans", () => {
  // Exercise current sources without generating or deploying a new bundle.
  const { fakeRequire } = mockPluginHost();
  const file = path.join(ROOT, "src", "plugin", "editor.js");
  const localRequire = createRequire(file);
  const editor = { exports: {} };
  new Function("require", "module", fs.readFileSync(file, "utf8"))(
    (id) => id.startsWith(".") ? localRequire(id) : fakeRequire(id), editor
  );
  const { createTimelineEditorExtension, decorateReadingParagraph } = editor.exports;
  const plugin = { editorExtension: createTimelineEditorExtension(() => DEFAULT_CATEGORIES) };
  const rows = ["08 测试杂务:买线50#生活起居  未知活动55", "", "09 05.15测试杂务↑.20  20.30↑"];
  const content = diary([], rows);
  const expected = [
    ["tj-title-classified", "测试杂务"], ["tj-time-plan", "50"], ["tj-inline-tag", "#生活起居"],
    ["tj-title-unclassified", "未知活动"], ["tj-time-plan", "55"],
    ["tj-time-actual", "05.15"], ["tj-title-classified", "测试杂务"], ["tj-time-plan", "↑"],
    ["tj-time-plan", ".20"], ["tj-time-actual", "20.30"], ["tj-time-plan", "↑"],
  ];
  const relevant = ([cls]) => cls && cls !== "tj-hour-gutter" && cls !== "tj-timeline-line";
  const cm = timelineDecorations(plugin, content).map((r) => [r.decoration.class, content.slice(r.from, r.to)]);
  assert.deepEqual(cm.filter(relevant), expected);
  const reading = [];
  for (const line of rows.filter(Boolean)) {
    const index = content.split("\n").indexOf(line);
    const parts = [];
    decorateReadingParagraph({
      tagName: "P", textContent: line, empty() {}, addClass() {},
      createDiv: () => ({
        appendText: (text) => parts.push(["", text]),
        createSpan: ({ cls, text }) => parts.push([cls, text]),
      }),
    }, DEFAULT_CATEGORIES, { text: content, lineStart: index, lineEnd: index });
    assert.equal(parts.map(([, text]) => text).join(""), line);
    reading.push(...parts.filter(relevant));
  }
  assert.deepEqual(reading, expected);
});

test("↑ renders clean inherited titles in SVG, summary, deviations and month report", () => {
  const days = enrichDaysWithCategories([parseUpDay("08 喝药:早餐后50#饮食起居", "09 05.15喝药↑")], DEFAULT_CATEGORIES);
  const svg = renderDayTimelineSvg(days[0]);
  assert.match(svg, /喝药:早餐后/);
  assert.doesNotMatch(svg, /↑/);
  const stats = aggregateRange(days, DEFAULT_CATEGORIES);
  assert.equal(stats.topEvents[0].title, "喝药");
  assert.equal(stats.planDeviations[0].title, "喝药:早餐后");
  const payload = buildMonthExportPayload({ month: "2026-12", monthDays: days, categories: DEFAULT_CATEGORIES, todayStr: TODAY });
  assert.equal(payload.monthSummary.allEvents[0].title, "喝药");
  const html = renderMonthReportHtml(payload, days);
  assert.match(html, /class="event-title[^"]*">喝药:早餐后<\/span>/);
  assert.doesNotMatch(html, /喝药(?:[:：]早餐后)?↑/);
});

test("↑ sync resolves inherited titles for open, checked and edited local plan slots", () => {
  const sync = (actual, tasks, plan = "喝药50") =>
    reconcilePlans(diary(tasks, ["08 " + plan, "09 " + actual]), TODAY);
  const tasks = ["- [ ] 喝药0930"];
  assert.equal(sync("05.15↑30", tasks).edits.length, 0);
  assert.equal(sync("05.15喝药↑30", ["- [ ] 喝药:早餐后0930"], "喝药:早餐后50").edits.length, 0);
  assert.equal(sync("05.15↑30", ["- [ ] 喝药0945"]).edits.length, 0);
  const checked = sync("05.15↑30", ["- [x] 喝药0930", "- [ ] 喝药0945"]);
  assert.match(checked.content, /09 05\.15↑30  喝药45\n/);
  assert.equal(reconcilePlans(checked.content, TODAY, checked.next).edits.length, 0);
  for (const raw of ["30.05喝药↑30", "30.05喝药30", "05.15喝药↑", "05.15↑"]) {
    assert.ok(sync(raw, tasks).content.includes("09 " + raw + "  喝药30\n"), raw);
  }
  assert.match(sync("05.15↑30", tasks, "").content, /09 05\.15↑30  喝药30\n/);
});

test("↑ overlapping bare range leaves the next plan available for sync and a later reference", () => {
  const hours = ["08 50.55甲  52.58", "09 乙00"];
  const rows = hours.map((line) => tokenizeHourLineWithSpans(line));
  const bare = findCrossHourBareRangePairs(rows);
  assert.equal(bare.byBareToken.size, 0);
  assert.equal(bare.byPlanToken.size, 0);
  const tasks = ["- [ ] 乙0900"];
  const before = planSnapshot(diary(tasks, hours), TODAY);
  assert.ok(before.get(9).has("乙00"));
  assert.equal(parseUpDay(...hours).latestTimelineMin, 8 * 60 + 55);
  hours.push("10 00.10↑");
  const day = parseUpDay(...hours);
  assert.deepEqual(day.events.map((e) => [e.title, e.planStartDelta]), [["甲", null], ["乙", 60]]);
  assert.equal(day.warnings.length, 1);
  assert.match(day.warnings[0].reason, /时间重叠/);
  assert.equal([...upPairsFor(...hours).byRefToken.values()][0].planToken.raw, "乙00");
  assert.equal(planSnapshot(diary(tasks, hours), TODAY).size, 0);
  assert.equal(reconcilePlans(diary(["- [x] 乙0900"], hours), TODAY, before).edits.length, 0);
  assert.equal(findCrossHourBareRangePairs([
    tokenizeHourLineWithSpans("08 50.55甲  55.58"), rows[1],
  ]).byPlanToken.size, 1);
});

test("↑ interrupted or discarded opens return their plans, valid opens keep them", () => {
  for (const [row, warning] of [
    ["09 05↑  .15另事  20.30↑", "05↑"],
    ["09 16↑  10.15另事  20.30↑", "16↑"],
    ["09 05↑  int另事  20.30↑", "int另事"],
  ]) {
    const hours = ["08 甲20", row];
    const day = parseUpDay(...hours);
    assert.deepEqual(day.warnings.map((w) => w.raw), [warning], row);
    assert.deepEqual(day.events.filter((e) => e.title === "甲").map((e) => [e.startLabel, e.planStartDelta]),
      [["09:20", 60]], row);
    assert.deepEqual([...upPairsFor(...hours).byRefToken.keys()].map((t) => t.raw), ["20.30↑"], row);
  }
  const interrupted = ["08 甲20", "09 05↑  .15另事"];
  assert.ok(planSnapshot(diary(["- [ ] 甲0820"], interrupted), TODAY).get(8).has("甲20"));
  for (const row of ["09 05↑", "09 05↑  .15", "09 05↑  .15甲", "09 05↑  15.25另事"]) {
    assert.deepEqual([...upPairsFor("08 甲20", row).byRefToken.keys()].map((t) => t.raw), ["05↑"]);
  }
  const days = parseMultiDayLogs([
    { date: "2026-12-12", content: diary([], ["22 甲20", "23 55↑"]) },
    { date: TODAY, content: diary([], ["00 .05  10.20↑"]) },
  ]);
  assert.deepEqual(days[1].events.map((e) => [e.title, e.durationMin, e.planStartDelta]), [["甲", 10, 95]]);
  assert.deepEqual(days[1].warnings.map((w) => w.raw), ["10.20↑"]);
});

test("↑ consecutive int invalidates both reservations, while a missing pure int↑ leaves the first alone", () => {
  const hours = ["08 甲20  乙30", "09 00.10前  int甲↑  int乙↑  20.30↑  30.40↑"];
  const day = parseUpDay(...hours);
  assert.deepEqual(day.warnings.map((w) => w.raw), ["int甲↑", "int乙↑"]);
  assert.match(day.warnings[0].reason, /连续出现 int/);
  assert.deepEqual(day.events.map((e) => [e.title, e.startLabel]), [["前", "09:00"], ["甲", "09:20"], ["乙", "09:30"]]);
  assert.deepEqual([...upPairsFor(...hours).byRefToken.keys()].map((t) => t.raw), ["20.30↑", "30.40↑"]);
  const miss = parseUpDay("08 甲20", "09 00.10前  int甲↑  int↑  20.30后");
  assert.deepEqual(miss.warnings.map((w) => w.raw), ["int↑"]);
  assert.equal(miss.events[1].title, "甲");
  assert.equal(miss.events[1].isInterpolated, true);
});

test("↑ merges a midnight split only with the nearest available same-title start within the night window", () => {
  const overnight = (...hours) => parseMultiDayLogs([
    { date: "2026-12-12", content: diary([], ["23 加班55#工作"]) },
    { date: TODAY, content: diary([], hours) },
  ])[1];
  const day = overnight("00 加班.30", "01 00.10↑  10.20↑");
  assert.deepEqual(day.events.map((e) => [e.title, e.planStartDelta, e.planEndDelta, e.inlineCategory]),
    [["加班", 65, 40, "工作"]]);
  assert.deepEqual(day.warnings.map((w) => w.raw), ["10.20↑"]);
  const nearest = overnight("00 加班10", "01 加班.30", "02 00.10↑  10.20↑");
  assert.deepEqual(nearest.events.map((e) => [e.planStartDelta, e.inlineCategory]), [[110, null], [135, "工作"]]);
  const blocked = overnight("00 加班.10", "01 加班.30", "02 00.10↑  10.20↑");
  assert.deepEqual(blocked.events.map((e) => e.planStartDelta), [null, 135]);
  assert.equal(overnight("00 00.05↑  加班.30", "01 00.10↑").events[1].planStartDelta, null);
  assert.equal(overnight("00 加班.30", "06 00.10↑").events[0].planStartDelta, null);
  assert.equal(overnight("00 加班:整理.30", "01 00.10↑").events[0].planStartDelta, null);
});

test("Non-reference timestamps still require a nonempty title after suffix parsing", () => {
  for (const raw of ["05.15 #工作", "int #工作"]) {
    const token = parseEventToken(raw, 9);
    assert.equal(token.kind, "warning");
    assert.equal(token.reason, "缺少事项名称");
  }
});

test("Todo due-before reminder syntax (`(T`, `(T=mm`, fullwidth/lowercase), sync stripping, rollover, and editor badge", async (t) => {
  // 1) Parsing & compatibility with 1) markers, paired parens, fullwidth & bounds
  const pDefault = parseTaskLine("- [ ] 开会0900 (T", TODAY);
  assert.equal(pDefault.title, "开会");
  assert.deepEqual(pDefault.reminder, { leadMinutes: 1, raw: "(T" });
  assert.equal(pDefault.plan.start, 540);
  assert.equal(pDefault.rawReminderSuffix, " (T");

  const pNoSpace = parseTaskLine("- [ ] 喝药1)0850(T=15", TODAY);
  assert.equal(pNoSpace.title, "喝药");
  assert.equal(pNoSpace.plans[0].linkMarker, "1)");
  assert.equal(pNoSpace.plans[0].start, 530);
  assert.deepEqual(pNoSpace.reminder, { leadMinutes: 15, raw: "(T=15" });

  const pFullwidth = parseTaskLine("- [ ] 交报告.1800（t＝0", TODAY);
  assert.equal(pFullwidth.title, "交报告");
  assert.equal(pFullwidth.plans[0].start, null);
  assert.equal(pFullwidth.plans[0].end, 1080);
  assert.deepEqual(pFullwidth.reminder, { leadMinutes: 0, raw: "（t＝0" });

  // Non-matching parens or out-of-range lead minutes are never misparsed
  for (const line of [
    "- [ ] 写代码(Test) 0900",
    "- [ ] 开会0900 (T)",
    "- [ ] 开会0900 (Test)",
    "- [ ] 开会0900 (T=999",
  ]) {
    const parsed = parseTaskLine(line, TODAY);
    assert.equal(parsed.reminder, null, line);
  }

  // 2) Timeline sync strips reminder marker cleanly
  const synced = reconcilePlans(
    diary(["- [ ] 开会0900 (T=10", "- [ ] 浇花1)2)=0915).1800) (T=5"], []),
    TODAY
  );
  assert.match(synced.content, /09 开会00  浇花1\)15\n/);
  assert.match(synced.content, /18 浇花2\)\.00\n/);
  assert.doesNotMatch(synced.content, /09 .*\(T/);
  assert.doesNotMatch(synced.content, /18 .*\(T/);

  // 3) Next-day rollover keeps `(T...` on plan-preserving kinds, clears on plain once tasks
  const carried = buildTodayTaskLines(
    [{
      date: "2026-12-12",
      content: diary([
        "- [ ] [每日] 喝药0850 (T=5",
        "- [ ] [1/3] 换床单1000 (T=10",
        "- [ ] [2] 交材料1800 (T=15",
        "- [ ] [2026-12-13] 体检0900 (T=20",
        "- [ ] 临时电话1400 (T=5",
      ], []),
    }],
    TODAY
  );
  assert.deepEqual(carried, [
    "- [ ] [每日] 喝药0850 (T=5",
    "- [ ] [1/3] 换床单1000 (T=10",
    "- [ ] [1] 交材料1800 (T=15",
    "- [ ] [2026-12-13] 体检0900 (T=20",
    "- [ ] 临时电话",
  ]);

  // 4) Editor decoration highlights reminder token with `tj-task-reminder`
  const { plugin } = await mockJournal(t);
  const sample = diary(["- [ ] 开会0900 (T=15"], []);
  const decos = timelineDecorations(plugin, sample)
    .map((r) => [r.decoration.class, sample.slice(r.from, r.to)]);
  assert.ok(decos.some(([cls, txt]) => cls === "tj-task-reminder" && txt === "(T=15"));
});

test("collectTodayTodoReminders enforces whitelist, end-only mode, started/closed skip, 00:00 clamp, and cross-midnight pairing", () => {
  // 1) Whitelist, start vs range vs end-only, multi-segment, inactive/checked/future skip, 00:00 clamp
  const content = diary([
    "- [ ] 普通计划0800",
    "- [ ] 凌晨值班0000 (T=5",
    "- [ ] 晨会0900-1000 (T=10",
    "- [ ] 交报告.1800 (T=15",
    "- [ ] 浇花1)2)=0930).2000) (T=5",
    "- [x] 已完成0910 (T",
    "- [ ] [2/3] 休眠周期1100 (T",
    "- [ ] [2] 倒计时1200 (T",
    "- [ ] [2026-12-15] 未来日程1300 (T",
  ], []);
  const res = collectTodayTodoReminders(content, TODAY);
  assert.deepEqual(
    res.items.map((it) => [it.displayTitle, it.mode, it.targetTime, it.triggerTime, it.leadMinutes]),
    [
      ["凌晨值班", "start", "00:00", "00:00", 5],
      ["晨会", "start", "09:00", "08:50", 10],
      ["浇花1)", "start", "09:30", "09:25", 5],
      ["交报告", "end", "18:00", "17:45", 15],
      ["浇花2)", "end", "20:00", "19:55", 5],
    ]
  );

  // 2) Started unclosed skips `start` reminder, does NOT skip `end`-only reminder; closed skips both; 1 actual does not double-consume
  const progressContent = diary([
    "- [ ] 开会0900 (T",
    "- [ ] 交报告.1800 (T=10",
    "- [ ] 喝水1000 (T",
    "- [ ] 喝水1030 (T",
  ], [
    "09 00开会",
    "10 02.05喝水",
    "17 50交报告",
  ]);
  const progRes = collectTodayTodoReminders(progressContent, TODAY);
  assert.deepEqual(
    progRes.items.map((it) => [it.displayTitle, it.mode, it.targetTime]),
    [
      ["喝水", "start", "10:30"],
      ["交报告", "end", "18:00"],
    ]
  );

  // When `交报告` has an actual end recorded on hour 18, its end-only reminder is skipped
  const closedEnd = collectTodayTodoReminders(
    diary(["- [ ] 交报告.1800 (T=10"], ["18 00.05交报告"]),
    TODAY
  );
  assert.equal(closedEnd.items.length, 0);

  // 3) Audit #3 cross-midnight regression: early-morning `00 05.10复习1)` closes yesterday's `23 复习1)50`, NOT tonight's `23:50`
  const prevDiary = diary(["- [ ] 复习1)2350 (T=5"], ["23 复习1)50"]);
  const todayDiary = diary(["- [ ] 复习1)2350 (T=5"], ["00 05.10复习1)", "23 复习1)50"]);
  const withPrev = collectTodayTodoReminders(todayDiary, TODAY, {
    prevDate: "2026-12-12",
    prevContent: prevDiary,
  });
  assert.deepEqual(
    withPrev.items.map((it) => [it.displayTitle, it.targetTime, it.triggerTime]),
    [["复习1)", "23:50", "23:45"]]
  );
  assert.ok(formatTodoReminderDigest(withPrev.items).includes("23:50|23:45|复习1)"));
});

test("Windows todo-reminder.ps1 handles 00:00 due, start/end notifications, dedupe, nextTrigger, and rolling log", (t) => {
  const tmpDir = makeProjectTempDir(t, "todo-win-");
  const vault = path.join(tmpDir, "TestVault");
  const diaryDir = path.join(vault, "日记", "2026", "12");
  fs.mkdirSync(diaryDir, { recursive: true });
  fs.writeFileSync(
    path.join(diaryDir, "2026-12-12.md"),
    diary(["- [ ] 复习1)2350 (T=5"], ["23 复习1)50"]),
    "utf8"
  );
  fs.writeFileSync(
    path.join(diaryDir, "2026-12-13.md"),
    diary([
      "- [ ] 凌晨值班0000 (T=5",
      "- [ ] 开会0900-1000 (T=5",
      "- [ ] 交报告.1800 (T=10",
      "- [ ] 复习1)2350 (T=5",
    ], ["00 05.10复习1)", "23 复习1)50"]),
    "utf8"
  );

  const psScript = path.join(ROOT, "scripts", "windows-reminder", "todo-reminder.ps1");
  const cliScript = path.join(ROOT, "src", "core", "todo-schedule-cli.js");
  const stateFile = path.join(tmpDir, "todo-state.json");
  const logFile = path.join(tmpDir, "todo-reminder.log");

  const runPs = (nowIso, extraArgs = []) => {
    const raw = execFileSync(
      "powershell.exe",
      [
        "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", psScript,
        "-VaultPath", vault,
        "-StateFile", stateFile,
        "-ScheduleCli", cliScript,
        "-NowOverride", nowIso,
        "-SkipTaskUpdate",
        "-DryRun",
        ...extraArgs,
      ],
      { encoding: "utf8" }
    ).trim();
    return JSON.parse(raw);
  };

  // 00:00 triggers clamped midnight reminder and arms next trigger at 08:55
  const atMidnight = runPs("2026-12-13T00:00:00+08:00");
  assert.equal(atMidnight.action, "notify");
  assert.equal(atMidnight.sentCount, 1);
  assert.equal(atMidnight.sent[0].title, "凌晨值班");
  assert.equal(atMidnight.nextTrigger, "08:55");
  assert.equal(fs.existsSync(logFile), false, "DryRun without -LogFile must not create log");

  // 08:55 triggers start reminder and arms 17:50
  const atStart = runPs("2026-12-13T08:55:00+08:00");
  assert.equal(atStart.sentCount, 1);
  assert.equal(atStart.sent[0].mode, "start");
  assert.match(atStart.sent[0].toastBody, /09:00 开始.*5 分钟/);
  assert.equal(atStart.nextTrigger, "17:50");

  // 17:50 triggers end-only reminder and arms 23:45 (verifying cross-midnight prev-day pairing)
  const atEnd = runPs("2026-12-13T17:50:00+08:00");
  assert.equal(atEnd.sentCount, 1);
  assert.equal(atEnd.sent[0].mode, "end");
  assert.match(atEnd.sent[0].toastBody, /18:00 截止.*10 分钟/);
  assert.equal(atEnd.nextTrigger, "23:45");

  // Dedupe: once sentId is recorded in stateFile, same minute does not fire again
  fs.writeFileSync(
    stateFile,
    JSON.stringify({ date: "2026-12-13", sentIds: [atStart.sent[0].id] }),
    "utf8"
  );
  const afterDedupe = runPs("2026-12-13T08:55:00+08:00");
  assert.equal(afterDedupe.sentCount, 0);
  assert.equal(afterDedupe.nextTrigger, "17:50");

  // Rolling log respects MaxLogLines
  for (let i = 0; i < 6; i++) {
    runPs(`2026-12-13T08:0${i}:00+08:00`, ["-LogFile", logFile, "-MaxLogLines", "4"]);
  }
  const logged = fs.readFileSync(logFile, "utf8").trim().split("\n");
  assert.equal(logged.length, 4);
  assert.match(logged[3], /nextTrigger=17:50/);
});

test("Android todo-reminder.sh matches core semantics (00:00, end-only, multi-seg, cross-midnight, exact waitSec, dedupe, dirty)", (t) => {
  const gitBashCandidates = [
    "C:\\Program Files\\Git\\bin\\sh.exe",
    "C:\\Program Files\\Git\\usr\\bin\\sh.exe",
  ];
  const shExe = gitBashCandidates.find((p) => fs.existsSync(p));
  if (!shExe) {
    t.skip("POSIX sh.exe not installed on host");
    return;
  }

  const tmpDir = makeProjectTempDir(t, "todo-android-");
  const vault = path.join(tmpDir, "TestVault");
  const stateDir = path.join(tmpDir, "state");
  const diaryDir = path.join(vault, "日记", "2026", "12");
  fs.mkdirSync(diaryDir, { recursive: true });
  fs.writeFileSync(
    path.join(diaryDir, "2026-12-12.md"),
    diary(["- [ ] 复习1)2350 (T=5"], ["23 复习1)50"]),
    "utf8"
  );
  const todayPath = path.join(diaryDir, "2026-12-13.md");
  fs.writeFileSync(
    todayPath,
    diary([
      "- [ ] 凌晨值班0000 (T=5",
      "- [ ] 浇花1)2)=0900).1800)（t＝5",
      "- [ ] 复习1)2350 (T=5",
    ], ["00 05.10复习1)", "23 复习1)50"]),
    "utf8"
  );

  const shScript = path.join(ROOT, "scripts", "android-reminder", "todo-reminder.sh").replace(/\\/g, "/");
  const toPosix = (p) => p.replace(/\\/g, "/");
  const runSh = (subCmd, nowStr, extra = []) =>
    execFileSync(
      shExe,
      [shScript, subCmd, "--vault", toPosix(vault), "--state-dir", toPosix(stateDir), "--now", nowStr, ...extra],
      { encoding: "utf8" }
    );

  // 1) Dry-run at 08:50:30 -> waitSec to 08:55:00 must be 4*60 + 30 = 270 seconds
  const dry = JSON.parse(runSh("step", "2026-12-13 08:50:30", ["--dry-run"]).trim());
  assert.equal(dry.dueCount, 0);
  assert.equal(dry.waitSec, 270);

  // 2) Live step at 00:00:00 -> fires midnight item, returns exact waitSec to 08:55:00 (535*60 = 32100)
  const waitAfterMidnight = runSh("step", "2026-12-13 00:00:00");
  assert.equal(waitAfterMidnight, String(535 * 60));
  assert.match(runSh("due-msg", "2026-12-13 00:00:00"), /凌晨值班.*00:00 开始/);
  assert.equal(runSh("due-id", "2026-12-13 00:00:00"), "7401");

  // 3) Re-running same minute deduplicates and outputs empty due-msg
  assert.equal(runSh("step", "2026-12-13 00:00:10"), String(535 * 60 - 10));
  assert.equal(runSh("due-msg", "2026-12-13 00:00:10"), "");
  assert.equal(runSh("due-id", "2026-12-13 00:00:10"), "0");

  // 4) End-only second segment fires at 17:55 and chains to 23:45 (cross-midnight prev-day verified!)
  const waitAfterEnd = runSh("step", "2026-12-13 17:55:00");
  assert.equal(waitAfterEnd, String((23 * 60 + 45 - (17 * 60 + 55)) * 60));
  assert.match(runSh("due-msg", "2026-12-13 17:55:00"), /浇花2\).*18:00 截止.*5 分钟/);
  assert.equal(runSh("due-id", "2026-12-13 17:55:00"), "7402");

  // 5) Dirty check detects unmodified vs modified diary
  assert.equal(runSh("dirty", "2026-12-13 17:56:00"), "0");
  const bump = new Date(Date.now() + 5000);
  fs.utimesSync(todayPath, bump, bump);
  assert.equal(runSh("dirty", "2026-12-13 17:56:00"), "1");
});

test("Audit final review fixes (#1–#9): checked reservation, cross-day open/sleep, unique cross-hour, Android syntax/protected/dryRun, unload & launcher cleanup", async (t) => {
  // #1: Checked `[x] 喝水1000` with `10 01.04喝水00` must NOT consume open `[ ] 喝水1030 (T`
  const sameTitleDoc = diary(
    ["- [x] 喝水1000", "- [ ] 喝水1030 (T"],
    ["10 01.04喝水00  喝水30"]
  );
  assert.deepEqual(
    collectTodayTodoReminders(sameTitleDoc, TODAY).items.map((it) => [it.title, it.targetTime]),
    [["喝水", "10:30"]]
  );

  // #2 (core): Unclosed early-morning `00 05复习1)` bound to yesterday's `23 复习1)50` must NOT consume tonight's `23:50`
  const prevOpenDoc = diary(["- [ ] 复习1)2350 (T=5"], ["23 复习1)50"]);
  const todayOpenDoc = diary(["- [ ] 复习1)2350 (T=5"], ["00 05复习1)", "23 复习1)50"]);
  assert.deepEqual(
    collectTodayTodoReminders(todayOpenDoc, TODAY, { prevDate: "2026-12-12", prevContent: prevOpenDoc }).items
      .map((it) => [it.displayTitle, it.targetTime]),
    [["复习1)", "23:50"]]
  );

  // #2 (core): Overnight sleep `23 55睡觉1)` -> `07 .10睡觉1)` (>6h) must NOT consume tonight's `23:50`
  const prevSleep = diary(["- [ ] 睡觉1)2350 (T=5"], ["23 55睡觉1)"]);
  const todaySleep = diary(["- [ ] 睡觉1)2350 (T=5"], ["07 .10睡觉1)", "23 睡觉1)50"]);
  assert.deepEqual(
    collectTodayTodoReminders(todaySleep, TODAY, { prevDate: "2026-12-12", prevContent: prevSleep }).items
      .map((it) => [it.displayTitle, it.targetTime]),
    [["睡觉1)", "23:50"]]
  );

  // #3: Unique unmarked end-only `交稿.1800 (T=5` finished early in hour 17 (`17 35交稿  .48`) is skipped
  const earlyDoneDoc = diary(["- [ ] 交稿.1800 (T=5"], ["17 35交稿  .48"]);
  assert.equal(collectTodayTodoReminders(earlyDoneDoc, TODAY).items.length, 0);

  // Non-unique unmarked title still requires same-hour match
  const nonUniqueDoc = diary(["- [ ] 交稿.1750 (T=5", "- [ ] 交稿.1800 (T=5"], ["17 35交稿  .48"]);
  assert.deepEqual(
    collectTodayTodoReminders(nonUniqueDoc, TODAY).items.map((it) => [it.title, it.targetTime]),
    [["交稿", "18:00"]]
  );

  // #7: Plugin onunload flushes pending desktop todo reminder debounce synchronously via launcher
  const { plugin } = await mockJournal(t);
  let spawnedCount = 0;
  plugin.spawnDesktopTodoSyncLauncher = () => { spawnedCount += 1; };
  plugin._todoReminderTimer = setTimeout(() => {}, 60000);
  plugin.onunload();
  assert.equal(spawnedCount, 1);

  // #8 & #9: Static verification that uninstall always removes launcher & install/VBS forward VaultPath and TaskName
  const uninstallSrc = fs.readFileSync(path.join(ROOT, "scripts", "windows-reminder", "uninstall-task.ps1"), "utf8");
  assert.ok(
    uninstallSrc.indexOf("todo-sync-launcher.vbs") > 0 &&
    uninstallSrc.indexOf("todo-sync-launcher.vbs") < uninstallSrc.indexOf("if (-not $KeepState)"),
    "uninstall-task.ps1 must remove desktop sync launcher even when -KeepState is set"
  );
  const installSrc = fs.readFileSync(path.join(ROOT, "scripts", "windows-reminder", "install-task.ps1"), "utf8");
  assert.match(installSrc, /-TaskName.*taskName/);
  assert.match(installSrc, /\$todoVbsPathArg.*run.*\$vaultArg.*\$taskArg/);
  assert.match(installSrc, /\$vbsPathArg.*\$vaultArg.*\$taskArg/);

  // Android #1–#6 real POSIX script regression
  const gitBashCandidates = [
    "C:\\Program Files\\Git\\bin\\sh.exe",
    "C:\\Program Files\\Git\\usr\\bin\\sh.exe",
  ];
  const shExe = gitBashCandidates.find((p) => fs.existsSync(p));
  if (!shExe) return;

  const shScript = path.join(ROOT, "scripts", "android-reminder", "todo-reminder.sh").replace(/\\/g, "/");
  const toPosix = (p) => p.replace(/\\/g, "/");
  const tmpDir = makeProjectTempDir(t, "todo-android-fixes-");
  const vault = path.join(tmpDir, "TestVault");
  const stateDir = path.join(tmpDir, "state");
  const diaryDir = path.join(vault, "日记", "2026", "12");
  fs.mkdirSync(diaryDir, { recursive: true });

  // #1, #2 (>6h overnight sleep), #3 (unique early cross-hour), #4 (cross-hour bare range + standalone `.20` close)
  fs.writeFileSync(path.join(diaryDir, "2026-12-12.md"), prevSleep, "utf8");
  fs.writeFileSync(
    path.join(diaryDir, "2026-12-13.md"),
    diary([
      "- [x] 喝水1000",
      "- [ ] 喝水1030 (T",
      "- [ ] 晨会0900 (T=5",
      "- [ ] 交稿.1800 (T=5",
      "- [ ] 审稿.1850 (T=5",
      "- [ ] 睡觉1)2350 (T=5",
    ], [
      "07 .10睡觉1)",
      "08 45.50",
      "09 晨会00",
      "10 01.04喝水00  喝水30",
      "17 35交稿  .48",
      "18 10审稿.50  .20",
      "23 睡觉1)50",
    ]),
    "utf8"
  );

  const runSh = (args) => execFileSync(shExe, [shScript, ...args], { encoding: "utf8" });

  // #6: Pre-existing older-date sent file must NOT be deleted during `--dry-run`
  fs.mkdirSync(stateDir, { recursive: true });
  const oldSent = path.join(stateDir, "sent-2026-12-12.txt");
  fs.writeFileSync(oldSent, "keep-me\n", "utf8");

  // At 10:29: only 喝水10:30 is due (晨会0900 skipped by cross-hour bare range; 喝水1030 NOT stolen by checked 喝水1000)
  // Next trigger must be 23:45 (睡觉1) NOT stolen by 07 .10睡觉1); 交稿1800 & 审稿1850 both skipped)
  const dryAt1029 = JSON.parse(
    runSh(["step", "--vault", toPosix(vault), "--state-dir", toPosix(stateDir), "--now", "2026-12-13 10:29:00", "--dry-run"]).trim()
  );
  assert.equal(dryAt1029.dueCount, 1);
  assert.match(dryAt1029.msg, /喝水.*10:30 开始/);
  assert.equal(dryAt1029.waitSec, (23 * 60 + 45 - (10 * 60 + 29)) * 60);
  assert.equal(fs.existsSync(oldSent), true, "--dry-run must NEVER delete existing older sent-state files");

  // #5: Protected folder in standard path (e.g. diaryFolder = `日记\Notes`) must be blocked
  const notesDir = path.join(vault, "日记", "Notes", "2026", "12");
  fs.mkdirSync(notesDir, { recursive: true });
  fs.writeFileSync(path.join(notesDir, "2026-12-13.md"), diary(["- [ ] 禁扫0900 (T"], []), "utf8");
  const dryProtected = JSON.parse(
    runSh([
      "step", "--vault", toPosix(vault), "--diary-folder", "日记\\Notes",
      "--state-dir", toPosix(stateDir), "--now", "2026-12-13 08:59:00", "--dry-run",
    ]).trim()
  );
  assert.equal(dryProtected.dueCount, 0);
  assert.equal(dryProtected.waitSec, 0);

  // Re-review #1: Orphan close-only `07 .10睡觉1)` (no prev-day start, no explicit plan) must NOT swallow tonight's `睡觉1)2350`
  const orphanCloseDoc = diary(["- [ ] 睡觉1)2350 (T=5"], ["07 .10睡觉1)", "23 睡觉1)50"]);
  assert.deepEqual(
    collectTodayTodoReminders(orphanCloseDoc, TODAY).items.map((it) => [it.displayTitle, it.targetTime]),
    [["睡觉1)", "23:50"]]
  );

  // Re-review #2: Pure `↑` (`08 喝药0` + `09 05↑`) skips `喝药0800 (T=5` identically on core & Android
  const pureUpDoc = diary(
    ["- [ ] 喝药0800 (T=5", "- [ ] 睡觉1)2350 (T=5"],
    ["07 .10睡觉1)", "08 喝药00", "09 05↑", "23 睡觉1)50"]
  );
  assert.deepEqual(
    collectTodayTodoReminders(pureUpDoc, TODAY).items.map((it) => [it.displayTitle, it.targetTime]),
    [["睡觉1)", "23:50"]]
  );
  const upVault = path.join(tmpDir, "UpVault");
  const upDiaryDir = path.join(upVault, "日记", "2026", "12");
  fs.mkdirSync(upDiaryDir, { recursive: true });
  fs.writeFileSync(path.join(upDiaryDir, "2026-12-13.md"), pureUpDoc, "utf8");
  const dryPureUp = JSON.parse(
    runSh([
      "step", "--vault", toPosix(upVault),
      "--state-dir", toPosix(path.join(tmpDir, "up-state")),
      "--now", "2026-12-13 07:55:00", "--dry-run",
    ]).trim()
  );
  // 喝药0800 skipped by `09 05↑`, while 睡觉1)2350 survives orphan `07 .10睡觉1)` -> next trigger 23:45
  assert.equal(dryPureUp.dueCount, 0);
  assert.equal(dryPureUp.waitSec, (23 * 60 + 45 - (7 * 60 + 55)) * 60);
});

test("Downward sequential matching (bare mm.mm / mm / isolated .mm + optional ↓): same-hour, unlimited cross-hour, cross-hour plan pair, sync stability, editor & Android parity", async (t) => {
  // 1) Same-hour multiple bare ranges + unlimited cross-hour skip + cross-hour split plan pair merging
  const [seqDay] = parseMultiDayLogs([
    {
      date: TODAY,
      content: diary([], [
        "08 10.20  30.40  50.55  刷牙45",
        "09 ",
        "10 写报告50",
        "11 写报告.30  喝水40",
      ]),
    },
  ]);
  assert.equal(seqDay.warnings.length, 0);
  assert.deepEqual(
    seqDay.events.map((e) => [e.title, e.startLabel, e.endLabel, e.planStartDelta, e.planEndDelta]),
    [
      ["刷牙", "08:10", "08:20", -35, null],
      ["写报告", "08:30", "08:40", -140, -170],
      ["喝水", "08:50", "08:55", -170, null],
    ]
  );

  // 2) Bare start `mm` pairs downward into pendingOpen, closed cleanly by `.mm`;
  //    isolated `.mm` pairs downward ONLY when no pendingOpen awaits closure
  const [bareStartAndClose] = parseMultiDayLogs([
    {
      date: TODAY,
      content: diary([], [
        "08 47",
        "09 .15  .40  读书00  洗漱.50",
        "10 10编程",
        "11 .25",
        "12 午饭00",
      ]),
    },
  ]);
  assert.equal(bareStartAndClose.warnings.length, 0);
  assert.deepEqual(
    bareStartAndClose.events.map((e) => [e.title, e.startLabel, e.endLabel, e.planStartDelta, e.planEndDelta]),
    [
      ["读书", "08:47", "09:15", -13, null],
      ["洗漱", "09:15", "09:40", null, -10],
      ["编程", "10:10", "11:25", null, null],
    ]
  );
  // `12 午饭00` was NOT stolen by `11 .25` (which closed `10 10编程`)
  const barePairsCheck = findCrossHourBareRangePairs(
    ["08 47", "09 .15  .40  读书00  洗漱.50", "10 10编程", "11 .25", "12 午饭00"].map((text, lineNumber) => ({
      text, lineNumber, ...tokenizeHourLineWithSpans(text),
    }))
  );
  assert.equal(barePairsCheck.byBareToken.size, 2);

  // 3) Optional `↓` arrow: unnamed, named skip-ahead, main-title fallback, `int↓`, `#category`, coexistence with `↑`, and validation
  const [arrowDay] = parseMultiDayLogs([
    {
      date: TODAY,
      content: diary([], [
        "08 05.15洗漱↓  int↓#工作  30.40喝药↓  45.50↓",
        "09 吃饭00  洗漱20  喝药:早餐后30  看书50",
      ]),
    },
  ]);
  assert.equal(arrowDay.warnings.length, 0);
  assert.deepEqual(
    arrowDay.events.map((e) => [e.title, e.startLabel, e.endLabel, e.planStartDelta, e.inlineCategory]),
    [
      ["洗漱", "08:05", "08:15", -75, null],
      ["吃饭", "08:15", "08:30", -45, "工作"],
      ["喝药:早餐后", "08:30", "08:40", -60, null],
      ["看书", "08:45", "08:50", -65, null],
    ]
  );

  const [coexistDay] = parseMultiDayLogs([
    {
      date: TODAY,
      content: diary([], [
        "08 10.20",
        "09 甲00  乙30",
        "10 05.10↑",
      ]),
    },
  ]);
  assert.equal(coexistDay.warnings.length, 0);
  assert.deepEqual(
    coexistDay.events.map((e) => [e.title, e.startLabel, e.endLabel, e.planStartDelta]),
    [
      ["甲", "08:10", "08:20", -50],
      ["乙", "10:05", "10:10", 35],
    ]
  );

  // Validation guards for `↓`
  assert.equal(validateProjectShortName("倒↓水").valid, false);
  assert.equal(parseEventToken("05.15↑↓", 8).kind, "warning");
  assert.equal(parseEventToken("05.15↓↓", 8).kind, "warning");
  assert.equal(parseEventToken("05.15喝药1)↓", 8).kind, "warning");
  const [missDown] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 10.20↓  25.35看书↓"]) },
  ]);
  assert.equal(missDown.warnings.length, 2);
  assert.ok(missDown.warnings.every((w) => w.reason === "找不到更晚时段对应的未完成计划事项"));
  assert.deepEqual(missDown.events.map((e) => e.title), ["看书"]);

  // 4) reconcilePlans four-segment invariant: same-hour paired plan stays after actuals & before newly added earlier plans
  const sameHrDoc = diary(
    ["- [ ] 刷牙0845", "- [ ] 吃早饭0850"],
    ["08 10.20  刷牙45  吃早饭50"]
  );
  const snap0 = planSnapshot(sameHrDoc, TODAY);
  assert.equal(reconcilePlans(sameHrDoc, TODAY, snap0).edits.length, 0);
  const withEarlierTodo = sameHrDoc.replace("- [ ] 刷牙0845", "- [ ] 喝水0830\n- [ ] 刷牙0845");
  const afterAdd = reconcilePlans(withEarlierTodo, TODAY, snap0);
  assert.match(afterAdd.content, /\n08 10\.20  刷牙45  喝水30  吃早饭50\n/);
  assert.equal(reconcilePlans(afterAdd.content, TODAY, afterAdd.next).edits.length, 0);
  // Checking off `[x] 刷牙0845` preserves paired `刷牙45`
  const afterCheck = reconcilePlans(
    afterAdd.content.replace("- [ ] 刷牙0845", "- [x] 刷牙0845"),
    TODAY,
    afterAdd.next
  );
  assert.equal(afterCheck.edits.length, 0);
  assert.match(afterCheck.content, /\n08 10\.20  刷牙45  喝水30  吃早饭50\n/);
  // Quick-insert start + end lands after `10.20` and before `刷牙45`, automatically pairing with `喝水30`
  const qStart = applyQuickTimeInsert(afterAdd.content, at(8, 25), "start");
  assert.match(qStart.content, /\n08 10\.20  25  刷牙45  喝水30  吃早饭50\n/);
  const qEnd = applyQuickTimeInsert(qStart.content, at(8, 35), "end");
  assert.match(qEnd.content, /\n08 10\.20  25\.35  刷牙45  喝水30  吃早饭50\n/);
  const [afterQuickDay] = parseMultiDayLogs([{ date: TODAY, content: qEnd.content }]);
  assert.deepEqual(
    afterQuickDay.events.map((e) => [e.title, e.startLabel, e.endLabel]),
    [
      ["刷牙", "08:10", "08:20"],
      ["喝水", "08:25", "08:35"],
    ]
  );

  // 5) Editor & reading-view highlights cover bare start, isolated close, `↓` arrow, and paired plans
  const { plugin } = await mockJournal(t, false, undefined, { initialData: { categories: TEST_CATEGORIES } });
  const decoDoc = diary([], ["08 10  30.40↓#生活起居", "09 .15  洗漱00  吃饭30"]);
  const decos = timelineDecorations(plugin, decoDoc)
    .map((r) => [r.decoration.class, decoDoc.slice(r.from, r.to)]);
  assert.ok(decos.some(([cls, txt]) => cls === "tj-time-actual" && txt === "10"));
  assert.ok(decos.some(([cls, txt]) => cls === "tj-time-actual" && txt === "30.40"));
  assert.ok(decos.some(([cls, txt]) => cls === "tj-time-plan" && txt === "↓"));
  assert.ok(decos.some(([cls, txt]) => cls === "tj-inline-tag" && txt === "#生活起居"));
  assert.ok(decos.some(([cls, txt]) => cls === "tj-title-classified" && txt === "洗漱"));
  assert.ok(decos.some(([cls, txt]) => cls === "tj-title-classified" && txt === "吃饭"));

  // 6) Core vs Android reminder parity for multi-bare, cross-hour skip, bare start (suppresses start, keeps end-only), and named `↓`
  const parityDocOpen = diary(
    [
      "- [ ] 刷牙0900 (T=5",
      "- [ ] 晨会1000 (T=5",
      "- [ ] 午休1300 (T=5",
      "- [ ] 写报告.1430 (T=5",
      "- [ ] 读书1500 (T=5",
    ],
    [
      "08 10.20  30.40",
      "09 刷牙00",
      "10 晨会00",
      "11 05.15午休↓",
      "12 50",
      "13 午休00",
      "14 写报告.30",
      "15 读书00",
    ]
  );
  // `08 10.20` -> `09 刷牙00` (skipped)
  // `08 30.40` -> `10 晨会00` (skipped)
  // `11 05.15午休↓` -> `13 午休00` (skipped)
  // `12 50` -> `14 写报告.30` (unclosed open start -> end-only reminder 14:30 MUST remain active!)
  // `15 读书00` -> untouched -> start reminder 15:00 MUST remain active!
  const coreRem = collectTodayTodoReminders(parityDocOpen, TODAY);
  assert.deepEqual(
    coreRem.items.map((it) => [it.title, it.mode, it.targetTime]),
    [
      ["写报告", "end", "14:30"],
      ["读书", "start", "15:00"],
    ]
  );

  const gitBashCandidates = [
    "C:\\Program Files\\Git\\bin\\sh.exe",
    "C:\\Program Files\\Git\\usr\\bin\\sh.exe",
  ];
  const shExe = gitBashCandidates.find((p) => fs.existsSync(p));
  if (shExe) {
    const tmpDir = makeProjectTempDir(t, "todo-android-down-");
    const vault = path.join(tmpDir, "TestVault");
    const stateDir = path.join(tmpDir, "state");
    const diaryDir = path.join(vault, "日记", "2026", "12");
    fs.mkdirSync(diaryDir, { recursive: true });
    fs.writeFileSync(path.join(diaryDir, "2026-12-13.md"), parityDocOpen, "utf8");
    const shScript = path.join(ROOT, "scripts", "android-reminder", "todo-reminder.sh").replace(/\\/g, "/");
    const toPosix = (p) => p.replace(/\\/g, "/");
    const dry0855 = JSON.parse(
      execFileSync(
        shExe,
        [shScript, "step", "--vault", toPosix(vault), "--state-dir", toPosix(stateDir), "--now", "2026-12-13 08:55:00", "--dry-run"],
        { encoding: "utf8" }
      ).trim()
    );
    // At 08:55, 刷牙0900 / 晨会1000 / 午休1300 are all skipped; next due is 写报告 at 14:25 (330 min away = 19800s)
    assert.equal(dry0855.dueCount, 0);
    assert.equal(dry0855.waitSec, (14 * 60 + 25 - (8 * 60 + 55)) * 60);
    const dry1425 = JSON.parse(
      execFileSync(
        shExe,
        [shScript, "step", "--vault", toPosix(vault), "--state-dir", toPosix(stateDir), "--now", "2026-12-13 14:25:00", "--dry-run"],
        { encoding: "utf8" }
      ).trim()
    );
    assert.equal(dry1425.dueCount, 1);
    assert.match(dry1425.msg, /写报告.*14:30 截止/);
    assert.equal(dry1425.waitSec, (14 * 60 + 55 - (14 * 60 + 25)) * 60);
  }
});

test("Audit final audit fixes (#1-#11): prev-day carry, ↓ residual/reconcile convergence, pendingOpen/int rollback, planStartAbs, Android AWK parity, and bidirectional tag highlight", async (t) => {
  const PREV_DAY = "2026-12-12";
  const gitBashCandidates = [
    "C:\\Program Files\\Git\\bin\\sh.exe",
    "C:\\Program Files\\Git\\usr\\bin\\sh.exe",
  ];
  const shExe = gitBashCandidates.find((p) => fs.existsSync(p));
  const shScript = path.join(ROOT, "scripts", "android-reminder", "todo-reminder.sh").replace(/\\/g, "/");
  const toPosix = (p) => p.replace(/\\/g, "/");
  const runAndroidDry = (todayDoc, { prevDoc = null, now = "2026-12-13 08:00:00" } = {}) => {
    assert.ok(shExe, "Git sh.exe should be available for Android parity checks");
    const tmpDir = makeProjectTempDir(t, "todo-android-audit-");
    const vault = path.join(tmpDir, "TestVault");
    const stateDir = path.join(tmpDir, "state");
    const diaryDir = path.join(vault, "日记", "2026", "12");
    fs.mkdirSync(diaryDir, { recursive: true });
    if (prevDoc != null) fs.writeFileSync(path.join(diaryDir, `${PREV_DAY}.md`), prevDoc, "utf8");
    fs.writeFileSync(path.join(diaryDir, `${TODAY}.md`), todayDoc, "utf8");
    return JSON.parse(
      execFileSync(
        shExe,
        [shScript, "step", "--vault", toPosix(vault), "--state-dir", toPosix(stateDir), "--now", now, "--dry-run"],
        { encoding: "utf8" }
      ).trim()
    );
  };

  // #1 Prev-day unclosed overnight sleep (`23 55睡觉`) carries into single-day sync, quick-insert, reading view & Android reminder
  const prevSleep = diary([], ["23 55睡觉"]);
  const todayAfterSleep = diary(
    ["- [ ] 甲0830 (T=5", "- [ ] 乙0840 (T=5"],
    ["07 .10", "08 05.15  甲30  乙40"]
  );
  const prevCarry = extractPrevDayCarry(prevSleep, PREV_DAY);
  assert.ok(prevCarry?.open && prevCarry.open.title === "睡觉");
  const syncWithCarry = reconcilePlans(todayAfterSleep, TODAY, new Map(), new Set(), { prior: prevCarry });
  assert.equal(syncWithCarry.edits.length, 0);
  const multiSleep = parseMultiDayLogs([
    { date: PREV_DAY, content: prevSleep },
    { date: TODAY, content: syncWithCarry.content },
  ]);
  assert.deepEqual(
    multiSleep[1].events.map((e) => [e.title, e.startLabel, e.endLabel]),
    [
      ["睡觉", "前日 23:55", "07:10"],
      ["甲", "08:05", "08:15"],
    ]
  );
  const quickWithCarry = applyQuickTimeInsert(todayAfterSleep, at(8, 20), "start", undefined, { prior: prevCarry });
  assert.match(quickWithCarry.content, /\n08 05\.15  20  甲30  乙40\n/);
  const remSleepCore = collectTodayTodoReminders(todayAfterSleep, TODAY, { prevDate: PREV_DAY, prevContent: prevSleep });
  assert.deepEqual(remSleepCore.items.map((it) => [it.title, it.targetTime]), [["乙", "08:40"]]);
  if (shExe) {
    const dry0825 = runAndroidDry(todayAfterSleep, { prevDoc: prevSleep, now: "2026-12-13 08:25:00" });
    assert.equal(dry0825.dueCount, 0);
    assert.equal(dry0825.waitSec, (8 * 60 + 35 - (8 * 60 + 25)) * 60);
    const dry0835 = runAndroidDry(todayAfterSleep, { prevDoc: prevSleep, now: "2026-12-13 08:35:00" });
    assert.equal(dry0835.dueCount, 1);
    assert.match(dry0835.msg, /乙.*08:40/);
  }

  // #2 Residual claiming excludes local-suffixless `↓` just like `↑`
  const downEditBefore = diary(["- [ ] 喝药0830", "- [ ] 喝药0845"], ["08 05.15↓  喝药30  喝药45"]);
  const snapBefore = planSnapshot(downEditBefore, TODAY);
  const downEditAfter = reconcilePlans(
    downEditBefore.replace("- [ ] 喝药0845", "- [ ] 喝药0850"),
    TODAY,
    snapBefore
  );
  assert.match(downEditAfter.content, /\n08 05\.15↓  喝药30  喝药50\n/);

  // #3 Reconcile re-evaluates pairings on drafted text so layout & `next` snapshot converge in one pass
  const shiftBefore = diary(
    ["- [ ] 甲1000"],
    ["08 10.20", "09 05.15前", "10 甲00"]
  );
  const shiftSnap0 = planSnapshot(shiftBefore, TODAY);
  assert.equal(shiftSnap0.has(10), false);
  const shiftAfterAdd = reconcilePlans(
    shiftBefore.replace("- [ ] 甲1000", "- [ ] 甲1000\n- [ ] 乙0930"),
    TODAY,
    shiftSnap0
  );
  assert.match(shiftAfterAdd.content, /\n09 乙30  05\.15前\n/);
  assert.equal(shiftAfterAdd.next.has(9), false);
  assert.equal(shiftAfterAdd.next.get(10)?.has("甲00"), true);
  const shiftSecond = reconcilePlans(shiftAfterAdd.content, TODAY, shiftAfterAdd.next);
  assert.equal(shiftSecond.edits.length, 0);

  // #4 & #8 Unresolved `int↓` rollback, voided open rollback, and bare `.15` releasing failed `int↓` before lookup
  const intUnresolvedDoc = diary(
    ["- [ ] 甲0900 (T=5"],
    ["08 00.05前  int↓", "09 甲00"]
  );
  assert.deepEqual(
    collectTodayTodoReminders(intUnresolvedDoc, TODAY).items.map((it) => it.title),
    ["甲"]
  );
  const openVoidedDoc = diary(
    ["- [ ] 甲0900 (T=5", "- [ ] 乙0930 (T=5"],
    ["08 05  .15另事  20.25", "09 甲00  乙30"]
  );
  assert.deepEqual(
    collectTodayTodoReminders(openVoidedDoc, TODAY).items.map((it) => it.title),
    ["乙"]
  );
  const bareAfterIntDoc = diary(
    ["- [ ] 甲0900 (T=5", "- [ ] 乙0930 (T=5", "- [ ] 丙1000 (T=5"],
    ["08 00.05前  int↓  .15  20.30", "09 甲00  乙30", "10 丙00"]
  );
  const [bareAfterIntDay] = parseMultiDayLogs([{ date: TODAY, content: bareAfterIntDoc }]);
  assert.deepEqual(
    bareAfterIntDay.events.map((e) => e.title),
    ["前", "甲", "乙"]
  );
  if (shExe) {
    assert.equal(runAndroidDry(intUnresolvedDoc, { now: "2026-12-13 08:55:00" }).dueCount, 1);
    const dVoid = runAndroidDry(openVoidedDoc, { now: "2026-12-13 08:55:00" });
    assert.equal(dVoid.dueCount, 0);
    assert.equal(dVoid.waitSec, (9 * 60 + 25 - (8 * 60 + 55)) * 60);
    const dBareInt = runAndroidDry(bareAfterIntDoc, { now: "2026-12-13 08:55:00" });
    assert.equal(dBareInt.dueCount, 0);
    assert.equal(dBareInt.waitSec, (9 * 60 + 55 - (8 * 60 + 55)) * 60);
  }

  // #5 Unified `pendingOpen` overlap protection for bare range and `↓` on both desktop & Android
  for (const midTok of ["10.20", "10.20↓"]) {
    const overlapDoc = diary(
      ["- [ ] 甲0900 (T=5", "- [ ] 乙0930 (T=5"],
      [`08 30前  ${midTok}  .40`, "09 甲00  乙30"]
    );
    const [day] = parseMultiDayLogs([{ date: TODAY, content: overlapDoc }]);
    assert.deepEqual(day.events.map((e) => [e.title, e.startLabel, e.endLabel]), [["前", "08:30", "08:40"]]);
    assert.deepEqual(
      collectTodayTodoReminders(overlapDoc, TODAY).items.map((it) => it.title),
      ["甲", "乙"]
    );
    if (shExe) {
      const dry = runAndroidDry(overlapDoc, { now: "2026-12-13 08:55:00" });
      assert.equal(dry.dueCount, 1);
      assert.match(dry.msg, /甲/);
    }
  }

  // #6 Isolated `.15` paired with start-only plan `09 晨会00` retains authoritative `planStartAbs` (both desktop & Android skip reminder)
  const isoCloseDoc = diary(
    ["- [ ] 晨会0900 (T=5"],
    ["08 .15", "09 晨会00"]
  );
  const [isoDay] = parseMultiDayLogs([{ date: TODAY, content: isoCloseDoc }]);
  assert.equal(isoDay.events[0].title, "晨会");
  assert.equal(isoDay.events[0].planStartDelta, null);
  assert.equal(isoDay.events[0].planStartAbs, isoDay.dayIndex * 1440 + 9 * 60);
  assert.deepEqual(collectTodayTodoReminders(isoCloseDoc, TODAY).items, []);
  if (shExe) {
    const dry = runAndroidDry(isoCloseDoc, { now: "2026-12-13 08:55:00" });
    assert.equal(dry.dueCount, 0);
    assert.equal(dry.waitSec, 0);
  }

  // #7 Android exact-before-main priority, full subtitle backfill, and out-of-order hour row sorting
  const subTitleDoc = diary(
    ["- [ ] 喝药:早餐后0900 (T=5", "- [ ] 晨会1000 (T=5"],
    ["08 05.10喝药↓", "10 晨会00", "09 喝药:早餐后00"]
  );
  assert.deepEqual(collectTodayTodoReminders(subTitleDoc, TODAY).items.map((it) => it.title), ["晨会"]);
  const exactVsMainDoc = diary(
    ["- [ ] 喝药:早餐后0900 (T=5", "- [ ] 喝药1000 (T=5"],
    ["08 05.10喝药↓", "09 喝药:早餐后00", "10 喝药00"]
  );
  assert.deepEqual(collectTodayTodoReminders(exactVsMainDoc, TODAY).items.map((it) => it.title), ["喝药:早餐后"]);
  if (shExe) {
    const dSub = runAndroidDry(subTitleDoc, { now: "2026-12-13 08:55:00" });
    assert.equal(dSub.dueCount, 0);
    assert.equal(dSub.waitSec, (9 * 60 + 55 - (8 * 60 + 55)) * 60);
    const dExact = runAndroidDry(exactVsMainDoc, { now: "2026-12-13 08:55:00" });
    assert.equal(dExact.dueCount, 1);
    assert.match(dExact.msg, /喝药:早餐后/);
  }

  // #9 Cross-hour plan pair merge stops at an intervening same-title start
  const mergeStopDoc = diary(
    ["- [ ] 甲0900 (T=5", "- [ ] 甲1030-1135 (T=5"],
    ["08 10.20↓", "09 甲00", "10 甲30", "11 甲.35"]
  );
  const [mergeDay] = parseMultiDayLogs([{ date: TODAY, content: mergeStopDoc }]);
  assert.equal(mergeDay.events[0].planStartMin, 0);
  assert.equal(mergeDay.events[0].planEndMin, null);
  assert.deepEqual(
    collectTodayTodoReminders(mergeStopDoc, TODAY).items.map((it) => [it.title, it.targetTime]),
    [["甲", "10:30"]]
  );
  if (shExe) {
    const dMerge = runAndroidDry(mergeStopDoc, { now: "2026-12-13 08:55:00" });
    assert.equal(dMerge.dueCount, 0);
    assert.equal(dMerge.waitSec, (10 * 60 + 25 - (8 * 60 + 55)) * 60);
  }

  // #10 Android lexical validation skips `1)↓` and protected version token `版本v20`
  const lexDoc = diary(
    ["- [ ] 甲0900 (T=5", "- [ ] 乙0930 (T=5"],
    ["08 10.20甲1)↓  30.40  版本v20", "09 甲00  乙30"]
  );
  assert.deepEqual(collectTodayTodoReminders(lexDoc, TODAY).items.map((it) => it.title), ["乙"]);
  if (shExe) {
    const dLex = runAndroidDry(lexDoc, { now: "2026-12-13 08:55:00" });
    assert.equal(dLex.dueCount, 0);
    assert.equal(dLex.waitSec, (9 * 60 + 25 - (8 * 60 + 55)) * 60);
  }

  // #11 Editor & reading view resolve inline category attached to `↓` onto paired plan title, plus reading view respects prev-day carry
  const file = path.join(ROOT, "src", "plugin", "editor.js");
  const localRequire = createRequire(file);
  const editorMod = { exports: {} };
  const fakeRequire = (id) => {
    if (id === "@codemirror/view") {
      return {
        ViewPlugin: { fromClass: (cls) => cls },
        Decoration: { line: (spec) => spec, mark: (spec) => spec, widget: (spec) => spec },
        WidgetType: class {},
      };
    }
    if (id === "@codemirror/state") {
      return {
        StateEffect: { define: () => ({ of: (v) => ({ is: () => true, value: v }) }) },
        RangeSetBuilder: class {
          constructor() { this.items = []; }
          add(from, to, value) { this.items.push({ from, to, decoration: value }); }
          finish() { return this.items; }
        },
      };
    }
    if (id === "obsidian") return { editorInfoField: null };
    throw new Error("unexpected require " + id);
  };
  new Function("require", "module", fs.readFileSync(file, "utf8"))(
    (id) => (id.startsWith(".") ? localRequire(id) : fakeRequire(id)),
    editorMod
  );
  const { createTimelineEditorExtension, decorateReadingParagraph } = editorMod.exports;
  const tagPlugin = { editorExtension: createTimelineEditorExtension(() => DEFAULT_CATEGORIES) };
  const tagDoc = diary([], ["08 10.20↓#生活起居", "09 未知活动00"]);
  const tagEditorDecos = timelineDecorations(tagPlugin, tagDoc)
    .map((r) => [r.decoration.class, tagDoc.slice(r.from, r.to)]);
  assert.ok(tagEditorDecos.some(([cls, txt]) => cls === "tj-title-classified" && txt === "未知活动"));

  const readingSpans = [];
  const line09 = "09 未知活动00";
  const line09Idx = tagDoc.split("\n").indexOf(line09);
  decorateReadingParagraph({
    tagName: "P",
    textContent: line09,
    empty() {},
    addClass() {},
    createDiv: () => ({
      appendText: (text) => readingSpans.push(["", text]),
      createSpan: ({ cls, text }) => readingSpans.push([cls, text]),
    }),
  }, DEFAULT_CATEGORIES, { text: tagDoc, lineStart: line09Idx, lineEnd: line09Idx });
  assert.ok(readingSpans.some(([cls, txt]) => cls === "tj-title-classified" && txt === "未知活动"));

  // Round-2 follow-up assertions:
  // #6 Prev-day closed end + today isolated `.15` claiming today's `09 甲00` must NOT be dropped as prev-day;
  //    Android named close `08 05甲 .15↓` also inherits planStart (`09 甲00`)
  const prevClosedDoc = diary([], ["23 50.55前"]);
  const todayIsoAfterClosed = diary(["- [ ] 甲0900 (T=5"], ["08 .15", "09 甲00"]);
  assert.deepEqual(
    collectTodayTodoReminders(todayIsoAfterClosed, TODAY, { prevDate: PREV_DAY, prevContent: prevClosedDoc }).items,
    []
  );
  const namedCloseInheritDoc = diary(
    ["- [ ] 甲0900 (T=5", "- [ ] 甲0930 (T=5"],
    ["08 05甲  .15↓", "09 甲00  甲30"]
  );
  assert.deepEqual(
    collectTodayTodoReminders(namedCloseInheritDoc, TODAY).items.map((it) => it.targetTime),
    ["09:30"]
  );
  if (shExe) {
    const dInherit = runAndroidDry(namedCloseInheritDoc, { now: "2026-12-13 08:55:00" });
    assert.equal(dInherit.dueCount, 0);
    assert.equal(dInherit.waitSec, (9 * 60 + 25 - (8 * 60 + 55)) * 60);
  }

  // #8 Unique plan held by `int↓` is released for `.15↓` on both desktop & Android
  const uniqueIntCloseDoc = diary(["- [ ] 甲0900 (T=5"], ["08 00.05前  int↓  .15↓", "09 甲00"]);
  const [uniqueIntDay] = parseMultiDayLogs([{ date: TODAY, content: uniqueIntCloseDoc }]);
  assert.deepEqual(uniqueIntDay.events.map((e) => e.title), ["前", "甲"]);
  assert.deepEqual(collectTodayTodoReminders(uniqueIntCloseDoc, TODAY).items, []);
  if (shExe) {
    const dUniq = runAndroidDry(uniqueIntCloseDoc, { now: "2026-12-13 08:55:00" });
    assert.equal(dUniq.dueCount, 0);
    assert.equal(dUniq.waitSec, 0);
  }

  // #11 Cross-hour plan pair shares merged inline category across both halves in editor & reading view
  const splitTagDoc = diary([], ["08 10.20", "09 未知活动00", "10 未知活动.30#生活起居"]);
  const splitEditorDecos = timelineDecorations(tagPlugin, splitTagDoc)
    .map((r) => [r.decoration.class, splitTagDoc.slice(r.from, r.to)]);
  assert.equal(
    splitEditorDecos.filter(([cls, txt]) => cls === "tj-title-classified" && txt === "未知活动").length,
    2
  );
});

test("Bug-hunt batch 1+2 fixes (#1-#34) and UI polish (chores #786E65, circle swatch, square timeline)", async (t) => {
  const TEST_DAY = "2026-12-25";
  const TEST_PREV = "2026-12-24";
  const mkDiary = (todos, rows) => {
    const lines = [`---`, `date: '${TEST_DAY}'`, `---`, ``, `## 时间轴`];
    if (todos.length) lines.push(...todos);
    if (rows.length) lines.push(...rows);
    return lines.join("\n") + "\n";
  };

  // #1: Android reminder script and core/plugin sources must be strictly UTF-8 without BOM + LF (zero CR)
  for (const rel of [
    "scripts/android-reminder/todo-reminder.sh",
    "src/core/parser.js",
    "src/core/stats.js",
    "src/core/svg.js",
    "src/core/todo.js",
    "src/core/todo-schedule-cli.js",
    "src/plugin/main.js",
    "src/plugin/editor.js",
    "src/plugin/styles.css",
  ]) {
    const raw = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(raw.includes(0x0d), false, `${rel} must use LF without CR`);
    assert.equal(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf, false, `${rel} must not have UTF-8 BOM`);
  }

  // #2: Reversed named end (`45乙` / `int乙`) cannot double-count > 1440 min
  for (const tok of ["45乙", "int乙"]) {
    const days = enrichDaysWithCategories(
      parseMultiDayLogs([{ date: TEST_DAY, content: mkDiary([], ["00 00甲", `23 .40 ${tok} .00丙 .59丁`]) }])
    );
    assert.ok(aggregateRange(days).totalMinutes <= buildCoverageDonut(days).recordedMinutes);
    assert.ok(days[0].warnings.length > 0);
  }

  // #3: Multi-day carry chain matches 3-day parseMultiDayLogs
  const d1 = { date: "2024-02-27", content: "## 时间轴\n23 50睡觉\n" };
  const d2 = { date: "2024-02-28", content: "## 时间轴\n07 .00\n23 30 睡觉45\n" };
  const d3 = { date: "2024-02-29", content: "## 时间轴\n06 .30 吃饭40\n" };
  const threeDayEvents = parseMultiDayLogs([d1, d2, d3]).at(-1).events;
  assert.deepEqual(threeDayEvents.map((e) => [e.title, e.durationMin]), [["睡觉", 420]]);
  const chainPairs = resolveTimelinePairs([tokenizeHourLineWithSpans("06 .30 吃饭40")], {
    date: d3.date,
    prevDays: [d1, d2],
  });
  assert.equal(chainPairs.downPairs.byPlanToken.size, 0);
  const chainCarry = extractPrevDayCarryChain([d1, d2]);
  assert.equal(chainCarry?.open?.title, "睡觉");

  // #4: Cross-hour plan merge stops at same-hour later same-name start (both ↓ and ↑)
  for (const rows of [
    ["08 10.20↓ 20.30↓", "09 甲00 甲30", "10 甲.35"],
    ["09 甲00 甲30", "10 甲.35", "11 10.20↑ 20.30↑"],
  ]) {
    const [day] = parseMultiDayLogs([{ date: TEST_DAY, content: mkDiary([], rows) }]);
    assert.deepEqual(
      day.events.map((e) => [e.planStartMin, e.planEndMin]),
      [[0, null], [30, 35]]
    );
  }

  // #5: Aborted/failed numbered binding releases plan back to subsequent valid event
  for (const bad of ["", "int乙1)", "25乙1)"]) {
    const [day] = parseMultiDayLogs([
      { date: TEST_DAY, content: mkDiary([], [`09 00.20甲 ${bad} .30丙 40.50乙1) 乙1)35`]) },
    ]);
    assert.equal(day.events.at(-1).planStartDelta, 5);
  }

  // #6 & #7: Quoted YAML key updates in-place & YAML inline comments stripped on read
  const qRes = applyFrontmatterProperty("---\n'状态': 平稳\n---", "状态", "疲乏");
  assert.equal(qRes.blocked, false);
  assert.equal(qRes.content.match(/状态/g).length, 1);
  const [cmtDay] = parseMultiDayLogs([
    { date: "2024-02-27", content: "---\n状态: 平稳 # 备注\n夜间睡眠: 7h # 手环\n小睡: 20m\n---\n" },
  ]);
  assert.equal(cmtDay.mood, "平稳");
  assert.equal(cmtDay.wearableSleepMin, 440);

  // #23 & #24: Invalid minute range rejected & unit/colon sleep bounds enforced
  const [badMinDay] = parseMultiDayLogs([{ date: TEST_DAY, content: mkDiary([], ["09 00.20甲 30.60 .50丁"]) }]);
  assert.equal(badMinDay.events.some((e) => e.title === "60"), false);
  assert.ok(badMinDay.warnings.length > 0);
  const [badSleepDay] = parseMultiDayLogs([
    { date: "2024-02-27", content: "---\n夜间睡眠: 25h\n---\n" },
  ]);
  assert.equal(badSleepDay.wearableSleepMin, null);
  assert.ok(badSleepDay.warnings.length > 0);

  // UI-1 & UI-3: Chores default color #786E65 & square SVG day timeline rects
  const choresCat = DEFAULT_CATEGORIES.find((c) => c.id === "chores");
  assert.equal(choresCat.color, "#786E65");
  const [svgDay] = enrichDaysWithCategories(
    parseMultiDayLogs([{ date: TEST_DAY, content: mkDiary([], ["08 00.30起床", "14 00.45编程"]) }])
  );
  const svgHtml = renderDayTimelineSvg(svgDay);
  assert.match(svgHtml, /rx="0"/);
  assert.doesNotMatch(svgHtml, /<rect[^>]*rx="[1-9]/);

  // #8: reconcilePlans 3-hour cascade converges idempotently in 1 sync & clears released orphan plan
  const cascadeDoc0 = mkDiary(
    ["- [ ] 任务B 1030", "- [ ] 任务C 1130", "- [ ] 任务E 1110"],
    ["09 10.20", "10 任务B30  10.20", "11 任务C30  任务E10"]
  );
  const cSnap0 = reconcilePlans(cascadeDoc0, TEST_DAY, planSnapshot(cascadeDoc0, TEST_DAY));
  const cascadeDoc1 = cSnap0.content.replace("## 时间轴\n", "## 时间轴\n- [ ] 任务A 0940\n");
  const cR1 = reconcilePlans(cascadeDoc1, TEST_DAY, cSnap0.next);
  const cR2 = reconcilePlans(cR1.content, TEST_DAY, cR1.next);
  assert.equal(cR2.edits.length, 0);
  assert.equal(cR1.content, cR2.content);

  const orphanDoc0 = mkDiary(["- [ ] 任务B 1030"], ["09 ", "10 "]);
  const oSnap0 = reconcilePlans(orphanDoc0, TEST_DAY, new Map());
  const orphanDoc1 = oSnap0.content
    .replace("09 \n", "09 10.20\n")
    .replace("任务B 1030", "任务X 0940");
  const oR1 = reconcilePlans(orphanDoc1, TEST_DAY, oSnap0.next);
  assert.doesNotMatch(oR1.content, /任务B30/);
  assert.equal(reconcilePlans(oR1.content, TEST_DAY, oR1.next).edits.length, 0);

  // #9: Today single-point event chaining off yesterday's closed anchor still clears today's todo
  const prevClosed = "## 时间轴\n23 50.55刷牙\n";
  const todaySp = mkDiary(["- [ ] 吃早饭 .0710 (T"], ["07 .10吃早饭"]);
  assert.deepEqual(
    collectTodayTodoReminders(todaySp, TEST_DAY, { prevDate: TEST_PREV, prevContent: prevClosed }).items,
    []
  );

  // #26 & #27 (CLI): UTF-8 BOM in data.json works & `..` diaryFolder traversal is rejected
  const cliTmp = makeProjectTempDir(t, "bughunt-cli-");
  const cliVault = path.join(cliTmp, "vault");
  const cliOut = path.join(cliTmp, "outside");
  fs.mkdirSync(path.join(cliVault, ".obsidian", "plugins", "obsidian-journal-timeline"), { recursive: true });
  fs.mkdirSync(path.join(cliVault, "MyDiary", "2026", "12"), { recursive: true });
  fs.mkdirSync(path.join(cliOut, "2026", "12"), { recursive: true });
  fs.writeFileSync(
    path.join(cliVault, ".obsidian", "plugins", "obsidian-journal-timeline", "data.json"),
    "\uFEFF" + JSON.stringify({ diaryFolder: "MyDiary" }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(cliVault, "MyDiary", "2026", "12", `${TEST_DAY}.md`),
    mkDiary(["- [ ] 吃药 1000 (T=5"], []),
    "utf8"
  );
  fs.writeFileSync(
    path.join(cliOut, "2026", "12", `${TEST_DAY}.md`),
    mkDiary(["- [ ] 越界 1000 (T=5"], []),
    "utf8"
  );
  const cliScript = path.join(ROOT, "src", "core", "todo-schedule-cli.js");
  const bomOut = JSON.parse(
    execFileSync(process.execPath, [cliScript, "--vault", cliVault, "--date", TEST_DAY], { encoding: "utf8" })
  );
  assert.equal(bomOut.items.length, 1);
  assert.equal(bomOut.items[0].title, "吃药");
  const escOut = JSON.parse(
    execFileSync(process.execPath, [cliScript, "--vault", cliVault, "--diary-folder", "../outside", "--date", TEST_DAY], { encoding: "utf8" })
  );
  assert.equal(escOut.diaryPath, null);
  assert.equal(escOut.items.length, 0);

  // #10-#14, #26, #27 (Android): real sh/awk parity
  const shExe = ["C:\\Program Files\\Git\\bin\\sh.exe", "C:\\Program Files\\Git\\usr\\bin\\sh.exe"].find((p) => fs.existsSync(p));
  if (shExe) {
    const shScript = path.join(ROOT, "scripts", "android-reminder", "todo-reminder.sh").replace(/\\/g, "/");
    const runSh = (vaultDir, extraArgs = []) => {
      const stateDir = path.join(cliTmp, "sh-state-" + Math.random().toString(36).slice(2, 8));
      const out = execFileSync(
        shExe,
        [shScript, "step", "--vault", vaultDir.replace(/\\/g, "/"), "--state-dir", stateDir.replace(/\\/g, "/"), "--dry-run", ...extraArgs],
        { encoding: "utf8" }
      );
      return JSON.parse(out.trim());
    };
    const shVault = path.join(cliTmp, "sh-vault");
    const shDiaryDir = path.join(shVault, "日记", "2026", "12");
    fs.mkdirSync(shDiaryDir, { recursive: true });
    const shDoc =
      "\uFEFF" +
      mkDiary(
        [
          "- [ ] [工作] 提交周报 1000 (T=5",
          "  0930 缩进备注不应截断",
          "- [ ] 开会 1700 (T=0",
          "- [ ] 写报告 1400 (T=5",
        ],
        [
          "10\u300000.20[工作]提交周报",
          "18 14.23  .36开会",
        ]
      );
    fs.writeFileSync(path.join(shDiaryDir, `${TEST_DAY}.md`), shDoc, "utf8");
    const shRes = runSh(shVault, ["--now", `${TEST_DAY} 13:55:00`]);
    assert.equal(shRes.dueCount, 1);
    assert.match(shRes.msg, /写报告/);
    const shEsc = runSh(shVault, ["--diary-folder", "../outside", "--now", `${TEST_DAY} 09:55:00`]);
    assert.equal(shEsc.dueCount, 0);
  }

  // #20, #21, #22, #27, #32, #33, #34 & UI-1/UI-2 (Plugin host layer)
  const { plugin, note, records } = await mockJournal(t, false, undefined, {
    initialData: {
      diaryFolder: "",
      hourlyReminder: "false",
      quietStart: "99:99",
      categories: [null, { id: "chores", name: "日常杂务", color: "#B8B1A6", keywords: ["打扫", 123, ""] }],
    },
  });
  assert.equal(plugin.settings.diaryFolder, "日记");
  assert.equal(plugin.settings.hourlyReminder, true);
  assert.equal(plugin.settings.quietStart, "23:00");
  assert.equal(plugin.settings.categories[0].color, "#786E65");
  assert.deepEqual(plugin.settings.categories[0].keywords, ["打扫"]);

  // #22: invalid months rejected
  await assert.rejects(async () => await plugin.openOrCreateMonthIndex("2026-00"), /无效的月份格式/);
  await assert.rejects(async () => await plugin.openOrCreateMonthIndex("2026-13"), /无效的月份格式/);
  await assert.rejects(async () => await plugin.exportMonthReportHtml("2026-13"), /无效的月份格式/);

  // #27 & #33: `..` path traversal and non-.md attachments rejected
  assert.equal(plugin.isInDiaryFolder("日记/../其他/2026-12-25.md"), false);
  assert.equal(plugin.getDiaryDateFromPath("日记/../其他/2026-12-25.md"), null);
  assert.equal(plugin.getDiaryDateFromFile({ path: "日记/2026/12/2026-12-24.png", basename: "2026-12-24", extension: "png" }), null);

  // #21: deleting yesterday refreshes today's editor decorations
  note(`日记/2026/12/${TEST_PREV}.md`, "## 时间轴\n23 10睡觉\n");
  note(`日记/2026/12/${TEST_DAY}.md`, "## 时间轴\n07 .00\n");
  let refreshCount = 0;
  plugin.refreshTimelineEditorDecorations = () => { refreshCount += 1; };
  await plugin.resolvePriorForDate(TEST_DAY, { refreshEditors: true });
  const beforeDel = refreshCount;
  records.delete(`日记/2026/12/${TEST_PREV}.md`);
  await plugin.invalidatePrevDayCarryForDate(TEST_PREV);
  assert.ok(refreshCount > beforeDel, "deleting yesterday must refresh today's editor decorations");

  // #34: YAML inline comment `# 月索引` does not trigger month-index mode
  const commentNote = "---\ntags: 日记 # 月索引\ndate: '2026-12-25'\n---\n01 测试\n";
  const commentDecos = timelineDecorations(plugin, commentNote, { path: "日记/2026/12/2026-12-25.md" });
  assert.equal(commentDecos.some((d) => d.decoration.class === "tj-month-day-line"), false);

  // UI-2: styles.css solid circle color swatch rules
  const cssSrc = fs.readFileSync(path.join(ROOT, "src", "plugin", "styles.css"), "utf8");
  assert.match(cssSrc, /input\[type="color"\]\.tj-dict-color/);
  assert.match(cssSrc, /aspect-ratio:\s*1\s*\/\s*1/);
  assert.match(cssSrc, /::-webkit-color-swatch/);

  // Round-2 bug-hunt regressions (R2-1..R2-6)
  // R2-4: `12.65吃饭` must warn and never become legacy `:12` event titled `"65吃饭"`
  const [badTitledMin] = parseMultiDayLogs([{ date: TEST_DAY, content: mkDiary([], ["08 00.05喝水  12.65吃饭  .30散步"]) }]);
  assert.equal(badTitledMin.events.some((e) => e.title === "65吃饭"), false);
  assert.deepEqual(badTitledMin.events.map((e) => [e.title, e.durationMin]), [["喝水", 5], ["散步", 25]]);
  assert.ok(badTitledMin.warnings.length > 0);

  // R2-6: `settings.diaryFolder = "../escape"` sanitized on load & blocked at write guard
  const { plugin: escPlugin } = await mockJournal(t, false, undefined, {
    initialData: { diaryFolder: "../escape" },
  });
  assert.equal(escPlugin.settings.diaryFolder, "日记");
  assert.ok(escPlugin.getProtectionReason("../escape/2026/12/2026-12-00 月索引.md"));

  // R2-1, R2-2, R2-3: Android parity for reverse named close, up/down same-hour pairing, and marked-plan rollback/carry
  if (shExe) {
    const shScript = path.join(ROOT, "scripts", "android-reminder", "todo-reminder.sh").replace(/\\/g, "/");
    const runShPair = (prevContent, todayContent, nowStr) => {
      const pairVault = path.join(cliTmp, "r2-vault-" + Math.random().toString(36).slice(2, 8));
      const pairState = path.join(cliTmp, "r2-state-" + Math.random().toString(36).slice(2, 8));
      const dDir = path.join(pairVault, "日记", "2026", "12");
      fs.mkdirSync(dDir, { recursive: true });
      if (prevContent != null) fs.writeFileSync(path.join(dDir, `${TEST_PREV}.md`), prevContent, "utf8");
      fs.writeFileSync(path.join(dDir, `${TEST_DAY}.md`), todayContent, "utf8");
      const out = execFileSync(
        shExe,
        [shScript, "step", "--vault", pairVault.replace(/\\/g, "/"), "--state-dir", pairState.replace(/\\/g, "/"), "--now", nowStr, "--dry-run"],
        { encoding: "utf8" }
      );
      return JSON.parse(out.trim());
    };
    // R2-1: reverse `.30看书` preserves open `10 40写作` & does not mark `看书` done
    const r2_1 = runShPair(null, mkDiary(["- [ ] 写作 1040 (T=5", "- [ ] 看书 .1030 (T=5"], ["10 40写作  .30看书"]), `${TEST_DAY} 10:29:00`);
    assert.equal(r2_1.dueCount, 1);
    assert.match(r2_1.msg, /看书/);
    // R2-2: `↑` does not merge `写代码10` + `写代码.50` across `写代码30`; `↓` merges same-hour `吃饭10` + `吃饭.50`
    const r2_2a = runShPair(null, mkDiary(["- [ ] 写代码 .0950 (T=5", "- [ ] 写代码 1500 (T=5"], ["08 写代码10  写代码30", "09 写代码.50", "10 05.20↑"]), `${TEST_DAY} 09:45:00`);
    assert.equal(r2_2a.dueCount, 1);
    assert.match(r2_2a.msg, /写代码.*09:50/);
    const r2_2b = runShPair(null, mkDiary(["- [ ] 吃饭 .0950 (T=5", "- [ ] 吃饭 1500 (T=5"], ["08 05.20↓", "09 吃饭10  吃饭.50"]), `${TEST_DAY} 09:45:00`);
    assert.equal(r2_2b.dueCount, 0);
    // R2-3: failed `int写作1)` & cross-day voided open `写作1)` release marked slots
    const r2_3a = runShPair("## 时间轴\n23 写作1)30\n", mkDiary(["- [ ] 写作1) 0930 (T=5"], ["09 00.10喝水  int写作1)  .20看书  写作1)30", "11 00.20写作1)"]), `${TEST_DAY} 09:25:00`);
    assert.equal(r2_3a.dueCount, 0);
    const r2_3c = runShPair("## 时间轴\n23 10写作1)  写作1)10\n", mkDiary(["- [ ] 写作1) 1230 (T=5"], ["01 .20看书", "02 10.20写作1)", "12 写作1)30"]), `${TEST_DAY} 12:25:00`);
    assert.equal(r2_3c.dueCount, 1);
    assert.match(r2_3c.msg, /写作1\).*12:30/);
  }
});

test("5-category empty defaults, legacy data.json migration, and responsive mobile picker layout", async (t) => {
  assert.deepEqual(
    DEFAULT_CATEGORIES.map((c) => [c.id, c.name, c.color, c.keywords]),
    [
      ["core", "工作学习", "#3B82B8", []],
      ["life", "生活起居", "#86BC60", []],
      ["sleep", "睡眠", "#5C6B9E", []],
      ["browse", "休闲娱乐", "#C4639A", []],
      ["chores", "日常杂务", "#786E65", []],
    ]
  );

  // Default dictionary is empty: arbitrary titles stay unclassified unless tagged or sleep-in-bed
  assert.equal(classifyEventTitle("编程", null, DEFAULT_CATEGORIES, false).id, "unclassified");
  assert.equal(classifyEventTitle("睡觉", null, DEFAULT_CATEGORIES, true).id, "sleep");
  assert.equal(classifyEventTitle("读书", "工作学习", DEFAULT_CATEGORIES, false).id, "core");

  // Legacy 8-category config migrates cleanly via loadSettings without losing custom keywords
  const legacySaved = {
    categories: [
      { id: "core", name: "专注投入", color: "#3B82B8", keywords: ["Agent", "游戏机", "游戏", "自定义课题"] },
      { id: "life", name: "饮食起居", color: "#86BC60", keywords: ["做饭", "泡茶", "吃", "蛋白粉", "洗澡", "剪指甲", "自定义起居"] },
      { id: "sleep", name: "睡眠", color: "#5C6B9E", keywords: ["睡觉", "醒来"] },
      { id: "chores", name: "日常杂务", color: "#B8B1A6", keywords: ["打扫"] },
    ],
  };
  const { plugin } = await mockJournal(t, false, undefined, { initialData: legacySaved });
  assert.deepEqual(
    plugin.settings.categories.map((c) => [c.id, c.name, c.color]),
    [
      ["core", "工作学习", "#3B82B8"],
      ["play", "专注娱乐", "#C4639A"],
      ["diet", "饮食吃喝", "#C8A03C"],
      ["life", "生活起居", "#86BC60"],
      ["sleep", "睡眠", "#5C6B9E"],
      ["chores", "日常杂务", "#786E65"],
    ]
  );
  assert.deepEqual(plugin.settings.categories[0].keywords, ["Agent", "自定义课题"]);
  assert.deepEqual(plugin.settings.categories[1].keywords, ["游戏机", "游戏"]);
  assert.deepEqual(plugin.settings.categories[2].keywords, ["做饭", "泡茶", "吃", "蛋白粉"]);
  assert.deepEqual(plugin.settings.categories[3].keywords, ["洗澡", "剪指甲", "自定义起居"]);

  // Migration is idempotent and never re-adds deleted split categories
  const migratedAgain = migrateLegacyCategories(plugin.settings.categories);
  assert.deepEqual(migratedAgain, plugin.settings.categories);
  const userRemovedPlay = plugin.settings.categories.filter((c) => c.id !== "play");
  assert.deepEqual(migrateLegacyCategories(userRemovedPlay), userRemovedPlay);

  // 2-row 5-column mobile/narrow picker layout rules in styles.css & view.js
  const cssSrc = fs.readFileSync(path.join(ROOT, "src", "plugin", "styles.css"), "utf8");
  const viewSrc = fs.readFileSync(path.join(ROOT, "src", "plugin", "view.js"), "utf8");
  assert.match(cssSrc, /container:\s*tj-cat-picker\s*\/\s*inline-size/);
  assert.match(cssSrc, /repeat\(var\(--tj-cat-cols,\s*5\),\s*minmax\(0,\s*1fr\)\)/);
  assert.match(cssSrc, /\.is-mobile\s+\.tj-cat-chip[\s\S]*?font-size:\s*clamp\(/);
  assert.match(viewSrc, /Math\.max\(4,\s*Math\.ceil\(cats\.length\s*\/\s*2\)\)/);
});

test("Windows journal-reminder.ps1 dynamic trigger, cooldown, quiet-window deferral, sync mode and launcher wiring", { skip: process.platform !== "win32" }, (t) => {
  const scriptPath = path.join(ROOT, "scripts", "windows-reminder", "journal-reminder.ps1");
  const tmpVault = makeProjectTempDir(t, "win-journal-dynamic-");
  const stateFile = path.join(tmpVault, "state.json");
  const pluginDir = path.join(tmpVault, ".obsidian", "plugins", "obsidian-journal-timeline");
  fs.mkdirSync(pluginDir, { recursive: true });
  const writeCfg = (cfg) => {
    fs.writeFileSync(path.join(pluginDir, "data.json"), JSON.stringify(cfg, null, 2), "utf8");
  };
  const runScript = (nowIso, mode = "run") => {
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath,
        "-Mode", mode,
        "-VaultPath", tmpVault,
        "-StateFile", stateFile,
        "-NowOverride", nowIso,
        "-DryRun",
      ],
      { encoding: "utf8" }
    ).trim();
    return JSON.parse(out);
  };

  writeCfg({ diaryFolder: "日记", hourlyReminder: true, doNotDisturb: false, quietStart: "23:00", quietEnd: "08:00" });

  // Inside quiet window schedules wake-up at quietEnd + 5s without creating state.json
  const quietRes = runScript("2026-12-23T07:30:00+08:00");
  assert.equal(quietRes.reason, "quiet-window");
  assert.equal(quietRes.nextTrigger, "2026-12-23T08:00:05");
  assert.equal(fs.existsSync(stateFile), false);

  // Real diary saved at 13:17:33 arms dynamic trigger at 14:18:05 (same minute bucket 13:17:00..59)
  const diaryPath = path.join(tmpVault, "日记", "2026", "12", "2026-12-23.md");
  fs.mkdirSync(path.dirname(diaryPath), { recursive: true });
  fs.writeFileSync(diaryPath, "## 1317 A 今日待办\n", "utf8");
  const mtime1 = new Date("2026-12-23T13:17:33+08:00");
  fs.utimesSync(diaryPath, mtime1, mtime1);

  const recentSync = runScript("2026-12-23T13:18:00+08:00", "sync");
  assert.equal(recentSync.action, "skip");
  assert.equal(recentSync.reason, "recent-edit");
  assert.equal(recentSync.nextTrigger, "2026-12-23T14:18:05");

  // Same minute bucket (13:17:58) keeps exact same target 14:18:05
  const mtime1b = new Date("2026-12-23T13:17:58+08:00");
  fs.utimesSync(diaryPath, mtime1b, mtime1b);
  assert.equal(runScript("2026-12-23T13:18:10+08:00", "sync").nextTrigger, "2026-12-23T14:18:05");

  // At 14:17:40 (past 60m threshold, 25s before 14:18:05 due trigger) sync preserves future 14:18:05 trigger
  const mtime1c = new Date("2026-12-23T13:17:33+08:00");
  fs.utimesSync(diaryPath, mtime1c, mtime1c);
  const preTriggerSync = runScript("2026-12-23T14:17:40+08:00", "sync");
  assert.equal(preTriggerSync.action, "sync");
  assert.equal(preTriggerSync.reason, "diary-stale-deferred");
  assert.equal(preTriggerSync.nextTrigger, "2026-12-23T14:18:05");

  // At 14:18:05 run mode fires notification and schedules +15m repeat trigger at 14:33:05
  const dueRun = runScript("2026-12-23T14:18:05+08:00", "run");
  assert.equal(dueRun.action, "notify");
  assert.equal(dueRun.reason, "diary-stale");
  assert.equal(dueRun.nextTrigger, "2026-12-23T14:33:05");

  // Sync mode does not fire toast when already past due trigger
  const staleSync = runScript("2026-12-23T14:18:05+08:00", "sync");
  assert.equal(staleSync.action, "sync");
  assert.equal(staleSync.reason, "diary-stale-deferred");
  assert.equal(staleSync.nextTrigger, "none");

  // Cooldown suppresses duplicate fallback run 55s after notification for the same mtime anchor
  fs.writeFileSync(
    stateFile,
    JSON.stringify({
      date: "2026-12-23",
      lastNotifiedAt: "2026-12-23T14:18:05+08:00",
      lastNotifiedAnchor: "diary:" + dueRun.diaryMtime,
    }),
    "utf8"
  );
  const cooldownRun = runScript("2026-12-23T14:19:00+08:00", "run");
  assert.equal(cooldownRun.action, "skip");
  assert.equal(cooldownRun.reason, "notify-cooldown");
  assert.equal(cooldownRun.nextTrigger, "2026-12-23T14:33:05");

  // Sync 15s before repeat trigger (after 14m30s cooldown ends) still preserves 14:33:05 repeat trigger
  const preRepeatSync = runScript("2026-12-23T14:32:50+08:00", "sync");
  assert.equal(preRepeatSync.action, "sync");
  assert.equal(preRepeatSync.reason, "diary-stale-deferred");
  assert.equal(preRepeatSync.nextTrigger, "2026-12-23T14:33:05");

  // After 15 minutes cooldown expires and repeat notification fires
  const repeatRun = runScript("2026-12-23T14:33:05+08:00", "run");
  assert.equal(repeatRun.action, "notify");
  assert.equal(repeatRun.reason, "diary-stale");

  // Due time falling inside quiet window defers to next day quietEnd + 5s
  const lateEdit = new Date("2026-12-23T22:30:10+08:00");
  fs.utimesSync(diaryPath, lateEdit, lateEdit);
  const quietDefer = runScript("2026-12-23T22:31:00+08:00", "sync");
  assert.equal(quietDefer.reason, "recent-edit");
  assert.equal(quietDefer.nextTrigger, "2026-12-24T08:00:05");

  // DND & disabled clear dynamic trigger
  writeCfg({ diaryFolder: "日记", hourlyReminder: true, doNotDisturb: true, quietStart: "23:00", quietEnd: "08:00" });
  assert.equal(runScript("2026-12-23T22:31:00+08:00", "sync").nextTrigger, "none");
  writeCfg({ diaryFolder: "日记", hourlyReminder: false, doNotDisturb: false, quietStart: "23:00", quietEnd: "08:00" });
  assert.equal(runScript("2026-12-23T22:31:00+08:00", "sync").nextTrigger, "none");

  // Static check on install/uninstall/vbs wiring & pure LF bytes
  const installSrc = fs.readFileSync(path.join(ROOT, "scripts", "windows-reminder", "install-task.ps1"), "utf8");
  const uninstallSrc = fs.readFileSync(path.join(ROOT, "scripts", "windows-reminder", "uninstall-task.ps1"), "utf8");
  const vbsSrc = fs.readFileSync(path.join(ROOT, "scripts", "windows-reminder", "run-hidden.vbs"), "utf8");
  assert.match(installSrc, /journal-sync-launcher\.vbs/);
  assert.match(installSrc, /\$vbsPathArg.*\$vaultArg.*\$taskArg.*\$hourlyTaskArg/);
  assert.match(vbsSrc, /-TaskName/);
  assert.ok(
    uninstallSrc.indexOf("journal-sync-launcher.vbs") > 0 &&
    uninstallSrc.indexOf("journal-sync-launcher.vbs") < uninstallSrc.indexOf("if (-not $KeepState)"),
    "uninstall-task.ps1 must remove journal-sync-launcher.vbs even with -KeepState"
  );
  for (const rel of [
    "scripts/windows-reminder/journal-reminder.ps1",
    "scripts/windows-reminder/run-hidden.vbs",
    "scripts/windows-reminder/install-task.ps1",
    "scripts/windows-reminder/uninstall-task.ps1",
  ]) {
    const raw = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(raw.includes(0x0d), false, `${rel} must use pure LF`);
  }
});

test("Desktop plugin debounces journal reminder sync by minute bucket, reacts to reminder settings, and flushes on unload", async (t) => {
  const { plugin, note } = await mockJournal(t);
  let spawnedCount = 0;
  plugin.spawnDesktopJournalSyncLauncher = () => { spawnedCount += 1; };
  plugin.now = () => new Date(2026, 11, 25, 13, 17, 10);

  const todayFile = note("日记/2026/12/2026-12-25.md", "## 1317 A 今日待办\n");
  todayFile.stat = { mtime: new Date(2026, 11, 25, 13, 17, 10).getTime() };

  // First sync in minute 13:17 spawns once; second save in same minute deduplicates
  plugin.syncDesktopJournalReminderNow();
  assert.equal(spawnedCount, 1);
  todayFile.stat = { mtime: new Date(2026, 11, 25, 13, 17, 55).getTime() };
  plugin.syncDesktopJournalReminderNow();
  assert.equal(spawnedCount, 1);

  // Next minute 13:18 spawns again
  todayFile.stat = { mtime: new Date(2026, 11, 25, 13, 18, 2).getTime() };
  plugin.syncDesktopJournalReminderNow();
  assert.equal(spawnedCount, 2);

  // Editing unrelated category dict does NOT schedule journal reminder sync; toggling DND DOES
  let scheduledCount = 0;
  plugin.scheduleDesktopJournalReminderSync = () => { scheduledCount += 1; };
  plugin.settings.categories[0].keywords.push("测试词");
  await plugin.saveSettings({ skipViewRefresh: true });
  assert.equal(scheduledCount, 0);
  await plugin.setDoNotDisturb(true);
  assert.equal(scheduledCount, 1);

  // onunload flushes pending journal sync timer synchronously
  plugin._journalReminderTimer = setTimeout(() => {}, 60000);
  plugin.onunload();
  assert.equal(spawnedCount, 3);
});

test("Clicking a bounded timeline gap inserts `int` at the exact slot, respects plans/cross-day/dedupe, and rejects open edges", async (t) => {
  // 1) Same-hour gap with trailing plan & cross-hour gap with paired bare plan + trailing plan
  const doc1 = diary([], [
    "09 00.40  看书40  会议50",
    "10 05.20喝水  45.55吃饭  散步58",
    "12 10.30午饭",
  ]);
  const [parsed1] = parseMultiDayLogs([{ date: TODAY, content: doc1 }]);
  assert.deepEqual(
    parsed1.intGapAnchors.map((a) => [a.startMin, a.endMin]),
    [
      [9 * 60 + 40, 10 * 60 + 5],
      [10 * 60 + 20, 10 * 60 + 45],
      [10 * 60 + 55, 12 * 60 + 10],
    ]
  );

  // Same-hour gap 10:20-10:45 inserts right between 05.20喝水 and 45.55吃饭
  const sameHourRes = applyGapIntInsert(doc1, TODAY, { startMin: 10 * 60 + 20, endMin: 10 * 60 + 45 });
  assert.equal(sameHourRes.blocked, false);
  assert.equal(sameHourRes.alreadyExists, false);
  const sameHourLines = sameHourRes.content.split("\n");
  assert.equal(sameHourLines[sameHourRes.cursorLine], "10 05.20喝水  int  45.55吃饭  散步58");
  assert.equal(sameHourLines[sameHourRes.cursorLine].slice(0, sameHourRes.cursorCh), "10 05.20喝水  int");

  // Typing a title right at cursorCh makes parser resolve exact 10:20-10:45 interpolated event
  const typedLine =
    sameHourLines[sameHourRes.cursorLine].slice(0, sameHourRes.cursorCh) +
    "刷手机" +
    sameHourLines[sameHourRes.cursorLine].slice(sameHourRes.cursorCh);
  sameHourLines[sameHourRes.cursorLine] = typedLine;
  const [afterType] = parseMultiDayLogs([{ date: TODAY, content: sameHourLines.join("\n") }]);
  const intEv = afterType.events.find((e) => e.title === "刷手机");
  assert.ok(intEv && intEv.isInterpolated);
  assert.equal(intEv.startMinOfDay, 10 * 60 + 20);
  assert.equal(intEv.endMinOfDay, 10 * 60 + 45);

  // Clicking same gap again while bare `int` is still unnamed locates existing `int` without duplicating
  const repeatRes = applyGapIntInsert(sameHourRes.content, TODAY, { startMin: 10 * 60 + 20, endMin: 10 * 60 + 45 });
  assert.equal(repeatRes.blocked, false);
  assert.equal(repeatRes.alreadyExists, true);
  assert.equal(repeatRes.edits.length, 0);
  assert.equal(repeatRes.cursorLine, sameHourRes.cursorLine);
  assert.equal(repeatRes.cursorCh, sameHourRes.cursorCh);

  // Cross-hour gap 09:40-10:05 keeps paired `看书40` intact and inserts before unexecuted `会议50`
  const crossPairedRes = applyGapIntInsert(doc1, TODAY, { startMin: 9 * 60 + 40, endMin: 10 * 60 + 5 });
  assert.equal(crossPairedRes.blocked, false);
  const crossPairedLines = crossPairedRes.content.split("\n");
  assert.equal(crossPairedLines[crossPairedRes.cursorLine], "09 00.40  看书40  int  会议50");
  assert.equal(crossPairedLines[crossPairedRes.cursorLine].slice(0, crossPairedRes.cursorCh), "09 00.40  看书40  int");

  // Cross-hour gap 10:55-12:10 inserts before trailing plan `散步58`
  const crossHourRes = applyGapIntInsert(doc1, TODAY, { startMin: 10 * 60 + 55, endMin: 12 * 60 + 10 });
  assert.equal(crossHourRes.blocked, false);
  const crossHourLines = crossHourRes.content.split("\n");
  assert.equal(crossHourLines[crossHourRes.cursorLine], "10 05.20喝水  45.55吃饭  int  散步58");

  // Unbounded leading/trailing gaps are rejected cleanly
  assert.equal(applyGapIntInsert(doc1, TODAY, { startMin: 0, endMin: 9 * 60 }).blocked, true);
  assert.equal(applyGapIntInsert(doc1, TODAY, { startMin: 12 * 60 + 30, endMin: 1440 }).blocked, true);

  // 2) Cross-midnight sleep boundary: gaps before bedtime (prev day) and after wake (today) both work
  const prevDoc = diary([], ["22 00.30洗漱", "23 30睡觉"]);
  const todayDoc = diary([], ["07 .10睡觉", "08 00.30早饭"]);
  const [prevParsed, todayParsed] = parseMultiDayLogs([
    { date: "2026-12-12", content: prevDoc },
    { date: TODAY, content: todayDoc },
  ]);
  assert.deepEqual(prevParsed.intGapAnchors.map((a) => [a.startMin, a.endMin]), [[22 * 60 + 30, 23 * 60 + 30]]);
  assert.deepEqual(todayParsed.intGapAnchors.map((a) => [a.startMin, a.endMin]), [[7 * 60 + 10, 8 * 60]]);
  const prevGapRes = applyGapIntInsert(prevDoc, "2026-12-12", { startMin: 22 * 60 + 30, endMin: 23 * 60 + 30 });
  assert.equal(prevGapRes.blocked, false);
  assert.equal(prevGapRes.content.split("\n")[prevGapRes.cursorLine], "22 00.30洗漱  int");
  const prior = extractPrevDayCarry(prevDoc, "2026-12-12");
  const todayGapRes = applyGapIntInsert(todayDoc, TODAY, { startMin: 7 * 60 + 10, endMin: 8 * 60 }, { prior });
  assert.equal(todayGapRes.blocked, false);
  assert.equal(todayGapRes.content.split("\n")[todayGapRes.cursorLine], "07 .10睡觉  int");

  // 3) Plugin end-to-end insertGapIntForDate works on historical diary, focuses cursor, dedupes, and notices blocked edge
  const { plugin, note, leaf, records, notices } = await mockJournal(t);
  const histDate = "2026-12-11";
  const histFile = note("日记/2026/12/2026-12-11.md", diary([], ["09 00.20早饭", "10 10.30工作"]));
  const ok1 = await plugin.insertGapIntForDate(histDate, { startMin: 9 * 60 + 20, endMin: 10 * 60 + 10 }, { skipViewRefresh: true });
  assert.equal(ok1, true);
  assert.match(records.get(histFile.path).content, /09 00\.20早饭  int/);
  assert.equal(leaf.view.file.path, histFile.path);
  const cursorAfter1 = { ...leaf.view.editor.getCursor() };
  assert.equal(leaf.view.editor.getValue().split("\n")[cursorAfter1.line].slice(0, cursorAfter1.ch), "09 00.20早饭  int");

  // Second click on same unnamed gap focuses cursor without inserting a second `int`
  const ok2 = await plugin.insertGapIntForDate(histDate, { startMin: 9 * 60 + 20, endMin: 10 * 60 + 10 }, { skipViewRefresh: true });
  assert.equal(ok2, true);
  assert.equal(records.get(histFile.path).content.match(/\bint\b/g).length, 1);
  assert.ok(notices.some((msg) => /已有待填的 int/.test(msg)));

  // Clicking trailing open gap emits clear notice and leaves content untouched
  const okEdge = await plugin.insertGapIntForDate(histDate, { startMin: 10 * 60 + 30, endMin: 1440 }, { skipViewRefresh: true });
  assert.equal(okEdge, false);
  assert.ok(notices.some((msg) => /缺少前后相邻事项/.test(msg)));

  // 4) Audit review fixes:
  // (a) Interrupted middle records (`10 20乙 int丙` or orphan `10 .25`) insert before next valid start and dedupe cleanly
  const interruptedDoc1 = diary([], ["09 00.20甲", "10 20乙  int丙", "11 00.30丁"]);
  const [intParsed1] = parseMultiDayLogs([{ date: TODAY, content: interruptedDoc1 }]);
  assert.deepEqual(intParsed1.intGapAnchors.map((a) => [a.startMin, a.endMin]), [[9 * 60 + 20, 11 * 60]]);
  const intFix1 = applyGapIntInsert(interruptedDoc1, TODAY, { startMin: 9 * 60 + 20, endMin: 11 * 60 });
  assert.equal(intFix1.blocked, false);
  assert.equal(intFix1.content.split("\n")[intFix1.cursorLine], "11 int  00.30丁");
  // Second click locates existing `int` on line 11 without inserting a duplicate
  const intFix1Repeat = applyGapIntInsert(intFix1.content, TODAY, { startMin: 9 * 60 + 20, endMin: 11 * 60 });
  assert.equal(intFix1Repeat.alreadyExists, true);
  assert.equal(intFix1Repeat.edits.length, 0);
  // Filling in the title yields full 09:20-11:00 interpolated event
  const intFix1Named = intFix1.content.replace("11 int  00.30丁", "11 int补记  00.30丁");
  const [intFix1Final] = parseMultiDayLogs([{ date: TODAY, content: intFix1Named }]);
  const intFix1Ev = intFix1Final.events.find((e) => e.title === "补记");
  assert.ok(intFix1Ev && intFix1Ev.startMinOfDay === 9 * 60 + 20 && intFix1Ev.endMinOfDay === 11 * 60);

  const interruptedDoc2 = diary([], ["09 00.20甲", "10 .25", "11 00.30丁"]);
  const intFix2 = applyGapIntInsert(interruptedDoc2, TODAY, { startMin: 9 * 60 + 20, endMin: 11 * 60 });
  assert.equal(intFix2.blocked, false);
  assert.equal(intFix2.content.split("\n")[intFix2.cursorLine], "11 int  00.30丁");
  const intFix2Named = intFix2.content.replace("11 int  00.30丁", "11 int补记  00.30丁");
  const [intFix2Final] = parseMultiDayLogs([{ date: TODAY, content: intFix2Named }]);
  const intFix2Ev = intFix2Final.events.find((e) => e.title === "补记");
  assert.ok(intFix2Ev && intFix2Ev.startMinOfDay === 9 * 60 + 20 && intFix2Ev.endMinOfDay === 11 * 60);

  // (b) Gap before an active/unclosed open event (`09 00.20甲  45乙`) matches by pointer minute and inserts cleanly
  // (c) Desktop drag-out-and-return cancels click; mobile touchend validates changedTouches final drop coordinate
  const openGapDoc = diary([], ["09 00.20甲  45乙"]);
  const [openGapDay] = parseMultiDayLogs([{ date: TODAY, content: openGapDoc }]);
  assert.deepEqual(openGapDay.intGapAnchors.map((a) => [a.startMin, a.endMin]), [[9 * 60 + 20, 9 * 60 + 45]]);

  const makeMockEl = (tag = "div") => {
    const listeners = new Map();
    const classes = new Set();
    const attrs = new Map();
    const children = [];
    const el = {
      tag,
      hidden: false,
      textContent: "",
      style: {},
      clientLeft: 0,
      clientTop: 0,
      clientWidth: 360,
      clientHeight: 144,
      offsetWidth: 160,
      offsetHeight: 40,
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 360, bottom: 144, width: 360, height: 144 }),
      createDiv: (opts = {}) => {
        const child = makeMockEl("div");
        child.cls = opts.cls || "";
        children.push(child);
        return child;
      },
      createSpan: (opts = {}) => {
        const child = makeMockEl("span");
        child.cls = opts.cls || "";
        children.push(child);
        return child;
      },
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
      dispatch: (type, event = {}) => {
        for (const fn of [...(listeners.get(type) || [])]) fn(event);
      },
      setPointerCapture: () => {},
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
      contains: () => true,
      children,
    };
    return el;
  };
  const docEl = makeMockEl("document");
  docEl.documentElement = makeMockEl("html");
  docEl.defaultView = makeMockEl("window");
  const card = makeMockEl("div");
  const box = makeMockEl("div");
  box.ownerDocument = docEl;
  const svg = makeMockEl("svg");
  const pointerG = makeMockEl("g");
  const outlineLine = makeMockEl("line");
  const coreLine = makeMockEl("line");
  const headCircle = makeMockEl("circle");
  pointerG.querySelector = (sel) =>
    sel === ".tj-pointer-outline" ? outlineLine : sel === ".tj-pointer-core" ? coreLine : headCircle;
  svg.querySelector = (sel) => (sel === ".tj-timeline-pointer" ? pointerG : null);
  svg.querySelectorAll = () => [];
  box.querySelector = (sel) => (sel === "svg" ? svg : null);

  // Load mountDayTimeline through sandboxed obsidian mock
  const Module = require("node:module");
  const origLoad = Module._load;
  let mountDayTimeline;
  try {
    Module._load = function (request, parent, isMain) {
      if (request === "obsidian") return { ItemView: class {}, Notice: class {} };
      return origLoad.call(this, request, parent, isMain);
    };
    delete require.cache[require.resolve("../src/plugin/view.js")];
    ({ mountDayTimeline } = require("../src/plugin/view.js"));
  } finally {
    Module._load = origLoad;
  }

  const clickedGaps = [];
  const cleanup = mountDayTimeline(card, box, openGapDay, {
    onGapClick: (gap) => clickedGaps.push(gap),
  });
  const xAt0930 = 12 + ((9 * 60 + 30) / 720) * 336;
  const yRow0 = 30;
  const xAt1100 = 12 + ((11 * 60) / 720) * 336;

  // Hovering 09:30 shows insertable class & 09:20–09:45 hint; hovering 11:00 clears insertable class
  card.dispatch("pointerenter", { pointerType: "mouse", clientX: xAt0930, clientY: yRow0 });
  assert.equal(box.classList.contains("is-gap-insertable"), true);
  assert.match(card.children[0].children[2].textContent, /09:20–09:45.*点击插入 int/);
  docEl.dispatch("pointermove", { pointerType: "mouse", clientX: xAt1100, clientY: yRow0 });
  assert.equal(box.classList.contains("is-gap-insertable"), false);

  // Desktop drag 100px away and back to origin MUST NOT trigger click
  card.dispatch("pointerdown", { pointerType: "mouse", button: 0, pointerId: 1, clientX: xAt0930, clientY: yRow0 });
  docEl.dispatch("pointermove", { pointerType: "mouse", pointerId: 1, clientX: xAt0930 + 100, clientY: yRow0 });
  docEl.dispatch("pointermove", { pointerType: "mouse", pointerId: 1, clientX: xAt0930, clientY: yRow0 });
  card.dispatch("pointerup", { pointerType: "mouse", pointerId: 1, clientX: xAt0930, clientY: yRow0 });
  assert.equal(clickedGaps.length, 0);

  // Desktop clean click at 09:30 passes exact anchor gap 09:20–09:45 and inserts cleanly into openGapDoc
  card.dispatch("pointerdown", { pointerType: "mouse", button: 0, pointerId: 2, clientX: xAt0930, clientY: yRow0 });
  card.dispatch("pointerup", { pointerType: "mouse", pointerId: 2, clientX: xAt0930, clientY: yRow0 });
  assert.deepEqual(clickedGaps, [{ startMin: 9 * 60 + 20, endMin: 9 * 60 + 45 }]);
  const openGapInserted = applyGapIntInsert(openGapDoc, TODAY, clickedGaps[0]);
  assert.equal(openGapInserted.blocked, false);
  assert.equal(openGapInserted.content.split("\n")[openGapInserted.cursorLine], "09 00.20甲  int  45乙");

  // Mobile short tap (before 220ms long-press activates tooltip) MUST NOT trigger insert
  await Promise.resolve();
  box.dispatch("touchstart", { touches: [{ identifier: 7, clientX: xAt0930, clientY: yRow0 }] });
  box.dispatch("touchend", { changedTouches: [{ identifier: 7, clientX: xAt0930 + 2, clientY: yRow0 }] });
  assert.equal(clickedGaps.length, 1);

  // Mobile long-press activating tooltip on insertable gap triggers ONLY on release while tooltip still shows that gap
  const xAt0910 = 12 + ((9 * 60 + 10) / 720) * 336;
  await Promise.resolve();
  box.dispatch("touchstart", { touches: [{ identifier: 8, clientX: xAt0930, clientY: yRow0 }] });
  await new Promise((r) => setTimeout(r, 250));
  assert.match(card.children[0].children[2].textContent, /09:20–09:45.*松手插入 int/);
  box.dispatch("touchend", { changedTouches: [{ identifier: 8, clientX: xAt0930, clientY: yRow0 }] });
  assert.equal(clickedGaps.length, 2);
  assert.deepEqual(clickedGaps[1], { startMin: 9 * 60 + 20, endMin: 9 * 60 + 45 });

  // Mobile long-press dragging from gap onto recorded segment (09:10) cancels insert on release
  await Promise.resolve();
  box.dispatch("touchstart", { touches: [{ identifier: 9, clientX: xAt0930, clientY: yRow0 }] });
  await new Promise((r) => setTimeout(r, 250));
  box.dispatch("touchmove", {
    touches: [{ identifier: 9, clientX: xAt0910, clientY: yRow0 }],
    preventDefault() {},
    stopPropagation() {},
  });
  box.dispatch("touchend", { changedTouches: [{ identifier: 9, clientX: xAt0910, clientY: yRow0 }] });
  assert.equal(clickedGaps.length, 2);

  // Mobile long-press dragging onto non-insertable open trailing gap (11:00) cancels insert on release
  await Promise.resolve();
  box.dispatch("touchstart", { touches: [{ identifier: 10, clientX: xAt0930, clientY: yRow0 }] });
  await new Promise((r) => setTimeout(r, 250));
  box.dispatch("touchmove", {
    touches: [{ identifier: 10, clientX: xAt1100, clientY: yRow0 }],
    preventDefault() {},
    stopPropagation() {},
  });
  box.dispatch("touchend", { changedTouches: [{ identifier: 10, clientX: xAt1100, clientY: yRow0 }] });
  assert.equal(clickedGaps.length, 2);
  cleanup();
});

test("auto-complete todos: closed planned/unplanned/multi-segment tasks, anti-bounce, cross-day & busy deferral", () => {
  // 1) Planned single-segment: open (in-progress) MUST NOT check; closed (early/on-time/late/interrupted/end-only) checks
  const baseTasks = [
    "- [ ] 写报告1000-1100",
    "- [ ] 交作业.1800",
    "- [ ] 取快递",
    "- [ ] [每日] 喝药A",
    "- [ ] 学习",
    "- [ ] 校对1)",
    "- [ ] [2/3] 洗头",
    "- [ ] [3] 交房租",
    "- [ ] [2026-12-20] 买票",
    "- [-] 放弃项",
  ];
  const initialDoc = diary(baseTasks, [
    "10 写报告00",
    "11 写报告.00",
    "18 交作业.00",
  ]);
  const snap0 = todoCompletionSnapshot(initialDoc, TODAY);

  // In-progress `13 05写报告00` (after closed events so it stays open) + sub-task `学习：背单词` + inactive titles MUST NOT auto-check anything
  const inProgressDoc = diary(baseTasks, [
    "09 00.20学习：背单词  20.35洗头  35.40交房租  40.50买票  50.55放弃项",
    "10 05写报告00",
    "11 写报告.00",
    "18 交作业.00",
  ]);
  const step1 = reconcileTodoAutoComplete(inProgressDoc, TODAY, snap0);
  assert.equal(step1.edits.length, 0);

  // Close `写报告` (via subsequent event auto-close), close end-only `交作业`, close unplanned `取快递`, `喝药A`, bare-marker `校对1)`
  const closedDoc = diary(baseTasks, [
    "09 00.20学习：背单词  20.35洗头  35.40交房租  40.50买票  50.55放弃项",
    "10 05写报告00  30.40接电话",
    "11 写报告.00",
    "15 10.15取快递  20.25喝药A  30.45校对1)",
    "17 .50交作业",
    "18 交作业.00",
  ]);
  const step2 = reconcileTodoAutoComplete(closedDoc, TODAY, step1.next);
  assert.match(step2.content, /- \[x\] 写报告1000-1100/);
  assert.match(step2.content, /- \[x\] 交作业\.1800/);
  assert.match(step2.content, /- \[x\] 取快递/);
  assert.match(step2.content, /- \[x\] \[每日\] 喝药A/);
  assert.match(step2.content, /- \[x\] 校对1\)/);
  // Exact-title & inactive/future/crossed guards remain untouched
  assert.match(step2.content, /- \[ \] 学习/);
  assert.match(step2.content, /- \[ \] \[2\/3\] 洗头/);
  assert.match(step2.content, /- \[ \] \[3\] 交房租/);
  assert.match(step2.content, /- \[ \] \[2026-12-20\] 买票/);
  assert.match(step2.content, /- \[-\] 放弃项/);

  // 2) Anti-bounce: manually unchecking `[x] -> [ ]` MUST NOT bounce back to `[x]`
  const manualUnchecked = step2.content.replace("- [x] 取快递", "- [ ] 取快递");
  const step3 = reconcileTodoAutoComplete(manualUnchecked, TODAY, step2.next);
  assert.equal(step3.edits.length, 0);
  assert.match(step3.content, /- \[ \] 取快递/);

  // Removing the timeline record resets snapshot to false; closing it again re-triggers auto-check
  const removedEvent = manualUnchecked.replace("10.15取快递  ", "");
  const step4 = reconcileTodoAutoComplete(removedEvent, TODAY, step3.next);
  assert.equal(step4.edits.length, 0);
  const reAddedEvent = removedEvent.replace("15 20.25喝药A", "15 10.15取快递  20.25喝药A");
  const step5 = reconcileTodoAutoComplete(reAddedEvent, TODAY, step4.next);
  assert.match(step5.content, /- \[x\] 取快递/);

  // 3) Multi-segment task: MUST wait until ALL segments are closed
  const multiTasks = ["- [ ] 写论文1)2)3)=1000-1100)1400-1500).1800)"];
  const multi0 = diary(multiTasks, [
    "10 写论文1)00",
    "11 写论文1).00",
    "14 写论文2)00",
    "15 写论文2).00",
    "18 写论文3).00",
  ]);
  const mSnap0 = todoCompletionSnapshot(multi0, TODAY);
  // Segment 1 closed, segment 2 still in-progress (unclosed), segment 3 not started
  const multiPart1 = diary(multiTasks, [
    "10 05写论文1)00",
    "11 .02写论文1).00",
    "14 05写论文2)00",
    "15 写论文2).00",
    "18 写论文3).00",
  ]);
  const mStep1 = reconcileTodoAutoComplete(multiPart1, TODAY, mSnap0);
  assert.equal(mStep1.edits.length, 0);
  assert.match(mStep1.content, /- \[ \] 写论文1\)2\)3\)=1000-1100\)1400-1500\)\.1800\)/);

  // Segment 1 & 2 closed, segment 3 still pending -> still NOT checked
  const multiPart2 = diary(multiTasks, [
    "10 05写论文1)00",
    "11 .02写论文1).00",
    "14 05.45写论文2)00",
    "15 写论文2).00",
    "18 写论文3).00",
  ]);
  const mStep2 = reconcileTodoAutoComplete(multiPart2, TODAY, mStep1.next);
  assert.equal(mStep2.edits.length, 0);

  // All 3 segments closed (segment 3 closed via marker-linked end point) -> auto-checked!
  const multiAll = diary(multiTasks, [
    "10 05写论文1)00",
    "11 .02写论文1).00",
    "14 05.45写论文2)00",
    "15 写论文2).00",
    "17 .50写论文3)",
    "18 写论文3).00",
  ]);
  const mStep3 = reconcileTodoAutoComplete(multiAll, TODAY, mStep2.next);
  assert.equal(mStep3.edits.length, 1);
  assert.match(mStep3.content, /- \[x\] 写论文1\)2\)3\)=1000-1100\)1400-1500\)\.1800\)/);

  // 4) Same-title isolation: checked reservation, two planned times, planned + unplanned mix, and unique cross-hour
  const dupTasks = [
    "- [x] 喝水1000",
    "- [ ] 喝水1030",
    "- [ ] 喝药0900",
    "- [ ] 喝药2100",
    "- [ ] 复盘0900",
    "- [ ] 复盘",
    "- [x] 买菜0900",
    "- [ ] 买菜1000",
  ];
  const dup0 = diary(dupTasks, ["09 05.20买菜00  喝药00  复盘00", "10 01.04喝水00  喝水30  买菜00", "21 喝药00"]);
  const dupSnap0 = todoCompletionSnapshot(dup0, TODAY);
  const dup1 = diary(dupTasks, [
    "09 05.20买菜00  21.25喝药00  复盘00",
    "10 01.04喝水00  喝水30  买菜00",
    "15 10.30买菜",
    "20 10.25复盘",
    "21 喝药00",
  ]);
  const dupRes = reconcileTodoAutoComplete(dup1, TODAY, dupSnap0);
  assert.match(dupRes.content, /- \[ \] 喝水1030/);
  assert.match(dupRes.content, /- \[x\] 喝药0900/);
  assert.match(dupRes.content, /- \[ \] 喝药2100/);
  // Planned `复盘0900` must NOT steal 20:10 `复盘` because another unmarked open `复盘` exists; unplanned `复盘` gets checked
  assert.match(dupRes.content, /- \[ \] 复盘0900/);
  assert.match(dupRes.content, /- \[x\] 复盘/);
  // Already-checked `[x] 买菜0900` reserves its own 09:05 event and does NOT block unique open `买菜1000` cross-hour completion at 15:10
  assert.match(dupRes.content, /- \[x\] 买菜1000/);

  // 5) Cross-day isolation: overnight sleep closing today must NOT check tonight's sleep;
  //    but today's first unmarked single-point inheriting yesterday's closed end DOES check today's task.
  const prevDoc = diary(["- [ ] 睡觉1)2350"], ["23 30.40散步  55睡觉1)"]);
  const todayCross0 = diary(["- [ ] 睡觉1)2350", "- [ ] [每日] 刷牙"], ["23 睡觉1)50"]);
  const crossSnap0 = todoCompletionSnapshot(todayCross0, TODAY, { prevDate: "2026-12-12", prevContent: prevDoc });
  const todayCross1 = diary(["- [ ] 睡觉1)2350", "- [ ] [每日] 刷牙"], ["07 .10睡觉1)  .20刷牙", "23 睡觉1)50"]);
  const crossRes = reconcileTodoAutoComplete(todayCross1, TODAY, crossSnap0, new Set(), {
    prevDate: "2026-12-12",
    prevContent: prevDoc,
  });
  assert.match(crossRes.content, /- \[ \] 睡觉1\)2350/);
  assert.match(crossRes.content, /- \[x\] \[每日\] 刷牙/);

  // 6) Busy task line defers auto-check and preserves `false` in snapshot for retry after cursor moves away
  const busyDoc0 = diary(["- [ ] 跑步1800"], ["18 跑步00"]);
  const busySnap0 = todoCompletionSnapshot(busyDoc0, TODAY);
  const busyDoc1 = diary(["- [ ] 跑步1800"], ["18 05.35跑步00"]);
  const taskLineIdx = busyDoc1.split("\n").findIndex((l) => l.includes("- [ ] 跑步1800"));
  const busyRes = reconcileTodoAutoComplete(busyDoc1, TODAY, busySnap0, new Set([taskLineIdx]));
  assert.equal(busyRes.edits.length, 0);
  assert.equal(busyRes.deferred, true);
  assert.equal(busyRes.next.get([...busySnap0.keys()][0]), false);
  const retryRes = reconcileTodoAutoComplete(busyDoc1, TODAY, busyRes.next, new Set());
  assert.equal(retryRes.edits.length, 1);
  assert.match(retryRes.content, /- \[x\] 跑步1800/);

  // 7) reconcileAutoCompleteAfterEdits maps edits cleanly to original document coordinates
  const beforeQuick = diary(["- [ ] 写代码1000"], ["10 05写代码00"]);
  const quickInsert = applyQuickTimeInsert(beforeQuick, new Date(2026, 11, 13, 10, 45, 0), "end");
  const linked = reconcileAutoCompleteAfterEdits(beforeQuick, quickInsert.edits, TODAY);
  assert.equal(linked.autoEdits.length, 1);
  const appliedQuick = applyTextEdits(beforeQuick, linked.edits);
  assert.match(appliedQuick, /- \[x\] 写代码1000/);
  assert.match(appliedQuick, /10 05\.45写代码00/);
});

test("plugin integration: auto-check in syncOpenPlans cleans leftover tail, respects anti-bounce/external set, and links quick end insert", async (t) => {
  const { plugin, note, leaf, app } = await mockJournal(t);
  plugin._autoCompleteDelayMs = 0;
  const initial = diary(
    ["- [ ] 写论文1)2)=1000-1100)1400-1500)", "- [ ] 写报告1000-1100", "- [ ] 取快递"],
    ["10 写论文1)00  写报告00", "11 写论文1).00  写报告.00", "14 写论文2)00", "15 写论文2).00"]
  );
  const file = note(plugin.todayPaths(TODAY).diary, initial);
  await leaf.openFile(file);
  app.workspace.setActiveLeaf(leaf);
  await new Promise((r) => setTimeout(r, 10));

  // Complete only segment 1 + finish unmarked `写报告` early in hour 10 -> `写论文` stays `[ ]`, `写报告` auto-checks AND cleans `11 写报告.00`
  leaf.view.editor = editorBuffer(
    diary(
      ["- [ ] 写论文1)2)=1000-1100)1400-1500)", "- [ ] 写报告1000-1100", "- [ ] 取快递"],
      ["10 05.50写论文1)00  50.58写报告00", "11 写论文1).00  写报告.00", "14 写论文2)00", "15 写论文2).00"]
    )
  );
  await plugin.syncOpenPlans(plugin._watchedDiary);
  const afterSeg1 = leaf.view.editor.getValue();
  assert.match(afterSeg1, /- \[ \] 写论文1\)2\)=1000-1100\)1400-1500\)/);
  assert.match(afterSeg1, /- \[x\] 写报告1000-1100/);
  assert.doesNotMatch(afterSeg1, /写报告\.00/);
  assert.match(afterSeg1, /14 写论文2\)00/);

  // Complete segment 2 -> auto-checks multi-segment `[x]` while preserving marker-linked deviation anchor `15 写论文2).00`
  leaf.view.editor = editorBuffer(
    afterSeg1.replace("14 写论文2)00", "14 05.40写论文2)00")
  );
  await plugin.syncOpenPlans(plugin._watchedDiary);
  const afterBoth = leaf.view.editor.getValue();
  assert.match(afterBoth, /- \[x\] 写论文1\)2\)=1000-1100\)1400-1500\)/);
  assert.match(afterBoth, /15 写论文2\)\.00/);

  // Manually uncheck `[x] -> [ ]` -> syncOpenPlans MUST NOT bounce it back to `[x]`
  leaf.view.editor = editorBuffer(
    afterBoth.replace("- [x] 写论文1)2)=1000-1100)1400-1500)", "- [ ] 写论文1)2)=1000-1100)1400-1500)")
  );
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 写论文1\)2\)=1000-1100\)1400-1500\)/);

  // External sync (`isExternalSet: true`) carrying an already-closed event for an unchecked task updates baseline without auto-checking
  const externalDoc = diary(
    ["- [ ] 取快递"],
    ["09 10.15取快递"]
  );
  leaf.view.editor = editorBuffer(externalDoc);
  leaf.view.dirty = false;
  plugin.handleEditorDocChange({
    file,
    view: leaf.view,
    doc: { toString: () => externalDoc },
    isExternalSet: true,
  });
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 取快递/);

  // Quick-insert end closes an in-progress unplanned task -> immediately auto-checks `[x]` and preserves cursor!
  const beforeQuickDoc = diary(["- [ ] 写代码"], ["10 05写代码"]);
  leaf.view.editor = editorBuffer(beforeQuickDoc);
  plugin._watchedDiary.completion = todoCompletionSnapshot(beforeQuickDoc, TODAY);
  plugin.now = () => new Date(2026, 11, 13, 10, 42, 0);
  await plugin.insertQuickTimeToToday("end");
  const afterQuick = leaf.view.editor.getValue();
  assert.match(afterQuick, /- \[x\] 写代码/);
  assert.match(afterQuick, /10 05\.42写代码/);
});

test("auto-complete audit regressions: symmetric matching, cross-day markers, quick cleanup & plan-restore completion", () => {
  // #1A: Planned + unplanned same-title tasks MUST NOT double-check across subsequent passes
  const dupMix0 = diary(["- [ ] 复盘0900", "- [ ] 复盘"], ["09 复盘00"]);
  const dupMixSnap0 = todoCompletionSnapshot(dupMix0, TODAY);
  const dupMix1 = diary(["- [ ] 复盘0900", "- [ ] 复盘"], ["09 复盘00", "20 10.25复盘"]);
  const dupPass1 = reconcileTodoAutoComplete(dupMix1, TODAY, dupMixSnap0);
  assert.match(dupPass1.content, /- \[ \] 复盘0900/);
  assert.match(dupPass1.content, /- \[x\] 复盘/);
  const dupPass2 = reconcileTodoAutoComplete(dupPass1.content, TODAY, dupPass1.next);
  assert.equal(dupPass2.edits.length, 0);
  assert.match(dupPass2.content, /- \[ \] 复盘0900/);
  assert.match(dupPass2.content, /- \[x\] 复盘/);

  // #1B: Cross-hour completion snapshot remains true after checking so manual uncheck NEVER bounces back
  const crossHour0 = diary(["- [ ] 买菜1000"], ["10 买菜00"]);
  const crossHourSnap0 = todoCompletionSnapshot(crossHour0, TODAY);
  const crossHour1 = diary(["- [ ] 买菜1000"], ["10 买菜00", "15 10.30买菜"]);
  const chPass1 = reconcileTodoAutoComplete(crossHour1, TODAY, crossHourSnap0);
  assert.match(chPass1.content, /- \[x\] 买菜1000/);
  const chSnapAfterCheck = todoCompletionSnapshot(chPass1.content, TODAY);
  assert.equal([...chSnapAfterCheck.values()][0], true);
  const chManualUncheck = chPass1.content.replace("- [x] 买菜1000", "- [ ] 买菜1000");
  const chPass2 = reconcileTodoAutoComplete(chManualUncheck, TODAY, chSnapAfterCheck);
  assert.equal(chPass2.edits.length, 0);
  assert.match(chPass2.content, /- \[ \] 买菜1000/);

  // #3A: Morning single-point without reliable start hitting yesterday's marked plan MUST NOT check tonight's task or cancel tonight's reminder
  const prevWithUnstartedMarked = diary(["- [ ] 吃药1)2350 (T=10"], ["23 吃药1)50"]);
  const todayMarked0 = diary(["- [ ] 吃药1)2350 (T=10"], ["23 吃药1)50"]);
  const markedSnap0 = todoCompletionSnapshot(todayMarked0, TODAY, {
    prevDate: "2026-12-12",
    prevContent: prevWithUnstartedMarked,
  });
  const todayMarked1 = diary(["- [ ] 吃药1)2350 (T=10"], ["00 .10吃药1)", "23 吃药1)50"]);
  const markedRes = reconcileTodoAutoComplete(todayMarked1, TODAY, markedSnap0, new Set(), {
    prevDate: "2026-12-12",
    prevContent: prevWithUnstartedMarked,
  });
  assert.equal(markedRes.edits.length, 0);
  assert.match(markedRes.content, /- \[ \] 吃药1\)2350/);
  const remAfterPrevMarked = collectTodayTodoReminders(todayMarked1, TODAY, {
    prevDate: "2026-12-12",
    prevContent: prevWithUnstartedMarked,
  });
  assert.equal(remAfterPrevMarked.items.length, 1);

  // #3B: Today's morning marked event inheriting yesterday's closed anchor MUST still auto-check today's task
  const prevClosedAnchor = diary([], ["23 30.50看书"]);
  const todayMorningMarked0 = diary(["- [ ] 早读1)0700 (T=10"], ["07 早读1)00"]);
  const morningSnap0 = todoCompletionSnapshot(todayMorningMarked0, TODAY, {
    prevDate: "2026-12-12",
    prevContent: prevClosedAnchor,
  });
  const todayMorningMarked1 = diary(["- [ ] 早读1)0700 (T=10"], ["07 .20早读1)  早读1)00"]);
  const morningRes = reconcileTodoAutoComplete(todayMorningMarked1, TODAY, morningSnap0, new Set(), {
    prevDate: "2026-12-12",
    prevContent: prevClosedAnchor,
  });
  assert.equal(morningRes.edits.length, 1);
  assert.match(morningRes.content, /- \[x\] 早读1\)0700/);
  const remAfterMorningMarked = collectTodayTodoReminders(todayMorningMarked1, TODAY, {
    prevDate: "2026-12-12",
    prevContent: prevClosedAnchor,
  });
  assert.equal(remAfterMorningMarked.items.length, 0);

  // #3C: Orphan morning close without prev-day diary (`07 .10睡觉1)`) MUST NOT auto-check tonight's `睡觉1)2350`
  const orphanMorning0 = diary(["- [ ] 睡觉1)2350"], ["23 睡觉1)50"]);
  const orphanMorningSnap0 = todoCompletionSnapshot(orphanMorning0, TODAY);
  const orphanMorning1 = diary(["- [ ] 睡觉1)2350"], ["07 .10睡觉1)", "23 睡觉1)50"]);
  const orphanMorningRes = reconcileTodoAutoComplete(orphanMorning1, TODAY, orphanMorningSnap0);
  assert.equal(orphanMorningRes.edits.length, 0);
  assert.match(orphanMorningRes.content, /- \[ \] 睡觉1\)2350/);

  // #5: Quick end insert cleaning orphan cross-hour plan tail (same-line & inserted-line) while preserving marker anchors
  const quickTailBefore = diary(["- [ ] 写报告1000-1100"], ["10 05写报告00", "11 写报告.00"]);
  const qtIns1 = applyQuickTimeInsert(quickTailBefore, new Date(2026, 11, 13, 10, 45, 0), "end");
  const qtLinked1 = reconcileAutoCompleteAfterEdits(quickTailBefore, qtIns1.edits, TODAY, {
    cursorLine: qtIns1.cursorLine,
    cursorCh: qtIns1.cursorCh,
  });
  const qtFinal1 = applyTextEdits(quickTailBefore, qtLinked1.edits);
  assert.match(qtFinal1, /- \[x\] 写报告1000-1100/);
  assert.match(qtFinal1, /10 05\.45写报告00/);
  assert.doesNotMatch(qtFinal1, /写报告\.00/);
  assert.equal(qtFinal1.split("\n")[qtLinked1.cursorLine].slice(0, qtLinked1.cursorCh), "10 05.45写报告00");

  // #5 (new hour line inserted before orphan tail): 11:10 inserts `11 .10` before `12 写报告.00`
  const quickTailNewLine = diary(["- [ ] 写报告1000-1200"], ["10 05写报告00", "12 写报告.00"]);
  const qtIns2 = applyQuickTimeInsert(quickTailNewLine, new Date(2026, 11, 13, 11, 10, 0), "end");
  const qtLinked2 = reconcileAutoCompleteAfterEdits(quickTailNewLine, qtIns2.edits, TODAY, {
    cursorLine: qtIns2.cursorLine,
    cursorCh: qtIns2.cursorCh,
  });
  const qtFinal2 = applyTextEdits(quickTailNewLine, qtLinked2.edits);
  assert.match(qtFinal2, /- \[x\] 写报告1000-1200/);
  assert.match(qtFinal2, /\n11 \.10\n12 /);
  assert.doesNotMatch(qtFinal2, /写报告\.00/);
  assert.equal(qtFinal2.split("\n")[qtLinked2.cursorLine].slice(0, qtLinked2.cursorCh), "11 .10");

  // #5 (marker anchor preservation): marker-linked end placeholder stays as deviation anchor
  const quickMarkedBefore = diary(["- [ ] 写论文1)1000-1100"], ["10 05写论文1)00", "11 写论文1).00"]);
  const qtIns3 = applyQuickTimeInsert(quickMarkedBefore, new Date(2026, 11, 13, 10, 45, 0), "end");
  const qtLinked3 = reconcileAutoCompleteAfterEdits(quickMarkedBefore, qtIns3.edits, TODAY, {
    cursorLine: qtIns3.cursorLine,
    cursorCh: qtIns3.cursorCh,
  });
  const qtFinal3 = applyTextEdits(quickMarkedBefore, qtLinked3.edits);
  assert.match(qtFinal3, /- \[x\] 写论文1\)1000-1100/);
  assert.match(qtFinal3, /11 写论文1\)\.00/);

  // #6: Plan sync restores placeholder that immediately pairs into closed event -> checks & cleans orphan tail in one pass
  const bareRestoreInit = diary(["- [ ] 取快递1000"], ["10 取快递00"]);
  const brPlanPrev = planSnapshot(bareRestoreInit, TODAY);
  const brCompPrev = todoCompletionSnapshot(bareRestoreInit, TODAY);
  const bareRestoreEdited = diary(["- [ ] 取快递1000"], ["10 05.10"]);
  const brSynced = reconcilePlansWithAutoComplete(
    bareRestoreEdited,
    TODAY,
    brPlanPrev,
    brCompPrev,
    new Set()
  );
  const brApplied = applyTextEdits(bareRestoreEdited, brSynced.edits);
  assert.equal(brApplied, brSynced.content);
  assert.match(brApplied, /- \[x\] 取快递1000/);
  assert.match(brApplied, /10 05\.10  取快递00/);

  // #6B: Cross-hour plan restored onto bare timestamp auto-checks while keeping paired end anchor `11 写报告.00`
  const crossRestoreInit = diary(["- [ ] 写报告1000-1100"], ["10 写报告00"]);
  const crPlanPrev = planSnapshot(crossRestoreInit, TODAY);
  const crCompPrev = todoCompletionSnapshot(crossRestoreInit, TODAY);
  const crossRestoreEdited = diary(["- [ ] 写报告1000-1100"], ["10 05.40"]);
  const crSynced = reconcilePlansWithAutoComplete(
    crossRestoreEdited,
    TODAY,
    crPlanPrev,
    crCompPrev,
    new Set()
  );
  const crApplied = applyTextEdits(crossRestoreEdited, crSynced.edits);
  assert.equal(crApplied, crSynced.content);
  assert.match(crApplied, /- \[x\] 写报告1000-1100/);
  assert.match(crApplied, /10 05\.40  写报告00/);
  assert.match(crApplied, /11 写报告\.00/);

  // #6C: Busy cursor on task line defers pass-2 auto-check after plan restore, then checks on retry
  const taskLineForBusy = bareRestoreEdited.split("\n").findIndex((l) => l.includes("- [ ] 取快递1000"));
  const brBusy = reconcilePlansWithAutoComplete(
    bareRestoreEdited,
    TODAY,
    brPlanPrev,
    brCompPrev,
    new Set([taskLineForBusy])
  );
  assert.equal(brBusy.deferred, true);
  assert.match(brBusy.content, /- \[ \] 取快递1000/);
  assert.match(brBusy.content, /10 05\.10  取快递00/);
  const brRetry = reconcilePlansWithAutoComplete(
    brBusy.content,
    TODAY,
    brBusy.nextPlans,
    brBusy.nextCompletion,
    new Set()
  );
  assert.match(brRetry.content, /- \[x\] 取快递1000/);

  // Re-review #1A & #1B: Replacing `10 取快递00` with `10 05.10` when `11 吃饭00` exists MUST NEVER double-check `吃饭1100`
  // (neither immediately nor when hour 10 is busy and retried after moving cursor away)
  const twoTaskInit = diary(["- [ ] 取快递1000", "- [ ] 吃饭1100"], ["10 取快递00", "11 吃饭00"]);
  const twoPlanPrev = planSnapshot(twoTaskInit, TODAY);
  const twoCompPrev = todoCompletionSnapshot(twoTaskInit, TODAY);
  const twoTaskEdited = diary(["- [ ] 取快递1000", "- [ ] 吃饭1100"], ["10 05.10", "11 吃饭00"]);
  const twoDirect = reconcilePlansWithAutoComplete(twoTaskEdited, TODAY, twoPlanPrev, twoCompPrev, new Set());
  assert.equal(applyTextEdits(twoTaskEdited, twoDirect.edits), twoDirect.content);
  assert.match(twoDirect.content, /- \[x\] 取快递1000/);
  assert.match(twoDirect.content, /- \[ \] 吃饭1100/);
  assert.match(twoDirect.content, /10 05\.10  取快递00/);

  const hour10Line = twoTaskEdited.split("\n").findIndex((l) => l.startsWith("10 "));
  const twoBusy = reconcilePlansWithAutoComplete(
    twoTaskEdited,
    TODAY,
    twoPlanPrev,
    twoCompPrev,
    new Set([hour10Line])
  );
  assert.equal(twoBusy.deferred, true);
  assert.match(twoBusy.content, /- \[ \] 取快递1000/);
  assert.match(twoBusy.content, /- \[ \] 吃饭1100/);
  const twoRetry = reconcilePlansWithAutoComplete(
    twoBusy.content,
    TODAY,
    twoBusy.nextPlans,
    twoBusy.nextCompletion,
    new Set()
  );
  assert.match(twoRetry.content, /- \[x\] 取快递1000/);
  assert.match(twoRetry.content, /- \[ \] 吃饭1100/);

  // Re-review #2: Orphan morning end point (`07 .10看书1)` / `07 .10看书` / `07 .10交作业`) MUST NOT check or cancel evening range/end plans
  const orphanRange0 = diary(
    ["- [ ] 看书1)2200-2300 (T", "- [ ] 散步2200-2300 (T", "- [ ] 交作业.2300 (T"],
    ["22 看书1)00  散步00", "23 看书1).00  散步.00  交作业.00"]
  );
  const orphanRangeSnap0 = todoCompletionSnapshot(orphanRange0, TODAY);
  const orphanRange1 = diary(
    ["- [ ] 看书1)2200-2300 (T", "- [ ] 散步2200-2300 (T", "- [ ] 交作业.2300 (T"],
    ["07 .10看书1)", "22 看书1)00  散步00", "23 看书1).00  散步.00  交作业.00"]
  );
  const orphanRangeRes1 = reconcileTodoAutoComplete(orphanRange1, TODAY, orphanRangeSnap0);
  assert.equal(orphanRangeRes1.edits.length, 0);
  assert.match(orphanRangeRes1.content, /- \[ \] 看书1\)2200-2300/);
  assert.equal(collectTodayTodoReminders(orphanRange1, TODAY).items.length, 3);

  const orphanUnmarked1 = diary(
    ["- [ ] 散步2200-2300 (T"],
    ["07 .10散步", "22 散步00", "23 散步.00"]
  );
  const orphanUnmarkedSnap0 = todoCompletionSnapshot(
    diary(["- [ ] 散步2200-2300 (T"], ["22 散步00", "23 散步.00"]),
    TODAY
  );
  assert.equal(reconcileTodoAutoComplete(orphanUnmarked1, TODAY, orphanUnmarkedSnap0).edits.length, 0);
  assert.equal(collectTodayTodoReminders(orphanUnmarked1, TODAY).items.length, 1);

  const orphanEndOnly1 = diary(["- [ ] 交作业.2300 (T"], ["07 .10交作业", "23 交作业.00"]);
  const orphanEndOnlySnap0 = todoCompletionSnapshot(
    diary(["- [ ] 交作业.2300 (T"], ["23 交作业.00"]),
    TODAY
  );
  assert.equal(reconcileTodoAutoComplete(orphanEndOnly1, TODAY, orphanEndOnlySnap0).edits.length, 0);
  assert.equal(collectTodayTodoReminders(orphanEndOnly1, TODAY).items.length, 1);

  // Re-review #3: Converting bare paired start (`10 05  写报告00` + `11 写报告.00`) to named closed (`10 05.45写报告00`)
  // MUST clean newly unpaired `11 写报告.00` even though previous planSnapshot excluded the paired tail
  const bareOpenPaired = diary(["- [ ] 写报告1000-1100"], ["10 05  写报告00", "11 写报告.00"]);
  const bareOpenPlanPrev = planSnapshot(bareOpenPaired, TODAY);
  const bareOpenCompPrev = todoCompletionSnapshot(bareOpenPaired, TODAY);
  assert.equal(bareOpenPlanPrev.has(11), false);
  const namedClosedAfterBare = diary(["- [ ] 写报告1000-1100"], ["10 05.45写报告00", "11 写报告.00"]);
  const namedClosedSynced = reconcilePlansWithAutoComplete(
    namedClosedAfterBare,
    TODAY,
    bareOpenPlanPrev,
    bareOpenCompPrev,
    new Set()
  );
  assert.equal(applyTextEdits(namedClosedAfterBare, namedClosedSynced.edits), namedClosedSynced.content);
  assert.match(namedClosedSynced.content, /- \[x\] 写报告1000-1100/);
  assert.doesNotMatch(namedClosedSynced.content, /写报告\.00/);

  // Re-review round 2 #1: Quick end insert on `10 05` while `10 取快递00` awaits restore and `11 吃饭00` exists MUST NOT mis-check `吃饭1100`
  const quickUnstableBefore = diary(["- [ ] 取快递1000", "- [ ] 吃饭1100"], ["10 05", "11 吃饭00"]);
  const qtUnstableIns = applyQuickTimeInsert(quickUnstableBefore, new Date(2026, 11, 13, 10, 42, 0), "end");
  const qtUnstableLinked = reconcileAutoCompleteAfterEdits(quickUnstableBefore, qtUnstableIns.edits, TODAY, {
    cursorLine: qtUnstableIns.cursorLine,
    cursorCh: qtUnstableIns.cursorCh,
  });
  const qtUnstableApplied = applyTextEdits(quickUnstableBefore, qtUnstableLinked.edits);
  assert.match(qtUnstableApplied, /- \[ \] 取快递1000/);
  assert.match(qtUnstableApplied, /- \[ \] 吃饭1100/);
  assert.match(qtUnstableApplied, /10 05\.42/);

  // Re-review round 2 #2: Orphan morning `07 .10看书1)` MUST NOT lock evening `22 看书1)00` against cursor quick-start
  const orphanEveningStart = diary(
    ["- [ ] 看书1)2200-2300", "- [ ] 散步2230"],
    ["07 .10看书1)", "22 看书1)00  散步30", "23 看书1).00"]
  );
  const hour22Line = orphanEveningStart.split("\n").findIndex((l) => l.startsWith("22 "));
  const bookCol = orphanEveningStart.split("\n")[hour22Line].indexOf("看书1)00") + 1;
  const quickStartBook = applyQuickTimeInsert(
    orphanEveningStart,
    new Date(2026, 11, 13, 22, 5, 0),
    "start",
    "",
    { cursor: { line: hour22Line, ch: bookCol } }
  );
  assert.match(quickStartBook.content, /22 05看书1\)00  散步30/);

  // Re-review round 2 #3: Busy hour line with freshly unpaired placeholder MUST defer cleanup and retry cleanly once cursor leaves
  const busyUnpairInit = diary(["- [ ] 写报告1000"], ["10 05  写报告00"]);
  const busyUnpairPlanPrev = planSnapshot(busyUnpairInit, TODAY);
  const busyUnpairCompPrev = todoCompletionSnapshot(busyUnpairInit, TODAY);
  const busyUnpairEdited = diary(["- [ ] 写报告1000"], ["10 05.45写报告  写报告00"]);
  const busyUnpairRow = busyUnpairEdited.split("\n").findIndex((l) => l.startsWith("10 "));
  const busyUnpairRes1 = reconcilePlansWithAutoComplete(
    busyUnpairEdited,
    TODAY,
    busyUnpairPlanPrev,
    busyUnpairCompPrev,
    new Set([busyUnpairRow])
  );
  assert.equal(busyUnpairRes1.deferred, true);
  assert.match(busyUnpairRes1.content, /- \[x\] 写报告1000/);
  const busyUnpairRes2 = reconcilePlansWithAutoComplete(
    busyUnpairRes1.content,
    TODAY,
    busyUnpairRes1.nextPlans,
    busyUnpairRes1.nextCompletion,
    new Set()
  );
  assert.doesNotMatch(busyUnpairRes2.content, /写报告00/);
});

test("plugin integration: debounce external-set merge, quick-insert preserves pending manual check, closed-file orphan cleanup & bare-restore sync", async (t) => {
  const { plugin, note, leaf, app } = await mockJournal(t);
  plugin._autoCompleteDelayMs = 0;

  // #2: External sync arriving during 600ms debounce MUST NOT auto-check externally closed unchecked todo
  const initExt = diary(["- [ ] 外部任务"], ["09 "]);
  const file = note(plugin.todayPaths(TODAY).diary, initExt);
  await leaf.openFile(file);
  app.workspace.setActiveLeaf(leaf);
  await new Promise((r) => setTimeout(r, 10));

  plugin.schedulePlanSync();
  assert.ok(plugin._planTimer);
  const externalArrived = diary(["- [ ] 外部任务"], ["09 10.15外部任务"]);
  leaf.view.editor = editorBuffer(externalArrived);
  leaf.view.dirty = true;
  plugin.handleEditorDocChange({
    file,
    view: leaf.view,
    doc: { toString: () => externalArrived },
    isExternalSet: true,
  });
  plugin.clearPlanTimer();
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 外部任务/);

  // #4: Manual close during 600ms debounce + quick end insert on another task MUST check BOTH
  const dualInit = diary(["- [ ] 取快递", "- [ ] 写代码"], ["09 ", "10 05写代码"]);
  leaf.view.editor = editorBuffer(dualInit);
  plugin._watchedDiary.completion = todoCompletionSnapshot(dualInit, TODAY);
  plugin._watchedDiary.previous = planSnapshot(dualInit, TODAY);
  const manualClosedOne = diary(["- [ ] 取快递", "- [ ] 写代码"], ["09 10.15取快递", "10 05写代码"]);
  leaf.view.editor = editorBuffer(manualClosedOne);
  plugin.now = () => new Date(2026, 11, 13, 10, 42, 0);
  await plugin.insertQuickTimeToToday("end");
  assert.match(leaf.view.editor.getValue(), /- \[x\] 写代码/);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 取快递/);
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[x\] 取快递/);
  assert.match(leaf.view.editor.getValue(), /- \[x\] 写代码/);

  // #6: Plan sync restoring placeholder for bare timestamp in editor auto-checks in same pass
  const restoreDoc0 = diary(["- [ ] 取快递1000"], ["10 取快递00"]);
  leaf.view.editor = editorBuffer(restoreDoc0);
  plugin._watchedDiary.previous = planSnapshot(restoreDoc0, TODAY);
  plugin._watchedDiary.completion = todoCompletionSnapshot(restoreDoc0, TODAY);
  leaf.view.editor = editorBuffer(diary(["- [ ] 取快递1000"], ["10 05.10"]));
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[x\] 取快递1000/);
  assert.match(leaf.view.editor.getValue(), /10 05\.10  取快递00/);

  // #5: Quick end insert when today's diary is NOT open in any editor cleans orphan cross-hour tail cleanly
  const otherFile = note("其他笔记.md", "hello");
  await leaf.openFile(otherFile);
  app.workspace.setActiveLeaf(leaf);
  const unopenedDiary = diary(["- [ ] 写报告1000-1100"], ["10 05写报告00", "11 写报告.00"]);
  await app.vault.modify(file, unopenedDiary);
  plugin.now = () => new Date(2026, 11, 13, 10, 45, 0);
  await plugin.insertQuickTimeToToday("end");
  const afterClosedQuick = await app.vault.read(file);
  assert.match(afterClosedQuick, /- \[x\] 写报告1000-1100/);
  assert.match(afterClosedQuick, /10 05\.45写报告00/);
  assert.doesNotMatch(afterClosedQuick, /写报告\.00/);
});

test("1-minute delayed auto-complete: prevents premature check while typing, resets on end-time edit, handles quick-insert, switch/reopen & persistence", async (t) => {
  const timers = new Map();
  let timerSeq = 0;
  const { plugin, note, leaf, app, storage } = await mockJournal(t, false, {
    setTimeout(callback, delay) {
      const id = ++timerSeq;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  });
  assert.equal(plugin._autoCompleteDelayMs, 60000);

  let fakeNowMs = new Date(2026, 11, 13, 10, 0, 0).getTime();
  plugin.now = () => new Date(fakeNowMs);

  const initDoc = diary(
    ["- [ ] 取快递1000", "- [ ] 写报告1000-1100", "- [ ] 写代码"],
    ["10 取快递00  写报告00", "11 写报告.00"]
  );
  const file = note(plugin.todayPaths(TODAY).diary, initDoc);
  await leaf.openFile(file);
  app.workspace.setActiveLeaf(leaf);
  await new Promise((r) => setImmediate(r));

  // 1) Typing bare end/range `10 05.10` before typing actual title temporarily pairs with `取快递00`:
  //    MUST arm 60s timer without checking immediately; typing real title cancels timer so `取快递1000` stays unchecked!
  leaf.view.editor = editorBuffer(
    diary(
      ["- [ ] 取快递1000", "- [ ] 写报告1000-1100", "- [ ] 写代码"],
      ["10 05.10  取快递00  写报告00", "11 写报告.00"]
    )
  );
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 取快递1000/);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 1);
  assert.ok([...timers.values()].some((item) => item.delay === 60000));

  // User finishes typing `刷手机` 5 seconds later -> pending timer cancels cleanly
  fakeNowMs += 5000;
  leaf.view.editor = editorBuffer(
    diary(
      ["- [ ] 取快递1000", "- [ ] 写报告1000-1100", "- [ ] 写代码"],
      ["10 05.10刷手机  取快递00  写报告00", "11 写报告.00"]
    )
  );
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 0);
  assert.equal(plugin._autoCompleteTimer, null);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 取快递1000/);

  // 2) Real close of `写报告` arms 60s timer; editing its end time at +30s resets timer to +90s;
  //    at +65s still NOT checked; at +90s auto-checks `[x]` and cleans orphan `11 写报告.00`
  leaf.view.editor = editorBuffer(
    diary(
      ["- [ ] 取快递1000", "- [ ] 写报告1000-1100", "- [ ] 写代码"],
      ["10 05.10刷手机  10.30写报告00  取快递00", "11 写报告.00"]
    )
  );
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 写报告1000-1100/);
  assert.match(leaf.view.editor.getValue(), /11 写报告\.00/);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 1);

  fakeNowMs += 30000;
  leaf.view.editor = editorBuffer(
    diary(
      ["- [ ] 取快递1000", "- [ ] 写报告1000-1100", "- [ ] 写代码"],
      ["10 05.10刷手机  10.35写报告00  取快递00", "11 写报告.00"]
    )
  );
  await plugin.syncOpenPlans(plugin._watchedDiary);
  const dueAfterEdit = [...plugin.getPendingAutoCompletes(file.path).values()][0].dueAt;
  assert.equal(dueAfterEdit, fakeNowMs + 60000);

  // At +35s after edit (still < 60s), syncOpenPlans must NOT check yet
  fakeNowMs += 35000;
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 写报告1000-1100/);

  // At +60s after edit, firing auto-complete timer checks `写报告` and removes `11 写报告.00`
  fakeNowMs += 25000;
  const acTimerId = plugin._autoCompleteTimer;
  assert.ok(acTimerId && timers.has(acTimerId));
  const acTimer = timers.get(acTimerId);
  timers.delete(acTimerId);
  acTimer.callback();
  await plugin._diaryQueue;
  assert.match(leaf.view.editor.getValue(), /- \[x\] 写报告1000-1100/);
  assert.doesNotMatch(leaf.view.editor.getValue(), /写报告\.00/);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 0);

  // Manual uncheck after delayed auto-check must still NEVER bounce back
  leaf.view.editor = editorBuffer(
    leaf.view.editor.getValue().replace("- [x] 写报告1000-1100", "- [ ] 写报告1000-1100")
  );
  fakeNowMs += 70000;
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 写报告1000-1100/);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 0);

  // 3) Quick-insert `+ end` arms 60s timer instead of checking immediately;
  //    switching away cancels active timer without background edit; reopening after >=60s checks on reopen!
  const beforeQuick = diary(["- [ ] 写代码"], ["10 05写代码"]);
  leaf.view.editor = editorBuffer(beforeQuick);
  plugin._watchedDiary.completion = todoCompletionSnapshot(beforeQuick, TODAY);
  plugin._watchedDiary.previous = planSnapshot(beforeQuick, TODAY);
  fakeNowMs = new Date(2026, 11, 13, 10, 42, 0).getTime();
  await plugin.insertQuickTimeToToday("end", undefined, { skipViewRefresh: true });
  assert.match(leaf.view.editor.getValue(), /10 05\.42写代码/);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 写代码/);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 1);
  assert.ok(storage.get(plugin.pendingAutoCompleteStorageKey));

  // Switch away to another note before 60s -> timer is cleared, diary file stays unchecked
  const persistedContent = leaf.view.editor.getValue();
  await app.vault.modify(file, persistedContent);
  const otherFile = note("其他笔记.md", "hello");
  await leaf.openFile(otherFile);
  app.workspace.setActiveLeaf(leaf);
  assert.equal(plugin._autoCompleteTimer, null);
  assert.match(await app.vault.read(file), /- \[ \] 写代码/);

  // Reopen at +20s -> schedules remaining 40s timer (not 0ms)
  fakeNowMs += 20000;
  await leaf.openFile(file);
  app.workspace.setActiveLeaf(leaf);
  assert.ok(plugin._autoCompleteTimer);
  assert.equal(timers.get(plugin._autoCompleteTimer)?.delay, 40000);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 写代码/);

  // Switch away again, advance past 60s, reopen -> schedules immediate (0ms) check and auto-checks!
  await leaf.openFile(otherFile);
  app.workspace.setActiveLeaf(leaf);
  fakeNowMs += 50000;
  await leaf.openFile(file);
  app.workspace.setActiveLeaf(leaf);
  const reopenTimerId = plugin._autoCompleteTimer;
  assert.ok(reopenTimerId);
  assert.equal(timers.get(reopenTimerId)?.delay, 0);
  const reopenTimer = timers.get(reopenTimerId);
  timers.delete(reopenTimerId);
  reopenTimer.callback();
  await plugin._diaryQueue;
  assert.match(leaf.view.editor.getValue(), /- \[x\] 写代码/);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 0);

  // 4) Busy task line at due time defers WITHOUT arming a spinning 0ms timer, then checks cleanly once cursor leaves
  const busyStartDoc = diary(["- [ ] 跑步"], ["18 "]);
  leaf.view.editor = editorBuffer(busyStartDoc);
  plugin._watchedDiary.completion = todoCompletionSnapshot(busyStartDoc, TODAY);
  plugin._watchedDiary.previous = planSnapshot(busyStartDoc, TODAY);
  const busyClosedDoc = diary(["- [ ] 跑步"], ["18 05.35跑步"]);
  leaf.view.editor = editorBuffer(busyClosedDoc);
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 1);

  const runTaskLine = busyClosedDoc.split("\n").findIndex((l) => l.includes("- [ ] 跑步"));
  leaf.view.editor.setCursor({ line: runTaskLine, ch: 2 });
  fakeNowMs += 60000;
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[ \] 跑步/);
  assert.equal(plugin._watchedDiary.retry, true);
  assert.equal(plugin._autoCompleteTimer, null, "deferred busy due item must NOT spin a 0ms timer");

  // Moving cursor away and retrying checks immediately without waiting another 60s
  leaf.view.editor.setCursor({ line: 0, ch: 0 });
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.match(leaf.view.editor.getValue(), /- \[x\] 跑步/);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 0);

  // 5) Quick-insert `+ end` with recordPendingOnly MUST NOT auto-check another already-due task on a busy line
  const dueOtherDoc = diary(["- [ ] 取快递", "- [ ] 写代码"], ["09 10.15取快递", "10 05写代码"]);
  leaf.view.editor = editorBuffer(dueOtherDoc);
  const dueOtherBefore = diary(["- [ ] 取快递", "- [ ] 写代码"], ["09 ", "10 05写代码"]);
  plugin._watchedDiary.completion = todoCompletionSnapshot(dueOtherBefore, TODAY);
  plugin._watchedDiary.previous = planSnapshot(dueOtherDoc, TODAY);
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 1);
  // Advance past 60s so `取快递` is already due, cursor sits on `取快递` task line, then quick-insert end for `写代码`
  fakeNowMs = new Date(2026, 11, 13, 10, 42, 0).getTime() + 120000;
  const kuaiDiLine = dueOtherDoc.split("\n").findIndex((l) => l.includes("- [ ] 取快递"));
  leaf.view.editor.setCursor({ line: kuaiDiLine, ch: 3 });
  await plugin.insertQuickTimeToToday("end", undefined, { skipViewRefresh: true });
  assert.match(leaf.view.editor.getValue(), /- \[ \] 取快递/, "quick-insert must not check another due task directly");
  assert.match(leaf.view.editor.getValue(), /- \[ \] 写代码/);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 2);

  // 6) Cold-start watchDiary before prev-day carry loads MUST NOT prune a cross-day single-point pending timer
  const prevFile = note("日记/2026/12/2026-12-12.md", diary([], ["23 30.50看书"]));
  assert.ok(prevFile);
  const crossDoc0 = diary(["- [ ] 早读1)0700"], ["07 早读1)00"]);
  const crossDoc1 = diary(["- [ ] 早读1)0700"], ["07 .20早读1)  早读1)00"]);
  await app.vault.modify(file, crossDoc0);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  leaf.view.editor = editorBuffer(crossDoc1);
  plugin._watchedDiary.completion = todoCompletionSnapshot(crossDoc0, TODAY, {
    prevDate: "2026-12-12",
    prevContent: diary([], ["23 30.50看书"]),
  });
  plugin._watchedDiary.previous = planSnapshot(crossDoc0, TODAY);
  plugin._prevDayCarryCache.clear();
  plugin.setPendingAutoCompletes(file.path, new Map());
  await plugin.syncOpenPlans(plugin._watchedDiary);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 1);

  // Save closed content to disk, switch away, wipe prev-day cache, advance 65s, reopen diary
  await app.vault.modify(file, leaf.view.editor.getValue());
  await leaf.openFile(otherFile);
  app.workspace.setActiveLeaf(leaf);
  plugin._prevDayCarryCache.clear();
  fakeNowMs += 65000;
  await leaf.openFile(file);
  app.workspace.setActiveLeaf(leaf);
  // Immediately after watchDiary (before async prior resolves), pending entry MUST still survive
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 1);
  // Flush microtasks so refreshWatchedPlanSnapshot resolves prior and arms 0ms due timer
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 1);
  const coldTimerId = plugin._autoCompleteTimer;
  assert.ok(coldTimerId && timers.has(coldTimerId));
  const coldTimer = timers.get(coldTimerId);
  timers.delete(coldTimerId);
  coldTimer.callback();
  await plugin._diaryQueue;
  assert.match(leaf.view.editor.getValue(), /- \[x\] 早读1\)0700/);
  assert.equal(plugin.getPendingAutoCompletes(file.path).size, 0);
});

test("Companion events (+): priority coloring, donut/timeline/stacked-bar isolation, full event details sorted by end time, todo auto-complete, editor spans & export", async (t) => {
  // 1) Case A: `hh mm主+伴随 mm.+ mm.` -> companion fully covered by main; timeline & donut color ONLY main; both in details sorted by end time
  const [caseA] = enrichDaysWithCategories(
    parseMultiDayLogs([
      { date: TODAY, content: diary([], ["08 10吃饭+看视频  30.+  .40吃饭"]) },
    ]),
    TEST_CATEGORIES
  );
  assert.equal(caseA.warnings.length, 0);
  assert.deepEqual(
    caseA.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin, e.effectiveDurationMin, Boolean(e.isCompanion)]),
    [
      ["吃饭", "08:10", "08:40", 30, 30, false],
      ["看视频", "08:10", "08:30", 20, 0, true],
    ]
  );
  assert.deepEqual(
    caseA.dayBarSegments.map((s) => [s.title, s.startLabel, s.endLabel, s.durationMin]),
    [["吃饭", "08:10", "08:40", 30]]
  );
  const donutA = buildCoverageDonut([caseA], 1);
  assert.equal(donutA.recordedMinutes, 30);
  assert.deepEqual(
    donutA.categorySummary.filter((c) => c.id !== "unrecorded").map((c) => [c.name, c.minutes]),
    [["生活起居", 30]]
  );
  const aggA = aggregateRange([caseA], TEST_CATEGORIES);
  assert.equal(aggA.totalMinutes, 30);
  assert.deepEqual(aggA.allEvents.map((e) => [e.title, e.minutes]), [["吃饭", 30], ["看视频", 20]]);

  // 2) Case B: `hh mm主 mm+伴随 mm. mm.+` -> companion exceeds main end, remainder 08:40-08:50 colored as companion; subsequent `.58发呆` anchors at 08:50!
  const [caseB] = enrichDaysWithCategories(
    parseMultiDayLogs([
      { date: TODAY, content: diary([], ["08 10吃饭  20+看视频  40.  50.+  .58发呆"]) },
    ]),
    TEST_CATEGORIES
  );
  assert.equal(caseB.warnings.length, 0);
  assert.deepEqual(
    caseB.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin, e.effectiveDurationMin, Boolean(e.isCompanion)]),
    [
      ["吃饭", "08:10", "08:40", 30, 30, false],
      ["看视频", "08:20", "08:40", 20, 0, true],
      ["看视频", "08:40", "08:50", 10, 10, false],
      ["发呆", "08:50", "08:58", 8, 8, false],
    ]
  );
  assert.deepEqual(
    caseB.dayBarSegments.map((s) => [s.title, s.startLabel, s.endLabel, s.durationMin]),
    [
      ["吃饭", "08:10", "08:40", 30],
      ["看视频", "08:40", "08:50", 10],
      ["发呆", "08:50", "08:58", 8],
    ]
  );
  assert.equal(buildCoverageDonut([caseB], 1).recordedMinutes, 48);

  // 3) Case C: `hh mm+伴随 mm.mm主 mm.+` -> companion wraps main on BOTH sides (08:10-08:20 & 08:40-08:50 colored as companion)
  const [caseC] = enrichDaysWithCategories(
    parseMultiDayLogs([
      { date: TODAY, content: diary([], ["08 10+听歌  20.40编程  50.+"]) },
    ]),
    TEST_CATEGORIES
  );
  assert.equal(caseC.warnings.length, 0);
  assert.deepEqual(
    caseC.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin, e.effectiveDurationMin, Boolean(e.isCompanion)]),
    [
      ["听歌", "08:10", "08:20", 10, 10, false],
      ["编程", "08:20", "08:40", 20, 20, false],
      ["听歌", "08:20", "08:40", 20, 0, true],
      ["听歌", "08:40", "08:50", 10, 10, false],
    ]
  );
  assert.deepEqual(
    caseC.dayBarSegments.map((s) => [s.title, s.startLabel, s.endLabel, s.durationMin]),
    [
      ["听歌", "08:10", "08:20", 10],
      ["编程", "08:20", "08:40", 20],
      ["听歌", "08:40", "08:50", 10],
    ]
  );
  const donutC = buildCoverageDonut([caseC], 1);
  assert.equal(donutC.recordedMinutes, 40);
  assert.deepEqual(
    donutC.categorySummary.filter((c) => c.id !== "unrecorded").map((c) => [c.name, c.minutes]),
    [["休闲娱乐", 20], ["工作学习", 20]]
  );

  // Named close (`30.+看视频`), int gap after exceeding companion (`08:50-10:00`), and invalid companion warnings
  const [namedClose] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 10吃饭+看视频  30.+看视频  40."]) },
  ]);
  assert.equal(namedClose.warnings.length, 0);
  assert.deepEqual(
    namedClose.events.map((e) => [e.title, e.durationMin, e.effectiveDurationMin]),
    [["吃饭", 30, 30], ["看视频", 20, 0]]
  );
  const gapAfterCompDoc = diary([], ["08 10吃饭  20+看视频  40.  50.+", "10 00.20工作"]);
  const gapAfterCompRes = applyGapIntInsert(gapAfterCompDoc, TODAY, { startMin: 8 * 60 + 50, endMin: 10 * 60 });
  assert.equal(gapAfterCompRes.blocked, false);
  assert.equal(gapAfterCompRes.content.split("\n")[gapAfterCompRes.cursorLine], "08 10吃饭  20+看视频  40.  50.+  int");
  const [badComp] = parseMultiDayLogs([{ date: TODAY, content: diary([], ["08 10.20吃饭+  30.+"]) }]);
  assert.equal(badComp.warnings.length, 2);

  // 4) Compact variants: same-hour companion range (`10.30+听歌`), co-start/co-end (`10.30吃饭+看视频`), leading `.mm+`, named `.mm+name`, multi-companion overlap (earlier start wins)
  const [caseD] = enrichDaysWithCategories(
    parseMultiDayLogs([
      {
        date: TODAY,
        content: diary([], [
          "09 00.20吃饭+看视频  25.45+听歌  30.40编程",
          "10 00+听歌  10+播客  .30+听歌  .40+",
        ]),
      },
    ]),
    TEST_CATEGORIES
  );
  assert.equal(caseD.warnings.length, 0);
  // Same end time: main (`吃饭`) precedes companion (`看视频`)
  assert.deepEqual(
    caseD.events.slice(0, 2).map((e) => [e.title, Boolean(e.isCompanion)]),
    [["吃饭", false], ["看视频", true]]
  );
  // Multi-companion overlap 10:10-10:30: earlier start (`听歌`, started 10:00) wins over `播客` (started 10:10),
  // so `播客` splits into covered companion 10:10-10:30 (`isCompanion=true`) and uncovered 10:30-10:40 (`isCompanion=false`)
  const podcastEvs = caseD.events.filter((e) => e.title === "播客");
  assert.deepEqual(
    podcastEvs.map((e) => [e.startLabel, e.endLabel, e.durationMin, e.effectiveDurationMin, Boolean(e.isCompanion)]),
    [
      ["10:10", "10:30", 20, 0, true],
      ["10:30", "10:40", 10, 10, false],
    ]
  );
  assert.ok(caseD.dayBarSegments.some((s) => s.title === "播客" && s.startLabel === "10:30" && s.endLabel === "10:40"));

  // 5) Cross-day companion carryover + todo auto-complete + plan sync recognition
  const crossCompDays = enrichDaysWithCategories(
    parseMultiDayLogs([
      { date: "2026-12-12", content: diary([], ["23 50+白噪音  55睡觉"]) },
      { date: TODAY, content: diary(["- [ ] 听播客1000", "- [ ] 白噪音"], ["07 .00睡觉  .10+", "10 05.35跑步+听播客00"]) },
    ]),
    TEST_CATEGORIES
  );
  assert.equal(crossCompDays[1].warnings.length, 0);
  const whiteNoises = crossCompDays[1].events.filter((e) => e.title === "白噪音");
  assert.deepEqual(
    whiteNoises.map((e) => [e.startLabel, e.endLabel, e.durationMin, e.effectiveDurationMin, Boolean(e.isCompanion)]),
    [
      ["前日 23:50", "前日 23:55", 5, 5, false],
      ["前日 23:55", "07:00", 425, 0, true],
      ["07:00", "07:10", 10, 10, false],
    ]
  );
  assert.equal(crossCompDays[1].inBedSleepMin, 425); // 23:55 -> 07:00 main sleep unaffected

  // Todo auto-complete & plan sync treat companion tasks identically to normal tasks
  const todoCompBefore = diary(["- [ ] 听播客1000", "- [ ] 看视频"], ["10 听播客00"]);
  const todoCompSnap0 = todoCompletionSnapshot(todoCompBefore, TODAY);
  const todoCompAfter = diary(["- [ ] 听播客1000", "- [ ] 看视频"], ["10 05.35跑步+听播客00  40.50+看视频"]);
  const todoCompPlan = reconcilePlans(todoCompAfter, TODAY, planSnapshot(todoCompBefore, TODAY));
  assert.equal(todoCompPlan.edits.length, 0, "companion with plan suffix must not duplicate plan slot");
  const todoCompAuto = reconcileTodoAutoComplete(todoCompAfter, TODAY, todoCompSnap0);
  assert.match(todoCompAuto.content, /- \[x\] 听播客1000/);
  assert.match(todoCompAuto.content, /- \[x\] 看视频/);

  // 6) Editor spans & month report export reflect companions cleanly
  const { plugin } = await mockJournal(t, false, undefined, { initialData: { categories: TEST_CATEGORIES } });
  const editorDoc = diary([], ["08 10吃饭+看视频  30.+  40."]);
  const decos = timelineDecorations(plugin, editorDoc).map((r) => [r.decoration.class, editorDoc.slice(r.from, r.to)]);
  assert.ok(decos.some(([cls, txt]) => cls === "tj-title-classified" && txt === "吃饭"));
  assert.ok(decos.some(([cls, txt]) => cls === "tj-companion-plus" && txt === "+"));
  assert.ok(decos.some(([cls, txt]) => cls === "tj-title-classified" && txt === "看视频"));

  const payload = buildMonthExportPayload({ month: "2026-12", monthDays: [caseB], categories: TEST_CATEGORIES, todayStr: TODAY });
  const html = renderMonthReportHtml(payload, [caseB]);
  assert.match(html, /class="companion-tag">伴随<\/span>/);
  assert.deepEqual(
    payload.days[0].events.filter((e) => e.title === "看视频").map((e) => [e.startLabel, e.endLabel, e.isCompanion, e.effectiveDurationMin]),
    [
      ["08:20", "08:40", true, 0],
      ["08:40", "08:50", false, 10],
    ]
  );
});

test("Search engine: date presets, scope switches (events/tasks/body), attributes (weekday/weather/mood/tags excluding timeline categories), regex & stats", () => {
  const makeFullDiary = ({ date, weekday, weather, mood, yamlTags = [], tasks = [], hours = [], body = [] }) => {
    const fm = [
      "---",
      `date: '${date}'`,
      `星期: ${weekday}`,
      `天气: ${weather}`,
      "夜间睡眠: 7h30m",
      `状态: ${mood}`,
    ];
    if (yamlTags.length) {
      fm.push("tags:");
      for (const tag of yamlTags) fm.push(`  - ${tag}`);
    }
    fm.push("---", "## 0800 A 今日待办", ...tasks, "", ...hours, "", "---", ...body);
    return fm.join("\n");
  };

  const rawDocs = [
    {
      date: "2026-01-05",
      path: "日记/2026/01/2026-01-05.md",
      content: makeFullDiary({
        date: "2026-01-05",
        weekday: "周一",
        weather: "雪",
        mood: "疲乏",
        yamlTags: ["复盘"],
        tasks: ["- [x] 交年报"],
        hours: ["09 00.30写代码#工作学习  30.50跑步+听播客"],
        body: ["1000下大雪了，记个 #冬日 标签", "```md", "#代码块里的假标签", "```"],
      }),
    },
    {
      date: "2026-11-29",
      path: "日记/2026/11/2026-11-29.md",
      content: makeFullDiary({
        date: "2026-11-29",
        weekday: "周日",
        weather: "晴",
        mood: "愉悦",
        yamlTags: ["旅行"],
        tasks: ["- [ ] 买胶卷"],
        hours: ["10 00.40编程  40.55散步"],
        body: ["1100去公园晒太阳 #摄影"],
      }),
    },
    {
      date: "2026-12-13",
      path: "日记/2026/12/2026-12-13.md",
      content: makeFullDiary({
        date: "2026-12-13",
        weekday: "周日",
        weather: "晴转多云",
        mood: "愉悦",
        tasks: ["- [x] 整理相册"],
        hours: ["09 00.20编程  20.50看书"],
        body: ["1400和朋友聊胶卷相机"],
      }),
    },
  ];
  const parsed = parseMultiDayLogs(rawDocs).map((day, idx) => ({
    ...day,
    tasks: readDiaryTodos(rawDocs[idx].content, day.date).tasks,
  }));
  const days = enrichDaysWithCategories(parsed, DEFAULT_CATEGORIES);

  // 1) Preset default "year" spans 365 days ending at todayStr
  assert.deepEqual(getPresetDateRange("year", "2026-12-26"), {
    startDate: "2025-12-27",
    endDate: "2026-12-26",
  });
  assert.deepEqual(getPresetDateRange("all", "2026-12-26"), { startDate: "", endDate: "" });

  // 2) Document & body tags are extracted, while timeline `#工作学习` category & fenced `#代码块里的假标签` are EXCLUDED!
  assert.deepEqual(days[0].tags.sort(), ["冬日", "复盘"]);
  assert.equal(days[0].tags.includes("工作学习"), false);
  assert.equal(days[0].tags.includes("代码块里的假标签"), false);

  const facets = collectSearchFacetOptions(days);
  assert.ok(facets.weathers.some((w) => w.value === "晴"));
  assert.ok(facets.tags.some((t) => t.value === "摄影"));
  assert.equal(facets.tags.some((t) => t.value === "工作学习"), false);

  // 3) Regex search across timeline events (including companion `听播客`) + stats & monthly distribution
  const regexEv = searchDiaries(days, {
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    query: "^(编程|听播客)$",
    useRegex: true,
    scopes: { events: true, tasks: false, body: false },
  });
  assert.equal(regexEv.error, null);
  assert.deepEqual(regexEv.results.map((r) => r.date), ["2026-12-13", "2026-11-29", "2026-01-05"]);
  assert.equal(regexEv.eventStats.matchedDayCount, 3);
  assert.equal(regexEv.eventStats.totalCount, 3);
  assert.equal(regexEv.eventStats.totalMinutes, 80); // 20 + 40 + 20
  assert.equal(regexEv.eventStats.maxSingleMin, 40);
  assert.deepEqual(regexEv.eventStats.monthlyDist.map((m) => [m.month, m.minutes]), [
    ["2026-01", 20],
    ["2026-11", 40],
    ["2026-12", 20],
  ]);

  // 4) Scope switching: tasks vs body for keyword `胶卷`
  const taskOnly = searchDiaries(days, {
    query: "胶卷",
    scopes: { events: false, tasks: true, body: false },
  });
  assert.deepEqual(taskOnly.results.map((r) => r.date), ["2026-11-29"]);
  assert.equal(taskOnly.results[0].matchedTasks.length, 1);

  const bodyOnly = searchDiaries(days, {
    query: "胶卷",
    scopes: { events: false, tasks: false, body: true },
  });
  assert.deepEqual(bodyOnly.results.map((r) => r.date), ["2026-12-13"]);
  assert.equal(bodyOnly.results[0].matchedBodyLines.length, 1);

  // 5) Attribute filtering: weekday + mood + weather + tag (strictly excluding timeline `#工作学习`)
  const byAttr = searchDiaries(days, {
    weekdays: ["周日"],
    moods: ["愉悦"],
    weather: "晴",
  });
  assert.deepEqual(byAttr.results.map((r) => r.date), ["2026-12-13", "2026-11-29"]);
  assert.equal(byAttr.diaryStats.matchedDayCount, 2);
  assert.equal(byAttr.diaryStats.avgWearableSleepMin, 450);
  assert.ok(byAttr.diaryStats.coverage.recordedMinutes > 0);

  const byTimelineCatTag = searchDiaries(days, { tag: "工作学习" });
  assert.equal(byTimelineCatTag.results.length, 0, "tag filter must exclude timeline #category");
  const byRealTag = searchDiaries(days, { tag: "#冬日" });
  assert.deepEqual(byRealTag.results.map((r) => r.date), ["2026-01-05"]);

  // 6) Invalid regex returns friendly error instead of throwing
  const badRegex = searchDiaries(days, { query: "[unclosed", useRegex: true });
  assert.match(badRegex.error, /正则无效/);
  assert.equal(badRegex.results.length, 0);
});

test("Bare start `mm` followed by named close `.mmTitle` pairs directly without stealing later plan (core, editor, reminder & Android parity)", async (t) => {
  const doc = diary(
    [
      "- [ ] 蛋白粉1200 (T=5",
      "- [ ] 喝药:午后1330 (T=5",
    ],
    [
      "10 00.30整理",
      "11 int编程  52厕所  59",
      "12 .08蛋白粉00",
      "13 喝药:午后30",
    ]
  );

  // 1) Core parsing: zero warnings; 厕所 closes at 11:59; 蛋白粉 spans 11:59-12:08 with planStartAbs=12:00 (-1m); 13 喝药:午后30 untouched
  const [day] = parseMultiDayLogs([{ date: TODAY, content: doc }]);
  assert.equal(day.warnings.length, 0);
  assert.deepEqual(
    day.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin, e.planStartDelta]),
    [
      ["整理", "10:00", "10:30", 30, null],
      ["编程", "10:30", "11:52", 82, null],
      ["厕所", "11:52", "11:59", 7, null],
      ["蛋白粉", "11:59", "12:08", 9, -1],
    ]
  );

  // 2) Works identically when NO trailing plan exists at all
  const [noPlanDay] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["11 52厕所  59", "12 .08蛋白粉"]) },
  ]);
  assert.equal(noPlanDay.warnings.length, 0);
  assert.deepEqual(
    noPlanDay.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin]),
    [
      ["厕所", "11:52", "11:59", 7],
      ["蛋白粉", "11:59", "12:08", 9],
    ]
  );

  // 3) Todo reminders: 蛋白粉1200 is completed (skipped), while 喝药:午后1330 MUST remain active!
  const rem = collectTodayTodoReminders(doc, TODAY);
  assert.deepEqual(
    rem.items.map((it) => [it.title, it.targetTime]),
    [["喝药:午后", "13:30"]]
  );

  // 4) Plan sync does not touch 13 喝药:午后30; editor colors `11 59` as actual time
  assert.equal(reconcilePlans(doc, TODAY, planSnapshot(doc, TODAY)).edits.length, 0);
  const { plugin } = await mockJournal(t);
  const decos = timelineDecorations(plugin, doc).map((r) => [r.decoration.class, doc.slice(r.from, r.to)]);
  assert.ok(decos.some(([cls, txt]) => cls === "tj-time-actual" && txt === "59"));

  // 5) Android todo-reminder.sh parity
  const gitBashCandidates = [
    "C:\\Program Files\\Git\\bin\\sh.exe",
    "C:\\Program Files\\Git\\usr\\bin\\sh.exe",
  ];
  const shExe = gitBashCandidates.find((p) => fs.existsSync(p));
  if (shExe) {
    const tmpDir = makeProjectTempDir(t, "todo-android-bare-named-");
    const vault = path.join(tmpDir, "TestVault");
    const stateDir = path.join(tmpDir, "state");
    const diaryDir = path.join(vault, "日记", "2026", "12");
    fs.mkdirSync(diaryDir, { recursive: true });
    fs.writeFileSync(path.join(diaryDir, `${TODAY}.md`), doc, "utf8");
    const shScript = path.join(ROOT, "scripts", "android-reminder", "todo-reminder.sh").replace(/\\/g, "/");
    const toPosix = (p) => p.replace(/\\/g, "/");
    const dry1155 = JSON.parse(
      execFileSync(
        shExe,
        [shScript, "step", "--vault", toPosix(vault), "--state-dir", toPosix(stateDir), "--now", `${TODAY} 11:55:00`, "--dry-run"],
        { encoding: "utf8" }
      ).trim()
    );
    // 蛋白粉1200 is skipped; next reminder is 喝药:午后 at 13:25 (90 min = 5400s)
    assert.equal(dry1155.dueCount, 0);
    assert.equal(dry1155.waitSec, 90 * 60);
  }
});

test("quick end-time insert comprehensive audit fixes: cursor hit, drafts, companions, bare-start pairs & same-hour layout", async (t) => {
  const lineOf = (doc, prefix) => doc.split("\n").findIndex((l) => l.startsWith(prefix));
  const withCaret = (res) => {
    const line = res.content.split("\n")[res.cursorLine];
    return line.slice(0, res.cursorCh) + "|" + line.slice(res.cursorCh);
  };

  // 1) Cursor hit on unexecuted plans for mode="end" & mode="start", including end boundary and .mm end-only plans
  const singlePlan = diary([], ["10 午餐30"]);
  const singlePlanLine = lineOf(singlePlan, "10 ");
  const endPos = singlePlan.split("\n")[singlePlanLine].length;
  assert.equal(
    withCaret(applyQuickTimeInsert(singlePlan, at(10, 25), "end", undefined, { cursor: { line: singlePlanLine, ch: 4 } })),
    "10 .25午餐30|"
  );
  assert.equal(
    withCaret(applyQuickTimeInsert(singlePlan, at(10, 25), "end", undefined, { cursor: { line: singlePlanLine, ch: endPos } })),
    "10 .25午餐30|"
  );
  assert.equal(
    withCaret(applyQuickTimeInsert(singlePlan, at(10, 25), "start", undefined, { cursor: { line: singlePlanLine, ch: endPos } })),
    "10 25午餐30|"
  );

  const endOnlyPlan = diary([], ["10 交报告.30"]);
  const endOnlyLine = lineOf(endOnlyPlan, "10 ");
  assert.equal(
    withCaret(applyQuickTimeInsert(endOnlyPlan, at(10, 25), "end", undefined, { cursor: { line: endOnlyLine, ch: 5 } })),
    "10 .25交报告.30|"
  );
  assert.equal(
    withCaret(applyQuickTimeInsert(endOnlyPlan, at(10, 25), "start", undefined, { cursor: { line: endOnlyLine, ch: 5 } })),
    "10 25交报告.30|"
  );

  const twoPlans = diary([], ["10 00.15洗漱  刷牙20  吃早饭30"]);
  const twoPlansLine = lineOf(twoPlans, "10 ");
  const secondPlanCh = twoPlans.split("\n")[twoPlansLine].indexOf("吃早饭30") + 2;
  assert.equal(
    withCaret(applyQuickTimeInsert(twoPlans, at(10, 25), "end", undefined, { cursor: { line: twoPlansLine, ch: secondPlanCh } })),
    "10 00.15洗漱  .25吃早饭30|  刷牙20"
  );

  // Cursor priority wins over cross-hour open event; cursor off plan keeps closing cross-hour open event
  const crossOpenAndPlan = diary([], ["09 50编程", "10 午餐30"]);
  const crossLine10 = lineOf(crossOpenAndPlan, "10 ");
  assert.equal(
    withCaret(applyQuickTimeInsert(crossOpenAndPlan, at(10, 25), "end", undefined, { cursor: { line: crossLine10, ch: 4 } })),
    "10 .25午餐30|"
  );
  assert.equal(
    withCaret(applyQuickTimeInsert(crossOpenAndPlan, at(10, 25), "end")),
    "10 .25|  午餐30"
  );

  // Linked marker anchor & ↑-bound plan stay protected against cursor hit even in mode="end"
  const linkedAnchor = diary([], ["08 50.58浇花1)", "09 浇花1)10"]);
  assert.equal(
    withCaret(applyQuickTimeInsert(linkedAnchor, at(9, 15), "end", undefined, { cursor: { line: lineOf(linkedAnchor, "09 "), ch: 4 } })),
    "09 .15|  浇花1)10"
  );
  const upBound = diary([], ["08 倒水50", "09 05.10倒水↑"]);
  assert.equal(
    withCaret(applyQuickTimeInsert(upBound, at(8, 55), "end", undefined, { cursor: { line: lineOf(upBound, "08 "), ch: 4 } })),
    "08 .55|  倒水50"
  );

  // 2) Untimestamped plain-text drafts
  const draftOnly = diary([], ["10 午餐"]);
  const draftLine = lineOf(draftOnly, "10 ");
  assert.equal(
    withCaret(applyQuickTimeInsert(draftOnly, at(10, 25), "end", undefined, { cursor: { line: draftLine, ch: 4 } })),
    "10 .25午餐|"
  );
  assert.equal(
    withCaret(applyQuickTimeInsert(draftOnly, at(10, 25), "start", undefined, { cursor: { line: draftLine, ch: 4 } })),
    "10 25午餐|"
  );
  assert.equal(
    withCaret(applyQuickTimeInsert(draftOnly, at(10, 25), "end")),
    "10 .25|  午餐"
  );

  const openThenDraft = diary([], ["10 05编程  午餐"]);
  const openDraftLine = lineOf(openThenDraft, "10 ");
  assert.equal(
    withCaret(applyQuickTimeInsert(openThenDraft, at(10, 25), "end")),
    "10 05.25编程|  午餐"
  );
  assert.equal(
    withCaret(applyQuickTimeInsert(openThenDraft, at(10, 25), "end", undefined, {
      cursor: { line: openDraftLine, ch: openThenDraft.split("\n")[openDraftLine].indexOf("午餐") + 1 },
    })),
    "10 05编程  .25午餐|"
  );

  const bareSpacedDraft = diary([], ["10 05 编程"]);
  const bareDraftLine = lineOf(bareSpacedDraft, "10 ");
  assert.equal(
    withCaret(applyQuickTimeInsert(bareSpacedDraft, at(10, 25), "end")),
    "10 05.25|  编程"
  );
  const bareDraftOnWord = applyQuickTimeInsert(bareSpacedDraft, at(10, 25), "end", undefined, {
    cursor: { line: bareDraftLine, ch: bareSpacedDraft.split("\n")[bareDraftLine].indexOf("编程") + 1 },
  });
  assert.equal(withCaret(bareDraftOnWord), "10 05  .25编程|");
  const [parsedBareDraft] = parseMultiDayLogs([{ date: TODAY, content: bareDraftOnWord.content }]);
  assert.equal(parsedBareDraft.warnings.length, 0);
  assert.deepEqual(parsedBareDraft.events.map((e) => [e.title, e.startLabel, e.endLabel]), [["编程", "10:05", "10:25"]]);

  // 3) Companion events: open companion joins, closed companion after open main preserves chronological order
  const openComp = diary([], ["10 05+听播客  午餐30"]);
  const openCompRes = applyQuickTimeInsert(openComp, at(10, 25), "end");
  assert.equal(withCaret(openCompRes), "10 05.25+听播客|  午餐30");
  const [parsedComp] = parseMultiDayLogs([{ date: TODAY, content: openCompRes.content }]);
  assert.equal(parsedComp.warnings.length, 0);
  assert.deepEqual(parsedComp.events.map((e) => [e.title, e.startLabel, e.endLabel, e.isCompanion, Boolean(e.fromCompanion)]), [["听播客", "10:05", "10:25", false, true]]);

  assert.equal(
    withCaret(applyQuickTimeInsert(diary([], ["10 05编程  10+听播客"]), at(10, 25), "end")),
    "10 05编程  10.25+听播客|"
  );
  assert.equal(
    withCaret(applyQuickTimeInsert(diary([], ["10 05编程  10.20+听播客  午餐30"]), at(10, 25), "end")),
    "10 05编程  10.20+听播客  .25|  午餐30"
  );

  // 4) Bare-start + paired plan (`10 05  午餐30` and `09 47` + `10 午餐30`)
  const barePaired = diary(["- [ ] 午餐1030"], ["10 05  午餐30"]);
  const barePairedLine = lineOf(barePaired, "10 ");
  const barePairedOnLunch = applyQuickTimeInsert(barePaired, at(10, 25), "end", undefined, {
    cursor: { line: barePairedLine, ch: barePaired.split("\n")[barePairedLine].indexOf("午餐30") + 1 },
  });
  assert.equal(withCaret(barePairedOnLunch), "10 05  .25午餐30|");
  const [parsedBareLunch] = parseMultiDayLogs([{ date: TODAY, content: barePairedOnLunch.content }]);
  assert.equal(parsedBareLunch.warnings.length, 0);
  assert.deepEqual(parsedBareLunch.events.map((e) => [e.title, e.startLabel, e.endLabel]), [["午餐", "10:05", "10:25"]]);
  assert.equal(
    withCaret(applyQuickTimeInsert(barePaired, at(10, 25), "end")),
    "10 05.25|  午餐30"
  );

  const crossBareStart = diary([], ["09 47", "10 午餐30"]);
  const crossBareLine = lineOf(crossBareStart, "10 ");
  const crossBareOnLunch = applyQuickTimeInsert(crossBareStart, at(10, 25), "end", undefined, {
    cursor: { line: crossBareLine, ch: 4 },
  });
  assert.equal(withCaret(crossBareOnLunch), "10 .25午餐30|");
  const [parsedCrossBare] = parseMultiDayLogs([{ date: TODAY, content: crossBareOnLunch.content }]);
  assert.equal(parsedCrossBare.warnings.length, 0);
  assert.deepEqual(parsedCrossBare.events.map((e) => [e.title, e.startLabel, e.endLabel]), [["午餐", "09:47", "10:25"]]);

  // Cross-hour open bare start (`11 07.19↑  59` + `12 蛋白粉00`) when cursor is OFF `蛋白粉00` (e.g. still on hour 11):
  // `.05` MUST land BEFORE `蛋白粉00` (`12 .05|  蛋白粉00`), NOT after it (`12 蛋白粉00  .05`), and reconcilePlans must keep it stable
  const crossBareOffDoc = diary(["- [ ] 蛋白粉1200"], ["10 散步30", "11 07.19↑  59", "12 蛋白粉00"]);
  const crossBareOffRes = applyQuickTimeInsert(crossBareOffDoc, at(12, 5), "end", undefined, {
    cursor: { line: lineOf(crossBareOffDoc, "11 "), ch: crossBareOffDoc.split("\n")[lineOf(crossBareOffDoc, "11 ")].length },
  });
  assert.equal(withCaret(crossBareOffRes), "12 .05|  蛋白粉00");
  const [parsedCrossBareOff] = parseMultiDayLogs([{ date: TODAY, content: crossBareOffRes.content }]);
  assert.equal(parsedCrossBareOff.warnings.length, 0);
  assert.deepEqual(
    parsedCrossBareOff.events.map((e) => [e.title, e.startLabel, e.endLabel, e.planStartDelta]),
    [
      ["散步", "11:07", "11:19", 37],
      ["蛋白粉", "11:59", "12:05", -1],
    ]
  );
  // reconcilePlans must NOT drag `蛋白粉00` back ahead of `.05`
  assert.equal(reconcilePlans(crossBareOffRes.content, TODAY, planSnapshot(crossBareOffRes.content, TODAY)).edits.length, 0);
  // Typing a different title at the cursor (`12 .05厕所  蛋白粉00`) leaves `蛋白粉00` cleanly as unexecuted plan on the right
  const crossBareRetyped = crossBareOffRes.content.replace("12 .05  蛋白粉00", "12 .05厕所  蛋白粉00");
  const [parsedCrossRetyped] = parseMultiDayLogs([{ date: TODAY, content: crossBareRetyped }]);
  assert.equal(parsedCrossRetyped.warnings.length, 0);
  assert.deepEqual(
    parsedCrossRetyped.events.map((e) => [e.title, e.startLabel, e.endLabel]),
    [
      ["散步", "11:07", "11:19"],
      ["厕所", "11:59", "12:05"],
    ]
  );
  assert.equal(reconcilePlans(crossBareRetyped, TODAY, planSnapshot(crossBareRetyped, TODAY)).edits.length, 0);
  // After `12 .05  蛋白粉00` is closed, a later quick-insert lands chronologically after `蛋白粉00`
  const afterCrossClosed = applyQuickTimeInsert(crossBareOffRes.content, at(12, 20), "end");
  assert.equal(withCaret(afterCrossClosed), "12 .05  蛋白粉00  .20|");
  assert.equal(reconcilePlans(afterCrossClosed.content, TODAY, planSnapshot(afterCrossClosed.content, TODAY)).edits.length, 0);
  // Cross-hour open bare start with `mode="start"` keeps `蛋白粉00` before new start `05`
  assert.equal(withCaret(applyQuickTimeInsert(crossBareOffDoc, at(12, 5), "start")), "12 蛋白粉00  05|");
  // Mixed closed + open cross-hour bare pairs (`11 47.57  59` + `12 洗漱00  蛋白粉10  午饭30`):
  // closed `洗漱00` stays left of `.05`, while open `蛋白粉10` stays right of `.05`
  const mixedCrossDoc = diary(
    ["- [ ] 洗漱1200", "- [ ] 蛋白粉1210", "- [ ] 午饭1230"],
    ["11 47.57  59", "12 洗漱00  蛋白粉10  午饭30"]
  );
  const mixedCrossEnd = applyQuickTimeInsert(mixedCrossDoc, at(12, 5), "end");
  assert.equal(withCaret(mixedCrossEnd), "12 洗漱00  .05|  蛋白粉10  午饭30");
  assert.equal(reconcilePlans(mixedCrossEnd.content, TODAY, planSnapshot(mixedCrossEnd.content, TODAY)).edits.length, 0);
  // Cross-hour open `↓` (`11 59↓` + `12 蛋白粉00`) also puts `.05` before `蛋白粉00`
  const crossDownOpenDoc = diary(["- [ ] 蛋白粉1200"], ["11 59↓", "12 蛋白粉00"]);
  const crossDownOpenEnd = applyQuickTimeInsert(crossDownOpenDoc, at(12, 5), "end");
  assert.equal(withCaret(crossDownOpenEnd), "12 .05|  蛋白粉00");
  assert.equal(reconcilePlans(crossDownOpenEnd.content, TODAY, planSnapshot(crossDownOpenEnd.content, TODAY)).edits.length, 0);
  // Multi-hour bare start ALREADY closed before hour 12 (`10 50` + `11 .10` + `12 蛋白粉00`):
  // `蛋白粉00` is closed before hour 12 -> stays left of `.05` and cannot be hijacked by cursor hit
  const closedPrevCrossDoc = diary(["- [ ] 蛋白粉1200"], ["10 50", "11 .10", "12 蛋白粉00"]);
  const closedPrevLine = lineOf(closedPrevCrossDoc, "12 ");
  assert.equal(
    withCaret(applyQuickTimeInsert(closedPrevCrossDoc, at(12, 5), "end", undefined, {
      cursor: { line: closedPrevLine, ch: 4 },
    })),
    "12 蛋白粉00  .05|"
  );
  // Cross-hour open bare start + cursor on a LATER unexecuted plan (`午饭30`) moves `蛋白粉00` behind `.05午饭30`
  const crossOpenTwoPlans = diary(["- [ ] 蛋白粉1200", "- [ ] 午饭1230"], ["11 59", "12 蛋白粉00  午饭30"]);
  const crossTwoLine = lineOf(crossOpenTwoPlans, "12 ");
  const crossHitSecond = applyQuickTimeInsert(crossOpenTwoPlans, at(12, 5), "end", undefined, {
    cursor: { line: crossTwoLine, ch: crossOpenTwoPlans.split("\n")[crossTwoLine].indexOf("午饭30") + 1 },
  });
  assert.equal(withCaret(crossHitSecond), "12 .05午饭30|  蛋白粉00");
  assert.equal(reconcilePlans(crossHitSecond.content, TODAY, planSnapshot(crossHitSecond.content, TODAY)).edits.length, 0);

  // Closed bare range paired with `午餐30` MUST NOT hijack `午餐30` on cursor hit
  const closedBarePaired = diary([], ["10 05.15  午餐30"]);
  const closedBareLine = lineOf(closedBarePaired, "10 ");
  assert.equal(
    withCaret(applyQuickTimeInsert(closedBarePaired, at(10, 25), "end", undefined, {
      cursor: { line: closedBareLine, ch: closedBarePaired.split("\n")[closedBareLine].indexOf("午餐30") + 1 },
    })),
    "10 05.15  .25|  午餐30"
  );

  // Two bare starts (`10 05  20  写代码30  午餐50`): only the active last bare start's paired plan (`午餐50`) accepts cursor hit
  const twoBareStarts = diary([], ["10 05  20  写代码30  午餐50"]);
  const twoBareLine = lineOf(twoBareStarts, "10 ");
  assert.equal(
    withCaret(applyQuickTimeInsert(twoBareStarts, at(10, 25), "end", undefined, {
      cursor: { line: twoBareLine, ch: twoBareStarts.split("\n")[twoBareLine].indexOf("写代码30") + 1 },
    })),
    "10 05  20.25|  写代码30  午餐50"
  );
  assert.equal(
    withCaret(applyQuickTimeInsert(twoBareStarts, at(10, 25), "end", undefined, {
      cursor: { line: twoBareLine, ch: twoBareStarts.split("\n")[twoBareLine].indexOf("午餐50") + 1 },
    })),
    "10 05  20  .25午餐50|  写代码30"
  );

  // 5) Same-hour paired plans stay in-place instead of jumping behind later actuals or splitting closed `↓` pairs
  const midPaired = diary(["- [ ] 写代码1030", "- [ ] 午餐1050"], ["10 05.15  写代码30  20编程  午餐50"]);
  const midPairedRes = applyQuickTimeInsert(midPaired, at(10, 40), "end");
  assert.equal(withCaret(midPairedRes), "10 05.15  写代码30  20.40编程|  午餐50");
  assert.equal(reconcilePlans(midPairedRes.content, TODAY, planSnapshot(midPairedRes.content, TODAY)).edits.length, 0);

  const downClosed = diary(["- [ ] 写代码1030", "- [ ] 午餐1050"], ["10 05.15↓  写代码30  午餐50"]);
  const downClosedRes = applyQuickTimeInsert(downClosed, at(10, 25), "end");
  assert.equal(withCaret(downClosedRes), "10 05.15↓  写代码30  .25|  午餐50");
  assert.equal(reconcilePlans(downClosedRes.content, TODAY, planSnapshot(downClosedRes.content, TODAY)).edits.length, 0);

  const downOpen = diary([], ["10 05↓  喝药30  午餐40"]);
  assert.equal(withCaret(applyQuickTimeInsert(downOpen, at(10, 25), "end")), "10 05.25↓|  喝药30  午餐40");
  const downOpenStart = applyQuickTimeInsert(downOpen, at(10, 25), "start");
  assert.equal(withCaret(downOpenStart), "10 05↓  喝药30  25|  午餐40");
  assert.equal(reconcilePlans(downOpenStart.content, TODAY, planSnapshot(downOpenStart.content, TODAY)).edits.length, 0);

  // Closed bare pair + cursor hit on later plan keeps paired plan chronologically beside its bare range
  const closedBareTwo = diary(["- [ ] 午餐1030", "- [ ] 午休1050"], ["10 05.15  午餐30  午休50"]);
  const closedBareTwoLine = lineOf(closedBareTwo, "10 ");
  const closedBareTwoCh = closedBareTwo.split("\n")[closedBareTwoLine].indexOf("午休50") + 1;
  const closedBareStartHit = applyQuickTimeInsert(closedBareTwo, at(10, 25), "start", undefined, {
    cursor: { line: closedBareTwoLine, ch: closedBareTwoCh },
  });
  assert.equal(withCaret(closedBareStartHit), "10 05.15  午餐30  25午休50|");
  assert.equal(reconcilePlans(closedBareStartHit.content, TODAY, planSnapshot(closedBareStartHit.content, TODAY)).edits.length, 0);
  const closedBareEndHit = applyQuickTimeInsert(closedBareTwo, at(10, 25), "end", undefined, {
    cursor: { line: closedBareTwoLine, ch: closedBareTwoCh },
  });
  assert.equal(withCaret(closedBareEndHit), "10 05.15  午餐30  .25午休50|");
  assert.equal(reconcilePlans(closedBareEndHit.content, TODAY, planSnapshot(closedBareEndHit.content, TODAY)).edits.length, 0);

  // 6) Plugin integration smoke: cursor on `午餐30` in `10 05  午餐30` attaches `.25午餐30` and auto-checks todo
  const { plugin, note, leaf, app } = await mockJournal(t);
  plugin._autoCompleteDelayMs = 0;
  const doc = diary(["- [ ] 午餐1030"], ["10 05  午餐30"]);
  const file = note(plugin.todayPaths(TODAY).diary, doc);
  await leaf.openFile(file);
  app.workspace.setActiveLeaf(leaf);
  await new Promise((r) => setTimeout(r, 10));
  const row10 = lineOf(doc, "10 ");
  leaf.view.editor.setCursor({ line: row10, ch: doc.split("\n")[row10].indexOf("午餐30") + 1 });
  plugin.now = () => new Date(2026, 11, 13, 10, 25, 0);
  await plugin.insertQuickTimeToToday("end", undefined, { skipViewRefresh: true });
  const afterPlugin = leaf.view.editor.getValue();
  assert.match(afterPlugin, /10 05  \.25午餐30/);
  assert.match(afterPlugin, /- \[x\] 午餐1030/);
});

test("Standalone companion starts bound visual gaps for `int` insertion and resolution", async (t) => {
  // 1) Exact screenshot repro: `17 .14编程 36+听歌` -> `18 00游戏:Rimworld` -> `19 .49游戏:Rimworld+听歌`
  const screenshotDoc = diary([], [
    "16 .02编程  int刷手机  15.21喝药:午后",
    "17 .14编程  36+听歌",
    "18 00游戏:Rimworld",
    "19 .49游戏:Rimworld+听歌",
    "20 .08吃:晚餐",
  ]);
  const [day1] = parseMultiDayLogs([{ date: TODAY, content: screenshotDoc }]);
  assert.equal(day1.warnings.length, 0);
  const { padL, trackW, rows } = DAY_TIMELINE_LAYOUT;
  const xAt1723 = padL + ((17 * 60 + 23 - rows[1].startMin) / (rows[1].endMin - rows[1].startMin)) * trackW;
  const hit = resolveDayTimelinePointer(day1, xAt1723, rows[1].barY + 10);
  assert.equal(hit.segment, null);
  assert.deepEqual([hit.gap.startMin, hit.gap.endMin], [17 * 60 + 14, 17 * 60 + 36]);
  assert.ok(
    day1.intGapAnchors.some((a) => a.startMin === 17 * 60 + 14 && a.endMin === 17 * 60 + 36),
    "companion start 17:36 must create exact 17:14-17:36 gap anchor"
  );

  // Clicking 17:14-17:36 inserts `int` right before `36+听歌`, dedupes on repeat click, and resolves strictly to 17:14-17:36
  const ins1 = applyGapIntInsert(screenshotDoc, TODAY, hit.gap);
  assert.equal(ins1.blocked, false);
  assert.equal(ins1.alreadyExists, false);
  const lines1 = ins1.content.split("\n");
  assert.equal(lines1[ins1.cursorLine], "17 .14编程  int  36+听歌");
  assert.equal(lines1[ins1.cursorLine].slice(0, ins1.cursorCh), "17 .14编程  int");

  const ins1Repeat = applyGapIntInsert(ins1.content, TODAY, hit.gap);
  assert.equal(ins1Repeat.blocked, false);
  assert.equal(ins1Repeat.alreadyExists, true);
  assert.equal(ins1Repeat.edits.length, 0);
  assert.equal(ins1Repeat.cursorLine, ins1.cursorLine);
  assert.equal(ins1Repeat.cursorCh, ins1.cursorCh);

  lines1[ins1.cursorLine] =
    lines1[ins1.cursorLine].slice(0, ins1.cursorCh) +
    "刷手机" +
    lines1[ins1.cursorLine].slice(ins1.cursorCh);
  const [filled1] = parseMultiDayLogs([{ date: TODAY, content: lines1.join("\n") }]);
  assert.equal(filled1.warnings.length, 0);
  const gapEv = filled1.events.find((e) => e.title === "刷手机" && e.startMinOfDay === 17 * 60 + 14);
  assert.ok(gapEv && gapEv.isInterpolated && gapEv.endMinOfDay === 17 * 60 + 36 && gapEv.durationMin === 22);
  const musicEvs = filled1.events.filter((e) => e.title === "听歌");
  assert.deepEqual(
    musicEvs.map((e) => [e.startMinOfDay, e.endMinOfDay, e.isCompanion, e.effectiveDurationMin]),
    [
      [17 * 60 + 36, 18 * 60, false, 24],
      [18 * 60, 19 * 60 + 49, true, 0],
    ]
  );
  const hitAfter = resolveDayTimelinePointer(filled1, xAt1723, rows[1].barY + 10);
  assert.equal(hitAfter.gap, null);
  assert.equal(hitAfter.segment.title, "刷手机");

  // 2) Writing `int` AFTER `36+听歌` still spans across companion to 18:00 (main overrides companion coloring)
  const afterCompDoc = diary([], [
    "16 15.21喝药:午后",
    "17 .14编程  36+听歌  int刷手机",
    "18 00游戏:Rimworld",
    "19 .49游戏:Rimworld+听歌",
  ]);
  const [afterCompDay] = parseMultiDayLogs([{ date: TODAY, content: afterCompDoc }]);
  assert.equal(afterCompDay.warnings.length, 0);
  const spanEv = afterCompDay.events.find((e) => e.title === "刷手机");
  assert.ok(spanEv && spanEv.startMinOfDay === 17 * 60 + 14 && spanEv.endMinOfDay === 18 * 60 && spanEv.durationMin === 46);
  assert.equal(afterCompDay.events.find((e) => e.title === "听歌").effectiveDurationMin, 0);

  // 3) Closed standalone companion inside a main gap splits into two fillable blank gaps (08:10-08:20 & 08:30-08:50)
  const splitDoc = diary([], ["08 00.10早饭  20.30+听歌  50.55出门"]);
  const splitLeft = applyGapIntInsert(splitDoc, TODAY, { startMin: 8 * 60 + 10, endMin: 8 * 60 + 20 });
  assert.equal(splitLeft.blocked, false);
  assert.equal(splitLeft.content.split("\n")[splitLeft.cursorLine], "08 00.10早饭  int  20.30+听歌  50.55出门");
  const withLeft = splitLeft.content.replace("08 00.10早饭  int  20.30+听歌", "08 00.10早饭  int甲  20.30+听歌");
  const splitRight = applyGapIntInsert(withLeft, TODAY, { startMin: 8 * 60 + 30, endMin: 8 * 60 + 50 });
  assert.equal(splitRight.blocked, false);
  assert.equal(splitRight.content.split("\n")[splitRight.cursorLine], "08 00.10早饭  int甲  20.30+听歌  int  50.55出门");
  const withBoth = splitRight.content.replace("20.30+听歌  int  50.55出门", "20.30+听歌  int乙  50.55出门");
  const [bothDay] = parseMultiDayLogs([{ date: TODAY, content: withBoth }]);
  assert.equal(bothDay.warnings.length, 0);
  assert.deepEqual(
    bothDay.dayBarSegments.map((s) => [s.title, s.startLabel, s.endLabel]),
    [
      ["早饭", "08:00", "08:10"],
      ["甲", "08:10", "08:20"],
      ["听歌", "08:20", "08:30"],
      ["乙", "08:30", "08:50"],
      ["出门", "08:50", "08:55"],
    ]
  );

  // 4) Cross-hour standalone companion inserts before trailing plan on previous hour line and dedupes cleanly
  const crossCompDoc = diary([], [
    "16 00.50编程  整理55",
    "17 36+听歌",
    "18 00游戏:Rimworld",
    "19 .49游戏:Rimworld+听歌",
  ]);
  const crossIns = applyGapIntInsert(crossCompDoc, TODAY, { startMin: 16 * 60 + 50, endMin: 17 * 60 + 36 });
  assert.equal(crossIns.blocked, false);
  assert.equal(crossIns.content.split("\n")[crossIns.cursorLine], "16 00.50编程  int  整理55");
  const crossRepeat = applyGapIntInsert(crossIns.content, TODAY, { startMin: 16 * 60 + 50, endMin: 17 * 60 + 36 });
  assert.equal(crossRepeat.alreadyExists, true);
  const [crossFilled] = parseMultiDayLogs([
    { date: TODAY, content: crossIns.content.replace("16 00.50编程  int  整理55", "16 00.50编程  int休息  整理55") },
  ]);
  assert.equal(crossFilled.warnings.length, 0);
  const restEv = crossFilled.events.find((e) => e.title === "休息");
  assert.ok(restEv && restEv.startMinOfDay === 16 * 60 + 50 && restEv.endMinOfDay === 17 * 60 + 36);

  // 5) Guards: companion closing during active `int`, retroactive companion before `int`, and companion during open main event
  const [closeDuringInt] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 00+听歌  10.20早饭  int发呆  30.+  40.50出门"]) },
  ]);
  assert.equal(closeDuringInt.warnings.length, 0);
  const dazeEv = closeDuringInt.events.find((e) => e.title === "发呆");
  assert.ok(dazeEv && dazeEv.startMinOfDay === 8 * 60 + 20 && dazeEv.endMinOfDay === 8 * 60 + 40);

  const [retroComp] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 10.40吃饭  int刷手机  15.25+听歌  55.58发呆"]) },
  ]);
  assert.equal(retroComp.warnings.length, 0);
  const phoneEv = retroComp.events.find((e) => e.title === "刷手机");
  assert.ok(phoneEv && phoneEv.startMinOfDay === 8 * 60 + 40 && phoneEv.endMinOfDay === 8 * 60 + 55);

  const [duringOpen] = parseMultiDayLogs([
    { date: TODAY, content: diary([], ["08 10吃饭  20+看视频  40.  50.+"]) },
  ]);
  assert.equal(duringOpen.intGapAnchors.length, 0);

  // 6) Plugin end-to-end insertGapIntForDate inserts `int` cleanly on the screenshot case
  const { plugin, note, leaf, records } = await mockJournal(t);
  const file = note(plugin.todayPaths(TODAY).diary, screenshotDoc);
  const ok = await plugin.insertGapIntForDate(TODAY, hit.gap, { skipViewRefresh: true });
  assert.equal(ok, true);
  assert.match(records.get(file.path).content, /17 \.14编程  int  36\+听歌/);
  const cur = leaf.view.editor.getCursor();
  assert.equal(leaf.view.editor.getValue().split("\n")[cur.line].slice(0, cur.ch), "17 .14编程  int");
});

test("Weekly sleep combo SVG: dual-layer bars, dynamic midnight-spanning clock axis, missing-day breaks & pointer hit", () => {
  const sampleWeek = [
    { date: "2026-12-21", weekday: "周一", bedTimeMin: 23 * 60 + 20, wakeTimeMin: 7 * 60 + 10, wearableSleepMin: 430, inBedSleepMin: 470, sleepDiffMin: 40 },
    { date: "2026-12-22", weekday: "周二", bedTimeMin: 0 * 60 + 35, wakeTimeMin: 8 * 60 + 20, wearableSleepMin: 440, inBedSleepMin: 465, sleepDiffMin: 25 },
    { date: "2026-12-23", weekday: "周三", bedTimeMin: null, wakeTimeMin: null, wearableSleepMin: null, inBedSleepMin: null, sleepDiffMin: null },
    { date: "2026-12-24", weekday: "周四", bedTimeMin: 23 * 60 + 45, wakeTimeMin: 7 * 60 + 30, wearableSleepMin: 435, inBedSleepMin: null, sleepDiffMin: null },
    { date: "2026-12-25", weekday: "周五", bedTimeMin: 1 * 60 + 10, wakeTimeMin: 9 * 60 + 15, wearableSleepMin: null, inBedSleepMin: 485, sleepDiffMin: null },
    { date: "2026-12-26", weekday: "周六", bedTimeMin: 23 * 60 + 50, wakeTimeMin: 8 * 60 + 50, wearableSleepMin: 510, inBedSleepMin: 540, sleepDiffMin: 30 },
    { date: "2026-12-27", weekday: "周日", bedTimeMin: 23 * 60 + 15, wakeTimeMin: 7 * 60 + 40, wearableSleepMin: 465, inBedSleepMin: 505, sleepDiffMin: 40 },
  ];

  // 1) Scale: dynamic clock axis bridges midnight cleanly & duration axis aligns to 4 integer-hour steps
  const scale = computeWeeklySleepScale(sampleWeek);
  assert.equal(scale.durTopHours, 12); // max 9.0h + 0.5h -> ceil to multiple of 4 => 12h (0/3/6/9/12h)
  assert.equal((scale.clockMaxHours - scale.clockMinHours) % 4, 0);
  assert.equal(scale.clockMinHours, 22); // 23:15 - 20m -> 22:00
  assert.equal(scale.clockMaxHours, 34); // 09:15 + 20m -> 10:00 (next day)
  // Later bedtime (00:35) maps higher (smaller SVG y) than earlier bedtime (23:20)
  assert.ok(scale.points[1].bedY < scale.points[0].bedY);
  // Wake line sits above bedtime line (smaller SVG y)
  assert.ok(scale.points[0].wakeY < scale.points[0].bedY);

  // 2) SVG structure: dual-layer bars, 2 broken polyline runs per series (split at Wed), distinct markers, no <title>
  const svg = renderWeeklySleepSvg(sampleWeek);
  assert.match(svg, /class="tj-svg-sleep"/);
  assert.ok(!svg.includes("<title>"), "Must not emit native SVG <title> tooltips");
  assert.equal((svg.match(/class="tj-sleep-bar-inbed"/g) || []).length, 5);
  assert.equal((svg.match(/class="tj-sleep-bar-actual"/g) || []).length, 5);
  assert.equal((svg.match(/class="tj-sleep-line tj-sleep-line-bed"/g) || []).length, 2);
  assert.equal((svg.match(/class="tj-sleep-line tj-sleep-line-wake"/g) || []).length, 2);
  assert.equal((svg.match(/class="tj-sleep-dot tj-sleep-dot-bed"/g) || []).length, 6);
  assert.equal((svg.match(/class="tj-sleep-dot tj-sleep-dot-wake"/g) || []).length, 6);
  // Inner actual bar must be narrower than outer in-bed bar on days that have both
  const monInBed = svg.match(/class="tj-sleep-bar-inbed" data-day-index="0"[^>]*?\swidth="([^"]+)"/);
  const monActual = svg.match(/class="tj-sleep-bar-actual" data-day-index="0"[^>]*?\swidth="([^"]+)"/);
  assert.ok(monInBed && monActual && Number(monActual[1]) < Number(monInBed[1]));

  // 3) Dynamic right axis shifts cleanly for night-owl & early-bird weeks
  const owlWeek = [
    { date: "2026-12-21", weekday: "周一", bedTimeMin: 1 * 60 + 40, wakeTimeMin: 10 * 60 + 10, wearableSleepMin: 480, inBedSleepMin: 510 },
    { date: "2026-12-22", weekday: "周二", bedTimeMin: 2 * 60 + 50, wakeTimeMin: 11 * 60 + 20, wearableSleepMin: 490, inBedSleepMin: 510 },
  ];
  const owlScale = computeWeeklySleepScale(owlWeek);
  assert.equal(owlScale.clockMinHours, 24); // 00:00
  assert.equal(owlScale.clockMaxHours, 36); // 12:00
  const owlSvg = renderWeeklySleepSvg(owlWeek);
  assert.match(owlSvg, />00:00</);
  assert.match(owlSvg, />12:00</);

  const earlyWeek = [
    { date: "2026-12-21", weekday: "周一", bedTimeMin: 21 * 60 + 20, wakeTimeMin: 5 * 60 + 30, wearableSleepMin: 460, inBedSleepMin: 490 },
  ];
  const earlyScale = computeWeeklySleepScale(earlyWeek);
  assert.ok(earlyScale.clockMinHours <= 20);
  assert.ok(earlyScale.clockMaxHours <= 32);

  // 4) Empty week renders fallback hint without crashing
  const emptyWeek = Array.from({ length: 7 }, (_, i) => ({
    date: `2026-12-${21 + i}`,
    weekday: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"][i],
    bedTimeMin: null,
    wakeTimeMin: null,
    wearableSleepMin: null,
    inBedSleepMin: null,
  }));
  const emptySvg = renderWeeklySleepSvg(emptyWeek);
  assert.match(emptySvg, /本周暂无睡眠记录/);
  assert.equal((emptySvg.match(/class="tj-sleep-bar-/g) || []).length, 0);

  // 5) Pointer hit resolution clamps cleanly across all 7 columns
  const { padL, padR, width } = WEEKLY_SLEEP_LAYOUT;
  const chartW = width - padL - padR;
  assert.equal(resolveWeeklySleepPointer(sampleWeek, 0).index, 0);
  assert.equal(resolveWeeklySleepPointer(sampleWeek, padL + chartW * 0.5).index, 3);
  assert.equal(resolveWeeklySleepPointer(sampleWeek, width + 50).index, 6);
});

test("Search & mobile UI fixes: 2-row mood grid, visible bordered inputs, date icon inset & non-tall pill chips", () => {
  const viewSrc = fs.readFileSync(path.join(ROOT, "src/plugin/view.js"), "utf8");
  const cssSrc = fs.readFileSync(path.join(ROOT, "src/plugin/styles.css"), "utf8");

  // 1) Search mood filter uses the 2-row 5-column .tj-mood-grid inside .tj-search-mood-block
  assert.match(viewSrc, /tj-search-mood-block[\s\S]{0,220}tj-mood-grid/);

  // 2) Mobile inputs explicitly define visible background & border to override Obsidian mobile 0px border / same-surface field
  assert.match(cssSrc, /\.is-mobile\s+\.tj-view-root\s+input\[type="text"\]\.tj-search-input[\s\S]*?border:\s*1px solid/);
  assert.match(cssSrc, /\.is-mobile\s+\.tj-view-root\s+input\[type="text"\]\.tj-dict-input[\s\S]*?border:\s*1px solid/);

  // 3) Date input reserves left inset for the Android/mobile calendar picker indicator
  assert.match(cssSrc, /\.is-android\s+\.tj-view-root\s+input\[type="date"\]\.tj-search-date[\s\S]*?padding-inline-start:\s*calc\(/);

  // 4) Pill chips override Obsidian mobile button --input-height with height: auto
  assert.match(cssSrc, /\.is-mobile\s+\.tj-view-root\s+button\.tj-search-chip[\s\S]*?height:\s*auto/);
});

test("Timeline hour-line auto-sort orders actuals by minute, glues int, puts close before start, preserves drafts & plans, and exposes manual command", async (t) => {
  // 1) reconcilePlans sorts actual items across all hours (including hours with no plans)
  const doc = diary(
    ["- [ ] 泡茶1010", "- [ ] 喝药B0845"],
    [
      "08 20.40吃早餐  喝药B45  05.15手机:微信",
      "09 30.40散步  草稿词  10.20读书",
      "10 .51刷手机  .57↑  泡茶10  57手机:微信",
      "11 07.19↑  int看书  59  .07",
      "12 int刷手机  20编程  10开会",
      "13 15工作  15.20+听歌  .15",
      "14 05.10洗漱  int看书  30.40散步  00.04手机:微信",
    ]
  );
  const snap = planSnapshot(doc, TODAY);
  const synced = reconcilePlans(doc, TODAY, snap);
  const lines = synced.content.split("\n");
  assert.ok(lines.includes("08 05.15手机:微信  20.40吃早餐  喝药B45"));
  assert.ok(lines.includes("09 10.20读书  30.40散步  草稿词"));
  assert.ok(lines.includes("10 .51刷手机  .57↑  57手机:微信  泡茶10"));
  assert.ok(lines.includes("11 .07  07.19↑  int看书  59"));
  assert.ok(lines.includes("12 int刷手机  10开会  20编程"));
  assert.ok(lines.includes("13 .15  15工作  15.20+听歌"));
  assert.ok(lines.includes("14 00.04手机:微信  05.10洗漱  int看书  30.40散步"));

  // Idempotent on second pass
  assert.equal(reconcilePlans(synced.content, TODAY, synced.next).edits.length, 0);

  // Already-sorted single-space lines are NOT unnecessarily rewritten
  const cleanSingleSpace = diary([], ["08 05.15吃早餐 20.40看书"]);
  assert.equal(reconcilePlans(cleanSingleSpace, TODAY).edits.length, 0);
  assert.equal(sortTimelineHourLines(cleanSingleSpace, TODAY).edits.length, 0);

  // Busy line defers actual sorting until cursor leaves the line
  const busyDoc = diary([], ["08 20.40吃早餐  05.15手机:微信"]);
  const busyLine = busyDoc.split("\n").indexOf("08 20.40吃早餐  05.15手机:微信");
  const deferred = reconcilePlans(busyDoc, TODAY, new Map(), new Set([busyLine]));
  assert.equal(deferred.deferred, true);
  assert.equal(deferred.edits.length, 0);

  // Cross-hour appended close stabilizes cleanly with 0 parser warnings
  const crossAppend = diary(
    ["- [ ] 喝药0940", "- [ ] 泡茶1010"],
    [
      "09 喝药40",
      "10 .51刷手机  .57↑  泡茶10  57手机:微信",
      "11 07.19↑  30.40散步  .07",
    ]
  );
  const sortedCross = sortTimelineHourLines(crossAppend, TODAY);
  assert.deepEqual(sortedCross.changedHours, [10, 11]);
  assert.ok(sortedCross.content.split("\n").includes("10 .51刷手机  .57↑  57手机:微信  泡茶10"));
  assert.ok(sortedCross.content.split("\n").includes("11 .07  07.19↑  30.40散步"));
  const parsed = parseMultiDayLogs([{ date: TODAY, content: sortedCross.content }])[0];
  assert.equal(parsed.warnings.filter((w) => w.hour === 10 || w.hour === 11).length, 0);

  // 2) Manual command `sort-timeline-hours` sorts active diary without adding/removing tasks,
  //    while opening or external set does NOT silently auto-sort.
  const { Plugin, registeredCommands, MarkdownView, notices } = loadPluginRuntime();
  const filePath = `日记/2026/12/${TODAY}.md`;
  let fileContent = diary(["- [ ] 喝药B0845"], ["08 20.40吃早餐  05.15手机:微信"]);
  const fakeFile = { path: filePath, basename: TODAY, extension: "md" };
  const fakeEditor = {
    getValue: () => fileContent,
    replaceRange(text, from, to) {
      fileContent = applyTextEdits(fileContent, [{ from, to, text }]);
    },
    getCursor: () => ({ line: 0, ch: 0 }),
    listSelections: () => [{ anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } }],
    hasFocus: () => true,
  };
  const fakeView = new MarkdownView(fakeFile, fakeEditor);
  const fakeLeaf = { view: fakeView };
  const fakeApp = {
    vault: {
      on: () => ({}),
      getMarkdownFiles: () => [fakeFile],
      getFiles: () => [fakeFile],
      getAbstractFileByPath: (p) => (p === filePath ? fakeFile : null),
      cachedRead: async () => fileContent,
      read: async () => fileContent,
      process: async (_f, fn) => { fileContent = fn(fileContent); },
    },
    workspace: {
      on: () => ({}),
      onLayoutReady() {},
      getActiveFile: () => fakeFile,
      getActiveViewOfType: () => fakeView,
      getLeavesOfType: (type) => (type === "markdown" ? [fakeLeaf] : []),
    },
  };
  const plugin = new Plugin(fakeApp);
  await plugin.onload();
  t.after(() => plugin.onunload());

  // Opening/watching & external set must NOT silently rewrite unsorted actuals
  plugin.watchDiary(fakeFile);
  plugin.handleEditorDocChange({
    file: fakeFile,
    view: fakeView,
    doc: { toString: () => fileContent },
    isExternalSet: true,
  });
  assert.equal(plugin._planTimer, null);
  assert.ok(fileContent.includes("08 20.40吃早餐  05.15手机:微信"));

  // Invoking manual sort command sorts the hour line and leaves tasks untouched (does not inject missing plans)
  const sortCmd = registeredCommands.get("sort-timeline-hours");
  assert.ok(sortCmd);
  await sortCmd.callback();
  assert.ok(fileContent.includes("08 05.15手机:微信  20.40吃早餐"));
  assert.ok(!fileContent.includes("喝药B45"));
  assert.ok(notices.some((n) => n.includes("已整理时间轴排序（更新 1 行）")));
});

test("dual slash sub-projects expand into front/back half events without altering source timeline", () => {
  const day1 = [
    "---",
    "date: '2026-12-27'",
    "---",
    "## 0700 A 今日待办",
    "23 40手机:微信/小红书",
    "",
    "---",
  ].join("\n");
  const day2 = [
    "---",
    "date: '2026-12-28'",
    "---",
    "## 0700 B 今日待办",
    "00 .20",
    "08 10.50手机:哔哩哔哩/Obsidian05.45  55.56手机:A/B",
    "09 00.15手机:微信/贴吧  20.30复盘:2026/12/28  35.45A/B测试",
    "",
    "---",
  ].join("\n");

  const parsed = parseMultiDayLogs([
    { date: "2026-12-27", path: "日记/2026/2026-12-27.md", content: day1 },
    { date: "2026-12-28", path: "日记/2026/2026-12-28.md", content: day2 },
  ]);
  const d1 = parsed[0];
  const d2 = parsed[1];

  // Cross-midnight 23:40–00:20 (40m) splits cleanly at 00:00 into 23:40–00:00 (微信) & 00:00–00:20 (小红书)
  const crossFirst = d2.events.find((e) => e.title === "手机:微信" && e.startLabel === "前日 23:40");
  const crossSecond = d2.events.find((e) => e.title === "手机:小红书" && e.startLabel === "00:00");
  assert.ok(crossFirst && crossSecond);
  assert.equal(crossFirst.endLabel, "00:00");
  assert.equal(crossFirst.durationMin, 20);
  assert.equal(crossSecond.endLabel, "00:20");
  assert.equal(crossSecond.durationMin, 20);
  assert.equal(d1.dayBarSegments.length, 1);
  assert.equal(d1.dayBarSegments[0].title, "手机:微信");
  assert.equal(d1.dayBarSegments[0].startLabel, "23:40");
  assert.equal(d1.dayBarSegments[0].endLabel, "24:00");
  assert.equal(d2.dayBarSegments[0].title, "手机:小红书");
  assert.equal(d2.dayBarSegments[0].startLabel, "00:00");
  assert.equal(d2.dayBarSegments[0].endLabel, "00:20");

  // Exact example: 08 10.50手机:哔哩哔哩/Obsidian -> 08:10-08:30 手机:哔哩哔哩 (20m) + 08:30-08:50 手机:Obsidian (20m)
  const bili = d2.events.find((e) => e.title === "手机:哔哩哔哩");
  const obs = d2.events.find((e) => e.title === "手机:Obsidian");
  assert.ok(bili && obs);
  assert.equal(bili.startLabel, "08:10");
  assert.equal(bili.endLabel, "08:30");
  assert.equal(bili.durationMin, 20);
  assert.equal(bili.planStartDelta, 5);
  assert.equal(bili.planEndDelta, null);
  assert.equal(obs.startLabel, "08:30");
  assert.equal(obs.endLabel, "08:50");
  assert.equal(obs.durationMin, 20);
  assert.equal(obs.planStartDelta, null);
  assert.equal(obs.planEndDelta, 5);

  // Odd duration 09:00-09:15 (15m) -> 7m + 8m = 15m, zero gap/overlap
  const wx = d2.events.find((e) => e.title === "手机:微信" && e.startLabel === "09:00");
  const tb = d2.events.find((e) => e.title === "手机:贴吧" && e.startLabel === "09:07");
  assert.ok(wx && tb);
  assert.equal(wx.endLabel, "09:07");
  assert.equal(wx.durationMin, 7);
  assert.equal(tb.endLabel, "09:15");
  assert.equal(tb.durationMin, 8);

  // Guards: 1-minute duration, 3-part date slash, and no-colon slash stay unsplit
  assert.ok(d2.events.some((e) => e.title === "手机:A/B" && e.durationMin === 1));
  assert.ok(d2.events.some((e) => e.title === "复盘:2026/12/28" && e.durationMin === 10));
  assert.ok(d2.events.some((e) => e.title === "A/B测试" && e.durationMin === 10));

  // Search and stats attribute exact half durations to each sub-item
  const enriched = enrichDaysWithCategories(parsed, [
    { id: "browse", name: "碎片消遣", color: "#DC7A82", keywords: ["手机"] },
  ]);
  const searchBili = searchDiaries(enriched, { query: "哔哩哔哩", scopes: { events: true } });
  const searchObs = searchDiaries(enriched, { query: "Obsidian", scopes: { events: true } });
  assert.equal(searchBili.eventStats.totalMinutes, 20);
  assert.equal(searchObs.eventStats.totalMinutes, 20);

  // SVG timeline renders both sub-items as consecutive distinct half segments
  const svg = renderDayTimelineSvg(enriched[1]);
  assert.match(svg, /手机:哔哩哔哩 \(08:10 - 08:30, 20m/);
  assert.match(svg, /手机:Obsidian \(08:30 - 08:50, 20m/);
});

test("Expandable category breakdown and monthly topEvents sub-item hierarchy match donut coverage totals", () => {
  assert.equal(extractSubTitle("Agent:代码审查"), "代码审查");
  assert.equal(extractSubTitle("Agent：中文冒号"), "中文冒号");
  assert.equal(extractSubTitle("散步"), "");

  const docs = [
    {
      date: "2026-12-27",
      content: [
        "## 0800 A 时间轴",
        "08 00.35Agent:代码审查 35.55Agent",
        "09 00.30手机:微信/贴吧 30.50散步",
        "10 00.20约饭",
        "",
        "---",
      ].join("\n"),
    },
    {
      date: "2026-12-28",
      content: [
        "## 0800 B 时间轴",
        "08 00.30Agent:代码审查+听歌 30.50Agent:写测试",
        "09 00.25跑步",
        "",
        "---",
      ].join("\n"),
    },
  ];
  const breakdownCats = [
    { id: "core", name: "工作学习", color: "#3B82B8", keywords: ["Agent", "编程"] },
    { id: "outdoor", name: "运动户外", color: "#46B5A4", keywords: ["散步", "跑步"] },
    { id: "social", name: "社交互动", color: "#E09145", keywords: ["约饭"] },
    { id: "browse", name: "休闲娱乐", color: "#C4639A", keywords: ["听歌"] },
  ];
  const parsed = enrichDaysWithCategories(parseMultiDayLogs(docs), breakdownCats);
  const donut = buildCoverageDonut(parsed, 2);
  const breakdown = buildCategoryBreakdown(parsed);

  // Every recorded category slice equals exact sum of its main-item breakdown, and subEvents sum to main-item total
  for (const slice of donut.categorySummary) {
    if (slice.id === "unrecorded") continue;
    const items = breakdown.get(slice.id) || [];
    assert.ok(items.length > 0, `expected breakdown items for ${slice.id}`);
    const mainSum = items.reduce((acc, item) => acc + item.minutes, 0);
    assert.equal(mainSum, slice.minutes, `category ${slice.id} main-item sum must match donut slice`);
    for (const item of items) {
      if (item.subEvents.length > 0) {
        const subSum = item.subEvents.reduce((acc, sub) => acc + sub.minutes, 0);
        assert.equal(subSum, item.minutes, `main item ${item.title} sub-item sum must match main total`);
      }
    }
  }

  // Core category: Agent has named sub-items + untagged Agent entry
  const coreItems = breakdown.get("core");
  assert.equal(coreItems.length, 1);
  assert.equal(coreItems[0].title, "Agent");
  assert.equal(coreItems[0].minutes, 105);
  assert.deepEqual(
    coreItems[0].subEvents.map((s) => [s.title, s.minutes, s.count, s.isUntagged]),
    [
      ["代码审查", 65, 2, false],
      ["写测试", 20, 1, false],
      ["（无子事项）", 20, 1, true],
    ]
  );

  // Merged outdoor category rolls up both 散步 (20m) and 跑步 (25m) with no redundant subEvents
  const outdoorItems = breakdown.get("outdoor");
  assert.deepEqual(
    outdoorItems.map((i) => [i.title, i.minutes, i.subEvents.length]),
    [
      ["跑步", 25, 0],
      ["散步", 20, 0],
    ]
  );

  // Social category captures 约饭
  const socialItems = breakdown.get("social");
  assert.deepEqual(socialItems.map((i) => [i.title, i.minutes]), [["约饭", 20]]);

  // aggregateRange topEvents carries sorted subEvents (including dual slash sub-projects)
  const agg = aggregateRange(parsed, breakdownCats);
  const agentTop = agg.topEvents.find((e) => e.title === "Agent" && e.categoryId === "core");
  assert.ok(agentTop);
  assert.equal(agentTop.minutes, 105);
  assert.deepEqual(
    agentTop.subEvents.map((s) => [s.title, s.minutes, s.count]),
    [
      ["代码审查", 65, 2],
      ["写测试", 20, 1],
      ["（无子事项）", 20, 1],
    ]
  );
  const phoneTop = agg.topEvents.find((e) => e.title === "手机");
  assert.ok(phoneTop);
  assert.deepEqual(
    phoneTop.subEvents.map((s) => [s.title, s.minutes]),
    [
      ["贴吧", 15],
      ["微信", 15],
    ]
  );
  const walkTop = agg.topEvents.find((e) => e.title === "散步");
  assert.ok(walkTop);
  assert.deepEqual(walkTop.subEvents, []);

  // View & CSS wiring for expandable week/month category cards and month topEvents
  const viewSrc = fs.readFileSync(path.join(ROOT, "src", "plugin", "view.js"), "utf8");
  const cssSrc = fs.readFileSync(path.join(ROOT, "src", "plugin", "styles.css"), "utf8");
  assert.match(viewSrc, /"本周分类耗时"[\s\S]*?expandable:\s*true/);
  assert.match(viewSrc, /"本月分类耗时"[\s\S]*?expandable:\s*true/);
  assert.match(viewSrc, /createEl\("details",\s*\{\s*cls:\s*"tj-rank-details is-top"\s*\}\)/);
  assert.match(viewSrc, /createEl\("details",\s*\{\s*cls:\s*"tj-rank-details is-cat"\s*\}\)/);
  assert.match(viewSrc, /createEl\("details",\s*\{\s*cls:\s*"tj-rank-details is-sub"\s*\}\)/);
  assert.match(cssSrc, /\.tj-rank-summary::before/);
  assert.match(cssSrc, /\.is-mobile\s+\.tj-rank-summary/);
});


test("整点排序与计划同步保留同分钟起止、独立伴随前的隐式区间和 int 终点", () => {
  const lunch = diary(["- [ ] 午餐1030"], ["10 05  午餐30"]);
  const inserted = applyQuickTimeInsert(lunch, at(10, 5), "end", undefined, {
    cursor: { line: lunch.split("\n").indexOf("10 05  午餐30"), ch: 8 },
  }).content;
  assert.match(inserted, /10 05  \.05午餐30/);
  const cases = [
    [inserted, "午餐", 0],
    [diary([], ["08 15吃饭  .15"]), "吃饭", 0],
    [diary([], ["08 15+听歌  .15+"]), "听歌", 0],
    [diary([], ["08 15.15喝药  .15打卡"]), "打卡", 0],
    [diary([], ["08 50.55洗漱", "09 .10吃饭  00.15+喝茶"]), "吃饭", 15],
    [diary([], ["08 50.55洗漱", "09 .10吃饭  00.05+喝茶"]), "吃饭", 15],
    [diary([], ["08 10  .30茶  15.20+听歌"]), "茶", 20],
    [diary([], ["08 00.10读书  int工作  30.40茶  15.20+听歌"]), "工作", 20],
  ];
  for (const [content, title, minutes] of cases) {
    const [day] = parseMultiDayLogs([{ date: TODAY, content }]);
    assert.deepEqual(day.warnings, [], content);
    assert.equal(day.events.find((ev) => ev.title === title)?.durationMin, minutes, content);
    assert.equal(sortTimelineHourLines(content, TODAY).content, content);
    assert.equal(reconcilePlans(content, TODAY, planSnapshot(content, TODAY)).content, content);
  }
});

test("向下引用随伴随宿主移动，保留计划相对位置并一次收敛", () => {
  const cases = [
    [["09 20.30+↓  05.10工作  听歌30  35.40散步  吃饭10"], "听歌"],
    [["08 喝药45  05.15↓", "09 读书10"], "读书"],
    [["08 10  .45↓", "09 学习10  跑步30"], "跑步"],
  ];
  for (const [hours, title] of cases) {
    const content = diary([], hours);
    const [before] = parseMultiDayLogs([{ date: TODAY, content }]);
    const sorted = sortTimelineHourLines(content, TODAY);
    const synced = reconcilePlans(content, TODAY);
    assert.equal(synced.content, sorted.content);
    assert.equal(sortTimelineHourLines(sorted.content, TODAY).edits.length, 0);
    assert.equal(reconcilePlans(synced.content, TODAY, synced.next).edits.length, 0);
    const [after] = parseMultiDayLogs([{ date: TODAY, content: sorted.content }]);
    assert.deepEqual(after.warnings, before.warnings);
    assert.deepEqual(after.events, before.events);
    assert.ok(after.events.some((ev) => ev.title === title));
    if (title === "听歌") assert.match(sorted.content, /09 05\.10工作  20\.30\+↓  听歌30/);
  }
  const tasks = ["- [ ] 喝药0845 (T", "- [ ] 读书0910 (T"];
  const old = diary(tasks, ["08 喝药45", "09 读书10"]);
  const updated = reconcilePlans(diary(tasks, cases[1][0]), TODAY, planSnapshot(old, TODAY));
  const pending = reconcileTodoAutoComplete(updated.content, TODAY, todoCompletionSnapshot(old, TODAY),
    new Set(), { nowMs: 0, delayMs: 60000 });
  const done = reconcileTodoAutoComplete(pending.content, TODAY, pending.next,
    new Set(), { nowMs: 60000, delayMs: 60000, pendingMap: pending.nextPending });
  assert.ok(done.content.includes("- [ ] 喝药0845 (T\n- [x] 读书0910 (T"));
  assert.deepEqual(collectTodayTodoReminders(updated.content, TODAY).items.map((i) => i.title), ["喝药"]);
  const oscillating = diary(["- [ ] 学习0910 (T", "- [ ] 跑步0930 (T"], cases[2][0]);
  const first = reconcilePlans(oscillating, TODAY);
  assert.equal(first.content, oscillating);
  assert.equal(reconcilePlans(first.content, TODAY, first.next).edits.length, 0);
  assert.deepEqual(collectTodayTodoReminders(first.content, TODAY).items.map((i) => i.title), ["学习"]);
});

test("双子事项按原计划整组匹配打勾和提醒，各次发生独立消费", () => {
  const title = "电脑:论文/代码";
  const tasks = ["- [ ] " + title + " 0900-0930 (T", "- [ ] " + title + " 1400-1430 (T"];
  const before = diary(tasks, ["09 电脑:论文/代码00.30", "14 电脑:论文/代码00.30"]);
  const actual = before.replace("09 电脑", "09 00.30电脑");
  const done = reconcileTodoAutoComplete(actual, TODAY, todoCompletionSnapshot(before, TODAY));
  assert.equal(done.content, actual.replace("[ ]", "[x]"));
  const single = diary(["- [ ] 电脑:论文/代码 0900-0930"], ["09 00.30电脑:论文/代码00.30"]);
  assert.deepEqual([...todoCompletionSnapshot(single, TODAY).values()], [true]);
  for (const content of [actual, done.content]) {
    assert.deepEqual(collectTodayTodoReminders(content, TODAY).items.map((item) => item.targetTime), ["14:00"]);
  }
  const both = done.content.replace("14 电脑", "14 00.30电脑");
  assert.deepEqual(collectTodayTodoReminders(both, TODAY).items, []);
});

test("双子主睡眠按完整区间判定并标注两半，含跨夜和同日", () => {
  for (const overnight of [true, false]) {
    const files = overnight ? [{ date: "2026-12-12", content: diary([], ["23 30睡觉:夜间/补觉"]) }] : [];
    const hours = overnight ? ["07 .30"] : ["00 30睡觉:浅睡/深睡", "07 .30"];
    files.push({ date: TODAY, content: "---\n夜间睡眠: 6h\n---\n" + diary([], hours) });
    const day = parseMultiDayLogs(files).at(-1);
    assert.deepEqual([day.inBedSleepMin, day.bedTimeMin, day.wakeTimeMin, day.sleepDiffMin],
      overnight ? [480, 1410, 450, 120] : [420, 30, 450, 60]);
    assert.deepEqual(day.events.map((ev) => ev.isSleepInBed), [true, true]);
  }
});

test("双子原题和主项目按明细拆分计次搜索，子项按份额搜索，日期和分数不拆分", () => {
  const content = diary([], [
    "08 00.10复盘:12/28  10.20看病:3/15复查  20.30读书:1/2",
    "09 00.30电脑:论文/代码00.30  35.50电脑:论文/代码",
  ]);
  const days = enrichDaysWithCategories(parseMultiDayLogs([{ date: TODAY, content }]), TEST_CATEGORIES);
  assert.deepEqual(days[0].events.slice(0, 3).map((e) => e.title), ["复盘:12/28", "看病:3/15复查", "读书:1/2"]);
  for (const [query, count, mins] of [["电脑:论文/代码", 4, 45], ["电脑", 4, 45], ["论文", 2, 22], ["代码", 2, 23]]) {
    const { results, eventStats } = searchDiaries(days, { query });
    assert.equal(eventStats.totalCount, count);
    assert.equal(eventStats.totalMinutes, mins);
    assert.equal(results[0].matchedEvents.length, count);
    if (count === 4) {
      assert.deepEqual(
        results[0].matchedEvents.map((e) => [e.title, e.durationMin]),
        [["电脑:论文", 15], ["电脑:代码", 15], ["电脑:论文", 7], ["电脑:代码", 8]]
      );
    }
  }
});

test("时间戳跳过属性区和时间轴之间的空行及无属性区的首行空白", () => {
  for (const prefix of ["\n", "---\n状态: 好\n---\n\n"]) {
    const content = prefix + diary(["- [ ] 写作"], ["09 00.30读书"], ["正文"]);
    const line = prefix.split("\n").length - 2;
    const result = applyBodyTimestamp(content, { line, ch: 0 }, at(12, 37));
    const updated = applyTextEdits(content, result.edits);
    assert.equal(updated, content + "\n1237");
    const [day] = parseMultiDayLogs([{ date: TODAY, content: updated }]);
    assert.equal(day.latestBodyMin, 757);
    assert.equal(day.events[0].title, "读书");
    assert.equal(readDiaryTodos(updated, TODAY).tasks.length, 1);
  }
});

test("时间戳避开反引号和波浪线代码围栏，未闭合时落在围栏前", () => {
  for (const marker of ["```", "~~~"]) {
    for (const closed of [true, false]) {
      const code = [marker + "js", "2359", marker.slice(1), "示例"];
      if (closed) code.push(marker + marker[0]);
      const text = diary([], ["08 10.20读书"], ["正文", ...code, "尾行"]);
      const opening = text.split("\n").indexOf(code[0]);
      for (const line of [opening, opening + 1, opening + code.length - 1, ...(!closed ? [0] : [])]) {
        const result = applyBodyTimestamp(text, { line, ch: 0 }, at(12, 37));
        const updated = applyTextEdits(text, result.edits);
        const expected = text.split("\n");
        expected.splice(closed ? opening + code.length : opening, 0, "1237");
        assert.equal(updated, expected.join("\n"));
        assert.equal(expected[result.cursorLine], "1237");
        assert.equal(parseMultiDayLogs([{ date: TODAY, content: updated }])[0].latestBodyMin, 757);
      }
    }
  }
});

test("子事项同分钟具名优先于次数，旧内联别名不读原型链", () => {
  const content = diary([], ["08 00.10读书 10.20读书 20.40读书:小说"]);
  const days = enrichDaysWithCategories(parseMultiDayLogs([{ date: TODAY, content }]), TEST_CATEGORIES);
  const ranking = aggregateRange(days, TEST_CATEGORIES).topEvents;
  const breakdown = [...buildCategoryBreakdown(days).values()].flat();
  for (const list of [ranking, breakdown]) {
    const subs = list.find((entry) => entry.title === "读书").subEvents;
    assert.deepEqual(subs.map((sub) => [sub.title, sub.minutes, sub.count]),
      [["小说", 20, 1], ["（无子事项）", 20, 2]]);
  }
  for (const tag of ["constructor", "toString", "__proto__"]) {
    assert.equal(classifyEventTitle("陌生事项", tag, TEST_CATEGORIES).id, "unclassified");
  }
  assert.equal(classifyEventTitle("陌生事项", "户外活动", [...TEST_CATEGORIES, { id: "outdoor", name: "运动户外", color: "#46B5A4", keywords: [] }]).id, "outdoor");
});

test("终审：同分钟追加结束点可修复，跨小时双子中点和正常同分钟配对保持原样", () => {
  const cases = [
    [["08 00.10洗漱  20.40工作  .20手机:微信"], "08 00.10洗漱  .20手机:微信  20.40工作", "手机:微信", 10],
    [["08 50睡觉", "09 15.30早饭  .15睡觉"], "09 .15睡觉  15.30早饭", "睡觉", 25],
    [["07 15.30早饭  .15睡觉"], "07 .15睡觉  15.30早饭", "睡觉", 465, "23 30睡觉"],
    [["09 喝药40", "10 .51刷手机  57手机:微信  .57↑"], "10 .51刷手机  .57↑  57手机:微信", "喝药", 6],
    [["08 00.10洗漱  15.25早饭  .15", "09 午饭00"], "08 00.10洗漱  .15  15.25早饭", "午饭", 5],
  ];
  for (const [hours, expected, title, duration, prev] of cases) {
    const options = prev ? { prevDate: "2026-12-12", prevContent: diary([], [prev]) } : {};
    const content = diary([], hours);
    const sorted = sortTimelineHourLines(content, TODAY, options).content;
    assert.ok(sorted.split("\n").includes(expected), sorted);
    assert.equal(reconcilePlans(content, TODAY, new Map(), new Set(), options).content, sorted);
    assert.equal(sortTimelineHourLines(sorted, TODAY, options).edits.length, 0);
    const files = prev ? [{ date: options.prevDate, content: options.prevContent }] : [];
    const day = parseMultiDayLogs([...files, { date: TODAY, content: sorted }]).at(-1);
    assert.deepEqual(day.warnings, []);
    assert.equal(day.events.find((ev) => ev.title === title)?.durationMin, duration);
  }
  const task = diary(["- [ ] 手机:微信 0810 (T"], cases[0][0]);
  const fixed = sortTimelineHourLines(task, TODAY).content;
  assert.equal(collectTodayTodoReminders(task, TODAY).items.length, 1);
  assert.deepEqual(collectTodayTodoReminders(fixed, TODAY).items, []);
  assert.equal(reconcileTodoAutoComplete(fixed, TODAY, todoCompletionSnapshot(task, TODAY)).content,
    fixed.replace("[ ]", "[x]"));

  for (const hours of [
    ["08 50手机:微信/贴吧", "09 .00  55吃饭  .55"],
    ["10 05  .05午餐30"], ["08 15吃饭  .15"], ["08 15+听歌  .15+"],
    ["08 15.15喝药  .15打卡"], ["08 15吃饭  .15吃饭"], ["08 15+听歌  .15+听歌"],
  ]) {
    const content = diary([], hours);
    assert.deepEqual(parseMultiDayLogs([{ date: TODAY, content }])[0].warnings, []);
    assert.equal(sortTimelineHourLines(content, TODAY).content, content);
    assert.equal(reconcilePlans(content, TODAY).content, content);
  }
});

test("终审：修复后段乱序时保住 int、继承结束点和空置直配，不能拿旧告警换新告警", () => {
  for (const [hours, title, duration] of [
    [["08 00.10读书  int工作  30.40茶  15.20+听歌  50.55出门  42.45洗漱"], "工作", 20],
    [["08 50.55洗漱", "09 .10吃饭  00.15+喝茶  40.45出门  30.35散步  20.25看书"], "吃饭", 15],
    [["08 10  .30茶  15.20+听歌  50.55出门  42.45洗漱  35.40散步"], "茶", 20],
  ]) {
    const content = diary([], hours);
    const [before] = parseMultiDayLogs([{ date: TODAY, content }]);
    const sorted = sortTimelineHourLines(content, TODAY).content;
    assert.equal(reconcilePlans(content, TODAY).content, sorted);
    assert.equal(sortTimelineHourLines(sorted, TODAY).edits.length, 0);
    const [after] = parseMultiDayLogs([{ date: TODAY, content: sorted }]);
    assert.deepEqual(after.warnings, []);
    assert.equal(after.events.find((ev) => ev.title === title)?.durationMin, duration);
    for (const ev of before.events) {
      assert.deepEqual(
        after.events.find(
          (e) =>
            e.raw === ev.raw &&
            e.startAbs === ev.startAbs &&
            e.endAbs === ev.endAbs &&
            Boolean(e.isCompanion) === Boolean(ev.isCompanion)
        ),
        ev
      );
    }
  }
  const overlap = diary([], ["08 20.40工作  10.30散步  05.10读书"]);
  assert.equal(sortTimelineHourLines(overlap, TODAY).content, overlap);
});

test("终审：同题无计划待办延迟勾选前后保留下午提醒，独立 CLI 与核心一致", (t) => {
  const root = makeProjectTempDir(t, "schedule-unplanned-");
  const folder = path.join(root, "日记");
  fs.mkdirSync(folder);
  const file = path.join(folder, TODAY + ".md");
  for (const title of ["电脑:论文/代码", "复盘"]) {
    const tasks = ["- [ ] " + title + " 1400 (T", "- [ ] " + title];
    const old = diary(tasks, ["09", "14 " + title + "00"]);
    const content = old.replace("09\n", "09 00.30" + title + "\n");
    const pending = reconcileTodoAutoComplete(content, TODAY, todoCompletionSnapshot(old, TODAY),
      new Set(), { nowMs: 0, delayMs: 60000 });
    assert.equal(pending.content, content);
    const done = reconcileTodoAutoComplete(content, TODAY, pending.next,
      new Set(), { nowMs: 60000, delayMs: 60000, pendingMap: pending.nextPending });
    assert.equal(done.content, content.replace(tasks[1] + "\n", "- [x] " + title + "\n"));
    for (const text of [content, done.content]) {
      assert.deepEqual(collectTodayTodoReminders(text, TODAY).items.map((i) => i.targetTime), ["14:00"]);
    }
    const afternoon = done.content.replace("14 " + title, "14 00.30" + title);
    assert.deepEqual(collectTodayTodoReminders(afternoon, TODAY).items, []);
    fs.writeFileSync(file, done.content, "utf8");
    const output = execFileSync(process.execPath, [
      path.join(ROOT, "scripts/windows-reminder/todo-schedule.cjs"), "--vault", root, "--date", TODAY,
    ], { encoding: "utf8", windowsHide: true });
    const result = JSON.parse(output);
    assert.equal(result.diaryPath, file);
    assert.deepEqual(result.items.map((i) => [i.title, i.targetTime, i.triggerTime]), [[title, "14:00", "13:59"]]);
  }
});

test("终审：双子伴随共享原始起止和同刻顺序，后起事项不能抢走后半段", () => {
  const parse = (hour) => parseMultiDayLogs([{ date: TODAY, content: diary([], [hour]) }])[0];
  const day = parse("08 00.40+跑步:慢跑/冲刺  10.30+听歌");
  assert.deepEqual(day.warnings, []);
  assert.deepEqual(day.dayBarSegments.map((s) => [s.title, s.startLabel, s.endLabel, s.durationMin]), [
    ["跑步:慢跑", "08:00", "08:20", 20], ["跑步:冲刺", "08:20", "08:40", 20],
  ]);
  assert.deepEqual(day.events.map((ev) => [ev.title, ev.effectiveDurationMin]),
    [["跑步:慢跑", 20], ["听歌", 0], ["跑步:冲刺", 20]]);
  for (const [hour, titles] of [
    ["08 00.40+听歌  00.40+跑步:慢跑/冲刺", ["听歌"]],
    ["08 00.40+跑步:慢跑/冲刺  00.40+听歌", ["跑步:慢跑", "跑步:冲刺"]],
  ]) {
    assert.deepEqual(parse(hour).dayBarSegments.map((s) => s.title), titles);
  }
});

test("终审：伴随事项仅被覆盖部分标「伴随」，未覆盖部分无标签且与主要事项统计平等", () => {
  // 1) 纯独立伴随（无任何覆盖）：无伴随标签，统计上与主事项完全平等
  const [solo] = enrichDaysWithCategories(
    parseMultiDayLogs([{ date: TODAY, content: diary([], ["08 10.40+听播客"]) }]),
    TEST_CATEGORIES
  );
  assert.deepEqual(solo.warnings, []);
  assert.deepEqual(
    solo.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin, e.effectiveDurationMin, Boolean(e.isCompanion)]),
    [["听播客", "08:10", "08:40", 30, 30, false]]
  );
  const soloAgg = aggregateRange([solo], TEST_CATEGORIES);
  assert.equal(soloAgg.totalMinutes, 30);
  assert.equal(soloAgg.categorySummary[0].count, 1);

  // 2) 中间被覆盖的伴随 + 同名待办：拆成 3 段但逻辑待办仅消费 1 次
  const [splitDay] = enrichDaysWithCategories(
    parseMultiDayLogs([{ date: TODAY, content: diary(["- [ ] 听播客", "- [ ] 听播客"], ["08 10.50+听播客  20.40编程"]) }]),
    TEST_CATEGORIES
  );
  assert.deepEqual(
    splitDay.events.map((e) => [e.title, e.startLabel, e.endLabel, e.durationMin, e.effectiveDurationMin, Boolean(e.isCompanion)]),
    [
      ["听播客", "08:10", "08:20", 10, 10, false],
      ["编程", "08:20", "08:40", 20, 20, false],
      ["听播客", "08:20", "08:40", 20, 0, true],
      ["听播客", "08:40", "08:50", 10, 10, false],
    ]
  );
  const beforeTodo = diary(["- [ ] 听播客", "- [ ] 听播客"], ["08 "]);
  const afterTodo = diary(["- [ ] 听播客", "- [ ] 听播客"], ["08 10.50+听播客  20.40编程"]);
  const autoRes = reconcileTodoAutoComplete(afterTodo, TODAY, todoCompletionSnapshot(beforeTodo, TODAY));
  const checkedCount = (autoRes.content.match(/- \[x\] 听播客/g) || []).length;
  assert.equal(checkedCount, 1, "split companion pieces share one logicalEvent and must only complete 1 todo");

  // 3) 搜索页统计同时区分有效时长与被覆盖的伴随时长
  const searchPod = searchDiaries([splitDay], {
    query: "听播客",
    scopes: { events: true, tasks: false, body: false },
  });
  assert.equal(searchPod.error, null);
  assert.equal(searchPod.eventStats.totalMinutes, 40);
  assert.equal(searchPod.eventStats.totalEffectiveMinutes, 20);
  assert.equal(searchPod.eventStats.totalCompanionMinutes, 20);
  assert.equal(searchPod.eventStats.monthlyDist[0].effectiveMinutes, 20);
  assert.equal(searchPod.eventStats.monthlyDist[0].companionMinutes, 20);
  assert.equal(searchPod.results[0].matchedEffectiveMinutes, 20);
  assert.equal(searchPod.results[0].matchedCompanionMinutes, 20);
});

test("终审：列表内缩进围栏保护正文时间戳，头部跳转至栏外末行", () => {
  for (const marker of ["```", "~~~"]) {
    for (const prefix of ["- ", "* ", "+ ", "1. ", "12) ", "  - "]) {
      const indent = " ".repeat(prefix.length);
      const code = [prefix + marker + "js", indent + "echo", indent + marker];
      const content = diary([], ["08 10.20读书"], [...code, "", "1520 正文"]);
      const latest = (text) => parseMultiDayLogs([{ date: TODAY, content: text }])[0].latestBodyMin;
      assert.equal(latest(content), 920);
      const result = applyBodyTimestamp(content, { line: 0, ch: 0 }, at(16, 37));
      const updated = applyTextEdits(content, result.edits);
      assert.equal(updated, content + "\n1637");
      assert.equal(latest(updated), 997);
      const inside = content.split("\n").indexOf(code[1]);
      const local = applyBodyTimestamp(content, { line: inside, ch: 1 }, at(16, 37));
      assert.equal(applyTextEdits(content, local.edits), content.replace("\n\n1520", "\n1637\n\n1520"));
    }
  }
});

test("待办删除线统一对齐装饰与取消框矢量居中样式", async (t) => {
  const { plugin } = await mockJournal(t);
  const decorate = (content) => {
    let offset = 0;
    const lines = content.split("\n").map((text, index) => {
      const line = { text, number: index + 1, from: offset, to: offset + text.length };
      offset = line.to + 1;
      return line;
    });
    const doc = {
      lines: lines.length, length: content.length,
      line: (number) => lines[number - 1],
      lineAt: (pos) => lines.find((line) => pos >= line.from && pos <= line.to),
    };
    return new plugin.editorExtension({
      state: { doc },
      visibleRanges: [{ from: 0, to: content.length }],
    }).decorations;
  };
  const content = diary([
    "- [x] [每日] 喝药:起床0855 （T",
    "- [-] [每日] 喝药:早餐后 .0940 （T=15   ",
    "- [ ] [每日] 蛋白粉1200 （T",
  ], [], []);
  const decos = decorate(content);
  assert.ok(decos.some((r) => r.decoration.class === "tj-task-struck"));
  assert.ok(decos.some((r) => r.decoration.class === "tj-task-crossed"));
  const strikes = decos
    .filter((r) => r.decoration.class === "tj-task-strike")
    .map((r) => content.slice(r.from, r.to));
  assert.deepEqual(strikes, [
    "[每日] 喝药:起床0855 （T",
    "[每日] 喝药:早餐后 .0940 （T=15",
  ]);

  const css = fs.readFileSync(path.join(ROOT, "src", "plugin", "styles.css"), "utf8");
  assert.match(css, /\.tj-task-strike\s*\{[^}]*background-image:\s*linear-gradient\(/s);
  assert.match(css, /\.tj-task-strike\s*\{[^}]*box-decoration-break:\s*clone;/s);
  assert.match(css, /\.tj-task-label\s*\{[^}]*background-color:/s);
  assert.match(css, /\.tj-task-reminder\s*\{[^}]*background-color:/s);
  assert.match(css, /\.tj-task-crossed input\.task-list-item-checkbox::after,\s*\.tj-task-crossed input\.task-list-item-checkbox:checked::after\s*\{[^}]*mask-image:\s*url\("data:image\/svg\+xml/s);
  assert.match(css, /\.tj-task-crossed input\.task-list-item-checkbox::after,\s*\.tj-task-crossed input\.task-list-item-checkbox:checked::after\s*\{[^}]*mask-position:\s*center;/s);
  assert.doesNotMatch(css, /\.tj-task-crossed input\.task-list-item-checkbox::after[^}]*content:\s*"✕"/s);
});
