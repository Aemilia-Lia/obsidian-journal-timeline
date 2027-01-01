"use strict";

const {
  dateKeyToDayIndex,
  dayIndexToDateKey,
  formatDateKey,
  formatEventDisplayTitle,
} = require("./parser.js");
const { buildCoverageDonut } = require("./stats.js");

const WEEKDAY_SUN_FIRST = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const WEEKDAY_MON_FIRST = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

function normalizeWeekday(rawWeekday, dateStr) {
  const s = String(rawWeekday || "").trim();
  if (s) {
    const norm = s.replace(/^星期/, "周").replace(/^周天$/, "周日");
    if (WEEKDAY_MON_FIRST.includes(norm)) return norm;
  }
  const idx = dateKeyToDayIndex(dateStr);
  if (idx == null) return "";
  const dow = new Date(idx * 86400000).getUTCDay();
  return WEEKDAY_SUN_FIRST[dow] || "";
}

function getPresetDateRange(preset, todayStr) {
  const today = todayStr && dateKeyToDayIndex(todayStr) != null ? todayStr : formatDateKey(new Date());
  const todayIdx = dateKeyToDayIndex(today);
  if (preset === "all") return { startDate: "", endDate: "" };
  if (preset === "7d") {
    return { startDate: dayIndexToDateKey(todayIdx - 6), endDate: today };
  }
  if (preset === "30d") {
    return { startDate: dayIndexToDateKey(todayIdx - 29), endDate: today };
  }
  if (preset === "month") {
    return { startDate: today.slice(0, 7) + "-01", endDate: today };
  }
  // Default: "year" (past 365 days up to today)
  return { startDate: dayIndexToDateKey(todayIdx - 364), endDate: today };
}

function compileMatcher(rawPattern, useRegex, fieldLabel = "搜索表达式") {
  const trimmed = String(rawPattern || "").trim();
  if (!trimmed) {
    return { active: false, regex: null, needle: "", error: null, match: () => true };
  }
  if (useRegex) {
    try {
      const regex = new RegExp(trimmed, "i");
      return {
        active: true,
        regex,
        needle: "",
        error: null,
        match: (text) => regex.test(String(text || "")),
      };
    } catch (err) {
      return {
        active: true,
        regex: null,
        needle: "",
        error: `${fieldLabel}正则无效：${err?.message || String(err)}`,
        match: () => false,
      };
    }
  }
  const needle = trimmed.toLowerCase();
  return {
    active: true,
    regex: null,
    needle,
    error: null,
    match: (text) => String(text || "").toLowerCase().includes(needle),
  };
}

function collectSearchFacetOptions(allDays) {
  const weatherCounts = new Map();
  const tagCounts = new Map();
  for (const day of allDays || []) {
    const w = String(day.weather || "").trim();
    if (w) weatherCounts.set(w, (weatherCounts.get(w) || 0) + 1);
    for (const tag of day.tags || []) {
      const clean = String(tag || "").trim();
      if (clean) tagCounts.set(clean, (tagCounts.get(clean) || 0) + 1);
    }
  }
  const topList = (map, limit = 12) =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([value, count]) => ({ value, count }));
  return {
    weathers: topList(weatherCounts, 12),
    tags: topList(tagCounts, 16),
  };
}

function averageKnown(values) {
  const known = values.filter((v) => Number.isFinite(v));
  return known.length ? Math.round(known.reduce((s, v) => s + v, 0) / known.length) : null;
}

function matchEvents(events, matcher) {
  // Match expanded detail events directly; only fall back to sourceTitle when
  // a dual-child event matched its slash spelling without matching a single half.
  const hasDirectHit = new Set();
  for (const ev of events || []) {
    if (matcher.match(ev.title) || matcher.match(formatEventDisplayTitle(ev))) {
      hasDirectHit.add(ev.sourceEvent || ev);
    }
  }
  return (events || []).filter((ev) => {
    if (matcher.match(ev.title) || matcher.match(formatEventDisplayTitle(ev))) return true;
    const source = ev.sourceEvent || ev;
    return !hasDirectHit.has(source) && Boolean(ev.sourceTitle && matcher.match(ev.sourceTitle));
  });
}

function searchDiaries(allDays, criteria = {}) {
  const useRegex = Boolean(criteria.useRegex);
  const startDate = String(criteria.startDate || "").trim();
  const endDate = String(criteria.endDate || "").trim();
  const queryRaw = String(criteria.query || "").trim();
  const weatherRaw = String(criteria.weather || "").trim();
  const rawTagInput = String(criteria.tag || "").trim();
  const tagRaw = !useRegex ? rawTagInput.replace(/^#+/, "") : rawTagInput;

  const scopes = {
    events: criteria.scopes?.events !== false,
    tasks: Boolean(criteria.scopes?.tasks),
    body: Boolean(criteria.scopes?.body),
  };
  if (!scopes.events && !scopes.tasks && !scopes.body) {
    scopes.events = true;
  }

  const queryMatcher = compileMatcher(queryRaw, useRegex, "关键词");
  if (queryMatcher.error) {
    return { error: queryMatcher.error, results: [], inRangeDayCount: 0, eventStats: null, diaryStats: null };
  }
  const weatherMatcher = compileMatcher(weatherRaw, useRegex, "天气");
  if (weatherMatcher.error) {
    return { error: weatherMatcher.error, results: [], inRangeDayCount: 0, eventStats: null, diaryStats: null };
  }
  const tagMatcher = compileMatcher(tagRaw, useRegex, "标签");
  if (tagMatcher.error) {
    return { error: tagMatcher.error, results: [], inRangeDayCount: 0, eventStats: null, diaryStats: null };
  }

  const weekdaySet = new Set(
    (Array.isArray(criteria.weekdays) ? criteria.weekdays : [])
      .map((w) => normalizeWeekday(w, ""))
      .filter(Boolean)
  );
  const moodSet = new Set(
    (Array.isArray(criteria.moods) ? criteria.moods : [])
      .map((m) => String(m || "").trim())
      .filter(Boolean)
  );

  const inRangeDays = (allDays || []).filter((day) => {
    if (!day || !day.date) return false;
    if (startDate && day.date < startDate) return false;
    if (endDate && day.date > endDate) return false;
    return true;
  });

  const results = [];
  const matchedDays = [];
  let totalMatchedEventCount = 0;
  let totalMatchedEventMinutes = 0;
  let totalMatchedEffectiveMinutes = 0;
  let totalMatchedCompanionMinutes = 0;
  let maxSingleEventMinutes = 0;
  let matchedEventDayCount = 0;
  const monthlyMap = new Map();

  for (const day of inRangeDays) {
    const weekday = normalizeWeekday(day.weekday, day.date);
    if (weekdaySet.size > 0 && !weekdaySet.has(weekday)) continue;
    const mood = String(day.mood || "").trim();
    if (moodSet.size > 0 && !moodSet.has(mood)) continue;
    const weather = String(day.weather || "").trim();
    if (weatherMatcher.active && !weatherMatcher.match(weather)) continue;
    const dayTags = Array.isArray(day.tags) ? day.tags : [];
    const matchedTags = tagMatcher.active
      ? dayTags.filter((t) => tagMatcher.match(t) || tagMatcher.match("#" + t))
      : [];
    if (tagMatcher.active && matchedTags.length === 0) continue;

    let matchedEvents = [];
    let matchedTasks = [];
    let matchedBodyLines = [];
    if (queryMatcher.active) {
      if (scopes.events) {
        matchedEvents = matchEvents(day.events || [], queryMatcher);
      }
      if (scopes.tasks) {
        matchedTasks = (day.tasks || []).filter(
          (task) =>
            queryMatcher.match(task.title) ||
            (task.tag && queryMatcher.match(task.tag))
        );
      }
      if (scopes.body) {
        matchedBodyLines = (day.bodyLines || []).filter((line) => queryMatcher.match(line));
      }
      if (!matchedEvents.length && !matchedTasks.length && !matchedBodyLines.length) continue;
    }

    let dayMatchedEventMinutes = 0;
    let dayMatchedEffectiveMinutes = 0;
    let dayMatchedCompanionMinutes = 0;
    // Coverage slices of one companion are one hit. Legacy dual halves
    // still count individually, as do repeated equal names in a minute group.
    const occurrences = new Map();
    for (const ev of matchedEvents) {
      const owner = ev.fromCompanion && !ev.sourceTitle ? ev.sourceEvent : ev;
      const dur = ev.durationMin || 0;
      const eff =
        typeof ev.effectiveDurationMin === "number"
          ? ev.effectiveDurationMin
          : ev.isCompanion
            ? 0
            : dur;
      const comp = Math.max(0, dur - eff);
      occurrences.set(owner, (occurrences.get(owner) || 0) + dur);
      dayMatchedEventMinutes += dur;
      dayMatchedEffectiveMinutes += eff;
      dayMatchedCompanionMinutes += comp;
    }
    if (matchedEvents.length > 0) {
      matchedEventDayCount += 1;
      totalMatchedEventCount += occurrences.size;
      totalMatchedEventMinutes += dayMatchedEventMinutes;
      totalMatchedEffectiveMinutes += dayMatchedEffectiveMinutes;
      totalMatchedCompanionMinutes += dayMatchedCompanionMinutes;
      for (const minutes of occurrences.values()) {
        maxSingleEventMinutes = Math.max(maxSingleEventMinutes, minutes);
      }
      const ym = day.date.slice(0, 7);
      const bucket = monthlyMap.get(ym) || {
        month: ym,
        count: 0,
        minutes: 0,
        effectiveMinutes: 0,
        companionMinutes: 0,
        days: 0,
      };
      bucket.count += occurrences.size;
      bucket.minutes += dayMatchedEventMinutes;
      bucket.effectiveMinutes += dayMatchedEffectiveMinutes;
      bucket.companionMinutes += dayMatchedCompanionMinutes;
      bucket.days += 1;
      monthlyMap.set(ym, bucket);
    }

    matchedDays.push(day);
    results.push({
      day,
      date: day.date,
      path: day.path,
      weekday,
      weather,
      mood,
      tags: dayTags,
      matchedTags,
      matchedEvents,
      matchedEventCount: occurrences.size,
      matchedEventMinutes: dayMatchedEventMinutes,
      matchedEffectiveMinutes: dayMatchedEffectiveMinutes,
      matchedCompanionMinutes: dayMatchedCompanionMinutes,
      matchedTasks,
      matchedBodyLines,
    });
  }

  results.sort((a, b) => b.date.localeCompare(a.date));

  const inRangeDayCount = inRangeDays.length;
  const matchedDayCount = results.length;
  const dayRatio =
    inRangeDayCount > 0 ? Math.round((matchedDayCount / inRangeDayCount) * 1000) / 10 : 0;

  const eventStats =
    queryMatcher.active && scopes.events
      ? {
          matchedDayCount: matchedEventDayCount,
          inRangeDayCount,
          dayRatio:
            inRangeDayCount > 0
              ? Math.round((matchedEventDayCount / inRangeDayCount) * 1000) / 10
              : 0,
          totalCount: totalMatchedEventCount,
          totalMinutes: totalMatchedEventMinutes,
          totalEffectiveMinutes: totalMatchedEffectiveMinutes,
          totalCompanionMinutes: totalMatchedCompanionMinutes,
          avgPerOccurrenceMin:
            totalMatchedEventCount > 0
              ? Math.round(totalMatchedEventMinutes / totalMatchedEventCount)
              : null,
          avgPerMatchedDayMin:
            matchedEventDayCount > 0
              ? Math.round(totalMatchedEventMinutes / matchedEventDayCount)
              : null,
          maxSingleMin: totalMatchedEventCount > 0 ? maxSingleEventMinutes : null,
          monthlyDist: [...monthlyMap.values()].sort((a, b) => a.month.localeCompare(b.month)),
        }
      : null;

  const diaryStats = {
    matchedDayCount,
    inRangeDayCount,
    dayRatio,
    avgWearableSleepMin: averageKnown(matchedDays.map((d) => d.wearableSleepMin)),
    avgInBedSleepMin: averageKnown(matchedDays.map((d) => d.inBedSleepMin)),
    avgBodyWordCount: averageKnown(matchedDays.map((d) => d.bodyWordCount)),
    coverage: matchedDays.length > 0 ? buildCoverageDonut(matchedDays, matchedDays.length) : null,
  };

  return {
    error: null,
    inRangeDayCount,
    queryMatcher,
    results,
    eventStats,
    diaryStats,
  };
}

module.exports = {
  WEEKDAY_MON_FIRST,
  normalizeWeekday,
  getPresetDateRange,
  compileMatcher,
  collectSearchFacetOptions,
  searchDiaries,
};
