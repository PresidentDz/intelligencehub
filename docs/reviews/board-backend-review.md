# 画板 · 验收记录（迭代 1）· 后端

> 验证对象：分支 `feature/board` 后端提交 `e812a89`「feat: 画板数据层与接口」+ 三笔修复 `0463665`「fix: 修复画板分组导致页面无法彻底删除、恢复误复活画板」、`5ba99a2`「fix: 修复画板分组导致空间无法删除」、`e091879`「fix: 修复 op remove 删除后建分组时 409」（T8 执行者：li-yanhong）
> 验证依据：`docs/PRD/board.md` §0 术语表 / §6.1 MySQL 表结构 / §6.2 API 清单；§4.1 F-5·F-18·F-19；§5.1 AC-10·AC-24·AC-25
> 验证人：T11b 独立验证（非 T8 执行者）；最终复验日期：2026-12-07
> **总体判定：approved（B-1 / M-1 / M-2 / B-2 全部修复并复验通过；剩余 L-2 为「不在 PRD 范围内」的迭代 3 事项，不阻断）**
> 知识库发布：知序空间 4「画板 · 验收记录（迭代 1）· 后端」（page id 513，publicId `snDQDRV4fWAa6xBChEIPUI`），与本文件内容一致

---

## 1. 结论

本次为**最终复验**：原报告（对 `e812a89`）判定的 1 个阻断项 **B-1**、2 个中等问题 **M-1 / M-2**、以及第二轮复验新发现的阻断项 **B-2** 均已修复，证据见 §7.3、§8.1~§8.3、§8.8；§6.1 三张表与 §6.2 七个接口的契约、op 服务端定序、权限矩阵、容量上限、正文占位标签、既有功能回归，均按原口径重新逐条核对通过（§3~§7、§9）。

**B-2 已修复**：`e091879` 将 `BoardService.remove()` 改为 `WITH RECURSIVE` 以被删节点为根计算相对深度、`GROUP BY id` 取 `MAX(depth)`、按 `depth DESC` 逐层删除，不再依赖 `ORDER BY id DESC`。最终复验 7 个用例全部 **200 且 DB 残留 0**（见 §8.8）。

PRD 同步情况：`docs/PRD/board.md` 已被产品/执行者同步——`boards.deleted_with_page` 列写入 §6.1、F-5/AC-10 口径改为「任意节点文字 ≤1500」、SC-9/F-19/Q5 容量口径与设计说明第 2 条（服务层按深度自底向上删除）均已对齐实现。因此原「需同步 PRD」偏差与 L-1/L-3 产品裁定事项已关闭（§3.1、§8.4、§8.6）。

剩余问题仅 **L-2**（op 指向不存在的 nodeId 时静默成功，PRD 错误约定未覆盖，属「不在 PRD 范围内」的迭代 3 事项），不阻断本轮交付。

本次验证**没有修改任何实现代码**（`src/` 与 `web/` 相对 HEAD 零改动，见 §10），没有 commit、没有切分支、没有 push，没有触碰知识库 page 12 / page 13。

---

## 2. 验证环境与方法

| 项 | 值 |
| --- | --- |
| 工作目录 | `/Users/zhangwenzheng/.janus/work/runs/rmxc1jtfj`（分支 `feature/board`，最终复验 HEAD = `e091879`；后端修复链：`e812a89` → `0463665` → `5ba99a2` → `e091879`） |
| 后端 | `http://localhost:8768`（本次自建隔离实例，`mvn -o spring-boot:run`，指向 `zhixu_kb`；**未 kill / 未重启 8766、8765、5174、5173**） |
| 对照实例 | `http://localhost:8766`（负责人常驻实例，仅只读对照） |
| 数据库 | MySQL `127.0.0.1:3307/zhixu_kb`（root/root） |
| 账号 | `admin/admin123`（系统管理员）、`editor/editor123`（空间 2 editor）、`reader/reader123`（空间 2「产品与设计」只读成员） |
| 构建 | `mvn -o compile` → `BUILD SUCCESS`（`Nothing to compile - all classes are up to date`） |

**方法论**：所有判定以「接口响应 + 数据库计数 + 源码定位」实测取证；测试脚本置于 `/tmp/boardrev2/`，三套均可独立重跑：

| 脚本 | 覆盖 | 结果 |
| --- | --- | --- |
| `core.py` | B-1 页面彻底删除（含 3 层分组 + 子页）、B-1 空间删除、M-1 页面恢复（同秒 / 间隔 >1s / deleted_with_page 三态）、M-2 1500 字上限 | PASS=30 / FAIL=0 |
| `contract.py` | §6.1 三张表、§6.2 七接口契约、op 语义、定序、409 reset、权限矩阵、容量 6000/600、占位标签、既有功能回归 | PASS=57 / FAIL=0 |
| `repro_remove.py` | **复现 B-2**（remove 先成员后建组 vs 先建组后成员） | 场景1=409（缺陷，修复前），场景2=200（正常） |
| `final.py` | **最终复验 B-2**（7 个 remove 用例）+ B-1 / M-1 / M-2 抽检 | PASS=21 / FAIL=0 |

**测试数据清理**：最终复验新建的所有测试空间（`【复验】%` 前缀）已全部 `DELETE /api/spaces/{id}` 清空；最终校验 `【复验】%` 空间=0、本轮页面残留=0。执行者自建的 `B2复现-…` 空间（space 53）与并行任务的测试数据未触碰。

---

## 3. PRD §6.1 表结构逐条核对

判定口径：**达成** = 与 PRD 逐字段一致且实测存在；**达成（有偏差需修 PRD）** = 语义合理但与 PRD 字面不一致；**未达成** = 不一致；**无法判定** = 证据不足。

### 3.1 三张表字段一致性

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **T-1 `boards` 表结构** | **达成（PRD 已同步）** | `SHOW CREATE TABLE boards`（zhixu_kb）逐字段比对 PRD §6.1：`id/page_id/title/theme/op_seq/created_by/updated_by/created_at/updated_at/deleted_at` 全部一致，`KEY boards_page(page_id,deleted_at)` 与三个 FK 一致；`deleted_with_page TINYINT NOT NULL DEFAULT 0`（修复 `0463665` 引入，见 §8.2）**现已写入 PRD §6.1**（`docs/PRD/board.md` 已同步该列及注释），逐字一致，无偏差。 |
| **T-2 `board_nodes` 表结构** | 达成 | `SHOW CREATE TABLE board_nodes`：`id/board_id/parent_id/type/subtype/x/y/width/height/rotation/z_index/text/style/data/updated_at` 与 PRD §6.1 逐字段一致；`KEY board_nodes_board(board_id,z_index)`、`KEY board_nodes_parent(parent_id)`、FK `board_nodes_board` ON DELETE CASCADE、`board_nodes_parent`（无 ON DELETE）全部一致。 |
| **T-3 `board_snapshots` 表结构** | 达成 | `SHOW CREATE TABLE board_snapshots`：`id/board_id/page_version_id/data/created_by/created_at`、`KEY board_snapshots_board(board_id,id)`、三个 FK（CASCADE / SET NULL / 普通）逐字段一致。 |
| **T-4 `schema.sql` 写入三张表** | 达成（boards 含新增列） | `src/main/resources/schema.sql` 的 `boards` 段含 `deleted_with_page TINYINT NOT NULL DEFAULT 0, -- 1 = 随所在页面一起被回收…`，其余与 PRD §6.1 一致。 |
| **T-5 三张表在既有部署上实际存在** | 达成 | `SHOW TABLES LIKE 'board%'` → 三张都在；`information_schema` 校验列名、类型、索引、外键与上表吻合。 |

### 3.2 独立迁移机制与幂等性

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **T-6 存在独立的迁移类** | 达成 | `BoardSchemaMigration.java` 实现 `ApplicationRunner`：缺表时 `CREATE TABLE IF NOT EXISTS`（boards 的 DDL 已含 `deleted_with_page`）；**boards 已存在但缺 `deleted_with_page` 列时执行 `ALTER TABLE boards ADD COLUMN deleted_with_page TINYINT NOT NULL DEFAULT 0`**（`information_schema.COLUMNS` 判空，幂等）。 |
| **T-7 在「既有部署」上能补建 / 补列** | 达成（代码核对 + 库内实测） | 库内 `boards` 表已存在 `deleted_with_page` 列且 `DEFAULT '0'`（修复提交引入的列已实际落地）；迁移类补列逻辑为幂等 `ALTER TABLE`，重复启动不会重建。 |
| **T-8 重复启动后端不报错** | 达成 | 本次 8768 实例启动日志 `grep -cE 'ERROR|Exception|Caused by'` = 0，`Started KnowledgeBaseApplication` 正常；库表总数稳定。 |

---

## 4. PRD §6.2 API 清单逐条核对（7 个迭代 1 接口）

### 4.1 接口路径 / 方法 / 请求字段 / 响应字段

| 编号 | 接口 | 判定 | 核对方式与证据 |
| --- | --- | --- | --- |
| **A-1** | `POST /api/pages/{pageId}/boards`（editor） | 达成 | 请求 `{title?}` 可选；响应实测 `{"id":…,"pageId":…,"title":"新板","theme":"default","opSeq":0,"nodes":[]}`，字段与 PRD `id,pageId,title,theme,opSeq,nodes[]` 逐字段一致。 |
| **A-2** | `GET /api/pages/{pageId}/boards`（reader） | 达成 | 响应 `boards[]` 元素实测字段集合 = `{id,title,theme,nodeCount,updatedAt}`，与 PRD 一致；不含 `nodes[]`。 |
| **A-3** | `GET /api/boards/{boardId}`（reader） | 达成 | 响应字段集合 = `{id,pageId,title,theme,opSeq,updatedAt,nodes}`，与 PRD 一致；Node 元素 14 字段齐全（`parentId` 可为 null、`style/data` 为对象）。 |
| **A-4** | `PUT /api/boards/{boardId}`（editor） | 达成 | 请求 `title?/theme?` 可选；响应字段 = `{id,title,theme,updatedAt}`，与 PRD 一致；`title="契约板-改"`、`theme="dark"` 生效。 |
| **A-5** | `DELETE /api/boards/{boardId}`（editor） | 达成 | 响应 `{"deleted":true}`；删后再 GET → 404 `{"error":"画板不存在"}`。 |
| **A-6** | `POST /api/boards/{boardId}/ops`（editor） | 达成 | 请求 `baseSeq,clientId,ops[]`；响应字段 = `{seq,ops[],clientIds[]}`，`seq=1` 且 `clientIds` 与 `ops` 一一对应。 |
| **A-7** | `GET /api/boards/{boardId}/ops?since={seq}`（reader） | 达成 | 响应字段 = `{seq,ops[],clientIds[],reset}`；`since=0` 返回 1 条 op、`reset=false`。 |

> 迭代 3 范围的 3 个快照接口实测仍返回 404 `{"error":"接口不存在"}`，与 §7 排期一致（本轮不实现是正确的）。

### 4.2 错误约定

| 编号 | 约定 | 判定 | 核对方式与证据 |
| --- | --- | --- | --- |
| **E-1** | 403 无权限 | 达成 | 4 个写接口对 reader 一律 403，读接口 200（见 §6）。 |
| **E-2** | 404 画板不存在 | 达成 | 已删画板 / 不存在画板 → 404；不存在页面 → 404。 |
| **E-3** | **409 `baseSeq` 落后，响应体带 `reset: true` 与当前 `seq`** | 达成 | `baseSeq` 落后 → 409，响应体 `{"error":"画板操作序列已更新，请重新同步","reset":true,"seq":<当前值>}`，`reset` 为布尔 `true`、`seq` 为 int。 |
| **E-4** | 其余错误走 `ApiException` | 达成 | 非法 op 类型 / 缺 nodeId / 缺 node / 非法 type / parentId 不存在 / 空 ops / >500 op / since 非数字 → 400，错误体统一 `{"error":"…"}`。 |

---

## 5. op 协议与服务端定序（PRD §6.2 op 结构 + op 类型表）

### 5.1 服务端定序、先落库再返回

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **S-1 seq 由服务端分配、逐 op 递增** | 达成 | 一批 1 个 op → `seq:1`；再提交 → 递增。 |
| **S-2 先落库再返回** | 达成 | `POST` 返回后立即 `GET /api/boards/{id}`，`opSeq` 与响应 `seq` 一致，节点文字已为 op 后的值（实测 `"合同正文"` 已入库）。 |
| **S-3 `GET ?since=` 能返回该 seq 之后的 op** | 达成 | `since=0` 返回 1 条；`since=当前` 返回空且 `reset:false`。 |
| **S-4 `clientIds[]` 与 `ops[]` 一一对应** | 达成 | 长度相等、元素为提交的 `clientId`。 |
| **S-5 op 回包结构** | 达成 | 回包含 `opId/type/nodeId/payload`；`insert` 的 `payload.node` 为完整节点并带服务端 `id`。 |

### 5.2 op 类型表逐条核对

| op type | PRD 规定的 payload 与语义 | 判定 | 核对方式与证据 |
| --- | --- | --- | --- |
| `insert` | `node`（完整 Node）, `index?`；新增对象 | 达成 | `payload.node` 回包含全字段 + 服务端 `id`；可指定 `parentId`。 |
| `remove` | `nodeIds[]`；删除对象**（含其子对象，由服务端展开）** | **达成（B-2 已修复）** | 「组先建、成员后建（成员 id 更大）」与「成员先建、后建组（组 id 更大）」两条顺序均 `remove` → 200、DB 残留 0；三层嵌套 / 兄弟组 / 重复 nodeId / nodeIds 同时含父子 / 单节点无子均 200 且残留 0，见 §8.8。 |
| `transform` | `x,y,width,height,rotation`；必须独立成 op | 达成 | 只写 5 个几何列；payload 夹带 `text/style` 被忽略（读回 `text` 仍为原文、`style.fill` 仍为 `#111`）。 |
| `updateText` | `text` | 达成 | 只改 `text`，几何与样式不变。 |
| `updateStyle` | `style`（只含变化的键）；按键合并 | 达成 | 只提交 `{"fill":"#ffdddd"}`，读回 `bold:true` 仍保留（按键合并）。 |
| `reorder` | `zIndex` | 达成 | `reorder {zIndex:99}` 后节点 `zIndex=99`。 |
| `group` / `ungroup` | `parentId`, `memberIds[]` | 达成 | `group` 后成员 `parentId=组`；`ungroup` 后 `parentId=null`。 |

### 5.3 op 异常路径

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **X-1 非法 op 不推进 seq** | 达成 | 未知类型 / 缺 nodeId / 缺 node / 非法 type / parentId 不存在 → 400，`opSeq` 不变。 |
| **X-2 整批原子性** | 达成 | 超长文本混在批内 → 整批 400，节点数与 `opSeq` 均未变化。 |

---

## 6. 权限矩阵（PRD §6.2「先做 `PageService.require(pageId, user, role)` 权限校验（读=reader，写=editor）」；F-18 / AC-24）

被测画板：space 2 内页面、含 1 个 text 节点（文字 `机密画布文字`），title `权限板`。

| 接口 | reader（空间 2 只读） | editor | 判定 |
| --- | --- | --- | --- |
| `GET /api/pages/{pageId}/boards` | **200** | 200 | 达成 |
| `GET /api/boards/{boardId}` | **200** | 200 | 达成 |
| `GET /api/boards/{boardId}/ops?since=0` | **200** | 200 | 达成 |
| `POST /api/pages/{pageId}/boards` | **403** | 201 | 达成 |
| `PUT /api/boards/{boardId}` | **403** | 200 | 达成 |
| `DELETE /api/boards/{boardId}` | **403** | 200 | 达成 |
| `POST /api/boards/{boardId}/ops` | **403** | 200 | 达成 |

**403 响应体不含任何画板内容**：4 次写接口 403 响应体均为 `{"error":"你在该空间只有阅读权限"}`，不含 title / `nodes` / `nodeCount` / `opSeq` / 节点文字 —— 逐项子串比对未命中。

---

## 7. 容量上限、正文占位标签、回收站联动

### 7.1 容量上限（PRD §4.1 F-19 / Q5；AC-25）

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **C-1 单板 6000 个基础图形** | 达成 | API 预置 5999 个 `type='shape'` → 插第 6000 个 **200**；插第 6001 个 **400** `{"error":"单张画板最多支持 6000 个图形，已达上限"}`；DB `COUNT(*)` = **6000**。 |
| **C-2 单板 600 个文本框** | 达成 | API 预置 599 个 `type='text'` → 插第 600 个 **200**；插第 601 个 **400** `{"error":"单张画板最多支持 600 个文本框，已达上限"}`；DB 计数 = **600**。 |
| **C-3 单个文本框 1500 字符** | 达成 | `type='text'` `insert` 1501 字 → **400** `{"error":"单个文本框最多 1500 个字符"}`；1500 字 → 200。 |
| **C-4 图形 / 便签内嵌文字同样受 1500 限制** | **已修复（M-2）** | `type='shape'` `insert` 1501 字 → **400**；`type='sticky'` `insert` 1501 字 → **400**；`shape` `updateText` 1501 字 → **400**；`sticky` `updateText` 1501 字 → **400**；1500 字与正常长度 → 200（DB 无 `CHAR_LENGTH(text)=1501` 的行）。源码 `BoardService.java:198` / `:230` 的校验条件已去掉 `"text".equals(type)` 前置。 |
| **C-5 `sticky` / `connector` / `group` 不计入任何上限** | **达成（PRD 已同步）** | `assertCapacity` 只对 `shape`（6000）与 `text`（600）计数，其余类型直接放行；`docs/PRD/board.md` 的 Q5 已明确「sticky / connector / group 不计入这两项上限（各自上限迭代 2/3 再定）」，与实现一致（原 SC-9 口径冲突已关闭，见 §8.4 / §8.6）。 |

### 7.2 正文占位标签（PRD §0 术语表 / §2.3 / §6.9）

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **H-1 `<div data-type="board" data-board-id="…">` 保存后读回仍在** | 达成 | `PUT /api/pages/{id}`（带最新 `revision`）写入 `<div data-type="board" data-board-id="111"></div>` → 读回两个属性完整保留，相邻正文完整。 |
| **H-2 白名单精确放行** | 达成 | 写入 `<div data-type="board" data-board-id="222" data-evil="z"></div>` → 读回 `data-board-id="222"` 保留、`data-evil` 被洗掉。 |

### 7.3 页面软删除 / 恢复与画板联动（PRD §2.3 约束 3、§6.5「回收站」行）

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **R-1 页面软删除 → 画板 `deleted_at` 同步置位** | 达成 | 建页 + 两张画板 → `DELETE /api/pages/{id}` → 200；随页画板 `deleted_at` 被写入且 `deleted_with_page=1`。 |
| **R-2 页面恢复 → 随页画板 `deleted_at` 清除** | 达成 | `POST /api/pages/{id}/restore` → 200；随页画板 `deleted_at→NULL`、`deleted_with_page→0`，`GET` → 200。 |
| **R-3 彻底删除页面 → 画板与节点级联清除** | 达成（B-1 已修复） | 见 §8.1：含 3 层分组的页面 `purge` 200 且四表清零。 |
| **R-4 「只恢复与页面同时被回收的画板」规则** | **已修复（M-1）** | 实现改为 `boards.deleted_with_page` 标记列（`PageService.delete→BoardCleanupService.trashWithPages` 只给当时仍活着的画板打标=1；`restore→restoreWithPage` 只清 `deleted_with_page=1` 的行）。实测三态见 §8.2。 |

---

## 8. 问题清单

### 8.1 【已修复】B-1 页面彻底删除在画板含分组时必然 409 —— 既有功能回归

| 项 | 内容 |
| --- | --- |
| 原问题 | 画板含分组（`parent_id → 子节点`）时 `DELETE /api/pages/{id}/purge` 必然 409，页面无法彻底删除。 |
| 修复提交 | `0463665`（新增 `BoardCleanupService.purgePages`：purge 时先按「子节点先于父节点」的深度递归删净 `board_nodes`，再删快照与画板，最后删页面）；`5ba99a2`（`SpaceController.delete` 复用同一清理逻辑）。 |
| 复验证据 | ① 建根页 + 子页，根页画板内建 **父(G1)→子(G2)→孙(S1)** 三层分组、子页也建画板 → `DELETE /api/pages/{根}/purge` **200**；`pages/boards/board_nodes/board_snapshots` 四表逐项计数 = **0**（含子页一并 purge）。② 对照组（无分组）purge **200** 且无残留。③ `DELETE /api/spaces/{id}`（空间内画板含分组）**200**，`spaces/pages/boards/board_nodes` 全部清零，删除后该页不在 `GET /api/trash`、`GET /api/boards/{id}` **404**。 |
| 判定 | **已修复**（页面 purge 与空间删除两条路径均达成）。 |

### 8.2 【已修复】M-1 页面恢复规则在同一秒内失效，单独删除的画板被错误复活

| 项 | 内容 |
| --- | --- |
| 原问题 | 用秒级 `deleted_at` 等值匹配区分「单独删除」与「随页回收」，同一秒内两次删除时间戳相同 → 恢复页面时把单独删除的画板一起复活。 |
| 修复提交 | `0463665`（`boards` 增 `deleted_with_page TINYINT NOT NULL DEFAULT 0`；`BoardService.delete` 单独删除时写 0；`trashWithPages` 只给当时仍活着的画板写 1；`restoreWithPage` 只清带 1 的行）。 |
| 复验证据 | 三态取值实测：**随页回收 = 1**、**单独删除 = 0**、**恢复后归 0**。① 间隔 >1s：单独删板 A（`deleted_with_page=0`）→ 1.3s 后删页（随页板 B `deleted_with_page=1`）→ 恢复后 A 仍 **404**、B **200**、B 标记归 **0**。② 同一秒：A 与删页的 `deleted_at` 实测同为 `2026-12-07 04:36:38` → 恢复后 A 仍 **404**、B **200**。 |
| 风险 | **升级前历史数据 `deleted_with_page` 默认 0，恢复时不会带回**：在 `0463665` 部署前已「随页回收」的画板（只有 `deleted_at`、无标记）升级后若页面被恢复，这些旧画板不会被恢复，而是留在「单独删除」状态。此为安全方向（不误复活），但属于升级期一次性数据语义变化，需知会用户/产品。 |
| 判定 | **已修复**（同秒与跨秒均正确；风险已列明）。 |

### 8.3 【已修复】M-2 1500 字符上限只作用于 `type='text'`，图形内嵌文字与便签文字无后端兜底

| 项 | 内容 |
| --- | --- |
| 原问题 | `BoardService.java:196/:230` 的长度校验前置条件为 `"text".equals(type)`，shape / sticky 内嵌超长文本可入库。 |
| 修复提交 | `0463665`（`insertNode` / `updateText` 的长度校验去掉 `type=='text'` 前置，对所有节点文字生效）。 |
| 复验证据 | `shape` `insert` 1501 字 → **400**；`sticky` `insert` 1501 字 → **400**；`text` `insert` 1501 字 → **400**（未回退）；`shape`/`sticky` `updateText` 1501 字 → **400**；1500 字与正常长度 insert/updateText → **200**；DB 无 `CHAR_LENGTH(text)=1501` 的行。 |
| 判定 | **已修复**。 |

### 8.4 【低，已关闭（PRD 已同步）】L-1 SC-9 与 F-19 口径冲突

**已关闭（PRD 已同步）**：`docs/PRD/board.md` 的 SC-9 / F-19 / Q5 已改为「单板最多 6,000 个 shape 且最多 600 个 type=text 独立文本框，sticky / connector / group 不计入这两项上限（各自上限迭代 2/3 再定）」，与现实现一致；原「节点数恒 ≤6,000」与分类口径的冲突已消除。

### 8.5 【低 / 不在 PRD 范围内】L-2 op 指向不存在的 nodeId 时静默成功

维持原结论：`transform/updateText/updateStyle/reorder` 传不存在 nodeId → 200、`opSeq` +1、DB 无变化（applyOp 忽略返回 false）。PRD §6.2 错误约定未覆盖该情形，不算契约违反，但建议迭代 3 决定（404/400 或回 `applied:false`）。

### 8.6 【低，已关闭（PRD 已同步）】L-3 `sticky` / `connector` / `group` 节点类型不计入任何容量上限

**已关闭（PRD 已同步）**：Q5 已明确「sticky / connector / group 不计入 shape / text 两类上限，各自上限迭代 2/3 再定」，与 `assertCapacity` 现状一致，不再视为冲突。

### 8.7 【提示 / 不在 PRD 范围内】L-4 T8 上报的三条风险，本次独立复核结论

| T8 上报的风险 | 本次独立复核结论 |
| --- | --- |
| 前端不对齐 baseSeq 就提交 op 会持续拿到 409 reset | **确认**。PRD §6.2 明文契约（E-3），前端必须先对齐 `opSeq`。 |
| op 日志只驻留内存，重启后 `GET /ops?since=` 返回 `reset:true` | **确认，符合 PRD 设计**。§6.1 设计说明第 3 条与 §6.5 规定「仅驻留内存、落后超限客户端 `reset` 后全量重拉」。 |
| 服务端 1500 字上限让含超长文本的整批 op 被拒（400） | **确认**。见 §5.3 X-2 整批回滚；前端需先截断再发。 |

### 8.8 【已修复】B-2 op `remove` 删除分组在「先建成员、后建组」时 409

| 项 | 内容 |
| --- | --- |
| 原问题 | `BoardService.remove()`（`BoardService.java:255`）用 `DELETE FROM board_nodes WHERE id IN (…) ORDER BY id DESC`，依赖「成员 id 一定大于组 id」。但 `group` 允许对已存在成员新建组（组 id 更大），此时先删父行 → 自引用外键 RESTRICT → 409，组与成员都删不掉。 |
| 修复提交 | `e091879`「fix: 修复 op remove 删除后建分组时 409」：改为 `WITH RECURSIVE` 以被删节点为根计算相对深度、`GROUP BY id` 取 `MAX(depth)`、按 `depth DESC` 逐层删，不再依赖 id 大小。 |
| 复验证据（7/7 通过，均 200 且 DB 残留 0） | ① 先 shape 后 group 再 group 再 remove 组 → **200**、`COUNT(*)=0`；② 对照组（先组后成员）→ **200**、0；③ 三层嵌套（先成员后建组）→ **200**、0；④ 兄弟组（两个组+各自成员）→ **200**、0；⑤ 重复 nodeId → **200**、0；⑥ nodeIds 同时含父子 → **200**、0；⑦ 单节点无子 → **200**、0。 |
| 判定 | **已修复**。 |

---

## 9. 既有功能回归抽查（画板上线后未破坏）

| 编号 | 功能 | 判定 | 核对方式与证据 |
| --- | --- | --- | --- |
| **B-1 评论创建 / 列表 / 编辑 / 删除** | 达成 | 创建 201 → 列表 200 含该评论 → 编辑 200 读回新正文 → 删除 200 列表不含。 |
| **B-2 评论回复（线程）** | 达成（抽查） | `parentId` 回复与 `replies[]` 嵌套结构可用（原报告已验，本轮未破坏）。 |
| **B-3 收藏 / 取消收藏** | 达成 | `PUT /api/pages/{id}/favorite` → `{"favorite":true}`；详情 `favorite=true`；`DELETE` → `{"favorite":false}`。 |
| **B-4 版本历史 · 列表** | 达成 | `GET /api/pages/{id}/versions` → 200，含 `id/name/collabVersion` 等。 |
| **B-5 版本历史 · 命名版本** | 达成 | `POST /api/pages/{id}/versions {name:"回归命名版本"}` → 201 `{id:…}`；列表含该版本。 |
| **B-6 版本历史 · 恢复** | 达成 | `POST /api/pages/{id}/versions/{vid}/restore {revision}` → 200 `{"ok":true}`。 |
| **B-7 回收站 · 删除 / 列表 / 恢复** | 达成 | `DELETE /api/pages/{id}` 200 → `GET /api/trash` 含该页 → `POST /api/pages/{id}/restore` 200 → 详情可读。 |
| **B-8 回收站 · 彻底删除** | **已修复（原受 B-1 阻断）** | 无分组页 `purge` 200；**含 3 层分组页 `purge` 200**（见 §8.1）。 |
| **B-9 页面创建与保存读回** | 达成 | `POST /api/spaces/{id}/pages` 201 → `PUT`（最新 `revision`）200、`revision` +1 → `GET` 读回 `content` 与写入一致、`title` 更新。 |
| **B-10 删除空空间 / 含普通页面空间** | 达成 | `DELETE /api/spaces/{id}`（空空间）200；`DELETE /api/spaces/{id}`（含普通页面、无画板）200，页面与空间清零。 |

---

## 10. 未改动声明

| 项 | 核验方式 | 结果 |
| --- | --- | --- |
| 未修改任何实现代码 | `git status --porcelain` | **空输出** |
| `src/` 与 `web/` 相对 HEAD 零改动 | `git diff --stat HEAD -- src/ web/` | **空输出** |
| 未 commit | `git log --oneline -3` | 最终复验 HEAD = `e091879`（执行者提交，仅 `src/main/java/com/zhixu/kb/board/BoardService.java`）；`docs/PRD/board.md` 的同步改动亦为执行者/产品所提交，**均非本人提交** |
| 未切分支 | `git branch` | 仍在 `feature/board` |
| 未 push | 未执行任何 `git push` | — |
| 未触碰 page 12 / page 13 | 全程只读 `GET /api/spaces/4/pages` 与 `GET /api/pages/513` | page 12「更新计划」、page 13「更新日志」**未被读取写入** |
| 测试数据已清理 | SQL 复核 | `【复验】%` 空间=0、页面=0、`boards`=0、`board_nodes`=0、`board_snapshots`=0 |
| 8766 / 8765 / 5174 / 5173 未被重启 / 未 kill | 进程清单 | 8766=PID 26441、8765=PID 53218、8767=PID 26623、5174=PID 26526、5173=PID 37817 均持续在位；本人实例为 8768（PID 55005，复验后已停止） |

> 本人新增/修改文件仅本报告 `docs/reviews/board-backend-review.md`（及本报告的知识库页面 513）。

---

## 11. 附：PRD §6.2 接口逐条速查

| 方法 | 路径 | 请求字段 | 响应字段（实测） | 权限 | PRD 契约 | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/api/pages/{pageId}/boards` | `title?` | `id, pageId, title, theme, opSeq, nodes[]` | editor | 一致 | 达成 |
| GET | `/api/pages/{pageId}/boards` | — | `boards[]: {id, title, theme, nodeCount, updatedAt}` | reader | 一致 | 达成 |
| GET | `/api/boards/{boardId}` | — | `id, pageId, title, theme, opSeq, updatedAt, nodes[]` | reader | 一致 | 达成 |
| PUT | `/api/boards/{boardId}` | `title?, theme?` | `id, title, theme, updatedAt` | editor | 一致 | 达成 |
| DELETE | `/api/boards/{boardId}` | — | `deleted: true` | editor | 一致 | 达成 |
| POST | `/api/boards/{boardId}/ops` | `baseSeq, clientId, ops[]` | `seq, ops[], clientIds[]` | editor | 一致 | 达成（`remove` 见 B-2） |
| GET | `/api/boards/{boardId}/ops?since={seq}` | — | `seq, ops[], clientIds[], reset` | reader | 一致 | 达成 |
| GET | `/api/boards/{boardId}/snapshots` | — | — | reader | 迭代 3 范围，本轮 404 | 不适用 |
| GET | `/api/boards/{boardId}/snapshots/{snapshotId}` | — | — | reader | 迭代 3 范围，本轮 404 | 不适用 |
| POST | `/api/boards/{boardId}/snapshots/{snapshotId}/restore` | — | — | editor | 迭代 3 范围，本轮 404 | 不适用 |
