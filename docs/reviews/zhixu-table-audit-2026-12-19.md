# 知序正文表格现状盘点与用户澄清问题

> 日期：2026-12-19　角色：产品负责人（T2）
> 范围：知序正文编辑器（Tiptap，`web/src/editor/BlockEditor.vue` 等）的**正文表格**，不含画板内表格、多维表格、电子表格（`docs/ROADMAP.md:26-27` 明确后两者未做）。
> 目的：在 T1 实测飞书文档《凡萨》表格的同时，先把知序侧现有能力、实现方式与粗糙点盘清，并列出只有用户能回答、且会明显改变范围/优先级/成功标准的问题。
> 方法：只读代码、文档与知识库页面 12/13；未改代码、未构建、未操作浏览器标签页。标注约定见下。
> 标注：
> - **代码确认**：已在工作区源码中读到实现。
> - **文档声称**：知识库/评审文档/PRD/提交记录写明，但本次未核实到实现或未复测。
> - **未实现/不确定**：未找到实现，或依赖库默认行为、工作区缺少 `node_modules` 无法核对源码，需后续实测。
> - **代码推断（待实测）**：由代码路径推断出的端到端行为，尚未在独立快照/浏览器复现。
>
> 说明：本工作区（detached HEAD）未安装 `web/node_modules`，因此 `@tiptap/*` 依赖内部行为（如 Tab 跳格）只能标为「未实现/不确定」。`/tmp/janus_ui/table_*.png`、`/tmp/janus_ui/qa/evidence/E56V/shots/t49_*` 等为 2026-12-18 **画板内表格**的验证证据，不是正文表格证据，未作为正文表格依据。

---

## 1. 现有能力矩阵

| # | 能力 / 交互 | 知序现状 | 证据（file:line / 文档） | 状态 |
| --- | --- | --- | --- | --- |
| A-1 | 通过 `/` 菜单插入表格 | `/` 菜单含「表格」，选中后打开 10×10 行列选择器，默认 3×3；插入命令为 `insertTable({ rows, cols, withHeaderRow: false })`，**默认不带表头行** | `web/src/editor/commands.ts:64-69`；`web/src/editor/SlashMenu.vue:8-9, 13-20, 47-55, 97-108`；`web/src/editor/slashCommands.ts:30`（仅禁用在代码块内触发） | 代码确认 |
| A-2 | 通过段落/单元格左侧 `＋` 插入表格 | 悬停段落左侧出现 24px 插入按钮，菜单与 `/` 共用 `blockCommands`；在表格单元格内按钮出现在光标单元格左侧槽位 | `web/src/editor/BlockEditor.vue:946, 1040-1115, 1186-1302, 4419-4438` | 代码确认 |
| A-3 | Markdown `| |` 表格输入/导出 | 引入 `@tiptap/markdown`，Markdown 导入导出复用 `schemaExtensions`；知识库声称「输入 `| |` 自动转换」 | `web/src/editor/schema.ts:204`；`web/src/transfer/markdown.ts:81-94`；知识库 page 13「2026-12-01 · Markdown 输入」 | 文档声称（代码仅见扩展接入，无表格往返测试） |
| A-4 | 表格内再插入表格（嵌套） | 未做禁用或限制，单元格内 `/` 菜单与 `＋` 菜单仍可插入表格 | `web/src/editor/slashCommands.ts:30`；`web/src/editor/BlockEditor.vue:1299-1302, 4426-4438` | 未实现/不确定（代码推断可嵌套，行为未定义） |
| B-1 | 工具栏增删行列 | 顶部悬浮工具条含「＋行（光标所在行上方）」「＋列（当前列右侧）」「－行」「－列」；删除后光标尽量留在原位置 | `web/src/editor/BlockEditor.vue:4547-4550`；删除保持位置 `4247-4293` | 代码确认 |
| B-2 | 删光所有行/列 | 选区覆盖整表全部行/列时，点「－行」/「－列」直接**删除整张表格**（无确认，可由撤销恢复） | `web/src/editor/BlockEditor.vue:4251-4254, 4275-4278` | 代码确认 |
| B-3 | 表格边缘插入点（行） | 悬停表格左边缘出现行插入点（行前、行后、底部末尾），顶部/底部带引导线与高亮带，点击即在对应位置插行 | `web/src/editor/BlockEditor.vue:1783-1883, 2515-2561, 4499-4514`；CSS `web/src/styles/editor.css:1132-1318` | 代码确认 |
| B-4 | 表格边缘插入点（列） | 悬停表格上边缘出现列插入点（列前、列后、右侧末尾）；存在序号列时插入点落在数据列而非序号列上 | `web/src/editor/BlockEditor.vue:1784-1831, 1788-1791, 2515-2541` | 代码确认 |
| B-5 | 轨道点击选中整行/整列 | 悬停左侧/上侧 10px 轨道时高亮整行/整列带，点击用 `CellSelection` 选中整行/整列 | `web/src/editor/BlockEditor.vue:1569-1701, 4441-4456`；CSS `web/src/styles/editor.css:1132-1176` | 代码确认 |
| B-6 | 单元格内块插入按钮 | 光标在单元格内时，在单元格左侧槽位出现 `＋` 插入按钮（可插入标题/列表/表格等块） | `web/src/editor/BlockEditor.vue:1186-1297, 4419-4425` | 代码确认 |
| C-1 | 拖拽调整列宽 | 使用 Tiptap `Table.configure({ resizable: true, handleWidth: 6, cellMinWidth: 48 })`；列宽写入 `colwidth` 属性 | `web/src/editor/schema.ts:200`；`web/src/styles/editor.css:755-764, 1026`；知识库 page 13「2026-12-01 · 表格高级功能」 | 代码确认（拖拽逻辑由依赖实现，本仓库未自写） |
| C-2 | 列宽自动适应内容/平均分布 | 未找到「适应内容/平均分布列宽」命令或入口 | 在 `web/src/editor`、`web/src/styles` 搜索 `distribute/autoFit/setColumnWidth/resizeTable` 无结果 | 未实现/不确定 |
| C-3 | 拖拽调整行高 | 自定义实现：命中单元格底边 5px（避开左右 6px 列宽热区），拖拽时用临时 decoration 预览，松手写入 `tableRow.rowHeight`（最小 48px，序列化为 `tr height`）；无数字输入/键盘调整 | `web/src/editor/BlockEditor.vue:494-533, 2746-2758, 3012-3120`；`web/src/editor/schema.ts:136-161` | 代码确认（鼠标拖拽）；数值输入未实现 |
| D-1 | 表头行 / 表头列 | 工具栏「表头行」「表头列」把首行/首列单元格类型在 `tableCell` 与 `tableHeader` 间切换；开启序号列时表头列自动跳过序号列 | `web/src/editor/BlockEditor.vue:3792-3859, 4558-4561`；CSS `web/src/styles/editor.css:895` | 代码确认 |
| D-2 | 表头行/列与吸顶的关系 | 设为表头不会自动吸顶；两者独立开关 | `web/src/editor/BlockEditor.vue:3813-3859`（仅改单元格类型） vs `3944-4048`（吸顶属性独立） | 代码确认 |
| E-1 | 自动序号列 | 工具栏「序号」在表格最左插入一列真实空列并设 `table[data-serial=true]`；序号由 CSS counter 绘制，序号单元格 `contenteditable=false` 且隐藏其内部空段落；增加/删除行自动重排 | `web/src/editor/BlockEditor.vue:662-711, 3861-3948, 4562-4563`；`web/src/editor/schema.ts:115-120`；CSS `web/src/styles/editor.css:897-931`；提交 `9ec3f05`、`1febe30` | 代码确认 |
| E-2 | 序号列的表头显示 | 首行全部为 `tableHeader` 时，序号列首格显示文字「序号」，且不计入序号计数 | `web/src/editor/BlockEditor.vue:679-690`；CSS `web/src/styles/editor.css:901, 925-930` | 代码确认 |
| E-3 | 关闭序号 | 仅当最左列每行都是无合并、单个空段落时才真正删除该列；否则只关闭 `serial` 属性并保留空列 | `web/src/editor/BlockEditor.vue:3867-3883, 3919-3941` | 代码确认 |
| E-4 | 序号列的序列化形态 | 序号不是存储文本，只是 ProseMirror Decoration（`table-serial-cell` 类）与 CSS `::before`；保存的 HTML 只有 `data-serial="true"` 和首列空单元格 | `web/src/editor/schema.ts:115-120`；`web/src/editor/BlockEditor.vue:696-700`；CSS `web/src/styles/editor.css:902-926` | 代码确认 |
| F-1 | 行 / 列吸顶 | 工具栏「行吸顶」「列吸顶」对光标所在行/列设置 `stickyRow` / `stickyColumn`（整列每个单元格打标），再点取消；有「取消吸顶」；每表同时最多 1 吸顶行 + 1 吸顶列 | `web/src/editor/BlockEditor.vue:3950-4048, 4564-4569`；`web/src/editor/schema.ts:86-92, 121-134, 140-145`；CSS `web/src/styles/editor.css:933-991` | 代码确认 |
| F-2 | 吸顶跨页面滚动补偿 | 因 `position: sticky` 被困在 `.tableWrapper` 滚动容器里，页面滚动时用 JS 每帧写 `--table-sticky-top` 让吸顶行跟随页面 | `web/src/editor/BlockEditor.vue:4050-4097, 2575-2586, 4192-4193` | 代码确认 |
| F-3 | 旧版吸顶兼容 | 兼容 `table[data-sticky-header=row/column/both]` 旧文档，首次编辑吸顶时转换为 per-row/per-column 属性 | `web/src/editor/BlockEditor.vue:3767-3771, 3998-4001, 4074-4088`；`web/src/editor/schema.ts:121-134` | 代码确认 |
| G-1 | 合并 / 拆分单元格 | 工具栏「合并」「拆分」直接调用 Tiptap `mergeCells()` / `splitCell()`；无自定义守卫 | `web/src/editor/BlockEditor.vue:4571-4572`；schema 继承 `colspan/rowspan`，`web/src/editor/schema.ts:63-84`；知识库 page 13「2026-12-01 · 表格高级功能」 | 代码确认（命令入口）；边界行为不确定（见 D-10） |
| H-1 | 单元格背景色 | 工具栏 3 个固定色（黄 `#fff2cc` / 绿 `#d9ead3` / 蓝 `#cfe2f3`）+「清除背景」；`setCellAttribute('backgroundColor', …)` 作用于选中单元格；序列化为 `data-bg-color` + 内联 `style` | `web/src/editor/BlockEditor.vue:4239-4241, 4574-4577`；`web/src/editor/schema.ts:74-79`；CSS `web/src/styles/editor.css:1019-1022` | 代码确认（编辑器内）；**保存后丢失风险见 D-1** |
| H-2 | 单元格文字对齐 | 工具栏左/中/右三档，`setCellAttribute('textAlign', …)`；序列化为 `data-text-align`，编辑器用 CSS 属性选择器渲染 | `web/src/editor/BlockEditor.vue:4243-4245, 4579-4581`；`web/src/editor/schema.ts:80-85`；CSS `web/src/styles/editor.css:1023-1025` | 代码确认（编辑器内）；**保存后丢失风险见 D-1** |
| H-3 | 自定义颜色 / 文字颜色 / 边框样式 | 未找到自定义色板、文字颜色、边框线型/粗细等入口 | `web/src/editor/BlockEditor.vue:4574-4581`；CSS `web/src/styles/editor.css:1012-1025` | 未实现/不确定 |
| I-1 | 复制整表 / 选区 | 工具栏「复制」：有 `CellSelection` 或刚拖选的内存选区时复制该范围，否则复制整表；同时写 `text/plain`（Tab 分隔、换行分行，供 Excel/Word 使用）和 `text/html`；1.6s 内显示「已复制」/「复制失败」；Clipboard API 不可用时回退纯文本 | `web/src/editor/BlockEditor.vue:3620-3706, 4552-4556` | 代码确认 |
| I-2 | 粘贴表格 / 粘贴到选区 | 无表格专用粘贴处理；`handlePaste` 只处理图片文件，其余走 ProseMirror/Tiptap 默认 HTML 粘贴；不支持 TSV 或「粘贴覆盖选中单元格」 | `web/src/editor/BlockEditor.vue:3470-3475` | 未实现/不确定 |
| I-3 | 只读态复制表格 | 复制按钮在仅编辑态出现的表格工具条内；只读/阅读模式没有专用复制入口（仅浏览器原生选择复制） | `web/src/editor/BlockEditor.vue:4544-4556` | 代码确认（无只读入口） |
| J-1 | 整表拖拽移动 | 表格左上角外侧 32×18 拖拽手柄（表格图标 + 六点手柄），仅**顶层**表格可用；拖拽时克隆静态预览、显示落位线、自动滚动，松手以单事务 `delete + insert` 落位并播放 300ms 归位动画；`Esc` / `pointercancel` 取消 | `web/src/editor/BlockEditor.vue:1335-1400, 1727-1739, 1894-1908, 2067-2162, 2164-2281, 2300-2346, 2401-2454, 4458-4496`；CSS `web/src/styles/editor.css:765-829`；知识库 page 13 提交 `a422634`、`ac1ea80` | 代码确认 |
| J-2 | 嵌套表格拖拽 | 嵌套在单元格/引用内的表格不显示拖拽手柄 | `web/src/editor/BlockEditor.vue:1727-1729, 1894-1908` | 代码确认 |
| K-1 | 表格工具栏形态与位置 | 使用 `BubbleMenu plugin-key="tableTools"` 虚拟锚点锚定 `.tableWrapper` 上方（偏移 30px），光标在单元格间移动时工具条不动；`should-show` 仅在「位于表格内且选区为空或是整格选区」时显示（**单元格内选中一段文本时工具条隐藏**） | `web/src/editor/BlockEditor.vue:3579-3583, 4103-4110, 4544-4546`；`web/src/styles/editor.css:1012-1025`；知识库 page 13「2026-12-03 · 表格编辑浮窗固定」 | 代码确认 |
| K-2 | 工具栏按钮全集 | ＋行、＋列、－行、－列｜复制｜表头行、表头列、序号、行吸顶、列吸顶、（条件显示）取消吸顶｜合并、拆分｜背景黄/绿/蓝、清除背景｜左对齐、居中、右对齐｜删除表格（共 21 个常显按钮 + 1 个条件按钮，6 个分隔条） | `web/src/editor/BlockEditor.vue:4547-4583` | 代码确认 |
| L-1 | 键盘 Tab / Shift+Tab | 仓库内无表格 keymap 配置；依赖 `@tiptap/extension-table` 默认跳格行为（工作区无 `node_modules`，未核对源码） | `web/src/editor/schema.ts:172-205`；`web/src/editor/BlockEditor.vue:3421-3433`（仅清选区内存，不处理 Tab） | 未实现/不确定（依赖库默认，待实测） |
| L-2 | 键盘 Enter / 方向键 / Backspace | 仓库内无自定义处理，依赖 ProseMirror 默认编辑行为；未定义「末行 Tab 自动加行」「末格方向键退出表格」等规则 | `web/src/editor/BlockEditor.vue` 全文无 `addKeyboardShortcuts` / `goToNextCell` | 未实现/不确定 |
| L-3 | 键盘 Esc | 仅用于：取消块/表格拖拽（`2342-2346`）、关闭插入菜单（`2633-2657`）；不退出表格/单元格选区 | `web/src/editor/BlockEditor.vue:2342-2346, 2633-2657` | 代码确认 |
| L-4 | 表格专用快捷键 | 未找到增删行列、合并/拆分、切换表头/序号/吸顶等快捷键；`docs/PRD/shortcuts.md` 未列表格键位 | `docs/PRD/shortcuts.md` 搜索「表格」仅命中 1.3 表格首行说明 | 未实现 |
| L-5 | 单元格输入法（IME）修复 | 组合输入结束后把光标收敛到表内已提交文本末尾；中文标点/空单元格光标跳格有专项修复提交 | `web/src/editor/BlockEditor.vue:3122-3232, 3234-3286`；提交 `45f9561`、`f7d7dcf` | 代码确认 |
| M-1 | 撤销 / 重做覆盖表格 | 正文撤销重做 PRD 明确包含「表格增删行列/合并拆分/属性」、块拖拽；StarterKit 默认 UndoRedo；行高拖拽预览与折叠状态标 `addToHistory:false`，松手写一次真实事务 | `docs/PRD/article-undo.md:41, 60, 88`；`web/src/editor/schema.ts:173-175`；`web/src/editor/BlockEditor.vue:4221-4237, 3038, 621, 4133` | 代码确认（PRD+代码）；无表格专项撤销测试 |
| N-1 | 协作同步（OT） | 表格结构/属性变更作为普通 ProseMirror step 经 `/collab/steps` 广播，90ms 合并；约 500ms 快照；表格内空单元格/整格选区协作光标有独立坐标修复 | `web/src/editor/BlockEditor.vue:93-160, 3405-3410, 3484-3500`；`src/main/java/com/zhixu/kb/page/PageController.java:283-307`；`PageCollabService.java:113-127`；`web/src/editor/cursorPosition.ts:1-7`；知识库 page 13「协作光标表格定位修复」 | 代码确认 |
| N-2 | 非协作页自动保存 | 编辑后 800ms 防抖/最长 2s 保存；冲突按块合并后重试 | `web/src/views/PageView.vue:2411-2465`（`schedule`/`save`/`performSave`/`rebaseOntoLatest`） | 代码确认 |
| N-3 | 保存/快照时的 HTML 白名单 | 服务端 `HtmlSanitizer.clean` 对每次保存、协作快照、版本历史生效；表格相关仅放行 `table[data-sticky-header,data-serial]`、`tr[height,data-sticky-row]`、`th/td[colspan,rowspan,colwidth,data-sticky-column]`；**未放行 `data-bg-color`、`data-text-align`、`style`** | `src/main/java/com/zhixu/kb/common/HtmlSanitizer.java:11-28`；`PageService.java:118, 186, 221, 215-236` | 代码确认（白名单现状）；端到端影响见 D-1 |
| O-1 | 导出 PDF | 浏览器端用 html2canvas 整页光栅化 + jsPDF 单页；导出样式强制 `table { width:100%; table-layout:fixed }`、`col { width:auto }`、`th/td { position:static }`；未覆盖 `.tableWrapper` 的 `max-height`/`overflow` | `web/src/transfer/pdf.ts:113-126, 141-150, 176-192`；`web/src/styles/editor.css:830-836`；知识库 page 13「2026-12-03 · 页面导出 PDF 与 Word」、page 12 行「导出」 | 代码确认（实现方式）；保真度问题见 D-2、D-3 |
| O-2 | 导出 Word（.docx） | 基于清洗后的存储 HTML 解析为文档树；表格转真实 Word 表格：支持 colspan/rowspan、表头行（`tableHeader` 单元格）；列宽按 `CONTENT_WIDTH / 列数` 均分（忽略 `colwidth`）；背景色读取 `cell.attrs.backgroundColor`（来自 `data-bg-color`）；不处理行高、单元格对齐、序号列、吸顶 | `web/src/transfer/docx.ts:233-267`；`web/src/transfer/exporter.ts:80-110`；知识库 page 13「Word：…保留…表格与图片」 | 代码确认（实现方式）；保真度问题见 D-2、D-3 |
| O-3 | 导出 Markdown / zip | `htmlToDoc` → `MarkdownManager.serialize`（同一 `schemaExtensions`）；表格按 Tiptap Markdown 能力输出 | `web/src/transfer/markdown.ts:81-94`；`web/src/transfer/exporter.ts:46-56` | 文档声称 / 不确定（无表格用例） |
| P-1 | 只读 / 阅读模式 | `PageView` 以 `:editable="canEdit"` 传入（只读角色/阅读模式/冲突态为 false）；`bodyEditable` 为 false 时隐藏表格工具条、插入点、插入按钮、拖拽手柄，禁用行高拖拽；只读可评论时仅保留评论 BubbleMenu；吸顶/序号按存储属性继续渲染 | `web/src/views/PageView.vue:3558`；`web/src/editor/BlockEditor.vue:851, 2458-2460, 3013, 4112-4118, 4419, 4458, 4531-4536, 4544`；`web/src/components/HistoryPanel.vue:490` | 代码确认 |
| Q-1 | 表格滚动与长表 | `.tableWrapper` 设 `margin: 30px 0 24px; max-height: min(70vh, 640px); overflow: auto`，长表在正文内出现独立滚动区；行/列吸顶在该容器内生效 | `web/src/styles/editor.css:830-841`；`web/src/editor/BlockEditor.vue:1740-1757, 1763-1776`（按容器可视区裁剪插入点） | 代码确认 |
| Q-2 | 宽表 / 窄屏 | 表格 `width: max-content; table-layout: fixed; min-width: 0`，超宽时在 `.tableWrapper` 内横向滚动；工具条 `max-width: min(720px, calc(100vw - 24px))` 且 `flex-wrap: wrap`；未找到表格专用响应式规则（仅 `prefers-reduced-motion`） | `web/src/styles/editor.css:757-764, 1014, 1044`；`web/src/styles/editor.css` 无其他表格媒体查询 | 代码确认（无窄屏专项优化） |
| Q-3 | 触屏 / 无悬停设备 | 插入点/插入按钮/拖拽手柄/行高拖拽均依赖 `pointermove` 或鼠标事件；无触屏替代入口 | `web/src/editor/BlockEditor.vue:2563-2573, 3012-3026, 3137-3208`；`web/src/styles/editor.css:1411`（polish.css 仅 hover 媒体查询） | 未实现/不确定 |
| R-1 | 无障碍 / aria | 插入点按钮有 `title` + `aria-label`；拖拽手柄有 `title` + `aria-label`；`/` 表格选择器有 `role=listbox/grid/aria-label/aria-selected`；表格工具条按钮多数只有 `title`，无 `aria-label`/`aria-pressed`/`role=toolbar`，背景色按钮为空内容 + `title`，对齐按钮用 emoji 字符；行/列轨道为无角色 `div` | `web/src/editor/BlockEditor.vue:4441-4456, 4458-4466, 4502-4514, 4544-4584`；`web/src/editor/SlashMenu.vue:91-108` | 代码确认 |
| S-1 | 自动化测试覆盖 | `npm run test:board` 默认只跑 16 个画板测试 + `articleHistory.test.ts`；无正文表格、无可视表格 DOM/命令、无 `HtmlSanitizer`、无导出表格测试；仓库内无 Java 测试文件 | `web/scripts/run-tests.mjs:24-26`；`web/src/editor/articleHistory.test.ts:1-40`（仅段落 schema）；`find . -name "*Test.java"` 无结果 | 代码确认（测试空白） |
| S-2 | 历史手工验证记录 | 知识库记录：2026-12-07 Playwright 1440×900 验证 「＋列」命中、边缘插入点插行、合并/拆分/背景/对齐回归；表格浮窗固定 Playwright 验证；画板迭代回归含表格留白 | 知识库 page 13「2026-12-07 · 修复表格边缘插入点遮挡工具栏『＋列』(9d89928)」「2026-12-03 · 表格编辑浮窗固定」；知识库 page 13「表格插入与行列交互」；`docs/reviews/board-frontend-review.md:306-324` | 文档声称（历史记录，本轮未复跑） |

---

## 2. 缺陷与差距候选

> 按「产品风险 × 可信度」排序；严重度为候选评级，最终由用户回答（见 §3）后进入 PRD 定级。D-1～D-3 是**数据丢失/跨端不一致**类，建议优先核实；D-4～D-6 是用户能直接感知的交互粗糙点；其余为边界与可维护性。

### D-1 单元格背景色与文字对齐在保存 / 协作快照 / 版本历史后丢失（高优先级候选）
- **依据（代码确认）**：编辑器把背景色序列化为 `data-bg-color` + 内联 `style`（`web/src/editor/schema.ts:74-79`），对齐序列化为 `data-text-align`（`schema.ts:80-85`）；但服务端 `HtmlSanitizer` 对 `th/td` 只放行 `colspan,rowspan,colwidth,data-sticky-column`（`src/main/java/com/zhixu/kb/common/HtmlSanitizer.java:26-27`），`style` 属性也未在任何标签上放行。所有保存路径都会调用 `HtmlSanitizer.clean`（`PageService.java:118, 186, 221`，含协作快照 `215-236`）。
- **影响（代码推断，待实测确认）**：保存后刷新、其他协作者收到快照/重载、历史版本预览、PDF/Word 导出都将看不到单元格背景色与对齐；也会导致 Word 导出里 `shadingOf(cell.attrs?.backgroundColor)`（`web/src/transfer/docx.ts:250`）恒为空。编辑器内当下可见，所以容易在手工测试时漏掉。
- **待确认**：在独立冻结快照 + 独立端口的 QA 栈复现「设背景/对齐 → 等保存完成 → 刷新 → 检查 DOM 与导出」，并核对 3307 测试库中是否已有带 `data-bg-color`/`data-text-align` 的页面（以评估存量影响）。

### D-2 导出保真度差距（高优先级候选）
- **PDF（`web/src/transfer/pdf.ts:113-126, 141-150, 176-192`；知识库声称「保留表格」）**：
  - 强制 `table { width:100% !important; table-layout: fixed }`、`col { width:auto !important }`，丢弃列宽与表格实际宽度（宽表会被压扁）。
  - `th/td` 强制 `position: static`，吸顶被扁平化（可接受，但需明确规则）。
  - **未覆盖** `.tableWrapper { max-height: min(70vh, 640px); overflow: auto }`（`web/src/styles/editor.css:830-836`）：导出宿主容器带有 `doc-body` 类并加载全局样式，高于 640px 的表格（如 17 行为 ≥816px）可能在 PDF 中被滚动容器裁切。**代码推断，待导出实测**。
  - 序号列在存储 HTML 中只有空单元格，无 `table-serial-cell` 类（见 D-3），PDF 里首列会是空白列；背景色/对齐受 D-1 影响已丢。
- **Word（`web/src/transfer/docx.ts:233-267`）**：真实表格，保留合并/拆分与表头行；但列宽等分（忽略 `colwidth`）、行高忽略、单元格级对齐忽略（`paragraphOf` 读的是段落节点 `textAlign`，不是单元格属性，`docx.ts:158-163`）、序号列输出为空白首列、背景色依赖被白名单剥离的 `data-bg-color`、吸顶忽略。
- **Markdown**：表格属性（合并、宽度、颜色、对齐、序号、吸顶）在 GFM 表格中无对应表达，且无表格导出测试（`web/src/transfer/markdown.ts:81-94`）。
- **待确认**：用一张包含 17×5、合并单元格、背景/对齐、序号列、吸顶、自定义列宽/行高的表格做 PDF/Word/Markdown 导出对照。

### D-3 序号列是纯装饰，复制/导出/导出后首列为空（中高优先级候选）
- **依据（代码确认）**：序号由 `TableSerial` 插件用 Decoration 加 `table-serial-cell` 类 + CSS `::before` 生成（`web/src/editor/BlockEditor.vue:662-711`；`web/src/styles/editor.css:897-931`），存储 HTML 中只有 `data-serial="true"` 与首列空单元格；复制文本（`BlockEditor.vue:3623-3649`）、Word 导出、PDF 导出、Markdown 导出均读不到序号与「序号」表头。
- **影响**：用户从知序复制到飞书/Excel 或导出文档时，左侧多出一列空白；与编辑器所见不一致。是否「导出时补出序号」需要产品拍板（见 Q4）。

### D-4 表格工具条拥挤、图标不统一、可达性弱（中优先级候选）
- 21 个常显按钮 + 6 个分隔条，按当前字号/内边距估算总宽 > 1100px，超过 `max-width: min(720px, calc(100vw - 24px))`（`web/src/styles/editor.css:1014`），在桌面端也会折成 2～3 行；工具条浮在表格上方 30px（`BlockEditor.vue:974, 3579-3583`），多行时可遮挡上方正文/其他控件。
- 图标语言混杂：文字按钮（「表头行」「删除表格」）+ 全角符号（＋行/－行）+ emoji（⬜ ⬅ ⏺ ➡，`BlockEditor.vue:4574-4581`）+ 彩色方块按钮；同一页面的气泡菜单已用 `AppIcon` 内联 SVG，风格不统一。
- 工具栏标题不一致：「＋行」有 `title="在光标所在行上方添加"`，相邻「＋列」无 `title`（`BlockEditor.vue:4547-4548`）。
- 无障碍：工具条无 `role="toolbar"`，按钮无 `aria-label`/`aria-pressed`，背景色按钮内容为空只有 `title`；对齐含义靠箭头/圆点 emoji 表达（`BlockEditor.vue:4544-4584`）。
- 可见性规则：单元格内**选中一段文本**时（非空文本选区且非 `CellSelection`），整条表格工具条隐藏（`BlockEditor.vue:4545`），此时无法给所在单元格设背景色/对齐/表头等。

### D-5 行列插入位置不对称、边缘插入点依赖鼠标悬停（中优先级候选）
- 工具条「＋行」固定插在上方（`BlockEditor.vue:4547`），「＋列」固定插在右侧（`4548`）；而边缘插入点支持前/后两种位置（`1783-1883`），两套入口语义不一致。
- 边缘插入点是 22px 圆点（静止时仅 4px 灰点）配 10px 轨道（`editor.css:1145-1168, 1245-1275`），轨道点击「选整行/整列」与圆点点击「插行/插列」热区相邻；依赖 `pointermove` 与像素测量（`BlockEditor.vue:1704-1884, 2456-2484`），键盘和触屏无法使用。
- 删除到只剩一行/一列时点「－行」/「－列」直接删整表（`BlockEditor.vue:4251-4254, 4275-4278`），无二次确认或提示（撤销可恢复，但用户未必知道）。
- 与历史记录一致：2026-12-07 修过一次插入点遮挡「＋列」按钮（知识库 page 13，提交 `9d89928`），说明两类浮层控件共存脆弱。

### D-6 键盘能力与发现性不足（中优先级候选）
- 仓库无表格 keymap：Tab/Shift+Tab 依赖 Tiptap 默认（`schema.ts:200`，未在本工作区核对依赖源码）；「末行 Tab 新增行」「表格末尾方向键退出」等行为不确定。
- 无增删行列/合并拆分/表头/吸顶快捷键，无右键菜单，无快捷键提示（`docs/PRD/shortcuts.md` 无表格键位）。
- `Esc` 只取消拖拽与关闭插入菜单（`BlockEditor.vue:2342-2346, 2633-2657`），不退出单元格选区。

### D-7 吸顶规则的限制与一致性（中优先级候选）
- 每表最多 1 个吸顶行 + 1 个吸顶列，切换新行/列会清掉旧的（`BlockEditor.vue:4017-4021, 4036-4040`）；吸顶与表头行互相独立，用户需要分别点两次；「取消吸顶」是条件出现的第 22 个按钮。
- 页面滚动时依赖 JS 每帧写 CSS 变量（`4050-4097`），滚动容器/缩放/嵌套容器下是否稳定未测试；`.tableWrapper` 自身又是滚动容器（`editor.css:830-836`），出现「外层页面 + 内层表格」双滚动，与飞书正文表格的滚动模型是否一致待 T1 结论。
- 导出与打印不体现吸顶（可接受，需在 PRD 写明）。

### D-8 粘贴与复制体验缺口（中优先级候选）
- 无表格专用粘贴：从飞书文档/Excel 粘贴表格或 TSV 到单元格时，依赖 ProseMirror 默认粘贴（可能产生嵌套表格或整表插入，不会按当前选区铺开）；未实现「选中区域粘贴覆盖」（`BlockEditor.vue:3470-3475`）。
- 复制按钮只在编辑态工具条里；只读成员无法一键复制整表（只能鼠标拖选）。
- 复制文本中序号列为空、合并单元格的占位列由 `tableSelectionText` 按 `rectBetween` 输出（`BlockEditor.vue:3632-3649`），合并区域在 TSV 中的表现未验证。

### D-9 长表 / 宽表 / 窄屏 / 触屏（中优先级候选）
- `.tableWrapper` 固定 `max-height: min(70vh, 640px); overflow: auto`（`editor.css:830-836`）：17 行以上的表格在桌面端就会进入内部滚动，插入点、吸顶、拖拽坐标都在这个容器里做裁剪与补偿；与「页面自然滚动」的阅读预期可能冲突，也放大 D-2 的 PDF 截断风险。
- 宽表以 `max-content` 撑开、内部横向滚动（`editor.css:757-764`）；工具条在窄屏只靠 `flex-wrap` 换行，没有「更多」溢出菜单；无表格专用响应式断点。
- 插入点、拖拽手柄、行高调整、单元格块插入均为鼠标/指针交互（`BlockEditor.vue:2563-2573, 3012-3026, 3137-3208`），触屏/无悬停设备不可用。

### D-10 合并 / 拆分 / 表头 / 序号 / 嵌套的边界未定义（中优先级候选）
- 序号列首格 `contenteditable=false`，但仍可被 `CellSelection` 选中；工具栏「合并」没有排除序号列（`BlockEditor.vue:4571-4572`），跨序号列合并可能破坏 CSS counter 装饰只标每行第一个 cell 的假设（`BlockEditor.vue:691-702`）。未找到守卫与测试。
- 表头行/列切换依赖「首行/首列所有单元格同为 `tableHeader`」的判断（`BlockEditor.vue:3792-3805`），合并单元格（colspan/rowspan）后 `childIndex` 与列索引的对应可能失真。
- 嵌套表格可被插入（A-4），但无拖拽手柄（`1727-1729`），序号/吸顶/插入点/协作在嵌套表格中的行为未定义；`tableHeaderFlags` 与 `tableBlockPosition` 只按顶层/直接子行数处理。

### D-11 可维护性与文档漂移（中低优先级候选，但影响后续迭代速度）
- `web/src/editor/BlockEditor.vue` 共 4594 行，其中表格相关逻辑约 1300+ 行（插入点/轨道/拖拽/行高/序号/吸顶/复制/工具条/滚动补偿/IME 修复）与 4 个内联 ProseMirror Extension（`TableRowResizePreview` 502、`TableSerial` 667、以及工具条依赖的 `BubbleMenu` 复用），缺少独立模块与纯函数拆分；仅 `refreshTableInsertHandles` 就超过 180 行 DOM 测量。
- CSS 遗留：`.doc-body .tableWrapper` 与 `.doc-body.is-editing .tableWrapper` 现在同为 `margin: 30px 0 24px`（`editor.css:830-841`），后者是无效规则；`docs/reviews/board-frontend-review.md:306-324` 记录的是编辑态 54px / 阅读态 32px，与当前代码不一致（说明后续又改过留白，文档未同步）。
- 知识库 page 12「现状 vs 飞书功能对照」把「表格高级操作」标为「✅ 已有（合并/拆分、列宽、背景色、对齐）；新增插入/删除行列与表格边缘插入点」，差距列为「—」；page 13 记录了 2026-12-01 背景色/对齐上线，但未登记 D-1（保存白名单剥离）与 D-2/D-3（导出/序号）问题。若本轮修复，需同步回填更新计划/更新日志。
- 无测试基建可挂靠：`run-tests.mjs` 只面向无 DOM 的纯 TS 模块；表格行为高度依赖 DOM 测量，缺少可测的纯函数抽取与浏览器回归脚本清单。

### D-12 复制/协同/导出路径对装饰类信息的处理不一致（低优先级候选，归纳项）
- 编辑器里「可见但不存储」的信息有两类：序号列（Decoration + CSS counter）与吸顶状态（属性 + DOM 偏移）。存储里只有属性，导出与协作对端读到的是存储 HTML；因此序号与吸顶在「本页编辑器」和「导出/复制/Markdown」之间天然不一致。需要在 PRD 中为每项能力写清楚「存储形态 / 本页渲染 / 他端渲染 / 复制 / 导出」五列规则。

---

## 3. 用户澄清问题（≤5）

> 只列只有用户能回答、且答案会明显改变范围、优先级或成功标准的问题。能从共享资料或现状推断的写在 §4，不提问。

### Q1 本轮优化范围与批次：先修数据/导出保真，还是先做交互对标，或全面照搬飞书？
- **选项**
  - **A（建议）先保真、后对标**：本轮 P0 修「保存→刷新→协作→导出」链路中的表格数据丢失与导出缺陷（D-1、D-2、D-3），交互层按 T1 飞书实测差距做增量优化（工具栏入口、行列操作、快捷键/菜单），不推翻现有表格架构。
  - **B 全面照搬飞书交互**：以 T1 实测的飞书表格为准，重做工具栏/菜单/行列选择/拖拽/快捷键模型；数据保真与导出作为附带项。
  - **C 只做肉眼可见的编辑交互**：优先工具栏、插入点、行列操作、视觉与无障碍；保存/导出中的数据问题单独立项，不阻塞本轮验收。
- **建议 A**：现状最大的用户风险是「编辑时看到的颜色/对齐/序号在保存或导出后消失」（D-1～D-3），而且 T1 的飞书结论尚未回来；A 能让本轮有可验证的数据闭环，同时不放弃对标。
- **不同答案的影响**：决定 PRD 是否包含后端 `HtmlSanitizer` 改动与 `transfer/pdf.ts`、`docx.ts`、`markdown.ts` 改动，验收标准数量与回归范围差别很大，也决定是否需要重新 `mvn package` 并重启 8765。

### Q2 交互入口是否按飞书重构（顶部文字工具条 vs 飞书式浮动/右键菜单）？
- **选项**
  - **A（建议）保留现有顶部工具条为快捷入口 + 补齐飞书式菜单**：工具条精简分组、超宽收入「更多」；按 T1 实测补右键菜单、行/列手柄菜单与选中反馈；不删现有入口，降低回归风险。
  - **B 完全按飞书重构**：去掉顶部文字按钮条，以飞书式浮动菜单/左上角手柄/右键菜单为主入口。
  - **C 只做视觉与分组修整**：不新增菜单体系，只统一图标、补齐 `title`/`aria-label`、解决折行与遮挡。
- **建议 A**：用户目标是「体验飞书交互逻辑后优化知序」，但现有表头/序号/吸顶/复制/边缘插入点都在这条工具条上；A 可以对齐飞书入口而不丢已有能力，具体菜单项等 T1 结论再定稿。
- **不同答案的影响**：决定是否重写 `BlockEditor.vue:4544-4584` 与插入点/轨道交互，UI 改造量与验收截图对照范围不同。

### Q3 导出与复制的表格保真度是否纳入本轮成功标准？保真到哪一级？
- **选项**
  - **A（建议）纳入并到「结构 + 样式」级**：保存→刷新→他人协同→PDF/Word/Markdown 导出后保持合并/拆分、表头、列宽、行高、背景色、对齐；序号列按可见内容导出数字；PDF 不得截断长表；吸顶仅编辑态生效（导出忽略）。
  - **B 只保结构**：Word/PDF 保持合并/拆分、表头、完整不截断；颜色/对齐/序号/列宽/行高不在本轮验收。
  - **C 不纳入**：本轮只看编辑器内体验，导出/复制问题登记为已知缺陷。
- **建议 A**：导出是知识库的常用出口，当前 D-1/D-2 会让用户「编辑好了但导出丢失」，且修复主要落在少量文件；B 可作为范围收紧时的降级方案。
- **不同答案的影响**：决定是否修改 `HtmlSanitizer`、`pdf.ts`、`docx.ts`、`markdown.ts`，以及验收是否包含 PDF 长表不截断、Word 列宽/颜色/对齐对照。

### Q4 知序已有但非飞书正文表格常见的能力（自动序号列、行/列吸顶、整表拖拽、边缘插入点）去留与优先级？
- **选项**
  - **A（建议）全部保留并补齐短板**：序号列在复制/导出时输出数字与「序号」表头；吸顶仅编辑态生效并在 PRD 写明；拖拽/插入点保留，同时补键盘/右键替代入口；不因对标飞书而删除。
  - **B 保留但只保证编辑态**：编辑态继续可用；复制/导出/Markdown 明确降级（序号列忽略或输出空列、吸顶忽略），PRD 写明。
  - **C 做减法向飞书看齐**：若 T1 确认飞书正文表格没有这些能力，则移除序号列/吸顶等以降低维护成本（需评估已有文档中 `serial`/`sticky` 数据的兼容）。
- **建议 A**：这些能力已在知识库被标为「✅ 已有」且有存量文档使用（`serial`/`sticky` 已进白名单），直接移除会造成数据兼容问题；补齐短板的成本集中在导出/复制路径。
- **不同答案的影响**：决定功能清单增删、是否保留 `TableSerial`/吸顶代码、以及 Q3 的序号导出规则。

### Q5 修复数据丢失是否允许改后端白名单并重新部署？旧文档中已丢失的颜色/对齐怎么处理？
- **选项**
  - **A（建议）允许改后端并部署，存量不回填**：放行 `data-bg-color`、`data-text-align`（并评估 `style` 是否必要）；在独立 QA 栈验证后按现有流程 `mvn package` 并重启 8765；旧文档中已被剥离的颜色/对齐不回溯恢复，修复后新保存生效，并在更新日志说明。
  - **B 允许改后端 + 修复存量**：同上，并排查版本历史/备份/数据库，尽量恢复已保存文档中丢失的颜色/对齐，无法恢复的给出提示或清单。
  - **C 本轮不改后端**：只做前端可立即生效的交互改动；`data-bg-color`/`data-text-align` 丢失登记为已知缺陷，待后续迭代。
- **建议 A**：依据共享资料「部署知序后端后必须重新 `mvn package` 并重启 8765」是既有流程；存量回溯成本高且数据可能已不在版本历史中（快照存的是清洗后的 HTML），先止住新增丢失更划算；B 可在 A 之后单列。
- **不同答案的影响**：决定是否需要后端改动与部署窗口、是否占用 QA 独立栈复验、以及是否产生数据修复专项。

---

## 4. 采用的假设与可推断项（不提问）

| 项 | 结论 | 依据 |
| --- | --- | --- |
| 目标对象 | 知序正文富文本表格（Tiptap），不是画板内表格、多维表格或电子表格 | 子任务说明；`docs/ROADMAP.md:26-27`（多维表格/电子表格未做）；本盘点文件即正文 `BlockEditor` |
| 对标基线 | 飞书文档《凡萨》17×5 正文表格的实测结论由 T1 提供；本文件不臆测飞书行为 | 子任务说明 T1 正在实测 |
| 设备范围 | 桌面浏览器编辑优先；移动端/触屏编辑不纳入本轮，除非用户另有指示 | `docs/ROADMAP.md:80`「明确不做：…移动端编辑」；现状触屏不可用（Q-3） |
| 权限模型 | 沿用现有：可编辑成员可改表格，只读成员/阅读模式只读；不新增表格级权限 | `PageView.vue:3558`；`BlockEditor.vue:4112-4118` |
| 存储架构 | 表格继续存于页面 `content` HTML 并经 OT 同步与版本历史保存，不新增专用表存储 | `BlockEditor.vue:93-160, 3484-3500`；`PageService.java:215-236`；PRD article-undo |
| 协同行为 | 表格编辑沿用现有 OT（只撤销自己的修改、远端步骤合入）；不新增表格级协同协议 | `docs/PRD/article-undo.md` §4；`BlockEditor.vue` collab 段 |
| 市场指标 | 无正文表格专项市场调研数据，不编造外部指标；成功标准以「对照 T1 飞书实测差距 + 数据保真 + AC 全过」衡量 | 与 `docs/PRD/article-undo.md:20-26` 口径一致 |
| 定价 / 合规 / 隐私 | 本轮表格优化不涉及定价、外部服务或新增个人数据采集；`HtmlSanitizer` 白名单调整只放行已有单元格样式属性，不扩大脚本/外链面 | `HtmlSanitizer.java:11-31`；改动需代码审查确认不放行事件属性或任意 `style` 之外的风险面 |
| 证据边界 | D-1/D-2 的端到端影响基于代码阅读，尚未在独立快照或浏览器复现；依赖库默认键位（Tab/Shift+Tab）未核对 `node_modules` 源码 | 本工作区 detached HEAD 无 `node_modules`；本次未构建/未操作浏览器 |

---

## 5. 待用户决定的事项与下一步

- 待用户回答 Q1～Q5 后，再结合 T1 的飞书实测结论，产出本轮 PRD（功能清单 F-x、验收标准 AC-x、明确不做项），并在 PRD 中确定：
  1. 是否修改 `src/main/java/com/zhixu/kb/common/HtmlSanitizer.java` 及部署步骤；
  2. PDF/Word/Markdown 导出与复制中序号列、吸顶、颜色/对齐的规则表（存储形态 / 本页渲染 / 他端渲染 / 复制 / 导出）；
  3. 键盘与右键菜单的最小必做集合（基于 T1 实测）；
  4. 测试与验证方案：独立 QA 栈检查 D-1 保存/刷新/协作/导出；17 行长表 PDF 截断与滚动行为；合并/序号/嵌套边界；工具条在 1440×900 与窄屏下的折行/遮挡。
- 本次盘点**未修改任何代码、未构建、未操作浏览器标签页、未触碰用户 5173/8765 数据**。
