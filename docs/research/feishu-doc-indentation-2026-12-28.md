# 飞书文档段落缩进对标与知序实现（2026-12-28）

> 目标：知序正文按 Tab 时不再插入制表符，而是参照飞书做整块缩进。
> 飞书行为依据：负责人现场实测；本轮实现与验证均在知序隔离 QA 环境完成，未重新操作飞书。

## 1. 飞书实测行为与未验证项

负责人实测确认：

- 普通段落和标题聚焦后按 `Tab`，不插入 `\t`，而是当前块缩进一级。
- 按 `Shift+Tab` 退回一级。
- 每级缩进约 `25px`。
- 每次按键可一步撤销。

本轮没有重新实测飞书的最大级数、Enter 后新段落是否继承缩进、列表/表格/代码块缩进、PDF/DOCX 导出，这些不作为飞书现网事实。

## 2. 知序实现与取舍

- **扁平数据模型**：在顶层段落和 H1-H3 上存整数 `data-indent`（1..6，0 不写属性），每级 `25px` 用 `padding-left` 实现。不使用嵌套容器或 `\t`，保证存储 HTML、版本历史、协作 OT、只读渲染和 PDF 共用同一属性。
- **键盘路径**：`BlockEditor.vue` 的 Tab 分支先保留表格单元格导航；非表格上下文交给 `blockIndent.ts`。可缩进的顶层块在一个 ProseMirror 事务内批量修改并 `closeHistory`，多块选区一次撤销/重做恢复全部；到达 0/6 边界仍消费按键，不插入 `\t`、不丢焦点。
- **非目标块零回归**：列表项继续走既有嵌套/反嵌套，表格继续跳格，代码块继续走既有处理；`planBlockIndent` 对这些顶层块返回未处理，不生成 `data-indent`。
- **Schema 与 Markdown**：`IndentParagraph` / `IndentHeading` 替换 StarterKit 默认段落和标题；Markdown 导入仍按 H1-H6 解析，随后把 H4-H6 夹到 H3；Markdown 不携带 `data-indent`，HTML 往返保留该属性。
- **服务端清洗**：`HtmlSanitizer` 放行 `p/h1-h4` 的 `data-indent`，清洗后只保留 1..6 的规范整数，0、越界和任意值被移除而块内容保留；h4 仅用于兼容既有存储/导出路径。
- **渲染与 PDF**：`editor.css` 为编辑、只读和版本对比提供 1..6 级 `25px..150px` 规则；`pdf.ts` 在离屏 PDF 宿主中镜像同一组规则。

涉及文件：

- `web/src/editor/blockIndent.ts`、`blockIndent.test.ts`、`schema.ts`、`markdownSchema.ts`
- `web/src/editor/BlockEditor.vue`、`web/src/styles/editor.css`
- `web/src/transfer/markdown.ts`、`web/src/transfer/pdf.ts`
- `src/main/java/com/zhixu/kb/common/HtmlSanitizer.java`、`src/test/java/com/zhixu/kb/common/HtmlSanitizerTest.java`
- `web/scripts/run-tests.mjs`（登记新单测）

## 3. 范围与未覆盖项

- **范围内**：可编辑/只读正文中的顶层段落与 H1-H3；Tab/Shift+Tab、0/6 边界、多块选区一次撤销、保存刷新、真实 API 回读、PDF 缩进，以及表格/列表/代码块既有行为回归。
- **故意不做**：列表、引用、表格单元格内的文字不通过 Tab 做块缩进，沿用各自既有键盘行为（表格单元格内 Tab 仍按既有 PRD 跳格）。
- **未覆盖**：DOCX 导出不输出块缩进；Markdown 导入导出不保留缩进（重新导入从 0 开始）；外部富文本复制/粘贴到嵌套块时 `data-indent` 的清理策略未专项验证；标题折叠箭头仍留在左侧折叠槽位，未跟随文字缩进；未实测飞书本身的 PDF/DOCX 与最大层级。

## 4. 验证记录

| 检查 | 结果 |
| --- | --- |
| `cd web && npm run test:board` | 通过，37 个测试文件（含 `src/editor/blockIndent.test.ts`） |
| `cd web && npm run typecheck` | 通过 |
| `cd web && npm run build` | 通过 |
| `sh src/test/run-java-tests.sh` | 通过，`HtmlSanitizerTest` 128 条断言 |
| 隔离 QA 浏览器端到端 | 通过 38 项检查 |

隔离 QA 使用独立端口与数据库（后端 `18768`、前端 `15174`、Chrome CDP `19229`、测试库 `zhixu_kb_indent_qa_20261228`，未触碰用户 `5173`/`8765` 和 `zhixu_kb`），覆盖：

- 段落与 H1-H3：Tab/Shift+Tab、1..6 级 `25px` 步进、0/6 边界消费按键、无 `\t`、焦点保持；
- 多块选区：一次 Tab 缩进全部、一次 `Cmd+Z` 全部恢复、一次 `Cmd+Shift+Z` 全部重做；
- 回归：表格 A→B→A 跳格、列表二嵌套/反嵌套、代码块既有 Tab 路径；
- 持久化：编辑后真实 API 保存内容含 `data-indent`、刷新（管理员）和只读（QA 读者）均保留并渲染 `25px`/`50px` 缩进；
- 清洗：真实 API 保存后合法 1..6 保留、0/7/负数/非数字与内联样式/事件属性剥离且文字保留；
- Markdown：H1-H6 解析与 H4-H6 夹到 H3；`data-indent` HTML 往返；
- PDF：实际调用 `pdfFromHtml`，离屏宿主计算值 `25px/50px/150px` 正确，生成 PDF 预览可见逐级缩进。

证据位于 `/tmp/janus_ui/indent_qa_20261228_a/evidence/`：

- `indent-qa-results.json`（38 项检查汇总）
- `01-admin-indent.png`、`02-reader-indent.png`（管理员与只读态截图）
- `saved-page-content.json`、`sanitizer-api-result.json`（API 保存与清洗结果）
- `indent-export.pdf`、`pdf-result.json`、`pdf-preview/indent-export.pdf.png`（PDF 文件与预览）
