# EAAGP-101-REVERIFY：旧 QA FAIL 复验（E1 / F1 / B1）

## 1. 基本信息

- Task ID：**EAAGP-101-REVERIFY**
- Title：对 EAAGP-101-STUDIO-IMPL 的三处 QA FAIL（E1 / F1 / B1）做独立复验
- Status：**REVERIFY COMPLETE**（三处原缺口均 PASS；seed / 黄金路径仍有一处 Ontology 载荷失败，见复验报告。是否关单由 Human 决定）
- Priority：高
- 上游：`.tasks/approved/EAAGP-101-STUDIO-IMPL/task-order.md`、`qa-review-report.md`（2026-11-13 FAIL）、`qa-review-report-ast02-2026-11-13.md`（当日有条件 PASS）
- 原始缺陷定义：`.tasks/review/EAAGP-001/demo-script-test-report.md`（E1 / F1 / B1）
- 复验报告：[reverify-report.md](./reverify-report.md)
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/17（目标分支 `feat/eaagp001-ontology-skill`）
- 复验人：Grok（本任务 worker；只读代码 + 测试执行 + 本目录新增）
- 日期：2026-12-04
- 代码基线：`1824527d3c2dd8077c0dbaef2a2ea0df9790d598`（本地 `feat/eaagp001-ontology-skill` 与本分支复验时的 HEAD）
- 对照远端：复验时 `origin/feat/eaagp001-ontology-skill` 为 `15d34baf04651ddb08b9d69f1d971181f2fef195`，是 `1824527` 的后继。三处相关文件（`scripts/seed-demo-data.mjs`、`console/src/App.tsx`、`governance/src/knowledge-studio.ts`、`knowledgeApi.ts`、`demo-script.md`、`demo-walkthrough-test.mjs`、`ontology-studio.ts`、`PlatformPage.tsx`）相对该远端 **diff 为空**
- 修复首次入库：`b85582f` `fix(studio): TC-D3-AST-02 / EAAGP-101 E1、F1、B1 修复`（已在基线历史中，本复验不改生产代码）

## 2. 授权与边界

1. 只读生产代码，运行测试，在本目录新增复验记录。
2. 发现缺口仍在时只报告、不修复。
3. 授权把本目录提交并推送，向 `feat/eaagp001-ontology-skill` 开 PR。
4. 禁止生产操作。数据库用一次性 Docker Postgres，不用端口 5432 上的生产库。

## 3. 复验范围

| 编号 | 原始缺口 | 原验收 |
|---|---|---|
| E1 | 仓库没有 `scripts/seed-demo-data.mjs`，Demo §0.2 仍引用它 | 新增该脚本，或改写 Demo §0.2 |
| F1 | `App.tsx` `navGroups` 没有 Connector / Schema Studio，侧边栏进不去 | `assets` 组补上这两项，并能从侧边栏进入 |
| B1 | 没有 `GET /api/v1/knowledge-studio/drafts/:draftId/documents`，调用 HTTP 404 | 新增该路由，返回 `{ items, total }` |

不在本单改判范围内、但实测碰到的残留：seed 与黄金路径的 Ontology object-type 载荷缺少 `source`，现行接口返回 HTTP 400。详见报告。

## 4. 结论摘要

| 缺口 | 判定 |
|---|---|
| E1 | **PASS**（脚本已在，Demo §0.2 已对齐，对现行源码实跑能写入演示草稿和知识文档） |
| F1 | **PASS**（侧边栏点击进入两个 Studio 页面） |
| B1 | **PASS**（空列表与上传后列表均为 HTTP 200，形体 `{ items, total }`） |

关单建议：这三项旧阻塞可以关闭。不要把 Demo 黄金路径记成全绿；seed 与 walkthrough 的退出码都是 1，唯一失败是 Ontology object-type。
