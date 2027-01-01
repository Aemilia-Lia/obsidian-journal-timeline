"use strict";

const { formatDuration, formatHHmm, formatDateKey, dateKeyToDayIndex, formatEventDisplayTitle } = require("./parser.js");
const {
  DEFAULT_CATEGORIES,
  MOOD_COLORS,
  aggregateRange,
  buildCoverageDonut,
  buildMonthTracking,
  countElapsedNaturalDays,
  daysInMonth,
} = require("./stats.js");
const { escapeXml, renderDayTimelineSvg, renderDonutSvg } = require("./svg.js");

const EXPORT_SCHEMA_VERSION = 1;
const MONTH_REPORT_FOLDER = "月度统计";

function formatLocalIsoTimestamp(date) {
  const dt = date instanceof Date ? date : new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const y = dt.getFullYear();
  const m = pad(dt.getMonth() + 1);
  const d = pad(dt.getDate());
  const hh = pad(dt.getHours());
  const mm = pad(dt.getMinutes());
  const ss = pad(dt.getSeconds());
  const offsetMin = -dt.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const absOffset = Math.abs(offsetMin);
  const oh = pad(Math.floor(absOffset / 60));
  const om = pad(absOffset % 60);
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}${sign}${oh}:${om}`;
}

function serializeSafeJsonForHtml(data) {
  return JSON.stringify(data, null, 2)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function formatDeltaBadge(action, delta) {
  if (delta == null) return "";
  if (delta === 0) return `准时${action}`;
  if (delta < 0) return `早${Math.abs(delta)}m${action}`;
  return `晚${delta}m${action}`;
}

function buildDayExportRecord(day, categories) {
  const agg = aggregateRange([day], categories);
  const coverage = buildCoverageDonut([day], 1);
  return {
    date: day.date,
    weekday: day.weekday || "",
    path: day.path || "",
    hasTimeline: Boolean(day.hasTimeline),
    mood: String(day.mood || "").trim(),
    bodyWordCount: day.bodyWordCount ?? null,
    sleep: {
      nightSleepMin: day.nightSleepMin ?? null,
      napSleepMin: day.napSleepMin ?? null,
      wearableSleepMin: day.wearableSleepMin ?? null,
      inBedSleepMin: day.inBedSleepMin ?? null,
      sleepDiffMin: day.sleepDiffMin ?? null,
      bedTimeMin: day.bedTimeMin ?? null,
      bedTimeLabel: day.bedTimeMin == null ? null : formatHHmm(day.bedTimeMin),
      wakeTimeMin: day.wakeTimeMin ?? null,
      wakeTimeLabel: day.wakeTimeMin == null ? null : formatHHmm(day.wakeTimeMin),
    },
    coverage: {
      recordedMinutes: coverage.recordedMinutes,
      capacityMinutes: coverage.capacityMinutes,
      capacityDays: coverage.capacityDays,
      categorySummary: coverage.categorySummary,
    },
    totalEventMinutes: agg.totalMinutes,
    activeEventMinutes: agg.activeMinutes,
    unclassifiedItems: agg.unclassifiedItems,
    planDeviations: agg.planDeviations,
    events: (day.events || []).map((ev) => ({
      title: ev.title,
      linkMarker: ev.linkMarker || null,
      startLabel: ev.startLabel,
      endLabel: ev.endLabel,
      startMinOfDay: ev.startMinOfDay,
      endMinOfDay: ev.endMinOfDay,
      durationMin: ev.durationMin,
      effectiveDurationMin: ev.effectiveDurationMin ?? ev.durationMin,
      isCompanion: Boolean(ev.isCompanion),
      categoryId: ev.categoryId,
      categoryName: ev.categoryName,
      categoryColor: ev.categoryColor,
      classified: Boolean(ev.classified),
      categorySource: ev.categorySource || "unclassified",
      inlineCategory: ev.inlineCategory || null,
      planStartDelta: ev.planStartDelta ?? null,
      planEndDelta: ev.planEndDelta ?? null,
      isSleepInBed: Boolean(ev.isSleepInBed),
      isInterpolated: Boolean(ev.isInterpolated),
    })),
    dayBarSegments: (day.dayBarSegments || []).map((seg) => ({
      title: seg.title,
      linkMarker: seg.linkMarker || null,
      startLabel: seg.startLabel,
      endLabel: seg.endLabel,
      startMinOfDay: seg.startMinOfDay,
      endMinOfDay: seg.endMinOfDay,
      durationMin: seg.durationMin,
      categoryId: seg.categoryId,
      categoryName: seg.categoryName,
      categoryColor: seg.categoryColor,
      classified: Boolean(seg.classified),
    })),
    tasks: (day.tasks || []).map((task) => ({
      title: task.title || "",
      name: task.name || "",
      kind: task.kind || "",
      status: task.status || "",
      tag: task.tag || "",
      period: task.period ?? null,
      ...(task.remaining != null ? { remaining: task.remaining } : {}),
      ...(task.countdown != null ? { countdown: task.countdown } : {}),
      targetDate: task.targetDate ?? null,
      planStartMin: task.plan?.start ?? null,
      planEndMin: task.plan?.end ?? null,
      plans: (task.plans || []).map((p) => ({
        linkMarker: p.linkMarker || null,
        startMin: p.start ?? null,
        endMin: p.end ?? null,
      })),
    })),
    warnings: (day.warnings || []).map((w) => ({
      date: w.date || day.date,
      lineNumber: w.lineNumber ?? null,
      hour: w.hour ?? null,
      raw: w.raw || "",
      reason: w.reason || "",
    })),
  };
}

// Whitelist on ingestion. Never retain a reference to the original apps,
// timeline or window titles, even in the embedded machine-readable payload.
function readScreenLedger(input, month, fileName) {
  let data = input;
  if (typeof data === "string") {
    try { data = JSON.parse(data.replace(/^\uFEFF/, "")); } catch { return null; }
  }
  const validSeconds = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 86400;
  if (data?.schemaVersion !== 1 || !["pc", "mobile"].includes(data.device) ||
      typeof data.date !== "string" || data.date.length !== 10 ||
      !data.date.startsWith(month + "-") || dateKeyToDayIndex(data.date) == null ||
      (fileName && fileName !== data.date + "." + data.device + ".json") ||
      !validSeconds(data.totalActiveSec) || !Number.isSafeInteger(data.sessionCount) ||
      data.sessionCount < 0 || !Array.isArray(data.apps)) return null;
  const apps = [];
  for (const app of data.apps) {
    if (typeof app?.id !== "string" || !app.id.trim() || typeof app.name !== "string" ||
        !validSeconds(app.durationSec)) return null;
    apps.push({ id: app.id, name: app.name, durationSec: app.durationSec });
  }
  return { schemaVersion: 1, date: data.date, device: data.device,
    totalActiveSec: data.totalActiveSec, sessionCount: data.sessionCount, apps };
}

function summarizeScreenTime(month, ledgers) {
  const byDate = new Map();
  for (const input of ledgers) {
    const record = readScreenLedger(input, month);
    if (!record) continue;
    if (!byDate.has(record.date)) byDate.set(record.date, { date: record.date });
    byDate.get(record.date)[record.device] = record;
  }
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const totals = { pc: 0, mobile: 0 };
  const apps = new Map();
  for (const day of days) {
    for (const device of ["pc", "mobile"]) {
      const record = day[device];
      if (!record) continue;
      totals[device] += record.totalActiveSec;
      for (const app of record.apps) {
        const key = device + ":" + app.id;
        if (!apps.has(key)) apps.set(key, { ...app, device, durationSec: 0 });
        const entry = apps.get(key);
        if (!entry.name.trim() && app.name.trim()) entry.name = app.name;
        entry.durationSec += app.durationSec;
      }
    }
  }
  return { recordedDays: days.length, totalActiveSec: totals.pc + totals.mobile,
    pcSec: totals.pc, mobileSec: totals.mobile, days,
    topApps: [...apps.values()].sort((a, b) => b.durationSec - a.durationSec).slice(0, 10) };
}

function buildMonthExportPayload({ month, monthDays, categories, now = new Date(), todayStr, screenLedgers = [] }) {
  const cats = Array.isArray(categories) && categories.length ? categories : DEFAULT_CATEGORIES;
  const resolvedToday = todayStr || formatDateKey(now);
  const sortedDays = [...(monthDays || [])].sort((a, b) => a.date.localeCompare(b.date));
  const totalDays = daysInMonth(month);
  const startDate = `${month}-01`;
  const endDate = `${month}-${String(totalDays).padStart(2, "0")}`;
  const elapsedNaturalDays = countElapsedNaturalDays(startDate, endDate, resolvedToday);
  const coverageDays = resolvedToday
    ? sortedDays.filter((day) => day.date <= resolvedToday)
    : sortedDays;

  const coverage = buildCoverageDonut(coverageDays, elapsedNaturalDays);
  const agg = aggregateRange(sortedDays, cats);
  const tracking = buildMonthTracking(month, sortedDays);

  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    month,
    exportedAt: formatLocalIsoTimestamp(now),
    today: resolvedToday,
    daysInMonth: totalDays,
    elapsedNaturalDays,
    recordedDiaryDays: sortedDays.length,
    categories: cats.map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      keywords: [...(c.keywords || [])],
    })),
    monthSummary: {
      screenTime: summarizeScreenTime(month, screenLedgers),
      coverage: {
        recordedMinutes: coverage.recordedMinutes,
        capacityMinutes: coverage.capacityMinutes,
        capacityDays: coverage.capacityDays,
        categorySummary: coverage.categorySummary,
      },
      totalEventMinutes: agg.totalMinutes,
      activeEventMinutes: agg.activeMinutes,
      allEvents: agg.allEvents,
      unclassifiedItems: agg.unclassifiedItems,
      planDeviations: agg.planDeviations,
      sleepTracking: {
        groups: tracking.groups.map((g) => ({
          label: g.label,
          startDate: g.startDate,
          endDate: g.endDate,
          dayCount: g.dayCount,
          wearableSleepMin: g.wearableSleepMin,
          inBedSleepMin: g.inBedSleepMin,
          sleepDiffMin: g.sleepDiffMin,
          nightSleepMin: g.nightSleepMin,
          napSleepMin: g.napSleepMin,
        })),
        totals: {
          wearableSleepMin: tracking.totals.wearableSleepMin,
          inBedSleepMin: tracking.totals.inBedSleepMin,
          sleepDiffMin: tracking.totals.sleepDiffMin,
          nightSleepMin: tracking.totals.nightSleepMin,
          napSleepMin: tracking.totals.napSleepMin,
        },
        means: {
          wearableSleepMin: tracking.means.wearableSleepMin,
          inBedSleepMin: tracking.means.inBedSleepMin,
          sleepDiffMin: tracking.means.sleepDiffMin,
          nightSleepMin: tracking.means.nightSleepMin,
          napSleepMin: tracking.means.napSleepMin,
        },
      },
      mentalTracking: {
        groups: tracking.groups.map((g) => ({
          label: g.label,
          startDate: g.startDate,
          endDate: g.endDate,
          dayCount: g.dayCount,
          bodyWordCount: g.bodyWordCount,
          moods: [...g.moods],
          dailyMoods: g.dailyMoods.map((m) => ({ ...m })),
        })),
        totals: {
          recordedDays: tracking.totals.recordedDays,
          bodyWordCount: tracking.totals.bodyWordCount,
        },
        means: {
          bodyWordCount: tracking.means.bodyWordCount,
          moods: [...tracking.means.moods],
        },
      },
    },
    days: sortedDays.map((day) => buildDayExportRecord(day, cats)),
  };
}

function renderMoodPillsHtml(moods) {
  if (!moods || !moods.length || !moods.some(Boolean)) return `<span class="muted">--</span>`;
  return `<div class="mood-list">${moods
    .map((mood) => {
      if (!mood) return `<span class="muted">--</span>`;
      const tone = Object.hasOwn(MOOD_COLORS, mood) ? MOOD_COLORS[mood] : "custom";
      return `<span class="mood is-${escapeXml(tone)}">${escapeXml(mood)}</span>`;
    })
    .join("")}</div>`;
}

function renderMonthReportHtml(payload, enrichedMonthDays = []) {
  const dayByDate = new Map((enrichedMonthDays || []).map((d) => [d.date, d]));
  const { coverage, allEvents, sleepTracking, mentalTracking, screenTime } = payload.monthSummary;
  const screenByDate = new Map((screenTime?.days || []).map((d) => [d.date, d]));
  const screenDuration = (sec) => sec > 0 && sec < 60 ? sec + "秒" : formatDuration(sec / 60);
  const screenBadges = (day) => ["pc", "mobile"].filter((device) => day?.[device]).map((device) =>
    '<span class="screen-badge mono">' + (device === "pc" ? "电脑 " : "手机 ") +
    screenDuration(day[device].totalActiveSec) + '</span>').join(" ");
  const screenOverview = screenTime?.recordedDays ? [
    '<section class="card screen-overview"><h2>屏幕时间</h2><div class="kpi-grid">',
    ...[["双端合计", screenDuration(screenTime.totalActiveSec)], ["已记屏幕天数", screenTime.recordedDays + " 天"],
      ["电脑", screenDuration(screenTime.pcSec)], ["手机", screenDuration(screenTime.mobileSec)]]
      .map(([label, value]) => '<div class="metric"><span>' + label + '</span><strong class="mono">' + value + '</strong></div>'),
    '</div><p class="muted">按设备累加，同时使用两台设备会分别计时。包含未写日记的日期。</p>',
    '<div class="screen-apps">',
    ...screenTime.topApps.map((app) => '<div class="legend-row"><span>' + escapeXml(app.name || app.id) +
      ' <small class="muted">' + (app.device === "pc" ? "电脑" : "手机") + '</small></span><strong class="mono">' +
      screenDuration(app.durationSec) + '</strong></div>'),
    '</div><details><summary>每日屏幕时间</summary>',
    ...screenTime.days.map((day) => '<div class="legend-row"><span class="mono">' + escapeXml(day.date) +
      '</span><span>' + screenBadges(day) + '</span></div>'),
    '</details></section>',
  ].join("") : "";
  const donutSvg = renderDonutSvg(
    coverage.categorySummary,
    "本月已记",
    formatDuration(coverage.recordedMinutes)
  );

  const legendRows = coverage.categorySummary
    .map(
      (c) =>
        `<div class="legend-row">` +
        `<span><span class="dot" style="background:${escapeXml(c.color)}"></span>${escapeXml(c.name)}</span>` +
        `<span class="mono muted">${escapeXml(formatDuration(c.minutes))} (${escapeXml(String(c.percent))}%)</span>` +
        `</div>`
    )
    .join("\n");

  const sleepRows = sleepTracking.groups
    .map(
      (g) =>
        `<tr><th scope="row">${escapeXml(g.label)}</th>` +
        `<td class="mono">${escapeXml(formatDuration(g.wearableSleepMin))}</td>` +
        `<td class="mono">${escapeXml(formatDuration(g.inBedSleepMin))}</td>` +
        `<td class="mono">${escapeXml(formatDuration(g.sleepDiffMin))}</td></tr>`
    )
    .join("\n");

  const mentalRows = mentalTracking.groups
    .map((g) => {
      const moodSlots = g.moods.length ? g.dailyMoods.map((item) => item.mood) : [];
      return (
        `<tr><th scope="row">${escapeXml(g.label)}</th>` +
        `<td class="mono">${escapeXml(g.bodyWordCount == null ? "--" : String(g.bodyWordCount))}</td>` +
        `<td class="mood-cell">${renderMoodPillsHtml(moodSlots)}</td></tr>`
      );
    })
    .join("\n");

  const eventRows = allEvents.length
    ? allEvents
        .map(
          (ev) =>
            `<tr><td><span class="dot" style="background:${escapeXml(ev.categoryColor)}"></span>${escapeXml(ev.title)}</td>` +
            `<td class="muted">${escapeXml(ev.categoryName)}</td>` +
            `<td class="mono num">${escapeXml(formatDuration(ev.minutes))}</td>` +
            `<td class="mono num">${escapeXml(String(ev.count))} 次</td></tr>`
        )
        .join("\n")
    : `<tr><td colspan="4" class="muted">本月暂无事项记录。</td></tr>`;

  const daySections = payload.days.length
    ? payload.days
        .map((day) => {
          const sourceDay = dayByDate.get(day.date) || {
            date: day.date,
            events: day.events,
            dayBarSegments: day.dayBarSegments,
          };
          const dayBarSvg = renderDayTimelineSvg(sourceDay);
          const dayCatSummary = day.coverage.categorySummary
            .map(
              (c) =>
                `<span class="cat-pill"><span class="dot" style="background:${escapeXml(c.color)}"></span>` +
                `${escapeXml(c.name)} ${escapeXml(formatDuration(c.minutes))} (${escapeXml(String(c.percent))}%)</span>`
            )
            .join("");
          const dayEventItems = day.events.length
            ? day.events
                .map((ev) => {
                  const badge = [
                    formatDeltaBadge("开始", ev.planStartDelta),
                    formatDeltaBadge("结束", ev.planEndDelta),
                  ]
                    .filter(Boolean)
                    .join(" / ");
                  const isLate = (ev.planStartDelta || 0) > 0 || (ev.planEndDelta || 0) > 0;
                  return (
                    `<div class="event-row">` +
                    `<span class="dot" style="background:${escapeXml(ev.categoryColor)}"></span>` +
                    `<span class="mono muted">${escapeXml(ev.startLabel)}-${escapeXml(ev.endLabel)}</span>` +
                    `<span class="event-title${ev.classified ? " is-bold" : ""}">${escapeXml(formatEventDisplayTitle(ev))}</span>` +
                    (ev.isCompanion ? `<span class="companion-tag">伴随</span>` : "") +
                    `<span class="mono muted">${escapeXml(formatDuration(ev.durationMin))}</span>` +
                    (badge
                      ? `<span class="delta ${isLate ? "is-late" : "is-early"}">${escapeXml(badge)}</span>`
                      : "") +
                    `</div>`
                  );
                })
                .join("")
            : `<div class="muted">当日暂无已闭合时间轴事项。</div>`;
          const warningsHtml = day.warnings.length
            ? `<div class="warn-box">${day.warnings
                .map(
                  (w) =>
                    `<div class="warn-item">${escapeXml(
                      w.hour != null ? `${String(w.hour).padStart(2, "0")} 点` : "时间轴"
                    )}「${escapeXml(w.raw)}」：${escapeXml(w.reason)}</div>`
                )
                .join("")}</div>`
            : "";

          return (
            `<details class="day-card">` +
            `<summary class="day-summary">` +
            `<span class="mono day-date">${escapeXml(day.date)} ${escapeXml(day.weekday)}</span>` +
            `<span class="day-meta">已记 <strong class="mono">${escapeXml(formatDuration(day.coverage.recordedMinutes))}</strong> · ` +
            `实睡 <strong class="mono">${escapeXml(formatDuration(day.sleep.wearableSleepMin))}</strong> · ` +
            `字数 <strong class="mono">${escapeXml(day.bodyWordCount == null ? "--" : String(day.bodyWordCount))}</strong></span>` +
            screenBadges(screenByDate.get(day.date)) +
            `<span class="day-mood">${renderMoodPillsHtml(day.mood ? [day.mood] : [])}</span>` +
            `</summary>` +
            `<div class="day-body">` +
            warningsHtml +
            `<div class="svg-wrap">${dayBarSvg}</div>` +
            `<div class="sleep-grid">` +
            `<div class="metric"><span>夜间实睡</span><strong class="mono">${escapeXml(formatDuration(day.sleep.nightSleepMin))}</strong></div>` +
            `<div class="metric"><span>小睡</span><strong class="mono">${escapeXml(formatDuration(day.sleep.napSleepMin))}</strong></div>` +
            `<div class="metric"><span>在床时间</span><strong class="mono">${escapeXml(formatDuration(day.sleep.inBedSleepMin))}</strong></div>` +
            `<div class="metric"><span>入睡/赖床</span><strong class="mono">${escapeXml(formatDuration(day.sleep.sleepDiffMin))}</strong></div>` +
            `</div>` +
            `<div class="cat-pills">${dayCatSummary}</div>` +
            `<div class="event-list">${dayEventItems}</div>` +
            `</div></details>`
          );
        })
        .join("\n")
    : `<div class="card muted">本月暂无日记记录。</div>`;

  const embeddedJson = serializeSafeJsonForHtml(payload);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeXml(payload.month)} 月度时间轴统计报告</title>
<style>
:root {
  --bg: #f6f7f9;
  --card: #ffffff;
  --border: #e2e6ec;
  --text: #1f2937;
  --muted: #6b7280;
  --accent: #3b82b8;
  --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #15181e;
    --card: #1d212a;
    --border: #2e3440;
    --text: #e5e7eb;
    --muted: #9ca3af;
    --accent: #6aa9dc;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 20px 16px 40px;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  line-height: 1.5;
}
.page { max-width: 960px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px; }
h1 { margin: 0; font-size: 22px; }
h2 { margin: 0 0 10px; font-size: 15px; }
.mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.muted { color: var(--muted); }
.card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.metric { background: rgba(127, 127, 127, 0.06); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; }
.metric span { font-size: 12px; color: var(--muted); }
.metric strong { font-size: 16px; }
.donut-layout { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 18px; }
.legend { flex: 1 1 240px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.legend-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
.table-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { padding: 6px 8px; border-bottom: 1px solid var(--border); text-align: center; white-space: nowrap; }
th:first-child, td:first-child { text-align: left; }
thead th { color: var(--muted); font-weight: 600; }
tr.is-avg { font-weight: 600; background: rgba(127, 127, 127, 0.05); }
td.num { text-align: right; }
td.mood-cell { white-space: normal; }
.mood-list { display: inline-flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px; }
.mood { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; background: var(--tone, rgba(127, 127, 127, 0.16)); }
.mood.is-sage { --tone: rgba(111, 154, 115, 0.24); }
.mood.is-sand { --tone: rgba(168, 150, 111, 0.23); }
.mood.is-lavender { --tone: rgba(149, 131, 187, 0.25); }
.mood.is-slate { --tone: rgba(112, 135, 164, 0.25); }
.mood.is-apricot { --tone: rgba(206, 147, 86, 0.25); }
.mood.is-mauve { --tone: rgba(174, 127, 157, 0.25); }
.mood.is-rose { --tone: rgba(188, 117, 123, 0.25); }
.mood.is-teal { --tone: rgba(101, 153, 153, 0.25); }
.mood.is-mint { --tone: rgba(110, 173, 142, 0.24); }
.mood.is-peach { --tone: rgba(210, 154, 132, 0.25); }
.day-card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px; }
.screen-overview p, .screen-overview details { margin: 10px 0 0; font-size: 13px; }
.screen-overview summary { cursor: pointer; color: var(--accent); }
.screen-overview .legend-row { padding: 4px 0; overflow-wrap: anywhere; }
.screen-apps { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 2px 24px; }
.screen-badge { display: inline-block; padding: 1px 7px; border-radius: 12px; color: var(--accent); background: rgba(65, 138, 190, .1); font-size: 12px; white-space: nowrap; }
.day-summary { cursor: pointer; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; list-style: none; }
.day-date { font-weight: 600; }
.day-meta { font-size: 13px; color: var(--muted); }
.day-body { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 10px; }
.svg-wrap svg { display: block; max-width: 100%; height: auto; }
.sleep-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; }
.cat-pills { display: flex; flex-wrap: wrap; gap: 6px; font-size: 12px; }
.cat-pill { background: rgba(127, 127, 127, 0.08); padding: 2px 8px; border-radius: 999px; }
.event-list { display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
.event-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 4px 0; border-bottom: 1px solid var(--border); }
.event-row:last-child { border-bottom: none; }
.event-title { flex: 1 1 auto; }
.event-title.is-bold { font-weight: 600; }
.companion-tag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: rgba(127, 127, 127, 0.14); color: var(--muted); }
.delta { font-size: 11px; padding: 1px 6px; border-radius: 999px; }
.delta.is-early { background: rgba(107, 158, 120, 0.16); color: #4d825a; }
.delta.is-late { background: rgba(196, 154, 108, 0.2); color: #9a6b34; }
.warn-box { border: 1px solid rgba(196, 154, 108, 0.65); border-radius: 8px; padding: 8px 10px; font-size: 12px; color: #a66e2e; }
.footer-note { font-size: 12px; color: var(--muted); text-align: center; }
</style>
</head>
<body>
<main class="page">
  <header class="header">
    <h1>${escapeXml(payload.month)} 月度时间轴统计报告</h1>
    <div class="muted mono">导出时间：${escapeXml(payload.exportedAt)}</div>
  </header>

  <section class="kpi-grid">
    <div class="metric"><span>统计口径（自然日）</span><strong class="mono">${escapeXml(String(coverage.capacityDays))} 天 (${escapeXml(formatDuration(coverage.capacityMinutes))})</strong></div>
    <div class="metric"><span>已有日记天数</span><strong class="mono">${escapeXml(String(payload.recordedDiaryDays))} / ${escapeXml(String(payload.daysInMonth))} 天</strong></div>
    <div class="metric"><span>本月已记时长</span><strong class="mono">${escapeXml(formatDuration(coverage.recordedMinutes))}</strong></div>
    <div class="metric"><span>日均实睡 / 总字数</span><strong class="mono">${escapeXml(formatDuration(sleepTracking.means.wearableSleepMin))} / ${escapeXml(mentalTracking.totals.bodyWordCount == null ? "--" : String(mentalTracking.totals.bodyWordCount))}</strong></div>
  </section>

  ${screenOverview}

  <section class="card">
    <h2>本月分类耗时</h2>
    <div class="donut-layout">
      <div class="svg-wrap">${donutSvg}</div>
      <div class="legend">${legendRows}</div>
    </div>
  </section>

  <section class="table-grid">
    <div class="card">
      <h2>月睡眠（3日汇总）</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th scope="col">日期</th><th scope="col">实睡</th><th scope="col">在床</th><th scope="col">差值</th></tr></thead>
          <tbody>
            ${sleepRows}
            <tr class="is-avg"><th scope="row">月总计</th><td class="mono">${escapeXml(formatDuration(sleepTracking.totals.wearableSleepMin))}</td><td class="mono">${escapeXml(formatDuration(sleepTracking.totals.inBedSleepMin))}</td><td class="mono">${escapeXml(formatDuration(sleepTracking.totals.sleepDiffMin))}</td></tr>
            <tr class="is-avg"><th scope="row">日均</th><td class="mono">${escapeXml(formatDuration(sleepTracking.means.wearableSleepMin))}</td><td class="mono">${escapeXml(formatDuration(sleepTracking.means.inBedSleepMin))}</td><td class="mono">${escapeXml(formatDuration(sleepTracking.means.sleepDiffMin))}</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>月精神状态与日记字数（3日汇总）</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th scope="col">日期</th><th scope="col">字数</th><th scope="col">状态</th></tr></thead>
          <tbody>
            ${mentalRows}
            <tr class="is-avg"><th scope="row">月总计</th><td class="mono">${escapeXml(mentalTracking.totals.bodyWordCount == null ? "--" : String(mentalTracking.totals.bodyWordCount))}</td><td class="muted">--</td></tr>
            <tr class="is-avg"><th scope="row">日均 / 高频</th><td class="mono">${escapeXml(mentalTracking.means.bodyWordCount == null ? "--" : String(mentalTracking.means.bodyWordCount))}</td><td class="mood-cell">${renderMoodPillsHtml(mentalTracking.means.moods)}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>

  <section class="card">
    <h2>本月全部事项耗时排行（共 ${escapeXml(String(allEvents.length))} 项）</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th scope="col">事项</th><th scope="col">分类</th><th scope="col" class="num">总时长</th><th scope="col" class="num">次数</th></tr></thead>
        <tbody>${eventRows}</tbody>
      </table>
    </div>
  </section>

  <section class="page">
    <h2>每日明细（共 ${escapeXml(String(payload.days.length))} 天，点击展开）</h2>
    ${daySections}
  </section>

  <footer class="footer-note">
    结构化原始数据已内嵌于本文件底部 <code>&lt;script id="journal-month-data" type="application/json"&gt;</code>（Schema v${EXPORT_SCHEMA_VERSION}），可直接供统计脚本或 Agent 解析。
  </footer>
</main>
<script id="journal-month-data" type="application/json">
${embeddedJson}
</script>
</body>
</html>
`;
}

module.exports = {
  EXPORT_SCHEMA_VERSION,
  MONTH_REPORT_FOLDER,
  formatLocalIsoTimestamp,
  serializeSafeJsonForHtml,
  readScreenLedger,
  buildMonthExportPayload,
  renderMonthReportHtml,
};
