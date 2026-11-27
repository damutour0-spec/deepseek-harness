# P1-3b：Knowledge 版本技术评估门（实现说明）

- 状态：**仓库已实现 + 回归通过；治理面尚未部署**（`deploy-governance-1` 未重建，`POST .../evaluate` 当前返回 404）
- 关联：Post-P1 C1（场景 A 完整会话链）、`docs/ops/post-p1-execution-evidence.md` §3
- 执行日期：2026-11-27

## 1. 为什么需要这扇门

`POST /api/v1/asset-evaluation-runs`（`runAssetEvaluation`）用 **legacy 信封 digest** 作为 `content_digest`：

```text
digestContent({ schema, deps, acl, source })
```

而 Knowledge v2 契约 §4.3 要求：

```text
content_digest = computeKnowledgeContentDigest(schema)
```

两者口径不同。2026-11-27 对 `knowledge.mfg-quality@1.0.0` 实测：

| 项 | 值 |
|---|---|
| 版本权威 digest（契约 §4.3） | `sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61` |
| legacy 评估复算 digest | `sha256:434f413ff1134f1dbaa79a7ac0c1d2e89bc965545fcfbe80869b2205b6bd0e6c` |
| `POST /api/v1/asset-evaluation-runs` 结果 | `200` + `status=failed`，唯一失败检查 `contentDigest` |
| 既有 `POST /versions/:version/publish` | `409 ASSET_EVALUATION_REQUIRED`（同 digest passed 评估缺失） |
| 既有 `POST /roles/:id/packages` | `409 ASSET_VERSION_NOT_PUBLISHED` |

同一问题在 Ontology 已用专用评估门解决（`evaluateOntologyVersion`，`POST /api/v1/ontology-versions/:versionId/evaluate`）；Knowledge 缺同类实现，导致合法 Knowledge 版本永远无法进入岗位包。本卡补齐该门。

## 2. API

```http
POST /api/v1/knowledge/versions/:versionId/evaluate
Authorization: Bearer <human user JWT>
Content-Type: application/json

{
  "id": "aer.<optional-explicit-id>",
  "datasetVersion": "knowledge.mfg-quality@1.0.0+ragflow-published-kib",
  "gateVersion": "knowledge-technical-gate-v1",
  "reason": "Post-P1 C1: knowledge technical gate before role package composition",
  "tenantId": "tenant-a"
}
```

- 权限：`requireAssetPermission`，`level=EDIT`，`action=ast.version.evaluate`，资源 `asset_version:<versionId>`；跨租户 404（不泄露存在性）。
- 只做**版本自洽性**检查，不访问 RAGFlow / 不执行检索 / 不发布 Index Build。

### 2.1 检查项

| key | 判据 |
|---|---|
| `schemaVersion` | schema 为 `eaagp.knowledge/v2` |
| `contentDigest` | `computeKnowledgeContentDigest(schema) === asset_version.content_digest` |
| `documentManifestBinding` | `asset_artifact(kind='COMPILED')` 存在；`artifact_id` / `digest` 与 `schema.documentManifest` 一致 |
| `documentManifestCounts` | 存储 NDJSON 的文档数 / chunk 合计 == 声明 `documentCount` / `chunkCount`（`manifestLinesFromArtifact` 校验字节摘要） |
| `sourceDigest` | `computeSourceDigest(content, lines)` == `schema.sourceSnapshot.sourceDigest` == `asset_version.source_digest` |
| `sourceDeclared` | `asset_version.source` 非空，且 `sourceId` / `generation` 非空 |
| `dependencyClosure` | `asset_dependencies` 的 target 版本全部存在（Knowledge 目前为空 deps） |

全部非 warning 检查通过 → `passed`；任一失败 → `failed`（**照样落一条评估记录**，不伪造通过）。

### 2.2 落库与副作用（同一事务）

通过：

1. `INSERT asset_evaluation_runs`：`status='passed'`、`content_digest = asset_version.content_digest`（保证既有 publish 的同 digest 门禁可用）、`checks` JSONB、`created_by`；
2. `UPDATE asset_version SET eval_status='passed'`；
3. 若生命周期为 `FROZEN`：`recordLifecycleEvent` → `EVALUATED`（`asset_lifecycle_event` + `asset_audit_event`，action `ast.version.evaluate`）。

失败：

1. `INSERT asset_evaluation_runs`：`status='failed'`；
2. `UPDATE asset_version SET eval_status='failed'`；
3. `writeLifecycleAudit`（`ASSET_EVALUATION_FAILED`），**不**迁移生命周期。

重复评估：始终追加一条真实评估记录；版本已处于 `EVALUATED/APPROVED/PUBLISHED` 时不再重复写 `EVALUATED` 事件。

## 3. 解除 C1 阻断的顺序

```text
POST /api/v1/knowledge/versions/knowledge.mfg-quality@1.0.0/evaluate   → passed / EVALUATED
POST /api/v1/assets/knowledge.mfg-quality/versions/1.0.0/publish       → definition=active / PUBLISHED
POST /api/v1/roles/role.quality/packages {assets.knowledge:[...]}      → role.quality@1.0.0（不再 409）
```

回归用例 `governance/test/p1-knowledge-evaluation.test.mjs` 覆盖了这三步。

## 4. 测试

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-knowledge-evaluation.test.mjs
```

结果（2026-11-27 本机）：`tests 7 / pass 7 / fail 0`。覆盖：

1. 未评估时组包 409（既有门禁前置）；
2. 评估通过：契约 digest + manifest 绑定 + sourceDigest + `asset_evaluation_runs` + `eval_status=passed` + `EVALUATED` + `ast.version.evaluate` 审计；
3. 既有 publish API 通过并推进到 `active/PUBLISHED`；
4. C1 解除：`role.quality@1.0.0` 的 `assets.knowledge` 绑定成功；
5. 负向：篡改 `content_digest` → `failed`、不迁移生命周期、失败审计；
6. 重复评估不重复写事件；
7. 未知版本 404 / 非 Knowledge 资产 422。

相关回归（同日）：

```powershell
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-knowledge-index-build.test.mjs test/p1-knowledge-asset.test.mjs
# tests 26 / pass 26 / fail 0
& "C:\Program Files\nodejs\node.exe" node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
# exit 0
```

## 5. 部署与回滚

- 部署：重建/重启 `deploy-governance-1` 才会生效（**本次未部署**，需 Human 授权）。
- 回滚：回退本卡提交并重建镜像；已写入的 `asset_evaluation_runs` / `asset_lifecycle_event` / `asset_audit_event` 是历史事实，**不删除**。
- 部署后验证：`POST .../evaluate` 不再 404；`knowledge.mfg-quality@1.0.0` 的 `eval_status=passed`、`lifecycle_state=PUBLISHED`、`asset_definition.status=active`。

## 6. 边界（本卡不做）

- 不发布资产 / Index Build / Release / Session / Grant；
- 不改 `role_package` 组包门禁、不改 publish 路由；
- 不触达 RAGFlow / 外部引擎；不做检索质量验收；
- 2026-11-27 失败的 legacy 评估 `aer.postp1-c1.knowledge.mfg-quality.20261127` 是真实结果，**保留不隐藏**（把 `eval_status` 改为 `failed` 是其真实副作用）。

## 7. 涉及文件

| 路径 | 变更 |
|---|---|
| `governance/src/knowledge/knowledge-evaluation.ts` | 新增评估门实现 |
| `governance/src/knowledge/routes.ts` | 注册 `POST /api/v1/knowledge/versions/:versionId/evaluate` |
| `governance/test/p1-knowledge-evaluation.test.mjs` | 新增回归（7 用例） |
| `deploy/post-p1-c1-knowledge-publish.mjs` | C1 评估+发布脚本改用新端点 |
| `deploy/post-p1-c1-chain.mjs` | 部署后 A2/A3 链脚本（岗位包→Artifact→Release→ReleaseManifest） |
