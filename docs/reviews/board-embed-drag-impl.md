# 正文嵌入画板块预览可拖动实现说明（T7）

> 日期：2026-12-19　范围：正文编辑态嵌入画板块（`BoardBlock.vue`）预览内选中 / 拖动 / 保存 / 撤销重做，对齐飞书文档内嵌画板体验。
> 未提交、未切换分支；临时浏览器夹具文件与进程验证后已清理。

## 1. 改动文件清单

| 文件 | 改动 |
| --- | --- |
| `web/src/components/BoardBlock.vue` | 编辑态下把预览的 `BoardStage` 改为 `:editable="editable"`（由 `documentEditable` 驱动），启用 `embedded` 模式并传入本地 `selected` ref、拖拽预览坐标、store 控制器接线：`@update:selected`→本地选中、`@preview-drag`→`store.setDragPreview` + 本地覆盖坐标、`@transform`→`store.patchNode/patchNodes(..., true)`、`@gesture-start`→`store.beginGesture`、`@gesture-end`→`store.finishMove` + `store.clearDragPreview` + `store.endGesture`（失败 toast 并尝试 `reloadBoard`）。预览内键盘 ⌘/Ctrl+Z、⌘/Ctrl+Shift+Z 调 `store.undo(boardId)/redo(boardId)` 并 `preventDefault/stopPropagation/stopImmediatePropagation`；指针进入/离开与 canvas 捕获 `pointerdown` 聚焦预览用于判定焦点/指针归属，失焦离开后交还正文编辑器。编辑态关闭时清空本地选中/拖拽预览。双击事件保留在 `.board-block-canvas` 上（空白与图形都会冒泡到它）进入全屏编辑。 |
| `web/src/board/BoardStage.vue` | 新增 `embedded?: boolean`（默认 `false`，全屏编辑器不传即保持原行为）：`interactiveEdit` 在 embedded 下为 `false`，因此预览不显示/不响应缩放手柄、旋转手柄、快捷创建圆点、连接点、空文本占位、表格行列手柄，也不触发内联文本/标签/表格编辑事件（双击仍由 DOM 冒泡到 `BoardBlock` 进入全屏）；embedded 下忽略板内 Space/Shift 键盘监听、wheel 缩放与站内右键菜单（不抢正文滚动/右键）；`worldFromNative` 增加 `allowOutside` 参数，embedded 拖拽时即使指针移出 320px 预览框仍按 stage 逆变换继续跟随，松开时同样计算释放点；连接线标签双击仅在 `interactiveEdit` 时发 `edit-label`。 |
| `web/src/stores/board.ts` | 新增并导出 `docsVersion` ref：`ensureDoc` 新建文档与 `replaceNodes` 替换对象时自增。原因：`docs` 是普通 `Map`，预览块首次渲染时若板文档尚未创建（滚动进入视口后才 `loadBoard`），`doc` / `nodes` computed 会缓存空结果且没有响应式依赖（实测 `title` 停在「画板」、`props.nodes` 恒为 0）。读取 `docsVersion` 后标题、错误态与节点列表在加载、刷新时可靠更新。其余 op / 历史 / undo / redo 逻辑未改。 |
| `web/src/styles/editor.css` | 仅新增一条与画板块相关的规则：`.doc-body .board-block-canvas:focus { outline: none; }`（预览接手键盘焦点用于撤销重做，不出现焦点边框）。未改任何表格相关样式。 |
| `docs/reviews/board-embed-drag-impl.md` | 本说明。 |

未修改 `web/src/board/BoardEditor.vue`（全屏画板代码零改动）；未新增依赖；未改 `web/src/editor/*` 表格文件。

## 2. 实现方式与理由

- **复用同一套 canvas 交互与 store op/历史**：预览直接使用 `BoardStage` 的交互状态机（`createBoardInteraction`），选中、多选/Shift 点击、组/连线跟随、拖动阈值、释放落点、手势步骤全部由现有实现产生；`BoardBlock` 只做与 `BoardEditor` 相同的最小控制器接线。`@transform` 使用 `delayed=true` 加入 `beginGesture` 打开的步骤，`endGesture` 折叠为单个撤销步；`patchNode` 内的 `refreshFollowingConnectors` / 组框同步继续生效，因此连线跟随与全屏一致（浏览器实测：移动 Ready 形状 (+60,+40) 后连线起点从 (220,110) 更新为 (280,150)，刷新后仍保持）。
- **本地选中态**：使用块内 `selected` ref 而非全局 `store.selection`，避免页面存在多个画板块或全屏编辑器时互相覆盖。store 的 `selection` 仍只属于全屏编辑器。
- **`embedded` 模式屏蔽预览不需要的能力**：预览只保留选择/拖动/框选，不出现缩放手柄、快捷创建、连接点、内联文本/表格/标签编辑，也不会与全文编辑抢空格、滚轮或右键；`readOnly` / `documentEditable=false` 时 `editable=false`，交互入口与以前完全一致（不可选、不可拖、无选框/手柄），双击走只读阅读模式。
- **撤销/重做**：在 `window` capture 阶段监听 `keydown`，仅当焦点位于预览包装元素内或指针位于预览内且处于编辑态时处理 `z`（Shift 为 redo），停止事件继续传播，避免被正文 ProseMirror 撤销抢走；指针移出且焦点回到正文后不再拦截（浏览器实测正文输入后 ⌘Z 撤销正文文本，画板节点不变）。
- **拖拽失败处理**：`onGestureEnd` 与全屏 `endDrag` 一致地先落 `finishMove`、清 preview、再 `await endGesture`，捕获异常 toast「保存失败，已恢复本次修改」并尝试 `reloadBoard(id)` 重新拉取服务端状态；普通点击（按下未移动）不产生任何 op（浏览器实测 mock 服务端 op 计数不变）。

## 3. 验证证据

### 3.1 构建 / 类型 / 单测

在 `web/` 下执行（均通过）：

- `npm run test:board` → `ok 21 test file(s) in 11372 ms`
- `npm run typecheck` → 通过（无报错输出）
- `npm run build` → `✓ built in 1.05s`（仅既有 chunk 体积提示）

### 3.2 浏览器实测（临时 Vite 15471 + headless Chrome/Playwright，夹具已删除）

夹具在临时页面中挂载真实 `BlockEditor`（内容含 `<div data-type="board" data-board-id="1">`）与真实 `BoardEditor` 覆盖层，mock `/api/boards/1` 读写（`POST /ops` 应用 transform/updateData 到内存行并写入 `localStorage` 模拟服务端持久化，页面 reload 后保留）。初始板含 Ready 圆角矩形(101)、便签 Note(102)、Done 椭圆(103)、连接 101→103 的连线(104)。全部断言通过，无 console/page error：

1. **编辑态预览选中与拖动**：单击 Ready → 预览选中 `srv101`，未产生 op；拖动 (+60,+40) → store 节点 (100,80)→(160,120)，mock 服务端行同步为 (160,120)，连线起点跟随到 (280,150)，终点保持 (520,110)，`canUndo(1) === true`（一个撤销步）。
2. **预览内撤销/重做**：焦点在预览时 `Meta+Z` → store 与服务端节点回到 (100,80)；`Meta+Shift+Z` → 回到 (160,120)，服务端同步。
3. **刷新保持**：等待 flush 后 `page.reload()` → 重新加载的 store 节点为 (160,120)，连线起点仍为 (280,150)。
4. **双击进入全屏 + 退出后继续拖动**：双击预览空白 → 全屏 `.board-editor[data-mode="edit"]` 打开（`openBoardId=1`）；点击退出返回正文；随后直接在预览拖动 Done (-30,+50) → 节点 (490,130)，服务端保存，连线终点跟随到 (490,160)；拖动期间未误开全屏。
5. **双击图形进入全屏**：双击 Ready 图形 → 全屏打开（DOM 双击冒泡未被预览交互吃掉）。
6. **便签对象**：拖动 Note (+30,+20) → (350,110) 并保存；`Meta+Z` 在预览内撤销回 (320,90)，服务端同步。
7. **无脏数据**：点击空白不产生任何 op；未移动的点击不产生 op。
8. **失焦后撤销归还正文**：鼠标移出预览并聚焦正文段落，输入「附加」后 `Meta+Z` → 正文恢复（不含「附加」），画板节点坐标不变。
9. **只读模式（`?ro=1`，`documentEditable=false`）**：提示为「双击阅读画板」，`.board-block-canvas` 无 tabindex；单击图形选中列表为空，拖动不移动节点且 op 数为 0；双击空白打开全屏且 `data-mode="read"`，可正常退出。
10. 编辑/只读两种场景均无 console/page error（过滤 favicon 404 后为空）。

> 说明：夹具验证的是真实 `BlockEditor` + `BoardBlock` + `BoardStage` + `BoardEditor` 与 Pinia store + `api.ts` 的完整链路，仅后端替换为内存 mock；未触碰用户 5173/8765、`zhixu_kb`、其他 QA 栈或用户 Chrome 标签页。

## 4. 已知限制与未逐项覆盖

- **只读/非编辑态**保持原静态预览行为；不存在手柄/选框/DOM 叠加层（实测）。
- **表格 / 文本 / 画笔对象**：`embedded` 下 `interactiveEdit=false`，因此表格单元格/行列手柄、内联文本/标签/表格编辑覆盖层均不渲染；所有对象共用同一套 `onNodePress` 选择与拖动路径，形状与便签已实测拖动/撤销/刷新。表格节点与自由画笔在预览内未单独构造夹具逐项拖动验证，但相关渲染/命中代码路径未改（全屏编辑器与 16 个既有画板单测保持通过）。
- **Esc 取消拖拽**：未新增拖拽中途按 Esc 回滚的专门逻辑（全屏画板也无此逻辑）；`pointercancel` 沿用 `BoardStage` 的释放流程。未移动的点击与普通取消不落 op。
- **拖拽保存失败**：异常捕获后 toast 并调用 `reloadBoard` 尽力恢复；与全屏编辑器一致，store 的队列对 4xx/409 的原异步重试/拒绝策略未改。
- **全屏画板**：未改动 `BoardEditor.vue`；双击进入/退出与只读打开已实测，完整全屏内部交互回归由既有 `npm run test:board` 覆盖，未在本次夹具中逐项重放。
- **多画板块同页**：本地选中态按块隔离；store 的 `dragPreviews` 按 boardId 存储（与全屏共用同一 board 时两者不会同时可编辑，因为打开全屏会把 `documentEditable` 置 false），未做同页多板同时拖拽的并发压测。
- 未修改任何表格 P0/P1 代码或 `BlockEditor.vue`；`editor.css` 仅新增一条 board-block 聚焦规则。
