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
