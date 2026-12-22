/**
 * parallelChart.js —— V5 平行坐标图元组件（D3 轴 + Canvas 折线）
 * 负责人：M5（交互分析与报告）
 *
 * 设计要点（详见 docs/V5_设计与实现.md）
 *  1) 图层分离：Canvas 画 2,420 条折线（性能），SVG 画坐标轴、刻度与刷选框（交互）；
 *  2) 轴刻度类型：linear（年份/好评率）、sqrt（价格，缓解右偏）、log1p（评论/拥有量/时长/在线）；
 *  3) 缺失值：折线在缺失轴断开，轴脚注标注缺失数与缺失率；缺失样本不参与任何刷选；
 *  4) 刷选：每轴一个 brushY，多个轴取交集；刷选期间本地高亮，抬手后才回写 store（避免重绘风暴）；
 *  5) 轴顺序：默认顺序之外提供「按类型可分性（η²）」重排，η² 反映该维度对主类型的区分力。
 *
 * 该组件不依赖 store，可直接用于独立演示页；store 适配见 web/js/parallel.js。
 */

const d3 = window.d3;
if (!d3) throw new Error('parallelChart.js 需要先加载 D3 v7');

/* 组件自带样式：只需引入本模块即可在任意页面获得一致外观（避免依赖 M4 的全局 CSS） */
function injectStyle() {
  if (document.getElementById('v5-style')) return;
  const style = document.createElement('style');
  style.id = 'v5-style';
  style.textContent = `
  .v5-root { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #1f2937; }
  .v5-toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center;
    font-size: 12px; color: #475569; margin: 0 0 6px; }
  .v5-toolbar button { font-size: 12px; padding: 3px 10px; border: 1px solid #cbd5e1;
    border-radius: 5px; background: #fff; cursor: pointer; }
  .v5-toolbar button:hover { border-color: #94a3b8; }
  .v5-toolbar select { font-size: 12px; padding: 1px 4px; border: 1px solid #cbd5e1; border-radius: 4px; }
  .v5-check { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  .v5-count { padding: 2px 8px; border-radius: 10px; background: #f1f5f9; color: #475569;
    font-variant-numeric: tabular-nums; }
  .v5-count.is-active { background: #e0f2fe; color: #075985; }
  .v5-chart { position: relative; width: 100%; }
  .v5-canvas-wrap { position: relative; width: 100%; }
  .v5-canvas { display: block; cursor: crosshair; }
  .v5-overlay { position: absolute; left: 0; top: 0; pointer-events: none; }
  .v5-overlay .v5-brush { pointer-events: all; }
  .v5-axis-title { font-size: 10px; fill: #334155; font-weight: 600; paint-order: stroke; stroke: #fff; stroke-width: 3px; stroke-opacity: .9; }
  .v5-axis-eta { font-size: 9px; fill: #94a3b8; }
  .v5-tick { font-size: 8.5px; fill: #64748b; paint-order: stroke; stroke: #fff; stroke-width: 2.6px; stroke-opacity: .92; }
  .v5-brush .selection { fill: #0ea5e9; fill-opacity: 0.12; stroke: #0284c7; stroke-width: 1; }
  .v5-brush .handle { fill: #0284c7; fill-opacity: 0.55; }
  .v5-tooltip { position: absolute; z-index: 20; min-width: 168px; padding: 8px 10px;
    background: rgba(15, 23, 42, 0.94); color: #e2e8f0; border-radius: 6px;
    font-size: 11px; line-height: 1.55; pointer-events: none; opacity: 0; transition: opacity .12s; }
  .v5-tooltip .v5-tip-title { font-size: 12px; font-weight: 700; color: #fff; margin-bottom: 2px; }
  .v5-tooltip .v5-tip-genre { color: #cbd5e1; margin-bottom: 4px; }
  .v5-tooltip .v5-tip-row { display: flex; justify-content: space-between; gap: 14px; }
  .v5-tooltip .v5-tip-row span { color: #94a3b8; }
  .v5-tooltip .v5-tip-row b { font-weight: 600; color: #f8fafc; font-variant-numeric: tabular-nums; }
  .v5-tooltip .v5-tip-hint { margin-top: 4px; color: #64748b; font-size: 10px; }
  .v5-legend { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center;
    font-size: 11px; color: #475569; margin-top: 4px; }
  .v5-legend .v5-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 3px; }
  .v5-legend .v5-legend-label { color: #64748b; }
  .v5-chip { display: inline-flex; align-items: center; border: 1px solid #e2e8f0; border-radius: 10px;
    background: #fff; padding: 1px 7px; font-size: 10.5px; color: #334155; cursor: pointer; }
  .v5-chip.is-active { border-color: #0284c7; background: #f0f9ff; color: #075985; font-weight: 600; }
  .v5-ramp { display: inline-flex; }
  .v5-ramp-cell { width: 12px; height: 9px; display: inline-block; }
  .v5-legend-note { color: #64748b; font-size: 10px; }
  .v5-footnote { margin-top: 6px; font-size: 10px; line-height: 1.6; color: #94a3b8; }
  .v5-footnote .v5-miss { margin-left: 6px; color: #b45309; }
  `;
  document.head.appendChild(style);
}
injectStyle();

export const GENRE_COLORS = {
  Action: '#4E79A7',
  Adventure: '#F28E2B',
  RPG: '#E15759',
  Strategy: '#76B7B2',
  Simulation: '#59A14F',
  Casual: '#EDC948',
  Sports: '#B07AA1',
  Racing: '#FF9DA7',
  'Massively Multiplayer': '#9C755F',
  'Free To Play': '#BAB0AC',
  'Early Access': '#8CD17D',
};

const GENRE_ORDER = Object.keys(GENRE_COLORS);

export const AXIS_DEFS = {
  year: {
    key: 'year', label: '发行年份', short: '年份', kind: 'linear',
    domain: [1995, 2026], ticks: [2000, 2005, 2010, 2015, 2020, 2025],
    defaultOn: true, fmt: (v) => String(Math.round(v)),
  },
  price: {
    key: 'price', label: '价格（美元）', short: '价格', kind: 'sqrt',
    domain: [0, 70], ticks: [0, 15, 30, 50, 70],
    defaultOn: true, fmt: (v) => (v >= 10 ? `$${Math.round(v)}` : `$${v.toFixed(2)}`),
  },
  pct_pos: {
    key: 'pct_pos', label: '好评率（%）', short: '好评率', kind: 'linear',
    domain: [0, 100], ticks: [0, 50, 70, 90, 100],
    defaultOn: true, fmt: (v) => `${Math.round(v)}%`,
  },
  num_reviews: {
    key: 'num_reviews', label: '评论总数（条）', short: '评论数', kind: 'log1p',
    domain: [0, 1e6], ticks: [0, 100, 1e3, 1e4, 1e5, 1e6],
    defaultOn: true, fmt: (v) => fmtCompact(v),
  },
  owners_mid: {
    key: 'owners_mid', label: '玩家拥有量（区间中值）', short: '拥有量', kind: 'log1p',
    domain: [1e4, 1e8], ticks: [1e4, 1e5, 1e6, 1e7],
    defaultOn: true, fmt: (v) => fmtCompact(v),
  },
  playtime: {
    key: 'playtime', label: '平均游玩时长（分钟）', short: '时长', kind: 'log1p',
    domain: [1, 1e5], ticks: [1, 10, 100, 1e3, 1e4],
    defaultOn: true, fmt: (v) => fmtCompact(v),
  },
  peak_ccu: {
    key: 'peak_ccu', label: '峰值同时在线（人）', short: '在线', kind: 'log1p',
    domain: [1, 1e5], ticks: [1, 10, 100, 1e3, 1e4],
    defaultOn: false, fmt: (v) => fmtCompact(v),
  },
};

export function fmtCompact(v) {
  if (v == null || Number.isNaN(v)) return '—';
  if (v >= 1e8) return `${(v / 1e8).toFixed(1)} 亿`;
  if (v >= 1e4) return `${(v / 1e4).toFixed(v >= 1e5 ? 0 : 1)} 万`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)} 千`;
  return String(Math.round(v));
}

/* ---------------- 数值 → 像素（支持三种刻度） ---------------- */
function makeScale(def, h) {
  const [lo, hi] = def.domain;
  let fwd;
  let inv;
  if (def.kind === 'sqrt') {
    const a = Math.sqrt(lo);
    const b = Math.sqrt(hi);
    fwd = (v) => h - ((Math.sqrt(Math.max(lo, Math.min(hi, v))) - a) / (b - a)) * h;
    inv = (y) => (a + ((1 - y / h) * (b - a))) ** 2;
  } else if (def.kind === 'log1p') {
    const a = Math.log10(1 + lo);
    const b = Math.log10(1 + hi);
    fwd = (v) => h - ((Math.log10(1 + Math.max(lo, Math.min(hi, v))) - a) / (b - a)) * h;
    inv = (y) => 10 ** (a + (1 - y / h) * (b - a)) - 1;
  } else {
    fwd = (v) => h - ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * h;
    inv = (y) => lo + (1 - y / h) * (hi - lo);
  }
  return { fwd, inv };
}

/* ---------------- 轴可分性 η²（按主类型分组的方差解释比例） ---------------- */
function etaSquared(rows, def) {
  const pairs = [];
  for (const r of rows) {
    const v = r[def.key];
    if (v == null || Number.isNaN(v)) continue;
    const t = def.kind === 'log1p' ? Math.log10(1 + Math.max(0, v)) : def.kind === 'sqrt' ? Math.sqrt(Math.max(0, v)) : v;
    pairs.push([t, r.genre]);
  }
  if (pairs.length < 10) return 0;
  const mean = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
  let ssTotal = 0;
  let ssBetween = 0;
  const groups = new Map();
  for (const [v, g] of pairs) {
    ssTotal += (v - mean) ** 2;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(v);
  }
  for (const [g, vals] of groups) {
    const gm = vals.reduce((s, v) => s + v, 0) / vals.length;
    ssBetween += vals.length * (gm - mean) ** 2;
  }
  return ssTotal > 0 ? ssBetween / ssTotal : 0;
}

export function axisScores(rows, keys) {
  return keys.map((k) => ({ key: k, eta2: etaSquared(rows, AXIS_DEFS[k]) }))
    .sort((a, b) => b.eta2 - a.eta2);
}

/* ---------------- 组件 ---------------- */
export function createParallelChart(container, options = {}) {
  const state = {
    rows: options.rows ?? [],
    axes: options.axes ?? Object.values(AXIS_DEFS).filter((d) => d.defaultOn).map((d) => d.key),
    selection: new Set(options.selection ?? []),
    hoverId: options.hoverId ?? null,
    brushedIds: null,
    brushes: new Map(),      // key -> {min,max} 数据值
    colorMode: options.colorMode ?? 'genre',
    baseOpacity: options.baseOpacity ?? 0.3,
    height: options.height ?? 430,
    activeGenre: options.activeGenre ?? 'all',
    callbacks: {
      onBrush: options.onBrush ?? (() => {}),
      onHover: options.onHover ?? (() => {}),
      onClick: options.onClick ?? (() => {}),
      onLegendClick: options.onLegendClick ?? (() => {}),
      onBrushState: options.onBrushState ?? (() => {}),
    },
  };

  let width = 0;
  let innerW = 0;
  let innerH = 0;
  const margin = { top: 34, right: 30, bottom: 16, left: 54 };
  let scales = {};
  let xPos = [];
  let nearest = null;
  let rafPending = false;
  let mouse = null;

  // ---------- DOM ----------
  const root = d3.select(container).append('div').attr('class', 'v5-root');
  const wrap = root.append('div').attr('class', 'v5-canvas-wrap');
  const canvas = wrap.append('canvas').attr('class', 'v5-canvas').node();
  const ctx = canvas.getContext('2d');
  const svg = wrap.append('svg').attr('class', 'v5-overlay');
  const tip = wrap.append('div').attr('class', 'v5-tooltip').style('opacity', 0);
  const legend = root.append('div').attr('class', 'v5-legend');
  const footnote = root.append('div').attr('class', 'v5-footnote');

  const ratingColor = d3.scaleSequential(d3.interpolateViridis).domain([50, 96]);

  /* ---------------- 布局 ---------------- */
  function layout() {
    width = Math.max(320, wrap.node().clientWidth || 600);
    innerW = width - margin.left - margin.right;
    innerH = state.height - margin.top - margin.bottom;
    const n = state.axes.length;
    xPos = state.axes.map((_, i) => (n === 1 ? innerW / 2 : (innerW * i) / (n - 1)));
    scales = {};
    for (const k of state.axes) scales[k] = makeScale(AXIS_DEFS[k], innerH);

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(state.height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${state.height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    svg.attr('width', width).attr('height', state.height)
      .attr('viewBox', `0 0 ${width} ${state.height}`);
  }

  /* ---------------- 坐标轴 + 刷选 ---------------- */
  function drawAxes() {
    svg.selectAll('*').remove();
    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const axisG = g.selectAll('g.v5-axis').data(state.axes, (d) => d).join('g')
      .attr('class', 'v5-axis')
      .attr('transform', (d, i) => `translate(${xPos[i]},0)`);

    axisG.append('line')
      .attr('x1', 0).attr('x2', 0).attr('y1', -6).attr('y2', innerH + 6)
      .attr('stroke', '#94a3b8').attr('stroke-width', 1.2);

    // 轴标题（顶部斜排）
    axisG.append('text')
      .attr('class', 'v5-axis-title')
      .attr('x', 0).attr('y', -16)
      .attr('text-anchor', 'middle')
      .text((d) => AXIS_DEFS[d].short);

    // η² 小标注（重排后才知道，绘制时现算）
    axisG.append('text')
      .attr('class', 'v5-axis-eta')
      .attr('x', 0).attr('y', innerH + 14)
      .attr('text-anchor', 'middle')
      .text((d) => `η²=${etaSquared(state.rows, AXIS_DEFS[d]).toFixed(2)}`);

    // 刻度：交替放左/右，避免相邻轴刻度重叠；窄容器自动减少刻度数量
    const isLast = (i) => i === state.axes.length - 1;
    const compact = innerW < 760;
    axisG.each(function (key, i) {
      const def = AXIS_DEFS[key];
      const scale = scales[key];
      const grp = d3.select(this);
      const side = i === 0 ? -1 : isLast(i) ? 1 : i % 2 === 0 ? 1 : -1;
      let ticks = def.ticks.filter((t) => t >= def.domain[0] && t <= def.domain[1]);
      const maxTicks = compact ? (i === 0 || isLast(i) ? 4 : 3) : ticks.length;
      if (ticks.length > maxTicks) {
        const picked = [ticks[0]];
        for (let k = 1; k < maxTicks - 1; k += 1) picked.push(ticks[Math.round((k * (ticks.length - 1)) / (maxTicks - 1))]);
        picked.push(ticks[ticks.length - 1]);
        ticks = Array.from(new Set(picked));
      }
      ticks.forEach((t) => {
        const y = scale.fwd(t);
        grp.append('line').attr('x1', 0).attr('x2', side * 4).attr('y1', y).attr('y2', y)
          .attr('stroke', '#cbd5e1').attr('stroke-width', 1);
        grp.append('text')
          .attr('class', 'v5-tick')
          .attr('x', side * 6)
          .attr('y', y + 3)
          .attr('text-anchor', side > 0 ? 'start' : 'end')
          .text(def.fmt(t));
      });
    });

    // 刷选层
    const brushG = axisG.append('g').attr('class', 'v5-brush')
      .attr('transform', `translate(0,0)`);
    brushG.each(function (key) {
      const gEl = d3.select(this);
      const brush = d3.brushY()
        .extent([[-11, 0], [11, innerH]])
        .on('start brush', (event) => onBrushMove(key, event))
        .on('end', (event) => onBrushEnd(key, event));
      gEl.call(brush);
      this.__brushFn = brush; // 注意：__brush 是 D3 brush 自己的状态对象，不能占用
    });

    // 复原已有刷选（窗口尺寸变化后保持数据范围不变）
    state.axes.forEach((key, i) => {
      const r = state.brushes.get(key);
      if (!r) return;
      const gEl = axisG.filter((d) => d === key).select('g.v5-brush');
      const y0 = Math.min(innerH, Math.max(0, scales[key].fwd(r.max)));
      const y1 = Math.min(innerH, Math.max(0, scales[key].fwd(r.min)));
      gEl.call(gEl.node().__brushFn.move, [y0, y1], false);
    });
  }

  function updateAxisTitles() {
    svg.selectAll('g.v5-axis').each(function (key) {
      const def = AXIS_DEFS[key];
      const r = state.brushes.get(key);
      const t = r ? `${def.short} ${def.fmt(r.min)}–${def.fmt(r.max)}` : def.short;
      d3.select(this).select('.v5-axis-title').text(t);
    });
  }

  /* ---------------- 刷选逻辑 ---------------- */
  function onBrushMove(key, event) {
    if (event.selection) {
      const [y0, y1] = event.selection;
      const scale = scales[key];
      const min = scale.inv(Math.max(y0, y1));
      const max = scale.inv(Math.min(y0, y1));
      state.brushes.set(key, { min: Math.min(min, max), max: Math.max(min, max) });
    } else {
      state.brushes.delete(key);
    }
    localFilter();
    updateAxisTitles();
    render();
  }

  function onBrushEnd(key, event) {
    if (event.selection) {
      const [y0, y1] = event.selection;
      const scale = scales[key];
      const min = scale.inv(Math.max(y0, y1));
      const max = scale.inv(Math.min(y0, y1));
      state.brushes.set(key, { min: Math.min(min, max), max: Math.max(min, max) });
    } else {
      state.brushes.delete(key);
    }
    localFilter();
    updateAxisTitles();
    render();
    state.callbacks.onBrush(
      state.brushedIds ? Array.from(state.brushedIds) : [],
      { ranges: Object.fromEntries(state.brushes), n: state.brushedIds ? state.brushedIds.size : 0 }
    );
    state.callbacks.onBrushState(state.brushes.size > 0);
  }

  function localFilter() {
    if (!state.brushes.size) {
      state.brushedIds = null;
      return;
    }
    const out = new Set();
    for (const row of state.rows) {
      let ok = true;
      for (const [k, r] of state.brushes) {
        const v = row[k];
        if (v == null || Number.isNaN(v) || v < r.min || v > r.max) { ok = false; break; }
      }
      if (ok) out.add(row.id);
    }
    state.brushedIds = out;
  }

  /* ---------------- 折线 ---------------- */
  function colorOf(row) {
    if (state.colorMode === 'rating') {
      if (row.pct_pos == null) return '#cbd5e1';
      return ratingColor(row.pct_pos);
    }
    return GENRE_COLORS[row.genre] || '#94a3b8';
  }

  function rowOpacity(row) {
    const id = row.id;
    if (state.brushedIds) return state.brushedIds.has(id) ? 0.9 : 0.035;
    if (state.hoverId === id) return 1;
    if (state.selection.size) return state.selection.has(id) ? 0.85 : 0.07;
    return state.baseOpacity;
  }

  function pointAt(row, axisKey, i) {
    const v = row[axisKey];
    if (v == null || Number.isNaN(v)) return null;
    return [xPos[i], scales[axisKey].fwd(v)];
  }

  function drawLines() {
    ctx.clearRect(0, 0, width, state.height);
    ctx.save();
    ctx.translate(margin.left, margin.top);

    // 网格背景
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i += 1) {
      const y = (innerH / 4) * i;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(innerW, y); ctx.stroke();
    }

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // 两遍绘制：弱化线先画、高亮线后画，避免被 2,000+ 条暗淡折线盖住
    const strong = [];
    for (const row of state.rows) {
      const o = rowOpacity(row);
      const isStrong = o >= 0.8;
      if (isStrong) { strong.push(row); continue; }
      strokeRow(row, o, 1);
    }
    for (const row of strong) {
      strokeRow(row, rowOpacity(row), state.hoverId === row.id ? 2.6 : (state.brushedIds || state.selection.size ? 1.35 : 1));
    }

    function strokeRow(row, alpha, lw) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = colorOf(row);
      ctx.lineWidth = lw;
      ctx.beginPath();
      let open = false;
      for (let i = 0; i < state.axes.length; i += 1) {
        const p = pointAt(row, state.axes[i], i);
        if (!p) { open = false; continue; }
        if (!open) { ctx.moveTo(p[0], p[1]); open = true; } else { ctx.lineTo(p[0], p[1]); }
      }
      ctx.stroke();
    }

    // 悬停节点
    if (state.hoverId) {
      const row = state.rows.find((r) => r.id === state.hoverId);
      if (row) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = colorOf(row);
        for (let i = 0; i < state.axes.length; i += 1) {
          const p = pointAt(row, state.axes[i], i);
          if (!p) continue;
          ctx.beginPath(); ctx.arc(p[0], p[1], 3, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    ctx.restore();
  }

  /* ---------------- 图例与脚注 ---------------- */
  function drawLegend() {
    const counts = new Map();
    for (const r of state.rows) counts.set(r.genre, (counts.get(r.genre) || 0) + 1);
    const items = GENRE_ORDER.filter((g) => counts.get(g)).map((g) => ({
      genre: g, color: GENRE_COLORS[g], n: counts.get(g),
    }));
    legend.html('');
    legend.append('span').attr('class', 'v5-legend-label')
      .text(state.colorMode === 'rating' ? '好评率色带：' : '主类型：');
    if (state.colorMode === 'rating') {
      const g = legend.append('span').attr('class', 'v5-ramp');
      for (let i = 0; i <= 20; i += 1) {
        g.append('span').attr('class', 'v5-ramp-cell')
          .style('background', ratingColor(50 + (i / 20) * 46));
      }
      legend.append('span').attr('class', 'v5-legend-note').text('50% → 96%');
      return;
    }
    const chips = legend.selectAll('button.v5-chip').data(items, (d) => d.genre).join('button')
      .attr('class', (d) => `v5-chip${state.activeGenre === d.genre ? ' is-active' : ''}`)
      .attr('type', 'button')
      .on('click', (event, d) => state.callbacks.onLegendClick(d.genre, state.activeGenre));
    chips.html('');
    chips.append('span').attr('class', 'v5-dot').style('background', (d) => d.color);
    chips.append('span').text((d) => `${d.genre} ${d.n}`);
  }

  function drawFootnote() {
    const missing = [];
    for (const k of state.axes) {
      const n = state.rows.filter((r) => r[k] == null || Number.isNaN(r[k])).length;
      if (n) missing.push(`${AXIS_DEFS[k].short} ${n.toLocaleString()}（${((n / state.rows.length) * 100).toFixed(1)}%）`);
    }
    footnote.html('');
    footnote.append('span').text(`共 ${state.rows.length.toLocaleString()} 款可见游戏；折线缺失即在该轴断开，缺失样本不参与刷选。`);
    if (missing.length) footnote.append('span').attr('class', 'v5-miss').text(`缺失：${missing.join('、')}。`);
  }

  /* ---------------- 统一渲染 ---------------- */
  function render() {
    drawLines();
    drawLegend();
    drawFootnote();
  }

  /* ---------------- 命中测试（画布上找最近折线） ---------------- */
  function yAt(row, mx) {
    for (let i = 0; i < state.axes.length - 1; i += 1) {
      if (mx >= xPos[i] && mx <= xPos[i + 1]) {
        const a = row[state.axes[i]];
        const b = row[state.axes[i + 1]];
        if (a == null || b == null || Number.isNaN(a) || Number.isNaN(b)) return null;
        const y0 = scales[state.axes[i]].fwd(a);
        const y1 = scales[state.axes[i + 1]].fwd(b);
        const t = (mx - xPos[i]) / Math.max(1, xPos[i + 1] - xPos[i]);
        return y0 + (y1 - y0) * t;
      }
    }
    return null;
  }

  function hitTest(mx, my) {
    let best = null;
    for (const row of state.rows) {
      const y = yAt(row, mx);
      if (y == null) continue;
      const dist = Math.abs(y - my);
      if (dist <= 7 && (!best || dist < best.dist)) best = { row, dist };
    }
    return best ? best.row : null;
  }

  function onMove(event) {
    const rect = canvas.getBoundingClientRect();
    mouse = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      if (!mouse) return;
      const mx = mouse.x - margin.left;
      const my = mouse.y - margin.top;
      const hit = mx >= -12 && mx <= innerW + 12 && my >= -8 && my <= innerH + 8 ? hitTest(mx, my) : null;
      const id = hit ? hit.id : null;
      if (id !== nearest) {
        nearest = id;
        if (id !== state.hoverId) {
          state.hoverId = id;
          drawLines();
          state.callbacks.onHover(id);
        }
      }
      if (hit) {
        tip.style('opacity', 1).html(tooltipHtml(hit));
        const tw = tip.node().offsetWidth;
        const left = mx + margin.left + 14 + tw > width ? mx + margin.left - tw - 14 : mx + margin.left + 14;
        const top = Math.max(6, Math.min(state.height - 120, my + margin.top + 10));
        tip.style('left', `${left}px`).style('top', `${top}px`);
      } else {
        tip.style('opacity', 0);
      }
    });
  }

  function tooltipHtml(row) {
    const line = (k, v) => `<div class="v5-tip-row"><span>${AXIS_DEFS[k].short}</span><b>${
      v == null ? '缺失' : AXIS_DEFS[k].fmt(v)}</b></div>`;
    return `<div class="v5-tip-title">${escapeHtml(row.name || row.id)}</div>
      <div class="v5-tip-genre"><span class="v5-dot" style="background:${GENRE_COLORS[row.genre] || '#94a3b8'}"></span>${escapeHtml(row.genre)}</div>
      ${state.axes.filter((k) => k !== 'year').map((k) => line(k, row[k])).join('')}
      <div class="v5-tip-hint">点击查看详情 · 悬停高亮</div>`;
  }

  function onLeave() {
    mouse = null;
    if (nearest !== null) {
      nearest = null;
      state.hoverId = null;
      drawLines();
      tip.style('opacity', 0);
      state.callbacks.onHover(null);
    }
  }

  function onClick(event) {
    const rect = canvas.getBoundingClientRect();
    const hit = hitTest(event.clientX - rect.left - margin.left, event.clientY - rect.top - margin.top);
    if (hit) state.callbacks.onClick(hit.id, hit);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  d3.select(canvas).on('mousemove', onMove).on('mouseleave', onLeave).on('click', onClick);

  /* ---------------- 公共 API ---------------- */
  const api = {
    setRows(rows) {
      state.rows = rows;
      localFilter();
      // η² 依赖当前可见样本，数据变化后同步刷新轴脚注
      svg.selectAll('g.v5-axis').each(function (key) {
        d3.select(this).select('.v5-axis-eta')
          .text(`η²=${etaSquared(state.rows, AXIS_DEFS[key]).toFixed(2)}`);
      });
      render();
    },
    setSelection(ids) {
      state.selection = new Set(ids || []);
      render();
    },
    setHover(id) {
      if (id === state.hoverId) return;
      state.hoverId = id;
      drawLines();
    },
    setAxes(keys) {
      state.axes = keys.slice();
      state.brushes.clear();
      state.brushedIds = null;
      layout();
      drawAxes();
      render();
    },
    rankAxes() {
      const scores = axisScores(state.rows, state.axes);
      state.axes = scores.map((s) => s.key);
      state.brushes.clear();
      state.brushedIds = null;
      layout();
      drawAxes();
      render();
      return scores;
    },
    // 以数据值设置某轴刷选（供演示复现、URL 回放或外部联动使用）
    setBrushRange(key, min, max, notify = true) {
      if (!state.axes.includes(key)) return;
      const i = state.axes.indexOf(key);
      const gEl = svg.selectAll('g.v5-axis').filter((d) => d === key).select('g.v5-brush');
      if (gEl.empty() || !gEl.node().__brushFn) return;
      const y0 = Math.max(0, Math.min(innerH, scales[key].fwd(max)));
      const y1 = Math.max(0, Math.min(innerH, scales[key].fwd(min)));
      state.brushes.set(key, { min, max });
      gEl.call(gEl.node().__brushFn.move, [y0, y1], null);
      localFilter();
      updateAxisTitles();
      render();
      if (notify) {
        state.callbacks.onBrush(state.brushedIds ? Array.from(state.brushedIds) : [],
          { ranges: Object.fromEntries(state.brushes), n: state.brushedIds ? state.brushedIds.size : 0 });
      }
    },
    clearBrushes(notify = true) {
      state.brushes.clear();
      state.brushedIds = null;
      for (const key of state.axes) {
        const gEl = svg.selectAll('g.v5-axis').filter((d) => d === key).select('g.v5-brush');
        if (!gEl.empty() && gEl.node().__brushFn) gEl.call(gEl.node().__brushFn.move, null, false);
      }
      updateAxisTitles();
      render();
      if (notify) {
        state.callbacks.onBrush([], { ranges: {}, n: 0 });
        state.callbacks.onBrushState(false);
      }
    },
    setColorMode(mode) {
      state.colorMode = mode;
      render();
    },
    setActiveGenre(genre) {
      state.activeGenre = genre;
      drawLegend();
    },
    getBrushedIds() {
      return state.brushedIds ? Array.from(state.brushedIds) : null;
    },
    getBrushes() {
      return Object.fromEntries(state.brushes);
    },
    resize() {
      layout();
      drawAxes();
      render();
    },
    destroy() {
      observer?.disconnect();
      root.remove();
    },
  };

  const observer = new ResizeObserver(() => {
    if (!wrap.node()) return;
    const w = wrap.node().clientWidth;
    if (w && Math.abs(w - width) > 2) api.resize();
  });
  observer.observe(wrap.node());

  layout();
  drawAxes();
  render();

  return api;
}

export default { createParallelChart, AXIS_DEFS, GENRE_COLORS, axisScores };
