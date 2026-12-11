# A/C 后续三项设计提案（2026-12-11）

状态：**设计提案，待 owner 审批。** 本文不实现、不合并、不连接生产、不切换 `AUTHZ_PEP_MODE` / `MARKET_*`、不跑迁移。

调研基线（只读，工作区分支未切过去）：

| 线 | 提交 | 含义 |
| --- | --- | --- |
| 主线 `feat/eaagp001-ontology-skill` | `b11f31298587cfb8a16773a3137fbcb890ee0cf1` | PR #52 合并点。历史包含 `6f888a206833229fef112b2a36d8f0c89e30b80f`（PR #55） |
| PR #52 实现头 | `5705994abf32793a61ea7c193672a30a90b93fba` | 空租户平台 admin 在 Manifest / 子资源上仍租户无关 |
| PR #51（仍 OPEN，未进主线） | `9db85511d13b21aa87866d11a58d924f32eaf2e5` | PackageRelease approve 的 E0 过渡消费 |

#52 交付记录已把本文三项标成后续：`GET /lifecycle` 未接 PDP；`authorizeSubresource` 只把 Decision **落库**改到对象租户，求值 scope 未改；空租户 admin 的收紧另开卡。#51 交付记录写明专用 PackageRelease SEC kind 必须替代 `market-agent-grant`，本轮未登记。

生产仍是 **NOT ADMITTED**。完成其中任何一项都不等于 M1 通过。

---

## 1. GET `/api/v1/asset-versions/:versionId/lifecycle` 接入 PDP

### 现状

路由在 `governance/src/asset-lifecycle.ts`：`registerAssetLifecycleRoutes` 同时注册 GET 与 POST。

POST `transitionAssetVersionLifecycle`（#52 已接）顺序是：

1. `assertRegisteredSubresourceAction`，未登记在读对象之前 403 `ACTION_NOT_REGISTERED`。
2. 版本不存在 → 404 `ASSET_VERSION_NOT_FOUND`。
3. `authorizeSubresource`：真实 `evaluateDecision`，允许与拒绝都写 `authorization_decisions`，审计写 `asset_audit_event`，`decision_id` 配对。
4. 同租户 PDP 拒绝 → 403 `ACTION_DENIED` 并返回 `decisionId`。跨租户 → 404 `ASSET_NOT_FOUND`，正文不返回 `decisionId`，库内仍有 DENY。
5. 再进入原事务（锁行、状态机、SEC 消费）。PDP 不可达 → 503，无业务副作用。

GET `getAssetVersionLifecycle` 仍停在 #52 之前的读门：

1. `loadLifecycleContext` 失败 → 404 `ASSET_VERSION_NOT_FOUND`（带 `auditDenial` 素材，**不写** `authorization_decisions`）。
2. `requireAssetPermission`，`level: 'VIEW'`，`action: 'ast.version.read'`。
3. 该函数走 `assetTenantScope`：`tenantIds` 为空（含平台 admin）直接 403 `TENANT_MEMBERSHIP_REQUIRED`；资产租户不在成员集合 → 404 `ASSET_NOT_FOUND`；显式 DENY 或等级不足 → 403 `ASSET_PERMISSION_DENIED`。
4. 通过后返回状态投影和 `asset_lifecycle_event` 历史。没有 `evaluateDecision`，没有 `authorization_decisions` 行。

GET 不走 ShareGrant。跨租户即使持有 `ast.version.read` 共享，也看不到生命周期。事件里可以带审批原因，比版本元数据更敏感。

空租户 admin 在子资源草稿读（`authorizeSubresource`）上是 200，在本 GET 上是 403。两条读路径口径已经分裂。

`ast.version.read` 已是注册表 canonical 动作（R1）。POST 按目标状态使用 `ast.version.freeze` / `evaluate` / `approve` / `publish` / `deprecate`，没有 `ast.version.transition`，也没有单独的 lifecycle 读动作。

### 风险

- 只读仍泄露治理事实（当前状态、迁移历史、审批原因）。未接 PDP 等于这条读没有策略版本、没有 Decision 证据，和 #52 对写路径的要求不一致。
- 版本不存在是 `ASSET_VERSION_NOT_FOUND`，空成员资格是 `TENANT_MEMBERSHIP_REQUIRED`。调用方用不同 id 可以区分「没有这行」和「有这行但我没有租户」。POST 也保留「版本不存在」与「资产不可见」两种 404 码，#52 明确未合并这两种正文。
- 若 GET 直接复用今天的 `authorizeSubresource`，会同时继承两件 #52 残留：求值仍用调用方 `selectedTenantId`；空租户 admin 会被视为租户无关从而从 403 变成 200。先接 PDP、后收紧 admin，会把例外扩大到生命周期历史。

### 方案选项

| 选项 | 做法 | 结果 |
|---|---|---|
| A | 继续只做 `requireAssetPermission` | 与「只读也要治理」冲突，否决 |
| B | 复用 `ast.version.read`，经统一后的对象级守卫调用 `evaluateDecision`，`effect: 'read'`，`permissionLevel: 'VIEW'`，不传 `shareAction` | 沿用路由上已声明的动作；策略已允许读版本的主体可以读生命周期；共享授权仍然打不开这条 GET |
| C | 新登记 `ast.version.lifecycle.read`，再接 PDP | 可以把生命周期历史从普通版本读里拆出。在策略落地前，已能读版本的主体会变成 403 `NO_MATCHING_POLICY` |

404 / 403 投影（B 与 C 共用）：

| 情况 | HTTP | 库 |
|---|---|---|
| 未认证 | 401 | 无 Decision |
| 动作未登记（仅 C，或别名歧义） | 403 `ACTION_NOT_REGISTERED`，读对象之前 | 无 `authorization_decisions` |
| 版本 id 不存在 | 404 `ASSET_VERSION_NOT_FOUND` | 无 Decision |
| 版本在、调用方不是对象租户成员（含空 `tenantIds` 的非 admin） | 404 `ASSET_NOT_FOUND`，响应无 `decisionId` | DENY Decision + DENY 审计，`tenant_id` 为对象租户 |
| 同租户，PDP 拒绝 | 403 `ACTION_DENIED`，响应带 `decisionId` | DENY 配对 |
| 同租户，PDP 允许但 AssetPermission 不足或显式 DENY | 403 `ASSET_PERMISSION_DENIED`，响应带 `decisionId` | PDP 行仍是本次求值结果；审计 DENY |
| PDP 存储不可达 | 503 `AUTHORIZATION_UNAVAILABLE` | 无 Decision、无新事件 |
| 同租户允许 | 200，正文为现有 `versionLifecycleView` | PERMIT 与 `SUCCEEDED` 审计配对 |

成功审计：GET 今天不写业务审计。接入后由对象级守卫写一条 `SUCCEEDED`（与草稿读一致）。GET 不写生命周期事件，不改投影。

`AUTH_DISABLED=true` 保持现有开发放行，不伪造 Decision。生产配置继续禁止该模式。

### 推荐

采用 **B**。动作保持 `ast.version.read`，资源 `asset-version:<versionId>`，路由模板 `/api/v1/asset-versions/:versionId/lifecycle`。判定顺序对齐 POST：先注册表，再确认版本行，再 PDP，再租户可见性，再 `VIEW`。不把 ShareGrant 接到这条 GET。

求值 scope 使用第 3 节的统一规则（成员则按**对象租户**求值），避免把「只改落库租户」的缺口再复制一次。

与第 3 节的顺序：

- owner 若在同一窗口批准收紧空租户 admin：先合收紧，再接 GET。GET 自然不再对 `tenantIds: []` 的 admin 放行。
- owner 若暂缓收紧：GET 仍接 PDP，但**不调用** `isLegacyEmptyTenantPlatformAdmin`。空租户 admin 在本路由保持失败关闭（404 投影），子资源上的历史例外不扩散到生命周期历史。

跨租户继续 404，同租户拒绝继续 403。版本不存在与资产不可见的两种 404 码先与 POST 保持一致；合并成同一个公开码单独立项，避免这条 GET 和 POST 再次分裂。

### 需要 owner 决策的点

1. 动作用现有 `ast.version.read`（推荐），还是新登记 `ast.version.lifecycle.read` 并先补策略。
2. 空租户 admin：随第 3 节一并收紧，还是本路由单独失败关闭、其他子资源继续例外。
3. 是否在本卡把「版本不存在」和「资产不可见」收成同一个 404 正文。推荐本卡不收，与 POST 对齐。
4. 成功 GET 是否写 `SUCCEEDED` 审计。推荐写，与其他子资源读一致。

### 实施步骤与测试计划

依赖：第 3 节的求值 scope 统一先落地（或 GET 在本路由内联同一规则）。不改 `pdp.ts`、`pep.ts`、状态机、SEC 消费、POST 事务。

步骤：

1. `getAssetVersionLifecycle` 在 `requireAssetPermission` 之前改为对象级 PDP 守卫；`auditSuccess` 保持默认 true。
2. 保留 `loadLifecycleContext` 的缺失版本 404，发生在求值之前。
3. 补 `governance/test` 用例（可并入 `m1-r1-manifest-lifecycle-pdp` 同风格的新文件），然后跑生命周期与子资源相关回归。全量 governance 测试用一次性库，不碰 B-1 / QA / 生产。

测试：

- 同租户允许：200；`authorization_decisions` 与 `asset_audit_event` 按 `decision_id` 成对；两边 `tenant_id` 都是对象租户；`decision` 为 PERMIT。事件条数与 `lifecycle_state` 不变。
- 主体属于对象租户、默认租户是另一个：求值 `data_scope` 命中对象租户策略才 PERMIT；只允许默认租户的策略必须 DENY。落库租户仍是对象租户。
- 同租户策略 DENY：403 `ACTION_DENIED`，带 `decisionId`，DENY 配对，正文无事件列表。
- 同租户显式 `VIEW` DENY：403 `ASSET_PERMISSION_DENIED`，即使策略 PERMIT。
- 他租户成员、空租户非 admin：404 `ASSET_NOT_FOUND`，响应无 `decisionId`，库内 DENY；与不存在版本的码仍是 `ASSET_VERSION_NOT_FOUND`（若 owner 未要求合并）。
- 持有跨租户 `ast.version.read` ShareGrant：仍 404，不返回事件。
- 不存在的版本：404 `ASSET_VERSION_NOT_FOUND`，`authorization_decisions` 不新增。
- 策略存储失败：503，无 Decision，无新事件。
- 重复 GET：不增加 `asset_lifecycle_event`。

### 影响面

`governance/src/asset-lifecycle.ts`，以及第 3 节会碰到的 `subresource-boundary.ts`。测试新增。不改 Action 注册表（选项 B）。不改生产配置，不切 PEP。客户端：同租户缺策略的调用会从 200 变为 403，这是本卡的预期治理结果，上线前要有对应 allow 策略。

---

## 2. 专用 PackageRelease SEC kind

### 现状

主线 `b11f3129` **没有** PackageRelease 消费。`APPROVAL_KIND` 仍是五个市场 kind：`market-listing-review`、`market-agent-grant`、`market-automation-subscribe`、`market-grant-bulk-revoke`、`market-install`。`approvals.approval_type` 的 CHECK 另含历史值 `action` / `release` / `break-glass`（共 8）。`createApproval` 对这三个历史值返回 `APPROVAL_KIND_UNKNOWN`。`SUBJECT_TYPE` 无 `PACKAGE_RELEASE`。

PR #51（未合并）在 `consumeApprovalForPackageRelease` 里把消费 kind **写死**为 `market-agent-grant`：

- `subjectType` = `USAGE_GRANT`，`subjectRef` 必须像 `agr.*`，审批角色 `mkt-grant-approver`，`decideAction` = `mkt.grant.approve`，四眼人数 2。
- 消费绑定读 payload 的 `action`、`resource`、`packageReleaseId`、`contentDigest`。
- grant schema（`validateGrantPayload`）要求的是 `releaseId` 与 `releaseContentDigest`，还要求 listing、岗位、能力等 Grant 字段。消费路径**不**核对这两个 grant 字段是否等于 `packageReleaseId` / `contentDigest`。
- payload 里非空 `assetVersionId` → 409 `APPROVAL_TARGET_UNBOUND`。
- 其他 kind 即使 APPROVED 且带齐 package 字段，也是 409 `APPROVAL_KIND_MISMATCH`（`9db8551`）。
- 同一审批、同一 Release、同一 digest、同一动作与资源再次调用走回放，不第二次签名、不第二封 Outbox。
- approve 的 PDP 动作是 `rbr.release.approve`。`approved_by` 是执行消费的操作者；SEC 审批人在 `consumed_approver_id`。
- 迁移 `migration-v67-package-release-approval-consumption.sql` 只追加可空列 `consumed_package_release_id`，并让资产目标与发布目标互斥。不改历史 payload。
- `online-evaluate` / `activate` / `supersede` 仍失败关闭。reject / canary / rollout / pause / resume 有 PDP，没有第二套四眼。
- 通用 `consumeApproval` 只在行上**已经**写了 `consumed_package_release_id` 之后拒绝执行回放。仍为 APPROVED、尚未被发布路径消费的审批，仍可被执行消费收成 `action_execution_id`。#51 把这件事标成另列加固。

Kimi 对 #51 的结论是 E0 / 实验室增量，不是 M1 生产审批契约。

### 风险

- 审批人在 SEC 上看到的是 Grant 提案（listing、岗位、能力），不是这条 PackageRelease。`releaseId` 与 `packageReleaseId` 可以不一致而仍被消费。
- `mkt-grant-approver` 可以批准发布。市场授权审批与发布审批是两个职责。
- 历史 CHECK 值 `release` 不是注册 kind。若直接拿它当专用 kind，`createApproval` 会 400，库约束与代码注册表会再次分叉。
- 若新 kind 仍能被通用 `consumeApproval` 在 APPROVED 时吃掉，专用 kind 挡不住「审批被别的机制用掉，发布路径再也配不上」。

### 方案选项

| 选项 | 做法 | 结果 |
|---|---|---|
| A | 继续消费 `market-agent-grant`，在消费时额外断言 `releaseId === packageReleaseId` 且 `releaseContentDigest === contentDigest` | 字段能对上，审批人角色、subjectRef `agr.*`、Grant 必填字段都还在。不作为生产契约 |
| B | 新登记 kind，硬切换。在途的 grant 审批不能再批准 PackageRelease | E0 从未作为生产契约。不回写历史行。实验室里未消费的 E0 单作废 |
| C | 新 kind 与 grant 双读一段时间，grant 仅当两个摘要字段一致时仍可消费 | 延长 E0，两套 payload 同时有效，审计要解释为什么 Grant 批准了发布 |

Kind 形态（B 与 C 的新 kind 相同）：

| 项 | 建议值 |
|---|---|
| kind | `package-release-approve` |
| status | `REGISTERED` |
| schemaVersion | `eaagp.package-release-approval/v1` |
| subjectType | 新增 `PACKAGE_RELEASE` |
| subjectRef | 等于 `package_release.id`。默认 id 是 `rel.${Date.now()}`，调用方也可传入 `b.id`。模式覆盖现有 id 字符集，不使用 `agr.` |
| decideAction | 新 canonical `rbr.release.approval.decide`（与 `mkt.grant.approve` 并列，不复用） |
| approverRoles | 新角色 `rbr-release-approver`。平台 `admin` 仍可批，沿用 Q-01：SoD 与租户对 admin 同样生效 |
| requiredApproverCount | `SEC_APPROVAL_FOUR_EYES_COUNT`（2）。不提供把人数降到 1 的环境变量 |
| activationOnApprove | `N/A`。生效就是发布路径上的消费与状态迁移，不走市场 `ACTIVATION_PENDING` |
| mismatchCode | `APPROVAL_PAYLOAD_MISMATCH` |

Payload 只接受发布字段，校验器拒绝缺字段；不要求、也不读取 `releaseId` / `releaseContentDigest`：

| 字段 | 规则 |
|---|---|
| `schemaVersion` | 必须为 `eaagp.package-release-approval/v1` |
| `tenantId` | 非空，消费时等于 `package_release` 的属主租户 |
| `packageReleaseId` | 非空，消费时等于该行 `id` |
| `contentDigest` | digest，消费时等于该行 `content_digest` |
| `action` | 必须为 `rbr.release.approve` |
| `resource` | 必须为 `packageReleaseResource(id)` 的同一字符串 |

`assetVersionId`、`releaseId`、`releaseContentDigest` 出现且非空 → 创建时 `APPROVAL_PAYLOAD_INVALID`。这样不能把 Grant 正文塞进新 kind，也不能把资产审批正文塞进来。

消费与回放（改 `PACKAGE_RELEASE_CONSUMPTION_KIND` 指向新 kind，保留 #51 的事务边界）：

- kind 不符 → 409 `APPROVAL_KIND_MISMATCH`。`market-agent-grant` 即使带了 `packageReleaseId` / `contentDigest` 也拒绝。
- 同一审批、同一 release、同一 digest、同一 action/resource/tenant，且 `consumed_asset_version_id` 为空 → 回放第一次结果，不第二次签名、不第二封 `releases.approved`。
- digest、release、租户、动作、资源任一不同，或行已被资产消费 → 409，发布行保持 `PENDING_APPROVAL`。
- 过期、撤销、未批准、自批、四眼不足、点名的 `approverId` 不在 APPROVE 主体中：保持 #51 的错误码。
- 通用 `consumeApproval` 在状态仍为 APPROVED 时，若 `approval_type` 是 `package-release-approve`，直接 409，不写 `action_execution_id`。

### 推荐

采用 **B**。前提是 #51 先合并（或本卡显式堆在 #51 头上一起合），因为 v67 列和 `consumeApprovalForPackageRelease` 不在主线。

不把历史 `release` CHECK 值提升为注册 kind。不在消费端把 `releaseId` 映射成 `packageReleaseId`。不改 reject / canary / rollout / pause / resume 的四眼。不改 `online-evaluate` / `activate` / `supersede` 的失败关闭。

同一实现里补上通用 `consumeApproval` 对新 kind 的 APPROVED 拒绝。#51 留下的 grant 洞：本卡一并拒绝「kind 为 `market-agent-grant` 且 payload 带非空 `packageReleaseId`」的执行消费，避免 E0 单在切换前被执行路径吃掉。若 owner 要把这句留到加固卡，新 kind 的拒绝仍然留在本卡。

### 需要 owner 决策的点

1. 确认 kind 名 `package-release-approve`、角色 `rbr-release-approver`、动作 `rbr.release.approval.decide`、`activationOnApprove = N/A`。
2. 确认硬切换（推荐），不设 grant 双读窗口。
3. 通用 `consumeApproval` 是否在本卡同时堵住带 `packageReleaseId` 的在途 grant。
4. `subjectRef` 模式：只接受 `rel.*`，还是接受今天 `POST /package-releases` 允许的调用方自定义 id。推荐与创建接口接受的 id 同一字符集，避免旧行无法开审批。
5. #51 未合并时，本卡是等 #51 合并后再开实现，还是叠在 `9db8551` 上作为一个 PR。推荐等 #51 合并，避免两套消费语义并行评审。

### 实施步骤与测试计划

1. 扩展 `APPROVAL_KIND`、`SUBJECT_TYPE`、`APPROVAL_KINDS` 与 payload 校验。同步 `APPROVAL_TYPE_DB_VALUES`。
2. 新迁移（v67 之后）：放宽 `approvals_approval_type_chk` 与 `approvals_subject_type_chk`，`NOT VALID` 再 `VALIDATE`。不 `UPDATE` 历史审批。回滚是停止再创建该 kind，不把已消费行改回 `APPROVED`。
3. `sec-approvals-migration.test.mjs` 里写死的 8 个 `approval_type` 期望改为 9，并加上新 `subject_type`。
4. Action Registry 登记 `rbr.release.approval.decide`，走现有生成脚本，不手改快照。
5. `PACKAGE_RELEASE_CONSUMPTION_KIND` 改为新 kind。`consumeApproval` 增加 APPROVED 态的 kind 拒绝。
6. 角色只在审批决策路径识别。不改全局 PDP，不把 `mkt-grant-approver` 自动映射过来。

测试（#51 已有负向矩阵上追加，不删断言）：

- 新 kind、两名不同的 `rbr-release-approver`、都不是申请人：发布变为 `APPROVED`，`consumed_package_release_id` 有值，`consumed_asset_version_id` 与 `action_execution_id` 为空。再次调用回放。
- `market-agent-grant`（含伪造的 `packageReleaseId` / `contentDigest`，以及 `releaseId` 碰巧相同）→ 409 `APPROVAL_KIND_MISMATCH`，发布仍 `PENDING_APPROVAL`。
- 资产 kind / 带 `assetVersionId` / `releaseId` 与 `packageReleaseId` 不一致的正文 → 创建 400 或消费 409，不写消费列。
- 错租户、错 digest、错 release、错 action、错 resource、过期、撤销、单人批准、自批、错误 `approverId`：发布行不变，无新的成功 Outbox。
- 四眼的第二票来自申请人：SoD 拒绝。
- 通用 `consumeApproval` 对仍为 APPROVED 的新 kind：409，`action_execution_id` 仍为空，发布路径之后仍能消费。
- 已按发布消费的行，再用执行 id 调用 `consumeApproval`：409。
- `mkt-grant-approver` 不能决定新 kind（403）。`rbr-release-approver` 不能决定 `market-agent-grant`。
- CHECK 拒绝未登记的 type；历史 `action` / `release` / `break-glass` 仍可按旧测试写入，但 `createApproval` 仍不接受它们。

### 影响面

`sec-approval-kinds.ts`、`sec-approvals.ts`、一条 expand-only 迁移、迁移测试期望、Action Registry 与生成快照、PackageRelease 测试。市场 grant 的创建与激活路径保持原 schema。无生产数据迁移。已签发的 E0 实验室审批在硬切换后不能批准发布，需要按新 kind 重开。`POST/GET /api/v1/package-releases` 仍然没有认证与 PDP，那是另一张卡，不塞进本 kind。

---

## 3. admin `tenantIds: []` 收紧，以及 #52 的求值口径

### 现状

`buildPrincipal`（`pdp.ts`）对带 `tenantIds` 数组、且解析后没有任何租户的人类主体清空角色（EAAGP-003 S1）。不带 `tenantIds` 字段的旧上下文不清空。

#52 在两条新路径把 `admin` 补回去，并视为租户无关（`5705994`，交付记录写明 owner 要求本切片保留）：

- `governance/src/assets/subresource-boundary.ts`：`isLegacyEmptyTenantPlatformAdmin` / `principalRetainingLegacyPlatformAdmin`。
- `governance/src/assets/release-manifest-authz.ts`：同一补回。Manifest 的同租户判断是 `auth.roles` 含 `admin` **或** 成员集合包含对象租户。因此**任何**带 admin 角色的人，即使 `tenantIds` 只有别的租户，也能看 Manifest。子资源更紧：有成员资格的 admin 只看成员集合；只有显式 `tenantIds: []` 的 admin 才租户无关。

子资源上的 AssetPermission：空租户 admin 不走 `requireAssetPermission`（那会先 403 `TENANT_MEMBERSHIP_REQUIRED`），改走 `resolveAssetPermission`。admin 默认 MAINTAIN，显式 DENY 在 `decisionFromRows` 里优先。这条 DENY / 写路径**没有**空租户 admin 的测试。现有测试只锁了空租户 admin 的草稿 GET 200，以及非 admin 空租户、跨租户、只属于其他租户的 admin 为 404。

求值与落库（#52 条件修复 `5d14c68` 的原文：求值范围不变，只改落库）：

| 路径 | `evaluateDecision` 的 `selectedTenantId` / `scope` | `authorization_decisions.tenant_id` |
|---|---|---|
| ReleaseManifest | 成员包含对象租户时用**对象租户**，否则用调用方 `selectedTenantId` | 对象租户（`scopedPrincipal`） |
| 子资源 `authorizeSubresource` | **始终**调用方 `selectedTenantId` | 对象租户 |

策略匹配是 `data_scope IS NULL OR data_scope = '*' OR data_scope = $scope`。子资源因此会出现：调用方同时属于 tenant-a 与 tenant-b，默认租户是 tenant-b，对象在 tenant-a 时，按 tenant-b 的 scope 求值，证据却记在 tenant-a。只允许 tenant-a 的策略会错过；只拒绝 tenant-b 的策略会打到 tenant-a 的对象上。`resourceDigest` 里的 `selectedTenantId` 与落库 `tenant_id` 也不一致。Manifest 在「调用方是对象租户成员」时已经按对象租户求值，两条路径不一致。

列表：`assetTenantScope` 对空 `tenantIds` 的人类直接 403 `TENANT_MEMBERSHIP_REQUIRED`，不区分 admin。`queryCatalog` 的 SQL 只保留 `tenant_id` 在成员集合内，或有效 ShareGrant（`ast.version.read`）指向这些租户。空数组成员看不到其他租户的行。审计列表、ShareGrant 列表、版本列表同样先过 `assetTenantScope`。对象路由对空租户 admin 放行、列表路由拒绝，这是 #52 留下的分裂，不是列表漏过滤。

`membershipTenants` 来自已验证主体的 `tenantIds`。空数组表示身份侧没有租户成员行，不是「全部租户」的编码。

### 风险

- 空租户 admin 可以读、并且按默认 MAINTAIN 可以写任意租户的子资源与 Manifest，只要全局 admin allow 策略命中。显式 DENY 在代码里优先，但空租户 admin 的写与 DENY 没有回归锁，后续改动容易把 DENY 绕开。
- 子资源 Decision 的**结论**可能来自调用方默认租户的策略，**档案**写在对象租户。按对象租户复查审计会看成对象租户允许或拒绝，策略实际匹配的是另一个 scope。
- Manifest 对「带 admin 角色但成员在别的租户」比子资源更宽。收紧时如果只改 `tenantIds: []`，这个 Manifest 分支还会跨租户。
- 若为了和对象路由对齐，把列表改成空租户 admin 可见全部租户，会新开一块没有分页边界的跨租户读。现有列表是失败关闭，应保持。

### 方案选项

**求值 scope（与 admin 例外正交，可以先做）：**

| 选项 | 做法 |
|---|---|
| S1 | `authorizeSubresource` 与 Manifest 对齐：`principal.tenantIds` 包含对象租户时，`selectedTenantId` 与 `scope` 都用对象租户；否则用调用方已选租户。落库继续用对象租户。不改 `buildPrincipal`，不改 `pdp.ts` |
| S2 | 求值与落库都改回调用方默认租户 | 与 #52 已修的审计口径相反，否决 |
| S3 | 改 PDP，使 `data_scope` 忽略租户 | 扩大匹配面，否决 |

**空租户 admin：**

| 选项 | 做法 |
|---|---|
| T1 | 收紧。删除两条路径上的角色补回与租户无关分支。空 `tenantIds` 的 admin 与非 admin 一样：对象路由 404 投影，列表维持 403 `TENANT_MEMBERSHIP_REQUIRED`。有成员资格的 admin 只看成员集合。Manifest 改为与子资源相同：admin 角色本身不构成跨租户可见 |
| T2 | 保留 `tenantIds: []` 例外，只补测试：显式 DENY 与写（草稿更新、生命周期 POST）必须 403，全局 allow 不能压过 DENY。列表继续按成员过滤，不改成全租户可见 |
| T3 | 空数组成员表示全部租户，列表也放开 | 把「没有成员行」变成超级读，否决 |

身份迁移（仅 T1 需要，且在切代码之前）：

- 治理库没有「admin 等于所有租户」的成员表可一键回填。`tenantIds` 来自登录时的成员关系。
- 切代码前，为仍需操作的平台 admin 写入**明确的**租户成员，而不是插入「所有租户」通配。
- 没有成员行的 admin 在切换后不能读 Manifest、不能写子资源，直到成员关系发到令牌里。列表行为不变（本来就是 403）。
- 不改 `buildPrincipal` 的全局清角色规则，市场与其他 PDP 调用点保持「无租户则无角色」。
- 无 schema 迁移。回滚是恢复补回函数，不改历史 Decision。

### 推荐

1. **先做 S1。** 这是 #52「只统一了落库 `tenant_id`」的直接补齐。Manifest 已是这个求值规则，子资源跟上。空租户 admin 的 `selectedTenantId` 为 null，scope 为空，只能命中 `data_scope` 为 NULL 或 `*` 的策略；S1 不扩大这一点。
2. **admin 语义推荐 T1**，作为 owner 显式批准后的第二步。T2 只在 owner 要求继续兼容时采用，并且 T2 必须带上 DENY / 写测试，不能只保留读 200。
3. 列表维持成员过滤。T1 之后对象与列表都对空租户失败关闭，分裂消失。T2 之下分裂继续存在，并在交付记录里写明：例外只覆盖 Manifest 与子资源对象路由，不覆盖 `GET /api/v1/assets` 及其他列表。
4. GET lifecycle（第 1 节）使用 S1 之后的守卫。T1 未落地时，GET 不继承空租户例外。

显式 DENY / 写覆盖（T1 与 T2 都要，主体不同）：

| 用例 | T1 下的主体 | T2 下的主体 | 期望 |
|---|---|---|---|
| 显式 `VIEW` DENY 后读草稿 | 有对象租户成员的 admin | `tenantIds: []` 的 admin | 403 `ASSET_PERMISSION_DENIED`，审计 DENY |
| 显式 `EDIT` 或 `MAINTAIN` DENY 后写草稿 / POST lifecycle | 同上 | 同上 | 403，草稿与生命周期行不变 |
| 无 DENY 行时的写 | 有成员资格且 PDP allow | 空租户且全局 admin allow | T1：仅当成员包含对象租户才 200。T2：空租户 admin 200，他租户 admin 404 |
| 列表 `GET /api/v1/assets` | 空 `tenantIds` | 空 `tenantIds` | 两种方案都是 403 `TENANT_MEMBERSHIP_REQUIRED`，响应里没有其他租户的资产 id |

### 需要 owner 决策的点

1. 批准 T1（推荐）还是 T2。T3 不建议。
2. T1 的身份准备：哪些平台 admin 在切换前要有哪些租户成员。本文不代填成员。
3. Manifest 上「任意 admin 角色即可跨租户」是否与 `tenantIds: []` 一起收紧。推荐一起收紧，否则只删空数组例外后，带别的租户的 admin 仍能读全部 Manifest。
4. S1 是否与 T1 分两个 PR。推荐分拆：S1 是证据口径修复，可以先合；T1 等身份成员就绪再合。

### 实施步骤与测试计划

S1：

1. `authorizeSubresource` 的 `evaluateDecision` 入参改为与 `authorizeReleaseManifest` 相同的成员判断。`scopedPrincipal` 落库逻辑保持。
2. 不改策略表、不改 `buildPrincipal`。
3. 扩展 `m1-r1-tenant-subresource.test.mjs`：双租户主体，默认租户 tenant-b，对象在 tenant-a。
   - allow 的 `data_scope` 为 `tenant-a` → PERMIT，Decision 与审计的 `tenant_id` 都是 `tenant-a`。
   - 临时把该 allow 改成只匹配 `tenant-b` → 必须 DENY（证明求值不再用默认租户放行）。测完删掉夹具策略。
   - 反向：若有人把求值改回默认租户，第二条会误 PERMIT，第一条会误 DENY。

T1（owner 批准且成员就绪之后）：

1. 去掉两处 `principalRetainingLegacyPlatformAdmin` 的调用与 `legacyPlatformAdmin` 分支，使空数组成员走与非 admin 相同的 404 投影。
2. Manifest 的 `sameTenant` 改为成员集合包含对象租户。admin 角色只影响 PDP 主体与 AssetPermission 默认等级，不代替成员资格。
3. 更新 `skill-manifest.test.mjs`、`m1-r1-manifest-lifecycle-pdp.test.mjs`、`m1-r1-tenant-subresource.test.mjs` 里「空租户 admin 仍 200」的断言，改为 404，且响应无 `decisionId`。不通过删除用例来掩盖。
4. 加上表中的 DENY / 写 / 列表用例。
5. 相关文件回归后跑 governance 全量，一次性库。

T2（仅当 owner 拒绝 T1）：

1. 保留补回函数，不扩散到市场 PDP。
2. 补 DENY 与写用例，锁住 `resolveAssetPermission` 的显式 DENY 优先。
3. 列表用例断言空租户 admin 仍然 403，响应不含他租户资产。

### 影响面

S1：`subresource-boundary.ts` 与子资源测试。已有「默认租户不等于对象租户，但策略 `data_scope` 为空所以两边都 PERMIT」的用例应仍然通过。依赖租户 scope 的策略会改变子资源结论，这是修复。

T1：`subresource-boundary.ts`、`release-manifest-authz.ts`、上述三个测试文件。所有 `tenantIds: []` 的平台 admin 令牌失去 Manifest 与子资源访问，直到身份侧写入明确租户。列表、市场 PDP、`buildPrincipal` 全局规则不变。无数据库迁移，无生产变更。

---

## 建议落地顺序

1. S1 求值 scope 与落库租户对齐（第 3 节，小，可先评审）。
2. owner 选定 T1 或 T2。T1 等身份成员名单后再实现。
3. GET lifecycle 接 PDP（第 1 节）。T1 未落地时，本路由不继承空租户例外。
4. #51 合并之后再实现专用 kind（第 2 节）。kind 卡不与 PEP/MARKET 切换、不与生产迁移绑在一起。

三项都可以独立回滚：S1 与 GET 是代码回退；T1 是恢复例外函数；kind 是停止创建新 kind，已消费行保持 `CONSUMED`。
