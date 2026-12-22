// V3：全量共现强度 + 平均连接层次 + Holten 层次边绑定。
import { buildGenreHierarchy, genreColor, numberText } from './networkShared.js';
const d3 = globalThis.d3;
let host, store, svg, info, observer, unsubscribe, state, hoverGenre = null;
let minSimilarity = .15, beta = .85, previousMatrix, previousGenre;

function init(container, nextStore) {
  destroy(); host = container; store = nextStore; minSimilarity = .15; beta = .85; hoverGenre = null;
  previousMatrix = previousGenre = undefined;
  host.classList.add('m3-genre-network');
  host.innerHTML = `<div class="m3-toolbar">
    <label>共现阈值 <output data-value="similarity">0.15</output><input aria-label="类型共现阈值" type="range" min="0" max="0.5" step="0.01" value="0.15" data-control="similarity"></label>
    <label>绑定强度 <output data-value="beta">0.85</output><input aria-label="类型边绑定强度" type="range" min="0" max="1" step="0.05" value="0.85" data-control="beta"></label>
    <button data-action="reset">显示全部类型</button></div>
    <p class="m3-muted">全量类型共现 · 节点大小＝类型规模 · 边宽＝归一化共现强度</p>
    <svg role="group" aria-label="类型共现网络，聚焦类型后按回车筛选"></svg>
    <p class="m3-genre-info" role="status"></p>
    <details class="m3-relation-list"><summary>查看最强类型关系（最多 8 组）</summary>
      <table class="m3-relations"><thead><tr><th scope="col">类型关系</th><th scope="col">共现游戏数</th><th scope="col">强度</th></tr></thead><tbody></tbody></table>
    </details>
    <details class="m3-method"><summary>边绑定方法与统计口径</summary>
      <p>以 C(a,b) / √(C(a,a) × C(b,b)) 归一化共现数量。根据该相似度做平均连接聚合，推导类型层次，再沿树路径绘制 Holten 绑定曲线。层次仅用于组织路径，不代表 Steam 官方分类或经过验证的群落。</p>
      <p>本图基于全量 85,829 款含白名单类型的游戏；顶部价格、年份、名称筛选仅作用于游戏级视图，不重算本图。点击类型会筛选游戏主类型。</p>
    </details>`;
  svg = d3.select(host.querySelector('svg')); info = host.querySelector('.m3-genre-info');
  host.querySelector('[data-action="reset"]').addEventListener('click', () => store.setFilters({ genre: 'all' }));
  for (const input of host.querySelectorAll('input')) input.addEventListener('input', () => {
    const value = Number(input.value);
    if (input.dataset.control === 'similarity') minSimilarity = value; else beta = value;
    host.querySelector(`[data-value="${input.dataset.control}"]`).textContent = value.toFixed(2); render(store.get());
  });
  observer = new ResizeObserver(() => render(store.get())); observer.observe(container);
  // 游戏悬停/选中不影响全量共现图，避免鼠标移动导致重复生成整棵树。
  unsubscribe = store.subscribe(next => {
    if (next.data?.genreMatrix !== previousMatrix || next.filters.genre !== previousGenre) render(next);
  });
  render(store.get());
}

function render(next) {
  if (!host || !next.data) return;
  state = next; previousMatrix = next.data.genreMatrix; previousGenre = next.filters.genre;
  const { genres, matrix } = next.data.genreMatrix;
  const hierarchy = d3.hierarchy(buildGenreHierarchy(genres, matrix));
  const size = 580, radius = 180;
  d3.cluster().size([2 * Math.PI, radius])(hierarchy);
  const leafByName = new Map(hierarchy.leaves().map(n => [n.data.name, n]));
  const edges = [];
  for (let i = 0; i < genres.length; i++) for (let j = i + 1; j < genres.length; j++) {
    const denominator = Math.sqrt(matrix[i][i] * matrix[j][j]);
    const similarity = denominator ? matrix[i][j] / denominator : 0;
    if (similarity >= minSimilarity && matrix[i][j] > 0) edges.push({
      key: `${i}-${j}`, a: genres[i], b: genres[j], count: matrix[i][j], similarity,
      path: leafByName.get(genres[i]).path(leafByName.get(genres[j])),
    });
  }
  svg.attr('viewBox', `${-size / 2} ${-size / 2} ${size} ${size}`);
  const line = d3.lineRadial().curve(d3.curveBundle.beta(beta)).radius(n => n.y).angle(n => n.x);
  const edgeLayer = svg.selectAll('g.m3-bundle-edges').data([null]).join('g').attr('class', 'm3-bundle-edges');
  const paths = edgeLayer.selectAll('path').data(edges, e => e.key).join('path')
    .attr('d', e => line(e.path)).attr('fill', 'none').attr('stroke-width', e => 1 + e.similarity * 12).attr('stroke', '#7e9dbb');
  paths.selectAll('title').data(e => [e]).join('title')
    .text(e => `${e.a} × ${e.b}：${numberText(e.count)} 款；归一化共现 ${e.similarity.toFixed(3)}`);
  paths.on('pointerenter', function(event, e) {
    d3.select(this).attr('stroke', '#1d4ed8').attr('stroke-opacity', 1).raise();
    info.textContent = `${e.a} × ${e.b} · 共现 ${numberText(e.count)} 款 · 强度 ${e.similarity.toFixed(3)}`;
  }).on('pointerleave', () => updateHighlight());
  const nodeLayer = svg.selectAll('g.m3-bundle-nodes').data([null]).join('g').attr('class', 'm3-bundle-nodes');
  const groups = nodeLayer.selectAll('g').data(hierarchy.leaves(), n => n.data.name).join(enter => {
    const group = enter.append('g').attr('tabindex', 0).attr('role', 'button').attr('class', 'm3-type-node');
    group.append('circle'); group.append('circle').attr('class', 'm3-type-hit').attr('r', 20).attr('fill', 'transparent');
    group.append('text'); group.append('title'); return group;
  }).attr('transform', n => `rotate(${n.x * 180 / Math.PI - 90}) translate(${n.y},0)`)
    .attr('aria-label', n => `${n.data.name}，${numberText(matrix[genres.indexOf(n.data.name)][genres.indexOf(n.data.name)])} 款，点击筛选`)
    .attr('aria-pressed', n => next.filters.genre === n.data.name);
  const scale = d3.scaleSqrt().domain([0, d3.max(matrix, (row, i) => row[i])]).range([4, 13]);
  groups.select('circle').attr('r', n => { const i = genres.indexOf(n.data.name); return scale(matrix[i][i]); })
    .attr('fill', n => genreColor(n.data.name)).attr('stroke-width', 2);
  groups.select('text').attr('dy', '.32em').attr('x', n => n.x < Math.PI ? 18 : -18)
    .style('font-size', `${Math.min(20, 12 * 580 / Math.max(300, host.querySelector('svg').clientWidth || 580))}px`)
    .attr('text-anchor', n => n.x < Math.PI ? 'start' : 'end')
    .attr('transform', n => n.x >= Math.PI ? 'rotate(180)' : null)
    .text(n => ({ 'Massively Multiplayer': 'MMO', 'Free To Play': 'Free to Play' }[n.data.name] || n.data.name));
  groups.select('title').text(n => {
    const i = genres.indexOf(n.data.name); return `${n.data.name}：${numberText(matrix[i][i])} 款（可多类型重复计数）`;
  });
  const choose = n => store.setFilters({ genre: store.get().filters.genre === n.data.name ? 'all' : n.data.name });
  groups.on('click', (event, n) => choose(n)).on('keydown', (event, n) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(n); }
  }).on('pointerenter focus', (event, n) => { hoverGenre = n.data.name; updateHighlight(); })
    .on('pointerleave blur', () => { hoverGenre = null; updateHighlight(); });

  function updateHighlight() {
    const selected = state.filters.genre, focused = hoverGenre || (selected !== 'all' ? selected : null);
    const connected = new Set(focused ? [focused] : genres);
    for (const e of edges) if (e.a === focused || e.b === focused) { connected.add(e.a); connected.add(e.b); }
    paths.attr('stroke', e => focused && (e.a === focused || e.b === focused) ? genreColor(focused) : '#7e9dbb')
      .attr('stroke-opacity', e => !focused ? .45 : e.a === focused || e.b === focused ? .85 : .045);
    groups.attr('opacity', n => connected.has(n.data.name) ? 1 : .25);
    groups.select('circle').attr('stroke', n => n.data.name === selected ? '#0f172a' : '#fff');
    groups.select('text').attr('font-weight', n => n.data.name === selected || n.data.name === focused ? 700 : 400);
    const strongest = [...edges].filter(e => !focused || e.a === focused || e.b === focused).sort((a, b) => b.similarity - a.similarity)[0];
    info.textContent = `${genres.length} 个类型 · ${edges.length} 条关系${focused ? ` · 聚焦 ${focused}` : ''} · ` +
      (strongest ? `最强关系 ${strongest.a} × ${strongest.b}（${strongest.similarity.toFixed(3)}）` : '当前阈值下没有关系，请降低阈值');
  }
  updateHighlight();
  const tbody = host.querySelector('.m3-relations tbody'); tbody.replaceChildren();
  for (const edge of [...edges].sort((a, b) => b.similarity - a.similarity).slice(0, 8)) {
    const tr = document.createElement('tr');
    for (const value of [`${edge.a} × ${edge.b}`, numberText(edge.count), edge.similarity.toFixed(3)]) {
      const td = document.createElement('td'); td.textContent = value; tr.append(td);
    }
    tbody.append(tr);
  }
  if (!edges.length) {
    const tr = document.createElement('tr'), td = document.createElement('td');
    td.colSpan = 3; td.textContent = '当前阈值下没有类型关系。'; tr.append(td); tbody.append(tr);
  }
}

function destroy() { observer?.disconnect(); unsubscribe?.(); host = null; }
export default { init, render, destroy };
