# 产品验收报告：正文表格对标飞书（P0/P1）+ 嵌入画板预览拖动

- 文档：`docs/reviews/editor-table-feishu-parity-acceptance.md`　日期：2026-12-19　验收人：张小龙（产品）
- 依据规格：`docs/PRD/editor-table-feishu-parity.md`（下文 **PRD**；F-01～F-07、F-10～F-22、F-30～F-34、AC-01～AC-08、AC-10～AC-29、AC-30～AC-34、SC-1～SC-5、§9 Q-1～Q-8 默认口径）
- 需求来源：用户目标「请体验浏览器中打开的飞书文档的表格功能和交互逻辑，然后优化现在知序的表格」；用户补充「退出画板编辑状态后，画板框中的图形不可拖动，要求画板框中的图能拖动，就像飞书那样」（本轮由 T7 承载，见 §6）
- 验收方式：**只读核对** T4/V4、T5/V5、T6/V6、T7/V6 的实现说明与独立验证报告/证据；**不重复执行 V4/V5/V6 已覆盖的检查**；仅做必要的只读抽查（P2 代码落点、模块规模、证据目录与 A3 stdout、工作区 diff 统计）；**本任务未改产品代码、未构建、未提交**，唯一写入文件为本报告。
- 编号说明：PRD **未定义 AC-09**，亦**未定义 F-08/F-09**（P0 为 AC-01～AC-08，P1 为 AC-10～AC-29，P2 为 AC-30～AC-34），故 P0+P1 验收项合计 **28 条**、P2 为 **5 条**。

---

## 0. 验收结论

**产品验收结论：通过（可交付），附条件与已知遗留项。** 本轮表格 P0/P1 范围与 T7 嵌入画板拖动达到验收标准；交付前须完成代码提交、知识库回填、后端重新打包重启与 BUG-PRE-01 缺陷登记（见 §10）。

| 项 | 结论 |
| --- | --- |
| P0 阻断 AC（AC-01～AC-08，8 条） | **8/8 PASS**，0 阻断（V4；AC-03 的 UI 部分由 V5 AC-13 补验完成） |
| P1 AC（AC-10～AC-29，20 条） | **严格 PASS 19 条；有偏差 PASS 1 条（AC-27）；FAIL 0；INCONCLUSIVE 0** |
| **AC PASS/FAIL 计数（P0+P1，28 条）** | **PASS 27；有偏差 PASS 1（AC-27）；FAIL 0；INCONCLUSIVE 0；产品验收通过 28/28（含 1 条偏差接受）** |
| 返工缺陷 BUG-AC15-01（V5 严重，吸顶） | **已关闭**：T5 §7 修复（偏移变量改写至 `.tableWrapper`/`table`），V6 §4 独立复验 PASS（AC-15/AC-25 回归通过） |
| 用户补充需求（T7 嵌入画板预览拖动） | **PASS（34/34）**，满足「退出画板编辑状态后画板框中图形可直接拖动，像飞书」，已知限制可接受（§6） |
| BUG-PRE-01（既有阅读模式切换 pageerror） | **产品裁定：不作为本轮阻断；登记为既有缺陷单独立项跟踪，未关闭**；严格 AC-27「不报错」未满足，如实记录为偏差（§7） |
| P2（AC-30～AC-34，5 条） | **未实现 / 未验收**，不得写成完成；按 Q-6 默认口径列后续候选（§3.3、§4.2） |
| SC-1～SC-5 | SC-1、SC-4、SC-5 **达成**；SC-2、SC-3 **达成（附偏差：既有 BUG-PRE-01 未关闭，详见 §2）** |
| 是否可交付 | **可交付**，附 §10 交付前必须完成事项（提交、知识库回填、后端打包重启、BUG-PRE-01 登记） |

---

## 1. 验收范围、依据证据与基线

### 1.1 验收范围

- **本轮范围内（验收）**：PRD §2.1 的 P0 数据保真（F-01～F-07 / AC-01～AC-08）与 P1 交互对标及既有能力回归（F-10～F-22 / AC-10～AC-29）；用户补充的嵌入画板预览拖动（T7，需求验收，非 PRD AC 编号）。
- **本轮范围外（不写成完成）**：PRD §2.2 明确不做项（画板内表格、移动端/暗色、自定义右键菜单、边框/字号/主题、行列拖拽排序、嵌套表格、飞书特有块菜单项、9×9 插入面板、Markdown 输入建表、存量已丢样式回填、新专用表存储/协同协议、序号/吸顶/行高拖拽移除等）；P2 可选 AC-30～AC-34。

### 1.2 依据材料与证据索引

| 材料 | 路径 | 用途 |
| --- | --- | --- |
| PRD | `docs/PRD/editor-table-feishu-parity.md` | 验收依据（AC/SC/F/Q） |
| 飞书实测 T1 | `docs/research/feishu-doc-table-2026-12-19.md` | 对标基线 |
| 知序现状 T2 | `docs/reviews/zhixu-table-audit-2026-12-19.md` | 差距与既有能力来源 |
| 测试计划 | `docs/reviews/editor-table-feishu-parity-testplan.md` | 验证口径与 P2 处理规则 |
| T4/T5/T6/T7 实现说明 | `docs/reviews/editor-table-parity-impl-p0.md`、`editor-table-parity-impl-p1a.md`（含 §7 吸顶修复）、`editor-table-parity-impl-p1b.md`、`board-embed-drag-impl.md` | 核对实现范围与取舍（不作为 AC 通过依据） |
| 独立验证 V4（T4 P0） | `docs/reviews/editor-table-parity-verify-p0.md`；证据 `/tmp/janus_ui/qa_table/evidence/t4/`（快照 md5 `aa4faf8fb7dfe2e2de815510e9a186ee`） | AC-01～08、AC-29（P0） |
| 独立验证 V5（T5 P1a） | `docs/reviews/editor-table-parity-verify-p1a.md`；证据 `/tmp/janus_ui/qa_table/evidence/t5/`（快照 md5 `f20c4ed28c908bcff7db6f260c359238`） | AC-10～18、AC-25（一轮 FAIL）、AC-28、AC-03/12/13 |
| 独立验证 V6（最终全量） | `docs/reviews/editor-table-parity-verify-final.md`；证据 `/tmp/janus_ui/qa_table/evidence/final/`（快照 md5 `5c7dcc77d790dce5f2f8b5ebba409d20`；jar sha256 `c933ff5b26bedc7e928e4931def4c705cc220ff440c6d90e1ad89f11b40ed619`） | BUG-AC15-01 复验 + AC-15/25 回归；AC-19～24、AC-26、AC-27、AC-29；T7（C 部分 34/34） |

**环境口径**：V4/V5/V6 均在独立冻结快照 + 独立 QA 栈（18777/15177）+ 独立 QA 库（`zhixu_table_qa_t4/t5/final` @ `127.0.0.1:3307`）执行，未触碰用户 5173/8765 与 `zhixu_kb`；V6 结束已停止 QA 栈，证据与 `zhixu_table_qa_final` 保留供审计。V6 白名单探针 13/13 通过，存储 HTML 保留 `data-bg-color`/`data-text-align`/`data-valign` 且无 `style=`；`HtmlSanitizer.class` 指纹与快照重建 jar 一致。本验收核对 `A3_collab_readonly_report.json`/`stdout` 与证据目录存在，确认 V6 关于 AC-27 的唯一失败项为 `AC27_read_mode_no_console_or_page_errors`（`insertBefore` + `emitsOptions`）。

### 1.3 本轮只读抽查记录（不重跑用例）

| 抽查 | 方法 | 结果 |
| --- | --- | --- |
| P2 未实现落点 | 只读 grep/阅读 `web/src/editor/commands.ts`、`schema.ts`、`web/src/styles/editor.css`、`base.css`、`web/src/transfer/docx.ts` | 见 §3.3：新表未改默认尺寸、`cellMinWidth: 48`、表头字重 600/底色 `#f5f6f7`、docx 无 `trHeight`、未做段落样式/文字色入口 |
| SC-5 模块化 | `wc -l`：`tableModel.ts` 392、`tableInteractions.ts` 510、`tableCommands.ts` 713、`tableClipboard.ts` 734、`tableKeyboard.ts` 175；`TableToolbar.vue` 326、`TableBlockMenu.vue` 95；`BlockEditor.vue` 5912（基线 4594，T4 约 4672）；5 个新增 `table*.test.ts` 存在 | 纯规则集中在独立模块并配单测；`BlockEditor.vue` 新增以事件接线/命令编排为主，规模增长建议后续继续拆分（见 §2 SC-5） |
| T7 改动范围 | 只读 `docs/reviews/board-embed-drag-impl.md` 与 `git diff --stat` | `BoardBlock.vue`、`BoardStage.vue`、`stores/board.ts`、`editor.css` 1 条规则；`BoardEditor.vue` 零改动；未新增依赖 |
| 证据存在性 | `ls /tmp/janus_ui/qa_table/evidence/{t4,t5,final}`、`reports/`、`logs/` | 三批证据目录与 V6 报告 JSON/日志均在 |

---

## 2. SC-1～SC-5 达成情况

| 编号 | 成功标准（PRD §1.3） | 达成 | 证据与说明 |
| --- | --- | --- | --- |
| **SC-1** | P0 阻断项全部通过：背景色/水平/垂直对齐经保存→刷新→协作端→版本历史→PDF/Word 不丢；复制与导出序号列有可见数字；PDF 长表不截断；Word 保留列宽/背景/对齐/序号；AC-01～AC-08 在独立 QA 栈全部 PASS | **达成** | V4 AC-01（单测 5/105、直接探针 88/88、运行中后端 13/13）、AC-02（61/61，保存/刷新/B 端/历史原文/只读；16 色与垂直对齐该轮经 API 预置走真实保存链路，UI 设置路径由 V5 AC-12/13 补验）、AC-03（P0 数据链路 64/64 + V5 AC-13 UI 六项/高亮/单步撤销/保存刷新完成）、AC-04（67/67）、AC-05（104/104）、AC-06（15/15）、AC-07（108/108）、AC-08（39/39）。V6 最终快照白名单探针 13/13。 |
| **SC-2** | P1 功能验收通过率 100%：P0/P1 的 AC 全部 PASS，无「带已知缺陷发布」 | **达成（附偏差）** | P0+P1 28 条：27 条严格 PASS，AC-27 仅因既有 **BUG-PRE-01**（非本轮引入）严格「阅读模式不报错」未满足，经产品裁定接受为已知既有缺陷偏差（§7）；本轮 T5/T6/T7 未发现新引入的阻断/严重缺陷；BUG-AC15-01 已修复并复验关闭。**「无带已知缺陷发布」严格字面不成立，已在 §7/§9/§10 明示未关闭缺陷。** |
| **SC-3** | 保留能力零回归：序号列、吸顶、整表拖拽、边缘插入点、行高拖拽、复制、只读、协作、IME 逐项回归通过；AC-25～27、AC-29 及既有 `npm run test:board` 全部 PASS | **达成（附偏差）** | V6 §4 AC-25 全部关键路径复验（序号/吸顶页面滚动固定与表内固定/最多 1 行 1 列/取消/legacy/只读/拖拽移动与 Esc 取消/插入点/行高拖拽夹持/复制）通过；AC-26 13/13；AC-27 只读账号全部通过、阅读模式功能项通过但严格「不报错」受既有 BUG-PRE-01 影响；AC-29 `test:board` 21 文件、typecheck/build、`mvn test` 5/0/0、Java 脚本 105 断言全过。 |
| **SC-4** | 不在单元格内产生嵌套表格；正文多表仍可正常插入 | **达成** | V6 AC-23 10/10：单元格 `/` 与 `+` 菜单无「表格」；正文 `/` 可插表并连续同级插入两张；单元格内粘贴 HTML 表格按格铺开、无 `td table`；`insertTable` 命令在单元格内返回 false；落库无嵌套。 |
| **SC-5** | 工程可维护：新增纯逻辑位于独立模块且有单测，`BlockEditor.vue` 不再新增超长表格逻辑 | **达成** | 纯函数模块 `tableModel/tableInteractions/tableCommands/tableClipboard/tableKeyboard`（合计约 2,524 行）与 5 个单测文件；V6 AC-29 核对单测覆盖色值/对齐校验、序号推导（含表头/合并边界）、粘贴铺开（扩行/扩列/覆盖/属性转移）、均分列宽、拆分文本留锚点、TSV 序列化、标题行/列与键盘/IME 守卫；15 个既有测试文件全部包含在 21 个通过文件中。说明：`BlockEditor.vue` 由 4594 行增至 5912 行，新增内容以事件接线、工具栏/菜单状态、剪贴板/键盘适配等为主（纯规则已外置），后续迭代建议继续拆分事件层，不阻断。 |

---

## 3. AC 逐条验收结论

### 3.1 P0 阻断项（AC-01～AC-08）

| AC | 对应 F | 结论 | 证据出处与关键数据 |
| --- | --- | --- | --- |
| **AC-01** | F-01 | **PASS** | V4 §3 AC-01：`mvn test -Dtest=HtmlSanitizerTest` 5 tests/0 failures；`run-java-tests.sh` 105 assertions；直接调用 `HtmlSanitizer.clean` 探针 88/88；运行中 QA 后端白名单探针 13/13。第 1 格保留三元组、`style` 剥离、内容保留；第 2 格非法值与 `onclick` 移除、内容保留；`<script>` 移除；存储 HTML 无 `style=`。证据：`t4/logs/mvn-test-verbose.log`、`t4/AC-01/sanitizer-direct-probe.txt`、`t4/AC-01/sanitizer-probe.json`；V6 `final/logs/whitelist-probe.txt` 13/13。 |
| **AC-02** | F-01/F-02/F-03 | **PASS** | V4 §3 AC-02（61/61）：API 预置 3×3 表 `#fde2e2`+居中+垂直居中 与旧黄 `#fff2cc`+居中+垂直居中；真实工具栏验证旧黄/水平居中；保存后 QA 库保留三属性且无 `style=`；刷新、B 端（qa-editor2）、版本历史「原文」只读预览、只读账号四处 DOM/计算样式一致（`background-color` 非透明、`text-align:center`、`vertical-align:middle`）。16 色色板与垂直对齐的 **UI 设置路径** 由 V5 AC-12/AC-13 补验（设置→落库→刷新保持，见 `t5/db/AC-12_content.txt`、`t5/db/AC-13_content.txt`）。**证据组合说明**：T5 之后未再以「UI 新建→保存→B 端→历史预览」单次串跑复验；各环节均已独立覆盖，判定满足。 |
| **AC-03** | F-03/F-12 | **PASS** | V4 §3 AC-03：六值 `left/center/right`、`top/middle/bottom` 写入/计算样式/区域作用/水平三项各 1 步撤销/保存刷新 64 项通过；当时无垂直 UI 判 INCONCLUSIVE。V5 §3 AC-13 补验：对齐菜单 6 项、跨 3 列区域逐项点击、另一轴不变、一致时对应项高亮、每项 1 步撤销且连续操作逐轴回滚、混合选区不高亮、保存刷新保持且高亮恢复。V4 P0 数据链路 + V5 UI 补验合并，**整条 AC-03 PASS**。证据：`t4/AC-03/report.json`、`t5/reports/AC-12_AC-13_report.json`、`t5/db/AC-13_content.txt`。 |
| **AC-04** | F-04 | **PASS** | V4 §3 AC-04（`AC-04/pdf_analysis.json` 67/67，3 份夹具经真实 UI 导出）：17 行全部可见、末行 `R16C3-最后一行` 完整、无表格内滚动裁切；列宽比例与 `colwidth` 一致（`[48,150,100,100,100]` 对应渲染 `[73,231,154,154,153]` px，误差 ≤0.9px，非等分）；背景色/水平/垂直对齐采样可见；合并格跨 2 行 2 列无内部线；序号列首格「序号」+ `1..16` 可见；首行吸顶拍平不重叠；`tr[height=120]` 保真；单长页可读。证据：`t4/exports/AC-04/*`、`t4/AC-04/pdf_analysis.json`。 |
| **AC-05** | F-05 | **PASS** | V4 §3 AC-05（`AC-05/docx_analysis.json` 104/104）：`w:gridCol` 按比例（如 A `[929,2903,1935,1936,1935]` 总和 9638 DXA，误差 ≤1 DXA；合并格 `tcW`=跨列之和）；着色格 `w:shd`（`FDE2E2/FFF2CC/CFE2F3`）；水平 `w:jc`、垂直 `w:vAlign`（未设置不写）；`w:gridSpan`/`w:vMerge` 合并；`w:tblHeader` 仅首行有效（其余显式 `val="off"`，语义为 false，V4 OBS-3）；序号列文本「序号」+ `1..16`；无 sticky 定位/偏移；无 `w:trHeight`（属 P2 F-34，不阻塞本 AC）；XML 无非法值。证据：`t4/exports/AC-05/*`、`t4/AC-05/document-*.xml`、`t4/AC-05/docx_analysis.json`。 |
| **AC-06** | F-06 | **PASS** | V4 §3 AC-06（15/15，真实浏览器工具栏复制 + 真实剪贴板读取）：整表复制 `text/plain` 首列 `序号,1,2,3`、`text/html` 首列 `序号/1/2/3`；区域复制首列为对应表行号 `1,2`；PDF/Word/Markdown 首列为可见数字（Markdown 合并格展开为矩形、无 `data-*`/`style` 残留）；复制/导出后 QA 库 `pages.content` 序号格仍为空文本、未被回写；编辑器序号装饰正常。V6 单测 `tableModel.test.ts` 覆盖序号推导（表头/合并/空表/混合表头）。证据：`t4/AC-06/copy_report.json`、`t4/AC-06/clipboard_{full,range}.json`、`t4/exports/AC-06/FIX-SERIAL3.{md,pdf,docx}`、`t4/AC-06/db_after_copy.txt`。 |
| **AC-07** | F-07 | **PASS** | V4 §3 AC-07（108/108）：旧文档 `data-serial`、旧 `data-sticky-header="both"`、`tr[data-sticky-row]`、`data-sticky-column`、`colwidth="100,120,100"`、`height="96"`、旧 3 色、`data-text-align`、`<th>` 表头打开/保存/刷新/只读均保留；旧 `data-sticky-header` 仍生效并于首次编辑吸顶时迁移为 per-row/per-column，一次撤销可回；已丢样式旧格不自动补色。V6 §4 另回归 legacy `both`/`row` 页面滚动吸顶（首行固定视口顶）。证据：`t4/AC-07/report.json`、`t4/AC-07/db_after_{save_legacy,migration}.txt`；V6 `final/reports/B_sticky_ac15_ac25_report.json`。 |
| **AC-08** | F-02～F-05 | **PASS** | V4 §3 AC-08（39/39）：SQL 直写非法 raw 内容（含 `style`/`onclick`/`javascript:`/`#123456`/`justify`/`baseline`）打开无弹窗/无 pageerror；合法格三元组保留、文本保留；保存后 DB 非法值/`style=` 全移除；PDF 无非法色像素；Word 无非法 `shd`/`jc=justify`/`vAlign=baseline`；Markdown 保留文本无非法值；创建时清洗（FIX-ILLEGAL）与 schema `normalize*` 白名单核对通过。证据：`t4/AC-08/report.json`、`t4/AC-08/docx_parse.json`、`t4/exports/AC-08/*`。 |

### 3.2 P1 交互与回归（AC-10～AC-29）

| AC | 对应 F | 结论 | 证据出处与关键数据 |
| --- | --- | --- | --- |
| **AC-10** | F-10 | **PASS** | V5 §3 AC-10：四状态（格内空选区/格内文本选区/2×2 选区/列选择条单击）表格工具栏均可见可操作；`.table-tools` 与通用 `.bubble-menu` 同时可见合计始终 ≤1；工具栏矩形与选区矩形交集 0；表格外文本选区恢复通用气泡。OBS-1（页头「更多」菜单被旧工具条拦截）已通过层级调整处理，V5 实测 1280/1000/900/800 宽菜单项均可命中并真实点击成功。证据：`t5/reports/AC-10_AC-11_report.json`、`t5/reports/AC-10_OBS1_verdict.json`、`t5/screenshots/AC-10_*.png`。 |
| **AC-11** | F-22 | **PASS** | V5 §3 AC-11：工具条 `role="toolbar"`、`aria-label`；全部可见按钮 emoji 命中 0、均有 `title` 与 `aria-label`/可见文字、开关类有 `aria-pressed`（抽测表头行切换/撤销）；菜单键盘 Tab/Esc 可用；1280×720 主栏 `nowrap` 单行（高 38px）、按钮不裁切、不遮挡表格首行；「更多」含 12 个溢出项且可点击（添加行 5→6 并撤销）。证据：`t5/reports/AC-11_buttons_1440.json`、`t5/reports/AC-11_1280_geometry.json`、`t5/screenshots/AC-11_*.png`。 |
| **AC-12** | F-11 | **PASS** | V5 §3 AC-12：浮层 2×8 共 16 色（色值/顺序与 `FEISHU_CELL_BG_COLORS` 一致）+「恢复默认」；抽查浅红/浅黄/浅蓝/浅灰写入 4 格且仅选格变化；恢复默认移除属性恢复透明；选浅红→一次 `⌘Z` 4 格全清、`⌘⇧Z` 恢复；恢复默认后一次 `⌘Z` 恢复浅红；当前色高亮、混合选区不高亮；落库并刷新保持。证据：`t5/reports/AC-12_AC-13_report.json`、`t5/db/AC-12_content.txt`、`t5/screenshots/AC-12_*.png`。 |
| **AC-13** | F-12/F-03 | **PASS** | V5 §3 AC-13：水平 3 + 垂直 3 共 6 项、分组标题、逐项只作用选中 3 格、另一轴不变、其余格不变；一致状态高亮（两轴各高亮一项）、混合不高亮；每项 Esc + 一次 `⌘Z` 仅回滚该项，连续操作逐项回滚；保存刷新后属性/计算样式/高亮保持。证据：`t5/reports/AC-12_AC-13_report.json`、`t5/db/AC-13_content.txt`、`t5/screenshots/AC-13_*.png`。 |
| **AC-14** | F-13 | **PASS** | V5 §3 AC-14：光标在格内与格内选中文字时左上角 `.table-block-menu-trigger` 存在且与拖拽手柄不重叠；悬停约 658ms 打开（280ms 未开）、单击打开并聚焦首项；菜单含标题行/标题列（`menuitemcheckbox`+状态）/均分列宽/复制/剪切/删除/拖动提示；方向键/Tab/Esc/点击空白关闭；光标在表格外不渲染且悬停 900ms 不弹；只读账号触发按钮/菜单/工具栏均 0、无写请求。**已知差异**：触发按钮仅在光标/选区位于表内时渲染，鼠标仅悬停表格不显示图标（不等同飞书悬停整表显示），符合 AC-14 口径，按已知取舍接受（见 §8 OBS-09）。证据：`t5/reports/AC-14_AC-15_report.json`、`t5/screenshots/AC-14_*.png`。 |
| **AC-15** | F-13/F-14 | **PASS（返工后）** | V5 一轮因 **BUG-AC15-01** FAIL（页面滚动时 `tr[data-sticky-row]` 首行不固定）。T5 返工（实现说明 §7）将 `--table-sticky-top` 改写至 `.tableWrapper`（legacy 仍写 `table`）；V6 §4 复验：高页页面滚动（`.page-scroll.scrollTop=772`、wrapper 顶 `-64.33`）首行 cell `top=55.67`≈视口顶 56、wrapper 变量 `120px`、650ms 后原 `tr` 节点一致仍固定、滚到底夹持、落库+刷新仍固定；表内 `.tableWrapper` 滚动不回归；关闭/撤销清变量；标题列跳过序号列（重核 2/2：数据行序号列 `td`、第 1 数据列全 `th`，无 sticky、灰底加粗、撤销恢复）；独立「表头行/表头列/行吸顶/列吸顶/取消吸顶」语义独立均可用；标题行列开关各 1 步撤销。证据：`t5/reports/AC-14_AC-15_report.json`（一轮失败记录）、`final/reports/B_sticky_ac15_ac25_report.json`（62/63，唯一 FAIL 为脚本断言口径）、`final/reports/B_recheck_serial_titlecol.json`（2/2）、`final/logs/B_sticky.stdout`、`final/AC-15/*.png`、`final/db/B_tall_content.txt`。**BUG-AC15-01 关闭。** |
| **AC-16** | F-15 | **PASS** | V5 §3 AC-16（29/29）：5 列 `[150,100,100,100,100]`（总宽 550）→ 均分后各 110、`colwidth` 全 110、表宽 550、一次 `⌘Z` 恢复并重做落库刷新保持；1 列数据列按钮禁用、强制点击不变；带序号列 5 数据列 `[48,150,125,100,75,50]` → `[48,100×5]`、总宽保持、序号列 48 固定；数据总宽 550 不均数据 → `[48,110×5]`；每次撤销 1 步。证据：`t5/reports/AC-16_report.json`、`t5/db/AC-16_content.txt`、`t5/screenshots/AC-16_*.png`。 |
| **AC-17** | F-16 | **PASS** | V5 §3 AC-17：悬停列/行条高亮与整列/整行带；单击列条选中整列 5 格（出现「删除列」）、行条整行 5 格（出现「删除行」）；列条拖选 col0→col2 选中 3 整列 15 格；单元格拖选 2×2；先点 (2,1) 再 Shift+点 (4,2) 得 3 行×2 列 6 格；⌘+点击不多选仅光标落被点格；选中格统一 `.selectedCell` 遮罩 `rgba(51,112,255,0.12)`、编辑根加 `ProseMirror-hideselection`。证据：`t5/reports/AC-17_AC-18_report.json`、`t5/screenshots/AC-17_*.png`。 |
| **AC-18** | F-16 | **PASS** | V5 §3 AC-18：行条删行 5→4、列条删列 5→4，其余内容不变、选区清除、各 1 步撤销；删到最后一行/列再删使表格节点移除，一次 `⌘Z` 恢复 1 行/1 列表并可继续撤销；只读账号无选择条/可见遮罩/删除按钮/工具栏、无写请求（视觉口径 5/5）。只读拖选生成的隐藏 `.selectedCell` 类为上游插件行为、不可见，按已知限制接受（§8）。证据：`t5/reports/AC-17_AC-18_report.json`、`t5/reports/AC-18_readonly_visual_report.json`、`t5/screenshots/AC-18_*.png`。 |
| **AC-19** | F-17 | **PASS** | V6 §3 AC-19（A1 16/16，真实鼠标拖选/点击/键盘）：单格光标合并按钮不出现/不生效；单格 CellSelection 按钮 `disabled=true` 强制点击不变；2×2 合并锚点 `colspan=2 rowspan=2`、段落 **`["A","B","B2"]`**（行优先、不丢字、无分隔符）、落库含跨度；非矩形（切割合并格）按钮禁用且点击不变；拆分恢复 3×3、锚点仍含 `["A","B","B2"]`、其余拆出 3 格为空、其余文本保留；两次 `⌘Z` 依次回合并态、合并前；跨序号列选区按钮禁用、强制点击不变、DOM/DB 均未变；无 pageerror/console error（过滤 404）。证据：`final/reports/A1_t6_merge_paste_report.json`、`final/AC-19/merge_steps.json`、`final/db/AC-19_content_merged.txt`、`final/AC-19/*.png`。 |
| **AC-20** | F-18 | **PASS** | V6 §3 AC-20（A1 16/16，全部真实工具栏复制 + `Meta+V` + 真实 Clipboard API）：复制 2×2 写入 `text/plain="A1\tB1\nA2\tB2"`、`text/html` 含 `data-zhixu-table="true"`、`data-bg-color="#fde2e2"`、`data-text-align="center"` 与等价内联样式；粘贴到 6×5 表 `(4,3)` 按格铺开、其余 26 格不变、属性保留、落库 2 处背景、一次 `⌘Z` 完整回滚；列越界 2×4 表 `(1,3)` 粘贴 2×2 → 3×5 未裁切、属性保留、1 步撤销回 2×4；行越界 1×2 表粘贴 4×2 知序 HTML → 4×2 完整保留背景、1 步撤销回 1×2；外部 HTML（含 `colspan=2`、红色/右对齐/绿字 style）→ 扩为 3×4、保留 `colspan=2`、无 `data-*`/`style`、计算背景/对齐/文字色未导入、1 步撤销恢复。证据：`final/AC-20/paste_steps.json`、`final/AC-20/clipboard_copy.json`、`final/db/AC-20_content.txt`、`final/AC-20/*.png`。 |
| **AC-21** | F-18 | **PASS** | V6 §3 AC-21（A1 3/3，真实 `Meta+V`）：空 3×3 表剪贴板仅纯文本 `"P1\tP2\nQ1\tQ2"`，粘贴后仅当前格 `(1,1)` 生成两段 `["P1 P2","Q1 Q2"]`（制表符转空格、换行分段、不含 `\t`），表格仍 3×3、其余 8 格为空；一次 `⌘Z` 恢复为空。证据：`final/AC-21/tsv_steps.json`、`final/AC-21/AC21_tsv_pasted.png`。 |
| **AC-22** | F-18 | **PASS** | V6 §3 AC-22（A1 20/20，真实 `Meta+X`、真实剪贴板）：Delete/Backspace 清空 2×2 文本、行列仍 3×3、背景/对齐保留、选区仍 4 格 `.selectedCell`、行高回落、落库无文本且保留样式、一次 `⌘Z` 恢复文本与 `height=96/80`；⌘X 剪切 2×2 写 TSV/HTML、4 格清空结构/属性/选区保留、1 步撤销恢复；合并格+表头 Delete 保持 `th` 与合并跨度、文本清空、1 步撤销全恢复；块菜单整表剪切/删除移除整表（剪贴板含 `<table` 与 TSV）、各 1 步撤销恢复整表与背景。证据：`final/AC-22/clear_cut_steps.json`、`final/db/AC-22_content_after_delete.txt`、`final/AC-22/*.png`。 |
| **AC-23** | F-19 | **PASS** | V6 §3 AC-23（A2 10/10）：单元格内 `/` 打开菜单但标题集合不含「表格」、Esc 关闭保留 `/`；单元格内 `+` 面板不含「表格」；正文空段落 `/` 含「表格」，Enter 插入 3×3，再插第二张，顶层表同级且 `td table, th table` 为 0；单元格内真实 `Meta+V` 粘贴 2×2 `<table>` 按格铺开 N1..N4、仍 3×3、无嵌套、落库无 `<td|th><table`；组件实例调用 `insertTable` 返回 false、文档不变；历史嵌套表 `FIX-NESTED-HISTORY` 正常渲染无 pageerror。证据：`final/AC-23/nested_check.json`、`final/db/AC-23_content.txt`、`final/AC-23/*.png`。 |
| **AC-24** | F-20 | **PASS（附验证限制）** | V6 §3 AC-24（A2 25/25，真实键盘/鼠标）：Tab 右邻、行尾 Tab 到下一行首、Shift+Tab 左邻、格内无 `\t`；末格 Tab 新增一行并聚焦新行首格、一次 `⌘Z` 回 3 行、`⌘⇧Z` 回 4 行；Enter 同格新段不换格；方向键边界跨格（↓/↑ 同列、→ 行尾到下行首、← 行首回绕上行末、非边界不跨格）；Esc 优先级（先关色板/更多/块菜单，再清 CellSelection 回锚点格）；⌘A 第一次选当前格并弹工具栏、第二次取消格选区交回整页选择（Control+A 同）；加行/背景/合并各 1 步撤销重做、连续文字输入合并 1 步；中文 IME 经 CDP 组合管线输入「测试，。！？」全部落入当前格不跳格，组合态合成 Tab/Esc/Mod+A（`isComposing`/`keyCode 229`）不触发移动/选区变化。**验证限制**：无头环境无系统中文输入法，未人工验证真实候选窗外观/选词；按 T5/V6 口径接受为已知验证限制，建议交付前后在带系统中文输入法的 Chrome 人工补验一次（§10）。证据：`final/AC-24/key_steps.json`、`final/AC-24/ime_record.json`、`final/AC-24/*.png`。 |
| **AC-25** | F-21/F-13 | **PASS（返工后）** | V5 一轮因 BUG-AC15-01（页面滚动吸顶）FAIL；V6 §4 复验全过：序号列开启/表头「序号」/数据行 counter/删行重排/落库/只读渲染；行吸顶页面滚动固定视口顶（`row1 top=55.67`≈56）、列吸顶 wrapper 横向固定（`col2 left=wrapper.left`）、表内滚动不回归、每表最多 1 行 1 列（移行/列后旧属性移除）、「取消吸顶」一次清行列并清变量、1 步撤销；legacy `both`/`row` 页面滚动固定；只读吸顶固定且无编辑控件；整表拖拽移动（落位线/抬升/顺序改变/1 步撤销/Esc 取消顺序不变）；边缘行/列插入点（5→6 行/列、各 1 步撤销）；行高拖拽 `+40px → height=88`、最小 48 夹持、逐次撤销；复制整表/区域写 TSV/HTML「已复制」；落库内容正确。证据：`final/reports/B_sticky_ac15_ac25_report.json`、`final/reports/B_recheck_serial_titlecol.json`、`final/reports/A1_t6_merge_paste_report.json`、`final/db/B_serial_content.txt`、`final/AC-15/*.png`、`final/AC-25/*.png`、`final/AC-27/B_readonly_sticky_page_scrolled.png`。 |
| **AC-26** | F-21/F-01 | **PASS** | V6 §3 AC-26（A3 13/13，双浏览器 context：A=q-editor 1440×900，B=q-editor2 1280×800）：B 实时看到 A 设背景/合并/行 2 加行/合并格居中（<2s 轮询）；B 在 `C22` 追加 `B-EDIT` A 实时看到；A 一次 `⌘Z` 仅撤自己的居中、B 的 `B-EDIT` 与 A 的背景/合并/插行保留、B 同步；B 一次 `⌘Z` 仅撤自己的编辑；落库 `pages.content` 含 `colspan=2`/`rowspan=2`/`data-bg-color="#fde2e2"`/4 行，无 `B-EDIT`/`data-text-align`/`data-valign`，`collab_version` 前进，写请求为 `/collab/steps` 与 `/collab/snapshot`；A/B 刷新后一致且与库一致；`SHOW TABLES` 前后 23 张表、`pages` 列结构不变、`content` 为 HTML 表格；无 pageerror/console error（过滤 404）。证据：`final/reports/A3_collab_readonly_report.json`、`final/AC-26/a_steps.json`、`final/AC-26/b_steps.json`、`final/db/AC-26_content.txt`、`final/AC-26/*.png`。 |
| **AC-27** | F-21 | **PASS（有偏差：接受既有 BUG-PRE-01，严格「不报错」未满足）** | V6 §3 AC-27：**只读账号 `qa-reader`** 全部通过——18 行/17 行×5 列长表渲染 `data-serial`/首行 `th`/`tr[data-sticky-row]`/`data-sticky-row` 页面滚动固定（cell top 55.67≈56）/合并/3 处背景+对齐+行高 120/末行文本；编辑控件（工具栏、气泡、块菜单触发/面板、拖拽手柄、插入点、选择条、行高/列宽手柄）全部 0；`contenteditable=false`；点击/输入/粘贴/拖选/悬停无文本变化、无控件出现、无数据写请求（唯一 POST 为登录）；无 pageerror/console error（过滤 404）。**阅读模式（编辑账号切换）**：渲染属性、控件隐藏、`contenteditable=false`、点击/拖选无写请求/无 `HACK` 文本通过；但切入阅读模式瞬间抛既有 `insertBefore` pageerror，后续响应式更新抛 `emitsOptions`，`AC27_read_mode_no_console_or_page_errors` 失败（A3 报告 21/22，唯一失败项；`final/logs/A3_collab_readonly.stdout` 已核对）。**产品裁定见 §7**：BUG-PRE-01 非本轮引入（`snap_t4` 与纯文本页同样复现），为既有缺陷登记跟踪、不作为本轮阻断；严格 AC-27「阅读模式不报错」未满足，本报告如实标为有偏差 PASS，不计为严格无缺陷通过。证据：`final/AC-27/readonly_tables.json`、`final/reports/A3_collab_readonly_report.json`、`final/logs/A3_collab_readonly.stdout`、`final/AC-27/*.png`、`final/board/readmode_errors.json`。 |
| **AC-28** | F-10/F-21 | **PASS** | V5 §3 AC-28：光标在格内主栏含背景色/对齐/B/I/U/S/代码/复制/更多；「更多」含添加行、添加列、删除行、删除列、表头行、表头列、序号、行吸顶、列吸顶、取消吸顶、均分列宽、删除表格 12 项且逐项点击与撤销行为正确（插行/插列/删行/删列/表头行/表头列/序号/吸顶/取消/均分/删表/复制）；文本选区主栏与「更多」含链接/评论及全部既有入口，链接写入 `a[href]` 可撤销、评论面板可打开；整表与 2×2 选区复制写 TSV/HTML 并显示「已复制」。证据：`t5/reports/AC-25_AC-28_report.json`、`t5/screenshots/AC-28_*.png`。 |
| **AC-29** | SC-5（工程） | **PASS** | V6 §3 AC-29：最终快照 `npm run test:board` rc=0，`ok 21 test file(s)`（含 `tableModel`、`tableInteractions`、`tableCommands`、`tableClipboard`、`tableKeyboard` 与既有画板/导出/历史测试）；`npm run typecheck` rc=0；`npm run build` rc=0；`sh src/test/run-java-tests.sh` rc=0（`HtmlSanitizerTest (105 assertions)`）；`mvn test` rc=0（5 tests, 0 failures/errors）。单测覆盖核对清单逐项落实：色值/对齐校验与归一、序号推导（含表头/合并/空表）、粘贴铺开计划（扩行/扩列/覆盖/属性转移/单事务撤销）、均分列宽、拆分文本留锚点、TSV 序列化、标题行/列切换与键盘/IME 过滤；15 个既有测试文件全部通过。证据：`final/logs/test-board.log`、`final/logs/typecheck.log`、`final/logs/build.log`、`final/logs/mvn-test-verbose.log`、`final/logs/run-java-tests.log`。 |

### 3.3 P2 可选（AC-30～AC-34）：未实现 / 未验收（不写成完成）

| AC | 对应 F | 状态 | 只读核对依据与后续处理 |
| --- | --- | --- | --- |
| **AC-30** | F-30 新表默认尺寸 | **未实现 / 未验收** | `web/src/editor/commands.ts:67` 插入表格仍默认 `{rows:3, cols:3}` 且未设置 100px 列宽/40px 行高默认值；编辑态行高最小仍 48。按 Q-6 默认口径列入后续候选，若排期按 AC-30 验收。 |
| **AC-31** | F-31 单元格内段落样式与文字颜色/高亮 | **未实现 / 未验收** | 未新增 npm 依赖（实现说明确认 `package.json` 未改），未提供 T▾ 段落样式与 A▾ 文字色/高亮入口。按 Q-6/F-31「需新增依赖则本轮不做」默认口径列为后续。 |
| **AC-32** | F-32 列宽最小 50px | **未实现 / 未验收** | `web/src/editor/schema.ts:217` 仍为 `cellMinWidth: 48`（非 50）。后续候选。 |
| **AC-33** | F-33 表头行/列视觉对齐飞书 | **未实现 / 未验收** | `web/src/styles/editor.css:897` 表头 `font-weight: 600`；`web/src/styles/base.css:11` `--table-head-bg: #f5f6f7`（非 `#F2F3F5`/500）。后续候选。 |
| **AC-34** | F-34 Word 行高导出与外部样式导入 | **未实现 / 未验收（部分规则已落实）** | `web/src/transfer/docx.ts` 无 `w:trHeight` 输出（V4 AC-05 亦记录无 `trHeight`）；「外部 HTML 仅按默认规则导入（不导入内联样式）」已由 T6 实现并经 AC-20 验证通过（外部来源仅保留文本/结构/合并）。因 Word 行高缺失，整条不纳入验收，按 Q-6 后续。 |

---

## 4. F 功能清单结论

### 4.1 P0 / P1（F-01～F-07、F-10～F-22）

> PRD 未定义 F-08/F-09。

| 功能 | 优先级 | 结论 | 对应 AC 与说明 |
| --- | --- | --- | --- |
| F-01 后端白名单放行 + 值校验 | P0 | **已交付** | AC-01/08 PASS；不放行 `style`，19 色值/对齐值校验，重新打包后独立栈探针 13/13。 |
| F-02 背景色全链路持久化/渲染 | P0 | **已交付** | AC-02/06/08、AC-12、AC-26 PASS；存储以 `data-bg-color` 为准，旧 3 色兼容，16 色板、复制/PDF/Word 着色、Markdown 忽略。 |
| F-03 水平+垂直对齐全链路 | P0 | **已交付** | AC-02/03/08、AC-13 PASS；`data-text-align`/`data-valign` 存储/渲染/导出（Word `w:jc`/`w:vAlign`）完整。 |
| F-04 PDF 导出保真 | P0 | **已交付** | AC-04 PASS；长表不裁切、列宽比例、色/对齐/合并/表头/序号可见、吸顶拍平、行高保留。 |
| F-05 Word 导出保真 | P0 | **已交付** | AC-05 PASS；列宽比例、`w:shd`、`w:jc`/`w:vAlign`、`gridSpan`/`vMerge`、`tblHeader`、序号文本、无吸顶；行高属 P2 F-34 未做。 |
| F-06 序号列复制/导出可见数字 | P0 | **已交付** | AC-06 PASS；复制 TSV/HTML、PDF/Word/Markdown 首列数字（表头「序号」），存储仍为空文本。 |
| F-07 存量兼容与不回溯回填 | P0 | **已交付** | AC-07 PASS；旧属性保留、旧吸顶兼容与首次编辑迁移、已丢颜色不回填。 |
| F-10 选区感知浮动工具栏 | P1 | **已交付** | AC-10/28 PASS；四状态单条工具栏、表格内隐藏通用气泡、分组与「更多」承载全部既有入口；锚定避让/翻转。 |
| F-11 16 色背景色板 + 恢复默认 | P1 | **已交付** | AC-12 PASS；2×8 16 色（含 rgba 原值）+ 恢复默认、高亮、单步撤销。 |
| F-12 对齐（水平 3 + 垂直 3） | P1 | **已交付** | AC-13/03 PASS；6 项子菜单、状态高亮、每项 1 步撤销。 |
| F-13 表格左上角块菜单 | P1 | **已交付（附已知差异）** | AC-14/15/22/25 PASS；6 项+拖动提示，悬停约 600ms/单击打开、Esc/空白关闭、只读不渲染。差异：触发图标仅在光标/选区位于表内时显示，鼠标仅悬停表格不显示（符合 AC-14，接受为已知差异）。 |
| F-14 标题行/标题列开关与既有表头/吸顶关系 | P1 | **已交付** | AC-15（返工后 PASS）；标题行=首行表头+首行吸顶、关闭同清；标题列=首列表头不吸顶、有序号列跳过；独立入口保留；每步 1 步撤销。 |
| F-15 均分列宽 | P1 | **已交付** | AC-16 PASS；数据列现有宽度之和均分、序号列固定、1 列不变、1 步撤销。 |
| F-16 行列选择与区域选择 | P1 | **已交付** | AC-17/18 PASS；列条拖选多列、行/列单击、拖选/Shift+点矩形、⌘+点击不多选、统一遮罩、删除行列与删至整表、只读隐藏；只读隐藏 `.selectedCell` 类为已知上游行为。 |
| F-17 合并/拆分规则 | P1 | **已交付** | AC-19 PASS；行优先拼接、拆分留锚点、单格/非矩形/跨序号列守卫、各 1 步撤销。 |
| F-18 复制/剪切/删除/粘贴语义 | P1 | **已交付** | AC-20/21/22 PASS；TSV/HTML、铺开与扩行扩列、外部样式过滤、纯文本仅入当前格、Delete/Backspace/⌘X 保结构/属性/选区、整表剪切删除、各 1 步撤销。 |
| F-19 禁止嵌套表格 | P1 | **已交付** | AC-23 PASS；单元格 `/` 与 `+` 隐藏表格项、命令拒绝、粘贴铺开、正文多表正常、历史嵌套兼容渲染。 |
| F-20 键盘交互与确认 | P1 | **已交付（附验证限制）** | AC-24 PASS；Tab/Shift+Tab/末格加行、Enter、方向键跨格、Esc 优先级、⌘A 两次、撤销重做粒度、IME 组合态守卫；真实系统中文 IME 候选窗未人工验证（见 §9）。 |
| F-21 保留知序既有能力与回归 | P1 | **已交付（附偏差）** | AC-25/26/27/29 及 V6 §4 PASS；序号/吸顶/拖拽移动/边缘插入点/行高拖拽/复制/只读/协作/IME 回归通过；AC-27 严格「不报错」受既有 BUG-PRE-01 影响。 |
| F-22 工具栏可达性与图标统一 | P1 | **已交付** | AC-11 PASS；无 emoji、内联 SVG、aria/title/pressed、role=toolbar、主栏单行不遮挡、更多溢出、键盘可聚焦与 Esc。 |

### 4.2 P2（F-30～F-34）：未实现

| 功能 | 状态 | 说明 |
| --- | --- | --- |
| F-30 新表默认尺寸（100/40） | **未实现** | 见 §3.3 AC-30。 |
| F-31 单元格内段落样式与文字颜色/高亮 | **未实现** | 需新增依赖/未纳入本轮，符合 Q-6 默认口径。 |
| F-32 列宽最小 50px | **未实现** | 仍为 48px。 |
| F-33 表头行/列视觉对齐飞书 | **未实现** | 仍为 600/`#f5f6f7`。 |
| F-34 Word 行高导出与外部样式导入 | **未实现（部分规则已落实）** | Word 行高未做；外部 HTML 不导入内联样式的默认规则已由 F-18/T6 落实并验证。 |

> 更新计划 / 更新日志须保持 F-30～F-32、F-34 为「未做/后续」，F-34 可注明「外部 HTML 默认过滤已随 F-18 落地，Word 行高未做」，不得写成已完成。

---

## 5. 用户关键流程验收（PRD §5.1～§5.5）

| 流程 | 结论 | 验收依据 |
| --- | --- | --- |
| **§5.1 设背景色/对齐→保存→刷新→协作端/历史→导出** | **满足** | 背景/对齐/垂直对齐数据链路 V4 AC-02（61/61，含刷新/B 端/历史原文/只读/导出）；16 色色板与 6 项对齐 UI 路径 V5 AC-12/AC-13（设置→落库→刷新保持）；PDF/Word 颜色与对齐 V4 AC-04/05。**说明**：T5 后未再以「纯 UI 新建→B 端与历史」单次串跑复验，按分段证据组合判定满足（各环节均有独立实测）。 |
| **§5.2 飞书式选区工具栏（合并→拆分→两次撤销；行列选中删除→撤销）** | **满足** | AC-10（工具栏四状态唯一/不遮挡）；AC-19（拖选 2×2→合并 `rowspan/colspan`、段落 `["A","B","B2"]`、拆分留锚点、两次撤销依次回合并态/合并前）；AC-17/18（列/行选择、列条拖选 3 列、删除行列、1 步撤销、删至整表可恢复）。 |
| **§5.3 表格块菜单（光标/选区含选中文字打开；标题行→表头+吸顶；标题列灰底加粗不吸顶；均分；删除+撤销）** | **满足** | AC-14（光标内/选中文字可打开，6 项，Esc/空白关闭，只读不渲染）；AC-15 返工后（V6 §4 页面滚动首行固定、标题列跳过序号列无 sticky、独立入口保留）；AC-16（均分 110×5、序号列场景、1 步撤销）；AC-22（整表删除 1 步撤销）。 |
| **§5.4 粘贴/剪切/删除（2×2 复制→(8,0) 铺开扩行扩列；纯文本 TSV 仅入当前格；Delete 清空保结构保属性选区和撤销）** | **满足** | AC-20（真实复制/粘贴，落点铺开、列越界扩列、行越界扩行、外部样式不导入、1 步撤销）；AC-21（纯文本 TSV 仅当前格两段、1 步撤销）；AC-22（Delete/Backspace/剪切/整表剪切删除；属性/合并/选区保留、行高回落、1 步撤销）。 |
| **§5.5 嵌套拦截（单元格 `/`、`+` 无表格；正文 `/` 有表格并可插入）** | **满足** | AC-23（单元格 `/` 与 `+` 无「表格」；正文 `/` 可插入并连续同级两张；单元格内粘贴表格按格铺开无嵌套；`insertTable` 拒绝；历史嵌套兼容渲染）。 |

---

## 6. 用户补充需求验收：嵌入画板预览内图形可直接拖动（T7）

**需求原话**：「退出画板编辑状态后，画板框中的图形不可拖动，要求画板框中的图能拖动，就像飞书那样」。
**实现说明**：`docs/reviews/board-embed-drag-impl.md`；**独立验证**：V6 §6（C 部分，`final/reports/C_board_report.json` 34/34，`final/board/T7_*.png`，`final/logs/C_board.stdout`）。

### 6.1 验收结论：**通过（PASS），满足用户补充需求**

V6 在独立 QA 栈真实浏览器（真实鼠标/键盘、QA 库 `board_nodes`/`boards.op_seq` 核对）验证：

| 检查点 | 结果（V6 §6） |
| --- | --- |
| 预览可选中、可拖动 | 单击 Ready 选中、不产生 op（`op_seq` 4→4）、预览不显示 resize 手柄（仅虚线选框）；真实拖动 Ready `(+60,+40)` 过程中坐标实时更新、松手落库 `(160,120)`、`op_seq` 4→5、连接线起点由 `(220,110)` 更新为 `(280,150)`（跟随）、终点不动；拖动便签 Note `(+30,+20)` → `(350,110)` 落库并刷新保持。 |
| 预览内撤销/重做不误伤正文 | 预览内 `Meta+Z` 回 `(100,80)` 且连接线同步回退，正文 `BODY-EDIT` 保留；`Meta+Shift+Z`/`Control+Z` 重做撤销正常；回到正文按 `Meta+Z` 只撤正文，画板坐标不变。 |
| 退出全屏后仍可拖动（用户核心场景） | 双击预览空白进入 `.board-editor[data-mode="edit"]`；全屏内选中/拖动/撤销/评论面板/退出均正常；**退出全屏后**直接拖动 Done `(-30,+50)` → `(490,160)` 落库、连接线终点跟随 `(490,190)`；再次刷新保持 `Ready(160,120)/Note(350,110)/Done(490,160)` 与连线端点一致。 |
| 双击图形进入全屏 | 双击预览中 Ready 图形打开全屏编辑画板并正常退出。 |
| 只读/阅读态不可拖 | `qa-reader` 预览无 `is-interactive`/`tabindex`，单击无选中、拖动 `(+40,+30)` 后 `op_seq`/节点/DB 不变、无 `/ops` 写请求；双击空白打开 `data-mode="read"` 只读画板；编辑账号切阅读并在刷新后进入持久化阅读态同样只读、双击打开只读画板。 |
| 控制台 | 编辑会话与只读账号会话 0 pageerror、0 非 404 console error（`board/editor_errors.json`、`board/reader_errors.json`）；阅读模式切换仅出现既有 BUG-PRE-01 的 `insertBefore` 1 条（`board/readmode_errors.json`），无 T7 引入错误。 |
| 与飞书参照对齐 | 按任务给定飞书内嵌画板参照（Ready `(1004,485)→(1060,520)` Δ≈+56,+35 并 `⌘Z` 还原），知序以等效 Δ(+60,+40) 拖动 Ready、实时更新、落库、`⌘Z` 还原，行为一致（未直接操作用户 Chrome 中的飞书标签页）。 |

实现上复用既有 `BoardStage` 交互状态机与 store op/历史（`BoardBlock.vue` 接线、`BoardStage.vue` 新增 `embedded` 模式屏蔽手柄/快捷创建/内联编辑、`stores/board.ts` 新增 `docsVersion` 修复预览首载标题/节点不更新），未改 `BoardEditor.vue`、未新增依赖、未改表格代码。

### 6.2 已知限制与接受意见

| 限制 | 来源 | 产品意见 |
| --- | --- | --- |
| 表格 / 文本 / 自由画笔对象未在预览内逐项构造夹具拖动（共用同一 `onNodePress` 选择/拖动路径，形状与便签已实测；全屏与既有画板测试通过） | T7 实现说明 §4、V6 §7 | **接受**：核心路径与同类对象已验证，代码路径未分叉；后续若画板内表格使用频繁可补一次抽样验证。 |
| 未新增拖拽中途 Esc 回滚逻辑（全屏画板亦无此逻辑；`pointercancel` 沿用释放流程；未移动点击不落 op） | T7 §4 | **接受**：与全屏行为一致，非用户需求必需；不阻断。 |
| 拖拽保存失败 toast 并 `reloadBoard` 尽力恢复（4xx/409 队列策略与全屏一致） | T7 §4 | **接受**：与全屏一致，无静默改数据的承诺问题；属既有失败处理口径。 |
| 全屏画板仅关键路径人工重放（选中/拖动/撤销/评论/只读/退出），未逐项重放全部全屏交互 | V6 §7 | **接受**：既有 21 个测试文件含画板测试全部通过，风险低。 |
| 同页多画板块同时拖拽未做并发压测 | T7 §4 | **接受**：本地选中态按块隔离、`dragPreviews` 按 boardId 存储；作为已知限制记录。 |
| 预览撤销/重做历史为页面会话内存态，刷新后清空 | V6 OBS-02 | **接受**：与全屏画板/正文编辑器一致，PRD 无跨刷新撤销要求；如需跨刷新撤销另立需求。 |
| 编辑账号点击页头「阅读」切换时含画板块页面 DOM 未即时更新（仍显示「双击进入画板」，双击不能立即进只读板），刷新后正常 | V6 OBS-03 / BUG-PRE-01 | **不属 T7 引入**，随 BUG-PRE-01 统一跟踪（§7）；`documentEditable=false` 已生效无写操作，只读账号完全正常；本轮不阻断。 |
| 预览不显示缩放手柄/快捷创建/连接点/内联文本与表格编辑（`embedded` 设计） | T7 实现说明 §2/§4、V6 OBS-08 | **接受**：预览定位为「可选择/拖动/双击进全屏」，避免抢正文空格/滚轮/右键；符合用户本次需求。 |

**T7 验收结论：PASS，可随本轮一并交付。**

---

## 7. BUG-PRE-01 产品裁定

**事实（V6 §5，已核对 A3 stdout）**：编辑账号点击页头模式按钮切「阅读」时，Vue 补丁抛 `TypeError: Cannot read properties of null (reading 'insertBefore')`（`processCommentNode → patchBlockChildren → patchElement`），随后响应式更新继续抛 `emitsOptions`；含画板块页面切换后 `documentEditable=false` 已生效但 DOM 未即时更新；**刷新后阅读模式渲染正确**。在引入表格改造前的 `snap_t4` 快照、以及无表格纯文本页（`<p>hello plain paragraph</p>`）上同样复现，证明**与本轮 T5/T6/T7 改动无关**。`qa-reader` 只读账号打开页面不受影响，数据无损坏/无写请求。

**产品裁定：**

1. **不作为本轮阻断项。** 理由：既有缺陷、非本轮引入（有 `snap_t4` 与纯文本页对照证据）；不影响只读账号、不影响数据、不影响刷新后的阅读模式功能，也不影响本轮用户目标（正文表格对标飞书、嵌入画板预览拖动）的核心路径；若阻断本轮，相当于用一个与本轮无关的既有页面级缺陷扣留已通过验收的能力。
2. **登记为既有缺陷并单独立项跟踪（不关闭）。** 建议缺陷编号沿用 `BUG-PRE-01`，严重度**一般**；修复目标：编辑↔阅读模式切换不产生 pageerror/`emitsOptions`，表格与内嵌画板立即切换只读渲染；修复后复验 AC-27（含阅读模式无报错）及含画板块/纯文本页的切换。必须在「更新计划/更新日志」与本报告/交付说明中写明「未关闭」。
3. **AC-27 如实标为有偏差 PASS。** 严格 AC-27「不报错」条款未满足；SC-2「无带已知缺陷发布」严格字面亦不成立。本报告不把 AC-27 写成严格无缺陷通过，也不把 BUG-PRE-01 记为已修复。
4. **升级为阻断的条件**：若用户/PMO 明确要求 AC-27 严格零报错作为上线门槛，或页头编辑/阅读切换被定为关键路径，则应先单独立项修复 BUG-PRE-01 并复验后再交付；产品建议按非阻断处理并随后立单修复。

---

## 8. V4/V5/V6 遗留观察与风险逐项处置

| 来源编号 | 现象摘要 | 产品处置 | 说明 / 后续 |
| --- | --- | --- | --- |
| V4 OBS-1 | 表在页顶时旧 `.table-tools` 与页头「更多」菜单重叠拦截点击 | **已关闭** | T5 §4 调整表格控件层级低于页头（20）；V5 AC-10 OBS-1 在 1280/1000/900/800 宽实测菜单项可命中并真实点击成功。 |
| V4 OBS-2 | 存量/夹具每格写整表 `colwidth` 列表时编辑器渲染列宽与导出不一致（Tiptap 既有行为） | **接受为已知限制（既有风险）；需后续** | 导出器已兼容（AC-04/05 PASS），新表逐格写正常；T5 §7 评估后未改编辑器模型免得影响存储往返。建议后续单独立项评估编辑器侧兼容或存量规范化，在交付说明披露。 |
| V4 OBS-3 | Word 非表头行输出 `<w:tblHeader w:val="off"/>` | **接受（非缺陷）** | OOXML 语义为 false；仅 QA 解析注意。 |
| V4 OBS-4 / V6 OBS-01 | 每页 console 1 条 `/favicon.ico` 404 | **接受为环境噪声** | 非功能问题；可在后续清理站点图标时顺带处理，不阻断。 |
| V4 OBS-5 | Word 未导出 `w:trHeight`（P2）；PDF 超 `MAX_PAGE_HEIGHT=14400pt` 仍整体缩放（17 行夹具未触发）；Markdown 末尾空段呈 `&nbsp;` | **接受为已知限制/P2/既有** | F-34 列后续 P2；超长 PDF 阈值未构造验证，若未来有超长表另评估；Markdown 为既有段落序列化行为。 |
| V4 OBS-6 | T4 快照尚无 T5/T6 交互能力 | **已关闭** | 已由 T5（AC-10～18 等）与 T6（AC-19～24 等）交付并验证；AC-03 UI 由 V5 补验。 |
| V5 BUG-AC15-01 | 标题行/行吸顶页面滚动补偿失效（`tr` 内联变量被重建清空） | **已关闭** | T5 §7 修复（变量改写 `.tableWrapper`/`table`）；V6 §4 复验 PASS（AC-15/AC-25 回归）。 |
| V5 OBS-01 | 首节点为表格时加载后未聚焦工具条已可见 | **接受为轻微已知行为** | 不违反 AC-10/AC-14；后续可按需收口（如首次交互后才显示）。 |
| V5 OBS-02 | 重做后 CellSelection 丢失、工具栏回退文本态 | **接受为已知限制** | PRD 只要求撤销；后续可选优化。 |
| V5 OBS-03 / V6 OBS-04 | 只读态跨格拖选时上游表格插件生成隐藏 `.selectedCell` 并抑制原生选区/高亮；无可见遮罩/控件/写请求 | **接受为本轮已知限制；需后续** | AC-18/AC-27 只读视觉口径通过；建议后续在只读模式禁用表格 CellSelection 拖拽以恢复原生文本选择与复制。 |
| V5 OBS-04 | 未先聚焦编辑器直接拖行高后立即 ⌘Z 不撤销（既有行为）；聚焦后正常 | **接受为轻微已知限制** | AC-25 在正常聚焦流程下 PASS；后续可选优化。 |
| V5 OBS-05 | 工具条锚定在表格上方会覆盖紧邻上方段落；与页头菜单几何重叠但不拦截 | **接受为设计结果** | 层级已正确处理，AC-10/OBS-1 通过。 |
| V5 OBS-06 | `FIX-FIVECOL` 等夹具整表 `colwidth` 写法与 Tiptap 逐格约定不一致 | **接受为测试资产说明；需后续统一** | 与 V4 OBS-2 同源；后续统一夹具或编辑器约定，避免复验误判。 |
| V5 OBS-07 | QA 后端 SSE 断连产生 Broken pipe/ERROR 日志噪音 | **接受为环境日志噪声** | 不影响接口/保存，非产品缺陷；可选后续降噪。 |
| V5 OBS-08 | 未登录 `GET /api/auth/me` 返回 200 `{"user":null}`（testplan 预期 401） | **接受/记录** | 非本轮范围，不影响认证流程。 |
| V5 OBS-09 | 块菜单触发按钮仅在光标/选区位于表内时渲染，鼠标仅悬停表格不显示图标（飞书悬停整表显示） | **接受为已知差异/取舍** | 符合 AC-14「表格外不出现」口径；记为后续体验优化候选（在表格内悬停时提前显示图标等）。 |
| V5 OBS-10 / V6 OBS-07 | 自动化为真实鼠标/键盘/剪贴板；IME 用 CDP composition 与合成组合态事件，未接真实系统中文输入法候选窗 | **接受为已知验证限制；建议人工补验** | AC-24 已用组合管线验证输入与守卫；真实候选窗/选词建议交付前后在带系统中文输入法的 Chrome 人工补验一次（不阻断）。 |
| V6 BUG-PRE-01 | 编辑↔阅读模式切换 Vue patch `insertBefore`/`emitsOptions` pageerror（既有） | **非阻断；登记后续缺陷；未关闭** | 详见 §7；严格 AC-27 偏差如实记录。 |
| V6 OBS-02 | 内嵌画板撤销历史为会话内存态，刷新清空 | **接受为已知限制** | 与全屏画板/正文一致；不属本次需求；如要跨刷新撤销另立需求。 |
| V6 OBS-03 | 含画板块页面切阅读后 DOM 未即时更新（仍显示「双击进入画板」），刷新恢复 | **随 BUG-PRE-01 处理；本轮不阻断** | 非 T7 引入；`documentEditable=false` 已生效无写操作；只读账号正常。 |
| V6 OBS-05 | 验证期间用户后端 8765 PID 变化（非 QA 操作），5173 未变 | **记录（非产品缺陷）** | 不计产品缺陷。 |
| V6 OBS-06 | 首次 QA 打包漏传 `WT`，在工作区 worktree 重新生成同 sha256 的 `target/knowledge-base-2.0.0.jar`（git 忽略、源码 md5 前后一致） | **记录/流程提醒** | 不影响验证对象；交付提交时确认不提交 `target/` 构建产物。 |
| V6 OBS-08 | T7 预览拖拽计算手柄 8 个但 Konva 节点 `visible:false`，实际可见 0 | **非缺陷（符合设计）** | 预览不显示手柄，截图仅虚线选框。 |
| V6 §7 未验证项 | 飞书在线页实机复测（按给定参照等效 Δ 验证）；全屏画板非关键路径未逐一人工重放（既有测试覆盖）；只读可评论气泡未专门构造；P2 未验证；预览撤销跨刷新 | **接受/记录** | 均不影响本轮结论；P2 明确未验收（§3.3）。 |

---

## 9. PRD §9 Q-1～Q-8 默认口径落实情况

> 用户/PMO 未对 Q-1～Q-8 另作答复，按 PRD 默认口径执行；核对实现说明与 V4/V5/V6 证据如下。

| 编号 | PRD 默认口径 | 本轮实际落实 | 是否偏离 | 结论 |
| --- | --- | --- | --- | --- |
| **Q-1** | 标题行 = 表头行 + 首行吸顶；标题列 = 表头列不吸顶 | AC-15 返工后 PASS：标题行开关同切 `th` 与 `tr[data-sticky-row]`、滚动固定；标题列仅切首列 `th`（有序号列跳过）、无 sticky；既有独立入口保留 | 无偏离 | 按默认落实 |
| **Q-2** | 粘贴列越界向右自动追加列不裁切 | AC-20 列越界 2×4→3×5 完整保留；行越界 1×2→4×2 | 无偏离 | 按默认落实 |
| **Q-3** | 外部 HTML 只保留文本/结构/合并，不导入内联样式；知序自身往返保留样式 | AC-20：知序往返保留背景/对齐；外部 HTML 保留文本/`colspan`、不导入 `style`/红色/右对齐/绿字；外部 `<th>` 按结构保留为表头、不导入 `colwidth` | 无实质偏离（外部 `<th>` 属结构保留；T6 说明已登记） | 按默认落实 |
| **Q-4** | 末格 Tab 新增一行；Esc 清除格选区回锚点格光标 | AC-24：末格 Tab 加行聚焦新行首格、置入 1 步撤销；Esc 先关浮层/菜单再清选区回锚点格 | 无偏离 | 按默认落实 |
| **Q-5** | 主栏 = 合并/拆分、背景色、对齐、B/S/I/U/代码、复制、更多；行列选中追加删除行/列；其余入「更多」；块菜单悬停约 600ms 或单击打开 | AC-11/14/28：主栏与「更多」12 项符合；行列选中追加删除；文本选区链接/评论可达；悬停约 658ms 打开、单击打开 | **有说明性差异**：块菜单触发按钮仅在光标/选区位于表内时渲染，鼠标仅悬停表格不显示图标（V5 OBS-09）；符合 AC-14 口径，接受为已知差异 | 基本按默认落实（附已知差异） |
| **Q-6** | 本轮优先 P0/P1；P2 仅在工期允许且不新增依赖时做；F-31 需新依赖则不做 | P0/P1 全部交付并验证；P2 AC-30～AC-34 均未实现（未新增依赖，`package.json`/`pom.xml` 未改） | 无偏离（P2 未做属默认允许范围） | 按默认落实；P2 须在知识库保持「未做」 |
| **Q-7** | Markdown 仅结构/文本/序号；合并展开；样式忽略；GFM 首行表头 | AC-06：Markdown 首列「序号」/数字、合并格展开为矩形、无 `data-*`/`style`、无对齐冒号；末尾空段 `&nbsp;` 为既有序列化 | 无偏离 | 按默认落实 |
| **Q-8** | 不做飞书「在下方添加」插入面板 | 块菜单为 6 项 + 拖动提示（AC-14），无「在下方添加」；沿用 `/`、`+` 与边缘插入点 | 无偏离 | 按默认落实 |

---

## 10. 未解决/风险、需用户决定事项与交付前必须完成事项

### 10.1 未关闭缺陷

| 缺陷 | 严重度 | 状态 | 说明 |
| --- | --- | --- | --- |
| **BUG-PRE-01**：编辑→阅读模式切换 Vue patch `insertBefore` 空指针，随后 `emitsOptions`；含画板块页面切换后 DOM 未即时更新，刷新后阅读模式正常 | 一般（既有；非本轮引入） | **未关闭**，建议单独立项 | 不影响只读账号、数据、刷新后的阅读功能；严格 AC-27「阅读模式不报错」未满足；产品裁定不作为本轮阻断（§7）。 |

### 10.2 已接受/待后续的遗留风险

1. **AC-24 真实系统中文输入法候选窗/选词未人工验证**：已用 CDP 组合管线与 `isComposing`/`keyCode 229` 验证输入与快捷键守卫；建议在带系统中文输入法的 Chrome 人工补验「测试」与中文标点（记录为已验证部分的残余风险，不阻断）。
2. **存量整表 `colwidth` 列表写法在编辑器内渲染与导出不一致（V4 OBS-2 / V5 OBS-06）**：既有 Tiptap 行为，导出正确；建议后续立项评估编辑器侧兼容或存量规范化，并在交付说明中披露。
3. **只读态跨格拖选抑制原生文本选择/高亮（V5 OBS-03 / V6 OBS-04）**：无可见遮罩/控件/写请求，AC-18/27 通过；建议后续在只读模式禁用表格选区拖拽。
4. **块菜单图标显示条件与飞书不同（V5 OBS-09）**：仅光标/选区在表内显示；符合 AC-14，后续可作为体验优化。
5. **微交互已知限制**：首节点为表时未聚焦即显示工具条（V5 OBS-01）、重做后 CellSelection 丢失（V5 OBS-02）、未聚焦拖行高后立即 ⌘Z 不撤销（V5 OBS-04）、工具条会覆盖表上方段落（V5 OBS-05）——均轻微，不影响验收，列为可选后续。
6. **T7 已知限制**（§6.2）：表格/文本/画笔对象未逐项在预览中拖拽验证（共用路径）、未加 Esc 回滚、预览撤销历史刷新清空、多画板块并发未压测、全屏非关键路径未逐一人工重放。
7. **P2 未交付**：AC-30～AC-34（新表 100/40、段落样式/文字色、列宽最小 50、表头视觉、Word 行高；F-34 外部 HTML 默认不导入样式已随 F-18 落实）——后续候选，不得写成完成。
8. **导出/兼容既有边界**：PDF 超 `MAX_PAGE_HEIGHT=14400pt` 整体缩放未构造验证；Word 无 `w:trHeight`（P2）；Markdown 末尾空段 `&nbsp;`；只读可评论气泡未专门构造测试（非本轮表格 AC 必过项）。

### 10.3 需用户决定/知悉事项

- **无阻塞交付的待决产品问题**；Q-1～Q-8 均按 PRD 默认口径落实（§9）。
- **请用户知悉并确认**：本轮交付包含 1 项既有未关闭缺陷 **BUG-PRE-01**（阅读模式切换报错，非本轮引入，刷新后功能正常，不影响数据与只读账号）。产品建议按既有缺陷登记、不阻断本轮、单独立项修复；若用户要求严格 AC-27 零报错作为上线前提，则应先修复 BUG-PRE-01 并复验后再交付。
- 可选后续立项（不需要现在决定，不影响交付）：存量整表 `colwidth` 兼容（OBS-2）、只读模式保留原生文本选择（V5 OBS-03）、块菜单悬停触发差异（V5 OBS-09）、P2 AC-30～AC-34 排期。

### 10.4 交付前必须完成事项

1. **代码与文档提交**：本轮 T4/T5/T6/T7 产品改动、测试、PRD/研究与报告文件仍为工作区未提交状态；由负责人（Janus）统一提交，包含新增未跟踪文件（`web/src/editor/table*.ts`、`table*.test.ts`、`TableToolbar.vue`、`TableBlockMenu.vue`、`TableToolIcon.vue`、`src/test/`、`docs/...`）；确认不提交构建产物（如 `target/`、`web/dist`）与临时文件。
2. **知识库回填（kb-maintenance）**：按项目约定更新「更新计划」（空间 4 / page 12）与「更新日志」（空间 4 / page 13），状态与代码一致；F-01～F-07、F-10～F-22、T7 嵌入画板拖动记为已完成并注明验收结论与已知限制；**P2 F-30～F-34 保持「未做/后续」**（F-34 注明外部 HTML 默认过滤已随 F-18 落地、Word 行高未做）；**BUG-PRE-01 记为未关闭既有缺陷**；未提交/未部署内容不得写成已完成。
3. **后端重新打包并重启 8765**：`HtmlSanitizer.java` 白名单改动必须 `mvn package` 后以新 jar 重启用户后端 8765（并确认前端已构建部署），否则 F-01～F-03 保存链路仍使用旧白名单；部署后建议冒烟：设背景色/对齐→保存→刷新保留、导出 PDF/Word 颜色与对齐/序号正常、页面含画板块预览可拖动并刷新保持。
4. **BUG-PRE-01 缺陷登记**：在缺陷清单/后续任务中登记（编号 `BUG-PRE-01`，一般，既有），修复后复验 AC-27 阅读模式无 pageerror/`emitsOptions` 及表格/画板块切换即时生效。
5. **建议（非阻断）**：带系统中文输入法的 Chrome 人工补验 AC-24 IME 候选窗/选词与中文标点；部署后按需安排 OBS-2、只读选择等后续优化。

---

## 11. 最终签发

| 项 | 结论 |
| --- | --- |
| P0 AC（AC-01～AC-08） | 8/8 PASS |
| P1 AC（AC-10～AC-29） | 19 条严格 PASS；1 条有偏差 PASS（AC-27，既有 BUG-PRE-01）；0 FAIL；0 INCONCLUSIVE |
| P0+P1 AC 合计（28 条） | **PASS 27 + 有偏差 PASS 1 = 产品验收通过 28/28**（AC-27 严格「不报错」未满足，如实记录；0 阻断新缺陷） |
| P2（AC-30～AC-34） | 5 条未实现/未验收（不得写成完成） |
| 返工缺陷 | BUG-AC15-01 已修复并经 V6 独立复验关闭 |
| 用户补充需求（T7 嵌入画板预览拖动） | **PASS（34/34）**，满足「退出画板编辑状态后画板框中图形可直接拖动，像飞书」 |
| SC-1～SC-5 | SC-1、SC-4、SC-5 达成；SC-2、SC-3 达成（附 BUG-PRE-01 偏差） |
| 未关闭缺陷 | BUG-PRE-01（既有、一般、非本轮引入；不阻断；单独立项跟踪） |
| **产品验收结论** | **通过（可交付），附 §10.4 交付前必须完成事项与 §6.2/§10.2 已知限制** |

> 产品验收人：张小龙　日期：2026-12-19
> 备注：本报告只读汇总 V4/V5/V6 独立验证结论与实现说明，未重跑 V4/V5/V6 用例、未改产品代码、未构建、未提交；AC 通过判定均可在对应验证报告与 `/tmp/janus_ui/qa_table/evidence/{t4,t5,final}/` 证据中复核。
