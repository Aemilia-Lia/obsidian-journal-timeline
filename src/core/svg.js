"use strict";

const { formatHHmm, formatDuration, formatEventDisplayTitle } = require("./parser.js");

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
