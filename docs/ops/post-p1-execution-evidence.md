# Post-P1 执行证据：Q4 unlist 审计 + C1 岗位包（2026-11-27）

- 执行人：EAAGP 执行 Agent（Manager 授权；Human 已授权 Q4 受控自动开窗、C1 岗位包创建）
- 环境：治理面 `10.0.6.185`，容器 `deploy-governance-1` / `deploy-postgres-1`（库 `mfg_governance`，用户 `mfg`）
- 部署基线：`deploy-governance` 镜像创建于 `2026-11-27T12:13:05.504606118Z`（20:13 CST）；容器 `/app/dist/market/listing.js` 含 `mkt.listing.unlist` 的 `authz_log` 写入（`grep -c` = 2），对应当前仓库修复 `96d8b2b fix(p1-c5): Listing unlist 写 actor 审计`
- 范围：任务 1 = Q4（受控 Listing 窗口 + 发布 + 立即 unlist + `authz_log` 验证）；任务 2 = C1（`role.quality@1.0.0` 岗位包创建尝试）
- 不包含：D2/D3、生产准入、Grant/Session 创建、真实四眼审批、relist、节点操作
- 章节范围：**§0–§16**（2026-11-27 首轮 → 2026-12-01 §16 v2 工件 Release + tenant-a 真机激活）；
  截至 2026-12-01 核对，一级章节连续、无缺号/重号，**没有 §17**；后续新增章节应从 §17 续编。
- 编号维护注记（2026-12-01）：§8.8 原为二级标题（`## 8.8`），已改为与 §8.1–§8.7 同级的三级标题
  （`### 8.8`）；仅标题层级与编号连续性修正，正文事实、日期与结论均未改动。
- 未完成项/开放项：见 [`post-p1-open-items.md`](./post-p1-open-items.md)（2026-12-01 汇总；状态以该表为准）。

## 0. 结论摘要

| 任务 | 结果 | 关键证据 |
|---|---|---|
| Q4 unlist 审计 | **✅ 成功** | Listing `lst_f71e4078f08b46ae` 发布为 `PUBLISHED` 后立即 `UNLISTED`；`authz_log#1349` = `mkt.listing.unlist` / `00002018` / `market:listing:lst_f71e4078f08b46ae`；窗口已关，`.env.prod` sha 与备份**逐字节一致** |
| C1 岗位包 | **⚠️ BLOCKED** | `POST /api/v1/roles/role.quality/packages` → `409 ASSET_VERSION_NOT_PUBLISHED`：`knowledge.mfg-quality@1.0.0 must pass evaluation and be published before production composition`；未写 `role_package` 行 |
| 生产准入 | **未改变** | `PUBLISHED Listing=0`、`ACTIVE Grant=0`、`policy=0`；`check-market-integrity: OK` |

> 2026-11-27 21:00 CST 第二次复跑（Knowledge 评估门实现 + Q4 审批失效）见 **§3**；本表为首轮（20:49 CST）结论。
>
> 2026-11-27 21:42–21:49 CST：P1-3b 已部署、C1 A1/A2 完成、A3 走到 Session 能力门（阻断项已登记），见 **§8**。部署后 `policy` 不再是 0 行（新增 1 行 tenant-a 最小 KNOWLEDGE allow），§4/§5 的“policy=0”仅代表 20:49 首轮状态。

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

---

## 8. 2026-11-27 21:42–21:49 CST：P1-3b 部署 + C1 A1/A2/A3（本次执行）

- 执行人：EAAGP 执行 Agent（Human 授权部署治理面以启用 Knowledge 评估门；A1/A2 授权；21:47 追加授权 A3 受控窗口）
- 环境：`10.0.6.185` / `deploy-governance-1`（Node 22.23.5）/ `deploy-postgres-1`（`mfg_governance`，`mfg`）
- 仓库基线：`371cd411142bedb6200af50187bffa4ec19df709`（`feat(p1-3b): Knowledge version evaluation gate + C1 chain scripts`，2026-11-27 21:06:04 +0800，为本地 HEAD）
- 边界：不改 `.env.prod` 持久配置（A3 窗口内临时开 2 个开关，窗口结束按备份逐字节恢复）、不做 A3 的 Listing/Grant/Session 之外的 policy 扩张、不 SQL 绕过评估/发布/能力门、不 push

### 8.0 结论摘要（本次）

| 项 | 结果 | 关键证据 |
|---|---|---|
| 本地前置 | ✅ | HEAD = `371cd41`；`governance` `tsc -p tsconfig.json --noEmit` = **exit 0** |
| 部署 P1-3b | ✅ | 备份 `/opt/eaagp/backups/p1-20261127-214247`（334M）；镜像 `deploy-governance:latest` `24ceb5bc01a2`（21:43:14）；`healthz=200`；`/app/dist/knowledge/knowledge-evaluation.js` 存在 |
| **A1** Knowledge 评估→发布 | ✅ | eval run `aer.6254fe71-0834-49b3-8db8-89e965e71e30` = `passed`；版本 `eval_status=passed` / `lifecycle_state=PUBLISHED`；定义 `status=active`；digest `sha256:c9f343cb…39b61` |
| **A2** `role.quality@1.0.0` 岗位包链 | ✅ | package `sha256:7c35667a…`；artifact `ba.1795787077446`；eval `evr.1795787077473` = `passed`；release `rel.1795787077495` = `ACTIVE`；manifest `rmf.1795787077612.365ee313`，`digestBound=true` + `signatureValid=true` |
| **A3** Listing→Grant→Session | ⚠️ **部分成功**：Listing/Grant/审批/policy 全通，**Session 被节点能力门阻断** | Listing `lst_0293f6e616df41d4` `PUBLISHED`→清理为 `UNLISTED`；Grant `agr.mwz1d9wy0005ab324301` `ACTIVE`→清理为 `REVOKED`；`POST /api/v1/market/sessions` → `409 SM_REQUIRED_ENTRY_UNAVAILABLE`（`requiredCapability=knowledge.reference.v1`） |
| 窗口关闭 | ✅ | `.env.prod` 恢复为基线 sha `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`（46 行、`MARKET_*` 0 行）；`healthz=200`；写口回归 `403 FEATURE_DISABLED` |
| 回滚 | 未触发 | 备份与 `rollback-p1.sh` 就绪，未使用 |

> 说明：A2 的 ReleaseManifest 已是「发布态」证据；A3 的 Session 未能签发，因此 SessionManifest / Runtime Resolve（D1 四项运行时证据）仍为 **NOT RUN**。

### 8.1 部署（`deploy-p1.sh`）

#### 8.1.1 前置校验

```text
git rev-parse HEAD                    → 371cd411142bedb6200af50187bffa4ec19df709
git merge-base --is-ancestor 371cd41 HEAD → exit 0
governance: node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit → exit 0
git archive HEAD:governance           → 2,120,900 bytes / 647 entries
  sha256 c718cddafc40ded3b390d730bdbc04ad3dcaae3f6fe102800e28a03563b84948
```

打包内容含 `src/knowledge/knowledge-evaluation.ts`、`src/knowledge/routes.ts`、`test/p1-knowledge-evaluation.test.mjs`。

与运行时 `/opt/eaagp/governance` 的**内容级**差异（`tar -dzf`，忽略 mtime/mode）只有 3 个文件，确认线上基线 == HEAD 去掉 P1-3b，不存在把旧代码部署到新代码之上的回归：

| 文件 | 差异 |
|---|---|
| `src/knowledge/knowledge-evaluation.ts` | 线上不存在（P1-3b 新增） |
| `src/knowledge/routes.ts` | `Size differs`（新增 `POST /knowledge/versions/:versionId/evaluate`） |
| `test/p1-knowledge-evaluation.test.mjs` | 线上不存在（P1-3b 新增） |

#### 8.1.2 执行结果

```text
EAAGP_SUDO_PW=… bash /tmp/deploy-p1.sh
=== 1) 备份 ===  /opt/eaagp/backups/p1-20261127-214247  (334M)
=== 2) 同步 governance 源码 === (1)  # grep -c "migration-v63" db/migrations.mjs
=== 4) 重建 + 启动 ===  deploy-governance-1 Recreated → Started
=== 5) 容器/健康检查 === Status=running RestartCount=0 healthz=200
=== 6) 迁移核对 === v58–v63 均已 applied（2026-11-26 03:20–03:21Z，本次无新迁移）
=== 7) 接口回归 === adapter-status=200 / console_index=200 / asset_types=200
DEPLOY_P1_DONE
```

| 项 | 值 |
|---|---|
| 备份目录 | `/opt/eaagp/backups/p1-20261127-214247`（governance + console dist + `.env.prod`） |
| 回滚命令（未执行） | `bash /tmp/rollback-p1.sh 20261127-214247` |
| 镜像 | `deploy-governance:latest` `sha256:24ceb5bc01a2c3b1dd29ebdd7b05426316ac5c34e74aa3f9c6d5d1ef7cb4e771`（2026-11-27 21:43:14 +0800） |
| 容器 | `/deploy-governance-1`，首次重建启动 `2026-11-27T13:43:27Z`，`RestartCount=0` |
| 迁移 | `schema_migrations` 无新增；`v60-knowledge-index-build`、`v63-p1-knowledge-context-schema-tighten` 保持已应用 |
| console dist | 与 `/tmp/p1-console-dist.tar.gz`（2026-11-26 11:05）同步；`diff -rq` 仅显示目标端多出的 node 包/脚本文件，无内容差异，未改变 console 行为 |
| 部署后门禁代码 | `docker exec … ls -l /app/dist/knowledge/` → `knowledge-evaluation.js` 13,928 B；`grep -c evaluate /app/dist/knowledge/routes.js` = **3** |

> 观察（未在本次范围内深究）：`adapter-status` 返回 200 且 `adapterMode=real`，但脚本打印 `writeBackend=None sshPinned=None`（响应未含该两字段）。P1-3b 仅新增 Knowledge 评估路由，未触及 ERP 适配器，本次不作为回归结论。

### 8.2 A1：Knowledge 评估门 → 既有 publish

脚本：`deploy/post-p1-c1-knowledge-publish.mjs`（容器内运行；admin JWT 内存生成，不打印；`GOV_BASE=http://127.0.0.1:3000`）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/knowledge/versions/knowledge.mfg-quality%401.0.0/evaluate`（`datasetVersion=knowledge.mfg-quality@1.0.0+ragflow-published-kib`、`gateVersion=knowledge-technical-gate-v1`） | `200` | run `aer.6254fe71-0834-49b3-8db8-89e965e71e30` / `status=passed` / `lifecycleState=EVALUATED` / `contentDigest=sha256:c9f343cb…39b61` |
| `POST /api/v1/assets/knowledge.mfg-quality/versions/1.0.0/publish` | `200` | `evaluationRunId=aer.6254fe71…`、digest 不变、`lifecycleState=EVALUATED`→回读 `PUBLISHED` |
| 回读 `GET /api/v1/assets/knowledge.mfg-quality` | `200` | `definitionStatus=active`、`currentVersion=1.0.0`、`versionEvalStatus=passed`、`versionLifecycle=PUBLISHED` |
| 回读 `GET /api/v1/asset-versions/{id}/lifecycle` | `200` | `state=PUBLISHED`；事件：freeze → evaluate（`Post-P1 C1: knowledge technical gate before role package composition`）→ publish |

评估检查项（全部 `passed`）：

| key | 证据摘要 |
|---|---|
| `schemaVersion` | `eaagp.knowledge/v2` |
| `contentDigest` | recomputed == stored == `sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61`（契约 digest，非 legacy 信封） |
| `documentManifestBinding` | `art.knowledge.mfg-craft-spec.1d563762`，声明/实际 artifact digest 均为 `sha256:f56ef95f72464e80f1bc7927c7188dad2cfe4065068f5b7206218e10e8497752` |
| `documentManifestCounts` | declared/actual documents `3/3`，chunks `6/6` |
| `sourceDigest` | recomputed == declared == stored `sha256:16ef3ef2…8086` |
| `sourceDeclared` | `ks.mfg-engineering` / `gen-2026-11-20` / `SHARED_KIND=SHARED_FOLDER` |
| `dependencyClosure` | `passed` |

DB / 审计复核：

| 项 | 值 |
|---|---|
| `asset_version` | `knowledge.mfg-quality@1.0.0` / `ACTIVE` / `eval_status=passed` / `lifecycle_state=PUBLISHED` / digest `sha256:c9f343cb…39b61` |
| `asset_definition` | `knowledge.mfg-quality` / `active` / `current_version=1.0.0` |
| `asset_evaluation_runs` | 新 run `aer.6254fe71…` `passed`；历史失败 run `aer.postp1-c1.knowledge.mfg-quality.20261127`（`failed`）**保留未删** |
| `asset_lifecycle_event` | `FROZEN→EVALUATED`（13:44:29.117Z）、`EVALUATED→PUBLISHED`（13:44:29.146Z），actor `00002018` |
| `asset_audit_event` | `ast.version.evaluate` / `ASSET_EVALUATION_PASSED`、`ast.version.publish` / `ASSET_VERSION_PUBLISHED`（13:44:29Z） |
| `knowledge_index_build` | manifest 引用的 `kib.24a4b086-8128-45da-ab2e-fc59588d75e5` = `PUBLISHED` |

### 8.3 A2：`role.quality@1.0.0` → BuildArtifact → 评估 → Release → ReleaseManifest

脚本：`deploy/post-p1-c1-chain.mjs`（容器内运行；`A2_EXIT=0`）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/roles/role.quality/packages`（`assets.knowledge=[knowledge.mfg-quality@1.0.0]`） | `200` | `role.quality@1.0.0`，digest `sha256:7c35667a939f0bd98b39ec1efb246dd5d411b304a806bf5c3abd1a593404e7e7`（此前 `409 ASSET_VERSION_NOT_PUBLISHED` 已解除） |
| `POST /api/v1/build-artifacts` | `200` | `ba.1795787077446`，digest `sha256:b9e22db827c2cec49f284fd8dec558157b9a2751bb24e8870e61e90f280e5904`，`dsh` / `0.2.1-rc.2` / `dsh-compiler-0.2.0`，`dependency_manifest` keys `["patch","knowledge"]`，knowledge 依赖精确指向 A1 版本与 digest |
| `POST /api/v1/evaluation-runs` | `200` | `evr.1795787077473` `passed`，closure digest `sha256:47809c3f…e958628`，`closurePassed=true`，5 项检查全通过（`reproducibleBuild`/`runtimePinned`/`dependencyManifest`/`assetEvaluationClosure`/`plaintextSecretScan`），闭包资产评估复用 A1 run `aer.6254fe71…` |
| `POST /api/v1/package-releases` | `200` | `rel.1795787077495` `PENDING_APPROVAL` |
| `POST …/approve` | `200` | `APPROVED`，`approvedBy=00002018`，`ed25519` / `key.00b0ae8b8f0946d0`，绑定 `evaluationRunId=evr.1795787077473` |
| 状态机 `canary → online-evaluate → rollout → activate` | `200`×4 | `CANARY(rev3) → ONLINE_EVALUATING(4) → ROLLOUT(5) → ACTIVE(6)` |
| `POST /api/v1/releases/{releaseId}/release-manifests` | `200` | `rmf.1795787077612.365ee313`，digest `sha256:e4495016a9e690ac36f2c9e1a223f45962ea5a473aa7a55f4f69d37b1b34f4c3`，entries `ROLE/KNOWLEDGE/POLICY/RUNTIME` |
| `POST /api/v1/release-manifests/{id}/verify` | `200` | `digestBound=true`，`signatureValid=true` |

ReleaseManifest 的 KNOWLEDGE Entry（`knowledgeEntryComplete=true`）：

```json
{"type":"KNOWLEDGE","ref":"knowledge.mfg-quality","assetId":"knowledge.mfg-quality","version":"1.0.0",
 "assetVersionId":"knowledge.mfg-quality@1.0.0","indexBuildId":"kib.24a4b086-8128-45da-ab2e-fc59588d75e5",
 "providerRef":"ragflow-provider@1.0.0","delivery":"REFERENCE",
 "digest":"sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61",
 "accessScope":"tenant:tenant-a","required":true,"mandatory":true,
 "metadata":{"schemaVersion":"eaagp.knowledge/v2","indexBuildDigest":"sha256:07068ddf…","retrievalMode":"hybrid","aclRef":"acl.knowledge.mfg-craft@v5"}}
```

DB 复核：`role_package` digest 同上；`build_artifact` digest 同上；`evaluation_runs` row = `passed` + closure digest 同上；`package_release` = `ACTIVE` / `approved_by=00002018`；`release_manifest` = `ACTIVE` / `signing_key_id=key.00b0ae8b8f0946d0`。

### 8.4 A3：受控窗口 → 测试 Listing → Grant → policy → Session

#### 8.4.1 窗口（开 / 关）

| 项 | 值 |
|---|---|
| 开窗前基线（21:46:55 +08） | `.env.prod` sha `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行，`MARKET_*` = 0 行 |
| 备份 | `/opt/eaagp/backups/env.prod.c1-a3-20261127-214655`（sha 同基线） |
| 开窗追加（偏差说明） | `MARKET_LISTING_ENABLED=true`（Human 明确授权）**+ `MARKET_GRANT_ENABLED=true`**（G-01 写门 `market.grant.enabled` 关闭时 Grant 创建直接 `403 FEATURE_DISABLED`；A3 要求创建 Grant，故一并在同一受控窗口内开启，窗口结束一并移除） |
| 开窗后 | `.env.prod` sha `d70f5644ee39cfa9e036120fa0923556da25febf6aa7830593946b25f2507548`，48 行（第 47/48 行）；`docker compose up -d --no-deps governance`；`healthz=200`；容器内 `printenv` 两开关均 `true` |
| 关窗后 | `cp -p <备份> .env.prod` → sha 恢复 `044eb636…`、46 行、`MARKET_*`=0；再次重建；`healthz=200`；容器内两开关 `UNSET`；写口回归 `POST /api/v1/market/listings` → **`403 FEATURE_DISABLED`**（`market.listing.enabled is off`） |

临时测试审批人（`seed`，窗口内使用，结束删除）：`test.approver.c1` / `tenant-a` / `is_default=true` / 角色 `mkt-listing-reviewer` + `mkt-grant-approver`。

#### 8.4.2 Listing（测试夹具，已标记）

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/market/listings`（`title=TEST_FIXTURE_C1_KNOWLEDGE_ROLE`，`capabilityManifest={tools:[],skills:[],contexts:[],dataScopes:[]}`，`source` 指向 A2 的 `role.quality@1.0.0` / `rel.1795787077495` / `evr.1795787077473`，`frozen=true`、`dependenciesClosed=true`、`evaluationStatus=PASSED`） | `201` | `lst_0293f6e616df41d4` / `DRAFT` / `lrev_001` / digest `sha256:b3877341caf55b02fdedbef88e8b9524d86a0384141cd7541e8d280f5852a464` |
| `POST …/revisions/lrev_001/submit`（If-Match=draft digest） | `202` | `IN_REVIEW`；审批 `apr.mwz1cs5c.74fd58401e4949f2`；`payloadHash=sha256:eb1af1f4c1c86be0885ccd78a9eed574c031cd0ba355f35f95a48f7ba33ff7d5` |
| `POST /api/v1/approvals/{id}/decision-nonce` + `…/decide`（`APPROVE` + expectedPayloadHash） | `200` | `APPROVED` / `activationState=ACTIVATION_PENDING`；申请人 `00002018` ≠ 审批人 `test.approver.c1`（SoD 生效） |
| `POST …/listings/{id}/publish` | `200` | `PUBLISHED`（`lrev_002`） |

#### 8.4.3 Grant（含 knowledge 能力请求）

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/market/agent-grants`（`allowedCapabilities={tools:[],skills:[],contexts:[],dataScopes:[],knowledge:["knowledge.mfg-quality@1.0.0"]}`） | `201` | `agr.mwz1d9wy0005ab324301` / `DRAFT` / `releaseId=rel.1795787077495`；**返回的 `allowedCapabilities` 只有四维**，`capabilityDigest=sha256:f89027e32b6237b06e9411f7bc29d25dcdc7ebe40c88b65c518a065b731499a3`（四维 canonical digest） |
| `POST …/agent-grants/{id}/submit` | `202` | 审批 `apr.mwz1d9y2.fe37c499659947fa`；`payloadHash=sha256:7b7511a0…8263a26` |
| `…/decision-nonce` + `…/decide` | `200` | `APPROVED` / `ACTIVATION_PENDING` |
| `POST …/agent-grants/{id}/activate` | `200` | `ACTIVE`，`releaseId=rel.1795787077495`，`allowedCapabilities={"skills":[],"tools":[],"contexts":[],"dataScopes":[]}` |

> **关键发现（A3 第 2 个阻断）**：Grant 创建入口没有接入 P1-5 的第 5 能力维度 `knowledge`。
> `governance/src/market/grant.ts` 的 `normalizeCapabilityManifest`（第 112–146 行）与
> `resolveRequestedCapabilities`（第 195–253 行）只处理 `skills/tools/contexts/dataScopes`，
> 请求中的 `knowledge` 被**静默丢弃**；`governance/src/delivery/grant-knowledge.ts` 头部注释（第 9–15 行）
> 已登记该偏差：knowledge 维度目前只在 DELIV 读侧投影（`attachGrantKnowledgeCapabilities`），
> “待 MKT 所有者把 knowledge 维度接入 Grant 创建入口”。
> 实测证据：`market_grant.allowed_capabilities` = `{"tools": [], "skills": [], "contexts": [], "dataScopes": []}`（无 `knowledge` 键）。
> 因此即使节点能力具备，Session 也会在 `SM_KNOWLEDGE_NOT_GRANTED` 处 fail-closed。本次未用 SQL 补 `allowed_capabilities` 绕过。
>
> **后续（2026-11-27，P1-3c）**：该偏差已修复并部署验证，见 §8.8 与
> [`p1-3c-grant-knowledge-wiring.md`](./p1-3c-grant-knowledge-wiring.md)。

#### 8.4.4 PDP policy（tenant-a 最小 KNOWLEDGE allow）

`POST /policy`（admin JWT，Fastify 根路径；与 P0-7 E2E-2 同一写法）：

```json
{"subject":"node.win.1","resource":"knowledge:knowledge.mfg-quality@1.0.0",
 "action":"knowledge.retrieve","dataScope":"tenant-a","effect":"allow"}
→ 200 {"id":"13",...,"data_scope":"tenant-a","effect":"allow"}
```

- 精确到单个节点、单个资产版本、单个动作、tenant-a 范围；无通配符，未给 `admin` 或其他主体加成。
- 该行与运行侧 PDP 口径对齐：`runtime-resolve.ts` 的资源为 `knowledge:${assetId}@${version}`（第 48 行），动作为 `knowledge.retrieve`（第 47/633 行），`scope=tenantId`（第 817 行），PDP 匹配 `policy.subject = ANY(roles/subjectId)` + `resource LIKE` + `action` + `data_scope`（`pdp.ts` 第 492–499 行）。
- 审计：`authz_log` `sec.policy.write` / `policy:13` / allowed=true（21:47:40.168Z），与 INSERT 同事务。

#### 8.4.5 Session（预期阻断，未绕过）

```text
POST /api/v1/market/sessions
{"tenantId":"tenant-a","orgPositionId":"pos.e37.quality","grantId":"agr.mwz1d9wy0005ab324301",
 "purpose":"TEST_FIXTURE Post-P1 C1/A3: …","resourceId":"dshres.tenant-a.node.win.1.dsh.win.1"}
→ HTTP 409
{"error":{"code":"SM_REQUIRED_ENTRY_UNAVAILABLE",
          "message":"required KNOWLEDGE entry knowledge.mfg-quality cannot be delivered: node capability gate is OFF",
          "details":{"entryRef":"knowledge.mfg-quality","entryType":"KNOWLEDGE",
                     "assetVersionId":"knowledge.mfg-quality@1.0.0","requiredCapability":"knowledge.reference.v1"}}}
```

| 事实 | 值 |
|---|---|
| 节点能力 | `node.win.1` = `["ontology.artifact.v1"]`；`node-ui-verify-01` = `[]`；**无任何节点上报 `knowledge.reference.v1`** |
| 能力常量 | `governance/src/delivery/capabilities.ts:89` `KNOWLEDGE_REFERENCE_NODE_CAPABILITY = 'knowledge.reference.v1'` |
| 门禁代码 | `governance/src/delivery/session-manifest.ts:611-630`（required KNOWLEDGE 在能力门被裁掉 → `SM_REQUIRED_ENTRY_UNAVAILABLE`） |
| 副作用 | `market_session` 中该 Grant 下 session 数 = `0`（无半成品会话） |

#### 8.4.6 清理与审计（审批/审计保留）

| 动作 | HTTP | 结果 |
|---|---|---|
| `POST …/listings/{id}/unlist`（`reason=TEST_FIXTURE_C1_A3_CLEANUP`） | `200` | `UNLISTED`，`unlistReason` 同上，`unlistedAt=2026-11-27T13:47:57.148Z` |
| `POST …/agent-grants/{id}/revoke`（同 reason） | `200` | `REVOKED`，`revokedAt=13:47:57.178Z` |
| 删除临时审批人 | — | `users`/`user_tenants`/`role_assignment` 各删除，复核行数 `0` |
| 保留 | — | 2 条审批（`apr.mwz1cs5c…`、`apr.mwz1d9y2…`，均 `APPROVED`/`ACTIVATION_PENDING`）、`policy#13`、全部审计；Grant/Session 测试夹具无残留 ACTIVE 状态 |

`authz_log` 审计链（本次，UTC）：

| 时间 | action | resource | allowed |
|---|---|---|---|
| 13:47:16.982 | `sec.approval.request` | `approval:apr.mwz1cs5c…` | t |
| 13:47:39.869 / .905 | `sec.approval.decide` | `approval:apr.mwz1cs5c…` | t |
| 13:47:39.934 | `mkt.listing.publish` | `market:listing:lst_0293f6e616df41d4` | t |
| 13:47:39.981 / 40.049 | `mkt.grant.request` | `market:grant:agr.mwz1d9wy0005ab324301` | t |
| 13:47:40.049 | `sec.approval.request` | `approval:apr.mwz1d9y2…` | t |
| 13:47:40.087 / .108 | `sec.approval.decide` | `approval:apr.mwz1d9y2…` | t |
| 13:47:40.138 | `mkt.grant.manage` | `market:grant:agr.mwz1d9wy…` | t |
| 13:47:40.168 | `sec.policy.write` | `policy:13` | t |
| 13:47:57.151 | `mkt.listing.unlist` | `market:listing:lst_0293f6e616df41d4` | t |
| 13:47:57.178 | `mkt.grant.revoke` | `market:grant:agr.mwz1d9wy…` | t |

### 8.5 阻断项与所需（未绕过）

| # | 阻断 | 事实 | 解除所需 |
|---|---|---|---|
| B1 | 节点缺 `knowledge.reference.v1` | `node.win.1.capabilities=["ontology.artifact.v1"]`；`POST /market/sessions` → `409 SM_REQUIRED_ENTRY_UNAVAILABLE` | **节点包/管理员窗口**：升级 node-agent 使其在心跳 capability 中上报 `knowledge.reference.v1`（`fleet-v1.ts` 心跳为 additive 字段），并重新 attestation。需单独节点卡（节点 `node.win.1`、目标 capability、DSH runtime 版本、回滚方式），本次未做、未伪造心跳 |
| B2 | Grant 创建入口缺 `knowledge` 维度 | 请求带 `knowledge` 仍被丢为四维（`grant.ts:112/195/646`；`grant-knowledge.ts:9-15` 已登记偏差） | **已修复（2026-11-27 P1-3c，commit `f0eab52`）**：MKT `normalizeCapabilityManifest`/`resolveRequestedCapabilities`/`createGrant`/`grantSnapshotForSession` 接入第五维；生产复验 `allowed_capabilities.knowledge` 落库、digest `sha256:caa7f543…` 由部署代码复算一致、Session 不再 `SM_KNOWLEDGE_NOT_GRANTED`（改由 B1 拦截）。见 §8.8 |
| B3 | Runtime Resolve 未验证 | 需 RIT 运行身份 + Session + 租约，当前无 Session | 依赖 B1/B2 + 节点运行时；D1 四项继续 **NOT RUN** |

> 即使 B1 解除，B2 未修时 Session 仍会在 `SM_KNOWLEDGE_NOT_GRANTED` fail-closed；两项都属“能力事实/代码事实”，本次均未用 SQL 或环境变量绕过（未设置 `knowledge.reference` 相关 env 开关、未改 `allowed_capabilities`）。
>
> **2026-11-27 更新**：B2 已修复（commit `f0eab52`，见 §8.8）。B1 仍未解除，因此 Session 仍 `409 SM_REQUIRED_ENTRY_UNAVAILABLE`
> （节点能力门先于 Grant-knowledge 授权门）；本次同样未绕过 B1。
>
> **2026-11-30 更新**：**B1 已关闭**（节点 `node.win.1` 心跳上报 `knowledge.reference.v1` 并经 DB 核验），B3 随之取得运行时证据，
> C1 最终 Session/Runtime 验收结果见 **§9**。

### 8.6 NOT RUN / 未覆盖

- SessionManifest 签发、Runtime Resolve（`knowledge.retrieve` 实际检索、D1 四项：检查项/来源版本追溯/未知不编造/权限）：**NOT RUN**（无 Session）。
- 节点包升级/能力上报/重新 attestation：**NOT RUN**（需节点卡）。
- 真实四眼审批：**NOT RUN**（审批人为临时 seed，已删除；不得作为生产准入结论）。
- `role.quality` 的 Runtime/Session 端到端浏览器验证、Subscription/Application 流程：**NOT RUN**（A3 明确不开放真实申请/订阅）。
- 未执行 `git push`（按授权仅本地提交）。
- 未验证 relist（代码无 relist 路由）、未改 `.env.prod` 其他配置、未改 `.env.prod` 持久状态。

### 8.7 证据文件与复现命令

治理面（`10.0.6.185`）：

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/backups/p1-20261127-214247` | 部署前 governance + console dist + `.env.prod` 备份 |
| `/opt/eaagp/backups/env.prod.c1-a3-20261127-214655` | A3 开窗前 `.env.prod` 基线（sha `044eb636…`） |
| `/opt/eaagp/evidence/post-p1-c1/a1-knowledge-publish.log` | A1 全量输出（含 `EVIDENCE` JSON） |
| `/opt/eaagp/evidence/post-p1-c1/a2-chain.log` | A2 全量输出（含 manifest/verify） |
| `/opt/eaagp/evidence/post-p1-c1/a3-open.log`、`a3-run.log`、`a3-run2.log`、`a3-close.log` | A3 开窗/链执行/续跑/关窗清理输出 |
| `/opt/eaagp/evidence/post-p1-c1/deploy-output.log`、`final-evidence.log` | 部署输出与最终状态采集 |
| `/opt/eaagp/backups/p1-20261127-233956` | P1-3c 部署前 governance + console dist + `.env.prod` + compose 备份 |
| `/opt/eaagp/evidence/p1-3c/deploy-output.log` | P1-3c 部署输出（备份、容器、healthz、迁移、接口回归） |
| `/opt/eaagp/evidence/p1-3c/grant-knowledge-session.log` | P1-3c 生产复验（Listing→Grant 五维→digest→Session 409→隔离诊断/对照→审计） |
| `/opt/eaagp/evidence/p1-3c/final-evidence.log` | P1-3c 最终状态（archive sha、`.env.prod` 恢复 sha、healthz、dist 标记、夹具终态、B1 节点能力） |

仓库：

| 路径 | 内容 |
|---|---|
| `deploy/deploy-p1.sh` / `deploy/rollback-p1.sh` | 部署与回滚（本次未回滚） |
| `deploy/post-p1-c1-knowledge-publish.mjs` / `deploy/post-p1-c1-chain.mjs` | A1 / A2 脚本（已随 `371cd41` 入库；本次未修改） |
| `deploy/post-p1-c1-a3-chain.mjs` | A3 续跑脚本（decide→publish→grant→policy→session；env：`LISTING_ID`/`APPROVAL_ID`/`PAYLOAD_HASH`） |
| `deploy/post-p1-c1-a3-cleanup.mjs` | A3 清理脚本（unlist + revoke；env：`LISTING_ID`/`GRANT_ID`） |
| 本文 §8 | 证据与阻断登记 |

关键复现命令（脱敏，`PW` 为 sudo 口令，`JWT_SECRET` 只在容器内使用）：

```bash
# 部署
git archive --format=tar.gz -o /tmp/p1-governance.tar.gz HEAD:governance
scp … /tmp/p1-governance.tar.gz ; EAAGP_SUDO_PW=… bash /tmp/deploy-p1.sh

# A1 / A2
docker cp post-p1-c1-knowledge-publish.mjs deploy-governance-1:/tmp/
docker exec deploy-governance-1 node /tmp/post-p1-c1-knowledge-publish.mjs
docker exec deploy-governance-1 node /tmp/post-p1-c1-chain.mjs

# A3（窗口内）
docker exec -e LISTING_ID=lst_0293f6e616df41d4 -e APPROVAL_ID=apr.mwz1cs5c.74fd58401e4949f2 \
  -e PAYLOAD_HASH=sha256:eb1af1f4…33ff7d5 deploy-governance-1 node /tmp/post-p1-c1-a3-chain.mjs
docker exec -e LISTING_ID=lst_0293f6e616df41d4 -e GRANT_ID=agr.mwz1d9wy0005ab324301 \
  deploy-governance-1 node /tmp/post-p1-c1-a3-cleanup.mjs
```

### 8.8 P1-3c：B2 修复与生产复验（2026-11-27）

> 完整记录：[`p1-3c-grant-knowledge-wiring.md`](./p1-3c-grant-knowledge-wiring.md)；契约说明：
> [`../contracts/phase2-p1-grant-knowledge-wiring.md`](../contracts/phase2-p1-grant-knowledge-wiring.md)。

| 项 | 结果 |
|---|---|
| 本地提交 | `f0eab52` `feat(p1-3c): Grant 第五维 knowledge 能力接线（MKT canonical/resolve/create/snapshot）`（未 push） |
| 类型检查 / 回归 | `tsc --noEmit` = 0 错；`market-grant` 15/15、`p1-mkt-application` 11/11、`p1-manifest-knowledge-context` 18/18、`p1-10-manifest-wiring` 13/13、`deliv-session-e2` 10/10、`p1-runtime-resolve` 18/18、`session-observability` 27/27 |
| 部署 | `git archive HEAD:governance`（sha256 `7e2fdff4…7bb937`）+ 现有 console dist → `/tmp/deploy-p1.sh`；备份 `/opt/eaagp/backups/p1-20261127-233956`；`healthz=200`；无新迁移 |
| 写入窗口 | `.env.prod` 基线 `044eb636…`（46 行）→ 开窗 `d70f5644…`（48 行，`MARKET_LISTING_ENABLED`/`MARKET_GRANT_ENABLED`）→ 关窗恢复 `044eb636…`；窗口内 healthz=200、关窗后写口 `403 FEATURE_DISABLED`、读口 200 |
| Grant（含 knowledge） | `agr.mwz5ictv2d8f7deb2883`：创建返回 `allowedCapabilities.knowledge=[{knowledgeId:"knowledge.mfg-quality",version:"1.0.0",contentDigest:"sha256:c9f343cb…"}]`；审批 `apr.mwz5icum…`（payloadHash `sha256:e675318b…`）；激活 `ACTIVE` |
| digest | `capability_digest=sha256:caa7f543cd3dab8aadb28e13a07c9d0ef56d30b5ecbb9b56fe696a072869cbca`，由部署的 `dist/market/grant.js` 复算一致 |
| DELIV 快照 | `grantSnapshotForSession.allowedCapabilities.knowledge=["knowledge.mfg-quality@1.0.0"]` |
| Session（真实 API） | `409 SM_REQUIRED_ENTRY_UNAVAILABLE`（`requiredCapability=knowledge.reference.v1`）——**B1 仍阻断，未绕过**；**不再是 `SM_KNOWLEDGE_NOT_GRANTED`** |
| 隔离诊断（SIMULATED 节点能力） | 真实 DB 快照 + 真实 ReleaseManifest → 签发成功，`capabilities.knowledge=["knowledge.mfg-quality@1.0.0"]`；反面对照（去掉 knowledge）→ `409 SM_KNOWLEDGE_NOT_GRANTED`（授权门仍生效） |
| 清理 | 两件夹具 `UNLISTED` + Grant `REVOKED`（epoch 1）；`market_session` 残留 0；审批/审计保留；节点能力未改 |

未覆盖：B1 节点能力（节点包/心跳/attestation）、真实 Session 端到端与 Runtime Resolve、浏览器验证、`npm test` 全量、`git push`。

---

## 9. 2026-11-30：B1 关闭 + C1 最终 Session/Runtime 验收（本次执行）

- 执行人：EAAGP 执行 Agent（Manager 授权：核验节点报告 + 受控窗口内 C1 最终验收；Human 已授权 A3）
- 环境：`10.0.6.185` / `deploy-governance-1`（Node 22.23.5，镜像 `deploy-governance`）/ `deploy-postgres-1`（`mfg_governance`，`mfg`）
- 仓库基线：`63c5121`（`docs(p1-3c): B2 knowledge 接线生产复验证据 + 运维记录`）；节点侧 `57113b3`（`feat(node): capability knowledge.reference.v1（p1-22）`）
- 执行窗口：`2026-11-30T09:41–09:47+08`（`01:41–01:47Z`）
- 边界：只开 `MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED` 两个写门，窗口结束按备份逐字节恢复；未改 `policy`、未改节点能力、未设任何绕过开关、未 SQL 补数据、未 push

### 9.0 结论摘要

| 项 | 结果 | 关键证据 |
|---|---|---|
| 节点报告 0009 | **✅ SUCCESS** | `node-task-0009-knowledge-capability`；`zipSha256=60f3b923…cb730`；`version=1.0.0-p1-22`；`capabilities=[knowledge.reference.v1, ontology.artifact.v1]` |
| 节点报告 0008 | **⚠️ PARTIAL（非 SUCCESS）** | `node-task-0008-machine-resident-config` = `PARTIAL`：`task-audit` 仅 `LogonTrigger`、缺 `AtStartup`、principal 为 `user Limited/Interactive`，`fix-0008-elevated.ps1` 需管理员 UAC 未执行；`backupXml=none`。**D-G 未完全关闭** |
| DB 能力事实 | **✅** | `node.win.1.capabilities=["knowledge.reference.v1","ontology.artifact.v1"]`，`last_seen=2026-11-30T01:41:51Z` |
| 资源资产态 | **✅** | `flt_dsh_resource` `dshres.tenant-a.node.win.1.dsh.win.1` = `VALID`（`01:34:11Z` 续期） |
| **B1** | **✅ 关闭** | `POST /api/v1/market/sessions` → **`202`** `ses.1796003057215.47865d6d` / `MANIFEST_READY`（此前固定 `409 SM_REQUIRED_ENTRY_UNAVAILABLE`） |
| SessionManifest KNOWLEDGE Entry | **✅** | `sman.1796003057215.4265548a`，entries `ROLE/KNOWLEDGE/POLICY/RUNTIME`，KNOWLEDGE Entry 含 `assetVersionId/indexBuildId/providerRef/digest/required/mandatory/accessScope` |
| Runtime Resolve + 真实 RAGFlow | **✅**（进程内调用部署包实现，见 §9.6） | `dataComplete=true`、3 条 items、`providerRef=ragflow-provider@1.0.0`、每条含 `sourceRef/sourceVersion/contentDigest`；`RAGFLOW_MODE=remote` |
| D1 四项 | **3 PASS / 1 GAP** | 见 §9.4（「未知不编造」缺相关性阈值/拒答信号） |
| 窗口关闭 | **✅** | `.env.prod` 恢复 `044eb636…`（46 行、`MARKET_*`=0、`BYTE_IDENTICAL=true`）；`healthz=200`；写口回归 `403 FEATURE_DISABLED` |
| 清理 | **✅** | Listing `UNLISTED`、Grant `REVOKED`、Session `TERMINATED`；审批 2 条 `APPROVED` 保留；`policy#13` 保留；`check-market-integrity: OK` |

### 9.1 节点报告核验（`/opt/eaagp/evidence/node-tasks/`）

| 项 | 0009 | 0008 |
|---|---|---|
| 文件 | `node-task-0009-knowledge-capability/20261130T013926102Z-1415d2c2-…json` | `node-task-0008-machine-resident-config/20261130T013926163Z-7c4909f1-…json` |
| `taskId` | `node-task-0009-knowledge-capability` | `node-task-0008-machine-resident-config` |
| `status` | **`SUCCESS`** | **`PARTIAL`** |
| 关键字段 | `zipSha256=60f3b9233137909e1c3a7fcae46a2c24e7d5b231c4253a90cc8209fc7dcba730`（200,251 B）、`version=1.0.0-p1-22`、`backupDir=C:\eaagp\backups\node-p1-22-20261130-093308`、attestation 续期至 `2026-11-30T13:34:11Z` | `machineValue=C:\eaagp\secrets\resident.env`、`taskPrincipal=user Limited/Interactive`、`triggers=LogonTrigger only (AtStartup missing)`、`backupXml=none`、`pendingAction=run fix-0008-elevated.ps1 elevated, then re-report SUCCESS` |
| 步骤 | `download-verify`/`backup`/`stop-resident`/`copy-payload`/`start-verify` 全 `SUCCESS` | `capture`/`set-machine-env`/`restart-verify` = `SUCCESS`；`task-audit` = **`PARTIAL`** |

> **核验结论**：0009 与任务书要求的 `status/taskId/zipSha256/version` 全部一致 ✅；**0008 为 `PARTIAL`，不能按 `SUCCESS` 记录**。
> 缺的是开机自启硬化（SYSTEM + AtStartup），属管理员 UAC 动作，本次未执行、未伪造；`RESIDENT_CONFIG` 机器级值本身已就位且驻留健康。

DB/资源复核（只读）：

```sql
-- node.capabilities / flt_dsh_resource.attestation_state
node.win.1                                | ["knowledge.reference.v1", "ontology.artifact.v1"] | enrolled
dshres.tenant-a.node.win.1.dsh.win.1      | VALID | updated_at=2026-11-30 01:34:11.072995+00
```

### 9.2 受控窗口（开 / 关，逐字节恢复）

| 阶段 | 值 |
|---|---|
| 开窗前基线（`09:43:54+08`） | `.env.prod` sha `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行，`MARKET_*`=0 |
| 备份 | `/opt/eaagp/backups/env.prod.p1-3c-c1-20261130T014354Z`（sha 同基线） |
| 开窗 | 追加第 47 行 `MARKET_LISTING_ENABLED=true`、第 48 行 `MARKET_GRANT_ENABLED=true` → sha `d70f5644ee39cfa9e036120fa0923556da25febf6aa7830593946b25f2507548`，48 行；`docker compose … up -d --no-deps governance`；`healthz=200`；容器内两开关 `true` |
| 关窗（`09:46:23+08`） | `cp -p <备份> .env.prod` → sha `044eb636…`、46 行、`MARKET_*`=0、`cmp` → `BYTE_IDENTICAL=true`；重建 `healthz=200`；容器内两开关空 |
| 关窗写口回归 | `POST /api/v1/market/listings` → **`403 FEATURE_DISABLED`**（`market.listing.enabled is off; write APIs are unavailable`）；`/healthz=200` |

### 9.3 Session 链（B1 关闭的直接证据）

脚本：`deploy/p1-3c-grant-knowledge-session.mjs`（容器内 `/tmp`，sha256 `45d1d82cfde5b6f94914e9ec24bee44e218f312338abf57187b0fcb1386dc3e7`）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/market/listings` | `201` | `lst_8cd48c99c72c4303` / `lrev_001` / `sha256:05e43dfc…c365266`；`capabilityManifest.knowledge=[{knowledgeId:"knowledge.mfg-quality",version:"1.0.0",contentDigest:"sha256:c9f343cb…39b61"}]` |
| `…/revisions/lrev_001/submit` | `202` | 审批 `apr.mx2lujo2.776c7cd1bec04d59`，`payloadHash=sha256:2019b19f…160245` |
| `…/decision-nonce` + `…/decide`（`00001509`，≠ 提交人 `00002018`） | `200` | `APPROVED` / `ACTIVATION_PENDING`（SoD 生效） |
| `…/listings/{id}/publish` | `200` | `PUBLISHED`（`lrev_002`） |
| `POST /api/v1/market/agent-grants` | `201` | `agr.mx2lujt8159158286a54`；`allowedCapabilities.knowledge` 保留；`capabilityDigest=sha256:caa7f543…869cbca` |
| `…/submit` + `decide`（`00002018`，≠ 申请人） | `202` / `200` | 审批 `apr.mx2lujul.2fe9b0113c3049eb`，`payloadHash=sha256:31cdcce7…729f349` → `APPROVED` |
| `…/activate` | `200` | `ACTIVE`，`releaseId=rel.1795787077495` |
| DB/digest 复算 | — | `market_grant.allowed_capabilities.knowledge` 落库；`capability_digest` 与 `dist/market/grant.js` 复算一致（`digestMatches=true`）；`grantSnapshotForSession` → `knowledge=["knowledge.mfg-quality@1.0.0"]` |
| **`POST /api/v1/market/sessions`** | **`202`** | **`ses.1796003057215.47865d6d` / `MANIFEST_READY`；`code=null`——B1 的 `409 SM_REQUIRED_ENTRY_UNAVAILABLE` 未再出现** |
| `7.diagnostic.granted`（SIMULATED 节点能力，隔离用） | — | `entryTypes=["ROLE","KNOWLEDGE","POLICY","RUNTIME"]`，`capabilities.knowledge` 保留 |
| `7.diagnostic.control`（同 Grant 去掉 knowledge） | — | `409 SM_KNOWLEDGE_NOT_GRANTED`（授权门仍 fail-closed） |

SessionManifest（`market_session_manifest`，只读回查）：

```json
{"sessionManifestId":"sman.1796003057215.4265548a",
 "digest":"sha256:ab6aba249e4ec7b0a8b1f9a5948742eb6dbcd12fdfdc0609263e44450601ef4b",
 "schemaVersion":"eaagp.session-manifest/v1","signingKeyId":"key.d0ceda756c995466",
 "entryTypes":["ROLE","KNOWLEDGE","POLICY","RUNTIME"],
 "knowledgeEntry":{"type":"KNOWLEDGE","ref":"knowledge.mfg-quality","assetId":"knowledge.mfg-quality","version":"1.0.0",
   "assetVersionId":"knowledge.mfg-quality@1.0.0","indexBuildId":"kib.24a4b086-8128-45da-ab2e-fc59588d75e5",
   "providerRef":"ragflow-provider@1.0.0","delivery":"REFERENCE","digest":"sha256:c9f343cb…39b61",
   "required":true,"mandatory":true,"accessScope":"tenant:tenant-a",
   "metadata":{"schemaVersion":"eaagp.knowledge/v2","indexBuildDigest":"sha256:07068ddf…","retrievalMode":"hybrid","aclRef":"acl.knowledge.mfg-craft@v5"}},
 "authorizationKnowledge":["knowledge.mfg-quality@1.0.0"]}
```

### 9.4 Runtime Resolve 与 D1 四项

调用：容器内以真实 RIT（`issueRuntimeIdentity`，`sub=runtime:node:node.win.1`、`aud=eaagp-runtime-resolve`、`scope=["knowledge.retrieve"]`、`tenantId=tenant-a`）调用部署包 `dist/delivery/runtime-resolve.js` 的 `resolveRuntimeReference`；`RAGFLOW_MODE=remote`（真实 RAGFlow，`10.0.3.82:9380`）。

| D1 项 | 判定 | 证据 |
|---|---|---|
| 1. 检查项正确 | **PASS** | 请求绑定 `sessionId/entryRef/assetVersionId/indexBuildId`；Entry 逐字匹配（`RT_ENTRY_*` 未触发）；`providerRef` 回显 `ragflow-provider@1.0.0`；`assetDigest=sha256:c9f343cb…`；`dataComplete=true`、`limitations=[]`；PDP 决策 `dec_c3ef701f…`、审计 `ra_834c183c424bd76384187737aebed28e` 均落库 |
| 2. 来源版本可追溯 | **PASS** | 3 条 items 分别含 `sourceRef`（文档名，如 `lc257a-0200-process-flow.xlsx`）、`sourceVersion=ds-8201d59d73d7`、逐条 `contentDigest`（如 `sha256:cb80c0bc…`）、`assetVersionId=knowledge.mfg-quality@1.0.0`、`locator.engineDatasetId=de1d384e…`/`engineIndexVersion=ds-8201d59d73d7`/`documentId`；全部可回溯到已签名的 Entry 与其索引构建 |
| 3. 未知不编造 | **GAP（不是 PASS）** | 无关查询（「火星基地量子发动机 XYZ-9981…反物质冷却剂规格」）仍返回 **3 条真实 chunk**、`dataComplete=true`、`limitations=[]`，仅相似度低（`0.236/0.227/0.224`）；**无相似度阈值、无拒答/「无匹配」信号**。说明：未编造文本（每条都带真实来源），但系统不会对未知问题表达「不知道」 |
| 4. 权限控制（PDP/audit） | **PASS** | 正面：`node.win.1` → `PERMIT / EXPLICIT_ALLOW`（`policy#13`：`knowledge:knowledge.mfg-quality@1.0.0` / `knowledge.retrieve` / `tenant-a`），`authorization_decisions` + `runtime_audit_event` 双写；反面：无策略节点 `node-ui-verify-01` 同资源同动作 → **`403 KNOWLEDGE_ACCESS_DENIED` / `NO_MATCHING_POLICY`**（`dec_f6869834…`、`ra_c01836af…` DENY） |

> 结论：D1 的 1/2/4 取得真机运行时证据；**第 3 项应登记为待改进项**（阈值/拒答信号属产品与检索策略变更，本次未改代码、未用任何方式伪造结果）。

### 9.5 清理与最终状态

| 动作 | 结果 |
|---|---|
| `POST …/listings/{id}/unlist`（`TEST_FIXTURE_P1_3C_CLEANUP`） | `200` `UNLISTED`（`unlisted_at=01:45:25.748965Z`） |
| `POST …/agent-grants/{id}/revoke` | `200` `REVOKED`；Session 随之 `TERMINATED`（`revocation_epoch=2`） |
| 保留 | 2 条审批（`apr.mx2lujo2…`/`apr.mx2lujul…`，`APPROVED`）、`policy#13`、全部 `authz_log`/`authorization_decisions`/`runtime_audit_event` |
| `market_listing` / `market_grant` / `market_session` | `UNLISTED=9` / `REVOKED=13` / `TERMINATED=67`；**`PUBLISHED=0`、`ACTIVE grant=0`** |
| 节点能力 / attestation | 未变：`["knowledge.reference.v1","ontology.artifact.v1"]` / `VALID` |
| `check-market-integrity.mjs` | **`OK`**（退出码 0；临时脚本副本已从容器 `/app` 删除） |
| `.env.prod` | `044eb636…`、46 行、`MARKET_*`=0，与备份 `BYTE_IDENTICAL` |
| 清理后复核 | 同一 Session 再 resolve → 被拒（`401 RUNTIME_IDENTITY_REQUIRED`）；Session 已 `TERMINATED`，无残留可用授权 |

### 9.6 方法与限制（必须随结论一并阅读）

1. **Runtime Resolve 走的是「部署包实现的进程内调用」，不是 HTTP `POST /api/v1/runtime/resolve` 入口**。
   原因：RIT 的合法来源是节点/服务身份（mTLS）或 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=true`；生产 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未开启、`AUTH_DISABLED=false`，**未为验收开启该绕过开关**。
   本次 RIT 由部署包的 `issueRuntimeIdentity` 真实签发（真实私钥、真实 claims），随后调用同一部署产物的 `resolveRuntimeReference`，覆盖 P1 RIT 校验 / P2 Session / P3 租约纪元 / P4-P5 Entry 与 Provider 回显 / P6 Grant / P8 PDP 与审计；唯一未覆盖的是 HTTP 入口本身。
   HTTP 入口的鉴权行为已单独取证：`admin JWT` → `401 RUNTIME_LEGACY_JWT_FORBIDDEN`；无凭据 → `401`。**HTTP 入口端到端标记 NOT RUN**（需节点侧 RIT 或另行授权的开关窗口）。
2. **PEP 运行身份模式为默认 `shadow`**（`.env.prod` 无 `RUNTIME_IDENTITY_MODE`，代码默认 `shadow`）。因此 RIT 校验失败的拒绝不会阻断（identity 置空），Session 已终止时投影为 `401 RUNTIME_IDENTITY_REQUIRED` 而非 `409 RT_SESSION_NOT_ACTIVE`。本次正面证据不受影响（有效 RIT 正常取得身份，PDP 为硬拒绝），但 **`enforce` 模式未验收**。
3. 未执行：节点开机自启硬化（0008 遗留）、浏览器 UI 验证、`npm test` 全量、`git push`。

### 9.7 证据路径

治理面（`10.0.6.185`）：

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/backups/env.prod.p1-3c-c1-20261130T014354Z` | 开窗前 `.env.prod` 基线（sha `044eb636…`） |
| `/opt/eaagp/evidence/p1-3c-c1/open-window.log` | 开窗（基线/备份/追加/healthz/容器开关） |
| `/opt/eaagp/evidence/p1-3c-c1/grant-knowledge-session.log` | Listing→Grant→**Session `202`**→隔离诊断/对照→审计 |
| `/opt/eaagp/evidence/p1-3c-c1/runtime-resolve.log` | SessionManifest、RIT、Resolve 3 条 items、未知查询、PDP 反例、决策与审计 |
| `/opt/eaagp/evidence/p1-3c-c1/cleanup.log` | unlist / revoke |
| `/opt/eaagp/evidence/p1-3c-c1/post-cleanup-denial.log` | 清理后复核（Session `TERMINATED`、resolve 被拒） |
| `/opt/eaagp/evidence/p1-3c-c1/close-window.log` | 关窗、sha 恢复、写口 `403` 回归 |
| `/opt/eaagp/evidence/p1-3c-c1/final-evidence.log` | 最终计数、审计行、`.env.prod` sha、容器状态 |
| `/opt/eaagp/evidence/p1-3c-c1/integrity.log` | `check-market-integrity: OK` + 夹具行 |
| `/opt/eaagp/evidence/p1-3c-c1/{grant-knowledge-session-script,runtime-resolve-script,rit-diagnostic}.mjs` | 本次运行的脚本副本 |

仓库：`deploy/p1-3c-grant-knowledge-session.mjs`、本文 §9。

### 9.8 遗留与建议

1. **0008 开机自启硬化**：`MfgDshNodeAgentResident` 仍为 `LogonTrigger` + `user Limited/Interactive`；需管理员 UAC 执行 `fix-0008-elevated.ps1`（SYSTEM + AtStartup）后重报 `SUCCESS`。→ **2026-11-30 12:38 CST 已由 0008 报告 `SUCCESS` 关闭（SYSTEM/ServiceAccount + AtStartup），见 §11.2**。
2. **D1-3 未知不编造**：建议为 `KNOWLEDGE_SEARCH` 增加最低相关性阈值/拒答信号（`dataComplete=false` + `limitations`），属产品策略变更，需单独授权。→ **2026-11-30 已由 D1-3 实现并在 `tenant-a` 验收环境校准；生产默认关闭，待生产策略评审（见 §13 与 [`p1-d1-3-relevance-refusal.md`](p1-d1-3-relevance-refusal.md)）**。
3. **HTTP 入口复核**：节点侧具备 RIT 签发路径后，用真实节点 RIT 跑一次 `POST /api/v1/runtime/resolve`，把 §9.6-1 的 NOT RUN 补齐。
4. **PEP enforce**：`RUNTIME_IDENTITY_MODE=enforce` 下的 Session 终止/租约过期投影（`409 RT_SESSION_NOT_ACTIVE` / `403 RT_LEASE_EXPIRED`）尚未验收。
5. 夹具 `lst_8cd48c99c72c4303`（`UNLISTED`）/ `agr.mx2lujt8159158286a54`（`REVOKED`）/ `ses.1796003057215.47865d6d`（`TERMINATED`）建议按既有口径补入 `p1-retained-test-assets-registry.md`（本次未改登记表）。

## 10. 2026-11-30：INV-01 关闭（node-agent 支持 Manifest KNOWLEDGE Entry，包 1.0.0-p1-23）

- 执行人：EAAGP 执行 Agent（Manager 授权：修 node-agent 白名单 + 出包 + 发布；**节点执行不在本次范围**）
- 仓库基线：`fff774f`（`docs(ops): B1 关闭 + C1 Session/Runtime 验收证据`）
- 边界：只改 `node-agent/`（协议/装载/测试/README）+ `docs/ops/`；**未改治理面代码、未改生产配置、
  未在节点执行、未 push、未创建/绕过 Grant / PDP / RIT**
- 任务卡：[`node-task-0010-knowledge-entry-support.md`](node-task-0010-knowledge-entry-support.md)（`taskId=node-task-0010-knowledge-entry-support`）

### 10.1 现象与根因

| 项 | 事实 |
|---|---|
| 现象 | 节点升级到 1.0.0-p1-22 后，日志报 `entries[1].type KNOWLEDGE is not a typed delivery type (INV-01)`（`MF_ENTRY_TYPE_UNSUPPORTED`） |
| 触发链 | 卡 0009 让节点心跳上报 `knowledge.reference.v1` → 治理面能力门放行 → SessionManifest 含 `KNOWLEDGE`（§9.3 的 `sman.1796003057215.4265548a`，entries `ROLE/KNOWLEDGE/POLICY/RUNTIME`）→ 节点验签阶段拒绝整份 Manifest，会话无法 Ready |
| 根因 | `node-agent/session-protocol.mjs::ENTRY_TYPES` 白名单只到 `…/RUNTIME/ONTOLOGY`，缺 P1-5 已冻结的 `KNOWLEDGE`（`CONTEXT` 同理）。p1-22 只补齐了**能力声明**，没有补**代码路径**，声明与实现不一致 |
| 不是 | 治理面签发错误、KNOWLEDGE 能力门回归、MKT/Grant 问题（治理面 `buildSessionManifest` 与 P1-5 契约一致） |

### 10.2 修复（`node-agent/`，代码路径与声明对齐）

| 文件 | 改动 |
|---|---|
| `session-protocol.mjs` | `ENTRY_TYPES` 追加 `KNOWLEDGE`/`CONTEXT`；`DELIVERY_BY_TYPE=REFERENCE`、`DEFAULT_MANDATORY`（KNOWLEDGE=false / CONTEXT=true）；新增 `normalizeReferenceEntry`：`assetId===ref`、`assetVersionId===<ref>@<version>`、`indexBuildId` 键必须存在（KNOWLEDGE 非空 / CONTEXT 显式 null）、`providerRef` 正则、`accessScope` 语法、`required===mandatory`、`metadata` 白名单（禁正文/chunk/endpoint/secret/用户清单、≤8 KiB）——与治理面 `normalizeReferenceEntry` 同口径；**未知类型仍 fail-closed** |
| `session-loader.mjs` | REFERENCE 通道对 KNOWLEDGE/CONTEXT **只登记引用**：不调用内容路由、不写文件（`materialized=false`、`registered=true`），字段 `assetVersionId/indexBuildId/providerRef/digest/required/accessScope` 写入 `loaded[]`，并汇总 `loadReport.knowledgeRefs[]`/`contextRefs[]` |
| `test/knowledge-reference.test.mjs` | 新增 8 项回归（见 10.3） |
| `test/ontology-compat.test.mjs` | `ENTRY_TYPES` 兼容矩阵断言更新 |
| `package.json` / `README.md` | 版本 `1.0.0-p1-23`；delivery 语义表 + 「Knowledge / Context 引用登记（P1-5）」 |

### 10.3 验证证据（本机 Windows，Node 22）

| 项 | 命令 | 结果 |
|---|---|---|
| node-agent 全量测试 | `node --test 'test/*.test.mjs'`（`node-agent/`） | **295/295 pass**（p1-22 为 287，新增 8 项 KNOWLEDGE 回归） |
| 新回归覆盖 | `test/knowledge-reference.test.mjs` | KNOWLEDGE accepted（契约 §1.2 冻结形状）/ 未知类型 `PLUGIN, knowledge, KNOWLEDGE_SEARCH, ONTOLOGIES` → `MF_ENTRY_TYPE_UNSUPPORTED` / 字段传递到 `loaded[]`+`knowledgeRefs`+Ready 证据 / 13 项结构 fail-closed / CONTEXT 同口径 / 可选降级 / KB·MEMORY 兼容 |
| 跨层哨兵（治理面） | `node --import tsx --test test/deliv-node-agent-protocol.test.mjs`（`governance/`） | **5/5 pass**（既有 wire 契约未漂移） |
| 跨层 KNOWLEDGE 全链（临时脚本，未提交） | 治理面 `buildSessionManifest`（含 KNOWLEDGE，`knowledgeDelivery:true`）→ 节点 `verifySessionManifest` → `createSessionProtocol.runSession`（装载+签名 Ready）→ 治理面 `validateReadyEvidence` | **PASS**：节点验签 9 项全 true；`loaded[KNOWLEDGE]={status:LOADED, assetVersionId:knowledge.mfg-quality@1.0.0, indexBuildId:kib.24a4b086-…, providerRef:ragflow-provider@1.0.0, accessScope:tenant:tenant-a, required:true, materialized:false}`；治理面 11 步全 true、`status=READY`、`lease=ACTIVE`；`sessionManifestDigest=sha256:c797effc…1a28` |
| 包校验 | `node deploy/pkg/verify-node-pkg.mjs deploy/dist/eaagp-node-pkg-1.0.0-p1-23.zip` | **15/15 PASS**（secret scan 0 findings，确定性归档，sibling manifest 一致） |
| 包尺寸 | — | 204939 B / 72 files / payload 497611 B，`payloadDigest=sha256:2c0981b528c5ea33cc720076ddd7e5ef536fc45089f20d360146dae9d165e660` |

包 sha256：

```text
134be5d3c5ce911db2e25dcc7d93663bb6612ab5877b8c768ee7b464e0ce5c4d  eaagp-node-pkg-1.0.0-p1-23.zip
```

> 跨层脚本只使用测试生成的 Ed25519 密钥与仓库内纯函数层（无 DB、无真实治理面 HTTP、无真实节点），
> 证明的是「wire 形状/签名/装载/Ready 判定一致」，**不替代**节点真机会话（10.5 NOT RUN）。

### 10.4 发布（Manager 侧，已完成）

| 项 | 值 |
|---|---|
| 服务器路径 | `/opt/eaagp/console/dist/tools/eaagp-node-pkg-1.0.0-p1-23.zip`（+ `.sha256` / `.manifest.json`，`0644`） |
| 服务器 sha256 | `134be5d3…e5c4d`（与本地一致，`sha256sum` 复核） |
| HTTP | `200`、`content-type: application/zip`、`content-length: 204939`（`curl` 下载后复算 sha 一致） |
| URL | `https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-23.zip` |
| 任务卡 | `node-tasks/node-task-0010-knowledge-entry-support.md`（见 [`node-task-0010-publish.md`](node-task-0010-publish.md)） |

### 10.5 NOT RUN / 未覆盖

1. **节点执行（升级到 p1-23）未执行**：需管理员 PowerShell + Human 窗口，按卡 0010 第 1～6 步执行；
   本次只交付包、卡片与证据。
2. **真机会话重跑未执行**：`POST /api/v1/market/sessions` → 节点 E-02/E-03（Ready `ACTIVE`）需在升级后
   的新窗口内验证；`INV-01` 的关闭在真机上的直接证据仍待回传。
3. **`CONTEXT` 端到端未验收**：节点代码路径已与治理面同口径，但治理面 `context.provider.v1` 能力门
   当前关闭（节点也不上报），本包不改该能力声明。
4. 场景 A（P1-9）：真实 RAGFlow 检索、Grant `knowledge` 维度、PDP `knowledge.retrieve`、RIT scope 均未在本卡范围。
5. 未执行 `git push`、未改 `.env.prod` / `resident.env`、未改任何生产配置。

### 10.6 回滚与下一步

- 节点回滚：卡 0010 §7（还原 `C:\eaagp\backups\node-p1-23-<stamp>`）；回滚后 KNOWLEDGE Entry 会重新
  fail-closed（已知旧行为，不是新故障）。
- 包回滚：`/opt/eaagp/console/dist/tools/` 保留 p1-22（`60f3b923…`）与 p1-21（`0537316a…`），按卡片切换 URL 即可。
- 下一步：Human 窗口执行卡 0010 → 回传 0010 报告 → 新建 TaskRun 验证 E-02/E-03（Ready `ACTIVE`）→
  再进入场景 A 的 MKT/PDP/RIT 缺口。
- **后续（2026-11-30 12:38 CST）**：卡 0010 已在节点执行并回传 `SUCCESS`（`version=1.0.0-p1-23`、`inv01=false`），真机 Session 达到 `READY`，见 §11。

---

## 11. 2026-11-30：0008/0010 核验 + C1 最终验收（本次执行）

- 执行人：EAAGP 执行 Agent（Manager 授权：节点已 SYSTEM+RIT ready；核验 0008/0010 并做 C1 最终验收）
- 环境：`10.0.6.185` / `deploy-governance-1`（Node 22.23.5）/ `deploy-postgres-1`（`mfg_governance`，`mfg`）；节点 `node.win.1`（`1.0.0-p1-23`）
- 仓库基线：`6778c6b`（`feat(node): Manifest KNOWLEDGE Entry（REFERENCE）支持 + 包 1.0.0-p1-23（INV-01）`）
- 执行窗口：`2026-11-30T12:41:53–12:44:12+08`（`04:41:53–04:44:12Z`）
- 边界：只开 `MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED` 两个写门并按备份逐字节恢复；未改 `policy`、未改节点能力、
  未设任何绕过开关、未 SQL 补数据、未创建新 Release、未 push

### 11.0 结论摘要

| 项 | 结果 | 关键证据 |
|---|---|---|
| 节点报告 0008 | **✅ SUCCESS** | `reportId=cd5818b1-f7bc-4da4-a5b1-3ccd989acb80`；`principal=SYSTEM/ServiceAccount`、`runLevel=Limited`、`atStartup=true`、`ritReady=true`、`residentHealthy=true` |
| 节点报告 0010 | **✅ SUCCESS** | `reportId=33bb48e5-660d-448a-b2f8-f1235a66db25`；`version=1.0.0-p1-23`、`inv01=false`、`ritReady=true` |
| DB 能力 / 资源态 | **✅** | `node.win.1.capabilities=["knowledge.reference.v1","ontology.artifact.v1"]`；`flt_dsh_resource` = `VALID`（04:35:29Z 续期） |
| **B1 / INV-01 / D-G** | **✅ 全部关闭** | B1：节点能力具备；INV-01：真机 Ready 证据中 KNOWLEDGE `LOADED`（非 fail-closed）；D-G：0008 SUCCESS |
| **Session** | **✅** | `POST /api/v1/market/sessions` → `202`；`ses.1796013746066.0c7ce8bd` 由 `MANIFEST_READY` → **`READY`**（节点装载并签 Ready 证据，会话创建后约 4s） |
| SessionManifest KNOWLEDGE Entry | **✅** | `sman.1796013746066.f1e2d8ba`；节点侧 `status=LOADED / registered=true / materialized=false`，**无 `INV-01`/`MF_ENTRY_TYPE_UNSUPPORTED`** |
| Runtime Resolve / RAGFlow | **✅** | 3 条 items、`dataComplete=true`、`providerRef=ragflow-provider@1.0.0`、`RAGFLOW_MODE=remote`；PDP `PERMIT` + 审计落库 |
| TaskRun + 工具调用 | **⚠️ 已执行但被授权门拒绝** | `run.1796013791165` 在节点执行完成（`AWAITING_REVIEW/GATED`）；`qms.tool.invoke` → **`TOOL_NOT_IN_ROLE_PACKAGE / MANIFEST_ENTRY_MISSING`**（具体阻断码，未绕过） |
| 窗口关闭 | **✅** | `.env.prod` 恢复 `044eb636…`（46 行、`MARKET_*`=0、`BYTE_IDENTICAL=true`）；`healthz=200`；写口 `403 FEATURE_DISABLED` |
| 清理 | **✅** | Listing `UNLISTED`、Grant `REVOKED`、Session `TERMINATED`；审批 2 条与审计保留；`check-market-integrity: OK` |

### 11.1 节点报告核验（`/opt/eaagp/evidence/node-tasks/`）

读取的是各自目录下**最新**（按 mtime）的 JSON，并与任务书给定的 `reportId` 逐字比对：

| 项 | 0008 | 0010 |
|---|---|---|
| 文件 | `node-task-0008-machine-resident-config/20261130T043809337Z-cd5818b1-f7bc-4da4-a5b1-3ccd989acb80.json` | `node-task-0010-knowledge-entry-support/20261130T043809372Z-33bb48e5-660d-448a-b2f8-f1235a66db25.json` |
| `reportId`（期望） | `cd5818b1-f7bc-4da4-a5b1-3ccd989acb80` ✅ | `33bb48e5-660d-448a-b2f8-f1235a66db25` ✅ |
| `status` | `SUCCESS` ✅ | `SUCCESS` ✅ |
| `finishedAt` | `2026-11-30T04:38:09.7708831Z` | `2026-11-30T04:38:09.7708831Z` |
| 步骤 | `capture` / `task-fix` / `resident-restart` / `verify` 全 `SUCCESS` | `download-verify` / `deploy` / `verify` 全 `SUCCESS` |
| `evidence` 必备字段 | `principal=SYSTEM/ServiceAccount` ✅、`runLevel=Limited` ✅、`atStartup=true` ✅、`ritReady=true` ✅、`residentHealthy=true`、`backupXml=C:\eaagp\backups\MfgDshNodeAgentResident-20261130-120637.xml`、`machineValue=C:\eaagp\secrets\resident.env` | `version=1.0.0-p1-23` ✅、`inv01=false` ✅、`ritReady=true` ✅、`backup=C:\eaagp\backups\node-p1-23-20261130-121428` |
| `index.jsonl` 末行 | `ts=2026-11-30T04:38:09.337Z` / `status=SUCCESS` / 同 `reportId` | `ts=2026-11-30T04:38:09.372Z` / `status=SUCCESS` / 同 `reportId` |

结论：两份报告均为 `SUCCESS` 且字段齐全，**不以口头/历史 PARTIAL 代替最新事实**；0010 的 `inv01=false` 与真机 Ready 证据一致（见 §11.4）。

### 11.2 D-G 关闭（0008）

- 0008 的 `task-fix` 明确记录：任务以**提升权限重注册**（`Principal UserId=SYSTEM LogonType=ServiceAccount RunLevel=Limited`，`LogonTrigger+BootTrigger` 均启用，旧 XML 已备份）。
- `resident-restart`：驻留进程以 SYSTEM/NT AUTHORITY 运行；`verify`：心跳就绪，RIT `scope=qms.tool.invoke,mkt.session.read`，QMS MCP 以 `tokenSource=rit` 注册。
- 对照 §8.5 / §9.8 的遗留条件（`LogonTrigger` + `user Limited/Interactive`、`backupXml=none`），本次已满足「SYSTEM + AtStartup + 有备份」的关闭口径——**D-G 关闭**（同 0008 卡 §7 的 Manager 记录口径）。

### 11.3 DB 能力与资源态（只读）

```sql
SELECT id, status, capabilities, last_seen, enrollment_status, revocation_epoch FROM node;
SELECT resource_id, attestation_state, updated_at FROM flt_dsh_resource;
```

| 项 | 值 |
|---|---|
| `node.win.1.capabilities` | `["knowledge.reference.v1", "ontology.artifact.v1"]`（`@>` 断言两项均 `true`） |
| `node.win.1.last_seen` | `2026-11-30 04:40:26.859Z`（执行前仍在心跳） |
| `node.win.1.status` / `enrollment_status` / `revocation_epoch` | `registered` / `enrolled` / `1` |
| `flt_dsh_resource dshres.tenant-a.node.win.1.dsh.win.1` | `attestation_state=VALID`，`updated_at=2026-11-30 04:35:29.253327Z`，`tenant_id=tenant-a` |

### 11.4 受控窗口与 Session 链（真实 API）

#### 11.4.1 窗口

| 阶段 | 值 |
|---|---|
| 基线（`12:41:53+08`） | `.env.prod` sha `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行，`MARKET_*`=0 |
| 备份 | `/opt/eaagp/backups/env.prod.p1-3c-c1-final-20261130T044153Z`（sha 同基线） |
| 开窗 | 追加第 47/48 行 `MARKET_LISTING_ENABLED=true` / `MARKET_GRANT_ENABLED=true` → sha `d70f5644…`，48 行；仅重建 `governance`；`healthz=200`；容器内两开关均 `true` |
| 关窗（`12:44:12+08`） | `cp -p <备份> .env.prod` → sha `044eb636…`、46 行、`MARKET_*`=0、`cmp` → `BYTE_IDENTICAL=true`；重建后 `healthz=200`；容器内两开关 `UNSET` |
| 关窗写口回归（`12:44:39+08`） | `POST /api/v1/market/listings`（容器内，admin JWT）→ **`403 FEATURE_DISABLED`**（`market.listing.enabled is off; write APIs are unavailable`） |

#### 11.4.2 Listing / Grant / Session

脚本：`deploy/p1-3c-grant-knowledge-session.mjs`（容器内 `/tmp`，`sha256=431fa8fd4b39acfd37ebdd6b4f9e84b80899f4231155d8fa0dfa630d54594cc1`）。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/market/listings`（`title=TEST_FIXTURE_P1_3C_KNOWLEDGE_GRANT`） | `201` | `lst_03597950bd7c46c7` / `lrev_001` / `sha256:05e43dfc…c365266`；`capabilityManifest.knowledge` 精确保留 |
| `…/revisions/lrev_001/submit` | `202` | 审批 `apr.mx2s7n9r.72af12dff47a4aed` |
| `…/decision-nonce` + `…/decide`（`00001509` ≠ 提交人 `00002018`） | `200` | `APPROVED` / `ACTIVATION_PENDING`（SoD 生效） |
| `…/listings/{id}/publish` | `200` | `PUBLISHED`（`lrev_002`） |
| `POST /api/v1/market/agent-grants`（`knowledge=[knowledge.mfg-quality@1.0.0]`） | `201` | `agr.mx2s7ndvff25e7accbf3`；`allowedCapabilities.knowledge` 保留；`capabilityDigest=sha256:caa7f543…869cbca` |
| `…/submit` + `decide`（`00002018`） | `202` / `200` | 审批 `apr.mx2s7nf2.0ad7405529bf448b`；`payloadHash=sha256:5dd314cf…4cd65` → `APPROVED` |
| `…/activate` | `200` | `ACTIVE`，`releaseId=rel.1795787077495` |
| DB / dist 复算 | — | `allowed_capabilities.knowledge` 落库；`capability_digest` 与 `dist/market/grant.js` 复算 `digestMatches=true`；`grantSnapshotForSession` → `knowledge=["knowledge.mfg-quality@1.0.0"]` |
| **`POST /api/v1/market/sessions`** | **`202`** | **`ses.1796013746066.0c7ce8bd` / `MANIFEST_READY`**；`lease.1796013746066.9b678ae4` |
| 节点装载后回读（`04:42:29Z`） | — | **`READY`**（`evidence_summary.status=READY`、`computedResult=READY`、`declaredResult=READY`） |

Session 装订事实：

| 项 | 值 |
|---|---|
| `session_manifest_id` | `sman.1796013746066.f1e2d8ba` |
| `manifest_digest` | `sha256:a36932bb3458303aad4a7681c17270efb9e41cfeb09d94fae3bbb6fab13b7f0b` |
| `entryTypes` | `["ROLE","KNOWLEDGE","POLICY","RUNTIME"]` |
| KNOWLEDGE Entry | `assetVersionId=knowledge.mfg-quality@1.0.0`、`indexBuildId=kib.24a4b086-8128-45da-ab2e-fc59588d75e5`、`providerRef=ragflow-provider@1.0.0`、`digest=sha256:c9f343cb…39b61`、`required=true`、`mandatory=true`、`accessScope=tenant:tenant-a` |
| Ready 证据 | `rev.1796013750108.4b8c1f9f`（`status=READY`，节点签名 `key.d21428fa20f92e7c`；`executorVersions={nodeAgent:"1.0.0", dsh:"0.2.2-rc.1"}`） |
| 节点装载明细 | KNOWLEDGE：`status=LOADED`、`registered=true`、`materialized=false`、`reference.*` 与 Manifest 逐字一致；**无 `INV-01` / `MF_ENTRY_TYPE_UNSUPPORTED`** |

> 说明：节点为独立 Windows 主机，治理面无法直接读取其文件系统日志；本节以**节点签名并上报的 Ready 证据**作为「节点已接受并装载 KNOWLEDGE Entry」的直接证据（旧节点在此处会 fail-closed `LOAD_FAILED`），并与 0010 报告的 `inv01=false` 互证。

### 11.5 Runtime Resolve 与 RAGFlow（真实检索）

调用：容器内以真实 RIT（`issueRuntimeIdentity`，`sub=runtime:node:node.win.1`、`aud=eaagp-runtime-resolve`、`scope=["knowledge.retrieve"]`、`tenant=tenant-a`）调用部署包 `dist/delivery/runtime-resolve.js`；`RAGFLOW_MODE=remote`。

| 项 | 结果 |
|---|---|
| 知识检索 | `ok=true`；3 条 items；`dataComplete=true`；`limitations=[]`；`providerRef=ragflow-provider@1.0.0`；`assetDigest=sha256:c9f343cb…39b61` |
| 来源可追溯 | 3 条均含 `sourceRef=lc257a-0200-process-flow.xlsx`、`sourceVersion=ds-8201d59d73d7`、逐条 `contentDigest`、`assetVersionId`、`locator.engineDatasetId=de1d384e…` |
| PDP | 正面：`node.win.1` → `PERMIT / EXPLICIT_ALLOW`（`dec_0bbaf042…`、`ra_2d1c8521…`，`policy#13`）；反面：`node-ui-verify-01` → **`403 KNOWLEDGE_ACCESS_DENIED / NO_MATCHING_POLICY`**（`dec_edfad9c2…`、`ra_090598f5…`） |
| D1-3（未知不编造） | **仍为 GAP**：无关查询返回 3 条真实 chunk（score `0.236/0.227/0.224`）、`dataComplete=true`、无拒答信号；未编造文本，但不会表达「不知道」 |

> 方法边界与 §9.6 相同：RIT 与 Resolve 均为**部署包实现的进程内调用**；HTTP `POST /api/v1/runtime/resolve` 入口未验收（生产未开 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`，未为验收开绕过开关）。

### 11.6 TaskRun 走节点执行 + 工具调用（具体阻断码）

脚本：`.tmp` 临时脚本（未入库），`POST /api/v1/task-runs` + `…/dispatch`，绑定上表 Session/Lease。

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/task-runs`（`assignmentId=asg.1795750681335`、`marketSessionId=ses.1796013746066…`、`leaseId=lease.1796013746066…`） | `200` | `run.1796013791165` / `PENDING` |
| `POST …/dispatch` | `200` | `DISPATCHING` |
| 节点执行 | — | `RUNNING` → **`AWAITING_REVIEW`**（`output_status=GATED`），约 17s；`runtime_instance_id=dsh.win.1`、`package_release_id=rel.1795746714033`、`role_package_id=role.qms-e2e@1.0.0`；`task_run_lease_binding` 指向本次 `lease`/`session` |
| 工具调用 `qms.search_quality_records`（`productNo=3000042352`、`batch=26092204`、`limit=3`） | — | **`DENIED`**：`code=TOOL_NOT_IN_ROLE_PACKAGE`、`reasonCode=MANIFEST_ENTRY_MISSING` |

落库证据：

| 项 | 值 |
|---|---|
| `tool_invocations` | `tinv_9a7b12291af9666d5c40603d6026cf1f` / `status=DENIED` / `result_status=DENIED` / `session_id=ses.1796013746066.0c7ce8bd` / `authz_decision_id=ad_tool_3117fd639bc871d559842e498fd87b8c` / `result_json={"code":"TOOL_NOT_IN_ROLE_PACKAGE","reasonCode":"MANIFEST_ENTRY_MISSING"}` |
| `authorization_decisions` | `ad_tool_3117fd63…`：`subject=node.win.1`、`resource=qms-tool:qms.search_quality_records`、`action=qms.tool.invoke`、`decision=DENY`、`reason=MANIFEST_ENTRY_MISSING` |
| `runtime_audit_event` | `ra_ad2524a3ac268e8a7f29ad4b581cdc32`：`qms.tool.invoke` / `DENY` / `MANIFEST_ENTRY_MISSING`（`04:43:15.617Z`） |
| 模型行为 | 工具被拒后原样报告错误码与 `reasonCode`，明确「未返回任何质量记录、不编造 recordId/defectType/description」，**未换参重试、未绕过** |

**结论（任务书口径）**：RIT + PEP 工具门**已被真实触发并生效**（不是未执行）；`qms.tool.invoke` 的成功未取得，阻断码为
**`TOOL_NOT_IN_ROLE_PACKAGE / MANIFEST_ENTRY_MISSING`**。根因是本次 TaskRun 走的角色包 `role.qms-e2e@1.0.0`
（release `rel.1795746714033`）的清单中未包含 `qms.search_quality_records` 的 TOOLS 条目——Knowledge 角色包
`role.quality@1.0.0` 的 ReleaseManifest entries 也只有 `ROLE/KNOWLEDGE/POLICY/RUNTIME`。要让该调用 PASS 需新建含
TOOLS Entry 的角色包/Release 并重新签发 Session（属生产发布变更，本次未授权、未执行、**未伪造成功**）。

> 对照：§9 之前同工具的调用曾出现 `NO_MATCHING_POLICY`；本次在 Knowledge Session 上下文下命中更前置的
> Manifest 条目缺失门（`MANIFEST_ENTRY_MISSING`），两者都是 PDP 硬拒绝，未被绕过。

### 11.7 清理与最终状态

| 动作 | 结果 |
|---|---|
| `POST …/listings/{id}/unlist`（`TEST_FIXTURE_P1_3C_CLEANUP`） | `200` `UNLISTED`（`unlist_reason=TEST_FIXTURE_P1_3C_CLEANUP`） |
| `POST …/agent-grants/{id}/revoke` | `200` `REVOKED`（`revocation_epoch=1`）；Session 随之 `TERMINATED`（`revocation_epoch=2`） |
| 保留 | 2 条审批（`apr.mx2s7n9r…` / `apr.mx2s7nf2…`，`APPROVED`）、`policy#13`、全部 `authz_log`（`1420/1421/1423/1426/1428/1429`）/`authorization_decisions`/`runtime_audit_event` |
| `market_listing` `PUBLISHED` | **0**（夹具 `UNLISTED`） |
| `market_grant` `ACTIVE` | **0**（夹具 `REVOKED`） |
| `market_session` 未终结 | **0**（夹具 `TERMINATED`） |
| 节点能力 / attestation | 未变：`["knowledge.reference.v1","ontology.artifact.v1"]` / `VALID` |
| `policy` 行数 | `1`（未新增） |
| `check-market-integrity.mjs`（`/app` 临时执行，已删除） | **`OK`**（退出码 0；无 ORPHANED_LISTING / 失效审批残留 / 非 PUBLISHED / 无效订阅） |
| `.env.prod` | `044eb636…`、46 行、`MARKET_*`=0、与备份 `BYTE_IDENTICAL` |
| `healthz` | `200` |

### 11.8 结论：C1 最终验收

| 验收项 | 判定 |
|---|---|
| 0008 / 0010 报告核验（SUCCESS + reportId + evidence） | **PASS** |
| DB 能力 `knowledge.reference.v1` + 资源 `VALID` | **PASS** |
| 登记/Listing/Grant/Session 创建（真实 API） | **PASS** |
| Session `READY` | **PASS** |
| SessionManifest KNOWLEDGE Entry 被节点装载、无 INV-01 | **PASS** |
| Runtime Resolve / RAGFlow 检索 | **PASS**（3 条 items、来源可追溯、PDP 允许/拒绝双向） |
| 受控窗口关闭 + sha 逐字节恢复 | **PASS** |
| 夹具 CLEANUP、审批/审计保留 | **PASS** |
| TaskRun 节点执行 + `qms.tool.invoke` | **BLOCKED**（`TOOL_NOT_IN_ROLE_PACKAGE / MANIFEST_ENTRY_MISSING`，非伪造） |
| D1-3 未知不编造 | **GAP**（无阈值/拒答信号，与 §9.4 一致） |

综合：**C1 的 Session/Manifest/Runtime Resolve 主链 PASS；工具调用因角色包缺 TOOLS Entry 阻断；0008/0010 核验通过，B1/INV-01/D-G 关闭。**

### 11.9 证据路径（治理面 `10.0.6.185`）

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/backups/env.prod.p1-3c-c1-final-20261130T044153Z` | 开窗前 `.env.prod` 基线（sha `044eb636…`） |
| `/opt/eaagp/evidence/p1-3c-c1-final/open-window.log` | 基线/备份/开窗/healthz/容器开关 |
| `/opt/eaagp/evidence/p1-3c-c1-final/grant-knowledge-session.log` | Listing→Grant→Session `202`→隔离诊断/对照→审计 |
| `/opt/eaagp/evidence/p1-3c-c1-final/runtime-resolve.log` | Manifest/KNOWLEDGE Entry、RIT、3 条 items、未知查询、PDP 反例、决策与审计 |
| `/opt/eaagp/evidence/p1-3c-c1-final/taskrun.log` | TaskRun 创建/派发 |
| `/opt/eaagp/evidence/p1-3c-c1-final/cleanup.log` | unlist / revoke |
| `/opt/eaagp/evidence/p1-3c-c1-final/close-window.log` | 关窗、sha 恢复、写口 `403` 回归 |
| `/opt/eaagp/evidence/p1-3c-c1-final/final-evidence.log` | 最终计数、审计行、节点能力/attestation、`.env.prod` sha |
| `/opt/eaagp/evidence/p1-3c-c1-final/integrity.log` | `check-market-integrity: OK` |

### 11.10 NOT RUN / 限制

1. 节点主机文件系统日志**未直接读取**（治理面无该节点 shell）；INV-01 关闭以节点签名的 Ready 证据 + 0010 报告为准。
2. HTTP `POST /api/v1/runtime/resolve` 入口、`RUNTIME_IDENTITY_MODE=enforce` 投影：**NOT RUN**（同 §9.6）。
3. `qms.tool.invoke` 成功路径需含 TOOLS Entry 的角色包/Release：**NOT RUN**（未授权生产发布变更）。
   → **2026-11-30 已由 §12 完成**（tenant-a 测试 RolePackage/Release，未做生产准入）。
4. 浏览器 UI 验证、`npm test` 全量、`git push`：**NOT RUN / 未执行**。
5. 临时脚本（`.tmp-eaagp/`）未入库；仅文档与既有 `deploy/p1-3c-grant-knowledge-session.mjs` 属可复现资产。

---

## 12. 2026-11-30：C1 Knowledge + Tool 同任务验收（tenant-a 测试资产，本次执行）

- 执行人：EAAGP 执行 Agent（Human 授权：tenant-a 验收环境新建含 TOOLS Entry 的测试 RolePackage/Release；不含生产发布/准入）
- 环境：`10.0.6.185` / `deploy-governance-1`、`deploy-postgres-1`（`mfg_governance`）；节点 `node.win.1`（`1.0.0-p1-23`）
- 仓库基线：`d22d4e8`；执行窗口：`2026-11-30T13:13–13:20+08`（`05:13–05:20Z`）
- 详细证据：[`p1-c1-knowledge-tool-e2e.md`](./p1-c1-knowledge-tool-e2e.md)

### 12.0 结论

**PASS**：固定 knowledge `1.0.0` + tool `1.0.1` → 测试 RolePackage `role.qms-e2e@2.0.0`（两维精确引用）→
BuildArtifact `ba.1796015493177`（`dependency_manifest` 含 knowledge+tools）→ 工件评估 `passed`
（`evr.1796015493193`，closure 含两资产）→ Release `rel.1796015493206` **ACTIVE** → ReleaseManifest
`rmf.1796015493296.85ada0c5`（**ROLE/TOOL/KNOWLEDGE/POLICY/RUNTIME**，`digestBound=true`/`signatureValid=true`）→
受控窗口内 Listing（tool+knowledge 五维）/Grant/Session **READY** → TaskRun `run.1796015774579` 走节点，
模型调用 `qms.search_quality_records` **成功**（`tool_invocations` `SUCCEEDED`、`qms.tool.invoke` `PERMIT`、
真实 3 条 `29274/29273/29272`），回答引用 RAGFlow 知识的 sourceRef/sourceVersion/assetVersionId/contentDigest。

### 12.1 关键事实

| 项 | 值 |
|---|---|
| RolePackage | `role.qms-e2e@2.0.0`，digest `sha256:7a8e8a79…61abc`；assets=`tools:[tool.qms.search_quality_records@1.0.1]` + `knowledge:[knowledge.mfg-quality@1.0.0]` |
| BuildArtifact | `ba.1796015493177`；`dependency_manifest.tools[0]` digest `80039f36…bebb4`、`knowledge[0]` digest `c9f343cb…39b61` |
| 工件评估 | `evr.1796015493193` / `passed`；`closureDigest=sha256:9ee4e1b0…beed9`；closure assets 两维均 passed |
| Release / Manifest | `rel.1796015493206` ACTIVE；`rmf.1796015493296.85ada0c5`，manifest digest `sha256:b7f6f98b…b7c29`，verify `true/true` |
| Listing / Grant | `lst_a3ca54dfd20a469e`（`lrev_002`）/ `agr.mx2tdj5i205cb8b3a9fc`；`capabilityDigest=sha256:a21e542f…c653`；审批 `apr.mx2tdj1b…`/`apr.mx2tdj6l…` |
| Session | `ses.1796015699924.459469b8` READY；`sman.1796015699924.41fe2e00`；`entryTypes=ROLE,TOOL,KNOWLEDGE,POLICY,RUNTIME` |
| 知识检索 | 2 条真实 RAGFlow items；`sourceRef=sip-…pdf`/`lc257a-…xlsx`、`sourceVersion=ds-8201d59d73d7`、逐条 contentDigest；审计 `knowledge.retrieve` PERMIT |
| TaskRun / 工具 | `run.1796015774579` → `AWAITING_REVIEW/GATED`；`tinv_1634d0e0306a5fbbdd728d4f4fbb4062` SUCCEEDED；decision `ad_tool_bc9342f6…` PERMIT；audit `ra_d387eab6…` PERMIT |
| 负向对照 | 策略资源名误用 asset id 时 `run.1796015726812` → `DENY / NO_MATCHING_POLICY`（工具未执行） |
| 清理 | Listing UNLISTED、Grant REVOKED、Session TERMINATED、测试 policy 删除；审批/审计保留；工具门恢复默认拒绝 |
| 最终关窗（05:20:41Z） | `.env.prod` `044eb636…`（46 行、0 个 `MARKET_*`、`BYTE_IDENTICAL=true`）；容器 `LISTING/GRANT/RELEVANCE=UNSET`；写口 `403 FEATURE_DISABLED`；`PUBLISHED=0/ACTIVE=0/open Session=0`；`policy=1`（仅 #13）；integrity OK |

### 12.2 发现与边界

1. **BuildArtifact contentDigest 不绑定 knowledge**：knowledge+tool 工件 `ba.1796015493177` 的 content_digest
   `sha256:2bbf8084…` 与既有 tools-only 工件完全相同；知识绑定由 ReleaseManifest KNOWLEDGE Entry + manifest
   contentDigest 承担。`digestBound=true` 为 manifest 级别，满足本轮验收；若要求工件级唯一闭包需另立变更。
   > **勘误（2026-11-30，ADR-0020）**：后续技术项 1 已新增 `eaagp.build-content-digest/v2`，knowledge 非空的新工件
   > 把精确 knowledge 依赖纳入 `content_digest`；本段描述的 `ba.1796015493177` 仍是 v1 历史工件，不重算、不重写。
   > 受控验证见 [`p1-buildartifact-knowledge-digest.md`](./p1-buildartifact-knowledge-digest.md)。
2. **知识使用方法边界**：节点仅装载 KNOWLEDGE REFERENCE；无面向模型的知识检索工具。本轮在任务前用真实 RIT +
   `resolveRuntimeReference` 取得真实片段并注入 TaskRun，模型引用来源；任务回合内自主检索与 HTTP resolve 入口未验收。
3. **工具 PDP 资源名**：`qms-tool:<runtimeToolName>`（`qms-tool:qms.search_quality_records`），不是 asset id。
4. **窗口并发事件**：05:17:49Z 另一执行体重新开窗并创建 `lst_e91e496323064670` 等夹具，导致一次 compose 命名冲突；
   我们未动其数据，恢复自身关窗。05:19:51Z 发现“文件已恢复、容器仍开窗 env”，已上报；05:20:41Z 由窗口归属 Agent
   重建后最终复核通过（容器 UNSET、写口 403、sha 逐字节一致、计数归零）。
5. NOT RUN：浏览器 UI、`npm test` 全量、`git push`、生产准入/正式四眼审批。

### 12.3 仓库资产

- `deploy/p1-c1-knowledge-tool-prepare.mjs`、`deploy/p1-c1-knowledge-tool-assign.mjs`、
  `deploy/p1-c1-knowledge-tool-e2e.mjs`、`deploy/p1-c1-window-probe.mjs`
- `docs/ops/p1-c1-knowledge-tool-e2e.md`（详细证据）
- 治理面证据：`/opt/eaagp/evidence/p1-c1-knowledge-tool/`（prepare、open/close、e2e、cleanup、chain-facts、final-verify 等）

## 13. 2026-11-30：D1-3 相关性阈值 + 证据不足拒答（实现 + tenant-a 校准）

- 执行人：EAAGP 执行 Agent（Human D1-3 授权：实现相关性阈值 + 拒答策略；先在验收环境实现/校准；完成测试集验证后再提交生产策略评审；不得默认开启生产）
- 详细记录：[`p1-d1-3-relevance-refusal.md`](p1-d1-3-relevance-refusal.md)
- 仓库基线：`d22d4e8`（本卡之前）；本次只改治理面 P9 之后 / P10 之前的证据判定，不动 RAGFlow 引擎、Knowledge schema/digest、PDP 与 HTTP 入口认证。

### 13.1 结论

| 项 | 结果 |
|---|---|
| 实现 | 新增 `governance/src/knowledge/relevance-gate.ts`；`runtime-resolve.ts` 在 P9 反伪造后判定证据充分性；响应新增 `refusal` / `relevance`；审计写 `reason_code` + `details.refusal/relevance` |
| 默认 | `KNOWLEDGE_RELEVANCE_GATE_ENABLED` 未设置 = off；租户白名单空 = 不生效；生产 `.env.prod` 无 `KNOWLEDGE_RELEVANCE_*` |
| 测试 | 纯函数 10/10；Runtime Resolve 25/25；相关回归 67/67；`tsc --noEmit` exit 0 |
| 真机校准（tenant-a） | 3 条已知问题 top score `0.5064 / 0.5029 / 0.4890` → 正常返回；无关问题 top score `0.2167` → `EVIDENCE_INSUFFICIENT`（`dataComplete=false`、`items=[]`、`threshold=0.35`、`policyVersion=d1-3-relevance-gate-v1`） |
| 来源可追溯 | 正常条目与拒答候选均保留 `sourceRef/sourceVersion/contentDigest`；拒答候选**不含正文** |
| 部署 | 新镜像 `deploy-governance:latest`（`sha256:0a89949e…`）；容器 `c3e11812…`；healthz `200`；源码/环境均有备份 |
| 回滚/关窗 | `.env.prod` 恢复 `044eb636…`（46 行，`BYTE_IDENTICAL=true`）；容器内 `MARKET_*` / `KNOWLEDGE_RELEVANCE_*` 全部 UNSET；写口 `403 FEATURE_DISABLED`；夹具 `UNLISTED/REVOKED/TERMINATED`，`PUBLISHED=0` / `ACTIVE grant=0` |
| 生产 | **未开启**；§9.4/§11.5 的 GAP 作为历史事实保留，D1-3 的生产策略评审仍待提交 |

### 13.2 证据路径

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/evidence/d1-3/open-window.log` | 基线 sha/行数、受控窗口 append、healthz |
| `/opt/eaagp/evidence/d1-3/grant-knowledge-session.log` | Listing→Grant→Session `202`、Grant knowledge 第五维、审计 |
| `/opt/eaagp/evidence/d1-3/relevance-calibration.log` | baseline/enforce × 4 查询、relevance/refusal、audit details |
| `/opt/eaagp/evidence/d1-3/cleanup.log` | unlist / revoke |
| `/opt/eaagp/evidence/d1-3/close-window.log` | sha 恢复、byte-identical、healthz、容器 env、写口 403、计数 |
| `/opt/eaagp/backups/d1-3-src-20261130T051615Z/` | 变更前源码备份（`runtime-resolve.ts` sha `9a29c961…`；`relevance-gate.ts` 当时不存在） |
| `/opt/eaagp/backups/env.prod.d1-3-20261130T051749Z` | 开窗前 `.env.prod`（sha `044eb636…`） |

### 13.3 NOT RUN / 限制

1. HTTP `POST /api/v1/runtime/resolve` 入口的真实节点 RIT 端到端：**NOT RUN**（同 §9.6；本次为部署包内进程调用）。
2. 浏览器/DSH 对 `refusal` 的展示：**NOT RUN**。
3. `npm test` 全量、`git push`、生产启用：**NOT RUN / 未执行**。
4. 校准只有 1 个知识库/租户、1 条无关问题；阈值泛化与生产评审项见详细记录 §5。

### 13.4 2026-12-01 补充：D1-3-OBS（配置可观测性 + 消费方终止性契约）

- 关闭 D2 缺口：`relevance.invalidConfig` 随响应/审计回显；非法配置（`ENABLED_NOT_BOOLEAN` / `MIN_SCORE_NOT_IN_0_1` / `ASSET_SCORE_THRESHOLD_NOT_IN_0_1`）输出结构化 WARN 日志（`MIN_SCORE` 非法明确提示阈值回退 0）；启动期也做一次校验告警。
- 审计 `details.sources` 补来源元数据（`chunkId/sourceRef/sourceVersion/contentDigest/score`，不含正文）。
- 消费方终止性契约：[`docs/contracts/d1-3-agent-refusal-termination.md`](../contracts/d1-3-agent-refusal-termination.md)。
- 测试（本机）：`p1-d1-3-relevance-gate` **10/10**、`p1-d1-3-observability` **6/6**、`p1-runtime-resolve` **35/35**、`tsc=0`。
- **生产未部署、未改 `.env.prod`、gate 仍默认关闭**；监控面板/告警规则与 Agent/UI 实现仍 **NOT RUN**。详见 [`d1-3-observability.md`](d1-3-observability.md)。

---

## 14. 2026-11-30：P1 四眼生产部署 + 只读验证 + G1 安全评审卡（本次执行）

- 执行人：EAAGP 执行 Agent（Human 授权：部署四眼审批代码 + 安排 G1 评审）
- 环境：`10.0.6.185`；`deploy-governance-1`（Node 22）、`deploy-postgres-1`（PostgreSQL 16，`mfg_governance`）
- 仓库基线：`2ff2b67`（含 `2218c1b` 四眼、`f84c1b4` HTTP resolve 测试）；数据窗口：`2026-11-30T06:58–07:00Z`
- 范围：仅治理面源码镜像；**不改 `.env.prod`、不改 compose、不切 enforce、不开任何 gate**
- 部署方式：`git archive HEAD:governance` → `/tmp/p1-governance.tar.gz` → `/tmp/deploy-p1.sh`（备份 → 解包 → 同步 → `docker compose up -d --build governance`）

### 14.0 结论

| 项 | 结果 |
|---|---|
| 备份 | `/opt/eaagp/backups/p1-four-eye-20261130T065842Z`（governance + `.env.prod` + compose，331M） |
| 镜像 | 前 `sha256:37513fe7…` → 后 `sha256:1e01f243…`（`deploy-governance:latest`） |
| 容器 | running，`RestartCount=0`，StartedAt `2026-11-30T06:59:22Z` |
| healthz | **200**（启动瞬时 502，第 2 次探测 200） |
| 迁移 | 部署前 **69** → 部署后 **69**；最新仍为 `migration-v63-p1-knowledge-context-schema-tighten.sql`（2026-11-26 03:21Z）→ **本次无新增迁移** |
| 四眼生效（只读） | 容器内 `SEC_APPROVAL_FOUR_EYES_COUNT=2`；`market-agent-grant=2`、`market-listing-review=2`、`market-automation-subscribe=1`、`market-grant-bulk-revoke=2`、`market-install=1` |
| 历史数据兼容 | `approvals` 现网 30 行全部 `required_approver_count=1`（不追溯；只影响新审批） |
| 测试重跑 | `sec-approvals-four-eye.test.mjs` **10/10 pass**（embedded PostgreSQL 18.4，23.5s） |
| 生产未改变 | `.env.prod` sha `044eb636…`、46 行；`MARKET_*` / `RUNTIME_IDENTITY_MODE` / `KNOWLEDGE_RELEVANCE_*` 未设置；写口 `403 FEATURE_DISABLED` |
| 真实双人四眼验收 | **NOT RUN**（未创建模拟审批、未代替真人；见 §14.6） |
| G1 | 评审卡已产出：`g1-runtime-resolve-bearer-gate-review.md`；**未改代码** |

### 14.1 部署输入与备份

| 项 | 值 |
|---|---|
| 归档 | `git archive --format=tar.gz HEAD:governance`；`2,144,526` bytes、651 条目；sha256 `68c1f9579b7df62e806e788dc040aeaca909b9bf960618429c542dacb5b5f4bb` |
| 服务器路径 | `/tmp/p1-governance.tar.gz`（sha 与本地一致）、`/tmp/deploy-p1.sh` |
| 源码备份 | `/opt/eaagp/backups/p1-four-eye-20261130T065842Z/governance`（331M） |
| 环境备份 | 同目录 `.env.prod`（sha `044eb636…`）、`docker-compose.prod.yml` |
| 回滚 | 恢复备份 governance → `cd /opt/eaagp/deploy && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance` → healthz 200；无迁移回退 |

### 14.2 镜像 / 容器 / 健康

```
before: imageID=sha256:37513fe7462fcaa3911a3a766ac5085b8d7a12c168ebe43fd7903cc0db632d51
after : imageID=sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490
        created=2026-11-30T06:59:10Z started=2026-11-30T06:59:22Z restart=0 status=running
healthz=200（http://127.0.0.1:8080/healthz）
```

### 14.3 迁移状态（容器启动自动应用）

```
schema_migrations count = 69（部署前 69）
latest applied_at = 2026-11-26 03:21:00.036248+00
latest filename   = migration-v63-p1-knowledge-context-schema-tighten.sql
```

### 14.4 四眼生效的只读证据（未创建任何审批）

- 主机源码（`/opt/eaagp/governance/src/sec-approval-kinds.ts`）：
  - `317:export const SEC_APPROVAL_FOUR_EYES_COUNT = 2;`
  - `355: market-agent-grant … requiredApproverCount: SEC_APPROVAL_FOUR_EYES_COUNT`
  - `369: market-listing-review … requiredApproverCount: SEC_APPROVAL_FOUR_EYES_COUNT`
- 容器已部署产物（`node --input-type=module` 导入 `/app/dist/sec-approval-kinds.js`）：

| kind | status | requiredApproverCount |
|---|---|---|
| market-agent-grant | REGISTERED | **2** |
| market-listing-review | REGISTERED | **2** |
| market-automation-subscribe | REGISTERED | 1（本期范围外，保持单票） |
| market-grant-bulk-revoke | PROPOSED_NOT_REGISTERED | 2 |
| market-install | DEPRECATED | 1 |

- 现网 `approvals`：`required_approver_count=1` 共 **30 行**（历史行不追溯；新审批按 2 票）。
- 说明：四眼计数写死在代码注册表，无运行时环境变量可降级；本轮未新增迁移。

### 14.5 测试重跑（本机 Windows，非生产验收）

```powershell
cd 'E:\work\deepseek harness\governance'
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/sec-approvals-four-eye.test.mjs
```

结果：`tests 10 / pass 10 / fail 0`（embedded PostgreSQL 18.4；测试身份 `u.approver.a/b`、`u.reviewer.a/b`）。
日志中的 23505 `approval_decisions_approver_uq` 是“唯一索引兜底”用例的预期报错，不是失败。

> 测试夹具声明：嵌入式 PostgreSQL + 测试身份，**不构成生产验收结论**。

### 14.6 生产未改变（部署后复核，06:59:57Z）

| 检查 | 结果 |
|---|---|
| `.env.prod` sha | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`（46 行，未变化） |
| `MARKET_*` | **0 条**（全部未设置） |
| `RUNTIME_IDENTITY_MODE` | 未设置（保持 shadow 默认） |
| `RUNTIME_IDENTITY_RELEVANCE` / `KNOWLEDGE_RELEVANCE_*` | 未设置（相关性门默认 off） |
| 容器 env | 仅 `AUTH_DISABLED=false`（另 `RUNTIME_IDENTITY_PRIVATE_KEY_FILE` / `RUNTIME_IDENTITY_KEY_PURPOSE` 为既有 RIT 配置，未改） |
| 写口 gate | `POST /api/v1/market/listings`（admin JWT，空 body）→ **403 `FEATURE_DISABLED`**（`market.listing.enabled is off`） |
| HTTP resolve 无凭据 | `POST /api/v1/runtime/resolve` → **401 `{"error":"unauthorized"}`**（全局门，先于路由；G3 形态，G1 仍在） |

### 14.7 G1 安全评审卡（本次产出，不修代码）

- 文件：[`g1-runtime-resolve-bearer-gate-review.md`](./g1-runtime-resolve-bearer-gate-review.md)
- 状态：**OPEN**，责任人 **Architect + SEC**
- 问题：全局 Bearer RIT 门只接受 `aud=eaagp-gateway`，resolve 路由要求 `aud=eaagp-runtime-resolve`，纯 Bearer 无法同时满足
- 选项：A 全局门受众白名单 / B 路由专用门（默认 gateway，倾向待评审）/ C 维持仅 mTLS
- 本轮仅记录与评审输入：**未修改 `index.ts` / `runtime-resolve.ts`、未改生产 gate**
- 已部署产物仍含该冲突常量（`dist/index.js` 含 `eaagp-gateway`；`dist/delivery/runtime-resolve.js` 含 `eaagp-runtime-resolve`），与代码基线一致

### 14.8 证据路径

治理面 `/opt/eaagp/evidence/p1-four-eye-deploy/20261130T065842Z/`：

| 文件 | 内容 |
|---|---|
| `baseline.log` | 部署前镜像/容器/env sha/四眼注册表/迁移 |
| `deploy.log` | 备份、归档校验、源码同步、构建/启动、healthz、post 状态 |
| `compose-build.log` | `docker compose up -d --build governance` 完整构建日志 |
| `verify.log` | 部署后只读复核（sha、gate、四眼、迁移、写口 403、resolve 401） |

仓库：

| 路径 | 内容 |
|---|---|
| `docs/ops/g1-runtime-resolve-bearer-gate-review.md` | G1 评审卡 |
| `docs/ops/post-p1-execution-evidence.md` | 本节 |
| `docs/ops/p1-four-eye-approval.md` | 四眼实现/测试卡（顶部已加部署状态说明） |

### 14.9 NOT RUN / 未覆盖

1. **真实双人四眼验收**：未用两名真实生产账号完成 listing/grant 全链路审批；**未创建模拟审批、未代替真人**。
2. **生产审批写入**：未创建任何审批行；现网审批数据 0 变更。
3. `RUNTIME_IDENTITY_MODE=enforce`：未切换（D2 范围，需 Human 另行授权）。
4. 全量 `npm test` / `test:core`、浏览器 UI：未执行。
5. G1 修复：未实施，待 Architect + SEC 评审与 Human 授权。

---

## 15. 2026-11-30：BuildArtifact contentDigest v2 节点包（1.0.0-p1-24，本次执行）

- 执行人：EAAGP 执行 Agent（Human 授权：确认节点门控 + 升版本/出包/发布 + 文档；**节点执行不在本次范围**）
- 仓库基线：`2ff2b67`（`feat(build): bind knowledge dependency into BuildArtifact contentDigest`）
- 边界：只改 `node-agent/package.json`、`node-agent/README.md` 与 `docs/ops/`；**未改治理面代码/生产配置/DB**；
  未在节点执行、未创建/绕过 Grant / PDP / RIT
- 任务卡：[`node-task-0011-build-content-digest-v2.md`](node-task-0011-build-content-digest-v2.md)
  （`taskId=node-task-0011-build-content-digest-v2`）

### 15.1 背景与根因

| 项 | 事实 |
|---|---|
| v2 口径 | 2ff2b67 起，knowledge 非空的新 BuildArtifact 写 `dependency_manifest.contentDigestSchema='eaagp.build-content-digest/v2'` + `knowledge[{assetId,assetVersionId,version,digest}]`，`content_digest` 覆盖 knowledge（ADR-0020） |
| 节点侧 | `deploy()` 用 `artifactPayload()` 复算 `digestOf(payload)` 并与 `content_digest` 比对，不一致即 `digest mismatch`（fail-closed，不激活） |
| 根因 | p1-23 包（源 `6778c6b`）的 `artifactPayload()` 只有 v1 四字段（`patch/profileBundleRefs/compilerVersion/runtimeVersion`），对 v2 工件必然算出与治理面不同的摘要 |
| 修复 | p1-24 包含 2ff2b67 的 marker 门控：仅 v2 + knowledge 非空时追加 `contentDigestSchema`/`knowledge`（按 `assetVersionId` code-point 排序去重）；历史工件 payload 逐字节不变、读取不重算 |
| 不是 | KNOWLEDGE Entry/能力门回归、MKT/Grant 问题、治理面签发错误 |

### 15.2 改动

| 文件 | 改动 |
|---|---|
| `node-agent/node-agent.mjs` | 2ff2b67 已含 `BUILD_CONTENT_DIGEST_SCHEMA_V2` 与 `artifactPayload()` 版本门控（包内核对：line 863/888/891）；本卡未改代码 |
| `node-agent/test/artifact-contract.test.mjs` | 2ff2b67 已含 v2/legacy 回归；本卡未改 |
| `node-agent/package.json` | `1.0.0-p1-23` → `1.0.0-p1-24` |
| `node-agent/README.md` | 测试计数 295 → 296；补充 v2 门控与历史工件兼容说明 |

> 范围确认：p1-24 相对 p1-23 的**行为差异只有** v2 摘要复算；p1-23 已交付的 KNOWLEDGE/CONTEXT REFERENCE
> 通道、ONTOLOGY、RIT、QMS/ERP MCP 均原样保留。

### 15.3 验证证据（本机 Windows，Node 24.19.0）

| 项 | 命令 | 结果 |
|---|---|---|
| node-agent 全量测试 | `node --test 'test/*.test.mjs'`（`node-agent/`） | **296/296 pass**（p1-23 为 295，2ff2b67 新增 1 项 v2 门控；本次复跑两次一致） |
| 包构建 | `node deploy/pkg/build-node-pkg.mjs --version 1.0.0-p1-24` | 72 files / payload 499672 B；`payloadDigest=sha256:984c4703ca2869f55b973fa4d8678f26170fdfae9ec073245ba00f06a7c8708d`；secret scan 0 findings |
| 包校验 | `node deploy/pkg/verify-node-pkg.mjs deploy/dist/eaagp-node-pkg-1.0.0-p1-24.zip` | **15/15 PASS**（确定性归档、无凭据文件、manifest/载荷一致） |
| 包内核对（解包后） | `package.json` + `Select-String` | `version=1.0.0-p1-24`；`eaagp.build-content-digest/v2` 命中 3 行（863/888/891） |
| 旧包对照（只读） | `git show 6778c6b:node-agent/node-agent.mjs` | 无 `contentDigestSchema`/v2 常量 → 证实 p1-23 不含门控 |
| 治理面 v2 工件（只读 DB） | `SELECT … FROM build_artifact ORDER BY created_at DESC` | `ba.p1bakd.1796019003116.knowledgetool` = `sha256:704f7be9…`（v2）、`.knowledgeonly` = `sha256:00f9703b…`（v2）、`.toolsonly` = `sha256:2bbf8084…`（v1，无 marker） |

包 sha256：

```text
9ba1b281aee36389fab7b6031f272d0f4d35785bfdc0f4c1ce434d5b1ee2b38f  eaagp-node-pkg-1.0.0-p1-24.zip
```

### 15.4 发布（Manager 侧，已完成）

| 项 | 值 |
|---|---|
| 服务器路径 | `/opt/eaagp/console/dist/tools/eaagp-node-pkg-1.0.0-p1-24.zip`（+ `.sha256` / `.manifest.json`，`0644`） |
| 服务器 sha256 | `9ba1b281aee36389fab7b6031f272d0f4d35785bfdc0f4c1ce434d5b1ee2b38f`（`sha256sum` 复核） |
| HTTP | `200`、`content-type: application/zip`、`size_download: 205653`；`curl` 下载后复算 sha 一致 |
| URL | `https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-24.zip` |
| 任务卡 | `node-tasks/node-task-0011-build-content-digest-v2.md`：sha256 `c84dff08…f5d5`、13011 B、HTTP `200` + `text/markdown; charset=utf-8`；见 [`node-task-0011-publish.md`](node-task-0011-publish.md) |

### 15.5 NOT RUN / 未覆盖

1. **节点升级到 p1-24 未执行**：需管理员 PowerShell + Human 窗口，按卡 0011 §2–§7 执行。
2. **v2 工件真机激活未执行**：需把含 v2 工件的 Release 绑到 `node.win.1`，验证 `deploy()` 摘要一致与激活；
   本次只有包内代码门控 + 治理面 v2 工件只读事实。
3. `CONTEXT` 端到端、场景 A（P1-9）的 MKT/PDP/RIT 缺口：不在本卡范围。
4. 治理面全量 `npm test` 未在本轮重跑（本轮只跑 node-agent 全量 + 包校验）。
5. 未改 `.env.prod` / `resident.env` / 生产配置；未执行生产准入。

### 15.6 回滚与下一步

- 节点回滚：卡 0011 §8（还原 `C:\eaagp\backups\node-p1-24-<stamp>`）；回滚到 p1-23 后 v2 工件会
  `digest mismatch`（已知旧行为，不是新故障）。
- 包回滚：静态目录保留 p1-23（`134be5d3…`）、p1-22（`60f3b923…`），按卡片切换 URL 即可。
- 下一步：Human 窗口执行卡 0011 → 回传 0011 报告 → 受控绑定 v2 Release 验证真机激活 →
  再评估 v2 构建策略的生产准入。

## 16. 2026-12-01：v2 工件 Release + tenant-a 真机激活（本次执行）

- 执行人：EAAGP 执行 Agent（Human 授权：安排 v2 工件 Release + tenant-a 受控真机激活；**不涉生产准入**）
- 仓库基线：`2f3fb5d`（`feat/eaagp001-ontology-skill`）
- 环境：治理面 `10.0.6.185`，`deploy-governance-1`（image `1e01f243…`，Node 22.23.5）、`deploy-postgres-1`（`mfg_governance`）；
  节点 `node.win.1`（包 **1.0.0-p1-24**，能力未变）
- 详细证据：[`p1-ba-kd-v2-activation.md`](p1-ba-kd-v2-activation.md)

### 16.1 结论

| 项 | 结果 |
|---|---|
| v2 工件 → 评估 → PackageRelease → 状态机 → ReleaseManifest → verify | **PASS** |
| 受控窗口（`MARKET_LISTING_ENABLED` + `MARKET_GRANT_ENABLED`）开/关与 `.env.prod` 逐字节恢复 | **PASS** |
| 节点激活 v2 工件（`observed_digest=sha256:704f7be9…`） | **PASS**（21.0s，`ready`） |
| 同节点切回历史 v1 工件（`sha256:2bbf8084…`） | **PASS**（27.1s，`ready`） |
| Listing/Grant/Session/TaskRun（tenant-a） | **BLOCKED**（四眼 2 票 + 仅 2 个 active 身份 + SoD；未绕过） |

### 16.2 关键事实

| 项 | 值 |
|---|---|
| 工件 | `ba.p1bakd.1796019003116.knowledgetool`；`sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538`；marker `eaagp.build-content-digest/v2` |
| 评估 | `evr.1796089372536` / `passed`；closure knowledge+tools 均 `passed` |
| Release | `rel.1796089372559` / `ACTIVE`（revision 6）；`ed25519` / `key.00b0ae8b8f0946d0`；digest `704f…` |
| Manifest | `rmf.1796089372663.43375049`；`ROLE,TOOL,KNOWLEDGE,POLICY,RUNTIME`；`releaseContentDigest=704f…`；`digestBound=true`、`signatureValid=true` |
| 真机激活 | `asg.1795750681335`：v2 `observed_digest=704f…`（01:46:11Z，`ready`）；切回 v1 `observed_digest=2bbf…`（01:46:45Z，`ready`） |
| 窗口 | 基线 `044eb636…`（46 行）→ 开窗 `d70f5644…`（48 行）→ 关窗 `044eb636…`、`BYTE_IDENTICAL=true`、容器开关 `UNSET`、写口 `403 FEATURE_DISABLED` |

### 16.3 四眼阻断（可复现的 env 事实）

部署 image `1e01f243…` 起 `market-listing-review` / `market-agent-grant` 均要求
`requiredApproverCount=2` 且申请人不可自批；环境 `users` 仅 `00002018`、`00001509` 两个 active 身份。
本轮真实 API 结果：申请人 `403 APPROVAL_SOD_VIOLATION`；唯一其他审批人第一票 `200 PENDING 1/2`
（`pendingCode=APPROVAL_SECOND_APPROVER_REQUIRED`）、第二票 `409 APPROVAL_SECOND_APPROVER_REQUIRED`；
Grant `409 GRANT_VERSION_NOT_PUBLISHED`；unlist `409 LISTING_NOT_UNLISTABLE`。未创建模拟审批、未伪造主体、未改四眼配置。

保留项：`lst_0a10a613a61b4420`（`IN_REVIEW`）+ `apr.mx41brqz.6d4616746a5343db`（`PENDING`，`1/2`，
`expires_at=2026-12-02T01:45:20Z`）；API 无 DRAFT/IN_REVIEW 删除或 unlist 路径，未用 SQL 清理。

### 16.4 最终状态（01:47Z）

`.env.prod` = `044eb636…`（46 行、`MARKET_*`=0、`BYTE_IDENTICAL=true`）；容器 `LISTING/GRANT=UNSET`；
`PUBLISHED listing=0`、`ACTIVE grant=0`、未终结 Session=0、`policy=1`、`ACTIVE release=5`（新增 v2 测试 Release）。

### 16.5 NOT RUN

- Listing `APPROVED/PUBLISHED`、Grant `ACTIVE`、Session `READY`、Ready Evidence、KNOWLEDGE `LOADED`、TaskRun、QMS 工具 `PERMIT`/真实记录。
- 浏览器 UI、`npm test` 全量 / `tsc`；生产准入/正式四眼审批。
- 下一步：Human 提供第三名真实 active 审批人（或明确生产外例外）后，在同一窗口完成
  `Listing → Grant → Session → TaskRun → UNLIST/REVOKE/TERMINATE`；随后再评估 v2 构建策略的生产准入。

### 16.6 证据路径（治理面）

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/evidence/p1-ba-kd-v2/release-20261201T014252Z.log` | 评估→Release→Manifest→verify |
| `/opt/eaagp/evidence/p1-ba-kd-v2/window-20261201T014504Z.log` | 受控窗口开/关、`BYTE_IDENTICAL`、容器开关 |
| `/opt/eaagp/evidence/p1-ba-kd-v2/fixture-probe-20261201T014504Z.log` | 四眼 403/409 阻断码 |
| `/opt/eaagp/evidence/p1-ba-kd-v2/assign-v2-20261201T014550Z.log` | v2 激活 `704f…` |
| `/opt/eaagp/evidence/p1-ba-kd-v2/assign-v1-restore-20261201T014618Z.log` | v1 对照 `2bbf…` |
| `/opt/eaagp/evidence/p1-ba-kd-v2/final-facts-20261201T014656Z.log` | DB 权威事实与全局计数 |
| `/opt/eaagp/evidence/node-tasks/node-task-0011-build-content-digest-v2/…json` | 节点包 p1-24 `SUCCESS` 报告 |


