# 完成报告：AUTH_DISABLED 部署默认值 + TC-P1-IMPL-RBR-03

- 日期：2026-11-16（UTC+8）
- 仓库：`E:\work\deepseek harness`；分支 `feat/eaagp001-ontology-skill`；HEAD `de3fe09`
- 角色：Full-stack Developer Agent（AST 模块）
- 依据：`project-plan-2026-11-13.md` §20.3 第 1、2 条；`EAAGP-002/architecture-design-package.md:185-187`；`EAAGP-002/tc-d3-arc-02-v21-diff-2026-11-13.md:14-15,66-67`；`EAAGP-004-v2/qa/impl-rbr00-2026-11-14.md`（N1、N6）
- 边界：**未 commit / 未 push**；未改无关模块；未连开发库、未跑迁移回填。
- 备份：写前内容已从 `HEAD` 导出为 `*.bak-20261116-rbr03`，哈希与写前实测一致（见 §5）。

## 1. 卡 1：AUTH_DISABLED 部署默认值（平台小卡）

### 改动

| 文件 | 改动 |
|---|---|
| `deploy/docker-compose.yml` | `AUTH_DISABLED: "true"` → `AUTH_DISABLED: "${AUTH_DISABLED:-false}"`，并加部署默认/本地显式关闭注释 |
| `docs/部署与验证清单.md` §2.3 | 改为「部署默认开启登录校验」，给出 PowerShell/bash 显式关闭与恢复命令 |
| `docs/交付说明.md` §3.1 | 追加同一说明：默认 `false`，本地开发在启动命令前显式设 `true` |

未改任何鉴权代码。SHA256：compose `CC0ADCAF…180928` / 2287 B；部署清单 `E89F014C…137DB5` / 7808 B；交付说明 `A95EECE1…B08091` / 3531 B。

### 验证

- `docker compose config`（默认）：`AUTH_DISABLED: "false"`；`$env:AUTH_DISABLED='true'` 覆盖后：`"true"`。证据：`.tasks/approved/T4-ASSET/evidence-rbr03-20261116/compose-auth-disabled.log`。
- **NOT RUN**：未 `docker compose up` 起真实容器、未对 `http://localhost:3000/assets` 做无 token 401 实测（避免影响他人工作区/端口）。

## 2. 卡 2：TC-P1-IMPL-RBR-03（EAAGP-002 S2）

### 2.1 W01B：RBR 独立 additive SQL

- 新增 `governance/db/migration-v32-rbr-evaluation-binding.sql`（847 B，`1BCCCF9F…756BFA`）：`evaluation_runs` 增列 `evaluation_binding_digest TEXT`、`runtime_version TEXT`，加 `(artifact_id, evaluation_binding_digest)` 索引；全部 `IF NOT EXISTS`，不改既有列。
- `governance/db/migrations.mjs` 末尾登记该文件（`4110FBD4…79ED9` / 1313 B）。
- 历史行不回填、不改写；`applicability` 按 002 设计为查询时计算，不落列。

### 2.2 W03A：`governance/src/asset-production.ts`（`B11F0AC0…17A1CD` / 51489 B）

- `computeEvaluationBindingDigest`：canonical JSON 覆盖 Artifact/Dataset/Gate/Runtime/Baseline，不覆盖执行时间与结果。
- `evaluationBindingDigestForRun`：迁移前历史行无 `evaluation_binding_digest` 时按存储字段回算；缺核心字段返回 `null`（UNRESOLVED）。
- `evaluateEvaluationApplicability`：查询时返回 `CURRENT/STALE/UNRESOLVED` 与 `staleReasons`（`ARTIFACT_MISMATCH`、`CONTENT_DIGEST_MISMATCH`、`RELEASE_MISMATCH`、`BINDING_CHANGED`、`NEWER_FAILED_EVALUATION`、`BINDING_INCOMPLETE`），不改写历史 Run。
- `runArtifactEvaluation`：创建时写入 `runtime_version`、`baseline_artifact_id`、`evaluation_binding_digest`；响应追加 `applicability: CURRENT`、`staleReasons: []`。
- **pin 选择**：`loadBoundEvaluation` 仍只认 `package_release.evaluation_run_id`；签发要求 `applicability=CURRENT` 且 `status='passed'`。`assertArtifactApprovedEvaluation` 在候选（精确 artifact+digest、gate 通过）中按最新优先，只固定 `CURRENT` 的一条；最新同绑定补跑失败或绑定变化时 fail-closed `409 EVALUATION_STALE`。
- **ARC-03 过渡期缺口**：审批后同绑定补跑失败通过 `NEWER_FAILED_EVALUATION` 重新挡住签发，且不替换审批 pin（保留 R-2 A+ 语义）。
- **QA-RBR00 N1**：`GET /api/v1/releases/:releaseId/evaluation` 返回 `binding: bound|stale|unresolved|failed|unevaluated` 及 `applicability`、`staleReasons`、`evaluationBindingDigest`；artifact/release 不符归 `stale`，只有“绑定 CURRENT 但门禁未通过”才是 `failed`。

### 2.3 QA-RBR00 N6：真实 PG 负向覆盖

`governance/test/skill-manifest-pg.test.mjs`（`11FA1E56…3632A3` / 13110 B）新增 4 条：

1. 未固定 `evaluation_run_id` 的 release：`loadBoundEvaluation` 为 null，签发 `EVALUATION_NOT_BOUND`；
2. 固定到别的 release 的评估：`bound=false`、`STALE`、含 `RELEASE_MISMATCH`，签发 `EVALUATION_STALE`；
3. 固定到别的 artifact 的评估：`bound=false`、`STALE`、含 `ARTIFACT_MISMATCH`；
4. 创建路径在真实 PG 落库 `evaluation_binding_digest` 与 `runtime_version`（digest 与导出函数一致）。

### 2.4 单测

`governance/test/skill-manifest.test.mjs`（`1CE037D9…4660A` / 46002 B）新增 7 条、更新内存夹具 3 处：digest 覆盖面与 canonical、历史行回算、创建落库、ARC-03 缺口、BINDING_CHANGED、N1 标签、pin 选择。

### 2.5 文档

`docs/assets/skill-content-addressing-and-release-manifest.md` 追加 §6（`2818EE1D…F9EA7` / 9228 B），记录 digest/applicability/pin/N1/N6/ARC-03 与诚实边界；并注明 R-1 可签发状态与 §3 旧描述已被取代。原文未改。

## 3. 测试结果（项目 Node `C:\Program Files\nodejs\node.exe` v24.19.0）

| 项 | 命令（`governance` 下） | 结果 | 证据 |
|---|---|---|---|
| tsc | `node node_modules/typescript/bin/tsc --noEmit -p .` | **exit 0**，无输出 | `evidence-rbr03-20261116/governance-tsc-noemit.log` |
| 单测 | `node --import tsx --test --test-concurrency=1 test/skill-manifest.test.mjs` | **26/26 pass**（基线 19） | `skill-manifest-unit.log` |
| 真实 PG | `... test/skill-manifest-pg.test.mjs` | **6/6 pass**（基线 2） | `skill-manifest-pg.log` |
| 全量串行 | `node --import tsx --test --test-concurrency=1 test/*.test.mjs` | **470/470 pass，exit 0**，828 s | `governance-full-serial.log` |

全量运行说明：工作区同时存在他人未提交的 SEC 改动（`sec-approvals.ts`、`sec-resource-revocation.ts` 及其两个测试，mtime 10:19–10:21），因此 470 是**该工作区快照**结果，不是“HEAD+RBR-03”隔离树结果；未另建隔离树。RBR-03 的判据以 tsc、26 条单测、6 条真实 PG 用例为准。

## 4. NOT RUN

- 卡 1：真实 `docker compose up`、HTTP 401 端到端、浏览器登录页。
- 卡 2：
  - 开发库只读统计「可签发但 `evaluation_run_id` 为空的 release 数」（ARC-03 §6.6 / QA-RBR00 N4）未连库；
  - 历史 `evaluation_runs` 的 `evaluation_binding_digest` / `runtime_version` 未回填；
  - 未跑 `smoke.mjs`、`test:runtime`、`test:mtls`、node-agent、web/console 构建与浏览器；
  - 未做真实发布/审批端到端（`assertArtifactApprovedEvaluation` 变更只在单测与 PG 用例中验证）。

## 5. 备份与哈希

写前内容从 `HEAD` 导出为 `*.bak-20261116-rbr03`，哈希与写前实测一致：

| 文件 | 备份 SHA256（= 写前） |
|---|---|
| `deploy/docker-compose.yml` | `F4E733B3…AFA5B` |
| `docs/部署与验证清单.md` | `18DABEA9…8AAF3` |
| `docs/交付说明.md` | `487FFF73…19BE` |
| `docs/assets/skill-content-addressing-and-release-manifest.md` | `76C77560…770C` |
| `governance/db/migrations.mjs` | `1CF3CECD…FEEC` |
| `governance/src/asset-production.ts` | `ED5EEDD1…F694` |
| `governance/test/skill-manifest.test.mjs` | `8D9EB376…980D` |
| `governance/test/skill-manifest-pg.test.mjs` | `15669B7E…2A60` |

新文件 `migration-v32-rbr-evaluation-binding.sql` 无写前备份。所有改动文件：无 BOM、CR=0、U+FFFD=0、末字节 LF。

## 6. 已知限制 / 风险

- 迁移前历史 pin 的 `runtime_version` 为空；一旦该 artifact 出现新评估，旧 pin 会判 `BINDING_CHANGED`（STALE），需重新评估/审批。属 fail-closed，但开发库历史数据未验证。
- `applicability` 为查询时计算，未落列；如需审计快照，后续卡再定。
- 全量测试与 SEC 在制改动共用工作区，非隔离复验；未 commit。
