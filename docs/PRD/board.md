# PRD：画板（页面内的图形画布）

> 项目：知序（团队知识库）　版本：v1　日期：2026-12-07　建议分支：`feature/board`　优先级：P1（用户明确要求「优先看一下画板如何实现，优先排期解决」）
> 上游依据：`docs/research/feishu-board.md`（飞书画板产品形态与画布引擎技术选型证据，李彦宏 T6）。本文中标注 `[飞书]` 的规格与 `[对比表]` 的选型依据均出自该文档。
> 状态：待产品负责人确认「第 9 节 待用户决定事项」后进入实现；未收到答复时按各项「建议默认值」执行。
> 2026-12-18 起本轮（第 0/1 批：分 3 批·先主干，对标飞书）的生效规格见 `docs/PRD/board-feishu-parity.md`；与本文件冲突时以新文件为准，本文件 §11.x/§12 历史记录保留不改。

---

## 0. 术语表（先定口径，避免实现时混用）

| 术语 | 含义 | 本 PRD 的口径 |
| --- | --- | --- |
| **画板（Board）** | 一张无限延展的画布，上面放图形、文字、便签、连线等画布对象 | 知序里画板**永远是某个页面里的一个块**，不是一个独立文档类型（见第 2 节） |
| **画板块（Board Block）** | 正文 HTML 里的占位标签，指向一张画板 | 存储为 `<div data-type="board" data-board-id="12"></div>` |
| **画布对象 / 节点（Node）** | 画布上的一个可操作元素（矩形、文字、便签、连线、分组…） | 落库为一行 `board_nodes` |
| **画布操作（Op）** | 一次对象级变更（新增 / 删除 / 变换 / 改文字 / 改样式 / 调层级 / 分组） | 是画板协同的最小同步单位 |
| **op 序列（seq）** | 服务端给每个已落库 op 分配的全局递增序号 | 客户端用 `baseSeq` 提交、用 `since` 追赶 |
| **无限画布** | 画布没有固定尺寸，可平移缩放到任意范围 | 与飞书一致；知序**不**给画板设固定宽高 |

> 与飞书术语的差异：飞书官方叫「画板 / 白板（whiteboard）」，本文统一用「画板」，不出现「白板」「Canvas 文档」等混用词。

---

## 1. 目标与非目标

### 1.1 目标用户、问题与成功标准

**目标用户**：知序中至少有一个空间访问权的成员；其中「需要用图形表达结构」的角色是主要受益者——技术（架构图、时序图、类图）、产品（流程图、用户旅程）、运营（组织架构、时间线）。其余角色是阅读与评论者。

**要解决的问题**：

1. 知序目前只能承载文字、表格、图片与 Mermaid 图表。Mermaid 只能画流程图 / 时序图等固定语法，**画不了自由排版的架构图、泳道图、思维导图、原型草图**；飞书把这一整类表达放在「画板」里，并提供了 35 条公开能力规格 `[飞书]`。
2. 正文里已经能写「这段流程是这样的」，但读者要理解结构必须自己脑内还原。Mermaid 图表挂在正文里也无法与旁边的文字一起被圈注、被评论、被多人同时编辑。
3. 团队已经在用 Mermaid 与外部截图凑合，截图不可编辑、不可搜索、不可版本回溯。

**成功标准**（上线后观察；口径写死在括号里，便于第三方自行取数核对）：

| 编号 | 指标 | 目标值 | 数据来源 / 口径 |
| --- | --- | --- | --- |
| SC-1 | 画板可用性 | 上线后 8 周内，≥ 25% 的周活跃用户创建过 ≥ 1 张画板 | `boards` 表按 `created_by` 去重计数 ÷ 同期周活跃用户数 |
| SC-2 | 画板留存 | 创建过画板的用户里，30 天内再次编辑过画板的比例 ≥ 40% | `boards.updated_by` / `board_nodes` 最近写入时间 |
| SC-3 | 保存成功率 | 画板 op 批次被服务端接受的比例 ≥ 99.5%（5xx 与未处理冲突合计 < 0.5%） | 服务端日志 |
| SC-4 | 协同收敛 | 同一画板 3 个客户端并发编辑 5 分钟后，三端节点集合与服务端 `op_seq` 完全一致 | 多账号脚本比对 `GET /api/boards/{id}` |
| SC-5 | 中文输入可用性 | 中文 IME 专项用例（macOS 拼音、Windows 微软拼音各 1 台）100% 通过，候选框错位 0 例 | 手工测试记录，随版本归档 |
| SC-6 | 导出可用率 | 导出 PNG / PDF 成功率 ≥ 99%，导出文件能被系统默认图片查看器 / PDF 阅读器打开 | 手工抽查 + 自动化用例 |
| SC-7 | 不拖累首屏 | 引入画板后，正文页面的**主 chunk** gzip 体积增幅 ≤ 100 KB，且产物中不含 `konva` 代码 | `vite build` 产物分析 |
| SC-8 | 画板首屏 | 含画板的页面打开后，画板区域 3 秒内可见（本地内网环境） | 前端计时埋点 |
| SC-9 | 容量安全 | 单张画板最多 6,000 个 shape 且最多 600 个 type=text 独立文本框，超限创建 100% 被拒绝；sticky / connector / group 不计入这两项上限（各自上限迭代 2/3 再定）（2026-12-07 按迭代 1 实现同步） | `board_nodes` 计数 + 边界用例 |

> SC-5 与 SC-7 是「用现有引擎不等于问题自动消失」的兜底：中文 IME 与包体积是画板最容易被用户感知的两个坑 `[对比表]`。

### 1.2 非目标

- 不做「一个画板 = 一个独立页面」的一级目录节点形态（V1 只做页面内的块；见第 2 节）。
- 不做画板与多维表格 / 电子表格的联动（公开文档里飞书也没有说明，属真实空白 `[飞书 §1.5]`）。
- 不做移动端（手机 / 平板）的画板编辑适配。
- 不做画板专属的「演示 / 放映模式」——飞书公开文档里也没有 `[飞书 §1.5]`。
- 不做画板的对外开放 API。
- 不追求「一步到位对齐飞书画板」。飞书画板的能力面极宽（几何图形 60+ 子类型、素材库、模板库、泳道图、UML 升级等 `[飞书 §3.2]`），知序 V1 只覆盖「能画流程图 / 架构图」这一条主干。

---

## 2. 画板在知序里的定位

### 2.1 结论

**画板是「页面里的一种块」，但它的内容独立存储、独立同步。**

拆开说：

1. **归属上它是块**：画板必须挂在某个页面里（`pages` 表的一行），权限继承该页面，空间角色（admin / editor / reader）直接决定能不能编辑画板。用户看到它时，它出现在正文流中的某个位置，和飞书「在文档中插入画板」的形态一致 `[飞书 §1.1]`。
2. **存储上它独立**：正文 HTML 里只留一个占位标签 `<div data-type="board" data-board-id="12"></div>`；画布对象树存在独立的 `boards` / `board_nodes` 表里。理由见 2.3。
3. **「新建一个画板」在 V2 补**：飞书的「新建 > 画板」其实是「新建一个只含该块的文档」`[飞书 §1.1]`。知序 V1 不提供这个入口；V2 补上时，它就是「在空间里新建一个只含一块画板的页面」，不需要新的页面类型。

### 2.2 三个候选与取舍

| 候选 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- |
| **A. 独立于空间的文档类型**（目录树里一级节点，页面类型 = board） | 入口醒目；打开即全屏；权限模型简单 | 要新增页面类型分支：目录树、面包屑、路由、搜索、版本历史、评论、导出、回收站全部要分叉；与现有 `pages` 表的「一套页面一种内容」假设正面冲突 | **否** |
| **B. 页面里的一种块**（本 PRD 采用） | 完全复用页面树、空间权限、版本历史、评论、SSE 通道；改动面最小；正文与图形可以互相解释（图文混排） | 画板没有独立入口，用户要先进页面才能看到；正文里混排时画板会随正文一起滚动 | **是** |
| **C. 独立于空间的文档类型，但复用 `pages` 表 + `content` 里只放画板占位**（即 A 的低成本版） | 兼顾独立入口与低改动 | 仍要动目录树 / 路由 / 面包屑；且正文编辑器要能加载「不含正文的页面」，是空场景 | **V2 再评估** |

**为什么选 B 而不是 C**：知序的核心资产是「空间里的树 + 页面里的正文」这套模型，C 会让「页面」出现两种形态（正文页 / 画板页），所有遍历页面的代码（导出、搜索、统计、回收站、空间删除）都要多一个分支。B 没有这个问题；等用户确实需要「一块大画布独占一个页面」时，用 B 的组合方式补一个「新建画板页面」的快捷入口即可，代价只是多一个模板页。

### 2.3 这个定位带来的硬约束（实现必须遵守）

1. **画板不能进 ProseMirror 文档模型**。正文是 Tiptap + ProseMirror 的 OT 文档；画布对象没有共享的线性位置序列，无法套用 `prosemirror-collab` 的 transform 规则 `[对比表 §5.4 风险③]`。因此正文 HTML 里只存占位标签，画布对象另存另同步。
2. **画板权限 = 页面权限**，不引入独立权限体系（与飞书一致 `[飞书 §1.1]`）。后端所有画板接口都走 `PageService.require(pageId, user, role)`，不允许出现「能看画板但不能看页面」或反之。
3. **画板随页面进回收站**。页面被软删除（`pages.deleted_at`）时，其画板一并标记删除；页面恢复时一并恢复。画板不能出现「页面没了画板还在」的悬空状态。
4. **评论锚点需要新增一种 scope**。现有的 `comment_anchors.anchor_scope` 只有 `body` / 选区两类，画板整体评论需要 `board` 取值（见 6.9）。
5. **画板要能被导出**：页面导出 PDF / Word 时，正文里的画板块不能变成空白（见 6.6）。

---

## 3. 范围分层

### 3.1 V1（MVP）必做 —— 3 个迭代交付

| 类别 | V1 包含 |
| --- | --- |
| 内容形态 | 正文内插入画板块；画板以占位块呈现；双击进入全屏编辑；阅读态只读 |
| 画布 | 无限画布平移 / 缩放 / 网格背景；基础图形（矩形 / 圆角矩形 / 圆形 / 菱形 / 直线）；独立文本框与图形内文字；便签（9 色）；连接线（端点吸附） |
| 交互 | 单选 / Shift 多选 / 框选（只选完整包含的对象）；8 向缩放手柄（Shift 等比）；旋转；分组 / 解组；层级调整（上移 / 下移 / 置顶 / 置底）；锁定 / 解锁 |
| 文字 | DOM 覆盖层文本编辑，中文 IME 全流程可用；文本框 1,500 字符上限 |
| 数据 | 对象级 op 落库；页面版本产生时写画板快照；恢复页面版本时同步恢复画板快照 |
| 协同 | 同页多人同时编辑画板：服务端定序 + 属性级合并 + 远端实时可见 |
| 编辑基础 | 撤销 / 重做（对象级）；复制 / 粘贴 / 副本 |
| 导出 | PNG、PDF；导出为正文图片（回流）；含画板页面导出 PDF / Word 时画板渲染为图片 |
| 协作外围 | 画板整体评论（复用现有评论体系） |
| 安全 | 容量上限；只读角色不可编辑；所有接口校验页面权限 |

### 3.2 V2 再说（按优先级）

| 能力 | 为什么后置 |
| --- | --- |
| 元素级评论（对某个图形评论） | 需要给评论锚点加「节点 id」维度，且要解决图形被删除后锚点失效的问题；V1 先做整体评论 |
| 协同光标 / 跟随某人 | 体验好但工作量集中在协同层；V1 的对象级 op 已够用 |
| 思维导图 / 树状图 / 时间线 | 飞书把它做成一等容器型对象 `[飞书 §3.2]`；V1 的节点树已预留 `parent_id`，V2 加类型即可，但 UI 量较大 |
| 分区（section） | **已由 `docs/PRD/board-section-and-exit-view.md` 纳入 P0（取代本表 V2 口径）**：独立 `section` 节点、可视分区、区内图形跟随移动不变形；分组语义保持不变 |
| 画板内表格 | 单元格模型与连线吸附冲突，需要单独的编辑态 |
| 批量排版（等宽 / 等高 / 相同大小 / 智能整理网格） | 交互量大，依赖多选与对齐参考线成熟后再做 |
| 画板内搜索与替换 | 独立于全局搜索；先把全局搜索是否覆盖画板文本这件事定下来 |
| 自由绘制（画笔 / 荧光笔 / 橡皮擦） | 需要自由曲线数据模型与路径简化，是一块独立工程量 |
| 导出 SVG | Konva 没有原生 SVG 导出，需要自研序列化器 |
| 导入 draw.io | 飞书也只支持 draw.io 一种 `[飞书 §2.3]`；解析成本高于收益 |
| 「新建 > 画板」独立页面入口 | 见 2.1，V2 以「模板页」方式补 |
| 模板库 / 素材库 | 本质是内容运营，不是技术工作 |
| 画板开放 API | 飞书的开放 API 也只开放了「读全部节点 / 建节点」两个操作 `[飞书 §3.2]`，收益有限 |

### 3.3 明确不做（含排除理由）

| 排除项 | 排除理由 |
| --- | --- |
| **引入 tldraw** | 其免费 License 明文禁止在 Production Environment 使用，需商业授权 + License Key；知序是内网生产系统，直接命中该条款 `[对比表 §4.1]`。写成红线 |
| **引入 Excalidraw / tldraw 的 React 绑定** | 两者 peerDependencies 均为 `react` + `react-dom`，会把 React 运行时拖进 Vue 应用，并需要跨框架 DOM 隔离，净增首屏成本 ≥ 7 倍 `[对比表 §4.2]` |
| **Fabric.js** | 内置 `IText` 隐藏 textarea 是中文 IME 事故高发区（历史 issue 2473 / 3069），且缺场景图式分组 / 层级模型 `[对比表 §5.3]` |
| **Paper.js** | SVG 渲染在大画板 + 大量节点时性能最弱，且不提供文本编辑 `[对比表 §5.3]` |
| **引入 Yjs / CRDT** | 会让知序同时存在「正文 OT + 画板 CRDT」两套协同栈，与现有版本历史、快照机制都不兼容 `[对比表 §5.4 风险③]` |
| **把画板塞进 ProseMirror 的 OT** | 画布对象没有共享线性位置序列，transform 无定义 `[对比表 §5.4 风险③]` |
| **画板内数学公式** | 飞书明确不支持 `[飞书 §2.4]`，知序不自行增加 |
| **画板内差异高亮的版本历史** | 飞书也不支持画板内版本历史 `[飞书 §2.4]`；V1 只提供「整体快照 + 可恢复」 |
| **画板专属放映 / 演示模式** | 飞书公开文档中不存在该能力 `[飞书 §1.5]`，属真实空白，不按推断当既有能力做 |
| **画板与多维表格 / 电子表格联动** | 公开文档完全无说明，属需另行调研的空白 `[飞书 §1.5]` |
| **移动端编辑** | 需要触摸手势、捏合缩放与多端适配，与「桌面内网知识库」定位不符 |
| **付费服务 / 云端渲染** | 约束要求选型只落在免费可用的开源方案上；导出全部在浏览器端完成，不引入服务端渲染服务 |

---

## 4. 功能清单

编号规则：`F-n` 连续编号；P0 = V1 首个迭代必须交付，P1 = V1 内交付（可顺延到迭代 2 / 3 末），P2 = V2。

### 4.1 V1 · P0

| 编号 | 优先级 | 功能（一句话 = 产生什么可观察结果） |
| --- | --- | --- |
| **F-1** | P0 | 在正文空行输入 `/` 或点击工具栏「插入 → 画板」，在当前光标位置生成一个画板块，页面里出现一块带标题的画布区域。 |
| **F-2** | P0 | 双击正文中的画板块进入全屏画板编辑界面（左侧工具栏 + 画布），按 Esc 退出并回到正文原光标位置。退出后文档滚动保持、内嵌预览自适应与退出后视图逻辑见 `docs/PRD/board-section-and-exit-view.md`（F-17～F-21）。 |
| **F-3** | P0 | 画布支持空格拖动平移、`Ctrl/⌘ + 滚轮`缩放、网格背景显隐，右下角缩放菜单可「缩放至 100%」。 |
| **F-4** | P0 | 工具栏提供矩形 / 圆角矩形 / 圆形 / 菱形 / 直线（快捷键 `R`/`S`/`O`/`D`），点击画布即落下一个对应图形。 |
| **F-5** | P0 | 可插入独立文本框，并可在图形 / 便签内直接输入文字，文字超出宽度自动换行；任意节点（shape、sticky、text）的文字上限 1,500 字符（与飞书一致 `[飞书 §1.6]`；2026-12-07 按迭代 1 实现同步）。 |
| **F-6** | P0 | 可插入便签（9 种背景色），便签内文字可编辑。 |
| **F-7** | P0 | 支持单击选中、`Shift + 点击`加选、空白处拖拽框选；框选只选中被**完整**包含的对象（与飞书「精准框选」一致 `[飞书 §1.4]`）。 |
| **F-8** | P0 | 选中对象出现 8 个缩放手柄，拖动手柄改变宽高，按住 `Shift` 拖动等比缩放。 |
| **F-9** | P0 | 选中对象后可拖动旋转手柄旋转，旋转不改变对象宽高。 |
| **F-10** | P0 | 选中多个对象后 `Ctrl/⌘ + G` 组合为一个分组对象，`Ctrl/⌘ + Shift + G` 解散为独立对象。 |
| **F-11** | P0 | 可画连接线，拖动端点可吸附到其它对象的边缘，连接线跟随两端对象移动。 |
| **F-12** | P0 | 上下文工具栏可调整对象层级（上移 / 下移 / 置顶 / 置底），刷新后层级保持。 |
| **F-13** | P0 | 文字通过画布外的原生 `textarea` 覆盖层编辑，中文输入法组合态不触发画板快捷键、候选框锚定在输入位置。 |
| **F-14** | P0 | 画板内的每次改动自动落库，刷新页面后图形的位置 / 大小 / 文字 / 样式完全保持。 |
| **F-15** | P0 | 两个及以上客户端同时打开同一画板时，一方的增删改在另一方 3 秒内可见；双方同时改同一对象的**不同属性**时两处修改都保留。 |
| **F-16** | P0 | `Ctrl/⌘ + Z` 撤销、`Ctrl/⌘ + Shift + Z` 重做，以「一次用户动作 = 一步」为粒度。 |
| **F-17** | P0 | 画板可导出为 PNG（2 倍像素）与 PDF（A4 单页），导出文件在浏览器直接下载。 |
| **F-18** | P0 | 画板编辑能力受页面权限约束：空间只读成员与访客只能看不能改；后端接口对无权限请求返回 4xx。 |
| **F-19** | P0 | 画板容量上限生效：单板最多 6,000 个 shape 且最多 600 个 type=text 独立文本框，超限的创建被拒绝并提示；sticky / connector / group 不计入这两项上限（各自上限迭代 2/3 再定）（2026-12-07 按迭代 1 实现同步）。 |
| **F-20** | P0 | 画板可作为整体评论（评论面板中可看到、可跳转定位到该画板块），与正文评论共用一套评论体系。内嵌预览自适应、悬浮工具栏与退出重置见 `docs/PRD/board-section-and-exit-view.md`（F-18/F-19/F-20）。 |

### 4.2 V1 · P1

| 编号 | 优先级 | 功能（一句话 = 产生什么可观察结果） |
| --- | --- | --- |
| **F-21** | P1 | 上下文工具栏可改填充色、描边、描边粗细、透明度、文字颜色 / 字号 / 对齐，样式改动刷新后保持。 |
| **F-22** | P1 | 画板内对象支持复制 / 粘贴 / 创建副本，副本与原对象相互独立。 |
| **F-23** | P1 | 页面产生新版本时同步留一份画板快照；恢复该页面版本时画板内容一并回到当时状态（不做差异高亮）。 |
| **F-24** | P1 | 画板可「导出为正文图片」：生成 PNG 并作为图片插入到正文指定位置，可随页面一起导出。 |
| **F-25** | P1 | 对象可锁定：锁定后不可选中、不可拖动，解锁后恢复。 |

### 4.3 V2 · P2

| 编号 | 优先级 | 功能（一句话 = 产生什么可观察结果） |
| --- | --- | --- |
| **F-26** | P2 | 可对画板中的单个对象发表评论，评论锚点定位到该对象。 |
| **F-27** | P2 | 开启协同光标后能看到他人的光标位置与姓名，并可「跟随某人」。 |
| **F-28** | P2 | 支持思维导图 / 树状图 / 时间线节点树（`Enter` 加同级、`Tab` 加子级、`Shift + Tab` 升级）。 |
| **F-29** | ~~P2~~ **P0** | ~~支持分区（section）：可视画布分区，区内对象随分区移动但大小位置不变。~~ **由 `docs/PRD/board-section-and-exit-view.md` 取代（P0：F-1～F-16、AC-1～AC-15、AC-21）；实现与验收以该 PRD 为准。** |
| **F-30** | P2 | 支持画板内表格（上限 100 行 × 100 列，与飞书一致 `[飞书 §1.6]`）。 |
| **F-31** | P2 | 支持批量排版：等宽 / 等高 / 相同大小、智能整理网格（对齐参考线）。 |
| **F-32** | P2 | 画板内支持 `Ctrl/⌘ + F` 搜索与替换文本，命中对象高亮。 |
| **F-33** | P2 | 支持自由绘制（画笔 / 荧光笔 / 橡皮擦）。 |
| **F-34** | P2 | 支持导出 SVG、导入 draw.io 文件。 |
| **F-35** | P2 | 空间「新建」菜单提供「画板」：创建一个只含画板块的页面，并出现在目录树中。 |
| **F-36** | P2 | 提供画板模板库（流程图 / 架构图 / 思维导图等）与素材库。 |
| **F-37** | P2 | 提供画板只读开放 API（读全部节点 / 建节点），对齐飞书开放平台暴露的两类操作 `[飞书 §3.2]`。 |

---

## 5. 验收标准

每条只写**可观察的最终结果**（前置条件 → 操作 → 预期结果），不含实现步骤、不含执行命令。「怎样核对」列说明第三方从哪里观察该结果。V1 条目在 V1 交付时必须逐条核对；V2 条目在 V2 交付时核对。

### 5.1 V1 · P0（AC-1 ~ AC-27）

| 编号 | 关联功能 | 验收标准（可观察结果） | 怎样核对 |
| --- | --- | --- | --- |
| **AC-1** | F-1 | 在正文任一空行输入 `/` 并选择「画板」后，该行被替换成一个画板块，页面上出现一块带标题「画板」的画布区域，正文其余内容位置不变。 | 页面上出现画布区域，正文上下文文字未变 |
| **AC-2** | F-1 | 同一页面插入第二块画板后，两块画板各自独立：只在一块上画图形，另一块不出现该图形。 | 两块画布内容互不影响 |
| **AC-3** | F-2 | 双击正文中的画板块进入全屏编辑界面，界面可见左侧工具栏与画布；按 `Esc` 关闭后回到正文页面，光标仍在进入前的那个段落。退出后文档滚动保持、内嵌预览自适应见 `board-section-and-exit-view.md` AC-16/AC-17。 | 全屏界面元素可见；退出后正文视图恢复且光标位置不变 |
| **AC-4** | F-2 / F-18 | 以空间「只读」角色打开含画板的页面：画板块可见，双击不进入编辑界面，界面中不出现画板工具栏。 | 界面无工具栏、无编辑态 |
| **AC-5** | F-3 | 在编辑界面按住空格拖动，画布内容跟随移动；按住 `Ctrl/⌘` 滚动滚轮，画布缩放比例变化；点右下角缩放菜单「缩放至 100%」后比例显示为 100%。 | 画布内容位移 / 缩放比例可见 |
| **AC-6** | F-3 | 关闭「网格背景」开关后画布不再显示网格线，重新打开后网格线出现。 | 画布背景可见差异 |
| **AC-7** | F-4 | 按 `R` 后点击画布，落下的是一个圆角矩形；该图形被选中并出现 8 个缩放手柄。 | 图形形状正确且手柄可见 |
| **AC-8** | F-4 | 从图形菜单选择「圆形」后画布上出现圆形，且该圆形的宽与高相等；选择「菱形」「直线」时形状同样正确。 | 量取图形宽高相等；形状与菜单项一致 |
| **AC-9** | F-5 | 双击一个矩形后出现文本输入框，输入中文后文字出现在该矩形内部并随宽度自动换行；删除该矩形后文字一并消失。 | 图形内文字可见并换行；删除图形后无残留文字 |
| **AC-10** | F-5 | 独立文本框输入到 1,500 个字符仍可继续输入；尝试输入第 1,501 个字符时字符数不再增加，且界面出现「1500」字样的上限提示。口径说明：任意节点（shape、sticky、text）的 `text` 字段均受 1,500 字限制，服务端 insert/updateText 超长返回 4xx（2026-12-07 按迭代 1 实现同步）。 | 字符计数与提示文案可见 |
| **AC-11** | F-6 | 插入的便签默认黄色；选中便签在调色板中切换颜色后，便签背景变为所选颜色，共 9 种可选。 | 调色板有 9 个色块；便签底色随之变化 |
| **AC-12** | F-7 | 在空白处拖出一个矩形选区：完全被选区包含的图形被选中，只被部分覆盖的图形**不**被选中。 | 选中集合与「完整包含」规则一致 |
| **AC-13** | F-7 | 选中图形 A 后按住 `Shift` 点击图形 B，B 加入选中；拖动选中集合时 A 与 B 一起移动且相对位置不变。 | 两个图形同时移动且相对位置不变 |
| **AC-14** | F-8 | 拖动右下角手柄，图形宽度增大而高度不变；按住 `Shift` 拖同一手柄，图形按原宽高比等比变化。 | 量取宽高比例符合预期 |
| **AC-15** | F-9 | 拖动旋转手柄后图形按新角度倾斜显示，且其包围盒宽高不变。 | 图形倾斜可见，尺寸未变 |
| **AC-16** | F-10 | 选中两个图形按 `Ctrl/⌘ + G` 后，两者合并为一个分组对象（整体可拖动且不再能单独选中）；按 `Ctrl/⌘ + Shift + G` 后两者恢复为两个可单独选中的对象。 | 选中粒度的变化可见 |
| **AC-17** | F-11 | 从图形 A 拖出连线到图形 B，线端点吸附在 B 的边缘上；随后单独移动 B，连线端点仍连在 B 上。 | 连线跟随端点对象 |
| **AC-18** | F-12 | 两个图形重叠时，把上层图形「置于底层」后，被另一图形遮挡；刷新页面后遮挡关系不变。 | 刷新前后遮挡关系一致 |
| **AC-19** | F-13 | 在文本框中用中文输入法输入拼音并从候选框选词：候选框出现在输入位置附近，选词后文本框内只出现选中的中文；组合输入过程中按 `Enter` 不会关闭画板、也不会提交文本。 | 候选框位置与最终文本可见；组合态按 Enter 行为正确 |
| **AC-20** | F-14 | 在画板上新建一个图形后不做其它操作，刷新页面，该图形仍在画板上，位置与尺寸不变。 | 刷新后图形存在且位置一致 |
| **AC-21** | F-15 | 两个浏览器同时打开同一页面的同一画板：A 新增一个图形后，B 的画布上 3 秒内出现该图形；A 拖动图形时 B 看到该图形跟随移动。 | B 端 3 秒内可见新增与移动 |
| **AC-22** | F-15 | A 与 B 同时操作同一图形：A 拖动它、B 修改它的文字；10 秒后两端看到的图形位置与文字**都**是各自最后修改后的值，没有出现整段属性被覆盖的情况。 | 两端属性同时正确 |
| **AC-23** | F-16 | 新建一个图形后按 `Ctrl/⌘ + Z`，该图形消失；再按 `Ctrl/⌘ + Shift + Z`，该图形重新出现且位置与新建时相同。 | 图形出现 / 消失 / 复原 |
| **AC-24** | F-18 | 以只读成员身份调用画板写接口，请求被拒绝（返回 4xx），画板内容不发生变化；同一接口以可编辑成员身份调用则成功。 | 接口返回码 + 内容不变 |
| **AC-25** | F-19 | 在同一张画板上创建到第 6,000 个基础图形后，再创建第 6,001 个时被拒绝，界面出现数量上限提示，且该画板的基础图形数量仍为 6,000。 | 界面提示 + 节点计数 |
| **AC-26** | F-20 | 在画板编辑界面发起评论后，该评论出现在页面的评论面板中；从评论面板点击该评论，页面滚动定位到对应画板块。内嵌预览自适应与悬浮工具栏见 `board-section-and-exit-view.md` AC-17/AC-18。 | 评论面板可见该评论；点击后定位到画板块 |
| **AC-27** | F-17 | 执行「下载 PNG」后浏览器得到一个 `.png` 文件，用系统图片查看器打开能看到画板上的图形（图形数量与画板一致）。 | 文件可打开且内容与画板一致 |

### 5.2 V1 · P1（AC-28 ~ AC-33）

| 编号 | 关联功能 | 验收标准（可观察结果） | 怎样核对 |
| --- | --- | --- | --- |
| **AC-28** | F-21 | 选中图形修改填充色后该图形颜色立即变化；刷新页面后颜色保持不变。 | 颜色可见且刷新后一致 |
| **AC-29** | F-22 | 选中图形按 `Ctrl/⌘ + C` 再 `Ctrl/⌘ + V`，画板上出现一个副本，副本位置与原图形有偏移；单独移动副本不影响原图形。 | 副本存在且独立 |
| **AC-30** | F-23 | 在画板上修改内容后打开页面的版本历史，能看到一条新的版本记录；恢复到该版本后，画板上的图形集合与位置回到该版本创建时的状态。 | 版本记录可见；恢复后画布内容一致 |
| **AC-31** | F-24 | 执行「插入为正文图片」后，正文出现一张图片，其内容与画板一致；把该页面导出为 PDF，PDF 中该位置出现同一张图。 | 正文图片可见；PDF 中图片存在 |
| **AC-32** | F-25 | 锁定一个图形后点击它不出现选中框与手柄、也无法拖动；解锁后可再次选中并移动。 | 锁定前后选中行为不同 |
| **AC-33** | F-17 | 执行「下载 PDF」后浏览器得到一个 `.pdf` 文件，用 PDF 阅读器打开能看到画板内容，且页面为完整 A4、无内容截断。 | 文件可打开且内容完整 |

### 5.3 V2（AC-34 ~ AC-40）

| 编号 | 关联功能 | 验收标准（可观察结果） | 怎样核对 |
| --- | --- | --- | --- |
| **AC-34** | F-26 | 对画板中的一个图形发表评论，评论面板中该评论标注了所属图形；点击该评论后画板中对应图形被选中。 | 评论可见；点击后图形选中 |
| **AC-35** | F-27 | 开启协同光标后，另一客户端的画布上能看到对方的光标位置与姓名；对方移动鼠标时光标位置跟随变化。 | 远端光标与姓名可见并跟随 |
| **AC-36** | F-28 | 插入思维导图后按 `Enter` 新增同级节点、按 `Tab` 新增子节点、按 `Shift + Tab` 提升一级，节点树随之变化。 | 树结构可见且符合按键语义 |
| **AC-37** | F-29 | ~~插入分区后，移动分区，区内图形随分区一起移动；拉伸分区时区内图形的尺寸不变。~~ **由 `docs/PRD/board-section-and-exit-view.md` AC-2～AC-10 取代（分区 P0 独立验收）；本旧条目不再作为拒绝依据。** | 以新 PRD 为准 |
| **AC-38** | F-31 | 选中 3 个图形执行「等宽」后三者宽度相同；执行「整理」后图形按网格排列且间距一致。 | 宽度一致、网格排列可见 |
| **AC-39** | F-32 | 在画板内用 `Ctrl/⌘ + F` 搜索文本，命中对象中的文字被高亮，且可定位到对应对象。 | 高亮与定位可见 |
| **AC-40** | F-35 | 在空间的「新建」菜单中选择「画板」，新建出一个只含一块画板的页面，该页面出现在左侧目录树中且可打开编辑。 | 新页面出现在目录树并可编辑 |

---

## 6. 实现方案

### 6.1 MySQL 表结构

三张新表，均为 `CREATE TABLE IF NOT EXISTS`，与现有 `schema.sql` 的风格一致（全部时间戳为 UTC，InnoDB / utf8mb4）。

```sql
-- 画板元数据：一张画板属于一个页面，权限继承页面
CREATE TABLE IF NOT EXISTS boards(
  id INT AUTO_INCREMENT PRIMARY KEY,
  page_id INT NOT NULL,
  title VARCHAR(120) NOT NULL DEFAULT '',
  theme VARCHAR(16) NOT NULL DEFAULT 'default',
  op_seq BIGINT NOT NULL DEFAULT 0,          -- 已落库的对象操作序号（客户端据此提交 baseSeq）
  created_by INT NOT NULL,
  updated_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  deleted_with_page TINYINT NOT NULL DEFAULT 0, -- 随页回收标记：页面软删除时只给当时仍存活、一起进回收站的画板置 1；页面恢复只恢复标记为 1 的画板（单独删除的画板不会被复活）；单独删画板时置 0（2026-12-07 按迭代 1 实现同步）
  KEY boards_page (page_id, deleted_at),
  CONSTRAINT boards_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT boards_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT boards_updater FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 画布对象：行级存储，一行一个对象
CREATE TABLE IF NOT EXISTS board_nodes(
  id INT AUTO_INCREMENT PRIMARY KEY,
  board_id INT NOT NULL,
  parent_id INT NULL,                        -- 分组的父对象；为 NULL 表示挂在画布根下
  type VARCHAR(16) NOT NULL,                 -- shape | text | sticky | connector | group
  subtype VARCHAR(32) NOT NULL DEFAULT '',   -- rect | ellipse | diamond | line | note | ...
  x DOUBLE NOT NULL DEFAULT 0,
  y DOUBLE NOT NULL DEFAULT 0,
  width DOUBLE NOT NULL DEFAULT 0,
  height DOUBLE NOT NULL DEFAULT 0,
  rotation DOUBLE NOT NULL DEFAULT 0,
  z_index INT NOT NULL DEFAULT 0,
  text MEDIUMTEXT NOT NULL,
  style JSON NOT NULL,                       -- fill / stroke / strokeWidth / opacity / fontSize / textAlign / bold ...
  data JSON NOT NULL,                        -- 类型私有：连线端点、便签颜色、分组成员顺序 ...
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY board_nodes_board (board_id, z_index),
  KEY board_nodes_parent (parent_id),
  CONSTRAINT board_nodes_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
  CONSTRAINT board_nodes_parent FOREIGN KEY (parent_id) REFERENCES board_nodes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 画板快照：随页面版本留档，用于整体回滚（V1 不做差异高亮）
CREATE TABLE IF NOT EXISTS board_snapshots(
  id INT AUTO_INCREMENT PRIMARY KEY,
  board_id INT NOT NULL,
  page_version_id INT NULL,                 -- 关联的页面版本；页面版本被删时置空
  data MEDIUMTEXT NOT NULL,                 -- 该画板完整节点树的 JSON
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY board_snapshots_board (board_id, id),
  CONSTRAINT board_snapshots_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
  CONSTRAINT board_snapshots_version FOREIGN KEY (page_version_id) REFERENCES page_versions(id) ON DELETE SET NULL,
  CONSTRAINT board_snapshots_creator FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

设计说明：

1. **为什么用结构化表而不是一棵 JSON**。画板的核心协同单位是「对象级 op」，属性级合并要求能对单个对象做行级更新；用整树 JSON 的话，每次打字都要重写整棵 6,000 节点的树，冲突粒度也被迫退化为「整树覆盖」，正好违背 F-15 的验收标准（AC-22）。行级存储让 `transform` 只 UPDATE 一行的 5 个数值列，`updateText` 只 UPDATE 一行的 `text`。
2. **`parent_id` 不设 `ON DELETE CASCADE`**：与现有 `pages.parent_id` 同理（MySQL 级联深度上限 15），删除分组时由服务层显式递归删除子节点。删除页面、删除空间、以及 op `remove` 三条路径都由服务层按递归深度自底向上删除（成员先于分组），不依赖 id 大小或 FK 级联；根因是分组允许对已存在成员建新组，成员 id 可能小于组 id。以上为已验收的实现行为（页面/空间删除含分组时返回 200、op remove 删除后建分组不再 409）（2026-12-07 按迭代 1 实现同步）。
3. **不做持久化的 `board_ops` 表**：op 日志驻留内存（环形缓冲，上限 10,000 条），与现有 `PageCollabService` 的 steps 日志同构；落后太多的客户端走「全量重拉」。因为 op 是**先落库再广播**，服务端是唯一权威，客户端重连即可对齐。
4. **容量上限在服务层校验**（`board_nodes` 计数），不靠数据库约束：图形 / 文本框是同一个表，用 `type` 区分计数。

### 6.2 API 清单

全部路径以 `/api` 为前缀；所有接口都先做 `PageService.require(pageId, user, role)` 权限校验（读 = reader，写 = editor）。

| 方法 | 路径 | 请求字段 | 响应字段 | 权限 |
| --- | --- | --- | --- | --- |
| POST | `/pages/{pageId}/boards` | `title?` | `id, pageId, title, theme, opSeq, nodes[]` | editor |
| GET | `/pages/{pageId}/boards` | — | `boards[]: {id, title, theme, nodeCount, updatedAt}` | reader |
| GET | `/boards/{boardId}` | — | `id, pageId, title, theme, opSeq, updatedAt, nodes[]` | reader |
| PUT | `/boards/{boardId}` | `title?, theme?` | `id, title, theme, updatedAt` | editor |
| DELETE | `/boards/{boardId}` | — | `deleted: true` | editor |
| POST | `/boards/{boardId}/ops` | `baseSeq, clientId, ops[]` | `seq, ops[], clientIds[]` | editor |
| GET | `/boards/{boardId}/ops?since={seq}` | — | `seq, ops[], clientIds[], reset` | reader |
| GET | `/boards/{boardId}/snapshots` | — | `snapshots[]: {id, pageVersionId, createdAt}` | reader |
| GET | `/boards/{boardId}/snapshots/{snapshotId}` | — | `id, boardId, data, createdAt` | reader |
| POST | `/boards/{boardId}/snapshots/{snapshotId}/restore` | — | `opSeq, nodes[]` | editor |

**Node 结构**（`nodes[]` 的元素）：

```json
{
  "id": 42, "parentId": null, "type": "shape", "subtype": "rect",
  "x": 120.5, "y": 80, "width": 200, "height": 120, "rotation": 0, "zIndex": 3,
  "text": "订单服务",
  "style": { "fill": "#e8f0fe", "stroke": "#1a73e8", "strokeWidth": 2, "opacity": 1,
             "fontSize": 14, "textAlign": "center", "bold": false },
  "data": {}
}
```

**Op 结构**（`ops[]` 的元素）：

```json
{ "opId": "b3f1…", "type": "transform", "nodeId": 42,
  "payload": { "x": 150, "y": 90, "width": 200, "height": 120, "rotation": 0 } }
```

| op type | payload | 语义 |
| --- | --- | --- |
| `insert` | `node`（完整 Node）, `index?` | 新增对象（可同时指定 `parentId`） |
| `remove` | `nodeIds[]` | 删除对象（含其子对象，由服务端展开） |
| `transform` | `x, y, width, height, rotation` | 位置 / 尺寸 / 旋转（**必须独立成 op**，不能与文字合并） |
| `updateText` | `text` | 文字内容 |
| `updateStyle` | `style`（只含变化的键） | 样式（按键合并） |
| `reorder` | `zIndex` | 层级 |
| `group` / `ungroup` | `parentId`, `memberIds[]` | 分组 / 解组 |

错误约定沿用现有 `ApiException`：`403` 无权限、`404` 画板不存在、`409` `baseSeq` 落后（响应体带 `reset: true` 与当前 `seq`，前端据此全量重拉）。

### 6.3 前端模块划分

```
web/src/board/
  BoardNodeView.ts        Tiptap 自定义节点（atom、无内容），正文里的画板块占位与交互入口
  BoardBlock.vue          正文内的画板块：懒加载引擎、渲染预览、双击进入编辑
  BoardEditor.vue         全屏编辑浮层：舞台挂载、工具栏、状态编排（进入 / 退出编辑态）
  BoardStage.vue          Konva Stage / Layer 封装，按 nodes 增量渲染与命中测试
  BoardToolbar.vue        左侧竖向工具栏（选择 / 图形 / 文字 / 便签 / 连线 / 评论）
  BoardContextBar.vue     选中对象后的上下文浮动工具栏（样式 / 层级 / 分组 / 删除）
  BoardTextOverlay.vue    画布外的原生 textarea 覆盖层（中文 IME 输入）
  boardModel.ts           Node ↔ Konva 图形的映射、包围盒、命中测试、变换计算
  boardOps.ts             Op 类型定义、生成、属性级合并规则
  boardHistory.ts         撤销 / 重做栈（按用户动作聚合）
  boardExport.ts          PNG / PDF 导出、导出为正文图片
  boardCollab.ts          SSE 订阅、op 收发与追赶
web/src/stores/board.ts   Pinia store：当前画板、node 索引、selection、待发 op 队列、undo 栈、连接状态
```

集成点：

- `web/src/editor/schema.ts` 增加 `BoardNode`（atom block，attributes：`boardId`），并挂到 `schemaExtensions`（该数组被编辑器与 Markdown 导入导出共用，需同步支持）。
- `web/src/views/PageView.vue` 复用现有**每页一条** `EventSource`（`GET /api/pages/{id}/live`），在 `onmessage` 里按 `type` 分发，新增 `board-ops` 分支。
- 引擎依赖 `konva` + `vue-konva` **必须用 `await import()` 动态加载**（见 6.7 风险 ①），不进主 chunk。

### 6.4 实时协同方案：复用现有 SSE 通道，新增 `board-ops` 消息类型

**结论：不新建 WebSocket、不新建第二条 SSE，也不把画板塞进 ProseMirror 的 OT。**

理由：

1. 一个页面本来就只有一条 SSE 连接（`PageView.vue` 每页一条 `EventSource`，`PageLiveService` 按 `pageId` 分组维护订阅者）。画板必然属于某个页面，复用同一条连接可以白拿鉴权、心跳（15s ping）、断线重连与在线读者列表。
2. 服务端的定序逻辑与现有 `PageCollabService` 完全同构（服务端分配版本号 → 客户端按序号追赶 → 日志不够长则 `reset` 全量重拉），团队心智模型一致，不引入第二种协同范式。
3. **不能复用 ProseMirror 的 OT**：OT 的两两 transform 依赖「文档位置」可线性插值，画布对象（矩形、图片、连线）没有共享的线性位置序列，「两个并发操作谁在前」在图形语义下无定义 `[对比表 §5.4 风险③]`。强行复用会同时放大工作量与出错面。
4. 不引入 Yjs / CRDT：会让系统同时存在「正文 OT + 画板 CRDT」两套协同栈，且与现有版本历史、快照机制都不兼容 `[对比表 §5.4 风险③]`。

**服务端**：新增 `BoardCollabService`（Spring `@Service`），职责与 `PageCollabService` 对齐：

- 内存维护每个画板的 op 环形日志（上限 10,000 条），按**到达顺序**分配 `seq`。
- 收到一批 op → 校验权限 → 在**一个事务**里把 op 应用到 `board_nodes`（行级 UPDATE / INSERT / DELETE）→ 更新 `boards.op_seq` → 通过 `PageLiveService.publishBoardOps(...)` 广播。
- 客户端提交时带 `baseSeq`；落后则返回 409 + `{seq, reset}`，前端重新 `GET /api/boards/{id}` 全量对齐。

**SSE 消息格式**（新增消息类型，其余类型不变）：

```json
{ "type": "board-ops", "boardId": 12, "seq": 128,
  "ops": [ { "opId": "…", "type": "transform", "nodeId": 42, "payload": { "x": 150 } } ],
  "clientIds": ["c-7"], "by": "张三" }
```

**冲突合并规则（属性级）**：

| 属性 | 合并方式 |
| --- | --- |
| `x` / `y` / `width` / `height` / `rotation` | 各自独立 last-writer-wins（按 `seq`） |
| `text` | 独立字段独立 LWW；**拖动与打字必须是两个 op**，否则一方会吞掉另一方 |
| `style` | 按键合并（`fill` 与 `stroke` 可分别来自不同人） |
| `zIndex` | 整字段 LWW |
| 对象增删 | 增删以 `seq` 定序；删除优先（对象已删则后续针对它的属性 op 丢弃） |

**正文与画板互不阻塞**：正文仍走 `collab-steps`（ProseMirror OT），画板走 `board-ops`（对象级 op-log），两者共用一条连接但互不等待；一条连接上两类消息可以交错到达。

### 6.5 数据存储与快照策略

| 事项 | 结论 |
| --- | --- |
| 画布对象怎么存 | 权威存储 = `board_nodes` 结构化表（一行一个对象），行级更新；`style` / `data` 用 JSON 列存类型私有字段 |
| 存 JSON 还是结构化表 | **结构化表**。理由见 6.1 第 1 条：属性级合并要求行粒度，整树 JSON 会把冲突粒度退化成整树覆盖，AC-22 无法通过 |
| op 落库时机 | 每批 op 一次事务立即落库（客户端按 100–200 ms 批量提交），服务端先落库后广播，**服务端是唯一权威** |
| op 日志 | 仅驻留内存（环形，上限 10,000 条 / 画板）；落后超限的客户端收到 `reset` 后全量重拉 |
| 多久快照一次 | 快照不是定时任务，而是**跟随页面版本**：页面产生新版本（自动版本折叠、命名版本、恢复）时，同步写一条 `board_snapshots`（整树 JSON）。V1 不做定时快照，避免同一份内容重复落库 |
| 历史版本怎么接现有版本历史 | `board_snapshots.page_version_id` 指向 `page_versions.id`；恢复页面版本时同步恢复该版本关联的画板快照（AC-30）。**画板内不做差异高亮**——飞书也不支持 `[飞书 §2.4]` |
| 画板内独立版本历史 | V1 不做（与飞书一致）；V2 再评估 |
| 回收站 | 页面软删除时其画板一并置 `deleted_at`；页面恢复时一并恢复；画板不单独出现在回收站列表 |

### 6.6 导出方案

| 出口 | 实现 | 时机 |
| --- | --- | --- |
| **PNG** | Konva `stage.toDataURL({ pixelRatio: 2 })` → 浏览器下载。纯前端，**不需要后端渲染** | V1（F-17 / AC-27） |
| **PDF** | 复用已在依赖里的 `jspdf`：把上面的 PNG 放进 A4 单页（可选横竖），中文不丢（位图）。**不**用 `html2canvas` 重画画布 | V1（F-17 / AC-33） |
| **SVG** | Konva 无原生 SVG 导出，需自研节点序列化器 → V2（F-34）。飞书也不提供 SVG 导出 `[飞书 §2.4]` | V2 |
| **导出为正文图片** | PNG → 上传 `POST /api/files` → 在正文插入 `img` 块（F-24 / AC-31） | V1（P1） |
| **含画板页面的 PDF / Word 导出** | 导出前先把页面内每块画板渲染成 PNG dataURL 注入临时 DOM，再交给现有 `html2canvas`（PDF）与 `docx`（Word）流程；**渲染失败的画板降级为占位文本「［画板］」**，不得静默丢失 | V1 |
| **导入** | V1 不支持；V2 支持 draw.io（飞书也只支持这一种 `[飞书 §2.3]`） | V2 |

### 6.7 依赖选型结论

**结论：渲染层用 Konva（MIT），Vue 集成用官方 `vue-konva`，自研「画板语义层 + 操作同步层」；不引入 React，不引入 tldraw，不引入 Fabric.js / Paper.js。**

**为什么是 Konva**（依据 `docs/research/feishu-board.md` 第四节对比表）：

| 理由 | 具体依据 |
| --- | --- |
| 唯一有官方 Vue 3 包装器且无 React 运行时税 | `vue-konva` peer 为 `konva>7` + `vue ^3`；Excalidraw / tldraw 的 peerDependencies 均为 `react` + `react-dom` `[对比表 §4.1]` |
| 体积最小，首屏压力可控 | Konva gzip **56 KB**（Excalidraw 345 KB、tldraw 557 KB、Paper.js 119 KB、Fabric.js 90 KB），且可 `import()` 异步加载不进主 chunk `[对比表 §4.2]` |
| 许可证零风险 | MIT，无授权成本、无 copyleft 传染性 `[对比表 §4.1]` |
| 中文 IME 从架构上规避 | Konva 官方明确「不支持在画布内直接编辑文本」，推荐用画布外的原生 `input` / `textarea`；输入由浏览器处理，绕开 Fabric.js `IText` 隐藏 textarea 的历史事故（issue 2473 / 3069）与 Excalidraw 仍在 open 的 IME PR（12552 / 12695）`[对比表 §4.1]` |
| 分组 / 变换是场景图一等公民 | `Stage` / `Layer` / `Group` / `Shape` 层级模型直接映射飞书的 `section` / `group` / `life_line` 容器型节点 `[对比表 §4.1、§3.2]` |
| 维护活跃 | `10.13.0` 发布于 2026-12-04，最近提交 2026-12-04 `[对比表 §4.1]` |

**必须诚实写下的代价**：Konva 只提供绘制与命中测试。选择框、框选、多选、8 向变换手柄、等宽 / 等高 / 相同大小、智能整理网格、层级、旋转、吸附参考线、连线路由、撤销重做、文本覆盖层的字体度量同步、导出——**这些全部要自研** `[对比表 §5.2]`。按调研给出的分布估算：渲染接入 ≈ 15%、白板交互自研 ≈ 40%、协同与持久化 ≈ 30%、文本编辑覆盖层 ≈ 15%。排期按这个比例估，不能按「接个库就好了」估。

**四项前置风险与对策**：

| 风险 | 结论 | 对策 | 对应验收 |
| --- | --- | --- | --- |
| ① **包体积** | Konva 本身 56 KB 不是问题；风险在打包方式——静态 import 会被 Vite 打进主 chunk | ① 引擎与 `vue-konva` 一律 `await import()` 动态加载，单独 chunk；② 正文页面**不**预加载引擎，只在画板块进入视口或双击进入编辑时加载；③ 构建产物中检索 `konva` 字样，确认不在主 chunk | SC-7；验收时以 `vite build` 产物体积为准 |
| ② **中文 IME** | Konva 架构上规避了 canvas 文本编辑层的坑，但候选框锚定仍需自己做 | ① 文字编辑必须用**隐藏 `textarea` + 绝对定位覆盖层**（不用 `contenteditable`）；② 覆盖层屏幕坐标 → 画布坐标的换算必须考虑**缩放倍率 + 平移偏移 + 视口滚动 + 页面滚动**四重变换；③ 组合输入期间屏蔽画板快捷键；④ 中文 IME 专项测试（macOS 拼音 / Windows 微软拼音各 1 台）覆盖：候选框锚定、组合态不触发快捷键、`Enter` 选词不提交、`Shift + Enter` 换行、缩放 / 平移后覆盖层跟随 | AC-19、AC-10 |
| ③ **许可证** | Konva = MIT，零风险 | ① 写死红线：**除非公司采购商业授权，否则不得使用 tldraw**（其免费 License 明文禁止在 Production Environment 使用，且 SDK 内置 License Key 校验）；② **不引入 React**（因此排除 Excalidraw / tldraw）；③ 引入依赖前复核 npm `license` 字段并在本 PRD 留档 | 依赖清单评审（见第 9 节 Q9） |
| ④ **协同能力** | 五个候选引擎**没有一个**提供开箱协同（Excalidraw 开源 SDK 无 collab 包，tldraw 有 `@tldraw/sync` 但受同一 License 约束）`[对比表 §4.1]` | 自研对象级 op-log：复用现有 SSE 通道 + 新增 `board-ops` 消息类型 + 服务端定序 + 属性级合并（见 6.4）。**这条是画板最大的单项风险，排期上单独占一条，不与渲染开发并行估时** | AC-21、AC-22 |
| ⑤ 团队技能缺口（补充） | 现有栈是 Vue 3 + Tiptap + ProseMirror，无 canvas / 图形学经验 | 迭代 1 先安排 1 天 spike（Konva 场景图 + 命中测试 + 变换矩阵 + DOM 覆盖层坐标换算），spike 结论回写本 PRD | — |

### 6.8 与现有 Tiptap 编辑器的共存方式

1. **模型层不共存**：画板内容不进 ProseMirror doc。正文 HTML 里只有占位标签 `<div data-type="board" data-board-id="12"></div>`，画布对象在 `board_nodes`。
2. **编辑态互斥**（三态状态机）：`page-read`（只读渲染）→ `page-edit`（正文可编辑，画板块只显示预览）→ `board-edit`（画板全屏编辑，正文 `setEditable(false)`）。
3. **进入 / 退出**：
   - 进入：双击画板块 → 记录当前正文选区 → `editor.setEditable(false)` → 打开全屏 `BoardEditor` → 焦点移入画布工具栏。
   - 退出：`Esc` 或点关闭 → 关闭浮层 → `editor.setEditable(true)` → 用现有 `web/src/editor/cursorPosition.ts` 的方式恢复进入前的选区与焦点。
4. **键盘隔离**：`BoardEditor` 根元素用 `@keydown.stop` 拦截冒泡；画板快捷键（`V` / `R` / `S` / `O` / `D` / `N` / `T` / `Delete` / `Ctrl+Z` 等）只在 `board-edit` 态生效；`page-edit` 态不响应。
5. **剪贴板**：画板内复制 / 粘贴对象；把正文中的画板块复制到别处时，V1 复制为 PNG 图片（走 F-24 的导出路径）。
6. **状态归属**：当前打开的画板、选中集合、待发 op 队列、undo 栈全部放 Pinia `boardStore`，退出编辑时销毁，避免跨页面残留。
7. **同一页多块画板**：Pinia store 以 `boardId` 为 key 缓存各画板的状态，同一时刻只有一块处于 `board-edit`。

### 6.9 需要改动的既有代码点（供实现任务逐条对照）

| 位置 | 需要的改动 |
| --- | --- |
| `src/main/resources/schema.sql` | 新增 `boards` / `board_nodes` / `board_snapshots` 三张表（6.1） |
| `src/main/java/com/zhixu/kb/common/HtmlSanitizer.java` | `div` 的白名单属性需增加 `data-board-id`（当前只有 `data-type`），否则画板块占位标签入库即被清洗掉 |
| `src/main/java/com/zhixu/kb/page/PageLiveService.java` | 新增 `publishBoardOps(pageId, boardId, seq, ops, clientIds, by)`，广播 `board-ops` 消息 |
| `src/main/java/com/zhixu/kb/page/PageService.java` | `insertVersion` 处同步写 `board_snapshots`；`restore` 处同步恢复画板快照；页面软删除 / 恢复时同步处理 `boards.deleted_at` |
| `src/main/java/com/zhixu/kb/page/PageController.java` | 新增画板路由（6.2）；评论锚点 `anchor_scope` 增加 `board` 取值 |
| 新增 `src/main/java/com/zhixu/kb/board/` | `BoardController`、`BoardService`、`BoardCollabService` |
| `web/src/editor/schema.ts` | 新增 `BoardNode` 并挂进 `schemaExtensions` |
| `web/src/editor/markdown.ts` | Markdown 导出 / 导入需识别画板块（导出为占位说明，导入时忽略或保留原样） |
| `web/src/views/PageView.vue` | `onmessage` 增加 `board-ops` 分发；画板块懒加载与进入编辑 |
| `web/package.json` | 新增 `konva` + `vue-konva`（均为 MIT） |

---

## 7. 里程碑与排期

总轮数：**3 轮**（V1）。按 1 人全职投入估算共 **23 人天**；若多人并行，按下表依赖顺序推进。关键路径是 **迭代 1 → 迭代 3**（迭代 3 的协同层依赖迭代 1 定下的表结构与 op 协议）；迭代 2 与迭代 3 的前端部分可部分并行，但**协同层不与渲染开发并行估时**（见 6.7 风险 ④）。

### 迭代 1：数据层与画板骨架（8 人天）

- **交付物**：
  1. `boards` / `board_nodes` / `board_snapshots` 三张表 + `BoardService` 基础 CRUD（创建 / 列表 / 详情 / 改名 / 删除）。
  2. 正文插入画板块（F-1）、画板块占位与渲染（F-2 的进入 / 退出部分）。
  3. `BoardEditor` 全屏浮层骨架 + Konva 动态加载（`await import('konva')`）+ 独立 chunk。
  4. 画布视口：平移 / 缩放 / 网格（F-3）。
  5. 基础图形与文本对象（F-4 / F-5 的模型与创建）+ 8 向手柄缩放（F-8）+ 旋转（F-9）。
  6. DOM 覆盖层文本编辑（F-13，**含中文 IME 专项用例**）。
  7. 自动落库（F-14）。
- **前置依赖**：第 2 节的定位结论；第 9 节 Q1（定位）、Q5（容量上限）、Q9（引擎红线）需已拍板。
- **工作量**：后端 2.5 人天；前端 5.5 人天（含 1 天 Konva spike）。
- **风险**：① 坐标换算（画布 ↔ 覆盖层）比预期复杂，可能吃掉 1 天缓冲 → 对策：spike 先验证；② `HtmlSanitizer` 白名单改动若漏掉，表现为「插入后画板块消失」，必须在本迭代内做端到端验证（AC-1）。

### 迭代 2：交互完备与导出（8 人天）

- **交付物**：
  1. 选择体系：单选 / Shift 多选 / 框选（只选完整包含）（F-7）。
  2. 分组 / 解组（F-10）、层级调整（F-12）、锁定 / 解锁（F-25）。
  3. 连接线与端点吸附（F-11）、便签（F-6）。
  4. 样式面板（F-21）、复制 / 粘贴 / 副本（F-22）。
  5. 撤销 / 重做（F-16）。
  6. 导出 PNG / PDF（F-17）、导出为正文图片（F-24）；含画板页面的 PDF / Word 导出降级兜底。
  7. 容量上限校验（F-19）与只读态（F-18）。
  8. 画板整体评论（F-20，评论锚点 scope = board）。
- **前置依赖**：迭代 1 的节点模型与坐标换算结论。
- **工作量**：前端 6.5 人天；后端 1.5 人天（容量校验、评论锚点）。
- **风险**：① 「精准框选」（只选完整包含）的边界判定容易出偏 → 用单测锁死规则；② 撤销栈与协同 op 的交互（撤销要广播给其他人）容易出竞态 → 对策：撤销实现为「生成一条反向 op」并走同一条广播链路，不做本地私改；③ 含画板页面的 PDF 导出若画板尚未懒加载完成会丢图 → 导出前显式等待所有画板渲染就绪。

### 迭代 3：实时协同与版本快照（7 人天）

- **交付物**：
  1. `BoardCollabService`：服务端定序、op 落库、广播、追赶与 `reset`（F-15 的服务端一半）。
  2. 前端 op 生成 / 合并 / 应用；属性级合并规则落地（F-15 的客户端一半）。
  3. `board-ops` SSE 分发；断线重连后的对齐；画板整体评论的实时刷新。
  4. 画板快照随页面版本写入与恢复（F-23）。
  5. 画板整体评论与通知的联动核对。
- **前置依赖**：迭代 1 的 `board_nodes` 表结构与 op 协议**冻结**（此后再改会同时推翻前端与服务端）；第 9 节 Q3（协同强度档位）需已拍板。
- **工作量**：后端 3 人天；前端 4 人天。
- **风险**：① **这是整个画板最大的单项风险**——服务端定序 + 属性级合并的边界 case（同时拖动同时打字、同时删除同一对象）多 → 对策：先写一份 op 合并规则的表格化用例（含 AC-21、AC-22 的具体脚本）再动手；② 前端本地 op 与远端 op 的顺序不一致导致画面跳动 → 对策：本地 op 先乐观应用，服务端确认后不重复应用（按 `opId` 去重）；③ 迭代 1/2 若改动过节点模型，本迭代要返工 → 对策：迭代 1 结束即冻结 op 协议，变更走 Q 清单。

### 关键路径与并行关系

```
迭代 1（表结构 + 骨架 + 坐标换算）──┬──> 迭代 2（交互 + 导出）──> 交 V1 可用版（单人）
                                     └──> 迭代 3（协同 + 快照）──> 交 V1 完整版（多人）
```

- 关键路径 = 迭代 1 → 迭代 3（协同是唯一不能靠「接个库」省掉的部分）。
- 迭代 2 与迭代 3 可部分并行（迭代 2 的前端交互与迭代 3 的前端 op 层不冲突），但迭代 3 的**服务端**必须等迭代 1 的表结构冻结。
- 若只投 1 人：串行 23 人天 ≈ 4.6 周。若投 2 人：约 3 周可交 V1（前提是迭代 1 由单人完成）。
- V2 的 12 项能力（F-26 ~ F-37）按各自价值另排，不在本轮承诺内。**修订：F-29 分区已由 `docs/PRD/board-section-and-exit-view.md` 提前纳入 P0 独立排期，不再列 V2。**

---

## 8. 与现有计划的先后顺序

待排期的五项：**画板 / 快捷方式 / 文档模板 / 分享链接（外部只读）/ docx·pdf 导入**。

**建议排序（结论：画板插在第 2 位，但第 1 轮就启动）**

| 序 | 事项 | 体量 | 建议时点 | 理由 |
| --- | --- | --- | --- | --- |
| 1 | **快捷方式**（收尾） | ~1 人天剩余 | 本周内 | 已在 T3 开发中，不打断、不重排；先收尾避免留半成品分支。它与画板零耦合（独立 `shortcuts` 表 + 侧边栏分区） |
| 2 | **画板 V1（3 个迭代）** | 23 人天 | **第 2 位开始，但与第 1 项并行启动** | 用户明确要求优先；它是五项里唯一的「全新子系统」，不与其它四项共享数据模型，先启动不阻塞别人；且技术风险最高（协同层自研），越晚启动风险累积越大 |
| 3 | **分享链接（外部只读）** | ~4 人天 | 画板迭代 1–2 期间插入 | 改动面小但要动鉴权与公开路由；与画板迭代 3（协同）都要改 `PageController` / SSE 侧，放在迭代 1–2 之间可以错开，避免同文件冲突 |
| 4 | **文档模板** | ~5 人天 | 画板 V1 交付后 | 模板要按「页面内容结构」组织，画板块加入后模板必须考虑「模板里带不带画板」，所以要等画板结构稳定 |
| 5 | **docx·pdf 导入** | ~6 人天 | 最后 | 格式兼容坑最多、收益最弱；现有导出（PDF / Word）已可用，导入是「锦上添花」而非「补刚需」 |

**为什么不是「画板排第 1」**：快捷方式已经开工且只差 1 人天，此时切换会造成分支混乱与重复劳动；把它收尾后立刻转入画板，实际开始时间只差 1 天，用户视角上画板仍是**最高优先级的新功能**。

**为什么画板必须排在分享链接与文档模板之前**：画板是唯一会**改变正文内容模型**的功能（新增一种块类型），会同时影响编辑器 schema、HTML 白名单、Markdown / docx / PDF 导出链路。越晚插入，改动面越大。先把画板的结构定死，后面的模板与导入才能按最终结构设计。

---

## 9. 待用户决定事项

每条给出建议默认值；**未收到答复时按建议默认值实现**，并在交付说明中标注「按默认值实现」。

| 编号 | 待决定事项 | 选项 | **建议默认值** | 不同答案的影响 |
| --- | --- | --- | --- | --- |
| **Q1** | 画板在知序里的定位（第 2 节） | (a) 页面里的块；(b) 独立文档类型 | **(a) 页面里的块** | 选 (b) 会新增页面类型分支，目录树 / 路由 / 搜索 / 导出 / 回收站全部要改，工作量 +8 人天以上，且与 T3 的快捷方式树改动冲突 |
| **Q2** | 画板内是否做版本历史 | (a) 不做，只随页面版本整体快照可恢复；(b) 做画板内独立历史；(c) 做差异高亮 | **(a)** | 选 (b) 需新增画板版本表与版本面板入口，+4 人天；选 (c) 需实现画布 diff 算法（节点树比对 + 渲染），+8 人天以上，且飞书本身也不支持 `[飞书 §2.4]` |
| **Q3** | 协同强度档位 | (a) 整板最后写入者胜；(b) 对象级 op-log + 属性级合并；(c) 对象级 OT / CRDT | **(b)** | 选 (a) 实现最省（−2 人天），但两人同时改同一画板会互相覆盖，与 AC-22 冲突；选 (c) 需引入第二套协同栈，与现有 OT 不兼容，+10 人天以上 |
| **Q4** | 撤销 / 重做的粒度 | (a) 对象级（一次用户动作一步）；(b) 按属性级；(c) 不做 | **(a)** | 选 (b) 实现复杂度陡增且用户难预期；选 (c) 会让 F-16 / AC-23 无法通过 |
| **Q5** | 容量上限 | (a) 照抄飞书并定为实现口径：单板最多 6,000 个 shape + 600 个 type=text 独立文本框，sticky / connector / group 不计入这两项上限（迭代 2/3 再定各自上限），任意节点文字 ≤ 1,500 字符；(b) 放宽一倍；(c) 自定义 | **(a) 照抄飞书（已定为实现口径；2026-12-07 按迭代 1 实现同步）** | 放宽会增大渲染与导出压力（PNG 2 倍像素下 12,000 个对象导出可能超浏览器 canvas 上限）；收紧则会让重度用户不够用 |
| **Q6** | 导出范围 | (a) PNG + PDF；(b) 加 SVG；(c) 加「导出为正文代码 / Mermaid」 | **(a)** | 加 SVG 需自研 Konva 节点序列化器（+3 人天）；「导出为正文代码」语义不清（画布 → 代码不是一一映射），建议不做 |
| **Q7** | 移动端 | (a) V1 不做；(b) 只读支持；(c) 可编辑 | **(a)** | 选 (b) 需渲染降级与触摸适配（+2 人天）；选 (c) 需手势与捏合缩放，+6 人天以上 |
| **Q8** | 画板评论粒度 | (a) V1 只做整体评论；(b) V1 就做元素级评论 | **(a)** | 选 (b) 需要评论锚点加节点维度，并处理「图形被删后锚点失效」，+3 人天 |
| **Q9** | 渲染引擎红线 | (a) Konva + `vue-konva`，不引入 React，**不得使用 tldraw**；(b) 用 tldraw（需采购商业授权）；(c) 用 Excalidraw（需引入 React） | **(a)** | 选 (b) 需走采购流程（其免费 License 禁止生产环境使用）；选 (c) 需引入 React 运行时并做跨框架 DOM 隔离，净增首屏 ≥ 7 倍 |
| **Q10** | 全局搜索（`Ctrl+K`）是否覆盖画板文本 | (a) V1 不覆盖；(b) 覆盖 | **(a)** | 选 (b) 需把画板节点文字纳入 `pages.plain_text` 或另建索引，+2 人天；建议等画板内搜索（F-32）一并设计 |
| **Q11** | 导出是否加水印 | (a) 不加水印；(b) 照抄飞书加水印 | **(a) 不加水印** | 飞书加水印是因为其云服务商业模式 `[飞书 §2.3]`；知序是内网自用，加水印只会增加负担。若选 (b) 需在 PNG / PDF 渲染层叠加文字，+0.5 人天 |

---

## 附录 A：编号索引（供实现与验收逐条引用）

| 功能 | 验收标准 | 优先级 | 所属迭代 |
| --- | --- | --- | --- |
| F-1 | AC-1、AC-2 | P0 | 迭代 1 |
| F-2 | AC-3、AC-4 | P0 | 迭代 1 |
| F-3 | AC-5、AC-6 | P0 | 迭代 1 |
| F-4 | AC-7、AC-8 | P0 | 迭代 1 |
| F-5 | AC-9、AC-10 | P0 | 迭代 1 |
| F-13 | AC-19 | P0 | 迭代 1 |
| F-14 | AC-20 | P0 | 迭代 1 |
| F-8 | AC-14 | P0 | 迭代 1 |
| F-9 | AC-15 | P0 | 迭代 1 |
| F-6 | AC-11 | P0 | 迭代 2 |
| F-7 | AC-12、AC-13 | P0 | 迭代 2 |
| F-10 | AC-16 | P0 | 迭代 2 |
| F-11 | AC-17 | P0 | 迭代 2 |
| F-12 | AC-18 | P0 | 迭代 2 |
| F-16 | AC-23 | P0 | 迭代 2 |
| F-17 | AC-27、AC-33 | P0 | 迭代 2 |
| F-18 | AC-4、AC-24 | P0 | 迭代 1–2 |
| F-19 | AC-25 | P0 | 迭代 2 |
| F-20 | AC-26 | P0 | 迭代 2 |
| F-21 | AC-28 | P1 | 迭代 2 |
| F-22 | AC-29 | P1 | 迭代 2 |
| F-25 | AC-32 | P1 | 迭代 2 |
| F-24 | AC-31 | P1 | 迭代 2 |
| F-15 | AC-21、AC-22 | P0 | 迭代 3 |
| F-23 | AC-30 | P1 | 迭代 3 |
| F-26 | AC-34 | P2 | V2 |
| F-27 | AC-35 | P2 | V2 |
| F-28 | AC-36 | P2 | V2 |
| F-29 | AC-37 | ~~P2~~ P0 | 由 `docs/PRD/board-section-and-exit-view.md` 取代（P0） |
| F-31 | AC-38 | P2 | V2 |
| F-32 | AC-39 | P2 | V2 |
| F-35 | AC-40 | P2 | V2 |

> F-30（画板内表格）、F-33（自由绘制）、F-34（SVG 导出 / draw.io 导入）、F-36（模板库 / 素材库）、F-37（开放 API）暂无对应 AC，V2 立项时补齐。

## 附录 B：引用来源

1. **飞书画板产品形态与画布引擎技术选型证据**：`docs/research/feishu-board.md`（李彦宏，T6，2026-12-07，537 行）。本文所有标注 `[飞书]` 的规格来自其第一、二节；所有标注 `[对比表]` 的选型依据来自其第四节对比表与第五节选型结论。

## 10. 迭代 2 实现状态（2026-12-07 盘点）

盘点口径：基线为 `develop @ bfb94b1`，分支为 `feature/board-iter2 @ f587a90`（WIP 提交 `2706e64` + 暂存快照 `171dfe6` + 合并提交 `03058aa` + 修复 `f587a90`）。分支相对 `develop` 只改了 5 个前端文件：`web/src/board/BoardEditor.vue`、`web/src/board/BoardStage.vue`、`web/src/board/boardModel.ts`、`web/src/board/boardOps.ts`、`web/src/stores/board.ts`，没有后端、导出、评论、快照或测试改动。

构建与静态检查：在 `/tmp` 的临时 worktree 内执行 `npm ci` + `npm run build`（含 `vue-tsc --noEmit`）通过，`mvn -o -DskipTests package` 通过；仓库内没有前端单元测试，行号均为 `feature/board-iter2` 上的行号。功能现状按代码审读判定，除标注「已验证」外均未做浏览器端实测。

| F/AC | 分支上现状 | 证据（文件:行 或 commit） | 剩余工作要点 |
| --- | --- | --- | --- |
| F-6 / AC-11 | 未开始 | `web/src/board/BoardToolbar.vue`（工具仅 `select/text/rect/roundRect/ellipse/diamond/line`）；`web/src/board/boardModel.ts:82`；分支未触及这两个文件 | 增加便签工具与 `sticky` 节点创建、9 色调色板（默认黄色）；后端 `BoardService` 已允许 `sticky` 类型，无需改表 |
| F-7 / AC-12 | 部分（框选规则已实现，未实测） | `web/src/board/BoardStage.vue:272`（`rectContains` 过滤）、`:694`；`boardModel.ts` `rectContains`/`nodeBounds`（旋转后包围盒判定齐全） | 手工验证「部分覆盖不选中」边界（触摸阈值 0.5px）并补单测；旋转对象按包围盒判定需确认是否符合飞书口径 |
| F-7 / AC-13 | 部分（多选整体拖动已实现，未实测） | `BoardStage.vue:694` 前后（`move` 发 `items[]`）；`BoardEditor.vue:83-95`；`commit 2706e64` | 验证拖动期间中间态（每次 mousemove 对每个对象各发一条 transform，待核实批内合并与 409 风险）；Shift 点选/减选行为需实测 |
| F-8 / AC-14 | 回归风险（分支引入，需先修） | `boardModel.ts:318-326` `worldToLocal` 已改为返回「相对中心」坐标，但 `BoardStage.vue:717` 拖单对象缩放手柄仍传给 `resizeBox`（`boardModel.ts` `resizeBox` 期望「相对左上角」）；`commit f587a90` 自注「R2/R3 仍待验证」 | 恢复 `worldToLocal` 的左上角语义（或改所有调用方并同步单测），回归验证 AC-14 与 Shift 等比缩放；多选框缩放 `BoardStage.vue:725` 另行确认 |
| F-9 / AC-15 | 已实现（迭代 1 已交付，分支改动了旋转相关路径） | `develop` 已有旋转手柄（`BoardStage.vue` `onRotateMouseDown`）；分支新增多选绕公共中心旋转（`BoardStage.vue` 约 745 行） | 回归验证单人/多选旋转后包围盒宽高不变；多选旋转为新增行为，需确认成员各自旋转是否符合「不变形」预期 |
| F-10 / AC-16 | 部分（分组/解组闭环已接通，未实测） | `BoardEditor.vue:131` `groupSelection`、`:143` `ungroupSelection`；`stores/board.ts:257` `groupNodes`、`:278` `ungroupNodes`；`boardOps.ts` `groupOp`/`ungroupOp`/`toWireOps`；后端 `BoardService.java:288` `reparent`、`BoardCollabService.java:217` | 验证同批 insert+group 的临时 id 解析、刷新后分组保持、组内成员不可单独选中、解组后选择语义（`f587a90` 已改）；`nodeToPayload` 现会带 `parentId`，需确认服务端对「create 时带 parentId」的校验不拒绝新组成员 |
| F-11 / AC-17 | 未开始 | `web/src/board/` 无 connector 创建代码；`boardModel.ts` 仅有 `connector` 类型枚举 | 新增连线工具、端点命中吸附、两端对象移动时重算路径；后端 `connector` 类型已在 `BoardService` 的 `NODE_TYPES` 中；端点关系建议存 `data` JSON 列，无需改表 |
| F-12 / AC-18 | 部分（置顶/置底与落库已实现，未实测；上移/下移缺失） | `stores/board.ts:310` `moveLayer`（仅 `top`/`bottom`）；`BoardEditor.vue:154`；`BoardOps.ts` `reorderOp`；`f587a90` 回写 zIndex；`BoardCollabService.java:210` reorder | 补「上移 / 下移」按钮与逻辑（相邻层级交换）；`queueOp` 中 `last === doc.pending.at(-1)` 恒为真，合并条件形同虚设，需复核多对象重排是否会被错误合并；验证刷新后遮挡关系 |
| F-16 / AC-23 | 未开始 | 分支无 undo/redo 代码；`BoardEditor.vue` 键盘处理无 `Ctrl/⌘+Z` 分支 | 按迭代 2 风险对策实现「反向 op + 走同一广播链路」，按用户动作分组（一次拖动=一步），与 `pending` 批、临时 id、分组/解组交互需专门设计 |
| F-17 / AC-27、AC-33 | 未开始 | 分支前端无 `toDataURL`/`jspdf` 调用；`web/src/board/BoardStage.vue` 无 stage 导出入口 | 前端：`stage.toDataURL({pixelRatio:2})` 下载 PNG；用已有 `jspdf` 按 A4 单页生成 PDF；需处理视口外内容与超大画布 |
| F-18 / AC-4、AC-24 | 后端已完成（迭代 1），前端只读路径需回归 | `BoardService.require` 统一 `PageService.require` 权限校验（迭代 1）；`BoardEditor` 仅在 `editable` 时显示工具栏与落 op；分支改动键盘与分组逻辑时均先判 `props.editable` | 回归验证只读成员拖拽/分组/层级快捷键均不生效；AC-24 接口 4xx 建议补集成测试 |
| F-19 / AC-25 | 后端已完成（迭代 1），前端超限提示未做 | `BoardService.java:31-33`、`:311` `assertCapacity`（6,000 shape / 600 text，单批内按表计数） | 分支未涉及；前端需捕获 4xx 展示数量上限提示，并补边界测试（第 6,000/6,001 个） |
| F-20 / AC-26 | 未开始 | `PageController.java:524` 附近评论锚点仅允许 `body/title/image`；`web/src/board/BoardEditor.vue` 无评论入口 | 后端 `anchor_scope` 增加 `board`（及 boardId 定位），前端画板工具栏加「评论」并发起评论、评论面板点击滚动到画板块；`CommentPanel.vue` 需识别 board 锚点 |
| F-21 / AC-28 | 未开始 | `BoardEditor.vue` 无样式面板；`boardModel.ts` 有 `BoardStyle` 与 `updateStyle` op，但 UI 未接 | 上下文工具栏增加填充/描边/线宽/透明度/文字颜色/字号/对齐；复用 `store.setNodeStyle` 与 `updateStyleOp` 按键合并；服务端 `updateStyle` 已就绪 |
| F-22 / AC-29 | 未开始 | 分支无剪贴板/副本代码 | 实现 `Ctrl/⌘+C/V` 与「创建副本」，副本偏移、独立 id、新 insert op；跨分组复制需决定是否连组复制 |
| F-24 / AC-31 | 未开始 | `boardModel.ts` 无导出；`PageController` 已有 `POST /api/files` 图片上传；`web/src/transfer/exporter.ts`、`pdf.ts` 未知画板 | 画板 PNG → 上传文件 → 在正文指定位置插入图片块；服务端无需大改，主要是前端接入 `schema.ts` 图片节点与导出流程 |
| F-25 / AC-32 | 未开始 | 分支无锁定字段或逻辑；`board_nodes` 无 lock 列，`data` JSON 列可放 `locked` | 用 `data.locked` 承载锁定态（避免改表）并加 `updateData` 或复用 `updateStyle` 前的 op；前端命中测试跳过锁定对象、工具栏提供锁定/解锁 |
| 后端导出兜底（PRD 6.6，F-17/F-24 相关） | 未开始 | `web/src/transfer/exporter.ts`、`web/src/transfer/pdf.ts` 无画板预处理；分支未改 | 属于页面导出链路的画板兜底，需在页面 PDF/Word 导出前把每块画板渲染成 PNG 注入临时 DOM；渲染失败降级为「［画板］」占位，不静默丢失 |
| 快照（F-23 / AC-30，迭代 3） | 未开始（迭代 2 无交付要求，仅背景） | `board_snapshots` 表已建（`BoardSchemaMigration.java:95`），但 `PageService` 写入/恢复版本时无画板快照逻辑 | 迭代 3 在 `PageService.insertVersion` / `restore` 接入快照写入与恢复 |

> 表中 F-8 一行是本盘点认为最优先的阻塞项：`f587a90` 仅改了多选框缩放的坐标换算，单对象 8 向手柄仍走修改后的 `worldToLocal`，按当前代码静态推算会把手柄拖动偏移半个对象尺寸（`worldToLocal` 去掉了 `+ width/2`，而 `resizeBox` 会再加回 `box.x`）。该结论来自代码审读，未在浏览器实测。

**结论**：可以在 `feature/board-iter2` 上续做，不建议回退到 `develop` 重做——选中/框选、多选拖动、分组/解组、置顶/置底与相应 op 编码已接通，后端 group/ungroup/reorder 已可用，前端 `vue-tsc`/`vite build` 与后端打包均通过，分支仅落后一个合并提交（无 `develop` 独有提交）。续做前需先处理：

1. 修复 `worldToLocal` 与 `resizeBox` 的坐标语义冲突（F-8 / AC-14 回归），并补 `boardModel` 的坐标换算单测。
2. 用浏览器实测分组刷新保持、多选整体拖动落库、层级刷新保持，并核对 `queueOp` 的合并条件（当前 `last === doc.pending.at(-1)` 恒真）。
3. 再按本表顺序推进未开始项：便签（F-6）→ 连接线（F-11）→ 层级上移/下移（F-12）→ 撤销重做（F-16）→ 导出 PNG/PDF/正文图片（F-17/F-24）→ 样式面板（F-21）→ 复制/粘贴（F-22）→ 锁定（F-25）→ 后端评论锚点 `board`、导出降级兜底；前端超限提示与只读回归随后补齐。
2. **飞书开放平台 · 画板概述 / 数据结构**：`whiteboard_id`、`block_type = 43`、节点树 `parent_id` / `children_id`、容器型节点划分（见 `docs/research/feishu-board.md` §3.2 与第六节来源 26、27）。
3. **飞书画板常见问题**：文本框 1,500 字符、表格 100×100、600 文本框 / 6,000 图形、无画板内版本历史、无数学公式（见同文档 §1.6、来源 19）。
4. **tldraw License**：`https://github.com/tldraw/tldraw/blob/main/LICENSE.md`（免费版禁止在 Production Environment 使用）。
5. **Konva 官方「Text editing」说明**：`https://konvajs.org/docs/sandbox/Editable_Text.html`（不支持画布内文本编辑，建议用原生 DOM 元素）。
6. **vue-konva**：`https://github.com/konvajs/vue-konva`（MIT，peer `konva>7` + `vue ^3`）。
7. **知序现有实现事实**（本轮实读）：`src/main/resources/schema.sql`、`src/main/java/com/zhixu/kb/page/{PageController,PageService,PageCollabService,PageLiveService}.java`、`src/main/java/com/zhixu/kb/common/HtmlSanitizer.java`、`web/src/editor/schema.ts`、`web/src/views/PageView.vue`、`web/src/api.ts`、`web/package.json`。

---


## 11. 迭代 2 状态与交付判定（2026-12-09）

> 判定人：张小龙（产品）。依据：第 5 节 AC（含 2026-12-09 修订的 AC-29、AC-32）；`artifacts/b6-verify/README.md`「复验（第 2 轮）表」（雷军，05:12–05:35，jar `r2-verify.jar`，哈希见该文件顶部）；`docs/reviews/board-iter2-final.md`（本人最终验收报告；历史结论不改写，与本节冲突时以本节为准）。摘要见 `docs/reviews/board-iter2-status.md`。
> 一处口径冲突：第 2 轮 `r2-copygroup.log` 记录失败粘贴后界面仍「已粘贴」，而任务说明称「失败不报成功」已修；二者可能对应不同时间点的前端，**以最终代码复验（v11-final）为准**，本条先按「未达标」判。
> 全量回归：`artifacts/v11-final/README.md` 在写作时尚未生成，本小节全部结论先按 b6 第 2 轮判；该报告出现后只在本节追加「复核结论」一条，不回改上文结论。

### 11.1 已实现与已验证（可作为发布依据）

判定规则沿用最终验收报告：独立验收（b6 第 2 轮 / VI2）在真实界面或公开 API 上通过；执行者自测与静态审查不单独构成通过。
| 项 | 状态 | 证据 | 可作发布依据 |
| --- | --- | --- | --- |
| AC-23 撤销新建 → 重做：库行删除/重建、原位、刷新只剩 1 图 | 已验证通过 | b6 `logs/r2-run-23.log`、`r2-ac23db.log`、`r2b-run-23.log`；`r2-rest-remove.log`（单删、递归删组、跨板隔离，22/22） | 能 |
| AC-32 锁定判定：单击无选区/无手柄、拖不动、框选/Ctrl+A 排除、刷新保持、API 解锁后恢复 | 已验证通过（仅「锁定判定」部分；界面解锁入口见 11.2） | b6 `logs/r2-run-32.log`、`r2-unlock.log`（API 解锁段） | 能 |
| AC-17 连线吸附与跟随；服务端连线坐标落库 | 已验证通过 | b6 `logs/r2-run-17.log`、`AC17-final.png` | 能 |
| AC-16 分组/解组、整组拖动、解组撤销、刷新 | 已验证通过 | b6 `logs/r2-run-16.log` | 能 |
| AC-14 手柄缩放、Shift 等比、一次撤销、刷新 | 已验证通过 | b6 `logs/r2-run-14.log` | 能 |
| AC-15 旋转及旋转后刷新保持（旧缺陷 10） | 已验证通过 | b6 `logs/r2-rotate.log`、`r2-rotate.png`（`rotation=-90` 刷新后保持） | 能 |
| AC-25 容量上限：第 6001 个被拒、计数仍 6000、界面提示最多 1 条、4xx 不重试 | 已验证通过 | b6 `logs/r2-ac25-full.log`、`r2-toast.log` | 能 |
| 补充回归（非 AC）：Escape 分层、分组可见底、粘贴副本置顶、锁定「完全不可选中」 | 已验证通过 | b6 `r2-escape.log`、`r2-group.log`、`r2-copy.log`、`r2-run-32.log` | 能（作对应 AC 的支撑证据） |
| 被拒保存只提示一次、4xx 不重试 | 已验证通过 | b6 `logs/r2-toast.log` | 能 |
| AC-27 PNG / AC-33 PDF：含视口外对象、A4 完整、框外透明 | 已验证通过 | b6 `logs/r2-export.log`、`r2-out/r2-export.png/pdf` | 能 |
| 分组可见底与导出（浅纸/深纸画布、PNG、页面导出） | 已验证通过 | b6 `logs/r2-group.log`、`r2-out/logs/canvas-group-*.png`、`server-export.png` | 能 |
| AC-4 只读界面：画板块只读、双击不进编辑、拖拽/Delete 无 op、行不变 | 已验证通过 | b6 `logs/r2-reader.log`、`r2-out/r2-reader.png` | 能 |
| AC-3 Escape：有选区先清选区、无选区关闭回正文 | 已验证通过 | b6 `logs/r2-escape.log` | 能（光标位置见 11.2） |
| AC-29 单对象复制粘贴：偏移 24、副本置顶、重叠处点中副本、刷新独立 | 已验证通过（仅单对象部分） | b6 `logs/r2-copy.log`；VI2 `verify-run-final-a.log` | 能 |
| AC-11、AC-12、AC-13（相对位置部分）、AC-18、AC-24、AC-26、AC-28 | 维持已验证通过（本轮未重跑；相关路径本轮只增组框/粘贴 z） | 见 `docs/reviews/board-iter2-final.md` §1 | 能（AC-13 落点见 11.2） |
| AC-31 插入为正文图片 + 页面 PDF 中含该图 | 执行自测已有证据，待独立验证（b6 第 2 轮未覆盖） | b4b `insert-image-report.md`、`evidence/ac31-*.png` | 能，附限制：失败分支与最终界面复核未做 |
### 11.2 未达标 / 未验证
| 项 | 状态 | 证据 / 原因 | 处理 |
| --- | --- | --- | --- |
| 多选拖动位移翻倍 | 已知缺陷（修复尝试已回退，最终代码未重测） | b6 `r2-multidrag.log`、`r2-multidrag2.log`：+50 落 +100；位移随世界坐标放大 | **迭代 3 首轮必修（R3-3）** |
| AC-29 含分组+连线整体复制 | 未达标 | b6 `r2-copygroup.log`、`r2-copygroup2.log`：服务端 400、新行 0；REST 同批 client id 解析有证据，浏览器端到端可能仍 400 | **迭代 3 首轮必修（R3-4）** |
| AC-32 界面解锁入口 | 未达标（按修订后 AC-32） | b6 `r2-unlock.log`：锁定后唯一按钮 `disabled`、Tab 不可达、界面无解锁路径 | **迭代 3 首轮必修（R3-5）**；锁定判定不重做 |
| 页面含分组的永久删除 `purge` 500 | 已知缺陷（本轮补充发现；不在迭代 2 AC 内） | b6 `r2-purge.log`：`DELETE /api/pages/:id/purge` 返回 500，节点 4 行、boards 1 行未删 | **迭代 3 首轮必修（R3-6）** |
| 被拒保存后其他编辑滞留 `pending` | 已知缺陷（P2） | b6 `r2-afterreject.log`：后续编辑 14 条 transform 无 ops 请求，状态栏仍为旧错误 | 迭代 3 P1（R3-8） |
| 编辑带锁定成员/含连线的组后 400 | 已知缺陷（P2） | b6 `r2-copygroup2.log`，与 R3-4 同根因 | 迭代 3 P1（R3-7），随 R3-4 关闭 |
| AC-3 退出后光标回到进入前段落 | 本轮未验证 | `r2-escape.log` 只断言关闭，不验光标 | 不阻塞；迭代 3 回归（R3-9） |
| AC-2、AC-6、AC-7、AC-8、AC-10、AC-19 | 本轮未回归（迭代 1 已通过） | IT1 | 迭代 3 回归（R3-9） |
| 页面导出画板渲染失败的提示（b5-verify #3） | 未做最终检查 | b5 为静态审查；b4b 自测 `page-export.log` 显示有明确提示 | 不阻塞；随 R3-12 确认 |
| AC-31 的独立复验 | 未验证 | b6 第 2 轮未覆盖；b7/r2 未重跑 | 不阻塞；随 R3-12/回归确认 |
| v11-final 全量回归 | 待复核 | 开始时 `artifacts/v11-final/README.md` 未生成 | 出现后在本小节补一条复核结论，不改判定结构 |
| AC-21、AC-22、AC-30 | 不属迭代 2 | 附录 A 归属迭代 3 | 迭代 3 P0（R3-1、R3-2） |
### 11.3 产品判定：**条件发布**
**理由**：
1. 迭代 2 的 P0 主流程（选择、分组、连线、层级、撤销/重做、导出、容量、只读、评论）在最终 jar 上均有独立通过证据；上一轮唯一的 P0 阻塞 AC-23 已关闭。
2. 未达标项是用户可感知的错误或不可操作（多选落点翻倍、组+连线复制失败、锁定后无法在界面解锁），以及删除语义缺陷 `purge` 500；按 AC 口径不能判「可发布」。
3. 这些问题集中在少数路径，修复面小（R3-3/R3-4/R3-5/R3-6），不需要推翻已交付能力，因此不是「不可发布」，而是**条件发布**。
**发布条件（全部满足后转「可发布」）**：
- C-1：R3-6 `purge` 修复并在含分组画板上独立验证通过；AC-23 在目标部署环境复查一次。
- C-2：R3-3、R3-4、R3-5 修复并独立复验通过。
- C-3：v11-final 报告出具后对本节复核；出现 FAIL 则改为「不可发布」并报负责人。
**可作为发布依据的 AC**：AC-3（关闭）、AC-4、AC-11、AC-12、AC-13（相对位置）、AC-14、AC-15、AC-16、AC-17、AC-18、AC-23、AC-24、AC-25、AC-26、AC-27、AC-28、AC-29（单对象）、AC-31（附限制）、AC-32（锁定判定）、AC-33。
**不能作为完成依据**：AC-29（组+连线与失败提示部分）、AC-32（界面解锁入口部分）、AC-21、AC-22、AC-30（迭代 3）。
### 11.4 口径修订（2026-12-09）与理由
- **AC-32 修订**：原文「解锁后可再次选中并移动」未说明解锁从哪里发起；`r2-unlock.log` 显示锁定后画布点不中、唯一锁定按钮 `disabled`、「全选」排除锁定对象，用户在界面内无法触发「解锁后」。修订为：锁定后除不可选中/不可拖外，还须有不依赖 API/改库的**界面可达解锁入口**，经该入口解锁后可选可拖、刷新保持。新的验收方式：锁定 → 画布点击无选区 → 从指定入口解锁 → 单击可选、可拖 → 刷新仍解锁。锁定判定本身不降低要求。
- **AC-29 修订**：原文只覆盖单对象粘贴；用户对照飞书使用时，分组+连线是常用组合，`r2-copygroup.log` 的组+连线粘贴 400 在原文口径下「不涉及」。修订为：含分组/连线时副本必须完整（组、成员、连线、端点指向副本），Ctrl+Z 一次撤销，失败只报失败、不报「已粘贴」。新的验收方式：A+B+连线编组 → Ctrl+C/V → 3 个新对象、2 条连线端点指向副本、可整体拖动、刷新保持；制造 4xx 时无「已粘贴」且无新对象。
### 11.5 采用的假设
1. 迭代 1 已通过的 AC-2、AC-6~AC-8、AC-10、AC-19 在迭代 2 代码上仍成立（本轮未回归，列入 R3-9），作为假设而非事实。
2. 迭代 3 会继续投入同类修复；若不投入，迭代 2 将长期停留在「条件发布」。
3. b6 第 2 轮使用的是与交付基线同内容（未提交工作区）代码；v11-final 若显示代码又变，按 11.2「v11-final 全量回归」一行复核。

### 11.6 复核结论（2026-12-09，依据 v11-final）

> 本小节按 §11 开头的约定只追加、不回改 11.1–11.5。判定人：张小龙（产品）。依据：`artifacts/v11-final/README.md`（雷军，只检不改，验证 09:33–10:24；sha256 `b973bf0455192058786a40016524e6e4f00bce1297d85bd8dd3b87d3da7aac6c`）及其 `logs/final-ac*.log`（10:21 起、无 v11 诊断代码的最后一批）；辅助证据 `logs/core-d5.log`、`logs/multidrag.log`、`logs/r2-copygroup.log`。判定口径：README 所测「当前前端 + 8791 运行中的 jar」；README 明言 8791 未加载最后一次 `BoardCollabService.java` 改动，Java 行为只对当时 jar 有效。
>
> 被复核代码（README 关键 sha256）：`web/src/stores/board.ts` `dd2ff9c0…`、`BoardStage.vue` `00d95bf1…`、`boardInteraction.ts` `b67215ef…`、`BoardEditor.vue` `3c4e46da…`、`BoardCopyPaste.ts` `d1988e19…`、`BoardExport.ts` `aa3a17a0…`、`boardModel.ts` `9f422344…`、`boardOps.ts` `e91dd9fd…`、`BoardService.java` `18a624dd…`、`BoardCollabService.java` `55b1ff72…`、`BoardExportController.java` `9cddedac…`、`BoardCleanupService.java` `d3cd0cfe…`；jar `2ac158be…`。

**逐项结果**

| AC | v11 结论 | 依据（日志，sha256） | 要点 |
| --- | --- | --- | --- |
| AC-12 框选完整包含 | PASS | `logs/final-ac12.log`，`4c4b759d30fea23c4d8a2b0376d6f56ca845a214789921cbe5cad6c21f61ad8b` | 选区恰为 A、B；Escape 清选区、编辑器仍在 |
| AC-13 Shift 多选拖动 | FAIL | `logs/final-ac13.log`，`b9efd6e71f4ddf5d427ca3a3ab562c3ad66d89dfcfd4c01ea4abec37367f9bf3` | 多选成功；拖动后库位移 A `(956,596)`、B `(678,298)`，相对位置被破坏 |
| AC-14 手柄扩宽 / Shift 等比 | FAIL | `logs/final-ac14.log`，`325097aa5052caf68a00e9c305eff902515c23456f59d1445a6d1ec2b07af9c3` | 160×100→280×100 与一次 Ctrl+Z 恢复 PASS；随后选区丢失，Shift 等比无法在同一会话完成 |
| AC-16 分组 / 整组拖动 / 解组 | FAIL | `logs/final-ac16.log`，`d5f3d880d7479e47e9e26ef70c8c828b360448fbebbc303b67f853b7f29298e5` | Ctrl+G 与刷新保持 PASS；刷新后点成员选区为空，整组拖动、解组均未发生 |
| AC-17 连线跟随 | FAIL | `logs/final-ac17.log`，`8ba0f42c78feec07bf292306abcd6fb120b4c86a57236d914a804da268b5516b` | 吸附 PASS；B 移到 `(650,300)` 后线端仍为 `(800,350)` |
| AC-18 置底 | FAIL | `logs/final-ac18.log`，`ce07042519f013d81c4371b84c790d9df6cc51fc08ded2987de79af264e7b465` | A 置底后库 z 仍 A=1、B=2 |
| AC-23 新建→撤销→重做→刷新 | PASS（较早版本） | `logs/ac14-18-23-29-32.log`（10:16，早于最后 Java/`board.ts` 改动） | 撤销删行、重做新行原位、刷新仍在；**未在最终版本重跑** |
| AC-29 Ctrl+C/V 单对象 | FAIL | `logs/final-ac29.log`，`d92eb7875219bded2730edc4cdcd1016b0af4b2152127667f522e05a0e4b92f7` | 副本生成、置顶、点中副本、提示「已粘贴」一次 PASS；移动副本时原图同步移动（878,648→1848,1348），不独立 |
| AC-32 锁定 | PASS（仅锁定判定） | `logs/final-ac32.log`，`3f98557f94c76583bf20b97bb13d622c23110f2bdb7a1f4d5a1d50ef29a75da6` | 锁定后无选区/无手柄/不可拖/Ctrl+A 与框选排除 PASS；API 解锁后单击不选中、拖不动；界面无解锁入口 |

**跨项共同根因（README「仍阻塞 1」，证据 `logs/core-d5.log`，sha256 `a8c116a7a326db14dcc8a50a6621bab250282335797fa9e490fd27abf8241e84`）**：`BoardStage.vue` 原生按下命中错序，同一对象第二次单击落空（`core-d5`：second click selection `[]`，随后 Ctrl+A 可得 `srv188`）；在图形内部起框被当成空白框选，后续点击也不出选区，直到空白处单击。v11 认为这是 AC-13/14/16/17/18/29/32 多项失败的共同致因之一；**这是修复假设，不是已验证事实**——修复后仍须逐项重验。

**残留与更严重项**：多选拖动落点（`logs/multidrag.log`，sha256 `32f56c2636feef4cc280658a8a04babf36839a580648f181ba76d9f51fb514db`）：三对象全选拖 +50/+30 位移 `0/0` 且无请求；远处对象单拖 +50/+30 位移 `(1050,30)`；单对象拖 +40/+20 位移 `0/0`；110% 缩放后拖不动——比原先「翻倍」更严重。含连线的组粘贴（`logs/r2-copygroup.log`，sha256 `f1448418aa6b1d6922d86ad1728f575208283214c7ef130afe040d2b968e36ea`）仍 400「连线端点对象不存在」，库中无副本，界面提示「粘贴未保存：连线端点对象不存在」，**不再误报「已粘贴」**。

**按原 C-3 判定：不可发布。** 理由：C-3 写明「v11-final 出现 FAIL 则改『不可发布』」；v11 在 AC-13/14/16/17/18/29/32 上有独立 FAIL，且 AC-17/18/29/14/16 等项在 11.1 曾被当作发布依据。原 §11.3「条件发布」作废，不再向用户作为迭代 2 交付依据。C-1（`purge`/AC-23 删除链路）在 v11 中未覆盖、无新增证据，维持待验证；C-2 未满足且范围扩为下述修复项。

**曾标「可作发布依据」、现已被 v11 推翻或降级的 AC**（11.1 / 11.3 对应行一律作废，须在修复后由独立验收按 `final-ac*` 同场景重新跑通才可恢复）：

| AC | 原 11.1 结论 | v11 结论 | 处置 |
| --- | --- | --- | --- |
| AC-14 | 手柄缩放、Shift 等比、一次撤销、刷新 已通过 | FAIL（Shift 等比不可稳定完成） | 作废，重验 |
| AC-16 | 分组/解组、整组拖动、解组撤销、刷新 已通过 | FAIL | 作废，重验 |
| AC-17 | 连线吸附与跟随 已通过 | FAIL（跟随） | 作废，重验 |
| AC-18 | 维持已通过（本轮未重跑） | FAIL（置底不落库） | 作废，重验 |
| AC-29（单对象） | 偏移 24、副本置顶、重叠处点中副本、刷新独立 已通过 | FAIL（副本移动连带原件） | 作废；连同组+连线部分整体重验 |
| AC-13 | 相对位置部分 已通过 | FAIL | 作废，重验 |
| AC-32（锁定判定） | 不可选中/不可拖/框选与 Ctrl+A 排除/刷新 已通过 | PASS（仅锁定判定） | 部分维持；「API 解锁后可选可移动」失效，整条须在 R3-5 后重验 |
| AC-23 | 撤销新建、重做、刷新 已通过 | PASS，但仅在较早版本 | 降级：待最终版本重验（含 8791 重建 jar 后） |
| AC-12 | 维持已通过（本轮未重跑） | PASS（最终版本） | 维持，可作发布依据 |

维持、未被 v11 推翻的发布依据（v11 未覆盖，按 11.1 原证据）：AC-3、AC-4、AC-11、AC-15、AC-24、AC-25、AC-26、AC-27、AC-28、AC-31（附限制）、AC-33；补充回归中的 Escape 分层、被拒 toast 不重试、粘贴失败不误报成功（v11 `r2-copygroup.log` 佐证）。这些只作为「修复未波及」的假设，回归时仍做冒烟；v11 未覆盖不等于新版本通过。

**批准假设（用户可推翻）**：11.5-2「迭代 3 会继续投入同类修复」在 v11 下不成立——不修复就无法交付，因此改为**硬阻断**：没有修复与重验，迭代 2 不交付，也不转入迭代 3 新功能（R3-1/R3-2）的验收。

### 11.7 复核结论（本轮，2026-12-10，依据 D1 修复报告与 c1/v18b 报告）

> 判定人：张小龙（产品）。本节与上一节（11.6「复核结论（2026-12-09，依据 v11-final）」）**均保留为历史**，与本节冲突处以本节为准；11.3 的「条件发布」自 11.6 起已作废。
> 依据（均为已读文件）：`artifacts/d1-root/report.md` 第三、四节；`artifacts/d1-root/logs/verify-se-final2.log`、`verify-copy-final2.log`、`verify-conn-final2.log`、`payloads/connector-rows-final2.txt`；`artifacts/c1-paste/report2.md`；`artifacts/v18b-verify/README.md`。`artifacts/d1v-full2/logs/sha-start.txt` 记录的前端/后端 sha 与上述 D1 最终代码一致（`BoardStage.vue 78f601b6…`、`boardInteraction.ts 924e4f47…`、`stores/board.ts c81a8d95…`），但雷军 d1v-full2 的**全量重验在本节写作时尚未出结果**（`artifacts/d1v-full2/README.md` 不存在；`logs/d1-full.log` 只有一轮「stage not ready」启动失败，`payloads/` 为空），因此下列判定只依据 D1 执行者自测与 c1/v18b 独立报告。

**[事实]** 下表「结论」列只写有日志/库行支撑的事实；「执行者自测」不算独立验收。

| 项 | 当前状态 | 证据 | 性质 |
| --- | --- | --- | --- |
| D1 / R3-15 手柄命中、单击、尾步移动（原 se 手柄变移动、单击误发 transform） | **已修**：se 手柄 +120 后库行 `300 300 280 100`、请求只含宽度；本体拖 +40/+20 只改 x/y；单击 8 手柄、0 请求；Esc/刷新后重选可继续 resize；连续单击与空白后连点、置底 z 2→1 | `d1-root/logs/verify-se-final2.log`（15/15）、`payloads/se-request-final2.json`、`payloads/b14-*-final2.*`；根因与改动 `d1-root/report.md` §一、§二、§四 | 执行者自测；代码 sha 与 d1v-full2 开始快照一致 |
| C1 / R3-4 含分组+连线整组粘贴（AC-29 组路径） | **已修**：A+B+连线编组 → Ctrl+C/V，库出现副本组、两成员 `parent` 指向副本组、连线端点指向副本成员、坐标 +24、一次 Ctrl+Z；失败不误报「已粘贴」 | 独立：`v18b-verify/README.md`「含连线组粘贴复验 16/16 PASS」（`logs/paste-r3.log`、`paste-r4.log`、`payloads/paste-r3*.json`）；执行者：`c1-paste/report2.md`「最终收尾」 | 独立 PASS（组粘贴路径） |
| AC-17 连线吸附、拖动端点与跟随 | **仍然 FAIL**：端点拖动松手松开被覆盖回起点 A，库行 `to=(600,350)`、`toNodeId=487(A)`（松手点应为 (660,350) 或 (700,350)） | `d1-root/logs/verify-conn-final2.log`（1 PASS / 2 FAIL）、`payloads/connector-rows-final2.txt`、`connector-request-final2.json` | 执行者自测 FAIL；吸附本身 PASS，跟随/拖动未通过 |
| AC-29 单对象复制粘贴与副本独立拖动 | **已修（单对象路径）**：原件拖 +60/+30 后到 `560 430`，副本仍 `524 424` | `d1-root/logs/verify-copy-final2.log`、`payloads/copy-rows-after-drag-final2.txt`；v18b 时此项 FAIL（`logs/regress-29-17.log`） | 执行者自测；整组复制后的单对象拖动未单独重验 |
| AC-23 新建→撤销删行→重做→刷新 | **无本轮通过证据**：v18b 只执行到「R+点击落点错误（615,502 而非 700,550）」即 FAIL，撤销/重做/刷新未做 | `v18b-verify/README.md` §2 表 AC-23 行、`logs/ac23.log` | 待 d1v-full2 重验 |
| AC-32 锁定判定与界面解锁入口 | **无本轮完整结论**：v18b 判「点击/拖动/框选/Ctrl+A 排除」PASS，但「刷新保持 + 解锁」FAIL（`lockedHandles: 8`，只能 Ctrl+L 从被点中的锁定对象解锁）；判定行同时注明该 FAIL 属脚本断言无效，两说并存，不能据此判通过 | `v18b-verify/README.md` §2 表 AC-32 两行、`logs/regress-32-17.log`、`logs/lockprobe.log` | 待 d1v-full2 重验；界面解锁入口（R3-5）仍无通过证据 |

**因 D1 修复可能被波及、但本轮未重验的项**：AC-13（Shift 多选拖动）、AC-14（手柄缩放 / Shift 等比）、AC-16（分组 / 整组拖动 / 解组）、AC-18（置底）——v11 时 AC-13/14/16/18 为 FAIL，d1v-full2 的 b14 连续单击与置底自测 PASS 只覆盖 AC-18 的置底片段；这些统写**待 d1v-full2**。

**[事实] AC-17 根因与影响范围（只按现有证据）**：拖动端点时请求与鼠标路径到达了松手点（`connector-request-final2.json` 可见 `updateData {to:{x:700,y:350}}`），但落库最后被改回 A 的端点 (600,350)；D1 报告称是 `stores/board.ts` 的 `attachConnector` 在 attach 后把端点重新挂回 A，本轮按约束未改 store（`d1-root/report.md` §四）。C1 报告曾列「baseline flush / `toWireOps` 不解析同批负 client id」为旧 400 的另一根因（`c1-paste/report2.md` 已确认根因 1–6），因此存在两处需修复的环节；以上为**推断**，修复后须以独立重验为准。影响范围：连线端点拖动后的落库坐标与挂接对象错误，用户拖完再刷新会看到连线回到旧位置/旧对象；已挂连线的随对象移动跟随也属同一 AC，本日志未覆盖。

**产品判定：不可发布**（维持 11.6 的结论，不降级、不升级为「条件发布」）。依据：
1. AC-17 在最终代码上仍有执行者 FAIL 日志，且 v11 已判 FAIL，属迭代 2 P0 连线能力；按 AC 口径不能通过。
2. 11.6 下「曾作废、须在 `final-ac*` 同场景独立重验」的 AC-13/14/16/18 及 AC-23、AC-32 尚无独立重验证据；D1 修复只解除了「手柄命中错序」这一共同致因假设，不能据此推断其余项通过。
3. D1/C1 的修复（R3-15、R3-4）本身已达到可关闭条件，但关闭修复项不等于交付整条迭代 2。
4. d1v-full2 结果出来后，由产品按同一 AC 口径复核本节；本节不代写质量结论。

**若 d1v-full2 结果与本表冲突**：以 d1v-full2 的 README 与日志为准，产品在 11.7 追加一条复核记录（不改本表事实），并按 §11.7 发布条件重新判定。

**重新转为可发布的条件（2026-12-10 更新）**：
- ~~R3-15 按下命中错序~~：**已关闭**——D1 修复，`d1-root/logs/verify-se-final2.log` 15/15、`payloads/se-request-final2.json` 只含宽度。关闭「修复项」，AC-14 等仍需独立重验。
- ~~R3-4 含分组+连线整组复制~~：**已关闭**（组粘贴路径）——`v18b-verify/logs/paste-r3.log`、`paste-r4.log` 16/16。整组复制后的单对象拖动仍待重验。
- R3-17（AC-17 连线端点/跟随）：**保留，仍阻断**——`d1-root/logs/verify-conn-final2.log` FAIL；须修复 store 侧端点落库后在最终代码上独立重验 AC-17。
- R3-3（多选拖动落点）：保留——v11 `logs/multidrag.log` 未修复证据，待 d1v-full2 重验 AC-13。
- R3-5（AC-32 界面解锁入口）：保留——v18b `regress-32-17.log` 无界面解锁通过证据。
- R3-6（`purge` 500 与 AC-23）：保留——v18b `logs/ac23.log` 第一步 FAIL，删除链路无本轮通过证据。
- R3-16（置底不落库）：保留至 d1v-full2；D1 b14 自测「置底 z 2→1」PASS（`payloads/b14-bottom-*-final2.*`）仅作旁证。
- 未重验项保留：AC-13、AC-14、AC-16、AC-18、AC-23、AC-29（整组后单对象）、AC-32 须由独立验收在最终代码重建并重启的 jar 上按 `final-ac*` 同场景重跑通过；v11 已通过且未受影响的 AC 仍按冒烟回归。
- 全部满足后，产品根据 d1v-full2 与独立重验结果改判；此前不进入迭代 3 P0 新功能（R3-1/R3-2）验收。

**复发回归修复登记**（并入 §7「迭代 3 P0 / P1 清单」；新增 R3-15~R3-17 接在 R3-14 之后编号，不再使用原表下跳过的 R3-15 空号，不影响既有编号）：

| 编号 | 优先级 | 内容 | 关联 AC / 功能 | 来源 | 完成口径与修完后重验 |
| --- | --- | --- | --- | --- | --- |
| **R3-3**（修订） | P0 | 多选拖动落点：除「不翻倍、不随世界坐标放大」外，增加「拖动必须产生请求并落库」「110% 缩放后可拖」，并排查多选/单对象拖动连带原件（v11 `multidrag.log`、`final-ac29.log`） | AC-13 · F-7；AC-29 连带部分 | 迭代 2 遗留，v11 复发且加重 | 重验 **AC-13、AC-29**；辅助重跑 `multidrag.mjs`（三对象、远处对象、单对象、110%） |
| **R3-4**（修订） | P0 | 含分组+连线的复制/粘贴：浏览器批次（payload 携带组/成员/连线 client id）须一次成功；「失败不提示『已粘贴』」已在 v11 通过，作为回归项保留 | AC-29（修订后）· F-22 | 迭代 2 遗留，v11 复发（仍 400） | `r2-copygroup.mjs` 全 PASS，并重验 **AC-29**（单对象独立 + 组+连线整批 + 刷新 + Ctrl+Z 一次撤销） |
| **R3-15**（新增，P0） | P0 | 按下命中错序：`BoardStage` 原生按下与 Konva 命中的顺序；同一对象连续两次单击都能选中，对象内部起框不吞掉后续点击，直到空白单击不应成为唯一恢复办法 | AC-13/14/16/17/18/29/32 共同致因（假设）· F-7/F-10/F-11/F-12/F-22/F-25 | v11 新发现（`core-d5.log`） | 重验 **AC-13、AC-14、AC-16、AC-17、AC-18、AC-29、AC-32**；另加冒烟 AC-9（双击编辑）、AC-12（框选且框始点在图形内部） |
| **R3-16**（新增，P1） | P1 | 置底/层级操作未落库（`final-ac18.log`：库 z 不变）；连点后层级按钮可点击、有 op 请求 | AC-18 · F-12 | v11 新发现（可能部分由 R3-15 解释） | 重验 **AC-18** |
| **R3-17**（新增，P1） | P1 | 连线跟随：移动端点对象后线端吸附在对象新边缘，撤销同步恢复；若 R3-15 修复后仍存在则单独修 | AC-17 · F-11 | v11 新发现 | 重验 **AC-17** |
| **R3-5**（修订） | P0 | 锁定对象的界面可达解锁入口，锁定判定不变；解锁后单击可选、可拖（v11 `final-ac32.log` 暴露 API 解锁后也选不中） | AC-32（修订后）· F-25 | 迭代 2 遗留 | 重验 **AC-32** 完整流程（界面锁定→点不中→界面解锁→可选可拖→刷新） |
| **R3-6**（修订） | P0 | 原内容不变；另：AC-23 只在 v11 较早版本 PASS，需在最终版本与重建后的 8791 jar 上重跑 | AC-23 · F-16 | 迭代 2 遗留 | 重验 **AC-23** |

**修完后需要重验的 AC 清单**（按编号）：AC-13、AC-14、AC-16、AC-17、AC-18、AC-23、AC-29、AC-32；辅助冒烟 AC-9、AC-12；R3-15 特别复现 `core.mjs d5`（second click 必须选中）。重验环境须为：当前工作区最终代码重建后的 jar（含 `BoardCollabService.java` 最新改动）重新启动、无 v11 诊断代码；由独立验收按 v11 `scripts/final-ac*` 同场景执行，以上日志与 sha 记录。重验全部通过后，产品在 §11 再追加一条复核结论并重列「可作发布依据」清单；在此之前迭代 2 为**不可发布**。

**负责人已决定（2026-12-09，替代本轮此前的「待用户决定（1 项）」）**：
- **R3-15（按下命中错序）作为迭代 2 交付前 P0 优先修复**，先于其他复发回归项（R3-3/R3-4/R3-5/R3-6/R3-16/R3-17）与本迭代 3 新功能（R3-1/R3-2）验收推进；在迭代 2 修完，不留给用户处理、不以「可能只影响已列 AC」为由转迭代 3。
- **修完后必须跑完整重验清单**：AC-13、AC-14、AC-16、AC-17、AC-18、AC-23、AC-29、AC-32；冒烟 AC-9、AC-12；另按 v11 `scripts/core.mjs d5` 复现（同一对象第二次单击必须选中）。环境仍为最终代码重建并重启的 jar（含最新 `BoardCollabService.java`）、无 v11 诊断代码，由独立验收执行并记录日志与 sha。
- **不做豁免**：不接受「修复可能只影响已列 AC」作为免检理由；清单外若观察到行为变化，按对应 AC 原文补验，不通过则仍为「不可发布」。

### 11.6 连线端点与线选框缩放手柄重合时的命中优先级（产品裁定）

**已实现行为**（d1-conn-end2）：选中连线后，端点与线选框 `se`/`ne` 缩放手柄落在同一像素位置（如端点 `(800,382.38)`、手柄 `(800,382)`）时按下，抓取端点，`kind=connect`；拖到空白处松手，线端落到松手点并清除 `toNodeId`/`fromNodeId`，一条 `updateData`，不插新线，刷新保持（`artifacts/d1-conn-end/payloads/ac17-coincident.json`、`logs/ac17-grab-final.log`）。

**产品裁定：重合时端点优先，与当前实现一致，执行者无需修改。**理由：用户把线拖到对象边缘，目的是把线挂到对象上；端点在对象边缘与线选框角手柄重合是常态而非例外。若手柄优先，同一个点会被拖成「调整线框」（只有水平线时线框高为 0，实测按下后拖到 `(800,380)` 仍吸附回 B，`logs/b17-rerun.log`），挂接意图被吞掉，用户只能靠「拖到对象内部再回拉」或先选中对象再操作来绕过。

**对 AC-17 的界说**（行为定义补充，**不改 AC-17 原有文字**）：AC-17 的「拖动端点」在重合位置同样成立——按下端点像素即进入端点拖动，结果按端点拖动验收（吸附到目标对象边缘、或落在空白点并脱离原对象）。线框整体缩放不由重合像素触发；本轮「产品期望」= 「已实现行为」，重合处的验收证据以本节的 `ac17-coincident` 为准。若后续希望重合处可调线框，须另设不与端点冲突的入口（如线中段手柄或修饰键），并作为新功能提出，不改变本节裁定。


## 11.8 迭代 2 最终产品验收（2026-12-10，依据 d1v-final3 第 3 次尝试）

> 判定人：张小龙（产品）。本节追加在 §11.7 与上文同名「11.6」裁定之后，**不改动任何旧 AC 文字与旧历史记录**（§11.3「条件发布」、§11.6「不可发布」、§11.7「不可发布」及各自条件清单均已作废，只作历史）。与本节冲突处以本节为准。§11 中已存在两个「§11.7」和两个「§11.6」标题，为不改写历史，本节接续编号为 §11.8。
> **唯一依据**：`artifacts/d1v-final3/README.md` 第 3 次尝试补证后的最终版（04:18，判定 rejected）及其 `logs/`、`payloads/`。本文只引用已逐行打开的日志与库行；执行者自测（`d1-root`、`d1-conn-end`、`d1-repeat`）只作旁证。§11.8 上一版（p7，进行中）已整段替换，不再作为依据。
> **环境与版本**：detached HEAD `72b850a` + 未提交工作区；`mvn -o clean package -DskipTests` rc=0、`npm run build` rc=0、`npm run test:board` rc=0（`logs/mvn-build.log`、`logs/npm-build.log`、`logs/test-board.log`）；jar sha256 `6921b43da0033e95d4014a252c7b508b631bfc65fe1d4cd5fd2fff2da2db66f0`（`logs/jar-sha.txt`）；前端 `BoardStage.vue 660f7e1c…`、`boardInteraction.ts 1b78f30c…`（`logs/src-sha-start.txt`，第 3 次尝试逐行相同）。后端 8921 / 前端 5321，独立库 `zhixu_kb_d1v3`，收尾已停（`logs/ports-after-stop.log`）。
> **证据路径口径（2026-12-10 产品一致性复核补注）**：本节日志与 payload 均位于 `artifacts/d1v-final3/logs/`、`artifacts/d1v-final3/payloads/`，`probe-ac18.mjs`、`probe-ac23.mjs` 位于 `artifacts/d1v-final3/scripts/`；指向"行框不随端点更新"的 `C2-row.json` 对应当前轮次之前的旧运行，当前轮次 C2 断言 PASS，见 §11.8.2 R1。

### 11.8.1 逐条 AC 结论

状态：**PASS** = 有独立日志与库行支撑，可作发布依据；**FAIL** = 日志显示行为与 AC 原文不符；**未覆盖** = 无独立证据。未覆盖只写 AC 原文未测到的部分，不把未覆盖写成 PASS。

| AC | 关联功能 | 结论 | 证据 / 说明 |
| --- | --- | --- | --- |
| AC-17 连线吸附、端点拖动、跟随 | F-11 | **PASS** | `logs/a17.log` 19/19：画线吸附 B 左边缘；拖 B +100 线端跟到 `(800,350)`、不插新线；左端拖到空白脱开并刷新保持；端点与线框 se 重合时端点优先。`payloads/a17-*.json`、`C2-*`、`C3-*`。限制：U4——121%/真实页面缩放未测（100% 下通过）。 |
| AC-29 单对象副本与独立移动 | F-22 | **PASS** | `logs/a29.log` A1–A8：粘贴 +24、副本置顶（z/id 与命中）、重叠区与可见区只拖副本、刷新保持、选中与未选中角手柄 resize。`payloads/a29-rows-*`、`a29-*-request.json`。 |
| AC-29（修订）含组、连线整体复制 | F-22 | **FAIL** | `logs/reg-b6.log`：`Ctrl+G` 的 wire（`payloads/a29b6-group-wire.json`）只 `insert group` + `group{memberIds:[398,399]}`，连线 400 的 `parent=null`；复制后副本组 402 只有两 shape（403/404），副本连线未随组（`payloads/a29b6-copy.json`），与修订口径「A+B+连线编组并复制」不符（R3-4，既有）。另 `logs/a29.log` 的 B6 复合断言为浮点边界，记未覆盖（U1），不据此判 PASS。 |
| Java 写入路径：insert / 同批负 id updateData / remove / purge / 权限 | F-11/F-14/F-18 后端支撑 | **PASS（后端路径）** | `logs/java.log` 18/18：J1 锁定数据保留；J2 同批负 id 解析到真实行、无同批 insert 的负 id 400 且行不变；J4 合并与 transform；J5 只删指定行；J6/J7 purge 200 且 0 残留（R3-6 purge PASS）；J8 只读凭据 403、写凭据 200。`payloads/java-*.json`。AC-24 原文要求真实空间只读成员身份，本项不能代替 AC-24（见下行）。 |
| AC-12 框选完整包含 | F-7 | **PASS** | `logs/reg-final-d1-a.log` AC-12 3/3：全包含框选中该对象；切割框 n=0；从另一对象内部起框 n=0。 |
| AC-13 Shift 加选与整体移动 | F-7 | **PASS** | `logs/reg-ac13.log` 2/2：框选 3 个、联合框 `{265,402,571,97}`；整体拖 +50/+30 后三行各移 `(50,30)`、相对位置不变。限制：U7——仅 100%、无平移。 |
| AC-14 手柄扩宽与 Shift 等比 | F-8 | **PASS** | `logs/reg-final-d1-a.log` AC-14 2/2：170×96→210×96（高不变）；Shift 拖角 →310×141.71，比例 2.1875 不变，x/y 不动。D1 三路径与重复 press 同日志 12/12：只发 width、无 `{x:420}`。 |
| AC-16 分组 / 整组拖动 / 解组 | F-10 | **FAIL**（编组与整组拖动 PASS，解组撤销 FAIL） | `logs/reg-final-c.log`：`Ctrl+G` 组行 386、成员 384/385 parent=386 PASS；拖组 +40 PASS；`Ctrl+Shift+G` 删组行 PASS；**之后一次 `Ctrl+Z` 未回建组**（`payloads/ac16-undo.json` 仍两 shape `parent=null`），刷新仍无组（`ac16-reload.json`）。AC-16 原文只写解组恢复到独立对象，未直接规定解组撤销；按 F-16「一次用户动作=一步」与 §11.4 的撤销口径判 FAIL，登记为 R3-18。 |
| AC-18 置底后刷新遮挡 | F-12 | **PASS（遮挡顺序）/ 未覆盖（遮挡后点击）** | `logs/reg-final-c.log`：置底后 `[343→z2, 344→z1]`、刷新保持；b14 置底后点击仍选中上层对象（`logs/reg-final-d1-a.log` b14 4/4）。遮挡后点击的 reg 首轮 `frameOf` 读空、探针复跑可选中（`probe-ac18.mjs`），属工具时序，记 U3，不阻塞。 |
| AC-20 新建对象刷新位置与尺寸保持 | F-14 | **未覆盖** | 第 3 次尝试未对 AC-20 出独立日志；`reg-final-d1-a.log` 的 D1-se 只记录「新建矩形 170×96、起点落在框内」，不是 AC-20 的刷新比对。p7 产品只读核对（脚本在 `/tmp`，非独立产物）显示按下 world `(700,550)` 建框为 `615,502,170×96`（中心对齐）且刷新不变，只能作参考，不能当 PASS。 |
| AC-23 撤销新建 / 重做原位 / 刷新 | F-16 | **FAIL** | `logs/reg-final-c.log`：`Ctrl+Z` 删行 PASS；`Ctrl+Shift+Z` 重做请求为 `insert`、库分配新 id（`387→388`，`payloads/ac23-redo.json`），快捷键与 UI 重做按钮三路径一致（`probe-ac23.mjs`）；刷新剩 1 行 PASS。AC-23 要求「重新出现且位置与新建时相同」，位置相同但对象身份换新，按 §11.7 R3-3（修订）「不换 id」的完成口径判 FAIL；R3-6 仅 purge 部分关闭。 |
| AC-32 锁定判定与界面解锁入口 | F-25 | **FAIL**（锁定判定 PASS，界面入口 FAIL） | `logs/reg-final-c.log`：锁定 `data.locked=true`、刷新保持；点击 n=0、拖动 0 op、行不变；`Ctrl+L` 对未选中锁定对象无效（`payloads/ac32-ctrlL.json` 仍 locked）；API `updateData{locked:false}` 200 后可选中移动 `[395,342]`（`payloads/ac32-api-unlock.json`）。按 §11.4 修订后的 AC-32（须有不依赖 API 的界面可达解锁入口）判 FAIL，R3-5 未关闭。 |
| AC-3 退出后光标回到原段落 | F-2 | **未覆盖（光标部分）** | 第 3 次尝试未测退出后光标位置；Esc 分层行为维持历史证据。 |
| AC-1、AC-2、AC-4~AC-11、AC-15、AC-19、AC-24~AC-28、AC-31、AC-33 | 见第 5 节 | **未覆盖（本轮）** | 第 3 次尝试未回归。AC-24 只有 API 凭据旁证（见 Java 行），按原文仍记未覆盖；AC-31 只有执行者自测。 |
| AC-21、AC-22、AC-30 | F-15、F-23 | 不属迭代 2 | 迭代 3（R3-1、R3-2）。 |

**不能作为发布依据**：AC-16（解组撤销）、AC-23（重做换 id）、AC-29（修订后含组+连线）、AC-32（界面解锁入口），以及上表全部「未覆盖」项。

### 11.8.2 R1 / R2 产品裁定（最终）

**R1：连线端点拖动后 `board_nodes` 行框是否随端点更新。裁定：P2 遗留，迭代 3 修复，不阻断本次发布。**
- 现状：d1v-final3 当前轮次的 C2 场景**通过**——`payloads/C2-row.json` 与 `C2-reload.json` 中 `from=(560,470)`、`to=(700,350)`，行框 `x=380,y=350,w=400,h=0`，与两端点包络一致（日志 `C2 PASS from: reload keeps the moved end`，`logs/a17.log`）。"行框不随端点更新"是本次复核前几次运行的观测，磁盘上 `payloads/C2-row.json` 已不能用于证明它；**该现象在本轮 d1v-final3 无复现证据**。
- 来源：`artifacts/d1v-final3/README.md` §7-R1 仍按旧观测列为 P2；`artifacts/d1-conn-end/README.md` 记录 b17 开发轮场景"行框不随端点更新"。README 的 §7-R1 描述与本节现状不一致，留待研发在迭代 3 首轮复核时显式验证一次写 `board_nodes` 行框。
- 理由：AC-17 只要求端点吸附与跟随，未要求行框字段同步，按原文不构成 FAIL，属于内部数据一致性债务。**假设**绘制、命中、导出、范围计算均读 `data` 端点（README §7 的前提）；若后续按行框计算造成可观察错误，R1 升为阻断。

**R2：按下即拖时，首批移动先把对象对齐到以按下点为抓取点的位置，再随指针位移。裁定：不阻断，记为交互口径；迭代 3 P2 打磨，提交前由用户确认是否需要改成立即位移。**
- 证据：`artifacts/d1v-final3/README.md` §7-R2；`payloads/a29-overlap-first-ops.json` 最早三次更新 x=340.67、340、357.33（y=334），终态 `424,384` 与指针 +100/+60 一致、只有副本 `transform`、原件不变（`logs/a29.log` A3/A4 PASS）。+24 偏移发生在「按下即拖的首批移动」，不在松手或重选。
- 理由：AC-29 只要求副本存在、与原件偏移、单独移动不影响原件，不设偏移上限；位移总量正确、不丢数据、不误改其它对象，属可用性瑕疵而非功能错误。本条只记「不阻断的交互口径」，不写成「符合预期」。若出现落点翻倍/丢失/连带原件，按 AC-13/AC-29 FAIL 处理（本轮 AC-13 2/2、AC-29 单对象 A1–A8 均无此类表现）。

### 11.8.3 最终产品判定：**不可发布**

**判定：不可发布。** 迭代 2 按当前 AC 口径有 4 项 FAIL（AC-16 解组撤销、AC-23 重做换 id、AC-29 修订后的连线编组复制、AC-32 界面解锁入口），不能判「可发布」。缺陷集中在撤销/分组/复制/锁定入口的少数路径，不需要推翻已交付主体能力；但按验收标准不达标即不交付，也不以「条件发布」替代——条件发布意味着可以先发，这 4 项均为用户可触达的功能错误。

**阻断项（必须修复并独立重验后才能改判）**：
1. **AC-23 重做换 id**：重做走新建插入、库行 `387→388`（`logs/reg-final-c.log`、`payloads/ac23-redo.json`、`probe-ac23.mjs`）；修复须让一次重做重建同一对象身份与位置，重验撤销→重做→刷新全流程。
2. **AC-16 解组撤销不回建组**：`Ctrl+Shift+G` 后一次 `Ctrl+Z` 仍两 shape 无 parent（`logs/reg-final-c.log`、`payloads/ac16-undo.json`、`ac16-reload.json`）；重验 Ctrl+G→拖组→解组→撤销→刷新。
3. **AC-29 修订口径含组+连线整体复制**：`Ctrl+G` wire 不含连线（`payloads/a29b6-group-wire.json`），副本连线不在副本组（`payloads/a29b6-copy.json`，`logs/reg-b6.log`）；重验 A+B+连线编组→Ctrl+C/V→8 行、parent 链与端点指向副本、+24、刷新。
4. **AC-32 界面可达解锁入口**：工具条锁定按钮 disabled、`Ctrl+L` 对未选中锁定对象无效、只能 API 解锁（`payloads/ac32-ctrlL.json`、`ac32-api-unlock.json`）；锁定判定不重做，只补界面入口并重验锁定→点不中→界面解锁→可选可拖→刷新。

**发布前提**：上述 4 项在最终源码重建并重启的 jar 上由独立验收按同场景 PASS；AC-20、AC-3 光标部分补出独立证据；其余未覆盖项按 11.8.4 处理。全部满足后由产品按本节同一 AC 口径追加复核结论方可改判；在此之前不进入迭代 3 P0 新功能（R3-1/R3-2）验收。

### 11.8.4 可发布条件清单（2026-12-10 最终）

| 项 | 当前状态 | 处理 | 证据 / 说明 |
| --- | --- | --- | --- |
| R3-15 按下命中错序 | **已关闭（修复项）** | — | d1v-final3 D1 三路径+重复 press 12/12（`logs/reg-final-d1-a.log`）；AC-14 已 PASS。 |
| R3-17 AC-17 连线端点/跟随 | **已关闭（修复项）** | — | `logs/a17.log` 19/19；AC-17 已 PASS。 |
| R3-6 purge 500 | **已关闭（purge 部分）** | — | `logs/java.log` J6/J7：purge 200、0 残留。AC-23 未关闭，见下行。 |
| R3-4 AC-29 连线编组复制 | **仍阻断，迭代 2 修** | **阻断项 3** | `logs/reg-b6.log`、`payloads/a29b6-group-wire.json`、`a29b6-copy.json`。 |
| AC-23 重做换 id（R3-3 修订/R3-6 修订） | **仍阻断，迭代 2 修** | **阻断项 1** | `logs/reg-final-c.log`、`payloads/ac23-redo.json`。 |
| AC-16 解组撤销（新登记 R3-18） | **仍阻断，迭代 2 修** | **阻断项 2** | `logs/reg-final-c.log`、`payloads/ac16-undo.json`。 |
| R3-5 AC-32 界面解锁入口 | **仍阻断，迭代 2 修** | **阻断项 4** | `logs/reg-final-c.log`、`payloads/ac32-*.json`。 |
| R3-3 多选拖动落点 | **已关闭（AC-13 PASS）**；R2 口径另行裁定 | 迭代 3 打磨 R2、处理 U7 | `logs/reg-ac13.log` 2/2。 |
| R3-16 置底不落库（AC-18） | **已关闭（遮挡顺序 PASS）**；遮挡点击 U3 未覆盖 | 迭代 3 回归补 U3 | `logs/reg-final-c.log`、`logs/reg-final-d1-a.log` b14。 |
| AC-20 新建刷新保持 | **未覆盖** | 补独立验证（发布前提） | 第 3 次尝试无 AC-20 日志；p7 只读核对仅参考。 |
| AC-3 退出后光标 | **未覆盖（光标部分）** | 补独立验证（发布前提） | 第 3 次尝试未测。 |
| U1–U7（README §6） | 未覆盖 | U2/U3/U5 不阻塞（有替代证据）；U1 随阻断项 3 关闭；U4、U7 迭代 3 回归；U6 记录环境限制 | `artifacts/d1v-final3/README.md` §6、§8。 |
| R1 连线行框不同步 | **P2 遗留**（本轮 C2 未复现，见 §11.8.2） | 迭代 3 首轮显式复核，不阻断 | README §7-R1、`artifacts/d1-conn-end/README.md`、`logs/a17.log` C2。 |
| R2 首步对齐按下点 | **不阻断，交互口径** | 迭代 3 P2 打磨，提交前用户确认 | README §7-R2、`payloads/a29-overlap-first-ops.json`。 |
| 第 5 节其余 AC 本轮回归 | **未覆盖** | 迭代 3 回归（R3-9） | 历史结论只作参考，不用于本轮发布依据。 |

**关闭口径不变**：修复项关闭不等于对应 AC 通过；每个阻断项须在当前源码重建并重启的 jar 上由独立验收重跑同场景。未覆盖项不得写成 PASS，也不得用「修复可能只影响已列 AC」豁免。

### 11.8.5 采用的假设与用户需在迭代 3 前决定的事项

1. **假设**：AC-23 中「对象身份保持」按 §11.7 R3-3（修订）「不换 id」执行；若用户接受「重做即新建同位置对象」，AC-23 可降为 PASS，但会失去撤销/重做的身份一致性，产品不建议。
2. **假设**：R1 的绘制、命中、导出、范围计算均以 `data` 端点为真值（README §7）；不成立则 R1 升为阻断。R1 的现象本轮 d1v-final3 未复现（§11.8.2），迭代 3 首轮显式复核一次。
3. **R2 是否改为「立即位移」**：当前实现与 AC-29 原文兼容，不阻断；若用户希望与飞书「按下即跟手」一致，迭代 3 P2 调整，需用户确认（默认维持现状）。
4. **AC-32 界面解锁入口形态**：沿用 §11.7 之前的建议（选中面板/工具条恒显「锁定对象」入口），由研发按最小改动实现；若用户希望「点击锁定对象即选中但不拖动」，需另行产品裁定（默认不改锁定判定）。
5. 本节不撤销 §9「待用户决定事项」及 §11.6 负责人已决定内容。


*本文档是知序画板功能的研发实现与质量验证的共同依据。实现任务请先读第 2 节（定位）、第 6 节（实现方案）与第 9 节（待决定事项的默认值）；验收任务请按第 5 节逐条核对。*

## 11.9 迭代 2 收尾 · AC-32 产品验收裁定、AC-23 验收口径与剩余阻断项（2026-12-10）

> 判定人：张小龙（产品）。本节追加在 §11.8 之后，**不改动任何旧 AC 文字与旧历史记录**（含 §5 AC-32 原文、§11.8.1 AC-32 FAIL 行、§11.8.3「不可发布」判定及其阻断清单；它们保留为历史，与本节冲突处以本节为准）。
> 依据：`artifacts/r4v-ac32/README.md`（雷军，独立验证，自建环境 19/19 PASS，approved（有保留））及其 `logs/core.log`、`logs/group.log`、`logs/perm.log`、`logs/reg.log`、`payloads/*.json`；实现/执行者证据 `artifacts/r4-ac32/README.md`（含 §6 r4-ac32b 复核，只作旁证）；方案口径 `docs/reviews/board-iter2-fix-plan.md` §1–§2。本轮**只做产品验收，不写代码、不重跑用例**；本节引用的检查均已由质量结论完成，未再次运行。

### 11.9.1 AC-32 产品验收结论：**通过（有保留）**

**判定：AC-32 通过。R3-5（界面可达解锁入口）关闭，从迭代 2 阻断项清单移除。**

依据 §11.4 修订口径：锁定后除不可选中/不可拖外，须有不依赖 API/改库的界面可达解锁入口；经该入口解锁后可选可拖、刷新保持。§11.8.5-4 当时保留的「点击锁定对象即选中但不拖动」分歧，按修复方案 §1 的产品裁定采用：**点击锁定对象 → 选中它本身（出现选中框，不向上取组）→ 无缩放手柄、无旋转手柄、不移动 → 工具栏显示「解锁」**。该裁定是对「点击不出现选中框」原文的修订，理由：不加选中就无法让工具栏/`Ctrl+L` 的解锁入口对锁定对象可用，而锁定判定的实质（不可拖动、不可缩放/旋转、框选与 Ctrl+A 排除、只读不能解锁）全部保留。§5 AC-32 原文未改写，以本节为当前口径。

逐条对照（证据均来自 `artifacts/r4v-ac32/`）：

| 步骤 | 预期 | 结果 | 证据 |
| --- | --- | --- | --- |
| 前置 | 画布对象 12，锁定前选中有 8 手柄；按工具栏「锁定」→ 行 `data.locked=true`，`updateData` 200 | PASS | `logs/core.log` S1 前三条、`payloads/core.json` |
| 刷新 | 重新打开板仍锁定 | PASS | `logs/core.log` S1「reload keeps data.locked=true」 |
| 点击锁定对象 | 出现选中框；无缩放手柄/旋转手柄 | PASS | `logs/core.log` S1（`outlines n=1`、`handles []`） |
| 拖动 / 按原手柄位拖 | 0 个 op、行坐标尺寸不变、选中不被清空 | PASS | `logs/core.log` S1 本体拖动 + nw/se/n 三个原手柄位（均 `posts 0`、170×96 不变） |
| 界面解锁（按钮） | 按钮可用且显示「解锁」，单击后 `data.locked=false`（200） | PASS | `logs/core.log` S2 第一条 |
| 快捷键解锁 | `Ctrl+L` 对已选中的锁定对象可解锁 | PASS（附加路径，原文未要求，记作可接受） | `logs/rest.log` S3 |
| 解锁后 | 单击出现 8 手柄；拖 +80/+40 落库；刷新后仍解锁，再拖 +40/+30 落库 | PASS | `logs/core.log` S2 后三条 |
| 锁定判定不变 | 框选 / Ctrl+A 排除锁定对象，拖动不连带锁定对象 | PASS | `logs/rest.log` S4 |
| 只读 | 只读账号无编辑工具栏、无锁定按钮，Ctrl+L 不发 op | PASS | `logs/perm.log`（8 条） |
| 手柄回归 | 未锁对象选中后拖 se 只改宽、不改 x/y | PASS | `logs/reg.log`、`logs/core.log` S6 |

**保留项（不阻塞 AC-32）：**

1. **组内锁定成员拖动（质量 INCONCLUSIVE → 产品裁定：不需要「从成员处拖动带动/不带动锁定成员」这一单独行为，不在迭代 2 验收；登记为迭代 3 P2 的组锁定语义）**。理由：本轮证据（`logs/group.log`）显示 UI 上只能锁定「整组」（点组内成员选中的是整组，工具栏锁定作用在组行 39），**用户无法在 UI 中制造「组内含锁定成员」**；`group.log` 的 G3 中两个成员本身从未被锁定，所以「锁定成员被带动」是观察（OBSERVED），不是可复现的用户路径，不能据此判 PASS 或 FAIL。产品裁定：**锁定的对象不可移动（F-25 不降低），组拖动不得移动任何 `data.locked=true` 的成员**——这是原则，不是本轮新验收项；需要验证它时必须有 UI 可达路径（或先补组内成员单独锁定入口）。迭代 3 首轮 P2 决定：是否提供组内成员单独锁定（方案 O-1）；无论是否提供，组整体拖动时的锁定成员处理须在迭代 3 验收时定义并取证（建议：锁定成员不动，组框按未锁成员计算，或禁止拖动含锁定成员的组——二选一由迭代 3 产品定义）。
2. **`Ctrl+L` 对「未选中」的锁定对象**：不要求。原文只要求界面可达入口，本轮已由「点击即选中 → 按钮/Ctrl+L」满足；`Ctrl+L` 不在未选中时悬停取对象，属迭代 3 交互打磨（P2）。
3. **环境限制**：100% 缩放、本机 Chrome/MySQL，跨浏览器与真实页面缩放未测，沿用 §11.8 U4 的处理，不作为本项 FAIL。

### 11.9.2 AC-23 验收口径（后续修复与验证共用）

适用范围：新建对象（含组、连线）的撤销/重做。后续 AC-16 解组撤销的「恢复组」也按同一身份语义执行。以下口径与 §11.8.5-1「不换 id」一致，并把可观察行为补全。

**核心口径**

1. **同一对象身份**：一次重做恢复的对象，其 `board_nodes` 行 `id` 与撤销前完全相同（不是「新行 + 同位置」）。前端恢复后该对象在画布上可见、可选中、可拖动，刷新后仍是同一行。
2. **几何与外观一致**：位置 `x/y`、尺寸 `w/h`、旋转 `rotation`、层级（`zIndex`，含置顶/置底结果）、样式（填充、描边、线宽、透明度等）与撤销前一致；组的成员 `parent_id` 链一致；连线的 `fromNodeId`/`toNodeId` 指向原来两端（若端点对象也被撤销恢复，须指向其原行号，不是新行）。
3. **流程**：撤销 → 重做 → 刷新，三步后行 id、几何、层级、样式不变；另测撤销 → 刷新 → 重做 → 再刷新（刷新退化的回归，不允许刷新后重做换新行）。
4. **入口同路径**：`Ctrl/⌘+Shift+Z`、`Ctrl+Y`（若平台有）、编辑器重做按钮走同一逻辑，三者在同一场景下产生相同的行 id 与结果；撤销快捷键、撤销按钮同样一致。
5. **粒度**：一次用户动作 = 一步撤销。一次拖动、一次 `Ctrl+G`、一次粘贴（组+成员+连线）各为一步；重做只重建该步对象，不连带重放其它步。
6. **撤销不可见**：撤销后对象从画布、选中、命中、框选、Ctrl+A、图层面板中消失；库里若保留行（软删/待恢复），该行不得回到画布。
7. **撤销行不外泄**：处于「已撤销待恢复」状态的行不得出现在页面详情接口（`GET /api/boards/<id>`）、快照、导出（PNG/PDF 的可见内容；若导出走服务端数据则为行数据）、全文搜索/引用索引、协作广播（其他客户端收到的是删除/隐藏事件，不得收到该行的内容或恢复提示以外的残留数据）。刷新其他客户端也不得显示该行。
8. **重做栈语义**：撤销后若发生新的编辑（redo 栈被清空），刷新后已撤销对象不得「复活」；页面被 purge 后不得出现悬挂引用。

**是否接受「数据库无法原地恢复而必须新行」：不接受。**

- 理由一：AC-23 的产品价值是撤销/重做可逆，用户对同一对象的评论、引用、选择、协作光标都以行身份为锚；换行会让这些锚点失效或被当作另一个对象。
- 理由二：「新行 + 同位置」在本轮已被独立判 FAIL 一次（§11.8.1，`387→388`），若产品接受，等于把已登记的阻断降级为不修，与目标中「对照飞书画板补全撤销/重做」不一致。
- 理由三：修复方案已确认「撤销不真删、标记可恢复」可行（`docs/reviews/board-iter2-fix-plan.md` §2），成本在可接受范围，不需要让步口径。

**允许的偏差与不允许的偏差**

| 类别 | 允许 | 不允许 |
| --- | --- | --- |
| 存储实现 | 软删/隐藏标记（`data` 保留键或新增列均可），行仍在但不可见 | 物理删行后重做分配新 id |
| 时间/动画 | 重做后短暂等待落库（请求 200 前对象可显示为乐观态） | 请求 4xx/超时后仍显示「已重做」而不提示 |
| 恢复失败 | 原行被他人 purge 或不可恢复时：**报错并保留已被撤销的状态**，明确告知「无法重做，对象已不存在」 | 静默换新 id 恢复；静默 200；无提示地丢弃该步 |
| 样式容差 | 浮点坐标/尺寸按画布现有精度（与 AC-14 同一舍入口径） | 位置/尺寸/旋转/z 与撤销前有可见差异 |
| 组/连线 | 组与成员、连线全部恢复；端点按原行号 | 只恢复形状，组行缺失或成员 `parent` 悬空 |

**唯一例外（需用户决定，默认不启用）**：若用户在迭代 3 前明确接受「原行已被外部永久删除（purge）时，重做给出不可重做的提示并保持撤销态」，这仍属于上述「恢复失败」处理，不是接受新行。除此之外不接受任何「重做换新行」的方案。

**独立验证清单（后续验收按此逐条取证）**

1. 新建矩形 A → 记行 id / 几何 / z / 样式 → `Ctrl+Z` → A 不可见、详情接口无 A → `Ctrl+Shift+Z` → 行 id 与记录一致、几何/z/样式一致 → 刷新仍一致。
2. `Ctrl+Y` 与 UI 重做按钮重复 1 的流程，结果与快捷键一致。
3. 撤销 → 刷新 → 重做 → 刷新：id 不变。
4. `Ctrl+G` 组+成员 → 撤销 → 重做：组行与成员行 id 不变、parent 链一致。
5. 粘贴组+连线 → 撤销 → 重做：全部行 id 不变、连线端点指向原成员。
6. 撤销后另一客户端刷新/重连：看不到已撤销对象；协作广播无该行内容。
7. 撤销后导出/搜索：不含已撤销行。
8. 撤销 → 新建其它对象（清空 redo）→ 刷新：被撤销对象不复活。
9. 撤销 → 另一位用户 purge 页面或该行 → 重做：有明确失败提示，不换新 id、不静默成功。

### 11.9.3 迭代 2 剩余阻断项清单与完成条件（当前状态）

**当前整体判定：仍为「不可发布」**。§11.8.3 的四项阻断中 AC-32 已通过产品验收，剩 3 项：AC-23、AC-29（修订口径）、AC-16（解组撤销，R3-18）。此外 AC-20、AC-3 光标部分仍未覆盖，仍为发布前提（§11.8.4 不变）。

**产品状态同步（2026-12-10，见 §11.10）**：AC-23 按用户决定收口为**已知缺陷**（未通过），不再作为迭代 2 发布阻断，移出下表阻断项、列入下方已知缺陷清单；AC-16 同样按负责人 2026-12-10 补充决定**不再修**，作为已知缺陷（解组后一次 `Ctrl+Z` 不回建组）。因此当前只剩 AC-29（修订口径，仍在修）为阻断，整体仍不可发布（AC-29 未完成 + AC-20、AC-3 光标未覆盖）。下表第 1、3 行与「改判条件」中把 AC-23/AC-16 列为阻断的表述作废，以本条为准；AC-23 的明细以 §11.10 为准。

| # | 阻断项 | 状态 | 完成条件（须在最终源码重建并重启的 jar 上由独立验收取证） |
| --- | --- | --- | --- |
| 1 | AC-23 重做换 id（R3-3 修订 / R3-6 修订） | **已移出阻断：已知缺陷交付，未通过**（用户 2026-12-10 决定，见 §11.10） | 不再是本轮发布阻断；迭代 3 修复后按 §11.9.2 验证清单 1–9 全部 PASS 才能改判为通过。 |
| 2 | AC-29 修订口径：A+B+连线编组后复制（R3-4） | **仍在修**；口径沿用 §11.8.1 AC-29 修订行与 §11.4 | `Ctrl+G` 时线的 `parent` 并入组；`Ctrl+C/V` 复制后副本组、两个成员、连线齐全（8 行新对象），端点指向副本成员、+24 偏移、刷新保持、一次 `Ctrl+Z` 撤销整步；失败（4xx）不提示「已粘贴」、无残留。 |
| 3 | AC-16 解组撤销不回建组（R3-18） | **已移出阻断：不再修，已知缺陷交付**（负责人 2026-12-10 决定） | 不再是本轮发布阻断；迭代 3 若恢复修复，按「`Ctrl+G` → 拖组 → `Ctrl+Shift+G` 解组 → 一次 `Ctrl+Z` → 组行与成员 `parent` 链恢复 → 刷新保持；撤销失败有提示」重新验收并征得产品同意组行 id 口径。 |
| 4 | AC-20 新建对象刷新保持 | **未覆盖（发布前提）** | 新建 → 记几何 → 刷新 → 位置/尺寸一致（独立日志）。 |
| 5 | AC-3 退出后光标 | **未覆盖（光标部分，发布前提）** | 退出画板后光标回到进入前段落（独立日志）。 |

**已关闭 / 状态更新**：

- **AC-32 / R3-5：通过，关闭**（本节 11.9.1；证据 `artifacts/r4v-ac32/`）。
- R1（连线行框同步）、R2（按下即拖首步对齐）维持 §11.8.2 裁定：不阻断，迭代 3 P2。
- 组锁定语义（含组内成员单独锁定、含锁定成员的组整体拖动）：**迭代 3 P2**，见 11.9.1 保留项 1。

**已知缺陷清单（随迭代 2 交付，均未通过，不得写成 PASS）**

| 编号 | 已知缺陷 | 当前现象与影响 | 状态 / 入口 |
| --- | --- | --- | --- |
| K-1 | AC-23 重做换行 id | 新建→`Ctrl+Z`→`Ctrl+Shift+Z` 后位置尺寸一致，但库行换新（如 14→15），重做走 `insert`；评论/引用/协作光标等以行 id 为锚点的数据可能失效或把同一对象当成两个；库中残留带 `recover_nonce` 的旧行，导出/复制/快照/协作广播是否过滤、协作端 `undoRemove` 行为、原行 purge 后重做 400 提示均待核查 | 用户 2026-12-10 决定收口；明细 §11.10.2–11.10.3，迭代 3 修复入口 §11.10.4，重验口径 §11.9.2 |
| K-2 | AC-16 解组撤销不回建组（R3-18） | `Ctrl+G`→拖组→`Ctrl+Shift+G` 解组后，一次 `Ctrl+Z` 不回建组（两 shape 仍 `parent=null`），刷新仍无组；用户误以为已撤销解组，实际选中/层级仍为解组后状态 | 负责人 2026-12-10 决定不再修，随迭代 2 交付；证据 `artifacts/d1v-final3/logs/reg-final-c.log`、`payloads/ac16-undo.json`、`ac16-reload.json`；迭代 3 修复待排 |

**改判条件**：上表第 2 行 AC-29 修订口径 PASS，且第 4–5 行 AC-20、AC-3 光标补出独立证据后，由产品追加复核结论方可改判可发布。AC-23/AC-16 已作为已知缺陷交付，不参与本轮改判；若用户在发布前推翻「已知缺陷交付」的决定，两者须回到阻断清单并先修复再验收。单项修复完成不等于整条 AC 通过，本轮 AC-32 通过也不代表迭代 2 整体可发布。

### 11.9.4 本轮新增的假设与待用户决定事项

1. **假设（已按修复方案采纳）**：AC-32 允许「点击锁定对象即选中但不出现手柄、不移动」，属于解锁入口的前提；用户如需改为「点击不选中、仅用图层面板解锁」，须在迭代 3 前提出，属于交互变更，不影响本轮 AC-32 结论。
2. **待用户决定（不阻塞迭代 2 修复）**：是否在迭代 3 提供「组内单个成员锁定」入口（方案 O-1）。默认：本轮不提供；若提供，须同时定义组整体拖动时锁定成员的处理（建议锁定成员不动）。
3. **待用户决定（若发生）**：AC-23 若遇到原行被 purge 无法恢复，是否接受「提示不可重做、保持撤销态」。默认：接受该失败提示；不接受换新行恢复。
4. 本节不撤销 §9 及 §11.8.5 的用户决定事项；与本节冲突处（如 §11.8.5-4「点击即选中需另行裁定」）以本节为准。
5. **负责人决定（2026-12-10）**：AC-16 解组撤销不再修，按已知缺陷（K-2，见 11.9.3）随迭代 2 交付，未通过；其完成条件仅保留为迭代 3 修复后的重新验收入口。

## 11.10 AC-23 收口 · 用户决定登记为已知缺陷（2026-12-10）

> 判定人：张小龙（产品）。本节追加在 §11.9 之后，**不改动 §11.9 及更早内容**；§11.9.2 仍为 AC-23 的验收口径（重做与撤销前同 `board_nodes` 行 `id`），本条只登记本轮交付方式，不改变该口径，也不把 AC-23 记为通过。本节只做文档登记，未写代码、未重跑用例。
> 依据：用户 2026-12-10 答复；执行者交接 `artifacts/r4-ac23/README.md`；浏览器日志 `artifacts/r4-ac23/logs/ac23-s1.log`（S1 单跑，真 Ctrl 键）与 `artifacts/r4-ac23/logs/ac23.log`（整轮 S1–S6）。

### 11.10.1 用户决定（原文与日期）

- **日期**：2026-12-10。
- **原文**：「本轮先收口，AC-23 留作已知缺陷交付并在 PRD 里注明」。
- **产品口径**：AC-23（撤销新建后重做换行 id）**不再是迭代 2 的发布阻断**，作为**已知缺陷**随迭代 2 交付，并在本 PRD §11.10 公开登记。该缺陷**未通过** AC-23；§11.9.2 的验收口径、§5 AC-23 原文与 §11.8.1 FAIL 行均保留，不因本条改判 PASS。
- **对「迭代 2 是否可发布」的含义**：AC-23 不再单独使迭代 2 不可发布。迭代 2 能否发布仍取决于 §11.9.3 表中其余项的完成条件（AC-29 修订口径、AC-16 解组撤销、AC-20、AC-3 光标部分），这些项由各自子任务的结果另行追加到本 PRD；在它们补齐并给出结论之前，不看成本轮可发布。

### 11.10.2 已知缺陷描述（当前可观察行为）

**现象：新建对象撤销后再重做，对象位置与尺寸一致，但库行换新、身份改变；重做请求走 `insert` 而不是 `tryRestore`。**

| 观察点 | 当前行为 | 证据 |
| --- | --- | --- |
| 新建 → `Ctrl+Z` | 对象从画布消失；库行保留（行 14 带 `recover_nonce`），`GET /api/boards/<id>` 不返回该行 | `logs/ac23-s1.log:3` |
| 再 `Ctrl+Shift+Z`（重做） | 画布只出现 1 个对象；行 id 由 14 变为 15 | `logs/ac23-s1.log:4-6` |
| 重做位置与尺寸 | `x/y/w/h/z` 为 `315,302,170,96,1`，与新建时一致 | `logs/ac23-s1.log:7` |
| 重做 wire | undo 为 `insert` → `undoRemove`；redo 为 `insert`（不是 `undoRemove` → `tryRestore`） | `logs/ac23-s1.log:8` |
| 刷新后 | 画布上是新行 15，选中正常 | `logs/ac23-s1.log:10-11` |
| 其他入口 | UI 重做按钮换 id；`Ctrl+Y` 换 id；三轮撤销/重做每轮换 id（redo 依次为 20、21、21/22） | `logs/ac23.log:15`、`:17`、`:19` |
| 拖动后再撤销新建→重做 | 仍换 id（25→26） | `logs/ac23.log:30` |
| 未受影响的部分 | 拖动本身的撤销/重做保持同一行 25；撤销后新编辑清空 redo、旧对象不复活、刷新不复活；页面无报错 | `logs/ac23.log:26-28`、`:21-23`；`logs/ac23-s1.log:12` |

**对用户的影响**：重做后同一对象在库中的身份变化。若评论、引用、协作光标、选中/导出等以行 id 为锚点，重做后这些锚点指向已撤销的旧行或失配，表现为找不到对象、锚点失效，或同一对象被当成两个。对象几何不变，因此对纯绘制操作无可见差异；对有引用/协作的场景是可感知的错误。

**定性：已知缺陷，不是已通过。** 交接说明结论为 FAIL（`artifacts/r4-ac23/README.md` 开头「结论：FAIL」）；本轮修复已把撤销改为保留行（带 nonce），但重做未复用该行。

### 11.10.3 风险清单（现状与待核查；均未定性为通过）

1. **库中残留 `recover_nonce` 旧行**：重做插入新行后，被撤销的旧行仍带 nonce 留在 `board_nodes`，可能累积。后端 `nodes()` 过滤 `recover_nonce IS NULL`，`GET /api/boards/<id>` 不返回这些行（`logs/ac23-s1.log:3` 可见行 14 带 nonce 而页面不显示）。
2. **导出 / 复制 / 快照 / 协作广播是否过滤这些行**：**尚未全面核查**。执行者只确认「若绕过 `BoardService.nodes()` 会看到这些行」（`artifacts/r4-ac23/README.md` (c) 第 1 条）。现状：服务端导出/快照/复制/协作数据链路是否统一经 `nodes()` 过滤、前端复制是否只取可见对象，均无逐项证据；存在导出、复制或快照中出现已撤销对象的可能，待核查。
3. **协作端收到 `undoRemove` 后的行为**：**未独立验证**。其他客户端收到 `undoRemove` 广播后的本地重放、刷新与 id 一致性没有第二客户端取证；可能短暂看到对象消失、或重做后两端 id 不一致（交接说明 (c)）。
4. **原行被 purge 后重做 400**：**未浏览器取证**。后端 `tryRestore` 对 nonce 失配/行不存在返回 400「撤销的对象已被其他修改覆盖，无法重做」（交接说明 (a)）；当前前端重做走 `insert`，实际页面在该路径上不会触发 `tryRestore` 400，该失败提示的呈现未在浏览器中验证。原行被 purge 后应「提示不可重做、保持撤销态、不换新行」，此要求（§11.9.2「唯一例外」默认启用）在本轮无证据，不能视为已满足。

以上风险作为已知缺陷的组成部分随本轮交付；不因此把 AC-23 或相关导出/协作路径记为通过。

### 11.10.4 迭代 3 修复入口与重新验收入口

**修复入口（具体位置）**：

1. `web/src/stores/board.ts` 的 `redoStep()`（约 L2309–L2344）：重做时须把 `entry.inverse` 中 `undoRemove` 携带的 `prior.rows`/`prior.nonce` 作为 `tryRestore{nodeId, nonce, node}` 重放；当前 `keptRedo` 意图在 `historyOf`/`toRaw`/代理间丢失，导致回退成普通 `insert`（交接说明 (b) 第 1 条，日志 `ac23-s1.log:8`）。
2. `web/src/stores/board.ts` 的 `undoRemove` → `tryRestore` 语义：撤销（`undoRemove`）生成 nonce 并保留行，重做（`tryRestore`）校验 `board_id/id/nonce` 后清 nonce 恢复同一行；失败返回 400 且前端提示、保持撤销态，不回退到新行插入。后端实现见 `BoardCollabService.java` 的 `undoRemove`/`tryRestore` 与 `BoardService.java` 的 `undoRemove`/`revive`。
3. **先补单测再上浏览器**：在 `web/src/board/boardOps.test.ts` / `boardHistory.test.ts` 补 mock wire 应答用例，断言「撤销 → 重做同一 row id、wire 为 `undoRemove` → `tryRestore`、不再出现 `insert`」（当前两个测试文件无 AC-23 同 id 断言，交接说明 (b) 第 2 条）；单测通过后再按下面的浏览器入口取证。

**重新验收入口**：沿用 §11.9.2「独立验证清单」1–9 条，核心 1–3 条为：

- 新建矩形 → 记 id/几何/z/样式 → `Ctrl+Z` → `Ctrl+Shift+Z` → 行 id 不变、几何/z/样式一致 → 刷新仍一致（对应 `scripts/ac23.mjs` 的 S1）；
- UI 重做按钮与 `Ctrl+Y` 重复同一流程，结果与快捷键一致（对应 S2）；
- 撤销 → 刷新 → 重做 → 刷新，id 不变（对应 S3/刷新断言）；另覆盖 §11.9.2 第 4–9 条（组/连线、协作、导出/搜索、redo 清空、purge 后 400）。

验收环境为最终源码重建并重启的 jar，由独立验收（非本轮执行者自测）执行并记录日志与 payload。通过后才能把 AC-23 从已知缺陷改为通过。

### 11.10.5 AC-23 在本轮最终状态表的位置

| 位置 | 当前状态 | 说明 |
| --- | --- | --- |
| **迭代 2 阻断清单（§11.9.3 表 1）** | **已移出**：由用户于 2026-12-10 决定不再作为本轮发布阻断 | 不因为「修好」而移出，而是「登记为已知缺陷后交付」 |
| **已知缺陷清单（本节 §11.10.2–11.10.3）** | **列入** | 条目：AC-23 重做换行 id（撤销保留行 `recover_nonce`、重做走 `insert`）；关联 R3-3 修订 / R3-6 修订 |
| 本轮 AC 状态 | **FAIL（已知缺陷，未通过）** | 不得在交付说明或状态页写成 PASS / 已通过 |
| 迭代 3 修复跟踪 | **待修**，入口见 §11.10.4 | 重新验收标准沿用 §11.9.2 |

§11.9.3 表中 AC-23 行作为 2026-12-10 早先状态保留为历史；自本节起以本表为准。AC-29、AC-16 的结论不在本节处理，仍以各自子任务的结果与 PRD 后续追加为准。

## 11.11 迭代 2 收尾 · AC-20 通过、AC-3 退出后光标 PASS（有保留，原 FAIL 判定已更正）与已知缺陷清单

> 判定人：张小龙（产品）。本节追加在 §11.10 之后，**不改动 §11.8–§11.10 及更早内容**；只登记本轮实测结论与勘误，不写代码、不重跑用例。证据由独立验收写入 `artifacts/lead-ac/`，路径均相对工作目录 `/Users/zhangwenzheng/.janus/work/runs/rmxd1i2h1`。本节不涉及 AC-14 手柄缩放（D1）的结论，该项仍以对应子任务的结果为准。

### 11.11.1 AC-20 验收结论：**通过**

- **AC-20 原文**（§5.1，F-14）：「在画板上新建一个图形后不做其它操作，刷新页面，该图形仍在画板上，位置与尺寸不变。」核对口径：刷新后图形存在且位置一致。
- **本轮操作**：进入画板编辑界面，用工具新建矩形与便签（共两行）→ 关闭画板 → 刷新页面 → 读取两对象的 x/y/width/height 与新建时逐一比对。
- **实测结果**：
  - 新建后：`[[1,"shape","rect",265,302,170,96],[2,"sticky","note",665,325,170,150]]`（`ac20-new` PASS，两行均生成）；
  - 刷新后：`[[1,"rect",265,302,170,96],[2,"note",665,325,170,150]]`，与新建时完全一致（`ac20-reload` PASS：both objects keep x/y/width/height exactly）。
- **证据文件**：`artifacts/lead-ac/logs/ac20-ac3.log`（`CHECK ac20-new`、`CHECK ac20-reload` 两行）；快照 `artifacts/lead-ac/payloads/ac20-before.json`、`artifacts/lead-ac/payloads/ac20-after.json`；汇总 `artifacts/lead-ac/payloads/ac20-ac3-checks.json`。
- **判定**：AC-20 **PASS**。范围说明：本次实测覆盖「矩形 + 便签」两种对象的新建→刷新几何保持，与 AC-20 原文场景一致；不由此推断本次未操作的其它路径（如分组对象、连线）也通过。
- **对 §11.9.3 第 4 行的影响**：AC-20 由「未覆盖（发布前提）」变为「通过」，不再列为发布前提（§11.8.4、§11.9.3 的历史状态保留，改判条件见 §11.11.4）。

### 11.11.2 AC-3 验收结论：**PASS（有保留，原 FAIL 判定已更正）**

- **AC-3 原文**（§5.1，F-2）：「双击正文中的画板块进入全屏编辑界面，界面可见左侧工具栏与画布；按 `Esc` 关闭后回到正文页面，光标仍在进入前的那个段落。」核对口径：「全屏界面元素可见；退出后正文视图恢复且光标位置不变」。
- **原判定及其错误来源**：本节 2026-12-10 早先版本把 AC-3 记为 FAIL（已知缺陷 K-3「退出后光标回段首」），该判定**作废**。错误来源是验收脚本自身的比对缺陷，不是产品行为：
  - `artifacts/lead-ac/scripts/ac20-ac3-final.mjs` 的 `caretIn()` 返回 `{ ok: p != null && off === arg.off, off, want: arg.off }`；第 67 行以 `after.ok` 作判定，而期望值 `arg.off` 在两次调用中都未传入，实际为 `undefined`，故 `off === arg.off` 恒为 `false`。脚本把空期望与实测值比较，日志因此出现 `"ok":false` 同时 `"off":2`、`"want":2`（`want` 只回显同一参数），并非“实测 0、期望 2”。
  - 原 FAIL 描述中的「退出后 offset 0」在证据中不存在：payload `ac3-caret.json` 记录的退出后偏移是 `off: 2`。该描述是对脚本 `ok:false` 的误读，予以撤回。
- **实际证据与结论**：
  1. 进入前：在画板块之后的正文段落中用真实单击放置光标，段落文本 `CURSOR-AFTER-mxh6y0lj`，`off: 2`，`inBoardBlock:false`、`editor:false`（`ac20-3-pre` PASS；`payloads/ac20-ac3-checks.json`）。
  2. 双击画板块进入全屏：编辑器出现且工具栏按钮数超过 5（`ac20-3-open` PASS）。
  3. 一次 `Esc` 退出：回到正文（`ac20-3-close` PASS）。
  4. 退出后：同一段落 `pText: "CURSOR-AFTER-mxh6y0lj"`、`inBoardBlock:false`、`activeElement` 为正文编辑器（`DIV.tiptap ProseMirror doc-body`）、`off: 2`，与进入前一致（`artifacts/lead-ac/logs/ac20-ac3.log` 第 12 行 `ac20-3-caret` 的 detail；`artifacts/lead-ac/payloads/ac3-caret.json`）。
  - 该行日志的 `CHECK ... FAIL` 标签来自上述脚本自比缺陷；按日志/payload 记录的实测字段（进入前 `off:2`、退出后 `off:2`、同段落、非画板块、正文编辑器聚焦）逐项比对，光标回到了同一段落同一偏移。
- **判定**：AC-3 本轮 **PASS（有保留）**。AC-3 不再是已知缺陷，K-3 撤销。
- **保留条款**（均不改变本轮结论，但限制可外推范围）：
  1. 光标位置只测了段落中部一个位置（offset 2），且该落点由进入前的真实单击产生（非空格键导航）；
  2. 只测了两段之间（画板块之后段落）的场景；
  3. 未测段首、段末、多段文本，也未测画板块之前段落的退出恢复；这些场景的通过与否本轮无证据；
  4. 验收脚本判定函数修正前，其结果不可再直接用于 AC-3 判定（见下条）。
- **验收入口修正建议**：`caretIn()` 不应期望调用方在每次调用时重复传入期望值。应改为返回实测值（`pText`、`off`、`inBoardBlock`、`activeElement`、`editor`），由验收脚本在进入前调用一次取得进入前快照，把它作为期望，与退出后再次调用的实测值逐字段比对，并以「同段落 + 同 `off` + `inBoardBlock:false` + 正文编辑器聚焦」得出 PASS/FAIL。修正后重跑，并将保留条款中的场景（段首、段末、多段、画板块前段落）纳入同一脚本。

### 11.11.3 已知缺陷清单汇总（随迭代 2 交付项，均未通过）

| 编号 | 对应 AC | 现象 | 状态 | 证据 | 是否阻断本轮发布 |
| --- | --- | --- | --- | --- | --- |
| K-1 | AC-23 新建→`Ctrl+Z`→`Ctrl+Shift+Z` | 重做后位置尺寸一致，但库行换新（如 14→15）、重做走 `insert`；评论/引用/协作光标等以行 id 为锚点的数据可能失效 | 已知缺陷，未通过（FAIL）；用户 2026-12-10 决定「本轮先收口，AC-23 留作已知缺陷交付并在 PRD 里注明」 | `artifacts/r4-ac23/README.md`、`artifacts/r4-ac23/logs/ac23-s1.log`、`artifacts/r4-ac23/logs/ac23.log`；明细 §11.10.2–11.10.4 | **否**（用户已决定不阻断） |
| K-2 | AC-16 分组→解组 | `Ctrl+G`→拖组→`Ctrl+Shift+G` 解组后，一次 `Ctrl+Z` 不回建组（两 shape 仍 `parent=null`），刷新仍无组；用户误以为已撤销解组 | 已知缺陷，未通过（FAIL）；负责人 2026-12-10 决定不再修、登记交付；迭代 3 修复待排 | `artifacts/d1v-final3/logs/reg-final-c.log`、`artifacts/d1v-final3/payloads/ac16-undo.json`、`artifacts/d1v-final3/payloads/ac16-reload.json`；§11.9.3 K-2 行 | **否**（负责人已决定不再修、登记交付） |
| K-3 | AC-3 退出画板后光标位置 | 原登记「光标回段首」不成立：证据显示退出后与进入前均为 offset 2、同段落 | **已排除（误判）**，成因是验收脚本自比；AC-3 判 PASS（有保留），见 §11.11.2 与 §11.11.5 | `artifacts/lead-ac/logs/ac20-ac3.log`、`artifacts/lead-ac/payloads/ac3-caret.json` | **否**（AC-3 已判 PASS，不存在依赖本条的交付决定） |

**说明**：K-3 不再作为已知缺陷随迭代 2 交付，也无需迭代 3 修复；原 §11.11.2 中的「现象 / 复现 / 影响 / 修复入口」内容随本次勘误删除。验收脚本的比对缺陷是验收入口问题，登记在 §11.11.2「验收入口修正建议」中，不属于产品缺陷清单。

### 11.11.4 与既有节的关系（冲突时以本节为准）

- §11.8、§11.9、§11.10 的结论**保留为历史**（包括 §11.8.1、§11.8.4、§11.9.3 中把 AC-20、AC-3 光标列为「未覆盖」），本节只补充，不改写前文。
- **AC-20**：§11.8.1、§11.8.4、§11.9.3 第 4 行为「未覆盖」，与 §11.11.1「PASS」冲突，以本节为准；依据 `artifacts/lead-ac/logs/ac20-ac3.log` 的 `ac20-reload` PASS。
- **AC-3**：§11.8.1「未覆盖（光标部分）」、§11.8.4 / §11.9.3 第 5 行「未覆盖」为历史记录，与 §11.11.2「PASS（有保留）」冲突，以本节为准；依据 §11.11.2 列出的进入前/退出后实测字段。**勘误指向**：§11.8 及 §11.9 中凡记 AC-3 为「未覆盖（光标部分）/发布前提」的表述，均以 §11.11.2 的 PASS（有保留）与本勘误（§11.11.5）为准；本节不改前文文字。§11.1、§11.6 对 AC-3 的「维持（Escape 分层）」只覆盖关闭行为，不覆盖光标位置。
- **已知缺陷**：§11.9.3 与 §11.10 中的 K-1、K-2 措辞与状态不变；§11.11.3 汇总表只列 K-1、K-2 两条在册缺陷，K-3 已排除（误判）。
- **§11.9.3「改判条件」**：原文「第 4–5 行 AC-20、AC-3 光标补出独立证据后……方可改判可发布」——本轮两项均已补出独立证据且均通过（AC-20 PASS、AC-3 PASS（有保留），见 §11.11.1、§11.11.2），两项均不再是发布前提。是否整体改判「可发布」仍取决于其余条件（§11.9.3 第 2 行 AC-29 修订口径 PASS，以及 D1 等其它子任务的结论），本节不代为判定。
- 本节不处理 AC-23、AC-16 的状态变更，二者以 §11.10 与 §11.9.3 K-2 行及负责人决定为准；不涉及 AC-14（D1 手柄缩放）的任何通过结论。

### 11.11.5 勘误记录（2026-12-10）

| 项 | 内容 |
| --- | --- |
| 原记录 | 本节（§11.11）早先版本把 AC-3 记为 **FAIL**，登记为已知缺陷 **K-3**「退出画板后光标回段首（进入前 offset 2 → 退出后 offset 0）」，并给出复现步骤、用户影响与迭代 3 修复入口 |
| 更正结论 | AC-3 按本轮证据判为 **PASS（有保留）**；K-3 排除，不随迭代 2 交付，无需迭代 3 修复 |
| 原因 | 验收脚本 `artifacts/lead-ac/scripts/ac20-ac3-final.mjs` 的 `caretIn()` 判定 `off === arg.off` 而期望参数未传入，比对的是空期望而非进入前偏移，属脚本自比缺陷；证据中退出后 `off` 实际为 2（非 0），原「回段首」描述不成立 |
| 复核 | 负责人 2026-12-10 复核证据后指示更正；复核对象为 `artifacts/lead-ac/logs/ac20-ac3.log` 与 `artifacts/lead-ac/payloads/ac3-caret.json` |
| 修改点 | 1）§11.11 标题与导语：删除 K-3 缺陷表述；2）§11.11.2 标题改为「AC-3 验收结论：PASS（有保留，原 FAIL 判定已更正）」，删除 K-3 现象/复现/影响/修复入口，改写原判定及错误来源、实际证据与结论、保留条款、验收入口修正建议；3）§11.11.3 已知缺陷表只保留 K-1、K-2，K-3 行改为「已排除（误判）」；4）§11.11.4 冲突关系与改判条件中 AC-3 改为已通过，并加勘误指向句；5）新增本小节 |
| 未改动 | §0–§11.10 全部内容（含 §11.8、§11.9 中 AC-3「未覆盖（光标部分）」的历史记录）保留原样；§11.11.1 AC-20 结论不变；未改代码、未重跑用例 |

## 11.12 迭代 2 收尾最后一轮 · 本轮修复结论、AC-16/AC-14 口径裁定与发布条件

> 判定人：张小龙（产品）。日期：2026-12-11。本节追加在 §11.11 之后，**只追加，不改动 §0–§11.11**；前文冲突时以本节为准（§11.9.3 P0 表、§11.9.2 第 3 条、§11.10、§11.11.3 中的 K-1/K-2 行保留为历史，本节不改表，只在 §11.12.4 登记当前状态与修订）。本节只写文档，不写代码、不重跑用例。依据（路径相对工作目录 `/Users/zhangwenzheng/.janus/work/runs/rmxd1i2h1`）：
> - 负责人 2026-12-11 补充口径：AC-16 已接受、重做按栈顶步逐次重放核对；AC-23 改为发布前必须修好并通过独立验证，整页刷新后重做不支持是正确产品行为；AC-29 由 `ac29-group-line` 第 3 轮复测，残余三项仍失败、本轮不再派修（见 §11.12.7）。
> - `artifacts/n7-ac16-undo/README.md`、`logs/browser-r39.log`、`payloads/undo.json`、`undo-raw.json`、`redo.json`、`redo-1-0.json`、`undo-1.json`、`undo-after-redo.json`、`undo-again.json`、`reload.json`、`group-frame-after-undo.json`、`members-after-undo.json`、`dragged-after-undo.json`。
> - `artifacts/n6-ac23-redo/README.md`、`logs/browser-r2.log`、`payloads/checks.json`、`s1-*.json`、`s2-*.json`、`s3-*.json`、`s3b-props.json`、`s4-*.json`、`x1-*.json`、`x2-refused.json`。
> - `artifacts/ac29-group-line/README.md` 及其 `logs/`、`payloads/`；`artifacts/d1f-resize/README.md`、`logs/verify-final2.log`、`payload/final2-*.json`。
>
> 本轮未取得独立验收（`v-r4`）、`n8-ac23-canvas`、`ac29-group-line` 第 3 轮的单独结论。

### 11.12.1 本轮已修 / 待定项

| AC | 本轮结果 | 证据 | 残余 |
| --- | --- | --- | --- |
| AC-14（F-8）缩放手柄 | **PASS**（f-d1b 修复，真实浏览器） | `artifacts/d1f-resize/README.md`、`logs/verify-final2.log`、`payload/final2-*.json`（27/27）；`logs/verify-final.log` 为同源码重开栈前 26/26 | 无功能 FAIL；口径按 §11.12.3 修订（原文「拉右下角只增宽」与实际两轴缩放不一致） |
| AC-16（F-10）分组 / 整组拖动 / 解组 / 解组撤销 | **PASS（有保留）**，已由负责人接受 | `artifacts/n7-ac16-undo/README.md`、`logs/browser-r39.log`、`payloads/group.json`、`ungroup.json`、`undo.json`、`undo-raw.json`、`group-frame-after-undo.json`、`members-after-undo.json`、`dragged-after-undo.json`、`reload.json`；撤销链 `payloads/redo*.json`、`undo-1.json`、`undo-after-redo.json` | ① 严格顺序 R-a 第 3 轮由执行者自测 PASS（`payloads/no-drag-checks.json` 13/13、`no-drag-undo.json`、`no-drag-redo.json`、`logs/browser-no-drag-final.log`），仍待 `v-r4` 独立复验（见 §11.12.7）；② R5-N5：Esc 关闭后同一页面重开画板，历史为空、撤销/重做置灰（`payloads/undo-again.json` `undo=0, redo=0`），已知缺陷；③ 连线为组成员、组内锁定成员、只读 403 解组撤销未测；④ 第 2 轮主场景（`logs/browser-r39.log`）判定 24/30，FAIL 项均为「一次重做直达解组态」的旧期望与 R5-N5，按 §11.12.2 新口径重判：R-b 解组态在两次重做后到达，PASS；R5-N5 不属 AC-16 原文场景、不计 PASS |
| AC-23（F-16）撤销新建 → 重做 | **部分**：重做已走 `tryRestore` 同一行；按修订后发布要求，**发布前必须修好并通过独立验证**，不得交付 | `artifacts/n6-ac23-redo/README.md`、`logs/browser-r2.log`、`payloads/checks.json`（60 条：50 PASS / 10 FAIL）、`s1-*.json`、`s2-*.json`、`s3-undo.json`、`s3-redo.json`、`x2-refused.json` | S1（新建→撤销→重做→刷新同一行）、S2（`Ctrl+Y` 与 UI 重做按钮）、X2（tryRestore 400 失败提示、不换行）PASS；**S3**（撤销→整页刷新→重做）UI 置灰、无请求、无假成功，按 §11.12.4 判 PASS；**S3b/S4/X1**（Esc 同页重开后再做撤销/重做、复制/导出后重做）wire/库/GET 正确但画布不重显，由 `n8-ac23-canvas` 处理中，**无独立结论** |
| AC-29（F-22）修订口径：连线编组复制 | **部分（修订口径本轮不成立）**：`ac29-group-line` 第 3 轮复测，残余三项仍 FAIL，负责人收回、本轮不再修，作为已知缺陷（R5-N7 及 R3-4 重开），迭代 3 首轮必修 | `artifacts/ac29-group-line/README.md`（“第三轮（2026-12-11，最终）”节）、`logs/verify-main-r3-final2.log`（27 PASS / 3 FAIL）、`verify-undo-r3-final2.log`（5/6）、`payloads/main-drawn.json`、`main-group-wire.json`、`main-paste-wire.json`、`main-rows-after-paste.json`、`main-reload.json`、`main-drag-wire.json`、`main-undo-wire.json`、`undo-undo-1-wire.json`、`undo-undo-2-wire.json`、`undo-rows-after-undo-2.json` | PASS（第 3 轮复测仍成立）：A+B+真画线 Ctrl+G 入组；Ctrl+V 一次 7 op 生成副本组+两成员+线，端点指向副本、`parent`=副本组、+24、重开保持；一次 Ctrl+Z 撤销全部副本；失败粘贴不报「已粘贴」；拖动不再带走原组。FAIL（第 3 轮仍失败）：① 整组拖动副本线不跟随（`main-drag-wire.json` 无连线 updateData，库端点 484/374→724/374 未变）；② 拖动后 Ctrl+Z 不发请求（`main-undo-wire.json` 为空，R5-N7 选区残留）；③ Ctrl+G 撤销只删组行不解组（`undo-undo-2-wire.json` 仅 `remove+undoRemove` 组行，`undo-rows-after-undo-2.json` 为 `[]`）。原任务单 `ac29-drag-undo` 子任务不存在；本轮尝试修法（`stores/board.ts`、`boardInteraction.ts` 相关）已撤回。详见 §11.12.7 |
| AC-29 附属口径：Ctrl+G 不拉入线另一端对象 | **接受为产品行为**（见 §11.12.3） | `artifacts/ac29-group-line/logs/verify-end.log`、`payloads/end-selection.json` | 不修；按新口径写入 AC-29（**检查项待更新**） |
| AC-20 / AC-3 | PASS（§11.11） | `artifacts/lead-ac/logs/ac20-ac3.log`、`payloads/ac20-ac3-checks.json`、`ac3-caret.json` | 非发布前提，本轮不重验 |
| K-1 / K-2 登记 | 见 §11.12.4：K-1 改为发布前必修、不回已知缺陷交付；K-2 已由 n7 修复 | 同上 | 不得把未完成项写成 PASS |

### 11.12.2 AC-16 结论与重做口径裁定

**AC-16 解组后一次 Ctrl+Z**（证据 `payloads/undo.json`、`undo-raw.json`、`logs/browser-r39.log`）：

- 一次 `Ctrl+Z` 发出恰好一个 200 批次：`insert(group)`（新组行，`clientNodeId` 负临时 id）+ `group{parentId:-clientId, memberIds:[163,164]}` 同批。
- 库与 GET：成员行 163/164 不变，`parent=166`；新组行 166（`parent=null`）；无悬挂 `parent`。解组前组行为 149，**组行 id 未复用，也不要求复用**（后端 ungroup 物理删组行，`BoardService.removeGroupRow` 为 DELETE，无墓碑）。
- 画布（BoardStage props）与库一致：`group-frame-after-undo.json` 一个 8 手柄框包住两成员；`members-after-undo.json` 点成员选中组、框选两成员仍是一个框；`dragged-after-undo.json` 整组拖动两成员一起移动且仍是同一组。
- 整页刷新：组行与父链保持、画布画出三者（`payloads/reload.json`）。
- 负责人已接受的撤销链（`logs/browser-r39.log`，payload `redo.json`、`redo-1-0.json`、`undo-1.json`、`undo-after-redo.json`）：撤销后回建新组 → 组可整体拖动 → 再撤销 → 回解组态 → 再撤销 → 又回组，逐步一致。
- **不达**：Esc 关闭后同一页面重开（不整页刷新），store 历史为空（`payloads/undo-again.json` `beforeUndo` 为 `undo=0, redo=0`），按键不发请求——登记为已知缺陷 **R5-N5（同页重开历史丢失）**，候选位置 `loadBoard` 的 `pageHistories` 键与同页重开文档不一致（未最终定位）。不属 AC-16 原文场景，但用户会遇到「刚撤销完关了又进来，撤销不可用」；随迭代 2 交付时须在交付说明写明（处置待用户决定，见 §11.12.6 U-1）。

**AC-16 口径（自本节起）**：

1. 解组后一次 Ctrl+Z 必须回建一个组，两成员行不变且 `parent` 指向新组行；同批 `insert(group)+group`；无悬挂 parent。
2. **组行 id 不变不作为 AC-16 验收口径**：撤销回建新行是正确做法；原「组行 id 不变」期望作废（§11.9.3 第 3 行「征得产品同意组行 id 口径」的要求在此满足）。
3. 撤销后成员不可单独选中、整组可拖、刷新后分组保持。

**重做口径裁定（问题 1）：一次 `Ctrl+Shift+Z` 重放重做栈顶一步是正确产品语义；不要求“一步直达解组态”，不另做专门实现，不需要用户拍板。**（负责人 2026-12-11 裁定，产品确认并据此定验收。）

- 理由：撤销/重做按用户动作一步一档（§5.1 前置口径、Q4 已选对象级）。解组后 Ctrl+Z 回建组，若用户又拖了组并撤销，重做栈顶就是那次拖动；先重放拖动是标准栈行为，跳过它会与两次撤销的逆顺序不一致。
- 对验收方式的影响：AC-16 重做分支**按栈顶步逐次重放核对**，不再写“一次 Ctrl+Shift+Z 直接回解组态”：
  - 场景 R-a（严格顺序，不拖动）：新板两 shape → Ctrl+G → Ctrl+Shift+G → 一次 Ctrl+Z（单批 `insert(group)+group`，回建新组 180）→ 一次 Ctrl+Shift+Z（wire `ungroup`，行 177/178 `parent=null`、组行不存在、画布只剩两个成员）→ 再 Ctrl+Z（单批 `insert,group`，回建新组 181，成员行 177/178 不变）。第 3 轮执行者自测 **PASS 13/13**（`payloads/no-drag-checks.json`、`no-drag-group.json`、`no-drag-ungroup.json`、`no-drag-undo.json`、`no-drag-redo.json`、`no-drag-undo-again.json`、`logs/browser-no-drag-final.log`），**仍待 `v-r4` 独立复验**，不计已独立通过。
  - 场景 R-b（中间有拖动并撤销）：解组 → Ctrl+Z（回建组）→ 拖动组 → Ctrl+Z（撤销拖动）→ 一次 Ctrl+Shift+Z 预期重放那次拖动（组仍在，成员位移恢复为拖动前值）→ 再一次 Ctrl+Shift+Z 预期进入解组态（两成员独立）。两次重做的结果不得合并成一次。n7 已按此序列跑通（`logs/browser-r39.log`、`payloads/redo.json`、`redo-1-0.json`、`undo-1.json`、`undo-after-redo.json`）。
  - 场景 R-c：组行 id 不参与判定。
- 本轮证据状态：R-b PASS（n7，`logs/browser-r39.log`、`payloads/redo.json`、`redo-1-0.json`、`undo-1.json`、`undo-after-redo.json`）；R-a 执行者自测 PASS（第 3 轮 13/13，`payloads/no-drag-checks.json`），仍待 `v-r4` 独立复验。n7 原主场景脚本 `logs/browser-r40.log` 仍 24/30 一项是在记录“回建组后再拖又撤销”的拖动分支，属 R-b，不影响 R-a。
- **R-a 暴露并已修的缺陷（执行者自测口径）**：`predict` 的 `ungroup` **前向（重做）**分支只把成员 `parentId` 置空，没有从 `doc.nodes` 删除组对象——库/GET 已删组行，但画布重做后仍画出组（修复前 `payloads/no-drag-redo-doc.json` 记录文档 `nodes` 仍有 `g5-… → serverId 175`，首轮 `logs/browser-no-drag.log` 该项 FAIL）。修法：`!back` 时按 `op.localId`/`serverId`/`payload.groupId` 删除组对象（`web/src/stores/board.ts` `predict`，约 2911 行）；补了单测“the canvas drops the group row after the redo”（修复前 `logs/unit-redo-canvas-before-fix.log` 失败）。默认单测、typecheck、build 以最新一轮 `logs/unit-default-final.log`、`logs/typecheck-final.log`、`logs/build-final.log` 为准，均 rc=0。均为执行者自测，独立结论以 `v-r4` 为准。

### 11.12.3 其余产品裁定

**问题 2 · AC-14 手柄轴数：修订 AC-14 措辞，不要求实现回到原文。**（口径自本节起；§5.1 AC-14 原文不改，作为历史。下一版 PRD 按此处措辞更新 AC-14。）

- 新口径：**角柄两轴跟随指针，边柄单轴。** 拖 se 手柄：宽高同时增大，x/y 不变；拖 nw：宽高同时缩小且 x/y 移动（左上角跟随指针）；拖 e：只改宽，高与 y 不变。Shift + 角柄：宽高按原宽高比等比变化。本体拖动只改 x/y；锁定对象无手柄、拖不动。
- 依据：`artifacts/d1f-resize/README.md` 场景表——se +80/+40 → 250×136（原 170×96）、x/y 215/252 不变；nw → 175,212,210×136；e +80/+40 → 250×96；Shift+se 250×141.176 比例保持；本体拖动 275,282 尺寸不变；锁定 0 手柄无 transform。27/27 PASS（`logs/verify-final2.log`）。
- 理由：8 向手柄是画板通用交互，角柄只改宽与用户对“从角上拉伸”的预期冲突，也与角柄走宽高两条腿的缩放几何不一致；边柄保留单轴行为作为明确场景。§5.1 原文“右下角手柄只增宽”确认是措辞遗漏。
- 对验收方式的影响：AC-14 检查项由「右下角只增宽」改为「se 两轴、nw 两轴且左上角跟随、e 只改宽、Shift 等比、本体只平移、锁定无手柄、刷新保持」。

**问题 3 · 只选 A + 线（另一端在 B）Ctrl+G：接受为合理行为。** 口径自本节起：**Ctrl+G 只编组选中项；连线只有在两端对象都与连线一起被选中时才纳入组；线另一端未选中的对象不隐式入组。**

- 理由：隐式拉入 B 会扩大用户未选择的编组范围，整组拖动会移动用户没选的对象；用户要 A+B+线成组，可框选或 Ctrl+A 后 Ctrl+G（本轮实测 PASS）。
- 边界：线单独选中、两端对象都未选中时，本轮未规定其行为，未实测；记为迭代 3 待定（不属于 AC-29 主场景）。
- 对验收方式的影响：AC-29 检查项中「只选 A+线 → B 入组」的期望**作废**，改为「B 仍在顶层、不被拉入」；AC-29 主场景（A+B+线全选）不变。

### 11.12.4 AC-23 发布要求修订、§11.9.3 P0 行当前状态与改判条件（不改写原表）

**AC-23 发布要求（自本节起，取代 §11.10 的「已知缺陷交付」）**：AC-23 **发布前必须修好并通过独立验证**；K-1 不再是“已收口交付的已知缺陷”。依据：负责人 2026-12-11 口径；§11.5.4「不接受任何重做换新行方案」与之一致。§11.10.1 的用户决定「本轮先收口」不再作为本次发布依据。

**§11.9.2 第 3 条修订说明（不改 §11.9.2 原文）**：§11.9.2 第 3 条「撤销 → 刷新 → 重做 → 刷新，id 不变」作废。**跨整页刷新的重做不在本轮要求内**：整页刷新后历史不保留，重做按钮置灰、按键不发请求、无假成功提示，即判 PASS。撤销 → 重做同页内恢复同一行 `board_nodes` 行 id 仍是要求（§11.9.2 第 1–2、4–9 条不变）。证据：`artifacts/n6-ac23-redo/payloads/s3-undo.json`、`s3-redo.json`（`redoEnabled:false`、无 redo 请求、行 86 未恢复、无提示）、`checks.json`；`README.md` 记录检查项按“UI 置灰”判 PASS，“刷新后重做行 id 不变”按 FAIL 保留——后者按本节作废。

| 原行 | 2026-12-11 当前状态 | 依据 | 改判条件 |
| --- | --- | --- | --- |
| §11.9.3 第 1 行 / K-1：AC-23 重做换 id（R3-3 修订 / R3-6 修订） | **仍在发布阻断内，部分完成**：撤销→重做已走 `tryRestore` 同一行，「重做换新行」在单对象新建路径不再复现；整体未通过。K-1 不再列为已知缺陷交付 | `artifacts/n6-ac23-redo/README.md`、`logs/browser-r2.log`、`payloads/checks.json`、`s1-*.json`、`s2-*.json`、`x2-refused.json` | ① S3b/S4/X1 画布重显由 `n8-ac23-canvas` 修好并出独立结论；② S3 按本节口径判 PASS（置灰）；③ 在最终源码重建 jar 上由独立验收按修订后的 §11.9.2 重跑 S1/S2/X2 全 PASS；④ 产品追加复核 |
| §11.9.3 第 3 行 / K-2：AC-16 解组撤销不回建组 | **已修复，撤回 K-2 阻断**（2026-12-11 负责人接受 n7），AC-16 见 §11.12.1 与 §11.12.2 | `artifacts/n7-ac16-undo/payloads/undo.json`、`undo-raw.json`、`logs/browser-r39.log` | R-a 由独立验收补跑；R5-N5 按 U-1 处置 |

R3-4（AC-29）状态见 §11.12.1 与 §11.12.7：复制主线复测仍 PASS；拖动连线跟随、拖动后 Ctrl+Z、Ctrl+G 撤销不解组三项第 3 轮仍 FAIL，本轮不再修，作为已知缺陷登记、迭代 3 首轮必修，AC-29 修订口径本轮不成立。

**AC-23 文档措辞（自本节起）**：写 **「部分：同页撤销→重做走 tryRestore 同一行（S1/S2/X2 PASS、S3 置灰 PASS）；Esc 同页重开/复制导出后重做画布重显待 n8」**，不写 PASS，不写“已关闭”。

### 11.12.5 本轮之后的发布判断与改判条件

**本轮之后仍不可发布。**

- 依据：AC-23 残余 S3b/S4/X1（`n8-ac23-canvas` 修中，无独立结论），且 AC-23 现为发布前必修；AC-29 拖动跟随、拖动后 Ctrl+Z、Ctrl+G 撤销不解组（第 3 轮仍 FAIL、本轮不再修，按 §11.12.7 作已知缺陷登记；发布前必须先修并独立验证）；AC-16 场景 R-a 执行者自测已 PASS，待 `v-r4` 独立复验；R5-N5 同页重开历史丢失为已知缺陷（处置待 U-1）。
- 已具备：AC-14 PASS；AC-16 主场景与 R-b 重做链 PASS（有保留）；AC-23 同行走 tryRestore（S1/S2/X2/S3）；AC-29 编组复制主链路 PASS；AC-20/AC-3 PASS。
- **可发布的前提（全部满足且由产品追加复核）**：
  1. AC-23：`n8-ac23-canvas` 出独立结论，S3b/S4/X1 画布重显 PASS；S3 按 §11.12.4 判 PASS；独立验收在最终源码重建 jar 上重跑 S1/S2/X2 全 PASS。
  2. AC-29：先修好第 3 轮仍失败的三项（整组拖动副本线随成员移动并落库、拖动后 Ctrl+Z 撤销该拖动、Ctrl+G 撤销一次后 A/B/线回顶层且组行删除），再由独立验收按 AC-29 修订口径重跑 PASS（含刷新、一次 Ctrl+Z 撤销副本、失败不报「已粘贴」）；修复完成前 AC-29 不成立。
  3. AC-16：独立验收补跑 R-a（严格顺序）与 R-b（栈顶步逐次重放）PASS。
  4. R5-N5 按 U-1 处置并在交付说明写明。
  5. 其余未覆盖项按 §11.8.4 处理，不在本轮扩大范围。
- 修复项关闭不等于 AC 通过：上述每条均需独立验收证据与产品追加复核。

### 11.12.6 待用户决定

| # | 问题 | 选项 | 建议与影响 |
| --- | --- | --- | --- |
| U-1 | R5-N5（关闭画板后同页重开，历史丢失）是否阻断本轮发布 | (a) 不阻断，登记为已知缺陷随迭代 2 交付，迭代 3 修；(b) 阻断，本轮修好再发 | **(a)**：不属 AC-16 原文场景，关闭再进入本身已失去撤销上下文，不造成数据错误；选 (b) 会把它变成发布前提，需要另排修复与重验时间 |

### 11.12.7 2026-12-11 同步：n7 R-a 补证与 AC-29 第 3 轮结果

> 本节追加于 §11.12.6 之后，同步 §11.12.1/§11.12.2/§11.12.4/§11.12.5 与之冲突的句子，逐文修正；前文其余内容不改。只做文档登记、未跑用例。

**1）n7 AC-16 严格顺序 R-a（补 §11.12.2 的“待补证”）**

- 结果：干净新板、两 shape 后不拖动，执行框选 → Ctrl+G → 点成员选中组 → Ctrl+Shift+G → 一次 Ctrl+Z → 一次 Ctrl+Shift+Z → 再 Ctrl+Z，执行者真实浏览器 **13/13 PASS**（`artifacts/n7-ac16-undo/payloads/no-drag-checks.json`、`logs/browser-no-drag-final.log`）。
- 关键数据：Ctrl+G 组 179（`no-drag-group.json`）；解组后 177/178 `parent=null`（`no-drag-ungroup.json`）；一次 Ctrl+Z 单批 `insert(group)+group` 回建组 180（`no-drag-undo.json`）；一次 Ctrl+Shift+Z wire 为 `ungroup`（不是 insert），库/GET 只有行 177/178 `parent=null`、画布只有两个成员（`no-drag-redo.json`）；再 Ctrl+Z 单批 `insert,group` 回建组 181，成员行未变（`no-drag-undo-again.json`）。
- 暴露并已修的缺陷：`predict` 的 `ungroup` 前向（重做）分支只清成员 `parentId`，未从 `doc.nodes` 删除组对象，修复前重做后库已解组但画布仍画组（`payloads/no-drag-redo-doc.json`：文档 nodes 仍含 `g5-… → serverId 175`；首轮 `logs/browser-no-drag.log` 该项 FAIL）。修法：`!back` 时按 `op.localId`/`serverId`/`payload.groupId` 删除组对象（`web/src/stores/board.ts` `predict` 约 2911 行），补单测“the canvas drops the group row after the redo”（修复前 `logs/unit-redo-canvas-before-fix.log` 失败）。最终 `logs/unit-default-final.log`、`unit-actions-final.log`、`typecheck-final.log`、`build-final.log` 均 rc=0（执行者自测）。
- 状态口径：**执行者自测 PASS，仍待 `v-r4` 独立复验**；不写已独立通过。R-b（中间拖动过的栈顶重放链）仍为 n7 执行者自测 PASS（`payloads/redo.json` 等）。

**2）AC-29 `ac29-group-line` 第 3 轮（负责人收回）**

- 复制主线复测仍 **PASS**：一次 7 op paste、副本组+两成员+线、端点/parent 指向副本、+24、重开保持；主场景 `main` **27 PASS / 3 FAIL**、无 page error（`logs/verify-main-r3-final2.log`），撤销模式 **5/6**、一次 Ctrl+Z 撤销副本 PASS（`logs/verify-undo-r3-final2.log`、`payloads/undo-undo-1-wire.json`）。
- **仍 FAIL 三项**：① 整组拖动副本线不跟随（`payloads/main-drag-wire.json` 无连线 updateData，库端点仍 484/374→724/374）；② 拖动后 Ctrl+Z 不发请求（`payloads/main-undo-wire.json` 为空，已知缺陷 **R5-N7**：拖动后选区残留，拖动未成为独立历史步）；③ Ctrl+G 撤销只删组行不解组（`payloads/undo-undo-2-wire.json` 仅 `remove+undoRemove` 组行，`undo-rows-after-undo-2.json` 为 `[]`，A/B/线随行消失）。尝试过的修法（`stores/board.ts` `lineUpdatesOf`/`inverseOpOf` 的组逆运算等，`boardInteraction.ts`）已撤回，无 page error（`logs/verify-undo-r3-stack.log` 为撤回前 `linkedStep` 自递归的 RangeError 记录）。
- 负责人决定：本轮不再投入修这三项。
- **产品裁定（张小龙，2026-12-11）**：AC-29 修订口径在本轮**不成立**；三项作为已知缺陷登记（R5-N7 + R3-4 重开），**迭代 3 首轮必修**。**AC-29 列为发布阻断**——用户可触达（整组拖动/拖动后撤销/撤销编组都是主流程）。修订口径未成立，故不按“将修订范围移出本轮”放行（与 §11.10.1 对 AC-23 的做法不同：那里旧缺陷仅影响行身份，这里功能直接不工作）。是否把三项拆成三个独立条目排期由负责人决定，不影响发布判定。**不需要用户拍板**；若用户选择接受已知缺陷发布，属对发布条件的推翻，需明确指示。
- 对 11.12.1 的修正：原文“第 3 轮修中”改为“第 3 轮仍失败、本轮不再修”；11.12.4/11.12.5 原“修中/交付前必须有独立验证”同步改为“发布前必须先修并独立验证”。

**3）AC-23**

- `n8-ac23-canvas` 仍在修 S3b/S4/X1 画布重显；跨整页刷新重做按 §11.12.4 不计（置灰 PASS）。AC-23 仍为发布前必修，未写 PASS。

## 11.13 2026-12-11 · D-2 / R5-N5 / A-2 已知缺陷登记与迭代 2 发布选项

> 判定人：张小龙（产品）。日期：2026-12-11。本节追加在 §11.12 之后，**只追加，不改动 §0–§11.12**；与前文冲突时以本节为准。只做文档登记、未写代码、未重跑用例。依据（相对工作目录 `/Users/zhangwenzheng/.janus/work/runs/rmxd1i2h1`）：
> - `artifacts/v-r4/README.md`（AC-23 approved、AC-16 主场景 approved / 重做路径 rejected D-2、AC-14 approved 27/27、回归 approved；K5z 未见独立结论）、`artifacts/v-r4/logs/ac16-final-rab.log`、`ac23-final.log`、`ac16-final.log`、`d1f-full.log`。
> - `artifacts/d2-redo/README-r3.md`（第 3 轮 D-2 未收敛、`board.ts` 回到基线 md5 `981f6b9f4ce9b301fd06c730131df094`）、`artifacts/d2-redo/README.md`、`logs/r3-browser-before-ra.log`、`r3-browser-before-rb.log`、`r3-probe-1key5.log`、`r3-final-default-tests.log`、`r3-typecheck.log`、`r3-build.log`；已核对 `web/src/stores/board.ts` 当前 md5 同为 `981f6b9f4ce9b301fd06c730131df094`。
> - `artifacts/n7-ac16-undo/payloads/undo-again.json`；`artifacts/ac29-group-line/README.md`（第三轮节）及 §11.12.7。
> - `artifacts/v23-final2/`：写作时只有 `logs/lsof-before.txt`、`mvn-build.log`，**无 README 与逐项日志**，AC-23 主路径写“待独立终验”。

### 11.13.1 逐项登记

| 编号 | 现象与定界 | 状态 | 证据 | 是否本轮发布前提 |
| --- | --- | --- | --- | --- |
| **D-2**（`v-r4` 独立验证发现；修复 3 轮未收敛） | 解组后 / 多步撤销后**第二次** `Ctrl+Shift+Z` 无请求、重做按钮置灰；第一次重做正常（R-a #1 wire `ungroup`，R-b #1 重放 `transform`）。定界：undo 回建组时生成的逆步（`forward=[ungroup]`、`inverse=[tryRestore,…]`）被 `redoStep`/`redoStepOfUndo` 当成“新建对象（tryRestore）”路径处理；replay 已发出 `[ungroup]` 却无 flush 批次到达 wire；第二处守卫（候选 `settle`/`predict` 后 `historyOf` 与 `flush` 读取分叉、`replaying`/`flushQueued` 重入）未定位。复现：两个对象 Ctrl+G → Ctrl+Shift+G → 两次 Ctrl+Shift+Z，第二次无请求 | **已知缺陷，迭代 3 必修**（AC-16 重做路径 FAIL） | `artifacts/v-r4/README.md`「缺陷 D-2」节、`logs/ac16-final-rab.log`；`artifacts/d2-redo/README-r3.md`、`logs/r3-browser-before-ra.log`、`r3-browser-before-rb.log`、`r3-probe-1key5.log`（`redo 0`、`posts []`、`redoButtonDisabled:true`） | **是**（AC-23 主路径重做、AC-16 重做路径均受阻） |
| **R5-N5**（同页重开历史丢失） | Esc 关闭画板后在**同一页面**重新打开，store 历史为空（`undo=0, redo=0`），`Ctrl+Z` 不发请求；整页刷新后同样无历史（§11.12.4 已定整页刷新后重做不计）。候选位置 `loadBoard` 的 `pageHistories` 键与同页重开文档不一致，未定位 | **已知缺陷，迭代 3 必修** | `artifacts/n7-ac16-undo/payloads/undo-again.json`；`artifacts/v-r4/README.md` 记录“R5-N5 已知缺陷，按负责人指示确认证据、不判本单 FAIL”（`payloads/ac16-a-esc-reopen.json`），K5z（重开后历史可否续上）**待终验** | **否**（不属 AC-16/AC-23 原文场景；但关闭再进入后撤销不可用，须在交付说明写明） |
| **A-2**（拖动历史粒度） | 一次整组拖动产生多帧 `transform`，服务器侧是否按多批落库、是否应合并为一个撤销步**未定**。基线日志显示 store 撤销栈只多一步 `[transform,transform]`，但多帧批次形状未核实；本轮未做，不算通过 | **未定**（不是缺陷结论，不计 PASS） | `artifacts/v-r4/README.md` A-2；`artifacts/d2-redo/README-r3.md` §5（`logs/r3-browser-before-rb.log` `HIST before redo1` 的 `undoTypes` 末项 `[transform,transform]`） | **否**（迭代 3 首轮定口径后再验） |
| **AC-29 三项**（§11.12.7） | 整组拖动副本线不跟随、拖动后 Ctrl+Z 不发请求（R5-N7）、Ctrl+G 撤销不解组，第 3 轮仍 FAIL，本轮不再修 | **已知缺陷，迭代 3 首轮必修；发布阻断** | `artifacts/ac29-group-line/logs/verify-main-r3-final2.log`（27/3）、`verify-undo-r3-final2.log`（5/6）、`payloads/main-drag-wire.json`、`main-undo-wire.json`、`undo-undo-2-wire.json`、`undo-rows-after-undo-2.json` | **是** |
| **AC-29 复制主线** | Ctrl+G 连线入组、Ctrl+C/V 副本组+成员+线、端点/parent 指向副本、+24、重开保持、一次 Ctrl+Z 撤销副本、失败不报「已粘贴」 | PASS（执行者，第 3 轮复测） | 同 §11.12.1 | — |

### 11.13.2 已具备项（引用，不重跑）

| 项 | 状态 | 证据 |
| --- | --- | --- |
| AC-14 缩放手柄（角柄两轴、边柄单轴、Shift 等比、本体平移、锁定无手柄） | **PASS（独立）** | `artifacts/v-r4/logs/d1f-full.log` 27/27；口径见 §11.12.3 |
| AC-16 主场景（Ctrl+G → 拖组 → Ctrl+Shift+G → 一次 Ctrl+Z 回建新组 → 刷新） | **PASS（独立）** | `artifacts/v-r4/logs/ac16-final.log` A；`payloads/ac16-a-*.json`；口径见 §11.12.2 |
| AC-16 R-a / R-b 重做路径 | **FAIL（独立）**，D-2 | `artifacts/v-r4/logs/ac16-final-rab.log` Ra/Rb |
| AC-20 / AC-3 | **PASS** | `artifacts/lead-ac/logs/ac20-ac3.log`、`payloads/ac20-ac3-checks.json`、`ac3-caret.json`（§11.11） |
| AC-23 主路径（K1/K2b/K3/K4/K5，含 Esc 同页重开后撤销→重做、`Ctrl+Y`、UI 按钮） | **待独立终验**（`v23-final2` 在冻结树 md5 `981f6b9f4ce9b301fd06c730131df094` 上重验中；写作时无 README/逐项日志，不采用 `v-r4` 早前日志作最终结论） | 参照 `artifacts/v-r4/README.md` AC-23 节（approved，过程参考）；终验结果以 `artifacts/v23-final2/README.md` 为准 |
| AC-23 S3/S3b/S4/X1 | S3 置灰 PASS（§11.12.4）；S3b/S4/X1 以 `v23-final2` 终验为准，未出前不写 PASS | `artifacts/n6-ac23-redo/`；`v-r4` K5 节 |
| 回归 R0/R12/R13/R17/R29/R3 | PASS（独立） | `artifacts/v-r4/logs/regress-final.log`、`probe-r17b.log` |

### 11.13.3 迭代 2 最终判定：**不可发布**

- **阻断项**：① AC-23 主路径重做受 **D-2** 影响（第二次重做无请求）——第二轮重做与解组/拖组后重做不可用，且 AC-23 按负责人口径为发布前必修；② **AC-29 三项**（拖动连线不跟随、拖动后 Ctrl+Z、Ctrl+G 撤销不解组），修订口径本轮不成立；③ AC-23 主路径独立终验（`v23-final2`）尚未出结论，未通过独立验证前不能作为发布依据。
- **随交付的已知缺陷**：R5-N5（Esc 同页重开历史丢失，`Ctrl+Z` 无请求）；A-2（拖动历史粒度未定）作为未定项，不计通过，须在交付说明列为“未定”。
- **已通过且可作为发布依据**：AC-14、AC-16 主场景、AC-20、AC-3、AC-29 复制主线、回归 R0/R12/R13/R17/R29/R3。
- 依据 §11.12 口径：修复项关闭不等于 AC 通过；AC-23 出现 D-2 后不能以“部分”发布，AC-29 修订口径不成立即阻断。

### 11.13.4 给用户的发布选项（由用户决定，P-1 / P-2 选一）

| # | 选项 | 含义 | 仍需满足 |
| --- | --- | --- | --- |
| P-1（推荐） | **修复后再发**：迭代 3 首轮修 D-2 与 AC-29 三项，`v23-final2` 出独立终验，再由产品复核后发布 | 本轮不发布，迭代 2 已通过的主流程保留在交付物中 | D-2、AC-29 三项修复并独立验收；AC-23 主路径独立终验 PASS；R5-N5、A-2 作为已知缺陷/未定项写入交付说明 |
| P-2 | **用户明确接受已知问题后发布**：用户书面确认接受 D-2（第二次重做无请求、解组/拖组后重做不可用）、AC-29 三项（组内连线拖动不跟随、拖动后撤销、撤销编组不解组）、R5-N5 随迭代 2 发布，并与用户约定修复时间 | 产品只在用户明确指示下改判，不默认采用 | ① `v23-final2` AC-23 主路径独立终验 PASS（D-2 不影响单步撤销/重做，但须终验确认）；② 用户书面确认；③ 交付说明逐条列明上述缺陷与影响；④ 产品在 PRD 追加改判记录 |

- **不提供**“把 AC-29 修订范围移出本轮”的选项：该项已由用户在对照飞书时提出为常用组合，且本轮实测功能直接不工作。
- **不需要用户拍板的其他项**：R5-N5 不阻断（§11.12.6 U-1 建议维持）；A-2 迭代 3 首轮先定口径。

### 11.13.5 改判条件

1. **D-2**：`board.ts` 当前基线 md5 `981f6b9f4ce9b301fd06c730131df094` 上修复解组/多步重做的第二次 `Ctrl+Shift+Z`（R-a、R-b 均两次重做有请求且结果正确），`v-r4` 按 `scripts/ac16.mjs ONLY=Ra,Rb` 重验通过，`board.ts` 变更后需重跑 AC-23 关键路径（K1/K3/K5）与 R0。
2. **AC-29 三项**：修好后由独立验收按 AC-29 修订口径重跑 PASS（含刷新、一次 Ctrl+Z 撤销副本、失败不报「已粘贴」）。
3. **AC-23 主路径**：`artifacts/v23-final2/README.md` 出独立终验结论；K5z（同页重开历史）若仍属 R5-N5 则按已知缺陷登记，不单列阻断。
4. **R5-N5 / A-2**：随交付的已知缺陷/未定项在交付说明列明；A-2 迭代 3 首轮定口径。
5. 任一改动后又修改 `stores/board.ts`/`BoardEditor.vue`，已通过的 AC-23 关键路径需重跑（§11.7 R-4 时点风险）。
6. 上述满足后由产品在本节追加复核结论；若用户选 P-2，则按 P-2 的用户确认与交付说明要求执行。

## 11.14 2026-12-11 · AC-23 终验 approved、R5-N5 证据裁定与迭代 2 最终交付判定

> 判定人：张小龙（产品）。日期：2026-12-11。本节追加在 §11.13 之后，**只追加，不改动 §0–§11.13**；与前文冲突时以本节为准，冲突处在 §11.14.4 逐条列明。只做文档登记、未写代码、未重跑用例。依据（相对工作目录 `/Users/zhangwenzheng/.janus/work/runs/rmxd1i2h1`）：
> - `artifacts/v23-final2/README.md`（AC-23 approved）、`logs/fix-20261211-062630/n8.log`（S3b/S4/X1 46/46）、`logs/fix4-md5-before-run.txt` 与 `logs/md5-after.txt`（`board.ts` 前后均为 `981f6b9f4ce9b301fd06c730131df094`，jar sha `6350845f…`）、`payloads/k1-*.json`、`k2b-*.json`、`k3-*.json`、`k4-*.json`、`k5-*.json`、`k5z-*.json`、`x2-*.json`、`s3b-*.json`、`s4-*.json`、`x1-*.json`；已核对当前 `web/src/stores/board.ts` md5 仍为 `981f6b9f4ce9b301fd06c730131df094`。
> - `artifacts/v-r4/README.md`（AC-23 approved、AC-16 主场景 approved / 重做路径 rejected D-2、AC-14 approved 27/27、回归 approved）；`artifacts/v-r4/logs/ac16-final.log`、`ac16-final-rab.log`、`d1f-full.log`、`regress-final.log`。
> - `artifacts/d2-redo/README-r3.md`（D-2 第 3 轮未收敛，`board.ts` 回基线）、`logs/r3-browser-before-ra.log`、`r3-browser-before-rb.log`、`r3-probe-1key5.log`。
> - `artifacts/ac29-group-line/README.md`（第三轮节）、`logs/verify-main-r3-final2.log`、`verify-undo-r3-final2.log`、`payloads/main-drag-wire.json`、`main-undo-wire.json`、`undo-undo-2-wire.json`。
> - R5-N5 两方证据：`artifacts/n7-ac16-undo/payloads/undo-again.json`（重开后 `undo=0, redo=0`、按键无请求）；`artifacts/v-r4/README.md`（R5-N5 节，`payloads/ac16-a-esc-reopen.json`，同形无请求）；`artifacts/v23-final2/payloads/k5z-checks.json`、`k5z-before.json`、`k5z-reopened.json`、`k5z-after-ctrl-z.json`、`k5z.log`（重开后 Ctrl+Z 发 `undoRemove [6]` 并成功）。

### 11.14.1 AC-23 终验：approved

- **判定**：`v23-final2` 在冻结树 `board.ts` md5 `981f6b9f4ce9b301fd06c730131df094`（jar sha `6350845f…`，06:16:42 重建）上，真实 Chromium 独立执行 AC-23 全场景，**approved**。
- **逐项**：K1 同页撤销→重做同一行、画布、刷新 **13/13 PASS**；K2b `Ctrl+Y` **6/6**；K3 UI 重做按钮 **5/5**；K4 撤销→整页刷新→重做按 §11.12.4 置灰口径 **8/8**（按钮 disabled、无请求、无成功提示）；K5 Esc 同页重开→撤销→重做→可选中 **9/9**；X2 tryRestore 400 失败提示 **6/6**；S3b **12/12**、S4 **17/17**、X1 **17/17**（修复轮合计 46/46，`logs/fix-20261211-062630/n8.log` `{"pass":46,"fail":0}`）。K1 关键四方：`undoRemove [1]` → `tryRestore 1`（无 insert）、行 id/几何 `315,302,170,96`/z 不变、props 与 store 同 `localId`、objects 层 1 个 Group、真实点击 8 手柄、刷新后一致。
- **首轮 FAIL 的定界**：S3b/S4/X1 首轮 12 条 FAIL 是判定框架缺陷 **V-1**（残留 `canvasState()` 投影、`v23Row` 行 id 与 `serverId` 类型不统一比较、`snap` 对数字/字符串 id 取 `row?.id` 得 undefined），修正判据后在冻结树上重跑 46/46，**未改任何产品源码**；旧 FAIL 记录保留在 `logs/run-20261211-061644/n8.log` 供追溯。
- **时点**：运行前后 `board.ts` md5 一致（`logs/fix4-md5-before-run.txt` 与 `logs/md5-after.txt` 同值），`validity.txt=SOURCE STABLE`；写作时当前 `board.ts` 仍为同一 md5。
- **限制（必须与 approved 一同写明）**：approved 是在 **D-2 未修**的同一份 `board.ts` 上取得的，**D-2 仍然存在**（解组/多步撤销后第二次 `Ctrl+Shift+Z` 无请求、重做按钮置灰）。AC-23 的 approved 覆盖的是新建→撤销→重做（单步、`Ctrl+Y`、UI、刷新、同页重开、复制/导出后）路径，不覆盖 AC-16 的解组/拖组后重做路径；AC-16 重做路径按 `v-r4` 为 FAIL（D-2）。
- 对 §11.13 的修正：§11.13.2「AC-23 主路径：待独立终验」、§11.13.3 第③条「AC-23 主路径独立终验尚未出结论」作废；§11.13.4 P-2 的「① `v23-final2` AC-23 主路径独立终验 PASS」条件已满足。

### 11.14.2 R5-N5 裁定：**条件性仍存在（历史能否回装依赖关闭前的历史/持久化状态，具体条件未定位）**，描述修正

- **两方证据**：
  - n7（`artifacts/n7-ac16-undo/payloads/undo-again.json`）：解组 → 撤销（回建组）→ Esc 关闭 → 同页重开，`beforeUndo` 为 `undo=0, redo=0`，`Ctrl+Z` 不发请求；
  - `v-r4`（`payloads/ac16-a-esc-reopen.json`）：AC-16 主场景（含拖组）后 Esc 同页重开，`Ctrl+Z` 无请求、`undo=0 redo=0`（同形）；
  - `v23-final2` K5z（`payloads/k5z-before.json`、`k5z-reopened.json`、`k5z-after-ctrl-z.json`、`k5z-checks.json`）：画出对象 → Esc 关闭 → 同页双击重开，`hist={undo:1}`、撤销按钮可用 → `Ctrl+Z` 发 `undoRemove [6]` 并成功（行 6 保留 nonce、GET 无该行、对象消失、无假成功提示）；v23 首轮同类场景也出现过“无请求”形态（`README.md` K5z 节）。
- **裁定**：R5-N5 **不能判为“已不存在”**，也不能写成“全部场景重开后都无请求”。实际行为是**条件性的**：重开后撤销历史有时被回装（K5z 一次 `undo` 步，撤销生效），有时为空（n7、v-r4 的解组撤销后/拖组后场景，`undo=0`）。可观察结论：**历史能否回装取决于关闭前撤销栈/文档持久化状态**，未定位到具体条件；不一致本身是缺陷。
- **编号与处置**：沿用 **R5-N5**，状态为“条件性存在、未定位”，**迭代 3 必修**；不阻断本轮发布（AC-23/AC-16 原文均不含“关闭再重开后撤销”场景），但**不得**再写“同页重开后 Ctrl+Z 一律无请求”，交付说明按“重开后撤销历史不稳定（有时可撤销一步，有时历史为空）”描述。
- **对 §11.13 的修正**：§11.13.1 R5-N5 行“Esc 关闭画板后在同一页面重新打开，store 历史为空（`undo=0, redo=0`），`Ctrl+Z` 不发请求”改为条件性描述（见本条）；§11.13.1 K5z“待终验”以 v23-final2 结论为准；`v23-final2 README` 中“R5-N5 按负责人指示确认证据、不判本单 FAIL”与“预期：无请求（R5-N5 已定稿为迭代 3 缺陷）”仅代表其当时预期，不改变本条裁定。

### 11.14.3 迭代 2 最终判定：**不可发布**

| 类别 | 项 | 状态 | 证据 |
| --- | --- | --- | --- |
| 已具备 | AC-14 缩放手柄 | PASS（独立） | `v-r4/logs/d1f-full.log` 27/27 |
| 已具备 | AC-16 主场景（分组/整组拖动/解组/一次 Ctrl+Z 回建新组/刷新） | PASS（独立） | `v-r4/logs/ac16-final.log` A、`payloads/ac16-a-*.json` |
| 已具备 | AC-20 / AC-3 | PASS | `lead-ac/logs/ac20-ac3.log`、`payloads/ac20-ac3-checks.json`、`ac3-caret.json`（§11.11） |
| 已具备 | AC-23 主路径（K1/K2b/K3/K4/K5/S3b/S4/X1/X2） | **approved**（独立，冻结树；D-2 未修，见 11.14.1 限制） | `v23-final2/README.md`、`logs/fix-20261211-062630/n8.log`、`payloads/k1-*.json` 等 |
| 已具备 | AC-29 复制主线（Ctrl+G 连线入组、副本组+成员+线、端点/parent、+24、重开保持、一次 Ctrl+Z 撤销副本、失败不报「已粘贴」） | PASS（执行者，第 3 轮复测） | `ac29-group-line/payloads/main-*.json`、`undo-undo-1-wire.json` |
| 已具备 | 回归 R0/R12/R13/R17/R29/R3 | PASS（独立） | `v-r4/logs/regress-final.log`、`probe-r17b.log` |
| **阻断** | **D-2**：解组/多步撤销后第二次 `Ctrl+Shift+Z` 无请求 → **AC-16 重做路径 FAIL** | 未修（3 轮未收敛） | `v-r4/README.md` D-2 节、`logs/ac16-final-rab.log`；`d2-redo/README-r3.md`、`r3-browser-before-ra/rb.log`、`r3-probe-1key5.log`（`redo 0`、`posts []`、`redoButtonDisabled:true`） |
| **阻断** | **AC-29 三项**：整组拖动副本线不跟随、拖动后 Ctrl+Z 不发请求（R5-N7）、Ctrl+G 撤销不解组 | FAIL，本轮不再修 | `ac29-group-line/logs/verify-main-r3-final2.log`（27/3）、`verify-undo-r3-final2.log`（5/6）、`payloads/main-drag-wire.json`、`main-undo-wire.json`、`undo-undo-2-wire.json`、`undo-rows-after-undo-2.json` |
| **阻断** | **R5-N7**：拖动后选区残留 → 编辑时撤销拖动不可用 | FAIL（未修） | `payloads/main-after-drag-*.json`、`main-undo-wire.json` |
| 随交付已知缺陷（不阻断） | R5-N5：同页重开后撤销历史不稳定（条件性，未定位） | 条件性存在，迭代 3 必修 | 见 §11.14.2 |
| 未定（不阻断） | A-2：拖组多帧 `transform` 的历史粒度 | 未定 | `d2-redo/README-r3.md` §5、`r3-browser-before-rb.log` HIST |

- **结论**：迭代 2 **不可发布**。阻断为 D-2（AC-16 重做路径 FAIL）、AC-29 三项、R5-N7。AC-23 主路径已 approved，不再是阻断；R5-N5、A-2 不阻断但须登记。

### 11.14.4 发布选项与改判条件

| # | 选项 | 含义 | 仍需满足 |
| --- | --- | --- | --- |
| P-1（推荐） | **修复后再发**：迭代 3 首轮修 D-2、AC-29 三项（含 R5-N7），独立重验后发布 | 本轮不发布 | D-2 修复并由 `v-r4` 重验 R-a/R-b；AC-29 三项独立重跑 PASS；`board.ts`/`BoardEditor.vue` 变更后重跑 AC-23 K1/K3/K5 与 R0；产品复核 |
| P-2 | **用户明确接受已知问题后发布**：用户书面确认接受 D-2（第二次重做/解组后重做不可用）、AC-29 三项、R5-N7、R5-N5（条件性）随迭代 2 发布，并约定修复时间 | 只在用户明确指示下改判 | ① AC-23 approved 已在冻结树取得（已满足）；② 用户书面确认并逐条理解影响；③ 交付说明列明上述缺陷与 A-2 未定；④ 产品追加改判记录 |

**改判条件**：1）D-2：在同一基线 `board.ts` 上修复解组/多步重做的第二次 `Ctrl+Shift+Z`，`v-r4` 按 `scripts/ac16.mjs ONLY=Ra,Rb` 重验通过；2）AC-29 三项与 R5-N7：修好后独立验收按 AC-29 修订口径重跑 PASS；3）任何 `stores/board.ts`/`BoardEditor.vue` 改动后，AC-23 关键路径（K1/K3/K5）与 R0 重跑 PASS；4）R5-N5 定位条件后在迭代 3 修复或保留登记；5）满足后由产品在本节追加复核结论，或按 P-2 的用户确认执行。

### 11.14.5 与前文的修正点汇总

| 位置 | 原表述 | 本节口径 |
| --- | --- | --- |
| §11.13.2 / §11.13.3 | AC-23 主路径“待独立终验”、未出结论不作为发布依据 | **approved**（v23-final2，冻结树 md5 `981f6b9f…`），不再是阻断 |
| §11.13.4 P-2 | “`v23-final2` AC-23 主路径独立终验 PASS”为未满足条件 | 已满足 |
| §11.13.1 R5-N5 | “同页重开后历史为空、`Ctrl+Z` 不发请求” | **条件性存在**：有时可撤销一步（K5z），有时历史为空（n7、v-r4）；不写“一律无请求” |
| §11.13.1 A-2 | 未定 | 维持未定 |
| §11.12.7 / §11.13 AC-29 | 三项 FAIL、阻断 | 维持 |
| 状态页顶部摘要（2026-12-10） | AC-23 已知缺陷未通过、AC-16 未通过、AC-29 仍在修 | 以状态页新增“当前口径（2026-12-11）”为准，旧段保留为历史 |
| §6 实现方案末尾（2026-12-07 盘点注记） | 原有一行“> 表中 F-8 一行是本盘点认为最优先的阻塞项…”、“**结论**：可以在 `feature/board-iter2` 上续做…”及其下 3 条待办、一段编号疑似错位的附录条目 | 整理 §11 时被移除、原文未保留（工作区无副本）；属 2026-12-07 历史盘点，结论已被 §10/§11 取代（F-8/AC-14 已按 §11.12.3 通过，续做已发生）。本节只作登记，不重建原文 |

> 勘误（2026-12-11）：§6 实现方案末尾的 F-8 盘点注记、“可以在 `feature/board-iter2` 上续做”结论及 3 条待办、一段编号疑似错位的附录条目，在整理 §11 时被移除且原文未保留；这些是 2026-12-07 的历史盘点，已被 §10/§11 取代。精确位置与移除时点未在版本历史中留存，本注记无法定位到具体行。

## 11.15 2026-12-11 · R5-N5 修订：**证据不一致，不能作为缺陷登记**（撤销 §11.14.2）

> 判定人：张小龙（产品）。本节追加在 §11.14 之后，**只追加，不改 §11.14 及更早文字**；与前文冲突处以本节为准，差异在 §11.15.3 逐条列明。只做文档裁定，未写代码、未重跑用例、未 commit。

### 11.15.1 最新证据（两方）

| 场景 | 操作序列 | 重开前历史 | 重开后历史 | Ctrl+Z | 证据 |
| --- | --- | --- | --- | --- | --- |
| **K5z**（`v23-final2`，冻结树 `board.ts` md5 `981f6b9f4ce9b301fd06c730131df094`，运行前后一致） | 画对象（行 6）→ Esc 关闭 → **同页双击重开** | 有：store 历史 `undo=1, redo=0`，撤销按钮可用、重做置灰（`k5z-before.json`） | 有：`undo=1, redo=0`，撤销按钮可用（`k5z-reopened.json`） | 发出 `undoRemove[6]`，200；行 6 转 nonce、GET 不返回该行、对象消失、无假成功提示、无 pageerror（`k5z-after-ctrl-z.json`、`k5z.log`、`k5z-checks.json` 6 项 PASS） | `artifacts/v23-final2/payloads/k5z-*.json`、`k5z.log`、`logs/fix4-md5-before-run.txt`、`logs/md5-after.txt` |
| **n7**（AC-16 解组撤销场景） | 解组 → 撤销（回建组）→ Esc 关闭 → 同页重开 | **无重开前快照**（`undo-again.json` 只记录重开后的 `beforeUndo`，未记录关闭前的 `undo` 数） | 空：`beforeUndo` 为 `undo=0, redo=0` | 无请求（`posts: []`） | `artifacts/n7-ac16-undo/payloads/undo-again.json`；场景描述见 `artifacts/n7-ac16-undo/README.md` R5-N5 节 |
| **v-r4**（AC-16 主场景，含拖组） | 拖组 → Esc 关闭 → 同页重开 | **无重开前快照**（`history` 只有重开后的 `{undo:0, redo:0}` 一条） | 空：`undo=0, redo=0` | 无请求（`posts: []`） | `artifacts/v-r4/payloads/ac16-a-esc-reopen.json`；`artifacts/v-r4/README.md` R5-N5 行 |

### 11.15.2 裁定：**证据不一致，不能作为缺陷登记**（按负责人 2026-12-11 口径）

- **理由**：
  1. 冻结树 `board.ts`（`closeBoard` 把历史按 board id 存入页面级 `pageHistories`/`persistedHistory`，`loadBoard` 对同页重开重新安装并 `rekeyTo` 行键；见 `web/src/stores/board.ts`，`pageHistories` 定义在第 204 行、`closeBoard` 在第 3173 行、`loadBoard` 在第 2367 行）与 K5z 一致：**关闭前的历史在重开后原样回装，Ctrl+Z 以 `undoRemove` 生效**。本节据代码阅读判断，非重跑结论。
  2. n7、v-r4 的 payload 只证明“重开后 undo=0、无请求”，**没有重开前 `undo` 数的快照**，无法证明“关闭前有历史、重开后被清空”。若关闭前历史已为空（例如关闭时仍有在途请求被 `closeBoard` 的 `cancelFlush` 取消、撤销后步骤出栈后无剩余步，均为**未验证假设**），则两者与 K5z 描述的是两种不同前置状态，不构成同一行为的分歧。
  3. 因此 §11.14.2“重开后有时有历史、有时为空、条件未定位”的结论缺少 n7/v-r4 一侧“关闭前有历史”的直接证据；K5z 与代码行为一致，不登记为缺陷。
- **登记含义**：R5-N5 不再作为产品缺陷登记（不列入已知缺陷、不进迭代 3 必修清单）；§11.14.2 的“条件性存在、迭代 3 必修”作废。若后续有人用**记录关闭前 `undo` 数的同一场景**复现“关闭前有历史、重开后为空”，重新登记，编号可沿用 R5-N5。
- **明确未做的事**：未重跑 n7/v-r4/K5z；未定位 n7/v-r4 驱动或时点问题（属驱动层问题，本节不为其背书）。n7、v-r4 中“重开后 Ctrl+Z 无请求”的行为本身仍以其 payload 为准，只不作为 R5-N5 缺陷证据。

### 11.15.3 与 §11.14.2 的差异

| # | §11.14.2 原表述 | 本节口径 |
| --- | --- | --- |
| 1 | 裁定：R5-N5“条件性仍存在，历史能否回装依赖关闭前历史/持久化状态，具体条件未定位” | 改为 **证据不一致、不能作为缺陷登记**；不作“仍存在”登记 |
| 2 | “有时历史为空（n7、v-r4 的解组撤销后/拖组后场景）”与 K5z 并列为同一缺陷的两面 | n7、v-r4 缺少重开前历史快照，不能证明关闭前有历史；与 K5z（关闭前已记录 `undo=1`）不可直接对照 |
| 3 | “不一致本身是缺陷” | 可以合理解释为两种不同前置状态（关闭前历史有无），未构成可复现的同条件不一致；解释属未验证推断，不写成事实 |
| 4 | 编号与处置：沿用 R5-N5，“条件性存在、未定位，迭代 3 必修” | R5-N5 撤销登记，不排迭代 3 必修；将来以同场景复现再登记 |
| 5 | 交付说明按“重开后撤销历史不稳定（有时可撤销一步，有时历史为空）”描述 | 交付说明不再写此句；不把未验证的不稳定写成事实 |
| 6 | 对 §11.13.1 的修正：“同页重开后历史为空”改为条件性描述 | 维持“§11.13.1 不是一律无请求”这一事实判断；但不再追加“条件性存在”的缺陷结论 |

### 11.15.4 对发布判定与交付说明的影响

- **R5-N5 仍不阻断发布**（§11.14.3 原“否（不阻断）”维持），原因从“已知缺陷随交付”改为“证据不一致、不登记为缺陷”。
- **§11.14.3 的结论不变**：迭代 2 **不可发布**；阻断仍为 **D-2**（AC-16 重做路径 FAIL）、**AC-29 三项**、**R5-N7**。D-2、AC-29（三项）、R5-N7 的阻断结论**均未改动**。
- §11.14.3 表中 R5-N5 行“条件性存在，迭代 3 必修”、§11.14.4 改判条件第 4 条“R5-N5 定位条件后在迭代 3 修复或保留登记”、P-2 中“R5-N5（条件性）”字样，以本节为准：R5-N5 不入迭代 3 必修、不作为 P-2 的接受项。
- **交付说明一句话**：“同页重开后撤销历史：v23-final2 K5z 在冻结树上可撤销一步；n7/v-r4 重开后历史为空且无请求，但未记录关闭前历史，证据不足以登记为缺陷，不作为已知问题交付。”

### 11.15.5 状态页同步与 §6 盘点注记勘误

- `docs/reviews/board-iter2-status.md` 的“当前口径（2026-12-11）”表 R5-N5 行已同步为本节裁定（只改该行、在表下追加说明，旧历史段保留）。
- §11.14.5 末尾“勘误（2026-12-11）”关于 §6 末尾盘点注记（F-8、续做结论、3 条待办、编号错位附录行）被移除、原文未保留、已被 §10/§11 取代的说明**原样保留**，未作改动。

### 11.15.6 §6/§10/附录 B 原文恢复（负责人，2026-12-11）

- **事实**：`git diff 72b850a -- docs/PRD/board.md` 显示本轮整理时，§6 末尾的 F-8 盘点注记、“可以在 `feature/board-iter2` 上续做”结论与其下 3 条待办、附录 B 来源 2–7 被删除，违反“第 0–9 节只增不改”。
- **处置**：已用 `git show 72b850a:docs/PRD/board.md` 逐行还原，脚本校验 72b850a 的每一行在现文件中都按原顺序存在（缺失 0 行）；diff 现为纯新增。原文中原本就存在的条目编号错位（注记后的附录行编号为 2–7）按原样保留，以保持“只增不改”。
- **与 §11.14.5 登记的关系**：该处“原文未保留”的登记已不成立，以本条为准；其余 §11 结论未改。

### 11.15.7 收口机械检查（负责人，2026-12-11）

- **代码指纹**：`web/src/stores/board.ts` md5 `981f6b9f4ce9b301fd06c730131df094`，与 `v23-final2` AC-23 终验冻结值一致；`shasum -a 256` 其余前端文件：`BoardStage.vue` `52b4b32b…`、`boardInteraction.ts` `25446827…`、`BoardEditor.vue` `263b45af…`、`BoardCopyPaste.ts` `9c36a8e0…`、`boardOps.ts` `366054b8…`。
- **命令**（最终工作区，09:58 复核）：`node scripts/run-tests.mjs` **10 个测试文件全过**（新增 `ac29Guard.test.ts` 已接入默认列表）；`npm run typecheck` rc=0；`npm run build` rc=0；`mvn -o -q -DskipTests compile` rc=0；产品源码无遗留 `console.log/debug`。
- **测试清单变更**：`web/scripts/run-tests.mjs` 默认列表加入 `src/board/ac29Guard.test.ts`（AC-29 副本连线归属守卫），其余未改。
- **清理**：移除未被子任务要求保留、也未被引用的临时探针 `web/zzd.ts`、`web/konva-check.tmp.cjs`、`web/lead-n1-unit.tmp.ts`、`web/scripts/probe-fac16*.ts`、`web/scripts/probe-fac23.ts`；`ts-register.mjs`/`ts-resolve.mjs` 为测试运行器依赖，保留。
- **未能完成的复核**：本轮两次派出的“最终独立浏览器回归（v25）”均未产出报告（无 `artifacts/v25-verify/`），因此冻结代码上的 D1/AC-23 浏览器结论仍以 `v-r4`、`v23-final2` 为准，未在本轮重新实测；D-2、AC-29 三项、R5-N7 的阻断结论不变。

> **勘误（2026-12-12，p17-prd-sync）**：本条“代码指纹”一行中的前端 sha 已过期，以 §11.16.3 的当前实测值为准；本行原值保留为当时（2026-12-11 09:58）的历史记录。本条其余结论（单测/typecheck/build/compile、D-2/AC-29/R5-N7 阻断）不变。

## 11.16 2026-12-12 · 迭代 2 当前状态、阻断项与 R5-N5 口径统一（本轮收尾修复进行中，结论未出）

> 判定人：张小龙（产品）。本节追加在 §11.15 之后，**只追加、不改写 §0–§11.15 的历史结论**；与 §11.14/§11.15 冲突处按本节与 §11.15 的裁决执行。日期 2026-12-12。本节只做文档登记：**未改代码、未重跑用例、未 commit**；依据均为工作目录内已存在的文件或本时点的只读实测（相对路径以工作目录 `/Users/zhangwenzheng/.janus/work/runs/rmxd1i2h1` 为根）。
>
> 写作时点：本轮两项收尾修复 **rb-root（D-2 R-b 重做链）** 与 **copy-line-end（AC-29 复制主线端点/撤销）** 仍在进行，**结论未出**。凡涉及这两项“是否已修好”的判断，本节只标「待本轮收尾结果」，不预先改判；§11.14/§11.15 的已验收结论不随之变动。

### 11.16.1 当前迭代 2 状态：**不可发布**

- 结论：迭代 2 当前**不可发布**，沿用 §11.14.3 / §11.15.4 的判定；本轮两项收尾修复结果未出，不改变、也不提前解除本判定。
- 发布仍需满足 §11.14.4 的改判条件：D-2（AC-16 重做路径）修好并独立重验；AC-29 三项修好并独立重验；`stores/board.ts`/`BoardEditor.vue` 任何改动后重跑 AC-23 关键路径（K1/K3/K5）与 R0；由产品追加复核。
- 「修复项关闭 ≠ AC 通过」：本轮修复产物即使执行者自测通过，也须经独立验收同场景重跑并记录指纹后才能进入“已通过”清单（§11.12.5 口径不变）。

### 11.16.2 阻断项清单（均未关闭）

| # | 阻断项 | 当前状态 | 依据 |
| --- | --- | --- | --- |
| B-1 | **D-2**：解组 / 多步撤销后第二次 `Ctrl+Shift+Z` 无请求、重做按钮置灰（AC-16 R-a#2、R-b 重做路径 FAIL） | **未关闭**；rb-root 进行中，**待本轮收尾结果** | `artifacts/v-r4/README.md` D-2 节、`artifacts/v-r4/logs/ac16-final-rab.log`；`artifacts/m-fix-rest/README.md` §1（`logs/final3-Rb.log` R-b 6 PASS/2 FAIL、`logs/final-all.log` R-a#2 FAIL；收尾只读定界：拖组结束 `pushStep` 于 `endGesture` 清空 redo，`logs/after-Rb5.log`） |
| B-2 | **AC-29 ① 副本组内连线跟随**：整组拖动副本时副本线不随成员移动、库端点不变 | **未关闭**；本轮未修（`m-fix-rest` 明确“未做代码修复”） | `artifacts/ac29-group-line/logs/verify-main-r3-final2.log`（27/3）、`payloads/main-drag-wire.json`；`artifacts/m-fix-rest/README.md` §3（`logs/final-ac29-drag.log` 线 `data` 前后均 404,374–804,374 不变，4 PASS/3 FAIL） |
| B-3 | **AC-29 复制主线（端点 / 一次撤销）**：Ctrl+V 副本线 `data.fromNodeId/toNodeId` 为 `null`；复制后**一次 Ctrl+Z** 不发请求、副本未撤销（Ctrl+C 提示计数本轮已 PASS） | **回归失败，未关闭**；copy-line-end 进行中，**待本轮收尾结果**；此前 §11.12.7/§11.14 记录的“复制主线 PASS（第 3 轮）”**待重验** | `artifacts/m-fix-rest/README.md` §2（`logs/final7-ac29-copy.log` 端点仍 `[null,null,…]`、`payloads/ac29-copy-undo-wire.json` `posts=[]`、库仍 2 组/4 形状/2 线；Ctrl+C `已复制 3 个对象` PASS）；对照 §11.12.7 第 2 条 |
| B-4 | **AC-29 ③ 撤销编组**：Ctrl+G 撤销须一次 `ungroup`+`remove` 只删组行、成员回顶层（不上文的“第 3 轮 FAIL”见下说明） | **已修待重验**：`n-ac29-c` 浏览器 9/9 已过，但当前源码未复跑、且本轮单元回归出现失败，**不写已独立通过** | `artifacts/n-ac29-c/README.md` §4（`logs/final-ac29c.log`、`final3-ac29c.log` 9/9；`payloads/final-ac29c-undo-wire.json`）；`artifacts/ac29-group-line/payloads/undo-undo-2-wire.json`（第 3 轮 FAIL 记录，修复前）；`artifacts/m-fix-rest/README.md` §7（当前源码 `boardActions.test.ts:381` `the members are detached before the group row is removed` 失败，`logs/final-unit.log`） |
| B-5 | **R5-N7**：拖动后选区残留 → 拖动后 Ctrl+Z 不可用 | 维持 §11.14.3 阻断；本轮有相反现场 | §11.14.3；`artifacts/ac29-group-line/payloads/main-undo-wire.json`；`artifacts/m-fix-rest/README.md` §2（`artifacts/c5-r5n7/logs/probe1-first-pass.log`：wire 发出但画布对象为空）；`artifacts/n-dragext/README.md` §0（本栈未复现）；`artifacts/n-esc/README.md` §3（Esc 分层使拖组后第一次 Esc 只清选区，直接影响该操作序列，**待重验**） |

说明：B-4 与 §11.14.3「AC-29 三项」中的第 ③ 项是同一条目——修复已提交工作区并有执行者 9/9 证据，但未在最终源码独立复跑，故按“待重验”记，不写通过；若本轮之后该修复与 B-3 的撤销链冲突（例如复制主线一次撤销把原组一并撤销），按 B-3 “待重验”处理，不提前改判。

### 11.16.3 已通过项（引用既有证据，本节不重跑）

| 项 | 状态 | 依据 |
| --- | --- | --- |
| AC-23 主路径（K1/K2b/K3/K4/K5/S3b/S4/X1/X2） | **approved**（独立，冻结树 `board.ts` md5 `981f6b9f…`；当时 D-2 未修） | `artifacts/v23-final2/README.md`、`logs/fix-20261211-062630/n8.log`（46/46）；§11.14.1 |
| AC-14 缩放手柄 | **PASS**（独立） | `artifacts/v-r4/logs/d1f-full.log` 27/27；§11.12.3 口径 |
| AC-16 主场景（分组/整组拖动/解组/一次 Ctrl+Z 回建新组/刷新） | **PASS**（独立） | `artifacts/v-r4/logs/ac16-final.log`；§11.14.3 |
| AC-20 / AC-3 | **PASS** | `artifacts/lead-ac/logs/ac20-ac3.log`、`payloads/ac20-ac3-checks.json`、`ac3-caret.json`；§11.11 |
| 回归 R0/R12/R13/R17/R29/R3 | **PASS**（独立，冻结树） | `artifacts/v-r4/logs/regress-final.log`、`probe-r17b.log` |
| AC-29 单对象副本粘贴/置顶/独立拖动，粘贴 +24 | **PASS** | `artifacts/d1v-final3/logs/a29.log` A1–A8、`artifacts/n-dragext/logs/ac29-final2.log`（AC-29 单副本拖动）；§11.8 |
| AC-29 ③ 撤销编组（一次 Ctrl+G 撤销 = `ungroup`+只删组行，成员回顶层） | **n-ac29-c 执行者 9/9 已过**；最终源码独立重验待做（见 B-4） | `artifacts/n-ac29-c/README.md` §4 |
| AC-29 复制主线 Ctrl+C 提示计数（组选中共 3 个对象） | **PASS**（本轮 `m-fix-rest` 执行者） | `artifacts/m-fix-rest/README.md` §2、`payloads/ac29-copy-toast.json` |
| AC-13 110% 等量拖动判据 | **PASS**（外部只读验证；旧 iter3 FAIL 不复现） | `artifacts/n-dragext/README.md` §2（`logs/ac13-final.log` 56/56） |
| Esc 分层（有选区先清选区、无选区再关闭、文本编辑 Esc 只结束编辑、关闭回原段落光标） | **PASS**（执行者真浏览器 14/14） | `artifacts/n-esc/README.md` §3（`logs/after.log`、`payloads/after-*.json`） |

代码指纹（2026-12-12 01:56 只读实测，`md5` / `shasum -a 256`）：

- `web/src/stores/board.ts` md5 **`e1bca102f5d35ccf629c70ccb7ab9bbe`**（sha256 前缀 `f06d03fa`）——已不是 AC-23 终验冻结值 `981f6b9f…`；按 §11.14.4 改判条件第 3 条，AC-23 K1/K3/K5 与 R0 **需在本轮改动定稿后重跑**，本轮内记为**待重验**，不提前改判 approved。
- `web/src/board/boardInteraction.ts` md5 **`ad9f12d841760d5951ed32e888b277a2`**（sha256 前缀 `89b08383`），**已不是 §11.15.7 的 `25446827…`**；本轮无子单改动该文件（`artifacts/m-fix-rest/README.md` §0）。
- 其余前端：`BoardStage.vue` md5 `9e13045b…`、`boardOps.ts` md5 `01ddddcd…`、`BoardEditor.vue` md5 `5ee33ca8…`（Esc 分层 + Ctrl+C 计数；`artifacts/m-fix-rest/README.md` §0 记为 `5ee33ca8…`）、`BoardCopyPaste.ts` md5 `802b4ab1…`（copy-line-end 改动，见 B-3）。

### 11.16.4 未验证项（单列，**不得写成通过**）

| # | 项 | 原因 | 依据 |
| --- | --- | --- | --- |
| U-1 | **AC-29 复制主线修正版**（副本线端点指向副本成员、复制后一次 Ctrl+Z 撤销全部副本） | copy-line-end 进行中，**待本轮收尾结果**；`m-fix-rest` 最终源码上两项 FAIL | `artifacts/m-fix-rest/README.md` §2；§11.12.7 第 2 条 |
| U-2 | **刷新后副本成员/线在画布上的位置** | `m-fix-rest` 未用 `n-dragext` 原驱动复跑，按 FAIL 登记；库位置正确、画布位置未验证到 PASS | `artifacts/m-fix-rest/README.md` §4 |
| U-3 | **AC-29 副本组行坐标随成员拖动** | `m-fix-rest` 观察组行 x/y 不随成员更新（事实，未修）；`n-dragext` 该项记“未通过”；产品口径未定 | `artifacts/m-fix-rest/README.md` §5（`logs/final-A.log`）；`artifacts/n-dragext/README.md` §3.2 |
| U-4 | **AC-29 拖动后 Ctrl+Z（R5-N7）** | 多方现场不一致（不发请求 / 发出但画布不重绘 / 本栈未复现），且 Esc 分层改变了操作序列；需统一脚本重测 | B-5 各行依据 |
| U-5 | **AC-23 在当前 `board.ts` 上的 K1/K3/K5 与 R0** | `board.ts` 已从冻结值变化；`c5-r5n7` 新驱动下 K1 出现失败（驱动未定性） | `docs/reviews/board-iter2-verified-facts.md` §2.1、`artifacts/c5-r5n7/logs/ac23.log` |
| U-6 | **AC-16 R-a/R-b 在最终源码上的独立重验** | rb-root 进行中，**待本轮收尾结果** | `artifacts/m-fix-rest/README.md` §7 |
| U-7 | **A-2**（拖动历史粒度：多帧 `transform` 是否合并为一个撤销步） | 维持未定，非缺陷结论 | `artifacts/d2-redo/README-r3.md` §5；§11.13.1 |
| U-8 | **单测默认套件在最终源码上的结果** | `m-fix-rest` 结束时 `run-tests.mjs` rc=1（`boardActions.test.ts:381` 失败）；本轮修复定稿后需重跑 | `artifacts/m-fix-rest/README.md` §7（`logs/final-unit.log`） |

> 待重验标注（本轮之后若 rb-root / copy-line-end 结果与已验收项冲突）：AC-29 复制主线（§11.12.7/§11.14.3 的 PASS 记录）、AC-29 ③（n-ac29-c 9/9）、AC-23 approved（冻结树）三项在本轮改动定稿后**一律待重验**，不在本节提前改判；重验结论由产品在后续追加节给出。

### 11.16.5 R5-N5 口径统一（裁决）

- **以 §11.15 为准**：R5-N5 **证据不一致，不能作为缺陷登记**，不列入已知缺陷、不排迭代 3 必修（§11.14.2 的“条件性存在、迭代 3 必修”**已撤销**）。R5-N5 不阻断发布（§11.15.4），原因（从“已知缺陷随交付”改为“证据不一致”）按 §11.15 表述。
- **保留（与 §11.15 一致，无需勘误）**：
  - §11.13.1 R5-N5 行中的事实部分——“n7 / v-r4 两处重开后 history 为空、`Ctrl+Z` 无请求”本身以 payload 为准（`artifacts/n7-ac16-undo/payloads/undo-again.json`、`artifacts/v-r4/payloads/ac16-a-esc-reopen.json`），§11.15.2 末条保留；
  - §11.13.3“R5-N5 不阻断”、§11.14.3 表中 R5-N5 行“不阻断”的结论保留；
  - §11.12.6 U-1 的“建议不阻断”（选项选择本身属历史记录）。
- **勘误（不一致处，以本节指向 §11.15 为准，原文保留不改）**：
  - 一行勘误：**§11.13.1 R5-N5 行“已知缺陷，迭代 3 必修”“须在交付说明写明”、§11.13.3“随交付的已知缺陷：R5-N5”、§11.13.4 P-2 接受项中的 R5-N5、§11.12.6 U-1 及其“已知缺陷/迭代 3 修”表述、§11.14.2 整节、§11.14.3 R5-N5 行“条件性存在，迭代 3 必修”、§11.14.4 改判条件第 4 条及 P-2 中“R5-N5（条件性）”、§11.14.5 R5-N5 行“条件性存在”与状态页摘要句——均以 §11.15 为准，不再引用旧口径**。§11.12.1/§11.12.2 中 AC-16 条目的“② R5-N5 已知缺陷”同样按此指向。
- 下游引用规则：交付说明与验收文档只采用 §11.15.4 的一句话表述；不写“R5-N5 仍存在”，也不写“重开后一律无请求”。若以后用**记录关闭前 `undo` 数**的同场景复现“关闭前有历史、重开后为空”，按 §11.15.2 重新登记（编号可沿用 R5-N5）。

### 11.16.6 本节采用的事实、假设与待决定

- **事实**：上文 B-1～B-5、已通过项、指纹均为引用既有 artifacts 或本时点只读实测；`m-fix-rest` 的 `final*` 日志是最终源码证据，`fix*` 只作调试用途。
- **假设（未验证，不写成事实）**：B-3 的“一次撤销不发请求”与 B-4 撤销链在真实 Ctrl+V 路径上的根因尚未定位；U-3 组行坐标是否需要随成员更新属产品口径问题，暂不扩范围。
- **待决定（交给负责人/用户，不在本节拍板）**：① 本轮 rb-root / copy-line-end 是否需要再排一轮（最多 2 次尝试已用 1 次）；② U-3 组行坐标的口径；③ 是否保持 P-1（修复后再发）。

## 11.17 2026-12-12 · 迭代 2 发布状态：依据 final-regress16 独立终验与本轮修复的更新（本轮修复进行中，未决项待回填）

> 判定人：张小龙（产品）。本节追加在 §11.16 之后，**只追加，不改 §0–§11.16 的任何文字**；与旧节冲突处以本节为准，并在 §11.17.3 逐条标明旧表述的失效方式。依据均为只读：`artifacts/final-regress16/README.md` §1–§5 及其 `logs/`、`payloads/`，`artifacts/{ac29c-inverse,r6-undo-key,m-fix-rest,copy2-endpoints}/README.md`。**本节未重跑任何用例、未改代码、未 commit。**
>
> 写作时点：本轮两项修复/定界 **fix-r-wire**（AC-29 复制一次撤销带线 + ① 线跟随）与 **ra-majority**（框内单击选中=`[]`、撤销回建组无组框）刚开始，结论未知，md5 还会变。因此本节只写「已确定事实 + 未决项」：涉及这两项的条目一律标「待回填 / 待定界」，**不写通过，也不写修复失败**。用户已选定 **P-1：修到通过再发布，不接受带已知缺陷发布**（§11.13.4）。

### 11.17.1 当前发布状态：**不可发布**

- **判定**：迭代 2 **不可发布**。用户选择 P-1，本轮未完成项在独立复验通过前不得发布。
- **已关闭项**：
  - **D-2 R-b**（AC-16 严格序列：两次重做分别为拖动与解组两个独立步、第二次有 `ungroup`）：final-regress16 `logs/d2-rb-run1.log` `SUMMARY {"d2":9,"fail":0}`，**PASS**；§11.16 B-1 关闭。
  - **AC-29 ③ 撤销编组**（一次 Ctrl+Z = `ungroup`+`remove`+`undoRemove`，只删组行、成员回顶层）：final-regress16 `logs/ac29-c-run1.log` 6/6、`logs/unit-run2.log`（`boardActions` 通过），**PASS**；§11.16 B-4 关闭。
- **仍阻断（均待本轮 fix-r-wire 结果回填，修复定否前不作成败定论）**：
  - **AC-29 复制主线（带线）**：带线粘贴后一次 Ctrl+Z 无请求、副本未撤销（final-regress16 9/10，唯一 FAIL）；同一 md5 上无连线场景的复制撤销已 PASS（`artifacts/r6-undo-key/README.md` §3，12/12），因此阻断范围限于**带线**粘贴。
  - **AC-29 ① 副本内线跟随**：拖动副本组后副本线端点不变（wire 无 `updateData`，store 端点仍为负 client id）。
- **已知缺陷 / 待产品处理（非本轮阻断，按用户 P-1 不随缺陷发布）**：
  - **R-a 撤销回建组后画布无组框**：库行/父链/键盘序列正确，画布上该组无可见框（`logs/raycard-run4.log`、`logs/raCanvas-run1.log`）；ra-majority 定界中。
  - **框内单击选中为空 + 单对象粘贴场景未达成**：同一盘按成员框内按下得到 `selection=[]`，单对象粘贴因此复制了 2 个而非 1 个（`logs/ra2diag-run2.log`、`logs/core-r29sel-run3.log`）；ra-majority 定界中，产品初步裁定见 §11.17.6。
  - **AC-23 在当前 md5 上的 K1/K3/K5**：已按 §11.14.4 第 3 条在 final-regress16 被测 md5 上重跑 **24/24 PASS**（`logs/ac23-run2.log`，run1 的 FAIL 为探针口径误判）；本轮后续修复将再次改动 `board.ts`，**定稿后仍需再跑**（待回填）。
- **R5 相关**：R5-N5 按 §11.15/§11.16.5（证据不一致，不登记缺陷、不阻断）；R5-N7 历史阻断以 §11.16.2 B-5 与 §11.14.3 为准（§11.15 不涉及 R5-N7），final-regress16 选择工具口径 6/6 PASS 见 §11.17.2 第 10 行，B-5 是否据此关闭待回填（§11.17.5 F-7）。

### 11.17.2 逐项验收结论表（引用 final-regress16 日志，不重跑）

被测指纹：final-regress16 全量浏览器项运行在 `web/src/stores/board.ts` md5 `846d71d5…` 上，开跑/结束 `diff` 逐行相同（`logs/md5-run-start-041936.txt` 与 `logs/md5-run-end-final.txt`），见 §11.17.4。

| # | 项 | 结论 | 依据（final-regress16，除注明外） |
| --- | --- | --- | --- |
| 1 | D-2 R-a（AC-16 R-a 严格序列） | **FAIL（仅「撤销回建组后画布无组框」一项）**；库/wire 序列 PASS | `logs/d2-a-run1.log`、`logs/raycard-run4.log`、`logs/raCanvas-run1.log`、`payloads/raycard-r4-facts.json`；修/不改判待 ra-majority |
| 2 | D-2 R-b（AC-16 R-b 严格序列） | **PASS 9/9** | `logs/d2-rb-run1.log` |
| 3 | AC-29 ③ 撤销编组（浏览器 + 单测） | **PASS** | `logs/ac29-c-run1.log`（6/6）、`logs/unit-run2.log`（`boardActions tests: passed`） |
| 4 | AC-29 复制主线（A+B+线，真实 Ctrl+C/V） | **FAIL 9/10**：仅「一次 Ctrl+Z 移除副本」FAIL；端点指向副本成员、原件不动、刷新保持等 PASS | `logs/ac29-copy-run1.log`（`FACT history after paste (copy) {"undo":[],"redo":0}`、wire `[]`）、`payloads/ac29-run1-copy-*.json`；**待 fix-r-wire** |
| 5 | AC-29 ① 副本内线跟随（copy → 选择工具 → 拖副本组） | **FAIL**：副本成员落库移动，副本线无 `updateData`，store 端点仍 `-1805752002/-1128122003`、`(484,374)→(724,374)` 不变；已排除驱动切工具问题 | `logs/ac29-drag-sel-run1.log`、`logs/ac29-drag-run1.log`、`logs/storeLine-run1.log`、`payloads/ac29-run1-copy-drag*.json`；**待 fix-r-wire** |
| 6 | AC-23 K1/K3/K5（含撤销→重做同一行、工具栏重做、Esc 同页重开后可选中 8 手柄） | **PASS 24/24** | `logs/ac23-run2.log`（run1 为探针口径误判，保留） |
| 7 | R0 拖放撤销/重做 | **PASS 5/5** | `logs/core-r0-run2.log` |
| 8 | 单对象粘贴 | **场景未达成 FAIL**：按下成员后 `selection=[]`，Ctrl+C 提示「已复制 2 个对象」，粘贴 2 份副本；粘贴请求/落库本身正常。不据此判粘贴功能缺陷 | `logs/core-r29sel-run1..3.log`（三次一致，run3 为末次）、`payloads/core-r29sel-*`；**待 ra-majority** |
| 9 | 无连线多选粘贴（A+B） | **PASS 7/7** | `logs/core-r5-run1.log` |
| 10 | R5-N7（A+B+线 → Ctrl+A → Ctrl+G → 拖组 → 不点空白 Ctrl+Z） | **PASS（选择工具口径）6/6**；原跑「连线」工具下拖不动为驱动口径 | `logs/r5n7-sel-run1.log`、`logs/r5n7-run1.log`、`logs/dragHit-run2.log` |
| 11 | Esc 分层 | **PASS 13/13** | `logs/esc-run4.log` |
| 12 | Ctrl+G 干净板（3 块 A+B + 3 块 A+B+线） | **PASS**：6 板每板恰好 1 条 200 `insert,group`；线板线端点写成行号 | `logs/g-run1.log`（21/21） |
| 13 | 连线工具按下是否能建线（§3b 核查） | **可建线**：`hit:[]` 仍产生 create，线 wire `insert,updateData,updateData` 并落库 → copy2-endpoints §3b「线工具按下不收事件」在本版**不成立** | `logs/ac29-copy-run1.log`、`logs/ac29-drag-sel-run1.log`（`FACT line tool press ... "created":1`）、`logs/g-run1.log` |
| 14 | 静态：单测 / tsc / build | 单测 **rc=1**，唯一失败 `src/board/copy2LineTool.ts`（有意红灯，旧 `addNode` 路径不写端点的根因证据；真实路径 `copy2LineEnds.test.ts` 通过）；**tsc rc=0、build rc=0** | `logs/unit-run2.log`、`logs/tsc-run1.log`、`logs/build-run1.log`；`artifacts/copy2-endpoints/README.md` §1/§4 |

> 引用说明：r6-undo-key（`board.ts` 846d71d5…）的「无连线复制 12/12、新建拖动撤销 6/6、R-b 9/9」只作上述条目的同 md5 佐证（`artifacts/r6-undo-key/README.md` §3），不替代带线项结论；ac29c-inverse（`board.ts` bb5e0e76…）、m-fix-rest（`board.ts` e1bca102…）是更早 md5 上的执行者结论，本节只引用不重判，当前状态以 final-regress16 为准。

### 11.17.3 新确认的闭合口径（取代/限定旧节表述）

1. **copy2-endpoints §3b「连线工具按下不收事件」在本版不成立。** 事实：同一 md5 上连线工具按下时 Konva 命中链为空，但线可创建——final-regress16 `logs/g-run1.log` 三块线板均记录线 create（`[[200,["insert","updateData","updateData"]]]`，线行端点 159/160、166/167、171/172），`logs/ac29-copy-run1.log` 与 `logs/ac29-drag-sel-run1.log` 记录 `created":1`。因此：
   - `artifacts/copy2-endpoints/README.md` §3b、§5「待接手」的 §3b 项（及 README §1 第 2 条、§2 说明的「浏览器画不出线、无 create」观察）**已失效为「当前版本事实」**，仅保留为其当时 md5 上的历史观察；
   - `artifacts/r6-undo-key/README.md` §3 第 3 条「A+B+线：BLOCKED（§3b）」、`board.ts` 846d71d5… 上「有连线部分 BLOCKED」的表述、final-regress16 §4「r6 的『有连线部分 BLOCKED』」一行所描述的 BLOCKED 原因，**自本节起不适用**：本版线可创建，AC-29 ① 判 FAIL（跟随未计算）而非 BLOCKED，AC-29 复制主线按 §11.17.2 第 4 行判。
   - 连带：r6-undo-key §3 第 3 条「需 §3b 修好后再验」不再成立——带线复制撤销直接在当前 md5 上可验，结果见 §11.17.2 第 4 行。
   - 说明：§3b 现象为何消失（驱动/环境差异还是其他改动）未定界；本节只登记「本版可复现建线」这一事实，不把它写成已定位的根因结论。
2. **R5-N5 以 §11.15 为准**（§11.16.5 维持）：证据不一致，不登记为缺陷、不阻断、不进迭代 3 必修。§11.13.1/§11.14.2/§11.14.3 中「迭代 3 必修」等旧口径不变更原文，引用时按 §11.15 执行。final-regress16 未新增 R5-N5 同场景证据，本节不重判。
3. **R5-N7**：§11.15 不涉及 R5-N7；历史阻断以 §11.16.2 B-5、§11.14.3 为准。final-regress16 在选择工具口径下 6/6 PASS（`logs/r5n7-sel-run1.log`），原 `logs/r5n7-run1.log` 的失败为驱动在「连线」工具下拖动所致（`logs/dragHit-run2.log` 对照），是否据此把 B-5 记为已关闭，**待本轮定稿与负责人确认后回填**（本节不提前写通过）。
4. **AC-23 在 846d71d5… 上的重跑**：§11.16.3 的「待重验」已由 `logs/ac23-run2.log` 24/24 满足；但本轮 fix-r-wire/ra-majority 若改动 `board.ts`，须再按 §11.14.4 第 3 条重跑（待回填）。

### 11.17.4 代码指纹（final-regress16 被测版本）

来源：`artifacts/final-regress16/logs/md5-run-start-041936.txt`（2026-12-12 04:19:36）；结束快照 `logs/md5-run-end-final.txt`（05:12）与之逐行相同（README §1 `MD5_SAME`）。浏览器项全部落在下列 md5 上。

| 文件 | md5（被测版本） | 相对 §11.16.3 登记值 |
| --- | --- | --- |
| `web/src/stores/board.ts` | `846d71d5b1d14d1d9e5cf4c852e928bb` | 已变（§11.16.3 为 `e1bca102…`；AC-23 终验冻结值为 `981f6b9f…`） |
| `web/src/board/BoardEditor.vue` | `638fa179c004f179db5d43f8b3b0ed6d` | 已变（§11.16.3 为 `5ee33ca8…`） |
| `web/src/board/BoardCopyPaste.ts` | `802b4ab1f94c01f841bae07e5e6795d9` | 同 |
| `web/src/board/BoardStage.vue` | `9e13045b7f6720fb178e301746ead75c` | 同 |
| `web/src/board/boardInteraction.ts` | `ad9f12d841760d5951ed32e888b277a2` | 同 |
| `web/src/board/boardOps.ts` | `01ddddcdcb0876e73ac181da236ba016` | 同 |
| `web/src/board/boardLineCreate.ts` | `c6bc00eacd8710706c201b5345617710` | 同 |
| `web/src/board/boardModel.ts` | `4649aed95c08204aa9944820e13e5586` | 未变 |
| `web/src/board/copy2LineTool.ts` | `fbbfa89dabd2b7690b19b75903929f43` | 有意红灯用例，未变 |
| `web/scripts/run-tests.mjs` | `aba9a174d7eec5f097ee83b2623e47b6` | 未变 |
| `src/main/java/com/zhixu/kb/board/BoardService.java` | `91b2a503f0b66055781c0d995d3c289c` | 未变 |
| `src/main/java/com/zhixu/kb/board/BoardCollabService.java` | `f6335c87a40772e5f3b0f850ef828db8` | 未变 |
| `src/main/resources/schema.sql` | `2564806a3e7113eec28f6dac27f66168` | 未变 |

> 后端运行物为 `target/knowledge-base-2.0.0.jar`（12-11 06:16 构建，与上述 Java 源码一致；此条引自 final-regress16 README §1，本表未重新解包核对）。写作时点只读抽查 `board.ts` 已为 `3a1a1fd4…`，属并行修复中的中间态，**不作为任何结论的指纹**；本轮定稿后的新 md5 由负责人补充，届时另追加指纹行。

### 11.17.5 待回填条目（修复/定界结果出来前不得写通过）

| # | 待回填项 | 当前已知事实 | 回填来源 | 回填后要改的条目 |
| --- | --- | --- | --- | --- |
| F-1 | AC-29 复制主线（带线）一次 Ctrl+Z | 846d71d5… 上 9/10，undo=`[]` | fix-r-wire README/日志（新 md5），另需独立复验 | §11.17.1 阻断项、§11.17.2 第 4 行、U-1 |
| F-2 | AC-29 ① 副本线跟随 | 846d71d5… 上 wire 无 `updateData`、store 端点负 client id | fix-r-wire | §11.17.1 阻断项、§11.17.2 第 5 行、B-2 |
| F-3 | R-a 撤销回建组画布组框 | 库/父链正确，但回建组后 store 选区为空（`raycard-run4` `clickMember {"selection":[]}`）、画布无组框；按 §11.17.6 应保持组选中并显示框（§11.12.2 board.md:1250），若 ra-majority 确认选区未回到组即写 FAIL | ra-majority 定界的选区/命中对照；若修，修复与复验结果 | §11.17.2 第 1 行、§11.17.6 裁定 |
| F-4 | 框内单击选中=`[]` 与单对象粘贴 | 三次复跑 `selection=[]`，复制 2 个 | ra-majority（含「未选中组是否应有组框」对照） | §11.17.2 第 1/8 行、§11.17.6 |
| F-5 | final-regress16 之后的新代码指纹 | 写作时 `board.ts` 中间态 `3a1a1fd4…` | 本轮定稿 `tree.sh` 输出 | §11.17.4 新表 |
| F-6 | AC-23 K1/K3/K5 与 R0 在定稿 md5 上重跑 | 846d71d5… 上 24/24、5/5 | 定稿后的独立复验 | §11.17.1/§11.17.2 |
| F-7 | R5-N7 能否据 final-regress16 关闭 B-5 | 选择工具口径 6/6 | 负责人确认 | §11.17.3 第 3 条 |
| F-8 | 静态三项在定稿 md5 上的结果 | 846d71d5… 上 unit rc=1（仅有意红灯）、tsc/build rc=0 | 定稿后重跑 | §11.17.2 第 14 行 |

> 以上 F-1～F-8 的回填见 §11.18（第 1～8 条）。

### 11.17.6 产品初步裁定：「未选中组不显示组框」是否缺陷

- **既有验收口径（不改更早原文）**：§11.12.2（board.md:1250）规定「撤销回建组后画布（BoardStage props）与库一致：一个 8 手柄框包住两成员」。本次修订 2026-12-12 第二次尝试：§11.17.6 初版「未选中组不显示组框不是缺陷」的表述**与 1250 冲突，作废**，不作为覆盖 1250 的结论。
- **本次裁定（条件式）**：**撤销回建组应保持组被选中并显示组框**（按 1250 口径）。裁定依据为该既有验收口径，不再以 AC-16 原文「未选中时不要求框」反推「撤销后无框可接受」。
- **final-regress16 的事实（只读引用）**：撤销回建组后库行/父链正确，但编辑器 store 选区为空——`artifacts/final-regress16/logs/raycard-run4.log` 的 `FACT undo` 段记录回建组后 `clickMember {"selection":[]}`，`artifacts/final-regress16/logs/ra2diag-run2.log` 记录框内按下 `selection=[]`（README §2.1/§4 同述）；画布上该组无框（`logs/raycard-run4.log`、`logs/raCanvas-run1.log`）。即：撤销后选区没有回到该组，组框因此不显示。
- **是否缺陷**：**若 ra-majority 确认选区未回到组（撤销后 store 选区为空、未被组选中），按产品缺陷登记，F-3 写 FAIL**（对照 1250 的「撤销后组被选中并显示 8 手柄框」）；F-3 当前仍为待回填（§11.17.5），本节不提前写 FAIL。
- **待定界**：选区未回到组是撤销路径未恢复选区，还是框内单击/命中（`selection=[]`）导致随后选不中组，由 ra-majority 给出对照；结论回来前 F-3 不写通过也不写失败定论。`web/src/board/BoardStage.vue:1513` 的 `outline-*` 只对 `selectedNodes` 绘制，是「选区为空 → 无框」的机制说明，不作为「无框可接受」的依据。
- 本节不涉及「框内单击选中=`[]`」在非撤销场景下是否为缺陷的结论；该项待 ra-majority 给出对照事实后另行裁定。

### 11.17.7 假设与待负责人/用户决定

- **假设（未验证）**：AC-29 复制主线「一次 Ctrl+Z 无请求」与 fix-r-wire 修改的历史/撤销链相关；框内单击 `selection=[]` 与 ra-majority 正在定界的命中/选区路径相关。均在结果出来前不作为事实引用。
- **负责人已定（非待决）**：fix-r-wire / ra-majority 定稿后**必须再独立终验**，不另作取舍。
- **待决定**：① R5-N7 的 B-5 是否据 final-regress16 关闭（F-7）；② ra-majority 若证明撤销后选区未回到组，F-3 的修复是否纳入本轮（与 fix-r-wire 的 `board.ts` 改动同批定稿）。
## 11.18 2026-12-12 · 迭代 2 产品验收回填（F-1～F-8）与发布判定：R-a 已解，AC-12 框选 / Space 平移回归阻断，待 r9

> 判定人：张小龙（产品）。本节**只追加**在 §11.17 之后；§11.17 及更早原文不改，仅 §11.17.5 末加了一行指针。依据全部只读：`artifacts/final-verify-r7/README.md`、`artifacts/final-verify-r8/README.md` 及各自 `logs/`、`payloads/`、`checks/`；`artifacts/ra-select-fix2/README.md`、`artifacts/ra-majority/README.md`、`artifacts/unit-green-final/README.md`。**本节未重跑用例、未改源码/测试、未 commit。**
>
> 用户口径不变：**P-1 修到通过再发布，不接受带已知缺陷发布**（§11.13.4）。用户已选 P-1；§11.13.4 的 P-2 不在本次考虑范围。

### 11.18.1 发布判定：**不可发布**

- **结论：迭代 2 不可发布。** R-a 已解（§11.18.2 第 3 条），但独立终验 final-verify-r8 发现 **AC-12 框选与 Space 平移在空画布按下后整体失效**（final-verify-r8 §2.3/§3.1/§5），3 块干净新板一致复现，属 ra-select-fix2 引入的 P0 回归。负责人已派 **r9-ra-hit-fix** 修；**修好后须由 r9 独立终验**通过才可能改判。
- **范围变化（须让负责人知悉）**：AC-12 框选 / Space 平移**不在原 P-1 已列缺陷清单内**，是修复 R-a 过程中新引入的回归；按用户 P-1（不接受带已知缺陷发布）同样阻断，不因“原清单未列”放行。
- **改判条件**：① r9 修复后，独立终验在同一 md5 上 AC-12（≥3 块干净新板：全包含 2 形、只包含 1 形、遮挡 1 形）与 Space 平移（视图位移 = 拖动量、对象不动）PASS；② R-a 主序列、整组拖动、单对象粘贴、110% 多选拖动不回归；③ AC-29 复制主线与 ①、R5-N7、Ctrl+G 6 板（含 `A+B+line#2`）在 r9 md5 上复跑（ra-select-fix2 改了 `BoardStage.vue` / `boardInteraction.ts`，r7 的 AC-29 / R5-N7 证据不能无保留沿用）；④ AC-23 K1/K3/K5、R0 在 r9 md5 上复跑（若 `board.ts` 变化，按 §11.14.4 第 3 条必须重跑）；⑤ 产品（本节之后）追加复核。r9 完成前，本判定保持“不可发布”。
- **r9 状态**：本节落盘时 r9 尚未完成/未出 README；若其后 r9 README 为 approved 且覆盖上述条目，按 r9 结论改判由产品另节追加，本节不预写通过。

### 11.18.2 F-1～F-8 回填

**第 1 条 · F-1 AC-29 复制主线（A+B+线，真实 Ctrl+C/V，一次 Ctrl+Z）→ PASS（r7 证据；r8 BLOCKED 不改判）**
- 依据：`artifacts/final-verify-r7/logs/ac29-copy-r2.log`（`SUMMARY pass 15 fail 0`）。一次 Ctrl+Z 一批 200：`ungroup, remove(139), undoRemove(142/141/140/139)`；副本组 139 + 成员 140/141 + 线 142 全部撤销，原件 135–138 不动；重开后一致。历史 `undo 2→3`，粘贴步为单独一步（§11.9.2 口径 5）。
- 指纹：`board.ts f1f43ec4…`、`BoardCopyPaste.ts 802b4ab1…`、`BoardStage.vue 9e13045b…`、`boardInteraction.ts ad9f12d8…`（r7 开跑 = 07:29:48 结束逐行相同，`logs/md5-run-start-061157.txt` / `md5-run-end-072948.txt`）。
- 本版是否可沿用：final-verify-r8 因画线驱动未创建而 BLOCKED（`logs/g1-*`、`g2-*`；`payloads/linecheck.json` 证连线本身正常）。r8 的 `board.ts`（f1f43ec4…）与 `BoardCopyPaste.ts`（802b4ab1…）未变；但 ra-select-fix2 **改了** `BoardStage.vue`、`boardInteraction.ts`，AC-29 路径触及这两个文件，**严格说不能把 r7 的 AC-29 结论无保留沿用**。本节：复制主线结论按 r7 记 **PASS（r7 证据）**，同时 **r9 必须复跑 AC-29 复制主线与 ①**（§11.18.1 改判条件③）；r9 未复跑前不据此放行发布。

**第 2 条 · F-2 AC-29 ① 副本内线跟随（拖副本组）→ PASS（拖动跟随）；粘贴后线端缺口为已知缺口，产品建议：迭代 3 P1，不阻断**
- 依据：`artifacts/final-verify-r7/logs/ac29-drag-r2.log`（8/9；唯一 FAIL 是“严格 +60/+40 平移”的旧判据，不适用）、`payloads/ac29-r2-drag.json`：拖副本 +60/+40 后 wire 命名线行 `updateData`，库/store 线端 `(544,412.91)(784,413.73)`、`[148,149]`，两端落在副本成员框边（负责人口径），重开保持。
- 已知缺口：`artifacts/final-verify-r7/logs/ac29-edges-r2.log`、`payloads/ac29-r2-edges.json`：**粘贴后未拖动时**库/store 线端仍为原件坐标 `(484,374)(724,374)`，行号已指向副本 160/161；拖动后被拉正。
- 产品判断与建议：缺口只在“粘贴后、拖动前”的线端坐标；视觉线连接关系已指向副本、一把拖动即拉正、失败不误报，用户可完成复制连线这一用户动作（AC-29 判据“副本存在且独立”满足）。**建议：迭代 3 P1 修复**（`BoardCopyPaste` 粘贴时按副本成员框重算端点），**不阻断**本次；若 r9 同时改动粘贴路径，应顺带修复并补断言。是否改为“本轮修”留负责人决定（§11.18.5）。
- 与 F-1 相同的 r9 复跑要求适用。

**第 3 条 · F-3 R-a 撤销回建组后选中组 + 8 手柄组框 → PASS（R-a 修复已解，r8 独立确认）**
- 执行者证据（ra-select-fix2）：`artifacts/ra-select-fix2/logs/ra-main-082357.log`、`ra-main-082929.log`、`ra-main-final-084524.log`（主序列：`selectionIsGroup=true`、outline `outline-g1-…` 300,300 560×100、`eightHandles=true`、GET 组行 + 成员 parent）、`ra-min-drag-final-084606.log` / `ra-main-b-085302.log`（整组拖动落库）。
- 独立终验（final-verify-r8，定稿 md5，首尾 `MD5_SAME`）：`artifacts/final-verify-r8/logs/ra-final4-093325.log`、`payloads/ra-final4-undo1.json/undo2.json`：Ctrl+G → 拖组 → Ctrl+Shift+G → 一次 Ctrl+Z 后组行 210、成员 parent 210、**store 选区 = stage 选区 = 组**、outline 组框、8 手柄；撤销后再点成员仍是组（`memberNotIndividuallySelectable`：单击成员不单独选中）；Ctrl+Shift+Z 回解组（无框、无组选中、成员回根，§11.12.2 board.md:1266）；再 Ctrl+Z 回组（新组行 211、成员 parent 211、组被选中、框 + 8 手柄）；GET/库一致。整组拖动专项 `payloads/ra-final4-drag-from-member.json` PASS（成员 +60/+40、wire 两组 `transform`、选区仍为组）。
- 结论：按 §11.17.6 口径 **F-3 = PASS**；R-a 从 final-verify-r7 的阻断中关闭。
- 遗留（不判 R-a 失败）：组行/组框矩形不随成员坐标更新（r8 §3.2：成员 340/330–900/430 时组行仍 300,300 560×100，画布框 = 库组行、成员 = 库成员）。归入 §11.18.3 已知缺口。
- 注意：ra-select-fix2 自建驱动在回归段出现 AC-12 FAIL + 页面崩溃（`ra-regress-main-085*.log`），本产品负责人不据执行者驱动失败判产品，以 r8 独立终验为准（r8 判 AC-12 FAIL，见 §11.18.4）。

**第 4 条 · F-4 框内单击选中为空 → 非产品缺陷（0/108）；单对象粘贴 PASS 收口**
- ra-majority：`artifacts/ra-majority/README.md` §2（`logs/press-run1.log`、`payloads/press-run1-all.json`）：3 块干净板 × 6 轮 108 次框内按下全部选中，判驱动/环境，不判产品缺陷。
- 独立确认：final-verify-r7 `logs/d2-ra-run3.log` 按成员框内 → `sel ["g1-…"]`；final-verify-r8 `logs/ra-final4-093325.log` 撤销后点成员仍为组。
- 单对象粘贴：final-verify-r7 `logs/core-r4.log`（`已复制 1 个对象`、粘贴一批 `insert` 无 group、副本 +24/+24、原件不动、重开 3 形一致）；final-verify-r8 `logs/pan-esc-091407.log` + `payloads/single-paste-main.json`（拖副本只动副本）在同一新 md5 上 **PASS**。→ F-4 收口。

**第 5 条 · F-5 新代码指纹（ra-select-fix2 定稿 = final-verify-r8 被测；首尾 MD5_SAME）**
- 来源：`artifacts/final-verify-r8/logs/md5-start-085426.txt` 与 `md5-end-093207.txt`（`diff` 空），与 ra-select-fix2 README 定稿 md5 一致；r8 README §1 全量。

| 文件 | md5（r8 开 = 收） | 相对 r7 |
| --- | --- | --- |
| `web/src/stores/board.ts` | `f1f43ec43f1b1330afe3ae107273be43` | 同 |
| `web/src/board/BoardStage.vue` | `e5984d6f2f1fb6b36e433ec2b509fa07` | 已变（r7 `9e13045b…`） |
| `web/src/board/boardInteraction.ts` | `2bfaa4042f89edddba12fed0e1396333` | 已变（r7 `ad9f12d8…`） |
| `web/src/board/BoardEditor.vue` | `bb1b7827a48b52f6b5d953e3669d5cb7` | 已变（r7 `638fa179…`） |
| `web/src/board/BoardCopyPaste.ts` | `802b4ab1f94c01f841bae07e5e6795d9` | 同 |
| `web/src/board/boardOps.ts` / `boardLineCreate.ts` / `boardModel.ts` | `01ddddcd…` / `c6bc00ea…` / `4649aed9…` | 同 |
| `web/src/board/copy2LineTool.ts` | `b8f832ab811a146c9cd3aca09e5cdb04`（unit-green-final 合规断言） | 同 |
| `web/scripts/run-tests.mjs` | `8ec6e0528c6d401a206ef1ab96501698` | 同 |
| `src/main/java/…/BoardService.java` / `BoardCollabService.java` | `91b2a503…` / `f6335c87…` | 同 |
| `src/main/resources/schema.sql` | `2564806a3e7113eec28f6dac27f66168` | 同 |

> r8 的浏览器结果即在此指纹上取得。r9 修复若改动上述任何文件，须以 r9 的 `tree.sh`/md5 首尾为准另立指纹行；本节不把 r9 结果预挂在本表上。

**第 6 条 · F-6 AC-23 K1/K3/K5 与 R0**
- AC-23（r8 指纹：`board.ts` f1f43ec4… 同 r7）：`artifacts/final-verify-r7/logs/ac23-r1.log`（K1：撤销 `undoRemove` → 重做 `tryRestore` 同一行 163、同位置；K3：redo 按钮 enabled →`tryRestore` 同一行 164）、`logs/ac23-k5-r11.log`（6/6：画完立即可撤销、Esc→选区清空→再 Esc 关闭→同页重开→`undoRemove`→`tryRestore` 同一行 211、可选中 8 手柄）。**PASS**。
- R0（`artifacts/final-verify-r7/logs/core-r2.log`、`core-r4.log`）：拖 A 300,300→350,340，一次 Ctrl+Z 回 300,300 **PASS**；**第二次 Ctrl+Z wire `[]`、历史 `undo 0 / redo [transform]`，B（新建对象）不在可撤销栈**。与 K5“画完立即可撤销”对照，说明**同一板内第二块及之后经 UI 新建的对象（或依赖种子新建的对象）未进入撤销栈**。
- 产品裁定（按 F-16“一次用户动作 = 一步”与 AC-23“新建 → Ctrl+Z 消失”）：用户动作“新建 B”应当是一步、可被 Ctrl+Z 撤销，且须位于拖动 A 之前（先新建后拖动 → 第一次 Ctrl+Z 应撤销拖动，第二次应撤销新建 B）。PRD 的 F-16（board.md:172）只是粒度声明，AC-23（board.md:237）只覆盖“新建后立即撤销”，**均未写明“拖动已有对象后新建的对象撤销顺序”**，所以此处 **需用户决定**：
  - 选项 A（建议）：**判为缺陷，本轮修**。理由：用户完成“新建”这一单独动作后按 Ctrl+Z，预期撤销该动作；不撤销会让用户误以为撤销无效或撤销了别的东西，违反 F-16 一步原则的可观察结果。若计入本轮阻断，则发布判定不变（已不可发布），由 r9 或另派一并修。
  - 选项 B：**不阻断，登记为已知缺口，迭代 3 P1**。理由：R0 主路径（拖动撤销）与 AC-23 原文（新建后立即撤销）已 PASS，影响面是“先拖动再新建”的组合顺序。与用户 P-1“不接受带已知缺陷发布”冲突，选 B 需用户明确书面接受。
  - 建议：A。无论选 A/B，本项都不改变本次“不可发布”结论。

**第 7 条 · F-7 R5-N7 → B-5 关闭**
- 依据：`artifacts/final-verify-r7/logs/r5n7-r2.log`（选择工具口径 `SUMMARY pass 6 fail 0`）：A+Shift+B+Shift+线 → Ctrl+G 组 218 → 拖 A +60/+40（wire `transform,updateData,transform,updateData`）→ 选区仍为组 → 不点空白直接 Ctrl+Z → `transform,transform`，A/B 回 300/300、700/300，组仍在。`r5n7-r1.log` 的失败为驱动（Ctrl+A 未选全 3 个），不计产品。
- 结论：**B-5 关闭**；§11.16.2 B-5、§11.17.3 第 3 条“待回填 B-5”以本条为准（不改原文）。r8 未重跑该序列（boardInteraction 已变），并入 §11.18.1 改判条件②的“其余回归”中由 r9 一并确认。

**第 8 条 · F-8 静态三项 → PASS**
- `artifacts/unit-green-final/README.md`：`node scripts/run-tests.mjs` 15/15 rc=0（`logs/unit-after.log`）、`npx vue-tsc --noEmit` rc=0（`logs/tsc.log`）、`npm run build` rc=0（`logs/build.log`）；`copy2LineTool.ts` 已由“有意红灯”改为合规断言（旧路径断言其不写端点 + `insertLine` 正向断言端点落库；变异验证换回旧路径即红，`logs/mutation-oldpath.log`）。
- 新指纹上独立复跑：final-verify-r8 `checks/run-tests-final.log`（`ok 15 test file(s)`、`run-tests rc=0`）、`checks/typecheck-final.log`（`typecheck rc=0`）、`checks/build-final.log`（`build rc=0`，仅 chunk 体积提示）；r8 §2.4。→ **PASS**。单测不覆盖“空画布原生 pointerdown”整链，故不抵消 AC-12/Space 的浏览器 FAIL。

### 11.18.3 已知缺口逐条：是否阻断

| # | 已知缺口 | 是否阻断 | 理由 | PRD 条目 |
| --- | --- | --- | --- | --- |
| G-1 | 粘贴后未拖动时线端仍为原件坐标（拖动后拉正） | **不阻断** | 线连接副本行号正确、一把拖动即拉正、库/store 一致、原件不动；用户动作可完成。**建议迭代 3 P1** | AC-29（F-22）；§11.18.2 第 2 条 |
| G-2 | 拖动已有对象后新建的对象（R0 第二次 Ctrl+Z）不在撤销栈 | **待用户决定**；选 A 则阻断本轮、选 B 则不阻断（与 P-1 冲突需书面接受） | 违反“一次用户动作=一步”的可观察结果；AC-23 原文只覆盖新建后立即撤销 | F-16（board.md:172）、AC-23（board.md:237）；§11.18.2 第 6 条 |
| G-3 | Esc 文本编辑层未验证（dblclick 文本形未打开文本编辑器，`esc-r3.log`） | **不阻断**（r9 复验前维持） | 选区/关闭两层 PASS（r8 `pan-esc-091407.log`）；文本编辑层未触发属未验证，不是已观察到的缺陷；本次发布须在交付说明写明“未验证” | AC-3（F-2）Esc 分层 |
| G-4 | Ctrl+G A+B+line#2 无请求（r7 `g-r2.log` 5/6） | **不阻断（暂）**，但须 r9 同一 md5 复跑 6 板确认 | r7 该板在 ra-select-fix 改动 boardInteraction 中途构造，不排除源码中途变化；r8 因驱动画线未创建 BLOCKED（连线本身 `linecheck` PASS）；未在定稿 md5 上复现 | AC-16（F-10）、R5-N7 |
| G-5 | R-a#2：组选中后再次 Ctrl+G 无请求、随后重做无请求；新板 Ctrl+A→Ctrl+G→解组→重做无请求 | **不阻断（登记）**，建议迭代 3 P1 复验 | final-verify-r7 记录为待产品定位，同属 boardInteraction 组选区过滤/重做区域；未在 r8 定稿 md5 上复现 | AC-16、AC-23（重做路径） |
| G-6 | 组行 / 组框矩形不随成员坐标更新（r8 §3.2） | **不阻断**（R-a 范围内），迭代 3 定口径 | 画布可见框 = 库组行，成员 = 库成员，画布与库一致；组框在手柄/选中可用时不误导操作 | §11.16.4 U-3；§11.12.2 |
| G-7 | AC-3 退出后正文光标位置 | **不阻断**（沿用既有口径） | 历史 §11.x 记为不阻塞、迭代 3 回归；本次未新增证据 | AC-3 光标部分 |

### 11.18.4 新阻断：AC-12 框选 / Space 平移回归（B-AC12）

- **事实（final-verify-r8 独立终验，只读引用）**：
  - AC-12：3 块干净新板（55/56/57），空白处真实 pointerdown → 8 段 move → up 后 `selection=[]`、无 writes（`logs/ac12clean-092849.log`、`payloads/ac12-clean-*.json`）；同板单击 A 正常、画线正常（`payloads/ac12-control.json`、`linecheck.json`）。全包含 2 形 / 只包含 1 形 / 遮挡 1 形全部失败；已选中组后从空白起框同样失败（`payloads/regression-segment-p4.json`）。
  - Space 平移：按住 Space 拖动 +72/+48，`px/py` 恒 0/0、无 ops（`logs/regress-all-091703.log`、`payloads/pan2-v.json`）。
  - 候选根因（r8 §3.1，只读定位，未改代码）：空画布按下经原生 `pointerdown` 与 `mousedown` 各进一次分类，`onEmptyMouseDown` 的 marquee/pan 被重复开始，导致框选空、平移被自身抵消；`BoardStage.vue` `onNativePressClassify`（约 :845–:935）与 `boardInteraction.ts` `onEmptyMouseDown`（约 :1284）为嫌疑点。
- **判定：阻断（P0）。** 影响：框选多选（AC-12）、依赖框选的多选拖动/批量编组/复制、画布平移（浏览大图基本操作）全部失效；属 ra-select-fix2 引入的回归，**不在原 P-1 已列缺陷内**，但按 P-1 同样阻断。
- **对应 PRD 条目**：AC-12（F-7，board.md:226）、Space 平移（迭代 2 画布基本交互，PRD 未单列 AC，按“已交付能力不得回归”处理；F-7 多选范围内）。
- **修复与复验**：负责人已派 **r9-ra-hit-fix**；修后由 r9 独立终验在同一 md5 上复跑 AC-12（≥3 块干净新板）与 Space 平移，并确认 R-a 主序列、整组拖动、单对象粘贴、110% 多选拖动不回归；r9 未出结论前本项保持阻断。
- **证据口径说明（不影响本节判定，供 r9 核对）**：r8 的 `scripts/lib.mjs` 同时定义了 `window.__probe` 与 `window.__boardDbg` 两条读选区路径，README 未注明 AC-12 的 `sel=[]` 由哪条读取；AC-12 的失败另有 Space 平移 `px/py=0`、“无 writes”与“同板单击 A 正常”的对照。建议 r9 用单一 `__boardDbg` 口径复跑 AC-12 3 板；若 r9 认定 r8 的 AC-12 失败为读取口径而非产品行为，须以 r9 的独立证据改判本节，而不是直接忽略。

### 11.18.5 假设与待用户/负责人决定

- **假设（未验证，不写成事实）**：AC-12/Space 的根因是“空画布按下被重复分类/重复开始 marquee/pan”（r8 §3.1 推测）；R0 新建不在撤销栈与板内多对象新建的入栈顺序有关（r7 对照 K5 推测）。r9 结论出来前，二者均不作为已定位事实引用。
- **待用户决定**：R0 口径——选项 A 本轮修（建议）/ 选项 B 不阻断登记已知缺口（与 P-1 冲突，需书面接受）；见 §11.18.2 第 6 条。
- **待负责人决定**：① G-1 是“本轮修”还是“迭代 3 P1”（产品建议：迭代 3 P1，不阻断）；② r9 修复范围是否连带修 R0/选项 A、G-1、G-5；③ G-4 / G-5 是否列入 r9 复跑清单（产品建议：列入，不单独阻断）。
- **已定（非待决）**：R-a 关闭；B-5 关闭；F-4 非缺陷并收口；P-1 不变；AC-12/Space 为发布阻断。

## 12. 2026-12-12 · 连接线箭头与线型、对象属性面板完整展示

### 12.1 需求来源

用户直接提出：连线要能「加上箭头指向」，并「可选折线」；随后补充「需要圆曲的折线」并确认「对的，是平滑曲线」（折线要像曲线一样弯折，不是尖角折线、也不是拐角圆弧）；再提出「每种图形的属性选择框的属性没有完整展示出来，要完整展示出来」与「各个属性值没有都完全展示出来」（属性项与属性值都要完整）；随后要求「线需要能选择成虚线」，并问起选中连线时线周围的 8 个小方格（连接线没有包围盒，这 8 个手柄没有作用，已去掉）。本节把这些写成可验收的条目。

### 12.2 功能与验收标准

| 编号 | 功能 | 验收标准 |
| --- | --- | --- |
| **F-38** | 连接线样式：箭头与线型 | **AC-41**：选中一条连接线后，属性面板里能选择箭头（无箭头 / 末端箭头 / 两端箭头）与线型（直线 / 折线（弯曲）），选择后画布立即变化，刷新后保持不变，库中该连线的 `style` 里有 `arrow` 与 `lineShape`。 |
| **F-39** | 平滑折线 | **AC-42**：「折线」画成**平滑曲线**（以拐点为控制点的二次曲线，采样 24 段绘制），像曲线一样弯折而不是尖角折线；箭头指向各自的方向。 |
| **F-40** | 属性面板完整展示 | **AC-43**：选中任何一种对象（矩形 / 圆角矩形 / 椭圆 / 菱形 / 直线 / 便签 / 文本 / 连接线）时，属性面板都完整显示这 11 项：填充、描边、线宽、透明度、文字颜色、字号、对齐、加粗、箭头、虚线、连线型；不适用的项显示为禁用，不隐藏。形状与便签的文字颜色、字号、对齐、加粗可编辑并写库（此前形状的文字属性被禁用，加粗没有入口）。 |
| **F-41** | 属性值的完整展示 | **AC-44**：面板里的每个属性都显示该对象**真实**的值，而不是猜测的默认值：颜色显示色值（透明写「透明」）、线宽与字号显示数字、透明度显示百分比、箭头与连线型显示中文名称；下拉框里的文字完整可见，不被控件高度或全局 `padding: 7px` 切成半截；面板可换行，各项同时可见。 |
| **F-42** | 连线的细节 | **AC-45**：箭头不被线遮住（线在箭头处收尾，箭头在有箭头的一端不再画端点圆点）；连接线可切换**虚线**（虚线段 8、间隔 6）；选中连接线时不再显示包围盒和 8 个缩放手柄（连线的两个端点就是它的手柄）；导出与画布一致。 |

### 12.3 实现与证据（负责人直改，未经子任务验收）

- 几何与样式：`web/src/board/boardModel.ts`（`connectorArrow`、`connectorLineShape`、`connectorCurvePoints`、`connectorPath`、`connectorStrokePath`、`connectorDash`、`arrowHeadPoints`）、`web/src/board/BoardStage.vue`（平滑折线、箭头三角形、虚线、选中连线不画包围盒与 8 个手柄）、`web/src/board/BoardStylePanel.vue`（属性项全部展示 + 加粗 + 虚线）、`web/src/board/BoardEditor.vue`（`applyStyle` 按对象类型过滤可写入的样式键）、`web/src/board/boardInteraction.ts`（命中判定跟着实际绘制的路径）。
- 导出一致：`web/src/board/BoardExport.ts`（PNG/PDF 用同一条路径与箭头）、`src/main/java/com/zhixu/kb/board/BoardExportController.java`（服务端 PNG 导出同样画圆角折线、曲线与箭头；**该改动需要重启后端才生效**，当前运行中的后端仍是旧包）。
- 连线细节（AC-42、AC-45）：`web/src/board/boardModel.ts` 新增 `connectorCurvePoints`（二次曲线采样）、`connectorStrokePath`（在箭头处收尾的绘制路径）、`connectorDash`；`web/src/board/BoardStage.vue` 画平滑折线与虚线、箭头端不再画圆点、选中连线不画包围盒与 8 个手柄；`web/src/board/boardInteraction.ts` 的命中判定改用同一条绘制路径；`web/src/board/BoardStylePanel.vue` 新增「虚线」开关；`src/main/java/com/zhixu/kb/board/BoardExportController.java` 同步画虚线与收尾。
- 属性值展示（AC-41 ~ AC-45）：`web/src/board/BoardStylePanel.vue` 改为读取对象真实样式（便签填充取调色板颜色），颜色项旁显示色值、透明度显示百分比；下拉框改为 `height: 26px; padding: 0 4px 0 8px; line-height: 24px`（全局表单 `padding: 7px` 会把选项文字切成半截），`min-width: 96px`，面板 `flex-wrap: wrap`。
- 证据：`web/src/board/boardModel.test.ts` 新增断言，`node scripts/run-tests.mjs` 15 个测试文件全绿；浏览器实测（本地 5173/8765 栈，画板「箭头折线」）截图见 `/tmp/arrow/`：`dashed-line.png`（平滑虚线 + 箭头不被线遮住 + 选中连线无 8 个方块）、`zoom-arrow2.png`（箭头在折线之前）、`panel-only.png`（属性面板 11 项与真实值）、`export.png`（导出 PNG 与画布一致）、`shape-styled.png`（形状的文字颜色/字号/加粗生效）；库中 `board_nodes` 的 `style` 已写入 `arrow`、`lineShape`、`bold`、`fontSize`、`color`。
