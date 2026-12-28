# 表格文字编辑交互与图标对标飞书：实现与自测记录

- 日期：2026-12-28（第二轮返工）
- 范围：原 T1（AC-1～AC-10）+ V1 返工（D1/D2/D3）+ 本轮新增（功能栏显隐/贴选区定位/边缘翻转钳制/子面板边界/Tab 可靠可用），即 AC-1～AC-14
- 状态：实现与本轮自测完成；未执行 git commit/push、未部署，未触碰用户 5173/8765、`zhixu_kb` 或用户 Chrome。知识库回填由 Janus 统一提交后按约定处理。

## 改动文件

- 新增：`web/src/editor/textPalette.ts`、`web/src/editor/textMarks.ts`、`web/src/editor/tableTextFormat.ts`、`web/src/editor/tableToolbarPlacement.ts`
- 编辑器：`web/src/editor/schema.ts`、`web/src/editor/BlockEditor.vue`、`web/src/editor/TableToolbar.vue`、`web/src/editor/TableToolIcon.vue`、`web/src/editor/BlockCursorIcon.vue`、`web/src/editor/BlockCursorMenu.vue`、`web/src/editor/InsertBlockIcon.vue`、`web/src/editor/TableBlockMenu.vue`、`web/src/editor/tableTextBlocks.ts`、`web/src/editor/tableInteractions.ts`、`web/src/editor/tableKeyboard.ts`
- 前端测试：`web/src/editor/tableTextBlocks.test.ts`、`web/src/editor/tableInteractions.test.ts`、`web/src/editor/tableKeyboard.test.ts`
- 样式：`web/src/styles/editor.css`
- 导出：`web/src/transfer/docx.ts`、`web/src/transfer/pdf.ts`
- 后端：`src/main/java/com/zhixu/kb/common/HtmlSanitizer.java`
- 后端测试：`src/test/java/com/zhixu/kb/common/HtmlSanitizerTest.java`
- 文档：`docs/reviews/table-text-editing-feishu-parity.md`
- 未新增 npm/Maven 依赖。

## V1 缺陷返工映射（D1/D2/D3 + 显隐/定位/Tab/回归）

| 缺陷 | 根因与修复 | 验证 |
| --- | --- | --- |
| D1 文字选区工具栏远离选区/滚动离屏 | `BlockEditor.vue` 用真实 DOM Range/client rect 计算单格文字选区矩形并交给 `BubbleMenu` 作为参考；工具栏在 `.page-scroll`/横向滚动/resize 时实时更新位置，参考矩形滚出视口即隐藏；懒挂载首帧 `onShow` 后 dispatch `tableTools updatePosition`，避免首次选区错位或遮挡拖选。 | `retry_positioning.py`：A1/B3/长表第 13 行 gap=8px、水平居中、滚动跟随、离屏隐藏与滚回重现、resize 跟随、顶部翻转（40/40）。 |
| D2 子面板底部/右侧裁切 | 新增 `tableToolbarPlacement.ts` 统一计算面板翻转、视口水平钳制与短视口限高滚动；`TableToolbar.vue` 的对齐、A▾、更多、段落样式、背景面板改为 fixed 定位并监听 resize/scroll。 | `retry_positioning.py`：底部/右侧/760px/640px 视口各面板均在视口内且选项可点，短视口可滚动。 |
| D3 空光标/Esc 折叠后残留简化工具栏 | 工具栏改 `v-if="tableToolbarActive"`；空光标/无选区时不激活；document capture 阶段监听 pointerdown/mousedown，外部按下显式 `setMeta('tableTools','hide')`，不再依赖易残留的 BubbleMenu `preventHide`；Esc 先关面板、再清选区并隐藏。 | `retry_positioning.py`：初始/空光标/点击标题或空白/失焦/只读均隐藏，Esc 两级行为、工具栏与弹层点击保持选区。 |
| 本轮新增：列宽拖拽失效（AC-10 回归） | 在列边缘按下时 `cellClickHandlers.mousedown` 会走“非文本块点击 → preventDefault 并返回 true”分支，吞掉 Tiptap `columnResizing` 的 mousedown。修复：`BlockEditor.vue` 在 `view.dom` 带 `resize-cursor`（columnResizing 已激活列边缘句柄）时直接放行，不再拦截。 | `retry_regression.py`：首列 150px → 170px，`colwidth` 写回 `170,140,140`。 |
| 本轮新增：Tab 可靠可用 | `BlockEditor.vue` 在 document capture 阶段按优先级处理表格 Tab（`shouldCaptureTableTab`）：仅编辑器内、可编辑、非 IME/只读/历史且焦点不在工具栏/菜单/弹层/输入框时接管；Tab/Shift+Tab 在单元格/文字选区/CellSelection/多块/列表/任务/引用/代码块/合并格/序号列间移动；在 `preventDefault` 后清除 `cellRangeMemory`、释放原生选区同步并重置 `cellClickAnchor`，避免刚移到的 TextSelection 被恢复成 CellSelection；末格 Tab 追加一行并聚焦首个可编辑格；工具栏与弹层内 Tab 保持原生焦点遍历。 | `retry_tab.py`：25/25；`retry_positioning.py` 中工具栏/样式菜单内 Tab 原生遍历两项。 |

## 行为变化（按验收标准）

1. **AC-1 单格文字选区工具栏**：顺序 `T▾ → 对齐▾ → B → S → I → U → 链接 → 行内代码 → A▾ → 更多 → 评论`；文本态不显示合并/拆分、单元格背景画刷和复制主按钮（复制收在“更多”）；段落样式入口只显示 T 图标+箭头，无“段落样式”文字标签；仍是表格内唯一浮动条，锚定在文字选区上方约 8px 并水平居中。
2. **AC-2 CellSelection 区域工具栏**：合并/拆分、单元格背景画刷、T▾、对齐▾、B/S/I/U、链接、行内代码、A▾、更多、评论；行/列选中时出现删除行/列；对齐与颜色/高亮状态区分“一致”与“混合”。
3. **AC-3 CellSelection 文字格式**：`tableTextFormat.ts` 把 CellSelection 展开为全部选中单元格内容范围，B/S/I/U、删除线、行内代码、字体颜色、背景高亮在单个事务内应用到所有选中文字并合并为一次撤销；段落样式仅在所有选中单元格都恰好含一个可转换块时批量应用，否则菜单禁用并显示明确原因（多子块、序号列等）。
4. **AC-4 颜色/高亮面板**：A▾ 提供 8 个字体颜色 + 16 个文字背景高亮 + “恢复默认”；单格文字选区与多格选区均可应用/清除；字体颜色与高亮为独立 mark、独立事务（各自独立撤销）；按钮/面板回显当前色或混合状态；只接受固定 token，任意 CSS 值不会进入存储。
5. **AC-5 持久化与清洗**：`TextColor`/`TextHighlight` 使用 `data-text-color`/`data-text-highlight` 符号属性，样式在 `editor.css` 中映射固定色板；`HtmlSanitizer` 仅放行并校验这两个属性，非法属性/CSS 被移除但文字保留，不依赖内联 style；保存、刷新、协作、历史、只读与 reader 角色均按同一属性渲染。
6. **AC-6 导出**：PDF 样式表加入色板规则；Word `textRun` 映射字体颜色与底纹；复制 HTML 在剪贴板副本补充等价内联样式（存储不变）；Markdown 保留文字并忽略颜色/高亮；表格结构、序号列、合并单元格、长文本导出未受影响。
7. **AC-7 段落样式菜单**：仅含既有 10 项，按飞书顺序“正文、一级标题、二级标题、三级标题、有序列表、无序列表、待办列表、代码块、分割线、引用”；不引入 Hn、高亮块、同步块；多子块禁用规则与 U-2/U-3/U-5 保持。
8. **AC-8 对齐菜单**：6 项 SVG 图标+文字（左/中/右、顶部/垂直居中/底部），移除 CSS glyph/伪图标；水平/垂直对齐仍作用于全部选中单元格，当前值高亮、混合态、Esc/键盘与撤销保留。
9. **AC-9 图标**：`TableToolIcon` 统一 24px 线性 SVG，覆盖工具栏、对齐六项、A▾、更多、合并/拆分、背景、删除/复制/剪切/均分列宽等；`BlockCursorIcon`、`InsertBlockIcon`、`BlockCursorMenu`、`TableBlockMenu` 同步更新，修正均分列宽误用 align、剪切误用 split、删除误用 delete-row 等语义错配；非表格图标未改。
10. **AC-10 既有约束**：无字号/行距、无单元格内拖拽手柄、无嵌套表格/Hn/高亮块/同步块；序号列、表头/吸顶、整表拖拽、边缘插入点、行高/列宽拖拽、合并拆分、复制粘贴均回归通过。
11. **AC-11 显隐**：可编辑表格中空光标/无选区不显示；非空文字选区或 CellSelection 显示；点击空白/标题/侧栏、离开表格、失焦、只读/阅读/历史隐藏；Esc 先关面板再清选区隐藏；点击工具栏与弹层保持选区稳定。
12. **AC-12 位置与边缘**：单格文字选区锚定选区上方（水平居中、约 8px 间距）；CellSelection 锚定选中区域矩形；上方不足翻转到下方，左右越界钳制在视口内；滚动/resize 跟随，选区滚出视口则隐藏；对齐、A▾、更多、段落样式子面板在边缘翻转并钳制，短视口限高可滚动。
13. **AC-13 Tab**：见上表；只读/历史/阅读态不修改文档；工具栏/弹层内 Tab 只遍历控件。
14. **AC-14 覆盖**：见下节脚本与证据。

## 验证命令与结果

### 1. 隔离真实浏览器 QA（独立快照/端口/库）

- 快照：`/tmp/t1_retry_table_text_qa_20261228_v2/snap`（与工作区 `web/src` 同步）；后端 `127.0.0.1:18911`，库 `zhixu_tttext_qa_v2`（`127.0.0.1:3307` root/root）；前端 `127.0.0.1:15911`；Playwright headless Chrome。验证结束后已停止这些独立服务。
- 证据根目录：`/tmp/t1_retry_table_text_qa_20261228_v2/`（`reports/*.json`、`logs/*.log`、`screenshots/*.png` 共 39 张、`reports/V1-export.{md,pdf,docx}`、`reports/docx_document.xml`、`reports/clipboard_*.html`）。

| 脚本 | 结果 | 覆盖 |
| --- | --- | --- |
| `v1_ui_ac1_ac2.py` | 43/43 通过 | AC-1/AC-2 工具栏顺序、文本态不显示区域动作与复制、T 图标、区域工具栏、混合态 |
| `v1_ac3_ac7.py` | 32/32 通过 | AC-3 CellSelection 格式与一次撤销、批量段落样式/禁用原因；AC-4 色板与独立撤销；AC-7 10 项顺序与转换 |
| `retry_positioning.py` | 40/40 通过 | AC-11 显隐/Esc/点击保持；AC-12 锚点 8px、居中、长表滚动跟随/离屏隐藏/滚回、resize、顶部翻转、底部/右侧/窄/短视口子面板翻转钳制；工具栏/菜单内 Tab 原生遍历 |
| `retry_tab.py` | 25/25 通过 | AC-13 空光标/文字选区/CellSelection/多块/列表/有序/任务/引用/代码块/合并格/序号列/末格追加行/Shift+Tab/只读/历史 |
| `retry_icons_menus.py` | 10/10 通过 | AC-9 工具栏、单元格块入口、BlockCursorMenu、InsertBlockIcon、TableBlockMenu 的 24px SVG 与语义；标题行/吸顶切换、均分列宽 |
| `v1_persist.py` | 18/18 通过 | AC-5 保存/刷新/历史版本/只读/reader/双端协作/DOM 清洗（合法保留、非法移除、文字不丢） |
| `v1_export.py` | 16/16 通过 | AC-6 复制 HTML、Markdown、PDF、Word 下载与结构（合并、序号、长文本、颜色/高亮） |
| `retry_regression.py` | 6/6 通过 | AC-10 列宽拖拽、行高拖拽、边缘插入点、合并/拆分、2×2 复制粘贴到表外段落、无控制台/页面错误 |

说明：QA 脚本中本地 dev 服务器 `/favicon.ico` 404 作为静态资源噪声被单独过滤，不计入页面错误。

### 2. 工程检查（最终代码）

| 命令 | 结果 |
| --- | --- |
| `cd web && npm run typecheck` | 通过（exit 0） |
| `cd web && npm run test:board` | 通过：36 个测试文件全部通过（含新增/更新的 `tableTextBlocks`、`tableInteractions`、`tableKeyboard` 测试） |
| `cd web && npm run build` | 通过（exit 0；仅有既有 chunk 体积提示） |
| `mvn test -q` | 通过：23 tests，0 failures，0 errors；其中 `HtmlSanitizerTest` 6 个测试通过 |

## 已知限制 / 未覆盖项

- **阅读模式既有 pageerror**：切换阅读态时会出现 `insertBefore` / `emitsOptions` 的 Vue pageerror；已在纯文本页和 V1 旧快照（15912）复现，属既有问题，本轮未修改（超出 T1 文件与范围），因此未修复。已确认阅读态下表格文字颜色/高亮仍可见、工具栏隐藏。QA 脚本以 `OBS.readmode_pageerror_preexisting` 单独记录。
- **真实操作系统 IME**：未用真实中文输入法人工验证组合输入；IME 判定有 `tableKeyboard` 单元测试覆盖，浏览器 QA 使用合成事件。真实 IME 下的 Tab/格式行为仍建议人工点验一次。
- **图标视觉**：图标为手工绘制的 24px 线性 SVG，DOM 审计（viewBox、路径互异、无 CSS glyph/emoji）与截图已确认，未与飞书做逐像素比对，线宽/尺寸可能有细微差异。
- **表内粘贴扩展**：把大于剩余行列的复制区域粘贴进表格内部单元格时，按 Tiptap 既有 `pastedCells` 规则扩展表格行列；本轮未改该语义，回归覆盖的是 2×2 区域复制到表外段落。
- **协作范围**：协作验证为同一 QA 浏览器上下文双页面实时同步，未做多设备/高延迟网络压测。
- **知识库回填**：按 AGENTS.md 应在代码统一提交后回填更新计划/更新日志；本子任务不执行外部知识库写入。
