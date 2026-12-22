// 成员四独立演示入口：V2 热力图 + V4 主题流 + V6 MDS 布局。
// 与完整项目入口共用 store、dataLoader、视图模块与状态契约。
import { createStore, INITIAL_STATE } from './store.js';
import { loadAll } from './dataLoader.js';
import { GENRES } from './networkShared.js';
import heatmap from './heatmap.js';
import stream from './stream.js';
import mds from './mds.js';

const store = createStore({ ...INITIAL_STATE, filters: { ...INITIAL_STATE.filters } });
window.__store = store;

const el = (id) => document.getElementById(id);
for (const genre of GENRES) el('ctrlGenre').add(new Option(genre, genre));

const syncWidgets = (state) => {
  el('ctrlGenre').value = state.filters.genre;
  el('ctrlPrice').value = el('ctrlPriceLbl').textContent = state.filters.priceMax;
  el('ctrlYear').value = el('ctrlYearLbl').textContent = state.filters.yearMin;
  if (el('ctrlSearch').value !== state.filters.search) el('ctrlSearch').value = state.filters.search;
};

let widgetFilters = store.get().filters;
store.subscribe((state) => {
  if (state.filters !== widgetFilters) {
    widgetFilters = state.filters;
    syncWidgets(state);
  }
});

el('ctrlGenre').addEventListener('change', (e) => store.setFilters({ genre: e.target.value }));
el('ctrlPrice').addEventListener('input', (e) => store.setFilters({ priceMax: Number(e.target.value) }));
el('ctrlYear').addEventListener('input', (e) => store.setFilters({ yearMin: Number(e.target.value) }));
let searchTimer = 0;
el('ctrlSearch').addEventListener('input', (e) => {
  const value = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => store.setFilters({ search: value }), 250);
});
el('ctrlReset').addEventListener('click', () => {
  clearTimeout(searchTimer);
  store.setFilters({ ...INITIAL_STATE.filters });
});

const status = el('appStatus');
status.hidden = false;
status.textContent = '正在加载派生数据…';
store.set({ status: 'loading' });

try {
  const data = await loadAll();
  store.set({ data, status: 'ready', error: null });
  heatmap.init(el('viewHeatmap'), store);
  stream.init(el('viewStream'), store);
  mds.init(el('viewMds'), store);
  status.hidden = true;
} catch (error) {
  store.set({ status: 'error', error: error.message });
  status.textContent = `加载失败：${error.message}`;
  status.classList.add('is-error');
}
