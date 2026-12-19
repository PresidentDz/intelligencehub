# 正文表格对标飞书 & 嵌入画板拖动 最终独立验证报告（V6）

> 验证对象：最终冻结快照 `/tmp/janus_ui/qa_table/snap_final`（源码 md5 汇总 `5c7dcc77d790dce5f2f8b5ebba409d20`）
> 验证人：雷军（质量 / 独立验证，只读验证，**未修改产品代码、未提交**）　日期：2026-12-19
> 依据：`docs/PRD/editor-table-feishu-parity.md`、`docs/reviews/editor-table-feishu-parity-testplan.md`、实现说明 `docs/reviews/editor-table-parity-impl-p0.md` / `...-p1a.md` / `...-p1b.md` / `docs/reviews/board-embed-drag-impl.md`、V5 报告 `docs/reviews/editor-table-parity-verify-p1a.md`
> 证据根目录：`/tmp/janus_ui/qa_table/evidence/final/`（下文证据路径均相对此目录；验证脚本位于 `/tmp/janus_ui/qa_table/cases/final_*.py`，不进仓库）

---

## 0. 结论摘要

**总体结论：本轮范围（T6 P1b、T5 吸顶修复 BUG-AC15-01、T7 嵌入画板预览拖动）全部验收项通过，未发现本轮引入的阻断/严重缺陷；可以进入产品验收。**

| 验收项 | 结论 | 检查结果 | 关键证据 |
| --- | --- | --- | --- |
| AC-19 合并/拆分 | **PASS** | 16/16 | `reports/A1_t6_merge_paste_report.json`、`AC-19/merge_steps.json`、`db/AC-19_content_merged.txt`、`AC-19/*.png` |
| AC-20 复制粘贴铺开 | **PASS** | 16/16（全部真实 `Meta+V` + 真实 Clipboard API） | `AC-20/paste_steps.json`、`AC-20/clipboard_copy.json`、`db/AC-20_content.txt`、`AC-20/*.png` |
| AC-21 纯文本 TSV 入当前格 | **PASS** | 3/3（真实 `Meta+V`） | `AC-21/tsv_steps.json`、`AC-21/*.png` |
| AC-22 Delete/Backspace/剪切/整表删除 | **PASS** | 20/20（真实 `Meta+X`、真实剪贴板） | `AC-22/clear_cut_steps.json`、`db/AC-22_content_after_delete.txt`、`AC-22/*.png` |
| AC-23 禁止嵌套表格 | **PASS** | 10/10 | `AC-23/nested_check.json`、`db/AC-23_content.txt`、`AC-23/*.png` |
| AC-24 键盘/IME/撤销重做 | **PASS**（IME 候选窗未人工验证，见 §7） | 25/25 | `AC-24/key_steps.json`、`AC-24/ime_record.json`、`AC-24/*.png` |
| AC-26 双账号协作 | **PASS** | 13/13 | `AC-26/a_steps.json`、`AC-26/b_steps.json`、`db/AC-26_content.txt`、`AC-26/*.png` |
| AC-27 只读完整回归 | **PASS**（只读账号全项通过；阅读模式切换存在**既有** BUG-PRE-01，见 §5） | 功能项 9/9；1 项 strict「阅读模式切换无 pageerror」因既有缺陷未满足 | `AC-27/readonly_tables.json`、`AC-27/*.png`、`board/readmode_errors.json` |
| AC-29 工程构建与单测 | **PASS** | 全部命令 rc=0 | `logs/test-board.log`、`logs/typecheck.log`、`logs/build.log`、`logs/mvn-test-verbose.log`、`logs/run-java-tests.log` |
| **BUG-AC15-01 修复复验**（V5 重点 FAIL） | **PASS** | 62/63 + 1 项脚本口径更正后 2/2（详见 §4） | `reports/B_sticky_ac15_ac25_report.json`、`reports/B_recheck_serial_titlecol.json`、`AC-15/*.png`、`logs/B_sticky.stdout` |
| AC-15 / AC-25 关键路径回归 | **PASS** | 标题行/列、行/列吸顶、legacy、只读、序号、拖拽、插入点、行高全部通过 | 同上 |
| **T7 嵌入画板预览拖动（C）** | **PASS** | 34/34 | `reports/C_board_report.json`、`board/*.png`、`logs/C_board.stdout` |

**阻断问题：无（本轮范围内）。** 需单独跟踪的既有问题：**BUG-PRE-01**（编辑→阅读模式切换触发 Vue patch `insertBefore` 空指针，随后响应式更新报 `emitsOptions`；在引入表格改造前的 `snap_t4` 快照、以及无表格纯文本页上同样复现，非本轮 T5/T6/T7 引入；严重度一般，见 §5）。

---

## 1. 冻结快照与独立 QA 栈

### 1.1 冻结快照指纹

| 项 | 值 / 证据 |
| --- | --- |
| 快照目录 | `/tmp/janus_ui/qa_table/snap_final`（验证全程以该快照为准；`web/node_modules` 软链到工作区只读使用） |
| 源码 md5 汇总 | **`5c7dcc77d790dce5f2f8b5ebba409d20`**（`find src web/src -type f -exec md5 -q {} \; \| sort \| md5`，**214** 个文件；开始 `env/source-md5-start.txt` 与结束 `env/source-md5-end.txt` 一致，与任务给定指纹一致） |
| 逐文件指纹 | `env/md5-start.txt`、`env/md5-end.txt`（源码 md5 全部一致，快照源码未被修改） |
| 构建前 jar | sha256 `2c42e47f351c76a29336dc889ee2328a0a3fc9c1d09b54f2beb1e390366d881b`（`env/jar-before-rebuild.txt`） |
| 快照内重建 jar | `WT=/tmp/janus_ui/qa_table/snap_final bash qa_env.sh build final` rc=0；`target/knowledge-base-2.0.0.jar` sha256 **`c933ff5b26bedc7e928e4931def4c705cc220ff440c6d90e1ad89f11b40ed619`**（`env/jar-sha256.txt`、`env/jar-sha256-end.txt`、`logs/mvn-package-final.log`） |
| jar 内 class 指纹 | `HtmlSanitizer.class` `c5c8124129b6a326ac9f1eb2cd0a06a3c7e4a9a6be162143a13896aa27951e61`；`PageService.class` `cda3baf0d0ce15b4986ff0e81049b71f658ca041759d4abe698e629d4b13777e`；`PageController.class` `558190daee046c6b487a58311a82199e52759bd7488cd6de1947609c317a2506`（`env/jar-classes.txt`） |
| 说明（如实记录） | 首次执行 `qa_env.sh build final` 时漏传 `WT`，在 worktree 重新生成了 `target/knowledge-base-2.0.0.jar`（sha256 与快照原 jar 相同 `2c42e47f...`，`target/` 为构建产物且未被 git 跟踪，未改动任何源码）；发现后立即以 `WT=snap_final` 在快照内重建，后续构建/启动均在快照目录执行（`env/build.out`、`env/build-snap.out`） |

### 1.2 独立 QA 栈

| 项 | 值 / 证据 |
| --- | --- |
| QA 数据库 | **`zhixu_table_qa_final`** @ `127.0.0.1:3307`（`root/root`）；仅创建/读写该库，未读写 `zhixu_kb` 或其他库（`env/qa-dbs.txt`） |
| QA 后端 | `http://127.0.0.1:18777`，PID 11852，启动 `Sat Dec 19 15:22:20 2026`，JVM 指向 `snap_final/target/knowledge-base-2.0.0.jar`，`KB_DB_URL=.../zhixu_table_qa_final`（`env/start-backend.out`） |
| QA 前端 | `http://127.0.0.1:15177`（Vite dev，`KB_API_TARGET=http://127.0.0.1:18777`），`/` 200、代理 `/api/auth/me` 200（`env/probe.txt`） |
| 白名单探针 | `RUN=final bash qa_env.sh whitelist-probe final` rc=0：`AC-01/sanitizer-probe.json` **13/13 ok=true**；存储 HTML 保留 `data-bg-color="#fde2e2" data-text-align="center" data-valign="middle"`，无 `style=`（`logs/whitelist-probe.txt`） |
| 种子夹具 | `seed_table_data.py --run final --db zhixu_table_qa_final` rc=0：空间 `表格QA-final`（id 2）+ 16 个夹具页；`whitelist_check` 全 true、`has_style_attr=false`（`logs/seed-fixtures.out`、`fixtures/pages.json`） |
| 账号 | `admin/admin123`、`qa-editor/QaEditor123!`、`qa-editor2/QaEditor2!`、`qa-reader/QaReader123!`（QA 库 SQL 种子） |
| 浏览器 | Python Playwright 无头系统 Chrome（Chrome 159.0.8154.113），每个会话独立临时 profile/context；未连接用户 Chrome、未操作标签页 0/1、未使用 9333 中继、未访问 5173/8765 |
| 视口 | 默认 1440×900（AC-26 B 端 1280×800）；`deviceScaleFactor=1` |
| 隔离与清理 | 验证结束 `qa_env.sh stop` 已停止 QA 后端/前端，18777/15177 释放；用户 5173 保持 PID 49744 不变。观察：用户 8765 的 PID 在验证窗口内由 49731 变为 42228（非本次 QA 操作；QA 仅停止自身 pid 文件 11852/12565）。工作区产品源码未被修改，`git status` 与开始一致（仅新增本报告） |

---

## 2. 执行命令与输出摘要

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 快照重建 | `WT=/tmp/janus_ui/qa_table/snap_final bash qa_env.sh build final` | rc=0；jar sha256 `c933ff5b...` |
| 独立栈启动 | `reset-db final` / `start-backend final` / `seed-users final` / `RUN=final whitelist-probe final` / `start-frontend final` / `probe final` | 库 `zhixu_table_qa_final`；18777/15177 就绪；白名单探针 13/13 `ok=true` |
| 夹具造数 | `python3 seed_table_data.py --be http://127.0.0.1:18777 --db zhixu_table_qa_final --run final` | rc=0；16 夹具页 |
| 前端单测 | `cd snap_final/web && npm run test:board` | rc=0；`ok 21 test file(s) in 11092 ms`，含 `tableModel`、`tableInteractions`、`tableCommands`、`tableClipboard`、`tableKeyboard` 与既有画板/导出/历史测试（`logs/test-board.log`） |
| 类型检查 | `cd snap_final/web && npm run typecheck` | rc=0（`logs/typecheck.log`） |
| 前端构建 | `cd snap_final/web && npm run build` | rc=0；`✓ built in 1.11s`（仅既有 chunk 体积提示，`logs/build.log`） |
| Java 单测（mvn） | `cd snap_final && mvn test` | rc=0；`Tests run: 5, Failures: 0, Errors: 0, Skipped: 0 -- in com.zhixu.kb.common.HtmlSanitizerTest`（`logs/mvn-test-verbose.log`） |
| Java 单测（仓库脚本） | `cd snap_final && sh src/test/run-java-tests.sh` | rc=0；`ok HtmlSanitizerTest (105 assertions)`（`logs/run-java-tests.log`） |
| B 吸顶/AC-15/AC-25 | `python3 -u cases/final_sticky.py`；`python3 -u cases/final_recheck_serial_titlecol.py` | 62/63 + 重核 2/2（唯一 FAIL 为脚本断言未考虑同页先开启「表头行」使序号格首行合法为 `th`；修正口径后重核通过） |
| A-1 AC-19~22 | `python3 -u cases/final_t6_merge_paste.py` | **55/55**，rc=0（`logs/A1_merge_paste.stdout`） |
| A-2 AC-23~24 | `python3 -u cases/final_t6_guard_keys.py` | **35/35**，rc=0（`logs/A2_guard_keys.stdout`） |
| A-3 AC-26~27 | `python3 -u cases/final_collab_readonly.py` | 21/22；唯一 FAIL 为阅读模式切换的既有 pageerror（BUG-PRE-01，另见 §5/§6） |
| C T7 嵌入画板 | `python3 -u cases/final_board.py` | **34/34**，rc=0（`logs/C_board.stdout`） |
| 诊断探针 | `cases/final_probe_readmode_err.py`、`final_probe_readmode_plain.py`、`final_probe_readmode_rich.py`、`final_probe_t4_readmode.py`、`final_probe_readmode_board.py` | 用于 BUG-PRE-01 根因与既有性确认（输出见 `logs/` 与报告内） |

说明：所有粘贴/复制/剪切以真实 `navigator.clipboard`（context 授予 `clipboard-read`/`clipboard-write`）+ Playwright 真实键盘 `Meta+V` / `Meta+X` 执行，**未使用合成粘贴事件**（`AC-20/paste_steps.json`、`AC-21/tsv_steps.json` 中 `paste_methods` 均为 `real Meta+V (system clipboard, playwright keyboard)`）。浏览器 console 的 `404` 静态资源错误按 V5 同口径过滤（favicon 404，见 OBS-01）。

---

## 3. A 部分：T6（P1b）逐项 AC 验证结果

### AC-19 合并/拆分规则（F-17）—— **PASS（16/16）**

对象：`QA-FINAL-AC19-merge`（id 40，3×3 表：`(0,0)=A`、`(0,1)=["B","B2"]`、`(1,0)/(1,1)` 空、`(2,*)` 文本）；`QA-FINAL-AC19-serial-guard`（id 41，4×4 DOM 含序号列）。全部真实鼠标拖选/工具栏点击/键盘撤销：

- **基线**：`(0,0)` 段落 `["A"]`，`(0,1)` 段落 `["B","B2"]`。
- **守卫（单格光标）**：caret 在单格时合并按钮不出现（text 模式）；派发点击后文档不变。
- **守卫（单格 CellSelection）**：`Meta+A` 选中单格（1 个 `.selectedCell`），`合并单元格` 按钮存在但 `disabled=true`，强制点击后结构不变。
- **2×2 合并**：拖选 `(0,0)-(1,1)` → 按钮启用 → 点击合并：锚点 `colspan="2" rowspan="2"`（DOM 行 0 有 2 格、行 1 有 1 格）；锚点段落 **`["A","B","B2"]`**（行优先、不丢字、无额外分隔符）；落库 `pages.content` 含 `colspan="2"`/`rowspan="2"` 与 A/B2 文本（`db/AC-19_content_merged.txt`）。
- **守卫（非矩形）**：在已合并 2×2 上从行 1 的 `C1` 拖到行 2 的 `R20`（选区矩形行 1–2 × 列 0–2，切割左上 2×2 合并格）→ 合并按钮 `disabled=true`，强制点击后文档不变。
- **拆分**：选中合并格（点击 + `Meta+A`）→ `拆分单元格` 启用 → 点击：恢复 3×3 网格、无残留 colspan/rowspan；锚点仍为 **`["A","B","B2"]`**；拆出的其余 3 格段落为空（`[""]`）；`C0/C1/R2*` 保留。
- **两次撤销**：`⌘Z` → 回到合并态（锚点 2×2、段落 `["A","B","B2"]`）；再 `⌘Z` → 回到合并前 3×3（`(0,0)=["A"]`、`(0,1)=["B","B2"]`、`(2,2)=R22`）。
- **守卫（跨序号列）**：在 `data-serial=true` 表拖选 `(1,0)-(2,1)`（含序号列）→ 合并按钮 `disabled=true`、强制点击无效果；DOM 归一化结构与 DB 内容均未变化。
- 无 pageerror/console error（过滤 404）。

证据：`reports/A1_t6_merge_paste_report.json`（AC19×16 全 true）、`AC-19/merge_steps.json`、`db/AC-19_content_merged.txt`、`AC-19/AC19_merged.png`、`AC19_split.png`、`AC19_after_two_undos.png`。

### AC-20 复制粘贴铺开与越界扩行扩列（F-18）—— **PASS（16/16）**

全部使用真实工具栏「复制」+ 真实 `Meta+V` 与 `navigator.clipboard.read()`：

- **复制 2×2**（`(0,0)=A1`、`(0,1)=B1` 带 `data-bg-color="#fde2e2"`+`data-text-align="center"`、`(1,0)=A2`、`(1,1)=B2`）：剪贴板 `text/plain == "A1\tB1\nA2\tB2"`，`text/html` 含 `data-zhixu-table="true"`、`data-bg-color="#fde2e2"`、`data-text-align="center"` 与等价内联样式（`AC-20/clipboard_copy.json`）。
- **粘贴到 6×5 表 `(4,3)`**：从 `(4,3)` 起铺开 2×2：`(4,3)=A1`、`(4,4)=B1`（保留 `data-bg-color="#fde2e2"`、`data-text-align="center"`，计算背景 `rgb(253, 226, 226)`、`text-align: center`）、`(5,3)=A2`、`(5,4)=B2`；其余 26 格文本不变；总行列仍 6×5；落库 `pages.content` 含 2 处 `data-bg-color="#fde2e2"` 且 `Q4C3` 已被覆盖（`db/AC-20_content.txt`）；一次 `⌘Z` 完整回滚 4 格文本与属性。
- **列越界**：2×4 表光标 `(1,3)` 粘贴 2×2 → 自动扩为 **3 行 × 5 列**；`(1,3)=A1`、`(1,4)=B1`（保留背景/居中对齐）、`(2,3)=A2`、`(2,4)=B2`，未裁切；一次 `⌘Z` 恢复 2×4 原内容。
- **行越界**：1×2 表光标 `(0,0)` 粘贴 4×2 知序 HTML（含 `data-bg-color="#e1eaff"`）→ 扩为 **4 行 × 2 列**，4 行数据完整、背景保留；一次 `⌘Z` 恢复 1×2。
- **外部 HTML 粘贴**：3×3 表光标 `(1,1)` 粘贴 `EXT_PASTE_HTML`（含 `colspan=2`、`style="background-color: rgb(255,0,0); text-align: right"`、`color: green`）→ 扩为 3 行 × 4 列：行 1 `[E1C0, E1(colspan=2), E2]`、行 2 `[E2C0, E3, E4, E5]`；5 个粘贴格无 `data-bg-color`/`data-text-align`/`style`，计算背景非红、`text-align != right`、文字颜色非绿；`colspan="2"` 合并结构保留；一次 `⌘Z` 恢复 3×3 原内容。

证据：`AC-20/paste_steps.json`、`AC-20/clipboard_copy.json`、`db/AC-20_content.txt`、`AC-20/AC20_pasted_at_4_3.png`、`AC20_col_overflow.png`、`AC20_row_overflow.png`、`AC20_external_paste.png`。

### AC-21 纯文本 TSV 只进当前单元格（F-18）—— **PASS（3/3）**

- 空表 3×3，剪贴板仅写 `text/plain = "P1\tP2\nQ1\tQ2"`（无 HTML），单击 `(1,1)` 后真实 `Meta+V`：
  - 仅当前格产生两段 `["P1 P2", "Q1 Q2"]`（制表符转空格、换行分段，不拆格、无 `\t`）；表格仍 3×3，其余 8 格为空。
  - 一次 `⌘Z` 恢复该格为空。

证据：`AC-21/tsv_steps.json`、`AC-21/AC21_tsv_pasted.png`。

### AC-22 Delete / Backspace / 剪切 / 整表剪切与删除（F-18）—— **PASS（20/20）**

- **Delete**：3×3 表 `(0,0)-(1,1)` 含文本+背景 `#fde2e2`+居中，行 0/1 `height=96/80`。拖选 2×2 按 `Delete`：4 格文本清空；行列仍 3×3；4 格 `data-bg-color`/`data-text-align` 保留；选区仍 4 格 `.selectedCell`；行高回落（`tr` 无 `height`，渲染 48px）；落库内容无 P1/P2 且保留 `data-bg-color="#fde2e2"`、无 `height="96"`（`db/AC-22_content_after_delete.txt`）；一次 `⌘Z` 恢复文本与 `height=96/80`（渲染 96px）。
- **Backspace**：重复 2×2 清空，行为一致；一次 `⌘Z` 恢复文本与行高。
- **⌘X 剪切 2×2**：真实 `Meta+X` → 剪贴板 `text/plain="P1\tP2\nP3\tP4"`、`text/html` 含 `<table` 与 `data-zhixu-table="true"`；4 格清空、结构/背景/对齐/选区保留；一次 `⌘Z` 恢复。
- **合并格 + 表头 Delete**：3×3 表首行 3 个 `th`（H1/H2/H3）+ `(1,0)` 2×2 合并锚点（段落 `["M1","M2"]`）；选中锚点与 T 所在矩形（选区覆盖锚点、T、U）按 `Delete`：`th` 表头 3 格保持；合并锚点仍 `colspan="2" rowspan="2"`；锚点/T/U 文本清空；一次 `⌘Z` 全部恢复。
- **整表剪切（块菜单）**：表格块移除（`tables=0`）；剪贴板含 `text/html` `<table` 与 TSV 含 W0/W8；一次 `⌘Z` 恢复 3×3 表、全部文本与 `W0` 背景 `#fde2e2`。
- **整表删除（块菜单）**：表格块移除；一次 `⌘Z` 恢复整表与背景。

证据：`AC-22/clear_cut_steps.json`、`db/AC-22_content_after_delete.txt`、`AC-22/AC22_after_delete.png`、`AC22_after_cut.png`、`AC22_merged_delete.png`、`AC22_whole_table_cut.png`、`AC22_whole_table_deleted.png`。

### AC-23 禁止嵌套表格（F-19）—— **PASS（10/10）**

- **单元格内 `/`**：输入 `/` 打开 `.slash-menu`（含 正文/画板 等项），标题集合**不含「表格」**；`Esc` 关闭菜单且保留 `/` 文本。
- **单元格内 `+` 块插入菜单**：点击 `.block-insert-trigger` 打开 `.block-insert-panel`，项集合不含「表格」。
- **正文 `/` 菜单**：空段落输入 `/`，菜单含「表格」；点击进入 `table-picker-grid`（100 个格）；`Enter` 插入 3×3 表；再用第二个空段落插入第二张表：`.ProseMirror` 顶层表容器 3 个（初始表 + 2 新表）同级，`td table, th table` 数量 0。
- **单元格内粘贴 HTML 表格**：在初始 3×3 表 `(1,1)` 真实 `Meta+V` 粘贴 2×2 `<table>` → 按格铺开 N1/N2/N3/N4，仍 3×3，`td table` 0；落库 `pages.content` 无 `<td|th><table` 嵌套（`db/AC-23_content.txt`）。
- **`insertTable` 命令拒绝**：通过组件实例（dev 模式，只读访问）在单元格内调用 `editor.commands.insertTable({rows:2,cols:2})` → 返回 `false`，文档块数不变、嵌套 0、表数仍 3。
- **历史嵌套表兼容**：`FIX-NESTED-HISTORY` 正常渲染、无 pageerror（仅观察项）。

证据：`AC-23/nested_check.json`、`db/AC-23_content.txt`、`AC-23/AC23_cell_slash_no_table.png`、`AC23_cell_plus_no_table.png`、`AC23_body_slash_menu.png`、`AC23_two_inserted_tables.png`、`AC23_paste_into_cell.png`、`AC23_history_nested.png`。

### AC-24 键盘交互、撤销重做与中文 IME（F-20）—— **PASS（25/25）**

对象：`QA-FINAL-AC24-keys`（3×3 文本 K00..K22）与 `QA-FINAL-AC24-ime`（3×3 空格）。真实键盘/鼠标操作：

- **Tab / Shift+Tab**：`(0,0)` Tab → `(0,1)`，格内无 `\t`；行尾 `(0,2)` Tab → 下一行首格 `(1,0)`；`(0,1)` Shift+Tab → `(0,0)`。
- **末格 Tab 加行**：`(2,2)` Tab → 4 行并聚焦新行首格 `(3,0)`；一次 `⌘Z` 回 3 行、`⌘⇧Z` 回 4 行。
- **Enter**：`(1,1)` 末尾 Enter 输入 `NEW` → 同格两段 `["K11","NEW"]`，仍在 `(1,1)`，行数不变。
- **方向键**：`(0,0)` `↓`→`(1,0)`→`↓`→`(2,0)`→`↑`→`(1,0)`；`(0,1)` 文末 `→` 到 `(0,2)`；`(1,0)` 文首 `←` 回绕到上一行末格 `(0,2)`；格内非边界 `←` 仍在 `(1,1)`。
- **Esc 优先级**：2×2 选区打开背景色板 → 第一次 Esc 仅关闭色板（选区仍 4 格）→ 第二次 Esc 清除格选区并把光标移回锚点格 `(0,0)`；「更多」菜单 Esc 先关菜单；块菜单 Esc 关闭。
- **⌘A 两次**：`(1,1)` 第一次 `Meta+A` 选中当前格（1 个 `.selectedCell`）并出现工具栏；第二次取消格选区，`window.getSelection()` 覆盖整页文本（含 K00/K22）；`Control+A` 第一次同样选中当前格。
- **撤销/重做**：添加行、设背景色、合并各一次 `⌘Z` 回滚、`⌘⇧Z` 重做；连续文字输入（间隔 0.4s）`K00`→输入 `XX`→`YY`：一次 `⌘Z` 整段回退到 `K00`（1 步）。
- **中文 IME（CDP 组合管线）**：`Input.imeSetComposition` + `Input.insertText('测试，。！？')` → 全部落入当前格 `(0,0)`（`["测试，。！？"]`），不跳格、其他格为空；组合中（`view.composing=true`）合成 `keydown(Tab, keyCode 229, isComposing=true)` 不移动/不加行；`compositionstart` 后同样被阻断；`isComposing/keyCode 229` 的 Process/Esc/Mod+A/Tab 合成事件在组合态下不改变选区/行数（自定义守卫 + ProseMirror 组合同步生效）。
- 无 pageerror/console error（过滤 404）。

**限制**：无头环境无系统中文输入法，未验证真实候选窗外观/选词（见 §7）。

证据：`AC-24/key_steps.json`、`AC-24/ime_record.json`、`AC-24/AC24_tab_added_row.png`、`AC24_moda_second_document_selection.png`、`AC24_ime_chinese.png`。

### AC-26 双账号协作与 OT（F-21、F-01）—— **PASS（13/13）**

对象：`QA-FINAL-AC26-collab`（id 67，3×3 表 A/B/C/D + C0C2..C22）；A=`qa-editor`（1440×900）与 B=`qa-editor2`（1280×800）各自独立浏览器 context 同时打开：

- B 实时看到 A 的每一步（无需刷新，轮询 ≤6s 实际 <2s）：A 选 `(0,0)-(0,1)` 设浅红背景 → B 两格 `data-bg-color="#fde2e2"`；A 合并 `(0,0)-(1,1)` → B 看到 `colspan=2 rowspan=2`；A 在行 2 上添加行 → B 看到 4 行；A 对合并格设居中对齐 → B 看到 `data-text-align="center"` 且计算 `text-align:center`。
- B 在 `C22` 单元格追加 `B-EDIT` → A 实时看到。
- **A 撤销只撤自己的步骤**：A `⌘Z` 一次 → A 的居中对齐被撤销（`data-text-align` 移除），B 的 `B-EDIT` 保留，A 的背景/合并/插行保留；B 端同步到相同状态。
- **B 撤销只撤自己的步骤**：B 一次 `⌘Z` → `B-EDIT` 移除，A 的背景/合并/插行保留；A 同步。
- **落库与刷新**：QA 库 `pages.content` 最终含 `colspan="2"`、`rowspan="2"`、`data-bg-color="#fde2e2"`、4 个 `<tr>`，无 `B-EDIT`、无 `data-text-align="center"`、无 `data-valign`；`collab_version` 由 0 前进（`db/AC-26_content.txt`）；网络写请求为 `POST /api/pages/{publicKey}/collab/steps` 与 `/collab/snapshot`（`AC-26/a_steps.json`、`b_steps.json`）。A、B 各自重新加载后表格结构/文本/属性完全一致且与落库一致。
- **存储形态**：`SHOW TABLES` 前后均 23 张表、`pages` 列结构不变，`content` 以 `<table` 开头的 HTML 表格节点存储。
- 两端无 pageerror/console error（过滤 404）。

证据：`reports/A3_collab_readonly_report.json`（AC26×13 全 true）、`AC-26/a_steps.json`、`AC-26/b_steps.json`、`db/AC-26_content.txt`、`AC-26/AC26_A_aligned.png`、`AC26_B_sees_aligned.png`、`AC26_A_after_undo.png`、`AC26_A_reloaded.png`。

### AC-27 只读与阅读模式（F-21）—— **PASS（只读账号/阅读模式功能项全通过；既有 BUG-PRE-01 见 §5）**

对象：`QA-FINAL-AC27-readonly`（id 68，12 前导段落 + 17 行 × 5 DOM 列（序号列 48 + 数据列 150/100/100/100）长表：首行 `th` + `tr[data-sticky-row=true]`、2×2 合并锚点「合并锚点M」、3 处背景/对齐（`#fde2e2`+居中+垂直居中、`#fff2cc`+右对齐、`#cfe2f3`+居中+顶对齐）、1 处左对齐+底对齐、行 6 `height=120`、末格「R16C3-最后一行」）。

- **只读账号 `qa-reader`**：
  - 渲染：`data-serial="true"`、17 行、首行 5 个 `th`、`tr[data-sticky-row=true]`；序号格 `table-serial-cell`、首格 `::before` 为「序号」、数据行 `counter(table-serial)` 且 `counter-increment=table-serial 1`；合并格 `colspan="2" rowspan="2"`；计算背景 `rgb(253,226,226)`/`rgb(255,242,204)`/`rgb(207,226,243)`、水平/垂直对齐均与存储一致；行 6 `height=120` 渲染 120px；末行文本完整。
  - 页面滚动（`.page-scroll`，wrapper 顶 `-120`）：首行单元格 `top=55.67`≈视口顶 `56`，wrapper `--table-sticky-top=120px`，`pinnedToViewport=true`。
  - 编辑控件全部为 0/false：`.table-tools`、`.bubble-menu`、`.table-block-menu-trigger`、`.table-block-menu`、`.block-drag-handle`、`.block-insert-trigger`、`.table-insert-shadow-clip`、`.table-insert-dot`、`.table-insert-track-band`、`.table-insert-rail-highlight`、`.column-resize-handle` 均 0；`.ProseMirror` `contenteditable="false"`；无 `row-resize-cursor`。
  - 交互无副作用：点击/输入 `HACK`/粘贴/拖选 2×2/悬停后正文文本完全不变、控件仍为 0、无数据写请求（会话中唯一 POST 为登录 `/api/auth/login`）；无 pageerror/console error（过滤 404）。仅观察到 Tiptap 生成的 3 个隐藏 `.selectedCell`（CSS 隐藏、不可见，见 OBS-04）。
- **阅读模式（编辑账号切「阅读」）**：
  - 切换动作本身触发既有 `insertBefore` pageerror（BUG-PRE-01），随后切换后的响应式更新还会抛 `emitsOptions`；但表格渲染、控件隐藏（全部 0）、`contenteditable=false`、点击/拖选 `writes_during=0`、无 `HACK` 文本、无 pageerror 以外数据异常——功能项通过。
  - 对只读页面切换时，若严格按 testplan「页面无 pageerror / console error」口径，该项因 BUG-PRE-01 不满足；该缺陷在无表格纯文本页与改造前 `snap_t4` 快照同样复现（见 §5），非本轮引入。

证据：`AC-27/readonly_tables.json`（渲染/控件/写请求/隐藏选区）、`AC-27/AC27_reader_rich_table_pinned.png`、`AC27_reader_after_interaction.png`、`AC27_read_mode_rich_table.png`、`reports/A3_collab_readonly_report.json`、`logs/A3_collab_readonly.stdout`。

### AC-29 工程检查与单测覆盖（SG-5）—— **PASS**

- `npm run test:board`：rc=0；`ok 21 test file(s) in 11092 ms`，输出含 `ok tableModel tests`、`ok tableInteractions tests`、`ok tableCommands tests`、`ok tableClipboard tests`、`ok tableKeyboard tests` 及既有画板/导出/历史测试（`logs/test-board.log`）。
- `npm run typecheck`：rc=0（`logs/typecheck.log`）。
- `npm run build`：rc=0；`✓ built in 1.11s`（`logs/build.log`）。
- `sh src/test/run-java-tests.sh`：rc=0；`ok HtmlSanitizerTest (105 assertions)`；`mvn test`：rc=0；`Tests run: 5, Failures: 0, Errors: 0, Skipped: 0 -- in com.zhixu.kb.common.HtmlSanitizerTest`（`logs/run-java-tests.log`、`logs/mvn-test-verbose.log`）。
- **单测覆盖清单核对**（阅读 5 个新增/相关测试文件源码，均在 `test:board` 中实际执行）：
  - 色值白名单校验/归一化：`tableModel.test.ts`（`FEISHU_CELL_BG_COLORS.length==16`、`normalizeBgColor`/`isValidBgColor` 合法旧 3 色+16 色、大小写/空白/rgba 归一化、非法 hex/`javascript:` 拒绝，约 102 断言行）；
  - 对齐值校验：`tableModel.test.ts`（`normalizeTextAlign` left/center/right、`normalizeValign` top/middle/bottom、大小写/空白/非法值拒绝）；
  - 序号推导：`tableModel.test.ts`（`tableSerialPlan`：无表头/有表头「序号」不计入/混合表头/合并跨行锚点/空表不抛错）；
  - 粘贴铺开计划：`tableClipboard.test.ts`（HTML 解析知序/外部、扩行、扩列、覆盖已有合并格/部分覆盖拆分、属性转移 vs 外部仅文本结构、单事务/撤销；约 209 断言行）；
  - 均分列宽计算：`tableInteractions.test.ts`（无序号列、序号列保持宽、1 列数据列禁用、合并格取整等）；
  - 拆分文本留锚点：`tableCommands.test.ts`（`planSplitTableCell`/`planMergedBlocks`、合并/拆分文本与列宽、两次撤销、守卫；约 174 断言行）；
  - TSV 序列化：`tableClipboard.test.ts`（合并格展开为矩形占位、序号列标签、空行/缺格）；
  - 标题行/标题列判定与色板常量：`tableInteractions.test.ts`（`planTitleRowToggle`/`planTitleColumnToggle`、旧 `sticky-header` 迁移、`FEISHU_CELL_BG_COLORS`）；`tableKeyboard.test.ts`（Tab/箭头/Mod-A/IME/菜单过滤，约 63 断言行）；
  - 画板/导出/历史既有测试：15 个既有测试文件全部包含在 21 个中通过。

证据：`logs/test-board.log`、`logs/typecheck.log`、`logs/build.log`、`logs/mvn-test-verbose.log`、`logs/run-java-tests.log`。

---

## 4. B 部分：BUG-AC15-01 吸顶修复复验 + AC-15/AC-25 关键路径

**结论：BUG-AC15-01 已修复，AC-15 / AC-25 吸顶相关各项 PASS。**（`reports/B_sticky_ac15_ac25_report.json`：62/63；唯一 FAIL `B_serial_title_col_skips_serial_column` 为脚本断言未考虑同页前置步骤已把首行设为表头，导致序号格首行合法为 `th`；`reports/B_recheck_serial_titlecol.json` 独立重核 2/2 通过：数据行序号列 `td`、第 1 数据列全 `th`、其余 `td`，撤销恢复。）

对象与实测（全部真实浏览器鼠标/键盘）：

1. **高页页面滚动 `.page-scroll`（V5 BUG-AC15-01 原复现路径）**：`QA-FINAL-AB-tall`（12 前导段落 + 17×3 表，id 20）。开「标题行」后滚动页面使 `.tableWrapper` 顶边到 `-64.33`（`scrollTop=772`）：
   - `--table-sticky-top` 写在 `.tableWrapper` 上为 **`120px`**（`table` 上继承同名值；`tr` 无内联 `style`）；首行单元格 `top=55.67` ≈ 视口顶 `56`，**固定在视口顶部可见**（`position: sticky`, `computedTop=120px`）。
   - 650ms 后原 `tr` 节点为同一节点、变量仍为 `120px`、仍固定（修复不再依赖会被 ProseMirror 重建清空的 `tr` 内联样式）。
   - 滚到最底：吸顶行不越过表底（夹持生效）；落库 `data-sticky-row="true"` + `<th`，刷新后重新滚动仍固定（`AC-15/B_title_row_page_scrolled_772.png`、`db/B_tall_content.txt`）。
2. **表内 `.tableWrapper` 滚动**：页面在顶、`wrapper.scrollTop=160` → 首行 cell `top ≈ wrapper.top`（固定于容器顶），不回归。
3. **关闭/撤销无残留变量**：块菜单关「标题行」→ 首行回 `td`、`data-sticky-row` 移除、wrapper 与 table 的 `--table-sticky-top` 均为空；再开一次后 `⌘Z` → 同样清除 th/吸顶/变量。独立「取消吸顶」也清除属性与变量。
4. **独立「行吸顶」入口**：`QA-FINAL-AB-wide`（6 前导段落 + 15×6 表，列宽 260，id 21）。光标行 1 → 更多「行吸顶」：仅 `row1 data-sticky-row=true`；页面滚动 wrapper 顶到 `-160` 时 row1 单元格 `top=55.67`≈视口顶 56；独立入口不再出现 V5 的页面滚动失效。
5. **列吸顶**：同宽表 `row1` 吸顶 + `col2` 列吸顶，`.tableWrapper.scrollLeft=620` → col2 单元格 `left = wrapper.left`（固定）；`.tableWrapper.scrollTop=110` → row1 固定在 wrapper 顶；页面滚动时 row1 仍固定在视口顶。行/列吸顶每表最多 1 行 1 列：移到 row3/col4 后旧属性移除；「取消吸顶」一次清行+列并清变量，`⌘Z` 一次恢复。
6. **legacy `data-sticky-header` 兼容**：独立页 `header=both` 与 `header=row`（id 22/23，17 行表，首行 `th`）：页面滚动 wrapper 顶 `-120` → 首行 cell `top=55.67`≈视口顶 56，`table --table-sticky-top=120px`（`AC-15/B_legacy_both_page_scrolled.png`、`B_legacy_row_page_scrolled.png`）。
7. **只读态吸顶**：`qa-reader` 打开 `tr[data-sticky-row=true]` 高页 `QA-FINAL-AB-readonly-sticky`（id 24）：`contenteditable=false`、无任何编辑控件；页面滚动后首行 cell `top=55.67`≈视口顶 56，wrapper 变量 `120px`（`AC-27/B_readonly_sticky_page_scrolled.png`）。
8. **AC-25 既有能力关键路径**：
   - 序号列：开启后 `data-serial=true`、5→6 DOM 列、首列空文本 `.table-serial-cell`；表头行首格 `th.table-serial-cell`、`::before`「序号」、数据行 `counter(table-serial)` 且 `table-serial 1`；删除一行后序号结构保留、剩余文本顺序 `S0C0,S2C0,S3C0,S4C0`；落库含 `data-serial="true"`（`db/B_serial_content.txt`）。
   - 整表拖拽移动、Esc 取消：手柄 `title=拖动表格`；拖动中显示 `.block-drag-drop-line`、`.table-drag-lift`、`block-drag-active`；松手后顶层顺序 `PARA-BEFORE | PARA-AFTER | TABLE | END-MARK`，一次 `⌘Z` 恢复；拖动中 Esc 落位线消失且顺序不变（`AC-25/B_drag_*.png`）。
   - 边缘插入点：悬停出现行/列 `.table-insert-dot`；点击行插入点 5→6 行、列插入点 5→6 列，各一次 `⌘Z` 恢复（`AC-25/B_insert_dots.png`）。
   - 行高拖拽（先聚焦编辑流程）：拖 row1 底边 +40px → `tr[height="88"]`、渲染 88px，一次 `⌘Z` 恢复 48/无属性；再拖到 88 后上拖 -100px 夹持到 `height="48"`；两次 `⌘Z` 依次回到 88、原始 48（`AC-25/B_rowheight_after_drag.png`）。

证据：`reports/B_sticky_ac15_ac25_report.json`、`reports/B_recheck_serial_titlecol.json`、`logs/B_sticky.stdout`、`logs/B_recheck_serial_titlecol.stdout`、`db/B_tall_content.txt`、`db/B_serial_content.txt`、`AC-15/*.png`、`AC-25/*.png`、`AC-27/B_readonly_sticky_page_scrolled.png`。

**V5 曾 PASS 的项**（标题行/列开关、既有表头/吸顶入口、序号、拖拽移动、边缘插入点、行高拖拽）本轮全部重跑通过，无回归。

---

## 5. 缺陷 / 观察清单

### BUG-PRE-01（既有缺陷，**非本轮 T5/T6/T7 引入**；建议单独立项）

- **编号**：BUG-PRE-01　**严重程度**：一般（阅读模式切换抛错、DOM 更新中断；页面仍只读可浏览、无数据损坏；若要求严格 AC-27「不报错」口径则需修复）
- **类型**：缺陷（既有；编辑/阅读模式切换的 Vue 渲染问题）
- **关联 AC**：AC-27（只读/阅读模式「不报错」）；T7 阅读模式在页面内的即时切换体验
- **前置**：任意页面（**含无表格纯文本页**），编辑账号 `qa-editor`；或 `snap_t4` 旧快照前端
- **复现步骤**：
  1. 打开任意页面（例如 `QA-FINAL-probe-readmode-plain`，内容仅 `<p>hello plain paragraph</p>`，无表格无画板）。
  2. 点击页头模式按钮 `.mode-button` → 点击 `.mode-popover button`「阅读」。
  3. 观察 `pageerror`；再在页面内点击或输入，观察后续 `pageerror`。
  4. 对含画板块页面重复步骤 1–2，观察预览块是否更新为「双击阅读画板」、双击是否进入只读画板。
- **实际结果**：
  - 切入阅读模式瞬间抛：`TypeError: Cannot read properties of null (reading 'insertBefore')`（Vue `processCommentNode → patchBlockChildren → patchElement`）。
  - 随后页面上的响应式交互（点击/输入/悬停触发更新）继续抛 `TypeError: Cannot read properties of null (reading 'emitsOptions')`（Vue `shouldUpdateComponent`）。
  - 含画板块页面：切换后 `documentEditable.value === false`（只读逻辑已生效，点击/拖动不产生写请求或坐标变化），但内嵌画板 DOM 未更新（仍显示「双击进入画板」、`is-interactive`、`tabindex=-1`），双击也不打开只读画板；**刷新页面后**阅读模式渲染正确（提示「双击阅读画板」、无 `is-interactive`、无 `tabindex`，双击打开 `data-mode="read"` 画板）。
  - `snap_t4`（引入表格 T5/T6/T7 改造前的快照）在 15178 临时独立前端上对同一纯文本页复现同一 `insertBefore` 错误；当前快照纯文本页同样复现。**证明与表格/画板本轮改动无关。**
- **预期结果**：编辑/阅读模式切换不应产生 console/page 错误；表格与内嵌画板立即切换为只读渲染。
- **影响范围**：页头「编辑 ↔ 阅读」切换（PageView/BlockEditor 条件模板更新）；影响所有页面类型（纯文本/表格/画板）。不影响 `qa-reader` 只读账号正常打开页面，不影响表格/画板数据保存，不影响本轮 T5/T6/T7 验收项（阅读模式经刷新后的功能项均通过）。
- **证据**：`logs/A3_collab_readonly.stdout`、`board/readmode_errors.json`、`board/readmode_preview*.png`、探针脚本输出（`final_probe_readmode_err.py`/`final_probe_readmode_plain.py`/`final_probe_readmode_rich.py`/`final_probe_t4_readmode.py`/`final_probe_readmode_board.py`）。
- **修复要求**：修复编辑/阅读切换时 Vue 条件分支/组件更新的空父节点补丁（关注 PageView 页头模式菜单关闭与 BlockEditor/BoardBlock 重新渲染同 tick 的 patch 目标）；修复后复验 AC-27 阅读模式无 pageerror/emitsOptions、画板与表格切换即时生效。

### 观察 / 已知限制（不单独判 AC FAIL）

| 编号 | 类型 | 说明 | 处置 |
| --- | --- | --- | --- |
| OBS-01 | 环境噪声 | 所有页面 console 均有 1 条 `Failed to load resource: 404`（静态资源；与 V5 记录的 favicon 404 一致），过滤后无 console error。 | 记录 |
| OBS-02 | 产品行为/限制 | 内嵌画板撤销/重做历史是页面会话内存态，刷新页面后历史清空（与全屏画板/正文编辑器一致）；同一会话内预览 `⌘Z`/`Ctrl+Z`/`⌘⇧Z` 均正常。 | 记录；如需跨刷新撤销需产品另行定义 |
| OBS-03 | 既有缺陷关联 | 在含画板块页面点击「阅读」后，受 BUG-PRE-01 影响 DOM 未即时更新（画板提示仍为「双击进入画板」、双击不能立即打开只读画板），刷新后恢复正常阅读态行为；`documentEditable=false` 已生效故无写操作。 | 随 BUG-PRE-01 修复 |
| OBS-04 | 只读行为 | `qa-reader` 跨格拖选时 Tiptap 仍生成 3 个隐藏的 `.selectedCell` 类（CSS 隐藏、无可见遮罩/工具栏/控件、无写请求）。与 V5 OBS-03 一致，上游表格插件行为。 | 记录 |
| OBS-05 | 环境观察 | 验证期间用户后端 8765 的 PID 由 49731 变为 42228（非本次 QA 操作；QA 仅启动/停止自身 18777/15177 进程）；用户 5173 PID 49744 保持不变；未访问 5173/8765。 | 记录，不计产品缺陷 |
| OBS-06 | 流程偏差（如实记录） | 首次 `qa_env.sh build final` 漏传 `WT`，在工作区 worktree 重新生成了 `target/knowledge-base-2.0.0.jar`（sha256 与快照原有 jar 相同 `2c42e47f...`；`target/` 为 git 忽略的构建产物，未改动源码）；随后改用 `WT=snap_final` 在快照内重建。 | 记录，不影响验证对象（快照源码 md5 前后一致） |
| OBS-07 | 测试说明 | AC-24 IME 使用 CDP `Input.imeSetComposition` + `Input.insertText` 与组合态合成事件验证；未接真实系统中文输入法候选窗。 | 见 §7 未验证项 |
| OBS-08 | 测试说明 | T7 预览拖拽中 `__boardDebug.handles()` 计算列表仍有 8 个点，但 Konva 句柄节点配置 `visible:false`/`listening:false`，实际可见句柄数 0；截图中仅显示虚线选框、无缩放手柄。 | 非缺陷 |

---

## 6. C 部分：T7 嵌入画板预览拖动（用户新需求）—— **PASS（34/34）**

对象：页面 `QA-FINAL-T7-board`（id 76，publicId `3c2OPmcxmrYu3WphJV2NnO`，正文 `<p>BEFORE-BOARD</p>` + `<div data-type="board" data-board-id="6">` + `<p>AFTER-BOARD</p>`）；画板 id 6（`画板测试`）含：Ready 圆角矩形 `(100,80)` 120×60、便签 Note `(320,90)` 120×100、Done 椭圆 `(520,110)` 120×60、连接线 Ready→Done（`fromNodeId/toNodeId`）。真实鼠标/键盘，坐标来自 `window.__boardDebug.node`（DEV）与 QA 库 `board_nodes`/`boards.op_seq`：

1. **预览渲染**：标题「画板测试」、提示「双击进入画板」、`.board-block-canvas is-interactive`、`tabindex=-1`；三对象初始坐标 `(100,80)/(320,90)/(520,110)`（`board/T7_preview_initial.png`）。
2. **单击选中**：点击 Ready 中心 `(160,110)` → 预览选中 `["srv21"]`；不产生任何 op（`op_seq` 4→4）；**可见 resize 手柄 0**（8 个计算句柄节点 `visible=false`，quick-create/连接点不渲染）；虚线选框显示（`board/T7_preview_selected.png`）。
3. **拖动形状（实时坐标 + 保存 + 连线跟随）**：真实指针拖动 Ready `(+60,+40)`：
   - 拖到一半时 `__boardDebug.node` 已实时变为中间坐标（`100<x<160, 80<y<120`），拖到终点未松手时已为 `(160,120)`；截图 `board/T7_preview_drag_mid.png` 可见虚线选框随 Ready 移动、连接线起点已跟随。
   - 松手后服务端落库：`board_nodes` Ready `(160,120)`、`op_seq` 4→5；连接线 `data.from` 由 `(220,110)` 更新为 `(280,150)`（跟随 Ready，终点 `(520,140)` 未动）。
4. **预览内撤销/重做（不触发正文撤销）**：拖动前在正文段落输入并落库 ` BODY-EDIT`。预览内（指针/焦点在预览）：
   - `Meta+Z` → Ready 回 `(100,80)`、连接线 `data.from` 回 `(220,110)`，正文仍含 `BODY-EDIT`（未被正文撤销）；`board/T7_preview_after_undo.png`。
   - `Meta+Shift+Z` → 重做回 `(160,120)`；`Control+Z` → 回 `(100,80)`；`Meta+Shift+Z` → 回 `(160,120)`。
   - 随后点正文段落按 `Meta+Z` → 正文 `BODY-EDIT` 被撤销（正文撤销正常），画板坐标保持 `(160,120)` 不变。
5. **拖动便签并刷新保持**：拖动便签 Note `(+30,+20)` → `(350,110)` 落库；刷新页面后预览节点坐标 `(160,120)/(350,110)/(520,110)`，连接线 `data.from` 保持新值（`board/T7_preview_reloaded.png`）。
6. **双击空白进入全屏编辑画板**：双击预览空白 `(250,260)` → `.board-editor[data-mode="edit"][data-board-id="6"]` 打开（`board/T7_fullscreen_open.png`）。
7. **全屏画板既有功能回归**：
   - 单击 Ready → 选中 `["srv21"]`，对象浮动工具栏 `[data-object-toolbar][data-object-id="srv21"]`（Teleport 到 body）出现；
   - 拖动 Ready `(+20,+10)` → 落库 `(180,130)`、`op_seq` 前进；`Meta+Z` → 回 `(160,120)`；
   - 点击评论按钮 `.board-comment-button` → `.board-comments` 面板与 `.board-editor-body.has-comments` 打开（`board/T7_fullscreen_comments.png`），关闭按钮生效；
   - 点击「退出」→ 全屏关闭，正文恢复 `contenteditable`，预览提示回到「双击进入画板」。
8. **退出全屏后预览仍可拖动**：拖动 Done `(-30,+50)` → `(490,160)` 落库，连接线 `data.to` 更新为 `(490,190)`（跟随）；截图 `board/T7_preview_done_moved.png`。
9. **双击图形进入全屏**：双击预览中 Ready 图形 `(220,150)` → 全屏编辑画板打开，退出正常。
10. **最终刷新保持**：重新打开页面，预览坐标 `Ready (160,120)`、`Note (350,110)`、`Done (490,160)`，连接线 `data.from=(280,150)`、`data.to=(490,190)`，落库一致（`board/T7_final_reloaded.png`）。
11. **只读账号 `qa-reader`**：预览提示「双击阅读画板」、无 `is-interactive`、无 `tabindex`；单击 Ready 选区为空；拖动 `(+40,+30)` 后 `op_seq`/节点坐标与 DB 完全不变、无 `/ops` 写请求（`board/T7_reader_preview.png`）；双击空白进入 `.board-editor[data-mode="read"]`（`board/T7_reader_fullscreen_read.png`），全屏内拖动不改数据，退出正常；无 pageerror/console error（过滤 404）。
12. **阅读模式（编辑账号）**：点击「阅读」后 `documentEditable.value=false`，受既有 BUG-PRE-01 影响 DOM 未即时更新（OBS-03）；刷新进入持久化阅读模式后：提示「双击阅读画板」、无 `is-interactive`/`tabindex`、点击/拖动 `op_seq` 与节点不变；双击空白打开 `data-mode="read"` 只读画板并正常退出（`board/T7_readmode_preview.png`、`T7_readmode_fullscreen_read.png`）。该会话仅出现既有 `insertBefore` pageerror 1 条（BUG-PRE-01），无本轮画板相关错误。
13. **飞书参照对齐**：任务给定飞书内嵌画板可直接拖动 Ready `(1004,485)→(1060,520)`（Δ≈+56,+35）并 `⌘Z` 还原；知序预览内以等效 Δ(+60,+40) 拖动 Ready 成功、实时坐标更新、松手保存、`⌘Z` 还原，行为一致（未直接操作用户 Chrome 中的飞书标签页）。
14. **控制台/pageerror**：编辑会话与只读账号会话均 0 pageerror、0 非 404 console error（`board/editor_errors.json`、`board/reader_errors.json`）。

证据：`reports/C_board_report.json`（34/34 true）、`logs/C_board.stdout`、`board/T7_*.png`、`board/editor_errors.json`、`board/reader_errors.json`、`board/readmode_errors.json`。

---

## 7. 未验证项与限制（如实标注）

| 项 | 原因 / 替代验证 |
| --- | --- |
| 真实系统中文输入法候选窗、选词与标点输入（AC-24） | 无头 Playwright 环境无系统中文 IME，无法取证候选窗外观与真实选词；已用 CDP `Input.imeSetComposition` + `Input.insertText` 驱动真实组合管线输入「测试，。！？」，并用 `compositionstart`/`isComposing`/`keyCode 229` 合成事件验证组合态下 Tab/Esc/Mod+A 不触发；**候选窗人工复验仍建议在带系统输入法的浏览器补一次**。 |
| 飞书在线页面实机复测（C） | 不允许操作用户 Chrome 标签页/飞书页面；按任务给定飞书参照（Ready `(1004,485)→(1060,520)`、`⌘Z` 还原），在知序内嵌画板用等效增量验证通过。 |
| 全屏画板其余功能逐项重放（C） | 已验证选中/拖动/保存/撤销/评论打开/只读/退出等关键路径；其余全屏画板能力由 21 个既有前端测试文件（含画板测试）在 `npm run test:board` 中全部通过覆盖，未逐一手工重放。 |
| 只读模式评论气泡（AC-27 testplan 附注） | 只读账号页面 `.bubble-menu` 为 0；未专门构造「只读可评论」场景测试评论气泡。 |
| P2 AC-30～AC-34 | 本轮范围外，未验证。 |
| 预览撤销历史跨刷新持久化 | 非 PRD 要求；当前与全屏/正文一致为会话内历史（OBS-02）。 |

---

## 8. 证据索引（`/tmp/janus_ui/qa_table/evidence/final/`）

- `env/`：`source-md5-start.txt` / `source-md5-end.txt`（`5c7dcc77d790dce5f2f8b5ebba409d20`）、`md5-start.txt` / `md5-end.txt`、`jar-before-rebuild.txt`、`jar-sha256.txt` / `jar-sha256-end.txt`、`jar-classes.txt`、`start-backend.out`、`start-frontend.out`、`seed-users.out`、`reset-db.out`、`probe.txt`、`build.out`、`build-snap.out`、`ports-before-stop.txt`、`ports-after-stop.txt`、`qa-dbs.txt`
- `reports/`：`B_sticky_ac15_ac25_report.json`（62/63）、`B_recheck_serial_titlecol.json`（2/2）、`A1_t6_merge_paste_report.json`（55/55）、`A2_t6_guard_keys_report.json`（35/35）、`A3_collab_readonly_report.json`（21/22，唯一失败为既有 BUG-PRE-01）、`C_board_report.json`（34/34）
- `AC-19/`～`AC-27/`、`AC-15/`、`AC-25/`、`AC-29/`、`AC-01/`：结构化观察 JSON 与截图
- `board/`：T7 截图 16+ 张、`editor_errors.json`、`reader_errors.json`、`readmode_errors.json`
- `db/`：`B_tall_content.txt`、`B_serial_content.txt`、`AC-19_content_merged.txt`、`AC-20_content.txt`、`AC-22_content_after_delete.txt`、`AC-23_content.txt`、`AC-26_content.txt`
- `logs/`：`test-board.log`、`typecheck.log`、`build.log`、`mvn-package-final.log`、`mvn-test.log`、`mvn-test-verbose.log`、`run-java-tests.log`、`seed-fixtures.out`、`whitelist-probe.txt`、`B_sticky.stdout`、`B_recheck_serial_titlecol.stdout`、`A1_merge_paste.stdout`、`A2_guard_keys.stdout`、`A3_collab_readonly.stdout`、`C_board.stdout`
- `fixtures/pages.json`：空间 `表格QA-final`（id 2）与 16 个夹具页映射
- 脚本（不进仓库）：`/tmp/janus_ui/qa_table/cases/final_common.py`、`final_sticky.py`、`final_t6_merge_paste.py`、`final_t6_guard_keys.py`、`final_collab_readonly.py`、`final_board.py`、`final_recheck_serial_titlecol.py` 及 `final_probe_*.py`

---

## 9. 发布结论

- **能否发布 / 进入产品验收：可以进入产品验收。** 本轮 T5 吸顶修复（BUG-AC15-01）、T6（AC-19～AC-24、AC-26、AC-27、AC-29）、T7 嵌入画板预览拖动（C 全部 34 项）均通过；未发现本轮引入的阻断或严重缺陷。
- **阻塞问题：无。**
- **可以接受的风险 / 需跟踪项**：
  1. **BUG-PRE-01（既有，一般）**：编辑→阅读模式切换的 Vue patch 报错（`insertBefore`/`emitsOptions`），在 `snap_t4` 与纯文本页同样复现，非本轮引入；不影响只读账号与刷新后的阅读模式功能，不影响数据；建议单独立项修复，并作为 AC-27 严格「不报错」口径的追踪项。
  2. IME 真实候选窗/中文选词未在无头环境人工复验（建议带系统输入法浏览器补一次人工验收）。
  3. 内嵌画板撤销历史为会话内（刷新后清空），与现有编辑器一致；如需跨刷新撤销由产品另行定义。
