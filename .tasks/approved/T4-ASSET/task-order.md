# Task Order — T4-ASSET

## 1. 基本信息

- Task ID：T4-ASSET
- Title：Skill 内容寻址/版本化、ReleaseManifest 生成、评估绑定
- Status：READY
- Priority：P2
- Requirement IDs：REQ-AST-*、REQ-EVA-*、TG-12
- Background：Skill 内容无 digest/版本化；ReleaseManifest 需生成（Human 2026-11-11 批准）。
- Objective：Skill 内容寻址 + Manifest 生成 + 评估绑定可用。
- Human Approver / Approval Date：Human / 2026-11-11
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：AST/RBR/EVA 主责（待登记）

## 2. Demo Scenario

- 步骤：发布 Skill → 内容寻址 digest → ReleaseManifest 生成 → 评估绑定。
- 参考：`architect/resource-manifest-contract.md` §3.3。

## 3. Task Checklist

- [x] Skill 内容寻址/版本化
- [x] ReleaseManifest 生成
- [x] 评估绑定
- [x] 测试

## 4. 技术边界

- 主责目录：`governance/src/{compiler,skills,skill-studio,asset-production}.ts`
- 禁止修改目录：SEC 注册表、FLT/RUN 主责目录
- 允许变化的 API / Schema：Skill 内容存储、ReleaseManifest、评估绑定
- 必须先更新的 ADR / 契约：ADR-11（已批准）
- Dependencies：无

## 5. Acceptance Criteria

| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | Skill 内容有 canonical digest | E2 | 测试 |
| AC-2 | Manifest 双绑定 digest | E2 | 测试 |
| AC-3 | 评估绑定 release | E2 | 测试 |

## 6. Deliverables 与验证命令

- **验收命令（2026-11-11 修正）**：
```powershell
npm run test:core
```
> 说明：`regression.mjs` **不支持 `--filter`**（只识别 `--core`/`--ui`）；原 `npm test -- --filter asset` 会跑全量回归。特定测试用 `npx tsx governance/test/<name>.test.mjs`（如 `compiler.test.mjs`）。
> Windows Git Bash 下裸 `npm` 可能报引号错误，请用 `npm.cmd`。

- **替代验证口径（2026-11-11 Manager 确认）**：AC 证据以 **governance 包内测试**为准（`node --import tsx --test test/<asset>.test.mjs` + `npm.cmd run test`），全量回归的 node-agent 失败记入「基线已知失败」，不阻断本任务。
- **正确执行位置（2026-11-12 QA 确认）**：以下命令须在 `governance/` 子目录执行（根目录无 tsx、无 `test:runtime`/`test:mtls` script）：
```powershell
cd governance
node --import tsx --test test/skill-manifest.test.mjs
npm.cmd run test:runtime
npm.cmd run test:mtls
```
- **基线已知失败（非本任务）**：`node-agent` `artifact-contract.test.mjs:167`（`listeners.get('agent/status')`），根因 `bundles/permission-pep/index.js:65-70` 他任务未提交改动；不在本任务主责目录，保持原样仅记录。

## 7. 风险、未覆盖项与回滚

- Known Risks：内容存储选型。
- Explicitly Out of Scope：UI/UX（本模块 Product Designer 交付）。
- Rollback：保留旧 skill 存储。

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-11 | READY | Manager | Human 批准；待登记 | 本文件 |
| 2026-11-11 | DEVELOPER_DELIVERED | AST/RBR/EVA Developer | 基线 b65b784；AC-1/2/3 完成，governance 55/55 + 新单测 12/12 + runtime/mtls 通过；node-agent 失败为基线已知（他任务 bundles 改动）；未 commit | completion-report.md |
| 2026-11-11 | ASSIGNED | Manager | Agent 已反馈：Qoder Desktop；工作目录 `E:\work\deepseek harness`；基线 `feat/eaagp001-ontology-skill` @ `b65b784`；主责四文件可读；tsx 测试可用；未 commit/push | Agent 6 项核对 |
| — | 说明 | Manager | 验收命令已修正为 `npm run test:core`（`--filter` 不支持）；Git Bash 用 `npm.cmd` | 本文件 §6 |
| 2026-11-11 | 基线已知失败 | Agent | 全量回归 node-agent 失败：`artifact-contract.test.mjs:167` `listeners.get('agent/status') is not a function`；根因 `bundles/permission-pep/index.js:65-70` 他任务未提交改动（+ `cordis.patch.yml` guardWrites=false）与测试断言未同步；**不在本任务主责目录** | Agent 回归结果 |
| 2026-11-11 | 确认 | Manager | ① **按任务书本体继续**（READY；OQ 门禁已关闭）；② `bundles/permission-pep` 保持原样、仅记录不处理；③ AC 证据改用 governance 包内测试（`node --import tsx --test` + `npm.cmd run test`），全量 node-agent 失败记入「基线已知失败」 | Agent 2 问 |
| 2026-11-12 | INTEGRATION_VERIFIED | Manager | 证据核验通过：unit-tests **12/12**、governance-full **55/55**、runtime-regression **PASS**、mtls 全 true；接口影响/回滚/NOT RUN 已记录；待 **QA 独立验收 + Human 最终验收** | `evidence/*.log` |
| 2026-11-12 | QA_PASS_WITH_ISSUES | QA Agent | P0=0 / **P1=1** / P2=3 / P3=10。**P1-1（阻断）**：ReleaseManifest 重签在真实 PostgreSQL 失败（`asset-production.ts:372-383` 先 INSERT 后 UPDATE，撞部分唯一索引 `release_manifest_active_per_release`，应先 UPDATE 后 INSERT）；P2-1 GET 注入未签名 `status`；P2-2 新增路由无角色/租户校验；单测全 mock DB 掩盖问题。**不建议立即 Human 验收**，先修 P1-1/P2-1/P2-2 再 QA 复验 | `qa-review-report.md` |
| 2026-11-12 | DEVELOPER_RERERELEASED | AST/RBR/EVA Developer | **P1-1 修复**：事务内 UPDATE-before-INSERT + 复用 ACTIVE 身份字段的可达成幂等分支；**P2-1**：信封返回 `{manifest, contentDigest, status, ...}`，签名对象零注入；**P2-2**：`requireReleaseManagementAccess` 守护 5 条 manifest/评估路由与 release 绑定评估路径（401/节点 403/跨租户 403）；**P2-3**：limits/签名缺失/不受信密钥/路由鉴权单测 + 真实 PG 回归 `skill-manifest-pg.test.mjs`；附带修 JSONB 数组参数 22P02。Build 零错误、单测 16/16、PG 2/2、governance 61/61、runtime/mtls 通过；**破坏性接口变化：消费方需改读 envelope.manifest**；未 commit | `completion-report.md §7`、`evidence/*-r2.log` |
| 2026-11-12 | FIX_VERIFIED | Manager | 复核 r2 日志：`unit-tests-r2` **16/16**、`pg-regression-r2` **2/2**（含 P1-1 真实 PG 重签 23505 测试）、`governance-full-r2` **61/61**；P1-1/P2-1/P2-2/P2-3 均有对应修复与测试。**待 Human 最终验收**（含 envelope 接口变更确认） | `evidence/*-r2.log` |
| 2026-11-12 | DEVELOPER_RERERELEASED | AST/RBR/EVA Developer | **P1-1 修复**：事务内 UPDATE-before-INSERT + 复用 ACTIVE 身份字段的可达成幂等分支；**P2-1**：信封返回 `{manifest, contentDigest, status, …}`，签名对象零注入；**P2-2**：`requireReleaseManagementAccess` 守护 5 条 manifest/评估路由与 release 绑定评估路径（401/节点 403/跨租户 403）；**P2-3**：limits/签名缺失/不受信密钥/路由鉴权单测 + 真实 PG 回归 `skill-manifest-pg.test.mjs`；附带修复 JSONB 数组参数 22P02。build 零错误、单测 16/16、PG 2/2、governance 61/61、runtime/mtls 通过；**破坏性接口变化：消费方需改读 envelope.manifest**；未 commit | `completion-report.md §7`、`evidence/*-r2.log` |
