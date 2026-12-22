# lib/ 可视化工具说明

本目录存放前端使用的两个第三方可视化库（均为本地文件，**可离线使用**，无需联网）：

| 文件 | 库与版本 | 全局变量 | 定位 |
|---|---|---|---|
| `d3.v7.min.js` | D3.js v7 | `d3` | 数据驱动 DOM，底层、灵活、可定制，适合自定义布局与网络 |
| `echarts.min.js` | Apache ECharts 5 | `echarts` | 声明式配置，开箱即用，图表类型丰富、效果稳定 |

## 引入方式

已在 `web/index.html` 中通过普通 `<script>` 引入，之后即可在模块中直接使用全局 `d3` / `echarts`：

```html
<script src="lib/d3.v7.min.js"></script>
<script src="lib/echarts.min.js"></script>
```

---

## 一、D3.js v7 —— 负责 V1、V3、V5

**核心思想：数据驱动 DOM（data-join）。** 用选择器绑定数据，通过 enter / update / exit 增删改元素。

最小 data-join 模式：

```js
const circles = d3.select(svg).selectAll("circle").data(visible, (d) => d.id);
circles.exit().remove();                                   // 被筛掉的节点
circles.enter().append("circle")                           // 新增节点
  .merge(circles)                                          // 与已有节点合并更新
  .attr("cx", (d) => d.x).attr("fill", (d) => color(d.genre));
```

本项目主要用到的模块：

- **V1 游戏力引导网络**：`d3.forceSimulation`，组合 `forceManyBody`（电荷）、`forceLink`（连边）、`forceCollide`（碰撞）、`forceCenter`（居中）；`d3.drag` 拖拽；可选 `d3.fisheye` 鱼眼放大。
- **V3 类型网络·边绑定**：环形布局 + `d3.line().curve(d3.curveBundle.beta(0.85))` 绘制汇聚曲线。
- **V5 平行坐标**：`d3.scaleLinear/scaleLog` 比例尺、`d3.axisLeft` 坐标轴、`d3.line` 折线、`d3.brushY` 轴刷选。

力引导最小骨架：

```js
const sim = d3.forceSimulation(nodes)
  .force("charge", d3.forceManyBody().strength(-50))
  .force("link", d3.forceLink(links).id((d) => d.id).distance(40))
  .force("collide", d3.forceCollide(6))
  .force("center", d3.forceCenter(width / 2, height / 2))
  .on("tick", () => { /* 在此把 d.x/d.y 写回图形 */ });
```

> 力引导的节点坐标由该模块自己持有，**不要放进全局筛选 state**；筛选变化时只更新绑定数据并 `sim.alpha(...).restart()`。

---

## 二、ECharts 5 —— 负责 V2、V4（V6 亦可）

**核心思想：声明式 option。** 初始化一个实例，用 `setOption(option)` 描述图表，数据变化时再次 `setOption` 即可。

最小模式：

```js
const chart = echarts.init(document.getElementById("viewHeatmap"));
chart.setOption({
  xAxis: { type: "category", data: genres },
  yAxis: { type: "category", data: genres },
  visualMap: { min: 0, max: max, inRange: { color: ["#eff6ff", "#1d4ed8"] } },
  series: [{ type: "heatmap", data: points }],
});
chart.on("click", (p) => /* 写 store */);
window.addEventListener("resize", () => chart.resize());
```

本项目主要用法：

- **V2 类型共现热力图**：`series.type = "heatmap"`，数据点为 `[i, j, 共现数]`；`visualMap` 映射颜色；`tooltip` 显示数值；点击行列联动类型筛选。
- **V4 类型演化主题流**：多条 `series.type = "line"` + `stack` + `smooth` + `areaStyle` 形成堆叠面积流（ThemeRiver 效果）；横轴为年份。
- **V6 MDS 对照**：可用 `series.type = "scatter"` 渲染 `mx/my` 坐标（与 V1 同色同大小编码）。

---

## 三、与全局状态（store）协作

两个库都封装在统一的视图模块契约中，保证可集成：

```js
export default {
  init(container, store) {
    // 初始化：D3 建 SVG/仿真，ECharts 用 echarts.init；并 store.subscribe(() => render(store.get()))
  },
  render(state) {
    // D3：在此做 data-join；ECharts：在此 chart.setOption(...)
    // 交互只调用 store.set(...)，不在 render 里写回，避免循环
  },
};
```

- 数据流单向：用户操作 → `store.set()` → 通知各视图 → D3 data-join / ECharts setOption 重渲染。
- 数据口径与字段以 `docs/interface.md` 为准。

## 参考文档

- D3.js 官方文档与 API：https://d3js.org ；力导向图示例：https://observabled3.com/gallery/force-directed-graph
- ECharts 官方文档：https://echarts.apache.org/handbook ；热力图：https://echarts.apache.org/examples/zh/index.html#chart-type-heatmap
- 学术出处：Bostock M, Ogievetsky V, Heer J. D³: Data-Driven Documents[J]. IEEE TVCG, 2011, 17(12): 2301–2309. DOI: 10.1109/TVCG.2011.185
