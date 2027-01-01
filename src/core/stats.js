"use strict";

const {
  formatDuration,
  formatHHmm,
  dateKeyToDayIndex,
  extractMainTitle,
  extractSubTitle,
} = require("./parser.js");

const DEFAULT_CATEGORIES = [
  {
    id: "core",
    name: "工作学习",
    color: "#3B82B8",
    keywords: [
      "Agent",
      "电脑",
      "写论文",
      "外置知识库",
      "科研",
      "编程",
      "写作",
      "深度阅读",
      "复盘",
      "插件原型",
      "待办整理",
    ],
  },
  {
    id: "play",
    name: "专注娱乐",
    color: "#C4639A",
    keywords: ["游戏机", "玩游戏机", "游戏"],
  },
  {
    id: "diet",
    name: "饮食吃喝",
    color: "#C8A03C",
    keywords: [
      "吃早餐",
      "早饭",
      "午饭",
      "晚饭",
      "吃饭",
      "做饭",
      "加餐",
      "咖啡",
      "泡茶",
      "吃",
      "蛋白粉",
    ],
  },
  {
    id: "life",
    name: "生活起居",
    color: "#86BC60",
    keywords: ["洗澡", "洗漱", "起床", "喝药", "早上喝药", "剪指甲"],
  },
  {
    id: "sleep",
    name: "睡眠",
    color: "#5C6B9E",
    keywords: ["睡觉", "上床", "入睡", "就寝", "睡眠", "小睡", "午休", "午睡"],
  },
  {
    id: "browse",
    name: "碎片消遣",
    color: "#DC7A82",
    keywords: [
      "玩手机",
      "刷手机",
      "看视频",
      "聊QQ",
      "聊qq",
      "逛SNS",
      "逛sns",
      "听歌",
      "看剧",
      "发呆",
    ],
  },
  {
    id: "outdoor",
    name: "运动户外",
    color: "#46B5A4",
    keywords: [
      "户外",
      "散步",
      "晒太阳",
      "公园",
      "踏青",
      "旅行",
      "逛街",
      "运动",
      "锻炼",
      "拉伸",
      "跑步",
      "健身",
      "骑行",
      "游泳",
      "冥想",
    ],
  },
  {
    id: "social",
    name: "社交互动",
    color: "#E09145",
    keywords: [
      "社交",
      "聊天",
      "通话",
      "打电话",
      "语音",
      "视频通话",
      "见朋友",
      "约饭",
      "聚餐",
      "面基",
      "拜访",
      "陪伴",
    ],
  },
  {
    id: "faith",
    name: "宗教信仰",
    color: "#8E65B0",
    keywords: ["宗教", "信仰", "祷告", "读经", "灵修", "礼拜", "聚会", "念经", "禅修"],
  },
  {
    id: "chores",
    name: "日常杂务",
    color: "#786E65",
    keywords: ["到家", "出门", "通勤", "家务", "收拾", "打扫", "买菜", "拿快递"],
  },
];

const LEGACY_PLAY_KEYWORDS = new Set(["游戏机", "玩游戏机", "游戏"]);
const LEGACY_DIET_KEYWORDS = new Set([
  "吃早餐",
  "早饭",
  "午饭",
  "晚饭",
  "吃饭",
  "做饭",
  "加餐",
  "咖啡",
  "泡茶",
  "吃",
  "蛋白粉",
  "喝茶",
  "奶茶",
  "点心",
  "零食",
  "早餐",
  "午餐",
  "晚餐",
  "夜宵",
  "喝水",
]);

const DEFAULT_SOCIAL_KEYWORDS = [
  "社交",
  "聊天",
  "通话",
  "打电话",
  "语音",
  "视频通话",
  "见朋友",
  "约饭",
  "聚餐",
  "面基",
  "拜访",
  "陪伴",
];

function splitHierarchySegments(title) {
  const text = String(title || "").trim();
  if (!text) return [];
  const rawParts = text.split(/[:：]/);
  const first = rawParts[0].trim();
  if (!first) return [text];
  const segments = [first];
  for (let i = 1; i < rawParts.length; i++) {
    const part = rawParts[i].trim();
    if (part) segments.push(part);
  }
  return segments;
}

function normalizeHierarchyTitle(title) {
  const segments = splitHierarchySegments(title);
  if (!segments.length) return "";
  return segments.join(":");
}

function getHierarchyDepth(title) {
  return splitHierarchySegments(title).length;
}

function isSecondLevelSubItem(title) {
  return getHierarchyDepth(title) >= 3;
}

function extractParentHierarchyTitle(title) {
  const segments = splitHierarchySegments(title);
  if (segments.length <= 1) return "";
  return segments.slice(0, -1).join(":");
}

function mergeUniqueKeywords(listA, listB) {
  const seen = new Set();
  const merged = [];
  for (const kw of [...(listA || []), ...(listB || [])]) {
    if (!seen.has(kw)) {
      seen.add(kw);
      merged.push(kw);
    }
  }
  return merged;
}

function migrateLegacyCategories(categories) {
  if (!Array.isArray(categories) || categories.length === 0) return [];
  const hasPlay = categories.some(
    (c) => c.id === "play" || c.name === "专注娱乐" || c.name === "工作学习"
  );
  const hasDiet = categories.some(
    (c) => c.id === "diet" || c.name === "饮食吃喝" || c.name === "生活起居"
  );
  const stage1 = [];
  for (const cat of categories) {
    const keywords = Array.isArray(cat.keywords) ? [...cat.keywords] : [];
    if (!hasPlay && cat.id === "core" && cat.name === "专注投入") {
      const workKeywords = [];
      const playKeywords = [];
      for (const kw of keywords) {
        if (LEGACY_PLAY_KEYWORDS.has(kw)) {
          playKeywords.push(kw);
        } else {
          workKeywords.push(kw);
        }
      }
      stage1.push({
        ...cat,
        name: "工作学习",
        color: cat.color || "#3B82B8",
        keywords: workKeywords,
      });
      stage1.push({
        id: "play",
        name: "专注娱乐",
        color: "#C4639A",
        keywords: playKeywords,
      });
      continue;
    }
    if (!hasDiet && cat.id === "life" && cat.name === "饮食起居") {
      const dietKeywords = [];
      const lifeKeywords = [];
      for (const kw of keywords) {
        if (LEGACY_DIET_KEYWORDS.has(kw)) {
          dietKeywords.push(kw);
        } else {
          lifeKeywords.push(kw);
        }
      }
      stage1.push({
        id: "diet",
        name: "饮食吃喝",
        color: "#C8A03C",
        keywords: dietKeywords,
      });
      stage1.push({
        ...cat,
        name: "生活起居",
        color: cat.color || "#86BC60",
        keywords: lifeKeywords,
      });
      continue;
    }
    stage1.push({ ...cat, keywords });
  }

  // Stage 2: merge legacy `outdoor` ("户外活动") + `workout` ("运动锻炼") -> `outdoor` ("运动户外") and add `social` ("社交互动")
  const hasSocial = stage1.some((c) => c.id === "social" || c.name === "社交互动");
  const hasMergedOutdoor = stage1.some((c) => c.name === "运动户外");
  const outdoorIdx = stage1.findIndex((c) => c.id === "outdoor" && c.name === "户外活动");
  const workoutIdx = stage1.findIndex((c) => c.id === "workout" && c.name === "运动锻炼");
  if (hasSocial || hasMergedOutdoor || outdoorIdx === -1 || workoutIdx === -1) {
    return stage1;
  }

  const outdoorCat = stage1[outdoorIdx];
  const workoutCat = stage1[workoutIdx];
  const mergedOutdoorKeywords = mergeUniqueKeywords(outdoorCat.keywords, workoutCat.keywords);
  const usedKeywords = new Set(mergedOutdoorKeywords);
  for (let i = 0; i < stage1.length; i++) {
    if (i === outdoorIdx || i === workoutIdx) continue;
    for (const kw of stage1[i].keywords || []) usedKeywords.add(kw);
  }
  const socialKeywords = DEFAULT_SOCIAL_KEYWORDS.filter((kw) => !usedKeywords.has(kw));
  const mergedOutdoorCat = {
    ...outdoorCat,
    id: "outdoor",
    name: "运动户外",
    color: outdoorCat.color || "#46B5A4",
    keywords: mergedOutdoorKeywords,
  };
  const socialCat = {
    id: "social",
    name: "社交互动",
    color: workoutCat.color || "#E09145",
    keywords: socialKeywords,
  };

  const insertAt = Math.min(outdoorIdx, workoutIdx);
  const result = [];
  for (let i = 0; i < stage1.length; i++) {
    if (i === insertAt) {
      result.push(mergedOutdoorCat, socialCat);
      continue;
    }
    if (i === outdoorIdx || i === workoutIdx) continue;
    result.push(stage1[i]);
  }
  return result;
}

const CATEGORY_DICT_PATH = "屏幕时间/categories-dict.json";
const RE_HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function categoryTimestamp(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000 ? value : 0;
}

// Local settings tolerate old, partially populated rows. Never import a partial shared dictionary.
function normalizeCategories(rows, strict = false) {
  if (!Array.isArray(rows)) return [];
  const categories = [];
  for (const item of rows) {
    const id = typeof item?.id === "string" ? item.id.trim() : "";
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    const rawColor = typeof item?.color === "string" ? item.color.trim() : "";
    const words = item?.keywords;
    if (strict && (!id || !name || !RE_HEX_COLOR.test(rawColor) ||
        !Array.isArray(words) || words.some((kw) => typeof kw !== "string") ||
        categories.some((cat) => cat.id === id))) return [];
    if (!id || !name) continue;
    const color = RE_HEX_COLOR.test(rawColor)
      ? (id === "chores" && /^#b8b1a6$/i.test(rawColor) ? "#786E65" : rawColor)
      : DEFAULT_CATEGORIES.find((cat) => cat.id === id)?.color || "#8F8A82";
    const keywords = Array.isArray(words)
      ? words.filter((kw) => typeof kw === "string").map((kw) => kw.trim()).filter(Boolean)
      : [];
    categories.push({ id, name, color, keywords });
  }
  return migrateLegacyCategories(categories);
}

// null means absent. An unreadable, invalid or unsupported file must never be mistaken for absence.
function categoriesMatch(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((cat, index) => {
    const expected = right[index];
    return cat?.id === expected?.id &&
      cat?.name === expected?.name &&
      cat?.color === expected?.color &&
      Array.isArray(cat?.keywords) &&
      Array.isArray(expected?.keywords) &&
      cat.keywords.length === expected.keywords.length &&
      cat.keywords.every((keyword, keywordIndex) => keyword === expected.keywords[keywordIndex]);
  });
}

function planCategorySync(settings, text, now) {
  const local = categoryTimestamp(settings.categoriesUpdatedAtMs);
  const categories = settings.categories;
  const isUneditedDefault = local === 0 && categoriesMatch(categories, DEFAULT_CATEGORIES);
  if (text !== null) {
    let remote;
    try { remote = JSON.parse(String(text).replace(/^\uFEFF/, "")); } catch { return null; }
    if (remote?.schemaVersion !== 1 || categoryTimestamp(remote.updatedAtMs) !== remote.updatedAtMs) return null;
    const normalized = normalizeCategories(remote.categories, true);
    if (!normalized.length) return null;
    if (remote.updatedAtMs > local || (isUneditedDefault && !categoriesMatch(normalized, categories))) {
      return {
        action: "pull",
        categories: normalized,
        updatedAtMs: remote.updatedAtMs,
        text: JSON.stringify({
          schemaVersion: 1,
          updatedAt: new Date(remote.updatedAtMs).toISOString(),
          updatedAtMs: remote.updatedAtMs,
          categories: normalized,
        }),
      };
    }
    if (local === remote.updatedAtMs && (local > 0 || isUneditedDefault)) return null;
  }
  if (!categories.length) return null;
  // An untouched built-in dictionary is a seed. Keep its version at zero so a
  // late custom dictionary always wins, even when its edit timestamp is small.
  const updatedAtMs = local || (isUneditedDefault ? 0 : now);
  const payload = { schemaVersion: 1, updatedAt: new Date(updatedAtMs).toISOString(), updatedAtMs, categories };
  return { action: "push", updatedAtMs, text: JSON.stringify(payload, null, 2) + "\n" };
}

class CategoryDictionarySync {
  constructor(settings, io) {
    this.settings = settings;
    this.io = io;
    this.signature = JSON.stringify(settings.categories);
    this.editRevision = 0;
    this.pending = Promise.resolve();
  }

  // All data.json writes run in order. An edit during a read supersedes that read.
  save() {
    const signature = JSON.stringify(this.settings.categories);
    const changed = signature !== this.signature;
    if (changed) {
      this.signature = signature;
      this.editRevision++;
      // Two edits in the same millisecond still need distinct versions.
      this.settings.categoriesUpdatedAtMs = Math.max(Date.now(), categoryTimestamp(this.settings.categoriesUpdatedAtMs) + 1);
    }
    return this.enqueue(true, changed);
  }

  sync() {
    return this.enqueue(false, true);
  }

  enqueue(save, sync) {
    const revision = this.editRevision;
    const job = this.pending.then(async () => {
      if (save) await this.io.persist(this.settings);
      if (!sync || revision !== this.editRevision) return;
      try {
        await this.reconcile(this.settings.categoriesUpdatedAtMs);
      } catch (error) {
        console.warn("日记分类词典同步失败", error);
      }
    });
    this.pending = job.catch(() => {});
    return job;
  }

  async reconcile(version) {
    const { settings, io } = this;
    const text = await io.read();
    if (version !== settings.categoriesUpdatedAtMs) return;
    // Echoes from create/modify are queued behind the write and see an equal timestamp.
    const plan = planCategorySync(settings, text, Date.now());
    if (!plan) return;
    if (plan.action === "push") {
      const written = await io.write(plan.text, text);
      if (!written || version || version !== settings.categoriesUpdatedAtMs) return;
      // Only stamp a legacy dictionary after winning exclusive creation of the shared file.
      settings.categoriesUpdatedAtMs = plan.updatedAtMs;
      await io.persist(settings);
      return;
    }
    settings.categories = plan.categories;
    settings.categoriesUpdatedAtMs = plan.updatedAtMs;
    this.signature = JSON.stringify(settings.categories);
    await io.persist(settings);
    io.refresh();
  }
}

const UNCLASSIFIED_META = {
  id: "unclassified",
  name: "待归类",
  color: "#CBD5E1",
};

/**
 * Single source of truth for event classification (used by both stats & CM6 bold decoration).
 * Policy: inline `#category` tags are abolished; classification relies strictly on the
 * category dictionary (`main:sub1:sub2` exact -> `main:sub1` -> `main`) and nocturnal sleep rule.
 * Second-level sub-items (`depth >= 3`) require exact dictionary registration so they always
 * surface in the unclassified reminder card as a replacement for `#inline` categories.
 */
function classifyEventTitle(title, _inlineCategory, categories, isSleepInBed) {
  const cats = Array.isArray(categories) && categories.length ? categories : DEFAULT_CATEGORIES;
  const segments = splitHierarchySegments(title);
  const normTitle = segments.join(":");
  const depth = segments.length;
  const mainTitle = segments[0] || "";

  if (normTitle) {
    // 1. Exact full hierarchy match (supports 1/2/3-level dictionary entries)
    for (const c of cats) {
      if ((c.keywords || []).some((kw) => normalizeHierarchyTitle(kw) === normTitle)) {
        return {
          ...c,
          classified: true,
          source: "dictionary",
          matchScope: depth >= 3 ? "exact-sub2" : depth === 2 ? "exact-sub" : "exact",
        };
      }
    }

    // 2. Second-level sub-items (`A:B:C`) must be explicitly classified instead of silently inheriting.
    if (depth >= 3) {
      return {
        ...UNCLASSIFIED_META,
        classified: false,
        source: "unclassified",
        matchScope: "unclassified-sub2",
      };
    }

    // 3. Fallback to main title when 1st-level `主事项:子事项` is not independently classified
    if (depth === 2 && mainTitle) {
      for (const c of cats) {
        if ((c.keywords || []).some((kw) => normalizeHierarchyTitle(kw) === mainTitle)) {
          return {
            ...c,
            classified: true,
            source: "dictionary",
            matchScope: "main-fallback",
          };
        }
      }
    }
  }

  // 4. Nocturnal in-bed sleep fallback
  if (isSleepInBed) {
    const sleepCat = cats.find((c) => c.id === "sleep");
    if (sleepCat) return { ...sleepCat, classified: true, source: "sleep-rule", matchScope: "sleep" };
  }

  return { ...UNCLASSIFIED_META, classified: false, source: "unclassified", matchScope: "none" };
}

function findExactKeywordCategoryId(categories, title) {
  const cleanTitle = normalizeHierarchyTitle(title);
  if (!cleanTitle) return null;
  for (const c of categories || DEFAULT_CATEGORIES) {
    if ((c.keywords || []).some((kw) => normalizeHierarchyTitle(kw) === cleanTitle)) {
      return c.id;
    }
  }
  return null;
}

function addKeywordPermanently(categories, categoryId, title) {
  const cleanTitle = normalizeHierarchyTitle(title);
  if (!cleanTitle) return categories;
  return (categories || DEFAULT_CATEGORIES).map((c) => {
    const filtered = (c.keywords || []).filter((kw) => normalizeHierarchyTitle(kw) !== cleanTitle);
    if (c.id === categoryId) {
      return { ...c, keywords: [...filtered, cleanTitle] };
    }
    return { ...c, keywords: filtered };
  });
}

function removeKeywordPermanently(categories, title) {
  const cleanTitle = normalizeHierarchyTitle(title);
  if (!cleanTitle) return categories;
  return (categories || DEFAULT_CATEGORIES).map((c) => ({
    ...c,
    keywords: (c.keywords || []).filter((kw) => normalizeHierarchyTitle(kw) !== cleanTitle),
  }));
}

function enrichEventWithCategory(ev, categories) {
  const cat = classifyEventTitle(
    ev.title,
    ev.inlineCategory,
    categories,
    ev.isSleepInBed
  );
  return {
    ...ev,
    categoryId: cat.id,
    categoryName: cat.name,
    categoryColor: cat.color,
    classified: cat.classified,
    categorySource: cat.source,
  };
}

function enrichDaysWithCategories(days, categories) {
  return (days || []).map((day) => {
    const enrichedEvents = (day.events || []).map((ev) =>
      enrichEventWithCategory(ev, categories)
    );
    const enriched = {
      ...day,
      events: enrichedEvents,
    };
    if (Array.isArray(day.dayBarSegments)) {
      enriched.dayBarSegments = day.dayBarSegments.map((seg) =>
        enrichEventWithCategory(seg, categories)
      );
    }
    return enriched;
  });
}

function finalizeSubEvents(subMap) {
  if (!subMap || subMap.size === 0) return [];
  let hasNamedSub = false;
  for (const key of subMap.keys()) {
    if (key) {
      hasNamedSub = true;
      break;
    }
  }
  if (!hasNamedSub) return [];
  return Array.from(subMap.entries())
    .map(([key, item]) => ({
      title: key || "（无子事项）",
      isUntagged: !key,
      minutes: item.minutes,
      count: item.count,
    }))
    .sort(
      (a, b) =>
        b.minutes - a.minutes ||
        Number(a.isUntagged) - Number(b.isUntagged) ||
        b.count - a.count ||
        a.title.localeCompare(b.title, "zh-CN")
    );
}

// A minute item or normal companion can have several visible pieces after coverage splitting.
function countOccurrence(event, seen) {
  if (!(event.isMinutePart || (event.fromCompanion && !event.sourceTitle)) || !event.sourceEvent) return 1;
  if (seen.has(event.sourceEvent)) return 0;
  seen.add(event.sourceEvent);
  return 1;
}

function aggregateRange(enrichedDays, categories) {
  const cats = Array.isArray(categories) && categories.length ? categories : DEFAULT_CATEGORIES;
  const catMap = new Map();
  for (const c of cats) {
    catMap.set(c.id, {
      id: c.id,
      name: c.name,
      color: c.color,
      minutes: 0,
      count: 0,
    });
  }
  catMap.set(UNCLASSIFIED_META.id, {
    ...UNCLASSIFIED_META,
    minutes: 0,
    count: 0,
  });

  // A10: group topEvents by (mainTitle, categoryId) so sub-items roll up under their main item while explicit #tags never merge silently
  const byEventCat = new Map();
  // Deduplicate unclassified titles so one-click permanently classifies all instances of that title
  const unclassifiedByTitle = new Map();
  const planDeviations = [];
  const dailySeries = [];

  let totalMinutes = 0;
  let activeMinutes = 0;
  let wearableSum = 0;
  let wearableCount = 0;
  let inBedSum = 0;
  let inBedCount = 0;

  for (const day of enrichedDays) {
    const dayCatMins = {};
    let dayTotal = 0;
    const countedParts = new Set();
    const effectiveParts = new Set();
    for (const ev of day.events) {
      const occurrence = countOccurrence(ev, countedParts);
      const effectiveMin = ev.effectiveDurationMin ?? ev.durationMin;
      const bucket = catMap.get(ev.categoryId) || catMap.get(UNCLASSIFIED_META.id);
      bucket.minutes += effectiveMin;
      if (effectiveMin > 0 || !ev.isCompanion) {
        bucket.count += countOccurrence(ev, effectiveParts);
      }

      if (effectiveMin > 0) {
        dayCatMins[bucket.id] = (dayCatMins[bucket.id] || 0) + effectiveMin;
        dayTotal += effectiveMin;
        totalMinutes += effectiveMin;
        if (bucket.id !== "sleep") {
          activeMinutes += effectiveMin;
        }
      }

      const normEvTitle = normalizeHierarchyTitle(ev.title);
      const mainTitle = extractMainTitle(normEvTitle);
      const subTitle = extractSubTitle(normEvTitle);
      const evKey = mainTitle + "::" + ev.categoryId;
      const prevEv = byEventCat.get(evKey) || {
        title: mainTitle,
        categoryId: ev.categoryId,
        categoryName: ev.categoryName,
        categoryColor: ev.categoryColor,
        minutes: 0,
        count: 0,
        subMap: new Map(),
      };
      prevEv.minutes += ev.durationMin;
      prevEv.count += occurrence;
      const prevSub = prevEv.subMap.get(subTitle) || { minutes: 0, count: 0 };
      prevSub.minutes += ev.durationMin;
      prevSub.count += occurrence;
      prevEv.subMap.set(subTitle, prevSub);
      byEventCat.set(evKey, prevEv);

      if (!ev.classified) {
        const unclassifiedKey = isSecondLevelSubItem(normEvTitle) ? normEvTitle : mainTitle;
        const curU = unclassifiedByTitle.get(unclassifiedKey) || {
          title: unclassifiedKey,
          totalMinutes: 0,
          count: 0,
          latestDate: day.date,
        };
        curU.totalMinutes += ev.durationMin;
        curU.count += occurrence;
        curU.latestDate = day.date;
        unclassifiedByTitle.set(unclassifiedKey, curU);
      }

      if (ev.planStartDelta != null || ev.planEndDelta != null) {
        planDeviations.push({
          date: day.date,
          title: ev.title,
          startLabel: ev.startLabel,
          endLabel: ev.endLabel,
          planStartDelta: ev.planStartDelta,
          planEndDelta: ev.planEndDelta,
        });
      }
    }

    if (day.wearableSleepMin != null) {
      wearableSum += day.wearableSleepMin;
      wearableCount += 1;
    }
    if (day.inBedSleepMin != null) {
      inBedSum += day.inBedSleepMin;
      inBedCount += 1;
    }

    dailySeries.push({
      date: day.date,
      weekday: day.weekday,
      totalMinutes: dayTotal,
      byCategory: dayCatMins,
      nightSleepMin: day.nightSleepMin ?? null,
      napSleepMin: day.napSleepMin ?? null,
      wearableSleepMin: day.wearableSleepMin,
      inBedSleepMin: day.inBedSleepMin,
      sleepDiffMin: day.sleepDiffMin,
    });
  }

  const categorySummary = Array.from(catMap.values())
    .filter((c) => c.minutes > 0 || c.count > 0)
    .sort((a, b) => b.minutes - a.minutes)
    .map((c) => ({
      ...c,
      percent: totalMinutes > 0 ? Math.round((c.minutes / totalMinutes) * 1000) / 10 : 0,
    }));

  const allEvents = Array.from(byEventCat.values())
    .map(({ subMap, ...item }) => ({
      ...item,
      subEvents: finalizeSubEvents(subMap),
    }))
    .sort((a, b) => b.minutes - a.minutes || b.count - a.count || a.title.localeCompare(b.title, "zh-CN"));
  const topEvents = allEvents.slice(0, 15);

  const unclassifiedItems = Array.from(unclassifiedByTitle.values()).sort(
    (a, b) => b.totalMinutes - a.totalMinutes
  );

  return {
    dayCount: enrichedDays.length,
    totalMinutes,
    activeMinutes,
    categorySummary,
    allEvents,
    topEvents,
    unclassifiedItems,
    planDeviations,
    dailySeries,
    sleepSummary: {
      avgWearableMin: wearableCount > 0 ? Math.round(wearableSum / wearableCount) : null,
      avgInBedMin: inBedCount > 0 ? Math.round(inBedSum / inBedCount) : null,
      wearableCount,
      inBedCount,
    },
  };
}

const WEEKDAY_MON_FIRST = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

function escapeMdCell(value) {
  return String(value ?? "").replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function getWeekBounds(dateStr) {
  const idx = dateKeyToDayIndex(dateStr);
  if (idx == null) return null;
  const dt = new Date(idx * 86400000);
  const dow = dt.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  const formatByIdx = (dayIdx) => {
    const d = new Date(dayIdx * 86400000);
    return (
      `${d.getUTCFullYear()}-` +
      `${String(d.getUTCMonth() + 1).padStart(2, "0")}-` +
      `${String(d.getUTCDate()).padStart(2, "0")}`
    );
  };
  const startIdx = idx + offsetToMon;
  return {
    start: formatByIdx(startIdx),
    end: formatByIdx(startIdx + 6),
    dates: Array.from({ length: 7 }, (_, i) => formatByIdx(startIdx + i)),
  };
}

function buildWeeklySleepMarkdown(tracking) {
  const lines = ["| 日期 | 入睡 | 醒来 | 实睡 | 在床 | 差值 |", "| --- | --- | --- | --- | --- | --- |"];
  const clock = (value) => value == null ? "--" : formatHHmm(value);
  const append = (label, day) => lines.push("| " + [
    label, clock(day.bedTimeMin), clock(day.wakeTimeMin),
    formatDuration(day.wearableSleepMin), formatDuration(day.inBedSleepMin), formatDuration(day.sleepDiffMin),
  ].join(" | ") + " |");
  for (const day of tracking.days) append(day.date, day);
  append("日均", tracking.means);
  return lines.join("\n");
}

function buildWeeklyTrackingMarkdown(tracking, bounds) {
  const startDate = bounds?.start || tracking.days?.[0]?.date || "";
  const lines = [
    "---",
    `date: '${startDate}'`,
    "tags:",
    "- 周追踪",
    "---",
    "",
    "## 每周任务打卡",
    "",
    `| 任务 | 周期 | ${WEEKDAY_MON_FIRST.join(" | ")} | 完成率 |`,
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  if (!tracking.rows.length) {
    lines.push("| 本周暂无周期待办 | -- | -- | -- | -- | -- | -- | -- | -- | -- |");
  } else {
    for (const task of tracking.rows) {
      const cells = task.cells.map(({ state, done, total }) => {
        const mark = state === "done" ? "✓" : state === "missed" ? "✗" : state === "today" ? "○" : "·";
        return total > 1 ? `${mark} (${done}/${total})` : mark;
      });
      lines.push(
        "| " +
          [escapeMdCell(task.title), escapeMdCell(task.label || "--"), ...cells, `${task.rate}%`].join(" | ") +
          " |"
      );
    }
  }

  lines.push("", "## 周睡眠", "", buildWeeklySleepMarkdown(tracking));

  lines.push(
    "",
    "## 周精神状态与日记字数",
    "",
    "| 日期 | 字数 | 状态 |",
    "| --- | --- | --- |"
  );
  tracking.days.forEach((day, index) => {
    const label = `${day.date} ${WEEKDAY_MON_FIRST[index] || ""}`.trim();
    const words = day.bodyWordCount == null ? "--" : String(day.bodyWordCount);
    const mood = day.mood ? escapeMdCell(day.mood) : "--";
    lines.push(`| ${label} | ${words} | ${mood} |`);
  });
  const avgWords = tracking.means.bodyWordCount == null ? "--" : String(tracking.means.bodyWordCount);
  const avgMoods = tracking.means.moods.length ? tracking.means.moods.map(escapeMdCell).join(" / ") : "--";
  lines.push(`| 日均 / 高频 | ${avgWords} | ${avgMoods} |`, "");
  return lines.join("\n");
}

function buildMonthIndexMarkdown({ month, monthDays, categories, todayStr }) {
  const totalDays = daysInMonth(month);
  const startDate = `${month}-01`;
  const endDate = `${month}-${String(totalDays).padStart(2, "0")}`;
  const elapsedDays = countElapsedNaturalDays(startDate, endDate, todayStr);
  const coverageDays = todayStr
    ? (monthDays || []).filter((day) => day.date <= todayStr)
    : (monthDays || []);
  const coverage = buildCoverageDonut(coverageDays, elapsedDays);
  const agg = aggregateRange(monthDays || [], categories);
  const tracking = buildMonthTracking(month, monthDays || []);

  const lines = [
    "---",
    `date: '${startDate}'`,
    "tags:",
    "- 月索引",
    "---",
    "",
  ];
  for (let d = 1; d <= totalDays; d++) {
    lines.push(`${String(d).padStart(2, "0")} `);
  }
  lines.push(
    "",
    "---",
    "",
    `## ${month} 月度统计`,
    "",
    `- 统计口径：${coverage.capacityDays} 天（${formatDuration(coverage.capacityMinutes)}） · 已有日记 ${(monthDays || []).length} / ${totalDays} 天 · 本月已记 ${formatDuration(coverage.recordedMinutes)}`,
    "",
    "### 本月分类耗时",
    "",
    "| 分类 | 时长 | 占比 |",
    "| --- | --- | --- |"
  );
  if (!coverage.categorySummary.length) {
    lines.push("| 暂无数据 | -- | -- |");
  } else {
    for (const c of coverage.categorySummary) {
      lines.push(`| ${escapeMdCell(c.name)} | ${formatDuration(c.minutes)} | ${c.percent}% |`);
    }
  }

  lines.push(
    "",
    "### 本月事项耗时排行",
    "",
    "| 事项 | 分类 | 时长 | 次数 |",
    "| --- | --- | --- | --- |"
  );
  if (!agg.topEvents.length) {
    lines.push("| 暂无记录 | -- | -- | -- |");
  } else {
    for (const ev of agg.topEvents) {
      lines.push(
        `| ${escapeMdCell(ev.title)} | ${escapeMdCell(ev.categoryName)} | ${formatDuration(ev.minutes)} | ${ev.count}次 |`
      );
    }
  }

  lines.push(
    "",
    "### 月睡眠（3日汇总）",
    "",
    "| 日期 | 实睡 | 在床 | 差值 |",
    "| --- | --- | --- | --- |"
  );
  for (const g of tracking.groups) {
    lines.push(
      `| ${g.label} | ${formatDuration(g.wearableSleepMin)} | ${formatDuration(g.inBedSleepMin)} | ${formatDuration(g.sleepDiffMin)} |`
    );
  }
  lines.push(
    `| 月总计 | ${formatDuration(tracking.totals.wearableSleepMin)} | ${formatDuration(tracking.totals.inBedSleepMin)} | ${formatDuration(tracking.totals.sleepDiffMin)} |`,
    `| 日均 | ${formatDuration(tracking.means.wearableSleepMin)} | ${formatDuration(tracking.means.inBedSleepMin)} | ${formatDuration(tracking.means.sleepDiffMin)} |`
  );

  lines.push(
    "",
    "### 月精神状态与日记字数（3日汇总）",
    "",
    "| 日期 | 字数 | 状态 |",
    "| --- | --- | --- |"
  );
  for (const g of tracking.groups) {
    const words = g.bodyWordCount == null ? "--" : String(g.bodyWordCount);
    const moods = g.moods.length
      ? g.dailyMoods.map((item) => (item.mood ? escapeMdCell(item.mood) : "--")).join(" ")
      : "--";
    lines.push(`| ${g.label} | ${words} | ${moods} |`);
  }
  lines.push(
    `| 月总计 | ${tracking.totals.bodyWordCount == null ? "--" : String(tracking.totals.bodyWordCount)} | -- |`,
    `| 日均 / 高频 | ${tracking.means.bodyWordCount == null ? "--" : String(tracking.means.bodyWordCount)} | ${tracking.means.moods.length ? tracking.means.moods.map(escapeMdCell).join(" / ") : "--"} |`,
    ""
  );
  return lines.join("\n");
}

const MOOD_COLORS = Object.freeze({
  平稳: "sage",
  疲乏: "sand",
  困倦: "lavender",
  抑郁: "slate",
  亢奋: "apricot",
  波动: "mauve",
  躁狂: "rose",
  和谐: "teal",
  愉悦: "mint",
  激情: "peach",
});

function average(values) {
  const known = values.filter((value) => Number.isFinite(value));
  return known.length ? Math.round(known.reduce((sum, value) => sum + value, 0) / known.length) : null;
}

function averageClock(values, boundary) {
  const mean = average(values.map((value) =>
    value == null ? null : value < boundary ? value + 1440 : value
  ));
  return mean == null ? null : mean % 1440;
}

function buildWeekTracking(week, today) {
  const taskRows = new Map();
  const moods = new Map();
  week.forEach((day, index) => {
    for (const task of day.tasks || []) {
      if (!task.name || (task.kind !== "daily" && task.kind !== "interval")) continue;
      if (task.kind === "interval" && task.inactive && task.status !== "x") continue;
      const key = JSON.stringify([task.kind, task.name, task.period]);
      if (!taskRows.has(key)) {
        taskRows.set(key, {
          title: task.title,
          label: task.kind === "interval" ? `每${task.period}天` : task.tag,
          days: Array.from({ length: 7 }, () => ({ total: 0, done: 0 })),
        });
      }
      const cell = taskRows.get(key).days[index];
      cell.total++;
      if (task.status === "x") cell.done++;
      if (task.status === " ") cell.open = true;
    }
    if (day.mood) moods.set(day.mood, (moods.get(day.mood) ?? 0) + 1);
  });

  const rows = [...taskRows.values()].map((task) => {
    const cells = task.days.map(({ total, done, open }, index) => {
      if (!total) return { state: "none", done, total };
      if (done === total) return { state: "done", done, total };
      return { state: week[index].date >= today && open ? "today" : "missed", done, total };
    });
    const scheduled = cells.filter((cell) => cell.total).length;
    const completed = cells.filter((cell) => cell.state === "done").length;
    return { ...task, cells, rate: Math.round(completed * 100 / scheduled) };
  });
  const frequency = Math.max(0, ...moods.values());
  return {
    rows,
    days: week,
    means: {
      bedTimeMin: averageClock(week.map((day) => day.bedTimeMin), 12 * 60),
      wakeTimeMin: averageClock(week.map((day) => day.wakeTimeMin), 18 * 60),
      wearableSleepMin: average(week.map((day) => day.wearableSleepMin)),
      inBedSleepMin: average(week.map((day) => day.inBedSleepMin)),
      sleepDiffMin: average(week.map((day) => day.sleepDiffMin)),
      bodyWordCount: average(week.map((day) => day.bodyWordCount)),
      moods: [...moods].filter(([, count]) => count === frequency).map(([mood]) => mood),
    },
  };
}

function sumKnown(values) {
  const known = values.filter((value) => Number.isFinite(value));
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

function daysInMonth(monthPrefix) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(monthPrefix || "").trim());
  if (!m) return 0;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return 0;
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function countElapsedNaturalDays(startDate, endDate, todayStr) {
  const startIdx = dateKeyToDayIndex(startDate);
  const endIdx = dateKeyToDayIndex(endDate);
  if (startIdx == null || endIdx == null || endIdx < startIdx) return 0;
  const todayIdx = todayStr ? dateKeyToDayIndex(todayStr) : null;
  if (todayIdx != null && todayIdx < startIdx) return 0;
  const effectiveEnd = todayIdx != null ? Math.min(endIdx, todayIdx) : endIdx;
  return Math.max(0, effectiveEnd - startIdx + 1);
}

function buildMonthTracking(monthPrefix, monthDays) {
  const totalDays = daysInMonth(monthPrefix);
  const mm = String(monthPrefix || "").slice(5, 7);
  const dayByDate = new Map((monthDays || []).map((day) => [day.date, day]));
  const fullDays = [];
  const moods = new Map();

  for (let d = 1; d <= totalDays; d++) {
    const dd = String(d).padStart(2, "0");
    const date = `${monthPrefix}-${dd}`;
    const existing = dayByDate.get(date);
    const day = existing || {
      date,
      weekday: "",
      events: [],
      warnings: [],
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
    };
    fullDays.push(day);
    if (day.mood) moods.set(day.mood, (moods.get(day.mood) ?? 0) + 1);
  }

  const groups = [];
  for (let startDay = 1; startDay <= totalDays; startDay += 3) {
    const endDay = Math.min(totalDays, startDay + 2);
    const slice = fullDays.slice(startDay - 1, endDay);
    const dd1 = String(startDay).padStart(2, "0");
    const dd2 = String(endDay).padStart(2, "0");
    const label = startDay === endDay ? `${mm}-${dd1}` : `${mm}-${dd1}~${dd2}`;
    groups.push({
      label,
      startDate: `${monthPrefix}-${dd1}`,
      endDate: `${monthPrefix}-${dd2}`,
      dayCount: slice.length,
      days: slice,
      wearableSleepMin: sumKnown(slice.map((day) => day.wearableSleepMin)),
      inBedSleepMin: sumKnown(slice.map((day) => day.inBedSleepMin)),
      sleepDiffMin: sumKnown(slice.map((day) => day.sleepDiffMin)),
      nightSleepMin: sumKnown(slice.map((day) => day.nightSleepMin)),
      napSleepMin: sumKnown(slice.map((day) => day.napSleepMin)),
      bodyWordCount: sumKnown(slice.map((day) => day.bodyWordCount)),
      moods: slice.map((day) => String(day.mood || "").trim()).filter(Boolean),
      dailyMoods: slice.map((day) => ({ date: day.date, mood: String(day.mood || "").trim() })),
    });
  }

  const frequency = Math.max(0, ...moods.values());
  return {
    month: monthPrefix,
    daysInMonth: totalDays,
    days: fullDays,
    groups,
    totals: {
      recordedDays: (monthDays || []).length,
      wearableSleepMin: sumKnown(fullDays.map((day) => day.wearableSleepMin)),
      inBedSleepMin: sumKnown(fullDays.map((day) => day.inBedSleepMin)),
      sleepDiffMin: sumKnown(fullDays.map((day) => day.sleepDiffMin)),
      nightSleepMin: sumKnown(fullDays.map((day) => day.nightSleepMin)),
      napSleepMin: sumKnown(fullDays.map((day) => day.napSleepMin)),
      bodyWordCount: sumKnown(fullDays.map((day) => day.bodyWordCount)),
    },
    means: {
      wearableSleepMin: average(fullDays.map((day) => day.wearableSleepMin)),
      inBedSleepMin: average(fullDays.map((day) => day.inBedSleepMin)),
      sleepDiffMin: average(fullDays.map((day) => day.sleepDiffMin)),
      nightSleepMin: average(fullDays.map((day) => day.nightSleepMin)),
      napSleepMin: average(fullDays.map((day) => day.napSleepMin)),
      bodyWordCount: average(fullDays.map((day) => day.bodyWordCount)),
      moods: [...moods].filter(([, count]) => count === frequency).map(([mood]) => mood),
    },
  };
}

function buildCoverageDonut(days, totalDays = null) {
  const categories = new Map();
  const recordedDates = new Set();
  let recordedMinutes = 0;
  for (const day of days) {
    if (recordedDates.has(day.date)) continue;
    recordedDates.add(day.date);
    const segments = [...(day.dayBarSegments ?? day.events ?? [])]
      .sort((a, b) => a.startMinOfDay - b.startMinOfDay);
    let recordedUntil = 0;
    for (const segment of segments) {
      const start = Math.max(recordedUntil, segment.startMinOfDay);
      const end = Math.min(1440, segment.endMinOfDay);
      if (!(end > start)) continue;
      recordedUntil = end;
      const bucket = categories.get(segment.categoryId) ?? {
        id: segment.categoryId,
        name: segment.categoryName,
        color: segment.categoryColor,
        minutes: 0,
      };
      bucket.minutes += end - start;
      recordedMinutes += end - start;
      categories.set(bucket.id, bucket);
    }
  }
  const capacityDays = totalDays == null
    ? recordedDates.size
    : Math.max(0, Math.floor(Number(totalDays) || 0));
  const capacity = capacityDays * 1440;
  const slices = [...categories.values()].sort((a, b) => b.minutes - a.minutes);
  if (capacity > recordedMinutes) {
    slices.push({ id: "unrecorded", name: "未记录", color: "#A4A5A9", minutes: capacity - recordedMinutes });
  }
  return {
    recordedMinutes,
    capacityMinutes: capacity,
    capacityDays,
    categorySummary: capacity > 0
      ? slices.map((slice) => ({
          ...slice,
          percent: Math.round(slice.minutes / capacity * 1000) / 10,
        }))
      : [],
  };
}

function buildCategoryBreakdown(days) {
  const byCategory = new Map();
  const recordedDates = new Set();
  for (const day of days || []) {
    if (recordedDates.has(day.date)) continue;
    recordedDates.add(day.date);
    const segments = [...(day.dayBarSegments ?? day.events ?? [])]
      .sort((a, b) => a.startMinOfDay - b.startMinOfDay);
    let recordedUntil = 0;
    const countedParts = new Set();
    for (const segment of segments) {
      const start = Math.max(recordedUntil, segment.startMinOfDay);
      const end = Math.min(1440, segment.endMinOfDay);
      if (!(end > start)) continue;
      recordedUntil = end;
      const dur = end - start;
      let mainMap = byCategory.get(segment.categoryId);
      if (!mainMap) {
        mainMap = new Map();
        byCategory.set(segment.categoryId, mainMap);
      }
      const normSegTitle = normalizeHierarchyTitle(segment.title);
      const mainTitle = extractMainTitle(normSegTitle);
      const subTitle = extractSubTitle(normSegTitle);
      let mainEntry = mainMap.get(mainTitle);
      if (!mainEntry) {
        mainEntry = { title: mainTitle, minutes: 0, count: 0, subMap: new Map() };
        mainMap.set(mainTitle, mainEntry);
      }
      mainEntry.minutes += dur;
      const occurrence = countOccurrence(segment, countedParts);
      mainEntry.count += occurrence;
      const prevSub = mainEntry.subMap.get(subTitle) || { minutes: 0, count: 0 };
      prevSub.minutes += dur;
      prevSub.count += occurrence;
      mainEntry.subMap.set(subTitle, prevSub);
    }
  }
  const result = new Map();
  for (const [catId, mainMap] of byCategory.entries()) {
    const items = Array.from(mainMap.values())
      .map(({ subMap, ...item }) => ({
        ...item,
        subEvents: finalizeSubEvents(subMap),
      }))
      .sort((a, b) => b.minutes - a.minutes || b.count - a.count || a.title.localeCompare(b.title, "zh-CN"));
    result.set(catId, items);
  }
  return result;
}

module.exports = {
  DEFAULT_CATEGORIES,
  UNCLASSIFIED_META,
  migrateLegacyCategories,
  CATEGORY_DICT_PATH,
  categoryTimestamp,
  normalizeCategories,
  planCategorySync,
  CategoryDictionarySync,
  splitHierarchySegments,
  normalizeHierarchyTitle,
  getHierarchyDepth,
  isSecondLevelSubItem,
  extractParentHierarchyTitle,
  classifyEventTitle,
  findExactKeywordCategoryId,
  addKeywordPermanently,
  removeKeywordPermanently,
  enrichDaysWithCategories,
  aggregateRange,
  getWeekBounds,
  buildWeeklySleepMarkdown,
  buildWeeklyTrackingMarkdown,
  buildMonthIndexMarkdown,
  MOOD_COLORS,
  daysInMonth,
  countElapsedNaturalDays,
  buildWeekTracking,
  buildMonthTracking,
  buildCoverageDonut,
  buildCategoryBreakdown,
};
