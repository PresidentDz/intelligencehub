# 飞书文档正文链接编辑交互调研

> 调研日期：2026-12-21  
> 范围：飞书云文档正文中的普通超链接，不含图片链接、多维表格、画板和移动端完整交互  
> 证据等级：  
> - **已确认·官方**：飞书帮助中心明确说明，或官方帮助内嵌截图直接可见。  
> - **已确认·生产代码**：从飞书公开只读文档实际加载的生产前端脚本观察到；它能证明“当前线上实现怎样做”，不等于官方产品规范。  
> - **未验证的推断**：没有直接证据，不能当作既定行为。

## 结论摘要

1. **已确认·官方**：已有链接在鼠标悬停约 1–2 秒后出现悬浮工具栏，可“编辑链接”或“移除链接”。  
   来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)。

2. **已确认·官方**：新建链接时有“文本”和“链接”两个独立字段，按钮为“确认”；文本和链接显然可以分别填写。  
   来源：同上帮助页中的新建链接弹窗截图。

3. **已确认·生产代码**：既有普通超链接的当前 Web 编辑浮层默认只有一个“粘贴或输入链接”输入框和“确定”按钮，不显示文本字段；代码另有“文本 + 链接”双字段模式，但本次在已加载的普通正文入口中未确认该模式被实际调用。  
   来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（访问日期 2026-12-21，经[飞书公开只读文档](https://www.feishu.cn/docx/doxcnpE9Qjt4fUdewIiXqAwwATf)加载）。

4. **已确认·生产代码**：编辑浮层按 Enter 确认、Esc 关闭并尝试恢复正文焦点、Tab/Shift+Tab 在输入框间移动焦点。  
   来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（访问日期 2026-12-21）。

5. **未验证的推断**：点击“移除链接”后应只去除超链接关系、保留文字；链接专用的颜色和下划线应随之消失。官方帮助确认按钮存在，但本次没有找到可编辑账号下的成功实测，也没有在生产代码中追到该按钮的最终处理函数。  
   来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)确认“移除链接”入口；最终数据结果标为未验证推断。

6. **对产品决策最重要的事实**：飞书“新建链接”支持文本和地址双字段，但“编辑已有普通链接”的当前 Web 默认浮层只确认了地址输入，不能把“同一浮层同时编辑文字和地址”写成已确认的飞书现网行为。  
   来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)的新建弹窗截图；以及[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)中的 `edit-link-panel` 实现。

## 取证方法与局限

- 官方资料来自飞书帮助中心页面，访问日期为 2026-12-21；其中《在文档中添加超链接》页面显示更新日期为 2026/05/08。
- 在 Chrome 中打开了[飞书公开只读文档](https://www.feishu.cn/docx/doxcnpE9Qjt4fUdewIiXqAwwATf)，实际加载到当前 Web 文档生产资源 `1.0.18.2538`，并核对了浮层组件、校验函数、键盘处理和中文文案。
- 该公开文档为只读示例，控制台返回 `user not found`，因此没有完成“登录后编辑并保存”的端到端实测。生产代码只能证明当前线上实现路径，不能证明所有租户、版本或灰度用户的界面完全一致。
- 官方帮助内嵌截图用于核对可见字段和工具栏，不把截图之外未展示的按钮当作已确认事实。

## 1. 触发方式

| 场景 | 结论 | 证据 |
| --- | --- | --- |
| 鼠标悬浮在已有链接上 | **已确认·官方**：悬停约 1–2 秒后出现链接工具栏；编辑和移除入口都在该工具栏中。 | [飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)，“修改或移除超链接”步骤。 |
| 光标落在链接文字内 | **未验证的推断**：仅把插入光标放进链接文字，没有官方证据表明会直接弹出编辑浮层；更可能仍需要通过悬浮工具栏的“编辑链接”进入。 | [飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)只描述悬停触发，未描述单点光标触发。 |
| 选中链接文字 | **部分确认**：官方确认“选中已有普通文本”后，选区工具栏可点链接图标或按 Ctrl/Cmd+K 添加链接。对“选中的文字已经是链接”时是否直接进入编辑态，官方没有单独说明。 | [飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)，“为已有文本添加超链接”。 |
| 单击链接 | **未验证的推断**：飞书在编辑态是否单击直接打开目标、是否需要 Ctrl/Cmd+单击，本次没有可编辑账号实测。当前生产代码存在打开链接/锚点跳转逻辑，但不足以确认所有外链的桌面编辑态单击行为。 | [飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（存在 `OPEN_LINK` 与 Ctrl/Cmd 锚点处理）；未做编辑态实测。 |
| 鼠标悬浮后的浮层 | **已确认·官方**：链接工具栏是悬浮式操作条，显示当前 URL 摘要、“编辑链接”、“移除链接”，网页链接还会显示“标题视图”等视图菜单。 | [飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)中的工具栏截图。 |
| 点击“编辑链接”后的编辑浮层 | **已确认·生产代码**：点击“编辑链接”会触发 `OPEN_LINK_PANEL`，在链接选区下方挂载 `edit-link-panel` 浮层。 | [飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`edit-link-panel`、`OPEN_LINK_PANEL`）。 |
| 新建链接入口：工具栏/选区 | **已确认·官方**：选中文本后，在弹出工具栏点击链接图标，或按 Ctrl+K（Windows）/ Command⌘+K（Mac），输入或粘贴链接并确认。 | [飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)。 |
| 新建链接入口：块工具栏 | **已确认·官方**：通过“+”工具栏或块左侧 `⋮⋮` 菜单，选择“在下方添加 > 链接”，弹出“文本 + 链接”输入框。 | [飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)。 |
| 快速输入 `/link` | **已确认·官方**：行首或空格后输入 `/` 可打开快捷命令；链接命令为 `/lj`、`/link`、`/url`。 | [飞书帮助中心《快速插入支持的内容类型缩写》](https://www.feishu.cn/hc/zh-CN/articles/273504118179-%E5%BF%AB%E9%80%9F%E6%8F%92%E5%85%A5%E6%94%AF%E6%8C%81%E7%9A%84%E5%86%85%E5%AE%B9%E7%B1%BB%E5%9E%8B%E7%BC%A9%E5%86%99)。 |
| 粘贴 URL 自动识别 | **已确认·官方**：复制网页 URL 后在文档中粘贴，会直接识别为网页链接，并在右侧出现“显示为”面板，可选链接视图、标题视图、卡片视图、预览视图。 | [飞书帮助中心《在文档中插入网页链接》](https://www.feishu.cn/hc/zh-CN/articles/024005464952-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%8F%92%E5%85%A5%E7%BD%91%E9%A1%B5%E9%93%BE%E6%8E%A5)。 |

## 2. 浮层里的字段与按钮

### 2.1 新建链接

- **已确认·官方**：弹窗包含两个独立字段：
  - “文本”，占位提示“输入文本”；
  - “链接”，占位提示“粘贴或输入链接”；
  - 操作按钮“确认”；截图中两字段为空时，“确认”为禁用样式。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)内嵌“新建链接”截图。

### 2.2 编辑已有普通链接

- **已确认·生产代码**：编辑浮层 `edit-link-panel` 默认渲染模式为 `onlyLink`：
  - 一个地址输入框，占位提示“粘贴或输入链接”；
  - 一个“确定”按钮；
  - 不渲染“文本”输入框。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`renderType = onlyLink`、`renderLink({ renderText: false })`）。

- **已确认·生产代码**：同一组件还定义了 `basic` 双字段模式，会显示“文本”和“链接”两个输入框；但本次已加载的普通正文路径默认走 `onlyLink`，没有确认 `basic` 在哪个现网入口启用。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`case onlyLink` / `case basic`）。

### 2.3 悬浮工具栏中的按钮

- **已确认·官方**：编辑已有链接时，工具栏可见：
  - 当前链接的 URL 摘要；
  - “编辑链接”；
  - “移除链接”；
  - 对网页链接还可见视图选择菜单，例如“标题视图”。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)中的工具栏截图。

- **已确认·生产代码（非桌面工具栏位置验证）**：当前中文语言包包含“复制原始网页链接”，移动端菜单文案还包含“打开链接”“编辑链接”“移除链接”。桌面 Web 悬浮工具栏截图中没有直接展示“打开”或“复制”按钮，不能据此断言桌面编辑态常驻这两个按钮。  
  来源：[飞书当前中文语言资源](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/lang/zh-CN.js)与[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)。

## 3. 可执行操作

- **已确认·官方**：可执行“编辑链接”和“移除链接”。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)。
- **已确认·官方**：新建链接时可通过“确认”提交文本及地址；网页链接还可切换链接、标题、卡片、预览视图。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)、[《在文档中插入网页链接》](https://www.feishu.cn/hc/zh-CN/articles/024005464952-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%8F%92%E5%85%A5%E7%BD%91%E9%A1%B5%E9%93%BE%E6%8E%A5)。
- **已确认·官方**：飞书不支持给文档图片添加超链接，也不支持批量移除多个超链接。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5) FAQ。
- **未验证的推断**：桌面编辑态是否有独立的“打开链接”和“复制地址”按钮及其所在菜单，本次未完成直接交互实测。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)截图未显示；[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)只确认存在相关动作枚举。

## 4. “取消链接”后的结果

- **已确认·官方**：飞书提供了名为“移除链接”的独立操作，而不是“删除文本”。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)。

- **未验证的推断：文字保留。** 点击“移除链接”后，原有文字应保留，仅移除该文字的超链接关系。该结论符合“移除链接”的语义和富文本链接标记模型，但本次没有在可编辑飞书文档中完成实测，也没有追到该桌面按钮的最终处理函数。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)；最终数据结果未验证。

- **未验证的推断：链接颜色和下划线消失。** 飞书链接的可点击状态使用蓝色链接样式，但本次没有获得“取消链接后计算样式”的实测证据；按链接标记的通常实现，移除链接后专用颜色和下划线会一并消失。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)截图可见链接样式；取消后的具体样式未验证。

## 5. 修改链接文字时的行为

- **已确认·官方**：新建链接可分别输入“文本”和“链接”，两者没有要求必须一致。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)的新建弹窗截图。

- **已确认·生产代码**：双字段模式中，如果文本为空，确认时会把链接地址作为展示文字；文本和地址不要求相等。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`e || (e = n)`，随后以 `e` 作为替换文本）。

- **已确认·生产代码**：双字段模式修改文字时，会用新文字替换原选区，并继续给新文字写入链接属性；同时保留原选区上的其他文本属性。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`updateLink` 中 `replaceEditorText(..., {...a, ...c, [link]: n})`）。

- **结论：链接文字与地址能否分别编辑**
  - **新建链接时：能。** 官方截图明确提供“文本”和“链接”两个独立输入框。  
    来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)。
  - **编辑已有普通链接时：地址可编辑已确认；同一浮层内能否编辑文字未确认。** 当前 Web 普通编辑路径默认只显示地址输入框；双字段代码模式存在，但入口未确认。正文文字本身可以在文档编辑区修改，但“修改后是否始终保持链接关系”仅有双字段代码路径支持，不能等同于默认编辑浮层行为。  
    来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（默认 `onlyLink` 与备用 `basic`）。

## 6. 地址校验规则

- **已确认·生产代码：空地址不能确认。** 确认按钮在地址 `trim()` 后不合法时处于禁用状态；提交函数也会再次拦截。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`disabled: !isValidInput(link.trim(), true, true)` 与 `onConfirm`）。  
  这是生产实现观察，不是帮助中心公开承诺。

- **已确认·生产代码：当前编辑面板的前置校验要求完整 `http://` 或 `https://` URL。** 无协议的裸域名（如 `example.com`）无法通过该前置校验，因此不能通过“确定”提交。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`lU(..., true, true)` 使用锚定的 HTTP(S) URL 正则）。

- **已确认·生产代码：地址校验失败时显示“请输入有效的链接。”** 最终校验不通过时，界面弹出提示并关闭浮层。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`CreationDoc_DocX_Block_InsertURL_Invalid_Toast`）及[中文语言资源](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/lang/zh-CN.js)。

- **已确认·生产代码：代码中存在地址标准化分支，不会自动补 `https://`。** 已有协议保持不变；标准化函数对无协议内容的分支使用 `http://`，还对一类特殊输入加 `mailto:`；没有发现自动补 `https://` 的规则。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`zE` 标准化函数）。

- **未验证的推断**：上述自动补 `http://` 分支位于编辑面板前置校验之后；在“编辑已有链接”浮层中，裸域名会先被 `http://`/`https://` 校验拦住，因此该自动补全分支可能只服务其他入口或代码路径，不能向产品承诺“输入裸域名后自动补协议”。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)中的函数调用顺序。

## 7. 键盘可达性与关闭方式

- **已确认·官方：Ctrl/Cmd+K 插入链接。** Windows 为 `Ctrl+K`，Mac 为 `Command⌘+K`；帮助页说明同时适用于飞书桌面端和网页版。  
  来源：[飞书帮助中心《在文档中使用快捷键》](https://www.feishu.cn/hc/zh-CN/articles/500625665207-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E4%BD%BF%E7%94%A8%E5%BF%AB%E6%8D%B7%E9%94%AE)。

- **已确认·生产代码：Enter 确认。** 编辑浮层捕获 Enter，阻止事件继续传播并调用确认逻辑。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`handleKeyDown` 的 `ENTER` 分支）。

- **已确认·生产代码：Esc 关闭并恢复正文焦点。** Esc 会停止事件传播、关闭编辑浮层，并调用 `restoreFocus()`。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`ESC`、`onClosePanel(true)`）。

- **已确认·生产代码：Tab/Shift+Tab 可在字段间移动。** 双字段模式下，Tab 在文本和链接输入框之间移动；单字段模式下会保持焦点在可用输入框上。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`handleKeyDown` 的 `TAB` 分支）。

- **已确认·生产代码：浮层接收关闭回调。** 编辑面板由浮层包装，关闭时清空目标范围和状态；这证明存在点击外部关闭的组件级接线。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)（`onClose: E`）。

- **未验证的推断**：点击正文任意其他位置是否都能立即关闭、点击工具栏自身是否会保留浮层，本次没有做直接交互实测。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)只确认关闭回调接线，未验证命中范围。

## 8. 快捷键与新建入口汇总

| 入口 | 快捷键/命令 | 结论与证据 |
| --- | --- | --- |
| 给选中文本加链接 | Windows `Ctrl+K`；Mac `Command⌘+K` | **已确认·官方**：[飞书帮助中心《在文档中使用快捷键》](https://www.feishu.cn/hc/zh-CN/articles/500625665207-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E4%BD%BF%E7%94%A8%E5%BF%AB%E6%8D%B7%E9%94%AE)。 |
| 选区工具栏添加链接 | 点击链接图标 | **已确认·官方**：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)。 |
| 新建独立链接块 | `/lj`、`/link`、`/url` | **已确认·官方**：[飞书帮助中心《快速插入支持的内容类型缩写》](https://www.feishu.cn/hc/zh-CN/articles/273504118179-%E5%BF%AB%E9%80%9F%E6%8F%92%E5%85%A5%E6%94%AF%E6%8C%81%E7%9A%84%E5%86%85%E5%AE%B9%E7%B1%BB%E5%9E%8B%E7%BC%A9%E5%86%99)。 |
| 新建链接块 | “+”或块左侧 `⋮⋮` > “在下方添加” > “链接” | **已确认·官方**：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)。 |
| 粘贴 URL | 直接粘贴网页地址 | **已确认·官方**：[飞书帮助中心《在文档中插入网页链接》](https://www.feishu.cn/hc/zh-CN/articles/024005464952-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%8F%92%E5%85%A5%E7%BD%91%E9%A1%B5%E9%93%BE%E6%8E%A5)。 |
| 编辑浮层键盘 | `Enter` 确认、`Esc` 关闭、`Tab`/`Shift+Tab` 切焦点 | **已确认·生产代码**：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)。 |

## 9. 与知序当前实现的差异

当前实现证据来自仓库 `web/src/editor/BlockEditor.vue`：

- **知序现状**：链接入口只有一个工具栏“链接”按钮，调用 `setLink()`，通过浏览器 `window.prompt('链接地址', previous ?? 'https://')` 修改地址；清空输入会 `unsetLink()`，非空输入直接 `setLink({ href })`。  
  来源：`web/src/editor/BlockEditor.vue:5928`、`web/src/editor/BlockEditor.vue:6303`。

- **飞书有、知序没有：悬浮链接工具栏。** 飞书悬停 1–2 秒显示 URL 摘要、编辑和移除入口；知序没有链接专用悬浮工具栏。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)；`web/src/editor/BlockEditor.vue:5928`、`:6303`。

- **飞书有、知序没有：非阻塞式编辑浮层。** 飞书用带输入框和确认按钮的 `edit-link-panel`；知序使用原生 `window.prompt`，不支持字段级焦点顺序、Tab 切换和明确的浮层关闭动画。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)；`web/src/editor/BlockEditor.vue:5928`。

- **飞书新建链接支持双字段，知序没有。** 飞书新建弹窗可分别填文本和链接；知序当前只能改地址，链接文字只能在正文里修改，不能在链接弹层中单独编辑。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)；`web/src/editor/BlockEditor.vue:5928`。

- **飞书有、知序没有：独立“移除链接”操作。** 知序可以清空 prompt 后取消链接，但没有可见的“移除链接”按钮；用户需要知道“输入框留空即可取消”这一隐藏规则。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)；`web/src/editor/BlockEditor.vue:5933`、`:6303`。

- **飞书有、知序没有：地址校验和失败反馈。** 飞书编辑浮层对空地址禁用确认，并在最终校验失败时提示“请输入有效的链接。”；知序只做 `trim()`，空值取消链接，其余非空字符串直接写入，没有协议校验或错误提示。  
  来源：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)；`web/src/editor/BlockEditor.vue:5928`。

- **飞书有、知序没有：链接快捷键。** 飞书官方支持 Ctrl/Cmd+K 插入链接，并支持 `/link` 等快捷命令；本次对 `web/src` 检索未发现链接相关的 Mod+K/Ctrl+K 注册，工具栏也没有标明快捷键。  
  来源：[飞书帮助中心《在文档中使用快捷键》](https://www.feishu.cn/hc/zh-CN/articles/500625665207-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E4%BD%BF%E7%94%A8%E5%BF%AB%E6%8D%B7%E9%94%AE)、[《快速插入支持的内容类型缩写》](https://www.feishu.cn/hc/zh-CN/articles/273504118179-%E5%BF%AB%E9%80%9F%E6%8F%92%E5%85%A5%E6%94%AF%E6%8C%81%E7%9A%84%E5%86%85%E5%AE%B9%E7%B1%BB%E5%9E%8B%E7%BC%A9%E5%86%99)；仓库检索 `web/src`，未发现链接快捷键注册。

- **知序现状下取消链接的结果**：清空地址后只调用 `unsetLink()`，没有删除选区文字；链接标记被移除，因此文字保留、链接专用样式消失。  
  来源：`web/src/editor/BlockEditor.vue:5933`（仅调用 `unsetLink()`）。

## 10. 给产品经理的决策提示（非 PRD）

- 若目标是“能力上支持修改链接文字、修改地址、取消链接”，**不必把三项都塞进同一个浮层**；飞书本身就是“新建时双字段、既有普通链接默认只编辑地址”的组合。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)与[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)。

- 若知序在 PRD 中要求“既有链接浮层同时编辑文字和地址”，这是**超出本次已确认飞书默认行为的产品增强**，需要明确接受“编辑文字后保留链接”和“空文字回退为 URL”的规则。  
  来源：飞书当前生产代码存在双字段能力，但普通入口默认 `onlyLink`；空文字回退行为可见于 `basic` 路径：[飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)。

- “移除链接后保留文字”可作为合理默认语义，但仍应在 PRD 中写成明确验收项，因为本次对飞书现网只完成按钮存在性取证，未完成保存后的数据实测。  
  来源：[飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)；保存结果标为未验证推断。

## 11. 来源清单

1. [飞书帮助中心《在文档中添加超链接》](https://www.feishu.cn/hc/zh-CN/articles/173087074545-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%B7%BB%E5%8A%A0%E8%B6%85%E9%93%BE%E6%8E%A5)，访问日期 2026-12-21，页面显示更新日期 2026/05/08。
2. [飞书帮助中心《在文档中插入网页链接》](https://www.feishu.cn/hc/zh-CN/articles/024005464952-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E6%8F%92%E5%85%A5%E7%BD%91%E9%A1%B5%E9%93%BE%E6%8E%A5)，访问日期 2026-12-21。
3. [飞书帮助中心《在文档中使用快捷键》](https://www.feishu.cn/hc/zh-CN/articles/500625665207-%E5%9C%A8%E6%96%87%E6%A1%A3%E4%B8%AD%E4%BD%BF%E7%94%A8%E5%BF%AB%E6%8D%B7%E9%94%AE)，访问日期 2026-12-21。
4. [飞书帮助中心《快速插入支持的内容类型缩写》](https://www.feishu.cn/hc/zh-CN/articles/273504118179-%E5%BF%AB%E9%80%9F%E6%8F%92%E5%85%A5%E6%94%AF%E6%8C%81%E7%9A%84%E5%86%85%E5%AE%B9%E7%B1%BB%E5%9E%8B%E7%BC%A9%E5%86%99)，访问日期 2026-12-21。
5. [飞书公开只读文档](https://www.feishu.cn/docx/doxcnpE9Qjt4fUdewIiXqAwwATf)，2026-12-21 在 Chrome 中加载。
6. [飞书当前 Web 文档生产脚本](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/index_merged_es6.js)，由上述公开文档加载，访问日期 2026-12-21。
7. [飞书当前中文语言资源](https://lf-package-cn.feishucdn.com/obj/feishu-static/eesz/bear/docx/module/ee/docs/docx/1.0.18.2538/lang/zh-CN.js)，访问日期 2026-12-21。
8. 仓库当前实现：`web/src/editor/BlockEditor.vue:5928`、`web/src/editor/BlockEditor.vue:5933`、`web/src/editor/BlockEditor.vue:6303`。
