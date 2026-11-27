# Post-P1 执行证据：Q4 unlist 审计 + C1 岗位包（2026-11-27）

- 执行人：EAAGP 执行 Agent（Manager 授权；Human 已授权 Q4 受控自动开窗、C1 岗位包创建）
- 环境：治理面 `10.0.6.185`，容器 `deploy-governance-1` / `deploy-postgres-1`（库 `mfg_governance`，用户 `mfg`）
- 部署基线：`deploy-governance` 镜像创建于 `2026-11-27T12:13:05.504606118Z`（20:13 CST）；容器 `/app/dist/market/listing.js` 含 `mkt.listing.unlist` 的 `authz_log` 写入（`grep -c` = 2），对应当前仓库修复 `96d8b2b fix(p1-c5): Listing unlist 写 actor 审计`
- 范围：任务 1 = Q4（受控 Listing 窗口 + 发布 + 立即 unlist + `authz_log` 验证）；任务 2 = C1（`role.quality@1.0.0` 岗位包创建尝试）
- 不包含：D2/D3、生产准入、Grant/Session 创建、真实四眼审批、relist、节点操作

## 0. 结论摘要

| 任务 | 结果 | 关键证据 |
|---|---|---|
| Q4 unlist 审计 | **✅ 成功** | Listing `lst_f71e4078f08b46ae` 发布为 `PUBLISHED` 后立即 `UNLISTED`；`authz_log#1349` = `mkt.listing.unlist` / `00002018` / `market:listing:lst_f71e4078f08b46ae`；窗口已关，`.env.prod` sha 与备份**逐字节一致** |
| C1 岗位包 | **⚠️ BLOCKED** | `POST /api/v1/roles/role.quality/packages` → `409 ASSET_VERSION_NOT_PUBLISHED`：`knowledge.mfg-quality@1.0.0 must pass evaluation and be published before production composition`；未写 `role_package` 行 |
| 生产准入 | **未改变** | `PUBLISHED Listing=0`、`ACTIVE Grant=0`、`policy=0`；`check-market-integrity: OK` |

> 2026-11-27 21:00 CST 第二次复跑（Knowledge 评估门实现 + Q4 审批失效）见 **§3**；本表为首轮（20:49 CST）结论。

## 1. 任务 1：Q4 受控窗口与 unlist 审计

### 1.1 开窗前基线（2026-11-27 20:48:36 +08）

命令（治理面 `cocomao@10.0.6.185:/opt/eaagp/deploy`）：

```bash
date -Is
sha256sum .env.prod
grep -c '^MARKET_LISTING_ENABLED=' .env.prod
curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz
```

结果：

| 项 | 值 |
|---|---|
| 时间 | `2026-11-27T20:48:36+08:00`（`12:48:36Z`） |
| `.env.prod` 基线 sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` |
| `MARKET_LISTING_ENABLED` 行数 | `0`（初始关闭） |
| `healthz` | `200` |
| 同名 fixture Listing 数量 | `0` |
| 备份 | `/opt/eaagp/backups/env.prod.q4-unlist-20261127-204836`（sha 同基线） |

> 说明：P1-20 文档记录的旧基线 `ce03f489…` 是当时的快照，之后环境已发生多次合法变更；本次按“开窗前立即备份”的基线比较，不追溯旧 sha。

### 1.2 开窗

```bash
sudo cp -p .env.prod /opt/eaagp/backups/env.prod.q4-unlist-${STAMP}
sudo chown cocomao:cocomao /opt/eaagp/backups/env.prod.q4-unlist-${STAMP}
printf 'MARKET_LISTING_ENABLED=true\n' >> .env.prod
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-deps governance
# 等待 healthz
```

> 备注：`/opt/eaagp/backups` 为 root 所有；首次 `cp` 未加 `sudo` 返回 `Permission denied`，脚本 `set -e` 在追加 env 前退出，`.env.prod` 未被改动；加 `sudo` 后重做基线备份与开窗。

结果：

| 项 | 值 |
|---|---|
| 追加后 `.env.prod` sha256 | `2c3eb2e1c4e10a004e03f7037f09a7484a0097223ec08d13b7a540d0a872efb6` |
| 追加行 | 第 47 行 `MARKET_LISTING_ENABLED=true` |
| 重建范围 | 仅 `governance`（`--no-deps`） |
| `healthz` | `200`（约 3s 后就绪） |

### 1.3 临时测试审批人 seed

按既有受控做法临时创建测试审批人；**仅在窗口内使用，任务结束已删除**。

```sql
BEGIN;
INSERT INTO users (id,name,dept,status)
  VALUES ('test.approver.p1-20','P1-20 Test Approver','qa','active')
  ON CONFLICT (id) DO UPDATE SET status='active';
INSERT INTO user_tenants (user_id,tenant_id,is_default)
  VALUES ('test.approver.p1-20','tenant-a',true)
  ON CONFLICT (user_id,tenant_id) DO UPDATE SET is_default=true;
INSERT INTO role_assignment (user_id,role,tenant_id)
  VALUES ('test.approver.p1-20','mkt-listing-reviewer','tenant-a')
  ON CONFLICT DO NOTHING;
COMMIT;
```

结果：`users=1`、`user_tenants=1`、`role_assignment=1`；`tenant-a / is_default=t / mkt-listing-reviewer`。

### 1.4 Q4 API 全链（容器内，admin `00002018` + 临时审批人）

脚本：`deploy/post-p1-q4-unlist.mjs`（容器内 `/tmp/post-p1-q4-unlist.mjs`；JWT 运行期由 `JWT_SECRET` 生成，不落盘、不打印；claims `sub/iat/nbf/exp/iss=mfg-governance/aud=mfg-console`）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/market/listings`（title `TEST_FIXTURE_UNLIST_AUDIT`，tenant-a） | `201` | Listing `lst_f71e4078f08b46ae`，`DRAFT`，`lrev_001`，digest `sha256:d2b381ac…2ab876` |
| `POST /api/v1/market/listings/lst_f71e4078f08b46ae/revisions/lrev_001/submit`（If-Match=draft digest） | `202` | `IN_REVIEW`；审批 `apr.mwyz9v84.120d6ba5c556459c`；`market-listing-review` |
| `GET /api/v1/approvals/apr.mwyz9v84.120d6ba5c556459c` | `200` | `PENDING`；`payloadHashExpected=sha256:23f02311…8ae47a5` |
| `POST /api/v1/approvals/apr.mwyz9v84.120d6ba5c556459c/decision-nonce`（审批人） | `200` | nonce 签发（`expiresAt=2026-11-27T12:54:18.582Z`） |
| `POST /api/v1/approvals/apr.mwyz9v84.120d6ba5c556459c/decide`（`APPROVE`，expectedPayloadHash+nonce） | `200` | `APPROVED` / `activationState=ACTIVATION_PENDING`；申请人 `00002018` ≠ 审批人（SoD 生效） |
| `POST /api/v1/market/listings/lst_f71e4078f08b46ae/publish` | `200` | `PUBLISHED`；`lrev_002`；digest `sha256:d2b381ac…2ab876` |
| `POST /api/v1/market/listings/lst_f71e4078f08b46ae/unlist`（body `{tenantId:"tenant-a",reason:"TEST_FIXTURE_UNLIST_AUDIT"}`） | `200` | `UNLISTED`；`unlistReason=TEST_FIXTURE_UNLIST_AUDIT`；`unlistedAt=2026-11-27T12:49:18.662Z` |
| `GET /api/v1/market/listings/lst_f71e4078f08b46ae`（回读） | `200` | `UNLISTED` / `TEST_FIXTURE_UNLIST_AUDIT` |

Fixture 能力声明（最小）：

```json
{
  "skills": [], "tools": [], "contexts": [],
  "dataScopes": ["qms.quality.read"]
}
```

DB 复核（`market_listing_revision`）：

| 字段 | 值 |
|---|---|
| `revision_no` | `lrev_001`（`SUPERSEDED`）/ `lrev_002`（`SUBMITTED`，已知代码行为） |
| `capability_manifest` | `{"tools":[],"skills":[],"contexts":[],"dataScopes":["qms.quality.read"]}` |
| `data_scopes` | `["qms.quality.read"]` |
| `source_frozen` / `dependencies_closed` / `evaluation_status` | `t` / `t` / `PASSED` |
| `payload_hash`（lrev_002） | `sha256:23f02311869857a664f7f75f935a6dec668002e279d94ef3eb67c7f1e8ae47a5` |

> 过程说明：首轮脚本在 `GET approval` 使用了不存在的字段 `payloadHash` 而终止（Listing 已创建并提交，`IN_REVIEW`）；将字段修正为 `payloadHashExpected` 后，在同一 Listing/审批上续跑，未产生第二个 Listing。最终库内 `TEST_FIXTURE_UNLIST_AUDIT` 仅 1 行。

### 1.5 审计验证（核心验收项）

```sql
SELECT id,user_id,resource,action,data_scope,allowed,when_ts
  FROM authz_log
 WHERE action='mkt.listing.unlist'
   AND resource='market:listing:lst_f71e4078f08b46ae';
```

结果（`authz_log`）：

| id | user_id | resource | action | data_scope | allowed | when_ts |
|---|---|---|---|---|---|---|
| `1349` | `00002018` | `market:listing:lst_f71e4078f08b46ae` | `mkt.listing.unlist` | `{"reason":"LISTING_UNLISTED","unlistReason":"TEST_FIXTURE_UNLIST_AUDIT","listingId":"lst_f71e4078f08b46ae"}` | `t` | `2026-11-27 12:49:18.665068+00` |

同一 Listing 的发布审计（上下文）：

| id | user_id | action | allowed | when_ts |
|---|---|---|---|---|
| `1348` | `00002018` | `mkt.listing.publish` | `t` | `2026-11-27 12:49:18.638609+00` |

结论：

- ✅ `action='mkt.listing.unlist'`、`user_id='00002018'`、`resource='market:listing:<id>'` 三项**全部命中**。
- ✅ unlist 状态更新与 `authz_log` 写入由同一请求连续执行（两条 autocommit 语句；代码未包显式事务），时间差约 **23ms**（`unlisted_at=…662342` → `authz_log=…665068`），本次均成功。
- 本用例验收口径是 `authz_log`；该代码路径只写 `authz_log`，**未**写 `runtime_audit_event`，本文不将后者作为 unlist 断言。

### 1.6 立即关窗与 sha 复核

```bash
sed -i '/^MARKET_LISTING_ENABLED=/d' .env.prod
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-deps governance
# 等待 healthz
sha256sum .env.prod /opt/eaagp/backups/env.prod.q4-unlist-20261127-204836
```

结果：

| 项 | 值 |
|---|---|
| 删除后 `.env.prod` sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` |
| 备份 sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` |
| `SHA_MATCH` | `true`（逐字节一致） |
| `healthz` | `200` |
| 关窗时间 | `2026-11-27T20:49:27+08`（unlist 后约 9s） |
| 关窗后 Listing 状态 | `UNLISTED` / `TEST_FIXTURE_UNLIST_AUDIT` |
| `.env.prod` 大小 | 2869 bytes（与备份同） |

### 1.7 清理临时审批人

```sql
DELETE FROM role_assignment WHERE user_id='test.approver.p1-20';  -- 1
DELETE FROM user_tenants   WHERE user_id='test.approver.p1-20';   -- 1
DELETE FROM users          WHERE id='test.approver.p1-20';        -- 1
```

| 表 | 残留行数 |
|---|---|
| `users` | `0` |
| `user_tenants` | `0` |
| `role_assignment` | `0` |

保留（审计历史，不硬删）：`approval_decisions` 行 `ad.mwyza87q.397a5ae494b24307`（`approver_id=test.approver.p1-20`、`decision=APPROVE`、`decision_source=API`）、审批 `apr.mwyz9v84.120d6ba5c556459c`（`APPROVED` / `ACTIVATION_PENDING`）、Listing/Revision 行。Listing 已 `UNLISTED`，无 ACTIVE Grant，故不构成生产放行。

## 2. 任务 2：C1 岗位包（`role.quality@1.0.0`）

### 2.1 只读确认 Knowledge

```sql
SELECT av.id,av.lifecycle_state,av.eval_status,av.status AS version_status,
       ad.status AS definition_status,av.content_digest
  FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
 WHERE av.id='knowledge.mfg-quality@1.0.0';
```

| 字段 | 值 |
|---|---|
| `id` | `knowledge.mfg-quality@1.0.0` |
| `lifecycle_state` | **`FROZEN`** |
| `eval_status` | `unevaluated` |
| `version_status` | `ACTIVE` |
| `definition_status` | `draft` |
| `content_digest` | `sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61` |

✅ 存在且 `FROZEN`；同时暴露了岗位包创建的硬前置：**尚未评估/发布**（`unevaluated` + `draft`）。

### 2.2 创建 `role.quality` 与 `role.quality@1.0.0` 岗位包

脚本：`deploy/post-p1-c1-role.mjs`（容器内运行，admin JWT）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `GET /api/v1/roles` | `200` | `role.quality` 不存在 |
| `POST /api/v1/roles`（`id=role.quality`、`tenantId=tenant-a`） | `200` | RoleDefinition `role.quality` / `质量检查岗` / `tenant-a` 创建 |
| `POST /api/v1/roles/role.quality/packages`（`versionLabel=1.0.0`、`assets.knowledge=[{versionId:"knowledge.mfg-quality@1.0.0"}]`、`policies:{policyVersion:"1.0.0"}`） | **`409`** | **`ASSET_VERSION_NOT_PUBLISHED`**：`knowledge.mfg-quality@1.0.0 must pass evaluation and be published before production composition` |
| `GET /api/v1/role-packages` | `200` | `role.quality` + `1.0.0` 匹配行数 **0** |

结论：

- ❌ **RolePackage `role.quality@1.0.0` 未创建**（无 `role_package` / `role_package_assets` 行）。
- 原因不是参数格式，而是服务端组包门禁：`governance/src/v1.ts` 的 `POST /api/v1/roles/:id/packages` 要求每个引用版本 `asset_version.eval_status='passed'` **且** `asset_definition.status='active'`；当前 Knowledge 版本为 `unevaluated` + `draft`。
- 这也暴露了一个口径差异：P1 Knowledge 版本已 `FROZEN`（且已有 `PUBLISHED` 的 `knowledge_index_build`），但既有岗位包组包门禁仍按 legacy `asset_version.eval_status` / `asset_definition.status` 判定；C1 需先明确“补评估/发布”还是“调整组包门禁”，不能由执行 Agent 自行绕过。
- **未**通过 SQL 绕过、**未**评估/发布 Knowledge、**未**创建 BuildArtifact/ReleaseManifest/Session；未做任何生产准入。
- 遗留：`role.quality` RoleDefinition（无 package）仍在库内，作为后续解阻后重试的草稿；是否保留由 Manager 决定。

### 2.3 C1 解阻建议（需 Human/Manager 决策）

1. 先对 `knowledge.mfg-quality@1.0.0` 走技术评估 → `EVALUATED` → `PUBLISHED`（这属于生产准入动作，需要单独授权）；
2. 再将 `asset_definition.status` 推进到 `active`，然后重跑 `POST /api/v1/roles/role.quality/packages`；
3. 或由 Human 明确批准降低/绕过该组包门禁（本次**未**做，也不建议在测试中静默绕过）。

## 3. 2026-11-27 21:00 CST 复跑（路径 A：C1 评估门 + Q4 审批失效）

- 执行人：EAAGP 执行 Agent（Manager 授权路径 A；Human 授权实现 Knowledge 评估门，**未授权部署**）
- 环境：`10.0.6.185` / `deploy-governance-1`（运行镜像创建于 `2026-11-27T12:13:05Z`，本次未重建）/ `deploy-postgres-1`
- 范围：A1 评估→发布、A2 岗位包、A3 Artifact/Manifest/Session/Runtime 链；B Q4 遗留审批失效
- 边界：不改 `.env.prod`、不开 Listing 窗口、不部署、不改生产准入

### 3.0 结论摘要（第二次复跑）

| 任务 | 结果 | 关键证据 |
|---|---|---|
| A1 Knowledge 评估→发布 | **⛔ BLOCKED（缺 API，已实现代码+测试，待部署）** | legacy 评估 `aer.postp1-c1.knowledge.mfg-quality.20261127` = `failed`（contentDigest 口径不符）；部署镜像 `POST .../evaluate` = **404**；仓库已补 P1-3b 评估门，`tests 7/7` + 回归 `26/26` |
| A2 `role.quality@1.0.0` | **⛔ 未执行（A1 未通过，等待部署）** | `role_package` 计数 `0`；脚本 `deploy/post-p1-c1-chain.mjs` 已就绪 |
| A3 BuildArtifact→ReleaseManifest→Session→Runtime | **⛔ 未执行 / Session 另有独立阻断** | 见 §3.2（Listing 写门 `403 FEATURE_DISABLED`；节点无 `knowledge.reference.v1`；`policy=0`） |
| B Q4 遗留审批失效 | **✅ 成功** | `apr.mwyz9v84…` → `STALE / PARAM_CHANGED / TEST_FIXTURE`；`runtime_audit_event` `inv_b245ae75…`；decision 保留 1 行 |

### 3.1 A1：Knowledge 评估→发布（BLOCKED）

#### 3.1.1 既有迭代：legacy 评估返回 failed

脚本：`deploy/post-p1-c1-knowledge-publish.mjs`（旧版调用 `POST /api/v1/asset-evaluation-runs`；容器内运行，admin JWT 内存生成）。

```text
POST /api/v1/asset-evaluation-runs
{ "id":"aer.postp1-c1.knowledge.mfg-quality.20261127",
  "assetVersionId":"knowledge.mfg-quality@1.0.0",
  "datasetVersion":"knowledge.mfg-quality@1.0.0+ragflow-published-kib",
  "gateVersion":"asset-technical-gate-v1" }
→ HTTP 200, status=failed
```

| 项 | 值 |
|---|---|
| 评估 run id | `aer.postp1-c1.knowledge.mfg-quality.20261127` |
| `status` | **`failed`** |
| `content_digest`（写入） | `sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61` |
| 失败检查 | `contentDigest`：recomputed（legacy 信封）`sha256:434f413ff1134f1dbaa79a7ac0c1d2e89bc965545fcfbe80869b2205b6bd0e6c` ≠ stored `sha256:c9f343cb…39b61` |
| 其余检查 | `plaintextSecretScan` / `dependencyClosure` / `schemaContent` / 两个 studio 检查 / `sourceDeclared` 均通过 |
| 副作用 | `asset_version.eval_status` 由 `unevaluated` 变为 **`failed`**（真实评估结果，保留不隐藏） |

根因：Knowledge v2 契约 §4.3 的 `content_digest` 用 `computeKnowledgeContentDigest(schema)`；legacy `runAssetEvaluation` 用 `digestContent({schema,deps,acl,source})`。仓库与运行镜像都没有 Knowledge 版本级评估路由（只有 Ontology / Tools 有专用门），因此**无法用既有评估 API 得到 passed**。未使用 SQL 绕过、未手改 `eval_status`/`asset_definition.status`。

#### 3.1.2 已实现修复（仓库，未部署）

按 Ontology 专用评估门同口径新增 P1-3b：

| 路径 | 内容 |
|---|---|
| `governance/src/knowledge/knowledge-evaluation.ts` | `evaluateKnowledgeVersion`：契约 digest / Document Manifest artifact 绑定 / 源摘要 / 文档计数 / 依赖闭包；通过写 `asset_evaluation_runs(passed)` + `eval_status=passed` + `EVALUATED` 事件与审计；失败写 `failed` 评估 + 失败审计 |
| `governance/src/knowledge/routes.ts` | `POST /api/v1/knowledge/versions/:versionId/evaluate` |
| `governance/test/p1-knowledge-evaluation.test.mjs` | 7 个回归用例（含"评估通过后既有 publish + 组包解除 409"） |
| `docs/ops/p1-3b-knowledge-evaluation-gate.md` | 门禁说明 / 检查项 / 部署与回滚 |

验证（本机）：

```text
tsc -p tsconfig.json --noEmit            → exit 0
test/p1-knowledge-evaluation.test.mjs    → tests 7 / pass 7 / fail 0
test/p1-knowledge-index-build.test.mjs
test/p1-knowledge-asset.test.mjs         → tests 26 / pass 26 / fail 0
```

#### 3.1.3 部署面现状（阻断证据）

对**运行中的** `deploy-governance-1` 调用新端点：

```text
POST /api/v1/knowledge/versions/knowledge.mfg-quality%401.0.0/evaluate
→ HTTP 404 {"message":"Route POST:/api/v1/knowledge/versions/knowledge.mfg-quality%401.0.0/evaluate not found"}

POST /api/v1/assets/knowledge.mfg-quality/versions/1.0.0/publish
→ HTTP 409 {"error":{"code":"ASSET_EVALUATION_REQUIRED","message":"a passed evaluation for this exact asset digest is required before publish"}}

POST /api/v1/roles/role.quality/packages
{...assets.knowledge:[knowledge.mfg-quality@1.0.0]...}
→ HTTP 409 {"error":{"code":"ASSET_VERSION_NOT_PUBLISHED","message":"knowledge.mfg-quality@1.0.0 must pass evaluation and be published before production composition"}}
```

| 项 | 值（2026-11-27 21:04 CST） |
|---|---|
| `asset_version.eval_status` | `failed` |
| `asset_version.lifecycle_state` | `FROZEN` |
| `asset_definition.status` | `draft` |
| `asset_definition.current_version` | `1.0.0` |
| `content_digest` | `sha256:c9f343cb…39b61`（未变） |
| `role_package` for `role.quality` | `0` |

> 结论：A1 需 Human 授权重建/重启 `deploy-governance-1` 后，执行
> `docker exec deploy-governance-1 node /tmp/post-p1-c1-knowledge-publish.mjs`（脚本已改为调用新端点），
> 再执行 `deploy/post-p1-c1-chain.mjs` 完成 A2/A3 的 Artifact→Manifest 部分。

### 3.2 A2/A3：未执行与独立阻断

- A2 未执行：`POST /api/v1/roles/role.quality/packages` 仍受 `ASSET_VERSION_NOT_PUBLISHED` 约束（A1 未通过），`role.quality` 定义在库、无 package。
- A3 已准备脚本 `deploy/post-p1-c1-chain.mjs`：岗位包 → BuildArtifact（校验 `dependency_manifest.knowledge`）→ 工件评估（校验闭包）→ Release/审批/状态机 → ReleaseManifest（校验 KNOWLEDGE Entry：`assetVersionId/indexBuildId/providerRef/accessScope/required/digest`）→ verify。
- SessionManifest / Runtime Resolve 另有**两个独立于 A1 的环境阻断**（即使 A1/A2 完成也无法在当前环境闭环）：
  1. **Listing 写门关闭**：`.env.prod` 无 `MARKET_LISTING_ENABLED`，实测 `POST /api/v1/market/listings` → `403 FEATURE_DISABLED`（`market.listing.enabled is off`）；`market_listing` 中 `PUBLISHED=0`（仅 5 个 `UNLISTED`），没有可复用 Listing → 无法创建 ACTIVE Grant → 无法创建 Session。打开窗口属于生产准入动作，本次未授权。
  2. **节点能力不足**：`node.win.1.capabilities = ["ontology.artifact.v1"]`，**未上报 `knowledge.reference.v1`**；`buildSessionManifest` 对 required KNOWLEDGE 会 fail-closed `409 SM_REQUIRED_ENTRY_UNAVAILABLE`。能力是二进制事实，不能伪造。
  3. **PDP 无策略**：`policy` 表 0 行；即使有 Session，`knowledge.retrieve` 也会 `403 KNOWLEDGE_ACCESS_DENIED`，补策略属生产准入变更。

> 因此 D1 四项（检查项/来源版本追溯/未知不编造/权限）在本次**未取得运行时证据**，标记 **NOT RUN / BLOCKED**，不以设计或单测代替真机验收。

### 3.3 B：Q4 遗留审批失效（成功）

前置（只读）：`apr.mwyz9v84.120d6ba5c556459c` = `APPROVED` / `ACTIVATION_PENDING` / `invalid_reason=NULL`，decision 1 行。

执行（`deploy-postgres-1`，单事务）：

```sql
UPDATE approvals
   SET status='STALE', activation_state='PARAM_CHANGED',
       invalid_reason='TEST_FIXTURE', updated_at=now()
 WHERE id='apr.mwyz9v84.120d6ba5c556459c'
   AND status='APPROVED' AND activation_state='ACTIVATION_PENDING';

INSERT INTO runtime_audit_event
  (event_id, tenant_id, runtime_identity, action, resource, outcome, reason_code, details, occurred_at, created_at)
SELECT 'inv_' || replace(gen_random_uuid()::text,'-',''),
       'tenant-a','user:00002018','approval.invalidated',
       'approval:apr.mwyz9v84.120d6ba5c556459c','PERMIT','TEST_FIXTURE',
       jsonb_build_object('reason','TEST_FIXTURE','invalidatedBy','00002018',
         'approvalId','apr.mwyz9v84.120d6ba5c556459c','subjectRef','lst_f71e4078f08b46ae',
         'subjectType','LISTING','priorStatus','APPROVED','priorActivationState','ACTIVATION_PENDING',
         'activationState','PARAM_CHANGED','manual',true,'testFixture','post-p1-q4-unlist',
         'note','Q4 leftover LE fixture retired; decision retained'),
       now(), now()
 WHERE NOT EXISTS (SELECT 1 FROM runtime_audit_event
                    WHERE action='approval.invalidated'
                      AND resource='approval:apr.mwyz9v84.120d6ba5c556459c');
```

结果：

| 项 | 值 |
|---|---|
| `updated` 行数 | `UPDATE 1` |
| 审批状态 | `STALE` |
| `activation_state` | `PARAM_CHANGED` |
| `invalid_reason` | `TEST_FIXTURE` |
| `updated_at` | `2026-11-27 13:04:06.048329+00` |
| 审计事件 | `runtime_audit_event.event_id = inv_b245ae75dec04c64921d5e8010e12f8a` |
| 审计字段 | `action=approval.invalidated`、`resource=approval:apr.mwyz9v84…`、`runtime_identity=user:00002018`、`outcome=PERMIT`、`reason_code=TEST_FIXTURE` |
| `approval_decisions` | **1 行保留**（`ad.mwyza87q.397a5ae494b24307`，未删除） |

说明：

- 本次为**受控数据修复**，不是业务 API：`sec-approvals.ts` 的 `invalidateApproval` 只供进程内 MKT 调用，没有对应 HTTP 路由；按任务指定直接更新审批行并补 `runtime_audit_event`。
- 未写 `outbox_events.approval.invalidated.v1`；与库内既有 7 条手工 `approval.invalidated` fixture 的做法一致（这些行也没有对应 outbox 事件）。Listing 已 `UNLISTED`、无 ACTIVE Grant，不存在待消费的激活流。

### 3.4 最终状态

| 检查 | 结果 |
|---|---|
| `asset_version` `knowledge.mfg-quality@1.0.0` | `eval_status=failed`、`lifecycle_state=FROZEN`、`status=ACTIVE` |
| `asset_definition` `knowledge.mfg-quality` | `draft`，`current_version=1.0.0` |
| `role_package` for `role.quality` | `0` |
| `market_listing` | `PUBLISHED=0`（`UNLISTED=5`） |
| `market_grant` | `ACTIVE=0` |
| `policy` | `0` |
| `apr.mwyz9v84…` | `STALE / PARAM_CHANGED / TEST_FIXTURE`；decision 保留 |
| `healthz` | `200` |
| `.env.prod` | **未修改**（本次未开窗、未改任何开关） |
| `deploy-governance-1` | **未重建/未重启**（镜像仍为 `2026-11-27T12:13:05Z`） |

### 3.5 证据文件与命令

治理面：

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/evidence/post-p1-c1b/stamp.txt` | 本次执行 stamp（`2026-11-27T20:58:23+08:00`） |
| `/tmp/c1-publish.log`（容器内） | legacy 评估 failed 输出 |
| `/tmp/c1-evaluate-probe.log`（容器内） | 新端点 404 证据 |
| `/tmp/c1-publish-role-probe.log`（容器内） | publish 409 / role-package 409 证据 |

仓库：

| 路径 | 内容 |
|---|---|
| `deploy/post-p1-c1-knowledge-publish.mjs` | 改用 P1-3b 评估端点 + 既有 publish |
| `deploy/post-p1-c1-chain.mjs` | 部署后 A2/A3 链脚本 |
| `governance/src/knowledge/knowledge-evaluation.ts` | Knowledge 评估门实现 |
| `governance/src/knowledge/routes.ts` | 评估路由注册 |
| `governance/test/p1-knowledge-evaluation.test.mjs` | 7 用例回归 |
| `docs/ops/p1-3b-knowledge-evaluation-gate.md` | 评估门说明 |

### 3.6 NOT RUN / 下一步

1. **部署** `deploy-governance-1`（Human 授权）→ 跑 `post-p1-c1-knowledge-publish.mjs` → 跑 `post-p1-c1-chain.mjs`（A1/A2/A3-Artifact/Manifest）。
2. SessionManifest / Runtime Resolve 仍需：受控 Listing 窗口（或已 PUBLISHED Listing）+ Grant `knowledge` 维度（API 尚不支持，需 MKT 接线或受控 DB 夹具）+ 节点上报 `knowledge.reference.v1` + PDP 策略；这些均属生产准入/实现变更，本次未做。
3. D1 运行时四项、D2/D3、真实四眼审批：**NOT RUN**。

---

## 4. 最终状态与完整性（首轮，2026-11-27 20:49 CST）

| 检查 | 结果 |
|---|---|
| `market_listing` | `UNLISTED=5`（原 4 + 本次 `lst_f71e4078f08b46ae`）；`PUBLISHED=0` |
| `market_grant` | `REVOKED=9`；`ACTIVE=0` |
| `policy` | `0` 行 |
| `role_package` for `role.quality` | `0` |
| `check-market-integrity.mjs`（只读，容器内 `/app` 临时执行） | **`OK`**（无 ORPHANED_LISTING / 失效审批残留 / 非 PUBLISHED / 无效订阅） |
| `healthz` | `200` |
| `.env.prod` | 与开窗前备份 sha 一致，`MARKET_LISTING_ENABLED` 已移除 |

## 5. 证据文件与可复现命令

治理面（`10.0.6.185`）：

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/backups/env.prod.q4-unlist-20261127-204836` | 开窗前 `.env.prod` 基线备份 |
| `/opt/eaagp/evidence/post-p1-q4/stamp.txt` | 本次窗口 stamp |
| `/opt/eaagp/evidence/post-p1-q4/env-baseline.sha256` | 基线/备份 sha |
| `/opt/eaagp/evidence/post-p1-q4/q4-run.log` | Q4 续跑（decide→publish→unlist）输出 |
| `/opt/eaagp/evidence/post-p1-q4/env-after-close.sha256` | 关窗后/备份 sha |
| `/opt/eaagp/evidence/post-p1-c1/c1-run.log` | C1 创建与失败输出 |

仓库：

| 路径 | 内容 |
|---|---|
| `deploy/post-p1-q4-unlist.mjs` | Q4 全链脚本（容器内运行；无凭据） |
| `deploy/post-p1-c1-role.mjs` | C1 创建脚本（容器内运行；无凭据） |
| 本文 | `docs/ops/post-p1-execution-evidence.md` |

关键复现命令（脱敏）：

```bash
# Q4（窗口内）
docker exec -e LISTING_ID=lst_f71e4078f08b46ae \
  -e APPROVAL_ID=apr.mwyz9v84.120d6ba5c556459c \
  deploy-governance-1 node /tmp/post-p1-q4-unlist.mjs

# C1
docker exec deploy-governance-1 node /tmp/post-p1-c1-role.mjs
```

## 6. NOT RUN / 未覆盖

- D2（RIT enforce）与 D3（验收租户配置）**未执行**（按任务要求暂不做）。
- 未发布任何生产准入：未做 Knowledge 评估/发布、未创建 BuildArtifact/ReleaseManifest、未创建 Grant/Session、未发布 release。
- 未使用真实第二审批人/四眼审批；本次审批为临时测试审批人 seed（已删除），审批历史保留，**不得作为生产准入结论**。
- 未验证 relist（代码无 relist 路由）。
- 未验证 `runtime_audit_event` 的 unlist 行（该路径只写 `authz_log`）。
- 未执行节点操作、未做 `git push`（网络阻断）。

## 7. 遗留与建议

1. **Q4 审批状态**：`apr.mwyz9v84…` 原为 `APPROVED` / `ACTIVATION_PENDING`，但 Listing 已 `UNLISTED`、无 Grant 绑定。**已在第二次复跑按 G1 口径置 `STALE` + `invalid_reason=TEST_FIXTURE`、`activation_state=PARAM_CHANGED` 并补 `approval.invalidated` 审计（见 §3.3）**。
2. **C1 阻断**：需 Human 授权 `knowledge.mfg-quality@1.0.0` 的评估/发布（或组包门禁策略决定），否则 `role.quality@1.0.0` 无法创建；`role.quality` 草稿定义已在库内。**第二次复跑已实现 Knowledge 评估门并回归通过（见 §3.1），待 Human 授权部署后即可执行 A1/A2/A3。**
3. **登记**：建议将 `lst_f71e4078f08b46ae`（UNLISTED / `TEST_FIXTURE_UNLIST_AUDIT`）补入 `p1-retained-test-assets-registry.md`；本次未改登记表，避免与 Manager 的登记口径冲突。
4. **审计原子性观察**：`unlistListing`（`governance/src/market/listing.ts`）的状态 UPDATE 与 `authz_log` INSERT 是两条 autocommit 语句，未包显式事务；若第二条失败，可能出现“已下架但无 actor 审计”。本次两步均成功。建议后续把两语句收进 `withListingTransaction`（本次未改代码）。
5. **复核**：窗口关闭后 `.env.prod` 与备份逐字节一致、`healthz=200`、无 PUBLISHED Listing / ACTIVE Grant，满足本次受控边界。
