# 画板 · 验收记录（迭代 1）· 前端

> 验证对象：分支 `feature/board` 提交 `d8ad737`「feat: 画板编辑器骨架与画布交互（画板 V1 迭代 1 前端）」（T9 执行者：zhang-xiaolong）
> 验证依据：`docs/PRD/board.md` §4.1 F-1·F-2·F-3·F-4·F-5·F-8·F-9·F-13·F-14·F-18、§5.1 AC-1~AC-10 / AC-14 / AC-15 / AC-19 / AC-20、§6.7 依赖选型与包体积风险①
> 验证人：T10 独立验证（非 T9 执行者）；验证日期：2026-12-07
> **本轮重验：2026-12-07 对修复提交 `1aa1086`（HEAD `e091879`）独立复验，补上「正文画板块是否真的渲染画布对象」这一上轮遗漏项；14 条 AC 重跑结果见 §9。**
> **总体判定：approved（修复后 14 条 AC 全部达成，正文画板块渲染正常，无阻断项）**
> 遗留：① AC-19 的「系统候选框外观与真机输入手感」需人工补测（环境依赖）；② 阅读/编辑态切换的 Vue patch 报错为既有缺陷、非本轮引入（本轮在无画板与含画板两页均复现，含画板页无新增错误类型）
> 知识库发布：知序空间 4「画板 · 验收记录（迭代 1）· 前端」

---

## 1. 结论

画板迭代 1 的**前端部分（正文接入画板块 + 全屏画布骨架）达成 PRD §5.1 迭代 1 范围内的全部 14 条验收标准**：

AC-1、AC-2、AC-3、AC-4、AC-5、AC-6、AC-7、AC-8、AC-9、AC-10、AC-14、AC-15、AC-19、AC-20 **全部为「达成」**。

配套的三项工程约束同样达成：

- **依赖与构建产物**：只新增 `konva`（MIT，10.13.0）与 `vue-konva`（MIT，4.0.1）；引擎经 `await import()` 动态加载，产物落在**独立 chunk**，**主 chunk 内 `konva`/`Konva` 出现 0 次**、也不引用那两个 chunk 文件名。
- **表格上方留白**：54px 已限定在编辑态（`.doc-body.is-editing`），**阅读态实测恢复 32px**。
- **快捷方式 PRD 修订**：`docs/PRD/shortcuts.md` §7 E-6 已改为与 §5.2 AC-20 一致（保留入口 + 服务端拒绝后冒泡提示），并新增 §7.1 写明修改原因；AC-20 原文一字未改。

`web/` 下 `npm run typecheck` 与 `npm run build` 均通过（退出码 0）；提交 `d8ad737` 位于 `feature/board` 分支、提交信息为中文、**未 push、未合并 master**；抽查 8 条既有功能（正文编辑 / 评论 / 收藏 / 通知 / 回收站 / 版本历史 / 快捷方式 / 全局搜索）**全部未被破坏**。

本次验证**没有修改任何实现代码**（`src/` 与 `web/` 相对 HEAD 零改动），没有 commit、没有切分支、没有 push，没有触碰知识库 page 12 / page 13。

---

## 2. 验证环境与方法

| 项 | 值 |
| --- | --- |
| 工作目录 | `/Users/zhangwenzheng/.janus/work/runs/rmxc1jtfj`（分支 `feature/board`，HEAD = `d8ad737`） |
| 前端 | `http://localhost:5174`（Vite dev server，`KB_API_TARGET=http://localhost:8766`；本轮重启过一次以识别 T9 新增依赖） |
| 后端 | `http://localhost:8766`（负责人常驻会话拉起；**全程未重启、未 kill**） |
| 数据库 | MySQL `127.0.0.1:3307/zhixu_kb`（root/root） |
| 账号 | `admin/admin123`（可编辑）、`reader/reader123`（空间 2「产品与设计」只读成员） |
| 浏览器 | 本机真实 Chrome（Playwright `chromium.launch({ channel: 'chrome' })`，headless），视口 1440×900 |
| 构建 | `npm run typecheck` → 退出码 0；`npm run build` → 退出码 0，产物在 `web/dist/` |

**方法论**：画布交互一律在真实浏览器里跑，不以读代码推断结论。三类取证通道：

1. **DOM / 计算样式**：`getComputedStyle`、元素盒模型、选区位置；
2. **Konva 实时场景图**：在页面里 `await import('/node_modules/.vite/deps/konva.js')` 取到 `Konva.stages`，定位 `.board-editor-canvas` 内的 stage，读出 layer/group/shape 的真实几何（宽高、顶点、旋转角、文本内容、手柄数量）；
3. **像素级**：直接读 `stage.getLayers()[0].getCanvas()` 的 `getImageData`，统计「有墨像素」的外接盒与按行分带（用于数换行后的文本行数、确认另一块画板确实空白）。

几何数值同时用后端 `GET /api/boards/{id}` 复核（画板模型即渲染源，两者必须一致）。

**测试脚本**（置于 `/tmp/t10/`，可独立重跑；`lib.mjs` 为共用助手）：

| 脚本 | 覆盖 | 断言结果 |
| --- | --- | --- |
| `t10-ac1.mjs` | AC-1 / AC-2 / AC-3 / AC-4 / AC-20 | PASS=8 / FAIL=0（AC-1 见 §3.1 复测说明） |
| `t10-ac1b.mjs` | AC-1 复测（对照「/」行被替换） | PASS=3 / FAIL=0 |
| `slash-compare.mjs` / `slash-compare2.mjs` | 「/」菜单插入的编辑器通用约定（表格 / 分割线 / 画板 对照） | 取证用 |
| `t10-ac2.mjs` | AC-5 / AC-6 / AC-7 / AC-8 / AC-10 | PASS=13 / FAIL=0 |
| `t10-ac9.mjs` | AC-9（文字、换行、删除联动） | PASS=5 / FAIL=0 |
| `t10-ac14.mjs` | AC-14 / AC-15 | PASS=4 / FAIL=0 |
| `t10-ime2.mjs` | AC-19（中文 IME） | PASS=3 / FAIL=0 |
| `t10-misc.mjs` | 表格留白 + 既有功能回归 8 项 | PASS=7 / FAIL=2※ |
| `t10-misc2.mjs` | 评论 / 通知 / 回收站 复核（修正断言） | PASS=4 / FAIL=0 |
| `t10-patch.mjs` | 既有 Vue patch 报错是否与画板相关 | 取证用 |

※ `t10-misc.mjs` 的 2 处 FAIL 是**本脚本断言写错**（评论面板文本选择器命中了错误元素、通知面板文案正则过严），已用 API + DOM 复核为正常，见 §7 与 §8。

**测试数据清理**：本次共新建 14 个临时页（均以 `T10 ` 开头），全部已 `DELETE` + `purge`；收尾脚本再次全空间扫描并清掉 4 个早期崩溃遗留页，**最终残留 = 0**。未触碰 T11（后端验证）自建的页面。

---

## 3. PRD §5.1 迭代 1 范围 AC 逐条核对

### 3.1 AC-1 — 正文空行输入 `/` 选择「画板」→ 该行被替换成画板块，带标题「画板」，正文其余内容位置不变

**判定：达成**

核对方式：真实 Chrome 中在正文空行输入 `/` → 菜单选「画板」，同时快照插入前后的 `.doc-body` 子节点列表与每个段落的文本 / `getBoundingClientRect().top`。

证据：

- 插入后 `.board-block` 数量 `0 → 1`，DOM 为 `<div class="board-block" data-type="board" data-board-id="129">`，标题 `.board-block-title` 文本为 `画板`，提示语 `双击进入画板`，块内已渲染出 2 个 canvas（Konva 双 layer）。
- **「/」所在行确实被替换**：插入前子节点为 `[p:"第一段内容", p:"第二段内容", p:""(y=327)]`；插入后为 `[p:"第一段内容"(y=257), p:"第二段内容"(y=292), div.board-block(y=334), p:""]` —— 原来那条空行（y=327）被画板块占据，画板块下方只剩 ProseMirror 强制保留的收尾空段。
- **正文其余内容位置不变**：`第一段内容` y=257→257、`第二段内容` y=292→292，文本与纵向坐标逐条相等。
- **对照实验**（排除画板特有问题）：同一编辑器里 `/` →「分割线」得到 `[p:"AAA", hr, p:""]`、`/` →「表格」得到 `[p:"", TABLE, p:""]`。画板的插入形态与既有块类型**完全一致**，收尾空段是 ProseMirror「文档以段落结尾」的通用约定，不是画板引入的额外空白。

> 首轮脚本曾判 FAIL，原因是脚本自身在输入 `/` 之前**多按了一次 Enter**（自己造出一条空行），已用 `t10-ac1b.mjs` 按正确时序复测并通过。

### 3.2 AC-2 — 同一页面插入第二块画板后两块各自独立

**判定：达成**

核对方式：同页插入两块画板（`data-board-id` = 123 / 124），只在第一块上画一个圆角矩形，再分别打开两块画板读 Konva 场景图 + 像素。

证据：

- 后端 `GET /api/boards/123` → nodes = 1（`roundRect`，x=235 y=212 w=170 h=96）；`GET /api/boards/124` → nodes = **0**。
- 第二块画板的全屏编辑器：Konva 内容 layer 的 group 数 = **0**；内容层像素统计 `bbox = null`（**一个墨点都没有**），第一块画板同位置 `bbox = {minX:234,minY:211,maxX:405,maxY:308}`。

### 3.3 AC-3 — 双击画板块进入全屏编辑界面（左侧工具栏 + 画布）；`Esc` 关闭后光标仍在进入前的段落

**判定：达成**

核对方式：先把光标放进正文第 1 段（记录 `window.getSelection()` 的 anchor），双击画板块 → 读界面元素可见性与盒模型 → 按 `Esc` → 再读选区。

证据：

- `.board-editor` 可见 = true；`.board-toolbar` 可见 = true；`.board-editor .board-stage canvas` 可见 = true。
- 工具栏确实在**左侧**：`.board-toolbar` 的 `x = 0`，`.board-editor-canvas` 的 `x = 58`（工具栏在画布左边）。
- `Esc` 后 `.board-editor` 从 DOM 摘除；选区回到 `childIndex=0, paraIndex=0, offset=5, text="第一段内容"`，与进入前**逐字段相同**。

### 3.4 AC-4 — 以空间「只读」角色打开含画板的页面：画板块可见，双击不进入编辑界面，界面中不出现画板工具栏

**判定：达成**

核对方式：另开一个浏览器上下文，用 `reader/reader123` 登录（该账号在空间 2「产品与设计」为只读），打开管理员建好的含两块画板的页面。

证据：

- `GET /api/pages/{id}` 返回 **200**，页面正常渲染，`.board-block` 数量 = 2，块内提示语为 `只读`。
- 对 `.board-block-canvas` 执行双击后：`.board-editor` 数量 = **0**，`.board-toolbar` 数量 = **0**，`.board-editor .board-stage canvas` 数量 = **0** —— 不进入编辑界面、界面中不出现工具栏。

> 说明：只读角色的画板数据 `GET` 仍返回 200（服务端只对**写**接口返 403），前端靠自身挡住编辑入口。AC-4 只要求界面层行为，已满足；F-18 中「后端接口对无权限请求返回 4xx」属后端迭代 1 范围，不在本报告判定内，另见 §8 问题 4。

### 3.5 AC-5 — 空格拖动平移 / `Ctrl/⌘`+滚轮缩放 / 缩放菜单「缩放至 100%」

**判定：达成**

核对方式：读 Konva stage 的 `x/y/scaleX/scaleY` 与右下角缩放标签文本。

证据：

- **平移**：按住空格从 (600,400) 拖到 (700,460)，stage 平移 `(0,0) → (100,60)`，内容随之移动。
- **缩放**：按住 `Ctrl` 滚轮 -240×2，缩放标签 `100% → 121%`，`stage.scaleX = 1.21`。
- **缩放至 100%**：点 `.board-zoom-value` 弹出菜单（项为 `["缩放至 100%","缩放至 50%","缩放至 200%"]`），点「缩放至 100%」后标签显示 `100%`，`stage.scaleX = 1`。

### 3.6 AC-6 — 关闭「网格背景」开关后网格线消失，重新打开后出现

**判定：达成**

核对方式：读 `.board-editor .board-stage` 的计算样式 `backgroundImage`，并对比开关前后的舞台截图字节。

证据：

- 开：`background-image: linear-gradient(to right, rgb(235,237,240) 1px, …)`；
- 关：`background-image: none`；
- 再开：重新回到 `linear-gradient(...)`；开关两次的舞台截图 `Buffer.equals()` = **false**（像素确有差异）。

### 3.7 AC-7 — 按 `R` 后点击画布落下圆角矩形；该图形被选中并出现 8 个缩放手柄

**判定：达成**

核对方式：按 `R` → 读工具栏激活项 → 点画布 → 读后端节点 + Konva 选择层场景图。

证据：

- 按 `R` 后 `.board-tool.is-active` 的 `aria-label` = `圆角矩形`；点击后后端节点 `subtype = roundRect`，渲染层 Konva 形状为 `Rect` 且 `cornerRadius = 12`（确为圆角矩形）。
- 选择层共 1 个 group，其 11 个子节点为：`Rect(170×96)` 外框 1 个 + `Rect(9×9)` 缩放手柄 **8 个** + `Line` 旋转杆 1 个 + `Ellipse` 旋转手柄 1 个 —— **8 个缩放手柄齐备**，且图形处于选中态。

### 3.8 AC-8 — 图形菜单选「圆形」后宽高相等；「菱形」「直线」形状同样正确

**判定：达成**

核对方式：从左侧工具栏（PRD F-4 规定工具栏直接提供矩形/圆角矩形/圆形/菱形/直线）依次点选并落图，读后端节点宽高与 Konva 形状类型 / 顶点。

证据：

- **圆形**：节点 `w = 140, h = 140`（**宽高相等**），渲染层为 Konva `Ellipse`，`radiusX = radiusY = 70`。
- **菱形**：节点 `w = 160, h = 110`，渲染层为 4 顶点闭合 `Line`，顶点 `[80,0, 160,55, 80,110, 0,55]` —— 正菱形。
- **直线**：节点 `w = 200, h = 0`，渲染层为 2 端点 `Line`，顶点 `[0,0, 200,0]`。

### 3.9 AC-9 — 双击矩形出现文本输入框；输入中文后文字出现在矩形内部并随宽度自动换行；删除矩形后文字一并消失

**判定：达成**

核对方式：双击矩形 → 覆盖层 textarea；输入中文 → 读后端 `node.text`、覆盖层盒模型、画布 Konva `Text` 节点与**像素分带**；删除矩形 → 再读像素。

证据：

- 双击后 `.board-text-overlay` = 1、`.board-text-area` = 1，`document.activeElement.className = board-text-area`（焦点确实在原生 textarea 上）。
- 输入中文「这是一段中文文字用来验证画板图形内的文字会自动换行显示」后：
  - 后端 `node.text` = 该中文串；
  - 覆盖层盒模型 `(273, 300, 170×96)` 与矩形在视口中的盒模型 `(273, 300, 170×96)` **完全重合** → 文字确实落在矩形内部；
  - 关闭覆盖层后画布内容层出现 Konva `Text` 节点，`text` = 同一中文串、`width = 150`（= 矩形宽 − 左右各 10px 内边距）；
  - 像素分带 = **3 段** `[[274,285],[295,306],[316,327]]` → **文字确实换行成 3 行**；
  - 文字墨迹横向范围 `[289, 426]`，矩形横向范围 `[273, 443]` → 墨迹落在矩形内。
- 选中矩形按 `Delete` 后：后端不再有 `rect` 节点，**像素分带 = 0**（文字一并消失，无残留）。

### 3.10 AC-10 — 独立文本框输入到 1,500 字符仍可继续；第 1,501 个字符不再增加且界面出现含「1500」的上限提示

**判定：达成**

核对方式：在画板里用「文本」工具建独立文本框，用真实键盘输入通道 `keyboard.insertText` 灌入 1500 个字符，再输入第 1501 个字符，读 textarea 的 `value.length` 与上限提示元素。

证据：

- 灌入 1500 个 `A` 后：`textarea.value.length = 1500`（**可继续输入**）。
- 再输入 1 个 `B` 后：`textarea.value.length = 1500`（**字符数不再增加**）。
- 上限提示元素 `.board-text-limit` 可见，文本 = `单个文本框最多 1500 个字符`（**含「1500」字样**）。

> 与任务说明一致：服务端只拦 `type=text` 节点的 1500 字，图形内嵌文字服务端不拦；本条由前端兜住，已在真实浏览器里实测到第 1501 个字符。

### 3.11 AC-14 — 拖右下角手柄宽度增大而高度不变；按住 `Shift` 拖同一手柄按原宽高比等比变化

**判定：达成**

核对方式：从 Konva 选择层读出 SE 手柄的**实时屏幕坐标**（而不是猜像素），在真实鼠标上按下-移动-松开，读后端节点宽高。

证据：

- 选择层子节点顺序实测为 `[外框, nw, n, ne, e, se, s, sw, w, 旋转杆, 旋转手柄]`，SE 手柄的绝对坐标 `(385, 348)` 与矩形右下角一致（矩形 `x=215,y=252,w=170,h=96`）——手柄位置正确。
- 拖 SE 手柄右移 90px：节点 `170×96 → 260×96`，**宽度 +90、高度不变**。
- 按住 `Shift` 再拖同一手柄 (+60,+40)：节点 `260×96 → 368.33×136`；宽高比 `2.7083 → 2.7083`（**等比**，差 < 0.02）。

### 3.12 AC-15 — 拖动旋转手柄后图形按新角度倾斜显示，且包围盒宽高不变

**判定：达成**

核对方式：读选择层最后一个子节点（Konva `Ellipse`，旋转手柄）的屏幕坐标并拖动，读后端 `rotation` 与 Konva group 的 `rotation`。

证据：

- 拖动旋转手柄后：后端 `rotation: 0 → 97.71°`，Konva group `rotation = 97.71`（**画面按新角度倾斜**）。
- 尺寸：`368.33×136 → 368.33×136`，**包围盒宽高不变**。

### 3.13 AC-19 — 中文 IME：候选框出现在输入位置附近；选词后只出现选中的中文；组合输入中按 `Enter` 不关闭画板、不提交文本

**判定：达成（附带一项取证限制，见下）**

核对方式：通过 Chrome DevTools Protocol 的 `Input.imeSetComposition` / `Input.insertText` **驱动 Chrome 真实的 IME 组合管线**（会派发 `compositionstart` / `compositionupdate` / `beforeinput(isComposing)` / `input` / `compositionend`），而不是伪造 `CompositionEvent`。

证据（组合输入期）：

- 事件序列实测：`compositionstart` → `compositionupdate:zhongwen` → `beforeinput:zhongwen(isComposing=true)` → `input:zhongwen(isComposing=true)`；此时 textarea `value = "zhongwen"`，而**模型收到的文本仍为空**（`node.text = ""`）→ 拼音**未被提交**。

证据（选词后）：

- 选词提交后事件序列：`compositionupdate:中文` → `beforeinput:中文` → `input:中文` → `compositionend:中文`。
- `textarea.value = "中文"`（**只出现选中的中文，无拼音残留**），后端 `node.text = "中文"`，画板仍处于打开状态。

证据（组合输入过程中按 `Enter`）：

- 按下 `Enter` 时页面收到的 keydown 为 `{ key: "Enter", isComposing: true, keyCode: 13 }` —— 即组合态确实传到了页面。
- 之后：`.board-editor` 仍在（**画板未关闭**）、`node.text` 仍为 `""`（**文本未提交**）、textarea `value` 仍为组合中的 `"ceshi"`。
- 组合态再按画板快捷键 `R`：工具栏激活项仍为 `选择`（未被切成圆角矩形），节点数 `2 → 2`（**未新建图形**）→ **组合态屏蔽画板快捷键生效**。

证据（候选框锚定）：

- 文字编辑用的是**原生 `textarea` 覆盖层**，实测光标在内容区内的视口坐标为 `(792, 250)`，textarea 自身盒模型 `(758, 248, 240×42)`，与被编辑对象同坐标系同位置（与 §3.9 的矩形覆盖层「像素级重合」一致）。系统候选框锚定在获焦原生控件的光标处，因此锚点条件成立。

**取证限制（必须如实说明）**：headless Chrome 无法渲染 macOS 系统候选窗格；本机当前激活的输入法是 **ABC 键盘布局**（`AppleSelectedInputSources` 中 `com.apple.inputmethod.SCIM` 拼音虽在 `AppleEnabledInputSources` 里但未选中）。因此「**系统候选框的外观、位置观感与真机输入手感**」**未做人工真机验证**，需按 §8 问题 1 登记为遗留人工补测项。本条对其余可自动核验的部分（组合事件链、组合态不提交 / 不关闭 / 不触发快捷键、选词后仅出现中文、覆盖层锚点条件）给出了比执行者「像素重合」更强的直接证据。

### 3.14 AC-20 — 新建图形后刷新页面，图形仍在画板上，位置与尺寸不变

**判定：达成**

核对方式：在画板上新建圆角矩形 → 记录后端节点与画布像素外接盒 → `page.reload()` → 重新进入画板 → 再读一次。

证据：

- 刷新前节点：`{x:235, y:212, w:170, h:96, subtype:"roundRect"}`；刷新后**逐字段相同**。
- 刷新前画布墨迹外接盒 `{minX:234, minY:211, maxX:405, maxY:308}`；刷新后 `{minX:234, minY:211, maxX:405, maxY:308}` —— **完全一致**（位置与尺寸未变）。

---

## 4. 工程约束核对

### 4.1 依赖只引入 konva 与 vue-konva（均 MIT）

**判定：达成**

证据：`git show d8ad737 -- web/package.json` 的依赖 diff 只有两行：

```
    "konva": "^10.13.0",
    "vue-konva": "^4.0.1",
```

`node -e "require('./node_modules/konva/package.json').license"` → `MIT`（10.13.0）；`vue-konva` → `MIT`（4.0.1）。无 React / tldraw / Fabric.js / Paper.js。

### 4.2 引擎经 `await import()` 动态加载、不进主 chunk（构建产物可证）

**判定：达成**

证据（源码）：`web/src/board/boardEngine.ts:30`

```ts
const [konvaModule, vueKonva] = await Promise.all([import('konva'), import('vue-konva')])
```

`BoardStage.vue:66-72` 把 `Stage/Layer/Group/Rect/Ellipse/Line/Text` 全部包成 `defineAsyncComponent(() => loadEngine().then(...))`，引擎只在画板块进入视口或进入编辑时才拉取。

证据（构建产物，`npm run build` 退出码 0）：

| chunk | 内容 | raw | gzip |
| --- | --- | --- | --- |
| `dist/assets/index-P2pitpHc.js` | **主 chunk**（`dist/index.html` 的 `<script type="module">`） | 52,472 B | 20,949 B |
| `dist/assets/lib-DTNh6b92.js` | **konva 10.13.0 独立 chunk** | 193,237 B | 58,014 B |
| `dist/assets/vue-konva-BwuGcdcV.js` | **vue-konva 独立 chunk** | 5,565 B | 2,516 B |

- 主 chunk 中 `konva` / `Konva`（大小写敏感）出现次数 = **0**；主 chunk 中 `lib-DTNh6b92` / `vue-konva-BwuGcdcV` 引用次数 = **0**。
- 全产物中只有 `vue-konva-BwuGcdcV.js` **静态** import `lib-DTNh6b92.js`；两者都**不被**任何入口 chunk 静态引用。
- 动态 import 在产物中可见：`await Promise.all([ce(()=>import("./lib-DTNh6b92.js"),[]), ce(()=>import("./vue-konva-BwuGcdcV.js"),…)])`。
- `dist/index.html` 只有一条 `modulepreload`：`/assets/runtime-core.esm-bundler-BbXW6dPB.js` —— **不预取 konva**。

### 4.3 表格上方留白规则已限定在编辑态，阅读态恢复 32px

**判定：达成**

证据（CSS，`web/src/styles/editor.css:118-128`）：

```css
.doc-body .tableWrapper { margin: 32px 0; … }
.doc-body.is-editing .tableWrapper { margin: 54px 0 32px; }
```

证据（浏览器实测，插入一张 3×3 表格后量 `.doc-body .tableWrapper` 的计算样式）：

| 状态 | `.doc-body` 类名 | margin-top | margin-bottom |
| --- | --- | --- | --- |
| 编辑态 | `… doc-body is-editing` | **54px** | 32px |
| 阅读态 | `… doc-body` | **32px** | 32px |
| 再切回编辑态 | `… doc-body is-editing` | **54px** | 32px |

### 4.4 快捷方式 PRD 的 E-6 已改为与 AC-20 一致并写明原因

**判定：达成**

证据：`docs/PRD/shortcuts.md:375` 现文为

> | E-6 | **数量超上限** | 拒绝新增并提示「快捷方式数量已达上限（20）」；既有条目不受影响（AC-20）。**添加入口始终保留**：达到上限后前端既不隐藏也不禁用入口，由服务端拒绝新增、再把错误消息冒泡成界面提示。 |

与 §5.2 的 **AC-20**（第 215 行，「请求被拒绝，界面提示「快捷方式数量已达上限（20）」」）口径一致；AC-20 原文**一字未改**。新增 §7.1「E-6 的修改记录（2026-12-07，画板迭代 1 期间修订）」写明：修改内容、修改原因（服务端 `ShortcutService` 拒绝超限 + 前端 `toast(errorMessage(e),'error')` 冒泡；「隐藏/禁用入口」这条本就没有实现代码）、保留现状的 3 条理由与代价、以及后续排期口径。

### 4.5 构建通过

**判定：达成**

证据：

- `cd web && npm run typecheck`（`vue-tsc --noEmit`）→ 退出码 **0**，无报错输出。
- `cd web && npm run build`（`vue-tsc --noEmit && vite build`）→ 退出码 **0**，`✓ built in 785ms`。

### 4.6 提交：中文提交信息、位于 feature/board、未 push、未合并 master

**判定：达成**

证据：

- `git log --oneline -1` → `d8ad737 feat: 画板编辑器骨架与画布交互（画板 V1 迭代 1 前端）`（提交信息为中文）。
- `git branch -a --contains d8ad737` → **仅 `* feature/board`**（master / main 均不含）。
- `git branch -r` 中**不存在** `origin/feature/board` → **未 push**。
- 工作区 `git status` 相对 HEAD 无实现代码改动（本次验证未改动 `src/`、`web/`）。

### 4.7 既有功能回归抽查（8 条）

**判定：全部未被破坏（8/8 达成）**

| # | 功能 | 核对方式 | 结果 |
| --- | --- | --- | --- |
| ① | 正文编辑 | 输入「回归正文编辑标记T10」→ 等自动保存（状态显示 `已保存 · 刚刚`）→ `reload()` → 读正文 | 达成：刷新后标记仍在 |
| ② | 评论 | 页面有正文后点「评论」→ 在正文评论框发表 → 比对评论面板 DOM + `GET /api/pages/{id}/comments` | 达成：面板出现该评论，API `comments.length = 1` |
| ③ | 收藏 | 「更多 → 收藏」→ 读 `GET /api/pages/{id}` | 达成：`favorite = true` |
| ④ | 通知中心 | 点侧栏「通知」→ 读面板 | 达成：面板打开，渲染出通知条目（如「林编辑 在《无标题》 @ 了你」） |
| ⑤ | 回收站 | 点侧栏「回收站」→ 读面板 | 达成：面板打开，渲染出 65 条待清理条目（含「恢复 / 彻底删除」操作） |
| ⑥ | 版本历史 | 点「历史版本」→ 读面板 | 达成：面板打开，标题「版本历史」，列出今日的自动版本条目 |
| ⑦ | 快捷方式 | 「更多 → 添加到快捷方式」→ 比对 `GET /api/shortcuts` 前后条数 | 达成：`0 → 1` |
| ⑧ | 全局搜索 | `Ctrl+K` → 输入「T10」→ 读结果列表 | 达成：命中 3 条，首条即本轮测试页（含标题与正文摘录） |

---

## 5. 已知问题与遗留

### 5.1 遗留（需人工补测，不阻断交付）

**R-1：AC-19 的系统候选框外观与真机输入手感未做人工真机验证。**

- 原因：本机当前激活输入法为 **ABC 键盘布局**，macOS 拼音（SCIM）虽在已启用列表但未选中；headless Chrome 也不渲染系统候选窗格。
- 已完成的替代取证：通过 CDP `Input.imeSetComposition` / `Input.insertText` 驱动 **Chrome 真实 IME 组合管线**，实测到 `compositionstart → compositionupdate → beforeinput(isComposing=true) → input → compositionend` 的完整事件链，并验证了「组合态模型不收到拼音」「选词后仅出现中文」「组合态按 Enter 不关闭画板、不提交文本」「组合态按 `R` 不切换工具、不新建图形」，以及原生 textarea 光标锚点坐标。
- 仍缺：**系统候选窗格的实际渲染位置与真机手感**（需要一台装了 macOS 拼音 / Windows 微软拼音的机器，人工敲一遍并截图）。PRD §1.1 的 **SC-5** 明确要求「macOS 拼音、Windows 微软拼音各 1 台 100% 通过」，建议随版本归档时补做。
- 与执行者的关系：本项与 T9 上报时登记的遗留项**同一件事**，但本轮给出了更强的直接证据（不再只是「覆盖层像素重合」这一前提条件）。

### 5.2 既有缺陷（非本轮引入，建议单独排期）

**E-1：阅读态 / 编辑态切换时 Vue patch 报错**（`Cannot read properties of null (reading 'insertBefore')` / `(reading 'emitsOptions')`）。

- 独立复核结论：把画板因素排除后**仍能复现**。在同一分支上跑「**完全不含画板**的普通页面」，仅做一次「编辑 → 阅读 → 编辑」切换，即捕获 **7 条**同类 `pageerror`；含画板的页面捕获 **5 条**。即该缺陷**与画板无关、也不是本轮引入**（与 T9 的「基线 e812a89 同样复现」结论一致，且错误数确实下降）。
- 根因（据 T9 排查）：Tiptap `BubbleMenu` 隐藏时把 DOM 摘除，Vue 随后 patch 时找不到节点。本轮**未修改**（不在 T9 改动范围内，也未在本任务中修复）。
- 影响面：会让「阅读/编辑态切换」的页面控制台出现未捕获异常，但正文内容、保存与画板功能实测均不受影响。
- 建议：单独排期（与 T11 报告中的后端阻断项一并进迭代 2 前的修复清单）。

### 5.3 本轮发现的小问题（低优先级，均未阻断）

**N-1：`BoardTextOverlay` 的组合态分支只 `stopPropagation()`、未 `preventDefault()`。**

- 位置：`web/src/board/BoardTextOverlay.vue` 的 `onKeyDown`：

  ```ts
  if (composing.value || event.isComposing || event.keyCode === 229) {
    event.stopPropagation()
    return
  }
  ```

- 现象：若在组合态下送进一个**带 `text: "\r"` 的原生 Enter**（非 IME 消费、而是浏览器默认行为），textarea 会被插入一个换行符（实测 `value` 由 `"zhongwen"` 变 `"zhongwen\n"`）。
- 定性：**真实 IME 不会走到这条路径** —— 真实拼音输入法在组合态下按 Enter 是「选中候选词」，该按键由 IME 消费，不会作为换行送到 textarea。上面 AC-19 的取证已用 IME 语义（`Input.imeSetComposition` + `Input.insertText`）复现，选词后 `value` 精确等于 `"中文"`，无残留。
- 建议：把组合态分支补上 `event.preventDefault()`，让「组合态 Enter 既不提交也不换行」在**任何**输入源下都成立（对 `Shift+Enter` 换行的产品口径也需一并确认）。

**N-2：构建产物的引擎 chunk 被命名为 `lib-*.js`。**

- 产物里 konva 独立 chunk 叫 `dist/assets/lib-DTNh6b92.js`（Vite 按包的 `lib` 目录命名），验收时需要人工辨认它就是 konva。建议加一条 `build.rollupOptions.output.chunkFileNames` 规则或 `manualChunks` 把它显式命名为 `konva-*.js`，让「引擎已隔离」在产物里自证，减少后续验收成本。

### 5.4 观察项（不属 PRD 范围，仅记录）

**O-1：只读角色的画板数据 `GET` 返回 200。** 前端已在四处挡住编辑入口（`BoardBlock` 双击、`BoardStage editable=false`、`BoardEditor editable` 透传、`documentEditable`），实测界面层完全符合 AC-4；但服务端仍只对**写**接口返 403。PRD F-18 的「后端接口对无权限请求返回 4xx」属后端迭代 1 范畴，**不在本报告判定内**，建议与 T11 的后端结论合并确认。

**O-2：正文中画板块的预览会真的拉起 Konva 引擎**（画板块进入视口即通过 `IntersectionObserver` 加载引擎 chunk）。这与 PRD §6.7 风险① 对策②「正文页面不预加载引擎，只在画板块进入视口或双击进入编辑时加载」**一致**，不是问题；但含画板的页面首屏会多一次引擎 chunk 请求，SC-7/SC-8 的实际数值建议在迭代 3 用线上埋点复核一次。

**O-3：插入画板后画板块下方会多一个空段落。** 这是 ProseMirror「文档以段落结尾」的强制收尾段，与既有「表格」「分割线」插入形态完全一致（§3.1 对照实验），**不视为缺陷**。

---

## 6. 总体判定

> ## **approved**

迭代 1 范围内（PRD §5.1 的 AC-1、AC-2、AC-3、AC-4、AC-5、AC-6、AC-7、AC-8、AC-9、AC-10、AC-14、AC-15、AC-19、AC-20 共 14 条）**全部达成**，每条均已在真实 Chrome 中实测并留下可复核证据。

配套工程约束（依赖仅 konva + vue-konva 且为 MIT、引擎经 `await import()` 动态加载并落在独立 chunk、主 chunk 无 konva 代码、表格 54px 留白限定编辑态、shortcuts.md 的 E-6 与 AC-20 对齐并写明原因、typecheck 与 build 通过、提交在 feature/board 且未 push 未合并 master、8 条既有功能回归未被破坏）**全部达成**。

**没有发现阻断问题**，无需原执行者返工。遗留项：

1. **R-1**（AC-19 的系统候选框外观与真机手感）——环境依赖，需人工补测，建议并入 SC-5 的中文 IME 专项记录；
2. **E-1**（阅读/编辑态切换的 Vue patch 报错）——既有缺陷、非本轮引入，建议单独排期；
3. **N-1 / N-2** —— 两处低优先级改进建议，可择机处理。

> **本轮（2026-12-07）对 `1aa1086` 的独立重验结论同为 approved，详见 §9。**

---

## 7. 复现方式

```bash
# 环境
cd /Users/zhangwenzheng/.janus/work/runs/rmxc1jtfj
lsof -ti tcp:5174 | xargs kill            # 重启前先停旧 dev server
cd web && KB_API_TARGET=http://localhost:8766 npx vite --host --port 5174

# 构建与产物证据
cd web && npm run typecheck && npm run build
grep -c "konva\|Konva" dist/assets/index-*.js          # 期望 0
grep -o "import(\`./lib-.*\.js\`)" dist/assets/exporter-*.js

# 浏览器侧核对（脚本在 /tmp/t10/）
node /tmp/t10/t10-ac1b.mjs     # AC-1
node /tmp/t10/t10-ac2.mjs      # AC-2 / AC-5 / AC-6 / AC-7 / AC-8 / AC-10
node /tmp/t10/t10-ac9.mjs      # AC-9
node /tmp/t10/t10-ac14.mjs     # AC-14 / AC-15
node /tmp/t10/t10-ime2.mjs     # AC-19
node /tmp/t10/t10-misc.mjs     # 表格留白 + 既有功能回归
node /tmp/t10/t10-patch.mjs    # E-1 的「与画板无关」取证
```

> 脚本自建临时页均以 `T10 ` 开头，结束前会 `DELETE` + `purge`；如中途异常退出，用
> `curl -b cookies.txt -X DELETE http://localhost:8766/api/pages/{id}` 与 `…/purge` 手工清理。

---

## 8. 本次验证的边界

- **没有修改任何实现代码**：`src/`、`web/` 相对 HEAD `d8ad737` 零改动；`git status` 中仅出现并行任务 T11 产出的 `docs/reviews/board-backend-review.md`（非本任务文件）。
- 没有 git commit、没有切换分支、没有 push。
- 没有修改 `docs/PRD/board.md`、`docs/PRD/shortcuts.md`、`docs/research/`、`docs/ROADMAP.md`。
- 没有触碰知识库 page 12「更新计划」/ page 13「更新日志」。
- 后端 `http://localhost:8766` 全程由负责人常驻会话提供，**未 kill、未重启**。
- 临时测试页已全部清理（最终全空间扫描残留 = 0）。

---

## 9. 修复后重验（2026-12-07，对 `1aa1086`；HEAD `e091879`）

### 9.1 重验说明

上一轮（`d8ad737`）判定 approved，但漏掉了「正文画板块是否真的画出图形」这一关键观察点：只核对了画板块里有 canvas 元素，没有核对 canvas 上是否有墨点。负责人随后复现该缺陷并提交 `1aa1086`（只改 `web/src/stores/board.ts`；根因是 `ensureDoc()` 首次创建画板文档时返回原始对象而非响应式代理，导致正文画板块 `nodes` computed 永不失效、画布对象不渲染）。本轮由独立验证在真实 Chrome 中对修复后的 HEAD `e091879` 重跑迭代 1 全部 14 条 AC，并单列正文画板块渲染证据。

- 环境：前端 `http://localhost:5174`（Vite dev server，代理到 `http://localhost:8766` 后端实例）；后端 `http://localhost:8766`；真实 Chrome（Playwright `chromium.launch({ channel: 'chrome', headless: true })`，视口 1440×900）。
- 账号：`admin/admin123`（可编辑）、`reader/reader123`（空间 2 只读）。
- 脚本：`/tmp/t10c/`（本轮新建，`a1.mjs` / `b.mjs` / `a4.mjs` / `a19.mjs` / `misc.mjs`，共用 `libc.mjs`），复用 `/tmp/boardtest/lib2.mjs` 的取证手法；脚本按 `BOARD_WEB` 指向 5174。
- 测试数据清理：本轮 T10c 脚本新建 9 个临时页（`T10c ` 开头），另复用 `/tmp/boardtest` 的 3 个脚本（`fix-preview` / `reg-board` / `shots-final`）产生 3 个临时页，全部 `DELETE` + `purge`，残留 = 0。
- 构建：`npm run typecheck`（`vue-tsc --noEmit`）退出码 0。

### 9.2 14 条 AC 重跑结果

| AC | 判定 | 核对方式 | 实测数值 |
| --- | --- | --- | --- |
| AC-1 | 达成 | 空行输入 `/` 选「画板」→ 快照 `.doc-body` 子节点与段落 top | 插入前 `[P"第一段内容"(257), P"第二段内容"(292), P空(327)]` → 插入后 `[P(257), P(292), DIV.board-block(334), P空(711)]`；标题「画板」；两段 top 257/292 → 257/292 不变 |
| AC-2 | 达成 | 同页插两块画板，板 1 画 roundRect，读后端 nodes 与像素 | boardId=320/321；板 1 nodes=1、编辑器墨点 18386；板 2 nodes=0、墨点 0 |
| AC-3 | 达成 | 双击进全屏编辑器，Esc 退出读选区 | editor/toolbar 各 1、editor canvas 2；退出后选区 `paraIndex=0, offset=5, text="第一段内容"` 与进入前逐字段相同 |
| AC-4 | 达成 | reader 登录打开含画板页 | 块数 1、提示「只读」、预览墨点 16728；双击后 editor/toolbar/editor-canvas 均为 0 |
| AC-5 | 达成 | 读 Konva stage x/y/scale + 缩放标签 | 空格平移 (0,0)→(100,60)；Ctrl 滚轮 scale=1.210；「缩放至 100%」后 scale=1、标签 100% |
| AC-6 | 达成 | 读 `.board-stage` 计算样式 backgroundImage | 开=linear-gradient、关=none、再开=linear-gradient（aria-pressed true→false→true） |
| AC-7 | 达成 | R 后读工具激活项、节点 subtype、选择层手柄 | subtype=roundRect、工具=圆角矩形、选择层 groups=1、手柄 8 个 |
| AC-8 | 达成 | O/D/直线工具落图读节点宽高 | 圆形 140×140（宽高相等）、菱形 160×110、直线 200×0 |
| AC-9 | 达成 | 双击矩形→textarea 输中文→读 node.text 与 Konva Text→Delete | node.text=整串中文；Konva Text `w=150 h=76 fs=14`（随宽换行成多行）；Delete 后该节点消失、无残留 |
| AC-10 | 达成 | 文本工具灌 1500 字符再灌第 1501 个 | 1500 后 value.length=1500；再灌 1 个后仍 1500；提示「单个文本框最多 1500 个字符」 |
| AC-14 | 达成 | 拖 SE 手柄读宽高；Shift 拖读宽高比 | 170×96 → 260×96（宽 +90、高不变）；Shift 拖后 368.3×136，宽高比 2.708→2.708 |
| AC-15 | 达成 | 拖旋转手柄读 rotation 与宽高 | rotation 0→52.4°；368.3×136 尺寸不变 |
| AC-19 | 达成 | CDP `Input.imeSetComposition`/`insertText` 驱动真实 IME 管线 | compositionstart→update(zhongwen)→…→update(中文)→compositionend；组合中 value="zhongwen" 而 node.text=""；选词后 value/node.text="中文"；组合态 Enter keydown `isComposing=true`，画板未关闭、文本未提交 |
| AC-20 | 达成 | 新建 roundRect→记录节点与像素外接盒→reload→再读 | 节点 `{x:175, y:152, w:170, h:96, rot:0}` 刷新前后逐字段相同；预览像素外接盒 `{174,151,345,248}` 前后一致 |

### 9.3 正文画板块渲染（本轮新增，单列证据）

修复前该块只显示空网格（canvas 存在但无墨点）；修复后四项证据：

1. **canvas 像素墨点数 > 0**：编辑器内 18386，退出编辑器后正文预览 16728，刷新后 16728（`getImageData` 统计 alpha>0 像素）。
2. **三层计数一致**：预览 `BoardStage props.nodes.length` = 1 = store `nodesOf(boardId).length` = 1 = `GET /api/boards/{id}` 的 `nodes.length` = 1。
3. **退出编辑器不刷新正文立刻可见**：关编辑器后约 600ms 内正文预览墨点 16728（无需刷新）。
4. **刷新后仍可见**：`page.reload()` 后正文预览墨点 16728，三层计数仍一致。

### 9.4 其它指定核对

- **表格上方留白**：编辑态 `.tableWrapper` margin-top=54px；阅读态 32px；再切回编辑态 54px。
- **阅读/编辑模式切换控制台错误**：无画板基线页 17 条、含画板页 13 条，含画板页无新增错误类型（`boardOnly=[]`）；错误均为既有 E-1（`insertBefore`/`emitsOptions`/`nextSibling`/`subTree`）。
- **全屏编辑器交互回归**：8 向手柄、Shift 等比、旋转不改宽高、中文文字覆盖层、AC-20 刷新落库保持 6/6 通过（`/tmp/boardtest/reg-board.mjs`）。

### 9.5 既有功能回归（8 项全过）

| 功能 | 核对方式 | 结果 |
| --- | --- | --- |
| 正文编辑 | 输入标记→等自动保存→reload→读正文 | 保存状态「已保存 · 刚刚」，刷新后标记仍在 |
| 评论 | 评论框 Ctrl+Enter 发表→读面板+API | 面板出现、`GET /api/pages/{id}/comments` 计数 1 |
| 收藏 | 更多→收藏→GET 页面 | favorite=true |
| 快捷方式 | 更多→添加到快捷方式→GET /api/shortcuts | 条数 0→1 |
| 版本历史 | 「历史版本」→读面板 | 面板打开、标题「版本历史」 |
| 通知中心 | 侧栏「通知」→读面板 | 面板打开、标题「通知」 |
| 回收站 | 侧栏「回收站」→读面板 | 面板打开、标题「回收站」 |
| 全局搜索 | Ctrl+K 输入「回归」→读结果 | 命中 7 条 |

### 9.6 问题清单（分级）

- **阻断**：无。
- **中**：无。
- **低**：沿用上轮 N-1（`BoardTextOverlay` 组合态分支只 `stopPropagation`、未 `preventDefault`）、N-2（构建产物引擎 chunk 命名为 `lib-*.js`，建议显式命名 `konva-*.js`）——本轮未改动、未复测这两处代码级建议。
- **既有缺陷**：E-1（阅读/编辑态切换 Vue patch 报错 `insertBefore`/`emitsOptions` 等）——本轮在无画板与含画板两页均复现，含画板页无新增错误类型，确认与画板/本轮修复无关。
- **遗留**：R-1（AC-19 系统候选框外观与真机输入手感）——仍为环境依赖（headless Chrome 不渲染系统候选窗格、本机输入法为 ABC），本轮用 CDP 真实 IME 管线给出组合事件链与行为证据，真机人工手感仍待 SC-5 归档时补测。

### 9.7 总体判定（本轮）

> ## **approved**

修复 `1aa1086` 有效：正文画板块确实渲染画布对象（§9.3 四项证据齐全），14 条 AC 在修复后 HEAD `e091879` 上重跑全部达成，8 项既有功能回归未被破坏，未发现新增阻断/中等级问题。
