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

## 真实交互修复（2026-12-30）：全部列线自由拖动与点击防抖

> 状态：本轮改动位于独立 worktree 工作区（HEAD `ad6793f` 之上），尚未 commit/push；以下为 T3 实现与自测记录，最终仍待 Janus 统一提交合并。

### 用户反馈与问题定义

用户不接受 T2 的结果，明确要求“每一列的线要能自由拖动改变单元格宽度”，并反馈当前体验很差。上一轮 47/47 矩阵的通过条件是“指针精确落在 `rect.right` 上”，真实用户会偏离列线数像素，按下时手会抖动 1-3px，也会连续拖多条线、在新建表、吸顶表头、横向滚动、合并格、缺失 `colwidth` 或刷新后操作。因此本轮先用对抗性真实浏览器探针复现，不预设单一根因。

### 对抗性基线复现（修复前）

隔离环境：冻结基线前端 `127.0.0.1:15279`、修复版前端 `127.0.0.1:15280`、独立后端 `18879`、独立 Chrome CDP `19279`、独立数据库 `zhixu_t3_colresize_20261230_a1`；未触碰用户 `5173/8765` 与 `zhixu_kb`。基线证据位于 `/tmp/janus_ui/T3-col-lines-real-20261230-a1/evidence/baseline/results.json`、`serial-col0-result.json`、`serial-col0-right-boundary.png`。

基线实测到的失败（四列普通表 `[150,100,100,100]`，表宽 `451px`）：

- **列线热区只有约 ±6px，偏移几像素就完全拖不动**：`handleWidth: 6` 下，四条列线在 `-10/-8/+8/+10px` 偏移处均为 `cursor=auto`、无 `resize-cursor`、0 个 handle；从 `±8px` 起拖四条列线全部 `widthDelta=[0,0,0,0]`、`historyDelta=0`。只有精确 `0px` 偏移时四列才确实可拖动（例如第 1 列 `[150,100,100,100] → [190,100,100,100]`），这解释了上一轮“精确坐标 47/47 通过、真实用户仍觉得多数列线拖不动”。
- **没有拖动阈值，1-3px 手抖就会被当成拖动落库**：四条列线在 `dx=1/2/3/-2px` 时均改列宽、写 `colwidth`、表宽 `451→452/453/454`、历史 +1、产生 2 次宽度相关 DOM mutation；例如第 1 列 `dx=1` 后 `[151,100,100,100]`，`dx=3` 后 `[153,100,100,100]`。
- **松手后控件残留**：`mouseup` 后 `bodyClass` 仍含 `resize-cursor` 且残留 2 个 handle，直到指针移出表格（`evidence/baseline/results.json` 的 `cleanup`）才清空。
- **逐行 handle 存在 1px 缝隙**：两行 handle 分别为 `top 325.05–372.05`、`373.05–420.05`，整表高 `97px` 时实际覆盖 `95px`。
- **序号列首列边界 handle 被 CSS 隐藏**：`.table-serial-cell > * { display: none }` 连带隐藏了 ProseMirror 的 widget decoration；基线 hover 序号列右边界时 `handleCount=2`，但两个 handle 的 `display=none`、rect 全为 `0`、`coverage=0`（`evidence/baseline/serial-col0-result.json`）。

### 根因

1. **命中热区过窄且对亚像素边界无容差**：`handleWidth: 6` 对 1px 视觉线和分数像素坐标只能覆盖约 ±6px，真实手部瞄准偏差 8-10px 就无光标/无 handle/无法起拖，造成“多数列线拖不动、不自由”。
2. **按下即进入预览，缺少拖动阈值**：旧实现一旦 `mousedown` 命中列线就建立会话，`mousemove` 有任意非零位移就改 `colgroup`/表宽，`mouseup` 即写 `colwidth` 并产生历史步，导致点击手抖改宽、跳动。
3. **会话结束清理不完整**：只有下一次 `mousemove` 才重算 `activeHandle`，`mouseup` 后未立即清空，造成控件与光标残留。
4. **视觉覆盖被两处样式破坏**：序号列 `.table-serial-cell > *` 的 `display:none` 把列线 handle 一并隐藏；普通表格逐行 handle 的 `top:0/bottom:0` 在折叠 1px 边框处留下缝隙。

### 修复

不改变表格节点属性/存储格式，不恢复会被点击写宽的 prosemirror-tables 原 `columnResizing`，不新增依赖，不改后端/导出/协同协议，`cellMinWidth` 继续保持 `48px`。

- **10px 热区 + 0.5px 亚像素容差**：`Table.configure` 与 `TableColumnResize.configure` 的 `handleWidth` 由 `6` 调整为 `10`（对齐飞书约 10px 热区的机制）；`pickColumnBoundaryAtPoint()` 使用 `handleWidth + TABLE_COLUMN_RESIZE_HIT_TOLERANCE(0.5)`，使分数像素边界左右各 ±10px 都能稳定命中，同时 ±11px 仍拒绝。命中仍基于单元格几何与最近边界，不依赖 `event.target`，末列外缘、横向滚动与合并格继续可用。
- **4px 拖动阈值，阈值内严格 no-op**：新增纯函数 `hasColumnResizeDragStarted(pointerDelta, threshold = 4)`。`mousedown` 仍由 `TableColumnResize`（priority `200`，先于 `tableEditing`）立即接管并安装全局监听，但只记录起始列宽与起始单元格，不写 DOM/文档/选区/历史；`|delta| < 4px`（含 1-3px 双向抖动）直接 `preventDefault` 返回，不进入预览、不产生任何表格 DOM 变更。超过阈值后预览宽度按“起始列宽 + 全程指针位移”计算并钳制到 `48px`，不会因跨过阈值而先跳到错误位置。
- **零位移与阈值内松手不落库**：未进入 drag 的 `mouseup` 仅结束会话与清理，不提交事务；真正拖动时保持单事务写 `colwidth`、一次撤销恢复，合并格/部分缺 `colwidth`/整表 `colwidth` 规则沿用 `planTableColumnWidthUpdates()` 与 `withoutAutomaticColwidthFix`。
- **结束/失焦/只读态清理**：`mouseup`、`blur`、`buttons===0` 都会结束会话并清空 `activeHandle`；`mouseleave` 清空悬停；只读态不产生光标与 handle。
- **CSS 修复 handle 可见性与整高覆盖**：`.doc-body .column-resize-handle` 增加 `display: block`（覆盖 `.table-serial-cell > *` 的隐藏规则）并将 `top/bottom` 由 `0` 改为 `-1px`，消除逐行 handle 间的 1px 缝隙，覆盖完整表格高度。
- **单测补充**：`tableColumnResize.test.ts` 锁定 `0/±1/±2/±3px` 不拖动、`±4px` 开始拖动、非法阈值拒绝；锁定 `±10px` 热区命中与 `±11px` 拒绝；并覆盖连续拖动四条列线时每次只写目标列、每次恰好一个撤销步。

修改文件：

- `web/src/editor/tableColumnResize.ts`
- `web/src/editor/tableColumnResizePlugin.ts`
- `web/src/editor/tableColumnResize.test.ts`
- `web/src/editor/schema.ts`
- `web/src/styles/editor.css`
- `docs/reviews/table-column-resize-impl.md`

### 真实浏览器验证（修复后）

环境与证据根目录：`/tmp/janus_ui/T3-col-lines-real-20261230-a1/`（临时目录）。Chrome 159 headless，独立后端/数据库/前端 `15280`，全部通过真实多步 CDP 鼠标事件（`mouseMoved/mousePressed/mouseReleased`）操作；未用单点合成事件。

#### 逐列线矩阵：24/24 PASS

命令：`node verify-matrix-t3.mjs`；结果：`evidence/fixed/matrix-results.json`（`SUMMARY total=24 passed=24 failed=0`）。

普通四列表格（初始 `[150,100,100,100]`，表宽 `451px`）每条列线均验证：

- 悬停 `-10/-8/-6/-4/0/+4/+6/+8/+10px` 均出现 `resize-cursor`、`col-resize` 光标与 handle，handle 居中于边界、无缝隙、覆盖整表高 `97/97px`；`±11px` 不命中。
- 点击手抖 `0/±1/±2/±3px`：列宽、表宽、`col` 样式、表格样式、单元格 rect、`colwidth`、文档 JSON、选区、历史均不变，`MutationObserver` 记录 0 条表格 DOM 变更，松手后无 handle/光标。
- 从 `-8/+8/0px` 起拖，含跨越相邻单元格的多步移动：仅目标列随指针变化，其他列不变，表宽同步，拖动期间保持原 `TextSelection`、不出现 `CellSelection`、文档与历史不提前变化；松手无二次跳动，单步撤销恢复原宽度/表宽/选区/文档。

| 列线 | 起点 -8px 右拖 +40 | 起点 +8px 左拖 -30 | 单步撤销 |
| --- | --- | --- | --- |
| 第 1 列右边界 | `[190,100,100,100]`，表宽 491px | `[120,100,100,100]`，表宽 421px | 恢复 `[150,100,100,100]` |
| 第 2 列右边界 | `[150,140,100,100]`，表宽 491px | `[150,70,100,100]`，表宽 421px | 恢复原值 |
| 第 3 列右边界 | `[150,100,140,100]`，表宽 491px | `[150,100,70,100]`，表宽 421px | 恢复原值 |
| 第 4 列右边界（末列外缘） | `[150,100,100,140]`，表宽 491px | `[150,100,100,70]`，表宽 421px | 恢复原值 |

其他场景（均包含偏移起拖、手抖点击、双向拖动、落库校验与一步撤销）：

- 最小宽度钳制：第 3 列左拖 `-100px` 钳制在 `[150,100,48,100]`，无 0/负/NaN。
- 连续四条列线依次拖动：`[150,100,100,100] → [170,120,120,120]`，历史恰好 +4 步，四次撤销依次恢复 `[170,120,120,100] → [170,120,100,100] → [170,100,100,100] → [150,100,100,100]`。
- 无 `colwidth` 表：四条列线 `±30px` 全部正确（如第 1 列 `[150,120,120,120]` / `[90,120,120,120]`），撤销回到未写 `colwidth` 状态。
- 部分缺 `colwidth` 表（初始 `[120,120,100,120]`）：每条列线只写目标列，缺失列补齐正确，未污染其他列。
- 序号列表（初始 `[48,120,120,120]`）：首列 48px 边界向右 `+30` 为 `[78,120,120,120]`；其余列线双向 `±30px` 正常，序号列 handle 可见且覆盖整高。
- 合并格表：第 0/1/3 列线双向拖动正常；`BC2` 合并格左边界命中第 1 列（`[180,100,100,100]`）、右边界命中末列（`[150,100,140,100]`）；colspan 内部（`BC2` 中间）无光标、无 handle、不可拖动。

#### 环境与刷新矩阵：5/5 PASS

命令：`node verify-env-t3.mjs`；结果：`evidence/fixed/env-results.json`。

- 吸顶表头：`.page-scroll` 滚动 `scrollTop=600` 后首行吸顶（`top=56.05`，容器顶 `56`），在吸顶表头边界 `-8/0/+8px` 悬停/手抖/拖动均通过，拖动后 `[150,140,100,100]`、表宽 `491`，一次撤销恢复；截图 `evidence/fixed/sticky-drag.png`。
- 横向滚动表：`tableWrapper.scrollLeft=400` 后第 6 列边界 `-10..+10px` 悬停/手抖/拖动通过；右拖 `[120×5,160,...]`（表宽 +40）与左拖 `[120×5,90,...]` 均保持 `scrollLeft` 不变（拖动/落库期间为 400 / 21，未因拖动跳动；撤销时 ProseMirror 因恢复首列选区会将其滚回视野，属既有选区滚动行为）；截图 `evidence/fixed/wide-drag.png`、`wide-dropped.png`。
- 视口两端拖动：指针移到视口 `x=1400` 仍连续跟随到第 2 列 `799px`（表宽 `1150`）；向左拖到视口 `x=20` 钳制到 `48px`（表宽 `399`）。
- 新建空表 + 刷新：通过真实斜杠菜单新建 2×4 空表（`[120,120,120,120]`），四条列线逐一拖动成功；拖后 `[120,160,120,120]`，刷新后仍为 `[120,160,120,120]` 且可继续拖动到 `[120,160,100,120]`；截图 `evidence/fixed/empty-inserted-after-reload.png`。
- 已有表刷新：拖到 `[150,100,140,100]`，刷新后保持一致；刷新后手抖点击仍严格 no-op，并可继续拖动。

#### 交互回归：7/7 PASS

命令：`node verify-regressions-t3.mjs`；结果：`evidence/fixed/regressions/results.json`，截图同目录。

- 普通单元格点击进入 `TextSelection` 光标；单元格内文本鼠标拖选仍为 `TextSelection` 且选区可见，不改文档/列宽。
- 跨单元格拖选生成非空 `CellSelection`，不改文档/列宽。
- 行高拖拽：悬停出现 `row-resize-cursor`，拖动仅改变目标行高、列宽不变，落库 `rowHeight` 并一步撤销恢复。
- 整表拖拽：块拖拽 handle 出现并成功将表格移到后一段落之后，表格结构完整。
- 边缘插入点：悬停表格右缘出现插入按钮，点击后新增一列且表宽增长。
- 只读态：`-8/0/+8px` 悬停均无 `resize-cursor` 与 handle；按下拖动后列宽、文档、历史均不变，且无残留光标/handle。
- 快速连续拖四条列线：在不等待持久化的快速节奏下依次得到 `[140,105,140,105]`，历史 +4，数据库最终一致，四次撤销恢复原文档与宽度。

### 自动化检查

在 `web` 下执行（日志位于 `evidence/fixed/`）：

- `npm run test:board`：通过，`ok 39 test file(s) in 14042 ms`（`test-board.log`）。
- `npm run typecheck`：通过，`vue-tsc --noEmit` exit 0（`typecheck.log`）。
- `npm run build`：通过，`✓ built in 1.14s`，仅既有 chunk >500kB 提示（`build.log`）。
- `git diff --check`：无输出；`git status --short` 仅包含本轮 5 个 `web` 源文件修改与报告文件，未新增依赖、未改后端/导出/协同协议。

新增/更新单测覆盖：

- 真实偏移命中：四条边界在 `±10px` 内命中、`±11px` 拒绝；热区随 `handleWidth` 生效且对亚像素坐标有 0.5px 容差。
- 拖动阈值：`0/±1/±2/±3px` 不开始拖动，`±4px` 开始；NaN 位移与非正/NaN 阈值安全拒绝。
- 连续逐列拖动：四列依次拖动每次只改目标列 `colwidth`，每次独立一历史步，逐步撤销精确恢复。
- 既有零位移 no-op、48px 下限、合并格/部分缺 `colwidth`/整表 `colwidth` 与单事务规则继续通过。

### 残余风险

- 真实浏览器证据来自隔离无头 Chrome 159，且保存在 `/tmp/janus_ui/T3-col-lines-real-20261230-a1/` 临时目录；长期归档需另行复制。交付后仍建议在用户原桌面环境抽测一轮。
- 10px 热区意味着单元格左右边界各 10px 内的文字点击会优先命中列线（对齐飞书热区取舍）；单元格中部文本选择与跨格 `CellSelection` 已回归通过。
- 横向滚动表在撤销列宽时，ProseMirror 可能因恢复的选区位于首列而把表格滚回选区（上述 `scrollLeft 400→21`）；拖动预览与落库本身不改变横向滚动位置。这是既有选区滚动行为，本轮未改动。
- 正文撤销快捷键仍要求编辑器先聚焦，属于既有 `BlockEditor` 设计；并发拖拽同一列的最终结果仍取决于协同合并顺序。
- 本轮改动尚未 commit/push，以上为 T3 实现自测与真实浏览器证据；最终交付待 Janus 统一提交、合并与独立验证。

## 真实手动交互修复（2026-12-30）：无预悬停列线接管与 10px 总热区

### 用户反馈与问题定义

用户重启项目后反馈“还是不能手动、自由调整列宽度，要求能手动调整列宽度”。上一轮 T3 的自动化在每次按下前都先 `mouseMoved` 精确悬停到列线，且文本选区只测了单元格中部；真实鼠标会从单元格中部直接移到列线按下、手指会抖 1–3px、会拖完一条立刻再拖同一列线。本轮以“真实手动链路可用”为唯一目标，先复现再修复。

### 手动链路基线复现（修复前）

环境：隔离后端 `127.0.0.1:18880`（独立库 `zhixu_t4_manual_col_drag_20261230_a1`，从冻结快照克隆）、基线前端 `127.0.0.1:15281`（T3 已提交代码 `b59d9b7`）、修复前端 `127.0.0.1:15282`、独立无头 Chrome CDP `19281`。证据根目录 `/tmp/janus_ui/T4-manual-col-drag-20261230-a1/`。

基线探针 `probe-manual-baseline.mjs`（结果 `evidence/baseline/manual-results.json`、截图 `evidence/baseline/no-hover-col0..3.png`）：

| 手动场景（4 列普通表，初始 `[150,100,100,100]`，表宽 451） | 修复前基线结果 |
| --- | --- |
| 指针从单元格中部直接到第 1/2/3 列线按下（无预先 hover） | `onEditorViewMouseDown` 返回 `true` 并 `preventDefault`，自定义插件 mousedown 未收到；列宽 `[150,100,100,100]`、表宽 451、历史 +0，拖动无效 |
| 指针从单元格中部直接到第 4 列末列外缘按下 | 目标不是单元格，`onEditorViewMouseDown` 返回 `false`，插件接管，拖 +40 → `[150,100,100,140]`、表宽 491、历史 +1 |
| 预先 hover 使 `bodyClass` 含 `resize-cursor` 后再按第 1 列线（T3 自动化的路径） | `onEditorViewMouseDown` 返回 `false`，插件接管，拖 +40 → `[190,100,100,100]`、表宽 491、历史 +1 |
| 第 1 列拖完 +30 松手后不移动，立即在同线再拖 +30 | 松手后 `resize-cursor`/handle 被清空（`handles=0`）；第二次按下又被 `onEditorViewMouseDown` 吞掉，列宽保持 `[180,100,100,100]`、历史 +0 |
| 2×4 空单元格表无预悬停按第 1 列线 | `onEditorViewMouseDown` 返回 `true`/`preventDefault`，列宽 `[120,120,120,120]`、历史 +0，拖动不启动 |

热区基线探针 `probe-baseline-hotzone.mjs`（`evidence/baseline/hotzone.json`）与同坐标对照 `probe-hotzone-compare.mjs`（`evidence/baseline/hotzone-compare.json`、`evidence/fixed/hotzone-compare.json`，截图 `evidence/{baseline,fixed}/hotzone-*-padding10.png`）：

- 基线把 `handleWidth: 10` 当成“边界左右各 10px”再加 0.5px 容差，实际命中半径 10.5px：`rightPadding10`（x=591.06，距真实边界 10px，紧邻末字符）与 `leftPadding10`（x=611.06）均出现 `resize-cursor` 与 2 个 handle；`±6px` 也命中。
- 修复后 10px 是**总热区**（±5.5px）：`±5px` 命中并显示 `col-resize` + handle；`±6px`、`±10px` padding、首字符/末字符边缘均不命中。同坐标截图从基线有 handle 变为修复后无 handle。

### 根因

1. **事件顺序 + hover class 依赖**：ProseMirror 的 `someProp` 先查 `editorProps` 再查 `state.plugins`。`BlockEditor.vue` 的 `cellClickHandlers.mousedown`（约 4935 行）在 `view.dom` 没有 `resize-cursor` class 时，对列线/单元格边缘事件 `preventDefault()` 并返回 `true`。真实用户从单元格中部直接移到列线按下时，最后一次 `mousemove` 可能还没把 class 设上，mousedown 就被 `onEditorViewMouseDown` 吞掉；T3 自动化每次都先精确 hover，掩盖了这个问题。
2. **松手清空反馈**：T3 的 `onDragEnd` 在 mouseup 后无条件 `clearActiveHandle`，指针还在列线上也被清空，用户必须移开再回来；紧接着再次按下时又因没有 `resize-cursor` 被第 1 条吞掉。
3. **热区语义错误**：`handleWidth: 10` 被当成单侧半径（10.5px），覆盖了单元格 10px 左右内边距里的首尾文字，违背飞书“约 10px 总热区”的实测机制。

### 修复

- `web/src/editor/tableColumnResizePlugin.ts`
  - 在插件 `view(view)` 中注册 **document capture 阶段** `mousedown` 监听：只接受 `button===0`、`view.editable`、无活动拖动且目标位于 `view.dom` 内的事件；用几何 `columnBoundaryAtPoint` 命中真实列线后直接 `startDrag`，随后 `view.focus()`、`setActiveHandle`、`preventDefault()`、`stopPropagation()`。它先于 ProseMirror `editorProps`（`onEditorViewMouseDown`）和 `tableEditing` 执行，**不读取 `resize-cursor` class**，命中即接管。
  - `onDragEnd` 提交后按松手坐标重新调用 `columnBoundaryAtPoint` 并 `setActiveHandle`：指针仍在新列线热区则保留 handle/`col-resize`，可原地立即再次拖动；不在热区才清空。
  - 清理路径补齐：窗口/编辑器 `blur`、拖动中 `buttons===0`、`Escape` 取消、鼠标离开编辑器、只读切换均清除 handle/cursor 并恢复预览；`destroy` 移除 capture 监听。
- `web/src/editor/tableColumnResize.ts`
  - 新增 `columnResizeHitRadius(handleWidth) = handleWidth / 2 + 0.5`；10px 配置对应 ±5.5px 总热区，集中在真实列线两侧，不再侵占 10px padding 内的首尾文字。
  - 4px 拖动阈值、48px 最小列宽（`cellMinWidth` 未改）、合并格/部分缺 `colwidth`/整表 `colwidth` 的单事务落库逻辑保持不变。
- `web/src/editor/tableColumnResize.test.ts`
  - 新增/更新单测：`columnResizeHitRadius(10)=5.5`、`(6)=3.5`、非正/NaN 为 0；`±5/±5.5` 命中、`±6/±10` 与 10px padding 拒绝；列宽变化后按新几何仍可立即命中同一条线、旧边界不再命中；结构防回归断言 document capture 监听在插件中注册、命中不依赖 `resize-cursor`、松手后重新按几何保留反馈。
- 未修改 `BlockEditor.vue`、`editor.css`、后端/导出/协同协议与表格存储格式，未新增依赖。

### 修改文件

- `web/src/editor/tableColumnResize.ts`
- `web/src/editor/tableColumnResizePlugin.ts`
- `web/src/editor/tableColumnResize.test.ts`
- `docs/reviews/table-column-resize-impl.md`

### 真实浏览器验证（修复后）

所有拖动均使用 `manualDragVerify`：先把指针停在表格中部的安全点，**不向列线发送任何 hover**，直接 `mousePressed` 到列线（起点可偏 ±5px），再分 8–12 步跨格拖动，校验拖动中宽度/表宽/选区/历史、松手落库与一步撤销。

#### 手动主矩阵：33/33 PASS

命令：`node verify-manual-t4.mjs`；日志 `evidence/fixed/manual-matrix.log`，结果 `evidence/fixed/manual-results.json`，截图 `evidence/fixed/fourcol-boundary-1-hover.png`、`fourcol-col1-drag.png`、`fourcol-col1-undone.png`、`text-edge-select.png`。

| 4 列普通表（初始 `[150,100,100,100]`，表宽 451，历史基数 1） | 起点偏移 | 拖动 | 结果 |
| --- | --- | --- | --- |
| 第 1 列线（x=601.06） | -5px / +5px / 0 | +40 / -30 / +40 | `[190,100,100,100]` / `[120,100,100,100]` / `[190,100,100,100]`，表宽 491/421/491，历史各 +1，一步撤销恢复 |
| 第 2 列线（x=701.06） | -5 / +5 / 0 | +40 / -30 / +40 | `[150,140,100,100]` / `[150,70,100,100]` / `[150,140,100,100]`，表宽 491/421/491 |
| 第 3 列线（x=801.06） | -5 / +5 / 0 | +40 / -30 / +40 | `[150,100,140,100]` / `[150,100,70,100]` / `[150,100,140,100]` |
| 第 4 列末列外缘（x=901.06） | -5 / +5 / 0 | +40 / -30 / +40 | `[150,100,100,140]` / `[150,100,100,70]` / `[150,100,100,140]` |

- 每条列线、每个偏移下的拖动中每一步：仅目标列宽随指针变化、其余列不变、表宽同步、选区保持 `TextSelection` 不变、无 `CellSelection`、文档与历史在松手前不变、`resize-cursor` 全程连续；松手无宽度/表宽跳动，落库 `colwidth` 正确，一步撤销恢复原文档/宽度/表宽/选区/数据库。
- 手抖点击：每条列线在偏移 `-2/0/+2` × 位移 `0/+1/+3/-2/-3px` 组合下，`mousedown` 后与 `mouseup` 后宽度、表宽、`colstyle`/表内联样式、单元格矩形、`colwidth`、文档、选区、历史全部不变；`MutationObserver` 记录到 0 个表格 DOM 变更；松手后指针仍在列线则保留 handle/`col-resize`。
- 快速移动按下：`fourcol-fast-press-col0/col2` 从表格中部快速移动到边界附近立即按下（无停顿/无 hover），拖动 +40 分别得到 `[190,100,100,100]`、`[150,100,140,100]`，历史 +1。
- 连续二次拖动（不移动鼠标）：`fourcol-second-drag-col0/col2` 第一次 +30 得 `[180,100,100,100]`，松手后 `resize-cursor` 与 handle 保留；原地按下第二次 +30 得 `[210,100,100,100]`，两次独立历史步，两次撤销依次回到 `[180,...]`、`[150,...]`。
- 逐列依次拖动：四条列线各 +20 → `[170,120,120,120]`，历史恰好 +4；四次撤销依次 `[170,120,120,100] → [170,120,100,100] → [170,100,100,100] → [150,100,100,100]`。
- 最小宽度：第 3 列左拖 -100 钳制在 `[150,100,48,100]`，指针落在相邻列线上时反馈保留，无 0/负/NaN。
- 文本边缘与 10px padding：`textsel` 表在左右边界 `±5px` 命中；`±6px`、`leftTextPadding10`、`rightTextPadding10`、首字符边缘/中心、末字符边缘/中心均不进入 resize。间隔 >500ms 的单击 `leftPadding10`、`leftFirstCharEdge/Center`、`rightLastCharCenter/Edge`、`rightPadding10` 全部形成空 `TextSelection` 光标且列宽/历史不变；从首字符左缘拖到末字符右缘得到非空 `TextSelection`（`domText="SecondCell"`），不改列宽/历史、不进入 resize。
- 空单元格表（`emptycells`，2×4，`colwidth=120`）：四条列线无预悬停 `+30/-30` 全部通过（如第 1 列 `[150,120,120,120]` / `[90,120,120,120]`）。
- 特殊表：无 `colwidth` 表 `nocol4` 四条列线 `+30/-30` 全部通过（如第 3 列 `[120,120,150,120]` / `[120,120,90,120]`）；部分缺 `colwidth` 表 `partial`（初始 `[120,120,100,120]`）四条列线全部通过（第 2 列 `[120,150,100,120]` / `[120,90,100,120]`）；序号列 `serial`（初始 `[48,120,120,120]`）首列 48px 边界 +30 → `[78,120,120,120]`，其余列线双向通过；合并格 `merged` 第 0/1/3 列线与普通列线一致，`BC2` 合并格右边界（命中第 3 列）`+40/-40` → `[150,100,140,100]` / `[150,100,60,100]`，左边界（命中第 1 列）`+30/-30` → `[180,100,100,100]` / `[120,100,100,100]`，colspan 内部无光标/无 handle/不可拖。
- 失焦/取消/离开：拖动中触发 `blur` 或 `Escape` 均恢复预览宽度/表宽/文档/历史并清空 handle/cursor，随后 `mouseup` 为 no-op；指针离开编辑器后 handle/cursor 清空。

#### 环境与刷新矩阵：5/5 PASS

命令：`node verify-env-t4.mjs`；日志 `evidence/fixed/env-matrix.log`，结果 `evidence/fixed/env-results.json`。

- 吸顶表头：`.page-scroll` 滚动 `scrollTop=600` 后首行吸顶（top 56.05，容器顶 56），无预悬停按吸顶表头第 2 列线 `-5px` 起拖 +40 → `[150,140,100,100]`、表宽 491，一步撤销恢复；handle 覆盖吸顶行高度；截图 `evidence/fixed/sticky-no-hover-drag.png`、`sticky-drag-fixed.png`。
- 横向滚动表：`tableWrapper.scrollLeft=400` 后第 6 列线无预悬停 `+5px` 右拖 +40、`-5px` 左拖 -30，拖动/落库期间 `scrollLeft` 保持 400，列宽正确、一步撤销恢复；截图 `evidence/fixed/wide-drag.png`。
- 视口两端：第 2 列线拖到视口 `x=1400` 得 `[150,799,100,100]`、表宽 1150；向左拖到 `x=20` 钳制到 `[150,48,100,100]`、表宽 399，撤销恢复。
- 新建空表 + 刷新：真实斜杠菜单插入 2×4 空表（`[120,120,120,120]`，无 `colwidth`），四条列线无预悬停各拖 +30 全部通过；持久化 `[120,160,120,120]` 后刷新仍一致，刷新后无预悬停拖第 3 列 -20 → `[120,160,100,120]`；截图 `evidence/fixed/empty-inserted-after-reload.png`。
- 已有表刷新：`fourcol` 拖到 `[150,100,140,100]`，刷新后保持一致并可继续拖动第 4 列 -20；截图/结果见 `env-results.json`。

刷新后全部列线复验（命令 `node verify-reload-all-t4.mjs`，结果 `evidence/fixed/reload-all-results.json`，日志 `evidence/fixed/reload-all.log`，2/2 PASS）：

- `fourcol`：刷新前四条列线无预悬停各 +20 → `[170,120,120,120]`；刷新后宽度保持 `[170,120,120,120]`，四条列线逐一无预悬停拖动并一步撤销：第 1 列 `[185,120,120,120]`、第 2 列 `[170,105,120,120]`、第 3 列 `[170,120,135,120]`、第 4 列 `[170,120,120,105]`，撤销后均回到 `[170,120,120,120]`。
- `nocol4`（初始无 `colwidth`）：刷新前四条列线各 +20 → `[140,140,140,140]`；刷新后逐条 `+15/-15` 全部通过并一步撤销回 `[140,140,140,140]`。

#### 交互回归：7/7 PASS

命令：`node verify-regressions-t4.mjs`；结果 `evidence/fixed/regressions/results.json`，截图同目录 `evidence/fixed/regressions/*.png`。

- 普通单元格点击进入 `TextSelection` 光标；单元格内文本拖选（含从首字符左缘到末字符右缘）仍为非空 `TextSelection`，不改文档/列宽，不进入 resize。
- 跨单元格拖选生成非空 `CellSelection`，不改文档/列宽。
- 行高拖拽：悬停出现 `row-resize-cursor`，拖动仅改变目标行高、列宽不变，落库 `rowHeight` 并一步撤销恢复。
- 整表拖拽：块拖拽 handle 出现并成功将表格移到后一段落之后，表格结构完整。
- 边缘插入点：悬停表格右缘出现插入按钮，点击后新增一列且表宽增长。
- 只读态：`-5/0/+5px` 悬停均无 `resize-cursor` 与 handle；按下拖动列宽、文档、历史均不变，无残留 handle/cursor。
- 快速连续拖四条列线（无预悬停、不等待持久化）：依次得到 `[140,105,140,105]`，历史 +4，数据库最终一致，四次撤销恢复原文档与宽度。

### 自动化检查

在 `web` 下执行，日志位于 `/tmp/janus_ui/T4-manual-col-drag-20261230-a1/evidence/fixed/`：

- `npm run test:board`：通过，`ok 39 test file(s) in 14557 ms`（`test-board.log`；`tableColumnResize.test.ts` 由 `tableInteractions.test.ts` 引入执行）。
- `npm run typecheck`：通过，`vue-tsc --noEmit` exit 0（`typecheck.log`）。
- `npm run build`：通过，`✓ built in 1.12s`，仅既有 chunk >500kB 提示（`build.log`）。
- `git diff --check`：无输出；`git status --short` 仅包含本轮 3 个 `web/src/editor` 源文件与报告文件。

### 残余风险

- 真实浏览器证据来自隔离无头 Chrome 159，且保存在 `/tmp/janus_ui/T4-manual-col-drag-20261230-a1/` 临时目录；长期归档需另行复制。交付后建议在用户原桌面环境复测一次真实鼠标手感。
- 列线命中热区为真实边界 ±5.5px（总宽约 11px，对齐飞书约 10px 总热区）。距列线 5.5px 内的点击会进入列宽拖动；单元格 10px padding 内的首尾文字已恢复可点击/可选，但极靠近列线的字形边缘仍属热区，这是列线可拖动性的必要取舍。
- 行高拖拽与列线在单元格右下/左下角 5.5px 内存在优先级取舍：角落按下会先被列宽 capture 接管；常规行高中部拖拽已回归通过。
- 横向滚动表撤销列宽时，ProseMirror 可能因恢复首列选区把表格滚回选区，属既有选区滚动行为；拖动/落库期间滚动位置不变。
- 正文撤销快捷键仍要求编辑器先聚焦（本轮拖动开始时 `view.focus()` 已改善）；并发拖拽同一列的最终结果仍取决于协同合并顺序。
- 本轮代码尚未 commit/push；以上为 T4 实现自测与真实浏览器证据，最终交付待 Janus 统一提交、合并与独立验证。
