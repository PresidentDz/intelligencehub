# 迭代 2 剩余 4 个阻断项：修复方案与优先级

> 性质：**方案文档，只做诊断与拆解，不含任何修复**。本轮未改源码 / PRD / artifacts，未 commit、未切分支。
> 依据：`docs/PRD/board.md` §11.8（最终判定「不可发布」）、`artifacts/d1v-final3/README.md`、`artifacts/d1v-final3/logs/reg-final-c.log`、`reg-b6.log` 与对应 `payloads/`。
> 代码基线：detached HEAD `72b850a` + 工作区未提交改动；本文引用的文件哈希（与 `logs/src-sha-start.txt` 一致）：`BoardStage.vue 660f7e1c…`、`boardInteraction.ts 1b78f30c…`、`BoardEditor.vue ab6c4ff2…`、`BoardCopyPaste.ts eff51e40…`、`boardOps.ts afecafab…`、`stores/board.ts 342c6883…`。若修复开始前这些文件哈希已变，行号以函数名为准重新定位。
> 范围：AC-23、AC-16、AC-29（修订口径）、AC-32 四项阻断；R1、R2 只记录归属，不在本轮。

## 0. 结论先行

| 顺序 | 阻断项 | 一句话根因 | 主要改动面 | 量级 |
| --- | --- | --- | --- | --- |
| 1 | AC-32 界面解锁入口 | 锁定对象按下即返回 `kind:'none'`，Selection 永不包含它；锁定按钮 `:disabled="!singleSelected"`，于是界面无入口 | `BoardEditor.vue`（+ 小改 `boardInteraction.ts` 的选中语义） | 小 |
| 2 | AC-23 重做换 id | `redo` 画回对象时把原行号换成新 client id，重做 op 仍是 `insert`；撤销没有真正删除行（可原地恢复），但重做选了「新行」而非「恢复同一行」 | `stores/board.ts`（redo/undo 逆运算）+ `boardOps.ts`（恢复 wire 标识）+ `BoardCollabService.java`（按原行号已删则恢复） | 中 |
| 3 | AC-29 修订口径（连线进组） | 选择只取「最外层组」；画线后连线处于选中态时按 Ctrl+G，组只含两个 shape，连线被直接丢弃；粘贴只复制「组内的连线」，所以副本无连线 | `BoardEditor.vue`（`groupSelection`）+ 可能 `boardInteraction.ts`（连线是否随组选中）+ `stores/board.ts`（`groupNodes`） | 中 |
| 4 | AC-16 解组撤销 | 撤销 `ungroup` 时先 `insert` 组行（新行号）再 `group`；但后端 `board_nodes` 无删除墓碑，重做/撤销序列可让该 insert 永久 4xx，`settle` 超时后一次 Ctrl+Z 静默无效。另外 `predict` 用 `parentId>0` 直接当新行号写，前端也会提前出现悬挂父引用 | `stores/board.ts`（inverse/predict/flush 失败处理）+ 后端（墓碑或「恢复原行」语义，二者与 AC-23 共用） | 中偏大 |

**为什么这个顺序**：AC-32 只动编辑器状态与一个按钮，和其余三项无数据交叉，最安全、最快；AC-23 与 AC-16 的「恢复被删对象」共用同一套后端语义（建议 AC-23 先做并落地该语义，AC-16 直接复用，但 AC-16 排在 AC-29 之后是因为它还依赖「连线是组成员」这一成员概念，而 AC-29 恰好会改 `groupNodes` 成员计算）；AC-29 改编组入口与 `groupNodes`，会触碰 AC-16 的成员集合与撤销数据，先改 AC-29 后再做 AC-16 可少改一遍。若 AC-16 的 4xx 根因想在 AC-29 前先确认，可以只做一个**只读探针**（不改代码）。

## 1. AC-32 界面可达解锁入口

### 证据
- `logs/reg-final-c.log`：锁定后 `data.locked=true`、刷新保持、点击 `n=0`、拖动 0 op（判定逻辑 PASS）；`Ctrl+L` 对未选中锁定对象无效（`payloads/ac32-ctrlL.json` 仍 `locked:true`）；只有 `updateData{locked:false}` API 能解锁（`ac32-api-unlock.json`）。
- PRD §11.8 / §11.8.5-4 / R3-5：**锁定判定不改**，只补「选中面板/工具条恒显」的界面解锁入口；点击锁定对象即选中的改法需另行产品裁定（默认不做）。

### 根因（具体位置）
1. `web/src/board/boardInteraction.ts` `onNodePress`（约 605–622 行）：`if (node.data?.locked) { interaction.value = { kind: 'none' }; return }` —— 锁定对象在任何工具下都不进入选中流程（`selectableNode` / `setSelection` 都在此之后）。
2. `web/src/board/boardInteraction.ts` `selectableNode`（约 394–409 行）向上取最外层组；即使只改 1 中的分支，也需要决定「按下锁定成员时选中谁」（对象本身 vs 其组）。
3. `web/src/board/BoardEditor.vue` 工具栏锁定按钮（约 933–937 行）：`data-action="lock" :disabled="!singleSelected || !editable"`；`singleSelected`（约 323 行）要求 `selection.length===1`，而锁定对象永远不会进 selection → 按钮恒 disabled，形成死锁。
4. `toggleLock`（约 340–357 行）本身对 `selectedLocked` 已是「翻转」逻辑，选中锁定对象后可直接复用。
5. `Ctrl+L` 快捷键（约 751 行）走同一 `toggleLock()`，所以入口修好后快捷键对选中锁定对象自动生效；但「未选中」的锁定对象**仍不可用快捷键解锁**（除非另行实现「光标下取对象」，超出最小版本）。

### 最小修复思路（推荐「按下即选中锁定对象」）
- `onNodePress`：把 `locked` 分支提前到 `host.editable()`（只读板仍然不响应），但**只有** `host.tool()==='select' && !spaceDown` 且无 `shift` 时允许：`setSelection([node.localId])`（不经 `selectableNode` 向上，避免锁定成员所在组被选中后 `selectedGroupLocked && !selectedLocked` 触发的「组内有锁定对象」提示）→ `interaction = { kind:'none' }`（仍不移动）。其他工具、框选、Ctrl+A 保持现有排除。
- 不改 `moveOrigins`、`removeSelection`、`boxSelectable`、`selectAllObjects` 的锁定过滤；不改抽屉/预览 `BoardStage` 的判定。
- `BoardStage.vue` / `boardInteraction.ts` 顶部注释「锁定对象按下即选中以便解锁」本轮只有 `onNodePress` 真正实现，无需改渲染配置。

### 影响面（可能回归的 AC / 模块）
- AC-32 锁定判定：点不中框/手柄、拖不动、框选排除、Ctrl+A 排除、删除排除 —— 必须逐条重验（`reg-final-c.log` 同名段）。
- AC-33（只读/权限）与 F-25「只读用户不可解锁」：`host.editable()` 判断顺序要保持在最前。
- AC-16 组内锁定成员：点组内锁定成员会选中成员本身（离开组选中）——需产品确认这是否可接受（与「不改判定」口径一致：仍不可拖动/不可单独移动，只是可选）。
- AC-12 框选、AC-13 Shift 加选：Shift+点锁定对象建议保持「不加选」，避免绕开判定范围。
- `boardInteraction.test.ts` 若已有「locked press → kind none」断言需随新语义更新（仅测试）。

### 需要独立验证的场景
1. 新建 2 个对象，选中 A 点锁定 → A 行 `data.locked=true`；刷新后仍锁定。
2. 点 A：出现选框（或至少选中态），**无**缩放手柄，拖动 0 op、行不变。
3. 工具条按钮显示「解锁」且可点 → 点击后 `data.locked=false`、`updateData` 落在 A 行；刷新后解锁。
4. 再次锁定后用 `Ctrl/⌘+L`（A 处于选中态）解锁。
5. 只读用户打开同一板：按锁定对象不选中、按钮 disabled、快捷键无效。
6. 组内锁定成员：点它后按钮可用，`Ctrl+Shift+G` 解组的行为与现状一致（不得因锁定入口改动让解组失败）。

### 风险与未知
- 产品已明确「点击锁定对象即选中但不拖动」需另行裁定；本方案属于「为解锁而选中」，需在交付说明里写清楚并请产品确认（AC-32 原文只说「点击不出现选中框」，§11.4 修订后要求有入口，二者张力在此解决）。
- 工具条按钮目前只对「单选」生效；多选含锁定对象时如何解锁（批量）不在最小版本内，建议保持 disabled。

## 2. AC-23 重做换 id

### 证据
- `logs/reg-final-c.log`：`Ctrl+Z` 删行 PASS；`Ctrl+Shift+Z` 重做请求为 `insert`、库行 `387→388`（`payloads/ac23-redo.json`）；快捷键与 UI 重做按钮三路径一致（`probe-ac23.mjs`）。
- 产品口径（§11.8.5-1）：重做须重建**同一对象身份（不换 id）**，并重验「撤销→重做→刷新」。

### 根因（具体位置）
1. **身份改写**：`web/src/stores/board.ts` `predict()` 的 insert 分支（约 1903–1973 行），`back`（重做）分支约 1922–1930 行：`reserved = newClientNodeId()`，接着 `payloadNode.id = reserved; copy.id = 0; op.prior = {...prior, replay: true}` —— 重做永远按新行插入。
2. `web/src/stores/board.ts` `redoStep()`（约 2075–2115 行）：撤销新建时的 inverse 是 `removeOp`（`inverseOpOf` insert 分支，约 1806–1824 行），重做直接把原 `insert` step 再 `replay`。
3. `web/src/board/boardOps.ts` `restoreWireOps`（约 276–501 行，核心约 463–500 行）：恢复统一经 `node.id = freshClientNodeId(node.id)`，注释明确「Every restored object is a new row」；而 `insertOp`（约 86–101 行）只在 `id >= 0` 时才换新 id。也就是说**前端已有「保留已有行号」的插入路径（`insertOp` 带负 id），后端却仍按自增分配**，恢复路径没有用它。
4. **数据库无法回填指定行号**：`src/main/resources/schema.sql:280` `board_nodes.id INT AUTO_INCREMENT`；`src/main/java/com/zhixu/kb/board/BoardService.java` `insertNode`（约 188–220 行）只做 `Db.insert` 自增，忽略客户端正向 id。`payloads/ac23-redo.json` 证明撤销后的 `387` 行已不存在，重做落 `388`。
5. **刷新后的退化**：`web/src/board/BoardCopyPaste.ts` / `web/src/board/boardModel.ts` `nodeFromServer`（约 733 行）把行 id 派生为 `srv<row>`；`stores/board.ts` `reload()`（约 469 行起）重建 nodes 与 `serverIds`，但 `historyOf(doc)` 只以 boardId 为键、保存的是 raw step。刷新后若原行仍在（同一行方案），重做恢复 `srv387` 即可；若按新行方案，刷新后只能靠 step.copies 里的旧行号去命中——这也是为什么「撤销不真删」必须成为设计的一部分，而不是偶然。

### 最小修复思路（推荐：同一行原地恢复）
1. 新建对象撤销：撤销时**不删行**，只把行标记为「已撤销」；后端新增可恢复标记（推荐复用 `data` JSON 加保留键，或在 `board_nodes` 增加 `deleted_at` 列——见风险）。wire 请求形如 `updateData` 或新 op `hide`/`restore`，带上预期行号。
2. 重做：对「insert step 的撤销」重做时发送「恢复原行」op（同一 `id`），而不是 `insert`；`predict` 去掉 `back` 分支里改写 `reserved`/`payload.id` 的逻辑，恢复时保留 step 的原始 `serverId`。
3. 若坚持「撤销=真删」：需要后端支持按显式 id 恢复（如 `board_nodes` 加 `deleted_at` 软删 + `insert` 允许指定已删除 id，或加 `restore` op），并处理 FK `board_nodes_parent`（schemas 299 行）对组/连线父引用的影响；成本更高，不推荐。
4. 兜底（必须）：若恢复原行失败（行被他人 purge / 被另一个客户端占用），退回「新行恢复」，但**在 UI 明确提示身份已变**，并且不得静默 200。
5. 撤销后刷新、刷新后重做：step 中保留 `serverId`（现有 `HistoryStep.copies` 已有 `serverId`），`reload` 时若 `srv<row>` 不存在且步骤标记为「已撤销待恢复」，允许重做时按原行号恢复。

### 影响面
- AC-23 撤销 / 重做 / 刷新、UI 重做按钮与快捷键同路径（`BoardEditor.vue` `undo`/`redo` 约 668–680 行，`onKeyDown` 的 `Ctrl+Z`/`Ctrl+Y` 约 721–733 行）。
- AC-16（解组撤销同样走恢复）、复制粘贴（`restore` 路径）、删除撤销（`inverseOpOf` remove 分支，约 1816–1830 行）、R3-6 purge（恢复标记的清理）、导出（`BoardExport.ts` 是否读已撤销行）。
- 协作：其他成员刷新时不应看到「已撤销待恢复」对象；`reload` 必须过滤或同步该标记。
- `boardOps.test.ts`（`insertOp` / `restoreWireOps` 的 id 语义）、`boardHistory.test.ts`（insert 撤销逆运算）。

### 需要独立验证的场景
1. 新建 A → `Ctrl+Z` → 库 `board_nodes` 行仍是原 id（若采用软删，检查可见性过滤）→ `Ctrl+Shift+Z` → 仍是**同一 id**，位置/尺寸/z/样式一致。
2. 撤销后刷新 → 重做 → 刷新：id 仍不变。
3. 三个路径同测：快捷键、UI 重做按钮、`Ctrl+Y`。
4. 新建 → 撤销 → **再新建/编辑其他对象**（redo 栈被清空）→ 刷新：被撤销对象不得“复活”。
5. 新建组 + 成员 → 撤销 → 重做：组与成员都恢复同一 id，parent 链正确。
6. 新建 → 撤销 → 另一客户端 purge 页面 → 重新打开：不得出现悬挂/复活。
7. 刷新后（同一浏览器 tab 重新加载）先重做一次再刷新，id 与第一段一致（覆盖“刷新退化”）。

### 风险与未知
- 软删标记放在 `data` 里会让「所有读取路径」都需要过滤（导出、快照、复制、协作 broadcast），漏一处就出现幽灵对象；放列里则要改 schema/迁移。二者都需产品/架构确认，属于本项最大决策点。
- 数据库自增主键不能“补号”；若坚持真删，只能让 `insert` 接受显式 id（MySQL 允许指定 AUTO_INCREMENT 值）并保证不冲突——需要确认部署库版本与 `InnoDB` 行为（本地已知 MySQL 系列，见 `data/` 启动脚本；未在本轮复核）。
- 与“他人同时创建对象”并发时，恢复原 id 与对方新行 id 不会冲突（自增值递增），但恢复标记属协作事件，需要 `BoardCollabService` 广播，否则他人画布不刷新。

## 3. AC-29 修订口径：A+B+连线编组→复制，副本连线随组

### 证据
- `logs/reg-b6.log`、`payloads/a29b6-group-wire.json`：`Ctrl+G` 实际 wire 为 `insert group` + `group{memberIds:[398,399]}`，**没有** 400 号连线的 `ungroup/group`。
- `payloads/a29b6-copy.json`：副本组 402 只有 403/404 两个 shape，没有副本连线；原连线仍在原件旁。
- PRD §5 AC-29 修订 + R3-4：A+B+连线编组 → Ctrl+C/V → 组/成员/连线完整、端点指向副本、+24、刷新保持、一次 Ctrl+Z。

### 根因（具体位置）
1. `web/src/board/BoardEditor.vue` `groupSelection()`（约 526–539 行）把 `selection.value` 原样交给 `bs.groupNodes`。画线后（`onCreateConnector`）连线处于选中态，但 Ctrl+G 时 `groupNodes` 的成员过滤（`web/src/stores/board.ts` `groupNodes` 约 1444–1464 行）只接受 `node.type !== 'group' && node.parentId == null`，**连线是 `connector` 且 `parentId==null`，按理应进组**；wire 里却没有 400——说明进入的是「只选中了 A、B」的路径：`boardInteraction.ts` `onNodePress` 对分组对象用 `selectableNode(node)`（约 394–409 行）向上取**最外层组**，Ctrl+G 的 `groupSelection` 也没有把「选中 shape 所属组内的连线」合并进来；而画线动作后的 selection 里可能只剩两端 shape（需在修复前用一个只读探针确认 `selectionText`，`a29b6-before-group.json` 里是「已选 2 个对象」）。所以：**选择模型没有“组内连线随组选中”的概念，编组入口也没有“把组内连线并入”的补充逻辑**。
2. `web/src/board/BoardCopyPaste.ts` `makeClipboard`（约 92–180 行）：复制时只有「**已经在组里**（`parentId` 指向组）的连线」会被 `parentRowOf`/`groupsOf` 带进来；连线此时 `parent=null`，所以复制不到，`planPaste`（约 198–270 行）也自然不会给它设副本 `groupSource`。
3. 后端 `BoardCollabService.java` group/ungroup 分支（约 288–352 行）**已经支持连线作为成员**（`memberIds` 负数解析成同批行、`reparent` 只校验 `parent_id` 存在且为 group），所以后端不需要改；问题完全在前端“谁进组、复制谁”。
4. 当前 `groupNodes` 用 `selectionBoxOf(..., objects)`（`boardModel.ts`）求并集框，连线并入后组框会包含线长；需要确认组的 `x/y/w/h` 口径（这与 R1 行框有关，但不改变端点绘制）。

### 最小修复思路
1. **进入组**：在 `groupNodes`（或 `groupSelection`）计算成员时，补一步「选择闭包」：在形状成员之外，把 `parentId == null`（顶层线——已属于其他组的线不得被拉走，否则会形成“一线两组”）且**两端 `fromNodeId`、`toNodeId` 都指向本组成员的连线**并入成员；同时把编辑器的 selection 扩展成同一集合（或让画线结束后的默认选中包含两端 + 新线）。最稳妥是把这段闭包放在 store 的 `groupNodes`，让工具栏、快捷键、测试共用一条路径。
2. **复制**：`makeClipboard` 的 picked 集合保持“组内连线才算”，因此在 1 之后无需改 `BoardCopyPaste.ts` 的复制逻辑；但要在 `groupSource` 计算里覆盖「连线的两端都在同一被选组内」的情况（`makeClipboard` 约 160–178 行）——连线属于组由 `parentId` 决定，复制计划里它作为 group 成员插入，副本 parent=副本组，`from/toNodeId` 走 `groupClientIdOf` 映射到副本成员（现有 `planPaste` 约 245–260 行已实现该映射，B2/B3 场景 `a29g-*.json` 证明）。
3. **一次撤销**：`enqueueOps`（`stores/board.ts` 约 739 行）把整次粘贴作为 `linkedStep`，无需改；但组内连线在编组时是否产生额外 step 需要看 1 的实现——若编组时对连线追加 `group`/`ungroup` op，必须并入 Ctrl+G 的那一个 step。
4. **兼容未编组的连线**：产品口径是“A+B+连线编组后复制”。单独选中 A/B（不带线）时 Ctrl+G **不**自动把线上的连线拉进组（避免改变既有行为），只有“线也在选择中”或“线两端都在选择内”时并入——后者正是 b6 场景。需要在交付说明中写清两条口径。

### 影响面
- AC-29（单对象 + 含组 + 连线）、F-22 粘贴偏移（+24）与置顶 zIndex（`pasteOrder`）。
- AC-16 解组：组内有连线时 `Ctrl+Shift+G` 解组需把成员（含线）全部 `parent=null`，后端 `ungroup` 已按 `memberIds` 处理；撤销 AC-16 的恢复组需带连线成员。
- AC-17 连线跟随 / 端点吸附：线的 `parent` 变化不应影响 `lineUpdatesOf`（它按端点行号找线，不按 parent），但要回归「组整体拖动时连线端点随成员移动」。
- 框选 / 组选中：`selectionBoxOf` 对组的并集若含连线，会改变组选中框尺寸（视觉）。
- `BoardCopyPaste.ts` 已有测试（`boardB.test.ts` 含组粘贴用例），需要补“线在组内”的断言。

### 需要独立验证的场景
1. A+B 画线 → `Ctrl/⌘+G`：wire 的 `memberIds` 含 3 个（A、B、线），库中 `parent` 链正确（线并进组）。
2. `Ctrl+C/V`：8 行新对象（组 + 2 shape + 线），副本组/成员/线 `parent` 链完整，线端点指向副本成员，坐标 +24，原件不变。
3. 刷新后 8 行保持、可整体拖动、连线跟随。
4. 一次 `Ctrl+Z` 撤销整次粘贴（`enqueueOps` 一步）；因 AC-23 可能让撤销改为“隐藏可恢复”，这里的“撤销”要按最终语义重验：粘贴撤销后行不再可见/可命中，重做不换 id。
5. 粘贴失败（构造 4xx，如超限）时无「已粘贴」toast、无新对象残留。
6. 组内仅一条线“两端都在组内”与“一端脱开后重拖回组内成员”两种端点情况。
7. 现有 `a29g-*` 场景（选择组再复制）不回退。

### 风险与未知
- **选择模型**是本项不确定点：画线后 selection 究竟包含谁（`a29b6-before-group.json` 只给出「已选 2 个对象」的文本），修复前建议用只读探针记录一次 `selectionText/selectedIds`，再决定改 `onCreateConnector`（让新线并入）还是改 `groupNodes`（选择闭包）。后者更小、不改变画线工具行为，推荐。
- 组框含连线的视觉（`selectionBoxOf`）可能让组选中框变长，与 R1「连线行框不随端点」叠加时会被误读；修复时需确认组框是否要排除连线（推荐组框只包 shape 成员，而线作为成员但不可见框）。
- 后端对「连线作为组成员」已支持，但**组的删除 / purge**路径此前未在“组含连线”下独立验证过，需要补一条 `a29g` 同族场景。

## 4. AC-16 解组撤销回建组

### 证据
- `logs/reg-final-c.log`：Ctrl+G（组 386，成员 384/385）PASS、拖组 +40 PASS、Ctrl+Shift+G 解组删组行 PASS；**之后一次 Ctrl+Z 仍无组**（`payloads/ac16-undo.json`），刷新 `ac16-reload.json` 同。
- PRD §11.8 R3-18；验收重跑要求 Ctrl+G→拖组→解组→撤销→刷新。

### 根因（具体位置）
1. `web/src/stores/board.ts` `ungroupNodes()`（约 1497–1555 行）：解组 op 的 `prior` 带 `{rows, copy, members, restorable, groupId}`，`step.copies[key]` 保存组副本；**组行被后端删除**（`BoardCollabService` 约 333–345 行 `removeGroupRow`）。
2. `inverseOpOf()` 的 `ungroup` 分支（约 1826–1873 行）：撤销时生成 `insert(back)`（带**新** client id）+ `group{parentId: <新 client id>}`。组行已不存在，无法“恢复原行”，所以这里必然新行。
3. `predict()` 的 group 分支（约 1985–2019 行）：`parentId = group?.serverId ?? Number(op.payload.parentId)`（2006 行）。若 insert 先被绘制、`group.serverId` 仍非空，`parentId` 取到**旧的、已被删除的行号 386**，`member.parentId = 386` 形成悬挂引用。不过 1831 行已 `back.serverId = null`，所以按当前源码更可能的路径是 `parentId` 变成 `Number(-clientId)`（负数）；这恰好是后端可解析的 client id，**前提是 insert 与 group 同一批到达**。组行被本地删除、成员回根，说明 group 没有成功执行（或执行时 parent 未解析），而不是前端显示了组。
4. **后端不可恢复**：`BoardService.removeGroupRow`（约 376–383 行）是物理 `DELETE`；`BoardCollabService` 的 `group` 分支对正 `parentId` 要求 `boards.exists && isGroup`（约 320–330 行），否则 400「分组对象不存在」。若 insert 与 group 未能在同批解析（客户端 insert 的 client id 在 `settle` 后仍未被回答时被重发），`group` 会先以正行号发出 → 400 → `doc.refused` → `settle` 5 秒超时 → `undo()` 返回（`doc.replaying` 期间广播不更新）。这最符合“一次 Ctrl+Z 后库里两 shape 仍 parent=null、且没有组行”的现象；但**尚未有撤销那一步的 wire 抓包**（`reg-final-c.log` 只有结果），需要修复前用探针确认是 4xx 还是本地 predict 提前删组。
5. 备选根因：`dropRemovedRows`（约 1328–1349 行）会按 `removedRows` 过滤 pending remove —— 与 undo 无关，但证明了“已删除行号仍然保留在 history 中”的设计假设。

### 最小修复思路
1. **先取证**：只读探针（Chrome/CDP 监听 `/ops` 请求）跑一次 Ctrl+G→Ctrl+Shift+G→Ctrl+Z，记录 `insert/group` 的 wire 与响应（200/400）、`history` 中 step 的 `copies[*].serverId`。这一步决定下面选 A 还是 B。
2. **方案 A（推荐，根治且与 AC-23 共用）**：解组不物理删除组行，改为“隐藏/撤销可恢复”标记；撤销只发一个“恢复原行 + 成员重挂”的 op（`id=386, type=group`）。前端 `predict` 恢复原 `serverId`，`parentId` 直接用 386，不出现悬挂；刷新后组成员一致。
3. **方案 B（不动后端删除语义，最小前端）**：让撤销的 `insert` 与 `group` 一定同批发出（`connected` step 或 `flushNow` 顺序），`predict` 在 insert 未回答时把成员先挂 `-clientId`（insert 回答后由 `attachGroupMembers` 迁到真实行），不要回落到 `op.payload.parentId`（该值在 insert 未回答时应为 `-clientId` 或缺失，不得是旧行号）；若 `waiting` 被后端延迟，依赖后端本批内的 `PendingGroup` 机制。代价：组行永远换新 id（AC-16 未要求同 id，但需在验收记录中写明），且撤销失败要有提示（见 4）。
4. **必须补的失败处理**：`undo()` 中 `replay()` 无返回值、`settle()` 超时也不报错——应改为 `await flushNow`/监听该 step 的失败，若组恢复 4xx：把 redo 步骤塞回 undo 列表、toast「撤销失败」，而不是留下“已撤销”的错觉。
5. 移除 `predict` 中 `group.serverId ??` 对旧行号的隐式依赖：insert 副本在 `serverId` 未除前不得被当作真实行（copy 的 `serverId` 只用于 `prior.rows`）。

### 影响面
- AC-16（解组/解组撤销/刷新）、AC-23（恢复语义）、AC-10 组嵌套撤销、复制粘贴里 `restore` 路径、R3-6 purge（隐藏行清理）。
- 后端 `BoardCollabService` group/ungroup、`BoardService.reparent/removeGroupRow`、`schema.sql`（若加列）。
- 协作广播：undo 恢复组需要其他客户端重绘，当前 `replaying` 期间的广播由 `flush` 处理，需回归。
- 前端 `stores/board.ts` 没有专用的 store 级测试，`boardInteraction.test.ts` 只覆盖交互；建议先加一个按 `web/src/board/boardOps.test.ts` 风格运行的 store 级回归脚本，再改撤销逻辑。

### 需要独立验证的场景
1. Ctrl+G→拖组→Ctrl+Shift+G→一次 Ctrl+Z→组行回来、两成员 parent 指向该组（id 与解组前相同或明确记录差异）→刷新保持。
2. 连续两次 Ctrl+Z（回退拖组）→两成员位置回到拖前。
3. 解组→撤销→再重做（Ctrl+Shift+Z）→再次回到解组态。
4. 解组后**立即**其他编辑（清空 redo）→刷新：无幽灵组。
5. 解组→撤销**之前刷新页面**→刷新后 Ctrl+Z 行为（是否需要恢复，按现有 history 能力界定并记录）。
6. 组内 2 成员 + 1 连线（与 AC-29 组合）：解组→撤销，线的 parent 同步恢复。
7. 只读成员/无权限：解组撤销失败时提示且不破坏画布（R3-6 只读 403 场景）。

### 风险与未知
- 4 的“尚未抓到 wire”是本项最大未知；如果实际是 `predict` 在 insert 未回答时就把成员挂到旧行（且组被本地删掉），那么方案 B 的 `predict` 改动就能关闭，但方案 A 仍是长期正确解。
- 方案 A 要把“已删除可恢复行”对**所有读取路径**隐藏（detail 接口、导出、快照、purge、协作），与 AC-23 共享这份设计；建议 AC-23 与 AC-16 的修复由同一人按同一语义实现，避免两份“隐藏”规则漂移。
- 组行 id 是否必须与解组前一致：AC-16 未要求（AC-23 才要求），AC-16 可接受新 id；若产品希望一致，只能采用方案 A。

## 5. 建议修复顺序、文件切分与理由

| 顺序 | 项 | 预计改动文件 | 理由 |
| --- | --- | --- | --- |
| 1 | AC-32 入口 | `web/src/board/BoardEditor.vue`（`singleSelected`/`toggleLock`/按钮）、`web/src/board/boardInteraction.ts`（`onNodePress`）、可选 `web/src/board/boardInteraction.test.ts` | 纯前端状态、不改数据协议、与其余 3 项无交叉；最快解掉一个用户可见死路；失败回滚只回这一个分支 |
| 2 | AC-23 同一行重做 | `web/src/stores/board.ts`（`predict`/`redoStep`/`undo`/`inverseOpOf`/`reload`）、`web/src/board/boardOps.ts`（`insertOp`/`restoreWireOps`）、`src/main/java/com/zhixu/kb/board/BoardCollabService.java`、`src/main/java/com/zhixu/kb/board/BoardService.java`、`src/main/resources/schema.sql`（若加列）、`web/src/board/boardOps.test.ts` | 需要先确立“原对象身份 = 原行号”的存储语义，AC-16 直接复用；若不先定，AC-16 的撤销会再实现一套恢复方式 |
| 3 | AC-29 连线入组 + 复制 | `web/src/stores/board.ts`（`groupNodes`）、`web/src/board/BoardEditor.vue`（`groupSelection`/`onCreateConnector` 的选择）、可能 `web/src/board/BoardCopyPaste.ts`（`makeClipboard` 的 `groupSource`）、`web/src/board/boardB.test.ts`；后端无需改（已支持连线成员） | 会改变成员的“选择闭包”，放在 AC-16 前，使 AC-16 的撤销测试直接覆盖“组含连线”；若 AC-16 先做，就要在 AC-29 后重改一次撤销成员集合 |
| 4 | AC-16 解组撤销 | `web/src/stores/board.ts`（`ungroupNodes`/`inverseOpOf`/`predict`/`undo` 失败处理）、`src/main/java/com/zhixu/kb/board/BoardCollabService.java`（与 AC-23 共用恢复语义）、`web/src/board/boardHistory.test.ts` | 依赖 2 的恢复语义与 3 的成员集合；本项剩余改动集中在 undo/redo 一处，便于独立回归 |

> 顺序说明：如果团队想先拿到 AC-16 的确定根因，可以在第 1、2 项之间插入一个**只读探针**（不写源码，脚本放 `artifacts/` 或临时目录），确认撤销时的 wire 是 400 还是本地逻辑；这不改变上面“按影响从小到大”的交付顺序。
>
> 文件切分提醒：`stores/board.ts` 被 AC-23/AC-29/AC-16 三项同时改动（不同函数段），`BoardEditor.vue` 被 AC-29/AC-32 同时改动（不同函数段）；派发时应按“函数段 + 先后顺序”串行，避免同一文件并行冲突（工作区当前还有 `p9-final-consistency` 在写 `docs/reviews/`，与本方案文件不重名）。

## 6. 范围外记录（不属于本轮阻断）

- **R1（连线端点拖动后 `board_nodes` 行框不随端点更新）**：产品 §11.8.2 裁定为 **P2 遗留，迭代 3 首轮修复，不阻断本次发布**。证据 `artifacts/d1v-final3/README.md` §7-R1、`payloads/C2-row.json`（端点 `(560,470)`，行框仍 `380,350,400,0`）。本轮不修；若 AC-29 把连线变为组成员（`parent` 指向组），回归时需确认组拖动 / 端点吸附仍按 `data` 端点工作，不让行框问题从“不同步”升级成“可观察错误”（按 §11.8.2 假设，绘制/命中/导出读 `data` 端点）。
- **R2（按下即拖首批移动对齐抓取点）**：§11.8.2 裁定不阻断、迭代 3 P2 打磨，提交前由用户确认是否改为立即位移；不在本轮。
- 产品口径未变：4 项修复完成后仍需在**当前源码重建并重启**的 jar 上由独立验收重跑同场景，方案本身不构成任何 PASS 证据。
