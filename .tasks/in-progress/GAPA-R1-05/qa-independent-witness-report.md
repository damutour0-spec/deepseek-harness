# PR #48 / GAPA-R1-05 独立 QA 与见证复核报告

- 复核人：Kimi 独立 QA / 见证（非 PR #48 作者）
- 日期：2026-12-11
- 对象：PR [#48](https://github.com/damutour0-spec/deepseek-harness/pull/48)，HEAD `f9b2881cc0f2dea0e18f442b79a3f928c9b2dd0a`，base `feat/eaagp001-ontology-skill`，产品基线 `8c6eac4cf89e920d83a81682480b3ce223364823`
- 复核边界：未修改任何产品代码，未 commit / push / 合并，未连接生产，未触碰 B-1 / C-1 / deploy 观测容器。自建一次性 LAB（容器 `r105-qa-pg`、端口 `15451`/`18086`）已在复核后停止并删除。
- 独立复跑证据目录：`C:\Users\刘国良\orca\workspaces\deepseek harness\r1-05-independent-witness\.tasks\in-progress\GAPA-R1-05\evidence\qa-independent-run\`

## 0. 总体结论（证据质量与 M1 门结论分离）

| 判定项 | 结论 | 说明 |
| --- | --- | --- |
| **证据质量（Evidence Quality）** | **CONDITIONAL PASS** | LAB 真实、非 stub/mock/SQL 造审批；干净库独立复跑完整重现 **250 = 245 PASS / 1 FAIL / 4 NOT RUN**；§6.1–§6.5 源码披露基本属实；PR diff 纯净；CI steps=0 属实。但有 **3 处证据表述不准确/不完整** 和 **1 处脚本密钥卫生隐患** 需修正（见 §8），其中 §6.1 的 `decisionId` 实际构成了对象存在性侧信道，比作者自述更严重。 |
| **M1 Joint Gate** | **维持 BLOCKED** | 作者判定正确。强制清单中 §6.1、§6.2、§6.3 必须修复或经 Owner 正式变更范围；§6.4、§6.5 需 Owner 明确范围裁定；`ACX-B-M1.SEQUENCE` / `.VERIFY` 的实质证据已可独立复核，但形式签收与剩余路径闭合仍未完成。 |
| **M2–M5 / 生产准入** | **不放行 M2；生产 NOT ADMITTED** | 本报告不构成 M1 通过、M2 启动或生产准入授权。 |

## 1. LAB 真实性、隔离性与 XREG-01 一致性（任务点 1）

**结论：真实集成，非模拟。**

- **真实进程与数据库**：本机独立安装依赖并构建（`governance/dist/index.js`），启动一次性 `postgres:16`（实际 `16.15`）空库，通过 `governance/scripts/migrate-up.mjs` 真实应用 **72/72** 个迁移（含 `v66-sec-approval-consumption`）。
- **真实认证与服务身份**：`AUTH_DISABLED=false`，随机 48 字节 LAB `JWT_SECRET`，人类请求经服务端真实 `verifyToken` 验签；无 token 请求返回 401。`sec` 服务使用 QA 自建 CA 签发的 `sec-client` 证书走真实 mTLS，经 `SERVICE_PRINCIPALS` 指纹映射为 `sec`。
- **真实业务状态机，无伪造审批**：`scenarios.mjs` 中资产创建、AssetPermission 授权、草稿、冻结、评估、ShareGrant、六模块 Studio 读写、SEC 审批创建/取 nonce/双人 `decide`/`withdraw`/消费/发布全部走真实 HTTPS API。SQL 仅用于：
  1. 基础种子（`tenants`/`users`/`user_tenants`/`role_assignment`/`policy`，见 `seed.mjs`）；
  2. 策略故障注入（S1 临时插入/删除一条显式 DENY 策略；S4/S5 临时 `ALTER TABLE policy RENAME` 模拟 PDP 存储不可达）；
  3. 时间/类型夹具（S6 将真实审批的 `expires_at` 回拨 1 小时测过期；将管理员真实注册的 `requiresApproval=true` 类型绑定到测试资产）；
  4. 只读计数与状态断言。
  未发现 mock fetch、stub Principal/PDP，也未发现用 SQL 直接插入 `approvals` / `approval_decisions` / `authorization_decisions` 冒充集成。
- **同一 commit / 环境 / 身份 / 策略**：
  - `8c6eac4..f9b2881` 对 `governance/`、`node-agent/`、`deploy/`、`bundles/`、`console/` 的 diff 为**空**，因此 HEAD 构建产物与基线 `8c6eac4` 产品代码完全一致。
  - 契约 Digest 与工作树逐字节一致（注意仓库 `core.autocrlf=true`，`git show` 的 LF 哈希会不同，工作树 CRLF 文件 SHA256 与报告完全一致）：
    - `docs/architecture/03-cross-domain-contracts.md`：`sha256:117eeee296a1b63aed42a4d62e4ba91eafd4786ec1de60621e742d13f206031b`
    - `docs/architecture/01-acceptance-criteria.md`：`sha256:3f1fd2cc6470b4fac3f9a2674b68e5c151855d43b1b96d34120d675bb36a5f66`
    - `.tasks/in-progress/AC-M0-M5-PLAN/task-mapping-and-task-orders.md`：`sha256:05892517677744bbc727ea15de2dd16340314f8ce5fe8f6a3addf1dd768e3f49`
  - 独立复跑策略快照：**851 行**，`policyVersion=pol_14be6d2d3ab58c2e`，`policyDigest=sha256:14be6d2d3ab58c2eb803b30ec79707d3193213a57873894d0a7c2c85832b990b`，与作者完全一致。
  - 冻结版本内容 Digest 独立复跑得到 `sha256:9876a18b280f2782edbbdf1c8a378f4691125176d3935eccdfbd53b2bcd0e538`（即报告中的 `sha256:9876a18b…e538`），与作者一致。
  - 临时 LAB 证据均标注 `DEPLOYMENT_ENV=lab`，未被写成 S4 或生产验收。

## 2. 独立复跑数字与证据一致性（任务点 2）

在全新空库上执行 `scenarios.mjs all qa-independent-run`，耗时约 3.6 秒，进程退出码 **1**：

| 场景组 | 作者结果 | QA 独立复跑 | 一致性 |
| --- | --- | --- | --- |
| S1 同租户 VIEW/EDIT/MAINTAIN + PDP vs AssetPermission | 16 PASS | 16 PASS / 0 FAIL / 0 NOT RUN | 一致 |
| S2 跨租户无泄露/无副作用 | 30 PASS / 1 FAIL | 30 PASS / **1 FAIL** / 0 NOT RUN | 一致 |
| S3 ShareGrant 精确读、不继承写 | 11 PASS | 11 PASS / 0 FAIL / 0 NOT RUN | 一致 |
| S4 六模块 Studio 读/校验/测试/写门 | 67 PASS / 4 NOT RUN | 67 PASS / 0 FAIL / **4 NOT RUN** | 一致 |
| S5 owner 伪造/未注册/DENY/PDP down | 10 PASS | 10 PASS / 0 FAIL / 0 NOT RUN | 一致 |
| S6 SEC 四眼审批与受控发布 + 负向 | 101 PASS | 101 PASS / 0 FAIL / 0 NOT RUN | 一致 |
| S7 负向副作用账本 | 5 PASS | 5 PASS / 0 FAIL / 0 NOT RUN | 一致 |
| S8 证据索引 | 5 PASS | 5 PASS / 0 FAIL / 0 NOT RUN | 一致 |
| **合计** | **245 / 1 / 4（250）** | **245 PASS / 1 FAIL / 4 NOT RUN（250）** | **完全一致** |

- **唯一 FAIL 真实存在**：`GET asset: no existence/decisionId leak`（`s2-cross-tenant.json`）。未被改写为全绿。
- **4 项 NOT RUN 真实存在**：`schema` / `ontology` / `knowledge` / `connector` 的 `viewer fixture tests`。产品 `runDraftTest` 只对 Tool/Skill 提供固定夹具，其余类型不支持；Tool 与 Skill 已实际执行 200。
- **S7 负向副作用账本**：`package_release`、`market_grant`、`runtime_assignments`、`task_run`、`asset_drafts`、`asset_version`、`asset_evaluation_runs`、`connector`、`share_grant`、`approvals`、`approval_decisions`、`asset_permission`、`asset_lifecycle_event`、`outbox_events` 共 14 张表前后增量**全 0**。
- **S6 SEC 消费**：3 条 `CONSUMED` 审批（成功 `APPROVED`、再批准周期 `APPROVED`、受控 `PUBLISHED` 各 1），每条恰好 1 条 `approval.consumed.v1` outbox，3 条 `APPROVAL_CONSUMED` `authz_log`；假 ID、错误 Digest/Action/Resource/Version、过期、撤销、一票不足、同人二票、服务代批、跨租户、第二审批冲突均失败关闭且审批未消费。
- **Decision 计数口径修正（重要）**：
  - 作者 `s8-evidence-index.json` 的 **PERMIT 347 / DENY 241（588）** 是对 `authorization_decisions` **全表无时间/run 过滤**的累计值。时间戳显示 `m1-inputs.json`（`03:34:19Z`）在 `m1-full-run`（`03:34:48Z`）开始前，库中已有 **436** 条历史 Decision（436 + 152 = 588）。
  - QA 在干净库单次跑完 8 组场景实际新增 **152** 条：**92 PERMIT / 60 DENY**。其中：
    - **资产子资源强制路径（`asset.subresource.*`，`pepMode=enforce, enforced=true`）**：**92 PERMIT（全部 `EXPLICIT_ALLOW`）+ 2 DENY（`EXPLICIT_DENY`）= 94 条**。显式 DENY 覆盖 AssetPermission、跨租户/越权拒绝均真实由 PDP 强制执行。
    - **全局路由 PEP shadow 路径（`enforced=false`）**：**58 条 DENY**。其中 `approvals.create` 12、`approvals.decide` 20、`approvals.nonce` 22、`approvals.withdraw` 1、`kcx.parser-config.create` 3。原因是 `seed.mjs` 只给 `operator`/`viewer`/`denied-role` 种了 PDP 策略，**没有给 `sec` 服务身份和 `mkt-grant-approver` 角色种 PDP allow**，导致审批人投票在 PDP 层为 `DENY (NO_MATCHING_POLICY, diff=PDP_STRICTER)`，HTTP 200 实际由 `sec-approvals.ts` handler 内的角色/四眼/nonce/payloadHash 逻辑放行。
  - Decision 与 `asset_audit_event` 成对（`ad.id = aae.decision_id`）：`PERMIT+SUCCEEDED` 69、`PERMIT+DENY` 25、`DENY+DENY` 2，与作者披露的三类配对一致。
- **PDP 不可达范围修正**：
  - 改名 `policy` 表后，Studio 写与 `GET /api/v1/assets/:id/drafts` 均返回 **503 `AUTHORIZATION_UNAVAILABLE`**，Decision 与业务行增量为 0。
  - 但 `GET /api/v1/assets/:id`（资产详情）在 `policy` 表不存在时仍返回 **200**（QA 实测），因为 `getAssetDetail` 只走本地 `assetTenantScope` 守卫，根本未接 PDP。`m1-joint-gate.md` §3 的“Studio 写与 asset 读均返回 503”只对子资源读成立，对 asset detail 不成立。

## 3. §6.1 cross-tenant asset detail 的 decisionId（任务点 3）

**结论：确实返回给客户端；且跨租户与不存在并不完全同 body——`decisionId` 的有无构成存在性侧信道。QA 不替 Owner 接受。**

- 源码链路：`getAssetDetail`（`governance/src/assets/catalog-service.ts:324,327`）对“不存在”抛普通 `assetError`（无 `auditDenial`），对“跨租户”抛 `assetDenialError`；`assetRouteHandler`（`governance/src/assets/audit-service.ts:307-315`）对后者调用 `writeDenialAudit` 取得 `localGuardDecision`（`governance/src/assets/identity.ts:318`，`asset-local-scope-guard-v1`）并写入 `body.decisionId`。
- QA 现场实测（`gap-probes.json` → `p1_assetDetail404`）：
  - 跨租户 404：`error` 含 **4 个键** `["code","message","requestId","decisionId"]`，`decisionId="dec_local_9e4ccbe80789be54c20ba1f2"`。
  - 不存在 404：`error` 仅 **3 个键** `["code","message","requestId"]`，**无 `decisionId`**。
- **影响修正**：`delivery.md` 称“它不泄露对象是否存在（两侧同 code/message）”。虽然 `code`/`message` 相同，但客户端只需检查 `error.decisionId` 是否存在，即可区分“他租户真实存在的资产 ID”与“不存在的 ID”。因此它不仅是排障字段，也是**可利用的存在性预言机（existence oracle）**，同时违反 R1-05“不泄露 decisionId”的书面要求。
- **建议**：必须从客户端 404 投影中移除 `decisionId`（保留在服务端 `asset_audit_event` 供对账），并补“跨租户与不存在 404 正文除 `requestId` 外完全一致”的回归断言。若 Owner 考虑保留，必须明确知悉并接受该存在性泄露，QA 不代签。

## 4. §6.2 / §6.3 / §6.4 / §6.5 源码与现场可达性核验（任务点 4）

全部经源码 + 运行中 QA 进程实测（详见 `evidence/qa-independent-run/gap-probes.json`）：

| 项 | 源码事实 | QA 现场实测结果 | 判定 |
| --- | --- | --- | --- |
| **§6.2a legacy connector** | `connector-studio.ts:156` `POST /api/v1/connectors` 无 `draftId` 时不走 `loadDraft`/`authorizeDraftWrite`，`tenant_id` 取 `body.tenantId ?? 'default'`；`GET /connectors`（:136）、`GET/PUT/DELETE /connectors/:id`（:147/:242/:259）对 `draft_id IS NULL` 行无租户/PDP 校验 | 无 token 401；**tenant-b 只读用户 `u.view.b` 以 `tenantId:'tenant-a'` 创建成功（200）**，随后跨租户 GET（200）、列表可见、PUT 篡改 endpoint（200），`authorization_decisions` 增量 **0** | **属实，生产可达的跨租户未授权写/读路径，M1 阻断** |
| **§6.2b modeling/sessions** | `domain-studios.ts:272-353` 全部仅套 `wrap`（try/catch），无 `authorizeSubresource`；`insertDraft`（:125）硬编码 `tenant_id='default'` | **`u.view.b`（tenant-b viewer）** 依次 create→generate→确认候选→validate(`passed`)→materialize 全部 **200**，创建 **6 个 `default` 租户 `asset_definition` + 6 个草稿**，Decision 增量 **0** | **属实，生产可达的无授权资产创建路径，M1 阻断** |
| **§6.3 ReleaseManifest / lifecycle** | `asset-production.ts:1068-1093` 仅调 `requireReleaseManagementAccess`（:727，仅查节点身份/admin 角色/租户成员）；`asset-lifecycle.ts:628` 仅调 `requireAssetPermission`（AssetPermission 表，不走 PDP）。Action Registry 有 `rbr.release.*`，无 `release.manifest.*` / `asset.lifecycle.*` | `POST /asset-versions/:vid/lifecycle {to:'EVALUATED'}` 返回 200，Decision 增量 **0**，`asset_audit_event.decision_id` 为 **`dec_local_none`**；`GET /releases/:id/release-manifest` 返回 404，Decision 增量 **0** | **属实，无 canonical Action + PDP Decision 配对，M1 阻断** |
| **§6.4 `package_release` 独立 approve** | `v1.ts:615` 仅要求 `req.auth?.userId`，校验技术评估、签名、写 `APPROVED` 与 `releases.approved` outbox；无 SEC 消费、无租户校验、无 PDP Decision。另 `:659-665` 的 `canary`/`rollout`/`activate` 等连 `userId` 都未检查 | 在 QA 库准备最小构建/评估夹具并配置 LAB Ed25519 密钥后，**`u.view.b`（tenant-b viewer）approve tenant-a 的 `rel.qa.mxig3m4m` 返回 200 `APPROVED`**，`approved_by='u.view.b'`，带有效签名与 `releases.approved` outbox；SEC 消费增量 **0**，Decision 增量 **0** | **属实，绕过 SEC 消费与租户/PDP；是否纳入 M1 或留待 M2 须 Owner 裁定** |
| **§6.5 `requiresApproval=false` 边界** | `migration-v53`（`ontology`/`tool`/`knowledge`/`skill`）与 `v58`（`context`/`mcp-server`）均种入 `requiresApproval:false`；`asset-lifecycle.ts:390` 严格判断 `=== true`。`APPROVED` 始终强制 `approvalId`（:650）；`PUBLISHED` 仅在 `requiresApproval=true` 时消费审批（:661,:689）。`v1.ts:270-288` 对 `false` 类型在 PDP `ast.version.publish` + 评估通过后直接激活 definition，不要求先 `APPROVED`，也不写 `PUBLISHED` 生命周期事件 | S6 已用管理员真实注册的 `requiresApproval=true` 类型证明受控发布机制有效（无 approvalId 409，四眼后消费成功），但 6 个内置类型默认不受 SEC 发布管控 | **边界描述准确；M1 是否要求全内置类型默认受控，需 Owner 在 M2 前裁定** |

## 5. `ACX-B-M1.SEQUENCE` / `ACX-B-M1.VERIFY` 独立验收条件（任务点 5）

- **`.SEQUENCE`（实质证据充分，形式记录待补）**：
  - Git 历史实测：`c367105`（#42）是 `355ba0c`（#46）的祖先，`355ba0c` 是 `8c6eac4`（#47）的祖先，串行合并成立。
  - 重叠文件：#42 与 #46 重叠 7 个文件（`asset-production.ts`、`catalog-service.ts`、`subresource-boundary.ts`、`domain-studios.ts`、`studio-helpers.ts`、`v1.ts`、`m1-r1-tenant-subresource.test.mjs`），#46 在 #42 之后修改；#47 仅与 #46 重叠 `governance/src/v1.ts`，且在 #46 之后。
  - 受保护文件 `governance/src/pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、`delivery/session-api.ts`、`node-agent/node-agent.mjs`、`node-agent/session-client.mjs` 在三次 merge diff 中均未出现。RS-4/RS-5 未触碰。
  - B-1 新 24h 观测窗口不在本证据中，仍为 **NOT RUN**。
  - 结论：单写者顺序与避让事实成立；仓库仍缺该子任务独立的 Task Completion 记录，需 Manager 补登记。
- **`.VERIFY`（部分充分，尚不能整体签 DONE）**：
  - 已充分证明的部分：在已接入 `authorizeSubresource` 的资产/草稿/Studio 路径上，允许（92 PERMIT）与拒绝（显式 DENY 2、AssetPermission 不足 PERMIT+DENY 25）均有真实 PDP Decision 与 `asset_audit_event` 配对；PDP 存储不可达时失败关闭 503 且无 Decision/业务行；未注册 Action 403 `ACTION_NOT_REGISTERED` 且不写 Decision。
  - 尚不充分的部分：
    1. §6.2 legacy connector 与 modeling/sessions 完全无 Decision；
    2. §6.3 ReleaseManifest / lifecycle 无 canonical Action + PDP Decision（成功审计为 `dec_local_none`）；
    3. §6.4 `package_release` approve 无 Decision；
    4. **SEC 审批路由在 `AUTHZ_PEP_MODE=shadow` 下运行，且当前策略快照对 `sec` / `mkt-grant-approver` 产出的是 `PDP_STRICTER` DENY 而非 PERMIT**；若切到 `enforce`，现有种子下审批人将被 403。
  - 结论：在 §6.2–§6.4 修复或经 Owner 正式排除、且 SEC 路径 PDP 策略/执行口径明确前，`ACX-B-M1.VERIFY` 不能记为 DONE。

## 6. M1 BLOCKED 结论、必须修复项与 Owner 裁定清单（任务点 6）

**M1 = BLOCKED 判定正确。** 依据路线图 `m0-m5-production-roadmap.md` §2.2：“本门要通过，强制任务须全部 DONE……本 PR 不缩小这张强制清单”，且“不得恢复没有 Decision 的放行”。

### A. 必须修复 / 补齐的任务（不能靠默认沉默放行）

1. **修复 cross-tenant asset detail 404 投影（阻断 R1-05）**
   - 范围：`governance/src/assets/audit-service.ts` / `catalog-service.ts` 及回归测试。
   - 验收：跨租户与不存在资产 404 正文除 `requestId` 外逐字段一致，不含 `decisionId` / `dec_`；服务端 `asset_audit_event` 仍保留本地守卫 ID；重跑 S2 31/31 PASS。
2. **关闭 item 41 无授权写路径（阻断 R1-01 / REQ-SEC-002 / REQ-SEC-003，建议新开 SEC 实现任务）**
   - 范围：`governance/src/connector-studio.ts`（无 `draftId` 的 POST 及 legacy 行的 GET 列表/详情/PUT/DELETE）、`governance/src/domain-studios.ts`（`/api/v1/modeling/sessions*`），必要时在 Action Registry 登记 canonical Action。
   - 验收：跨租户创建/读取/修改/删除与物化均失败关闭（404/403），有真实 PDP Decision 与审计；同租户授权用户正常可用；禁止再硬编码写入 `tenant_id='default'` 或信任 body 自报 `tenantId`。
3. **ReleaseManifest 与版本 lifecycle 接入已注册 canonical Action + PDP Decision（阻断 R1-01 闭合 / ACX-B-M1.VERIFY）**
   - 范围：`governance/src/asset-production.ts` ReleaseManifest 四个路由、`governance/src/asset-lifecycle.ts` `/api/v1/asset-versions/:versionId/lifecycle`；若需新增 `release.manifest.*` / `asset.lifecycle.*` 动作，须先走契约/Action Registry 变更。
   - 验收：允许与拒绝均产生 canonical `authorization_decisions` 并与 `asset_audit_event.decision_id` 配对，不再出现成功审计 `dec_local_none`。
4. **补齐 SEC 服务与审批角色的 PDP 策略及执行口径证据（阻断 ACX-B-M1.VERIFY）**
   - 范围：LAB/基线策略种子与 `sec-approvals.ts` 路由 PEP 验证。
   - 验收：`sec` 服务创建审批、`mkt-grant-approver` 取 nonce/投票在 PDP 层有匹配的 `PERMIT`（而非依赖 shadow 放行的 `PDP_STRICTER` DENY）；明确哪些路由在 M1 必须 `enforced=true`。
5. **补登记 `ACX-B-M1.SEQUENCE` / `ACX-B-M1.VERIFY` 独立任务记录**
   - 由 Manager 建立正式子任务记录并关联本 QA 报告与后续修复证据，全部强制项 DONE 后才能申请 M1 复审。

### B. 必须由 Owner 明确裁定的范围问题（QA / Worker 不代签）

1. **`package_release` 独立 approve 及后续状态转移（§6.4）**
   - 选项 A（纳入 M1）：接入 SEC 审批消费 + `rbr.release.approve` PDP + 租户边界，并补齐 `/reject`、`/canary`、`/rollout`、`/activate` 等端点的认证与授权。
   - 选项 B（显式排除/隔离）：通过 Task Order / ADR 明确将旧 `package-releases` 写面排除出 M1、归入 M2（Release 四段），并在 M1 期间限制或禁用其跨租户/无审批调用。
2. **6 个内置资产类型的 `requiresApproval=false` 默认值（§6.5）**
   - 需明确 M1 是仅要求“受控发布机制可用”（已用自定义 `requiresApproval=true` 类型证明），还是要求内置 `skill`/`tool`/`ontology`/`knowledge`/`context`/`mcp-server` 默认开启 SEC 发布审批；最迟须在 M2 六类资产矩阵（`ACX-A-TYPE-*`）前冻结。
3. **本地守卫 `decisionId` 是否可作为排障字段保留（§6.1）**
   - 若 Owner 不接受修复建议 A.1，必须书面确认同时接受“R1-05 字面要求偏离”与“跨租户/不存在 404 字段差异导致的存在性侧信道”。QA 建议仍按 A.1 移除。
4. **M1 对全局 `AUTHZ_PEP_MODE=shadow` 的接受口径**
   - 当前仅资产子资源路由自行强制 PDP（`enforced=true`），SEC 审批与部分 Studio 路由 PEP 处于 shadow。需 Architect/Owner 确认 M1 是否接受 handler 级强制 + shadow 观测，或要求相关路由切至 `enforce`。

## 7. PR diff 与 GitHub CI 状态（任务点 7）

- **PR diff 纯净**：`8c6eac4..f9b2881` 共 2 个 commit（`f7e646f`、`f9b2881`），仅新增 `.tasks/in-progress/GAPA-R1-05/` 下 **23 个文件**（验证脚本、JSON 证据、`delivery.md`、`m1-joint-gate.md`），**0 行产品代码、0 行数据库迁移、0 行生产配置改动**。`git diff --check` 退出码 0。
- **GitHub regression = NOT RUN（非代码失败，也非通过）**：经 `gh` 只读核实：
  - `f7e646f`：push run `48707318168`（job `149721666346`）、PR run `48707349092`（job `149721771221`）；
  - HEAD `f9b2881`：run `48707472144`（job `149722190435`）、`48707478270`（job `149722209165`）。
  - 四次运行均为 2–3 秒 `failure`，`steps: []`，GitHub 注解原文：`"The job was not started because recent account payments have failed or your spending limit needs to be increased."` 确属账户计费/额度问题，单列为 **NOT RUN**。
- **不在本证据范围内的项**：B-1 新 24h 观测（NOT RUN）、AC7/AC8、真实 QMS/ERP 联调、S4 场景验收、生产部署与生产准入（NOT ADMITTED）。

## 8. 证据与脚本需修正的具体清单（CONDITIONAL PASS 的条件）

1. **修正 §6.1 影响描述**：将“不泄露对象是否存在”修正为“`code`/`message` 相同，但 `decisionId` 字段有无不同，构成存在性侧信道”（见 §3）。
2. **修正 Decision 计数口径**：`m1-joint-gate.md` §3 的 `PERMIT 347 / DENY 241` 应标注为“LAB 库全表累计（含本次运行前 436 条历史记录）”；单次 `m1-full-run` 增量为 **92 PERMIT / 60 DENY（152 条）**，并区分资产子资源强制路径（92 PERMIT / 2 DENY）与 shadow 路由 PEP（58 DENY，含 SEC 审批人 `PDP_STRICTER`）。
3. **修正 PDP down 覆盖描述**：`m1-joint-gate.md` §3 的“asset 读均返回 503”应限定为已接 PDP 的子资源读（如 `/drafts`）；`GET /api/v1/assets/:id` 未接 PDP，断库时仍返回 200。
4. **修复 `start-lab.ps1` 两处复现/卫生隐患**：
   - `start-lab.ps1:146` 将未脱敏的 `$envInfo`（含明文 `jwtSecret`）直接写入仓库 `.tasks/in-progress/GAPA-R1-05/evidence/lab-env.json`。当前提交的是经 `start-gov.mjs:85` 脱敏后的版本，未泄密，但应修复脚本先脱敏再写证据目录，避免后续复跑误提交密钥。
   - `start-lab.ps1` 未设置 `SEC_APPROVAL_WITHDRAW_ENABLED=true`（仅 `start-gov.mjs:36` 设置）。复现时必须按 `delivery.md` 先跑 `start-lab.ps1` 再跑 `start-gov.mjs`，否则 S6 的“撤销后消费被拒”会因撤回开关默认关闭而失败。

---

**签署边界**：本报告仅对 PR #48 HEAD `f9b2881` 的验证脚本、证据真实性与 M1 门状态提供独立 QA / 见证意见。未执行 commit/push/合并，不授权 M2 开工，不构成生产准入。
