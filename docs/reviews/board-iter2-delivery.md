# 画板迭代 2 · 本次改动交付摘要（2026-12-10）

> 用途：供用户与团队审阅 detached HEAD `72b850a` 上的未提交改动。本文只汇总改动与已有证据，不新增判定。
> 依据：`git diff 72b850a`（Java 与 web 全部未提交改动，含本会话前已存在的改动）、`docs/PRD/board.md` §11.8（产品最终判定）、`artifacts/d1v-final3/README.md`（独立验证最终版）、`artifacts/d1-conn2/README.md`（任务说明写的 `d1-conn2a`，磁盘上没有该目录名，实际路径是 `artifacts/d1-conn2/`）、`artifacts/d1-conn-end/README.md`、`artifacts/kb-fill8/verify.md`。
> 核验方式（质量负责人，只读）：`shasum -a 256 web/src/board/{BoardStage.vue,boardInteraction.ts,BoardEditor.vue,BoardCopyPaste.ts,boardOps.ts} web/src/stores/board.ts` 与 `artifacts/d1v-final3/logs/src-sha-start.txt` 逐行相同；`shasum -a 256 target/knowledge-base-2.0.0.jar` 与 `logs/jar-sha.txt` 相同（2026-12-10 产品一致性复核已在当前工作区复现这两项）。下文的 PASS/FAIL 均引用这两个日志目录下的原始输出。

## 1. 结论

本次代码改动**尚未提交**：工作区在 detached HEAD `72b850a` 之上，`git status` 显示 17 个已修改文件加若干未跟踪文件（见第 2 节）。迭代 2 的产品判定为**不可发布**（`docs/PRD/board.md` §11.8.3）：
1. AC-23 重做换 id：`logs/reg-final-c.log`、`payloads/ac23-redo.json`；
2. AC-16 解组撤销不回建组：`logs/reg-final-c.log`、`payloads/ac16-undo.json`、`ac16-reload.json`；
3. AC-29 修订口径的含连线编组复制：`logs/reg-b6.log`、`payloads/a29b6-group-wire.json`、`a29b6-copy.json`；
4. AC-32 界面可达解锁入口：`logs/reg-final-c.log`、`payloads/ac32-ctrlL.json`、`ac32-api-unlock.json`。

独立验证同判 rejected（`artifacts/d1v-final3/README.md`「判定先行」）。**阻断项与本次修复范围有重叠**：AC-29 修订口径是本次修复项 R3-4 的完成口径之一（单对象路径 A1–A8 PASS，含连线编组路径 FAIL），其余 3 项不在本次修复范围内；修复范围内的 D1、AC-17、AC-29 单对象、Java 负 id 写入均 PASS，其余风险与待决定事项见第 5 节。本次交付内容是画板迭代 2 的前后端改动及其证据资料，边界是：本轮只增/改本文档，不改任何代码、测试或其它文档；本文不把任何未覆盖/FAIL 项当作达标，也不代表产品改判或代码已进入主干。

**本次交付范围判定**：本次交付的是**未提交的迭代 2 改动与证据资料**（detached HEAD `72b850a` + 工作区改动），不包含任何发布动作；是否可发布**以 `docs/PRD/board.md` §11.8 为准**——当前判定为**不可发布**，4 个阻断项修复并经独立验收同场景 PASS 后由产品改判。

## 2. 改动清单

统计命令：`git diff 72b850a --numstat`；摘要来自逐个查看 `git diff 72b850a`。行数为该 diff 的增/删（Java 共 264 增 / 88 删；web 已跟踪文件共 1617 增 / 340 删；文档 276 增 / 12 删）。

### 2.1 Java（4 个文件，264 增 / 88 删）

| 文件 | 增/删 | 改动摘要 |
| --- | --- | --- |
| `src/main/java/com/zhixu/kb/board/BoardService.java` | +79 / −9 | `insertNode` / `updateData` / `validateConnector` 各加一个接收 `IntFunction<Integer> rowOfBatch` 的重载：同一批 insert 的**负 client id**（父对象、连线端点、`data` 里的端点）先解析成真实行，再校验；旧签名委托为 `id -> null`。`updateData` 的 `nodeId < 0` 解析不到时返回 400 `连线对象不存在`（不再静默 200）。`updateNodeGeometry`：部分更新缺少 x/y/width/height 时报 400。`deleteNodes` 的递归改为“按 board 找根、再按 board 过滤”，`reparent` 去重且禁止组做自己的成员。新增 `removeGroupRow`（只删组行，仍有成员则 400）。 |
| `src/main/java/com/zhixu/kb/board/BoardCollabService.java` | +122 / −52 | `applyOps` 新增 `rowOfClient`（insert 应答的 `clientNodeId` → 行），`rowOf` 统一按“本批 insert → 本批应答”解析负 id。insert 分支在插入前解析父对象与端点，插入后注册 client id，并对解析过的连线 `data` 再写一次；`updateData` / `remove` / `group` / `ungroup` 的 id 都经 `rowOf` 解析。`group` 的父对象不是本板 group 行时 400；`ungroup` 通过 `groupRow`（`parentId` 优先，兼容 `groupId`）找组行；新增 `isGroup`、`resolveData`。 |
| `src/main/java/com/zhixu/kb/board/BoardCleanupService.java` | +22 / −26 | purge 删除节点由“一条 `IN (boardIds)` 递归 + 兜底全删”改为逐板递归（根用 `board_id=?`，子节点按 board 再过滤），删掉兜底语句。注释说明这是 MySQL 8.0.27 优化器对 id 列表范围走空导致 R3-6 purge 500 的原因。 |
| `src/main/java/com/zhixu/kb/board/BoardExportController.java` | +41 / −1 | 导出图像/PDF 时组不再跳过，新增 `drawGroupFrame`：以成员包络框画浅蓝填充 + 虚线框，与前端 `GROUP_FRAME` 对齐；组框先于其它对象绘制。 |

### 2.2 web 已跟踪文件（12 个，1617 增 / 340 删）

| 文件 | 增/删 | 改动摘要 |
| --- | --- | --- |
| `web/src/stores/board.ts` | +667 / −112 | 画板状态与 op 队列的大改：insert 应答保存 client id 为 temp id；步骤合并（批次内多 op 一步）、被服务端拒绝的批次从历史移除；粘贴 / 组 / 连线末端用 client id 互相命名；`toWireOps` 相关调用补 `clientIdOf` / `rowOfClientId`；undo/redo 的 `predict` / `replay` / `inverseOf` 调整（`restore`、`ungroup` 撤销、`plannedInverse` 等）。 |
| `web/src/board/boardInteraction.ts` | +316 / −46 | 原生按下点 `pressPoint` 作为 D1 的唯一坐标来源（不再与 Konva 合成坐标混用）；`beginPress` 按 canvas 记账、`releaseCanvasPress`；手柄按下不落成 move；重复 press、空按后点击、拖后点击的选中恢复；端点原生按下走 `onConnectorEndMouseDown`，端点拖到空白只发一条带松手点的 `updateData`；未选中对象角手柄 `onUnselectedHandle`；`mousemove` + `pointermove` 双监听。 |
| `web/src/board/BoardStage.vue` | +260 / −106 | 把上述交互接到 Konva 舞台：原生 press / move 的分类（端点优先于选框角，未选中角手柄，对象按下补报第一步）；选中连线的端点圆点加粗并接管按下，线框手柄对连线隐藏；`attach-connector` 载荷带 `point`；组框绘制（`GROUP_FRAME`）。 |
| `web/src/board/BoardEditor.vue` | +47 / −64 | `pasteClipboard` 用 `pasteOrder()`（当前最大 z + 1 起递增）给副本，粘贴副本置顶；`onAttachConnector` 透传 `payload.point`；锁定相关板级逻辑（含锁定成员的组不解锁等）与若干整理。 |
| `web/src/board/BoardCopyPaste.ts` | +56 / −11 | `pasteOps(plan, zIndexOf?)`：可选回调给每个 insert 写 zIndex；副本组与成员、连线的 client id 关联。 |
| `web/src/board/boardOps.ts` | +125 / −9 | `insertOp` 保留粘贴预分配的负 client id；新增 `awaitStoredParent`（父组尚未插入时成员不单独发送）；`toWireOps` 增加 `clientIdOf` / `rowOfClientId`：粘贴/重做对象在本批按 client id 命名，画布已知 temp id 时 `data` 里的负值换成行号。 |
| `web/src/board/boardModel.ts` | +11 / −0 | 新增 `GROUP_FRAME`（填充色、描边色、1.5px）供画布与导出一致使用；更新 `groupContentBounds` 的文档说明。 |
| `web/src/board/BoardExport.ts` | +23 / −5 | 导出时绘制组框（底层，先于其它对象），组按成员包络框计尺寸。 |
| `web/scripts/run-tests.mjs` | +36 / −28 | 测试运行器从“vite 打包后 import”改为 Node 22 `--experimental-strip-types` 逐文件子进程运行，45 秒超时；默认套件加入 `boardInteraction.test.ts`、`boardOps.test.ts`。 |
| `web/src/board/boardB.test.ts` | +62 / −0 | 新增用例（板级：粘贴组/连线 client id、锁定、组等，见文件内用例名）。 |
| `web/src/board/boardModel.test.ts` | +14 / −0 | 新增组框 / 组内容边界相关用例。 |

未跟踪的新增文件（同样属于 `72b850a` 之后的改动，**不在 `git diff 72b850a` 的 numstat 里**，行数为 `wc -l`）：

| 文件 | 行数 | 摘要 |
| --- | --- | --- |
| `web/src/board/boardInteraction.test.ts` | 305 | 原生 press 处理单测：重复点击同一对象、空按后点击、拖后点击仍选中；手柄按下不开 move；`endInteraction` 补步规则；连线端点拖到空白/回到对象；未选中角手柄 resize。 |
| `web/src/board/boardOps.test.ts` | 383 | 经真实 store 的粘贴批次用例：粘贴组、成员、连线按 client id 命名、连线端点指向副本成员、`data` 负值换行号等。 |
| `web/scripts/ts-register.mjs` | 4 | 注册 `ts-resolve.mjs` 为 Node 模块钩子（类型剥离由 Node 的 `--experimental-strip-types` 完成）。 |
| `web/scripts/ts-resolve.mjs` | 26 | 解析钩子：测试导入省略 `.ts` 后缀时补全。 |

### 2.3 文档（1 个已跟踪文件）

| 文件 | 增/删 | 改动摘要 |
| --- | --- | --- |
| `docs/PRD/board.md` | +276 / −12 | 追加 §11.8 迭代 2 最终产品验收（AC 逐条结论、R1/R2 裁定、4 个阻断项、可发布条件清单、待用户决定事项）；不改旧 AC 与旧历史记录。 |

另有未跟踪文档 `docs/reviews/board-iter2-final.md`、`docs/reviews/board-iter2-status.md`（前序交付资料）与本文档 `docs/reviews/board-iter2-delivery.md`。

### 2.4 本会话几轮修复（有独立验证对应）

| 修复 | 涉及文件 | 证据 |
| --- | --- | --- |
| AC-17 连线吸附、端点原生按下与拖动、跟随 | `boardInteraction.ts`（`pressPoint`、`onConnectorEndMouseDown`、`endInteraction` connect 分支、`connectorEndAt`）、`BoardStage.vue`（`onNativePress` 端点优先、端点圆点手柄、原生 move 补记按下）、`BoardEditor.vue`（透传 `point`）、`boardInteraction.test.ts`、`run-tests.mjs` | `artifacts/d1v-final3/logs/a17.log` 19/19；开发轮 `artifacts/d1-conn-end/logs/ac17-free-final.log`、`ac17-grab-final.log` |
| AC-29 单对象副本置顶与独立移动（粘贴 +24、zIndex、重叠区/可见区拖动、选中/未选中角手柄） | `BoardCopyPaste.ts`（`zIndexOf`）、`BoardEditor.vue`（`pasteOrder`）、`BoardStage.vue`（角手柄圆点判定、未选中角手柄） | `artifacts/d1v-final3/logs/a29.log` A1–A8；开发轮 `artifacts/d1-conn2/logs/ac29.log`、`ac29-more.log`（全部 true）、`artifacts/d1-conn-end/logs/ac29-cr-final.log` 34/34、`ac29-unsel-final.log` 8/8 |
| D1 手柄坐标与重复 press（只发 width、不出现 `{x:420}`） | `boardInteraction.ts`（`pressPoint`、`beginPress`/`releaseCanvasPress`、手柄按下不开 move）、`BoardStage.vue`（原生 press 记录）、`boardInteraction.test.ts` | `artifacts/d1v-final3/logs/reg-final-d1-a.log` D1-se/click-drag/reselect/repeat 12/12（SUMMARY 21/21）；开发轮 `artifacts/d1-conn2/logs/repeat.log` 10/10 |
| Java 负 id `updateData` / 同批 insert 引用解析 | `BoardService.java`、`BoardCollabService.java`、`boardOps.ts`（批次 client id 命名） | `artifacts/d1v-final3/logs/java.log` 18/18（J2 同批负 id 落库、无 insert 的负 id 400） |
| 顺带修复（同批验证，与上述修复同文件）：paste/purge、b14、AC-12/13/14、组框导出 | `BoardCleanupService.java`、`boardOps.ts`、`BoardExportController.java`、`BoardExport.ts`、`boardModel.ts` | 见第 3 节 |

### 2.5 无法归属的既有改动（需用户确认）

以下改动存在于工作区，但**无法从工作区归属到某个会话/某轮修复**：没有逐轮 diff 快照，前几轮（如 `artifacts/d1-conn2/diff/tracked.diff`）也只截取部分文件。其正确性按下列独立验证证据报告，归属请用户确认。

- `web/src/stores/board.ts` 的 undo/redo、步骤合并、拒绝批次回滚、组/连线 client id 相关大段改动（含 `pushStep` 合并、`dropStep`、`predict`/`replay`/`inverseOf`、`removeGroupRow` 等）——其中与当前 4 个阻断项（AC-23/AC-16/AC-29 组/AC-32）直接相关的行为按独立验证为 FAIL，不能确认这些改动是否属于本会话修复轮。
- `web/src/stores/board.ts` 与 `BoardEditor.vue` 中锁定对象/组的处理、`BoardEditor.vue` 中 `pasteOrder` 之外的粘贴/选择整理。
- `src/main/java/com/zhixu/kb/board/BoardService.java` 的 `deleteNodes` / `reparent` 调整、`removeGroupRow`，`BoardCollabService.java` 的 `groupRow` / `ungroup` 组行删除、`isGroup` 校验、`group` 正父对象校验，`BoardCleanupService.java` 的 purge 递归改写。
- Java `BoardExportController.java` 对应前端 `BoardExport.ts` / `boardModel.ts` 的组框导出，`BoardStage.vue` 的组框绘制。
- `web/scripts/run-tests.mjs`、`web/scripts/ts-register.mjs`、`web/scripts/ts-resolve.mjs` 的测试运行器改造，`boardB.test.ts` / `boardModel.test.ts` 新增用例。
- `boardOps.ts` 的 `awaitStoredParent`、`toWireOps` 的 `clientIdOf`/`rowOfClientId`（除 Java 负 id 路径外，还对粘贴、重做批次生效）。
- `docs/PRD/board.md` §11.8 的追加内容（产品文档改动，属产品判定记录）。

## 3. 验证对照

证据根目录：`E = artifacts/d1v-final3`。日志路径均写 `$E/logs/...`，payload 写 `$E/payloads/...`。验证环境：HEAD `72b850a` + 未提交改动，自建后端 8921（jar sha `6921b43d…`）、vite 5321、独立库 `zhixu_kb_d1v3`，headless Chrome 驱动；源码 SHA 与当前工作区一致（第 0 节核验），收尾已停端口（`$E/logs/ports-after-stop.log`）。

| 改动 / 验证项 | 独立验证证据 | 结论 |
| --- | --- | --- |
| AC-17 连线吸附、端点拖动、跟随 | `$E/logs/a17.log`：`SUMMARY {"pass":19,"fail":0}`；C1-2 拖 B 线端跟随、C2 左端拖到空白 `fromNodeId:null` 刷新保持、C3 端点与线框 se 重合时端点优先；payload `C2-*.json`、`C3-*.json` | PASS（U4：121%/真实页面缩放未测） |
| AC-29 单对象副本与独立移动（A1–A8） | `$E/logs/a29.log`：A1–A8 均 `PASS`（粘贴 +24、置顶、重叠区/可见区只拖副本、刷新保持、选中/未选中角手柄 resize） | PASS |
| D1 手柄 / 单击 / 重选 / 重复 press | `$E/logs/reg-final-d1-a.log`：D1-se、D1-click-drag、D1-reselect、D1-repeat 全部 `PASS`，请求只有 `{width…}`、无 `{x:420}`；SUMMARY 21/21（含 b14 4/4、AC-12 3/3、AC-14 2/2） | PASS（12/12 D1） |
| Java insert / 同批负 id updateData / remove / purge / 权限 | `$E/logs/java.log`：`SUMMARY {"pass":18,"fail":0}`；J2 负 id 解析到真实行、无 insert 的负 id 400 且行不变；J6/J7 purge 200、0 残留；J8 只读 403、写 200 | PASS（后端路径；不能代替 AC-24 真实成员身份） |
| AC-12 框选完整包含 | `$E/logs/reg-final-d1-a.log` AC-12 3/3 | PASS |
| AC-13 Shift 加选与整体移动 | `$E/logs/reg-ac13.log`：`SUMMARY {"pass":2,"fail":0}`（联合框 `{265,402,571,97}`，三行各 +50/+30） | PASS（U7：仅 100%、无平移） |
| AC-14 手柄扩宽 / Shift 等比 | `$E/logs/reg-final-d1-a.log` AC-14 2/2 | PASS |
| AC-18 置底后刷新遮挡 | `$E/logs/reg-final-d1-a.log` b14 4/4（置底、点击上层、刷新顺序） | PASS（遮挡顺序）/ 未覆盖（U3 遮挡后点击的独立复现） |
| 组框导出（`BoardExport*.java/ts`、`GROUP_FRAME`） | 无独立验证日志（d1v-final3 未覆盖导出） | **未覆盖** |
| 测试运行器改造与新增单测（`run-tests.mjs`、`ts-*.mjs`、`*Interaction.test.ts`、`boardOps.test.ts`） | `$E/logs/test-board.log`（产物文件，本机未重跑，见第 4 节） | 产物显示通过，本机未复跑 |

### 3.1 独立验证 FAIL 项（未写成 PASS）

| 项 | 日志与观测 | 状态 |
| --- | --- | --- |
| AC-29 修订：含连线编组复制 | `$E/logs/reg-b6.log`（3 PASS / 3 FAIL）：`Ctrl+G` 后成员 `398/399 → group 401` 而连线 `400 parent=null`（FAIL）；8 行粘贴 200、副本组 +24/+24（PASS）；副本连线端点指向副本成员（FAIL，该断言行未打印比较数据，端点实际指向见 `a29b6-reload.json` 的 405→403/404）；刷新 8 行 parent 链与端点（FAIL：副本组 402 只有两 shape，副本连线 405 `parent=null`）；`payloads/a29b6-group-wire.json`、`a29b6-copy.json`、`a29b6-reload.json`。`a29.log` 的 B1–B5 PASS，但 B6 为 `INCONCLUSIVE`（`$E/logs/a29.log` 末行 `SUMMARY {"pass":38,"fail":1}`，对应 `S2-reload` 复合断言） | **FAIL**（阻断 3，R3-4；以 §11.8.1 为准） |
| AC-23 重做换 id | `$E/logs/reg-final-c.log`：`Ctrl+Z removes the new row PASS`；`Ctrl+Shift+Z re-creates exactly one row with the same id` 观测 `[[388,315,170]]`，`FAIL`；刷新剩 1 行 PASS；`payloads/ac23-redo.json` | **FAIL**（阻断 1） |
| AC-16 解组撤销 | `$E/logs/reg-final-c.log`：编组、拖组、解组删组行 3 项 PASS；`one Ctrl+Z rebuilds the group` 与 `reload keeps the rebuilt group` 2 项 FAIL（仍两个无 parent 的 shape）；`payloads/ac16-undo.json`、`ac16-reload.json` | **FAIL**（阻断 2） |
| AC-32 界面可达解锁入口 | `$E/logs/reg-final-c.log`：锁定、刷新保持、点不中、拖不动 PASS；界面解锁入口不可达，只能 API 解锁（`payloads/ac32-ctrlL.json`、`ac32-api-unlock.json`）；SUMMARY 9 PASS / 3 FAIL | **FAIL**（阻断 4，R3-5） |

### 3.2 独立验证未覆盖项（不计 PASS）

- U1 AC-29 B6 刷新后 8 行 parent 链与端点“全 PASS”（两条证据口径不能合成）。
- U2 AC-29 置顶的非叠加视觉证据（以 z/命中替代）。
- U3 AC-18 刷新后遮挡点击的独立复现（探针可选中，reg 工具时序）。
- U4 AC-17 在 121%/真实页面缩放下的端点行为。
- U5 真实空间只读成员身份（仅令牌覆盖）。
- U6 真实浏览器手动交互（全部 headless Chrome）。
- U7 AC-13 在真实缩放/平移下的相对位置。
- AC-20 新建对象刷新位置与尺寸保持；AC-3 退出后光标位置；AC-1、AC-2、AC-4~AC-11、AC-15、AC-19、AC-24~AC-28、AC-31、AC-33 本轮未回归（`docs/PRD/board.md` §11.8.1）。
- 组框导出与导出视觉结果：d1v-final3 未执行任何导出检查。
- `d1-conn-end` 中 `b17`（端点重合处框语义、行框 400×0）为开发轮场景，其中“行框不随端点更新”已由产品裁定为 R1 P2 遗留（见第 5 节），不作为迭代 2 阻断；该现象在 d1v-final3 当前轮次未复现（见第 5 节第 2 条）。

## 4. 测试与构建

| 命令 | 结果 | 证据 |
| --- | --- | --- |
| `mvn -o clean package -DskipTests` | rc=0，`Compiling 49 source files`，`BUILD SUCCESS` | `$E/logs/mvn-build.log` |
| jar `target/knowledge-base-2.0.0.jar` | sha256 `6921b43da0033e95d4014a252c7b508b631bfc65fe1d4cd5fd2fff2da2db66f0` | `$E/logs/jar-sha.txt`；本机 `shasum -a 256` 复核相同 |
| `npm run build`（`vue-tsc --noEmit && vite build`） | rc=0 | `$E/logs/npm-build.log` |
| `npm run test:board` | rc=0；`boardModel 43`、`boardHistory 22`、`boardB`、`boardInteraction`、`boardOps` 全过 | `$E/logs/test-board.log`（产物文件，共 10 行，只有运行头、用例行与 rc） |

补充：`$E/logs/test-board.log`、`mvn-build.log`、`npm-build.log` 是验证时的产物文件（mvn 日志含 clean 与 BUILD SUCCESS，npm 日志含 `✓ built` 与 `rc=0`），本次文档编写时**未在本机重跑** `npm run test:board` / `npm run build`（依赖与构建产物不在工作树内），结论引用上述产物，并已在 `kb-fill8/verify.md` 与 `docs/PRD/board.md` §11.8 中以同一口径记录；因此这两项在本文档中属于“产物有结论、本机未复跑”。Java：`target/` 下 jar 的 sha 与 `$E/logs/jar-sha.txt` 一致，说明 d1v-final3 运行的就是当前源码构建的 jar。

## 5. 风险与待用户决定

与 `docs/PRD/board.md` §11.8.5 一致：

1. **AC-23 身份口径（假设）**：按 §11.7 R3-3（修订）“重做不换 id”判 FAIL（依据见 §11.8.5 第 1 条）。若用户接受“重做即新建同位置对象”，AC-23 可降为 PASS，但会失去撤销/重做的身份一致性（产品不建议）。
2. **R1（P2 遗留，不阻断）**：连线端点拖动后 `board_nodes` 行框不随端点更新——**该现象本轮 d1v-final3 未复现**：当前轮次 `payloads/C2-row.json` / `C2-reload.json` 的 `from=(560,470)`、`to=(700,350)` 与行框 `x=380,y=350,w=400,h=0` 一致（`logs/a17.log` C2 PASS）。来源为 `artifacts/d1v-final3/README.md` §7-R1 与 `artifacts/d1-conn-end/README.md`（b17 开发轮）中的旧观测；产品按 §11.8.2 仍记为 P2 遗留，迭代 3 首轮显式复核。假设绘制、命中、导出、范围计算均以 `data` 端点为准；若按行框计算造成可观察错误，R1 升为阻断。
3. **R2（不阻断的交互口径，待确认）**：按下即拖时，首批移动先把对象对齐到以按下点为抓取点的位置（`payloads/a29-overlap-first-ops.json` 最早三次 x=340.67/340/357.33，终态 `424,384` 与指针位移一致、只动副本）。默认维持现状；若用户要“按下即跟手”，迭代 3 P2 调整。
4. **AC-32 界面解锁入口形态**：沿用 §11.7 之前的建议（选中面板/工具条恒显“锁定对象”入口），由研发按最小改动实现；若用户希望“点击锁定对象即选中但不拖动”，需另行产品裁定（默认不改锁定判定）。
5. **提交后状态**：4 个阻断项须在最终源码重建并重启的 jar 上由独立验收按同场景 PASS、补充 AC-20 与 AC-3 光标证据后方可由产品改判（§11.8.3「发布前提」）；在此之前不进入迭代 3 P0（R3-1/R3-2）验收。
6. **本次改动归属**：第 2.5 节列出的既有改动无法从工作区归属，需用户确认；在确认前不对这些改动单独做出“属于哪一轮修复”的表述。

可以接受的风险：R1、R2、U2/U3/U5（有替代证据）；不建议以“修复可能只影响已列 AC”为理由发布，`docs/PRD/board.md` §11.8.4 的关闭口径不变。
