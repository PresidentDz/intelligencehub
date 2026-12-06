# 画板 · 验收记录（迭代 1）· 后端

> 验证对象：分支 `feature/board` 提交 `e812a89`「feat: 画板数据层与接口」（T8 执行者：li-yanhong）
> 验证依据：`docs/PRD/board.md` §0 术语表 / §6.1 MySQL 表结构 / §6.2 API 清单；§4.1 F-5·F-18·F-19；§5.1 AC-10·AC-24·AC-25
> 验证人：T11 独立验证（非 T8 执行者）；验证日期：2026-12-07
> **总体判定：rejected（有 1 个阻断项：页面彻底删除在画板含分组时必然 409）**
> 知识库发布：知序空间 4「画板 · 验收记录（迭代 1）· 后端」（page id 513，publicId `snDQDRV4fWAa6xBChEIPUI`），与本文件内容一致

---

## 1. 结论

画板迭代 1 的**数据层与接口契约整体达成 PRD §6.1 / §6.2 的要求**：三张表结构与 PRD 逐字段一致、既有部署上可幂等补建、§6.2 的 7 个画板接口路径 / 方法 / 请求字段 / 响应字段 / 权限全部对上、op 服务端定序且先落库再返回、容量上限在服务层生效、正文占位标签未被清洗、页面软删除 / 恢复与画板 `deleted_at` 联动。

但存在 **1 个阻断问题**，必须由原执行者修复后才能交付：

> **B-1（阻断）**：页面「彻底删除」（`DELETE /api/pages/{id}/purge`）在画板内含**分组对象（parent_id → 子节点）**时**必然返回 409**，页面永远无法从回收站清除。这是画板功能引入的**既有功能回归**（画板上线前 purge 必然成功），且违反 PRD §6.1 设计说明第 2 条（"删除分组时由服务层显式递归删除子节点"）。

另有 2 个中等问题（页面恢复规则在同一秒内失效、1500 字符上限只作用于 `type="text"`）与 4 个低等/不在 PRD 范围内的问题，详见 §8。

本次验证**没有修改任何实现代码**（`src/` 与 `web/` 相对 HEAD 零改动，见 §9），没有 commit、没有切分支、没有 push，没有触碰知识库 page 12 / page 13。

---

## 2. 验证环境与方法

| 项 | 值 |
| --- | --- |
| 工作目录 | `/Users/zhangwenzheng/.janus/work/runs/rmxc1jtfj`（分支 `feature/board`，HEAD = `d8ad737`，后端提交 = `e812a89`） |
| 后端 | `http://localhost:8766`（负责人常驻会话拉起，`mvn -o spring-boot:run`；**本次验证全程未重启、未 kill**） |
| 隔离实例 | `http://localhost:8767`（本次验证自建，指向独立库 `zhixu_mig`，仅用于迁移幂等性与重启行为取证；验证后已 DROP） |
| 数据库 | MySQL `127.0.0.1:3307/zhixu_kb`（root/root） |
| 账号 | `admin/admin123`（系统管理员）、`editor/editor123`（空间 2 editor）、`reader/reader123`（空间 2「产品与设计」只读成员） |
| 构建 | `mvn -o compile` → `BUILD SUCCESS`（`Nothing to compile - all classes are up to date`） |

**方法论**：不以读代码推断结论。所有判定均以「接口响应 + 数据库状态 + 重启日志」实测取证；测试脚本置于 `/tmp/boardrev/`，共 11 套，可独立重跑：

| 脚本 | 覆盖 | 断言数 |
| --- | --- | --- |
| `t1_contract.py` | §6.2 七个接口的路径 / 方法 / 请求 / 响应字段 | PASS=26 / FAIL=0 |
| `t2_verify.py` | 先落库再返回（op 效果落库核对） | PASS=6 / FAIL=0 |
| `t3_perm.py` | 权限矩阵（读 200 / 写 403 / 403 体不含画板内容 / 越权空间） | PASS=17 / FAIL=0 |
| `t4_capacity.py` | 容量上限（6000 图形 / 600 文本框 / 1500 字符 / 整批回滚） | PASS=17 / FAIL=0 |
| `t5_ops_sem.py` + `t5b.py` + `t5c.py` | op 类型表语义（insert/remove/transform/updateText/updateStyle/reorder/group/ungroup）+ 异常路径 | PASS=38 / FAIL=0 |
| `t6_sanitizer.py` | 正文占位标签清洗白名单 | PASS=5 / FAIL=0 |
| `t7_trash.py` + `t7b_trash.py` | 页面软删除 / 恢复与画板 `deleted_at` 联动 | PASS=8 / FAIL=1※ |
| `t8_regress.py` + `t8b_comments.py` | 既有功能回归抽查（评论 / 收藏 / 版本 / 回收站 / 页面存取） | PASS=24 / FAIL=0※ |
| `t9_since.py` | `since` 边界值与不存在资源的错误码 | PASS=12 / FAIL=0 |
| `t10_reset.py` | `reset:true` 触发路径 | PASS=6 / FAIL=0 |
| `t11_purge.py` | **回收站彻底删除回归（发现阻断项）** | FAIL=1※ |

※ 标注 FAIL 的两处均为**真实缺陷**（见 §7.1 / §7.2），另有两处脚本期望值写错（评论 id 取值路径、页面详情字段嵌套），已在 §5.6 / §5.7 中按真实响应重测通过。

**测试数据清理**：本次共新建 5 个测试页（id 481 / 484 / 492 / 493 / 503）与 20+ 张画板，全部已 `DELETE` + `purge`；最终校验 `【临时】%` 页残留 = 0、孤儿 `board_nodes` = 0、含 `parent_id` 的节点 = 0。并行任务（T10）自己的测试页与画板（`画板测试页 T9`、`AC-A~D` 等）**未被触碰**。

---

## 3. PRD §6.1 表结构逐条核对

判定口径：**达成** = 与 PRD 逐字段一致且实测存在；**未达成** = 不一致；**无法判定** = 证据不足。

### 3.1 三张表字段一致性

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **T-1 `boards` 表结构** | 达成 | `SHOW CREATE TABLE boards`（zhixu_kb）逐字段比对 PRD §6.1：`id INT AUTO_INCREMENT PK` / `page_id INT NOT NULL` / `title VARCHAR(120) NOT NULL DEFAULT ''` / `theme VARCHAR(16) NOT NULL DEFAULT 'default'` / `op_seq BIGINT NOT NULL DEFAULT 0` / `created_by` / `updated_by` / `created_at` / `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP / `deleted_at DATETIME NULL` / `KEY boards_page(page_id,deleted_at)` / 三个 FK（`boards_page` ON DELETE CASCADE、`boards_creator`、`boards_updater`）—— **全部一致，无缺列、无多列、无类型差异**。 |
| **T-2 `board_nodes` 表结构** | 达成 | `SHOW CREATE TABLE board_nodes`：`id` / `board_id` / `parent_id INT NULL` / `type VARCHAR(16)` / `subtype VARCHAR(32) DEFAULT ''` / `x,y,width,height,rotation` 全 `DOUBLE NOT NULL DEFAULT 0` / `z_index INT NOT NULL DEFAULT 0` / `text MEDIUMTEXT NOT NULL` / `style JSON NOT NULL` / `data JSON NOT NULL` / `updated_at DATETIME` / `KEY board_nodes_board(board_id,z_index)` / `KEY board_nodes_parent(parent_id)` / FK `board_nodes_board` ON DELETE CASCADE、`board_nodes_parent`（无 ON DELETE，见 §7.1）—— 与 PRD §6.1 **逐字段一致**。 |
| **T-3 `board_snapshots` 表结构** | 达成 | `SHOW CREATE TABLE board_snapshots`：`id` / `board_id` / `page_version_id INT NULL` / `data MEDIUMTEXT NOT NULL` / `created_by` / `created_at` / `KEY board_snapshots_board(board_id,id)` / FK `board_snapshots_board` ON DELETE CASCADE、`board_snapshots_version` ON DELETE SET NULL、`board_snapshots_creator` —— **逐字段一致**。 |
| **T-4 `schema.sql` 写入三张表** | 达成 | `src/main/resources/schema.sql` 第 252–306 行含三段 `CREATE TABLE IF NOT EXISTS`（与 PRD §6.1 代码块逐字一致，含注释）。`git show e812a89 -- src/main/resources/schema.sql` 确认由该提交引入。 |
| **T-5 三张表在既有部署上实际存在** | 达成 | `SHOW TABLES LIKE 'board%'` → `board_nodes` / `board_snapshots` / `boards` 三张都在；`information_schema` 校验列名、类型、索引、外键与 §3.1~§3.3 全部吻合。 |

### 3.2 独立迁移机制与幂等性

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **T-6 存在独立的迁移类** | 达成 | `src/main/java/com/zhixu/kb/board/BoardSchemaMigration.java` 实现 `ApplicationRunner`，用 `information_schema.TABLES` 判断缺表，只对缺失的表执行 `CREATE TABLE IF NOT EXISTS`（三段 DDL 与 PRD §6.1 逐字一致）。与既有 `TrashSchemaMigration` / `PageCollabSchemaMigration` 同一套路。 |
| **T-7 在「既有部署」上能补建** | 达成 | 构造隔离库 `zhixu_mig`：先用 `schema.sql` 建出全部 19 张既有表，再 `DROP TABLE board_nodes, board_snapshots, boards` 模拟"画板功能之前的部署"；随后以 `--spring.sql.init.mode=never` 启动实例（**关闭 schema.sql，确保只有迁移类能建表**）→ 三张表被建出，`SHOW CREATE TABLE` 结构与 §3.1~§3.3 完全一致，库表总数 19 → 22。 |
| **T-8 重复启动后端不报错** | 达成 | 在同一隔离库上连续 2 次额外启动：第 1 次 `--spring.sql.init.mode=never`（三表已存在，迁移类判空跳过）、第 2 次 `--spring.sql.init.mode=always`（schema.sql 的 `IF NOT EXISTS` 也不会重建）—— 两次启动日志 `grep -cE 'ERROR|Exception|Caused by'` **均为 0**，均输出 `Started KnowledgeBaseApplication`，库表总数稳定在 22。 |

> 说明：`application.properties` 中 `spring.sql.init.mode=always`，`schema.sql` 每次启动都会执行。因此在**全新库**上建表靠的是 `schema.sql` 本身；在**既有库**上补建靠的是 `BoardSchemaMigration`。两条路径都幂等，重复启动不报错。

---

## 4. PRD §6.2 API 清单逐条核对（7 个迭代 1 接口）

### 4.1 接口路径 / 方法 / 请求字段 / 响应字段

| 编号 | 接口 | 判定 | 核对方式与证据 |
| --- | --- | --- | --- |
| **A-1** | `POST /api/pages/{pageId}/boards`（editor） | 达成 | 路由 `BoardController.java:40`。请求 `{title}` 可选（省略 body 也 201，`title` 取 `""`）。响应体实测 `{"id":98,"pageId":481,"title":"架构图 A","theme":"default","opSeq":0,"nodes":[]}` —— **与 PRD 的 `id, pageId, title, theme, opSeq, nodes[]` 逐字段一致**（PRD 未要求 `updatedAt`，实现也未多给）。 |
| **A-2** | `GET /api/pages/{pageId}/boards`（reader） | 达成 | 路由 `BoardController.java:49`。响应 `{"boards":[{"id":98,"title":"…","theme":"default","updatedAt":"2026-12-06T19:20:52","nodeCount":0}]}` —— **字段与 PRD 的 `{id, title, theme, nodeCount, updatedAt}` 完全一致**；`nodeCount` 为该画板 `board_nodes` 行数（实测有 2 节点的板返回 `nodeCount: 2`）。不返回 `nodes[]`，符合"列表不带画布内容"。 |
| **A-3** | `GET /api/boards/{boardId}`（reader） | 达成 | 路由 `BoardController.java:55`。响应 `{"id","pageId","title","theme","opSeq","updatedAt","nodes"}` —— **与 PRD 逐字段一致**。`nodes[]` 元素实测 `{"id":6683,"parentId":null,"type":"text","subtype":"","x":10.0,"y":10.0,"width":100.0,"height":30.0,"rotation":0.0,"zIndex":4,"text":"独立文本框","style":{},"data":{}}` —— **与 PRD 的 Node 结构 14 个字段完全一致**（`parentId` 为 null、`style`/`data` 为对象而非字符串）。 |
| **A-4** | `PUT /api/boards/{boardId}`（editor） | 达成 | 路由 `BoardController.java:61`。请求 `title?` / `theme?` 均可选，缺省时保留原值（`BoardService.update` 先取 `BoardRef` 的现值再覆盖）。响应 `{"id":98,"title":"架构图 A-改名","theme":"dark","updatedAt":"…"}` —— **与 PRD 的 `id, title, theme, updatedAt` 一致**。`theme` 长度超 16 → 400。 |
| **A-5** | `DELETE /api/boards/{boardId}`（editor） | 达成 | 路由 `BoardController.java:67`。响应 `{"deleted":true}` —— **与 PRD 一致**。删除后再 GET 该画板 → 404 `{"error":"画板不存在"}`。 |
| **A-6** | `POST /api/boards/{boardId}/ops`（editor） | 达成 | 路由 `BoardController.java:77`。请求 `baseSeq, clientId, ops[]`。响应实测 `{"seq":2,"ops":[...],"clientIds":["c1","c1"]}` —— **与 PRD 的 `seq, ops[], clientIds[]` 一致**（详见 §5）。 |
| **A-7** | `GET /api/boards/{boardId}/ops?since={seq}`（reader） | 达成 | 路由 `BoardController.java:87`。响应实测 `{"seq":6,"ops":[...],"clientIds":[...],"reset":false}` —— **与 PRD 的 `seq, ops[], clientIds[], reset` 一致**（详见 §5）。 |

> 迭代 3 范围的 3 个快照接口（`GET /boards/{id}/snapshots`、`GET /boards/{id}/snapshots/{snapshotId}`、`POST /boards/{id}/snapshots/{snapshotId}/restore`）实测均返回 404 `{"error":"接口不存在"}` —— 属于 §7 排期内的迭代 3 交付物，**本轮不实现是正确的**，但需在迭代 3 开工前补齐（`board_snapshots` 表已就绪）。

### 4.2 错误约定

| 编号 | 约定 | 判定 | 核对方式与证据 |
| --- | --- | --- | --- |
| **E-1** | 403 无权限 | 达成 | 见 §6 权限矩阵：4 个写接口对 reader 一律 403。 |
| **E-2** | 404 画板不存在 | 达成 | `GET /api/boards/999999` → 404 `{"error":"画板不存在"}`；`POST /api/boards/999999/ops` → 404 同上；已删画板 → 404 同上；不存在的页 → 404 `{"error":"页面不存在"}`。 |
| **E-3** | **409 `baseSeq` 落后，响应体带 `reset: true` 与当前 `seq`** | 达成 | `POST /api/boards/{id}/ops` 传 `baseSeq:0`（服务端当前 `op_seq=6`）→ **HTTP 409**，响应体 `{"error":"画板操作序列已更新，请重新同步","reset":true,"seq":6}` —— `reset` 为 JSON 布尔 `true`、`seq` 为服务端当前序号，**两个字段都在**。`baseSeq` 超前（99999）同样 409 + `reset:true` + `seq:6`。`baseSeq` 缺省（视为 0）时也走同一分支。 |
| **E-4** | 其余错误走 `ApiException` | 达成 | 非法 op 类型 → 400 `不支持的画板操作：…`；缺 `nodeId` → 400；`insert` 缺 `node` → 400；非法 `node.type` → 400；`parentId` 不存在 → 400 `父对象不存在`；空 `ops` → 400；>500 个 op → 400 `一次最多提交 500 个画板操作`；`since` 非数字 → 400。均走既有 `GlobalExceptionHandler`，错误体统一为 `{"error": "…"}`。 |

---

## 5. op 协议与服务端定序（PRD §6.2 op 结构 + op 类型表）

### 5.1 服务端定序、先落库再返回

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **S-1 seq 由服务端分配、逐 op 递增** | 达成 | 同一批提交 2 个 op（`baseSeq=0`）→ 响应 `seq: 2`，两个 op 依次占用 seq 1、2；再提交 4 个 op（`baseSeq=2`）→ 响应 `seq: 6`。**第 i 个 op 的 seq = baseSeq + i，响应 `seq` 为最后一个** —— 与 T8 交接说明一致。 |
| **S-2 先落库再返回** | 达成 | `POST` 返回 200 后立刻 `GET /api/boards/{id}`，读到 `opSeq: 6`（与服务端落库后的序号一致），且节点字段已是 op 后的新值：`x:150 y:90 width:210 height:130 rotation:15 text:"订单服务(改)" style.fill:"#ffdddd" zIndex:99`。`BoardCollabService.apply` 用 `TransactionTemplate` 提交后才组装响应。 |
| **S-3 `GET ?since=` 能返回该 seq 之后的 op** | 达成 | `GET /api/boards/{id}/ops?since=2` → `{"seq":6,"ops":[transform op-3, updateText op-4, updateStyle op-5, reorder op-6],"clientIds":["c1","c1","c1","c1"],"reset":false}` —— **只含 seq>2 的 4 个 op**；`since=6`（当前序号）→ `ops:[]`、`reset:false`。 |
| **S-4 `clientIds[]` 与 `ops[]` 一一对应** | 达成 | 4 个 op 的响应 `clientIds` 长度 = 4，元素均为提交时的 `clientId`。 |
| **S-5 op 回包结构** | 达成 | 每个 op 回包含 `opId` / `type` / `nodeId` / `payload`，与 PRD 的 Op 结构一致。`insert` 的 `payload.node` 是**完整节点**并带服务端分配的 `id`；客户端自带 id 时另回 `payload.clientNodeId` 保留原值（实测客户端 id 999001 → 服务端 id 13297 + `clientNodeId:999001`），方便前端做临时 id 映射。 |

### 5.2 op 类型表逐条核对

| op type | PRD 规定的 payload 与语义 | 判定 | 核对方式与证据 |
| --- | --- | --- | --- |
| `insert` | `node`（完整 Node）, `index?`；新增对象 | 达成 | 实测 `payload.node` 回包含 `type/subtype/x/y/width/height/rotation/zIndex/text/style/data` 全部字段 + 服务端 `id`；`payload.index` 存在时透传（并可作为 `zIndex` 缺省值）。`node.parentId` 可指定。 |
| `remove` | `nodeIds[]`；删除对象**（含其子对象，由服务端展开）** | 达成 | 建 `group(13292)` → 子 `13293`、子 `13294` → 孙 `13295`（父为 `13290`）。提交 `remove {nodeIds:[13292]}` 后，DB 剩余 `13289,13290,13291,13295` —— **子与孙都被服务端展开删除**（`BoardService.remove` 用 `WITH RECURSIVE`）。 |
| `transform` | `x, y, width, height, rotation`；**必须独立成 op，不能与文字合并** | 达成 | 提交 `transform` 且 payload 里**夹带** `text:"不该被写入"` 与 `style:{fill:"#999"}` → 返回 200，节点读回 `text` 仍为 `"原文"`、`style` 仍为 `{"fill":"#111"}`，只有 5 个几何列被改写。**服务端严格只写几何列，与文字/样式彻底分离**。 |
| `updateText` | `text`；文字内容 | 达成 | `updateText` 后节点 `text` 变为 `"订单服务(改)"`，`style` 与几何列不变。 |
| `updateStyle` | `style`（**只含变化的键**）；按键合并 | 达成 | 原 `style` 有 `fill/stroke/strokeWidth/opacity/fontSize/textAlign/bold` 7 键；提交 `{"style":{"fill":"#ffdddd"}}` 后读回 8 键且**其余 6 键原值不变** —— **按键合并成立**。 |
| `reorder` | `zIndex`；层级 | 达成 | `reorder {zIndex:99}` 后节点 `zIndex` 为 99，且 `GET /api/boards/{id}` 的 `nodes[]` 按 `z_index, id` 排序（层级变化在列表顺序上可见）。 |
| `group` / `ungroup` | `parentId`, `memberIds[]`；分组 / 解组 | 达成 | `group {parentId:13289, memberIds:[13290,13291]}` → DB `parent_id` 由 NULL 变为 13289；`ungroup {memberIds:[…]}` → 回到 NULL。 |

### 5.3 op 异常路径

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **X-1 非法 op 不推进 seq** | 达成 | 未知 op 类型 / 缺 `nodeId` / `insert` 缺 `node` / 非法 `node.type` / `parentId` 不存在 → 全部 400，且 `opSeq` 保持不变（实测 0 → 0）。事务整体回滚。 |
| **X-2 整批原子性** | 达成 | 一批 2 个 op（第一个正常、第二个文本 1501 字超限）→ 整批 400 `单个文本框最多 1500 个字符`，提交后节点数与 `opSeq` 均未变化 —— **无半批落库**。 |

---

## 6. 权限矩阵（PRD §6.2「所有接口都先做 `PageService.require(pageId, user, role)` 权限校验（读 = reader，写 = editor）」；F-18 / AC-24）

被测画板：title `架构图 A-改名`、含 2 个节点、节点文字 `独立文本框` / `订单服务(改)`。

| 接口 | reader（空间 2 只读） | editor（空间 2 可编辑） | 判定 |
| --- | --- | --- | --- |
| `GET /api/pages/{pageId}/boards` | **200** + 画板列表 | 200 | 达成 |
| `GET /api/boards/{boardId}` | **200** + 完整 `nodes[]` | 200 | 达成 |
| `GET /api/boards/{boardId}/ops?since=0` | **200** + op 列表 | 200 | 达成 |
| `POST /api/pages/{pageId}/boards` | **403** | 201 | 达成 |
| `PUT /api/boards/{boardId}` | **403** | 200 | 达成 |
| `DELETE /api/boards/{boardId}` | **403** | 200 | 达成 |
| `POST /api/boards/{boardId}/ops` | **403** | 200 | 达成 |

**403 响应体不含任何画板内容**（逐项断言）：4 次 403 的响应体均为 `{"error":"你在该空间只有阅读权限"}`，**不含** 画板 title、`nodes`、`nodeCount`、`opSeq`、`style`、`subtype`、`zIndex`、任一节点文字 —— 逐个字符串子串比对全部未命中。

**跨空间越权**：reader 访问无权的空间 4 → `GET /api/pages/12/boards` 与 `POST /api/pages/12/boards` 均 403 `你不是该知识空间的成员`，与 §6.2 的"页面级权限校验"一致。

**权限校验顺序**：`BoardService.require()` 先查 `boards` 行拿到 `page_id` → 立刻 `pages.require(pageId, user, minimum)` → 通过后才检查画板自身的 `deleted_at`。因此**未通过权限校验的请求在任何情况下都拿不到画板内容**。

---

## 7. 容量上限、正文占位标签、回收站联动

### 7.1 容量上限（PRD §4.1 F-19 / Q5；AC-25）

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **C-1 单板 6000 个基础图形** | 达成 | 预置 5999 个 `type='shape'` 后经 API 插第 6000 个 → **200**；插第 6001 个 → **400** `{"error":"单张画板最多支持 6000 个图形，已达上限"}`；DB 复核 `COUNT(*) WHERE type='shape'` 仍为 **6000**。 |
| **C-2 单板 600 个文本框** | 达成 | 预置 599 个 `type='text'` 后经 API 插第 600 个 → **200**；插第 601 个 → **400** `{"error":"单张画板最多支持 600 个文本框，已达上限"}`；DB 复核计数仍为 **600**。 |
| **C-3 单个文本框 1500 字符（`type='text'`）** | 达成 | `insert` 1500 字 → 200；`insert` 1501 字 → **400** `{"error":"单个文本框最多 1500 个字符"}`；对已有 text 节点 `updateText` 1501 字 → **400** 同上，DB 中该行 `CHAR_LENGTH(text)` 仍为 **1500**。 |
| **C-4 图形内嵌文字不受 1500 限制** | **未达成（后端兜底缺口）** | 实测：`insert` 一个 `type='shape'` 且 `text` 为 **1501 字** → **200**，DB `CHAR_LENGTH(text)=1501`；对同一 shape `updateText` **5000 字** → **200**，DB `CHAR_LENGTH(text)=5000`。源码印证：`BoardService.java:196` 与 `:230` 的长度校验前置条件均为 `"text".equals(type)`。`type='sticky'`（便签）同样无上限。<br>**性质判断**：PRD AC-10 的验收标准是前端可观察的（"字符数不再增加，且界面出现「1500」字样的上限提示"），前端（T9）已按客户端截断兜住；PRD F-5 的"单个文本框上限 1,500 字符"是否包含"图形内嵌文字"口径本身未写死。因此**这是后端兜底缺失（风险），不是 AC-10 的实现错误**，但服务端缺少最后一道防线，详见 §8.3。 |
| **C-5 `sticky` / `connector` / `group` 不计入任何上限** | 未达成（PRD 口径问题，非实现错误） | `assertCapacity` 只对 `shape`（6000）与 `text`（600）计数，其余类型直接 `return` 不检查。PRD F-19 只点名"基础图形"与"文本框"，故**实现符合 F-19 字面**；但 PRD SC-9 写的是"单张画板的**节点数**恒 ≤ 6,000"，按现实现总节点数可达 6000+600+任意 sticky/connector/group，**SC-9 未被满足**。此为 PRD 自身口径冲突（T8 已上报），需产品裁定，详见 §8.4。 |

### 7.2 正文占位标签（PRD §0 术语表 / §2.3 / §6.9）

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **H-1 `<div data-type="board" data-board-id="…">` 保存后读回仍在** | 达成 | 在正文写入 `<p>正文段落</p><div data-type="board" data-board-id="111"></div><p>第二段</p>`，`PUT /api/pages/481`（`echoContent:false`）→ 200，`revision` 1→2；`GET` 读回 content = `<p>正文段落</p><div data-type="board" data-board-id="111"></div><p>第二段</p>` —— **两个属性与相邻正文都完整保留**；DB `pages.content` 原始行同样完整。 |
| **H-2 对照组证明白名单是精确放行的** | 达成 | 写入 `<div data-type="board" data-board-id="111" data-evil="x"></div>` → 读回 `<div data-type="board" data-board-id="111"></div>`：**未在白名单的 `data-evil` 被洗掉、`data-board-id` 被保留**，证明 `HtmlSanitizer` 的 `div` 白名单确实新增了 `data-board-id`（`HtmlSanitizer.java` 的 `.addAttributes("div","data-type","data-board-id")`）。 |

### 7.3 页面软删除 / 恢复与画板 `deleted_at` 联动（PRD §2.3 约束 3、§6.5「回收站」行）

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **R-1 页面软删除 → 画板 `deleted_at` 同步置位** | 达成 | 建页 484 + 两张画板 → `DELETE /api/pages/484` → 200；`SELECT deleted_at FROM boards` 显示两张画板的 `deleted_at` 均被写入，**且与 `pages.deleted_at` 完全相等**（SQL 比对 `= 1`）。页面被删后 `GET /api/boards/{id}` → 404 `页面不存在`（页面级 404 先于画板级，不泄露内容）。 |
| **R-2 页面恢复 → 画板 `deleted_at` 同步清除** | 达成 | `POST /api/pages/484/restore` → 200；随页回收的画板 `deleted_at` → NULL，`GET` → 200 可读。 |
| **R-3 彻底删除页面 → 画板与节点级联清除** | 达成 | `DELETE /api/pages/{id}/purge` 后 `boards` 行数 = 0、`board_nodes` 行数 = 0（`boards.page_id` ON DELETE CASCADE → `board_nodes.board_id` ON DELETE CASCADE）。 |
| **R-4 「只恢复与页面同时被回收的画板」规则** | **未达成（同秒内失效）** | 实现按 `deleted_at` 时间戳精确匹配（`PageService.java:371`）。实测两种场景：<br>**场景 A（单独删板与删页间隔 2 秒）**：单独删的画板 `deleted_at=19:22:21`，删页 `deleted_at=19:22:23` → 恢复后单独删的画板 `deleted_at` 仍为 `19:22:21`，`GET` → **404（规则成立）**。<br>**场景 B（两次删除落在同一秒）**：两者 `deleted_at` 均为 `19:22:24` → 恢复后单独删的画板 `deleted_at` → **NULL**，`GET` → **200，被错误复活**。<br>即：**秒级时间戳无法区分"单独删除"与"随页回收"**。T8 交接说明中"单独删除的画板不会被页面恢复复活"这一承诺**只在两次删除不在同一秒时成立**。详见 §8.2。 |

---

## 8. 问题清单

### 8.1 【阻断】B-1 页面彻底删除在画板含分组时必然 409 —— 既有功能回归

| 项 | 内容 |
| --- | --- |
| 复现 | ① 建页 → 建画板 → 提交一个 `group` 节点 + 一个 `parent_id` 指向它的子节点；② `DELETE /api/pages/{id}` → **200**；③ `DELETE /api/pages/{id}/purge` → **409 `{"error":"名称已存在或数据关联无效"}`**；④ `pages` / `boards` / `board_nodes` 三张表**残留 1 / 1 / 2 行** —— 页面永远清不掉，只能留在回收站。 |
| 对照组 | 同样建页建板、但画板内**无**父子关系 → 软删除 200 → **彻底删除 200**。确认触发条件就是"画板内存在 `parent_id` → 子节点"。 |
| 根因 | `board_nodes.parent_id INT NULL` 的外键 `board_nodes_parent FOREIGN KEY (parent_id) REFERENCES board_nodes(id)` **没有 ON DELETE 子句 → 默认 RESTRICT**。`PageService.purge()`（`PageService.java:377`）直接 `DELETE FROM pages`，依赖 FK 级联 `pages → boards → board_nodes`；级联删除 board_nodes 时要先删父行，父行被子行引用 → 违反 RESTRICT → `DataIntegrityViolationException` → `GlobalExceptionHandler` 转成 **409**。 |
| 违反的约定 | PRD §6.1 设计说明第 2 条明确写"**`parent_id` 不设 `ON DELETE CASCADE`**……**删除分组时由服务层显式递归删除子节点**"。实现只在 `BoardService.remove()`（op 路径）做了递归删除（实测正确），**`PageService.purge()` 这条硬删路径没有做**，与 PRD 的设计意图相反。 |
| 影响 | ① **既有功能回归**：画板上线前 `DELETE /api/pages/{id}/purge` 必然成功，现在含分组的页面必然 409。② 用户可见的死路：页面进回收站后无法彻底删除。③ 迭代 2 的分组 UI（F-10）上线后，**任何用过分组的页面都无法彻底删除**，命中率会显著上升。 |
| 建议方向（不代做） | 在 `PageService.purge()` 里，删除页面之前先按 `board_nodes` 的 `parent_id` **自底向上**显式删除子节点（与 `BoardService.remove()` 的递归 CTE 同构），不要靠 FK 级联删带父子关系的行；或给 `board_nodes_parent` 加 `ON DELETE CASCADE`（但这与 PRD §6.1 第 2 条冲突，需先改 PRD）。**推荐前者**，因为 PRD 已经把"服务层显式递归删除"写成了设计约定。 |
| 判定依据 | 与 `docs/PRD/board.md` §6.1 第 2 条、§2.3 约束 3、§6.5「回收站」行直接冲突，且破坏了 PRD 之外既有功能的可用性。**需原执行者修复后重新验证。** |

### 8.2 【中】M-1 页面恢复规则在同一秒内失效，单独删除的画板被错误复活

| 项 | 内容 |
| --- | --- |
| 复现 | 单独 `DELETE /api/boards/{id}` 与 `DELETE /api/pages/{pageId}` **落在同一秒** → `POST /api/pages/{pageId}/restore` 后，该画板 `deleted_at` 被清空、`GET` → 200（复活）。间隔 2 秒则不复活（见 §7.3 R-4 的两组证据）。 |
| 根因 | `PageService.java:371` 用 `boards.deleted_at = pages.deleted_at`（秒级 `DATETIME`）做等值匹配。秒级精度下"单独删除"与"随页回收"的时间戳可能完全相同，无法区分。 |
| 与 PRD 的关系 | PRD §2.3 约束 3 与 §6.5 只要求"软删除联动 / 恢复联动"，**这一层已达成**；"只恢复与页面同时被回收的画板"是 T8 自己追加的更细规则，但它在交接说明里被表述为已成立的保证，故按**实现与其自述不符**记为缺陷，不按 PRD 条款违反记。 |
| 建议方向 | 用**显式标记列**替代时间戳等值匹配（例如 `boards.page_deleted_at` 或 `boards.deleted_with_page TINYINT`），页面软删除时对"当时未删的画板"打标、恢复时只清带标的行。 |

### 8.3 【中】M-2 1500 字符上限只作用于 `type='text'`，图形内嵌文字与便签文字无后端兜底

| 项 | 内容 |
| --- | --- |
| 事实 | 见 §7.1 C-4：shape 内嵌 1501 字 / 5000 字均入库成功。源码 `BoardService.java:196`、`:230` 的校验条件是 `"text".equals(type)`。 |
| 性质 | AC-10 是前端可观察标准（界面提示 + 字符计数），前端已兜住；PRD F-5 的"单个文本框"是否含图形内嵌文字未写死。**因此按"后端兜底缺失的风险"记，而不是 AC-10 未达成。** 但服务端缺最后一道防线：任何非前端客户端（脚本、未来的开放 API、导入功能）都能写进超大文本。 |
| 建议方向 | 若产品口径认定"图形内嵌文字 / 便签文字"同样受 1500 限制，则把校验条件从 `type == 'text'` 改为"所有可编辑文本的节点类型"（`text` / `shape` / `sticky`），并同步更新 PRD F-5 的口径；若认定不限，则在 PRD 里写明"独立文本框"专指 `type='text'`。 |

### 8.4 【低 / 需产品裁定】L-1 SC-9 与 F-19 口径冲突

PRD SC-9 写"单张画板的**节点数**恒 ≤ 6,000"，F-19 / Q5 写"最多 **6,000 个基础图形**或 **600 个文本框**"（合计约 6,600）。实现按 F-19 分类计数（T8 已上报，未擅自收紧）。**需产品给一句话口径**：按分类上限（现状）还是按总节点数上限。定案前建议在 §6.1 与 SC-9 两处统一措辞。

### 8.5 【低 / 不在 PRD 范围内】L-2 op 指向不存在的 nodeId 时静默成功

`transform` / `updateText` / `updateStyle` / `reorder` 传 `nodeId: 999999` → **HTTP 200**、**opSeq 照常 +1**、DB 无变化（`BoardService` 的 `transform`/`updateText`/`updateStyle`/`reorder` 返回 false，但 `BoardCollabService.applyOp` 忽略了返回值）。PRD §6.2 的错误约定只列了 403/404/409，op 类型表也未规定"节点不存在"的错误，**故不算契约违反**；但客户端会收到"成功"却什么都没发生，协同场景下容易掩盖数据不一致。建议在迭代 3 的 op 协议冻结时一并决定（返回 404 / 400，或在响应里回 `applied:false`）。

### 8.6 【低 / 不在 PRD 范围内】L-3 `sticky` / `connector` / `group` 节点类型不计入任何容量上限

`assertCapacity` 只对 `shape` 与 `text` 计数，其余类型直接放行。PRD F-19 只点名图形与文本框，故符合字面；但与 SC-9 的"节点数恒 ≤ 6000"直接冲突（见 §8.4）。与 L-1 同源，一并裁定。

### 8.7 【提示 / 不在 PRD 范围内】L-4 T8 上报的三条风险，本次独立复核结论

| T8 上报的风险 | 本次独立复核结论 |
| --- | --- |
| 前端不对齐 baseSeq 就提交 op 会持续拿到 409 reset | **确认**。这是 PRD §6.2 明文契约（`E-3`），前端必须先 GET 画板取 `opSeq` 或用 `GET /ops?since=` 对齐。迭代 3 接 SSE 后仍需保留这条全量重拉路径。 |
| op 日志只驻留内存，后端重启后 `GET /ops?since=` 返回 `reset:true` | **确认，且符合 PRD 设计**。隔离实例（8767 / 库 `zhixu_mig`）实测：重启后 `GET /api/boards/1/ops?since=0` → `{"seq":7,"ops":[],"clientIds":[],"reset":true}`，而 `GET /api/boards/1` 仍返回 `opSeq:7`。这正是 PRD §6.1 设计说明第 3 条与 §6.5「op 日志」行的规定（"仅驻留内存……落后超限的客户端收到 `reset` 后全量重拉"），**不是缺陷**，但前端必须支持全量重拉、不能假设日志跨重启保留。 |
| 服务端 1500 字上限会让含超长文本的整批 op 被拒（400） | **确认**。见 §5.3 X-2：整批回滚，批内其它 op 一并不落库。前端需先截断再发。 |

---

## 9. 既有功能回归抽查（画板上线后未破坏）

| 编号 | 功能 | 判定 | 核对方式与证据 |
| --- | --- | --- | --- |
| **B-1 评论创建 / 列表 / 编辑 / 删除** | 达成 | 创建 → 201；列表 → 200，`{"id":68,"parentId":null,"body":"原始评论","createdAt":…,"userId":2,"author":"林编辑","anchorScope":null,…}`；编辑 → 200，读回 `body` = "编辑后的评论"；删除 → 200，列表条数 0。 |
| **B-2 评论回复（线程）** | 达成 | reader 建主评论 201 → 用 `parentId` 回复 201 → 列表返回 `replies[]` 嵌套结构（主评论 `replies[0].body="一条回复"`）。 |
| **B-3 收藏 / 取消收藏** | 达成 | `PUT /api/pages/{id}/favorite` → 200 `{"favorite":true}`，`GET /api/pages/{id}` 的 `favorite` 字段变 `true`；`DELETE` → 200 `{"favorite":false}`，字段回落 `false`。 |
| **B-4 版本历史 · 列表** | 达成 | `GET /api/pages/{id}/versions` → 200，3 条记录，含 `id/title/kind/name/sourceVersionId/collabVersion/createdAt/updatedAt/editor`，`kind` 区分 `auto` / `named`。 |
| **B-5 版本历史 · 命名版本** | 达成 | `POST /api/pages/{id}/versions {name:"回归命名版本"}` → 201 `{"id":840,"name":"回归命名版本","collabVersion":1000000}`；`GET /versions/{id}` → `kind:"named"`；`PUT /versions/{id} {name:…}` → 200，重命名生效。 |
| **B-6 版本历史 · 恢复** | 达成 | `POST /api/pages/{id}/versions/{vid}/restore` → 200 `{"ok":true}`，页面内容回到该版本时的正文，`revision` 随之 +1。 |
| **B-7 回收站 · 删除 / 列表 / 恢复** | 达成 | `DELETE /api/pages/{id}` → 200 `{"ok":true}`；`GET /api/trash` → 200 且含该页；`POST /api/pages/{id}/restore` → 200。 |
| **B-8 回收站 · 彻底删除** | **未达成（受 B-1 阻断）** | 画板内**无**父子关系时 → 200（对照组）；画板内含分组时 → **409**（见 §8.1）。即"彻底删除"这条既有功能在画板场景下被破坏。 |
| **B-9 页面创建与保存读回** | 达成 | `POST /api/spaces/2/pages` → 201 `{"publicId":…,"id":…}`；`PUT /api/pages/{id}`（带最新 `revision`、`echoContent:false`）→ 200 `{"revision":2,"updatedAt":…}`；`GET` 读回 `content` 与写入一致，`revision` 确为 +1（1→2）。 |

---

## 10. 未改动声明

| 项 | 核验方式 | 结果 |
| --- | --- | --- |
| 未修改任何实现代码 | `git status --porcelain` | **空输出** |
| `src/` 与 `web/` 相对 HEAD 零改动 | `git diff --stat HEAD -- src/ web/` | **空输出** |
| 未 commit | `git log --oneline -3` | 仍为 `d8ad737` / `e812a89` / `1f3fc75`，**未新增提交** |
| 未切分支 | `git branch` | 仍在 `feature/board` |
| 未 push | 未执行任何 `git push` | — |
| 未触碰 page 12 / page 13 | 全程只读 `GET /api/spaces/4/pages` | page 12「更新计划」、page 13「更新日志」**未被读取写入**（本验证的知识库页面是**新建**的独立页面） |
| 测试数据已清理 | SQL 复核 | `【临时】%` 页残留 **0**、孤儿 `board_nodes` **0**、含 `parent_id` 的节点 **0**、隔离库 `zhixu_mig` 已 DROP |
| 8766 后端未被重启 / 未 kill | 进程 PID 57074 自 2:09AM 起持续在位 | **是**（隔离验证全部在 8767 + `zhixu_mig` 上做） |
| 5174 前端 dev server 未重启 | 未触碰 | **是** |

> 唯一新增文件即本报告 `docs/reviews/board-backend-review.md`（及本报告的知识库页面）。

---

## 11. 附：PRD §6.2 接口逐条速查

| 方法 | 路径 | 请求字段 | 响应字段（实测） | 权限 | PRD 契约 | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/api/pages/{pageId}/boards` | `title?` | `id, pageId, title, theme, opSeq, nodes[]` | editor | 一致 | 达成 |
| GET | `/api/pages/{pageId}/boards` | — | `boards[]: {id, title, theme, nodeCount, updatedAt}` | reader | 一致 | 达成 |
| GET | `/api/boards/{boardId}` | — | `id, pageId, title, theme, opSeq, updatedAt, nodes[]` | reader | 一致 | 达成 |
| PUT | `/api/boards/{boardId}` | `title?, theme?` | `id, title, theme, updatedAt` | editor | 一致 | 达成 |
| DELETE | `/api/boards/{boardId}` | — | `deleted: true` | editor | 一致 | 达成 |
| POST | `/api/boards/{boardId}/ops` | `baseSeq, clientId, ops[]` | `seq, ops[], clientIds[]` | editor | 一致 | 达成 |
| GET | `/api/boards/{boardId}/ops?since={seq}` | — | `seq, ops[], clientIds[], reset` | reader | 一致 | 达成 |
| GET | `/api/boards/{boardId}/snapshots` | — | — | reader | 迭代 3 范围，本轮 404 | 不适用 |
| GET | `/api/boards/{boardId}/snapshots/{snapshotId}` | — | — | reader | 迭代 3 范围，本轮 404 | 不适用 |
| POST | `/api/boards/{boardId}/snapshots/{snapshotId}/restore` | — | — | editor | 迭代 3 范围，本轮 404 | 不适用 |
