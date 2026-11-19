# P7 节点信任根归 SEC（OQ-42 扩展）

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：**SEC**（CA/purpose/信任锚/吊销实现）+ **Architect**（契约与边界）；会签：Human（强度/是否硬门禁）
- 来源：`decisions/consolidated-summary.md` §4 N4、§6 P7；`decisions/adopted-decisions.md` N4；`docs/adr/0008`（ADR-10，accepted）；`open-questions.md` §5.4（OQ-29/OQ-42 Human 已批准 A）；`b4-b7-b8/trust-root-contract.md`（B8）
- 修订对象：`resource-manifest-contract.md` §2.2（purpose 枚举）、§5.2（与 `policy_lease` 的关系）、§9（信任库分发）、§10（OQ-42 行）；`execution-pool-and-dsh-registration.md` §4.2/§9（OQ-29 状态，B8 §7 已给回写清单，本文件不重复）
- 边界：**只写本文件**；不改 SEC 注册表/代码/Migration/PD/ADR；不 commit/push；不伪造 SEC/Human 确认。
- 与 S 的分工：**本文件**负责"节点信任根归 SEC"的**归属与 purpose 扩展**；**`s-sec-decisions.md`** 负责 S-A～S-F + R-05 对 `trust-root-contract.md` 的**定稿修正**（平台 CA/import/M1/双人等）。两者不重叠。

---

## 0. 一句话结论

现有的 5 类签名 purpose（`RELEASE/MANIFEST/LEASE/TOOL_GRANT/READY` + `ACTIVATION_RECEIPT`）**不覆盖"节点是谁"**。把**节点身份密钥**（`NODE_IDENTITY`）与 **mTLS 客户端证书签发 CA**（`ENROLLMENT_CA`）的**信任根归 SEC**：SEC 负责 purpose 注册、CA/信任锚维护、吊销裁决与事件编号；FLT/GW/DELIV **只读消费**（验签/门禁/展示指纹），**不持有 CA 私钥、不代签、不做密码学动作**。这是 **OQ-42（签名密钥体系）的扩展**，不是新 OQ；OQ-29（资源证明机制，Human 已批 A）保持不变。

---

## 1. 缺口核对（只读证据）

| # | 事实 | 位置 |
|---|---|---|
| G1 | Manifest 签名 purpose 只有 `release-manifest`/`session-manifest`/`session-lease`/`tool-grant`/`ready-evidence`（+`ACTIVATION_RECEIPT`），**无节点身份/CA** | `resource-manifest-contract.md` §2.2 L46；`activation-receipt-contract.md` §4.3 |
| G2 | OQ-42 = "SessionManifest/Lease/Ready/ToolGrant 密钥归属、轮换、信任分发"，**未含节点身份** | `resource-manifest-contract.md` §10 L374 |
| G3 | OQ-42 已由 Human 批准方案 A（"复用 Release Ed25519，扩展 keyId/用途隔离"），C 类实现细节待 SEC/Architect | `open-questions.md` §5.4 L150；`OQ-closure` §1 C 类 |
| G4 | OQ-29 已由 Human 批准方案 A（mTLS + 节点身份 + tenant；设备合规 informational） | `open-questions.md` §5.4 L145；`OQ-closure` §2 |
| G5 | `execution-pool` §4.2 方案 A 已包含"mTLS 客户端证书 + 节点 Ed25519 身份密钥 + tenant 绑定"，但**未定密钥归属** | `execution-pool-and-dsh-registration.md` §4.2 L119 |
| G6 | DD-28 要求 Ready 必须携带签名/可验证证据；Ready 验签依赖"受信公钥集合"，而该集合的来源未定义 | `decision-log.md` DD-28；`resource-manifest-contract.md` §9.1 |
| G7 | ADR-10（accepted）决策 2/4 只定"注册+证明+tenant+证书"四项门禁与"合规 informational"，**未定信任根归属** | `docs/adr/0008` |
| G8 | B8 已给 `NODE_IDENTITY`/`ENROLLMENT_CA` 的 purpose 与 `sec_trust_anchor` 扩展（提案） | `b4-b7-b8/trust-root-contract.md` §3 |

**结论**：缺口成立。现有文档把"资源证明"写清了（OQ-29），但把"**谁签发、谁受信、谁吊销**"留空；实现者只能自建信任库，形成第二套 PKI。

---

## 2. 归属划分（硬边界）

| 事项 | SEC | FLT | GW / DELIV | Architect |
|---|---|---|---|---|
| 节点身份密钥 purpose 注册、`key_usage`、`subject_ref` | **写** | 读 | 读 | 契约 |
| mTLS CA（`ENROLLMENT_CA`）与信任锚（`sec_trust_anchor`：CA 链、指纹、CRL/OCSP URL、新鲜度） | **写** | 读 | 读 | 契约 |
| 证书签发（enrollment）/ 轮换 / 吊销裁决 | **写** | — | — | 契约 |
| 节点/资源注册、attestation 校验、挑战响应 | — | **写**（资源域） | — | 契约 |
| 门禁消费（证书链/吊销/新鲜度 → `PASS/FAIL/UNKNOWN`） | 判定源 | 门禁执行 | 门禁执行 | 契约 |
| 信任库分发（DSH 侧受信公钥集合） | **签发/发布** | 消费 | 消费 | 契约 |
| 安全事件编号（`sec-inc-*`）与审计关联 | **写** | 只读 | 只读 | 契约 |
| 资源批量吊销的二次审批（OQ-SEC-05/08） | **写**（审批） | 执行 | — | 契约 |

**三条硬边界（沿用 B8 §2，必须写进契约）**

1. 私钥**永不**进入治理面 DB/日志/审计/浏览器/Manifest（EP-INV-07）。
2. 管理面只做四件事：签发一次性 enrollment token、展示指纹/状态、发起请求（暂停/吊销/轮换）、看回执。
3. FLT **不验签私钥、不代签、不持有 CA 私钥**；FLT 只消费 SEC 的判定结果（或读信任锚做本地验签，按 S-B 的 M1+快照兜底）。

---

## 3. Purpose 扩展（OQ-42 扩展内容）

| purpose | 含义 | 私钥持有者 | `key_usage` | 一期状态 | 允许操作 |
|---|---|---|---|---|---|
| `NODE_IDENTITY`（新） | 节点 Ed25519 身份密钥的**公钥指纹**登记与验签用途隔离 | 节点 | `VERIFY` | `PLANNED`（未实现 → `409 KEY_PURPOSE_NOT_IMPLEMENTED`） | 验签（挑战响应/复证/轮换）；登记/退役；**不签发** |
| `ENROLLMENT_CA`（新） | mTLS 客户端证书的**签发 CA**（平台 CA）或其**信任锚**（企业 CA import） | CA（SEC/企业 PKI） | `CERT_ISSUE`（平台 CA）/ `VERIFY`（import 锚） | `PLANNED` | 签发/更新信任锚/吊销；**不用于业务签名** |

**不得**：
- 用 Release 签名密钥代替节点身份或 CA（用途隔离，`resource-manifest-contract.md` §2.2 既有规则）。
- 在 Manifest 内自证公钥（EP-INV-07）。
- 在浏览器执行节点密码学动作（贴公钥/签名/challenge 提交）。

**与 S-A 的关系**：`ENROLLMENT_CA.source` 的一期取值（平台 CA）与"每租户同一时间只能有一个生效 source"由 **S-A** 定稿；本文件只定 purpose 与归属。

**与 S-B 的关系**：验签模式（M1 集中 + 本地快照兜底）由 **S-B** 定稿；本文件只要求"SEC 是判定源，`UNKNOWN` 不得当 `PASS`"。

---

## 4. 精确补丁（Architect 下一轮应用）

### P-NT-01 `resource-manifest-contract.md` §2.2 签名信封 purpose 枚举

**位置**：§2.2 签名信封 JSON（L42–L50）的 `purpose` 行（L46）。

**原文（锚点）**：

```text
  "purpose": "release-manifest | session-manifest | session-lease | tool-grant | ready-evidence",
```

**替换为**：

```text
  "purpose": "release-manifest | session-manifest | session-lease | tool-grant | ready-evidence | activation-receipt | node-identity | enrollment-ca",
```

### P-NT-02 `resource-manifest-contract.md` §2.2 用途隔离说明

**位置**：§2.2 最后一条（L60）。

**原文（锚点）**：

```text
- 密钥用途隔离：`release-manifest` / `session-manifest` / `session-lease` / `tool-grant` / `ready-evidence` 不得共用同一私钥；信任库可分用途加载。**具体密钥归属与轮换周期为 OQ-42，待 Human/SEC 决策**。
```

**替换为**：

```text
- 密钥用途隔离：`release-manifest` / `session-manifest` / `session-lease` / `tool-grant` / `ready-evidence` / `activation-receipt` / `node-identity` / `enrollment-ca` 不得共用同一私钥；信任库可分用途加载。
- **归属（OQ-42 扩展，N4）**：`node-identity`（节点 Ed25519 公钥指纹登记与验签）与 `enrollment-ca`（mTLS 客户端证书签发 CA/信任锚）的**信任根归 SEC**；SEC 负责 purpose 注册、CA/信任锚维护、吊销裁决与安全事件编号；FLT/GW/DELIV **只读消费**（验签/门禁/展示指纹），不持有 CA 私钥、不代签、不做管理面密码学动作。实现细节（平台 CA vs 企业 CA import、验签模式）见 `b4-b7-b8/trust-root-contract.md`（final-round `s-sec-decisions.md` 修正版）。
```

### P-NT-03 `resource-manifest-contract.md` §9.1 信任库分发

**位置**：§9 第 1 条（L362）。

**原文（锚点）**：

```text
1. **信任库分发**：DSH 通过带外配置（类似现有 `release-trusted-public-keys.json`）获得公钥；不得通过 Manifest 自证公钥。轮换需重叠窗口。
```

**替换为**：

```text
1. **信任库分发**：DSH 通过带外配置（类似现有 `release-trusted-public-keys.json`）获得公钥；不得通过 Manifest 自证公钥。轮换需重叠窗口。
   - **信任根权威在 SEC**（N4/OQ-42 扩展）：受信公钥集合 = SEC 发布的信任锚（`MTLS_CA`、`NODE_IDENTITY`、各签名 purpose）快照，按 `purpose` 分节；快照带 `issuedAt`/`expiresAt`/签名，DSH 本地缓存须可回滚、可过期。
   - **不得**由 MKT/FLT/DELIV 各自维护第二套信任库；FLT 只读 SEC 信任锚做门禁判定或消费 SEC 的 `PASS/FAIL/UNKNOWN` 结论（`UNKNOWN` 不得当 `PASS`）。
   - **吊销优先于快照**：已吊销的 `anchorId/keyId` 即使仍在快照 TTL 内也必须拒绝（吊销靠广播推送，不等快照过期）。
```

### P-NT-04 `resource-manifest-contract.md` §10 OQ-42 行

**位置**：§10 表 `OQ-42` 行（L374）。

**原文（锚点）**：

```text
| OQ-42 | SessionManifest/Lease/Ready/ToolGrant 密钥归属、轮换、信任分发 | 复用 Ed25519 体系，按 purpose 分密钥；发布签名密钥与服务端会话密钥分离 | Human + SEC |
```

**替换为**：

```text
| OQ-42 | SessionManifest/Lease/Ready/ToolGrant/ActivationReceipt 密钥归属、轮换、信任分发 | 复用 Ed25519 体系，按 purpose 分密钥；发布签名密钥与服务端会话密钥分离 | Human（已决 A）+ SEC（实现） |
| OQ-42.ext（N4） | **节点信任根扩展**：节点身份密钥（`NODE_IDENTITY`）与 mTLS CA（`ENROLLMENT_CA`）的 purpose/信任锚/吊销/事件编号归 SEC | SEC 主责；`sec_trust_anchor` 扩展 `anchor_type=MTLS_CA\\|NODE_IDENTITY`；FLT 只读消费 | **SEC（实现）+ Architect（契约）** |
```

### P-NT-05 `resource-manifest-contract.md` §5.2 与 `policy_lease` 的关系

**位置**：§5.2（L308–L310）。

**原文（锚点，末句）**：

```text
二者不复用同一表/密钥；实现时新增表，避免改变现有 `policy_lease` 语义（OQ-42 一并确认）。
```

**替换为**：

```text
二者不复用同一表/密钥；实现时新增表，避免改变现有 `policy_lease` 语义（OQ-42 一并确认）。**SessionLease 密钥归 DELIV 签发侧（purpose=`session-lease`），信任根与信任库归 SEC**；`policy_lease`（HMAC）不纳入本信任体系，保持现状。
```

### P-NT-06 `execution-pool-and-dsh-registration.md` §4.2 方案 A 行（归属补充）

**位置**：§4.2 表格 `A（推荐）` 行（L119）。

**原文（锚点）**：

```text
| **A（推荐）** | mTLS 客户端证书（现有 enrollment token + 证书指纹）**+** 资源节点 Ed25519 身份密钥（挑战响应签名）**+** tenant 绑定声明 | 复用现有 mTLS/enrollment 资产；双向身份；可绑定 tenant；离线可验签 | 证书/密钥生命周期运维；需要信任库轮换；节点密钥存于本机需保护 | 一期主方案 |
```

**替换为**：

```text
| **A（推荐，OQ-29 已决）** | mTLS 客户端证书（现有 enrollment token + 证书指纹）**+** 资源节点 Ed25519 身份密钥（挑战响应签名）**+** tenant 绑定声明；**信任根（`ENROLLMENT_CA`/`NODE_IDENTITY`）归 SEC，FLT 只读消费**（N4/OQ-42 扩展） | 复用现有 mTLS/enrollment 资产；双向身份；可绑定 tenant；离线可验签；单一信任根 | 证书/密钥生命周期运维；需要信任库轮换；节点密钥存于本机需保护；SEC 成为在线判定源（需高可用，见 S-B） | 一期主方案 |
```

> OQ-29 的"待决/BLOCKER"字样由 B8 §7 统一回写（本文件不重复），本 P-NT-06 只补信任根归属。

---

## 5. 资源批量吊销（N4 后半句）

| 规则 | 内容 | 依据 |
|---|---|---|
| 单条吊销 | 双人复核 + 安全事件编号 + 职责分离（`sec_resource_revocation`） | S-C/S-E |
| 批量吊销（同租户多资源） | **参照 OQ-SEC-05/08：批量/租户级需二次审批**；每资源独立 `securityIncidentId` 或一个事件号 + 影响清单 | `OQ-closure` §6 第 4 项；N4 |
| 批量上限 | 建议单次 ≤ 500（与批量撤权一致）；超限拆批 | `adr-bulk-revoke-draft.md` |
| 级联 | 吊销 → 广播 → 门禁拒绝 → Lease/ToolGrant 失效 → 运行中终止（顺序不可颠倒） | `immediate-termination.md` §8；B8 §4.4 |
| 审计 | `RESOURCE_REVOKE_REQUESTED/APPROVED/EXECUTED` + `sec_audit_link(SECURITY_INCIDENT)` | S-C |

---

## 6. 与其它交付的边界

| 主题 | 本文件 | 其它 |
|---|---|---|
| 平台 CA vs 企业 CA import、每租户唯一 source | 只引用 | `s-sec-decisions.md` S-A |
| M1 集中判定 + 本地快照兜底、SEC 高可用 | 只引用 | `s-sec-decisions.md` S-B |
| 双人复核实现/事件编号/7 Action/策略值 | 只引用 | `s-sec-decisions.md` S-C～S-F |
| 证明过期安全/时效分类 | 只引用 | `p3-attestation-and-state.md`、`b4-b7-b8/attestation-expiry-semantics.md` |
| 资源注册两阶段/挑战响应 | 不重复 | `integration-of-f37-f38.md` P37-03 |
| OQ-29 状态回写 | 不重复 | `trust-root-contract.md` §7 |

---

## 7. 验收（E2 级；测试 CA/测试节点必须标明）

1. **purpose 隔离**：用 Release 私钥签节点身份 → 验签拒绝；`NODE_IDENTITY` 未实现时返回 `409 KEY_PURPOSE_NOT_IMPLEMENTED`。
2. **信任根单一**：仅 SEC 可写信任锚；FLT/DELIV 写 → 403；跨模块信任库不一致 → 机读校验失败。
3. **私钥边界**：DB/审计/日志/API 响应无节点私钥/CA 私钥；管理面无法代签。
4. **吊销优先**：快照 TTL 内吊销 → 门禁立即拒绝（不等快照过期）。
5. **批量吊销**：无二次审批 → 拒绝；有审批 + 事件号 → 执行 + 级联 + 审计链完整。
6. **UNKNOWN fail-closed**：信任锚 `STALE/UNKNOWN` → 拒绝新任务、**不终止**运行中（P3）。

> 全部 **NOT RUN**；需测试 CA + 测试节点；不得用生产 CA/节点充当验收。

---

## 8. 未决与 NOT RUN

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| N4-1 | `NODE_IDENTITY`/`ENROLLMENT_CA` 的实现排期与 `impl_status` 提升条件 | 一期 PLANNED，诚实提示；二期实现 | SEC |
| N4-2 | 节点身份密钥是否进 OS keychain/TPM | 强制（禁止明文落盘） | SEC |
| N4-3 | 批量吊销二次审批的阈值/是否强制 | 批量/租户级强制 | Human + SEC（OQ-SEC-05/08） |
| N4-4 | `sec_trust_anchor` 的 DDL/迁移顺序 | 随 T4-SEC/CGATE；不要在 FLT 迁移里建 | SEC + Manager |

- **NOT RUN**：未改 `resource-manifest-contract.md`/`execution-pool` 本体；未改 SEC 注册表/代码/Migration；未建 CA/证书/信任锚；未跑 E1/E2/E3；未 commit/push；未伪造 SEC/Human 确认。
