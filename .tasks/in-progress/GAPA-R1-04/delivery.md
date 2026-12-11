# GAPA-R1-04 交付记录

日期：2026-12-11。基线：主线 `355ba0cf6e4f14ebaac98e61547102dd7a2965e1`（PR #46 已合并）。
分支：`damutour0-spec/r1-04-sec-consumption`。PR：[#47](https://github.com/damutour0-spec/deepseek-harness/pull/47)，base `feat/eaagp001-ontology-skill`。
实现提交：`092d3d04777685b9b6794a4a073bb636438e5549`。文档提交：`12dd0824f54ff5aa9732d27e9209fe857ab54357`。C-1/C-2 修复：`1ee01bd85069384d795464cd16cd666c5c25015c`。
C-3 周期修复与本记录同一提交。QA 复验时的 head 以 PR #47 为准。
Requirement：REQ-SEC-004。本记录不是 M1 验收。**R1-04 完成不等于 M1 通过。生产 NOT ADMITTED。**

## 结论

受控审批和受控发布不再把非空 `approvalId` 当成通过。A 侧只在 SEC 消费成功之后，才写现有的生命周期投影和既有发布事实。消费是 SEC 行上的条件更新，不是 A 侧查询，也不是本地字符串。

已经处于受控目标状态时，不再看见事件就直接返回。`/lifecycle` 和既有 `/publish` 在任何新消费之前使用同一套重放判定。对得上原始事实才回放第一次结果；对不上就 409 或 404，新审批保持 `APPROVED`，`consumed_at` 为空。

同一审批、同一版本、同一 Digest（动作、资源、租户也相同）再次消费返回第一次结果，不写第二次审计、outbox 或 Release。同一审批用于另一个 Digest 或版本时冲突，条件更新加行锁下只有一个成功。过期、撤销、主体/租户/动作/资源/版本/Digest 不符、假 approvalId、四眼不足、申请人自批都拒绝，并且不留下可被下游引用的有效 Release、APPROVED/PUBLISHED 投影或半截事实。

四眼人数和申请人独立性沿用现有 SEC 规则，在消费时按决策行复核，没有放宽。没有新增审批种类，没有实现 grantId/revocationEpoch，没有改 GAPC-P0-05 Decision 形状，没有做 R1-05、ACX-B-M1 或 M2，没有处理 item 41 的 legacy connector/modeling 既有风险。

未修改 `governance/src/pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、`delivery/session-api.ts`、`node-agent/node-agent.mjs`、`node-agent/session-client.mjs`，也没有改生产 env、数据库、Secret、`AUTHZ_PEP_MODE` 或现网 Gate。RS-4/RS-5 重叠文件本任务没有触碰，也没有触发它们。

## 状态机

消费仍使用既有 `approvals.status='CONSUMED'` 和 `consumed_at`。v66 只追加消费目标，不改历史审批正文，也不把 ActionExecution 的 `action_execution_id` 语义改掉。

可消费：行真实存在，调用方能看见该租户，请求租户等于 `approvals.tenant_id`，状态为 `APPROVED`，`expires_at` 为空或晚于现在，未撤销，`consumed_at` 为空，payload 与 `payload_hash` 一致，payload 绑定了 action、resource、assetVersionId、contentDigest，且这四项与本次请求一致。四眼按 `requiredApproverCountOf` 复核：去掉与申请人或既有 SoD 主体相同的决策后，不同审批人数必须达到要求。点名的 `approverId` 必须是这些审批人之一。

成功转换：`SELECT … FOR UPDATE` 之后

```sql
UPDATE approvals
   SET status='CONSUMED', consumed_at=$2,
       consumed_asset_version_id=$3, consumed_digest=$4,
       consumed_action=$5, consumed_resource=$6, consumed_approver_id=$7,
       updated_at=$2
 WHERE id=$1 AND status='APPROVED' AND consumed_at IS NULL
```

`consumed_approver_id` 是去重后的非 SoD 审批人 id，按小写 `localeCompare` 排序再用逗号连接。成功路径在同一事务写 `authz_log` 允许（reason `APPROVAL_CONSUMED`）和 outbox `approval.consumed.v1`。

幂等：已经消费，且版本、Digest、动作、资源、租户都与第一次相同，返回第一次结果，`idempotentReplay=true`，不再写审计或 outbox，也不再检查过期。

冲突：该行已经有 `consumed_at`、消费目标或 `CONSUMED`，但目标不同，返回 409 `APPROVAL_ALREADY_CONSUMED`。并发时后到的事务堵在 `FOR UPDATE` 上，先提交的条件更新成功，后提交的更新匹配 0 行或以已消费目标冲突。ActionExecution 的 `consumeApproval` 若看到 `consumed_asset_version_id`，同样 409，避免把资产消费当成执行回放。

拒绝且不改审批行：假 id 或调用方不在该租户为 404 `APPROVAL_NOT_FOUND`；租户可见但请求租户不同为 409 `APPROVAL_TENANT_MISMATCH`；过期为 409 `APPROVAL_EXPIRED`（不把行写成 `EXPIRED`）；撤销为 409 `APPROVAL_REVOKED`；未批准为 409 `APPROVAL_NOT_APPROVED`；payload 与 hash 不符为 409 `APPROVAL_PAYLOAD_MISMATCH`；缺绑定为 409 `APPROVAL_TARGET_UNBOUND`；动作/资源/版本/Digest 不符分别为 `APPROVAL_ACTION_MISMATCH`、`APPROVAL_RESOURCE_MISMATCH`、`APPROVAL_VERSION_MISMATCH`、`APPROVAL_DIGEST_MISMATCH`；四眼人数不足为 409 `APPROVAL_SECOND_APPROVER_REQUIRED`；审批人点名不在记录中为 409 `APPROVAL_APPROVER_MISMATCH`；申请人或 SoD 主体出现在批准决策里为 403 `APPROVAL_SOD_VIOLATION`。

## 迁移

`governance/db/migration-v66-sec-approval-consumption.sql`，登记在 `governance/db/migrations.mjs` 的 v65 之后。

追加可空列：`consumed_asset_version_id`、`consumed_digest`、`consumed_action`、`consumed_resource`、`consumed_approver_id`。`consumed_at` 仍是 v34 的列。CHECK `approvals_consumption_target_chk` 要求版本、Digest、动作、资源要么全空要么全非空；`consumed_approver_id` 不在这个 CHECK 里。约束先 `NOT VALID` 再 `VALIDATE`。部分索引 `approvals_consumed_version_digest_idx`。语句可重放（`IF NOT EXISTS` / `DROP CONSTRAINT IF EXISTS`），注释按仓库 runner 去掉，按分号切分，没有 DO 块，没有 UPDATE 历史审批正文。

## 接口与事务

`consumeApprovalForAssetRelease(tx, ctx, input)` 必须由调用方在自己的事务里调用。它核对 Approval ID、Tenant、Action、Resource、AssetVersion、Digest、Approver、Status。允许审计用调用方事务；拒绝审计用 `ctx.auditPool` 自动提交，所以业务回滚后拒绝审计还在。Decision 标识沿用 `localGuardDecision`（`dec_local_…`，policy `asset-local-scope-guard-v1`），不调用 `pdp.ts`，不伪造 Human 或审批。

资产侧 `transitionAssetVersionLifecycle`：目标 `APPROVED` 一律消费，动作 `ast.version.approve`。目标 `PUBLISHED` 只在 `asset_type.lifecycle_policy.requiresApproval === true` 时消费，动作 `ast.version.publish`。v53/v58 种子类型该标志为 false，既有“无 approvalId 也可发布”的测试保持原行为。消费失败抛出带 `auditDenial` 的资产错误，事务回滚，`recordLifecycleEvent` 不会执行。权限在事务和重放之前：生命周期走 `requireAssetPermission`（MAINTAIN，human），发布路由走既有 `authorizeSubresource`。早退不能绕过这两次核对。`APPROVED` 只写版本上的 `approval_id` 和生命周期投影，不把 `asset_definition` 标成 active，不写 `current_version`，不插入 `package_release`。

既有 `POST /api/v1/assets/:id/versions/:version/publish`：类型不要求审批时仍走原来的 `asset_definition` 更新；类型要求审批时缺少 approvalId 返回 409 `ASSET_APPROVAL_REQUIRED`，否则 `publishConsumingApproval` 复用下面的重放判定。首次发布仍在同一事务里先消费，再写现有 EVALUATED（仅从 FROZEN 观察）和 PUBLISHED 投影。写入失败整笔回滚，不把 `CONSUMED` 改回 `APPROVED`。没有第二套 Release 模型。`package_release` 的 approve 路径没有改。

### 受控目标的重放契约

适用于 `APPROVED`，以及 `requiresApproval === true` 的 `PUBLISHED`。免审批类型、`FROZEN` / `EVALUATED` / `DEPRECATED`，以及不要求审批的 `PUBLISHED`，仍按原规则：已有目标事件就回放，没有事件才采纳。不把“已经处于目标状态”本身当成受控回放。

两条路径都先取该版本、该目标状态**当前这一轮**的事件：`occurred_at DESC, created_at DESC, event_id DESC` 的第一条，也就是最新一次进入该状态的迁移。不是全历史最早的一条。`PUBLISHED` 不能退回再进入，所以最新一条仍是唯一一条，原有单周期行为不变。再次 `APPROVED` 绑到当前这一轮的事件和审批。同一时间戳下按 `created_at`、`event_id` 降序，重复读取结果稳定。查询在调用方事务内执行，版本行先 `FOR UPDATE`，并发迁移排队后只能看见已提交的当前轮次。没有这条事件时按首次写入处理，受控目标仍先消费再写。有事件且版本已经处于该状态时：

- 合法重放：事件上的 `approval_id` 和 `content_digest` 都非空，请求的 approvalId、版本、Digest、目标状态与该事件一致，并且调用方给出的 idempotency key 等于事件的 key，或者调用方没有给 key。返回第一次结果，`idempotentReplay=true`，不消费、不写第二个事件、不写第二条 `approval.consumed.v1`。原始审批之后过期也不重新进入消费，所以过期不破坏这次回放。
- 未给 key 的特殊情况要写明：状态已经到达目标之后，生命周期接口的默认 key 会从 `from->target` 变成 `adopt:target`。不能用这把新默认 key 否定同一次事实。一旦调用方显式给了另一把 key，就不是回放。
- 同键异载荷：给出的 key 等于原始事件 key，但 approvalId 或 Digest 不同，返回 409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`，不消费。
- 同一张原始审批但显式换一把 key：同样 409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`。不写第二个事件，也不再消费。key 是事实身份的一部分，新 key 不是一次新发布。
- 另一张调用方看得见的审批，key 不同且 Digest 仍一致：409 `ASSET_LIFECYCLE_REPLAY_MISMATCH`。该审批保持 `APPROVED`，`consumed_at` 为空，没有 `approval.consumed.v1`，没有新的生命周期事件或新投影。
- 另一张看得见的审批但 key 相同，或 Digest 对不上：409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`，同样不消费。
- 审批不存在，或调用方的租户看不见：404 `APPROVAL_NOT_FOUND`。假 id 即使带上原始 key 也是 404，不先报同键冲突。
- 原始事件缺少 `approval_id` 或 Digest，无法证明匹配：409 `ASSET_LIFECYCLE_REPLAY_MISMATCH`，不消费。

发布路由不接受调用方另给 key。它的固定键是 `asset-lifecycle:publish:{versionId}:{digest}`，判定时始终当作“调用方提供了这把键”。因此只有这把键和原始审批、版本、Digest 一起对上才回放。生命周期接口用另一把键写成的 PUBLISHED，在发布路由上是 409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`，不写第二个事件，也不把已消费的审批再消费一次。观察器只在 2xx 之后用同一把发布键补记；冲突响应不会再记一条无审批的 PUBLISHED。观察器自己不带 approvalId，所以同一把键、同一版本、同一目标状态仍按已有事实回放，不会因为事件上已经有审批而被当成冲突。

### 生命周期轮次与默认幂等键

`APPROVED -> EVALUATED -> APPROVED` 仍是合法迁移，本卡不禁用这条路径。第一轮没有该目标状态的事件时，默认键保持 `asset-lifecycle:{versionId}:{from}->{target}`。调用方没给 key、状态已经是目标时，仍用 `adopt:{target}`，并且按当前轮次的审批绑定回放，不要求这把 adopt 键等于当初写入的键。

退回 `EVALUATED` 后再批准是新轮次。默认键在原有 `from->target` 后面加上锁定行当时的 `lifecycle_revision`（`asset_version.lifecycle_revision`，v38 已有，默认 1，每次真实状态变化 +1），形如 `asset-lifecycle:{versionId}:EVALUATED->APPROVED:rev:{revision}`。因此不会因为 `(versionId, toState)` 相同就命中第一轮事件。调用方显式给的 key 不改写。同一轮的重复请求在状态已经到达之后按当前事件回放，不二次消费。换审批、版本或 Digest 的新请求不会被旧键当成成功回放。

`recordLifecycleEvent` 命中同一把键时，版本或目标状态不同，或者请求带了不同的 approvalId、不同的 Digest、不同的来源状态，都返回 409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`。这发生在消费之后、同一事务之内，整笔回滚。新审批保持 `APPROVED`，`consumed_at` 为空，没有 `approval.consumed.v1`，也没有新投影。不把 `CONSUMED` 改回 `APPROVED`。

## 测试

环境：WSL2 `SUSE-Linux-Enterprise-15-SP6`，ext4 `/home/c1test`，用户 `c1test`，`LANG/LC_ALL=en_US.UTF-8`，Node `v24.19.0`。定向用例用 `embedded-postgres`。全量套件的 `DATABASE_URL` 指向本卡一次性 `postgres:16`（容器 `r104-c3-pg`，从 WSL 经宿主 `10.255.255.254:15446` 连接，库 `mfg_c3`，用户 `mfg`）。这是全新空库。没有连接 B-1 lab、QA 或其它既有容器。测试结束后删除该容器。

前一版把“定向回归与全量共用同一 `mfg` 库时 U-11 挂住”写成 WSL2 localhostForwarding。QA 更正：那不是 WSL 转发，也不是产品缺陷。`task-run-artifact-u11.test.mjs` 在已经有 `role.u11` 的非空库上触发 `23505` 唯一键冲突，`before()` 在 `client.end()` 之前抛错，`after()` 只关 `app` 和 `pool`，泄漏的 client 让子进程退不出去。全新空库上全量可以通过。本版按这个原因使用空库 `mfg_c3`。

本文件 `governance/test/sec-approval-asset-consumption.test.mjs` 用 `describe` 的 `concurrency: 1` 串行。断言没有放宽，也没有删除或跳过既有断言。原 11 个用例仍覆盖成功、同键重复、冲突载荷、过期、撤销、并发消费，以及租户/动作/资源/版本/Digest 不符、非空假 approvalId、四眼不足、申请人自批。

本次新增 12 个用例，把 QA 探针固化进仓库：

- 已 `APPROVED` 再带假 id，以及第二张合法审批。跨租户调用先 404 `ASSET_NOT_FOUND`，不是 200 回放。
- 已 `PUBLISHED` 再带假 id，以及第二张合法审批。
- 发布路由上的同事实回放、假 id、第二张合法审批。第二张审批保持 `APPROVED`。
- 同键同载荷回放；原始审批后来过期，同事实仍返回第一次结果。
- 同键异载荷 409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`。
- 同一原始审批换一把显式 key，409，不写第二个事件。
- 生命周期写成的发布事实，不能用发布路由的另一把键再记一次。
- 消费成功后生命周期写入冲突，整笔回滚。审批回到 `APPROVED`，`consumed_at` 为空，没有允许审计，没有 `approval.consumed.v1`。产品代码不把 `CONSUMED` 改回 `APPROVED`。
- `APPROVAL_APPROVER_MISMATCH`、`APPROVAL_PAYLOAD_MISMATCH`、`APPROVAL_TARGET_UNBOUND` 直接断言。
- 原始事件没有审批绑定时，不能当成合法重放。

本轮再增加 4 个用例，覆盖 C-3：

- 默认键完成 A1 批准，第一轮不带 key 的回放仍是 200；退回 `EVALUATED` 后用 A2 再批准，写出第二条 APPROVED 事件，`approval_id` 为 A2，A2 只消费一次。之后 A2 不带 key 回放 200，旧 A1 回放 409，没有新事件。
- 显式新键 k2 再批准成功。A2 带 k2 或不带 key 都 200 且不重复消费。旧 A1 回放 409，无新副作用。
- 再次批准如果显式命中上一轮的键，而审批不同，返回 409 并整笔回滚。另有一条 Digest 不同的同键冲突，同样回滚，审批保持 `APPROVED`、`consumed_at` 为空。
- 并发再批准只有一个 200。败者 409，保持 `APPROVED`，两条审批合计只有一条 `approval.consumed.v1`。

负向用例核对没有新消费、没有新的目标事件、没有新的 `approval.consumed.v1`，定义状态、`current_version` 和生命周期投影也不出现新的有效副作用。定向回归另跑了 `asset-v2-lifecycle.test.mjs` 与 `asset-version-lifecycle.test.mjs`，18/18 通过，免审批发布的幂等回放仍在。消费文件 27/27 通过。

```sh
npm run build
# tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs
# exit 0

DATABASE_URL=postgres://mfg:mfg@10.255.255.254:15446/mfg_c3 \
  npm test
# node --import tsx --test test/*.test.mjs
# 1786 pass / 0 fail / 0 skipped / 0 todo
# duration_ms 169458.132044
```

| 树 | 文件 | 测 | 通过 | 失败 |
| --- | ---: | ---: | ---: | ---: |
| 基线 `355ba0cf` | 178 | 1759 | 1759 | 0 |
| PR #47 初版 `12dd082` | 179 | 1770 | 1770 | 0 |
| C-1/C-2 `1ee01bd` | 179 | 1782 | 1782 | 0 |
| 本次 | 179 | 1786 | 1786 | 0 |

相对 `1ee01bd` 的 1782/1782/0 新增 4 个用例，全部通过，没有新增失败。失败项清单为空。`git diff --check` 无输出。同一次全量里曾有 4 个 `sec-approvals-auth-disabled` 失败，原因是 embedded-postgres 端口已被占用，与本改动无关；上面的 1786 是空库重跑的结果。

GitHub regression 仍是 **NOT RUN**。run `48690134798`（job `149663096704`）、`48690126118`（job `149663065987`）、以及 QA 在 `1ee01bd` 上看到的 `48696065974`（job `149683407553`）、`48696056262`（job `149683374748`）都是 steps=[]、runner_id=0，注解为账户付款失败或需要提高 spending limit，作业没有启动。这不是代码通过，也不是代码失败。真实 QMS/ERP、生产部署和 B-1 观测不在本卡范围。

## C-1 / C-2 行为

| 请求 | `/lifecycle` | 既有 `/publish` |
| --- | --- | --- |
| 同原始审批、同版本、同 Digest，且 key 相同或调用方没给 key | 200，`idempotentReplay=true`，不二次消费 | 固定发布键与原始事件键一致时同样 200 回放 |
| 同原始审批，但是另一把显式 key | 409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`，不写第二个事件 | 生命周期用别的键写成的 PUBLISHED，在这条路由上同样 409 |
| 假 approvalId | 404 `APPROVAL_NOT_FOUND` | 404 `APPROVAL_NOT_FOUND` |
| 第二张合法审批 | 无自定义键时 409 `ASSET_LIFECYCLE_REPLAY_MISMATCH`；带上原始键时 409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT` | 409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT` |
| 新审批结果 | 保持 `APPROVED`，`consumed_at` 为空，无 `approval.consumed.v1`，无新事件和新投影 | 相同 |

跨租户调用在重放之前被拒绝。原始事件证明不了审批绑定时返回 409 `ASSET_LIFECYCLE_REPLAY_MISMATCH`，不消费。

## C-3 再批准周期

| 请求 | 结果 |
| --- | --- |
| 第一轮 A1 不带 key 再提交 | 200 回放，不二次消费 |
| 退回 `EVALUATED` 后，默认键用 A2 再批准 | 200，新事件 E2，`approval_id=A2`，A2 只消费一次 |
| E2 写成之后，A2 不带 key，或带写入时的 k2 | 200 回放，不重复消费 |
| E2 写成之后回放旧 A1 | 409 `ASSET_LIFECYCLE_REPLAY_MISMATCH`，无新事件、无新 Outbox |
| 新轮次显式使用上一轮的键，审批或 Digest 不同 | 409 `ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`，整笔回滚，新审批保持 `APPROVED` |
| 两张审批并发再批准 | 一个 200，一个 409；只有胜者消费 |

## 未覆盖

- grantId、revocationEpoch。
- GAPC-P0-05 Decision 形状。
- R1-05、ACX-B-M1、M2。它们仍按各自依赖，不因本切片完成而视为通过。
- item 41 的 legacy connector / modeling 既有风险。
- 不要求审批的类型，其既有发布路径保持原更新，本卡不把它们改成强制消费。
- `package_release` 的独立 approve 路径没有接入这次消费。
- 生产库没有执行这条迁移。生产 **NOT ADMITTED**。

## 回滚

回滚只停止新的消费转换，并暂停受控发布。不要把已消费审批改回未消费来“释放”。纠正用追加反向记录。误拒的合法发布向前修，不能恢复“非空 approvalId 即通过”。

v66 是只追加的可空列和约束。回滚代码时不需要 DELETE 历史审批正文。已写成 `CONSUMED` 的行保持已消费。
