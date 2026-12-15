# GAPC-P0-02 证据

新 RolePackage 在组包时经 `readAuthoritativeAssetRelease`（GAPC-P0-01 的同一投影）钉住每一项。带 Ontology 的新包把闭包写入 `role_package.dependency_manifest`。请求里的 digest 只参与比对。旧行不回填，`content_digest` 不重算。`dependency_manifest` 为 NULL 的包不是已对账。本变更不改 Listing，不写 `release.CONSUMABLE`，不称准入，不碰生产，不改 v72/v75/v76/v77。

## 库

迁移 `governance/db/migration-v78-role-package-authority-manifest.sql` 只执行：

`ALTER TABLE role_package ADD COLUMN IF NOT EXISTS dependency_manifest JSONB`

没有默认值，没有 UPDATE。

## 正向

隔离库 Postgres 16（容器 `gapc-p002-pg`，库 `mfg_gapc_p0_02_test`，跑完已删除）。embedded 未用。

| 项 | 值 |
|---|---|
| 包 ID | `role.gapc.p002@1.0.0` |
| 包 content_digest | `sha256:14b6a4d006691fa7b3738852f5c6d22070629f2842cb712fc5b056ffd22b3458` |
| Manifest | `eaagp.role-package-authority/v1` |
| Skill Release ID | `skill.gapc.p002@1.0.0` |
| Skill Digest（manifest 与读模型相同） | `sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` |
| Ontology Release ID | `assetv_gapc_p002_ontology_1` |
| Ontology Digest（manifest 与读模型相同） | `sha256:f8c4b091230f09396d414b4cc88c9e7cf00ce09c1398f9ead918b476c84a41a5` |
| BuildArtifact | `ba.gapc.p002`，其 `ontologyClosure` 使用同一次读模型的 Digest |

历史行 `role.gapc.p002@historical` 的摘要保持 `sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc`，`dependency_manifest` 为 NULL。无本体的 `legacy-1` 仍可插入，manifest 为空，构建产物不带 `ontologyClosure`。

## 负向

`@latest` → 422 `EXACT_ASSET_VERSION_REQUIRED`，无新行。digest 不符 → 409 `RELEASE_DIGEST_MISMATCH`，无新行，库中的 Digest 不变。本体版本未发布到可钉住的 A Release → 409 `ONTOLOGY_CLOSURE_MISSING`，无新行。`status` 或 `lifecycle_state` 为废弃 → 409 `ASSET_VERSION_DEPRECATED`，无新行。

## 检查

`node --import tsx --test test/gapc-p0-02-role-package-authority.test.mjs`：5 pass / 0 fail。`npx tsc --noEmit` 退出码 0。`git diff --check` 无输出。

既有 Ontology 组包夹具（`phase2-ontology-wiring`、`acx-a-type-ontology-verify`）补上了 `PUBLISHED` 与 `approval_id`，否则新门禁会拒绝这些已发布但没有批准号的版本。这两份测试在本机未重跑。

回滚：停止使用新组包钉住路径。旧包按原 digest 可读。NULL manifest 不得被新 Listing 当成已对账。
