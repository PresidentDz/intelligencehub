# 画板迭代 2 · 交付状态摘要（当前口径 2026-12-12 · PRD §11.18）

> 产品：张小龙。本段为当前口径，**以 PRD `docs/PRD/board.md` §11.18 为准**；下方 2026-12-11 起的各段保留为历史，与本节冲突时以 §11.18 为准。

## 当前状态（2026-12-12 · PRD §11.18）

**不可发布。** R-a 已解（F-3 PASS）；新发现并阻断：AC-12 框选 / Space 平移在空画布按下后失效（ra-select-fix2 引入的回归，final-verify-r8 判 P0），已派 **r9-ra-hit-fix**，修后需 r9 独立终验；r9 出 README 前不改判。

| 项 | 状态 | 证据 |
| --- | --- | --- |
| R-a 撤销回建组（组选中 + 8 手柄组框 + 重做回解组 / 再撤销回组 + 整组拖动） | **PASS（F-3 关闭）** | 执行者 `artifacts/ra-select-fix2/logs/ra-main-082357.log`、`ra-main-082929.log`、`ra-main-final-084524.log`、`ra-main-b-085302.log`；独立终验 `artifacts/final-verify-r8/logs/ra-final4-093325.log`、`payloads/ra-final4-undo1.json`、`ra-final4-undo2.json`、`ra-final4-drag-from-member.json` |
| **AC-12 框选（B-AC12，阻断 P0）** | **FAIL** | `final-verify-r8/logs/ac12clean-092849.log`、`payloads/ac12-clean-*.json`（3 块干净新板均 `sel=[]`）；候选根因 r8 §3.1（空画布按下双到） |
| **Space 平移（B-AC12，阻断 P0）** | **FAIL** | `final-verify-r8/logs/regress-all-091703.log`、`payloads/pan2-v.json`（px/py 恒 0/0） |
| AC-29 复制主线一次 Ctrl+Z 带线 | PASS（r7 证据） | `final-verify-r7/logs/ac29-copy-r2.log` 15/15；r8 BLOCKED（驱动画线），**r9 须在 r8/r9 md5 上复跑** |
| AC-29 ① 副本线跟随 | PASS（拖动跟随）；粘贴后线端缺口不阻断 | `final-verify-r7/logs/ac29-drag-r2.log`、`payloads/ac29-r2-drag.json`；缺口 `logs/ac29-edges-r2.log`、`payloads/ac29-r2-edges.json` |
| 框内单击选中为空 | 非产品缺陷（0/108），并已收口 | `ra-majority/README.md` §2、`logs/press-run1.log`；`final-verify-r7/logs/d2-ra-run3.log` |
| 单对象粘贴 / 110% 多选拖动 | PASS（r8 复验） | `final-verify-r8/logs/pan-esc-091407.log`、`payloads/single-paste-main.json`、`payloads/zoom110-main.json` |
| AC-23 K1/K3/K5 | PASS | `final-verify-r7/logs/ac23-r1.log`、`ac23-k5-r11.log` |
| R0 拖动撤销 | PASS（第二次 Ctrl+Z 新建 B 不在撤销栈，**需用户决定**，见下） | `final-verify-r7/logs/core-r2.log`、`core-r4.log` |
| R5-N7 / B-5 | PASS，B-5 关闭 | `final-verify-r7/logs/r5n7-r2.log` 6/6 |
| 静态三项 | PASS（15/15、tsc、build rc=0） | `unit-green-final/README.md`；`final-verify-r8/checks/{run-tests,typecheck,build}-final.log` |
| 代码指纹 | r8 开 = 收 `MD5_SAME` | `board.ts f1f43ec4` / `BoardStage e5984d6f` / `boardInteraction 2bfaa404` / `BoardEditor bb1b7827`；`final-verify-r8/logs/md5-start-085426.txt`、`md5-end-093207.txt`；PRD §11.18.2 第 5 条 |

**已知缺口（逐条，详见 PRD §11.18.3）**
- 不阻断：粘贴后线端未拖动不重算（建议迭代 3 P1）；Esc 文本编辑层未验证（交付说明须写明）；Ctrl+G `A+B+line#2`（r9 复跑确认）；R-a#2 组选区后再 Ctrl+G 无请求；组行/组框不随成员同步（迭代 3 定口径）；AC-3 退出光标。
- 待用户决定：R0——拖动已有对象后新建的对象，第二次 Ctrl+Z 是否必须撤销（选项 A 本轮修，建议；选项 B 不阻断登记，与 P-1 冲突需书面接受）。

**待办**：r9 修复 AC-12/Space → r9 独立终验（含 AC-29 主线/①、R5-N7、Ctrl+G 6 板、AC-23、R0）→ 产品复核改判。

---

## 当前口径（2026-12-11 · 以 PRD §11.14 为准，已被上方 2026-12-12 段取代）

> 产品：张小龙。依据：`artifacts/v23-final2/README.md`（AC-23 approved）、`artifacts/v-r4/README.md`（AC-16 主场景 approved / 重做路径 D-2 rejected、AC-14 approved）、`artifacts/d2-redo/README-r3.md`、`artifacts/ac29-group-line/README.md`（第三轮）、PRD §11.12–§11.14。

| 项 | 当前状态 | 证据 |
| --- | --- | --- |
| AC-23（K1/K2b/K3/K4/K5/S3b/S4/X1/X2） | **approved**（独立，冻结树 `board.ts` md5 `981f6b9f4ce9b301fd06c730131df094`；S3b/S4/X1 首轮 FAIL 为判据 V-1，修正后 46/46） | `v23-final2/README.md`、`logs/fix-20261211-062630/n8.log`、`payloads/k1-*.json` 等 |
| AC-16 主场景 | **approved** | `v-r4/logs/ac16-final.log` A |
| AC-16 重做路径（R-a/R-b） | **FAIL：D-2 未修**（解组/多步撤销后第二次 Ctrl+Shift+Z 无请求、按钮置灰）；approved 的 AC-23 是在同一份未修 D-2 的 board.ts 上取得 | `v-r4/logs/ac16-final-rab.log`、`d2-redo/README-r3.md`、`r3-browser-before-ra/rb.log` |
| AC-14 | **approved** 27/27 | `v-r4/logs/d1f-full.log` |
| AC-29 复制主线 | PASS（执行者第 3 轮复测） | `ac29-group-line/payloads/main-*.json`、`undo-undo-1-wire.json` |
| AC-29 三项 + R5-N7 | **FAIL，阻断，迭代 3 必修** | `verify-main-r3-final2.log`（27/3）、`verify-undo-r3-final2.log`（5/6）、`main-drag-wire.json`、`main-undo-wire.json`、`undo-undo-2-wire.json` |
| AC-20 / AC-3 | PASS | `lead-ac/logs/ac20-ac3.log`、`payloads/ac20-ac3-checks.json`、`ac3-caret.json`（§11.11） |
| R5-N5 同页重开后撤销 | **证据不一致，不能作为缺陷登记（PRD §11.15，撤销 §11.14.2）**：K5z（关闭前已记录 `undo=1`）重开后一次 `undoRemove` 成功；n7、v-r4 重开后 `undo=0`、无请求，但未记录关闭前历史，证据不足以登记；不阻断，不入迭代 3 必修 | `v23-final2/payloads/k5z-before.json`、`k5z-reopened.json`、`k5z-after-ctrl-z.json`、`k5z-checks.json`；`n7-ac16-undo/payloads/undo-again.json`；`v-r4/payloads/ac16-a-esc-reopen.json` |
| A-2 拖动历史粒度 | **未定**（不计 PASS） | `d2-redo/README-r3.md` §5 |
| 回归 R0/R12/R13/R17/R29/R3 | PASS | `v-r4/logs/regress-final.log`、`probe-r17b.log` |
| **整体** | **不可发布**：阻断 D-2（AC-16 重做路径）、AC-29 三项、R5-N7；发布选项 P-1 修复后再发（推荐）/ P-2 用户书面接受已知问题后发布，见 PRD §11.14.4 | — |

> R5-N5 口径更新（2026-12-11，PRD §11.15）：上表 R5-N5 行已改为“证据不一致、不登记缺陷”；交付说明不再写“重开后撤销历史不稳定”。D-2、AC-29 三项、R5-N7 的阻断结论不变，整体仍不可发布。上方 2026-12-10 及更早段保留为历史。

---



# 画板迭代 2 · 交付状态摘要（2026-12-10 · 本轮：AC-23 与 AC-16 收口为已知缺陷，AC-32 通过，AC-29 仍在修）

> 产品：张小龙。**当前口径见 `docs/PRD/board.md` §11.10**（AC-23 用户决定登记为已知缺陷、风险与迭代 3 修复/重验入口）与 §11.9（AC-32 结论、AC-23 验收口径、剩余阻断项与已知缺陷 K-1/K-2）；§11.8 保留为上一轮全量验收历史（「不可发布」判定及四项阻断）。全量验收表见 `docs/reviews/board-iter2-final.md`（§10 为上一轮复核，§11 为上一轮最终，§12 为 p8 落地）。依据：`artifacts/r4-ac23/README.md`（AC-23 两次修复后 FAIL）及其 `logs/ac23-s1.log`、`ac23.log`；`artifacts/d1v-final3/README.md` 第 3 次尝试最终版（rejected）及其 `logs/`、`payloads/`；AC-32 依据 `artifacts/r4v-ac32/README.md`（独立验证 19/19 PASS，approved（有保留））；`artifacts/v18b-verify/`、`artifacts/d1-root/` 为历史/旁证。

## 结论（2026-12-10 历史，与上方当前口径冲突时以当前口径为准）

**AC-23 已按用户 2026-12-10 决定收口为已知缺陷**：用户原文「本轮先收口，AC-23 留作已知缺陷交付并在 PRD 里注明」。AC-23 **不再作为本轮发布阻断，也未通过**——新建→`Ctrl+Z`→`Ctrl+Shift+Z` 后库行 id 从 14 换为 15，wire 是 `insert` 而不是 `tryRestore`；位置尺寸一致、刷新后为新行；UI 按钮、`Ctrl+Y`、多轮撤销均换 id（`artifacts/r4-ac23/README.md`、`logs/ac23-s1.log:3-12`、`ac23.log:15,17,19,30`）。影响面：重做后同一对象行身份变化，评论/引用/协作光标等以行 id 为锚点可能失效。待核查风险：库中残留带 `recover_nonce` 旧行是否被导出/复制/快照/协作广播过滤（未全面核查）；协作端收到 `undoRemove` 后行为未独立验证；原行 purge 后重做 400 的提示未浏览器取证。迭代 3 修复入口见 PRD §11.10.4（`stores/board.ts` `redoStep` 与 `undoRemove`→`tryRestore` 语义，先补 mock wire 单测），重新验收沿用 §11.9.2。

**AC-32 上轮产品验收结论维持：通过（有保留），R3-5 关闭**——锁定→点击可选中/无手柄/拖不动→工具栏按钮或 `Ctrl+L` 解锁→可选可拖落库→刷新保持，由独立验证 `artifacts/r4v-ac32/`（自建环境 19/19 PASS）覆盖；只读账号无入口。「组内含锁定成员拖动」转迭代 3 P2 组锁定语义，不阻塞 AC-32。

**AC-16 已按负责人 2026-12-10 补充决定收口为已知缺陷（K-2，不再修、未通过）**：`Ctrl+G`→拖组→`Ctrl+Shift+G` 解组后，一次 `Ctrl+Z` 不回建组（两 shape 仍 `parent=null`、刷新仍无组，`artifacts/d1v-final3/logs/reg-final-c.log`、`payloads/ac16-undo.json`、`ac16-reload.json`）。影响：用户误以为已撤销解组，实际分组仍缺失，后续整组拖动/选中行为与预期不符；不再作为本轮发布阻断，迭代 3 修复待排。

**AC-29（修订口径：A+B+连线编组复制）仍在修，待结果**：结论以该子任务的质量结果与 PRD 后续追加为准，本页不预写通过/失败。AC-20 与 AC-3 光标部分仍无独立证据，记为发布前提。R1/R2 维持不阻断（迭代 3 P2）。

**整体状态：仍不可发布。** 剩余阻断为 AC-29（修订口径，未完成），加上 AC-20、AC-3 光标部分未覆盖（发布前提）。AC-23、AC-16 作为已知缺陷随迭代 2 交付，不参与本轮改判，也不写成通过。已知缺陷影响摘要：K-1 重做换行 id 可能使评论/引用/协作光标等行 id 锚点失效，且残留 `recover_nonce` 旧行在导出/复制/快照/协作路径的可见性未核查；K-2 解组撤销后分组不恢复，用户误判撤销状态。改判条件：AC-29 在最终源码重建并重启的 jar 上由独立验收 PASS、AC-20/AC-3 补证后，由产品在 PRD 追加复核结论。

### 最终口径（2026-12-10，d1v-final3 第 3 次尝试）

| 项 | 状态 | 证据 |
| --- | --- | --- |
| AC-17 连线吸附/端点拖动/跟随 | **PASS** | `d1v-final3/logs/a17.log` 19/19、`payloads/C2-*.json`、`C3-*.json` |
| AC-29 单对象副本与独立移动 | **PASS** | `d1v-final3/logs/a29.log` A1–A8、`payloads/a29-rows-*` |
| AC-29 修订：含组+连线整体复制 | **FAIL（阻断）** | `logs/reg-b6.log`、`payloads/a29b6-group-wire.json`、`a29b6-copy.json` |
| Java insert / 负 id updateData / remove / purge / 权限 | **PASS（后端路径）** | `d1v-final3/logs/java.log` 18/18、`payloads/java-*.json` |
| AC-12 框选完整包含 | **PASS** | `logs/reg-final-d1-a.log` 3/3 |
| AC-13 整体移动相对位置 | **PASS** | `logs/reg-ac13.log` 2/2 |
| AC-14 手柄扩宽 / Shift 等比 | **PASS** | `logs/reg-final-d1-a.log` 2/2 + D1 12/12 |
| AC-16 分组/整组拖动/解组 | **FAIL（阻断）**：解组撤销不回建组 | `logs/reg-final-c.log`、`payloads/ac16-undo.json`、`ac16-reload.json` |
| AC-18 置底后刷新遮挡 | **PASS（顺序）**；遮挡后点击未覆盖（U3） | `logs/reg-final-c.log`、`logs/reg-final-d1-a.log` b14 |
| AC-20 新建对象刷新保持 | **未覆盖** | 第 3 次尝试无 AC-20 日志；p7 只读核对仅参考 |
| AC-23 撤销/重做/刷新 | **FAIL（已知缺陷，非阻断，未通过）**：重做换行 id，wire 为 `insert`；用户决定本轮先收口 | `artifacts/r4-ac23/README.md`、`logs/ac23-s1.log:3-12`、`logs/ac23.log:15,17,19,30`；PRD §11.10 |
| AC-32 锁定判定 / 界面解锁 | **FAIL（阻断）**：判定 PASS、界面入口缺失 | `logs/reg-final-c.log`、`payloads/ac32-ctrlL.json`、`ac32-api-unlock.json` |
| AC-3 退出后光标 | **未覆盖（光标部分）** | 第 3 次尝试未测 |
| R1 连线行框不随端点更新 | P2 遗留，迭代 3，不阻断 | README §7-R1、`payloads/C2-row.json`、`C2-reload.json` |
| R2 按下即拖首批对齐按下点 | 不阻断，交互口径，迭代 3 P2 打磨 | README §7-R2、`payloads/a29-overlap-first-ops.json` |

<details>
<summary>上一轮问题清单（保留作历史；与上方本轮口径冲突时以上方为准）</summary>

| 项 | 状态 | 证据 | 性质 |
| --- | --- | --- | --- |
| D1 / R3-15 手柄命中、单击、尾步移动 | **已修**（历史行；最终见 d1v-final3 `reg-final-d1-a.log` 12/12） | `artifacts/d1-root/logs/verify-se-final2.log`（15/15）、`payloads/se-request-final2.json`、`payloads/b14-*-final2.*`；`artifacts/d1-root/report.md` §一/§二/§四 | 执行者自测；sha 与 d1v-full2 开始快照一致 |
| C1 / R3-4 含分组+连线整组粘贴 | **已修** | `artifacts/v18b-verify/README.md`（16/16，`logs/paste-r3.log`、`paste-r4.log`）；`artifacts/c1-paste/report2.md`「最终收尾」 | 独立 PASS（组粘贴路径） |
| AC-17 连线端点拖动 / 跟随 | **FAIL，仍阻断** | `artifacts/d1-root/logs/verify-conn-final2.log`（1 PASS/2 FAIL）、`payloads/connector-rows-final2.txt`：落库 `to=(600,350)`、`toNodeId=487(A)`，松手点被覆盖 | 执行者自测 FAIL；根因推断在 `stores/board.ts attachConnector`，待修复后独立重验 |
| AC-29 单对象副本独立拖动 | **已修（单对象）** | `artifacts/d1-root/logs/verify-copy-final2.log`、`payloads/copy-rows-after-drag-final2.txt`（原件 `560 430`、副本 `524 424`）；组粘贴见 C1 行 | 执行者自测；整组后单对象拖动待重验 |
| AC-23 撤销删行 / 重做 / 刷新 | **无本轮通过证据** | `artifacts/v18b-verify/README.md` AC-23 行、`logs/ac23.log`：点击落点错误即 FAIL | 待 d1v-full2 |
| AC-32 锁定判定 / 界面解锁 | **无本轮完整结论** | `artifacts/v18b-verify/README.md` AC-32 两行、`logs/regress-32-17.log`：锁定判定 PASS，但刷新保持+解锁 FAIL 且同表注明脚本断言无效 | 待 d1v-full2；R3-5 界面解锁入口未关闭 |

AC-13、AC-14、AC-16、AC-18 在 v11 为 FAIL，D1 修复后**待 d1v-full2**；v11 推翻的 AC 见下段历史。

> 下表、v11 段与「口径修订」保留为历史记录；与上段冲突时以上段与 PRD §11.7 为准。v11 推翻的 AC：AC-13（相对位置）、AC-14、AC-16、AC-17、AC-18、AC-29（单对象）；AC-23 降级待最终版本重验；AC-32 仅锁定判定部分维持。

</details>

## 历史摘要（b6 第 2 轮，2026-12-09 05:12–05:35）

迭代 2 的 P0 主流程当时在 jar（`artifacts/b6-verify/r2-verify.jar`，哈希见该 README）上独立通过，确认上一轮唯一的 P0 阻塞 AC-23 已关闭；另有 4 项用户可感知或数据语义问题进迭代 3 首轮。该结论已被 v11-final 复核推翻。

<details>
<summary>可作为发布依据的 AC（历史：b6/VI2/迭代 1 口径，已被 v11 复核推翻；本轮不采用）</summary>

| AC | 结论 | 证据 |
| --- | --- | --- |
| AC-3 | 通过（Esc 分层：有选区先清选区，无选区关闭）；退出后光标位置待回归 | 第 2 轮 `r2-escape.log` |
| AC-4 | 通过（reader 打开画板只读，无编辑态、拖拽/Delete 无 op） | 第 2 轮 `r2-reader.log`、`r2-out/r2-reader.png` |
| AC-14 / AC-15 / AC-16 / AC-17 / AC-18 | 通过（含旋转刷新保持、分组、连线跟随、层级） | 第 2 轮 `r2-run-14.log`、`r2-rotate.log`、`r2-run-16.log`、`r2-run-17.log` |
| AC-23 | 通过（撤销删库行、重做重建原位、刷新只剩 1 图） | 第 2 轮 `r2-run-23.log`、`r2b-run-23.log`、`r2-rest-remove.log`（22/22） |
| AC-24 / AC-25 / AC-26 | 通过（权限 4xx、6000 上限提示单次且不重试、评论定位） | 第 2 轮 `r2-ac25-full.log`、`r2-toast.log`；VI2 |
| AC-27 / AC-33 | 通过（PNG 含视口外对象、PDF A4 完整） | 第 2 轮 `r2-export.log` |
| AC-29（单对象） | 通过（偏移 24、副本置顶、刷新独立） | 第 2 轮 `r2-copy.log` |
| AC-32（锁定判定） | 通过（不可选中/不可拖/框选全选排除/刷新保持/API 解锁恢复） | 第 2 轮 `r2-run-32.log` |
| AC-11 / AC-12 / AC-13（相对位置）/ AC-28 | 维持上轮独立通过（本轮未重跑） | `docs/reviews/board-iter2-final.md` §1 |
| AC-31 | 执行者自测通过，待独立复验 | b4b `insert-image-report.md` |

</details>

## 迭代 3 首轮必修（P0）

复发回归（v11-final 复核后更新，完成口径与重验 AC 见 PRD §11.6）：

1. **R3-15（新增）按下命中错序**：同一对象第二次单击落空、图内起框吞后续点击（`core-d5.log`）；重验 AC-13/14/16/17/18/29/32，冒烟 AC-9、AC-12。
2. **R3-3（修订）多选拖动落点**：v11 三对象拖动不落库（`0/0`）、远处对象位移 `(1050,30)`、110% 拖不动，比原先「翻倍」更严重；重验 AC-13、AC-29。
3. **R3-4（修订）含分组+连线整体复制**：浏览器批次仍 400（REST 可成功）；失败不再误报「已粘贴」已通过，作为回归项；重验 AC-29 全量。
4. **R3-5（修订）AC-32 界面解锁入口**：锁定后无界面解锁路径，API 解锁后因命中错序也选不中；重验 AC-32 完整流程。
5. **R3-16（新增，P1）置底不落库**：重验 AC-18。**R3-17（新增，P1）连线跟随**：重验 AC-17。
6. **R3-6（修订）`purge` 500 与 AC-23**：含分组页面永久删除 500 未变；AC-23 只在 v11 较早版本 PASS，须在最终版本与重建后的 8791 jar 重验。
7. **R3-1 / R3-2 迭代 3 原定主交付**：在迭代 2 重验通过前不进入验收。

其余 P1/P2（被拒后编辑滞留、含组编辑 400、回归补齐、调试钩子清理、导出质量）见 PRD §7「迭代 3 P0 / P1 清单」。

## 口径修订

- AC-32：增加「界面可达解锁入口」要求，验收为 锁定 → 画布点不中 → 界面入口解锁 → 可选可拖 → 刷新保持。
- AC-29：增加 分组+连线整体副本、Ctrl+Z 一次撤销、失败不提示成功。

## 发布条件（2026-12-11 · 最终：AC-23 approved，D-2/AC-29 三项/R5-N7 阻断，迭代 2 不可发布）

> 本轮口径见 `docs/PRD/board.md` §11.12、§11.12.7 及 §11.13（2026-12-11）。依据：`artifacts/v-r4/README.md` 与 `logs/ac16-final.log`、`ac16-final-rab.log`、`ac23-final.log`、`d1f-full.log`、`regress-final.log`；`artifacts/d2-redo/README-r3.md`、`logs/r3-browser-before-ra.log`、`r3-browser-before-rb.log`、`r3-probe-1key5.log`；`artifacts/n7-ac16-undo/payloads/undo-again.json`；`artifacts/ac29-group-line/logs/verify-main-r3-final2.log`、`verify-undo-r3-final2.log`。`board.ts` 当前 md5 `981f6b9f4ce9b301fd06c730131df094`（与 d2 基线一致）。

**不可发布。**（§11.13 最终判定）

- **已知缺陷（阻断，迭代 3 必修）**：
  - **D-2**：解组/多步撤销后第二次 `Ctrl+Shift+Z` 无请求、重做按钮置灰（第一次重做正常）；修复 3 轮未收敛，`board.ts` 已回基线（`v-r4/README.md` D-2、`d2-redo/README-r3.md`、`r3-browser-before-ra/rb.log`、`r3-probe-1key5.log`）。阻断 AC-16 重做路径与 AC-23 二步重做。
  - **AC-29 三项**（修订口径本轮不成立）：整组拖动副本线不跟随、拖动后 Ctrl+Z 不发请求（R5-N7）、Ctrl+G 撤销不解组（`ac29-group-line/logs/verify-main-r3-final2.log` 27/3、`verify-undo-r3-final2.log` 5/6、`payloads/main-drag-wire.json`、`main-undo-wire.json`、`undo-undo-2-wire.json`）。本轮不再修，迭代 3 首轮必修（R3-4 重开）。
  - **AC-23 主路径**：已不再是阻断——`v23-final2` 在冻结树 md5 `981f6b9f4ce9b301fd06c730131df094` 上 **approved**（K1 13/13、K2b/K3/K4/K5/X2/S3b/S4/X1 PASS；S3b/S4/X1 首轮 FAIL 为判据 V-1，修正后 46/46，`logs/fix-20261211-062630/n8.log`）；approved 是在 D-2 未修的同一份 `board.ts` 上取得，D-2 仍在（见 PRD §11.14.1）。
- **已知缺陷（不阻断，随交付登记，迭代 3 必修）**：R5-N5 同页重开后撤销**条件性存在**——K5z 重开后 Ctrl+Z 发 `undoRemove` 并生效（`v23-final2/payloads/k5z-checks.json`、`k5z-after-ctrl-z.json`），n7/v-r4 的解组撤销后/拖组后重开历史为空、无请求（`n7-ac16-undo/payloads/undo-again.json`）；不得写“一律无请求”，交付说明按“重开后撤销历史不稳定”写明。
- **未定**：A-2 拖动历史粒度（多帧 transform 是否一个撤销步），不计 PASS，迭代 3 首轮定口径（`d2-redo/README-r3.md` §5）。
- **已具备（独立验证）**：AC-14 PASS（`v-r4/logs/d1f-full.log` 27/27）；AC-16 主场景 PASS（`v-r4/logs/ac16-final.log` A）；AC-20/AC-3 PASS（§11.11）；AC-29 复制主线 PASS（执行者第 3 轮复测）；回归 R0/R12/R13/R17/R29/R3 PASS（`regress-final.log`）。
- **发布选项（§11.13.4）**：P-1（推荐）修复 D-2 与 AC-29 三项、`v23-final2` 独立终验后发布；P-2 用户书面接受 D-2、AC-29 三项、R5-N5 作为已知问题后发布（须 `v23-final2` 主路径终验 PASS、交付说明列明、产品改判记录）。
- **口径变更**：AC-14「角柄两轴、边柄单轴」；AC-16「组行 id 不变」不作验收口径、重做按栈顶步逐次重放核对；AC-23 跨整页刷新重做不在本轮要求内（§11.9.2 第 3 条作废）；Ctrl+G 只编组选中项，不隐式拉入线另一端对象。
- **改判条件**：D-2 修复并由 `v-r4` 重验 R-a/R-b；AC-29 三项修复并独立重跑；（AC-23 终验已满足）；`board.ts`/`BoardEditor.vue` 变更后重跑 AC-23 K1/K3/K5 与 R0；产品追加复核。修复项关闭不等于 AC 通过。详见 PRD §11.13.5。

<details>
<summary>上一版发布条件（2026-12-10 最终，保留原文）</summary>

## 发布条件（2026-12-10 最终 · 历史，已被上方 2026-12-11 最终节取代）

**不可发布。** 可发布依据：AC-17、AC-29 单对象、Java 写入路径、AC-12、AC-13、AC-14、AC-18（遮挡顺序）。
- **迭代 2 内必须修复（阻断）**：#1 AC-23 重做换 id；#2 AC-16 解组撤销不回建组（新登记 R3-18）；#3 AC-29 修订口径连线编组复制（R3-4）；#4 AC-32 界面可达解锁入口（R3-5）。
- **已关闭**：R3-15（D1 12/12，`logs/reg-final-d1-a.log`）、R3-17（`logs/a17.log` 19/19）、R3-6 purge 部分（`logs/java.log` J6/J7）、R3-3 多选落点（`logs/reg-ac13.log` 2/2）、R3-16 置底落库（`logs/reg-final-c.log`、b14）。
- **未覆盖**：AC-20、AC-3 光标部分（发布前提须补独立证据）；AC-1/2/4~11/15/19/24~28/31/33 本轮未回归（迭代 3 R3-9）；U2/U3/U5 不阻塞、U1 随阻断项 3 关闭、U4/U7 迭代 3 回归。
- **迭代 3 修的遗留**：R1 连线行框同步（P2）；R2 首步对齐按下点（P2 打磨，需用户确认是否改为立即位移）。
- **改判规则**：4 项阻断修复且独立验收 PASS + AC-20/AC-3 光标补证后，由产品按 §11.8 同一口径追加复核结论再改判；修复项关闭不等于 AC 通过。

<details>
<summary>上一版发布条件（2026-12-09/12-10 历史，保留原文）</summary>

**2026-12-09 复核：C-3 已触发，判定「不可发布」。** 重新转为可发布的条件（2026-12-10 更新，详见 PRD §11.7）：
- ~~R3-15 按下命中错序~~ 已关闭（D1，`verify-se-final2.log` 15/15）。
- ~~R3-4 含分组+连线整组复制~~ 已关闭（`v18b-verify` 16/16）。
- 仍阻断：R3-17（AC-17 连线端点拖动，`verify-conn-final2.log` FAIL）、R3-3（多选拖动）、R3-5（界面解锁入口）、R3-6（`purge`/AC-23）。
- R3-16（置底落库）待 d1v-full2；AC-13、AC-14、AC-16、AC-18、AC-23、AC-29（整组后单对象）、AC-32 由独立验收在最终代码重建并重启的 jar 上重验通过；此前不进入迭代 3 P0 新功能验收。

（以下为原条件，保留作历史）
- C-1：R3-6 修复并在含分组画板验证；AC-23 目标环境复查。
- C-2：R3-3/R3-4/R3-5 修复并独立复验。
- C-3：`artifacts/v11-final/README.md` 出具后复核本判定；有 FAIL 则改「不可发布」并报负责人。

</details>

</details>

## 待用户决定（≤5）

| # | 问题 | 选项 | 建议 |
| --- | --- | --- | --- |
| Q-1 | 锁定对象解锁入口放在哪 | (a) 选中面板/顶栏恒显「锁定对象」菜单；(b) 点击锁定对象只选中不拖动；(c) 图层面板 | **(a)**：不改锁定判定，约 0.5–1 人天 |
| Q-2 | 组+连线复制在迭代 3 的第几位 | (a) 与协同并列 P0 首轮；(b) 排在协同之后 P1 | **(a)**：AC-29 修订后是迭代 2 的未完成验收项 |
| Q-3 | `purge` 删除失败是否阻断迭代 3 上线 | (a) 阻断；(b) 随迭代 3 P1 修 | **(a)**：删除/隐私语义错误 |
| Q-4 | AC-31 是否需要补独立浏览器复验 | (a) 需要；(b) 以执行者自测为准 | **(a)**：作为发布依据的唯一待独立项 |
| Q-5 | 多选拖动若迭代 3 首轮仍未修好 | (a) 以已知问题发布并写入说明；(b) 继续阻断 | **(a)**：影响落点但不影响已交付的其他能力 |

**负责人已决定（v11 复核后，2026-12-09）**：R3-15（按下命中错序）作为迭代 2 交付前 P0 优先修复；修完后跑完整重验清单 AC-13/14/16/17/18/23/29/32、冒烟 AC-9/AC-12、`core.mjs d5`；不做「可能只影响已列 AC」的豁免。详见 PRD §11.6。Q-5 按继续阻断处理。

---

