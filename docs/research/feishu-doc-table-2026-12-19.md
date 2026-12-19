# 飞书文档《凡萨》表格功能与交互逻辑实测

- 实测日期：2026-12-19
- 实测对象：飞书云文档《凡萨》（`https://ocnhedt84ghu.feishu.cn/wiki/S3u1wesKAiFx1VkGerbcuut3nId`），用户浏览器标签页 0；标签页 1（知序）未触碰
- 实测环境：Chrome 159（macOS），视口 1652×760 CSS px，devicePixelRatio 2；通过 `/tmp/janus_ui` 常驻 CDP 中继（`cdp.mjs --index 0 eval/shot/click/drag/key/...`）操作真实页面
- 本文要回答的问题：飞书文档正文表格的插入入口、选择与光标、工具栏与菜单、行列操作、合并拆分、样式、复制粘贴/移动、键盘与编辑、撤销重做粒度到底是什么；哪些结论可直接用于定义知序正文表格的目标行为
- 目标用户与范围：仅飞书文档（docx）正文内表格；不涉及飞书多维表格、电子表格；知序侧现状由另一份子任务盘点，本文不覆盖

> 说明：文中「实测」均来自本次真实页面操作，坐标为 CSS 像素（视口左上角为原点），截图位于 `docs/research/feishu-doc-table-assets/`，以相对路径嵌入。中继进程在实测中途（约 13:29）曾一度退出，按原参数重启 `relay.mjs` 后继续（未重启 Chrome、未关闭标签页，重启后核对页面状态未变）；唯一被中断的步骤已重做。

---

## 0. 原始状态与恢复结果（实测）

**开始时**（DOM `eval` + 截图）：

- 文档正文只有 1 个表格块（顶层块仅 `block docx-table-block`），标题「凡萨」未动。
- 表格 `table.table`：17 行 × 5 列，共 85 个 `<td>`，0 个 `<th>`，无 `rowspan/colspan>1` 的合并单元格，所有单元格为空（仅零宽占位符）。
- 几何：表格 `getBoundingClientRect()` = x 566, y 237.25, w 500, h 681；`<colgroup>` 5 个 `<col width="100">`；第 0 行高 41px，其余 16 行各 40px。
- 单元格 DOM 特征：
  ```html
  <td data-block-type="table_cell" data-block-id="4400" rowspan="1" colspan="1"
      data-cell-select="true" contenteditable="true"
      class="block docx-table_cell-block table-cell-block table-cell-block-host cell-4400 table-cell-content-wrapper">
    <div class="docx-block-zero-space"><span data-zero-space="true">​</span></div>
    <div class="render-unit-wrapper">
      <div class="block docx-text-block isEmpty"> … <div class="zone-container text-editor" data-slate-editor="true" contenteditable="true"><div class="ace-line">…</div></div>
    </div>
  </td>
  ```
- 外层容器链：`table.table` ← `div.table-content-padding` ← `div.table-scrollable-content` ← `div.content-scroller` ← `div.table-block.docx-table-inner-wrapper` ← `div.block-comment` ← `div.scrollable-item` ← `div.scrollable-container`。
- 顶部保存状态：`已经保存到云端`。

![初始状态：17 行 × 5 列空表格](feishu-doc-table-assets/00-initial.png)

**结束时**（清除所有测试输入后，DOM `eval` + 截图）：

- 表格 17 行 × 5 列，`nonEmpty = 0`，无 `<th>`，无合并、无 `display:none` 隐藏单元格、无 inline style；`<colgroup>` 5×100；行高 41/40×16；rect = (566, 237, 500, 681)；顶层仅 1 个 `table-block`；`tables = 1`。
- 页面顶部显示「已经保存到云端」，滚动位置 0，无残留选区/菜单。
- 未改动文档标题、目录或其他页面。

![恢复后：空表格与“已经保存到云端”](feishu-doc-table-assets/65-final-restored-saved.png)

---

## 一、事实（实测）

### 1. 表格入口

| 入口 | 实测结果 | 证据 |
|---|---|---|
| 表格左上角图标菜单 →「在下方添加」 | 从表格内移动鼠标到左上角图标并停留约 1.2–1.5s，菜单自动弹出；「在下方添加」是子菜单，悬停后展开一个带分组标题的**插入面板**（详见下）。菜单项完整列表见 §3.1 | `03-table-icon-hover-1.5s.png`、`05-menu-submenu-add-below.png`、`56-add-below-panel.png` |
| 插入面板 | 面板位置约 (753,201,232,547)，分组：**基础**（文本、一级标题、二级标题、三级标题、有序列表、无序列表、代码块、引用、分隔线、链接）；**常用**（任务、图片、视频或文件、**表格 ▸**、分栏 ▸、高亮块、同步块、按钮 ▸、公式、模板 ▸、子文档）；**多维表格**（表格、看板、甘特图、画册、关联已有多维表格）；**数据**（电子表格、绘图、画板、思维导图、流程图、UML 图）；**团队协作**（人员、群名片、云文档、任务清单、投票、日期提醒、信息收集、日程、会议议程…）；**进阶**（网页卡片、订阅号文章、倒计时、文档小组件、HTML 块、目录导航、时间轴、文本绘图、更多小组件）；应用连接、内嵌网页 | `56-add-below-panel.png`；菜单容器 `.docx-menu-wrapper` DOM `innerText` |
| 行列数选择器（悬停「常用 → 表格」） | 弹出浮层标题「插入支持富文本的表格」，右侧计数「0 x 0」。网格为 **9 列 × 9 行 = 81 个 `<li>`**（每个 24×24，横向/纵向间距 30px，首格位于 (1010,338)）。悬停第 3 行第 4 列时计数显示「**4 x 3**」（列 × 行），高亮前 3 行 × 前 4 列共 12 格（`active` 索引 0–3,9–12,18–21） | `07-size-picker-hover-4x3.png`；`.overlay-container` 内 `<li>` 数量与 rect |
| 点击选择器（3 列 × 2 行） | 在原表格**下方**插入新表：2 行 × 3 列，`<colgroup>` 3 个 `width=100`，表宽 300px，行高首行 41 / 其余 40，首行 `tr` 类 `row--10001213 docx-table-tr first-row`；原表 17×5 不变。⌘Z 一次撤销后恢复为单表 | `57-new-table-inserted-3x2.png`；插入后两张 `table` 的 rows/cols/rect |
| 顶部栏「+」（CSS 1474,30） | 打开的是**云端新建菜单**：文档、表格、幻灯片、多维表格、问卷、思维笔记、知识库、文档应用（画板、思维导图、流程图）、上传及导入——不是向当前文档插入表格 | `47-topbar-plus-menu.png` |
| 单元格内 `/` | 弹出插入菜单 `.docx-menu-container`（位置 775,88,230,2192，带分组），共 68 个条目：基础（文本、一级标题…链接）、常用（任务、图片、视频或文件、分栏、高亮块、同步块、公式、子文档、按钮、打开超链接、创建副本、关注文档更新）、绘图/画板/思维导图/流程图/UML 图、团队协作…。**菜单中没有「表格」项**（`textContent.includes("表格") === false`），即单元格内 `/` 不能插入嵌套表格。Esc 关闭菜单但保留 `/` 文本；Backspace 可删除 `/` | `46-slash-menu-in-cell.png`；菜单 DOM 条目列表 |
| Markdown 输入建表 | 未验证（见第三节） | — |

![表格左上角图标悬停菜单](feishu-doc-table-assets/03-table-icon-hover-1.5s.png)

![插入面板（在下方添加）](feishu-doc-table-assets/56-add-below-panel.png)

![行列数选择器悬停 4 x 3](feishu-doc-table-assets/07-size-picker-hover-4x3.png)

### 2. 选中与光标

| 操作 | 实测结果 | 证据 |
|---|---|---|
| 单击单元格（空/有内容） | 进入单元格文本编辑：内部 `.zone-container.text-editor` 获得 `.text-editor-focused`，显示文本光标；空单元格左上角出现插入「+」小块手柄（`hover-block-type-icon-container` 约 24×24）。`document.activeElement` 为 `div.page-block.root-block`，由内部编辑器持有焦点 | `08-cell-click.png`；`focusTd` = 4400 |
| 双击空单元格 | 与单击一致：光标进入该单元格编辑（`focusTd=5130`，选区为空，无工具栏弹出） | `66-cell-dblclick.png`；DOM `focusTd/anchorTd` |
| 拖拽选多格 | 从 (0,0) 拖到 (3,2)：选中 4 行 × 3 列共 12 格。每个被选 `td` 加 `selected` 类，并在内部生成绝对定位 `.selected-mask`（尺寸 99×39，背景 `rgba(20, 86, 240, 0.18)` 蓝色半透明）。选区上方自动出现浮动工具栏；`window.getSelection()` 为 `" "`（不是文本选区） | `09-drag-select.png`；`td.selected` 与 `.selected-mask` 的 rect/背景色 |
| Shift+点击扩选 | 先点击 (2,1)，再 Shift+点击 (4,2)：得到 3 行 × 2 列矩形选区（6 格：x=666/766，y=349/389/429），并出现浮动工具栏。即 Shift+点击以首次点击的单元格为锚点做矩形扩选 | `53-shift-click.png`；选中单元格 rect 列表 |
| ⌘+点击 | 先点击 (5,0) 再 ⌘+点击 (7,2)：`td.selected` 为 0，焦点移到被点击的 (7,2)（block 4474）。**不支持非连续多选** | `52-cmd-click.png`；DOM 选中数与聚焦格 |
| ⌘A（单元格内） | 第一次 ⌘A：选区变为当前单个单元格（该格出现选中态，弹出工具栏）；再按一次：单元格选中态消失（`td.selected=0`，选区回到整页块级 `" "`） | `60-cmd-a-in-cell.png`、`61-cmd-a-twice.png` |
| 列选择手柄 | 表格顶部有一条 10px 高的 `.table-header-bar--col`（表格 y=237.25 时位于 y 227–237），按列拆成 100×10 的 `.table-header-wrapper`（内有 `.table-header`/`.table-header-placeholder`）。仅在鼠标悬停表格块时挂载。悬停某列手柄：整列出现浅色高亮；**单击**：选中整列（17 格），该手柄获得 `table-header table-header--selected table-header--focused`，工具栏切换为列选中工具栏（宽 715px，见 §3.2） | `25-column-handle-hover.png`、`26-column-selected.png`；`.table-header-wrapper` rect/DOM |
| 行选择手柄 | 表格左侧有一条 10px 宽的 `.table-header-bar--row`（x 556–566），按行拆成 10×行高 的 `.table-header-wrapper`。悬停高亮该行；**单击**选中整行（5 格），工具栏切换为行选中工具栏（宽 651px，含「删除行」） | `58-row-handle-hover.png`、`28-row-selected.png`；选中 5 格 DOM |
| 在列选择条上拖动 | 悬停表格使手柄出现后，在列选择条上从 col0 拖到 col2：选中 **3 整列 = 51 格**（17 行 × 3 列，3 个 header wrapper 带 selected） | `59-column-header-drag.png`；`td.selected` 计数 51、x 集合 [566,666,766] |
| 整表选中 | 未发现「全表单元格选区」的独立按钮/快捷键；鼠标悬停表格块时整张表呈浅蓝底（块级 hover 高亮），左上角图标菜单可对整表复制/剪切/删除 | `01-table-handle-hover.png`；表格 hover 背景色 |
| 选中高亮 | 单元格选区为每格 `.selected-mask` 的蓝色 `rgba(20,86,240,0.18)` 叠加；列/行手柄 hover 为浅灰/浅蓝整列（行）底色；表头激活态为 `#F2F3F5` | `09-drag-select.png`、`25-column-handle-hover.png`、`28-row-selected.png` |

![拖拽选中 4×3 区域并出现浮动工具栏](feishu-doc-table-assets/09-drag-select.png)

![列选择手柄悬停高亮整列](feishu-doc-table-assets/25-column-handle-hover.png)

### 3. 表格/单元格工具栏与菜单（完整菜单项）

#### 3.1 表格左上角图标 / 块菜单

- 图标区：`.table-menu-trigger` rect (522,209,44,30)，内含类型图标容器（`.hover-block-type-icon-container` 约 22×22）和拖拽手柄 `.universe-icon.drag-handle` rect (546,214,14,14)，**手柄 `cursor: grab`**。
- 打开方式：从表格内移动鼠标到左上角图标并停留约 1.2–1.5s 后自动弹出（实测 1.5s、2.0s 均弹出；0.8s 未弹出）；直接单击该图标两次均未打开菜单（反而把光标落到单元格）。
- 菜单容器 `.docx-menu-container` rect (523,243,230,488)，**完整菜单项（自上而下 13 项）**：

  1. 问问豆包（AI）
  2. 同步块
  3. 缩进 ▸ —— 子菜单：**增加缩进 / 减少缩进**（`panel-submenu-item no-click-action`）
  4. 剪切
  5. 复制
  6. 删除（`delete-item`）
  7. 分享
  8. 保存为模板
  9. 复制链接
  10. **标题行**（开关，初始关闭）——开启后首行吸顶（见 §6）
  11. **标题列**（开关，初始关闭）——开启后首列成为表头列（见 §6）
  12. **均分列宽**
  13. 在下方添加 ▸ —— 打开 §1 的插入面板

- 证据：`01-table-handle-hover.png`、`03-table-icon-hover-1.5s.png`、`04-menu-submenu-indent.png`、`05-menu-submenu-add-below.png`；菜单 DOM 项文本/坐标（含 switch 元素 `ud__switch ud__switch-sm`）。
- Esc 行为：按 Esc 两次后该菜单仍留在 DOM 且可见，点击页面空白 (1400,650) 后关闭。

![表格块菜单（缩放前的首屏）](feishu-doc-table-assets/01-table-handle-hover.png)

![块菜单「缩进」子菜单](feishu-doc-table-assets/04-menu-submenu-indent.png)

#### 3.2 选区浮动工具栏（按选中类型）

所有浮动工具栏都是 `.docx-menu-container`（高 40px，位于选区上方，随选区位置水平居中或对齐）。实测 4 种形态：

**A. 单元格区域选区（4 行 × 3 列，宽 610px，位于 (411,182,610,40)，共 13 项）**：顺序与 hover 提示（`ud__tooltip toolbar-button-tooltip`）如下：

| # | 按钮/图标 | 提示/行为 | 子菜单或浮层 |
|---|---|---|---|
| 1 | 问问豆包（带文字，宽 88） | AI | — |
| 2 | 合并单元格（虚线格图标，24×24） | tooltip「合并单元格」；合并后变为「拆分单元格」 | — |
| 3 | 画刷图标（24×24） | 打开浮层「**单元格背景颜色**」：2 行 × 8 列共 **16 色块** + 「恢复默认」按钮（面板 rect 462,226,230,142） | 见 §6 |
| 4 | T ▾（44×24） | 文本/段落样式子菜单（宽 230）：**正文、一级标题、二级标题、三级标题、其他标题、有序列表、无序列表、任务、代码块** | `15-toolbar-textstyle-submenu.png` |
| 5 | 对齐 ▾（44×24） | 对齐子菜单（6 项）：**左对齐、居中对齐、右对齐、顶部对齐、垂直居中、底部对齐** | `14-toolbar-align-submenu.png` |
| 6 | B | tooltip「粗体 (⌘ + B)　Markdown: **文本** 空格」 | — |
| 7 | S | tooltip「删除线 (⌘ + Shift + X)　Markdown: ~~文本~~ 空格」 | — |
| 8 | I | tooltip「斜体 (⌘ + I)　Markdown: *文本* 空格」 | — |
| 9 | U | tooltip「下划线 (⌘ + U)　Markdown: ~文本~ 空格」 | — |
| 10 | `</>` | tooltip「代码 (⌘ + Control + C)　Markdown: `代码`」 | — |
| 11 | A ▾（44×24，`hot-area-unique`） | 悬停打开浮层（rect 729/795,226,230,202）：**字体颜色** 8 个色块 + **背景颜色** 16 个色块 + 「恢复默认」 | `13-font-bg-highlight-popup.png`、`45-font-color-applied.png` |
| 12 | 四宫格图标 ▾（24×24） | 子菜单：**复制链接、飞书内搜索、网页搜索、保存为模板** | 菜单 DOM `(949,227,230,144)` |
| 13 | 纸飞机/箭头图标（24×24） | tooltip「分享」 | — |

**B. 单元区域选区（2 行 × 2 列，宽 642px，位于 (345,182,642,40)，共 14 项）**：与 A 相同，但在「分享」之后多出第 14 项「**评论**」（`.comment-item`，tooltip「评论 (⌘ + ⌥ + M)」，位于 (955,190,24,24)）。A（4×3）中未见此项；「评论」按钮出现的具体条件（是否因选区含文本内容或选区尺寸）**未确定**。

**C. 列选中工具栏（单击列选择手柄，宽 715px，位于 (313,174,715,40)，共 16 项）**：
`问问豆包`、**设置为标题列**（`.table-set-header-column-button`，tooltip「设置为标题列」）、合并单元格、背景色、T▾、对齐▾、B、S、I、U、`</>`、A▾、更多▾、分享、评论（⌘+⌥+M）、**删除列**（`.table-remove-button`，tooltip「删除列」）。

**D. 行选中工具栏（单击行选择手柄，宽 651px，位于 (569,307,651,40)，共 14 项）**：
`问问豆包`、合并单元格（tooltip「合并单元格」）、背景色、T▾、对齐▾、B、S、I、U、`</>`、A▾、更多▾、分享、**删除行**（`.table-remove-button`，tooltip「删除行」）。
注意：行选中工具栏**没有**「设置为标题行」按钮；标题行开关只在 §3.1 块菜单中（列选中工具栏则有「设置为标题列」）。

> 没有出现的常见表格工具（实测全部菜单/工具栏/子菜单均无入口）：插入行/列按钮、删除列/行（仅行列选中态出现）、边框设置、单元格内边距、字号/字体、表头列吸顶、序号列、公式、表格样式主题。行/列插入使用表格边缘的悬停「+」（见 §4）。

![浮动工具栏（选区上方）](feishu-doc-table-assets/10-toolbar-tooltip-sample.png)

![列选中后的完整工具栏](feishu-doc-table-assets/26-column-selected.png)

![文本样式子菜单](feishu-doc-table-assets/15-toolbar-textstyle-submenu.png)

![对齐子菜单](feishu-doc-table-assets/14-toolbar-align-submenu.png)

#### 3.3 右键菜单

- 在空单元格 (4,1) 右键：页面**没有**渲染自定义右键菜单（DOM 中无 `.docx-menu-container` 或其他高度可疑浮层）；右键后光标进入该单元格文本编辑（`focusTd` 变为该格）。截图 `20-cell-rightclick.png`。
- 在已拖选的 3 行 × 2 列选区上右键：同样无 DOM 自定义菜单；原选区保留（`td.selected` 仍为 6 格），工具栏仍在，光标视觉落在被右击的单元格内。
- 说明：Chrome 的系统原生右键菜单不会出现在 `Page.captureScreenshot` 中，因此本结论只确认「页面未渲染自定义右键菜单」；系统菜单是否被页面 `preventDefault` 未从截图确认。

### 4. 行列操作

| 操作 | 入口与交互 | 实测结果 | 证据 |
|---|---|---|---|
| 插入行 | 悬停表格**左边缘任一行边界**：每行左侧有 `.row-insert-wrapper`（x=542，宽 16）内含 `.table-insert-hotzone.docx-row`（19×15）与 3×3 圆点 `.table-insert-point.docx-row`；悬停时出现蓝色 `⊕`（`.add-line-icon-hotzone` 32×30，图标 24×22 位于 (541,338)）、横贯表格的蓝色指示线，tooltip「**插入行**」。点击即在指示线位置插入一行 | 在 y=349（第 1、2 行之间）点击：行数 17→18，新行位于索引 2，5 个新单元格 ID（4584/4586/4588/4590/4592），行高 40；⌘Z 一次撤销恢复 17 行与原 ID | `21-row-insert-hover.png`、`22-row-inserted.png` |
| 插入列 | 悬停表格**上边缘任一列边界**：`.table-insert-hotzone.docx-col`（15×19，y 210–229）与 `.table-insert-point.docx-col`；悬停出现蓝色 `⊕`（22×24 位于 (655,212)）、纵向蓝色指示线，tooltip「**插入列**」。点击即在指示线位置插入一列 | 在 col0/col1 边界点击：列数 5→6，新列插在索引 1（新 ID 4594），每行 6 格，新列宽 100，表宽 500→600；⌘Z 一次撤销恢复 5 列 | `23-col-insert-hover.png`、`24-col-inserted.png` |
| 删除行 | 行选择手柄单击选中整行 → 浮动工具栏右侧垃圾桶「删除行」 | 17→16 行（删除行 2：4420–4428），选区清空；⌘Z 恢复 17 行（恢复后该行 block ID 重新生成 4628–4636，内容为空） | `28-row-selected.png`、`29-row-deleted.png`；行数与 ID 列表 |
| 删除列 | 列选择手柄单击选中整列 → 浮动工具栏「删除列」 | 5→4 列（删除列 1：4402 及其内容），`colgroup` 变 4×100，表宽 500→400；⌘Z 恢复 5 列且**内容恢复**（新列 ID 4638，原「B1 / B1-2」文本恢复） | `30-column1-selected.png`、`31-column-deleted.png`；撤销后行 0 文本 |
| 拖拽调整列宽 | 悬停列右边界：出现 `.resizer-line-hotzone.visible.draggable-btn`（10×712）与 2px 的 `.resizer-line`（x=664，纵贯表格） | 拖边界 100→150：`colgroup` 变 `["150","100","100","100","100"]`，表宽 500→550，其余列不变；向左猛拖被钳制到**最小 50px**（`["50",...]`，表宽 450）；⌘Z 每步一次（150→100） | `32-col-resize-hover.png`、`33-col-resized.png`、`34-col-min-width.png` |
| 拖拽调整行高 | 悬停行边界（y=349，单元格内）光标为 `text`，未发现任何横向 resizer 元素 | **不支持手动拖行高**；行高随内容自动增高/回落（见下） | DOM 查询 `resizer|line|handle|row` 无结果、`cursor:"text"` |
| 行高自适应 | 单元格内出现多段文本时行自动变高 | 第 0 行 1 段文字时 41/40px；某格两段（B1 / B1-2）时该行 72px；合并 3 行文本后 103px；Delete 清空后 72→41px | `18-cell-enter-newline.png`、`62-merge-with-content.png`、`41-delete-key-clears-range.png` |
| 拖动整表移动 | 块菜单左侧的 `.universe-icon.drag-handle`（(546,214,14,14)，`cursor: grab`） | 仅验证手柄存在与 grab 光标；未执行拖动落点（避免改动文档结构，见未验证） | `03-table-icon-hover-1.5s.png`；`getComputedStyle(...).cursor` = `grab` |
| 行列拖动排序 | 未发现行/列拖拽排序手柄或提示 | 实测未见入口 | 全部工具栏/菜单项与手柄 DOM |

![悬停行边界出现“插入行”⊕与蓝色指示线](feishu-doc-table-assets/21-row-insert-hover.png)

![悬停列边界出现“插入列”](feishu-doc-table-assets/23-col-insert-hover.png)

![列宽拖拽到 150px](feishu-doc-table-assets/33-col-resized.png)

![列宽最小 50px](feishu-doc-table-assets/34-col-min-width.png)

### 5. 合并 / 拆分单元格

| 场景 | 实测结果 | 证据 |
|---|---|---|
| 入口与选区要求 | 选中连续矩形区域（拖拽、Shift+点击、行列选中）后，浮动工具栏第 2 个按钮「合并单元格」可用；支持 4 行×3 列、1 行×2 列等矩形；非连续选区本就不支持（⌘+点击不扩选） | `09-drag-select.png`、`52-cmd-click.png` |
| 合并空 4×3 区域 | 首格 `4400` 变为 `rowspan="4" colspan="3"`，rect 300×161（161 = 41+40+40+40）；被并入的 8 个格仍留在各自行的 DOM 中，但 `display: none`；表格行数仍 17、`<td>` 总数仍 85；工具栏第 2 按钮变为「拆分单元格」（tooltip 同步变化） | `16-merged-4x3.png`、`26-column-selected.png` 同款图标；`getComputedStyle(td).display`、span 属性 |
| 拆分（空区域合并后） | 点击「拆分单元格」：85 个 td 全部恢复 `display: table-cell`，无 `rowspan/colspan>1`，列宽恢复 100×5，原 12 格选区仍保持选中 | `17-split-back.png`；DOM 计数 |
| 合并带文本的单元格 | 合并第 0 行 col0「A1」与 col1「B1 / B1-2」：结果格 `5065` `colspan="2"`、宽 200、行高由 72 变 **103**；格内 `.ace-line` 依序为 `["A1","B1","B1-2"]`（两格文本按顺序拼成多段，不丢字、不加分隔符）；被并入的 `5067` 变 `display:none` | `62-merge-with-content.png`；行高与 `.ace-line` 文本 |
| 拆分带文本的合并格 | 拆分后两格各宽 100；**全部文本留在左侧原格**（`["A1","B1","B1-2"]`），右格为空；行高仍 103 | `63-split-with-content.png`；两格 `.ace-line` |
| 撤销粒度 | 拆分 → ⌘Z 回到合并态；合并 → ⌘Z 回到两个原始格且文本恢复原始分布（A1 在 5065，B1/B1-2 在 5067），行高回到 72 | 连续 2 次 ⌘Z 后的行 0 单元格数据 |
| 部分合并 / L 形合并 | 未验证（见第三节） | — |

![合并带内容单元格（colspan=2，文本合并为三段）](feishu-doc-table-assets/62-merge-with-content.png)

![拆分后文本全部留在左格](feishu-doc-table-assets/63-split-with-content.png)

### 6. 样式

| 样式能力 | 入口 | 实测结果（DOM/计算样式） | 证据 |
|---|---|---|---|
| 单元格背景色 | 浮动工具栏画刷图标 → 浮层「单元格背景颜色」 | 浮层 `.toolbar-highlight-panel`（230×142）：2 行 × 8 列共 16 色块：第一行 `#FFFFFF`（默认，选中态）、`rgba(239,240,241,.6)`、`rgb(253,226,226)`、`rgb(254,234,210)`、`rgb(255,255,204)`、`rgb(217,245,214)`、`rgb(225,234,255)`、`rgb(236,226,254)`；第二行 `rgba(222,224,227,.7)`、`rgba(187,191,196,.5)`、`rgb(251,191,188)`、`rgb(254,212,164)`、`rgb(255,252,163)`、`rgb(183,237,177)`、`rgb(186,206,253)`、`rgb(205,178,250)`；底部「恢复默认」。点击浅红后，12 个选中 `td` 均写入 inline `background-color: var(--ccmtoken-doc-highlightcolor-bg-red-soft)`（计算值 `rgb(254,241,241)`）；⌘Z 一次撤销清除全部 12 格 | `11-bg-color-popup.png`、`12-bg-color-applied.png`；`td.getAttribute("style")` |
| 文字颜色 | A ▾ 浮层「字体颜色」 | 8 色：默认 `rgb(31,35,41)`、灰 `rgb(143,149,158)`、红 `rgb(216,57,49)`、橙 `rgb(222,120,2)`、黄 `rgb(220,155,4)`、绿 `rgb(46,161,33)`、蓝 `rgb(36,91,219)`、紫 `rgb(100,37,208)`。点击灰色后，选中格内文本被包进 `span.textHighlight.textHighlight-gray-text…`，计算色 `rgb(100,106,115)` | `13-font-bg-highlight-popup.png`、`45-font-color-applied.png` |
| 文字背景高亮 | A ▾ 浮层「背景颜色」 | 16 色（同单元格背景色板的两行浅/深色系）。应用后在文本 span 上加 `text-highlight-background text-highlight-background-yellow-light-bg`（计算背景 `rgba(255,246,122,0.8)`）；**文字颜色与文字背景高亮各占一个独立撤销步骤**（实测两次 ⌘Z 分别去掉文字颜色、再去掉背景高亮） | `45-font-color-applied.png`；span class 与计算样式、两次撤销后 DOM |
| 加粗/删除线/斜体/下划线 | 工具栏 B / S / I / U | 均作用于选中格内文本 span 的 inline style：`font-weight:bold`、`text-decoration: line-through`、`font-style:italic`、`text-decoration: underline line-through …`；每点一个按钮为独立撤销步骤（连点 4 个后 4 次 ⌘Z 逐一恢复） | `44-text-styles-range.png`；`.ace-line span` 的 style |
| 行内代码 | 工具栏 `</>` | 在文本 span 内再包一层 `<span spellcheck="false">`；独立撤销步骤 | `44-text-styles-range.png`；span 嵌套结构 |
| 水平对齐 | 对齐▾ 子菜单「左对齐 / 居中对齐 / 右对齐」 | 点击「居中对齐」后，每个选中格的内部 `.zone-container.text-editor` 写入 inline `text-align: center`（属于**单元格内段落对齐**，不是 td 的 text-align；未选格无 style） | `14-toolbar-align-submenu.png`；`td[4400] .text-editor` style |
| 垂直对齐 | 对齐▾ 子菜单「顶部对齐 / 垂直居中 / 底部对齐」 | 点击「垂直居中」后，每个选中 `td` 写入 inline `vertical-align: middle`（默认 `top`）；独立撤销步骤 | `14-toolbar-align-submenu.png`；`td.getAttribute("style")`、`getComputedStyle(td).verticalAlign` |
| 单元格内段落样式 | 工具栏 T ▾ 子菜单 | 子菜单项：正文、一级标题、二级标题、三级标题、其他标题、有序列表、无序列表、任务、代码块。选区应用「一级标题」后，选中格内部块类由 `docx-text-block` 变为 `docx-heading1-block`；⌘Z 一次撤销恢复 | `15-toolbar-textstyle-submenu.png`；`td .block` className |
| 表头行 + 首行吸顶/冻结 | 块菜单「标题行」开关（列选中工具栏无此按钮；行选中工具栏无此项） | 开启后：`table` 类变 `table header-row`；DOM 被拆为两张 table——① `table.sticky-row-wrapper` 只含 1 行表头（`tr.sticky-row.first-row`，单元格多出 `sticky-cell-vert`，背景 `rgb(242,243,245)`，字重 500）；② `table.table.header-row` 含其余 16 行且 `padding-top: 72px`。滚动测试（滚轮 350px，滚动容器 `.bear-web-x-container` scrollTop=350）：sticky 表头 rect y 由 237 变为 90（吸在视口顶部导航下方），主表 y 变为 −113 → **实现首行吸顶/冻结**。⌘Z 一次撤销恢复单表 17 行 | `49-header-row-sticky-scrolled.png`；两张 table 的类名/rect/`padding-top`、滚动前后 y |
| 表头列 | 块菜单「标题列」开关；或列选中工具栏「设置为标题列」 | 开启后 `table` 类变 `table header-column`；第 0 列单元格背景 `rgb(242,243,245)`、字体 `font-weight:500`（普通列 400）；**未生成任何 sticky 元素**（列不冻结、不吸顶）。⌘Z 一次撤销恢复 | `27-header-column-set.png`、`51-header-column-set.png`；table class、单元格样式、sticky 查询为空 |
| 均分列宽 | 块菜单「均分列宽」 | 先把首列拖到 150（表宽 550），点「均分列宽」后 5 列各 110（按当前表宽均分，不是回到 100）；⌘Z 一次撤销回 `[150,100,100,100,100]`，再撤销回 `[100×5]` | `50-equalize-columns.png`；colgroup width |
| 边框 | 未见入口 | 工具栏、块菜单、子菜单、右键中均未发现边框设置 | §3 菜单全量 DOM |
| 表格整体样式/主题/斑马纹/紧凑模式 | 未见入口 | 实测未见 | §3 |
| 序号列/自动编号列 | 未见入口 | 实测未见（仅「有序列表」是单元格内段落样式） | `15-toolbar-textstyle-submenu.png` |
| 字号/字体 | 未见入口 | 表格工具栏无字号/字体控件（B/S/I/U/代码/颜色/对齐/块样式之外无 T 字号菜单） | §3.2 全部 13/14/16 项 |
| 暗色模式 | 未验证 | 未切换系统/页面主题测试 | — |

![单元格背景色浮层](feishu-doc-table-assets/11-bg-color-popup.png)

![字体颜色 + 背景颜色浮层](feishu-doc-table-assets/13-font-bg-highlight-popup.png)

![标题行开启后滚动：首行吸顶在顶部](feishu-doc-table-assets/49-header-row-sticky-scrolled.png)

![标题列开启（首列灰底加粗，无吸顶）](feishu-doc-table-assets/51-header-column-set.png)

### 7. 复制粘贴 / 移动 / 删除

> **验证方式限制（实测）**：通过本中继发送 `⌘C` / `⌘V` 只派发 `keydown`，浏览器没有触发原生 `copy`/`paste` 事件（页面挂 `copy/cut/paste` 捕获监听后，按 ⌘C 记录为 `[]`；`pbpaste` 为空；按 ⌘V 只有 `keydown metaKey`，无 `paste` 事件、单元格无变化）。因此本节复制/粘贴/剪切使用：块菜单「复制/剪切」（会真实写入系统剪贴板，读回验证）、`document.execCommand('copy'|'cut')`、以及读取真实剪贴板后派发 `ClipboardEvent('paste', {clipboardData})` 合成事件来验证页面粘贴逻辑。真实键盘 ⌘C/⌘V/⌘X 属于**未验证**（见第三节）。

| 操作 | 实测结果 | 证据 |
|---|---|---|
| 块菜单「复制」整表（无选区） | 在隐藏 textarea `.docx-selection-hidden-textarea` 上触发 copy 事件，写入 `text/plain` 与 `text/html`。`text/plain` 为按格逐段换行拼接：`"A1\nB1\nB1-2\n\n\n\n中文测试\n…"`（97 字符，空单元格也占换行）；`text/html` 为带 `<meta charset="utf-8"><div data-page-id="…" data-lark-html-role="root" data-docx-has-block-data="true">` 的整表文档 HTML | `36-table-menu-copy.png`；`navigator.clipboard.readText()` 与 copy 事件 `clipboardData` |
| 复制选区（2×2：A1 / B1+B1-2 / 中文测试 / 空） | 拖选 2×2 后执行 copy：`text/plain` = `"A1\nB1\nB1-2\n中文测试\n"`；`text/html` 为 `<table class="ace-table" data-ace-table-col-widths="100;100" style="border:none;border-collapse:collapse;table-layout:fixed;width:500px;">…`（含 `colgroup`、`td colspan="1" rowspan="1"`） | `39-range-copy.png`；剪贴板 HTML 片段 |
| 粘贴 2×2 选区到单元格 (8,0) | 以光标在 (8,0) 的页面状态派发合成 paste：从 (8,0) 起铺开 2×2 —— (8,0)=A1、(8,1)=B1/B1-2、(9,0)=中文测试、(9,1)=空；表格仍 17×5，其余格不变；⌘Z 一次撤销清空 | `40-range-paste-2x2.png`；粘贴后 (8,0)(8,1)(9,0) 文本 |
| 粘贴整表（17 行）到表格内 | 光标在 (4,0) 时派发整表剪贴板 paste：表格由 17 行扩为 **21 行 × 5 列**——原第 0–3 行保留，复制表的 17 行从第 4 行开始覆盖原 4–16 行，并新增 17–20 行；⌘Z 一次撤销恢复 17×5 | `37-synthetic-paste-range.png`；逐行 ID/文本 |
| 粘贴纯文本 TSV `"P1\tP2\nQ1\tQ2"` 到单元格 | 只在**一个单元格**内插入两段文本：`["P1        P2","Q1        Q2"]`（制表符渲染为空格），**不会拆成多格**；⌘Z 恢复为空 | `38-synthetic-paste-tsv.png`；格内 `.ace-line` |
| 剪切选区（2×2） | 拖选 2×2 后 cut：剪贴板内容与 copy 相同；4 格内容被清空，表格仍 17×5；⌘Z 恢复内容 | `42-cut-range.png`；cut 后与撤销后单元格文本 |
| Delete 键清空选区 | 选中 2×2（含内容）按 Delete：4 格内容清空、结构 17×5 不变、选区保留、行高 72→41 自动回落；⌘Z 恢复内容与行高 72 | `41-delete-key-clears-range.png`；清空前后行高 |
| 块菜单「剪切」整表 | 表格块被移除（`tables=0`），剪贴板写入整表纯文本（97 字符）；⌘Z 一次撤销恢复 17×5 及内容 | `55-table-cut.png` |
| 块菜单「删除」整表 | 表格块被移除（`tables=0`，页面无 A1 文本）；⌘Z 一次撤销恢复 17×5 及内容（A1、B1/B1-2、中文测试均恢复） | `54-table-deleted.png` |
| 拖动表格移动 | 未验证（仅确认拖拽手柄存在且为 grab 光标） | — |

![删除整表后（可撤销恢复）](feishu-doc-table-assets/54-table-deleted.png)

![2×2 区域粘贴到 (8,0)](feishu-doc-table-assets/40-range-paste-2x2.png)

### 8. 键盘与编辑

| 按键/行为 | 实测结果 | 证据 |
|---|---|---|
| Tab | 在 (0,0) 输入 "A1" 后按 Tab：焦点从 4400 移到下一格 4402（同行右侧）；表格内不插入制表符。**注意：未测试最后一格按 Tab 是否自动加行** | `focusTd` 4400→4402；`t1_focus.js` |
| Shift+Tab | 在 4402 第二段按 Shift+Tab：焦点回到前一格 4400 | `focusTd` 4402→4400 |
| Enter | 在单元格内按 Enter：**在当前格内新建一个段落块**（`blocks` 由 1 个 `docx-text-block` 变 2 个，`.ace-line` 为 ["B1","B1-2"]），焦点留在同一格，不跳到下一格；该行行高 40→72 | `18-cell-enter-newline.png`；块/行文本与行高 |
| 方向键 | 在 4400（"A1"）按 End（offset=2）后：↓ 到 4410（下一行同列）、再 ↓ 到 4420、↑ 回 4410；在空单元格 4410 按 ← 跳到 4408（上一行行尾，按阅读顺序回绕）、→ 回到 4410。即光标到格边界后方向键跨格移动 | 连续按键后 `focusTd/anchorTd` 序列 |
| 空单元格光标 | 单击空单元格：光标出现在左上角，内容为 `.docx-block-zero-space` 占位 + 空 `.ace-line`；行内出现「+」插入手柄 | `08-cell-click.png` |
| 中文输入 | `Input.insertText("中文测试")`：文本正确写入并在格内渲染（span 作者类 `author-137…`）；Backspace 可删除字符 | `19-chinese-and-arrow.png`；`td[4410] .ace-line` HTML |
| Esc | ① 单元格编辑中按 Esc：退出单元格编辑，格内文本被整体选中（截图显示「中文测试」蓝底高亮，右下角字数「4 字」）；② `/` 菜单打开时按 Esc：菜单关闭（`menuOpen=0`），`/` 文本保留；③ 表格块菜单按 Esc 两次仍可见，需点击空白关闭 | `19-chinese-and-arrow.png`；菜单 DOM 计数 |
| Backspace | 在 `/` 后按 Backspace：删除 `/`，单元格恢复空（仅零宽占位） | 单元格 HTML 恢复为 `<span data-string="true" data-enter="true">​</span>` |
| ⌘A | 见 §2：第一次选中当前格，第二次取消格选区 | `60-cmd-a-in-cell.png`、`61-cmd-a-twice.png` |

![Enter 在单元格内换行（同格两段，行高变 72）](feishu-doc-table-assets/18-cell-enter-newline.png)

### 9. 撤销 / 重做粒度（实测）

- 快捷键：`⌘Z` 撤销、`⌘⇧Z` 重做。重做实测：Delete 清空区域 → ⌘Z 恢复 A1 → ⌘⇧Z 再次清空 → ⌘Z 再恢复（`r0c0` 依次为 `"" → "A1" → "" → "A1"`，行数始终 17）。
- 实测粒度（均为一次 ⌘Z 的效果）：
  - 插入行 / 插入列：1 步（新行/列被移除，恢复原 ID）
  - 删除行 / 删除列：1 步（恢复行/列及内容；block ID 会重新生成）
  - 列宽拖拽：每完成一次拖拽 1 步（150→100）；最小宽拖拽同理
  - 均分列宽：1 步（回到上一组列宽），与之前列宽拖拽各自独立
  - 合并：1 步；拆分：1 步（拆分后再撤销回到合并态，再撤销回到合并前）
  - 单元格背景色（同时作用于 12 个选中格）：1 步
  - 文字颜色、文字背景高亮：各 1 步（分别独立）
  - 加粗 / 删除线 / 斜体 / 下划线 / 行内代码：每个按钮各 1 步（5 步逐一撤销）
  - 水平居中 / 垂直居中：各 1 步
  - 段落样式（一级标题）：1 步
  - 标题行 / 标题列：各 1 步
  - 连续文字输入：两次 `insertText`（"aa" 间隔 0.4s "bb"）合并为 **1 步**（一次 ⌘Z 后 `aabb → 空`）
  - Delete 清空选区：1 步（4 格内容 + 行高一起恢复）
  - 粘贴区域 / 粘贴整表 / 剪切区域：各 1 步
  - 删除整表 / 剪切整表 / 删除新插入的表格：各 1 步
  - 块菜单撤销纪律：撤销删除/剪切后 block ID 变化（DOM 中是重建的节点），但可见内容一致。

### 10. 其它交互细节

- 悬停反馈：
  - 鼠标进入表格块：整张表加浅蓝 hover 底（`01-table-handle-hover.png`）。
  - 悬停列选择条：整列浅色高亮（`25-column-handle-hover.png`）；悬停行选择条：整行高亮（`58-row-handle-hover.png`）。
  - 悬停单元格：该格段落左侧出现小块拖拽/类型手柄（`.hover-drag-icon-wrapper` 28×26，位于 (630,436) 附近）。
  - 表格左缘每行边界、上缘每列边界常驻 3×3 小圆点（`.table-insert-point`）；悬停边界时升级为蓝色 ⊕ 和蓝色指示线（行/列插入）。
  - 列右边界悬停出现 2px 纵向 `.resizer-line`。
- 表格宽度：插入的新表默认列宽 100px、行高 40px，**表宽 = 列数 × 100**（3 列=300、5 列=500），不随正文容器宽度拉伸；拖宽某列只增加总宽；「均分列宽」在保持总宽的前提下等分（550/5=110）。
- 滚动时表头：仅「标题行」开启时首行吸顶（独立 `sticky-row-wrapper` 表）；未开启时随页面滚走。
- 选中态遮挡：`.selected-mask` 覆盖在单元格上方（`pointer-events:none`），底色为蓝色 18% 透明；实际单元格背景色写在 `td` 的 inline style 上，不受遮挡影响。
- 表格首行首列样式：默认无表头；开启标题行/标题列后为 `#F2F3F5` 底 + 字重 500。
- 表格块级操作（复制/剪切/删除/复制链接/保存为模板/分享/同步块/缩进）在左上角图标菜单中；单元格级操作在选区浮动工具栏中；两者职责分离。
- 字数统计：选区/文本被选中时页面右下角出现「N 字」（如 Escape 后选中格内文本显示「4 字」、整列选中显示「5 字」）。
- 新表插入后首行 `tr` 带 `first-row` 类；行都有 `.docx-table-tr` 类。

---

## 二、推断（有来源支持，但非直接实测）

1. **正文 `/` 菜单存在表格入口（推断）**：`/` 菜单在单元格内与「在下方添加」插入面板共用大量分组（基础/常用/协作/进阶等），而插入面板的「常用」含「表格 ▸」+ 9×9 选择器；单元格内 `/` 缺「表格」应是因为不支持嵌套表格。因此正文空段落输入 `/` 很可能出现「表格」入口并复用同一 9×9 选择器。**需在正文空段落补测确认**。
2. **Markdown 输入建表（推断，置信度低）**：工具栏各文字按钮 tooltip 都给出 Markdown 语法提示（`**文本**`、`~~文本~~`、`*文本*`、`~文本~`、`` `代码` ``），说明飞书文档编辑器支持 Markdown 快捷输入；但表格的 Markdown 竖线语法是否受支持未在本次实测出现任何提示，不能据此假定支持。
3. **行/列删除的撤销恢复是「重建节点」**：删除行列或剪切后撤销，可见内容恢复但 `data-block-id` 会变化（实测列删除恢复后 4402→4638、行删除恢复后 4420→4628）。推断这是文档模型按块重建的结果，对用户无感，但做自动化断言（按 block-id 比对）时会误判。
4. **「评论」按钮出现条件与选区内容有关（推断）**：4×3 选区（含文本）工具栏无评论，2×2（含文本）、整列、整行都有评论；可能与工具栏宽度/选区跨度或权限有关，未定论。
5. **对知序正文表格的范围建议（判断，供产品经理参考）**：
   - 第一优先级（高价值、交互明确、本次有完整证据）：拖拽/Shift 扩选的矩形区域选择 + 蓝色选中遮罩；选区浮动工具栏（合并/拆分、单元格背景色、段落样式、对齐、B/S/I/U/代码、文字色/高亮、更多）；行列选择手柄（左/上 10px 条，单击选整行/整列，支持沿条拖选多列）；边缘悬停「+」插入行/列；列宽拖拽（含最小 50px）；标题行（含首行吸顶）+ 标题列；「均分列宽」；合并/拆分（文本拼接规则与拆分后文本留左格）；⌘Z/⌘⇧Z 的分步粒度；Tab/Shift+Tab、Enter 换段、方向键跨格。
   - 第二优先级：整表块菜单（复制/剪切/删除/在下方添加/缩进/同步块）与剪贴板互操作（HTML 表格 `ace-table` 复制、粘贴到单元格按格铺开、纯文本粘贴只进单格）；新表默认 100px 列宽/40px 行高；行高随内容自增、删除后回落。
   - 明确不建议首期做（飞书文档表格本身就没有或本次未见）：边框设置、字号/字体、表格主题/斑马纹、序号列、列冻结吸顶、右键自定义菜单、非连续多选、行高拖拽、行/列拖拽排序。
6. **复制格式可互操作（推断）**：选区复制的 HTML 是标准 `<table class="ace-table">`，粘贴到别处或其他富文本编辑器大概率可还原为表格，但跨应用粘贴未验证。

---

## 三、未验证（及原因）

| 项 | 原因 |
|---|---|
| Markdown 输入建表（`| a | b |` 等） | 文档正文除表格外无其他文本块；为避免改动正文结构，未在正文新建段落测试；单元格内无表格项 |
| 正文 `/` 菜单的完整条目及是否含「表格」 | 同上，未在正文空段落触发 `/`（仅在单元格内实测） |
| 双击**有文本**的单元格（是否选中词/进入编辑） | 仅实测双击空单元格（行为同单击）；避免在文档中保留文本再做双击 |
| Tab 在最后一格是否自动新增一行；Enter 在最后一格/选中多格时的行为 | 未在表尾/多选区实测，避免再改行数 |
| Shift+Enter 等其它组合键 | 未测 |
| 拖动整表移动（落点、排序、是否可撤销） | 实际拖放会改动文档块顺序；仅确认拖拽手柄存在且 `cursor: grab` |
| 行/列拖拽排序 | 未发现手柄，未操作 |
| 部分合并（L 形、合并后再与相邻格合并） | 未测；只测了完整矩形合并与拆分 |
| 真实键盘 ⌘C/⌘V/⌘X | 中继 `key` 只触发 keydown，浏览器未派发原生 copy/paste 事件；已改用块菜单/execCommand/合成 ClipboardEvent 验证页面逻辑。真实键盘路径待人工或带 `commands` 的 CDP 验证 |
| 真实中文输入法组合过程（compositionstart/update/end） | 仅用 `Input.insertText` 提交「中文测试」，未模拟 IME 组合态 |
| 浏览器原生右键菜单内容 | `Page.captureScreenshot` 不含 OS 原生菜单；只确认页面未渲染自定义菜单 |
| 分享、保存为模板、同步块、缩进、复制链接、飞书内搜索、网页搜索、问问豆包、评论 | 仅确认菜单项存在、层级与位置（缩进/更多展开过子菜单）；未点击执行（避免产生外部分享/模板/评论等副作用） |
| 「评论」按钮在 4×3 选区为何不出现 | 只记录两种工具栏目测差异，未确定触发条件 |
| 暗色模式下的表格样式 | 未切换主题 |
| 超大表格（>9×9）如何插入及性能 | 选择器最大 9×9；其它入口未测；未做性能测试 |
| 粘贴到部分选区、跨表格/跨文档粘贴、从外部 Excel 粘贴 | 未测 |
| 整表选中快捷键/入口 | 未发现，未穷尽所有快捷键 |

---

## 四、飞书能力清单表

| 能力 | 入口 | 交互规则（实测） | 是否实测 | 证据（截图 / DOM·坐标） |
|---|---|---|---|---|
| 插入表格 | 表格块菜单「在下方添加」→ 常用 → 表格 ▸ → 9×9 网格选择器；或块菜单的插入面板 | 悬停「表格」出现 9×9 选择器，计数「列 x 行」，最大 9×9；点击后在表格下方插入新表；默认列宽 100px、行高 40px、表宽=列数×100 | 是 | `56-add-below-panel.png`、`07-size-picker-hover-4x3.png`、`57-new-table-inserted-3x2.png` |
| 单元格内 `/` 插入菜单 | 单元格内输入 `/` | 打开 68 项插入菜单；**不含表格**；Esc 关闭保留 `/` | 是 | `46-slash-menu-in-cell.png` |
| 顶部栏「+」 | 顶部 + (1474,30) | 新建云文档/应用菜单，非插入表格 | 是 | `47-topbar-plus-menu.png` |
| 单击/双击单元格 | 直接点击单元格 | 进入文本编辑（光标在格内），空行左侧出现「+」手柄；空单元格双击与单击相同 | 是（双击仅空单元格） | `08-cell-click.png`、`66-cell-dblclick.png` |
| 拖拽选择连续区域 | 在单元格上按住拖动 | 生成矩形选区；每格加 `selected` + `.selected-mask`（`rgba(20,86,240,0.18)`）；上方出现浮动工具栏 | 是 | `09-drag-select.png`；`.selected-mask` rect/背景 |
| Shift+点击扩选 | 先点一格，再 Shift+点另一格 | 以首次点击格为锚点扩为矩形选区，弹出工具栏 | 是 | `53-shift-click.png`；6 格 rect |
| 非连续多选 | ⌘+点击另一格 | 不支持：不扩选，仅移动光标到被点格 | 是（结果为不支持） | `52-cmd-click.png`；`td.selected=0` |
| ⌘A 单元格内 | 单元格编辑中 ⌘A | 第一次选中当前格；第二次取消格选区 | 是 | `60-cmd-a-in-cell.png`、`61-cmd-a-twice.png` |
| 列选择手柄 | 悬停表格上缘 10px 列选择条 | 悬停高亮整列；单击选整列（17 格）；沿条拖选可跨多列（3 列=51 格） | 是 | `25-column-handle-hover.png`、`26-column-selected.png`、`59-column-header-drag.png` |
| 行选择手柄 | 悬停表格左缘 10px 行选择条 | 悬停高亮整行；单击选整行（5 格） | 是 | `58-row-handle-hover.png`、`28-row-selected.png` |
| 表格块菜单 | 悬停表格左上角图标约 1.2–1.5s（单击不打开） | 13 项：问问豆包、同步块、缩进▸(增加/减少缩进)、剪切、复制、删除、分享、保存为模板、复制链接、标题行[开关]、标题列[开关]、均分列宽、在下方添加▸ | 是（执行了复制/剪切/删除/标题行/标题列/均分列宽；缩进与在下方添加展开过） | `03-table-icon-hover-1.5s.png`、`04-menu-submenu-indent.png`、`05-menu-submenu-add-below.png` |
| 浮动工具栏（区域选区） | 选中 2 格以上矩形区域 | 13–14 项：问问豆包、合并/拆分单元格、单元格背景颜色、T▾ 段落样式、对齐▾、B、S、I、U、`</>`、A▾ 字体/背景色、更多▾(复制链接/飞书内搜索/网页搜索/保存为模板)、分享、（部分选区有）评论 | 是 | `09-drag-select.png`、`13-font-bg-highlight-popup.png`、`15-toolbar-textstyle-submenu.png`、`14-toolbar-align-submenu.png` |
| 列选中工具栏 | 单击列选择条 | 16 项：在通用工具栏基础上多「设置为标题列」、末尾「删除列」，并带评论 | 是 | `26-column-selected.png`、`30-column1-selected.png` |
| 行选中工具栏 | 单击行选择条 | 14 项：通用工具栏 + 末尾「删除行」；无「设置为标题行」 | 是 | `28-row-selected.png` |
| 右键菜单 | 单元格/选区上右键 | 页面未渲染自定义右键菜单；右键后光标进入该格 | 是（仅页面层） | `20-cell-rightclick.png`；菜单 DOM 为空 |
| 上方/下方插入行 | 悬停表格左缘行边界 → 蓝色 ⊕「插入行」 | 在悬停的行边界插入 1 行，位置由悬停边界决定（无上/下选择菜单） | 是 | `21-row-insert-hover.png`、`22-row-inserted.png` |
| 左侧/右侧插入列 | 悬停表格上缘列边界 → 蓝色 ⊕「插入列」 | 在悬停的列边界插入 1 列 | 是 | `23-col-insert-hover.png`、`24-col-inserted.png` |
| 删除行 | 选中整行 → 工具栏「删除行」 | 删除该行（17→16），⌘Z 恢复 | 是 | `28-row-selected.png`、`29-row-deleted.png` |
| 删除列 | 选中整列 → 工具栏「删除列」 | 删除该列及其内容（5→4，表宽减 100），⌘Z 恢复列与内容 | 是 | `30-column1-selected.png`、`31-column-deleted.png` |
| 拖拽调整列宽 | 悬停列边界出现 2px resizer 线后拖动 | 调整该列宽，表宽随之增减，其余列不变；最小 50px；⌘Z 一步 | 是 | `32-col-resize-hover.png`、`33-col-resized.png`、`34-col-min-width.png` |
| 拖拽调整行高 | 悬停行边界 | 无 resizer（光标 text）；行高仅随内容自动增/减 | 是（结果为不支持） | DOM 无 resizer；`cursor:"text"`；行高 40/72/103/41 观察 |
| 拖动整表移动 | 左上角 `.drag-handle`（grab） | 手柄存在、grab 光标；拖放未执行 | 部分 | `03-table-icon-hover-1.5s.png`；cursor 计算值 |
| 合并单元格 | 选区工具栏「合并单元格」 | 要求连续矩形；合并后锚点格 `rowspan/colspan` 扩展，其余格 `display:none`；文本按顺序拼成多段；带文本合并行高 72→103 | 是 | `16-merged-4x3.png`、`62-merge-with-content.png` |
| 拆分单元格 | 合并后同一按钮变为「拆分单元格」 | 拆回等宽网格；所有文本留在左/原格，其余为空；⌘Z 可分步回到合并态与原态 | 是 | `17-split-back.png`、`63-split-with-content.png` |
| 单元格背景色 | 工具栏画刷 → 16 色 + 恢复默认 | 作用于所有选中 `td`（inline CSS 变量，如 `rgb(254,241,241)`）；一步撤销 | 是 | `11-bg-color-popup.png`、`12-bg-color-applied.png` |
| 文字颜色 | A▾ → 字体颜色 8 色 | 作用于选中格内文本 span（`textHighlight-*-text` 类）；独立撤销步骤 | 是 | `13-font-bg-highlight-popup.png`、`45-font-color-applied.png` |
| 文字背景高亮 | A▾ → 背景颜色 16 色 | 作用于文本 span（`text-highlight-background-*` 类）；独立撤销步骤 | 是 | `13-font-bg-highlight-popup.png`、`45-font-color-applied.png` |
| 加粗/斜体/删除线/下划线/行内代码 | 工具栏 B / I / S / U / `</>` | 作用于选中格内文本 span 的 inline style / 嵌套 span；各 1 个撤销步骤 | 是 | `44-text-styles-range.png`；span style 结构 |
| 水平对齐 | 对齐▾ → 左/居中/右 | 写入格内 `.text-editor` 的 `text-align`（段落级） | 是 | `14-toolbar-align-submenu.png`；`text-editor` style |
| 垂直对齐 | 对齐▾ → 顶部/垂直居中/底部 | 写入 `td` 的 `vertical-align`（默认 top） | 是 | `14-toolbar-align-submenu.png`；td style/计算值 |
| 单元格段落样式 | T▾ → 正文/一级~三级标题/其他标题/有序/无序/任务/代码块 | 把格内 `docx-text-block` 换成对应块类型（如 `docx-heading1-block`）；⌘Z 一步 | 是 | `15-toolbar-textstyle-submenu.png`；块 className |
| 表头行 + 首行吸顶/冻结 | 块菜单「标题行」开关 | 首行变为 `#F2F3F5`+字重 500，拆出独立 `sticky-row-wrapper` 表；滚动时首行固定在视口顶部（y 237→90），主表滚动；⌘Z 一步 | 是 | `49-header-row-sticky-scrolled.png`；两张 table 的 class/rect/`padding-top:72px` |
| 表头列 | 块菜单「标题列」或列选中工具栏「设置为标题列」 | 首列 `#F2F3F5`+字重 500，`table.header-column`；**不吸顶/不冻结**；⌘Z 一步 | 是 | `27-header-column-set.png`、`51-header-column-set.png` |
| 均分列宽 | 块菜单「均分列宽」 | 按当前总宽等分所有列（550→每列 110）；⌘Z 一步 | 是 | `50-equalize-columns.png` |
| 边框 | 无入口 | 工具栏/菜单/右键均未见 | 是（结果为无） | §3 菜单全量 |
| 表格整体样式/主题/斑马纹 | 无入口 | 未见 | 是（结果为无） | §3 |
| 序号列/自动编号列 | 无入口 | 未见（「有序列表」仅为格内段落样式） | 是（结果为无） | `15-toolbar-textstyle-submenu.png` |
| 复制整表 | 块菜单「复制」 | 写入纯文本（逐格逐段换行）与整表 HTML（`data-lark-html-role="root"`） | 是 | `36-table-menu-copy.png`；剪贴板内容 |
| 复制选区 | 选中区域后复制（execCommand 验证） | 纯文本按格逐段换行；HTML 为 `<table class="ace-table" data-ace-table-col-widths="100;100">` | 是 | `39-range-copy.png`；剪贴板 HTML |
| 粘贴到单元格 | 光标位于格内粘贴（合成事件验证） | 选区 HTML 按 2×2 铺入目标位置；整表粘贴从当前格向下铺开并扩行（17→21 行）；纯文本 TSV 只进单格成多段 | 是（合成事件） | `40-range-paste-2x2.png`、`37-synthetic-paste-range.png`、`38-synthetic-paste-tsv.png` |
| 剪切选区 | 选区剪切（execCommand 验证） | 复制到剪贴板并清空选中格内容，结构不变 | 是 | `42-cut-range.png` |
| 剪切/删除整表 | 块菜单「剪切」/「删除」 | 删除表格块；剪切同时写入剪贴板；⌘Z 均可恢复 | 是 | `55-table-cut.png`、`54-table-deleted.png` |
| Delete 清空选区 | 选中多格按 Delete | 清空内容，保留结构；行高自动回落；⌘Z 一步恢复 | 是 | `41-delete-key-clears-range.png` |
| Tab / Shift+Tab | 单元格内 | Tab 跳下一格，Shift+Tab 回上一格 | 是（仅中间单元格） | `focusTd` 序列 4400→4402→4400 |
| Enter | 单元格内 | 同格新建段落，不换格；行高自动增高 | 是 | `18-cell-enter-newline.png`；块/行高 |
| 方向键跨格 | 光标在格边界时 | ↑↓ 跨行同列，←→ 按阅读顺序跨格 | 是 | 按键序列 `focusTd` 4410→4420→4410→4408→4410 |
| 中文输入 | 输入中文 | 正常写入并渲染（insertText 路径） | 部分（非 IME 组合态） | `19-chinese-and-arrow.png` |
| Esc | 编辑中 / 菜单中 | 退出编辑并选中格内文本；关闭 `/` 菜单；块菜单不被 Esc 关闭 | 是 | `19-chinese-and-arrow.png`；菜单 DOM 计数 |
| 撤销 / 重做 | ⌘Z / ⌘⇧Z | 分步撤销（见 §9）；重做可用；表格相关操作大多为 1 操作 1 步，连续输入合并为 1 步 | 是 | `41-delete-key-clears-range.png` 等各步骤后 DOM 断言 |

---

## 附：截图索引（均为相对路径）

- 初始/恢复：`00-initial.png`、`64-restored-empty.png`、`65-final-restored-saved.png`
- 入口与菜单：`03-table-icon-hover-1.5s.png`、`01-table-handle-hover.png`、`04-menu-submenu-indent.png`、`05-menu-submenu-add-below.png`、`56-add-below-panel.png`、`07-size-picker-hover-4x3.png`、`57-new-table-inserted-3x2.png`、`47-topbar-plus-menu.png`、`46-slash-menu-in-cell.png`
- 选区：`08-cell-click.png`、`66-cell-dblclick.png`、`09-drag-select.png`、`53-shift-click.png`、`52-cmd-click.png`、`60-cmd-a-in-cell.png`、`61-cmd-a-twice.png`
- 手柄与行列：`25-column-handle-hover.png`、`26-column-selected.png`、`58-row-handle-hover.png`、`28-row-selected.png`、`59-column-header-drag.png`、`21-row-insert-hover.png`、`22-row-inserted.png`、`23-col-insert-hover.png`、`24-col-inserted.png`、`29-row-deleted.png`、`30-column1-selected.png`、`31-column-deleted.png`、`32-col-resize-hover.png`、`33-col-resized.png`、`34-col-min-width.png`
- 合并拆分：`16-merged-4x3.png`、`17-split-back.png`、`62-merge-with-content.png`、`63-split-with-content.png`
- 样式：`11-bg-color-popup.png`、`12-bg-color-applied.png`、`13-font-bg-highlight-popup.png`、`45-font-color-applied.png`、`14-toolbar-align-submenu.png`、`15-toolbar-textstyle-submenu.png`、`44-text-styles-range.png`、`49-header-row-sticky-scrolled.png`、`27-header-column-set.png`、`51-header-column-set.png`、`50-equalize-columns.png`、`10-toolbar-tooltip-sample.png`
- 复制粘贴/删除：`36-table-menu-copy.png`、`39-range-copy.png`、`40-range-paste-2x2.png`、`37-synthetic-paste-range.png`、`38-synthetic-paste-tsv.png`、`42-cut-range.png`、`41-delete-key-clears-range.png`、`54-table-deleted.png`、`55-table-cut.png`
- 键盘/其它：`18-cell-enter-newline.png`、`19-chinese-and-arrow.png`、`20-cell-rightclick.png`
