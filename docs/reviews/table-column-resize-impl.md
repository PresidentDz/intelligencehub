# 表格列线单击导致列宽跳动：实现与自测记录

- 日期：2026-12-30
- 子任务：`T1-fix-col-resize`
- 状态：实现与本轮自测完成；未执行 git commit/push、未部署，未触碰用户 `5173`/`8765`、`zhixu_kb` 或用户 Chrome。知识库回填由 Janus 统一提交后再按约定处理。
- 范围：仅修改 `web/src/editor/**`、`web/src/styles/editor.css` 与本报告；未新增 npm/Maven 依赖，未改后端、协同协议、导出或 `cellMinWidth: 48` 既有口径。

## 改动文件

- 新增：`web/src/editor/tableColumnResize.ts`（列宽计划、合并格目标列、`colwidth` 更新计划等纯函数）
- 新增：`web/src/editor/tableColumnResizePlugin.ts`（自定义列宽拖拽插件，替代 prosemirror-tables `columnResizing`）
- 新增：`web/src/editor/tableColumnResizeView.ts`（修正 `TableView` 预览宽度残留）
- 新增：`web/src/editor/tableColumnResize.test.ts`（纯逻辑与单步事务/撤销测试）
- 修改：`web/src/editor/schema.ts`（停用有缺陷的 `resizable` 插件，挂载自定义插件与 View）
- 修改：`web/src/editor/tableInteractions.test.ts`（带入列宽测试，纳入 `test:board`）
- 修改：`web/src/styles/editor.css`（`resize-cursor` 期间全表显示 `col-resize`；resizer 线 `pointer-events: none`）
- 未改动：`BlockEditor.vue` 中 `resize-cursor` 时放行列边缘 mousedown 的既有逻辑（`docs/reviews/table-text-editing-feishu-parity.md` 记录的回归修复）。

## 飞书机制核对

依据已有现网实测 `docs/research/feishu-doc-table-2026-12-19.md` §4：

- 悬停列右边界出现 `.resizer-line-hotzone.visible.draggable-btn`（10px 热区）与 2px 的 `.resizer-line`，作为拖动入口与视觉反馈。
- 拖动时更新 `colgroup` 与表宽，其余列不变：实测 100→150 后 `colgroup` 为 `["150","100","100","100","100"]`，表宽 500→550。
- 向左猛拖被钳制到最小 50px（本次实现不引入 F-32 的 50px 口径，保持既有 48px）。
- 每步拖动一次撤销：150→100 可由一次 ⌘Z 恢复。
- **飞书“点击列线但不拖动”本次没有现网复测**：不能把它写成飞书实测结论。按非破坏交互与 DOM 机制推断，预期点击只保留 hover/按下反馈，不写 `colgroup`/表宽/`colwidth`；本任务以消除无位移写回与跳动为目标，不改变任何拖拽语义。

## 我们的复现与根因

复现在隔离环境（独立后端 `127.0.0.1:18873`、独立前端 `127.0.0.1:15273`、独立库 `zhixu_colresize_qa_20261230`、无头系统 Chrome）中执行真实鼠标事件并读取 DOM。

修复前的基线量测：

- 新建未写 `colwidth` 的 3 列表：初始表 `min-width: 144px`、实测宽 `361px`、三列 `120/120/120`；`mousedown` 后表立即变为 `min-width: 216px`，第一列变为显式 `120px`；`mouseup` 后即使位移为 0，首列仍写入 `colwidth="120"`。
- 已有明确 `colwidth` + `colspan` 的表：初始列宽 `150/100/100`、表宽 `351px`、合并格实测 `250px`；`mousedown` 后立即变为 `150/125/100`、表宽 `376px`，而目标格 `colwidth` 属性仍为 `100`（DOM 与文档不一致）；`mouseup` 后写入错误宽度 `125`。
- 基线截图：`/tmp/colresize-baseline-initial.png`、`/tmp/colresize-baseline-down.png`、`/tmp/colresize-baseline-up.png`、`/tmp/colresize-baseline-merged-down.png`、`/tmp/colresize-baseline-merged-up.png`。
- 基线脚本可靠记录了 before/down/up 的 DOM 几何与属性；历史插件状态未在基线阶段可靠采集，因此不引用基线历史数值（最终修复矩阵完整采集了历史步数）。

源码确认的根因（`web/node_modules/prosemirror-tables/dist/index.js`）：

1. `handleMouseDown` 在按下时立即调用 `displayColumnWidth(...)` 重写 `<colgroup>`/表宽，即使没有拖动。
2. `finish`（mouseup）无条件用 `draggedWidth(...)` 调用 `updateColumnWidth(...)`，0 位移也会生成事务并写入 `colwidth`，污染撤销历史。
3. `currentColWidth` 对合并格取 `colwidth[colwidth.length - 1]`，且拖拽宽度按单列计算后写回，合并格会算错目标列宽度，导致上述 `125` 与 `376px`。

## 修复方案

- 在 `schema.ts` 将 `Table` 的 `resizable` 设为 `false`，停用 prosemirror-tables 的 `columnResizing` 插件；保留 `handleWidth: 6`、`cellMinWidth: 48` 与既有表格 schema/存储格式。
- 新增 `TableColumnResize` 插件：
  - 悬停时按单元格左右 6px 热区命中，设置 `resize-cursor` 并渲染 `.column-resize-handle` 视觉线；拖动期间全表保持 `col-resize`。
  - `mousedown` 只记录起始指针位置、初始渲染列宽（从 `<col>` 的 `getBoundingClientRect()` 读取）与初始样式，不改 DOM 或文档。
  - `mousemove` 仅在内存中计算列宽计划，预览只写 `<col>` 的 `style.width` 与表 `style.width/minWidth`；0 位移不改任何样式。
  - `mouseup` 只在目标宽度实际变化时提交**一个**事务，仅更新覆盖目标列（含合并格）的 `colwidth`；取消、失焦、只读切换恢复起始样式且不写文档。
  - `blur` 或 `buttons === 0` 时取消拖动，避免悬挂状态。
- 新增 `TableColumnResizeView`：在 Tiptap 自带的 `TableView.update` 之外清除不再使用的宽度内联样式，确保撤销后视觉宽度完整恢复，不残留预览宽度。
- `withoutAutomaticColwidthFix`：过滤 `tableEditing.appendTransaction` 仅由自动补 `colwidth` 产生的追加事务，保留其结构与选区修复；避免撤销合并格时被自动补宽拆成第二个历史步。
- 纯逻辑集中在 `tableColumnResize.ts`：
  - 0 位移 no-op（连低于 48px 的历史窄列点击也不吸附）；
  - 拖动下限 48px；拒绝非有限值、0、负值、越界列；
  - 合并格按 `TableMap` 网格计算目标列，写回其跨过的全部列宽（保留旧式整表 `colwidth` 列表形状，不把合并格总宽写到最后一列）；
  - 部分列缺 `colwidth` 时只给目标列涉及的单元格补值，其余列保持原状。
- CSS：`.doc-body.resize-cursor, .doc-body.resize-cursor * { cursor: col-resize !important; }`；`.column-resize-handle` 加 `pointer-events: none`，4px 蓝色反馈线不拦截鼠标事件。

## 真实浏览器验证（修复后）

证据：最终矩阵 JSON `/tmp/colresize-T1-final-matrix.json`；每个场景 5 张截图 `/tmp/colresize-T1-verified-{slug}-{hover,down,drag40,dropped,undone}.png`（共 30 张）。六个场景全部通过，`pageErrors` 均为 0。

每个场景点击列线不拖动时均验证：before/down/up 的 `<colgroup>` 列宽、表 `getBoundingClientRect` 宽、全部单元格实测宽与 `colwidth` 属性、文档 JSON、选区、历史步数完全一致；`MutationObserver` 未捕获相关 style/colwidth/childList 变更；悬停时 `resize-cursor` 生效、有 2 根 handle、实际指针位置 computed cursor 为 `col-resize`。

| 场景 | 起始列宽 / 表宽 | 点击 before=down=up | 拖动 +10 → +40（其他列不变） | 松手列宽 / 表宽 / `colwidth` | 一次撤销 |
| --- | --- | --- | --- | --- | --- |
| 新建未写 colwidth (`nocol`) | 120/120/120；361px | 120/120/120，0 变更 | 120/130/120 → 120/160/120 | 120/160/120；401px；`["160","160"]` | 120/120/120、361px，`colwidth` 全回 `null` |
| 已有明确 colwidth (`explicit`) | 150/100/100；351px | 150/100/100，0 变更 | 150/110/100 → 150/140/100 | 150/140/100；391px；`["150","140","100","150","140","100"]` | 150/100/100、351px、原属性 |
| 带序号列 (`serial`) | 48/120/120/120；409px | 48/120/120/120，0 变更 | 48/130/120/120 → 48/160/120/120 | 48/160/120/120；449px；序号列不动 | 48/120/120/120、409px、`colwidth` 全回 `null` |
| colspan 合并格 (`colspan`) | 150/100/100；351px | 150/100/100，0 变更 | 150/110/100 → 150/140/100 | 150/140/100；391px；合并格写 `["150","140"]` | 150/100/100、351px，合并格回 `null` |
| 部分列缺 colwidth (`partial`) | 120/100/120；341px | 120/100/120，0 变更 | 130/100/120 → 160/100/120 | 160/100/120；381px；仅目标列补 `160`，已有 `100` 保留 | 120/100/120、341px，缺失列仍为 `null` |
| rowspan + colspan (`rowspan_colspan`) | 150/100/100；351px | 150/100/100，0 变更 | 150/100/110 → 150/100/140 | 150/100/140；391px；合并格写 `["100","140"]` | 150/100/100、351px，合并格回 `null` |

拖动过程与落库细节：

- 拖动阶段（+10/+40）仅目标列变化、其余列宽与选区不变、历史 `done/undone` 保持 `0/0`；松手后历史恰好前进 1 步；一次撤销后文档、选区和列宽/表宽完全回到起始状态（各场景 `documentRestored=true`、`selectionRestored=true`）。
- `colwidth` 均为正整数，无 NaN、0、负值；合并格写入其覆盖的全部列宽，未把合并格总宽算到错误列。
- 额外回归探针通过：普通单元格点击仍为文本选区；行高拖拽 48→68 并写 `height="68"`，一次撤销回 48；`editor.setEditable(false)` 后 `resize-cursor=false`、handle 数为 0；重新可编辑并移动后清除 resize 状态，单元格点击正常。

## 自动化检查

在 `web` 下执行（最终代码后）：

- `npm run test:board`：通过，`ok 39 test file(s) in 14496 ms`。
- `npm run typecheck`：通过（`vue-tsc --noEmit`，exit 0）。
- `npm run build`：通过，`✓ built in 1.74s`（仅有既有的大 chunk 体积提示）。
- 定向测试 `node scripts/run-tests.mjs src/editor/tableColumnResize.test.ts src/editor/tableInteractions.test.ts`：2 个文件通过。
- 单测覆盖：零位移点击 no-op（含低于 48px 历史列）、48px 下限与非法输入拒绝、只改目标列、表宽跟随、colspan 目标列/合并格全部列宽、rowspan+colspan、整表旧式 `colwidth` 列表保留、部分列缺失只补目标列、提交单个事务且一次撤销恢复、`documentsDifferOnlyByColwidth` 过滤规则。

## 残余风险与边界

- 飞书“点击列线不拖动”未在本次现网复测，报告只把已有实测用于核对热区/线/拖拽语义，点击不写入是依据非破坏交互与 DOM 机制推断的预期。
- 浏览器证据来自隔离环境下的无头系统 Chrome；截图与 JSON 位于 `/tmp`，属于临时证据，长期归档需另行复制。
- 拖拽期间若发生远端协作文档变更，以 `same table/target column` 校验和事务丢弃保护；跨用户并发拖拽同一列的最终结果仍取决于协同合并顺序。
- 拖动中按 Esc 不单独处理（当前以 `blur`、`buttons === 0`、失焦与只读切换取消）；不涉及 RTL、缩放或非默认 DPR 的额外适配。
- 未变更 `cellMinWidth: 48`、表格节点 schema、存储格式、后端、协同协议与导出。

## 回归修复（2026-12-30）：非首列列线无法拖动

- 子任务：`T2-fix-all-column-lines`
- 状态：修复、自测与本轮真实浏览器验证完成；**尚未 commit/push、未合并、未部署**，待 Janus 统一提交合并。
- 范围：仅修改 `web/src/editor/tableColumnResize.ts`、`web/src/editor/tableColumnResizePlugin.ts`、`web/src/editor/tableColumnResize.test.ts` 与本报告；未新增依赖，未改后端、导出、协同协议、表格 schema/存储格式，`cellMinWidth` 仍为 `48`。

### 用户复现与基线核验

用户反馈：列宽修复后，第一列右侧列线可拖动，第二列及后续列线无法拖动。

在隔离环境（独立后端 `127.0.0.1:18875`、独立前端 `127.0.0.1:15275`、独立库、无头系统 Chrome）中，用真实多步鼠标事件对 4 列表格逐条列线做基线探针。为避免把推测当成结论，需明确区分本次直接复现到的现象与未复现到的现象：

- **未在合成探针中直接复现“第二、三列全部拖不动”**：修复前基线下，从各列内侧右边界 `rect.right - 2px` 起拖并跨入相邻单元格，四列均可改变目标列宽（`evidence/baseline-probe.json`）。因此本报告不把“当前基线所有非首列均失效”写成已直接复现。
- **直接复现到末列可见线外缘无法命中**：修复前从最后一列 `rect.right` 起拖时，hit target 为 `TABLE`，computed cursor 为 `auto`，列宽不变（`evidence/conditions.log` 的 `nofocus-3-right`）。原因是命中判断依赖 `event.target.closest('td, th')`，可见 handle 线位于末列外侧时浏览器返回 `TABLE`/wrapper，`mousedown` 不会进入列宽插件。
- **直接验证到插件先后顺序会导致非首列拖拽被 `tableEditing` 接管**：将自定义插件 `priority` 临时降为 `90`（使其排在 `Table` 的 `tableEditing` 之后）后，四列跨格拖动均产生非预期 `CellSelection`，且一次撤销无法恢复原选区（`evidence/reversed-order-fourcol.log`）；这与“非首列右拖会跨入相邻单元格、首列右拖可能仍停留在当前单元格内”的触发条件一致。
- **确认最终运行顺序已固定**：修复后运行时插件顺序为 `tableColumnResize$` index `8`，`selectingCells$` index `35`（`evidence/plugin-order.json`），自定义插件先于 `tableEditing` 收到 `mousedown`。
- **修复后末列外缘命中已恢复**：同一坐标仍以 `TABLE` 为 DOM target，但 computed cursor 为 `col-resize`，四列均可拖动，拖动期间保持原 `TextSelection`（`evidence/fixed-conditions.log`）。

基线直接复现的缺陷是“列线命中依赖 DOM target，末列外缘必然漏判”；用户所述“非首列全部拖动失败”在本机当前基线未完整重现，但已通过对插件顺序的反转实验确认其机制风险。修复同时消除这两个根因，而不是只补末列特例。

### 根因与修复

根因有两点：

1. **`mousedown` 所有权依赖隐式插件顺序**：`TableColumnResize` 原先未声明 `priority`，与 `@tiptap/extension-table` 同属默认优先级时只能依赖注册顺序；一旦 `tableEditing` 先收到跨格拖动，它会在 `window` 上安装 cell-selection 监听并派发 `CellSelection`，干扰非首列跨格拖拽。
2. **命中列线依赖 `event.target`**：可见 `.column-resize-handle` 线位于最后一列外侧时，DOM target 是 `TABLE` 或 wrapper 而非 `td/th`，旧逻辑直接返回未命中；悬浮状态与按下状态也可能不一致。

修复内容：

- `TableColumnResize` 显式设置 `priority: 200`，高于 `Table` 的默认 `100`；回归单测锁定该约束，确保不依赖 `schemaExtensions` 的排列顺序。
- 新增纯函数 `pickColumnBoundaryAtPoint()`：按真实单元格几何与 6px 热区选择最近列右边界，等距时确定性优先左侧边界，拒绝非有限值、越界纵向范围及非法 `handleWidth`。
- 插件命中改为 `elementsFromPoint` + 附近单元格矩形；命中 `TABLE`/wrapper 或列线外侧时回退扫描附近单元格，覆盖末列外缘且不会把合并格内部当作边界。
- `mousedown` 时立即重新计算命中并调用 `startDrag()`；成功接管后 `preventDefault()` 并返回 `true`，在 `tableEditing` 前消费事件。`startDrag` 不修改 DOM、文档或选区，零位移仍严格 no-op。
- handle decoration 改用 `TableMap.findCell()` 去重，合并格只在其真实右边界生成可拖动 handle；拖动会话保存起始单元格节点，提交前校验仍是同一节点，避免远端并发修改后误落库。
- 未改动 `cellMinWidth: 48`、表格节点属性/存储格式、CSS、`BlockEditor.vue` 的 `resize-cursor` 放行逻辑，也未恢复 Tiptap 自带 `resizable`。

### 真实浏览器验证

验证根目录：`/tmp/janus_ui/T2-fix-all-column-lines-20261230-a1`（证据位于其 `evidence/` 下，属于临时目录）。

#### 逐列线矩阵：47/47 PASS

命令：`node verify-matrix-t2.mjs`

结果：`evidence/matrix-full.log` 显示 `SUMMARY total=47 passed=47 failed=0`；完整数值见 `evidence/matrix-t2/results.json`，每条列线均保存 `down/up/drag/dropped` 截图（共 188 张，如 `evidence/matrix-t2/fourcol-col1-right-drag.png`）。

覆盖 6 种表格形态：`fourcol`（4 列明确 `colwidth`）、`nocol4`（4 列无 `colwidth`）、`inserted`（编辑器命令新建 2×4 空表）、`serial`（带序号列）、`merged`（含 rowspan/colspan）、`partial`（部分列缺 `colwidth`）。除 `serial` 的 48px 序号列只测向右（已在下限，向左会被钳制）外，其余每条列线均测向左和向右，共 47 条用例。

每条用例均用多步鼠标移动跨越到相邻单元格，并验证：

- 单击不拖动：`mousedown`、`mouseup` 后的 `<col>`/各单元格/表格 rect 宽、`colwidth` 属性、文档 JSON、选区、历史步数全部不变，`MutationObserver` 记录 0 条表格 DOM 变更。
- 拖动中：仅目标列宽随 `±4..±40px` 连续变化，其他列不变，表宽同步变化；选区保持起始 `TextSelection`，不出现非预期 `CellSelection`，历史和文档不提前提交。
- 松手：只增加 1 个历史步，`colwidth` 为非负整数且 `>= 48`，合并格写入覆盖列宽；一次撤销恢复文档、选区、列宽与表宽。

4 列明确 `colwidth` 的逐列结果（起始 `[150,100,100,100]`，表宽 `451px`）：

| 列线 | 向右 +40 后 | 表宽 | 向左 -40 后 | 表宽 | 单步撤销 |
| --- | --- | --- | --- | --- | --- |
| 第 1 列 | `[190,100,100,100]` | 491px | `[110,100,100,100]` | 411px | 恢复 `[150,100,100,100]` |
| 第 2 列 | `[150,140,100,100]` | 491px | `[150,60,100,100]` | 411px | 恢复原值 |
| 第 3 列 | `[150,100,140,100]` | 491px | `[150,100,60,100]` | 411px | 恢复原值 |
| 第 4 列（末列外缘） | `[150,100,100,140]` | 491px | `[150,100,100,60]` | 411px | 恢复原值 |

其他场景代表结果：

- 无 `colwidth`：`[120,120,120,120]`，每条列线右拖均为目标列 `+40`、表宽 `481→521`，撤销后 `colwidth` 回缺失状态。
- 新建空表：`[120,120,120,120]`，四条列线左右拖动与撤销全部通过。
- 序号列：`[48,120,120,120]`，四条边界均命中且不改变序号列；非首列 `±40` 正常，表宽同步。
- 部分缺 `colwidth`：`[120,120,100,120]`，四条列线均正确落库，缺失列只补目标列，不污染其他列。
- 合并格：四条列线左右拖动与撤销全部通过，未出现 NaN、0 或负数。

#### 合并格边界专项：3/3 PASS

命令：`node verify-merged-boundaries.mjs`

证据：`evidence/merged-boundaries.log`、`evidence/merged-boundaries/results.json`、`evidence/merged-boundaries/*.png`。

- 合并格 `BC2` 右边（第 1 行）：目标为第 3 列，落库 `BC2 colwidth="100,140"`，C1/C3 为 140，其余列保持原宽。
- 合并格 `BC2` 左边（第 1 行）：目标为第 1 列，A1/A3 `150→190`，未误改跨列单元格。
- 第 2 行 `B3` 右边：目标为第 2 列，`BC2 colwidth="140,100"`，B1/B3 为 140。

三段均验证单击 no-op、拖动中选区不变、单历史步落库和一次撤销恢复。

#### 既有交互回归：6/6 PASS

命令：`node verify-regressions-t2.mjs`

证据：`evidence/regressions.log`、`evidence/regression-results.json`、`evidence/regressions/*.png`。

通过项：普通单元格点击与文本选区、拖拽产生 `CellSelection`、行高拖拽与一次撤销、整表拖拽、边缘插入列、只读态隐藏 resize 控件；另验证双标签页实时协同与保存持久化。协同脚本两个标签页共用同一 admin 会话，因此只作为同一用户双窗口协作与持久化回归，不表述为两个独立用户。

### 自动化检查

在 `web` 下执行：

- `npm run test:board`：通过，`ok 39 test file(s) in 14120 ms`（`evidence/test-board.log`）。
- `npm run typecheck`：通过，`vue-tsc --noEmit` exit 0（`evidence/typecheck.log`）。
- `npm run build`：通过，`✓ built in 1.14s`，仅有既有 chunk >500kB 提示（`evidence/build.log`）。

新增单测覆盖：

- `TableColumnResize` 优先级严格高于 `Table`，锁定先于 `tableEditing` 的插件顺序；
- 4 列表格两行中每一列边界的目标列均正确；
- 每条列线在热区 `-2/0/+2px` 均命中，等距选择确定，纵向越界、横向越界及 NaN `handleWidth` 安全拒绝；
- colspan 内部不是列边界，合并格右边缘命中其最后一列；
- 既有零位移 no-op、48px 下限、部分/整表 `colwidth`、单事务与一次撤销测试继续通过。

### 残余风险

- 用户原始“第二、三列全部拖不动”未在本机当前基线合成探针中完整复现；本次通过末列外缘漏判、插件顺序反转后的 `CellSelection` 接管两项可复现机制修复，并以逐列线矩阵、跨格拖动和顺序锁定测试覆盖。交付后仍应在用户原环境复测一次。
- 浏览器证据来自隔离无头系统 Chrome，位于 `/tmp/janus_ui/T2-fix-all-column-lines-20261230-a1/evidence/`，属于临时目录，长期归档需另行复制。
- 正文撤销快捷键仍需编辑器先获得焦点，这是既有 `BlockEditor` 设计；正常先点击正文再拖拽时可一步撤销。
- 同一列并发拖拽的最终结果仍取决于协同合并顺序；提交前节点一致性校验会阻止对已被远端替换的表格误写。
- 本轮未做独立验证，以上为 T2 实现自测与真实浏览器证据；最终交付仍待 Janus 统一提交、合并与按流程验证。
