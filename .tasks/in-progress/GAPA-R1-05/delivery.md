# GAPA-R1-05 交付记录（真实集成验证）

日期：2026-12-11。基线 commit：`8c6eac4cf89e920d83a81682480b3ce223364823`（PR #47 已合并）。
分支：`damutour0-spec/r1-05-m1-gate`。PR：[#48](https://github.com/damutour0-spec/deepseek-harness/pull/48)，base `feat/eaagp001-ontology-skill`，不合并。
验证记录提交：`f7e646f`（本 PR HEAD 以 PR #48 为准）。性质：**VERIFICATION / INTEGRATION**，不是产品开发。
Requirement：REQ-SEC-002（同租户允许与跨租户拒绝都要证明）。本记录**不是** S4 场景验收，也不是生产准入。
**M1 结论：BLOCKED；生产 NOT ADMITTED。** 逐项见 [`m1-joint-gate.md`](./m1-joint-gate.md)。

## 结论

用真实治理进程、独立 PostgreSQL 16、真实 TLS/mTLS 与真实 PDP/PEP 跑了两个租户、多个不同人类 Actor 和 `sec` 服务身份的 8 组场景。业务操作（建资产、授 AssetPermission、建草稿、冻结、评估、生命周期、ShareGrant、StateMachine、SEC 审批与消费、受控发布）全部走 HTTP API 和真实状态机；只有租户/用户/角色/策略、资产类型绑定等**基础 LAB 数据**用 SQL 准备，并与业务验收分开记录。

实测 250 项检查：**245 PASS / 1 FAIL / 4 NOT RUN**。唯一 FAIL 是 `GET /api/v1/assets/:id` 的跨租户/不存在 404 正文包含本地 scope 守卫 `decisionId`（`dec_local_...`），违反“跨租户不泄露 decisionId”的书面要求；它不泄露对象是否存在（跨租户与不存在正文的 code/message 相同）。4 项 NOT RUN 是 schema/ontology/knowledge/connector 的固定夹具测试，产品明确只对 Tool/Skill 提供该端点。

真实 SEC 四眼审批后受控 `APPROVED` 和需要审批类型的受控 `PUBLISHED` 都成功，审批行进入 `CONSUMED` 且绑定版本/Digest/动作；假 ID、错误 Tenant/Action/Resource/Version/Digest、过期、撤销、自批/服务代批、四眼不足、第二审批与冲突重放都失败关闭，且没有新的有效 Release、Grant、Assignment、TaskRun、草稿、版本、评估或连接配置副作用。合法重放与再批准周期不回退。

M1 仍为 **BLOCKED**，不是本次集成用例失败导致产品写坏，而是强制清单里的若干项在基线上仍未关闭：R1-05 的 decisionId 泄漏、item 41 的 legacy connector 与 modeling/sessions 未授权路径、ReleaseManifest/lifecycle 未接已注册 Action、`package_release` 独立 approve 未消费 SEC 审批、ACX-B-M1.SEQUENCE/.VERIFY 尚无独立验收记录，以及 R1-03 首批/R1-04 `requiresApproval=false` 边界。

## 环境与隔离

| 项 | 值 |
| --- | --- |
| 主机 / Node | Windows DSH workspace / `v24.19.0` |
| 数据库 | 一次性 `postgres:16` 容器 `r105-lab-pg`，`127.0.0.1:15450`，库 `mfg_r105` |
| 迁移 | `governance/scripts/migrate-up.mjs`，72 个迁移全部应用 |
| 治理进程 | `node dist/index.js`，`https://127.0.0.1:18085` |
| 认证 | `AUTH_DISABLED=false`，随机 LAB `JWT_SECRET`，服务端真实 `verifyToken` |
| 服务身份 | LAB CA 签发的 `sec-client` 证书，`SERVICE_PRINCIPALS` 指纹映射到 `sec`，真实 mTLS |
| PDP/PEP | 真实 `policy` 表 + `evaluateDecision`；`AUTHZ_PEP_MODE=shadow`（默认） |
| LAB 开关 | `SEC_APPROVAL_WITHDRAW_ENABLED=true`（只为执行真实“撤销后消费被拒”） |
| 端口隔离 | 未使用 15432/15433/15439/15446/3000/5432/4222/13000/13001；未连 B-1/C1 观测容器、生产库或生产 Secret |

身份集合：`tenant-a` 的 owner/view/edit/maintain/outsider/denied/两个 approver/admin；`tenant-b` 的 owner/view/edit/maintain；服务身份 `service:sec`。服务账号没有写入任何 Human Actor 字段。

策略快照：851 条 DB policy，`policyVersion=pol_14be6d2d3ab58c2e`，`policyDigest=sha256:14be6d2d…b990b`。契约版本与 Digest 见 `m1-joint-gate.md` §4。

## 场景与结果

证据目录：`.tasks/in-progress/GAPA-R1-05/evidence/m1-full-run/`（每场景一个 JSON，含请求状态、响应体、Decision ID、对象 ID、Digest、DB 前后计数）。
汇总：`run-summary.json`。原始进程日志：`evidence/lab-logs/`。

| # | 场景 | 检查 | 结果 | 关键证据 |
| --- | --- | ---: | --- | --- |
| 1 | 同租户 VIEW/EDIT/MAINTAIN；AssetPermission 不替代 Decision | 16 | 16 PASS | VIEW 写 403（PDP PERMIT 但 AssetPermission 不足）；EDIT 冻结/发布/废弃 403；MAINTAIN 冻结/废弃 200；显式 PDP DENY 覆盖 EDIT 且修订号不变；`dec_local`/`dec_` 见 `s1-same-tenant.json` |
| 2 | 跨租户无泄露、无有效业务行 | 31 | 30 PASS / 1 FAIL | 跨租户 asset/draft/Studio/eval/dependency/publish 404 与不存在同形；正文关联 ID 404；游标与变体不串租户；1 FAIL 为 asset detail 404 含 `decisionId` |
| 3 | ShareGrant 精确读、不继承写 | 11 | 11 PASS | grantee tenant-b 读精确版本 200；写 404 且无草稿行；写动作 422 `SHARE_ACTION_NOT_ALLOWED`；撤销后 404 |
| 4 | 六模块 Studio 读/校验/测试与写门 | 71 | 67 PASS / 4 NOT RUN | 六模块 VIEW 读/validate 200；Tool/Skill 固定夹具 tests 200；六模块 VIEW 写 403、EDIT 写 200、跨租户 404；PDP 存储不可用 503 且无 Decision/业务行；Decision 与 audit 成对 |
| 5 | owner 伪造、未注册 Action、显式 DENY、PDP 不可达 | 10 | 10 PASS | owner 伪造 403 `ASSET_OWNER_FORBIDDEN`；未注册 403 `ACTION_NOT_REGISTERED`；显式 DENY 403 带真实 `decisionId`；PDP down 503；无 token 401 |
| 6 | SEC 四眼审批、受控审批/发布、全部负向 | 101 | 101 PASS | 见下节 |
| 7 | 负向副作用账本 | 5 | 5 PASS | 负向集合前后：package_release/market_grant/runtime_assignments/task_run/草稿/版本/评估/connector/share_grant/approval_decisions/asset_permission/生命周期事件/outbox 全部 +0 |
| 8 | 证据索引 | 5 | 5 PASS | Authorization Decisions：PERMIT 347 / DENY 241；策略 851 行；版本 Digest、审批事实、审计对 |

### SEC 审批（场景 6）实测

成功路径（均为真实 API）：

1. `sec` 服务经 mTLS `POST /api/v1/approvals` 创建 `market-agent-grant` 审批，payload 绑定 `action=ast.version.approve`、`resource=<versionId>`、`assetVersionId`、`contentDigest`。
2. 两个不同人类 approver 各自取 nonce 并 `decide`：第一票 `PENDING`，第二票 `APPROVED`（`requiredApproverCount=2`，`distinctApprovers=2`）。
3. `POST /api/v1/asset-versions/:versionId/lifecycle {to:"APPROVED", approvalId}` → 200。审批 `CONSUMED`，`consumed_asset_version_id`/`consumed_digest`/`consumed_action` 写实；版本投影 `APPROVED`；生命周期事件绑定 `approval_id`+Digest；`authz_log` 有 `APPROVAL_CONSUMED`；outbox 有且仅有一条 `approval.consumed.v1`；`package_release` 仍为 0。
4. `requiresApproval=true` 资产类型（管理员真实 `POST /api/v1/asset-types` 注册，`lifecyclePolicy.requiresApproval=true`）的受控发布：未给 `approvalId` → 409 `ASSET_APPROVAL_REQUIRED`；四眼审批后 `POST /assets/:id/versions/1.0.0/publish {approvalId}` → 200；审批 `CONSUMED`（`ast.version.publish`），definition 变 `active/current_version=1.0.0`，`PUBLISHED` 生命周期事件绑定审批。

拒绝路径（每条都核对审批未消费、无 `approval.consumed.v1`、无新生命周期事件）：

| 负向 | 实测 |
| --- | --- |
| 假 approvalId | 404 `APPROVAL_NOT_FOUND` |
| 错误 Digest | 409 `APPROVAL_DIGEST_MISMATCH` |
| 错误 Action | 409 `APPROVAL_ACTION_MISMATCH` |
| 错误 Resource | 409 `APPROVAL_RESOURCE_MISMATCH` |
| 错误 Version | 409 `APPROVAL_VERSION_MISMATCH` |
| 过期 | 409 `APPROVAL_EXPIRED` |
| 撤销（PENDING 时服务 requester 真实 withdraw） | 409 `APPROVAL_REVOKED` |
| 四眼不足（一票） | 409 `APPROVAL_NOT_APPROVED`（见下文口径说明） |
| 同一 approver 第二票 | 409 `APPROVAL_SECOND_APPROVER_REQUIRED`（`reason=SAME_APPROVER`） |
| 服务身份代批/自批 | 403 `APPROVAL_DECIDE_HUMAN_ONLY` |
| 错误 Tenant 请求 | 403 `TENANT_ACCESS_DENIED`，未消费 |
| 服务为另一租户创建审批 | 403 `TENANT_ACCESS_DENIED` |
| 第二张已批准审批用于已 APPROVED 版本 | 409 `ASSET_LIFECYCLE_REPLAY_MISMATCH`，第二审批保持 `APPROVED`、`consumed_at=null`，无新事件 |
| APPROVED 缺 approvalId | 422 `ASSET_APPROVAL_ID_REQUIRED` |

合法重放：同一审批、版本、Digest 再 `lifecycle APPROVED` → 200 `idempotentReplay=true`，无第二次消费/事件/outbox。
再批准周期：`APPROVED → EVALUATED → APPROVED` 用新审批成功，新审批只消费一次。

口径说明：本基线在“只投一票”时审批行仍是 `PENDING`，消费先返回 409 `APPROVAL_NOT_APPROVED`，不是 `APPROVAL_SECOND_APPROVER_REQUIRED`。R1-04 的 `SECOND_APPROVER_REQUIRED` 分支针对“状态已 APPROVED 但不同审批人不足”的行。两种都是失败关闭，本次按实际返回记录，未放宽断言。

## 产品发现（只记录，不在本任务修）

**F-1：`GET /api/v1/assets/:id` 的 404 正文包含本地 scope 守卫 `decisionId`。**
复现：以 `tenant-a` 用户 GET 另一租户资产，或不存在的资产，响应均为
`{"error":{"code":"ASSET_NOT_FOUND","message":"asset not found","requestId":"…","decisionId":"dec_local_…"}}`。
影响：违反“跨租户拒绝不泄露 decisionId”的书面要求；因为跨租户与不存在返回同一 code/message，**不泄露对象是否存在**。`decisionId` 是 `asset-local-scope-guard-v1` 的本地守卫值，不是 003 PDP Decision（`audit-service.ts` 注释说明其用于 Demo/排障）。建议：在 404 投影里移除该字段，或仅保留在服务端审计；修复应另开任务，并补回归断言“跨租户/不存在 404 正文不含 decisionId/dec_ 前缀”。
证据：`evidence/m1-full-run/s2-cross-tenant.json` 的 `GET asset: no existence/decisionId leak`。

## 未执行 / NOT RUN

- schema/ontology/knowledge/connector 的固定夹具 tests：代码只对 Tool/Skill 开放该端点，其他类型会 422 `FIXTURE_NOT_SUPPORTED`。Tool 与 Skill 已实际执行。
- `ACX-B-M1.SEQUENCE` / `ACX-B-M1.VERIFY` 的独立验收签署：本记录提供可复核证据，但仓库内没有这两张子任务的独立 Task Completion/QA 记录；等待 Kimi 独立复核。
- 跨租户**消费路径**的“审批 tenant 与资产 tenant 不同”：资产路由在消费前先按对象租户投影 404，无法构造“同资产不同审批租户”的合法入口；本次用“错误 Tenant 请求 403 + 服务跨租户创建 403 + 审批行 tenant 绑定”覆盖。
- 真正删除/吊销已消费审批的反向记录：不在 R1-04/R1-05 范围。
- GitHub regression：本 PR #48 的 push `48707318168`（job `149721666346`）与 pull_request `48707349092`（job `149721771221`）均为 steps=0、runner 空，2 秒即 failure；注解指向账户付款/额度。单列为 **NOT RUN**，不写成代码失败或通过。
- B-1 新 24h 观测、AC7/AC8、真实 QMS/ERP、生产部署：不在本任务。

## 命令与原始结果

```powershell
# 依赖与构建
cd governance; npm ci; npm run build; cd ..

# 环境（真实容器 + 真实进程）
powershell -NoProfile -ExecutionPolicy Bypass -File .tasks/in-progress/GAPA-R1-05/lab/start-lab.ps1
$env:R105_RUNTIME="$env:LOCALAPPDATA\Temp\r105-lab"
node .tasks/in-progress/GAPA-R1-05/lab/start-gov.mjs governance 15450 18085
node .tasks/in-progress/GAPA-R1-05/lab/seed.mjs

# 全量场景（单 commit / 单环境 / 单身份集 / 单策略）
node .tasks/in-progress/GAPA-R1-05/lab/scenarios.mjs all m1-full-run
# s1 16/16; s2 30/31; s3 11/11; s4 67/71 (4 NOT RUN); s5 10/10; s6 101/101; s7 5/5; s8 5/5
# 合计 250 checks: 245 PASS / 1 FAIL / 4 NOT RUN

# M1 输入
node .tasks/in-progress/GAPA-R1-05/lab/m1-inputs.mjs
```

`git diff --check` 退出码 0；证据见 `evidence/git-check.txt`。仓库根未跟踪的 `package-lock.json` 与本任务无关，未纳入提交。

## 清理 / 回滚

- 验证结束后停止自建 governance 进程并删除 `r105-lab-pg` 容器；不保留 LAB 数据目录、不删除任何既有观测容器。
- LAB 证书、JWT 测试密钥只在 `%LOCALAPPDATA%\Temp\r105-lab`，不进入仓库；证据里的 `lab-env.json` 已脱敏。
- 本任务只新增 `.tasks/in-progress/GAPA-R1-05/` 下的脚本、证据与报告；没有修改产品代码、B 线重叠文件、生产配置、数据库迁移或 item 41 实现。撤回即删除该目录，不影响运行代码。
- 不把 `AUTH_DISABLED` 改成 true，不把默认拒绝改成默认允许，不用删除审计来“回滚”。

## 改动文件

- `.tasks/in-progress/GAPA-R1-05/lab/start-lab.ps1`
- `.tasks/in-progress/GAPA-R1-05/lab/start-gov.mjs`
- `.tasks/in-progress/GAPA-R1-05/lab/stop-lab.ps1`
- `.tasks/in-progress/GAPA-R1-05/lab/lib.mjs`
- `.tasks/in-progress/GAPA-R1-05/lab/seed.mjs`
- `.tasks/in-progress/GAPA-R1-05/lab/scenarios.mjs`
- `.tasks/in-progress/GAPA-R1-05/lab/m1-inputs.mjs`
- `.tasks/in-progress/GAPA-R1-05/lab/README.md`
- `.tasks/in-progress/GAPA-R1-05/evidence/**`
- `.tasks/in-progress/GAPA-R1-05/delivery.md`
- `.tasks/in-progress/GAPA-R1-05/m1-joint-gate.md`
