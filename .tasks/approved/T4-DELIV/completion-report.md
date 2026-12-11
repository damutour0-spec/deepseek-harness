# Task Completion Report — T4-DELIV S3.2/S3.3（E-01/E-02/E-03 路由 + 持久化）

- Task：T4-DELIV（DELIV S3.2/S3.3；Requirement DD-24～DD-31、ADR-11）
- 日期：2026-11-16（Asia/Shanghai）
- 执行：Full-stack Developer Agent（DELIV 实施）
- 授权：T4-DELIV Task Order（Human 2026-11-11 批准，Status READY）
- 契约输入：
  - [resource-manifest-contract.md](../../review/EAAGP-004-v2/architect/resource-manifest-contract.md)
  - [ready-evidence-schema.md](../../review/EAAGP-004-v2/architect/ready-evidence-schema.md)
  - [execution-pool-and-dsh-registration.md](../../review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md)
  - [p8-session-entry.md](../../review/EAAGP-004-v2/architect/contract-rework/final-round/p8-session-entry.md)（OQ-PD-DLV-16 路径收口 / F2）
  - [usage-grant-contract.md](../../review/EAAGP-004-v2/architect/usage-grant-contract.md)
- 边界：只改 `governance/`、`node-agent/`；未改契约/PD 设计稿；**未 commit / 未 push**。

## 1. 结论

S3.2/S3.3 已交付：**E-01 创建会话 → E-02 取 Manifest → node-agent 装载 → E-03 Ready 回传** 在隔离 PostgreSQL + 真实 HTTP + 真实 Ed25519 签名链路上 E2 跑通；四张 `market_session*` 表纯增量落库。
`tsc --noEmit` 0 error；新增 8 项 E2 测试全通过；行业务回归 523/523、node-agent 96/96 通过。

## 2. 交付文件

| 文件 | 内容 |
|---|---|
| `governance/db/migration-v32-deliv-session.sql` | 纯增量迁移：`market_session` / `market_session_manifest` / `market_lease` / `market_ready_evidence` + 唯一/部分唯一索引 |
| `governance/db/migrations.mjs` | 登记新迁移（最后一项） |
| `governance/src/delivery/session-store.ts` | E-01 创建、E-02 读取/状态迁移、E-03 校验/激活/幂等/状态机持久化；权威源装配（MKT Grant / FLT DSHResource / T4-ASSET ReleaseManifest） |
| `governance/src/delivery/session-api.ts` | HTTP 路由、权限/租户/资源门禁、错误包络、Ready 错误码→HTTP 映射 |
| `governance/src/delivery/index.ts` | 导出 store/api |
| `governance/src/delivery/schema.ts` | 新增 `loadReleaseTrustedKeys`（env/文件带外信任库；`AUTH_DISABLED` 隔离环境 dev fallback）；`fail` 支持 `details` |
| `governance/src/delivery/ready-evidence.ts` | 状态映射修正：`READY`/`DEGRADED_READY` 的重复 Ready 判为 `READY_REPLAY`（原仅 `ACTIVE`） |
| `governance/src/flt-dsh-resource.ts` | 新增只读消费接口 `getDshResourceTrustedKey`（Ready 验签信任源）与 `evaluateSessionResourceAccess`（门禁 + R-19 `resource_access` 审计） |
| `governance/src/index.ts` | 注册 `registerDeliverySessions(app, pool)` |
| `governance/test/deliv-session-e2.test.mjs` | E2：隔离 PG + 真实 HTTP + node-agent `createNodeSessionProtocol` |
| `governance/README.md`、`node-agent/README.md` | API/迁移/开关/E2/NOT RUN 同步 |
| `node-agent/session-ready.mjs` | 与治理面一致的 `READY_REPLAY` 状态映射（节点侧预检） |

## 3. 路由实现

| # | 方法/路径 | 认证/授权 | 行为 |
|---|---|---|---|
| E-01 | `POST /api/v1/market/sessions` | 人类 SSO + 资源门禁 + `mkt.session.create` | 校验岗位/ Grant / Release / 资源 → 签发 SessionManifest + Lease(ISSUED) → 落库；**202**；同键同载荷 200 重放，同键异载荷 409 `IDEMPOTENT_CONFLICT` |
| — | `GET /api/v1/market/sessions?status=&resourceId=` | 资源身份 + 资源门禁 | node-agent `listPending()` 发现（非契约 E-01～E-06 表；实现支撑） |
| E-02 | `GET /api/v1/market/sessions/{sessionId}/manifest` | 资源身份（或 `mkt.session.read` 的治理管理员只读） | 返回签名 Manifest + `X-EAAGP-Manifest-Digest`；资源首次取件 `MANIFEST_READY→LOADING`；自报 `resourceId` 不一致 409 `SES_RESOURCE_MISMATCH` |
| E-03 | `POST /api/v1/market/sessions/{sessionId}/ready` | 资源身份（节点证书/服务身份；拒绝人类管理员） | 11 步校验；通过则 Lease `ISSUED→ACTIVE` + 证据同事务落库；失败写 FAILED 证据、会话 `LOAD_FAILED`、Lease 保持 ISSUED；`Idempotency-Key` 缺省按 `(sessionId, manifestDigest, nonce)` 派生 |

路径按 OQ-PD-DLV-16 收口为 `/api/v1/market/sessions`；未实现 `/dsh/sessions`、G-09 `/dsh/tasks` 别名。

### 3.1 权威输入（不信任请求体）

- Grant：`grantSnapshotForSession(db,{tenantId,grantId})`（MKT S2），ACTIVE/过期/撤销 fail-closed。
- 岗位：`assertOrgPositions` 读 `market_org_position_projection`（ACTIVE）+ Grant 主体岗位集合；错误码 `SES_ORG_POSITION_INVALID` / `SES_POSITION_NOT_IN_GRANT`。
- 资源：`getDshResourceSnapshot`（FLT S1b）+ `evaluateDshResourceGate`（REGISTERED/attestation/tenant/node 绑定/证书指纹）。
- Release：`getActiveReleaseManifest`（T4-ASSET）并验签；信任库 `RELEASE_TRUSTED_PUBLIC_KEYS` / `RELEASE_TRUSTED_PUBLIC_KEYS_FILE`，缺失时 503 `DELIV_RELEASE_TRUST_MISSING`。
- 数据范围：`dataScopeRequests` 只能收窄 Grant，越权 409 `SES_DATASCOPE_ESCALATION`。
- Ready 验签：FLT 注册时登记的 `node_public_key`（`getDshResourceTrustedKey`），不是 Manifest 自证公钥。

### 3.2 幂等与并发

- E-01：`(tenant_id,idempotency_key)` 唯一索引 + 事务内 `FOR UPDATE` 复查；并发 23505 回读为幂等重放。
- E-03：同一 session `FOR UPDATE` 串行化；`(tenant_id,session_id,idempotency_key)` 唯一；成功证据 `(session_id,nonce)` 部分唯一；失败证据不占用 nonce（`LOAD_FAILED` 可用同一 Manifest + 新幂等键重试）。
- 证据主键服务端生成（`evidence_row_id`），客户端 `readyEvidenceId` 只作记录，避免跨会话 ID 冲突。
- 已 READY/终态会话收到重复 Ready 不会降级或覆盖证据摘要。

## 4. 持久化

`governance/db/migration-v32-deliv-session.sql`（纯 additive，可重跑；不修改既有表）：

```text
market_session              会话：状态机、principal/岗位、Grant/Release 固定版本、resource、幂等键
market_session_manifest     签名 SessionManifest 原样 JSONB + digest + ACTIVE/SUPERSEDED
market_lease                SessionLease 原样 JSONB + sequence/nonce/status/revocationEpoch
market_ready_evidence       签名 Ready 证据 + 11 步结果 + 幂等键 + nonce
```

关键约束：
- `market_session (tenant_id,idempotency_key)` UNIQUE；`resource_tenant_id = tenant_id` CHECK。
- `market_lease (session_id,sequence)` UNIQUE、`(session_id,nonce)` UNIQUE、每会话最多一个 ACTIVE。
- `market_ready_evidence (tenant_id,session_id,idempotency_key)` UNIQUE；成功证据 `(session_id,nonce)` 部分 UNIQUE。
- 跨域（Grant/Release/FLT）只存 ID/摘要，不建外键——各域事务边界自持。

回滚：停用 `SESSION_PROTOCOL_ENABLED` / 下线路由 → `DROP TABLE market_ready_evidence, market_lease, market_session_manifest, market_session`；从 `db/migrations.mjs` 删除登记。无数据迁移/字段变更。

## 5. E2 联调结果

测试：`governance/test/deliv-session-e2.test.mjs`

环境：`embedded-postgres` 18.4（独立数据目录/动态端口）+ Fastify 真实 `listen` + node-agent `createNodeSessionProtocol`（真实 `session-client.mjs` / `session-loader.mjs` / `session-ready.mjs`）。`SESSION_PROTOCOL_ENABLED=true` 在导入 node-agent 前设置。

| 用例 | 结果 |
|---|---|
| 会话协议开关 + node-agent 装配 | PASS |
| E-01 → E-02 → 装载 → E-03 全链路（Lease ACTIVE、证据 READY、Manifest digest/签名/Lease 签名可验） | PASS |
| E-02 `X-EAAGP-Manifest-Digest`、MANIFEST_READY→LOADING、resourceId 不一致 409、错误节点 403 | PASS |
| DD-31：可选 KB 未连通 → DEGRADED_READY + Lease ACTIVE | PASS |
| E-01 同键同载荷重放 / 同键异载荷 409 | PASS |
| E-03 同键重放返回首次结果 / 换键重放 409 | PASS |
| 篡改 Ready 证据 422 `READY_SIGNATURE_INVALID`；LOAD_FAILED 后新键重试成功 | PASS |
| 资源暂停后 E-01 → 403 `SHR_RESOURCE_SUSPENDED` | PASS |

```text
tests 8
pass 8
fail 0
```

夹具边界（不得升级为生产结论）：
- Ed25519 密钥为测试生成；会话/租约/资源信任库为测试数组，不是生产 KMS/企业 CA/DSH 信任链。
- 节点身份用 HTTP 头 `x-node` + 测试 auth hook 注入，等价于生产 mTLS peer certificate 的测试替身；服务端仍以会话记录解析 `resourceId`。
- ReleaseManifest 内容由夹具构造并真实签名入 `release_manifest`；Grant/岗位投影/DSHResource 走真实表/真实 FLT 注册 API。
- runtimeConfig/PEP/connector 探针为测试注入；真实 DSH 装载未验证。

## 6. 验证命令与结果

执行环境：`C:\Program Files\nodejs\node.exe`（v24.19.0），工作目录 `governance/`。

```powershell
# 类型
& "C:\Program Files\nodejs\node.exe" "node_modules\typescript\bin\tsc" -p "tsconfig.json" --noEmit
# → 0 error（通过）

# 新增 E2
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/deliv-session-e2.test.mjs
# → tests 8 / pass 8 / fail 0

# DELIV 全量（S3.1 纯函数 + 跨层 + E2）
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/deliv-session-manifest.test.mjs test/deliv-lease-ready.test.mjs test/deliv-node-agent-protocol.test.mjs test/deliv-session-e2.test.mjs
# → tests 29 / pass 29 / fail 0

# 节点侧
cd ..\node-agent
& "C:\Program Files\nodejs\node.exe" --test "test/*.test.mjs"
# → tests 96 / pass 96 / fail 0

# 治理面全量回归
cd ..\governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/*.test.mjs
# → tests 523 / pass 523 / fail 0
```

> 全量回归在最终实现上重跑：523/523 通过（含新增 8 项 E2）。`tsc` 0 error。

## 7. 偏差与实现说明（需 Architect/QA 知悉）

1. **E-01 同步签发**：契约响应示例为 `status: SESSION_CREATING`；本实现同步完成 Manifest/Lease 签发，返回 202 + `status: MANIFEST_READY`。
2. **`taskId: null`**：E-01 的 RUN `Task(mode=SESSION)` 绑定（F2 第 3～4 步）不在本卡范围；未伪造 Task。
3. **E-02 GET 有状态迁移**：资源身份首次取 Manifest 触发 `MANIFEST_READY→LOADING`（契约状态机），管理员只读不触发。
4. **节点发现端点**：新增 `GET /api/v1/market/sessions`，只服务 node-agent 轮询，不在 E-01～E-06 契约表内；如 Architect 要求可移除并改用其他发现机制。
5. **Ready 证据主键**：服务端 `evidence_row_id`，客户端 `readyEvidenceId` 存 `client_evidence_id`；契约未规定 evidence id 的全局唯一性。
6. **`leaseToken: null`**：E-03 返回签名 Lease 本体；契约中的独立 `leaseToken` 未实现/未定义语义。
7. **`READY_REPLAY` 映射修正**：S3.1 仅把 `ACTIVE` 判为重放；本卡把 `READY`/`DEGRADED_READY` 也判为 `READY_REPLAY`（治理面 + 节点侧同步），避免重复 Ready 被误报 `SESSION_TERMINATED` 且不降级会话。
8. **错误码**：新增 `SES_*`、`DELIV_*`、`SESSION_*` 等（如 `SES_ORG_POSITION_INVALID`、`SES_POSITION_NOT_IN_GRANT`、`SES_RESOURCE_MISMATCH`、`SES_RESOURCE_REQUIRED`、`SES_RELEASE_NOT_AVAILABLE`、`SES_DATASCOPE_ESCALATION`、`DELIV_RELEASE_TRUST_MISSING`、`DELIV_RELEASE_TRUST_INVALID`、`SESSION_MANIFEST_MISSING`、`SESSION_LEASE_MISSING`、`READY_NONCE_REPLAYED`）仍需 T4-CGATE/SEC 登记后方可对外承诺。
9. **单岗位**：`orgPositionId` 要求字符串单一值；数组/多值按 `SES_ORG_POSITION_INVALID` 拒绝（B2）。

## 8. NOT RUN / 未验证

- E-01 的 RUN `Task(mode=SESSION)` 创建/绑定、TaskRun 后置创建（F2 第 3～7 步）；`taskId` 恒为 `null`。
- E-04 heartbeat/续租、E-05 终止（`immediate-termination`）、E-06 会话查询/证据列表/Lease 监控；Revocation 事件消费者。
- 真实 DSH 会话装载、PEP 激活证据、`applyConfig`/artifact/connector 真实探针（V-01/V-02）；E2 使用测试探针。
- 生产密钥/KMS/轮换/信任分发（OQ-42）；E2 密钥与信任库为测试数组。
- 真实 mTLS/企业 CA：E2 用 `x-node` auth hook 模拟已验签 peer certificate。
- E-01/E-02/E-03 的跨租户/越权组合用例（门禁单元逻辑由 FLT 既有测试覆盖；本卡未逐条新增）。
- OQ-43 重试/超时参数（默认 120s）、nonce 重新签发 API（当前失败重试复用同一 Manifest/nonce）。
- ReleaseManifest v1 `capabilityManifest`/`dataScopes` 缺口（S3.1 已登记的 limitations 继续存在）。
- `request_idempotency` 通用表接入（本卡用域内唯一索引）。
- UI/UX（T4-DELIV Task Order 明确 Out of Scope）。
- 性能/256 KiB 边界/并发压测；E2 仅功能级。

## 9. 追溯

| 依据 | 落点 |
|---|---|
| DD-24 固定版本/禁 latest | E-01 只取 Grant 固定 release；`getActiveReleaseManifest` + `buildSessionManifest` |
| DD-25 Tool/Policy/Runtime 强制 | SessionManifest entries + E-03 第 5/7/8 步 |
| DD-26 三执行模式 | S3.1 entry 校验 + E-03 PEP 执行点 |
| DD-28 Ready 证据 | E-03 11 步校验 + `market_ready_evidence` |
| DD-29 两级 Manifest | E-01 Manifest `releaseManifestDigest`；E-02 返回签名 Manifest |
| DD-30 8 步流程 | E-01 签发 → E-02 → 装载 → E-03 激活 Lease |
| DD-31 降级/失败 | `DELIV_ALLOW_DEGRADED_READY`；失败写 FAILED 证据 + `LOAD_FAILED`、Lease 保持 ISSUED |
| M-07 立即终止 | 预留 `revocation_epoch` 与 Lease 撤销状态；E-05/事件消费者 NOT RUN |
| F1/N8 资源身份服务端解析 | E-02/E-03 从会话记录解析 resourceId，客户端值仅一致性校验 |
| F2 唯一入口/资源门禁/岗位 | E-01 `/market/sessions`；E-01/E-02/E-03 资源门禁；`orgPositionId` 单值校验 |
| OQ-PD-DLV-16 | 路径收口 `/api/v1/market/sessions` |
| OQ-28 岗位投影 | `market_org_position_projection` ACTIVE 校验 |
