"use strict";

const {
  RE_TASK_LINE, extractFrontmatter, findTimelineSection, extractHourLines,
  resolveTimelinePairs, stripTrailingLinkMarker, stripTitleVarAndQuote,
  stripTrailingReminder, splitTaskPlan,
  dateKeyToDayIndex, parseEventToken, validateProjectShortName, formatTimelineShortName,
  applyTextEdits, insertLinesEdit, lineEdit, buildTimelineSectionLines,
  parseTimelineRows, parseMultiDayLogs, logicalEvents, resolvePriorContext, formatHHmm,
} = require("./parser.js");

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
