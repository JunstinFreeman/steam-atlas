// 成员三独立演示入口，与集成页复用完全相同的视图、数据和状态契约。
import { createStore, INITIAL_STATE } from './store.js';
import { loadAll } from './dataLoader.js';
import { GENRES } from './networkShared.js';
import network from './network.js';
import genreNetwork from './genreNetwork.js';
const store = createStore({ ...INITIAL_STATE, filters: { ...INITIAL_STATE.filters } });
window.__store = store;
const el = id => document.getElementById(id);
for (const genre of GENRES) el('ctrlGenre').add(new Option(genre, genre));
const sync = state => {
  el('ctrlGenre').value = state.filters.genre;
  el('ctrlPrice').value = el('ctrlPriceLbl').textContent = state.filters.priceMax;
  el('ctrlYear').value = el('ctrlYearLbl').textContent = state.filters.yearMin;
  el('ctrlSearch').value = state.filters.search;
};
let widgetFilters = store.get().filters;
store.subscribe(state => {
  if (state.filters !== widgetFilters) { widgetFilters = state.filters; sync(state); }
});
el('ctrlGenre').addEventListener('change', e => store.setFilters({ genre: e.target.value }));
let searchTimer;
el('ctrlSearch').addEventListener('input', e => {
  const value = e.target.value; clearTimeout(searchTimer);
  searchTimer = setTimeout(() => store.setFilters({ search: value }), 250);
});
for (const [id, key] of [['ctrlPrice', 'priceMax'], ['ctrlYear', 'yearMin']]) {
  el(id).addEventListener('input', e => store.setFilters({ [key]: Number(e.target.value) }));
}
el('ctrlReset').addEventListener('click', () => {
  clearTimeout(searchTimer); store.setFilters({ ...INITIAL_STATE.filters });
});
const status = el('appStatus'); status.hidden = false; status.textContent = '正在加载游戏数据…';
store.set({ status: 'loading' });
try {
  const data = await loadAll(); store.set({ data, status: 'ready', error: null });
  network.init(el('viewNetwork'), store); genreNetwork.init(el('viewGenreNetwork'), store);
  status.hidden = true;
} catch (error) {
  store.set({ status: 'error', error: error.message });
  status.textContent = `加载失败：${error.message}`; status.classList.add('is-error');
}
