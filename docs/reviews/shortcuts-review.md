# 快捷方式（侧边栏固定区）· 独立验收记录

> 验证对象：分支 `feature/shortcuts` 提交 `7fca24e`「feat: 侧边栏快捷方式固定文章与空间」
> 验证依据：`docs/PRD/shortcuts.md`（F-1~F-14 / AC-1~AC-25 / E-1~E-12）
> 验证人：T4 独立验证（非 T3 执行者）；验证日期：2026-12-07
> **总体判定：approved**

---

## 1. 结论

「快捷方式」实现**达到 PRD 的全部 25 条验收标准**。AC-1~AC-25 逐条判定为**达成**，无未达成项、无无法判定项。

三条被点名的安全标准全部达标：AC-13（失去权限的条目保留但不可读、接口不返回正文）、AC-15（对无权目标固定被拒绝并返回 4xx + `error`）、AC-16（接口只返回自己的条目）均通过接口层与界面层双重验证。

AC-24 / AC-25（P2，PRD 允许顺延）**均已实现**，不存在「静默跳过」。

本次验证没有修改任何实现代码（见 §7），没有提交、没有切分支、没有 push。

发现 4 个「不在 PRD 范围内 / 非阻断」的问题，其中 1 个是 PRD 自身 E-6 与 AC-20 的口径冲突（见 §8.1），其余 3 个为实现取舍与遗留风险（§8.2~§8.4）。**没有需要打回重做的阻断项。**

---

## 2. 验证环境与方法

| 项 | 值 |
| --- | --- |
| 工作目录 | `/Users/zhangwenzheng/.janus/work/runs/rmxc1jtfj`（分支 `feature/shortcuts`，HEAD = `7fca24e`） |
| 后端 | `http://localhost:8766`，由本 worktree 的 `target/classes` 启动（`mvn spring-boot:run`） |
| 前端 | `http://localhost:5174`（Vite dev server，`KB_API_TARGET=http://localhost:8766`） |
| 数据库 | MySQL `127.0.0.1:3307/zhixu_kb` |
| 账号 | `admin/admin123`（系统管理员）、`editor/editor123`、`reader/reader123`（空间 2 只读成员） |
| 浏览器 | Playwright + `chromium.launch({ channel: 'chrome' })`（脚本置于 `/tmp/t4/`，**未**加入 `web/package.json`） |

**方法论**：不以读代码推断结论。所有 AC 均以「接口响应 + 界面观察 + 数据库状态」实测取证，测试脚本 5 套，各自可独立重跑：

| 脚本 | 覆盖 | 断言数 |
| --- | --- | --- |
| `/tmp/t4/api-test.mjs` | 接口可观察的 AC 与全部错误路径 | PASS=81 / FAIL=1※ |
| `/tmp/t4/ui-test.mjs` | 界面可观察的 AC | PASS=46 / FAIL=1※ |
| `/tmp/t4/focus-test.mjs` | AC-21 / AC-22 跨标签页同步 | PASS=5 / FAIL=0 |
| `/tmp/t4/regress-test.mjs` | 6 条既有功能回归 | PASS=18 / FAIL=0 |
| `/tmp/t4/final-check.mjs` | AC-18 / AC-16 / AC-6 的界面侧补充 | PASS=10 / FAIL=0 |

※ 两处 FAIL 均为**验证脚本自身的期望值写错**，非实现缺陷，详见 §3 对应行与 §9。

测试数据全部使用新建的独立空间（`T4*` 前缀）并已在验证后全部删除；`shortcuts` 表、`notifications` 表恢复原状；知识库 page 12 / page 13 未被触碰。

---

## 3. AC-1 ~ AC-25 逐条核对

判定口径：**达成** = 已实测观察到 PRD 描述的最终结果；**未达成** = 实测与 PRD 描述不符；**无法判定** = 证据不足以判定。

### 3.1 P0 功能（F-1 ~ F-9）

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **AC-1** | 达成 | 界面观察：`ui-test.mjs` 以 admin 固定一条后，侧边栏 `.section-head` 标题列表变为 `["快捷方式","知识空间"]`，分区内 `.shortcut-row` 列出该条目（PASS「AC-1 侧边栏出现「快捷方式」分区」/「AC-1 分区列出该账号固定的条目」）。 |
| **AC-2** | 达成 | 界面观察：`shortcuts` 表清空后登录，`.section-head` 标题仅 `["知识空间"]`；`aside.sidebar` 的 `innerText` 全文**不含**「快捷方式」字样（无标题、无占位文案）。 |
| **AC-3** | 达成 | 界面观察：文章页点 `button[title="更多"]`，菜单项实测为 `["收藏","添加到快捷方式","复制链接","Markdown（.md）","PDF（.pdf）","Word（.docx）","Markdown 为子页面…"]`；点「添加到快捷方式」后 toast「已添加到快捷方式」，侧边栏分区随即出现该文章条目。 |
| **AC-4** | 达成 | 界面观察：对侧边栏 `.space-entry` 执行 `hover()`，其内 `button[title="添加到快捷方式"]` 由不可见变为可见（`isVisible()===true`）；点击后空间条目出现在分区，分区条目数 1→2。 |
| **AC-5** | 达成 | 界面观察：条目 hover 后点 `button[title="移除"]`，条目立即从分区消失（`["界面页A","T4界面空间…"]` → `["T4界面空间…"]`）；接口层再次固定返回 201 且条目重新出现。 |
| **AC-6** | 达成 | 接口+界面双重取证：移除快捷方式前后，`GET /api/spaces/{id}/members` 返回值逐字节相同（`[{id:1,role:"admin"},{id:2,role:"reader"}]`）；`GET /api/pages/{id}` 的 `{title,revision,content}` 三元组前后一致（`revision` 未变）；界面重开该文章，正文「正文 终检A」照常渲染。 |
| **AC-7** | 达成 | 界面观察：点击条目后 URL 变为 `/pages/C5z0U2vAwF6XFSMyObavfT/界面页a?from=shortcut`，落地页 `.page-body` 文本含「正文 界面页A」（非空）。 |
| **AC-8** | 达成 | 界面观察：点击空间条目后 URL 变为 `/spaces/14?from=shortcut`（空间 id 与目标一致），页面显示空间名「T4界面空间…」与该空间的页面列表（可见「界面页A」）。 |
| **AC-9** | 达成 | 界面观察：经快捷方式跳转的地址栏为 `…/pages/C5z0U2vAwF6XFSMyObavfT/…?from=shortcut`（含 `from=shortcut`）；改从空间目录树 `a.tree-link` 手动打开同一篇，地址为 `…/pages/924HGcAAqJuAhGQp0xtKj2/…`（**不含**该参数）。链接 `href` 实测 `/pages/<publicKey>/<slug>?from=shortcut`。 |
| **AC-10** | 达成 | 界面观察：文章条目 `innerText` 实测 `"📄\n界面页A\n🧪\nT4界面空间35097"`——含文章图标（`.page-icon`）、标题、空间图标（`.shortcut-space-icon`）与空间名；空间条目显示空间图标与空间名。 |
| **AC-11** | 达成 | 接口+界面双重取证：文章软删除后 `GET /api/shortcuts` 该条目仍在，`status="deleted"`；界面条目文本实测 `"📄\n界面页A\n本文档已被删除"`，该条目**不是链接**（`a.shortcut-main` 计数为 0），点击标题后 URL 未变化（无跳转）。 |
| **AC-12** | 达成 | 接口+界面双重取证：恢复后 `status` 回到 `"ok"`；界面条目文本变为 `"📄\n界面页A\n🧪\nT4界面空间35097"`（不再有「本文档已被删除」），且重新渲染为 `a.shortcut-main` 可点击链接。 |
| **AC-13** | 达成 | 接口+界面双重取证：editor 固定私有空间内的文章后，admin 移除其成员资格 → editor 的 `GET /api/shortcuts` 条目**仍全部保留**（文章条目与空间条目 `status` 均为 `"forbidden"`）；界面条目文本实测 `"📄\n界面页B\n无权限"`，无 `a.shortcut-main`（不可点击），点击不跳转。**接口响应字段集实测为** `["id","targetType","targetId","targetKey","title","icon","spaceId","spaceName","spaceIcon","position","status","createdAt"]`——**不含 `content` / `plainText` / 任何正文字段**。 |
| **AC-14** | 达成 | 接口+界面双重取证：以 space 内 `role='reader'` 的成员固定文章 → 201；固定前后 `GET /api/spaces/{id}/members` 完全一致，页面 `{title,revision,content}` 完全一致（未写入空间任何数据）；该成员侧边栏出现该条目，`status="ok"`。 |
| **AC-15** | 达成 | 接口+界面双重取证：以对空间 4（private，非成员）无权的 editor 固定 `pageId=12` → **403**，响应体 `{"error":"你无权访问该目标"}`（含 `error` 字段）；固定空间 4 → **403** 且同样含 `error`；两次拒绝后 editor 的 `GET /api/shortcuts` 条目数仍为 **0**（侧边栏不出现新条目），界面弹出 error toast。 |
| **AC-16** | 达成 | 接口+界面双重取证：admin 固定 2 条、editor 固定 1 条；editor 的 `GET /api/shortcuts` 数组中**不含** admin 的目标（断言 `!ed.some(x=>x.targetId===1)` 通过），editor 仅见自己 1 条，reader 见 0 条。界面：editor 侧边栏无「快捷方式」分区（`.shortcut-section` 计数 0），`aside.sidebar` 全文不含 admin 的条目标题；editor 自己固定后侧边栏仅出现自己的 1 条。 |
| **AC-17** | 达成 | 接口取证：对同一目标连续固定两次 → 第一次 **201**，第二次 **200** 且响应体 `"created":false`；`GET /api/shortcuts` 中该目标仅 **1** 个元素。 |

### 3.2 P1 功能（F-10 ~ F-12）

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **AC-18** | 达成 | 接口+界面双重取证：空分区下依次固定 A、B、C → 服务端 `GET /api/shortcuts` 标题序为 `["终检A","终检B","终检C"]`；侧边栏 `.shortcut-title` 自上而下实测同为 `["终检A","终检B","终检C"]`，界面序与服务端序一致。 |
| **AC-19** | 达成 | 界面+接口双重取证：用 Playwright `dragTo` 把第 2 项拖到第 1 项上方 → 侧边栏顺序实测由 `["界面页A","T4界面空间…"]` 变为 `["T4界面空间…","界面页A"]`（事件序列实测 `dragstart→dragover→drop→dragend`）；**刷新后顺序不变**，且 `GET /api/shortcuts` 的 `position` 被重写为 `0..n-1`，服务端顺序与界面顺序一致。 |
| **AC-20** | 达成 | 接口+界面双重取证：固定 20 条后侧边栏实测 20 条；再点空间 hover 的「添加到快捷方式」→ 界面 toast 实测 **「快捷方式数量已达上限（20）」**；接口返回 **400**、`error` 字段为「快捷方式数量已达上限（20）」；随后 `GET /api/shortcuts` 长度仍为 **20**，且 20 个目标 id 去重后仍为 20（原条目一条不少）。 |
| **AC-21** | 达成 | 跨标签页实测（`focus-test.mjs`）：标签页 A 固定后向标签页 B 派发 `focus` 事件，B 的侧边栏在 **110 ms** 内出现该条目（≪ 5 s），并观测到 B 侧发出 **1 次** `GET /api/shortcuts`（确认是应用自身监听器触发，非偶然刷新）。 |
| **AC-22** | 达成 | 跨标签页实测：标签页 A 移除后向标签页 B 派发 `focus` 事件，B 的侧边栏在 **107 ms** 内该条目消失（≪ 5 s）。 |
| **AC-23** | 达成 | 接口+界面双重取证：把已固定的页面改名为「T4页A改名」→ 快捷方式条目标题同步变为「T4页A改名」；再用 `POST /api/pages/{id}/move` 移到「团队手册」→ 条目的 `spaceName` 同步变为「团队手册」、`spaceId` 同步变为 1。条目记录本身（指向同一 `pages.id`）不变。 |

### 3.3 P2 功能（F-13 / F-14）

| 编号 | 判定 | 核对方式与证据 |
| --- | --- | --- |
| **AC-24** | 达成 | **已实现，无需顺延**。界面观察：分区同时含有效与失效条目时出现 `button[title="清理失效条目"]`（可见）；点击后分区由 `["T4界面空间…","界面页A","界面页C"]` 变为 `["T4界面空间…","界面页A"]`——失效条目（界面页C，已软删除）消失，有效条目全部保留。接口层同样验证：仅移除 `status != "ok"` 的条目，其余保留。 |
| **AC-25** | 达成 | **已实现，无需顺延**。界面观察：点 `button[title="移到最前"]` → 顺序由 `["T4界面空间…","界面页A"]` 变为 `["界面页A","T4界面空间…"]`；**刷新后仍在首位**。 |

---

## 4. 三条安全相关 AC 的重点结论

| AC | 结论 | 关键证据 |
| --- | --- | --- |
| **AC-13** | 达标 | 失去权限后条目**保留**在分区（不是消失），标记「无权限」且**不是链接**、点击不跳转。接口响应字段集实测仅 12 个展示字段，**无 `content`、无 `plainText`**——被回收的条目不会通过接口泄露正文。实现上由 `SpaceAccess.VISIBLE` 谓词实时判定，非快照。 |
| **AC-15** | 达标 | 对无权目标固定**一律 403**，响应体为 `{"error":"你无权访问该目标"}`（`error` 字段存在）。且拒绝后**不产生任何记录**（editor 条目数仍为 0），侧边栏不出现新条目，界面给出失败提示。 |
| **AC-16** | 达标 | `GET /api/shortcuts` 的 SQL 为 `WHERE user_id=?`（当前会话用户），接口**不接受** `userId` 入参；实测 editor 响应数组不含 admin 的任何目标。另经查证 `POST /api/shortcuts`、`DELETE /api/shortcuts/{id}`、`PUT /api/shortcuts/order` 三者均以会话用户为作用域，删除他人条目返回 **404「快捷方式不存在」**（不泄露该 id 是否存在），排序接口传入他人 id 返回 **400「包含不属于当前用户的快捷方式」**。 |

---

## 5. PRD 第 7 节「边界与异常」（E-1 ~ E-12）核对

| 编号 | 判定 | 说明 |
| --- | --- | --- |
| E-1 软删除 | 达标 | 见 AC-11 / AC-12：条目保留、标「本文档已被删除」、不可点击、不返回正文；恢复后自动恢复可用。 |
| E-2 彻底删除/空间删除 | 达标 | `shortcuts` 表按 PRD 6.1 建表，`page_id`/`space_id` 均为 `ON DELETE CASCADE`；软删除只置 `pages.deleted_at`，不触发级联，与 E-1 的「保留」语义正确区分。 |
| E-3 失去访问权限 | 达标 | 见 AC-13：保留 + 标「无权限」+ 不可点击 + 不返回正文；未做自动清理，也未实现「申请权限」流程（符合本轮不做的约定）。 |
| E-4 只读角色 | 达标 | 见 AC-14：只读成员可固定，固定不需要目标空间的编辑权限，不写入空间任何数据。 |
| E-5 重复固定 | 达标 | 见 AC-17：幂等，返回既有条目并带 `created:false`；前端据此提示「已在快捷方式中」而非「已添加」。 |
| **E-6 数量超上限** | **部分达成（与 PRD 自相矛盾，见 §8.1）** | 主行为达标：拒绝新增、提示「快捷方式数量已达上限（20）」、既有条目不受影响。**未**实现「前端在分区达到上限时隐藏添加入口或禁用之」——`stores/shortcuts.ts` 导出了 `full` 计算属性但无任何组件消费它（实测 `rg` 确认无引用），达到上限时入口仍可点击。 |
| E-7 并发多标签页 | 达标 | 增删幂等（AC-17）；排序为整体覆盖（`PUT /api/shortcuts/order` 按下标重写 `position`），last-write-wins，与 PRD 一致。 |
| E-8 改名/移动 | 达标 | 见 AC-23：展示信息跟随更新，快捷方式记录本身不变。 |
| E-9 他人删除目标 | 达标 | 条目保留占位；其他用户因个人维度隔离本就看不到该条目（与 AC-16 一致）。 |
| E-10 未登录/会话过期 | 达标 | `GET /api/shortcuts` 未登录实测 **401**（`{"error":"请先登录"}`），沿用既有 `AuthInterceptor` 行为。 |
| E-11 请求体非法 | 达标 | 实测全部返回 400 且含 `error` 字段：非法 `targetType` → 「参数无效」；`targetId=0` / `-5` / 缺省 / 非数字 → 「参数无效」；目标不存在 → **404**「快捷方式目标不存在」；目标已软删除 → **400**「目标已被删除，无法固定」。均不产生数据写入。 |
| E-12 条目数为 0 | 达标 | 见 AC-2：分区整体不渲染，无空标题、无占位文案。 |

---

## 6. 功能清单 F-1 ~ F-14 覆盖情况

| 功能 | 优先级 | 状态 | 落地位置 |
| --- | --- | --- | --- |
| F-1 侧边栏快捷方式分区（空态隐藏） | P0 | 已实现 | `web/src/components/ShortcutSection.vue`、`AppShell.vue` |
| F-2 文章 `···` 菜单「添加到快捷方式」 | P0 | 已实现 | `web/src/views/PageView.vue` |
| F-3 空间 hover 菜单「添加到快捷方式」 | P0 | 已实现 | `web/src/components/AppShell.vue` |
| F-4 显式移除 | P0 | 已实现 | `ShortcutSection.vue` + `DELETE /api/shortcuts/{id}` |
| F-5 点击跳转（阅读态 / 空间首页） | P0 | 已实现 | `ShortcutSection.vue` `targetOf()` |
| F-6 权限跟随目标 | P0 | 已实现 | `ShortcutService`（复用 `SpaceAccess`） |
| F-7 失效占位（软删除保留） | P0 | 已实现 | `ShortcutService.list()` + `ShortcutSection.vue` |
| F-8 个人维度隔离 | P0 | 已实现 | `ShortcutService`（全部接口以会话用户为作用域） |
| F-9 条目展示（图标/标题/所属空间） | P0 | 已实现 | `ShortcutSection.vue` + `types.ts` `Shortcut` |
| F-10 显式顺序（追加末尾 + 拖拽） | P1 | 已实现 | `ShortcutSection.vue` + `PUT /api/shortcuts/order` |
| F-11 数量上限 20 | P1 | 已实现 | `ShortcutService.MAX_ITEMS = 20` |
| F-12 刷新 / 多标签页一致性 | P1 | 已实现 | `AppShell.vue`（focus + visibilitychange + 10 s 轮询兜底） |
| F-13 清理失效条目 | P2 | 已实现 | `ShortcutSection.vue` `clearInvalid()` |
| F-14 移到最前 | P2 | 已实现 | `ShortcutSection.vue` `moveToFront()` + store `moveToFront()` |

**P0（F-1~F-9）9/9 已实现；P1（F-10~F-12）3/3 已实现；P2（F-13/F-14）2/2 已实现。F-14 虽为 P2，仍提供了独立按钮与独立的 store 方法，未与拖拽排序混为一谈。**

---

## 7. 构建与交付物核对

| 核对项 | 结果 | 证据 |
| --- | --- | --- |
| `web/` `npm run typecheck` | 通过 | `vue-tsc --noEmit` 退出码 **0**（无输出）。 |
| `web/` `npm run build` | 通过 | 退出码 **0**，`✓ built in 761ms`（仅有 chunk 体积告警，与本轮无关）。 |
| `mvn compile` | 通过 | `BUILD SUCCESS`，退出码 **0**。 |
| 已提交到 `feature/shortcuts` | 是 | `7fca24e feat: 侧边栏快捷方式固定文章与空间`（中文提交信息）。 |
| 未 push | 是 | `git branch -r` 中不存在 `feature/shortcuts`；远端仅有 `main/master` 及 5 条历史 feature 分支。 |
| 未合并 master | 是 | `git branch -a --contains 7fca24e` 仅返回 `feature/shortcuts`；master 的 HEAD 为 `7bb9c18`。 |
| 未改 `web/src/editor/BlockEditor.vue`、`web/src/styles/editor.css` | 是 | `git show --name-only 7fca24e` 的 10 个文件中不含这两个文件。 |
| 未改 `docs/PRD/shortcuts.md`、`docs/research/` | 是 | 同上；`docs/PRD/shortcuts.md` 与 `docs/research/` 在工作区中为**未跟踪**状态（PRD 文档本身未纳入该提交，PRD 第 2 节约定「交付时由 Janus 统一提交」）。 |
| 未改 `docs/ROADMAP.md` | **该提交未改；但工作区存在未提交改动** | 见 §8.3。 |
| PRD 已发布到知序空间 4 | 是 | page **id=149**，publicId **`FKPb5rhiLOfOMVT5RTcH2y`**，标题「快捷方式 · 产品方案与验收标准」，**revision=3**，正文 36004 字符，含「功能清单 / 验收标准 / 接口约定」等章节与 AC-25、F-14 编号；再次 GET 可完整读回。 |
| page 12 / page 13 未被修改 | 是 | page 12「更新计划」revision=64、updatedAt=2026-12-06T13:52；page 13「更新日志」revision=63、updatedAt=2026-12-06T13:50——均早于本轮实现时间（12-07 01:2x），未被触碰。 |
| **本次验证未修改任何实现代码** | 是 | `git status --porcelain` 在验证前后完全一致：`M docs/ROADMAP.md`、`?? docs/PRD/`、`?? docs/research/`。`src/` 与 `web/` 下**零改动**（`git diff HEAD -- src/ web/` 为空，`git status --porcelain src/ web/` 为空）。本报告是唯一新增文件。 |

---

## 8. 发现但不在 PRD 范围内的问题

均**不阻断**交付。

### 8.1 PRD 自身 E-6 与 AC-20 口径冲突，实现满足了 AC-20、未满足 E-6 的次要条款

- **事实**：`docs/PRD/shortcuts.md` §7 的 E-6 写「前端在分区达到上限时**隐藏**添加入口或禁用之」；§5.2 的 AC-20 写「已固定 20 条后，再固定第 21 条：请求被拒绝，界面提示「快捷方式数量已达上限（20）」」。两者不能同时满足：入口被禁用后用户无法触发第 21 次固定，也就看不到该提示。
- **实现的选择**：保留入口可用，让服务端 400 原文冒泡成 toast。`stores/shortcuts.ts` 有 `full` 计算属性（`items.length >= MAX_SHORTCUTS`）但**无任何组件引用**（`rg` 实测），即入口未被禁用/隐藏。
- **判定**：AC-20 达标；E-6 的主行为（拒绝 + 提示 + 不影响既有条目）达标，仅「隐藏/禁用入口」这一 UI 卫生条款未做。T3 已在交付说明中披露该取舍，处理方式合理。
- **建议**：这是 PRD 文本问题而非实现问题，请负责人修订 §7 E-6 的措辞（例如「入口保持可用，失败时以 toast 提示上限」），使 PRD 内部自洽。

### 8.2 10 秒轮询兜底在「并排双窗口」场景下超出 AC-21/AC-22 的 5 秒时限

- **事实**：`AppShell.vue` 除 focus / visibilitychange 刷新外，另有 `setInterval(..., 10_000)` 的轮询兜底。
- **实测**：焦点路径 **110 ms**（AC-21）/ **107 ms**（AC-22），远优于 5 s；但在**完全没有焦点事件**的并排窗口场景下，实测同步耗时 **8775 ms**（≈9 s）。
- **判定**：AC-21/AC-22 的场景明确写「切换到标签页 B（使 B 获得焦点）」，焦点路径达标，故不判未达成。但并排双窗口这一 PRD 明确点名的场景（E-7）只能靠轮询，延迟可达 ~10 s，超出 AC 的 5 s 字面要求。
- **建议**：若要覆盖并排窗口场景的 5 s 时限，可把轮询间隔降到 5 s 以内，或改为「可见且无操作」时才轮询（降低请求量）。当前用户量下 10 s 无压力。

### 8.3 `docs/ROADMAP.md` 在工作区存在未提交改动，且含「快捷方式（开发中）」表述

- **事实**：工作区中 `docs/ROADMAP.md` 相对 HEAD 为 modified，内容是一份**跨多次迭代的累计更新**（回收站、通知中心、实时协作均标记为已交付，新增「画板 V1」等），其中「快捷方式」一行被改为「**快捷方式（开发中）**」。
- **归因**：该改动**不在** `7fca24e` 提交内（该提交只含 10 个 `src/`/`web/` 文件），且内容覆盖了本轮之前已交付的多个功能，形态上更像**迭代启动时由负责人/产品侧写入**的工作区状态，而非 T3 在实现期间产生。Git 无法进一步区分（改动未提交）。
- **判定**：**不计入 T3 的实现缺陷**，但请负责人注意：T3 完成后 ROADMAP 仍停留在「快捷方式（开发中）」，未更新为「已交付」，且该文件始终未提交。
- **建议**：负责人回填 ROADMAP 与知识库「更新计划 / 更新日志」时一并处理。

### 8.4 PRD 文档本身（`docs/PRD/shortcuts.md`）仍未纳入任何提交

- **事实**：`docs/PRD/shortcuts.md` 与 `docs/research/` 均为**未跟踪**状态，不在 `7fca24e` 内。
- **归因**：PRD 第 2 节写明「不切换分支；交付时由 Janus 统一提交」，故属预期流程，非 T3 违约。
- **建议**：负责人统一提交时把 `docs/PRD/`、`docs/research/` 一并纳入版本库，避免 PRD 只存在于工作区。

### 8.5 其他

- **知识库页面与仓库版 PRD 的章节号不一致**：知识库页（page 149）按 T3 说明把 PRD 的编号式标题（1. 目标与非目标、附录 A 等）改成了名称式标题并改写了正文交叉引用，仓库版 `docs/PRD/shortcuts.md` 仍保留原始编号。属**有意的体例对齐**，非缺陷；但两处交叉引用今后需同步维护。
- **测试遗留数据（已清理）**：验证期间在 `zhixu_kb` 中创建的空间与页面已全部删除，`shortcuts` 表清空，我产生的那条 `notifications` 记录（id=36）已删除，`notifications` 最大 id 恢复为 34。**注意**：`空间 2` 中存在若干名为「待清理的快捷方式」的**已软删除页面**（id=134/138/143/152），系 T3 验证 E-2 级联行为时留下的测试数据——它们在回收站里显示为「待清理的快捷方式」，容易被误读为界面文案。建议清理。

---

## 9. 验证脚本自身的两处 FAIL（非实现缺陷）

为免误读，明确记录：

1. `api-test.mjs`：`FAIL | AC-13 条目仍然保留 | expected=3 actual=4`。**我的期望值写错**：该断言点 editor 已有 3 个文章条目 + 1 个空间条目 = 4 条，实现正确保留了全部 4 条。同批次断言「全部条目都标记为 forbidden」**通过**（实测 `[["T4页B","forbidden"],["T4页A","forbidden"],["T4页C","forbidden"],["T4验收空间…","forbidden"]]`），证明保留语义正确。
2. `ui-test.mjs`：`FAIL | 软删除目标固定文案 | expected="目标已被删除，无法固定" actual="快捷方式数量已达上限（20）"`。**我的脚本顺序写错**：该断言在把 admin 填满 20 条之后才执行，先命中了上限检查。同一语义在 `api-test.mjs` 中以干净状态单独验证**通过**（400 +「目标已被删除，无法固定」）。

---

## 10. 既有功能回归抽查（6 条，均不在快捷方式范围内）

统一在真实浏览器中操作，并同时用接口断言状态，脚本 `/tmp/t4/regress-test.mjs`，**PASS=18 / FAIL=0**。

| 功能 | 核对方式 | 结果 |
| --- | --- | --- |
| **收藏** | 在文章 `···` 菜单点「收藏」→ `GET /api/home/favorites` 实测含该页 → 菜单项变为「取消收藏」→ 首页「我的收藏」标签页实测渲染出该页（`📄 回归页… / 🧪 T4回归源空间 / 刚刚`） | 未破坏（3/3） |
| **通知中心** | editor 在另一空间的文章中发带 `mentions:[1]` 的评论 → 侧边栏「通知」打开后实测面板显示「1 条未读 / 全部标为已读 / 林编辑 在《目标页…》的评论中 @ 了你」→ 点「全部标为已读」→ 面板变为「全部已读」 | 未破坏（3/3） |
| **回收站** | `DELETE /api/pages/{id}` 后侧边栏「回收站」实测列出该页（含空间名、删除人、删除时间）→ 点「恢复」→ 该页从回收站列表消失 | 未破坏（3/3） |
| **全局搜索** | 点侧边栏「搜索」→ 输入唯一关键词 → `.search-hit` 实测命中 `["📄回归页…","📄目标页…"]`（命中标题与正文两个页面） | 未破坏（1/1） |
| **空间目录树（拖拽/移动）** | 在源空间目录树中把页面行拖到侧边栏目标空间条目 → 弹出「确认跨空间移动」模态 → 点「确认移动」→ `GET /api/pages/{id}` 实测 `spaceId` 已变为目标空间 id，toast 实测「文章及其子页面已移动到目标空间」 | 未破坏（4/4） |
| **评论** | 打开文章 → 「全文评论」区输入框填入内容 → 点「发送」→ `GET /api/pages/{id}/comments` 实测含新评论 → 评论区 DOM 实测显示该评论正文 | 未破坏（3/3） |

**附加**：全流程无 4xx/5xx 请求；唯一的控制台 404 经定位为 `http://localhost:5174/favicon.ico`（应用无 favicon，属既有开发态现象，与本轮无关）。

---

## 11. 复现方式

```bash
# 后端（改动后端代码需重启）
lsof -ti tcp:8766 | xargs kill
KB_PORT=8766 KB_DB_URL='jdbc:mysql://127.0.0.1:3307/zhixu_kb?createDatabaseIfNotExist=true&characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true' \
KB_DB_USER=root KB_DB_PASSWORD=root mvn spring-boot:run

# 前端（已在 5174 运行，KB_API_TARGET 指向 8766）
cd web && npm run dev -- --port 5174

# 验证脚本
node /tmp/t4/api-test.mjs     # 接口层
node /tmp/t4/ui-test.mjs      # 界面层
node /tmp/t4/focus-test.mjs   # 跨标签页同步
node /tmp/t4/regress-test.mjs # 既有功能回归
node /tmp/t4/final-check.mjs  # 界面侧补充
```

---

## 12. 假设与限制

1. **跨标签页焦点路径的取证方式**：Playwright 的 `bringToFront()` 不触发真实的 `focus` / `visibilitychange`（本次实测 headless 与 headed 两种模式下均如此，两个页面的 `visibilityState` 同时为 `visible`）。因此 AC-21/AC-22 采用**向同一监听器派发同类型真实事件**的方式验证，事件处理器、网络调用与 DOM 更新均为应用自身真实代码路径（非 mock）。轮询兜底路径则完全未经合成事件，实测 8775 ms 同步。
2. **AC-18 的「空分区状态」** 指账号在该空间下尚无任何固定项；测试使用新建的独立空间保证了这一前置条件。
3. **AC-14 的「不修改空间设置」** 通过 `GET /api/spaces/{id}/members` 与 `GET /api/pages/{id}` 的前后快照比对推断（知序当前无「空间设置」独立接口，可见配置项为 visibility/icon/name，见 `SpaceController.update`）。
4. **AC-6 的「协作者权限列表不变」** 采用 `GET /api/spaces/{id}/members` 前后逐字节比对。
5. 本次验证**未**对 `SC-1~SC-5`（上线后 30 天观察类指标）作判定——它们需要真实流量与时间窗口，不属于本轮验收范围。

---

## 13. 本验收记录的发布位置

本文件已发布到知序知识库**空间 4「知序迭代」**：

| 项 | 值 |
| --- | --- |
| 页面标题 | 快捷方式 · 验收记录 |
| page id | **259** |
| publicId | **CpDw357ba4Q29zl9adhFAx** |
| 空间 | 4（知序迭代，private） |
| 写入过程 | 创建（revision 1）→ 首次 `PUT` 写正文（revision 2）→ 补写本节（revision 3）→ 表格列宽修正（revision 4） |
| 写入后 revision | **4** |
| 正文长度 | 约 32 KB，11 张表，渲染正常（已用浏览器截图复核，目录自动生成） |
| 表格列宽 | 表格的 `col` 元素带 `style`，而 `HtmlSanitizer` 只允许 `th`/`td` 上的 `colwidth` 属性；因此本报告在每个 `th`/`td` 上写入逗号分隔的像素列宽（`colwidth="90,58,572"`），Tiptap 解析后按 `colwidth[j]` 还原各列宽度，避免 `table-layout: fixed` 下长文本列被挤成窄条 |

写入使用 `PUT /api/pages/{id}` + 最新 `revision` + `echoContent:false`，未发生 409；**未触碰 page 12 / page 13**，未改动 T3 发布的 page 149（「快捷方式 · 产品方案与验收标准」，revision 仍为 3）。
