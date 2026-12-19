# 正文表格 P1 交互核心（二）实现说明（T6）

> 对应 PRD：`docs/PRD/editor-table-feishu-parity.md` §3.2 F-17～F-21、§4.1.3 粘贴铺开规则、§4.1.4 合并/拆分文本规则、§4.2 边界、§4.3 数据规则、§6.2 AC-19～AC-27、AC-29、§9 默认口径
> 日期：2026-12-19　范围：合并/拆分、复制/剪切/删除/粘贴、禁止嵌套表格、键盘交互、F-21 回归保障。

## 1. 改动 / 新增文件清单

| 文件 | 改动 |
| --- | --- |
| `web/src/editor/tableCommands.ts`（新增） | 纯规划函数 + ProseMirror 单事务命令：`planMergedBlocks` / `planMergedParagraphTexts`（合并文本行优先拼接、跳过空段）、`planSplitTableCell`（拆分网格与列宽恢复计划）、`mergeSelectedTableCells`（自定义合并）、`splitSelectedTableCells`（自定义拆分，支持选中区域含多个合并格）、`clearSelectedTableCells`（Delete/Backspace/剪切清空内容、保留属性/合并/序号/选区、移除受影响行 `rowHeight`）、`appendTableRow`（末格 Tab 加行）、`TableInsertGuard`（`insertTable` 单元格内拒绝）、`canMergeTableCellSelection` / `canSplitTableCellSelection` / `tableCellContextForSelection` 等上下文辅助 |
| `web/src/editor/tableClipboard.ts`（新增） | 纯函数 + ProseMirror 粘贴应用：`parseClipboardTableHtml`（HTML 表格解析：colspan/rowspan、段落文本、知序来源判定、`data-bg-color`/`data-text-align`/`data-valign` 校验、外部内联样式不导入、嵌套表忽略）、`serializeTableRectTsv`（TSV，合并格展开占位）、`applyCellTablePaste`（按格铺开、行/列越界追加、序号列不参与、知序来源保留样式、外部来源仅文本/段落/合并）、`insertPlainTextIntoTableCell` / `plainTextToCellParagraphs`（纯文本/TSV 只入当前格） |
| `web/src/editor/tableKeyboard.ts`（新增） | 纯键盘路由：`keyboardTableLayout`、`editableKeyboardCells`（跳过序号列）、`planTableTabMove`（Tab/Shift+Tab 阅读顺序、末格回退为加行并定位新行首数据格）、`planTableArrowMove`（上下同列、左右阅读顺序、覆盖合并格定位）、`planTableModA`、`isImeCompositionEvent` |
| `web/src/editor/BlockEditor.vue` | 接入自定义合并/拆分命令（替换 Tiptap 默认 `mergeCells`/`splitCell`）；接入共享 TSV/HTML 复制负载、`data-zhixu-table` 标记；`handlePaste` 表格铺开与纯文本入格（保留图片粘贴优先）；DOM `copy`/`cut` 事件 + ⌘/Ctrl+C/X 快捷键 + Delete/Backspace 清空；`editorProps.handleKeyDown` 键盘处理（Tab/Shift+Tab、边界方向键、Esc、⌘/Ctrl+A、IME 守卫）；接入 `TableInsertGuard`；`+` 菜单按单元格上下文过滤表格项并在 `chooseInsertCommand` 兜底拒绝；`onInsertMenuEscape` 补 `stopPropagation` 保证 Esc 优先级 |
| `web/src/editor/commands.ts` | 表格命令在单元格内拒绝执行；新增 `commandsForTableCellContext`（单元格内隐藏表格项） |
| `web/src/editor/slashCommands.ts` | `/` 菜单项按选区是否在单元格内过滤表格项（菜单仍能打开，其余项正常）；正文段落仍保留表格项 |
| `web/src/editor/tableInteractions.ts` | `describeTableSelection` 的 `canMerge` 改为按“不同单元格数 ≥ 2”判定（单个已合并格即使占多个网格槽也不可再合并），其余规则不变 |
| `web/src/editor/tableCommands.test.ts`（新增） | F-17 合并/拆分（文本拼接、空段跳过、锚点类型/属性、列宽、整表合并、多合并格拆分、选区保持、1 步撤销/重做、守卫）、F-18 清空（文本/属性/合并/序号/行高回落/选区保持/撤销）、F-20 加行（列宽、表头行/列、序号列、撤销） |
| `web/src/editor/tableClipboard.test.ts`（新增） | HTML 解析（知序/外部来源、非法样式丢弃、实体/`<br>`/空行/缺格规范化、嵌套表忽略）、TSV 合并展开、粘贴铺开（落点、列/行越界扩行扩列、知序样式保留、外部样式不导入、合并结构、合并区域替换/拆分、序号列跳过与扩列、撤销）、纯文本/TSV 仅入当前格（AC-21、CellSelection 只动锚点格） |
| `web/src/editor/tableKeyboard.test.ts`（新增） | Tab/Shift+Tab（普通/合并格/序号列/末格加行定位）、方向键（上下同列/左右阅读顺序回绕/合并格/序号列跳过/边界返回 null）、Mod-A 计划、IME 判定、单元格内菜单过滤 |
| `web/src/editor/tableTestHelpers.ts`（新增） | 两个表格测试使用的 Node ProseMirror 测试 schema/构建器/选区与历史辅助（无 DOM） |
| `web/scripts/run-tests.mjs` | 默认测试列表加入 `tableCommands.test.ts`、`tableClipboard.test.ts`、`tableKeyboard.test.ts`（保留 T4/T5 既有测试） |
| `docs/reviews/editor-table-parity-impl-p1b.md`（新增） | 本说明 |

> 未修改：`web/src/transfer/*`、`HtmlSanitizer.java`、`schema.ts` 存储属性、`web/src/styles/editor.css`、画板代码、`docs/` 下既有文档、`package.json`；未新增 npm/后端依赖；未切换分支、未提交。

## 2. 关键实现说明

### 2.1 F-17 合并 / 拆分

- **合并守卫**：仅 `CellSelection`，且复用 `describeTableSelection(rows, rect, { serial }).canMerge`：矩形连续、≥2 个不同单元格、不含序号列（`rect.left === 0 && serial`），并要求 `map.cellsInRect(rect)` 至少 2 个锚点。单格/单个已合并格/跨序号列/非矩形均返回 false 且不改文档（工具栏按钮同时保持禁用）。
- **合并文本**：按 `map.cellsInRect(rect)` 行优先顺序收集每格块；`planMergedBlocks` 跳过完全空的 `paragraph`（`text.trim() === ''`），保留其他块（标题/列表等），不丢字、不加分隔符；全部为空时保留一个空段落。锚点格保留自身类型（`th` 仍为 `th`）与 `backgroundColor`/`textAlign`/`verticalAlign`/`stickyColumn` 等属性；`colwidth` 按当前表列宽解析后取 `rect.left..rect.right` 的列宽数组（无 `colwidth` 时为 `null`）。
- **合并事务**：一次性事务中按原始位置从后往前删除被覆盖格（行可变为空行，Tiptap `tableRow` 内容为 `(tableCell|tableHeader)*`），替换锚点内容并 `setNodeMarkup` 写入 `colspan=rect.right-rect.left`、`rowspan=rect.bottom-rect.top`，随后选区折叠到锚点 `CellSelection`。`TableMap.get` 可干净重建（测试断言 `map.problems === null`，含整表合并）。
- **拆分**：`planSplitTableCell` 生成 `rowspan × colspan` 的恢复计划；列宽优先级：合并格自身逐列 `colwidth` → 表中其他行解析出的列宽切片 → 合并格总宽均分 → 无记录不写 `colwidth`。`splitSelectedTableCells` 支持光标在合并格内与 `CellSelection`，并拆分选区相交的全部合并格（按文档位置从后往前处理，单一事务），新格与锚点同类型、继承样式属性、内容为空段落，锚点保留全部内容；`CellSelection` 拆后重建为原网格矩形选区。合并/拆分各为单独事务（1 步撤销），连续撤销依次回到合并态、合并前（单测与浏览器均验证）。
- 工具栏 `mergeTableSelection` / `splitTableSelection` 已改为调用上述命令。

### 2.2 F-18 复制 / 剪切 / 删除 / 粘贴

- **复制**：抽出 `buildTableSelectionPayload` 供工具栏、块菜单（整表）与 DOM 复制事件共用。`text/plain` 由 `serializeTableRectTsv` 生成：合并格展开为矩形（锚点文本、被覆盖槽为空），序号列按 `tableSerialPlan` 写入 `序号`/数字；`text/html` 由 `serializeForClipboard` 产出，并加 `data-zhixu-table="true"` 标记、保留 `colspan/rowspan` 与 `data-bg-color`/`data-text-align`/`data-valign`、补等价内联样式与序号列文本。
- **粘贴 HTML 表格到单元格**：`parseClipboardTableHtml` 解析首个表格（支持 `<tr>/<td>` 片段、`<br>`/块标签分段、HTML 实体、`colspan/rowspan`、缺失格补齐、空 `<tr></tr>` 保留用于 rowspan 高度、嵌套表忽略、span 上限 200）。来源判定：`data-zhixu-table="true"` 或表格含 `data-serial`/`data-sticky-header` 或任一单元格带合法 `data-*` 样式属性 → `zhixu`，否则 `external`；`zhixu` 仅保留经 `normalizeBgColor/normalizeTextAlign/normalizeValign` 校验的属性，`external` 仅保留文本/段落/`th`/合并结构，不导入任意 `style`。
  - 应用时以当前光标格或 `CellSelection` 锚点格为左上角；若表含序号列且锚点在序号列，铺开起点夹到第 0 数据列（实际网格第 1 列）。先按需向右扩列、向下扩行（新列沿用各行末格类型，新行沿用末行类型；末行全表头时新行使用正文格；表含 `colwidth` 时新行带上列宽），再对跨界合并格做横向/纵向拆分，最后**自下而上**替换目标行片段（避免带 rowspan 的粘贴矩阵在中间态导致 TableMap 错位），并重建覆盖粘贴区域的 `CellSelection`。全程单一事务，1 步撤销（含新增行列）。
  - 整表 HTML 粘贴到正文段落不在单元格上下文，返回 `false` 走 ProseMirror 默认块级粘贴。
- **纯文本 / TSV 粘贴**：单元格内且剪贴板无 `<table>` 时，纯文本/仅 meta 的 HTML（或 `CellSelection` 下任意无表 HTML）由 `insertPlainTextIntoTableCell` 处理：`\t` 转空格、`\n` 分段，仅进入当前格（空单元格替换为多段；`CellSelection` 仅替换锚点格并把光标移到末尾）；不改行列。富文本内联 HTML + 文本光标走默认粘贴以保留行内标记。粘贴事件先处理图片文件（沿用现有逻辑）。
- **剪切 / Delete / Backspace 清空**：`clearSelectedTableCells` 单事务把选中单元格内容替换为一个空段落，保留网格、合并跨度、样式属性、列宽、序号列与吸顶；跳过序号列单元格（`serial && cellRect.left === 0`）；把受影响行的 `rowHeight` 置空（行高回落，撤销恢复）；通过位置映射重建原区域的 `CellSelection`。绑定：
  - `editorProps.handleDOMEvents.copy/cut`：`CellSelection` 时同步写入共享 TSV/HTML 负载，`cut` 后清空（只读不剪切）；
  - `editorProps.handleKeyDown`：⌘/Ctrl+C 调用共享复制；⌘/Ctrl+X 复制成功后清空；Delete/Backspace（含 Mod 变体）清空；均仅 `CellSelection`，文本选区沿用默认；
  - 整表复制/剪切/删除继续走 T5 块菜单入口，共享同一负载。
- 注意：`Delete/Backspace` 在整表 `CellSelection` 时按 PRD F-18 清除内容并保留表格结构（覆盖了 Tiptap 默认“全选单元格按 Backspace 删除整表”的快捷键行为）；删整表仍可通过块菜单或删除最后一行/列。

### 2.3 F-19 禁止嵌套表格

- `blockCommands` 的表格命令在 `tableCellContextForSelection` 为真时直接返回不执行；`SlashCommands` 在单元格内仍打开 `/` 菜单，但 `items` 通过 `commandsForTableCellContext` 隐藏 `picker==='table'`/`icon==='table'` 项（其余项正常）；`BlockEditor` 的 `+` 菜单 `insertCommands` 改为按 `insertTarget.inTableCell` 计算，`chooseInsertCommand` 再次兜底拒绝表格项。
- 新增 `TableInsertGuard` 扩展（加在 `TableSerial` 之后）覆盖 Tiptap `insertTable` 命令：选区祖先含 `cell/header_cell` 时返回 `false` 且不改文档；正文位置保持原 Tiptap 行为（`createTable` + `replaceSelectionWith` + 光标定位）。
- 单元格内粘贴 HTML 表格由 `handlePaste` 转为 F-18 铺开，不生成 `td table`；解析失败时降级为纯文本入格或不插入，不落回默认块级粘贴。历史嵌套表格仍按原内容解析渲染（浏览器夹具验证渲染与再次 `insertTable` 被拒绝）。

### 2.4 F-20 键盘

- 统一在 `editorProps.handleKeyDown` 处理（早于 ProseMirror/Tiptap 表格 keymap 与 history keymap），委托 `tableKeyboard.ts` 的纯路由函数；所有状态变更均为单事务。
- **Tab / Shift+Tab**：用 `cellRect` 锚点坐标调用 `planTableTabMove`；阅读顺序跳过序号列；末格 Tab 调 `appendTableRow`（新行按末行类型/末行全表头转正文格、带列宽、序号列保持空），选区落在新行首个可编辑单元格（有序号列时为第 1 数据列）；首格 Shift+Tab 为 no-op 且阻止默认焦点移出；格内不插入制表符。
- **Enter**：不拦截，默认在当前单元格新建段落（浏览器验证不换格）。
- **方向键**：仅在 `TextSelection` 空选区且 `caretAtCellBoundary`（复刻 ProseMirror `atEndOfCell` + `view.endOfTextblock`）为真时处理；`planTableArrowMove` 实现 ←/→ 阅读顺序跨格（跨行回绕、跳过序号列）、↑/↓ 同行同列、合并格定位到覆盖该列的锚点；无相邻格时对非序列表返回 `false` 交默认处理（上下移出表格），序号表左右越界时显式移到表格前后且不落进序号格；文本行内非边界返回 `false` 不截断默认光标移动。
- **Esc**：已由 `TableToolbar`（色板/对齐/更多）与 `TableBlockMenu` 的 window capture 监听先行关闭并 `stopPropagation`；`onInsertMenuEscape` 补 `stopPropagation`；`/` 菜单 Esc 仍由 Suggestion 关闭并保留 `/` 文本（浏览器验证）。无浮层打开且为 `CellSelection` 时，本处理器清除选区并把光标放到锚点格文本起点。
- **⌘/Ctrl+A**：文本光标/文本选区内第一次 → 选中当前格 `CellSelection`；已是 `CellSelection` → `selectAll` 交回整页选择；整页选择不再被判定为“单格内”，后续回到默认整页选择。
- **IME 守卫**：处理器开头检查 `isComposingEvent`（`isComposing`、`keyCode===229`、`key==='Process'`）与 `view.composing`，命中直接返回 `false`，不触发任何自定义快捷键；浏览器夹具以 `compositionstart` + `isComposing`/`keyCode 229` 验证 Tab/Esc/Mod+A 均不触发。
- **撤销粒度**：每个自定义操作单事务；测试中以独立 history 分组验证合并/拆分 2 步撤销、清空/粘贴/剪切/加行各 1 步撤销、重做恢复。

### 2.5 F-21 回归保障

- 未改动序号 Decoration、行列吸顶、整表拖拽、边缘插入点、行高/列宽拖拽、只读渲染、OT/协作光标、IME 既有实现；`tableInteractions.ts` 仅调整 `canMerge` 的“不同单元格数”判定，其余选区分类/`applyCellAttribute`/`summarizeCellAttribute` 等未动，既有单测全部通过。
- 只读模式夹具快速验证：表格、序号装饰、`data-bg-color`/`data-text-align` 正常渲染，`.table-tools`/`.table-block-menu-trigger`/`.block-insert-trigger` 均不渲染。

## 3. 验收标准对应实现与证据

### 3.1 自动化命令（均在 `web/` 运行）

- `npm run test:board` → `ok 21 test file(s)`（含画板既有 15 文件、`articleHistory`、`tableModel`、`tableInteractions` 与新增 `tableCommands` / `tableClipboard` / `tableKeyboard`），退出码 0。
- `npm run typecheck` → `vue-tsc --noEmit` 通过（退出码 0）。
- `npm run build` → `✓ built in 1.53s`（无新增依赖）。
- 新增单测覆盖点：
  - `tableCommands.test.ts`：AC-19 段落顺序 `["A","B","B2"]`、跳过空段（含纯空白段）、锚点 `th`/样式保留、单格/单个已合并格/跨序号列守卫（非矩形由 `describeTableSelection` 既有 `tableInteractions.test.ts` 用例覆盖）、整表合并与拆分、合并/拆分列宽恢复、选区拆多个合并格及拆后选区矩形、TableMap 重建无问题、两次撤销回合并前与重做；清空 2×2 保留属性/合并/序号/选区、行高回落与撤销恢复；加行（列宽、表头行/列、序号列、光标定位、1 步撤销）。
  - `tableClipboard.test.ts`：知序/外部 HTML 解析与属性校验、外部内联样式/`<strong>`/script 不导入、合并结构/空 `<tr>`/缺格/嵌套表/实体/`<br>`；TSV 合并展开与序号标签；粘贴落点/扩行/扩列/序号列跳过/外部样式忽略/合并结构保留/覆盖已有合并格与单个合并格拆分/撤销；纯文本 TSV 仅入当前格（AC-21）、已有文本插入、CellSelection 只改锚点格、序号格拒绝、1 步撤销。
  - `tableKeyboard.test.ts`：Tab/Shift+Tab 普通/合并格/序号列/末格加行与首数据列定位；方向键上下同列、左右按阅读顺序跨行回绕、合并格锚点定位、序号列跳过、边界返回 null；Mod-A 计划、IME 判定；`+`/`/` 菜单单元格过滤（`commandsForTableCellContext`）。

### 3.2 浏览器实测（临时 Vite + headless Chrome 夹具，验证后已删除，不提交）

方式：临时 Vue 入口挂载真实 `BlockEditor`（`editable=true`，含 1280×720 视口）与只读实例，直接驱动 Tiptap `Editor` 状态与合成 DOM 事件（`ClipboardEvent` copy/cut/paste、`KeyboardEvent`、`MouseEvent`、`CompositionEvent`、`Document.execCommand('insertText')`），断言 DOM 与 ProseMirror `TableMap`/选区/历史；另建独立 Tiptap `Editor`（`schemaExtensions + TableInsertGuard`）验证命令层拒绝。

| 功能 / AC | 浏览器断言结果（最后运行：124 项断言 0 失败） |
| --- | --- |
| **F-17 / AC-19** | 3×3 表（(0,0)="A"、(0,1)="B\nB2"）拖选 2×2 点主栏合并：锚点 DOM `colspan=2 rowspan=2`、段落 `["A","B","B2"]`、TableMap 3×3 且 `problems=null`、选区折叠到锚点、拆分按钮启用；点拆分恢复 3×3、(0,0) 仍含 `["A","B","B2"]`、其余拆出格空、锚点跨度 1×1；连续撤销先回合并态再回合并前；单格选区合并按钮禁用。 |
| **F-18 / AC-20** | 6×5 表复制 2×2：DOM copy 事件写入 TSV `"A1\tB1\nA2\tB2"`，HTML 含 `data-zhixu-table="true"`、`data-bg-color`/`data-text-align`/`data-valign` 及内联样式；光标 (4,3) 粘贴按格覆盖且知序背景/对齐/垂直对齐保留、其余格不变、1 步撤销恢复；2×4 表在 (1,3) 粘贴外部 2×2 → 扩为 3×5、外部内联背景/对齐未导入、1 步撤销恢复 2×4；1×3 表粘贴 4 行 → 4×3、1 步撤销回 1 行；序号列整表复制 TSV `"序号\t名称\n1\t一\n2\t二"` 且 HTML 首列含 `序号/1/2`、存储格仍为空；2×2 合并格复制 TSV `"M\t\n\t"`、HTML 保留 `colspan="2" rowspan="2"`。 |
| **F-18 / AC-21** | 空单元格粘贴纯文本 `"P1\tP2\nQ1\tQ2"` → 格内两段 `["P1 P2","Q1 Q2"]`，表格仍 3×3、邻格不变、1 步撤销恢复为空。 |
| **F-18 / AC-22** | 2×2 选区 Delete：4 格清空、文本/属性/选区（仍为原 2×2 `CellSelection`）保留、两行 `rowHeight` 置空、1 步撤销恢复文本与行高 120/96；Backspace 清空另测通过；DOM cut 事件/⌘X 快捷键（剪贴板桩）：剪贴板内容同复制、选中格清空、选区保留、1 步撤销恢复。 |
| **F-19 / AC-23** | 单元格内 `+` 菜单项不含「表格」且含「正文」；单元格内 `/` 菜单无「表格」；正文段落 `/` 菜单含「表格」且 Esc 关闭菜单保留 `/`；单元格内粘贴 `<table>` HTML 按格铺开且 DOM 无 `td table`；正文 `insertTable` 命令成功创建表格、单元格内命令返回 `false` 且表格数量不变；历史嵌套表正常渲染且再次 `insertTable` 被拒绝且无新增嵌套。 |
| **F-20 / AC-24** | Tab 右移且格内无 `\t`；Shift+Tab 左移；末格 Tab 加一行并聚焦新行首格、1 步撤销删行、重做恢复；序号列表格 Tab/Shift+Tab 跳过序号列，末格 Tab 新行聚焦第一数据列、新行序号格为空、撤销回 2 行；Enter 同格新增段落不换格；空单元格边界 ← 到上一格、↓/↑ 同列移动、行首 ← 回绕到上一行末格、行尾 → 回绕到下一行首格、→ 在格尾进入右格；文本行内非边界方向键不跨格；Esc 先关闭背景色色板（`CellSelection` 保留），再按 Esc 清除 `CellSelection` 回到锚点格文本光标；⌘A 第一次选中当前格 `CellSelection`（选区矩形为 1×1 格），第二次变为整页选择，第三次不回到格选区；`compositionstart` + `isComposing` Tab 不移动/不加行，`isComposing` ⌘A 不选格，`keyCode 229` Esc 不清格选区。 |
| **F-21 / AC-25～27 冒烟** | 只读实例渲染表格、`.table-serial-cell`、`data-bg-color`/`data-text-align`，不渲染 `.table-tools`/块菜单触发/插入触发；现有 21 个测试文件全部通过。 |

补充验证：在上述夹具删除后，针对最后一次修改（`isolateHorizontalPaste` 插入位置补 `+ tableStart`，修复向已有合并格部分粘贴时的网格错位）运行了一个最小临时浏览器夹具（已删除）：3×3 表左上 2×2 合并格中粘贴 1×1 → 锚点变单格 `P`、拆出的 3 格为空、其余格 `X/Y/A/B/C` 保留、TableMap 3×3 且 `problems=null`，5 项断言全部通过。

### 3.3 未在本次浏览器夹具中覆盖 / 留给 QA

- 真实中文输入法组合输入与中文标点修复：夹具以 `CompositionEvent`/`isComposing`/`keyCode 229` 验证了自定义快捷键守卫，未做真实输入法候选与标点输入；需 QA 在真实 Chrome + 中文 IME 下复测 AC-24 的「中文输入法输入『测试』及中文标点」。
- 真实系统剪贴板权限链路：DOM copy/cut/paste 使用合成 `ClipboardEvent` + `DataTransfer`；⌘X 使用 `navigator.clipboard` 桩；真实 `navigator.clipboard.read/write` 与系统粘贴（含 Excel/Word 外部富文本）建议 QA 手工复测（AC-20/21/22）。
- 整表拖拽移动、行/列吸顶滚动补偿、边缘插入点点击、行高拖拽、列宽拖拽、协作 OT 双端同步：本次未改动其事件/样式实现，依赖既有单测与 T5/T4 验证；未在本次夹具中逐项重跑，按任务要求留给 QA 回归（AC-25/AC-26）。
- 只读模式仅做了渲染/控件隐藏冒烟，未重跑完整只读交互矩阵。
- 外部来源 `th` 目前按结构保留为表头单元格（`tableHeader`），外部 HTML 的 `colwidth` 不导入；如产品口径要求外部 `<th>` 降级为普通单元格可在后续调整。
- 合并/拆分与粘贴针对历史遗留嵌套表内部单元格未额外拦截（仅保证不再插入新嵌套表格、顶层行为正常）。

## 4. 已知风险与实现取舍

1. **粘贴实现自包含**：为避免 `prosemirror-tables` 公开的 `__insertCells` 在“带 rowspan 的粘贴矩阵覆盖多行”和“粘贴进已有合并格”时出现中间态网格错位（且其 `isolateHorizontal` 插入位置缺少表起始偏移），在 `tableClipboard.ts` 中实现了拷贝并修正的扩行扩列、隔离与**自下而上**行替换逻辑；由 `tableClipboard.test.ts` 的状态测试覆盖。
2. **粘贴内容不支持内部格式**：HTML 解析为纯函数以支持 Node 单测，保留段落文本与合并结构，不解析行内 `strong/em` 等标记；带富文本 HTML 的文本光标粘贴仍走 ProseMirror 默认解析。
3. **外部来源判定**：`data-zhixu-table` 标记 + `data-*` 表格样式属性/`data-serial`/`data-sticky-header` 作为知序来源信号；外部 HTML 若自带同名合法 `data-*` 属性会被当作知序来源（仍会经过白名单值校验，不导入 `style`）。
4. **全选 Delete/Backspace 语义**：按 PRD F-18 改为清空内容保留表格，覆盖 Tiptap 全选单元格 Backspace 删除整表的默认快捷键；整表删除仍可从块菜单或删除行列到 0。
5. **剪贴板失败回退**：⌘X 复制失败时不清空（避免丢数据）；不支持的浏览器环境回退 `writeText` 仅纯文本，与原 T5 行为一致。
6. **测试辅助文件**：`tableTestHelpers.ts` 是无 DOM 的 Node 测试 schema/辅助，仅被 3 个 `.test.ts` 引用，不进入应用入口构建。
