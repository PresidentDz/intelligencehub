# 画板迭代 2 · 现状材料（2026-12-08 归拢）

本目录是给交付报告用的现状素材归拢，**不含结论性验收判定**。所有内容来自已有文档 / 看板结果，原文件未被修改（见文末「不变性核对」）。

## 现状

- **迭代 1 已交付**：后端、前端两份独立验收均为 approved。
- **迭代 2 交互核心（A 部分）为 WIP**：代码已写到工作区，但多项验收标准（AC）未通过或未验证。两轮执行任务（`iter2-core`、`iter2-core-fix`）均以「失败」结束，结论以第二轮（`iter2-core-fix`）为准。
- **迭代 2 B 部分未开始**：导出 PNG/PDF、导出为正文图片、页面导出兜底、样式、复制粘贴、锁定、容量提示、评论均未实现（本任务原 B 执行子任务已被负责人取消）。
- 独立验收（`iter2-verify`、`iter2-verify-b`）均已被负责人取消，**没有任何一次迭代 2 的独立验收结论**；下文出现的「通过」均指执行者自测，不能当作独立验收的通过。（例外：`iteration1-review.md` 中迭代 1 的「通过 / approved」来自迭代 1 的独立验收，是真实结论。）

## 文件清单与来源

按 A / B / K 三类标注（A = 前文与任务中的「A 部分」交互核心；B = 迭代 2 导出等 B 部分；K = 知识库/PRD 盘点）。每份文件头部均有「来源」一节，给出原始路径、原始版本（git 对象或提交）、抽取范围与生成命令。

| 文件 | 类别 | 内容 | 来源 | 生成方式 |
| --- | --- | --- | --- | --- |
| `README.md` | K | 本索引与现状 | 依据 `docs/PRD/board.md` §7/§10 与看板任务状态 | 手写 |
| `iteration1-review.md` | K | 迭代 1 结论部分（后端 + 前端） | `docs/reviews/board-backend-review.md` §1、`docs/reviews/board-frontend-review.md` §1 与文首判定行；版本为 git `HEAD`（`develop @ bfb94b1`） | `git show HEAD:docs/reviews/board-backend-review.md \| sed -n '1,4p;11,23p'` 与 `git show HEAD:docs/reviews/board-frontend-review.md \| sed -n '1,2p;5,9p;13,23p'`（手工整理为单文件，原文逐字保留） |
| `iteration2-status.md` | K | 迭代 2 实现状态盘点（§10） | `docs/PRD/board.md` 当前工作区版本，第 672–705 行（未提交的第 10 节，git 中无此节；第 706 行起的附录条目不属于第 10 节，未收录） | `sed -n '672,705p' docs/PRD/board.md` |
| `iteration2-testplan.md` | K | 迭代 2 独立验收测试方案概要 | `docs/reviews/board-iter2-testplan.md` 当前工作区版本（git 未跟踪，作者 雷军 / iter2-testplan，该子任务看板状态：已完成） | 从原文 §0、§2.1、§4 标题、§5.2、§7、§8、§9、§10 摘要，**不是全文拷贝**；执行结果为空（验证子任务已取消） |
| `iteration2-progress.md` | A / B | 本轮 A 部分实际进展与未完成清单；B 部分现状 | 看板任务 `iter2-core` 与其产物 `artifacts/iter2-core/iter2-core-a1-report.md`；`iter2-core-fix` 与其产物 `iter2-core-fix-a1-report.md`、`-r1.md`（路径前缀 `/Users/zhangwenzheng/.janus/data/runs/rmxd1i2h1/`，在工作目录之外，只读引用）；B 部分来自 `docs/PRD/board.md` §10 对应行与任务说明（B 执行子任务 `iter2-aux` 已被取消） | 手工汇总，不重新测试 |

看板读取方式：通过 Janus 协作工具的「查看共享看板」读取，不传任务名列出全部任务，传 `iter2-core`、`iter2-core-fix` 读取单个任务的完整说明、验收核对与产物路径（本机命令行没有 `janus` 可执行文件）。产物文件也可以直接打开上表给出的绝对路径。

## 各类别的阅读要点

- **K（知识库 / PRD 盘点）**：`iteration2-status.md` 是 2026-12-07 对 `feature/board-iter2 @ f587a90` 的代码盘点，**不是当前工作区代码的实测**，行号也是该分支上的行号；当前工作区已在其上继续改动，仍可用于对照「哪些功能当时处于什么状态」和「剩余工作要点」。
- **A（交互核心）**：以 `iteration2-progress.md` 中「第二轮（iter2-core-fix）」为准。两轮报告对 AC-12 的自述前后不一（第一轮先称有一次早段通过、后以「无法复现」标 unverified；第二轮正文写「通过」但终版又标 unverified），不能作为通过证据。
- **B（导出 / 样式 / 复制 / 锁定 / 容量提示 / 评论 / 页面导出兜底）**：未开始，无实现、无测试、无验收。

## 对交付报告的提示

- 凡 `iteration2-progress.md` 中标「未通过」或「未验证」的条目，交付报告不得改写为「通过」。
- 迭代 1 的「通过」结论引自独立验收，可按来源原样引用；迭代 2 目前没有任何独立验收结论。
- 测试方案中的「不可验证项」（§5.2）在执行前就明确不能判通过，最终报告应单列。

## 不变性核对

本目录只新增文件；`web/`、`src/`、`docs/PRD/board.md`、`docs/reviews/` 下已有 review 文件均未由本任务改动。核验：`git status --short -- web src docs/PRD docs/reviews` 与开始时一致，差异只有本任务开始前就已存在的改动（`docs/PRD/board.md`、`BoardService.java`、`BoardCollabService.java`、`web/package.json`、`web/src/board/*`、`web/src/stores/board.ts`、未跟踪的 `board-iter2-testplan.md`、`web/scripts/` 等）；另外用 `git archive HEAD web src docs/PRD docs/reviews` 导出到临时目录逐文件 `diff -rq`，结果与上述一致。`find … -newer 本目录 README.md` 在 `web/`、`src/`、`docs/PRD`、`docs/reviews`（不含本目录和 `node_modules`）下无结果，即本任务创建目录之后没有文件被改动。
