"use strict";

const { ViewPlugin, Decoration, WidgetType } = require("@codemirror/view");
const { editorInfoField } = require("obsidian");
const { RangeSetBuilder, StateEffect } = require("@codemirror/state");
const hasEditorInfoField = Boolean(editorInfoField);
const {
  findTimelineSection,
  extractHourLines,
  resolveTimelinePairs,
  tokenizeHourLineWithSpans,
  extractFrontmatter,
  formatDateKey,
  RE_BODY_STAMP,
  dateKeyToDayIndex,
  isTimestampProtected,
} = require("../core/parser.js");
const { parseTaskLine, targetCountdown } = require("../core/todo.js");
const { classifyEventTitle } = require("../core/stats.js");

const refreshTimelineDecorationsEffect = StateEffect.define();

const LINE_DECO = Decoration.line({ class: "tj-timeline-line" });
const HOUR_MARK = Decoration.mark({ class: "tj-hour-gutter" });
const RE_MONTH_INDEX_NAME = /^(?:\d{4}-\d{2}-00\s*)?月索引$/;
const RE_MONTH_DAY_LINE = /^(0[1-9]|[12]\d|3[01])(?=$|[\s:：;；])/;
const TOKEN_MARKS = Object.fromEntries([
  "tj-time-actual",
  "tj-time-plan",
  "tj-inline-tag",
  "tj-title-classified",
  "tj-title-unclassified",
  "tj-time-plan tj-title-classified",
  "tj-time-plan tj-title-unclassified",
  "tj-companion-plus",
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

function getDocumentText(doc) {
  if (typeof doc.toString === "function" && doc.toString !== Object.prototype.toString) {
    return doc.toString();
  }
  const arr = [];
  for (let i = 1; i <= doc.lines; i++) {
    arr.push(doc.line(i).text);
  }
  return arr.join("\n");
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

function timelineTokenSpans(row, categories, crossHourPairs, upPairs, resolvedTitles = null) {
  const spans = [];
  const add = (span, cls) => {
    if (span && span.to > span.from) spans.push({ ...span, cls });
  };
  const addTitleHighlight = (item, resolvedTitle) => {
    const cls = classifyEventTitle(resolvedTitle, null, categories, false);
    const titleCls = cls.classified ? "tj-title-classified" : "tj-title-unclassified";
    const highlightFull =
      cls.matchScope === "exact-sub" ||
      cls.matchScope === "exact-sub2" ||
      cls.matchScope === "unclassified-sub2";
    if (item.varRefSpan && item.varRefSpan.to > item.varRefSpan.from) {
      add(item.varRefSpan, "tj-time-plan " + titleCls);
      if (highlightFull && item.titleSpan && item.titleSpan.to > item.varRefSpan.to) {
        add({ from: item.varRefSpan.to, to: item.titleSpan.to }, titleCls);
      }
      return;
    }
    const targetSpan = highlightFull ? (item.titleSpan || item.mainTitleSpan) : (item.mainTitleSpan || item.titleSpan);
    add(targetSpan, titleCls);
  };
  const addPartSpans = (part, refTarget) => {
    const title = part.mainTitleSpan || part.titleSpan;
    if (title && title.to > title.from) {
      if (part.minuteSpans?.length) {
        for (const item of part.minuteSpans) {
          const resolvedTitle = (item.item && resolvedTitles?.get(item.item)) || item.title;
          addTitleHighlight(item, resolvedTitle);
          add(item.varDefSpan, "tj-time-plan");
          if (item.durationSpan) {
            add(item.tagSpan, "tj-inline-tag");
            add(item.durationSpan, "tj-time-actual");
          }
        }
      } else {
        const resolvedTitle =
          upPairs.byRefToken.get(refTarget)?.title ||
          crossHourPairs.byRefToken?.get(refTarget)?.title ||
          resolvedTitles?.get(refTarget) ||
          part.title;
        addTitleHighlight(part, resolvedTitle);
      }
    }
    add(part.varDefSpan, "tj-time-plan");
    add(part.markerSpan || part.upRefSpan || part.downRefSpan, "tj-time-plan");
    add(part.planSpan, "tj-time-plan");
    add(part.tagSpan, "tj-inline-tag");
  };
  for (const tok of row.tokens) {
    if (tok.isReconcilePlaceholder || tok.isBareInt) {
      add(
        tok.actualSpan || { from: tok.span.from, to: tok.span.from + (tok.actualRaw || "int").length },
        "tj-time-actual"
      );
      if (tok.opSpans?.length) {
        for (const os of tok.opSpans) {
          add(os, "tj-time-plan");
        }
      }
      if (tok.hintSpans?.length) {
        for (const hs of tok.hintSpans) {
          const resolvedTitle = (hs.entry && resolvedTitles?.get(hs.entry)) || hs.title;
          addTitleHighlight(hs, resolvedTitle);
          add(hs.varDefSpan, "tj-time-plan");
        }
      }
      continue;
    }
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
    const parts = paired ? tok.pairedSpans : tok;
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
    const fm = extractFrontmatter(getDocumentText(doc));
    const allLines = fm.lines;
    const section = findTimelineSection(allLines, fm.unclosed ? allLines.length - 1 : fm.endLine);
    const taskLines = new Set(section.taskLines);
    const parsedHourLines = extractHourLines(allLines, section);
    const hourLineByNumber = new Map(parsedHourLines.map((row) => [row.lineNumber, row]));
    const today = formatDateKey(new Date());
    const filename = editorInfoField ? view.state.field(editorInfoField, false)?.file?.basename : null;
    const diaryDate = [filename, fm.props.date, today].find((date) => dateKeyToDayIndex(date) != null);
    const prior = typeof getPriorForDate === "function" ? getPriorForDate(diaryDate) : undefined;
    const { downPairs: crossHourPairs, upPairs, resolvedTitles } = resolveTimelinePairs(parsedHourLines, {
      date: diaryDate,
      prior,
    });
    // Pre-scan all task lines across the full document so top-of-file variable definitions remain
    // available even when scrolled out of the editor viewport.
    const taskByLine = new Map();
    const taskVarMap = new Map();
    for (const lineIdx of section.taskLines) {
      const parsedTask = parseTaskLine(allLines[lineIdx], diaryDate, lineIdx, taskVarMap);
      if (parsedTask) taskByLine.set(lineIdx, parsedTask);
    }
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
          const task = taskLines.has(zeroIdx) && (taskByLine.get(zeroIdx) || parseTaskLine(line.text, diaryDate));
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
            if (task.varRefSpan) {
              items.push({ from: line.from + task.varRefSpan.from, to: line.from + task.varRefSpan.to, deco: PLAN_MARK, order: 2 });
            }
            if (task.varDefSpan) {
              items.push({ from: line.from + task.varDefSpan.from, to: line.from + task.varDefSpan.to, deco: PLAN_MARK, order: 2 });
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
            for (const span of timelineTokenSpans(parsedLine, categories, crossHourPairs, upPairs, resolvedTitles)) {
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
            onDocChange?.({
              file: info?.file,
              view: info,
              doc: update.state.doc,
              beforeDoc: update.startState?.doc,
              isExternalSet,
            });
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
  const { downPairs: crossHourPairs, upPairs, resolvedTitles } = resolveTimelinePairs(fullHourLines, {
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
    spans.push(...timelineTokenSpans(parsedLine, categories, crossHourPairs, upPairs, resolvedTitles));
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
