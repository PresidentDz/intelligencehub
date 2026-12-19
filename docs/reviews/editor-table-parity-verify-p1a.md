# 正文表格 P1 交互核心（一）（T5）独立验证报告

> 验证对象：T5「实现正文表格 P1 交互核心（一）」完成时的冻结快照 `/tmp/janus_ui/qa_table/snap_t5`
> 验证人：雷军（质量 / 独立验证，只读验证，未改产品代码、未提交）　日期：2026-12-19
> 依据：`docs/PRD/editor-table-feishu-parity.md`（§3.2 F-10～F-16、F-22；§4.1.1/4.1.2；§6.2 AC-10～AC-18、AC-25、AC-28、AC-03/AC-12/AC-13）、`docs/reviews/editor-table-feishu-parity-testplan.md`、T5 实现说明 `docs/reviews/editor-table-parity-impl-p1a.md`
> 证据根目录：`/tmp/janus_ui/qa_table/evidence/t5/`（下文证据路径均相对此目录；脚本位于 `/tmp/janus_ui/qa_table/cases/t5_*.py`，不进仓库）

---

## 0. 结论摘要

**总体结论：T5 的 P1 交互核心（一）大部分验收项通过，但发现 1 个严重缺陷（BUG-AC15-01：标题行/行吸顶的「页面滚动固定」补偿失效，继承自 T4 之前未改动的吸顶逻辑，但直接导致 AC-15 与 AC-25 的滚动吸顶预期未满足）。按验收口径 AC-15、AC-25 判 FAIL；其余 AC-10～AC-14、AC-16～AC-18、AC-28、AC-29 及 AC-03/AC-12/AC-13 的 UI 补验通过。当前 T5 范围不可直接交付，需修复 BUG-AC15-01 并复验 AC-15/AC-25 后再验收；T6 范围待 T6 完成后另行验收。**

| AC | 对应 F | 结论 | 关键证据（相对 `/tmp/janus_ui/qa_table/evidence/t5/`） |
| --- | --- | --- | --- |
| AC-10 | F-10 | **PASS** | `reports/AC-10_AC-11_report.json`（AC-10 全通过）、`reports/AC-10_OBS1_header_more.json`、`reports/AC-10_OBS1_verdict.json`（`ok=true`）、`screenshots/AC-10_*.png` |
| AC-11 | F-22 | **PASS** | `reports/AC-10_AC-11_report.json`、`reports/AC-11_buttons_1440.json`、`reports/AC-11_1280_geometry.json`、`screenshots/AC-11_*.png` |
| AC-12 | F-11 | **PASS** | `reports/AC-12_AC-13_report.json`（AC-12 全通过）、`db/AC-12_content.txt`、`screenshots/AC-12_*.png` |
| AC-13 + AC-03 UI 补验 | F-12、F-03 | **PASS**（UI 六项/高亮/撤销/保存刷新全通过；与 T4 P0 数据链路结论合并后 AC-03 整体通过） | `reports/AC-12_AC-13_report.json`（AC-13 全通过）、`db/AC-13_content.txt`、`screenshots/AC-13_*.png` |
| AC-14 | F-13 | **PASS** | `reports/AC-14_AC-15_report.json`（AC-14 全通过）、`screenshots/AC-14_*.png` |
| AC-15 | F-13、F-14 | **FAIL**（标题行/列、状态、撤销、独立入口均通过；**页面滚动时首行不固定可见** = BUG-AC15-01） | `reports/AC-14_AC-15_report.json`、`screenshots/AC-15_tall_page_scrolled.png`、`logs/sticky-probe5.stdout`、`logs/sticky-tr-replaced-probe.log` |
| AC-16 | F-15 | **PASS** | `reports/AC-16_report.json`（29/29）、`db/AC-16_content.txt`、`screenshots/AC-16_*.png` |
| AC-17 | F-16 | **PASS** | `reports/AC-17_AC-18_report.json`（AC-17 全通过）、`screenshots/AC-17_*.png` |
| AC-18 | F-16 | **PASS**（只读视觉口径；见 OBS-03 隐藏 `.selectedCell` 观察） | `reports/AC-17_AC-18_report.json`、`reports/AC-18_readonly_visual_report.json`（5/5）、`screenshots/AC-18_*.png` |
| AC-25 | F-21、F-13 | **FAIL**（序号、吸顶结构/最多 1 行 1 列/取消、拖拽移动、边缘插入点、行高、复制、存储均通过；**行吸顶页面滚动补偿同 BUG-AC15-01 未满足**） | `reports/AC-25_AC-28_report.json`、`reports/AC-25_rowheight_report.json`（7/7）、`db/AC-25_serial_content.txt`、`screenshots/AC-25_*.png`、`logs/sticky-probe5.stdout` |
| AC-28 | F-10、F-21 | **PASS** | `reports/AC-25_AC-28_report.json`（AC-28 全通过）、`screenshots/AC-28_*.png` |
| AC-29 | SG-5 | **PASS**（T5 快照构建/测试部分） | `logs/test-board.log`、`logs/typecheck.log`、`logs/build.log`、`logs/run-java-tests.log`、`logs/mvn-package.log` |
| AC-19～24、26、27 | F-17～F-21 | **待 T6 后验收**（不在 T5 范围） | 见 §6 |

**能否发布（仅就 T5 P1a 范围）：** 不可直接交付。阻塞问题为 BUG-AC15-01（严重，AC-15/AC-25 的滚动吸顶）；修复并复验 AC-15/AC-25（含 AC-27 只读吸顶回归）后可放行 T5 范围。整轮最终交付仍取决于 T6（F-17～F-20）完成后的 AC-19～AC-24/26/27 全量验收与知识库回填。

---

## 1. 环境与冻结快照指纹

### 1.1 冻结快照

| 项 | 值 |
| --- | --- |
| 快照目录 | `/tmp/janus_ui/qa_table/snap_t5`（验证全程以该快照为准） |
| 源码 md5 汇总 | **`f20c4ed28c908bcff7db6f260c359238`**（命令：`find src web/src -type f -exec md5 -q {} \; \| sort \| md5`，**207** 个文件；开始时 `env/source-md5-start.txt` 与结束时 `env/source-md5-end.txt` 一致，与任务给定指纹一致） |
| 开始/结束逐文件指纹 | `env/md5-start.txt`、`env/md5-end.txt`（表格相关源码、package/vite、PRD 等；源码 md5 全部一致，快照源码未被修改） |
| 依赖 | `snap_t5/web/node_modules` 为指向工作区 `web/node_modules` 的软链（只读使用）；未安装/新增依赖 |
| 构建位置 | 全部在快照内执行：`snap_t5/target`、`snap_t5/web/dist`；未回写工作区产品源码 |
| 后端旧 jar（重建前） | sha256 `2c42e47f351c76a29336dc889ee2328a0a3fc9c1d09b54f2beb1e390366d881b`（`env/jar-before-rebuild.txt`） |
| 后端新 jar（快照重建） | `cd /tmp/janus_ui/qa_table/snap_t5 && mvn -q -DskipTests package` rc=0；`target/knowledge-base-2.0.0.jar` 24,895,824 bytes，sha256 **`cd7e8831c3ddc718c30be6b8c4d1b4299bedf616f9fb16ef0f387ce70c8c0f68`**（`env/jar-sha256.txt`、`env/jar-sha256-end.txt`、`logs/mvn-package.log`） |
| jar 内 class 指纹 | `HtmlSanitizer.class` `c5c8124129b6a326ac9f1eb2cd0a06a3c7e4a9a6be162143a13896aa27951e61`；`PageService.class` `cda3baf0d0ce15b4986ff0e81049b71f658ca041759d4abe698e629d4b13777e`；`PageController.class` `558190daee046c6b487a58311a82199e52759bd7488cd6de1947609c317a2506`（`env/jar-classes.txt`） |

### 1.2 独立 QA 栈

| 项 | 值 / 证据 |
| --- | --- |
| QA 数据库 | **`zhixu_table_qa_t5`** @ `127.0.0.1:3307`（`root/root`）；仅创建/读写该库；未读写 `zhixu_kb` 或其他库（`env/qa-dbs.txt`） |
| QA 后端 | `http://127.0.0.1:18777`，PID 62470，启动时间 `Sat Dec 19 14:25:21 2026`；JVM 命令行指向 `snap_t5/target/knowledge-base-2.0.0.jar`；`KB_PORT=18777`、`KB_DB_URL=jdbc:mysql://127.0.0.1:3307/zhixu_table_qa_t5?...`（`env/backend-proc.txt`、`env/processes.txt`） |
| QA 前端 | `http://127.0.0.1:15177`（Vite，PID 62662 / 监听 node 62692，`KB_API_TARGET=http://127.0.0.1:18777`），`/` 返回 200、代理 `/api/auth/me` 返回 200（`env/probe.txt`） |
| 白名单探针 | `RUN=t5 bash qa_env.sh whitelist-probe t5` rc=0；`AC-01/sanitizer-probe.json` 13/13 通过、`ok=true`，存储 HTML 保留 `data-bg-color="#fde2e2" data-text-align="center" data-valign="middle"` 且无 `style=` |
| 夹具 | `fixtures/pages.json`：16 个夹具页（空间 `表格QA-t5` id 2）；`whitelist_check` 全 true、`has_style_attr=false`（`logs/seed-fixtures.out`） |
| 账号 | `admin/admin123`、`qa-editor/QaEditor123!`（编辑）、`qa-editor2/QaEditor2!`、`qa-reader/QaReader123!`（只读），由 `seed_users.py` 写入 QA 库 |
| 浏览器 | Python Playwright 无头系统 Chrome（系统 Chrome 159.0.8154.113），每个 `Session` 独立临时 profile/context，单条 Playwright CDP 连接；**未连接用户 Chrome、未操作标签页 0/1、未使用 9333 中继、未访问 `localhost:5173`/`8765`** |
| 视口 | 默认 1440×900；AC-11 使用 1280×720（`innerWidth=1280, innerHeight=720`）；`deviceScaleFactor=1` |
| 测试数据 | 每项交互使用 API 新建页面（`create_page`，均写入 `zhixu_table_qa_t5`），未复用被改脏页面；AC-16 使用按 Tiptap 存储约定逐单元格写 `colwidth` 的新建表（见 OBS-06） |

### 1.3 隔离与清理

- 验证开始 18777/15177 无监听；结束 `qa_env.sh stop t5` 已停止 QA 前后端，18777/15177 已释放（`env/stop.txt`、`env/ports-after-stop.txt`）。
- 用户开发栈全程未被操作：8765 PID **49731**、5173 PID **49744** 在验证前后保持同一进程（`env/ports-at-verify.txt`、`env/ports-after-stop.txt`）。
- 只写入了 QA 目录 `/tmp/janus_ui/qa_table/` 与工作区报告文件 `docs/reviews/editor-table-parity-verify-p1a.md`；未修改工作区产品代码、未提交（工作区 `git status` 中其余改动为 T5/T6 等并行子任务原有内容）。
- 说明：QA 后端 `/api/auth/me` 未登录返回 `200 {"user":null}`（testplan 预期 401），不影响功能验证（OBS-08）。

---

## 2. 执行命令与输出摘要

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 快照打包 | `cd /tmp/janus_ui/qa_table/snap_t5 && mvn -q -DskipTests package`（经 `qa_env.sh build t5`） | rc=0；jar sha256 见 §1.1（`logs/mvn-package.log`） |
| QA 库重置/启动/种子 | `WT=snap_t5 bash qa_env.sh reset-db t5`；`start-backend t5`；`seed-users t5`；`start-frontend t5` | 库 `zhixu_table_qa_t5`；后端 18777、前端 15177 就绪；`seed_table_data.py --be http://127.0.0.1:18777 --db zhixu_table_qa_t5 --run t5` rc=0，16 夹具页（`logs/seed-fixtures.out`） |
| 运行中白名单探针 | `RUN=t5 bash qa_env.sh whitelist-probe t5` | rc=0；13/13、`ok=true`（`AC-01/sanitizer-probe.json`） |
| 前端单测 | `cd snap_t5/web && npm run test:board` | rc=0；`ok tableModel tests`、`ok tableInteractions tests`、`ok 18 test file(s) in 10488 ms`（`logs/test-board.log`） |
| 类型检查 | `cd snap_t5/web && npm run typecheck` | rc=0（无错误输出，`logs/typecheck.log`） |
| 前端构建 | `cd snap_t5/web && npm run build` | rc=0；`✓ built in 955ms`（仅既有 chunk 体积提示，`logs/build.log`） |
| Java 单测（附加） | `cd snap_t5 && sh src/test/run-java-tests.sh` | rc=0；`ok HtmlSanitizerTest (105 assertions)`（`logs/run-java-tests.log`） |
| AC-10/11 浏览器 | `python3 -u cases/t5_ac10_11.py` | 74 项检查：73 通过、1 项为脚本断言瑕疵（OBS-1 在 <1000px 时表格工具栏已不可见却要求 `zTools=18`）；修正口径见 `reports/AC-10_OBS1_verdict.json`（`ok=true`），AC-10/11 产品检查全通过 |
| AC-12/13 浏览器 | `python3 -u cases/t5_ac12_13.py > logs/ac12_13.stdout` | rc=0；**102/102** 通过（AC-12 全通过、AC-13 全通过） |
| AC-14/15 浏览器 | `python3 -u cases/t5_ac14_15.py > logs/ac14_15.stdout` | rc=0；80 项检查 78 通过、**2 项失败（BUG-AC15-01：页面滚动吸顶）** |
| AC-16 浏览器 | `python3 -u cases/t5_ac16.py > logs/ac16.stdout` | rc=0；**29/29** 通过 |
| AC-17/18 浏览器 | `python3 -u cases/t5_ac17_18.py > logs/ac17_18.stdout`；`python3 -u cases/t5_ac18_readonly_visual.py > logs/ac18_ro_visual.stdout` | rc=0；46 项中 45 通过（唯一 FAIL 为只读拖选严格 DOM `.selectedCell===0` 的脚本口径）；按 AC-18 视觉口径补跑 5/5 通过，并记录 OBS-03 |
| AC-25/28 浏览器 | `python3 -u cases/t5_ac25_28.py > logs/ac25_28.stdout`；`python3 -u cases/t5_ac25_rowheight_rerun.py > logs/ac25_rh_rerun.stdout` | rc=0；66 项中 63 通过（AC-28 全通过；3 项 FAIL 为首轮行高用例未先聚焦编辑器导致 ⌘Z 未送达的脚本前置问题）；聚焦后补跑 **7/7** 通过，并记录 OBS-04 |
| 诊断探针 | `cases/t5_probe_sticky*.py`、`cases/t5_probe_ac12_diag.py`、`cases/t5_probe_colwidth.py`、`cases/t5_probe_readonly_sel*.py` | 输出保存在 `logs/sticky-probe*.stdout`、`logs/sticky-tr-replaced-probe.log`、`logs/ac12-diag*.log`、`logs/ac25_*` 等；用于 BUG-AC15-01 根因与夹具确认 |

说明：脚本级 FAIL 均已给出修正口径与补跑证据（均在 `/tmp/janus_ui/qa_table/evidence/t5/`），不改动原始报告 JSON，报告结论以实际产品行为为准。

---

## 3. 逐条 AC 验证结果

### AC-10（F-10）选区感知浮动工具栏与防重叠 —— **PASS**

对象：新建 3×3 表页面 `QA-T5-AC10-toolbar-states`（id 22，前后各一段正文）与 5×5 表 `QA-T5-AC11-a11y-viewport`（id 23）。真实鼠标/键盘操作：

1. **光标在格内（空选区）**：`.table-tools` 可见 1 条，通用 `.bubble-menu` 0；主栏可操作（点「复制」→ 按钮文字变「已复制」，剪贴板文本含 `A0C0`）。
2. **格内文本选区**（真实拖选 `A0C0` 部分文字）：`.table-tools` 仍可见 1、通用气泡 0，合计 ≤1；主栏出现「链接」「评论选中内容」；工具栏矩形与文本选区矩形交集 0；点「加粗」写入 `<strong>` 且撤销 1 步移除。
3. **拖选 2×2**：选中 4 格；`.table-tools` 1、通用气泡 0；出现「合并单元格/拆分单元格」；工具栏矩形与选区并集矩形交集 0；点「复制」写入含 `A0C0`/`A1C1` 的剪贴板。
4. **单击列选择条**（点表格上缘列条 col1）：选中整列 3 格；工具栏可见且含「删除列」；不遮挡整列选区；点「删除列」3→2 列、撤销恢复 3 列。
5. **表格外文本选区**：`.table-tools` 0、通用 `.bubble-menu` 1（原有行为保持）。
6. **不拦截页头「更多」菜单（OBS-1）**：`.table-tools` `z-index=18` < `.page-header` 20 < `.more-menu` 30；1280 宽、表滚到页头下方时工具栏与打开的 `.more-menu` 重叠 2470 px²，但每个菜单项 `elementFromPoint` 均命中菜单（`hitInMenu=true`），真实点击「复制链接」成功并关闭菜单；1000/900/800 宽同样菜单项可命中、真实点击成功（`reports/AC-10_OBS1_header_more.json`、`reports/AC-10_OBS1_verdict.json`）。详见 OBS-05 说明。

证据：`reports/AC-10_AC-11_report.json`、`reports/AC-10_OBS1_header_more.json`、`reports/AC-10_OBS1_verdict.json`、`screenshots/AC-10_caret.png`、`AC-10_text_selection.png`、`AC-10_cell_selection.png`、`AC-10_column_selection.png`、`AC-10_outside_text_selection.png`、`AC-10_OBS1_header_more_{1280,1000,900,800}.png`。

### AC-11（F-22）工具栏可达性、图标统一与 1280×720 —— **PASS**

1. **DOM 与图标**：工具条根 `.table-tools` 具备 `role="toolbar"`、`aria-label="表格工具栏"`；检查主栏、选区态、背景色板（17 按钮含恢复默认）、对齐菜单（6 项）、更多菜单（12 项）、块菜单（6 项）、文本选区更多菜单的全部可见按钮：按钮文字/aria-label/title 中 emoji 命中 0；所有按钮有 `title` 且有 `aria-label` 或可见文字；切换类（B/I/U/S/代码、链接、色块、恢复默认、对齐项、表头行/列、序号、行/列吸顶、块菜单标题行/列）均有 `aria-pressed`；抽测「表头行」`aria-pressed false→true`、撤销后回 false（`reports/AC-11_buttons_1440.json`）。
2. **键盘**：聚焦「更多」按钮按 Enter 打开菜单，Tab 将焦点移到第一个菜单项（`.table-tools-menu-item`），Esc 关闭；背景色板/对齐/更多均可 Esc 关闭。
3. **1280×720**（`innerWidth=1280, innerHeight=720`）：光标态、文本选区、2×2 选区、列选中态工具栏均可见；`.table-toolbar` `flex-wrap: nowrap`、按钮行数 1（根高 38px，行高 28px，宽度 308～451px）；所有按钮在工具栏根与视口内无裁切；光标态与首两行 2×2 选区态工具栏与表格首行矩形交集 0（不遮挡首行）；列选中态与选区交集 0；「更多」菜单含全部 12 个溢出项：添加行/添加列/删除行/删除列/表头行/表头列/序号/行吸顶/列吸顶/取消吸顶/均分列宽/删除表格，均在视口内，点击「添加行」5→6 行且撤销恢复（`reports/AC-11_1280_geometry.json`）。

证据：`reports/AC-10_AC-11_report.json`、`reports/AC-11_buttons_1440.json`、`reports/AC-11_1280_geometry.json`、`screenshots/AC-11_palette_1440.png`、`AC-11_align_1440.png`、`AC-11_more_1440.png`、`AC-11_block_menu_1440.png`、`AC-11_1280_{caret,text,cellsel,colsel,more_menu}.png`。

### AC-12（F-11）单元格背景色板 16 色 + 恢复默认 —— **PASS**

对象：新建 3×3 表 `QA-T5-AC12-palette`（id 40）。真实拖选 2×2：

- 浮层为 2×8 网格：16 个 `.table-bg-swatch`、`grid-template-columns` 8 轨、2 行；色值顺序与 `FEISHU_CELL_BG_COLORS` 完全一致（`#ffffff, rgba(239,240,241,.6), #fde2e2, #feead2, #ffffcc, #d9f5d6, #e1eaff, #ece2fe, rgba(222,224,227,.7), rgba(187,191,196,.5), #fbbfbc, #fed4a4, #fffca3, #b7edb1, #bacefd, #cdb2fa`）；名称「白色…紫」对应；含「恢复默认」按钮，初始 `aria-pressed=true`、16 色块均 false。
- 抽查 **浅红/浅黄/浅蓝/浅灰**：点击后 4 个选中格 `data-bg-color` 分别为 `#fde2e2` / `#ffffcc` / `#e1eaff` / `rgba(239,240,241,.6)`，计算背景分别为 `rgb(253, 226, 226)` / `rgb(255, 255, 204)` / `rgb(225, 234, 255)` / `rgba(239, 240, 241, 0.6)`；未选中 5 格属性为 null；仅当前色块 `aria-pressed=true`、恢复默认 false。
- **恢复默认**：4 格属性全部移除、背景 `rgba(0, 0, 0, 0)`，恢复默认 `aria-pressed=true`。
- **撤销粒度**：选浅红 → Esc → 一次 `⌘Z` 4 格属性全部清除；`⌘⇧Z` 重做 4 格恢复；点恢复默认并关闭后一次 `⌘Z` 4 格同时恢复浅红（`reports/AC-12_AC-13_report.json` 全通过）。
- **当前色高亮**：重新打开浮层浅红色块 `aria-pressed=true`、恢复默认 false；混合选区（红/无/无/黄）打开浮层无任何高亮、恢复默认 false（记录可观察行为）。
- **保存刷新**：浅红落库（`db/AC-12_content.txt` 中 4 处 `data-bg-color="#fde2e2"`），刷新后 4 格属性与计算背景保持。

证据：`reports/AC-12_AC-13_report.json`、`db/AC-12_content.txt`、`screenshots/AC-12_palette_open.png`、`AC-12_sample_gray_applied.png`、`AC-12_mixed_selection.png`、`AC-12_after_reload.png`。

### AC-13（F-12、F-03）对齐 6 项子菜单、状态高亮、单步撤销与保存刷新（含 AC-03 UI 补验） —— **PASS**

对象：新建 3×3 表 `QA-T5-AC13-align`（id 41）；真实拖选第 1 行跨 3 列（3 格）。

- 菜单 6 项：`左对齐/居中对齐/右对齐/顶部对齐/垂直居中/底部对齐`，分组标题 `水平对齐`/`垂直对齐`，均带 `title`/`aria-label`/`aria-pressed`，初始全 false。
- 逐项点击：水平三项分别使 3 个选中格 `data-text-align="left|center|right"`、计算 `text-align` 对应值；垂直三项分别 `data-valign="top|middle|bottom"`、计算 `vertical-align` 对应值；同时另一轴属性不变、其余 6 格不写入；一致状态下对应项高亮（两轴同时设置时两轴各高亮 1 项）；每项后 Esc + 一次 `⌘Z`，仅该项属性回滚、另一轴保留。
- 连续操作撤销顺序：选「居中对齐」再「垂直居中」→ 一次 `⌘Z` 只移除 `data-valign`（`data-text-align="center"` 保留），再一次 `⌘Z` 移除水平对齐。
- 混合选区（第 1 行 居中/居中/右对齐）：重选该行后打开对齐菜单，水平三项均不高亮（记录实现口径）。
- **保存刷新（AC-03 UI 补验）**：第 1 行 3 格设 居中对齐 + 垂直居中，`(2,0)` 设 右对齐 + 底部对齐；落库内容含 `data-text-align="center"`×3、`data-valign="middle"`×3、`data-text-align="right"`、`data-valign="bottom"`（`db/AC-13_content.txt`）；刷新后 3 格属性/计算样式 `center`/`middle`、`(2,0)` `right`/`bottom` 保持，未设置格无属性且 `vertical-align: top`；刷新后重选第 1 行打开菜单「居中对齐」「垂直居中」高亮。**T4 遗留的 F-12 垂直对齐 UI 与六项单步撤销至此通过，结合 T4 已验证的 P0 数据链路，AC-03 整体判 PASS。**

证据：`reports/AC-12_AC-13_report.json`、`db/AC-13_content.txt`、`screenshots/AC-13_align_menu.png`、`AC-13_after_reload.png`、`AC-13_after_reload_highlight.png`。

### AC-14（F-13）表格左上角块菜单 —— **PASS**

对象：新建 3×3 表 `QA-T5-AC14-block-menu`（id 42），编辑角色 `qa-editor` 与只读角色 `qa-reader` 分别打开。

- 光标在格内空选区：左上角 `.table-block-menu-trigger` 可见（`title/aria-label="表格菜单"`），与 `.block-drag-handle` 矩形不重叠（交集 0）。
- 悬停：移入后 280ms 未打开，约 **658ms** 打开；菜单项依次 `标题行/标题列/均分列宽/复制/剪切/删除`（`role=menu`、`aria-label=表格菜单`，前两项 `menuitemcheckbox`、`aria-pressed/aria-checked=false`，底部提示「拖动左侧手柄可移动表格」）。
- 单击打开：自动聚焦首项「标题行」；ArrowDown 移到「标题列」；Tab 移动焦点；Esc 关闭并把焦点还给 `.ProseMirror`；点击空白（`(1180,520)`）关闭。
- 单元格内选中文字：触发按钮仍存在，点击可打开菜单（含上述 6 项）。
- 光标移到表格外段落：触发按钮不渲染、无菜单；在原触发位置悬停 900ms 不弹出。
- 菜单「复制」：写入剪贴板（含 `M0C0`）并关闭菜单（更多整表复制/剪切/删除组合行为见 AC-28/AC-25）。
- 只读 `qa-reader`：触发按钮 0、菜单 0、工具栏 0；`.ProseMirror` `contenteditable=false`；点击/拖拽后无触发按钮、无 `.selectedCell`、无工具栏、无写请求（`logs` 中 session 无写请求）。

证据：`reports/AC-14_AC-15_report.json`、`screenshots/AC-14_hover_menu_open.png`、`AC-14_after_copy.png`、`AC-14_readonly.png`。

### AC-15（F-13、F-14）标题行/标题列开关、既有表头与吸顶 —— **FAIL**

对象：新建 3×3 表 `QA-T5-AC15-base`（id 43）、含序号列 3×4 表 `QA-T5-AC15-serial`（id 44）、高页 12 段+17×3 表 `QA-T5-AC15-tall`（id 45）。

**通过的部分：**
- **标题行**：开 → 首行 3 格 `th`、`tr[data-sticky-row="true"]`、首行格计算 `position: sticky`、字重 600、灰底非透明；菜单开关 `aria-checked/aria-pressed=true`；一次 `⌘Z` 同时还原 `td` 与无吸顶；再开关：关 → `th` 与 `data-sticky-row` 同时移除、菜单 false，一次 `⌘Z` 回到开启态。
- **标题列（无序号列）**：开 → 首列 3 格 `th`，无 `data-sticky-row`/`data-sticky-column`，计算 `position` 非 sticky、灰底加粗；菜单高亮；一次 `⌘Z` 还原；再开关后一次 `⌘Z` 回到开启态。
- **标题列（含序号列）**：`table[data-serial=true]` 跳过序号列——第 0 列序号格保持 `td`（`.table-serial-cell`），第 1 列 3 格全 `th`，第 2/3 列 `td`；无任何 sticky 属性、非 sticky 定位、灰底加粗；撤销还原；标题行开时首行全 `th`（含序号格）+ 吸顶，撤销还原。
- **既有独立入口**：更多菜单「表头行」仅切首行 `th` 不加吸顶（撤销 1 步）；「表头列」仅切首列 `th`（有序号列时跳过序号列，已验证）不加吸顶；「行吸顶」仅设 `row1 data-sticky-row=true`（计算 sticky）不加 `th`；「列吸顶」仅设 `col2` 各格 `data-sticky-column=true`；两者同时可共存；「取消吸顶」一次清除两者、撤销 1 步恢复；各入口 `aria-pressed` 正确。
- **持久化**：标题行开后落库内容含 `<th` 与 `data-sticky-row="true"`（`db/AC-15_content.txt`），刷新后首行 `th`、`data-sticky-row=true`、计算 sticky 保持。
- **表内滚动（`.tableWrapper` 滚动）**：17 行高表内滚动 160px 时，首行单元格 `cell0.top=707.67` 与 `.tableWrapper.top=707.67` 对齐（固定可见）；标题行关闭后同条件单元格随内容上移（`cell0.top < wTop-100`）且非 sticky。

**未通过的部分（BUG-AC15-01）：**
- 同一高页 `QA-T5-AC15-tall`：开标题行后**滚动整个页面**（`.page-scroll.scrollTop=772`，`.tableWrapper` 顶边到 `-64.33`，视口顶部 `sTop=56`）时，首行单元格 `cell0.top=-63.83`（连同 `.tableWrapper` 滚出视口，固定在 wrapper 顶边而上移出屏），**未固定在视口顶部可见**；`tr` 上 `--table-sticky-top` 为空、`getComputedStyle(cell).top="0px"`（`reports/AC-14_AC-15_report.json` 中 `AC15_tall_page_scroll_sticky_row_pinned`、`AC15_tall_page_scroll_sticky_offset_var_set` 失败）。旧夹具 `FIX-LONG-A`（`tr[data-sticky-row=true]`）同样复现（`logs/sticky-probe5.stdout`）；旧式 `table[data-sticky-header=both]` 的 `FIX-LEGACY` 在页面滚动时可将首行固定在视口顶部（`cell0.top=55.64 ≈ sTop=56`，`table` 上 `--table-sticky-top=120px`），证明是 `tr[data-sticky-row]` 分支失效而非浏览器不支持 sticky。

证据：`reports/AC-14_AC-15_report.json`、`screenshots/AC-15_title_row_on.png`、`AC-15_title_col_on.png`、`AC-15_serial_title_col_on.png`、`AC-15_reload_title_row.png`、`AC-15_tall_wrapper_scrolled.png`、`AC-15_tall_page_scrolled.png`、`logs/sticky-probe3.stdout`～`sticky-probe5.stdout`、`logs/sticky-tr-replaced-probe.log`、`db/AC-15_content.txt`。

### AC-16（F-15）均分列宽 —— **PASS（29/29）**

对象（按 Tiptap 逐单元格 `colwidth` 存储约定新建，见 OBS-06）：`QA-T5-AC16-5col`（id 55，3×5，[150,100,100,100,100]）、`QA-T5-AC16-1col`（id 56，2×1，[150]）、`QA-T5-AC16-serial5`（id 57，3×6 DOM 列 = 序号 + 5 数据列，[48,150,125,100,75,50]，数据列总宽 500）、`QA-T5-AC16-serial-uneven`（id 58，[48,150,100,100,100,100]，数据列总宽 550）。

- 5 列：初始渲染列宽 `[150,100,100,100,100]`、总宽 550、`colwidth` 逐格 `150/100/...`；块菜单「均分列宽」可用；点击后渲染列宽与 `colgroup` 全部 `110`、总宽 550、所有单元格 `colwidth="110"`；一次 `⌘Z` 恢复 `[150,100,100,100,100]` 与逐格 `colwidth`；重做后落库内容所有 `colwidth` 均为 110（`db/AC-16_content.txt`），刷新后保持 110。
- 1 列：初始 `[150]`；块菜单「均分列宽」按钮 `disabled=true`；强制派发 click 与点击更多菜单「均分列宽」后列宽与 `colwidth` 均不变。
- 序号列 5 数据列（数据总宽 500）：初始 `[48,150,125,100,75,50]`；均分后 `[48,100,100,100,100,100]`、总宽保持 548，序号列 `colwidth="48"`、5 数据列 `colwidth="100"`；一次 `⌘Z` 恢复初始。
- 序号列不均数据（数据总宽 550，PRD A-7 口径）：均分后 `[48,110,110,110,110,110]`、总宽保持 598，序号列 48 不变。
- 补充：独立探针 `logs`（`t5_probe_colwidth.py` 输出见 2 轮）确认 5 列 150/100/100/100/100 → 110×5 → 撤销 150/100/100/100/100。

证据：`reports/AC-16_report.json`、`db/AC-16_content.txt`、`screenshots/AC-16_5col_equalized.png`、`AC-16_5col_after_reload.png`、`AC-16_1col_block_menu_disabled.png`、`AC-16_serial_equalized.png`、`AC-16_serial_uneven_equalized.png`。

### AC-17（F-16）行列选择与单元格区域选择 —— **PASS**

对象：新建 5×5 表 `QA-T5-AC17-selection`（id 46）。

- 悬停列条 col1：rail 高亮带 100×10 与该列 x/宽一致，列带 `table-insert-track-band--column` 覆盖整列（宽 100 × 表高 240）；移开鼠标后高亮/带清除。
- 悬停行条 row2：rail 高亮带 10×48 与行位置/行高一致，行带 `--row` 覆盖整行（表宽 × 48）。
- 单击列条 col1：选中整列 5 格（`(0..4,1)`），工具栏出现「删除列」、不出现「删除行」。
- 单击行条 row2：选中整行 5 格（`(2,0..4)`），工具栏出现「删除行」、不出现「删除列」。
- 沿列条从 col0 拖到 col2：真实 pointerdown/move/up，选中 3 整列 15 格（rows 0–4 × cols 0–2），工具栏「删除列」。
- 单元格拖选 `(1,1)→(2,2)`：矩形 4 格。
- 先点 `(2,1)` 再 Shift+点击 `(4,2)`：得到 rows 2–4 × cols 1–2 共 6 格矩形。
- 先点 `(0,4)` 再 ⌘+点击 `(2,2)`：无多格选区（选中格 ≤1），光标落在被点格 `(2,2)`。
- 统一遮罩：2×2 选中格均带 `.selectedCell`，`::after` 内容为空字符串、背景统一 `rgba(51, 112, 255, 0.12)`；未选中格 `::after` `content:none`；编辑根加 `ProseMirror-hideselection`。

证据：`reports/AC-17_AC-18_report.json`、`screenshots/AC-17_hover_col_rail.png`、`AC-17_hover_row_rail.png`、`AC-17_click_col_rail.png`、`AC-17_click_row_rail.png`、`AC-17_col_rail_drag_cols.png`、`AC-17_drag_rect.png`、`AC-17_shift_click.png`、`AC-17_cmd_click.png`、`AC-17_unified_mask.png`。

### AC-18（F-16）删除行/列直到删表与只读隐藏 —— **PASS**

对象：新建 5×5 表 `QA-T5-AC18-delete-rowcol`（id 49）、`QA-T5-AC18-rows-to-last`（id 52）、`QA-T5-AC18-cols-to-last`（id 54）与只读视觉页 `QA-T5-AC18-ro-visual`。

- 行条选中 row1 → 工具栏「删除行」：5→4 行、列数仍 5，其余 4 行文本与顺序不变；选区清除、光标回到表内；一次 `⌘Z` 恢复 5 行与原内容。
- 列条选中 col2 → 工具栏「删除列」：5→4 列、行数仍 5，其余列文本不变；选区清除；一次 `⌘Z` 恢复 5 列与原内容。
- **删到最后一行**（每步间隔 900ms 模拟人工节奏）：行数依次 4/3/2/1，最后剩余行内容为原第 5 行；再删最后一行 → 表格节点移除（`tables=0`）；一次 `⌘Z` 恢复 1 行表，继续撤销依次恢复 2/3/4/5 行（历史按步分组）。
- **删到最后一列**：列数依次 4/3/2/1，剩余列内容为原第 5 列；再删 → 表格移除；一次 `⌘Z` 恢复 1 列表，继续撤销依次恢复 2/3/4/5 列。
- **只读（qa-reader）**：初始无 `.table-insert-shadow-clip`/行条/列条/插入点/拖拽手柄/块菜单触发/工具栏/气泡/删除按钮；`contenteditable=false`；悬停/点击左缘行条区与上缘列条区、拖选单元格后：工具栏 0、可见选择条 0、可见遮罩（`::after` 非 none 且非透明）0、删除按钮 0、无写请求（`reports/AC-18_readonly_visual_report.json` 5/5 通过）。注：只读拖选时会由 Tiptap 表格插件生成被 CSS 隐藏的 `.selectedCell` 类并置 `ProseMirror-hideselection`，见 OBS-03。

证据：`reports/AC-17_AC-18_report.json`、`reports/AC-18_readonly_visual_report.json`、`screenshots/AC-18_after_delete_row.png`、`AC-18_after_delete_col.png`、`AC-18_table_removed_after_last_row.png`、`AC-18_table_removed_after_last_col.png`、`AC-18_readonly_visual.png`。

### AC-25（F-21、F-13）保留知序既有能力回归 —— **FAIL（仅行吸顶页面滚动补偿；其余项通过）**

对象：新建页面 `QA-T5-AC25-serial`（id 70）、`QA-T5-AC25-sticky-wide`（id 71，15×6、列宽 260，宽 1560/高 720）、`QA-T5-AC25-drag`（id 72，`PARA-BEFORE` + 3×3 表 + `PARA-AFTER`）、`QA-T5-AC25-insert`（id 73，5×5）、`QA-T5-AC25-rowheight`（id 74，5×5）。

- **序号列**：开序号 → `table[data-serial="true"]`、真实插入最左空列（5→6 DOM 列）、首列 `.table-serial-cell` 存储文本为空、原数据右移；开表头行后首行序号格为 `th.table-serial-cell`、行加 `table-serial-head-row`、`::before` 内容 `"序号"`、数据行 `::before` 内容 `counter(table-serial)`，`tr` 计数器增量为 `table-serial 1`（表头行不计数）；删除一行后 4 行、序号格 4 个且剩余文本顺序正确；落库内容含 `data-serial="true"` 且首列每个 `<td/th>` 文本为空（`db/AC-25_serial_content.txt`）；只读 `qa-reader` 打开同页序号结构与 `序号`/`counter(table-serial)` 渲染一致。
- **行/列吸顶**：行吸顶设 `row1 data-sticky-row=true`（计算 sticky），列吸顶设 `col2` 各格 `data-sticky-column=true`；**表容器内滚动**（`.tableWrapper.scrollTop=91`）row1 单元格顶边与容器顶边对齐（498.42 / 498.42）；**横向滚动**（`scrollLeft=620`）col2 单元格左边与容器左边对齐（450.56 / 450.56）；移动吸顶到 row3/col4 后原行/列属性移除（每表最多 1 行 + 1 列）；「取消吸顶」一次清除两者、一次 `⌘Z` 恢复。**但页面滚动补偿对 `tr[data-sticky-row]` 不生效 = BUG-AC15-01（见 AC-15 与 §4），F-21 明确要求「页面滚动补偿」，故本项未满足。**
- **整表拖拽移动**：悬停/点单元格出现「拖动表格」手柄；拖到 `PARA-AFTER` 下方：拖动中出现落位线 `.block-drag-drop-line`、抬升预览 `.table-drag-lift`、`block-drag-active`；松手后顶层顺序 `P:PARA-BEFORE | P:PARA-AFTER | TABLE | P:END-MARK`；一次 `⌘Z` 恢复原顺序；再次拖动中按 Esc：落位线消失、顺序不变。
- **边缘插入点**：悬停表格出现行/列插入点按钮（含「在下方/上方插入行」「在右侧/左侧插入列」）；点击行插入点 5→6 行、撤销恢复 5 行；点击列插入点 5→6 列、撤销恢复 5 列。
- **行高拖拽**（聚焦编辑器后；见 OBS-04）：拖 row1 底边 +40px 写入 `tr[height]="88"`、渲染高 88px；一次 `⌘Z` 恢复无 `height`、48px；再次拖到 88 后上拖 -100px 夹持到最小值 `height="48"`/48px；一次 `⌘Z` 回到 88、再一次 `⌘Z` 回到原始 48/无属性（`reports/AC-25_rowheight_report.json` 7/7）。
- **复制**：见 AC-28（整表与 2×2 选区均写 TSV+HTML、按钮显示「已复制」）。
- **存储 / 只读回归**：上述属性落库并可刷新保持；只读渲染序号/吸顶等不报错（完整只读回归 AC-27 留待 T6 后全量验证）。

证据：`reports/AC-25_AC-28_report.json`、`reports/AC-25_rowheight_report.json`、`db/AC-25_serial_content.txt`、`screenshots/AC-25_serial_header.png`、`AC-25_serial_after_row_delete.png`、`AC-25_sticky_scrolled_wrapper.png`、`AC-25_drag_moving.png`、`AC-25_drag_after_drop.png`、`AC-25_drag_after_esc.png`、`AC-25_insert_dots.png`、`AC-25_rowheight_after_drag.png`、`AC-25_readonly_serial.png`；页面滚动吸顶失败证据同 AC-15（`logs/sticky-probe5.stdout`、`screenshots/AC-15_tall_page_scrolled.png`）。

### AC-28（F-10、F-21）工具栏既有入口全部可达 —— **PASS**

对象：新建 5×5 表 `QA-T5-AC28-entries`（id 67）、`QA-T5-AC28-equalize-more`、`QA-T5-AC28-delete-table`。

- 光标在格内：主栏含 单元格背景色/对齐方式/加粗/斜体/下划线/删除线/行内代码/复制/更多；「更多」含 **添加行、添加列、删除行、删除列、表头行、表头列、序号、行吸顶、列吸顶、取消吸顶、均分列宽、删除表格** 12 项且均有 title。
- 逐项点击与撤销：添加行（上方插行 5→6，撤销恢复）、添加列（右侧插列 5→6，撤销恢复）、删除行（删除光标行，撤销）、删除列（删除光标列，撤销）、表头行（首行 th 不吸顶，撤销）、表头列（首列 th，撤销）、序号（+序号列、首列空文本，撤销恢复 5 列且 `serial` 移除）、行吸顶（仅 row1 sticky，撤销）、列吸顶（仅 col2 sticky）、取消吸顶（清行+列，撤销恢复）、均分列宽（不等宽 150/100/… → 110×5，撤销恢复）、删除表格（表移除、撤销恢复 3×3 表）、复制（整表：按钮「已复制」、剪贴板含 TSV `\t`/`\n` 与 `<table` HTML；2×2 选区：剪贴板含 4 格 TSV 与 `<table` HTML，不含未选格）。
- 文本选区：主栏含「链接」「评论选中内容」「复制」；「更多」含链接/评论及全部既有入口（添加行/列、删除行/列、表头行/列、序号、行吸顶/列吸顶/取消吸顶、均分列宽、删除表格）且可点击；点击「链接」弹出地址输入并写入 `a[href="https://example.com/qa-link"]`，撤销移除；点击「评论」打开评论面板/草稿输入（`.page-comment-rail`/输入框可见）。
- 说明：首轮 `AC28_text_selection_entries_reachable` 失败系脚本误把主栏「复制」当作「更多」菜单项断言；修正脚本后重跑通过（`logs/ac25_28.stdout` 第二次运行 AC-28 overall True）。

证据：`reports/AC-25_AC-28_report.json`（AC-28 全通过）、`screenshots/AC-28_entries_more_menu.png`、`AC-28_serial_on.png`、`AC-28_copy_feedback.png`、`AC-28_text_selection_toolbar.png`、`AC-28_comment_composer.png`。

### AC-29（SG-5）工程构建与单测 —— **PASS（T5 快照部分）**

- `npm run test:board`：rc=0；`ok 18 test file(s) in 10488 ms`，输出含 `ok tableModel tests`、`ok tableInteractions tests` 与既有画板/导出/历史测试（`logs/test-board.log`）。
- `npm run typecheck`：rc=0（`logs/typecheck.log`）。
- `npm run build`：rc=0；`✓ built in 955ms`（`logs/build.log`）。
- 附加：`sh src/test/run-java-tests.sh` rc=0，`ok HtmlSanitizerTest (105 assertions)`（`logs/run-java-tests.log`）；`mvn -q -DskipTests package` rc=0（`logs/mvn-package.log`）。

---

## 4. 缺陷清单

### BUG-AC15-01（严重）标题行 / `tr[data-sticky-row]` 行吸顶在页面滚动时不固定（页面滚动补偿未生效）

- **编号**：BUG-AC15-01　**严重程度**：严重（P1 核心交互；影响 AC-15、AC-25/F-21；非阻断数据面但标题行/吸顶核心预期未满足）
- **类型**：缺陷（继承缺陷：T4→T5 该逻辑未改动，旧夹具 `FIX-LONG-A` 同样复现；但 T5 新增的「标题行」开关依赖此行为，且 AC-15/F-21 明确要求滚动固定可见）
- **关联 AC / F**：AC-15、AC-25；F-13/F-14/F-21、PRD §3.2 F-14「标题行 = 首行表头行且首行吸顶」、§6.2 AC-15「滚动时首行固定可见」、F-21「行吸顶…页面滚动补偿」
- **前置**：QA 栈（18777/15177，库 `zhixu_table_qa_t5`）、编辑角色 `qa-editor`、快照 `snap_t5`（源码 md5 `f20c4ed28c908bcff7db6f260c359238`）、Chrome 159 无头 1440×900；页面 `QA-T5-AC15-tall`（id 45，publicId `sOfRJLW6Jhr9kXHvvEEibg`：12 个前置段落 + 17×3 表 + 尾段）
- **复现步骤**：
  1. 打开页面 `QA-T5-AC15-tall`，点击首格，点击左上角 `.table-block-menu-trigger`，点击「标题行」（或对任意行使用「更多 → 行吸顶」，得到 `tr[data-sticky-row="true"]`）。此时首行 3 格为 `th`、`tr[data-sticky-row="true"]`、计算 `position: sticky`。
  2. 先验证表内滚动：设置 `.tableWrapper.scrollTop=160` → 首行单元格固定在 `.tableWrapper` 顶边（`cell0.top=707.67 = wTop`），正常。
  3. 将 `.tableWrapper.scrollTop=0`，再滚动页面 `.page-scroll.scrollTop=772`（使 `.tableWrapper` 顶边到 `-64.33px`，`.page-scroll` 顶边 `sTop=56`）。
- **实际结果**：首行单元格 `getBoundingClientRect().top=-63.83px`（随表格滚出视口上方，不可见），停在 wrapper 顶边而非视口顶部；`tr` 上 `--table-sticky-top` 为空、`getComputedStyle(cell).top="0px"`；首行不再固定可见。同一现象在 `FIX-LONG-A`（`tr[data-sticky-row]`）复现（`logs/sticky-probe5.stdout`）；而旧 `table[data-sticky-header="both"]` 的 `FIX-LEGACY` 页面滚动时首行固定在视口顶部（`cell0.top=55.64`、`table --table-sticky-top=120px`）。
- **根因证据**：`web/src/editor/BlockEditor.vue:4895-4927` 的 `updateTableStickyOffsets()` 对 `tr[data-sticky-row="true"]` 将 `--table-sticky-top` 写到 `<tr>` 的内联 `style`；但 ProseMirror/表格视图会在该 style 变化后重建 `<tr>` 节点，使写入丢失。独立探针（`logs/sticky-tr-replaced-probe.log`）：对首行 `tr` 设置 `--table-sticky-top:120px` 后 500ms，原节点 `sameNode=false`、新节点 `style=null`、变量为空；对单元格设置同样被清空。`FIX-LEGACY` 分支把变量写到 `<table>` 上则保留（`tableVar=120px`），故 legacy 吸顶正常。源码对比 `snap_t4` 与 `snap_t5`：`updateTableStickyOffsets` 与吸顶 CSS 无差异（T5 未改动），故为继承缺陷，但直接导致 T5 标题行与 F-21 的页面滚动补偿验收不通过。
- **预期结果**：按 PRD AC-15/F-14/F-21，开启标题行或行吸顶后滚动整页时，首行/吸顶行单元格应持续固定在阅读视口顶部可见（如 legacy 路径 `cell0.top ≈ page-scroll.top`），而不是随表格滚出视口。
- **影响范围**：所有使用 `tr[data-sticky-row="true"]` 的行吸顶（标题行开关、更多菜单「行吸顶」）在整页滚动时失效；表内（`.tableWrapper`）滚动仍有效；列吸顶（`data-sticky-column`，横向 wrapper 滚动）经实测正常；`FIX-LONG-A/B` 等旧文档同样受影响。不造成数据损坏/丢失。
- **证据**：`reports/AC-14_AC-15_report.json`（`AC15_tall_page_scroll_sticky_row_pinned`、`AC15_tall_page_scroll_sticky_offset_var_set`）、`screenshots/AC-15_tall_page_scrolled.png`、`screenshots/AC-15_tall_wrapper_scrolled.png`、`logs/sticky-probe5.stdout`、`logs/sticky-tr-replaced-probe.log`、`logs/sticky-probe3.stdout`、`logs/mvn` 构建指纹（§1）。
- **修复要求与需重新验证范围**：使 `tr[data-sticky-row]` 的页面滚动补偿实际生效（例如将偏移量写到不会被 ProseMirror 表格视图重建清除的节点/方式，或在渲染层通过节点属性同步），不能仅靠会被清空的 `tr` 内联 style。修复后至少复验：AC-15（3×3 与含序号、高页页面滚动首行固定；表内滚动不回归）、AC-25（行吸顶/列吸顶/最多 1 行 1 列/取消吸顶、页面滚动补偿、legacy `data-sticky-header` 兼容）、AC-27 只读态吸顶渲染；并复跑 `npm run test:board`、`typecheck`、`build`。

**其他：未发现其他阻断或严重缺陷；观察项见 §5。**

---

## 5. 观察 / 已知限制 / 测试说明（不单独判 FAIL）

| 编号 | 类型 | 说明 | 严重度 / 处置 |
| --- | --- | --- | --- |
| OBS-01 | 观察 | 文档首节点为表格时，页面加载完成、尚未聚焦/点击（`document.activeElement` 为空、无 DOM 选区）时 `.table-tools` 已可见（ProseMirror 默认选区位于首格，`ed.isActive('table')` 为真）；点击表格外段落后隐藏。不违反 AC-10 四状态/AC-14「表格外不出现」，但与「光标在格内」的初始语义略有差异。 | 轻微；可留待后续收口 |
| OBS-02 | 观察 | 背景色/对齐操作后 `⌘⇧Z` 重做可恢复属性（AC-12 通过），但重做后 CellSelection 丢失（选中格 0），工具栏退回光标/文本态；撤销（`⌘Z`）通常保留选区。PRD AC-12/13 只要求 1 步撤销，未要求重做保留选区。 | 轻微；记录 |
| OBS-03 | 观察 | 只读态（`qa-reader`）跨单元格拖选时，Tiptap 表格插件仍生成隐藏的 `.selectedCell` 类并给编辑根加 `ProseMirror-hideselection`（原生选区文本为空或为被点格文本）；T5 的 CSS `.doc-body[contenteditable='false'] .selectedCell::after { content:none; }` 使遮罩不可见，`visibleMasks=0`、无选择条/工具栏/删除按钮、无写请求。只读跨格拖选的浏览器原生文本高亮被抑制（单格拖选可选中但无可见高亮）；行为来自上游表格插件，非 T5 引入。 | 一般（只读体验）；AC-18 视觉口径 PASS；建议后续在只读模式禁用表格选区拖拽以恢复原生文本选择/复制 |
| OBS-04 | 观察 | 新加载页面未聚焦编辑器时直接拖拽行高边框，`activeElement` 仍为 `BODY`（`startRowResize` `preventDefault`），此时立即按 `⌘Z` 不会撤销（键盘事件未到 ProseMirror）；先点击单元格聚焦后再拖拽，或点击页头「撤销」按钮，均 1 步撤销正常（`reports/AC-25_rowheight_report.json` 7/7）。为既有行高实现行为，非 T5 改动。 | 轻微；记录；AC-25 行高在聚焦编辑流程下 PASS |
| OBS-05 | 观察/设计 | 工具栏锚定在表格上方约 30px 时，会覆盖紧邻表格上方的段落内容；在表格靠近页头时与打开的页头「更多」菜单在几何上重叠，但层级 18 < 页头 20，菜单项点击全部命中（OBS-1 验证通过）。表格外文本选区测试需选表格下方段落，否则点击/拖选可能落在工具栏上——属锚定策略设计结果。 | 可接受；AC-10/OBS-1 通过 |
| OBS-06 | 测试夹具说明 | 现有 `fixtures_table.table_html(..., colwidths=[150,100,100,100,100])`（含 `FIX-FIVECOL`）把完整列宽数组写到**每个**单元格的 `colwidth` 属性；Tiptap 实机按每格自身 `colwidth` 取列宽，结果渲染为 `[150,150,150,150,150]`（表宽 750）而非 `[150,100,100,100,100]`。本次 AC-16 改用逐格 `colwidth="150"/"100"...` 建页（符合 Tiptap 往返存储），初始即 `[150,100,100,100,100]`，均分/撤销/落库全部通过。建议 T7b/后续复验更新 `FIX-FIVECOL` 夹具或 AC-16 造数，避免初始宽度误判。 | 测试资产修正建议；非产品缺陷 |
| OBS-07 | 环境/日志 | QA 后端日志在页面关闭/刷新断开 SSE 时出现 `Broken pipe` / `No converter ... text/event-stream` 的 ERROR（`logs/backend-t5.log` 中 14:33 等），由 `GlobalExceptionHandler` 记录 EventSource 断连产生；不影响接口/保存，属既有日志噪音。 | 环境噪声；不计产品缺陷 |
| OBS-08 | 接口差异 | 未登录 `GET /api/auth/me` 返回 `200 {"user":null}`（testplan 预期 401）；前后端探针仍可用，未影响认证流程。 | 记录；非 T5 范围 |
| OBS-09 | 范围说明 | 块菜单触发按钮仅在选区/光标位于表内时渲染（按 AC-14「光标在表格外不出现」口径）；飞书悬停整表即显示图标的细节差异已由 T5 实现说明登记，本次按 PRD AC-14 口径判定通过。 | 已知取舍；不判缺陷 |
| OBS-10 | 自动化说明 | 浏览器验证全部以真实鼠标/键盘/剪贴板事件（Playwright 无头系统 Chrome、独立 context）执行；剪贴板复制使用真实 `navigator.clipboard.write` + 读取（context 授予权限），未使用合成粘贴；未进行系统中文 IME 候选窗验证（属 AC-24，T6 范围）。 | 记录 |

---

## 6. 仅属 T6（未验项）与后续验收

T5 交接说明明确留给 T6 的 P1 交互核心（二），本次**未判**，待 T6 完成后验收：

- **AC-19（F-17）** 合并/拆分文本规则：合并按行优先拼接段落、拆分文本留锚点格、两格/非矩形/跨序号列守卫、合并拆分各 1 步撤销（T5 主栏合并/拆分按钮与 `canMerge/canSplit` 禁用矩阵已接线，实际命令仍为 Tiptap 默认 `mergeCells/splitCell`）。
- **AC-20 / AC-21 / AC-22（F-18）** 区域复制/粘贴 HTML 铺开/越界扩行扩列/外部样式过滤、纯文本 TSV 只进当前格、Delete/Backspace/区域剪切/整表剪切删除与 1 步撤销（T5 已提供整表复制/剪切/删除入口与「已复制/复制失败」反馈，本次 AC-14/AC-28 已验证）。
- **AC-23（F-19）** 嵌套表格拦截：单元格内 `/` 与 `+` 菜单隐藏表格项、粘贴 HTML 表格铺开、命令拒绝、顶层多表。
- **AC-24（F-20）** 键盘：Tab/Shift+Tab、末格 Tab 新增行、Enter 同格新段、方向键跨格、Esc 清除格选区回锚点格、⌘A 两次、⌘Z/⌘⇧Z、中文 IME；本次仅验证菜单/浮层 Esc 与面板键盘（AC-11/AC-14）。
- **AC-26** 双账号协作与 OT：本次仅通过单端 collab 步骤/快照验证保存落库与刷新保持（AC-12/13/15/25），未做 A/B 两端实时同步与撤销边界矩阵。
- **AC-27** 只读与阅读模式全量渲染回归：本次仅针对 AC-14/AC-18 验证只读无菜单/无选择条/无遮罩/无删除按钮/无写请求及 AC-25 序号只读渲染；含合并/多属性/历史的完整只读回归待 T6 后统一验收。
- **P2（AC-30～AC-34）**：T5 未实现/未交付，按 PRD §6.3 不纳入本次判定。

---

## 7. 证据索引（`/tmp/janus_ui/qa_table/evidence/t5/`）

- `env/`：`source-md5-start.txt`、`source-md5-end.txt`（`f20c4ed28c908bcff7db6f260c359238`）、`md5-start.txt`、`md5-end.txt`、`jar-before-rebuild.txt`、`jar-sha256.txt`、`jar-sha256-end.txt`、`jar-classes.txt`、`backend-proc.txt`、`processes.txt`、`probe.txt`、`ports-at-verify.txt`、`ports-after-stop.txt`、`qa-dbs.txt`、`stop.txt`。
- `reports/`：`AC-10_AC-11_report.json`、`AC-10_OBS1_header_more.json`、`AC-10_OBS1_verdict.json`、`AC-11_buttons_1440.json`、`AC-11_1280_geometry.json`、`AC-12_AC-13_report.json`、`AC-14_AC-15_report.json`、`AC-16_report.json`、`AC-17_AC-18_report.json`、`AC-18_readonly_visual_report.json`、`AC-25_AC-28_report.json`、`AC-25_rowheight_report.json`。
- `screenshots/`：75 张（AC-10～AC-18、AC-25、AC-28 各状态；关键图见逐条 AC 与缺陷项）。
- `db/`：`AC-12_content.txt`、`AC-13_content.txt`、`AC-15_content.txt`、`AC-16_content.txt`、`AC-25_serial_content.txt`。
- `logs/`：`mvn-package.log`、`test-board.log`、`typecheck.log`、`build.log`、`run-java-tests.log`、`seed-fixtures.out`、`whitelist-probe.txt`、`ac12_13.stdout`、`ac14_15.stdout`、`ac16.stdout`、`ac17_18.stdout`、`ac18_ro_visual.stdout`、`ac25_28.stdout`、`ac25_rh_rerun.stdout`、`sticky-probe3.stdout`～`sticky-probe5.stdout`、`sticky-tr-replaced-probe.log`、`ac12-diag.log` 等。
- `fixtures/pages.json`：空间/16 个夹具页映射；`AC-01/sanitizer-probe.json`：运行中后端白名单 13/13。
- 脚本（不进仓库）：`/tmp/janus_ui/qa_table/cases/t5_common.py`、`t5_ac10_11.py`、`t5_ac12_13.py`、`t5_ac14_15.py`、`t5_ac16.py`、`t5_ac17_18.py`、`t5_ac18_readonly_visual.py`、`t5_ac25_28.py`、`t5_ac25_rowheight_rerun.py` 及探针 `t5_probe_*.py`。
