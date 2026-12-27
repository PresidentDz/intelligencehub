# 产品验收报告：知识库文字跳链优化

> 日期：2026-12-23  
> 验收依据：`docs/PRD/article-link-jump-optimization.md`（v2，2026-12-22，T1-prd-v2；本轮验收裁定后标为 **v2.1**，仅做两处口径澄清，见 §7.1/§7.2，AC-1～AC-26 期望结果未改）  
> 基线规格：`docs/PRD/article-link-edit.md`（v4，AC-1～AC-38）、`docs/PRD/article-link-open.md`（v2，AC-1～AC-17）；修订关系见 PRD 第 7 节  
> 验收材料：T2-impl（求伯君）交付报告与 diff、T3-verify（雷军）独立验证报告（最终判定 `approved`）、当前工作区实现只读核对  
> 验收方式：只读核对 PRD、T2/T3 报告、实现代码与工作区状态；不重复运行类型检查、测试或浏览器用例。AC-1～AC-26 与回归基线的结论直接引用 T3 的实测/静态证据并标明来源与局限；对两处 PRD 边界给出产品裁定并同步 PRD 最小澄清。

## 0. 验收依据、材料与方式

### 0.1 依据

- **规格**：`docs/PRD/article-link-jump-optimization.md` v2（D-1～D-8、F-1～F-10、5.1/5.2、第 6/7/8 节、AC-1～AC-26）。T3 验证对象即此 v2；本轮 v2.1 澄清不改任何 AC 预期结果（见 §7.1/§7.2）。
- **回归基线**：`article-link-edit.md` v4（AC-1～AC-38）、`article-link-open.md` v2（AC-1～AC-17）；既有验收报告 `docs/reviews/article-link-edit-acceptance.md`（PRD v3 验收）与上一轮 v4 只读验证 `/Users/zhangwenzheng/.janus/data/runs/rmxx9nl76/artifacts/T4b/T4b-a1-report.md` 作为未重跑项的存量证据（T3 引用，见 T3 §5）。
- **调研**：`docs/research/feishu-link-jump-2026-12-21.md`（R1）；R1 标为“未复现”的飞书行为不作为产品事实。

### 0.2 材料

| 材料 | 位置 / 摘要 |
| --- | --- |
| T2-impl 交付 | 看板 `T2-impl`；`/Users/zhangwenzheng/.janus/data/runs/rmxyhcrqp/artifacts/T2-impl/T2-impl-a2-report.md`；`T2-impl-a2.diff`（9 个 `web/` 文件：7 个修改 + 2 个新增） |
| T3-verify 独立验证报告 | `/Users/zhangwenzheng/.janus/data/runs/rmxyhcrqp/artifacts/T3-verify/T3-verify-a1-report.md`（368 行；本报告简称 **T3**，引用其 §0～§10）；摘要 `T3-verify-a3-report.md` |
| T3 证据 | 截图 67 张 `artifacts/T3-verify/screenshots/`；日志与脚本副本 128 个 `artifacts/T3-verify/logs/`；原始结果 `/tmp/janus_linkjump_qa_rmxyhcrqp/results.jsonl`（85 条，37 个项目最新记录全部 `passed=true`） |
| 工作区实现 | detached HEAD `c9cfff6`；未提交改动 = PRD（T1/T4）+ T2 的 7 个 `M`（`web/scripts/run-tests.mjs`、`BlockEditor.vue`、`linkEdit.ts`、`linkEdit.test.ts`、`linkOpen.test.ts`、`editor.css`、`PageView.vue`）+ 2 个 `??`（`web/src/editor/linkHeadings.ts`、`linkHeadings.test.ts`） |

### 0.3 方式

- 只读核对 T3 报告与 PRD v2、T2 报告与 diff、`linkHeadings.ts`/`linkEdit.ts` 关键分支、`git status`/`git diff --stat`；**未重跑** `typecheck`、`test:board` 或任何浏览器用例，未启动/停止任何服务，未触碰主库 `zhixu_kb` 与用户 5173/8765。
- T3 验证的是 PRD v2 的 AC 预期；本轮 v2.1 只做文字澄清（不改 AC 期望结果、不改已实现行为），故 T3 的实测与静态证据继续适用。
- 本轮只修改两个文档：本报告与 `docs/PRD/article-link-jump-optimization.md`（v2.1 最小澄清）；未改代码、测试、基线 PRD、旧验收或调研文档；未 commit/push。

## 1. 产品验收结论（总体结论）

**产品验收结论：通过，可交付；可进入提交与知识库回填。**

- **目标是否达成：达成。** 用户目标「体验浏览器中飞书文档文字跳链，并优化知识库文字跳链」由 PRD v2 的 F-1～F-10 落实；本轮交付的 F-1～F-7 全部通过验收，F-8～F-10 按规格本轮不做且核对未做。五项用户核心需求全部达成（§3）。
- **独立质量验证：`approved`。** T3 对 AC-1～AC-26 逐条给出通过结论（实测或静态证据），无阻断缺陷、无 P0/P1 缺陷；独立复跑 `typecheck` 与 `test:board`（35 个测试文件）通过；真实浏览器 37 个最终项目全部通过；回归基线来源矩阵完整，未重跑项有明示来源与局限（§5、§6、§9）。
- **两处待裁定的 PRD 边界已有产品结论（§7.1、§7.2）**：均**接受当前实现**并做 PRD 最小澄清（v2.1），未改变任何被 AC 覆盖的期望结果，不需返工。
- **残余风险**：未直接实测项、既有缺陷（同标签切换阅读模式的 Vue 报错）与既有行为（粘贴 `ftp://` 的瞬时锚点）均不阻断本轮交付，须按 §9 如实对外表述，不得写成已验证；建议另立事项跟踪。
- 当前改动**尚未提交**，按约定由 Janus 统一提交并回填知识库；这不影响产品验收结论。

## 2. 成功标准达成情况（SC-1～SC-6 与 M-1～M-4）

| 编号 | 目标 | 结论 | 证据（T3 报告引用） |
| --- | --- | --- | --- |
| SC-1 | 新建与编辑链接的默认焦点不再导致选区文字被误覆写 | **达成** | AC-1～AC-4 通过：非空选区新建焦点在“链接地址”、原文字预填且确定前不被改写；空光标新建焦点在“链接文字”；编辑已有链接焦点在“链接地址”且全选；浮层已打开时不叠加、保持输入、不打开全局搜索；表格内三种状态同规则（T3 §4 AC-1～AC-4，`t_focus.out`） |
| SC-2 | 当前文档内可用 `#<slug>` 或同文档完整 URL + `#<slug>` 建立文字跳链，点击在当前标签定位、展开折叠并高亮；未找到标题时明确拦截 | **达成** | AC-5～AC-14 通过：`#流程图` 保存为 `#流程图`；同文档 URL 四种变体规范保存为 `#发生的发`；重复标题链 `流程图`/`流程图-2`/`流程图-2-2` 精确命中；折叠区先展开再滚动+约 2 秒高亮；阅读态/只读/编辑态 `⌘+单击` 均当前标签跳转、编辑态普通单击不跳转；跨链接选区与拖拽阻挡；同 hash 再点重新高亮且不重复写历史；失效标题 toast“未找到该标题”不滚动不改 hash 不新开标签；协同删除标题后提交被禁用（T3 §4 AC-5～AC-14）。AC-8 错误文案口径按 R-1 裁定接受（§7.1），拦截行为不变 |
| SC-3 | 地址校验与反馈以 v4 为基线：纯邮箱补 `mailto:`、`localhost` 补 `http://`、裸域名补 `http://`、显式 `http/https/mailto` 原样保留；新增标题目标规范化、新错误文案与非错误预览；危险/非白名单协议与历史存量规则不退化 | **达成** | AC-15～AC-18、AC-23 通过：七个裸域名/localhost 输入显示 `将保存为 http://…` 并保存 `http://`（不改 `https://`）；`a@b.com` 预览并保存 `mailto:`、显式协议/大小写纯 trim 保留；27 个非法输入逐字一般错误文案、禁用、Enter 不提交；`/legacy` 与 `#旧标题` 历史保留、恢复地址后禁用、改为合法地址按新规则保存；危险/非白名单协议仍拒绝（T3 §4，`t_validate.out`） |
| SC-4 | 悬停工具条移出后约 600ms 隐藏，移入工具条保持；P1 提供可验证的“复制链接”动作 | **达成（附 R-2 接受的边界口径）** | AC-19：`show_ms=921.7`、`hide_ms=595.0`（450～800 内）、移入工具条保持 ≥600ms、重新进入链接取消隐藏（700ms 后仍可见）、隐藏后重进 `reshow_ms=924.1`；只读/阅读态无工具条。AC-20：按钮可访问名称“复制链接”；外链/邮件/`/legacy` 按保存值复制，`#流程图` 与同文档 URL+`#流程图` 均复制 `origin+pathname+#%E6%B5%81%E7%A8%8B%E5%9B%BE`；成功 toast“链接已复制”，剪贴板拒绝/不可用均 toast“复制失败，请检查浏览器剪贴板权限”；无副作用；只读不显示（T3 §4 AC-19/AC-20，`t_hover.out`）。失效标题链接复制值按 R-2 裁定接受（§7.2） |
| SC-5 | `autolink` 口径唯一，不关闭既有配置；所有入口生成的链接服从同一协议与打开规则 | **达成（附既有边界 R-4）** | AC-21：`schema.ts:192` 保持 `autolink: true, defaultProtocol: 'https', protocols: ['http','https','mailto']`，T2 未改自动识别触发与 UI；实测为**条件性已触发**（§7.6，T3 §6.4）：生成的链接为 `https`/`mailto`（均在允许列表内），裸域名按配置生成 `https://`，`#slug` 从不生成，打开沿用编辑态修饰键/阅读态普通单击规则。既有边界：空段落粘贴 `ftp://example.com/x` 在编辑器 DOM 中瞬时生成 `href="ftp://…"` 的锚点——HEAD 基线同样复现，服务端保存时剥离 href、刷新无 href、打开白名单不执行（T3 §6.4 R-4，`t_ac21d.out`），非本轮引入，列为另跟踪事项，不阻断 |
| SC-6 | 原“文章正文链接编辑”v4（AC-1～AC-38）与“链接点击跳转”v2（AC-1～AC-17）已验收能力无回归 | **达成（部分项沿用既有证据，见 §9）** | AC-23、AC-24 通过：与本次改动相关的项均已在本轮真实浏览器重跑通过（编辑回归、外链白名单与手势、协同冲突、只读/阅读、撤销/重做、表格、快捷键、悬停/复制等）；其余项按 T3 §5 来源矩阵沿用既有验收（`article-link-edit-acceptance.md`）、T4b 只读验证、单测与静态核对，未重跑项未写成“已通过”；open v2 AC-16 触屏为**未验证（环境限制）**、AC-17 为 P1 未交付不阻断（T3 §5.2、§8） |

### M-1～M-4（市场侧指标）口径说明

- M-1 链接编辑完成率、M-2 地址一次通过率、M-3 文内链接使用率、M-4 阅读侧外链可用性：**本轮均未埋点、无既有埋点基线，且本轮不改后端与事件接口**（PRD §2、§9）。因此本验收**不宣称任何指标提升或数值**，四项只作为上线后的观察口径记录。
- M-4 的护栏部分（非法协议执行次数、误跳转必须为 0）不依赖埋点，由行为验证覆盖：AC-17/AC-35 危险协议禁用不执行、AC-23-open-whitelist（`window.open` 仅显式 HTTP/HTTPS/MAILTO、危险 href 服务端剥离且 DOM 注入不执行）、AC-10/AC-12（失效/跨链接不误跳转）、AC-9/AC-22（普通外链仅新标签打开）。未发现误跳转或非法协议执行证据。

## 3. 用户核心需求结论

| 用户核心需求 | 结论 | 产品判定与证据 |
| --- | --- | --- |
| ① 选中文字新建链接不误覆写原文字 | **达成** | 从 BubbleMenu、`Ctrl/⌘+K`、表格工具栏选中文字新建时，文字字段预填原文字、焦点进入空的“链接地址”，直接输入地址不改文字字段，确定前正文无锚点、确认后生成链接；空光标新建焦点在“链接文字”；编辑已有链接焦点在“链接地址”并全选；浮层已打开时再次触发不叠加（AC-1～AC-4，T3 §4；截图 `AC-1-*.png`、`AC-2-*.png`、`AC-3-*.png`、`AC-4-*.png`）。 |
| ② 正文文字链到文内标题并点击跳转 | **达成** | `#<slug>` 与当前文档完整 URL + `#<slug>` 均可校验并按目录同源 slug 保存为 `#<规范 slug>`；命中时编辑态 `Ctrl/⌘+单击`、阅读态/只读普通单击在当前标签滚动到标题、展开折叠区并显示约 2 秒 `toc-flash-overlay` 高亮、写路由 hash；不新开标签、不改正文/撤销/协同、同 hash 不重复写历史；编辑态普通单击只定位光标；跨链接选区与拖拽阻挡；标题被改名/删除后点击 toast“未找到该标题”且不改写保存地址；协作者删除标题后提交被禁用（AC-5～AC-14，T3 §4；截图 `AC-5-jump-flash.png`、`AC-7-duplicate-jump-2-2.png`、`AC-11-read-expanded-flash.png`、`AC-12-read-jump.png`、`AC-14-round2-A-title-deleted.png`）。重复标题、大小写、解码一次、空标题/`section-N` 的 slug 生成有单测覆盖（`linkHeadings.test.ts`，T3 §2.3）。 |
| ③ 裸域名、纯邮箱、`localhost` 规则与预览 | **达成** | 保留 v4 规则：纯邮箱提交补 `mailto:`（保留大小写）、`localhost`/裸域名/带端口路径域名补 `http://`（不改 `https://`）、显式 `http/https/mailto` 仅 trim 原样保留；有效但保存值不同于输入时显示非错误预览 `将保存为 <保存值>`；标题目标命中时保存值不同亦显示 `将保存为 #<规范 slug>`；错误与预览互斥，错误为行内 `role="alert"` 而非 prompt（AC-15～AC-18、AC-17 无 `window.prompt/alert/confirm`，T3 §4、§3.3；截图 `AC-15-bare-preview.png`、`AC-16-email-preview.png`、`AC-17-invalid-message.png`、`AC-18-legacy-to-example-preview.png`）。 |
| ④ 悬停工具条防误消失与“复制链接” | **达成** | 工具条显示延迟保持约 900ms（实测 921.7ms），离开后隐藏由 160ms 改为 600ms（实测 595.0ms，450～800 内），移入工具条取消隐藏、重新进入链接取消隐藏（700ms 后仍可见）、隐藏后重进 `reshow_ms=924.1`；工具条新增可访问名称“复制链接”，按 F-6 公式/保存值复制并 toast 成功或“复制失败，请检查浏览器剪贴板权限”，不打开链接、不改文档/路由/撤销/协同；只读/阅读态不显示（AC-19、AC-20，T3 §4；截图 `AC-19-toolbar-visible.png`、`AC-20-copy-title-toast.png`、`AC-20-copy-failed-toast.png`）。失效标题链接复制值按 §7.2 裁定接受。 |
| ⑤ 保留知序增强，不以“贴近飞书”回退 | **达成** | 编辑态须 `Ctrl/⌘+单击` 才能打开、阅读态普通单击打开；正文链接始终下划线（`editor.css:98` 未改）；“移除链接”与“删除文字”保持两个独立入口（`BlockEditor.vue:8271-8273`、`:8300-8303`，AC-26）；非法地址行内提示、非错误预览、双字段编辑保留；不调用 `window.prompt`（AC-17、AC-23，T3 §3.2/§3.3）；外链白名单未放宽（`linkOpen.ts` 未改，AC-25）；纯邮箱/`localhost`/裸域名 v4 规则不回退（AC-15/AC-16）。 |

## 4. F-1～F-10 功能验收

| 功能 | 结论 | 对应验收与证据（T3 报告 §3.4/§4） |
| --- | --- | --- |
| F-1 链接浮层默认焦点（P0） | **通过** | AC-1～AC-4 通过。入口覆盖 BubbleMenu、表格工具栏、悬停“编辑链接”、`Ctrl/⌘+K`（正文与表格）；非空选区新建→焦点地址；空光标新建→焦点文字；编辑→焦点地址并全选；浮层已打开再次触发不叠加、保持输入、不打开全局搜索；Tab/Shift+Tab 与 Enter 正常。实现位置 `BlockEditor.vue:7489/7505/7540/5519/7612/8215/8249/7556`；截图 `AC-1-*-popup.png`、`AC-2-empty-caret-create-popup.png`、`AC-3-meta-k-no-stack.png`、`AC-4-*.png`。 |
| F-2 文内标题地址识别与校验（P0） | **通过** | AC-5～AC-10、AC-13～AC-14、AC-18 通过。slug 集合与目录同源（`buildHeadingSlugs`，H1～H3、空标题回退 `section-<序号>`、重复 `-2/-3`、解码一次、大小写精确）；`#<slug>`/同文档完整 URL 命中保存 `#<规范 slug>`，未命中“当前文档中未找到该标题”，畸形 `%` 序列一般错误（R-1 裁定，§7.1）；七类非同文档/带 query/无片段 URL 按普通 HTTP(S) 原样保留（AC-9）；实时标题校验随协同更新（AC-14）。实现 `linkHeadings.ts`、`linkEdit.ts:117/154/201`、`BlockEditor.vue:6890/6900`、`PageView.vue:71`。 |
| F-3 文内标题点击跳转（P0） | **通过** | AC-5～AC-14、AC-22 通过。点击先于外链分支：命中→`linkHeading`→`jumpToHeading`（展开折叠、滚动、约 2 秒高亮、写 hash、同 hash 不重复写历史、同标签、不改文档/撤销/协同）；失效/不可解码→toast“未找到该标题”不滚动不改 hash 不新开标签；编辑态普通单击只定位；跨链接选区/拖拽/浮层打开阻挡；跨页 URL 不识别为标题目标（AC-22 新标签打开）。实现 `BlockEditor.vue:7310-7399`、`PageView.vue:3958/3972/3995`。 |
| F-4 地址规则、错误文案与非错误预览（P0） | **通过** | AC-15～AC-18、AC-23 通过。v4 校验/标准化保留；新错误文案与预览文案逐字匹配（`linkEdit.ts:8-16`）；仅地址已触碰时显示错误、错误与预览互斥；历史非空地址仅改文字保留不重校验；地址编辑后重新校验。T3 §4 AC-15～AC-18、`t_validate.out`。 |
| F-5 悬停工具条隐藏时序（P0） | **通过** | AC-19 通过：显示 921.7ms、隐藏 595.0ms（450～800 内）、移入工具条保持 ≥600ms、重新进入取消隐藏并约 924ms 重显；只读/阅读态无工具条。实现 `BlockEditor.vue:486-487`（`LINK_HOVER_DELAY=900`、`LINK_HOVER_HIDE_DELAY=600`）、`:7073`、`:7447-7453`、`:7410-7444`。 |
| F-6 复制链接（P1） | **通过（附 R-2 裁定口径）** | AC-20 通过：可访问名称“复制链接”、外链/邮件/`/legacy`/两种标题链接的复制值、成功/失败 toast、无副作用、只读不显示。实现 `BlockEditor.vue:8273/7774-7796/7759-7772`、`linkHeadings.ts:200-207`。对可解码但失效的存量标题链接复制当前规范 URL+编码片段而非保存值——产品裁定接受并在 PRD F-6/D-5/5.1 澄清（§7.2）。 |
| F-7 `autolink` 口径统一（P1） | **通过（口径统一；实测为条件性已触发，见 §7.6）** | AC-21 通过（按 T3 §6.4 事实记录）：`schema.ts:192` 未改；空段落/空白前缀后输入或粘贴 `https://example.com`、`example.com` 生成 `https://` 链接，空段落输入 `mailto:` 未触发、粘贴 `mailto:a@b.com` 生成 `mailto:` 链接；`#slug` 从不生成；粘贴 `javascript:` 不生成；未把飞书粘贴行为写成事实。既有 `ftp://` 粘贴瞬时锚点为 HEAD 基线既有行为，保存剥离、打开不执行（R-4）。 |
| F-8 同源跨页文章跳转（本轮不做） | **符合（未做）** | AC-22 实测另一文章 key 的完整同源 URL+`#某标题` 按普通 HTTP(S) 原样保存并在新标签打开、不触发同标签跳转、不校验目标页标题（T3 §4 AC-22，`t_ac22.out`）；AC-9 同源非当前文章路径/旧格式/多路径段 URL 均按普通外链处理；AC-26 静态核对无跨页/标题候选入口（T3 §3.2）。 |
| F-9 悬停工具条“打开链接”（本轮不做） | **符合（未做）** | AC-26 静态核对：工具条与浮层无“打开链接”按钮，按钮为“编辑链接/移除链接/删除文字/复制链接”（工具条）与“移除链接/删除文字”（浮层），“复制链接”为 F-6 允许项（T3 §3.2）；编辑态修饰键单击/阅读态单击规则保持不变（AC-12/AC-23-open-whitelist）。 |
| F-10 飞书展示形态与本轮外延（本轮不做） | **符合（未做）** | AC-26 静态核对：无“复制原始网页链接”、无链接/标题/卡片视图、无标题搜索候选/持久标题 ID、斜杠菜单无 `/link`（`slashCommands.ts`/`SlashMenu.vue` 未改）、无图片/画板/批量/富文本样式链接入口；下划线保持、“移除链接”与“删除文字”两独立入口（T3 §3.2）；AC-25 diff 范围核对无后端/DB/协同/依赖改动（T3 §3.1）。 |

## 5. AC-1～AC-26 逐条验收（结论与证据引用 T3）

> 下表逐条引用 T3-verify 独立验证报告 §4（结论均为 T3 判定“通过”）与 §3/§6 的静态/实测证据。`line N` 指 `/tmp/janus_linkjump_qa_rmxyhcrqp/results.jsonl` 该项目的最终记录；截图在 `artifacts/T3-verify/screenshots/`；日志副本在 `artifacts/T3-verify/logs/`。本轮验收未重跑这些用例，只核对 T3 报告与实现代码。

| AC | 结论 | 独立验证证据（T3 §4 等） |
| --- | --- | --- |
| AC-1 | **通过** | T3 §4 AC-1：`AC-1 (BubbleMenu)`（line 17）、`AC-1 (Ctrl/⌘+K on selection)`（line 18）：浮层“插入链接”、文字预填 `示例文字`/`第二段文字`、地址空、焦点在地址框、输入地址后文字保持原值、确定前正文无 anchor 且原文字仍在、确定后生成链接并保存；`promptCalls=0`。截图 `AC-1-bubble-create-popup.png`、`AC-1-meta-k-create-popup.png`、`AC-1-after-confirm.png`；日志 `t_focus.out`。 |
| AC-2 | **通过** | T3 §4 AC-2（line 19）：空段落空光标 `Meta+K` → 文字空、地址空、焦点在文字框、无移除/删除按钮；Tab 到地址框；文字留空+合法地址可提交、无多余插入、锚点数不变；提交后输入 `abc` 继承链接 stored marks 并保存。截图 `AC-2-empty-caret-create-popup.png`、`AC-2-stored-marks-abc.png`；日志 `t_focus.out`。 |
| AC-3 | **通过** | T3 §4 AC-3（line 20～22）：悬停工具条/表格工具栏/`⌘+K` 三入口预填正确、焦点在地址框且全选；已打开时再按 `Meta+K` 仍单个浮层、保持已输入地址、焦点留在现有地址框、不打开全局搜索；`Shift+Tab`/`Tab` 切换并 Enter 提交；编辑态按钮为移除链接/删除文字/取消/确定；Esc 保持原链接。截图 `AC-3-*.png`；日志 `t_focus.out`。 |
| AC-4 | **通过** | T3 §4 AC-4（line 23）：2×4 表格内选中文字新建、空单元格空光标新建、编辑已有链接三态分别满足 AC-1/AC-2/AC-3 的焦点与预填；确定前表格不变，提交后对应单元格更新并保存；行列与其它单元格不变。截图 `AC-4-*.png`；日志 `t_focus.out`。 |
| AC-5 | **通过** | T3 §4 AC-5（line 29）：输入 `#流程图` 合法、无错无预览、保存 `#流程图`（正文与服务器一致）；编辑态 `⌘+单击` hash 更新、H2 出现 `toc-flash-overlay` 并滚动靠顶、约 2s 消失、无新标签、无 collab/save 请求、撤销/重做与正文/服务器内容不变。截图 `AC-5-input-hash-slug.png`、`AC-5-jump-flash.png`；日志 `t_titles1.out`。子项“未保存正文保留”未单独构造（见 §9）。 |
| AC-6 | **通过** | T3 §4 AC-6（line 30）：H3 `发生的发`；同文档 URL 四种变体均合法且预览 `将保存为 #发生的发`、保存值均为 `#发生的发`、刷新后保持；四种变体编辑态 `⌘+点击` 均同标签跳转到 H3。截图 `AC-6-variant-preview.png`、`AC-6-variant2-jump-flash.png`；日志 `t_titles1.out`。 |
| AC-7 | **通过** | T3 §4 AC-7（line 31）：重复标题链下 `#流程图`→`#流程图`、`#流程图-2`→`#流程图-2`、`#流程图-2-2`→`#流程图-2-2`、`#flow-chart`→`#flow-chart`（均无预览），`#%E6%B5%81%E7%A8%8B%E5%9B%BE`→预览并保存 `#流程图`，`#%66low-chart`→预览并保存 `#flow-chart`；点击分别精确命中对应标题。截图 `AC-7-encoded-preview.png`、`AC-7-duplicate-jump-2-2.png`；日志 `t_titles1.out`。 |
| AC-8 | **通过（按 AC-8 字面；口径按 §7.1 裁定接受）** | T3 §4 AC-8（line 32）：六种输入（`#不存在`、`#bar`、`#%E4%B8%8D%E5%AD%98%E5%9C%A8`、`#Flow-Chart`、`#%25E6%B5%81%E7%A8%8B%E5%9B%BE`、同文档 URL+`#不存在`）均“确定”禁用、行内 `role=alert` 逐字 `当前文档中未找到该标题`、Enter 不提交不关闭、焦点留地址框、正文与链接地址不变；`#bar` 不再显示一般错误；新建与编辑浮层均验证。截图 `AC-8-create-popup.png`、`AC-8-title-not-found.png`、`AC-8-double-encoded.png`；日志 `t_titles1.out`。双编码示例与 5.1 字面的冲突已由产品裁定（§7.1、PRD v2.1 澄清），期望结果未改。 |
| AC-9 | **通过** | T3 §4 AC-9（line 43）：七种 HTTP(S) URL（带 query、空 query、`/wiki/spaces/4`、`/pages/<key>`、多路径段、无片段、不同端口 origin）均无标题未找到、无预览、确定可用，保存与服务器均为 trim 后原输入；编辑态 `⌘+点击`（u1/u6 阅读态普通单击）均新标签打开、原页 hash/URL/滚动不变、无高亮、无 toast。截图 `AC-9-query-url-no-preview.png`、`AC-9-u1-original-stays.png`、`AC-9-u7-original-stays.png`；日志 `t_ac9.out`。 |
| AC-10 | **通过** | T3 §4 AC-10（line 54）：先保存 `#旧标题` 成功，标题改名后存量 href 仍 `#旧标题`（刷新后保留）；阅读态普通单击与编辑态 `⌘+点击` 均 toast `未找到该标题`（error），无 hash 变化/滚动/高亮/新标签、不改 href、服务器内容不变。截图 `AC-10-stale-edit-toast.png`、`AC-10-stale-read-toast.png`；日志 `t_titles2.out`。 |
| AC-11 | **通过** | T3 §4 AC-11（line 55）：目标 H3 章节先折叠；阅读态普通单击后折叠展开、hash 写入、标题靠顶可见并高亮、约 2s 消失、无新标签；编辑态折叠场景同样展开+滚动+高亮。截图 `AC-11-read-folded.png`、`AC-11-read-expanded-flash.png`、`AC-11-edit-folded.png`、`AC-11-edit-expanded-flash.png`；日志 `t_titles2.out`。 |
| AC-12 | **通过** | T3 §4 AC-12（line 52）：编辑态普通单击不跳转只定位；编辑态 `⌘+点击`、阅读态与 `reader` 普通单击均同标签跳转并高亮、无新标签、无 collab/save 请求、撤销/重做不变；阅读态/reader 无工具条/浮层；跨链接选区（阅读/编辑）阻挡，折叠选区后可跳；拖拽不跳转；同 hash 再点重新高亮+滚动、历史长度不变、后退回无 hash 地址；各上下文无运行时报错。截图 `AC-12-*.png`；`results.jsonl` line 52、`logs/run_batch3.log`/`run_batch4.log`。注：阅读态跨链接拖拽在 headless 不形成选区，改用 Selection API 设置跨链接选区验证（§9）。 |
| AC-13 | **通过** | T3 §4 AC-13（line 53）：地址 `https://example.com`→`#流程图` 提交为一步历史；撤销恢复外链、重做恢复 `#流程图`，重做后编辑态 `⌘+点击` 定位并高亮；Esc 与“取消”不改链接、不进撤销栈，之后一次撤销直接回到外链。截图 `AC-13-after-address-change.png`、`AC-13-after-undo.png`；日志 `t_titles2.out`。 |
| AC-14 | **通过** | T3 §4 AC-14（line 61）：两隔离上下文 A/B（同 admin 账号）协同：第一轮 A 提交 `#流程图`，B 可见并跳转 H2+高亮；第二轮 A 输入当时存在的 `#临时标题`，B 改名后 A 实时看到改名、确定禁用并显示 `当前文档中未找到该标题`、Enter 不提交不关闭、双方 href 保持原值、服务端无该地址、无半截修改、无 pageerror。截图 `AC-14-*.png`；日志 `t_collab.out`。 |
| AC-15 | **通过** | T3 §4 AC-15（line 48）：新建与编辑浮层输入七个裸域名/localhost 输入均 valid、无错、预览逐字 `将保存为 http://<trim 后输入>`（如 `将保存为 http://example.com`、`将保存为 http://LOCALHOST`、`将保存为 http://localhost:3000/a`），提交保存对应 `http://` 地址且不改 `https://`；`http://example.com/a` 与 `https://example.com` 无预览原样保存；全部保存服务端。截图 `AC-15-bare-preview.png`、`AC-15-LOCALHOST-preview.png`；日志 `t_validate.out`。 |
| AC-16 | **通过** | T3 §4 AC-16（line 49）：`a@b.com`/`  A@B.COM  ` 预览 `将保存为 mailto:a@b.com`/`将保存为 mailto:A@B.COM` 并对应保存；`  MAILTO:A@B.COM  `、`  HTTPS://Example.COM/A?x=1#H  `、`  HTTP://Example.com  ` 无预览、仅去首尾空白原样保存（不改协议/主机大小写、无重复协议）；全部保存服务端。截图 `AC-16-email-preview.png`；日志 `t_validate.out`。 |
| AC-17 | **通过** | T3 §4 AC-17（line 50）：新建初始空白无错、无预览、确定禁用；27 个非法输入（含 `abc`…`# a`、`#%E0%A4%A`、`#`、javascript/data/vbscript/file/blob/ftp/sftp/ftps/nfs/vscode/svn/git/tel、`127.0.0.1` 等）逐项禁用、逐字一般错误文案 `请输入有效的链接（支持域名、邮箱、#标题，或 http://、https://、mailto: 地址）`、`role=alert`、无预览、Enter 不提交不关闭、焦点留地址框、正文不变；清空与三个空格同断言；`no prompt/alert/confirm calls=true`。截图 `AC-17-initial-blank.png`、`AC-17-invalid-message.png`；日志 `t_validate.out`。 |
| AC-18 | **通过** | T3 §4 AC-18（line 51）：`/legacy` 仅改文字→可用、无错无预览、href 保持 `/legacy` 并保存；恢复 `/legacy`→禁用+一般错误+Enter 不提交；改 `example.com`→预览 `将保存为 http://example.com` 并保存。`#旧标题` 仅改文字→保持且保存；恢复 `#旧标题`→禁用+`当前文档中未找到该标题`；改 `#流程图`→通过、无预览、保存 `#流程图`。截图 `AC-18-*.png`；日志 `t_validate.out`。 |
| AC-19 | **通过** | T3 §4 AC-19（line 71/72）：`show_ms=921.7`、工具条含 URL+编辑/移除/删除/复制；指针移入工具条保持可见 ≥600ms；`hide_ms=595.0`（450～800 内）；重新进入取消隐藏、隐藏后重进 `reshow_ms=924.1`；阅读模式与 `reader` 无工具条、无编辑浮层。截图 `AC-19-toolbar-visible.png`、`AC-19-toolbar-hidden.png`；日志 `t_hover.out`。 |
| AC-20 | **通过（附 §7.2 裁定接受的边界值）** | T3 §4 AC-20（line 73/74）：按钮可访问名称 `复制链接`；外链 `https://example.com/a`、邮件 `mailto:a@b.com?subject=x`、历史 `/legacy` 原样复制；`#流程图` 与存量同文档 URL+`#流程图` 均复制 `http://localhost:15193/wiki/pages/qij4LnxXkCW00V5iDjPNIk/t3-hover#%E6%B5%81%E7%A8%8B%E5%9B%BE`；成功 toast `链接已复制`；`writeText` 拒绝与剪贴板不可用均 toast `复制失败，请检查浏览器剪贴板权限`；无新标签/导航/正文/历史变化；只读/reader 不显示。边界值：失效 `#旧标题` 复制 `…/t3-hover#%E6%97%A7%E6%A0%87%E9%A2%98`、双编码 `#%25…` 回退 `#%25E6%B5%81%E7%A8%8B%E5%9B%BE`（按 §7.2 接受）。截图 `AC-20-copy-title-toast.png`、`AC-20-copy-failed-toast.png`；日志 `t_hover.out`。未单独把复制值粘回地址框（§9）。 |
| AC-21 | **通过（F-7 实测记录，见 §7.6）** | T3 §4 AC-21（line 75/68/78/82）与 §6.4：`schema.ts:192` 保持 `autolink: true, defaultProtocol: 'https', protocols: ['http','https','mailto']`；真实输入/粘贴为**条件性已触发**：空段落/空白前缀后输入或粘贴 `https://…`、`example.com` 生成 `https://` 链接；空段落输入 `mailto:a@b.com` 未触发、粘贴生成 `mailto:` 链接；`#流程图` 输入/粘贴均不生成；粘贴 `javascript:` 不生成；未生成 `#slug` 链接；粘贴 `ftp://` 瞬时锚点为 HEAD 基线既有行为（保存剥离、不执行）。日志 `t_hover.out`、`t_ac21b/c/d.out`。 |
| AC-22 | **通过** | T3 §4 AC-22（line 36）：另一文章 key 的同源完整 URL+`#某标题` 按原输入保存并保存服务端；编辑态 `⌘+点击` 与阅读态普通单击均新标签打开另一 key+片段、原页不变、无 `未找到该标题` toast、不校验目标页标题。截图 `AC-22-input.png`、`AC-22-after-newtab.png`；日志 `t_ac22.out`。 |
| AC-23 | **通过（来源矩阵见 T3 §5）** | T3 §4 AC-23：本轮真实浏览器重跑 `AC-23-edit-regression`（line 83：双字段编辑、加粗保留、悬停移除、悬停/浮层删除文字、表格链接、BubbleMenu、撤销/重做、无 prompt、保存）、`AC-23-open-whitelist`（line 84：外链白名单/手势、mailto 委托、裸域名/相对路径/`#bar` 不打开或 toast、危险 href 服务端剥离与 DOM 注入不执行）、`AC-23-edit-open-gesture`（line 85）、`AC-23-collab-conflict`（line 62）；另由 AC-15～AC-18、AC-13、AC-12、AC-14、AC-19、AC-20、AC-21、AC-1～AC-4 覆盖对应回归。v4 与 open v2 未直接重跑项按 T3 §5.1/§5.2 注明【既有验收】【T4b】【单测】【静态】来源，未写成本轮已实测（详见本报告 §9）。 |
| AC-24 | **通过** | T3 §2：独立复跑 `npm run typecheck` 退出 0、`npm run test:board` 退出 0（`ok 35 test file(s) in 13067 ms`）；`linkEdit.test.ts` 删除行仅 `-  '#bar',`（按 v2 改为标题规则，新增 `#`/`# a`/`#%E0%A4%A`/`#%` 仍一般非法及 `#bar`→标题未找到断言），`linkOpen.test.ts` 仅追加标题分支断言，新增 `linkHeadings.test.ts` 并加入默认列表；浏览器回归 `AC-24-focus-errors`（line 24，仅资源 404 无 PAGEERROR）、`AC-24-titles-errors`（line 33，`pageerrors: []`）、AC-12/AC-23-open-whitelist/AC-14 无页错误。模式切换时的既有 Vue 报错见 §7.5（基线同现，非本轮新增）。 |
| AC-25 | **通过** | T3 §3.1：`git diff` 仅 T1 PRD（v2）与 T2 的 9 个 `web/` 文件（`run-tests.mjs`、`BlockEditor.vue`、`linkEdit.ts`、`linkEdit.test.ts`、`linkOpen.test.ts`、`editor.css`、`PageView.vue`、新增 `linkHeadings.ts`/`.test.ts`）；后端 `src/`、`pom.xml`、`web/package.json`/`lock`、`article-link-edit.md`、`article-link-open.md`、调研/验收文档、`linkOpen.ts`、`schema.ts`、`router.ts` 均为空 diff；无新增第三方依赖；未把未复现飞书行为写成产品事实。本轮 T4 仅新增本验收报告并对 PRD 做 v2.1 澄清，不改上述范围。 |
| AC-26 | **通过** | T3 §3.2：T2 diff 新增行与新文件中无“打开链接”“复制原始网页链接”、无链接/标题/卡片视图、无标题搜索候选/持久标题 ID、无 `/link` 斜杠项（`slashCommands.ts`/`SlashMenu.vue` 未改）；`editor.css:98` 下划线保持；`BlockEditor.vue:8271-8273`/`:8300-8303` 保持“移除链接”与“删除文字”两个独立入口；无图片/画板/批量/富文本链接样式入口；“复制链接”为 F-6 允许项。 |

## 6. 质量验证基线

以下均为 T3-verify 的独立结果，本轮验收直接引用，未重跑：

- **类型检查**：`cd web && npm run typecheck`（`vue-tsc --noEmit`）退出码 0（`logs/typecheck-rerun.log`，T3 §2.1）。
- **默认测试集**：`cd web && npm run test:board` 退出码 0，`ok 35 test file(s) in 13067 ms`（`logs/test_board-rerun.log`）；默认列表含 `linkEdit.test.ts`、`linkOpen.test.ts` 与新增 `linkHeadings.test.ts`（T3 §2.2/§2.3）。测试改动真实覆盖新规则，未删弱既有有效断言（T3 §2.3）。
- **测试改动核对**：`linkEdit.test.ts` +471 行、`linkOpen.test.ts` +16 行、新增 `linkHeadings.test.ts` 370 行、`run-tests.mjs` 加入新测试文件（T3 §2.3/§3.5）。
- **真实浏览器**：独立 Playwright Chrome（headless）在冻结快照上完成；`results.jsonl` 按项目名取最新 37 个项目全部 `passed=true`（85 条记录中 17 条为早期 QA 脚本迭代失败，已被同项目后续重跑覆盖，T3 §0/§1.4）。截图 67 张、日志副本 128 个。
- **独立环境与清理**：快照 `/tmp/janus_linkjump_qa_rmxyhcrqp/snap`（9 个改动/新增 web 文件与工作区 SHA-256 一致）、基线对照 `baseline_snap`；QA 库 `zhixu_linkjump_qa_rmxyhcrqp@127.0.0.1:3307`；后端 `127.0.0.1:18793`、前端 `127.0.0.1:15193`、基线前端 `15194`；未触碰主库 `zhixu_kb` 与用户 5173/8765；QA 启动的 PID 均已停止、端口无监听、无残留浏览器进程；QA 未修改仓库文件（T3 §1.1/§1.2）。
- **静态核对**：AC-25/AC-26 通过；`schema.ts:192` 原样；`linkOpen.ts` 外链白名单未放宽；`web/src/editor` 与 `PageView.vue` 无 `window.prompt/confirm/alert`（T3 §3.1～§3.3）。
- **未复跑项**：T2 记录的 `npm run build` 成功未被 T3 复跑（非必跑项，T3 §8.7）。

## 7. 差异、边界与产品裁定

> T3 §7 列出的阻断缺陷为**无**，P0/P1 缺陷为**无**；R-1～R-7 均为非阻断的口径差异、既有行为或验证局限。下面给出逐项产品结论。PRD 澄清后版本标为 **v2.1**，修订说明见 PRD 头部；仅调整措辞与同步实测事实，**未改变任何 AC-1～AC-26 的期望结果**（AC-8 仅改前提中的示例说明，期望结果列未改）。

### 7.1 R-1：AC-8 双重编码 `#%25E6%B5%81%E7%A8%8B%E5%9B%BE` 与 5.1 解码规则

- **实测事实**（T3 §6.1，`results.jsonl` line 32、`t_titles1.out`、`screenshots/AC-8-double-encoded.png`）：新建/编辑浮层输入 `#%25E6%B5%81%E7%A8%8B%E5%9B%BE` 时“确定”禁用，行内 `role=alert` 显示 **`当前文档中未找到该标题`**（不是一般错误文案）；Enter 不提交不关闭。T3 同时实测畸形 `%` 序列（如 `#%E0%A4%A`、`#%`）显示一般错误文案（AC-17）。实现 `linkHeadings.ts:105-117`：`%` 后不足两位十六进制 → malformed → 一般非法；所有 `%` 序列格式合法但 `decodeURIComponent` 因非 UTF-8 字节抛错 → `undecodable` → 未命中。
- **PRD v2 原矛盾**：5.1/5.2 文字写“解码抛错（非法百分号序列）按一般非法处理”，而 JS `decodeURIComponent` 对该片段实际抛错（`%B5` 等字节不是合法 UTF-8）；AC-8 却明确写“解码一次得到 `%E6...`，不命中”并期望“当前文档中未找到该标题”。这是 PRD 对解码行为的描述错误，不是实现偏离。
- **产品裁定：接受当前实现口径。** 规则统一为：① 片段含**畸形百分号序列**（`%` 后不足两位十六进制，如 `#%E0%A4%A`、`#%`）→ 一般非法（格式不合法，沿用 AC-17 期望）；② 所有 `%` 序列**格式合法但解码抛错**（非 UTF-8 字节，含 AC-8 双重编码示例）**或解码结果不命中** → 显示“当前文档中未找到该标题”。
- **理由**：a) 符合 AC-8 的明确期望（用户可观察结果），且两种路径都禁用“确定”、Enter 不提交，仅错误文案不同，不改变拦截行为；b) 对用户更准确——输入 `#…` 是明确的标题链接意图，地址语法上没有畸形转义，问题在于“当前文档没有对应标题”，比“请输入有效的链接…”更贴合原因；c) 与 AC-17 的畸形 `%A` 示例不冲突（畸形仍是格式错误）；d) 不涉及安全/数据影响。
- **PRD v2.1 最小澄清（不改 AC-8/AC-17 期望结果）**：5.1 目标形式 A/B 的解码规则、5.1「保存值与预览」的未命中/解码句、5.2 处理顺序第 3 步与“标题目标”/“同文档完整 URL + `#<slug>`”两行逐类结果、6.3 第 2 步、6.6 前两条、AC-8 前提中的示例说明（改为“双重编码：解码一次不命中；`decodeURIComponent` 对该片段因非法 UTF-8 字节抛错，按 5.1 归为未命中”，期望结果未改）。D-8 既有文案区分不变。

### 7.2 R-2：F-6 对可解码但当前无对应标题的存量标题链接的复制值

- **实测事实**（T3 §6.2，`results.jsonl` line 73 `失效标题链接__value`/`双编码链接__value`、`screenshots/AC-20-copy-title-toast.png`、`linkHeadings.ts:200-207`、`linkHeadings.test.ts:330-341`）：存量 `#旧标题`（解码成功但当前无该标题）被复制为当前文章规范 URL + 编码片段 `http://localhost:15193/wiki/pages/qij4LnxXkCW00V5iDjPNIk/t3-hover#%E6%97%A7%E6%A0%87%E9%A2%98`，而不是保存值 `#旧标题`；可解码但未命中的同文档 URL+`#旧标题` 同样规范化为当前规范 URL+编码片段；双编码/无法解码片段回退保存值 `#%25E6%B5%81%E7%A8%8B%E5%9B%BE`；跨页 URL 与同文档带 query URL 按保存值复制。PRD v2 的 F-6 未明确“可解码但未命中”的复制值（原文“历史非法地址均按保存值复制”字面上也可指向保存值），AC-20 只覆盖存在标题的 `#流程图` 与存量同文档 URL+`#流程图`。
- **产品裁定：接受当前实现，不要求改回保存值。**
- **理由**：a) “复制链接”的目的是得到可分享、可粘贴的链接；对标题形式链接（不论标题当前是否存在）统一给出“当前文章规范 URL + `#<编码片段>`”，粘贴到浏览器可打开当前文章并在标题存在时定位，粘贴到链接地址框可被 `#`/同文档 URL 规则解析（缺失时准确提示“当前文档中未找到该标题”）；而保存值 `#旧标题` 离开当前页面不可分享。b) 复制值不随标题改名而跳变：`#流程图` 存在时与失效后复制值相同（都按解码片段编码），避免同一链接“改名后复制结果突然从 URL 变成裸 `#…`”的不可预期差异。c) 复制是只读动作，不修改保存地址、不触发校验/标准化（AC-10 的“不改写保存地址”不被违反；差异只在剪贴板值）。d) 与 F-6 对有效标题链接的公式（规范 URL 而非保存的 `#流程图`）一致，是同一条“标题形式→规范分享 URL”规则的自然延伸。e) 片段无法解码（畸形 `%` 或非法 UTF-8 字节）时无可靠解码结果可编码，仍回退保存值，符合 F-6 原文；`/legacy`、`foo` 等非标题形式历史非法地址仍按保存值复制。f) AC-20 明确列出的两类标题链接与普通地址全部符合公式，无 AC 期望需要改动。
- **PRD v2.1 最小澄清**：F-6 句改为“非标题地址复制保存值（`http/https`、`mailto:` 及 `/legacy` 等非标题形式的历史非法地址）；标题形式链接（可解码的 `#<片段>` 或同文档完整 URL + `#<可解码片段>`，**无论当前是否命中标题、大小写是否一致**）均复制 `origin + pathname + '#' + encodeURIComponent(目标片段)`（命中时为规范 slug，未命中时为解码一次所得片段）；片段无法解码（含畸形 `%` 序列或格式合法但解码抛错）或同文档 URL 带 query/无片段等非标题形式时，回退保存值”；同步 D-5 的口径与 5.1「不属于标题目标的情形」中的复制说明；AC-20 期望结果未改。
- **不影响目标**：仅影响失效标题链接的剪贴板表现，不改变链接编辑、跳转、失效提示、保存值或只读行为；属可接受的产品口径。

### 7.3 R-3：浮层高度 `LINK_EDITOR_HEIGHT` 250→300 与视口裁切

- T3 §6.3 实测（`AC-risk-viewport` line 76、`t_viewport.out`、`screenshots/risk-*.png`）：1440×900 与 1024×600 视口下，顶部带预览、底部超长预览、底部超长错误、表格链接浮层均 `within viewport=true`；实测高度 245.5～281.5px（< 300 估算值），与 `.table-tools`/`.bubble-menu` 重叠像素 0；右缘悬停工具条宽 440、`right=1432/1440`；错误与预览互斥。
- **产品结论：接受，不阻断。** 实现将常量估算由 250 调为 300（`BlockEditor.vue:490`），PRD §9 限制同步为实测事实。未测更小视口（如高 <600px）或极长无断点地址组合，列为低风险残留（§9）。

### 7.4 R-4：粘贴 `ftp://` 的既有瞬时锚点与 F-7 字面例外

- T3 §6.4（`AC-21-followup3` line 82、`t_ac21d.out`）：空段落真实粘贴 `ftp://example.com/x` 在编辑器 DOM 中瞬时生成 `<a href="ftp://example.com/x">`；保存后服务端净化剥离 href，刷新后为无 href 文本；打开白名单不执行 ftp；**HEAD 基线快照（15194）同样复现**——非本轮引入。
- **产品结论：非本轮回归，不阻断，不要求本轮修改。** 该行为来自既有粘贴 linkify 路径，与本轮未改的 `autolink` 触发/净化一致；最终保存内容不含非白名单协议 href，打开不执行，未造成数据或安全后果。但严格按 F-7“生成链接只含允许协议”的字面，存在既有例外：F-7 的“通过既有自动识别或粘贴生成的链接必须只含允许协议”应理解为以保存与服务端净化后为准，本轮不扩大到修改粘贴 linkify 协议。**建议另立事项**评估是否在粘贴入口限制非白名单协议（如 `ftp`）链接化；在修复前对外表述不得说“所有粘贴生成链接都只含允许协议”。

### 7.5 R-5：同标签切换阅读模式的既有 Vue `insertBefore` / `emitsOptions` 报错

- T3 §6.5：同标签内编辑↔阅读切换时出现 `Cannot read properties of null (reading 'insertBefore')`、`emitsOptions` 与 Vue `Unhandled error during execution of component update`，切换后 TOC 点击可能不再滚动/高亮；**基线快照（HEAD `c9cfff6`，端口 15194）与当前快照行为一致**（切到阅读各 3 个 pageerror、切回编辑共 7 个；fresh 上下文直接进入阅读时两者均 0 报错且 TOC 跳转正常）。
- **产品结论：既有缺陷，非本轮回归，不阻断本轮交付；建议另立事项跟踪修复。** 本轮新增的标题点击复用既有 `jumpToHeading`/`scrollToHeading`/`flashHeading` 路径，其验收（AC-5～AC-14）均在未触发该报错的状态下通过；但需如实知悉：在该既有报错已发生的状态下，TOC 与标题跳转可能一并失效（属基线既有问题的表现）。不写入本轮缺陷，也不据此回退本轮改动。
- 文档澄清：无（PRD 未承诺修复阅读模式切换）。

### 7.6 F-7 / AC-21：`autolink` 实测口径（如实引用 T3 §6.4）

- **配置**：`schema.ts:192` 未改，保持 `autolink: true, defaultProtocol: 'https', protocols: ['http','https','mailto']`；本轮未改触发时机，未新增自动识别 UI（AC-25/AC-26）。
- **已触发（条件性）**：空段落真实键盘输入 `https://example.com` + Space/Enter → `<a href="https://example.com">`；输入 `example.com` + Space → `<a href="https://example.com">example.com</a>`（裸域名按 `defaultProtocol` 为 `https://`）；段落前缀以空白结尾（`前缀文字 `）后输入 `https://example.com` + Space 同样触发；粘贴 `https://example.org/paste` → 同址链接；粘贴裸域名 `example.org/paste2` → `https://example.org/paste2`；粘贴 `mailto:a@b.com` → `<p>mailto:<a href="mailto:a@b.com">a@b.com</a></p>`；粘贴的链接编辑态普通单击不打开、`⌘+点击` 调 `window.open(...,'_blank','noopener')`。
- **当前未触发**：段落已有文本且紧接全角冒号（`自动一：`）后输入上述内容（无左空白边界）；空段落**输入** `mailto:a@b.com` + Space（仅粘贴触发）；输入或粘贴 `#流程图`（`#slug` 从不自动生成）；粘贴 `javascript:alert(1)`。
- **产品口径**：AC-21 的通过标准要求“若当前输入/粘贴生成链接，地址只含允许协议、裸域名按配置为 `https`、打开沿用既有手势、`#slug` 不由自动识别生成、如实记录已触发/未触发、不写成飞书已确认行为、不以关闭 `autolink` 作为修复”——T3 已如实记录为“**条件性已触发**”，未宣称飞书粘贴行为；裸域名自动链接为 `https://` 与手工输入补 `http://` 的差异符合 D-6；`#slug` 仅通过 F-2 创建。粘贴 `ftp://` 的既有例外见 §7.4。**不把 `autolink` 的任何触发行为写成飞书已确认事实。**

### 7.7 R-6 / R-7：验证局限与早期失败记录

- R-6 验证局限：逐项评估见 §9，均不阻断交付；所有未直接实测项未写成已验证。
- R-7：`results.jsonl` 中 17 条早期 `passed=false` 记录全部是 QA 脚本自身的断言/时序迭代（T3 §1.4 列出项目与原因），同项目最终记录均 `passed=true`；期间工作区文件 SHA 与 T2 报告一致，非产品缺陷，保留原始记录供审计。**产品结论：不影响结论。**

### 7.8 其它实现风险核对（T3 §6.6）

- 标题 slug 从 live PM doc 提取，mention 文本按 `@label` 拼接并有单测（`看 @张三` → `看-张三`）；未来若新增会渲染文本的 inline atom 需同步 `linkHeadings.ts:48-54`。当前 schema 除 mention 外无此类 atom → 非阻断，记为后续维护注意。
- `linkOpen.ts` 未改；标题分流只在 `BlockEditor.vue` 点击与复制路径完成；当前无其它直接调用 `openLinkAddress` 的路径 → 非阻断。
- `PageView.vue:71` 目录改用共享 `buildHeadingSlugs`，与编辑器同源、无行为变化 → 非阻断。

## 8. 交付物位置

| 类型 | 路径 |
| --- | --- |
| PRD（v2.1，含本轮裁定澄清） | `docs/PRD/article-link-jump-optimization.md` |
| 基线 PRD（未改） | `docs/PRD/article-link-edit.md`（v4）、`docs/PRD/article-link-open.md`（v2） |
| 本产品验收报告 | `docs/reviews/article-link-jump-optimization-acceptance.md` |
| 既有验收参考（未改） | `docs/reviews/article-link-edit-acceptance.md` |
| 飞书交互调研（未改） | `docs/research/feishu-link-jump-2026-12-21.md` 及 `docs/research/assets/feishu-link-jump-2026-12-21/` |
| 修改的实现文件（T2） | `web/src/editor/BlockEditor.vue`、`web/src/editor/linkEdit.ts`、`web/src/editor/linkEdit.test.ts`、`web/src/editor/linkOpen.test.ts`、`web/src/views/PageView.vue`、`web/src/styles/editor.css`、`web/scripts/run-tests.mjs` |
| 新增的实现/测试文件（T2） | `web/src/editor/linkHeadings.ts`、`web/src/editor/linkHeadings.test.ts` |
| 未改的关联文件 | `web/src/editor/linkOpen.ts`、`web/src/editor/schema.ts`、`web/src/router.ts`；后端 `src/`、`pom.xml`、`web/package.json`/`package-lock.json` |
| T2 交付报告与 diff | `/Users/zhangwenzheng/.janus/data/runs/rmxyhcrqp/artifacts/T2-impl/T2-impl-a2-report.md`、`T2-impl-a2.diff` |
| T3 独立验证报告 | `/Users/zhangwenzheng/.janus/data/runs/rmxyhcrqp/artifacts/T3-verify/T3-verify-a1-report.md`（摘要 `T3-verify-a3-report.md`） |
| T3 截图 / 日志 | `/Users/zhangwenzheng/.janus/data/runs/rmxyhcrqp/artifacts/T3-verify/screenshots/`（67 张）、`.../logs/`（128 个） |
| T3 原始结果与脚本 | `/tmp/janus_linkjump_qa_rmxyhcrqp/results.jsonl`、`/tmp/janus_linkjump_qa_rmxyhcrqp/scripts/`（保留作证据） |

## 9. 未直接实测项、残余风险与限制

> 以下逐项来自 T3 §5/§6/§8；均**未被本轮或 T3 直接实测验证**，不得对外写成已验证。逐项评估对交付的影响；结论均为**不阻断**，但需按说明表述。

| # | 项目 | 现状 / 证据来源 | 是否阻断 | 评估与后续建议 |
| --- | --- | --- | --- | --- |
| 1 | open v2 AC-16 触屏设备轻点 | 未实测（无触屏设备、未做 touch 模拟）；`linkOpen.ts` 未改，`isLinkOpenGesture` 未按 `pointerType` 提前拒绝 | 否 | 非本次改动范围，沿用既有实现；本轮 `linkOpen.ts` 空 diff。后续有触屏设备时补测 |
| 2 | open v2 AC-11 系统邮件客户端已配置/未配置分支 | 仅 headless 验证 `MAILTO:` 委托隐藏 anchor 点击、不 `window.open`（`AC-23-open-whitelist`）；系统邮件客户端分支无法在 headless 验证；`linkOpen.ts`/委托代码未改 | 否 | 既有能力未改动；现网/真机补测建议 |
| 3 | open v2 AC-2 历史版本预览 | 未重跑；沿用【既有验收】§9 风险 4 +【静态】统一 `canEditLinks` 门控 | 否 | 门控未改（AC-25 核对 `linkOpen.ts`/`BlockEditor` 门控仍统一）；建议后续 UI 冒烟 |
| 4 | open v2 AC-1 只读角色外链单击 | 仅重跑 admin 阅读态外链打开；`reader` 角色外链点击未单独重跑；沿用【既有验收】AC-20 +【本轮】AC-12（reader 无编辑入口、标题链接可跳）+【静态】同一 `canEditLinks=false` 外链分支 | 否 | 与阅读态走同一分支；建议后续补一次 reader 外链点击冒烟 |
| 5 | open v2 AC-5/6/9 外链拖拽、跨链接选区、已有选区 | 标题链接已在本轮重跑（AC-12）；外链部分未单独浏览器重跑，依赖【单测】`linkOpen.test.ts`（`shouldOpenLinkOnClick`/`isLinkDragBeyondSlop`/`selectionBlocksLinkOpen`）+【静态】`linkOpen.ts` 未改 | 否 | 逻辑未改、单测通过；标题分支已实测同逻辑分流 |
| 6 | open v2 AC-7/8 右键/块胶囊/浮层打开/只读滚轮 | 未逐项浏览器重跑；【单测】`shouldOpenLinkOnClick`（`popupOpen`、`detail:2/3`、`button:2`、非主键、`selectionNonEmpty`）+【本轮】AC-20 点击工具条不打开、AC-21-followup 粘贴链接普通单击不打开 +【静态】 | 否 | 既有手势逻辑未改；低风险 |
| 7 | open v2 AC-12 带空白存量外链 | 未单独浏览器重跑；【单测】`linkOpen.test.ts` trim 后返回原地址、非法字符拒绝 | 否 | 纯逻辑单测覆盖；低风险 |
| 8 | open v2 AC-14 表格外链点击打开、点击表格工具栏/行列把手不打开 | 表格内链接编辑/移除/删除已重跑（AC-4、AC-23-edit-regression）；表格外链点击打开未单独重跑（与正文同一 `onEditorLinkClick` 路径，`linkOpen.ts` 未改） | 否 | 同一路径+静态核对；建议后续补测表格单元格链接点击 |
| 9 | open v2 AC-15 双账号观察外链打开不改状态 | 未双账号重跑外链打开；【本轮】AC-14/AC-23-collab-conflict 双账号、AC-12/AC-23-edit-open-gesture 无 collab/save 请求、undo/服务器内容不变 +【静态】打开分支无文档事务 | 否 | 行为等价已覆盖；低风险 |
| 10 | open v2 AC-17（P1）显式“打开”入口 | 未交付；PRD §7.2 明确不阻断，AC-26 核对无该入口 | 否（不适用） | 后续按 `article-link-open.md` P1 单独立项 |
| 11 | v4 AC-6 同时改文字+地址 | 未重跑同时改两字段（AC-4/AC-5 分别重跑）；【单测】`updateLinkTransaction` 双字段 +【既有验收】 | 否 | 逻辑未改，单测覆盖；低风险 |
| 12 | v4 AC-9 浮层内“移除链接”点击 | 仅核对浮层存在该按钮（AC-3/AC-4），未点击；【单测】`removeLinkTransaction` +【既有验收】 | 否 | 逻辑未改；低风险 |
| 13 | v4 AC-13 点击正文外部关闭 | 仅重跑 Esc 与“取消”保持链接、不进撤销栈；点击正文外部沿用【既有验收】 | 否 | 关闭逻辑未改；低风险 |
| 14 | v4 AC-30 删除文字双账号协同冲突 | 沿用【既有验收】AC-30 +【单测】`linkEdit.test.ts` collaboration conflict；本轮重跑了协同冲突提示（AC-23-collab-conflict）与标题协同（AC-14） | 否 | 冲突检测逻辑未改；低风险 |
| 15 | v4 AC-31 部分快捷键上下文 | 正文空选区 `Ctrl/⌘+K`、浮层已开 `Meta+K` 不打开全局搜索已重跑（AC-1/AC-2/AC-3）；标题/评论输入框、阅读模式/reader 的全局搜索快捷键沿用【既有验收】AC-31（link-verify 二轮）+【静态】`BlockEditor.vue:5519-5528` | 否 | 快捷键注册未改；低风险 |
| 16 | AC-5/AC-12“未保存正文保留” | 未单独构造未保存编辑后点击；已实测正文文本不变、无 collab/save 请求、撤销/重做与服务器不变，标题点击分支只 emit `linkHeading`→`jumpToHeading` 不改文档事务 | 否 | 结构上只读；可接受为未直接实测子项 |
| 17 | AC-20 复制值粘贴回地址框/浏览器再解析定位 | 未单独执行；复制值与公式逐字符一致，AC-6 已实测同形态同文档 URL 的解析/保存/跳转 | 否 | 公式一致+AC-6 覆盖；低风险 |
| 18 | AC-12 阅读态跨链接选区（headless 鼠标拖拽不形成选区） | 脚本改用 Selection API 设置覆盖两链接的选区并验证阻挡；编辑态鼠标拖拽选区已直接形成并验证 | 否 | 真实浏览器选区引擎差异；选区拦截逻辑已由两种方式覆盖；严格说“阅读态鼠标拖线选区”未直接实测 |
| 19 | 历史版本预览、画板全屏 UI 全流程 | 未单独 E2E；沿用【既有验收】§9 +【静态】统一 `canEditLinks` 门控 | 否 | 门控未改；低风险 |
| 20 | `npm run build` | T2 记录成功，T3 未复跑（非必跑项） | 否 | typecheck 与 35 测试已独立通过；提交前可按常规流程复核 |
| 21 | 更小视口（高 <600px）或极长无断点地址的浮层布局 | 仅实测 1440×900 与 1024×600（高度 245.5–281.5px、不裁切、重叠 0）；更小视口未测 | 否 | CSS 有 `max-width: calc(100vw - 16px)` 与 `overflow-wrap: anywhere`；列为低风险残留，后续可补 |
| 22 | 既有缺陷：同标签切换阅读模式 Vue 报错 | T3 §6.5：基线 HEAD 同样复现；非本轮回归 | 否 | 见 §7.5；建议另立事项跟踪（该状态下 TOC/标题跳转可能失效） |
| 23 | 既有行为：粘贴 `ftp://` 瞬时锚点 | HEAD 基线同样；保存时服务端剥离 href、打开不执行 | 否 | 见 §7.4；建议另立事项评估是否在粘贴入口限制非白名单协议 |
| 24 | `autolink` 真实触发只记录于 QA 环境（headless Chrome + 测试配置） | T3 §6.4 条件性已触发；不同浏览器/输入法的差异未测 | 否 | 未对外宣称飞书行为；AC-21 通过标准要求“如实记录”，已满足 |
| 25 | 市场侧指标 M-1～M-4 提升 | 无埋点、无基线、不改后端 | 否 | 不宣称指标提升（§2） |

## 10. 交付判断

- **功能与成功标准**：F-1～F-7 全部通过验收，F-8～F-10 按规格不做且核对未做；SC-1～SC-6 达成（SC-4、SC-5 附已接受的边界口径）；五项用户核心需求全部达成。
- **质量与回归**：T3 最终判定 `approved`，AC-1～AC-26 全部通过，无阻断缺陷；typecheck、35 个默认测试文件、真实浏览器 37 个最终项目全部通过；回归基线来源清晰，未直接实测项已如实列明且均不阻断（§9）。
- **产品裁定**：R-1（AC-8 双重编码与解码规则）与 R-2（F-6 失效标题链接复制值）均接受当前实现，并已在 PRD v2.1 做最小澄清；未改变任何被 AC 覆盖的期望结果；不需返工。
- **文档状态**：仅修改 `docs/PRD/article-link-jump-optimization.md`（v2.1）并新增本报告；代码/测试/基线 PRD/旧验收/调研文档未动；未 commit/push。
- **结论**：**产品验收通过，可进入提交与知识库回填。** 提交后按项目约定回填知识库「更新计划」（空间 4 / page 12）与「更新日志」（空间 4 / page 13），状态以实际提交内容为准；R-4（粘贴 ftp）与 R-5（阅读模式切换 Vue 报错）建议另行登记跟踪，不属于本轮交付内容。

---

## 补充验收（2026-12-23）：用户追加需求 v3～v3.2（统一单击跳转、链接视觉、历史预览）

> 本章节为 2026-12-23 的二轮补充验收，追加在本报告 v2.1 验收结论之后。上文 §0～§10 的 v2.1 验收结论是当时的历史事实，仍保留不改；仅 §3 第 ⑤ 行与 §4/§5 中以“链接始终下划线 / `editor.css:98` 未改”为达成的证据按 PRD v3.1 §7.3 声明失效（链接外观改由本节按 AC-26 修订、AC-37～AC-43 验收），其余 v2.1 已验收规则与功能继续有效；被 v3 改写的旧 AC 预期以 PRD v3.2 为准。

### 11. 验收依据、材料与方式

**依据**：`docs/PRD/article-link-jump-optimization.md` **v3.2**（2026-12-23）：v3 统一单击跳转（改写 AC-5/6/9/10/11/12/13/21/22/23/24/25，新增 AC-27～AC-36）；v3.1 链接静止蓝字/悬停手形+下划线（D-10、F-11、5.4、6.8，AC-26 修订，新增 AC-37～AC-43，推翻 v2.1/v3 的“始终显示下划线”）；v3.2 的 P-1 不可编辑态 cursor 口径（修订 AC-38/AC-40、5.4、D-10、F-11）、D-11 历史版本预览方案 A（新增 5.5、AC-44，修订 AC-12、AC-34）以及 D-2 要求确认（PRD 不改）。用户两轮追加要求原话见 PRD 头部。

**材料**：

| 材料 | 位置 / 摘要 |
| --- | --- |
| T7-impl（v3 统一手势实现，已提交） | commit `7a4c1d5`：`web/src/editor/BlockEditor.vue`（+10/−5）、`linkOpen.test.ts`（+214/−21）、`linkOpen.ts`（+41/−15）；报告 `.../artifacts/T7-impl/T7-impl-a1-report.md`、diff `T7-impl-a1.diff` |
| T10-style-impl（v3.1 视觉实现，已提交） | commit `31bd111`：仅 `web/src/styles/editor.css`（+2/−1：`.doc-body a` 去 `underline`、新增 `.doc-body a:hover { cursor: pointer; text-decoration-line: underline; }`，保留 `polish.css:354` 的 1px/3px）；报告 `.../artifacts/T10-style-impl/T10-style-impl-a1-report.md`、diff |
| T12-prd-v32（PRD v3.2，未提交） | `docs/PRD/article-link-jump-optimization.md`（工作区 `M`，+109/−43：版本头与 v3/v3.1/v3.2 修订说明、D-10/D-11、F-11、5.4/5.5、AC-12/34/38/40 改写、AC-44、SC-7/SC-8）；报告 `.../artifacts/T12-prd-v32/T12-prd-v32-a1-report.md` |
| T11-verify 独立验证（对象 v3.1，HEAD `31bd111`） | `.../artifacts/T11-verify/T11-verify-a1-report.md`（163 行，简称 **T11**）、摘要 `T11-verify-a2-report.md`。判定 **rejected**：阻断 D-1（历史预览标题链，AC-12 历史预览部分/AC-34）、中 D-2（修饰键单击在 AC-5/AC-30 顺序流程丢失既有选区）、P-1（AC-40 cursor 口径需求歧义）；其余 AC-1～4、6～11、13～22、26～29、31～33、35～38、39、41～43 实测通过。证据：`T11-verify/logs/`（16 个文件，含 `results.jsonl`、`t_titles.log`、`t_gestures.log`、`t_hover.log`、`t_preview2.log`、`t_focus.log`、`t_validate.log`、`typecheck.log`、`testboard.log`）、`screenshots/`（9 张：`AC-29-title-jump-flash.png`、`AC-34-preview-default-diff.png`、`AC-34-preview-original.png`、`AC-37-edit-static.png`、`AC-38-read-static.png`、`AC-39-edit-hover-underline.png`、`AC-40-read-hover.png`、`AC-42-hover-toolbar.png`、`AC-43-removed-link.png`）、`scripts/` |
| T13-fix（D-1/D-2 修复，未提交） | 报告 `.../artifacts/T13-fix/T13-fix-a1-report.md`；工作区 7 个前端文件 `M`：`web/src/components/HistoryPanel.vue`（+15/−4）、`VersionDiff.vue`（+191/−2）、`web/src/editor/BlockEditor.vue`（+115）、`linkOpen.ts`（+73）、`linkOpen.test.ts`（+191）、`linkHeadings.test.ts`（+44）、`web/src/views/PageView.vue`（+12/−2）；合计 +641/−8（不含 PRD） |
| T14-verify 独立复验（对象 v3.2 修复后工作区，HEAD `31bd111` + T12/T13 未提交改动） | `.../artifacts/T14-verify/T14-verify-a1-report.md`（简称 **T14**，报告+交接摘要；判定 **approved**）；证据：`logs/results.jsonl`（112 条记录、55 个唯一用例名最新记录全部 PASS）、`logs/t_ac44.log`、`t_d2.log`、`t_hover.log`、`t_titles.log`、`t_gestures.log`、`t_validate.log`、`t_ac10.log`、`t_collab.log`、`t_ui.log`、`t_misc.log`、`t_misc2.log`、`typecheck.log`、`testboard.log`、`static_check.log`、`qa_frontend.log`；`screenshots/` 9 张 `AC-44-*.png`；`scripts/`（`launch_v32.py`、`t_ac44.py`、`t_d2.py`、`t_hover.py`、`t_titles.py`、`t_gestures.py` 等） |
| 既有基线（沿用，未重跑） | T3-verify 对 PRD v2/v2.1 的 `approved`（`.../artifacts/T3-verify/T3-verify-a1-report.md`）、`docs/reviews/article-link-edit-acceptance.md`、`article-link-edit.md` v4 与 `article-link-open.md` v2 的修订关系见 PRD 7.1/7.2；T11/T14 均沿用 T3 证据处理未重跑旧条款 |

**方式**：只读核对 PRD v3.2、T11/T13/T14 报告、T14 结果/日志/截图清单与 T11 报告、T7/T10 已提交 diff 及当前工作区 `git status --short`/`git diff --stat`；**未重复运行** `typecheck`、`test:board` 或任何浏览器用例，未启动/停止服务，未改代码/测试/其它 PRD/旧验收/调研文档，未 commit/push。下文逐条标注证据来源：**【T14 实测】**＝T14 的独立真实 Chrome 用例/命令/静态核对；**【T11 实测】**＝T11 在 v3.1 上的实测；**【沿用 T11/T3】**＝未由 T14 直接重跑、沿用既有独立证据；**【局限】**＝未直接实测，不得写成已验证。

### 12. 总体结论

**产品验收结论：通过，用户两轮追加需求均达成；可交付；可进入提交与知识库回填。**

- **用户追加要求 ①「不区分‘阅读’‘编辑’状态，都要能跳转」：达成。** 编辑态、阅读模式、只读角色、历史版本预览“原文/差异”与版本对比 Modal 的普通主键单击均按统一规则打开/跳转：外链新标签打开（`opener=null`）；有效标题链在当前标签定位（展开折叠、滚动、约 2 秒 `toc-flash-overlay` 高亮、写 hash；同 hash 再点不重复写历史）；失效/未命中/无法解码/畸形片段 toast“未找到该标题”，不滚动、不改 hash、不新开标签；编辑态 `Ctrl/⌘+单击` 仍打开并保留原选区/光标；拖拽、长按、跨链接选区、浮层打开、双击/三击后续点击与 UI 点击均不误开（T14 直接复跑 AC-5～22、AC-26～AC-44 全部 PASS；T11 在 v3.1 上亦实测通过除 D-1/D-2/P-1 外的同类项）。
- **用户追加要求 ②「鼠标移到链接上光标应该变成手指且链接的文字出现下划线，现在一直是输入光标。链接文字在文章中用蓝色高亮显示即可」：达成。** 静止态正文与表格链接为链接蓝 `rgb(51, 112, 255)`、无下划线、无背景高亮；真实鼠标悬停链接文字时即时（实测约 60–74ms，早于 900ms 工具条）`cursor: pointer` + `text-decoration-line: underline`（1px/3px、下划线色随文字蓝）；移出后下划线消失、颜色仍蓝、`:hover` 为 false、不显示工具条/浮层、不打开链接；编辑态恢复文字输入光标 `text`（T14 AC-37～AC-43；T11 在 v3.1 上同项实测通过，T13-fix 未改 `editor.css`）。不可编辑态移出后 `cursor: pointer` 为 v3.2 接受的浏览器默认值（P-1，T14 AC-40 按新口径通过）。
- **范围与交付约束**：v3～v3.2 改动限于前端编辑器、链接纯逻辑与单测、页面路由/滚动与样式；未改后端接口、数据库、协同协议、`schema.ts`、`linkOpen.ts` 外链白名单或第三方依赖（T14 `static_check.log` 与 AC-25；T7 `7a4c1d5`、T10 `31bd111` 提交范围核对）。
- **T11 判 `rejected` 的三项已全部闭环**：D-1 经 T13-fix 修复并由 T14 AC-44（14 组）+ AC-12/AC-34 复验通过；D-2 经 T13-fix 修复并由 T14 AC-5、AC-30 原两个顺序流程复验通过；P-1 由 v3.2 澄清 AC-40 口径后由 T14 AC-40 按新口径通过（属需求歧义澄清，非实现返工）。T14 独立复验判 **approved**；无阻断缺陷。
- **未直接实测项与既有问题**（系统邮件客户端分支、物理触屏、Firefox/Safari、D-2 `setTimeout(0)` 仅 Chrome 实测、只读态真实拖拽未形成跨链接选区、`LOCALHOST` 主机大小写、既有 R-4/R-5、AC-1～AC-4 与部分 AC-23 沿用等）均逐项列于 §17，评估均为**非阻断**，按 §17 如实对外表述，不写成已验证。
- **当前工作区尚未提交**：`git status --short` 显示 `docs/PRD/article-link-jump-optimization.md`（v3.2）+ T13-fix 7 个 `web/` 文件为 `M`，另有其它任务的 `docs/PRD/table-text-block-adjustments.md`（T15，`??`，不属本轮、未触碰）；本报告追加章节为本次唯一改动。按约定由 Janus 统一提交并回填知识库，不影响本验收结论。

### 13. 用户两轮追加需求与成功标准达成表

| 编号 | 用户需求 / 成功标准 | 结论 | 产品判定与证据 |
| --- | --- | --- | --- |
| U-1 | ① 编辑态普通主键单击外链新标签打开（正文首字/末字/内部空格/中部、表格单元格），同时光标落在点击位置，不产生文档/撤销/协同/保存变化 | **达成** | T14 实测 AC-27（`t_gestures.log`：每项 1 个新标签、`opener=null`、当前 URL/hash/滚动不变、光标在链接、未保存文字保留、无写请求/浮层）；T14 实测 AC-28 ②、AC-36、AC-41 ①；T11 实测 AC-27（v3.1）同向通过 |
| U-2 | ① 编辑态普通主键单击有效标题链（`#<slug>` 与同文档完整 URL+`#<slug>`）在当前标签定位、展开折叠、约 2 秒高亮、写 hash；不新开标签、不改正文/撤销/协同 | **达成** | T14 实测 AC-5、AC-6（四变体）、AC-11、AC-13、AC-29（含同 hash 再点+后退）、AC-12（编辑 plain）；`t_titles.log`/`t_d2.log`；T14 实测 AC-41 ①（悬停后单击标题链）；T11 实测同项（除 D-2 子项） |
| U-3 | ① 编辑态 `Ctrl/⌘+单击`（含跨链接选区下）打开并保留点击前既有选区/光标 | **达成** | T14 实测 AC-28 ①（外链 `⌘+单击` 保留选区）、AC-5（`t_d2.log` 完整顺序流程 16 checks：`Meta click: selection preserved`）、AC-30（`AC-30-顺序流程` 11 checks：选区文本与 Range 前后完全一致）、AC-10-edit-meta、AC-12 edit Meta cross、AC-11 edit Meta、AC-29/AC-36 `⌘+单击`；T11 曾因此判 D-2，已修复 |
| U-4 | ① 阅读模式 / 只读角色普通单击同一规则（外链新标签、标题链当前标签跳转、无工具条/浮层、不产生文档/撤销变化） | **达成** | T14 实测 AC-34（read plain external/title）、AC-12（read plain、reader plain、reader plain external）、AC-10-read-plain/reader-plain、AC-40；T11 实测 AC-34/AC-12/AC-10 同项通过 |
| U-5 | ① 历史版本预览（“原文”只读 BlockEditor、“差异” VersionDiff、版本对比 Modal）标题链按当前文档实时标题集合在当前标签定位、不新开标签；未命中 toast“未找到该标题”；外链仍新标签；预览模态/内容/模式、正文、撤销/协同、未保存编辑不变；无工具条/浮层 | **达成** | T14 实测 AC-44 14 组全过（`t_ac44.log`：V1 原文/差异、V2、V3、V4、版本对比 Modal、其它地址 7+7、点击边界 33+88、预览无工具条浮层 2、live-drift-miss 4、live-restore-hit 34、本地实时标题编辑 18）；T14 实测 AC-34（`history preview plain external/title`、`no new tab`、`no hover toolbar`）、AC-12；T11 该死项（D-1）已修复 |
| U-6 | ② 静止态链接蓝字、无下划线、无背景高亮（编辑态正文/表格、阅读模式、只读角色、历史预览原文/差异） | **达成** | T14 实测 AC-37（6 链接：4 正文+2 表格，`color=rgb(51, 112, 255)`、`tdl=none`、`bg=rgba(0, 0, 0, 0)`）、AC-38（阅读/只读/历史预览原文/差异同断言）、AC-40 静止/移出同样；T11 实测 AC-37/AC-38 同项通过（截图 `AC-37-edit-static.png`、`AC-38-read-static.png`） |
| U-7 | ② 悬停链接文字：手形 `cursor: pointer` + 下划线，即时出现（不等 900ms 工具条）；移出恢复（编辑态 `text`；不可编辑态下划线 none、仍蓝、`:hover` false、无工具条/浮层、不打开；cursor 接受默认 pointer） | **达成** | T14 实测 AC-39（6 链接 hover 60–74ms：`cursor=pointer`、`tdl=underline`、`tdc=rgb(51, 112, 255)`、1px/3px；移出 none/non-pointer/仍蓝）、AC-40（阅读/只读/预览原文/差异：hover pointer+underline+blue，移出 none/not hovered/仍蓝，`__cursor_samples` 记录 out_cursor=pointer 并按 v3.2 接受）、AC-41、AC-42（悬停即时、900ms 工具条不变、移入工具条链接恢复 none/non-pointer、移回再现、hide 612ms）、AC-43（移除链接后非蓝/非 pointer/无手形无下划线，撤销恢复）；T11 实测 AC-39/40/41/42/43 同项通过（截图 `AC-39-edit-hover-underline.png`、`AC-40-read-hover.png`、`AC-42-hover-toolbar.png`、`AC-43-removed-link.png`） |
| U-8 | 兼容：悬停工具条 900ms/600ms、复制链接、编辑链接入口（工具条/表格工具栏/`Ctrl/⌘+K`/BubbleMenu）、拖拽/长按/移出/滚轮/双击三击/浮层/UI/菜单不误开、跨链接选区阻挡、打开不改文档/撤销/协同/未保存编辑 | **达成** | T14 实测 AC-19（hide 602ms）、AC-20、AC-30、AC-31、AC-32、AC-33、AC-35、AC-36、AC-41、AC-42、AC-12、AC-28；T11 实测同项（AC-19/20/28/30 除 D-2/31/32/33/35/36/41/42）通过 |
| U-9 | SC-7（v3 统一手势新增/改写 AC-27～AC-36、AC-44）与 SC-8（v3.1 视觉 AC-37～AC-43 及 v3.2 AC-40 口径） | **达成（部分沿用见 §14）** | 见 §14 逐条；AC-27～AC-44 均由 T14 实测覆盖（AC-23/24/25 见 §14；AC-1～AC-4 沿用） |
| U-10 | SC-1～SC-6（v2.1 已验收能力，除 v3/v3.1 明确推翻的旧规则外无回归） | **达成（部分沿用 T11/T3；见 §14）** | AC-7/8/15～18/21/22/26 由 T14 直接复跑通过；AC-1～AC-4 沿用 T11/T3；AC-23 来源矩阵见 §14；SC-4/SC-5 的既有边界口径（R-2/R-4）不变 |

### 14. 受影响 AC 逐条结论（PRD v3.2 AC-1～AC-44）

> 证据均来自 `artifacts/T14-verify/logs/`（除非注明 T11 或沿用）。`results.jsonl` 按用例名取最新一条：112 条记录、55 个唯一名称全部 `passed=true`；下列标【T14 实测】的名称均在此 55 个名称内（AC-5、AC-30 另有 `AC-5-干净页回归`、`AC-30-顺序流程` 两个附加名称）。

**14.1 本轮闭环重点项（T11 曾判 rejected 或 v3.2 新增/改写的核心项）**

| AC | 类型与来源 | 结论 | 证据与说明 |
| --- | --- | --- | --- |
| AC-44 | v3.2 新增；【T14 实测】 | **通过** | `t_ac44.log` 14 组、9 张截图。**V1**（当前命中）原文 36 checks、差异 38 checks：`#流程图`（形式 A）与同文档完整 URL+`#%E6%B5%81%E7%A8%8B%E5%9B%BE`（形式 B）两视图普通单击均不新开标签（差异 `defaultPrevented=true`、无原生新标签），当前标签写 hash `流程图`、滚动并出现约 2 秒 `.toc-flash-overlay`、预览模态保持打开、预览内容/模式与正文/撤销不变、无工具条/浮层；V1 外链 `https://example.com/a` 在差异视图新标签打开且 `opener=null`。**其它地址**（V1 原文/差异各 7 checks）：mailto 仅 delegate 拦截验证、`/legacy`/裸域/畸形 `#%E0%A4%A`/双重编码 `#%25…` 不打开、不执行、不新开标签（原文畸形/双重编码 toast 未找到）。**真实点击边界**：原文 33 checks、差异 88 checks（拖拽/长按/移出/滚轮/修饰键/`detail>1`/跨链接选区等不跳转且不新开标签）。**V2** 34 checks：当前无 slug `旧标题`，两视图 `#旧标题` 均 toast“未找到该标题”、不滚动/不改 hash/无新标签。**V3** 37 checks：快照自身标题集合无 `流程图`（快照标题为 `流程总览`）、当前文档有 → 两视图均按当前实时集合命中并跳转，不 toast。**V4** 35 checks：快照有 `流程图`、当前已改名/删除 → 两视图均 toast“未找到该标题”。**版本对比 Modal** 35 checks：同规则。**实时性附加**：`AC-44-live-drift-miss`（当前标题删除后 V1/V3 改判未命中）、`AC-44-live-restore-hit`（恢复后 V4/V1 再命中）、`AC-44-本地实时标题编辑`（历史侧栏打开时本地未保存改标题后按实时集合 miss 且 `writesSinceEdit=[]`）全过。截图 `AC-44-V1-orig-hit.png`、`AC-44-V1-diff-hit.png`、`AC-44-V2-*-miss.png`、`AC-44-V3-*-hit.png`、`AC-44-V4-*-miss.png`、`AC-44-compare-hit.png` |
| AC-12 | v3 改写；v3.2 历史预览部分具体化；【T14 实测】 | **通过** | T14 `AC-12`（`t_titles.log`）：编辑 plain/⌘+单击、阅读 plain、只读角色 plain 标题链跳转+高亮+写 hash+无新标签、只读无工具条/无浮层；跨链接选区在编辑 plain、编辑 ⌘、阅读 plain 均阻挡（折叠后下一次普通单击恢复跳转；编辑 ⌘ 跨链接选区保留选区）；标题链拖到链接外形成选区、不跳转不改 hash；reader plain external 新标签 `opener=null`。AC-12 的“同 hash 再点不增历史、后退回无 hash”子项由 T14 `AC-29` 实测（`same hash click: re-scroll & fresh flash, no new history entry`、`back after same-hash re-click returns to hash-less URL`）覆盖。**历史版本预览部分**由 T14 的 AC-34（`history preview plain title` 等）与 AC-44 两视图实测覆盖：原文/差异普通单击标题链在当前标签按当前文档实时标题集合定位、不新开标签、无工具条/浮层。T11 曾判“历史预览部分未通过（D-1）”，T13-fix 后已由 T14 复验通过 |
| AC-34 | v3 改写；v3.2 历史预览部分具体化；【T14 实测】 | **通过** | T14 `AC-34`（`t_titles.log`）：阅读模式 plain external 新标签 `opener=null`、plain title 当前标签跳转+flash+hash、无工具条/浮层；历史版本预览外链新标签 `opener=null`、标题链 `jumps/highlights+hash in current tab`、`no new tab`、`no hover toolbar`；另 AC-44 V1 原文/差异覆盖两视图标题链两形式与外链。T11 曾判 AC-34 未通过（D-1），已修复并复验通过 |
| AC-5 | v3 改写；【T14 实测】 | **通过** | T14 `AC-5`（`t_titles.log`）：`#流程图` 校验通过无错无预览、保存 `#流程图`；普通单击 hash `流程图`、flash 覆盖 H2、滚动可见、无新标签、光标在链接、无正文/撤销变更、flash 约 2 秒（~1s 在 / ~2.4s 消失）；`⌘+单击` hash+flash、无新标签、**保留原选区 `普通文字`**、无文档/撤销变更。T14 `AC-5-干净页回归`（6 checks：干净页 Meta 保留选区、普通单击折叠为光标、拖拽选字不打开、无 pageerror）。T11 曾因顺序流程选区被清空判 AC-5 未通过（D-2），已修复；T14 原顺序流程（创建→普通单击等待工具条→拖选 `普通文字`→⌘+单击）16 checks 全过（`t_d2.log`） |
| AC-30 | v3 改写；【T14 实测】 | **通过** | T14 `AC-30`（`t_gestures.log`）：链接内拖拽>6px 不打开且形成选区、拖到链接外不打开、长按 640ms 不打开、移出再移回不打开、仅按下不抬起不打开、按下滚轮取消不打开、干净页跨链接选区普通单击 A 阻挡且光标落点击点、⌘+单击 A 阻挡并保留选区、折叠后普通单击 A 外链新标签/普通单击 B 标题链跳转；T14 `AC-30-顺序流程`（11 checks）：跨链接选区→普通单击 A（阻挡）→重新拖选区→⌘+单击 A 保留选区（文本与 Range 完全一致）、无正文/撤销/写请求、无 pageerror。T11 曾因顺序流程选区被清空判 AC-30 未通过（D-2），已修复 |
| AC-40 | v3.1 新增；v3.2 P-1 改写 cursor 口径；【T14 实测】 | **通过（按 v3.2 新口径）** | T14 `AC-40`（`t_hover.log`）：阅读模式、只读角色（各 6 链接含表格）与历史预览原文/差异（`示例` 外链）：悬停即时 `cursor=pointer`、`tdl=underline`、蓝、透明背景；移出后 `tdl=none`、`:hover=false`、仍蓝、无工具条/浮层、不打开/不改 hash/不改文档；`__cursor_samples` 记录各链接 `out_cursor=pointer`，按 v3.2 接受为浏览器默认值；编辑态 AC-39 `text→pointer→text` 不变。T11 曾按 v3.1 字面“`cursor !== 'pointer'`”记未通过（P-1 需求歧义），v3.2 澄清后 T14 按新口径通过 |

**14.2 其余 AC 逐条（AC-1～AC-43）**

| AC | 来源 | 结论 | 证据与局限 |
| --- | --- | --- | --- |
| AC-1 | 【沿用 T11/T3】 | **通过（未由 T14 重跑）** | T14 报告注明 AC-1～AC-4 等未变更项沿用 T11/T3 证据；T11 `logs/t_focus.log` AC-1 通过（选区预填、焦点地址、不覆写）；T3 v2.1（本报告 §5）通过；T13-fix 未改 F-1 焦点策略（改动集中在历史预览接线、修饰键选区恢复与手势辅助）→ 低风险沿用 |
| AC-2 | 【沿用 T11/T3】 | **通过（未由 T14 重跑）** | 同上：T11 `t_focus.log` AC-2（空段落焦点“链接文字”、stored marks 继承）通过；T3 v2.1 通过 |
| AC-3 | 【沿用 T11/T3】 | **通过（未由 T14 重跑）** | 同上：T11 `t_focus.log` AC-3（三入口预填、焦点地址全选、不叠加、Tab/Esc）通过；T3 v2.1 通过 |
| AC-4 | 【沿用 T11/T3】 | **通过（未由 T14 重跑）** | 同上：T11 `t_focus.log` AC-4（表格内三种状态）通过；T3 v2.1 通过 |
| AC-6 | 【T14 实测】 | **通过（一项子面未直接实测，见右）** | T14 `t_titles.log` AC-6：四种同文档 URL 变体预览 `将保存为 #发生的发`、保存 `#发生的发`，编辑普通单击与 `⌘+单击` 均当前标签跳转+高亮+无新标签、普通单击光标落链接、⌘ 保留选区。备注：QA origin 为 `127.0.0.1:15197`，变体④以协议大写同源变体 `HTTP://127.0.0.1:15197` 验证；`LOCALHOST` 主机名大小写子面未直接实测（静态同源规则未改），非阻断（§17-6） |
| AC-7 | 【T14 实测】 | **通过** | T14 `t_validate.log` AC-7：重复标题链 `#流程图`/`#流程图-2`/`#流程图-2-2`/`#flow-chart`/`#%66low-chart`/`#%E6%B5%81%E7%A8%8B%E5%9B%BE` 校验/保存/预览符合 |
| AC-8 | 【T14 实测】 | **通过** | T14 `t_validate.log` AC-8：`#不存在`、`#bar`、`#%E4%B8%8D%E5%AD%98%E5%9C%A8`、`#Flow-Chart`、`#%25E6%B5%81%E7%A8%8B%E5%9B%BE`、同文档 URL+`#不存在` 均禁用、`role=alert`“当前文档中未找到该标题”、Enter 不提交、正文不变 |
| AC-9 | 【T14 实测】 | **通过** | T14 `t_misc.log` AC-9：七种非同文档/带 query/无片段/异 origin 的 HTTP(S) URL 校验通过、无标题错误/无预览、按原输入保存，各状态打开手势均新标签且不当前标签跳转。既有观察（T11 O-1）：新标签初始 document 请求等于原地址，同源 SPA 目标页路由随后改写最终 URL，属目标页既有行为，非链接打开地址改写 |
| AC-10 | 【T14 实测】 | **通过** | T14 `t_ac10.log` 四项：edit-plain、edit-meta、read-plain、reader-plain 点击失效 `#旧标题` 均 toast“未找到该标题”、无新标签/hash/滚动/flash、不改正文/href/撤销、无浮层；edit-meta 保留选区 |
| AC-11 | 【T14 实测】 | **通过** | T14 `t_titles.log` AC-11：折叠后编辑 plain、编辑 Meta、阅读 plain 均展开折叠、滚动+flash、写 hash、无新标签、正文与保存地址不变；编辑 plain 光标落链接 |
| AC-13 | 【T14 实测】 | **通过** | T14 `t_titles.log` AC-13：改地址 `#流程图` 为一步历史；撤销恢复外链、重做恢复标题；重做后普通/⌘ 单击定位+高亮；Esc/取消不入撤销栈 |
| AC-14 | 【T14 实测】 | **通过** | T14 `t_collab.log` AC-14：A 输入时 `#临时标题` 有效；B 改名后 A 实时禁用+“当前文档中未找到该标题”、Enter 不提交/不关闭、正文无错链 |
| AC-15 | 【T14 实测】 | **通过** | T14 `t_validate.log` AC-15：7 个裸域名/`localhost` 输入预览 `将保存为 http://…` 并保存对应 `http://`（不改 https、保留大小写/路径/查询/片段）；两个显式协议无预览原样保存 |
| AC-16 | 【T14 实测】 | **通过** | T14 `t_validate.log` AC-16：纯邮箱补 `mailto:` 并预览（保留大小写）；显式 `MAILTO:`/`HTTPS://Example.COM/A?x=1#H`/`HTTP://Example.com` 无预览原样保存，无重复协议 |
| AC-17 | 【T14 实测】 | **通过** | T14 `t_validate.log` AC-17：初始空白禁用无错误；27 个非法输入（含 `#`、`# a`、`#%E0%A4%A`、危险/非白名单协议等）禁用、同一新一般错误文案、`role=alert`、Enter 不提交/焦点留地址、正文不变；清空/三空格同样 |
| AC-18 | 【T14 实测】 | **通过** | T14 `t_validate.log` AC-18：`/legacy` 仅改文字可用/保留 `/legacy`，重开改回 `/legacy` 禁用+一般错误，改 `example.com` 预览并保存；`#旧标题` 仅改文字保留，改回禁用+“当前文档中未找到该标题”，改 `#流程图` 通过保存 |
| AC-19 | 【T14 实测】 | **通过** | T14 `t_hover.log` AC-19：工具条移入后保持 ≥600ms；离开后隐藏 602ms（450～820 区间）；重新进入取消隐藏；只读/阅读无工具条。T11 实测 601–607ms 同向通过 |
| AC-20 | 【T14 实测】 | **通过** | T14 `t_hover.log` AC-20：可访问名“复制链接”；外链/邮件/`/legacy`/`#流程图`/同文档 URL+`#流程图` 复制值符合 F-6；成功 toast；剪贴板拒绝 toast“复制失败，请检查浏览器剪贴板权限”；无打开/导航/正文/撤销变化 |
| AC-21 | 【T14 实测】 | **通过（如实记录触发情况）** | T14 `t_misc2.log` AC-21：`schema.ts:192` 保持 `autolink:true`/`defaultProtocol:'https'`/协议 `http/https/mailto`；生成锚点仅用允许协议；不生成 `#slug`；粘贴 `javascript:` 不生成；生成锚点普通单击新标签；`observed` 记录本轮键盘输入 URL/邮箱+空格未触发、粘贴触发（与 T11 O-5 一致）；未写成飞书行为 |
| AC-22 | 【T14 实测】 | **通过** | T14 `t_misc.log` AC-22：另一文章 key 同源 URL+`#某标题` 按原输入保存；编辑 plain/Meta、阅读 plain 均新标签打开、当前标签无 hash/跳转、不校验目标页标题 |
| AC-23 | 【部分直接+沿用】 | **通过（来源见右）** | T14 未逐条重跑 v4/v2 全部 AC；与本轮变更相关的回归由 T14 直接复跑的 AC-5～22、AC-26～AC-44 覆盖（含双字段/移除/撤销、表格、只读/阅读、协同、`mailto:`、错误文案、白名单、无 prompt 等）；其余未变条款沿用 T11 §3 AC-23（v3.1 上部分直接复跑 + T3 v2.1）与 T3 `approved`（本报告 §5）及 35 个测试文件通过；未写成全量已实测 |
| AC-24 | 【T14 实测（命令）+ T11】 | **通过** | T14 `typecheck.log`（`vue-tsc --noEmit` 退出 0）、`testboard.log` 末行 `ok 35 test file(s) in 13084 ms`（含 `linkEdit.test.ts`、`linkOpen.test.ts`、`linkHeadings.test.ts`）；T11 复跑 `12983 ms`；T11 核对 `linkOpen.test.ts` 按 v3 更新旧断言并新增矩阵、未删弱既有有效断言、外链白名单断言保持；T14 报告称新/改单测仅追加断言、无删弱 |
| AC-25 | 【T14 静态 + 本补充验收静态】 | **通过** | T14 `static_check.log`：`git diff --name-status` 仅 `docs/PRD/article-link-jump-optimization.md` + 7 个 `web/` 前端文件；`untouched exit=0`（后端 `src/`、`pom.xml` 等未改）；`schema.ts`、外链白名单逻辑未改；T15 `docs/PRD/table-text-block-adjustments.md` 为其它任务未跟踪新文件、未计入且未修改。T7 `7a4c1d5` 仅 3 个编辑文件、T10 `31bd111` 仅 `editor.css`；T11/T14 均记录无后端/DB/协同协议/依赖/旧文档改动；本补充验收开工时 `git status --short` 与之一致，且本报告只追加章节 |
| AC-26 | 【T14 实测】 | **通过（按 v3.1 修订后口径）** | T14 `t_misc2.log` AC-26：工具条含 URL 摘要+编辑/移除/删除/复制链接，无“打开链接/复制原始网页链接”；浮层无多余入口；斜杠菜单无 `/link`；无链接/标题/卡片视图、标题候选/持久 ID；移除链接与删除文字为两个独立按钮；链接静止态/悬停态见 AC-37～AC-43（v3.1 改写“始终下划线”为静止蓝无下划线+悬停手形下划线） |
| AC-27 | 【T14 实测】 | **通过** | T14 `t_gestures.log` AC-27：编辑态正文首字/末字/内部空格/中部与表格单元格链接普通单击均 1 新标签 `https://example.com/a`、`opener=null`、当前 URL/hash/滚动不变、光标落链接、无浮层/文档/撤销/保存变更；未保存文字保留并可打开 |
| AC-28 | 【T14 实测】 | **通过** | T14 `t_gestures.log` AC-28：预选后 ⌘ 单击新标签+保留选区；普通单击新标签+选区折叠为点击处光标；mac Ctrl/Alt/Shift/中键/右键不打开（右键原生菜单可用）；无文档/撤销/写变化 |
| AC-29 | 【T14 实测】 | **通过** | T14 `t_titles.log` AC-29：未保存编辑保留；`#流程图` 与同文档 URL+`#%E5%8F%91…` 普通单击分别 hash `流程图`/`发生的发`+flash+滚动+无新标签+光标落链接+历史 +1；同 hash 再点重新滚动+新 flash 节点且历史不增；后退回无 hash |
| AC-31 | 【T14 实测】 | **通过** | T14 `t_gestures.log` AC-31：外链双击总 1 新标签；标题链首击跳转、第二击不重复触发；三击外链总 1 新标签；按下移动>6px 选字不打开 |
| AC-32 | 【T14 实测】 | **通过** | T14 `t_ui.log` AC-32：浮层打开后普通单击链接/另一条/浮层外仅关闭浮层不打开、不改正文，下次有效单击正常；工具条编辑/移除/删除/复制与 URL 摘要各自动作不打开；块胶囊/评论锚点/表格工具栏/行列把手不打开；右键菜单可用；长按不打开 |
| AC-33 | 【T14 实测】 | **通过** | T14 `t_ui.log` AC-33：编辑链接改文字保留地址，改名后普通单击仍打开；拖选后 `⌘+K` 打开该链接编辑浮层不打开链接；方向键入链接后 `⌘+K` 打开浮层；普通单击打开落光标后切回原标签 `⌘+K` 打开编辑浮层且非全局搜索；Esc 无变更/不入撤销栈 |
| AC-35 | 【T14 实测】 | **通过（mailto 仅拦截验证，见局限）** | T14 `t_gestures.log` AC-35：`mailto` 隐藏 delegate 锚点被创建且 href 原样含中文参数（**拦截 `HTMLAnchorElement.prototype.click`，系统邮件处理程序未调用**），当前页无导航/刷新、无新标签/弹窗/正文/撤销/写请求/对话框；`/legacy`、`example.com`、`#旧标题`（toast）符合；存量 `javascript:`/`data:`/`file:` 渲染纯文本点击无动作；DOM 注入 `javascript:`/`data:`/`file:`/`ftp:` 原始锚点点击均被 `preventDefault` 拦截、无执行/导航/新标签。**局限**：系统邮件客户端分支未实测（§17-1） |
| AC-36 | 【T14 实测】 | **通过** | T14 `t_collab.log` AC-36：A 未保存 `未保存文字`、普通单击外链新标签/标题链当前标签跳转+flash+hash，正文/撤销/协同/保存不变、未保存文字仍在；`⌘+单击` 外链新标签且原选区保留；无 collab steps/保存 PUT；B 状态前后一致 |
| AC-37 | 【T14 实测】 | **通过** | T14 `t_hover.log` AC-37：编辑态 6 个链接（外链/标题/mailto/`/legacy`/表格外链/表格标题）`color=rgb(51,112,255)`、`tdl=none`、`bg=rgba(0,0,0,0)`、1px/3px、静止 cursor=text；无工具条/浮层。T11 实测同项通过（截图 `AC-37-edit-static.png`） |
| AC-38 | 【T14 实测】 | **通过（按 v3.2 末句口径）** | T14 `t_hover.log` AC-38：阅读模式、只读角色（各 6 链接含表格）、历史预览原文（只读 BlockEditor）、差异（VersionDiff）静止均蓝/none/透明背景；不可编辑态无工具条/浮层；阅读/只读/预览的静止 `cursor` 记录为 `pointer`（v3.2 接受）。T11 实测 AC-38 通过（截图 `AC-38-read-static.png`） |
| AC-39 | 【T14 实测】 | **通过** | T14 `t_hover.log` AC-39：6 类链接真实鼠标移到链接文字 60–74ms（<900ms、工具条未出）即 `cursor=pointer`、`tdl=underline`、`tdc=rgb(51,112,255)`、thickness 1px/offset 3px、背景透明；移出到相邻普通文字后 `tdl=none`、`cursor=text`（非 pointer）、仍蓝、无打开/文档变更 |
| AC-41 | 【T14 实测】 | **通过** | T14 `t_hover.log` AC-41：悬停确认 pointer+underline 后不先移出：① 普通单击外链新标签 `opener=null`+光标落链接、无浮层；单击标题链当前标签跳转+flash+光标落链接；② 按下拖>6px 选字不打开/不改 hash；③ 选字后悬停+⌘ 单击新标签且选区保留；④ 仅悬停不打开无 toast；⑤ 移出后点普通文字不触发；全程无正文/撤销/写变更 |
| AC-42 | 【T14 实测】 | **通过** | T14 `t_hover.log` AC-42：① 移入即 pointer+underline、工具条约 929ms 出现（阈值内）期间保持；② 移入工具条后链接立即 `tdl=none`/`cursor=text`，工具条停留 100/350/600/720ms 均显示；③ 真实点击“复制链接”写剪贴板+toast、链接当时已静止；“编辑链接”打开浮层不打开链接，工具条按钮/输入框 `tdl=none`、不在 `.doc-body`；④ 移回链接再 pointer+underline；⑤ 移出空白隐藏 612ms；⑥ 浮层打开时悬停链接按 hover 显示、移开恢复，点击链接/外部仅关闭浮层不打开；无正文/撤销/写变更 |
| AC-43 | 【T14 实测】 | **通过** | T14 `t_hover.log` AC-43：点“移除链接”后文字 `示例` 保留、`parentTag=P`、`color=rgb(43,48,55)`（与普通正文一致）、静止/悬停 `tdl=none`、`cursor=auto`（非 pointer）、无工具条、点击不打开/不跳转/无确认框；撤销后链接恢复：静止蓝+none、悬停 pointer+underline、移出 none/非 pointer/仍蓝。T11 实测同项通过（截图 `AC-43-removed-link.png`） |

### 15. 产品裁定与闭环

- **P-1（AC-40 非编辑态 cursor 口径）：已按 v3.2 新口径关闭。** v3.2 裁定：不可编辑态（阅读模式、只读角色、历史版本预览原文/差异）链接是带 `href` 的 `<a>`，静止与移出后的 `cursor: pointer` 为浏览器默认值，**接受，不再要求 `cursor !== 'pointer'`**；必须验收悬停 `cursor: pointer` + 下划线，移出后 `textDecorationLine: none`、颜色仍蓝、`:hover` 为 false、无工具条/浮层、不打开链接；编辑态（AC-39/AC-42）`text → pointer+下划线 → text` 不变；“移除链接后”（文字不再是 `<a>`）的 `cursor !== 'pointer'` 仍有效。产品理由：用户原话只要求“鼠标移到链接上光标变成手指、出现下划线；链接文字蓝色”，未要求阅读态平时非手形；不为不可编辑态新增 CSS 覆盖默认 cursor，避免违背浏览器对 `<a href>` 的惯例和无依据改动。T14 AC-40 按新口径通过；T11 的 P-1 判定为“需求歧义、非实现缺陷”，已随口径澄清关闭，不需返工。
- **D-11 / 历史版本预览：接受方案 A（统一手势），D-1 关闭。** 历史版本预览“原文”（只读 BlockEditor）与“差异”（VersionDiff；含版本对比 Modal）两视图按 F-3/5.1 同一分流：标题形式链接（`#<slug>` 或同文档完整 URL + `#<slug>`）普通主键单击不新开标签，按**当前文档实时标题集合**在当前标签调用 `jumpToLinkHeading` → `jumpToHeading`/`scrollToHeading`/`flashHeading`（展开折叠、滚动、约 2 秒高亮、写 hash；同 hash 不重复写历史）；未命中/无法解码/畸形 `%` → toast“未找到该标题”，不滚动、不展开折叠、不改 hash、不新开标签；外链 `http/https` 仍新标签（`noopener`）；`mailto:` 交系统；其它存量地址不打开、不执行；预览模态保持打开，预览内容/模式、当前正文、撤销/协同、未保存编辑不变；两视图不显示工具条/浮层。产品理由：延续用户“不区分阅读/编辑，都要能跳转”的统一规则与 v3“所有可交互状态”的范围，避免历史预览成为唯一例外或“原文无反应、差异新开标签”的不一致；快照标题集合可能已与当前文档不同，按当前文档实时集合解析符合“去当前文章这个章节”的语义（命中则定位、未命中与正文一致 toast）。影响已在 PRD D-11 写明：定位发生在预览模态后的主文章页面（约 2 秒高亮可能被预览模态部分遮挡，模态不关闭），产品接受。T13-fix 经 `HistoryPanel.vue`/`VersionDiff.vue`/`BlockEditor.vue`/`PageView.vue`/`linkOpen.ts` 实现并由 T14 AC-44 14 组全项复验；T11 D-1 关闭。
- **D-2（T11-verify 的 D-2，修饰键单击保留既有选区）：PRD 不改，接受 T13-fix 修复并关闭。** T11 曾在 AC-5 与 AC-30 两个“先普通单击/选区操作、再重新选区、再 ⌘+单击”的顺序流程中测出既有选区被清空；PRD v3.2 确认 AC-5/AC-30 对编辑态 `Ctrl/⌘+单击`（含跨链接选区）保留点击前既有选区/光标的要求继续有效。T13 修复思路：修饰键 mousedown 前快照 PM/DOM 选区，click 后 `setTimeout(0)` 比对差异，仅由 `shouldPreserveLinkModifierSelection` 触发 selection-only 事务（`addToHistory:false`）+ DOM Range 恢复。T14 原两个顺序流程复验：选区文本与 Range 偏移完全一致（`AC-5` 16 checks、`AC-30-顺序流程` 11 checks），干净页/普通单击/拖拽/双击三击/跨链接阻挡均正常。产品结论：接受该修复，D-2 关闭；`setTimeout(0)` 时序仅在真实 Chrome 实测的局限见 §17-4，非阻断。
- **既有问题 R-4 / R-5：沿用 v2.1 裁定，仍为非阻断、另行跟踪（本轮未修复、未复验）。** R-4：空段落粘贴 `ftp://example.com/x` 在编辑器 DOM 中瞬时生成非白名单锚点（保存时服务端剥离 href、刷新无 href、打开白名单不执行；HEAD 基线同样复现，非本轮引入）——v3～v3.2 未动 `autolink` 触发/净化，PRD 第 3 节“不做”、§9 限制明确不修复；R-5：同标签编辑↔阅读切换的 Vue `insertBefore`/`emitsOptions` 报错（基线同样复现；该状态下 TOC/标题跳转可能失效）——v3～v3.2 未修复，T11/T14 均用独立 fresh 上下文未触发该报错，不写成已修复或已验证。两者继续按 v2.1 §7.4/§7.5 另立事项跟踪。
- **其它 T11 观察（非缺陷，不改结论）**：O-1 AC-9 同源 SPA 新标签最终 URL 被目标应用既有路由改写（初始 document 请求等于原地址，`opener=null`）——目标页既有行为；O-2 危险协议存量在正常保存路径被后端剥离/渲染为纯文本，DOM 注入点击均被拦截无执行——已覆盖。均非本轮否决项。

### 16. 本轮变更与质量验证摘要

- **v3 手势实现**（T7，commit `7a4c1d5`）：`linkOpen.ts` 的 `isLinkOpenGesture` 去掉 `editable` 区分、新增 `isLinkModifierOpenGesture`；`BlockEditor.vue` 编辑态仅平台修饰键单击走 `preventDefault` 保留选区，普通单击交 ProseMirror 光标定位并打开；`linkOpen.test.ts` 按 v3 更新旧断言并补矩阵/边界。`shouldOpenLinkOnClick`、`selectionBlocksLinkOpen`、`openLinkAddress` 与外链白名单未改。
- **v3.1 视觉实现**（T10，commit `31bd111`）：仅 `web/src/styles/editor.css` +2/−1（`.doc-body a` 静止蓝色无下划线；`.doc-body a:hover` `cursor: pointer` + `text-decoration-line: underline`）；`polish.css:354` 1px/3px 保留；未改 JS/Vue/逻辑。
- **v3.2 修复**（T13-fix，未提交）：7 个前端文件合计 +641/−8（`HistoryPanel.vue` +15/−4、`VersionDiff.vue` +191/−2、`BlockEditor.vue` +115、`linkOpen.ts` +73、`linkOpen.test.ts` +191、`linkHeadings.test.ts` +44、`PageView.vue` +12/−2）；无后端/DB/协同/schema/白名单/依赖/旧文档改动（T14 `static_check.log`）。
- **T14 独立质量结论**：`approved`；`npm run typecheck` exit 0；`npm run test:board` exit 0（`ok 35 test file(s) in 13084 ms`）；真实 Chrome（headless；独立冻结快照 `/tmp/janus_linkjump_qa_v32_rmxyhcrqp/snap`、独立 QA 库 `zhixu_linkjump_qa_v32_rmxyhcrqp@127.0.0.1:3307`、独立端口 18797/15197）`results.jsonl` 112 条记录 / 55 个唯一用例名最新记录全部 PASS；已停自启进程并复核端口释放，未触碰用户 5173/8765、未写 `zhixu_kb`（T14 报告）。
- **测试改动核对**（T11/T14 报告）：`linkOpen.test.ts` 按 v3 更新旧断言（编辑态普通单击可开等）并新增手势矩阵、修饰键保留选区、位移/`detail`/popup/跨链接等断言，未删弱既有有效断言；T14 新/改单测仅追加；默认列表含 `linkEdit.test.ts`、`linkOpen.test.ts`、`linkHeadings.test.ts`。

### 17. 残余风险与未实测项（逐项评估）

> 以下各项**未被 T14（或 T11/T3）直接实测验证**，不得对外写成已验证。逐项评估对交付的影响；结论均为**不阻断**，按右列表述与跟进。T11/T14 的真实浏览器用例均在 Chrome（Playwright `channel="chrome"`，headless）用真实 `page.mouse` 完成，两个 QA 栈均用 fresh 上下文。

| # | 项目 | 现状 / 证据来源 | 是否阻断 | 评估与后续建议 |
| --- | --- | --- | --- | --- |
| 1 | 系统邮件客户端（OS mail handler）分支 | T14 报告/交接摘要与 `t_gestures.log`、`t_ac44.log`：mailto 仅通过拦截 `HTMLAnchorElement.prototype.click`（不调原 click）+ capture `preventDefault` + 记录 delegate 锚点 href/rel/display 验证；**系统邮件程序未调用、未验证**；T14 首轮 AC-44 mailto 校验曾触发真实系统邮件，随后改为拦截方式，最终复跑及之后脚本未再触发；未清理用户 Mail/其它应用 | 否 | `linkOpen.ts` 外链白名单/mailto 委托逻辑本轮未改（T7 diff 只改手势判定辅助函数；AC-25 范围核对）。本轮可观察范围到“隐藏 delegate 锚点被点击、原地址参数传递、当前页不跳转”，OS 层“交系统”沿用 open v2 AC-11 既有结论；建议真机/现网补测系统邮件已配置与未配置/取消分支；对外不得写“已验证系统邮件客户端” |
| 2 | 物理触屏轻点/长按 | 无触屏环境，T11/T14 均未实测（PRD §6.7/§9 列为统一规则推论、环境限制不阻断） | 否 | 沿用 open v2 AC-16 与 PRD 环境限制；触屏专项优化为 P1 后续项；有设备时补测 |
| 3 | Firefox / Safari | T14（及 T11）全部真实浏览器用例在 Chrome（headless）完成；未在 Firefox/Safari 直接验证 CSS `:hover`/computed style、`defaultPrevented`（差异视图）、修饰键/选区行为 | 否 | 主目标桌面 Chromium 体系已实测；标准 CSS `:hover`/`text-decoration-line` 与 DOM `preventDefault`/Selection API 跨引擎兼容性高；建议上线后抽测 Firefox/Safari，尤其 D-2 选区恢复时序（见 #4） |
| 4 | D-2 选区恢复依赖 click 后 `setTimeout(0)` | T13/T14 报告：修复仅由 `shouldPreserveLinkModifierSelection` 触发，selection-only、`addToHistory:false`；仅在真实 Chrome 的两个顺序流程（AC-5、AC-30）及干净页/普通单击/拖拽/双击三击/跨链接阻挡中实测 | 否 | 不改文档/撤销、仅在差异检出时触发，回归面小；建议 Firefox/Safari 及更慢事件循环场景补测 |
| 5 | 无头 Chrome 只读预览/阅读态真实鼠标拖拽未形成非空文本选区 | T14 交接摘要：与 T11 阅读态观察一致，无头 Chrome 只读预览原文/差异中真实鼠标拖拽>6px 未形成非空文本选区；已改用 Selection API 显式 DOM Range 覆盖两链接验证跨链接阻挡（AC-44 原文点击边界 33 checks、差异 88 checks 含跨链接选区）；拖拽本身验证“不跳转/不新开标签” | 否 | 跨链接选区拦截逻辑已由 Range 方式与编辑态真实拖拽覆盖；严格说“只读预览真实拖拽形成跨链接选区”未直接实测（与 v2.1 验收 §9 第 18 项同性质既有环境限制）；有头浏览器/真机可补测；**不得写成“阅读/预览态真实拖拽形成跨链接选区已实测”** |
| 6 | AC-6 `LOCALHOST` 主机大小写变体 | QA origin 为 `127.0.0.1:15197`，变体④以协议大写同源变体 `HTTP://127.0.0.1:15197` 验证（T11 O-1 同样记录）；`LOCALHOST` 主机大小写未直接用主机名实测；同源比较规则（`url.origin === window.location.origin`）未改 | 否 | 标准 URL 解析大小写归一化由既有同源规则保证；低风险，记录为未直接覆盖子面 |
| 7 | 既有 R-4：空段落粘贴 `ftp://` 瞬时锚点 | 沿用 v2.1 §7.4（T3 `t_ac21d.out`：HEAD 基线同样复现；保存剥离 href、刷新无 href、打开不执行）；v3～v3.2 未改 autolink 触发/净化，T11/T14 未复验 | 否 | 已知既有问题、另跟踪；不写成 v3 引入/修复；对外不得宣称“所有粘贴生成链接只含允许协议” |
| 8 | 既有 R-5：同标签编辑↔阅读切换 Vue `insertBefore`/`emitsOptions` 报错 | 沿用 v2.1 §7.5（基线 HEAD 同样复现）；v3～v3.2 未修复；T11/T14 均用独立 fresh 上下文未触发；该状态下同标签 TOC/标题跳转可能一并失效 | 否 | 既有缺陷、另跟踪；本轮验收在未触发该状态的上下文完成，不写成已修复 |
| 9 | AC-1～AC-4 未由 T14 直接重跑 | T14 报告注明未变更项沿用 T11/T3；T11 `t_focus.log` AC-1～AC-4 在 v3.1 上直接通过；T3 v2.1 通过（本报告 §5）；T13-fix 未改 F-1 焦点策略（静态 diff 集中在历史预览接线/修饰键恢复/手势辅助） | 否 | 沿用既有独立证据；不写成 T14 已重跑；如要求提交前全量复跑由 Janus 决定 |
| 10 | AC-23 回归非全量重跑 | T14/T11 直接复跑与本轮 v3/v3.1/v3.2 变更相关的 v4/v2 项；其余沿用 T11 §3 AC-23、T3 v2.1（本报告 §5）与 35 个测试文件 | 否 | 来源已逐项注明；未重跑项沿用既有验收，不写成全量已实测 |
| 11 | `npm run build` | v2.1 时 T3 未复跑（非必跑项）；T14 报告未列 build | 否 | `typecheck` + 35 测试文件已独立通过；提交前可按项目常规流程复核（非本验收要求） |
| 12 | 既有 R-3 视口/浮层高度、M-1～M-4 指标、AC-21 autolink 各浏览器/输入法差异 | 沿用 v2.1 §7.3/§9 第 21、24、25 项；v3～v3.2 未改浮层高度常量或埋点 | 否 | 与 v2.1 相同，继续作为低风险残留与观察口径记录；不宣称指标提升 |
| 13 | T15 新 PRD `docs/PRD/table-text-block-adjustments.md` | 工作区 `??` 未跟踪，属其它任务（表格内文字块级/段落调整），不属本轮链接验收范围；T14 `static_check.log` 记录其存在且未修改 | 否（不在范围） | 未触碰、未计入 AC-25 本轮提交；由对应任务处理 |

### 18. 交付物位置与最终交付判断

| 类型 | 路径 |
| --- | --- |
| PRD v3.2（本轮验收依据，未提交） | `docs/PRD/article-link-jump-optimization.md`（头部 v3/v3.1/v3.2 修订说明；D-10/D-11；F-3/F-11；5.3/5.4/5.5；AC-12/AC-34/AC-38/AC-40 改写、AC-44 新增；SC-7/SC-8） |
| 本产品验收报告（v2.1 验收 + 本章 2026-12-23 补充验收） | `docs/reviews/article-link-jump-optimization-acceptance.md` |
| v3 手势实现（已提交） | commit `7a4c1d5`：`web/src/editor/BlockEditor.vue`、`linkOpen.ts`、`linkOpen.test.ts`；报告 `/Users/zhangwenzheng/.janus/data/runs/rmxyhcrqp/artifacts/T7-impl/T7-impl-a1-report.md`、`T7-impl-a1.diff` |
| v3.1 视觉实现（已提交） | commit `31bd111`：`web/src/styles/editor.css`；报告 `.../artifacts/T10-style-impl/T10-style-impl-a1-report.md`、`T10-style-impl-a1.diff` |
| T13-fix 未提交改动（7 文件） | `web/src/components/HistoryPanel.vue`、`web/src/components/VersionDiff.vue`、`web/src/editor/BlockEditor.vue`、`linkOpen.ts`、`linkOpen.test.ts`、`linkHeadings.test.ts`、`web/src/views/PageView.vue`；报告 `.../artifacts/T13-fix/T13-fix-a1-report.md` |
| PRD v3.2 文本改动（T12，未提交） | `.../artifacts/T12-prd-v32/T12-prd-v32-a1-report.md`、`T12-prd-v32-a1.diff` |
| T11 独立验证报告（v3.1，`rejected`） | `.../artifacts/T11-verify/T11-verify-a1-report.md`（163 行）、`T11-verify-a2-report.md`；`logs/`（16 文件，含 `results.jsonl`、`t_titles.log`、`t_gestures.log`、`t_hover.log`、`t_preview2.log`、`t_focus.log`）、`screenshots/`（9 张）、`scripts/` |
| T14 独立复验报告（v3.2 修复后，`approved`） | `.../artifacts/T14-verify/T14-verify-a1-report.md`（报告+交接摘要）；`logs/`（`results.jsonl` 112 条/55 名称全 PASS、`t_ac44.log`、`t_d2.log`、`t_hover.log`、`t_titles.log`、`t_gestures.log`、`t_validate.log`、`t_ac10.log`、`t_collab.log`、`t_ui.log`、`t_misc.log`、`t_misc2.log`、`typecheck.log`、`testboard.log`、`static_check.log`、`qa_frontend.log`）；`screenshots/`（9 张 `AC-44-*.png`）；`scripts/`（`launch_v32.py`、`t_ac44.py`、`t_d2.py`、`t_hover.py` 等） |
| T3 既有独立验证（v2.1，沿用未重跑） | `.../artifacts/T3-verify/T3-verify-a1-report.md`（及 `screenshots/` 67 张、`logs/` 128 个）；既有验收参考 `docs/reviews/article-link-edit-acceptance.md` |
| T14 环境 | 独立冻结快照 `/tmp/janus_linkjump_qa_v32_rmxyhcrqp/snap`、独立 QA 库 `zhixu_linkjump_qa_v32_rmxyhcrqp@127.0.0.1:3307`、独立端口 18797/15197；自启进程已停止、端口释放；未触碰用户 5173/8765、未写 `zhixu_kb`（T14 报告） |
| 本轮未触碰 | `docs/PRD/article-link-jump-optimization.md` 在 v3.2 基础上未再改（无需澄清）；`docs/PRD/table-text-block-adjustments.md`、其它 PRD/验收/调研、后端/代码/测试均未改；未 commit/push |

**最终交付判断**：

- **用户两轮追加需求：① 不区分“阅读”“编辑”状态单击都跳转 —— 达成；② 链接静止蓝字无下划线、悬停手形+下划线、移出恢复 —— 达成。**
- **PRD v3.2 验收：通过。** v3～v3.2 新增/改写 AC（AC-5、AC-12、AC-30、AC-34、AC-40、AC-44 及 AC-27～AC-43 其余项、回归）均有 T14 直接实测或已注明的 T11/T3/既有验收/单测证据；T14 独立复验判定 `approved`，无阻断缺陷；T11 曾判 `rejected` 的 D-1、D-2 已修复并复验通过，P-1 已按 v3.2 口径澄清关闭。
- **产品验收结论：通过，可交付；可进入提交与知识库回填。** 按约定由 Janus 统一提交；提交内容为当前工作区实际改动（PRD v3.2 `docs/PRD/article-link-jump-optimization.md` + 本报告追加章节 + T13-fix 7 个前端文件；T15 的 `docs/PRD/table-text-block-adjustments.md` 不属本轮、不随本轮计入）。提交后按项目约定回填知识库「更新计划」（空间 4 / page 12）与「更新日志」（空间 4 / page 13），状态以实际提交内容为准。未实测项与既有问题（R-4/R-5）按 §17 如实跟踪，不写入本轮已修复。
