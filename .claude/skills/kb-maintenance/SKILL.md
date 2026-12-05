---
name: kb-maintenance
description: 知序知识库迭代回填流程。在任何功能迭代、代码审查、Bug 修复完成（或准备收尾/提交）时，必须主动使用本 skill 更新知识库「更新计划」（page 12）与「更新日志」（page 13）。完成定义是代码提交 + 回填知识库，缺一不可；状态必须与代码一致，禁止漂移。
---

# 知识库迭代回填（kb-maintenance）

团队约定：**代码提交 ≠ 迭代完成**。每次功能迭代、代码审查或 Bug 修复结束后，必须把结果回填到知识库，否则视为未完成。知识库是迭代状态的唯一事实来源。

## 何时使用（必须主动触发）

满足任一条件时，**在结束任务前**执行本流程，无需用户再次提醒：

- 完成了一个功能 / 迭代，并已 commit；
- 做了一次代码审查，产出了待修复问题；
- 修复了审查发现的问题并 commit；
- 用户说「更新知识库 / 维护知识库 / 回填更新计划 / 写更新日志」。

## 目标

- 知识库地址：`${KB_BASE:-http://192.168.0.109:5173}`（本地开发可用 `http://localhost:5173`）。
- 空间 4（`/spaces/4`）下的两个页面：
  - **更新计划**：当前环境通常为 page `12`；
  - **更新日志**：当前环境通常为 page `13`。
- **不要假设 ID 固定**：先 `GET /api/spaces/4/pages`，按 `title` 匹配「更新计划」「更新日志」确认 `id` 与 `revision`。

## 认证

用管理员会话 Cookie（演示账号见 README；生产环境请用真实管理员，不要用 demo）：

```bash
KB_BASE="${KB_BASE:-http://192.168.0.109:5173}"
KB_USER="${KB_ADMIN_USER:-admin}"
KB_PASS="${KB_ADMIN_PASSWORD:-admin123}"
curl -s -c /tmp/kb.cookies -H 'Content-Type: application/json' \
  -d "{\"username\":\"$KB_USER\",\"password\":\"$KB_PASS\"}" \
  "$KB_BASE/api/auth/login"
```

## 更新步骤

1. **先 GET 最新内容**，拿 `revision`，避免覆盖他人编辑：

   ```bash
   curl -s -b /tmp/kb.cookies "$KB_BASE/api/pages/12" -o /tmp/kb12.json
   curl -s -b /tmp/kb.cookies "$KB_BASE/api/pages/13" -o /tmp/kb13.json
   ```

2. **在最新 HTML 内容上做增量修改**（保留原有结构，只追加/替换目标段落；用脚本断言锚点唯一，避免改错位置）。

3. **PUT 回写**，必须带当前 `revision`，并设 `echoContent:false`：

   ```bash
   curl -s -b /tmp/kb.cookies -X PUT -H 'Content-Type: application/json' \
     --data-binary @/tmp/kb12_body.json "$KB_BASE/api/pages/12"
   ```

   body 结构：

   ```json
   { "title": "更新计划", "icon": "", "content": "<html>…</html>", "revision": 32, "echoContent": false }
   ```

4. **PUT 后再 GET 校验**：`revision` 已 +1，且新章节/新记录存在、表格未损坏。

5. **409 / revision 冲突**：说明有人同时编辑。重新 GET 最新内容、重新套用本次修改，再 PUT；禁止强写或覆盖。

## 「更新计划」（page 12）改什么

1. 更新「现状 vs 飞书功能对照」表：状态（✅/🟡/❌）与差距说明必须与代码一致。
2. 在「迭代记录（最近在前）」表格**顶部**新增一行：
   `日期 | 分支 | 迭代内容 | 提交哈希 | 验证方式`。
3. 同步调整「迭代优先级」与「进行中 / 下一步」：写清最近完成项，未完成项保持列出。
4. **代码审查产出的问题**：新增或更新「代码审查待办（日期）」章节，用表格列出
   `严重度 | 位置(file:line) | 问题 | 修复建议 | 状态`；
   修复提交后把状态改为「已修复」，并在「迭代记录」登记提交哈希与验证方式。

## 「更新日志」（page 13）改什么

在**末尾**追加详细一节：

```html
<h2>YYYY-MM-DD · 功能名</h2>
<p>分支：<code>分支名</code></p>
<ul>
  <li><p>改动摘要…</p></li>
  <li><p>验证方式：…</p></li>
</ul>
```

- 代码审查记录可用同一格式，写明审查范围（提交哈希）、问题数量与严重度、跟踪位置；未修复时明确写「待修复，尚未提交修复代码」。
- 记录格式遵循：`日期 | 分支名 | 改动摘要 | 验证方式`。

## 硬性规则

- **先 GET 后 PUT**，永远带最新 `revision`；禁止盲写。
- 只做增量修改，不重排或删除他人内容；不修改页面 `title`/`icon`（除用户明确要求）。
- 状态必须真实：没提交的不要写成「已完成」；审查问题未修复就写「待修复」。
- 完成后向用户报告：更新了哪些页面、新 `revision`、新增了哪些条目。
