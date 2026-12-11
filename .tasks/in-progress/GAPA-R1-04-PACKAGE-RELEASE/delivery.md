# GAPA-R1-04 PackageRelease 独立批准

基线 `090f6468e907941c873610d2304b490d5f77e879`。本切片把 `package_release` 的 approve 以及 `reject` / `canary` / `rollout` / `pause` / `resume` 接到真实认证、属主租户和已注册 PDP Action，并让 approve 消费一张绑定到该 Release 的 SEC 审批。Kimi 对 PR #51 的独立 QA 是 CONDITIONAL PASS，只接受为 E0/实验室级增量。本修订只修正 Decision 租户归因并补上披露。没有合并。本切片不等于 M1 通过，生产 NOT ADMITTED。没有启动 RS 或 M2。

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

`online-evaluate`、`activate`、`supersede` 尚未授权完成。失败关闭只是在没有已注册 PackageRelease Action 时拒绝调用，不是这三步已经接上 PDP。当前 API 不能把 Release 送到 `ONLINE_EVALUATING` 或 `ACTIVE`。rollout 的正向用例先用 SQL 把状态写成 `ONLINE_EVALUATING`，再走 `rbr.release.execute`。不得把 `activate` 勾成完成，也不得把本切片说成全状态授权。

Decision 归因：求值和落库都使用 Release 的 `owner_tenant_id` 作为 `selectedTenantId` 与 `scope`。调用者 `tenantIds` 含属主租户、但 `defaultTenantId` 是另一个成员租户时，允许 Decision 的 `authorization_decisions.tenant_id` 和 `authz_log` 里的 `dataScope.tenantId` 仍是属主租户。成员校验没有放宽：不在 `tenantIds` 里的租户仍是 404，没有批准副作用。

## SEC 消费

优先复用 R1-04 的消费机制，新增 `consumeApprovalForPackageRelease`。本轮不登记新的 approval kind。绑定读 payload 的 `action`、`resource`、`packageReleaseId`、`contentDigest`。payload 里如果带了非空 `assetVersionId`，返回 `APPROVAL_TARGET_UNBOUND`，不把 package id 写进 `consumed_asset_version_id`。不回退读取 grant 自己的 `releaseId` / `releaseContentDigest`。

过渡限制，不是 M1 生产审批契约：当前 approve 消费的是既有 `market-agent-grant`。`subjectType` 为 `USAGE_GRANT`，`subjectRef` 形如 `agr.*`，审批角色是 `mkt-grant-approver`。该 kind 的 schema 仍要求 `releaseId` 与 `releaseContentDigest`，本消费路径不核对它们是否等于 `packageReleaseId` 与 `contentDigest`。审批人在 SEC 上看到的是 Grant 字段，不是 PackageRelease 专用字段。后续必须由专用 PackageRelease SEC kind 替代。本轮不新增该 kind。

消费核对 Tenant、Action、Resource、PackageRelease ID、Digest、Approver、Status。四眼和职责分离沿用 `requiredApproverCountOf` 与 `sodPrincipalsOf`。过期、撤销、未批准、自批、四眼不足都拒绝。调用方可选的 `approverId` 必须是已记录的 APPROVE 主体，否则 409 `APPROVAL_APPROVER_MISMATCH`。Release 上的 `approved_by` 是执行消费的操作者；SEC 审批人记在 `consumed_approver_id`。

同一 Release、同一 Digest、同一张已消费审批再次调用返回已有行，`idempotentReplay=true`，不再签名、不再写 Outbox。另一张审批对已经 `APPROVED` 的 Release 是 409 `PACKAGE_RELEASE_REPLAY_MISMATCH`，该审批保持 `APPROVED` 且未消费。同一张审批不能再批准另一个 Release，后者保持 `PENDING_APPROVAL`，错误是 `APPROVAL_ALREADY_CONSUMED`。

事务顺序：锁定 Release，回放检查，确认 `PENDING_APPROVAL`，评估门，消费，签名，转到 `APPROVED`，允许审计，`releases.approved` Outbox，提交。签名失败（缺少 `RELEASE_SIGNING_PRIVATE_KEY`）抛 503 `RELEASE_SIGNING_KEY_REQUIRED`，整笔回滚：没有 `APPROVED`，审批回到未消费，没有有效 `approval.consumed.v1`。产品代码不把 `CONSUMED` 改回 `APPROVED`。

资产消费路径只加了一条拒绝：已经写入 `consumed_package_release_id` 的审批不能再被 `consumeApproval` 或 `consumeApprovalForAssetRelease` 当成资产或执行目标。资产的同目标回放条件不变。历史审批正文没有被改写。

## 迁移 v67

`governance/db/migration-v67-package-release-approval-consumption.sql`，登记在 v66 之后。只追加可空列 `consumed_package_release_id`，并替换同名 CHECK `approvals_consumption_target_chk`。三种合法状态：两个目标 id 都为空且消费列为空；只有资产 id；只有发布 id。两个 id 不能同时有值。没有 `DO` 块，没有历史 `UPDATE`。

全新库按 v66 再 v67 迁移。不要改 v66。已经存在发布消费行的库如果重放旧的 v66 `VALIDATE`，窄约束会失败；支持的路径是空库顺序迁移。回滚是停止新的发布消费，不要把已消费行改回 `APPROVED`，也不要删除已经发生的审计。

## 测试

环境：WSL2 `SUSE-Linux-Enterprise-15-SP6`，ext4 `/home/c1test/m1-pkgrel`，用户 `c1test`，`LANG` / `LC_ALL=en_US.UTF-8`，Node `v24.19.0`（`/tmp/node-v24.19.0-linux-x64`）。定向用例用 `embedded-postgres`。本修订全量套件的 `DATABASE_URL` 指向一次性 `postgres:16`（容器 `m1-pr51-rev-pg`，从 WSL 经 `172.20.208.1:15448` 连接，库 `mfg_pr51_rev`，用户 `mfg`）。这是全新空库。没有连接 `deploy-postgres-1`（5432）、`c1rb-drill-postgres-1`（15432）、`b1rb-drill-postgres-1`（15433）或 QA 的 `pr51-qa-pg`（15449）。测试结束后删除该容器。

`governance/test/package-release-sec-auth.test.mjs` 用 `describe` 的 `concurrency: 1`。9 个用例全部通过。前 8 个保持原断言，第 9 个覆盖多租户归因：

- 映射动作已注册；`online-evaluate` / `activate` / `supersede` 没有对应动作。
- v67 列可空；同时写入两个目标 id 被 CHECK 拒绝，审批保持未消费。
- 未认证、缺失、跨租户 viewer、同租户无权限、显式 DENY、PDP 故障、Decision 落库失败都拒绝，Release 仍是 `PENDING_APPROVAL`，审批未消费。
- 四眼成功：`APPROVED`，签名 `ed25519:`，`consumed_package_release_id` 有值，`consumed_asset_version_id` 与 `action_execution_id` 为空，各一条 Outbox。再次调用回放且不重复写。资产消费与执行消费都是 409。
- 假 id、缺 `approvalId`、错租户、错 Digest、错 Release、错 Action、错 Resource、用 `assetVersionId` 伪造、过期、撤销、四眼不足、自批、`approverId` 不匹配。负向都不留下 `APPROVED` 或有效 Outbox。
- 同一审批不能批准第二个 Release。已批准后再用另一张审批是 `PACKAGE_RELEASE_REPLAY_MISMATCH`。直接并发消费只有一个成功。同一 HTTP 并发批准一个回放。
- 消费之后签名失败整笔回滚。
- reject / canary / rollout / pause / resume 的认证、租户、PDP 与前置状态。activate、online-evaluate、supersede 同租户 403 `ACTION_NOT_REGISTERED`，状态不变；跨租户 activate 是 404。这不是 activate 已授权。
- 用户 `tenantIds=['tenant-a','tenant-b']`、`defaultTenantId='tenant-b'` 批准 tenant-a Release：200 `APPROVED`，`authorization_decisions.tenant_id` 与允许审计的 `dataScope.tenantId` 都是 `tenant-a`。同一用户对 tenant-c 是 404，Release 仍为 `PENDING_APPROVAL`，审批未消费，没有 `releases.approved`。

```sh
npm run build
# tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs
# exit 0

node --import tsx --test --test-concurrency=1 test/package-release-sec-auth.test.mjs
# 9 pass / 0 fail / 0 skipped / 0 todo

# 相关回归 21 个文件：本文件、SEC 审批、资产消费、签名、Outbox、
# phase2 delivery、RBR、skill-manifest-pg、task-run-review、action registry
# 185 pass / 0 fail / 0 skipped / 0 todo
# duration_ms 61640.368095

DATABASE_URL=postgres://mfg:mfg@172.20.208.1:15448/mfg_pr51_rev \
  npm test
# node --import tsx --test test/*.test.mjs
# 1795 pass / 0 fail / 0 cancelled / 0 skipped / 0 todo
# duration_ms 334097.967407
```

| 树 | 文件 | 测 | 通过 | 失败 |
| --- | ---: | ---: | ---: | ---: |
| R1-04 `86e02d1` | 179 | 1786 | 1786 | 0 |
| PR #51 `d76c8d8` | 180 | 1794 | 1794 | 0 |
| 本修订 | 180 | 1795 | 1795 | 0 |

相对 1794/1794/0 新增 1 个用例，通过，没有新增失败。失败项清单为空。`git diff --check` 无输出。断言没有删除、跳过或放宽。

## GitHub CI

查询时间是本修订提交之前，对象是 `d76c8d8`。两次 regression 都已结束且失败，测试步骤没有执行，不能算通过。

- `push` run [`48741002650`](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48741002650)，job `149832973021`：`completed / failure`。`Set up job` 下载 `actions/setup-node` 超时。没有进入 Checkout，测试 NOT RUN。
- `pull_request` run [`48741045879`](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48741045879)，job `149833109497`：`completed / failure`。Checkout 失败，`git` 退出 128，`upload-pack: not our ref 4defa23e2978797a7af6edb81536b50a85eeb294`。Setup Node、安装依赖和 `Run complete regression` 都是 skipped。测试 NOT RUN。

本修订推送后新出现的 run 若仍是 queued、in_progress，或再次停在下载 action / Checkout，同样不能写成成功。本地 1795/1795/0 只证明这次 WSL 全量，不代替 GitHub CI。

## 未完成，不得勾成通过

这些都不是本修订要做的事，也没有做完。

- `online-evaluate`、`activate`、`supersede` 尚未授权完成。当前只是安全失败关闭（同租户 403 `ACTION_NOT_REGISTERED`，跨租户 404）。`activate` 没有完成。全状态授权没有完成。接到 `ACTIVE` 需要后续单独的 Action 注册与实现。
- `POST /api/v1/package-releases` 以及 GET 列表和详情仍无认证、无租户边界、无 PDP。`rbr.release.create` 与 `rbr.release.read` 已经在注册表里，这不是“没有 Action”。它们是 M1 后续的独立阻塞，本轮不改这两类路由。
- 通用 `consumeApproval` 仍可能把尚未消费、但 payload 已绑定 `packageReleaseId` 的审批收成执行目标。当前 `governance/src` 没有生产调用点，批准路径不会因此伪造 `APPROVED`，但这是另列的加固项。跨租户未注册动作不写拒绝审计、缺 `approvalId` 的 400 不写拒绝审计，也留在该加固项，本轮不改。
- 没有为 reject、canary、rollout、pause、resume 发明新的四眼。v67 与这五条已接路径的行为保持不变。
- 没有改 M2、生产准入、真实 QMS/ERP 或 B-1。生产库未执行 v67。生产 NOT ADMITTED。
- 本切片不等于 M1 通过。合并与否等待 Kimi 聚焦复验和 Owner 的增量决定。

## 回滚

停止调用新的发布消费。不要把 `CONSUMED` 改回 `APPROVED`，不要清空已经写入的 `consumed_package_release_id` 来伪装未消费。v67 是追加列；在没有发布消费行时可以停用新代码。已经有发布消费行的库不要重放 v66 的窄 CHECK。
