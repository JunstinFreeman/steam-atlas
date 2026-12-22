// mds.js —— V6 MDS 布局渲染（与 V1 力引导布局对照）
// 负责人：M4。坐标由 M2 的 04_mds_layout.py 离线生成，dataLoader 已并入 node.mx/my。
//
// 编码与 V1 保持一致：颜色＝主类型，半径＝评论数平方根，虚线描边＝免费游戏。
// 交互：悬停跨视图高亮、点击选中/Shift 多选、滚轮缩放与拖拽平移、类型包络开关。
// 说明：MDS 保留全局 Jaccard 距离；圆盘形态说明类型边界是渐变过渡而非硬边界。

import { GENRES, genreColor, nodeRadius, numberText } from './networkShared.js';
import { visibleNodes } from './dataLoader.js';

const d3 = globalThis.d3;

let host = null;
let storeRef = null;
let stage = null;
let svg = null;
let root = null;
let hullLayer = null;
let pointLayer = null;
let tooltip = null;
let observer = null;
let unsubscribe = null;
let zoom = null;
let circles = null;
let hullPaths = null;
let currentById = new Map();
let lastSignature = '';
let lastDataRef = null;
let showHulls = false;

const toggleGenre = (current, clicked) => (clicked === current ? 'all' : clicked);
const fmtPrice = (v) => (v == null ? '暂无数据' : `$${Number(v).toFixed(2)}`);

function tooltipHtml(n) {
  return (
    `<div style="font-weight:700;margin-bottom:4px">${n.name}</div>` +
    `类型：${n.genre}<br/>` +
    `发行年份：${n.year ?? '未知'} · 价格：${fmtPrice(n.price)}<br/>` +
    `评论数：${numberText(n.num_reviews)}<br/>` +
    `<span style="color:#94a3b8">MDS：(${Number(n.mx).toFixed(3)}, ${Number(n.my).toFixed(3)})</span>`
  );
}

function moveTooltip(event) {
  if (!tooltip || !stage) return;
  const rect = stage.getBoundingClientRect();
  tooltip.style.left = `${Math.min(rect.width - 250, event.clientX - rect.left + 14)}px`;
  tooltip.style.top = `${Math.max(8, event.clientY - rect.top - 12)}px`;
}

function syncLegend(active) {
  if (!host) return;
  for (const btn of host.querySelectorAll('[data-genre]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.genre === active));
  }
}

function updateHighlight(state) {
  if (!circles) return;
  const active = state.filters?.genre ?? 'all';
  const selected = state.selected;
  const selection = new Set(state.selection || []);
  const hover = currentById.has(state.hover) ? state.hover : null;

  circles
    .attr('opacity', (d) => {
      if (hover) return d.id === hover ? 1 : 0.14;
      if (active !== 'all' && d.genre !== active) return 0.12;
      if (selected || selection.size) {
        return d.id === selected || selection.has(d.id) ? 1 : 0.26;
      }
      return 0.82;
    })
    .attr('stroke', (d) => (d.id === selected ? '#0f172a' : selection.has(d.id) ? '#dc2626' : '#ffffff'))
    .attr('stroke-width', (d) => (d.id === selected ? 2.6 : selection.has(d.id) ? 2.2 : 1))
    .attr('r', (d) => nodeRadius(d) * (d.id === hover || d.id === selected ? 1.35 : 1));

  if (hullPaths) {
    hullPaths.attr('opacity', (d) => (active === 'all' || d.genre === active ? 1 : 0.2));
  }
  syncLegend(active);
}

function render(state, force = false) {
  if (!host || !svg || !state?.data) return;
  const all = visibleNodes(state);
  const nodes = all.filter((n) => Number.isFinite(n.mx) && Number.isFinite(n.my));
  currentById = new Map(nodes.map((n) => [n.id, n]));

  const signature = [
    JSON.stringify(state.filters || {}),
    nodes.length,
    all.length,
    showHulls ? 'hull' : 'plain',
  ].join('|');

  if (!force && signature === lastSignature && lastDataRef === state.data) {
    updateHighlight(state);
    return;
  }
  lastSignature = signature;
  lastDataRef = state.data;

  const width = Math.max(360, stage.clientWidth || 640);
  const height = width < 520 ? 360 : 430;
  const x = d3.scaleLinear().domain([0.02, 0.98]).range([26, width - 26]);
  const y = d3.scaleLinear().domain([0.02, 0.98]).range([height - 26, 26]);

  svg.attr('viewBox', `0 0 ${width} ${height}`);
  svg.call(zoom.transform, d3.zoomIdentity);

  const empty = host.querySelector('[data-role="empty"]');
  empty.hidden = nodes.length > 0;

  const meta = host.querySelector('[data-role="meta"]');
  meta.textContent = `显示 ${numberText(nodes.length)} / ${numberText(all.length)} 款游戏` +
    (showHulls ? ' · 类型包络已开启' : '');

  const hulls = showHulls
    ? d3.groups(nodes, (d) => d.genre)
        .filter(([, arr]) => arr.length >= 3)
        .map(([genre, arr]) => ({
          genre,
          points: d3.polygonHull(arr.map((d) => [x(d.mx), y(d.my)])),
        }))
        .filter((d) => d.points && d.points.length >= 3)
    : [];

  const line = d3.line().curve(d3.curveCardinalClosed.tension(0.55));
  hullPaths = hullLayer.selectAll('path')
    .data(hulls, (d) => d.genre)
    .join('path')
    .attr('d', (d) => line(d.points))
    .attr('fill', (d) => genreColor(d.genre))
    .attr('fill-opacity', 0.07)
    .attr('stroke', (d) => genreColor(d.genre))
    .attr('stroke-opacity', 0.45)
    .attr('stroke-width', 1.2)
    .attr('pointer-events', 'none');

  circles = pointLayer.selectAll('circle')
    .data(nodes, (d) => d.id)
    .join((enter) => enter.append('circle').attr('tabindex', 0))
    .attr('cx', (d) => x(d.mx))
    .attr('cy', (d) => y(d.my))
    .attr('fill', (d) => genreColor(d.genre))
    .attr('stroke', '#ffffff')
    .attr('stroke-width', 1)
    .attr('stroke-dasharray', (d) => (Number(d.price) === 0 ? '2 2' : null))
    .attr('aria-label', (d) => `${d.name}，${d.genre}，按回车选中`)
    .on('pointerenter', (event, d) => {
      tooltip.innerHTML = tooltipHtml(d);
      tooltip.hidden = false;
      moveTooltip(event);
      storeRef.set({ hover: d.id });
    })
    .on('pointermove', moveTooltip)
    .on('pointerleave', () => {
      tooltip.hidden = true;
      storeRef.set({ hover: null });
    })
    .on('click', (event, d) => {
      event.stopPropagation();
      const current = storeRef.get().selection || [];
      const selection = event.shiftKey
        ? current.includes(d.id)
          ? current.filter((id) => id !== d.id)
          : [...current, d.id]
        : [d.id];
      storeRef.set({ selected: d.id, selection });
    })
    .on('keydown', (event, d) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        storeRef.set({ selected: d.id, selection: [d.id] });
      }
    });

  updateHighlight(state);
}

export default {
  init(container, nextStore) {
    if (!d3) {
      console.error('[mds] 未找到全局 d3（页面需先加载 lib/d3.v7.min.js）');
      return;
    }
    if (unsubscribe) unsubscribe();
    if (observer) observer.disconnect();

    host = container;
    storeRef = nextStore;
    host.classList.add('m4-mds');
    host.innerHTML = `
      <div class="m4-toolbar">
        <label class="m4-check"><input type="checkbox" data-action="hulls"> 显示类型包络</label>
        <button type="button" data-action="reset">复位视图</button>
        <span class="m4-meta" data-role="meta"></span>
      </div>
      <div class="m4-chips" data-role="legend">
        ${GENRES.map((g) => `<button type="button" class="m4-chip" data-genre="${g}" aria-pressed="false"><i style="background:${genreColor(g)}"></i>${g}</button>`).join('')}
      </div>
      <div class="m4-mds-stage" data-role="stage">
        <svg role="img" aria-label="MDS 二维散点图：按标签相似度投影的游戏位置"></svg>
        <div class="m4-tooltip" data-role="tooltip" hidden></div>
        <div class="m4-empty" data-role="empty" hidden>当前筛选下没有可显示的 MDS 坐标。</div>
      </div>
      <p class="m4-note">
        MDS 在 Python 端由 Jaccard 距离离线计算，保留全局距离关系；V1 力引导侧重局部邻接，两者互补。
        实测 stress-1 = 0.387、MDS 平面轮廓系数 = -0.155、同/跨类型平均距离比 = 0.829：
        类型在标签空间确有群落，但在全局二维投影中相互渗透，边界是渐变过渡而非硬边界。
      </p>
    `;

    stage = host.querySelector('[data-role="stage"]');
    tooltip = host.querySelector('[data-role="tooltip"]');
    svg = d3.select(stage.querySelector('svg'));
    root = svg.append('g').attr('class', 'm4-mds-root');
    hullLayer = root.append('g').attr('class', 'm4-hulls');
    pointLayer = root.append('g').attr('class', 'm4-points');

    zoom = d3.zoom()
      .scaleExtent([1, 8])
      .on('zoom', (event) => root.attr('transform', event.transform));
    svg.call(zoom).on('dblclick.zoom', null);

    host.querySelector('[data-action="hulls"]').addEventListener('change', (event) => {
      showHulls = event.target.checked;
      render(storeRef.get(), true);
    });
    host.querySelector('[data-action="reset"]').addEventListener('click', () => {
      svg.call(zoom.transform, d3.zoomIdentity);
    });
    host.querySelector('[data-role="legend"]').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-genre]');
      if (!btn || !storeRef) return;
      const genre = btn.dataset.genre;
      const current = storeRef.get().filters?.genre ?? 'all';
      storeRef.setFilters({ genre: toggleGenre(current, genre) });
    });
    svg.on('click', () => {
      if (storeRef) storeRef.set({ selected: null, selection: [] });
    });

    observer = new ResizeObserver(() => render(storeRef.get(), true));
    observer.observe(stage);
    unsubscribe = storeRef.subscribe(render);
    render(storeRef.get(), true);
  },

  render,

  destroy() {
    if (unsubscribe) unsubscribe();
    unsubscribe = null;
    if (observer) observer.disconnect();
    observer = null;
    host = null;
    storeRef = null;
  },
};
