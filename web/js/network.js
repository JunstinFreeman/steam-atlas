// V1：Canvas 绘制 + d3-force。模拟只使用本地副本，不修改全局数据。
import { visibleNodes, visibleLinks } from './dataLoader.js';
import { GENRES, genreColor, nodeRadius, numberText } from './networkShared.js';
import { DISPLAY_ORDER } from './networkSamples.js';
import { INITIAL_LAYOUT } from './networkLayout.js';
const d3 = globalThis.d3;
const displayRank = new Map(DISPLAY_ORDER.map((id, i) => [id, i]));
let host, store, canvas, ctx, stage, tooltip, details, summary, empty, simulation, svg;
let nodes = [], links = [], byId = new Map(), neighbors = new Map(), cache = new Map();
let state, dataRef, filterKey, width = 800, height = 520, transform;
let threshold = .8, charge = -50, distance = 40, fish = false, paused = false;
let cursor = null, frame = 0, pointerFrame = 0, tree, dragNode, dragStart, suppressClick = false;
let zoom, observer, unsubscribe;
let displayLimit = Infinity, hideIsolated = false, focusId = null, renderer = 'Canvas';
let eligibleCount = 0, sampleCount = 0, isolatedCount = 0, sampledIds = new Set();
let drawTimes = [], initMs = 0, lastPerfUpdate = 0, hoverPanelKey;

function getMetrics() {
  return { renderer, nodes: nodes.length, links: links.length, eligibleCount, sampleCount, isolatedCount,
    displayLimit: Number.isFinite(displayLimit) ? displayLimit : null, hideIsolated, focusId, paused,
    initMs, drawMeanMs: drawTimes.length ? d3.mean(drawTimes) : 0, drawMaxMs: d3.max(drawTimes) || 0,
    measuredFrames: drawTimes.length };
}

function finishDraw(start) {
  drawTimes.push(performance.now() - start); if (drawTimes.length > 60) drawTimes.shift();
  if (performance.now() - lastPerfUpdate > 500) {
    const metrics = getMetrics();
    host.querySelector('.m3-performance').textContent = `${renderer} · 近 ${metrics.measuredFrames} 次平均绘制 ${metrics.drawMeanMs.toFixed(1)} ms · 不含布局计算`;
    lastPerfUpdate = performance.now();
  }
}

function updateSummary() {
  const selected = new Set(state?.selection || []), shownSelected = nodes.filter(n => selected.has(n.id)).length;
  summary.textContent = `${nodes.length.toLocaleString()} / ${state.data.nodes.length.toLocaleString()} 款游戏 · ${links.length.toLocaleString()} 条边 · 已选 ${selected.size} 款（当前 ${shownSelected}）`;
  host.querySelector('.m3-scope').textContent = `筛选命中 ${eligibleCount.toLocaleString()} · 规模截取 ${sampleCount.toLocaleString()} · 阈值下孤立 ${isolatedCount.toLocaleString()}${focusId ? ' · 正在聚焦一阶邻域' : ''} · ${renderer}`;
  const button = host.querySelector('[data-action="neighborhood"]');
  button.setAttribute('aria-pressed', Boolean(focusId)); button.textContent = focusId ? '退出邻域' : '仅看选中邻域';
  button.disabled = !focusId && !sampledIds.has(state.selected);
}

function fillHoverPanel() {
  const node = byId.get(state?.hover), key = `${state?.hover || ''}:${nodes.length}:${links.length}`;
  if (hoverPanelKey === key) return; hoverPanelKey = key;
  const panel = host.querySelector('.m3-neighbor-info');
  if (!node) {
    if (!panel.querySelector('strong')) panel.textContent = '悬停游戏可查看相邻游戏及共享标签。';
    return;
  }
  panel.replaceChildren();
  const heading = document.createElement('strong'); heading.textContent = `最近悬停：${node.name} · ${neighbors.get(node.id)?.size || 0} 个邻居`; panel.append(heading);
  const related = links.filter(l => l.source.id === node.id || l.target.id === node.id)
    .sort((a, b) => b.weight - a.weight || b.shared_tags - a.shared_tags).slice(0, 4);
  if (!related.length) { panel.append(document.createTextNode('；当前阈值下没有邻居。')); return; }
  const ul = document.createElement('ul');
  for (const edge of related) {
    const other = edge.source.id === node.id ? edge.target : edge.source, tags = new Set(other.tags);
    const shared = node.tags.filter(t => tags.has(t)), li = document.createElement('li');
    li.textContent = `${other.name} · 相似度 ${edge.weight.toFixed(3)} · 共享 ${shared.length} 标签：${shared.join('、')}`; ul.append(li);
  }
  panel.append(ul);
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
}

// 绘制与命中检测共用屏幕空间鱼眼映射。
function screenPoint(node) {
  let [x, y] = transform.apply([node.x || 0, node.y || 0]), magnify = 1;
  if (fish && cursor) {
    const dx = x - cursor[0], dy = y - cursor[1], r = Math.hypot(dx, dy);
    if (r < 115) {
      magnify = 1 + 1.8 * (1 - r / 115) ** 2;
      x = cursor[0] + dx * magnify; y = cursor[1] + dy * magnify;
    }
  }
  return [x, y, magnify];
}

function hit(point) {
  if (fish && cursor) {
    let best = null, limit = Infinity;
    for (const n of nodes) {
      const [x, y, m] = screenPoint(n), delta = Math.hypot(point[0] - x, point[1] - y);
      if (delta < Math.max(8, nodeRadius(n) * transform.k * m + 3) && delta < limit) { best = n; limit = delta; }
    }
    return best;
  }
  if (!tree) tree = d3.quadtree(nodes, n => n.x, n => n.y);
  const [x, y] = transform.invert(point), range = Math.max(8, 11 * transform.k + 3) / transform.k;
  let best = null, bestDistance = Infinity;
  tree.visit((quad, x0, y0, x1, y1) => {
    if (x0 > x + range || x1 < x - range || y0 > y + range || y1 < y - range) return true;
    if (!quad.length) do {
      const n = quad.data, [sx, sy] = screenPoint(n), delta = Math.hypot(point[0] - sx, point[1] - sy);
      if (delta <= Math.max(8, nodeRadius(n) * transform.k + 3) && delta < bestDistance) { best = n; bestDistance = delta; }
    } while ((quad = quad.next));
    return false;
  });
  return best;
}

function drawSvg(points, selected, hover, neighborhood, highlighting) {
  svg.attr('viewBox', `0 0 ${width} ${height}`);
  svg.selectAll('line').data(links, l => `${l.source.id}:${l.target.id}`).join('line')
    .attr('x1', l => points.get(l.source.id)[0]).attr('y1', l => points.get(l.source.id)[1])
    .attr('x2', l => points.get(l.target.id)[0]).attr('y2', l => points.get(l.target.id)[1])
    .attr('stroke', '#50789e').attr('stroke-width', l => .4 + l.weight)
    .attr('stroke-opacity', l => {
      const focused = l.source.id === hover || l.target.id === hover || selected.has(l.source.id) || selected.has(l.target.id);
      return focused ? .75 : highlighting ? .025 : .04 + l.weight * .13;
    }).lower();
  svg.selectAll('circle.m3-game').data(nodes, n => n.id).join('circle').attr('class', 'm3-game')
    .attr('cx', n => points.get(n.id)[0]).attr('cy', n => points.get(n.id)[1])
    .attr('r', n => Math.max(1.3, nodeRadius(n) * transform.k * points.get(n.id)[2]))
    .attr('fill', n => genreColor(n.genre))
    .attr('opacity', n => !highlighting || selected.has(n.id) || n.id === hover || neighborhood?.has(n.id) ? .92 : .12)
    .attr('stroke', n => selected.has(n.id) || n.id === hover ? '#0f172a' : n.price === 0 ? '#334155' : 'none')
    .attr('stroke-width', n => selected.has(n.id) || n.id === hover ? 2 : .8)
    .attr('stroke-dasharray', n => n.price === 0 && !selected.has(n.id) && n.id !== hover ? '2 2' : null);
  const label = byId.get(hover) || byId.get(searchId) || byId.get(state.selected);
  svg.selectAll('text.m3-game-label').data(label ? [label] : []).join('text').attr('class', 'm3-game-label')
    .attr('x', n => Math.max(6, Math.min(width - 180, points.get(n.id)[0] + 12)))
    .attr('y', n => Math.max(20, Math.min(height - 10, points.get(n.id)[1] - 12)))
    .attr('font-size', 12).attr('fill', '#0f172a').attr('paint-order', 'stroke').attr('stroke', '#fff').attr('stroke-width', 4)
    .text(n => n.name.length > 36 ? n.name.slice(0, 35) + '…' : n.name);
  svg.selectAll('circle.m3-fish-ring').data(fish && cursor ? [cursor] : []).join('circle').attr('class', 'm3-fish-ring')
    .attr('cx', p => p[0]).attr('cy', p => p[1]).attr('r', 115).attr('fill', 'none').attr('stroke', '#2563eb40');
}

function draw() {
  if (!ctx) return;
  const start = performance.now(), ratio = Math.min(2, window.devicePixelRatio || 1);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height);
  const selected = new Set((state?.selection || []).filter(id => byId.has(id)));
  if (byId.has(state?.selected)) selected.add(state.selected);
  if (searchId) selected.add(searchId);
  const hover = byId.has(state?.hover) ? state.hover : null, neighborhood = new Set();
  for (const id of selected) for (const neighbor of neighbors.get(id) || []) neighborhood.add(neighbor);
  for (const neighbor of neighbors.get(hover) || []) neighborhood.add(neighbor);
  const highlighting = selected.size > 0 || Boolean(hover);
  const points = new Map(nodes.map(n => [n.id, screenPoint(n)]));
  if (renderer === 'SVG') { drawSvg(points, selected, hover, neighborhood, highlighting); finishDraw(start); return; }
  // 一次分类八组，避免每帧对全部边反复扫描。
  const batches = Array.from({ length: 8 }, () => []);
  for (const l of links) {
    const focused = l.source.id === hover || l.target.id === hover || selected.has(l.source.id) || selected.has(l.target.id);
    batches[(focused ? 4 : 0) + Math.min(3, Math.floor(l.weight * 4))].push(l);
  }
  for (const emphasis of [false, true]) for (let band = 0; band < 4; band++) {
    ctx.beginPath();
    for (const l of batches[(emphasis ? 4 : 0) + band]) {
      const a = points.get(l.source.id), b = points.get(l.target.id);
      ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    }
    ctx.strokeStyle = emphasis ? `rgba(44,93,142,${.35 + band * .12})` : highlighting ? 'rgba(100,116,139,.025)' : `rgba(100,116,139,${.04 + band * .035})`;
    ctx.lineWidth = (emphasis ? 1 : .4) + band * .2; ctx.stroke();
  }
  for (const n of nodes) {
    const [x, y, m] = points.get(n.id), radius = Math.max(1.3, nodeRadius(n) * transform.k * m);
    if (x < -radius || x > width + radius || y < -radius || y > height + radius) continue;
    const active = selected.has(n.id) || n.id === hover || neighborhood?.has(n.id);
    ctx.globalAlpha = highlighting && !active ? .12 : .92;
    ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fillStyle = genreColor(n.genre); ctx.fill();
    if (selected.has(n.id) || n.id === hover) {
      ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 2; ctx.stroke();
    } else if (n.price === 0) {
      ctx.setLineDash([2, 2]); ctx.strokeStyle = '#334155'; ctx.lineWidth = .8; ctx.stroke(); ctx.setLineDash([]);
    }
  }
  ctx.globalAlpha = 1;
  const label = byId.get(hover) || byId.get(searchId) || byId.get(state?.selected);
  if (label) {
    const [x, y] = points.get(label.id); ctx.font = '12px "Microsoft YaHei", sans-serif';
    const textWidth = ctx.measureText(label.name).width;
    const lx = Math.max(6, Math.min(width - textWidth - 16, x + 12)), ly = Math.max(22, Math.min(height - 6, y - 12));
    ctx.fillStyle = 'rgba(255,255,255,.94)'; ctx.fillRect(lx - 4, ly - 15, textWidth + 8, 21);
    ctx.fillStyle = '#0f172a'; ctx.fillText(label.name, lx, ly);
  }
  if (fish && cursor) {
    ctx.beginPath(); ctx.arc(...cursor, 115, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(37,99,235,.25)'; ctx.lineWidth = 1; ctx.stroke();
  }
  finishDraw(start);
}

function fit() {
  if (!nodes.length) return;
  const xs = d3.extent(nodes, n => n.x), ys = d3.extent(nodes, n => n.y);
  const k = Math.max(.08, Math.min(2.2, (width - 70) / Math.max(1, xs[1] - xs[0]), (height - 70) / Math.max(1, ys[1] - ys[0])));
  d3.select(canvas).call(zoom.transform, d3.zoomIdentity.translate(width / 2, height / 2).scale(k)
    .translate(-(xs[0] + xs[1]) / 2, -(ys[0] + ys[1]) / 2));
}

function focusNode(node) {
  if (node) d3.select(canvas).call(zoom.transform, d3.zoomIdentity.translate(width / 2, height / 2)
    .scale(Math.max(1.5, transform.k)).translate(-node.x, -node.y));
}

let descriptionLookup;
let searchId = null;
function showDescription(element, node) {
  element.textContent = '正在读取游戏简介…';
  descriptionLookup ??= fetch(new URL('../game_descriptions.json', import.meta.url))
    .then(response => {
      if (!response.ok) throw new Error('简介文件读取失败');
      return response.json();
    }).catch(error => { descriptionLookup = null; throw error; });
  descriptionLookup.then(rows => {
    element.textContent = rows[node.id] || '源数据未收录简介，可查看 Steam 商店。';
  }).catch(() => { element.textContent = '简介暂未加载，可重新选择游戏或查看 Steam 商店。'; });
}

function fillDetails() {
  details.replaceChildren();
  const node = state?.data?.nodesById?.get(state.selected);
  if (!node) {
    const p = document.createElement('p'); p.className = 'm3-muted';
    p.textContent = '点击游戏查看详情；Shift + 点击可多选并联动其他视图。'; details.append(p); return;
  }
  const heading = document.createElement('h3'); heading.textContent = node.name;
  const close = document.createElement('button'); close.textContent = '关闭详情';
  close.addEventListener('click', () => store.set({ selected: null })); details.append(heading, close);
  if (!byId.has(node.id)) {
    const p = document.createElement('p'); p.className = 'm3-muted'; p.textContent = '该游戏不在当前显示结果内，请检查筛选、显示规模和邻域模式。'; details.append(p);
  }
  const description = document.createElement('p'); description.className = 'm3-muted';
  details.append(description); showDescription(description, node);
  const dl = document.createElement('dl');
  for (const [title, value] of [
    ['主类型', node.genre], ['发行年份', node.year ?? '暂无数据'],
    ['价格', node.price == null ? '暂无数据' : node.price === 0 ? '免费' : `$${node.price.toFixed(2)}`],
    ['好评率', node.pct_pos == null ? '暂无数据' : `${node.pct_pos}%`],
    ['评论数', numberText(node.num_reviews)], ['拥有量估计中值', numberText(node.owners_mid)],
    ['峰值在线', numberText(node.peak_ccu)], ['当前邻居数', neighbors.get(node.id)?.size ?? 0],
  ]) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = title; dd.textContent = value; dl.append(dt, dd);
  }
  const tags = document.createElement('p'); tags.className = 'm3-tags'; tags.textContent = node.tags.join(' · ');
  const link = document.createElement('a'); link.href = `https://store.steampowered.com/app/${encodeURIComponent(node.id)}/`;
  link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = '查看 Steam 商店 ↗'; details.append(dl, tags, link);
}

function rebuild() {
  simulation.stop(); const freshData = state.data !== dataRef;
  if (freshData) { cache.clear(); dataRef = state.data; }
  const eligible = visibleNodes(state); eligibleCount = eligible.length;
  const sample = [...eligible].sort((a, b) => (displayRank.get(a.id) ?? Infinity) - (displayRank.get(b.id) ?? Infinity) || a.id.localeCompare(b.id)).slice(0, displayLimit);
  sampleCount = sample.length; sampledIds = new Set(sample.map(n => n.id));
  let nextLinks = visibleLinks(state).filter(l => l.weight >= threshold && sampledIds.has(l.source) && sampledIds.has(l.target));
  neighbors = new Map(sample.map(n => [n.id, new Set()]));
  for (const l of nextLinks) { neighbors.get(l.source).add(l.target); neighbors.get(l.target).add(l.source); }
  isolatedCount = sample.filter(n => !neighbors.get(n.id).size).length;
  if (focusId && !sampledIds.has(focusId)) focusId = null;
  const focusIds = focusId ? new Set([focusId, ...neighbors.get(focusId)]) : null;
  nodes = sample.filter(n => (!hideIsolated || neighbors.get(n.id).size || n.id === focusId) && (!focusIds || focusIds.has(n.id))).map(n => {
    if (!cache.has(n.id)) {
      const point = INITIAL_LAYOUT[n.id];
      cache.set(n.id, { ...n, ...(point ? { x: point[0] + width / 2, y: point[1] + height / 2 } : {}) });
    }
    return cache.get(n.id);
  });
  byId = new Map(nodes.map(n => [n.id, n]));
  links = nextLinks.filter(l => byId.has(l.source) && byId.has(l.target)).map(l => ({ ...l }));
  neighbors = new Map(nodes.map(n => [n.id, new Set()]));
  for (const l of links) { neighbors.get(l.source).add(l.target); neighbors.get(l.target).add(l.source); }
  simulation.force('link').links([]); simulation.nodes(nodes); simulation.force('link').links(links);
  if (!paused && !freshData) simulation.alpha(.4).tick(12);
  if (freshData || state.filters?.search?.trim()) fit();
  tree = null; if (!paused && nodes.length) simulation.alpha(freshData ? .05 : .4).restart();
  renderer = nodes.length <= 1000 ? 'SVG' : 'Canvas';
  svg.style('display', renderer === 'SVG' ? null : 'none');
  if (renderer === 'Canvas') svg.selectAll('*').remove();
  drawTimes = []; hoverPanelKey = undefined; host.querySelector('.m3-neighbor-info').replaceChildren();
  empty.hidden = nodes.length > 0;
  empty.textContent = eligibleCount && hideIsolated ? '当前阈值或显示规模下没有连边，请降低阈值、增加规模或关闭隐藏孤立点。' : '没有符合筛选条件的游戏，请调整顶部筛选。';
  updateSummary(); fillHoverPanel();
  const query = state.filters?.search?.trim().toLowerCase();
  searchId = query && nodes.length ? (nodes.find(n => n.name.toLowerCase() === query) || nodes[0]).id : null;
  if (searchId) focusNode(byId.get(searchId));
  fillDetails(); schedule();
}

function resize() {
  const oldWidth = width, oldHeight = height;
  width = stage.clientWidth || 800; height = stage.clientHeight || 520;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
  d3.select(canvas).call(zoom.transform, d3.zoomIdentity.translate(transform.x + (width - oldWidth) / 2,
    transform.y + (height - oldHeight) / 2).scale(transform.k));
  simulation.force('center', d3.forceCenter(width / 2, height / 2)); schedule();
  simulation.force('x').x(width / 2); simulation.force('y').y(height / 2);
  if (nodes.length) fit();
}

function init(container, nextStore) {
  const initStart = performance.now();
  destroy(); host = container; store = nextStore; transform = d3.zoomIdentity;
  dataRef = undefined; filterKey = undefined; threshold = .8; charge = -50; distance = 40;
  fish = false; paused = false; cursor = null; tree = null; cache = new Map(); dragNode = null; suppressClick = false;
  nodes = []; links = []; displayLimit = Infinity; hideIsolated = false; focusId = null; hoverPanelKey = undefined;
  drawTimes = []; lastPerfUpdate = 0; initMs = 0;
  host.classList.add('m3-network');
  host.innerHTML = `<div class="m3-toolbar">
    <label>显示规模 <select aria-label="网络显示规模" data-control="size"><option value="500">500 款</option><option value="1500">1,500 款</option><option value="all" selected>全部 2,420 款</option></select></label>
    <label>连边阈值 <output data-value="weight">0.80</output><input aria-label="连边相似度阈值" data-control="weight" type="range" min="0" max="1" step="0.05" value="0.8"></label>
    <label>斥力 <output data-value="charge">50</output><input aria-label="节点斥力" data-control="charge" type="range" min="10" max="120" step="5" value="50"></label>
    <label>边长 <output data-value="distance">40</output><input aria-label="连边长度" data-control="distance" type="range" min="15" max="100" step="5" value="40"></label>
    <button data-action="fit">适应画布</button><button data-action="pause" aria-pressed="false">暂停布局</button>
    <button data-action="fish" aria-pressed="false">鱼眼放大</button><button data-action="clear">清除选择</button>
    <label><input type="checkbox" data-control="isolated">隐藏孤立点</label><button data-action="neighborhood" aria-pressed="false" disabled>仅看选中邻域</button></div>
    <div class="m3-network-meta"><span class="m3-summary" role="status"></span><span>颜色＝主类型 · 大小＝评论数 · 虚线描边＝免费</span></div>
    <p class="m3-scope m3-muted"></p>
    <div class="m3-network-body"><div class="m3-stage">
      <svg class="m3-game-svg" aria-hidden="true"></svg>
      <canvas tabindex="0" role="img" aria-label="游戏关系网络，可缩放拖拽点击；也可使用下方搜索列表选择游戏"></canvas>
      <div class="m3-empty" hidden>没有符合筛选条件的游戏，请调整顶部筛选。</div><div class="m3-tooltip" hidden></div>
      <div class="m3-stage-hint">滚轮缩放 · 拖动空白平移 · 拖动节点 · Esc 清除选择</div>
    </div><aside class="m3-details" aria-label="游戏详情"></aside></div>
    <div class="m3-locator"><label>定位游戏 <input type="search" aria-label="定位游戏" placeholder="输入当前结果中的游戏名…"></label>
    <select aria-label="游戏定位结果"></select><button data-action="locate">定位并选中</button></div>
    <div class="m3-legend" aria-label="类型图例"></div>
    <details class="m3-neighbors"><summary>邻居与共享标签（保留最近一次悬停结果）</summary><div class="m3-neighbor-info"></div></details>
    <details class="m3-method"><summary>显示口径与性能</summary><p>500 / 1,500 是从 M2 交付样本中按类型、评论分位预排顺序截取的显示子集；不代表平台类型占比。孤立点由当前规模、筛选和边阈值共同决定。</p><p class="m3-performance"></p></details>`;
  stage = host.querySelector('.m3-stage'); canvas = stage.querySelector('canvas'); ctx = canvas.getContext('2d');
  svg = d3.select(stage.querySelector('svg'));
  tooltip = host.querySelector('.m3-tooltip'); details = host.querySelector('.m3-details');
  summary = host.querySelector('.m3-summary'); empty = host.querySelector('.m3-empty');
  simulation = d3.forceSimulation([]).randomSource(d3.randomLcg(42))
    .force('charge', d3.forceManyBody().strength(charge).theta(.9))
    .force('link', d3.forceLink([]).id(n => n.id).distance(l => distance * (1.4 - l.weight * .6)).strength(l => .08 + .22 * l.weight))
    .force('collide', d3.forceCollide(n => nodeRadius(n) + 2))
    .force('x', d3.forceX(width / 2).strength(.012))
    .force('y', d3.forceY(height / 2).strength(.012))
    .force('center', d3.forceCenter(width / 2, height / 2)).alphaDecay(.035)
    .on('tick', () => { tree = null; schedule(); }).on('end', schedule).stop();
  zoom = d3.zoom().scaleExtent([.08, 8]).filter(event => !event.button &&
    (event.type === 'wheel' || event.touches?.length > 1 || !hit(d3.pointer(event.touches?.[0] || event, canvas))))
    .on('zoom', event => { transform = event.transform; tooltip.hidden = true; schedule(); });
  d3.select(canvas).call(zoom).on('dblclick.zoom', null);
  d3.select(canvas).call(d3.drag().container(canvas).subject(event => {
    const node = hit([event.x, event.y]);
    return node ? { x: event.x, y: event.y, node } : null;
  })
    .on('start', event => {
      dragNode = event.subject.node; dragStart = [event.x, event.y]; suppressClick = false;
      [dragNode.fx, dragNode.fy] = [dragNode.x, dragNode.y]; if (!paused) simulation.alphaTarget(.12).restart();
    }).on('drag', event => {
      if (Math.hypot(event.x - dragStart[0], event.y - dragStart[1]) > 3) suppressClick = true;
      [dragNode.fx, dragNode.fy] = transform.invert([event.x, event.y]);
      if (paused) { dragNode.x = dragNode.fx; dragNode.y = dragNode.fy; tree = null; schedule(); }
    }).on('end', () => { dragNode.fx = null; dragNode.fy = null; dragNode = null; simulation.alphaTarget(0); }));
  let pendingPointer;
  canvas.addEventListener('pointermove', event => {
    pendingPointer = d3.pointer(event, canvas); if (pointerFrame) return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0; cursor = pendingPointer; if (dragNode) return;
      const n = hit(cursor); if (store.get().hover !== (n?.id ?? null)) store.set({ hover: n?.id ?? null });
      canvas.style.cursor = n ? 'pointer' : 'grab'; tooltip.hidden = !n;
      if (n) {
        tooltip.textContent = `${n.name} · ${n.genre} · ${numberText(n.num_reviews)} 条评论`;
        tooltip.style.left = `${Math.min(cursor[0] + 14, Math.max(6, width - 280))}px`;
        tooltip.style.top = `${Math.max(6, Math.min(cursor[1] + 18, height - 65))}px`;
      }
      if (fish) schedule();
    });
  });
  canvas.addEventListener('pointerleave', () => {
    if (pointerFrame) cancelAnimationFrame(pointerFrame); pointerFrame = 0;
    cursor = null; tooltip.hidden = true; if (store.get().hover !== null) store.set({ hover: null }); schedule();
  });
  canvas.addEventListener('click', event => {
    if (event.defaultPrevented || suppressClick) { suppressClick = false; return; }
    const n = hit(d3.pointer(event, canvas)); if (!n) return;
    const selection = new Set(store.get().selection || []); if (!event.shiftKey) selection.clear();
    if (event.shiftKey && selection.has(n.id)) selection.delete(n.id); else selection.add(n.id);
    store.set({ selected: n.id, selection: [...selection] });
  });
  const updateLocator = () => {
    const query = host.querySelector('.m3-locator input').value.trim().toLowerCase();
    const select = host.querySelector('.m3-locator select'), previous = select.value; select.replaceChildren();
    const matches = nodes.filter(n => !query || n.name.toLowerCase().includes(query));
    for (const n of matches.slice(0, 80)) select.add(new Option(n.name, n.id));
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
    else {
      const exact = matches.slice(0, 80).find(n => n.name.toLowerCase() === query);
      if (exact) select.value = exact.id;
    }
    if (!matches.length) select.add(new Option('没有匹配的游戏', ''));
    host.querySelector('[data-action="locate"]').disabled = !matches.length;
  };
  host.querySelector('[data-control="size"]').addEventListener('change', event => {
    displayLimit = event.target.value === 'all' ? Infinity : Number(event.target.value);
    rebuild(); updateLocator(); fit();
  });
  host.querySelector('[data-control="isolated"]').addEventListener('change', event => {
    hideIsolated = event.target.checked; rebuild(); updateLocator(); fit();
  });
  host.querySelector('[data-action="neighborhood"]').addEventListener('click', () => {
    focusId = focusId ? null : store.get().selected; rebuild(); updateLocator(); fit();
  });
  host.querySelector('.m3-locator input').addEventListener('input', updateLocator);
  host.querySelector('[data-action="locate"]').addEventListener('click', () => {
    const n = byId.get(host.querySelector('.m3-locator select').value);
    if (n) { focusNode(n); store.set({ selected: n.id, selection: [n.id] }); }
  });
  host.querySelector('[data-action="fit"]').addEventListener('click', fit);
  host.querySelector('[data-action="pause"]').addEventListener('click', event => {
    paused = !paused; event.currentTarget.textContent = paused ? '继续布局' : '暂停布局';
    event.currentTarget.setAttribute('aria-pressed', paused); if (paused) simulation.stop(); else simulation.alpha(.3).restart();
  });
  host.querySelector('[data-action="fish"]').addEventListener('click', event => {
    fish = !fish; event.currentTarget.setAttribute('aria-pressed', fish); schedule();
  });
  const clear = () => {
    const hadFocus = Boolean(focusId); focusId = null;
    store.set({ selected: null, selection: [], hover: null });
    if (hadFocus) { rebuild(); updateLocator(); fit(); }
  };
  host.querySelector('[data-action="clear"]').addEventListener('click', clear);
  host.onkeydown = event => { if (event.key === 'Escape') clear(); };
  for (const input of host.querySelectorAll('input[type="range"]')) input.addEventListener('input', () => {
    const value = Number(input.value), control = input.dataset.control;
    host.querySelector(`[data-value="${control}"]`).textContent = control === 'weight' ? value.toFixed(2) : value;
    if (control === 'weight') { threshold = value; rebuild(); updateLocator(); }
    else {
      if (control === 'charge') { charge = -value; simulation.force('charge').strength(charge); }
      else { distance = value; simulation.force('link').distance(l => distance * (1.4 - l.weight * .6)); }
      if (!paused) simulation.alpha(.35).restart();
    }
  });
  for (const genre of GENRES) {
    const button = document.createElement('button'); button.dataset.genre = genre;
    const dot = document.createElement('i'); dot.style.background = genreColor(genre);
    button.append(dot, document.createTextNode(genre));
    button.addEventListener('click', () => store.setFilters({ genre: store.get().filters.genre === genre ? 'all' : genre }));
    host.querySelector('.m3-legend').append(button);
  }
  observer = new ResizeObserver(resize); observer.observe(stage);
  unsubscribe = store.subscribe(next => { const before = filterKey; render(next); if (before !== filterKey) updateLocator(); });
  resize(); render(store.get()); updateLocator(); initMs = performance.now() - initStart;
}

function render(next) {
  if (!host || !next.data) return;
  const oldSelected = state?.selected; state = next;
  const key = JSON.stringify(next.filters || {});
  if (dataRef !== next.data || key !== filterKey) { filterKey = key; rebuild(); }
  else {
    updateSummary(); fillHoverPanel();
    if (oldSelected !== next.selected) fillDetails(); schedule();
  }
  for (const button of host.querySelectorAll('.m3-legend button')) button.setAttribute('aria-pressed', next.filters.genre === button.dataset.genre);
}

function destroy() {
  simulation?.stop(); observer?.disconnect(); unsubscribe?.();
  if (frame) cancelAnimationFrame(frame); if (pointerFrame) cancelAnimationFrame(pointerFrame); frame = pointerFrame = 0;
  if (host) host.onkeydown = null; host = null; ctx = null; state = undefined;
}
export default { init, render, destroy, getMetrics };

