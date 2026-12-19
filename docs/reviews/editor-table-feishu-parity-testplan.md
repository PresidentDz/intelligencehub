# 正文表格对标飞书 · 测试计划与独立验证方案（T7a）

> 作者：雷军（质量）　日期：2026-12-19　状态：**测试计划与脚本草稿（设计稿，尚未执行任何功能验收）**
> 上游依据：
> - PRD：`docs/PRD/editor-table-feishu-parity.md`（§1/§3/§4/§6/§7；AC 编号规则：AC-01～AC-08 为 P0 阻断，AC-10～AC-29 为 P1，AC-30～AC-34 为 P2 可选；**PRD 未定义 AC-09**）
> - 飞书实测：`docs/research/feishu-doc-table-2026-12-19.md`（下称 **T1**）
> - 知序现状盘点：`docs/reviews/zhixu-table-audit-2026-12-19.md`（下称 **T2**）
> - 既有画板验证方案（环境隔离/证据规范参考）：`docs/reviews/board-feishu-parity-testplan.md`
> - 配套脚本草稿（不进仓库）：`/tmp/janus_ui/qa_table/`（见 §9）
>
> 本文**只写方案与准备脚本**，不改产品代码、不改 PRD、不启动占用用户环境的服务、不操作浏览器标签页。文中所有「预期」均为待验证口径，**未运行、不得写成已通过**；实际 PASS/FAIL 以实现完成后的独立验证执行任务报告与 `/tmp/janus_ui/qa_table/evidence/<run>/` 证据为准。

---

## 0. 目的、范围与判定口径

### 0.1 覆盖范围

- 覆盖 PRD §6 的 **AC-01～AC-08（P0 阻断）与 AC-10～AC-29（P1 交互与回归）共 28 条**，逐条给出前置、操作步骤、可观察预期、验证方法、判定口径与证据位置（§3）。P2 的 AC-30～AC-34（5 条）在 §4 标注为**可选/按是否实现**：实现方明确在更新计划/代码中交付才验收，未实现记为「未实现（P2 可选，不阻塞）」，不得写成通过。
- 验证对象是**当前 worktree 的实际运行结果**：前端 `web/`（`BlockEditor.vue`、`schema.ts`、`styles/editor.css`、`transfer/pdf.ts`、`transfer/docx.ts`、`transfer/markdown.ts`、`views/PageView.vue`、`components/HistoryPanel.vue` 及新抽出的表格纯函数模块）与后端 `src/main/java/com/zhixu/kb/common/HtmlSanitizer.java`、`page/PageService.java`、`page/PageController.java`。不采信执行者说明、单测全绿或接口 200 作为功能正确结论。
- 不纳入本轮判定（PRD §2.2 明确不做，仅核对不破坏既有行为）：画板内表格、多维表格/电子表格、移动端/触屏、暗色模式、自定义右键菜单、边框/字号/主题/斑马纹、行列拖拽排序、非连续多选、嵌套表格新建、飞书特有 AI/同步块/分享/模板入口、新增专用表存储/协同协议、存量已丢颜色回填、>9×9 性能专项。读取/兼容历史嵌套表格（若存在）只做兼容渲染观察，不判 AC。

### 0.2 验证方法符号

每条 AC 的「验证方法」取以下之一或组合（辅助手段如 DOM 检查、网络日志、截图写入证据）：

| 符号 | 含义 | 执行方式 |
| --- | --- | --- |
| **[单测]** | 运行或补充纯函数/后端单测 | `cd web && npm run test:board`（或新增 `test:table` 并确认接入同一入口）；`mvn test`（若实现了 `HtmlSanitizer` 单测）；定向 `node scripts/run-tests.mjs <file>` |
| **[浏览器]** | Playwright 无头系统 Chrome 操作独立 QA 栈 | `/tmp/janus_ui/qa_table/harness_table.py` 驱动；真实鼠标/键盘、DOM 快照、计算样式、截图 |
| **[导出解析]** | 解析 PDF / Word / Markdown 导出文件 | `/tmp/janus_ui/qa_table/check_exports.py`：DOCX 解压 `word/document.xml`；PDF 用 PyMuPDF 渲染 PNG + 像素/几何分析 + QA 目检；MD 文本解析 |
| **[数据库]** | 只读查询 QA 库 `zhixu_table_qa_*` | `/tmp/janus_ui/qa_table/db_util.py` 或 `mysql -h127.0.0.1 -P3307 -uroot -proot <QA库>`；核对 `pages.content`、`page_versions.content`、`revision`、`collab_version` |
| **[命令/构建]** | 命令行检查 | `mvn -q -DskipTests package`、jar/class sha256、`npm run typecheck`、`npm run build`、`vue-tsc --noEmit`、构建产物检查、curl 探针 |

### 0.3 判定口径

| 判定 | 条件 |
| --- | --- |
| **PASS** | 该 AC 全部可观察预期均满足，证据可复现（同脚本/同步骤，截图 + DOM/DB/文件输出齐全） |
| **FAIL** | 任一预期不满足；记缺陷（§0.4），写明修复要求与需重新验证的范围 |
| **BLOCKED / UNVERIFIED** | 环境/依赖/权限导致无法执行；不计通过，写明原因与补验方式 |
| **N/A（P2 未实现）** | AC-30～AC-34 对应功能未实现或明确不做，按 PRD §6.3 记录为未实现，不计入 P0/P1 通过率 |

补充口径：
- 一条 AC 内有子项无法验证时整条不得判 PASS（补验，或判 FAIL/BLOCKED 并说明）。
- 单测通过不能抵消浏览器或导出失败；导出文件解析通过不能抵消编辑器保存/刷新失败。
- 「已保存」统一按：非协作路径等待 800ms 防抖/最长 2s 保存（`PUT /api/pages/{id}` 200）或协作路径等待 `/collab/steps` 200 + 快照落库（约 500ms，`pages.collab_version`/`revision` 变化），并以 QA 库 `pages.content` 实际内容为证；仅界面 toast/按钮状态不作为保存成功依据。
- 「1 步撤销」统一按：一次 `⌘Z`（Playwright `Meta+Z`；另抽测 `Control+Z` 在 macOS 上是否同样生效，差异记为环境观察不单独判缺陷，除非 PRD 明确要求）回到操作前状态；必要时 `⌘⇧Z` 校验重做。
- 「刷新保持」统一按：保存落库 → `page.reload()` → 重新等待 `.ProseMirror table` 就绪 → 对比操作前快照。
- 「协作者 B 端」统一按：独立浏览器 context 登录 `qa-editor2` 打开同页，不共享 Cookie/缓存；对协作页等待 OT 广播（≤3s 轮询 DOM）。
- 表格行/列/单元格位置默认按 **DOM 顺序**（`table > tbody > tr` 与每行 `th/td` 的 `cellIndex`）描述；存在 `colspan/rowspan` 时「视觉位置」另行注明。

### 0.4 缺陷记录模板（每条 FAIL 必填）

```
编号：BUG-AC<xx>-<序号>　严重程度：阻断（P0）/ 严重（P1 核心交互/数据）/ 一般 / 轻微
类型：缺陷 / 未实现 / 需求歧义 / 环境问题 / 已知限制 / 与 PRD 假设不符
关联 AC / F：
前置：账号、空间、页面（id/publicId）、夹具、浏览器与视口、代码/构建指纹
复现步骤：1) … 2) … 3) …（可执行的 harness 调用或鼠标/键盘序列）
实际结果：DOM 属性/计算样式、界面、网络请求、DB 行、导出文件指标
预期结果：引用 PRD AC 原文或条款
影响范围：哪些 AC、数据是否已落库/导出、哪些角色
证据：截图/DOM JSON/导出文件/DB 输出路径（§8）
需重新验证范围：修复后至少复验的 AC 与相邻回归点
```

分类口径：**缺陷**=已实现但行为错误；**未实现**=PRD 要求入口/功能缺失（结论仍 FAIL，注明非缺陷）；**需求歧义**=PRD/AC 未定义且无默认口径（记录实际行为、提交负责人裁定）；**与 PRD 假设不符**=实现偏离 A-1～A-14 默认口径；**环境问题**=端口/数据库/依赖/浏览器/工具问题，不计产品缺陷，重跑；**已知限制**=PRD §2.2 明确不做，单独登记不计 AC。

---

## 1. 独立 QA 环境方案（隔离、可重复、不碰用户环境）

### 1.1 本机现状与禁区（任务说明 + 团队记忆 + 本机核对）

| 事实 | 约束 |
| --- | --- |
| 用户现有服务：`localhost:5173`（Vite 前端）与 `localhost:8765`（Java 后端），用户浏览器已打开知序/飞书标签页 | **不停止、不重启、不连接、不访问 5173/8765；不操作标签页 0/1；不使用用户 Chrome Profile** |
| 测试 MySQL：`127.0.0.1:3307`，`root/root`（`3306` 的 homebrew MySQL 因缺 `libicuuc.70.dylib` 崩溃不可用） | **不读写 `zhixu_kb` 及任何既有库（含 `zhixu_board_qa_*`）；只用 `zhixu_table_qa_<batch>`** |
| CDP 中继 `127.0.0.1:9333`（`/tmp/janus_ui/relay.mjs`，接用户 Chrome） | 本验证**不使用** 9333 中继；Playwright 自启无头 Chrome（独立临时 profile、单一 CDP 连接），不会触发 Chrome 144+ 的每连接远程调试授权框。若需人工补测，**只读**查看 `/health`，不操作标签页 |
| `/tmp/janus_ui/qa`（画板 QA 栈）使用端口 18765/15173、库 `zhixu_board_qa_*` | 本轮**不复用其端口与库**，脚本独立放 `/tmp/janus_ui/qa_table/`，避免与画板 QA 或 T4 实现进程冲突 |
| 本 worktree 为 detached HEAD，当前无 `web/node_modules`、无 `target/` | 前端启动前在 worktree `web/` 按项目方式 `npm ci`（离线失败先与负责人确认依赖准备方式）；后端每次 `mvn package` 生成 `target/knowledge-base-2.0.0.jar`（Java 21 可用，`mvn package` 需前台运行，不用 `&` 后台化） |
| 本机工具：Python 3（`playwright`、`PIL`、`fitz`=PyMuPDF 可用）、系统 Chrome、`mysql`、`mvn`、`java`、`node`；无 `pdftotext/pdfinfo/pypdf` | PDF 检查用 PyMuPDF 渲染 PNG + 像素/几何分析 + QA 目检；DOCX 用 `zipfile + ElementTree` 解析 |
| 团队记忆：`nohup` 后台进程可能被 Bash 工具超时回收；`mvn ... &` 可能卡住 | QA 进程用 `/tmp/janus_ui/qa_table/launch.py`（`start_new_session=True`）启动；`mvn package` 前台执行 |
| 团队记忆：空库无演示账号（后端不自动写入用户） | 用 `seed_users.py` 以 `PasswordHasher.java` 同参数（PBKDF2-HMAC-SHA256、240000 次、16 字节 hex 盐、32 字节输出）向 QA 库插入账号 |

### 1.2 独立环境参数（固定值；冲突时记录并替换）

| 项 | 值 |
| --- | --- |
| worktree 根 | `WT=/Users/zhangwenzheng/.janus/work/runs/rmxtys1y8`（脚本默认值，可用环境变量 `WT` 覆盖；用 `git -C "$WT"`，不改分支、不在用户主仓库操作） |
| QA 根目录 | `QA=/tmp/janus_ui/qa_table`（脚本、日志、证据、导出；**不进仓库**） |
| 后端端口 | **18777**（避开用户 8765、画板 QA 18765；T7a 设计时观察到另一工作区 `rmxskejfq` 的 QA 栈临时占用 18766，故本轮再错开） |
| 前端端口 | **15177**（避开用户 5173、画板 QA 15173；T7a 设计时 15175 也被其他进程占用）；Vite `--host 127.0.0.1 --port 15177 --strictPort`，`KB_API_TARGET=http://127.0.0.1:18777` |
| QA 数据库 | 每批独立：`zhixu_table_qa_<batch>`（默认 `zhixu_table_qa_t7`；复验用 `_r2` 或重建） |
| 上传目录 | `/tmp/janus_ui/qa_table/uploads`（`KB_UPLOAD_DIR`） |
| 后端产物 | `$WT/target/knowledge-base-2.0.0.jar`（构建产物，不入库） |
| PID / 日志 | `/tmp/janus_ui/qa_table/run/{backend,frontend}.pid`；`/tmp/janus_ui/qa_table/logs/{backend,frontend,mvn-package}-<batch>.log` |
| 账号 | `admin/admin123`（系统 admin，建空间/成员）、`qa-editor/QaEditor123!`（editor 角色，账号 A）、`qa-editor2/QaEditor2!`（editor 角色，账号 B）、`qa-reader/QaReader123!`（reader 角色，只读） |
| 入口 URL | `http://127.0.0.1:15177/wiki/login` → `http://127.0.0.1:15177/wiki/pages/{publicId}` |
| 视口 | 默认 1440×900（AC-11 另测 1280×720），`deviceScaleFactor=1`，无头模式 `headless=True` |

> 端口被占时：`lsof -nP -iTCP:18777 -sTCP:LISTEN` / `:15177`；只处理自己 PID 文件中的进程，不 kill 不属于本次 QA 的进程。

### 1.3 冻结快照与构建指纹

含义：QA 验证期间**代码与构建产物冻结**，验证对象可追溯、不随并行工作漂移。

1. 验收开始与结束各执行一次：`WT=$WT bash /tmp/janus_ui/qa_table/tree_md5.sh $E/md5-start.txt`（结束写 `md5-end.txt`）。记录：
   - `git rev-parse HEAD`、`git status --short`、`git diff` 的摘要（worktree 处于 detached HEAD 且本轮改动未提交，md5 才反映真实工作内容）；
   - 表格相关源码 md5：`web/src/editor/*`、`web/src/transfer/*.ts`、`web/src/styles/editor.css`、`web/src/views/PageView.vue`、`web/src/components/HistoryPanel.vue`、`web/scripts/run-tests.mjs`、`web/package.json`、`web/package-lock.json`、`src/main/java/com/zhixu/kb/common/HtmlSanitizer.java`、`page/PageService.java`、`page/PageController.java`、`page/PageCollabService.java`；
   - 后端 `target/knowledge-base-2.0.0.jar` sha256 与 jar 内 `BOOT-INF/classes/com/zhixu/kb/common/HtmlSanitizer.class` sha256（并与 `target/classes/.../HtmlSanitizer.class` 对比一致）。
2. 冻结规则：`md5-start.txt` 与 `md5-end.txt` 不一致时，必须按差异文件列出受影响的 AC 并在报告中注明重跑范围；无法重跑则相关 AC 判 BLOCKED。
3. 前端启动后记录页面实际加载的源码指纹（Vite 直接服务 worktree 源码）；Playwright 每次新建 context，避免旧缓存。
4. 数据库「冻结快照」= 从空库 `DROP/CREATE zhixu_table_qa_<batch>` 起，由 `schema.sql` 自动建表 + 脚本确定性写入账号/空间/夹具；夹具 HTML 由 `fixtures_table.py` 生成且内容固定，**不依赖 `zhixu_kb` 实况数据**。旧文档兼容夹具用人工构造的存量形态页面，不拷贝生产库。

### 1.4 后端重新打包与重启检查（P0 阻断项前置，强制）

修改 `HtmlSanitizer.java` 后不重新 `mvn package` 并重启，旧 jar 会剥离 `data-bg-color`/`data-text-align`/`data-valign`，导致 P0 假失败或误判；反之若未重启却看到属性保留，说明连到了旧进程/错库，必须停下排查。

```bash
export WT=/Users/zhangwenzheng/.janus/work/runs/rmxtys1y8
export QA=/tmp/janus_ui/qa_table
export BATCH=t7; export RUN=t7_r1
E="$QA/evidence/$RUN"; mkdir -p "$E"

# 0) 源码/构建指纹
bash "$QA/tree_md5.sh" "$E/md5-start.txt"

# 1) 独立 QA 库（只 drop/create zhixu_table_qa_*）
bash "$QA/qa_env.sh" reset-db "$BATCH"

# 2) 前台重新打包（退出码必须 0；日志保存）
bash "$QA/qa_env.sh" build "$BATCH"
#    → 输出 target/knowledge-base-2.0.0.jar sha256 + HtmlSanitizer/PageService/PageController class sha256

# 3) 启动 QA 后端（18777，连接 3307 的 zhixu_table_qa_t7）
bash "$QA/qa_env.sh" start-backend "$BATCH"
#    → 记录 backend.pid、进程 lstart、jvm 命令行、启动日志；等待 /api/auth/me 返回 401

# 4) 写入 QA 账号
bash "$QA/qa_env.sh" seed-users "$BATCH"

# 5) 白名单实时探针（用运行中的 QA 后端走 AC-01 payload，必须 exit 0）
RUN="$RUN" bash "$QA/qa_env.sh" whitelist-probe "$BATCH"
#    → evidence/<run>/AC-01/sanitizer-probe.json：API 回读与 QA 库 pages.content 一致，
#      data-bg-color="#fde2e2"/data-text-align="center"/data-valign="middle" 保留，
#      style/onclick/script/非法值被移除，单元格文本 x/y 保留

# 6) 启动 QA 前端（15177，代理到 18777）
bash "$QA/qa_env.sh" start-frontend "$BATCH"
bash "$QA/qa_env.sh" probe "$BATCH"     # 后端 401 / 前端 200 / 代理 401
```

**「新包已生效」证据（每次后端返工/重启后重做）**：
1. `logs/jar-sha256-<batch>.txt` 与 `logs/jar-class-HtmlSanitizer-<batch>.txt`；如重启前已有旧记录，旧 sha 保存为 `.before-restart.txt` 并与新 sha 不同；
2. `logs/backend-proc-<batch>.txt` 中进程 `lstart` 晚于 jar 构建时间；JVM 命令行指向 `$WT/target/knowledge-base-2.0.0.jar`；`KB_DB_URL` 指向 `zhixu_table_qa_<batch>`；
3. `AC-01/sanitizer-probe.json` 中 `"ok": true`；
4. 若仓库有 Java 测试，`mvn -q test` 结果一并保存（见 AC-29）。

**重启标准步骤**：`bash "$QA/qa_env.sh" restart-backend "$BATCH"`（先杀 pid 文件中进程并确认 18777 释放 → 重新 `build` → `start-backend` → `probe`），随后重跑 `whitelist-probe` 并重新造数（旧库内容已被旧包清洗过的夹具需重建或重新 seed）。

### 1.5 账号、空间与测试数据策略

1. 全部测试空间/页面建在 `zhixu_table_qa_<batch>`；账号由 `seed_users.py` 通过 SQL 插入（初始无管理员，无法走 API 建号）。
2. `seed_table_data.py --run <run>`：admin 通过 QA 后端 API 建空间 `表格QA-<run>`；`GET /api/admin/users` 取 userId；`PUT /api/spaces/{spaceId}/members/{userId}` 添加 `qa-editor`(editor)、`qa-editor2`(editor)、`qa-reader`(reader)；按 §2 夹具清单 `POST /api/spaces/{spaceId}/pages` 建页；对 `FIX-ILLEGAL-RAW`、`FIX-ILLEGAL-EXPORT-RAW` 建页后直接用 SQL 改写 QA 库 `pages.content`（绕过创建时清洗，用于测「保存清洗」）；最后回读 `FIX-LONG-B` 验证新白名单已生效（缺属性时脚本 exit 1 并告警）。输出 `evidence/<run>/fixtures/pages.json`（页面 id/publicId/URL/夹具名）。
3. 每条需要「干净表」的纯交互 AC 使用独立页面或独立新建表（`/` 菜单），失败/污染后重新建页重跑，不复用被改脏的页面。
4. 直接写 QA 库仅用于造数（raw 非法值夹具）；写入后如需避免协作服务缓存，重启 QA 后端或新建页面。不写 `zhixu_kb`、不写非 `zhixu_table_qa_*` 库。
5. 账号权限：只读用例只用 `qa-reader`（空间 reader 角色），不改演示空间成员；协作用例只用 `qa-editor` 与 `qa-editor2` 两个独立 context。

### 1.6 浏览器自动化与输入隔离方案

- **驱动**：Python Playwright（`sync_playwright`）+ 系统 Chrome 无头：`chromium.launch(headless=True, executable_path='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')`。Playwright 自建临时 profile 与单一 CDP 连接，**不连接用户 Chrome、不使用 9333 中继、不操作标签页 0/1、不触发远程调试授权框**。
- **会话隔离**：每个场景/账号 `browser.new_context(viewport=..., accept_downloads=True)`；A/B 协作各起一个 `EditorSession`（独立 `launch` 亦可，共用同一 browser 时用两个 context）。新 context 天然隔离 Cookie/localStorage/剪贴板权限。
- **登录**：`/wiki/login` 表单（`input[autocomplete="username"]`、`input[type="password"]`、按钮「登录」）；或 API 注入 Cookie（实现异常时兜底，记录方式）。
- **真实输入**：鼠标拖动用 `page.mouse.move/down/move(steps)/up`（多步、步间 20ms）触发真实 pointer 事件；键盘用 `page.keyboard.press`（macOS `Meta`=⌘、`Shift`、`Alt`、`Control`）；不直接改编辑器内部状态伪造结果。**拖动类结论若 `pointermove` 计数为 0 则作废**（团队记忆教训）。
- **剪贴板**：
  - context 授予 `clipboard-read`/`clipboard-write`（origin `http://127.0.0.1:15177`）；用 `navigator.clipboard.read()` 读 `text/plain` 与 `text/html`，`navigator.clipboard.write([ClipboardItem])` 预置粘贴内容。
  - 知序工具栏「复制」/块菜单「复制」「剪切」是真实写系统剪贴板的入口，优先用它验证写入内容。
  - 粘贴：先尝试真实 `Meta+V`；经验上无头/中继环境可能只派发 keydown 不产生原生 paste 事件（T1 §7 团队记忆）。若 DOM 未变化，回退为页面内 `ClipboardEvent('paste', {clipboardData: DataTransfer})` 合成事件派发到活动 `.ProseMirror`，并在证据 JSON 的 `paste_methods` 与本 AC 证据中**明确标注「合成粘贴事件」**；同轮另记录真实键盘粘贴是否生效。macOS 无头 Chrome 可能落到系统剪贴板：执行前 `pbpaste > run/clipboard.bak`，结束后尽量恢复，不把用户剪贴板内容写入报告。
  - 剪切：优先真实 `Meta+X` 或工具栏/块菜单「剪切」；回退 `document.execCommand('cut')`（T1 做法）并标注。
- **中文 IME**：用 CDP `Input.imeSetComposition` + `Input.insertText`（`context.new_cdp_session(page)`）驱动真实组合管线验证「组合态不跳格/不触发快捷键/中文与标点正确落入当前格」；无头环境无法取证系统候选窗外观，报告中标注「IME 候选窗/真实选词以人工在带系统输入法的浏览器补验一次」（若无法补验，该项标 PARTIAL 并在 AC-24 说明）。
- **下载/导出**：`page.expect_download()` → `download.save_as($E/exports/...)`，记录 `suggested_filename`、大小、sha256；不写 `~/Downloads`。
- **观测**：`page.on('pageerror')`、`page.on('console')`（error）、`page.on('request')` 记录 `/api/` 写请求（方法/URL/body 摘要/时间）以核对保存/协作/撤销/只读无写入；截图与 JSON 快照写入 `evidence/<run>/`.
- **只读账号**：独立 context 登录 `qa-reader`。
- **不执行**：不打开用户 Chrome、不访问 `localhost:5173`/`8765`、不向真实用户页面/空间写入任何数据。

### 1.7 结束与清理

```bash
bash /tmp/janus_ui/qa_table/qa_env.sh stop           # 只杀 pid 文件中的 QA 进程
lsof -nP -iTCP:18777 -sTCP:LISTEN; lsof -nP -iTCP:15177 -sTCP:LISTEN   # 期望无输出
# 批末按负责人要求保留证据后删除 QA 库（只删 zhixu_table_qa_*）
mysql -h127.0.0.1 -P3307 -uroot -proot -e "DROP DATABASE IF EXISTS zhixu_table_qa_t7;"
```

---

## 2. 固定夹具与测试数据构造

所有夹具内容定义在 `/tmp/janus_ui/qa_table/fixtures_table.py`，由 `seed_table_data.py` 通过 QA 后端 API 建页（raw 非法值页另用 SQL 直写 QA 库）。夹具 HTML 为存储形态，单元格颜色/对齐使用 `data-*` 属性，**不依赖 `style`**；`colwidth` 按 Tiptap 往返约定写成逗号分隔列宽数组（如 `colwidth="48,150,100,100,100"`，见 `docs/reviews/shortcuts-review.md:276`；造数后首轮核对编辑器解析/再保存后格式不变，若实现约定不同以实现为准并在报告记录，不判缺陷）。

### 2.1 夹具清单

| 夹具页（标题） | 内容与要素 | 用途 AC |
| --- | --- | --- |
| `FIX-LONG-A` | **17 行 × 5 DOM 列**（序号列 48px + 4 数据列 `150,100,100,100`，总宽约 498px，总高 17×40≈680px > 640px）：首行全 `th`（首格空 =「序号」表头）+ `tr[data-sticky-row=true]`；`table[data-serial=true]`；第 1 数据行第 1 格 `data-bg-color="#fde2e2" data-text-align="center" data-valign="middle"`；第 2 行末格 `#fff2cc` + 右对齐；第 4 行第 1 格 `#cfe2f3` + 居中 + 顶对齐；第 5 行第 0 格左对齐 + 底对齐；视觉行 2–3、数据列 1–2 合并（锚点 `rowspan=2 colspan=2` 文本「合并锚点M」）；第 6 行 `height="120"`；长文本单元格「R2长文本单元格：…」需换行；末行末格「R16C3-最后一行」 | AC-04、05、07、27 |
| `FIX-LONG-B` | **17 行 × 6 DOM 列**（序号列 48px + 5 数据列 `150,100,100,100,100`，总宽约 598px），其余样式同上，末行末格「R16C4-最后一行」（PRD AC-04「17×5 数据列」口径变体，与 A 同时跑消除歧义） | AC-04、05、06、27 |
| `FIX-LONG-PLAIN` | 17 行 × 5 数据列（无序号列，`150,100,100,100,100`），无首行吸顶，用于对照 PDF 不被裁切与列宽比例 | AC-04、05 对照 |
| `FIX-LEGACY` | 存量兼容文档：表 1 `table[data-serial=true][data-sticky-header="both"]`，首行 `<th>`，`colwidth="100,120,100"`，`tr height="96"`，旧 3 色 `#fff2cc/#d9ead3/#cfe2f3` + `data-text-align`；表 2 新式 `tr[data-sticky-row=true]` + `th/td[data-sticky-column=true]`；正文段落「LEGACY-DOC」；另含无颜色的旧格（验证不回填） | AC-07、25 |
| `FIX-ILLEGAL` | 经 API 创建（测试**创建时**白名单清洗）：AC-01 payload（合法格 `#fde2e2/center/middle/style=color:red` + 非法格 `javascript:alert(1)/evil/center/onclick`）+ `<script>` | AC-01、08 |
| `FIX-ILLEGAL-RAW` | 建页后 SQL 直写 QA 库（绕过创建清洗）：illegal_table_html（含 `style="background:url(javascript:...)"` 等） | AC-08（保存时清洗） |
| `FIX-ILLEGAL-EXPORT-RAW` | SQL 直写 QA 库：`#123456`、`justify`、`baseline`、`style="background:red/color:blue"` 与合法 `#fde2e2/center/middle` | AC-08（保存 + PDF/Word 导出） |
| `FIX-BASE3` | 3×3 空内容表，文本 `B3-r{行}C{列}`（`table_html(3,3)`） | AC-02、03、10、12、13、14、15、19、21、22、24 |
| `FIX-BASE5` | 5×5 表，文本 `B5-r{行}C{列}` | AC-17、18、25 |
| `FIX-BASE6x5` | 6×5 表，文本 `P6-r{行}C{列}`（AC-20 复制粘贴源；测试时把 (0,0)(0,1)(1,0)(1,1) 改为 A1/B1/A2/B2 并给 (0,1) 设背景） | AC-20、22 |
| `FIX-FIVECOL` | 3 行 × 5 数据列，`colwidth="150,100,100,100,100"`（总宽 550），文本 `FC-r{行}C{列}` | AC-16 |
| `FIX-SERIAL5` | 4 行 × 5 DOM 列（序号 + 4 数据列，首行表头 `th`），文本 `S5-r{行}C{列}` | AC-06、15、16（带序号均分变体从本页加列或新建） |
| `FIX-SERIAL3` | **表头 + 3 数据行**，3 DOM 列（序号 + 2 数据列），`table[data-serial=true]`，序号格存储为空 | AC-06 |
| `FIX-NESTED-HISTORY` | 历史遗留嵌套表（`td` 内含 `table`） | AC-23 兼容观察（不计 AC） |
| `FIX-COLLAB` | 3×3 表（协作页） | AC-26 |
| `FIX-READONLY` | 复用 `long_b` 形态 | AC-27、18（只读部分） |

辅助动态数据（脚本内常量，不建页）：
- 外部 HTML 粘贴载荷 `EXT_PASTE_HTML`：3 列 × 2 行外部表格，含 `colspan=2`、`style="background-color: rgb(255,0,0)"`、`style="text-align: right"`（验证外部仅保留文本/行列/合并，不导入内联样式）。
- 纯文本 TSV `TSV_PLAIN = "P1\tP2\nQ1\tQ2"`。
- 复制粘贴用 2×2 知序内容：`A1`（`(0,0)`）、`B1`（`(0,1)`，带背景色 `#fde2e2` 与居中）、`A2`、`B2`。
- 列越界粘贴（2×2 从 4 列表最后一行最后一列粘贴）、行越界粘贴（4 行从仅 1 行的表第 1 行粘贴）：测试脚本用 API 新建页面（`table_html(1,4)`、`table_html(1,2)`）或页面内 `+` 调整。

### 2.2 造数流程图

```
reset-db(QA库)
  → build jar + start QA backend(18777, 3307/zhixu_table_qa_<batch>)
  → seed-users (SQL: admin + qa-editor + qa-editor2 + qa-reader)
  → whitelist-probe (AC-01 payload via API → 必须 ok=true)
  → start QA frontend(15177)
  → seed_table_data.py (API 建空间/成员/夹具页 + SQL 直写 2 个 raw 非法值页)
  → evidence/<run>/fixtures/pages.json
```

只读核对命令：

```bash
Q() { mysql -h127.0.0.1 -P3307 -uroot -proot -N "zhixu_table_qa_${BATCH}" -e "$1"; }
Q "select id,public_id,title,revision,collab_version,length(content) from pages order by id"
Q "select content from pages where id=<PAGE_ID>"
Q "select id,kind,name,collab_version from page_versions where page_id=<PAGE_ID> order by id desc limit 10"
Q "show tables"   # 核对未新增表格专用表
```

---

## 3. 验收标准逐条测试方案（AC-01～AC-29）

> 通用前置：§1.4 已完成（独立 QA 栈运行中、jar/class 指纹已记录、whitelist-probe 通过、夹具已 seed、`md5-start.txt` 已记录）；除特别说明外浏览器视口 1440×900、编辑账号 `qa-editor`。每条 AC 的证据存放在 `/tmp/janus_ui/qa_table/evidence/<run>/` 下按 `AC-xx/` 或 `screenshots/AC-xx_*`、`exports/AC-xx_*`、`db/AC-xx_*` 归档（§8）。

### 3.1 P0 阻断项

#### AC-01 后端白名单放行表格样式属性与值校验（F-01）

- **前置**：`mvn package` 已完成且新 jar 已在 QA 栈 18777 启动；`HtmlSanitizer.java` 已改为放行 `data-bg-color`/`data-text-align`/`data-valign`（不放行 `style`）并按值校验；如仓库有 Java 单测则已编译。
- **步骤**：
  1. **[单测]** 若实现提供 `HtmlSanitizer` 单测（`mvn -q test -Dtest=HtmlSanitizerTest` 或 `mvn -q test`），运行并保存输出；核对测试用例覆盖 AC-01 的输入与断言（合法三元组保留、`style` 剥离、非法值剥离、`onclick`/`<script>` 移除、内容保留）。
  2. **[浏览器/API]** 运行 `RUN=<run> bash /tmp/janus_ui/qa_table/qa_env.sh whitelist-probe <batch>`（即 `sanitizer_probe.py`）：以 admin 调 `POST /api/spaces/{id}/pages` 提交 AC-01 payload，再 `GET /api/pages/{id}` 回读并与 QA 库 `pages.content` 比对。
  3. **[数据库]** 直接 `select content from pages where id=<probe页>` 与 API 回读对比一致。
  4. 额外核对 `FIX-ILLEGAL`（经 API 创建页）存储内容同样是清洗后的结果。
- **可观察预期**：第 1 格保留 `data-bg-color="#fde2e2"`、`data-text-align="center"`、`data-valign="middle"`，`style` 被剥离、内容 `x` 保留；第 2 格非法 `data-bg-color`/`data-text-align`/`data-valign` 被移除，`onclick` 被移除，内容 `y` 保留；`<script>` 被移除；`style` 属性不出现在任何单元格（含 `background:url(...)`）；API 与 QA 库内容一致。
- **验证方法**：**[单测] + [浏览器/API] + [数据库]**。
- **判定口径 / 证据**：`sanitizer-probe.json` 全部 `checks[].ok=true` 且 `"ok": true`；Java 单测（若有）退出码 0。证据：`AC-01/sanitizer-probe.json`、`logs/mvn-test.log`、`logs/jar-class-HtmlSanitizer-<batch>.txt`。若仓库无 Java 测试基建，按 PRD AC-29 以 `sanitizer_probe.py` 作为替代验证并在报告注明。

#### AC-02 背景色/水平对齐/垂直对齐全链路保存与渲染（F-01、F-02、F-03）

- **前置**：独立 QA 栈；`qa-editor`(A)、`qa-editor2`(B)、admin 可用；`FIX-BASE3` 页面已保存（协作模式）。
- **步骤**：
  1. **[浏览器]** A 登录打开 `FIX-BASE3`，等待 `.ProseMirror table` 就绪（`tables()` 快照基线）。
  2. A 拖选 2×2 区域（或单格分别设置两格）：给格 1 设背景 `#fff2cc`（旧黄色板入口），格 2 设背景 `<16 色板任一合法色>`（如浅红 `#fde2e2`，色值从弹出浮层按钮的 `data-color` 读取）；对两格设水平居中对齐、垂直居中对齐（工具栏对齐子菜单/按钮）。
  3. 等待保存落库：`wait_saved()` 后查 QA 库 `pages.content`（或轮询 `revision`/`collab_version` 变化）：确认两个格出现对应 `data-bg-color`、`data-text-align="center"`、`data-valign="middle"`，且无依赖 `style`。
  4. 刷新 A 页面（`page.reload()`）；重新读取 `tables()`。
  5. B（独立 context）登录打开同一页，读取 `tables()`。
  6. A 点击页头「历史版本」→ 打开包含刚保存内容的版本预览（`.version-preview .ProseMirror`），读取预览内表格（`tables('.version-preview')`）。
  7. 对四处（编辑区、刷新后、B 端、历史预览）逐格断言 DOM 属性与计算样式：`data-bg-color` 非空、`data-text-align="center"`、`data-valign="middle"`；`getComputedStyle` 的 `backgroundColor` 非透明且与色值一致（`rgb(...)` 对应）、`textAlign==="center"`、`verticalAlign==="middle"`。
  8. **[导出解析]** 另用该页导出 PDF/Word 留档（与 AC-04/05 联动，历史预览路径只需 DOM/渲染验证）。
- **可观察预期**：四处目标格 DOM 均有 `data-bg-color`、`data-text-align="center"`、`data-valign="middle"`；计算样式背景非透明、水平居中、垂直居中；刷新/他端/历史预览与编辑态一致；QA 库 `pages.content` 与 `page_versions.content` 均保留属性。
- **验证方法**：**[浏览器] + [数据库] + [导出解析]**。
- **判定口径 / 证据**：四处快照逐格比对全部满足为 PASS；任一处缺失/不一致为 FAIL（属 P0 阻断）。证据：`AC-02/*_tables.json`、`screenshots/AC-02_*.png`、`db/AC-02_page_content.txt`、`db/AC-02_version_content.txt`、`exports/AC-02_*.{pdf,docx}`。

#### AC-03 对齐 6 项切换与单步撤销（F-03、F-12）

- **前置**：A 打开 `FIX-BASE3`；表格 3 列完好。
- **步骤**：
  1. 拖选跨 3 列的一行 3 格区域。
  2. 依次通过对齐子菜单设置：水平左对齐 → 水平居中 → 水平右对齐 → 垂直顶部对齐 → 垂直居中 → 垂直底部对齐；每设置一项记录 DOM 属性（`data-text-align` / `data-valign`）与计算样式，确认仅选中 3 格变化、未选中格不变。
  3. 每次设置后执行一次 `⌘Z`，确认该次设置被完整回滚（选中 3 格恢复原值或属性移除）；重做 `⌘⇧Z` 恢复一次抽测。
  4. 重新依次设置最终状态（例如水平居中 + 垂直居中），等待保存落库，刷新页面后核对属性仍在。
  5. 检查「未设置垂直对齐的格无 `data-valign`」：在刷新前后对未参与操作的格断言 `hasAttribute('data-valign') === false`。
- **可观察预期**：每项分别写为 `data-text-align="left|center|right"`、`data-valign="top|middle|bottom"` 且仅作用于选中格；未设置的格无 `data-valign` 属性、未设置的 `data-text-align` 无属性；六项切换各 1 步撤销可回滚；保存刷新后保持。
- **验证方法**：**[浏览器] + [数据库]**。
- **判定口径 / 证据**：六项属性值、作用范围、撤销步数、刷新保持全部满足为 PASS。证据：`AC-03/align_steps.json`（每步 attrs + computed + undo 前后快照）、截图、DB 片段。

#### AC-04 PDF 导出保真（F-04）

- **前置**：`FIX-LONG-A`、`FIX-LONG-B`、`FIX-LONG-PLAIN` 已保存并确认 QA 库 `pages.content` 含全部属性（背景/对齐/合并/列宽/行高/吸顶/序号）；`check_exports.py` 可用（PyMuPDF/Pillow）。
- **步骤**：
  1. **[浏览器]** 打开 `FIX-LONG-A`，先用 `tables()` 记录编辑态几何：表格总高（应 > 640 CSS px）、各列宽、17 行文本、末行文本、着色格位置、合并格位置；确认 `.tableWrapper` 内部滚动未影响存储与导出源数据。
  2. 通过页头「更多」菜单 →「导出为」→「PDF（.pdf）」触发导出（`export_via_ui('pdf')`），保存到 `evidence/<run>/exports/AC-04/FIX-LONG-A.pdf`，记录文件名/大小/sha256。
  3. **[导出解析]** 运行 `python3 /tmp/janus_ui/qa_table/check_exports.py pdf <pdf> --out <dir> --json <report>`，得到页数、页面尺寸、渲染 PNG（`page-1.png` 等）、内容包围盒、非白像素分布、主色统计。
  4. 对 `FIX-LONG-B` 与 `FIX-LONG-PLAIN` 重复 1～3。
  5. 逐项核对：
     - **全部 17 行可见、不截断**：渲染 PNG 中表格内容纵向跨满全部 16 个行间区域；统计每一行带（按行高约 40px 的周期或检测文本/背景墨迹）17 个行带均有内容；末行标记「R16C*-最后一行」在渲染图底部可见（QA 用图片查看工具目检 `page-1.png` 并在报告记录；对裁切敏感时可把导出图与编辑态表格截图同比例对照）。注意排除 `.tableWrapper` 的 `max-height:min(70vh,640px)` 裁切（若被裁切，17 行中仅前约 16 行/640px 可见）。
     - **列宽比例**：从渲染 PNG 检测列分隔位置或各列文本起始 x 坐标，`FIX-LONG-A` 序号列:数据列 ≈ 48:150:100:100:100；`FIX-LONG-B` ≈ 48:150:100:100:100:100；`FIX-LONG-PLAIN` ≈ 150:100:100:100:100（第一列明显宽于第二列，约 1.5 倍）；整表按页面内容宽等比缩放但**不变成等分**（各列视觉宽度相等即 FAIL）。
     - **着色格**：在渲染图对应格中心/区域采样像素，`#fde2e2`（约 `rgb(253,226,226)`）、`#fff2cc`、`#cfe2f3` 对应背景色出现（允许抗锯齿/缩放 ±8 RGB 容差）；`check_exports.py` 的 `top_light_colours` 辅助核对。
     - **对齐**：居中格文本在格内水平居中，右对齐格文本靠右（按格内文本像素质心与格边界对比或目检）；垂直对齐格文本偏上/偏中/偏下可辨。
     - **合并格**：锚点格跨 2 行 2 列（无中间分隔线，文本「合并锚点M」只出现一次）。
     - **序号列**：首列每数据行显示数字 1…17（有表头行时首格为「序号」）；渲染图首列数据行带存在深色字形像素，且目检可读出数字；若实现把「序号」表头写入生成列，首行首列应可见「序号」。
     - **首行吸顶被拍平**：导出中首行只出现一次，不与后续行重叠（无文字叠影/无错位行高）。
     - **行高**：第 6 行 `height="120"` 对应行带明显高于普通行（约 3 倍高）。
     - **可读性**：页面不被缩到不可读（表格宽度占页面内容宽的比例合理，文字高度可辨；单长页或分页均可，只要不裁切）。
- **可观察预期**：全部 17 行可见（末行文本出现，无表格内部滚动裁切）；列宽比例与 `colwidth` 一致或整表等比缩放、不出现等分变形；着色格有对应背景色、对齐可见；首列为可见序号数字（有表头行时首格「序号」）；吸顶行不与后续行重叠；行高保留；PDF 页数/高度在 `MAX_PAGE_HEIGHT=14400` 与画布限制内未触发异常缩放/裁切。
- **验证方法**：**[浏览器] + [导出解析（PDF 渲染 + 像素/几何）] + 人工目检渲染图**。
- **判定口径 / 证据**：三份夹具的上述子项全部满足为 PASS；任一项（尤其长表裁切、列宽等分、颜色/对齐丢失、序号空白）为 FAIL（P0 阻断）。证据：`exports/AC-04/*.pdf`、`AC-04/*.json`、`exports/AC-04/render/page-*.png`、`screenshots/AC-04_editor.png`。

#### AC-05 Word（.docx）导出保真（F-05）

- **前置**：同 AC-04（同一批夹具页已保存）。
- **步骤**：
  1. **[浏览器]** 打开 `FIX-LONG-A`，页头「更多」→「导出为」→「Word（.docx）」导出并保存 `exports/AC-05/FIX-LONG-A.docx`；对 `FIX-LONG-B` 重复。
  2. **[导出解析]** 运行 `python3 /tmp/janus_ui/qa_table/check_exports.py docx <file> --json <report>`，必要时 `unzip -l`/解压 `word/document.xml` 人工核对。
  3. 逐项核对（XML 结构 + 文本）：
     - **列宽比例**：`w:tblGrid/w:gridCol` 宽度比例与 `colwidth` 一致（`FIX-LONG-A` ≈ 48:150:100:100:100；`FIX-LONG-B` ≈ 48:150:100:100:100:100；数据列不相等），各 `w:tc/w:tcW` 与列宽/跨列一致，总和接近页面内容宽（允许每列 ≤1 DXA 舍入误差）；合并格 `tcW` 为跨列宽度之和。
     - **背景**：着色格 `w:tcPr/w:shd` 存在且 `w:fill` 为对应颜色（十六进制，去 `#`，大小写不敏感；`#fde2e2`→`FDE2E2`、`#fff2cc`→`FFF2CC`、`#cfe2f3`→`CFE2F3`）。
     - **对齐**：水平对齐格段落 `w:jc w:val` 为 `center`/`right`/`left`（`FIX-LONG-A` 中 (1,1) center、(2,4) right 等）；垂直对齐格 `w:tcPr/w:vAlign w:val` 为 `center`/`top`/`bottom`（对应 `data-valign`）。
     - **合并**：锚点格 `w:gridSpan w:val="2"` 且 `w:vMerge w:val="restart"`（或等价垂直合并标记），后续被覆盖位置有 `w:vMerge` 延续标记或按实现正确表达；表格视觉回落为正确网格。
     - **表头行**：首行 `w:trPr/w:tblHeader` 存在；表头格为 `<w:th>` 语义（或加粗+底纹按实现；AC 要求 `tblHeader`）。
     - **序号列**：首列单元格文本为「序号」（表头行）与 1..17（数据行）**可见文本**；合并/跨行边界时序号按规则不重复错乱。
     - **无吸顶偏移**：XML 中无浮动表格定位（`w:tblpPr`）或行偏移样式；行内容按正常顺序；`w:trHeight` 若实现（P2 F-34）另记，不作为本条必过项。
     - 文件可被 Word/Pages 或 macOS 文本工具打开（可选用 `textutil -convert txt -stdout` 或解压完整性检查 `unzip -t` 退出码 0）。
- **可观察预期**：列宽按 `colwidth` 比例（非所有列等宽）；着色格存在 `w:shd` 填充；水平对齐有 `w:jc`、垂直对齐有 `w:vAlign`；合并格有 `w:gridSpan`/`w:vMerge`；表头行有 `w:tblHeader`；首列为可见数字文本（表头为「序号」）；无吸顶偏移样式。
- **验证方法**：**[浏览器] + [导出解析（DOCX XML）]**。
- **判定口径 / 证据**：两份夹具（A/B）上述 XML 断言全部满足为 PASS；任一项缺失/错误为 FAIL（P0 阻断）。证据：`exports/AC-05/*.docx`、`AC-05/docx-*.json`、`AC-05/document.xml`（抽存）。

#### AC-06 序号列在复制与导出中有可见数字（F-06）

- **前置**：`FIX-SERIAL3`（含 `data-serial=true` + 首行表头 + 3 个数据行）已保存；`FIX-LONG-B`/`FIX-LONG-A` 可用。
- **步骤**：
  1. **[浏览器]** 打开 `FIX-SERIAL3`，记录 `tables()`：DOM 4 行 × 3 列（首列为序号列，存储/初始单元格文本为空、`contenteditable=false` 或装饰态，按实现）。
  2. **整表复制**：拖选整个表格（4 行 × 3 列）→ 点击工具栏/更多里的「复制」（或块菜单「复制整表」，按实际入口）；用 `read_clipboard()` 读取 `text/plain` 与 `text/html`。
  3. **区域复制**：清除选区，拖选第 2–3 个数据行 × 2 列（含序号列的 2×2 或数据列 2×2，按 AC「选中 2×2 区域」取包含序号列的 2 行×2 列，覆盖序号 2 与 3 两行）→ 复制 → 读取剪贴板。
  4. **[导出解析]** 导出 PDF、Word、Markdown（`export_via_ui('pdf'/'docx'/'md')`），分别检查（PDF 渲染目检/像素行带；DOCX 解析文本；MD 文本）。
  5. **[数据库]** 复制与全部导出完成后查询 QA 库 `pages.content` 与最新 `page_versions.content`：核对 `table[data-serial="true"]` 仍在、序号列单元格存储文本仍为空（未被回写数字或「序号」）。
- **可观察预期**：
  - 整表 `text/plain` 首列为「序号」与 1、2、3（行间 `\n`、列间 `\t`）；区域 `text/plain` 首列为对应行号数字（2、3）；
  - `text/html` 首列单元格文本为数字/「序号」（如 `<td>1</td>`、`<th>序号</th>` 或等价），其余列文本与合并结构正确；
  - PDF/Word 首列显示 1、2、3（有表头行时首格「序号」）；Markdown 首列为数字列（首行表头「序号」按实现）；
  - 存储 HTML/数据库 `pages.content` 中序号列单元格仍为空文本（未被回写），`data-serial="true"` 保留。
- **验证方法**：**[浏览器（剪贴板读写）] + [导出解析] + [数据库]**。
- **判定口径 / 证据**：复制（整表/区域）、PDF、Word、Markdown、数据库五处全部满足为 PASS；序号列空白或存储被回写为 FAIL（P0 阻断）。证据：`AC-06/clipboard_full.json`、`AC-06/clipboard_range.json`、`exports/AC-06/*`、`db/AC-06_content.txt`、`AC-06/paste_methods.log`。

#### AC-07 存量文档兼容与不回溯回填（F-07）

- **前置**：`FIX-LEGACY` 已 seed（含旧 `data-sticky-header="both"`、`table[data-serial]`、`colwidth`、`tr height`、旧 3 色、`data-text-align`、`<th>`、`tr[data-sticky-row]`、`th/td[data-sticky-column]`、以及一个无背景色的旧格）。
- **步骤**：
  1. **[浏览器]** 打开 `FIX-LEGACY`，记录初始 `tables()` 快照与计算样式（含序号显示、吸顶 `position: sticky`、列宽、行高、表头 `<th>`、背景色、文字对齐）。
  2. 无修改等待保存或做一次轻微编辑（如在正文末尾追加空格再删除）触发保存落库；刷新页面；再次读取快照并与保存前逐项比对（属性集合、计算样式、几何）。
  3. 只读验证：用 `qa-reader` 打开同页，核对渲染一致（序号、吸顶、列宽、行高、表头、背景/对齐均保留）。
  4. 验证旧吸顶仍生效：页面滚动（或表格区滚动）观察旧 `data-sticky-header="both"` 表首行/首列的吸顶行为与改造前一致；随后在编辑器中对旧表的某行执行「行吸顶」切换操作，按现有逻辑核对旧 `data-sticky-header` 被迁移为 per-row/per-column 属性（`tr[data-sticky-row]`/`th/td[data-sticky-column]`），旧属性移除或按实现迁移，且页面显示不跳变；`⌘Z` 撤销恢复。
  5. **[数据库]** 查询 QA 库 `pages.content`，逐项断言：`data-serial="true"`、`data-sticky-header`、`tr[data-sticky-row]`、`th/td[data-sticky-column]`、`colwidth`、`tr height`、`data-bg-color`（旧 3 色）、`data-text-align`、`<th>` 均存在；对原先没有背景色的旧格断言仍无 `data-bg-color` 且计算背景透明/默认（未被自动补色）。
- **可观察预期**：上述属性保存后仍存在；渲染与保存前一致（序号、吸顶、列宽、行高、表头、背景/对齐）；旧 `data-sticky-header` 仍生效并在首次编辑吸顶后按现有逻辑迁移；已被剥离颜色的旧格不自动出现背景色。
- **验证方法**：**[浏览器] + [数据库]**。
- **判定口径 / 证据**：属性保留、渲染一致、迁移正确、无回填四项全过为 PASS；任一属性在保存/刷新/只读后丢失或旧格被补色为 FAIL（P0 阻断）。证据：`AC-07/before_after_tables.json`、`screenshots/AC-07_*.png`、`db/AC-07_content.txt`。

#### AC-08 非法值保存清洗与导出安全（F-02、F-03、F-04、F-05）

- **前置**：`FIX-ILLEGAL-RAW`、`FIX-ILLEGAL-EXPORT-RAW` 已通过 SQL 直写入 QA 库（原始内容含非法值/`style`/`onclick`/脚本）；`FIX-ILLEGAL`（API 创建）已存在。
- **步骤**：
  1. **[数据库]** 先记录 RAW 两个页面在库中的原始 `content`（确认确实含非法 `data-bg-color="#123456"`/`javascript:alert(1)`、`data-text-align="justify"/"evil"`、`data-valign="baseline"/"center"`、`style="..."`、`onclick`）。
  2. **[浏览器]** 打开 `FIX-ILLEGAL-RAW`，监听 `pageerror`/`dialog`（`alert` 不得弹出；若弹出立即记录 FAIL 并 dismiss）。确认编辑器能打开且不报错、内容 `x`/`y` 可见；做一次轻微编辑（输入空格后删除或触发保存）并等待保存落库。
  3. **[数据库]** 查询保存后的 `pages.content`：非法值被移除（`data-bg-color` 仅剩合法色板值或无；`#123456`/`javascript:`/`evil`/`baseline`/`justify` 不出现），`style` 属性不存在（检查 `style=` 字样），`onclick` 不存在，`<script>` 不存在；文本 `x`、`y`、`BAD-VALUES-KEEP` 等保留。
  4. **[浏览器]** 打开 `FIX-ILLEGAL-EXPORT-RAW`，等待加载并触发一次保存（同上），确认清洗后内容合法（`#123456` 等被移除、`#fde2e2/center/middle` 保留）；然后导出 PDF 与 Word 到 `exports/AC-08/`。
  5. **[导出解析]** Word：`check_exports.py docx` 断言无 `w:shd fill=123456`、无 `w:jc w:val="justify"`、无 `w:vAlign w:val="baseline"`；合法格的 `w:shd`/`w:jc`/`w:vAlign` 正确输出。PDF：`check_exports.py pdf` 渲染 PNG，断言无非法红色背景/异常对齐（目检 + 像素统计），内容可见。
  6. **[浏览器/API]** 核对 `FIX-ILLEGAL`（创建时清洗）库中内容与 API 回读一致，且页面无报错。
- **可观察预期**：非法值被移除且不报错；单元格内容保留；PDF/Word 不输出非法颜色/对齐；`style` 属性在保存后的 `content` 中不存在（除白名单外不被放行）；`onclick`/`<script>` 不出现。
- **验证方法**：**[数据库] + [浏览器] + [导出解析]**。
- **判定口径 / 证据**：清洗结果、无脚本执行、导出无非法样式三项全过为 PASS；残留 `style`/事件属性/非法值或导出输出非法样式为 FAIL（P0 阻断）。证据：`db/AC-08_raw_before.txt`、`db/AC-08_after.txt`、`exports/AC-08/*`、`AC-08/dialogs.json`、`screenshots/AC-08_*.png`。

### 3.2 P1 交互与回归

#### AC-10 选区感知浮动工具栏与防重叠（F-10）

- **前置**：`FIX-BASE3`（或 `FIX-BASE5`）编辑态，视口 1440×900。
- **步骤**：依次进入四种状态，并在每种状态采集 `floaters()`（可见 `.bubble-menu`/`.table-tools`/`[role=toolbar]` 及矩形）与 `tables()` 选区矩形：
  1. ① 单击单元格内空白处（光标在格内、空选区）；
  2. ② 在含文本单元格内拖选一段文字（非 CellSelection 文本选区；如 `B3-r0C0` 内一部分字）；
  3. ③ 在单元格上按住拖选 2×2 区域（CellSelection）；
  4. ④ 悬停后单击列选择条（选中整列）。
  每种状态验证：表格工具栏可见且可操作（点击一个只读安全或可回滚的按钮，如「复制」，确认有反馈/剪贴板变化）；统计同时可见的通用 `.bubble-menu`（不含 `.table-tools`）与 `.table-tools` 合计 ≤1；工具栏矩形与选区矩形不相交（`intersection area == 0`）且不超出视口；必要时翻转/钳制验证（滚动表格到视口底部附近再检查）。
- **可观察预期**：四种状态下表格工具栏均可见且可操作；DOM 中同时可见的通用 `.bubble-menu` 与 `.table-tools` 合计始终 ≤1；工具栏不遮挡选中区域（矩形不与选区重叠）；表格外仍为原有通用文字气泡，不出现表格工具栏。
- **验证方法**：**[浏览器（DOM 几何 + 截图）]**。
- **判定口径 / 证据**：四状态全部满足为 PASS；任一状态工具栏隐藏、出现两条工具栏或遮挡选区为 FAIL。证据：`AC-10/floaters_{empty,text,cellsel,colsel}.json`、`screenshots/AC-10_*.png`。

#### AC-11 工具栏可达性、图标统一与窄屏（F-22）

- **前置**：编辑态表格（`FIX-BASE3`/`FIX-BASE5`），可打开工具栏、对齐/背景浮层、「更多」与块菜单。
- **步骤**：
  1. 视口 1440×900：分别打开表格工具栏（含行/列选中态）、背景色板、对齐子菜单、块菜单、「更多」溢出菜单；采集所有按钮 DOM：`text`、`aria-label`、`title`、`aria-pressed`、`role`、rect。
  2. 断言：工具条容器 `role="toolbar"`；按钮无 emoji 字符（`⬜ ⬅ ⏺ ➡` 及同批图标字形）；每个按钮有 `aria-label` 或可见文字，且有 `title`（相邻按钮 title 口径一致，如添加行/列说明位置）；开关类按钮有 `aria-pressed`（true/false 随状态变化，抽测「表头行」「序号」「行吸顶」切换）。
  3. 键盘可达性：Tab 可聚焦工具条/菜单项（焦点可见），Esc 关闭浮层/子菜单/块菜单（/ 菜单 Esc 另见 AC-24）。
  4. 缩窄视口至 1280×720：重新测量工具栏主栏，断言主栏不折成超过 2 行（高度/行数判定：按按钮行投影或 `lines<=2`）且工具栏矩形不遮挡表格首行（与首行 rect 不相交）；原主栏放不下的入口在「更多」中可找到并点击（逐一核对）。
- **可观察预期**：按钮无 emoji 字符；有 `role="toolbar"` 与各按钮 `aria-label`/`title`，开关类有 `aria-pressed`；1280×720 下主栏不折成超过 2 行且不遮挡表格首行；溢出项可在「更多」中找到。
- **验证方法**：**[浏览器（DOM + 截图）]**。
- **判定口径 / 证据**：全部满足为 PASS；emoji 残留/缺 aria/超 2 行/遮挡首行/溢出入口丢失为 FAIL。证据：`AC-11/buttons_1440.json`、`AC-11/buttons_1280.json`、`screenshots/AC-11_*.png`。

#### AC-12 单元格背景色板 16 色 + 恢复默认（F-11）

- **前置**：`FIX-BASE3` 编辑态。
- **步骤**：
  1. 拖选 2×2 区域；点击背景色按钮（画刷图标）打开浮层。
  2. 断言浮层为 2×8 共 16 个色块 + 「恢复默认」按钮（共 17 个可选项）；未设置状态时「默认」格为选中态（`aria-pressed`/class）；记录色块 `data-color`/顺序/视觉数量。
  3. 抽查浅红、黄、蓝、灰 4 个色块（按实现色板常量与 T1 §6 顺序，浅红对应 `#fde2e2` 或实现常量；读取按钮 `data-color` 作为期望值）：点击后断言 4 格 `data-bg-color` 均为该期望值、计算背景色为该色（非透明）；当前值高亮；关闭重开浮层当前值高亮。
  4. 点「恢复默认」：4 格 `data-bg-color` 属性移除、计算 `background-color` 恢复透明（`rgba(0,0,0,0)`）。
  5. 撤销粒度：重新设色后一次 `⌘Z` 4 格同时恢复原状；恢复默认后一次 `⌘Z` 4 格同时回到设色态。
  6. 保存并刷新，确认所选色值落库（`pages.content` 中 `data-bg-color` 为合法色值）。
- **可观察预期**：浮层为 2×8 共 16 色 + 恢复默认（共 17 项）；选色后 4 格 `data-bg-color` 写入对应色且计算背景变色；恢复默认后 4 格属性移除、背景恢复透明；每步一次 `⌘Z` 完整回滚 4 格。
- **验证方法**：**[浏览器] + [数据库]**。
- **判定口径 / 证据**：色板数量/选项、4 色抽查、恢复默认、撤销粒度、保存保持全过为 PASS。证据：`AC-12/palette.json`、`screenshots/AC-12_*.png`、`db/AC-12_content.txt`。

#### AC-13 对齐 6 项子菜单与状态高亮（F-12、F-03）

- **前置**：`FIX-BASE3` 编辑态。
- **步骤**：
  1. 拖选 2×2 或跨 3 列区域；打开对齐按钮子菜单，断言含 6 项：左对齐/居中对齐/右对齐/顶部对齐/垂直居中/底部对齐。
  2. 依次点击 6 项：每项后断言区域所有选中格分别写 `data-text-align="left|center|right"` 或 `data-valign="top|middle|bottom"`，其他属性不受影响，未选中格不变；重新打开子菜单核对选中格属性一致时对应菜单项高亮（`aria-pressed`/选中类），混合状态按实现可观察口径记录。
  3. 每项后一次 `⌘Z` 回滚，确认 1 步撤销。
  4. 最后设置一组（如水平居中 + 垂直居中）保存刷新，确认持久化。
- **可观察预期**：水平三项写 `data-text-align`、垂直三项写 `data-valign`，作用于所有选中格；选中格属性一致时对应菜单项高亮；每项 1 步撤销；保存刷新保留。
- **验证方法**：**[浏览器] + [数据库]**。
- **判定口径 / 证据**：6 项属性/作用范围/高亮/撤销/刷新全过为 PASS。证据：`AC-13/align_menu_steps.json`、`screenshots/AC-13_*.png`、`db/AC-13_content.txt`。

#### AC-14 表格左上角块菜单（F-13）

- **前置**：`FIX-BASE3` 编辑态；只读账号 `qa-reader` 可用。
- **步骤**：
  1. ① 光标在单元格内（空选区）：将鼠标移到表格左上角图标（块菜单触发器，稳定选择器见 §7；回退查找 `.table-menu-trigger`/表格左上角按钮）悬停约 600ms，记录是否弹出；关闭后改为单击图标，记录是否弹出。
  2. ② 单元格内选中一段文字后重复悬停/单击，确认菜单可用。
  3. 核对菜单项：含「标题行」（开关，带状态）、「标题列」（开关）、「均分列宽」、「复制」、「剪切」、「删除」（菜单项名称以可访问名/可见文字匹配 PRD 术语；记录实际文案）。
  4. ③ 光标移到表格外（正文段落/空白）后，图标不出现/菜单不弹出。
  5. 打开菜单后按 `Esc`：菜单关闭；再次打开后点击空白：菜单关闭。
  6. 只读角色：`qa-reader` 打开同页，断言不渲染该图标/菜单入口。
- **可观察预期**：①② 菜单打开，含「标题行（开关）、标题列（开关）、均分列宽、复制、剪切、删除」；③ 不出现；Esc 或点击空白关闭；只读角色下不渲染该图标。
- **验证方法**：**[浏览器（DOM + 截图）]**。
- **判定口径 / 证据**：三状态、菜单项、关闭方式、只读隐藏全过为 PASS。证据：`AC-14/menu_states.json`、`screenshots/AC-14_*.png`。

#### AC-15 标题行/标题列开关与既有表头、吸顶的关系（F-13、F-14）

- **前置**：`FIX-BASE3`（无序号列）与 `FIX-SERIAL5`（含序号列）编辑态。
- **步骤**：
  1. 在 `FIX-BASE3` 打开块菜单，开启「标题行」：断言首行单元格变为 `th` 且 `tr[data-sticky-row="true"]`，首行灰底加粗（计算样式/类）；滚动页面/表格（滚动到表格下方），断言首行固定可见（sticky 生效，位置/可见性可观察）；记录一次 `⌘Z` → 两者恢复关闭状态；再开启，点击关闭「标题行」→ 首行 `th` 与 `data-sticky-row` 同时移除；一次 `⌘Z` 回到开启态（完整回滚）。
  2. 开启「标题列」：断言首列（跳过序号列场景在 `FIX-SERIAL5` 测）为 `th`、灰底加粗、无任何 sticky 属性（`data-sticky-column` 不出现、计算 `position` 非 sticky）；`FIX-SERIAL5` 中首列数据列（DOM 第 2 列）变 `th` 而序号列不变；关闭后恢复；1 步撤销。
  3. 既有独立入口：在工具条「表头行」仅切换 `th` 不产生/移除 `data-sticky-row`；「行吸顶」仅设置 `data-sticky-row` 不切换 `th`；「列吸顶」仅设 `data-sticky-column` 不切换 `th`；各自 1 步撤销。
  4. 保存落库并查 QA 库 `pages.content` 对应属性；截图对比。
- **可观察预期**：标题行开：首行为 `th` 且 `tr[data-sticky-row=true]`，滚动时首行固定可见、灰底加粗；关后两者移除；一次 `⌘Z` 完整回滚；标题列开：首列 `th`（有编号列时跳过序号列）、灰底加粗、无任何 sticky 属性；既有「表头行」仅切 `th` 不吸顶、「行吸顶/列吸顶」仅切吸顶不切 `th`，均仍可用。
- **验证方法**：**[浏览器] + [数据库]**。
- **判定口径 / 证据**：全部开关语义、撤销、独立入口、序号跳过、持久化满足为 PASS。证据：`AC-15/*.json`、`screenshots/AC-15_*.png`、`db/AC-15_content.txt`。

#### AC-16 均分列宽（F-15）

- **前置**：`FIX-FIVECOL`（5 数据列，`colwidth="150,100,100,100,100"`，总宽 550，无序号列）；另建 1 列数据列表（可用 `/` 菜单新建 2 行 × 1 列或用 `fixtures_table.table_html(2,1)` 经 API 建页）；另建/复用带序号列的 5 数据列表（`FIX-SERIAL5` 追加列或用 `table_html(2,6, serial=True)`，数据列初始总宽 500）。
- **步骤**：
  1. 打开 `FIX-FIVECOL`，记录初始 `colwidth` 与渲染列宽（可在页面上用真实拖拽把某列改到 150 再拖回，确认拖拽链路可用并消耗 1 步撤销）。
  2. 打开块菜单点击「均分列宽」：断言 5 数据列宽各 110、总宽 550，所有单元格 `colwidth` 更新为 110（逗号数组全为 110 或按实现格式，实际渲染列宽 110）；一次 `⌘Z` 回到 `[150,100,100,100,100]`。
  3. 1 列数据列表：点击「均分列宽」列宽不变、文档无变化（或无操作）。
  4. 带序号列表：初始序号列宽 48、5 个数据列总宽 500；点击「均分列宽」→ 序号列宽保持 48 不变、5 个数据列各 100、总宽不变；一次 `⌘Z` 恢复前一组列宽。
  5. 保存刷新核对 `pages.content` 中 `colwidth` 已更新；截图核对渲染宽度。
- **可观察预期**：5 列各 110、总宽 550，`colwidth` 全部更新为 110；1 列数据列不变；带序号列时序号列宽度不变、5 个数据列均分 100；每次 1 步 `⌘Z` 恢复前一组列宽。
- **验证方法**：**[浏览器] + [数据库]**。
- **判定口径 / 证据**：三场景列宽数值、colwidth 持久化、撤销步骤全部满足为 PASS。证据：`AC-16/colwidth_steps.json`、`screenshots/AC-16_*.png`、`db/AC-16_content.txt`。

#### AC-17 行列选择与单元格区域选择（F-16）

- **前置**：`FIX-BASE5`（5×5）编辑态；选择条/轨道稳定选择器见 §7（回退现有轨道元素类名，需在造数首轮确认）。
- **步骤**：
  1. 悬停列选择条（表格上缘 10px 条）某列：断言整列高亮（高亮带/类）；移开恢复。
  2. 悬停行选择条（左缘 10px 条）某行：断言整行高亮。
  3. 单击列选择条某列：断言选中整列 5 格（`selection_cells()` 计数 5 且同列；工具栏出现「删除列」）。
  4. 单击行选择条某行：断言选中整行 5 格（工具栏出现「删除行」）。
  5. 沿列选择条从 col0 拖到 col2（真实鼠标按下移动松开）：断言选中 3 整列共 15 格（3 列 × 5 行）。
  6. 先单击 (2,1) 再 `Shift`+点击 (4,2)：断言矩形选区 3 行 × 2 列 = 6 格（以首次点击格为锚点）。
  7. 先单击 (5,0)（可用 6×5 或在 5×5 用 (3,0)）再 `Meta`+点击 (7,2)（或 (4,2)）：断言行/列选区不扩展（选中格数 0 或非多格），光标移到被点格（`active_cell()` 为被点格）。
  8. 选中格显示统一半透明遮罩：取选中格 `::after` 伪元素/遮罩元素计算样式为同一半透明背景色（或实现等价遮罩类），非选中格无遮罩；截图对比。
- **可观察预期**：悬停整列/整行高亮；单击列条选中整列（5 格）、行条选中整行（5 格）；列条拖选 3 整列（15 格）；Shift+点击得到 3 行×2 列矩形选区；⌘+点击不扩选、仅光标移到被点格；选中格显示统一半透明遮罩。
- **验证方法**：**[浏览器（真实鼠标/键盘 + DOM 几何）]**。
- **判定口径 / 证据**：各步骤选区格数/位置、遮罩、高亮全部满足为 PASS。证据：`AC-17/selection_steps.json`、`screenshots/AC-17_*.png`。

#### AC-18 删除行/列直到删表与只读隐藏（F-16）

- **前置**：`FIX-BASE5`（5×5，编辑态）；另用只读 `qa-reader` 打开同页。
- **步骤**：
  1. 单击行选择条选中一行 → 点击工具栏「删除行」：断言行数 5→4、其余行内容顺序不变、序号（若开启）重排；一次 `⌘Z` 恢复 5 行与原内容。
  2. 单击列选择条选中一列 → 点击工具栏「删除列」：断言列数 5→4、其余列内容不变；一次 `⌘Z` 恢复。
  3. 连续删除行直到仅剩 1 行，再执行一次删除（行选中或光标在最后一行再用删除行）：断言表格被删除（与现有删表规则一致，文档无 table 节点）；一次 `⌘Z` 恢复整表（含内容）。
  4. 对列做同样删到仅剩 1 列再删：断言表格删除且 1 步撤销恢复。
  5. 只读态：`qa-reader` 打开 `FIX-BASE5` 或本页，断言不显示行/列选择条、悬停无选中遮罩、无删除行/列按钮；尝试悬停点击不产生写入请求。
- **可观察预期**：行/列数各减 1，其余内容不变；删最后一行/列时表格被删除（或按现有规则一致）且一次 `⌘Z` 恢复；只读态不显示选择条、选中遮罩与删除按钮。
- **验证方法**：**[浏览器] + [数据库]**。
- **判定口径 / 证据**：删除语义、撤销恢复、删光删表、只读隐藏全过为 PASS。证据：`AC-18/*.json`、`screenshots/AC-18_*.png`、DB 片段。

#### AC-19 合并/拆分规则（F-17）

- **前置**：独立空表页（`FIX-BASE3` 或新建 3×3）；
- **步骤**：
  1. 在格 (0,0) 输入 `A`；在格 (0,1) 输入 `B` 后按 Enter 再输入 `B2`（同格两段）；核对格内容段落为 ["B","B2"]。
  2. 拖选 2×2 区域（(0,0)-(1,1)）→ 点击工具栏/子菜单「合并单元格」（或「合并」）：断言锚点格 `rowspan="2" colspan="2"`，内容段落按行优先顺序为 ["A","B","B2"]，不丢字、无额外分隔符；被覆盖格从文档中移除；工具栏按钮变为「拆分」。
  3. 点击「拆分」：断言恢复 3×3 网格（不残留 span）；锚点格仍含段落 ["A","B","B2"]；拆出的其余 3 格为空；列宽按实现规则恢复/均分。
  4. 撤销粒度：一次 `⌘Z` 回到合并态（锚点 2×2）；再一次 `⌘Z` 回到合并前原始 3 格文本分布（(0,0)=A、(0,1)=B/B2）。
  5. 守卫：单格选区（或单击单格空选区）时查看合并按钮：禁用或点击不改文档；在 `FIX-SERIAL5` 上选中跨序号列的矩形区域，合并按钮禁用或执行后文档不变（存储 `pages.content` 与 DOM 不变）；单格/跨序号列不产生合并。
  6. 合并后再与相邻格合并/拆分可选观察（PRD §10 未解决边界，记录实际行为不判 FAIL，除非损坏文档）。
  7. 保存落库并查 `pages.content` 锚点 `colspan/rowspan` 与内容。
- **可观察预期**：合并后锚点 `rowspan=2 colspan=2`，内容段落顺序 ["A","B","B2"]，不丢字；拆分后恢复 3×3，锚点仍含 ["A","B","B2"]，其余拆出的格为空；两次撤销依次回到合并态、合并前；单格/跨序号列时合并按钮禁用或点击不改文档。
- **验证方法**：**[浏览器] + [数据库]**。
- **判定口径 / 证据**：合并结构/文本顺序/拆分文本位置/两次撤销/守卫全过为 PASS（拆分的文本分摊到其它格即为 FAIL）。证据：`AC-19/merge_steps.json`、`screenshots/AC-19_*.png`、`db/AC-19_content.txt`。

#### AC-20 复制粘贴铺开与越界扩行扩列（F-18）

- **前置**：`FIX-BASE6x5`（6×5）编辑态；另备 4 列表（从最后一行最后一列粘贴）与仅 1 行的表（粘贴 4 行）。
- **步骤**：
  1. 在 6×5 表设置：(0,0)=`A1`、(0,1)=`B1`、(1,0)=`A2`、(1,1)=`B2`，并给 (0,1) 设背景色（如 `#fde2e2`）与水平居中；保存落库。
  2. 拖选该 2×2 → 复制（工具栏/块菜单复制，真实剪贴板）→ `read_clipboard()` 记录 `text/html` 与 `text/plain`；核对 HTML 含 `data-bg-color`/对齐属性与文本。
  3. 单击落点格 (4,3)（6×5 表内 0 基第 4 行第 3 列）→ 粘贴（真实 `Meta+V` 优先，失败则 `paste_synthetic` 并记录方法）→ 断言从 (4,3) 起铺开 2×2：`(4,3)=A1`、`(4,4)=B1`（保留背景/对齐）、`(5,3)=A2`、`(5,4)=B2`；其余格（含 (0..3,*)）不变；总行/列数不变（6×5）。
  4. 一次 `⌘Z`：完整回滚（4 格内容与属性恢复原状，不残留）。
  5. 列越界：新建 4 列 × 2 行表（文本 `C-r{r}C{c}`）；光标在最后一行最后一列（(1,3)）粘贴 2×2（A1/B1/A2/B2，含背景）→ 断言右侧自动追加列（总列数 4→5，或按落点铺开所需列数），数据不裁切：A1/B1 落在 (1,3) 与其右侧新列，A2/B2 落到下方新增行或按落点行数扩行（同时底边越界时也扩行）；`⌘Z` 一次回滚含新增行列。
  6. 行越界：新建仅 1 行 × 2 列表；光标在第 1 行第 1 格粘贴 4 行 × 1 列（或 4×2）数据 → 断言底部追加行到能容纳全部行，数据完整不裁切；序号列（若表有序号列）自动重排；`⌘Z` 一次回滚含新增行。
  7. 外部 HTML 粘贴（PRD F-18/A-3）：在单元格粘贴 `EXT_PASTE_HTML`（3 列 × 2 行、含 `colspan=2` 与内联 `background-color: rgb(255,0,0)`/`text-align: right`）→ 断言按格铺开（行列越界则扩行列），只保留文本/行列/合并结构，**不导入**红色背景/右对齐/绿色文字等外部样式（选中格无 `data-bg-color`/`data-text-align`，无 `style`）；合并结构 `colspan=2` 保留（E1 跨两列）；`⌘Z` 一次回滚。
  8. 保存落库并查 `pages.content` 与保存前一致（粘贴覆盖/扩行列结果正确且样式仅来自知序来源）。
- **可观察预期**：粘贴后从落点起铺开对应 2×2，其余格不变；知序复制内容保留背景/对齐；列越界时右侧自动追加列、底边越界时底部自动追加行，数据不裁切；外部 HTML 仅保留文本/行列/合并；每次粘贴一次 `⌘Z` 完整回滚（含新增行列）。
- **验证方法**：**[浏览器（剪贴板读写，记录真实/合成）] + [数据库]**。
- **判定口径 / 证据**：铺开位置、样式往返、右/下越界扩行列、外部样式不导入、单步撤销全过为 PASS。证据：`AC-20/*.json`、`screenshots/AC-20_*.png`、`db/AC-20_content.txt`、粘贴方法标注。

#### AC-21 纯文本 TSV 只进当前单元格（F-18）

- **前置**：`FIX-BASE3`（或空表页）；记录粘贴前行列数与各格文本。
- **步骤**：
  1. 写剪贴板仅 `text/plain` = `"P1\tP2\nQ1\tQ2"`（无 `text/html`）；单击一个空单元格（光标置于格内）。
  2. 粘贴（真实 `Meta+V` 优先，失败回退 `paste_synthetic` 并标注）。
  3. 断言：只有当前单元格产生文本/多段（制表符显示为空格或保留文本，`innerText` 不含拆格；不产生新单元格/行/列）；行列数不变；其他单元格无变化。
  4. 一次 `⌘Z` 恢复该格为空。
- **可观察预期**：仅在当前单元格内产生文本/多段（制表符显示为空格或保留文本，不产生新单元格），行列数不变；一次 `⌘Z` 恢复为空。
- **验证方法**：**[浏览器（剪贴板）]**。
- **判定口径 / 证据**：只进单格、不拆格、不减行列、撤销可回为 PASS。证据：`AC-21/*.json`、截图、粘贴方法记录。

#### AC-22 Delete/Backspace、剪切、整表剪切/删除（F-18）

- **前置**：3×3（含 2×2 区域有内容且带背景色/对齐），另备含表头/合并格页面；`FIX-BASE6x5` 可用于整表块菜单操作。
- **步骤**：
  1. 拖选 2×2（4 格含文本与背景色，先设置行高或内容使行高 > 默认）；按 `Delete`：断言 4 格文本清空，行列数 3×3、背景色、对齐、合并（若有）保留，选区仍为 2×2（`selection_cells()` 4 格）；行高自动回落（若设置了固定行高，按 PRD「行高自动回落」观察）；一次 `⌘Z` 恢复文本与行高。
  2. 重新清空后用 `Backspace` 重复：行为一致（4 格清空、结构保留、1 步撤销恢复）。
  3. 重新选择 2×2（有内容）→ 剪切（`Meta+X` 或工具栏/块菜单剪切）：断言剪贴板内容与复制一致（`text/plain`+`text/html`，首列序号规则同 AC-06），4 格内容被清空且结构/属性保留、表格仍 3×3（或原行列数）；一次 `⌘Z` 恢复。
  4. 块菜单剪切整表：打开块菜单点「剪切」→ 表格块从文档移除，剪贴板写入整表内容（`read_clipboard()` 非空、含文本与表格 HTML）；一次 `⌘Z` 恢复整表（含内容与属性）。
  5. 块菜单删除整表：表格块移除；一次 `⌘Z` 恢复整表。
  6. 另测含合并格/表头的表：删除选区后合并格与表头行保留（被清空格若含合并锚点，合并不被破坏）。
- **可观察预期**：Delete/Backspace：4 格文本清空，行列数、背景色、对齐、合并保留，选区仍为 2×2；一次 `⌘Z` 恢复文本与行高；剪切：剪贴板内容同复制，4 格清空结构保留，一次 `⌘Z` 恢复；整表剪切/删除：表格块移除，一次 `⌘Z` 恢复。
- **验证方法**：**[浏览器（剪贴板）] + [数据库]**。
- **判定口径 / 证据**：Delete/Backspace/剪切/整表剪切/整表删除五项行为与撤销全过为 PASS。证据：`AC-22/*.json`、`screenshots/AC-22_*.png`、剪贴板内容、粘贴/剪切方法记录。

#### AC-23 禁止嵌套表格（F-19）

- **前置**：`FIX-BASE3`（空单元格）、正文空段落可用；`FIX-BASE6x5`（用于粘贴 HTML 表格铺开）；`FIX-NESTED-HISTORY` 可选。
- **步骤**：
  1. 单元格内输入 `/`：观察插入菜单，断言菜单中无文本为「表格」的项（`items` 文本集合不含表格）；按 Esc 关闭菜单，`/` 文本保留（是否由 Backspace 删除另测）。
  2. 单元格内光标处打开单元格左侧 `+` 块插入按钮（`.block-insert-trigger` 或稳定选择器）：观察菜单，断言同样无「表格」项；Esc 关闭。
  3. 正文空段落输入 `/`：断言菜单含「表格」项，并可插入表格（出现新表、无嵌套）；重复插入第二张表，断言两张表均为顶层同级（同为 `.ProseMirror` 子节点/块级），互不影响。
  4. 单元格内粘贴含 `<table>` 的 HTML（如 `EXT_PASTE_HTML` 或知序 2×2 复制 HTML）：断言按 AC-20 铺开为单元格内容，不出现 `td table` 嵌套 DOM（`document.querySelectorAll('.ProseMirror td table, .ProseMirror th table').length === 0`）。
  5. 尝试在单元格内执行插入表格命令：若暴露命令/菜单入口则断言被拒绝或转为铺开；以 DOM 无嵌套 + `pages.content` 无 `td table` 为最终判定；另确认顶层表格插入后存储 HTML 正常。
  6. 兼容观察：打开 `FIX-NESTED-HISTORY`，断言页面能渲染且不报错（历史嵌套仅兼容渲染，不计 AC；无嵌套内增强控件）。
- **可观察预期**：单元格内 `/` 与 `+` 菜单中无「表格」项；正文 `/` 菜单有「表格」并可插入；单元格内粘贴 HTML 表格按 AC-20 铺开，不出现 `td table` 嵌套 DOM；命令被拒绝；顶层 `/` 连续插入两张表均成功且为同级。
- **验证方法**：**[浏览器] + [数据库]**。
- **判定口径 / 证据**：菜单项、正文可插入、粘贴不嵌套、DOM/存储无嵌套全过为 PASS。证据：`AC-23/menu_items.json`、`AC-23/nested_check.json`、`screenshots/AC-23_*.png`、DB 片段。

#### AC-24 键盘交互、撤销重做与中文 IME（F-20）

- **前置**：`FIX-BASE3`（3×3）编辑态；记录基线。macOS 上 ⌘ 用 `Meta`；另抽测 `Control` 组合行为（记录差异）。
- **步骤**：
  1. **Tab**：单击 (0,0) 输入 `K0` 后按 Tab：断言焦点/`active_cell()` 到右侧邻格 (0,1)，该格文本无制表符（`\t` 不出现），(0,0) 无 `\t`；继续测行尾格 (0,2) Tab 到下一行首格 (1,0)（按实现/飞书顺序，记录实际）。
  2. **Shift+Tab**：从 (0,1)（或第二段）按 Shift+Tab 回到左侧邻格。
  3. **末格 Tab**：单击最后一个单元格 (2,2) 按 Tab：断言自动新增一行（行数 3→4）并聚焦新行首格（`active_cell()` 为新行第 0 格）；一次 `⌘Z` 撤销新增行。
  4. **Enter**：在某格输入文本后按 Enter：断言同格新增段落（该格内容变成 2 段/`<p>`×2 或 `<br>` 等价可观察），焦点留在同一格，行高自适应增高；不换格。
  5. **方向键**：光标置于某格文本首/尾（如 (0,0) 文本末尾）按 `↓` 到下一行同列 (1,0)；再 `↓` 到 (2,0)；`↑` 回到 (1,0)；在格首按 `←` 到上一行行尾（阅读顺序回绕），格尾按 `→` 到下一格/下一行首；记录 `active_cell()` 序列。
  6. **Esc**：拖选 2×2 调出 CellSelection/工具栏后按 Esc：断言格选区清除（`selection_cells()` 为空/无 `.selectedCell`），光标回到锚点格（`active_cell()` 为锚点格）；若浮层/块菜单打开时按 Esc 先关菜单（分别测对齐子菜单、背景浮层、块菜单）；`/` 菜单 Esc 关闭且保留 `/` 文本。
  7. **⌘A 两次**：单元格内按 `Meta+A` 第一次：断言选中当前单元格（CellSelection，出现工具栏，`selection_cells()` 为单格）；第二次：断言单元格选区取消，交回编辑器整页选择（不再是 CellSelection/无单格遮罩；`window.getSelection()` 为整页/文档范围）。
  8. **撤销/重做**：依次做若干表格操作（如插入行、设背景、合并），每项一次 `⌘Z` 回滚；`⌘⇧Z` 重做恢复；连续文字输入（两段间隔 0.4s 输入）合并为 1 步撤销（一次 `⌘Z` 回退整段）。
  9. **中文 IME**：在单元格内用 CDP `Input.imeSetComposition` + `Input.insertText` 输入「测试」及中文标点「，。！？」：断言文本正确落入当前格、不跳格、不误触发快捷键/浮层；连续组合过程不丢字。补充：若环境允许，人工在带系统输入法的浏览器复验一次候选选词；否则在报告标注自动化 IME 为 CDP 管线验证、候选窗外观未验证。
- **可观察预期**：Tab 到右邻格且格内无制表符；Shift+Tab 回左邻格；末格 Tab 新增一行并聚焦新行首格；Enter 同格新段不换格；方向键在边界跨格（↓/↑ 同列、←/→ 按阅读顺序）；Esc 清除格选区回锚点格光标；⌘A 第一次选中当前格、第二次取消格选区回到整页选择；表格操作各 1 步撤销、重做恢复；IME 输入与标点不跳格。
- **验证方法**：**[浏览器（真实键盘 + CDP IME）] + [数据库]**。
- **判定口径 / 证据**：各按键行为、选区、撤销粒度、IME 全部满足为 PASS（真实 IME 候选窗若未补验，在报告注明该项为部分人工验证，不单独判 FAIL 但不得声称已全部验证）。证据：`AC-24/key_steps.json`、`screenshots/AC-24_*.png`、IME 记录。

#### AC-25 保留知序既有能力回归（F-21、F-13）

- **前置**：`FIX-BASE5`（或 `FIX-LEGACY`）编辑态；副本/可撤销以保护原始夹具。建议每次验证前记录基线快照，失败后撤销或重建页面。
- **步骤**：逐项操作并记录前后快照：
  1. **序号列**：在 5×5 表开启「序号」：断言最左插入真实空列 + `table[data-serial="true"]`；首行表头时序号首格显示「序号」且不计入计数；数据行显示 1..N（DOM 装饰/伪元素可观察）；删除/插入一行后序号自动重排；只读账号打开时序号仍显示；`pages.content` 中序号格仍为空文本。
  2. **行/列吸顶与取消吸顶**：光标在某行点「行吸顶」→ 该行 `data-sticky-row="true"`，页面滚动时固定可见（sticky 生效/补偿）；再点另一行吸顶，断言每表最多 1 行（旧行属性移除）；列吸顶同理每表最多 1 列；点「取消吸顶」清除行/列吸顶属性；`⌘Z` 各 1 步（或按现有一致性）。
  3. **整表拖拽移动**：拖动表格左上角拖拽手柄移动整表到段落前/后位置：拖动中显示落位线/静态预览；松手后表格顺序改变、内容不变；一次 `⌘Z` 恢复原位；另测拖动中按 `Esc` 取消，文档不变。
  4. **边缘行/列插入点**：悬停表格左边缘行边界出现插入点/指示线，点击在对应位置后/前插入一行；悬停上边缘列边界点击插入一列；位置与悬停一致；各 1 步撤销；有序号列时列插入点落在数据列（不插入序号列前）。
  5. **行高拖拽**：拖动行底边到 ≥ 48px（如 80px），松手写入 `tr[height]`，渲染行高变化；再拖回较小值（不低于最小 48px）；每次拖拽松手 1 步撤销；拖动预览不产生中间历史步骤（一次撤销回到拖拽前）。
  6. **复制**：工具栏/块菜单复制整表与选区：写入 `text/plain`（TSV）与 `text/html`，界面显示「已复制」（1.6s 内）；`read_clipboard()` 内容正确。
  7. **存储核对**：保存后查 `pages.content` 上述属性/结构保存且编辑态与刷新后渲染一致。
- **可观察预期**：各既有能力行为与改造前一致（T2 基线）：序号数字正确重排（含「序号」表头）；吸顶固定且每表最多 1 行 1 列，取消吸顶可用；拖拽落位 1 步撤销、Esc 取消；插入点在悬停位置前后插入；行高写入 `tr[height]` 且 1 步撤销；复制写 TSV/HTML 并显示「已复制」；只读态序号/吸顶正常渲染。
- **验证方法**：**[浏览器（真实指针拖拽）] + [数据库] + 剪贴板**。
- **判定口径 / 证据**：七项全部行为与基线一致为 PASS；任一项因本轮改造丢失/退化（入口消失、行为错误、多耗撤销步）为 FAIL。证据：`AC-25/*.json`、每项 `screenshots/AC-25_*.png`、`db/AC-25_content.txt`。

#### AC-26 双账号协作与 OT（F-21、F-01）

- **前置**：`FIX-COLLAB`（或新建 3×3 协作页）；`qa-editor`(A) 与 `qa-editor2`(B) 两个独立浏览器 context；页面处于协作模式（GET 页面返回 `collabVersion != null`）。
- **步骤**：
  1. A、B 同时打开同一页面，等待两边 `.ProseMirror table` 就绪。
  2. **A 改**：A 设置背景色（2 格）、合并 2×2、插入一行、改对齐（居中/垂直居中）；每一步后等待 ≤3s 轮询 B 端 `tables()`。
  3. 断言 B 端实时看到与 A 一致的结构与样式（行/列数、合并 `colspan/rowspan`、`data-bg-color`/`data-text-align`/`data-valign`、计算样式均与 A 相同），且 B 端无控制台/页面错误。
  4. **A 撤销**：A 执行一次 `⌘Z`，断言仅撤销 A 最近一步（B 端同步回退该步）；B 端不出现把 A 全部更改回滚或串改；若 B 期间也做了一步（可选）再验证各自撤销边界（按 PRD「A 撤销仅撤销 A 的步骤」）。
  5. **落库与刷新**：等待保存完成（查询 QA 库 `pages.content` 含合并/背景/对齐新状态且 `collab_version` 前进）；A、B 两端各自 `reload()` 后重读，断言两端一致且与落库一致。
  6. **存储形态**：查 QA 库 `pages.content` 为 HTML 表格节点（含 `data-bg-color` 等），无新增表格专用表/字段（`show tables` 与 `pages` 表结构对比 baseline schema），网络请求仍为既有 `/collab/steps`、`/collab/snapshot`、`/pages/{id}` 等。
- **可观察预期**：B 实时看到与 A 一致的结构与样式；A 撤销仅撤销 A 的步骤；保存后两端口刷新一致；页面 `content` 仍为 HTML 表格节点（无新增表存储/字段）。
- **验证方法**：**[浏览器（双 context）] + [数据库] + 网络日志**。
- **判定口径 / 证据**：实时同步、撤销边界、落库/刷新一致、存储形态四项全过为 PASS；协作端丢失样式（P0 数据丢失在协作路径复现）为 FAIL 阻断。证据：`AC-26/a_steps.json`、`AC-26/b_steps.json`、`AC-26/writes.json`、`screenshots/AC-26_*.png`、`db/AC-26_content.txt`。

#### AC-27 只读与阅读模式（F-21）

- **前置**：`FIX-READONLY`（含序号、吸顶、背景、对齐、合并）已保存；`qa-reader` 账号（空间 reader 角色）。
- **步骤**：
  1. `qa-reader` 登录打开 `FIX-READONLY`，等待加载；采集 `tables()` 与 `floaters()`、页面 DOM 控件清单。
  2. 断言渲染：表格正常显示序号（数字/「序号」表头）、吸顶（首行 sticky 生效/滚动可见）、背景色（非透明计算背景）、水平/垂直对齐（计算样式），合并格正确；与编辑态快照一致。
  3. 断言编辑控件隐藏/不渲染：浮动表格工具栏、通用 `.bubble-menu`（只读可评论时仅评论气泡，按现有权限）、表格左上角块菜单图标/菜单、整表拖拽手柄、边缘插入点/轨道选择条、行高拖拽手柄、单元格 `contenteditable` 不可编辑（尝试输入不产生内容变化）；页面无 `pageerror`/console error。
  4. 如页面提供「阅读模式」切换（编辑账号切只读/阅读），同样核对上述隐藏与渲染；尝试点击/拖拽不产生 `/api/` 写请求。
- **可观察预期**：表格正常渲染上述属性；不显示浮动工具栏、左上角菜单、拖拽手柄、边缘插入点、行高拖拽手柄与选择条；不报错。
- **验证方法**：**[浏览器] + 网络日志**。
- **判定口径 / 证据**：渲染保真、控件隐藏、无报错/无写请求全过为 PASS。证据：`AC-27/readonly_tables.json`、`AC-27/visible_controls.json`、`screenshots/AC-27_*.png`、`writes.json`。

#### AC-28 工具栏旧入口全部可达（F-10、F-21）

- **前置**：编辑态表格（`FIX-BASE3`/`FIX-BASE5`）；工具栏主栏与「更多」溢出菜单可打开。
- **步骤**：
  1. 光标/选区在表格内，展开主栏与「更多」，逐项查找并点击（按可访问名/可见文字或 `data-action` 匹配；记录实际按钮名称）：
     - 添加行、添加列（记录插在上方/右侧语义与既有行为一致）
     - 删除行、删除列
     - 表头行、表头列
     - 序号
     - 行吸顶、列吸顶、取消吸顶（有条件出现时）
     - 复制
     - 删除表格
     - 链接 / 评论（在单元格内选中文字时可达，位于「更多」或等价入口）
  2. 每项点击后观察行为与改造前一致（可用 DOM 前后快照/DB 验证；删除行/列/表用 `⌘Z` 恢复；表头/序号/吸顶开关状态切换；复制写剪贴板；链接/评论入口打开对应交互）。
  3. 特别验证「选中文字时」入口仍可达（修复 T2 D-4 工具条隐藏）：在单元格内选中一段文字，打开表格工具栏及「更多」，核对上述入口存在且可操作（至少表头/序号/吸顶/添加行列/复制可用；链接/评论可用）。
  4. 删除表格后一次 `⌘Z` 恢复。
- **可观察预期**：入口均存在且可点击，行为与改造前一致；删除表格后 `⌘Z` 恢复；选中文字时这些入口仍可达。
- **验证方法**：**[浏览器] + [数据库] + 剪贴板**。
- **判定口径 / 证据**：13 类入口逐项可达、行为正确、选中文字可达、删表可撤销全过为 PASS；任一入口丢失或退化（功能回退）为 FAIL。证据：`AC-28/entries.json`（每项：位置主栏/更多、可访问名、点击结果）、`screenshots/AC-28_*.png`。

#### AC-29 工程检查与单测覆盖（SG-5）

- **前置**：worktree 已按项目方式安装依赖（`web/node_modules` 就绪，`npm ci` 日志保存）。
- **步骤**：
  1. **[命令]** `cd "$WT/web" && npm run test:board`（或项目新增的测试入口；若新增 `test:table` 需确认接入 `run-tests.mjs` 或同一命令并在报告记录），保存完整输出与退出码。
  2. **[命令]** `cd "$WT/web" && npx vue-tsc --noEmit`（与 `npm run typecheck` 等价），保存输出；`cd "$WT/web" && npm run build`（若 build 已含 typecheck 记录两步），保存输出与构建产物指纹。
  3. **[单测]** 若仓库有 Java 测试：`cd "$WT" && mvn -q test`（或 `-Dtest=HtmlSanitizerTest`），保存输出；核对覆盖 AC-01。若仓库无 Java 测试基建：记录实际状态，用 §1.4 `sanitizer_probe.py` 结果替代并在报告注明（PRD AC-29 允许）。
  4. **[单测覆盖清单检查]** 阅读新增测试文件（列出 `web/src/editor/*table*.test.ts` 或等价文件与测试名，运行其断言），逐项确认至少覆盖：
     - 色值白名单校验（合法旧 3 + 16 色/含 rgba 原值、非法 hex/`javascript:`/大小写归一）；
     - 对齐值校验（`left|center|right`、`top|middle|bottom` 与非法值）；
     - 序号推导（有/无表头行、表头「序号」不计入、行序、合并跨行锚点边界）；
     - 粘贴铺开计划（落点映射、行越界扩行、列越界扩列、覆盖、知序属性转移 vs 外部仅结构/合并、单事务）；
     - 均分列宽计算（无序号列、有 1 列数据列、带序号列保持序号列宽、总宽约束）；
     - 拆分文本留锚点规则；
     - TSV 序列化（含合并格展开为矩形占位、序号列数字）；
     - 若抽取了标题行/标题列判定、色板常量映射等纯函数，核对有对应单测。
  5. **[回归]** 既有画板 16 个测试与 `articleHistory.test.ts` 全部通过；既有导出相关测试（若有）无回归；`npm run build` 产物生成且无新增依赖导致体积异常（记录）。
  6. **[工程约束核查]** 代码审查：`BlockEditor.vue` 新增表格逻辑是否尽量抽到独立纯函数/模块（记录新增行数/模块位置，不要求行数硬阈值，但若把大段表格逻辑继续堆进 `BlockEditor.vue` 在报告中作为工程风险记录）；`git diff` 检查无新增外部服务、无 `zhixu_kb` 访问、无提交隐私配置。
- **可观察预期**：`npm run test:board`（或新增单测入口）、`vue-tsc --noEmit`、`npm run build` 全部通过；`HtmlSanitizer` 单测（若有）通过或 QA 独立栈脚本验证并记录；新增纯函数单测覆盖上述清单；画板与导出既有测试无回归。
- **验证方法**：**[命令/构建] + [单测] + 代码阅读**。
- **判定口径 / 证据**：所有命令退出码 0、覆盖清单逐项有对应测试/替代验证、无回归为 PASS；某纯函数缺单测记缺陷（一般/严重按影响），构建/typecheck 失败判 FAIL。证据：`logs/test-board.log`、`logs/typecheck.log`、`logs/build.log`、`logs/mvn-test.log`、`AC-29/test_coverage_checklist.md`、`AC-29/build_artifacts.txt`。

---

## 4. P2 可选：AC-30～AC-34（若实现才验收）

> 口径：P2 仅在实现方在更新计划/更新日志/代码中明确交付时验收；未实现记录「未实现（P2 可选，不阻塞）」，不计入 P0/P1 通过率，也不得写成已完成。判定标准参照 §0.3，全部为 PASS/FAIL/N/A。

| 编号 | 对应功能 | 前置 | 操作步骤 | 可观察预期 | 验证方法 |
| --- | --- | --- | --- | --- | --- |
| **AC-30** | F-30 新表默认尺寸 | 确认实现已改默认列宽/行高常量；准备一张存量旧表（`FIX-LEGACY` 或 seed 的旧尺寸表） | 1) 正文空段落 `/` → 表格，选 3×3 新建；2) 读取新表各列宽（`colgroup`/`colwidth`/渲染宽度）与首行/数据行高度；3) 打开存量旧表记录尺寸 | 新表每列 100px、行高 40px（表宽 300）；存量表尺寸不变 | **[浏览器]** DOM 几何 + 数据库；证据 `AC-30/*` |
| **AC-31** | F-31 单元格内段落样式/文字颜色高亮（需不新增依赖） | 确认未新增 npm 依赖且已实现；准备 3×3 表 | 1) 选中区域应用 H1、有序列表、代码块（按实现入口）；2) 检查仅选中格内对应段落变化、行高自适应；3) 一次 `⌘Z` 回滚；4) 导出 PDF/Word 检查样式保留或按实现降级记录 | 样式仅作用于选中格内对应段落，1 步撤销；行高自适应；导出 PDF/Word 保留 | **[浏览器]** + **[导出解析]**；若因依赖未做记录 N/A |
| **AC-32** | F-32 列宽最小 50px | 已实现列宽最小 50px；准备 3×3 表 | 悬停列右边界向左猛拖（如拖到 10px），读取列宽/`colwidth`；一次 `⌘Z` 检查撤销 | 列宽最小钳制 50px，表宽相应变化，1 步撤销 | **[浏览器]** DOM/`colwidth`；证据 `AC-32/*` |
| **AC-33** | F-33 表头行/列视觉对齐飞书 | 已实现表头底 `#F2F3F5`、字重 500 | 开启表头行/列，读取表头格计算 `background-color` 与 `font-weight`；导出 PDF 渲染采样/WORD 检查视觉一致（或按实现可观察项） | 表头单元底 `#F2F3F5`、字重 500（与飞书一致），PDF/Word 视觉一致 | **[浏览器]** 计算样式 + **[导出解析]**；证据 `AC-33/*` |
| **AC-34** | F-34 Word 行高导出与外部样式导入 | 已实现 Word `trHeight`（或按默认不做映射）；准备含 `tr[height]` 表格页与 `EXT_PASTE_HTML` | 1) 导出 Word 解析 `w:trHeight`（`hRule` 至少为最小行高）；2) 单元格粘贴外部 HTML 检查默认规则（仅文本/结构/合并，不导入样式；若启用映射则色值必须受白名单约束，含非法色值被剥离） | Word 行高为设定最小行高；外部 HTML 仅按默认规则导入（若启用映射则色值受白名单约束） | **[导出解析]** DOCX XML + **[浏览器]** 粘贴 DOM/DB；证据 `AC-34/*` |

---

## 5. 测试分组与执行顺序

> 总原则：先确认构建与运行环境可信（G0/G1），再按 P0 阻断数据链路（G2）→ P1 交互（G3）→ 回归（G4）→ 可选 P2（G5）。G1 不通过不得进入 G2（否则旧 jar 会造成 P0 假通过/假失败）；P0 任一 FAIL 不得以 P1 通过抵消交付结论。

| 组 | 内容 | 对应 AC | 入口/方式 | 退出条件 |
| --- | --- | --- | --- | --- |
| **G0 编译与单测基线** | 装依赖（如缺）、`npm run test:board`、`vue-tsc --noEmit`、`npm run build`、Java 测试（若有）；记录源码 md5 | AC-29（部分）、G1 前置 | `tree_md5.sh`、`npm run test:board`、`vue-tsc --noEmit`、`npm run build`；`mvn package` 由 G1 做 | 命令退出码 0；记录指纹 |
| **G1 后端打包/重启/白名单探针** | reset QA 库 → `mvn package` → 启动 18777 → seed-users → `whitelist-probe` → 启动 15177 → probe → seed fixtures | AC-01、AC-08（创建清洗部分）及所有 P0 前置 | `qa_env.sh reset-db/build/start-backend/seed-users/whitelist-probe/start-frontend/probe`、`seed_table_data.py` | `sanitizer-probe.json` `ok=true`；`pages.json` `whitelist_check` 全 true；三探针 401/200/401 |
| **G2 P0 数据保真** | 保存/刷新/协作/历史预览/只读渲染、导出 PDF/Word/MD、复制序号、非法值清洗、旧文档兼容 | AC-02、AC-03、AC-04、AC-05、AC-06、AC-07、AC-08、AC-01（补单测证据） | 浏览器脚本（AC-02/03/06/07/08）+ 导出脚本 + `check_exports.py` + `db_util.py` | P0 八条全部 PASS；任一 FAIL 阻断交付，缺陷修复后重跑对应 AC + 回归 G1 |
| **G3 P1 交互与回归** | 工具栏/色板/对齐/块菜单/标题行/均分列宽/行列选择/合并拆分/粘贴剪切删除/禁止嵌套/键盘/既有能力/协作/只读/入口可达 | AC-10、AC-11、AC-12、AC-13、AC-14、AC-15、AC-16、AC-17、AC-18、AC-19、AC-20、AC-21、AC-22、AC-23、AC-24、AC-25、AC-26、AC-27、AC-28 | 浏览器脚本（每个场景新 context/新页/新表）；协作 AC-26 双 context；只读 AC-18/27 用 `qa-reader` | P1 20 条全部 PASS；失败项修复后重跑该 AC 与受影响的相邻回归（如 AC-17/18 互相回归，AC-10/11/28 互相回归，AC-14/15 互相回归） |
| **G4 工程与全量回归** | 运行全部单测/typecheck/build；核对新增纯函数测试覆盖清单；既有画板 16 测试 + `articleHistory.test.ts`；记录代码审查结论 | AC-29 | `npm run test:board`（含新增测试）、`vue-tsc`、`npm run build`、`mvn test`（若有）、代码阅读 | 全部通过；覆盖清单无缺项；`md5-end.txt` 与 start 一致（或记录差异并重跑受影响 AC） |
| **G5 P2 可选** | 若实现则验收 AC-30～AC-34；否则逐项记录「未实现（P2 可选）」并附证据（grep/更新计划/代码） | AC-30～AC-34 | 浏览器 + 导出解析 | 实现项 PASS；未实现项记录 N/A，不计通过率 |
| **G6 收尾** | 保存 `md5-end.txt`、汇总证据清单、生成验收报告（通过率、缺陷、发布结论）、`qa_env.sh stop`；批末按负责人要求清理 QA 库 | — | `tree_md5.sh`、`qa_env.sh stop` | 证据完整、端口释放、未触碰用户环境 |

**建议时间盒**：G0≈5min、G1≈5–10min、G2≈40–60min（导出与目检占大头）、G3≈90–120min、G4≈10min。某条 AC 卡住时记录 BLOCKED 与原因，不阻塞其他独立分组；P0 阻断项优先全部执行。

**返工后复验范围**：只复验上一轮失败项 + 返工改动涉及的相邻 AC（按 PRD F-xx 映射），并重跑 G1（jar 指纹/白名单探针）与 G4（单测/构建）；代码在验证期间变化时按 §1.3 重新取指纹并列出重跑清单。

---

## 6. 风险与应对

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 后端改了源码但未重新 `mvn package`/重启 QA 后端；或连错库/连到旧进程 | P0 假失败（属性被旧 jar 剥离）或假通过 | G1 强制 `build` + 新 PID/lstart + jar/class sha256 + `whitelist-probe`；seed 时回读 `FIX-LONG-B` 校验属性；探针失败立即停止，不进入 G2 |
| 本 worktree 无 `web/node_modules`、可能离线 | 无法 typecheck/build/启动前端 | 先按项目方式 `npm ci`；若离线失败，保留日志、向负责人确认依赖准备方式；不修改产品依赖来绕过 |
| `mvn package` 在 Bash 工具后台化卡住；`nohup` 进程被回收 | 构建/QA 服务中断 | `mvn` 前台运行并设合理 timeout；QA 进程用 `launch.py`（`start_new_session=True`）；每次操作前检查 pid 与端口，不杀非 QA 进程 |
| PDF 是 html2canvas 光栅化单长页（无文本层）；17 行表去掉 `max-height` 后可能触发 `MAX_PAGE_HEIGHT=14400` / `MAX_CANVAS_DIMENSION=32000` / `MAX_CANVAS_AREA=48M` 限制或缩放 | 无法用文本提取断言末行/序号；长表仍可能被缩放难读或分页 | 用 PyMuPDF 渲染 PNG + 像素/几何分析（17 个行带墨迹、列宽比例、色块采样、行高）+ QA 目检渲染图（Read 工具查看 PNG）；若实现采用分页则逐页拼接核对全部行；记录 `render_px` 尺寸与可读性；不把「单页/多页」本身判失败，只按「不裁切、可读、列宽比例可辨」验收（PRD A-10） |
| 无头 Chrome 的悬停/拖拽/选择条命中不稳定；悬浮工具栏位置依赖滚动与视口 | 交互类误判 | 真实鼠标多步移动、每次先 `scrollIntoView` 并重算 `getBoundingClientRect`；截图留证；对同一交互失败重试 2 次后再判，仍失败检查是否缺真实 pointer 事件（`pointermove` 计数为 0 的拖动结论作废） |
| 中文字体/渲染差异影响 PDF 像素采样 | 颜色/对齐判定误判 | 采样取单元格中心区域中位色/容差 ±8；对齐以相对位置（质心偏移）判断；颜色缺失是「整块无对应色」的明显差异，不做逐像素比对 |
| 中文 IME 在 headless 下只能驱动 CDP 组合管线，无法验证系统候选窗/真实选词 | IME 结论不完整 | 使用 `Input.imeSetComposition`+`Input.insertText` 验证组合态不跳格、不误触快捷键、标点/文本落格；报告标注候选窗为人工补验项，不把自动化 IME 等价为真实系统 IME 全部验证 |
| Ctrl/⌘ 键位差异（macOS 用 ⌘/Meta；代码/PRD 文案可能写 Ctrl） | 快捷键用例误判 | macOS 上主用 `Meta`；另抽测 `Control` 组合记录是否可用；如 PRD 以 ⌘ 为准（AC-24 明确 ⌘Z/⌘A/⌘⌥ 等）则 Meta 为判定基准，Control 行为差异记为环境/兼容性观察 |
| 剪贴板权限与无头真实键盘粘贴限制（T1 §7 已知） | 复制/粘贴/剪切验证不完整 | `grant_permissions(['clipboard-read','clipboard-write'])`；复制/剪切优先用会真实写系统剪贴板的按钮/菜单入口；粘贴先试真实 `Meta+V`，失败回退合成 `ClipboardEvent('paste')` 并明确标注为合成事件；同轮记录真实键盘是否触发原生事件；备份/恢复 `pbpaste` |
| Chrome 144+ 远程调试授权框 / 误操作用户标签页 | 阻塞或污染用户页面 | 不使用 CDP 9333 中继与用户 Chrome；Playwright 自启无头 Chrome（独立临时 profile，单连接）；不访问 5173/8765；不操作标签页 0/1 |
| 协作保存/OT 时序（90ms 合并、约 500ms 快照）导致读库早于落库 | 假失败 | 等待 `collab_version`/`revision` 变化或轮询 QA 库 `pages.content` 至目标状态（上限 5s），再断言；B 端轮询 DOM 至多 3s；失败前保存网络日志 |
| `.tableWrapper` 内部滚动（`max-height:min(70vh,640px)`）与吸顶滚动补偿影响坐标 | 点击/拖拽落点偏移 | 使用 DOM 实时 rect 定位；必要时滚动 `.tableWrapper` 与页面分别测试吸顶；对长表用 `FIX-LONG-*` 专测导出，交互类用 3×3/5×5 短表避免滚动干扰 |
| 测试脚本依赖实现方选择的 DOM 名/选择器（新工具栏类名、色板 `data-color`、块菜单触发器、选择条类名）未固定 | 脚本无法命中或误判 | §7 向实现方提出可测性约定（稳定 `data-*`/ARIA/既有类名保留）；执行首轮先用 DOM 探查脚本确认实际选择器并记录适配（不判产品缺陷）；优先按可访问名（`aria-label`/可见文字）定位 |
| 并行子任务（T4）在验证期间继续改代码；git worktree detached HEAD | 证据与最终交付不一致 | `md5-start/end` 冻结；Janus 告知提交后文件是否变化；变化时重取指纹并明确重跑 AC 清单；不把旧指纹结果当新代码结论 |
| 夹具格式与实现存储约定不一致（如 `colwidth` 逗号数组、`<p></p>` 空段落解析） | 夹具被编辑器重写/解析异常，造成非真实缺陷 | seed 后用编辑器打开并做一次无实质修改保存，核对往返后的存储形态；若实现采用不同格式，按实际格式调整夹具脚本并在报告记录（夹具脚本问题不是产品缺陷） |
| 非阻塞项（P2 未实现、Edge 观察项）被误计为失败或通过 | 通过率/结论失真 | P2 单独列示 N/A；环境观察、需求歧义单列不计缺陷；发布结论以 P0/P1 与明确阻塞项为准 |
| 误碰用户环境（5173/8765/zhixu_kb/用户 Chrome） | 污染用户数据/会话 | 所有脚本硬编码守护（拒绝含 5173/8765/9333 的 URL、拒绝非 `zhixu_table_qa_*` 库）；只用 18777/15177；结束检查端口；证据中不写入用户剪贴板内容 |

---

## 7. 需实现方注意的可测性要求

以下约定便于独立验证稳定命中，不要求新增依赖；若实现采用不同命名，请在交付说明中列出实际名称/选择器，QA 首轮做适配并记录，不因命名差异直接判产品失败（除非同时违反 PRD 的 ARIA/语义要求，如 AC-11）。

1. **存储属性（必须，PRD §4.3）**：
   - `th/td`: `data-bg-color`（允许色板值）、`data-text-align="left|center|right"`、`data-valign="top|middle|bottom"`（未设置时**不写属性**）；保留 `colspan`/`rowspan`/`colwidth`/`data-sticky-column`；
   - `tr`: `data-sticky-row="true"`、`height`；`table`: `data-serial="true"`、旧 `data-sticky-header`；
   - 存储/协作/历史/导出**不依赖 `style` 属性**；`style` 不被服务端放行（AC-01/08）；序号列存储为空单元格（不回写数字/序号文本）。
2. **允许色板常量可核对**：16 色（含 T1 实测 `rgba(...)` 原值的归一化表示）与旧 3 色应集中定义在可被导出/测试引用的模块；色板按钮提供 `data-color`（或 `aria-label`/`title` 含色名，如「浅红」）且值与该常量一致，便于 AC-12/`check_exports` 对照；建议在 `tablePalette.ts` 中导出 `ALLOWED_BG_COLORS` 等常量。
3. **工具条/菜单语义（AC-11、AC-14、AC-28）**：
   - 表格工具栏与子菜单/浮层保留/使用稳定类名（现有 `.table-tools`、`.bubble-menu`；新增如 `.table-palette`、`.table-align-menu`、`.table-more-menu`、`.table-block-menu`、`.table-menu-trigger`），避免与通用 `.bubble-menu` 选择器混淆（通用气泡在表格内隐藏时不要用 `.bubble-menu` 同时包裹表格工具栏，或给出清晰区分类）；
   - 工具栏容器 `role="toolbar"`；每个按钮有 `aria-label`（无可见文字时必须有）与 `title`，开关按钮 `aria-pressed="true|false"`；按钮内不放 emoji（⬜⬅⏺➡ 等移除或换 `AppIcon`）；
   - 建议按钮提供 `data-action`（如 `add-row`、`add-col`、`delete-row`、`delete-col`、`header-row`、`header-col`、`serial`、`sticky-row`、`sticky-col`、`clear-sticky`、`copy`、`cut`、`delete-table`、`merge`、`split`、`bg`、`align`、`more`、`link`、`comment`）以及浮层项 `data-color`/`data-align="left|center|right"`/`data-valign="top|middle|bottom"`，名称/语义稳定。
4. **块菜单触发器**：位于表格左上角、与拖拽手柄同行，悬停 600ms 或单击打开；提供稳定选择器（如 `.table-menu-trigger` 或 `data-testid="table-menu-trigger"`、`aria-haspopup="menu"`）；菜单项使用可访问名「标题行」「标题列」「均分列宽」「复制」「剪切」「删除」，开关项带 `role="menuitemcheckbox"`/`aria-checked` 或 `aria-pressed`；只读态不渲染。
5. **行列选择条与手柄**：行/列选择条（10px）提供稳定类名或 `data-table-row-bar`/`data-table-col-bar`、`data-row-index`/`data-col-index`；选中视觉用现有 `.selectedCell` 或等价类，遮罩计算样式可读取（伪元素 `::after` 或遮罩元素，统一半透明色）；边缘插入点/拖拽手柄/行高拖拽保持现有类名与 `aria-label` 不退化；只读态不渲染。
6. **新表/新建表与嵌套**：单元格内 `/` 与块插入 `+` 菜单项不包含「表格」；外层 `SlashMenu` 条目保留可读文本或 `data-command` 便于断言；顶层插入仍可用。
7. **复制/粘贴/剪切**：复制必须同时写 `text/plain`（TSV）与 `text/html`；粘贴处理识别 `text/html` 中的 `<table>`（知序来源带 `data-bg-color`/`data-text-align`/`data-valign` 等属性时往返保留；外部来源忽略内联样式只取结构/合并/文本）与纯文本 TSV（仅入当前格）；「复制/剪切」按钮保留可访问名与「已复制/复制失败」反馈文本。
8. **键盘可观察性**：单元格选区沿用 Tiptap `CellSelection` 与 `.selectedCell` 类（或提供可等价判断的活动格/选区信息，如 `data-selected`/`aria-selected`）；焦点所在格可通过 `document.activeElement.closest('td,th')` 识别（单元格内可编辑元素保持可聚焦）；末格 Tab 新增行、Esc 清选区等行为不依赖未公开调试钩子即可从 DOM 观察。
9. **导出**：`transfer/pdf.ts` 导出宿主给表格容器加稳定类名（如 `.pdf-export-body` 下 `.tableWrapper`）便于 QA 检查；确保 PDF 宿主覆盖 `.tableWrapper` 的 `max-height/overflow` 且不强制列等分；`docx.ts` 输出标准 `w:shd`/`w:jc`/`w:vAlign`/`w:gridSpan`/`w:vMerge`/`w:tblHeader` 与序号文本；Markdown 导出按 §4.3 输出序号列数字。
10. **历史版本与只读**：版本历史预览继续用 `BlockEditor :editable="false"`（或等价只读渲染）并带 `.version-preview` 容器，共享同一配色/对齐/序号规则；只读态不渲染任何编辑控件。
11. **测试入口**：新增表格纯函数测试接入 `web/scripts/run-tests.mjs`（或提供 `test:table` 并在 `test:board` 中一并执行）；建议补充 `HtmlSanitizer` Java 单测（`mvn test` 可跑）；若目录/文件名与 PRD §7.2 建议不同，在交付说明列出。
12. **更新计划/更新日志**：交付时按项目约定回填知识库空间 4 page 12/13，未实现项（尤其 P2）不得写成已完成；QA 验收报告将核对实现说明与实际。

---

## 8. 证据清单与归档规范

### 8.1 目录结构（`/tmp/janus_ui/qa_table/evidence/<run>/`）

```
evidence/<run>/
  md5-start.txt / md5-end.txt          # 源码 md5、git 状态、jar/class sha256
  env/                                  # 端口/lsof、backend-proc、jar sha、class sha、探针输出
  logs/
    test-board.log  typecheck.log  build.log  mvn-package-*.log  mvn-test.log
    session-<account>-<ts>.json         # console/pageerror、写请求列表、paste_methods
  fixtures/pages.json                   # 夹具页 id/publicId/URL/whitelist_check
  screenshots/AC-xx_<slug>_<step>.png
  AC-xx/
    sanitizer-probe.json / *_tables.json / *_steps.json / clipboard_*.json
    floaters_*.json / buttons_*.json / readonly_tables.json / visible_controls.json
    test_coverage_checklist.md / ...    # 各 AC 的结构化观察 JSON
  exports/
    AC-04/*.pdf + render/page-*.png + report.json
    AC-05/*.docx + docx-*.json (+ document.xml 抽存)
    AC-06/*.md / *.pdf / *.docx ...
  db/
    AC-xx_content.txt / AC-xx_version_content.txt / before_after 等
  reports/
    summary.json / acceptance-report.md（执行阶段产出）
```

### 8.2 证据命名与规范

- 每个 AC 至少包含：**操作前/后快照**（DOM/几何/属性/计算样式 JSON）、**关键步骤截图**（全页或元素）、**方法标注**（真实鼠标/键盘 vs 合成粘贴事件；CDP IME vs 人工）、**命令与输出**（退出码、关键 stdout）、**DB 查询输出**或导出文件解析 JSON。
- 导出文件保存原始文件 + sha256 + 解析报告 + 渲染 PNG；不修改导出文件。
- 缺陷证据放在对应 `AC-xx/` 下，命名引用缺陷编号 `BUG-ACxx-<n>_*`。
- 证据只记录 QA 库/QA 栈数据；不复制用户 `zhixu_kb` 内容或用户剪贴板内容到报告。

### 8.3 判定汇总表模板（执行阶段填写）

| AC | 优先级 | 验证方法 | 结果（PASS/FAIL/BLOCKED/N/A） | 证据路径 | 缺陷编号 | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
| AC-01 | P0 | 单测+API+DB | 待执行 | `AC-01/sanitizer-probe.json` | — | 未执行 |
| … | | | | | | |
| AC-30～34 | P2 可选 | 浏览器+导出解析 | 按实现 | | | 未实现记 N/A |

---

## 9. 脚本与夹具清单（`/tmp/janus_ui/qa_table/`，不进仓库）

| 文件 | 状态 | 说明 |
| --- | --- | --- |
| `qa_env.sh` | 草稿已语法检查 | QA 栈 18777/15177/`zhixu_table_qa_<batch>`；`build`/`reset-db`/`seed-users`/`start-backend`/`start-frontend`/`start`/`restart-backend`/`probe`/`whitelist-probe`/`status`/`stop`/`clean-db`；端口/库名硬编码守护 |
| `launch.py` | 草稿 | `start_new_session` 后台启动 + pid/log |
| `tree_md5.sh` | 草稿已语法检查 | 源码 md5 + git 状态 + jar/class sha256 |
| `seed_users.py` | 草稿 | SQL 写入 `admin`/`qa-editor`/`qa-editor2`/`qa-reader`（PBKDF2 同 Java 参数） |
| `fixtures_table.py` | 草稿（已 `py_compile` 与冒烟导入） | 17×5 长表 A/B/PLAIN、`FIX-LEGACY`、`FIX-ILLEGAL*`、`base3/5/6x5`、`fivecol`、`serial5/serial3`、`nested_history`、外部 HTML/TSV |
| `seed_table_data.py` | 草稿 | API 建空间/成员/夹具页 + SQL 直写 raw 非法值页；输出 `pages.json` 并校验白名单生效 |
| `sanitizer_probe.py` | 草稿 | AC-01 payload 经运行中 QA 后端建页回读 + DB 比对；断言保留/剥离项 |
| `harness_table.py` | 草稿 | Playwright 无头会话：登录/打开/表格快照/浮动工具栏/选择/拖选/Shift+点击/⌘+点击/键盘/IME(CDP)/剪贴板读写/合成粘贴/UI 导出下载/历史预览/写请求记录 |
| `db_util.py` | 草稿 | 只读查询 QA 库 `pages`/`page_versions` |
| `check_exports.py` | 草稿 | DOCX XML 解析、MD 解析、PDF 渲染 PNG + 墨迹包围盒/主色统计 |
| `README.md` | 草稿 | 使用顺序与隔离原则 |

> 这些脚本是「工具草稿」：未对产品做任何功能验收，具体的每 AC 执行脚本（`cases/ACxx_*.py`）在独立验证执行任务中编写/运行，证据以执行阶段产出为准。

---

## 10. AC ↔ 夹具 ↔ 验证方法 速查矩阵

| AC | 优先级 | 主夹具/场景 | 验证方法 | 关键证据 |
| --- | --- | --- | --- | --- |
| AC-01 | P0 | AC-01 payload / `FIX-ILLEGAL` | 单测 + API/浏览器 + DB | `sanitizer-probe.json`、Java 单测日志 |
| AC-02 | P0 | `FIX-BASE3`（A/B/历史预览） | 浏览器 + DB + 导出 | 四处表格快照、DB 内容 |
| AC-03 | P0 | `FIX-BASE3` | 浏览器 + DB | 六项属性/撤销步骤 JSON |
| AC-04 | P0 | `FIX-LONG-A/B/PLAIN` | 浏览器 + 导出解析(PDF 渲染) + 目检 | PDF、render PNG、report JSON |
| AC-05 | P0 | `FIX-LONG-A/B` | 浏览器 + 导出解析(DOCX XML) | DOCX、docx JSON |
| AC-06 | P0 | `FIX-SERIAL3`、`FIX-LONG-B` | 浏览器(剪贴板) + 导出解析 + DB | clipboard JSON、MD/DOCX/PDF、DB 内容 |
| AC-07 | P0 | `FIX-LEGACY` | 浏览器 + DB | 前后快照、DB 内容 |
| AC-08 | P0 | `FIX-ILLEGAL-RAW`、`FIX-ILLEGAL-EXPORT-RAW` | DB + 浏览器 + 导出解析 | 前后 DB、导出解析、dialog 记录 |
| AC-10 | P1 | `FIX-BASE3/5` 四态 | 浏览器几何 | floaters JSON、截图 |
| AC-11 | P1 | 工具栏/菜单 1440 与 1280 | 浏览器 DOM | buttons JSON、截图 |
| AC-12 | P1 | `FIX-BASE3` | 浏览器 + DB | palette JSON、DB |
| AC-13 | P1 | `FIX-BASE3` | 浏览器 + DB | align steps JSON |
| AC-14 | P1 | `FIX-BASE3` + `qa-reader` | 浏览器 | menu states JSON、截图 |
| AC-15 | P1 | `FIX-BASE3`、`FIX-SERIAL5` | 浏览器 + DB | 属性快照、滚动截图、DB |
| AC-16 | P1 | `FIX-FIVECOL`、单列、带序号 | 浏览器 + DB | colwidth JSON、DB |
| AC-17 | P1 | `FIX-BASE5` | 浏览器真实指针 | selection steps JSON |
| AC-18 | P1 | `FIX-BASE5` + `qa-reader` | 浏览器 + DB | 步骤 JSON、截图 |
| AC-19 | P1 | 新建 3×3 / `FIX-BASE3`、`FIX-SERIAL5` | 浏览器 + DB | merge steps JSON、DB |
| AC-20 | P1 | `FIX-BASE6x5`、4 列/1 行新页、`EXT_PASTE_HTML` | 浏览器剪贴板 + DB | 剪贴板/铺开 JSON、DB |
| AC-21 | P1 | `FIX-BASE3` / 空表 | 浏览器剪贴板 | 粘贴 JSON |
| AC-22 | P1 | 3×3、`FIX-BASE6x5`、含合并/表头表 | 浏览器剪贴板 + DB | 剪贴板/结构 JSON |
| AC-23 | P1 | `FIX-BASE3`、正文空段落、`FIX-NESTED-HISTORY` | 浏览器 + DB | menu/nested JSON、DB |
| AC-24 | P1 | `FIX-BASE3` | 浏览器键盘 + CDP IME | key steps JSON、IME 记录 |
| AC-25 | P1 | `FIX-BASE5`、`FIX-LEGACY` | 浏览器真实指针 + 剪贴板 + DB | 七项 JSON、截图、DB |
| AC-26 | P1 | `FIX-COLLAB`（A/B 双 context） | 浏览器 + DB + 网络日志 | A/B steps JSON、writes、DB |
| AC-27 | P1 | `FIX-READONLY` + `qa-reader` | 浏览器 + 网络日志 | 只读快照、控件清单、writes |
| AC-28 | P1 | `FIX-BASE3/5` 选中文字态 | 浏览器 + 剪贴板 + DB | entries JSON、截图 |
| AC-29 | P1/SG | 全仓库 | 命令/构建 + 单测 + 代码阅读 | 各日志、覆盖清单 |
| AC-30～34 | P2 可选 | 按实现 | 浏览器 + 导出解析 | 实现项证据；未实现记 N/A |

---

## 11. 变更记录

| 版本 | 日期 | 内容 |
| --- | --- | --- |
| 草案 v1 | 2026-12-19 | T7a：依据 PRD `editor-table-feishu-parity.md`、T1 飞书实测与 T2 现状盘点，设计正文表格独立验证方案；覆盖 AC-01～AC-08、AC-10～AC-29（28 条）及 P2 可选 AC-30～AC-34（5 条）；确定独立 QA 栈（18777/15177、`zhixu_table_qa_<batch>`@3307）、冻结指纹、固定夹具、分组顺序、风险应对与可测性要求；准备 `/tmp/janus_ui/qa_table/` 脚本/夹具草稿。尚未执行功能验收。 |
