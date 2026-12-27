# 部门管理独立验证报告（20261228-r1）

> 执行者：DEPT-QA　日期：2026-12-28　依据：`docs/PRD/department-management.md`（AC-1～AC-24、第 6/7 节）与 `docs/reviews/department-management-testplan.md`

## 1. 验证对象与环境

| 项目 | 值 |
| --- | --- |
| 被验证提交 | `392b77c2f69c77a0a6b17e4f5da54165c6e53541`（detached HEAD，未 push） |
| 升级前基线 B0 | `392b77c^`（`src/main/resources/schema.sql` 取 B0 版本建旧库） |
| 工作区状态 | `git status --porcelain` 仅显示两份未跟踪文档（PRD、测试计划）；实现源码无未提交改动 |
| 源码冻结 | 验证开始/结束分别对 `src`、`web/src` 的 255 个源码文件生成 SHA-256，`env/source-start-full.sha256` 与 `env/source-end-full.sha256` 完全一致；HEAD 未变化；jar SHA-256 `b37cd10f91229f59ec3096985ec8bd9db152ce2525e87e8b1fcf76fede2160f3`（构建产物 `target/knowledge-base-2.0.0.jar`） |
| 后端 | 新构建 jar，`127.0.0.1:18830`（`KB_PORT=18830`），DB 仅指向 `zhixu_dept_qa_20261228_r1_*`（127.0.0.1:3307, root/root） |
| 前端 | `npx vite --host 127.0.0.1 --port 15230 --strictPort`，`KB_API_TARGET=http://127.0.0.1:18830` |
| 浏览器 | Playwright 自启 headless Google Chrome 159.0.8154.113（系统 Chrome，每次独立 `chrome-profile-*` 临时 profile 与独立 context；未使用用户 Chrome/CDP 9333/relay） |
| 隔离库 | `..._seed`（B0 冻结快照）、`..._live`（功能/UI）、`..._empty`（AC-4）、`..._run`（正常升级+重复启动）、`..._failure`（故障注入+重试） |
| 证据根目录 | `/tmp/janus_ui/qa_department/20261228-r1/`（`env/ logs/ screenshots/ api/ db/ migration/ fixtures/ reports/ scripts/`） |

隔离红线执行情况：全程未访问 5173/8765/9333、未读写 `zhixu_kb`、未操作任何非 QA 前缀库；所有 DB 写操作前校验库名前缀 `zhixu_dept_qa_20261228_r1_`，停止进程前核对本轮 PID 与命令行。

## 2. 执行的检查

### 2.1 工程基线（全部通过）

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 后端构建 | `mvn -q -o -DskipTests package` | rc=0，jar sha256 `b37cd10f…2160f3`（`logs/jar.sha256`） |
| 后端测试编译 | `mvn -q -o test-compile` | rc=0 |
| Java 测试（7 个类，直接以 `java -cp` 运行） | `DepartmentRulesTest` / `DepartmentSchemaMigrationTest` / `DepartmentAdminTest` / `HtmlSanitizerTest` / `BoardSectionExportTest` / `BoardSectionTest` / `BoardEditingPresenceTest` | 全部 rc=0：24 / 33 / 148 / 105 / 48 / 17 / 73 项断言全部通过（`logs/java-*.log`） |
| 前端全量测试 | `cd web && npm run test:board` | rc=0，`ok 36 test file(s) in 13111 ms`（含新增 `departmentRules.test.ts`，`logs/npm-test-board.log`） |
| 前端类型检查 | `cd web && npm run typecheck` | rc=0（`logs/npm-typecheck.log`） |
| 前端构建 | `cd web && npm run build` | rc=0，`✓ built in 1.03s`；仅有既有的 chunk > 500 kB 警告（`logs/npm-build.log`） |

### 2.2 动态验证（API + DB + 真实浏览器 + 迁移 + 并发，全部通过）

- 接口/DB 自动化检查 80/80（`reports/api-checks.json`）。
- 浏览器管理员 CRUD/权限/回归 33/33（`reports/ui-admin-crud-checks.json`）。
- 浏览器成员部门搜索选择/键盘/失败重试/输入保留 28/28（`reports/ui-member-select-checks.json`）。
- 浏览器 AC-17 干净基线纯键盘 3/3（`reports/ui-keyboard-ac17-checks.json`）。
- 浏览器 AC-4 空库 3/3（`reports/ui-ac04-checks.json`）。
- 浏览器 AC-22 过期部门场景 2/2（`reports/ui-ac22-checks.json`）。
- 迁移（正常升级、重复启动、故障注入、修复重试）28/28（`reports/migration-checks.json`）。
- 回归读点（个人资料/目录/空间成员/评论提及/通知/在线读者/成员编辑）15/15（`reports/regression-checks.json`）。

> 说明：现有 Java 测试代码自身会在 3307 创建并自动删除 `zhixu_department_test_*` 临时库；验证结束后已确认无任何残留（与 QA 前缀库一起核对）。

## 3. 逐条 AC 判定

**汇总：PASS 24 / FAIL 0 / UNVERIFIED 0（合计 24）**

| AC | 判定 | 实际命令或操作 | 关键观察与输出 | 证据 | 缺陷 |
| --- | --- | --- | --- | --- | --- |
| AC-1 | PASS | Playwright 登录 `qa-admin-a`；枚举侧栏链接；分别点击「部门管理」「成员管理」；直接访问 `/wiki/departments`；页面内 `GET /api/admin/departments` | 侧栏「成员管理」「部门管理」各 1 个独立入口；部门页 URL `/wiki/departments`、标题「部门管理」；成员页 `/wiki/admin`、标题「成员管理」；直接路由可达；API 200 | `screenshots/AC-01_departments.png`、`reports/ui-admin-crud-checks.json`、`reports/api-checks.json` | 无 |
| AC-2 | PASS | `qa-member` 浏览器登录；查侧栏；直接访问 `/wiki/departments`；页面内调用 GET/POST/PUT `/api/admin/departments`；另用 API 客户端测 GET/POST/PUT/DELETE 与 `/api/admin/users`、匿名 GET；比对 DB 快照 | 侧栏无「部门管理」「成员管理」；直接访问被重定向至 `/wiki`，DOM 无任何部门数据；成员 GET/POST/PUT 均 403（DELETE 因无映射返回 405，属方法级拒绝）；匿名 GET 401；DB 前后完全一致 | `screenshots/AC-02_member_blocked.png`、`reports/api-checks.json`、`reports/api-evidence.json` | 无 |
| AC-3 | PASS | API 建「界面二人部」（1 正常 + 1 已停用成员）与「停用测试部」（0 成员已停用）；浏览器打开部门管理；核对 API/DB 分组计数 | 界面二人部：启用 / 2（停用账号计入）；停用测试部：已停用 / 0 且未被隐藏；API 与 DB 一致 | `screenshots/AC-03_list.png`、`reports/api-checks.json`、`reports/ui-admin-crud-checks.json` | 无 |
| AC-4 | PASS | 后端切到 `..._empty`（schema + 管理员，无部门）；浏览器打开部门管理；调用 API 并查 DB | 页面显示「暂无部门」，无表格行、无空名称记录；API `departments: []`；DB 0 行 | `screenshots/AC-04_empty.png`、`reports/ui-ac04-checks.json` | 无 |
| AC-5 | PASS | UI 新增「 界面新增部 」，保存后刷新；核对 API/DB；另在全新空 QA 库对原值「 产品部 」执行 API 精确复验 | 列表有且仅有一条去除首尾空白的「界面新增部」，启用、成员数 0；刷新后一致；DB 一行为 trim 后名称（HEX 核对无空格）；空库新增「 产品部 」返回 201 `{id:1,name:"产品部",active:true,memberCount:0}`，列表 1 条，DB HEX=`E4BAA7E59381E983A8` 无首尾空格 | `screenshots/AC-05_input.png`、`screenshots/AC-05_after.png`、`reports/ui-admin-crud-checks.json`、`reports/api-checks.json`、`reports/ac5-exact.json` | 无 |
| AC-6 | PASS | UI 依次提交空白、101 字符、` 产品部 `、` 停用测试部 `；API 同样重测并加测 100 字符边界；比对部门表快照 | UI/API 均拒绝并显示「部门名称不能为空」「部门名称不能超过 100 个字符」「部门名称已存在」「部门名称已存在」；停用部门参与重名；原数据行前后快照一致；100 字符边界可保存（201） | `screenshots/AC-06_dup_inactive.png`、`reports/api-checks.json`、`reports/ui-admin-crud-checks.json` | 无 |
| AC-7 | PASS | UI 将「界面改名部」（1 正常 + 1 已停用）改名为「界面产品研发部」；核对成员管理、个人中心、空间设置、评论提及及对应 API；比对 DB 前后 | 部门 ID 不变、成员数 2、状态启用；两名成员仍关联同一部门；成员管理/个人资料（`/api/auth/me`）/空间成员（`/api/spaces/1/members`）/评论提及/通知/目录搜索均重新显示新名；角色、账号状态、密码哈希、`space_members`、评论与提及行均未变 | `screenshots/AC-07_department.png`、`AC-07_members.png`、`AC-07_space_settings.png`、`AC-07_profile.png`、`reports/api-checks.json`、`reports/ui-admin-crud-checks.json` | 无 |
| AC-8 | PASS | UI 将「待改名B」改为「待改名A」；API 重测（含前后空格）；比对 DB | 均返回/显示「部门名称已存在」；A/B 原名称、ID、成员数、成员归属不变 | `screenshots/AC-08_rename_collision.png`、`reports/api-checks.json`、`reports/ui-admin-crud-checks.json` | 无 |
| AC-9 | PASS | UI 新增「界面停用部」并停用；成员管理新增成员搜索「界面停用」；API 查询 `active=true&q=` 并用停用 ID 新建成员 | 部门页仍显示「已停用 / 0」；成员搜索结果不出现并提示「未找到匹配的启用部门」；API 启用搜索为空、停用记录仍在全量列表；用停用 ID 新增成员 400「所选部门不存在或已停用，请重新选择」 | `screenshots/AC-09_dept_disabled.png`、`AC-09_member_search.png`、`reports/api-checks.json`、`reports/ui-member-select-checks.json` | 无 |
| AC-10 | PASS | 「界面有成员部」（1 正常 + 1 停用）从 UI 与 API 请求停用；比对成员行 | UI/API 均拒绝，提示「仍有 2 名成员，请先调整这些成员的部门」；部门仍启用、成员数 2；两名成员归属与状态未变 | `screenshots/AC-10_blocked.png`、`reports/api-checks.json`、`reports/ui-member-select-checks.json` | 无 |
| AC-11 | PASS | UI 对「界面停用部」点击启用；成员搜索「界面停用」；核对 API/DB | 行变为「启用」；搜索结果恰有一条「界面停用部」；API id 不变；DB 同名计数 1，无重复部门 | `screenshots/AC-11_search.png`、`reports/api-checks.json`、`reports/ui-member-select-checks.json` | 无 |
| AC-12 | PASS | 检查部门页/行操作按钮；页面内 `DELETE /api/admin/departments/2`；核对 DB 与控制器源码 | 页面无「删除」按钮；DELETE 返回 405「不支持的请求方法」；部门及成员引用快照一致；`DepartmentController` 无 `@DeleteMapping` | `reports/api-checks.json`、`reports/api-evidence.json`、`reports/ui-member-select-checks.json` | 无 |
| AC-13 | PASS | 新增成员：部门搜索框输入「产」；鼠标点击结果「产品部」；保存；核对列表/DB | 结果含「产品部」，不含停用部门；选中 chip 显示「产品部」；保存后列表显示「产品部」；DB 仅 `department_id=1` / `department=产品部`；搜索 API 仅返回启用部门 | `screenshots/AC-13_search.png`、`AC-13_saved.png`、`reports/api-checks.json`、`reports/ui-member-select-checks.json` | 无 |
| AC-14 | PASS | 编辑 `qa-member-move`：搜索「研」选「研发部」保存；再次编辑点「清除」保存；比对完整用户行 | 第一次后仅关联研发部（DB id=2），无旧关联；第二次后列表显示「—」，DB `department_id=NULL`、`department=''`；name/role/active/password_hash 不变 | `screenshots/AC-14_replace_selected.png`、`AC-14_cleared.png`、`reports/api-checks.json`、`reports/ui-member-select-checks.json`；观察 OBS-1 | 无 |
| AC-15 | PASS | UI 新增与编辑：搜索框输入与启用部门完全相同的文字不选结果，直接保存；API 仅传 `department` 文本（POST/PUT）、字符串 `departmentId`、`departmentId`+冲突文本 | UI 显示「请从搜索结果中选择部门，或清空搜索」，不新增、原记录不变、输入保留；API 仅文本写入均 400 同文案且无部分修改；字符串 ID 400「参数 departmentId 必须是整数或 null」；文本+有效 ID 冲突时以 ID 为准（2/研发部），文本不能覆盖有效 ID | `screenshots/AC-15_create_unconfirmed.png`、`AC-15_edit_unconfirmed.png`、`reports/api-checks.json`、`reports/ui-member-select-checks.json` | 无 |
| AC-16 | PASS | 成员选择器输入「停用测试」（仅匹配已停用「停用测试部」）；检查结果区与可点击控件；API 重测 | 显示「未找到匹配的启用部门」；无 option 项、不展示停用部门；无「使用所输文字」「新建部门」等入口；成员/部门库无变化 | `screenshots/AC-16_no_match.png`、`reports/api-checks.json`、`reports/ui-member-select-checks.json` | 无 |
| AC-17 | PASS | 干净基线库（「研」仅匹配「研发部」）；编辑已选「产品部」的成员，聚焦搜索框（无鼠标）输入「研」→ ↓ → Enter；再输入「产」→ Esc；保存 | Enter 前 chip 为「产品部」，Enter 后替换为「研发部」、搜索框清空、菜单关闭；Esc 仅关闭菜单，chip 仍为「研发部」、焦点仍在输入框；保存后 DB `department_id=2` | `screenshots/AC-17_after_enter.png`、`AC-17_after_escape.png`、`reports/ui-keyboard-ac17-checks.json`；观察 OBS-3 | 无 |
| AC-18 | PASS | Playwright 路由拦截 `GET /api/admin/departments*` 返回 500 `{"error":"模拟部门查询失败"}`；打开部门页；放开拦截点击重试 | 页面显示「部门加载失败」「模拟部门查询失败」与「重新加载」按钮，不含「暂无部门」；重试后正常加载真实部门表 | `screenshots/AC-18_load_error.png`、`AC-18_retry_success.png`、`reports/ui-member-select-checks.json` | 无 |
| AC-19 | PASS | 从 `legacy-frozen.sql`（sha256 `d062670b…`）恢复 `..._run`，用新 jar 启动；逐用户比对 B0 基线；核对 API/DB/浏览器 | 生成 4 个部门；甲/乙（停用）/辛→研发部，丙/壬（停用）→销售部，己→研发中心，庚→研发 中心，丁→未设置；停用账号归属与状态保留；角色、空间成员、评论/提及/通知与升级前基线一致；API 成员数（研发部 3、销售部 2、研发中心 1、研发 中心 1，含停用账号）；浏览器部门页与个人中心显示正确 | `migration/legacy-baseline.json`、`migration/legacy-frozen.sql`（+`.sha256`）、`migration/run-initial-snapshot.json`、`reports/migration-checks.json`、`screenshots/AC-19_migration_departments.png`、`AC-19_migration_profile.png` | 无 |
| AC-20 | PASS | 同一冻结快照与逐用户 HEX 比对（纯空白「   」；仅首尾空白差异「研发部」「 研发部 」「研发部\t」；内部空格「研发中心」「研发 中心」） | 纯空白保持未设置、不生成空部门；仅首尾空白差异合并为同一部门；「研发中心」与「研发 中心」为两个独立部门 | `migration/legacy-baseline.json`、`migration/run-initial-snapshot.json`、`reports/migration-checks.json` | 无 |
| AC-21 | PASS | 见下方“迁移与数据完整性” | 重复启动 2 次所有部门/关联/成员数/新数据/评论不变；故障注入时启动失败、服务不开放、部分迁移完整回滚、旧数据保留；移除故障后重试成功，规范化结果与一次干净升级完全一致，再次重启不变 | `migration/repeat-before.json`、`repeat-after-1.json`、`repeat-after-2.json`、`failure-injection.json`、`failure-state.json`、`retry-snapshot.json`、`logs/migration-failure.log`、`reports/migration-checks.json` | 无 |
| AC-22 | PASS | API：新建/更新传 `departmentId=999999` 与已停用 id=5；UI：编辑选中「界面过期部X」后 DB 删除该部门、选中「界面待停用部Y」后 API 停用该部门，再保存 | API/UI 均 400 并显示「所选部门不存在或已停用，请重新选择」；不新增成员；原成员 name/role/active/password_hash/department 全部不变 | `screenshots/AC-22_deleted_dept.png`、`AC-22_disabled_dept.png`、`reports/api-checks.json`、`reports/ui-ac22-checks.json` | 无 |
| AC-23 | PASS | 顺序①先关联后停用；顺序②先停用后关联；并发：两个独立会话（`qa-admin-b`）配合 `threading.Barrier` 同时提交“新增成员关联 A”与“停用 A”，重复 10 轮，逐轮核对 DB | 顺序①：停用 409「仍有 1 名成员…」，部门仍启用；顺序②：新增成员 400「所选部门不存在或已停用…」，无关联；10 轮并发每轮恰一方成功，最终 `linked/active` 一致，永无成员关联已停用部门，失败方无残留 | `reports/api-checks.json`、`reports/api-evidence.json`（AC-23 rounds） | 无 |
| AC-24 | PASS | UI：新增部门重名、编辑成员带未确认搜索保存失败；DB：QA-only 触发器在成员更新后删除会话阶段注入失败；核对页面输入与全行数据 | UI 显示具体文案并保留未保存输入（部门名/姓名/搜索文字），DB 不变；注入失败时 API 返回 500，但 users 全行（name/role/department_id/active/password_hash）与会话数完整回滚，无半成功 | `screenshots/AC-24_dept_retain.png`、`AC-24_member_retain.png`、`reports/api-evidence.json`、`reports/ui-member-select-checks.json`；观察 OBS-2 | 无 |

## 4. 缺陷与观察

### 4.1 缺陷清单

- **无阻塞/一般产品缺陷**。AC-1～AC-24 全部 PASS，未发现数据丢失、权限泄漏、半成功、停用部门被关联、迁移半成品对外或并发双成功。

### 4.2 观察与改进建议（均不构成 AC 失败，不建议作为发布阻塞）

- **OBS-1（交互）**：成员表单点击「清除」后，`clearSelection()` 调用 `input.focus()` 会触发 `onFocus → openMenu()`，下拉重新展开并可能遮挡表单下方控件；需要点击空白处或按 Esc 关闭后再点保存。数据结果正确（AC-14 已完整走通），建议后续在清除路径避免自动展开或在失焦时关闭。证据：`reports/ui-member-select-checks.json`（`dropdown_after_clear`）。
- **OBS-2（错误文案鲁棒性）**：QA-only 触发器在成员事务中段抛 SQLSTATE 45000 时，接口返回 500 `{"error":"服务器内部错误"}`（数据完整回滚）。PRD 第 7 节定义的全部业务校验/约束场景（空名、超长、重名、有成员停用、无效/停用部门、未确认搜索）均返回明确文案并通过。建议后续将未预期数据库异常也映射为更明确的保存失败提示。
- **OBS-3（搜索高亮）**：搜索结果多于一条时，鼠标悬停会设置高亮项，方向键从当前高亮继续移动（常见 Combobox 行为）；纯键盘流程（AC-17）在单结果场景通过。证据：调试记录（首次 AC-17 运行因夹具多出「界面产品研发部」而不满足“唯一结果”前提；改用干净基线后通过，见 `reports/ui-keyboard-ac17-checks.json`）。
- **OBS-4（构建）**：前端构建存在既有的 chunk > 500 kB 警告（`logs/npm-build.log`），与本需求无关。

## 5. 迁移与数据完整性

- **B0 冻结基线**：由 `392b77c^` 的 `src/main/resources/schema.sql` 在 `..._seed` 建旧库，写入 11 个 QA 账号（含正常/已停用、带首尾空格/制表符/内部空格/纯空白部门）、1 个空间、3 种空间角色、页面、评论、@提及与通知；`mysqldump --single-transaction --skip-triggers --hex-blob` 导出 `migration/legacy-frozen.sql`，SHA-256 `d062670bc47dd9edf492bf32a0be2b6e4c84c93551837c600222f74e6b56aefa`，逐用户原始部门 HEX 记录在 `migration/legacy-baseline.json`。
- **schema 映射**：`departments(id,name,active,created_at,updated_at)`、`department_migration_state(id,completed,completed_at)`、`users.department_id INT NULL` + 索引 + 外键 `users_department`；`department.name` 唯一（`utf8mb4_0900_bin`，保留大小写与内部空格）。
- **正常升级**：新 jar 首次启动 `..._run` 即完成迁移并置 `completed=1`；生成 4 个部门，11 个账号逐用户映射与预期一致（含停用账号）；角色、启用状态、`space_members`、评论/提及/通知基线完全一致；API/浏览器读取一致。
- **重复启动**：升级后新增部门「迁移后新增部」、成员 `mig-new` 与一条评论，记录完整快照；同一 jar 停机重启两次，每次所有表快照（部门 ID/名称/状态、用户部门 ID、空间成员、评论/提及/通知、completion 标记）与重启前字节级一致（`migration/repeat-before.json` vs `repeat-after-1/2.json`）。
- **故障注入与回滚**：`..._failure` 上安装 QA-only `BEFORE INSERT ON departments` 触发器（`NEW.name='销售部'` 时 `SIGNAL SQLSTATE '45000'`）。启动时首次插入「研发部」后第二次插入失败，Spring Boot 启动失败退出（端口不监听）；核对：`departments` 0 行、`users.department_id` 全 NULL、`department_migration_state.completed=0`、旧 `users.department` HEX、空间成员、评论完全保留（`migration/failure-state.json`、`logs/migration-failure.log`）。
- **修复重试**：只 `DROP TRIGGER`（不改数据）后重启，迁移成功；规范化部门集合（4 个，名称+状态）、逐用户部门归属、`completed=1` 与一次干净升级完全一致；再次重启不变（`migration/retry-snapshot.json`）。

## 6. 回归结果

| 回归面 | 检查与结果 |
| --- | --- |
| 登录与会话 | 错误密码被拒并显示错误；停用账号 `qa-dept-disabled` 无法登录；正常登录/退出正常，退出后 `/api/auth/me` 为 `null`（`reports/ui-admin-crud-checks.json` REGRESSION） |
| 成员管理 | 管理员列表同时返回 `departmentId` 与 `department`；编辑保留部门与稳定 ID；普通成员调用 `/api/admin/*` 403；停用账号显示在成员列表并计入部门人数 |
| 个人资料 | 部门改名后个人中心、`/api/auth/me` 重新读取显示新名；未设置显示「未设置」 |
| 空间成员与权限 | `/api/spaces/1/members` 与空间设置页面显示当前部门名；`space_members` 三种角色关系改名前后不变 |
| 评论/提及/通知/在线读者 | 评论提及、`/api/auth/users/{id}`、`/api/auth/users?q=`、`/api/notifications` 的 `actorDepartment`、`/api/pages/{key}/state` 的 `readers[].department` 均读取当前部门名（`reports/regression-checks.json` 15/15） |
| 静态读写点自查 | `rg` 结果：写入口仅 `AdminMemberService`（按 `departmentId`，事务内与外键约束）、`DepartmentService.update`（改名同步刷新 `users.department` 兼容显示字段）、`DepartmentSchemaMigration`（旧文本一次性迁移）；读点全部改为 `LEFT JOIN departments d ON d.id=u.department_id`：`AuthService`、`AuthController`（目录/资料）、`SpaceController`、`PageController`（评论提及）、`NotificationService`、`PagePresenceService`、`AdminMemberService`、前端 `ProfileView/MentionMenu/SpaceSettings/PageView/commentDrafts` |
| 工程构建 | 见 §2.1：7 个 Java 测试类、前端 36 个测试文件、`vue-tsc --noEmit`、`vite build`、`mvn package` 全部 rc=0 |

## 7. 发布结论

- **质量结论：approved（可以发布）**
- **阻塞问题**：无。
- **必须复验范围**：无（若后续处理 OBS-1/OBS-2，需复验 AC-14/AC-17/AC-24 及成员保存事务回滚路径）。
- **可接受风险**：未发现涉及数据完整性、迁移、权限、并发或半成功状态的风险或限制；OBS-1～OBS-4 为不违反 PRD 的非阻塞观察/改进建议，需负责人知悉，是否纳入后续迭代由负责人决定。
- 被验证提交指纹与验证期间源码指纹一致（255 个文件哈希与 HEAD 均未变），结论仅对 `392b77c2f69c77a0a6b17e4f5da54165c6e53541` 有效。

## 8. 清理状态

- **进程/端口**：本轮后端（18830）与前端（15230）进程已按 PID 文件停止并确认命令行属于本 worktree；`lsof -nP -iTCP:18830 -sTCP:LISTEN` 与 `-iTCP:15230` 均无监听；未触碰用户 5173/8765。
- **浏览器 profile**：所有 Playwright 临时 `chrome-profile-*` 已关闭并删除，`ls -d .../chrome-profile-*` 为空；未使用用户 Chrome/9333/relay。
- **QA 库**：`..._seed/live/empty/run/failure` 在验证完成后导出逻辑 dump 并记录 SHA-256（`db/dumps/dump-hashes.json`），随后逐个显式 `DROP DATABASE`；`SHOW DATABASES LIKE 'zhixu_dept_qa_20261228_r1_%'` 与 `LIKE 'zhixu_department_test_%'` 均为空；未触碰 `zhixu_kb`。
- **证据保留**：完整证据保留在 `/tmp/janus_ui/qa_department/20261228-r1/`（33 张截图、全部检查 JSON、API/DB/迁移日志与脚本副本），可供复现与复核。
