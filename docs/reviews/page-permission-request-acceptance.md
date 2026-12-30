# 目录可见与页面权限申请验收记录

- 日期：2026-12-30
- 验收依据：`docs/PRD/page-permission-request.md`（AC-1～AC-15）
- 验收结论：**AC-1～AC-15 全部通过**
- 独立验证结论：后端 T4 **approved**；前端与真实全链路 T5 **approved**
- 交付状态：**已实现并验收，代码尚未提交，待 Janus 提交合并**；当前**未合并、未推送、未发布**

## 1. 范围与基线

本轮验收覆盖无权限页在侧边栏和空间首页目录中的完整展示，以及无权限页向页面所有者申请 `read/edit/manage` 权限、审批、通知、操作记录、幂等迁移和并发一致性的完整闭环。验收同时核对内容接口、搜索、个人入口、导出、API token 等既有入口没有因目录元数据放行而扩大读取范围。

代码基线为 detached HEAD `e09ca6e`，工作区包含后端接口、服务、迁移、通知与测试，以及前端目录锁、无权限页、申请表单、审批弹层、通知和测试等未提交改动。独立验证均基于冻结源码快照和隔离 QA 栈执行，使用独立端口、数据库与上传目录，未连接用户 5173/8765，也未读写 `zhixu_kb`。

## 2. AC-1～AC-15 逐条验收

| 编号 | 预期结果 | 结论 | 证据方法 | 证据位置 |
| --- | --- | --- | --- | --- |
| **AC-1** | 可见空间返回全部未删除页面，保持真实父子层级、排序及 `effectiveRole/canRead`；目录只含白名单元数据 | **通过** | T4 双实例 HTTP 检查目录状态、顺序、真实 `parentId`、角色公式和字段白名单；T5 浏览器检查侧边栏及空间首页完整树、嵌套无权限子页和锁标识 | T4 报告 AC-1；`http-verification.json` 第 1～5 项；T5 `browser-checks.json` 第 1～5 项 |
| **AC-2** | 公开空间已登录非成员和系统管理员可见目录；私有空间非成员与匿名用户安全拒绝且不泄露标题 | **通过** | T4 HTTP 分别以公开非成员、系统管理员、私有空间外部用户、匿名用户请求目录并比对错误形状；T5 浏览器核对可见性与通用不可用页 | T4 报告 AC-2；`http-verification.json` 第 6～10 项；T5 `browser-checks.json` 第 9～10 项 |
| **AC-3** | 无权限页的内容、评论、历史、附件、协同、导出等不泄露；搜索、最近访问、收藏、快捷方式、manifest 与导出继续过滤 | **通过** | T4 HTTP 对冻结 QA 页逐一请求内容接口和个人/搜索/导出入口，并验证 API token 仍受页面 ACL 限制 | T4 报告 AC-3；`http-verification.json` 第 19～29、75 项；T5 `browser-checks.json` 第 13 项 |
| **AC-4** | 申请上下文只返回白名单元数据与本人申请状态；私有空间非成员、删除页、匿名用户得到安全且可区分的失败态 | **通过** | T4 HTTP 检查 200 上下文字段白名单、无正文/评论/计数、非成员提交禁止、跨空间/删除页/匿名错误；T5 从真实无权限点击验证上下文渲染且正文请求仍被拒绝 | T4 报告 AC-4；`http-verification.json` 第 11～17 项；T5 `browser-checks.json` 第 11～13、44 项 |
| **AC-5** | 合法 `read/edit/manage` 创建 `pending`；空角色、非法角色、201 字符备注等返回 400 且无副作用；空白备注归一化为 `null` | **通过** | T4 HTTP 验证合法创建、输入边界、失败无申请/通知/日志及已存在较低角色可申请更高角色；T5 浏览器验证三角色表单、201 字阻止、原位进入待审批及失败重试保留输入 | T4 报告 AC-5；`http-verification.json` 第 30～32、38、55 项；T5 `browser-checks.json` 第 14～16 项；`browser-form-error.json` 3/3 |
| **AC-6** | 并发提交仅一个成功且只产生一条 `pending`、一份通知和成功日志；刷新/重复点击不能产生第二条待处理申请 | **通过** | T4 在两个后端实例上并发提交并检查数据库、通知、审计与 409；并发审批另验证单一赢家；T5 浏览器验证待审批隐藏提交、刷新保持及数据库唯一记录 | T4 报告 AC-6；`http-verification.json` 第 33～37、39 项；T5 `browser-checks.json` 第 17～19 项 |
| **AC-7** | 拒绝后展示拒绝状态和可选备注，可修改角色/备注重新申请；新版本生效且旧版本审批返回 `409 PERMISSION_REQUEST_STALE` | **通过** | T4 HTTP 验证拒绝、备注、无授权变更、原记录版本递增重提和陈旧版本冲突；T5 通过真实审批弹层拒绝并在通知/申请页重提，核对数据库版本 | T4 报告 AC-7；`http-verification.json` 第 47～51 项；T5 `browser-checks.json` 第 24～28 项 |
| **AC-8** | eligible 审批人可按当前版本调整最终角色并批准；授权固定写当前页且 `include_descendants=0`，不向祖先或子页传播，刷新后可读 | **通过** | T4 HTTP 检查待办列表、最终角色调整、当前页授权行、祖先/子页不变与重新请求后的读取；T5 验证审批弹层、并发冲突刷新、调整角色批准、刷新可读及子页不自动放行 | T4 报告 AC-8；`http-verification.json` 第 41、43～46、52～54 项；T5 `browser-checks.json` 第 23、29～39 项 |
| **AC-9** | 普通审批人不能授予高于自身权限；任何人不能无变化授权；审批资格撤销后不能列表或操作；所有者保持既有管理能力 | **通过** | T4 HTTP 验证普通 `read` 不能列表、`edit` 不能授予 `manage`、所有者不能无变化授权及失败无副作用；T5 验证角色选项禁用、合法调整和资格撤销后入口隐藏 | T4 报告 AC-9；`http-verification.json` 第 40、42、56～57 项；T5 `browser-constraints.json` 4/4 |
| **AC-10** | 成员移除、页面删除、并发处理、成员停用等动作时点返回明确错误，失败事务不留下授权、通知或成功日志 | **通过** | T4 HTTP 注入持久化失败并验证事务回滚，同时覆盖成员移除、并发审批和陈旧请求；T5 核对页面/空间可见性变化后的安全失败态与通知隐藏 | T4 报告 AC-10；`http-verification.json` 第 36～37、67～74 项；T5 `browser-checks.json` 第 50～52 项 |
| **AC-11** | 无权限节点的拖拽、删除、新建及会连带无权限子孙的操作在 UI 禁用并说明原因，直接调用服务端仍拒绝 | **通过** | T4 HTTP 直接调用移动、删除、新建接口并确认编辑权限未放行；T5 在空间首页逐项验证锁定节点及含锁定子孙父节点的禁用态与原因 | T4 报告 AC-11；`http-verification.json` 第 18 项；T5 `browser-checks.json` 第 6～8、42～43 项 |
| **AC-12** | 提交/同意/拒绝生成三类生命周期通知；点击时动态复核权限，失去空间可见性或审批资格后不泄露标题 | **通过** | T4 HTTP 检查三类通知、未读、内容字段最小化、删除/移除后的动态可见性及旧通知兼容；T5 验证通知语义、未读、跳转复核、拒绝/批准访问及隐藏过期条目 | T4 报告 AC-12；`http-verification.json` 第 58～61、66、74 项；T5 `browser-checks.json` 第 20～22、26～27、40～41、45～52 项 |
| **AC-13** | 提交、重新申请、同意、拒绝写入既定 `permission_change` 分类及四个稳定动作名；记录角色/状态变化但不复制备注正文 | **通过** | T4 HTTP 完成提交、拒绝、重提和批准后查询操作记录，核对动作、主体、状态/角色前后值及备注不入库 | T4 报告 AC-13；`http-verification.json` 第 62～65 项 |
| **AC-14** | `schema.sql` 与幂等迁移结构一致；新库、旧库重复启动均可执行且不预填/不改存量权限；有唯一、查询与状态约束 | **通过** | T4 全套 Java 测试的 Migration 37 项验证迁移；r2 报告沿用未变化迁移源码在 r1 完成的新库、旧库、三次启动及零结构差异矩阵；HTTP 核对列、索引、CHECK 和唯一约束 | T4 报告 AC-14；`full-java-tests.log`；`http-verification.json` 第 76～79 项；`/tmp/janus_ui/qa_pageperm/20261230-t4-r1/migration/` |
| **AC-15** | 公开/私有空间、继承 `none` 与子页显式覆盖样本下，除新白名单接口外既有内容、搜索/收藏/导出/SSE、通知和保护角色结果不变 | **通过** | T4 运行完整 Java 回归并复用 79 项 HTTP 旧入口/API token 检查；T5 验证旧通知语义、权限撤销后的安全失败，不把通用 403/404 误导入申请流程 | T4 报告 AC-15；`full-java-tests.log`（P0 280、其余 198）；`http-verification.json` 第 19～29、72～75 项；T5 `browser-checks.json` 第 42～49、51～52 项 |

## 3. 独立验证结论

### T4：后端独立验证 approved

T4 在 D-1 返工后对冻结源码执行复审，结论为 **approved**。D-1 已关闭：`limit` 与 `requestId` 改为字符串接收后显式解析，非数字、空白和整数溢出均返回 `400 VALIDATION_ERROR`，范围校验继续由服务层统一处理；18 项真实 HTTP 契约断言全部通过。复审确认相对 r1 仅权限申请控制器、服务和集成测试发生 D-1 改动，其余后端文件哈希一致；D-1 关闭后重跑完整 Java 与 79 项双实例 HTTP 回归，AC-1～AC-15 结论保持通过。

T4 证据：

- 报告：`/tmp/janus_ui/qa_pageperm/20261230-t4-r2/reports/T4-backend-r2-verification.md`
- 完整 Java 日志：`/tmp/janus_ui/qa_pageperm/20261230-t4-r2/logs/full-java-tests.log`，退出码 `0`
- 双实例 HTTP：`/tmp/janus_ui/qa_pageperm/20261230-t4-r2/reports/http-verification.json`，`79 passed / 0 failed`
- D-1 契约：`/tmp/janus_ui/qa_pageperm/20261230-t4-r2/reports/contract-verification.json`，`18 passed / 0 failed`

### T5：前端与真实全链路独立验证 approved

T5 在隔离 QA 环境使用冻结源码、真实浏览器、真实前后端与独立数据库完成主链路和边界验证，结论为 **approved**。主浏览器流程 `52/52`、角色约束 `4/4`、表单错误处理 `3/3` 全部通过，覆盖目录锁节点、无权限页、申请表单、拒绝重提、审批弹层、通知动态权限、旧入口兼容和错误反馈。

T5 证据：

- 证据索引：`/tmp/janus_ui/qa_pageperm/20261230-t5-r1/reports/T5-evidence-index.md`
- 主链路：`/tmp/janus_ui/qa_pageperm/20261230-t5-r1/reports/browser-checks.json`，`52/52`
- 角色约束：`/tmp/janus_ui/qa_pageperm/20261230-t5-r1/reports/browser-constraints.json`，`4/4`
- 表单错误：`/tmp/janus_ui/qa_pageperm/20261230-t5-r1/reports/browser-form-error.json`，`3/3`

## 4. 测试、构建与静态检查结果

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `sh src/test/run-java-tests.sh` | 退出码 `0`；Migration `37`、P0 `280`、Permission Request `147`、LiveErrorNegotiation `33`、其余 `198` | `/tmp/janus_ui/qa_pageperm/20261230-t4-r2/logs/full-java-tests.log` |
| T4 双实例 HTTP 全流程 | `79/79` 通过 | `/tmp/janus_ui/qa_pageperm/20261230-t4-r2/reports/http-verification.json` |
| T4 D-1 HTTP 契约 | `18/18` 通过 | `/tmp/janus_ui/qa_pageperm/20261230-t4-r2/reports/contract-verification.json` |
| `npm run typecheck` | 退出码 `0` | `/tmp/janus_ui/qa_pageperm/20261230-t5-r1/logs/frontend-typecheck-final.log` |
| `npm run build` | 退出码 `0`，产出前端构建包 | `/tmp/janus_ui/qa_pageperm/20261230-t5-r1/logs/frontend-build-final.log` |
| `npm run test:board` | 退出码 `0`，`39` 个测试文件通过 | `/tmp/janus_ui/qa_pageperm/20261230-t5-r1/logs/frontend-test-board.log` |
| `npm run test:permission` | 退出码 `0`，`3` 个测试文件通过 | `/tmp/janus_ui/qa_pageperm/20261230-t5-r1/logs/frontend-test-permission.log` |
| T5 浏览器主链路 / 约束 / 表单错误 | `52/52`、`4/4`、`3/3` 通过 | 上述 T5 JSON 证据 |

## 5. 残余风险

- `LiveErrorNegotiationHttpTest` 在关闭 Tomcat 时仍会输出既有异步请求超时日志（`AsyncRequestTimeoutException` / graceful shutdown 超时）；测试脚本退出码为 `0`，该日志不是本轮引入，也不构成本轮功能失败。
- Vite 构建仍报告既有大 chunk 警告；构建退出码为 `0`，本轮未新增依赖或改变既有分包策略，该警告作为非阻断观察保留。
- 全部独立验证都在冻结快照与隔离 QA 环境中完成，未连接用户实例。合并后部署前仍需按仓库既定流程重新构建并重启后端，再在目标环境执行发布验收。

## 6. 交付状态

本轮功能**已实现并通过 T4/T5 独立验证**，但工作区代码、测试和迁移均**未提交**。本次 T6 只新增验收记录并更新 PRD 状态及知识库记录，不修改实现代码，不执行 commit、push 或部署。

当前边界明确为：**代码已实现并验收，待 Janus 统一提交合并；未合并、未推送、未发布**。
