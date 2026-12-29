"use strict";
// Auto-generated single-file Obsidian plugin bundle (zero external runtime deps).
const __modules = {
  "./core/parser.js": function(module, exports, __localRequire) {
"use strict";

const RE_HEADING_TIMELINE = /^#{2,3}\s*(?:((?:[01]\d|2[0-3])[0-5]\d)\s*)?(?:([ABab])\s*)?(?:时间轴|今日待办)\s*$/;
const RE_TASK_LINE = /^([ \t]*)- \[([ xX-])\][ \t]+(.*)$/;
const RE_ANY_HEADING = /^#{1,6}\s+/;
const RE_HR = /^---+\s*$/;
const RE_BODY_STAMP = /^(?:[01]\d|2[0-3])[0-5]\d(?![\d\-/.:~%年])/;
const RE_HOUR_LINE = /^\s*([01]\d|2[0-3])(?:[:：\s]+)(.*)$/;
const RE_HOUR_ONLY = /^\s*([01]\d|2[0-3])\s*$/;

const RE_BARE_RANGE = /^([0-5]\d)\.([0-5]\d)$/;
const RE_BARE_START = /^([0-5]\d)$/;
const RE_CLOSE_ONLY_STD = /^\.([0-5]\d)$/;
const RE_CLOSE_ONLY_LEGACY = /^([0-5]\d)\.$/;
const RE_COMPANION_CLOSE_STD = /^\.([0-5]\d)\+$/;
const RE_COMPANION_CLOSE_LEGACY = /^([0-5]\d)\.\+$/;

const RE_ACTUAL_RANGE = /^([0-5]\d)\.([0-5]\d)(.+)$/;
const RE_ACTUAL_END_STD = /^\.([0-5]\d)(.+)$/;
const RE_ACTUAL_END_LEGACY = /^([0-5]\d)\.([^\d.].*)$/;
const RE_ACTUAL_START = /^([0-5]\d)(.+)$/;
const RE_INTERPOLATED_EVENT = /^int(.+)$/;
const RE_TRAILING_LINK_MARKER = /([1-9]\d?)([)）])$/;

const SLEEP_TITLE_SET = new Set(["睡觉", "上床", "入睡", "就寝", "睡眠"]);

function hasUnmatchedOpenParen(text) {
  let depth = 0;
  for (const ch of String(text || "")) {
    if (ch === "(" || ch === "（") depth += 1;
    else if ((ch === ")" || ch === "）") && depth > 0) depth -= 1;
  }
  return depth > 0;
}

function stripTrailingLinkMarker(text) {
  const input = String(text || "");
  const m = RE_TRAILING_LINK_MARKER.exec(input);
  if (!m) {
    return { cleanPrefix: input, marker: null, rawMarker: "", markerId: null };
  }
  const rawMarker = m[0];
  const cleanPrefix = input.slice(0, input.length - rawMarker.length);
  if (!cleanPrefix.trim() || /\d$/.test(cleanPrefix) || hasUnmatchedOpenParen(cleanPrefix)) {
    return { cleanPrefix: input, marker: null, rawMarker: "", markerId: null };
  }
  return {
    cleanPrefix,
    marker: m[1] + ")",
    rawMarker,
    markerId: m[1],
  };
}

function formatEventDisplayTitle(ev) {
  const title = String(ev?.title || "");
  return ev?.linkMarker ? title + ev.linkMarker : title;
}

function dateKeyToDayIndex(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").trim());
  if (!m) return null;
  const date = new Date(0);
  date.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (date.toISOString().slice(0, 10) !== m[0]) return null;
  const utcMs = date.getTime();
  return Math.floor(utcMs / 86400000);
}

function dayIndexToDateKey(dayIndex) {
  if (!Number.isFinite(dayIndex)) return null;
  return new Date(Math.trunc(dayIndex) * 86400000).toISOString().slice(0, 10);
}

function formatDateKey(dt) {
  const d = dt instanceof Date ? dt : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatHHmm(totalMin) {
  const norm = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = String(Math.floor(norm / 60)).padStart(2, "0");
  const m = String(norm % 60).padStart(2, "0");
  return h + ":" + m;
}

function formatDuration(mins) {
  if (mins == null || !Number.isFinite(mins)) return "--";
  const rounded = Math.round(mins);
  if (rounded < 0) return "-" + formatDuration(-rounded);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return m + "m";
  if (m === 0) return h + "h";
  return h + "h" + String(m).padStart(2, "0") + "m";
}

function parseDurationToMinutes(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;

  let minutes;
  let m;
  if ((m = /^(\d{1,2})\s*(?:h|H|小时)\s*(?:(\d{1,2})\s*(?:m|M|分|分钟)?)?$/.exec(s))) {
    minutes = Number(m[1]) * 60 + Number(m[2] || 0);
  } else if ((m = /^(\d{1,2}):([0-5]\d)$/.exec(s))) {
    minutes = Number(m[1]) * 60 + Number(m[2]);
  } else if ((m = /^(\d{1,4})\s*(?:m|M|分|分钟)$/.exec(s))) {
    minutes = Number(m[1]);
  } else if (/^\d{1,2}(?:\.\d{1,2})?$/.test(s)) {
    minutes = Math.round(Number(s) * 60);
  }
  return minutes <= 1440 ? minutes : null;
}

// Only top-level scalar properties are editable. Keep the original key spelling
// and the whitespace preceding a comment for lossless updates.
function frontmatterEntry(line) {
  const match = /^((?:'([^']+)'|"([^"]+)"|([^'":\s#][^:]*?))\s*:)(.*)$/.exec(line);
  if (!match) return null;
  const key = match[2] ?? match[3] ?? match[4];
  const raw = match[5];
  let quote = "";
  let cut = raw.length;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (quote === '"' && ch === "\\") i++;
      else if (quote === "'" && ch === "'" && raw[i + 1] === "'") i++;
      else if (ch === quote) quote = "";
    } else if ((ch === "'" || ch === '"') && (!i || /\s/.test(raw[i - 1]))) {
      quote = ch;
    } else if (ch === "#" && (!i || /\s/.test(raw[i - 1]))) {
      // Retain a standalone #color value, but discard comment-only "# ...".
      const before = raw.slice(0, i).trimEnd();
      if (!before && /\S/.test(raw[i + 1] || "")) continue;
      cut = before.length;
      break;
    }
  }
  const body = raw.slice(0, cut).trim();
  const value = body.replace(/^(['"])(.*)\1$/, "$2");
  return { key, prefix: match[1], value, body, comment: raw.slice(cut), unclosed: !!quote };
}

function extractFrontmatter(content) {
  const lines = String(content || "").replace(/\r\n/g, "\n").split("\n");
  const props = {};
  let endLine = -1;
  if (lines.length >= 2 && lines[0].trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      const t = lines[i].trim();
      if (t === "---" || t === "...") {
        endLine = i;
        break;
      }
      const entry = frontmatterEntry(lines[i]);
      if (entry) props[entry.key] = entry.value;
    }
  }
  const unclosed = lines[0]?.trim() === "---" && endLine === -1;
  return { props, endLine, lines, unclosed };
}

function findTimelineSection(lines, fmEndLine) {
  const startSearch = fmEndLine >= 0 ? fmEndLine + 1 : 0;
  let headingLine = -1;
  for (let i = startSearch; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (RE_HEADING_TIMELINE.test(trimmed)) {
      headingLine = i;
    }
    break;
  }
  if (headingLine === -1) {
    return {
      found: false,
      headingLine: -1,
      startLine: -1,
      endLine: -1,
      truncatedByStampLine: -1,
      separatorLine: -1,
      taskLines: [],
      hourLineNumbers: [],
    };
  }
  let endLine = lines.length - 1;
  let stoppedByBodyStamp = -1;
  let separatorLine = -1;
  const taskLines = [];
  const hourLineNumbers = [];
  let taskIndent = null;
  for (let i = headingLine + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (RE_HR.test(t) || RE_ANY_HEADING.test(t) || /^(?:```|~~~|今日状态\s*[:：])/.test(t)) {
      if (RE_HR.test(t)) separatorLine = i;
      endLine = i - 1;
      break;
    }
    const task = RE_TASK_LINE.exec(lines[i]);
    if (task) {
      taskLines.push(i);
      taskIndent = Math.min(taskIndent ?? Infinity, task[1].length);
      continue;
    }
    if (taskIndent != null && (!t || /^\s*/.exec(lines[i])[0].length > taskIndent)) continue;
    taskIndent = null;
    if (RE_BODY_STAMP.test(t)) {
      endLine = i - 1;
      stoppedByBodyStamp = i;
      break;
    }
    if (RE_HOUR_LINE.test(lines[i]) || RE_HOUR_ONLY.test(lines[i])) hourLineNumbers.push(i);
  }

  // B3 guard: warn if hour lines still exist immediately after an accidental body stamp
  let truncatedByStampLine = -1;
  if (stoppedByBodyStamp !== -1) {
    for (let j = stoppedByBodyStamp + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (RE_HR.test(t) || RE_ANY_HEADING.test(t)) break;
      if (RE_HOUR_LINE.test(lines[j])) {
        truncatedByStampLine = stoppedByBodyStamp;
        break;
      }
    }
  }

  return {
    found: true,
    headingLine,
    startLine: headingLine + 1,
    endLine,
    truncatedByStampLine,
    separatorLine,
    taskLines,
    hourLineNumbers,
  };
}

function extractMainTitle(title) {
  const text = String(title || "").trim();
  const index = text.search(/[:：]/);
  return index > 0 ? text.slice(0, index).trimEnd() : text;
}

function extractSubTitle(title) {
  const text = String(title || "").trim();
  const index = text.search(/[:：]/);
  return index > 0 ? text.slice(index + 1).trim() : "";
}

function splitDualSubProjectTitle(title) {
  const text = String(title || "").trim();
  const colonIdx = text.search(/[:：]/);
  if (colonIdx <= 0) return null;
  const mainPart = text.slice(0, colonIdx);
  const colonChar = text[colonIdx];
  const subPart = text.slice(colonIdx + 1);
  if (!mainPart.trim() || !subPart.includes("/")) return null;
  const rawParts = subPart.split("/");
  if (rawParts.length !== 2) return null;
  const first = rawParts[0].trim();
  const second = rawParts[1].trim();
  if (!first || !second || (/^\d+$/.test(first) && /^\d/.test(second))) return null;
  return [`${mainPart}${colonChar}${first}`, `${mainPart}${colonChar}${second}`];
}

// Both halves share the unsplit event, including its original plan and clock boundaries.
function logicalEvents(events) {
  return [...new Set(events.map((ev) => ev.sourceEvent || ev))];
}

function expandDualSubProjectEvents(events, dayBaseAbs) {
  const expanded = [];
  for (const ev of events || []) {
    const pair = splitDualSubProjectTitle(ev.title);
    if (!pair || !(ev.durationMin >= 2) || ev.startAbs == null || ev.endAbs == null) {
      expanded.push(ev);
      continue;
    }
    const firstDur = Math.floor(ev.durationMin / 2);
    const secondDur = ev.durationMin - firstDur;
    const midAbs = ev.startAbs + firstDur;

    const makeHalf = (title, hStartAbs, hEndAbs, dur, isFirst) => {
      const startCrossDay = hStartAbs < dayBaseAbs;
      const endCrossDay = hEndAbs < dayBaseAbs;
      return {
        ...ev,
        title,
        sourceTitle: ev.title,
        sourceEvent: ev,
        startAbs: hStartAbs,
        endAbs: hEndAbs,
        startMinOfDay: startCrossDay ? 0 : hStartAbs - dayBaseAbs,
        endMinOfDay: hEndAbs <= dayBaseAbs ? 0 : hEndAbs - dayBaseAbs,
        durationMin: dur,
        crossDay: startCrossDay,
        startLabel: (startCrossDay ? "前日 " : "") + formatHHmm(hStartAbs),
        endLabel: (endCrossDay ? "前日 " : "") + formatHHmm(hEndAbs),
        planStartMin: isFirst ? ev.planStartMin : null,
        planStartAbs: isFirst ? ev.planStartAbs : null,
        planStartDelta: isFirst ? ev.planStartDelta : null,
        planEndMin: isFirst ? null : ev.planEndMin,
        planEndAbs: isFirst ? null : ev.planEndAbs,
        planEndDelta: isFirst ? null : ev.planEndDelta,
      };
    };

    expanded.push(
      makeHalf(pair[0], ev.startAbs, midAbs, firstDur, true),
      makeHalf(pair[1], midAbs, ev.endAbs, secondDur, false)
    );
  }
  return expanded;
}

function isProtectedPrefixForPlan(prefix) {
  // Guard against numbers, delimiters, and version tags like `v20` / `V12` (A6)
  if (!prefix) return true;
  if (/[\d:：./-]$/.test(prefix)) return true;
  if (/[vV]$/.test(prefix)) return true;
  return false;
}

function splitPlanSuffix(body) {
  let text = body;
  let inlineCategory = null;
  let tagRaw = "";
  const tagMatch = /^(.+?)(#[^\s#]+)$/.exec(text);
  if (tagMatch) {
    text = tagMatch[1];
    tagRaw = tagMatch[2];
    inlineCategory = tagRaw.slice(1);
  }

  let linkMarker = null;
  let linkMarkerRaw = "";
  let linkMarkerPos = null;

  let planStartMin = null;
  let planEndMin = null;
  let planRaw = "";

  // Order matters: range -> dot-end -> start-only
  let m = /^(.*?)([0-5]\d)\.([0-5]\d)$/.exec(text);
  if (m) {
    const { cleanPrefix, marker, rawMarker } = stripTrailingLinkMarker(m[1]);
    if (cleanPrefix.length > 0 && (marker || !isProtectedPrefixForPlan(cleanPrefix))) {
      text = cleanPrefix;
      planStartMin = Number(m[2]);
      planEndMin = Number(m[3]);
      planRaw = m[2] + "." + m[3];
      if (marker) {
        linkMarker = marker;
        linkMarkerRaw = rawMarker;
        linkMarkerPos = "after-title";
      }
    }
  }
  if (!planRaw) {
    m = /^(.*?)\.([0-5]\d)$/.exec(text);
    if (m) {
      const { cleanPrefix, marker, rawMarker } = stripTrailingLinkMarker(m[1]);
      if (cleanPrefix.length > 0 && (marker || !isProtectedPrefixForPlan(cleanPrefix))) {
        text = cleanPrefix;
        planEndMin = Number(m[2]);
        planRaw = "." + m[2];
        if (marker) {
          linkMarker = marker;
          linkMarkerRaw = rawMarker;
          linkMarkerPos = "after-title";
        }
      }
    }
  }
  if (!planRaw) {
    m = /^(.*?)([0-5]\d)$/.exec(text);
    if (m) {
      const { cleanPrefix, marker, rawMarker } = stripTrailingLinkMarker(m[1]);
      if (cleanPrefix.length > 0 && (marker || !isProtectedPrefixForPlan(cleanPrefix))) {
        text = cleanPrefix;
        planStartMin = Number(m[2]);
        planRaw = m[2];
        if (marker) {
          linkMarker = marker;
          linkMarkerRaw = rawMarker;
          linkMarkerPos = "after-title";
        }
      }
    }
  }

  if (!planRaw) {
    const { cleanPrefix, marker, rawMarker } = stripTrailingLinkMarker(text);
    if (marker) {
      text = cleanPrefix;
      linkMarker = marker;
      linkMarkerRaw = rawMarker;
      linkMarkerPos = "after-title";
    }
  }

  return {
    title: text.trim(),
    inlineCategory,
    tagRaw,
    planStartMin,
    planEndMin,
    planRaw,
    linkMarker,
    linkMarkerRaw,
    linkMarkerPos,
  };
}

function splitActualSuffix(body) {
  const suffix = splitPlanSuffix(body);
  const rawBody = String(body || "");
  const arrows = [];
  for (let i = 0; i < rawBody.length; i++) {
    const ch = rawBody[i];
    if (ch === "↑" || ch === "↓") arrows.push(ch);
  }
  if (!arrows.length) return suffix.title ? suffix : { reason: "缺少事项名称" };
  if (arrows.length > 1) {
    const hasUp = arrows.includes("↑");
    const hasDown = arrows.includes("↓");
    if (hasUp && hasDown) return { reason: "同一事项不能同时使用 ↑ 和 ↓" };
    return { reason: "同一事项只能使用一次 " + arrows[0] };
  }
  const arrow = arrows[0];
  if (
    suffix.linkMarker ||
    stripTrailingLinkMarker(suffix.title.slice(0, -1)).marker ||
    /^[1-9]\d?[)）][↑↓]$/.test(suffix.title)
  ) {
    return { reason: arrow + " 不能与绑定序号混用" };
  }
  if (!suffix.title.endsWith(arrow) || suffix.title.includes("#")) {
    return { reason: arrow + " 须紧跟事项名称，位于计划时间和标签之前" };
  }
  return {
    ...suffix,
    upRef: arrow === "↑",
    downRef: arrow === "↓",
    title: suffix.title.slice(0, -1),
  };
}

function splitCompanionSegments(rest) {
  const rawRest = String(rest || "");
  if (!rawRest.includes("+")) {
    const main = splitActualSuffix(rawRest);
    if (main.reason) return { reason: main.reason };
    return { main, companions: [] };
  }
  const parts = rawRest.split("+");
  const isCompanionOnly = parts[0] === "";
  let main = null;
  if (!isCompanionOnly) {
    main = splitActualSuffix(parts[0]);
    if (main.reason) return { reason: main.reason };
  }
  const companions = [];
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (!part) return { reason: "缺少伴随事项名称" };
    const parsedPart = splitActualSuffix(part);
    if (parsedPart.reason) return { reason: parsedPart.reason };
    companions.push({ ...parsedPart, rawPart: part });
  }
  if (!companions.length) return { reason: "缺少伴随事项名称" };
  return { main, companions, isCompanionOnly };
}

function parseEventToken(token, hour) {
  const raw = String(token || "").trim();
  if (!raw) return null;

  if (raw === "int") {
    return {
      kind: "warning",
      hour,
      raw,
      reason: "空插值时间戳，缺少事项名称",
    };
  }
  const intMatch = RE_INTERPOLATED_EVENT.exec(raw);
  if (intMatch) {
    const split = splitCompanionSegments(intMatch[1]);
    if (split.reason) return { kind: "warning", hour, raw, reason: split.reason };
    if (split.isCompanionOnly) {
      return {
        kind: "companion-event",
        isCompanion: true,
        isInterpolated: true,
        hour,
        raw,
        actualRaw: "int",
        actualStartMin: null,
        actualEndMin: null,
        legacyDot: false,
        title: split.companions[0].title,
        companions: split.companions,
      };
    }
    return {
      kind: "interpolated",
      hour,
      raw,
      actualRaw: "int",
      ...split.main,
      ...(split.companions.length ? { companions: split.companions } : {}),
    };
  }

  if (!/^[\d.]/.test(raw) && !raw.includes("↑") && !raw.includes("↓") && !raw.includes("+")) {
    const suffix = splitPlanSuffix(raw);
    if (suffix.title && suffix.planRaw) return { kind: "plan-only", hour, raw, ...suffix };
  }

  // A8: intercept bare `mm.mm` and bare `mm` before legacy/prefix fallbacks
  let m = RE_BARE_RANGE.exec(raw);
  if (m) {
    return {
      kind: "warning",
      hour,
      raw,
      reason: "空时间段，缺少事项名称",
    };
  }
  // A numeric range with invalid minutes (bare `30.60` or titled `12.65吃饭`) must never become a legacy mm.title.
  if (!RE_ACTUAL_RANGE.test(raw) && /^\d{2}\.\d/.test(raw)) {
    return { kind: "warning", hour, raw, reason: "时间戳格式有误（分钟须为 00–59）" };
  }
  m = RE_BARE_START.exec(raw);
  if (m) {
    return {
      kind: "warning",
      hour,
      raw,
      reason: "空时间戳，缺少事项名称",
    };
  }

  m = RE_COMPANION_CLOSE_STD.exec(raw);
  if (m) {
    return {
      kind: "companion-close",
      isCompanion: true,
      hour,
      endMin: Number(m[1]),
      actualEndMin: Number(m[1]),
      raw,
      actualRaw: "." + m[1],
      legacyDot: false,
    };
  }
  m = RE_COMPANION_CLOSE_LEGACY.exec(raw);
  if (m) {
    return {
      kind: "companion-close",
      isCompanion: true,
      hour,
      endMin: Number(m[1]),
      actualEndMin: Number(m[1]),
      raw,
      actualRaw: m[1] + ".",
      legacyDot: true,
    };
  }

  m = RE_CLOSE_ONLY_STD.exec(raw);
  if (m) {
    return {
      kind: "close-only",
      hour,
      endMin: Number(m[1]),
      raw,
      actualRaw: raw,
      legacyDot: false,
    };
  }
  m = RE_CLOSE_ONLY_LEGACY.exec(raw);
  if (m) {
    return {
      kind: "close-only",
      hour,
      endMin: Number(m[1]),
      raw,
      actualRaw: raw,
      legacyDot: true,
    };
  }

  let actualStartMin = null;
  let actualEndMin = null;
  let actualRaw = "";
  let rest = "";
  let legacyDot = false;

  if ((m = RE_ACTUAL_RANGE.exec(raw))) {
    actualStartMin = Number(m[1]);
    actualEndMin = Number(m[2]);
    actualRaw = m[1] + "." + m[2];
    rest = m[3];
  } else if ((m = RE_ACTUAL_END_STD.exec(raw))) {
    actualEndMin = Number(m[1]);
    actualRaw = "." + m[1];
    rest = m[2];
  } else if ((m = RE_ACTUAL_END_LEGACY.exec(raw))) {
    actualEndMin = Number(m[1]);
    actualRaw = m[1] + ".";
    rest = m[2];
    legacyDot = true;
  } else if ((m = RE_ACTUAL_START.exec(raw))) {
    actualStartMin = Number(m[1]);
    actualRaw = m[1];
    rest = m[2];
  } else {
    const looksLikeInvalidMinute = /^(?:\.?\d{2,}|\d{2}\.\d{2})/.test(raw);
    return {
      kind: "warning",
      hour,
      raw,
      reason: looksLikeInvalidMinute
        ? "时间戳格式有误（分钟须为 00–59）"
        : "缺少时间戳前缀",
    };
  }

  const split = splitCompanionSegments(rest);
  if (split.reason) return { kind: "warning", hour, raw, reason: split.reason };
  if (split.isCompanionOnly) {
    return {
      kind: "companion-event",
      isCompanion: true,
      hour,
      raw,
      actualStartMin,
      actualEndMin,
      actualRaw,
      legacyDot,
      title: split.companions[0].title,
      companions: split.companions,
    };
  }
  return {
    kind: "event",
    hour,
    raw,
    actualStartMin,
    actualEndMin,
    actualRaw,
    legacyDot,
    ...split.main,
    ...(split.companions.length ? { companions: split.companions } : {}),
  };
}

/**
 * Round-trip check ensuring a timeline short title will parse back cleanly
 * without splitting into multiple tokens or accidentally stripping a plan/tag suffix.
 */
function validateProjectShortName(shortName) {
  const s = String(shortName || "").trim();
  if (!s) return { valid: false, reason: "短名为空" };
  if (/\s/.test(s)) return { valid: false, reason: "短名不能包含空格" };
  if (s.includes("+")) return { valid: false, reason: "短名不能包含伴随符 +" };
  if (s.includes("↑") || s.includes("↓")) return { valid: false, reason: "短名不能包含指代符 ↑ 或 ↓" };
  if (s.includes("#")) return { valid: false, reason: "短名不能包含 # 标签符" };
  if (/^[.\d]/.test(s)) return { valid: false, reason: "短名不能以数字或小数点开头" };
  if (s.startsWith("int")) return { valid: false, reason: "短名不能以 int 开头" };
  const parsed = parseEventToken("00" + s, 8);
  if (
    !parsed ||
    parsed.kind !== "event" ||
    parsed.title !== s ||
    parsed.planStartMin != null ||
    parsed.planEndMin != null ||
    parsed.linkMarker != null ||
    parsed.inlineCategory != null
  ) {
    return { valid: false, reason: "短名结尾会触发规划时间或标签歧义" };
  }
  return { valid: true, reason: "" };
}

function formatClockHHmm(dt) {
  const d = dt instanceof Date ? dt : new Date();
  return (
    String(d.getHours()).padStart(2, "0") +
    String(d.getMinutes()).padStart(2, "0")
  );
}

/**
 * Extracts the A/B medication list label from a diary's timeline heading
 * (e.g. `## 0730 A 时间轴` or `## 0730A 时间轴`).
 */
function extractTimelineMedLabel(content) {
  const fm = extractFrontmatter(content);
  const section = findTimelineSection(fm.lines, fm.endLine);
  if (!section.found || section.headingLine < 0) return null;
  const heading = fm.lines[section.headingLine].trim();
  const m = RE_HEADING_TIMELINE.exec(heading);
  return m?.[2]?.toUpperCase() ?? null;
}

/**
 * Computes the strict alternating A/B medication list label for `dateKey`.
 * A's next calendar day is always B, and B's next calendar day is always A.
 * Uses the nearest reference diary with an explicit A/B marker when available.
 */
function computeMedListLabel(dateKey, referenceEntries = []) {
  const targetIdx = dateKeyToDayIndex(dateKey);
  if (targetIdx == null) return "A";

  let bestRef = null;
  let bestDist = Infinity;
  for (const ref of referenceEntries || []) {
    if (!ref || !ref.date || !ref.medLabel) continue;
    const label = String(ref.medLabel).trim().toUpperCase();
    if (label !== "A" && label !== "B") continue;
    const refIdx = dateKeyToDayIndex(ref.date);
    if (refIdx == null) continue;
    const dist = Math.abs(targetIdx - refIdx);
    // Prefer closest reference; break ties in favor of an earlier date
    if (
      dist < bestDist ||
      (dist === bestDist && bestRef && refIdx < bestRef.dayIndex)
    ) {
      bestDist = dist;
      bestRef = { dayIndex: refIdx, label };
    }
  }

  if (bestRef) {
    return bestDist % 2 === 0 ? bestRef.label : bestRef.label === "A" ? "B" : "A";
  }
  // Deterministic fallback when no reference diary has A/B yet
  return Math.abs(targetIdx) % 2 === 0 ? "A" : "B";
}

function buildTimelineHeading(nowDate, medLabel) {
  const dt = nowDate instanceof Date ? nowDate : new Date();
  const hhmm = formatClockHHmm(dt);
  const ab =
    medLabel && /^[ABab]$/.test(String(medLabel).trim())
      ? String(medLabel).trim().toUpperCase()
      : computeMedListLabel(formatDateKey(dt));
  return `## ${hhmm} ${ab} 今日待办`;
}

/**
 * Builds a complete 00~23 timeline block with a mandatory blank line before `---`
 * so Markdown / Obsidian never misparses the last hour line (`23 ...`) as a Setext H2 heading.
 */
function buildTimelineSectionLines(prefillByHour = null, headerOptions = null) {
  const heading =
    headerOptions && headerOptions.nowDate
      ? buildTimelineHeading(headerOptions.nowDate, headerOptions.medLabel)
      : headerOptions && headerOptions.heading
      ? headerOptions.heading
      : buildTimelineHeading(new Date(), headerOptions && headerOptions.medLabel);
  const lines = [heading];
  const tasks = headerOptions?.taskLines || [];
  if (tasks.length) lines.push(...tasks, "");
  for (let h = 0; h < 24; h++) {
    const hh = String(h).padStart(2, "0");
    const val =
      prefillByHour && Object.prototype.hasOwnProperty.call(prefillByHour, h)
        ? String(prefillByHour[h] || "").trim()
        : "";
    lines.push(val ? `${hh} ${val}` : `${hh} `);
  }
  lines.push("", "---");
  return lines;
}

/**
 * Tokenizes a single hour line with exact character spans for CodeMirror 6 styling
 * (actual time tint, bold classified title, plan time tint, inline tag).
 * Supports both populated hour lines (`08 00.25吃早餐`) and empty hour slots (`08` / `08 `).
 */
function buildSuffixSpans(part, startCursor) {
  const titleFrom = startCursor;
  const titleTo = titleFrom + (part.title || "").length;
  let cursor = titleTo;
  let markerSpan = null;
  const markerTextLen = (part.linkMarkerRaw || part.linkMarker || "").length;
  if (markerTextLen > 0 && part.linkMarkerPos === "after-title") {
    markerSpan = { from: cursor, to: cursor + markerTextLen };
    cursor += markerTextLen;
  }
  const upRefSpan = part.upRef ? { from: cursor, to: cursor + 1 } : null;
  const downRefSpan = part.downRef ? { from: cursor, to: cursor + 1 } : null;
  if (upRefSpan || downRefSpan) cursor++;
  let planSpan = null;
  if (part.planRaw) {
    planSpan = { from: cursor, to: cursor + part.planRaw.length };
    cursor += part.planRaw.length;
  }
  let tagSpan = null;
  if (part.tagRaw) {
    tagSpan = { from: cursor, to: cursor + part.tagRaw.length };
    cursor += part.tagRaw.length;
  }
  return {
    titleSpan: { from: titleFrom, to: titleTo },
    mainTitleSpan: { from: titleFrom, to: titleFrom + extractMainTitle(part.title).length },
    markerSpan,
    upRefSpan,
    downRefSpan,
    planSpan,
    tagSpan,
    endCursor: cursor,
  };
}

function buildCompanionSpans(companions, startCursor) {
  if (!Array.isArray(companions) || !companions.length) return [];
  let cursor = startCursor;
  const out = [];
  for (const comp of companions) {
    const plusSpan = { from: cursor, to: cursor + 1 };
    cursor += 1;
    const spans = buildSuffixSpans(comp, cursor);
    cursor = spans.endCursor;
    out.push({
      ...comp,
      plusSpan,
      titleSpan: spans.titleSpan,
      mainTitleSpan: spans.mainTitleSpan,
      markerSpan: spans.markerSpan,
      upRefSpan: spans.upRefSpan,
      downRefSpan: spans.downRefSpan,
      planSpan: spans.planSpan,
      tagSpan: spans.tagSpan,
    });
  }
  return out;
}

function tokenizeHourLineWithSpans(lineText) {
  let m = RE_HOUR_LINE.exec(lineText);
  if (!m) {
    const bare = RE_HOUR_ONLY.exec(lineText);
    if (!bare) return null;
    const hourStr = bare[1];
    const hourStart = lineText.indexOf(hourStr);
    return {
      hour: Number(hourStr),
      hourSpan: { from: hourStart, to: hourStart + hourStr.length },
      tokens: [],
    };
  }
  const hourStr = m[1];
  const hour = Number(hourStr);
  const hourStart = lineText.indexOf(hourStr);
  const hourEnd = hourStart + hourStr.length;

  const restStart = lineText.length - m[2].length;
  const tokens = [];
  const reTok = /\S+/g;
  let tm;
  while ((tm = reTok.exec(m[2])) !== null) {
    const raw = tm[0];
    const from = restStart + tm.index;
    const to = from + raw.length;
    const parsed = parseEventToken(raw, hour);
    if (!parsed) continue;
    const span = { from, to };
    if (parsed.kind === "plan-only") {
      tokens.push({ ...parsed, span, planSpan: span });
    } else if (parsed.kind === "close-only") {
      tokens.push({
        ...parsed,
        span,
        actualSpan: { from, to },
      });
    } else if (parsed.kind === "companion-close") {
      const actualTo = from + parsed.actualRaw.length;
      tokens.push({
        ...parsed,
        span,
        actualSpan: { from, to: actualTo },
        plusSpan: { from: actualTo, to },
      });
    } else if (parsed.kind === "companion-event") {
      const actualTo = from + parsed.actualRaw.length;
      const companions = buildCompanionSpans(parsed.companions, actualTo);
      tokens.push({
        ...parsed,
        span,
        actualSpan: { from, to: actualTo },
        companions,
      });
    } else if (parsed.kind === "event" || parsed.kind === "interpolated") {
      const actualFrom = from;
      const actualTo = from + parsed.actualRaw.length;
      const mainSpans = buildSuffixSpans(parsed, actualTo);
      const companions = buildCompanionSpans(parsed.companions, mainSpans.endCursor);
      tokens.push({
        ...parsed,
        span,
        actualSpan: { from: actualFrom, to: actualTo },
        titleSpan: mainSpans.titleSpan,
        mainTitleSpan: mainSpans.mainTitleSpan,
        markerSpan: mainSpans.markerSpan,
        upRefSpan: mainSpans.upRefSpan,
        downRefSpan: mainSpans.downRefSpan,
        planSpan: mainSpans.planSpan,
        tagSpan: mainSpans.tagSpan,
        ...(companions.length ? { companions } : {}),
      });
    } else {
      tokens.push({ ...parsed, span });
    }
  }

  return {
    hour,
    hourSpan: { from: hourStart, to: hourEnd },
    tokens,
  };
}

function extractHourLines(lines, section) {
  if (!section.found) return [];
  const result = [];
  for (const i of section.hourLineNumbers) {
    const text = lines[i];
    if (!text || !text.trim()) continue;
    const parsed = tokenizeHourLineWithSpans(text);
    if (parsed) result.push({ lineNumber: i, text, ...parsed });
  }
  return result;
}

function extractPrevDayCarry(prevContent, prevDate, prevPrior) {
  if (typeof prevContent !== "string") return undefined;
  const prevIdx = dateKeyToDayIndex(prevDate);
  if (prevIdx == null) return undefined;
  const fm = extractFrontmatter(prevContent);
  const section = findTimelineSection(fm.lines, fm.unclosed ? fm.lines.length - 1 : fm.endLine);
  if (!section.found) return undefined;
  const hourLines = extractHourLines(fm.lines, section);
  const prior = prevPrior?.dayIndex != null && prevPrior.dayIndex !== prevIdx - 1 ? undefined : prevPrior ?? undefined;
  return parseTimelineRows({ date: prevDate, dayIndex: prevIdx }, hourLines, null, prior).carry;
}

function extractPrevDayCarryChain(prevDays) {
  let carry;
  for (const day of prevDays) {
    const dayIndex = dateKeyToDayIndex(day.date);
    if (dayIndex == null || carry?.dayIndex !== dayIndex - 1) carry = undefined;
    carry = extractPrevDayCarry(day.content, day.date, carry);
  }
  return carry;
}

function resolvePriorContext(options = {}) {
  const dateStr = options && typeof options.date === "string" ? options.date : null;
  const targetIdx = dateKeyToDayIndex(dateStr);
  let prior = options?.prior || undefined;
  if (!prior && Array.isArray(options?.prevDays)) {
    prior = extractPrevDayCarryChain(options.prevDays);
  } else if (!prior && typeof options?.prevContent === "string") {
    const prevDate =
      options.prevDate || (targetIdx != null ? dayIndexToDateKey(targetIdx - 1) : null);
    if (prevDate) prior = extractPrevDayCarry(options.prevContent, prevDate);
  }
  if (targetIdx != null && prior && prior.dayIndex != null && prior.dayIndex !== targetIdx - 1) {
    prior = undefined;
  }
  const dayIndex =
    targetIdx != null ? targetIdx : prior?.dayIndex != null ? prior.dayIndex + 1 : 0;
  return { date: dateStr || undefined, dayIndex, prior };
}

function emptyTimelinePairs() {
  return {
    upPairs: { byRefToken: new Map(), byPlanToken: new Map() },
    downPairs: {
      byBareToken: new Map(),
      byDownToken: new Map(),
      byRefToken: new Map(),
      byPlanToken: new Map(),
    },
    claimedMarkedKeys: new Set(),
  };
}

function resolveTimelinePairs(hourLines, options = {}) {
  if (!Array.isArray(hourLines) || !hourLines.length) {
    return emptyTimelinePairs();
  }
  const hasCandidate = hourLines.some((row) =>
    row.tokens.some(
      (tok) =>
        tok.upRef ||
        tok.downRef ||
        tok.linkMarker ||
        tok.kind === "close-only" ||
        tok.companions?.some((c) => c.upRef || c.downRef || c.linkMarker) ||
        (tok.kind === "warning" && (RE_BARE_RANGE.test(tok.raw) || RE_BARE_START.test(tok.raw)))
    )
  );
  if (!hasCandidate) return emptyTimelinePairs();
  const { date, dayIndex, prior } = resolvePriorContext(options);
  const { upPairs, downPairs, claimedMarkedKeys } = parseTimelineRows({ date, dayIndex }, hourLines, null, prior);
  return { upPairs, downPairs, claimedMarkedKeys };
}

/**
 * Authoritative pairing of bare timestamps (`mm.mm`, `mm`, isolated `.mm`/`mm.`)
 * and explicit downward `↓` references with subsequent unexecuted `plan-only`
 * tokens (same-hour trailing plans and later-hour plans, unlimited span).
 * Runs through `parseTimelineRows` so anchor transitions, overlaps, `pendingOpen`,
 * and `↑` coexistence match statistics parsing 1:1.
 */
function findCrossHourBareRangePairs(hourLines, options = {}) {
  return resolveTimelinePairs(hourLines, options).downPairs;
}

function isSleepTitle(title) {
  return SLEEP_TITLE_SET.has(extractMainTitle(title));
}

function isNocturnalTier1(ev) {
  if (!ev || ev.isCompanion || !(ev.durationMin > 0) || !isSleepTitle(ev.title)) return false;
  return ev.crossDay === true || (ev.startMinOfDay < 7 * 60 && ev.durationMin >= 60);
}

function isNocturnalTier2(ev) {
  if (!ev || ev.isCompanion || !(ev.durationMin > 0) || !isSleepTitle(ev.title)) return false;
  return ev.durationMin >= 180;
}

function selectPrimaryInBedSleep(events) {
  const rank = (a, b) =>
    b.durationMin - a.durationMin ||
    Number(b.crossDay) - Number(a.crossDay) ||
    a.startAbs - b.startAbs;
  const tier1 = (events || []).filter(isNocturnalTier1);
  if (tier1.length) return tier1.sort(rank)[0];
  const tier2 = (events || []).filter(isNocturnalTier2);
  if (tier2.length) return tier2.sort(rank)[0];
  return null;
}

function plannedEndDelta(endAbs, planEndMin) {
  if (planEndMin == null) return null;
  const delta = ((endAbs % 60) + 60) % 60 - planEndMin;
  if (delta < -30) return delta + 60;
  if (delta > 30) return delta - 60;
  return delta;
}

function computePlanEndDelta(endAbs, planEndMin, sameHourBaseAbs = null) {
  if (planEndMin == null) return null;
  return sameHourBaseAbs != null
    ? endAbs - (sameHourBaseAbs + planEndMin)
    : plannedEndDelta(endAbs, planEndMin);
}

const PROTECTED_FREE_DIRS = new Set(["自由笔记", "notes", "可能箱"]);

function normalizeRelPath(relPath) {
  return String(relPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function isProtectedFreeZonePath(relPath) {
  const segments = normalizeRelPath(relPath).split("/").filter(Boolean);
  return segments.some((seg) => PROTECTED_FREE_DIRS.has(seg.toLowerCase()));
}

function isKeepFileName(name) {
  const base = normalizeRelPath(name).split("/").pop() || "";
  return base.toLowerCase().includes("_keep");
}

function splitFileNameExt(fileName) {
  const base = normalizeRelPath(fileName).split("/").pop() || "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return { stem: base, ext: "" };
  return { stem: base.slice(0, dot), ext: base.slice(dot) };
}

function isKeepTakeoverSibling(siblingName, targetName) {
  const sibling = splitFileNameExt(siblingName);
  const target = splitFileNameExt(targetName);
  if (!sibling.stem || !target.stem) return false;
  if (sibling.ext.toLowerCase() !== target.ext.toLowerCase()) return false;
  const sibStem = sibling.stem.toLowerCase();
  const tgtStem = target.stem.toLowerCase();
  return sibStem.includes("_keep") && (sibStem === tgtStem + "_keep" || sibStem.startsWith(tgtStem + "_keep"));
}

function findKeepTakeoverPath(targetRelPath, candidatePaths) {
  const normTarget = normalizeRelPath(targetRelPath);
  const slash = normTarget.lastIndexOf("/");
  const targetDir = slash >= 0 ? normTarget.slice(0, slash).toLowerCase() : "";
  const targetName = slash >= 0 ? normTarget.slice(slash + 1) : normTarget;
  for (const candidate of candidatePaths) {
    const normCand = normalizeRelPath(candidate);
    const cSlash = normCand.lastIndexOf("/");
    const candDir = cSlash >= 0 ? normCand.slice(0, cSlash).toLowerCase() : "";
    if (candDir !== targetDir) continue;
    const candName = cSlash >= 0 ? normCand.slice(cSlash + 1) : normCand;
    if (isKeepTakeoverSibling(candName, targetName)) return candidate;
  }
  return null;
}

function parseClockMinutes(value) {
  const match = /^([01]?\d|2[0-3])(?::|点)?([0-5]\d)(?:分)?$/.exec(String(value ?? "").trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function isTimestampProtected(fm, section, line) {
  const text = fm.lines[line]?.trim() || "";
  return fm.unclosed || line <= fm.endLine ||
    (section.found && line <= section.endLine) ||
    RE_ANY_HEADING.test(text) || RE_HR.test(text);
}

function bodyStartLine(section, fmEndLine) {
  if (!section.found) return fmEndLine + 1;
  return section.separatorLine >= 0 ? section.separatorLine + 1 : section.endLine + 1;
}

// A list marker contributes to the indentation of its closing fence.
function readBodyFence(line, fence) {
  if (fence) {
    const close = /^(\s*)(~{3,}|[\x60]{3,})\s*$/.exec(line);
    if (close && close[1].length >= fence.indent && close[1].length <= fence.indent + 3 &&
        close[2][0] === fence.marker[0] && close[2].length >= fence.marker.length) return null;
    return fence;
  }
  const open = /^(?:(\s*(?:[-*+]|\d+[.)])\s+)| {0,3})(~{3,}|[\x60]{3,})/.exec(line);
  return open ? { marker: open[2], indent: open[1]?.length || 0 } : null;
}

function scanBodyStamps(lines, start, target = -1) {
  let fenceStart = -1;
  let latest = null;
  let fence = null;
  for (let i = start; i < lines.length; i++) {
    const wasInside = Boolean(fence);
    fence = readBodyFence(lines[i], fence);
    if (fence && !wasInside) fenceStart = i;
    if (wasInside && !fence && target >= fenceStart && target <= i) return { fenceEnd: i };
    if (wasInside || fence) continue;
    const stamp = RE_BODY_STAMP.exec(lines[i]);
    if (stamp) latest = Math.max(latest ?? 0, parseClockMinutes(stamp[0]));
  }
  return { latest, unclosedAt: fence && target >= fenceStart ? fenceStart : null };
}

function applyBodyTimestamp(content, cursor, now) {
  const fm = extractFrontmatter(content);
  const section = findTimelineSection(fm.lines, fm.endLine);
  const stamp = formatClockHHmm(now);
  const lines = fm.lines;
  const lastIdx = Math.max(0, lines.length - 1);
  let curLine = Math.max(0, Math.min(lastIdx, Number(cursor?.line) || 0));
  const bodyStart = bodyStartLine(section, fm.endLine);
  if (!fm.unclosed && bodyStart <= lastIdx) {
    // A redirect from the header can also land inside an unfinished fence.
    const target = curLine < bodyStart ? lastIdx : curLine;
    const { fenceEnd, unclosedAt } = scanBodyStamps(lines, bodyStart, target);
    if (unclosedAt != null) {
      const pos = { line: unclosedAt, ch: 0 };
      return {
        blocked: false,
        edits: [{ from: pos, to: pos, text: stamp + "\n" }],
        cursorLine: unclosedAt,
        cursorCh: stamp.length,
      };
    }
    if (fenceEnd != null && curLine >= bodyStart) curLine = fenceEnd;
  }

  // Cursor already in normal body line: insert directly at cursor line
  if (!isTimestampProtected(fm, section, curLine)) {
    const line = lines[curLine];
    const blank = !line.trim();
    const end = { line: curLine, ch: line.length };
    return {
      blocked: false,
      edits: [{
        from: blank ? { line: curLine, ch: 0 } : end,
        to: end,
        text: blank ? stamp : "\n" + stamp,
      }],
      cursorLine: curLine + (blank ? 0 : 1),
      cursorCh: stamp.length,
    };
  }

  // Unclosed frontmatter fallback: append to document end without blocking
  if (fm.unclosed) {
    const line = lines[lastIdx];
    const blank = !line.trim();
    const end = { line: lastIdx, ch: line.length };
    return {
      blocked: false,
      edits: [{
        from: blank ? { line: lastIdx, ch: 0 } : end,
        to: end,
        text: blank ? stamp : "\n" + stamp,
      }],
      cursorLine: lastIdx + (blank ? 0 : 1),
      cursorCh: stamp.length,
    };
  }

  // Cursor is already in body region (e.g., on a body heading or horizontal rule): insert right below
  if (curLine >= bodyStart) {
    const line = lines[curLine];
    const end = { line: curLine, ch: line.length };
    return {
      blocked: false,
      edits: [{
        from: end,
        to: end,
        text: "\n" + stamp,
      }],
      cursorLine: curLine + 1,
      cursorCh: stamp.length,
    };
  }

  // Cursor is inside frontmatter, timeline, or timeline separator: redirect insertion into body
  if (section.found && section.separatorLine === -1 && bodyStart >= lines.length) {
    const lastLine = lines[lastIdx];
    const lastBlank = !lastLine.trim();
    const prevBlank = lastIdx > 0 && !lines[lastIdx - 1].trim();
    const end = { line: lastIdx, ch: lastLine.length };
    let prefix;
    let addedLines;
    if (lastBlank) {
      prefix = prevBlank ? "---\n" : "\n---\n";
      addedLines = prevBlank ? 1 : 2;
    } else {
      prefix = "\n\n---\n";
      addedLines = 3;
    }
    return {
      blocked: false,
      edits: [{
        from: lastBlank ? { line: lastIdx, ch: 0 } : end,
        to: end,
        text: prefix + stamp,
      }],
      cursorLine: lastIdx + addedLines,
      cursorCh: stamp.length,
    };
  }

  if (bodyStart >= lines.length) {
    const end = { line: lastIdx, ch: lines[lastIdx].length };
    return {
      blocked: false,
      edits: [{
        from: end,
        to: end,
        text: "\n" + stamp,
      }],
      cursorLine: lastIdx + 1,
      cursorCh: stamp.length,
    };
  }

  let lastNonBlank = -1;
  for (let i = lastIdx; i >= bodyStart; i--) {
    if (lines[i].trim()) {
      lastNonBlank = i;
      break;
    }
  }
  if (lastNonBlank === -1) {
    const line = lines[bodyStart];
    return {
      blocked: false,
      edits: [{
        from: { line: bodyStart, ch: 0 },
        to: { line: bodyStart, ch: line.length },
        text: stamp,
      }],
      cursorLine: bodyStart,
      cursorCh: stamp.length,
    };
  }

  const nextLineIdx = lastNonBlank + 1;
  if (nextLineIdx < lines.length && !lines[nextLineIdx].trim()) {
    const nextLine = lines[nextLineIdx];
    return {
      blocked: false,
      edits: [{
        from: { line: nextLineIdx, ch: 0 },
        to: { line: nextLineIdx, ch: nextLine.length },
        text: stamp,
      }],
      cursorLine: nextLineIdx,
      cursorCh: stamp.length,
    };
  }

  const targetLine = lines[lastNonBlank];
  const end = { line: lastNonBlank, ch: targetLine.length };
  return {
    blocked: false,
    edits: [{
      from: end,
      to: end,
      text: "\n" + stamp,
    }],
    cursorLine: lastNonBlank + 1,
    cursorCh: stamp.length,
  };
}

function findImmediateNamedCloseForBareStart(hourLines, rowIdx, tokIdx, dayBaseAbs, sAbs) {
  for (let r = rowIdx; r < hourLines.length; r++) {
    const row = hourLines[r];
    const startT = r === rowIdx ? tokIdx + 1 : 0;
    for (let t = startT; t < row.tokens.length; t++) {
      const tok = row.tokens[t];
      if (tok.kind === "plan-only") continue;
      if (tok.kind === "event" && tok.actualStartMin == null && tok.actualEndMin != null && tok.title) {
        const eAbs = dayBaseAbs + row.hour * 60 + tok.actualEndMin;
        if (eAbs >= sAbs && eAbs - sAbs <= 1440) {
          return { row, token: tok };
        }
      }
      return null;
    }
  }
  return null;
}

function finalizePendingOpen(pendingOpen, endAbs, closeLineNumber, doc, dayBaseAbs, closingToken) {
  const duration = endAbs - pendingOpen.startAbs;
  if (duration < 0 || duration > 1440) {
    return { error: "跨时段结束时间早于开始时间或跨度过长" };
  }
  const crossDay = pendingOpen.dayIndex < doc.dayIndex;
  const startOfDay = crossDay ? 0 : pendingOpen.startAbs - dayBaseAbs;
  const endOfDay = endAbs - dayBaseAbs;

  // A4: preserve start-side category and plan unless closing side explicitly overrides
  const title =
    closingToken && closingToken.title ? closingToken.title : pendingOpen.title;
  const linkMarker =
    (closingToken && closingToken.linkMarker) || pendingOpen.linkMarker || null;
  const inlineCategory =
    (closingToken && closingToken.inlineCategory) || pendingOpen.inlineCategory || null;
  const planStartMin =
    closingToken && closingToken.planStartMin != null
      ? closingToken.planStartMin
      : pendingOpen.planStartMin;
  const planEndMin =
    closingToken && closingToken.planEndMin != null
      ? closingToken.planEndMin
      : pendingOpen.planEndMin;

  const openLineBaseAbs = Math.floor(pendingOpen.startAbs / 60) * 60;
  const finalPlanStartAbs =
    closingToken && closingToken.linkedPlanStartAbs != null
      ? closingToken.linkedPlanStartAbs
      : closingToken && closingToken.planStartMin != null
      ? openLineBaseAbs + closingToken.planStartMin
      : pendingOpen.linkedPlanStartAbs != null
      ? pendingOpen.linkedPlanStartAbs
      : planStartMin != null
      ? openLineBaseAbs + planStartMin
      : null;
  const planStartDelta =
    finalPlanStartAbs != null ? pendingOpen.startAbs - finalPlanStartAbs : null;
  const finalPlanEndAbs =
    closingToken && closingToken.linkedPlanEndAbs != null
      ? closingToken.linkedPlanEndAbs
      : closingToken && closingToken.planEndMin != null
      ? null
      : pendingOpen.linkedPlanEndAbs != null
      ? pendingOpen.linkedPlanEndAbs
      : null;
  const sameHourPlan = closingToken?.planEndMin == null && pendingOpen.planStartMin != null &&
    pendingOpen.planEndMin != null && pendingOpen.linkedPlanEndAbs == null;
  const planEndDelta =
    finalPlanEndAbs != null
      ? endAbs - finalPlanEndAbs
      : computePlanEndDelta(endAbs, planEndMin, sameHourPlan ? openLineBaseAbs : null);
  const resolvedPlanEndAbs =
    finalPlanEndAbs != null ? finalPlanEndAbs : planEndDelta != null ? endAbs - planEndDelta : null;

  // Primary nocturnal in-bed flag is assigned uniformly at day level after all events are parsed.
  const isSleepInBed = false;

  return {
    event: {
      date: doc.date,
      originDate: pendingOpen.date,
      lineNumber: pendingOpen.lineNumber,
      closeLineNumber,
      title,
      linkMarker,
      inlineCategory,
      startAbs: pendingOpen.startAbs,
      endAbs,
      startMinOfDay: startOfDay,
      endMinOfDay: endOfDay,
      durationMin: duration,
      crossDay,
      hasReliableStart: true,
      startLabel: (crossDay ? "前日 " : "") + formatHHmm(pendingOpen.startAbs),
      endLabel: formatHHmm(endAbs),
      planStartMin,
      planEndMin,
      planStartAbs: finalPlanStartAbs,
      planEndAbs: resolvedPlanEndAbs,
      planStartDelta,
      planEndDelta,
      isSleepInBed,
      raw:
        closingToken && closingToken.raw
          ? pendingOpen.raw + " -> " + closingToken.raw
          : pendingOpen.raw,
    },
  };
}

function extractDocumentTags(lines, fmEndLine, bodyStart) {
  const tags = new Set();
  const addCleanTag = (raw) => {
    const cleaned = String(raw || "")
      .trim()
      .replace(/^(['"])(.*)\1$/, "$2")
      .replace(/^#+/, "")
      .trim();
    if (!cleaned || /^\d+$/.test(cleaned)) return;
    tags.add(cleaned);
  };
  // 1) Frontmatter `tags` / `tag` property (inline list or YAML block list)
  if (fmEndLine > 0) {
    let inTagsBlock = false;
    for (let i = 1; i < fmEndLine; i++) {
      const line = lines[i] || "";
      const headerMatch = /^(?:tags?|TAGS?)\s*:(.*)$/.exec(line);
      if (headerMatch) {
        const val = headerMatch[1].replace(/\s+#.*$/, "").trim();
        if (val) {
          const inner = val.startsWith("[") && val.endsWith("]") ? val.slice(1, -1) : val;
          for (const part of inner.split(/[,，\s]+/)) addCleanTag(part);
          inTagsBlock = false;
        } else {
          inTagsBlock = true;
        }
        continue;
      }
      if (inTagsBlock) {
        const itemMatch = /^\s*-\s+(.+?)\s*$/.exec(line.replace(/\s+#.*$/, ""));
        if (itemMatch) {
          addCleanTag(itemMatch[1]);
        } else if (line.trim() && !/^\s*#/.test(line)) {
          inTagsBlock = false;
        }
      }
    }
  }
  // 2) Body inline `#tag` occurrences (strictly after timeline section, excluding fenced & inline code)
  let fence = null;
  const reInlineTag = /(?:^|[\s(（[【,;，；])#([^\s#.,;:!?()[\]{}<>"'`，。；：！？（）【】]+)/g;
  for (let i = bodyStart; i < lines.length; i++) {
    const line = lines[i] || "";
    const wasInside = Boolean(fence);
    fence = readBodyFence(line, fence);
    if (wasInside || fence) continue;
    const withoutCode = line.replace(/`[^`]*`/g, " ");
    let m;
    while ((m = reInlineTag.exec(withoutCode)) !== null) {
      addCleanTag(m[1]);
    }
  }
  return [...tags];
}

function extractBodyLines(lines, bodyStart) {
  const out = [];
  for (let i = bodyStart; i < lines.length; i++) {
    const t = String(lines[i] || "").trim();
    if (t) out.push(t);
  }
  return out;
}

function countBodyCharacters(lines, section, fmEndLine) {
  const body = lines.slice(bodyStartLine(section, fmEndLine));
  return body.reduce((sum, line) => {
    const prose = line.trimStart().replace(RE_BODY_STAMP, "").replace(/^今日状态\s*[:：]/, "");
    return sum + Array.from(prose.replace(/\s/g, "")).length;
  }, 0);
}

// Candidate order also determines the meaning of consecutive, unnamed ↑ references.
// Keep a single chronological order for finding adjacent plan halves. Upward
// references visit hours in reverse but still consume each hour left to right.
function createPlanSlots(hourLines, dayBaseAbs) {
  const slots = [];
  for (let rowIdx = 0; rowIdx < hourLines.length; rowIdx++) {
    const row = hourLines[rowIdx];
    const hourBase = dayBaseAbs + row.hour * 60;
    for (let tokIdx = 0; tokIdx < row.tokens.length; tokIdx++) {
      const tok = row.tokens[tokIdx];
      if (tok.kind !== "plan-only" || tok.linkMarker) continue;
      slots.push({
        planLine: row,
        planToken: tok,
        rowIdx,
        tokIdx,
        hourBase,
        planStartAbs: tok.planStartMin == null ? null : hourBase + tok.planStartMin,
        planEndAbs: tok.planEndMin == null ? null : hourBase + tok.planEndMin,
      });
    }
  }
  return slots.sort(comparePlanSlots);
}

function comparePlanSlots(a, b) {
  return a.hourBase - b.hourBase || a.rowIdx - b.rowIdx || a.tokIdx - b.tokIdx;
}

function createUpRefMatcher(slots, dayBaseAbs, previousNight, consumedPlans) {
  const byRefToken = new Map();
  const byPlanToken = new Map();
  const today = [...slots].sort((a, b) => b.hourBase - a.hourBase);

  function match(pool, refLine, refToken) {
    const available = pool.filter((slot) =>
      slot.hourBase < dayBaseAbs + refLine.hour * 60 && !consumedPlans.has(slot.planToken));
    const title = refToken.title;
    let hit = title ? available.find((slot) => slot.planToken.title === title) : available[0];
    if (!hit && title && !/[:：]/.test(title)) {
      hit = available.find((slot) => extractMainTitle(slot.planToken.title) === title);
    }
    if (!hit) return null;
    let start = hit;
    if (hit.planStartAbs == null && hit.planEndAbs != null) {
      const before = (slot) => slot.planToken.title === hit.planToken.title && comparePlanSlots(slot, hit) < 0;
      let earlier = available.filter(before);
      if (!earlier.length && pool === today && refLine.hour < 6) {
        earlier = previousNight.filter((slot) => !consumedPlans.has(slot.planToken) && before(slot));
      }
      // Only the last start in the nearest hour can own this end. If there
      // are several starts, consume the earlier ones alone in written order.
      const sameHour = earlier.filter((slot) => slot.hourBase === earlier[0].hourBase);
      const nearest = sameHour[sameHour.length - 1];
      if (nearest?.planStartAbs != null && nearest.planEndAbs == null) {
        start = sameHour[0];
        if (start !== nearest) hit = start;
      }
    }
    const plan = hit.planToken;
    return {
      ...hit, refLine, refToken, title: plan.title,
      planLines: start === hit ? [hit.planLine] : [start.planLine, hit.planLine],
      planTokens: start === hit ? [plan] : [start.planToken, plan],
      planStartAbs: start.planStartAbs, planStartMin: start.planToken.planStartMin,
      planEndMin: plan.planEndMin, inlineCategory: plan.inlineCategory || start.planToken.inlineCategory,
    };
  }

  return {
    pairs: { byRefToken, byPlanToken },
    lookup: (line, tok) => match(today, line, tok) ||
      (line.hour < 6 ? match(previousNight, line, tok) : null),
    commit(pair) {
      if (!pair) return;
      byRefToken.set(pair.refToken, pair);
      for (const token of pair.planTokens) {
        byPlanToken.set(token, pair);
        consumedPlans.add(token);
      }
    },
    release(pair) {
      if (!pair) return;
      byRefToken.delete(pair.refToken);
      for (const token of pair.planTokens) {
        byPlanToken.delete(token);
        consumedPlans.delete(token);
      }
    },
    remainingNight: () => today.filter((slot) =>
      slot.planLine.hour >= 18 && !consumedPlans.has(slot.planToken)),
  };
}

// Forward/downward sequential matcher shared by bare timestamps (`mm.mm`, `mm`,
// isolated `.mm`/`mm.`) and explicit `↓` references (unnamed or named).
function createDownRefMatcher(slots, dayBaseAbs, consumedPlans) {
  const byBareToken = new Map();
  const byDownToken = new Map();
  const byRefToken = new Map();
  const byPlanToken = new Map();

  function lookup(refLine, refTokIdx, refToken, { isBare = false } = {}) {
    const refHourBase = dayBaseAbs + refLine.hour * 60;
    const available = slots.filter(
      (slot) =>
        !consumedPlans.has(slot.planToken) &&
        (slot.hourBase > refHourBase || (slot.planLine === refLine && slot.tokIdx > refTokIdx))
    );
    const title = refToken?.title || "";
    let hit = title ? available.find((slot) => slot.planToken.title === title) : available[0];
    if (!hit && title && !/[:：]/.test(title)) {
      hit = available.find((slot) => extractMainTitle(slot.planToken.title) === title);
    }
    if (!hit) return null;

    const plan = hit.planToken;
    let end = hit;
    if (hit.planStartAbs != null && hit.planEndAbs == null) {
      const nextSameTitle = available.find(
        (slot) => comparePlanSlots(slot, hit) > 0 && slot.planToken.title === plan.title
      );
      if (nextSameTitle && nextSameTitle.planStartAbs == null && nextSameTitle.planEndAbs != null) {
        end = nextSameTitle;
      }
    }

    return {
      refLine,
      refToken,
      bareLine: refLine,
      bareToken: refToken,
      planLine: hit.planLine,
      planToken: plan,
      planLines: end === hit ? [hit.planLine] : [hit.planLine, end.planLine],
      planTokens: end === hit ? [plan] : [plan, end.planToken],
      title: plan.title,
      planStartAbs: hit.planStartAbs,
      planEndAbs: end.planEndAbs,
      planStartMin: plan.planStartMin,
      planEndMin: end.planToken.planEndMin,
      inlineCategory: plan.inlineCategory || end.planToken.inlineCategory || null,
      isBare,
      endHour: null,
    };
  }

  return {
    pairs: { byBareToken, byDownToken, byRefToken, byPlanToken },
    lookup,
    commit(pair) {
      if (!pair) return;
      byRefToken.set(pair.refToken, pair);
      byDownToken.set(pair.refToken, pair);
      if (pair.isBare) byBareToken.set(pair.refToken, pair);
      for (const token of pair.planTokens) {
        byPlanToken.set(token, pair);
        consumedPlans.add(token);
      }
    },
    release(pair) {
      if (!pair) return;
      pair.endHour = null;
      byRefToken.delete(pair.refToken);
      byDownToken.delete(pair.refToken);
      if (pair.isBare) byBareToken.delete(pair.refToken);
      for (const token of pair.planTokens) {
        if (byPlanToken.get(token) === pair) byPlanToken.delete(token);
        consumedPlans.delete(token);
      }
    },
  };
}

// Use the same validation and anchor transitions as the statistics parser. Keep
// the original token objects as map keys for sync, quick insertion and decoration.
function findUpRefPairs(hourLines, secondArg, options) {
  const opts =
    options && typeof options === "object"
      ? options
      : secondArg && typeof secondArg === "object" && !("byPlanToken" in secondArg)
      ? secondArg
      : {};
  return resolveTimelinePairs(hourLines, opts).upPairs;
}

// Explicit ↑/↓ suffixes describe slots in the reference hour. Keep their absolute
// offsets, just like inherited endpoints, even when the difference exceeds 30m.
function resolvePlanFields(token, linked, lineBaseAbs) {
  const explicitAbs = (minute, inherited) =>
    minute == null ? inherited ?? null : (token.upRef || token.downRef) ? lineBaseAbs + minute : null;
  return {
    inlineCategory: token.inlineCategory || linked?.inlineCategory || null,
    planStartMin: token.planStartMin ?? linked?.planStartMin ?? null,
    planEndMin: token.planEndMin ?? linked?.planEndMin ?? null,
    linkedPlanStartAbs: explicitAbs(token.planStartMin, linked?.planStartAbs),
    linkedPlanEndAbs: explicitAbs(token.planEndMin, linked?.planEndAbs),
  };
}

function parseTimelineRows(doc, hourLines, _unusedPairs, prior = {}) {
  let lastEndAbs = prior.endAbs ?? null;
  let lastMainEndAbs = prior.mainEndAbs ?? prior.endAbs ?? null;
  let pendingOpen = prior.open ?? null;
  const inheritedPrevDate = prior.date;
  const inheritedMarkedPlans = prior.markedPlans || new Map();
  let producedEndAbs = null;
  let producedMainEndAbs = null;
  let producedOpen = null;
  let pendingInt = null;
  const pendingCompanions = (prior.companions || []).map((item) => ({ ...item }));

  const dayBaseAbs = doc.dayIndex * 1440;
  const intGapAnchors = [];
  let lastEndSource =
    lastEndAbs != null && !pendingOpen
      ? { abs: lastEndAbs, lineNumber: null, hour: null, tokenSpan: null }
      : null;
  let lastEndInterrupted = false;
  let pendingBareInt = null;
  const recordIntGapAnchor = (nextStartAbs, hl, token) => {
    let created = null;
    if (
      !pendingOpen &&
      !pendingInt &&
      lastEndAbs != null &&
      lastEndSource != null &&
      lastEndSource.abs === lastEndAbs &&
      nextStartAbs > lastEndAbs &&
      lastEndAbs >= dayBaseAbs &&
      nextStartAbs <= dayBaseAbs + 1440
    ) {
      created = {
        startMin: lastEndAbs - dayBaseAbs,
        endMin: nextStartAbs - dayBaseAbs,
        prevLine: lastEndInterrupted ? null : lastEndSource.lineNumber,
        prevHour: lastEndInterrupted ? null : lastEndSource.hour,
        prevTokenEnd: lastEndInterrupted ? null : (lastEndSource.tokenSpan ? lastEndSource.tokenSpan.to : null),
        nextLine: hl.lineNumber,
        nextHour: hl.hour,
        nextTokenFrom: token.span ? token.span.from : null,
        existingBareInt: pendingBareInt ? { ...pendingBareInt } : null,
      };
      intGapAnchors.push(created);
    }
    pendingBareInt = null;
    return created;
  };
  const dropGapAnchor = (anchor) => {
    if (!anchor) return;
    const idx = intGapAnchors.indexOf(anchor);
    if (idx !== -1) intGapAnchors.splice(idx, 1);
  };
  const setLastEndSource = (abs, hl, token) => {
    lastEndSource = { abs, lineNumber: hl.lineNumber, hour: hl.hour, tokenSpan: token.span || null };
    lastEndInterrupted = false;
    pendingBareInt = null;
  };
  const markLastEndInterrupted = () => {
    lastEndInterrupted = true;
    pendingBareInt = null;
  };
  const consumedPlans = new Set();
  const slots = createPlanSlots(hourLines, dayBaseAbs);
  const up = createUpRefMatcher(slots, dayBaseAbs, prior.night || [], consumedPlans);
  const down = createDownRefMatcher(slots, dayBaseAbs, consumedPlans);
  const commitRefs = (upPair, downPair, markedPlan) => {
    up.commit(upPair);
    down.commit(downPair);
    if (markedPlan) consumedPlans.add(markedPlan);
  };
  const markDownPairClosed = (pair, endAbs) => {
    if (pair && typeof endAbs === "number") {
      pair.endHour = Math.floor((endAbs - dayBaseAbs) / 60);
    }
  };
  const releaseRefs = (entry) => {
    if (!entry) return;
    up.release(entry.upPair);
    down.release(entry.downPair);
    if (entry.markedPlan) consumedPlans.delete(entry.markedPlan);
  };
  const events = [];
  const closedByNextStart = new Set();
  const warnings = [];
  const markedPlanCandidates = new Map();
  const todayMarkedMap = new Map();
  for (const [k, entry] of inheritedMarkedPlans) {
    markedPlanCandidates.set(k, [{ ...entry, fromPrevDay: true }]);
  }
  // A carried open still owns yesterday's slot until it closes or is abandoned.
  if (pendingOpen?.markedPlan && pendingOpen.markedPlan.date === inheritedPrevDate) {
    const markedPlan = { ...pendingOpen.markedPlan, fromPrevDay: true };
    pendingOpen = { ...pendingOpen, markedPlan };
    markedPlanCandidates.set(markedPlan.title + "\0" + markedPlan.linkMarker, [markedPlan]);
    consumedPlans.add(markedPlan);
  }
  for (let i = 0; i < pendingCompanions.length; i++) {
    const comp = pendingCompanions[i];
    if (comp?.markedPlan && comp.markedPlan.date === inheritedPrevDate) {
      const markedPlan = { ...comp.markedPlan, fromPrevDay: true };
      pendingCompanions[i] = { ...comp, markedPlan };
      markedPlanCandidates.set(markedPlan.title + "\0" + markedPlan.linkMarker, [markedPlan]);
      consumedPlans.add(markedPlan);
    }
  }
  for (const hl of hourLines) {
    const rowBaseAbs = dayBaseAbs + hl.hour * 60;
    for (const tok of hl.tokens) {
      if (tok.kind !== "plan-only" || !tok.linkMarker) continue;
      const key = tok.title + "\0" + tok.linkMarker;
      let slot = todayMarkedMap.get(key);
      if (!slot) {
        slot = {
          date: doc.date,
          lineNumber: hl.lineNumber,
          hour: hl.hour,
          title: tok.title,
          linkMarker: tok.linkMarker,
          planStartMin: null,
          planStartAbs: null,
          planEndMin: null,
          planEndAbs: null,
          inlineCategory: null,
          fromPrevDay: false,
        };
        todayMarkedMap.set(key, slot);
        if (!markedPlanCandidates.has(key)) markedPlanCandidates.set(key, []);
        markedPlanCandidates.get(key).push(slot);
      }
      if (tok.planStartMin != null) {
        if (slot.planStartAbs != null) {
          warnings.push({
            date: doc.date,
            lineNumber: hl.lineNumber,
            hour: hl.hour,
            raw: tok.raw,
            reason: "同一事项的绑定序号重复绑定了多个计划开始时间",
          });
        } else {
          slot.planStartMin = tok.planStartMin;
          slot.planStartAbs = rowBaseAbs + tok.planStartMin;
        }
      }
      if (tok.planEndMin != null) {
        if (slot.planEndAbs != null) {
          warnings.push({
            date: doc.date,
            lineNumber: hl.lineNumber,
            hour: hl.hour,
            raw: tok.raw,
            reason: "同一事项的绑定序号重复绑定了多个计划结束时间",
          });
        } else {
          slot.planEndMin = tok.planEndMin;
          slot.planEndAbs = rowBaseAbs + tok.planEndMin;
        }
      }
      if (tok.inlineCategory && !slot.inlineCategory) slot.inlineCategory = tok.inlineCategory;
    }
  }
  const lookupMarkedPlan = (tok, refStartAbs = null, { refEndAbs = null, closingOnly = false } = {}) => {
    if (!tok || !tok.linkMarker || !tok.title) return null;
    const key = tok.title + "\0" + tok.linkMarker;
    const list = markedPlanCandidates.get(key);
    if (!list || !list.length) return null;
    const available = list.filter((slot) => !consumedPlans.has(slot) && (!closingOnly || slot.planEndAbs != null));
    if (!available.length) return null;
    const dist = (slot) => {
      if (closingOnly) {
        return refEndAbs != null && slot.planEndAbs != null
          ? Math.abs(slot.planEndAbs - refEndAbs)
          : 0;
      }
      if (slot.planStartAbs != null && refStartAbs != null) {
        return Math.abs(slot.planStartAbs - refStartAbs);
      }
      const anchor = slot.planEndAbs ?? slot.planStartAbs;
      const ref = refEndAbs ?? refStartAbs;
      return anchor != null && ref != null ? Math.abs(anchor - ref) : 0;
    };
    available.sort((a, b) => dist(a) - dist(b) || Number(b.fromPrevDay) - Number(a.fromPrevDay));
    return available[0];
  };
  let firstEventSeen = false;
  let latestTimelineMin = null;
  const recordTime = (minute) => {
    latestTimelineMin = Math.max(latestTimelineMin ?? 0, minute - dayBaseAbs);
  };
  const advanceEndAnchorFromMain = (endAbs, hl, token) => {
    lastMainEndAbs = endAbs;
    producedMainEndAbs = endAbs;
    if (lastEndAbs == null || endAbs >= lastEndAbs) {
      lastEndAbs = endAbs;
      producedEndAbs = endAbs;
      if (hl && token) setLastEndSource(endAbs, hl, token);
    }
    recordTime(endAbs);
    firstEventSeen = true;
  };
  const advanceEndAnchorFromCompanion = (endAbs, hl, token) => {
    recordTime(endAbs);
    if (!pendingOpen && !pendingInt && (lastEndAbs == null || endAbs > lastEndAbs)) {
      lastEndAbs = endAbs;
      producedEndAbs = endAbs;
      setLastEndSource(endAbs, hl, token);
      firstEventSeen = true;
    }
  };
  const resolveCompanionRefs = (compSpec, hl, tokIdx, refStartAbs, refEndAbs, closingOnly = false) => {
    const cUp = compSpec.upRef ? up.lookup(hl, compSpec) : null;
    const cDown = compSpec.downRef ? down.lookup(hl, tokIdx, compSpec, { isBare: false }) : null;
    const resolvedTitle = cUp ? cUp.title : cDown ? cDown.title : compSpec.title;
    if (compSpec.upRef && !cUp) {
      warnings.push({
        date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: compSpec.rawPart || compSpec.title || "+",
        reason: "找不到更早时段对应的未完成计划事项",
      });
    }
    if (compSpec.downRef && !cDown) {
      warnings.push({
        date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: compSpec.rawPart || compSpec.title || "+",
        reason: "找不到更晚时段对应的未完成计划事项",
      });
    }
    const effectiveSpec = resolvedTitle !== compSpec.title ? { ...compSpec, title: resolvedTitle } : compSpec;
    const cMarked = cUp || cDown ? null : lookupMarkedPlan(effectiveSpec, refStartAbs, { refEndAbs, closingOnly });
    return { effectiveSpec, cUp, cDown, cMarked };
  };
  const openCompanionItem = (compSpec, startAbs, hl, token, tokIdx) => {
    const rowBaseAbs = dayBaseAbs + hl.hour * 60;
    const { effectiveSpec, cUp, cDown, cMarked } = resolveCompanionRefs(compSpec, hl, tokIdx, startAbs, null, false);
    if (!effectiveSpec.title) return;
    commitRefs(cUp, cDown, cMarked);
    const linked = cUp || cDown || cMarked;
    pendingCompanions.push({
      upPair: cUp,
      downPair: cDown,
      markedPlan: cMarked,
      date: doc.date,
      dayIndex: doc.dayIndex,
      lineNumber: hl.lineNumber,
      hour: hl.hour,
      title: effectiveSpec.title,
      linkMarker: effectiveSpec.linkMarker || null,
      ...resolvePlanFields(effectiveSpec, linked, rowBaseAbs),
      startAbs,
      planStartAbs: effectiveSpec.planStartMin != null
        ? rowBaseAbs + effectiveSpec.planStartMin
        : linked?.planStartAbs ?? null,
      raw: token.raw,
    });
    recordTime(startAbs);
  };
  const emitClosedCompanionItem = (compSpec, startAbs, endAbs, hl, token, tokIdx, opts = {}) => {
    const duration = endAbs - startAbs;
    if (duration < 0 || duration > 1440) {
      warnings.push({
        date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: token.raw,
        reason: "伴随事项结束时间早于开始时间或跨度过长",
      });
      return;
    }
    const rowBaseAbs = dayBaseAbs + hl.hour * 60;
    const hasReliableStart = opts.hasReliableStart !== false;
    const { effectiveSpec, cUp, cDown, cMarked } = resolveCompanionRefs(compSpec, hl, tokIdx, startAbs, endAbs, false);
    if (!effectiveSpec.title) return;
    commitRefs(cUp, cDown, cMarked);
    markDownPairClosed(cDown, endAbs);
    const linked = cUp || cDown || cMarked;
    const plan = resolvePlanFields(effectiveSpec, linked, rowBaseAbs);
    const crossDay = startAbs < dayBaseAbs;
    const planStartAbs = effectiveSpec.planStartMin != null
      ? rowBaseAbs + effectiveSpec.planStartMin
      : plan.linkedPlanStartAbs;
    const canCalcPlanStart = hasReliableStart && planStartAbs != null && (!crossDay || linked?.planStartAbs != null);
    const planEndDelta = plan.linkedPlanEndAbs != null
      ? endAbs - plan.linkedPlanEndAbs
      : computePlanEndDelta(endAbs, plan.planEndMin, effectiveSpec.planStartMin != null ? rowBaseAbs : null);
    const planEndAbs = plan.linkedPlanEndAbs != null
      ? plan.linkedPlanEndAbs
      : planEndDelta != null
      ? endAbs - planEndDelta
      : null;
    events.push({
      date: doc.date,
      originDate: crossDay ? inheritedPrevDate || doc.date : doc.date,
      lineNumber: opts.lineNumber ?? hl.lineNumber,
      title: effectiveSpec.title,
      linkMarker: effectiveSpec.linkMarker || null,
      inlineCategory: plan.inlineCategory,
      startAbs,
      endAbs,
      startMinOfDay: crossDay ? 0 : startAbs - dayBaseAbs,
      endMinOfDay: endAbs - dayBaseAbs,
      durationMin: duration,
      crossDay,
      hasReliableStart,
      ...(opts.isInterpolated ? { isInterpolated: true } : {}),
      isCompanion: true,
      startLabel: (crossDay ? "前日 " : "") + formatHHmm(startAbs),
      endLabel: formatHHmm(endAbs),
      planStartMin: plan.planStartMin,
      planEndMin: plan.planEndMin,
      planStartAbs: canCalcPlanStart || Boolean(cUp || cDown || cMarked || effectiveSpec.planStartMin != null) ? planStartAbs : null,
      planEndAbs,
      planStartDelta: canCalcPlanStart ? startAbs - planStartAbs : null,
      planEndDelta,
      isSleepInBed: false,
      raw: token.raw,
    });
    if (!opts.skipAnchorAdvance) {
      advanceEndAnchorFromCompanion(endAbs, hl, token);
    }
  };
  const closeCompanionAt = (idx, endAbs, hl, token, closingSpec = null, tokIdx = 0) => {
    const openComp = pendingCompanions[idx];
    if (!openComp) return false;
    if (endAbs < openComp.startAbs || endAbs - openComp.startAbs > 1440) {
      warnings.push({
        date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: token.raw,
        reason: "伴随事项结束时间早于开始时间或跨度过长",
      });
      return false;
    }
    const rowBaseAbs = dayBaseAbs + hl.hour * 60;
    let closingWithLink = { raw: token.raw };
    let cUp = null;
    let cDown = null;
    let cMarked = null;
    if (closingSpec) {
      const hasOpenPlanStart = openComp.planStartMin != null || openComp.linkedPlanStartAbs != null;
      const refs = resolveCompanionRefs(closingSpec, hl, tokIdx, openComp.startAbs, endAbs, hasOpenPlanStart);
      cUp = refs.cUp;
      cDown = refs.cDown;
      cMarked = refs.cMarked;
      const linked = cUp || cDown || cMarked;
      closingWithLink = {
        ...refs.effectiveSpec,
        ...resolvePlanFields(refs.effectiveSpec, linked, rowBaseAbs),
        raw: token.raw,
      };
    }
    const finalized = finalizePendingOpen(openComp, endAbs, hl.lineNumber, doc, dayBaseAbs, closingWithLink);
    if (finalized.error) {
      warnings.push({
        date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: token.raw,
        reason: finalized.error,
      });
      return false;
    }
    commitRefs(cUp, cDown, cMarked);
    markDownPairClosed(openComp.downPair, endAbs);
    markDownPairClosed(cDown, endAbs);
    pendingCompanions.splice(idx, 1);
    events.push({ ...finalized.event, isCompanion: true });
    advanceEndAnchorFromCompanion(endAbs, hl, token);
    return true;
  };
  const findMatchingCompanionIndex = (compSpec) => {
    for (let i = pendingCompanions.length - 1; i >= 0; i--) {
      const c = pendingCompanions[i];
      const markerOk = !c.linkMarker || !compSpec.linkMarker || c.linkMarker === compSpec.linkMarker;
      if (markerOk && c.title === compSpec.title) return i;
    }
    if (compSpec.title && !/[:：]/.test(compSpec.title)) {
      for (let i = pendingCompanions.length - 1; i >= 0; i--) {
        const c = pendingCompanions[i];
        const markerOk = !c.linkMarker || !compSpec.linkMarker || c.linkMarker === compSpec.linkMarker;
        if (markerOk && extractMainTitle(c.title) === compSpec.title) return i;
      }
    }
    return -1;
  };
  const failPendingInt = (reason) => {
    if (!pendingInt) return;
    warnings.push({
      date: pendingInt.date,
      lineNumber: pendingInt.lineNumber,
      hour: pendingInt.hour,
      raw: pendingInt.raw,
      reason,
    });
    releaseRefs(pendingInt);
    pendingInt = null;
  };
  const resolvePendingInt = (nextStartAbs) => {
    if (!pendingInt) return true;
    const duration = nextStartAbs - pendingInt.startAbs;
    if (duration < 0 || duration > 1440) {
      failPendingInt("int 对应时间段无效（后续开始时间早于前序结束时间或跨度过长）");
      return false;
    }
    const crossDay = pendingInt.startAbs < dayBaseAbs;
    const startOfDay = crossDay ? 0 : pendingInt.startAbs - dayBaseAbs;
    const endOfDay = nextStartAbs - dayBaseAbs;
    const intLineBaseAbs = dayBaseAbs + pendingInt.hour * 60;
    const planStartAbs =
      pendingInt.linkedPlanStartAbs != null
        ? pendingInt.linkedPlanStartAbs
        : pendingInt.planStartMin != null
        ? intLineBaseAbs + pendingInt.planStartMin
        : null;
    const canCalcPlanStart = planStartAbs != null && (!crossDay || pendingInt.linkedPlanStartAbs != null);
    const intPlanEndDelta =
      pendingInt.linkedPlanEndAbs != null
        ? nextStartAbs - pendingInt.linkedPlanEndAbs
        : computePlanEndDelta(
            nextStartAbs,
            pendingInt.planEndMin,
            pendingInt.planStartMin != null ? intLineBaseAbs : null
          );
    const intPlanEndAbs =
      pendingInt.linkedPlanEndAbs != null
        ? pendingInt.linkedPlanEndAbs
        : intPlanEndDelta != null
        ? nextStartAbs - intPlanEndDelta
        : null;
    events.push({
      date: doc.date,
      originDate: crossDay ? inheritedPrevDate || doc.date : doc.date,
      lineNumber: pendingInt.lineNumber,
      title: pendingInt.title,
      linkMarker: pendingInt.linkMarker || null,
      inlineCategory: pendingInt.inlineCategory,
      startAbs: pendingInt.startAbs,
      endAbs: nextStartAbs,
      startMinOfDay: startOfDay,
      endMinOfDay: endOfDay,
      durationMin: duration,
      crossDay,
      hasReliableStart: true,
      isInterpolated: true,
      startLabel: (crossDay ? "前日 " : "") + formatHHmm(pendingInt.startAbs),
      endLabel: formatHHmm(nextStartAbs),
      planStartMin: pendingInt.planStartMin,
      planEndMin: pendingInt.planEndMin,
      planStartAbs,
      planEndAbs: intPlanEndAbs,
      planStartDelta: canCalcPlanStart ? pendingInt.startAbs - planStartAbs : null,
      planEndDelta: intPlanEndDelta,
      isSleepInBed: false,
      raw: pendingInt.raw,
    });
    if (pendingInt.companions?.length) {
      for (const comp of pendingInt.companions) {
        emitClosedCompanionItem(
          comp,
          pendingInt.startAbs,
          nextStartAbs,
          { lineNumber: pendingInt.lineNumber, hour: pendingInt.hour },
          { raw: pendingInt.raw },
          pendingInt.tokIdx || 0,
          { isInterpolated: true, skipAnchorAdvance: true, lineNumber: pendingInt.lineNumber }
        );
      }
    }
    markDownPairClosed(pendingInt.downPair, nextStartAbs);
    advanceEndAnchorFromMain(nextStartAbs, null, null);
    pendingInt = null;
    return true;
  };
  const closePendingOpenByNextStart = (nextStartAbs, nextLineNumber, fallbackWarnReason) => {
    if (!pendingOpen) return;
    const finalized = finalizePendingOpen(
      pendingOpen,
      nextStartAbs,
      nextLineNumber,
      doc,
      dayBaseAbs,
      null
    );
    if (finalized.error) {
      releaseRefs(pendingOpen);
      dropGapAnchor(pendingOpen._gapAnchor);
      markLastEndInterrupted();
      warnings.push({
        date: pendingOpen.date,
        lineNumber: pendingOpen.lineNumber,
        hour: pendingOpen.hour,
        raw: pendingOpen.raw,
        reason: fallbackWarnReason || finalized.error,
      });
    } else {
      markDownPairClosed(pendingOpen.downPair, nextStartAbs);
      events.push(finalized.event);
      closedByNextStart.add(finalized.event);
      advanceEndAnchorFromMain(nextStartAbs, null, null);
    }
    pendingOpen = null;
    producedOpen = null;
  };

  for (let rowIdx = 0; rowIdx < hourLines.length; rowIdx++) {
    const hl = hourLines[rowIdx];
    const lineBaseAbs = dayBaseAbs + hl.hour * 60;
    for (let tokIdx = 0; tokIdx < hl.tokens.length; tokIdx++) {
      const token = hl.tokens[tokIdx];
      if (token.kind === "plan-only") continue;

      if (token.kind === "companion-close") {
        const endAbs = lineBaseAbs + token.endMin;
        if (!pendingCompanions.length) {
          recordTime(endAbs);
          warnings.push({
            date: doc.date,
            lineNumber: hl.lineNumber,
            hour: hl.hour,
            raw: token.raw,
            reason: "找不到对应的未闭合伴随事项",
          });
        } else {
          closeCompanionAt(pendingCompanions.length - 1, endAbs, hl, token, null, tokIdx);
        }
        continue;
      }

      if (token.kind === "companion-event") {
        const comps = token.companions || [];
        if (token.isInterpolated) {
          warnings.push({
            date: doc.date,
            lineNumber: hl.lineNumber,
            hour: hl.hour,
            raw: token.raw,
            reason: "独立伴随事项不支持 int 插值，请写明确起止时间",
          });
          continue;
        }
        if (token.actualStartMin != null && token.actualEndMin != null) {
          const startAbs = lineBaseAbs + token.actualStartMin;
          const endAbs = lineBaseAbs + token.actualEndMin;
          if (endAbs < startAbs) {
            warnings.push({
              date: doc.date,
              lineNumber: hl.lineNumber,
              hour: hl.hour,
              raw: token.raw,
              reason: "伴随事项结束时间早于开始时间（已跳过，未改写前序锚点）",
            });
            continue;
          }
          if (!pendingOpen) {
            recordIntGapAnchor(startAbs, hl, token);
            if (pendingInt && startAbs >= pendingInt.startAbs) {
              resolvePendingInt(startAbs);
            }
          }
          for (const comp of comps) {
            emitClosedCompanionItem(comp, startAbs, endAbs, hl, token, tokIdx);
          }
          continue;
        }
        if (token.actualStartMin != null && token.actualEndMin == null) {
          const startAbs = lineBaseAbs + token.actualStartMin;
          if (!pendingOpen) {
            recordIntGapAnchor(startAbs, hl, token);
            if (pendingInt && startAbs >= pendingInt.startAbs) {
              resolvePendingInt(startAbs);
            }
          }
          for (const comp of comps) {
            openCompanionItem(comp, startAbs, hl, token, tokIdx);
          }
          continue;
        }
        if (token.actualEndMin != null) {
          const endAbs = lineBaseAbs + token.actualEndMin;
          for (const comp of comps) {
            const matchIdx = findMatchingCompanionIndex(comp);
            if (matchIdx !== -1) {
              closeCompanionAt(matchIdx, endAbs, hl, token, comp, tokIdx);
            } else {
              const canInherit = !pendingOpen && !pendingInt && lastEndAbs != null && endAbs >= lastEndAbs && endAbs - lastEndAbs <= 1440;
              emitClosedCompanionItem(
                comp,
                canInherit ? lastEndAbs : endAbs,
                endAbs,
                hl,
                token,
                tokIdx,
                { hasReliableStart: canInherit }
              );
            }
          }
          continue;
        }
        continue;
      }

      let parsed = token;
      let downPair = null;

      // 1) Bare timestamps (`mm.mm` or `mm`) try sequential downward pairing after overlap guard.
      if (parsed.kind === "warning") {
        const bareRange = RE_BARE_RANGE.exec(parsed.raw);
        const bareStart = !bareRange ? RE_BARE_START.exec(parsed.raw) : null;
        if (bareRange) {
          const sMin = Number(bareRange[1]);
          const eMin = Number(bareRange[2]);
          const sAbs = lineBaseAbs + sMin;
          const eAbs = lineBaseAbs + eMin;
          if (eMin < sMin) {
            warnings.push({
              date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
              reason: "结束时间早于开始时间（已跳过，未改写前序锚点）",
            });
            continue;
          }
          if (lastMainEndAbs != null && eAbs < lastMainEndAbs) {
            warnings.push({
              date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
              reason: "结束时间早于上一条有效结束时间（已跳过，未改写前序锚点）",
            });
            continue;
          }
          if (lastMainEndAbs != null && sAbs < lastMainEndAbs) {
            warnings.push({
              date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
              reason: "开始时间早于上一条有效结束时间，存在时间重叠（已跳过，未改写前序锚点）",
            });
            continue;
          }
          if (pendingOpen && sAbs < pendingOpen.startAbs) {
            warnings.push({
              date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
              reason: "时间早于前序事项，存在时间重叠（已跳过，未改写前序锚点）",
            });
            continue;
          }
          downPair = down.lookup(hl, tokIdx, token, { isBare: true });
          if (downPair) {
            parsed = {
              ...token,
              kind: "event",
              title: downPair.title,
              actualStartMin: sMin,
              actualEndMin: eMin,
              actualRaw: parsed.raw,
              planStartMin: null,
              planEndMin: null,
              planRaw: "",
              inlineCategory: null,
              tagRaw: "",
              linkMarker: null,
            };
          } else {
            recordTime(eAbs);
            warnings.push({
              date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
              reason: parsed.reason,
            });
            continue;
          }
        } else if (bareStart) {
          const sMin = Number(bareStart[1]);
          const sAbs = lineBaseAbs + sMin;
          if (lastMainEndAbs != null && sAbs < lastMainEndAbs) {
            warnings.push({
              date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
              reason: "开始时间早于上一条有效结束时间，存在时间重叠（已跳过，未改写前序锚点）",
            });
            continue;
          }
          if (pendingOpen && sAbs < pendingOpen.startAbs) {
            warnings.push({
              date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
              reason: "时间早于前序事项，存在时间重叠（已跳过，未改写前序锚点）",
            });
            continue;
          }
          const immediateClose = findImmediateNamedCloseForBareStart(hourLines, rowIdx, tokIdx, dayBaseAbs, sAbs);
          if (immediateClose) {
            const openedGapAnchor = recordIntGapAnchor(sAbs, hl, token);
            if (pendingInt) {
              resolvePendingInt(sAbs);
            }
            closePendingOpenByNextStart(
              sAbs,
              hl.lineNumber,
              "前一条跨小时事项未写结束时间，已被新事项覆盖"
            );
            pendingOpen = {
              _gapAnchor: openedGapAnchor,
              isBareStart: true,
              bareToken: token,
              bareLine: hl,
              upPair: null,
              downPair: null,
              markedPlan: null,
              date: doc.date,
              dayIndex: doc.dayIndex,
              lineNumber: hl.lineNumber,
              hour: hl.hour,
              title: "",
              linkMarker: null,
              inlineCategory: null,
              planStartMin: null,
              planEndMin: null,
              linkedPlanStartAbs: null,
              linkedPlanEndAbs: null,
              startAbs: sAbs,
              planStartAbs: null,
              raw: parsed.raw,
            };
            markLastEndInterrupted();
            recordTime(sAbs);
            firstEventSeen = true;
            continue;
          }
          downPair = down.lookup(hl, tokIdx, token, { isBare: true });
          if (downPair) {
            parsed = {
              ...token,
              kind: "event",
              title: downPair.title,
              actualStartMin: sMin,
              actualEndMin: null,
              actualRaw: parsed.raw,
              planStartMin: null,
              planEndMin: null,
              planRaw: "",
              inlineCategory: null,
              tagRaw: "",
              linkMarker: null,
            };
          } else {
            recordTime(sAbs);
            warnings.push({
              date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
              reason: parsed.reason,
            });
            continue;
          }
        } else {
          if (
            parsed.raw === "int" &&
            !pendingOpen &&
            !pendingInt &&
            lastEndSource &&
            lastEndSource.abs === lastEndAbs &&
            !pendingBareInt &&
            token.span
          ) {
            pendingBareInt = { lineNumber: hl.lineNumber, ch: token.span.to };
          } else {
            markLastEndInterrupted();
          }
          warnings.push({
            date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
            reason: parsed.reason,
          });
          continue;
        }
      }

      // Check end points before any lookup can release a reservation or move an anchor.
      const start = parsed.actualStartMin;
      const end = parsed.actualEndMin ?? parsed.endMin;
      const first = start ?? end;
      const endCheckAnchor = start != null || pendingOpen ? lastMainEndAbs : lastEndAbs;
      let invalidTime = null;
      if (start != null && end != null && end < start) {
        invalidTime = "结束时间早于开始时间（已跳过，未改写前序锚点）";
      } else if (end != null && endCheckAnchor != null && lineBaseAbs + end < endCheckAnchor) {
        invalidTime = "结束时间早于上一条有效结束时间（已跳过，未改写前序锚点）";
      } else if (start != null && lastMainEndAbs != null && lineBaseAbs + start < lastMainEndAbs) {
        invalidTime = "开始时间早于上一条有效结束时间，存在时间重叠（已跳过，未改写前序锚点）";
      } else if ((start == null || parsed.upRef || parsed.downRef) &&
          pendingOpen && first != null && lineBaseAbs + first < pendingOpen.startAbs) {
        invalidTime = "时间早于前序事项，存在时间重叠（已跳过，未改写前序锚点）";
      }
      if (invalidTime) {
        warnings.push({ date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw, reason: invalidTime });
        continue;
      }

      // 2) Isolated bare close (`.mm` / `mm.`) pairs downward ONLY when no `pendingOpen` awaits closure.
      if (parsed.kind === "close-only" && !pendingOpen) {
        // A valid bare close invalidates a preceding `int`; release its reserved
        // plan before choosing the nearest downward plan (keep `pendingInt` so
        // the failure warning and `blockedByPending` guard still run below).
        if (pendingInt?.upPair || pendingInt?.downPair) {
          releaseRefs(pendingInt);
          pendingInt.upPair = null;
          pendingInt.downPair = null;
        }
        downPair = down.lookup(hl, tokIdx, token, { isBare: true });
        if (downPair) {
          parsed = {
            ...token,
            kind: "event",
            title: downPair.title,
            actualStartMin: null,
            actualEndMin: parsed.endMin,
            actualRaw: parsed.raw,
            planStartMin: null,
            planEndMin: null,
            planRaw: "",
            inlineCategory: null,
            tagRaw: "",
            linkMarker: null,
          };
        }
      }

      let upPair = token.upRef ? up.lookup(hl, token) : null;
      if (!downPair && token.downRef) {
        downPair = down.lookup(hl, tokIdx, token, { isBare: false });
      }
      // A valid named end (or matched bare ↑/↓ end) invalidates the preceding
      // int. Temporarily release its reservation so a unique plan can be matched,
      // restoring it only if an unnamed reference still misses.
      if ((pendingInt?.upPair || pendingInt?.downPair) && (token.upRef || token.downRef) && start == null && end != null) {
        const savedUp = pendingInt.upPair;
        const savedDown = pendingInt.downPair;
        releaseRefs(pendingInt);
        const retryUp = token.upRef ? up.lookup(hl, token) : null;
        const retryDown = token.downRef ? down.lookup(hl, tokIdx, token, { isBare: false }) : null;
        if (token.title || retryUp || retryDown) {
          pendingInt.upPair = null;
          pendingInt.downPair = null;
          upPair = retryUp;
          downPair = retryDown;
        } else {
          up.commit(savedUp);
          down.commit(savedDown);
        }
      }
      if (upPair) parsed = { ...token, title: upPair.title };
      else if (downPair && token.downRef) parsed = { ...token, title: downPair.title };

      if (parsed.upRef && !upPair) {
        warnings.push({
          date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
          reason: "找不到更早时段对应的未完成计划事项",
        });
        if (!parsed.title) {
          if (first != null) recordTime(lineBaseAbs + (end ?? start));
          continue;
        }
      }
      if (parsed.downRef && !downPair) {
        warnings.push({
          date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
          reason: "找不到更晚时段对应的未完成计划事项",
        });
        if (!parsed.title) {
          if (first != null) recordTime(lineBaseAbs + (end ?? start));
          continue;
        }
      }

      if (parsed.kind === "interpolated") {
        if (pendingInt) {
          failPendingInt("连续出现 int，缺少带明确开始时间的后续事项");
          markLastEndInterrupted();
          warnings.push({
            date: doc.date,
            lineNumber: hl.lineNumber,
            hour: hl.hour,
            raw: parsed.raw,
            reason: "int 之前缺少已结束的前序事项",
          });
          continue;
        }
        if (pendingOpen || lastEndAbs == null) {
          warnings.push({
            date: doc.date,
            lineNumber: hl.lineNumber,
            hour: hl.hour,
            raw: parsed.raw,
            reason: "int 之前缺少已结束的前序事项",
          });
          if (pendingOpen && !parsed.upRef && !parsed.downRef) {
            releaseRefs(pendingOpen);
            dropGapAnchor(pendingOpen._gapAnchor);
            pendingOpen = null;
            producedOpen = null;
          }
          markLastEndInterrupted();
          continue;
        }
        // Reserve until the next explicit start. A failed int releases its plan.
        markLastEndInterrupted();
        const markedPlan = upPair || downPair ? null : lookupMarkedPlan(parsed, lastEndAbs);
        commitRefs(upPair, downPair, markedPlan);
        const linkedIntPlan = upPair || downPair || markedPlan;
        pendingInt = {
          upPair,
          downPair,
          markedPlan,
          date: doc.date,
          lineNumber: hl.lineNumber,
          hour: hl.hour,
          tokIdx,
          startAbs: lastEndAbs,
          title: parsed.title,
          linkMarker: parsed.linkMarker || null,
          companions: parsed.companions || null,
          ...resolvePlanFields(parsed, linkedIntPlan, lineBaseAbs),
          raw: parsed.raw,
        };
        continue;
      }

      if (parsed.kind === "close-only") {
        if (pendingInt) {
          failPendingInt("int 之后必须是带明确开始时间的事项");
        }
        const endAbs = dayBaseAbs + hl.hour * 60 + parsed.endMin;
        if (pendingOpen) {
          const finalized = finalizePendingOpen(
            pendingOpen,
            endAbs,
            hl.lineNumber,
            doc,
            dayBaseAbs,
            { raw: parsed.raw }
          );
          if (finalized.error) {
            warnings.push({
              date: doc.date,
              lineNumber: hl.lineNumber,
              hour: hl.hour,
              raw: parsed.raw,
              reason: finalized.error,
            });
          } else {
            markDownPairClosed(pendingOpen.downPair, endAbs);
            events.push(finalized.event);
            advanceEndAnchorFromMain(endAbs, hl, token);
            pendingOpen = null;
            producedOpen = null;
          }
        } else {
          recordTime(endAbs);
          markLastEndInterrupted();
          warnings.push({
            date: doc.date,
            lineNumber: hl.lineNumber,
            hour: hl.hour,
            raw: parsed.raw,
            reason: "找不到对应的未闭合开始事项",
          });
        }
        continue;
      }

      // Open event expecting a close-only token on a later hour/day
      if (parsed.actualStartMin != null && parsed.actualEndMin == null) {
        const nextStartAbs = lineBaseAbs + parsed.actualStartMin;
        const openedGapAnchor = recordIntGapAnchor(nextStartAbs, hl, token);
        if (pendingInt) {
          resolvePendingInt(nextStartAbs);
        }
        closePendingOpenByNextStart(
          nextStartAbs,
          hl.lineNumber,
          "前一条跨小时事项未写结束时间，已被新事项覆盖"
        );
        const markedPlan = upPair || downPair ? null : lookupMarkedPlan(parsed, nextStartAbs);
        commitRefs(upPair, downPair, markedPlan);
        const linkedOpenPlan = upPair || downPair || markedPlan;
        const openObj = {
          _gapAnchor: openedGapAnchor,
          upPair,
          downPair,
          markedPlan,
          date: doc.date,
          dayIndex: doc.dayIndex,
          lineNumber: hl.lineNumber,
          hour: hl.hour,
          title: parsed.title,
          linkMarker: parsed.linkMarker || null,
          ...resolvePlanFields(parsed, linkedOpenPlan, lineBaseAbs),
          startAbs: nextStartAbs,
          planStartAbs: parsed.planStartMin != null
            ? lineBaseAbs + parsed.planStartMin
            : linkedOpenPlan?.planStartAbs ?? null,
          raw: downPair?.isBare ? parsed.raw + " -> " + downPair.planToken.raw : parsed.raw,
        };
        pendingOpen = openObj;
        producedOpen = openObj;
        markLastEndInterrupted();
        recordTime(openObj.startAbs);
        firstEventSeen = true;
        if (parsed.companions?.length) {
          for (const comp of parsed.companions) {
            openCompanionItem(comp, nextStartAbs, hl, token, tokIdx);
          }
        }
        continue;
      }

      // Explicit closed range `start.end`
      if (parsed.actualStartMin != null && parsed.actualEndMin != null) {
        const startAbs = lineBaseAbs + parsed.actualStartMin;
        const endAbs = lineBaseAbs + parsed.actualEndMin;
        const duration = endAbs - startAbs;
        recordIntGapAnchor(startAbs, hl, token);
        if (pendingInt) {
          resolvePendingInt(startAbs);
        }

        // A3: only close/invalidate pendingOpen after validation succeeds
        closePendingOpenByNextStart(startAbs, hl.lineNumber, "未写结束时间，已被后续闭合事项中止");

        const markedPlan = upPair || downPair ? null : lookupMarkedPlan(parsed, startAbs, { refEndAbs: endAbs });
        commitRefs(upPair, downPair, markedPlan);
        markDownPairClosed(downPair, endAbs);
        const linkedRangePlan = upPair || downPair || markedPlan;
        const plan = resolvePlanFields(parsed, linkedRangePlan, lineBaseAbs);
        const planStartAbs = parsed.planStartMin != null
          ? lineBaseAbs + parsed.planStartMin
          : plan.linkedPlanStartAbs;
        const rangePlanEndDelta = plan.linkedPlanEndAbs != null
          ? endAbs - plan.linkedPlanEndAbs
          : computePlanEndDelta(endAbs, plan.planEndMin, parsed.planStartMin != null ? lineBaseAbs : null);
        const rangePlanEndAbs =
          plan.linkedPlanEndAbs != null
            ? plan.linkedPlanEndAbs
            : rangePlanEndDelta != null
            ? endAbs - rangePlanEndDelta
            : null;

        events.push({
          date: doc.date,
          originDate: doc.date,
          lineNumber: hl.lineNumber,
          ...(downPair?.isBare ? { closeLineNumber: downPair.planLine.lineNumber } : {}),
          title: parsed.title,
          linkMarker: parsed.linkMarker || null,
          inlineCategory: plan.inlineCategory,
          startAbs,
          endAbs,
          startMinOfDay: startAbs - dayBaseAbs,
          endMinOfDay: endAbs - dayBaseAbs,
          durationMin: duration,
          crossDay: false,
          hasReliableStart: true,
          startLabel: formatHHmm(startAbs),
          endLabel: formatHHmm(endAbs),
          planStartMin: plan.planStartMin,
          planEndMin: plan.planEndMin,
          planStartAbs,
          planEndAbs: rangePlanEndAbs,
          planStartDelta: planStartAbs != null ? startAbs - planStartAbs : null,
          planEndDelta: rangePlanEndDelta,
          isSleepInBed: false,
          raw: downPair?.isBare ? parsed.raw + " -> " + downPair.planToken.raw : parsed.raw,
        });
        advanceEndAnchorFromMain(endAbs, hl, token);
        if (parsed.companions?.length) {
          for (const comp of parsed.companions) {
            emitClosedCompanionItem(comp, startAbs, endAbs, hl, token, tokIdx, {
              skipAnchorAdvance: true,
            });
          }
        }
        continue;
      }

      // Single-point end `.endTitle` (inherits previous end OR closes cross-day open sleep)
      const endAbs = lineBaseAbs + parsed.actualEndMin;

      const markerCompatible =
        !pendingOpen?.linkMarker ||
        !parsed.linkMarker ||
        pendingOpen.linkMarker === parsed.linkMarker;
      const bothSleep = Boolean(
        pendingOpen && isSleepTitle(pendingOpen.title) && isSleepTitle(parsed.title)
      );
      const closesNamedPending = Boolean(
        pendingOpen && (pendingOpen.isBareStart || bothSleep || (markerCompatible && pendingOpen.title === parsed.title))
      );
      if (closesNamedPending) {
        const hasOpenPlanStart =
          pendingOpen.planStartMin != null || pendingOpen.linkedPlanStartAbs != null;
        const markedPlan = upPair || downPair ? null : lookupMarkedPlan(parsed, pendingOpen.startAbs, {
          refEndAbs: endAbs,
          closingOnly: hasOpenPlanStart,
        });
        const linkedClosePlan = upPair || downPair || markedPlan;
        const resolvedClosePlan = resolvePlanFields(parsed, linkedClosePlan, lineBaseAbs);
        const barePlanOverrides = pendingOpen.isBareStart
          ? {
              ...(parsed.planStartMin != null && resolvedClosePlan.linkedPlanStartAbs == null
                ? { linkedPlanStartAbs: lineBaseAbs + parsed.planStartMin }
                : {}),
              ...(parsed.planStartMin != null && parsed.planEndMin != null && resolvedClosePlan.linkedPlanEndAbs == null
                ? { linkedPlanEndAbs: lineBaseAbs + parsed.planEndMin }
                : {}),
            }
          : null;
        const closingWithLink = {
          ...parsed,
          ...resolvedClosePlan,
          ...barePlanOverrides,
        };
        const finalized = finalizePendingOpen(
          pendingOpen,
          endAbs,
          hl.lineNumber,
          doc,
          dayBaseAbs,
          closingWithLink
        );
        if (finalized.error) {
          warnings.push({
            date: doc.date,
            lineNumber: hl.lineNumber,
            hour: hl.hour,
            raw: parsed.raw,
            reason: finalized.error,
          });
          continue;
        }
        commitRefs(upPair, downPair, markedPlan);
        markDownPairClosed(pendingOpen.downPair, endAbs);
        markDownPairClosed(downPair, endAbs);
        if (pendingOpen.isBareStart && pendingOpen.bareToken) {
          down.pairs.byBareToken.set(pendingOpen.bareToken, {
            isBare: true,
            bareLine: pendingOpen.bareLine,
            bareToken: pendingOpen.bareToken,
            refToken: pendingOpen.bareToken,
            planLine: hl,
            planToken: token,
            title: finalized.event.title,
          });
        }
        pendingOpen = null;
        producedOpen = null;
        events.push(finalized.event);
        advanceEndAnchorFromMain(endAbs, hl, token);
        if (parsed.companions?.length) {
          for (const comp of parsed.companions) {
            const matchIdx = findMatchingCompanionIndex(comp);
            if (matchIdx !== -1) {
              closeCompanionAt(matchIdx, endAbs, hl, token, comp, tokIdx);
            } else {
              emitClosedCompanionItem(comp, finalized.event.startAbs, endAbs, hl, token, tokIdx, {
                skipAnchorAdvance: true,
              });
            }
          }
        }
        continue;
      }

      const hadPendingInt = Boolean(pendingInt);
      if (pendingInt) {
        failPendingInt("int 之后必须是带明确开始时间的事项");
      }

      // Do not jump over a newer unclosed pendingOpen or invalid pendingInt to inherit an older lastEndAbs
      const blockedByPending = hadPendingInt || Boolean(
        pendingOpen && (lastEndAbs == null || pendingOpen.startAbs >= lastEndAbs)
      );
      const hasReliableStart = lastEndAbs != null && !blockedByPending;
      const startAbs = hasReliableStart ? lastEndAbs : endAbs;
      const duration = endAbs - startAbs;

      if (duration > 1440) {
        // A4 + A3: span > 1440m is rejected without mutating pendingOpen, lastEndAbs, or firstEventSeen
        warnings.push({
          date: doc.date,
          lineNumber: hl.lineNumber,
          hour: hl.hour,
          raw: parsed.raw,
          reason: "跨时段结束时间早于开始时间或跨度过长",
        });
        continue;
      }

      // If a same-day pendingOpen existed and user jumped directly to a named `.end`,
      // expire pendingOpen with warning only after validation succeeds (A3)
      if (pendingOpen) {
        warnings.push({
          date: pendingOpen.date,
          lineNumber: pendingOpen.lineNumber,
          hour: pendingOpen.hour,
          raw: pendingOpen.raw,
          reason: "未写独立结束点，已被后续具名事项中止",
        });
        releaseRefs(pendingOpen);
        dropGapAnchor(pendingOpen._gapAnchor);
        pendingOpen = null;
        producedOpen = null;
      }

      const crossDay = startAbs < dayBaseAbs;
      const startOfDay = crossDay ? 0 : startAbs - dayBaseAbs;
      const endOfDay = endAbs - dayBaseAbs;

      // A5: compute planStartDelta whenever start is reliable and not cross-day (or linked via circled marker)
      let markedPlan = upPair || downPair ? null : lookupMarkedPlan(parsed, startAbs, { refEndAbs: endAbs });
      if (
        markedPlan &&
        !markedPlan.fromPrevDay &&
        !hasReliableStart &&
        parsed.planStartMin == null &&
        parsed.planEndMin == null
      ) {
        const matchesCurrentHour =
          (markedPlan.planStartAbs != null && Math.floor((markedPlan.planStartAbs - dayBaseAbs) / 60) === hl.hour) ||
          (markedPlan.planEndAbs != null && Math.floor((markedPlan.planEndAbs - dayBaseAbs) / 60) === hl.hour);
        if (!matchesCurrentHour) markedPlan = null;
      }
      commitRefs(upPair, downPair, markedPlan);
      markDownPairClosed(downPair, endAbs);
      const linkedPointPlan = upPair || downPair || markedPlan;
      const plan = resolvePlanFields(parsed, linkedPointPlan, lineBaseAbs);
      const planStartAbs = parsed.planStartMin != null
        ? lineBaseAbs + parsed.planStartMin
        : plan.linkedPlanStartAbs;
      const canCalcPlanStart =
        hasReliableStart &&
        planStartAbs != null &&
        (!crossDay || linkedPointPlan?.planStartAbs != null);

      const canClaimPlanStart =
        Boolean(upPair || downPair) ||
        Boolean(markedPlan) ||
        parsed.planStartMin != null ||
        canCalcPlanStart;
      const pointPlanEndDelta = plan.linkedPlanEndAbs != null
        ? endAbs - plan.linkedPlanEndAbs
        : computePlanEndDelta(endAbs, plan.planEndMin, parsed.planStartMin != null ? lineBaseAbs : null);
      const pointPlanEndAbs =
        plan.linkedPlanEndAbs != null
          ? plan.linkedPlanEndAbs
          : pointPlanEndDelta != null
          ? endAbs - pointPlanEndDelta
          : null;

      // Primary nocturnal in-bed flag is assigned uniformly at day level after all events are parsed.
      const isSleepInBed = false;

      events.push({
        date: doc.date,
        originDate: crossDay ? inheritedPrevDate || doc.date : doc.date,
        lineNumber: hl.lineNumber,
        title: parsed.title,
        linkMarker: parsed.linkMarker || null,
        inlineCategory: plan.inlineCategory,
        startAbs,
        endAbs,
        startMinOfDay: startOfDay,
        endMinOfDay: endOfDay,
        durationMin: duration,
        crossDay,
        hasReliableStart,
        startLabel: (crossDay ? "前日 " : "") + formatHHmm(startAbs),
        endLabel: formatHHmm(endAbs),
        planStartMin: plan.planStartMin,
        planEndMin: plan.planEndMin,
        planStartAbs: canClaimPlanStart ? planStartAbs : null,
        planEndAbs: pointPlanEndAbs,
        planStartDelta: canCalcPlanStart ? startAbs - planStartAbs : null,
        planEndDelta: pointPlanEndDelta,
        isSleepInBed,
        raw: downPair?.isBare ? parsed.raw + " -> " + downPair.planToken.raw : parsed.raw,
      });

      advanceEndAnchorFromMain(endAbs, hl, token);
      if (parsed.companions?.length) {
        for (const comp of parsed.companions) {
          const matchIdx = findMatchingCompanionIndex(comp);
          if (matchIdx !== -1) {
            closeCompanionAt(matchIdx, endAbs, hl, token, comp, tokIdx);
          } else {
            emitClosedCompanionItem(comp, startAbs, endAbs, hl, token, tokIdx, {
              hasReliableStart,
              skipAnchorAdvance: true,
            });
          }
        }
      }
    }
  }

  if (pendingInt) {
    failPendingInt("int 之后缺少带开始时间的后续事项");
  }

  const expandedEvents = expandDualSubProjectEvents(events, dayBaseAbs);
  expandedEvents.sort(
    (a, b) =>
      a.endAbs - b.endAbs ||
      Number(Boolean(a.isCompanion)) - Number(Boolean(b.isCompanion)) ||
      a.startAbs - b.startAbs
  );

  const markedPlans = new Map();
  const claimedMarkedKeys = new Set();
  for (const [key, entry] of todayMarkedMap) {
    if (consumedPlans.has(entry)) claimedMarkedKeys.add(key);
    else markedPlans.set(key, entry);
  }
  return {
    events: expandedEvents, sourceEvents: events, closedByNextStart, warnings, latestTimelineMin, intGapAnchors, upPairs: up.pairs, downPairs: down.pairs,
    claimedMarkedKeys,
    carry: {
      dayIndex: doc.dayIndex, date: doc.date, endAbs: producedEndAbs,
      mainEndAbs: producedMainEndAbs,
      open: producedOpen,
      companions: pendingCompanions.map((item) => ({ ...item })),
      markedPlans, night: up.remainingNight(),
    },
  };
}

function parseMultiDayLogs(dayFiles) {
  const normalized = (dayFiles || [])
    .map((f) => {
      const fm = extractFrontmatter(f.content);
      const dateStr = f.date || fm.props.date || "";
      const dayIndex = dateKeyToDayIndex(dateStr);
      return {
        path: f.path || "",
        date: dateStr,
        dayIndex,
        props: fm.props,
        lines: fm.lines,
        fmEndLine: fm.unclosed ? fm.lines.length - 1 : fm.endLine,
      };
    })
    .filter((d) => d.dayIndex != null)
    .sort((a, b) => a.dayIndex - b.dayIndex);

  const days = [];
  const companionOrder = new Map();
  let previous;
  for (const doc of normalized) {
    const section = findTimelineSection(doc.lines, doc.fmEndLine);
    const hourLines = extractHourLines(doc.lines, section);
    const prior = previous?.dayIndex === doc.dayIndex - 1 ? previous : undefined;
    const { events, sourceEvents, warnings, latestTimelineMin, intGapAnchors, carry } =
      parseTimelineRows(doc, hourLines, null, prior);
    for (const ev of sourceEvents) {
      if (ev.isCompanion) companionOrder.set(ev, companionOrder.size);
    }
    previous = carry;
    if (section.truncatedByStampLine !== -1) {
      const stampRaw = doc.lines[section.truncatedByStampLine].trim();
      const stampHourMatch = /^([01]\d|2[0-3])[0-5]\d/.exec(stampRaw);
      warnings.unshift({
        date: doc.date,
        lineNumber: section.truncatedByStampLine,
        hour: stampHourMatch ? Number(stampHourMatch[1]) : null,
        raw: stampHourMatch ? stampHourMatch[0] : "",
        reason: "时间轴疑似被四位正文时间戳截断，后续整点行未计入统计",
      });
    }

    const readSleep = (keys) => {
      const key = keys.find((name) => doc.props[name]);
      if (!key) return null;
      const raw = doc.props[key];
      const minutes = parseDurationToMinutes(raw);
      if (minutes == null) {
        const lineNumber = doc.lines.findIndex((line, i) =>
          i > 0 && i < doc.fmEndLine && frontmatterEntry(line)?.key === key);
        warnings.push({ date: doc.date, lineNumber, hour: null, raw,
          reason: key + "时长无效或超过 24 小时（1440 分钟），已忽略" });
      }
      return minutes;
    };
    const nightSleepMin = readSleep(["夜间睡眠", "实睡", "真正睡眠", "睡眠", "sleep"]);
    const napSleepMin = readSleep(["小睡", "午休", "午睡"]);
    let wearableSleepMin =
      nightSleepMin != null || napSleepMin != null
        ? (nightSleepMin || 0) + (napSleepMin || 0)
        : null;
    if (wearableSleepMin > 1440) {
      warnings.push({ date: doc.date, lineNumber: 0, hour: null, raw: formatDuration(wearableSleepMin),
        reason: "睡眠合计超过 24 小时（1440 分钟），已忽略当日总时长" });
      wearableSleepMin = null;
    }

    // Single primary nocturnal in-bed segment (supports both cross-day and same-day sleep)
    const primaryInBed = selectPrimaryInBedSleep(logicalEvents(events));
    if (primaryInBed) {
      primaryInBed.isSleepInBed = true;
      for (const ev of events) {
        if (ev.sourceEvent === primaryInBed) ev.isSleepInBed = true;
      }
    }
    const inBedSleepMin = primaryInBed ? primaryInBed.durationMin : null;

    const bodyStart = bodyStartLine(section, doc.fmEndLine);
    days.push({
      date: doc.date,
      dayIndex: doc.dayIndex,
      path: doc.path,
      weekday: doc.props["星期"] || "",
      latestTimelineMin,
      latestBodyMin: scanBodyStamps(doc.lines, bodyStart).latest,
      createdMin: section.found
        ? parseClockMinutes(RE_HEADING_TIMELINE.exec(doc.lines[section.headingLine].trim())?.[1])
        : null,
      bedTimeMin: parseClockMinutes(doc.props["入睡"]) ??
        (primaryInBed ? (primaryInBed.startAbs % 1440 + 1440) % 1440 : null),
      wakeTimeMin: parseClockMinutes(doc.props["起床"]) ??
        (primaryInBed ? primaryInBed.endMinOfDay : null),
      mood: doc.props["状态"] || "",
      bodyWordCount: countBodyCharacters(doc.lines, section, doc.fmEndLine),
      weather: doc.props["天气"] || "",
      tags: extractDocumentTags(doc.lines, doc.fmEndLine, bodyStart),
      bodyLines: extractBodyLines(doc.lines, bodyStart),
      nightSleepMin,
      napSleepMin,
      wearableSleepMin,
      inBedSleepMin,
      sleepDiffMin:
        inBedSleepMin != null && nightSleepMin != null
          ? inBedSleepMin - nightSleepMin
          : null,
      hasTimeline: section.found,
      events,
      warnings,
      intGapAnchors,
      openAtDayEnd: carry.open,
    });
  }

  // A7: enforce main-over-companion priority on the global absolute-minute axis
  // (earlier companion wins among companions), splitting companion events into
  // covered pieces (`isCompanion: true`, `effectiveDurationMin: 0`) and uncovered
  // pieces (`isCompanion: false`, equal to main events in details and statistics),
  // while projecting natural-day slices into `dayBarSegments`.
  const addOccupiedInterval = (occupied, start, end) => {
    if (!(end > start)) return;
    occupied.push([start, end]);
    occupied.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged = [occupied[0]];
    for (let i = 1; i < occupied.length; i++) {
      const prev = merged[merged.length - 1];
      const cur = occupied[i];
      if (cur[0] <= prev[1]) prev[1] = Math.max(prev[1], cur[1]);
      else merged.push(cur);
    }
    occupied.length = 0;
    occupied.push(...merged);
  };
  const partitionIntervalByOccupied = (start, end, occupied, zeroPoints) => {
    if (!(end > start)) {
      const isCoveredZero =
        zeroPoints.has(start) ||
        occupied.some(([occS, occE]) => occS < start && start < occE);
      return [{ start, end, covered: isCoveredZero }];
    }
    const pieces = [];
    let cursor = start;
    for (const [occS, occE] of occupied) {
      if (occE <= cursor) continue;
      if (occS >= end) break;
      if (occS > cursor) {
        pieces.push({ start: cursor, end: Math.min(occS, end), covered: false });
      }
      const covStart = Math.max(cursor, occS);
      const covEnd = Math.min(end, occE);
      if (covEnd > covStart) {
        pieces.push({ start: covStart, end: covEnd, covered: true });
      }
      cursor = Math.max(cursor, covEnd);
      if (cursor >= end) break;
    }
    if (cursor < end) {
      pieces.push({ start: cursor, end, covered: false });
    }
    return pieces;
  };

  const dayByIndex = new Map();
  for (const day of days) {
    day.dayBarSegments = [];
    dayByIndex.set(day.dayIndex, day);
  }
  const pushNaturalBarSlices = (seg, anchorDayIndex) => {
    const startDayIndex = Math.floor(seg.startAbs / 1440);
    const endDayIndex = seg.endAbs > seg.startAbs ? Math.floor((seg.endAbs - 1) / 1440) : startDayIndex;
    const minDay = Math.min(startDayIndex, anchorDayIndex);
    const maxDay = Math.max(endDayIndex, anchorDayIndex);
    for (let dIdx = minDay; dIdx <= maxDay; dIdx++) {
      const targetDay = dayByIndex.get(dIdx);
      if (!targetDay) continue;
      const baseAbs = dIdx * 1440;
      const s = Math.max(0, seg.startAbs - baseAbs);
      const e = Math.min(1440, seg.endAbs - baseAbs);
      if (!(e > s)) continue;
      targetDay.dayBarSegments.push({
        ...seg,
        startMinOfDay: s,
        endMinOfDay: e,
        durationMin: e - s,
        startLabel: formatHHmm(s),
        endLabel: e === 1440 ? "24:00" : formatHHmm(e),
      });
    }
  };

  const absOccupied = [];
  const mainZeroPoints = new Set();
  const pendingCompanionEntries = [];
  const nextEventsByDay = new Map();
  let seqCounter = 0;

  for (const day of days) {
    const bucket = [];
    nextEventsByDay.set(day.dayIndex, bucket);
    for (const ev of day.events) {
      const origSeq = seqCounter++;
      if (!ev.isCompanion) {
        ev.effectiveDurationMin = ev.durationMin;
        bucket.push({ ev, origSeq });
        if (ev.endAbs > ev.startAbs) {
          addOccupiedInterval(absOccupied, ev.startAbs, ev.endAbs);
          pushNaturalBarSlices(ev, day.dayIndex);
        } else if (ev.endAbs === ev.startAbs) {
          mainZeroPoints.add(ev.startAbs);
        }
      } else {
        pendingCompanionEntries.push({
          day,
          ev,
          owner: ev.sourceEvent || ev,
          origSeq,
        });
      }
    }
  }

  pendingCompanionEntries.sort(
    // Both halves of a dual companion keep the priority of the original unsplit occurrence.
    (a, b) =>
      a.owner.startAbs - b.owner.startAbs ||
      a.owner.endAbs - b.owner.endAbs ||
      (companionOrder.get(a.owner) ?? 0) - (companionOrder.get(b.owner) ?? 0) ||
      a.ev.startAbs - b.ev.startAbs ||
      a.ev.endAbs - b.ev.endAbs ||
      a.origSeq - b.origSeq
  );

  for (const { day, ev, owner, origSeq } of pendingCompanionEntries) {
    const dayBaseAbs = day.dayIndex * 1440;
    const pieces = partitionIntervalByOccupied(ev.startAbs, ev.endAbs, absOccupied, mainZeroPoints);
    const bucket = nextEventsByDay.get(day.dayIndex);
    pieces.forEach((piece, idx) => {
      const dur = piece.end - piece.start;
      const startCrossDay = piece.start < dayBaseAbs;
      const endCrossDay = piece.end < dayBaseAbs;
      const isFirst = idx === 0;
      const isLast = idx === pieces.length - 1;
      const pieceEv = {
        ...ev,
        sourceEvent: owner,
        fromCompanion: true,
        isCompanion: piece.covered,
        startAbs: piece.start,
        endAbs: piece.end,
        startMinOfDay: startCrossDay ? 0 : piece.start - dayBaseAbs,
        endMinOfDay: piece.end <= dayBaseAbs ? 0 : piece.end - dayBaseAbs,
        durationMin: dur,
        effectiveDurationMin: piece.covered ? 0 : dur,
        crossDay: startCrossDay,
        startLabel: (startCrossDay ? "前日 " : "") + formatHHmm(piece.start),
        endLabel: (endCrossDay ? "前日 " : "") + formatHHmm(piece.end),
        planStartMin: isFirst ? ev.planStartMin : null,
        planStartAbs: isFirst ? ev.planStartAbs : null,
        planStartDelta: isFirst ? ev.planStartDelta : null,
        planEndMin: isLast ? ev.planEndMin : null,
        planEndAbs: isLast ? ev.planEndAbs : null,
        planEndDelta: isLast ? ev.planEndDelta : null,
      };
      bucket.push({ ev: pieceEv, origSeq });
      if (!piece.covered) {
        if (dur > 0) {
          addOccupiedInterval(absOccupied, piece.start, piece.end);
          pushNaturalBarSlices(pieceEv, day.dayIndex);
        } else {
          mainZeroPoints.add(piece.start);
        }
      }
    });
  }

  for (const day of days) {
    const bucket = nextEventsByDay.get(day.dayIndex) || [];
    bucket.sort(
      (a, b) =>
        a.ev.startAbs - b.ev.startAbs ||
        Number(Boolean(a.ev.isCompanion)) - Number(Boolean(b.ev.isCompanion)) ||
        a.ev.endAbs - b.ev.endAbs ||
        a.origSeq - b.origSeq
    );
    day.events = bucket.map((item) => item.ev);
    day.dayBarSegments.sort(
      (a, b) => a.startMinOfDay - b.startMinOfDay || a.endMinOfDay - b.endMinOfDay
    );
  }

  return days;
}

/**
 * Pure text transformer for one-click time insertion in `## 今日待办` / `## 时间轴`.
 * mode: "start" -> inserts `mm`, mode: "end" -> inserts `.mm`
 * optionalTitle: if provided, appends title after start token.
 */
function lineEdit(line, before, after) {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  return {
    from: { line, ch: start },
    to: { line, ch: endBefore },
    text: after.slice(start, endAfter),
  };
}

function insertLinesEdit(lines, at, insertedLines) {
  if (at < lines.length) {
    const pos = { line: at, ch: 0 };
    return { from: pos, to: pos, text: insertedLines.join("\n") + "\n" };
  }
  const pos = { line: lines.length - 1, ch: lines.at(-1).length };
  return { from: pos, to: pos, text: "\n" + insertedLines.join("\n") };
}

function reverseDocumentOrder(edits) {
  return [...edits].sort((a, b) => b.from.line - a.from.line || b.from.ch - a.from.ch);
}

function applyTextEdits(content, edits) {
  if (!edits.length) return content;
  const offsets = [];
  let pos = 0;
  while (true) {
    offsets.push(pos);
    const nl = content.indexOf("\n", pos);
    if (nl === -1) break;
    pos = nl + 1;
  }
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  let result = content;
  for (const edit of reverseDocumentOrder(edits)) {
    const from = offsets[edit.from.line] + edit.from.ch;
    const to = offsets[edit.to.line] + edit.to.ch;
    const text = eol === "\r\n" ? edit.text.replace(/\r?\n/g, "\r\n") : edit.text;
    result = result.slice(0, from) + text + result.slice(to);
  }
  return result;
}

function applyQuickTimeInsert(content, nowDate, mode, optionalTitle, options = {}) {
  const dt = nowDate instanceof Date ? nowDate : new Date();
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  const targetHour = dt.getHours();
  const token = (mode === "end" ? "." + mm : mm) + (optionalTitle || "");
  const fm = extractFrontmatter(content);
  const { lines } = fm;
  if (fm.unclosed) return { content, edits: [], blocked: true };
  const section = findTimelineSection(lines, fm.endLine);
  const edits = [];
  let cursorLine;
  let cursorCh;

  if (!section.found) {
    const insertAt = fm.endLine + 1;
    const block = buildTimelineSectionLines(
      { [targetHour]: token }, { nowDate: dt, medLabel: options.medLabel }
    );
    if (!lines.slice(insertAt).some((line) => line.trim())) block.push("今日状态：");
    edits.push(insertLinesEdit(lines, insertAt, block));
    cursorLine = insertAt + 1 + targetHour;
    cursorCh = block[1 + targetHour].length;
  } else {
    const hourLines = extractHourLines(lines, section);
    const { downPairs: crossHourPairs, upPairs, claimedMarkedKeys } = resolveTimelinePairs(hourLines, {
      date: formatDateKey(dt),
      prior: options.prior,
      prevDays: options.prevDays,
      prevContent: options.prevContent,
      prevDate: options.prevDate,
    });
    const isLinkedMarkerPlan = (item) =>
      item.kind === "plan-only" &&
      Boolean(item.linkMarker) &&
      claimedMarkedKeys.has(item.title + "\0" + item.linkMarker);
    const isUnexecutedPlan = (item) =>
      item.kind === "plan-only" && !crossHourPairs.byPlanToken.has(item);
    const isUntimestampedDraft = (item) =>
      item.kind === "warning" && item.reason === "缺少时间戳前缀";
    const isBareStartPairedPlan = (item, lastNonPlanActualIdx) => {
      if (item.kind !== "plan-only") return false;
      const pair = crossHourPairs.byPlanToken.get(item);
      if (!pair || !pair.isBare || !pair.bareToken || !RE_BARE_START.test(pair.bareToken.raw)) {
        return false;
      }
      if (pair.endHour != null) return false;
      if (pair.bareLine?.hour === target.hour) {
        return lastNonPlanActualIdx >= 0 && pair.bareToken === target.tokens[lastNonPlanActualIdx];
      }
      return pair.bareLine?.hour < target.hour;
    };
    const tokenPrefix = mode === "end" ? "." + mm : mm;
    const canPrefixDraft = (raw) => {
      const parsed = parseEventToken(tokenPrefix + raw, targetHour);
      return Boolean(parsed && (parsed.kind === "event" || parsed.kind === "companion-event"));
    };
    const target = hourLines.find((line) => line.hour === targetHour);
    const needsBlank = section.separatorLine >= 0 && lines[section.endLine]?.trim();
    if (target) {
      cursorLine = target.lineNumber;
      const { cursor } = options;
      let lastNonPlanActualIdx = -1;
      for (let i = 0; i < target.tokens.length; i++) {
        const item = target.tokens[i];
        if (item.kind !== "plan-only" && !isUntimestampedDraft(item)) {
          lastNonPlanActualIdx = i;
        }
      }
      const crossPaired = [];
      const otherActualItems = [];
      const sameHourTailPaired = [];
      const trailingDrafts = [];
      const unexecutedPlans = [];
      for (let i = 0; i < target.tokens.length; i++) {
        const item = target.tokens[i];
        const pair = crossHourPairs.byPlanToken.get(item);
        const isCrossClosed = Boolean(
          pair &&
            pair.bareLine?.hour < target.hour &&
            pair.endHour != null &&
            pair.endHour < target.hour
        );
        const isCrossOpen = Boolean(
          pair &&
            pair.bareLine?.hour < target.hour &&
            pair.endHour == null
        );
        if (isCrossClosed) {
          crossPaired.push(item);
        } else if (
          isCrossOpen &&
          i > lastNonPlanActualIdx &&
          mode === "end" &&
          !optionalTitle
        ) {
          sameHourTailPaired.push(item);
        } else if (
          pair &&
          pair.bareLine?.hour === target.hour &&
          i > lastNonPlanActualIdx &&
          (pair.isBare ||
            (mode === "end" &&
              !optionalTitle &&
              pair.refToken &&
              pair.refToken.actualStartMin != null &&
              pair.refToken.actualEndMin == null &&
              pair.refToken.actualStartMin <= dt.getMinutes()))
        ) {
          sameHourTailPaired.push(item);
        } else if (isUnexecutedPlan(item)) {
          unexecutedPlans.push(item);
        } else if (isUntimestampedDraft(item)) {
          trailingDrafts.push(item);
        } else {
          otherActualItems.push(item);
        }
      }
      const orderedActualItems = [...crossPaired, ...otherActualItems];
      const hit = !optionalTitle && cursor?.line === cursorLine &&
        target.tokens.find((item) => {
          if (cursor.ch < item.span.from || cursor.ch > item.span.to) return false;
          if (isUnexecutedPlan(item)) {
            return !isLinkedMarkerPlan(item) && !upPairs.byPlanToken.has(item);
          }
          if (mode === "end" && isBareStartPairedPlan(item, lastNonPlanActualIdx)) {
            return true;
          }
          if (isUntimestampedDraft(item) && canPrefixDraft(item.raw)) {
            return true;
          }
          return false;
        });
      const hourPrefix = target.text.slice(0, target.hourSpan.to);
      if (hit) {
        const actuals = orderedActualItems.filter((item) => item !== hit).map((item) => item.raw);
        const remainingTailPairedItems = sameHourTailPaired.filter((item) => item !== hit);
        const isClosedTailPair = (item) => {
          const pair = crossHourPairs.byPlanToken.get(item);
          return Boolean(pair && !(pair.isBare && pair.bareToken && RE_BARE_START.test(pair.bareToken.raw)));
        };
        const precedingTailPaired = remainingTailPairedItems
          .filter((item) => mode === "start" || isClosedTailPair(item))
          .map((item) => item.raw);
        const followingTailPaired = remainingTailPairedItems
          .filter((item) => !(mode === "start" || isClosedTailPair(item)))
          .map((item) => item.raw);
        const remainingDrafts = trailingDrafts.filter((item) => item !== hit).map((item) => item.raw);
        const remainingPlans = unexecutedPlans.filter((item) => item !== hit).map((item) => item.raw);
        const converted = tokenPrefix + hit.raw;
        const leftActuals = [...actuals, ...precedingTailPaired, converted];
        const cursorLeft = hourPrefix + " " + leftActuals.join("  ");
        const allItems = [...leftActuals, ...followingTailPaired, ...remainingDrafts, ...remainingPlans];
        const updated = hourPrefix + " " + allItems.join("  ");
        edits.push(lineEdit(cursorLine, target.text, updated));
        cursorCh = cursorLeft.length;
      } else {
        const actualItems = orderedActualItems;
        const actuals = actualItems.map((item) => item.raw);
        const lastItem = actualItems[actualItems.length - 1];
        const lastActual = lastItem ? lastItem.raw : "";
        const nowMin = dt.getMinutes();
        const joinBareEnd =
          mode === "end" &&
          !optionalTitle &&
          /^[0-5]\d$/.test(lastActual) &&
          Number(lastActual) <= nowMin;
        const joinOpenEventEnd =
          mode === "end" &&
          !optionalTitle &&
          lastItem &&
          (lastItem.kind === "event" || lastItem.kind === "companion-event") &&
          lastItem.actualStartMin != null &&
          lastItem.actualEndMin == null &&
          lastItem.actualStartMin <= nowMin &&
          /^[0-5]\d/.test(lastActual);
        if (joinBareEnd) {
          actuals[actuals.length - 1] = lastActual + token;
        } else if (joinOpenEventEnd) {
          actuals[actuals.length - 1] = lastActual.slice(0, 2) + token + lastActual.slice(2);
        } else {
          actuals.push(token);
        }
        const cursorLeft = hourPrefix + " " + actuals.join("  ");
        const allItems = [
          ...actuals,
          ...sameHourTailPaired.map((item) => item.raw),
          ...trailingDrafts.map((item) => item.raw),
          ...unexecutedPlans.map((item) => item.raw),
        ];
        const updated = hourPrefix + " " + allItems.join("  ");
        edits.push(lineEdit(cursorLine, target.text, updated));
        cursorCh = cursorLeft.length;
      }
    } else {
      cursorLine = hourLines.find((line) => line.hour > targetHour)?.lineNumber ?? section.endLine + 1;
      while (cursorLine > section.startLine && !lines[cursorLine - 1].trim()) cursorLine--;
      const inserted = hh + " " + token;
      const blankHere = needsBlank && cursorLine === section.separatorLine;
      edits.push(insertLinesEdit(lines, cursorLine, blankHere ? [inserted, ""] : [inserted]));
      cursorCh = inserted.length;
      if (blankHere) {
        return { content: applyTextEdits(content, edits), edits, cursorLine, cursorCh, insertedToken: token, hour: targetHour };
      }
    }
    if (needsBlank) edits.push(insertLinesEdit(lines, section.separatorLine, [""]));
  }

  return { content: applyTextEdits(content, edits), edits, cursorLine, cursorCh, insertedToken: token, hour: targetHour };
}

/**
 * Pure text transformer that inserts a bare `int` token into the exact timeline slot
 * between the adjacent events bounding a clicked gap `{ startMin, endMin }`.
 */
function applyGapIntInsert(content, dateStr, gap, options = {}) {
  const fm = extractFrontmatter(content);
  const { lines } = fm;
  if (fm.unclosed) return { content, edits: [], blocked: true, reason: "日记顶部属性尚未闭合。" };
  const dayIndex = dateKeyToDayIndex(dateStr);
  if (dayIndex == null || !gap || typeof gap.startMin !== "number" || typeof gap.endMin !== "number") {
    return { content, edits: [], blocked: true, reason: "无效的时间轴空白时段。" };
  }
  const section = findTimelineSection(lines, fm.endLine);
  if (!section.found) {
    return { content, edits: [], blocked: true, reason: "该日记尚未包含时间轴区。" };
  }
  const hourLines = extractHourLines(lines, section);
  const doc = { date: dateStr, dayIndex, lines, fmEndLine: fm.endLine };
  const parsed = parseTimelineRows(doc, hourLines, null, options.prior || {});
  const anchor = (parsed.intGapAnchors || []).find(
    (item) => item.startMin === gap.startMin && item.endMin === gap.endMin
  );
  if (!anchor) {
    return {
      content,
      edits: [],
      blocked: true,
      reason: "该空白时段缺少前后相邻事项，无法插入 int 时间戳。",
    };
  }
  if (anchor.existingBareInt) {
    return {
      content,
      edits: [],
      blocked: false,
      alreadyExists: true,
      cursorLine: anchor.existingBareInt.lineNumber,
      cursorCh: anchor.existingBareInt.ch,
    };
  }

  let cursorLine;
  let cursorCh;
  let before;
  let after;

  if (anchor.prevLine != null && anchor.prevLine === anchor.nextLine && anchor.nextTokenFrom != null) {
    cursorLine = anchor.nextLine;
    before = lines[cursorLine];
    const leftTrimmed = before.slice(0, anchor.nextTokenFrom).trimEnd();
    const rightPart = before.slice(anchor.nextTokenFrom);
    const leftWithInt = leftTrimmed + "  int";
    after = leftWithInt + "  " + rightPart;
    cursorCh = leftWithInt.length;
  } else if (anchor.prevLine != null) {
    cursorLine = anchor.prevLine;
    before = lines[cursorLine];
    const prevHl = hourLines.find((hl) => hl.lineNumber === cursorLine);
    const isUnexecutedPlan = (item) =>
      item.kind === "plan-only" && !parsed.downPairs.byPlanToken.has(item);
    const firstTrailingPlan = prevHl?.tokens.find(
      (item) => (anchor.prevTokenEnd == null || item.span.from >= anchor.prevTokenEnd) && isUnexecutedPlan(item)
    );
    if (firstTrailingPlan) {
      const leftTrimmed = before.slice(0, firstTrailingPlan.span.from).trimEnd();
      const rightPart = before.slice(firstTrailingPlan.span.from);
      const leftWithInt = leftTrimmed + "  int";
      after = leftWithInt + "  " + rightPart;
      cursorCh = leftWithInt.length;
    } else {
      const leftTrimmed = before.trimEnd();
      after = leftTrimmed + "  int";
      cursorCh = after.length;
    }
  } else if (anchor.nextLine != null && anchor.nextTokenFrom != null) {
    cursorLine = anchor.nextLine;
    before = lines[cursorLine];
    const nextHl = hourLines.find((hl) => hl.lineNumber === cursorLine);
    const leftTrimmed = before.slice(0, anchor.nextTokenFrom).trimEnd();
    const rightPart = before.slice(anchor.nextTokenFrom);
    const sep = nextHl && leftTrimmed.length <= nextHl.hourSpan.to ? " " : "  ";
    const leftWithInt = leftTrimmed + sep + "int";
    after = leftWithInt + "  " + rightPart;
    cursorCh = leftWithInt.length;
  } else {
    return {
      content,
      edits: [],
      blocked: true,
      reason: "无法定位该空白时段的时间轴插入位置。",
    };
  }

  const edits = [lineEdit(cursorLine, before, after)];
  return {
    edits,
    content: applyTextEdits(content, edits),
    cursorLine,
    cursorCh,
    blocked: false,
    alreadyExists: false,
  };
}

function applyFrontmatterProperty(content, key, value) {
  const fm = extractFrontmatter(content);
  if (fm.unclosed) return { edits: [], content, blocked: true };
  const cleanKey = String(key || "").trim();
  if (!cleanKey) return { edits: [], content, blocked: true };
  const cleanVal = String(value ?? "").trim();
  const edits = [];

  if (fm.endLine >= 1) {
    const matches = [];
    for (let i = 1; i < fm.endLine; i++) {
      const line = fm.lines[i];
      if (RE_ANY_HEADING.test(line.trim())) {
        return { edits: [], content, blocked: true };
      }
      if (!line.trim() || /^\s|^#/.test(line)) continue;
      const entry = frontmatterEntry(line);
      if (!entry || entry.unclosed) return { edits: [], content, blocked: true };
      if (entry.key === cleanKey) matches.push({ line: i, ...entry });
    }
    if (matches.length > 1) {
      return { edits: [], content, blocked: true };
    }
    if (matches.length === 1) {
      const { line: foundLine, prefix, body, comment } = matches[0];
      let next = foundLine + 1;
      while (next < fm.endLine && !fm.lines[next].trim()) next++;
      if ((next < fm.endLine && /^\s+/.test(fm.lines[next])) || /^[|>[{]/.test(body)) {
        return { edits: [], content, blocked: true };
      }
      const trailing = comment && !/^\s/.test(comment) ? " " + comment : comment;
      const finalLine = prefix + (cleanVal ? " " + cleanVal : trailing ? "" : " ") + trailing;
      if (fm.lines[foundLine] !== finalLine) {
        edits.push(lineEdit(foundLine, fm.lines[foundLine], finalLine));
      }
    } else {
      const rendered = cleanVal ? `${cleanKey}: ${cleanVal}` : `${cleanKey}: `;
      edits.push(insertLinesEdit(fm.lines, fm.endLine, [rendered]));
    }
  } else {
    const rendered = cleanVal ? `${cleanKey}: ${cleanVal}` : `${cleanKey}: `;
    edits.push(insertLinesEdit(fm.lines, 0, ["---", rendered, "---"]));
  }
  return { edits, content: applyTextEdits(content, edits), blocked: false };
}

module.exports = {
  RE_HEADING_TIMELINE,
  RE_BODY_STAMP,
  RE_TASK_LINE,
  RE_HOUR_ONLY,
  extractHourLines,
  extractPrevDayCarry,
  extractPrevDayCarryChain,
  resolveTimelinePairs,
  findCrossHourBareRangePairs,
  findUpRefPairs,
  isTimestampProtected,
  parseClockMinutes,
  RE_HOUR_LINE,
  formatClockHHmm,
  extractTimelineMedLabel,
  computeMedListLabel,
  buildTimelineHeading,
  buildTimelineSectionLines,
  dateKeyToDayIndex,
  dayIndexToDateKey,
  formatDateKey,
  formatHHmm,
  formatDuration,
  parseDurationToMinutes,
  extractFrontmatter,
  findTimelineSection,
  parseEventToken,
  extractMainTitle,
  extractSubTitle,
  splitDualSubProjectTitle,
  logicalEvents,
  resolvePriorContext,
  stripTrailingLinkMarker,
  formatEventDisplayTitle,
  validateProjectShortName,
  tokenizeHourLineWithSpans,
  parseTimelineRows,
  parseMultiDayLogs,
  applyQuickTimeInsert,
  applyGapIntInsert,
  applyBodyTimestamp,
  applyFrontmatterProperty,
  applyTextEdits,
  insertLinesEdit,
  lineEdit,
  reverseDocumentOrder,
  normalizeRelPath,
  isProtectedFreeZonePath,
  isKeepFileName,
  isKeepTakeoverSibling,
  findKeepTakeoverPath,
};

  },
  "./core/todo.js": function(module, exports, __localRequire) {
"use strict";

const {
  RE_TASK_LINE, extractFrontmatter, findTimelineSection, extractHourLines,
  resolveTimelinePairs, stripTrailingLinkMarker,
  dateKeyToDayIndex, parseClockMinutes, parseEventToken, validateProjectShortName,
  applyTextEdits, insertLinesEdit, lineEdit, buildTimelineSectionLines,
  parseTimelineRows, parseMultiDayLogs, logicalEvents, resolvePriorContext, formatHHmm,
} = __localRequire("./core/parser.js");

const RE_CLOCK = "(?:[01]\\d|2[0-3]):?[0-5]\\d";
const RE_RANGE = new RegExp("(" + RE_CLOCK + ")[ \\t]*[-.][ \\t]*(" + RE_CLOCK + ")$");
const RE_END_POINT = new RegExp("\\.(" + RE_CLOCK + ")$");
const RE_POINT = new RegExp("(" + RE_CLOCK + ")$");
const RE_EXACT_RANGE = new RegExp("^(" + RE_CLOCK + ")[ \\t]*[-.][ \\t]*(" + RE_CLOCK + ")$");
const RE_EXACT_END_POINT = new RegExp("^\\.(" + RE_CLOCK + ")$");
const RE_EXACT_POINT = new RegExp("^(" + RE_CLOCK + ")$");
const RE_TAG = /^(?:\[([^\]]+)\]|【([^】]+)】)[ \t]*/;
const RE_TRAILING_REMINDER = /([ \t]*)([(（][Tt](?:[=＝](\d+))?)$/;
const MAX_REMINDER_LEAD_MINUTES = 720;

function stripTrailingReminder(text) {
  const input = String(text || "").trimEnd();
  const match = RE_TRAILING_REMINDER.exec(input);
  if (!match) {
    return { cleanBody: input, reminder: null, reminderSpan: null, rawReminderSuffix: "" };
  }
  const cleanBody = input.slice(0, match.index);
  if (!cleanBody.trim()) {
    return { cleanBody: input, reminder: null, reminderSpan: null, rawReminderSuffix: "" };
  }
  const leadMinutes = match[3] != null ? Number(match[3]) : 1;
  if (!Number.isSafeInteger(leadMinutes) || leadMinutes < 0 || leadMinutes > MAX_REMINDER_LEAD_MINUTES) {
    return { cleanBody: input, reminder: null, reminderSpan: null, rawReminderSuffix: "" };
  }
  const leadingWs = match[1] || "";
  const tokenText = match[2];
  const tokenStart = match.index + leadingWs.length;
  return {
    cleanBody,
    reminder: { leadMinutes, raw: tokenText },
    reminderSpan: { from: tokenStart, to: tokenStart + tokenText.length },
    rawReminderSuffix: input.slice(match.index),
  };
}

function parseClockPlanSpec(spec) {
  const s = String(spec || "").trim();
  if (!s) return null;
  let m = RE_EXACT_RANGE.exec(s);
  if (m) {
    const start = parseClockMinutes(m[1]);
    const end = parseClockMinutes(m[2]);
    if (end <= start) return null;
    return { start, end, raw: s };
  }
  m = RE_EXACT_END_POINT.exec(s);
  if (m) {
    return { start: null, end: parseClockMinutes(m[1]), raw: s };
  }
  m = RE_EXACT_POINT.exec(s);
  if (m) {
    return { start: parseClockMinutes(m[1]), end: null, raw: s };
  }
  return null;
}

function splitMultiBoundPlan(input) {
  const eqMatch = /[=＝]([^=＝]*)$/.exec(input);
  if (!eqMatch) return null;
  const left = input.slice(0, eqMatch.index).trimEnd();
  let cur = left;
  const markers = [];
  while (true) {
    const stripped = stripTrailingLinkMarker(cur);
    if (!stripped.marker) break;
    markers.push({ marker: stripped.marker, rawMarker: stripped.rawMarker });
    cur = stripped.cleanPrefix;
  }
  if (!markers.length) return null;
  const baseTitle = cur.trimEnd();
  if (!baseTitle.trim()) return null;

  markers.reverse();
  const suffixOffset = baseTitle.length;
  const rawSuffix = input.slice(suffixOffset);
  const right = eqMatch[1].trim();
  const uniqueMarkers = new Set(markers.map((item) => item.marker));
  const hasDuplicates = uniqueMarkers.size !== markers.length;

  if (hasDuplicates || !right || !/[)）]$/.test(right)) {
    return {
      title: baseTitle,
      plan: null,
      plans: [],
      planSpan: null,
      rawSuffix,
    };
  }

  const parts = right.slice(0, -1).split(/[)）]/);
  if (parts.length !== markers.length) {
    return {
      title: baseTitle,
      plan: null,
      plans: [],
      planSpan: null,
      rawSuffix,
    };
  }

  const plans = [];
  for (let i = 0; i < parts.length; i++) {
    const parsed = parseClockPlanSpec(parts[i]);
    if (!parsed) {
      return {
        title: baseTitle,
        plan: null,
        plans: [],
        planSpan: null,
        rawSuffix,
      };
    }
    plans.push({
      linkMarker: markers[i].marker,
      start: parsed.start,
      end: parsed.end,
      raw: parsed.raw,
    });
  }

  return {
    title: baseTitle,
    plan: {
      start: plans[0].start,
      end: plans[0].end,
      linkMarker: plans[0].linkMarker,
      raw: rawSuffix,
      offset: suffixOffset,
    },
    plans,
    planSpan: { offset: suffixOffset, length: rawSuffix.length },
    rawSuffix,
  };
}

function splitTaskPlan(text) {
  const input = text.trimEnd();
  const multi = splitMultiBoundPlan(input);
  if (multi) return multi;

  const trySingleClock = (regex, extractTimes) => {
    const match = regex.exec(input);
    if (!match) return null;
    const beforeClock = input.slice(0, match.index).trimEnd();
    if (!beforeClock) return null;
    const stripped = stripTrailingLinkMarker(beforeClock);
    const titleCandidate = stripped.marker ? stripped.cleanPrefix.trimEnd() : beforeClock;
    if (!titleCandidate || (!stripped.marker && /[\dVv.:：/\\-]$/.test(titleCandidate))) return null;
    const times = extractTimes(match);
    if (!times) return { title: input, plan: null, plans: [], planSpan: null, rawSuffix: "" };
    const spanOffset = stripped.marker ? stripped.cleanPrefix.length : match.index;
    const rawSuffix = input.slice(spanOffset);
    const singlePlan = {
      start: times.start,
      end: times.end,
      raw: match[0],
      offset: spanOffset,
    };
    const planItem = {
      linkMarker: stripped.marker || null,
      start: times.start,
      end: times.end,
      raw: match[0],
    };
    return {
      title: titleCandidate,
      plan: singlePlan,
      plans: [planItem],
      planSpan: { offset: spanOffset, length: rawSuffix.length },
      rawSuffix,
    };
  };

  const rangeRes = trySingleClock(RE_RANGE, (m) => {
    const start = parseClockMinutes(m[1]);
    const end = parseClockMinutes(m[2]);
    return end > start ? { start, end } : null;
  });
  if (rangeRes) return rangeRes;

  const endRes = trySingleClock(RE_END_POINT, (m) => ({
    start: null,
    end: parseClockMinutes(m[1]),
  }));
  if (endRes) return endRes;

  const pointRes = trySingleClock(RE_POINT, (m) => ({
    start: parseClockMinutes(m[1]),
    end: null,
  }));
  if (pointRes) return pointRes;

  const bareMarker = stripTrailingLinkMarker(input);
  if (bareMarker.marker) {
    const titleCandidate = bareMarker.cleanPrefix.trimEnd();
    if (titleCandidate) {
      const spanOffset = bareMarker.cleanPrefix.length;
      const rawSuffix = input.slice(spanOffset);
      return {
        title: titleCandidate,
        plan: null,
        plans: [],
        planSpan: { offset: spanOffset, length: rawSuffix.length },
        rawSuffix,
      };
    }
  }

  return { title: input, plan: null, plans: [], planSpan: null, rawSuffix: "" };
}

function lockTargetDate(tag, diaryDate) {
  if (dateKeyToDayIndex(tag) != null) return tag;
  if (!/^\d{2}-\d{2}$/.test(tag) || dateKeyToDayIndex("2000-" + tag) == null) return null;
  const diaryIndex = dateKeyToDayIndex(diaryDate);
  if (diaryIndex == null) return null;
  const year = Number(diaryDate.slice(0, 4));
  const target = year + "-" + tag;
  const comparison = dateKeyToDayIndex(target) ?? dateKeyToDayIndex(year + "-02-28");
  const targetYear = diaryIndex - comparison > 180 ? year + 1 : year;
  const date = targetYear + "-" + tag;
  return dateKeyToDayIndex(date) == null ? null : date;
}

function normalizeTaskTitle(title) {
  return title.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

function parseTaskLine(line, date, lineNumber = -1) {
  const match = RE_TASK_LINE.exec(line);
  if (!match || !match[3].trim()) return null;
  const [, indent, status, text] = match;
  const tagMatch = RE_TAG.exec(text);
  const tag = (tagMatch?.[1] ?? tagMatch?.[2] ?? "").trim();
  const fractionMatch = /^(\d+)\s*\/\s*(\d+)$/.exec(tag);
  const fractionRemaining = fractionMatch ? Number(fractionMatch[1]) : 0;
  const fractionPeriod = fractionMatch ? Number(fractionMatch[2]) : 0;
  const validFraction =
    Number.isSafeInteger(fractionPeriod) &&
    fractionPeriod >= 2 &&
    Number.isSafeInteger(fractionRemaining) &&
    fractionRemaining >= 1 &&
    fractionRemaining <= fractionPeriod;
  const countdownMatch = /^(\d+)$/.exec(tag);
  const countdownNum = countdownMatch ? Number(countdownMatch[1]) : 0;
  const validCountdown = Number.isSafeInteger(countdownNum) && countdownNum >= 1;
  const targetDate = lockTargetDate(tag, date);
  let kind = "once";
  if (tag === "每日" || tag === "日") kind = "daily";
  else if (validFraction) kind = "interval";
  else if (validCountdown) kind = "countdown";
  else if (targetDate) kind = "scheduled";
  const prefixLength = kind === "once" ? 0 : tagMatch[0].length;
  const rawBody = text.slice(prefixLength);
  const { cleanBody, reminder, reminderSpan: relReminderSpan, rawReminderSuffix } = stripTrailingReminder(rawBody);
  const { title, plan, plans, planSpan: relPlanSpan, rawSuffix } = splitTaskPlan(cleanBody);
  if (!title.trim()) return null;
  const textOffset = line.length - text.length;
  const period = kind === "interval" ? fractionPeriod : null;
  const remaining = kind === "interval" ? fractionRemaining : null;
  const countdown = kind === "countdown" ? countdownNum : null;
  const inactive = kind === "countdown" || (kind === "interval" && remaining > 1);
  return {
    lineNumber, status: status.toLowerCase(), statusOffset: indent.length + 3,
    kind, tag: kind === "once" ? "" : tag, period, remaining, countdown, inactive, targetDate,
    title: title.trim(), name: normalizeTaskTitle(title), plan, plans, rawSuffix,
    reminder, rawReminderSuffix,
    tagSpan: prefixLength ? { from: textOffset, to: textOffset + tagMatch[0].trimEnd().length } : null,
    planSpan: relPlanSpan ? { from: textOffset + prefixLength + relPlanSpan.offset,
      to: textOffset + prefixLength + relPlanSpan.offset + relPlanSpan.length } : null,
    reminderSpan: relReminderSpan ? { from: textOffset + prefixLength + relReminderSpan.from,
      to: textOffset + prefixLength + relReminderSpan.to } : null,
  };
}

function readDiaryTodos(content, date) {
  const fm = extractFrontmatter(content);
  const section = findTimelineSection(fm.lines, fm.unclosed ? fm.lines.length - 1 : fm.endLine);
  const tasks = section.taskLines.map((line) => parseTaskLine(fm.lines[line], date, line)).filter(Boolean);
  return { fm, section, tasks };
}

function makeTaskLine(task, { keepPlan = true, title = task.title, tag } = {}) {
  const resolvedTag = tag !== undefined ? tag : (task.targetDate || task.tag);
  const plan = keepPlan
    ? (task.rawSuffix || (task.plan ? task.plan.raw : "")) + (task.rawReminderSuffix || "")
    : "";
  return "- [ ] " + (resolvedTag ? "[" + resolvedTag + "] " : "") + title + plan;
}

function taskKey(task) {
  const scope = task.targetDate ?? task.period ?? task.kind;
  return JSON.stringify([scope, task.name]);
}

function deriveTaskLines(history, today, medLabel) {
  const days = [...history].filter((day) => day.date < today).sort((a, b) => b.date.localeCompare(a.date));
  if (!days.length) return [];
  const recent = days[0].tasks ?? [];
  const latestDiaryIndex = dateKeyToDayIndex(days[0].date);
  const todayIndex = dateKeyToDayIndex(today);
  const elapsed =
    todayIndex != null && latestDiaryIndex != null
      ? Math.max(1, todayIndex - latestDiaryIndex)
      : 1;
  const lines = [];

  const medicationTasks = recent.filter((task) => task.kind === "daily" && /喝药\s*[ab]$/i.test(task.title));
  const medicationLabels = new Set(medicationTasks.map((task) => task.title.slice(-1).toUpperCase()));
  const syncMedTasks = Boolean(medLabel) && medicationLabels.size === 1 ? new Set(medicationTasks) : null;

  // Carry forward active tasks solely from the latest existing diary so that
  // tasks removed in a newer existing diary stay deactivated (A2/A3).
  for (const task of recent) {
    if (task.kind === "daily") {
      const title = syncMedTasks?.has(task) ? task.title.slice(0, -1) + medLabel : task.title;
      lines.push(makeTaskLine(task, { title, keepPlan: true }));
      continue;
    }
    if (task.kind === "interval") {
      // Completed (on active [1/N] or early on [M/N]) resets to [N/N] next day;
      // uncompleted decrements by elapsed days and holds at [1/N] until done.
      const nextRemaining = task.status === "x"
        ? Math.max(1, task.period - (elapsed - 1))
        : Math.max(1, task.remaining - elapsed);
      lines.push(makeTaskLine(task, { tag: nextRemaining + "/" + task.period, keepPlan: true }));
      continue;
    }
    if (task.kind === "countdown") {
      if (task.status === "x") continue;
      const nextCountdown = task.countdown - elapsed;
      lines.push(makeTaskLine(task, {
        tag: nextCountdown > 0 ? String(nextCountdown) : "",
        keepPlan: true,
      }));
      continue;
    }
    if (task.status === "x") continue;
    lines.push(makeTaskLine(task, { keepPlan: task.kind === "scheduled" }));
  }

  return lines;
}

function targetCountdown(target, date) {
  const delta = dateKeyToDayIndex(target) - dateKeyToDayIndex(date);
  if (delta === 0) return "今天";
  if (delta === 1) return "明天";
  return delta > 0 ? "剩" + delta + "天" : "逾期" + -delta + "天";
}

function parseMonthIndex(content, date) {
  const tasks = [];
  const dayNumber = Number(date.slice(-2));
  let inDay = false;
  const fm = extractFrontmatter(content);
  if (fm.unclosed) return tasks;
  for (const raw of fm.lines.slice(fm.endLine + 1)) {
    const checkbox = RE_TASK_LINE.exec(raw);
    const text = (checkbox?.[3] ?? raw).trim();
    const day = /^(0[1-9]|[12]\d|3[01])(?=$|[\s:：;；])[\s:：;；]*(.*)$/.exec(text);
    if (day && !/^\s/.test(raw)) {
      inDay = Number(day[1]) === dayNumber;
    } else if (/^#{1,6}\s|^---+$/.test(text) || (text && !checkbox && !/^\s/.test(raw))) {
      inDay = false;
    }
    if (!inDay || (checkbox && checkbox[2] !== " ")) continue;
    const description = day ? day[2] : text.replace(/^[-*]\s+/, "");
    for (const item of description.split(/[;；]/)) {
      const task = parseTaskLine("- [ ] [" + date + "] " + item.trim(), date);
      if (task) tasks.push(task);
    }
  }
  return tasks;
}

function pullMonthTasks(indexTasks, existing, history) {
  const completed = new Set();
  for (const day of history) {
    for (const task of day.tasks) {
      if (task.targetDate && task.status === "x") completed.add(taskKey(task));
    }
  }
  const present = new Set(existing.filter((task) => task.targetDate).map(taskKey));
  const batchSeen = new Set();
  const lines = [];
  for (const task of indexTasks) {
    const key = taskKey(task);
    if (present.has(key) || completed.has(key)) continue;
    const planSig = (task.plans || (task.plan ? [task.plan] : []))
      .map((p) => (p.linkMarker || "") + ":" + (p.start ?? "") + "-" + (p.end ?? ""))
      .join(",");
    const batchKey = key + "@" + planSig;
    if (batchSeen.has(batchKey)) continue;
    batchSeen.add(batchKey);
    lines.push(makeTaskLine(task));
  }
  return lines;
}

function closePendingTasks(content, date) {
  const { fm, section, tasks } = readDiaryTodos(content, date);
  const inactiveLines = new Set(tasks.filter((task) => task.inactive).map((task) => task.lineNumber));
  const edits = [];
  for (const line of section.taskLines) {
    if (inactiveLines.has(line)) continue;
    const match = RE_TASK_LINE.exec(fm.lines[line]);
    if (match[2] !== " ") continue;
    const ch = match[1].length + 3;
    edits.push({ from: { line, ch }, to: { line, ch: ch + 1 }, text: "-" });
  }
  return { edits, content: applyTextEdits(content, edits) };
}

function appendTaskLines(content, date, getLines, headerOptions) {
  const { fm, section, tasks } = readDiaryTodos(content, date);
  const taskLines = getLines(tasks);
  if (!taskLines.length) return { edits: [], content };
  if (fm.unclosed || (!section.found && !headerOptions)) return { edits: [], content, blocked: true };
  if (!section.found) {
    const block = buildTimelineSectionLines(null, { ...headerOptions, taskLines });
    const at = fm.endLine + 1;
    if (!fm.lines.slice(at).some((line) => line.trim())) block.push("今日状态：");
    const edits = [insertLinesEdit(fm.lines, at, block)];
    return { edits, content: applyTextEdits(content, edits) };
  }
  const lastTask = section.taskLines.at(-1);
  let at = (lastTask ?? section.headingLine) + 1;
  if (lastTask != null) {
    const indent = /^\s*/.exec(fm.lines[lastTask])[0].length;
    while (at <= section.endLine && fm.lines[at].trim() && /^\s*/.exec(fm.lines[at])[0].length > indent) at++;
  }
  if (taskLines.length && fm.lines[at]?.trim()) taskLines.push("");
  const edits = taskLines.length ? [insertLinesEdit(fm.lines, at, taskLines)] : [];
  return { edits, content: applyTextEdits(content, edits) };
}

function plannedTokens(tasks, date) {
  const hours = new Map();
  const completed = new Map();
  const invalid = new Set();
  const addDesired = (minutes, meta, token) => {
    const hour = Math.floor(minutes / 60);
    if (!hours.has(hour)) hours.set(hour, new Map());
    hours.get(hour).set(token, meta);
  };
  const addCompleted = (minutes, meta, token) => {
    const hour = Math.floor(minutes / 60);
    if (!completed.has(hour)) completed.set(hour, []);
    completed.get(hour).push([token, meta]);
  };
  const minute = (minutes) => String(minutes % 60).padStart(2, "0");
  for (const task of tasks) {
    const plans = task.plans || (task.plan ? [task.plan] : []);
    if (!plans.length || task.inactive || (task.status !== " " && task.status !== "x") || (task.targetDate && task.targetDate !== date)) continue;
    if (!validateProjectShortName(task.title).valid) {
      if (task.status === " ") invalid.add(task.title);
      continue;
    }
    const add = task.status === " " ? addDesired : addCompleted;
    for (const seg of plans) {
      const marker = seg.linkMarker || "";
      const prefix = task.title + marker;
      const meta = { title: task.title, linkMarker: marker || null };
      const { start, end } = seg;
      if (start != null && end != null && Math.floor(start / 60) === Math.floor(end / 60)) {
        add(start, meta, prefix + minute(start) + "." + minute(end));
      } else {
        if (start != null) add(start, meta, prefix + minute(start));
        if (end != null) add(end, meta, prefix + "." + minute(end));
      }
    }
  }
  return { hours, completed, invalid };
}

function parseHistory(history) {
  return history.map(({ date, content }) => ({ date, tasks: readDiaryTodos(content, date).tasks }));
}

function buildTodayTaskLines(history, today, medLabel, monthIndex) {
  const days = parseHistory(history);
  const carried = deriveTaskLines(days, today, medLabel);
  const existing = carried.map((line) => parseTaskLine(line, today));
  return [...carried, ...pullMonthTasks(parseMonthIndex(monthIndex, today), existing, days)];
}

function addMonthTasks(content, history, today, monthIndex, headerOptions) {
  const days = parseHistory(history);
  const indexTasks = parseMonthIndex(monthIndex, today);
  return appendTaskLines(content, today, (tasks) => pullMonthTasks(indexTasks, tasks, days), headerOptions);
}

function normalizeSlotMeta(meta) {
  if (meta && typeof meta === "object") {
    return { title: meta.title || "", linkMarker: meta.linkMarker || null };
  }
  return { title: String(meta || ""), linkMarker: null };
}

function planSlotSuffix(raw, meta) {
  const prefix = meta.title + (meta.linkMarker || "");
  return raw.startsWith(prefix) ? raw.slice(prefix.length) : raw.slice(meta.title.length);
}

function planSnapshot(content, date, options = {}) {
  const { fm, section, tasks } = readDiaryTodos(content, date);
  const { hours } = plannedTokens(tasks, date);
  const hourLines = extractHourLines(fm.lines, section);
  const { downPairs: crossHourPairs, upPairs } = resolveTimelinePairs(hourLines, {
    date,
    prior: options.prior,
    prevContent: options.prevContent,
    prevDate: options.prevDate,
  });
  const pairedPlanTokens = crossHourPairs.byPlanToken;
  const upPlans = upPairs.byPlanToken;
  const current = new Map();
  for (const row of hourLines) {
    const expected = hours.get(row.hour);
    if (!expected) continue;
    const existing = new Map();
    for (const token of row.tokens) {
      if (token.kind !== "plan-only" || pairedPlanTokens.has(token) || upPlans.has(token)) continue;
      for (const [raw, rawMeta] of expected) {
        const meta = normalizeSlotMeta(rawMeta);
        const slot = planSlotSuffix(raw, meta);
        if (
          token.raw === raw ||
          (token.title === meta.title && (token.linkMarker || "") === (meta.linkMarker || "") && token.planRaw === slot)
        ) {
          existing.set(raw, meta);
          break;
        }
      }
    }
    if (existing.size) current.set(row.hour, existing);
  }
  return current;
}

const RE_BARE_RANGE_SORT = /^([0-5]\d)\.([0-5]\d)$/;
const RE_BARE_START_SORT = /^([0-5]\d)$/;

function getActualTokenTiming(token) {
  if (!token) return null;
  if (token.kind === "close-only" || token.kind === "companion-close") {
    const m = token.endMin ?? token.actualEndMin;
    return m != null ? { minute: m, isClose: true } : null;
  }
  if (token.kind === "event" || (token.kind === "companion-event" && !token.isInterpolated)) {
    if (token.actualStartMin != null) {
      return { minute: token.actualStartMin, isClose: false };
    }
    if (token.actualEndMin != null) {
      return { minute: token.actualEndMin, isClose: true };
    }
    return null;
  }
  if (token.kind === "warning") {
    let m = RE_BARE_RANGE_SORT.exec(token.raw);
    if (m) return { minute: Number(m[1]), isClose: false };
    m = RE_BARE_START_SORT.exec(token.raw);
    if (m) return { minute: Number(m[1]), isClose: false };
  }
  return null;
}

function isInterpolatedActualToken(token) {
  if (!token) return false;
  return (
    token.kind === "interpolated" ||
    (token.kind === "companion-event" && Boolean(token.isInterpolated)) ||
    (token.kind === "warning" && token.raw === "int")
  );
}

function sortActualTokens(tokens, pairedPlanTokens = null, earlierEnds = null, misplaced = new Set(), keepCompanions = false) {
  if (!Array.isArray(tokens) || tokens.length <= 1) return tokens || [];
  const groups = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (isInterpolatedActualToken(token)) {
      const prev = groups[groups.length - 1];
      if (prev && prev.bucket <= 1) {
        prev.tokens.push(token);
      } else {
        groups.push({ bucket: 0, minute: -1, closeRank: 0, order: i, tokens: [token] });
      }
      continue;
    }
    if (token.kind === "plan-only" && pairedPlanTokens?.has(token)) {
      const pair = pairedPlanTokens.get(token);
      const ownerGroup = pair?.refToken
        ? groups.find((g) => g.tokens.some((tok) => tok === pair.refToken || tok.companions?.includes(pair.refToken)))
        : null;
      if (ownerGroup) {
        ownerGroup.tokens.push(token);
        continue;
      }
      const prev = groups[groups.length - 1];
      if (prev && prev.bucket <= 1) {
        prev.tokens.push(token);
      } else {
        groups.push({ bucket: 0, minute: -1, closeRank: 0, order: i, tokens: [token] });
      }
      continue;
    }
    const timing = getActualTokenTiming(token);
    if (timing) {
      groups.push({
        bucket: 1,
        minute: timing.minute,
        closeRank: timing.isClose && (misplaced.has(token) ||
          (token.kind === "close-only" && earlierEnds?.has(timing.minute))) ? 0 : 1,
        order: i,
        tokens: [token],
      });
    } else {
      groups.push({ bucket: 2, minute: 99, closeRank: 2, order: i, tokens: [token] });
    }
  }
  const compare = (a, b) =>
    a.bucket - b.bucket || a.minute - b.minute || a.closeRank - b.closeRank || a.order - b.order;
  if (!keepCompanions) return groups.sort(compare).flatMap((g) => g.tokens);

  // Moving a standalone companion can change the anchor for int, a named
  // end or a bare start. Retry only the runs on either side of each one.
  const ordered = [];
  let start = 0;
  for (let i = 0; i <= groups.length; i++) {
    if (i < groups.length && !groups[i].tokens[0].kind.startsWith("companion-")) continue;
    ordered.push(...groups.slice(start, i).sort(compare));
    if (i < groups.length) ordered.push(groups[i]);
    start = i + 1;
  }
  return ordered.flatMap((g) => g.tokens);
}

function planTokenSortKey(token) {
  const primary = token?.planStartMin ?? token?.planEndMin ?? 99;
  const secondary = token?.planEndMin ?? token?.planStartMin ?? 99;
  return [primary, secondary];
}

function comparePlanItems(a, b) {
  const [a1, a2] = planTokenSortKey(a.parsed);
  const [b1, b2] = planTokenSortKey(b.parsed);
  return a1 - b1 || a2 - b2 || a.order - b.order;
}

function sortPlanRaws(raws, hour) {
  return raws
    .map((raw, order) => ({ raw, order, parsed: parseEventToken(raw, hour) }))
    .sort(comparePlanItems)
    .map((item) => item.raw);
}

function formatHourRow(row, tokens) {
  const prefix = row.text.slice(0, row.hourSpan.to);
  return prefix + " " + tokens.map((token) => token.raw).join("  ");
}

function orderHourTokens(row, parsed, keepCompanions = false) {
  const paired = parsed.downPairs.byPlanToken;
  const leading = [], actual = [], trailing = [], plans = [];
  let lastActual = row.tokens.length - 1;
  while (lastActual >= 0 && row.tokens[lastActual].kind === "plan-only") lastActual--;
  row.tokens.forEach((token, i) => {
    const pair = paired.get(token);
    if (!pair && token.kind === "plan-only") {
      plans.push({ parsed: token, order: i });
    } else if (pair && pair.bareLine.hour < row.hour && pair.endHour != null && pair.endHour < row.hour) {
      leading.push(token);
    } else if (pair && pair.bareLine.hour === row.hour && i > lastActual &&
      (pair.isBare || (pair.refToken.actualStartMin != null && pair.refToken.actualEndMin == null))) {
      trailing.push(token);
    } else {
      actual.push(token);
    }
  });
  if (!plans.some(({ parsed: token }) => parsed.upPairs.byPlanToken.has(token))) {
    plans.sort(comparePlanItems);
  }

  // A same-minute close normally follows its own start. Only give priority
  // to a close at the boundary of an earlier open (including a carried one).
  const earlierEnds = new Set();
  for (const ev of logicalEvents(parsed.events)) {
    if (ev.closeLineNumber === row.lineNumber && ev.startAbs < ev.endAbs && !ev.isCompanion) {
      earlierEnds.add(ev.endMinOfDay % 60);
    }
  }
  // A late end may itself have been rejected, or may have interrupted
  // the start at the same minute. Leave valid zero-length pairs in order.
  const warned = new Set(parsed.warnings.filter((w) => w.lineNumber === row.lineNumber).map((w) => w.raw));
  const interruptedStarts = new Set(actual.filter((t) => warned.has(t.raw) && t.actualStartMin != null && t.actualEndMin == null)
    .map((t) => t.actualStartMin));
  const misplaced = new Set(actual.filter((t) => warned.has(t.raw) || interruptedStarts.has(t.actualEndMin)));
  return [...leading, ...sortActualTokens(actual, paired, earlierEnds, misplaced, keepCompanions), ...trailing,
    ...plans.map((item) => item.parsed)];
}

function keepsReferenceTargets(before, after) {
  for (const pairs of ["downPairs", "upPairs"]) {
    for (const [ref, pair] of before[pairs].byRefToken) {
      const next = after[pairs].byRefToken.get(ref);
      if (!next || next.planTokens.length !== pair.planTokens.length ||
          pair.planTokens.some((plan, i) => next.planTokens[i] !== plan)) return false;
    }
  }
  return true;
}

function timelineMeaning(parsed) {
  const { endAbs, mainEndAbs, open, companions } = parsed.carry;
  // Omit source positions and parser back-references on unfinished items.
  const pending = (item) => item && [
    item.title, item.startAbs, item.linkMarker, item.inlineCategory, item.planStartMin,
    item.planEndMin, item.linkedPlanStartAbs, item.linkedPlanEndAbs, item.raw,
  ];
  return JSON.stringify([parsed.events, endAbs, mainEndAbs, pending(open), companions.map(pending)]);
}

function containsAll(items, subset, key) {
  const counts = new Map();
  for (const item of items) {
    const id = key(item);
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  for (const item of subset) {
    const id = key(item);
    if (!counts.get(id)) return false;
    counts.set(id, counts.get(id) - 1);
  }
  return true;
}

// A repair can add missing intervals. Compare resolved occurrences one by
// one, including duplicates, independently of display order and split points.
function keepsHourMeaning(before, after, original, row) {
  if (!containsAll(before.warnings, after.warnings,
    (w) => JSON.stringify([w.date, w.lineNumber, w.raw, w.reason]))) return false;
  if (!keepsReferenceTargets(before, after)) return false;
  if (timelineMeaning(before) === timelineMeaning(after)) return true;

  const fixedStart = (ev) => original.warnings.some((w) =>
    w.date === ev.originDate && w.lineNumber === ev.lineNumber && w.raw === ev.raw);
  const repairedStarts = new Set(after.sourceEvents.filter(fixedStart).map((ev) => ev.startAbs));
  const recovered = before.sourceEvents.filter((ev) => before.closedByNextStart.has(ev) &&
    ev.closeLineNumber === row.lineNumber && fixedStart(ev));
  if (after.warnings.length === before.warnings.length && !recovered.length) return false;

  const required = before.sourceEvents.filter((ev) => {
    // Inserting a previously rejected start can move a provisional end.
    if (before.closedByNextStart.has(ev) && after.sourceEvents.some((next) =>
      after.closedByNextStart.has(next) && next.raw === ev.raw && next.startAbs === ev.startAbs &&
      repairedStarts.has(next.endAbs))) return false;
    // A recovered cross-hour open can reclaim its bare close from a
    // simultaneous start only if that start itself survives.
    if (ev.durationMin === 0 && recovered.some((open) => open.endAbs === ev.startAbs) &&
        row.tokens.some((t) => t.kind === "close-only" && ev.raw.endsWith(" -> " + t.raw)) &&
        after.sourceEvents.some((next) => after.closedByNextStart.has(next) &&
          next.title === ev.title && next.startAbs === ev.startAbs)) return false;
    // A point orphaned by an interrupted start may regain its predecessor.
    if (!ev.hasReliableStart && ev.lineNumber === row.lineNumber &&
        after.sourceEvents.some((next) => next.hasReliableStart &&
          next.raw === ev.raw && next.lineNumber === ev.lineNumber &&
          next.title === ev.title && next.endAbs === ev.endAbs)) return false;
    return true;
  });
  return containsAll(after.sourceEvents, required, (ev) => JSON.stringify([
    ev.originDate, ev.lineNumber, ev.title, ev.isCompanion, ev.linkMarker, ev.inlineCategory,
    ev.startAbs, ev.endAbs, ev.hasReliableStart, ev.planStartMin, ev.planEndMin,
    ev.planStartAbs, ev.planEndAbs, ev.planStartDelta, ev.planEndDelta,
  ]));
}

// Use the same parser as statistics and reminders. A candidate can affect
// later hours through implicit starts, int, companion anchors and plan slots.
// Reuse token identities so equal titles cannot hide a changed reference.
function planHourLayout(rows, options, busy = new Set()) {
  const { date, dayIndex, prior } = resolvePriorContext(options);
  const draft = rows.slice();
  const parse = () => parseTimelineRows({ date, dayIndex }, draft, null, prior);
  const counts = new Map();
  for (const row of rows) counts.set(row.hour, (counts.get(row.hour) || 0) + 1);
  const original = parse();
  let parsed = original;
  const changed = new Map();
  const seen = new Set();
  for (let round = 0; round <= rows.length + 1; round++) {
    let progress = false;
    for (let i = 0; i < draft.length; i++) {
      const row = draft[i];
      if (row.tokens.length < 2 || counts.get(row.hour) > 1) continue;
      let tokens, next;
      const hasCompanion = row.tokens.some((token) => token.kind.startsWith("companion-"));
      for (const keepCompanions of hasCompanion ? [false, true] : [false]) {
        const candidate = orderHourTokens(row, parsed, keepCompanions);
        if (candidate.every((t, idx) => t === row.tokens[idx])) break;
        draft[i] = { ...row, tokens: candidate };
        next = parse();
        if (keepsHourMeaning(parsed, next, original, row)) {
          tokens = candidate;
          break;
        }
        draft[i] = row;
      }
      if (!tokens) continue;
      changed.set(row.lineNumber, formatHourRow(row, tokens));
      if (busy.has(row.lineNumber)) {
        draft[i] = row;
        continue;
      }
      parsed = next;
      progress = true;
    }
    if (!progress) return { original, sorted: changed };
    const state = JSON.stringify([...changed]);
    if (seen.has(state)) break;
    seen.add(state);
  }
  // Never write an intermediate permutation if a layout cannot settle.
  return { original, sorted: new Map() };
}

function reconcilePlans(content, date, previous = new Map(), busy = new Set(), options = {}) {
  const { fm, section, tasks } = readDiaryTodos(content, date);
  const { hours, completed, invalid } = plannedTokens(tasks, date);
  const cleanupOnly = Boolean(options.cleanupOnly);
  const next = new Map(previous);
  let edits = [];
  let deferred = false;
  if (!section.found) return { edits, next, invalid, deferred, content };
  const pairOptions = {
    date,
    prior: options.prior,
    prevContent: options.prevContent,
    prevDate: options.prevDate,
  };
  const hourLines = extractHourLines(fm.lines, section);
  const isReversed = (token) => token.actualStartMin != null && token.actualEndMin != null &&
    token.actualEndMin < token.actualStartMin;

  const buildRowContext = (rows, busyLines = busy) => {
    const { original, sorted } = cleanupOnly
      ? { original: resolveTimelinePairs(rows, pairOptions), sorted: new Map() }
      : planHourLayout(rows, pairOptions, busyLines);
    const { downPairs, upPairs, claimedMarkedKeys } = original;
    const pairedPlanTokens = downPairs.byPlanToken;
    const upPlans = upPairs.byPlanToken;
    const pairedHours = [
      ...new Set(
        [...pairedPlanTokens.values()].flatMap((pair) =>
          (pair.planLines || [pair.planLine]).map((row) => row.hour)
        )
      ),
    ];
    const isLinkedMarkerPlan = (token) =>
      token.kind === "plan-only" &&
      Boolean(token.linkMarker) &&
      claimedMarkedKeys.has(token.title + "\0" + token.linkMarker);
    const isUnexecutedPlan = (token) => token.kind === "plan-only" && !pairedPlanTokens.has(token);
    const matchesPlanSlot = (token, raw, rawMeta) => {
      if (!isUnexecutedPlan(token) || upPlans.has(token)) return false;
      const meta = normalizeSlotMeta(rawMeta);
      const slot = planSlotSuffix(raw, meta);
      return (
        token.raw === raw ||
        (token.title === meta.title &&
          (token.linkMarker || "") === (meta.linkMarker || "") &&
          token.planRaw === slot)
      );
    };
    return {
      downPairs,
      upPairs,
      pairedPlanTokens,
      upPlans,
      pairedHours,
      sorted,
      isLinkedMarkerPlan,
      matchesPlanSlot,
    };
  };

  const evaluateHourRow = (row, hour, ctx) => {
    const desired = hours.get(hour) ?? new Map();
    const obsolete = previous.get(hour) ?? new Map();
    const completedSlots = completed.get(hour) ?? [];
    const {
      downPairs,
      upPairs,
      pairedPlanTokens,
      upPlans,
      isLinkedMarkerPlan,
      matchesPlanSlot,
    } = ctx;

    // Resolve the identity once for exact, completed and residual matching.
    // Keep original token identities in the pair maps and in the rewritten row.
    const actualEvents = [];
    const pushCompanionActuals = (comps) => {
      if (!Array.isArray(comps)) return;
      for (const comp of comps) {
        const compTitle =
          upPairs.byRefToken.get(comp)?.title ||
          downPairs.byRefToken?.get(comp)?.title ||
          comp.title;
        if ((comp.upRef || comp.downRef) && !compTitle) continue;
        actualEvents.push(compTitle === comp.title ? comp : { ...comp, title: compTitle });
      }
    };
    for (const token of row?.tokens ?? []) {
      if (token.kind === "event" || token.kind === "interpolated") {
        if (isReversed(token)) continue;
        const title =
          upPairs.byRefToken.get(token)?.title ||
          downPairs.byRefToken?.get(token)?.title ||
          token.title;
        if ((token.upRef || token.downRef) && !title) continue;
        actualEvents.push(title === token.title ? token : { ...token, title });
        if (token.companions?.length) pushCompanionActuals(token.companions);
      } else if (token.kind === "companion-event") {
        if (isReversed(token)) continue;
        pushCompanionActuals(token.companions);
      } else if (pairedPlanTokens.has(token) || upPlans.has(token) || isLinkedMarkerPlan(token)) {
        actualEvents.push(token);
      }
    }
    const desiredMarkerKeys = new Set(
      [...desired.values()]
        .map(normalizeSlotMeta)
        .filter((m) => m.linkMarker)
        .map((m) => m.title + "\0" + m.linkMarker)
    );
    const matchesActualMarker = (token, meta, allowManualLinkedMarker = false) => {
      if (meta.linkMarker) return token.linkMarker === meta.linkMarker;
      if (!token.linkMarker) return true;
      return (
        allowManualLinkedMarker &&
        isLinkedMarkerPlan(token) &&
        !desiredMarkerKeys.has(token.title + "\0" + token.linkMarker)
      );
    };
    const consumedActuals = new Set();
    const matchedDesired = new Set();

    // Pass 1: exact (title + linkMarker + planRaw) match against actual events on this hour row
    for (const [raw, rawMeta] of desired) {
      const meta = normalizeSlotMeta(rawMeta);
      const slot = planSlotSuffix(raw, meta);
      const idx = actualEvents.findIndex((token, i) =>
        !consumedActuals.has(i) &&
        token.title === meta.title &&
        matchesActualMarker(token, meta, true) &&
        token.planRaw === slot
      );
      if (idx >= 0) {
        consumedActuals.add(idx);
        matchedDesired.add(raw);
      }
    }

    // Reserve actual events that exactly belong to completed [x] tasks so residual matching
    // never steals a completed task's actual record for another edited open task (A5)
    for (const [raw, rawMeta] of completedSlots) {
      const meta = normalizeSlotMeta(rawMeta);
      const slot = planSlotSuffix(raw, meta);
      const idx = actualEvents.findIndex((token, i) =>
        !consumedActuals.has(i) &&
        token.title === meta.title &&
        matchesActualMarker(token, meta, true) &&
        token.planRaw === slot
      );
      if (idx >= 0) consumedActuals.add(idx);
    }

    // Pass 2: 1-to-1 same-hour same-title (+ same-marker) residual match so converted actuals stay recognized
    // across repeated syncs and snapshot rebuilds without relying on previous snapshots (B5)
    for (const [raw, rawMeta] of desired) {
      if (matchedDesired.has(raw)) continue;
      const meta = normalizeSlotMeta(rawMeta);
      if (row?.tokens.some((token) => matchesPlanSlot(token, raw, meta))) continue;
      const idx = actualEvents.findIndex((token, i) =>
        !consumedActuals.has(i) &&
        token.title === meta.title &&
        (!(token.upRef || token.downRef) || token.planRaw) &&
        matchesActualMarker(token, meta, false) &&
        (!token.planRaw || !desired.has(token.title + (token.linkMarker || "") + token.planRaw))
      );
      if (idx >= 0) {
        consumedActuals.add(idx);
        matchedDesired.add(raw);
      }
    }

    const known = new Map();
    const obsoleteTokens = new Set();
    for (const [raw, rawMeta] of obsolete) {
      if (desired.has(raw)) continue;
      const meta = normalizeSlotMeta(rawMeta);
      const found = row?.tokens.filter((token) =>
        matchesPlanSlot(token, raw, meta) && !token.tagRaw && !isLinkedMarkerPlan(token)
      );
      if (found?.length !== 1) continue;
      obsoleteTokens.add(found[0]);
    }
    const missing = [];
    for (const [raw, rawMeta] of desired) {
      const meta = normalizeSlotMeta(rawMeta);
      const exists = row?.tokens.some((token) => matchesPlanSlot(token, raw, meta));
      const actual = matchedDesired.has(raw);
      if (!cleanupOnly && !actual && !exists) missing.push(raw);
      if (!actual || exists) known.set(raw, meta);
    }

    return { known, obsoleteTokens, missing };
  };

  const rebuildRowLayout = (row, ctx, obsoleteTokens, missing) => {
    if (!obsoleteTokens.size && !missing.length) return ctx.sorted.get(row.lineNumber) ?? row.text;
    // First materialize explicit plan edits in place. The stabilization pass
    // then orders the resulting slots with the new bindings in scope.
    const kept = row.tokens.filter((tok) => !obsoleteTokens.has(tok));
    const added = sortPlanRaws(missing, row.hour).map((raw) => ({ raw }));
    return formatHourRow(row, [...kept, ...added]);
  };

  const initCtx = buildRowContext(hourLines);
  const inserts = new Map();
  const rowRewrites = new Map();
  const lockedHours = new Set();

  const candidateHours = [
    ...new Set([
      ...previous.keys(),
      ...hours.keys(),
      ...initCtx.pairedHours,
      ...hourLines.map((item) => item.hour),
    ]),
  ].sort((a, b) => a - b);

  for (const hour of candidateHours) {
    const matches = hourLines.filter((item) => item.hour === hour);
    const row = matches[0];
    if (matches.length > 1) {
      lockedHours.add(hour);
      continue;
    }
    const { known, obsoleteTokens, missing } = evaluateHourRow(row, hour, initCtx);

    if (row) {
      const rebuilt = rebuildRowLayout(row, initCtx, obsoleteTokens, missing);
      const needsRewrite = rebuilt !== row.text;
      if (busy.has(row.lineNumber)) {
        deferred ||= needsRewrite;
        lockedHours.add(hour);
        continue;
      }
      if (needsRewrite) {
        rowRewrites.set(row.lineNumber, { origText: row.text, rebuilt });
      }
    } else if (missing.length) {
      const sortedMissing = sortPlanRaws(missing, hour);
      let at = hourLines.find((item) => item.hour > hour)?.lineNumber ?? section.endLine + 1;
      while (at > section.startLine && !fm.lines[at - 1].trim()) at--;
      const lines = inserts.get(at) ?? [];
      lines.push({ hour, text: String(hour).padStart(2, "0") + " " + sortedMissing.join("  ") });
      inserts.set(at, lines);
    }
    if (known.size) next.set(hour, known);
    else next.delete(hour);
  }

  const buildEdits = () => {
    const out = [];
    for (const [lineNumber, entry] of rowRewrites) {
      if (entry.rebuilt !== entry.origText) {
        out.push(lineEdit(lineNumber, entry.origText, entry.rebuilt));
      }
    }
    for (const [at, entries] of inserts) {
      const lines = entries.map((e) => e.text);
      if (at === section.separatorLine) lines.push("");
      out.push(insertLinesEdit(fm.lines, at, lines));
    }
    return out;
  };

  edits = buildEdits();
  let finalContent = applyTextEdits(content, edits);

  // Bounded fixed-point stabilization on the drafted text so multi-hour pairing
  // cascades converge in one sync pass and newly released obsolete plans from
  // `previous` are cleanly removed without becoming permanent orphans.
  if (edits.length) {
    const origRowsByHour = new Map();
    for (const row of hourLines) {
      const list = origRowsByHour.get(row.hour) ?? [];
      list.push(row);
      origRowsByHour.set(row.hour, list);
    }
    const insertedByHour = new Map();
    for (const entries of inserts.values()) {
      for (const entry of entries) insertedByHour.set(entry.hour, entry);
    }

    const seenDrafts = new Set([content]);
    const maxRounds = Math.max(6, hourLines.length + insertedByHour.size + 1);
    const seenPairedHours = new Set(initCtx.pairedHours);
    let lastDraftCtx = null;

    for (let round = 0; ; round++) {
      if (seenDrafts.has(finalContent) || round >= maxRounds) {
        // Keep the original text and baseline together if plan edits cycle.
        return { edits: [], next: new Map(previous), invalid, deferred, content };
      }
      seenDrafts.add(finalContent);
      const draftFm = extractFrontmatter(finalContent);
      const draftSection = findTimelineSection(
        draftFm.lines,
        draftFm.unclosed ? draftFm.lines.length - 1 : draftFm.endLine
      );
      const draftHourLines = extractHourLines(draftFm.lines, draftSection);
      // Inserted hours move line numbers. Keep the cursor lock on its original hour.
      const draftBusy = new Set(draftHourLines
        .filter((row) => lockedHours.has(row.hour))
        .map((row) => row.lineNumber));
      const draftCtx = buildRowContext(draftHourLines, draftBusy);
      lastDraftCtx = draftCtx;
      for (const h of draftCtx.pairedHours) seenPairedHours.add(h);

      // A changed plan may also release a previously protected row.
      let stabilizedChanged = false;
      for (const dRow of draftHourLines) {
        const origList = origRowsByHour.get(dRow.hour) || [];
        if (origList.length > 1) continue;
        const origRow = origList[0] || null;
        const insertedEntry = !origRow ? insertedByHour.get(dRow.hour) : null;
        if (!origRow && !insertedEntry) continue;

        const { obsoleteTokens, missing } = evaluateHourRow(dRow, dRow.hour, draftCtx);
        if (cleanupOnly && obsoleteTokens.size === 0) continue;
        const rebuilt = rebuildRowLayout(dRow, draftCtx, obsoleteTokens, missing);
        if (rebuilt === dRow.text) continue;

        if (origRow) {
          if (busy.has(origRow.lineNumber)) {
            deferred = true;
            lockedHours.add(dRow.hour);
            if (previous.has(dRow.hour)) next.set(dRow.hour, previous.get(dRow.hour));
            else next.delete(dRow.hour);
            continue;
          }
          rowRewrites.set(origRow.lineNumber, { origText: origRow.text, rebuilt });
          stabilizedChanged = true;
        } else if (insertedEntry) {
          insertedEntry.text = rebuilt;
          stabilizedChanged = true;
        }
      }

      if (!stabilizedChanged) break;
      edits = buildEdits();
      finalContent = applyTextEdits(content, edits);
    }

    // If a busy line deferred part of a cascade, keep `previous` entries for hours
    // that still have paired obsolete tokens so a later retry can clean them up.
    if (deferred && lastDraftCtx) {
      for (const h of lastDraftCtx.pairedHours) {
        const prevMap = previous.get(h);
        if (!prevMap?.size) continue;
        const desiredMap = hours.get(h);
        const hasPendingObsolete = [...prevMap.keys()].some((raw) => !desiredMap?.has(raw));
        if (hasPendingObsolete) {
          lockedHours.add(h);
          next.set(h, prevMap);
        }
      }
    }

    const finalSnap = planSnapshot(finalContent, date, pairOptions);
    for (const h of new Set([...next.keys(), ...hours.keys(), ...seenPairedHours, ...finalSnap.keys()])) {
      if (lockedHours.has(h)) continue;
      if (finalSnap.has(h)) next.set(h, finalSnap.get(h));
      else next.delete(h);
    }
  }

  return { edits, next, invalid, deferred, content: finalContent };
}

function eventClaimedPlanAbs(ev) {
  const startPlanAbs =
    ev.planStartAbs != null
      ? ev.planStartAbs
      : ev.planStartDelta != null
      ? ev.startAbs - ev.planStartDelta
      : null;
  const endPlanAbs =
    ev.planEndAbs != null
      ? ev.planEndAbs
      : ev.planEndDelta != null
      ? ev.endAbs - ev.planEndDelta
      : null;
  return { startPlanAbs, endPlanAbs };
}

function eventBelongsToPrevDayPlan(ev, date, todayBaseAbs) {
  const { startPlanAbs, endPlanAbs } = eventClaimedPlanAbs(ev);
  if (startPlanAbs != null && startPlanAbs < todayBaseAbs) return true;
  if (endPlanAbs != null && endPlanAbs < todayBaseAbs) return true;
  if (ev.originDate && ev.originDate !== date) {
    // Closing an open event carried over from yesterday belongs to the previous day.
    // Single-point or interpolated events that only inherited yesterday's closed end
    // (and claimed no prev-day plan above) belong to today.
    return ev.closeLineNumber != null;
  }
  return false;
}

function resolveDayClosedEvents(content, date, fm, section, options = {}) {
  const todayIndex = dateKeyToDayIndex(date);
  if (todayIndex == null || !section.found) return [];
  if (
    options.prior === undefined &&
    typeof options.prevContent === "string" &&
    options.prevDate &&
    dateKeyToDayIndex(options.prevDate) === todayIndex - 1
  ) {
    const parsedDays = parseMultiDayLogs([
      { date: options.prevDate, content: options.prevContent, path: options.prevPath || "" },
      { date, content, path: options.path || "" },
    ]);
    return parsedDays.find((d) => d.date === date)?.events || [];
  }
  const hourLines = extractHourLines(fm.lines, section);
  const { events } = parseTimelineRows(
    { date, dayIndex: todayIndex, lines: fm.lines },
    hourLines,
    null,
    options.prior || {}
  );
  return events || [];
}

function extractBareTaskMarker(task) {
  if (!task || !task.rawSuffix) return null;
  const trimmed = task.rawSuffix.trimEnd();
  if (!trimmed) return null;
  return stripTrailingLinkMarker((task.title || "x") + trimmed).marker || null;
}

function taskCompletionBaseKey(task) {
  const plans = task.plans && task.plans.length ? task.plans : (task.plan ? [task.plan] : []);
  const bareMarker = !plans.length ? extractBareTaskMarker(task) || "" : "";
  const planSig = plans.length
    ? plans.map((p) => (p.linkMarker || "") + ":" + (p.start ?? "") + "-" + (p.end ?? "")).join(",")
    : (bareMarker ? "m:" + bareMarker : "");
  return JSON.stringify([task.kind, task.targetDate || "", task.name, planSig]);
}

function taskEventPool(events, date, todayBaseAbs) {
  return logicalEvents(events)
    .filter((ev) => !eventBelongsToPrevDayPlan(ev, date, todayBaseAbs))
    .map((ev) => ({ ev, ...eventClaimedPlanAbs(ev), consumed: false }));
}

function consumeUnplannedEvent(usableEvents, title, linkMarker) {
  const hit = usableEvents.find(({ consumed, ev }) => !consumed &&
    ev.title === title && (ev.linkMarker || null) === (linkMarker || null));
  if (hit) hit.consumed = true;
  return hit;
}

function buildActiveTaskCompletionRecords(content, date, options = {}) {
  const todayIndex = dateKeyToDayIndex(date);
  const { fm, section, tasks } = readDiaryTodos(content, date);
  if (todayIndex == null || !section.found) {
    return { fm, section, tasks, records: [] };
  }

  const todayBaseAbs = todayIndex * 1440;
  const events = resolveDayClosedEvents(content, date, fm, section, options);
  const usableEvents = taskEventPool(events, date, todayBaseAbs);

  const records = [];
  const dupCounts = new Map();

  for (const task of tasks) {
    if (task.inactive) continue;
    if (task.targetDate && task.targetDate !== date) continue;
    if (task.status !== " " && task.status !== "x") continue;

    const baseKey = taskCompletionBaseKey(task);
    const seq = (dupCounts.get(baseKey) || 0) + 1;
    dupCounts.set(baseKey, seq);
    const key = seq === 1 ? baseKey : baseKey + "#" + seq;

    const plans = task.plans && task.plans.length ? task.plans : (task.plan ? [task.plan] : []);
    let segments;
    if (plans.length) {
      segments = [];
      for (const seg of plans) {
        const hasStart = seg.start != null;
        const hasEnd = seg.end != null;
        if (!hasStart && !hasEnd) continue;
        const linkMarker = seg.linkMarker || null;
        segments.push({
          hasPlan: true,
          title: task.title,
          linkMarker,
          start: seg.start,
          end: seg.end,
          matched: false,
        });
      }
    } else {
      const bareMarker = extractBareTaskMarker(task);
      segments = [{
        hasPlan: false,
        title: task.title,
        linkMarker: bareMarker,
        start: null,
        end: null,
        matched: false,
      }];
    }

    if (!segments.length) continue;
    records.push({ key, task, segments, completed: false });
  }

  const markerMatches = (ev, linkMarker) =>
    linkMarker ? ev.linkMarker === linkMarker : !ev.linkMarker;

  const eventSignature = (ev) =>
    `${ev.startAbs}-${ev.endAbs}:${ev.title}:${ev.linkMarker || ""}`;

  const matchExactSegment = (seg) => {
    const startTarget = seg.start != null ? todayBaseAbs + seg.start : null;
    const endTarget = seg.end != null ? todayBaseAbs + seg.end : null;
    const isExactMatch = (entry, requireBoth) => {
      if (entry.consumed) return false;
      const ev = entry.ev;
      if (ev.title !== seg.title || !markerMatches(ev, seg.linkMarker)) return false;
      if (startTarget != null && endTarget != null) {
        if (requireBoth) {
          return entry.startPlanAbs === startTarget && entry.endPlanAbs === endTarget;
        }
        const startHit = entry.startPlanAbs === startTarget && (entry.endPlanAbs == null || entry.endPlanAbs === endTarget);
        const endHit = entry.endPlanAbs === endTarget && (entry.startPlanAbs == null || entry.startPlanAbs === startTarget);
        return startHit || endHit;
      }
      if (startTarget != null) return entry.startPlanAbs === startTarget;
      if (endTarget != null) return entry.endPlanAbs === endTarget;
      return false;
    };

    const hit =
      (startTarget != null && endTarget != null
        ? usableEvents.find((entry) => isExactMatch(entry, true))
        : null) ||
      usableEvents.find((entry) => isExactMatch(entry, false));
    if (hit) {
      hit.consumed = true;
      seg.matched = true;
      seg.matchedSig = eventSignature(hit.ev);
      return true;
    }
    return false;
  };

  const matchFallbackPlannedSegment = (seg, allowCrossHour) => {
    const startTarget = seg.start != null ? todayBaseAbs + seg.start : null;
    const endTarget = seg.end != null ? todayBaseAbs + seg.end : null;
    const startHour = seg.start != null ? Math.floor(seg.start / 60) : null;
    const endHour = seg.end != null ? Math.floor(seg.end / 60) : null;

    const hasConflictingExplicitPlan = (entry) => {
      if (startTarget != null && entry.startPlanAbs != null && entry.startPlanAbs !== startTarget) return true;
      if (endTarget != null && entry.endPlanAbs != null && entry.endPlanAbs !== endTarget) return true;
      if (startTarget == null && entry.startPlanAbs != null && entry.endPlanAbs == null) return true;
      if (endTarget == null && entry.endPlanAbs != null && entry.startPlanAbs == null) return true;
      return false;
    };

    const matchesSameHour = (ev, entry) => {
      const startOk =
        startHour != null &&
        (ev.hasReliableStart || entry.startPlanAbs != null
          ? Math.floor(ev.startMinOfDay / 60) === startHour
          : Math.floor(ev.endMinOfDay / 60) === startHour);
      const endOk = endHour != null && Math.floor(ev.endMinOfDay / 60) === endHour;
      return startOk || endOk;
    };

    const pick = (requireSameHour) =>
      usableEvents.find((entry) => {
        if (entry.consumed) return false;
        const ev = entry.ev;
        if (ev.title !== seg.title || !markerMatches(ev, seg.linkMarker)) return false;
        if (hasConflictingExplicitPlan(entry)) return false;
        const isOrphanPoint =
          !ev.hasReliableStart && entry.startPlanAbs == null && entry.endPlanAbs == null;
        if (isOrphanPoint && !matchesSameHour(ev, entry)) {
          return false;
        }
        if (!requireSameHour) return true;
        return matchesSameHour(ev, entry);
      });

    const hit = seg.linkMarker
      ? pick(false)
      : (pick(true) || (allowCrossHour ? pick(false) : null));
    if (hit) {
      hit.consumed = true;
      seg.matched = true;
      seg.matchedSig = eventSignature(hit.ev);
      return true;
    }
    return false;
  };

  const matchUnplannedSegment = (seg) => {
    const hit = consumeUnplannedEvent(usableEvents, seg.title, seg.linkMarker);
    if (hit) {
      seg.matched = true;
      seg.matchedSig = eventSignature(hit.ev);
      return true;
    }
    return false;
  };

  const checkedRecords = records.filter((r) => r.task.status === "x");
  const openRecords = records.filter((r) => r.task.status === " ");
  const orderedRecords = [...checkedRecords, ...openRecords];

  // Pass 1: Exact planned-time matches (checked [x] first, then open [ ])
  for (const rec of orderedRecords) {
    for (const seg of rec.segments) {
      if (seg.hasPlan && !seg.matched) matchExactSegment(seg);
    }
  }

  // Pass 2: Same-hour or marker-linked fallback for planned segments
  for (const rec of orderedRecords) {
    for (const seg of rec.segments) {
      if (seg.hasPlan && !seg.matched) matchFallbackPlannedSegment(seg, false);
    }
  }

  // Pass 3: Cross-hour fallback symmetrically for checked & open tasks,
  // only when the remaining unmatched unmarked candidates (planned + unplanned,
  // checked + open) for this title total exactly 1.
  const unmatchedUnmarkedCounts = new Map();
  for (const rec of orderedRecords) {
    for (const seg of rec.segments) {
      if (seg.matched || seg.linkMarker) continue;
      unmatchedUnmarkedCounts.set(seg.title, (unmatchedUnmarkedCounts.get(seg.title) || 0) + 1);
    }
  }
  for (const rec of orderedRecords) {
    for (const seg of rec.segments) {
      if (!seg.hasPlan || seg.matched || seg.linkMarker) continue;
      if ((unmatchedUnmarkedCounts.get(seg.title) || 0) === 1) {
        matchFallbackPlannedSegment(seg, true);
      }
    }
  }

  // Pass 4: Unplanned active tasks (exact title + optional bare marker, 1-to-1)
  for (const rec of orderedRecords) {
    for (const seg of rec.segments) {
      if (!seg.hasPlan && !seg.matched) matchUnplannedSegment(seg);
    }
  }

  for (const rec of records) {
    rec.completed = rec.segments.every((seg) => seg.matched);
    rec.signature = rec.completed
      ? rec.segments.map((seg) => seg.matchedSig || "").join("|")
      : "";
  }

  return { fm, section, tasks, records };
}

function todoCompletionSnapshot(content, date, options = {}) {
  const { records } = buildActiveTaskCompletionRecords(content, date, options);
  const snap = new Map();
  for (const rec of records) {
    snap.set(rec.key, rec.completed);
  }
  return snap;
}

function clonePendingMap(pendingMap) {
  const next = new Map();
  if (!(pendingMap instanceof Map)) return next;
  for (const [key, item] of pendingMap) {
    if (!item || typeof item !== "object" || !Number.isFinite(item.dueAt)) continue;
    next.set(key, { dueAt: item.dueAt, signature: String(item.signature || "") });
  }
  return next;
}

function reconcileTodoAutoComplete(content, date, previousCompletion = null, busy = new Set(), options = {}) {
  const { records } = buildActiveTaskCompletionRecords(content, date, options);
  const delayMs = Number(options.delayMs) > 0 ? Number(options.delayMs) : 0;
  const recordPendingOnly = Boolean(options.recordPendingOnly);
  const nowMs = Number.isFinite(options.nowMs) ? Number(options.nowMs) : Date.now();
  const prevPending = options.pendingMap instanceof Map ? options.pendingMap : new Map();
  const nextPending = new Map();
  const pendingKeys = new Set();
  const next = new Map();
  const edits = [];
  const checkedKeys = [];
  const deferredKeys = new Set();
  let deferred = false;

  for (const rec of records) {
    const prev = previousCompletion instanceof Map ? previousCompletion.get(rec.key) : undefined;
    const existingPending = prevPending.get(rec.key);
    const transitioned = prev === false && rec.completed;
    if (transitioned && rec.task.status === " ") {
      if (delayMs > 0) {
        const sameSignature = Boolean(existingPending && existingPending.signature === rec.signature);
        if (!sameSignature) {
          nextPending.set(rec.key, { dueAt: nowMs + delayMs, signature: rec.signature });
          pendingKeys.add(rec.key);
          next.set(rec.key, false);
          continue;
        }
        if (nowMs < existingPending.dueAt || recordPendingOnly) {
          nextPending.set(rec.key, { dueAt: existingPending.dueAt, signature: existingPending.signature });
          pendingKeys.add(rec.key);
          next.set(rec.key, false);
          continue;
        }
        if (busy.has(rec.task.lineNumber)) {
          deferred = true;
          deferredKeys.add(rec.key);
          nextPending.set(rec.key, { dueAt: existingPending.dueAt, signature: existingPending.signature });
          pendingKeys.add(rec.key);
          next.set(rec.key, false);
          continue;
        }
      } else if (busy.has(rec.task.lineNumber)) {
        deferred = true;
        deferredKeys.add(rec.key);
        next.set(rec.key, false);
        continue;
      }
      const line = rec.task.lineNumber;
      const ch = rec.task.statusOffset;
      edits.push({ from: { line, ch }, to: { line, ch: ch + 1 }, text: "x" });
      checkedKeys.push(rec.key);
    }
    next.set(rec.key, rec.completed);
  }

  return {
    edits,
    next,
    nextPending,
    pendingKeys,
    checkedKeys,
    deferred,
    deferredKeys,
    content: edits.length ? applyTextEdits(content, edits) : content,
  };
}

function buildEditLineMapping(baseLineCount, stage1Edits) {
  const beforeInserts = new Map();
  const afterInserts = [];
  const lineEdits = new Map();
  for (const edit of stage1Edits || []) {
    const isLineInsert =
      edit.from.line === edit.to.line &&
      edit.from.ch === edit.to.ch &&
      edit.text.includes("\n");
    if (isLineInsert && edit.text.endsWith("\n") && edit.from.ch === 0) {
      const entry = {
        kind: "before",
        at: edit.from.line,
        lines: edit.text.slice(0, -1).split("\n"),
      };
      const list = beforeInserts.get(entry.at) || [];
      list.push(entry);
      beforeInserts.set(entry.at, list);
    } else if (isLineInsert && edit.text.startsWith("\n")) {
      afterInserts.push({
        kind: "after",
        at: edit.from.line + 1,
        lines: edit.text.slice(1).split("\n"),
      });
    } else if (edit.from.line === edit.to.line && !edit.text.includes("\n")) {
      lineEdits.set(edit.from.line, edit);
    }
  }

  const origToMid = new Array(baseLineCount);
  const midToSlot = [];
  for (let i = 0; i < baseLineCount; i++) {
    const list = beforeInserts.get(i);
    if (list) {
      for (const ins of list) {
        for (let localIdx = 0; localIdx < ins.lines.length; localIdx++) {
          midToSlot.push({ type: "inserted", ins, localIdx });
        }
      }
    }
    origToMid[i] = midToSlot.length;
    midToSlot.push({ type: "orig", origLine: i });
  }
  for (const ins of afterInserts) {
    for (let localIdx = 0; localIdx < ins.lines.length; localIdx++) {
      midToSlot.push({ type: "inserted", ins, localIdx });
    }
  }
  return { beforeInserts, afterInserts, lineEdits, origToMid, midToSlot };
}

function composeStageEdits(baseContent, stage1Edits, stage2Edits) {
  if (!stage2Edits || !stage2Edits.length) return stage1Edits || [];
  if (!stage1Edits || !stage1Edits.length) return stage2Edits;

  const baseLines = baseContent.split(/\r?\n/);
  const midContent = applyTextEdits(baseContent, stage1Edits);
  const finalContent = applyTextEdits(midContent, stage2Edits);
  if (finalContent === baseContent) return [];

  const finalLines = finalContent.split(/\r?\n/);
  const { beforeInserts, afterInserts, lineEdits, midToSlot } = buildEditLineMapping(
    baseLines.length,
    stage1Edits
  );

  const stage2ByMidLine = new Map();
  for (const edit of stage2Edits) {
    const list = stage2ByMidLine.get(edit.from.line) || [];
    list.push(edit);
    stage2ByMidLine.set(edit.from.line, list);
  }

  for (const [midLine, s2List] of stage2ByMidLine) {
    const slot = midToSlot[midLine];
    if (!slot) continue;
    if (slot.type === "inserted") {
      slot.ins.lines[slot.localIdx] = finalLines[midLine];
    } else {
      const origLine = slot.origLine;
      const beforeText = baseLines[origLine];
      const afterText = finalLines[midLine];
      if (beforeText === afterText) {
        lineEdits.delete(origLine);
      } else if (!lineEdits.has(origLine) && s2List.length === 1) {
        const single = s2List[0];
        lineEdits.set(origLine, {
          from: { line: origLine, ch: single.from.ch },
          to: { line: origLine, ch: single.to.ch },
          text: single.text,
        });
      } else {
        lineEdits.set(origLine, lineEdit(origLine, beforeText, afterText));
      }
    }
  }

  const merged = [];
  const absorbedOrigLines = new Set();

  for (const [at, list] of beforeInserts) {
    const insertedLines = list.flatMap((ins) => ins.lines);
    const sameLineEdit = lineEdits.get(at);
    if (sameLineEdit && sameLineEdit.from.ch === 0) {
      const origMidLine = midToSlot.findIndex((s) => s.type === "orig" && s.origLine === at);
      const afterText = origMidLine >= 0 ? finalLines[origMidLine] : baseLines[at];
      merged.push({
        from: { line: at, ch: 0 },
        to: { line: at, ch: baseLines[at].length },
        text: insertedLines.join("\n") + "\n" + afterText,
      });
      absorbedOrigLines.add(at);
    } else {
      merged.push({
        from: { line: at, ch: 0 },
        to: { line: at, ch: 0 },
        text: insertedLines.join("\n") + "\n",
      });
    }
  }

  if (afterInserts.length) {
    const insertedLines = afterInserts.flatMap((ins) => ins.lines);
    const lastLine = baseLines.length - 1;
    const sameLineEdit = lineEdits.get(lastLine);
    if (sameLineEdit && sameLineEdit.to.ch === baseLines[lastLine].length) {
      const origMidLine = midToSlot.findIndex((s) => s.type === "orig" && s.origLine === lastLine);
      const afterText = origMidLine >= 0 ? finalLines[origMidLine] : baseLines[lastLine];
      merged.push({
        from: { line: lastLine, ch: 0 },
        to: { line: lastLine, ch: baseLines[lastLine].length },
        text: afterText + "\n" + insertedLines.join("\n"),
      });
      absorbedOrigLines.add(lastLine);
    } else {
      const pos = { line: lastLine, ch: baseLines[lastLine].length };
      merged.push({
        from: pos,
        to: pos,
        text: "\n" + insertedLines.join("\n"),
      });
    }
  }

  for (const [origLine, edit] of lineEdits) {
    if (absorbedOrigLines.has(origLine)) continue;
    merged.push(edit);
  }

  return merged;
}

function diffRemovedPlanSlots(beforeSnap, afterSnap) {
  const removed = [];
  if (!(beforeSnap instanceof Map)) return removed;
  for (const [hour, rawMap] of beforeSnap) {
    const afterMap = afterSnap instanceof Map ? afterSnap.get(hour) : null;
    for (const raw of rawMap.keys()) {
      if (!afterMap?.has(raw)) removed.push({ hour, raw });
    }
  }
  return removed;
}

function mergePlanSnapshots(baseSnap, extraSnap) {
  const merged = new Map();
  for (const snap of [baseSnap, extraSnap]) {
    if (!(snap instanceof Map)) continue;
    for (const [hour, rawMap] of snap) {
      let target = merged.get(hour);
      if (!target) {
        target = new Map();
        merged.set(hour, target);
      }
      for (const [raw, meta] of rawMap) {
        if (!target.has(raw)) target.set(raw, meta);
      }
    }
  }
  return merged;
}

function reconcilePendingWithDocument(content, date, pendingMap = null, options = {}) {
  const { records } = buildActiveTaskCompletionRecords(content, date, options);
  const completion = new Map();
  const nextPending = new Map();
  const prevPending = pendingMap instanceof Map ? pendingMap : new Map();

  for (const rec of records) {
    const entry = prevPending.get(rec.key);
    if (
      entry &&
      Number.isFinite(entry.dueAt) &&
      rec.task.status === " " &&
      rec.completed &&
      entry.signature === rec.signature
    ) {
      nextPending.set(rec.key, { dueAt: entry.dueAt, signature: entry.signature });
      completion.set(rec.key, false);
    } else {
      completion.set(rec.key, rec.completed);
    }
  }

  return { completion, nextPending };
}

function reconcileAutoCompleteAfterEdits(beforeContent, insertEdits, date, options = {}) {
  const prevPending = clonePendingMap(options.pendingMap);
  if (!Array.isArray(insertEdits) || !insertEdits.length) {
    return {
      edits: insertEdits || [],
      autoEdits: [],
      cleanupEdits: [],
      checkedKeys: [],
      cleanedPlanSlots: [],
      nextCompletion: null,
      nextPending: prevPending,
      pendingKeys: new Set(prevPending.keys()),
      cursorLine: options.cursorLine,
      cursorCh: options.cursorCh,
    };
  }
  const delayMs = Number(options.delayMs) > 0 ? Number(options.delayMs) : 0;
  const before = buildActiveTaskCompletionRecords(beforeContent, date, options);
  const beforeSnap = new Map();
  for (const rec of before.records) {
    const hasPending = delayMs > 0 && prevPending.has(rec.key) && rec.task.status === " ";
    beforeSnap.set(rec.key, hasPending ? false : rec.completed);
  }
  const afterInsertContent = applyTextEdits(beforeContent, insertEdits);
  const autoRes = reconcileTodoAutoComplete(afterInsertContent, date, beforeSnap, new Set(), {
    ...options,
    pendingMap: prevPending,
  });

  // If plan placeholders are currently missing/unrestored on the timeline, verify each
  // newly checked/pending key against the stabilized plan layout so transient bare-timestamp
  // pairings (e.g. `10 05.42` before restoring `10 取快递00`) never mis-check a later task.
  let checkedKeys = autoRes.checkedKeys;
  let autoEdits = autoRes.edits;
  let afterAutoContent = autoRes.content;
  let nextCompletion = autoRes.next;
  let nextPending = autoRes.nextPending;
  let beforePlanSnap = null;
  if (checkedKeys.length || nextPending.size) {
    beforePlanSnap = planSnapshot(beforeContent, date, options);
    const stabilized = reconcilePlans(afterInsertContent, date, beforePlanSnap, new Set(), options);
    if (stabilized.edits.length) {
      const stabilizedRecords = buildActiveTaskCompletionRecords(stabilized.content, date, options).records;
      const stabilizedMap = new Map(stabilizedRecords.map((rec) => [rec.key, rec]));
      if (checkedKeys.length) {
        const filteredKeys = [];
        const filteredEdits = [];
        for (let i = 0; i < checkedKeys.length; i++) {
          const key = checkedKeys[i];
          if (stabilizedMap.get(key)?.completed === true) {
            filteredKeys.push(key);
            filteredEdits.push(autoEdits[i]);
          }
        }
        if (filteredKeys.length !== checkedKeys.length) {
          checkedKeys = filteredKeys;
          autoEdits = filteredEdits;
          afterAutoContent = autoEdits.length
            ? applyTextEdits(afterInsertContent, autoEdits)
            : afterInsertContent;
          nextCompletion = todoCompletionSnapshot(afterAutoContent, date, options);
          for (const key of autoRes.checkedKeys) {
            if (!checkedKeys.includes(key)) nextCompletion.set(key, false);
          }
        }
      }
      if (nextPending.size) {
        const filteredPending = new Map();
        for (const [key, item] of nextPending) {
          const stRec = stabilizedMap.get(key);
          if (stRec && stRec.completed && stRec.task.status === " ") {
            filteredPending.set(key, { dueAt: item.dueAt, signature: stRec.signature });
            nextCompletion.set(key, false);
          } else {
            nextCompletion.set(key, false);
          }
        }
        nextPending = filteredPending;
      }
    }
  }

  let stage2Edits = [...autoEdits];
  let cleanupEdits = [];
  let cleanedPlanSlots = [];
  let finalContent = afterAutoContent;

  if (checkedKeys.length) {
    const afterInsertPlanSnap = planSnapshot(afterInsertContent, date, options);
    const cleanupBaseSnap = mergePlanSnapshots(beforePlanSnap, afterInsertPlanSnap);
    const cleanup = reconcilePlans(afterAutoContent, date, cleanupBaseSnap, new Set(), {
      ...options,
      cleanupOnly: true,
    });
    if (cleanup.edits.length) {
      cleanupEdits = cleanup.edits;
      stage2Edits = [...autoEdits, ...cleanup.edits];
      finalContent = cleanup.content;
      cleanedPlanSlots = diffRemovedPlanSlots(cleanupBaseSnap, cleanup.next);
      nextCompletion = todoCompletionSnapshot(finalContent, date, options);
      for (const key of nextPending.keys()) {
        nextCompletion.set(key, false);
      }
    }
  }

  const edits = stage2Edits.length
    ? composeStageEdits(beforeContent, insertEdits, stage2Edits)
    : insertEdits;

  let cursorLine = options.cursorLine;
  let cursorCh = options.cursorCh;
  if (typeof cursorLine === "number" && typeof cursorCh === "number") {
    const finalLines = finalContent.split(/\r?\n/);
    if (cursorLine >= 0 && cursorLine < finalLines.length) {
      cursorCh = Math.min(cursorCh, finalLines[cursorLine].length);
    }
  }

  return {
    edits,
    autoEdits,
    cleanupEdits,
    checkedKeys,
    cleanedPlanSlots,
    nextCompletion,
    nextPending,
    pendingKeys: new Set(nextPending.keys()),
    cursorLine,
    cursorCh,
  };
}

function reconcilePlansWithAutoComplete(
  content,
  date,
  previousPlans = new Map(),
  previousCompletion = null,
  busy = new Set(),
  options = {}
) {
  const prevPending = clonePendingMap(options.pendingMap);
  // Step 1: Stabilize timeline plan placeholders first so transient bare-timestamp
  // pairings never mis-check an unrelated later task.
  const calc1 = reconcilePlans(content, date, previousPlans, busy, options);
  if (calc1.deferred) {
    return {
      edits: calc1.edits,
      nextPlans: calc1.next,
      nextCompletion: previousCompletion instanceof Map ? new Map(previousCompletion) : previousCompletion,
      nextPending: prevPending,
      pendingKeys: new Set(prevPending.keys()),
      checkedKeys: [],
      invalid: calc1.invalid,
      deferred: true,
      content: calc1.content,
    };
  }

  const baseLines = content.split(/\r?\n/);
  const { origToMid } = buildEditLineMapping(baseLines.length, calc1.edits);
  const busyAfterCalc1 = new Set();
  for (const line of busy) {
    const mapped = origToMid[line];
    if (typeof mapped === "number" && mapped >= 0) busyAfterCalc1.add(mapped);
  }

  // Step 2: Run auto-complete once on the stabilized timeline against the original baseline.
  const auto = reconcileTodoAutoComplete(
    calc1.content,
    date,
    previousCompletion,
    busyAfterCalc1,
    { ...options, pendingMap: prevPending }
  );
  let deferred = Boolean(auto.deferred);
  let stage2Edits = [...auto.edits];
  let finalContent = auto.content;
  let nextPlans = calc1.next;
  let nextCompletion = auto.next;
  const nextPending = auto.nextPending;

  // Step 3: Clean up placeholders that became obsolete because Step 2 checked their task.
  // Merge `calc1.next` with `planSnapshot(calc1.content)` so newly unpaired slots on a busy
  // hour line are also tracked for deferred cleanup retry.
  if (auto.edits.length) {
    const cleanupPrev = mergePlanSnapshots(calc1.next, planSnapshot(calc1.content, date, options));
    const cleanup = reconcilePlans(auto.content, date, cleanupPrev, busyAfterCalc1, {
      ...options,
      cleanupOnly: true,
    });
    deferred ||= Boolean(cleanup.deferred);
    nextPlans = cleanup.next;
    if (cleanup.edits.length) {
      stage2Edits = [...auto.edits, ...cleanup.edits];
      finalContent = cleanup.content;
      nextCompletion = todoCompletionSnapshot(finalContent, date, options);
      for (const deferredKey of auto.deferredKeys) {
        nextCompletion.set(deferredKey, false);
      }
      for (const pendingKey of auto.pendingKeys) {
        nextCompletion.set(pendingKey, false);
      }
    }
  }

  const combinedEdits = stage2Edits.length
    ? composeStageEdits(content, calc1.edits, stage2Edits)
    : calc1.edits;

  return {
    edits: combinedEdits,
    nextPlans,
    nextCompletion,
    nextPending,
    pendingKeys: auto.pendingKeys,
    checkedKeys: auto.checkedKeys,
    invalid: calc1.invalid,
    deferred,
    content: finalContent,
  };
}

function collectTodayTodoReminders(content, date, options = {}) {
  const todayIndex = dateKeyToDayIndex(date);
  if (todayIndex == null) return { date: String(date || ""), items: [] };
  const { section, tasks } = readDiaryTodos(content, date);
  if (!section.found) return { date, items: [] };

  const candidates = [];
  const checkedSlots = [];
  const checkedUnplanned = [];
  const unmarkedTitleCounts = new Map();

  for (const task of tasks) {
    if (task.inactive) continue;
    if (task.targetDate && task.targetDate !== date) continue;
    const plans = task.plans && task.plans.length ? task.plans : (task.plan ? [task.plan] : []);
    if (!plans.length) {
      if (task.status === "x" || task.status === " ") {
        const linkMarker = extractBareTaskMarker(task);
        if (!linkMarker) {
          unmarkedTitleCounts.set(task.title, (unmarkedTitleCounts.get(task.title) || 0) + 1);
        }
        if (task.status === "x") checkedUnplanned.push({ title: task.title, linkMarker });
      }
      continue;
    }

    if (task.status === "x") {
      for (const seg of plans) {
        const hasStart = seg.start != null;
        const hasEnd = seg.end != null;
        if (!hasStart && !hasEnd) continue;
        checkedSlots.push({
          title: task.title,
          linkMarker: seg.linkMarker || null,
          mode: hasStart ? "start" : "end",
          targetMin: hasStart ? seg.start : seg.end,
        });
      }
      continue;
    }

    if (task.status !== " ") continue;
    for (let segIndex = 0; segIndex < plans.length; segIndex++) {
      const seg = plans[segIndex];
      const hasStart = seg.start != null;
      const hasEnd = seg.end != null;
      if (!hasStart && !hasEnd) continue;
      if (!seg.linkMarker) {
        unmarkedTitleCounts.set(task.title, (unmarkedTitleCounts.get(task.title) || 0) + 1);
      }
      if (!task.reminder) continue;
      const mode = hasStart ? "start" : "end";
      const targetMin = hasStart ? seg.start : seg.end;
      const leadMinutes = task.reminder.leadMinutes;
      const triggerMin = Math.max(0, targetMin - leadMinutes);
      candidates.push({
        taskLineNumber: task.lineNumber,
        segIndex,
        title: task.title,
        linkMarker: seg.linkMarker || null,
        displayTitle: seg.linkMarker ? task.title + seg.linkMarker : task.title,
        mode,
        targetMin,
        targetTime: formatHHmm(targetMin),
        leadMinutes,
        triggerMin,
        triggerTime: formatHHmm(triggerMin),
        completed: false,
      });
    }
  }
  if (!candidates.length) return { date, items: [] };

  const dayFiles = [];
  if (
    typeof options.prevContent === "string" &&
    options.prevDate &&
    dateKeyToDayIndex(options.prevDate) === todayIndex - 1
  ) {
    dayFiles.push({ date: options.prevDate, content: options.prevContent, path: options.prevPath || "" });
  }
  dayFiles.push({ date, content, path: options.path || "" });

  const parsedDays = parseMultiDayLogs(dayFiles);
  const todayDay = parsedDays.find((d) => d.date === date);
  const todayBaseAbs = todayIndex * 1440;
  const events = todayDay?.events || [];
  const openAtDayEnd = todayDay?.openAtDayEnd || null;

  // Use parseMultiDayLogs authoritative resolved events & openAtDayEnd only (prevents double-consuming prev-day opens)
  const usableEvents = taskEventPool(events, date, todayBaseAbs);

  let openConsumed = false;
  const openPlanStartAbs =
    openAtDayEnd && openAtDayEnd.date === date
      ? (openAtDayEnd.linkedPlanStartAbs != null
          ? openAtDayEnd.linkedPlanStartAbs
          : openAtDayEnd.planStartMin != null
          ? todayBaseAbs + openAtDayEnd.hour * 60 + openAtDayEnd.planStartMin
          : null)
      : null;
  const openIsUsableToday = Boolean(
    openAtDayEnd &&
    openAtDayEnd.date === date &&
    (openPlanStartAbs == null || openPlanStartAbs >= todayBaseAbs)
  );

  const matchExactPlanSlot = (slot) => {
    const targetAbs = todayBaseAbs + slot.targetMin;
    const exactEv = usableEvents.find((entry) => {
      if (entry.consumed) return false;
      const ev = entry.ev;
      if (ev.title !== slot.title) return false;
      if (slot.linkMarker ? ev.linkMarker !== slot.linkMarker : Boolean(ev.linkMarker)) return false;
      return slot.mode === "start" ? entry.startPlanAbs === targetAbs : entry.endPlanAbs === targetAbs;
    });
    if (exactEv) {
      exactEv.consumed = true;
      return true;
    }
    if (slot.mode === "start" && openIsUsableToday && !openConsumed && openAtDayEnd.title === slot.title) {
      const markerMatch = slot.linkMarker
        ? openAtDayEnd.linkMarker === slot.linkMarker
        : !openAtDayEnd.linkMarker;
      if (markerMatch && openPlanStartAbs === targetAbs) {
        openConsumed = true;
        return true;
      }
    }
    return false;
  };

  const matchFallbackSlot = (slot, allowCrossHour) => {
    const targetAbs = todayBaseAbs + slot.targetMin;
    const targetHour = Math.floor(slot.targetMin / 60);

    const hasConflictingExplicitPlan = (entry) => {
      if (slot.mode === "start") {
        return entry.startPlanAbs != null && entry.startPlanAbs !== targetAbs;
      }
      return entry.endPlanAbs != null && entry.endPlanAbs !== targetAbs;
    };

    const pickEvent = (requireSameHour) =>
      usableEvents.find((entry) => {
        if (entry.consumed) return false;
        const ev = entry.ev;
        if (ev.title !== slot.title) return false;
        if (hasConflictingExplicitPlan(entry)) return false;
        if (!ev.hasReliableStart && entry.startPlanAbs == null && entry.endPlanAbs == null) {
          if (Math.floor(ev.endMinOfDay / 60) !== targetHour) return false;
        }
        if (slot.linkMarker) return ev.linkMarker === slot.linkMarker;
        if (ev.linkMarker) return false;
        if (!requireSameHour) return true;
        return slot.mode === "start"
          ? Math.floor(ev.startMinOfDay / 60) === targetHour
          : Math.floor(ev.endMinOfDay / 60) === targetHour;
      });

    const matchedEv = slot.linkMarker
      ? pickEvent(false)
      : (pickEvent(true) || (allowCrossHour ? pickEvent(false) : null));
    if (matchedEv) {
      matchedEv.consumed = true;
      return true;
    }

    if (slot.mode === "start" && openIsUsableToday && !openConsumed && openAtDayEnd.title === slot.title) {
      if (openPlanStartAbs != null && openPlanStartAbs !== targetAbs) return false;
      const markerMatch = slot.linkMarker
        ? openAtDayEnd.linkMarker === slot.linkMarker
        : !openAtDayEnd.linkMarker;
      if (!markerMatch) return false;
      const openHour = Math.floor((openAtDayEnd.startAbs - todayBaseAbs) / 60);
      if (slot.linkMarker || openHour === targetHour || allowCrossHour) {
        openConsumed = true;
        return true;
      }
    }
    return false;
  };

  // Pass 1: Reserve exact claimed plan timestamps for checked [x] tasks first, then open candidates
  const remainingChecked = [];
  for (const slot of checkedSlots) {
    if (!matchExactPlanSlot(slot)) remainingChecked.push(slot);
  }
  for (const cand of candidates) {
    if (matchExactPlanSlot(cand)) cand.completed = true;
  }

  // Pass 2: Reserve fallback records belonging to checked [x] tasks so they never cancel later open reminders
  for (const slot of remainingChecked) {
    matchFallbackSlot(slot, false);
  }

  // A checked task without a plan still owns one closed occurrence.
  // Pending unplanned tasks also make a cross-hour guess ambiguous.
  for (const slot of checkedUnplanned) {
    consumeUnplannedEvent(usableEvents, slot.title, slot.linkMarker);
  }

  // Pass 3: Fallback match remaining open reminder candidates (cross-hour allowed only for unique unmarked title)
  for (const cand of candidates) {
    if (cand.completed) continue;
    const isUniqueUnmarked = !cand.linkMarker && (unmarkedTitleCounts.get(cand.title) || 0) === 1;
    if (matchFallbackSlot(cand, isUniqueUnmarked)) cand.completed = true;
  }

  const active = [];
  const dupCounts = new Map();
  for (const cand of candidates) {
    if (cand.completed) continue;
    const baseKey = `${date}|${cand.mode}|${cand.targetTime}|${cand.triggerTime}|${cand.displayTitle}`;
    const seq = (dupCounts.get(baseKey) || 0) + 1;
    dupCounts.set(baseKey, seq);
    active.push({
      id: seq === 1 ? baseKey : `${baseKey}#${seq}`,
      date,
      title: cand.title,
      displayTitle: cand.displayTitle,
      linkMarker: cand.linkMarker,
      mode: cand.mode,
      targetMin: cand.targetMin,
      targetTime: cand.targetTime,
      leadMinutes: cand.leadMinutes,
      triggerMin: cand.triggerMin,
      triggerTime: cand.triggerTime,
    });
  }

  active.sort(
    (a, b) =>
      a.triggerMin - b.triggerMin ||
      a.targetMin - b.targetMin ||
      a.id.localeCompare(b.id)
  );
  return { date, items: active };
}

function formatTodoReminderDigest(items) {
  return (items || [])
    .map((it) => `${it.id}@${it.leadMinutes}`)
    .join("\n");
}

function sortTimelineHourLines(content, date, options = {}) {
  const fm = extractFrontmatter(content);
  const section = findTimelineSection(fm.lines, fm.unclosed ? fm.lines.length - 1 : fm.endLine);
  if (!section.found) return { edits: [], content, changedHours: [] };
  const pairOptions = {
    date,
    prior: options.prior,
    prevContent: options.prevContent,
    prevDate: options.prevDate,
  };
  const rows = extractHourLines(fm.lines, section);
  const { sorted } = planHourLayout(rows, pairOptions);
  const edits = [];
  const changedHours = [];
  for (const row of rows) {
    const rebuilt = sorted.get(row.lineNumber);
    if (rebuilt == null || rebuilt === row.text) continue;
    edits.push(lineEdit(row.lineNumber, row.text, rebuilt));
    changedHours.push(row.hour);
  }
  changedHours.sort((a, b) => a - b);
  return { edits, content: edits.length ? applyTextEdits(content, edits) : content, changedHours };
}

module.exports = {
  stripTrailingReminder, splitTaskPlan, parseTaskLine, readDiaryTodos, targetCountdown, parseMonthIndex,
  closePendingTasks, buildTodayTaskLines, addMonthTasks, planSnapshot, reconcilePlans,
  sortActualTokens, sortTimelineHourLines,
  todoCompletionSnapshot, reconcilePendingWithDocument, reconcileTodoAutoComplete, reconcileAutoCompleteAfterEdits,
  reconcilePlansWithAutoComplete,
  collectTodayTodoReminders, formatTodoReminderDigest,
};

  },
  "./core/stats.js": function(module, exports, __localRequire) {
"use strict";

const {
  formatDuration,
  formatHHmm,
  dateKeyToDayIndex,
  extractMainTitle,
  extractSubTitle,
} = __localRequire("./core/parser.js");

const DEFAULT_CATEGORIES = [
  {
    id: "core",
    name: "工作学习",
    color: "#3B82B8",
    keywords: [],
  },
  {
    id: "life",
    name: "生活起居",
    color: "#86BC60",
    keywords: [],
  },
  {
    id: "sleep",
    name: "睡眠",
    color: "#5C6B9E",
    keywords: [],
  },
  {
    id: "browse",
    name: "休闲娱乐",
    color: "#C4639A",
    keywords: [],
  },
  {
    id: "chores",
    name: "日常杂务",
    color: "#786E65",
    keywords: [],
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

const LEGACY_INLINE_CATEGORY_ALIASES = {
  户外活动: "outdoor",
  运动锻炼: "outdoor",
  workout: "outdoor",
};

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

const UNCLASSIFIED_META = {
  id: "unclassified",
  name: "待归类",
  color: "#CBD5E1",
};

/**
 * Single source of truth for event classification (used by both stats & CM6 bold decoration).
 * Policy: one-click classification permanently adds the title into the category dictionary.
 */
function classifyEventTitle(title, inlineCategory, categories, isSleepInBed) {
  const cats = Array.isArray(categories) && categories.length ? categories : DEFAULT_CATEGORIES;
  const cleanTitle = extractMainTitle(title);

  // 1. Explicit inline tag `#分类`
  if (inlineCategory) {
    const byName = cats.find(
      (c) => c.name === inlineCategory || c.id === inlineCategory
    );
    if (byName) return { ...byName, classified: true, source: "inline" };
    if (Object.hasOwn(LEGACY_INLINE_CATEGORY_ALIASES, inlineCategory)) {
      const aliasId = LEGACY_INLINE_CATEGORY_ALIASES[inlineCategory];
      const byAlias = cats.find((c) => c.id === aliasId || c.name === "运动户外");
      if (byAlias) return { ...byAlias, classified: true, source: "inline" };
    }
  }

  // 2. Fixed dictionary exact match (no substring matching so compound titles like `起床喝药` stay unclassified)
  for (const c of cats) {
    if ((c.keywords || []).some((kw) => kw === cleanTitle)) {
      return { ...c, classified: true, source: "dictionary" };
    }
  }

  // 3. Nocturnal in-bed sleep fallback
  if (isSleepInBed) {
    const sleepCat = cats.find((c) => c.id === "sleep");
    if (sleepCat) return { ...sleepCat, classified: true, source: "sleep-rule" };
  }

  return { ...UNCLASSIFIED_META, classified: false, source: "unclassified" };
}

function findExactKeywordCategoryId(categories, title) {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return null;
  for (const c of categories || DEFAULT_CATEGORIES) {
    if ((c.keywords || []).some((kw) => kw === cleanTitle)) {
      return c.id;
    }
  }
  return null;
}

function addKeywordPermanently(categories, categoryId, title) {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return categories;
  return (categories || DEFAULT_CATEGORIES).map((c) => {
    const filtered = (c.keywords || []).filter((kw) => kw !== cleanTitle);
    if (c.id === categoryId) {
      return { ...c, keywords: [...filtered, cleanTitle] };
    }
    return { ...c, keywords: filtered };
  });
}

function removeKeywordPermanently(categories, title) {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return categories;
  return (categories || DEFAULT_CATEGORIES).map((c) => ({
    ...c,
    keywords: (c.keywords || []).filter((kw) => kw !== cleanTitle),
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
    for (const ev of day.events) {
      const effectiveMin = ev.effectiveDurationMin ?? ev.durationMin;
      const bucket = catMap.get(ev.categoryId) || catMap.get(UNCLASSIFIED_META.id);
      bucket.minutes += effectiveMin;
      if (effectiveMin > 0 || !ev.isCompanion) {
        bucket.count += 1;
      }

      if (effectiveMin > 0) {
        dayCatMins[bucket.id] = (dayCatMins[bucket.id] || 0) + effectiveMin;
        dayTotal += effectiveMin;
        totalMinutes += effectiveMin;
        if (bucket.id !== "sleep") {
          activeMinutes += effectiveMin;
        }
      }

      const mainTitle = extractMainTitle(ev.title);
      const subTitle = extractSubTitle(ev.title);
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
      prevEv.count += 1;
      const prevSub = prevEv.subMap.get(subTitle) || { minutes: 0, count: 0 };
      prevSub.minutes += ev.durationMin;
      prevSub.count += 1;
      prevEv.subMap.set(subTitle, prevSub);
      byEventCat.set(evKey, prevEv);

      if (!ev.classified) {
        const curU = unclassifiedByTitle.get(mainTitle) || {
          title: mainTitle,
          totalMinutes: 0,
          count: 0,
          latestDate: day.date,
        };
        curU.totalMinutes += ev.durationMin;
        curU.count += 1;
        curU.latestDate = day.date;
        unclassifiedByTitle.set(mainTitle, curU);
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
      const mainTitle = extractMainTitle(segment.title);
      const subTitle = extractSubTitle(segment.title);
      let mainEntry = mainMap.get(mainTitle);
      if (!mainEntry) {
        mainEntry = { title: mainTitle, minutes: 0, count: 0, subMap: new Map() };
        mainMap.set(mainTitle, mainEntry);
      }
      mainEntry.minutes += dur;
      mainEntry.count += 1;
      const prevSub = mainEntry.subMap.get(subTitle) || { minutes: 0, count: 0 };
      prevSub.minutes += dur;
      prevSub.count += 1;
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

  },
  "./core/search.js": function(module, exports, __localRequire) {
"use strict";

const {
  dateKeyToDayIndex,
  dayIndexToDateKey,
  formatDateKey,
  formatEventDisplayTitle,
} = __localRequire("./core/parser.js");
const { buildCoverageDonut } = __localRequire("./core/stats.js");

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
    for (const ev of matchedEvents) {
      const dur = ev.durationMin || 0;
      const eff =
        typeof ev.effectiveDurationMin === "number"
          ? ev.effectiveDurationMin
          : ev.isCompanion
            ? 0
            : dur;
      const comp = Math.max(0, dur - eff);
      dayMatchedEventMinutes += dur;
      dayMatchedEffectiveMinutes += eff;
      dayMatchedCompanionMinutes += comp;
    }
    if (matchedEvents.length > 0) {
      matchedEventDayCount += 1;
      totalMatchedEventCount += matchedEvents.length;
      totalMatchedEventMinutes += dayMatchedEventMinutes;
      totalMatchedEffectiveMinutes += dayMatchedEffectiveMinutes;
      totalMatchedCompanionMinutes += dayMatchedCompanionMinutes;
      for (const ev of matchedEvents) {
        if ((ev.durationMin || 0) > maxSingleEventMinutes) {
          maxSingleEventMinutes = ev.durationMin || 0;
        }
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
      bucket.count += matchedEvents.length;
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

  },
  "./core/svg.js": function(module, exports, __localRequire) {
"use strict";

const { formatHHmm, formatDuration, formatEventDisplayTitle } = __localRequire("./core/parser.js");

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const DAY_TIMELINE_LAYOUT = {
  width: 360, height: 144, padL: 12, trackW: 336, barH: 26, midY: 69,
  rows: [
    { startMin: 0, endMin: 720, barY: 20, ticks: [0, 2, 4, 6, 8, 10, 12] },
    { startMin: 720, endMin: 1440, barY: 92, ticks: [12, 14, 16, 18, 20, 22, 24] },
  ],
};

function timelineSegments(day) {
  return (Array.isArray(day.dayBarSegments) ? day.dayBarSegments : day.events || [])
    .filter((ev) => ev.durationMin > 0);
}

function timelineLabel(minute) {
  return minute === 1440 ? "24:00" : formatHHmm(minute);
}

function resolveDayTimelinePointer(day, svgX, svgY, options = {}) {
  const { rows, padL, trackW, barH, height, midY } = DAY_TIMELINE_LAYOUT;
  const locked = options.lockedRowIndex;
  let rowIndex = svgY < midY ? 0 : 1;
  if (locked === 0 || locked === 1) {
    const other = rows[1 - locked];
    rowIndex = svgY >= other.barY - 2 && svgY <= other.barY + barH + 2 ? 1 - locked : locked;
  }
  const row = rows[rowIndex];
  svgX = Math.max(padL, Math.min(padL + trackW, svgX));
  const raw = row.startMin + (svgX - padL) / trackW * (row.endMin - row.startMin);
  // Remove floating point noise at exact keyboard minute boundaries.
  const exactMin = Math.abs(raw - Math.round(raw)) < 1e-9 ? Math.round(raw) : raw;
  const minute = Math.floor(exactMin);
  let segment = null, segmentIndex = -1, bestRank = 0;
  let startMin = 0, endMin = 1440;
  timelineSegments(day).forEach((ev, index) => {
    const start = ev.startMinOfDay, end = ev.endMinOfDay;
    if (!(end > start)) return;
    if (end <= exactMin) startMin = Math.max(startMin, end);
    if (start >= exactMin) endMin = Math.min(endMin, start);
    const s = Math.max(start, row.startMin), e = Math.min(end, row.endMin);
    if (s >= e || exactMin < s || exactMin > e) return;
    const rank = exactMin === e ? 1 : 2;
    if (rank > bestRank || (rank === bestRank && ev.durationMin <= segment.durationMin)) {
      segment = ev;
      segmentIndex = index;
      bestRank = rank;
    }
  });
  const gap = segment ? null : {
    startMin, endMin, startLabel: timelineLabel(startMin), endLabel: timelineLabel(endMin),
    durationMin: endMin - startMin,
  };
  const connectY = rowIndex === 0 ? 0 : height;
  const y1 = Math.min(midY, connectY);
  const y2 = Math.max(midY, connectY);
  return { rowIndex, svgX, y1, y2, headY: midY, connectY,
    exactMin, minute, timeLabel: timelineLabel(minute), segmentIndex, segment, gap };
}

function renderDayTimelineSvg(day) {
  const { width, height, padL, trackW, barH, rows } = DAY_TIMELINE_LAYOUT;
  const segments = timelineSegments(day);
  const rowParts = rows.map((row) => {
    const span = row.endMin - row.startMin;
    const tickParts = row.ticks.map((h) => {
      const ratio = (h * 60 - row.startMin) / span;
      const x = padL + ratio * trackW;
      const anchor = ratio <= 0 ? "start" : ratio >= 1 ? "end" : "middle";
      return (
        `<line x1="${x.toFixed(1)}" y1="${row.barY - 3}" x2="${x.toFixed(1)}" y2="${row.barY + barH + 3}" stroke="currentColor" stroke-opacity="0.14" stroke-width="1"/>` +
        `<text x="${x.toFixed(1)}" y="${row.barY + barH + 16}" text-anchor="${anchor}" fill="currentColor" fill-opacity="0.62" font-size="10.5" font-family="var(--font-monospace, monospace)">${String(h).padStart(2, "0")}</text>`
      );
    });

    const blockParts = segments.map((ev, index) => {
        const s = Math.max(row.startMin, Math.min(row.endMin, ev.startMinOfDay));
        const e = Math.max(s, Math.min(row.endMin, ev.endMinOfDay));
        if (e <= s) return "";
        const x = padL + ((s - row.startMin) / span) * trackW;
        const rawW = ((e - s) / span) * trackW;
        const maxAllowW = Math.max(0, padL + trackW - x);
        const w = Math.min(maxAllowW, rawW);
        if (w <= 0) return "";
        const tip = `${formatEventDisplayTitle(ev)} (${ev.startLabel} - ${ev.endLabel}, ${formatDuration(ev.durationMin)}, ${ev.categoryName})`;
        return (
          `<g>` +
          `<rect x="${x.toFixed(2)}" y="${row.barY}" width="${w.toFixed(2)}" height="${barH}" rx="0" fill="${escapeXml(ev.categoryColor)}" fill-opacity="0.96" class="tj-timeline-seg" data-seg-index="${index}">` +
          `<title>${escapeXml(tip)}</title>` +
          `</rect></g>`
        );
      });

    return (
      `<rect x="${padL}" y="${row.barY}" width="${trackW}" height="${barH}" rx="0" fill="currentColor" fill-opacity="0.06"/>` +
      tickParts.join("") +
      blockParts.join("")
    );
  });

  return (
    `<svg class="tj-svg-daybar" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="24小时时间轴">` +
    rowParts.join("") +
    `<g class="tj-timeline-pointer" aria-hidden="true" hidden>` +
    `<line class="tj-pointer-outline"/><line class="tj-pointer-core"/><circle r="2.6"/></g>` +
    `</svg>`
  );
}

/**
 * Renders a category donut chart in pure SVG.
 */
function renderDonutSvg(categorySummary, centerLabel, centerValue) {
  const size = 168;
  const cx = size / 2;
  const cy = size / 2;
  const r = 60;
  const strokeW = 22;
  const outerR = r + strokeW / 2;
  const innerR = r - strokeW / 2;

  const nonZero = (categorySummary || []).filter((c) => c.minutes > 0);
  const total = nonZero.reduce((s, c) => s + c.minutes, 0);

  const pt = (rad, radius) =>
    `${(cx + radius * Math.cos(rad)).toFixed(3)} ${(cy + radius * Math.sin(rad)).toFixed(3)}`;

  let arcs = [];
  if (nonZero.length === 1) {
    const c = nonZero[0];
    arcs = [
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${escapeXml(c.color)}" stroke-width="${strokeW}">` +
        `<title>${escapeXml(c.name)}: ${formatDuration(c.minutes)} (${c.percent}%)</title>` +
        `</circle>`,
    ];
  } else if (nonZero.length > 1 && total > 0) {
    let angle = -Math.PI / 2;
    arcs = nonZero.map((c) => {
      const sweep = (c.minutes / total) * Math.PI * 2;
      const a0 = angle;
      const a1 = angle + sweep;
      angle = a1;
      let d;
      if (sweep > Math.PI) {
        const aMid = a0 + sweep / 2;
        d =
          `M ${pt(a0, outerR)} ` +
          `A ${outerR} ${outerR} 0 0 1 ${pt(aMid, outerR)} ` +
          `A ${outerR} ${outerR} 0 0 1 ${pt(a1, outerR)} ` +
          `L ${pt(a1, innerR)} ` +
          `A ${innerR} ${innerR} 0 0 0 ${pt(aMid, innerR)} ` +
          `A ${innerR} ${innerR} 0 0 0 ${pt(a0, innerR)} Z`;
      } else {
        d =
          `M ${pt(a0, outerR)} ` +
          `A ${outerR} ${outerR} 0 0 1 ${pt(a1, outerR)} ` +
          `L ${pt(a1, innerR)} ` +
          `A ${innerR} ${innerR} 0 0 0 ${pt(a0, innerR)} Z`;
      }
      return (
        `<path d="${d}" fill="${escapeXml(c.color)}">` +
        `<title>${escapeXml(c.name)}: ${formatDuration(c.minutes)} (${c.percent}%)</title>` +
        `</path>`
      );
    });
  }

  return (
    `<svg class="tj-svg-donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="分类占比图">` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="currentColor" stroke-opacity="0.08" stroke-width="${strokeW}"/>` +
    arcs.join("") +
    `<text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="currentColor" fill-opacity="0.62" font-size="11">${escapeXml(centerLabel)}</text>` +
    `<text x="${cx}" y="${cy + 15}" text-anchor="middle" fill="currentColor" font-size="15" font-weight="600" font-family="var(--font-monospace, monospace)">${escapeXml(centerValue)}</text>` +
    `</svg>`
  );
}

/**
 * B5: Renders a multi-day stacked bar chart in pure SVG with even-hour upper scale
 * so 0 / 50% / 100% grid ticks are always exact integer hours.
 */
function renderStackedBarsSvg(dailySeries, categories) {
  const width = 520;
  const height = 160;
  const padL = 32;
  const padR = 12;
  const padT = 14;
  const padB = 28;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;

  const days = dailySeries || [];
  if (!days.length) {
    return `<svg viewBox="0 0 ${width} ${height}" width="100%"></svg>`;
  }

  const maxMin = Math.max(60, ...days.map((d) => d.totalMinutes || 0));
  // Align top scale to even integer hours so midpoint is always exact integer hours (B5)
  const topHours = Math.max(2, Math.ceil(maxMin / 120) * 2);
  const scaleMax = topHours * 60;

  const catList = [
    ...(categories || []),
    { id: "unclassified", name: "待归类", color: "#94A3B8" },
  ];

  const grids = [0, 0.5, 1].map((ratio) => {
    const y = padT + chartH * (1 - ratio);
    const hrs = Math.round(topHours * ratio);
    return (
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.1" stroke-width="1"/>` +
      `<text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.55" font-size="9" font-family="var(--font-monospace, monospace)">${hrs}h</text>`
    );
  });

  const colW = chartW / days.length;
  const barW = Math.min(34, Math.max(12, colW * 0.52));

  const cols = days.map((day, idx) => {
    const x = padL + idx * colW + (colW - barW) / 2;
    let curY = padT + chartH;
    const rects = [];
    for (const c of catList) {
      const m = (day.byCategory && day.byCategory[c.id]) || 0;
      if (m <= 0) continue;
      const h = (m / scaleMax) * chartH;
      curY -= h;
      rects.push(
        `<rect x="${x.toFixed(1)}" y="${curY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" fill="${escapeXml(c.color)}" fill-opacity="0.96">` +
          `<title>${escapeXml(day.date)} · ${escapeXml(c.name)}: ${formatDuration(m)}</title>` +
          `</rect>`
      );
    }
    const label = day.weekday ? day.weekday.replace(/^星期/, "周") : day.date.slice(5);
    return (
      rects.join("") +
      `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="currentColor" fill-opacity="0.72" font-size="10">${escapeXml(label)}</text>`
    );
  });

  return (
    `<svg class="tj-svg-bars" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="每日时间堆叠图">` +
    grids.join("") +
    cols.join("") +
    `</svg>`
  );
}

const WEEKLY_SLEEP_LAYOUT = {
  width: 400,
  height: 196,
  padL: 32,
  padR: 42,
  padT: 24,
  padB: 26,
  gridSteps: 4,
};

function normalizeSleepClockPoints(day) {
  const bedRaw = Number.isFinite(day?.bedTimeMin)
    ? ((day.bedTimeMin % 1440) + 1440) % 1440
    : null;
  const wakeRaw = Number.isFinite(day?.wakeTimeMin)
    ? ((day.wakeTimeMin % 1440) + 1440) % 1440
    : null;
  const bedNorm = bedRaw == null ? null : bedRaw < 12 * 60 ? bedRaw + 1440 : bedRaw;
  let wakeNorm = wakeRaw == null ? null : wakeRaw < 18 * 60 ? wakeRaw + 1440 : wakeRaw;
  if (bedNorm != null && wakeNorm != null && wakeNorm < bedNorm) {
    wakeNorm += 1440;
  }
  return { bedNorm, wakeNorm };
}

function computeWeeklySleepScale(days) {
  const list = Array.isArray(days) ? days : [];
  const { width, height, padL, padR, padT, padB, gridSteps } = WEEKLY_SLEEP_LAYOUT;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;

  const durations = [];
  const clocks = [];
  const points = list.map((day, index) => {
    const inBedMin =
      Number.isFinite(day?.inBedSleepMin) && day.inBedSleepMin > 0 ? day.inBedSleepMin : null;
    const actualMin =
      Number.isFinite(day?.wearableSleepMin) && day.wearableSleepMin > 0
        ? day.wearableSleepMin
        : null;
    if (inBedMin != null) durations.push(inBedMin);
    if (actualMin != null) durations.push(actualMin);
    const { bedNorm, wakeNorm } = normalizeSleepClockPoints(day);
    if (bedNorm != null) clocks.push(bedNorm);
    if (wakeNorm != null) clocks.push(wakeNorm);
    return { index, day, inBedMin, actualMin, bedNorm, wakeNorm };
  });

  // Left axis (duration in hours): multiple of gridSteps (4) with headroom so ticks are exact integer hours
  let durTopHours = 8;
  if (durations.length > 0) {
    const maxDurHours = Math.max(...durations) / 60;
    durTopHours = Math.max(4, Math.ceil((maxDurHours + 0.5) / gridSteps) * gridSteps);
  }
  const durScaleMax = durTopHours * 60;

  // Right axis (clock time, continuous overnight minutes): dynamic range aligned to integer hours & 4 equal intervals
  let clockMinHours = 22;
  let clockMaxHours = 34; // 10:00 next day
  if (clocks.length > 0) {
    const rawMin = Math.min(...clocks);
    const rawMax = Math.max(...clocks);
    let minH = Math.floor((rawMin - 20) / 60);
    let maxH = Math.ceil((rawMax + 20) / 60);
    const spanH = Math.max(1, maxH - minH);
    const targetSpan = Math.max(gridSteps, Math.ceil(spanH / gridSteps) * gridSteps);
    let extra = targetSpan - spanH;
    while (extra > 0) {
      if (extra === 1) {
        if (((minH % 2) + 2) % 2 === 1) minH -= 1;
        else maxH += 1;
        extra -= 1;
      } else {
        minH -= 1;
        maxH += 1;
        extra -= 2;
      }
    }
    clockMinHours = minH;
    clockMaxHours = maxH;
  }
  const clockMinMin = clockMinHours * 60;
  const clockMaxMin = clockMaxHours * 60;
  const clockSpanMin = clockMaxMin - clockMinMin;

  const colW = list.length > 0 ? chartW / list.length : chartW;
  const durationToY = (mins) =>
    padT + chartH * (1 - Math.max(0, Math.min(mins, durScaleMax)) / durScaleMax);
  const clockToY = (normMin) =>
    padT + chartH * (1 - Math.max(0, Math.min(normMin - clockMinMin, clockSpanMin)) / clockSpanMin);

  return {
    ...WEEKLY_SLEEP_LAYOUT,
    chartW,
    chartH,
    colW,
    durTopHours,
    durScaleMax,
    clockMinHours,
    clockMaxHours,
    clockMinMin,
    clockMaxMin,
    hasAnyData: durations.length > 0 || clocks.length > 0,
    points: points.map((pt) => {
      const cx = padL + (pt.index + 0.5) * colW;
      return {
        ...pt,
        cx,
        inBedY: pt.inBedMin != null ? durationToY(pt.inBedMin) : null,
        actualY: pt.actualMin != null ? durationToY(pt.actualMin) : null,
        bedY: pt.bedNorm != null ? clockToY(pt.bedNorm) : null,
        wakeY: pt.wakeNorm != null ? clockToY(pt.wakeNorm) : null,
      };
    }),
  };
}

function resolveWeeklySleepPointer(days, svgX) {
  const list = Array.isArray(days) ? days : [];
  if (!list.length) return null;
  const { padL, padR, width } = WEEKLY_SLEEP_LAYOUT;
  const chartW = width - padL - padR;
  const colW = chartW / list.length;
  const clampedX = Math.max(padL, Math.min(padL + chartW - 0.001, svgX));
  const index = Math.max(0, Math.min(list.length - 1, Math.floor((clampedX - padL) / colW)));
  return {
    index,
    day: list[index],
    cx: padL + (index + 0.5) * colW,
    colLeft: padL + index * colW,
    colWidth: colW,
  };
}

function buildPolylinePaths(coords) {
  const paths = [];
  let run = [];
  const flush = () => {
    if (run.length >= 2) {
      paths.push(
        run
          .map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
          .join(" ")
      );
    }
    run = [];
  };
  for (const pt of coords) {
    if (pt == null) flush();
    else run.push(pt);
  }
  flush();
  return paths;
}

/**
 * Renders the weekly sleep combo chart in pure SVG:
 * - Dual-layer duration bars (outer translucent = in-bed, inner solid = actual/wearable) on Left Y-axis
 * - Two polylines (bedtime circles + wake-time diamonds) on dynamic continuous overnight Right Y-axis
 */
function renderWeeklySleepSvg(days) {
  const list = Array.isArray(days) ? days : [];
  const { width, height, padL, padR, padT, chartW, chartH, colW, gridSteps,
    durTopHours, clockMinHours, clockMaxHours, hasAnyData, points } =
    computeWeeklySleepScale(list);

  if (!list.length) {
    return `<svg class="tj-svg-sleep" viewBox="0 0 ${width} ${height}" width="100%"></svg>`;
  }

  const baseY = padT + chartH;

  // Axis unit headers
  const axisHeaders =
    `<text x="${padL - 5}" y="${(padT - 9).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="9.5">时长</text>` +
    `<text x="${width - padR + 5}" y="${(padT - 9).toFixed(1)}" text-anchor="start" fill="currentColor" fill-opacity="0.58" font-size="9.5">时刻</text>`;

  // Shared horizontal gridlines + left/right ticks
  const grids = [];
  for (let i = 0; i <= gridSteps; i++) {
    const ratio = i / gridSteps;
    const y = padT + chartH * (1 - ratio);
    const durHrs = Math.round(durTopHours * ratio);
    const clockHour = clockMinHours + Math.round((clockMaxHours - clockMinHours) * ratio);
    const clockLabel = formatHHmm((((clockHour % 24) + 24) % 24) * 60);
    const strokeOp = i === 0 ? "0.2" : "0.1";
    grids.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="${strokeOp}" stroke-width="1"/>` +
      `<text x="${padL - 5}" y="${(y + 3.2).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="9.5" font-family="var(--font-monospace, monospace)">${durHrs}h</text>` +
      `<text x="${width - padR + 5}" y="${(y + 3.2).toFixed(1)}" text-anchor="start" fill="currentColor" fill-opacity="0.58" font-size="9.5" font-family="var(--font-monospace, monospace)">${clockLabel}</text>`
    );
  }

  // Hover/tap column highlight backdrops
  const colBgs = points.map((pt) => {
    const colX = padL + pt.index * colW;
    return `<rect class="tj-sleep-col-bg" data-day-index="${pt.index}" x="${(colX + 2).toFixed(1)}" y="${padT}" width="${Math.max(4, colW - 4).toFixed(1)}" height="${chartH}" rx="4"/>`;
  });

  // Dual-layer duration bars
  const outerW = Math.min(26, Math.max(16, colW * 0.54));
  const bars = points.map((pt) => {
    const parts = [];
    if (pt.inBedY != null) {
      const h = Math.max(1.5, baseY - pt.inBedY);
      const x = pt.cx - outerW / 2;
      parts.push(
        `<rect class="tj-sleep-bar-inbed" data-day-index="${pt.index}" x="${x.toFixed(1)}" y="${pt.inBedY.toFixed(1)}" width="${outerW.toFixed(1)}" height="${h.toFixed(1)}" rx="2.5" fill="var(--tj-sleep-inbed, #7D93B2)" fill-opacity="0.24" stroke="var(--tj-sleep-inbed-stroke, #647A99)" stroke-opacity="0.52" stroke-width="1"/>`
      );
    }
    if (pt.actualY != null) {
      const innerW = pt.inBedY != null ? Math.max(10, outerW * 0.6) : Math.min(20, Math.max(12, colW * 0.42));
      const h = Math.max(1.5, baseY - pt.actualY);
      const x = pt.cx - innerW / 2;
      parts.push(
        `<rect class="tj-sleep-bar-actual" data-day-index="${pt.index}" x="${x.toFixed(1)}" y="${pt.actualY.toFixed(1)}" width="${innerW.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="var(--tj-sleep-actual, #5C6B9E)" fill-opacity="0.62"/>`
      );
    }
    return parts.join("");
  });

  // Two polylines (bedtime & wake time), broken cleanly at missing days
  const bedCoords = points.map((pt) => (pt.bedY != null ? { x: pt.cx, y: pt.bedY } : null));
  const wakeCoords = points.map((pt) => (pt.wakeY != null ? { x: pt.cx, y: pt.wakeY } : null));
  const bedPaths = buildPolylinePaths(bedCoords);
  const wakePaths = buildPolylinePaths(wakeCoords);

  const renderLineGroup = (paths, kind, colorVar) =>
    paths
      .map(
        (d) =>
          `<path class="tj-sleep-line-casing" d="${d}" fill="none" stroke="var(--tj-sleep-surface, var(--background-secondary, #ffffff))" stroke-opacity="0.82" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/>` +
          `<path class="tj-sleep-line tj-sleep-line-${kind}" d="${d}" fill="none" stroke="${colorVar}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
      )
      .join("");

  const bedMarkers = points
    .filter((pt) => pt.bedY != null)
    .map(
      (pt) =>
        `<circle class="tj-sleep-dot tj-sleep-dot-bed" data-day-index="${pt.index}" cx="${pt.cx.toFixed(1)}" cy="${pt.bedY.toFixed(1)}" r="3.4" fill="var(--tj-sleep-bed, #C26D3A)" stroke="var(--tj-sleep-surface, var(--background-secondary, #ffffff))" stroke-width="1.5"/>`
    )
    .join("");

  const wakeMarkers = points
    .filter((pt) => pt.wakeY != null)
    .map((pt) => {
      const x = pt.cx;
      const y = pt.wakeY;
      const r = 4.2;
      const d = `M ${x.toFixed(1)} ${(y - r).toFixed(1)} L ${(x + r).toFixed(1)} ${y.toFixed(1)} L ${x.toFixed(1)} ${(y + r).toFixed(1)} L ${(x - r).toFixed(1)} ${y.toFixed(1)} Z`;
      return `<path class="tj-sleep-dot tj-sleep-dot-wake" data-day-index="${pt.index}" d="${d}" fill="var(--tj-sleep-wake, #2F856B)" stroke="var(--tj-sleep-surface, var(--background-secondary, #ffffff))" stroke-width="1.4" stroke-linejoin="round"/>`;
    })
    .join("");

  // X-axis weekday labels
  const xLabels = points
    .map((pt) => {
      const rawWeekday = pt.day?.weekday || "";
      const label = rawWeekday
        ? rawWeekday.replace(/^星期/, "周")
        : String(pt.day?.date || "").slice(5);
      return `<text class="tj-sleep-xlabel" data-day-index="${pt.index}" x="${pt.cx.toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="currentColor" fill-opacity="0.72" font-size="10">${escapeXml(label)}</text>`;
    })
    .join("");

  const emptyHint = hasAnyData
    ? ""
    : `<text x="${(padL + chartW / 2).toFixed(1)}" y="${(padT + chartH / 2 + 4).toFixed(1)}" text-anchor="middle" fill="currentColor" fill-opacity="0.48" font-size="11">本周暂无睡眠记录</text>`;

  return (
    `<svg class="tj-svg-sleep" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="周睡眠入睡醒来与时长统计图">` +
    colBgs.join("") +
    axisHeaders +
    grids.join("") +
    bars.join("") +
    renderLineGroup(bedPaths, "bed", "var(--tj-sleep-bed, #C26D3A)") +
    renderLineGroup(wakePaths, "wake", "var(--tj-sleep-wake, #2F856B)") +
    bedMarkers +
    wakeMarkers +
    xLabels +
    emptyHint +
    `</svg>`
  );
}

module.exports = {
  escapeXml,
  DAY_TIMELINE_LAYOUT,
  WEEKLY_SLEEP_LAYOUT,
  resolveDayTimelinePointer,
  computeWeeklySleepScale,
  resolveWeeklySleepPointer,
  renderDayTimelineSvg,
  renderDonutSvg,
  renderStackedBarsSvg,
  renderWeeklySleepSvg,
};

  },
  "./core/export.js": function(module, exports, __localRequire) {
"use strict";

const { formatDuration, formatHHmm, formatDateKey, formatEventDisplayTitle } = __localRequire("./core/parser.js");
const {
  DEFAULT_CATEGORIES,
  MOOD_COLORS,
  aggregateRange,
  buildCoverageDonut,
  buildMonthTracking,
  countElapsedNaturalDays,
  daysInMonth,
} = __localRequire("./core/stats.js");
const { escapeXml, renderDayTimelineSvg, renderDonutSvg } = __localRequire("./core/svg.js");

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

function buildMonthExportPayload({ month, monthDays, categories, now = new Date(), todayStr }) {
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
  const { coverage, allEvents, sleepTracking, mentalTracking } = payload.monthSummary;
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
  buildMonthExportPayload,
  renderMonthReportHtml,
};

  },
  "./plugin/editor.js": function(module, exports, __localRequire) {
"use strict";

const { ViewPlugin, Decoration, WidgetType } = require("@codemirror/view");
const { editorInfoField } = require("obsidian");
const { RangeSetBuilder, StateEffect } = require("@codemirror/state");
const hasEditorInfoField = Boolean(editorInfoField);
const {
  findTimelineSection,
  extractHourLines,
  resolveTimelinePairs,
  extractMainTitle,
  tokenizeHourLineWithSpans,
  extractFrontmatter,
  formatDateKey,
  RE_BODY_STAMP,
  dateKeyToDayIndex,
  isTimestampProtected,
} = __localRequire("./core/parser.js");
const { parseTaskLine, targetCountdown } = __localRequire("./core/todo.js");
const { classifyEventTitle } = __localRequire("./core/stats.js");

const refreshTimelineDecorationsEffect = StateEffect.define();

const LINE_DECO = Decoration.line({ class: "tj-timeline-line" });
const HOUR_MARK = Decoration.mark({ class: "tj-hour-gutter" });
const RE_MONTH_INDEX_NAME = /^(?:\d{4}-\d{2}-00\s*)?月索引$/;
const RE_MONTH_DAY_LINE = /^(0[1-9]|[12]\d|3[01])(?=$|[\s:：;；])/;
const TOKEN_MARKS = Object.fromEntries([
  "tj-time-actual", "tj-time-plan", "tj-inline-tag", "tj-title-classified", "tj-title-unclassified", "tj-companion-plus",
].map((cls) => [cls, Decoration.mark({ class: cls })]));
const PLAN_MARK = TOKEN_MARKS["tj-time-plan"];
const REMINDER_MARK = Decoration.mark({ class: "tj-task-reminder" });

const BODY_STAMP_MARK = Decoration.mark({ class: "tj-body-stamp" });
const BODY_STAMP_LINE = Decoration.line({ class: "tj-body-stamp-line" });
const CROSSED_LINE = Decoration.line({ class: "tj-task-crossed" });
const CROSSED_MARK = Decoration.mark({ class: "tj-task-crossed-marker" });
const STRUCK_LINE = Decoration.line({ class: "tj-task-struck" });
const STRUCK_TEXT_MARK = Decoration.mark({ class: "tj-task-strike" });
const INACTIVE_TASK_LINE = Decoration.line({ class: "tj-task-inactive" });
const TASK_LABELS = Object.fromEntries(["daily", "interval", "scheduled", "countdown"].map((kind) => {
  const kindClass = kind === "countdown" ? "tj-task-delay" : "tj-task-" + kind;
  const base = "tj-task-label " + kindClass;
  return [kind, {
    single: Decoration.mark({ class: base + " tj-task-label-start tj-task-label-end" }),
    start: Decoration.mark({ class: base + " tj-task-label-start" }),
    mid: Decoration.mark({ class: base }),
    end: Decoration.mark({ class: base + " tj-task-label-end" }),
  }];
}));

class CountdownBadge extends WidgetType {
  constructor(text) {
    super();
    this.text = text;
  }

  eq(other) {
    return this.text === other.text;
  }

  toDOM(view) {
    const badge = view.dom.ownerDocument.createElement("span");
    badge.className = "tj-task-countdown";
    badge.textContent = this.text;
    return badge;
  }
}

function getDocumentLines(doc) {
  const arr = [];
  for (let i = 1; i <= doc.lines; i++) {
    arr.push(doc.line(i).text);
  }
  return arr;
}

function stripYamlInlineComment(raw) {
  const s = String(raw || "");
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && ch === "\\") {
        i += 1;
        continue;
      }
      if (quote === "'" && ch === "'" && s[i + 1] === "'") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(s[i - 1]))) {
      return s.slice(0, i).trimEnd();
    }
  }
  return s;
}

function extractInlineYamlTags(rawValue) {
  const cleaned = stripYamlInlineComment(rawValue).trim();
  if (!cleaned) return [];
  const inner = cleaned.startsWith("[") && cleaned.endsWith("]") ? cleaned.slice(1, -1) : cleaned;
  const tags = [];
  let buf = "";
  let quote = null;
  let wasQuoted = false;
  const flush = () => {
    const item = wasQuoted ? buf : buf.trim();
    if (item) tags.push(item);
    buf = "";
    wasQuoted = false;
  };
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (quote === '"' && ch === "\\" && i + 1 < inner.length) {
        buf += inner[i + 1];
        i += 1;
        continue;
      }
      if (quote === "'" && ch === "'" && inner[i + 1] === "'") {
        buf += "'";
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      buf += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      wasQuoted = true;
      continue;
    }
    if (ch === "," || /\s/.test(ch)) {
      flush();
      continue;
    }
    buf += ch;
  }
  flush();
  return tags;
}

function hasMonthIndexTag(fm) {
  if (!fm || fm.unclosed || fm.endLine <= 0) return false;
  const lines = Array.isArray(fm.lines) ? fm.lines : null;
  if (lines) {
    let inTags = false;
    for (let i = 1; i < fm.endLine; i++) {
      const line = lines[i] || "";
      const headerMatch = /^tags\s*:(.*)$/.exec(line);
      if (headerMatch) {
        const cleanInline = stripYamlInlineComment(headerMatch[1]).trim();
        if (cleanInline) {
          if (extractInlineYamlTags(cleanInline).includes("月索引")) return true;
          inTags = false;
        } else {
          inTags = true;
        }
        continue;
      }
      if (inTags) {
        const cleanLine = stripYamlInlineComment(line);
        if (/^\s*-\s+['"]?月索引['"]?\s*$/.test(cleanLine)) return true;
        if (cleanLine.trim() && !/^\s*-/.test(cleanLine)) inTags = false;
      }
    }
    return false;
  }
  const rawTags = fm.props?.tags ? stripYamlInlineComment(fm.props.tags).trim() : "";
  return Boolean(rawTags && extractInlineYamlTags(rawTags).includes("月索引"));
}

function isMonthIndexDocument(fileOrPath, fm) {
  const raw = typeof fileOrPath === "string" ? fileOrPath : "";
  const base = raw.replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, "");
  if (base && RE_MONTH_INDEX_NAME.test(base)) return true;
  return hasMonthIndexTag(fm);
}

function getPairedPlanTokenSpans(tok) {
  const titleFrom = tok.span.from;
  const titleTo = titleFrom + tok.title.length;
  const mainTitleSpan = { from: titleFrom, to: titleFrom + extractMainTitle(tok.title).length };
  let cursor = titleTo;
  let planSpan = null;
  if (tok.planRaw) {
    planSpan = { from: cursor, to: cursor + tok.planRaw.length };
    cursor += tok.planRaw.length;
  }
  let tagSpan = null;
  if (tok.tagRaw) {
    tagSpan = { from: cursor, to: cursor + tok.tagRaw.length };
  }
  return { mainTitleSpan, planSpan, tagSpan };
}

function timelineTokenSpans(row, categories, crossHourPairs, upPairs) {
  const spans = [];
  const add = (span, cls) => {
    if (span && span.to > span.from) spans.push({ ...span, cls });
  };
  const addPartSpans = (part, refTarget) => {
    const title = part.mainTitleSpan || part.titleSpan;
    if (title && title.to > title.from) {
      const category =
        part.inlineCategory ||
        upPairs.byRefToken.get(refTarget)?.inlineCategory ||
        crossHourPairs.byRefToken?.get(refTarget)?.inlineCategory ||
        upPairs.byPlanToken.get(refTarget)?.inlineCategory ||
        crossHourPairs.byPlanToken.get(refTarget)?.inlineCategory ||
        upPairs.byPlanToken.get(refTarget)?.refToken?.inlineCategory ||
        crossHourPairs.byPlanToken.get(refTarget)?.refToken?.inlineCategory ||
        null;
      const cls = classifyEventTitle(part.title, category, categories, false);
      add(title, cls.classified ? "tj-title-classified" : "tj-title-unclassified");
    }
    add(part.markerSpan || part.upRefSpan || part.downRefSpan, "tj-time-plan");
    add(part.planSpan, "tj-time-plan");
    add(part.tagSpan, "tj-inline-tag");
  };
  for (const tok of row.tokens) {
    if (crossHourPairs.byBareToken.has(tok)) {
      add(tok.span, "tj-time-actual");
      continue;
    }
    if (tok.kind === "companion-close") {
      add(tok.actualSpan, "tj-time-actual");
      add(tok.plusSpan, "tj-companion-plus");
      continue;
    }
    if (tok.kind === "companion-event") {
      add(tok.actualSpan, "tj-time-actual");
      for (const comp of tok.companions || []) {
        add(comp.plusSpan, "tj-companion-plus");
        addPartSpans(comp, comp);
      }
      continue;
    }
    const paired = crossHourPairs.byPlanToken.has(tok) || upPairs.byPlanToken.has(tok);
    const parts = paired ? getPairedPlanTokenSpans(tok) : tok;
    add(parts.actualSpan, "tj-time-actual");
    addPartSpans({ ...tok, ...parts }, tok);
    if (tok.companions?.length) {
      for (const comp of tok.companions) {
        add(comp.plusSpan, "tj-companion-plus");
        addPartSpans(comp, comp);
      }
    }
  }
  return spans;
}

function createTimelineEditorExtension(getCategories, callbacks) {
  const onSelectionChange = typeof callbacks === "function" ? callbacks : callbacks?.onSelectionChange;
  const onDocChange = typeof callbacks === "object" && callbacks !== null ? callbacks.onDocChange : undefined;
  const getPriorForDate =
    typeof callbacks === "object" && callbacks !== null ? callbacks.getPriorForDate : undefined;

  function buildDecorations(view) {
    const builder = new RangeSetBuilder();
    const doc = view.state.doc;
    const allLines = getDocumentLines(doc);
    const fm = extractFrontmatter(allLines.join("\n"));
    const section = findTimelineSection(allLines, fm.unclosed ? allLines.length - 1 : fm.endLine);
    const taskLines = new Set(section.taskLines);
    const parsedHourLines = extractHourLines(allLines, section);
    const hourLineByNumber = new Map(parsedHourLines.map((row) => [row.lineNumber, row]));
    const today = formatDateKey(new Date());
    const filename = editorInfoField ? view.state.field(editorInfoField, false)?.file?.basename : null;
    const diaryDate = [filename, fm.props.date, today].find((date) => dateKeyToDayIndex(date) != null);
    const prior = typeof getPriorForDate === "function" ? getPriorForDate(diaryDate) : undefined;
    const { downPairs: crossHourPairs, upPairs } = resolveTimelinePairs(parsedHourLines, {
      date: diaryDate,
      prior,
    });
    const isMonthIndex = !section.found && !fm.unclosed && isMonthIndexDocument(filename, fm);

    const categories = typeof getCategories === "function" ? getCategories() : [];
    const seen = new Set();

    // Collect decorations in strict document order (RangeSetBuilder requires sorted ranges)
    const items = [];
    for (const { from, to } of view.visibleRanges) {
      let pos = from;
      while (pos <= to) {
        const line = doc.lineAt(pos);
        const zeroIdx = line.number - 1;
        if (!seen.has(line.number)) {
          seen.add(line.number);
          const task = taskLines.has(zeroIdx) && parseTaskLine(line.text, diaryDate);
          if (task) {
            if (task.status === "-") {
              items.push({ from: line.from, to: line.from, deco: CROSSED_LINE, order: 0 });
              const from = line.from + task.statusOffset - 1;
              items.push({ from, to: from + 3, deco: CROSSED_MARK, order: 2 });
            } else if (task.status === "x") {
              items.push({ from: line.from, to: line.from, deco: STRUCK_LINE, order: 0 });
            } else if (task.inactive) {
              items.push({ from: line.from, to: line.from, deco: INACTIVE_TASK_LINE, order: 0 });
            }
            if (task.status === "x" || task.status === "-") {
              const afterBracket = Math.min(line.text.length, task.statusOffset + 2);
              const trailingText = line.text.slice(afterBracket);
              const leadWs = trailingText.length - trailingText.trimStart().length;
              const trimmedEndLen = trailingText.trimEnd().length;
              const strikeFrom = line.from + afterBracket + leadWs;
              const strikeTo = line.from + afterBracket + trimmedEndLen;
              if (strikeTo > strikeFrom) {
                items.push({ from: strikeFrom, to: strikeTo, deco: STRUCK_TEXT_MARK, order: 1 });
              }
            }
            if (task.tagSpan) {
              const from = line.from + task.tagSpan.from;
              const to = line.from + task.tagSpan.to;
              const label = TASK_LABELS[task.kind];
              if (to - from <= 1) {
                items.push({ from, to, deco: label.single, order: 2 });
              } else {
                items.push({ from, to: from + 1, deco: label.start, order: 2 });
                if (to - from > 2) {
                  items.push({ from: from + 1, to: to - 1, deco: label.mid, order: 2 });
                }
                items.push({ from: to - 1, to, deco: label.end, order: 2 });
              }
              if (task.targetDate && task.status === " ") {
                const widget = new CountdownBadge(targetCountdown(task.targetDate, today));
                items.push({ from: to, to, deco: Decoration.widget({ widget, side: -1 }), order: 1 });
              }
            }
            if (task.planSpan) {
              items.push({ from: line.from + task.planSpan.from, to: line.from + task.planSpan.to, deco: PLAN_MARK, order: 2 });
            }
            if (task.reminderSpan) {
              items.push({ from: line.from + task.reminderSpan.from, to: line.from + task.reminderSpan.to, deco: REMINDER_MARK, order: 2 });
            }
          } else if (isMonthIndex && zeroIdx > fm.endLine && RE_MONTH_DAY_LINE.test(line.text)) {
            items.push({ from: line.from, to: line.from, deco: LINE_DECO, order: 0 });
            items.push({ from: line.from, to: line.from + 2, deco: HOUR_MARK, order: 1 });
          } else if (!isTimestampProtected(fm, section, zeroIdx)) {
            const stamp = RE_BODY_STAMP.exec(line.text);
            if (stamp) {
              items.push({ from: line.from, to: line.from, deco: BODY_STAMP_LINE, order: 0 });
              items.push({ from: line.from, to: line.from + stamp[0].length, deco: BODY_STAMP_MARK, order: 2 });
            }
          }
          const parsedLine = hourLineByNumber.get(zeroIdx) || null;
          if (parsedLine) {
            items.push({ from: line.from, to: line.from, deco: LINE_DECO, order: 0 });
            items.push({
              from: line.from + parsedLine.hourSpan.from,
              to: line.from + parsedLine.hourSpan.to,
              deco: HOUR_MARK,
              order: 1,
            });
            for (const span of timelineTokenSpans(parsedLine, categories, crossHourPairs, upPairs)) {
              items.push({
                from: line.from + span.from,
                to: line.from + span.to,
                deco: TOKEN_MARKS[span.cls],
                order: 2,
              });
            }
          }
        }
        if (line.to >= doc.length) break;
        pos = line.to + 1;
      }
    }

    items.sort((a, b) => a.from - b.from || a.order - b.order || a.to - b.to);
    for (const it of items) {
      builder.add(it.from, it.to, it.deco);
    }
    return builder.finish();
  }

  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = buildDecorations(view);
      }
      update(update) {
        const info = hasEditorInfoField ? update.state.field(editorInfoField, false) : null;
        let isExternalSet = false;
        if (update.docChanged) {
          const docTxs = update.transactions.filter((tr) => tr?.docChanged);
          isExternalSet = docTxs.length > 0 && docTxs.every(
            (tr) => typeof tr.isUserEvent === "function" && tr.isUserEvent("set")
          );
          if (hasEditorInfoField) {
            onDocChange?.({ file: info?.file, view: info, doc: update.state.doc, isExternalSet });
          }
        }
        if (update.selectionSet && hasEditorInfoField && !(update.docChanged && isExternalSet)) {
          onSelectionChange?.(info?.file);
        }
        const hasForceRefresh = update.transactions.some((tr) =>
          tr.effects.some((ef) => ef.is(refreshTimelineDecorationsEffect))
        );
        if (update.docChanged || update.viewportChanged || hasForceRefresh) {
          this.decorations = buildDecorations(update.view);
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );
}

function isSectionInfoInTimeline(info) {
  if (
    !info ||
    typeof info.text !== "string" ||
    typeof info.lineStart !== "number" ||
    typeof info.lineEnd !== "number"
  ) {
    return false;
  }
  const fm = extractFrontmatter(info.text);
  const section = findTimelineSection(fm.lines, fm.endLine);
  return Boolean(
    !fm.unclosed && section.found &&
      info.lineStart >= section.startLine &&
      info.lineEnd <= section.endLine
  );
}

/**
 * Reading-view post processor mirroring the editor's hour gutter & bold classified titles.
 */
function decorateReadingParagraph(p, categories, sectionInfo, options = {}) {
  if (!isSectionInfoInTimeline(sectionInfo)) return;
  const rawText = p.textContent || "";
  const lines = rawText.split("\n");
  if (!lines.every((l) => !l.trim() || tokenizeHourLineWithSpans(l))) return;
  if (!lines.some((l) => tokenizeHourLineWithSpans(l))) return;

  p.empty();
  p.addClass("tj-reading-block");

  const fm = extractFrontmatter(sectionInfo.text);
  const section = findTimelineSection(fm.lines, fm.unclosed ? fm.lines.length - 1 : fm.endLine);
  const fullHourLines = extractHourLines(fm.lines, section);
  const pairOpts =
    options && typeof options === "object" && ("prior" in options || "prevContent" in options || "date" in options)
      ? options
      : { prior: options || undefined };
  const diaryDate = pairOpts.date || (dateKeyToDayIndex(fm.props.date) != null ? fm.props.date : undefined);
  const { downPairs: crossHourPairs, upPairs } = resolveTimelinePairs(fullHourLines, {
    ...pairOpts,
    date: diaryDate,
  });
  const fullRowByLine = new Map(fullHourLines.map((row) => [row.lineNumber, row]));

  lines.forEach((lineText, idx) => {
    const docRow = fullRowByLine.get(sectionInfo.lineStart + idx);
    const parsedLine = docRow && docRow.text === lineText ? docRow : tokenizeHourLineWithSpans(lineText);
    const row = p.createDiv({ cls: parsedLine ? "tj-reading-line tj-timeline-line" : "tj-reading-line" });
    if (!parsedLine) {
      row.setText(lineText);
      return;
    }

    // Walk character offsets cleanly to preserve exact spacing
    const spans = [];
    spans.push({ ...parsedLine.hourSpan, cls: "tj-hour-gutter" });
    spans.push(...timelineTokenSpans(parsedLine, categories, crossHourPairs, upPairs));
    spans.sort((a, b) => a.from - b.from);

    let cursor = 0;
    for (const sp of spans) {
      if (sp.from > cursor) {
        row.appendText(lineText.slice(cursor, sp.from));
      }
      row.createSpan({ cls: sp.cls, text: lineText.slice(sp.from, sp.to) });
      cursor = sp.to;
    }
    if (cursor < lineText.length) {
      row.appendText(lineText.slice(cursor));
    }
  });
}

function isSectionInfoInMonthIndex(info, sourcePath) {
  if (
    !info ||
    typeof info.text !== "string" ||
    typeof info.lineStart !== "number" ||
    typeof info.lineEnd !== "number"
  ) {
    return false;
  }
  const fm = extractFrontmatter(info.text);
  return Boolean(!fm.unclosed && info.lineStart > fm.endLine && isMonthIndexDocument(sourcePath, fm));
}

/**
 * Reading-view post processor mirroring the timeline's gutter & hanging indent for month index day axes.
 */
function decorateMonthIndexReadingParagraph(p, sectionInfo, sourcePath) {
  if (!isSectionInfoInMonthIndex(sectionInfo, sourcePath)) return;
  const rawText = p.textContent || "";
  const lines = rawText.split("\n");
  if (!lines.every((l) => !l.trim() || RE_MONTH_DAY_LINE.test(l))) return;
  if (!lines.some((l) => RE_MONTH_DAY_LINE.test(l))) return;

  const doc = p.ownerDocument;
  const grouped = [[]];
  for (const node of Array.from(p.childNodes)) {
    if (node.nodeType === 1 && node.tagName === "BR") {
      grouped.push([]);
      continue;
    }
    if (node.nodeType === 3) {
      const parts = (node.nodeValue || "").split("\n");
      parts.forEach((part, idx) => {
        if (idx > 0) grouped.push([]);
        if (part) grouped[grouped.length - 1].push(doc.createTextNode(part));
      });
      continue;
    }
    grouped[grouped.length - 1].push(node);
  }

  p.empty();
  p.addClass("tj-reading-block");

  for (const rowNodes of grouped) {
    const firstText = rowNodes[0] && rowNodes[0].nodeType === 3 ? rowNodes[0].nodeValue || "" : "";
    const isDayRow = RE_MONTH_DAY_LINE.test(firstText);
    const row = p.createDiv({ cls: isDayRow ? "tj-reading-line tj-timeline-line" : "tj-reading-line" });
    if (isDayRow) {
      row.createSpan({ cls: "tj-hour-gutter", text: firstText.slice(0, 2) });
      const rest = firstText.slice(2);
      if (rest) row.appendText(rest);
      for (let i = 1; i < rowNodes.length; i++) row.appendChild(rowNodes[i]);
    } else {
      for (const n of rowNodes) row.appendChild(n);
    }
  }
}

module.exports = {
  hasEditorInfoField,
  refreshTimelineDecorationsEffect,
  createTimelineEditorExtension,
  isSectionInfoInTimeline,
  isSectionInfoInMonthIndex,
  decorateReadingParagraph,
  decorateMonthIndexReadingParagraph,
};

  },
  "./plugin/view.js": function(module, exports, __localRequire) {
"use strict";

const { ItemView, Notice } = require("obsidian");
const {
  formatDateKey,
  extractMainTitle,
  stripTrailingLinkMarker,
  formatEventDisplayTitle,
  formatHHmm,
  formatDuration,
  dateKeyToDayIndex,
} = __localRequire("./core/parser.js");
const {
  aggregateRange,
  getWeekBounds,
  buildWeekTracking,
  buildMonthTracking,
  buildCoverageDonut,
  buildCategoryBreakdown,
  countElapsedNaturalDays,
  daysInMonth,
  MOOD_COLORS,
} = __localRequire("./core/stats.js");
const {
  DAY_TIMELINE_LAYOUT,
  WEEKLY_SLEEP_LAYOUT,
  resolveDayTimelinePointer,
  resolveWeeklySleepPointer,
  renderDayTimelineSvg,
  renderDonutSvg,
  renderStackedBarsSvg,
  renderWeeklySleepSvg,
} = __localRequire("./core/svg.js");
const {
  getPresetDateRange,
  collectSearchFacetOptions,
  searchDiaries,
} = __localRequire("./core/search.js");

const VIEW_TYPE_TIMELINE = "obsidian-journal-timeline-view";
const WEEKDAY_MON_FIRST = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const SEARCH_PAGE_SIZE = 50;

function appendHighlightedText(parentEl, text, matcher) {
  const str = String(text || "");
  if (!matcher || !matcher.active) {
    parentEl.appendText(str);
    return;
  }
  if (matcher.regex) {
    const flags = matcher.regex.flags.includes("g") ? matcher.regex.flags : matcher.regex.flags + "g";
    const re = new RegExp(matcher.regex.source, flags);
    let last = 0;
    let hits = 0;
    let m;
    while ((m = re.exec(str)) !== null && hits < 20) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      if (m.index > last) parentEl.appendText(str.slice(last, m.index));
      parentEl.createEl("mark", { cls: "tj-search-hl", text: m[0] });
      last = m.index + m[0].length;
      hits += 1;
    }
    if (last < str.length) parentEl.appendText(str.slice(last));
    return;
  }
  const needle = matcher.needle;
  if (!needle) {
    parentEl.appendText(str);
    return;
  }
  const lower = str.toLowerCase();
  let last = 0;
  let hits = 0;
  while (hits < 20) {
    const idx = lower.indexOf(needle, last);
    if (idx === -1) break;
    if (idx > last) parentEl.appendText(str.slice(last, idx));
    parentEl.createEl("mark", { cls: "tj-search-hl", text: str.slice(idx, idx + needle.length) });
    last = idx + needle.length;
    hits += 1;
  }
  if (last < str.length) parentEl.appendText(str.slice(last));
}

function addDays(dateStr, delta) {
  const idx = dateKeyToDayIndex(dateStr);
  if (idx == null) return formatDateKey(new Date());
  const dt = new Date((idx + delta) * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addMonths(dateStr, delta) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").trim());
  if (!m) return formatDateKey(new Date());
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const day = Number(m[3]);

  const totalMonths = year * 12 + monthIndex + delta;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonthIndex + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return (
    `${String(targetYear).padStart(4, "0")}-` +
    `${String(targetMonthIndex + 1).padStart(2, "0")}-` +
    `${String(clampedDay).padStart(2, "0")}`
  );
}

function formatDeltaBadge(action, delta) {
  if (delta == null) return "";
  if (delta === 0) return `准时${action}`;
  if (delta < 0) return `早${Math.abs(delta)}m${action}`;
  return `晚${delta}m${action}`;
}

function mountDayTimeline(card, box, day, options = {}) {
  const { rows, width, height, padL, trackW } = DAY_TIMELINE_LAYOUT;
  const svg = box.querySelector("svg");
  const pointer = svg.querySelector(".tj-timeline-pointer");
  const outlineLine = pointer.querySelector(".tj-pointer-outline");
  const coreLine = pointer.querySelector(".tj-pointer-core");
  const head = pointer.querySelector("circle");
  const tip = card.createDiv({ cls: "tj-timeline-tip" });
  tip.hidden = true;
  tip.setAttribute("role", "status");
  const time = tip.createDiv({ cls: "tj-mono" });
  const title = tip.createDiv({ cls: "tj-tip-title" });
  const dot = title.createSpan({ cls: "tj-dot" });
  const name = title.createSpan();
  const detail = tip.createDiv({ cls: "tj-muted" });
  const onGapClick = typeof options.onGapClick === "function" ? options.onGapClick : null;
  const anchors = Array.isArray(day.intGapAnchors) ? day.intGapAnchors : [];
  const findGapAnchorAt = (p) => {
    if (!p || p.segment || !p.gap) return null;
    const min = p.exactMin;
    return (
      anchors.find(
        (item) =>
          item.startMin >= p.gap.startMin &&
          item.endMin <= p.gap.endMin &&
          min >= item.startMin &&
          min <= item.endMin
      ) || null
    );
  };
  box.tabIndex = 0;
  const controller = new AbortController();
  const listen = (type, handler, passive = true) =>
    box.addEventListener(type, handler, { signal: controller.signal, passive });
  const listenCard = (type, handler, passive = true) =>
    card.addEventListener(type, handler, { signal: controller.signal, passive });

  const DESKTOP_HOVER_PAD_X = 28;
  const DESKTOP_HOVER_PAD_Y = 24;
  let current = null, currentGapAnchor = null, captured = null, touchId = null, timer = null;
  let activeTouch = false, desktopHovering = false, downPoint = null, inserting = false;
  let lastTipTouchMode = false;
  const doc = box.ownerDocument;
  const win = doc.defaultView;

  function checkDesktopDrag(e) {
    if (downPoint && Math.hypot(e.clientX - downPoint.clientX, e.clientY - downPoint.clientY) > 6) {
      downPoint = null;
    }
  }
  function isInDesktopHoverZone(clientX, clientY) {
    const r = card.getBoundingClientRect();
    return (
      clientX >= r.left - DESKTOP_HOVER_PAD_X &&
      clientX <= r.right + DESKTOP_HOVER_PAD_X &&
      clientY >= r.top - DESKTOP_HOVER_PAD_Y &&
      clientY <= r.bottom + DESKTOP_HOVER_PAD_Y
    );
  }
  function onDocPointerMove(e) {
    if (e.pointerType === "touch" || touchId != null) return;
    checkDesktopDrag(e);
    if (captured != null || isInDesktopHoverZone(e.clientX, e.clientY)) {
      track(e);
    } else {
      hide();
    }
  }
  function onDocPointerDown(e) {
    if (e.pointerType === "touch" || captured != null) return;
    if (!card.contains?.(e.target)) hide();
  }
  function onDocExit() {
    if (captured == null) hide();
  }
  function stopDesktopHover() {
    if (!desktopHovering) return;
    desktopHovering = false;
    doc.removeEventListener("pointermove", onDocPointerMove);
    doc.removeEventListener("pointerdown", onDocPointerDown, true);
    doc.removeEventListener("mouseleave", onDocExit);
    doc.documentElement?.removeEventListener("pointerleave", onDocExit);
    win?.removeEventListener("blur", onDocExit);
  }
  function startDesktopHover() {
    if (desktopHovering) return;
    desktopHovering = true;
    doc.addEventListener("pointermove", onDocPointerMove, { passive: true });
    doc.addEventListener("pointerdown", onDocPointerDown, { capture: true, passive: true });
    doc.addEventListener("mouseleave", onDocExit, { passive: true });
    doc.documentElement?.addEventListener("pointerleave", onDocExit, { passive: true });
    win?.addEventListener("blur", onDocExit, { passive: true });
  }
  function highlight(index) {
    for (const rect of svg.querySelectorAll(".tj-timeline-seg")) {
      rect.classList.toggle("is-active", Number(rect.dataset.segIndex) === index);
    }
  }
  function hide() {
    stopDesktopHover();
    box.classList.remove("is-gap-insertable");
    if (!current) return;
    current = null;
    currentGapAnchor = null;
    tip.hidden = true;
    pointer.setAttribute("hidden", "");
    svg.classList.remove("is-scrubbing");
    card.classList.remove("is-scrubbing");
    highlight(-1);
  }
  function show(x, y, lockedRowIndex = null) {
    const p = resolveDayTimelinePointer(day, x, y, { lockedRowIndex });
    const ev = p.segment;
    const gapAnchor = ev ? null : findGapAnchorAt(p);
    const touchMode = activeTouch;
    box.classList.toggle("is-gap-insertable", Boolean(gapAnchor && onGapClick));
    if (
      current?.segmentIndex !== p.segmentIndex ||
      current?.gap?.startMin !== p.gap?.startMin ||
      current?.gap?.endMin !== p.gap?.endMin ||
      currentGapAnchor?.startMin !== gapAnchor?.startMin ||
      currentGapAnchor?.endMin !== gapAnchor?.endMin ||
      lastTipTouchMode !== touchMode
    ) {
      highlight(p.segmentIndex);
      dot.hidden = !ev;
      dot.style.backgroundColor = ev?.categoryColor || "";
      name.textContent = ev ? formatEventDisplayTitle(ev) : "未记录";
      const range = ev || (
        gapAnchor && onGapClick
          ? {
              startLabel: formatHHmm(gapAnchor.startMin),
              endLabel: gapAnchor.endMin === 1440 ? "24:00" : formatHHmm(gapAnchor.endMin),
              durationMin: gapAnchor.endMin - gapAnchor.startMin,
            }
          : p.gap
      );
      const verb = touchMode ? "松手" : "点击";
      const gapHint = !ev && gapAnchor && onGapClick
        ? (gapAnchor.existingBareInt ? ` · ${verb}定位已有 int` : ` · ${verb}插入 int`)
        : "";
      detail.textContent = `${range.startLabel}–${range.endLabel} · ${formatDuration(range.durationMin)}` +
        (ev ? ` · ${ev.categoryName}` : gapHint);
      lastTipTouchMode = touchMode;
    }
    if (current?.minute !== p.minute) time.textContent = p.timeLabel;
    current = p;
    currentGapAnchor = gapAnchor;
    svg.classList.add("is-scrubbing");
    card.classList.add("is-scrubbing");
    pointer.removeAttribute("hidden");
    pointer.setAttribute("transform", `translate(${p.svgX} 0)`);
    // Keep halo line slightly inset at the frame-joining end so it never bleeds over the box border;
    // extend the core line 1 SVG unit into the border edge for a seamless subpixel join.
    if (p.rowIndex === 0) {
      outlineLine.setAttribute("y1", p.connectY + 1.5);
      outlineLine.setAttribute("y2", p.headY);
      coreLine.setAttribute("y1", p.connectY - 1);
      coreLine.setAttribute("y2", p.headY);
    } else {
      outlineLine.setAttribute("y1", p.headY);
      outlineLine.setAttribute("y2", p.connectY - 1.5);
      coreLine.setAttribute("y1", p.headY);
      coreLine.setAttribute("y2", p.connectY + 1);
    }
    head.setAttribute("cy", p.headY);
    tip.hidden = false;
    tip.style.left = "0px";
    const rect = svg.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    const center = rect.left + p.svgX * rect.width / width - bounds.left - card.clientLeft;
    const left = Math.max(4, Math.min(center - tip.offsetWidth / 2, card.clientWidth - tip.offsetWidth - 4));
    const connectYInCard = rect.top + p.connectY * rect.height / height - bounds.top - card.clientTop;
    const tipTop = p.rowIndex === 0 ? connectYInCard - tip.offsetHeight : connectYInCard;
    tip.style.left = left + "px";
    tip.style.top = tipTop + "px";
  }
  function track(point, lock = false) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    show((point.clientX - rect.left) * width / rect.width,
      (point.clientY - rect.top) * height / rect.height, lock ? current?.rowIndex : null);
  }
  function isInsideSvg(point) {
    const rect = svg.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      point.clientX >= rect.left &&
      point.clientX <= rect.right &&
      point.clientY >= rect.top &&
      point.clientY <= rect.bottom
    );
  }
  function invokeGapClick(targetGap, anchor) {
    if (!onGapClick || inserting || !targetGap) return;
    inserting = true;
    Promise.resolve(onGapClick(targetGap, anchor)).finally(() => {
      inserting = false;
    });
  }
  function triggerGapClick(point) {
    if (!onGapClick || inserting) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (
      point.clientX < rect.left ||
      point.clientX > rect.right ||
      point.clientY < rect.top ||
      point.clientY > rect.bottom
    ) {
      return;
    }
    const p = resolveDayTimelinePointer(
      day,
      (point.clientX - rect.left) * width / rect.width,
      (point.clientY - rect.top) * height / rect.height
    );
    if (p.segment || !p.gap) return;
    const anchor = findGapAnchorAt(p);
    const targetGap = anchor ? { startMin: anchor.startMin, endMin: anchor.endMin } : p.gap;
    invokeGapClick(targetGap, anchor);
  }
  function enterDesktopHover(e) {
    if (e.pointerType === "touch" || touchId != null) return;
    checkDesktopDrag(e);
    if (desktopHovering) return;
    startDesktopHover();
    track(e);
  }
  listenCard("pointerenter", enterDesktopHover);
  listenCard("pointermove", enterDesktopHover);
  listenCard("pointerdown", (e) => {
    if (e.pointerType === "touch" || e.button !== 0) return;
    startDesktopHover();
    downPoint = isInsideSvg(e) ? { clientX: e.clientX, clientY: e.clientY } : null;
    try { card.setPointerCapture(e.pointerId); } catch { /* Ignore synthetic events. */ }
    captured = e.pointerId;
    track(e);
  });
  function release() {
    if (captured != null && card.hasPointerCapture?.(captured)) card.releasePointerCapture(captured);
    captured = null;
  }
  listenCard("pointerup", (e) => {
    if (e.pointerId !== captured) return;
    const startDown = downPoint;
    downPoint = null;
    release();
    if (!isInDesktopHoverZone(e.clientX, e.clientY)) hide();
    else track(e);
    if (startDown && Math.hypot(e.clientX - startDown.clientX, e.clientY - startDown.clientY) <= 6) {
      triggerGapClick(e);
    }
  });
  listenCard("lostpointercapture", (e) => {
    if (e.pointerId === captured) {
      captured = null;
      downPoint = null;
      if (!desktopHovering) hide();
    }
  });

  let origin, latest;
  const copyTouchPoint = (touch) => ({ clientX: touch.clientX, clientY: touch.clientY });
  function reset() {
    clearTimeout(timer);
    box.ownerDocument.removeEventListener("touchstart", cancelMulti, true);
    touchId = null;
    activeTouch = false;
    downPoint = null;
    release();
    hide();
  }
  function cancelMulti(e) {
    if (e.touches.length > 1) reset();
  }
  listen("touchstart", (e) => {
    reset();
    if (e.touches.length !== 1) return;
    box.ownerDocument.addEventListener("touchstart", cancelMulti, { capture: true, passive: true });
    const t = e.touches[0];
    origin = copyTouchPoint(t);
    latest = copyTouchPoint(t);
    touchId = t.identifier;
    timer = setTimeout(() => {
      activeTouch = true;
      try { navigator.vibrate?.(10); } catch { /* Optional haptics. */ }
      track(latest);
    }, 220);
  });
  listen("touchmove", (e) => {
    if (touchId == null) return;
    const found = Array.from(e.touches).find((t) => t.identifier === touchId);
    if (!found || e.touches.length !== 1) return reset();
    latest = copyTouchPoint(found);
    if (!activeTouch) {
      if (Math.hypot(latest.clientX - origin.clientX, latest.clientY - origin.clientY) > 8) reset();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    track(latest, true);
  }, false);
  listen("contextmenu", (e) => {
    if (touchId != null) { e.preventDefault(); e.stopPropagation(); }
  }, false);
  listen("touchend", (e) => {
    const hasChanged = Boolean(e?.changedTouches);
    const ended =
      touchId != null && hasChanged
        ? Array.from(e.changedTouches).find((t) => t.identifier === touchId)
        : null;
    if (hasChanged && touchId != null && !ended) return;
    const dropAnchor =
      activeTouch && !tip.hidden && current && !current.segment && currentGapAnchor
        ? currentGapAnchor
        : null;
    reset();
    if (dropAnchor) {
      invokeGapClick({ startMin: dropAnchor.startMin, endMin: dropAnchor.endMin }, dropAnchor);
    }
  });
  listen("touchcancel", reset);
  listen("blur", reset);
  listen("keydown", (e) => {
    if (e.key === "Escape") return reset();
    if ((e.key === "Enter" || e.key === " ") && current && !current.segment && current.gap && onGapClick) {
      e.preventDefault();
      e.stopPropagation();
      const anchor = findGapAnchorAt(current);
      const targetGap = anchor ? { startMin: anchor.startMin, endMin: anchor.endMin } : current.gap;
      invokeGapClick(targetGap, anchor);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    let row = current?.rowIndex ?? 0;
    let minute = current?.minute ?? 0;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      minute -= rows[row].startMin;
      row = e.key === "ArrowUp" ? 0 : 1;
      minute += rows[row].startMin;
    } else {
      minute += (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 5);
      if (minute < rows[row].startMin) row = 0;
      if (minute > rows[row].endMin) row = 1;
    }
    const r = rows[row];
    show(padL + (minute - r.startMin) / (r.endMin - r.startMin) * trackW, r.barY);
  }, false);
  return () => { controller.abort(); reset(); };
}

function mountWeeklySleepChart(card, box, days) {
  const list = Array.isArray(days) ? days : [];
  const svg = box.querySelector("svg");
  if (!svg || !list.length) return () => {};
  const { width } = WEEKLY_SLEEP_LAYOUT;
  const doc = box.ownerDocument;
  const win = doc.defaultView;

  const tip = card.createDiv({ cls: "tj-sleep-tip" });
  tip.hidden = true;
  tip.setAttribute("role", "status");
  const tipHead = tip.createDiv({ cls: "tj-sleep-tip-head" });
  const tipGrid = tip.createDiv({ cls: "tj-sleep-tip-grid" });
  const makeTipItem = (label, swatchCls) => {
    const row = tipGrid.createDiv({ cls: "tj-sleep-tip-item" });
    const left = row.createSpan({ cls: "tj-sleep-tip-label" });
    left.createSpan({ cls: "tj-sleep-swatch " + swatchCls });
    left.appendText(label);
    const val = row.createSpan({ cls: "tj-mono tj-sleep-tip-val" });
    return val;
  };
  const bedVal = makeTipItem("入睡", "is-bed");
  const wakeVal = makeTipItem("醒来", "is-wake");
  const actualVal = makeTipItem("实睡", "is-actual");
  const inBedVal = makeTipItem("在床", "is-inbed");
  const tipDiff = tip.createDiv({ cls: "tj-sleep-tip-foot tj-muted" });
  const tipEmpty = tip.createDiv({ cls: "tj-sleep-tip-empty tj-muted", text: "当日暂无睡眠记录" });

  box.tabIndex = 0;
  const controller = new AbortController();
  const listen = (type, handler, passive = true) =>
    box.addEventListener(type, handler, { signal: controller.signal, passive });

  let activeIndex = -1;
  let touchPinned = false;
  let touchDown = null;
  let outsideBound = false;

  const clock = (value) => (value == null ? "--" : formatHHmm(value));

  function setHighlight(index) {
    for (const el of svg.querySelectorAll("[data-day-index]")) {
      el.classList.toggle("is-active", Number(el.dataset.dayIndex) === index);
    }
    svg.classList.toggle("is-inspecting", index >= 0);
    card.classList.toggle("is-inspecting", index >= 0);
  }

  function unbindOutside() {
    if (!outsideBound) return;
    outsideBound = false;
    doc.removeEventListener("pointerdown", onDocPointerDown, true);
    win?.removeEventListener("blur", hide);
  }

  function bindOutside() {
    if (outsideBound) return;
    outsideBound = true;
    doc.addEventListener("pointerdown", onDocPointerDown, true);
    win?.addEventListener("blur", hide);
  }

  function onDocPointerDown(e) {
    if (!box.contains(e.target)) hide();
  }

  function hide() {
    unbindOutside();
    touchPinned = false;
    if (activeIndex < 0 && tip.hidden) return;
    activeIndex = -1;
    tip.hidden = true;
    setHighlight(-1);
  }

  function showIndex(index, pinTouch = false) {
    if (index < 0 || index >= list.length) return hide();
    const day = list[index];
    const hasData =
      day.bedTimeMin != null ||
      day.wakeTimeMin != null ||
      day.wearableSleepMin != null ||
      day.inBedSleepMin != null;

    if (activeIndex !== index) {
      activeIndex = index;
      setHighlight(index);
      const weekday = WEEKDAY_MON_FIRST[index] || String(day.weekday || "").replace(/^星期/, "周");
      tipHead.textContent = `${String(day.date || "").slice(5)} ${weekday}`.trim();
      tipGrid.hidden = !hasData;
      tipEmpty.hidden = hasData;
      if (hasData) {
        bedVal.textContent = clock(day.bedTimeMin);
        wakeVal.textContent = clock(day.wakeTimeMin);
        actualVal.textContent = formatDuration(day.wearableSleepMin);
        inBedVal.textContent = formatDuration(day.inBedSleepMin);
        if (day.sleepDiffMin != null) {
          tipDiff.hidden = false;
          tipDiff.textContent = `入睡/赖床差值：${formatDuration(day.sleepDiffMin)}`;
        } else {
          tipDiff.hidden = true;
        }
      } else {
        tipDiff.hidden = true;
      }
    }

    touchPinned = pinTouch;
    if (pinTouch) bindOutside();
    else unbindOutside();

    tip.hidden = false;
    tip.style.left = "0px";
    const rect = svg.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    if (!rect.width || !bounds.width) return;
    const { padL, padR } = WEEKLY_SLEEP_LAYOUT;
    const colW = (width - padL - padR) / list.length;
    const cxSvg = padL + (index + 0.5) * colW;
    const center = rect.left + (cxSvg * rect.width) / width - bounds.left - card.clientLeft;
    const left = Math.max(4, Math.min(center - tip.offsetWidth / 2, card.clientWidth - tip.offsetWidth - 4));
    const svgTopInCard = rect.top - bounds.top - card.clientTop;
    const preferTop = svgTopInCard - tip.offsetHeight - 6;
    const fitsAboveViewport = bounds.top + preferTop >= 8;
    const top = fitsAboveViewport ? preferTop : svgTopInCard + rect.height + 6;
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }

  function resolveClientX(clientX) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return null;
    const svgX = ((clientX - rect.left) * width) / rect.width;
    return resolveWeeklySleepPointer(list, svgX);
  }

  listen("pointerenter", (e) => {
    if (e.pointerType === "touch") return;
    const hit = resolveClientX(e.clientX);
    if (hit) showIndex(hit.index, false);
  });

  listen("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const hit = resolveClientX(e.clientX);
    if (hit) showIndex(hit.index, false);
  });

  listen("pointerleave", (e) => {
    if (e.pointerType === "touch" || touchPinned) return;
    hide();
  });

  listen("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    touchDown = { x: e.clientX, y: e.clientY };
  });

  listen("pointerup", (e) => {
    if (e.pointerType !== "touch" || !touchDown) return;
    const dist = Math.hypot(e.clientX - touchDown.x, e.clientY - touchDown.y);
    touchDown = null;
    if (dist > 10) return;
    const hit = resolveClientX(e.clientX);
    if (!hit) return hide();
    if (touchPinned && activeIndex === hit.index) hide();
    else showIndex(hit.index, true);
  });

  listen("pointercancel", () => {
    touchDown = null;
  });

  listen("focus", () => {
    if (activeIndex >= 0) return;
    let fallback = list.findLastIndex(
      (d) =>
        d.bedTimeMin != null ||
        d.wakeTimeMin != null ||
        d.wearableSleepMin != null ||
        d.inBedSleepMin != null
    );
    if (fallback < 0) fallback = 0;
    showIndex(fallback, false);
  });

  listen("blur", () => {
    if (!touchPinned) hide();
  });

  listen(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        hide();
        return;
      }
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      e.stopPropagation();
      const base = activeIndex < 0 ? 0 : activeIndex;
      const next = (base + (e.key === "ArrowRight" ? 1 : -1) + list.length) % list.length;
      showIndex(next, false);
    },
    false
  );

  return () => {
    controller.abort();
    hide();
  };
}

class TimelineStatsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.mode = "day"; // "day" | "week" | "month" | "search" | "dict"
    this.anchorDate = null;
    this._renderSeq = 0;
    this._renderCleanups = new Set();
    this._lastRenderToday = null;
    this._searchState = null;
  }

  ensureSearchState(todayStr) {
    if (!this._searchState) {
      const range = getPresetDateRange("year", todayStr);
      this._searchState = {
        preset: "year",
        startDate: range.startDate,
        endDate: range.endDate,
        query: "",
        useRegex: false,
        scopes: { events: true, tasks: false, body: false },
        weekdays: [],
        moods: [],
        weather: "",
        tag: "",
        limit: SEARCH_PAGE_SIZE,
      };
    }
    return this._searchState;
  }

  getViewType() {
    return VIEW_TYPE_TIMELINE;
  }

  getDisplayText() {
    return "时间轴与柳比歇夫统计";
  }

  getIcon() {
    return "clock";
  }

  async onOpen() {
    await this.render();
  }

  clearInteractions() {
    for (const cleanup of this._renderCleanups) cleanup();
    this._renderCleanups.clear();
  }

  async onClose() {
    this.clearInteractions();
    this._renderSeq++;
  }

  async render() {
    const container = this.containerEl && this.containerEl.children && this.containerEl.children[1];
    if (!container) return;

    if (this.plugin && typeof this.plugin.cancelScheduledViewRefresh === "function") {
      this.plugin.cancelScheduledViewRefresh();
    }

    const seq = ++this._renderSeq;

    const allDays = await this.plugin.loadAllEnrichedDays();
    if (seq !== this._renderSeq) return;

    const todayStr = formatDateKey(new Date());
    if (!this.anchorDate) {
      // Prefer currently open diary date, then today if present, otherwise latest diary in vault
      const activeDiaryDate =
        this.plugin && typeof this.plugin.getActiveDiaryDate === "function"
          ? this.plugin.getActiveDiaryDate()
          : null;
      if (activeDiaryDate) {
        this.anchorDate = activeDiaryDate;
      } else {
        const hasToday = allDays.some((d) => d.date === todayStr);
        this.anchorDate =
          hasToday || allDays.length === 0 ? todayStr : allDays[allDays.length - 1].date;
      }
    } else if (
      this._lastRenderToday &&
      this._lastRenderToday !== todayStr &&
      this.anchorDate === this._lastRenderToday
    ) {
      this.anchorDate = todayStr;
    }
    this._lastRenderToday = todayStr;

    this.clearInteractions();
    const offscreen = document.createElement("div");
    this.renderHeader(offscreen, todayStr);
    if (this.mode !== "dict" && this.mode !== "search") {
      this.renderQuickBar(offscreen, todayStr);
    }

    if (this.mode === "day") {
      this.renderDayView(offscreen, allDays);
    } else if (this.mode === "week") {
      this.renderWeekView(offscreen, allDays);
    } else if (this.mode === "month") {
      this.renderMonthView(offscreen, allDays);
    } else if (this.mode === "search") {
      this.renderSearchView(offscreen, allDays, todayStr);
    } else {
      this.renderDictionaryView(offscreen);
    }

    if (seq !== this._renderSeq) return;

    const frag = document.createDocumentFragment();
    while (offscreen.firstChild) {
      frag.appendChild(offscreen.firstChild);
    }
    container.empty();
    container.addClass("tj-view-root");
    container.appendChild(frag);
  }

  renderHeader(container, todayStr) {
    const header = container.createDiv({ cls: "tj-header" });

    const tabs = header.createDiv({ cls: "tj-tabs" });
    [
      { id: "day", label: "今日" },
      { id: "week", label: "本周" },
      { id: "month", label: "本月" },
      { id: "search", label: "搜索" },
      { id: "dict", label: "词典" },
    ].forEach((tab) => {
      const btn = tabs.createEl("button", {
        cls: "tj-tab-btn" + (this.mode === tab.id ? " is-active" : ""),
        text: tab.label,
      });
      btn.addEventListener("click", () => {
        this.mode = tab.id;
        this.render();
      });
    });

    if (this.mode === "dict" || this.mode === "search") return;

    const nav = header.createDiv({ cls: "tj-nav" });
    const prevBtn = nav.createEl("button", { cls: "tj-nav-btn", text: "◀" });
    prevBtn.addEventListener("click", () => {
      if (this.mode === "month") {
        this.anchorDate = addMonths(this.anchorDate, -1);
      } else {
        this.anchorDate = addDays(this.anchorDate, this.mode === "week" ? -7 : -1);
      }
      this.render();
    });

    let rangeText = this.anchorDate;
    if (this.mode === "week") {
      const wb = getWeekBounds(this.anchorDate);
      rangeText = `${wb.start.slice(5)} ~ ${wb.end.slice(5)}`;
    } else if (this.mode === "month") {
      rangeText = this.anchorDate.slice(0, 7);
    }
    nav.createSpan({ cls: "tj-nav-label", text: rangeText });

    const nextBtn = nav.createEl("button", { cls: "tj-nav-btn", text: "▶" });
    nextBtn.addEventListener("click", () => {
      if (this.mode === "month") {
        this.anchorDate = addMonths(this.anchorDate, 1);
      } else {
        this.anchorDate = addDays(this.anchorDate, this.mode === "week" ? 7 : 1);
      }
      this.render();
    });

    const createBtn = nav.createEl("button", { cls: "tj-nav-btn tj-today-btn", text: "+" });
    const createTitle =
      this.mode === "week"
        ? `创建或打开本周追踪 (${rangeText})`
        : this.mode === "month"
          ? `创建或打开本月索引 (${rangeText})`
          : `创建或打开 ${this.anchorDate} 日记`;
    createBtn.setAttr("title", createTitle);
    createBtn.setAttr("aria-label", createTitle);
    createBtn.addEventListener("click", async () => {
      try {
        if (this.mode === "day") {
          const res = await this.plugin.openOrCreateDiaryForDate(this.anchorDate);
          if (res?.created) new Notice("已创建日记：" + res.path, 3500);
        } else if (this.mode === "week") {
          const res = await this.plugin.openOrCreateWeekTracking(this.anchorDate);
          if (res?.path) {
            new Notice((res.created ? "已创建周追踪：" : "已打开既有周追踪：") + res.path, 3500);
          }
        } else if (this.mode === "month") {
          const res = await this.plugin.openOrCreateMonthIndex(this.anchorDate.slice(0, 7));
          if (res?.path) {
            new Notice((res.created ? "已创建月索引：" : "已打开既有月索引：") + res.path, 3500);
          }
        }
        await this.render();
      } catch (error) {
        new Notice("创建失败：" + (error?.message || String(error)), 5000);
      }
    });
  }

  renderQuickBar(container, todayStr) {
    const bar = container.createDiv({ cls: "tj-quick-bar" });
    const isViewingHistory = this.anchorDate !== todayStr;
    const suffix = isViewingHistory ? "写入今日" : "当前时间";

    const startBtn = bar.createEl("button", {
      cls: "tj-quick-btn tj-quick-start",
      text: `+ 开始（${suffix}）`,
    });
    startBtn.addEventListener("click", async () => {
      await this.plugin.insertQuickTimeToToday("start", undefined, { skipViewRefresh: true });
      await this.render();
    });

    const endBtn = bar.createEl("button", {
      cls: "tj-quick-btn tj-quick-end",
      text: `+ 结束（${suffix}）`,
    });
    endBtn.addEventListener("click", async () => {
      await this.plugin.insertQuickTimeToToday("end", undefined, { skipViewRefresh: true });
      await this.render();
    });
  }

  showUndoableNotice(messageText, onUndo, durationMs = 5000) {
    const frag = document.createDocumentFragment();
    const row = document.createElement("div");
    row.className = "tj-notice-row";
    const msg = document.createElement("span");
    msg.className = "tj-notice-msg";
    msg.textContent = messageText;
    row.appendChild(msg);

    const undoBtn = document.createElement("button");
    undoBtn.className = "tj-notice-undo";
    undoBtn.textContent = "撤回";
    row.appendChild(undoBtn);
    frag.appendChild(row);

    const notice = new Notice(frag, durationMs);
    undoBtn.addEventListener("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      undoBtn.disabled = true;
      notice.hide();
      if (typeof onUndo === "function") {
        await onUndo();
      }
    });
    return notice;
  }

  renderUnclassifiedCard(container, unclassifiedItems) {
    if (!unclassifiedItems || unclassifiedItems.length === 0) return;
    const card = container.createDiv({ cls: "tj-card tj-unclassified-card" });
    card.createDiv({
      cls: "tj-card-title",
      text: `待归类事项（${unclassifiedItems.length} 项 · 点选一次即永久归类并自动加粗）`,
    });

    const cats = this.plugin.settings.categories;
    for (const item of unclassifiedItems) {
      const row = card.createDiv({ cls: "tj-unclassified-row" });
      const meta = row.createDiv({ cls: "tj-unclassified-meta" });
      meta.createSpan({ cls: "tj-unclassified-name", text: item.title });
      meta.createSpan({
        cls: "tj-muted",
        text: ` · ${formatDuration(item.totalMinutes)}（${item.count}次）`,
      });

      const picker = row.createDiv({ cls: "tj-cat-picker" });
      const cols = Math.max(4, Math.ceil(cats.length / 2));
      picker.style.setProperty("--tj-cat-cols", String(cols));
      for (const c of cats) {
        const isTwoChar = /^[\u4e00-\u9fff]{2}$/.test(String(c.name || "").trim());
        const chip = picker.createEl("button", {
          cls: "tj-cat-chip" + (isTwoChar ? " is-two-char" : ""),
          text: c.name,
        });
        chip.style.borderColor = c.color;
        chip.style.color = c.color;
        chip.addEventListener("click", async () => {
          const { previousCategoryId } = await this.plugin.classifyTitlePermanently(
            c.id,
            item.title,
            { skipViewRefresh: true }
          );
          await this.render();
          this.showUndoableNotice(
            `已永久将「${item.title}」归入「${c.name}」`,
            async () => {
              await this.plugin.unclassifyTitlePermanently(item.title, previousCategoryId, {
                skipViewRefresh: true,
              });
              await this.render();
              new Notice(`已撤回「${item.title}」的归类`, 2500);
            },
            5000
          );
        });
      }
    }
  }

  renderMoodPickerCard(container, day) {
    const todayStr = formatDateKey(new Date());
    const currentMood = String(day.mood || "").trim();
    const card = container.createDiv({ cls: "tj-card" });
    const head = card.createDiv({ cls: "tj-card-head" });
    head.createDiv({
      cls: "tj-card-title",
      text: day.date === todayStr ? "今日状态" : "当日状态",
    });
    if (currentMood) {
      const tone = Object.hasOwn(MOOD_COLORS, currentMood) ? MOOD_COLORS[currentMood] : "custom";
      head.createSpan({ cls: "tj-mood is-" + tone, text: currentMood });
    } else {
      head.createSpan({ cls: "tj-muted tj-mood-hint", text: "点选写入状态属性" });
    }

    const grid = card.createDiv({ cls: "tj-mood-grid" });
    for (const [mood, tone] of Object.entries(MOOD_COLORS)) {
      const selected = currentMood === mood;
      const btn = grid.createEl("button", {
        cls: "tj-mood tj-mood-chip is-" + tone + (selected ? " is-selected" : ""),
        text: mood,
      });
      btn.setAttr("aria-pressed", String(selected));
      btn.setAttr("title", selected ? `点击清空「${mood}」` : `将状态设为「${mood}」`);
      btn.addEventListener("click", async () => {
        const nextMood = selected ? "" : mood;
        const ok = await this.plugin.setDiaryMood(day.date, nextMood, { skipViewRefresh: true });
        if (ok) await this.render();
      });
    }
  }

  renderDayView(container, allDays) {
    const day = allDays.find((d) => d.date === this.anchorDate) || {
      date: this.anchorDate,
      events: [],
      warnings: [],
      mood: "",
      nightSleepMin: null,
      napSleepMin: null,
      wearableSleepMin: null,
      inBedSleepMin: null,
      sleepDiffMin: null,
      hasTimeline: false,
    };

    const agg = aggregateRange([day], this.plugin.settings.categories);

    // 1. Warnings (if any)
    if (day.warnings && day.warnings.length > 0) {
      const warnCard = container.createDiv({ cls: "tj-card tj-warn-card" });
      warnCard.createDiv({ cls: "tj-card-title", text: `解析提示（${day.warnings.length}）` });
      for (const w of day.warnings) {
        const dayPrefix = w.date && w.date !== day.date ? "前日 " : "";
        const hourLabel =
          w.hour != null ? `${dayPrefix}${String(w.hour).padStart(2, "0")} 点` : "时间轴";
        warnCard.createDiv({
          cls: "tj-warn-item",
          text: `${hourLabel}「${w.raw}」：${w.reason}`,
        });
      }
    }

    // 2. 24-hour SVG timeline bar (two 12-hour rows for crisp mobile/sidebar legibility)
    const dayCoverage = buildCoverageDonut([day]);
    const barCard = container.createDiv({ cls: "tj-card tj-timeline-card" });
    barCard.createDiv({
      cls: "tj-card-title",
      text: `24 小时时间轴（已记 ${formatDuration(dayCoverage.recordedMinutes)}）`,
    });
    const svgBox = barCard.createDiv({ cls: "tj-svg-wrap tj-timeline-control" });
    svgBox.innerHTML = renderDayTimelineSvg(day);
    this._renderCleanups.add(
      mountDayTimeline(barCard, svgBox, day, {
        onGapClick: (gap) => this.plugin.insertGapIntForDate(day.date, gap),
      })
    );

    // 3. Sleep metrics card (2x2: night sleep, nap, nocturnal in-bed, diff)
    const sleepCard = container.createDiv({ cls: "tj-card tj-sleep-grid" });
    this.renderMetricBox(sleepCard, "夜间实睡", formatDuration(day.nightSleepMin), "夜间睡眠");
    this.renderMetricBox(sleepCard, "小睡", formatDuration(day.napSleepMin), "白天小睡");
    this.renderMetricBox(sleepCard, "在床时间", formatDuration(day.inBedSleepMin), "时间轴");
    this.renderMetricBox(
      sleepCard,
      "入睡/赖床",
      day.sleepDiffMin != null ? formatDuration(day.sleepDiffMin) : "--",
      "差值"
    );

    // 4. Mood quick-picker (10 standard status pills writing directly to YAML `状态`)
    this.renderMoodPickerCard(container, day);

    // 4. Unclassified one-click permanent classification
    this.renderUnclassifiedCard(container, agg.unclassifiedItems);

    // 5. Category breakdown donut chart + legend (unified with week/month views)
    this.renderCategoryDonutCard(container, "当日分类耗时", [day], "当日已记");

    // 6. Event detail list (essential for short events & plan deviations)
    const listCard = container.createDiv({ cls: "tj-card" });
    listCard.createDiv({ cls: "tj-card-title", text: `事项明细（${day.events.length} 条）` });
    if (day.events.length === 0) {
      listCard.createDiv({ cls: "tj-muted", text: "当日暂无已闭合时间轴事项。" });
    } else {
      for (const ev of day.events) {
        const row = listCard.createDiv({ cls: "tj-event-row" });
        const dot = row.createSpan({ cls: "tj-dot" });
        dot.style.backgroundColor = ev.categoryColor;
        row.createSpan({ cls: "tj-mono tj-event-time", text: `${ev.startLabel}-${ev.endLabel}` });
        row.createSpan({
          cls: "tj-event-name" + (ev.classified ? " is-bold" : ""),
          text: formatEventDisplayTitle(ev),
        });
        if (ev.isCompanion) {
          row.createSpan({ cls: "tj-companion-badge", text: "伴随" });
        }
        row.createSpan({ cls: "tj-mono tj-muted", text: formatDuration(ev.durationMin) });
        const dStart = formatDeltaBadge("开始", ev.planStartDelta);
        const dEnd = formatDeltaBadge("结束", ev.planEndDelta);
        const badgeText = [dStart, dEnd].filter(Boolean).join(" / ");
        if (badgeText) {
          const isLate = (ev.planStartDelta || 0) > 0 || (ev.planEndDelta || 0) > 0;
          row.createSpan({
            cls: "tj-delta-badge " + (isLate ? "is-late" : "is-early"),
            text: badgeText,
          });
        }
      }
    }
  }

  renderWeekView(container, allDays) {
    const wb = getWeekBounds(this.anchorDate);
    const weekDays = allDays.filter((d) => d.date >= wb.start && d.date <= wb.end);
    const dayByDate = new Map(weekDays.map((d) => [d.date, d]));
    const fullWeekDays = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(wb.start, i);
      const existing = dayByDate.get(date);
      fullWeekDays.push(
        existing || {
          date,
          weekday: WEEKDAY_MON_FIRST[i],
          events: [],
          warnings: [],
          nightSleepMin: null,
          napSleepMin: null,
          wearableSleepMin: null,
          inBedSleepMin: null,
          sleepDiffMin: null,
          hasTimeline: false,
        }
      );
    }
    const agg = aggregateRange(fullWeekDays, this.plugin.settings.categories);
    const todayStr = formatDateKey(new Date());
    const elapsedWeekDays = countElapsedNaturalDays(wb.start, wb.end, todayStr);

    this.renderUnclassifiedCard(container, agg.unclassifiedItems);

    // Donut + legend (natural elapsed days capacity, up to today only)
    const elapsedWeekDaysList = todayStr ? weekDays.filter((d) => d.date <= todayStr) : weekDays;
    this.renderCategoryDonutCard(
      container,
      "本周分类耗时",
      elapsedWeekDaysList,
      "本周已记",
      elapsedWeekDays,
      null,
      { expandable: true }
    );

    // Daily stacked bars
    const stackCard = container.createDiv({ cls: "tj-card" });
    stackCard.createDiv({ cls: "tj-card-title", text: "每日时间结构（堆叠柱状图）" });
    const barsWrap = stackCard.createDiv({ cls: "tj-svg-wrap" });
    barsWrap.innerHTML = renderStackedBarsSvg(agg.dailySeries, this.plugin.settings.categories);

    const tracking = buildWeekTracking(fullWeekDays, formatDateKey(new Date()));
    this.renderWeekTracking(container, tracking);
  }

  renderTable(container, title, columns) {
    const card = container.createDiv({ cls: "tj-card" });
    const header = card.createDiv({ cls: "tj-card-head" });
    header.createDiv({ cls: "tj-card-title", text: title });
    const wrap = card.createDiv({ cls: "tj-week-table-wrap" });
    const table = wrap.createEl("table", { cls: "tj-week-table" });
    const row = table.createEl("thead").createEl("tr");
    for (const column of columns) row.createEl("th", { text: column, attr: { scope: "col" } });
    return { card, header, wrap, body: table.createEl("tbody") };
  }

  renderWeekTracking(container, tracking) {
    const matrix = this.renderTable(container, "每周任务打卡", ["任务", ...WEEKDAY_MON_FIRST, "完成率"]);
    for (const task of tracking.rows) {
      const row = matrix.body.createEl("tr");
      const label = row.createEl("th", { text: task.title, attr: { scope: "row" } });
      label.createDiv({ cls: "tj-muted", text: task.label });
      for (const { state, done, total } of task.cells) {
        const description = state === "none" ? "未排期" :
          state === "done" ? "已完成" : state === "today" ? "今日待办" : "未完成";
        const title = total > 1 ? description + "（" + done + "/" + total + "）" : description;
        row.createEl("td").createSpan({
          cls: "tj-task-cell is-" + state,
          text: state === "done" ? "✓" : "",
          attr: { title, "aria-label": title, role: "img" },
        });
      }
      row.createEl("td", { text: task.rate + "%" });
    }
    if (!tracking.rows.length) {
      matrix.body.createEl("tr").createEl("td", { text: "本周暂无周期待办。", attr: { colspan: "9" } });
    }

    const sleep = this.renderTable(container, "周睡眠", ["日期", "入睡", "醒来", "实睡", "在床", "差值"]);
    sleep.card.addClass("tj-sleep-card");
    const sleepChartBlock = sleep.card.createDiv({ cls: "tj-sleep-chart-block" });
    const sleepLegend = sleepChartBlock.createDiv({ cls: "tj-sleep-legend" });
    const addLegendItem = (label, swatchCls) => {
      const item = sleepLegend.createSpan({ cls: "tj-sleep-legend-item" });
      item.createSpan({ cls: "tj-sleep-swatch " + swatchCls });
      item.appendText(label);
    };
    addLegendItem("在床", "is-inbed");
    addLegendItem("实睡", "is-actual");
    addLegendItem("入睡", "is-bed");
    addLegendItem("醒来", "is-wake");
    const sleepSvgBox = sleepChartBlock.createDiv({ cls: "tj-svg-wrap tj-sleep-chart-control" });
    sleepSvgBox.innerHTML = renderWeeklySleepSvg(tracking.days);
    sleep.card.insertBefore(sleepChartBlock, sleep.wrap);
    this._renderCleanups.add(mountWeeklySleepChart(sleep.card, sleepSvgBox, tracking.days));

    const mental = this.renderTable(container, "周精神状态与日记字数", ["日期", "字数", "状态"]);

    const dayLabel = (day, index) => day.date.slice(5) + " " + WEEKDAY_MON_FIRST[index];
    const clock = (value) => value == null ? "--" : formatHHmm(value);
    const addSleepRow = (name, stats, cls) => {
      const row = sleep.body.createEl("tr", { cls });
      row.createEl("th", { text: name, attr: { scope: "row" } });
      for (const value of [
        clock(stats.bedTimeMin), clock(stats.wakeTimeMin),
        formatDuration(stats.wearableSleepMin), formatDuration(stats.inBedSleepMin),
        formatDuration(stats.sleepDiffMin),
      ]) row.createEl("td", { cls: "tj-mono", text: value });
    };
    const addMentalRow = (name, stats, moods, cls) => {
      const row = mental.body.createEl("tr", { cls });
      row.createEl("th", { text: name, attr: { scope: "row" } });
      row.createEl("td", { cls: "tj-mono", text: String(stats.bodyWordCount ?? "--") });
      const state = row.createEl("td");
      for (const mood of moods.length ? moods : ["--"]) {
        const tone = Object.hasOwn(MOOD_COLORS, mood) ? MOOD_COLORS[mood] : "custom";
        state.createSpan({ cls: "tj-mood is-" + tone, text: mood });
      }
    };
    tracking.days.forEach((day, index) => {
      addSleepRow(dayLabel(day, index), day, "");
      addMentalRow(dayLabel(day, index), day, day.mood ? [day.mood] : [], "");
    });
    addSleepRow("日均", tracking.means, "is-avg");
    addMentalRow("日均 / 高频", tracking.means, tracking.means.moods, "is-avg");
  }

  renderMonthView(container, allDays) {
    const prefix = this.anchorDate.slice(0, 7);
    const monthDays = allDays.filter((d) => d.date.startsWith(prefix));
    const agg = aggregateRange(monthDays, this.plugin.settings.categories);
    const todayStr = formatDateKey(new Date());
    const lastDay = daysInMonth(prefix);
    const monthStart = `${prefix}-01`;
    const monthEnd = `${prefix}-${String(lastDay).padStart(2, "0")}`;
    const elapsedMonthDays = countElapsedNaturalDays(monthStart, monthEnd, todayStr);

    this.renderUnclassifiedCard(container, agg.unclassifiedItems);

    const elapsedMonthDaysList = todayStr ? monthDays.filter((d) => d.date <= todayStr) : monthDays;
    this.renderCategoryDonutCard(
      container,
      "本月分类耗时",
      elapsedMonthDaysList,
      "本月已记",
      elapsedMonthDays,
      {
        label: "导出月报 HTML",
        onClick: async () => {
          try {
            const result = await this.plugin.exportMonthReportHtml(prefix);
            if (result?.path) {
              new Notice((result.updated ? "已更新月报：" : "已导出月报：") + result.path, 4000);
            }
          } catch (error) {
            new Notice("导出月报失败：" + (error?.message || String(error)), 5000);
          }
        },
      },
      { expandable: true }
    );

    const topCard = container.createDiv({ cls: "tj-card" });
    topCard.createDiv({ cls: "tj-card-title", text: "本月事项耗时排行（按主事项 + 分类）" });
    const hasTopExpandable = agg.topEvents.some((ev) => ev.subEvents && ev.subEvents.length > 0);
    for (const ev of agg.topEvents) {
      const hasSub = Boolean(ev.subEvents && ev.subEvents.length > 0);
      if (hasSub) {
        const details = topCard.createEl("details", { cls: "tj-rank-details is-top" });
        const summary = details.createEl("summary", { cls: "tj-rank-summary tj-sleep-row" });
        const left = summary.createSpan({ cls: "tj-rank-title" });
        const dot = left.createSpan({ cls: "tj-dot" });
        dot.style.backgroundColor = ev.categoryColor;
        left.appendText(`${ev.title} `);
        left.createSpan({ cls: "tj-muted", text: `· ${ev.categoryName}` });
        summary.createSpan({
          cls: "tj-mono tj-rank-meta",
          text: `${formatDuration(ev.minutes)} (${ev.count}次)`,
        });
        this.renderSubEventRows(details, ev.subEvents, ev.categoryColor);
      } else {
        const row = topCard.createDiv({
          cls: hasTopExpandable ? "tj-sleep-row is-static" : "tj-sleep-row",
        });
        const left = row.createSpan({ cls: "tj-rank-title" });
        const dot = left.createSpan({ cls: "tj-dot" });
        dot.style.backgroundColor = ev.categoryColor;
        left.appendText(`${ev.title} `);
        left.createSpan({ cls: "tj-muted", text: `· ${ev.categoryName}` });
        row.createSpan({
          cls: "tj-mono tj-rank-meta",
          text: `${formatDuration(ev.minutes)} (${ev.count}次)`,
        });
      }
    }

    const tracking = buildMonthTracking(prefix, monthDays);
    this.renderMonthTracking(container, tracking);
  }

  renderMonthTracking(container, tracking) {
    const sleep = this.renderTable(container, "月睡眠（3日汇总）", ["日期", "实睡", "在床", "差值"]);
    const mental = this.renderTable(container, "月精神状态与日记字数（3日汇总）", ["日期", "字数", "状态"]);

    const addSleepRow = (name, stats, cls) => {
      const row = sleep.body.createEl("tr", { cls });
      row.createEl("th", { text: name, attr: { scope: "row" } });
      for (const value of [
        formatDuration(stats.wearableSleepMin),
        formatDuration(stats.inBedSleepMin),
        formatDuration(stats.sleepDiffMin),
      ]) {
        row.createEl("td", { cls: "tj-mono", text: value });
      }
    };
    const addMentalRow = (name, wordCount, moods, cls) => {
      const row = mental.body.createEl("tr", { cls });
      row.createEl("th", { text: name, attr: { scope: "row" } });
      row.createEl("td", { cls: "tj-mono", text: wordCount == null ? "--" : String(wordCount) });
      const cell = row.createEl("td", { cls: "tj-mood-cell" });
      if (!moods || !moods.length || !moods.some(Boolean)) {
        cell.createSpan({ cls: "tj-muted", text: "--" });
      } else {
        const list = cell.createDiv({ cls: "tj-mood-list" });
        for (const mood of moods) {
          if (!mood) {
            list.createSpan({ cls: "tj-muted", text: "--" });
          } else {
            const tone = Object.hasOwn(MOOD_COLORS, mood) ? MOOD_COLORS[mood] : "custom";
            list.createSpan({ cls: "tj-mood is-" + tone, text: mood });
          }
        }
      }
    };

    for (const group of tracking.groups) {
      addSleepRow(group.label, group, "");
      const groupMoodSlots = group.moods.length
        ? group.dailyMoods.map((item) => item.mood)
        : [];
      addMentalRow(group.label, group.bodyWordCount, groupMoodSlots, "");
    }
    addSleepRow("月总计", tracking.totals, "is-avg");
    addSleepRow("日均", tracking.means, "is-avg");
    addMentalRow("月总计", tracking.totals.bodyWordCount, [], "is-avg");
    addMentalRow("日均 / 高频", tracking.means.bodyWordCount, tracking.means.moods, "is-avg");
  }

  renderSearchView(container, allDays, todayStr) {
    const state = this.ensureSearchState(todayStr);
    const facets = collectSearchFacetOptions(allDays);
    let debounceTimer = null;
    this._renderCleanups.add(() => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = null;
    });

    const filterCard = container.createDiv({ cls: "tj-card tj-search-card" });
    const headRow = filterCard.createDiv({ cls: "tj-card-head" });
    headRow.createDiv({ cls: "tj-card-title", text: "搜索日记与事项" });
    const headActions = headRow.createDiv({ cls: "tj-search-head-actions" });
    const refreshBtn = headActions.createEl("button", { cls: "tj-link-btn", text: "刷新" });
    refreshBtn.addEventListener("click", () => this.render());
    const resetBtn = headActions.createEl("button", { cls: "tj-link-btn", text: "重置" });

    // 1. Keyword + Regex toggle
    const queryRow = filterCard.createDiv({ cls: "tj-search-query-row" });
    const queryInput = queryRow.createEl("input", {
      cls: "tj-search-input",
      type: "text",
      placeholder: state.useRegex ? "输入正则表达式（忽略大小写）" : "搜索事项 / 待办 / 正文关键词",
    });
    queryInput.value = state.query;
    const regexBtn = queryRow.createEl("button", {
      cls: "tj-search-toggle" + (state.useRegex ? " is-active" : ""),
      text: ".*",
    });
    regexBtn.setAttr("title", "开启/关闭正则表达式匹配");
    regexBtn.setAttr("aria-pressed", String(state.useRegex));

    // 2. Scope toggles (events / tasks / body)
    const scopeRow = filterCard.createDiv({ cls: "tj-search-chip-row" });
    scopeRow.createSpan({ cls: "tj-search-label", text: "范围" });
    const scopeButtons = new Map();
    [
      { key: "events", label: "时间轴事项" },
      { key: "tasks", label: "今日待办" },
      { key: "body", label: "日记正文" },
    ].forEach(({ key, label }) => {
      const btn = scopeRow.createEl("button", {
        cls: "tj-search-chip" + (state.scopes[key] ? " is-active" : ""),
        text: label,
      });
      scopeButtons.set(key, btn);
      btn.addEventListener("click", () => {
        const nextVal = !state.scopes[key];
        const activeCount = Object.values(state.scopes).filter(Boolean).length;
        if (!nextVal && activeCount <= 1) return;
        state.scopes[key] = nextVal;
        btn.classList.toggle("is-active", nextVal);
        state.limit = SEARCH_PAGE_SIZE;
        renderResults();
      });
    });

    // 3. Date range presets + custom date inputs
    const presetRow = filterCard.createDiv({ cls: "tj-search-chip-row" });
    presetRow.createSpan({ cls: "tj-search-label", text: "区间" });
    const presetButtons = new Map();
    [
      { id: "7d", label: "近7天" },
      { id: "30d", label: "近30天" },
      { id: "month", label: "本月" },
      { id: "year", label: "近一年" },
      { id: "all", label: "全部" },
    ].forEach(({ id, label }) => {
      const btn = presetRow.createEl("button", {
        cls: "tj-search-chip" + (state.preset === id ? " is-active" : ""),
        text: label,
      });
      presetButtons.set(id, btn);
      btn.addEventListener("click", () => {
        state.preset = id;
        const r = getPresetDateRange(id, todayStr);
        state.startDate = r.startDate;
        state.endDate = r.endDate;
        startInput.value = state.startDate;
        endInput.value = state.endDate;
        for (const [pid, pbtn] of presetButtons) {
          pbtn.classList.toggle("is-active", pid === id);
        }
        state.limit = SEARCH_PAGE_SIZE;
        renderResults();
      });
    });

    const dateRow = filterCard.createDiv({ cls: "tj-search-date-row" });
    const startInput = dateRow.createEl("input", { cls: "tj-search-date", type: "date" });
    startInput.value = state.startDate;
    dateRow.createSpan({ cls: "tj-muted", text: "至" });
    const endInput = dateRow.createEl("input", { cls: "tj-search-date", type: "date" });
    endInput.value = state.endDate;
    const onDateInput = () => {
      state.startDate = startInput.value;
      state.endDate = endInput.value;
      state.preset = "custom";
      for (const pbtn of presetButtons.values()) pbtn.classList.remove("is-active");
      state.limit = SEARCH_PAGE_SIZE;
      renderResults();
    };
    startInput.addEventListener("change", onDateInput);
    endInput.addEventListener("change", onDateInput);

    // 4. Weekday chips (multi-select)
    const wdRow = filterCard.createDiv({ cls: "tj-search-chip-row" });
    wdRow.createSpan({ cls: "tj-search-label", text: "星期" });
    for (const wd of WEEKDAY_MON_FIRST) {
      const btn = wdRow.createEl("button", {
        cls: "tj-search-chip" + (state.weekdays.includes(wd) ? " is-active" : ""),
        text: wd,
      });
      btn.addEventListener("click", () => {
        const idx = state.weekdays.indexOf(wd);
        if (idx >= 0) state.weekdays.splice(idx, 1);
        else state.weekdays.push(wd);
        btn.classList.toggle("is-active", idx < 0);
        state.limit = SEARCH_PAGE_SIZE;
        renderResults();
      });
    }

    // 5. Mood chips (multi-select reusing 2-row 5-column MOOD_COLORS grid)
    const moodBlock = filterCard.createDiv({ cls: "tj-search-mood-block" });
    moodBlock.createSpan({ cls: "tj-search-label", text: "状态" });
    const moodGrid = moodBlock.createDiv({ cls: "tj-mood-grid" });
    for (const [mood, tone] of Object.entries(MOOD_COLORS)) {
      const selected = state.moods.includes(mood);
      const btn = moodGrid.createEl("button", {
        cls: "tj-mood tj-mood-chip is-" + tone + (selected ? " is-selected" : ""),
        text: mood,
      });
      btn.setAttr("aria-pressed", String(selected));
      btn.addEventListener("click", () => {
        const idx = state.moods.indexOf(mood);
        const nextSelected = idx < 0;
        if (idx >= 0) state.moods.splice(idx, 1);
        else state.moods.push(mood);
        btn.classList.toggle("is-selected", nextSelected);
        btn.setAttr("aria-pressed", String(nextSelected));
        state.limit = SEARCH_PAGE_SIZE;
        renderResults();
      });
    }

    // 6. Weather & Tag inputs + quick facet chips
    const attrRow = filterCard.createDiv({ cls: "tj-search-attr-row" });
    const weatherInput = attrRow.createEl("input", {
      cls: "tj-search-input",
      type: "text",
      placeholder: "天气（如 晴 / 雨）",
    });
    weatherInput.value = state.weather;
    const tagInput = attrRow.createEl("input", {
      cls: "tj-search-input",
      type: "text",
      placeholder: "文档/正文标签（不含分类）",
    });
    tagInput.value = state.tag;

    if (facets.weathers.length) {
      const wChips = filterCard.createDiv({ cls: "tj-search-chip-row tj-search-facets" });
      wChips.createSpan({ cls: "tj-search-label", text: "常用天气" });
      for (const item of facets.weathers.slice(0, 8)) {
        const btn = wChips.createEl("button", {
          cls: "tj-search-chip" + (state.weather === item.value ? " is-active" : ""),
          text: item.value,
        });
        btn.addEventListener("click", () => {
          state.weather = state.weather === item.value ? "" : item.value;
          weatherInput.value = state.weather;
          for (const sib of wChips.querySelectorAll(".tj-search-chip")) {
            sib.classList.toggle("is-active", sib.textContent === state.weather);
          }
          state.limit = SEARCH_PAGE_SIZE;
          renderResults();
        });
      }
    }
    if (facets.tags.length) {
      const tChips = filterCard.createDiv({ cls: "tj-search-chip-row tj-search-facets" });
      tChips.createSpan({ cls: "tj-search-label", text: "常用标签" });
      for (const item of facets.tags.slice(0, 10)) {
        const btn = tChips.createEl("button", {
          cls: "tj-search-chip" + (state.tag === item.value ? " is-active" : ""),
          text: "#" + item.value,
        });
        btn.addEventListener("click", () => {
          state.tag = state.tag === item.value ? "" : item.value;
          tagInput.value = state.tag;
          for (const sib of tChips.querySelectorAll(".tj-search-chip")) {
            sib.classList.toggle("is-active", sib.textContent === "#" + state.tag);
          }
          state.limit = SEARCH_PAGE_SIZE;
          renderResults();
        });
      }
    }

    const resultsRoot = container.createDiv({ cls: "tj-search-results" });

    const scheduleRenderResults = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        state.limit = SEARCH_PAGE_SIZE;
        renderResults();
      }, 120);
    };

    queryInput.addEventListener("input", () => {
      state.query = queryInput.value;
      scheduleRenderResults();
    });
    weatherInput.addEventListener("input", () => {
      state.weather = weatherInput.value;
      scheduleRenderResults();
    });
    tagInput.addEventListener("input", () => {
      state.tag = tagInput.value;
      scheduleRenderResults();
    });
    regexBtn.addEventListener("click", () => {
      state.useRegex = !state.useRegex;
      regexBtn.classList.toggle("is-active", state.useRegex);
      regexBtn.setAttr("aria-pressed", String(state.useRegex));
      queryInput.placeholder = state.useRegex
        ? "输入正则表达式（忽略大小写）"
        : "搜索事项 / 待办 / 正文关键词";
      state.limit = SEARCH_PAGE_SIZE;
      renderResults();
    });
    resetBtn.addEventListener("click", () => {
      this._searchState = null;
      this.render();
    });

    const renderResults = () => {
      resultsRoot.empty();
      const res = searchDiaries(allDays, state);
      if (res.error) {
        const errCard = resultsRoot.createDiv({ cls: "tj-card tj-warn-card" });
        errCard.createDiv({ cls: "tj-warn-item", text: res.error });
        return;
      }

      const { eventStats, diaryStats, results, inRangeDayCount, queryMatcher } = res;

      // Summary stats card
      const statsCard = resultsRoot.createDiv({ cls: "tj-card" });
      statsCard.createDiv({
        cls: "tj-card-title",
        text: `统计汇总（区间共 ${inRangeDayCount} 篇日记 · 命中 ${diaryStats.matchedDayCount} 篇 / ${diaryStats.dayRatio}%）`,
      });
      const grid = statsCard.createDiv({ cls: "tj-sleep-grid" });
      const formatEffAndComp = (totalMin, effMin, compMin) => {
        if ((compMin || 0) > 0) {
          return `${formatDuration(effMin || 0)}+${formatDuration(compMin)}伴随`;
        }
        return formatDuration(totalMin);
      };

      if (eventStats && eventStats.totalCount > 0) {
        this.renderMetricBox(
          grid,
          "命中天数",
          `${eventStats.matchedDayCount} 天`,
          `占区间 ${eventStats.dayRatio}%`
        );
        this.renderMetricBox(
          grid,
          "累计耗时",
          formatEffAndComp(
            eventStats.totalMinutes,
            eventStats.totalEffectiveMinutes,
            eventStats.totalCompanionMinutes
          ),
          eventStats.totalCompanionMinutes > 0
            ? `共 ${eventStats.totalCount} 次 · 合计 ${formatDuration(eventStats.totalMinutes)}`
            : `共 ${eventStats.totalCount} 次`
        );
        this.renderMetricBox(
          grid,
          "单次均时",
          formatDuration(eventStats.avgPerOccurrenceMin),
          `最长 ${formatDuration(eventStats.maxSingleMin)}`
        );
        this.renderMetricBox(
          grid,
          "命中日均",
          formatDuration(eventStats.avgPerMatchedDayMin),
          "按命中天计"
        );
      } else {
        this.renderMetricBox(
          grid,
          "命中日记",
          `${diaryStats.matchedDayCount} 篇`,
          `占区间 ${diaryStats.dayRatio}%`
        );
        this.renderMetricBox(
          grid,
          "平均实睡",
          formatDuration(diaryStats.avgWearableSleepMin),
          "夜间+小睡"
        );
        this.renderMetricBox(
          grid,
          "平均在床",
          formatDuration(diaryStats.avgInBedSleepMin),
          "时间轴"
        );
        this.renderMetricBox(
          grid,
          "平均字数",
          diaryStats.avgBodyWordCount == null ? "--" : String(diaryStats.avgBodyWordCount),
          "正文汉字"
        );
      }

      if (eventStats && eventStats.monthlyDist.length > 0) {
        const distWrap = statsCard.createDiv({ cls: "tj-search-dist" });
        distWrap.createDiv({ cls: "tj-card-title", text: "按月分布" });
        const maxMin = Math.max(1, ...eventStats.monthlyDist.map((m) => m.minutes || m.count));
        for (const m of eventStats.monthlyDist) {
          const row = distWrap.createDiv({ cls: "tj-search-dist-row" });
          row.createSpan({ cls: "tj-mono tj-muted", text: m.month });
          const barTrack = row.createDiv({ cls: "tj-search-dist-track" });
          const barFill = barTrack.createDiv({ cls: "tj-search-dist-fill" });
          const ratio = Math.round(((m.minutes || m.count) / maxMin) * 100);
          barFill.style.width = `${Math.max(4, ratio)}%`;
          row.createSpan({
            cls: "tj-mono tj-muted",
            text: `${formatEffAndComp(m.minutes, m.effectiveMinutes, m.companionMinutes)} · ${m.count}次`,
          });
        }
      }

      if (diaryStats.coverage && diaryStats.coverage.recordedMinutes > 0) {
        this.renderCategoryDonutCard(
          resultsRoot,
          `命中日记分类耗时（${diaryStats.matchedDayCount} 天）`,
          results.map((r) => r.day),
          "命中已记",
          diaryStats.matchedDayCount
        );
      }

      // Matched diary cards
      const listCard = resultsRoot.createDiv({ cls: "tj-card" });
      listCard.createDiv({
        cls: "tj-card-title",
        text: `对应日记（${results.length} 篇）`,
      });
      if (results.length === 0) {
        listCard.createDiv({ cls: "tj-muted", text: "当前条件下未找到匹配日记。" });
        return;
      }

      const shown = results.slice(0, state.limit);
      for (const item of shown) {
        const entry = listCard.createDiv({ cls: "tj-search-entry" });
        const head = entry.createDiv({ cls: "tj-search-entry-head" });
        const dateBtn = head.createEl("button", {
          cls: "tj-search-date-link tj-mono",
          text: item.date,
        });
        dateBtn.addEventListener("click", () => {
          if (item.path) void this.plugin.openDiaryByPath(item.path);
        });
        if (item.weekday) head.createSpan({ cls: "tj-muted", text: item.weekday });
        if (item.weather) head.createSpan({ cls: "tj-search-meta-pill", text: item.weather });
        if (item.mood) {
          const tone = Object.hasOwn(MOOD_COLORS, item.mood) ? MOOD_COLORS[item.mood] : "custom";
          head.createSpan({ cls: "tj-mood is-" + tone, text: item.mood });
        }
        if (item.matchedEvents.length > 0) {
          head.createSpan({
            cls: "tj-mono tj-muted tj-search-entry-sum",
            text: `${formatEffAndComp(item.matchedEventMinutes, item.matchedEffectiveMinutes, item.matchedCompanionMinutes)} (${item.matchedEvents.length}次)`,
          });
        }
        if (item.tags.length > 0) {
          const tagsLine = entry.createDiv({ cls: "tj-search-entry-tags" });
          for (const tag of item.tags) {
            const isHit = item.matchedTags.includes(tag);
            tagsLine.createSpan({
              cls: "tj-search-tag-pill" + (isHit ? " is-hit" : ""),
              text: "#" + tag,
            });
          }
        }
        for (const ev of item.matchedEvents) {
          const row = entry.createDiv({ cls: "tj-search-hit-row" });
          const dot = row.createSpan({ cls: "tj-dot" });
          dot.style.backgroundColor = ev.categoryColor;
          row.createSpan({ cls: "tj-mono tj-event-time", text: `${ev.startLabel}-${ev.endLabel}` });
          const titleSpan = row.createSpan({ cls: "tj-event-name" + (ev.classified ? " is-bold" : "") });
          appendHighlightedText(titleSpan, formatEventDisplayTitle(ev), queryMatcher);
          if (ev.isCompanion) {
            row.createSpan({ cls: "tj-companion-badge", text: "伴随" });
          }
          row.createSpan({ cls: "tj-mono tj-muted", text: formatDuration(ev.durationMin) });
        }
        for (const task of item.matchedTasks) {
          const row = entry.createDiv({ cls: "tj-search-hit-row" });
          row.createSpan({ cls: "tj-mono tj-muted", text: `[${task.status}]` });
          const titleSpan = row.createSpan({ cls: "tj-event-name" });
          appendHighlightedText(titleSpan, (task.tag ? `[${task.tag}] ` : "") + task.title, queryMatcher);
        }
        if (item.matchedBodyLines.length > 0) {
          const preview = item.matchedBodyLines.slice(0, 3);
          for (const line of preview) {
            const snippet = entry.createDiv({ cls: "tj-search-snippet" });
            appendHighlightedText(snippet, line, queryMatcher);
          }
          if (item.matchedBodyLines.length > 3) {
            entry.createDiv({
              cls: "tj-muted tj-search-more-note",
              text: `…另命中 ${item.matchedBodyLines.length - 3} 行正文`,
            });
          }
        }
      }

      if (results.length > shown.length) {
        const moreBtn = listCard.createEl("button", {
          cls: "tj-link-btn tj-search-load-more",
          text: `加载更多（剩余 ${results.length - shown.length} 篇）`,
        });
        moreBtn.addEventListener("click", () => {
          state.limit += SEARCH_PAGE_SIZE;
          renderResults();
        });
      }
    };

    renderResults();
  }

  renderDictionaryView(container) {
    const intro = container.createDiv({ cls: "tj-card" });
    intro.createDiv({
      cls: "tj-card-title",
      text: "分类与已绑定事项管理",
    });
    intro.createDiv({
      cls: "tj-muted tj-dict-hint",
      text: "点击事项右侧 × 即可解绑；可直接给任意分类新增事项或调整颜色。修改后编辑器加粗与统计立即同步。",
    });

    const cats = this.plugin.settings.categories;
    for (const cat of cats) {
      const card = container.createDiv({ cls: "tj-card tj-dict-card" });
      const head = card.createDiv({ cls: "tj-card-head" });

      const titleWrap = head.createDiv({ cls: "tj-dict-head-left" });
      const colorInput = titleWrap.createEl("input", {
        cls: "tj-dict-color",
        type: "color",
      });
      colorInput.value = cat.color || "#8F8A82";
      colorInput.setAttr("title", "点击调整此分类固定配色");
      colorInput.addEventListener("change", async () => {
        cat.color = colorInput.value;
        await this.plugin.saveSettings({ skipViewRefresh: true });
        await this.render();
      });

      titleWrap.createSpan({ cls: "tj-dict-cat-name", text: cat.name });
      titleWrap.createSpan({
        cls: "tj-muted tj-dict-count",
        text: `${(cat.keywords || []).length} 项`,
      });

      const tagsWrap = card.createDiv({ cls: "tj-dict-tags" });
      const keywords = cat.keywords || [];
      if (keywords.length === 0) {
        tagsWrap.createSpan({ cls: "tj-muted tj-dict-empty", text: "暂无绑定事项" });
      } else {
        for (const kw of keywords) {
          const tag = tagsWrap.createSpan({ cls: "tj-dict-tag" });
          tag.style.borderColor = cat.color;
          tag.createSpan({ text: kw });
          const delBtn = tag.createEl("button", {
            cls: "tj-dict-del",
            text: "×",
          });
          delBtn.setAttr("aria-label", `移除 ${kw}`);
          delBtn.addEventListener("click", async () => {
            const removedCatId = cat.id;
            const removedCatName = cat.name;
            await this.plugin.unclassifyTitlePermanently(kw, null, {
              skipViewRefresh: true,
            });
            await this.render();
            this.showUndoableNotice(
              `已从「${removedCatName}」解绑「${kw}」`,
              async () => {
                await this.plugin.classifyTitlePermanently(removedCatId, kw, {
                  skipViewRefresh: true,
                });
                await this.render();
                new Notice(`已恢复「${kw}」到「${removedCatName}」`, 2500);
              },
              5000
            );
          });
        }
      }

      const addRow = card.createDiv({ cls: "tj-dict-add-row" });
      const input = addRow.createEl("input", {
        cls: "tj-dict-input",
        type: "text",
        placeholder: `新增「${cat.name}」事项名`,
      });
      const addBtn = addRow.createEl("button", {
        cls: "tj-link-btn",
        text: "+ 添加",
      });
      const doAdd = async () => {
        const val = extractMainTitle(stripTrailingLinkMarker(input.value.trim()).cleanPrefix);
        if (!val) return;
        const { previousCategoryId } = await this.plugin.classifyTitlePermanently(
          cat.id,
          val,
          { skipViewRefresh: true }
        );
        await this.render();
        this.showUndoableNotice(
          `已将「${val}」绑定到「${cat.name}」`,
          async () => {
            await this.plugin.unclassifyTitlePermanently(val, previousCategoryId, {
              skipViewRefresh: true,
            });
            await this.render();
            new Notice(`已撤回「${val}」的绑定`, 2500);
          },
          5000
        );
      };
      addBtn.addEventListener("click", doAdd);
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          doAdd();
        }
      });
    }
  }

  renderSubEventRows(parent, subEvents, accentColor = null) {
    const list = parent.createDiv({ cls: "tj-rank-sublist is-nested" });
    if (accentColor) {
      list.style.setProperty("--tj-rank-accent", accentColor);
    }
    for (const sub of subEvents) {
      const row = list.createDiv({ cls: "tj-rank-leaf" });
      row.createSpan({
        cls: sub.isUntagged ? "tj-rank-label tj-muted" : "tj-rank-label",
        text: sub.title,
      });
      row.createSpan({
        cls: "tj-mono tj-muted tj-rank-meta",
        text: `${formatDuration(sub.minutes)} (${sub.count}次)`,
      });
    }
  }

  renderCategoryBreakdownList(parent, items, accentColor) {
    const list = parent.createDiv({ cls: "tj-rank-sublist" });
    if (accentColor) {
      list.style.setProperty("--tj-rank-accent", accentColor);
    }
    const hasNested = items.some((item) => item.subEvents && item.subEvents.length > 0);
    for (const item of items) {
      if (item.subEvents && item.subEvents.length > 0) {
        const subDetails = list.createEl("details", { cls: "tj-rank-details is-sub" });
        const subSummary = subDetails.createEl("summary", { cls: "tj-rank-summary tj-rank-item-row" });
        subSummary.createSpan({ cls: "tj-rank-label", text: item.title });
        subSummary.createSpan({
          cls: "tj-mono tj-muted tj-rank-meta",
          text: `${formatDuration(item.minutes)} (${item.count}次)`,
        });
        this.renderSubEventRows(subDetails, item.subEvents, accentColor);
      } else {
        const row = list.createDiv({
          cls: hasNested ? "tj-rank-leaf is-aligned" : "tj-rank-leaf",
        });
        row.createSpan({ cls: "tj-rank-label", text: item.title });
        row.createSpan({
          cls: "tj-mono tj-muted tj-rank-meta",
          text: `${formatDuration(item.minutes)} (${item.count}次)`,
        });
      }
    }
  }

  renderCategoryDonutCard(
    container,
    title,
    days,
    centerLabel,
    totalDays = null,
    headerAction = null,
    options = null
  ) {
    const { categorySummary, recordedMinutes } = buildCoverageDonut(days, totalDays);
    const expandable = Boolean(options?.expandable);
    const breakdown = expandable ? buildCategoryBreakdown(days) : null;
    const centerValue = formatDuration(recordedMinutes);
    const card = container.createDiv({ cls: "tj-card" });
    if (headerAction) {
      const head = card.createDiv({ cls: "tj-card-head" });
      head.createDiv({ cls: "tj-card-title", text: title });
      const btn = head.createEl("button", { cls: "tj-link-btn", text: headerAction.label });
      btn.addEventListener("click", headerAction.onClick);
    } else {
      card.createDiv({ cls: "tj-card-title", text: title });
    }
    const layout = card.createDiv({
      cls: expandable ? "tj-donut-layout is-expandable" : "tj-donut-layout",
    });
    const donutWrap = layout.createDiv({ cls: "tj-svg-wrap" });
    donutWrap.innerHTML = renderDonutSvg(categorySummary, centerLabel, centerValue);
    const legend = layout.createDiv({ cls: "tj-legend" });
    const hasExpandableRow =
      expandable &&
      categorySummary.some(
        (c) => c.id !== "unrecorded" && (breakdown?.get(c.id)?.length || 0) > 0
      );
    for (const c of categorySummary) {
      const items =
        expandable && c.id !== "unrecorded" ? breakdown?.get(c.id) || [] : [];
      if (items.length > 0) {
        const details = legend.createEl("details", { cls: "tj-rank-details is-cat" });
        const summary = details.createEl("summary", { cls: "tj-rank-summary tj-legend-row" });
        const left = summary.createSpan({ cls: "tj-rank-title" });
        const dot = left.createSpan({ cls: "tj-dot" });
        dot.style.backgroundColor = c.color;
        left.appendText(c.name);
        summary.createSpan({
          cls: "tj-mono tj-muted tj-rank-meta",
          text: `${formatDuration(c.minutes)} (${c.percent}%)`,
        });
        this.renderCategoryBreakdownList(details, items, c.color);
      } else {
        const row = legend.createDiv({
          cls: hasExpandableRow ? "tj-legend-row is-static" : "tj-legend-row",
        });
        const left = row.createSpan({ cls: "tj-rank-title" });
        const dot = left.createSpan({ cls: "tj-dot" });
        dot.style.backgroundColor = c.color;
        left.appendText(c.name);
        row.createSpan({
          cls: "tj-mono tj-muted tj-rank-meta",
          text: `${formatDuration(c.minutes)} (${c.percent}%)`,
        });
      }
    }
  }

  renderMetricBox(parent, label, value, subLabel = "") {
    const box = parent.createDiv({ cls: "tj-metric-box" });
    const head = box.createDiv({ cls: "tj-metric-head" });
    head.createDiv({ cls: "tj-metric-label", text: label });
    if (subLabel) {
      head.createDiv({ cls: "tj-metric-sub", text: subLabel });
    }
    box.createDiv({ cls: "tj-metric-val tj-mono", text: value });
  }
}

module.exports = {
  VIEW_TYPE_TIMELINE,
  TimelineStatsView,
  mountDayTimeline,
  addMonths,
};

  },
  "./plugin/main.js": function(module, exports, __localRequire) {
"use strict";

const { Plugin, PluginSettingTab, Setting, Notice, MarkdownView, Platform } = require("obsidian");
const {
  extractTimelineMedLabel,
  extractPrevDayCarry,
  extractPrevDayCarryChain,
  applyBodyTimestamp,
  dateKeyToDayIndex,
  dayIndexToDateKey,
  reverseDocumentOrder,
  applyTextEdits,
  computeMedListLabel,
  buildTimelineSectionLines,
  formatDateKey,
  parseMultiDayLogs,
  applyQuickTimeInsert,
  applyGapIntInsert,
  applyFrontmatterProperty,
  validateProjectShortName,
  normalizeRelPath,
  isProtectedFreeZonePath,
  isKeepFileName,
  findKeepTakeoverPath,
} = __localRequire("./core/parser.js");
const {
  DEFAULT_CATEGORIES,
  migrateLegacyCategories,
  findExactKeywordCategoryId,
  addKeywordPermanently,
  removeKeywordPermanently,
  enrichDaysWithCategories,
  getWeekBounds,
  buildWeekTracking,
  buildWeeklyTrackingMarkdown,
  buildMonthIndexMarkdown,
} = __localRequire("./core/stats.js");
const {
  MONTH_REPORT_FOLDER,
  buildMonthExportPayload,
  renderMonthReportHtml,
} = __localRequire("./core/export.js");
const {
  hasEditorInfoField,
  refreshTimelineDecorationsEffect,
  createTimelineEditorExtension,
  isSectionInfoInTimeline,
  isSectionInfoInMonthIndex,
  decorateReadingParagraph,
  decorateMonthIndexReadingParagraph,
} = __localRequire("./plugin/editor.js");
const {
  readDiaryTodos,
  closePendingTasks,
  buildTodayTaskLines,
  addMonthTasks,
  planSnapshot,
  reconcilePlans,
  sortTimelineHourLines,
  todoCompletionSnapshot,
  reconcilePendingWithDocument,
  reconcileTodoAutoComplete,
  reconcileAutoCompleteAfterEdits,
  reconcilePlansWithAutoComplete,
  collectTodayTodoReminders,
  formatTodoReminderDigest,
} = __localRequire("./core/todo.js");
const { VIEW_TYPE_TIMELINE, TimelineStatsView } = __localRequire("./plugin/view.js");

const WEEKDAY_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const RE_DIARY_BASENAME = /^\d{4}-\d{2}-\d{2}$/;
const RE_MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
const RE_QUIET_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const RE_HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RE_OLD_CHORES_COLOR = /^#b8b1a6$/i;
const NEW_CHORES_COLOR = "#786E65";
const PREV_DAY_CARRY_MAX_DAYS = 7;
const LATE_HISTORY_CLOSE_DELAY_MS = 5000;
const TODO_REMINDER_SYNC_DELAY_MS = 2000;
const JOURNAL_REMINDER_SYNC_DELAY_MS = 2500;
const AUTO_COMPLETE_DELAY_MS = 60 * 1000;
const PENDING_AUTO_COMPLETE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function upgradeCategoryColor(id, color) {
  if (id === "chores" && typeof color === "string" && RE_OLD_CHORES_COLOR.test(color)) {
    return NEW_CHORES_COLOR;
  }
  return color;
}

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
    hourlyReminder: true,
    doNotDisturb: false,
    quietStart: "23:00",
    quietEnd: "08:00",
    categories: DEFAULT_CATEGORIES.map((c) => ({
      ...c,
      color: upgradeCategoryColor(c.id, c.color),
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
      .setDesc("重置为内置 5 组空白基础分类（清空当前词典）")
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

class JournalTimelinePlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this._refreshTimer = null;
    this._pendingRefreshKind = null;
    this._planTimer = null;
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
      editorCallback: (editor) => this.insertBodyTimestamp(editor),
    });
    this.addCommand({
      id: "sort-timeline-hours",
      name: "整理当前日记时间轴排序",
      icon: "arrow-up-narrow-wide",
      callback: () => this.sortActiveDiaryTimeline(),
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

    this.addSettingTab(new TimelineSettingTab(this.app, this));

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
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
    this.app.workspace.onLayoutReady(() => {
      if (this._unloaded) return;
      this.watchDiary(this.app.workspace.getActiveFile());
      this.checkDateRollover();
      this.scheduleDesktopTodoReminderSync({ force: true });
      this.scheduleDesktopJournalReminderSync({ force: true });
    });
    this.registerDomEvent(window, "focus", () => {
      this.checkDateRollover();
    });
  }

  onunload() {
    this._unloaded = true;
    this.cancelScheduledViewRefresh();
    this.cancelPlanSync();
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
    const defaultColorById = new Map(defaults.categories.map((c) => [c.id, c.color]));
    const cleanedCategories = Array.isArray(raw.categories)
      ? raw.categories.reduce((acc, item) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return acc;
          const id = typeof item.id === "string" ? item.id.trim() : "";
          const name = typeof item.name === "string" ? item.name.trim() : "";
          if (!id || !name) return acc;
          const rawColor = typeof item.color === "string" ? item.color.trim() : "";
          const color = RE_HEX_COLOR.test(rawColor)
            ? upgradeCategoryColor(id, rawColor)
            : defaultColorById.get(id) || "#8F8A82";
          const keywords = Array.isArray(item.keywords)
            ? item.keywords
                .filter((kw) => typeof kw === "string")
                .map((kw) => kw.trim())
                .filter(Boolean)
            : [];
          acc.push({ id, name, color, keywords });
          return acc;
        }, [])
      : [];
    const rawFolder = typeof raw.diaryFolder === "string" ? raw.diaryFolder.trim() : "";
    const safeDiaryFolder =
      rawFolder && !hasParentDirSegment(rawFolder) && !/^[A-Za-z]:/.test(rawFolder) && !/^[\\/]/.test(rawFolder)
        ? rawFolder
        : defaults.diaryFolder;
    this.settings = {
      diaryFolder: safeDiaryFolder,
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
      categories:
        cleanedCategories.length > 0
          ? migrateLegacyCategories(cleanedCategories)
          : defaults.categories,
    };
  }

  async saveSettings(options = {}) {
    await this.saveData(this.settings);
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
      return "目标路径位于受保护自由区（自由笔记/、Notes/ 或 可能箱/），已跳过自动写入：" + targetPath;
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

  insertBodyTimestamp(editor) {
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
      this.clearPlanTimer();
      this._applyingPlans = true;
      let sortResult;
      try {
        sortResult = await this.changeDiary(
          activeFile,
          (content) => sortTimelineHourLines(content, diaryDate, { prior }),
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
      if (this._watchedDiary?.path === activeFile.path) {
        const watched = this._watchedDiary;
        const latestContent = sortResult.content ?? (await this.readDiary(activeFile, false));
        watched.snapshotRev = (watched.snapshotRev ?? 0) + 1;
        watched.previous = planSnapshot(latestContent, diaryDate, { prior });
        const synced = reconcilePendingWithDocument(
          latestContent,
          diaryDate,
          this.getPendingAutoCompletes(activeFile.path),
          { prior }
        );
        watched.completion = synced.completion;
        this.setPendingAutoCompletes(activeFile.path, synced.nextPending);
        this._planSnapshots.set(activeFile.path, watched.previous);
        watched.retry = false;
      }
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
          if (typeof extractPrevDayCarryChain === "function") {
            carry = extractPrevDayCarryChain(prevDays);
          } else {
            const last = prevDays[prevDays.length - 1];
            carry = extractPrevDayCarry(last.content, last.date);
          }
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

  cancelPlanSync() {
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
      if (this._unloaded || this._watchedDiary !== watched) return;
      void this.runDiaryAction(() => this.syncOpenPlans(watched));
    }, waitMs);
  }

  watchDiary(file) {
    if (file && this._watchedDiary?.path === file.path) {
      if (
        this._autoCompleteDelayMs > 0 &&
        !this._autoCompleteTimer &&
        this.getPendingAutoCompletes(file.path).size > 0 &&
        this.editingLeaves(file).length > 0
      ) {
        this.scheduleAutoCompleteTimer(this._watchedDiary);
      }
      return;
    }
    this.cancelPlanSync();
    const date = this.getDiaryDateFromFile(file);
    if (!date || this._unloaded || this.getProtectionReason(file.path) || this.getDiaryWriteConflictReason(file)) return;
    const snapshot = this.diaryBuffer(file);
    const hasPriorReady = Boolean(this._prevDayCarryCache?.has(date));
    const cachedPrior = this.getCachedPriorForDate(date);
    const pendingMap = this.getPendingAutoCompletes(file.path);
    let previous;
    let completion;
    if (snapshot.editor && !snapshot.conflicted) {
      const synced = reconcilePendingWithDocument(snapshot.content, date, pendingMap, { prior: cachedPrior });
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
    };
    if (previous === undefined) {
      this.refreshWatchedPlanSnapshot(file);
    } else if (!hasPriorReady && pendingMap.size > 0) {
      const watched = this._watchedDiary;
      void this.resolvePriorForDate(date).then((prior) => {
        if (this._unloaded || this._watchedDiary !== watched || this._applyingPlans || this._planTimer) return;
        const liveBuf = this.diaryBuffer(file);
        if (!liveBuf.editor || liveBuf.conflicted) return;
        const synced = reconcilePendingWithDocument(liveBuf.content, date, this.getPendingAutoCompletes(file.path), { prior });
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
      this._planTimer ||
      watched.retry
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
          this._planTimer ||
          watched.retry ||
          typeof content !== "string"
        ) {
          return;
        }
        const next = planSnapshot(content, watched.date, { prior });
        watched.previous = next;
        const synced = reconcilePendingWithDocument(
          content,
          watched.date,
          this.getPendingAutoCompletes(file.path),
          { prior }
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

  handleEditorDocChange({ file, view, doc, isExternalSet } = {}) {
    const watched = this._watchedDiary;
    if (this._unloaded || !watched || watched.path !== file?.path || this._applyingPlans) return;
    if (isExternalSet) {
      const prior = this.getCachedPriorForDate(watched.date);
      const docText = doc.toString();
      const pendingMap = this.getPendingAutoCompletes(watched.path);
      const extSynced = reconcilePendingWithDocument(docText, watched.date, pendingMap, { prior });
      const hasDirtyLeaf = this.editingLeaves(watched.file).some(
        (leaf) => leaf.view.dirty === true || leaf.view.saving === true
      );
      if (!this._planTimer && view?.dirty !== true && view?.saving !== true && !hasDirtyLeaf) {
        watched.snapshotRev = (watched.snapshotRev ?? 0) + 1;
        const next = planSnapshot(docText, watched.date, { prior });
        watched.previous = next;
        watched.completion = extSynced.completion;
        this.setPendingAutoCompletes(watched.path, extSynced.nextPending);
        this._planSnapshots.set(watched.path, next);
        watched.retry = false;
        this.scheduleAutoCompleteTimer(watched);
      } else if (!(watched.completion instanceof Map)) {
        watched.completion = extSynced.completion;
        this.setPendingAutoCompletes(watched.path, extSynced.nextPending);
      } else {
        this.setPendingAutoCompletes(watched.path, extSynced.nextPending);
        for (const [key, completed] of extSynced.completion) {
          if (extSynced.nextPending.has(key)) {
            watched.completion.set(key, false);
          } else if (completed || !watched.completion.has(key)) {
            watched.completion.set(key, completed);
          }
        }
      }
      return;
    }
    this.schedulePlanSync();
  }

  schedulePlanSync() {
    const watched = this._watchedDiary;
    if (!watched || this._unloaded) return;
    this.clearPlanTimer();
    this._planTimer = window.setTimeout(() => {
      this._planTimer = null;
      void this.runDiaryAction(() => this.syncOpenPlans(watched));
    }, 600);
  }

  async syncOpenPlans(watched) {
    const guard = () => !this._unloaded && watched && this._watchedDiary === watched;
    if (!guard() || !this.editingLeaves(watched.file).length) return;
    const prior = await this.resolvePriorForDate(watched.date);
    if (!guard()) return;
    this._applyingPlans = true;
    let synced;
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
        const basePlans = watched.previous instanceof Map
          ? watched.previous
          : planSnapshot(content, watched.date, { prior });
        const baseCompletion = watched.completion instanceof Map
          ? watched.completion
          : reconcilePendingWithDocument(content, watched.date, pendingMap, { prior }).completion;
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
    const parsed = parseMultiDayLogs(docs).map((day) => {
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

  }
};
const __cache = {};
function __localRequire(id) {
  if (__cache[id]) return __cache[id].exports;
  const factory = __modules[id];
  if (!factory) throw new Error("Unknown bundled module: " + id);
  const mod = { exports: {} };
  __cache[id] = mod;
  factory(mod, mod.exports, __localRequire);
  return mod.exports;
}
module.exports = __localRequire("./plugin/main.js");
