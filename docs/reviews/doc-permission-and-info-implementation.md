# 「文档权限」「文档信息」P0 实现与自动化测试记录

> 日期：2026-12-30  
> 基线：`44114bd`（detached HEAD，改动未提交）  
> 范围：PRD F-1～F-14、AC-1～AC-29 对应的 P0 实现与自动化检查  
> 结论口径：本文记录实现和已运行的项目级自动化检查，不替代
> [`doc-permission-and-info-testplan.md`](doc-permission-and-info-testplan.md) 所要求的独立 QA、浏览器验证、
> 冻结库升级/回滚和 AC 逐条验收报告。

## 1. 接续情况与改动范围

上一轮 worktree `rmy80x96z` 的 52 个状态条目均已接入当前 worktree；该 worktree 另有 15 张调研截图，
当前目录同样有 15 张且逐文件内容一致。当前改动只位于 `src`、`web`、`docs`，未切换分支、未提交、未推送，
未启动或修改用户 `5173`/`8765` 服务，也未访问 `zhixu_kb`。

### 1.1 后端与迁移

- 权限核心：`PageRole`、`PagePermissionResolver`、`PageAccessService`、`PagePermissionSettings`、
  `PagePermissionService`、`PagePermissionController`。
- 数据结构与迁移：`PagePermissionSchemaMigration`、`PageFileRefService`、`DocumentStatistics`、
  `src/main/resources/schema.sql`。
- 入口改造：`PageController`、`PageService`、`PageLiveService`、`FileController`、
  `BoardExportController`、`HomeController`、`SpaceController`、`ShortcutService`、
  `NotificationService`、`TaskReminderService`、`PagePresenceController`、`PagePresenceService`、
  `GlobalExceptionHandler`、`ApiException`。
- 自动化：`PagePermissionResolverTest`、`PagePermissionSettingsTest`、
  `PagePermissionSchemaMigrationTest`、`DocumentStatisticsTest`、
  `PagePermissionP0IntegrationTest`、`LiveErrorNegotiationHttpTest` 及 `src/test/run-java-tests.sh`。

### 1.2 前端

- 新增弹层/组件：`SharePanel.vue`、`CollaboratorManager.vue`、`PermissionSettingsDialog.vue`、
  `TransferOwnerDialog.vue`、`DocumentInfoDialog.vue`。
- 新增辅助：`permissionRules.ts`、`modalFocus.ts`、`clipboard.ts`、`useDebouncedValue.ts`。
- 入口与回归适配：`PageView.vue`、`BoardBlock.vue`、`DocumentInfoDialog.vue`、`CommentPanel.vue`、
  `Modal.vue`、`BlockEditor.vue`、`types.ts`、`polish.css`。
- 单元测试与登记：`permissionRules.test.ts`、`modalFocus.test.ts`，均已登记到
  `web/scripts/run-tests.mjs`。

### 1.3 文档与资产

- PRD：`docs/PRD/doc-permission-and-info.md`，状态已更新为已评审/已定稿，D-1/D-2/D-3 与测试计划一致。
- 调研：`docs/research/feishu-doc-permission-info-2026-12-29.md` 及 15 张
  `docs/research/feishu-doc-permission-info-assets/` 截图。
  全局 `.gitignore` 含 `*.png`，这些截图在当前 status 中显示为 ignored；统一提交时需显式
  `git add -f docs/research/feishu-doc-permission-info-assets/`，否则不会进入提交。
- 测试计划：`docs/reviews/doc-permission-and-info-testplan.md`；独立验证尚未执行的事实保持不变。
- 本文：`docs/reviews/doc-permission-and-info-implementation.md`。

## 2. F-1～F-14 实现位置

| 功能 | 实现位置与闭环说明 |
| --- | --- |
| F-1 页面级有效权限与继承 | `PagePermissionResolver` 解析系统管理员、所有者、空间管理员、页面显式行、最近传播祖先、空间角色和公开空间；`PageAccessService` 是统一服务端入口。 |
| F-2 显式覆盖与子页传播 | `PageAccessService.resolve` 读取当前页和最近传播祖先；`PagePermissionService` 写入/删除显式行，分别对应覆盖与恢复继承；移动、删除、恢复后重新解析。 |
| F-3 管理协作者 | `PagePermissionController` 的协作者列表/候选/变更接口；`CollaboratorManager.vue` 展示来源、保护身份和传播标记，并从分享弹层及更多菜单进入。 |
| F-4 添加协作者 | 候选只查询当前空间活跃成员；批量事务校验成员和操作者有效角色；可选子页传播、站内通知和 200 字备注；添加/变更/移除写操作记录。 |
| F-5 权限设置 | `PagePermissionSettings.fromBody` 要求完整且合法的五项设置；`PagePermissionService.updatePermissionSettings` 统一校验 `manage`、落库和留痕；`PermissionSettingsDialog.vue` 提供保存、失败保留输入和高级设置分组。 |
| F-6 分享弹层 | `SharePanel.vue` 提供成员邀请、访问范围说明、复制规范 URL 和权限设置入口；P0 不渲染对外分享、加密链接或链接搜索开关。 |
| F-7 转移所有权 | `PagePermissionService.transferOwner` 锁定页面、校验当前所有者/系统管理员、目标活跃空间成员和 `expectedOwnerId` 冲突；`TransferOwnerDialog.vue` 提交原所有者角色并展示管理员保护说明。 |
| F-8 信息与数据 | `PagePermissionService.info` 返回所有者、创建者、时间和统计；`DocumentInfoDialog.vue` 为读者展示信息，对访问/操作记录展示锁定态。 |
| F-9 文档统计 | `DocumentStatistics` 计算字数、字符数；`PagePermissionService.info` 结合页面 HTML、标题、图标和已引用附件大小实时计算。 |
| F-10 互动统计 | `PagePermissionService.info` 汇总遵守隐私开关的访问人数/次数/今日新增、点赞和评论；无数据显示 0。 |
| F-11 访问记录 | `PagePermissionService.visits` 限制 `manage`、按最近访问倒序、90 天列表窗口和总人数聚合；访问由交互式页面详情写入，`sync=true` 不写，纯阅读列表过滤隐私关闭用户。 |
| F-12 操作记录 | `PagePermissionService.operations` 只允许 `manage`，支持五类筛选、倒序游标、365 天清理和前后值/详情；P0 的 `duplicate` 筛选保持空态。 |
| F-13 隐私设置 | `PagePermissionService.documentPrivacy/updateDocumentPrivacy` 持久化两个个人开关；关闭访问记录时立即删除该用户历史访问行和日聚合；`DocumentInfoDialog.vue` 保存失败回滚。 |
| F-14 全入口强制约束 | `PageController/PageService` 覆盖内容、历史、评论、收藏、移动/删除/恢复/导出；`FileController`、`BoardService`、`BoardExportController`、SSE/协同/presence、通知、任务提醒、搜索/首页/页树、快捷方式和 API token/sync 共用 `PageAccessService` 或由其服务的 `PageService.require`。 |

## 3. 服务端门控清单

| 入口 | 门控与行为 |
| --- | --- |
| 页面详情、`state`、manifest、版本列表/正文 | 直接 `requireRead`；列表只返回可读页，祖先标题按可读性过滤；无权限返回 `PAGE_NO_ACCESS`。 |
| 保存、草稿、协同 steps/snapshot、版本写入/恢复 | 要求有效 `edit`；被拒请求不得改 revision、正文或协同序列。 |
| 评论、回复、点赞 | 读取要求 `read`，写入通过 `COMMENT` 动作阈值；作者编辑/删除也同时满足页面读和评论阈值。 |
| 收藏、快捷方式、最近访问、搜索、空间页树 | 列表逐页 `canRead`；父子之间按最近可读祖先重建 `parentId`，不泄漏隐藏父标题。 |
| 页面/空间导出、打印、复制 | 通过 `EXPORT`/`COPY` 动作阈值；导出树逐页过滤；导出、打印和复制写操作记录。 |
| 附件内联与下载 | 先按 `page_file_refs` 找可读页面；无引用仅上传者可见；`download=true` 还需 `EXPORT`，下载成功写记录。 |
| 画板与画板 PNG | `BoardService` 经 `PageService.require` 要求读/编辑；PNG 先要求 `EXPORT`，再核对 board 所属页面，并写记录。 |
| SSE、协同和 presence | 订阅/发送前检查读权限；写事件再检查编辑权限；权限或设置变更关闭相关连接；presence 列表再次过滤不可读用户和头像隐私。 |
| 通知与任务提醒 | 收件箱逐页过滤，未读计数同样过滤；创建提及/评论/任务提醒前检查页面读权限；邀请和转移通知不含正文。 |
| API token 与同步 | token 复用账号身份和同一 ACL；`read` token 只允许 GET/HEAD；`sync=true` 只跳过访问计数，不跳过权限。 |
| 成员移除、页面移动/删除/恢复/彻底删除 | 移除空间成员清理该空间页面 ACL；移动按新祖先解析并关闭旧连接；软删/恢复保留 ACL，彻底删除由外键级联清理 ACL、记录、访问和文件引用。 |

### 3.1 AC-24 头像隐私返工

T2 第二轮在真实浏览器发现：后端已为关闭“展示访问头像”的用户返回
`showAvatar=false`、`avatarMode=generic`、`avatarText=👤`、`avatarUrl=null`，但 `PageView.vue`
在线协作者栏/弹层和页面点赞列表仍直接渲染姓名首字。

本轮在 `permissionRules.ts` 将展示规则收敛为 `audienceAvatarIsGeneric` /
`audienceAvatarText`：`showAvatar=false` 或 `avatarMode=generic` 时始终显示 `👤`，不信任或回退到
姓名首字；旧接口缺少头像字段时才继续使用姓名首字。`PageView.vue` 的在线头像栈、在线弹层、
页面点赞列表，`BoardBlock.vue` 的画板在线编辑头像，以及 `DocumentInfoDialog.vue` 的访问记录均使用
同一规则；只改变头像字形和样式，保留姓名、部门、在线/点赞计数不变。

自动化覆盖补充在 `permissionRules.test.ts` 与 `boardPresence.test.ts`：覆盖服务端
`generic/👤`、`showAvatar=false` 与错误 initials 冲突时仍显示 `👤`、正常 visible initials、
旧响应回退和画板在线头像。前端组件模板通过类型检查和生产构建验证。

## 4. 数据迁移、部署与回滚

`PagePermissionSchemaMigration` 使用 MySQL 命名锁串行执行，增量增加 `pages.owner_id`、
`page_visits.visit_count/first_visited_at` 及六张新表；只回填空值，不预填 ACL、设置或隐私行，
重建文件引用可重复执行。新库由 `schema.sql` 直接包含同一结构。

部署顺序为：停止旧服务 → 备份数据库 → 启动含迁移的新后端 → 检查迁移日志/表结构 → 启动前端。
旧应用可忽略新增列和表，因此应用级回滚可先切回旧包；当前没有提供破坏性 down migration，
如需删除新增结构必须从备份恢复，不能直接删列。旧版本回滚后再次升级、迁移中断注入和并发启动锁竞争
尚未在本轮自动化中验证。

## 5. 实际运行的自动化检查

| 命令 | 实际结果 |
| --- | --- |
| `mvn -q -o test-compile` | 通过，退出码 0。 |
| `java -cp "target/test-classes:target/classes:$(cat target/test-classpath.txt)" com.zhixu.kb.page.PagePermissionP0IntegrationTest` | 通过，277 assertions；覆盖权限矩阵、设置、评论/历史/导出、附件、画板、首页/页树、SSE/presence、统计/隐私、转移、操作记录、API token、成员移除、软删/恢复/彻底删除。 |
| `sh src/test/run-java-tests.sh` | 通过，退出码 0：`HtmlSanitizerTest` 137、`PagePermissionResolverTest` 17、`PagePermissionSettingsTest` 33、`DocumentStatisticsTest` 11、`PagePermissionSchemaMigrationTest` 35、`PagePermissionP0IntegrationTest` 277、`LiveErrorNegotiationHttpTest` 33 assertions。 |
| `cd web && npm ci` | 通过，安装 292 个包。 |
| `cd web && npm run test:board` | 通过，39 个测试文件、14747 ms；`permissionRules.test.ts` 的头像隐私断言与 `boardPresence.test.ts` 的画板在线头像断言均已执行。 |
| `cd web && npm run typecheck` | 通过，退出码 0。 |
| `cd web && npm run build` | 通过，2169 个模块完成生产构建，退出码 0；仅有既有大于 500 kB chunk 的体积警告。 |

## 6. AC-1～AC-29 覆盖状态

“专项自动化”表示存在本轮可执行的服务端/单元断言，不等于独立 QA 的浏览器与冻结库验收。

| AC | 本轮证据与剩余边界 |
| --- | --- |
| AC-1 | 专项自动化：迁移测试验证旧列/成员保留、不预填新行；解析测试验证默认空间/公开/管理员。未做旧包冻结库升级。 |
| AC-2 | 专项自动化：无显式行时来源为 `space`/`public`，不生成 ACL；未做真实 HTTP 日志核对。 |
| AC-3 | 专项自动化：显式 `read` 覆盖空间 `edit`，保存/协同拒绝，恢复继承后恢复。 |
| AC-4 | 专项自动化：空间 `read` 显式 `edit`，传播 false 时子页不受影响；未验证所有浏览器按钮。 |
| AC-5 | 专项自动化：详情、历史、评论、收藏、保存、协同、复制、搜索、页树、快捷方式、附件、画板、SSE 与 presence 均拒绝/过滤。 |
| AC-6 | 专项自动化：传播 `none` 覆盖子页和孙页，列表提升或移除隐藏祖先。 |
| AC-7 | 专项自动化：子页显式覆盖优先于父级传播，覆盖继续向下传播。 |
| AC-8 | 专项自动化：不传播父级授权时子页回退空间角色。 |
| AC-9 | 专项自动化：系统管理员/所有者/空间管理员不可被降权；转移权限边界和所有权检查通过。 |
| AC-10 | 专项自动化：继承行改为 `none` 只写当前页，并可通过恢复继承回退。 |
| AC-11 | 专项自动化：角色/设置参数校验、无管理权限和服务端拒绝路径；前端保存失败保留输入的源码已审查，未做浏览器注入失败。 |
| AC-12 | 专项自动化：评论阈值拒绝写入且不改数据，已有评论/历史仍可读。 |
| AC-13 | 专项自动化：复制、打印、导出、附件下载、画板导出门控；真实系统菜单/浏览器打印未执行。 |
| AC-14 | 专项自动化：页面、评论、版本、画板、附件、搜索、树、快捷方式、收藏和通知的拒绝/过滤；未做全入口原始响应哨兵扫描。 |
| AC-15 | 专项自动化：`read` 保存、画板写入、协同步骤被拒且状态不变。 |
| AC-16 | 专项自动化：撤销发送 `access-revoked`、关闭 SSE、清 presence，旧连接在恢复授权后不复活；未做真实浏览器断线表现。 |
| AC-17 | 专项自动化：候选只含当前空间活跃成员，排除非成员/停用用户；部门搜索辅助信息已实现，前端未做 E2E。 |
| AC-18 | 专项自动化：批量传播/通知/备注/操作记录原子提交，通知无正文；真实收件箱 UI 未执行。 |
| AC-19 | 代码审查与前端单测：规范 URL 复制与范围说明已实现；未在真实浏览器验证剪贴板和窄屏。 |
| AC-20 | 专项自动化：正常转移、保护角色、非法/停用/非成员目标、原所有者角色、旧所有者重放冲突；未做双会话真实并发。 |
| AC-21 | 专项自动化：信息字段、正文/评论/点赞变化后的统计刷新和附件大小；未与独立脚本逐字节核对。 |
| AC-22 | 专项自动化：交互详情计数、`sync=true` 不计数、同用户累计、不同用户人数和 token 路径；未做真实 HTTP 轮询流量。 |
| AC-23 | 专项自动化：关闭立即删除访问行和聚合、关闭后不记录、重开只记新访问；未做独立冻结库验证。 |
| AC-24 | 专项自动化：头像关闭不改变计数，访问行返回通用头像且不暴露 URL；在线栏/弹层、页面点赞、画板在线头像和访问记录统一消费 `showAvatar/avatarMode/avatarText`，强制显示 `👤`。T2 修复后的真实浏览器复验仍待执行。 |
| AC-25 | 专项自动化：读者查看访问/操作记录返回 `MANAGER_REQUIRED`；锁定态为空由前端源码审查。 |
| AC-26 | 专项自动化：协作者、设置、转移、复制、打印、导出、附件下载写记录，字段脱敏、分页和筛选通过；未逐一点击五类 UI 筛选。 |
| AC-27 | 专项自动化：404/403/400/409 关键错误路径和前端错误/锁定态源码；完整浏览器失败重试尚未执行。 |
| AC-28 | 专项自动化：成员移除清 ACL、软删保留、恢复保留、彻底删除级联、移动重算；未做多进程并发和所有失败注入。 |
| AC-29 | 专项自动化：私有/公开空间、停用用户、显式 ACL、`read` 只读 token 和 `sync=true`；真实 Bearer HTTP 集成未执行。 |

## 7. 未覆盖项与风险

1. T2 第二轮独立验证已定位 AC-24 前端头像隐私缺陷并判定 rejected。本轮修复和自动化检查已完成，
   但必须由 T2 绑定新源码指纹复验隐藏用户场景及访问记录头像回归，完成前不能判定 AC-24 已恢复 approved。
2. 迁移中断、并发双启动、旧版本回滚后再次升级未注入验证；当前只覆盖全新 schema、遗留库升级和重复执行。
3. API token 的 scope 由 `AuthInterceptor` 与账号 ACL 分层保证；本轮专项测试直接覆盖拦截器和 ACL，
   未启动隔离 HTTP 服务验证完整 Bearer 链路。
4. 统计测试验证公式和刷新，未在独立浏览器时区/跨日边界观察；今日口径固定为服务端配置时区。
5. 附件/画板/列表测试直接调用控制器或服务，证明服务端门控；真实前端入口、键盘焦点、剪贴板失败和
   移动端布局仍需浏览器验证。
6. 本轮只验证 AC-24 的统一展示函数、组件类型检查和生产构建，没有自行启动浏览器或触碰用户服务；
   修复后的页面点击表现、在线头像栈/弹层和页面点赞列表需由 T2 的 C-46 复验提供最终证据。

