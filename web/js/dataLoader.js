// dataLoader.js —— 统一加载 data/ 下的派生 JSON，视图不自行 fetch
// 负责人：M1。字段口径见 docs/interface.md v1.0（冻结）。
//
// 职责：
//   1) loadAll() —— 并行加载 6 份派生 JSON，做契约校验与派生加工，
//      返回完整数据包（写入 store 的 data 字段）；
//   2) visibleNodes / visibleIds / visibleLinks —— 各视图统一使用的可见性口径：
//      仅由 state.filters 决定；selection / selected / hover 只做高亮，不参与过滤。
//
// 数据包结构（loadAll 返回值）：
//   nodes        network_nodes.json（已并入 mx/my 坐标，V6 可直接读 node.mx/my）
//   links        network_links.json
//   genreMatrix  genre_matrix.json { genres, matrix }
//   genreYear    genre_year.json
//   attributes   game_attributes.json
//   coords       mds_coords.json（原始数组，未做加工）
//   nodesById    Map<appid, node>（派生：与 nodes 数组同对象引用，O(1) 查找）

// dataLoader.js 位于 web/js/，数据文件位于项目根 data/。
// 用 import.meta.url 解析路径，保证「从项目根目录启动静态服务器」时恒正确
//（不依赖文档 URL，也不受 <base> 影响）。
const DATA_BASE = new URL('../../data/', import.meta.url);

// 与 index.html 年份滑块下限保持一致；未知年份的游戏在「年份筛选激活」时不满足条件
export const MIN_YEAR = 1997;

const FILES = {
  nodes: 'network_nodes.json',
  links: 'network_links.json',
  genreMatrix: 'genre_matrix.json',
  genreYear: 'genre_year.json',
  attributes: 'game_attributes.json',
  coords: 'mds_coords.json',
};

async function fetchJson(url) {
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new Error(
      `[dataLoader] 无法访问 ${url}（${err.message}）。` +
        '请确认已在项目根目录运行静态服务器（python -m http.server 8000）并访问 /web/。'
    );
  }
  if (!res.ok) {
    throw new Error(`[dataLoader] ${url} 返回 HTTP ${res.status}`);
  }
  return res.json();
}

// 轻量契约校验：结构 + id 一致性（docs/interface.md v1.0）。
// 加载阶段一次性执行；校验失败直接抛错并中止引导，避免静默的悬空 id 联动。
function validate(data) {
  const fail = (msg) => {
    throw new Error(`[dataLoader] 契约校验失败（见 docs/interface.md v1.0）：${msg}`);
  };

  if (!Array.isArray(data.nodes) || data.nodes.length === 0) {
    fail('network_nodes.json 应为非空数组');
  }
  if (!Array.isArray(data.links) || data.links.length === 0) {
    fail('network_links.json 应为非空数组');
  }
  if (!Array.isArray(data.genreYear) || data.genreYear.length === 0) {
    fail('genre_year.json 应为非空数组');
  }
  if (!Array.isArray(data.attributes) || data.attributes.length === 0) {
    fail('game_attributes.json 应为非空数组');
  }
  if (!Array.isArray(data.coords) || data.coords.length === 0) {
    fail('mds_coords.json 应为非空数组');
  }
  if (!Array.isArray(data.genreMatrix?.genres) || !Array.isArray(data.genreMatrix?.matrix)) {
    fail('genre_matrix.json 应为 { genres: string[], matrix: number[][] }');
  }
  if (data.genreMatrix.matrix.length !== data.genreMatrix.genres.length) {
    fail('genre_matrix.json 的 matrix 行数应与 genres 等长');
  }

  const nodeIds = new Set();
  for (const n of data.nodes) {
    if (!n || typeof n.id !== 'string' || typeof n.name !== 'string' || typeof n.genre !== 'string') {
      fail(`network_nodes.json 存在非法节点：${JSON.stringify(n).slice(0, 160)}`);
    }
    if (nodeIds.has(n.id)) {
      fail(`network_nodes.json 存在重复 id：${n.id}`);
    }
    nodeIds.add(n.id);
  }

  for (const l of data.links) {
    if (!l || typeof l.source !== 'string' || typeof l.target !== 'string' || typeof l.weight !== 'number') {
      fail(`network_links.json 存在非法边：${JSON.stringify(l).slice(0, 160)}`);
    }
    if (!nodeIds.has(l.source) || !nodeIds.has(l.target)) {
      fail(`network_links.json 的边端点在节点集中不存在：${l.source} ↔ ${l.target}`);
    }
  }

  // M2 交付口径：5 份游戏级文件的 id 集合完全一致（联动无悬空 id）
  const checkSameIds = (arr, file) => {
    if (arr.length !== data.nodes.length) {
      fail(`${file} 规模(${arr.length})与 network_nodes.json(${data.nodes.length})不一致`);
    }
    for (const row of arr) {
      if (!row || typeof row.id !== 'string' || !nodeIds.has(row.id)) {
        fail(`${file} 存在不在节点集中的 id：${row && row.id}`);
      }
    }
  };
  checkSameIds(data.attributes, 'game_attributes.json');
  checkSameIds(data.coords, 'mds_coords.json');
}

// 派生加工：
//   1) nodesById Map（id → node，与 nodes 同引用，O(1) 查找）；
//   2) 将 mx/my 并入对应节点（V6 直接读 node.mx/my；coords 仍保留原始数组）。
function derive(data) {
  const nodesById = new Map();
  for (const n of data.nodes) nodesById.set(n.id, n);

  for (const c of data.coords) {
    const node = nodesById.get(c.id);
    if (node && typeof c.mx === 'number' && typeof c.my === 'number') {
      node.mx = c.mx;
      node.my = c.my;
    }
  }

  return { ...data, nodesById };
}

/**
 * 加载全部 6 份派生 JSON（并行），校验并加工后返回数据包。
 * 任何网络/契约问题都会 throw，由 index.html 引导捕获并写入 store.status / store.error。
 */
export async function loadAll() {
  const entries = await Promise.all(
    Object.entries(FILES).map(async ([key, file]) => {
      const json = await fetchJson(new URL(file, DATA_BASE).href);
      return [key, json];
    })
  );
  const data = Object.fromEntries(entries);
  validate(data);
  return derive(data);
}

// 与 store.INITIAL_STATE.filters 的默认值保持一致（priceMax 70 覆盖样本全部价位）
const DEFAULT_FILTERS = { genre: 'all', priceMax: 70, yearMin: MIN_YEAR, search: '' };

/**
 * 统一的可见性口径：仅由 state.filters 决定，各维度为 AND 关系。
 * - genre：'all' 或精确匹配节点主类型；
 * - priceMax：price ≤ priceMax（含端点）；price 缺失/null 不满足；
 * - yearMin：year ≥ yearMin；year 为 null 时仅在筛选处于下限（未激活）时保留；
 * - search：游戏名大小写不敏感子串匹配（先 trim）。
 * 返回 data.nodes 的引用子集（不复制对象），供视图直接渲染。
 */
export function visibleNodes(state) {
  const data = state?.data;
  if (!data || !Array.isArray(data.nodes)) return [];

  const f = { ...DEFAULT_FILTERS, ...(state.filters || {}) };
  const priceMax = Number(f.priceMax);
  const yearMin = Number(f.yearMin);
  const query = (f.search ?? '').trim().toLowerCase();

  const out = [];
  for (const n of data.nodes) {
    if (f.genre !== 'all' && n.genre !== f.genre) continue;
    if (n.price == null || n.price > priceMax) continue;
    if (n.year == null) {
      if (yearMin > MIN_YEAR) continue; // 未知年份：年份筛选激活时不满足
    } else if (n.year < yearMin) {
      continue;
    }
    if (query && !n.name.toLowerCase().includes(query)) continue;
    out.push(n);
  }
  return out;
}

/**
 * 可见节点的 id 集合（Set），供边过滤与视图间 O(1) 判断。
 */
export function visibleIds(state) {
  const ids = new Set();
  for (const n of visibleNodes(state)) ids.add(n.id);
  return ids;
}

/**
 * 两端都在可见节点内的边（V1 渲染用；与 visibleNodes 同口径）。
 */
export function visibleLinks(state) {
  const data = state?.data;
  if (!data || !Array.isArray(data.links)) return [];
  const ids = visibleIds(state);
  const out = [];
  for (const l of data.links) {
    if (ids.has(l.source) && ids.has(l.target)) out.push(l);
  }
  return out;
}
