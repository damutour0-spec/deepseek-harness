# GAPA-R1-04 交付记录

日期：2026-12-11。基线：主线 `355ba0cf6e4f14ebaac98e61547102dd7a2965e1`（PR #46 已合并）。
分支：`damutour0-spec/r1-04-sec-consumption`。PR：[#47](https://github.com/damutour0-spec/deepseek-harness/pull/47)，base `feat/eaagp001-ontology-skill`。
实现提交：`092d3d04777685b9b6794a4a073bb636438e5549`。
Requirement：REQ-SEC-004。本记录不是 M1 验收。**R1-04 完成不等于 M1 通过。生产 NOT ADMITTED。**

## 结论

受控审批和受控发布不再把非空 `approvalId` 当成通过。A 侧只在 SEC 消费成功之后，才写现有的生命周期投影和既有发布事实。消费是 SEC 行上的条件更新，不是 A 侧查询，也不是本地字符串。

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

资产侧 `transitionAssetVersionLifecycle`：目标 `APPROVED` 一律消费，动作 `ast.version.approve`。目标 `PUBLISHED` 只在 `asset_type.lifecycle_policy.requiresApproval === true` 时消费，动作 `ast.version.publish`。v53/v58 种子类型该标志为 false，既有“无 approvalId 也可发布”的测试保持原行为。消费失败抛出带 `auditDenial` 的资产错误，事务回滚，`recordLifecycleEvent` 不会执行。已经处于目标状态且已有生命周期事件时，仍在消费之前幂等返回。`APPROVED` 只写版本上的 `approval_id` 和生命周期投影，不把 `asset_definition` 标成 active，不写 `current_version`，不插入 `package_release`。

既有 `POST /api/v1/assets/:id/versions/:version/publish`：类型不要求审批时仍走原来的 `asset_definition` 更新；类型要求审批时缺少 approvalId 返回 409 `ASSET_APPROVAL_REQUIRED`，否则 `publishConsumingApproval` 在同一事务里先消费，再写现有 EVALUATED（仅从 FROZEN 观察）和 PUBLISHED 投影。没有第二套 Release 模型。`package_release` 的 approve 路径没有改。

## 测试

环境：WSL2 `SUSE-Linux-Enterprise-15-SP6`，ext4 `/home/c1test`，用户 `c1test`，`LANG/LC_ALL=en_US.UTF-8`，Node `v24.19.0`。数据库测试用 `embedded-postgres`。全量套件的 `DATABASE_URL` 指向本卡一次性 `postgres:16`（容器 `r104-wg-pg`，`127.0.0.1:15442`，用户 `mfg`）。没有连接 B-1 lab、QA 或其它既有容器。测试结束后删除该容器。

本文件 `governance/test/sec-approval-asset-consumption.test.mjs` 用 `describe` 的 `concurrency: 1` 串行，避免文件内并发消费用例和 pool max 6 互相占满连接。断言没有放宽。11 个用例覆盖：成功、同键重复、冲突载荷、过期、撤销、并发消费，以及租户/动作/资源/版本/Digest 不符、非空假 approvalId、四眼不足、申请人自批。

```sh
npm run build
# tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs
# exit 0

DATABASE_URL=postgres://mfg:mfg@127.0.0.1:15442/mfg \
  npm test
# node --import tsx --test test/*.test.mjs
# 1770 pass / 0 fail / 0 skipped / 0 todo
```

| 树 | 文件 | 测 | 通过 | 失败 |
| --- | ---: | ---: | ---: | ---: |
| 基线 `355ba0cf` | 178 | 1759 | 1759 | 0 |
| 本次 | 179 | 1770 | 1770 | 0 |

新增 11 个用例全部通过。没有删除、跳过或放宽既有断言。失败项清单为空。`git diff --check` 无输出。

GitHub regression 未执行，记为 **NOT RUN**。不写成代码失败，也不写成通过。真实 QMS/ERP、生产部署和 B-1 观测不在本卡范围。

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
