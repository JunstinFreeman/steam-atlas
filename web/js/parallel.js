// parallel.js —— V5 多维平行坐标（视图模块，M5 负责）
// 数据源：store.data.attributes（7 个数值维度）+ store.data.nodesById（主类型/名称）
// 契约：export default { init(container, store), render(state) }（见 docs/interface.md v1.0）
//
// 交互与联动约定：
//   - 逐轴刷选取交集，结果写入 store.selection（高亮，不改变可见性口径），
//     与 dataLoader.visibleNodes 的 filters 口径解耦，避免「刷选 → 过滤 → 刷选」的环；
//   - 悬停写 store.hover，点击写 store.selected；
//   - 图例点击写 store.setFilters({ genre })，与全局筛选联动；
//   - 清空刷选写 store.selection = []。
// 说明：刷选区间本身不进入全局 state（契约未定义 brushRanges 字段），由视图内部保存；
//      若 M1 后续在 store 中增加 brushRanges，可在此处平滑接入。

import { visibleNodes } from './dataLoader.js';
import { createParallelChart, AXIS_DEFS, axisScores } from './v5/parallelChart.js';

const DEFAULT_AXES = Object.values(AXIS_DEFS).filter((d) => d.defaultOn).map((d) => d.key);

function joinRows(state) {
  const attrs = state?.data?.attributes ?? [];
  const nodesById = state?.data?.nodesById;
  const nodes = visibleNodes(state);
  if (!nodesById) return [];
  // 以可见节点为准（保持与全局筛选同口径），再按 id 关联属性
  const attrById = new Map(attrs.map((a) => [a.id, a]));
  const rows = [];
  for (const n of nodes) {
    const a = attrById.get(n.id);
    if (!a) continue;
    rows.push({
      id: n.id, name: n.name, genre: n.genre,
      price: a.price, year: a.year, pct_pos: a.pct_pos,
      num_reviews: a.num_reviews, owners_mid: a.owners_mid,
      peak_ccu: a.peak_ccu, playtime: a.playtime,
    });
  }
  return rows;
}

export default {
  init(container, store) {
    const root = document.createElement('div');
    root.className = 'v5-view';
    const bar = document.createElement('div');
    bar.className = 'v5-toolbar';
    bar.innerHTML = `
      <span class="v5-count" data-role="count">—</span>
      <label class="v5-check"><input type="checkbox" data-axis="playtime" checked> 游玩时长轴</label>
      <label class="v5-check"><input type="checkbox" data-axis="peak_ccu"> 峰值在线轴</label>
      <label class="v5-check"><input type="checkbox" data-role="rank"> 按类型可分性排序</label>
      <label class="v5-check">色带
        <select data-role="color">
          <option value="genre">主类型</option>
          <option value="rating">好评率</option>
        </select>
      </label>
      <button type="button" data-role="clear">清除刷选</button>
      <button type="button" data-role="download">导出刷选清单</button>`;
    const chartBox = document.createElement('div');
    chartBox.className = 'v5-chart';
    root.append(bar, chartBox);
    container.appendChild(root);

    const countEl = bar.querySelector('[data-role="count"]');
    const rankBox = bar.querySelector('[data-role="rank"]');
    const colorSel = bar.querySelector('[data-role="color"]');

    let currentRows = [];
    let lastDataKey = null;

    const chart = createParallelChart(chartBox, {
      rows: [],
      height: 430,
      onBrush: (ids, meta) => {
        // 刷选结果只写 selection；空集合也写（表示清空）
        store.set({ selection: ids });
        updateCount(ids.length, meta);
      },
      onHover: (id) => store.set({ hover: id }),
      onClick: (id) => store.set({ selected: id }),
      onLegendClick: (genre, active) => {
        store.setFilters({ genre: active === genre ? 'all' : genre });
      },
    });

    function updateCount(n, meta) {
      const total = currentRows.length;
      if (!meta || !meta.n) {
        countEl.textContent = `可见 ${total.toLocaleString()} 款 · 拖动坐标轴上的刷选框筛选`;
        countEl.classList.remove('is-active');
      } else {
        countEl.textContent = `刷选命中 ${n.toLocaleString()} / ${total.toLocaleString()} 款（${((n / Math.max(1, total)) * 100).toFixed(1)}%）`;
        countEl.classList.add('is-active');
      }
    }

    const axisKeys = () => {
      const extra = Array.from(bar.querySelectorAll('[data-axis]'))
        .filter((b) => b.checked).map((b) => b.dataset.axis);
      return DEFAULT_AXES.filter((k) => k !== 'playtime' && k !== 'peak_ccu')
        .concat(['playtime', 'peak_ccu'].filter((k) => extra.includes(k)));
    };

    bar.addEventListener('change', (e) => {
      const t = e.target;
      if (t.matches('[data-axis]')) {
        chart.setAxes(axisKeys());
        rankBox.checked = false;
        updateCount(0, null);
        return;
      }
      if (t === colorSel) chart.setColorMode(t.value);
    });

    rankBox.addEventListener('change', () => {
      if (rankBox.checked) {
        chart.setAxes(axisKeys());
        const ranked = chart.rankAxes();
        console.info('[V5] 轴可分性（η²，越大越能区分主类型）：',
          ranked.map((s) => `${AXIS_DEFS[s.key].short} ${s.eta2.toFixed(3)}`).join(' | '));
      } else {
        chart.setAxes(axisKeys());
      }
      updateCount(0, null);
    });

    bar.querySelector('[data-role="clear"]').addEventListener('click', () => {
      chart.clearBrushes(true);
      updateCount(0, null);
    });

    bar.querySelector('[data-role="download"]').addEventListener('click', () => {
      const ids = chart.getBrushedIds();
      const rows = ids ? currentRows.filter((r) => ids.includes(r.id)) : currentRows;
      const header = ['appid', 'name', 'genre', 'price', 'year', 'pct_pos', 'num_reviews', 'owners_mid', 'playtime', 'peak_ccu'];
      const lines = [header.join(',')].concat(rows.map((r) => header.map((k) => {
        const v = r[k];
        return v == null ? '' : `"${String(v).replace(/"/g, '""')}"`;
      }).join(',')));
      const blob = new Blob([`\ufeff${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `V5_刷选清单_${ids ? ids.length : '全部'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });

    function render(state) {
      if (!state?.data) return;
      const dataKey = `${state.data.nodes.length}|${JSON.stringify(state.filters)}`;
      if (dataKey !== lastDataKey) {
        currentRows = joinRows(state);
        chart.setRows(currentRows);
        lastDataKey = dataKey;
        updateCount(0, null);
      }
      chart.setSelection(state.selection || []);
      chart.setHover(state.hover ?? null);
      chart.setActiveGenre(state.filters?.genre ?? 'all');
    }

    store.subscribe(render);
    render(store.get());
    return { update: render, resize: () => chart.resize() };
  },

  render(state) {
    // 契约占位：实际订阅在 init 内完成（与 store 的订阅式渲染一致）
    void state;
  },
};
