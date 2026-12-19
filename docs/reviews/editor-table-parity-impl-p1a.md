# 正文表格 P1 交互核心（一）实现说明（T5）

> 对应 PRD：`docs/PRD/editor-table-feishu-parity.md` §0 / §3.2 F-10～F-16、F-22 / §4.1.1、§4.1.2 / §6.2 AC-10～AC-18、AC-25、AC-28、§9 默认口径
> 日期：2026-12-19　范围：统一选区感知浮动工具栏、16 色背景色板、水平/垂直对齐、左上角块菜单与标题行/列、均分列宽、行列选择和区域选择、工具栏可达性与图标统一（并处理页头菜单层级避让）。
> 未做（留给 T6）：F-17 合并/拆分文本规则、F-18 粘贴铺开/剪切/Delete 清空、F-19 嵌套拦截、F-20 键盘 Tab/Esc/⌘A/方向键。

## 1. 改动 / 新增文件清单

| 文件 | 改动 |
| --- | --- |
| `web/src/editor/tableInteractions.ts`（新增） | 纯交互规则：均分列宽 `equalizeColumnWidths` / `colwidthForCell`、色板名称与 2×8 行 `FEISHU_CELL_BG_COLOR_NAMES` / `FEISHU_CELL_BG_ROWS`、块菜单状态 `tableBlockMenuState`、标题行/列切换计划 `planTitleRowToggle` / `planTitleColumnToggle` / `planTableHeaderCells` / `effectiveStickyFlags`、选区分类 `describeTableSelection`、属性一致摘要 `summarizeCellAttribute`、Tiptap 节点行提取 `rowsForTableMenu`、工具栏 view-model 类型 |
| `web/src/editor/tableInteractions.test.ts`（新增） | 上述纯逻辑单测（均分列宽含序号列/单列/合并格/取整；标题行/列状态与开关计划、序号列跳过、旧 `data-sticky-header` 迁移；选区模式/合并可用性/拆分可用性；属性摘要；色板 16 色） |
| `web/scripts/run-tests.mjs` | 默认测试列表加入 `src/editor/tableInteractions.test.ts`（保留 T4 的 `tableModel.test.ts`） |
| `web/src/editor/TableToolIcon.vue`（新增） | 表格工具栏/块菜单统一内联 SVG 图标（合并/拆分/画刷/对齐/复制/更多/删除行/删除列/表格/箭头/勾选），无 emoji |
| `web/src/editor/TableToolbar.vue`（新增） | 统一选区感知工具栏主栏 + 背景色浮层（2×8 16 色 + 恢复默认）+ 对齐子菜单（水平 3 + 垂直 3）+ 「更多」菜单（全部既有入口、文本选区链接/评论）；`aria-label`/`title`/`aria-pressed`/`aria-expanded`，Esc/点空白关闭，离开表格时重置浮层 |
| `web/src/editor/TableBlockMenu.vue`（新增） | 表格左上角块菜单面板：标题行/标题列开关（`role=menuitemcheckbox` + `aria-checked` + `aria-pressed` 与 switch）、均分列宽、复制、剪切、删除、拖动提示；方向键/Esc/Tab 聚焦 |
| `web/src/editor/BlockEditor.vue` | 接入上述组件与纯函数；隐藏表格内通用 `.bubble-menu`；工具栏显示矩阵与选区定位；自定义单事务 `applyCellAttribute`；标题行/列单事务切换；均分列宽；块菜单锚点/600ms 悬停/单击/Esc/外点关闭；列条拖选多列；Shift+点击矩形扩选与 ⌘+点击仅移动光标；整表复制/剪切/删除；只读隐藏选择条/菜单/浮层；表格控件层级降到页头之下的说明见 §4 |
| `web/src/styles/editor.css` | 新工具栏/浮层/对齐/更多菜单/块菜单触发与面板样式；主栏单行不折行；颜色板/开关样式；`z-index` 调整（见 §4）；只读隐藏 `.selectedCell` 遮罩；移除旧 emoji 按钮样式 |
| `docs/reviews/editor-table-parity-impl-p1a.md`（新增） | 本说明 |

> 未修改：`web/src/transfer/*`、`HtmlSanitizer.java`、`schema.ts` 存储属性、画板代码、`docs/` 下既有文档、`package.json`；未新增 npm/后端依赖；未切换分支、未提交。

## 2. 关键实现说明

### 2.1 统一选区感知工具栏（F-10）

- 表格内只渲染一条 `BubbleMenu`（`class="table-tools"`、`role="toolbar"`、`aria-label="表格工具栏"`、`update-delay=0`）；`should-show` 为 `ed.isActive('table') || selectionInTable(state)`，覆盖空选区、文本选区和 `CellSelection`（含行/列整选）。
- 两条通用 `.bubble-menu`（编辑态、只读态）的 `should-show` 改为 `textBubbleVisible`：增加 `!ed.isActive('table') && !selectionInTable(state)`，并设 `update-delay=0`，避免从表格外文本选区切进表格时两条工具栏短暂重叠。表格外行为保持原有通用文字气泡（浏览器实测：表格外表格工具栏 0、通用气泡 1）。
- 主栏分组与内容由 `describeTableSelection` 计算出的 `mode` 驱动：
  - 区域/行/列选区（`mode !== 'text'`）：合并/拆分（合并按 `canMerge` 禁用：单格、跨序号列、非矩形；拆分按 `canSplit` 禁用：选中区域无合并格）、背景色、对齐、B/S/I/U/代码、复制、行/列选中追加「删除行」/「删除列」、更多；
  - 文本态（`mode === 'text'`，含空选区光标）：背景色、对齐、B/S/I/U/代码、文本选区时链接/评论、复制、更多。
  - B/S/I/U/代码调用现有 `toggleBold/Italic/Underline/Strike/Code`；链接调用现有 `setLink`；评论调用现有 `commentSelection`。
- 工具栏位置在 `tableVirtualElement` 中计算：`CellSelection` 取所有选中单元格 DOM 并集矩形，锚定选区上方 8px（不足时 floating-ui `flip` 到下方、`shift` 钳制视口内）；文本态/空选区取表格外层 frame（`.tableWrapper`）矩形并向上扩展 22px，使工具栏落在表格上方约 30px（避开首行与边缘插入点带），翻转时落到整表下方。主栏 `flex-wrap: nowrap`，始终单行。
- 自定义 `applyCellAttribute(name, value)` 一次事务写全部目标格：`CellSelection` 逐格、文本选区/光标作用于所在格；逐格跳过未变化项，兼容混合选区（避免 `setCellAttribute` 在锚点格同值时不处理其余格），每次操作 1 步撤销。

### 2.2 背景色与对齐（F-11 / F-12）

- 色板直接引用 `tableModel.ts` 的 `FEISHU_CELL_BG_COLORS`（2×8 共 16 色，含 rgba 原值），名称常量与之等长（单测断言）；旧 3 色仍由 schema/CSS/校验兼容，但不额外占色板格子。
- 浮层为 16 个色块 + 「恢复默认」；当前选中格属性一致时高亮（`aria-pressed="true"`），混合状态不高亮；默认（未设置）时「恢复默认」高亮。
- 选择色块写 `backgroundColor`（`data-bg-color`），恢复默认写 `null`（移除属性）；应用后保持色板/对齐浮层打开便于连续操作，点空白/Esc 关闭；选区变化到表格外自动关闭。
- 对齐子菜单 6 项：左对齐/居中对齐/右对齐写 `textAlign`（`data-text-align`），顶部对齐/垂直居中/底部对齐写 `verticalAlign`（`data-valign`）；一致时对应项高亮；每项一次事务 1 步撤销。

### 2.3 表格左上角块菜单与标题行/标题列（F-13 / F-14）

- 编辑态且选区在表格内（含选中文字）时渲染 `.table-block-menu-trigger`（左上角、拖拽手柄左侧，与拖拽手柄不重叠）；悬停 600ms 打开、单击切换打开、Esc/点击空白关闭；点击触发按钮不启动拖拽；只读态不渲染。
- 菜单项：标题行（开关）、标题列（开关）、均分列宽、复制（整表）、剪切（整表）、删除（整表）、拖动移动提示。复制写剪贴板并提示「已复制整张表格」/失败提示；剪切复制成功后删除整表（1 步撤销）；删除整表 1 步撤销；均分列宽 1 列数据列时禁用。
- 标题行状态 = 首行全部 `th` **且** 首行吸顶（`stickyRow` 或旧 `stickyHeader=row|both`）；标题列状态 = 首列（`serial` 时跳过序号列）全部 `th`，不涉及吸顶。
- 切换采用单事务：`planTitleRowToggle` 给出头行/头列/吸顶行/吸顶列/是否清理旧 `stickyHeader`，事务同时改首行 `th/td`、`stickyRow`、`stickyColumn` 并把旧 `data-sticky-header` 迁移重置；`planTitleColumnToggle` 只改首列 `th/td`，不动吸顶。既有工具条独立入口「表头行」「表头列」「行吸顶」「列吸顶」「取消吸顶」保留，语义独立。

### 2.4 均分列宽（F-15）

- `equalizeColumnWidths(rows, { serial })`：数据列（非序号列）现有宽度之和均分，余数从左侧数据列开始 +1；序号列保持原宽（无 `colwidth` 时为 48px）；仅有 0/1 个数据列返回 `null` 不改文档。
- 写回时按每个格子的起始列与 `colspan` 写入 `colwidth` 数组（跨列合并格写每列宽度），单事务覆盖所有行/单元格（1 步撤销）。Tiptap 渲染的 `colgroup`/表格宽度随首行 `colwidth` 更新，整表总宽不变。

### 2.5 行列选择与区域选择（F-16）

- 选择条沿用现有悬停轨道（行条/列条 + 高亮带）；改为 `pointerdown` 处理行列选择，避免与 `click` 冲突。
- 行条单击：按指针 y 取最近行，选整行 `CellSelection`；列条按下：选中整列并注册 window `pointermove/pointerup`，沿列条拖动时按当前 x 取底部行对应列，与锚点列构成矩形整列选区（拖动 3 列即 3 整列）。列条拖选期间保持表格控件不被隐藏。
- 单元格拖拽沿用既有 CellSelection 逻辑并保留 `selectedCell` 蓝色遮罩；Shift+点击：记录首次普通点击格为锚点（失配时回退到当前选区所在格），创建以锚点到被点格的矩形 `CellSelection`；⌘/Ctrl+点击：不扩选，将光标折叠到被点格内（并更新锚点）。
- 行/列选中时主栏显示「删除行」/「删除列」，复用既有 `deleteTableRowKeepingPosition` / `deleteTableColumnKeepingPosition`；删到整表仅剩一行/一列再删时与现有行为一致（删除整表）；「更多」中始终保留删除行/删除列入口。
- 只读态：表格工具栏、块菜单触发/面板、选择条容器不渲染；`.selectedCell` 遮罩在 `contenteditable=false` 下隐藏；只读单元格不触发 Shift/⌘ 表格选区处理。

### 2.6 可达性与图标（F-22）

- 工具栏主栏与菜单全部使用内联 SVG（`TableToolIcon` + 现有 `AppIcon` 的 link/comment），无 emoji 字符（原 `＋行/＋列/－行/－列`、`⬜ ⬅ ⏺ ➡` 已移除）；对齐菜单图标用 CSS 绘制。
- 主栏按钮均有 `aria-label` 与 `title`；开关类（B/S/I/U/代码、链接、对齐项、色块、恢复默认、表头行/列、序号、行/列吸顶、标题行/列）有 `aria-pressed`；弹出触发器有 `aria-haspopup` 与 `aria-expanded`；工具条根 `role="toolbar"`，更多菜单 `role="menu"`，块菜单 `role="menu"`。
- 主栏单行不折行（`flex-wrap: nowrap`），溢出/次要入口全部收进「更多」：
  - 添加行（在上方插入行 → `addRowBefore`）、添加列（在右侧插入列 → `addColumnAfter`）、删除行、删除列、表头行、表头列、序号、行吸顶、列吸顶、取消吸顶、均分列宽、删除表格；文本选区时额外「链接」「评论」（主栏文本选区也提供链接/评论图标）。
- 浮层/菜单按钮为原生 `button`，可 Tab 聚焦；Esc 由组件/全局捕获监听关闭并阻止冒泡；点击外部关闭。

## 3. 验收标准对应实现与证据

### 3.1 自动化命令（均在 `web/` 运行，清理临时夹具后执行）

- `npm run typecheck` → 通过（退出码 0）。
- `npm run test:board` → `ok 18 test file(s)`，含 `tableModel`、`tableInteractions` 与既有画板测试。
- `npm run build` → `✓ built in 1.29s`（无新增依赖）。
- 纯函数单测（`tableInteractions.test.ts`）覆盖：
  - 均分列宽：`[150,100,100,100,100]→[110×5]`；序号列 48 不变 + 5 数据列 100；序号列 + 2 数据列 200/100→[48,150,150]；单数据列/仅序号列返回 `null`；无 `colwidth` 回退 120（序号列 48）；合并格 `colwidth` 按跨列取；余数保持总宽；`colwidthForCell` 越界/非正值。
  - 块菜单状态：标题行=首行 th+首行吸顶；仅表头行或仅吸顶行不算标题行；旧 `sticky-header=row/both`；标题列跳过序号列、合并首列按锚点覆盖行、缺口行判否；`planTitleRowToggle` 开=头行+吸顶行 0、关=清两者并保留列头/列吸顶、迁移旧 `both`；`planTitleColumnToggle` 不动吸顶；`planTableHeaderCells` 跳过序号列。
  - 选区分类：文本/单格/2×2/行/列/整表/3 列拖选/跨序号列禁止合并/选中合并格可拆分/切割合并格不可合并。
  - 属性摘要：一致值、一致 `null`、混合、空列表。
  - 色板：16 色名称/2×8 行与 `FEISHU_CELL_BG_COLORS` 对齐。

### 3.2 浏览器行为核对（临时 Vite + headless Chrome 夹具，已删除，不提交）

夹具以独立 Vue 应用挂载真实 `BlockEditor`（`editable=true`，5×5 表格列宽 `[150,100,100,100,100]`，另挂只读实例），Chrome 159 headless `--window-size=1280,720`（实际 inner viewport 1280×633），通过合成鼠标/指针/键盘/选区事件与 DOM 断言执行；全部断言 `errors: []`。临时文件（`web/src/__tableInteractionCheck.ts`、`web/__table_interaction_check.html`、`web/scripts/.tmp-table-interaction-check.mjs`、结果 JSON）验证后已删除。

| AC / 功能 | 观测结果（实测） |
| --- | --- |
| **AC-10** | ① 光标在格内：`.table-tools` 可见 1 条、`.bubble-menu` 0 条，主栏按钮：单元格背景色/对齐方式/B/I/U/S/代码/复制/更多；② 单元格内选中文字（DOM Range + selectionchange）：表格工具栏仍可见 1、通用气泡 0，主栏出现链接/评论，加粗作用于选中文本（`<strong>C2</strong>`，`aria-pressed=true`，撤销后移除），评论触发 `commentSelection`（1 次）；③ 拖选 2×2：选中 4 格、工具栏 1 条；工具栏 bottom=57.375 < 选区 top=65.375，不遮挡选区；④ 单击列选择条：选中 5 格且工具栏仍显示（含「删除列」）；⑤ 表格外选中段落文字：表格工具栏 0、通用 `.bubble-menu` 1。文本态/光标态应用背景色到光标所在格（`#d9f5d6`，1 步撤销移除）。 |
| **AC-11 / F-22** | 工具条 `role="toolbar"`；1280 宽度下主栏高 38px、宽 377px、单行；按钮缺失 aria-label/title 0，emoji 按钮 0，切换/弹出按钮缺 aria 状态 0；主栏 bottom 57.375 < 表格 top 64.875（不遮挡首行）；「更多」菜单含：添加行、添加列、删除行、删除列、表头行、表头列、序号、行吸顶、列吸顶、取消吸顶、均分列宽、删除表格（文本选区时另有链接、评论）。 |
| **AC-12 / F-11** | 色板 16 个色块，按 2 行×8 列呈现且色值与 `FEISHU_CELL_BG_COLORS` 顺序一致，含「恢复默认」；选浅红后 4 格均 `data-bg-color="#fde2e2"`、计算背景 `rgb(253, 226, 226)`、色块 `aria-pressed=true`；一次 ⌘Z 4 格属性全部清除；再次应用后「恢复默认」移除 4 格属性且重置按钮 `aria-pressed=true`，一次 ⌘Z 恢复 4 格浅红。 |
| **AC-13 / F-12** | 对齐菜单 6 项文字/aria-label 正确；选「居中对齐」4 格 `data-text-align="center"`、计算 `text-align:center`、该项高亮；选「垂直居中」4 格 `data-valign="middle"`、计算 `vertical-align:middle`、高亮；撤销垂直对齐只清 `data-valign`（4 格）保留水平对齐，再撤销清 `data-text-align`。 |
| **AC-14 / F-13** | 光标在格内时左上角触发按钮存在（`title="表格菜单"`、`aria-expanded`），与拖拽手柄矩形不重叠且拖拽手柄同时存在；单击打开，菜单按钮：标题行、标题列、均分列宽、复制、剪切、删除（标题行/列 `aria-pressed=false`）；文本选区时触发按钮同样存在并可打开/关闭菜单；光标移到表格外段落：触发按钮消失；悬停 250ms 未打开、约 700ms 打开；Esc（焦点在菜单内/外）关闭；点击空白关闭；复制整表写入剪贴板且含 `A1`、菜单关闭；剪切整表后表格移除、剪贴板写入，⌘Z 恢复；删除整表后移除、⌘Z 恢复。 |
| **AC-15 / F-14** | 开标题行：首行 5 格 `<th>`、`tr[data-sticky-row="true"]`、计算 `position: sticky`、菜单开关 `aria-pressed=true`；一次 ⌘Z 同时还原为 `<td>` 且无 `data-sticky-row`；再开再关回到 `<td>`/无吸顶；开标题列：首列 5 格 `<th>`、无任何 `data-sticky-row`/`data-sticky-column`、计算背景 `rgb(245, 246, 247)`、开关 `aria-pressed=true`，一次撤销还原；开启序号列（`data-serial=true`、首列序号格）后再开标题列：第 0 列仍为 `<td>`，第 1 列 5 格全 `<th>`，首行仅第 1 列为 `<th>`；既有独立「表头行」只切首行 `<th>` 不加吸顶；「表头列」只切首列 `<th>`；「行吸顶」「列吸顶」只切吸顶不加 `<th>`；「取消吸顶」清空吸顶。 |
| **AC-16 / F-15** | 初始 `colgroup` `[150,100,100,100,100]px`、首行 `colwidth` `[150,100,100,100,100]`；点「均分列宽」：`colgroup` 全 `110px`、首行/末行所有单元格 `colwidth="110"`、表格宽 `550px`、首行各格实测宽 `[110×5]`；一次 ⌘Z 恢复 `[150,100,100,100,100]px` 与各格 `colwidth`。1 列数据列不变与带序号列等分由纯函数单测覆盖。 |
| **AC-17 / F-16** | 悬停列条高亮宽 100（等于列宽）、轨道带覆盖整列；悬停行条高亮高 48（等于行高）；单击列条选中 5 格；沿列条从 col0 拖到 col2 选中 15 格（3 整列）、工具栏出现「删除列」；单击行条选中 5 格、出现「删除行」；先点 (2,1) 再 Shift+点 (4,2) 得到 rows 2–4 × cols 1–2 共 6 格矩形；先点 (0,4) 后 ⌘+点击结果为 0 格选中、光标落在被点格。 |
| **AC-18 / F-16** | 行选中点「删除行」5→4 行，一次 ⌘Z 恢复 5 行与第 2 行内容 `["B1","B2","B3","B4","B5"]`；列选中点「删除列」5→4 列，一次 ⌘Z 恢复 5 列与首行内容；删到仅剩 1 行再删/仅剩 1 列再删：表格移除（`tables=0`），一次 ⌘Z 恢复表格节点；只读实例：触发按钮 0、选择条容器 0、表格工具栏 0、气泡 0，点击单元格无选中遮罩/工具栏。 |
| **AC-25 / AC-28** | 「更多」入口逐项可达并实测：添加行 5→6 行（撤销回 5）、添加列 5→6 列（撤销回 5）、删除行/列、表头行/表头列/序号/行吸顶/列吸顶/取消吸顶、均分列宽、删除表格（移除且撤销恢复）、链接/评论（文本选区）；主栏复制 2×2/整表写入 TSV/HTML 且按钮显示「已复制」（剪贴板用测试桩验证写入内容含 `A1`）；块菜单复制/剪切/删除与撤销正常。序号列开启：`data-serial="true"`、首列 `.table-serial-cell`、列数 +1。 |

### 3.3 未在本次浏览器夹具中覆盖的项目（留给 QA / 回归）

- 整表拖拽移动、边缘插入点点击、行高拖拽、协作 OT 对端、历史版本/只读渲染的属性持久化（P0 已有 `table-export-check.mjs`，T4 复核）；本次仅改其容器 `v-if`/层级/指针处理，未改其事件逻辑，画板与既有单测全部通过。
- 合并/拆分的文本内容规则：本次主栏按钮已接线并通过 `canMerge/canSplit` 禁用约束，但实际命令仍是 Tiptap 默认 `mergeCells/splitCell`；F-17 要求「合并按行优先拼接、拆分文本留锚点格」由 T6 实现。
- 真实系统剪贴板权限路径（夹具用测试桩验证了写入负载与撤销/删除顺序）；真实键盘 ⌘C/⌘V 由 T6 的 F-18 一起验证。

## 4. 页头菜单层级避让（PMO 补充事项）

问题：表格在页面顶部附近时，旧 `.table-tools` 的 `z-index: 63` 高于 `.page-header`（`z-index: 20`）及其下拉菜单，浮层会拦截页头「更多」下拉菜单项（如导出 PDF/Word）的点击。

处理：由于 `.page-header` 建立了 `z-index: 20` 的层叠上下文，表格相关浮动控件整体降到页头之下、编辑器内容之上：

- `.table-tools` 18（内部浮层 19）、`.table-block-menu-trigger` 17、`.table-block-menu` 18；
- 表格轨道/插入点/拖拽手柄：`.table-insert-shadow-clip` 14、`.table-insert-guide` 15、`.table-insert-dot` 16、`.block-drag-handle` 16；
- 工具条仍高于边缘插入点/轨道（18 > 16 > 14），不与既有交互冲突。

验证：浏览器夹具在工具栏位置叠加模拟 `.page-header`（`z-index:20`）+ 菜单按钮，`getComputedStyle(...).zIndex` 工具条为 `18` < 页头 `20`，`document.elementFromPoint` 命中页头菜单按钮（`hitIsHeaderItem=true`）。通用 `.bubble-menu`（z-index 1200）未在本次改动范围内，仍保持原层级。

## 5. 留给 T6 的具体项

- **F-17 合并/拆分文本规则**：合并时按行优先拼接各格段落（跳过全空段）、拆分后文本全部留锚点格/新格为空、合并/拆分各 1 步撤销；保留本次 `canMerge/canSplit` 禁用矩阵与序号列禁止合并且替换默认命令。
- **F-18 复制/剪切/删除/粘贴**：区域复制 TSV/HTML、粘贴 HTML 按格铺开含扩行扩列、纯文本 TSV 只进当前格、区域剪切、Delete/Backspace 清空选区并保留结构/属性/选区、各 1 步撤销；本次已提供可用的整表复制/剪切/删除入口与文字反馈，T6 可在此之上扩展。
- **F-19 嵌套表格拦截**：单元格内 `/` 与 `+` 菜单隐藏表格项，`insertTable` 命令拒绝与粘贴 `table` 的铺开处理。
- **F-20 键盘**：Tab/Shift+Tab（末格 Tab 加行）、Enter 同格新段、方向键跨格、Esc 先关菜单再清除格选区回到锚点格光标、单元格内 ⌘A 两次行为；本次已实现工具栏/块菜单的 Esc 关闭与焦点回编辑器。

## 6. 已知风险与实现取舍

1. **块菜单触发条件**：按 AC-14「光标在表格外不出现」，触发按钮仅在选区/光标位于表格内时渲染；仅鼠标悬停表格但光标在表格外时不显示（与飞书悬停整表显示图标的细节略有差异）。如产品希望悬停也显示，可在不违反「表格外不出现菜单」的前提下调整。
2. **连续快速删除的撤销分组**：单次删除行/列各自 1 步撤销已验证（5→4→撤销→5）；自动化以约 200ms 间隔连续删除至最后一行/列时，ProseMirror history 会把相邻操作合并，因此一次撤销恢复的是删除前的整表状态（仍能完整恢复）。真实用户节奏下与既有删除行为一致，建议 QA 手动验证逐次删除的步进撤销。
3. **层级**：表格控件层级现低于页头（20）；若后续新增的表格浮层（如 T6 右键/粘贴提示）需要浮于页头之上，需另行确认；页头下拉菜单内任何层级都在页头 20 之上。
4. **F-17 未完成前**：主栏合并/拆分使用 Tiptap 默认命令；合并非空单元格时的文本拼接与拆分文本分布可能暂不满足 AC-19（由 T6 修复），但按钮禁用守卫（单格/跨序号列/非矩形不可合并；无合并格不可拆分）已生效。
5. **极窄视口**：主栏 `max-width: calc(100vw - 16px)` 且不折行；1280×720 实测单行 377px 宽，更窄视口未做折叠/横向滚动适配（PRD 仅要求 1280×720）。
6. **剪贴板 API**：真实浏览器 `navigator.clipboard.write` 需要安全上下文/用户手势；既有复制路径未改，新增的块菜单复制/剪切在写入失败时不删除表格并提示「复制失败」。

---

## 7. 修复记录：BUG-AC15-01（行吸顶页面滚动补偿失效）

> 依据：`docs/reviews/editor-table-parity-verify-p1a.md` §4 BUG-AC15-01；独立验证后复验 AC-15 / AC-25。

### 根因

`updateTableStickyOffsets` 把 `--table-sticky-top` 写到 `tr[data-sticky-row="true"]` 的内联 `style`。该 `tr` 位于 ProseMirror 表格的可编辑内容 DOM 内，属性变化触发表格视图重建 `<tr>`，内联样式/自定义属性随即被清空；因此页面滚动时 `top: var(--table-sticky-top, 0px)` 始终为 `0px`，单元格停在 `.tableWrapper` 顶边并随整页滚出视口。表内 `.tableWrapper` 滚动不依赖该变量故正常；legacy `table[data-sticky-header]` 把变量写在 `table` 元素上（在 contentDOM 之外，属性变更被 TableView 忽略）故正常。

### 修复方式

- `BlockEditor.vue` `updateTableStickyOffsets`：不再写 `tr`/`td` 内联样式。改为写表格的稳定外框 `.tableWrapper`（无 wrapper 时写 `table` 本身）的 `--table-sticky-top`：该节点在可编辑 contentDOM 之外，ProseMirror TableView 的 `ignoreMutation` 会忽略其属性变化；自定义属性可继承到 `tr > td/th`，`position: sticky` 的 `top` 仍沿用现有 CSS `var(--table-sticky-top, 0px)`。
- 每个表格只计算其自身直属的吸顶行（排除嵌套表/拖拽 ghost），`maxOffset = wrapperHeight - stickyHeight` 夹持不变；表格无吸顶行时清除外框上的旧变量，避免残留。
- legacy `table[data-sticky-header="row|both"]` 分支仍把偏移写到 `table` 元素（保持既有行为与兼容）；若表格没有 `.tableWrapper`，由 `table` 承载当前生效的模式。
- 列吸顶 `data-sticky-column` 的 `left: 0` 在 `.tableWrapper` 横向滚动容器内原生生效，不依赖该变量；本次未改动列吸顶 CSS。
- 新增纯函数 `tableStickyOffsetPx`（`web/src/editor/tableInteractions.ts`）及单测（`tableInteractions.test.ts`），覆盖 V5 复现数值（`viewportTop=56, wrapperTop=-64.33, wrapperHeight=630, stickyHeight=48 → 120`）、未到视口顶为 0、超过可移动范围夹持、极端/非有限值。

### 验证证据

- 单测/构建：`npm run test:board` → `ok 21 test file(s)`（含 `tableInteractions` 新增 sticky 用例）。`npm run typecheck` / `npm run build` 在本修复完成时被并行任务 T7 遗留的未跟踪临时夹具 `web/src/__boardEmbedCheck.ts`（TS1117 duplicate key，不在本任务范围、未改动）阻断；排除该临时文件后 `vue-tsc --noEmit` 退出码 0、`vite build` 退出码 0（`✓ built in 1.06s`）。
- 浏览器滚动实测（临时 Vite + headless Chrome 159 夹具，1280×800，`.page-scroll` top=56，12 前导段落 + 17×3 表；验证后已删除临时文件）：
  - **标题行页面滚动**：开标题行后滚 `.page-scroll`，`.tableWrapper` top `-64.5`、`--table-sticky-top` 在 `.tableWrapper` 上为 `121px`，首行 cell top `56.5`（≈ 视口顶 `56`），`computedTop=121px`；`tr` 无内联 style；原 `tr` 节点 600ms 后仍为同一节点（`rowNodeSame=true`），变量未被清除。
  - **表内滚动**：`.tableWrapper.scrollTop=140` 且页面在顶部时 cell top `554.5` = wrapper top `554.5`（offset `0px`），表内吸顶不回归。
  - **页面 + 表内同时滚动**：wrapper top `-64.5`、wrapper scrollTop `80` 时 cell top `56.5`，仍固定视口顶。
  - **独立行吸顶**（更多 → 行吸顶，row1）：wrapper top `-104.5` 时 wrapper 变量 `161px`、row1 cell top `56.5`，固定在视口顶；row0 无 sticky。
  - **列吸顶**：row1 吸顶同时开列吸顶（col0），`.tableWrapper.scrollLeft=180` 时 col0 单元格 left `56` = wrapper left `56`（固定）。
  - **取消吸顶/关闭标题行**：sticky 属性与 `.tableWrapper --table-sticky-top` 均清除。
  - **legacy `data-sticky-header="both"`**：页面滚动后 cell top `55.59` ≈ 视口顶 `56`，`table --table-sticky-top="25px"`（`pinned=true`）。
  - **只读态**：只读实例含 `tr[data-sticky-row=true]`，页面滚动后 cell top `56.5`（视口顶 56）、wrapper 变量 `81px`、500ms 后仍在且 pinned；`contenteditable=false`。

### 影响范围

仅 `updateTableStickyOffsets`（写变量目标由 `tr` 改为 `.tableWrapper`/`table`）与 `tableInteractions.ts` 新增纯函数/测试、本文档；未改动 T6（合并/拆分、粘贴、键盘）与 T7（嵌入画板拖动）代码，未改 schema/存储格式/导出/画板。标题行、独立行吸顶、列吸顶、legacy 吸顶、只读吸顶与取消吸顶均已验证；OBS-06（整表 colwidth 列表夹具兼容）评估后未改编辑器 schema：属于列宽解析语义调整，超出本次吸顶修复范围，且需同步评估存储往返/导出兼容。
