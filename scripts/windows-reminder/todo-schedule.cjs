"use strict";
// Auto-generated standalone zero-dependency todo reminder schedule CLI.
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
const RE_TRAILING_VAR_MARKER = /([A-Z])([)）])$/;
const RE_VAR_REF_PREFIX = /^([A-Z])([)）])(?:([:：])(.+))?$/;

const RE_TASK_CLOCK = "(?:[01]\\d|2[0-3]):?[0-5]\\d";
const RE_TASK_RANGE = new RegExp("(" + RE_TASK_CLOCK + ")[ \\t]*[-.][ \\t]*(" + RE_TASK_CLOCK + ")$");
const RE_TASK_END_POINT = new RegExp("\\.(" + RE_TASK_CLOCK + ")$");
const RE_TASK_POINT = new RegExp("(" + RE_TASK_CLOCK + ")$");
const RE_TASK_EXACT_RANGE = new RegExp("^(" + RE_TASK_CLOCK + ")[ \\t]*[-.][ \\t]*(" + RE_TASK_CLOCK + ")$");
const RE_TASK_EXACT_END_POINT = new RegExp("^\\.(" + RE_TASK_CLOCK + ")$");
const RE_TASK_EXACT_POINT = new RegExp("^(" + RE_TASK_CLOCK + ")$");
const RE_TASK_TAG = /^(?:\[([^\]]+)\]|【([^】]+)】)[ \t]*/;
const RE_TRAILING_REMINDER = /([ \t]*)([(（][Tt](?:[=＝](\d+))?)$/;
const MAX_REMINDER_LEAD_MINUTES = 720;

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

function stripTrailingVarMarker(text) {
  const input = String(text || "");
  const m = RE_TRAILING_VAR_MARKER.exec(input);
  if (!m) {
    return { cleanPrefix: input, varDef: null, rawVar: "" };
  }
  const rawVar = m[0];
  const cleanPrefix = input.slice(0, input.length - rawVar.length);
  if (!cleanPrefix.trim() || hasUnmatchedOpenParen(cleanPrefix)) {
    return { cleanPrefix: input, varDef: null, rawVar: "" };
  }
  return {
    cleanPrefix,
    varDef: m[1],
    rawVar,
  };
}

function parseVarRefPrefix(text) {
  const m = RE_VAR_REF_PREFIX.exec(String(text || ""));
  if (!m) return null;
  return {
    varRef: m[1],
    rawVarRef: m[1] + m[2],
    varRefSep: m[3] || "",
    varRefSub: m[4] || "",
  };
}

function stripTitleVarAndQuote(rawText) {
  let text = String(rawText || "").trim();
  let varDef = null;
  let varDefRaw = "";
  const v = stripTrailingVarMarker(text);
  if (v.varDef) {
    text = v.cleanPrefix.trimEnd();
    varDef = v.varDef;
    varDefRaw = v.rawVar;
  }
  let disambigQuoteRaw = "";
  if (/\d'$/.test(text)) {
    text = text.slice(0, -1);
    disambigQuoteRaw = "'";
  }
  const ref = parseVarRefPrefix(text);
  return {
    title: text,
    varDef,
    varDefRaw,
    disambigQuoteRaw,
    varRef: ref ? ref.varRef : null,
    varRefRaw: ref ? ref.rawVarRef : "",
    varRefSep: ref ? ref.varRefSep : "",
    varRefSub: ref ? ref.varRefSub : "",
  };
}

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
  let m = RE_TASK_EXACT_RANGE.exec(s);
  if (m) {
    const start = parseClockMinutes(m[1]);
    const end = parseClockMinutes(m[2]);
    if (end <= start) return null;
    return { start, end, raw: s };
  }
  m = RE_TASK_EXACT_END_POINT.exec(s);
  if (m) {
    return { start: null, end: parseClockMinutes(m[1]), raw: s };
  }
  m = RE_TASK_EXACT_POINT.exec(s);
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
  const input = String(text || "").trimEnd();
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

  const rangeRes = trySingleClock(RE_TASK_RANGE, (m) => {
    const start = parseClockMinutes(m[1]);
    const end = parseClockMinutes(m[2]);
    return end > start ? { start, end } : null;
  });
  if (rangeRes) return rangeRes;

  const endRes = trySingleClock(RE_TASK_END_POINT, (m) => ({
    start: null,
    end: parseClockMinutes(m[1]),
  }));
  if (endRes) return endRes;

  const pointRes = trySingleClock(RE_TASK_POINT, (m) => ({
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

function isRecognizedTaskPrefixTag(tag) {
  if (!tag) return false;
  if (tag === "每日" || tag === "日") return true;
  const fractionMatch = /^(\d+)\s*\/\s*(\d+)$/.exec(tag);
  if (fractionMatch) {
    const rem = Number(fractionMatch[1]);
    const per = Number(fractionMatch[2]);
    if (Number.isSafeInteger(per) && per >= 2 && Number.isSafeInteger(rem) && rem >= 1 && rem <= per) {
      return true;
    }
  }
  const countdownMatch = /^(\d+)$/.exec(tag);
  if (countdownMatch) {
    const num = Number(countdownMatch[1]);
    if (Number.isSafeInteger(num) && num >= 1) return true;
  }
  if (dateKeyToDayIndex(tag) != null) return true;
  if (/^\d{2}-\d{2}$/.test(tag) && dateKeyToDayIndex("2000-" + tag) != null) return true;
  return false;
}

function extractTaskVarDefs(lines, section) {
  if (!section || !section.found || !Array.isArray(section.taskLines) || !section.taskLines.length) {
    return [];
  }
  const seeds = [];
  for (const lineNumber of section.taskLines) {
    const line = lines[lineNumber];
    const match = RE_TASK_LINE.exec(line || "");
    if (!match || !match[3].trim()) continue;
    const text = match[3];
    const tagMatch = RE_TASK_TAG.exec(text);
    const tag = (tagMatch?.[1] ?? tagMatch?.[2] ?? "").trim();
    const prefixLength = isRecognizedTaskPrefixTag(tag) ? tagMatch[0].length : 0;
    const rawBody = text.slice(prefixLength);
    const { cleanBody } = stripTrailingReminder(rawBody);
    const { title: rawTitle } = splitTaskPlan(cleanBody);
    if (!rawTitle || !rawTitle.trim()) continue;
    const parsed = stripTitleVarAndQuote(rawTitle);
    if (!parsed.varDef && !parsed.varRef) continue;
    seeds.push({
      lineNumber,
      raw: rawTitle.trim(),
      ...parsed,
    });
  }
  return seeds;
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

// Consume the whole minute group before interpreting any outer plan syntax.
function minuteParts(title) {
  if (!title.startsWith("{") || !title.endsWith("}")) return null;
  const parts = [];
  let offset = 1;
  for (const raw of title.slice(1, -1).split("/")) {
    const numMatch = /(\d+)m$/.exec(raw);
    if (!numMatch || numMatch.index <= 0) return null;
    const stem = raw.slice(0, numMatch.index);
    if (stem.endsWith("-")) return null;
    const labelMatch = /^([^\s#+/{}]+)(#[^\s#+/{}]+)?$/.exec(stem);
    if (!labelMatch) return null;
    const [, rawName, tag = ""] = labelMatch;
    const vq = stripTitleVarAndQuote(rawName);
    if (!vq.title || /^\d+$/.test(vq.title)) return null;
    const minutes = Number(numMatch[1]);
    if (!Number.isSafeInteger(minutes) || minutes < 1) return null;
    parts.push({
      title: vq.title,
      varDef: vq.varDef,
      varDefRaw: vq.varDefRaw,
      disambigQuoteRaw: vq.disambigQuoteRaw,
      varRef: vq.varRef,
      varRefRaw: vq.varRefRaw,
      varRefSep: vq.varRefSep,
      varRefSub: vq.varRefSub,
      inlineCategory: tag.slice(1) || null,
      durationMin: minutes,
      offset,
      length: raw.length,
      tagLength: tag.length,
    });
    offset += raw.length + 1;
  }
  return parts;
}

function splitDualSubProjectTitle(title) {
  const text = String(title || "").trim();
  if (text.startsWith("{")) return null;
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

function expandEvents(events, dayBaseAbs, warnings) {
  const expanded = [];
  for (const ev of events) {
    const parts = Array.isArray(ev.minuteParts) ? ev.minuteParts : minuteParts(ev.title);
    const pair = parts ? null : splitDualSubProjectTitle(ev.title);
    if (!parts && (!pair || ev.durationMin < 2)) {
      if (ev.minuteParts !== undefined) {
        const cleanEv = { ...ev };
        delete cleanEv.minuteParts;
        expanded.push(cleanEv);
      } else {
        expanded.push(ev);
      }
      continue;
    }
    const items = parts || [
      { title: pair[0], durationMin: Math.floor(ev.durationMin / 2) },
      { title: pair[1], durationMin: Math.ceil(ev.durationMin / 2) },
    ];
    const total = items.reduce((sum, item) => sum + item.durationMin, 0);
    if (total > ev.durationMin) {
      warnings.push({ date: ev.originDate, lineNumber: ev.lineNumber, raw: ev.raw,
        hour: Math.floor(((ev.startAbs % 1440 + 1440) % 1440) / 60),
        reason: "分钟构成合计 " + total + " 分钟，超过实际跨度 " + ev.durationMin + " 分钟，已截断至主段终点" });
    }
    const minuteGroup = parts
      ? {
          date: ev.date,
          originDate: ev.originDate,
          lineNumber: ev.lineNumber,
          ...(ev.closeLineNumber != null ? { closeLineNumber: ev.closeLineNumber } : {}),
          raw: ev.raw,
          startAbs: ev.startAbs,
          endAbs: ev.endAbs,
          durationMin: ev.durationMin,
          declaredTotalMin: total,
          titles: parts.map((item) => item.title),
          parts: parts.map((item) => ({ title: item.title, durationMin: item.durationMin })),
          partCategories: parts
            .filter((item) => item.inlineCategory)
            .map((item) => ({ title: item.title, inlineCategory: item.inlineCategory })),
          linkMarker: ev.linkMarker || null,
          inlineCategory: ev.inlineCategory || null,
          planStartMin: ev.planStartMin ?? null,
          planStartAbs: ev.planStartAbs ?? null,
          planStartDelta: ev.planStartDelta ?? null,
          planEndMin: ev.planEndMin ?? null,
          planEndAbs: ev.planEndAbs ?? null,
          planEndDelta: ev.planEndDelta ?? null,
          isInterpolated: Boolean(ev.isInterpolated),
        }
      : null;
    const baseEv = ev.minuteParts !== undefined ? (() => { const copy = { ...ev }; delete copy.minuteParts; return copy; })() : ev;
    let startAbs = ev.startAbs;
    for (const item of items) {
      if (startAbs >= ev.endAbs) break;
      const endAbs = Math.min(ev.endAbs, startAbs + item.durationMin);
      const first = startAbs === ev.startAbs;
      const last = item === items[items.length - 1] || endAbs === ev.endAbs;
      const crossDay = startAbs < dayBaseAbs;
      expanded.push({
        ...baseEv,
        // Only legacy halves share the parent. Minute items own their coverage slices.
        ...(pair ? { sourceTitle: ev.title, sourceEvent: baseEv } : { isMinutePart: true, minuteGroup }),
        title: item.title,
        inlineCategory: item.inlineCategory || ev.inlineCategory,
        startAbs, endAbs, crossDay,
        startMinOfDay: Math.max(0, startAbs - dayBaseAbs),
        endMinOfDay: Math.max(0, endAbs - dayBaseAbs),
        durationMin: endAbs - startAbs,
        startLabel: (crossDay ? "前日 " : "") + formatHHmm(startAbs),
        endLabel: (endAbs < dayBaseAbs ? "前日 " : "") + formatHHmm(endAbs),
        // The plan belongs to the outer interval, including any trailing blank.
        planStartMin: first ? ev.planStartMin : null,
        planStartAbs: first ? ev.planStartAbs : null,
        planStartDelta: first ? ev.planStartDelta : null,
        planEndMin: last ? ev.planEndMin : null,
        planEndAbs: last ? ev.planEndAbs : null,
        planEndDelta: last ? ev.planEndDelta : null,
      });
      startAbs = endAbs;
    }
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

  const vq = stripTitleVarAndQuote(text);

  return {
    title: vq.title,
    varDef: vq.varDef,
    varDefRaw: vq.varDefRaw,
    disambigQuoteRaw: vq.disambigQuoteRaw,
    varRef: vq.varRef,
    varRefRaw: vq.varRefRaw,
    varRefSep: vq.varRefSep,
    varRefSub: vq.varRefSub,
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
  if (body.startsWith("{")) {
    const end = body.indexOf("}");
    const title = body.slice(0, end + 1);
    const parts = minuteParts(title);
    if (!parts) return { reason: "分钟构成格式有误，须写为 {事项名#分类正整数m/事项名正整数m}" };
    // A single placeholder keeps internal tags, punctuation and numbers opaque.
    const outer = splitActualSuffix("}" + body.slice(end + 1));
    if (outer.reason) return outer;
    if (outer.title !== "}" || outer.varDef || outer.varRef || outer.disambigQuoteRaw) {
      return { reason: "分钟构成后缀格式有误" };
    }
    return { ...outer, title, minuteParts: parts };
  }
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
  if (!suffix.title.endsWith(arrow) || suffix.title.includes("#") || suffix.varDef || suffix.disambigQuoteRaw) {
    return { reason: arrow + " 须紧跟事项名称，位于计划时间和标签之前" };
  }
  const beforeArrow = suffix.title.slice(0, -1);
  const vq = stripTitleVarAndQuote(beforeArrow);
  return {
    ...suffix,
    upRef: arrow === "↑",
    downRef: arrow === "↓",
    title: vq.title,
    varDef: vq.varDef,
    varDefRaw: vq.varDefRaw,
    disambigQuoteRaw: vq.disambigQuoteRaw,
    varRef: vq.varRef,
    varRefRaw: vq.varRefRaw,
    varRefSep: vq.varRefSep,
    varRefSub: vq.varRefSub,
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

function parseReconcileSpec(inner, innerOffset) {
  if (typeof inner !== "string") return null;
  if (/\s|[{}]/.test(inner)) return null;
  if (inner === "") {
    return {
      items: [],
      hintEntries: [],
      transformEntries: [],
      sepOffset: null,
      varDefWarning: null,
      specError: null,
    };
  }

  let sepIdx = -1;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === ";" || ch === "；") {
      if (sepIdx !== -1) {
        return {
          items: [],
          hintEntries: [],
          transformEntries: [],
          sepOffset: null,
          varDefWarning: null,
          specError: "收账占位花括号内最多允许一个分号分隔优先级区与替换区",
        };
      }
      sepIdx = i;
    }
  }

  const sections =
    sepIdx >= 0
      ? [
          { zone: "priority", text: inner.slice(0, sepIdx), offset: innerOffset },
          { zone: "transform", text: inner.slice(sepIdx + 1), offset: innerOffset + sepIdx + 1 },
        ]
      : [{ zone: "mixed", text: inner, offset: innerOffset }];

  const items = [];
  const hintEntries = [];
  const transformEntries = [];
  let varDefWarning = null;
  let specError = null;

  const parseOperand = (rawOperand, opOffset) => {
    if (!rawOperand || /^\d+m$/.test(rawOperand) || /(?:^|\D)0m$|-\d+m$/.test(rawOperand) || /[#{}↑↓/+]/.test(rawOperand)) {
      return null;
    }
    const vq = stripTitleVarAndQuote(rawOperand);
    if (!vq.title) return null;
    if (vq.varDef && !varDefWarning) {
      varDefWarning = "不允许在收账占位内定义变量 " + vq.varDefRaw;
    }
    return {
      ...vq,
      offset: opOffset,
      length: rawOperand.length,
    };
  };

  for (const sec of sections) {
    if (!sec.text) continue;
    const rawParts = sec.text.split(/[,，]/);
    let cursor = sec.offset;
    for (const part of rawParts) {
      const partOffset = cursor;
      cursor += part.length + 1;
      if (!part) {
        specError = specError || "收账占位花括号内存在空条目";
        continue;
      }
      if (/^\d+m$/.test(part) || /(?:^|\D)0m$|-\d+m$/.test(part) || /[#{}↑↓/]/.test(part)) {
        return null;
      }

      // Check rename / blank arrow (`A>B`, `A→B`, `A>+`, `A→+`)
      let arrowIdx = -1;
      let arrowCount = 0;
      for (let i = 0; i < part.length; i++) {
        if (part[i] === ">" || part[i] === "→") {
          if (arrowIdx === -1) arrowIdx = i;
          arrowCount++;
        }
      }
      if (arrowCount > 1) {
        specError = specError || `替换指令「${part}」格式有误`;
        continue;
      }
      if (arrowIdx >= 0) {
        const srcRaw = part.slice(0, arrowIdx);
        const dstRaw = part.slice(arrowIdx + 1);
        if (!srcRaw || !dstRaw || srcRaw.startsWith("-") || srcRaw.startsWith("=")) {
          specError = specError || `替换指令「${part}」缺少源事项或目标事项`;
          continue;
        }
        if (dstRaw === "+") {
          const targetEntry = parseOperand(srcRaw, partOffset);
          if (!targetEntry) {
            specError = specError || `留空指令「${part}」事项名格式有误`;
            continue;
          }
          transformEntries.push({
            op: "blank",
            raw: part,
            offset: partOffset,
            length: part.length,
            opSpans: [{ from: partOffset + arrowIdx, to: partOffset + part.length }],
            targetEntry,
          });
          continue;
        }
        if (dstRaw.startsWith("-") || dstRaw.startsWith("=")) {
          specError = specError || `替换指令「${part}」目标事项格式有误`;
          continue;
        }
        const sourceEntry = parseOperand(srcRaw, partOffset);
        const targetEntry = parseOperand(dstRaw, partOffset + arrowIdx + 1);
        if (!sourceEntry || !targetEntry) {
          specError = specError || `替换指令「${part}」事项名格式有误`;
          continue;
        }
        transformEntries.push({
          op: "rename",
          raw: part,
          offset: partOffset,
          length: part.length,
          opSpans: [{ from: partOffset + arrowIdx, to: partOffset + arrowIdx + 1 }],
          sourceEntry,
          targetEntry,
        });
        continue;
      }

      // Check blank prefix `-A`
      if (part.startsWith("-")) {
        const dstRaw = part.slice(1);
        if (!dstRaw || dstRaw.startsWith("-") || dstRaw.startsWith("=")) {
          specError = specError || `留空指令「${part}」缺少事项名`;
          continue;
        }
        const targetEntry = parseOperand(dstRaw, partOffset + 1);
        if (!targetEntry) {
          specError = specError || `留空指令「${part}」事项名格式有误`;
          continue;
        }
        transformEntries.push({
          op: "blank",
          raw: part,
          offset: partOffset,
          length: part.length,
          opSpans: [{ from: partOffset, to: partOffset + 1 }],
          targetEntry,
        });
        continue;
      }

      // Check refine prefix `=A:子` or `=A:子:二级`
      if (part.startsWith("=")) {
        const dstRaw = part.slice(1);
        if (!dstRaw || dstRaw.startsWith("-") || dstRaw.startsWith("=")) {
          specError = specError || `细化指令「${part}」缺少目标事项`;
          continue;
        }
        const targetEntry = parseOperand(dstRaw, partOffset + 1);
        if (!targetEntry) {
          specError = specError || `细化指令「${part}」目标事项格式有误`;
          continue;
        }
        if (!/[:：]/.test(targetEntry.title)) {
          specError = specError || `细化指令「${part}」须包含子事项冒号（如 =主事项:子事项）`;
          continue;
        }
        transformEntries.push({
          op: "refine",
          raw: part,
          offset: partOffset,
          length: part.length,
          opSpans: [{ from: partOffset, to: partOffset + 1 }],
          targetEntry,
        });
        continue;
      }

      // Plain priority hint entry
      if (sec.zone === "transform") {
        specError = specError || `分号右侧「${part}」须使用替换或留空指令（-A、=A:子、A>B）`;
        continue;
      }
      const entry = parseOperand(part, partOffset);
      if (!entry) return null;
      items.push(entry.title);
      hintEntries.push(entry);
    }
  }

  return {
    items,
    hintEntries,
    transformEntries,
    sepOffset: sepIdx >= 0 ? innerOffset + sepIdx : null,
    varDefWarning,
    specError,
  };
}

function parseReconcilePlaceholder(raw, hour) {
  let m = /^int\{([^{}\s]*)\}$/.exec(raw);
  if (m) {
    const spec = parseReconcileSpec(m[1], 4);
    if (!spec) return null;
    const err = spec.specError || spec.varDefWarning || null;
    return {
      kind: "warning",
      isBareInt: true,
      isReconcilePlaceholder: true,
      placeholderKind: "bare-int",
      placeholderInvalid: Boolean(err),
      actualRaw: "int",
      actualStartMin: null,
      actualEndMin: null,
      priorityHints: spec.items,
      hintEntries: spec.hintEntries,
      transformEntries: spec.transformEntries,
      sepOffset: spec.sepOffset,
      varDefWarning: err,
      hour,
      raw,
      reason: err || "待收账优先级占位 int",
    };
  }
  m = /^([0-5]\d)\.([0-5]\d)\{([^{}\s]*)\}$/.exec(raw);
  if (m) {
    const actualRaw = m[1] + "." + m[2];
    const spec = parseReconcileSpec(m[3], actualRaw.length + 1);
    if (!spec) return null;
    const err = spec.specError || spec.varDefWarning || null;
    return {
      kind: "warning",
      isBareInt: false,
      isReconcilePlaceholder: true,
      placeholderKind: "range",
      placeholderInvalid: Boolean(err),
      actualRaw,
      actualStartMin: Number(m[1]),
      actualEndMin: Number(m[2]),
      priorityHints: spec.items,
      hintEntries: spec.hintEntries,
      transformEntries: spec.transformEntries,
      sepOffset: spec.sepOffset,
      varDefWarning: err,
      hour,
      raw,
      reason: err || "待收账时段占位",
    };
  }
  m = /^\.([0-5]\d)\{([^{}\s]*)\}$/.exec(raw);
  if (m) {
    const actualRaw = "." + m[1];
    const spec = parseReconcileSpec(m[2], actualRaw.length + 1);
    if (!spec) return null;
    const err = spec.specError || spec.varDefWarning || null;
    return {
      kind: "warning",
      isBareInt: false,
      isReconcilePlaceholder: true,
      placeholderKind: "end",
      placeholderInvalid: Boolean(err),
      actualRaw,
      actualStartMin: null,
      actualEndMin: Number(m[1]),
      priorityHints: spec.items,
      hintEntries: spec.hintEntries,
      transformEntries: spec.transformEntries,
      sepOffset: spec.sepOffset,
      varDefWarning: err,
      hour,
      raw,
      reason: err || "待收账时段占位",
    };
  }
  m = /^([0-5]\d)\{([^{}\s]*)\}$/.exec(raw);
  if (m) {
    const actualRaw = m[1];
    const spec = parseReconcileSpec(m[2], actualRaw.length + 1);
    if (!spec) return null;
    const err = spec.specError || spec.varDefWarning || null;
    return {
      kind: "warning",
      isBareInt: false,
      isReconcilePlaceholder: true,
      placeholderKind: "open",
      placeholderInvalid: Boolean(err),
      actualRaw,
      actualStartMin: Number(m[1]),
      actualEndMin: null,
      priorityHints: spec.items,
      hintEntries: spec.hintEntries,
      transformEntries: spec.transformEntries,
      sepOffset: spec.sepOffset,
      varDefWarning: err,
      hour,
      raw,
      reason: err || "待收账时段占位",
    };
  }
  return null;
}

function parseEventToken(token, hour) {
  const raw = String(token || "").trim();
  if (!raw) return null;

  if (raw === "int") {
    return {
      kind: "warning",
      isBareInt: true,
      isReconcilePlaceholder: true,
      placeholderKind: "bare-int",
      placeholderInvalid: false,
      actualRaw: "int",
      actualStartMin: null,
      actualEndMin: null,
      priorityHints: [],
      hintEntries: [],
      transformEntries: [],
      sepOffset: null,
      hour,
      raw,
      reason: "空插值时间戳，缺少事项名称",
    };
  }
  const intMatch = RE_INTERPOLATED_EVENT.exec(raw);
  if (intMatch) {
    const split = splitCompanionSegments(intMatch[1]);
    if (split.reason) {
      const placeholder = parseReconcilePlaceholder(raw, hour);
      if (placeholder) return placeholder;
      return { kind: "warning", hour, raw, reason: split.reason };
    }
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
    const suffix = raw.startsWith("{") ? splitActualSuffix(raw) : splitPlanSuffix(raw);
    if (suffix.title && suffix.planRaw) return { kind: "plan-only", hour, raw, ...suffix };
  }

  // Omitted-start minute group `{A10m/B5m}` (inherits previous closed event's end time, replacing `mm{...}` / `int{...}`)
  if (raw.startsWith("{")) {
    const split = splitCompanionSegments(raw);
    if (!split.reason && !split.isCompanionOnly && split.main?.minuteParts?.length) {
      return {
        kind: "interpolated",
        implicitBrace: true,
        hour,
        raw,
        actualRaw: "",
        ...split.main,
        ...(split.companions.length ? { companions: split.companions } : {}),
      };
    }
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
  if (split.reason) {
    if (!legacyDot && rest.startsWith("{")) {
      const placeholder = parseReconcilePlaceholder(raw, hour);
      if (placeholder) return placeholder;
      // An unfinished mm{... still owns its closing point while the user types.
      if (actualStartMin != null && actualEndMin == null) {
        return {
          kind: "warning", hour, raw, actualRaw, actualStartMin, actualEndMin,
          isReconcilePlaceholder: true, placeholderKind: "open", placeholderInvalid: true,
          reason: split.reason,
        };
      }
    }
    return { kind: "warning", hour, raw, reason: split.reason };
  }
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
  const expectedTitle = /\d'$/.test(s) ? s.slice(0, -1) : s;
  const parsed = parseEventToken("00" + s, 8);
  if (
    !parsed ||
    parsed.kind !== "event" ||
    parsed.title !== expectedTitle ||
    parsed.planStartMin != null ||
    parsed.planEndMin != null ||
    parsed.linkMarker != null ||
    parsed.inlineCategory != null ||
    parsed.varDef != null ||
    parsed.varRef != null
  ) {
    return { valid: false, reason: "短名结尾会触发规划时间或标签歧义" };
  }
  return { valid: true, reason: "" };
}

function formatTimelineShortName(name) {
  const s = String(name || "").trim();
  if (!s) return "";
  const roundTrips = (candidate, expected) => {
    const parsed = parseEventToken("00" + candidate, 8);
    return Boolean(
      parsed &&
        parsed.kind === "event" &&
        parsed.title === expected &&
        parsed.planStartMin == null &&
        parsed.planEndMin == null &&
        parsed.linkMarker == null &&
        parsed.inlineCategory == null &&
        parsed.varDef == null &&
        parsed.varRef == null
    );
  };
  if (/\d$/.test(s)) {
    const quoted = s + "'";
    if (roundTrips(quoted, s)) return quoted;
  }
  if (roundTrips(s, s)) return s;
  const quoted = s + "'";
  if (roundTrips(quoted, s)) return quoted;
  return s;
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
  const quoteLen = (part.disambigQuoteRaw || "").length;
  if (quoteLen > 0) cursor += quoteLen;
  let varDefSpan = null;
  const varDefLen = (part.varDefRaw || "").length;
  if (varDefLen > 0) {
    varDefSpan = { from: cursor, to: cursor + varDefLen };
    cursor += varDefLen;
  }
  const varRefLen = (part.varRefRaw || "").length;
  const varRefSpan = varRefLen > 0 ? { from: titleFrom, to: titleFrom + varRefLen } : null;
  const varSpan = varDefSpan || varRefSpan;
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
    minuteSpans: part.minuteParts?.map((item) => {
      const from = titleFrom + item.offset;
      const itemTitleTo = from + item.title.length;
      const itemQuoteLen = (item.disambigQuoteRaw || "").length;
      const itemVarDefFrom = itemTitleTo + itemQuoteLen;
      const itemVarDefLen = (item.varDefRaw || "").length;
      const itemVarDefSpan = itemVarDefLen > 0 ? { from: itemVarDefFrom, to: itemVarDefFrom + itemVarDefLen } : null;
      const itemVarRefLen = (item.varRefRaw || "").length;
      const itemVarRefSpan = itemVarRefLen > 0 ? { from, to: from + itemVarRefLen } : null;
      const tagFrom = itemVarDefFrom + itemVarDefLen;
      const durationFrom = tagFrom + item.tagLength;
      return {
        item,
        title: item.title,
        varRef: item.varRef || null,
        varRefRaw: item.varRefRaw || "",
        varRefSep: item.varRefSep || "",
        varRefSub: item.varRefSub || "",
        varDef: item.varDef || null,
        varDefRaw: item.varDefRaw || "",
        inlineCategory: item.inlineCategory,
        titleSpan: { from, to: itemTitleTo },
        mainTitleSpan: { from, to: from + extractMainTitle(item.title).length },
        varRefSpan: itemVarRefSpan,
        varDefSpan: itemVarDefSpan,
        varSpan: itemVarDefSpan || itemVarRefSpan,
        tagSpan: item.tagLength ? { from: tagFrom, to: durationFrom } : null,
        durationSpan: { from: durationFrom, to: from + item.length },
      };
    }),
    titleSpan: { from: titleFrom, to: titleTo },
    mainTitleSpan: { from: titleFrom, to: titleFrom + extractMainTitle(part.title).length },
    varRefSpan,
    varDefSpan,
    varSpan,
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
      minuteSpans: spans.minuteSpans,
      titleSpan: spans.titleSpan,
      mainTitleSpan: spans.mainTitleSpan,
      varRefSpan: spans.varRefSpan,
      varDefSpan: spans.varDefSpan,
      varSpan: spans.varSpan,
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
      tokens.push({ ...parsed, span, pairedSpans: buildSuffixSpans(parsed, from), planSpan: span });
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
        minuteSpans: mainSpans.minuteSpans,
        titleSpan: mainSpans.titleSpan,
        mainTitleSpan: mainSpans.mainTitleSpan,
        varRefSpan: mainSpans.varRefSpan,
        varDefSpan: mainSpans.varDefSpan,
        varSpan: mainSpans.varSpan,
        markerSpan: mainSpans.markerSpan,
        upRefSpan: mainSpans.upRefSpan,
        downRefSpan: mainSpans.downRefSpan,
        planSpan: mainSpans.planSpan,
        tagSpan: mainSpans.tagSpan,
        ...(companions.length ? { companions } : {}),
      });
    } else if (parsed.isReconcilePlaceholder || parsed.isBareInt) {
      const makeHintSpan = (entry) => {
        const hFrom = from + entry.offset;
        const hTitleTo = hFrom + entry.title.length;
        const hVarRefLen = (entry.varRefRaw || "").length;
        const hVarDefFrom = hTitleTo + (entry.disambigQuoteRaw || "").length;
        const hVarDefLen = (entry.varDefRaw || "").length;
        return {
          entry,
          title: entry.title,
          varRef: entry.varRef || null,
          varRefRaw: entry.varRefRaw || "",
          varRefSep: entry.varRefSep || "",
          varRefSub: entry.varRefSub || "",
          titleSpan: { from: hFrom, to: hTitleTo },
          mainTitleSpan: { from: hFrom, to: hFrom + extractMainTitle(entry.title).length },
          varRefSpan: hVarRefLen > 0 ? { from: hFrom, to: hFrom + hVarRefLen } : null,
          varDefSpan: hVarDefLen > 0 ? { from: hVarDefFrom, to: hVarDefFrom + hVarDefLen } : null,
        };
      };
      const hintSpans = [];
      const opSpans = [];
      if (parsed.sepOffset != null) {
        opSpans.push({ from: from + parsed.sepOffset, to: from + parsed.sepOffset + 1 });
      }
      for (const entry of parsed.hintEntries || []) {
        hintSpans.push(makeHintSpan(entry));
      }
      for (const tr of parsed.transformEntries || []) {
        for (const os of tr.opSpans || []) {
          opSpans.push({ from: from + os.from, to: from + os.to });
        }
        if (tr.sourceEntry) hintSpans.push(makeHintSpan(tr.sourceEntry));
        if (tr.targetEntry) hintSpans.push(makeHintSpan(tr.targetEntry));
      }
      const actualLen = (parsed.actualRaw || "int").length;
      tokens.push({
        ...parsed,
        span,
        actualSpan: { from, to: from + actualLen },
        ...(hintSpans.length ? { hintSpans } : {}),
        ...(opSpans.length ? { opSpans } : {}),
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
  const taskVarDefs = extractTaskVarDefs(lines, section);
  if (taskVarDefs.length) {
    Object.defineProperty(result, "taskVarDefs", {
      value: taskVarDefs,
      enumerable: false,
      writable: true,
      configurable: true,
    });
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
    varMap: new Map(),
    resolvedTitles: new Map(),
    resolvedMinuteParts: new Map(),
  };
}

function hasVarAnnotation(part) {
  if (!part) return false;
  if (part.varDef || part.varRef) return true;
  if (part.minuteParts?.some((mp) => mp.varDef || mp.varRef)) return true;
  if (part.hintEntries?.some((he) => he.varDef || he.varRef)) return true;
  if (
    part.transformEntries?.some(
      (te) =>
        te.sourceEntry?.varDef ||
        te.sourceEntry?.varRef ||
        te.targetEntry?.varDef ||
        te.targetEntry?.varRef
    )
  ) {
    return true;
  }
  return false;
}

function resolveTimelinePairs(hourLines, options = {}) {
  if (!Array.isArray(hourLines) || !hourLines.length) {
    if (Array.isArray(hourLines?.taskVarDefs) && hourLines.taskVarDefs.length) {
      const { date, dayIndex, prior } = resolvePriorContext(options);
      const { upPairs, downPairs, claimedMarkedKeys, varMap, resolvedTitles, resolvedMinuteParts } =
        parseTimelineRows({ date, dayIndex }, hourLines, null, prior);
      return { upPairs, downPairs, claimedMarkedKeys, varMap, resolvedTitles, resolvedMinuteParts };
    }
    return emptyTimelinePairs();
  }
  const hasCandidate =
    Boolean(hourLines.taskVarDefs?.length) ||
    hourLines.some((row) =>
      row.tokens.some(
        (tok) =>
          tok.upRef ||
          tok.downRef ||
          tok.linkMarker ||
          tok.kind === "close-only" ||
          tok.isReconcilePlaceholder ||
          hasVarAnnotation(tok) ||
          tok.companions?.some((c) => c.upRef || c.downRef || c.linkMarker || hasVarAnnotation(c)) ||
          (tok.kind === "warning" && (RE_BARE_RANGE.test(tok.raw) || RE_BARE_START.test(tok.raw)))
      )
    );
  if (!hasCandidate) return emptyTimelinePairs();
  const { date, dayIndex, prior } = resolvePriorContext(options);
  const { upPairs, downPairs, claimedMarkedKeys, varMap, resolvedTitles, resolvedMinuteParts } =
    parseTimelineRows({ date, dayIndex }, hourLines, null, prior);
  return { upPairs, downPairs, claimedMarkedKeys, varMap, resolvedTitles, resolvedMinuteParts };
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

const PROTECTED_FREE_DIRS = new Set(["自由笔记", "notes", "可能箱", "屏幕时间"]);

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

function applyBodyTimestamp(content, _cursor, now) {
  const fm = extractFrontmatter(content);
  const section = findTimelineSection(fm.lines, fm.endLine);
  const stamp = formatClockHHmm(now);
  const lines = fm.lines;
  const lastIdx = Math.max(0, lines.length - 1);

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

  const bodyStart = bodyStartLine(section, fm.endLine);
  if (bodyStart <= lastIdx) {
    // Always target the end of the body; if it ends inside an unfinished fence, insert before the fence.
    const { unclosedAt } = scanBodyStamps(lines, bodyStart, lastIdx);
    if (unclosedAt != null) {
      const pos = { line: unclosedAt, ch: 0 };
      return {
        blocked: false,
        edits: [{ from: pos, to: pos, text: stamp + "\n" }],
        cursorLine: unclosedAt,
        cursorCh: stamp.length,
      };
    }
  }

  // Always append to the latest line in body (independent of cursor position)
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
  const resolvedMinuteParts =
    (closingToken && closingToken.minuteParts) || pendingOpen.minuteParts || null;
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
      ...(resolvedMinuteParts ? { minuteParts: resolvedMinuteParts } : {}),
      linkMarker,
      inlineCategory,
      startAbs: pendingOpen.startAbs,
      endAbs,
      startMinOfDay: startOfDay,
      endMinOfDay: endOfDay,
      durationMin: duration,
      crossDay,
      hasReliableStart: true,
      ...(pendingOpen.isImplicitBrace ? { isInterpolated: true } : {}),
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
function createPlanSlots(hourLines, dayBaseAbs, getTitle = (t) => t?.title || "", getMinuteParts = (t) => t?.minuteParts || null) {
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
        title: getTitle(tok),
        minuteParts: getMinuteParts(tok),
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

function createUpRefMatcher(slots, dayBaseAbs, previousNight, consumedPlans, getTitle = (t) => t?.title || "") {
  const byRefToken = new Map();
  const byPlanToken = new Map();
  const today = [...slots].sort((a, b) => b.hourBase - a.hourBase);

  function match(pool, refLine, refToken) {
    const available = pool.filter((slot) =>
      slot.hourBase < dayBaseAbs + refLine.hour * 60 && !consumedPlans.has(slot.planToken));
    const title = getTitle(refToken);
    let hit = title ? available.find((slot) => slot.title === title) : available[0];
    if (!hit && title && !/[:：]/.test(title)) {
      hit = available.find((slot) => extractMainTitle(slot.title) === title);
    }
    if (!hit) return null;
    let start = hit;
    if (hit.planStartAbs == null && hit.planEndAbs != null) {
      const before = (slot) => slot.title === hit.title && comparePlanSlots(slot, hit) < 0;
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
      ...hit, refLine, refToken, title: hit.title,
      minuteParts: hit.minuteParts || start.minuteParts || null,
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
function createDownRefMatcher(slots, dayBaseAbs, consumedPlans, getTitle = (t) => t?.title || "") {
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
    const title = isBare ? "" : getTitle(refToken);
    let hit = title ? available.find((slot) => slot.title === title) : available[0];
    if (!hit && title && !/[:：]/.test(title)) {
      hit = available.find((slot) => extractMainTitle(slot.title) === title);
    }
    if (!hit) return null;

    const plan = hit.planToken;
    let end = hit;
    if (hit.planStartAbs != null && hit.planEndAbs == null) {
      const nextSameTitle = available.find(
        (slot) => comparePlanSlots(slot, hit) > 0 && slot.title === hit.title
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
      title: hit.title,
      minuteParts: hit.minuteParts || end.minuteParts || null,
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
  let companionWriteSeq = Number.isSafeInteger(prior.companionWriteSeq) ? prior.companionWriteSeq : 0;
  let openSeq = 0;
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
      activeBareIntHint?.placeholderKind !== "open" &&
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
  const events = [];
  const closedByNextStart = new Set();
  const warnings = [];
  const intHints = [];
  // Token identity distinguishes repeated placeholders on the same line.
  const placeholderHints = new Map();
  const skippedTokens = new Set();
  const addPlaceholderHint = (token, hint) => {
    // Even a rejected directive can delimit a neighboring slot. Keep that
    // boundary internally without advertising it as a writable placeholder.
    placeholderHints.set(token, hint);
    if (!skippedTokens.has(token)) intHints.push(hint);
  };
  let lastMainWasToday = false;
  let activeBareIntHint = null;
  const closeActiveBareIntHint = (nextStartAbs) => {
    if (!activeBareIntHint) return;
    if (nextStartAbs != null && nextStartAbs >= activeBareIntHint.startAbs) {
      const endLabel = (nextStartAbs < dayBaseAbs ? "前日 " : "") + formatHHmm(nextStartAbs);
      const durationMin = nextStartAbs - activeBareIntHint.startAbs;
      activeBareIntHint.endAbs = nextStartAbs;
      activeBareIntHint.endLabel = endLabel;
      activeBareIntHint.durationMin = durationMin;
      activeBareIntHint.rangeLabel = `${activeBareIntHint.startLabel}–${endLabel}（${formatDuration(durationMin)}）`;
      activeBareIntHint.reason = `对应时段 ${activeBareIntHint.rangeLabel}`;
    }
    activeBareIntHint = null;
  };
  const dropActiveBareIntHint = () => {
    activeBareIntHint = null;
  };

  // Day-scoped variable symbol table: tasks (top-to-bottom) -> hour lines (top-to-bottom,
  // left-to-right: main -> brace minuteParts left-to-right -> companions). Never inherited across days.
  const varMap = new Map();
  const resolvedTitles = new Map();
  const resolvedMinuteParts = new Map();
  const resolveSinglePartVars = (part, meta, allowDefine = true) => {
    if (!part) return "";
    let resolved = part.title || "";
    if (part.varRef) {
      if (varMap.has(part.varRef)) {
        resolved = varMap.get(part.varRef) + (part.varRefSep ? part.varRefSep + part.varRefSub : "");
      } else {
        warnings.push({
          date: doc.date,
          lineNumber: meta.lineNumber,
          hour: meta.hour,
          raw: meta.raw,
          reason: (meta.isTask ? "待办引用了未定义的当日变量 " : "引用了未定义的当日变量 ") + part.varRefRaw,
        });
      }
    }
    if (allowDefine && part.varDef) {
      if (varMap.has(part.varDef)) {
        warnings.push({
          date: doc.date,
          lineNumber: meta.lineNumber,
          hour: meta.hour,
          raw: meta.raw,
          reason: "当日变量 " + part.varDefRaw + " 重复定义，已保留首次定义「" + varMap.get(part.varDef) + "」",
        });
      } else if (resolved) {
        varMap.set(part.varDef, resolved);
      }
    }
    resolvedTitles.set(part, resolved);
    return resolved;
  };
  const resolvePartOrMinuteVars = (part, meta) => {
    if (!part) return;
    if (Array.isArray(part.minuteParts) && part.minuteParts.length) {
      const nextParts = part.minuteParts.map((mp) => {
        const title = resolveSinglePartVars(mp, meta, true);
        return { ...mp, title };
      });
      resolvedMinuteParts.set(part, nextParts);
      resolvedTitles.set(part, part.title);
      return;
    }
    resolveSinglePartVars(part, meta, true);
  };
  for (const seed of hourLines?.taskVarDefs || []) {
    resolveSinglePartVars(seed, { lineNumber: seed.lineNumber, hour: null, raw: seed.raw, isTask: true }, true);
  }
  for (const hl of hourLines) {
    for (const tok of hl.tokens) {
      const meta = { lineNumber: hl.lineNumber, hour: hl.hour, raw: tok.raw, isTask: false };
      if (tok.kind === "event" || tok.kind === "interpolated" || tok.kind === "plan-only") {
        resolvePartOrMinuteVars(tok, meta);
        if (Array.isArray(tok.companions)) {
          for (const comp of tok.companions) resolvePartOrMinuteVars(comp, meta);
        }
      } else if (tok.kind === "companion-event") {
        if (Array.isArray(tok.companions)) {
          for (const comp of tok.companions) resolvePartOrMinuteVars(comp, meta);
        }
      } else if (tok.isReconcilePlaceholder || tok.isBareInt) {
        const warningCount = warnings.length;
        if (Array.isArray(tok.hintEntries)) {
          for (const entry of tok.hintEntries) {
            resolveSinglePartVars(entry, meta, false);
          }
        }
        if (Array.isArray(tok.transformEntries)) {
          for (const tr of tok.transformEntries) {
            if (tr.sourceEntry) resolveSinglePartVars(tr.sourceEntry, meta, false);
            if (tr.targetEntry) resolveSinglePartVars(tr.targetEntry, meta, false);
          }
        }
        if (warnings.length > warningCount) skippedTokens.add(tok);
      }
    }
  }
  const getTitle = (obj) => (obj ? (resolvedTitles.get(obj) ?? obj.title ?? "") : "");
  const getMinuteParts = (obj) => (obj ? (resolvedMinuteParts.get(obj) ?? obj.minuteParts ?? null) : null);

  const consumedPlans = new Set();
  const slots = createPlanSlots(hourLines, dayBaseAbs, getTitle, getMinuteParts);
  const up = createUpRefMatcher(slots, dayBaseAbs, prior.night || [], consumedPlans, getTitle);
  const down = createDownRefMatcher(slots, dayBaseAbs, consumedPlans, getTitle);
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
      const tokTitle = getTitle(tok);
      const key = tokTitle + "\0" + tok.linkMarker;
      let slot = todayMarkedMap.get(key);
      if (!slot) {
        slot = {
          date: doc.date,
          lineNumber: hl.lineNumber,
          hour: hl.hour,
          title: tokTitle,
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
    lastMainWasToday = true;
    if (lastEndAbs == null || endAbs >= lastEndAbs) {
      lastEndAbs = endAbs;
      producedEndAbs = endAbs;
      if (hl && token) setLastEndSource(endAbs, hl, token);
    }
    recordTime(endAbs);
    firstEventSeen = true;
  };
  const resolveCompanionRefs = (compSpec, hl, tokIdx, refStartAbs, refEndAbs, closingOnly = false) => {
    const cUp = compSpec.upRef ? up.lookup(hl, compSpec) : null;
    const cDown = compSpec.downRef ? down.lookup(hl, tokIdx, compSpec, { isBare: false }) : null;
    const baseTitle = getTitle(compSpec);
    const baseParts = getMinuteParts(compSpec);
    const resolvedTitle = cUp ? cUp.title : cDown ? cDown.title : baseTitle;
    const resolvedParts = cUp ? cUp.minuteParts : cDown ? cDown.minuteParts : baseParts;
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
    const effectiveSpec =
      resolvedTitle !== compSpec.title || resolvedParts !== compSpec.minuteParts
        ? { ...compSpec, title: resolvedTitle, ...(resolvedParts ? { minuteParts: resolvedParts } : {}) }
        : compSpec;
    const cMarked = cUp || cDown ? null : lookupMarkedPlan(effectiveSpec, refStartAbs, { refEndAbs, closingOnly });
    return { effectiveSpec, cUp, cDown, cMarked };
  };
  const openCompanionItem = (compSpec, startAbs, hl, token, tokIdx, opts = {}) => {
    const rowBaseAbs = dayBaseAbs + hl.hour * 60;
    const { effectiveSpec, cUp, cDown, cMarked } = resolveCompanionRefs(compSpec, hl, tokIdx, startAbs, null, false);
    if (!effectiveSpec.title) return;
    commitRefs(cUp, cDown, cMarked);
    const linked = cUp || cDown || cMarked;
    const writeSeq = opts.writeSeq ?? ++companionWriteSeq;
    pendingCompanions.push({
      upPair: cUp,
      downPair: cDown,
      markedPlan: cMarked,
      date: doc.date,
      dayIndex: doc.dayIndex,
      lineNumber: hl.lineNumber,
      hour: hl.hour,
      title: effectiveSpec.title,
      ...(effectiveSpec.minuteParts ? { minuteParts: effectiveSpec.minuteParts } : {}),
      linkMarker: effectiveSpec.linkMarker || null,
      ...resolvePlanFields(effectiveSpec, linked, rowBaseAbs),
      startAbs,
      planStartAbs: effectiveSpec.planStartMin != null
        ? rowBaseAbs + effectiveSpec.planStartMin
        : linked?.planStartAbs ?? null,
      writeSeq,
      attachedOpenId: opts.attachedOpenId || null,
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
    const writeSeq = opts.writeSeq ?? ++companionWriteSeq;
    events.push({
      date: doc.date,
      originDate: crossDay ? inheritedPrevDate || doc.date : doc.date,
      lineNumber: opts.lineNumber ?? hl.lineNumber,
      title: effectiveSpec.title,
      ...(effectiveSpec.minuteParts ? { minuteParts: effectiveSpec.minuteParts } : {}),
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
      writeSeq,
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
    recordTime(endAbs);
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
    if (openComp.attachedOpenId && pendingOpen && openComp.attachedOpenId === pendingOpen.openId && hl) {
      if (hl.lineNumber !== pendingOpen.lineNumber) {
        pendingOpen._attachedCloseLine = Math.max(pendingOpen._attachedCloseLine ?? -1, hl.lineNumber);
      } else if (token?.span?.to != null) {
        pendingOpen.tokenSpanEnd = Math.max(pendingOpen.tokenSpanEnd ?? 0, token.span.to);
      }
    }
    events.push({ ...finalized.event, isCompanion: true, writeSeq: openComp.writeSeq ?? ++companionWriteSeq });
    recordTime(endAbs);
    return true;
  };
  const closeAttachedCompanions = (openId, endAbs, hl, token) => {
    if (!openId) return;
    let i = 0;
    while (i < pendingCompanions.length) {
      if (pendingCompanions[i].attachedOpenId === openId) {
        const closed = closeCompanionAt(i, endAbs, hl, token, null, 0);
        if (!closed) i++;
      } else {
        i++;
      }
    }
  };
  const findMatchingCompanionIndex = (compSpec) => {
    const targetTitle = getTitle(compSpec);
    for (let i = pendingCompanions.length - 1; i >= 0; i--) {
      const c = pendingCompanions[i];
      const markerOk = !c.linkMarker || !compSpec.linkMarker || c.linkMarker === compSpec.linkMarker;
      if (markerOk && c.title === targetTitle) return i;
    }
    if (targetTitle && !/[:：]/.test(targetTitle)) {
      for (let i = pendingCompanions.length - 1; i >= 0; i--) {
        const c = pendingCompanions[i];
        const markerOk = !c.linkMarker || !compSpec.linkMarker || c.linkMarker === compSpec.linkMarker;
        if (markerOk && extractMainTitle(c.title) === targetTitle) return i;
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
      ...(pendingInt.minuteParts ? { minuteParts: pendingInt.minuteParts } : {}),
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
      for (const compEntry of pendingInt.companions) {
        emitClosedCompanionItem(
          compEntry.spec,
          pendingInt.startAbs,
          nextStartAbs,
          { lineNumber: pendingInt.lineNumber, hour: pendingInt.hour },
          { raw: pendingInt.raw },
          pendingInt.tokIdx || 0,
          { isInterpolated: true, lineNumber: pendingInt.lineNumber, writeSeq: compEntry.writeSeq }
        );
      }
    }
    markDownPairClosed(pendingInt.downPair, nextStartAbs);
    advanceEndAnchorFromMain(nextStartAbs, null, null);
    pendingInt = null;
    return true;
  };
  // Only warnings emitted while this open is pending interrupt its trailing gap.
  let warningsAtOpen = warnings.length;
  const closePendingOpenByNextStart = (nextStartAbs, nextLineNumber, fallbackWarnReason, hl = null, token = null) => {
    if (!pendingOpen) return;
    const closedOpenId = pendingOpen.openId || null;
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
      // If an open minute group (`{...}`) ends earlier than the next explicit start,
      // its trailing blank is fillable by inserting a bare close `.mm` before `int`.
      const openParts = Array.isArray(pendingOpen.minuteParts)
        ? pendingOpen.minuteParts
        : minuteParts(pendingOpen.title);
      // A synthetic close would also end every still-attached companion early.
      if (
        openParts?.length &&
        !pendingOpen._gapInterrupted &&
        warnings.length === warningsAtOpen &&
        !(closedOpenId && pendingCompanions.some((comp) => comp.attachedOpenId === closedOpenId))
      ) {
        const declaredTotal = openParts.reduce((sum, item) => sum + item.durationMin, 0);
        const braceEndAbs = pendingOpen.startAbs + declaredTotal;
        if (
          declaredTotal > 0 &&
          braceEndAbs < nextStartAbs &&
          braceEndAbs >= dayBaseAbs &&
          nextStartAbs <= dayBaseAbs + 1440
        ) {
          const braceEndMinOfDay = braceEndAbs - dayBaseAbs;
          const braceEndHour = Math.floor(braceEndMinOfDay / 60);
          const braceEndMinute = braceEndMinOfDay % 60;
          const sameAsOpenHour =
            pendingOpen.dayIndex === doc.dayIndex &&
            pendingOpen.lineNumber != null &&
            braceEndHour === pendingOpen.hour &&
            !(pendingOpen._attachedCloseLine > pendingOpen.lineNumber);
          const sameAsNextHour = Boolean(hl && token && braceEndHour === hl.hour);
          if (sameAsOpenHour && sameAsNextHour) {
            intGapAnchors.push({
              startMin: braceEndMinOfDay,
              endMin: nextStartAbs - dayBaseAbs,
              prevLine: pendingOpen.lineNumber,
              prevHour: pendingOpen.hour,
              prevTokenEnd: pendingOpen.tokenSpanEnd ?? null,
              nextLine: hl.lineNumber,
              nextHour: hl.hour,
              nextTokenFrom: token.span ? token.span.from : null,
              existingBareInt: null,
              closeMinute: braceEndMinute,
            });
          } else if (sameAsOpenHour) {
            intGapAnchors.push({
              startMin: braceEndMinOfDay,
              endMin: nextStartAbs - dayBaseAbs,
              prevLine: pendingOpen.lineNumber,
              prevHour: pendingOpen.hour,
              prevTokenEnd: pendingOpen.tokenSpanEnd ?? null,
              nextLine: hl ? hl.lineNumber : null,
              nextHour: hl ? hl.hour : null,
              nextTokenFrom: token?.span ? token.span.from : null,
              existingBareInt: null,
              closeMinute: braceEndMinute,
            });
          } else if (sameAsNextHour) {
            intGapAnchors.push({
              startMin: braceEndMinOfDay,
              endMin: nextStartAbs - dayBaseAbs,
              prevLine: null,
              prevHour: null,
              prevTokenEnd: null,
              nextLine: hl.lineNumber,
              nextHour: hl.hour,
              nextTokenFrom: token.span ? token.span.from : null,
              existingBareInt: null,
              closeMinute: braceEndMinute,
            });
          }
        }
      }
      if (closedOpenId) {
        closeAttachedCompanions(
          closedOpenId,
          nextStartAbs,
          hl || { lineNumber: nextLineNumber, hour: Math.floor(((nextStartAbs - dayBaseAbs) % 1440 + 1440) % 1440 / 60) },
          token || { raw: pendingOpen.raw }
        );
      }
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
          for (const comp of comps) {
            emitClosedCompanionItem(comp, startAbs, endAbs, hl, token, tokIdx);
          }
          continue;
        }
        if (token.actualStartMin != null && token.actualEndMin == null) {
          const startAbs = lineBaseAbs + token.actualStartMin;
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
              recordTime(endAbs);
              warnings.push({
                date: doc.date,
                lineNumber: hl.lineNumber,
                hour: hl.hour,
                raw: token.raw,
                reason: "找不到对应的未闭合伴随事项",
              });
            }
          }
          continue;
        }
        continue;
      }

      let parsed =
        token.kind === "event" || token.kind === "interpolated"
          ? {
              ...token,
              title: getTitle(token),
              ...(getMinuteParts(token) ? { minuteParts: getMinuteParts(token) } : {}),
            }
          : token;
      let downPair = null;

      // Every main start must pass this guard before pairing, closing or moving anchors.
      const bareRange = parsed.kind === "warning" && RE_BARE_RANGE.exec(parsed.raw);
      const bareStart = parsed.kind === "warning" && !bareRange && RE_BARE_START.exec(parsed.raw);
      if (activeBareIntHint) {
        const explicitStart = parsed.actualStartMin ?? (bareRange || bareStart)?.[1];
        let conflict;
        if (explicitStart != null && lineBaseAbs + Number(explicitStart) < activeBareIntHint.startAbs) {
          conflict = "开始时间早于占位起点，存在时间重叠";
        } else if (parsed.kind === "interpolated" ||
            (parsed.kind === "event" && parsed.actualStartMin == null && parsed.actualEndMin != null)) {
          conflict = "前一条待收账占位尚未闭合，请先闭合占位再省略事项起点";
        } else if (parsed.kind === "close-only" && lineBaseAbs + parsed.endMin < activeBareIntHint.startAbs) {
          conflict = "结束时间早于占位起点，存在时间重叠";
        }
        if (conflict) {
          skippedTokens.add(token);
          warnings.push({
            date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
            reason: conflict + "（已跳过，未改写前序锚点）",
          });
          continue;
        }
      }

      // 1) Bare timestamps try sequential downward pairing after overlap guard.
      if (parsed.kind === "warning") {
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
              ...(downPair.minuteParts ? { minuteParts: downPair.minuteParts } : {}),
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
            closeActiveBareIntHint(sAbs);
            if (pendingInt) {
              resolvePendingInt(sAbs);
            }
            closePendingOpenByNextStart(
              sAbs,
              hl.lineNumber,
              "前一条跨小时事项未写结束时间，已被新事项覆盖",
              hl,
              token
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
              ...(downPair.minuteParts ? { minuteParts: downPair.minuteParts } : {}),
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
          if (parsed.isReconcilePlaceholder || parsed.isBareInt) {
            if (parsed.varDefWarning || parsed.placeholderInvalid) {
              skippedTokens.add(token);
              warnings.push({
                date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
                reason: parsed.varDefWarning || parsed.reason,
              });
              // An invalid open still consumes .mm, but never becomes a writable hint.
              if (parsed.placeholderKind !== "open") continue;
            }
            const pKind = parsed.placeholderKind || "bare-int";
            if (pKind === "range") {
              const sAbs = lineBaseAbs + parsed.actualStartMin;
              const eAbs = lineBaseAbs + parsed.actualEndMin;
              if (eAbs <= sAbs) {
                warnings.push({
                  date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
                  reason: "待收账时段结束时间须晚于开始时间（已跳过，未改写前序锚点）",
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
              recordIntGapAnchor(sAbs, hl, token);
              closeActiveBareIntHint(sAbs);
              if (pendingInt) resolvePendingInt(sAbs);
              closePendingOpenByNextStart(
                sAbs,
                hl.lineNumber,
                "前一条跨小时事项未写结束时间，已被新事项覆盖",
                hl,
                token
              );
              const startLabel = formatHHmm(sAbs);
              const endLabel = formatHHmm(eAbs);
              const durationMin = eAbs - sAbs;
              const rangeLabel = `${startLabel}–${endLabel}（${formatDuration(durationMin)}）`;
              addPlaceholderHint(token, {
                date: doc.date,
                lineNumber: hl.lineNumber,
                hour: hl.hour,
                raw: parsed.raw,
                placeholderKind: "range",
                startAbs: sAbs,
                endAbs: eAbs,
                startLabel,
                endLabel,
                durationMin,
                rangeLabel,
                reason: `对应时段 ${rangeLabel}`,
                priorityHints: Array.isArray(parsed.priorityHints) ? [...parsed.priorityHints] : [],
              });
              advanceEndAnchorFromMain(eAbs, hl, token);
              recordTime(eAbs);
              continue;
            }
            if (pKind === "open") {
              const sAbs = lineBaseAbs + parsed.actualStartMin;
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
              recordIntGapAnchor(sAbs, hl, token);
              closeActiveBareIntHint(sAbs);
              if (pendingInt) resolvePendingInt(sAbs);
              closePendingOpenByNextStart(
                sAbs,
                hl.lineNumber,
                "前一条跨小时事项未写结束时间，已被新事项覆盖",
                hl,
                token
              );
              markLastEndInterrupted();
              const startLabel = formatHHmm(sAbs);
              const hint = {
                date: doc.date,
                lineNumber: hl.lineNumber,
                hour: hl.hour,
                raw: parsed.raw,
                placeholderKind: "open",
                startAbs: sAbs,
                endAbs: null,
                startLabel,
                endLabel: null,
                durationMin: null,
                rangeLabel: `${startLabel} 起`,
                reason: `对应时段 ${startLabel} 起`,
                priorityHints: Array.isArray(parsed.priorityHints) ? [...parsed.priorityHints] : [],
              };
              addPlaceholderHint(token, hint);
              activeBareIntHint = hint;
              recordTime(sAbs);
              continue;
            }
            if (pKind === "end") {
              if (pendingOpen || pendingInt || activeBareIntHint) {
                markLastEndInterrupted();
                warnings.push({
                  date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
                  reason: pendingOpen
                    ? "待收账终点占位之前缺少已结束的前序事项"
                    : "连续出现待收账占位，缺少带明确时间的后续事项",
                });
                continue;
              }
              let startAbs;
              if (lastMainWasToday && lastMainEndAbs != null) {
                startAbs = lastMainEndAbs;
              } else if (!lastMainWasToday && hl.hour === 0 && lastMainEndAbs != null) {
                startAbs = lastMainEndAbs;
              } else {
                startAbs = lineBaseAbs;
              }
              const eAbs = lineBaseAbs + parsed.actualEndMin;
              if (eAbs <= startAbs) {
                warnings.push({
                  date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
                  reason: "待收账终点时间早于或等于前序结束时间（已跳过，未改写前序锚点）",
                });
                continue;
              }
              const startLabel = (startAbs < dayBaseAbs ? "前日 " : "") + formatHHmm(startAbs);
              const endLabel = formatHHmm(eAbs);
              const durationMin = eAbs - startAbs;
              const rangeLabel = `${startLabel}–${endLabel}（${formatDuration(durationMin)}）`;
              addPlaceholderHint(token, {
                date: doc.date,
                lineNumber: hl.lineNumber,
                hour: hl.hour,
                raw: parsed.raw,
                placeholderKind: "end",
                startAbs,
                endAbs: eAbs,
                startLabel,
                endLabel,
                durationMin,
                rangeLabel,
                reason: `对应时段 ${rangeLabel}`,
                priorityHints: Array.isArray(parsed.priorityHints) ? [...parsed.priorityHints] : [],
              });
              advanceEndAnchorFromMain(eAbs, hl, token);
              recordTime(eAbs);
              continue;
            }
            if (pendingOpen || pendingInt || activeBareIntHint) {
              markLastEndInterrupted();
              warnings.push({
                date: doc.date, lineNumber: hl.lineNumber, hour: hl.hour, raw: parsed.raw,
                reason: pendingOpen
                  ? "int 之前缺少已结束的前序事项"
                  : "连续出现 int，缺少带明确开始时间的后续事项",
              });
              continue;
            }
            if (
              lastEndSource &&
              lastEndSource.abs === lastEndAbs &&
              !pendingBareInt &&
              token.span
            ) {
              pendingBareInt = { lineNumber: hl.lineNumber, ch: token.span.to };
            } else {
              markLastEndInterrupted();
            }
            let startAbs;
            if (lastMainWasToday && lastMainEndAbs != null) {
              startAbs = lastMainEndAbs;
            } else if (!lastMainWasToday && hl.hour === 0 && lastMainEndAbs != null) {
              startAbs = lastMainEndAbs;
            } else {
              startAbs = lineBaseAbs;
            }
            const startLabel = (startAbs < dayBaseAbs ? "前日 " : "") + formatHHmm(startAbs);
            const hint = {
              date: doc.date,
              lineNumber: hl.lineNumber,
              hour: hl.hour,
              raw: parsed.raw,
              placeholderKind: "bare-int",
              startAbs,
              endAbs: null,
              startLabel,
              endLabel: null,
              durationMin: null,
              rangeLabel: `${startLabel} 起`,
              reason: `对应时段 ${startLabel} 起`,
              priorityHints: Array.isArray(parsed.priorityHints) ? [...parsed.priorityHints] : [],
            };
            addPlaceholderHint(token, hint);
            activeBareIntHint = hint;
            continue;
          }
          markLastEndInterrupted();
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

      // 2) Isolated bare close (`.mm` / `mm.`) closes an active open placeholder (`mm{...}`)
      //    first (preventing false downward plan claiming), otherwise pairs downward ONLY when no `pendingOpen` awaits closure.
      if (parsed.kind === "close-only" && !pendingOpen) {
        if (activeBareIntHint?.placeholderKind === "open") {
          const endAbs = dayBaseAbs + hl.hour * 60 + parsed.endMin;
          closeActiveBareIntHint(endAbs);
          advanceEndAnchorFromMain(endAbs, hl, token);
          recordTime(endAbs);
          continue;
        }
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
            ...(downPair.minuteParts ? { minuteParts: downPair.minuteParts } : {}),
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
        if (parsed.title || retryUp || retryDown) {
          pendingInt.upPair = null;
          pendingInt.downPair = null;
          upPair = retryUp;
          downPair = retryDown;
        } else {
          up.commit(savedUp);
          down.commit(savedDown);
        }
      }
      if (upPair) {
        parsed = { ...parsed, title: upPair.title, ...(upPair.minuteParts ? { minuteParts: upPair.minuteParts } : {}) };
      } else if (downPair && token.downRef) {
        parsed = { ...parsed, title: downPair.title, ...(downPair.minuteParts ? { minuteParts: downPair.minuteParts } : {}) };
      }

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
        dropActiveBareIntHint();
        if (parsed.implicitBrace) {
          if (pendingInt) {
            failPendingInt("连续出现省略起点的事项，缺少带明确开始时间的后续事项");
            markLastEndInterrupted();
            warnings.push({
              date: doc.date,
              lineNumber: hl.lineNumber,
              hour: hl.hour,
              raw: parsed.raw,
              reason: "省略开始时间的分钟构成之前缺少已结束的前序事项",
            });
            continue;
          }
          if (pendingOpen || lastEndAbs == null) {
            warnings.push({
              date: doc.date,
              lineNumber: hl.lineNumber,
              hour: hl.hour,
              raw: parsed.raw,
              reason: "省略开始时间的分钟构成之前缺少已结束的前序事项",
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
          const startAbs = lastEndAbs;
          const crossDayStart = startAbs < dayBaseAbs;
          const markedPlan = upPair || downPair ? null : lookupMarkedPlan(parsed, startAbs);
          commitRefs(upPair, downPair, markedPlan);
          const linkedOpenPlan = upPair || downPair || markedPlan;
          const openId = `${doc.date || doc.dayIndex}#${++openSeq}`;
          const openObj = {
            openId,
            _gapAnchor: null,
            isImplicitBrace: true,
            tokenSpanEnd: token.span ? token.span.to : null,
            upPair,
            downPair,
            markedPlan,
            date: crossDayStart ? (inheritedPrevDate || doc.date) : doc.date,
            dayIndex: crossDayStart ? Math.floor(startAbs / 1440) : doc.dayIndex,
            lineNumber: hl.lineNumber,
            hour: hl.hour,
            title: parsed.title,
            ...(parsed.minuteParts ? { minuteParts: parsed.minuteParts } : {}),
            linkMarker: parsed.linkMarker || null,
            ...resolvePlanFields(parsed, linkedOpenPlan, lineBaseAbs),
            startAbs,
            planStartAbs: parsed.planStartMin != null
              ? lineBaseAbs + parsed.planStartMin
              : linkedOpenPlan?.planStartAbs ?? null,
            raw: parsed.raw,
          };
          pendingOpen = openObj;
          producedOpen = openObj;
          warningsAtOpen = warnings.length;
          markLastEndInterrupted();
          recordTime(startAbs);
          firstEventSeen = true;
          if (parsed.companions?.length) {
            for (const comp of parsed.companions) {
              openCompanionItem(comp, startAbs, hl, token, tokIdx, { attachedOpenId: openId });
            }
          }
          continue;
        }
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
          ...(parsed.minuteParts ? { minuteParts: parsed.minuteParts } : {}),
          linkMarker: parsed.linkMarker || null,
          companions: parsed.companions
            ? parsed.companions.map((spec) => ({ spec, writeSeq: ++companionWriteSeq }))
            : null,
          ...resolvePlanFields(parsed, linkedIntPlan, lineBaseAbs),
          raw: parsed.raw,
        };
        continue;
      }

      if (parsed.kind === "close-only") {
        dropActiveBareIntHint();
        if (pendingInt) {
          failPendingInt("int 之后必须是带明确开始时间的事项");
        }
        const endAbs = dayBaseAbs + hl.hour * 60 + parsed.endMin;
        if (pendingOpen) {
          const closedOpenId = pendingOpen.openId || null;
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
            if (closedOpenId) closeAttachedCompanions(closedOpenId, endAbs, hl, token);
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
        closeActiveBareIntHint(nextStartAbs);
        if (pendingInt) {
          resolvePendingInt(nextStartAbs);
        }
        closePendingOpenByNextStart(
          nextStartAbs,
          hl.lineNumber,
          "前一条跨小时事项未写结束时间，已被新事项覆盖",
          hl,
          token
        );
        const markedPlan = upPair || downPair ? null : lookupMarkedPlan(parsed, nextStartAbs);
        commitRefs(upPair, downPair, markedPlan);
        const linkedOpenPlan = upPair || downPair || markedPlan;
        const openId = `${doc.date || doc.dayIndex}#${++openSeq}`;
        const openObj = {
          openId,
          _gapAnchor: openedGapAnchor,
          tokenSpanEnd: token.span ? token.span.to : null,
          upPair,
          downPair,
          markedPlan,
          date: doc.date,
          dayIndex: doc.dayIndex,
          lineNumber: hl.lineNumber,
          hour: hl.hour,
          title: parsed.title,
          ...(parsed.minuteParts ? { minuteParts: parsed.minuteParts } : {}),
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
        warningsAtOpen = warnings.length;
        markLastEndInterrupted();
        recordTime(openObj.startAbs);
        firstEventSeen = true;
        if (parsed.companions?.length) {
          for (const comp of parsed.companions) {
            openCompanionItem(comp, nextStartAbs, hl, token, tokIdx, { attachedOpenId: openId });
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
        closeActiveBareIntHint(startAbs);
        if (pendingInt) {
          resolvePendingInt(startAbs);
        }

        // A3: only close/invalidate pendingOpen after validation succeeds
        closePendingOpenByNextStart(startAbs, hl.lineNumber, "未写结束时间，已被后续闭合事项中止", hl, token);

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
          ...(parsed.minuteParts ? { minuteParts: parsed.minuteParts } : {}),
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
            emitClosedCompanionItem(comp, startAbs, endAbs, hl, token, tokIdx);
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
        const closedOpenId = pendingOpen.openId || null;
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
              emitClosedCompanionItem(comp, finalized.event.startAbs, endAbs, hl, token, tokIdx);
            }
          }
        }
        if (closedOpenId) closeAttachedCompanions(closedOpenId, endAbs, hl, token);
        continue;
      }

      const hadPendingInt = Boolean(pendingInt);
      dropActiveBareIntHint();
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
        ...(parsed.minuteParts ? { minuteParts: parsed.minuteParts } : {}),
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
            });
          }
        }
      }
    }
  }

  dropActiveBareIntHint();
  if (pendingInt) {
    failPendingInt("int 之后缺少带开始时间的后续事项");
  }

  // The next day starts a fresh warning list. Preserve interruptions across midnight.
  if (producedOpen && warnings.length > warningsAtOpen) producedOpen._gapInterrupted = true;
  const expandedEvents = expandEvents(events, dayBaseAbs, warnings);
  // Keep source order for simultaneous companions, before sorting into
  // canonical start-time order (matching parseMultiDayLogs).
  const companionOrigins = logicalEvents(expandedEvents.filter((ev) => ev.isCompanion));
  expandedEvents.sort(
    (a, b) =>
      a.startAbs - b.startAbs ||
      Number(Boolean(a.isCompanion)) - Number(Boolean(b.isCompanion)) ||
      a.endAbs - b.endAbs
  );

  const markedPlans = new Map();
  const claimedMarkedKeys = new Set();
  for (const [key, entry] of todayMarkedMap) {
    if (consumedPlans.has(entry)) claimedMarkedKeys.add(key);
    else markedPlans.set(key, entry);
  }
  return {
    events: expandedEvents, sourceEvents: events, companionOrigins, closedByNextStart, warnings, intHints, latestTimelineMin, intGapAnchors, upPairs: up.pairs, downPairs: down.pairs,
    claimedMarkedKeys, varMap, resolvedTitles, resolvedMinuteParts, placeholderHints, skippedTokens,
    carry: {
      dayIndex: doc.dayIndex, date: doc.date, endAbs: producedEndAbs,
      mainEndAbs: producedMainEndAbs,
      open: producedOpen,
      companions: pendingCompanions.map((item) => ({ ...item })),
      companionWriteSeq,
      markedPlans, night: up.remainingNight(),
    },
  };
}

function parseMultiDayLogs(dayFiles, options = {}) {
  const normalized = (dayFiles || [])
    .filter((f) => !isProtectedFreeZonePath(f.path))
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
  let previous;
  let globalCompanionWriteSeq = 0;
  for (const doc of normalized) {
    const section = findTimelineSection(doc.lines, doc.fmEndLine);
    const hourLines = extractHourLines(doc.lines, section);
    const prior = previous?.dayIndex === doc.dayIndex - 1
      ? { ...previous, companionWriteSeq: Math.max(previous.companionWriteSeq ?? 0, globalCompanionWriteSeq) }
      : { companionWriteSeq: globalCompanionWriteSeq };
    const { events, warnings, intHints, latestTimelineMin, intGapAnchors, carry } =
      parseTimelineRows(doc, hourLines, null, prior);
    globalCompanionWriteSeq = carry.companionWriteSeq ?? globalCompanionWriteSeq;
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
      intHints,
      intGapAnchors,
      openAtDayEnd: carry.open,
    });
  }

  if (typeof options?.transformDayEvents === "function") {
    for (const day of days) {
      const transformed = options.transformDayEvents(day);
      if (Array.isArray(transformed)) day.events = transformed;
    }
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
    // Stack layer order: later-written companion sits on top and covers earlier-written ones.
    // Both halves of a dual companion share the owner's writeSeq.
    (a, b) =>
      (b.owner.writeSeq ?? 0) - (a.owner.writeSeq ?? 0) ||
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
    const { downPairs: crossHourPairs, upPairs, claimedMarkedKeys, resolvedTitles } = resolveTimelinePairs(hourLines, {
      date: formatDateKey(dt),
      prior: options.prior,
      prevDays: options.prevDays,
      prevContent: options.prevContent,
      prevDate: options.prevDate,
    });
    const isLinkedMarkerPlan = (item) =>
      item.kind === "plan-only" &&
      Boolean(item.linkMarker) &&
      claimedMarkedKeys.has((resolvedTitles?.get(item) || item.title) + "\0" + item.linkMarker);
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
  const anchor =
    (parsed.intGapAnchors || []).find(
      (item) => item.startMin === gap.startMin && item.endMin === gap.endMin
    ) ||
    (parsed.intGapAnchors || []).find(
      (item) => item.startMin <= gap.startMin && item.endMin >= gap.endMin
    );
  if (!anchor) {
    const isMiddleGap = gap.startMin > 0 && gap.endMin < 1440;
    return {
      content,
      edits: [],
      blocked: true,
      reason: isMiddleGap
        ? "该空白时段位于已闭合花括号或不可直接切分的区间内，无法自动插入 int。"
        : "该空白时段缺少前后相邻事项，无法插入 int 时间戳。",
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

  const insertToken =
    anchor.closeMinute != null
      ? `.${String(anchor.closeMinute).padStart(2, "0")}  int`
      : "int";
  let cursorLine;
  let cursorCh;
  let before;
  let after;

  if (anchor.prevLine != null && anchor.prevLine === anchor.nextLine && anchor.nextTokenFrom != null) {
    cursorLine = anchor.nextLine;
    before = lines[cursorLine];
    const leftTrimmed = before.slice(0, anchor.nextTokenFrom).trimEnd();
    const rightPart = before.slice(anchor.nextTokenFrom);
    const leftWithInt = leftTrimmed + "  " + insertToken;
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
      const leftWithInt = leftTrimmed + "  " + insertToken;
      after = leftWithInt + "  " + rightPart;
      cursorCh = leftWithInt.length;
    } else {
      const leftTrimmed = before.trimEnd();
      after = leftTrimmed + "  " + insertToken;
      cursorCh = after.length;
    }
  } else if (anchor.nextLine != null && anchor.nextTokenFrom != null) {
    cursorLine = anchor.nextLine;
    before = lines[cursorLine];
    const nextHl = hourLines.find((hl) => hl.lineNumber === cursorLine);
    const leftTrimmed = before.slice(0, anchor.nextTokenFrom).trimEnd();
    const rightPart = before.slice(anchor.nextTokenFrom);
    const sep = nextHl && leftTrimmed.length <= nextHl.hourSpan.to ? " " : "  ";
    const leftWithInt = leftTrimmed + sep + insertToken;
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
  stripTrailingVarMarker,
  parseVarRefPrefix,
  stripTitleVarAndQuote,
  stripTrailingReminder,
  splitTaskPlan,
  extractTaskVarDefs,
  formatEventDisplayTitle,
  validateProjectShortName,
  formatTimelineShortName,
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
  resolveTimelinePairs, stripTrailingLinkMarker, stripTitleVarAndQuote,
  stripTrailingReminder, splitTaskPlan,
  dateKeyToDayIndex, parseEventToken, validateProjectShortName, formatTimelineShortName,
  applyTextEdits, insertLinesEdit, lineEdit, buildTimelineSectionLines,
  parseTimelineRows, parseMultiDayLogs, logicalEvents, resolvePriorContext, formatHHmm,
} = __localRequire("./core/parser.js");

const RE_TAG = /^(?:\[([^\]]+)\]|【([^】]+)】)[ \t]*/;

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

function parseTaskLine(line, date, lineNumber = -1, varMap = null) {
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
  const { title: rawTitle, plan, plans, planSpan: relPlanSpan, rawSuffix } = splitTaskPlan(cleanBody);
  if (!rawTitle.trim()) return null;
  const textOffset = line.length - text.length;
  const titleLeadWs = rawTitle.length - rawTitle.trimStart().length;
  const rawTitleTrimmed = rawTitle.trim();
  const rawTitleStart = textOffset + prefixLength + titleLeadWs;
  const rawTitleEnd = rawTitleStart + rawTitleTrimmed.length;
  const vq = stripTitleVarAndQuote(rawTitleTrimmed);
  if (!vq.title) return null;
  let resolvedTitle = vq.title;
  if (vq.varRef && varMap instanceof Map && varMap.has(vq.varRef)) {
    resolvedTitle = varMap.get(vq.varRef) + (vq.varRefSep ? vq.varRefSep + vq.varRefSub : "");
  }
  if (vq.varDef && varMap instanceof Map && !varMap.has(vq.varDef) && resolvedTitle) {
    varMap.set(vq.varDef, resolvedTitle);
  }
  const varDefSpan = vq.varDefRaw
    ? { from: rawTitleEnd - vq.varDefRaw.length, to: rawTitleEnd }
    : null;
  const varRefSpan = vq.varRefRaw
    ? { from: rawTitleStart, to: rawTitleStart + vq.varRefRaw.length }
    : null;
  const period = kind === "interval" ? fractionPeriod : null;
  const remaining = kind === "interval" ? fractionRemaining : null;
  const countdown = kind === "countdown" ? countdownNum : null;
  const inactive = kind === "countdown" || (kind === "interval" && remaining > 1);
  return {
    lineNumber, status: status.toLowerCase(), statusOffset: indent.length + 3,
    kind, tag: kind === "once" ? "" : tag, period, remaining, countdown, inactive, targetDate,
    title: resolvedTitle, name: normalizeTaskTitle(resolvedTitle),
    varDef: vq.varDef, rawVarSuffix: vq.varDefRaw, disambigQuoteRaw: vq.disambigQuoteRaw,
    varRef: vq.varRef, varRefRaw: vq.varRefRaw,
    varDefSpan, varRefSpan, varSpan: varDefSpan || varRefSpan,
    plan, plans, rawSuffix,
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
  const varMap = new Map();
  const tasks = section.taskLines.map((line) => parseTaskLine(fm.lines[line], date, line, varMap)).filter(Boolean);
  return { fm, section, tasks };
}

function makeTaskLine(task, { keepPlan = true, title = task.title, tag } = {}) {
  const resolvedTag = tag !== undefined ? tag : (task.targetDate || task.tag);
  let quote = task.disambigQuoteRaw || "";
  const varSuffix = task.rawVarSuffix || "";
  const plan = keepPlan
    ? (task.rawSuffix || (task.plan ? task.plan.raw : "")) + (task.rawReminderSuffix || "")
    : "";
  if (
    keepPlan &&
    plan &&
    !quote &&
    !varSuffix &&
    /\d$/.test(title) &&
    /^\s*(?:[1-9]\d?[)）]|[\d.])/.test(plan)
  ) {
    quote = "'";
  }
  return "- [ ] " + (resolvedTag ? "[" + resolvedTag + "] " : "") + title + quote + varSuffix + plan;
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
    const formattedTitle = formatTimelineShortName(task.title);
    if (!validateProjectShortName(formattedTitle).valid) {
      if (task.status === " ") invalid.add(task.title);
      continue;
    }
    const add = task.status === " " ? addDesired : addCompleted;
    for (const seg of plans) {
      const marker = seg.linkMarker || "";
      const prefix = formattedTitle + marker;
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

function normalizePlanTitle(title) {
  return String(title || "").replace(/：/g, ":");
}

function planSlotSuffix(raw, meta) {
  const formattedPrefix = formatTimelineShortName(meta.title) + (meta.linkMarker || "");
  if (raw.startsWith(formattedPrefix)) return raw.slice(formattedPrefix.length);
  const plainPrefix = meta.title + (meta.linkMarker || "");
  if (raw.startsWith(plainPrefix)) return raw.slice(plainPrefix.length);
  return raw.slice(meta.title.length);
}

function planSnapshot(content, date, options = {}) {
  const { fm, section, tasks } = readDiaryTodos(content, date);
  const { hours } = plannedTokens(tasks, date);
  const hourLines = extractHourLines(fm.lines, section);
  const { downPairs: crossHourPairs, upPairs, resolvedTitles } = resolveTimelinePairs(hourLines, {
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
      const tokTitle = normalizePlanTitle(resolvedTitles?.get(token) || token.title);
      for (const [raw, rawMeta] of expected) {
        const meta = normalizeSlotMeta(rawMeta);
        const slot = planSlotSuffix(raw, meta);
        if (
          token.raw === raw ||
          (tokTitle === normalizePlanTitle(meta.title) &&
            (token.linkMarker || "") === (meta.linkMarker || "") &&
            token.planRaw === slot)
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
    if (token.isReconcilePlaceholder) {
      if (token.actualStartMin != null) return { minute: token.actualStartMin, isClose: false };
      if (token.actualEndMin != null) return { minute: token.actualEndMin, isClose: true };
      return null;
    }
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
    Boolean(token.isBareInt) ||
    (Boolean(token.isReconcilePlaceholder) && token.placeholderKind === "end")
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

function intHintMeaning(h) {
  return [h.date, h.lineNumber, h.hour, h.raw, h.placeholderKind || "bare-int", h.startAbs ?? null, h.endAbs ?? null];
}

function timelineMeaning(parsed) {
  const { endAbs, mainEndAbs, open, companions } = parsed.carry;
  // Omit source positions and parser back-references on unfinished items.
  const pending = (item) => item && [
    item.title, item.startAbs, item.linkMarker, item.inlineCategory, item.planStartMin,
    item.planEndMin, item.linkedPlanStartAbs, item.linkedPlanEndAbs, item.raw,
  ];
  // Include writeSeq-ordered companion stack so auto-sort never flips overlapping companion layers.
  const companionStack = [...parsed.sourceEvents]
    .filter((ev) => ev.isCompanion)
    .sort((a, b) => (a.writeSeq ?? 0) - (b.writeSeq ?? 0))
    .map((ev) => [ev.originDate, ev.lineNumber, ev.title, ev.startAbs, ev.endAbs, ev.linkMarker, ev.raw]);
  const pendingCompanionStack = [...companions]
    .sort((a, b) => (a.writeSeq ?? 0) - (b.writeSeq ?? 0))
    .map(pending);
  // The last minute item may end before its enclosing interval. Preserve
  // that original boundary even when every visible item is unchanged.
  const groups = parsed.sourceEvents.filter((ev) => ev.title.startsWith("{"));
  const hints = (parsed.intHints || []).map(intHintMeaning);
  return JSON.stringify([parsed.events, groups, companionStack, endAbs, mainEndAbs, pending(open), pendingCompanionStack, hints]);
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

  // Repairs can recover a rejected hint, but must preserve every existing window.
  if (!containsAll(after.intHints || [], before.intHints || [], (h) => JSON.stringify(intHintMeaning(h)))) return false;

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
  if (rows?.taskVarDefs) {
    Object.defineProperty(draft, "taskVarDefs", {
      value: rows.taskVarDefs,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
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
      const preferLocal = hasCompanion && parsed.intHints.some((h) => h.lineNumber === row.lineNumber) &&
        parsed.warnings.some((w) => w.lineNumber === row.lineNumber);
      for (const keepCompanions of preferLocal ? [true, false] : hasCompanion ? [false, true] : [false]) {
        const candidate = orderHourTokens(row, parsed, keepCompanions);
        if (candidate.every((t, idx) => t === row.tokens[idx])) continue;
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
    const { downPairs, upPairs, claimedMarkedKeys, resolvedTitles } = original;
    // Reuse one-to-one completion matching. A checked occurrence cannot
    // also absorb a later same-name plan, nor can a clipped-away tail.
    let minuteSlots;
    if (original.events?.some((ev) => ev.isMinutePart)) {
      const { records } = buildActiveTaskCompletionRecords(content, date, options, original.events);
      const matchedTasks = records.filter((rec) => rec.task.status === " ").map(({ task, segments }) => ({
        ...task, plan: null, plans: segments.filter((seg) => seg.hasPlan && seg.matchedMinutePart),
      }));
      minuteSlots = plannedTokens(matchedTasks, date).hours;
    }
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
      claimedMarkedKeys.has((resolvedTitles?.get(token) || token.title) + "\0" + token.linkMarker);
    const isUnexecutedPlan = (token) => token.kind === "plan-only" && !pairedPlanTokens.has(token);
    const matchesPlanSlot = (token, raw, rawMeta) => {
      if (!isUnexecutedPlan(token) || upPlans.has(token)) return false;
      const meta = normalizeSlotMeta(rawMeta);
      const slot = planSlotSuffix(raw, meta);
      const tokTitle = normalizePlanTitle(resolvedTitles?.get(token) || token.title);
      return (
        token.raw === raw ||
        (tokTitle === normalizePlanTitle(meta.title) &&
          (token.linkMarker || "") === (meta.linkMarker || "") &&
          token.planRaw === slot)
      );
    };
    return {
      downPairs,
      upPairs,
      resolvedTitles,
      pairedPlanTokens,
      upPlans,
      pairedHours,
      minuteSlots,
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
      resolvedTitles,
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
          resolvedTitles?.get(comp) ||
          comp.title;
        if ((comp.upRef || comp.downRef) && !compTitle) continue;
        if (!comp.minuteParts) actualEvents.push(compTitle === comp.title ? comp : { ...comp, title: compTitle });
      }
    };
    for (const token of row?.tokens ?? []) {
      if (token.kind === "event" || token.kind === "interpolated") {
        if (isReversed(token)) continue;
        const title =
          upPairs.byRefToken.get(token)?.title ||
          downPairs.byRefToken?.get(token)?.title ||
          resolvedTitles?.get(token) ||
          token.title;
        if ((token.upRef || token.downRef) && !title) continue;
        if (!token.minuteParts) actualEvents.push(title === token.title ? token : { ...token, title });
        if (token.companions?.length) pushCompanionActuals(token.companions);
      } else if (token.kind === "companion-event") {
        if (isReversed(token)) continue;
        pushCompanionActuals(token.companions);
      } else if (pairedPlanTokens.has(token) || upPlans.has(token) || isLinkedMarkerPlan(token)) {
        const tokTitle = resolvedTitles?.get(token) || token.title;
        actualEvents.push(tokTitle === token.title ? token : { ...token, title: tokTitle });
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
    const matchedDesired = new Set(ctx.minuteSlots?.get(hour)?.keys());

    // Pass 1: exact (title + linkMarker + planRaw) match against actual events on this hour row
    for (const [raw, rawMeta] of desired) {
      if (matchedDesired.has(raw)) continue;
      const meta = normalizeSlotMeta(rawMeta);
      const metaNormTitle = normalizePlanTitle(meta.title);
      const slot = planSlotSuffix(raw, meta);
      const idx = actualEvents.findIndex((token, i) =>
        !consumedActuals.has(i) &&
        normalizePlanTitle(token.title) === metaNormTitle &&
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
      const metaNormTitle = normalizePlanTitle(meta.title);
      const slot = planSlotSuffix(raw, meta);
      const idx = actualEvents.findIndex((token, i) =>
        !consumedActuals.has(i) &&
        normalizePlanTitle(token.title) === metaNormTitle &&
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
      const metaNormTitle = normalizePlanTitle(meta.title);
      if (row?.tokens.some((token) => matchesPlanSlot(token, raw, meta))) continue;
      const idx = actualEvents.findIndex((token, i) =>
        !consumedActuals.has(i) &&
        normalizePlanTitle(token.title) === metaNormTitle &&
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
    return ev.closeLineNumber != null && !ev.isInterpolated;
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
    .sort(
      (a, b) =>
        a.startAbs - b.startAbs ||
        Number(Boolean(a.isCompanion)) - Number(Boolean(b.isCompanion)) ||
        a.endAbs - b.endAbs
    )
    .map((ev) => ({ ev, ...eventClaimedPlanAbs(ev), consumed: false }));
}

function consumeUnplannedEvent(usableEvents, title, linkMarker) {
  const hit = usableEvents.find(({ consumed, ev }) => !consumed &&
    ev.title === title && (ev.linkMarker || null) === (linkMarker || null));
  if (hit) hit.consumed = true;
  return hit;
}

function buildActiveTaskCompletionRecords(content, date, options = {}, resolvedEvents) {
  const todayIndex = dateKeyToDayIndex(date);
  const { fm, section, tasks } = readDiaryTodos(content, date);
  if (todayIndex == null || !section.found) {
    return { fm, section, tasks, records: [] };
  }

  const todayBaseAbs = todayIndex * 1440;
  const events = resolvedEvents ?? resolveDayClosedEvents(content, date, fm, section, options);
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
      seg.matchedMinutePart = Boolean(hit.ev.isMinutePart);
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
      // A plan edge on a minute group describes only that edge. It
      // cannot conflict with a task that specifies just the opposite edge.
      if (entry.ev.isMinutePart) return false;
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
      seg.matchedMinutePart = Boolean(hit.ev.isMinutePart);
      seg.matchedSig = eventSignature(hit.ev);
      return true;
    }
    return false;
  };

  const matchUnplannedSegment = (seg) => {
    const hit = consumeUnplannedEvent(usableEvents, seg.title, seg.linkMarker);
    if (hit) {
      seg.matched = true;
      seg.matchedMinutePart = Boolean(hit.ev.isMinutePart);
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

  // Explicit plans win. Reserve checked, unplanned occurrences before
  // letting any same-hour or cross-hour fallback use the remaining pool.
  for (const rec of checkedRecords) {
    for (const seg of rec.segments) {
      if (!seg.hasPlan) matchUnplannedSegment(seg);
    }
  }

  // Pass 2: Same-hour or marker-linked fallback for planned segments
  for (const rec of orderedRecords) {
    for (const seg of rec.segments) {
      if (seg.hasPlan && !seg.matched) matchFallbackPlannedSegment(seg, false);
    }
  }

  // Pass 3: An unmarked, unplanned task still makes a cross-hour
  // guess ambiguous after reservation, just as it does for reminders.
  const unmatchedUnmarkedCounts = new Map();
  for (const rec of orderedRecords) {
    for (const seg of rec.segments) {
      if ((seg.hasPlan && seg.matched) || seg.linkMarker) continue;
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

  // Pass 4: Remaining unplanned open tasks (title + optional bare marker, 1-to-1)
  for (const rec of openRecords) {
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
  const delayMs = Number(options.delayMs) > 0 ? Number(options.delayMs) : 0;
  const nowMs = Number.isFinite(options.nowMs) ? Number(options.nowMs) : Date.now();

  for (const rec of records) {
    const entry = prevPending.get(rec.key);
    if (
      entry &&
      Number.isFinite(entry.dueAt) &&
      rec.task.status === " " &&
      rec.completed
    ) {
      if (entry.signature === rec.signature) {
        nextPending.set(rec.key, { dueAt: entry.dueAt, signature: entry.signature });
        completion.set(rec.key, false);
      } else if (delayMs > 0) {
        nextPending.set(rec.key, { dueAt: nowMs + delayMs, signature: rec.signature });
        completion.set(rec.key, false);
      } else {
        completion.set(rec.key, rec.completed);
      }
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
          startMin: seg.start,
          endMin: seg.end,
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
      const mode = hasStart ? "start" : "end";
      const targetMin = hasStart ? seg.start : seg.end;
      candidates.push({
        taskLineNumber: task.lineNumber,
        segIndex,
        title: task.title,
        linkMarker: seg.linkMarker || null,
        displayTitle: seg.linkMarker ? task.title + seg.linkMarker : task.title,
        mode,
        targetMin,
        startMin: seg.start,
        endMin: seg.end,
        leadMinutes: task.reminder?.leadMinutes ?? null,
        completed: false,
      });
    }
  }
  if (!candidates.some((c) => c.leadMinutes != null)) return { date, items: [] };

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
  const openPlanEndAbs =
    openAtDayEnd && openAtDayEnd.date === date
      ? (openAtDayEnd.linkedPlanEndAbs != null
          ? openAtDayEnd.linkedPlanEndAbs
          : openAtDayEnd.planStartMin != null && openAtDayEnd.planEndMin != null
          ? todayBaseAbs + openAtDayEnd.hour * 60 + openAtDayEnd.planEndMin
          : null)
      : null;
  const openIsUsableToday = Boolean(
    openAtDayEnd &&
    openAtDayEnd.date === date &&
    (openPlanStartAbs == null || openPlanStartAbs >= todayBaseAbs) &&
    (openPlanEndAbs == null || openPlanEndAbs >= todayBaseAbs)
  );

  const matchExactPlanSlot = (slot) => {
    const targetAbs = todayBaseAbs + slot.targetMin;
    const startTarget = slot.startMin != null ? todayBaseAbs + slot.startMin : null;
    const endTarget = slot.endMin != null ? todayBaseAbs + slot.endMin : null;
    const isExactMatch = (entry, requireBoth) => {
      if (entry.consumed) return false;
      const ev = entry.ev;
      if (ev.title !== slot.title) return false;
      if (slot.linkMarker ? ev.linkMarker !== slot.linkMarker : Boolean(ev.linkMarker)) return false;
      if (startTarget != null && endTarget != null) {
        if (requireBoth) {
          return entry.startPlanAbs === startTarget && entry.endPlanAbs === endTarget;
        }
        const startHit =
          entry.startPlanAbs === startTarget &&
          (entry.endPlanAbs == null || entry.endPlanAbs === endTarget);
        const endHit =
          entry.endPlanAbs === endTarget &&
          (entry.startPlanAbs == null || entry.startPlanAbs === startTarget);
        return startHit || endHit;
      }
      if (startTarget != null) return entry.startPlanAbs === startTarget;
      if (endTarget != null) return entry.endPlanAbs === endTarget;
      return false;
    };

    const exactEv =
      (startTarget != null && endTarget != null
        ? usableEvents.find((entry) => isExactMatch(entry, true))
        : null) ||
      usableEvents.find((entry) => isExactMatch(entry, false));
    if (exactEv) {
      exactEv.consumed = true;
      return true;
    }
    if (slot.mode === "start" && openIsUsableToday && !openConsumed && openAtDayEnd.title === slot.title) {
      const markerMatch = slot.linkMarker
        ? openAtDayEnd.linkMarker === slot.linkMarker
        : !openAtDayEnd.linkMarker;
      if (
        markerMatch &&
        openPlanStartAbs === targetAbs &&
        (endTarget == null || openPlanEndAbs == null || openPlanEndAbs === endTarget)
      ) {
        openConsumed = true;
        return true;
      }
    }
    return false;
  };

  const matchFallbackSlot = (slot, allowCrossHour) => {
    const targetAbs = todayBaseAbs + slot.targetMin;
    const targetHour = Math.floor(slot.targetMin / 60);
    const startTarget = slot.startMin != null ? todayBaseAbs + slot.startMin : null;
    const endTarget = slot.endMin != null ? todayBaseAbs + slot.endMin : null;
    const startHour = slot.startMin != null ? Math.floor(slot.startMin / 60) : null;
    const endHour = slot.endMin != null ? Math.floor(slot.endMin / 60) : null;

    const hasConflictingExplicitPlan = (entry) => {
      if (startTarget != null && entry.startPlanAbs != null && entry.startPlanAbs !== startTarget) return true;
      if (endTarget != null && entry.endPlanAbs != null && entry.endPlanAbs !== endTarget) return true;
      // A plan edge on a minute group describes only that edge. It
      // cannot conflict with a task that specifies just the opposite edge.
      if (entry.ev.isMinutePart) return false;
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

    const pickEvent = (requireSameHour) =>
      usableEvents.find((entry) => {
        if (entry.consumed) return false;
        const ev = entry.ev;
        if (ev.title !== slot.title) return false;
        if (hasConflictingExplicitPlan(entry)) return false;
        if (!ev.hasReliableStart && entry.startPlanAbs == null && entry.endPlanAbs == null) {
          if (!matchesSameHour(ev, entry)) return false;
        }
        if (slot.linkMarker) return ev.linkMarker === slot.linkMarker;
        if (ev.linkMarker) return false;
        if (!requireSameHour) return true;
        return matchesSameHour(ev, entry);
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
      if (endTarget != null && openPlanEndAbs != null && openPlanEndAbs !== endTarget) return false;
      if (endTarget == null && openPlanEndAbs != null && openPlanStartAbs == null) return false;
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

  // A checked task without a plan still owns one closed occurrence.
  // Pending unplanned tasks also make a cross-hour guess ambiguous.
  for (const slot of checkedUnplanned) {
    consumeUnplannedEvent(usableEvents, slot.title, slot.linkMarker);
  }

  // Pass 2: Only unmatched plans add ambiguity, even when manually checked.
  const countUnmatched = (slot) => {
    if (!slot.linkMarker) {
      unmarkedTitleCounts.set(slot.title, (unmarkedTitleCounts.get(slot.title) || 0) + 1);
    }
  };
  for (const slot of remainingChecked) {
    if (!matchFallbackSlot(slot, false)) countUnmatched(slot);
  }
  for (const cand of candidates) {
    if (cand.completed) continue;
    cand.completed = matchFallbackSlot(cand, false);
    if (!cand.completed) countUnmatched(cand);
  }

  // Pass 3: Cross hours only for the sole remaining unmarked task.
  for (const cand of candidates) {
    if (cand.completed || cand.linkMarker || unmarkedTitleCounts.get(cand.title) !== 1) continue;
    cand.completed = matchFallbackSlot(cand, true);
  }

  const active = [];
  const dupCounts = new Map();
  for (const cand of candidates) {
    if (cand.completed || cand.leadMinutes == null) continue;
    const triggerMin = Math.max(0, cand.targetMin - cand.leadMinutes);
    const targetTime = formatHHmm(cand.targetMin);
    const triggerTime = formatHHmm(triggerMin);
    const baseKey = `${date}|${cand.mode}|${targetTime}|${triggerTime}|${cand.displayTitle}`;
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
      targetTime,
      leadMinutes: cand.leadMinutes,
      triggerMin,
      triggerTime,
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
  closePendingTasks, buildTodayTaskLines, addMonthTasks, planSnapshot, mergePlanSnapshots, reconcilePlans,
  sortActualTokens, sortTimelineHourLines,
  todoCompletionSnapshot, reconcilePendingWithDocument, reconcileTodoAutoComplete, reconcileAutoCompleteAfterEdits,
  reconcilePlansWithAutoComplete,
  collectTodayTodoReminders, formatTodoReminderDigest,
};

  },
  "./core/todo-schedule-cli.js": function(module, exports, __localRequire) {
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isProtectedFreeZonePath, formatDateKey, dateKeyToDayIndex } = __localRequire("./core/parser.js");
const { collectTodayTodoReminders, formatTodoReminderDigest } = __localRequire("./core/todo.js");

function parseArgs(argv) {
  const args = {
    vault: "",
    date: "",
    diaryFolder: "",
  };
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === "--vault" && i + 1 < argv.length) {
      args.vault = argv[++i];
    } else if (cur === "--date" && i + 1 < argv.length) {
      args.date = argv[++i];
    } else if (cur === "--diary-folder" && i + 1 < argv.length) {
      args.diaryFolder = argv[++i];
    }
  }
  return args;
}

function readDiaryFolderFromSettings(vaultRoot) {
  const dataPath = path.join(vaultRoot, ".obsidian", "plugins", "obsidian-journal-timeline", "data.json");
  try {
    if (!fs.existsSync(dataPath)) return "日记";
    const parsed = JSON.parse(fs.readFileSync(dataPath, "utf8").replace(/^\uFEFF/, ""));
    const folder = typeof parsed?.diaryFolder === "string" ? parsed.diaryFolder.trim() : "";
    return folder || "日记";
  } catch (_) {
    return "日记";
  }
}

function shiftDateKey(dateStr, deltaDays) {
  const idx = dateKeyToDayIndex(dateStr);
  if (idx == null) return null;
  const d = new Date((idx + deltaDays) * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function findDiaryFile(vaultRoot, diaryFolder, dateStr) {
  const resolvedVault = path.resolve(vaultRoot);
  const rawFolder = String(diaryFolder || "日记").trim().replace(/\\/g, "/");
  if (/^[a-zA-Z]:/.test(rawFolder)) return null;
  const cleanFolder = rawFolder.replace(/^\/+|\/+$/g, "") || "日记";
  const segments = cleanFolder.split("/").filter(Boolean);
  if (segments.some((seg) => seg === "..")) return null;
  const diaryRoot = path.resolve(resolvedVault, ...segments);
  const relRoot = path.relative(resolvedVault, diaryRoot);
  if (relRoot === ".." || relRoot.startsWith(".." + path.sep) || path.isAbsolute(relRoot)) {
    return null;
  }
  if (isProtectedFreeZonePath(relRoot.replace(/\\/g, "/"))) return null;
  const standardPath = path.join(diaryRoot, dateStr.slice(0, 4), dateStr.slice(5, 7), `${dateStr}.md`);
  if (fs.existsSync(standardPath)) {
    const rel = path.relative(resolvedVault, standardPath).replace(/\\/g, "/");
    if (!isProtectedFreeZonePath(rel)) return standardPath;
  }
  if (!fs.existsSync(diaryRoot)) return null;

  const targetName = `${dateStr}.md`.toLowerCase();
  const matches = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(resolvedVault, full).replace(/\\/g, "/");
      if (isProtectedFreeZonePath(rel)) continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase() === targetName) {
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(full).mtimeMs;
        } catch (_) {}
        matches.push({ full, mtimeMs });
      }
    }
  };
  walk(diaryRoot);
  if (!matches.length) return null;
  matches.sort((a, b) => b.mtimeMs - a.mtimeMs || a.full.localeCompare(b.full));
  return matches[0].full;
}

function runCli(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const rawVault = String(args.vault || process.env.OBSIDIAN_VAULT_PATH || "").trim();
  if (!rawVault) {
    throw new Error("Missing vault path. Pass --vault <path> or set OBSIDIAN_VAULT_PATH.");
  }
  const vaultRoot = path.resolve(rawVault);
  const dateStr = args.date && dateKeyToDayIndex(args.date) != null ? args.date : formatDateKey(new Date());
  const diaryFolder = args.diaryFolder || readDiaryFolderFromSettings(vaultRoot);

  const todayPath = findDiaryFile(vaultRoot, diaryFolder, dateStr);
  if (!todayPath) {
    return {
      date: dateStr,
      diaryPath: null,
      prevPath: null,
      digest: "",
      items: [],
    };
  }

  const todayContent = fs.readFileSync(todayPath, "utf8");
  const prevDate = shiftDateKey(dateStr, -1);
  const prevPath = prevDate ? findDiaryFile(vaultRoot, diaryFolder, prevDate) : null;
  const prevContent = prevPath ? fs.readFileSync(prevPath, "utf8") : undefined;

  const { items } = collectTodayTodoReminders(todayContent, dateStr, {
    path: todayPath,
    prevDate,
    prevContent,
    prevPath: prevPath || "",
  });

  return {
    date: dateStr,
    diaryPath: todayPath,
    prevPath: prevPath || null,
    digest: formatTodoReminderDigest(items),
    items,
  };
}

if (require.main === module) {
  try {
    const out = runCli();
    process.stdout.write(JSON.stringify(out) + "\n");
  } catch (err) {
    process.stderr.write(String(err && err.stack ? err.stack : err) + "\n");
    process.exit(1);
  }
}

module.exports = { runCli, findDiaryFile, shiftDateKey };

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
const __entry = __localRequire("./core/todo-schedule-cli.js");
if (require.main === module) {
  try {
    process.stdout.write(JSON.stringify(__entry.runCli()) + "\n");
  } catch (err) {
    process.stderr.write(String(err && err.stack ? err.stack : err) + "\n");
    process.exit(1);
  }
}
module.exports = __entry;
