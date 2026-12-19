# 正文表格 P0 数据保真实现说明（T4）

> 对应 PRD：`docs/PRD/editor-table-feishu-parity.md` §0/§2/§3.1 F-01～F-07、§4.3、§6.1 AC-01～AC-08、AC-29（纯函数/构建部分）
> 日期：2026-12-19　范围：P0 数据保真（后端白名单、schema/CSS 全链路、共享纯函数、复制序号、PDF/Word/Markdown 导出、存量兼容）
> 未做（留给后续 T5/T6 / 运维）：F-10～F-22 交互与工具栏 UI、后端实际部署重启 8765、知识库回填。

## 1. 改动文件清单

| 文件 | 改动 |
| --- | --- |
| `src/main/java/com/zhixu/kb/common/HtmlSanitizer.java` | `th`/`td` 白名单新增 `data-bg-color`、`data-text-align`、`data-valign`；clean 后按值校验并归一（色板 3+16、对齐 `left/center/right`、垂直 `top/middle/bottom`）；非法值移除、单元格内容保留；不放行 `style`，既有规则不变 |
| `src/test/java/com/zhixu/kb/common/HtmlSanitizerTest.java` | 新增 POJO 单测（Surefire JUnit3 provider 可直接运行，无需新增依赖）：AC-01 原样样例、全部 19 色、大小写/rgba 归一、非法色/对齐、注入（style/onclick/script/iframe/javascript:）、F-07 存量属性、`plainText` |
| `src/test/run-java-tests.sh` | 不依赖 Maven 测试框架直接运行 `HtmlSanitizerTest` 的脚本 |
| `src/test/table-export-check.mjs` + `src/test/table-export-fixture.ts` | 浏览器端导出验证脚本：用真实 schema/CSS/PDF/Word/Markdown 导出器在 headless Chrome 跑 AC-04/05/06/08 与 schema/CSS 断言，检查 PDF MediaBox、docx XML、Markdown 文本；临时文件自动清理 |
| `web/src/editor/tableModel.ts` | 新增共享纯函数模块（见 §2） |
| `web/src/editor/tableModel.test.ts` | 新增纯函数单测，已接入 `web/scripts/run-tests.mjs`（`npm run test:board`） |
| `web/scripts/run-tests.mjs` | 默认测试列表加入 `src/editor/tableModel.test.ts` |
| `web/src/editor/schema.ts` | 新增 `verticalAlign`（`data-valign`）属性；`backgroundColor`/`textAlign`/`verticalAlign` parse/render 都走共享校验与归一；移除单元格内联 `style` 输出（存储/协作/历史/只读均以 data 属性为准，渲染交给 `editor.css`） |
| `web/src/styles/editor.css` | 新增 `[data-valign]` 三条规则、19 色 `[data-bg-color]` 渲染规则（旧 3 色 + 飞书 16 色，含 3 个 rgba 原值）；吸顶格背景改用 `--cell-bg`；使带背景色的吸顶格保持背景色 |
| `web/src/transfer/pdf.ts` | 导出宿主预处理 `preparePdfTables`：拍平 `.tableWrapper` 裁切、按 `colwidth` 定宽并超页宽等比缩放、注入序号文本（导出副本，不改存储）、应用 `tr[height]`、吸顶拍平、清洗导出副本的 `style`/非法值；导出样式移除强制 `width:100%`/`col { width:auto }` |
| `web/src/transfer/docx.ts` | 列宽按 `colwidth` 比例换算 DXA（支持跨列与无 colwidth 等分回退）；`w:shd` 校色/含 rgba 合成；`w:jc`（段落级单元格对齐）；`w:vAlign`；保留 `gridSpan`/`vMerge`/`tblHeader`；表头默认底纹 `F5F6F7`；序号列输出「序号」/1..n |
| `web/src/transfer/markdown.ts` | 导出前对表格 JSON 做变换：合并格展开为矩形（锚点保留文本、覆盖格为空）、序号列写出「序号」/数字、忽略样式（清除 `align` 等属性），不改动存储 |
| `web/src/editor/BlockEditor.vue` | 仅复制/序号相关最小改动：`tableSelectionText` 接入共享序号推导（TSV 首列数字）；`decorateClipboardTableHtml` 为复制的 `text/html` 写入序号文本与等价内联样式（`data-*` 属性保留） |
| `docs/reviews/editor-table-parity-impl-p0.md` | 本说明 |

> 未修改 `pom.xml`、`web/package.json`、`.gitignore`、`docs/` 下既有文档；未新增 npm/后端依赖；未改存储格式；未触碰画板代码与测试；未切换分支/提交。

## 2. 新增纯函数 / 常量（`web/src/editor/tableModel.ts`）

- 色板：`LEGACY_CELL_BG_COLORS`（`#fff2cc`/`#d9ead3`/`#cfe2f3`）、`FEISHU_CELL_BG_COLORS`（T1 §6 实测 16 色：`#ffffff`、`rgba(239,240,241,.6)`、`#fde2e2`、`#feead2`、`#ffffcc`、`#d9f5d6`、`#e1eaff`、`#ece2fe`、`rgba(222,224,227,.7)`、`rgba(187,191,196,.5)`、`#fbbfbc`、`#fed4a4`、`#fffca3`、`#b7edb1`、`#bacefd`、`#cdb2fa`）、`CELL_BG_COLORS`（19 色）。
- 校验与归一：`normalizeBgColor` / `isValidBgColor`、`normalizeTextAlign` / `isValidTextAlign`、`normalizeValign` / `isValidValign`（hex 小写、rgba 去空白并把 `0.x` 归一为 `.x`；Java 侧同规则）。
- 渲染/导出辅助：`cellInlineStyle`（复制 HTML 内联样式）、`bgColorToWordFill`（Word `w:shd`，rgba 按白底合成）、`TABLE_HEADER_FILL='F5F6F7'`。
- 表格网格与序号：`isHeaderCell`、`layoutTableRows`（考虑 colspan/rowspan 的列起点）、`expandTableGrid`、`tableSerialPlan`（首行全 `th` 时首格「序号」不计数；数据行按行号 1..n；跨行合并的序号格只在锚点行显示、覆盖行空；非序号表返回 `null`）、`SERIAL_HEADER_TEXT='序号'`、`SERIAL_COLUMN_WIDTH=48`。
- 列宽：`parseColwidth`、`resolveColumnWidthsPx`、`scaleColumnWidths`、`scaleWidthsToTotal`（按累积比例边界取整，各列误差 ≤1 DXA，总和精确等于内容宽）。`resolveColumnWidthsPx` 同时兼容两种 `colwidth` 约定：Tiptap 原生「按跨列数数组」（如 `[150]`、`[150,100]`）以及存量/夹具中常见的「每个单元格写整表列宽列表」（如 `colwidth="48,150,100,100,100"`，此时按单元格起始列取对应项）。
- 复制：`gridToTsv`、`rowsFromTableNode`。

## 3. 验收标准对应证据

环境准备：`cd web && npm ci`（使用本地缓存，无新增依赖）；`mvn -q -DskipTests package` 在仓库根运行。

### AC-01 / AC-08（后端白名单、值校验、注入防护）

- 单测：`HtmlSanitizerTest`（5 个 POJO 测试方法，105 个断言）。
  - `mvn -q test -Dtest=HtmlSanitizerTest` → `Tests run: 5, Failures: 0, Errors: 0`。
  - `sh src/test/run-java-tests.sh` → `ok HtmlSanitizerTest (105 assertions)`。
  - 覆盖 AC-01 原样 payload：第 1 格保留 `data-bg-color="#fde2e2"`、`data-text-align="center"`、`data-valign="middle"`，`style` 剥离、内容 `x` 保留；第 2 格非法值/`onclick` 移除、内容 `y` 保留；`<script>`/`javascript:` 移除；`th`/`td` 同规则；`style`、事件属性、iframe、`javascript:` 永远不输出；全部 19 色通过、大小写与 rgba 写法归一；F-07 存量属性（`data-serial`/`data-sticky-header`/`data-sticky-row`/`data-sticky-column`/`colwidth`/`height`/`colspan`/`thead`/旧 3 色/`data-text-align`）保留，表 `style` 剥离。
- 构建：`mvn -q -DskipTests package` 退出码 0，产出 `target/knowledge-base-2.0.0.jar`。
- 导出侧 AC-08：`node src/test/table-export-check.mjs` 用原始含 `#123456`/`justify`/`baseline`/`style="background:red"` 的表格验证：
  - PDF 预处理丢弃 `style` 与非法属性、无非法背景色，合法格 `#fde2e2/center/middle` 保留并生效，内容 `BAD-VALUES-KEEP`/`GOOD-VALUES` 保留；
  - Word 解压 XML 无 `123456`/`justify`/`baseline`，合法格输出 `FDE2E2`、`w:jc=center`、`w:vAlign=center` 且文本保留。
- **部署提醒**：改动必须重新打包并重启后端（QA 独立栈/8765）后保存链路才生效；本任务未触碰用户 5173/8765。

### AC-02 / AC-03 / AC-07（背景色、水平/垂直对齐全链路与存量兼容）

- 存储/schema：`schema.ts` 的 `backgroundColor`/`textAlign`/`verticalAlign` parse/render 统一校验；DOM 只输出 `data-bg-color`/`data-text-align`/`data-valign`，不再输出内联 `style`（`generateHTML`/复制/保存 HTML 均无单元格 `style`）。
- 渲染 CSS（`editor.css`）覆盖旧 3 色 + 飞书 16 色、`left/center/right`、`top/middle/bottom`；未设置 `data-valign` 时不写属性、保持默认 `top`；带背景色的吸顶格通过 `--cell-bg` 保持颜色。
- 只读/版本历史路径：`HistoryPanel.vue:490` 以 `<BlockEditor :editable="false">` 渲染，只读/历史/协作者/编辑态共用同一 schema 与全局 `editor.css`；序号 `TableSerial` 装饰与只读 CSS 均与可编辑性无关，故无需额外渲染路径改动。
- 浏览器计算样式验证（`table-export-check.mjs`，真实 `base.css`+`editor.css`）：
  - `data-bg-color="#fde2e2" data-text-align="center" data-valign="middle"` → `background-color: rgb(253, 226, 226)`、`text-align: center`、`vertical-align: middle`；
  - 吸顶行内旧色 `#fff2cc` → `rgb(255, 242, 204)`；rgba 色 → `rgba(239, 240, 241, 0.6)`；`right`/`bottom` 生效；
  - 往返（`htmlToDoc` → `docToHtml`）保留 `data-bg-color`/`data-text-align`/`data-valign`/`colwidth`/`data-sticky-*`/`data-serial`/`data-sticky-row`/`height`，非法值解析时被丢弃；存储/往返序号格保持空文本。
- 说明：T5/T6 的工具栏 UI（16 色画刷、6 项对齐菜单）尚未实现；本任务已备好属性名（`verticalAlign`，写 `data-valign`）与共享色板/校验函数，T5/T6 直接 `setCellAttribute('verticalAlign', …)` / 使用 `FEISHU_CELL_BG_COLORS` 即可。未做存量回填（F-07）。

### AC-04（PDF 导出保真）

`preparePdfTables` 在 `pdfFromHtml` 渲染前操作导出副本（不改存储）：
- 拍平 `.tableWrapper` 的 `max-height`/`overflow`（inline `!important` + 导出样式）；
- 由 `colwidth` 计算列宽，超出页面内容宽（698px）按比例缩放，写入 `table` 宽度与 `<colgroup><col>`；
- 序号列在导出副本写入真实文本「序号」/`1..n`（带 `table-serial-export` 样式）；
- `tr[height]` 写为行高；吸顶行/单元格 `position: static !important` 并清 `top/left/z-index`；
- 保留颜色/水平/垂直对齐（CSS 数据属性规则）；重置单元格 `style` 并剔除非法值。

验证（`node src/test/table-export-check.mjs`，17 行 × 5 列夹具：序号列 48px + `150/100/100/100`，含表头行吸顶、合并格、两色、对齐、行高 80、末行文本；读数为首次运行结果）：
- `.tableWrapper`：`max-height: none`、`overflow: visible`，表格区域高度 860px（>640px，未裁切）；
- 表格宽 `498px`，列宽 `["48px","150px","100px","100px","100px"]`；
- 序号标签 `["序号","1",…,"16"]`（17 个全部存在）；
- `tr[height=80]` 生效；吸顶格 `position: static`；着色格 `rgb(255, 242, 204)`、`text-align: center`、`vertical-align: middle`；
- 实际 PDF：A4 宽 595.28pt，页高 815.70pt（因长表增高，未在 640px 处截断），文件大小约 371KB。
- 人工目检：用 `sips` 将导出 PDF 转 PNG 后目检，确认 17 行全部可见、末行「最后一行文本」在图底、序号列首格「序号」+ 1..16、表头黄色/合并格浅红、合并格居中、第 3 行更高、列宽 48/150/100/100/100 非等分、无吸顶重叠（验证时的 PDF/PNG 位于临时目录，非仓库文件）。

### AC-05（Word `.docx` 导出保真）

`docx.ts` 验证（解压导出文件的 `word/document.xml`；夹具同上）：
- `w:tblGrid/w:gridCol` 5 列：`[929, 2903, 1935, 1936, 1935]`，总和 `9638` DXA（页面内容宽），比例约 `48:150:100:100:100`；合并格 `tcW` 为跨列之和（`3504`）；
- `w:shd`：`FFF2CC`、`FDE2E2`；表头格默认底纹 `F5F6F7`；
- `w:jc w:val="center"`（单元格水平对齐）；`w:vAlign w:val="center"`（垂直对齐）；
- `w:gridSpan w:val="2"`、`w:vMerge w:val="restart"` + `w:vMerge w:val="continue"`；
- 表头行 `w:trPr/w:tblHeader`；
- 首列文本：表头 `序号`，数据行 16 个数字（含 `16`），末行文本 `最后一行文本` 存在；
- XML 无 sticky 相关标记、无非法 `123456`/`justify`/`baseline`。

说明：无 `colwidth` 时回退为等宽（总和精确等于内容宽）；未设置 `data-valign` 的单元格不写 `w:vAlign`（Word 默认顶部，与编辑器默认 `vertical-align: top` 一致）；行高 `trHeight` 属 F-34（P2）未做。

### AC-06（序号列在复制与导出中有可见数字）

- 共享推导 `tableSerialPlan` 单测覆盖：无表头从 1 递增、有表头首格「序号」且不计入、混合首行不算表头、序号格跨行合并只在锚点行显示、空表不崩溃、非序号表返回 `null`。
- 复制（`BlockEditor.vue`）：`tableSelectionText` 用同一推导把 TSV 首列替换为行号/「序号」（区域复制按对应表行号）；`decorateClipboardTableHtml` 在 `text/html` 首列写入同样文本并写入等价内联样式，保留 `data-*` 属性与合并结构。存储 HTML 不变：`table-export-check.mjs` 断言 `htmlToDoc`→`docToHtml` 往返后序号列所有单元格文本为空。
- PDF：序号文本注入导出副本（见 AC-04）；Word：首列文本「序号」/1..16（见 AC-05）；Markdown：首列输出「序号」/1..16（见下）。
- Markdown（`node src/test/table-export-check.mjs` 输出 `out.md`）：表头 `| 序号 | 名称 | ... |`，数据行首列 `1..16`；合并格展开为矩形：锚点行 `| 1 | 合并格 |  | c1 | d1 |`，被覆盖行 `| 2 |  |  | c2 | d2 |`；分隔行无 `:`（忽略单元格对齐）；无 `style`/`data-*` 属性残留；末行文本保留。
- 已知局限：复制路径本次通过共享纯函数单测、schema 往返与 typecheck 验证；完整浏览器剪贴板交互由 QA（AC-06 浏览器步骤）复验。

### AC-29（纯函数/构建部分）

- `cd web && npm run test:board` → `ok 17 test file(s)`（含画板 16 个既有测试、`articleHistory`、`tableModel` 新增测试，全部通过）。
- `cd web && npm run typecheck` → 通过（无输出错误）。
- `cd web && npm run build` → `✓ built`。
- `mvn -q test` → `Tests run: 5, Failures: 0, Errors: 0`；`sh src/test/run-java-tests.sh` → `ok HtmlSanitizerTest (105 assertions)`。
- `mvn -q -DskipTests package` → 退出码 0。
- `node src/test/table-export-check.mjs` → `ALL CHECKS PASSED`（54 项检查）。
- 新增纯函数单测覆盖：色值/对齐校验与归一、Word shd 合成、剪贴板内联样式、网格布局（colspan/rowspan）、序号推导（表头/合并边界）、Markdown 网格展开、colwidth 解析/解析宽度/缩放取整、TSV 序列化、Tiptap 节点形状转换。
- 未覆盖（按分工属于 T5/T6 的 AC-29 条目）：粘贴铺开计划、均分列宽计算、拆分文本留锚点；`tableModel.ts` 已提供网格/序号/列宽/TSV 基础，T5/T6 可直接在其上扩展并补测试。

## 4. 与存量/下游的接口与注意事项

- **属性约定**：`schema.ts` 中属性键为 `backgroundColor`（`data-bg-color`）、`textAlign`（`data-text-align`）、`verticalAlign`（`data-valign`）；未设置时均不写入属性。
- **存储格式未变**：继续使用 `data-*`、`colwidth`、`height`、`data-sticky-*`、`data-serial`；不再向存储写单元格 `style`（服务端仍会剥离）。
- **后端口径**：Java 与前端色板/对齐集合、归一规则一致；新增色值必须先同时更新 `tableModel.ts` 与 `HtmlSanitizer.java`。
- **`colwidth` 兼容**：`resolveColumnWidthsPx` 同时支持每格单值数组与整表列宽列表；但 Tiptap 编辑器自身按每格 `colwidth[0..colspan-1]` 渲染，存量文档若在每格写整表列表，编辑器打开/编辑时 Tiptap 可能将其重整为每格单值（这是既有 Tiptap 行为，本次未改其模型）。PDF/Word 导出与纯函数均兼容两种写法。
- **T7a 夹具**：`FIX-LONG-A/B/PLAIN`、`FIX-LEGACY` 等用整表 `colwidth="48,150,100,..."` 写法时，PDF/Word 导出列宽比例正确（脚本已覆盖）；编辑器内几何若出现差异，按 T7a 计划记录为夹具约定差异。
- **T5/T6 接线点**：`FEISHU_CELL_BG_COLORS`/`LEGACY_CELL_BG_COLORS`、`normalizeBgColor`/`normalizeTextAlign`/`normalizeValign`、`cellInlineStyle`、`tableSerialPlan`、`layoutTableRows`、`expandTableGrid`、`gridToTsv` 均从 `web/src/editor/tableModel.ts` 导出；CSS 已按 `data-bg-color`/`data-text-align`/`data-valign` 驱动，T5/T6 只需改工具栏/命令与交互。
- **重新打包/部署**：`HtmlSanitizer.java` 改动已打包到本地 `target/knowledge-base-2.0.0.jar`，但未重启任何后端进程；部署到 QA/8765 时需重启并使用新 jar。

## 5. 验证命令汇总（复跑）

```sh
# 后端单测（两种方式均可，无需 Web 依赖）
mvn -q test -Dtest=HtmlSanitizerTest
sh src/test/run-java-tests.sh

# 后端打包
mvn -q -DskipTests package

# 前端类型检查、构建、单测
cd web && npm run typecheck && npm run build && npm run test:board

# 导出与 schema/CSS 浏览器验证（需要本机 Chrome；会临时写/清理 web 下 2 个夹具文件）
node src/test/table-export-check.mjs
```

> 验证脚本输出与生成物（PDF/DOCX/XML/MD）默认写入系统临时目录 `zhixu-table-export-check-<pid>/`，不落入仓库。
