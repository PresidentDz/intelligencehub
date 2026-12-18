# 知序知识库 CLI（`kb`）综合评估报告

> 评估对象：`cli/`（`kb`，`cli/package.json` 版本 1.0.0，工作区 `1f53f61`）
> 评估日期：2026-12-18
> 评估角色：产品负责人（张小龙）
> 依据：T1 技术审查与实测 `docs/reviews/kb-cli-audit.md`、T2 外部基准与 rubric `docs/reviews/kb-cli-agent-benchmark.md`、`docs/PRD/kb-cli.md`、`cli/README.md`、`.claude/skills/kb-maintenance/SKILL.md`，以及对本仓库的只读抽查（未重跑审计，未调用真实后端写接口，未修改 `cli/` 或 `~/.kb/`）。
>
> 说明：本文中的“事实”均来自上述底稿或可复核文件；推断与判断单独标注。文末“优化点”的 AC-01…AC-36 是**本报告的优化项验收标准**，与 PRD 的 AC-01…AC-34 不是同一编号体系。

---

## 结论摘要

**总判断：`kb` 是一个“功能面完整、机器契约扎实、凭据处理克制”的可被脚本调用的写实版 CLI，但还不是一个“agent 能自主上手、无人值守放心写”的 agent 产品。** 读 + 写核心（登录、搜索、页面读/列/建/改、评论列/增/删）已全部实现，29 项测试全过，零第三方依赖；JSON 信封、stdout/stderr 分离、0–7 退出码、非交互、凭据 0600/0700 是明显亮点。主要短板集中在四类：**Agent 入口与自描述缺失、写操作缺 dry-run/确认/幂等、真实后端写入证据缺失、长 HTML 正文无上下文控制**；另有 3 个会静默出错或丢数据的边界缺陷必须优先修。

**成熟度评分**（按 T2 rubric，10 维 × 0–3 分，总分 30）：

| 维度 | 得分 | 一句话判定 |
| --- | :---: | --- |
| D1 可发现性与自描述 | 1 | 帮助与部分示例可用，但无 LLM 入口、无 schema、叶级帮助缺示例/必填标注 |
| D2 输出契约与可解析性 | 2 | JSON 信封与错误结构化已验证；缺字段契约、`--fields`/截断标记/流式 |
| D3 错误语义与退出码 | 2 | 8 档退出码与结构化错误完整；缺 `hint`/下一步命令/重试性标注，EPIPE 会露堆栈 |
| D4 非交互与自动化 | 1 | 实际全程非交互、缺输入快速失败、无浏览器/分页器/颜色；但无 T2 2 分要求的任何显式非交互确认开关（`--yes`/`--force`/`--no-input`/`--non-interactive`）与 agent 检测 |
| D5 幂等与安全写入 | 1 | 有 revision/409 与不自动重试；无 dry-run、无确认、无幂等键（门槛维度） |
| D6 上下文效率 | 1 | 列表精简且有 `--limit`；`page get` 原样全量 HTML（实测 44,761 字符），无纯文本/截断/字段筛选 |
| D7 认证与多环境 | 2 | 优先级、覆盖不回写、权限收紧、不泄露、logout 诚实均达标；无多 profile/只读 scope 登录 |
| D8 组合与批处理 | 1 | 可接 `jq`、有 `--content-file`；无 stdin `-`、无批量/分页、命令选项位置受限 |
| D9 可观测性与调试 | 1 | 错误含 code/message/status；无 `--debug`、请求 ID、耗时、日志控制 |
| D10 文档与 agent 集成 | 1 | `cli/README.md` 可用；根 README 未提 CLI，无 kb 的 SKILL/AGENTS/llms，技能文档在用 curl |
| **合计** | **13 / 30** | 约 43%；读核心可用，写操作需人监督 |

> 评分说明：按 T2“最高且全部满足”规则取分；证据不足的方面在第二节用 `?` 标注，不默认给分。D4 因缺少 rubric 2 分明确要求的显式非交互确认开关取 1；D5、D9 属边界打分（若严格按 rubric 字面可低一档），但不影响结论：D5 ≤ 1，按 T2 建议**不应开放无人值守自动写入**。

**是否适合 AI agent 使用：**

- **适合（现在就能用）**：
  - 编码 agent / 脚本在已登录、已配置 `KB_TOKEN`/`--server` 的终端里做**受监督的读操作**：搜索、读页、列页面、列评论；`--json` 输出可直接接 `jq`。
  - 由人或 agent 以**单步、可回读核验**的方式做写操作：新建页面、只改标题或正文（带 `--revision` 或接受 409）、增删评论；前提是调用方自己加 `--json`、显式传 `--server`/`KB_TOKEN`、不在未加引号的多词参数或空环境变量上踩坑，并在写前后自检。
  - CLI 本体的安全基线可信：不打印 token、不写回覆盖值、不自动重试、无交互卡死。
- **不适合 / 不够用（现在不要交给 agent 自主做）**：
  - **无人值守的连续写操作**（批量建页/改页/删评论、超时重试、多个 agent 并行改同一页）：缺 dry-run、显式确认与幂等，重试会造成重复创建（D5=1）。
  - **从零自主发现知识库结构**：没有 `spaces` 命令，agent 无法仅靠 CLI 发现空空间或新空间的 key；只能靠用户告知、搜索命中或 `page get` 间接拿到（D1/D6）。
  - **长文阅读与摘要**：`page get` 返回整页 HTML（真实样例 44,761 字符），无纯文本/Markdown/截断/字段筛选，容易挤爆上下文（D6=1）。
  - **依赖“新鲜文档 + 技能”零样本上手**：没有 kb 的 SKILL/AGENTS/llms，根 README 不指向 CLI，仓库内现有 `kb-maintenance` 技能走的是 curl 而非 `kb`（D10=1）。
  - **需要可审计的真实写入证据时**：仓库内没有真实后端 E2E 自动化，写操作 AC 本轮只有 stub 证据（见第四节与第六节）。

**最重要的 5 个优化点（全部为 P0，详见第三节）：**

1. **O-01**：`page update` 在服务端响应缺少 `content` 时不得写入空串（防静默清空正文，数据丢失风险）。
2. **O-02**：拒绝多余位置参数与空字符串 `--server`/`--token`（消除“成功退出但做错事/打错环境”的静默错误）。
3. **O-03**：写命令增加 `--dry-run` 与非交互显式确认（`--yes`/`KB_YES`），把 D5（以及因缺显式开关而只得 1 分的 D4）从 1 提到 2，作为开放 agent 写入的门槛。
4. **O-04**：补齐缺失自动化测试，并把真实后端 E2E 脚本/脱敏日志纳入仓库（写 AC 不再只有 stub 与本地未跟踪文件）。
5. **O-05**：新增 kb 的 agent 入口（SKILL/AGENTS 索引）并对齐根 README、PRD、README 文案，让 agent 不必读源码上手。

**发布建议（判断）**：当前版本可定位为“**受监督的读写助手**”对外说明；在 O-01～O-03 完成前，不建议把 `kb` 开放给 agent 做无人值守写操作；O-04/O-05 完成后再宣称“agent 友好”。按目标推断，完成 P0（含 O-03 补上 `--yes` 后 D4、D5 同步升到 2）后评分约 16/30，完成 P1 后约 19–22/30（推断，非承诺；O-06/O-08 等需用户决定的项未批准时会更低）。

---

## 一、建设现状

### 1.1 做成了什么

**能力面：PRD v1 的“读 + 写核心”全部落地。** 共 11 个业务命令 + `help`（`cli/src/args.js:40-63`、`main.js:12-24`、`help.js:3-37`）：

- 认证：`login`（创建 write PAT、保存配置、注销临时网页会话）、`whoami`、`logout`（仅清本地 token，明确 `revokedOnServer:false`）。
- 读：`search <query>`（默认 20 条、`--limit 1..50`、本地截断）、`page get <pageKey>`（带 `sync=true`，不制造最近访问）、`page list --space <spaceKey>`（扁平列表、不含正文）、`comment list <pageKey>`。
- 写：`page create`（`--space`/`--title`/`--parent`/`--content` 或 `--content-file`）、`page update`（只改标题/只改正文/同时改，未提供字段补齐保留，自动或显式 `--revision`，409 不重试）、`comment add`（`--body`/`--reply-to`）、`comment delete`（无确认）。
- 全局：`--server`、`--token`、`--json`、`--help/-h`；服务地址与 token 优先级明确，覆盖值不回写配置。

**架构与实现质量：**

- 纯 Node 18+ ESM，**零第三方运行时依赖**（`cli/package.json` 无 `dependencies`/`devDependencies`，仅用 `node:crypto`、`node:fs/promises`、`node:os`、`node:path`、`node:readline` 与内置 `fetch`）。源码 + 入口 1,400 行，测试 656 行，README 157 行，`cli/` 共 **21 个受 Git 跟踪文件**（`git ls-files cli`；提交 `1d54746` 一次性加入 `cli/` 与 `docs/PRD/kb-cli.md`，含 PRD 共 22 个文件）。
- **只包装现有 `/api`，不复制权限逻辑**：空间角色、评论作者权限、HTML 清洗均由服务端判定（PRD A-01；各命令实现只做参数校验与请求组装），符合 PRD 约束 C-04/C-05。
- **帮助纯离线**：`--help`/子帮助不读凭据、不联网，内容包含命令、全局选项、默认地址优先级与示例（`help.js:3-79` 为根、`page`、`comment` 帮助及示例，`help.js:112-113` 为 `search` 示例；`cli.test.js:436-462`）。

**对 agent 而言已经做对的亮点（均有 T1 证据）：**

1. **机器契约干净**：`--json` 成功时 stdout 仅一个单行 JSON 外层 `{"ok":true,"data":...}`，失败时 stdout 为空、stderr 仅一个 `{"ok":false,"error":{"code","message","status"}}`；无 ANSI 颜色、无进度条（`output.js:5-28`；T1 D.3、F-16、AC-31 抽样）。
2. **错误可路由**：退出码 0–7 固定映射（0 成功 / 1 USAGE / 2 AUTH / 3 FORBIDDEN / 4 NOT_FOUND / 5 CONFLICT / 6 NETWORK / 7 BAD_REQUEST），400/401/403/404/409/5xx/断网/非 JSON 均有映射证据（`errors.js:1-67`、`http.js:41-61`、`cli.test.js:328-354,430-434`；真实 401/404/断网实测一致）；README 有完整退出码表。
3. **凭据安全处理克制**：配置存 `~/.kb/config.json`，目录 0700、文件 0600、同目录临时文件 + `rename` 原子替换；读取发现 644 自动收紧为 600（实测 644→600 且 exit 0）；`--server`/`--token`/`KB_SERVER`/`KB_TOKEN` 覆盖不写回；输出与错误不打印 token；`logout` 如实返回 `revokedOnServer:false`，不伪造已吊销（`config.js:32-131`、`runtime.js:10-51`、`cli.test.js:173-195,403-414`、`cli.test.js:129-130,155,372`；T1 D.11、AC-07/10/11/32）。
4. **非交互友好**：除 `login` 需密码外，所有命令不读 stdin、不弹确认、不打开浏览器、无分页器；`login` 支持 `--password` > `KB_PASSWORD` > 隐藏输入，非 TTY 无密码时快速失败 exit 1 而不是挂起；`page update`/`comment delete` 在 `</dev/null` 下 stub 实测直接完成（`auth.js:8-61`；T1 D.10、F-22、AC-34）。
5. **安全写入的已有基础**：`page update` 用 revision 做并发控制，409 映射为 exit 5 且不重试；写操作不自动重试（PRD A-08；`pages.js:128-149`）。
6. **隐私细节**：`page get` 固定带 `?sync=true`（源码与请求 URL 证据，`pages.js:39`、`cli.test.js:240`；网页“最近访问”是否变化未核对，见第六节）。

### 1.2 交付完整度与证据强度

**做得扎实的部分：**

- `cd cli && npm test` 实测 **29 / 29 通过**（Node v24.22.0，约 224ms）：`args.test.js` 7、`cli.test.js` 15、`config.test.js` 4、`server.test.js` 3。测试全部使用本地 HTTP stub 或直接单元调用，**无真实后端 E2E 自动化**。
- PRD F-01～F-23 均已实现（含 4 项 P1：F-06/F-19/F-20/F-21），未发现“声明实现但代码缺失”的功能。
- 真实后端**只读**路径有 T1 实测：`whoami`、`search --limit 1`、`page get`（24 字段、正文 44,761 字符）、`page get` 不存在 key（exit 4）、`page list --space 4`（29 项）、`page list` 不存在空间（exit 4）、`comment list`（空评论结构）、`logout`（临时 HOME，旧 token 仍有效）、644→600 权限收紧、无凭据/无效 token（exit 2）、断网（exit 6）；写路径与多类错误用 T1 临时 stub 实测（T1 B.3/B.4）。

**证据与交付缺口（事实，来自 T1 B.4/B.5/C-05/C-06 与本地核查）：**

1. **真实后端写入没有本轮可复现证据**：T1 按边界未对真实后端执行成功的 `login`、`page create/update`、`comment add/delete`，AC-19～AC-25、AC-27～AC-30、AC-33 的真实写路径只有 T1 stub 实测 + 主仓库本地未跟踪 `e2e-report.md` 的文字声明；`AC-16`（网页最近访问未被污染）未在网页核对。
2. **README 声明的 E2E artifacts 不在仓库**：`cli/README.md:157` 指向 `artifacts/e2e-real.sh`、`e2e-real.log`、`e2e-report.md`，但 worktree 中 `cli/artifacts` 不存在；`git ls-files cli` 无 artifacts；`.gitignore:3` 的 `artifacts/` 规则把主仓库同名本地目录忽略。无法与当前 HEAD 对齐审计，也无法在 CI 复现。
3. **AC 覆盖呈“stub 局部覆盖、真实端到端为零”**：按 T1 保守统计，34 条 AC 中 ✅ 8 条、⚠️ 16 条、❌ 10 条；多条核心命令缺仓库自动化（`page get` 成功、`page list`、`page create`、`page update` 正文分支/409、`comment list`、`comment delete` 成功、`--content-file`、30s 超时、非 JSON、`KB_SERVER` 优先级、AC-31 全矩阵、AC-33 token 扫描、AC-34 `</dev/null`）。
4. **安装/环境一致性**：`cli/package.json` 有 `bin.kb` 声明，但本机 PATH 上的 `kb` 链接到主仓库 `/Users/zhangwenzheng/github/intelligencehub/cli` 而非本 worktree；两边代码当前 `diff` 一致，存在漂移风险（T1 A.4）。worktree 未执行 `npm link`。
5. **Agent 接入文档未落地**：
   - 根 `README.md` 无 CLI 安装/入口说明（本地 `grep -n -i kb README.md` 仅命中 `KB_*` 环境变量，与 CLI 无关；T1 B.5 第 5 条）。
   - `.claude/skills/` 下只有 `kb-maintenance`，其 `SKILL.md` 的更新流程全部用 `curl` + 管理员会话 Cookie 调 API（登录、GET 最新、PUT 带 revision、409 重试），**没有使用 `kb`**；仓库没有面向 `kb` 的 `SKILL.md`/`AGENTS.md`/`llms.txt`。是否在知识库页面正文里介绍过 `kb` 本次未核查（不推断）。
   - 文档不一致：`docs/PRD/kb-cli.md:4` 状态行仍写“待确认第 10 节三项”，实际已按“建议 A”落地；`login` 普通文本输出字段顺序与 PRD 示例相反（`auth.js:134` vs PRD `:260`，C-10）；主仓库 `e2e-report.md` 仍称 PRD 预期 revision 0，而 PRD 已更新为实测 1（C-11）。
6. **未文档化的边界行为**：空字符串 `--server`/`--token` 静默回退（C-02）、多余位置参数静默忽略（C-01）、`-` 开头选项值需 `--opt=value`（C-07）、命令级选项不能前置（C-08），README/帮助均未说明。

### 1.3 与 PRD 的整体对照结论

- **功能实现：基本完整。** F-01～F-23 全部有实现；PRD 的权限边界、HTML 口径、不自动重试、不打印 token、只清本地 token 等关键约定在代码中成立。真实后端只读能力与错误映射符合 PRD；真实写能力**未被本轮独立验证**，只能确认请求格式（stub 断言）与主仓库本地报告的文字声明。
- **验收证据：未达到 PRD §12 的交付要求。** PRD 要求“自动化验证至少覆盖 AC-01～AC-34”，当前仓库测试是 29 个 stub/单测，没有一条 AC 有真实后端端到端自动化；README 宣称的 artifacts 未随仓库交付。这属于交付完整度问题，不等于功能不可用，但影响“可审计/可回归”。
- **Agent 适配：实现停在“机器可调用”，未到“agent 可自助”。** 机器契约、退出码、非交互、凭据安全是强项；发现（无 spaces/version/doctor/schema）、安全写入（dry-run/确认/幂等）、上下文效率（纯文本/截断）、agent 文档入口缺位。
- **PRD 文档状态自身需同步**：第 4 行状态、Q1–Q3 的最终决定、登录文案示例应随实现固化。

### 1.4 `zhixu-sync`（`sync/`）的定位

按照 T1 A.5：`zhixu-sync@0.1.0` 是**面向开发者的本地 Markdown 双向同步工具**，不是为 AI agent 设计的 CLI，也不在 `cli/` 的 PRD v1 范围内：

- 形态：没有 `bin` 字段，只能 `cd sync && npm install` 后用 npm scripts 或 `npx tsx src/cli.ts` 运行；要求 Node 20+；有运行时依赖 `chokidar`、`jsdom`、`tsx`；1,170 行 TypeScript，无自动化测试。
- 能力：`login`（创建**一年期** PAT，存 `<vault>/.zhixu/config.json`，与 `kb` 的 `~/.kb/config.json` 不同）、`sync [--watch] [--full]`、`status`、`resolve --page <id> --keep local|server`；常驻监听、本地文件夹双向同步、`.zhixu/manifest.json` 与冲突副本；README 自述本地新建/删除同步尚未完成（M5）、只支持有限 Markdown schema。
- 与 `kb` 的关系：两套独立工具，不共享代码、不共享配置、不共享凭据；`kb` 是终端读+写核心 CLI，`sync` 是开发者离线/准实时同步器。**建议保持分离**：不把 `sync` 合并进 `kb`，也不把它作为 agent 接入路径（PRD 2.2 明确离线与双向同步为非目标；`sync` 的长效令牌、无测试、开发态运行都不适合作为 agent 可信入口）。

---

## 二、AI agent 适用性评估

> 评分依据 T2 rubric（`docs/reviews/kb-cli-agent-benchmark.md` 第一节），取证来自 T1 的实测/源码行号与本次只读抽查。`?` 表示该维度有部分行为因 T1 证据局限未能实测，评分基于已有证据与源码，不把推断当事实。

### 2.1 评分总表

| 维度 | 分数 | 判定理由（一句话） | 关键证据（T1 file:line / 实测项） | 未验证项（?） |
| --- | :---: | --- | --- | --- |
| **D1 可发现性与自描述** | **1** | 根帮助与部分子帮助有示例和环境变量，但无 kb 的 LLM 入口、无机器 schema，叶级帮助缺示例且根命令摘要不标必填参数。 | `help.js:3-79,112-113`（根/`page`/`comment`/`search` 有示例；`login` 81-89 无示例段，`page get/list/create/update` 116-145、`comment list/add/delete` 147-164 也无示例；根帮助 `page list`/`page create` 未标必填）；T1 D.1；根 README 无 CLI；`.claude/skills` 仅 `kb-maintenance`（curl）。 | ? 无（文件与帮助输出均已核实） |
| **D2 输出契约与可解析性** | **2** | `--json` 信封、stdout/stderr 严格分离、结构化错误、无 ANSI 已在 stub 与真实只读验证，且有 `--limit`；缺字段契约文档、截断标记、流式/详略。 | `output.js:5-28`；`cli.test.js` 多处断言单行 JSON/空 stdout；T1 D.3、F-16、AC-31 抽样；`search --limit` 实测；README:101-117。 | ? AC-31 未对全部 8 类成功命令做一次完整矩阵（真实写命令响应体未观察） |
| **D3 错误语义与退出码** | **2** | 0–7 退出码与错误码文档化，400/401/403/404/409/5xx/断网/非 JSON 可区分且不泄露 token；缺 `hint`/下一步命令/可重试标注，EPIPE 会打堆栈。 | `errors.js:1-67`；`http.js:41-61`；`cli.test.js:328-354,430-434`；T1 D.9/D.12；真实 401/404/断网实测一致；README:121-130；C-09。 | ? 真实只读 token 403、真实写入 409、30s 超时未在真实后端复现（stub 覆盖） |
| **D4 非交互与自动化** | **1** | 除登录密码外全程无提示/不读 stdin、无 TTY 快速失败、无浏览器/分页器/颜色；但没有任何显式非交互确认开关（`--yes`/`--force`/`--no-input`/`--non-interactive`），不满足 T2 2 分条件。 | `auth.js:8-61`；`args.js:3-8,10-38`（全局/命令选项表无任何非交互确认开关）；T1 D.10、F-22；实测 `page update`/`comment delete </dev/null` stub exit 0；`login </dev/null` 无密码 exit 1 USAGE；`cli.test.js:436-462`。 | ? 真实后端登录成功（创建 PAT）与只读 token 未实跑 |
| **D5 幂等与安全写入** | **1** | 有 revision/409 冲突检测且不自动重试，但无 dry-run、无写前确认/`--yes`、创建/评论无幂等；rubric 1 的“确认/`--force`/`--dry-run` 之一”均无，因已有并发保护取 1（偏下限，严格可记 0）。 | T1 D.6、C.x、F-23；`pages.js:128-149`；`cli.test.js:234-282`；PRD A-08；T2 §5.4“D5 ≤ 1 不应开放自动写入”。 | ? 真实后端写与并发 409 仅 stub 验证；重试重复创建行为由源码推出 |
| **D6 上下文效率** | **1** | `page list`/`search` 精简且有 `--limit`；但 `page get` 原样全量 HTML（真实 44,761 字符），无纯文本/Markdown/截断/字段筛选，不满足 2 的正文可读与截断提示。 | T1 D.4、D.5、D.13、C-16；真实 `page get` 44,761 字符；`pages.js:37-50`；`search.js:24-25`；README:64。 | ? 未测命令耗时/token 实测；非空大评论列表未实测 |
| **D7 认证与多环境** | **2** | 优先级（flag > env > 配置）、覆盖不回写、0600/0700 与自动收紧、不打印 token、logout 本地/远端语义清晰，均实测或测试；缺多 profile 与最小权限（read scope）登录。 | `config.js:32-131`；`runtime.js:10-51`；T1 D.11；AC-07/08/10/11/32；真实 `whoami`/`logout`；`cli.test.js:173-195,403-414`；`server.test.js`。 | ? 真实只读 token 403（AC-30）、真实成功 login 创建 write PAT（AC-05）未实跑；真实测试账号为 `zhangwenzheng`（系统管理员），非 PRD 演示账号 `admin` |
| **D8 组合与批处理** | **1** | JSON 可接 `jq`、`--content-file` 可读文件；无 stdin/`-`（C-07）、无批量/分页（C-16）、命令级选项不能前置且报错误导（C-08）。 | T1 D.6、C-07、C-08、C-16、F-19；`args.js:69-126,173-183`；`search.js:24-25`；`README.md:54`。 | ? `--content-file` 仅 stub 验证，未在真实后端建页 |
| **D9 可观测性与调试** | **1** | 错误对象含 code/message/status 提供基础定位；无 `--debug`/`--verbose`、请求 ID、耗时、日志级别，管道关闭会出 EPIPE 堆栈；按“有基础定位但缺开关”取 1（偏下限）。 | T1 C-09、C-17、D.7、D.9；`http.js:29,43-56`；实测 `--version`/`doctor`/`schema` 均 USAGE exit 1；EPIPE 实测出现堆栈。 | ? 30s 超时路径未实际等待验证（仅源码） |
| **D10 文档与 agent 集成** | **1** | `cli/README.md` 示例/认证/退出码完整，但根 README 无 CLI 入口、无 kb 的 SKILL/AGENTS/llms，仓库内唯一技能 `kb-maintenance` 用 curl 而非 kb，且存在 PRD/README/文案不一致。 | T1 B.5、C-10、C-12；本地 `.claude/skills/kb-maintenance/SKILL.md`（curl + `/tmp/kb.cookies` 流程）；根 `README.md` grep；`cli/README.md`。 | ? 知识库页面 12/13 的正文是否介绍 `kb` 本次未读取核查 |
| **总分** | **13 / 30** | 读核心可用、写安全与 agent 集成不足 | — | — |

### 2.2 分维补充说明（为什么不是更高/更低）

- **D1=1 而非 2**：2 分要求“每层帮助有参数、至少一个可复制示例、相关环境变量”+“仓库内至少一种 LLM 友好入口（AGENTS.md/llms.txt/SKILL.md）”。`kb` 的帮助质量接近 2（根、`page`、`comment`、`search` 有示例；`login` 的 `help.js:81-89` 无示例段；根帮助列出 `KB_SERVER`/`KB_TOKEN`），但叶级帮助（`page get/list/create/update`、`comment list/add/delete`）没有示例，根命令摘要不显示必填参数；更关键的是**没有面向 `kb` 的 LLM 入口**（`kb-maintenance` 只服务知识库回填流程且走 curl），因此取 1。
- **D2=2 而非 1/3**：机器输出契约在实测中表现很好（单行 JSON、stdout/stderr 分离、结构化错误、无 ANSI、`--limit`），达到 2 的主体；但字段是服务端响应透传（`page create` 在 stub 透传 `parentId`，`comment delete` 204 空体时可能没有 `data`，T1 D.3），没有字段契约文档与 `--fields`/截断标记/分页游标/NDJSON，达不到 3。
- **D3=2 而非 3**：退出码与错误码表完整、冲突与网络可区分、无 token/堆栈（正常路径）达到 2；但错误不主动给“下一步可执行命令/参数”（除本地用法提示），不区分 `retryable`，EPIPE 边界会露出 Node 堆栈，403 无额外指引（T1 D.9），达不到 3。
- **D4=1 而非 2**：实际非交互表现干净（无写确认提示、无分页器、登录可用 env、无 TTY 快速失败，明显好于 0 的“默认交互会卡死”），但 T2 rubric 的 2 分明确要求“所有可能写或危险的操作都有显式非交互确认开关（`--yes`/`--force`/`--no-input`/`--non-interactive`）”；源码 `args.js:3-8,10-38` 的全局/命令选项表无任何此类开关（`comment delete` 与所有写命令都是直接执行），按“最高且全部满足”取 1；agent 环境检测、CI 用法文档等 3 分特征也不具备。
- **D5=1（门槛维度）**：有并发保护（revision/409）与不自动重试，明显好于 0；但没有 dry-run、无 `--force`/`--yes`/确认、创建与评论无幂等，重复执行会重复创建。按 T2 的“D5 ≤ 1 不应开放自动写入”，**无论记 0 还是 1，结论都是写入需门槛**。
- **D6=1**：列表分离与 `--limit` 满足 2 的部分要求（列表默认精简、限制可调），但正文是原始 HTML 全量返回，没有纯文本/Markdown 可读形式，也没有截断/总数提示与字段选择（真实 44,761 字符样例），不满足 2 的“有截断或总数提示 + 正文可读形式”。
- **D7=2 而非 3**：现有多环境能力通过 `--server`/`KB_SERVER` 和 `--token`/`KB_TOKEN` 做临时覆盖，但不支持 profile 名切换、多账号或按需创建 read scope token（`login` 固定创建 write PAT），缺“最小权限令牌/多账号切换”。
- **D8=1**：支持文件输入（`--content-file`）和 JSON 管道，但没有 stdin `-`、没有批量、没有分页/续读，且命令级选项位置受限（`kb page --space 4 list` 报“未知命令 page 4”）；`--limit` 仅本地截断，超过服务端 50 条无法继续取。
- **D9=1**：唯一定位信息是错误对象里的 code/message/status；没有调试开关、日志文件、请求 ID、耗时；EPIPE 表现为未捕获异常堆栈。给 1 而不是 0 是因为结构化错误至少让 agent 能按 code/status 分支；若是 0 也不改变“需补可观测性”的结论。
- **D10=1**：仓库有 `cli/README.md`（命令示例、认证、退出码、限制），满足 1；但没有任何针对 `kb` 的 SKILL/AGENTS/llms，根 README 不指向 CLI，现有唯一 SKILL 还让 agent 绕开 `kb` 改用 curl，达不到 2。

### 2.3 亮点、短板与最影响 agent 的关键风险

**亮点（可直接对外说明）：**

- 机器契约稳定且已测试：单行 JSON + stderr 分离 + 0–7 退出码 + 30s 超时 + 不重试写。
- 凭据与隐私处理到位：权限收紧、原子写、不泄露、覆盖不回写、logout 诚实。
- 非交互与零依赖：Node 18+ 即跑，无任何交互卡点，无第三方依赖。
- 服务端权威：不复制权限逻辑，写操作仍受空间角色与 HTML 清洗约束。

**短板：**

- Agent 上手依赖读 README/源码：无 skill/AGENTS、无 schema、无 `--version`/`doctor`。
- 无显式非交互确认开关（`--yes`/`--force`/`--no-input`/`--non-interactive`）；写与删除命令直接执行，D4 因此只有 1 分。
- 写安全缺“预览 + 确认 + 幂等”三件套中的全部（只有并发 409）。
- 长正文直接污染上下文；无纯文本/截断/字段筛选。
- 真实后端写入证据缺失，仓库内无 E2E 自动化，artifacts 被忽略。
- 少量边界行为静默出错（多余参数、空值覆盖、缺 content 写空串）。

**最影响 agent 的关键风险（按严重度排序）：**

1. **静默成功但做错事（最高）**：未加引号的多词搜索只取第一个词并 exit 0（C-01）；`--server ""`/`--token ""` 回退到配置/环境变量，可能把配置 token 发往 `KB_SERVER` 指向的地址（C-02）。agent 会把错误结果当成功继续推理。
2. **写操作无护栏（高）**：没有 dry-run/显式确认/幂等，超时重试或连续调用会重复建页/评论；`page update` 在响应缺 `content` 时可能写入空串（C-03，边界但后果是数据丢失）。
3. **真实写入能力未被独立验证（高）**：写类 AC 只有 stub 与未入库的本地报告；如果真实后端接口有细微差异（如响应字段、权限），当前测试无法发现。
4. **上下文成本失控（中高）**：整页 HTML 原样返回（实测 44,761 字符），agent 读几页就消耗大量上下文，且 HTML 噪声降低推理质量。
5. **接手成本高（中）**：无 kb skill/AGENTS、根 README 不指向 CLI、现有技能用 curl，agent 要么不知道有 `kb`，要么从头摸索。

---

## 三、优化点清单

### 3.1 分级与排序理由

- **分级维度说明**：**优先级**（P0/P1/P2）是“做不做、何时做”的产品排序；**范围**（v1 内修补 / 超范围增强）表示是否超出当前 PRD v1 承诺。两者正交：超范围增强若被判定为高优先级，可以出现在 P0/P1，但含义是“建议优先纳入 v1.1”，其中标注“需用户决定 N”的条目必须经第五节批准，未单独标注的（如 O-09、O-13）也属于 v1.1 建议项、未获批准不实施；P2 则是不建议在当前周期启动的扩展项。
- **P0（立即/下一迭代修，含 v1 内修补与需批准的安全增强）**：会导致数据丢失、静默错答、未授权环境串用，或直接阻断 agent 安全写入与可信交付的项。排序：数据安全（O-01）> 静默错误（O-02）> 写安全门槛（O-03）> 交付证据（O-04）> agent 入口（O-05）。前两项成本低（S）且直接消除“exit 0 但结果错”；O-03 是 T2 明确的写操作开放门槛（超范围增强，需用户决定 1）；O-04 是 PRD §12 已有义务；O-05 几乎不改行为，对 D1/D10 提升最大。
- **P1（应做，含 v1 内修补与需批准的小幅增强）**：显著改善 agent 可发现性、输出契约、上下文效率、错误可操作性、凭据健壮性与调试能力；不阻断“受监督读写”，但决定 agent 能否独立高效完成任务。其中 O-06/O-08 是超范围增强（分别需用户决定 2/3），O-09/O-13 是建议纳入 v1.1 的超范围增强，O-07/O-10/O-11/O-12 以 v1 内修补/小幅增强为主。
- **P2（可考虑/后续，均为超范围增强）**：超出 PRD v1 边界、需要用户拍板或需要服务端配合，且当前收益/成本比低于 P0/P1 的能力（Markdown 读写、分页/批量/NDJSON、服务端幂等、profile/只读 scope、MCP）；不进入本轮迭代，待真实需求与评测支撑后再启动。
- 每条标注：**类型**（修已有 bug / 补测试与证据 / 补 agent 接入文档 / 新能力）与**范围**（v1 内修补 / 超范围增强）。标注“需用户决定 N”的条目见第五节。

---

### 3.2 P0（建议立即/下一迭代修）

#### O-01 `page update` 缺正文时不得清空正文

- **类型 / 范围**：修已有 bug｜v1 内修补
- **问题与对 agent 的影响**：`page update` 只改标题时依赖 GET 当前页补齐正文；若响应缺少 `content` 或类型不是字符串，现有代码会 `content ?? ''` 发出 PUT，**静默把正文清空**且服务端返回成功（T1 C-03，`cli/src/commands/pages.js:136-146`）。agent 最常见的“只改标题”操作存在数据丢失风险，且 exit 0 无法察觉。
- **建议方案（可观察行为）**：
  - 未显式提供 `--content`/`--content-file` 时，只有从服务端读到的 `page.content` 是字符串（允许空字符串）才允许继续；否则在发出 PUT 前失败，退出码 6、`error.code` 为 `NETWORK`，message 说明“服务端返回的页面缺少可保留的 content，已中止更新，未写入”。
  - 显式提供正文时不受此限制；空字符串正文仍视为合法值。
  - 该行为写入 README/帮助的 `page update` 说明。
- **验收标准**：
  - **AC-01**：前置 stub 对页面 GET 返回不含 `content` 字段的页面对象；操作 `kb page update <key> --title "新标题" --json`（stub 有效凭据）；预期退出码 6，stderr 为单行错误 JSON 且 `error.code === "NETWORK"`，message 含 `content` 与“未写入”，stub 收到的 PUT 请求数为 0。
  - **AC-02**：前置 stub 的 GET 返回 `content: ""` 的页面对象；操作 `kb page update <key> --title "新标题" --json`；预期退出码 0，PUT 请求体 `content === ""`，`title === "新标题"`，不因合法的空正文报错。
- **对应维度 / 证据**：D5；T1 C-03、F-12；`cli/src/commands/pages.js:136-146`；README:83。
- **预估工作量**：S

#### O-02 拒绝多余位置参数与空字符串 `--server`/`--token`

- **类型 / 范围**：修已有 bug｜v1 内修补
- **问题与对 agent 的影响**：
  - 多余位置参数被静默忽略（T1 C-01，`args.js:193-213`、`search.js:17`）：`kb search 发布 流程` 只搜“发布”且 exit 0；`kb page get old new` 忽略 `new`。agent 未给多词加引号时会得到静默错误的答案。
  - 显式传入的空字符串被 `nonEmpty` 当作未提供，静默回退到环境变量/配置/默认值（T1 C-02，`runtime.js:6-12,41-51`）：`--server "" --token ""` 可能让配置中或 `KB_SERVER` 指向的环境收到 token，属于目标串用/凭据外发风险。
- **建议方案（可观察行为）**：
  - 所有命令只接受其定义的位置参数个数；出现多余位置参数时本地失败：退出码 1、`error.code:"USAGE"`、stdout 为空、不发起任何网络请求。
  - 显式传入 `--server ''`/`--server=`、`--token ''`/`--token=`（空字符串）时本地失败：退出码 1、`USAGE`、message 指明选项为空，不回退到任何来源、不读配置、不发请求。
  - 环境变量 `KB_SERVER`/`KB_TOKEN` 为空字符串时视为未设置（沿用现有回退链），并在 README 说明这一口径。
- **验收标准**：
  - **AC-03**：前置 stub 有效凭据；操作 `kb whoami extra --json`、`kb search '画板' zzzzz-no-such --json`、`kb page get 12 ignored --json`；预期三条均退出 1、stderr 单行 `error.code === "USAGE"`、stdout 为空，stub 收到请求数为 0。
  - **AC-04**：前置临时 HOME 配置有效 `server`/token 并指向 stub；操作 `kb whoami --token '' --json`、`kb whoami --server '' --json`、`kb whoami --token= --json`；预期均退出 1 `USAGE`，stub 请求数为 0，配置文件字节不变；另 `KB_TOKEN='' kb whoami --json` 仍按配置 token 成功（退出 0）。
- **对应维度 / 证据**：D1、D3、D7；T1 C-01、C-02；`cli/src/args.js:193-213`、`cli/src/runtime.js:6-12,41-51`、`cli/src/commands/search.js:17`。
- **预估工作量**：S

#### O-03 写操作安全：`--dry-run` 预览 + 非交互显式确认

- **类型 / 范围**：新能力（安全写入）｜超范围增强（PRD v1 未要求，但建议列为 v1.1 最高优先；**需用户决定 1**，采纳后需同步修改 PRD AC-19～AC-25、AC-27～AC-30、AC-33、AC-34 与 AC-12 的建页步骤，以及 README/帮助）
- **问题与对 agent 的影响**：D5=1。`page create`、`page update`、`comment add`、`comment delete` 均在无预览、无确认的情况下直接写入；`page create` 与 `comment add` 每次执行都新建资源，无幂等键，超时后重试会重复创建（T1 D.6；`pages.js:100-106`、`comments.js:49-55`）。T2 明确建议 D5 ≤ 1 不应开放自动写入。agent 在无人监督下执行多步写入时无法“先看再写”，也难以向用户披露将发生的变更。
- **建议方案（可观察行为）**：
  - `page create`、`page update`、`comment add`、`comment delete` 支持 `--dry-run`：输出将要执行的 HTTP 方法、目标 server、目标资源/键与请求体关键字段（如 `space`、`title`、`content` 长度与前 120 字符、`parent`、`body`、`replyTo`、`revision`），JSON 模式下 `data.dryRun === true`；**不发送任何写请求**（`page update` 允许只读 GET 当前页以补齐字段），退出码 0；必填校验与参数错误仍按原规则先在本地失败。
  - 写命令执行前必须显式确认：非交互环境（stdin 非 TTY，含 `--json`/`</dev/null`/CI）未提供 `--yes` 或 `KB_YES=1` 时**不发送写请求**，快速失败退出码 1 `USAGE`，message 指明“加 `--yes` 或设置 `KB_YES=1` 后重试”；交互 TTY 下无 `--yes` 时提示确认、默认答案为 No，拒绝时退出码 1 且不写入。`--dry-run` 不需要 `--yes`。
  - 所有写命令（`page create`/`page update`/`comment add`/`comment delete`）成功时，JSON `data` 均包含布尔字段 `dryRun`：真实写入为 `false`，`--dry-run` 为 `true`；非 `--json` 文本输出不承诺字段稳定。README/帮助说明 `--dry-run`、`--yes`、`KB_YES`、“写操作不自动重试”以及 `data.dryRun` 语义。
  - 现有并发语义不变：`page update` 显式 `--revision` 冲突仍退出 5 且只发 1 次 PUT。
- **验收标准**：
  - **AC-05**：前置 stub 有效凭据；操作 `kb page create --space 4 --title T --content '<p>x</p>' --dry-run --json` 与 `kb page update <key> --title T2 --revision 3 --dry-run --json`；预期均 exit 0，stdout 单行 JSON 含 `data.dryRun === true` 以及将发送的方法/路径/关键字段（更新预览含 `revision === 3`），stub 收到的 POST/PUT/DELETE 请求数为 0。
  - **AC-06**：非交互（`</dev/null`）执行 `kb page create --space 4 --title T --json`（不带 `--yes`、未设 `KB_YES`）；预期 exit 1、`error.code === "USAGE"`、message 含 `--yes`，stub 写请求数为 0；随后加 `--yes` 执行 exit 0，输出 `data.dryRun === false` 且仅发 1 次 POST；再用 `KB_YES=1` 执行另一条写命令 exit 0 且 `data.dryRun === false`。
  - **AC-07**：`comment delete <key> --json` 无 `--yes`（stub 有效凭据）exit 1 `USAGE` 且无 DELETE 请求；加 `--yes` 成功 exit 0 且输出 `data.dryRun === false`；`page update` 带显式 revision 触发 stub 409 时 exit 5 `CONFLICT` 且 PUT 请求数为 1（不自动重试）。
- **对应维度 / 证据**：D5、D4、D3；T1 D.6、C.x、F-22；`cli/src/commands/pages.js:100-106,128-149`、`cli/src/commands/comments.js:49-70`、`cli/src/http.js:33`；T2 D5 rubric 与 §5.4。
- **预估工作量**：M

#### O-04 补齐自动化测试缺口 + 真实后端 E2E 入库

- **类型 / 范围**：补测试/证据｜v1 内修补（PRD §12 要求自动化覆盖 AC-01～AC-34；README:157 已声明 artifacts）
- **问题与对 agent 的影响**：29 项测试全为 stub/单测；`page get/list`、`page create`、`page update` 正文与 409、`comment list`、`comment delete` 成功、`--content-file`、30s 超时、非 JSON、`KB_SERVER` 优先级、AC-31 全矩阵、AC-33 token 扫描、AC-34 `</dev/null` 均无仓库自动化；真实后端写操作（AC-19～AC-25、AC-27～AC-30）只有 stub 与未跟踪的本地报告；README 声明的 `cli/artifacts/` 不在仓库且被 `.gitignore` 忽略（T1 B.4/B.5、C-05/C-06）。结果是：接口一变化就可能静默破坏未覆盖路径，评审/agent 无法从仓库获得“真实可写”的可靠证据。
- **建议方案（可观察行为）**：
  - 仓库内补齐单元/stub 测试：覆盖上述所有缺失路径（可用可注入的短超时测试超时，不真的等 30 秒）。
  - 仓库内新增可执行的真实后端 E2E 脚本与脱敏报告/日志（路径与 README 一致或更新 README），纳入 Git、不被 `.gitignore` 忽略；脚本使用 `HOME=$(mktemp -d)` 隔离配置，使用测试空间/测试账号（**需用户决定 5**），结束后清理测试数据或固定可重复的测试数据；日志中任何 token 脱敏为 `***`。
  - E2E 必须覆盖真实写闭环：成功 `login` 落盘（文件 600、无 token 输出）→ `page create` → `page get`/`search` 可见 → 只改标题/只改正文保留另一字段 → 显式 revision 409 → `comment add`（根/回复）→ `comment list` → `comment delete` → 只读 token 写操作 403；并验证 400/401/403/404/409/断网退出码。
  - `npm test` 默认只跑不依赖真实后端的测试；E2E 作为单独命令/脚本并在无环境变量时明确报错而非静默跳过。
- **验收标准**：
  - **AC-08**：操作 `cd cli && npm test`；预期 exit 0、0 skipped，测试用例可逐项对应以下场景（通过测试名或断言核对）：`page get` 成功、`page list` 成功、`page create` 基本/`--parent`/`--content-file`、`page update` 仅改正文与 409 冲突、`comment list`、`comment delete` 成功、可注入短超时触发超时错误、非 JSON 2xx 响应、`KB_SERVER` 覆盖配置、8 类成功命令 `--json` 矩阵（AC-31）、token 输出扫描（AC-33）、`</dev/null` 下 `page update`/`comment delete` 不挂起（AC-34）。
  - **AC-09**：按仓库内的 E2E 脚本在真实后端运行：所有写闭环场景（登录成功、建页、get、搜索命中、改标题/改正文、409、评论增/列/删、只读 token 403）通过；脚本、脱敏日志、报告均受 Git 跟踪（`git ls-files cli` 可查到）；日志与报告 `grep -F "<token>"` 命中数为 0；脚本使用临时 HOME，不修改 `~/.kb/config.json`。
  - **AC-10**：README 中 artifacts/验证入口路径在仓库中真实存在且可执行，或 README 已改为指向实际入库路径；`git ls-files cli | grep -i artifacts` 非空；不设置真实环境变量运行 `npm test` 仍全部通过。
- **对应维度 / 证据**：D2、D3、D7、D10（可信度）；T1 B.1、B.4、B.5 第 1 条、C-05、C-06、E 第 1/3/7 条；`cli/README.md:157`；`.gitignore:3`。
- **预估工作量**：M

#### O-05 提供 kb 的 agent 入口并对齐文档

- **类型 / 范围**：补 agent 接入文档｜v1 内修补（基本不改命令行为，涉及文档与技能文件；落地时需在后续迭代修改 `README.md`、`docs/PRD/kb-cli.md`、`.claude/skills/`，本文不代改）
- **问题与对 agent 的影响**：没有 kb 的 SKILL/AGENTS/llms 入口；根 README 不指向 CLI；仓库唯一技能 `kb-maintenance` 用 curl 操作页面 12/13，导致团队 agent 在“维护知识库”场景绕开 `kb`；`login` 文案与 PRD 示例相反、PRD 状态行过期、主仓库 e2e-report 与 PRD 不一致（T1 B.5、C-10/C-11/C-12；本地 `.claude/skills/kb-maintenance/SKILL.md`）。agent 要么不知道 `kb` 存在，要么必须通读 README 甚至源码才能猜对用法。
- **建议方案（可观察行为）**：
  - 新增一份面向 agent 的 kb 指引（建议路径 `.claude/skills/kb/SKILL.md`，或等价 AGENTS.md 段落），内容包含：何时用 `kb`（终端读写/评论）与何时用网页；认证与目标环境（`KB_TOKEN`/`KB_SERVER`/`--server`/`kb login`，强调优先环境变量、不要用 `--token`/`--password` 以免进程列表暴露）；常用工作流示例（搜索→读页→改标题→评论，全部带 `--json`）；退出码表与错误对象字段；HTML 正文口径；写入前读 revision、409 不重试、按 O-03 执行 `--dry-run`/`--yes`；空间/页面/评论 key 的获取方式；不包含任何真实 token 或密码。
  - 根 `README.md` 增加 CLI 章节：安装（`cd cli && npm link`）、入口 `cli/README.md`、agent 指引路径。
  - 文档一致性修复：`login` 普通文本顺序改为 PRD 示例 `已登录 <username>（<displayName>）`（或同步更新 PRD 示例，二选一但需一致）；`docs/PRD/kb-cli.md:4` 状态行更新为已确认选择；`cli/README.md` 补上 C-01/C-02/C-07/C-08 的真实参数行为；`e2e-report.md` 若保留则与当前 PRD 对齐（revision 初始值已为 1）。
  - 现有 `kb-maintenance` 技能：后续迭代评估改为优先调用 `kb`（需用户确认，不作为本条验收的阻塞项）。
- **验收标准**：
  - **AC-11**：仓库存在面向 kb 的 agent 指引文件（如 `.claude/skills/kb/SKILL.md` 或 `AGENTS.md`），可 `grep` 核验包含：`kb --help`、`--json`、`KB_TOKEN`、`KB_SERVER`、退出码说明或 `cli/README.md` 链接、至少 3 条完整可复制命令示例（`search`、`page get`、`page update`）；文件内无 64 位十六进制 token 样式的明文密钥。
  - **AC-12**：一致性核验脚本/人工对照通过：`kb --help` 的命令集合、全局选项、退出码说明与 `cli/README.md` 无矛盾；根 `README.md` 存在 `kb` 安装/入口章节并指向 `cli/README.md` 与 agent 指引路径；`docs/PRD/kb-cli.md` 状态行不再写“待确认第 10 节”；stub 下 `login --json`/普通文本输出的字段顺序与最终确定的 PRD 一致；`cli/README.md` 说明空字符串 flag 报错、多余位置参数报错、`-` 开头值用 `--opt=value` 或 O-10 新行为、命令级选项位置规则。
- **对应维度 / 证据**：D1、D10；T1 B.5、C-10、C-12、D.1；本地 `.claude/skills/kb-maintenance/SKILL.md`（curl 流程）；根 `README.md`；`docs/PRD/kb-cli.md:4,260`；`cli/README.md`。
- **预估工作量**：S

---

### 3.3 P1（应做）

#### O-06 只读空间发现命令 `kb spaces`

- **类型 / 范围**：新能力｜超范围增强（PRD 2.2“空间管理”非目标，但只读列表不同于管理；**需用户决定 2**）
- **问题与对 agent 的影响**：`kb spaces` 不存在（实测 USAGE exit 1）；`search` 结果只有 `spaceId`/`spaceName`、无 `spacePublicId`；`page list --space` 需要预先知道 space key；新空间/空空间时 agent 无法仅靠 CLI 发现目标空间（T1 C-04、D.2、`args.js:40-63`）。后端已有 `GET /api/spaces`（只读）。
- **建议方案（可观察行为）**：
  - 新增 `kb spaces [--json]`：调用 `GET /api/spaces`，成功 JSON `{"ok":true,"data":{"spaces":[{id, publicId, name, ... , myRole}]}}`，至少保证每项含 `id`（数字）、`publicId`（字符串）、`name`、`myRole`；无凭据退出 2，服务端错误按现有退出码映射；不提供创建/修改/删除空间能力。
  - 根帮助、`kb help spaces`、README 列出该命令与示例；`kb --help` 命令摘要标出无需参数。
- **验收标准**：
  - **AC-13**：使用有效配置对真实后端执行 `kb spaces --json`：退出 0，stdout 单行 JSON，`data.spaces` 为数组，每项含 `id`（number）、`publicId`（string）、`name`（string）、`myRole`；临时 HOME 无凭据执行 exit 2 `AUTH`；stub 返回 500 时 exit 6 `NETWORK`、401 时 exit 2 `AUTH`。
  - **AC-14**：取 AC-13 返回的任一空间，执行 `kb page list --space <publicId> --json` 与 `kb page list --space <id> --json`（stub 或真实只读）均 exit 0 且返回相同页面集合；`kb --help` 与 `kb help spaces` exit 0 并含 `spaces` 示例；`kb spaces extra --json` exit 1 `USAGE` 且无请求。
- **对应维度 / 证据**：D1、D7；T1 C-04、D.2；`cli/src/args.js:40-63`；后端 `SpaceController.java` `GET /api/spaces`（T1 C-04 引用）。
- **预估工作量**：S

#### O-07 JSON 字段契约文档与 `--fields` 字段裁剪

- **类型 / 范围**：新能力（字段契约文档属 v1 内修补；`--fields` 为小幅增强）｜v1 内修补 + 小幅超范围
- **问题与对 agent 的影响**：字段名与结构直接透传服务端，CLI 无字段白名单/契约文档（`page create` 在 stub 会透传额外 `parentId`；`comment delete` 服务端若返回 204 空体可能没有 `data`，T1 D.3/B.5 第 6 条）；README 只零散提到部分字段，agent 无法预知稳定字段，也缺少按需裁剪手段（D2 未达 3，D6 缺过滤）。
- **建议方案（可观察行为）**：
  - 新增 `cli/docs/json-contract.md`（或 README 专章）：逐命令列出成功 `data` 必现字段名与类型、错误对象固定字段 `{code, message, status}`（及后续可选 `hint`/`retryable`）、退出码表、兼容性承诺（允许新增字段，不删除/改名/改类型；破坏性变更需主版本）。
  - `search`、`page list`、`comment list`、`spaces`（如上线）支持 `--fields <f1,f2,...>`：只保留每项中指定字段；指定不存在字段时本地失败 exit 1 `USAGE`、不发请求；不支持的 `--fields` 命令仍按未知选项报错。
  - 输出继续保留 `{ok:true,data:...}` 外层；列表项字段裁剪后结构不变。
- **验收标准**：
  - **AC-15**：`cli/docs/json-contract.md` 存在，列出的每个命令成功 `data` 必现字段在对应命令的 stub 输出中均存在（新增契约测试在 `npm test` 中断言并通过）；真实只读 `page get`/`page list`/`search`/`comment list`/`whoami` 输出的关键字段与文档一致，无文档未提及的必现字段矛盾。
  - **AC-16**：前置 stub 有效凭据；`kb page list --space 4 --fields publicId,title --json` 退出 0，`data.pages` 每项键集合恰好为 `{publicId,title}`；`kb search 画板 --fields publicId,title,excerpt --json` 每项键集合恰好为指定三字段；`kb page list --space 4 --fields no-such-field --json` 退出 1 `USAGE`、stdout 空且请求数为 0。
- **对应维度 / 证据**：D2、D6；T1 D.3、B.5 第 6 条、AC-31；`cli/src/output.js:5-28`、`cli/src/commands/pages.js:107-108,150-151`、`cli/src/commands/comments.js:56-57,69`。
- **预估工作量**：S

#### O-08 正文读取的上下文控制：`--format text` 与 `--max-chars`

- **类型 / 范围**：新能力｜超范围增强（PRD A-03/Q2 只按 HTML 原样存取；只读展示选项不改存储，**需用户决定 3**）
- **问题与对 agent 的影响**：`page get` 原样返回整页 HTML（真实样例 44,761 字符，含标签），无截断、无纯文本/摘要、无长度提示（T1 D.4/D.13；`pages.js:37-50`）。agent 读 1–3 页就可能耗尽上下文；HTML 噪声降低推理质量。D6=1 的核心原因。
- **建议方案（可观察行为）**：
  - `page get` 增加可选 `--format html|text`，默认 `html`（现有行为完全不变）；`text` 返回去除 HTML 标签、折叠连续空白后的纯文本（保留可读段落分隔），仍是原字段 `data.page.content`，并在输出中可识别格式（如 `data.page.contentFormat:"text"`）。
  - 增加可选 `--max-chars <正整数>`：对返回的 `data.page.content` 截断到不超过 N 个字符（按字符计），并总是附带 `data.page.truncated`（boolean）与 `data.page.contentLength`（原始字符数）；未截断时 `truncated:false`、`contentLength` 仍给出；`--max-chars` 非正整数或 `--format` 非法值时本地失败 exit 1 `USAGE`、不发请求。
  - 不改变写入接受 HTML 的现状（写入侧 Markdown 见 P2 O-14）。
- **验收标准**：
  - **AC-17**：对真实只读页面（或含 HTML 的 stub）执行 `kb page get <key> --json`：输出与改动前一致，`content` 为完整 HTML；执行 `kb page get <key> --format text --json`：exit 0，`data.page.content` 不含常见 HTML 标签（如 `/<(p|div|h[1-6]|ul|li|a|span|strong|code|pre)[\s>]/i` 不命中），原文可见文本（抽检标题与正文首句）保留，输出字节数小于默认 HTML 输出；`--format markdown` 或 `--format xml` 退出 1 `USAGE` 且无请求。
  - **AC-18**：执行 `kb page get <key> --max-chars 200 --json`：exit 0，`data.page.truncated === true`，`data.page.content.length <= 200`，`data.page.contentLength` 等于完整正文长度且 > 200；`--max-chars 0`、`--max-chars -1`、`--max-chars abc` 均退出 1 `USAGE`、stdout 空、请求数为 0；不传 `--max-chars` 时 `truncated === false` 且 `contentLength` 等于正文长度。
- **对应维度 / 证据**：D6、D2；T1 D.4、D.5、D.13；`cli/src/commands/pages.js:37-50`；真实 `page get` 44,761 字符；T2 D6、反模式 A6/A7。
- **预估工作量**：M

#### O-09 自描述与诊断基础：`--version`、`kb schema`、`kb doctor`

- **类型 / 范围**：新能力｜超范围增强（PRD 未要求；建议 v1.1 做，成本低、对 agent 自描述收益大）
- **问题与对 agent 的影响**：`kb --version`、`kb version`、`kb schema`、`kb doctor` 均报未知选项/命令（T1 C-17、D.7 实测）；`package.json` 版本未在任何输出展示。agent 无法确认版本与服务端是否匹配，也无法用一条命令诊断“配置在哪/权限对不对/当前使用哪个凭据来源/能否连通与认证”，排障只能组合 `whoami`/`page list` 猜测。
- **建议方案（可观察行为）**：
  - `kb --version` 与 `kb version`：输出单行 `kb <version>`（取自 `cli/package.json`），exit 0，**不读配置、不联网**（帮助类行为）。
  - `kb schema --json`：exit 0，输出机器可读 JSON，包含 `version`、`commands`（每个命令/子命令的路径、位置参数、选项、是否写入）、`globalOptions`、`exitCodes`（0–7 映射）、`errorCodes` 全集；与当前实现保持一致。
  - `kb doctor [--json]`：执行只读检查并输出检查项 `{name, status:"ok"|"warn"|"fail", detail}`，至少覆盖：`version`、`config`（是否存在/是否有效）、`permissions`（目录 0700/文件 0600，不达标时说明可自动收紧）、`credentials`（凭据来源：flag/env/config/none，**只输出来源不输出 token 值**）、`server`（最终解析地址）、`auth`（调用 `/api/auth/me`，使用当前凭据）；全部无 `fail` 时 exit 0，存在 `fail` 时 exit 1（始终输出检查结果，不泄露 token/密码/Cookie）；`--json` 时 stdout 单行 JSON。
  - 根帮助补齐命令摘要的必填参数提示（如 `page list --space <spaceKey>`、`page create --space <spaceKey> --title <title>`），并为无示例的叶帮助补充示例。
- **验收标准**：
  - **AC-19**：执行 `kb --version` 与 `kb version`：均 exit 0，stdout 含 `cli/package.json` 的 `version` 值（当前 `1.0.0`），单行输出；在 `HOME` 指向损坏配置且 `--server http://127.0.0.1:9` 时仍 exit 0 且无网络请求（stub 请求数 0）。
  - **AC-20**：`kb schema --json` exit 0，stdout 可 `JSON.parse`，含 `version`、`commands`（覆盖当前全部命令与子命令）、`globalOptions`、`exitCodes`（含 0–7 键）与 `errorCodes`；`kb doctor --json` 在有效配置指向可达 stub/真实后端时 exit 0，`data.checks` 每项含 `name/status/detail`，输出不含 token 明文；在无凭据临时 HOME 下 exit 1 且 `credentials` 项 `status === "fail"`；根帮助中 `page list`/`page create` 行包含必填选项提示。
- **对应维度 / 证据**：D1、D9；T1 C-17、D.1、D.7；`cli/src/help.js:8-20`；`cli/test/cli.test.js:436-462`。
- **预估工作量**：S

#### O-10 参数解析边界：`-` 开头取值、stdin 正文、命令选项位置与可读报错

- **类型 / 范围**：修已有 bug（参数行为）+ 小幅新能力（stdin）｜v1 内修补
- **问题与对 agent 的影响**：
  - 选项值以 `-` 开头（如 Markdown 列表正文 `--body "- 第一项"`）被报“缺少值”，README 未告知 `--opt=value` 绕过（T1 C-07，`args.js:173-183`）。agent 生成列表/引用正文时高频踩坑。
  - 命令级选项放在子命令前（`kb page --space 4 list`）报“未知命令 page 4”，信息误导（T1 C-08，`args.js:69-126`）。
  - `--content -` 不支持从 stdin 读正文，agent 无法用管道传入长内容（T1 C-07、D.8、D.13）。
- **建议方案（可观察行为）**：
  - 需要取值的选项，若下一个参数不是“已识别的选项名”，即使以 `-` 开头也作为该选项的值（如 `--body "- 第一项"` 合法）；若下一个参数是已识别的选项名（如 `--body --json`）仍按缺值报错 `USAGE`；`--opt=value` 继续支持。
  - `--content -`（以及 `--content-file -`）从 stdin 读取全部 UTF-8 内容作为正文；与 `--content`/`--content-file` 的互斥规则不变（同时给出两个正文来源仍 exit 1）。
  - `--body -` 不要求支持 stdin（保持短文本语义，README 说明），避免与“正文为单个减号”歧义。
  - 命令级选项前置时：若可低成本支持则支持；否则明确报错 exit 1 `USAGE`，message 包含正确写法示例（如“命令选项需放在子命令之后：`kb page list --space 4`”），不发请求；不得再出现“未知命令 page 4”这类误导文案。
  - README/帮助补充上述规则与示例。
- **验收标准**：
  - **AC-21**：stub 有效凭据下执行 `kb comment add <pageKey> --body "- 第一项" --json`：exit 0，stub 收到的请求体 `body` 精确为 `- 第一项`；执行 `kb comment add <pageKey> --body --json`：exit 1 `USAGE`，message 含缺值提示，请求数为 0。
  - **AC-22**：执行 `printf '<p>from-stdin</p>' | kb page create --space 4 --title T --content - --json`（stub）：exit 0，请求体 `content === "<p>from-stdin</p>"`；同时给 `--content -` 与 `--content-file f.html` 时 exit 1 `USAGE` 且无请求；`--content-file -` 从 stdin 读取同样生效。
  - **AC-23**：执行 `kb page --space 4 list --json`：exit 1 `USAGE`，stdout 为空，stderr message 包含正确用法示例（含 `page list --space`），stub 请求数为 0；`kb page list --space 4 --json` 仍 exit 0；`kb page --help`、`kb page list --help` 仍 exit 0。
- **对应维度 / 证据**：D1、D8、D3；T1 C-07、C-08、D.13；`cli/src/args.js:69-126,173-183`；`cli/src/commands/pages.js:7-19,81-84,119-124`。
- **预估工作量**：M

#### O-11 错误可操作性与管线健壮性（EPIPE、目标地址、`hint`/`retryable`）

- **类型 / 范围**：修已有 bug（EPIPE、错误文案）+ 小幅增强（`hint`/`retryable`）｜v1 内修补
- **问题与对 agent 的影响**：
  - 网络失败/超时 message 不含目标 server 地址；配置损坏不含文件路径；403 无下一步提示；错误无 `hint` 与可重试性标注（T1 D.9）。
  - 输出管道提前关闭（`kb page get huge | head`）出现未捕获 `EPIPE` 堆栈、进程异常退出（T1 C-09，`output.js:5-28`、`bin/kb.js:5`），违背“不输出堆栈”的目标。
  - 非 JSON 2xx 响应返回 `status:200` + `code:NETWORK`，仅看 status 的调用方会误判（T1 C-13）。
- **建议方案（可观察行为）**：
  - 错误对象在保留 `{code,message,status}` 基础上新增可选字段：`hint`（可执行下一步建议字符串）与 `retryable`（boolean）；对现有 `httpError` 映射，**写操作始终 `retryable:false`**，读操作的网络/超时/5xx 为 `true`，400/401/403/404/409 为 `false`；本地 `USAGE` 为 `retryable:false`。
  - 网络失败/超时：message 包含目标 server（不含 token）；配置 JSON 损坏：message 包含配置文件路径；403：保留服务端原因并追加权限/scope 提示到 `hint`；非 JSON 2xx：保持 PRD 的 `code:"NETWORK"` 与原始 `status`，`hint` 提示检查 `--server` 与响应是否为 API。
  - 处理 stdout/stderr 的 EPIPE/关闭错误：静默结束，不输出堆栈，CLI 自身退出码为 0。
  - README 错误对象示例更新为 `{code,message,status,hint?,retryable}`。
- **验收标准**：
  - **AC-24**：对未监听端口执行 `kb whoami --server http://127.0.0.1:9 --json`：exit 6，stderr 单行 JSON `error.code==="NETWORK"`、`error.retryable===true`、`error.message` 含 `http://127.0.0.1:9`，不含 token；stub 对写命令返回 500 时：exit 6、`error.retryable===false`、写请求数为 1（不重试）。
  - **AC-25**：临时 HOME 写入损坏的 `~/.kb/config.json`，执行 `kb whoami --json`：exit 1 `USAGE`，message 含配置文件路径（或 `~/.kb/config.json`）且 `error.hint` 非空；stub 对 `page get` 返回 403：exit 3 `FORBIDDEN`，message 保留服务端原因，`hint` 含权限/scope 关键词；stub 对只读命令返回 200 非 JSON：exit 6、`error.code==="NETWORK"`、`error.status===200`、`hint` 非空。
  - **AC-26**：在真实只读 `page get` 或输出较大 JSON 的命令上执行 `set -o pipefail; node cli/bin/kb.js page get <key> --json | head -c 10 >/dev/null`：stderr 为空且不含 `Error:`、`EPIPE` 或堆栈文本，CLI 自身退出码为 0。
- **对应维度 / 证据**：D3、D9；T1 C-09、C-13、D.9、D.12；`cli/src/output.js:5-28`、`cli/bin/kb.js:5`、`cli/src/http.js:41-61`、`cli/src/config.js:59-64`。
- **预估工作量**：S

#### O-12 凭据健壮性：目录权限收紧与损坏配置恢复

- **类型 / 范围**：修已有 bug｜v1 内修补
- **问题与对 agent 的影响**：读取配置时只收紧文件 0600，不检查/收紧 `~/.kb` 目录权限（T1 C-14，`config.js:32-50`）；配置 JSON 损坏时 `logout` 先 `readConfig` 报错，无法清除本地 token，只能手工删文件（T1 C-15，`config.js:116-131`）。非 POSIX 平台无提示属**推断**、未实测，暂不作为本条必须验收。
- **建议方案（可观察行为）**：
  - 读取配置时若 `~/.kb` 目录权限存在组/其他位（非 0700），自动收紧为 0700；无法收紧则拒绝使用（退出 1 `USAGE`、不发起网络请求）；文件仍按现有 0600 规则处理。
  - `kb logout` 在配置文件存在但内容损坏时仍能完成本地清理：删除该配置文件（或重写为不含 token 的状态），退出 0，JSON 输出 `data.revokedOnServer === false`、`data.stored === false`，不输出文件原文；之后 `whoami` 退出 2 `AUTH`。
  - README 说明 `logout` 在配置损坏时的行为与手工恢复方式。
- **验收标准**：
  - **AC-27**：临时 HOME 下创建权限 0755 的 `~/.kb` 目录与 0600 的有效配置（指向 stub）；执行 `kb whoami --json`：exit 0，随后 `stat` 显示目录权限为 700、配置文件仍为 600；若在单测中注入目录 chmod 失败：命令 exit 1 `USAGE`、不发请求、不修改配置内容。
  - **AC-28**：临时 HOME 写入损坏 JSON 到 `~/.kb/config.json`；执行 `kb logout --json`：exit 0，stdout 单行 JSON `data.revokedOnServer === false`、`data.stored === false`，输出不含损坏文件原文；之后 `~/.kb/config.json` 不含 token（不存在或无 token 字段），`kb whoami --json` exit 2 `AUTH`。
- **对应维度 / 证据**：D7；T1 C-14、C-15、F-07；`cli/src/config.js:32-50,59-64,116-131`。
- **预估工作量**：S

#### O-13 可观测性：`--debug` 与请求耗时（脱敏、不污染 stdout）

- **类型 / 范围**：新能力｜超范围增强（PRD 未要求；建议纳入 v1.1，D9=1 的主要缺口）
- **问题与对 agent 的影响**：无 `--debug`/`--verbose`、无请求耗时/HTTP 状态日志/请求上下文；失败时 agent 只能看到最终错误对象，无法判断卡在哪一步、是否值得重试（T1 D.7、D.9、C-17）。
- **建议方案（可观察行为）**：
  - 增加全局 `--debug` 与 `KB_DEBUG=1`：调试日志固定写到 **stderr**，每条以 `[debug] ` 开头，至少包含方法、路径、目标 server、HTTP 状态（或网络错误类别）、耗时（`Xms`）与阶段（请求开始/响应）；**绝不输出** `Authorization`、token、密码、Cookie 或完整请求体。
  - `--json` 下 stdout 契约不变（成功仍为单个可解析 JSON；失败仍为 stdout 空）；使用 `--debug` 时失败路径的 stderr 最后一行仍是单行错误 JSON，调试行在其之前；README 说明“未加 `--debug` 时 stderr 仅含错误 JSON”。
  - 无 `--debug` 且成功时 stderr 继续为空（现有契约）。
- **验收标准**：
  - **AC-29**：stub 有效凭据下执行 `kb search x --json --debug`：exit 0，stdout 为单个可 `JSON.parse` 的 JSON 对象，stderr 至少一行以 `[debug] ` 开头且包含 `GET`、`/api/` 路径、HTTP 状态与 `ms`；stdout 与 stderr 全文 `grep -F "<token>"` 命中 0；不带 `--debug` 执行同一命令 stderr 为空。
  - **AC-30**：执行 `kb whoami --server http://127.0.0.1:9 --json --debug`：exit 6，stdout 为空，stderr 最后一个非空行可解析为单行错误 JSON（含 `code:"NETWORK"` 与 `status`），其前至少有 1 行 `[debug] ` 记录（含目标地址与耗时/失败信息），stderr 全文不含 token。
- **对应维度 / 证据**：D9、D2；T1 D.7、D.9、C-17；`cli/src/http.js:25-61`、`cli/src/output.js:5-28`；T2 D9。
- **预估工作量**：M

---

### 3.4 P2（可考虑/后续）

#### O-14 Markdown 读写支持

- **类型 / 范围**：新能力｜超范围增强（改变 PRD Q2/A-03 口径，需用户明确变更；依赖 Markdown↔HTML 转换器或自研转换，可能突破 C-01 零依赖；D6/D8 的长期解法之一）
- **问题与对 agent 的影响**：当前正文只接受/返回 HTML，agent 生成与理解 Markdown 更自然；但服务端存储为清洗后 HTML，转换存在有损与往返不一致风险。**建议先只做 O-08 的只读纯文本/截断**，观察不足后再考虑本条。
- **建议方案（可观察行为）**：若用户批准：`page get --format markdown` 返回转换后的 Markdown；写侧提供 `--content-format markdown` 将 Markdown 转为 HTML 提交；不支持的 HTML 结构按纯文本保留并在文档列明有损规则；默认行为保持 HTML 不变。
- **验收标准**：
  - **AC-31**：若实现：对含 `h1/h2/p/ul/ol/a/code/pre/strong/em` 的样例 HTML 执行 `kb page get <key> --format markdown --json`，`content` 不含 HTML 标签且保留标题文本、列表项文本、链接 URL；以 `--content-format markdown` 写回后 `page get` 的 HTML 含对应结构；单测覆盖往返样例与至少 2 类有损结构（文档中列明处理规则）。
- **对应维度 / 证据**：D6、D8；T1 D.4；PRD A-03、Q2（`docs/PRD/kb-cli.md:408`）；T2 D6、§3.3。
- **预估工作量**：L

#### O-15 分页、批量与流式输出

- **类型 / 范围**：新能力｜超范围增强（PRD 2.2 未含分页拼接；search 超过 50 条需要服务端配合，受 C-05 限制；D8=1、C-16）
- **问题与对 agent 的影响**：`search` 服务端固定 `LIMIT 50`，CLI 仅本地截断、无 offset，命中超过 50 条无法取后续；`page list` 全量返回（当前 29 项）无分页/总数；没有批量写命令，多页更新需要多次往返且无法汇总结果（T1 C-16、D.5、D.6）。
- **建议方案（可观察行为）**：
  - 只读分页：`page list` 支持 `--limit <n>` 与 `--offset <n>` 本地切片，输出附带 `total`、`hasMore`；`search` 当服务端返回结果达到 50 条上限时输出 `data.truncated:true` 与提示（如“结果可能未穷尽，请缩小关键词”），服务端不支持 offset 前不声称可续读。
  - 批量写：`page update --batch-file <path>`（格式为 JSON 数组，每项含 `pageKey` 与更新字段及可选 `revision`）逐项执行，输出 `data.results:[{pageKey, ok, code, status, revision?}]`；单项失败不中止其他项，任一项失败时进程退出码取首个失败项的映射码，全部成功 exit 0；批量写同样受 O-03 的 `--dry-run`/`--yes` 约束；不自动重试。
  - 可选（按需）：只读列表支持 `--output-format ndjson` 逐行输出。
- **验收标准**：
  - **AC-32**：stub 或真实只读下执行 `kb page list --space 4 --limit 10 --offset 10 --json`：exit 0，`data.pages.length <= 10`，`data.total` 等于完整页面总数，`data.hasMore` 与偏移一致；`--offset` 超过总数时返回空数组且 `total` 不变；stub 返回 50 条搜索结果时 `kb search x --json` 的 `data.truncated === true` 并含提示，返回少于 50 条时 `truncated === false`。
  - **AC-33**：若实现批量：用含 2 项成功 + 1 项 409 冲突的 batch 文件执行 `kb page update --batch-file batch.json --yes --json`：exit 5（首个失败项映射码），`data.results` 三项分别含 `ok:true`、`ok:true`、`ok:false, code:"CONFLICT"`，失败的项未被重试（PUT 计数符合预期）；不带 `--yes` 时 exit 1 `USAGE` 且无写请求；`--dry-run` 时无写请求且返回逐项预览。
- **对应维度 / 证据**：D8、D6；T1 C-16、D.5、D.6；`cli/src/commands/search.js:24-25`、`cli/src/commands/pages.js:59-73`；后端 `HomeController` `LIMIT 50`（T1 C-16 引用）。
- **预估工作量**：L

#### O-16 服务端幂等键与防重复创建

- **类型 / 范围**：新能力｜超范围增强（需要服务端支持，违反 PRD C-05“不修改服务端”约束，需用户单独立项）
- **问题与对 agent 的影响**：`page create` 与 `comment add` 每次执行都新建资源，无幂等键；超时后 agent 无法安全重试，可能产生重复页面/评论（T1 D.6；`pages.js:100-106`、`comments.js:49-55`）。CLI 侧无法可靠修复（按标题去重有歧义）。
- **建议方案（可观察行为）**：若用户批准服务端配合：服务端支持 `Idempotency-Key` 请求头（同键同请求在有效期内返回首次结果）；CLI 增加 `--idempotency-key <key>` 透传该头；CLI 自身仍不自动重试，由 agent 显式用同一 key 重试；无 key 时行为不变。
- **验收标准**：
  - **AC-34**：若服务端与 CLI 实现：同一 `--idempotency-key K` 连续执行两次 `kb page create ... --yes --json`（stub 模拟或真实后端），第二次返回与第一次相同的 `id`/`publicId`，服务端实际只创建 1 个页面；同一 key 用于 `comment add` 同理只产生 1 条评论；不同 key 或省略 key 时仍各创建一条；CLI 在超时/断网时不自动重放写请求（请求计数为 1）。
- **对应维度 / 证据**：D5；T1 D.6、`pages.js:100-106`、`comments.js:49-55`、PRD C-05；T2 D5 3 分（幂等语义）。
- **预估工作量**：L

#### O-17 多环境 profile 与最小权限（read scope）登录

- **类型 / 范围**：新能力｜超范围增强（PRD 2.2 将多用户/多配置切换、令牌管理列为非目标；read scope 创建需服务端 PAT 接口支持）
- **问题与对 agent 的影响**：一次只使用一份配置，切换环境靠 `--server`/`KB_SERVER`；`login` 固定创建 write scope PAT，只读任务若不想在环境里放 write token，需要人工到网页创建 read token 再经 `KB_TOKEN` 传入；无法在多个服务端/账号间安全切换（D7 未达 3）。
- **建议方案（可观察行为）**：
  - `--profile <name>` / `KB_PROFILE`：配置文件中按 profile 名分别保存 `server` 与 `token`，各 profile 互不改写；未指定时使用默认 profile；未知 profile 本地失败 exit 1 `USAGE`、不发请求；配置文件仍 0600。
  - 若服务端支持 scope 创建：`kb login --scope read|write`（默认 `write`）创建对应 scope PAT，帮助与 README 说明；只读 scope token 做 `whoami`/`page get` 成功，做 `comment add`/`page update` 返回 exit 3 `FORBIDDEN` 且不改用其他 token。
- **验收标准**：
  - **AC-35**：若实现：临时 HOME 下分别为 `default` 与 `work` 写入不同 server/token，执行 `kb whoami --profile work --json` 使用 `work` 的配置且 `default` 配置字节不变；`kb whoami --profile nope --json` exit 1 `USAGE` 且无请求；配置文件权限保持 600。若实现 `login --scope read`（需真实后端支持）：该 token 执行 `kb whoami`/`page get` exit 0，执行 `kb comment add ... --yes` exit 3 `FORBIDDEN` 且 `error.message` 保留服务端原因。
- **对应维度 / 证据**：D7；T1 D.11、A.5（`login.ts:106` 对比）、PRD 2.2；`cli/src/config.js`、`cli/src/runtime.js`、`cli/src/commands/auth.js`。
- **预估工作量**：M

#### O-18 MCP 薄封装

- **类型 / 范围**：新能力｜超范围增强（需用户决定 4；不是当前瓶颈）
- **问题与对 agent 的影响**：宿主没有 shell 或只允许工具调用时无法使用 CLI；但当前主要用户是终端内编码 agent，T2 专题指出“有 CLI 时通常最容易接入，无 CLI 才用 MCP”，且已连接 MCP 的工具定义会常驻上下文。现在做 MCP 会把 D1–D10 的问题复制两份、增加维护面。
- **建议方案（可观察行为）**：**建议暂缓**。若未来立项：只做任务级薄封装（如 `search_pages`、`get_page`、`update_page`、`add_comment`，工具数 ≤ 6），复用同一 CLI/核心逻辑，不重复实现 API 拼接；每个工具声明只读/破坏性注解；不暴露底层逐端点 CRUD 全集。
- **验收标准**：
  - **AC-36**：若立项：MCP 工具列表 ≤ 6 且全部为任务级（不出现 `page_create/page_update/page_delete/...` 逐端点镜像）；每个工具调用的底层请求与 `kb` CLI 等价逻辑一致（共享代码或有对照测试）；工具注解标明只读/破坏性；集成测试覆盖成功、权限拒绝（403）与参数校验失败三类结果；不在本次迭代验收。
- **对应维度 / 证据**：D10、D8；T2 专题“MCP 与 CLI 的关系”、§3.5 Railway 分工、反模式 A13/A14；Claude Code 文档（T2 引用）。
- **预估工作量**：L

### 3.5 覆盖对照（确保 T1/T2 缺口均有落点）

| 来源 | 覆盖项 |
| --- | --- |
| T1 C-01、C-02 | O-02 |
| T1 C-03 | O-01 |
| T1 C-04 | O-06 |
| T1 C-05、C-06 | O-04、O-05 |
| T1 C-07、C-08 | O-10 |
| T1 C-09、C-13 | O-11 |
| T1 C-10、C-11、C-12 | O-05、O-04 |
| T1 C-14、C-15 | O-12 |
| T1 C-16 | O-15、O-08（部分缓解） |
| T1 C-17 | O-09、O-13 |
| T2 D1/D10 缺口（无 LLM 入口、无 schema/version/doctor） | O-05、O-09 |
| T2 D2 缺口（字段契约、裁剪、截断标记、详略） | O-07、O-08、O-15（流式） |
| T2 D3 缺口（hint、下一步命令、可重试性） | O-11 |
| T2 D4 缺口（显式非交互确认/危险操作默认安全） | O-03 |
| T2 D5 缺口（dry-run、确认、幂等） | O-03、O-16 |
| T2 D6 缺口（纯文本/Markdown、截断、总数提示、字段/分页） | O-08、O-07、O-14、O-15 |
| T2 D7 缺口（profile、最小权限 scope） | O-17（当前 D7=2 已满足主体） |
| T2 D8 缺口（stdin `-`、批量、分页、任务级组合） | O-10、O-15（任务级组合暂不做，见第四节） |
| T2 D9 缺口（debug 日志、耗时/请求上下文、脱敏） | O-13 |
| T2 D10 缺口（随版本 skill、工作流与评测样例、CLI/MCP 分工） | O-05、O-18（暂缓） |

---

## 四、取舍与不建议做

1. **现在不做 MCP（优先级最低，暂缓）**。理由：T2 专题与 Claude Code 官方立场是“有 CLI 时 CLI 最易接入，没 CLI 才用 MCP”；MCP 工具定义常驻上下文，且当前 CLI 自身在 D1/D5/D6/D10 上还有缺口，做 MCP 会复制一套行为、增加漂移面。先做完 P0 + kernel skill/AGENTS 文档，确有“无 shell 宿主”需求再按 O-18 做任务级薄封装。
2. **不扩大 PRD 2.2 非目标清单**。成员管理、版本历史、回收站、画板、附件/图片、页面删除/恢复/移动/排序/收藏点赞、评论编辑/点赞/@、令牌管理、离线缓存/双向同步、npm 发布、图形界面/浏览器登录在 v1 保持不做；需要时按新需求单独立项，不用“顺手支持”方式塞进 `kb`。
3. **不把 `zhixu-sync` 合并进 `kb`，也不建议 agent 用 `sync`**。它是面向开发者的本地 Markdown 同步器（Node 20+、`tsx` 开发态、第三方依赖、无测试、一年期 PAT、常驻 watch），与 agent 所需的短命令、可控写、无副作用定位不同，且属于 PRD 非目标；保持两套工具边界。
4. **不加入自动重试（写和读都不加）**。PRD A-08 已明确不自动重试写操作以避免重复创建，现有实现正确；agent 重试应由上层根据 `retryable`/`--revision`/幂等键（若未来有）显式决定。不要为了“看起来健壮”在 `http.js` 里加重试循环。
5. **不为了 D2/D8 满分做 `--jq` 内置表达式、NDJSON 全量流式、分页游标**。在 shell 环境里 `--json | jq` 已可组合，重复实现 jq 只会增加体积和缺陷面；先补齐截断提示/本地分页（O-15）即可。搜索超过 50 条是服务端上限，未经用户批准不改服务端（PRD C-05）。
6. **不绕过服务端做客户端权限判断或 HTML 清洗**。保持“服务端权威”（A-01）；CLI 只做参数校验与服务端响应的防御性校验（如 O-01），不复制空间角色/评论作者权限逻辑。
7. **不建议在 P0/P1 完成前投入大而全的“任务级组合命令”或“自动摘要”**。T2 D8/D6 的 3 分特征（高层任务命令、智能摘要）需要真实 agent 任务评测支撑；当前应先用简单命令 + skill 文档跑通真实任务，再决定是否需要组合命令，避免 A13 反模式（凭想象包装）。
8. **不建议把 `e2e-report.md` 的旧文字声明当作已完成证据**（如 revision 初始值表述），也不建议把主仓库本地未跟踪 artifacts 直接复制进交付说明充数；应按 O-04 重新跑通并入库脱敏日志。
9. **不追求“全维度 3 分”**。D4 当前只差 T2 2 分要求的显式非交互确认开关（已由 O-03 覆盖），3 分的 agent 环境自动检测可暂缓；D7 的多账号/最小权限登录可以等 O-17 决策；把预算放在 P0/P1 的确定性收益上。

---

## 五、需用户决定的事项

> 以下仅列会改变 v1/v1.1 范围、验收口径或预算的事项；其余产品判断已在第三节拍板。

### 决定 1：写操作安全增强是否进 v1.1（O-03）

- **问题**：是否为写命令（create/update/comment add/delete）引入 `--dry-run` 预览，并在非交互环境强制 `--yes`/`KB_YES=1`（无则快速失败）？采纳会修改既有写命令的调用方式与 PRD 写类 AC。
- **选项**：
  - **A（建议）**：本迭代（v1.1）做 `--dry-run` + 非交互必须 `--yes`/`KB_YES`，TTY 下确认默认 No；同步更新 PRD AC-19～AC-25、AC-27～AC-30、AC-33、AC-34 与 README/帮助：所有写命令示例补 `--yes`；AC-30 的只读 token 写尝试若不带 `--yes` 会先以 exit 1 `USAGE` 失败、到不了服务端 403，需带 `--yes` 才能验证 `FORBIDDEN`；AC-33 的写步骤与 409 场景同样需带 `--yes`；AC-12 的“创建页面后搜索”前置建页步骤也需带 `--yes`（搜索命令本身不受影响）。成本 M，能满足 T2“D4/D5 ≥ 2”的写入门槛。
  - **B**：只做 `--dry-run`，不强制 `--yes`（保持现有调用兼容）；成本 S，但 rubric D5 仍偏低，无人值守写入仍要靠调用方自觉。
  - **C**：本迭代不做，保持现状并在文档强调“写操作需人监督”。成本 0，但 D5 维持 1，不建议开放 agent 自动写。
- **建议与影响**：建议 A。选 B/C 会影响“是否适合 agent 自主写入”的对外结论与后续 agent 试点范围。

### 决定 2：是否新增只读 `kb spaces`（O-06）

- **问题**：PRD 2.2 将“空间管理”列为非目标；只读列出可访问空间是否算扩大范围？
- **选项**：
  - **A（建议）**：新增只读 `kb spaces`（不改任何空间），补上 agent 从零发现空间的闭环；成本 S，只涉及 CLI 与文档。
  - **B**：不新增，agent 依赖 `search` 的 `spaceId`/用户告知/`page get` 的 `spacePublicId`，空空间仍无法发现；成本 0。
  - **C**：连空间成员/角色管理一起做（明显超范围，不建议）。
- **建议与影响**：建议 A。选 B 则 D1“自主发现”缺口保留，PRD 不用改；选 C 会显著扩大 v1.1 范围与权限面。

### 决定 3：正文读取是否增加 `--format text` 与 `--max-chars`（O-08）

- **问题**：PRD Q2/A-03 约定正文按 HTML 原样存取；是否允许在**只读展示层**增加纯文本转换与截断（不改存储格式与写入口径）？
- **选项**：
  - **A（建议）**：只读增加 `--format text` 与 `--max-chars`（附 `truncated`/`contentLength`），默认仍返回完整 HTML；成本 M，显著改善 agent 上下文效率（D6 可到 2）。
  - **B**：维持全 HTML 输出，仅靠 O-15 的分页/提示与 skill 文档约束 agent 少读；成本 0，但长页面仍可能撑爆上下文。
  - **C**：直接把 Q2 改为全文 Markdown 读写（O-14，成本 L、需转换器与往返测试，不建议现在做）。
- **建议与影响**：建议 A。选 B 保留 D6=1；选 C 会改变 PRD 核心口径并增加依赖/转换风险。

### 决定 4：Agent 接入形态与 MCP 预算（O-05 / O-18）

- **问题**：下一阶段是把预算放在“CLI + kb skill/AGENTS 文档”，还是同时启动 MCP 封装？
- **选项**：
  - **A（建议）**：先完成 P0/P1 与 kb skill/AGENTS 指引（O-05，成本 S），MCP 暂不立项；等出现“无 shell 宿主”需求再评估。
  - **B**：本迭代同时做任务级 MCP 薄封装（O-18，成本 L，且需要在 P0 之后做，否则复制缺陷）。
  - **C**：长期不做 MCP，仅维护 CLI + skill。
- **建议与影响**：建议 A。选 B 会把交付周期拉长且触碰非 v1 范围；选 C 也可接受，但应保留未来按需评估的口子。

### 决定 5：真实后端 E2E 的授权、测试环境与 artifacts 入库（O-04）

- **问题**：本轮审查因边界未做真实写操作；为补齐 PRD §12 证据，是否授权在真实后端执行写类 E2E，并使用哪个环境/账号/空间、是否把脱敏脚本与日志提交进仓库？
- **选项**：
  - **A（建议）**：授权在**独立测试空间/测试账号**（或演示空间 4 内专用测试页面，结束后清理）运行 E2E，脚本与脱敏日志/报告纳入 Git（解除 `.gitignore` 对 `cli/artifacts/` 的忽略或改用其他目录）；不改 `~/.kb/config.json`，使用临时 HOME 与测试 token；成本 M。
  - **B**：允许在真实后端跑 E2E，但只保留本地日志、不入库；证据仍不可审计、无法 CI 回归（不满足 O-04 的 AC-09/10）。
  - **C**：不做真实写验证，维持 stub 证据；交付说明需明确写“真实写路径未经独立验证”，SC-2/SC-3/SC-4 不能宣称为已验证。
- **建议与影响**：建议 A。选 B/C 会直接影响能否宣称 SC-2（写入可观察率 100%）、SC-3（凭据零泄露）和写类 AC 的达成，以及是否可开放 agent 写入。

---

## 六、证据与局限

### 结论依据

- **T1 事实底稿**：`docs/reviews/kb-cli-audit.md`（A 现状、B PRD 逐条覆盖、C 缺陷 C-01～C-17、D AI-agent 技术事实 D.1～D.13、E 证据局限）。本文引用的行号、实测结果、覆盖率均来自该底稿；本文未重跑审计、未修改 `cli/`、未调用真实后端写接口、未改 `~/.kb/config.json`。
- **T2 外部基准**：`docs/reviews/kb-cli-agent-benchmark.md`（D1–D10 rubric、反模式、MCP 专题）；其外部来源均为 2026-12-18 抓取的官方文档，产品版本变化后参数可能过时；Stripe“Agent setup”页面 404 未纳入，仅用 5 个已核实 CLI 案例。
- **本次只读抽查**：阅读 `cli/README.md`、`cli/src/help.js`、`docs/PRD/kb-cli.md`、`.claude/skills/kb-maintenance/SKILL.md`；`grep` 根 README（无 CLI 入口）；确认 `cli/artifacts` 不存在；`git status --short` 确认工作区改动仅有 T1/T2 底稿与本文。

### 尚未验证 / 证据局限（继承 T1 E 部分，并补充本次评估的边界）

1. **真实后端写入未验证**：成功的 `login`（创建 PAT）、`page create`、`page update`、`comment add`、`comment delete` 均未在真实后端执行；AC-05、AC-12（新建后搜索）、AC-19～AC-25、AC-27～AC-30、AC-33 的真实路径只有 stub 证据与主仓库未跟踪报告的文字声明。O-03 对重试重复创建的影响部分来自源码推断。
2. **只读 token 未真实复现**：AC-30 的 403 只有 stub 测试；AC-07 未按 PRD 在网页新建第二 write token，只验证了现有 token 与无效 token 的优先级。
3. **AC-16 未在网页核对**：`page get` 不污染“最近访问”仅有源码 `sync=true` 与测试断言 URL 的证据，未刷新网页比较最近访问时间。
4. **30 秒超时未实际等待**：仅源码有 `AbortController` + 30s；本次只验证了断网与非 JSON 响应。
5. **权限异常分支未复现**：“无法 chmod 收紧则拒绝”只有源码；目录权限 0755 收紧（C-14）未实测；非 POSIX 平台无提示属 T1 明确标注的**推断**。
6. **`npm link` 未在 worktree 执行**：本机 PATH 上的 `kb` 指向主仓库链接（代码当前一致），worktree 安装路径未实测。
7. **artifacts 无法独立核验**：主仓库 `cli/artifacts/` 未跟踪且被 `.gitignore` 忽略，日期 2026-12-14，无法确认与当前 HEAD 一致。
8. **账号差异**：真实只读探测使用本机配置账号 `zhangwenzheng`（系统管理员），不是 PRD 演示账号 `admin`；`admin` 与普通成员的权限差异未复现。
9. **AC-31/AC-33 全矩阵未完整执行**：未用同一 token 跑遍 login/whoami/get/404/409/断网并做完整 `grep -F` 扫描；仅对实际运行输出与测试断言确认无 token。
10. **`zhixu-sync` 未运行**：worktree 无 `sync/node_modules`，其结论仅为只读源码/文档/`sync/README.md` 证据。
11. **性能未测量**：无命令端到端耗时、无大页面/50 条搜索/大量评论的耗时与 token 实测；本文对上下文成本的判断基于 44,761 字符样例与输出结构。
12. **知识库内容未核查**：本次未调用后端读取空间 4 的“更新计划/更新日志”正文，因此“知识库页面未接入 kb”只以本地 SKILL 流程（curl）与根 README 为据，不推断页面正文内容。
13. **评分为产品判断**：13/30 是按 T2 rubric 对 T1 证据的映射；D4 按 rubric 2 分条件严格取 1，D5、D9 等边界已在第二节写明理由与可能低一档的口径，不改变结论；P2 各项的 AC 以“若批准/若实现”为前提，未批准的事项不进入当前验收。

### 工作区改动自查

本文仅新建 `docs/reviews/kb-cli-assessment.md`；写作期间未修改 T1/T2 底稿、`cli/`、`docs/PRD/`、`.claude/`、根 `README.md` 或 `~/.kb/`。交付回报中附 `git status --short` 实测结果。
