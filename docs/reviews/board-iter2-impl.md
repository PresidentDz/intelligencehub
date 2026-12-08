# 画板迭代 2 实现与验证记录（2026-12-08）

> 记录人：负责人会话（实现与自查）。范围：分支 `feature/board-master`（基于 master `d42ddfd`，含合并提交 `c4c8859` 之后的修复）。
> 证据来源只有两种，文中逐条标注：**单测**（`web/ npm run test:board`）与**本人浏览器/接口实测**（隔离栈：后端 8799、前端 5199，数据库同库不同数据；脚本在 `artifacts/a-fix2/scripts/`）。
> 未标记为 PASS 的条目一律视为**未验证**，不代表通过。

## 1. 本轮实现的缺陷与修复

| 编号 | 缺陷（现象） | 根因 | 修复位置 |
| --- | --- | --- | --- |
| D-1 | 画布上画出的连线请求 `/ops` 返回 400「画板操作参数无效」，连线不落库 | 后端把连线 `data` 的每个值都当成对象 id 解析：`{x,y}` 端点被转成字符串后解析失败；且 JSON `null` 端点经 `String.valueOf(null)` 变成文本 "null" 后被拒 | `BoardCollabService.resolveClientId` 只解析 `fromNodeId`/`toNodeId` 且要求是数字；`BoardService.integer` 先判 `null` 再判空白 |
| D-2 | 连线两端的小圆点显示位置与线本身不一致，点不到 | 线的分组按其两端左上角平移，端点圆点没有同样的平移 | `BoardStage.vue` 端点圆点放进同一平移位置的分组 |
| D-3 | 选中刚画好的连线时，线的端点被 `se` 缩放手柄盖住，无法抓住端点续连 | 手柄按下优先于端点抓取 | `boardInteraction.onHandleMouseDown`：按下点上若有连线端点，先进入连接手势 |
| D-5 | 锁定后对象再也点不中，无法选中解锁（锁定是单向门） | 锁定对象分组 `listening:false`，且锁定后清空选中 | `BoardStage.groupConfig` 改为仍可按下（拖动/删除仍被 `boardInteraction` 与 `removeSelection` 拒绝）；`BoardEditor.toggleLock` 锁定后保留选中 |
| D-6 | 点过样式面板控件后，`v`/`Delete` 等画布快捷键被控件吞掉；工具栏聚焦时 Ctrl+A 无效 | 原生控件聚焦在 window 监听之外 | `BoardEditor.onKeyDown` 把样式面板内的按键视为画布按键；`BoardStylePanel` 按下时把焦点交回画布 |
| D-4 | 解组后刷新或撤销会让画布多出一条组对象 | 解组从未删除服务端的组行，撤销却按“重新插入组”处理；组离开画布后其本地 id 无法解析 | `stores/board.ts`：解组记录 `restorable` 与组副本，撤销改为“重新挂接成员到原组行”，答复回来时画回组；`boardHistory.ts` 顺带修正旧分支对 `parentLocalId` 的误用 |

## 2. 验收标准结论（AC）

| AC | 结论 | 证据 |
| --- | --- | --- |
| AC-11 便签 9 色 / 换色落库 | 以前一轮实测通过 | `artifacts/a-fix2/r3-d4.log`（便签文本编辑、工具切换）；颜色部分见本轮 `reg` 脚本早期运行 |
| AC-13 Shift 多选整体拖动 | 以前一轮实测通过 | 本轮 `reg` 前版日志（A、B 相对位移不变并落库） |
| AC-14 手柄缩放 / Shift 等比 | **PASS**（本轮实测） | `artifacts/a-fix2/r4-d1.log`：7 条全 PASS（SE/NW/S 手柄、Shift 等比、各自撤销、重做） |
| AC-16 分组 / 刷新保持 / 成员点击选整组 / 整组拖动 / 解组 / 撤销 | **PASS**（本轮实测，D-4 修复后） | `artifacts/a-fix2/r4-ac16.log`：7 条全 PASS，含撤销后刷新仍为分组 |
| AC-17 连线吸附与跟随 | **PASS**（本轮实测，D-1~D-3 修复后） | `artifacts/a-fix2/r4-connector.log`：6 条全 PASS（画线落库、两端挂接、移动 B、移动 A、刷新后端点不变） |
| AC-18 置底并刷新保持 | 以前一轮实测通过 | 前轮 zIndex 落库并刷新一致 |
| AC-23 撤销 / 重做（缩放、插入、便签删除） | **PASS**（本轮实测） | `r4-d1.log`（缩放撤销/重做与刷新）、`r3-d3.log`（便签删除撤销/重做）；撤销按钮禁用态未单独实测 |
| AC-24 只读角色调用写接口 | **PASS**（本轮接口实测） | 只读成员插入/删除均 403「你在该空间只有阅读权限」，只有编辑成员的插入落库 |
| AC-12 框选（完整包含） | 未验证 | 待补浏览器实测 |
| AC-19 中文输入法组合态 | 以前一轮实测通过，本轮未回归 | `r3-d4.log` 覆盖工具快捷键与文本；IME 组合态见更早记录 |
| AC-25 6000 图形上限提示 | 未验证 | 需构造 6000 节点，单独安排 |
| AC-26 整板评论 → 面板 → 定位 | 未验证 | 后端 `page_id` 已确认解析为数字 id；界面链路待实测 |
| AC-27 PNG 下载 | **PASS**（本轮浏览器实测） | `artifacts/a-fix2/r5-b1.log`：导出菜单下载 `b1.png`，文件头为 PNG、7050 字节 |
| AC-28 改色刷新保持 | **PASS**（本轮浏览器实测，D-5/D-6 修复后） | `r5-b1.log`：样式面板改填充为 `#ff8800` 落库，刷新后仍为 `#ff8800` |
| AC-29 复制粘贴偏移 | **PASS**（本轮浏览器实测） | `r5-b1.log`：Ctrl+C/Ctrl+V 后出现第二个图形，偏移 (24,24)，原始图形不动 |
| AC-32 锁定 / 拖动无效 / 解锁 | **PASS**（本轮浏览器实测，D-5 修复后） | `r5-b1.log`：锁定落库、拖动后坐标不变、解锁落库 |
| AC-33 PDF 下载 | 未验证 | 与 AC-27 同一导出菜单，待补文件内容检查 |
| AC-31 插入正文图片并在 PDF 中可见 | 部分实现（页面导出把画板渲成图片，失败降级「［画板］」） | 页面导出链路本轮只做了编译与类型检查，未做浏览器导出实测 |

## 3. 当前已知未解决的问题

- 新画的连线两端若都吸附在对象中心，线上的 `data.from/to` 是“朝向另一端边界”的外部点，而线的包围盒按两点生成，视觉上线会从端点圆点外缘开始，端点圆点与线尾之间有约 8px 的空隙。功能不受影响（端点可抓、可跟随），属于观感问题，待产品确认是否修。
- 解组后服务端保留组行（仅把成员 `parent_id` 置空）。与 PRD 中“分组对象”的数量统计口径需要产品确认是否计入。
- AC-12/25/26/31/33 尚未实测，不能视为通过。
- 工具栏聚焦时 Ctrl+A 的实测：`artifacts/a-fix2/r6-d6.log`（样式面板聚焦时 Ctrl+A 选中全部 2 个对象、与画布聚焦一致；工具栏按钮点击后 Delete 生效）。

## 4. 怎样复跑

```
# 隔离栈（不要占用 8765/5173）
KB_PORT=8799 KB_DB_PASSWORD=root KB_DB_URL='jdbc:mysql://127.0.0.1:3307/zhixu_kb?...' mvn -o -q spring-boot:run
cd web && KB_API_TARGET=http://127.0.0.1:8799 npx vite --port 5199 --strictPort --host 127.0.0.1
cd artifacts/a-fix2/scripts
API=http://127.0.0.1:8799 BASE=http://127.0.0.1:5199 node a16.mjs          # AC-16
API=http://127.0.0.1:8799 BASE=http://127.0.0.1:5199 node r4-connector.mjs # AC-17
API=http://127.0.0.1:8799 BASE=http://127.0.0.1:5199 node b1.mjs            # AC-27/28/29/32
API=http://127.0.0.1:8799 BASE=http://127.0.0.1:5199 node d6.mjs            # 工具栏聚焦快捷键
API=http://127.0.0.1:8799 BASE=http://127.0.0.1:5199 node r3-d1.mjs         # AC-14/23 手柄与撤销
API=http://127.0.0.1:8799 BASE=http://127.0.0.1:5199 python3 /tmp/ac24.py  # AC-24（需库内 admin/editor/reader 账号）
cd web && npm run typecheck && npm run test:board
```
