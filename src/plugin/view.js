"use strict";

const { ItemView, Notice } = require("obsidian");
const {
  formatDateKey,
  stripTrailingLinkMarker,
  formatEventDisplayTitle,
  formatHHmm,
  formatDuration,
  dateKeyToDayIndex,
} = require("../core/parser.js");
const {
  normalizeHierarchyTitle,
  aggregateRange,
  getWeekBounds,
  buildWeekTracking,
  buildMonthTracking,
  buildCoverageDonut,
  buildCategoryBreakdown,
  countElapsedNaturalDays,
  daysInMonth,
  MOOD_COLORS,
} = require("../core/stats.js");
const {
  DAY_TIMELINE_LAYOUT,
  WEEKLY_SLEEP_LAYOUT,
  resolveDayTimelinePointer,
  resolveWeeklySleepPointer,
  renderDayTimelineSvg,
  renderDonutSvg,
  renderStackedBarsSvg,
  renderWeeklySleepSvg,
} = require("../core/svg.js");
const {
  getPresetDateRange,
  collectSearchFacetOptions,
  searchDiaries,
} = require("../core/search.js");

const VIEW_TYPE_TIMELINE = "obsidian-journal-timeline-view";
const WEEKDAY_MON_FIRST = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const SEARCH_PAGE_SIZE = 50;
const DICT_PREVIEW_LIMIT = 6;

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
      anchors.find((item) => item.startMin === p.gap.startMin && item.endMin === p.gap.endMin) ||
      anchors.find((item) => item.startMin <= p.gap.startMin && item.endMin >= p.gap.endMin) ||
      anchors.find((item) => min >= item.startMin && min < item.endMin) ||
      null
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
  const headerEl = card.querySelector?.(".tj-card-head") || null;
  let current = null, currentGapAnchor = null, captured = null, touchId = null, timer = null;
  let activeTouch = false, desktopHovering = false, downPoint = null, inserting = false;
  let lastTipTouchMode = false;
  const doc = box.ownerDocument;
  const win = doc.defaultView;

  function isHeaderTarget(target) {
    return Boolean(target?.closest?.(".tj-card-head, button, a, input, select, textarea"));
  }
  function checkDesktopDrag(e) {
    if (downPoint && Math.hypot(e.clientX - downPoint.clientX, e.clientY - downPoint.clientY) > 6) {
      downPoint = null;
    }
  }
  function isInDesktopHoverZone(clientX, clientY) {
    const r = card.getBoundingClientRect();
    const topBound = headerEl ? headerEl.getBoundingClientRect().bottom : r.top - DESKTOP_HOVER_PAD_Y;
    return (
      clientX >= r.left - DESKTOP_HOVER_PAD_X &&
      clientX <= r.right + DESKTOP_HOVER_PAD_X &&
      clientY >= topBound &&
      clientY <= r.bottom + DESKTOP_HOVER_PAD_Y
    );
  }
  function onDocPointerMove(e) {
    if (e.pointerType === "touch" || touchId != null) return;
    checkDesktopDrag(e);
    if (captured != null) {
      track(e);
    } else if (!isHeaderTarget(e.target) && isInDesktopHoverZone(e.clientX, e.clientY)) {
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
    if (captured == null && (isHeaderTarget(e.target) || !isInDesktopHoverZone(e.clientX, e.clientY))) {
      hide();
      return;
    }
    checkDesktopDrag(e);
    if (desktopHovering) return;
    startDesktopHover();
    track(e);
  }
  listenCard("pointerenter", enterDesktopHover);
  listenCard("pointermove", enterDesktopHover);
  listenCard("pointerdown", (e) => {
    if (e.pointerType === "touch" || e.button !== 0) return;
    if (isHeaderTarget(e.target) || !isInDesktopHoverZone(e.clientX, e.clientY)) {
      hide();
      return;
    }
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
    const dropBlockedMiddleGap =
      !dropAnchor &&
      activeTouch &&
      !tip.hidden &&
      current &&
      !current.segment &&
      current.gap &&
      current.gap.startMin > 0 &&
      current.gap.endMin < 1440
        ? current.gap
        : null;
    reset();
    if (dropAnchor) {
      invokeGapClick({ startMin: dropAnchor.startMin, endMin: dropAnchor.endMin }, dropAnchor);
    } else if (dropBlockedMiddleGap) {
      invokeGapClick({ startMin: dropBlockedMiddleGap.startMin, endMin: dropBlockedMiddleGap.endMin }, null);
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
    this._expandedDictCats = new Set();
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
    const todayStr = formatDateKey(new Date());

    if (this.mode === "dict") {
      if (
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
      this.renderDictionaryView(offscreen);
      if (seq !== this._renderSeq) return;
      const frag = document.createDocumentFragment();
      while (offscreen.firstChild) {
        frag.appendChild(offscreen.firstChild);
      }
      container.empty();
      container.addClass("tj-view-root");
      container.appendChild(frag);
      return;
    }

    const allDays = await this.plugin.loadAllEnrichedDays();
    if (seq !== this._renderSeq) return;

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
    if (this.mode !== "search") {
      this.renderQuickBar(offscreen, todayStr);
    }

    if (this.mode === "day") {
      this.renderDayView(offscreen, allDays);
    } else if (this.mode === "week") {
      this.renderWeekView(offscreen, allDays);
    } else if (this.mode === "month") {
      this.renderMonthView(offscreen, allDays);
    } else {
      this.renderSearchView(offscreen, allDays, todayStr);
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
        if (tab.id === "dict" && this.mode !== "dict") {
          this._expandedDictCats.clear();
        }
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

    // 1. Pending `int` time-range hints & syntax warnings (if any)
    const warnings = day.warnings || [];
    const intHints = day.intHints || [];
    if (warnings.length > 0 || intHints.length > 0) {
      const totalItems = warnings.length + intHints.length;
      const warnCard = container.createDiv({
        cls: warnings.length > 0 ? "tj-card tj-warn-card" : "tj-card tj-hint-card",
      });
      warnCard.createDiv({ cls: "tj-card-title", text: `解析提示（${totalItems}）` });
      for (const h of intHints) {
        const hourLabel = h.hour != null ? `${String(h.hour).padStart(2, "0")} 点` : "时间轴";
        warnCard.createDiv({
          cls: "tj-hint-item",
          text: `${hourLabel}「${h.raw}」：${h.reason}`,
        });
      }
      for (const w of warnings) {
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
    const barHead = barCard.createDiv({ cls: "tj-card-head" });
    barHead.createDiv({
      cls: "tj-card-title",
      text: `24 小时时间轴（已记 ${formatDuration(dayCoverage.recordedMinutes)}）`,
    });
    const reconcileBtn = barHead.createEl("button", {
      cls: "tj-link-btn tj-reconcile-trigger",
      text: "一键收账",
    });
    reconcileBtn.setAttr("title", `依据双端屏幕底账预览并细化 ${day.date} 时间轴`);
    reconcileBtn.addEventListener("click", async () => {
      reconcileBtn.disabled = true;
      try {
        await this.plugin.openReconcilePreviewForDate(day.date);
      } finally {
        reconcileBtn.disabled = false;
      }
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
            text: `${formatEffAndComp(item.matchedEventMinutes, item.matchedEffectiveMinutes, item.matchedCompanionMinutes)} (${item.matchedEventCount}次)`,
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

      const keywords = cat.keywords || [];
      const catKey = cat.id || cat.name;
      const hasOverflow = keywords.length > DICT_PREVIEW_LIMIT;
      if (!hasOverflow) {
        this._expandedDictCats.delete(catKey);
      }

      titleWrap.createSpan({ cls: "tj-dict-cat-name", text: cat.name });
      titleWrap.createSpan({
        cls: "tj-muted tj-dict-count",
        text: `${keywords.length} 项`,
      });

      const headCollapseBtn = hasOverflow
        ? head.createEl("button", {
            cls: "tj-dict-head-toggle",
            text: "收起",
            type: "button",
          })
        : null;

      const tagsWrap = card.createDiv({ cls: "tj-dict-tags" });
      const renderTags = () => {
        tagsWrap.empty();
        if (keywords.length === 0) {
          tagsWrap.createSpan({ cls: "tj-muted tj-dict-empty", text: "暂无绑定事项" });
          return;
        }
        const isExpanded = hasOverflow && this._expandedDictCats.has(catKey);
        if (headCollapseBtn) {
          headCollapseBtn.style.display = isExpanded ? "" : "none";
          headCollapseBtn.setAttr("aria-expanded", isExpanded ? "true" : "false");
        }
        const visibleKeywords = isExpanded ? keywords : keywords.slice(0, DICT_PREVIEW_LIMIT);
        for (const kw of visibleKeywords) {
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
        if (hasOverflow) {
          const hiddenCount = keywords.length - DICT_PREVIEW_LIMIT;
          const toggleBtn = tagsWrap.createEl("button", {
            cls: "tj-dict-toggle" + (isExpanded ? " is-expanded" : ""),
            text: isExpanded ? "收起" : `展开其余 ${hiddenCount} 项`,
            type: "button",
          });
          toggleBtn.setAttr("aria-expanded", isExpanded ? "true" : "false");
          toggleBtn.addEventListener("click", () => {
            if (this._expandedDictCats.has(catKey)) {
              this._expandedDictCats.delete(catKey);
            } else {
              this._expandedDictCats.add(catKey);
            }
            renderTags();
          });
        }
      };

      if (headCollapseBtn) {
        headCollapseBtn.addEventListener("click", () => {
          this._expandedDictCats.delete(catKey);
          renderTags();
        });
      }

      renderTags();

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
        const val = normalizeHierarchyTitle(stripTrailingLinkMarker(input.value.trim()).cleanPrefix);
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
