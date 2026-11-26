# P1-3 Knowledge / RAGFlow Runbook（mock → real 切换、配置、凭证、数据负责人）

- 状态：**P1-3 实施随附；P1-13 已实现 remote adapter（fake HTTP 契约测试），真实 RAGFlow 读写仍 NOT RUN**
- 日期：2026-11-25（P1-13 更新：2026-11-26）
- 适用：`migration-v60-knowledge-index-build.sql`、`governance/src/knowledge/**`、
  `governance/src/integrations/ragflow-*.ts`
- 契约/注记：[`phase2-p1-knowledge-model.md`](../contracts/phase2-p1-knowledge-model.md)、
  [`phase2-p1-knowledge-implementation-notes.md`](../contracts/phase2-p1-knowledge-implementation-notes.md)、
  [`p1-knowledge-v60-migration.md`](./p1-knowledge-v60-migration.md)

> **证据边界**：P1-3 只交付确定性 mock 全链（createDataset → uploadDocument → startIndexBuild → pollStatus → retrieve）。
> 真实 RAGFlow 的 dataset/document/index/retrieve、ACL 映射、异步时序**全部 NOT RUN**；不得把 mock 结果写成真实引擎验收。

## 1. 组件与边界

| 组件 | 位置 | 职责 |
|---|---|---|
| Knowledge Version 服务 | `governance/src/knowledge/knowledge-version.ts` | 版本/artifact/digest/生命周期（同事务） |
| Index Build 服务 | `governance/src/knowledge/index-build-service.ts` | 状态机、幂等、事件/审计、验证探针、发布/废弃/检索 |
| 内容契约/digest | `governance/src/knowledge/knowledge-contract.ts` | `eaagp.knowledge/v2`、NDJSON manifest、四类 digest、探针判据 |
| Adapter 接口 | `governance/src/integrations/ragflow-types.ts` | createDataset/uploadDocument/startIndexBuild/pollStatus/retrieve |
| mock Adapter | `governance/src/integrations/ragflow-mock.ts` | 确定性 fixture（dataset/indexVersion 由 buildSpecDigest 派生，无网络） |
| remote Adapter | `governance/src/integrations/ragflow-remote.ts` | RAGFlow v1.0 HTTP 实现（P1-13）：datasets/documents/chunks/retrieval；真机读写 NOT RUN |
| 工厂 | `governance/src/integrations/ragflow-adapter.ts` | `RAGFLOW_MODE=mock` 默认；进程级缓存（mock dataset 状态跨 build/verify/retrieve 复用） |

> P1-13 的配置、五方法映射、超时/限流、排障见 [`p1-13-ragflow-remote-runbook.md`](./p1-13-ragflow-remote-runbook.md)。

## 2. 配置项（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `RAGFLOW_MODE` | `mock` | `mock` / `remote`（兼容旧名 `RAGFLOW_ADAPTER_MODE=ragflow\|remote`）。非法值 → 422 `RAGFLOW_ADAPTER_MODE_INVALID` |
| `RAGFLOW_BASE_URL` | `http://10.0.3.82:9380` | 引擎基地址（兼容旧名 `RAGFLOW_ENDPOINT`）；**不允许**在 URL 中带账号密码 |
| `RAGFLOW_API_KEY_SECRET` | 空 | SecretRef（`file:/run/secrets/ragflow.json` 或 `env:<NAME>`）；兼容旧名 `RAGFLOW_API_KEY_SECRET_REF`；禁止明文写入仓库/资产/版本/日志 |
| `RAGFLOW_PROVIDER_REF` | `ragflow-provider@1.0.0` | providerRef，需与 `asset_type_adapter` / P1-5 Entry `providerRef` 逐字一致 |

- `mode=remote` 且缺 `RAGFLOW_API_KEY_SECRET` → 构造期 503 `RAGFLOW_ADAPTER_NOT_CONFIGURED`（fail-closed，**不**静默退回 mock）；
- `mode=remote` 时五个方法走真实 HTTP；真实写（createDataset/upload/parse）与真实只读联调均 **NOT RUN**，
  证据边界见 P1-13 runbook；
- SecretRef 命名遵守部署 Secret 管理器规则（示例：`file:/run/secrets/ragflow.json`）；轮换由部署侧完成，
  因 Adapter 构造期解析密钥，轮换后需重启治理进程。

## 3. mock → real 切换步骤（O-02 就绪后）

1. **迁移**：先执行 v60（见 [`p1-knowledge-v60-migration.md`](./p1-knowledge-v60-migration.md)），确认 `knowledge_index_build`/`knowledge_index_build_event` 与索引存在；
2. **mock 冒烟**（切换前基线）：
   - `POST /api/v1/assets`（kind=knowledge）→ `POST .../versions`（`eaagp.knowledge/v2` + manifest lines）；
   - `POST /api/v1/knowledge/versions/:id/index-builds`（`Idempotency-Key`）→ `verify` → `publish`；
   - `POST .../retrieve`，确认返回 `source/documentId/version/digest/score` 且 `adapterMode=mock`；
3. **数据与负责人确认**（§5）：RAGFlow 部署、dataset 归属、脱敏/合成数据范围、网络与证书；
4. **配置 SecretRef**：部署侧写入密钥，只在治理环境设置 `RAGFLOW_*` 名称变量；**不要**在 shell 历史/CI 日志回显密钥；
5. **真实 Adapter 已实现（P1-13）**：按 [P1-13 runbook](./p1-13-ragflow-remote-runbook.md) 配置
   `RAGFLOW_MODE=remote` + SecretRef；真实写链仍受 D13-1（无正文传输）限制，未跑通前保持 mock；
   真实只读联调由 Manager 部署后执行并留证；
6. **灰度**：先单租户/单 dataset，验证 verify 探针与 digest 回显；再扩租户；
7. **回滚**：把 `RAGFLOW_MODE=mock`，停用新建构建；已发布 build 保留（不删行、不删引擎 dataset），按 v60 回滚说明处理表。

## 4. 真实 RAGFlow 接入验收清单（当前 NOT RUN）

P1-13 已提供 fake HTTP server 契约测试（`governance/test/p1-13-ragflow-remote.test.mjs`），
真实引擎仍需按以下清单验收并留存证据（行 id、dataset/indexVersion、digest）：

- [ ] `createDataset`：租户/assetVersion 绑定；dataset 归属与命名可追溯；重复调用幂等；
- [ ] `uploadDocument`：documentId 唯一；contentDigest/chunkingDigest 与 manifest 逐字一致；超限/格式错误 fail-closed；
- [ ] `startIndexBuild`：返回 `engineIndexVersion`；按 engineConfig（embedding/索引参数）隔离；失败返回可审计错误；
- [ ] `pollStatus`：BUILDING/BUILT/FAILED 时序；超时与重试策略；构建失败不覆盖旧 build；
- [ ] `retrieve`：返回 `sourceId/documentId/sourceGeneration/contentDigest/score`；topK 上限；无命中为空而非错误；
- [ ] ACL：调用方 aclRefs ⊆ 文档 aclRef；全部拒绝 → 403 `KNOWLEDGE_PROVIDER_DENIED`（不返回任何 chunk）；
- [ ] 租户隔离：跨租户 dataset 不可读写；
- [ ] 超时/熔断/限流：与 `KNOWLEDGE_PROVIDER_UNAVAILABLE`（503，required=true fail-closed）对齐；
- [ ] 日志/指标：不记录正文、secret、用户清单；记录 dataset/indexVersion/digest/耗时/错误码；
- [ ] 异步构建：`pollStatus=BUILDING` 时治理侧保留 BUILDING，GET 轮询到终态（P1-3 未真实验证）。

## 5. 数据负责人（Data Owner）与数据分级

| 事项 | 负责人/规则 |
|---|---|
| RAGFlow 部署、升级、容量 | 平台运维（O-02 决策后指定） |
| dataset 归属与命名 | 每个 Knowledge Asset/Version 一个可追溯 dataset；禁止跨租户共享 dataset |
| 数据来源与脱敏 | 数据负责人确认仅测试环境 + 脱敏/合成数据；真实文档进入前需 Human 批准 |
| ACL 映射 | 数据负责人提供 aclRef 与用户/角色清单的映射；EAAGP 只存 `aclRef/aclVersion/policyRef`，不内联清单 |
| 删除/取证 | 废弃 build **不删除**行与引擎 dataset（保留取证）；引擎侧清理是独立运维动作并记审计 |
| 凭证轮换 | 部署侧按 SecretRef 轮换；治理侧不保存明文 |

## 6. 运维检查

```sql
-- 构建分布
SELECT status, count(*) FROM knowledge_index_build GROUP BY status ORDER BY status;
-- 卡在 BUILDING/VERIFYING 的 build（真实异步时用于巡检）
SELECT index_build_id, asset_version_id, updated_at FROM knowledge_index_build
 WHERE status IN ('PENDING','BUILDING','VERIFYING') AND updated_at < now() - interval '30 minutes';
-- 同 Version 多 PUBLISHED（P1-5 编译需显式 indexBuildId，否则 KNOWLEDGE_INDEX_BUILD_AMBIGUOUS）
SELECT asset_version_id, count(*) FROM knowledge_index_build WHERE status='PUBLISHED'
 GROUP BY asset_version_id HAVING count(*) > 1;
-- 失败原因（不得含 secret/正文）
SELECT index_build_id, status, status_reason FROM knowledge_index_build WHERE status IN ('FAILED','VERIFY_FAILED');
```

## 7. 常见错误码处置

| 码 | 处置 |
|---|---|
| `KNOWLEDGE_VERSION_NOT_FROZEN` | 先冻结 v2 版本（生命周期 FROZEN/EVALUATED/APPROVED/PUBLISHED） |
| `KNOWLEDGE_DIGEST_MISMATCH` | 版本 schema 被改动或客户端 digest 不一致；禁止改旧版本，重建 Version |
| `KNOWLEDGE_DOCUMENT_MANIFEST_MISSING` | manifest artifact 缺失/字节 digest 不匹配/artifactId 已绑定其它版本 |
| `KNOWLEDGE_INDEX_BUILD_CONFLICT` | 幂等键/revision 冲突；读最新 GET 后按新 key 重试 |
| `KNOWLEDGE_INDEX_BUILD_DUPLICATE` | 同 spec 已 DEPRECATED；换 engineConfig（新 spec）重建 |
| `KNOWLEDGE_INDEX_BUILD_NOT_VERIFIED` | 先 verify（探针通过）再 publish |
| `KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID` | 非法状态迁移/版本生命周期不满足发布门；按状态机表修复流程 |
| `KNOWLEDGE_INDEX_BUILD_DEPRECATED` | build 已废弃；新 Session/检索必须改用新 build |
| `RAGFLOW_ADAPTER_NOT_CONFIGURED` | `mode=remote` 但缺 SecretRef；或 baseUrl/SecretRef 不合法 |
| `RAGFLOW_AUTHENTICATION_FAILED` | API Key 无效/过期（检查 SecretRef 与容器内 `/run/secrets/ragflow.json`；轮换后重启） |
| `RAGFLOW_PROVIDER_DENIED` | 引擎 dataset 权限/ACL 拒绝；核对 aclRef 与数据负责人映射 |
| `RAGFLOW_PROVIDER_RATE_LIMITED` | 上游限流（429）；按 `retryAfterMs` 退避，降低构建并发 |
| `RAGFLOW_PROVIDER_TIMEOUT` / `RAGFLOW_PROVIDER_UNAVAILABLE` | 引擎超时/不可用；检查容器到 9380 连通性与超时配置 |
| `RAGFLOW_RESPONSE_INVALID` | 响应非 JSON/缺字段；核对 RAGFlow 版本与网关 |
| `RAGFLOW_DOCUMENT_CONTENT_MISSING` | P1-3 manifest 无正文；真实写链未打通前保持 mock（D13-1） |
| `RAGFLOW_INDEX_BUILD_FAILED` | 解析 FAIL/CANCEL 或 manifest 文档未上传；修复后新 build 重试 |

## 8. 回滚

1. 设置 `RAGFLOW_MODE=mock`（或停用知识写路由/构建任务）；
2. 停止新建 build 与 verify/publish/deprecate 写操作；
3. 已发布 build / Version 保留（历史事实可读；不删 `asset_version`/`asset_artifact`/审计）；
4. 如需彻底回退 schema：按 [`p1-knowledge-v60-migration.md`](./p1-knowledge-v60-migration.md) §5 删除两张表；
5. 回滚后 P1-5 Manifest 不得再引用 KNOWLEDGE Entry（P1-5 尚未实现）。

## 9. NOT RUN 声明

- 真实 RAGFlow 连接、dataset/document/index/retrieve、ACL 真机、异步构建、超时/重试：**NOT RUN**（待 O-02；
  fake HTTP 契约测试见 `governance/test/p1-13-ragflow-remote.test.mjs`，不等于真实引擎验收）；
- P1-5 Manifest KNOWLEDGE Entry / Runtime Resolve / PDP `knowledge.retrieve`：**NOT RUN**；
- 类型化 knowledge 评估与版本发布（`knowledge.digest` evaluator）：**NOT RUN**；
- 生产部署：**NOT RUN**。
