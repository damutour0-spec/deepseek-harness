# GAPA-R1-04 PackageRelease 独立批准

基线 `090f6468e907941c873610d2304b490d5f77e879`。本切片把 `package_release` 的 approve 和后续状态转移接到真实认证、租户边界和已注册 PDP Action，并让 approve 消费一张绑定到该 Release 的 SEC 审批。本切片不等于 M1 通过。Kimi 独立 QA 尚未开始。没有合并，没有启动 RS、M2 或生产。

未改 Action Registry 源和快照，未改 `pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、delivery/session-api、node-agent，未改生产 env、DB、Secret、`AUTHZ_PEP_MODE` 或 Gate。AssetVersion 受控发布、R1-04 重放与再批准、`requiresApproval=false` 默认值均未改语义。

## 状态机与端点

既有转移不变。`APPROVED` / `REJECTED` 只从 `PENDING_APPROVAL`。`CANARY` 只从 `APPROVED`。`ONLINE_EVALUATING` 从 `CANARY` 或 `ROLLOUT`。`ROLLOUT` 只从 `ONLINE_EVALUATING`。`ACTIVE` 只从 `ROLLOUT`。`PAUSED` 从 `CANARY` / `ONLINE_EVALUATING` / `ROLLOUT`，并记下 `paused_from_status`。`RESUME` 回到暂停前的状态。`SUPERSEDED` 只从 `ACTIVE`。非法转移仍是 409 `RELEASE_INVALID_TRANSITION`。未批准的 Release 不能进入后续状态。

租户取 `package_release → build_artifact → role_package → role_definition.tenant_id`。`package_release` 没有 `tenant_id` 列。

| 端点 | Action | SEC |
| --- | --- | --- |
| `POST /api/v1/package-releases/:id/approve` | `rbr.release.approve` | 消费一张真实审批 |
| `POST /api/v1/package-releases/:id/reject` | `rbr.release.approve` | 不消费。拒绝是同一动作的负向结果 |
| `POST .../canary` | `rbr.release.start` | 不另做四眼 |
| `POST .../rollout` | `rbr.release.execute` | 不另做四眼 |
| `POST .../pause` | `rbr.release.pause` | 不另做四眼 |
| `POST .../resume` | `rbr.release.resume` | 不另做四眼 |
| `POST .../online-evaluate` | 无合适已注册 Action | 失败关闭 |
| `POST .../activate` | 无合适已注册 Action | 失败关闭 |
| `POST .../supersede` | 无合适已注册 Action | 失败关闭 |

`rbr.artifact.activate` 属于 BuildArtifact，没有拿来给 PackageRelease 使用。没有自行新增平行名单。`AUTH_DISABLED=true` 仍走原来的隔离开发路径（approve 的 `approved_by` 为 `dev`，不消费 SEC），生产配置继续禁止该模式。`phase2-ontology-delivery` 依赖这条路径，断言没有放宽。

认证打开时：

- 未认证 401 `AUTHENTICATED_APPROVER_REQUIRED`，不写 Decision。
- 不存在与跨租户都是 404 `RELEASE_NOT_FOUND`，响应体相同，响应里没有 `decisionId`。跨租户在 PDP 有结果时仍写入 `authorization_decisions`。
- 同租户 PDP DENY 是 403 `ACTION_DENIED`，响应带 `decisionId`。允许和拒绝都写审计。拒绝没有有效副作用。
- 未注册动作：同租户 403 `ACTION_NOT_REGISTERED`，不写 PDP Decision；跨租户仍是 404。
- PDP 不可达或 Decision 落库失败是 503，失败关闭，不批准。

因此在补上已注册动作之前，API 不能把 Release 送到 `ONLINE_EVALUATING` 或 `ACTIVE`。rollout 的正向用例先用 SQL 把状态写成 `ONLINE_EVALUATING`，再走 `rbr.release.execute`。

## SEC 消费

优先复用 R1-04 的消费机制，新增 `consumeApprovalForPackageRelease`。不登记新的 approval kind。绑定读 payload 的 `action`、`resource`、`packageReleaseId`、`contentDigest`。payload 里如果带了非空 `assetVersionId`，返回 `APPROVAL_TARGET_UNBOUND`，不把 package id 写进 `consumed_asset_version_id`。不回退读取 grant 自己的 `releaseId` / `releaseContentDigest`。

消费核对 Tenant、Action、Resource、PackageRelease ID、Digest、Approver、Status。四眼和职责分离沿用 `requiredApproverCountOf` 与 `sodPrincipalsOf`。过期、撤销、未批准、自批、四眼不足都拒绝。调用方可选的 `approverId` 必须是已记录的 APPROVE 主体，否则 409 `APPROVAL_APPROVER_MISMATCH`。Release 上的 `approved_by` 是执行消费的操作者；SEC 审批人记在 `consumed_approver_id`。

同一 Release、同一 Digest、同一张已消费审批再次调用返回已有行，`idempotentReplay=true`，不再签名、不再写 Outbox。另一张审批对已经 `APPROVED` 的 Release 是 409 `PACKAGE_RELEASE_REPLAY_MISMATCH`，该审批保持 `APPROVED` 且未消费。同一张审批不能再批准另一个 Release，后者保持 `PENDING_APPROVAL`，错误是 `APPROVAL_ALREADY_CONSUMED`。

事务顺序：锁定 Release，回放检查，确认 `PENDING_APPROVAL`，评估门，消费，签名，转到 `APPROVED`，允许审计，`releases.approved` Outbox，提交。签名失败（缺少 `RELEASE_SIGNING_PRIVATE_KEY`）抛 503 `RELEASE_SIGNING_KEY_REQUIRED`，整笔回滚：没有 `APPROVED`，审批回到未消费，没有有效 `approval.consumed.v1`。产品代码不把 `CONSUMED` 改回 `APPROVED`。

资产消费路径只加了一条拒绝：已经写入 `consumed_package_release_id` 的审批不能再被 `consumeApproval` 或 `consumeApprovalForAssetRelease` 当成资产或执行目标。资产的同目标回放条件不变。历史审批正文没有被改写。

## 迁移 v67

`governance/db/migration-v67-package-release-approval-consumption.sql`，登记在 v66 之后。只追加可空列 `consumed_package_release_id`，并替换同名 CHECK `approvals_consumption_target_chk`。三种合法状态：两个目标 id 都为空且消费列为空；只有资产 id；只有发布 id。两个 id 不能同时有值。没有 `DO` 块，没有历史 `UPDATE`。

全新库按 v66 再 v67 迁移。不要改 v66。已经存在发布消费行的库如果重放旧的 v66 `VALIDATE`，窄约束会失败；支持的路径是空库顺序迁移。回滚是停止新的发布消费，不要把已消费行改回 `APPROVED`，也不要删除已经发生的审计。

## 测试

环境：WSL2 `SUSE-Linux-Enterprise-15-SP6`，ext4 `/home/c1test/m1-pkgrel`，用户 `c1test`，`LANG` / `LC_ALL=en_US.UTF-8`，Node `v24.19.0`（`/tmp/node-v24.19.0-linux-x64`）。定向用例用 `embedded-postgres`。全量套件的 `DATABASE_URL` 指向本卡一次性 `postgres:16`（容器 `m1-pkgrel-pg`，从 WSL 经 `172.20.208.1:15447` 连接，库 `mfg_pkgrel`，用户 `mfg`）。这是全新空库。没有连接 `deploy-postgres-1`（5432）、`c1rb-drill-postgres-1`（15432）或 `b1rb-drill-postgres-1`（15433）。测试结束后删除该容器。

`governance/test/package-release-sec-auth.test.mjs` 用 `describe` 的 `concurrency: 1`。8 个用例全部通过：

- 映射动作已注册；`online-evaluate` / `activate` / `supersede` 没有对应动作。
- v67 列可空；同时写入两个目标 id 被 CHECK 拒绝，审批保持未消费。
- 未认证、缺失、跨租户 viewer、同租户无权限、显式 DENY、PDP 故障、Decision 落库失败都拒绝，Release 仍是 `PENDING_APPROVAL`，审批未消费。
- 四眼成功：`APPROVED`，签名 `ed25519:`，`consumed_package_release_id` 有值，`consumed_asset_version_id` 与 `action_execution_id` 为空，各一条 Outbox。再次调用回放且不重复写。资产消费与执行消费都是 409。
- 假 id、缺 `approvalId`、错租户、错 Digest、错 Release、错 Action、错 Resource、用 `assetVersionId` 伪造、过期、撤销、四眼不足、自批、`approverId` 不匹配。负向都不留下 `APPROVED` 或有效 Outbox。
- 同一审批不能批准第二个 Release。已批准后再用另一张审批是 `PACKAGE_RELEASE_REPLAY_MISMATCH`。直接并发消费只有一个成功。同一 HTTP 并发批准一个回放。
- 消费之后签名失败整笔回滚。
- reject / canary / rollout / pause / resume 的认证、租户、PDP 与前置状态。activate、online-evaluate、supersede 同租户 403 `ACTION_NOT_REGISTERED`，状态不变；跨租户 activate 是 404。

```sh
npm run build
# tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs
# exit 0

node --import tsx --test --test-concurrency=1 test/package-release-sec-auth.test.mjs
# 8 pass / 0 fail / 0 skipped / 0 todo

DATABASE_URL=postgres://mfg:mfg@172.20.208.1:15447/mfg_pkgrel \
  npm test
# node --import tsx --test test/*.test.mjs
# 1794 pass / 0 fail / 0 skipped / 0 todo
# duration_ms 389502.565342
```

| 树 | 文件 | 测 | 通过 | 失败 |
| --- | ---: | ---: | ---: | ---: |
| R1-04 `86e02d1` | 179 | 1786 | 1786 | 0 |
| 本次 | 180 | 1794 | 1794 | 0 |

相对 1786/1786/0 新增 8 个用例，全部通过，没有新增失败。失败项清单为空。`git diff --check` 无输出。断言没有删除、跳过或放宽。

## 未覆盖

- `POST /api/v1/package-releases` 创建，以及 GET 列表和详情，本切片没有加认证或租户边界。
- `online-evaluate`、`activate`、`supersede` 保持失败关闭，直到 Registry 任务登记合适的 PackageRelease Action。当前 API 到不了 `ACTIVE`。
- 没有为 reject、canary、rollout、pause、resume 发明新的四眼。
- 没有改 M2、生产准入、真实 QMS/ERP 或 B-1 观测。GitHub regression 不在本卡实测范围内；账户 spending limit 导致的 NOT RUN 不能当成通过。
- 本切片不等于 M1 通过。

## 回滚

停止调用新的发布消费。不要把 `CONSUMED` 改回 `APPROVED`，不要清空已经写入的 `consumed_package_release_id` 来伪装未消费。v67 是追加列；在没有发布消费行时可以停用新代码。已经有发布消费行的库不要重放 v66 的窄 CHECK。
