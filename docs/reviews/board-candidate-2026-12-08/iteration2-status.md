# 迭代 2 实现状态盘点（PRD §10 摘录）

> 来源：`docs/PRD/board.md` 当前工作区版本第 672–705 行（2026-12-07 新增的第 10 节，尚未提交；git `HEAD` 中无此节）。
> 生成方式：`sed -n '672,705p' docs/PRD/board.md`，原文逐字保留，仅把一级标题降为二级以便与本目录其它文档并列。
> 性质：2026-12-07 对 `feature/board-iter2 @ f587a90` 的**代码盘点**，不是当前工作区代码的实测结果，行号属于该分支。

## 10. 迭代 2 实现状态（2026-12-07 盘点）


盘点口径：基线为 `develop @ bfb94b1`，分支为 `feature/board-iter2 @ f587a90`（WIP 提交 `2706e64` + 暂存快照 `171dfe6` + 合并提交 `03058aa` + 修复 `f587a90`）。分支相对 `develop` 只改了 5 个前端文件：`web/src/board/BoardEditor.vue`、`web/src/board/BoardStage.vue`、`web/src/board/boardModel.ts`、`web/src/board/boardOps.ts`、`web/src/stores/board.ts`，没有后端、导出、评论、快照或测试改动。

构建与静态检查：在 `/tmp` 的临时 worktree 内执行 `npm ci` + `npm run build`（含 `vue-tsc --noEmit`）通过，`mvn -o -DskipTests package` 通过；仓库内没有前端单元测试，行号均为 `feature/board-iter2` 上的行号。功能现状按代码审读判定，除标注「已验证」外均未做浏览器端实测。

| F/AC | 分支上现状 | 证据（文件:行 或 commit） | 剩余工作要点 |
| --- | --- | --- | --- |
| F-6 / AC-11 | 未开始 | `web/src/board/BoardToolbar.vue`（工具仅 `select/text/rect/roundRect/ellipse/diamond/line`）；`web/src/board/boardModel.ts:82`；分支未触及这两个文件 | 增加便签工具与 `sticky` 节点创建、9 色调色板（默认黄色）；后端 `BoardService` 已允许 `sticky` 类型，无需改表 |
| F-7 / AC-12 | 部分（框选规则已实现，未实测） | `web/src/board/BoardStage.vue:272`（`rectContains` 过滤）、`:694`；`boardModel.ts` `rectContains`/`nodeBounds`（旋转后包围盒判定齐全） | 手工验证「部分覆盖不选中」边界（触摸阈值 0.5px）并补单测；旋转对象按包围盒判定需确认是否符合飞书口径 |
| F-7 / AC-13 | 部分（多选整体拖动已实现，未实测） | `BoardStage.vue:694` 前后（`move` 发 `items[]`）；`BoardEditor.vue:83-95`；`commit 2706e64` | 验证拖动期间中间态（每次 mousemove 对每个对象各发一条 transform，待核实批内合并与 409 风险）；Shift 点选/减选行为需实测 |
| F-8 / AC-14 | 回归风险（分支引入，需先修） | `boardModel.ts:318-326` `worldToLocal` 已改为返回「相对中心」坐标，但 `BoardStage.vue:717` 拖单对象缩放手柄仍传给 `resizeBox`（`boardModel.ts` `resizeBox` 期望「相对左上角」）；`commit f587a90` 自注「R2/R3 仍待验证」 | 恢复 `worldToLocal` 的左上角语义（或改所有调用方并同步单测），回归验证 AC-14 与 Shift 等比缩放；多选框缩放 `BoardStage.vue:725` 另行确认 |
| F-9 / AC-15 | 已实现（迭代 1 已交付，分支改动了旋转相关路径） | `develop` 已有旋转手柄（`BoardStage.vue` `onRotateMouseDown`）；分支新增多选绕公共中心旋转（`BoardStage.vue` 约 745 行） | 回归验证单人/多选旋转后包围盒宽高不变；多选旋转为新增行为，需确认成员各自旋转是否符合「不变形」预期 |
| F-10 / AC-16 | 部分（分组/解组闭环已接通，未实测） | `BoardEditor.vue:131` `groupSelection`、`:143` `ungroupSelection`；`stores/board.ts:257` `groupNodes`、`:278` `ungroupNodes`；`boardOps.ts` `groupOp`/`ungroupOp`/`toWireOps`；后端 `BoardService.java:288` `reparent`、`BoardCollabService.java:217` | 验证同批 insert+group 的临时 id 解析、刷新后分组保持、组内成员不可单独选中、解组后选择语义（`f587a90` 已改）；`nodeToPayload` 现会带 `parentId`，需确认服务端对「create 时带 parentId」的校验不拒绝新组成员 |
| F-11 / AC-17 | 未开始 | `web/src/board/` 无 connector 创建代码；`boardModel.ts` 仅有 `connector` 类型枚举 | 新增连线工具、端点命中吸附、两端对象移动时重算路径；后端 `connector` 类型已在 `BoardService` 的 `NODE_TYPES` 中；端点关系建议存 `data` JSON 列，无需改表 |
| F-12 / AC-18 | 部分（置顶/置底与落库已实现，未实测；上移/下移缺失） | `stores/board.ts:310` `moveLayer`（仅 `top`/`bottom`）；`BoardEditor.vue:154`；`BoardOps.ts` `reorderOp`；`f587a90` 回写 zIndex；`BoardCollabService.java:210` reorder | 补「上移 / 下移」按钮与逻辑（相邻层级交换）；`queueOp` 中 `last === doc.pending.at(-1)` 恒为真，合并条件形同虚设，需复核多对象重排是否会被错误合并；验证刷新后遮挡关系 |
| F-16 / AC-23 | 未开始 | 分支无 undo/redo 代码；`BoardEditor.vue` 键盘处理无 `Ctrl/⌘+Z` 分支 | 按迭代 2 风险对策实现「反向 op + 走同一广播链路」，按用户动作分组（一次拖动=一步），与 `pending` 批、临时 id、分组/解组交互需专门设计 |
| F-17 / AC-27、AC-33 | 未开始 | 分支前端无 `toDataURL`/`jspdf` 调用；`web/src/board/BoardStage.vue` 无 stage 导出入口 | 前端：`stage.toDataURL({pixelRatio:2})` 下载 PNG；用已有 `jspdf` 按 A4 单页生成 PDF；需处理视口外内容与超大画布 |
| F-18 / AC-4、AC-24 | 后端已完成（迭代 1），前端只读路径需回归 | `BoardService.require` 统一 `PageService.require` 权限校验（迭代 1）；`BoardEditor` 仅在 `editable` 时显示工具栏与落 op；分支改动键盘与分组逻辑时均先判 `props.editable` | 回归验证只读成员拖拽/分组/层级快捷键均不生效；AC-24 接口 4xx 建议补集成测试 |
| F-19 / AC-25 | 后端已完成（迭代 1），前端超限提示未做 | `BoardService.java:31-33`、`:311` `assertCapacity`（6,000 shape / 600 text，单批内按表计数） | 分支未涉及；前端需捕获 4xx 展示数量上限提示，并补边界测试（第 6,000/6,001 个） |
| F-20 / AC-26 | 未开始 | `PageController.java:524` 附近评论锚点仅允许 `body/title/image`；`web/src/board/BoardEditor.vue` 无评论入口 | 后端 `anchor_scope` 增加 `board`（及 boardId 定位），前端画板工具栏加「评论」并发起评论、评论面板点击滚动到画板块；`CommentPanel.vue` 需识别 board 锚点 |
| F-21 / AC-28 | 未开始 | `BoardEditor.vue` 无样式面板；`boardModel.ts` 有 `BoardStyle` 与 `updateStyle` op，但 UI 未接 | 上下文工具栏增加填充/描边/线宽/透明度/文字颜色/字号/对齐；复用 `store.setNodeStyle` 与 `updateStyleOp` 按键合并；服务端 `updateStyle` 已就绪 |
| F-22 / AC-29 | 未开始 | 分支无剪贴板/副本代码 | 实现 `Ctrl/⌘+C/V` 与「创建副本」，副本偏移、独立 id、新 insert op；跨分组复制需决定是否连组复制 |
| F-24 / AC-31 | 未开始 | `boardModel.ts` 无导出；`PageController` 已有 `POST /api/files` 图片上传；`web/src/transfer/exporter.ts`、`pdf.ts` 未知画板 | 画板 PNG → 上传文件 → 在正文指定位置插入图片块；服务端无需大改，主要是前端接入 `schema.ts` 图片节点与导出流程 |
| F-25 / AC-32 | 未开始 | 分支无锁定字段或逻辑；`board_nodes` 无 lock 列，`data` JSON 列可放 `locked` | 用 `data.locked` 承载锁定态（避免改表）并加 `updateData` 或复用 `updateStyle` 前的 op；前端命中测试跳过锁定对象、工具栏提供锁定/解锁 |
| 后端导出兜底（PRD 6.6，F-17/F-24 相关） | 未开始 | `web/src/transfer/exporter.ts`、`web/src/transfer/pdf.ts` 无画板预处理；分支未改 | 属于页面导出链路的画板兜底，需在页面 PDF/Word 导出前把每块画板渲染成 PNG 注入临时 DOM；渲染失败降级为「［画板］」占位，不静默丢失 |
| 快照（F-23 / AC-30，迭代 3） | 未开始（迭代 2 无交付要求，仅背景） | `board_snapshots` 表已建（`BoardSchemaMigration.java:95`），但 `PageService` 写入/恢复版本时无画板快照逻辑 | 迭代 3 在 `PageService.insertVersion` / `restore` 接入快照写入与恢复 |

> 表中 F-8 一行是本盘点认为最优先的阻塞项：`f587a90` 仅改了多选框缩放的坐标换算，单对象 8 向手柄仍走修改后的 `worldToLocal`，按当前代码静态推算会把手柄拖动偏移半个对象尺寸（`worldToLocal` 去掉了 `+ width/2`，而 `resizeBox` 会再加回 `box.x`）。该结论来自代码审读，未在浏览器实测。

**结论**：可以在 `feature/board-iter2` 上续做，不建议回退到 `develop` 重做——选中/框选、多选拖动、分组/解组、置顶/置底与相应 op 编码已接通，后端 group/ungroup/reorder 已可用，前端 `vue-tsc`/`vite build` 与后端打包均通过，分支仅落后一个合并提交（无 `develop` 独有提交）。续做前需先处理：

1. 修复 `worldToLocal` 与 `resizeBox` 的坐标语义冲突（F-8 / AC-14 回归），并补 `boardModel` 的坐标换算单测。
2. 用浏览器实测分组刷新保持、多选整体拖动落库、层级刷新保持，并核对 `queueOp` 的合并条件（当前 `last === doc.pending.at(-1)` 恒真）。
