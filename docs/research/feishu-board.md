# 飞书「画板」产品形态与画布引擎技术选型证据（调研）

> 用途：为知序（团队知识库）「画板」功能补外部证据，供产品经理写 PRD（画板产品定义 / 实现方案 / 排期）。
> 调研日期：2026-12-07。飞书结论均来自公开帮助中心文章与飞书开放平台服务端 API 文档；第三方结论来自各项目 GitHub 仓库、npm 包元数据、bundlephobia 包体积统计与官方文档。
> 标注约定：`[来源: URL]` = 一手来源已确认；`[推断]` = 基于来源的推断、或来源未公开说明处，需另行验证。

---

## 〇、本次要回答的问题与范围

**要回答的问题**

1. 飞书云文档侧的「画板（Board）」到底长什么样、能干什么？——需要能直接翻译成需求条目的能力规格。
2. 画板在飞书的**数据模型**上是什么？（独立文档类型，还是文档里的一个块？）
3. 有哪些**可用的第三方画布引擎**？各自的许可证、维护活跃度、Vue 3 + TypeScript 集成方式、中文 IME 兼容性、协同能力、包体积各是什么？
4. 基于知序现有技术栈（Spring Boot 3.4 + MySQL 8 + Vue 3 + Vite + TS + Pinia + Tiptap 3，已有 ProseMirror OT 步骤流 + SSE 广播），**画板应该用什么实现**？

**目标用户**：知序的团队知识库使用者——空间管理员、可编辑成员、可阅读成员；以及需要用图表达流程 / 架构 / 思路的写作者（技术、产品、运营）。

**范围与假设**

- 范围限定在飞书**公开帮助中心**（`www.feishu.cn/hc`）与**飞书开放平台服务端 API 文档**能查到的画板规格；飞书客户端内的隐藏交互、灰度功能、未公开的内部规则不在范围内。
- 飞书帮助中心的「文档画板」栏目共 20+ 篇文章，本次逐篇抓取了其中 21 篇正文 + 开放平台 2 篇 API 文档作为一手来源（见第六节）。
- **用户给定的参考文档** `https://ocnhedt84ghu.feishu.cn/wiki/IfXzwSJHziXcCFkm7k6co6IHnFf` 属于企业租户内页，**需登录，无法公开获取**（与 T1《feishu-shortcuts.md》结论一致）。本文档全文没有引用、也没有推断这个链接里的任何飞书文档内容。
- **知序现状（已由负责人核实，本文不再重复验证）**：代码库里完全没有画板 / 白板 / canvas 功能；`画板|whiteboard|白板` 在 `src/` 与 `web/src/` 命中为 0；git 历史无画板提交；ROADMAP 与「更新计划」差距清单里也没有画板。**画板是一个全新的内容子系统，不是修 bug。**

---

## 一、飞书画板产品形态

### 1.1 定位：画板是「文档中的一种图形创作工具」，不是独立文档类型

- 官方定义：「画板是文档中的一种图形创作工具。飞书提供了大量的画板模板，帮助你高效绘制流程图、思维导图、组织架构图、泳道图等各种示意图。」[来源: https://www.feishu.cn/hc/zh-CN/articles/094832636759]
- 飞书**同时提供两种入口**，二者产出的数据结构相同、承载容器不同：
  - **在文档中插入画板**：「在文档中插入画板时，会在已有的文档中插入一个空白画板，已有的图文内容不受影响。」[来源: https://www.feishu.cn/hc/zh-CN/articles/094832636759]
  - **创建画板**：「创建画板时，会新建一个文档。该文档仅包含一个空白的画板，没有其他任何图文内容。」[来源: https://www.feishu.cn/hc/zh-CN/articles/094832636759]
- [推断] 因此在飞书的数据模型里，**画板本体是文档中的一个块**，而「创建画板」只是「新建一个恰好只含该块的文档」这一特例。开放平台 API 直接印证了这一点：「`block_type` 为 43 的 block 即为画板，对应的 `block.token` 就是画板的 `whiteboard_id`」[来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/overview]
- **权限继承**：「由于画板隶属于文档，所以分享画板时，画板的阅读、编辑、管理等权限和画板所在文档的对应权限一致。」[来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762]

### 1.2 入口与创建方式

| 入口 | 操作路径 | 来源 |
| --- | --- | --- |
| 文档内插入（工具栏） | 悬停空白行左端 `+` 图标 → 浮现工具栏点「画板」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/094832636759] |
| 文档内插入（斜杠菜单） | 行首或空格后输入 `/` → 工具栏点「画板」；输入 `/hb` 可快速定位 | [来源: https://www.feishu.cn/hc/zh-CN/articles/094832636759] |
| 创建（新文档） | 云文档首页 → `新建` > `画板` | [来源: https://www.feishu.cn/hc/zh-CN/articles/094832636759] |
| 创建（文档内） | 文档右上角 `+` 图标 > `画板` | [来源: https://www.feishu.cn/hc/zh-CN/articles/094832636759] |

- **进入编辑态**：双击画板进入编辑界面；或鼠标悬停在画板上，在浮现的工具栏中点击「编辑」[来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]。新建画板创建完成后会自动跳转到编辑页面 [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]。
- **设备要求**：支持在飞书桌面端、iPad 端操作 [来源: https://www.feishu.cn/hc/zh-CN/articles/094832636759]。

### 1.3 编辑界面布局（[推断] 基于官方截图描述归纳）

- **左侧竖向工具栏**：图形、文字、连线、便签、画笔、分区、思维导图、表格、图片、素材、模板库、评论、主题等；工具顺序**支持拖拽自定义**，窗口高度不足时部分工具收进底部菜单 [来源: https://www.feishu.cn/hc/zh-CN/articles/629258080541] [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]。
- **右上角操作区**：`···` 菜单（导出 / 导入 / 翻译 / 分享 / 设置）、设置面板（协作者光标、快捷创建、网格背景、精准框选、显示尺寸、编辑 / 阅读模式切换）[来源: https://www.feishu.cn/hc/zh-CN/articles/629258080541]。
- **右下角**：缩放菜单（缩放至 100%、全览、加减号）[来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]。
- **上下文浮动工具栏**：选中元素后浮现在元素周围，提供该元素的专属操作 [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898]。

### 1.4 画布交互规格（可直接转需求）

- **平移（3 种）**：① 按住鼠标右键拖动；② 按住空格 + 鼠标左键拖动；③ 点右下角小手图标或按 `H` 进入移动模式（再点一次或按 `H` 退出）[来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]。
- **缩放（2 种）**：① `Ctrl`（Win）/ `Command`（Mac）+ 鼠标滚轮；② 右下角缩放菜单点「缩放至 100%」或「全览」，或点加减号 [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]。
- **网格背景**：可开关；`Shift + G` 快捷键；也可右键菜单「显示网格 / 隐藏网格」[来源: https://www.feishu.cn/hc/zh-CN/articles/629258080541]。
- **精准框选（可开关）**：「在画板中随意框选一片区域，系统会自动精准定位并选中该区域包含的所有**完整元素**，只有部分内容被框选的元素不会被选中。」[来源: https://www.feishu.cn/hc/zh-CN/articles/629258080541]
- **显示尺寸（可开关）**：缩放图形 / 图片时，在元素右下角显示实时尺寸 [来源: https://www.feishu.cn/hc/zh-CN/articles/629258080541]。
- **快捷创建（可开关，`Shift + Q`）**：选中图形时四周出现浅蓝色圆点，点击快速创建相同图形 [来源: https://www.feishu.cn/hc/zh-CN/articles/629258080541] [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898]。
- **拖动参考线**：移动图形时画布自动显示参考线辅助排版；按住 `Shift` 拖拽可沿水平 / 竖直方向移动 [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]。
- **旋转**：选中图形后点左下角旋转图标拖动 [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898]。
- **等比拉伸**：拖动边或角可拉伸，按住 `Shift` 等比例拉伸 [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898]。
- **编辑 / 阅读模式切换**：阅读模式下选中元素不显示编辑按钮，仅能查看和评论 [来源: https://www.feishu.cn/hc/zh-CN/articles/629258080541]。

### 1.5 画板与文档 / 表格 / 多维表格的关系（含无法直接回答的部分）

**已确认的事实**

| 关系维度 | 结论 | 来源 |
| --- | --- | --- |
| 与「文档」 | 画板是**文档中的一个块**（`block_type = 43`），`block.token` 即 `whiteboard_id`；也可「创建」成独立文档（该文档只含这一个块） | [来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/overview] [来源: https://www.feishu.cn/hc/zh-CN/articles/094832636759] |
| 权限 | 画板权限**继承所在文档**，无独立权限体系 | [来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762] |
| 与「幻灯片」 | 可把文档里的画板复制粘贴进幻灯片，但「粘贴后的画板与源内容会**失去关联**，仅支持在幻灯片中编辑内容。幻灯片和文档中的画板内容**无法实现同步**」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/421228362939] |
| 与「旧版流程图 / UML 图」 | 可「升级为画板」；升级后**原流程图保留**，新画板自动添加到原图下方，且「升级后的图形可能跟原图形不完全一致」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/044044598089] |
| 与「多维表格」 | 公开文档中**未发现**画板与多维表格之间的引用 / 视图 / 仪表盘关系说明 | [推断]（基于已抓取的 21 篇画板文章 + 2 篇开放平台文档均未提及） |

**本次调研无法直接回答、需产品经理拍板或实测飞书客户端确认的部分**

1. 画板能否被**表格 / 多维表格**按行、按字段引用或联动（类似文档引用表格数据）？公开文档无任何说明。
2. 画板能否作为**多维表格仪表盘 / 视图**里的一个组件？
3. **页面间引用**：画板是否支持像文档锚点链接那样，被另一个页面「引用 / 嵌入 / 同步」？公开文档只说明画板内文字可加超链接指向其它文档 [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]，未说明画板本身能否被跨页面引用。
4. 画板是否有**独立的「演示 / 放映模式」**？公开帮助中心只有「在文档中使用演示模式」和「在视频会议中投屏画板」（后者会「参会人自动跟随分享者的光标」，参会人双击页面或滚动鼠标即可自由浏览）[来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762]，**未见画板专属的放映模式**。
5. 画板能否被**其它文档以「嵌入」方式整块引用**（类似飞书文档里的同步块）？未确认。

### 1.6 硬性容量与技术限制（写 PRD 时应直接采用）

| 限制项 | 数值 | 来源 |
| --- | --- | --- |
| 单个文本框字符数 | 最多 **1,500** 字符（汉字 / 字母 / 数字 / 标点 / 空格各计 1） | [来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067] |
| 画板内表格 | 最大 **100 行 × 100 列**，累计最多 **10,000 个单元格** | [来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067] |
| 画板总容量 | 最多 **600 个**含 1,500 字符的文本框，**或 6,000 个**没有文本的基础图形；文本框越少可容纳图形越多 | [来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067] |
| 数学公式 | **不支持** | [来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067] |
| 画板内版本历史 | **不支持**。只能查看文档历史了解大致变更，「画板内的具体内容变更不会高亮展示」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067] |
| 硬件要求 | 依赖 **WebGL / 硬件加速**；未开启时提示「浏览器未开启 WebGL，画板无法加载」，并建议开启 Chrome 图形加速 | [来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067] |

> [推断] 最后一条对知序有直接排期含义：**知序的画板若走 Canvas 2D 而非 WebGL，可绕开飞书这条限制**；反之若照搬飞书走 WebGL 渲染，就要接受低配内网机器打不开的风险。建议知序优先用 Canvas 2D（见第五节）。

---

## 二、核心能力清单

> 每条均标注一手来源。产品经理可直接把「能力 + 来源」搬进 PRD 的功能清单表。

### 2.1 对象类型

| # | 能力 | 规格要点 | 来源 |
| --- | --- | --- | --- |
| 1 | **几何图形（流程图形状）** | 支持矩形、三角形、直线、菱形等，创作流程图、时序图、组件图等；工具栏「图形」菜单可展开全部形状（含「更多图形」） | [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898] |
| 2 | **图形快捷键** | `R` 圆角矩形、`S` 矩形、`O` 圆形、`D` 菱形；先按快捷键再点画布落位 | [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898] |
| 3 | **图形连续创建** | 选中图形后四周浅蓝圆点，点击 / 拖拽即可快速新建同形或换形状 | [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898] |
| 4 | **文字（文本）** | `T` 键或工具栏插入；文字超出文本框自动换行；`Enter` / `Shift+Enter` 手动换行；图形和便签内也可直接输入文字 | [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032] |
| 5 | **文字样式** | 工具栏可调文字颜色、背景色、字号、列表、下划线、超链接、对齐方式；**明确「不支持调整字体」** | [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032] |
| 6 | **便签（sticky note）** | 9 种颜色；快捷键 `N`；便签间可用 `Tab` 在右侧新建；可显示作者名、默认彩色背景；可调文字色 / 背景色 / 字号 / 列表 / 对齐 / 粗体 / 删除线 / 链接 | [来源: https://www.feishu.cn/hc/zh-CN/articles/874281326260] |
| 7 | **图片** | 工具栏上传或粘贴（粘贴自动上传）；支持 png / jpg / svg；可裁剪（默认比例或自定义比例，`Enter` 进入 / 完成，`Esc` 取消，可「重置图片」） | [来源: https://www.feishu.cn/hc/zh-CN/articles/326570213852] |
| 8 | **自由绘制（画笔）** | `P` 或工具栏进入；画笔 / 荧光笔 / 橡皮擦（`P` / `Shift+P` / `E`）；可调笔粗细与颜色；橡皮擦只擦手绘内容；可对多个手绘图批量调粗细和颜色；`V` 或 `Esc` 退出 | [来源: https://www.feishu.cn/hc/zh-CN/articles/255766186128] |
| 9 | **连接线 / 流程箭头** | 四种：直线、直线连接线、折线连接线、曲线连接线；可调端点样式、箭头方向、颜色、透明度、虚实、粗细；折线 / 曲线可拖拽蓝色标识拉伸；交叉处可用「跨线」画圆弧表达层级 | [来源: https://www.feishu.cn/hc/zh-CN/articles/132979810163] |
| 10 | **连线说明文本** | 双击连线或选中按 `Enter` 添加；可调文字方向、颜色、背景色、字号、粗体 / 斜体 / 超链接 / 下划线；**依附于连线**，移动连线时随之移动 | [来源: https://www.feishu.cn/hc/zh-CN/articles/132979810163] |
| 11 | **分区（section / 帧）** | 4 种预设尺寸 16:9 / 4:3 / 1:1 / A4 + 自定义；可调背景色与透明度；标题可重命名；`Shift + S` 插入；移动分区时区内图形跟随，拉伸分区时区内图形大小位置不变 | [来源: https://www.feishu.cn/hc/zh-CN/articles/084151501421] |
| 12 | **素材库** | 通用设计素材、原型设计素材、用户头像、项目管理图标、云计算图标、表情、贴纸；支持搜索、按分类浏览、「固定到侧边栏」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/547991845172] |
| 13 | **表格** | 画板内支持表格，API 层有容器型节点 `table`；上限 100×100 = 10,000 单元格 | [来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/data-structure] [来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067] |
| 14 | **思维导图 / 树状图 / 时间线** | 三种可选；双击或选中后单击节点编辑文字，`Shift+Enter` 换行；`Enter` 加兄弟节点、`Tab` 加子节点、`Shift+Tab` 加父节点、节点右侧 `+` 加子节点；**移动端仅可查看不可编辑** | [来源: https://www.feishu.cn/hc/zh-CN/articles/728977871585] |
| 15 | **泳道图** | 垂直泳道 / 水平泳道（在「图形 > 更多图形」里）；靠近泳道边界或单元格中线时出现蓝色辅助线；可增删改泳道标题；未放进泳道的图形不会嵌入泳道 | [来源: https://www.feishu.cn/hc/zh-CN/articles/689348483926] |
| 16 | **代码块 / PlantUML** | 画板栏目下有「使用 PlantUML 代码绘图」条目 | [来源: https://www.feishu.cn/hc/zh-CN/articles/688002883870]（栏目导航） |

> 说明：飞书画板**没有**「代码块」作为独立对象类型；API 节点类型列表中亦无 code 节点，仅有 `svg`（svg 图形）[来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/data-structure]。[推断] 代码在画板里的形态是 PlantUML 绘图 → 转为图形节点，而非可编辑代码对象。

### 2.2 编辑与排版

| # | 能力 | 规格要点 | 来源 |
| --- | --- | --- | --- |
| 17 | **多选 / 批量排版** | 选中 ≥2 个图形进入「批量排版模式」，**最多 100 个**；选中连接线或泳道时会被自动过滤，仅排版图形 | [来源: https://www.feishu.cn/hc/zh-CN/articles/092268021432] |
| 18 | **等宽 / 等高 / 相同大小** | 两种口径：① 取选中集合中最宽 / 最高 / 最大的图形；② 以选中任一图形为基准。再点一次可取消，但保留已统一的效果 | [来源: https://www.feishu.cn/hc/zh-CN/articles/092268021432] |
| 19 | **批量联动调整尺寸** | 等宽状态下调某一个图形宽度，其余等宽图形同步变化；等高 / 相同大小同理 | [来源: https://www.feishu.cn/hc/zh-CN/articles/092268021432] |
| 20 | **智能整理（网格布局）** | 排版模式下点「整理」进入网格化布局，出现粉色间距线可拖拽批量调间距；快捷键 `Ctrl+Alt+T` / `⌘+⌥+T`；双击空白或点「退出」退出排版模式 | [来源: https://www.feishu.cn/hc/zh-CN/articles/092268021432] |
| 21 | **填充 / 描边 / 透明度** | 填充色（预置 + 自定义）、填充透明度；边框支持无边框 / 实线 / 虚线 / 点状虚线，可调粗细、颜色、透明度，支持「自动边框色」匹配填充色 | [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898] |
| 22 | **层级 / 锁定 / 翻转 / 复制样式** | 上下文工具栏 `···` 提供「调整层级、锁定或解锁、翻转、复制图形样式」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898] |
| 23 | **复制 / 粘贴 / 创建副本** | 图形、素材、连线均支持复制粘贴与创建副本；连线及说明还支持旋转、锁定、删除 | [来源: https://www.feishu.cn/hc/zh-CN/articles/132979810163] [来源: https://www.feishu.cn/hc/zh-CN/articles/547991845172] |
| 24 | **删除** | 右键「删除」、工具栏 `···` > 删除，或直接按 `Delete` | [来源: https://www.feishu.cn/hc/zh-CN/articles/696582613898] |
| 25 | **搜索与替换** | `Ctrl+F` / `⌘+F` 打开；搜索结果中当前定位文本**红色高亮**，其余命中文本**黄色高亮**；支持单条替换与「全部替换」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/274864138340] |
| 26 | **主题** | 左侧工具栏「主题」可切换，影响图形的默认背景色与边框样式 | [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032] |

> **撤销 / 重做**：飞书画板的公开帮助文档中**没有**单列撤销 / 重做条目。[推断] 飞书画板**具备**撤销 / 重做（画板作为编辑器通常内置），但具体快捷键与粒度未在公开文档中说明 → **需产品经理拍板时以实测为准，或直接沿用知序现有编辑器习惯**。

### 2.3 模板、导入导出与其它

| # | 能力 | 规格要点 | 来源 |
| --- | --- | --- | --- |
| 27 | **官方模板库** | 画板编辑页可进入模板库（空白画板中心点「模板」超链接，或左侧工具栏顶部模板库图标）；支持浏览 / 搜索 / 预览 / 「使用」插入 | [来源: https://www.feishu.cn/hc/zh-CN/articles/688002883870] |
| 28 | **官方模板品类** | 流程图、时间线、里程碑、组织架构图（新）、系统架构图、垂直泳道图、时序图、思维导图、增长飞轮、金字塔、雷达图、移动端线框原型图、快速复盘、商业模式画布 | [来源: https://www.feishu.cn/hc/zh-CN/articles/688002883870] |
| 29 | **社区模板** | 除官方模板外还有社区模板库 | [来源: https://www.feishu.cn/hc/zh-CN/articles/668377664091] |
| 30 | **导入** | **仅支持 draw.io 格式**；「不支持导入 Xmind 等其他格式，导入后的图形可能跟源文件不完全一致」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/018852745122] |
| 31 | **导出（整体）** | 导出 > 下载为图片：PNG（大 / 中 / 小三种尺寸）或 PDF（矢量，可任意缩放不失真）；可选透明背景 | [来源: https://www.feishu.cn/hc/zh-CN/articles/553971997356] |
| 32 | **导出（局部）** | 选中元素 > `···` > 复制为图片；快捷键 `Ctrl+Shift+C` / `⌘+Shift+C`；另有「导出 > 复制图片到粘贴板」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/553971997356] |
| 33 | **导出水印** | 「下载的图片**默认携带水印**。如需去除水印，请联系管理员。」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/553971997356] |
| 34 | **翻译** | 画板级「翻译为」或文档级「翻译」；支持 **18 种**目标语言（含简体中文、繁体中文、英语、日语、韩语等）；翻译态悬停可看原文与译文 | [来源: https://www.feishu.cn/hc/zh-CN/articles/518046367492] |
| 35 | **移动端支持** | iPad：创建 / 查看 / 编辑 / 画板内评论 / 分享 / 导入导出；安卓平板：查看 / 编辑 / 分享（不支持创建、导入导出）；手机端：仅查看、分享 + 少量基础编辑；**思维导图移动端只读** | [来源: https://www.feishu.cn/hc/zh-CN/articles/758840394486] |

### 2.4 明确**没有**的能力（避免知序误抄）

- **无画板内版本历史**：「支持查看画板内容的历史编辑记录吗？答：不支持。」[来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067]
- **无数学公式**：[来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067]
- **无跨格式导入**（除 draw.io 外）：[来源: https://www.feishu.cn/hc/zh-CN/articles/018852745122]
- **无 SVG 导出**（只有 PNG 与 PDF 矢量）：[来源: https://www.feishu.cn/hc/zh-CN/articles/553971997356]

---

## 三、协作与存储模型

### 3.1 飞书画板的协作能力（可直接转需求）

| 能力 | 规格要点 | 来源 |
| --- | --- | --- |
| **协作者光标** | 右上角设置开关，快捷键 `Ctrl+Alt+\` / `⌘+⌥+\`；开启后右上角显示他人头像；他人正在编辑或演示时显示其**光标移动轨迹** | [来源: https://www.feishu.cn/hc/zh-CN/articles/629258080541] [来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762] |
| **跟随某人** | 点协作者头像开始跟随，再点一次结束；**移动或缩放画布、编辑画板内容之后会自动停止跟随** | [来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762] |
| **元素级评论** | 三种入口：① 文档内 hover 画板 → 右上「画板内评论」→ 点目标元素；② 画板内左侧工具栏「评论」→ 点目标元素；③ 选中元素 → 浮动工具栏「评论」。`Esc` 退出评论状态 | [来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762] |
| **整体评论** | 文档内 hover 画板 → 浮动工具栏「评论」，或画板左上角工具栏「评论」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762] |
| **@ 提及** | 画板中输入 `@` 选择人员；**默认不发通知**，需勾选「同时发送通知」/ 悬停人名点「通知」/ 授予阅读或编辑权限后「授权并通知」 | [来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762] |
| **分享** | 两种：文档内 hover 画板 → 「分享链接」图标；画板编辑页右上「分享」复制链接。**权限继承所在文档** | [来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762] |
| **视频会议中演示** | 分享者进入画板后，参会人**自动跟随分享者光标**；参会人双击页面或滚动鼠标可自由浏览；自由浏览下有编辑权者可编辑 | [来源: https://www.feishu.cn/hc/zh-CN/articles/924390145762] |
| **阅读 / 编辑模式** | 有编辑或管理权限者可切换；阅读模式仅能查看和评论 | [来源: https://www.feishu.cn/hc/zh-CN/articles/629258080541] |

### 3.2 飞书画板的存储模型（开放平台 API 的一手证据）

**核心概念**

- **画板（whiteboard）**：`whiteboard_id` 唯一标识；元数据只有三个字段：

  ```
  "whiteboard": { "id": string, "title": string, "theme": int }
  ```

  [来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/overview]
- **画板 = 文档中的块**：`block_type = 43` 的 block，`block.token` = `whiteboard_id` [来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/overview]
- **节点（node）**：画板内每个图形都是一个节点，**构成一棵树**：`parent_id` 指向父节点（为空表示直接挂在画板下），`children_id` 指向子节点 [来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/overview]

**节点类型（容器型可作为父节点）**

| 类型 | 描述 | 容器 | 类型 | 描述 | 容器 |
| --- | --- | --- | --- | --- | --- |
| `composite_shape` | 基础图形 | 否 | `section` | 分区 | **是** |
| `text_shape` | 文字图形 | 否 | `table` | 表格 | **是** |
| `connector` | 连线 | 否 | `group` | 组合图形 | **是** |
| `sticky_note` | 便签 | 否 | `life_line` | 对象生命线 | **是** |
| `paint` | 画笔 | 否 | `table_uml` | 类图 | 否 |
| `image` | 图片 | 否 | `table_er` | 实体关系图 | 否 |
| `svg` | svg 图形 | 否 | `activation` | 控制焦点 | 否 |
| `mind_map` | 思维导图节点 | 否 | `combined_fragment` | 组合片段 | 否 |

[来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/data-structure]

**`composite_shape` 的形状子类型**（共 60+，节选，与流程图 / UML / 架构图强相关）：
`round_rect`（圆角矩形）、`round_rect2`（全圆角）、`rect`、`ellipse`（圆形）、`diamond`（菱形）、`triangle`、`right_triangle`、`hexagon`、`pentagon`、`octagon`、`star`、`cylinder`（圆柱）、`cube`（立方体）、`cloud`（云朵）、`bubble` / `rect_bubble`（气泡）、`parallelogram`、`trapezoid`、`step` / `step2`、`cross`、`circular_ring`（圆环）、`pie`（扇形）、`brace` / `brace_reverse`（花括号）、`forward_arrow` / `backward_arrow` / `double_arrow`、`flow_chart_*` 系列（流程图圆角矩形 / 判定 / 数据 / 数据库 / 手动操作 / 准备 / 消息队列 / 跨页引用）、`predefined_process`（预定义流程）、`manual_input`、`delay_shape`、`document_shape`、`note_shape`（注释）、`actor`（角色小人）、`class_interface` / `classifier`（类图）、`component_shape` / `component_interface` / `component_required_interface` / `component_assembly`、`data_process` / `data_store` 系列、`state_start` / `state_end`（状态图）。
[来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/data-structure]

**属性（attributes）按节点 type 对应**，形如 `Shape` / `TextShape` / `Connector` / `Section` / `Table` / `Group` / `TableUml` / `TableEr` / `StickyNote` / `Paint` / `Image` / `Svg` / `Lifeline` / `MindMapRoot` / `MindMapNode` 等；其中旧的 `mind_map` 属性已标记 `read_only`，拆分为 `mind_map_root` 与 `mind_map_node` [来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/data-structure]

**开放 API 表面**（说明飞书把画板做成了**可编程的一等公民**，这对知序的架构决策有参考价值）

| 方法 | 路径 | 权限 |
| --- | --- | --- |
| GET 获取所有节点 | `/open-apis/board/v1/whiteboards/:whiteboard_id/nodes` | 画板节点读权限 |
| POST 创建节点 | `/open-apis/board/v1/whiteboards/:whiteboard_id/nodes` | 画板节点写权限 |
| GET 获取画板主题 | `open-apis/board/v1/whiteboards/:whiteboard_id/theme` | 画板节点读权限 |

[来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/overview]

> [推断] 注意：开放 API **只暴露「获取所有节点」与「创建节点」** 两类节点级操作，**没有暴露「更新 / 删除 / 移动」节点**。[推断] 这说明飞书的画板写入走的是它内部的私有通道（增量 op 流），而不是公开的 REST CRUD。反过来看，**知序若把画板设计成「节点树 + 增量 op」双层结构，是与飞书同构的**，也更容易把画板接进现有 OT 通道。

### 3.3 知序现有协同通道的形状（画板要接入的「插槽」）

> 以下为对工作目录代码的实读，不是外部来源，属于事实陈述。

- 后端 `PageController` 已有 `GET /api/pages/{id}/live` 返回 `SseEmitter`，以及 `GET /api/pages/{id}/collab/state`、`POST /api/pages/{id}/collab/steps`、`POST /api/pages/{id}/collab/snapshot`、`POST /api/pages/{id}/collab/meta`。
- `PageLiveService` 广播的消息类型为：`hello`、`draft`、`saved`、`collab-steps`、`collab-snapshot`、`collab-meta`、`readers`。
- 前端 `web/src/views/PageView.vue` 用 `EventSource` 建立**每页一条** SSE 连接，监听 `onmessage`。
- 协同算法是 `prosemirror-collab` 的 **OT 步骤流**：服务端按版本确认步骤，客户端 rebase 未确认的本地操作。

**这意味着：画板如果要复用同一条 SSE 连接，需要新增消息类型（例如 `board-ops`）；但画板对象操作无法直接套用 ProseMirror 的 OT。** 详见第五节「前置风险 ③」。

---

## 四、第三方画布方案对比

### 4.1 对比表（数据采集日期 2026-12-07）

> **体积口径说明**：`gzip` 为 bundlephobia 统计的**打包后 gzip 大小**（更接近真实首屏成本）；`unpacked` 为 npm tarball 解包体积（含源码 / 类型 / 资源，**不代表浏览器实际下载量**，仅用于粗略衡量仓库体量）。
> **许可证口径**：`GitHub API` 一列会显示 `NOASSERTION`，表示 GitHub 未能自动识别仓库根目录的许可证文件；此时以 npm `license` 字段与项目官方说明为准。

| 维度 | **Excalidraw** | **tldraw** | **Fabric.js** | **Konva** | **Paper.js** |
| --- | --- | --- | --- | --- | --- |
| **仓库** | `excalidraw/excalidraw` | `tldraw/tldraw` | `fabricjs/fabric.js` | `konvajs/konva` | `paperjs/paper.js` |
| **许可证** | **MIT**（GitHub API 与 npm `license` 均为 MIT） | **tldraw License（源码可见，非 OSI 开源）**；免费版条款明文「**Not to use the Software in Production Environments**」，生产环境需商业授权 + License Key | **MIT**（GitHub API 与 npm 一致） | **MIT**（npm `license` 字段；GitHub API 返回 `NOASSERTION`） | **MIT**（npm `license` 字段；官方 About 页原文 "released under the permissive MIT License"；GitHub API 返回 `NOASSERTION`） |
| **GitHub 星标** | ~137,000 | ~51,751 | ~31,573 | ~15,099 | ~15,236 |
| **最近一次发布** | `v0.18.1` — **2026-04-21** | `v5.7.0` — **2026-12-02** | `v740`（7.4.0）— **2026-05-18** | `10.13.0` — **2026-12-04** | `v0.17.0` — **2026-11-03** |
| **最近一次提交** | **2026-12-06** | **2026-12-06** | **2026-12-04** | **2026-12-04** | **2026-12-05** |
| **npm 最新版 / 发布日** | `0.18.1` / 2026-04-20 | `5.7.0` / 2026-12-02 | `7.4.0` / 2026-05-18 | `10.13.0` / 2026-12-04 | `0.17.0` / 2026-11-03 |
| **gzip 体积** | **345 KB**（raw 1.07 MB） | **557 KB**（raw 1.83 MB） | **90 KB**（raw 292 KB） | **56 KB**（raw 188 KB） | **119 KB**（raw 337 KB） |
| **npm unpacked 体积** | 46.8 MB | 16.7 MB（`@tldraw/editor` 8.7 MB） | 22.2 MB | 2.0 MB | 9.4 MB |
| **Vue 3 + TS 集成方式** | ❌ **官方是 React 组件**：`@excalidraw/excalidraw` 的 peerDependencies 为 `react` + `react-dom`；官方安装文档标题即为 "Install the @excalidraw/excalidraw **React component**"。Vue 侧只有第三方桥接包 `vue-excalidraw`（MIT，0.1.0，2026-02-13，peer 仍需 `react` + `react-dom` + `vue ^3.4`），等于把 React 运行时拖进 Vue 应用 | ❌ **全系 React 绑定**：`tldraw` / `@tldraw/editor` / `@tldraw/sync` 的 peerDependencies 均为 `react` + `react-dom`；npm 上检索 "tldraw vue" **无任何 Vue 包**，只有 `@tldraw/state-react` 等 React 绑定 | ✅ **框架无关**，纯 TS：ESM 入口 `./dist/index.mjs`，自带 `./dist/index.d.ts`，**无 peerDependencies**；可在 Vue 3 `<script setup>` 的 Composition API 里直接 `new Canvas(...)` 管理实例，作为 Tiptap 自定义 NodeView | ✅ **框架无关 + 官方 Vue 包装器**：`vue-konva`（MIT，4.0.1，2026-09-04，peer `konva>7` + `vue ^3`）；Konva 自带 `./lib/index.d.ts` | ✅ **框架无关**，自带 `dist/paper.d.ts` 类型定义，无 peerDependencies；Scene Graph / DOM 模型，可在 Vue 3 中直接 `new paper.Project(canvas)` |
| **中文 IME 兼容性依据** | ✅ **有明确的 IME 处理代码与长期维护记录**：`pull/446`（2020-01-18）「Ignore enter `keydown` events that are part of composition」；`issues/228`（2020-01-07）「Can't handle Chinese characters in text input」；`pull/12552`（2026-11-05，**仍 open**）「ignore the keys of an IME composition」；`pull/12695`（2026-11-20，**仍 open**）「ignore Enter during IME composition in frame name input」→ 说明 IME 组合态被当作**一等公民**持续维护 | ⚠️ **有过真实缺陷、已修**：`issues/5539`（2025-03-03）「IME Enter key causes text duplication in Chrome」，由 `pull/5540`（同日）修复 | ⚠️ **历史上问题最多，但已修**：内置 `IText` / `Textbox` 用**隐藏 textarea**（API 文档 HTML 中可见 `hiddenTextarea` / `hiddenTextareaContainer`）承载输入 → `issues/2473`「Cannot input Chinese character in iText in Chrome」、`issues/2179`「IText can't catch input via IME」、`issues/3069`「IText can not input chinese bug」，均由 `pull/2820`「fix(itext): fix bug that IME can not be inputted」修复。→ 教训：**canvas 内建文本编辑层是 IME 事故高发区** | ✅ **架构上规避**（非「已修 bug」而是**根本不自己实现文本编辑**）：官方文档原文「Users cannot edit Konva.Text content directly for many reasons. The Canvas API is not designed for text editing… **Konva has not support for such case. We recommend to edit the user input outside of your canvas with native DOM elements such as input or textarea.**」→ 输入交给**浏览器原生 DOM textarea**，IME 由浏览器负责，规避了 canvas 文本编辑层的坑。代价：光标 / 选区 / 字体度量同步、撤销栈、导出还原全要自己做 | ✅ **同上（架构性规避）**：`PointText` 是纯显示对象，Paper.js 不提供文本编辑 UI，需自行叠加 DOM 覆盖层 |
| **自带协同能力** | ❌ **开源 SDK 不含协同**：`packages/` 目录为 `common / element / excalidraw / fractional-indexing / history / laser-pointer / math / sloppy / utils`，**无 collab 包**。README 中的 "Real-time collaboration" 指托管站 `excalidraw.com`；自建需另起 WebSocket 房间服务（如 `excalidraw-room`）。付费的 Excalidraw+ 另计 | ✅ **有**：`@tldraw/sync` 提供自托管多人同步（含 presence / 远端光标），但**受同一 tldraw License 约束**，生产环境同样需要 License Key | ❌ 无 | ❌ 无 | ❌ 无 |
| **渲染范式 / 与自研渲染器的差异** | Canvas 2D + `rough.js` **手绘涂鸦风格**渲染；对象模型、选择 / 变换 / 手绘交互最完整，与「白板」心智最贴近，但**风格化**——做严谨的框图 / 架构图时手绘感是减分项 | Canvas 2D，场景图 + 形状工具最完整（含箭头、几何、文本、书签、嵌入媒体），产品化程度最高 | Canvas 2D + 完整对象模型（`FabricObject` 树），但**只提供基础图形能力**，无「白板级」交互（选择 / 变换手柄 / 对齐分布 / 分组均需自建） | Canvas 2D **场景图**（`Stage` / `Layer` / `Group` / `Shape`），**分组与变换天然一等公民**；同样只提供绘制与命中测试，无白板级交互 | **SVG** 渲染（画布上跑矢量）+ Scene Graph / DOM，矢量导出与打印质量最好，但 DOM 节点数多时**大画布性能最弱** |
| **许可证风险** | 🟢 MIT，无授权成本；集成进闭源产品只需保留版权声明 | 🔴 **免费版禁止生产环境使用**，必须采购商业授权（License Key），否则功能受限。**知序是内网生产系统，属于典型 Production Environment** | 🟢 MIT | 🟢 MIT | 🟢 MIT |

### 4.2 体积对比（gzip，2026-12-07 采集）

```
Konva        ████  56 KB   ← 最小
Fabric.js    ██████  90 KB
Paper.js     ████████ 119 KB
Excalidraw   ████████████████████ 345 KB   （且需额外 React 运行时）
tldraw       ████████████████████████████ 557 KB   （且需额外 React 运行时）
```

[来源: bundlephobia 公开统计，采集日期 2026-12-07]

> [推断] Excalidraw 与 tldraw 的真实首屏成本 **不止上表数字**：两者都要在 Vue 3 应用里额外引入 `react` + `react-dom`（生产版 React 18 约 42 KB gzip），且需要**跨框架 DOM 隔离**（React 根与 Vue 根并存），否则会与 Tiptap 的焦点管理、选区、粘贴事件互相干扰。以 Konva 为基线，选 Excalidraw 的**净增首屏成本约为 345 KB gzip + React 运行时 + 隔离改造**，量级是前者的 7 倍以上。

---

## 五、技术选型建议

### 5.1 结论先行

> **不建议现在自研渲染引擎；建议自研「画板语义层 + 操作同步层」，渲染层接入现成引擎。**

理由：

1. 自研 Canvas 渲染器要覆盖**命中测试、变换矩阵、层级与裁剪、缩放、矢量导出、脏区重绘**——这是图形学工作量，以人月计，且没有任何生态优势。[推断]
2. 而飞书画板的真正难点**不在渲染**，而在**产品交互**：框选 / 多选 / 变换手柄 / 对齐分布 / 分组 / 层级 / 连线吸附 / 撤销重做 / 多人光标。这些无论用哪个引擎都得自己做（5 个引擎**没有一个**提供完整白板交互或开箱协同）。[推断，依据第四节对比表]
3. 因此正确的切法是：**渲染层用引擎，语义层与同步层自研**。

### 5.2 首选方案：**Konva + 自研画板语义层 + 复用现有 SSE 通道**

**组成**

- 渲染层：`konva`（MIT，gzip 56 KB，最小）。
- Vue 集成：`vue-konva`（官方，MIT，peer `konva>7` + `vue ^3`）。
- 文本编辑：自研 DOM `textarea` 覆盖层（这是 Konva 官方推荐路径，IME 由浏览器原生处理）。
- 持久化：自研「画板节点树 + 增量 op」双层模型，对齐飞书的 `parent_id` / `children_id` 节点树设计。
- 协同：复用现有 `GET /api/pages/{id}/live` 的 SSE 连接，新增 `board-ops` 消息类型；画板 op 自建 op-log（见风险 ③）。

**为什么是 Konva（而非其它四个）**

| 理由 | 依据 |
| --- | --- |
| **唯一有官方 Vue 3 包装器、且无 React 运行时税** | `vue-konva` peer 为 `konva>7` + `vue ^3`；Excalidraw / tldraw 均强制 React peer |
| **体积最小，首屏压力可控** | gzip 56 KB，是 Excalidraw 的 1/6、tldraw 的 1/10；且可 `import()` 异步加载，不进主 chunk |
| **许可证零风险** | MIT；tldraw 在这里被直接排除 |
| **中文 IME 从架构上规避风险** | Konva 不自建 canvas 文本编辑层，改用原生 DOM textarea → 中文输入法候选框、组合态、上下键选词全部由浏览器处理，**不会重演 Fabric.js / Excalidraw 那类 canvas 内文本编辑的 IME 事故** |
| **分组 / 变换是场景图一等公民** | `Stage` / `Layer` / `Group` / `Shape` 层级模型，直接映射飞书的 `section`（分区）、`group`（组合图形）、`life_line`（容器型节点）；而 Fabric.js / Paper.js 需要自己拼 |
| **维护活跃** | `10.13.0` 发布于 2026-12-04，最近提交 2026-12-04（距调研日 3 天） |

**代价（必须诚实写进 PRD）**：Konva **只给你绘制与命中测试**。以下全部要自研：选择框、框选、多选、变换手柄（8 向）、等宽 / 等高 / 相同大小、智能整理网格、层级、旋转、吸附、连线路由、便签 / 文字 / 图片的上下文工具栏、撤销重做、文本覆盖层的字体度量同步、导出。
[推断，依据 konvajs.org 官方文档 "Konva has not support for [text editing]" 与其 API 范围]

### 5.3 备选方案

**备选 A（产品优先、交互优先）：Excalidraw SDK（MIT）**

- 适用场景：**画板被定位成独立文档类型 / 独立路由**（像飞书「新建 > 画板」那样一个只含画板的页面）。此时 React 依赖的隔离成本最低：整页交给 React，Tiptap 不在同一页面。
- 优势：选择 / 变换 / 手绘 / 拖拽交互**最完整**，中文 IME 已被显式处理且持续维护，免费 MIT。
- 代价：① 必须引入 `react` + `react-dom` 并在 Vue 应用里做跨框架挂载；② **协同要自建 WebSocket 房间服务**（开源 SDK 无 collab 包，托管版与 Excalidraw+ 是付费的）；③ 净增首屏成本 ≈ 345 KB gzip + React + 隔离改造。

**备选 B（协同优先）：tldraw**

- 优势：`@tldraw/sync` 提供**可自托管**的多人同步（含 presence / 远端光标），产品化程度最高。
- **不推荐**：免费 tldraw License 明文禁止在 Production Environment 使用，生产环境必须采购商业授权 + License Key。知序是内网生产系统，直接命中该条款。**除非公司已决定采购 tldraw 商业授权，否则不应进入候选。**

**明确排除**

- **Fabric.js**：内置 `IText` 隐藏 textarea 文本编辑层历史上是中文 IME 事故高发区；且缺少场景图式的分组 / 层级模型，框架图语义要自己拼。当前无独特优势。
- **Paper.js**：SVG 渲染在**大画板 + 大量节点**时性能最弱（飞书画板上限是 6,000 个基础图形量级）；同样无文本编辑、无协同。

### 5.4 首选方案的**前置风险**（四项 + 补充）

#### 风险 ①：包体积对首屏的影响

- Konva gzip **56 KB**、`vue-konva` 极小，**本身不是问题**；问题是**打包方式**。
- 知序 `web/package.json` 已引入 `html2canvas`(1.4.1)、`jspdf`(4.2.1)、`mermaid`(12.3.0)、`docx`(9.16.2)，这些才是首屏大头。
- **要求**：画板引擎必须用 `import()` **动态加载**（`const Konva = await import('konva')`），并拆成独立 chunk，**不得进主 chunk**。因为飞书的画板本身是「双击才进入编辑态」的独立编辑界面 [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]，知序也应做成**按需进入**，只在用户双击画板时才拉取引擎。
- [推断] 风险可控，但**必须写进验收标准**，否则很容易被 Vite 默认的静态 import 打进首屏。

#### 风险 ②：中文输入（IME）

- Konva 官方路径是「用原生 DOM `input` / `textarea` 在画布外编辑」[来源: https://konvajs.org/docs/sandbox/Editable_Text.html]。这意味着**中文输入法由浏览器原生处理**，可以绕开 canvas 文本编辑层的经典坑（对比 Fabric.js 的 `issues/2473` / `issues/3069` 与 Excalidraw 的 `pull/12552` / `pull/12695` 仍在 open）。
- **但真正的难点在别处**：输入法候选框需要锚定在**光标位置**。覆盖层 textarea 的屏幕坐标 → 画布坐标换算，必须考虑**画布缩放倍率 + 平移偏移 + 视口滚动 + 画板所在页面的滚动位置**四重变换。算错就会出现「候选框飘到别处」「打字位置偏移」「选完字光标跳位」——这是中文用户最先感知、也最不能接受的缺陷。
- **要求**：① 文字编辑必须用**隐藏 textarea + 绝对定位覆盖**（不是 `contenteditable` 富文本，避免各浏览器差异）；② 覆盖层与画布坐标的换算函数必须有**中文 IME 专项测试**（macOS 拼音 / Windows 微软拼音 / Linux 至少各一台），覆盖：组合中不触发画板快捷键、`Enter` 确认候选词不提交文本、`Shift+Enter` 换行、候选框锚定正确、缩放 / 平移画板后覆盖层跟随。
- [推断] 飞书画板文本框上限 1,500 字符、且**不支持调整字体** [来源: https://www.feishu.cn/hc/zh-CN/articles/725144504032]，知序第一版照抄能省掉「字体切换 + 字体度量差异」的大量工作量，建议采纳。

#### 风险 ③：与现有 OT / SSE 协同通道如何共存（**本次最大的技术风险**）

- 现有通道：ProseMirror **OT 步骤流**（`prosemirror-collab`）+ 单条 SSE 连接（`GET /api/pages/{id}/live`，消息类型 `hello / draft / saved / collab-steps / collab-snapshot / collab-meta / readers`）。
- **ProseMirror 的 OT 不可直接用于画板**：OT 的两两 transform 依赖「文档位置」可线性插值；画板对象（矩形、图片、连线）**没有共享的线性位置序列**，「两个并发操作谁在前」在图形语义下无定义。要复用 `prosemirror-collab`，等于要为画板另写一套 transform 规则，复杂度远超正文。
- **可行路径（建议）**：画板**独立于正文 OT**，自建 op-log：
  - 每次交互产出一个**对象级操作**：`{ opId, actorId, seq, boardId, type, payload }`，`type` ∈ `insert / remove / transform(x,y,w,h,rot) / updateText / updateStyle / group / reorder`；
  - 服务端按到达顺序（或 Lamport 序号）定序后写库，并通过**现有同一条 SSE 连接**广播新消息类型 `board-ops`；
  - 冲突策略建议**属性级合并**：`x/y/w/h/rotation` 各自 last-writer-wins，`text` 字段独立合并（避免拖动与打字互相覆盖）；
  - `transform` 与 `updateText` 必须**解耦成两个 op**，否则「A 在拖动、B 在改同一个对象的文字」会互相吞掉。
- [推断] 这条路线的额外成本主要是**服务端多一套 op 定序 + 快照 + 权限校验**，但它与现有 `PageCollabService` 的骨架同构，可以复用大部分心智模型。
- **替代方案（不推荐）**：引入 Yjs / CRDT。会让知序同时存在「正文 OT + 画板 CRDT」两套协同栈，学习与运维成本翻倍，且与现有版本历史、快照机制都不兼容。
- **风险量化**：这是把画板做进现有页面的**主要工程量来源**，建议在排期里**单独占一条，不与画板渲染开发并行估时**。

#### 风险 ④：许可证

- **首选 Konva = MIT**：无授权成本、无「生产环境禁用」条款、无 copyleft 传染性，可自由用于内网商业系统。可接受。
- **必须写进 PRD 的红线**：如果后续有人提议换成 **tldraw**，需要走采购流程——tldraw 免费 License 的 Conditions 明文写「**Not to use the Software in Production Environments**」，Permissions 仅授予 Development Environment 使用；生产环境需「separate commercial agreement」并配 License Key，且 SDK 内置 License Key 校验与水印显示机制。**知序是内网生产系统，直接命中该条款。**
- **Excalidraw = MIT**：可自由商用，集成进闭源产品仅需保留版权声明；**但需自建协同服务**（开源 SDK 无 collab 包）。
- [推断] 附带风险：若知序将来要**对外分发**（而不是纯内网部署），tldraw 的条款还有「不得作为独立产品分发」等额外限制 [来源: https://github.com/tldraw/tldraw/blob/main/LICENSE.md]。

#### 补充风险 ⑤：团队技能缺口

- 知序现有栈是 Vue 3 + Tiptap + ProseMirror，**团队无 canvas / 图形学经验**。Konva 的 `Stage / Layer / Group / Shape` 场景图模型、命中检测、变换（`x/y/scaleX/scaleY/rotation`）需要学习成本。
- 更关键的是：飞书画板的**产品核心竞争力**（框选、多选、8 向变换手柄、等宽 / 等高 / 相同大小、智能整理网格、对齐分布、分组、层级、旋转、吸附参考线）**没有任何一个引擎提供**，必须自研。[推断，依据第四节对比表]
- [推断] 这意味着画板项目的**工作量分布**大致是：渲染接入 ≈ 15%，白板交互自研 ≈ 40%，协同与持久化 ≈ 30%，文本编辑覆盖层 ≈ 15%。排期时应按这个比例估，**不能按「接个库就好了」估**。

### 5.5 给 PRD 的选型结论（一句话版）

> 渲染层用 **Konva**（MIT，56 KB gzip，官方 `vue-konva` 支持 Vue 3 + TS，架构上规避中文 IME 事故）；**不引入 React**，因此排除 Excalidraw 与 tldraw；**不引入 Fabric.js / Paper.js**（前者文本层 IME 事故多且缺场景图，后者大画板性能弱）。画板的**节点树模型对齐飞书**（`parent_id` / `children_id` + 容器型节点 `section` / `group` / `table`），**操作同步走现有 SSE 通道的新增消息类型**，**不试图把画板塞进 ProseMirror 的 OT**。

---

## 六、来源清单

> 访问日期均为 **2026-12-07**。飞书帮助中心的 25 条链接与开放平台 2 条链接**已逐条确认 HTTP 200**；第三方引擎链接中，GitHub 仓库 / release 页 / issue / PR 与官方文档页在调研过程中**均已实际取到内容**（见 6.4 的说明），npmjs.com 包页因站点对非浏览器 UA 返回 403（浏览器访问正常），npm 元数据本身通过 registry API 取得。

### 6.1 飞书帮助中心（已逐条确认 200）

| # | 文章 | 链接 |
| --- | --- | --- |
| 1 | 创建或插入画板 | https://www.feishu.cn/hc/zh-CN/articles/094832636759 |
| 2 | 编辑画板 | https://www.feishu.cn/hc/zh-CN/articles/725144504032 |
| 3 | 在画板中使用图形 | https://www.feishu.cn/hc/zh-CN/articles/696582613898 |
| 4 | 在画板中批量排版图形 | https://www.feishu.cn/hc/zh-CN/articles/092268021432 |
| 5 | 在画板中使用连线 | https://www.feishu.cn/hc/zh-CN/articles/132979810163 |
| 6 | 在画板中使用素材 | https://www.feishu.cn/hc/zh-CN/articles/547991845172 |
| 7 | 在画板中插入便签 | https://www.feishu.cn/hc/zh-CN/articles/874281326260 |
| 8 | 在画板中添加图片 | https://www.feishu.cn/hc/zh-CN/articles/326570213852 |
| 9 | 在画板中插入思维导图 | https://www.feishu.cn/hc/zh-CN/articles/728977871585 |
| 10 | 在画板中插入泳道图 | https://www.feishu.cn/hc/zh-CN/articles/689348483926 |
| 11 | 在画板中插入分区 | https://www.feishu.cn/hc/zh-CN/articles/084151501421 |
| 12 | 使用画板的手绘工具 | https://www.feishu.cn/hc/zh-CN/articles/255766186128 |
| 13 | 在画板中评论与协作 | https://www.feishu.cn/hc/zh-CN/articles/924390145762 |
| 14 | 在画板中导出内容 | https://www.feishu.cn/hc/zh-CN/articles/553971997356 |
| 15 | 从外部导入内容至画板 | https://www.feishu.cn/hc/zh-CN/articles/018852745122 |
| 16 | 在画板中搜索、替换文本 | https://www.feishu.cn/hc/zh-CN/articles/274864138340 |
| 17 | 调整画板基础配置 | https://www.feishu.cn/hc/zh-CN/articles/629258080541 |
| 18 | 画板模板库介绍 | https://www.feishu.cn/hc/zh-CN/articles/688002883870 |
| 19 | 画板常见问题 | https://www.feishu.cn/hc/zh-CN/articles/403309346067 |
| 20 | 将流程图、UML 图升级为画板 | https://www.feishu.cn/hc/zh-CN/articles/044044598089 |
| 21 | 在幻灯片中使用画板 | https://www.feishu.cn/hc/zh-CN/articles/421228362939 |
| 22 | 使用画板社区模板 | https://www.feishu.cn/hc/zh-CN/articles/668377664091 |
| 23 | 画板还能这样用？超多花式"画"法 | https://www.feishu.cn/hc/zh-CN/articles/258259270732 |
| 24 | 移动端画板操作说明 | https://www.feishu.cn/hc/zh-CN/articles/758840394486 |
| 25 | 翻译画板内容 | https://www.feishu.cn/hc/zh-CN/articles/518046367492 |

### 6.2 飞书开放平台 · 服务端 API（已确认 200）

| # | 文档 | 链接 |
| --- | --- | --- |
| 26 | 画板概述（whiteboard_id、block_type=43、方法列表） | https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/overview |
| 27 | 数据结构（节点类型、容器划分、形状子类型、属性对象） | https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/data-structure |

### 6.3 第三方画布引擎

| # | 用途 | 链接 |
| --- | --- | --- |
| 28 | Excalidraw 仓库（MIT、README 能力清单） | https://github.com/excalidraw/excalidraw |
| 29 | Excalidraw release 页 | https://github.com/excalidraw/excalidraw/releases |
| 30 | Excalidraw 官方安装文档（明写 "React component"） | https://plus.excalidraw.com/docs/sdk/excalidraw/installation |
| 31 | Excalidraw IME 组合态处理 PR（2020） | https://github.com/excalidraw/excalidraw/pull/446 |
| 32 | Excalidraw 中文输入 issue（2020） | https://github.com/excalidraw/excalidraw/issues/228 |
| 33 | Excalidraw IME 组合态 PR（2026，仍 open） | https://github.com/excalidraw/excalidraw/pull/12552 |
| 34 | tldraw 仓库 | https://github.com/tldraw/tldraw |
| 35 | **tldraw License 全文（禁止生产环境条款）** | https://github.com/tldraw/tldraw/blob/main/LICENSE.md |
| 36 | tldraw release 页 | https://github.com/tldraw/tldraw/releases |
| 37 | tldraw 官方文档 / 快速开始 | https://tldraw.dev/quick-start |
| 38 | tldraw IME 回车重复文本 issue（2025） | https://github.com/tldraw/tldraw/issues/5539 |
| 39 | tldraw IME 修复 PR（2025） | https://github.com/tldraw/tldraw/pull/5540 |
| 40 | Fabric.js 仓库 | https://github.com/fabricjs/fabric.js |
| 41 | Fabric.js release 页 | https://github.com/fabricjs/fabric.js/releases |
| 42 | Fabric.js `IText` API 文档（可见 `hiddenTextarea`） | https://www.fabricjs.com/api/classes/itext/ |
| 43 | Fabric.js 中文输入 issue（Chrome） | https://github.com/fabricjs/fabric.js/issues/2473 |
| 44 | Fabric.js 中文输入 bug issue | https://github.com/fabricjs/fabric.js/issues/3069 |
| 45 | Fabric.js IME 修复 PR | https://github.com/fabricjs/fabric.js/pull/2820 |
| 46 | Konva 仓库 | https://github.com/konvajs/konva |
| 47 | Konva release 页 | https://github.com/konvajs/konva/releases |
| 48 | **Konva 官方「Text editing」说明（不原生支持文本编辑，建议用 DOM textarea）** | https://konvajs.org/docs/sandbox/Editable_Text.html |
| 49 | Konva 官方 Vue 包装器 `vue-konva` | https://github.com/konvajs/vue-konva |
| 50 | Paper.js 仓库 | https://github.com/paperjs/paper.js |
| 51 | Paper.js release 页 | https://github.com/paperjs/paper.js/releases |
| 52 | Paper.js 官方 About 页（明示 MIT、Scene Graph / DOM 模型） | https://paperjs.org/about/ |
| 53 | Vue 侧 Excalidraw 桥接包（第三方，仍需 React peer） | https://github.com/alsey89/vue-excalidraw |

### 6.4 未能获取 / 未逐条验证的来源（如实说明）

- **用户给定的参考文档** `https://ocnhedt84ghu.feishu.cn/wiki/IfXzwSJHziXcCFkm7k6co6IHnFf`：企业租户内页，需登录，公开抓取被重定向到飞书登录页。**本文档未引用其任何内容**（与 T1 结论一致）。
- **npmjs.com 包页**（`npmjs.com/package/{konva,tldraw,fabric,paper,@excalidraw/excalidraw}`）：对 `curl` 默认 UA 返回 **403**（npmjs 的反爬策略），浏览器访问正常。本文档使用的 npm 元数据（版本号、发布日期、`license` 字段、peerDependencies、`unpackedSize`）均通过 `registry.npmjs.org` 的 JSON API 直接取得，**已确认可访问**。
- **bundlephobia 包体积统计**：`https://bundlephobia.com/api/size?package=<name>`，采集日期 2026-12-07。
- **未逐条验证 HTTP 状态**：6.3 中的第三方链接**未逐条跑 HTTP 校验**（GitHub 在短时间内高频访问会触发限流，校验结果不稳定，且校验本身无增量价值）。这些链接在调研过程中均已通过 GitHub API、`raw.githubusercontent.com` 或页面直连**实际取到内容**；`github.com/fabricjs/fabric.js`、`konvajs.org/docs/sandbox/Editable_Text.html`、`paperjs.org/about/`、`plus.excalidraw.com/docs/sdk/excalidraw/installation`、`tldraw.dev/quick-start`、`www.fabricjs.com/api/classes/itext/` 另经单条 curl 确认返回 200。

---

## 七、需要产品经理拍板的问题

> 下面每条都直接影响画板 PRD 的范围与排期。按优先级排列，前 5 条建议在 PRD 启动前定。

### P0 · 决定架构与范围（不定就没法排期）

1. **画板在知序里是「独立文档类型」还是「文档内的一个块」？**
   飞书两者都支持：文档内插入 = 文档里加一个空白画板块（`block_type=43`）；「创建画板」= 新建一个只含该画板的文档。知序建议**先做「文档内的一个块」**——可完全复用现有页面树、空间权限、版本历史、评论、SSE 通道，改动面最小；但这意味着画板不是树里的一级节点，目录里看不到。

2. **画板与「表格 / 多维表格」要不要建立关系？**
   这是本次调研**无法回答**的部分（公开文档无任何说明）。如果知序要做「多维表格的一行渲染成流程图」这类联动，工作量与架构复杂度会显著上升，建议 MVP 明确不做。

3. **协同强度定在哪一档？**
   (a) 纯最后写入者胜（最省事）；(b) 对象级 op-log + 属性级合并（本文推荐，能避免拖动与打字互相覆盖）；(c) 真正的对象级 OT / CRDT（最贵，且要引入第二套协同栈）。**建议 (b)。**

4. **知序是否接受「画板内没有版本历史」？**
   飞书明确不支持，只能看文档级历史且画板内变更不高亮 [来源: https://www.feishu.cn/hc/zh-CN/articles/403309346067]。如果接受，可以省掉一大块工作；如果不接受，需要设计画板快照 / 差异高亮。

5. **撤销 / 重做要不要做？做到什么粒度？**
   飞书公开文档未说明其撤销粒度。知序现有正文编辑器已有版本历史与快照机制，画板要不要对齐，需要拍板。

### P1 · 决定功能清单

6. **第一版要不要「自由绘制（画笔）」？**
   飞书有（含荧光笔、橡皮擦、批量调粗细颜色）。手绘需要自由曲线数据模型 + 简化 + 性能优化，是独立的一块工作量。

7. **第一版要不要「思维导图 / 树状图 / 时间线」？**
   飞书把它做成一等对象（且是**容器型**节点，带父子关系与快捷键 `Enter`/`Tab`/`Shift+Tab`）。知序若第一版只做「带连线的节点」，后续加思维导图是数据结构级改动，建议第一版就把节点树设计成可嵌套。

8. **要不要「分区（section）」与「分组（group）」？**
   这两者在飞书 API 里是**不同的容器型节点**（`section` vs `group`），语义不同：分区是可视化的画布分区（可移动、可拉伸、可改背景色，区内图形跟随移动但大小位置不变），分组是纯逻辑组合。建议第一版只做**分组**（框选后 `Ctrl+G`），分区可以后置。

9. **模板库做不做？**
   飞书官方模板有 14 个品类 + 社区模板。模板库本质是**内容运营工作**而非技术工作，建议第一版只支持「空白画板 + 用户自己复制粘贴」，模板库放到 P2。

10. **导入导出范围？**
    飞书**只支持导入 draw.io**，导出只支持 **PNG + PDF 矢量**（无 SVG、无 PPT 导出）。知序已有 `jspdf` + `html2canvas`，PNG/PDF 成本低。建议：**导出 PNG + PDF（必做）、SVG（可选）、draw.io 导入（后置）**。另需决定是否保留飞书的「导出带水印」行为。

11. **画板内要不要做「搜索与替换」？**
    飞书支持画板内全文搜索 + 单条 / 全部替换（`⌘+F`）。知序全局搜索（`Ctrl+K`）目前只搜标题与正文，**是否扩展到画板内容**是一个独立决策。

12. **要不要「协同光标 / 跟随某人」？**
    飞书支持协作者光标轨迹、跟随某人（且移动或缩放画布会自动停止跟随）、视频会议中投屏时参会人自动跟随。这些体验很好但工作量集中在协同层，与问题 3 强相关。

13. **容量上限照抄飞书吗？**
    飞书：单文本框 1,500 字符；表格 100×100 = 10,000 单元格；单画板 600 个文本框或 6,000 个基础图形。知序是内网系统，可以放宽；但**必须设上限**，否则一个恶意 / 误操作的画板会拖垮 MySQL 与前端渲染。

14. **移动端要不要？**
    飞书支持到手机端的只读 + 少量编辑。知序若是纯桌面内网场景，**建议第一版明确不做移动端**（可省掉触摸手势、捏合缩放、多端同步的适配成本）。

15. **需不需要「画板 → 文档」的导出回流？**
    飞书画板可以「复制为图片」粘到别处，但**没有**「把画板导出为文档 / 流程图代码」。知序已有 Markdown / docx / PDF 导出体系，是否给画板加一条「导出为 Mermaid / draw.io XML」通路，值得评估（Mermaid 已在依赖里）。

### P2 · 影响长期架构

16. **画板是否需要开放 API？**
    飞书把画板做成了可编程的一等公民（`/open-apis/board/v1/whiteboards/:id/nodes`），但只开放了「获取所有节点」与「创建节点」，**没有开放更新 / 删除 / 移动** [来源: https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/overview]。知序要不要做类似能力（对接内部业务系统自动画流程图）？

17. **渲染技术路线的红线确认。**
    建议在 PRD 里写死：画板渲染层用 **Konva（MIT）**；**不引入 React**（因此排除 Excalidraw / tldraw）；**除非采购商业授权，否则不得使用 tldraw**（其免费 License 禁止生产环境使用）。请产品经理确认这一红线，或提出异议。

18. **是否需要「画板转 PPT / 幻灯片」？**
    飞书支持把画板复制进幻灯片，但粘贴后**与源内容失去关联、不同步** [来源: https://www.feishu.cn/hc/zh-CN/articles/421228362939]。知序目前没有幻灯片文档类型，若未来要做，需要先定「快照式复制」还是「保持关联」——后者要额外做同步机制。

---

*本文档为调研证据材料，供产品经理写画板 PRD 使用。所有飞书结论均可回溯至第六节链接；所有第三方结论均标注了采集日期（2026-12-07）。*
