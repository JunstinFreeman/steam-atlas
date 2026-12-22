// heatmap.js —— V2 类型共现热力图
// 负责人：M4（M1 协作集成）。数据源：data.genreMatrix（对角线=该类型游戏数，非对角线=共现数）。
//
// 编码设计（口径见 docs/interface.md + M2 交付说明第 5 节）：
//   - 颜色 = 余弦归一化相似度 S(a,b) = C(a,b) / sqrt(C(a,a)·C(b,b))，对角线恒为 1；
//     用归一化而非原始计数着色，避免大类型（Action/Casual）吞掉结构（M2 建议口径）。
//   - 数字 = 共现游戏数（全量 85,829 款口径；与 V1/V5/V6 的 2,420 抽样口径不同，不可混读）。
//   - 交互：hover 显示共现数与相似度；点击任意单元格按「行类型」联动全局筛选
//     （再次点击同一类型取消 → 'all'）；点击轴标签等价于点击该类型。
//   - 筛选联动：filters.genre 为某类型时，该类型的行/列十字高亮，其余淡化；
//     热力图来自全量统计，本身不随价格/年份/搜索等其它筛选变化，仅响应 genre。
//   - 单向数据流：交互只经 store.setFilters 写回，由订阅通知统一刷新，不在 render 内写 store。

// ==================== 纯计算（可独立测试） ====================

// 余弦归一化着色色带（浅蓝 → 蓝 → 深藏青）
const STOPS = [
  [0.0, [239, 246, 255]], // #eff6ff
  [0.5, [59, 130, 246]],  // #3b82f6
  [1.0, [30, 58, 138]],   // #1e3a8a
];

/** s ∈ [0,1] → rgb 颜色（三档线性插值） */
export function colorFor(s) {
  const t = Math.min(1, Math.max(0, s));
  let lo = STOPS[0];
  let hi = STOPS[STOPS.length - 1];
  for (let k = 1; k < STOPS.length; k++) {
    if (t <= STOPS[k][0]) {
      lo = STOPS[k - 1];
      hi = STOPS[k];
      break;
    }
  }
  const span = hi[0] - lo[0] || 1;
  const u = (t - lo[0]) / span;
  const [r, g, b] = lo[1].map((v, idx) => Math.round(v + (hi[1][idx] - v) * u));
  return `rgb(${r},${g},${b})`;
}

/** 计数显示：≥1000 缩写为 k（如 16569 → "16.6k"） */
export function fmtCount(n) {
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(n);
}

/** 点击语义：点当前已激活的类型 → 取消（'all'）；否则切换为该类型 */
export function toggleGenre(current, clicked) {
  return clicked === current ? 'all' : clicked;
}

/**
 * 由 genreMatrix 生成 ECharts heatmap 的 data 数组（n×n 格）。
 * activeGenre 为 'all' 或某类型：非该类型的行/列整格淡化（opacity 0.16）。
 * 每格携带自定义字段（gy/gx/s/rowCount/colCount/diag/on），供 tooltip 与 label 回调使用。
 */
export function buildCells(genreMatrix, activeGenre = 'all') {
  const { genres, matrix } = genreMatrix;
  const n = genres.length;
  const activeIdx = activeGenre === 'all' ? -1 : genres.indexOf(activeGenre);

  const cells = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const count = matrix[i][j];
      const rowCount = matrix[i][i];
      const colCount = matrix[j][j];
      const diag = i === j;
      const s = diag ? 1 : count / Math.sqrt(rowCount * colCount);
      const on = activeIdx === -1 || i === activeIdx || j === activeIdx;

      cells.push({
        value: [j, i, count], // ECharts heatmap: [x 索引, y 索引, 数值]
        i,
        j,
        count,
        s,
        diag,
        on,
        gx: genres[j],
        gy: genres[i],
        rowCount,
        colCount,
        itemStyle: {
          color: colorFor(s),
          opacity: on ? 1 : 0.16,
          borderColor: diag ? '#475569' : '#ffffff',
          borderWidth: diag && on ? 2.5 : 1.5,
        },
      });
    }
  }
  return cells;
}

// ==================== ECharts 配置 ====================

function tooltipHtml(d) {
  if (!d) return '';
  const f = (n) => n.toLocaleString('en-US');
  if (d.diag) {
    return (
      `<b>${d.gx}</b><br/>` +
      `全量含该类型游戏：<b>${f(d.count)}</b> 款<br/>` +
      `<span style="color:#94a3b8">对角自相似 = 1（颜色参照）</span>`
    );
  }
  return (
    `<b>${d.gy} × ${d.gx}</b><br/>` +
    `同时拥有两类型：<b>${f(d.count)}</b> 款<br/>` +
    `余弦相似度 S = <b>${d.s.toFixed(3)}</b><br/>` +
    `<span style="color:#94a3b8">规模：${d.gy} ${f(d.rowCount)} / ${d.gx} ${f(d.colCount)}</span>`
  );
}

function baseOption(genres) {
  return {
    animationDuration: 250,
    title: {
      text: '类型共现热力图（余弦归一化着色）',
      subtext: '',
      left: 8,
      top: 2,
      textStyle: { fontSize: 13, fontWeight: 700, color: '#334155' },
      subtextStyle: { fontSize: 11, color: '#94a3b8' },
    },
    grid: { left: 4, right: 10, top: 54, bottom: 4, containLabel: true },
    tooltip: {
      confine: true,
      formatter: (p) => tooltipHtml(p.data),
    },
    xAxis: {
      type: 'category',
      data: genres,
      position: 'bottom',
      axisLabel: { rotate: 45, fontSize: 11, interval: 0, color: '#475569' },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'category',
      data: genres,
      inverse: true, // 首类型（Action）在上，与矩阵行序一致
      axisLabel: { fontSize: 11, interval: 0, color: '#475569' },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    series: [
      {
        name: 'cooccurrence',
        type: 'heatmap',
        data: [],
        label: {
          show: true,
          fontSize: 10,
          formatter: (p) => fmtCount(p.data.count),
          color: (p) =>
            !p.data.on ? '#cbd5e1' : p.data.s > 0.62 ? '#f8fafc' : '#334155',
        },
        emphasis: {
          itemStyle: {
            borderColor: '#0f172a',
            borderWidth: 2,
            shadowBlur: 8,
            shadowColor: 'rgba(15,23,42,0.3)',
          },
        },
        itemStyle: { borderRadius: 3 },
      },
    ],
  };
}

function subtitle(active) {
  if (active === 'all') {
    return '颜色=余弦相似度 S，数字=共现游戏数（全量口径）；点击任意格子按行类型筛选，再点取消';
  }
  return `当前筛选：${active} —— 行/列十字高亮；再次点击该类型取消`;
}

// ==================== 视图模块（模块级单例状态） ====================

let chart = null;
let lastData = null;   // 数据包引用（重新加载时整体重建）
let lastGenres = null; // 类型列表引用（变更时需重建坐标轴）
let lastActive = null; // 上次激活类型（无变化时跳过重绘）

function render(state) {
  if (!chart) return;
  const gm = state?.data?.genreMatrix;
  if (!gm || !Array.isArray(gm.genres) || !Array.isArray(gm.matrix)) {
    chart.clear();
    lastData = null;
    lastGenres = null;
    lastActive = null;
    return;
  }

  const active = state.filters?.genre ?? 'all';

  // 数据与激活类型都没变（如价格/年份/搜索筛选变化）→ 跳过，避免无谓 setOption
  if (lastData === gm && lastGenres === gm.genres && lastActive === active) return;

  const needFull = lastGenres !== gm.genres; // 首次或数据重载 → 重建坐标系
  lastData = gm;
  lastGenres = gm.genres;
  lastActive = active;

  const cells = buildCells(gm, active);
  const sub = subtitle(active);

  if (needFull) {
    const base = baseOption(gm.genres);
    chart.setOption(
      {
        ...base,
        title: { ...base.title, subtext: sub },
        series: [{ ...base.series[0], data: cells }],
      },
      { notMerge: true }
    );
  } else {
    chart.setOption({ title: { subtext: sub }, series: [{ data: cells }] });
  }
}

export default {
  /**
   * 初始化 ECharts 实例、绑定点击联动与 store 订阅，并完成首次渲染。
   * 契约见 docs/interface.md：render 由 state 现算，交互只写 store。
   */
  init(container, store) {
    const echarts = globalThis.echarts;
    if (!echarts || typeof echarts.init !== 'function') {
      console.error('[heatmap] 未找到全局 echarts（index.html 需先加载 lib/echarts.min.js）');
      return;
    }
    if (echarts.getInstanceByDom && echarts.getInstanceByDom(container)) {
      echarts.getInstanceByDom(container).dispose();
    }

    container.style.height = '460px';
    chart = echarts.init(container);

    // 点击：任意单元格按行类型筛选；轴标签点击等价（ECharts 会把轴标签点击
    // 以 componentType: 'xAxis'/'yAxis' + value 投递到同一 click 事件）。
    chart.on('click', (params) => {
      const current = store.get().filters?.genre ?? 'all';
      let target = null;
      if (params.componentType === 'series' && params.data) {
        target = params.data.gy;
      } else if (params.componentType === 'xAxis' || params.componentType === 'yAxis') {
        target = params.value;
      }
      if (!target || target === 'all') return;
      store.setFilters({ genre: toggleGenre(current, target) });
    });

    const onResize = () => {
      if (chart) chart.resize();
    };
    window.addEventListener('resize', onResize);

    store.subscribe(render);
    render(store.get());
  },

  render,
};
