# 迭代 2 收口：负责人在最终工作区实跑核实的事实（2026-12-11）

> 本文只记录**实际执行并看到的输出**与证据路径，不新增产品判定；发布口径仍以 `docs/PRD/board.md` §11.14/§11.15 为准。
> 代码基线：`web/src/stores/board.ts` md5 `981f6b9f4ce9b301fd06c730131df094`（AC-23 独立终验同一版本，未改动）。

## 1. 命令（最终工作区实跑）

| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `cd web && node scripts/run-tests.mjs` | rc=0，**10 个测试文件全过** | `ac29Guard.test.ts` 已接入默认列表 |
| `node scripts/run-tests.mjs src/board/boardActions.test.ts` | rc=0 | D-2 相关单测在库层面通过 |
| `npm run typecheck` | rc=0 | — |
| `npm run build` | rc=0 | 仅 chunk 体积提示 |
| `mvn -o -q -DskipTests compile` | rc=0 | — |

## 2. 阻断项的最新现场现象（与 §11.14 结论对照）

### 2.1 AC-23 K1「画矩形 → Ctrl+Z → Ctrl+Shift+Z」在 c5-r5n7 现场失败

- 证据：`artifacts/c5-r5n7/logs/ac23.log`（三块新板重复同样结果）；`artifacts/c5-r5n7/payloads/ac23-k1-before-undo.json`、`ac23-k1-undo.json`、`ac23-k1-redo.json`。
- 现象：画完矩形后 `undo=[]`、`undoButtonDisabled=true`；Ctrl+Z 后无线请求（`k1-undo.json` 为 `[]`）；重做按钮随后为 `disabled`，脚本点击超时。
- 与既有结论的关系：`v23-final2` 在同一 md5 上判 AC-23 approved（K1 13/13）。两处差异在**驱动**（c5 用 `/private/tmp/c5-r5n7-driver/ac23.mjs`），因此这一条目前只能算「c5 驱动下的现场失败」，尚不能推翻 `v23-final2`，需要在同一驱动上重跑 `v23-final2` 的 K1 才能定性。
- 未定性前的处置：AC-23 的 approved 仍按 §11.14.1 记录，不改为 FAIL；但交付说明应写明「新建即撤销」在另一驱动上未复现能力，待复核。

### 2.2 组拖动后的撤销：请求发出、画布不重绘

- 证据：`artifacts/c5-r5n7/logs/probe1-first-pass.log`、`payloads/before-scene-after-undo.json`、`payloads/before-rows-after-undo.json`。
- 现象：两个矩形 + 连线 Ctrl+G → 整组拖 +60/+40（库 360,340 / 760,340）→ 点一次空白后 Ctrl+Z：wire `transform,transform` 200，库行回到 300,300 / 700,300；**画布对象为空**（`before-scene-after-undo.json` 的 shapes 映射为空）。
- 结论（事实层面）：库与画布不一致。R5-N7 在用户侧表现为「撤销后看不出变化」，不只是「按键无效」。
- 与 §11.14.3 的关系：§11.14.3 把「拖动后 Ctrl+Z 不发请求」记为 FAIL；本次看到的是「发得出但画布不跟随」，两者都指向 AC-29 的撤销/重绘链路未修，阻断结论不变。

### 2.3 Esc 键与 AC-29 的既有 FAIL 仍可复现

- `artifacts/c5-r5n7/logs/r5n7-baseline.log`：拖组后带选区按 Esc，编辑器被关闭（`closed:true`）；点选组后按 Esc 同样关闭。与「Esc 先清选区」的产品预期不一致。
- `artifacts/ac29-group-line/logs/verify-main-r3-final2.log`：**27 PASS / 3 FAIL** —— 副本线拖动不跟随（`main-drag-wire.json`）、拖动后 Ctrl+Z 未撤销原组拖动；`verify-undo-r3-final2.log` 5/6（Ctrl+G 撤销不解组）。与 §11.14.3 的「AC-29 三项」一致。

### 2.4 AC-14 与其余已通过项

- AC-14：`artifacts/v-r4/logs/d1f-full.log` 27/27 PASS（独立栈，se +80/+40 → 250×136、x/y 不变）。
- AC-16 主场景：`artifacts/v-r4/logs/ac16-final.log` approved；重做路径 FAIL（D-2）。

## 3. 未完成

- 本轮两次派出的浏览器复核（`v24`/`v25`）与 T-board 根因表均未产出文件，相关结论未在本轮重测。
- 迭代 3 首轮的阻断修复（D-2 / AC-29 三项 / R5-N7、AC-13 110% 拖动）尚未开始或未交付；`board.ts` 仍为 `981f6b9f…`。
