"use strict";

const {
  extractFrontmatter,
  findTimelineSection,
  extractHourLines,
  extractPrevDayCarry,
  parseTimelineRows,
  parseEventToken,
  extractMainTitle,
  validateProjectShortName,
  formatTimelineShortName,
  parseVarRefPrefix,
  dateKeyToDayIndex,
  dayIndexToDateKey,
  formatHHmm,
  lineEdit,
  insertLinesEdit,
  applyTextEdits,
} = require("./parser.js");
const {
  DEFAULT_CATEGORIES,
  normalizeHierarchyTitle,
} = require("./stats.js");
const {
  parseScreenLedgerTimeline,
  deduplicateDualDeviceTimeline,
} = require("./screentime.js");
const {
  readDiaryTodos,
  todoCompletionSnapshot,
  collectTodayTodoReminders,
  formatTodoReminderDigest,
} = require("./todo.js");

const DEFAULT_REWRITABLE_ITEMS = ["电脑", "手机"];
const OFFLINE_GAP_SEC = 300; // >= 5m breaks into blank gap; < 5m bridges naturally
const MIN_SEGMENT_DISPLAY_SEC = 60;
const CHUNK_TARGET_MIN = 18;
const CHUNK_MIN_SPAN = 12;
const CHUNK_MAX_SPAN = 22;

function parseJsonOrObject(input) {
  if (!input) return null;
  if (typeof input === "string") {
    try {
      const parsed = JSON.parse(input.replace(/^\uFEFF/, ""));
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }
  return typeof input === "object" ? input : null;
}

function normalizeBindingDoc(input) {
  const doc = parseJsonOrObject(input);
  if (!doc) return null;
  if (doc.schemaVersion !== undefined && doc.schemaVersion !== 1) return null;
  return doc;
}

function buildCombinedBindings(options = {}) {
  if (options.bindings && typeof options.bindings === "object") {
    return {
      pc: normalizeBindingDoc(options.bindings.pc),
      mobile: normalizeBindingDoc(options.bindings.mobile),
      legacy: normalizeBindingDoc(options.bindings.legacy),
    };
  }
  return {
    pc: normalizeBindingDoc(options.pcBindings),
    mobile: normalizeBindingDoc(options.mobileBindings),
    legacy: normalizeBindingDoc(options.legacyBindings),
  };
}

function parseRewritableItems(input) {
  if (input === undefined || input === null) {
    return [...DEFAULT_REWRITABLE_ITEMS];
  }
  const rawList = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[,，]/)
      : [];
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    const norm = normalizeHierarchyTitle(String(item || "").trim());
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

function buildDictionaryKeywordMap(categories) {
  const cats = Array.isArray(categories) && categories.length ? categories : DEFAULT_CATEGORIES;
  const map = new Map();
  for (const c of cats) {
    for (const kw of c?.keywords || []) {
      const norm = normalizeHierarchyTitle(kw);
      if (norm && !map.has(norm)) map.set(norm, norm);
    }
  }
  return map;
}

function stripForbiddenTitleChars(raw) {
  return String(raw || "")
    .replace(/[\s+#↑↓{}/()（）'"`,，;；\\]+/g, "")
    .replace(/[:：]+/g, "");
}

function trimEdgePunct(s) {
  return String(s || "").replace(/^[.\-]+|[.\-]+$/g, "");
}

function roundTripCheckTimelineToken(tokenTitle, expectedTitle) {
  if (!tokenTitle || !expectedTitle) return false;
  if (!validateProjectShortName(tokenTitle).valid) return false;
  const plain = parseEventToken("00.20" + tokenTitle, 9);
  if (
    !plain ||
    plain.kind !== "event" ||
    plain.title !== expectedTitle ||
    plain.planStartMin != null ||
    plain.planEndMin != null ||
    plain.linkMarker != null ||
    plain.inlineCategory != null ||
    plain.varDef != null ||
    plain.varRef != null ||
    plain.upRef ||
    plain.downRef ||
    (plain.companions && plain.companions.length)
  ) {
    return false;
  }
  const brace = parseEventToken("00.20{" + tokenTitle + "10m/测试10m}", 9);
  if (
    !brace ||
    brace.kind !== "event" ||
    !Array.isArray(brace.minuteParts) ||
    brace.minuteParts.length !== 2 ||
    brace.minuteParts[0].title !== expectedTitle ||
    brace.minuteParts[0].durationMin !== 10
  ) {
    return false;
  }
  return true;
}

function sanitizeTimelineName(rawTitle, device) {
  const deviceFallback = device === "mobile" ? "手机" : "电脑";
  const text = String(rawTitle || "").trim();
  if (!text) {
    return { canonicalTitle: deviceFallback, tokenTitle: deviceFallback };
  }

  const normalized = text.replace(/：/g, ":");
  const originalToken = formatTimelineShortName(normalized);
  if (roundTripCheckTimelineToken(originalToken, normalized)) {
    return { canonicalTitle: normalized, tokenTitle: originalToken };
  }
  const rawParts = normalized.split(":");
  const mainRaw = rawParts[0] || "";
  const sub1Raw = rawParts[1] || "";
  const sub2Raw = rawParts.length > 2 ? rawParts.slice(2).join("") : "";

  let main = trimEdgePunct(stripForbiddenTitleChars(mainRaw));
  const sub1 = trimEdgePunct(stripForbiddenTitleChars(sub1Raw));
  const sub2 = trimEdgePunct(stripForbiddenTitleChars(sub2Raw));

  // Strip leading dots/digits and leading `int` from main title so tokens never collide with timestamps/int.
  let prev = null;
  while (main && main !== prev) {
    prev = main;
    main = main.replace(/^[.\d-]+/, "");
    if (main.startsWith("int")) main = main.slice(3);
  }
  main = trimEdgePunct(main);

  let canonicalTitle = "";
  if (main) {
    const subs = [sub1, sub2].filter(Boolean);
    canonicalTitle = subs.length ? `${main}:${subs.join(":")}` : main;
  } else {
    const recoveredSub = trimEdgePunct(stripForbiddenTitleChars(normalized));
    canonicalTitle = recoveredSub ? `${deviceFallback}:${recoveredSub}` : deviceFallback;
  }

  let tokenTitle = formatTimelineShortName(canonicalTitle);
  if (roundTripCheckTimelineToken(tokenTitle, canonicalTitle)) {
    return { canonicalTitle, tokenTitle };
  }

  // Fallback with explicit device prefix if bare title still triggers syntax ambiguity.
  const altSub = trimEdgePunct(stripForbiddenTitleChars(normalized));
  if (altSub && !canonicalTitle.startsWith(deviceFallback + ":")) {
    const altCanonical = `${deviceFallback}:${altSub}`;
    const altToken = formatTimelineShortName(altCanonical);
    if (roundTripCheckTimelineToken(altToken, altCanonical)) {
      return { canonicalTitle: altCanonical, tokenTitle: altToken };
    }
  }

  return { canonicalTitle: deviceFallback, tokenTitle: deviceFallback };
}

function resolveSegmentCanonicalNaming(seg, dictKeywordMap) {
  const device = seg.device;
  const devicePrefix = device === "mobile" ? "手机" : "电脑";
  const rawLabel = String(seg.title || "").trim();

  if (seg.bound) {
    const sanitized = sanitizeTimelineName(rawLabel, device);
    return {
      ...sanitized,
      isUnboundFallback: false,
      rawLabel,
      appId: seg.appId || "",
    };
  }

  // Unbound: check exact match against category dictionary keywords first.
  const normRaw = normalizeHierarchyTitle(rawLabel);
  if (normRaw && dictKeywordMap.has(normRaw)) {
    const sanitized = sanitizeTimelineName(dictKeywordMap.get(normRaw), device);
    return {
      ...sanitized,
      isUnboundFallback: false,
      rawLabel,
      appId: seg.appId || "",
    };
  }
  const strippedRaw = trimEdgePunct(stripForbiddenTitleChars(rawLabel));
  if (strippedRaw && dictKeywordMap.has(strippedRaw)) {
    const sanitized = sanitizeTimelineName(dictKeywordMap.get(strippedRaw), device);
    return {
      ...sanitized,
      isUnboundFallback: false,
      rawLabel,
      appId: seg.appId || "",
    };
  }

  // Fallback to `电脑:<cleaned>` / `手机:<cleaned>` and track in unboundItems.
  const fallbackCandidate = strippedRaw ? `${devicePrefix}:${strippedRaw}` : devicePrefix;
  const sanitized = sanitizeTimelineName(fallbackCandidate, device);
  return {
    ...sanitized,
    isUnboundFallback: true,
    rawLabel: rawLabel || seg.appName || seg.appId || devicePrefix,
    appId: seg.appId || "",
  };
}

// Keep every foreground switch until the two devices have competed, even
// when successive applications share a binding or touch at midnight.
function combineDeviceTimeline(prevTimeline, todayTimeline) {
  return [
    ...(prevTimeline || []),
    ...(todayTimeline || []).map((seg) => ({
      ...seg,
      startSecOfDay: 86400 + seg.startSecOfDay,
      endSecOfDay: 86400 + seg.endSecOfDay,
      switchSec: 86400 + (seg.switchSec ?? seg.startSecOfDay),
    })),
  ];
}

function prepareLedgerTimeline(rawLedger, expectedDate, expectedDevice, bindings, categories, dictKeywordMap) {
  const parsed = parseScreenLedgerTimeline(rawLedger, expectedDate, expectedDevice, { bindings, categories });
  if (!parsed) return null;
  const namedTimeline = [];
  const tokenTitleByCanonical = new Map();
  const unboundMetaByCanonical = new Map();

  for (const seg of parsed.timeline) {
    const naming = resolveSegmentCanonicalNaming(seg, dictKeywordMap);
    tokenTitleByCanonical.set(naming.canonicalTitle, naming.tokenTitle);
    if (naming.isUnboundFallback && !unboundMetaByCanonical.has(naming.canonicalTitle)) {
      unboundMetaByCanonical.set(naming.canonicalTitle, {
        device: seg.device,
        appId: naming.appId,
        rawLabel: naming.rawLabel,
        fallbackTitle: naming.canonicalTitle,
      });
    }
    namedTimeline.push({
      ...seg,
      title: naming.canonicalTitle,
      tokenTitle: naming.tokenTitle,
    });
  }

  let activeSec = 0;
  let lastActiveSec = null;
  for (const seg of parsed.timeline) {
    activeSec += seg.durationSec;
    if (lastActiveSec == null || seg.endSecOfDay > lastActiveSec) {
      lastActiveSec = seg.endSecOfDay;
    }
  }

  return {
    ...parsed,
    timeline: namedTimeline,
    activeSec,
    lastActiveSec,
    tokenTitleByCanonical,
    unboundMetaByCanonical,
  };
}

function formatClockSec(sec) {
  if (sec == null || !Number.isFinite(sec)) return "--";
  if (sec >= 86400) return "24:00";
  return formatHHmm(Math.floor(sec / 60));
}

function formatAbsLabel(absMin, dayBaseAbs) {
  if (absMin < dayBaseAbs) return "前日 " + formatHHmm(absMin);
  if (absMin === dayBaseAbs + 1440) return "24:00";
  return formatHHmm(absMin - dayBaseAbs);
}

function mmStr(absMin) {
  return String(((absMin % 60) + 60) % 60).padStart(2, "0");
}

function hourOfAbs(absMin, dayBaseAbs) {
  return Math.floor((absMin - dayBaseAbs) / 60);
}

function hasAnyBindingOnToken(tok, parsed, ev = null) {
  if (!tok) return false;
  if (
    parsed.upPairs.byRefToken.has(tok) ||
    parsed.upPairs.byPlanToken.has(tok) ||
    parsed.downPairs.byRefToken.has(tok) ||
    parsed.downPairs.byBareToken.has(tok) ||
    parsed.downPairs.byDownToken.has(tok) ||
    parsed.downPairs.byPlanToken.has(tok)
  ) {
    return true;
  }
  if (
    tok.upRef ||
    tok.downRef ||
    tok.linkMarker ||
    tok.planStartMin != null ||
    tok.planEndMin != null ||
    Boolean(tok.planRaw) ||
    tok.varDef ||
    tok.varRef
  ) {
    return true;
  }
  if (ev) {
    if (ev.planStartAbs != null || ev.planEndAbs != null || ev.linkMarker != null) {
      return true;
    }
  }
  return false;
}

function matchesWhitelist(title, whitelistSet) {
  if (!whitelistSet || whitelistSet.size === 0) return false;
  const normFull = normalizeHierarchyTitle(title);
  if (!normFull) return false;
  // Specific sub-items (`主事项:子事项`, e.g. `手机:新闻客户端`, `电脑:GitHub`) only match
  // when explicitly listed in full; never fall back to coarse main-item placeholders.
  return whitelistSet.has(normFull);
}

function isSleepTitleLocal(title) {
  const main = extractMainTitle(title);
  return main === "睡觉" || main === "上床" || main === "入睡" || main === "就寝" || main === "睡眠";
}

function extractCompanionSuffix(rawTokenText) {
  const idx = String(rawTokenText || "").indexOf("+");
  return idx >= 0 ? rawTokenText.slice(idx) : "";
}

function buildStandaloneCompanionTokens(
  compSuffix,
  startAbs,
  endAbs,
  dayBaseAbs,
  isOpenEnd = false,
  closedEarlierOpen = false,
  ownerOpenToken = null,
  ownerCloseToken = null
) {
  if (!compSuffix) return [];
  if (closedEarlierOpen && endAbs != null) {
    return [{
      hour: hourOfAbs(endAbs, dayBaseAbs),
      sortMin: ((endAbs % 60) + 60) % 60,
      isClose: true,
      isCompanion: true,
      ownerToken: ownerCloseToken || ownerOpenToken || null,
      raw: "." + mmStr(endAbs) + compSuffix,
    }];
  }
  const sHour = hourOfAbs(startAbs, dayBaseAbs);
  const sMinNum = ((startAbs % 60) + 60) % 60;
  if (isOpenEnd || endAbs == null) {
    return [{
      hour: sHour,
      sortMin: sMinNum,
      isClose: false,
      isCompanion: true,
      ownerToken: ownerOpenToken || null,
      raw: mmStr(startAbs) + compSuffix,
    }];
  }
  const eHour = hourOfAbs(endAbs, dayBaseAbs);
  const eMinNum = ((endAbs % 60) + 60) % 60;
  if (sHour === eHour && startAbs >= dayBaseAbs) {
    return [{
      hour: sHour,
      sortMin: sMinNum,
      isClose: false,
      isCompanion: true,
      ownerToken: ownerOpenToken || ownerCloseToken || null,
      raw: mmStr(startAbs) + "." + mmStr(endAbs) + compSuffix,
    }];
  }
  const tokens = [];
  if (startAbs >= dayBaseAbs) {
    tokens.push({
      hour: sHour,
      sortMin: sMinNum,
      isClose: false,
      isCompanion: true,
      ownerToken: ownerOpenToken || null,
      raw: mmStr(startAbs) + compSuffix,
    });
  }
  tokens.push({
    hour: eHour,
    sortMin: eMinNum,
    isClose: true,
    isCompanion: true,
    ownerToken: ownerCloseToken || null,
    raw: "." + mmStr(endAbs) + compSuffix,
  });
  return tokens;
}

function parseNextDayWithCarry(nextContent, nextDate, carry) {
  if (typeof nextContent !== "string" || !nextDate) return null;
  const nextIdx = dateKeyToDayIndex(nextDate);
  if (nextIdx == null) return null;
  const fm = extractFrontmatter(nextContent);
  if (fm.unclosed) return null;
  const section = findTimelineSection(fm.lines, fm.endLine);
  if (!section.found) return null;
  const hourLines = extractHourLines(fm.lines, section);
  return parseTimelineRows({ date: nextDate, dayIndex: nextIdx }, hourLines, null, carry || {});
}

function checkNextDayConsumesOpen(nextContent, nextDate, todayCarry, todayDate) {
  if (!todayCarry?.open) return false;
  const nextParsed = parseNextDayWithCarry(nextContent, nextDate, todayCarry);
  if (!nextParsed) return false;
  return nextParsed.sourceEvents.some(
    (ev) => !ev.isCompanion && ev.originDate === todayDate && ev.startAbs === todayCarry.open.startAbs
  );
}

function isPlaceholderSlotKind(kind) {
  return typeof kind === "string" && (kind.startsWith("bare-int") || kind.startsWith("placeholder-"));
}

/**
 * Analyzes `hourLines` in lockstep with `parseTimelineRows` to identify all eligible
 * rewritable target slots (whitelist main events & bare `int`/`int{...}`/`mm.mm{...}`/`mm{...}`/`.mm{...}` placeholders)
 * along with exact boundary metadata (pre-locked opens, post-locked inherited starts,
 * compound companions, and trailing open cross-midnight status).
 */
function analyzeTimelineSlots({ content, date, dayIndex, prior, nextContent, nextDate, whitelistSet, latestLedgerActiveAbsMin }) {
  const fm = extractFrontmatter(content);
  const section = findTimelineSection(fm.lines, fm.unclosed ? fm.lines.length - 1 : fm.endLine);
  const hourLines = extractHourLines(fm.lines, section);
  const dayBaseAbs = dayIndex * 1440;
  const doc = { date, dayIndex, lines: fm.lines, fmEndLine: fm.endLine };
  const parsed = parseTimelineRows(doc, hourLines, null, prior || {});

  // Index main source events by matching criteria so we can bind each token to its exact parsed event.
  const mainSourceEvents = parsed.sourceEvents.filter((ev) => !ev.isCompanion);
  const usedMainEvents = new Set();
  const findSourceEvent = (predicate) => {
    for (const ev of mainSourceEvents) {
      if (usedMainEvents.has(ev)) continue;
      if (predicate(ev)) {
        usedMainEvents.add(ev);
        return ev;
      }
    }
    return null;
  };

  const getResolvedTitle = (tok) => parsed.resolvedTitles?.get(tok) ?? tok?.title ?? "";

  const slots = [];
  let lastMainEndAbs = prior?.mainEndAbs ?? prior?.endAbs ?? null;
  let openEntry = prior?.open
    ? {
        fromPrevDay: true,
        startAbs: prior.open.startAbs,
        title: prior.open.title,
        linkMarker: prior.open.linkMarker || null,
        isTarget: false,
        hl: null,
        token: null,
      }
    : null;
  let pendingIntEntry = null;
  let pendingBareInt = null;
  let lastTargetSlot = null;

  // Track which main tokens immediately follow a target slot so we can check post-boundary rules.
  const notifyNextMainToken = (hl, token, startAbsOrNull, isExplicitStart) => {
    if (!lastTargetSlot || lastTargetSlot.nextMainRecorded) return;
    lastTargetSlot.nextMainRecorded = true;
    lastTargetSlot.nextLockedToken = { hl, token };
    if (isExplicitStart && startAbsOrNull === lastTargetSlot.endAbs) {
      lastTargetSlot.nextLockedHasExplicitStartAtEnd = true;
    } else if (
      (token.kind === "event" && token.actualStartMin == null && token.actualEndMin != null) ||
      token.kind === "interpolated" || token.placeholderKind === "end" || token.isBareInt
    ) {
      lastTargetSlot.nextLockedInherited = { hl, token };
    }
  };

  for (let rowIdx = 0; rowIdx < hourLines.length; rowIdx++) {
    const hl = hourLines[rowIdx];
    const lineBaseAbs = dayBaseAbs + hl.hour * 60;

    for (let tokIdx = 0; tokIdx < hl.tokens.length; tokIdx++) {
      const token = hl.tokens[tokIdx];
      if (token.kind === "plan-only" || token.kind === "companion-event" || token.kind === "companion-close" ||
          (parsed.skippedTokens.has(token) && !parsed.placeholderHints.has(token))) {
        continue;
      }

      // 1) Reconcile placeholders: `int`, `int{...}`, `mm.mm{...}`, `mm{...}`, `.mm{...}`
      if (token.isReconcilePlaceholder || token.isBareInt) {
        const hint = parsed.placeholderHints.get(token);
        if (!hint) continue;
        const pKind = token.placeholderKind || "bare-int";
        const pHints = Array.isArray(token.priorityHints) ? [...token.priorityHints] : [];
        const hEntries = Array.isArray(token.hintEntries) ? token.hintEntries : [];
        const tEntries = Array.isArray(token.transformEntries) ? token.transformEntries : [];

        if (pKind === "range") {
          const sAbs = lineBaseAbs + token.actualStartMin;
          const eAbs = lineBaseAbs + token.actualEndMin;
          if (pendingBareInt) {
            if (sAbs > pendingBareInt.startAbs) {
              slots.push({
                id: `${pendingBareInt.slotKind}@${pendingBareInt.hl.hour}:${pendingBareInt.token.raw}:${pendingBareInt.startAbs}-${sAbs}`,
                kind: pendingBareInt.slotKind,
                startAbs: pendingBareInt.startAbs,
                endAbs: sAbs,
                inheritsPriorEnd: pendingBareInt.inheritsPriorEnd,
                prevClosedEndAbs: pendingBareInt.prevClosedEndAbs,
                priorityHints: pendingBareInt.priorityHints,
                hintEntries: pendingBareInt.hintEntries,
                transformEntries: pendingBareInt.transformEntries,
                ownedTokens: [{ hl: pendingBareInt.hl, token: pendingBareInt.token }],
                originalRaw: pendingBareInt.token.raw,
                openLineNumber: pendingBareInt.hl.lineNumber,
                originalTitle: null,
                prevLockedOpenClosedAt: pendingBareInt.prevLockedOpenClosedAt || null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingBareInt = null;
          }
          if (pendingIntEntry) {
            const evInt = findSourceEvent((e) => e.isInterpolated && e.lineNumber === pendingIntEntry.hl.lineNumber && e.endAbs === sAbs);
            if (evInt && pendingIntEntry.isTarget && !hasAnyBindingOnToken(pendingIntEntry.token, parsed, evInt) && evInt.durationMin > 0) {
              slots.push({
                id: `int-wl@${pendingIntEntry.hl.hour}:${pendingIntEntry.token.raw}:${evInt.startAbs}-${evInt.endAbs}`,
                kind: "whitelist-int",
                startAbs: evInt.startAbs,
                endAbs: evInt.endAbs,
                inheritsPriorEnd: evInt.startAbs < dayBaseAbs,
                prevClosedEndAbs: evInt.startAbs,
                priorityHints: [],
                hintEntries: [],
                transformEntries: [],
                ownedTokens: [{ hl: pendingIntEntry.hl, token: pendingIntEntry.token }],
                originalRaw: pendingIntEntry.token.raw,
                openLineNumber: pendingIntEntry.hl.lineNumber,
                originalTitle: evInt.title,
                prevLockedOpenClosedAt: null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: pendingIntEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(pendingIntEntry.token.raw), startAbs: evInt.startAbs, endAbs: evInt.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: pendingIntEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingIntEntry = null;
          }
          let prevLockedOpenClosedAt = null;
          if (openEntry) {
            const evOpen = findSourceEvent((e) => e.startAbs === openEntry.startAbs && e.endAbs === sAbs);
            if (openEntry.isTarget && evOpen && !hasAnyBindingOnToken(openEntry.token, parsed, evOpen) && evOpen.durationMin > 0) {
              slots.push({
                id: `wl-open@${openEntry.hl.hour}:${openEntry.token.raw}:${evOpen.startAbs}-${evOpen.endAbs}`,
                kind: "whitelist-open",
                startAbs: evOpen.startAbs,
                endAbs: evOpen.endAbs,
                inheritsPriorEnd: false,
                prevClosedEndAbs: openEntry.prevClosedEndAbs ?? null,
                priorityHints: [],
                hintEntries: [],
                transformEntries: [],
                ownedTokens: [{ hl: openEntry.hl, token: openEntry.token }],
                originalRaw: openEntry.token.raw,
                openLineNumber: openEntry.hl.lineNumber,
                originalTitle: evOpen.title,
                prevLockedOpenClosedAt: openEntry.prevLockedOpenClosedAt,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: openEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(openEntry.token.raw), startAbs: evOpen.startAbs, endAbs: evOpen.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: openEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            } else if (!openEntry.isTarget && evOpen) {
              prevLockedOpenClosedAt = { abs: sAbs, openLineNumber: openEntry.hl?.lineNumber ?? null, openToken: openEntry.token };
            }
            openEntry = null;
          }
          notifyNextMainToken(hl, token, sAbs, true);
          const slot = {
            id: `placeholder-range@${hl.hour}:${token.raw}:${sAbs}-${eAbs}`,
            kind: "placeholder-range",
            startAbs: sAbs,
            endAbs: eAbs,
            inheritsPriorEnd: false,
            prevClosedEndAbs: prevLockedOpenClosedAt ? null : lastMainEndAbs,
            priorityHints: pHints,
            hintEntries: hEntries,
            transformEntries: tEntries,
            ownedTokens: [{ hl, token }],
            originalRaw: token.raw,
            openLineNumber: hl.lineNumber,
            originalTitle: null,
            prevLockedOpenClosedAt,
            nextLockedHasExplicitStartAtEnd: false,
            nextLockedInherited: null,
            nextMainRecorded: false,
            companionsToExtract: [],
            isTrailing: false,
            keepTrailingOpen: false,
          };
          slots.push(slot);
          lastTargetSlot = slot;
          lastMainEndAbs = eAbs;
          continue;
        }

        if (pKind === "open") {
          const sAbs = lineBaseAbs + token.actualStartMin;
          if (pendingBareInt) {
            if (sAbs > pendingBareInt.startAbs) {
              slots.push({
                id: `${pendingBareInt.slotKind}@${pendingBareInt.hl.hour}:${pendingBareInt.token.raw}:${pendingBareInt.startAbs}-${sAbs}`,
                kind: pendingBareInt.slotKind,
                startAbs: pendingBareInt.startAbs,
                endAbs: sAbs,
                inheritsPriorEnd: pendingBareInt.inheritsPriorEnd,
                prevClosedEndAbs: pendingBareInt.prevClosedEndAbs,
                priorityHints: pendingBareInt.priorityHints,
                hintEntries: pendingBareInt.hintEntries,
                transformEntries: pendingBareInt.transformEntries,
                ownedTokens: [{ hl: pendingBareInt.hl, token: pendingBareInt.token }],
                originalRaw: pendingBareInt.token.raw,
                openLineNumber: pendingBareInt.hl.lineNumber,
                originalTitle: null,
                prevLockedOpenClosedAt: pendingBareInt.prevLockedOpenClosedAt || null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingBareInt = null;
          }
          if (pendingIntEntry) {
            const evInt = findSourceEvent((e) => e.isInterpolated && e.lineNumber === pendingIntEntry.hl.lineNumber && e.endAbs === sAbs);
            if (evInt && pendingIntEntry.isTarget && !hasAnyBindingOnToken(pendingIntEntry.token, parsed, evInt) && evInt.durationMin > 0) {
              slots.push({
                id: `int-wl@${pendingIntEntry.hl.hour}:${pendingIntEntry.token.raw}:${evInt.startAbs}-${evInt.endAbs}`,
                kind: "whitelist-int",
                startAbs: evInt.startAbs,
                endAbs: evInt.endAbs,
                inheritsPriorEnd: evInt.startAbs < dayBaseAbs,
                prevClosedEndAbs: evInt.startAbs,
                priorityHints: [],
                hintEntries: [],
                transformEntries: [],
                ownedTokens: [{ hl: pendingIntEntry.hl, token: pendingIntEntry.token }],
                originalRaw: pendingIntEntry.token.raw,
                openLineNumber: pendingIntEntry.hl.lineNumber,
                originalTitle: evInt.title,
                prevLockedOpenClosedAt: null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: pendingIntEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(pendingIntEntry.token.raw), startAbs: evInt.startAbs, endAbs: evInt.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: pendingIntEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingIntEntry = null;
          }
          let prevLockedOpenClosedAt = null;
          if (openEntry) {
            const evOpen = findSourceEvent((e) => e.startAbs === openEntry.startAbs && e.endAbs === sAbs);
            if (openEntry.isTarget && evOpen && !hasAnyBindingOnToken(openEntry.token, parsed, evOpen) && evOpen.durationMin > 0) {
              slots.push({
                id: `wl-open@${openEntry.hl.hour}:${openEntry.token.raw}:${evOpen.startAbs}-${evOpen.endAbs}`,
                kind: "whitelist-open",
                startAbs: evOpen.startAbs,
                endAbs: evOpen.endAbs,
                inheritsPriorEnd: false,
                prevClosedEndAbs: openEntry.prevClosedEndAbs ?? null,
                priorityHints: [],
                hintEntries: [],
                transformEntries: [],
                ownedTokens: [{ hl: openEntry.hl, token: openEntry.token }],
                originalRaw: openEntry.token.raw,
                openLineNumber: openEntry.hl.lineNumber,
                originalTitle: evOpen.title,
                prevLockedOpenClosedAt: openEntry.prevLockedOpenClosedAt,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: openEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(openEntry.token.raw), startAbs: evOpen.startAbs, endAbs: evOpen.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: openEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            } else if (!openEntry.isTarget && evOpen) {
              prevLockedOpenClosedAt = { abs: sAbs, openLineNumber: openEntry.hl?.lineNumber ?? null, openToken: openEntry.token };
            }
            openEntry = null;
          }
          notifyNextMainToken(hl, token, sAbs, true);
          lastTargetSlot = null;
          pendingBareInt = {
            hl,
            token,
            placeholderKind: "open",
            slotKind: "placeholder-open",
            startAbs: sAbs,
            inheritsPriorEnd: false,
            prevClosedEndAbs: prevLockedOpenClosedAt ? null : lastMainEndAbs,
            prevLockedOpenClosedAt,
            priorityHints: pHints,
            hintEntries: hEntries,
            transformEntries: tEntries,
          };
          continue;
        }

        if (pKind === "end") {
          notifyNextMainToken(hl, token, null, false);
          if (!openEntry && !pendingIntEntry && !pendingBareInt) {
            const startAbs = hint.startAbs;
            const inheritsPriorEnd = startAbs < dayBaseAbs;
            const prevClosedEndAbs = lastMainEndAbs === startAbs ? startAbs : null;
            const eAbs = lineBaseAbs + token.actualEndMin;
            if (eAbs > startAbs) {
              const slot = {
                id: `placeholder-end@${hl.hour}:${token.raw}:${startAbs}-${eAbs}`,
                kind: "placeholder-end",
                startAbs,
                endAbs: eAbs,
                inheritsPriorEnd,
                prevClosedEndAbs,
                priorityHints: pHints,
                hintEntries: hEntries,
                transformEntries: tEntries,
                ownedTokens: [{ hl, token }],
                originalRaw: token.raw,
                openLineNumber: hl.lineNumber,
                originalTitle: null,
                prevLockedOpenClosedAt: null,
                nextLockedHasExplicitStartAtEnd: false,
                nextLockedInherited: null,
                nextMainRecorded: false,
                companionsToExtract: [],
                isTrailing: false,
                keepTrailingOpen: false,
              };
              slots.push(slot);
              lastTargetSlot = slot;
              lastMainEndAbs = eAbs;
            }
          }
          continue;
        }

        // Bare int or int{...}
        notifyNextMainToken(hl, token, null, false);
        if (!openEntry && !pendingIntEntry && !pendingBareInt) {
          const startAbs = hint.startAbs;
          const inheritsPriorEnd = startAbs < dayBaseAbs;
          const prevClosedEndAbs = lastMainEndAbs === startAbs ? startAbs : null;
          pendingBareInt = {
            hl,
            token,
            placeholderKind: "bare-int",
            slotKind: "bare-int",
            startAbs,
            inheritsPriorEnd,
            prevClosedEndAbs,
            prevLockedOpenClosedAt: null,
            priorityHints: pHints,
            hintEntries: hEntries,
            transformEntries: tEntries,
          };
        }
        continue;
      }

      // 2) Bare range / bare start paired downward
      if (token.kind === "warning") {
        const downPair = parsed.downPairs.byBareToken.get(token);
        if (!downPair) continue;
        const mRange = /^([0-5]\d)\.([0-5]\d)$/.exec(token.raw);
        const mStart = !mRange ? /^([0-5]\d)$/.exec(token.raw) : null;
        if (mRange) {
          const sAbs = lineBaseAbs + Number(mRange[1]);
          const eAbs = lineBaseAbs + Number(mRange[2]);
          if (pendingBareInt) {
            if (sAbs > pendingBareInt.startAbs) {
              const sk = pendingBareInt.slotKind || "bare-int";
              const slot = {
                id: `${sk}@${pendingBareInt.hl.hour}:${pendingBareInt.token.raw}:${pendingBareInt.startAbs}-${sAbs}`,
                kind: sk,
                startAbs: pendingBareInt.startAbs,
                endAbs: sAbs,
                inheritsPriorEnd: pendingBareInt.inheritsPriorEnd,
                prevClosedEndAbs: pendingBareInt.prevClosedEndAbs,
                priorityHints: pendingBareInt.priorityHints,
                hintEntries: pendingBareInt.hintEntries,
                transformEntries: pendingBareInt.transformEntries || [],
                ownedTokens: [{ hl: pendingBareInt.hl, token: pendingBareInt.token }],
                originalRaw: pendingBareInt.token.raw,
                openLineNumber: pendingBareInt.hl.lineNumber,
                originalTitle: null,
                prevLockedOpenClosedAt: pendingBareInt.prevLockedOpenClosedAt || null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: [],
                isTrailing: false,
                keepTrailingOpen: false,
              };
              slots.push(slot);
            }
            pendingBareInt = null;
          }
          if (pendingIntEntry) {
            const evInt = findSourceEvent((e) => e.isInterpolated && e.lineNumber === pendingIntEntry.hl.lineNumber && e.endAbs === sAbs);
            if (evInt && pendingIntEntry.isTarget && !hasAnyBindingOnToken(pendingIntEntry.token, parsed, evInt) && evInt.durationMin > 0) {
              const slot = {
                id: `int-wl@${pendingIntEntry.hl.hour}:${pendingIntEntry.token.raw}:${evInt.startAbs}-${evInt.endAbs}`,
                kind: "whitelist-int",
                startAbs: evInt.startAbs,
                endAbs: evInt.endAbs,
                inheritsPriorEnd: evInt.startAbs < dayBaseAbs,
                prevClosedEndAbs: evInt.startAbs,
                priorityHints: [],
                hintEntries: [],
                ownedTokens: [{ hl: pendingIntEntry.hl, token: pendingIntEntry.token }],
                originalRaw: pendingIntEntry.token.raw,
                openLineNumber: pendingIntEntry.hl.lineNumber,
                originalTitle: evInt.title,
                prevLockedOpenClosedAt: null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: pendingIntEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(pendingIntEntry.token.raw), startAbs: evInt.startAbs, endAbs: evInt.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: pendingIntEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              };
              slots.push(slot);
            }
            pendingIntEntry = null;
          }
          if (openEntry) {
            const evOpen = findSourceEvent((e) => e.startAbs === openEntry.startAbs && e.endAbs === sAbs);
            if (openEntry.isTarget && evOpen && !hasAnyBindingOnToken(openEntry.token, parsed, evOpen) && evOpen.durationMin > 0) {
              const slot = {
                id: `wl-open@${openEntry.hl.hour}:${openEntry.token.raw}:${evOpen.startAbs}-${evOpen.endAbs}`,
                kind: "whitelist-open",
                startAbs: evOpen.startAbs,
                endAbs: evOpen.endAbs,
                inheritsPriorEnd: false,
                prevClosedEndAbs: openEntry.prevClosedEndAbs ?? null,
                priorityHints: [],
                hintEntries: [],
                ownedTokens: [{ hl: openEntry.hl, token: openEntry.token }],
                originalRaw: openEntry.token.raw,
                openLineNumber: openEntry.hl.lineNumber,
                originalTitle: evOpen.title,
                prevLockedOpenClosedAt: openEntry.prevLockedOpenClosedAt,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: openEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(openEntry.token.raw), startAbs: evOpen.startAbs, endAbs: evOpen.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: openEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              };
              slots.push(slot);
            }
            openEntry = null;
          }
          notifyNextMainToken(hl, token, sAbs, true);
          findSourceEvent((e) => e.lineNumber === hl.lineNumber && e.startAbs === sAbs && e.endAbs === eAbs);
          lastMainEndAbs = eAbs;
        } else if (mStart) {
          const sAbs = lineBaseAbs + Number(mStart[1]);
          if (pendingBareInt) {
            if (sAbs > pendingBareInt.startAbs) {
              const sk = pendingBareInt.slotKind || "bare-int";
              slots.push({
                id: `${sk}@${pendingBareInt.hl.hour}:${pendingBareInt.token.raw}:${pendingBareInt.startAbs}-${sAbs}`,
                kind: sk,
                startAbs: pendingBareInt.startAbs,
                endAbs: sAbs,
                inheritsPriorEnd: pendingBareInt.inheritsPriorEnd,
                prevClosedEndAbs: pendingBareInt.prevClosedEndAbs,
                priorityHints: pendingBareInt.priorityHints,
                hintEntries: pendingBareInt.hintEntries,
                transformEntries: pendingBareInt.transformEntries || [],
                ownedTokens: [{ hl: pendingBareInt.hl, token: pendingBareInt.token }],
                originalRaw: pendingBareInt.token.raw,
                openLineNumber: pendingBareInt.hl.lineNumber,
                originalTitle: null,
                prevLockedOpenClosedAt: pendingBareInt.prevLockedOpenClosedAt || null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingBareInt = null;
          }
          if (pendingIntEntry) {
            const evInt = findSourceEvent((e) => e.isInterpolated && e.lineNumber === pendingIntEntry.hl.lineNumber && e.endAbs === sAbs);
            if (evInt && pendingIntEntry.isTarget && !hasAnyBindingOnToken(pendingIntEntry.token, parsed, evInt) && evInt.durationMin > 0) {
              slots.push({
                id: `int-wl@${pendingIntEntry.hl.hour}:${pendingIntEntry.token.raw}:${evInt.startAbs}-${evInt.endAbs}`,
                kind: "whitelist-int",
                startAbs: evInt.startAbs,
                endAbs: evInt.endAbs,
                inheritsPriorEnd: evInt.startAbs < dayBaseAbs,
                prevClosedEndAbs: evInt.startAbs,
                priorityHints: [],
                hintEntries: [],
                ownedTokens: [{ hl: pendingIntEntry.hl, token: pendingIntEntry.token }],
                originalRaw: pendingIntEntry.token.raw,
                openLineNumber: pendingIntEntry.hl.lineNumber,
                originalTitle: evInt.title,
                prevLockedOpenClosedAt: null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: pendingIntEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(pendingIntEntry.token.raw), startAbs: evInt.startAbs, endAbs: evInt.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: pendingIntEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingIntEntry = null;
          }
          let prevLockedOpenClosedAt = null;
          if (openEntry) {
            const evOpen = findSourceEvent((e) => e.startAbs === openEntry.startAbs && e.endAbs === sAbs);
            if (openEntry.isTarget && evOpen && !hasAnyBindingOnToken(openEntry.token, parsed, evOpen) && evOpen.durationMin > 0) {
              slots.push({
                id: `wl-open@${openEntry.hl.hour}:${openEntry.token.raw}:${evOpen.startAbs}-${evOpen.endAbs}`,
                kind: "whitelist-open",
                startAbs: evOpen.startAbs,
                endAbs: evOpen.endAbs,
                inheritsPriorEnd: false,
                prevClosedEndAbs: openEntry.prevClosedEndAbs ?? null,
                priorityHints: [],
                hintEntries: [],
                ownedTokens: [{ hl: openEntry.hl, token: openEntry.token }],
                originalRaw: openEntry.token.raw,
                openLineNumber: openEntry.hl.lineNumber,
                originalTitle: evOpen.title,
                prevLockedOpenClosedAt: openEntry.prevLockedOpenClosedAt,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: openEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(openEntry.token.raw), startAbs: evOpen.startAbs, endAbs: evOpen.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: openEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            } else if (!openEntry.isTarget && evOpen) {
              prevLockedOpenClosedAt = { abs: sAbs, openLineNumber: openEntry.hl?.lineNumber ?? null, openToken: openEntry.token };
            }
            openEntry = null;
          }
          notifyNextMainToken(hl, token, sAbs, true);
          openEntry = {
            fromPrevDay: false,
            isBareStart: true,
            bareClosedByNamedEvent: downPair.planToken?.kind === "event",
            startAbs: sAbs,
            title: downPair.title || "",
            linkMarker: null,
            isTarget: false,
            hl,
            token,
            prevLockedOpenClosedAt,
            prevClosedEndAbs: prevLockedOpenClosedAt ? null : lastMainEndAbs,
          };
        }
        continue;
      }

      // 3) Interpolated named event `intTitle` or omitted-start minute group `{A10m/B5m}`
      if (token.kind === "interpolated") {
        pendingBareInt = null;
        notifyNextMainToken(hl, token, null, false);
        if (pendingIntEntry || openEntry || lastMainEndAbs == null) {
          pendingIntEntry = null;
          continue;
        }
        const resolvedTitle = getResolvedTitle(token);
        if (token.implicitBrace) {
          openEntry = {
            fromPrevDay: lastMainEndAbs < dayBaseAbs,
            startAbs: lastMainEndAbs,
            title: resolvedTitle,
            linkMarker: token.linkMarker || null,
            isTarget: false,
            hl,
            token,
            prevLockedOpenClosedAt: null,
            prevClosedEndAbs: lastMainEndAbs,
          };
          continue;
        }
        const isTarget =
          !token.minuteParts &&
          matchesWhitelist(resolvedTitle, whitelistSet) &&
          !hasAnyBindingOnToken(token, parsed, null);
        pendingIntEntry = { hl, token, startAbs: lastMainEndAbs, isTarget, title: resolvedTitle };
        continue;
      }

      // 4) Close-only `.mm`
      if (token.kind === "close-only") {
        const endAbs = lineBaseAbs + token.endMin;
        if (!openEntry && pendingBareInt?.placeholderKind === "open") {
          if (endAbs > pendingBareInt.startAbs) {
            const slot = {
              id: `placeholder-open-close@${pendingBareInt.hl.hour}:${pendingBareInt.token.raw}:${pendingBareInt.startAbs}-${endAbs}`,
              kind: "placeholder-open-close",
              startAbs: pendingBareInt.startAbs,
              endAbs,
              inheritsPriorEnd: false,
              prevClosedEndAbs: pendingBareInt.prevClosedEndAbs,
              priorityHints: pendingBareInt.priorityHints,
              hintEntries: pendingBareInt.hintEntries,
              transformEntries: pendingBareInt.transformEntries || [],
              ownedTokens: [
                { hl: pendingBareInt.hl, token: pendingBareInt.token },
                { hl, token },
              ],
              originalRaw: pendingBareInt.token.raw + " -> " + token.raw,
              openLineNumber: pendingBareInt.hl.lineNumber,
              originalTitle: null,
              prevLockedOpenClosedAt: pendingBareInt.prevLockedOpenClosedAt || null,
              nextLockedHasExplicitStartAtEnd: false,
              nextLockedInherited: null,
              nextMainRecorded: false,
              companionsToExtract: [],
              isTrailing: false,
              keepTrailingOpen: false,
            };
            slots.push(slot);
            lastTargetSlot = slot;
            lastMainEndAbs = endAbs;
          }
          pendingBareInt = null;
          continue;
        }
        pendingBareInt = null;
        if (openEntry) {
          const evOpen = findSourceEvent((e) => e.startAbs === openEntry.startAbs && e.endAbs === endAbs && e.closeLineNumber === hl.lineNumber);
          if (evOpen) {
            if (openEntry.isTarget && !hasAnyBindingOnToken(openEntry.token, parsed, evOpen) && !hasAnyBindingOnToken(token, parsed, null) && evOpen.durationMin > 0) {
              const slot = {
                id: `wl-open-close@${openEntry.hl.hour}:${openEntry.token.raw}:${evOpen.startAbs}-${evOpen.endAbs}`,
                kind: "whitelist-open-close",
                startAbs: evOpen.startAbs,
                endAbs: evOpen.endAbs,
                inheritsPriorEnd: false,
                prevClosedEndAbs: openEntry.prevClosedEndAbs ?? null,
                priorityHints: [],
                hintEntries: [],
                ownedTokens: [
                  { hl: openEntry.hl, token: openEntry.token },
                  { hl, token },
                ],
                originalRaw: openEntry.token.raw + " -> " + token.raw,
                openLineNumber: openEntry.hl.lineNumber,
                originalTitle: evOpen.title,
                prevLockedOpenClosedAt: openEntry.prevLockedOpenClosedAt,
                nextLockedHasExplicitStartAtEnd: false,
                nextLockedInherited: null,
                nextMainRecorded: false,
                companionsToExtract: openEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(openEntry.token.raw), startAbs: evOpen.startAbs, endAbs: evOpen.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: openEntry.token, ownerCloseToken: token }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              };
              slots.push(slot);
              lastTargetSlot = slot;
            }
            openEntry = null;
            lastMainEndAbs = endAbs;
          }
        } else if (parsed.downPairs.byBareToken.has(token)) {
          notifyNextMainToken(hl, token, null, false);
          const evBareClose = findSourceEvent((e) => e.lineNumber === hl.lineNumber && e.endAbs === endAbs);
          if (evBareClose) {
            lastMainEndAbs = endAbs;
          }
        }
        continue;
      }

      // 5) Event token (`mm.mmTitle`, `mmTitle`, `.mmTitle`)
      if (token.kind === "event") {
        // 5a) Explicit range `mm.mmTitle`
        if (token.actualStartMin != null && token.actualEndMin != null) {
          const sAbs = lineBaseAbs + token.actualStartMin;
          const eAbs = lineBaseAbs + token.actualEndMin;
          const evSelf = findSourceEvent((e) => e.lineNumber === hl.lineNumber && e.startAbs === sAbs && e.endAbs === eAbs);
          if (!evSelf) continue; // invalid/skipped by parser

          if (pendingBareInt) {
            if (sAbs > pendingBareInt.startAbs) {
              const sk = pendingBareInt.slotKind || "bare-int";
              slots.push({
                id: `${sk}@${pendingBareInt.hl.hour}:${pendingBareInt.token.raw}:${pendingBareInt.startAbs}-${sAbs}`,
                kind: sk,
                startAbs: pendingBareInt.startAbs,
                endAbs: sAbs,
                inheritsPriorEnd: pendingBareInt.inheritsPriorEnd,
                prevClosedEndAbs: pendingBareInt.prevClosedEndAbs,
                priorityHints: pendingBareInt.priorityHints,
                hintEntries: pendingBareInt.hintEntries,
                transformEntries: pendingBareInt.transformEntries || [],
                ownedTokens: [{ hl: pendingBareInt.hl, token: pendingBareInt.token }],
                originalRaw: pendingBareInt.token.raw,
                openLineNumber: pendingBareInt.hl.lineNumber,
                originalTitle: null,
                prevLockedOpenClosedAt: pendingBareInt.prevLockedOpenClosedAt || null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingBareInt = null;
          }
          if (pendingIntEntry) {
            const evInt = findSourceEvent((e) => e.isInterpolated && e.lineNumber === pendingIntEntry.hl.lineNumber && e.endAbs === sAbs);
            if (evInt && pendingIntEntry.isTarget && !hasAnyBindingOnToken(pendingIntEntry.token, parsed, evInt) && evInt.durationMin > 0) {
              slots.push({
                id: `int-wl@${pendingIntEntry.hl.hour}:${pendingIntEntry.token.raw}:${evInt.startAbs}-${evInt.endAbs}`,
                kind: "whitelist-int",
                startAbs: evInt.startAbs,
                endAbs: evInt.endAbs,
                inheritsPriorEnd: evInt.startAbs < dayBaseAbs,
                prevClosedEndAbs: evInt.startAbs,
                priorityHints: [],
                hintEntries: [],
                ownedTokens: [{ hl: pendingIntEntry.hl, token: pendingIntEntry.token }],
                originalRaw: pendingIntEntry.token.raw,
                openLineNumber: pendingIntEntry.hl.lineNumber,
                originalTitle: evInt.title,
                prevLockedOpenClosedAt: null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: pendingIntEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(pendingIntEntry.token.raw), startAbs: evInt.startAbs, endAbs: evInt.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: pendingIntEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingIntEntry = null;
          }

          let prevLockedOpenClosedAt = null;
          if (openEntry) {
            const evOpen = findSourceEvent((e) => e.startAbs === openEntry.startAbs && e.endAbs === sAbs);
            if (openEntry.isTarget && evOpen && !hasAnyBindingOnToken(openEntry.token, parsed, evOpen) && evOpen.durationMin > 0) {
              slots.push({
                id: `wl-open@${openEntry.hl.hour}:${openEntry.token.raw}:${evOpen.startAbs}-${evOpen.endAbs}`,
                kind: "whitelist-open",
                startAbs: evOpen.startAbs,
                endAbs: evOpen.endAbs,
                inheritsPriorEnd: false,
                prevClosedEndAbs: openEntry.prevClosedEndAbs ?? null,
                priorityHints: [],
                hintEntries: [],
                ownedTokens: [{ hl: openEntry.hl, token: openEntry.token }],
                originalRaw: openEntry.token.raw,
                openLineNumber: openEntry.hl.lineNumber,
                originalTitle: evOpen.title,
                prevLockedOpenClosedAt: openEntry.prevLockedOpenClosedAt,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: openEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(openEntry.token.raw), startAbs: evOpen.startAbs, endAbs: evOpen.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: openEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            } else if (!openEntry.isTarget && evOpen) {
              prevLockedOpenClosedAt = { abs: sAbs, openLineNumber: openEntry.hl?.lineNumber ?? null, openToken: openEntry.token };
            }
            openEntry = null;
          }

          notifyNextMainToken(hl, token, sAbs, true);

          const isTarget =
            !token.minuteParts &&
            evSelf.durationMin > 0 &&
            matchesWhitelist(evSelf.title, whitelistSet) &&
            !hasAnyBindingOnToken(token, parsed, evSelf);

          if (isTarget) {
            const slot = {
              id: `wl-range@${hl.hour}:${token.raw}:${evSelf.startAbs}-${evSelf.endAbs}`,
              kind: "whitelist-range",
              startAbs: evSelf.startAbs,
              endAbs: evSelf.endAbs,
              inheritsPriorEnd: false,
              prevClosedEndAbs: prevLockedOpenClosedAt ? null : lastMainEndAbs,
              priorityHints: [],
              hintEntries: [],
              ownedTokens: [{ hl, token }],
              originalRaw: token.raw,
              openLineNumber: hl.lineNumber,
              originalTitle: evSelf.title,
              prevLockedOpenClosedAt,
              nextLockedHasExplicitStartAtEnd: false,
              nextLockedInherited: null,
              nextMainRecorded: false,
              companionsToExtract: token.companions?.length
                ? [{ suffix: extractCompanionSuffix(token.raw), startAbs: evSelf.startAbs, endAbs: evSelf.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: token, ownerCloseToken: null }]
                : [],
              isTrailing: false,
              keepTrailingOpen: false,
            };
            slots.push(slot);
            lastTargetSlot = slot;
          } else {
            lastTargetSlot = null;
          }

          lastMainEndAbs = eAbs;
          continue;
        }

        // 5b) Open start `mmTitle`
        if (token.actualStartMin != null && token.actualEndMin == null) {
          const sAbs = lineBaseAbs + token.actualStartMin;
          // Verify token wasn't rejected by parser overlap warning
          const rejected = parsed.warnings.some(
            (w) => w.lineNumber === hl.lineNumber && w.raw === token.raw && w.reason.includes("已跳过")
          );
          if (rejected) continue;

          if (pendingBareInt) {
            if (sAbs > pendingBareInt.startAbs) {
              const sk = pendingBareInt.slotKind || "bare-int";
              slots.push({
                id: `${sk}@${pendingBareInt.hl.hour}:${pendingBareInt.token.raw}:${pendingBareInt.startAbs}-${sAbs}`,
                kind: sk,
                startAbs: pendingBareInt.startAbs,
                endAbs: sAbs,
                inheritsPriorEnd: pendingBareInt.inheritsPriorEnd,
                prevClosedEndAbs: pendingBareInt.prevClosedEndAbs,
                priorityHints: pendingBareInt.priorityHints,
                hintEntries: pendingBareInt.hintEntries,
                transformEntries: pendingBareInt.transformEntries || [],
                ownedTokens: [{ hl: pendingBareInt.hl, token: pendingBareInt.token }],
                originalRaw: pendingBareInt.token.raw,
                openLineNumber: pendingBareInt.hl.lineNumber,
                originalTitle: null,
                prevLockedOpenClosedAt: pendingBareInt.prevLockedOpenClosedAt || null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingBareInt = null;
          }
          if (pendingIntEntry) {
            const evInt = findSourceEvent((e) => e.isInterpolated && e.lineNumber === pendingIntEntry.hl.lineNumber && e.endAbs === sAbs);
            if (evInt && pendingIntEntry.isTarget && !hasAnyBindingOnToken(pendingIntEntry.token, parsed, evInt) && evInt.durationMin > 0) {
              slots.push({
                id: `int-wl@${pendingIntEntry.hl.hour}:${pendingIntEntry.token.raw}:${evInt.startAbs}-${evInt.endAbs}`,
                kind: "whitelist-int",
                startAbs: evInt.startAbs,
                endAbs: evInt.endAbs,
                inheritsPriorEnd: evInt.startAbs < dayBaseAbs,
                prevClosedEndAbs: evInt.startAbs,
                priorityHints: [],
                hintEntries: [],
                ownedTokens: [{ hl: pendingIntEntry.hl, token: pendingIntEntry.token }],
                originalRaw: pendingIntEntry.token.raw,
                openLineNumber: pendingIntEntry.hl.lineNumber,
                originalTitle: evInt.title,
                prevLockedOpenClosedAt: null,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: pendingIntEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(pendingIntEntry.token.raw), startAbs: evInt.startAbs, endAbs: evInt.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: pendingIntEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            }
            pendingIntEntry = null;
          }

          let prevLockedOpenClosedAt = null;
          if (openEntry) {
            const evOpen = findSourceEvent((e) => e.startAbs === openEntry.startAbs && e.endAbs === sAbs);
            if (openEntry.isTarget && evOpen && !hasAnyBindingOnToken(openEntry.token, parsed, evOpen) && evOpen.durationMin > 0) {
              slots.push({
                id: `wl-open@${openEntry.hl.hour}:${openEntry.token.raw}:${evOpen.startAbs}-${evOpen.endAbs}`,
                kind: "whitelist-open",
                startAbs: evOpen.startAbs,
                endAbs: evOpen.endAbs,
                inheritsPriorEnd: false,
                prevClosedEndAbs: openEntry.prevClosedEndAbs ?? null,
                priorityHints: [],
                hintEntries: [],
                ownedTokens: [{ hl: openEntry.hl, token: openEntry.token }],
                originalRaw: openEntry.token.raw,
                openLineNumber: openEntry.hl.lineNumber,
                originalTitle: evOpen.title,
                prevLockedOpenClosedAt: openEntry.prevLockedOpenClosedAt,
                nextLockedToken: { hl, token },
                nextLockedHasExplicitStartAtEnd: true,
                nextLockedInherited: null,
                nextMainRecorded: true,
                companionsToExtract: openEntry.token.companions?.length
                  ? [{ suffix: extractCompanionSuffix(openEntry.token.raw), startAbs: evOpen.startAbs, endAbs: evOpen.endAbs, isOpenEnd: false, closedEarlierOpen: false, ownerOpenToken: openEntry.token, ownerCloseToken: null }]
                  : [],
                isTrailing: false,
                keepTrailingOpen: false,
              });
            } else if (!openEntry.isTarget && evOpen) {
              prevLockedOpenClosedAt = { abs: sAbs, openLineNumber: openEntry.hl?.lineNumber ?? null, openToken: openEntry.token };
            }
            openEntry = null;
          }

          notifyNextMainToken(hl, token, sAbs, true);
          lastTargetSlot = null;

          const resolvedTitle = getResolvedTitle(token);
          const isTarget =
            !token.minuteParts &&
            matchesWhitelist(resolvedTitle, whitelistSet) &&
            !hasAnyBindingOnToken(token, parsed, null);

          openEntry = {
            fromPrevDay: false,
            startAbs: sAbs,
            title: resolvedTitle,
            linkMarker: token.linkMarker || null,
            isTarget,
            hl,
            token,
            prevLockedOpenClosedAt,
            prevClosedEndAbs: prevLockedOpenClosedAt ? null : lastMainEndAbs,
          };
          continue;
        }

        // 5c) Single-point end `.mmTitle`
        if (token.actualStartMin == null && token.actualEndMin != null) {
          pendingBareInt = null;
          const endAbs = lineBaseAbs + token.actualEndMin;
          const resolvedTitle = getResolvedTitle(token);
          const markerCompatible =
            !openEntry?.linkMarker || !token.linkMarker || openEntry.linkMarker === token.linkMarker;
          const bothSleep = Boolean(openEntry && isSleepTitleLocal(openEntry.title) && isSleepTitleLocal(resolvedTitle));
          const closesNamedPending = Boolean(
            openEntry && (openEntry.isBareStart || bothSleep || (markerCompatible && openEntry.title === resolvedTitle))
          );

          if (closesNamedPending) {
            const evClosed = findSourceEvent((e) => e.startAbs === openEntry.startAbs && e.endAbs === endAbs && e.closeLineNumber === hl.lineNumber);
            if (evClosed) {
              const isRegularNamedTarget = Boolean(
                openEntry.isTarget &&
                !hasAnyBindingOnToken(openEntry.token, parsed, evClosed) &&
                !hasAnyBindingOnToken(token, parsed, null)
              );
              const isUnplannedBareNamedTarget = Boolean(
                openEntry.isBareStart &&
                openEntry.bareClosedByNamedEvent &&
                !token.minuteParts &&
                matchesWhitelist(evClosed.title, whitelistSet) &&
                !hasAnyBindingOnToken(token, parsed, evClosed)
              );
              if (
                !openEntry.fromPrevDay &&
                (isRegularNamedTarget || isUnplannedBareNamedTarget) &&
                evClosed.durationMin > 0
              ) {
                const comps = [];
                if (openEntry.token?.companions?.length) {
                  comps.push({
                    suffix: extractCompanionSuffix(openEntry.token.raw),
                    startAbs: evClosed.startAbs,
                    endAbs: evClosed.endAbs,
                    isOpenEnd: false,
                    closedEarlierOpen: false,
                    ownerOpenToken: openEntry.token,
                    ownerCloseToken: token,
                  });
                }
                if (token.companions?.length) {
                  const compCloseEv = parsed.sourceEvents.find(
                    (e) => e.isCompanion && e.closeLineNumber === hl.lineNumber && e.endAbs === endAbs
                  );
                  comps.push({
                    suffix: extractCompanionSuffix(token.raw),
                    startAbs: evClosed.startAbs,
                    endAbs: evClosed.endAbs,
                    isOpenEnd: false,
                    closedEarlierOpen: Boolean(compCloseEv && compCloseEv.startAbs !== evClosed.startAbs),
                    ownerOpenToken: openEntry.token,
                    ownerCloseToken: token,
                  });
                }
                const slot = {
                  id: `wl-named-close@${openEntry.hl.hour}:${openEntry.token.raw}:${evClosed.startAbs}-${evClosed.endAbs}`,
                  kind: "whitelist-open-close",
                  startAbs: evClosed.startAbs,
                  endAbs: evClosed.endAbs,
                  inheritsPriorEnd: false,
                  prevClosedEndAbs: openEntry.prevClosedEndAbs ?? null,
                  priorityHints: [],
                  hintEntries: [],
                  ownedTokens: [
                    { hl: openEntry.hl, token: openEntry.token },
                    { hl, token },
                  ],
                  originalRaw: openEntry.token.raw + " -> " + token.raw,
                  openLineNumber: openEntry.hl.lineNumber,
                  originalTitle: evClosed.title,
                  prevLockedOpenClosedAt: openEntry.prevLockedOpenClosedAt,
                  nextLockedHasExplicitStartAtEnd: false,
                  nextLockedInherited: null,
                  nextMainRecorded: false,
                  companionsToExtract: comps,
                  isTrailing: false,
                  keepTrailingOpen: false,
                };
                slots.push(slot);
                lastTargetSlot = slot;
              } else {
                lastTargetSlot = null;
              }
              openEntry = null;
              lastMainEndAbs = endAbs;
            }
            continue;
          }

          // Inherited end `.mmTitle`
          const evPoint = findSourceEvent((e) => e.lineNumber === hl.lineNumber && e.endAbs === endAbs && e.title === resolvedTitle);
          if (!evPoint) continue;

          notifyNextMainToken(hl, token, null, false);
          openEntry = null;
          pendingIntEntry = null;

          const isTarget =
            !token.minuteParts &&
            evPoint.hasReliableStart &&
            evPoint.durationMin > 0 &&
            matchesWhitelist(evPoint.title, whitelistSet) &&
            !hasAnyBindingOnToken(token, parsed, evPoint);

          if (isTarget) {
            const comps = [];
            if (token.companions?.length) {
              const compCloseEv = parsed.sourceEvents.find(
                (e) => e.isCompanion && e.closeLineNumber === hl.lineNumber && e.endAbs === endAbs
              );
              comps.push({
                suffix: extractCompanionSuffix(token.raw),
                startAbs: evPoint.startAbs,
                endAbs: evPoint.endAbs,
                isOpenEnd: false,
                closedEarlierOpen: Boolean(compCloseEv && compCloseEv.startAbs !== evPoint.startAbs),
                ownerOpenToken: token,
                ownerCloseToken: token,
              });
            }
            const slot = {
              id: `wl-dot@${hl.hour}:${token.raw}:${evPoint.startAbs}-${evPoint.endAbs}`,
              kind: "whitelist-dot",
              startAbs: evPoint.startAbs,
              endAbs: evPoint.endAbs,
              inheritsPriorEnd: evPoint.startAbs < dayBaseAbs,
              prevClosedEndAbs: evPoint.startAbs,
              priorityHints: [],
              hintEntries: [],
              ownedTokens: [{ hl, token }],
              originalRaw: token.raw,
              openLineNumber: hl.lineNumber,
              originalTitle: evPoint.title,
              prevLockedOpenClosedAt: null,
              nextLockedHasExplicitStartAtEnd: false,
              nextLockedInherited: null,
              nextMainRecorded: false,
              companionsToExtract: comps,
              isTrailing: false,
              keepTrailingOpen: false,
            };
            slots.push(slot);
            lastTargetSlot = slot;
          } else {
            lastTargetSlot = null;
          }

          lastMainEndAbs = endAbs;
        }
      }
    }
  }

  // End-of-day trailing bare int / trailing open placeholder / trailing unclosed whitelist single-point (1c + Hardship #5)
  if (pendingBareInt && latestLedgerActiveAbsMin != null) {
    const endAbs = Math.min(latestLedgerActiveAbsMin, dayBaseAbs + 1439);
    if (endAbs > pendingBareInt.startAbs) {
      const tailKind = pendingBareInt.placeholderKind === "open" ? "placeholder-open-trailing" : "bare-int-trailing";
      slots.push({
        id: `${tailKind}@${pendingBareInt.hl.hour}:${pendingBareInt.token.raw}:${pendingBareInt.startAbs}`,
        kind: tailKind,
        startAbs: pendingBareInt.startAbs,
        endAbs,
        inheritsPriorEnd: pendingBareInt.inheritsPriorEnd,
        prevClosedEndAbs: pendingBareInt.prevClosedEndAbs,
        priorityHints: pendingBareInt.priorityHints,
        hintEntries: pendingBareInt.hintEntries,
        transformEntries: pendingBareInt.transformEntries || [],
        ownedTokens: [{ hl: pendingBareInt.hl, token: pendingBareInt.token }],
        originalRaw: pendingBareInt.token.raw,
        openLineNumber: pendingBareInt.hl.lineNumber,
        originalTitle: null,
        prevLockedOpenClosedAt: pendingBareInt.prevLockedOpenClosedAt || null,
        nextLockedHasExplicitStartAtEnd: false,
        nextLockedInherited: null,
        nextMainRecorded: true,
        companionsToExtract: [],
        isTrailing: true,
        keepTrailingOpen: false,
      });
    }
  } else if (
    openEntry &&
    !openEntry.fromPrevDay &&
    openEntry.isTarget &&
    parsed.carry?.open &&
    !hasAnyBindingOnToken(openEntry.token, parsed, null) &&
    parsed.carry.open.planStartMin == null &&
    parsed.carry.open.planEndMin == null &&
    parsed.carry.open.linkedPlanStartAbs == null &&
    parsed.carry.open.linkedPlanEndAbs == null &&
    !parsed.carry.open.linkMarker
  ) {
    const nextConsumesOpen = checkNextDayConsumesOpen(nextContent, nextDate, parsed.carry, date);
    const maxEndAbs = nextConsumesOpen
      ? dayBaseAbs + 1440
      : latestLedgerActiveAbsMin != null
        ? Math.min(latestLedgerActiveAbsMin, dayBaseAbs + 1439)
        : openEntry.startAbs;
    if (maxEndAbs > openEntry.startAbs) {
      slots.push({
        id: `wl-tail-open@${openEntry.hl.hour}:${openEntry.token.raw}:${openEntry.startAbs}`,
        kind: "whitelist-trailing-open",
        startAbs: openEntry.startAbs,
        endAbs: maxEndAbs,
        inheritsPriorEnd: false,
        prevClosedEndAbs: openEntry.prevClosedEndAbs ?? null,
        priorityHints: [],
        hintEntries: [],
        ownedTokens: [{ hl: openEntry.hl, token: openEntry.token }],
        originalRaw: openEntry.token.raw,
        openLineNumber: openEntry.hl.lineNumber,
        originalTitle: openEntry.title,
        prevLockedOpenClosedAt: openEntry.prevLockedOpenClosedAt,
        nextLockedHasExplicitStartAtEnd: false,
        nextLockedInherited: null,
        nextMainRecorded: true,
        companionsToExtract: openEntry.token.companions?.length
          ? [{ suffix: extractCompanionSuffix(openEntry.token.raw), startAbs: openEntry.startAbs, endAbs: null, isOpenEnd: true, closedEarlierOpen: false, ownerOpenToken: openEntry.token, ownerCloseToken: null }]
          : [],
        isTrailing: true,
        keepTrailingOpen: nextConsumesOpen,
      });
    }
  }

  // A malformed open may delimit the preceding slot and consume a close,
  // but it must never become a reconciliation target.
  const eligible = slots.filter((slot) => !slot.ownedTokens.some(({ token }) => parsed.skippedTokens.has(token)));
  return { fm, section, hourLines, parsed, slots: eligible };
}

/**
 * Resolves `int{A,B,C}` priority hints with variable expansion and 4-tier matching:
 * - Index i (0..K-1, duplicates use last position) gets rank = i + 1 (bottom -> top)
 * - Unmentioned activities get rank = K + 1 (strictly highest!)
 * - Named match (1. exact full -> 2. main title) strictly outranks 3. device generic ("电脑"/"手机")
 * - Emits explicit zero-hit warnings when a hint has 0s in raw dual-device ledgers for the slot.
 */
function buildPriorityEvaluator(slot, parsed, combinedPc, combinedMob, baseShiftAbsSec, slotStartAbsSec, slotEndAbsSec, dayBaseAbs) {
  const rawEntries = slot.hintEntries?.length
    ? slot.hintEntries.map((entry) => ({
        raw: entry.varRefRaw ? entry.varRefRaw + (entry.varRefSep || "") + (entry.varRefSub || "") : entry.title,
        resolved: parsed.resolvedTitles?.get(entry) || entry.title,
      }))
    : (slot.priorityHints || []).map((rawHint) => {
        const ref = parseVarRefPrefix(rawHint);
        const resolved =
          ref && parsed.varMap?.has(ref.varRef)
            ? parsed.varMap.get(ref.varRef) + (ref.varRefSep ? ref.varRefSep + ref.varRefSub : "")
            : rawHint;
        return { raw: rawHint, resolved };
      });

  if (!rawEntries.length) {
    return { priorityRank: null, warnings: [] };
  }

  const hints = rawEntries.map((item, idx) => {
    const norm = normalizeHierarchyTitle(item.resolved);
    return {
      index: idx,
      raw: item.raw,
      norm,
      hasColon: norm.includes(":"),
      isDeviceGeneric: norm === "电脑" ? "pc" : norm === "手机" ? "mobile" : null,
    };
  });
  const K = hints.length;

  const hintMatchesSeg = (hint, seg) => {
    const segNorm = normalizeHierarchyTitle(seg.title);
    const segMain = extractMainTitle(segNorm);
    if (segNorm === hint.norm) return true;
    if (!hint.hasColon && !hint.isDeviceGeneric && segMain === hint.norm) return true;
    if (hint.isDeviceGeneric && (seg.device === hint.isDeviceGeneric || segMain === hint.norm)) return true;
    return false;
  };

  // Explicit zero-hit check on raw (pre-dedupe) ledgers inside the slot window.
  const warnings = [];
  const checkedRaw = new Set();
  const slotLabel = `${formatAbsLabel(slot.startAbs, dayBaseAbs)}–${formatAbsLabel(slot.endAbs, dayBaseAbs)}`;
  const allRawSegs = [...combinedPc, ...combinedMob];
  for (const hint of hints) {
    const dedupeKey = `${hint.raw}\0${hint.norm}`;
    if (checkedRaw.has(dedupeKey)) continue;
    checkedRaw.add(dedupeKey);
    let hitSec = 0;
    for (const seg of allRawSegs) {
      const sAbs = baseShiftAbsSec + seg.startSecOfDay;
      const eAbs = baseShiftAbsSec + seg.endSecOfDay;
      if (eAbs <= slotStartAbsSec || sAbs >= slotEndAbsSec) continue;
      if (!hintMatchesSeg(hint, seg)) continue;
      hitSec += Math.min(eAbs, slotEndAbsSec) - Math.max(sAbs, slotStartAbsSec);
    }
    if (hitSec <= 0) {
      warnings.push({
        hint: hint.raw,
        slotLabel,
        message: `优先级提示「${hint.raw}」在该时段双端底账中未命中任何记录，请核对名称（未命中项将按未提及顶层处理）`,
      });
    }
  }

  const priorityRank = (seg) => {
    const segNorm = normalizeHierarchyTitle(seg.title);
    const segMain = extractMainTitle(segNorm);
    // Tier 1: exact normalized full name (last occurrence wins)
    for (let i = K - 1; i >= 0; i--) {
      if (hints[i].norm === segNorm) return i + 1;
    }
    // Tier 2: named main-title match (non-colon, non-device-generic; last occurrence wins)
    for (let i = K - 1; i >= 0; i--) {
      if (!hints[i].hasColon && !hints[i].isDeviceGeneric && hints[i].norm === segMain) return i + 1;
    }
    // Tier 3: device-level generic fallback ("电脑" / "手机")
    for (let i = K - 1; i >= 0; i--) {
      if (hints[i].isDeviceGeneric === seg.device || (hints[i].isDeviceGeneric && hints[i].norm === segMain)) {
        return i + 1;
      }
    }
    // Tier 4: unmentioned activity strictly outranks all listed hints (top of stack!)
    return K + 1;
  };

  return { priorityRank, warnings };
}

function mergeForcedBlankIntervals(intervals) {
  if (!intervals || !intervals.length) return [];
  const sorted = [...intervals]
    .filter((it) => it && it.endAbsSec > it.startAbsSec)
    .sort((a, b) => a.startAbsSec - b.startAbsSec || a.endAbsSec - b.endAbsSec);
  const merged = [];
  for (const it of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && it.startAbsSec <= prev.endAbsSec) {
      if (it.endAbsSec > prev.endAbsSec) prev.endAbsSec = it.endAbsSec;
    } else {
      merged.push({ startAbsSec: it.startAbsSec, endAbsSec: it.endAbsSec });
    }
  }
  return merged;
}

function hasForcedBlankInWindow(forcedBlanks, startSec, endSec) {
  if (!forcedBlanks || !forcedBlanks.length || endSec <= startSec) return false;
  for (const b of forcedBlanks) {
    if (b.endAbsSec <= startSec) continue;
    if (b.startAbsSec >= endSec) break;
    return true;
  }
  return false;
}

function applySlotTransforms(dedupedAbsSegs, slot, parsed, slotStartAbsSec, slotEndAbsSec, dayBaseAbs, tokenTitleByCanonical) {
  const transforms = Array.isArray(slot.transformEntries) ? slot.transformEntries : [];
  const rawClipped = clipAbsSegments(dedupedAbsSegs, slotStartAbsSec, slotEndAbsSec, transforms.length > 0);
  if (!rawClipped.length) {
    return { hasRawData: false, activeSegs: [], forcedBlankIntervals: [], warnings: [], hasAnyTransform: false };
  }
  const totalActiveSec = rawClipped.reduce((sum, s) => sum + s.durationSec, 0);
  if (totalActiveSec < 30) {
    return { hasRawData: false, activeSegs: [], forcedBlankIntervals: [], warnings: [], hasAnyTransform: false };
  }

  if (!transforms.length) {
    return { hasRawData: true, activeSegs: rawClipped, forcedBlankIntervals: [], warnings: [], hasAnyTransform: false };
  }

  const resolveEntry = (entry) => {
    if (!entry) return "";
    return parsed.resolvedTitles?.get(entry) || entry.title || "";
  };

  // Match operands in the same spelling used to render the ledger, including
  // the device-dependent fallback for names that fail the round-trip check.
  const operandNames = new Map();
  const matchTargetForOp = (seg, op, target) => {
    if (!target) return false;
    const key = seg.device + "\0" + target;
    if (!operandNames.has(key)) operandNames.set(key, sanitizeTimelineName(target, seg.device).canonicalTitle);
    const normTarget = operandNames.get(key);
    const segNorm = normalizeHierarchyTitle(seg.title);
    const segMain = extractMainTitle(segNorm);
    if (!normTarget || !segNorm) return false;
    if (op === "refine") {
      const targetParts = normTarget.split(":");
      if (targetParts.length === 2) {
        return segNorm === targetParts[0];
      }
      if (targetParts.length >= 3) {
        const main = targetParts[0];
        const parent = `${targetParts[0]}:${targetParts[1]}`;
        return segNorm === main || segNorm === parent;
      }
      return false;
    }
    // `blank` or `rename` source matching
    // Only an explicit device operand selects a device. A binding on the
    // opposite device may itself be named 手机 or 电脑.
    if (target === "电脑" || target === "手机") {
      return seg.device === (target === "电脑" ? "pc" : "mobile");
    }
    const targetParts = normTarget.split(":");
    if (targetParts.length >= 3) {
      return segNorm === normTarget;
    }
    if (targetParts.length === 2) {
      return segNorm === normTarget || segNorm.startsWith(normTarget + ":");
    }
    return segMain === normTarget;
  };

  let curSegs = rawClipped.map((s) => ({ ...s, transformed: false }));
  const forcedBlanks = [];
  const warnings = [];
  const slotLabel = `${formatAbsLabel(slot.startAbs, dayBaseAbs)}–${formatAbsLabel(slot.endAbs, dayBaseAbs)}`;

  for (const tr of transforms) {
    let hitSec = 0;
    if (tr.op === "blank") {
      const targetResolved = normalizeHierarchyTitle(resolveEntry(tr.targetEntry));
      const nextSegs = [];
      for (const seg of curSegs) {
        if (matchTargetForOp(seg, "blank", targetResolved)) {
          hitSec += seg.durationSec;
          forcedBlanks.push({ startAbsSec: seg.startAbsSec, endAbsSec: seg.endAbsSec });
        } else {
          nextSegs.push(seg);
        }
      }
      curSegs = nextSegs;
      if (hitSec <= 0) {
        warnings.push({
          hint: tr.raw,
          slotLabel,
          message: `留空指令「${tr.raw}」在该时段去重底账中未命中任何记录，请核对名称`,
        });
      }
    } else if (tr.op === "refine") {
      const targetResolved = normalizeHierarchyTitle(resolveEntry(tr.targetEntry));
      const nextSegs = [];
      for (const seg of curSegs) {
        if (matchTargetForOp(seg, "refine", targetResolved)) {
          hitSec += seg.durationSec;
          const sanitized = sanitizeTimelineName(targetResolved, seg.device === "mobile" ? "mobile" : "pc");
          tokenTitleByCanonical.set(sanitized.canonicalTitle, sanitized.tokenTitle);
          nextSegs.push({ ...seg, title: sanitized.canonicalTitle, transformed: true });
        } else {
          nextSegs.push(seg);
        }
      }
      curSegs = nextSegs;
      if (hitSec <= 0) {
        warnings.push({
          hint: tr.raw,
          slotLabel,
          message: `细化指令「${tr.raw}」在该时段去重底账中未命中可细化的上级记录，请核对名称`,
        });
      }
    } else if (tr.op === "rename") {
      const srcResolved = normalizeHierarchyTitle(resolveEntry(tr.sourceEntry));
      const dstResolved = normalizeHierarchyTitle(resolveEntry(tr.targetEntry));
      const nextSegs = [];
      for (const seg of curSegs) {
        if (matchTargetForOp(seg, "rename", srcResolved)) {
          hitSec += seg.durationSec;
          const sanitized = sanitizeTimelineName(dstResolved, seg.device === "mobile" ? "mobile" : "pc");
          tokenTitleByCanonical.set(sanitized.canonicalTitle, sanitized.tokenTitle);
          nextSegs.push({ ...seg, title: sanitized.canonicalTitle, transformed: true });
        } else {
          nextSegs.push(seg);
        }
      }
      curSegs = nextSegs;
      if (hitSec <= 0) {
        warnings.push({
          hint: tr.raw,
          slotLabel,
          message: `替换指令「${tr.raw}」在该时段去重底账中未命中任何记录，请核对源事项名`,
        });
      }
    }
  }

  // Merge adjacent touching segments with identical title (preserving `transformed` flag)
  const mergedSegs = [];
  for (const seg of curSegs) {
    const prev = mergedSegs[mergedSegs.length - 1];
    if (prev && prev.endAbsSec === seg.startAbsSec && prev.title === seg.title) {
      prev.endAbsSec = seg.endAbsSec;
      prev.durationSec = prev.endAbsSec - prev.startAbsSec;
      if (prev.device !== seg.device) prev.device = "both";
      if (seg.transformed) prev.transformed = true;
    } else {
      mergedSegs.push({ ...seg });
    }
  }

  return {
    hasRawData: true,
    activeSegs: mergedSegs,
    forcedBlankIntervals: mergeForcedBlankIntervals(forcedBlanks),
    warnings,
    hasAnyTransform: true,
  };
}

function clipAbsSegments(absSegments, startAbsSec, endAbsSec, preserveDevice = false) {
  const out = [];
  for (const seg of absSegments) {
    if (seg.endAbsSec <= startAbsSec) continue;
    if (seg.startAbsSec >= endAbsSec) break;
    const s = Math.max(startAbsSec, seg.startAbsSec);
    const e = Math.min(endAbsSec, seg.endAbsSec);
    if (e <= s) continue;
    const prev = out[out.length - 1];
    if (prev && prev.endAbsSec === s && prev.title === seg.title && (!preserveDevice || prev.device === seg.device)) {
      prev.endAbsSec = e;
      prev.durationSec = prev.endAbsSec - prev.startAbsSec;
      if (prev.device !== seg.device) prev.device = "both";
      if (seg.transformed) prev.transformed = true;
    } else {
      out.push({
        startAbsSec: s,
        endAbsSec: e,
        durationSec: e - s,
        device: seg.device,
        title: seg.title,
        ...(seg.transformed ? { transformed: true } : {}),
      });
    }
  }
  return out;
}

function segmentsDifferInRange(segsA, segsB, startSec, endSec) {
  const a = clipAbsSegments(segsA, startSec, endSec);
  const b = clipAbsSegments(segsB, startSec, endSec);
  const totalsA = new Map();
  const totalsB = new Map();
  for (const s of a) totalsA.set(s.title, (totalsA.get(s.title) || 0) + s.durationSec);
  for (const s of b) totalsB.set(s.title, (totalsB.get(s.title) || 0) + s.durationSec);
  const keys = new Set([...totalsA.keys(), ...totalsB.keys()]);
  for (const k of keys) {
    if (Math.abs((totalsA.get(k) || 0) - (totalsB.get(k) || 0)) >= 30) return true;
  }
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    if (a[i].title !== b[i].title || Math.abs(a[i].startAbsSec - b[i].startAbsSec) >= 30) return true;
  }
  return false;
}

/**
 * Converts a continuous sequence of second-level segments covering `[startMin, endMin]`
 * into contiguous minute-level segments (collapsing tiny <60s interior jitter when larger
 * neighbors exist and merging identical adjacent titles).
 */
function buildMinuteSequence(rawSegs, startMin, endMin) {
  if (endMin <= startMin || !rawSegs.length) return [];
  const hasRealSeg = rawSegs.some((s) => s.durationSec >= MIN_SEGMENT_DISPLAY_SEC);
  const filtered = hasRealSeg
    ? rawSegs.filter((s) => s.durationSec >= MIN_SEGMENT_DISPLAY_SEC)
    : rawSegs;
  const collapsed = [];
  for (const s of filtered) {
    const prev = collapsed[collapsed.length - 1];
    if (prev && prev.title === s.title) {
      prev.endAbsSec = s.endAbsSec;
      prev.durationSec += s.durationSec;
    } else {
      collapsed.push({ ...s });
    }
  }
  if (!collapsed.length) return [];

  // Assign continuous minute boundaries across [startMin, endMin]
  const out = [];
  for (let i = 0; i < collapsed.length; i++) {
    const cur = collapsed[i];
    const sMin = i === 0 ? startMin : Math.max(startMin, Math.min(endMin, Math.round(cur.startAbsSec / 60)));
    const eMin = i === collapsed.length - 1
      ? endMin
      : Math.max(sMin, Math.min(endMin, Math.round(collapsed[i + 1].startAbsSec / 60)));
    if (eMin <= sMin) continue;
    const prev = out[out.length - 1];
    if (prev && prev.title === cur.title) {
      prev.endAbs = eMin;
    } else {
      if (prev && prev.endAbs < sMin) prev.endAbs = sMin;
      out.push({ startAbs: prev ? prev.endAbs : startMin, endAbs: eMin, title: cur.title });
    }
  }
  if (out.length) {
    out[0].startAbs = startMin;
    out[out.length - 1].endAbs = endMin;
  }
  return out.filter((s) => s.endAbs > s.startAbs);
}

function buildBraceItem(rawSegs, cStart, cEnd, tokenTitleByCanonical) {
  const span = cEnd - cStart;
  if (span < 1) return null;
  const clipped = clipAbsSegments(rawSegs, cStart * 60, cEnd * 60);
  if (!clipped.length) return null;

  const byTitle = new Map();
  let order = 0;
  for (const s of clipped) {
    const entry = byTitle.get(s.title) || { title: s.title, sec: 0, order: order++ };
    entry.sec += s.durationSec;
    byTitle.set(s.title, entry);
  }

  let items = [...byTitle.values()]
    .map((e) => ({ ...e, exactMin: e.sec / 60, minutes: Math.round(e.sec / 60) }))
    .filter((e) => e.minutes >= 1)
    .sort((a, b) => b.sec - a.sec || a.order - b.order);

  if (!items.length) {
    const top = [...byTitle.values()].sort((a, b) => b.sec - a.sec || a.order - b.order)[0];
    if (!top) return null;
    items = [{ ...top, exactMin: top.sec / 60, minutes: 1 }];
  }

  if (items.length === 1) {
    const tokenTitle = tokenTitleByCanonical.get(items[0].title) || formatTimelineShortName(items[0].title);
    return { startAbs: cStart, endAbs: cEnd, kind: "ordinary", title: items[0].title, body: tokenTitle };
  }

  if (items.length > span) {
    items = items.slice(0, span);
  }

  // Enforce sum(minutes) <= span without ever dropping an item below 1m.
  let total = items.reduce((sum, it) => sum + it.minutes, 0);
  while (total > span) {
    let bestIdx = -1;
    let bestOver = -Infinity;
    for (let i = 0; i < items.length; i++) {
      if (items[i].minutes <= 1) continue;
      const over = items[i].minutes - items[i].exactMin;
      if (over > bestOver) {
        bestOver = over;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    items[bestIdx].minutes -= 1;
    total -= 1;
  }

  const braceParts = items.map((it) => {
    const tok = tokenTitleByCanonical.get(it.title) || formatTimelineShortName(it.title);
    return `${tok}${it.minutes}m`;
  });
  const body = `{${braceParts.join("/")}}`;
  const verified = parseEventToken("00.20" + body, 9);
  if (!verified || verified.kind !== "event" || !Array.isArray(verified.minuteParts) || verified.minuteParts.length !== items.length) {
    // Safe fallback to dominant ordinary title if brace fails syntax check
    const dom = items[0];
    const tok = tokenTitleByCanonical.get(dom.title) || formatTimelineShortName(dom.title);
    return { startAbs: cStart, endAbs: cEnd, kind: "ordinary", title: dom.title, body: tok };
  }

  return { startAbs: cStart, endAbs: cEnd, kind: "brace", title: body, body };
}

function chooseChunkBoundaries(rawSegs, stretchStart, stretchEnd) {
  const totalSpan = stretchEnd - stretchStart;
  if (totalSpan <= CHUNK_MAX_SPAN) return [stretchStart, stretchEnd];

  // Collect candidate segment-switch boundary minutes inside (stretchStart, stretchEnd)
  const boundaryScores = new Map();
  for (let i = 1; i < rawSegs.length; i++) {
    const prev = rawSegs[i - 1];
    const cur = rawSegs[i];
    if (prev.title === cur.title) continue;
    const min = Math.round(cur.startAbsSec / 60);
    if (min <= stretchStart || min >= stretchEnd) continue;
    // Inflection bonus if new topic lasts >= 3m
    const bonus = cur.durationSec >= 180 ? 4 : 2;
    boundaryScores.set(min, Math.max(boundaryScores.get(min) || 0, bonus));
  }

  const cuts = [stretchStart];
  let cursor = stretchStart;
  while (stretchEnd - cursor > CHUNK_MAX_SPAN) {
    const rem = stretchEnd - cursor;
    // Avoid tiny trailing stub: split evenly if remaining is 23..35m
    const ideal = rem <= 35 ? Math.round(rem / 2) : CHUNK_TARGET_MIN;
    const targetMin = cursor + ideal;
    const minCut = cursor + Math.min(CHUNK_MIN_SPAN, Math.max(6, Math.floor(rem / 2)));
    const maxCut = Math.min(stretchEnd - 8, cursor + CHUNK_MAX_SPAN);

    let bestCut = Math.max(minCut, Math.min(maxCut, targetMin));
    let bestScore = -Infinity;
    for (let m = minCut; m <= maxCut; m++) {
      let score = -Math.abs(m - targetMin);
      score += boundaryScores.get(m) || 0;
      if (m % 60 === 0) score += 1.5;
      else if (m % 5 === 0) score += 0.5;
      if (score > bestScore) {
        bestScore = score;
        bestCut = m;
      }
    }
    cuts.push(bestCut);
    cursor = bestCut;
  }
  cuts.push(stretchEnd);
  return cuts;
}

function buildItemsForRun(runSegs, runStartMin, runEndMin, context) {
  const { tokenTitleByCanonical, hasPriorityHints, priorityAbsSegs, defaultAbsSegs, keepTrailingOpen } = context;
  const minSeq = buildMinuteSequence(runSegs, runStartMin, runEndMin);
  if (!minSeq.length) return [];

  const uniqueTitles = new Set(minSeq.map((s) => s.title));
  if (uniqueTitles.size === 1) {
    const title = minSeq[0].title;
    const body = tokenTitleByCanonical.get(title) || formatTimelineShortName(title);
    return [{ startAbs: runStartMin, endAbs: runEndMin, kind: "ordinary", title, body }];
  }

  // Partition `minSeq` into clean long stretches (>= 10m single-topic segments) and frequent-switching stretches.
  const result = [];
  let i = 0;
  while (i < minSeq.length) {
    const seg = minSeq[i];
    if (seg.endAbs - seg.startAbs >= 10) {
      const body = tokenTitleByCanonical.get(seg.title) || formatTimelineShortName(seg.title);
      result.push({ startAbs: seg.startAbs, endAbs: seg.endAbs, kind: "ordinary", title: seg.title, body });
      i++;
      continue;
    }

    // Collect contiguous short/switching segments until the next >= 10m segment
    let j = i;
    while (j < minSeq.length && minSeq[j].endAbs - minSeq[j].startAbs < 10) {
      j++;
    }
    // If a single short segment sits alone (j === i + 1), emit as ordinary directly!
    if (j === i + 1) {
      const body = tokenTitleByCanonical.get(seg.title) || formatTimelineShortName(seg.title);
      result.push({ startAbs: seg.startAbs, endAbs: seg.endAbs, kind: "ordinary", title: seg.title, body });
      i = j;
      continue;
    }

    const slice = minSeq.slice(i, j);
    const stretchStart = slice[0].startAbs;
    const stretchEnd = slice[slice.length - 1].endAbs;
    const stretchRaw = clipAbsSegments(runSegs, stretchStart * 60, stretchEnd * 60);

    // Hardship #2 Dual Insurance: if priority hints altered this stretch AND <= 3 segments,
    // OR if any transform renamed/refined segments here (preventing screentime.js brace reversion), emit ordinary chain!
    const stretchHasTransform = stretchRaw.some((s) => s.transformed);
    const priorityChangedStretch =
      hasPriorityHints &&
      segmentsDifferInRange(priorityAbsSegs, defaultAbsSegs, stretchStart * 60, stretchEnd * 60);
    if (stretchHasTransform || (priorityChangedStretch && slice.length <= 3)) {
      for (const s of slice) {
        const body = tokenTitleByCanonical.get(s.title) || formatTimelineShortName(s.title);
        result.push({ startAbs: s.startAbs, endAbs: s.endAbs, kind: "ordinary", title: s.title, body });
      }
      i = j;
      continue;
    }

    // Clean 2-segment non-alternating pair with each >= 5m: ordinary chain is cleaner than a brace
    if (slice.length === 2 && slice[0].endAbs - slice[0].startAbs >= 5 && slice[1].endAbs - slice[1].startAbs >= 5) {
      for (const s of slice) {
        const body = tokenTitleByCanonical.get(s.title) || formatTimelineShortName(s.title);
        result.push({ startAbs: s.startAbs, endAbs: s.endAbs, kind: "ordinary", title: s.title, body });
      }
      i = j;
      continue;
    }

    // Chunk frequent switching into 15~20m natural blocks
    const cuts = chooseChunkBoundaries(stretchRaw, stretchStart, stretchEnd);
    for (let c = 0; c < cuts.length - 1; c++) {
      const cStart = cuts[c];
      const cEnd = cuts[c + 1];
      const isVeryLastTrailingOpen = keepTrailingOpen && j === minSeq.length && c === cuts.length - 2;
      const chunkRaw = clipAbsSegments(stretchRaw, cStart * 60, cEnd * 60);
      const chunkSeq = buildMinuteSequence(chunkRaw, cStart, cEnd);

      const chunkHasTransform = chunkRaw.some((s) => s.transformed);
      const priorityChangedChunk =
        hasPriorityHints &&
        segmentsDifferInRange(priorityAbsSegs, defaultAbsSegs, cStart * 60, cEnd * 60);

      if (isVeryLastTrailingOpen || chunkHasTransform || (priorityChangedChunk && chunkSeq.length <= 3)) {
        for (const s of chunkSeq) {
          const body = tokenTitleByCanonical.get(s.title) || formatTimelineShortName(s.title);
          result.push({ startAbs: s.startAbs, endAbs: s.endAbs, kind: "ordinary", title: s.title, body });
        }
      } else {
        const braceOrOrd = buildBraceItem(chunkRaw, cStart, cEnd, tokenTitleByCanonical);
        if (braceOrOrd) result.push(braceOrOrd);
      }
    }
    i = j;
  }

  // Merge adjacent ordinary items with identical title
  const merged = [];
  for (const item of result) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === "ordinary" && item.kind === "ordinary" && prev.title === item.title && prev.endAbs === item.startAbs) {
      prev.endAbs = item.endAbs;
    } else {
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Generates minimal-dot tokens for a slot from deduplicated & transformed segments.
 */
function synthesizeSlotTokens(slot, transformResult, defaultAbsSegs, dayBaseAbs, tokenTitleByCanonical, hasPriorityHints) {
  const slotStartSec = slot.startAbs * 60;
  const slotEndSec = slot.endAbs * 60;
  const { hasRawData, activeSegs, forcedBlankIntervals } = transformResult;
  if (!hasRawData) return null;

  // All ledger activity inside the slot was explicitly blanked (`-A` / `A>+`):
  // emit an explicit blank-clear mutation instead of treating it as "no ledger data"!
  if (!activeSegs.length) {
    return {
      tokens: [],
      firstStartAbs: null,
      lastEndAbs: null,
      clippedSegs: [],
      clearedToBlank: true,
    };
  }

  const clipped = activeSegs;
  const crossDayError = {
    skipReason: "跨夜时段只能从前日原终点连续写到今日，无法准确保留当前分段的分钟数。已保留原指令，请分日处理。",
  };

  // Group into continuous activity runs separated by >= 5m (300s) offline gaps
  // OR any forced blank interval (`-A`), which strictly cuts bridging regardless of length!
  const rawRuns = [];
  let curRun = [clipped[0]];
  for (let i = 1; i < clipped.length; i++) {
    const prevEnd = clipped[i - 1].endAbsSec;
    const curStart = clipped[i].startAbsSec;
    const gapSec = curStart - prevEnd;
    const forcedBreak = hasForcedBlankInWindow(forcedBlankIntervals, prevEnd, curStart);
    if (gapSec >= OFFLINE_GAP_SEC || forcedBreak) {
      rawRuns.push(curRun);
      curRun = [clipped[i]];
    } else {
      curRun.push(clipped[i]);
    }
  }
  rawRuns.push(curRun);

  const runs = [];
  for (let r = 0; r < rawRuns.length; r++) {
    const runSegs = rawRuns[r];
    const isFirst = r === 0;
    const isLast = r === rawRuns.length - 1;
    const rawStartSec = runSegs[0].startAbsSec;
    const rawEndSec = runSegs[runSegs.length - 1].endAbsSec;

    const leadingForcedBlank = isFirst && hasForcedBlankInWindow(forcedBlankIntervals, slotStartSec, rawStartSec);
    const trailingForcedBlank = isLast && hasForcedBlankInWindow(forcedBlankIntervals, rawEndSec, slotEndSec);

    let runStartMin =
      isFirst && !leadingForcedBlank && rawStartSec - slotStartSec < OFFLINE_GAP_SEC
        ? slot.startAbs
        : Math.max(slot.startAbs, Math.min(slot.endAbs, Math.round(rawStartSec / 60)));

    let runEndMin;
    if (isLast && slot.keepTrailingOpen && !trailingForcedBlank) {
      runEndMin = dayBaseAbs + 1440;
    } else if (isLast && !slot.isTrailing && !trailingForcedBlank && slotEndSec - rawEndSec < OFFLINE_GAP_SEC) {
      runEndMin = slot.endAbs;
    } else {
      const cap = slot.keepTrailingOpen ? dayBaseAbs + 1440 : Math.min(slot.endAbs, dayBaseAbs + 1439);
      runEndMin = Math.max(runStartMin, Math.min(cap, Math.round(rawEndSec / 60)));
    }

    // If rounded run starts before previous run ended, clamp smoothly
    if (runs.length) {
      const prevRun = runs[runs.length - 1];
      if (runStartMin < prevRun.endMin) runStartMin = prevRun.endMin;
    }
    if (runEndMin <= runStartMin) continue;

    // Today's syntax cannot address an arbitrary start or end on the previous day.
    if (runStartMin < dayBaseAbs &&
        (!slot.inheritsPriorEnd || runStartMin !== slot.startAbs || runEndMin < dayBaseAbs)) {
      return crossDayError;
    }

    const items = buildItemsForRun(runSegs, runStartMin, runEndMin, {
      tokenTitleByCanonical,
      hasPriorityHints,
      priorityAbsSegs: clipped,
      defaultAbsSegs,
      keepTrailingOpen: isLast && slot.keepTrailingOpen && !trailingForcedBlank,
    });
    if (items.length) {
      runs.push({ startMin: items[0].startAbs, endMin: items[items.length - 1].endAbs, items });
    }
  }

  if (!runs.length) {
    if (forcedBlankIntervals.length > 0) {
      return {
        tokens: [],
        firstStartAbs: null,
        lastEndAbs: null,
        clippedSegs: [],
        clearedToBlank: true,
      };
    }
    return null;
  }

  // Render Runs into minimal-dot per-hour tokens
  const tokens = [];
  let curClosedEndAbs = slot.prevClosedEndAbs ?? null;
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    const isLastRun = r === runs.length - 1;
    for (let k = 0; k < run.items.length; k++) {
      const item = run.items[k];
      const isLastItemInRun = k === run.items.length - 1;
      const followedByExplicitStart =
        !isLastItemInRun ||
        (isLastRun && slot.nextLockedHasExplicitStartAtEnd && item.endAbs === slot.endAbs);

      // Cross-midnight item starting before 00:00 (inherits prior day's endAbs)
      if (item.startAbs < dayBaseAbs) {
        if (item.startAbs !== slot.startAbs || item.endAbs < dayBaseAbs) return crossDayError;
        if (followedByExplicitStart) {
          tokens.push({
            hour: 0,
            sortMin: -1,
            isClose: false,
            raw: item.kind === "brace" ? item.body : `int${item.body}`,
          });
          curClosedEndAbs = null;
        } else {
          // `int` cannot pair directly with `.mm` -> use `.mmBody` on closing hour (e.g. `00 .30编程`)
          const eHour = Math.max(0, Math.min(23, hourOfAbs(item.endAbs, dayBaseAbs)));
          const eMinNum = ((item.endAbs % 60) + 60) % 60;
          tokens.push({
            hour: eHour,
            sortMin: eMinNum,
            isClose: false,
            raw: `.${mmStr(item.endAbs)}${item.body}`,
          });
          curClosedEndAbs = item.endAbs;
        }
        continue;
      }

      const sHour = hourOfAbs(item.startAbs, dayBaseAbs);
      const sMinNum = ((item.startAbs % 60) + 60) % 60;
      const sMin = mmStr(item.startAbs);
      const canOmitBraceStart =
        item.kind === "brace" && curClosedEndAbs != null && item.startAbs === curClosedEndAbs;
      const openStartRaw = canOmitBraceStart ? item.body : `${sMin}${item.body}`;

      if (!isLastItemInRun) {
        // Minimal chain: intermediate item writes start only (next item closes it)
        tokens.push({
          hour: sHour,
          sortMin: sMinNum,
          isClose: false,
          raw: openStartRaw,
        });
        curClosedEndAbs = null;
      } else if (isLastRun && slot.keepTrailingOpen) {
        // Cross-midnight open interval consumed by next day's `00 .mm`: leave unclosed!
        tokens.push({
          hour: sHour,
          sortMin: sMinNum,
          isClose: false,
          raw: openStartRaw,
        });
        curClosedEndAbs = null;
      } else if (isLastRun && slot.nextLockedHasExplicitStartAtEnd && item.endAbs === slot.endAbs) {
        // Immediately touches locked next item with explicit start: omit closing `.mm`!
        tokens.push({
          hour: sHour,
          sortMin: sMinNum,
          isClose: false,
          raw: openStartRaw,
        });
        curClosedEndAbs = null;
      } else {
        // Explicitly close at `item.endAbs` (never emitting hour 24 or `.60`)
        const safeEndAbs = Math.min(item.endAbs, dayBaseAbs + 1439);
        const eHour = hourOfAbs(safeEndAbs, dayBaseAbs);
        const eMinNum = ((safeEndAbs % 60) + 60) % 60;
        const eMin = mmStr(safeEndAbs);
        if (sHour === eHour) {
          tokens.push({
            hour: sHour,
            sortMin: sMinNum,
            isClose: false,
            raw: `${sMin}.${eMin}${item.body}`,
          });
        } else {
          tokens.push({
            hour: sHour,
            sortMin: sMinNum,
            isClose: false,
            raw: openStartRaw,
          });
          tokens.push({
            hour: eHour,
            sortMin: eMinNum,
            isClose: true,
            raw: `.${eMin}`,
          });
        }
        curClosedEndAbs = safeEndAbs;
      }
    }
  }

  return {
    tokens,
    firstStartAbs: runs[0].startMin,
    lastEndAbs: runs[runs.length - 1].endMin,
    clippedSegs: clipped,
  };
}

function isSkippedWarningToken(token, lineNumber, parsed) {
  if (!token || lineNumber == null || !parsed?.warnings?.length) return false;
  return parsed.warnings.some(
    (w) => w.lineNumber === lineNumber && w.raw === token.raw && w.reason && w.reason.includes("已跳过")
  );
}

function getExistingTokenSortInfo(token, parsed, rowLineNumber = null) {
  if (!token) return { min: null, isClose: false, isPlan: false };
  // Plan-only tokens (unexecuted, `upPair`, or cross-hour / same-hour `downPair`) do not own
  // an actual timeline minute on this row: trailing unexecuted plans are parked on the right via
  // `actualEnd`, and non-trailing ones must never hijack chronological insertion order (e.g. a
  // cross-hour `08 59` -> `09 喝药:早餐后00` plan must not be treated as `09:59`).
  if (token.kind === "plan-only") {
    return { min: null, isClose: false, isPlan: true };
  }
  if (token.kind === "close-only" || token.kind === "companion-close") {
    if (isSkippedWarningToken(token, rowLineNumber, parsed)) {
      return { min: null, isClose: false, isPlan: false };
    }
    return { min: token.endMin ?? token.actualEndMin ?? 0, isClose: true, isPlan: false };
  }
  if (token.kind === "event" || token.kind === "companion-event") {
    if (
      token.actualStartMin != null &&
      token.actualEndMin != null &&
      token.actualEndMin < token.actualStartMin
    ) {
      return { min: null, isClose: false, isPlan: false };
    }
    if (token.actualStartMin != null) return { min: token.actualStartMin, isClose: false, isPlan: false };
    if (token.actualEndMin != null) return { min: token.actualEndMin, isClose: true, isPlan: false };
  }
  if (token.kind === "interpolated" || token.isBareInt) {
    return { min: -1, isClose: false, isPlan: false };
  }
  if (token.isReconcilePlaceholder) {
    if (token.actualStartMin != null) return { min: token.actualStartMin, isClose: false, isPlan: false };
    if (token.actualEndMin != null) return { min: token.actualEndMin, isClose: true, isPlan: false };
    return { min: -1, isClose: false, isPlan: false };
  }
  if (token.kind === "warning") {
    if (isSkippedWarningToken(token, rowLineNumber, parsed)) {
      return { min: null, isClose: false, isPlan: false };
    }
    const m = /^([0-5]\d)(?:\.[0-5]\d)?$/.exec(token.raw || "");
    if (m) return { min: Number(m[1]), isClose: false, isPlan: false };
    return { min: null, isClose: false, isPlan: false };
  }
  const m = /^([0-5]\d)/.exec(token.raw || "");
  if (m) return { min: Number(m[1]), isClose: false, isPlan: false };
  return { min: null, isClose: false, isPlan: false };
}

function applySlotMutationToDocument(content, analysis, slot, synthesized, dayBaseAbs) {
  const { fm, section, hourLines, parsed } = analysis;
  const lines = [...fm.lines];

  // Build mutable token list per existing hour line (keeping original token objects + anchor minute)
  const rowByHour = new Map();
  for (const row of hourLines) {
    if (!rowByHour.has(row.hour)) {
      let prevEndMin = null;
      const items = row.tokens.map((tok) => {
        const baseInfo = getExistingTokenSortInfo(tok, parsed, row.lineNumber);
        let anchorMin = baseInfo.min;
        if (tok.isBareInt || tok.kind === "interpolated") {
          anchorMin = prevEndMin != null ? prevEndMin + 0.5 : -1;
        }
        if (tok.kind === "event" || tok.kind === "close-only") {
          const em = tok.actualEndMin ?? tok.endMin ?? tok.actualStartMin;
          if (em != null) prevEndMin = em;
        } else if (tok.kind === "warning" && parsed.downPairs.byBareToken.has(tok)) {
          const mr = /^([0-5]\d)(?:\.([0-5]\d))?$/.exec(tok.raw);
          if (mr) prevEndMin = Number(mr[2] ?? mr[1]);
        }
        return {
          kind: "existing",
          token: tok,
          raw: tok.raw,
          anchorMin,
          isClose: baseInfo.isClose,
          isPlan: baseInfo.isPlan,
          isCompanionTok: Boolean(tok.kind && tok.kind.startsWith("companion-")),
        };
      });
      rowByHour.set(row.hour, {
        lineNumber: row.lineNumber,
        hour: row.hour,
        prefix: row.text.slice(0, row.hourSpan.to),
        hadTrailingSpace: row.text.length > row.hourSpan.to,
        origText: row.text,
        items,
      });
    }
  }

  const ensureHourRow = (hour) => {
    if (!rowByHour.has(hour)) {
      rowByHour.set(hour, {
        lineNumber: null,
        hour,
        prefix: String(hour).padStart(2, "0"),
        hadTrailingSpace: true,
        origText: null,
        items: [],
      });
    }
    return rowByHour.get(hour);
  };

  // 1) Prepare compound companion extractions so any companion on its original owner token's
  //    hour line replaces that token IN-PLACE (preserving exact relative `writeSeq` layer order!).
  const ownedHourByToken = new Map();
  for (const o of slot.ownedTokens) ownedHourByToken.set(o.token, o.hl.hour);
  const inPlaceCompByToken = new Map();
  const extraCompInsertions = [];
  for (const comp of slot.companionsToExtract || []) {
    const compTokens = buildStandaloneCompanionTokens(
      comp.suffix,
      comp.startAbs,
      comp.endAbs,
      dayBaseAbs,
      comp.isOpenEnd,
      comp.closedEarlierOpen,
      comp.ownerOpenToken || null,
      comp.ownerCloseToken || null
    );
    for (const ct of compTokens) {
      if (ct.ownerToken && ownedHourByToken.get(ct.ownerToken) === ct.hour) {
        if (!inPlaceCompByToken.has(ct.ownerToken)) inPlaceCompByToken.set(ct.ownerToken, []);
        inPlaceCompByToken.get(ct.ownerToken).push(ct);
      } else {
        extraCompInsertions.push(ct);
      }
    }
  }

  // Remove slot's owned tokens, substituting in-place companions at the exact original position
  const ownedSet = new Set(slot.ownedTokens.map((o) => o.token));
  for (const rowState of rowByHour.values()) {
    const nextItems = [];
    for (const it of rowState.items) {
      if (it.kind === "existing" && ownedSet.has(it.token)) {
        const reps = inPlaceCompByToken.get(it.token);
        if (reps && reps.length) {
          for (const rep of reps) {
            nextItems.push({
              kind: "existing",
              token: null,
              isExtractedCompanion: true,
              raw: rep.raw,
              anchorMin: rep.sortMin,
              isClose: Boolean(rep.isClose),
              isPlan: false,
              isCompanionTok: true,
            });
          }
        }
        continue;
      }
      nextItems.push(it);
    }
    rowState.items = nextItems;
  }

  const insertions = [...synthesized.tokens, ...extraCompInsertions];

  // 2) Hardship #5 Pre-boundary anchor: if a preceding locked open event was closed at `slot.startAbs`
  //    and our first generated segment starts later than `slot.startAbs`, prepend `.mm` at `slot.startAbs`.
  if (slot.prevLockedOpenClosedAt && synthesized.firstStartAbs !== slot.prevLockedOpenClosedAt.abs) {
    const closeAbs = slot.prevLockedOpenClosedAt.abs;
    insertions.unshift({
      hour: hourOfAbs(closeAbs, dayBaseAbs),
      sortMin: ((closeAbs % 60) + 60) % 60,
      isClose: true,
      afterToken: slot.prevLockedOpenClosedAt.openToken || null,
      raw: "." + mmStr(closeAbs),
    });
  }

  // A following event or placeholder must retain its original inherited start.
  if (slot.nextLockedInherited && synthesized.lastEndAbs !== slot.endAbs) {
    const { hl: nextHl, token: nextTok } = slot.nextLockedInherited;
    const endHour = hourOfAbs(slot.endAbs, dayBaseAbs);
    const endMinStr = mmStr(slot.endAbs);
    const nextRowState = rowByHour.get(nextHl.hour);
    if (nextRowState) {
      const idx = nextRowState.items.findIndex((it) => it.kind === "existing" && it.token === nextTok);
      if (idx !== -1) {
        if (nextTok.placeholderKind === "end" || nextTok.isBareInt) {
          // Pin a dependent placeholder before removing or shortening its anchor.
          // Across hours, encode the end as a separate close of the new mm{...}.
          const hasEnd = nextTok.placeholderKind === "end";
          const spec = nextTok.raw.slice(nextTok.actualRaw.length) || "{}";
          const open = endMinStr + spec;
          if (endHour === nextHl.hour) {
            nextRowState.items[idx].raw = hasEnd ? endMinStr + nextTok.raw : open;
          } else {
            if (hasEnd) nextRowState.items[idx].raw = nextTok.actualRaw;
            else nextRowState.items.splice(idx, 1);
            insertions.push({ hour: endHour, sortMin: Number(endMinStr), isClose: false, raw: open });
          }
        } else if (nextTok.kind === "event" && nextTok.actualStartMin == null && nextTok.actualEndMin != null) {
          if (endHour === nextHl.hour) {
            const rest = nextTok.raw.slice(nextTok.actualRaw.length);
            const endActualStr = String(nextTok.actualEndMin).padStart(2, "0");
            nextRowState.items[idx] = {
              ...nextRowState.items[idx],
              raw: `${endMinStr}.${endActualStr}${rest}`,
            };
          } else {
            // Cross-hour inherited `.mmTitle`: insert bare start `mm` at `endHour` so
            // `findImmediateNamedCloseForBareStart` pairs it seamlessly with `nextTok`!
            insertions.push({
              hour: endHour,
              sortMin: ((slot.endAbs % 60) + 60) % 60,
              isClose: false,
              raw: endMinStr,
            });
          }
        } else if (nextTok.kind === "interpolated") {
          const rest = nextTok.raw.slice((nextTok.actualRaw || "").length);
          if (endHour === nextHl.hour) {
            nextRowState.items[idx] = {
              ...nextRowState.items[idx],
              raw: `${endMinStr}${rest}`,
            };
          } else {
            nextRowState.items.splice(idx, 1);
            insertions.push({
              hour: endHour,
              sortMin: ((slot.endAbs % 60) + 60) % 60,
              isClose: false,
              raw: `${endMinStr}${rest}`,
            });
          }
        }
      }
    }
  }

  // 5) Insert all new tokens chronologically per hour while keeping all locked tokens in original relative order
  //    and keeping unexecuted trailing `plan-only` tokens on the right!
  const insByHour = new Map();
  for (const ins of insertions) {
    if (!insByHour.has(ins.hour)) insByHour.set(ins.hour, []);
    insByHour.get(ins.hour).push(ins);
  }

  const nextLockedTok = slot.nextLockedToken?.token || null;

  for (const [hour, list] of insByHour) {
    const rowState = ensureHourRow(hour);
    // Stable sort insertions for this hour: close tokens before opens at same minute, main before companion at same minute
    list.sort(
      (a, b) =>
        a.sortMin - b.sortMin ||
        Number(Boolean(b.isClose)) - Number(Boolean(a.isClose)) ||
        Number(Boolean(a.isCompanion)) - Number(Boolean(b.isCompanion))
    );

    for (const ins of list) {
      // Find boundary of trailing unexecuted plan-only tokens
      let actualEnd = rowState.items.length;
      while (actualEnd > 0) {
        const last = rowState.items[actualEnd - 1];
        if (
          last.kind === "existing" &&
          last.token &&
          last.token.kind === "plan-only" &&
          !parsed.downPairs.byPlanToken.has(last.token)
        ) {
          actualEnd--;
        } else {
          break;
        }
      }

      let insertPos = actualEnd;
      let placedAfterToken = false;
      if (ins.afterToken) {
        const ownerIdx = rowState.items.findIndex((it) => it.kind === "existing" && it.token === ins.afterToken);
        if (ownerIdx !== -1) {
          insertPos = ownerIdx + 1;
          placedAfterToken = true;
        }
      }
      if (!placedAfterToken) {
        // When inserting a new main start at minute M, never jump ahead of a preceding
        // main event's closing token (`.M`) at the exact same minute — even if an earlier
        // companion (`05+音乐 .05`) sits before `.05`!
        let minInsertPos = 0;
        if (!ins.isCompanion && !ins.isClose) {
          for (let idx = 0; idx < actualEnd; idx++) {
            const item = rowState.items[idx];
            const isComp = item.kind === "existing" ? Boolean(item.isCompanionTok) : Boolean(item.isCompanion);
            const info =
              item.kind === "existing"
                ? { min: item.anchorMin, isClose: item.isClose }
                : { min: item.sortMin, isClose: item.isClose };
            if (!isComp && info.isClose && info.min === ins.sortMin) {
              minInsertPos = idx + 1;
            }
          }
        }
        for (let idx = minInsertPos; idx < actualEnd; idx++) {
          const item = rowState.items[idx];
          if (item.kind === "existing" && item.token && item.token === nextLockedTok) {
            insertPos = idx;
            break;
          }
          const info =
            item.kind === "existing"
              ? { min: item.anchorMin, isClose: item.isClose }
              : { min: item.sortMin, isClose: item.isClose };
          if (info.min == null) {
            continue;
          }
          if (ins.sortMin < info.min) {
            insertPos = idx;
            break;
          }
          if (ins.sortMin === info.min) {
            if (ins.isClose && !info.isClose) {
              insertPos = idx;
              break;
            }
            // Place main start before existing/extracted companion at exact same minute
            if (!ins.isCompanion && item.kind === "existing" && item.isCompanionTok) {
              insertPos = idx;
              break;
            }
          }
        }
      }

      rowState.items.splice(insertPos, 0, {
        kind: "new",
        raw: ins.raw,
        sortMin: ins.sortMin,
        isClose: Boolean(ins.isClose),
        isCompanion: Boolean(ins.isCompanion),
      });
    }
  }

  // 6) Serialize updated existing lines & insert any brand-new hour lines in ascending order
  const formatRow = (rowState) => {
    const raws = rowState.items.map((it) => it.raw).filter(Boolean);
    if (!raws.length) return rowState.prefix + (rowState.hadTrailingSpace ? " " : "");
    return rowState.prefix + " " + raws.join("  ");
  };

  const edits = [];
  const newRows = [];
  for (const rowState of rowByHour.values()) {
    const nextText = formatRow(rowState);
    if (rowState.lineNumber != null) {
      if (nextText !== rowState.origText) {
        edits.push(lineEdit(rowState.lineNumber, rowState.origText, nextText));
      }
    } else if (rowState.items.length > 0) {
      newRows.push({ hour: rowState.hour, text: nextText });
    }
  }

  if (newRows.length) {
    newRows.sort((a, b) => a.hour - b.hour);
    // Group insertions by exact target line in original document
    const insertsByLine = new Map();
    const existingHoursSorted = hourLines
      .map((hl) => ({ hour: hl.hour, lineNumber: hl.lineNumber }))
      .sort((a, b) => a.hour - b.hour);
    const needsBlankBeforeHr =
      section.separatorLine !== -1 &&
      section.separatorLine > 0 &&
      Boolean(lines[section.separatorLine - 1]?.trim());

    for (const nr of newRows) {
      let targetLine = existingHoursSorted.find((eh) => eh.hour > nr.hour)?.lineNumber ?? section.endLine + 1;
      while (targetLine > section.startLine && !lines[targetLine - 1]?.trim()) {
        targetLine--;
      }
      if (!insertsByLine.has(targetLine)) insertsByLine.set(targetLine, []);
      insertsByLine.get(targetLine).push(nr.text);
    }

    for (const [atLine, addedTexts] of insertsByLine) {
      const addBlank = needsBlankBeforeHr && atLine === section.separatorLine;
      edits.push(insertLinesEdit(lines, atLine, addBlank ? [...addedTexts, ""] : addedTexts));
    }
  }

  return edits.length ? applyTextEdits(content, edits) : content;
}

function eventInvariantSignature(ev) {
  return JSON.stringify([
    Boolean(ev.isCompanion),
    ev.title,
    ev.startAbs,
    ev.endAbs,
    ev.planStartAbs ?? null,
    ev.planEndAbs ?? null,
    ev.linkMarker ?? null,
  ]);
}

function carryOpenSignature(open) {
  if (!open) return null;
  return JSON.stringify([open.title, open.startAbs, open.linkMarker ?? null]);
}

function carryCompanionsSignature(companions) {
  return [...(companions || [])]
    .sort((a, b) => (a.writeSeq ?? 0) - (b.writeSeq ?? 0))
    .map((c) => JSON.stringify([c.title, c.startAbs, c.linkMarker ?? null]));
}

function companionStackSignature(parsedRes) {
  return [...(parsedRes?.sourceEvents || [])]
    .filter((ev) => ev.isCompanion)
    .sort((a, b) => (a.writeSeq ?? 0) - (b.writeSeq ?? 0))
    .map(eventInvariantSignature);
}

function expandedCompanionStackSignature(parsedRes) {
  return [...(parsedRes?.events || [])]
    .filter((ev) => ev.isCompanion)
    .sort((a, b) => (a.writeSeq ?? 0) - (b.writeSeq ?? 0) || a.startAbs - b.startAbs || a.endAbs - b.endAbs)
    .map(eventInvariantSignature);
}

function warningKey(w) {
  return JSON.stringify([w.date || "", w.hour ?? null, w.raw || "", w.reason || ""]);
}

function multisetContainsAll(superset, subset) {
  const counts = new Map();
  for (const item of superset) counts.set(item, (counts.get(item) || 0) + 1);
  for (const item of subset) {
    const n = counts.get(item) || 0;
    if (n <= 0) return false;
    counts.set(item, n - 1);
  }
  return true;
}

function verifySlotSafetyInvariant({
  beforeParsed,
  candidateContent,
  date,
  dayIndex,
  prior,
  nextContent,
  nextDate,
  slot,
}) {
  const fm = extractFrontmatter(candidateContent);
  if (fm.unclosed) return { ok: false, reason: "改写后顶部属性异常" };
  const section = findTimelineSection(fm.lines, fm.endLine);
  if (!section.found || section.truncatedByStampLine !== -1) {
    return { ok: false, reason: "改写后时间轴区块结构异常" };
  }
  const hourLines = extractHourLines(fm.lines, section);
  const afterParsed = parseTimelineRows({ date, dayIndex }, hourLines, null, prior || {});

  // Eligible placeholders have no warning of their own. Keep warnings for other
  // occurrences of the same text (e.g. a rejected int earlier on this line).
  const beforeWarningsAllowed = beforeParsed.warnings;
  if (
    afterParsed.warnings.length > beforeWarningsAllowed.length ||
    !multisetContainsAll(
      beforeWarningsAllowed.map(warningKey),
      afterParsed.warnings.map(warningKey)
    )
  ) {
    const extra = afterParsed.warnings.find(
      (w) => !beforeWarningsAllowed.some((bw) => warningKey(bw) === warningKey(w))
    );
    return {
      ok: false,
      reason: "改写引入了新的时间轴语法告警" + (extra ? `（${extra.raw}：${extra.reason}）` : ""),
    };
  }

  // 2) All companion events AND their `writeSeq` relative layer order must remain 100% identical
  if (
    JSON.stringify(companionStackSignature(beforeParsed)) !==
      JSON.stringify(companionStackSignature(afterParsed)) ||
    JSON.stringify(expandedCompanionStackSignature(beforeParsed)) !==
      JSON.stringify(expandedCompanionStackSignature(afterParsed))
  ) {
    return { ok: false, reason: "改写影响了既有伴随事项区间或上下图层顺序" };
  }

  // Unclosed companions at day end (including `writeSeq` order) must also remain identical
  if (
    JSON.stringify(carryCompanionsSignature(beforeParsed.carry?.companions)) !==
    JSON.stringify(carryCompanionsSignature(afterParsed.carry?.companions))
  ) {
    return { ok: false, reason: "改写影响了未闭合伴随事项或图层顺序" };
  }

  // 3) All non-target locked main events must remain 100% identical
  let targetMainDropped = false;
  const lockedMainBefore = [];
  for (const ev of beforeParsed.events) {
    if (ev.isCompanion) continue;
    const isSlotTargetMain =
      !isPlaceholderSlotKind(slot.kind) &&
      !slot.isTrailing &&
      !targetMainDropped &&
      ev.startAbs === slot.startAbs &&
      ev.endAbs === slot.endAbs &&
      ev.title === slot.originalTitle &&
      ev.lineNumber === slot.openLineNumber;
    if (isSlotTargetMain) {
      targetMainDropped = true;
      continue;
    }
    lockedMainBefore.push(eventInvariantSignature(ev));
  }

  // Check 1-to-1 preservation of every locked main event, AND confirm every newly added main event lies inside slot bounds
  const remainingLocked = new Map();
  for (const s of lockedMainBefore) remainingLocked.set(s, (remainingLocked.get(s) || 0) + 1);
  const newMainEvents = [];
  for (const ev of afterParsed.events) {
    if (ev.isCompanion) continue;
    const sig = eventInvariantSignature(ev);
    const n = remainingLocked.get(sig) || 0;
    if (n > 0) {
      remainingLocked.set(sig, n - 1);
    } else {
      newMainEvents.push(ev);
    }
  }
  for (const count of remainingLocked.values()) {
    if (count > 0) {
      return { ok: false, reason: "改写导致非目标锁定主事项发生时间或属性漂移" };
    }
  }
  for (const ev of newMainEvents) {
    if (ev.startAbs < slot.startAbs || ev.endAbs > slot.endAbs) {
      return { ok: false, reason: "新生成事项超出目标槽位边界" };
    }
    if (ev.durationMin <= 0) {
      return { ok: false, reason: "新生成事项因同分钟闭合导致时长归零" };
    }
  }

  // 4) Carry open invariant
  if (slot.kind !== "whitelist-trailing-open") {
    if (carryOpenSignature(beforeParsed.carry?.open) !== carryOpenSignature(afterParsed.carry?.open)) {
      return { ok: false, reason: "改写意外改变了日终未闭合事项" };
    }
  } else if (slot.keepTrailingOpen && typeof nextContent === "string" && nextDate) {
    if (!afterParsed.carry?.open) {
      return { ok: false, reason: "跨夜开区间意外闭合，会破坏次日收尾" };
    }
  } else if (!slot.keepTrailingOpen && afterParsed.carry?.open) {
    return { ok: false, reason: "尾部槽位未能正常闭合" };
  }

  // 5) Next-day carry invariant: when `nextContent` is supplied, verify next day's cross-midnight
  //    closures and `lastEndAbs`-inherited events suffer zero drift and zero new warnings!
  if (typeof nextContent === "string" && nextDate) {
    const nextBefore = parseNextDayWithCarry(nextContent, nextDate, beforeParsed.carry);
    const nextAfter = parseNextDayWithCarry(nextContent, nextDate, afterParsed.carry);
    if (nextBefore && nextAfter) {
      if (
        nextAfter.warnings.length > nextBefore.warnings.length ||
        !multisetContainsAll(
          nextBefore.warnings.map(warningKey),
          nextAfter.warnings.map(warningKey)
        )
      ) {
        return { ok: false, reason: "改写导致次日时间轴出现新增语法告警" };
      }

      if (slot.kind === "whitelist-trailing-open" && slot.keepTrailingOpen) {
        const beforeOpenStart = beforeParsed.carry?.open?.startAbs;
        const afterOpenStart = afterParsed.carry?.open?.startAbs;
        const beforeConsumed = nextBefore.events.find(
          (e) => !e.isCompanion && e.originDate === date && e.startAbs === beforeOpenStart
        );
        const afterConsumed = nextAfter.events.find(
          (e) => !e.isCompanion && e.originDate === date && e.startAbs === afterOpenStart
        );
        if (!beforeConsumed || !afterConsumed || afterConsumed.endAbs !== beforeConsumed.endAbs) {
          return { ok: false, reason: "跨夜开区间无法被次日时间轴正常闭合" };
        }
        const stripOne = (events, targetEv) => {
          let dropped = false;
          const out = [];
          for (const e of events) {
            if (!dropped && e === targetEv) {
              dropped = true;
              continue;
            }
            out.push(eventInvariantSignature(e));
          }
          return out;
        };
        if (
          JSON.stringify(stripOne(nextBefore.events, beforeConsumed)) !==
          JSON.stringify(stripOne(nextAfter.events, afterConsumed))
        ) {
          return { ok: false, reason: "改写导致次日锁定事项发生时间或属性漂移" };
        }
      } else {
        const nextBeforeSigs = nextBefore.events.map(eventInvariantSignature);
        const nextAfterSigs = nextAfter.events.map(eventInvariantSignature);
        if (JSON.stringify(nextBeforeSigs) !== JSON.stringify(nextAfterSigs)) {
          return { ok: false, reason: "改写导致次日跨夜或继承起点的锁定事项发生时间漂移" };
        }
      }
    }
  }

  return { ok: true };
}

function listActiveTodosInSnapshotOrder(content, date) {
  const { tasks } = readDiaryTodos(content, date);
  const active = [];
  for (const task of tasks) {
    if (task.inactive) continue;
    if (task.targetDate && task.targetDate !== date) continue;
    if (task.status !== " " && task.status !== "x") continue;
    const plans = task.plans && task.plans.length ? task.plans : task.plan ? [task.plan] : [];
    if (plans.length) {
      const hasAny = plans.some((seg) => seg.start != null || seg.end != null);
      if (!hasAny) continue;
    }
    active.push(task);
  }
  return active;
}

function verifyTodoAndReminderGuard(beforeContent, candidateContent, date, todoOpts) {
  const activeTasks = listActiveTodosInSnapshotOrder(beforeContent, date);
  const beforeSnap = todoCompletionSnapshot(beforeContent, date, todoOpts);
  const afterSnap = todoCompletionSnapshot(candidateContent, date, todoOpts);

  const beforeEntries = [...beforeSnap.entries()];
  const flippedTitles = [];
  for (let i = 0; i < beforeEntries.length; i++) {
    const [key, beforeDone] = beforeEntries[i];
    const task = activeTasks[i];
    if (!task || task.status !== " ") continue;
    const afterDone = afterSnap.get(key);
    if (beforeDone !== afterDone) {
      flippedTitles.push(task.title);
    }
  }
  if (flippedTitles.length) {
    return {
      ok: false,
      titles: [...new Set(flippedTitles)],
      reason: `会触发未勾待办状态翻转（${[...new Set(flippedTitles)].join("、")}）`,
    };
  }

  const beforeRem = collectTodayTodoReminders(beforeContent, date, todoOpts).items;
  const afterRem = collectTodayTodoReminders(candidateContent, date, todoOpts).items;
  if (formatTodoReminderDigest(beforeRem) !== formatTodoReminderDigest(afterRem)) {
    const beforeSet = new Set(beforeRem.map((r) => r.id));
    const afterSet = new Set(afterRem.map((r) => r.id));
    const changedTitles = [
      ...beforeRem.filter((r) => !afterSet.has(r.id)).map((r) => r.displayTitle),
      ...afterRem.filter((r) => !beforeSet.has(r.id)).map((r) => r.displayTitle),
    ];
    const uniq = [...new Set(changedTitles)];
    return {
      ok: false,
      titles: uniq,
      reason: `会影响活跃 (T 提醒状态（${uniq.join("、") || "提醒变更"}）`,
    };
  }

  return { ok: true };
}

function diffHourLineTokens(beforeText, afterText) {
  const stripHour = (line) => {
    const m = /^\s*(?:[01]\d|2[0-3])(?:[:：\s]+)(.*)$/.exec(String(line || ""));
    return m ? m[1].trim().split(/\s+/).filter(Boolean) : [];
  };
  const a = stripHour(beforeText);
  const b = stripHour(afterText);
  if (!b.length) return [];
  if (beforeText === afterText) {
    return b.map((text) => ({ text, added: false }));
  }
  // LCS to mark only added/modified tokens cleanly
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const matchedB = new Set();
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      matchedB.add(j);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return b.map((text, idx) => ({ text, added: !matchedB.has(idx) }));
}

function computeMinimalDocumentEdits(originalContent, finalContent) {
  if (originalContent === finalContent) return [];
  const origFm = extractFrontmatter(originalContent);
  const origSec = findTimelineSection(origFm.lines, origFm.endLine);
  const finalFm = extractFrontmatter(finalContent);
  const finalSec = findTimelineSection(finalFm.lines, finalFm.endLine);
  if (!origSec.found || !finalSec.found) return [];

  // Fast path: same line count -> emit strict per-line `lineEdit` for changed timeline lines only
  if (origFm.lines.length === finalFm.lines.length) {
    const edits = [];
    for (let i = 0; i < origFm.lines.length; i++) {
      if (origFm.lines[i] !== finalFm.lines[i]) {
        edits.push(lineEdit(i, origFm.lines[i], finalFm.lines[i]));
      }
    }
    return edits;
  }

  // Missing hour lines were inserted: map by hour number to preserve exact minimal edits
  const origRows = extractHourLines(origFm.lines, origSec);
  const finalRows = extractHourLines(finalFm.lines, finalSec);
  const origByHour = new Map(origRows.map((r) => [r.hour, r]));
  const edits = [];
  const insertsByLine = new Map();
  const origHoursSorted = [...origRows].sort((a, b) => a.hour - b.hour);

  for (const fr of finalRows) {
    const or = origByHour.get(fr.hour);
    if (or) {
      if (or.text !== fr.text) {
        edits.push(lineEdit(or.lineNumber, or.text, fr.text));
      }
    } else {
      let atLine = origHoursSorted.find((eh) => eh.hour > fr.hour)?.lineNumber ?? origSec.endLine + 1;
      while (atLine > origSec.startLine && !origFm.lines[atLine - 1]?.trim()) atLine--;
      if (!insertsByLine.has(atLine)) insertsByLine.set(atLine, []);
      insertsByLine.get(atLine).push(fr.text);
    }
  }
  const needsBlankBeforeHr =
    origSec.separatorLine !== -1 &&
    origSec.separatorLine > 0 &&
    Boolean(origFm.lines[origSec.separatorLine - 1]?.trim());
  for (const [atLine, addedTexts] of insertsByLine) {
    const addBlank = needsBlankBeforeHr && atLine === origSec.separatorLine;
    edits.push(insertLinesEdit(origFm.lines, atLine, addBlank ? [...addedTexts, ""] : addedTexts));
  }

  // Verify exact equivalence; if anything diverged (e.g. blank-line placement), replace section lines cleanly
  if (applyTextEdits(originalContent, edits) !== finalContent) {
    const origStart = origSec.startLine;
    const origEnd = origSec.separatorLine !== -1 ? origSec.separatorLine : origSec.endLine;
    const finalEnd = finalSec.separatorLine !== -1 ? finalSec.separatorLine : finalSec.endLine;
    return [
      {
        from: { line: origStart, ch: 0 },
        to: { line: origEnd, ch: origFm.lines[origEnd].length },
        text: finalFm.lines.slice(finalSec.startLine, finalEnd + 1).join("\n"),
      },
    ];
  }
  return edits;
}

function buildPreviewRows(originalContent, finalContent) {
  const getMap = (text) => {
    const fm = extractFrontmatter(text);
    const sec = findTimelineSection(fm.lines, fm.unclosed ? fm.lines.length - 1 : fm.endLine);
    const rows = extractHourLines(fm.lines, sec);
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.hour)) map.set(r.hour, r.text);
    }
    return map;
  };
  const beforeMap = getMap(originalContent);
  const afterMap = getMap(finalContent);
  const previewRows = [];
  const changedHours = [];

  for (let h = 0; h < 24; h++) {
    const hourLabel = String(h).padStart(2, "0");
    const beforeText = beforeMap.get(h) ?? `${hourLabel} `;
    const afterText = afterMap.get(h) ?? `${hourLabel} `;
    const changed = beforeText !== afterText;
    if (changed) changedHours.push(h);
    previewRows.push({
      hour: h,
      hourLabel,
      changed,
      beforeText,
      afterText,
      segments: diffHourLineTokens(beforeText, afterText),
    });
  }
  return { previewRows, changedHours };
}

/**
 * Pure 0-token diary timeline reconciliation engine.
 */
function reconcileDiaryTimeline(options = {}) {
  const content = typeof options.content === "string" ? options.content.replace(/\r\n/g, "\n") : "";
  const date = String(options.date || "").trim();
  const path = String(options.path || "");
  const dayIndex = dateKeyToDayIndex(date);
  const rewritableItems = parseRewritableItems(options.rewritableItems);
  const whitelistSet = new Set(rewritableItems);
  const categories =
    Array.isArray(options.categories) && options.categories.length ? options.categories : DEFAULT_CATEGORIES;

  const emptyResult = (ok, reason) => ({
    ok,
    changed: false,
    reason,
    date,
    path,
    content,
    edits: [],
    changedHours: [],
    rewritableItems,
    ledgerSummary: {
      pc: { available: false, updatedAt: null, activeSec: 0, activeMin: 0, lastActiveSec: null, lastActiveLabel: "--" },
      mobile: { available: false, updatedAt: null, activeSec: 0, activeMin: 0, lastActiveSec: null, lastActiveLabel: "--" },
    },
    appliedSlots: [],
    priorityWarnings: [],
    unboundItems: [],
    skippedTodos: [],
    skippedSafety: [],
    skippedNoData: [],
    previewRows: [],
  });

  if (dayIndex == null) return emptyResult(false, "无效的日记日期。");
  const fm0 = extractFrontmatter(content);
  if (fm0.unclosed) return emptyResult(false, "日记顶部属性（frontmatter）尚未闭合，无法收账。");
  const sec0 = findTimelineSection(fm0.lines, fm0.endLine);
  if (!sec0.found) return emptyResult(false, "当前日记未找到时间轴区块。");
  if (sec0.truncatedByStampLine !== -1) {
    return emptyResult(false, "时间轴疑似被正文四位时间戳截断，请先修正后再收账。");
  }

  const prevDate = options.prevDate || dayIndexToDateKey(dayIndex - 1);
  const nextDate = options.nextDate || dayIndexToDateKey(dayIndex + 1);
  const bindings = buildCombinedBindings(options);
  const dictKeywordMap = buildDictionaryKeywordMap(categories);

  const pcPrepared = prepareLedgerTimeline(options.pcLedger, date, "pc", bindings, categories, dictKeywordMap);
  const mobPrepared = prepareLedgerTimeline(options.mobileLedger, date, "mobile", bindings, categories, dictKeywordMap);
  if (!pcPrepared && !mobPrepared) {
    return emptyResult(false, "当日电脑与手机屏幕时间底账均缺失或损坏，无法收账。");
  }

  const prevPcPrepared = prevDate
    ? prepareLedgerTimeline(options.prevPcLedger, prevDate, "pc", bindings, categories, dictKeywordMap)
    : null;
  const prevMobPrepared = prevDate
    ? prepareLedgerTimeline(options.prevMobileLedger, prevDate, "mobile", bindings, categories, dictKeywordMap)
    : null;

  const tokenTitleByCanonical = new Map();
  const unboundMetaByCanonical = new Map();
  for (const prep of [prevPcPrepared, prevMobPrepared, pcPrepared, mobPrepared]) {
    if (!prep) continue;
    for (const [k, v] of prep.tokenTitleByCanonical) tokenTitleByCanonical.set(k, v);
    for (const [k, v] of prep.unboundMetaByCanonical) {
      if (!unboundMetaByCanonical.has(k)) unboundMetaByCanonical.set(k, v);
    }
  }

  const ledgerSummary = {
    pc: pcPrepared
      ? {
          available: true,
          updatedAt: pcPrepared.updatedAt,
          activeSec: pcPrepared.activeSec,
          activeMin: Math.round(pcPrepared.activeSec / 60),
          lastActiveSec: pcPrepared.lastActiveSec,
          lastActiveLabel: formatClockSec(pcPrepared.lastActiveSec),
        }
      : { available: false, updatedAt: null, activeSec: 0, activeMin: 0, lastActiveSec: null, lastActiveLabel: "--" },
    mobile: mobPrepared
      ? {
          available: true,
          updatedAt: mobPrepared.updatedAt,
          activeSec: mobPrepared.activeSec,
          activeMin: Math.round(mobPrepared.activeSec / 60),
          lastActiveSec: mobPrepared.lastActiveSec,
          lastActiveLabel: formatClockSec(mobPrepared.lastActiveSec),
        }
      : { available: false, updatedAt: null, activeSec: 0, activeMin: 0, lastActiveSec: null, lastActiveLabel: "--" },
  };

  const dayBaseAbs = dayIndex * 1440;
  const latestTodayEndSec = Math.max(pcPrepared?.lastActiveSec ?? -1, mobPrepared?.lastActiveSec ?? -1);
  const latestLedgerActiveAbsMin =
    latestTodayEndSec > 0 ? dayBaseAbs + Math.round(latestTodayEndSec / 60) : null;

  const prior =
    typeof options.prevContent === "string" && prevDate
      ? extractPrevDayCarry(options.prevContent, prevDate)
      : undefined;
  const todoOpts = {
    prior,
    ...(typeof options.prevContent === "string" && prevDate
      ? { prevDate, prevContent: options.prevContent }
      : {}),
  };

  // Precompute continuous prevDay + today combined device timelines and default dedupe
  const combinedPc = combineDeviceTimeline(prevPcPrepared?.timeline, pcPrepared?.timeline);
  const combinedMob = combineDeviceTimeline(prevMobPrepared?.timeline, mobPrepared?.timeline);
  const baseShiftAbsSec = (dayIndex - 1) * 86400;
  const defaultDeduped = deduplicateDualDeviceTimeline(combinedPc, combinedMob, { preserveDevice: true }).map((seg) => ({
    startAbsSec: baseShiftAbsSec + seg.startSec,
    endAbsSec: baseShiftAbsSec + seg.endSec,
    durationSec: seg.durationSec,
    device: seg.device,
    title: seg.title,
  }));

  // Discover initial target slots on original content
  const initialAnalysis = analyzeTimelineSlots({
    content,
    date,
    dayIndex,
    prior,
    nextContent: options.nextContent,
    nextDate,
    whitelistSet,
    latestLedgerActiveAbsMin,
  });

  const targetDescriptors = initialAnalysis.slots.map((s) => ({
    id: s.id,
    kind: s.kind,
    startAbs: s.startAbs,
    endAbs: s.endAbs,
  }));
  let workingContent = content;
  let curAnalysis = initialAnalysis;
  let analysisDirty = false;
  const appliedSlots = [];
  const priorityWarnings = [];
  const skippedTodos = [];
  const skippedSafety = [];
  const skippedNoData = [];
  const unboundTotals = new Map();

  for (const target of targetDescriptors) {
    if (analysisDirty) {
      curAnalysis = analyzeTimelineSlots({
        content: workingContent,
        date,
        dayIndex,
        prior,
        nextContent: options.nextContent,
        nextDate,
        whitelistSet,
        latestLedgerActiveAbsMin,
      });
      analysisDirty = false;
    }
    // Materializing a successor can change its spelling, kind and line, never
    // its interval. Do not rematch a shortened or expanded placeholder by text.
    const slot = curAnalysis.slots.find((s) => s.id === target.id) ||
      curAnalysis.slots.find((s) =>
        isPlaceholderSlotKind(s.kind) === isPlaceholderSlotKind(target.kind) &&
        s.startAbs === target.startAbs && s.endAbs === target.endAbs
      );
    if (!slot) continue;

    const slotStartLabel = formatAbsLabel(slot.startAbs, dayBaseAbs);
    const slotEndLabel = formatAbsLabel(slot.endAbs, dayBaseAbs);
    const slotLabel = `${slotStartLabel}–${slotEndLabel}`;

    // Build slot-specific priority dedupe if placeholder has priority hints
    let slotDeduped = defaultDeduped;
    let slotPriorityWarnings = [];
    const hasPriorityHints = Boolean(slot.priorityHints && slot.priorityHints.length > 0);
    if (hasPriorityHints) {
      const evalRes = buildPriorityEvaluator(
        slot,
        curAnalysis.parsed,
        combinedPc,
        combinedMob,
        baseShiftAbsSec,
        slot.startAbs * 60,
        slot.endAbs * 60,
        dayBaseAbs
      );
      slotPriorityWarnings = evalRes.warnings;
      if (evalRes.priorityRank) {
        slotDeduped = deduplicateDualDeviceTimeline(combinedPc, combinedMob, {
          preserveDevice: true,
          priorityRank: evalRes.priorityRank,
        }).map((seg) => ({
          startAbsSec: baseShiftAbsSec + seg.startSec,
          endAbsSec: baseShiftAbsSec + seg.endSec,
          durationSec: seg.durationSec,
          device: seg.device,
          title: seg.title,
        }));
      }
    }

    const transformRes = applySlotTransforms(
      slotDeduped,
      slot,
      curAnalysis.parsed,
      slot.startAbs * 60,
      slot.endAbs * 60,
      dayBaseAbs,
      tokenTitleByCanonical
    );
    if (transformRes.warnings.length) {
      slotPriorityWarnings = [...slotPriorityWarnings, ...transformRes.warnings];
    }

    const rewritable = transformRes.activeSegs.find((seg) => seg.transformed && matchesWhitelist(seg.title, whitelistSet));
    if (rewritable) {
      skippedSafety.push({
        slotLabel, startLabel: slotStartLabel, endLabel: slotEndLabel,
        reason: `变换目标「${rewritable.title}」在可改写白名单中，再次收账会覆盖结果。已保留原指令，请更换目标或调整白名单。`,
      });
      priorityWarnings.push(...slotPriorityWarnings);
      continue;
    }

    const synthesized = synthesizeSlotTokens(
      slot,
      transformRes,
      defaultDeduped,
      dayBaseAbs,
      tokenTitleByCanonical,
      hasPriorityHints
    );
    if (synthesized?.skipReason) {
      skippedSafety.push({
        slotLabel, startLabel: slotStartLabel, endLabel: slotEndLabel, reason: synthesized.skipReason,
      });
      priorityWarnings.push(...slotPriorityWarnings);
      continue;
    }
    if (!synthesized || (!synthesized.tokens.length && !synthesized.clearedToBlank)) {
      skippedNoData.push({
        slotLabel,
        startLabel: slotStartLabel,
        endLabel: slotEndLabel,
        originalRaw: slot.originalRaw,
      });
      if (slotPriorityWarnings.length) priorityWarnings.push(...slotPriorityWarnings);
      continue;
    }

    const candidateContent = applySlotMutationToDocument(
      workingContent,
      curAnalysis,
      slot,
      synthesized,
      dayBaseAbs
    );

    if (candidateContent === workingContent) {
      if (slotPriorityWarnings.length) priorityWarnings.push(...slotPriorityWarnings);
      continue;
    }

    // 1) Locked-event zero-drift & zero-new-warning safety assertion (Hardship #6 & #17)
    const safetyCheck = verifySlotSafetyInvariant({
      beforeParsed: curAnalysis.parsed,
      candidateContent,
      date,
      dayIndex,
      prior,
      nextContent: options.nextContent,
      nextDate,
      slot,
    });
    if (!safetyCheck.ok) {
      skippedSafety.push({
        slotLabel,
        startLabel: slotStartLabel,
        endLabel: slotEndLabel,
        reason: safetyCheck.reason,
      });
      if (slotPriorityWarnings.length) priorityWarnings.push(...slotPriorityWarnings);
      continue;
    }

    // 2) Todo 1:1 completion & active `(T` reminder guard (Hardship #7)
    const todoCheck = verifyTodoAndReminderGuard(workingContent, candidateContent, date, todoOpts);
    if (!todoCheck.ok) {
      skippedTodos.push({
        slotLabel,
        startLabel: slotStartLabel,
        endLabel: slotEndLabel,
        reason: todoCheck.reason,
        titles: todoCheck.titles || [],
      });
      if (slotPriorityWarnings.length) priorityWarnings.push(...slotPriorityWarnings);
      continue;
    }

    // Slot passed every guard: commit into workingContent!
    if (candidateContent !== workingContent) {
      workingContent = candidateContent;
      analysisDirty = true;
    }
    if (slotPriorityWarnings.length) priorityWarnings.push(...slotPriorityWarnings);
    appliedSlots.push({
      kind: slot.kind,
      startAbs: slot.startAbs,
      endAbs: slot.endAbs,
      originalRaw: slot.originalRaw,
      startLabel: slotStartLabel,
      endLabel: slotEndLabel,
      usedPriorityHints: hasPriorityHints,
    });

    for (const seg of synthesized.clippedSegs) {
      const meta = unboundMetaByCanonical.get(seg.title);
      if (!meta) continue;
      const cur = unboundTotals.get(seg.title) || { ...meta, durationSec: 0 };
      cur.durationSec += seg.durationSec;
      unboundTotals.set(seg.title, cur);
    }
  }

  const changed = workingContent !== content;
  const edits = changed ? computeMinimalDocumentEdits(content, workingContent) : [];
  const { previewRows, changedHours } = buildPreviewRows(content, workingContent);
  const unboundItems = [...unboundTotals.values()]
    .map((u) => ({ ...u, durationMin: Math.max(1, Math.round(u.durationSec / 60)) }))
    .sort((a, b) => b.durationSec - a.durationSec || a.fallbackTitle.localeCompare(b.fallbackTitle, "zh-CN"));

  let reason = "";
  if (!changed) {
    if (targetDescriptors.length === 0) {
      reason = rewritableItems.length
        ? `未找到可替换的白名单主事项（${rewritableItems.join("、")}）或空置 int / int{...} 占位。`
        : "当前白名单为空，且未找到空置 int / int{...} 占位。";
    } else if (skippedTodos.length || skippedSafety.length) {
      reason = "所有候选时段均因待办/提醒防撞或安全护栏被跳过。";
    } else if (skippedNoData.length === targetDescriptors.length) {
      reason = "候选时段内双端底账暂无活跃记录。";
    } else {
      reason = "当前时间轴已与双端底账一致，无需改动。";
    }
  }

  return {
    ok: true,
    changed,
    reason,
    date,
    path,
    content: workingContent,
    edits,
    changedHours,
    rewritableItems,
    ledgerSummary,
    appliedSlots,
    priorityWarnings,
    unboundItems,
    skippedTodos,
    skippedSafety,
    skippedNoData,
    previewRows,
  };
}

module.exports = {
  DEFAULT_REWRITABLE_ITEMS,
  parseRewritableItems,
  sanitizeTimelineName,
  reconcileDiaryTimeline,
};
