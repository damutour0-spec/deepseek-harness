# DELIV Design Handoff（页面 · 数据 · API 映射）

- 状态：DRAFT（产品—技术联合校验输入；未冻结）
- 上游：[page-inventory-ia](./page-inventory-ia.md)、[interaction-spec](./interaction-spec.md)、[resource-manifest-contract](../architect/resource-manifest-contract.md)、[ready-evidence-schema](../architect/ready-evidence-schema.md)、[详细方案 v3.2 §6.7](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md)
- 口径：本文件把页面字段/动作映射到**契约中的字段与提案 API**；未在契约中冻结的部分统一列入 §7，请 Architect 回填/确认。**不得**把本文件当作已实现接口清单。

## 1. 页面 → 读模型 → API 总表

| 页面 | 读模型 | 主数据来源（契约） | API / Action（提案） | 写操作 |
|---|---|---|---|---|
| DLV-01 会话准备 | `SessionPrepareVM` | SessionManifest、ReleaseManifest、Grant | E-01 `POST /api/v1/market/sessions`（`mkt.session.create`）→ 返回 sessionId/resolvedVersion/manifest 引用；E-02 取 Manifest | 创建会话（幂等） |
| DLV-01 验签清单 | `ManifestVerifyVM` | 校验算法 resource-manifest-contract §6.1 | 客户端本地计算（复算 digest/验签）；**无服务端代理验签结论** | — |
| DLV-02 装载清单 | `LoadListVM` | SessionManifest.entries + ReadyEvidence.loaded[] | E-02 `GET /api/v1/market/sessions/{id}/manifest`（`mkt.session.read`，资源身份） | — |
| DLV-02/03/04 门禁与计数 | `LoadGateVM` | `entry.mandatory`、`loaded[].status`、`degraded[]` | 客户端本地计算 + E-03 结果 | — |
| DLV-03 装载失败 | `LoadFailureVM` | 失败码/错误响应、attempt 记录 | E-02（重新获取）、E-03（重试上报）；**重试/nonce 换发 API 未定义**（§7） | 重试（幂等键） |
| DLV-04 可选降级 | `DegradedVM` | `degraded[]`、`entry.mandatory` | 客户端本地 + E-03 | — |
| DLV-05/05b Ready 证据 | `ReadyEvidenceVM` | `eaagp.ready-evidence/v1` | E-03 `POST /api/v1/market/sessions/{id}/ready`（`mkt.session.ready`）→ 200 返回 status + lease ACTIVE | 上报证据（幂等） |
| DLV-05 校验清单 | `EvidenceVerifyVM` | EAAGP 校验算法 ready-evidence-schema §5（11 步） | 服务端执行；界面展示结果 | — |
| DLV-06 会话 | `SessionVM` | SessionManifest.authorization、SessionLease、ToolGrant（GW） | E-04 heartbeat（续租）；E-05 terminate；工具调用走 GW（非 DELIV） | 续租/终止/消息/工具 |
| DLV-07 终止 | `TerminationVM` | SessionLease.status、revocationEpoch、审计 | E-05 `POST …/terminate`（`mkt.session.terminate`） | 终止（幂等） |
| DLV-08 离线 | `OfflineVM` | Lease.expiresAt、offlinePolicy、heartbeat 失败 | E-04 失败/超时；恢复后 E-05 补记 | 补记终止 |
| DLV-09 被取代/资格 | `ManifestRejectedVM` | SM_SUPERSEDED / READY_RESOURCE_NOT_ELIGIBLE | E-02 失败；新建会话走 E-01 | 新建会话 |
| DLV-C01 会话证据 | `SessionEvidenceChainVM` | SessionManifest + ReadyEvidence + SessionLease + 审计 | E-06 `GET /api/v1/market/sessions/{id}`（`mkt.session.read`）+ v3.2 §6.7 `GET /sessions/{id}/evidence`、`/lease`（提案）；**列表 API 未定义**（§7） | 只读 |
| DLV-C02 失败诊断 | `LoadDiagnosisVM` | 失败码聚合、资源/执行器健康（FLT/SEC 投影） | **聚合 API 未定义**（§7） | 只读 |
| DLV-C03 ReleaseManifest | `ReleaseManifestVM` | ReleaseManifest（entries/签名/取代链） | **管理端读取 API 未定义**（§7） | 只读 |
| DLV-C04 Lease 监控 | `LeaseMonitorVM` | SessionLease 列表/告警 | **列表 API 未定义**（§7） | 只读 |
| 导出（C01~C04） | — | 审计 | **导出 API 未定义**；需 `sec.audit.export` + 写 `AUDIT_EXPORTED` | 导出（再授权） |

## 2. 读模型字段（页面渲染所需）

### 2.1 SessionPrepareVM（DLV-01）

| UI 字段 | 来源（契约路径） | 说明 |
|---|---|---|
| sessionId | SessionManifest.sessionId | 会话主键 |
| sessionManifestId / digest | SessionManifest.sessionManifestId / `contentDigest`（建议字段） | 签名索引 |
| releaseManifestId / digest | SessionManifest.releaseManifestId / releaseManifestDigest | 两级 Manifest |
| roleId / roleRevision | SessionManifest.roleId / roleRevision | 固定角色版本 |
| resolvedVersion{releaseId,revision,digest,reason} | SessionManifest.resolvedVersion | **固定版本原因必须展示**（DD-24） |
| grantId / policyVersion | SessionManifest.authorization.grantId / policyVersion | 授权与策略 |
| toolExecutionModes | authorization.toolExecutionModes | GATEWAY/LOCAL/CONNECTOR |
| dataScopes / contexts / skills / tools | authorization.allowedCapabilities.* | 能力裁剪结果 |
| revocationEpoch | SessionManifest.revocationEpoch | 撤销代次 |
| signingKeyId / signature | SessionManifest.signingKeyId / signature | purpose=session-manifest |
| Lease 到期/nonce | SessionManifest.lease.* | ISSUED 状态 |

### 2.2 ManifestVerifyVM（DLV-01 校验清单）

| UI 校验项 | 契约依据 | 判定方 |
|---|---|---|
| schemaVersion 受支持 | §2.3 / §6.1 第 1 步 | DSH |
| contentDigest 复算一致 | §2.1 / §6.1 第 2 步 | DSH |
| Ed25519 验签（purpose=session-manifest） | §2.2 / §6.1 第 3 步 | DSH |
| audience / tenant 匹配 | §6.1 第 4 步 | DSH |
| Lease 未过期、nonce 未使用 | §6.1 第 5 步 | DSH |
| entry digest 格式合法 | §3.3 规则 4 / §6.1 第 6 步 | DSH |
| 版本可解析且非 latest | §4.1 版本解析规则 | EAAGP（结果由 DSH 展示） |

### 2.3 LoadListVM / EntryVM（DLV-02/03/04）

| UI 列/字段 | 来源 | 说明 |
|---|---|---|
| type | `entries[].type`（ROLE/SKILL/TOOL/KB/POLICY/MODEL/MEMORY/RUNTIME） | 固定顺序渲染 |
| ref / version / digest | `entries[].ref/version/digest` | digest 省略显示 + title 全值 |
| delivery | `entries[].delivery`（CONFIG/ARTIFACT/GATEWAY/CONNECTOR/REFERENCE） | LOCAL 工具的 delivery 映射见 §7 OQ-PD-DLV-04 |
| executionMode | `entries[].metadata.executionMode`（TOOL） | 与 delivery 不同时附加显示 |
| mandatory | `entries[].mandatory` | **UI 不硬编码**；强制/可选 tag + 计数 |
| status | ReadyEvidence.loaded[].status + 客户端装载进度 | LOADING/LOADED/APPLIED/FAILED/PENDING/SKIPPED |
| errorCode / detail | 错误响应 / loaded[].errorCode | 失败行错误码 + 人话原因 |
| attempt / maxAttempts | 客户端/服务端尝试记录 | 契约建议上限 3（待冻结） |
| metadata | `entries[].metadata`（roleSpecDigest、schemaDigest、executorRef、riskClass、secretRef…） | 失败详情/证据展示；**不显示明文凭证** |

### 2.4 ReadyEvidenceVM（DLV-05/05b、C01）

| UI 区块 | 字段（`eaagp.ready-evidence/v1`） |
|---|---|
| 绑定 | sessionId、sessionManifestId、sessionManifestDigest、lease.leaseId/nonce/sequence、tenantId、resource.*、clockSkewMs |
| loaded[] | type、ref、version、digest、status、loadedAt、mandatory、runtimeToolName、executionMode |
| connectors[] | ref、type、status、version、endpointScope、mcpServerVersion |
| PEP | policyVersion、toolGrantVerifierVersion、enforcementPoints、sessionOverlayVersion、evidenceRef、guardInstalled |
| runtimeConfigApplied | applied、digest、appliedAt |
| executorVersions | dsh、nodeAgent、toolExecutors、mcpServers |
| degraded[] | type、ref、reason、impact |
| result | READY / DEGRADED / FAILED |
| 时间 | startedAt、completedAt、error |
| 签名信封 | signature.alg/keyId/purpose/signedAt/value |

> `loaded[]` 必须覆盖全部 `mandatory=true` 的 entry 且 digest/version/ref 完全一致；`degraded[]` 必须覆盖所有可选失败（ready-evidence-schema §2 字段规则）。

### 2.5 EvidenceVerifyVM（DLV-05 校验清单）

11 项与 ready-evidence-schema §5 第 1～11 步一一对应：会话状态、签发记录绑定、验签、资源合规、强制项、可选失败声明、PEP、runtimeConfig、时间/时钟、Manifest/授权未失效、Lease 激活。UI 只展示“通过/失败 + 判定依据”，不重新实现校验。

### 2.6 SessionVM（DLV-06）

| UI 卡 | 字段 | 说明 |
|---|---|---|
| 会话与 Lease | sessionId、lease.leaseId、sequence、expiresAt、renewAfter、revocationEpoch | TTL 用倒计时；续租后 sequence+1 |
| 固定版本 | roleId、roleRevision、releaseId、resolvedVersion.*、releaseManifestId、签名摘要 | 无版本选择入口 |
| 工具子集 | manifest TOOL entries（runtimeToolName、executionMode、riskClass）+ ToolGrant 状态（GW 投影） | 工具实现不落地；LOCAL 需 ToolGrant + 本地 PEP |
| 数据范围与策略 | authorization.dataScopes、dataFlowPolicy、offlinePolicy、PEP points | 只减不增；不得扩大范围 |

### 2.7 SessionEvidenceChainVM（DLV-C01）

| UI 区块 | 字段来源 | 权限 |
|---|---|---|
| 会话列表 | 会话投影（sessionId/岗位/角色/资源/状态/Ready/Lease/更新时间） | `mkt.session.read` |
| SessionManifest 卡 | SessionManifest 摘要（id/digest/resolvedVersion/entries 计数/签名验签结果） | 摘要可读 |
| ReadyEvidence 卡 | result/loaded/degraded/completedAt/签名验签结果 | 摘要可读；原文需 `sec.audit.read` + 敏感查看审计 |
| SessionLease 卡 | leaseId/status/sequence/expiresAt/renewAfter/revocationEpoch | 摘要可读 |
| 证据链 trace | 签发 → 装载 → Ready 校验 → Lease ACTIVE → 续租 | 只读 |
| 审计事件 | 审计（SEC）| 只读；导出另授权 |

### 2.8 管理端聚合读模型（C02/C03/C04，API 未冻结）

| 读模型 | 期望字段 | 现状 |
|---|---|---|
| LoadDiagnosisVM | 时间窗、失败会话数、强制失败数、可选降级数、错误码分布（含子因）、失败明细（会话/资源/失败项/错误码/次数/最近动作）、执行器与资源健康 | 无聚合 API |
| ReleaseManifestVM | releaseManifestId、releaseId、roleRevision、contentDigest、entries[]、runtimeRequirements、签名、supersededBy/历史、关联会话统计 | 无管理端读取 API |
| LeaseMonitorVM | leases[]（leaseId/session/resource/status/sequence/issuedAt/expiresAt/renewAfter/epoch/clockSkew）、KPI、告警 | 无列表 API |

## 3. 动作 → API → 幂等 / 审计 / 权限

| # | 动作（页面） | API / 行为 | 权限（Action） | 幂等 | 审计 |
|---|---|---|---|---|---|
| A-01 | 启动会话（DLV-01 前） | `POST /api/v1/market/sessions`（E-01） | `mkt.session.create` | `Idempotency-Key` + (tenant,resource,principal,role,grant) 唯一 | 会话创建/Manifest 签发 |
| A-02 | 获取 Manifest（DLV-01/02/03） | `GET /api/v1/market/sessions/{id}/manifest`（E-02） | `mkt.session.read`（资源身份） | 只读；响应头 `X-EAAGP-Manifest-Digest` | 读取可选审计 |
| A-03 | 开始装载（DLV-01→02） | 客户端本地（已取 Manifest） | — | — | 装载开始/逐项结果进入 Ready 证据 |
| A-04 | 重试失败项（DLV-03） | 本地重新装载 + 重新上报 E-03（新 nonce）；若 Manifest 过期/被取代 → A-05 | `mkt.session.ready` | 幂等键 = (sessionId, manifestDigest, nonce) | 重试次数/失败码 |
| A-05 | 重新获取 Manifest（DLV-03/09） | E-02；**nonce 换发无独立 API**（§7） | `mkt.session.read` | 只读 + 新 nonce 语义待定 | Manifest 重新签发/取代事件 |
| A-06 | 生成/上报 Ready（DLV-02/04/05） | `POST /api/v1/market/sessions/{id}/ready`（E-03） | `mkt.session.ready`（资源身份） | 幂等：同 (sessionId,manifestDigest,nonce) 返回首次结果 | Ready 证据摘要 + 校验结果 |
| A-07 | 进入会话（DLV-05→06） | 无 API；本地 Lease ACTIVE 后可用 | — | — | 首个消息/工具调用（RUN） |
| A-08 | 续租（DLV-06） | `POST /api/v1/market/sessions/{id}/heartbeat`（E-04） | `mkt.session.heartbeat`（资源身份） | sequence 单调；同 sequence 重复幂等；旧 sequence 409 | Lease 续租/旧 Lease superseded |
| A-09 | 发送消息 / 工具调用（DLV-06） | RUN/GW 域 API（非 DELIV） | 由 RUN/GW 定义 | 由 RUN/GW 定义 | 工具调用证据（哈希） |
| A-10 | 撤销并终止（DLV-06/07） | `POST /api/v1/market/sessions/{id}/terminate`（E-05） | `mkt.session.terminate`（SSO/系统） | 重复终止幂等 | 终止请求/安全点/partial |
| A-11 | 补记终止（DLV-08） | 恢复后 E-05 / 系统补记 | `mkt.session.terminate`（系统） | 幂等 | 离线挂起→终止 |
| A-12 | 查看会话证据（DLV-C01） | `GET /api/v1/market/sessions/{id}`（E-06）+ `/evidence`、`/lease`（提案） | `mkt.session.read` | 只读 | 查询可选审计 |
| A-13 | 导出证据/诊断/ Lease（C01~C04） | 导出 API 未定义 | `sec.audit.export`（再授权） | 建议幂等键 | `AUDIT_EXPORTED` |
| A-14 | 新建会话（DLV-07/08/09） | 回到 E-01 | `mkt.session.create` | 新幂等键 | 新会话签发 |

## 4. 失败码 → UI 映射

> 左侧来自 resource-manifest-contract §7 与 ready-evidence-schema §4；`MKT_TOOL_EXECUTOR_UNAVAILABLE` 为产品/设计示例码，**未在契约冻结**（需登记到统一错误码表，见 §7）。

| 失败码 | HTTP | 强制/可选 | 页面/状态 | 用户可见文案（要点） | 允许动作 | 禁止 |
|---|---|---|---|---|---|---|
| `MF_SIGNATURE_INVALID` | 401/403 | 强制 | DLV-01 / LOAD_FAILED | Manifest 验签失败，不能创建会话 | 联系运维/重试 | 忽略验签 |
| `MF_DIGEST_MISMATCH` | 409 | 强制 | DLV-01 / LOAD_FAILED | digest 不符 | 重新签发/人工介入 | 继续装载 |
| `MKT_NO_DEPLOYABLE_RELEASE` | 409 | 强制 | DLV-01 | 无可用已批准版本 | 返回市场 | 回退 latest |
| `GRANT_NOT_ACTIVE` | 403 | 强制 | DLV-01 | 授权未生效/岗位失效 | 重新申请授权 | 强行启动 |
| `SM_CAPABILITY_ESCALATION` | 409 | 强制 | DLV-01 | 能力裁剪越界（签发失败） | 审计告警/人工 | 扩大范围 |
| `SM_SIGNATURE_INVALID` | 422 | 强制 | DLV-03（装载前） | SessionManifest 验签失败 | 重新获取/终止 | 继续装载 |
| `LOAD_MANDATORY_FAILED` | 422 | 强制 | DLV-03 | 强制资源缺失/digest 不符 → 不 Ready | 重试失败项/重新获取/放弃 | 降级启动/回退旧版 |
| `LOAD_OPTIONAL_FAILED` | 422 | 可选 | DLV-04 | 可选资源失败，已记录降级 | 修复/继续（策略允许） | 静默忽略 |
| `LOAD_TIMEOUT` | 409 | 强制项→失败 | DLV-03 | 装载超时 | 重试（上限）/终止 | 部分启动 |
| `LEASE_EXPIRED` | 409 | 强制 | DLV-08 | 租约过期，停止工具调用 | 重连/补记终止/新会话 | 离线续租/伪造 Ready |
| `SM_SUPERSEDED` | 409 | 强制 | DLV-09 | Manifest 被取代，拒绝装载/续租 | 新建会话 | 复用旧 Manifest/回退旧版 |
| `MF_UNSUPPORTED_VERSION` | 400 | 强制 | DLV-09（对照）/LOAD_FAILED | 未知 schemaVersion | 升级客户端/联系运维 | 降级解析 |
| `READY_SIGNATURE_INVALID` | 422 | 强制 | DLV-05b | 证据签名/公钥/用途不符 | 重新上报 | 忽略 |
| `READY_MANIFEST_MISMATCH` | 409 | 强制 | DLV-05b | manifestDigest 不符 | 重新获取 Manifest | 复用旧证据 |
| `READY_NONCE_INVALID` / `READY_REPLAY` | 409 | 强制 | DLV-05b | nonce 不符/已用 | 重新上报（新 nonce） | 复用 nonce |
| `READY_LEASE_SEQUENCE_MISMATCH` | 409 | 强制 | DLV-05b | Lease sequence 不符 | 刷新 Lease/重新上报 | 拿旧 Lease 上报 |
| `READY_MANDATORY_MISSING` | 422 | 强制 | DLV-05b | 强制项未全部 LOADED | 重新装载/上报 | 伪造 loaded[] |
| `READY_DIGEST_MISMATCH` | 422 | 强制 | DLV-05b | entry digest 不符 | 重新装载 | 篡改 digest |
| `READY_PEP_NOT_INSTALLED` | 422 | 强制 | DLV-05b | 本地 PEP 缺失 | 修复 PEP 后重新上报 | 跳过 PEP |
| `READY_RUNTIME_CONFIG_FAILED` | 422 | 强制 | DLV-05b | runtimeConfig 未应用 | 修复后重新上报 | 跳过 |
| `READY_RESOURCE_NOT_ELIGIBLE` | 403 | 强制 | DLV-09 | 资源未注册/不合规/被 suspend | 联系资源管理员 | 以旧证据绕过 |
| `READY_CLOCK_SKEW` | 409 | 强制 | DLV-05b | 时钟偏差 >60s | 校时后重新上报 | 忽略偏差 |
| `READY_TIMEOUT` | 409 | 强制 | DLV-05b / DLV-03 | 装载超时 | 重试（上限）/终止 | 部分启动 |
| `SESSION_NOT_FOUND` / `SESSION_TERMINATED` | 404/409 | 强制 | 全局 | 会话不存在/已终止 | 新建会话/查看证据 | 继续调用 |
| `LEASE_CLOCK_SKEW` / `LEASE_STALE_SEQUENCE` | 409 | 强制 | DLV-06/08、C04 | 续租被拒（时钟/旧 sequence） | 校时/刷新 Lease | 伪造续租 |
| `MKT_TOOL_EXECUTOR_UNAVAILABLE`（示例） | 422 | 强制 | DLV-03 | 本地执行器版本不满足 | 升级执行器后重试失败项 | 跳过 LOCAL 工具 |

## 5. 权限矩阵（DELIV 相关）

| 能力 | DSH 资源身份 | 业务用户（SSO） | 审计员 | 管理员 | 系统 |
|---|---|---|---|---|---|
| 创建会话（E-01） | ✓（发起） | ✓ | — | — | — |
| 读取 Manifest（E-02） | ✓（仅本资源） | — | — | ✓（治理面） | — |
| 上报 Ready（E-03） | ✓（仅本资源） | — | — | — | — |
| 续租/心跳（E-04） | ✓（仅本资源） | — | — | — | — |
| 终止（E-05） | — | ✓（本人会话） | — | ✓ | ✓ |
| 读取会话证据（E-06） | — | ✓（本人） | ✓ | ✓ | — |
| 查看原始证据 | — | — | ✓ + 敏感查看审计 | ✓ | — |
| 导出证据/诊断 | — | — | ✓ + 再授权 | ✓ | — |
| 强制 Ready / 跳过验签 / 手工激活 Lease | — | — | — | **禁止** | — |

## 6. 跨模块依赖与数据来源

| 依赖 | 提供方 | DELIV 使用点 | 风险 |
|---|---|---|---|
| UsageGrant / resolvedVersion | MKT | DLV-01/02/06 能力与版本 | 授权失效 → GRANT_NOT_ACTIVE |
| Listing / Release / ReleaseManifest | MKT/ASSET | DLV-01 两级 Manifest、C03 | 取代/重新签发 → SM_SUPERSEDED |
| 资源注册 / attestation | FLT/SEC | DLV-01/09 资源资格 | attestation 过期 → READY_RESOURCE_NOT_ELIGIBLE |
| Session/TaskRun 状态 | RUN | DLV-06 会话、DLV-07 终止 | 状态机需扩展 LOAD_FAILED/OFFLINE（跨域 ADR） |
| ToolGrant | GW | DLV-06 工具子集状态 | ToolGrant 失效 → 工具 DENY（DELIV 只展示） |
| PEP | SEC/GW | DLV-05 校验 `pep.guardInstalled` | PEP 缺失 → READY_PEP_NOT_INSTALLED |
| 审计 | SEC | C01/C02 审计事件、导出 | 保留期/敏感字段待确认 |

## 7. 需 Architect 回填/确认清单

> 下表编号为 Handoff 缺口编号（GAP-nn），与 [open-questions](./open-questions.md) 的 OQ-PD-DLV-nn **不是同一编号体系**；已建立映射避免引用歧义。

| # | 缺口 | 影响页面/动作 | 建议 | 对应开放问题 |
|---|---|---|---|---|
| GAP-01 | `GET /sessions/{id}/evidence`、`GET /sessions/{id}/lease` 仅在 v3.2 §6.7 提及，未在 ready-evidence 契约定义 | C01/C04 | 在契约中冻结请求/响应/权限 | OQ-PD-DLV-26 |
| GAP-02 | 会话证据**列表** API（分页/筛选）未定义 | C01 | 需要列表接口或查询参数 | OQ-PD-DLV-08 |
| GAP-03 | 管理端 ReleaseManifest 读取 API 未定义 | C03 | 需要只读接口（按 releaseManifestId） | OQ-PD-DLV-09 |
| GAP-04 | TOOL `executionMode=LOCAL` 时 `delivery` 取值未在契约列明（仅 GATEWAY/CONNECTOR） | DLV-02/03 | 冻结 delivery 与 executionMode 的对应枚举 | OQ-PD-DLV-04 |
| GAP-05 | `resolvedVersion.reason` 枚举未冻结（示例仅 GRANT_PINNED） | DLV-01/02/06/C01 | 冻结枚举 + 中文解释表 | OQ-PD-DLV-05 |
| GAP-06 | 重试时“换新 nonce”缺少 API（E-02 只读、E-04 心跳不含换发） | DLV-03/05b | 定义重新签发/换发 nonce 的端点与幂等键 | OQ-PD-DLV-06 |
| GAP-07 | 装载超时/重试上限/退避参数（120s/3 次）为建议值 | DLV-03 | OQ-43 设计层已关闭，参数由 Architect 冻结 | OQ-PD-DLV-07 |
| GAP-08 | 失败诊断聚合 API（错误码分布/资源健康）未定义 | C02 | 定义聚合查询或由 SEC/FLT 投影 | OQ-PD-DLV-08 |
| GAP-09 | SessionLease 列表/告警 API 未定义 | C04 | 定义列表/统计接口 | OQ-PD-DLV-08 |
| GAP-10 | 导出 API 与敏感字段脱敏规则未定义 | C01/C02/C04 | 定义导出任务、权限、审计与有效期 | OQ-PD-DLV-10 |
| GAP-11 | ReadyEvidence 原文可见范围/脱敏（审计员可见哪些字段） | C01 | SEC 给出敏感字段清单 | OQ-PD-DLV-11 |
| GAP-12 | `DEGRADED_READY` 是否保留在状态机/`result` 枚举（若 DD-31 不允许） | DLV-04/05、C01 | 由 Human 决策后同步契约 | OQ-PD-DLV-12 |
| GAP-13 | 错误码注册（如 `MKT_TOOL_EXECUTOR_UNAVAILABLE`）未纳入统一错误码表 | DLV-03/C02 | 交由 T4-CGATE/契约统一登记 | OQ-PD-DLV-13 |
| GAP-14 | 会话证据保留期（≥180 天建议）与归档/410 策略 | C01 | SEC 确认审计保留要求 | OQ-PD-DLV-14 |
| GAP-15 | `sessionManifest.contentDigest` 字段名（契约示例中未显式）与响应头 `X-EAAGP-Manifest-Digest` 一致性 | DLV-01/05 | 冻结字段名 | OQ-PD-DLV-15 |
| GAP-16 | `/api/v1/market/sessions` 与 v3.2 `/dsh/sessions` 路径前缀不一致 | A-01/E-01 | 统一路径 | OQ-PD-DLV-16 |

## 8. 追溯

| 依据 | 落点 |
|---|---|
| DD-24 固定版本 | §2.1 resolvedVersion、§2.6 固定版本卡、A-02 版本解析 |
| DD-25 Tool/Policy/Runtime 强制 | §2.3 mandatory、§4 失败码 LOAD_MANDATORY_FAILED |
| DD-26 三执行模式 | §2.3 delivery/executionMode、§2.6 工具子集、A-09 |
| DD-27 secretRef | §2.3 metadata 只传引用；§4 不含明文凭证 |
| DD-28 Ready 证据 | §2.4/2.5、A-06 |
| DD-29 两级 Manifest | §2.1、C03 |
| DD-30 8 步流程 | DLV-01～05、A-01～A-07 |
| DD-31 失败/部分装载 | DLV-03/04、§4、§7 OQ-PD-DLV-12 |
| M-07 立即终止 | DLV-07/08、A-10/A-11 |
| ADR-11 | 全文件 |
| REQ-MKT-005/006/008/009 | 固定版本、证据、授权分离、审计（跨域引用） |
