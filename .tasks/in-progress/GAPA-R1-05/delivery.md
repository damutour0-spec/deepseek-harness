# GAPA-R1-05 交付记录（真实集成验证）

日期：2026-12-11（LAB）；2026-12-12 关闭记录；2026-12-12 独立签署。集成验证基线 commit：`8c6eac4cf89e920d83a81682480b3ce223364823`（PR #47 已合并）。关闭记录时的主线 HEAD 为 `c29b1906`（PR #61 已合并）。签署时的主线 HEAD 为 `65141db9`（PR #60 已合并）。2026-12-11 时的主线 HEAD `6f888a2` 保留为历史时点。
验证分支：`damutour0-spec/r1-05-m1-gate`。PR：[#48](https://github.com/damutour0-spec/deepseek-harness/pull/48)，base `feat/eaagp001-ontology-skill`。本关闭记录分支：`docs/m1-gate-closeout-20261212`。PR：[#62](https://github.com/damutour0-spec/deepseek-harness/pull/62)，不合并。
验证记录提交：`f7e646f`；QA 条件修订见 PR #48 后续 docs-only commit。性质：**VERIFICATION / INTEGRATION**，不是产品开发。
Requirement：REQ-SEC-002（同租户允许与跨租户拒绝都要证明）。本记录**不是** S4 场景验收，也不是生产准入。
**M1 Security Foundation = PASS（含披露的残余与边界）；生产 NOT ADMITTED。** 逐项见 [`m1-joint-gate.md`](./m1-joint-gate.md) §0 与 §7。§6.1–§6.4 已关闭。§6.5 由 Owner 定为 M2 前边界，M1 不要求全类型受控。Grok 签署 SEQUENCE 为 PASS、VERIFY 为 CONDITIONAL PASS，报告是 [`qa-signoff-20261212.md`](./qa-signoff-20261212.md)。这个 PASS 不来自 hosted 回归全绿：签署时 HEAD `65141db9` 的 push 回归是 failure。它也不是生产准入。
独立 QA 报告（CONDITIONAL PASS）已原样归档：[`qa-independent-witness-report.md`](./qa-independent-witness-report.md)；QA 独立复跑证据在 `evidence/qa-independent-run/`。本次不改那份报告，也不改 LAB 场景 JSON 的计数。索引在 `evidence/run-metadata.json` 追加 `signoff20261212`，不改 LAB 计数字段。

## 独立签署（2026-12-12）

下面这一节是当前门状态。再往下的「关闭记录」是签署之前的原文，当时还在等 §6.5 与独立签署，所以那里写着 BLOCKED。不要用那一节覆盖本节。

| 项 | 签署后 |
| --- | --- |
| SEQUENCE | **PASS**。git 复跑 #42 → #46 → #47 |
| VERIFY | **CONDITIONAL PASS**。归档证据 152 = 92 PERMIT / 60 DENY；LAB 未在 `65141db9` 重跑；shadow PEP 不切换 |
| §6.5 | Owner 决定：**M2 前边界，M1 不要求全类型受控** |
| §6.2 及相邻合并 | #51 `0b3c45c9`、#52 `b11f3129`、#53 `7543d801`、#61 `c29b1906` 仍是各自关闭提交。#60 `65141db9` 是其后的 `package-release-approve` kind，不改写 #51 |
| AC7-08 / AC7-09 / AC8 生产部分 | **NOT RUN** |
| 生产准入 | **NOT ADMITTED** |

## 关闭记录（2026-12-12，签署前的原文）

下面是签署之前的关闭记录。LAB 的 250 = 245 PASS / 1 FAIL / 4 NOT RUN 保持原样，不重跑。当时的门状态是 BLOCKED。当前状态以上面的「独立签署」和 [`m1-joint-gate.md`](./m1-joint-gate.md) §7 为准。

**当时 M1 仍为 BLOCKED。** 实现型阻断已关闭，当时还待 §6.5 决策 + 独立签署 + 联合门。生产仍是 **NOT ADMITTED**。AC7-08、AC7-09 与 AC8 生产部分仍是 **NOT RUN**。

| 项 | 关闭 |
| --- | --- |
| §6.1 decisionId 存在性侧信道 | PR #53，merge `7543d801`。隐藏 404 不投影 `decisionId`。历史 LAB 的 1 FAIL 不改写 |
| §6.2 legacy connector / modeling sessions | PR #61，merge `c29b1906`。跨租户 name upsert 阻断；v68 expand-only |
| §6.3 ReleaseManifest / lifecycle | PR #52，merge `b11f3129`。接 `authorizeSubresource` / PDP / 租户 |
| §6.4 `package_release` 独立 approve | PR #51，merge `0b3c45c9`。消费 SEC，并断言错误 `approval_type` |
| §6.5 `requiresApproval=false` | 当时仍开放。其后 Owner 决定它是 M2 前边界，见文首签署节 |
| hosted CI | 自 `e5a3724` 起 `ubuntu-latest`。当时 HEAD `c29b1906` 的 push [48918297703](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48918297703) 中 `Run complete regression` 与证据上传均为 success。签署时 HEAD `65141db9` 的 push 是 failure，见门记录 §6.6 |
| 仍未覆盖 | AC7-08 / AC7-09 / AC8 生产部分 **NOT RUN**。证书轮换 2026-12-12 14:00–15:30。本修订不执行该窗口，不连接生产，不切换 PEP/MARKET，不跑迁移 |

PR #54（`cfdc854`）与 PR #55（`6f888a2`）此前已合并。PR #59（merge `8ae4d0f`）修复测试停库夹具。当时从那次修复到 `c29b1906` 的 hosted push 是 success。签署时 HEAD `65141db9` 的 push 不是 success。这些都不是单独的 M1 通过理由。

## 状态修订（2026-12-11，历史时点）

本节是 2026-12-11 的原文，当时 PR #51/#52/#53 尚未合并。当前事实以文首「独立签署」和 [`m1-joint-gate.md`](./m1-joint-gate.md) §0 与 §7 为准。LAB 的 250 = 245 PASS / 1 FAIL / 4 NOT RUN 以及独立 QA 对 `f9b2881` 的 CONDITIONAL PASS 仍保持原样。

**M1 仍为 BLOCKED**，等待 PR #51、#52、#53 合并以及联合门。生产仍是 **NOT ADMITTED**。技术通过不等于准入。

| 事实 | 记录 |
| --- | --- |
| 主线 | 默认分支 `feat/eaagp001-ontology-skill`，HEAD `6f888a2`。PR #55（U-11 隔离 PG 修复）已合并。 |
| 主线回归 | PR #55 合并后 `Run complete regression` **通过**（1786 项）。证据上传因网络 `ECONNRESET` 失败，属基建，不是测试失败。 |
| 已合并 | PR #54（`cfdc854`，mcp-server fail-closed 守卫）已合并。此前 7 项 governance 失败已由 PR #43 关闭，不再重开、不再修。 |
| 未合并 | PR #51、#52、#53 已从 `feat` 更新；CI 在 self-hosted runner 排队；QA 进行中；尚未合并。排队不是通过。 |
| U-11 | 五个 `DATABASE_URL` 失败已由 PR #55 修复并验证。该修复不是 M1 通过。 |
| 仍未覆盖 | AC7-08、AC7-09 与 AC8 生产部分 **NOT RUN**。证书轮换计划 2026-12-12 14:00–15:30。本修订不执行该窗口，不与之叠加，不连接生产，不切换 PEP/MARKET，不合并。 |

PR #48 早期 regression（steps=0、账户付款/额度）仍单列为 **NOT RUN**，与主线这次 1786 项通过分开记。场景证据索引 `evidence/m1-full-run/s8-evidence-index.json` 与 `evidence/qa-independent-run/s8-evidence-index.json` 仍是当时 LAB 运行的索引，本修订不改它们的计数。`evidence/run-metadata.json` 只追加 `statusRevision`，原 LAB 字段保持不变。

## 结论

用真实治理进程、独立 PostgreSQL 16、真实 TLS/mTLS 与真实 PDP/PEP 跑了两个租户、多个不同人类 Actor 和 `sec` 服务身份的 8 组场景。业务操作（建资产、授 AssetPermission、建草稿、冻结、评估、生命周期、ShareGrant、StateMachine、SEC 审批与消费、受控发布）全部走 HTTP API 和真实状态机；只有租户/用户/角色/策略、资产类型绑定等**基础 LAB 数据**用 SQL 准备，并与业务验收分开记录。

实测 250 项检查：**245 PASS / 1 FAIL / 4 NOT RUN**。唯一 FAIL 是 `GET /api/v1/assets/:id` 的 404 投影：跨租户与不存在资产的 `code`/`message` 相同，但**只有跨租户正文带 `decisionId`（`dec_local_...`）**，不存在正文没有该字段。字段有无本身构成资源存在性侧信道（客户端可据此区分“他租户真实存在的 ID”与“不存在的 ID”），同时违反 R1-05“不泄露 decisionId”的书面要求；这不是单纯排障字段。4 项 NOT RUN 是 schema/ontology/knowledge/connector 的固定夹具测试，产品明确只对 Tool/Skill 提供该端点。

真实 SEC 四眼审批后受控 `APPROVED` 和需要审批类型的受控 `PUBLISHED` 都成功，审批行进入 `CONSUMED` 且绑定版本/Digest/动作；假 ID、错误 Tenant/Action/Resource/Version/Digest、过期、撤销、自批/服务代批、四眼不足、第二审批与冲突重放都失败关闭，且没有新的有效 Release、Grant、Assignment、TaskRun、草稿、版本、评估或连接配置副作用。合法重放与再批准周期不回退。

Decision 计数口径：**单次 `m1-full-run` 增量 152 = 92 PERMIT / 60 DENY**，其中资产子资源强制路径（`environment.enforced=true`）**92 PERMIT / 2 DENY**，全局路由 PEP shadow（`enforced=false`）**58 DENY**（含 `sec` / `mkt-grant-approver` 审批路径的 `PDP_STRICTER`）。先前 `347 PERMIT / 241 DENY` 是复用 LAB 库的全表累计（含本次运行前 436 条历史），不是本次增量；本修订已改为按 `RUN_STARTED_AT` 统计并在 `s8-evidence-index.json` 中同时列出两者。负向副作用仍为 14 张业务表增量 0。

下面这段是 2026-12-11 LAB 当时的结论。§6.1–§6.4 的实现关闭见文首 2026-12-12 记录，不把这段改写成当时已经修复。

M1 在该基线上为 **BLOCKED**，不是这次集成用例把产品写坏，而是当时强制清单仍有未关闭项：R1-05 的 decisionId 存在性侧信道、item 41 的 legacy connector 与 modeling/sessions 未授权路径、ReleaseManifest/lifecycle 未接已注册 Action、`package_release` 独立 approve 未消费 SEC 审批、ACX-B-M1.SEQUENCE/.VERIFY 尚无独立验收记录，以及 R1-03 首批/R1-04 `requiresApproval=false` 边界。**2026-12-11 的修订只修正证据与脚本表述，不把上述缺陷写成已修复。** 其中前四项已由后来的 PR #53/#61/#52/#51 关闭。§6.5 其后由 Owner 定为 M2 前边界，SEQUENCE / VERIFY 由 Grok 在 2026-12-12 签署。这两句不改写本段作为 2026-12-11 LAB 结论的身份。Owner 的决定不由当时的 LAB 记录代签。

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
| 2 | 跨租户无泄露、无有效业务行 | 31 | 30 PASS / 1 FAIL | 跨租户 asset/draft/Studio/eval/dependency/publish 404 与不存在 `code`/`message` 同形；正文关联 ID 404；游标与变体不串租户；1 FAIL 为 asset detail 404 在跨租户时多出 `decisionId`、不存在时没有该字段（存在性侧信道） |
| 3 | ShareGrant 精确读、不继承写 | 11 | 11 PASS | grantee tenant-b 读精确版本 200；写 404 且无草稿行；写动作 422 `SHARE_ACTION_NOT_ALLOWED`；撤销后 404 |
| 4 | 六模块 Studio 读/校验/测试与写门 | 71 | 67 PASS / 4 NOT RUN | 六模块 VIEW 读/validate 200；Tool/Skill 固定夹具 tests 200；六模块 VIEW 写 403、EDIT 写 200、跨租户 404；PDP 存储不可用 503 且无 Decision/业务行；Decision 与 audit 成对 |
| 5 | owner 伪造、未注册 Action、显式 DENY、PDP 不可达 | 10 | 10 PASS | owner 伪造 403 `ASSET_OWNER_FORBIDDEN`；未注册 403 `ACTION_NOT_REGISTERED`；显式 DENY 403 带真实 `decisionId`；PDP down 503（子资源读）；无 token 401 |
| 6 | SEC 四眼审批、受控审批/发布、全部负向 | 101 | 101 PASS | 见下节 |
| 7 | 负向副作用账本 | 5 | 5 PASS | 负向集合前后：package_release/market_grant/runtime_assignments/task_run/草稿/版本/评估/connector/share_grant/approval_decisions/asset_permission/生命周期事件/outbox 全部 +0 |
| 8 | 证据索引 | 5 | 5 PASS | 单次增量 152 = 92 PERMIT / 60 DENY（enforced=true 92/2；shadow 58 DENY）；策略 851 行；版本 Digest、审批事实、审计对 |

PDP 不可达范围（修订）：把真实 `policy` 表临时改名后，已接 PDP 的资产子资源读（`GET /api/v1/assets/:id/drafts`）与 Studio 写（`ast.draft.update`）返回 **503 `AUTHORIZATION_UNAVAILABLE`**，且无新 Decision/业务行；`GET /api/v1/assets/:id` **未接 PDP**，policy 表缺失时仍返回 **200**，不能写成“asset 读均 503”。现场探针：`evidence/m1-full-run/pdp-down-scope-probe.json`；独立 QA 对应 `evidence/qa-independent-run/gap-probes.json` 的 `p6_pdpDownScope`。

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

**F-1：`GET /api/v1/assets/:id` 的 404 投影存在 `decisionId` 字段存在性差异（资源存在性侧信道）。**
复现：以 `tenant-a` 用户 GET 另一租户真实存在的资产，返回 404 正文含 4 个键
`{"error":{"code":"ASSET_NOT_FOUND","message":"asset not found","requestId":"…","decisionId":"dec_local_…"}}`；
GET 一个不存在的资产 ID，返回同样 `code`/`message`，但 `error` 只有 3 个键 `code`/`message`/`requestId`，**没有 `decisionId`**。
影响：`code`/`message` 虽相同，但客户端只需检查 `error.decisionId` 是否存在，即可区分“他租户真实存在的资产 ID”与“不存在的 ID”。这是可利用的**存在性预言机（existence oracle）**，同时违反 R1-05“不泄露 decisionId”的书面要求；它不是单纯排障字段，也不能写成“不泄露存在性”。`decisionId` 是 `asset-local-scope-guard-v1` 的本地守卫值，不是 003 PDP Decision（`audit-service.ts` 注释说明其用于 Demo/排障），但对外投影仍构成泄露。
建议：从客户端 404 投影移除 `decisionId`（保留在服务端 `asset_audit_event` 供对账），并补回归断言“跨租户与不存在 404 正文除 `requestId` 外逐字段一致且不含 `decisionId`/`dec_` 前缀”。修复应另开任务，不在本任务改产品代码。
证据：`evidence/m1-full-run/s2-cross-tenant.json` 的 `GET asset: 404 must not expose decisionId (cross vs nonexistent)`；独立 QA `evidence/qa-independent-run/gap-probes.json` 的 `p1_assetDetail404`（`decisionIdPresenceDiffers=true`）。

## 独立 QA 条件关闭（PR #48 修订，2026-12-11）

独立 QA（Kimi，非本 PR 作者）对 PR #48 HEAD `f9b2881` 的证据质量为 **CONDITIONAL PASS**，M1 维持 **BLOCKED**。报告已原样归档为 [`qa-independent-witness-report.md`](./qa-independent-witness-report.md)；QA 独立复跑证据在 [`evidence/qa-independent-run/`](./evidence/qa-independent-run/)（`gap-probes.json`、`run-summary.json`、`run-metadata.json`、8 个场景 JSON）。QA 原始 WSL 日志未入库，报告只引用可复核的 JSON 摘要。

| QA §8 条件 | 本修订落点 |
| --- | --- |
| 1. `decisionId` 影响改为存在性侧信道 | `delivery.md` §结论/F-1 与 `m1-joint-gate.md` §6.1：跨租户 404 多 `decisionId`、不存在 404 没有，构成 existence oracle；删除“不泄露存在性/仅排障字段”的说法；M1 继续 BLOCKED，Owner 接受与否另列，不代签 |
| 2. Decision 计数口径 | `scenarios.mjs` s8 按 `RUN_STARTED_AT` 统计并在 `s8-evidence-index.json` 同时列出 `runScoped`/`fullTable`/`enforcedBreakdown`/`shadowDenyByAction`；本修订声明单次增量 152=92/60，enforced 92/2，shadow 58，不再把全表累计当新增 |
| 3. PDP down 范围 | `lab/pdp-down-probe.mjs` + `evidence/m1-full-run/pdp-down-scope-probe.json`：子资源 `/drafts` 与 Studio 写 503；`GET /api/v1/assets/:id` 未接 PDP，断库仍 200。报告已按此限定 |
| 4. `start-lab.ps1` 复现/卫生 | 写入 `evidence/lab-env.json` 前先脱敏 `jwtSecret` 与 `dbUrl` 口令，且设置 `SEC_APPROVAL_WITHDRAW_ENABLED=true`，与 `start-gov.mjs` 一致；证据 `lab-env.json` 为脱敏版 |

本修订没有改产品代码，也没有把 F-1/item 41/ReleaseManifest/package_release/requiresApproval 等缺陷写成已修复；250 = 245 PASS / 1 FAIL / 4 NOT RUN、M1 BLOCKED、生产 NOT ADMITTED、M2 不启动均保持不变。

## 未执行 / NOT RUN

- schema/ontology/knowledge/connector 的固定夹具 tests：代码只对 Tool/Skill 开放该端点，其他类型会 422 `FIXTURE_NOT_SUPPORTED`。Tool 与 Skill 已实际执行。
- `ACX-B-M1.SEQUENCE` / `ACX-B-M1.VERIFY` 的独立验收签署：Kimi 对证据质量已是 CONDITIONAL PASS，但这不是 Task Completion，也不能代替联合门。实现型阻断 §6.1–§6.4 已于 2026-12-12 记为关闭；独立签署与联合门仍未完成。§6.5 仍待 Owner 决定。
- 跨租户**消费路径**的“审批 tenant 与资产 tenant 不同”：资产路由在消费前先按对象租户投影 404，无法构造“同资产不同审批租户”的合法入口；本次用“错误 Tenant 请求 403 + 服务跨租户创建 403 + 审批行 tenant 绑定”覆盖。
- 真正删除/吊销已消费审批的反向记录：不在 R1-04/R1-05 范围。
- GitHub regression（PR #48 早期提交）：push `48707318168`（job `149721666346`）与 pull_request `48707349092`（job `149721771221`）均为 steps=0、runner 空，2 秒即 failure；注解指向账户付款/额度。单列为 **NOT RUN**，不写成代码失败或通过。主线在 PR #55 合并后的 `Run complete regression` 是另一次运行：**通过** 1786 项；该次证据上传的 `ECONNRESET` 是基建失败，不是这 1786 项里的测试失败。
- B-1 新 24h 观测、真实 QMS/ERP、生产部署：不在本任务。AC7-08、AC7-09 与 AC8 生产部分为 **NOT RUN**。证书轮换计划 2026-12-12 14:00–15:30，本记录不进入该窗口。生产仍 **NOT ADMITTED**。

## 命令与原始结果

```powershell
# 依赖与构建
cd governance; npm ci; npm run build; cd ..

# 环境（真实容器 + 真实进程；脚本已设置 SEC_APPROVAL_WITHDRAW_ENABLED=true，
# 并在写入 evidence/lab-env.json 前脱敏 jwtSecret / DB 口令）
powershell -NoProfile -ExecutionPolicy Bypass -File .tasks/in-progress/GAPA-R1-05/lab/start-lab.ps1
# 若容器已存在、只需重启进程：
# $env:R105_RUNTIME="$env:LOCALAPPDATA\Temp\r105-lab"
# node .tasks/in-progress/GAPA-R1-05/lab/start-gov.mjs governance 15450 18085
node .tasks/in-progress/GAPA-R1-05/lab/seed.mjs

# 全量场景（单 commit / 单环境 / 单身份集 / 单策略；s8 按 RUN_STARTED_AT 统计单次增量）
node .tasks/in-progress/GAPA-R1-05/lab/scenarios.mjs all m1-full-run
# s1 16/16; s2 30/31; s3 11/11; s4 67/71 (4 NOT RUN); s5 10/10; s6 101/101; s7 5/5; s8 5/5
# 合计 250 checks: 245 PASS / 1 FAIL / 4 NOT RUN

# PDP-down 范围探针（不改变 250 计数）
node .tasks/in-progress/GAPA-R1-05/lab/pdp-down-probe.mjs

# M1 输入
node .tasks/in-progress/GAPA-R1-05/lab/m1-inputs.mjs
```

`git diff --check` 退出码 0；证据见 `evidence/git-check.txt`。仓库根未跟踪的 `package-lock.json` 与本任务无关，未纳入提交。

## 清理 / 回滚

- 验证结束后停止自建 governance 进程并删除 `r105-lab-pg` 容器；不保留 LAB 数据目录、不删除任何既有观测容器。
- LAB 证书、JWT 测试密钥、随机 DB 口令只在 `%LOCALAPPDATA%\Temp\r105-lab`，不进入仓库；证据里的 `lab-env.json` 已脱敏（`jwtSecret`、`dbUrl` 口令、`certsDir`），脚本也不再硬编码 LAB 口令。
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
- `.tasks/in-progress/GAPA-R1-05/lab/pdp-down-probe.mjs`
- `.tasks/in-progress/GAPA-R1-05/lab/README.md`
- `.tasks/in-progress/GAPA-R1-05/qa-independent-witness-report.md`
- `.tasks/in-progress/GAPA-R1-05/evidence/qa-independent-run/**`
- `.tasks/in-progress/GAPA-R1-05/evidence/**`
- `.tasks/in-progress/GAPA-R1-05/delivery.md`
- `.tasks/in-progress/GAPA-R1-05/m1-joint-gate.md`
