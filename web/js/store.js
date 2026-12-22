// store.js —— 全局状态仓库（单一数据源，单向数据流）
// 负责人：M1。
//
// 契约（与 docs/interface.md v1.0「视图模块契约」配套）：
//   - createStore(initial) 返回 { get, set, setFilters, subscribe }；
//   - state 一经写入即视为不可变：任何变更都通过 set / setFilters 提交「新对象」，
//     严禁原地修改 state / state.filters / state.selection 等嵌套结构；
//   - set 采用同步通知；视图 render 必须由 state 现算，不得在 render 内写回 store；
//   - 高频事件（搜索输入、hover）请在视图侧防抖/节流后再 set，避免全量重绘风暴；
//   - 单个订阅回调抛错会被隔离并打印，不影响其它视图。
//
// state 结构（INITIAL_STATE）：
//   data       —— 原始数据包（dataLoader.loadAll() 的返回值；null 表示尚未加载）
//   filters    —— 全局筛选，决定可见性口径（dataLoader.visibleNodes）；控件只写这里
//   selection  —— 跨视图联动选中的游戏 appid 数组（刷选/点击高亮用，不影响可见性）
//   selected   —— 单游戏详情目标 appid（如 V1「点击详情」面板）
//   hover      —— 跨视图悬停 appid（各视图共享高亮）
//   status     —— 'idle' | 'loading' | 'ready' | 'error'（由 index.html 引导维护）
//   error      —— status === 'error' 时的错误信息

export const INITIAL_STATE = {
  data: null,

  filters: {
    genre: 'all',   // 'all' 或白名单类型名（见 docs/interface.md 类型枚举）
    priceMax: 70,   // 价格上限（美元，含端点；与 index.html 滑块一致）
    yearMin: 1997,  // 起始年份（含端点）
    search: '',     // 游戏名子串，大小写不敏感
  },

  selection: [],
  selected: null,
  hover: null,

  status: 'idle',
  error: null,
};

/**
 * 创建全局状态仓库。
 * @param {object} initial 初始状态（通常直接传 INITIAL_STATE；它只作模板，不会被原地修改）
 */
export function createStore(initial) {
  let state = initial;
  const listeners = new Set();

  const notify = () => {
    for (const fn of listeners) {
      try {
        fn(state);
      } catch (err) {
        // 单个视图抛错不拖垮其它订阅者，方便定位各自模块
        console.error('[store] 订阅回调异常（已隔离，不影响其他视图）：', err);
      }
    }
  };

  const get = () => state;

  /**
   * 提交状态变更。
   * - set({ key: value, ... })：浅合并补丁（顶层替换，嵌套结构须整体给新对象）；
   * - set(state => nextState)：函数式更新（nextState 必须是新对象，或原对象表示不变）。
   * 补丁中与当前值全等的字段会被跳过（如滑块重复触发同一值不通知）。
   * @returns 变更后的 state
   */
  const set = (patch) => {
    if (typeof patch === 'function') {
      const next = patch(state);
      if (next === state) return state;
      if (!next || typeof next !== 'object' || Array.isArray(next)) {
        throw new TypeError('[store] set(fn) 必须返回新的 state 对象');
      }
      state = next;
      notify();
      return state;
    }

    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new TypeError('[store] set(patch) 需要普通对象补丁或更新函数');
    }

    // 浅比较：值完全相同的补丁不通知，避免无谓重绘
    let changed = false;
    for (const key of Object.keys(patch)) {
      if (!Object.is(state[key], patch[key])) {
        changed = true;
        break;
      }
    }
    if (!changed) return state;

    state = { ...state, ...patch };
    notify();
    return state;
  };

  /**
   * 便捷方法：合并写入 filters 的若干维度（其余维度保持不变），走同一通知路径。
   * 例如 store.setFilters({ genre: 'RPG' })、store.setFilters({ search: 'rust' })。
   */
  const setFilters = (patch) => set({ filters: { ...state.filters, ...patch } });

  /**
   * 订阅状态变化。每次 set 后同步收到最新 state。
   * @returns 取消订阅函数（可重复调用）
   */
  const subscribe = (fn) => {
    if (typeof fn !== 'function') {
      throw new TypeError('[store] subscribe 需要函数');
    }
    listeners.add(fn);
    return () => listeners.delete(fn);
  };

  return { get, set, setFilters, subscribe };
}
