# DELIV 可实施性评审与首批切片（TC-P1-IMPL-DELIV-01）

- 任务：TC-P1-IMPL-DELIV-01（DELIV 首个 Full-stack 实施卡；DELIV bot 尚未创建）
- 日期：2026-11-16（Asia/Shanghai）
- 执行：Full-stack Developer Agent（首个 DELIV 实施 agent）
- 设计输入：[pd-deliv/README.md](../pd-deliv/README.md)（13 页）、[design-handoff.md](../pd-deliv/design-handoff.md)、[implementation-slices.md](../architect/implementation-slices.md) §2 S3
- 契约输入：[resource-manifest-contract.md](../architect/resource-manifest-contract.md)、[ready-evidence-schema.md](../architect/ready-evidence-schema.md)、[usage-grant-contract.md](../architect/usage-grant-contract.md)、[execution-pool-and-dsh-registration.md](../architect/execution-pool-and-dsh-registration.md)、[immediate-termination.md](../architect/immediate-termination.md)
- 授权依据：T4-DELIV Task Order（[task-order](../../../approved/T4-DELIV/task-order.md)，Human 2026-11-11 批准，Status READY）；ADR-11 `accepted`
- 本次边界：只新增 `governance/src/delivery/` 与 `governance/test/` 下测试；未改契约/PD 设计稿；**未 commit / 未 push**。

## 1. 结论摘要

| 问题 | 结论 |
|---|---|
| 设计包是否可实施？ | **页面与交互设计可实施**（13 页信息架构/状态/动作完整），但**设计基线未冻结**（README 自述 DRAFT；Human 三评审点 2026-11-13 为「有条件通过」，2 个 P1 未闭合）；DD-31 仍 PENDING。UI 实施不得以本包作为冻结基线。 |
| API/数据模型是否可实施？ | **契约核心可实施**：SessionManifest/Lease/Ready 的编码、签名、状态机在纯函数层已按契约落地。**端到端 E-01～E-06 不可实施**：缺少 MKT UsageGrant（S2）、FLT DSHResource/attestation（S1b）、会话表与路由、DSH 会话装载/证据回传协议。 |
| 与 SEC/RUN/FLT/GW 的依赖是否就绪？ | SEC 审批接口 **已就绪**；ReleaseManifest **已就绪**；RUN 终止/离线仅覆盖 TaskRun，**无 Session 状态**；FLT 资源注册/attestation **未实现**；GW ToolGrant **未实现**；node-agent 会话装载/Ready 上报 **未实现**。 |
| 是否存在阻塞缺口？ | **是**，见 §5。P0：S2/S1b 数据源、DSH 会话协议、设计基线冻结、管理端聚合 API。P1：OQ-42 密钥归属、OQ-43 参数、错误码注册、能力/数据范围清单字段缺口。 |
| 首批切片 | **S3.1：SessionManifest 签发/验签 + SessionLease 状态机 + Ready 证据 11 步校验（纯函数层）**。不依赖缺失的 S2/S1b 存储；消费已入库的 ReleaseManifest。 |
| 测试 | 新增 **16/16 PASS**（Node 24.19.0 + tsx）；`tsc --noEmit` **0 error**。证据级别 **E1**；E2（隔离 PostgreSQL + HTTP）**NOT RUN**。 |

**总体判定：DELIV 域「条件性 GO」——契约核心切片可开工并已交付；S3 纵向端到端与 13 页 UI 在 P0 缺口闭合前 NO-GO。**

## 2. 评审方法与证据边界

- 通读 13 页设计包主文件（README、page-inventory-ia、wireframe、interaction-spec、ui-state-matrix、design-handoff、open-questions、traceability、deliv-human-review-3points）与 4 份相关契约。
- 对照现有代码：`governance/src/asset-production.ts`（ReleaseManifest 已实现）、`release-signing.ts`、`compiler.ts`、`sec-approvals.ts`、`sec-approval-kinds.ts`、`task-run-state.ts`、`task-run-offline-sweep.ts`、`fleet-v1.ts`；`governance/db/*.sql` 表清单；`node-agent/` 现有能力。
- 未把设计包/契约中的 `proposed` 字段当作已冻结事实；未把测试中的临时 Ed25519 密钥当作生产信任库。
- 本报告所有「已实现」均可在 §6 文件与 §7 测试命令中复核；未执行项列 §8。

## 3. 页面可实施性（13 页）

| 页面 | 可实施性 | 依赖/缺口 |
|---|---|---|
| DLV-01 会话准备 | **部分可实施** | 读模型字段可映射到本切片 SessionManifest；缺 E-01 创建会话、UsageGrant 权威源、资源 attestation 权威源。 |
| DLV-02 装载清单 | **可实施（后端读模型）** | Manifest entries 已类型化；`delivery`/`executionMode` 映射需冻结 GAP-04（LOCAL → CONFIG 未定）。 |
| DLV-03 装载失败 | **阻塞** | 失败码注册（GAP-13）、重试/nonce 换发 API（GAP-06）、超时/重试参数（OQ-43）未冻结；前端不能写死。 |
| DLV-04 可选降级 | **阻塞（策略）** | DD-31 未决；本切片用 `allowDegradedReady` 参数保持策略可切换。 |
| DLV-05 / 05b Ready 证据 | **后端核心可实施** | 11 步校验已实现（纯函数）；E-03 路由、证据持久化、错误码映射未实现；UI 依赖返回码。 |
| DLV-06 会话 | **部分可实施** | Lease 倒计时/固定版本/数据范围可映射；工具子集状态需 GW ToolGrant（未实现）；E-04 heartbeat 未实现。 |
| DLV-07 终止 | **阻塞** | E-05 未实现；Session 终止状态未与 RUN 状态机对齐（跨域 ADR）；immediate-termination 契约已有。 |
| DLV-08 离线 | **部分可实施** | Lease 离线判定已实现（纯函数）；无 Session 级 sweep/补记终止 API；现有 `task-run-offline-sweep.ts` 只覆盖 TaskRun。 |
| DLV-09 被取代/资格 | **部分可实施** | Manifest 取代与资源资格校验已在核心层；缺 E-02 失败语义/资源注册表。 |
| DLV-C01 会话证据 | **阻塞** | `GET /sessions/{id}/evidence`、`/lease` 未定义（GAP-01）；证据列表 API 未定义（GAP-02）。 |
| DLV-C02 失败诊断 | **阻塞** | 聚合 API 未定义（GAP-08）。 |
| DLV-C03 ReleaseManifest | **部分可实施** | 已有 `GET /api/v1/release-manifests/{id}`（T4-ASSET），但页面聚合字段/权限未冻结（GAP-03）。 |
| DLV-C04 Lease 监控 | **阻塞** | Lease 列表/告警 API 未定义（GAP-09）。 |

> UI/UX 按 T4-DELIV Task Order §7 明确「Explicitly Out of Scope」；本卡不改 UI。DSH 客户端 9 页还需要 DSH 端会话协议，见 §5 P0-3。

## 4. 依赖就绪矩阵

| 依赖 | 所需能力 | 现状 | 结论 |
|---|---|---|---|
| SEC 审批 | `approvals` 创建/决策、`market-agent-grant` kind、payloadHash/expiry | 已交付：`be4beb7`；`governance/src/sec-approvals.ts`、`sec-approval-kinds.ts`（`market-agent-grant` REGISTERED）；测试 `sec-approvals-*` | ✅ 就绪 |
| T4-ASSET | ReleaseManifest 签发/验签/取代、digest 绑定 | 已实现：`governance/src/asset-production.ts`（`issueReleaseManifest`/`verifyReleaseManifest`）、`release_manifest` 表；`f15ea48`、`14eb812` | ✅ 就绪（本切片复用） |
| MKT UsageGrant（S2） | `market_grant` 表、`/agent-grants*`、能力裁剪/撤销 | **未实现**：无 `market_grant` 表/路由；仅审批 kind 与 payload 校验 | ❌ P0 |
| FLT DSHResource（S1b） | `flt_dsh_resource`/attestation、注册/复证/暂停/吊销、资源门禁 | **未实现**：只有 `node`/`runtime_instance`/`enrollment_tokens`；无 DSHResource/attestation | ❌ P0 |
| RUN 会话状态 | Session 的 MANIFEST_READY/LOADING/LOAD_FAILED/OFFLINE_HALTED/TERMINATION_* | TaskRun 有 `AWAITING_REVIEW`/`TERMINATION_*`（`task-run-state.ts`）与离线 sweep；**无 Session 状态机** | ⚠️ 部分 |
| GW ToolGrant | ToolGrant 签发/校验、`enforcementPoint`、证据 | **未实现**（`gateway.ts` 是出口网关 PDP/PEP，不是 ToolGrant）；Ready 证据的 PEP 版本/执行点只能作声明 | ❌ P1 |
| DSH 会话协议 | E-02 取 Manifest、客户端验签/装载、E-03 上报 Ready、E-04 heartbeat | **未实现**：`node-agent` 只有 enrollment/heartbeat/reconcile 与 PEP 激活事件，无会话 Manifest/Ready 通道 | ❌ P0 |
| 信任库 | DELIV 会话/租约密钥归属、轮换、DSH 信任分发 | **未决**：OQ-42；现有 `release-trusted-public-keys.json` 只覆盖 ReleaseManifest | ❌ P1 |
| 设计基线 | 13 页 Human 冻结、DD-31 | **未冻结**：README DRAFT；三评审点「有条件通过」，2 P1 | ❌ P0（UI 前提） |

## 5. 阻塞缺口（按严重度）

### P0（阻断 S3 端到端或 UI）

1. **UsageGrant 无权威存储/API（S2 未实施）**：`buildSessionManifest` 只能接收 grant 快照；若 API 层把请求体当 grant，等于客户端自授权。必须先落 S2，或由 MKT 提供只读 Grant 投影；**不得**用请求体冒充。
2. **DSHResource/attestation 无权威存储/API（S1b 未实施）**：资源资格、attestation 过期、租户绑定只能由调用方传入快照；DLV-01/09 的资源门禁无法真实实现。
3. **DSH 会话装载/Ready 协议缺失**：node-agent 无「按会话取 Manifest → 验签 → 逐项装载 → 回传签名 Ready 证据」通道；E2/E3 与 Demo 无法运行。契约 §8 已明确现有 `plugin:mfg/permission-pep/activated` 不能冒充 Ready。
4. **设计基线未冻结 + DD-31 PENDING**：13 页可实施但不可作为冻结基线开工 UI；DEGRADED 是否允许进入 ACTIVE 未决。本切片以 `allowDegradedReady`（默认按契约建议允许）保持可切换，未替 Human 决策。
5. **管理端 C01/C02/C04 API 缺失**：会话证据列表、失败诊断聚合、Lease 列表/告警、导出均未定义（GAP-02/08/09/10）。

### P1（影响正确性/冻结）

6. **OQ-42 密钥归属与轮换未决**：本切片用 `DELIV_SESSION_MANIFEST_*` / `DELIV_SESSION_LEASE_*` 环境变量做用途隔离，属于实现提案；生产 KMS/轮换/信任分发需 SEC/Architect 确认。
7. **OQ-43 装载超时/重试参数未冻结**：本切片默认 120s、上限参数化；重试/nonce 换发 API 未定义（GAP-06）。
8. **ReleaseManifest v1 缺 `capabilityManifest`/`dataScopes`**：本切片从 entries 反推能力集，数据范围只能取 Grant；输出显式标注 `capabilitySource=entries` 与两条 limitations（`dataScopeIntersection`、`tenantPolicyIntersection`）。契约需补字段或由 MKT 投影。
9. **SessionManifest 未携带 `runtimeRequirements`**：Ready 校验第 8 步无法独立完成版本范围判断；本切片允许调用方传入 `runtimeRequirements` 投影，否则只校验 dsh 版本存在（非完整 fail-closed）。
10. **错误码未统一注册（GAP-13）**：本切片引入/使用了 `READY_CONNECTOR_MISSING`、`READY_EXECUTOR_UNSUPPORTED`、`READY_LOADED_UNKNOWN_ENTRY`、`READY_OPTIONAL_UNDECLARED`、`READY_RESULT_MISMATCH`、`READY_DEGRADED_FORBIDDEN`、`SM_POLICY_VERSION_MISSING`、`SHR_ATTESTATION_EXPIRED` 等，均需 T4-CGATE/SEC 登记后才可对外承诺。
11. **TOOL LOCAL delivery 未冻结（GAP-04）**：本切片仅接受 `delivery=CONFIG + executionMode=LOCAL`；其余组合 fail-closed。
12. **路径/字段命名（GAP-15/16）**：`/api/v1/market/sessions` 与 v3.2 `/dsh/sessions` 未统一；`X-EAAGP-Manifest-Digest` 与 `contentDigest` 字段名待冻结。
13. **Session 与 RUN 状态机未对齐**：Session 的 LOAD_FAILED/OFFLINE_HALTED/TERMINATION_* 未进 RUN 模型；终止/离线跨域需 ADR + Task Order。
14. **PEP 执行点口径**：契约示例同时出现 CONNECTOR 工具与 `GATEWAY_PEP`；本切片按 LOCAL→`LOCAL_PEP`、GATEWAY/CONNECTOR→`GATEWAY_PEP` 校验，需 Architect 确认。

## 6. 首批切片 S3.1（已实现）

### 6.1 切片选择

在 S3「创建会话 → Manifest → 装载 → Ready → Lease」中选择**不依赖缺失存储的最小可交付段**：

> **S3.1：SessionManifest 生成/签发/验签 + SessionLease 签发/激活/续租/撤销/离线判定 + ReadyEvidence 11 步校验（纯函数层，端口化输入）。**

- 为什么不是 E-01 创建会话：其权威输入（Grant/Resource）尚无存储，做路由只能信任请求体，违反「能力只减不增」。
- 为什么不是 E-02/E-03 路由：需要会话/Manifest/Lease/Ready 表与跨域状态，且 DSH 端无协议；做了也无法 E2 验证。
- 本切片可被后续 E-01～E-05 直接复用；签名/状态机/校验逻辑不会因 API 落地而重写。

### 6.2 交付文件

| 文件 | 内容 |
|---|---|
| [governance/src/delivery/schema.ts](../../../../governance/src/delivery/schema.ts) | schemaVersion、canonical digest（排除 `signature`/`contentDigest`）、域分隔签名输入、Ed25519 签发/验签、用途隔离密钥装载（`DELIV_SESSION_MANIFEST_*` / `DELIV_SESSION_LEASE_*`，AUTH_DISABLED 开发回退）、运行时版本比较、结构化错误 |
| [governance/src/delivery/session-manifest.ts](../../../../governance/src/delivery/session-manifest.ts) | 类型化 entry 校验（type/delivery/mandatory/digest/duplicate/256 上限）、ReleaseManifest digest+签名校验、Grant 固定版本/主体/状态/过期、资源 REGISTERED+attestation、能力只减不增、RUNTIME/POLICY 必填、Lease TTL clamp、两级绑定、Manifest 签名与 DSH 侧验签（schema/digest/签名/audience/tenant/lease/nonce/entries） |
| [governance/src/delivery/session-lease.ts](../../../../governance/src/delivery/session-lease.ts) | `eaagp.session-lease/v1` 签发/验签；ISSUED→ACTIVE 必须 Ready；续租窗口 `renewAfter`～`expiresAt`、sequence+1、旧件 superseded、Grant/资源/epoch 复核；撤销 epoch+1 不可回滚；离线 TTL/高风险工具/`OFFLINE_HALTED` |
| [governance/src/delivery/ready-evidence.ts](../../../../governance/src/delivery/ready-evidence.ts) | 契约 §5 的 11 步校验：会话状态、签发绑定、签名、资源、强制项、可选失败显式、PEP、runtime/executor、时间/时钟、Manifest/Grant/revocation、结果推导 + Lease 激活；`allowDegradedReady` 保留 DD-31 策略开关 |
| [governance/src/delivery/index.ts](../../../../governance/src/delivery/index.ts) | 域导出；**未注册路由、未建表**（避免尚无权威数据源时产生假实现） |
| [governance/test/deliv-fixture.mjs](../../../../governance/test/deliv-fixture.mjs) | 测试夹具：只构造契约对象与临时 Ed25519 密钥，不连 DB、不冒充真实 DSH |
| [governance/test/deliv-session-manifest.test.mjs](../../../../governance/test/deliv-session-manifest.test.mjs) | 8 个用例：正向签发/验签、篡改/错 audience/过期/nonce 重放、Grant/资源/Release 不变量、签名伪造、schema 降级、delivery 非法、TTL clamp |
| [governance/test/deliv-lease-ready.test.mjs](../../../../governance/test/deliv-lease-ready.test.mjs) | 8 个用例：Lease 激活/续租/撤销/离线；Ready 正向、DEGRADED、DD-31 禁止、强制项/digest/PEP/runtime/时间、绑定/重放/撤销/资源/签名、跨会话证据 |

### 6.3 覆盖的验收项（T4-DELIV）

| AC | 本切片证据 | 级别 |
|---|---|---|
| AC-1 Manifest 签名可验 | 正向签发 + `verifySessionManifest` + 伪造/错密钥用例 | E1 |
| AC-2 强制项失败不 Ready | `READY_MANDATORY_MISSING` / `READY_OPTIONAL_UNDECLARED` / PEP/runtime 用例 | E1 |
| AC-3 Ready 证据可校验 | 11 步正向 + 多类拒绝 + Lease 激活 | E1 |
| E2（隔离 PG + HTTP） | **NOT RUN**：无路由/表 | — |
| E3（真实 DSH） | **NOT RUN**：无 DSH 会话协议 | — |

### 6.4 明确未做（避免误读）

- 未建 `market_session` / `market_session_manifest` / `market_lease` / `market_ready_evidence` 表，未写 migration。
- 未实现 E-01～E-06 路由、权限 Action（`mkt.session.*`）、审计事件、幂等键/`request_idempotency` 接入。
- 未改 `node-agent`：DSH 会话装载/Ready 上报协议未冻结（V-01/V-02），不做假 Loader。
- 未实现终止推送/安全点/partial 补偿；仅提供 Lease 撤销与离线判定原语。
- 未接真实 UsageGrant/DSHResource/PEP/ToolGrant；输入均为显式快照，调用方必须从权威存储取值。

## 7. 测试与证据

执行环境：`C:\Program Files\nodejs\node.exe` v24.19.0；工作目录 `governance/`。

```powershell
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/deliv-session-manifest.test.mjs test/deliv-lease-ready.test.mjs
& "C:\Program Files\nodejs\node.exe" "node_modules\typescript\bin\tsc" -p "tsconfig.json" --noEmit
```

结果（2026-11-16）：

```text
tests 16
pass 16
fail 0
cancelled 0
skipped 0
duration_ms 265.8137
```

`tsc --noEmit`：0 error。

- 测试使用真实 Node `crypto` Ed25519 运算（不是 mock 验签），但**密钥为测试生成、信任库为测试数组**；不代表生产密钥/企业 CA/DSH 信任链。
- 未执行 `npm test` 全量（254 用例，含 embedded PostgreSQL）；本切片未改现有模块导入/路由，回归风险限于新增 `src/delivery`（已由 tsc 覆盖）。全量回归列 `NOT RUN`。

## 8. NOT RUN / 未验证

- 全量 `governance` 测试（254）与 `node-agent` 测试（51）；仅运行新增 16 用例 + tsc。
- 隔离 PostgreSQL 持久化、迁移、并发/CAS、幂等键、审计写入（E2）。
- E-01～E-06 HTTP 路由、权限/认证、SSO/资源身份、错误码 HTTP 映射。
- 真实 DSH 会话装载、Manifest 验签、Ready 证据回传、heartbeat（V-01/V-02）。
- 生产密钥配置、KMS/轮换、信任库分发、密钥泄露处置（OQ-42）。
- 企业 CA/mTLS、真实资源 attestation、真实 UsageGrant/审批链路。
- 13 页 UI 渲染、浏览器交互、截图/可访问性。
- 性能/大小压力（256 KiB、512/256 entries）、时钟偏差边界实测。
- Human 对设计基线/DD-31/OQ-42/OQ-43 的最终决策。

## 9. 下一步建议（按顺序）

1. **Manager/Architect**：先关闭 P0-1/P0-2（S2 UsageGrant、S1b DSHResource/attestation），或明确提供只读投影接口；否则 DELIV E-01 无法真实开工。
2. **Architect**：冻结 SessionManifest 的 `runtimeRequirements`/`capabilityManifest`/`dataScopes` 字段、OQ-42 密钥归属、OQ-43 参数、GAP-04/06/13/15/16；确认 PEP 执行点口径。
3. **SEC**：登记本切片新增错误码；给出 DELIV 密钥信任库分发/轮换方案。
4. **下一 DELIV 切片（S3.2）**：在上述前提满足后，加 `market_session*` additive migration + E-01/E-02 + 幂等/审计 + E2 测试；再 S3.3 E-03/E-04 + Ready 证据持久化；最后 S3.4 E-05 终止与 node-agent 装载。
5. **UI**：待设计基线冻结且 Human 确认 P1 修复后，另立 UI Task Order；C01～C04 需先冻结列表/聚合/导出 API。
6. **回归**：集成前补 `npm test` 全量与至少一个隔离 PG 的 E2 用例。

## 10. 追溯

| 依据 | 落点 |
|---|---|
| DD-24 固定版本/禁 latest | `session-manifest.ts` `assertNoLatest`、`resolvedVersion` |
| DD-25 Tool/Policy/Runtime 强制 | `DEFAULT_MANDATORY`、`SM_POLICY_VERSION_MISSING`、Ready PEP/runtime 检查 |
| DD-26 三执行模式 | entry `delivery`/`executionMode` 校验、`toolExecutionModes`、PEP 点 |
| DD-27 secretRef | entry metadata 原样保留；无明文凭证 |
| DD-28 Ready 证据 | `ready-evidence.ts` 11 步 + Lease 激活 |
| DD-29 两级 Manifest | ReleaseManifest digest/签名 → SessionManifest `releaseManifestDigest` |
| DD-30 8 步流程 | Manifest/Lease/Ready 段（第 6～8 步） |
| DD-31 失败/部分装载 | `allowDegradedReady` 开关；默认显式 DEGRADED 可激活（契约建议），**未替 Human 决策** |
| M-07 立即终止 | Lease `revokeSessionLease`、`revocationEpoch` |
| OQ-42/OQ-43 | 密钥环境变量与超时参数为提案，见 §5 P1 |
