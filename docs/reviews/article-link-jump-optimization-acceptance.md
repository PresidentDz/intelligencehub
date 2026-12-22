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
