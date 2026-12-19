# 正文表格 P0 数据保真（T4）独立验证报告

> 验证对象：T4「实现正文表格 P0 数据保真（F-01～F-07）」完成时的冻结快照 `/tmp/janus_ui/qa_table/snap_t4`
> 验证人：雷军（质量 / 独立验证，只读验证，不改产品代码）　日期：2026-12-19
> 依据：`docs/PRD/editor-table-feishu-parity.md`（§3.1 F-01～F-07、§4.3、§6.1 AC-01～AC-08、§6.2 AC-29）、`docs/reviews/editor-table-feishu-parity-testplan.md`、T4 实现说明 `docs/reviews/editor-table-parity-impl-p0.md` 与 `T4-a1.diff`
> 证据根目录：`/tmp/janus_ui/qa_table/evidence/t4/`（下文证据路径均相对此目录；脚本位于 `/tmp/janus_ui/qa_table/cases/`，不进仓库）

---

## 0. 结论摘要

**总体结论：T4 的 P0 数据保真改动未发现阻断缺陷。AC-01、AC-02、AC-04、AC-05、AC-06、AC-07、AC-08 与 AC-29（P0/纯函数/构建部分）通过；AC-03 的 P0 数据链路全部通过，但 F-12 的「垂直对齐 3 项 + 六项切换单步撤销」属 T5 工具栏 UI，T4 快照未实现，整条 AC-03 判 INCONCLUSIVE（不阻塞 T4 P0 数据结论，需 T5 后补验）。**

| AC | 对应 F | 结论 | 关键证据（相对 `/tmp/janus_ui/qa_table/evidence/t4/`） |
| --- | --- | --- | --- |
| AC-01 | F-01 | **PASS** | `logs/mvn-test-verbose.log`、`logs/run-java-tests.log`、`AC-01/sanitizer-direct-probe.txt`（88/88）、`AC-01/sanitizer-probe.json`（13/13，运行中 QA 后端 + QA 库） |
| AC-02 | F-01/F-02/F-03 | **PASS（P0 数据链路）** | `AC-02/report.json`（61/61）、`AC-02/db_after_save.txt`、`AC-02/db_versions.json`、`AC-02/api_reread.json`、`screenshots/AC-02_*.png` |
| AC-03 | F-03/F-12 | **INCONCLUSIVE**（P0 数据链路 PASS；F-12 垂直对齐 UI/撤销待 T5） | `AC-03/report.json`（64/64 P0 检查通过）、`AC-03/toolbar_titles.json`、`AC-03/db_after_save.txt` |
| AC-04 | F-04 | **PASS** | `exports/AC-04/FIX-LONG-{A,B,PLAIN}.pdf`、`exports/AC-04/render/*/page-1.png`、`AC-04/pdf_analysis.json`（67/67）、`AC-04/pdf-*.json` |
| AC-05 | F-05 | **PASS** | `exports/AC-05/FIX-LONG-{A,B,PLAIN}.docx`、`AC-05/document-*.xml`、`AC-05/docx_analysis.json`（104/104） |
| AC-06 | F-06 | **PASS** | `AC-06/copy_report.json`（15/15）、`AC-06/clipboard_{full,range}.json`、`exports/AC-06/FIX-SERIAL3.{md,pdf,docx}`、`AC-06/db_after_copy.txt` |
| AC-07 | F-07 | **PASS** | `AC-07/report.json`（108/108）、`AC-07/db_before.txt`、`AC-07/db_after_save_legacy.txt`、`AC-07/db_after_migration.txt`、`screenshots/AC-07_*.png` |
| AC-08 | F-02～F-05 | **PASS** | `AC-08/report.json`（39/39）、`AC-08/db_raw_before_*.txt`、`AC-08/db_after_*.txt`、`AC-08/docx_parse.json`、`AC-08/pdf_metrics.json`、`exports/AC-08/FIX-ILLEGAL-EXPORT-RAW.*` |
| AC-29 | SG-5 | **PASS（P0 纯函数/构建部分）** | `logs/test-board.log`、`logs/typecheck.log`、`logs/build.log`、`logs/mvn-test-verbose.log`、`logs/run-java-tests.log` |

**能否发布（仅就 T4 P0 范围）：** 可进入下一阶段（T5/P1 实现与整轮验收）；T4 P0 数据保真无阻塞项。整轮最终是否可交付仍取决于 T5/T6 完成后的 AC-03/AC-10～AC-29 全量验收与知识库回填。发现的非阻断问题/观察见 §5。

---

## 1. 环境与冻结快照指纹

### 1.1 冻结快照

| 项 | 值 |
| --- | --- |
| 快照目录 | `/tmp/janus_ui/qa_table/snap_t4`（按任务说明使用；未从当前工作区另拷贝） |
| 源码 md5 汇总 | `aa4faf8fb7dfe2e2de815510e9a186ee`（命令：`find src web/src -type f -exec md5 -q {} \; \| sort \| md5`，202 个文件；开始 `env/source-md5-aggregate.txt` 与结束 `env/source-md5-end.txt` 一致，与任务给定指纹一致） |
| 开始/结束逐文件指纹 | `env/md5-start.txt`、`env/md5-end.txt`（除 jar 因重新打包时间戳变化外，源码 md5 全部一致；快照源码未改动） |
| 快照完整性核对 | 验证开始时工作区 `src`、`web/src` 与快照 `diff -rq` 无差异（`env/workspace-vs-snapshot-diff.txt`，rc=0）；验证期间 T5 已在工作区继续改动（未使用工作区做验证） |
| 依赖 | `snap_t4/web/node_modules` 为指向工作区 `web/node_modules` 的软链（只读使用）；未安装/新增依赖 |
| 构建位置 | 全部在快照目录内执行（`snap_t4/target`、`snap_t4/web/dist`），未回写工作区产品源码 |

### 1.2 独立 QA 栈与新包生效证据

| 项 | 值 / 证据 |
| --- | --- |
| QA 数据库 | `zhixu_table_qa_t4` @ `127.0.0.1:3307`（`root/root`）；未读写 `zhixu_kb` 或其他库（`env/qa-dbs.txt`） |
| QA 后端 | `http://127.0.0.1:18777`，PID 96750，启动时间 `Sat Dec 19 13:57:36 2026`；JVM 命令行指向 `snap_t4/target/knowledge-base-2.0.0.jar`；`KB_PORT=18777`、`KB_DB_URL=jdbc:mysql://127.0.0.1:3307/zhixu_table_qa_t4...`（`env/backend-proc.txt`、`env/backend-env.txt`） |
| QA 前端 | `http://127.0.0.1:15177`（Vite，`KB_API_TARGET=http://127.0.0.1:18777`），PID 96947，`/` 返回 200（`env/probe.txt`、`env/frontend-start.txt`） |
| 快照重建 jar | `cd snap_t4 && mvn -q -DskipTests package` rc=0；`target/knowledge-base-2.0.0.jar` 24,895,824 bytes，sha256 `383e7d9f5ac3eaff0258e623a9452a65e312427cb84a3fab22fe96d893ab2e49`（`env/jar-sha256.txt`、`logs/mvn-package.log`）；重建前快照旧 jar sha256 为 `2c42e47f...`（见 `env/md5-start.txt`），后端启动使用的是重建后的 jar |
| 白名单 class 生效 | jar 内 `BOOT-INF/classes/com/zhixu/kb/common/HtmlSanitizer.class` sha256 `c5c8124129b6a326ac9f1eb2cd0a06a3c7e4a9a6be162143a13896aa27951e61`，与 `snap_t4/target/classes/.../HtmlSanitizer.class` 一致（`env/jar-class-HtmlSanitizer.txt`） |
| 运行中白名单探针 | `RUN=t4 bash qa_env.sh whitelist-probe t4` rc=0，`AC-01/sanitizer-probe.json`：`"ok": true`，13/13 检查通过；API 回读与 QA 库 `pages.content` 一致；存储 HTML：`<table><tbody><tr><td data-bg-color="#fde2e2" data-text-align="center" data-valign="middle">x</td><td>y</td></tr></tbody></table>` |
| 夹具 | `fixtures/pages.json`：16 个夹具页（`FIX-LONG-A/B/PLAIN`、`FIX-LEGACY`、`FIX-ILLEGAL`、`FIX-SERIAL3` 等）；`whitelist_check` 全 true 且 `has_style_attr=false`（`env/seed-fixtures.out`） |

### 1.3 隔离核对

- 验证开始时 18777/15177 无监听；验证结束 `qa_env.sh stop` 已停止 QA 前后端，18777/15177 已释放（`env/stop.txt`、`env/ports-after-stop.txt`）。
- 用户开发栈全程未被操作：8765 PID 49731、5173 PID 49744 在验证前后均保持原进程（`env/ports-at-verify.txt`、`env/ports-after-stop.txt`）。
- 浏览器自动化：Python Playwright 无头系统 Chrome（`/Applications/Google Chrome.app/...`），每场景独立临时 profile/context；未连接用户 Chrome、未操作任何标签页、未使用 9333 中继/未访问 `localhost:5173`/`8765`。
- 本次验证未改产品代码；对工作目录仅写入本报告文件（`docs/reviews/editor-table-parity-verify-p0.md`）。工作区在验证期间另有 T5 子任务的并发改动，非本次验证产生、本次验证未使用。QA 库 `zhixu_table_qa_t4` 保留（30 页）以便复核，不属于用户环境。

---

## 2. 执行摘要（实际命令与输出）

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| Java 单测（verbose） | `cd snap_t4 && mvn test -Dtest=HtmlSanitizerTest` | rc=0；`Tests run: 5, Failures: 0, Errors: 0, Skipped: 0`；`BUILD SUCCESS`（`logs/mvn-test-verbose.log`） |
| Java 单测（无 Maven） | `cd snap_t4 && sh src/test/run-java-tests.sh` | rc=0；`ok HtmlSanitizerTest (105 assertions)`（`logs/run-java-tests.log`） |
| Maven 全量测试 | `cd snap_t4 && mvn -q test` | rc=0（`logs/mvn-test.log`） |
| 前端单测 | `cd snap_t4/web && npm run test:board` | rc=0；`ok tableModel tests`、`ok articleHistory tests`、`ok 17 test file(s) in 10482 ms`（`logs/test-board.log`） |
| 类型检查 | `cd snap_t4/web && npm run typecheck` | rc=0（无错误输出，`logs/typecheck.log`） |
| 前端构建 | `cd snap_t4/web && npm run build` | rc=0；`✓ built in 1.00s`（仅既有 chunk 体积提示，`logs/build.log`） |
| 打包 | `cd snap_t4 && mvn -q -DskipTests package` | rc=0；jar sha256 见 §1.2（`logs/mvn-package.log`） |
| 独立 HTML 清洗直接调用 | `javac`/`java` 运行 QA 脚本 `SanitizerProbe`（链接快照 `target/classes` + jsoup 1.18.3） | `SUMMARY pass=88 fail=0`（`AC-01/sanitizer-direct-probe.txt`） |
| 运行中后端白名单探针 | `RUN=t4 bash qa_env.sh whitelist-probe t4` | rc=0；13/13 通过，`ok=true`（`AC-01/sanitizer-probe.json`） |

浏览器/导出类检查均由 QA 脚本 `cases/ac02.py`、`ac03.py`、`ac07.py`、`ac08.py`、`exports.py`、`ac06_copy.py`、`analyze_pdf.py`、`analyze_docx.py` 在独立 QA 栈执行；结构化结果与截图见对应 `AC-xx/` 目录。

---

## 3. 逐条 AC 验证结果

### AC-01（F-01）后端白名单放行与值校验 —— **PASS**

- **前置**：新 jar 已在 18777 启动（§1.2）；`HtmlSanitizerTest` 5 个测试方法 / 105 断言全部通过。
- **单测/直接调用**：
  - `mvn test -Dtest=HtmlSanitizerTest`：5/5 通过；`sh src/test/run-java-tests.sh`：105 assertions。
  - 独立 QA 直接调用 `HtmlSanitizer.clean`（不依赖实现方单测）：88 项断言全过。覆盖 AC-01 原样 payload、19 色全部放行、大小写/空白/rgba 归一（`#FDE2E2`→`#fde2e2`，`RGBA(239, 240, 241, 0.6)`→`rgba(239,240,241,.6)`）、非法色（`#123456`、`red`、`url(javascript:...)`、`expression(...)`、`rgba(255,0,0,.5)`、`rgba(...,0.60)` 等）移除且内容保留、非法对齐（`justify`、`evil`、`center` 作为 valign、`baseline`、`center!` 等）移除、`style`/`onclick`/`onmouseover`/`onerror`/`onload`/`<script>`/`<iframe>`/`<svg>`/`<style>`/`javascript:` 全部移除、`th`/`td` 同规则、F-07 存量属性保留。
  - AC-01 输出：`<table><tbody><tr><td data-bg-color="#fde2e2" data-text-align="center" data-valign="middle">x</td><td>y</td></tr></tbody></table>`（第 1 格合法三元组保留、`style` 剥离、`x` 保留；第 2 格非法值与 `onclick` 移除、`y` 保留；`<script>` 移除）。
- **API + 数据库（运行中后端）**：`AC-01/sanitizer-probe.json` 13/13 通过，API 回读与 QA 库 `pages.content` 一致，`style=` 不出现在存储内容中。

### AC-02（F-01/F-02/F-03）背景/水平/垂直对齐全链路 —— **PASS（P0 数据链路）**

- **对象**：新建页面 `QA-AC02-全链路-style`（id 21，publicId `eVZ4nbVaW9QGWS1d4M0OVk`），API 写入 3×3 表：`(0,0)` `data-bg-color="#fde2e2" data-text-align="center" data-valign="middle"`（16 色板浅红）、`(0,1)` `#fff2cc` + 居中 + 垂直居中（旧黄）、其余无属性。
- **真实浏览器流程（Playwright 无头 Chrome，qa-editor）**：
  1. 打开页面，DOM/计算样式验证初始渲染：`(0,0)` computed `rgb(253, 226, 226)` / `center` / `middle`；`(0,1)` `rgb(255, 242, 204)` / `center` / `middle`；未设置格无 `data-*` 属性、背景 `rgba(0, 0, 0, 0)`。
  2. 走现有工具栏真实路径：光标置 `(2,0)`，点击「背景·黄」与「居中」按钮 → 该格写入 `data-bg-color="#fff2cc"`、`data-text-align="center"`，其余格不变。
  3. 在 `(1,2)` 真实键入 `-EDIT` 触发协作保存：记录到 `POST /api/pages/{publicId}/collab/steps` 与 `collab/snapshot`；轮询 QA 库 `pages.content` 更新（revision 8 / collabVersion 8）：两个预设格与工具栏设置的 `(2,0)` 属性全部保留，`-EDIT` 保留，`style=` 不出现；`data-bg-color`/`data-text-align`/`data-valign` 均存在。
  4. 刷新页面（`page.reload()`）：四处目标格的属性与计算样式与编辑态一致。
  5. 协作端 B（`qa-editor2` 独立 context）：打开同页，属性与计算样式一致。
  6. 历史版本预览：点击「历史版本」打开当前版本行，默认进入差异视图，切到「原文」（只读 `BlockEditor :editable=false`）后 `.version-preview` 内表格目标格属性/计算样式一致；`page_versions` 最新自动版本 `content` 含 `-EDIT` 与样式属性（`AC-02/db_versions.json`）。
  7. 只读读者（`qa-reader`）：属性与计算样式一致；`.table-tools`/`.bubble-menu`/可编辑 `.ProseMirror` 计数均为 0（`AC-02/report.json` 的 `readonly_controls`）。
- **结果**：`AC-02/report.json` 61 项检查全部通过；无 `pageerror`（控制台仅 `/favicon.ico` 404，见 §5）。API 复核读取（`AC-02/api_reread.json`）`content_has_attrs=true`，revision 8 / collabVersion 8；DB 内容见 `AC-02/db_after_save.txt`、`AC-02/db_final_content.txt`。
- **说明（范围边界）**：T4 快照的工具栏只有旧 3 色与水平左/中/右，没有 16 色色板与垂直对齐入口（F-11/F-12 属 T5）。本 AC 中 16 色/垂直对齐由 API 预置并按任务口径走真实编辑保存、刷新、协作端、历史预览、只读验证；旧黄与水平居中另经真实工具栏点击验证。T5 完成后应复验一次完整 UI 设置→保存→刷新路径。

### AC-03（F-03/F-12）对齐六值与单步撤销 —— **INCONCLUSIVE（P0 数据链路 PASS；F-12 垂直对齐 UI/撤销待 T5）**

- **对象**：新建页面 `QA-AC03-对齐六值-style`（id 23，publicId `Jy8OKg6mRMFOg8PQVUP7Cy`），3×3 表：第 0 行依次 `data-text-align=left|center|right`；第 1 行依次 `data-valign=top|middle|bottom`；第 2 行无属性。
- **已验证（PASS，64 项检查）**：
  - 初始/保存后/刷新后：`left|center|right` 与 `top|middle|bottom` 六值分别写入对应单元格的 `data-text-align`/`data-valign`，计算样式 `text-align`/`vertical-align` 分别为 `left|center|right`、`top|middle|bottom`；仅作用于各自单元格；未设置格无对应属性，默认 `vertical-align: top`；行/列未串改。
  - 真实工具栏水平对齐：单击 `(2,1)` 依次点「左对齐」「居中」「右对齐」，每次仅该格写入对应值，其余格不变；每次按一次 `⌘Z`（Meta+Z）属性即被移除（1 步撤销）。
  - 跨 3 列区域：真实拖选第 2 行 3 格（CellSelection 3 格），点「居中」→ 3 格同时写入 `data-text-align="center"`、第 0 行不受影响；一次 `⌘Z` 3 格同时还原；重新应用后经真实键入 `-EDIT` 保存，DB（revision 8 / collabVersion 21）保留六值、3 格居中与 `-EDIT`，刷新后保持（`AC-03/db_after_save.txt`、`AC-03/db_final_content.txt`）。
  - 无 `style=` 写入；无 `pageerror`。
- **未验证（INCONCLUSIVE 原因）**：T4 快照无垂直对齐工具栏/子菜单（`AC-03/toolbar_titles.json` 中仅有 `左对齐/居中/右对齐`，`ui_vertical_available=false`），因此 F-12 的「垂直 top/middle/bottom 通过 UI 切换」及「六项切换各 1 步撤销」中的垂直 3 项无法在 T4 快照执行；这两项本身属 T5 交互实现（PRD F-12），不是 T4 P0 数据链路缺陷。T5 实现后需补验：垂直三项按钮写入/高亮/单步撤销、六项连续切换后的保存刷新。

### AC-04（F-04）PDF 导出保真 —— **PASS**

- **对象与导出**：在 QA 栈以 `qa-editor` 打开 `FIX-LONG-A`、`FIX-LONG-B`、`FIX-LONG-PLAIN`，通过页头「更多 → 导出为 → PDF（.pdf）」真实 UI 下载（`exports/exports_meta.json`）：
  - `exports/AC-04/FIX-LONG-A.pdf`（418,088 bytes，sha256 见 `exports_meta.json`）
  - `exports/AC-04/FIX-LONG-B.pdf`（482,487 bytes）
  - `exports/AC-04/FIX-LONG-PLAIN.pdf`（456,769 bytes）
- **渲染与自动检查**：PyMuPDF 以 150 DPI 渲染至 `exports/AC-04/render/<fixture>/page-1.png`（1241×1865 px）；`AC-04/pdf_analysis.json` 共 67 项几何/像素检查全部通过；QA 已目检三张 PNG。
- **逐项结果**（三者一致，除非另注）：
  - **全部 17 行可见、无裁切**：PDF 单页高 894.84pt（A4 宽 595.28pt）；网格横线检出 18 条 → 17 个行带；表格高约 1048 CSS px（> 640px 的 `.tableWrapper` 裁切高度）；末行各列均有文字墨迹（A：`[72, 343, 307, 342, 772]` 深色像素），目检末行 `R16C3-最后一行`（A）/`R16C4-最后一行`（B、PLAIN）在表格底部完整可见；表格底边 y=1766.5 < 页面渲染高 1865，未被页面裁切。
  - **列宽比例**：A 竖线 x=`[84,157,388,542,696,849]`，列宽 px `[73,231,154,154,153]`，对应 CSS `[48,150,100,100,100]`（误差 ≤0.9px，比例非等分）；B `[73,231,154,154,153.5,153]` 对应 `[48,150,100,100,100,100]`；PLAIN `[230,154,154,154,153]` 对应 `[150,100,100,100,100]`（首列明显更宽）。
  - **背景色**：采样中位色 A 粉 `(252,226,225)` / 黄 `(255,242,205)` / 蓝 `(207,226,243)`（目标 `#fde2e2`/`#fff2cc`/`#cfe2f3`），浅色像素命中率 0.985/0.961/0.991；B、PLAIN 同（`AC-04/pdf_analysis.json` 的 `colors`）。
  - **对齐可见**：
    - `R1C1`（居中+垂直居中）：文字墨迹左右边距 55/56px，上下边距 33/27px；同排默认格上边距 23px → 水平居中、垂直居中。
    - `R4C1`（居中+顶对齐）：左右边距 53/54px，上边距 23px（与同排默认顶部格一致）→ 居中且顶部对齐。
    - `R5C0`（左对齐+底对齐）：左边距 19px，下边距 18.5px、上边距 41px；同排默认顶部格上边距 22px、下边距 36.5px → 左对齐且底部对齐。
    - 黄色格（A 为 `R2` 长文本右对齐格；B/PLAIN 为 `R2C4` 右对齐）：A 末行文字左边距 74px、右边距 30px（中文句号右侧留白），B 84.5/16.5px，PLAIN 84/17px → 右对齐；目检 `R2C4` 靠右。
  - **合并格**：合并锚点 `rowspan=2 colspan=2` 覆盖视觉行 2–3、DOM 列 2–3（A/B）/列 1–2（PLAIN）；竖线边界在该 2 行带内存在率 0.0，行 2/3 分界线在合并列存在率 0.0、其余列 1.0；目检「合并锚点M」只出现一次，跨 2 行 2 列无内部线。
  - **序号列**：A/B 首列每行均有文字墨迹（表头「序号」像素 266，数据行数字约 23–72，明显更宽）；目检 `序号` + `1..16` 全部可见；末行 16。PLAIN 无序号列（按夹具设计无表头序号，首列为 `R0C0`…）。
  - **首行吸顶拍平、不重叠**：行带数正好 17；行 0 高 71.5px、行 1 高 75px，无重复表头行或叠影；目检表头只出现一次、与后续行边界清晰。
  - **行高**：第 6 行高 184.5px（相邻行 73.5–74px，比例 2.51×），对应 `tr[height="120"]`（120 CSS px × 1.536 = 184.3px）保留；PDF 宿主中 `tr[height]` 生效。
  - **可读性**：单长页、A4 宽、文字清晰可辨；未触发 `MAX_PAGE_HEIGHT=14400pt` 缩放。
- **附带核对**：导出 UI 会先保存编辑器快照（`collab/snapshot`）；导出后 QA 库 `pages.content` 仍保留 `data-bg-color`、`data-text-align`、`data-valign`、`data-serial="true"`、`data-sticky-row="true"`、`height="120"`、`rowspan/colspan`、`colwidth`，无 `style=`（`AC-04/db_after_export_*.txt`）。

### AC-05（F-05）Word（.docx）导出保真 —— **PASS**

- **对象与导出**：同一 UI 路径导出 `Word（.docx）`：`exports/AC-05/FIX-LONG-A.docx`（11,367 bytes）、`FIX-LONG-B.docx`（11,435 bytes）、`FIX-LONG-PLAIN.docx`（11,352 bytes）；另 `exports/AC-06/FIX-SERIAL3.docx`。解压 `word/document.xml` 存为 `AC-05/document-*.xml`；`AC-05/docx_analysis.json` 共 104 项检查全部通过；`unzip -t` 无错误；macOS `textutil -convert txt` 可正常读出中文文本。
- **逐项结果**：
  - **列宽按 colwidth 比例（非等分）**：`w:tblGrid/w:gridCol`：
    - A `[929, 2903, 1935, 1936, 1935]`，总和 9638 DXA，对应 `48:150:100:100:100`（每列误差 ≤1 DXA）；
    - B `[774, 2417, 1612, 1612, 1611, 1612]`，总和 9638，对应 `48:150:100:100:100:100`；
    - PLAIN `[2629, 1752, 1752, 1753, 1752]`，总和 9638，对应 `150:100:100:100:100`；
    - SERIAL3 `[1865, 3887, 3886]`，总和 9638，对应 `48:100:100`。
    - 所有 `w:tc/w:tcW` 与所在列/跨列 `gridCol` 之和一致（误差 ≤1）；合并锚点 `tcW`=跨列之和（A 3871、B 3224、PLAIN 3504）。
  - **背景 `w:shd`**：`R1C1`=`FDE2E2`、黄色格=`FFF2CC`、`R4C1`=`CFE2F3`；表头行默认底纹 `F5F6F7`；全部填充仅出现 `F5F6F7/FDE2E2/FFF2CC/CFE2F3`，无非法色。
  - **水平 `w:jc` / 垂直 `w:vAlign`**：`R1C1` `jc=center`、`vAlign=center`；`R4C1` `jc=center`、`vAlign=top`；`R5C0` `jc=left`、`vAlign=bottom`；黄色格 `jc=right`；默认格 `R1C0` 无 `jc`、无 `vAlign`（Word 默认顶部）。未设置垂直对齐的格不输出 `w:vAlign`。
  - **合并**：行 2 锚点 `w:gridSpan w:val="2"` 且 `w:vMerge w:val="restart"`；行 3 自动补 `w:vMerge` 延续格（`continue`，`gridSpan=2`、文本为空、tcW 为跨列宽度之和），其后单元格列位正确。
  - **表头行**：仅行 0 的 `w:trPr/w:tblHeader` 为有效开启（无 val）；行 1–16 输出 `<w:tblHeader w:val="off"/>`（OOXML 语义为 false，不影响表头判定）。
  - **序号列文本**：A/B 首列为可见文本 `序号` 与 `1..16`（居中）；SERIAL3 为 `序号`、`1`、`2`、`3`；存储 HTML 仍为空（见 AC-06）。
  - **无吸顶偏移**：XML 不含 `sticky`/`w:tblpPr`/浮动定位；行按正常顺序输出；无 `w:trHeight`（Word 行高为 P2/F-34，T4 说明已知未实现，不阻塞 AC-05）。

### AC-06（F-06）序号列在复制与导出中有可见数字 —— **PASS**

- **对象**：`FIX-SERIAL3`（4 行×3 DOM 列：表头 + 3 数据行，`table[data-serial="true"]`，序号格存储为空）；另用 `FIX-LONG-A/B` 的 PDF/Word/Markdown 交叉验证。
- **真实浏览器剪贴板（qa-editor，FIX-SERIAL3，真实点击工具栏「复制」并 `navigator.clipboard.read()`）**：
  - 整表复制（光标落数据格，无选区 → 复制整表）：按钮反馈「已复制」；`text/plain` 精确为：
    `序号\tSR-0C1\tSR-0C2\n1\tSR-1C1\tSR-1C2\n2\tSR-2C1\tSR-2C2\n3\tSR-3C1\tSR-3C2`；
    `text/html` 首列单元格文本为 `序号`、`1`、`2`、`3`（`<th>序号</th>`、`<td>1</td>`…），其余列文本正确。
  - 区域复制（真实拖选第 1–2 数据行 × 前 2 列，含序号列；CellSelection 4 格）：`text/plain` 为 `1\tSR-1C1\n2\tSR-2C1`；`text/html` 首列为 `1`、`2`（对应表行号）。
  - 证据：`AC-06/clipboard_full.json`、`AC-06/clipboard_range.json`、`AC-06/copy_report.json`（15/15 通过）。
- **导出**：
  - PDF：`exports/AC-06/FIX-SERIAL3.pdf` 渲染目检首列为「序号」+ `1,2,3`（`exports/AC-06/render/FIX-SERIAL3/page-1.png`）；`FIX-LONG-A/B` PDF 首列序号 `序号`+`1..16`（AC-04 证据）。
  - Word：`FIX-SERIAL3.docx` 首列文本 `序号/1/2/3`；`FIX-LONG-A/B.docx` 首列 `序号/1..16`（AC-05 证据）。
  - Markdown：`exports/AC-06/FIX-SERIAL3.md` 表头 `序号`、数据行首列 `1/2/3`，其余列正确；`FIX-LONG-A/B.md` 首列 `序号` + `1..16`，合并格展开为矩形（锚点行 `| 2 | R2C0 | 合并锚点M |  | R2长文本… |`，被覆盖行 `| 3 | R3C0 |  |  | R3C3 |`），无 `style`/`data-*` 残留。
- **存储未被回写**：复制/导出后 QA 库 `pages.content` 中 `data-serial="true"` 仍在，首列所有单元格去标签后均为空字符串（`AC-06/db_after_copy.txt`、`AC-06/db_after_export_FIX-SERIAL3.txt`；`FIX-LONG-A/B` 导出后 `all_first_col_empty=true`）。
- **编辑器渲染**：`FIX-SERIAL3`/`AC-07` 页面中首列有 `table-serial-cell` 装饰，表头行为 `table-serial-head-row`，计算 `::before` 对表头为 `"序号"`、数据行为 `counter(table-serial)`；存储文本为空。

### AC-07（F-07）存量文档兼容与不回溯回填 —— **PASS**

- **对象**：以原 `FIX-LEGACY` 夹具 HTML 经 QA 后端 API 新建页面 `QA-AC07-legacy`（id 24，publicId `n1jMRGP6rBS9OQwUxrBZt`，避免污染已用夹具；内容与 `fixtures_table.legacy_table_html()` 相同：表 1 `data-serial="true" data-sticky-header="both"`、首行 `th`、`colwidth="100,120,100"`、`tr height="96"`、旧 3 色与 `data-text-align`、无样式旧格；表 2 新式 `tr[data-sticky-row]` + `th/td[data-sticky-column]`；正文 `LEGACY-DOC`）。
- **结果（`AC-07/report.json` 108 项检查全过）**：
  - 初始打开（qa-editor）：表 1 `data-serial="true"`、`data-sticky-header="both"`、首行全 `th`、旧 3 色计算背景 `rgb(255,242,204)`/`rgb(217,234,211)`/`rgb(207,226,243)`、`data-text-align=center/right`、`colwidth="100,120,100"`、行高 `height="96"`（实际行高 ≥95px）、旧吸顶 `th` 计算 `position: sticky`；表 2 新式吸顶行/列均 `position: sticky`；无样式旧格「旧行1B」无 `data-bg-color`、计算背景透明（未回填）。
  - 序号装饰：`table-serial-head-row` 1 个、`.table-serial-cell` 3 个，表头 `::before`=`"序号"`、数据行 `::before`=`counter(table-serial)`，单元格文本为空。
  - 旧吸顶迁移与撤销（真实工具栏「行吸顶」点击）：光标置表 1 第 1 数据行 → 点击「行吸顶」后旧 `data-sticky-header` 移除，该行写入 `tr[data-sticky-row="true"]`、首列各格写入 `data-sticky-column="true"`，计算 `position: sticky`；按一次 `⌘Z` 后恢复 `data-sticky-header="both"` 与无 per-row/per-column 属性状态。
  - 保存/刷新（旧格式保留）：在正文段落追加 ` EDIT-AC07` 触发协作保存，QA 库 `pages.content` 仍含 `data-serial="true"`、`data-sticky-header="both"`、`data-sticky-row="true"`、`data-sticky-column="true"`、`colwidth="100,120,100"`、`height="96"`、`#fff2cc/#d9ead3/#cfe2f3`、`data-text-align=center/right`、`<th>`，无 `style=`；无样式旧格仍无 `data-bg-color`；刷新后 DOM/计算样式与初始一致（`AC-07/db_after_save_legacy.txt`、`screenshots/AC-07_after_reload_legacy.png`）。
  - 只读（qa-reader）：上述属性、旧吸顶、序号装饰、颜色/对齐/行高/列宽均保持；`.table-tools`/`.bubble-menu`/可编辑 `.ProseMirror` 计数为 0（`screenshots/AC-07_readonly_reader.png`）。
  - 迁移后保存/刷新：再次点击「行吸顶」并等待落库，`AC-07/db_after_migration.txt` 中 `data-sticky-header` 消失，`data-sticky-row="true"` 至少 2 处（表 1 迁移行 + 表 2），`data-sticky-column="true"` 存在，样式/序号/列宽/行高/颜色/对齐仍保留；刷新后迁移状态正常渲染（`screenshots/AC-07_after_reload_migrated.png`）。

### AC-08（F-02/F-03/F-04/F-05）非法值保存清洗与导出安全 —— **PASS**

- **对象**：每次运行通过 API 新建两个 raw 页面后用 SQL 直写绕过创建清洗（本次为 `QA-AC08-illegal-raw` id 29、`QA-AC08-illegal-export-raw` id 30；原始内容保存在 `AC-08/db_raw_before_QA-AC08-*.txt`，确认含 `style=`/`onclick`/`javascript:`/`#123456`/`justify`/`baseline`）；另用 API 创建的 `FIX-ILLEGAL` 验证创建时清洗。
- **结果（`AC-08/report.json` 39 项全过）**：
  - `QA-AC08-illegal-raw`：打开无 `dialog`（alert 未弹出）、无 `pageerror`；DOM 中第 1 格保留 `#fde2e2/center/middle`、无 `style`，第 2 格非法值全移除，文本 `x/y/z` 均在；真实键入 `!` 触发保存后 QA 库内容为 `<table>...<td data-bg-color="#fde2e2" data-text-align="center" data-valign="middle"><p>x</p></td><td><p>y!</p></td><td data-bg-color="#fff2cc" data-text-align="left" data-valign="bottom"><p>z</p></td>...</table>`；不含 `javascript:`/`evil`/`onclick`/`<script`/`style=`。
  - `QA-AC08-illegal-export-raw`：打开后非法格属性全移除（计算背景透明、默认顶部），合法格保留 `#fde2e2/center/middle` 计算样式；文本 `BAD-VALUES-KEEP`/`GOOD-VALUES` 保留；保存后 DB 无 `#123456`/`justify`/`baseline`/`style=`/`background:red`/`color:blue`，保留合法格三元组与文本（QA 测试键入的 `!` 落在 `GO` 后，显示为 `GO!OD-VALUES`，原字符未丢，属测试编辑位置，不是丢失）。
  - PDF：`exports/AC-08/FIX-ILLEGAL-EXPORT-RAW.pdf` 渲染（`exports/AC-08/render/page-1.png`）目检内容完整；像素统计 `pink_pixels=5749`（合法格浅红）、`darkblue_pixels=0`（无 `#123456` 非法背景）、`bright_red_pixels=0`（无 `background:red`）。
  - Word：`AC-08/document.xml` 与 `docx_parse.json`：非法格无 `w:shd`、无 `w:jc=justify`、无 `w:vAlign=baseline`；合法格 `w:shd fill=FDE2E2`、`w:jc=center`、`w:vAlign=center`；文本保留；XML 无 `style`/`color:blue`。
  - Markdown：`FIX-ILLEGAL-EXPORT-RAW.md` 保留文本，无非法值/`style`。
  - 创建时清洗（`FIX-ILLEGAL`，id 6）：DB 内容与 API 回读一致，保留合法三元组、文本 `x/y/z`、合法旧黄，剔除 `style`/`onclick`/`<script>`/`javascript:`/`evil`（`AC-08/db_FIX-ILLEGAL_api_created.txt`）。
  - 编辑器内无法产出非法值：schema `renderHTML` 走 `normalize*` 白名单（代码核对 `web/src/editor/schema.ts:78-102`）；现有工具栏只写入合法旧 3 色与 `left/center/right`。

### AC-29（SG-5）工程检查、单测与构建 —— **PASS（P0 纯函数/构建部分）**

- **命令结果**（§2 表）：
  - `npm run test:board`：17 个测试文件全部通过（含既有画板/协作/历史 16 个文件与新增 `src/editor/tableModel.test.ts`；日志含 `ok tableModel tests`、`ok articleHistory tests`、`ok 17 test file(s)`）。
  - `npm run typecheck`（`vue-tsc --noEmit`）：rc=0，无错误。
  - `npm run build`：rc=0，`✓ built in 1.00s`（仅既有 chunk 体积提示）。
  - `mvn test` / `mvn test -Dtest=HtmlSanitizerTest`：5 tests，0 failures/errors；`sh src/test/run-java-tests.sh`：105 assertions。
  - `mvn -q -DskipTests package`：rc=0，jar sha256 见 §1.2。
- **新增纯函数单测覆盖核对（`web/src/editor/tableModel.test.ts`，308 行）**：
  - 色板：旧 3 色 + 飞书 16 色（含 3 个 rgba 原值）、19 色唯一、`normalizeBgColor` 大小写/空白/rgba 归一、非法色拒绝；
  - 对齐：`left|center|right`、`top|middle|bottom` 及非法值拒绝、大小写/空白归一；
  - 剪贴板内联样式 `cellInlineStyle`、Word `w:shd` 映射 `bgColorToWordFill`（含 rgba 白底合成与非法色返回 null）；
  - 网格布局 `layoutTableRows`/`expandTableGrid`（colspan/rowspan/被覆盖行列）；
  - 序号推导 `tableSerialPlan`（无表头从 1、有表头首格「序号」不计数、混合首行不算表头、序号格跨行合并只在锚点行显示、空表不崩溃、非序号表返回 null）；
  - 列宽 `parseColwidth`/`resolveColumnWidthsPx`/`scaleColumnWidths`/`scaleWidthsToTotal`（含 Tiptap 数组与整表列表两种写法、无 colwidth 回退、按累积边界取整总和精确）；
  - TSV `gridToTsv`、`rowsFromTableNode` 节点形状。
  - **未覆盖但属 T5/T6 后续功能**：粘贴铺开计划、均分列宽计算、拆分文本留锚点（PRD AC-29 清单中的这些条目对应 F-15/F-17/F-18，T4 未实现/未交付；`tableModel.ts` 已提供网格/序号/列宽/TSV 基础）。
- **工程约束核对（快照代码阅读）**：
  - 新增纯逻辑集中在 `web/src/editor/tableModel.ts`（392 行），`schema.ts`/`pdf.ts`/`docx.ts`/`markdown.ts`/`BlockEditor.vue` 引用；`BlockEditor.vue` 在快照中 4672 行（T4 仅改复制/序号接线约 110 行，未把大段表格逻辑堆回组件）；T5 后续改动不在本快照评估范围。
  - 未新增 npm/Maven 依赖、未新增外部服务、未改 `pom.xml`/`package.json`（比对快照与 T4 diff 文件清单）；未发现对 `zhixu_kb` 的访问。
  - T4 实现说明中提到的 `table-export-check.mjs` 为 T4 自检（54 项）——本报告未采信其作为独立证据，所有 AC 均由 QA 独立栈脚本复验。

---

## 4. 缺陷与观察清单

### 4.1 阻断缺陷（P0）

**无。** AC-01～AC-08 的 P0 数据保真预期与 AC-29 构建/单测均满足（AC-03 未验证的是 T5 范围的 F-12 UI，不是 T4 数据缺陷）。

### 4.2 非阻断观察 / 风险（不直接判 T4 P0 失败，需产品/后续批次知悉）

| 编号 | 级别 / 类型 | 现象与复现 | 期望 / 建议 | 证据 |
| --- | --- | --- | --- | --- |
| OBS-1 | 一般 / 既有 UI（非 T4 P0 引入） | 表位于页面顶部时，编辑态 `.table-tools` 浮动工具条（x=486,y=165,w=720,h=70,z-index=63）与页头「更多」下拉菜单中下部（菜单 x=1015,y=43.5,w=228,h=314，PDF/Word 项 y≈217/251）重叠，鼠标点击「导出为 → PDF/Word」被 `.table-tools` 拦截（Playwright 报错 `table-tools intercepts pointer events`）。复现：打开只有表格的 `FIX-SERIAL3` 不滚动，点页头「更多」再点「PDF（.pdf）」。 | 工具栏在滚动/下拉菜单打开时应避让或被菜单覆盖；本报告导出验证通过把 `.page-scroll` 下滚 400px 使工具条移出菜单区域后完成真实点击。建议在 T5 工具栏重做时一并处理。 | `observations/toolbar-overlap-probe.txt`、`observations/toolbar-overlap-scroll-workaround.txt` |
| OBS-2 | 一般（风险）/ 既有 Tiptap 行为与夹具约定 | 存量/夹具中「每个单元格写整表列宽列表」（`colwidth="48,150,100,100,100"`）时，编辑器内 Tiptap `createColGroup` 按每格 `colwidth[0]` 渲染，导致 `FIX-LONG-A/B` 编辑器列宽显示为 `[48,48,48,48,48]`、`FIX-LONG-PLAIN` 为 `[150,150,150,150,150]`；长文本格在 48px 宽下换行使第 2 行高 864px（表格总高 1990px）。存储中的完整 `colwidth` 列表未被改写，PDF/Word 导出按 `resolveColumnWidthsPx` 正确还原为 48:150:100:100:100（AC-04/05 通过）。 | 若线上存量文档存在该写法（如 `docs/reviews/shortcuts-review.md:276` 记录的知识库页面写法），编辑器视觉可能与导出不一致；建议 T5/T6 评估在编辑器侧兼容整表列表或规范化存量/夹具为一格单值 `colwidth`。T4 报告已披露此既有行为，不判 T4 缺陷。 | `exports/exports_meta.json`（`editor.col_widths`、`row_heights`）、`AC-04/db_after_export_*.txt` |
| OBS-3 | 信息 / 实现细节 | Word 非表头行输出 `<w:tblHeader w:val="off"/>`（17 行中仅首行无 val 即开启，其余显式 off）。OOXML 语义为 false；`check_exports.py` 草稿把「存在标签」误判为 true，本报告用改进解析按 `val` 判定。 | 无需修改产品；后续 QA 解析注意 `val="off"`。 | `AC-05/document-FIX-LONG-A.xml`、`AC-05/docx-analysis-FIX-LONG-A.json` |
| OBS-4 | 信息 / 环境噪声 | 每页控制台出现 1 条 `Failed to load resource: 404`，来源为 `/favicon.ico`（`curl` 确认 404）；无 `pageerror`。 | 非功能问题；可不处理。 | `AC-02/report.json` 的 `console_errors_a` |
| OBS-5 | 已知限制（P2 / 既有） | ① Word 未导出 `w:trHeight`（PRD F-34/P2，T4 已知未实现）；② PDF 超长文档超过 `MAX_PAGE_HEIGHT=14400pt` 仍整体缩放（17 行夹具远未触发）；③ Markdown 导出末尾空段落呈 `&nbsp;`（既有段落序列化行为）。 | 均不属 T4 P0 验收范围；在更新计划/日志中保持「未做/已知限制」，不得写成已完成。 | `AC-05/document-*.xml`（无 `trHeight`）、`exports/AC-06/FIX-LONG-A.md` |
| OBS-6 | 未实现范围（T5/T6） | T4 快照无 16 色色板浮层、无垂直对齐按钮/6 项对齐菜单（`AC-03/toolbar_titles.json` 只有旧 3 色与 3 个水平对齐按钮），故 AC-02/AC-03 的 UI 设置入口及 AC-03 垂直 3 项切换/撤销无法在 T4 完成。 | 属 PRD F-11/F-12（P1/T5）范围；T5 完成后补验 AC-02/AC-03 全 UI 路径与 AC-12/AC-13。 | `AC-03/toolbar_titles.json` |

### 4.3 需求歧义 / 夹具约定

- `colwidth` 写法的两种约定（Tiptap 原生每格 `[150]` 与夹具整表列表 `"48,150,100,100,100"`）：本报告按任务/测试计划口径记录为夹具约定差异；T4 导出器已同时兼容（`resolveColumnWidthsPx` 单测与 AC-04/05 实测），编辑器渲染差异见 OBS-2。建议后续统一夹具或编辑器模型，避免把视觉差异误判为导出缺陷。

### 4.4 环境问题

- 无（独立栈构建、启动、数据库、浏览器、导出均正常；控制台 favicon 404 与 OBS-1 的菜单遮挡已记录；OBS-1 已用滚动规避完成真实 UI 导出）。

---

## 5. 未覆盖 / 受限项

1. **P1/F-12 UI**：垂直对齐 3 项按钮、6 项对齐子菜单、状态高亮、六项各 1 步撤销；16 色色板浮层与恢复默认（F-11）——T4 快照未实现，待 T5 后按 AC-12/AC-13 与 AC-03 全量复验。
2. **实时协作**：本报告验证了 A 保存后 B 打开同页（独立 context）看到一致内容，以及 A 的真实 `collab/steps` + `collab/snapshot` 落库；未验证 AC-26 的实时同步与撤销边界（P1/T5 范围）。
3. **历史预览差异模式**：验证了版本历史「原文」只读 `BlockEditor` 渲染；差异模式未作样式断言（AC-02 要求历史预览渲染，原文模式已满足）。
4. **PDF 文本层**：PDF 为 html2canvas 光栅位图（无文本层，`text_chars_extractable=0`），末行/序号文字通过 150 DPI 渲染图 + 墨迹/几何/颜色像素分析 + QA 目检 PNG 确认；未做 OCR 级逐字校验。目检时已读图确认三份长表 PDF 与 `FIX-SERIAL3` PDF、AC-08 PDF 的可见内容。
5. **Word GUI 打开**：未在 Microsoft Word/Pages 中实际打开；已用 XML 解析 + `unzip -t` + `textutil` 文本转换验证可读性与结构。
6. **PDF 超长文档**：未构造超过 `MAX_PAGE_HEIGHT=14400pt` 的文档；17 行夹具（1048 CSS px）远低于阈值。
7. **复制带样式的文字 HTML**：AC-06 在真实浏览器验证了序号列的 `text/plain`/`text/html`；`cellInlineStyle` 的样式内联由 T4 单测与 schema 往返覆盖，本轮未另建带背景/对齐的序号表做剪贴板抽样（AC-20 P1 范围）。
8. **粘贴铺开/均分列宽/拆分文本留锚点**：T5/T6 尚未实现，AC-29 覆盖清单中对应条目记「未覆盖（后续任务）」。
9. **存量已丢颜色回填**：按 PRD F-07/口径未做回填；本报告在 AC-07 验证无样式旧格不被自动补色。
10. **浏览器**：仅验证无头系统 Chrome（Playwright 独立 profile）；未测其他浏览器/移动端/暗色模式（PRD 非目标）。

---

## 6. 发布结论

- **T4 P0 数据保真：通过，无阻断问题。** AC-01、AC-02、AC-04、AC-05、AC-06、AC-07、AC-08 与 AC-29（P0/构建）达到验收标准；真实保存路径（协作步骤 + 快照 → QA 库）、刷新、协作端 B、历史原文预览、只读、真实 UI 导出 PDF/Word/Markdown、真实浏览器剪贴板与运行中后端白名单均已实测。
- **需在 T5 后复验的项**：AC-03 的 F-12 垂直对齐 6 项 UI 与单步撤销（以及 AC-02 的 16 色/垂直对齐 UI 设置入口）；T5 实现工具栏后按测试计划重跑 AC-02/AC-03/AC-12/AC-13 及相邻回归。
- **可接受的已知风险**：OBS-1 工具条与页头「更多」菜单在页顶重叠（T5 工具栏重做时处理）；OBS-2 整表 `colwidth` 列表在编辑器内的既有 Tiptap 渲染差异（导出已兼容，建议后续处理）；OBS-5 的 Word 行高（P2）与超长 PDF 缩放限制；OBS-6 T5/T6 尚未实现的交互能力。
- **证据与复现**：全部原始导出文件、渲染 PNG、XML、DB 内容、剪贴板 JSON、DOM 快照与检查脚本日志在 `/tmp/janus_ui/qa_table/evidence/t4/`；QA 脚本在 `/tmp/janus_ui/qa_table/cases/`（`ac02.py`、`ac03.py`、`ac07.py`、`ac08.py`、`exports.py`、`ac06_copy.py`、`analyze_pdf.py`、`analyze_docx.py`、`SanitizerProbe.java`）；快照源码 md5 开始/结束一致 `aa4faf8fb7dfe2e2de815510e9a186ee`。
