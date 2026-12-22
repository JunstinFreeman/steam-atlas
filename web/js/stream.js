// stream.js —— V4 类型演化主题流（ThemeRiver / streamgraph）
// 负责人：M4。数据源：data.genreYear（年份 × 类型计数），由 dataLoader 统一加载。
//
// 设计口径：
//   - 每条流带代表一个核心类型；流带宽度 = 该类型当年新发行游戏数；
//   - 颜色与 V1/V3/V6 共用 networkShared.js 的类型色板，保证整体视觉一致；
//   - 顶部「起始年份」筛选作用于本视图（只显示 year >= yearMin 的年份）；
//   - 点击流带或类型按钮，按 store.setFilters({ genre }) 联动全局类型筛选；
//   - 2025 年数据仅含 1–3 月，图中固定提示，避免误读为断崖；
//   - render 内不写 store，所有交互统一经 store 单向流动。

import { GENRES, genreColor, numberText } from './networkShared.js';

let chart = null;
let host = null;
let storeRef = null;
let observer = null;
let unsubscribe = null;
let lastRows = null;
let lastGenres = null;
let lastGenre = null;
let lastYearMin = null;
let yearTotals = new Map();

const toggleGenre = (current, clicked) => (clicked === current ? 'all' : clicked);
const yearDate = (year) => `${year}-01-01`;

function parseDatum(params) {
  const raw = params?.data;
  if (Array.isArray(raw)) {
    return { year: String(raw[0]).slice(0, 4), value: Number(raw[1]) || 0, genre: raw[2] };
  }
  if (raw && Array.isArray(raw.value)) {
    return { year: String(raw.value[0]).slice(0, 4), value: Number(raw.value[1]) || 0, genre: raw.value[2] };
  }
  return {
    year: String(params?.name ?? '').slice(0, 4),
    value: Number(params?.value) || 0,
    genre: params?.seriesName || '',
  };
}

function tooltipHtml(params) {
  const { year, value, genre } = parseDatum(params);
  const total = yearTotals.get(year) || 0;
  const share = total ? ((value / total) * 100).toFixed(1) : '0.0';
  const incomplete = year === '2025'
    ? '<div style="margin-top:6px;color:#fbbf24">2025 仅含 1–3 月，非完整年度</div>'
    : '';
  return (
    `<div style="font-weight:700;margin-bottom:4px">${year} · ${genre}</div>` +
    `当年新发行：<b>${numberText(value)}</b> 款<br/>` +
    `占该年已统计类型：<b>${share}%</b>（合计 ${numberText(total)}）<br/>` +
    `<span style="color:#94a3b8">点击流带可按 ${genre} 筛选全局视图</span>${incomplete}`
  );
}

function buildRiverData(rows, genres, yearMin) {
  const data = [];
  yearTotals = new Map();
  for (const row of rows) {
    const year = Number(row.year);
    if (!Number.isFinite(year) || year < yearMin) continue;
    let total = 0;
    for (const genre of genres) total += Number(row[genre]) || 0;
    yearTotals.set(String(year), total);
    for (const genre of genres) {
      data.push([yearDate(year), Number(row[genre]) || 0, genre]);
    }
  }
  return data;
}

function buildOption(rows, genres, yearMin, active) {
  const data = buildRiverData(rows, genres, yearMin);
  const years = [...yearTotals.keys()].map(Number).sort((a, b) => a - b);
  const first = years[0] ?? 1997;
  const last = years[years.length - 1] ?? 2025;
  const activeText = active === 'all' ? '全部类型' : `聚焦 ${active}`;

  return {
    animationDuration: 320,
    color: genres.map((g) => genreColor(g)),
    title: {
      text: '类型演化主题流',
      subtext: `流带宽度＝当年新发行游戏数 · ${first}–${last} · ${activeText}`,
      left: 8,
      top: 2,
      textStyle: { fontSize: 13, fontWeight: 700, color: '#334155' },
      subtextStyle: { fontSize: 11, color: '#94a3b8' },
    },
    grid: { left: 8, right: 10, top: 46, bottom: 4, containLabel: true },
    tooltip: {
      confine: true,
      trigger: 'item',
      formatter: tooltipHtml,
    },
    legend: { show: false },
    singleAxis: {
      type: 'time',
      min: yearDate(first),
      max: `${last}-12-31`,
      top: 52,
      bottom: 26,
      left: 12,
      right: 12,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: '#64748b',
        fontSize: 10,
        hideOverlap: true,
        formatter: (value) => String(new Date(value).getUTCFullYear()),
      },
      splitLine: { show: true, lineStyle: { color: '#e2e8f0', type: 'dashed' } },
    },
    series: [
      {
        name: '类型演化',
        type: 'themeRiver',
        data,
        itemStyle: { borderColor: '#ffffff', borderWidth: 0.6 },
        emphasis: { focus: 'series', itemStyle: { shadowBlur: 10, shadowColor: 'rgba(15,23,42,0.25)' } },
        label: { show: false },
      },
    ],
  };
}

function syncChips(active) {
  if (!host) return;
  for (const btn of host.querySelectorAll('[data-genre]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.genre === active));
  }
  const status = host.querySelector('[data-role="genre-status"]');
  if (status) status.textContent = active === 'all' ? '当前显示全部类型' : `当前聚焦：${active}`;
}

function render(state) {
  if (!chart || !host) return;
  const rows = state?.data?.genreYear;
  if (!Array.isArray(rows) || rows.length === 0) {
    chart.clear();
    lastRows = lastGenres = lastGenre = lastYearMin = null;
    return;
  }

  const genres = GENRES.filter((g) => rows.some((r) => Number(r[g]) > 0));
  const active = state.filters?.genre ?? 'all';
  const yearMin = Number(state.filters?.yearMin ?? 1997);

  syncChips(active);

  if (lastRows === rows && lastGenres === genres && lastGenre === active && lastYearMin === yearMin) return;
  lastRows = rows;
  lastGenres = genres;
  lastGenre = active;
  lastYearMin = yearMin;

  chart.setOption(buildOption(rows, genres, yearMin, active), { notMerge: true });
}

export default {
  init(container, nextStore) {
    const echarts = globalThis.echarts;
    if (!echarts || typeof echarts.init !== 'function') {
      console.error('[stream] 未找到全局 echarts（页面需先加载 lib/echarts.min.js）');
      return;
    }
    if (unsubscribe) unsubscribe();
    if (observer) observer.disconnect();
    if (chart) chart.dispose();

    host = container;
    storeRef = nextStore;
    host.classList.add('m4-stream');
    host.innerHTML = `
      <div class="m4-toolbar">
        <span class="m4-toolbar-title">快速聚焦类型</span>
        <span class="m4-genre-status" data-role="genre-status">当前显示全部类型</span>
      </div>
      <div class="m4-chips" data-role="chips">
        ${GENRES.map((g) => `<button type="button" class="m4-chip" data-genre="${g}" aria-pressed="false"><i style="background:${genreColor(g)}"></i>${g}</button>`).join('')}
      </div>
      <div class="m4-chart" data-role="chart" role="img" aria-label="按年份展示 11 个游戏类型新发行数量的主题流图"></div>
      <p class="m4-note">流带宽度＝该类型当年新发行游戏数；点击流带或上方类型按钮可按类型筛选全局视图。<b>2025 年仅统计 1–3 月</b>，不可与完整年份直接比较。</p>
    `;
    const chartDom = host.querySelector('[data-role="chart"]');
    chart = echarts.init(chartDom);

    host.querySelector('[data-role="chips"]').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-genre]');
      if (!btn || !storeRef) return;
      const genre = btn.dataset.genre;
      const current = storeRef.get().filters?.genre ?? 'all';
      storeRef.setFilters({ genre: toggleGenre(current, genre) });
    });

    chart.on('click', (params) => {
      if (!storeRef) return;
      const { genre } = parseDatum(params);
      if (!genre || !GENRES.includes(genre)) return;
      const current = storeRef.get().filters?.genre ?? 'all';
      storeRef.setFilters({ genre: toggleGenre(current, genre) });
    });

    observer = new ResizeObserver(() => chart?.resize());
    observer.observe(chartDom);
    unsubscribe = storeRef.subscribe(render);
    render(storeRef.get());
  },

  render,

  destroy() {
    if (unsubscribe) unsubscribe();
    unsubscribe = null;
    if (observer) observer.disconnect();
    observer = null;
    if (chart) chart.dispose();
    chart = null;
    host = null;
    storeRef = null;
  },
};
