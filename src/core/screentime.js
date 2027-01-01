"use strict";

const {
  formatHHmm,
  dateKeyToDayIndex,
  dayIndexToDateKey,
  extractMainTitle,
} = require("./parser.js");
const { classifyEventTitle, normalizeHierarchyTitle, splitHierarchySegments } = require("./stats.js");

const MIN_OVERRIDE_DURATION_SEC = 60;
const RE_LEDGER_PATH = /^屏幕时间\/(\d{4}-\d{2})\/(\d{4}-\d{2}-\d{2})\.(pc|mobile)\.json$/;
const KNOWN_BROWSER_PROCESSES = new Set([
  "chrome",
  "msedge",
  "edge",
  "firefox",
  "brave",
  "arc",
  "opera",
  "vivaldi",
  "360chrome",
  "360se",
  "qqbrowser",
  "quark",
  "waterfox",
  "librewolf",
  "floorp",
  "zen",
]);

function normalizeProcessId(processId) {
  let s = String(processId || "").trim().toLowerCase();
  if (!s) return "";
  const slash = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  if (slash >= 0) s = s.slice(slash + 1);
  if (s.endsWith(".exe")) s = s.slice(0, -4);
  return s.trim();
}

function isKnownBrowserProcess(processId) {
  return KNOWN_BROWSER_PROCESSES.has(normalizeProcessId(processId));
}

function extractBindingRules(bindings, device) {
  if (!bindings || typeof bindings !== "object") return [];
  if (device !== "pc" && device !== "mobile") return [];
  const key = device + "Rules";
  const split = bindings[device];
  if (Array.isArray(split)) return split;
  // A present device document is authoritative, even when malformed.
  if (split != null) {
    if (Array.isArray(split[key])) return split[key];
    return Array.isArray(split.rules) ? split.rules : [];
  }
  if (Array.isArray(bindings[key])) return bindings[key];
  return Array.isArray(bindings.legacy?.[key]) ? bindings.legacy[key] : [];
}

// Only bindings have a depth limit. Leave manual titles and dictionary entries alone.
function readBindableItem(value) {
  if (typeof value !== "string" || /^\s*[:：]/.test(value)) return "";
  const parts = splitHierarchySegments(value);
  return parts.length <= 2 ? parts.join(":") : "";
}

// Older ledgers mix private titles with BrowserWindowNormalizer's canonical
// labels. Match only exact labels, retaining the historical B站 alias.
const LEGACY_BROWSER_SITES = new Set([
  "哔哩哔哩", "B站", "YouTube", "知乎", "GitHub", "小红书", "百度", "Google", "Bing",
  "微博", "豆瓣", "ChatGPT", "Gemini", "Claude", "Notion", "Wikipedia", "X", "Reddit",
  "淘宝", "京东", "抖音", "Stack Overflow", "CSDN", "掘金", "微信公众平台",
]);

// Explicit bindings take precedence over recognized sites and app names.
function resolveLedgerSegmentTitle(item, device, bindings = null, categories = null) {
  const dev = device || item?.device || "";
  const id = typeof item?.id === "string" ? item.id.trim() : "";
  const name = typeof item?.name === "string" ? item.name.trim() : "";
  const rawTitle = typeof item?.title === "string" ? item.title.trim() : "";
  const site = typeof item?.site === "string" ? item.site.trim() : "";

  const ledgerBound = readBindableItem(item?.boundItem);
  const rules = extractBindingRules(bindings, dev);
  let ruleBound = "";
  if (dev === "pc") {
    const proc = normalizeProcessId(id);
    const isBrowser = isKnownBrowserProcess(proc);
    const siteOnly = isBrowser && Boolean(site) && (!rawTitle || rawTitle.toLowerCase() === site.toLowerCase());
    let windowRule = null;
    let confirmedWindowBound = null;
    let siteRule = null;
    let appRule = null;
    for (const rule of rules) {
      if (!rule || typeof rule !== "object") continue;
      if (normalizeProcessId(rule.processName) !== proc) continue;
      const itemName = readBindableItem(rule.itemName);
      if (!itemName) continue;
      const pattern = typeof rule.pattern === "string" ? rule.pattern.trim() : "";
      if (rule.matchType === "window") {
        if (!siteOnly && pattern && rawTitle && rawTitle.toLowerCase().includes(pattern.toLowerCase())) {
          windowRule = itemName;
          break;
        }
        // Browser ledgers strip raw tab titles for privacy; keep a ledger boundItem
        // when corroborated by an active same-process window rule so site/app rules
        // do not downgrade it.
        if (!confirmedWindowBound && isBrowser && pattern && ledgerBound && itemName === ledgerBound) {
          confirmedWindowBound = itemName;
        }
      } else if (rule.matchType === "site") {
        const siteCandidate = site || rawTitle;
        if (!siteRule && isBrowser && pattern && siteCandidate && siteCandidate.toLowerCase() === pattern.toLowerCase()) {
          siteRule = itemName;
        }
      } else if (rule.matchType === "app") {
        if (!appRule) appRule = itemName;
      }
    }
    ruleBound = windowRule || confirmedWindowBound || siteRule || appRule || "";
  } else if (dev === "mobile") {
    for (const rule of rules) {
      if (!rule || typeof rule !== "object") continue;
      if (rule.matchType && rule.matchType !== "app") continue;
      const pkg = typeof rule.packageName === "string" ? rule.packageName.trim() : "";
      if (!pkg || pkg !== id) continue;
      ruleBound = readBindableItem(rule.itemName);
      if (ruleBound) break;
    }
  }

  const boundTitle = ruleBound || ledgerBound;
  const attachCategory = (result) => {
    if (!Array.isArray(categories) || !categories.length) return result;
    const cat = classifyEventTitle(result.title, null, categories, false);
    return { ...result, categoryId: cat.id, categoryName: cat.name, classified: cat.classified };
  };

  if (boundTitle) {
    return attachCategory({ title: boundTitle, bound: true, isBrowserSite: false });
  }

  if (dev === "pc" && isKnownBrowserProcess(id)) {
    const recognized = site || (LEGACY_BROWSER_SITES.has(rawTitle) ? rawTitle : "");
    if (recognized) return attachCategory({ title: recognized, bound: false, isBrowserSite: true });
  }

  return attachCategory({ title: name || id, bound: false, isBrowserSite: false });
}

function isScreenTimeLedgerPath(relPath) {
  const norm = String(relPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  return RE_LEDGER_PATH.test(norm);
}

function isValidLedgerSecond(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 86400;
}

/**
 * Whitelist-only ingestion of a daily `.pc.json` or `.mobile.json` ledger's `timeline`.
 * Uses shared `resolveLedgerSegmentTitle` so display and reconcile stay 100% aligned
 * while ensuring private raw PC window titles are NEVER retained in output segments.
 */
function parseScreenLedgerTimeline(input, expectedDate = null, expectedDevice = null, options = {}) {
  let data = input;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data.replace(/^\uFEFF/, ""));
    } catch {
      return null;
    }
  }
  if (
    !data ||
    data.schemaVersion !== 1 ||
    (data.device !== "pc" && data.device !== "mobile") ||
    typeof data.date !== "string" ||
    data.date.length !== 10 ||
    dateKeyToDayIndex(data.date) == null ||
    !Array.isArray(data.timeline)
  ) {
    return null;
  }
  if (expectedDate && data.date !== expectedDate) return null;
  if (expectedDevice && data.device !== expectedDevice) return null;

  const bindings = options?.bindings || null;

  const rawSegments = [];
  for (const item of data.timeline) {
    if (!item || typeof item !== "object") continue;
    const startSec = item.startSecOfDay;
    const endSec = item.endSecOfDay;
    if (!isValidLedgerSecond(startSec) || !isValidLedgerSecond(endSec) || endSec <= startSec) {
      continue;
    }
    const resolved = resolveLedgerSegmentTitle(item, data.device, bindings);
    const title = resolved.title;
    if (!title) continue;
    rawSegments.push({
      startSecOfDay: startSec,
      endSecOfDay: endSec,
      durationSec: endSec - startSec,
      device: data.device,
      title,
      bound: Boolean(resolved.bound),
      isBrowserSite: Boolean(resolved.isBrowserSite),
      appId: typeof item.id === "string" ? item.id.trim() : "",
      appName: typeof item.name === "string" ? item.name.trim() : "",
    });
  }

  rawSegments.sort((a, b) => a.startSecOfDay - b.startSecOfDay || a.endSecOfDay - b.endSecOfDay);

  // Clamp any accidental internal overlap within a single device while preserving
  // each segment's original start timestamp as its foreground switch time.
  const sanitized = [];
  let cursor = 0;
  for (const seg of rawSegments) {
    const s = Math.max(cursor, seg.startSecOfDay);
    const e = seg.endSecOfDay;
    if (e <= s) continue;
    sanitized.push({
      startSecOfDay: s,
      endSecOfDay: e,
      switchSec: seg.startSecOfDay,
      durationSec: e - s,
      device: seg.device,
      title: seg.title,
      bound: seg.bound,
      isBrowserSite: seg.isBrowserSite,
      appId: seg.appId,
      appName: seg.appName,
    });
    cursor = e;
  }

  return {
    schemaVersion: 1,
    date: data.date,
    device: data.device,
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : null,
    timeline: sanitized,
  };
}

/**
 * Deduplicates overlapping PC and Mobile timelines using attention-switch ownership:
 * - When both devices are active at the same second, the device with the more recent
 *   foreground switch (`switchSec`) is the active side (PC wins exact same-second ties).
 * - Any contiguous overriding insertion shorter than `minOverrideDurationSec` (default 60s)
 *   reverts back to the underlying device so brief notification checks do not fragment
 *   the primary activity.
 * - Adjacent touching segments with the same title are merged cleanly.
 */
function deduplicateDualDeviceTimeline(pcTimeline, mobileTimeline, options = {}) {
  const minOverrideSec =
    Number.isFinite(options.minOverrideDurationSec) && options.minOverrideDurationSec >= 0
      ? options.minOverrideDurationSec
      : MIN_OVERRIDE_DURATION_SEC;
  const getRank =
    typeof options.priorityRank === "function"
      ? (seg) => {
          const r = options.priorityRank(seg);
          return Number.isFinite(r) ? r : 0;
        }
      : null;

  const pc = Array.isArray(pcTimeline) ? pcTimeline : [];
  const mob = Array.isArray(mobileTimeline) ? mobileTimeline : [];
  if (!pc.length && !mob.length) return [];

  const pointSet = new Set();
  for (const s of pc) {
    pointSet.add(s.startSecOfDay);
    pointSet.add(s.endSecOfDay);
  }
  for (const s of mob) {
    pointSet.add(s.startSecOfDay);
    pointSet.add(s.endSecOfDay);
  }
  const points = Array.from(pointSet).sort((a, b) => a - b);

  // Sweep elementary intervals across both sorted non-overlapping device timelines.
  const elementary = [];
  let pi = 0;
  let mi = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const t0 = points[i];
    const t1 = points[i + 1];
    if (t1 <= t0) continue;
    while (pi < pc.length && pc[pi].endSecOfDay <= t0) pi++;
    while (mi < mob.length && mob[mi].endSecOfDay <= t0) mi++;
    const curPc = pi < pc.length && pc[pi].startSecOfDay <= t0 && pc[pi].endSecOfDay >= t1 ? pc[pi] : null;
    const curMob = mi < mob.length && mob[mi].startSecOfDay <= t0 && mob[mi].endSecOfDay >= t1 ? mob[mi] : null;
    if (!curPc && !curMob) continue;

    if (curPc && !curMob) {
      elementary.push({
        startSec: t0,
        endSec: t1,
        device: "pc",
        title: curPc.title,
        fallback: null,
      });
    } else if (!curPc && curMob) {
      elementary.push({
        startSec: t0,
        endSec: t1,
        device: "mobile",
        title: curMob.title,
        fallback: null,
      });
    } else {
      const pcRank = getRank ? getRank(curPc) : 0;
      const mobRank = getRank ? getRank(curMob) : 0;
      if (mobRank > pcRank) {
        elementary.push({
          startSec: t0,
          endSec: t1,
          device: "mobile",
          title: curMob.title,
          seg: curMob,
          fallback: { device: "pc", title: curPc.title, seg: curPc },
        });
      } else if (pcRank > mobRank) {
        elementary.push({
          startSec: t0,
          endSec: t1,
          device: "pc",
          title: curPc.title,
          seg: curPc,
          fallback: { device: "mobile", title: curMob.title, seg: curMob },
        });
      } else {
        const pcSwitch = curPc.switchSec ?? curPc.startSecOfDay;
        const mobSwitch = curMob.switchSec ?? curMob.startSecOfDay;
        if (mobSwitch > pcSwitch) {
          elementary.push({
            startSec: t0,
            endSec: t1,
            device: "mobile",
            title: curMob.title,
            seg: curMob,
            fallback: { device: "pc", title: curPc.title, seg: curPc },
          });
        } else if (pcSwitch > mobSwitch) {
          elementary.push({
            startSec: t0,
            endSec: t1,
            device: "pc",
            title: curPc.title,
            seg: curPc,
            fallback: { device: "mobile", title: curMob.title, seg: curMob },
          });
        } else {
          // Exact same-second tie: prefer PC and do NOT mark as an insertion override.
          elementary.push({
            startSec: t0,
            endSec: t1,
            device: "pc",
            title: curPc.title,
            seg: curPc,
            fallback: null,
          });
        }
      }
    }
  }

  // Group contiguous runs of the same (device, title). If a run overrides the other
  // device and its total duration is strictly below minOverrideSec, revert its
  // overlapped elementary pieces back to the underlying device — EXCEPT never revert
  // to an underlying segment that was itself a filtered/sub-threshold insertion.
  if (minOverrideSec > 0 && elementary.length > 0) {
    const revertedSegs = new Set();
    let runStart = 0;
    while (runStart < elementary.length) {
      const first = elementary[runStart];
      let runEnd = runStart + 1;
      let runSec = first.endSec - first.startSec;
      let hasOverride = Boolean(first.fallback);
      while (
        runEnd < elementary.length &&
        elementary[runEnd].startSec === elementary[runEnd - 1].endSec &&
        elementary[runEnd].device === first.device &&
        elementary[runEnd].title === first.title
      ) {
        runSec += elementary[runEnd].endSec - elementary[runEnd].startSec;
        if (elementary[runEnd].fallback) hasOverride = true;
        runEnd++;
      }
      if (hasOverride && runSec < minOverrideSec) {
        for (let k = runStart; k < runEnd; k++) {
          const fb = elementary[k].fallback;
          if (!fb) continue;
          const fbSeg = fb.seg;
          const fbDuration = fbSeg ? fbSeg.endSecOfDay - fbSeg.startSecOfDay : minOverrideSec;
          if (fbSeg && (revertedSegs.has(fbSeg) || fbDuration < minOverrideSec)) continue;
          if (elementary[k].seg) revertedSegs.add(elementary[k].seg);
          elementary[k] = {
            startSec: elementary[k].startSec,
            endSec: elementary[k].endSec,
            device: fb.device,
            title: fb.title,
            seg: fbSeg,
            fallback: null,
          };
        }
      }
      runStart = runEnd;
    }
  }

  // Reconciliation still needs the winning device for device-specific transforms.
  const merged = [];
  for (const piece of elementary) {
    const prev = merged[merged.length - 1];
    if (prev && prev.endSec === piece.startSec && prev.title === piece.title &&
        (!options.preserveDevice || prev.device === piece.device)) {
      prev.endSec = piece.endSec;
      prev.durationSec = prev.endSec - prev.startSec;
      if (prev.device !== piece.device) prev.device = "both";
    } else {
      merged.push({
        startSec: piece.startSec,
        endSec: piece.endSec,
        durationSec: piece.endSec - piece.startSec,
        device: piece.device,
        title: piece.title,
      });
    }
  }

  return merged;
}

function getLedgerPair(screenLedgersByDate, dateStr) {
  if (!screenLedgersByDate || !dateStr) return null;
  if (screenLedgersByDate instanceof Map) return screenLedgersByDate.get(dateStr) || null;
  return Object.prototype.hasOwnProperty.call(screenLedgersByDate, dateStr)
    ? screenLedgersByDate[dateStr]
    : null;
}

function normalizeLedgerInput(ledgerOrParsed, expectedDate, expectedDevice, options = {}) {
  if (!ledgerOrParsed) return [];
  if (Array.isArray(ledgerOrParsed.timeline) && ledgerOrParsed.timeline.length > 0) {
    const first = ledgerOrParsed.timeline[0];
    if (first && typeof first === "object" && typeof first.switchSec === "number" && typeof first.title === "string" && !("boundItem" in first)) {
      return ledgerOrParsed.timeline;
    }
  }
  const parsed = parseScreenLedgerTimeline(ledgerOrParsed, expectedDate, expectedDevice, options);
  return parsed ? parsed.timeline : [];
}

function buildDeduplicatedAbsSegments(dayIndex, dateStr, screenLedgersByDate, cache, options) {
  if (cache.has(dateStr)) return cache.get(dateStr);
  const pair = getLedgerPair(screenLedgersByDate, dateStr);
  if (!pair) {
    cache.set(dateStr, []);
    return [];
  }
  const pcTimeline = normalizeLedgerInput(pair.pc, dateStr, "pc", options);
  const mobileTimeline = normalizeLedgerInput(pair.mobile, dateStr, "mobile", options);
  const dedup = deduplicateDualDeviceTimeline(pcTimeline, mobileTimeline, options);
  const baseAbsSec = dayIndex * 86400;
  const absSegments = dedup.map((seg) => ({
    startAbsSec: baseAbsSec + seg.startSec,
    endAbsSec: baseAbsSec + seg.endSec,
    device: seg.device,
    title: seg.title,
  }));
  cache.set(dateStr, absSegments);
  return absSegments;
}

function clipAndRoundSegmentsToMinutes(absSegments, rangeStartAbsMin, rangeEndAbsMin) {
  const startSecLimit = rangeStartAbsMin * 60;
  const endSecLimit = rangeEndAbsMin * 60;
  const clipped = [];
  for (const seg of absSegments) {
    if (seg.endAbsSec <= startSecLimit) continue;
    if (seg.startAbsSec >= endSecLimit) break;
    const sSec = Math.max(startSecLimit, seg.startAbsSec);
    const eSec = Math.min(endSecLimit, seg.endAbsSec);
    if (eSec <= sSec) continue;
    const sMin = Math.max(rangeStartAbsMin, Math.min(rangeEndAbsMin, Math.round(sSec / 60)));
    const eMin = Math.max(rangeStartAbsMin, Math.min(rangeEndAbsMin, Math.round(eSec / 60)));
    if (eMin <= sMin) continue;
    const prev = clipped[clipped.length - 1];
    if (prev && prev.endAbs === sMin && prev.title === seg.title) {
      prev.endAbs = eMin;
      prev.durationMin = prev.endAbs - prev.startAbs;
      if (prev.device !== seg.device) prev.device = "both";
    } else {
      clipped.push({
        startAbs: sMin,
        endAbs: eMin,
        durationMin: eMin - sMin,
        device: seg.device,
        title: seg.title,
      });
    }
  }
  return clipped;
}

/**
 * Replaces brace minute-composition pseudo-allocations (`{A35m/B15m}`) in `day.events`
 * with exact deduplicated dual-device screen-time segments clipped to each brace's
 * outer `[startAbs, endAbs]` span.
 *
 * Offline manual braces (no matching titles and < 50% ledger coverage) gracefully keep
 * their original brace-expanded events untouched.
 */
function replaceBraceEventsWithScreenLedgers(day, screenLedgersByDate, cache = new Map(), options = {}) {
  if (!day || !Array.isArray(day.events) || !day.events.length || !screenLedgersByDate) {
    return day?.events || [];
  }
  const hasAnyBrace = day.events.some((ev) => !ev.isCompanion && ev.minuteGroup);
  if (!hasAnyBrace) return day.events;

  const dayBaseAbs = day.dayIndex * 1440;
  const prevDate = dayIndexToDateKey(day.dayIndex - 1);
  const todayAbsSegs = buildDeduplicatedAbsSegments(
    day.dayIndex,
    day.date,
    screenLedgersByDate,
    cache,
    options
  );

  let combinedWithPrev = null;
  const getSegmentsCovering = (startAbs) => {
    if (startAbs >= dayBaseAbs || !prevDate) return todayAbsSegs;
    if (!combinedWithPrev) {
      const prevAbsSegs = buildDeduplicatedAbsSegments(
        day.dayIndex - 1,
        prevDate,
        screenLedgersByDate,
        cache,
        options
      );
      combinedWithPrev = [...prevAbsSegs];
      for (const seg of todayAbsSegs) {
        const last = combinedWithPrev[combinedWithPrev.length - 1];
        if (last && last.endAbsSec === seg.startAbsSec && last.title === seg.title) {
          combinedWithPrev[combinedWithPrev.length - 1] = {
            ...last,
            endAbsSec: seg.endAbsSec,
            device: last.device === seg.device ? last.device : "both",
          };
        } else {
          combinedWithPrev.push(seg);
        }
      }
    }
    return combinedWithPrev;
  };

  const result = [];
  const handledGroups = new Set();

  for (let i = 0; i < day.events.length; i++) {
    const ev = day.events[i];
    if (ev.isCompanion || !ev.minuteGroup) {
      result.push(ev);
      continue;
    }
    const group = ev.minuteGroup;
    if (handledGroups.has(group)) continue;
    handledGroups.add(group);

    // Collect all original pieces belonging to this brace group for fallback.
    const originalPieces = [];
    for (let j = i; j < day.events.length; j++) {
      if (!day.events[j].isCompanion && day.events[j].minuteGroup === group) {
        originalPieces.push(day.events[j]);
      }
    }

    const absSegs = getSegmentsCovering(group.startAbs);
    const minuteSegs = clipAndRoundSegmentsToMinutes(absSegs, group.startAbs, group.endAbs);
    if (!minuteSegs.length) {
      result.push(...originalPieces);
      continue;
    }

    const coveredMin = minuteSegs.reduce((sum, s) => sum + s.durationMin, 0);
    const declaredSource = Array.isArray(group.parts) && group.parts.length ? group.parts : originalPieces;
    // If any brace part specifies an explicit `:sub` under a main title, enforce full
    // normalized `main:sub` matching for that main title so sibling sub-items never collide.
    const exactSubKeys = new Set();
    const subMains = new Set();
    const plainMainKeys = new Set();
    const declaredByKey = new Map();
    for (const part of declaredSource) {
      const norm = normalizeHierarchyTitle(part.title);
      if (!norm) continue;
      const main = extractMainTitle(norm);
      if (norm.includes(":")) {
        exactSubKeys.add(norm);
        if (main) subMains.add(main);
      } else {
        plainMainKeys.add(norm);
      }
      declaredByKey.set(norm, (declaredByKey.get(norm) || 0) + (part.durationMin || 0));
    }
    const ledgerKeyForTitle = (rawTitle) => {
      const norm = normalizeHierarchyTitle(rawTitle);
      if (!norm) return "";
      const main = extractMainTitle(norm);
      if (exactSubKeys.has(norm)) return norm;
      if (main && !subMains.has(main) && plainMainKeys.has(main)) return main;
      if (main && subMains.has(main)) return norm;
      return main || norm;
    };
    const braceCompareKeys = new Set(declaredByKey.keys());
    const hasTitleOverlap = minuteSegs.some((s) => braceCompareKeys.has(ledgerKeyForTitle(s.title)));
    const expectedMin = Math.max(1, Math.min(group.declaredTotalMin || group.durationMin, group.durationMin));
    // Require BOTH reliable title overlap AND >= 50% coverage so offline manual braces
    // are never wiped by a 1m stray match or unrelated background media/unbound browser.
    if (!hasTitleOverlap || coveredMin < expectedMin * 0.5) {
      result.push(...originalPieces);
      continue;
    }

    // Per-item minute consistency check (full `main:sub` for sub-items, main title for plain items):
    // protect explicit user/reconcile overrides and distinct sibling sub-items when ledger diverges or drops a part to 0m.
    const ledgerByKey = new Map();
    for (const seg of minuteSegs) {
      const key = ledgerKeyForTitle(seg.title);
      if (!key) continue;
      ledgerByKey.set(key, (ledgerByKey.get(key) || 0) + seg.durationMin);
    }
    let droppedDeclared = false;
    for (const [key, decMin] of declaredByKey) {
      if (decMin > 0 && (ledgerByKey.get(key) || 0) <= 0) {
        droppedDeclared = true;
        break;
      }
    }
    let totalAbsDiff = 0;
    for (const key of new Set([...declaredByKey.keys(), ...ledgerByKey.keys()])) {
      totalAbsDiff += Math.abs((ledgerByKey.get(key) || 0) - (declaredByKey.get(key) || 0));
    }
    const maxAllowedDiff = Math.max(3, group.titles.length * 2);
    if (droppedDeclared || totalAbsDiff > maxAllowedDiff) {
      result.push(...originalPieces);
      continue;
    }

    const partCatByExact = new Map();
    const partCatByMain = new Map();
    for (const pc of group.partCategories || []) {
      if (!partCatByExact.has(pc.title)) partCatByExact.set(pc.title, pc.inlineCategory);
      const main = extractMainTitle(pc.title);
      if (main && !partCatByMain.has(main)) partCatByMain.set(main, pc.inlineCategory);
    }

    for (let idx = 0; idx < minuteSegs.length; idx++) {
      const seg = minuteSegs[idx];
      const first = idx === 0;
      const last = idx === minuteSegs.length - 1;
      const crossDay = seg.startAbs < dayBaseAbs;
      const segInlineCategory =
        partCatByExact.get(seg.title) ||
        partCatByMain.get(extractMainTitle(seg.title)) ||
        group.inlineCategory;
      result.push({
        date: day.date,
        originDate: crossDay ? prevDate || day.date : day.date,
        lineNumber: group.lineNumber,
        ...(group.closeLineNumber != null ? { closeLineNumber: group.closeLineNumber } : {}),
        title: seg.title,
        linkMarker: group.linkMarker,
        inlineCategory: segInlineCategory,
        startAbs: seg.startAbs,
        endAbs: seg.endAbs,
        startMinOfDay: crossDay ? 0 : seg.startAbs - dayBaseAbs,
        endMinOfDay: Math.max(0, seg.endAbs - dayBaseAbs),
        durationMin: seg.durationMin,
        crossDay,
        hasReliableStart: true,
        ...(group.isInterpolated ? { isInterpolated: true } : {}),
        fromScreenLedger: true,
        sourceDevice: seg.device,
        startLabel: (crossDay ? "前日 " : "") + formatHHmm(seg.startAbs),
        endLabel:
          seg.endAbs === dayBaseAbs + 1440
            ? "24:00"
            : (seg.endAbs < dayBaseAbs ? "前日 " : "") + formatHHmm(seg.endAbs),
        planStartMin: first ? group.planStartMin : null,
        planStartAbs: first ? group.planStartAbs : null,
        planStartDelta: first ? group.planStartDelta : null,
        planEndMin: last ? group.planEndMin : null,
        planEndAbs: last ? group.planEndAbs : null,
        planEndDelta: last ? group.planEndDelta : null,
        isSleepInBed: false,
        raw: group.raw,
      });
    }
  }

  return result;
}

function createScreenLedgerTransformer(screenLedgersByDate, options = {}) {
  if (!screenLedgersByDate) return null;
  if (screenLedgersByDate instanceof Map && screenLedgersByDate.size === 0) return null;
  const cache = new Map();
  return (day) => replaceBraceEventsWithScreenLedgers(day, screenLedgersByDate, cache, options);
}

module.exports = {
  MIN_OVERRIDE_DURATION_SEC,
  isKnownBrowserProcess,
  resolveLedgerSegmentTitle,
  isScreenTimeLedgerPath,
  parseScreenLedgerTimeline,
  deduplicateDualDeviceTimeline,
  replaceBraceEventsWithScreenLedgers,
  createScreenLedgerTransformer,
};
