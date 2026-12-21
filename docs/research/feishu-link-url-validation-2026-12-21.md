# 飞书文档文字链接 URL 校验与标准化核查

> 日期：2026-12-21  
> 目标用户：知序知识库文章正文的可编辑成员（与 `docs/PRD/article-link-edit.md` 一致）  
> 市场/产品范围：飞书云文档桌面 Web 版正文中的普通内联超链接；覆盖「为文字添加链接（新建）」与「编辑已有链接」的地址输入，不含图片链接、画板、多维表格和移动端  
> 结论适用的生产版本：飞书 Web 文档 `1.0.18.2538`（脚本内构建信息：`release-web-2026.12.3`，build time `2026-12-15 22:25:02.152`）

## 1. 本次要回答的问题

1. 飞书文档在「为文字添加链接（新建）」和「编辑已有链接」时，到底对哪些 URL 输入放行、自动补协议或拒绝？
2. `lU`、`zE`、`gU` 与 `basic` / `onlyLink` 的真实调用关系是什么？新建和编辑是否使用不同的校验规则？
3. “确定”按钮何时禁用，错误提示文案是什么、在什么时机出现？
4. 旧调研 `docs/research/feishu-doc-link-edit-2026-12-21.md` 中哪些关于“强校验”的说法需要修正？

## 2. 证据等级与取证方式

- **已确认·官方**：飞书帮助中心公开说明或帮助页内嵌素材。
- **已确认·生产代码**：从飞书当前生产脚本 `1.0.18.2538` 直接读取函数定义、文案和调用链；本报告还使用同一脚本导出的正则表达式在本地复算输入结果。它证明该版本的线上实现，不等同于官方规范，也不保证所有租户/灰度版本一致。
- **已确认·实测**：本次没有可编辑飞书账号中的端到端交互实测，因此本报告没有「已确认·实测」条目；依赖真实界面交互的结论均不作为实测事实。
- **未验证推断**：没有可编辑飞书文档的端到端实测，或调用端映射未在脚本中追到最终入口。

本轮完成：

- 下载并检索生产脚本 [index_merged_es6.js](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（访问日期 2026-12-21，SHA-256 `cbae6f7c6d33a88e118db71254eb40d5dbe2a750b3b963a1bbea9bb390c113c4`）。
- 下载并核对中文语言包 [zh-CN.js](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/lang/zh-CN.js)（访问日期 2026-12-21，SHA-256 `4bac893c42d0a1f97cfbcedd980f925cc69e06885bcafc457ef9dccd1d78689f`）。
- 读取[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)（页面显示更新日期 2026/05/08）及[《在文档中插入网页链接》](https://www.feishu.cn/hc/zh-CN/articles/024005464952-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%8F%92%E5%85%A5%E7%BD%91%E9%A1%B5%E9%93%BE%E6%8E%A5)。
- 公开搜索未找到可核验的飞书 URL 校验专项社区证据；二手教程只泛称“输入链接并确认”，未作为结论依据。
- **未完成端到端实测**：没有可编辑账号中的新建/编辑浮层实测，未观察保存结果、按钮点击后的模态变化或 Toast 的实际出现时机。以下涉及“用户实际看到什么”的部分，除代码直接证明的禁用/返回逻辑外，均按未验证处理。

## 3. 核心结论

1. **已确认·生产代码：飞书不是“只允许完整 http/https 的强校验”。** 当前编辑浮层的按钮禁用条件是 `!(0,Ce.lU)(i.trim(),!0,!0)`；`lU(..., true, true)` 使用的是一个由邮箱、可选协议域名、localhost/IP、协议+任意主机等分支拼成的复合正则，并按整串锚定。裸域名 `example.com`、`www.example.com`、`example.com/a`、`localhost:3000`、纯邮箱 `a@b.com`、`mailto:a@b.com` 以及 `ftp://example.com` 都能通过前置校验，按钮不是禁用态。
2. **已确认·生产代码：飞书会按规则自动标准化，但没有自动补 `https://`。** 校验通过后调用 `zE(n, false)`：已有允许协议（`http/http/https/ftp/sftp/ftps/nfs/vscode/svn/git` 或 `mailto:`）原样保留；纯邮箱由 `zE` 补成 `mailto:`；其余无协议输入（裸域名、`www.` 域名、`localhost`、带端口/路径的域名）补 `http://`。提交前再执行 `encodeURIComponent`。因此“裸域名会被拦住”和“结构化分支不可达”都不成立；但“不会自动升级为 `https://`”仍成立。
3. **已确认·生产代码：`basic` 与 `onlyLink` 的 URL 校验完全相同。** 两种模式都在同一个 `Ne` 组件内，共用同一个 `renderLink`（输入框和按钮）与 `onConfirm`（校验、标准化、提交）。区别只在渲染字段：`basic` 额外渲染“文本”输入框，`onlyLink` 不渲染文本输入框。不能把两者描述成“新建强校验、编辑宽松校验”或反之。
4. **已确认·生产代码：不合法输入先在 `lU` 层被静默拦住。** 按钮 `disabled`；按 Enter 也会进入 `onConfirm` 后立即 `return`，既不提交，也不关闭浮层，不显示提示。中文文案 `CreationDoc_DocX_Block_InsertURL_Invalid_Toast = "请输入有效的链接。"` 确实存在，但它在 `lU` 通过、经 `zE` 标准化、再由 `gU` 校验失败的分支里才调用，并会关闭浮层；本轮复算的常规通过样例在标准化后都通过了 `gU`，因此不能把该 Toast 描述成“输入非法地址时立即出现”。其真实可见时机**未验证**。
5. **已确认·官方：帮助中心没有公开承诺 URL 校验、自动补协议或按钮禁用条件。** 帮助页只说明：选中已有文本后点“链接”或按 `Ctrl/⌘+K`，在提示框中粘贴或输入链接并点击“确认”；通过工具栏创建链接时在弹窗输入文本及链接；悬停已有链接 1–2 秒后点“编辑链接”修改链接并确认。具体放行/拒绝规则只能从生产脚本确认。

## 4. 生产代码调用链

### 4.1 入口模式：`basic` 与 `onlyLink`

- **已确认·生产代码**：编辑浮层组件 `Ne` 的 `renderType` 默认是 `De.hq.onlyLink`，`getDerivedStateFromProps` 与 `render()` 都以此作为默认值；`onlyLink` 渲染 `renderLink({hasLabel:false, btnText:确认})`，不显示“文本”输入框。
- **已确认·生产代码**：`case De.hq.basic` 渲染 `renderLink({hasLabel:true, btnText:确认, renderText:true})`，因此会多一个“文本”输入框。
- **已确认·生产代码**：两个分支都调用同一个 `this.renderLink`，其中地址输入框、地址按钮和按钮 `disabled` 条件完全相同；两者也都调用同一个 `this.onConfirm`。
- **已确认·官方**：帮助中心区分“为已有文本添加超链接”（选中文本后输入链接并确认）与“通过工具栏创建超链接”（弹窗输入文本及链接并确认）；但帮助页没有给出内部 `renderType` 名称。
- **未验证推断**：把“工具栏新建双字段弹窗”对应到 `basic`、把“编辑已有链接/选中文本后只填地址”对应到 `onlyLink` 是合理映射，但主脚本中未直接追到所有事件发送端，不能声称每个入口的调用映射都已实测。

### 4.2 “确定”按钮禁用与提交

组件 `Ne` 中的地址状态为 `state.link`；按钮代码为：

```js
disabled: !(0,Ce.lU)(i.trim(), !0, !0)
```

`onConfirm` 的关键顺序为：

```js
n = n.trim();
if (!(0,Ce.lU)(n, !0, !0)) return;
// 文本为空时回退为地址
e || (e = n);
// 若文本和地址都未变化，直接关闭
// 否则：
n = (0,Ce.zE)(n, !1);
if (!(0,Ce.gU)(n)) {
  Toast.show({ type: "info", key: "CreationDoc_DocX_Block_InsertURL_Invalid_Toast", content: Le });
  return void this.onClosePanel();
}
n = encodeURIComponent(n);
```

因此：

- 输入先 `trim()`，按钮可用性实时取决于 `lU`；
- 点击“确定”和按 Enter 都再次调用 `lU`；
- `lU` 不通过时不会进入 `zE`，也不会弹出 Toast；
- `zE` 之后还有一层 `gU`（非锚定正则）兜底校验，失败才会调用“请输入有效的链接。”并关闭浮层。

### 4.3 `lU` 实际使用的正则（关键纠错）

`lU` 的实现位于生产脚本模块 `829983`（导出名 `lU`），其逻辑是：

```js
function x(e, n, o) {
  let r = n ? p.f6 : p.WC;
  o && (r = new RegExp("^(" + r.source + ")$", "gi"));
  const i = new RegExp(r).exec(e);
  return !(!i || i.index !== 0);
}
```

这里的 `p.f6` 来自模块 `344429`。**关键是 `p.f6` 导出的是多个分支的并集 `A`，不是模块中那个只允许 HTTP(S) 的 `bT`/`f` 正则：**

```js
f6 => A = new RegExp(
  `${b.source}|${p.source}|${u.source}|${v.source}|${_.source}`,
  "gi"
)
```

各分支的含义：

- `b`：`mailto:` 邮箱或纯邮箱；含 TLD 白名单，并显式排除 `data:` 前缀；
- `p`：可选允许协议 + 点分域名 + 2–15 位 TLD + 可选 2–5 位端口 + 可选路径/查询/锚点；
- `u`：`localhost`（协议可选、端口可选）或允许协议 + IPv4；
- `v`、`_`：允许协议（`http/https/ftp/sftp/ftps/nfs/vscode/svn/git`）+ 非空主机 + 可选端口 + 可选路径；
- `A` 中的 `b` 分支会被 `o=true` 再包一层整串锚定。

而被旧调研误当作 `lU` 规则的那个“严格 HTTP(S) 正则”实际是模块中的 `f`，导出名是 `bT`，并不在 `lU` 的 `p.f6` 并集中；`lU` 只把 `p.f6`（`A`）与 `p.WC`（`C`）作为候选。`C` 同样是由邮箱、域名、localhost/IPv4、协议主机等分支组成的并集。

### 4.4 `zE` 自动标准化与 `gU` 兜底

`zE` 位于模块 `829983`，其核心逻辑为：

```js
function D(e, encode = true) {
  if (gU(e)) return encode ? encodeURIComponent(e) : e;
  const normalized = zA(e)
    ? e
    : xf(e)
      ? `mailto:${e}`
      : `http://${e}`;
  return encode ? encodeURIComponent(normalized) : normalized;
}
```

- `zA(e)`：判断是否以 `http?:`、`s?ftp:`、`ftps:`、`nfs:`、`vscode:`、`svn:`、`git:` 或 `mailto:` 开头；命中则保留原值。
- `xf(e)`：用邮箱正则判断是否为裸邮箱；命中则补 `mailto:`。
- 其他通过 `lU` 的输入：补 `http://`。
- **没有看到自动补 `https://` 的分支。**
- `gU(e)` 使用 `p.WC` 的非锚定匹配；它位于 `zE` 之后的 `onConfirm` 兜底条件中。

## 5. 逐类输入行为

> 说明：`basic` 新建弹窗与 `onlyLink` 编辑浮层共用 `renderLink` 与 `onConfirm`，所以下表两列中的 URL 行为相同；差别仅有 `basic` 是否显示“文本”字段。表中“接受”指 `lU` 通过且按钮可用；“拒绝”指 `lU` 不通过、按钮禁用，按 Enter 也在 `onConfirm` 首行静默返回。标准化后的最终地址来自 `zE`；实际保存后的界面结果本轮未实测。

| 输入类别与示例 | 为文字添加链接（新建；`basic` 或同一面板的新建路径） | 编辑已有链接（`onlyLink`） | 确定按钮与提示 |
| --- | --- | --- | --- |
| 空字符串 `""` | **拒绝**。`trim()` 后为空，`lU` 不通过。 | 同左。 | 按钮禁用；Enter 不提交、不关闭、不弹 Toast。 |
| 纯空白 `"   "` | **拒绝**。`trim()` 后为空，`lU` 不通过。 | 同左。 | 按钮禁用；同上。 |
| 裸域名 `example.com`、`www.example.com` | **接受**。按钮可用；提交时补 `http://`，分别变为 `http://example.com`、`http://www.example.com`。 | 同左。 | 非禁用；不提示。不会自动补 `https://`。 |
| 带端口/路径的裸域名 `example.com/a`、`example.com:3000/a`、`localhost:3000` | **接受**。`example.com/a`、`localhost:3000` 均由 `lU` 的域名或 localhost 分支通过；提交时补 `http://`。 | 同左。 | 非禁用；不提示。仅接受 2–5 位端口；1 位端口（如 `:3`）不通过。 |
| 带协议 `http://example.com`、`https://example.com/a?b=1#c` | **接受**。已有 `http:` / `https:` 保留原协议，不改写为 `https`，不自动升级。带协议的单标签主机 `http://intranet` 也可由 `v` 分支通过。 | 同左。 | 非禁用；不提示。 |
| `mailto:a@b.com` | **接受**。`b` 分支命中，`zE` 保留 `mailto:`。 | 同左。 | 非禁用；不提示。 |
| 纯邮箱 `a@b.com`（常见 TLD） | **接受**。`lU` 通过；`zE` 的 `xf` 命中，补成 `mailto:a@b.com`。 | 同左。 | 非禁用；不提示。 |
| 非域名普通文本 `abc` | **拒绝**。没有任何分支匹配整串。 | 同左。 | 按钮禁用；Enter 静默返回；不弹 Toast。 |
| 相对路径 `/foo`、裸锚点 `#bar` | **拒绝**。`lU` 的并集没有裸路径/裸锚点分支。 | 同左。 | 按钮禁用；Enter 静默返回。帮助中心所述“引用本文内容块的锚点链接”并不等于允许只输入 `#bar`，应仍使用完整链接（该细节未实测）。 |
| `javascript:alert(1)`、`data:text/html,x`、`file:///tmp/a` | **拒绝**。协议不在允许列表，且无域名/邮箱分支命中；`data:` 还被 `b` 的负向前瞻排除。 | 同左。 | 按钮禁用；Enter 静默返回；不进入 Toast 分支。 |
| `ftp://example.com` | **接受，不是拒绝**。`ftp` 在允许协议列表中，`zE` 原样保留。类似地 `sftp/ftps/nfs/vscode/svn/git` 也在允许列表。 | 同左。 | 非禁用；不提示。飞书并非只放行 HTTP(S)，这点需与安全友好的知序白名单区分。 |
| 其他方案 `tel:+123` | **拒绝**（`tel` 不在允许列表，且不匹配邮箱/域名分支）。 | 同左。 | 按钮禁用；Enter 静默返回。 |
| 带首尾空白的有效地址 `"  https://example.org  "` | **接受**。按钮和提交都先 `trim()`，保存 `https://example.org`。 | 同左。 | 非禁用；提交时去首尾空白。 |

### 5.1 额外边界（已确认·生产代码的正则复算）

- `https://a.b`：拒绝，因为点分域名分支要求 TLD 至少 2 个字符，而 `v` 分支不接受点号。
- `https://127.0.0.1`：接受并保留 `https:`；不带协议的 `127.0.0.1` 不通过。
- `HTTPS://EXAMPLE.COM/A`：`lU` 的正则带 `i`，因此按钮可用；但 `zE` 的协议判断不带 `i`，会把结果拼成 `http://HTTPS://EXAMPLE.COM/A`。这是当前生产脚本的大小写边界瑕疵，建议不把它当作产品规范；端到端效果未实测。
- `www.example.com:3000`：接受并补 `http://`。

以上均由生产脚本文本与同源正则的本地复算得出，不能替代真实账号的交互验收。

## 6. 对旧调研文档的逐项纠错

对象：`docs/research/feishu-doc-link-edit-2026-12-21.md`。本轮不修改该旧文档，只在新报告中记录需要修订的内容。

| 旧调研说法 | 核查后的结论 | 证据 |
| --- | --- | --- |
| “`lU(..., true, true)` 使用锚定的 HTTP(S) URL 正则，裸域名无法通过，因此不能通过确定提交。” | **错误。** `lU(..., true, true)` 锚定的是 `p.f6` 复合并集，不是严格 HTTP(S) 正则；裸域名 `example.com` 通过，提交前由 `zE` 补 `http://`。 | 生产脚本模块 `344429` 的 `f6 = A`，模块 `829983` 的 `lU` 与 `Ne` 按钮/`onConfirm`。 |
| “不会自动补 `https://`；无协议分支使用 `http://`；特殊输入加 `mailto:`；但该分支可能不可达。” | **前半正确、后半需纠正。** 确实不补 `https://`；但 `zE` 在 `lU` 通过后实际执行，裸域名会得到 `http://`，纯邮箱会得到 `mailto:`，并非“被前置校验拦住所以不可达”。 | `zE` 的 `zA`/`xf`/“默认 `http://`”分支；`onConfirm` 中 `lU` 通过后调用 `zE`。 |
| “校验失败时显示‘请输入有效的链接。’并关闭浮层。” | **需要限定。** 文案与关闭动作存在于 `zE` 之后、`gU` 失败的分支；当前浮层在 `lU` 失败时直接禁用按钮并让 Enter 静默返回，不进入该 Toast。常规通过样例经复算也都通过 `gU`，因此 Toast 的实际用户可见时机未验证。 | `onConfirm` 的前置 `lU` guard、`CreationDoc_DocX_Block_InsertURL_Invalid_Toast` 及 `gU` 条件。 |
| “新建与编辑是否不同：`basic` 新建、`onlyLink` 编辑，编辑浮层只有地址框。” | **字段布局差异成立，URL 规则差异不成立。** `basic` 比 `onlyLink` 多一个文本字段；两者共享 `renderLink`、按钮禁用、`onConfirm`、`zE`、`gU`，所以地址校验与标准化完全相同。入口到 `renderType` 的最终映射仍未实测确认。 | `Ne` 的 `case De.hq.basic`、默认 `onlyLink`、共享 `renderLink`/`onConfirm`。 |
| “空地址不能确认，强校验只接受完整 `http://`/`https://`。” | **只有“空地址不能确认”成立；“只接受完整 HTTP(S)”错误。** 邮箱、`mailto:`、`localhost`、裸域名、带端口/路径域名以及 `ftp` 等协议均可通过。 | `lU` 的 `p.f6` 复合分支及本地正则复算。 |
| “飞书有显式链接 URL 强校验，知序应与之一致地拒绝裸域名。” | **不能作为对标依据。** 现有生产证据显示飞书是宽松容错 + 自动补协议，而不是严格拒绝。若知序选择更严格的白名单，应作为安全/产品取舍明确记录，不要声称与飞书一致。 | 第 3、5 节。 |

## 7. 面向知序的 3 条对标结论

1. **撤回“飞书是强校验、只收完整 HTTP(S)”的前提。** 若目标是功能对标，知序不应把裸域名、`www.` 域名、`mailto:`、纯邮箱、`localhost:3000` 一律判为非法；飞书当前版本会接受并在提交时标准化。知序如果继续拒绝其中部分输入，应明确标为“安全收窄/产品增强”，而不是“对齐飞书”。
2. **把自动标准化写成显式规则，而不是只写校验白名单。** 建议产品与研发至少明确：先 `trim()`；已有允许协议原样保留；纯邮箱补 `mailto:`；裸域名/本地地址补 `http://`，不自动改成 `https://`；空字符串、纯空白、普通文本、相对路径/裸锚点、`javascript:`/`data:`/`file:` 拒绝。飞书还放行 `ftp/sftp/ftps/nfs/vscode/svn/git`，知序是否沿用以安全评估为准，若收窄需在 PRD 记录差异。
3. **新建与编辑共用同一套 URL 规则和按钮状态，并把“提示时机”与“是否禁用”拆开设计。** 飞书代码中 `basic`/`onlyLink` 共用 `lU`、`zE`、`gU`；非法输入先在 `lU` 层禁用按钮并让 Enter 无操作，Toast 只在后续 `gU` 分支出现，实际可见时机尚未验证。知序若保留“行内提示 + 禁用确定”的即时反馈，是更好的可修正体验；可吸收飞书的容错与自动补全，但不要把飞书的静默拦截或未实测 Toast 当成必须复刻的交互。

## 8. 来源清单

1. [飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)，访问日期 2026-12-21，页面显示最后更新 2026/05/08。确认入口、文本+链接创建路径、编辑/移除入口；未公开 URL 校验细则。
2. [飞书帮助中心《在文档中插入网页链接》](https://www.feishu.cn/hc/zh-CN/articles/024005464952-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%8F%92%E5%85%A5%E7%BD%91%E9%A1%B5%E9%93%BE%E6%8E%A5)，访问日期 2026-12-21。用于核对粘贴网页链接和视图菜单的范围边界。
3. [飞书 Web 文档生产脚本 `1.0.18.2538`](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)，访问日期 2026-12-21，SHA-256 `cbae6f7c6d33a88e118db71254eb40d5dbe2a750b3b963a1bbea9bb390c113c4`。核心模块：`344429`（`f6`/`WC` 等正则）、`829983`（`lU`、`zE`）、`435786`（`gU`）、`3874xxx` 段的 `edit-link-panel`/`Ne` 编辑浮层实现。
4. [飞书当前中文语言资源 `1.0.18.2538`](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/lang/zh-CN.js)，访问日期 2026-12-21，SHA-256 `4bac893c42d0a1f97cfbcedd980f925cc69e06885bcafc457ef9dccd1d78689f`。确认 `CreationDoc_DocX_Block_InsertURL_Invalid_Toast: "请输入有效的链接。"`、`"粘贴或输入链接"`、`"文本"`、`"编辑链接"`、`"移除链接"` 等文案。
5. [飞书公开只读文档](https://www.feishu.cn/docx/doxcnpE9Qjt4fUdewIiXqAwwATf)，访问日期 2026-12-21。仅可只读查看正文，无法验证可编辑状态下的按钮、Toast 或保存结果。
6. 旧研究：`docs/research/feishu-doc-link-edit-2026-12-21.md`（本轮仅引用与纠错，未改动）。旧报告中关于生产代码的结论需以本报告第 4–6 节为准。

## 9. 局限与未验证项

- **未验证推断**：各线上租户/灰度版本是否都使用 `1.0.18.2538` 同一实现；飞书桌面客户端或移动端是否另有实现。
- **未验证推断**：飞书帮助页中“工具栏创建”双字段流程与 `basic` 的最终入口映射、选中文字新建流程与 `onlyLink` 的最终入口映射。组件代码确认两种模式存在且共享 URL 逻辑，但没有可编辑账号完成点击验证。
- **未验证推断**：`"请输入有效的链接。"` Toast 在真实边界输入下是否会出现，以及出现后是否必然关闭浮层。代码分支存在，但常规 `lU` 失败输入不会进入该分支。
- **未验证推断**：自动补全后的 URL 在正文中的最终点击行为和协同/撤销表现；本轮只核查了输入校验与标准化逻辑。

