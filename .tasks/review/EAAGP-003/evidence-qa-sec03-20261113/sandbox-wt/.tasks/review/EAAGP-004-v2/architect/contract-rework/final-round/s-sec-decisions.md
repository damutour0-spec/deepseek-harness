# S SEC 决策定稿：`trust-root-contract.md` 修正版（S-A～S-F + R-05 200→202）

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**契约已定稿，实现未开始**）
- 日期：2026-11-12（Human 修正版）
- 主责：**SEC**（CA/密钥 purpose/信任锚/吊销裁决/事件编号实现）+ **Architect**（契约定稿）+ **Human**（已作修正决策）
- 来源：`decisions/adopted-decisions.md` §6（S-A～S-F，**冻结前必须**，S-A/S-C 须冻结前定）；`decisions/consolidated-summary.md` §4 N4；`decisions/design-review-decision-table.md` §S；被修正文档：`b4-b7-b8/trust-root-contract.md`（下称"B8 原文"）
- 边界：**只写本文件**；不改 SEC 注册表/代码/Migration、不改 `trust-root-contract.md` 本体、不改 `sec-read-models.md`/`flt-read-apis`/PD/`docs/adr`；不 commit/push；**不伪造 SEC 实现确认**。
- 效力：本文件 §2 是 **B8 原文的最终修正文本**；与 B8 原文冲突时**以本文件为准**。SEC 落地时把 §2 的文本替换到 B8 对应块（或直接落到 `sec-read-models.md` / 实现），**不要**把两套文本同时保留。

---

## 0. 一句话结论

**平台 CA 先行、企业 CA 走 import（二期）**；每租户**只允许一个生效 `ENROLLMENT_CA.source`**（旧的已签发证书在有效期内仍可验签，但旧 source 立即停止签发）；验签采用 **M1 集中判定 + 本地快照兜底**（快照**只能判 PASS**、带 TTL，吊销靠**广播推送**，SEC 不可达 → **`UNKNOWN` fail-closed**）；吊销采用**专用 `sec_resource_revocation` 双人复核**（真实理由：**一期改动小**），补 **P05 资源吊销视图**、**P11 `SECURITY_INCIDENT` 关联链**、二期并入 `approvals`；事件号 `sec-inc-YYYYMMDD-NNNN`，唯一键 **`tenantId + id`**，保留 `externalIncidentRef`，补 **break-glass 快速建号**；**7 个 Action** 列明且 `request` 与 `approve` 不得由同一 Principal 持有；**策略值（压测不可测）与压测值分离**；**R-05 吊销请求 200 → 202 REQUESTED**。

---

## 1. S-A～S-F + R-05：修正决策正文

### 1.1 S-A CA 模式

| 项 | 修正后 |
|---|---|
| 一期 | **平台 CA**：`ENROLLMENT_CA.source=PLATFORM_CA`，由 SEC 自建签发链（`key_usage=CERT_ISSUE`，`impl_status=PLANNED` 直至实现） |
| 企业 CA | **import 模式，二期**：`source=ENTERPRISE_CA_IMPORT`；节点 CSR 由企业 CA 签发，SEC **不代签**，只导入信任链/CRL/OCSP 并登记证书指纹 |
| 硬规则 | **每租户同一时间只能有一个生效的 `ENROLLMENT_CA.source`**（同一租户双 CA 同时受信会使攻击面翻倍）；旧锚 `ROTATING` 窗口 **≤7d 为硬上限**，**不得**延长到证书 `90d` 有效期，**也不得**由 `sec.ca.manage` 自行延期；如确需超过 7d，必须由 **Human 重新决策**并更新本决策记录（H-8①） |
| 解释 | "生效 source" = **允许签发新证书的 source**。切换 source 后：旧 source **立即停止签发**；旧锚置 `ROTATING`（**仅验签，不可签发**），窗口 **≤ 7d**（`rotating_ends_at ≤ switchedAt + 7d`，与 S-F 的 overlap **7d** 一致），到期 `RETIRED`。**已签发证书只在 ROTATING 窗口内、且未被吊销时仍可验签**；窗口结束后仍链到旧锚的证书按 `UNKNOWN` fail-closed 处理（拒绝新任务，不终止运行中；见 §2.8）。**不允许两个 source 同时处于可签发状态**。 |
| 理由（Human） | 企业 CA 优先需对接每家客户 PKI 与 CRL/OCSP，范围失控；且客户 CRL 挂掉会按 24h fail-closed 拦掉所有新任务 |

### 1.2 S-B 验签模式

| 项 | 修正后 |
|---|---|
| 模式 | **M1 集中判定 + 本地快照兜底**（**不采用**纯 M2 本地验签） |
| 判定 | 验签方（FLT/GW/DELIV）调用 SEC 判定（`PASS/FAIL/UNKNOWN`）；SEC 不可达/超时 → 尝试本地快照 |
| 快照 | **只能用于判 `PASS`**；必须带 `issuedAt`/`expiresAt`/`ttlSeconds`（建议 300s）/`snapshotDigest`/签名；**不得**用快照放行已吊销对象 |
| 吊销 | **广播推送**（SSE/long-poll）为主，收到即失效、不等快照过期；快照只解决"SEC 判定接口短暂不可达时的读放大"，不承担吊销传播 |
| 不可达 | 无快照/快照过期/SEC 返回 `UNKNOWN` → **`UNKNOWN` 按 fail-closed**：拒绝新任务，**不终止运行中**（与 P3 时效性过期一致） |
| 前置 | **SEC 必须高可用**（多副本 + 只读副本 + 判定接口降级策略）；否则"兜底"退化为 M2 的吊销传播窗口 |
| 阈值 | 快照 TTL ≤300s（建议）；`trustAnchor.maxStalenessSeconds`=24h（**可压测调整**，见 S-F） |

### 1.3 S-C 吊销双人复核

| 项 | 修正后 |
|---|---|
| 实现 | **方案 1：专用 `sec_resource_revocation`**（不新增第 5 类审批 kind） |
| 真实理由 | **一期改动小**（不新增 kind、不动审批中心四类队列、迁移面小） |
| 说明（非硬理由） | "避免重开 ADR-15 四类 kind 结论"只是顺带好处；**ADR-15 本身仍 `proposed`**，不构成决定性理由 |
| 二期 | **并入 `approvals`**（统一审批中心）；迁移时保留 `revocationRequestId` 映射 |
| 补 P05 | **P05 审批中心增加"资源吊销"视图**：请求/审批/break-glass/TTL/事件号/影响摘要（只读 + 决策入口） |
| 补 P11 | **P11 安全审计关联增加 `SECURITY_INCIDENT` 关联链**：`link_type=SECURITY_INCIDENT`、`link_id=securityIncidentId` |
| R-05 | **吊销请求接口 `200` → `202 REQUESTED`**（接口契约变更点，见 §1.7/S-C 补丁 P-S-13） |
| 不可逆 | `REVOKED` 不可恢复；`REJECTED/EXPIRED/CANCELLED` 不改资源状态 |

### 1.4 S-D 安全事件编号

| 项 | 修正后 |
|---|---|
| 格式 | `sec-inc-YYYYMMDD-NNNN`（`NNNN` 4 位，租户内按日递增；`YYYYMMDD` 取 **SEC 服务端 UTC 日期**） |
| 唯一键 | **`(tenantId, id)`**（不是全局唯一；跨租户可重复） |
| 并发 | 每 `(tenant, day)` 一个原子序列（`sec_security_incident_seq` 或 `INSERT ... ON CONFLICT DO UPDATE`）；建议不依赖 `count(*)` |
| 溢出 | 单租户单日 > 9999 → `409 SECURITY_INCIDENT_SEQ_EXHAUSTED`（不得截断/复用） |
| 外部映射 | **保留 `externalIncidentRef`**（可空；存在时 `(tenantId, externalIncidentRef)` 唯一）；用于对接 SOC/JIRA |
| break-glass | **补快速建号入口**：`POST /api/v1/sec/security-incidents`（`mode=BREAK_GLASS`）→ 立即返回事件号 + 允许执行吊销；**紧急也必须带事件号** |
| 必填范围 | `revoke`（含 break-glass）、`reasonClass=SECURITY` 的 `suspend`、CA/密钥吊销；`rotate`/池动作不需要 |
| 缺失 | `400 SECURITY_INCIDENT_REQUIRED`（不得用"无事件号"绕过） |

### 1.5 S-E 7 个 Action 与 SoD

| # | Action | 用途 | 风险 | 归属 |
|---|---|---|---|---|
| 1 | `mkt.resource.suspend` | 资源暂停（维护/安全；从 `mkt.resource.manage` 拆出） | HIGH | FLT 执行 / SEC 复核（安全类） |
| 2 | `mkt.resource.revoke.request` | 发起吊销请求（202 REQUESTED） | HIGH | 平台运维/安全响应 |
| 3 | `sec.resource.revoke.approve` | 审批吊销（双人第二人） | HIGH | SEC 审批人 |
| 4 | `sec.resource.revoke.breakglass` | break-glass 立即吊销 | CRITICAL | SEC 安全值班 |
| 5 | `sec.ca.manage` | CA/信任锚轮换、密钥紧急吊销（双人） | CRITICAL | SEC 安全管理员 |
| 6 | `mkt.resource.manage` | 资源管理（**已有；拆分后保留**给 register/heartbeat/rotate-key 等非吊销动作） | HIGH | FLT |
| 7 | `sec.audit.read` | 审计查看（**已有**）；导出另授权（OPEN） | LOW | SEC/审计员 |

**SoD 硬约束**
1. `mkt.resource.revoke.request` 与 `sec.resource.revoke.approve` **不得由同一 Principal 持有**（同租户）；作为 **PDP 配置**登记（配置项 `sec.resource.revoke.sod`）。
2. `sec.resource.revoke.breakglass` 与 `sec.resource.revoke.approve` **建议**分离（同人不得既 break-glass 又事后复核）。
3. 审批人只看到 `payloadHash` + 影响摘要，不接触申请人会话/私钥。

### 1.6 S-F 策略值 vs 压测值（分离）

| 类别 | 项 | 值 | 谁能定 |
|---|---|---|---|
| **策略值**（压测不可测，需人定） | 客户端证书有效期 | **90d** | Human + SEC（已定） |
| | 轮换提前量 | **60d** | 同上 |
| | 新旧证书重叠 | **7d** | 同上 |
| | **旧锚 ROTATING 窗口**（验签宽限） | **≤7d**（与 overlap 同一值，H-8①） | Human（已定）；不得延长 |
| | 吊销请求 TTL | **15min** | 同上（新增） |
| | break-glass 事后复核 | **24h** | 同上（新增） |
| | break-glass 是否允许 | **允许**（留痕） | Human（H-E，已定） |
| **压测可定**（实现后实测调整） | CRL/信任锚同步频率 | 24h（M1 + 实时广播下可接受） | SEC（压测后调） |
| | 走快照/企业 CA import 时的同步频率 | **必须缩短或要求 OCSP**（不得沿用 24h） | SEC |
| | 判定接口 p95 / 可用性 | 目标值待压测（不写死） | SEC + Architect |
| | 快照 TTL | 建议 300s（可调） | SEC |

> 规则：**策略值不得因为压测结果而改变**（它们是安全/合规取舍，不是性能参数）；压测只能调整"同步频率/缓存 TTL/接口目标"。两栏在 profile 配置中分开存放（`policy.*` vs `runtime.*`），变更审计分两类。

### 1.7 R-05（并入 S-C）

| 项 | 修正后 |
|---|---|
| 接口 | `POST /api/v1/market/dsh/resources/{resourceId}/revoke` |
| 旧行为 | `200 { registrationStatus: "REVOKED", … }`（**直接改状态**） |
| **新行为** | **`202 { revocationRequestId, payloadHash, expiresAt, status: "REQUESTED" }`**（**不立即改状态**；资源保持原状态直到审批通过） |
| 审批 | `POST /api/v1/sec/resource-revocations/{revocationRequestId}/decide` → `APPROVE` `202`（executing）/ `REJECT` `200` |
| 幂等 | 同一 `Idempotency-Key` 返回同一请求；重复 approve → `200` 当前状态（不重复级联） |
| 同步 | `flt-read-apis-r09-r21.md` §15.2（L647–L665）必须同步（P-S-14）；PD 的 R-05 按钮文案从"吊销"改为"发起吊销（需二次确认）" |
| `suspend` | **保持 200**（可恢复动作，不改成 202）；安全类 `suspend` 需事件号 + 复核 |

---

## 2. 最终修正文本（替换 B8 对应块；**以本节为准**）

### 2.1 §0 一句话结论（替换 B8 §0）

```text
资源身份信任根 = **SEC 签发的 mTLS 客户端证书（`ENROLLMENT_CA`）** + **SEC 登记的节点 Ed25519 公钥（`NODE_IDENTITY`）** + **tenant 绑定**；**私钥只在节点侧**，管理面（含浏览器）**不接触私钥/不代签**，FLT **只消费并展示指纹**。

- **CA 模式（S-A）**：一期 **平台 CA**（`source=PLATFORM_CA`）；企业 CA 走 **import 模式**（`source=ENTERPRISE_CA_IMPORT`，二期），SEC 不代签、只导锚。**每租户同一时间只能有一个生效 `ENROLLMENT_CA.source`**；旧锚仅以 `ROTATING` 验签 **≤7d**（H-8①），到期 `RETIRED`。
- **验签模式（S-B）**：**M1 集中判定 + 本地快照兜底**；快照**只判 PASS**、带 TTL；吊销靠**广播推送**；SEC 不可用时 **`UNKNOWN` 按 fail-closed**（拒绝新任务，不终止运行中）。
- **吊销（S-C）**：**专用 `sec_resource_revocation` 双人复核**（理由：一期改动小；二期并入 `approvals`），补 P05 资源吊销视图、P11 `SECURITY_INCIDENT` 关联链；**R-05 吊销请求 202 REQUESTED**。
- **事件号（S-D）**：`sec-inc-YYYYMMDD-NNNN`，唯一键 `(tenantId, id)`；保留 `externalIncidentRef`；break-glass 可快速建号（仍必须带事件号）。
- **PR-28 的"合规"**在一期 = **已注册 + 证明有效 + tenant 绑定 + 证书未吊销**，设备合规声明 **informational**。
```

### 2.2 §2 信任根对象模型（替换表 + 边界）

```text
| 对象 | 谁生成/持有私钥 | 谁登记/签发 | 生命周期（策略值） | 用途 |
|---|---|---|---|---|
| **mTLS 客户端证书** | 节点（CSR 在节点生成私钥） | 一期：SEC 平台 CA（`PLATFORM_CA`）；二期：企业 CA（`ENTERPRISE_CA_IMPORT`，SEC 只登记） | 90d / 60d 轮换 / 7d overlap | 传输层双向认证；绑定 node/tenant |
| **节点身份密钥**（Ed25519） | 节点（私钥不出节点） | 节点自生成；公钥经 R-20 注册；SEC 登记 `nodeKeyId` | 长期，`rotate-key`（R-12）轮换 | 挑战响应签名（注册/复证/轮换） |
| **信任锚**（CA/公钥） | —（公钥材料） | **SEC 维护** `sec_trust_anchor` + `sec_ca_binding` | 与 CA/密钥同步；`TRUSTED/ROTATING/RETIRED/REVOKED/UNKNOWN` | 验签方（FLT/GW/DELIV）只读消费 |
| **DSHResource 记录** | — | FLT 登记（`flt_dsh_resource`） | 注册→吊销 | 门禁/候选/审计的事实来源 |
```

边界 1～4 保持 B8 原文（私钥不进治理面/管理面四件事/浏览器不做密码学/FLT 不验签不代签不持 CA 私钥）。

### 2.3 §3.1 Purpose 注册（替换 `ENROLLMENT_CA` 行与说明）

```text
| purpose | 含义 | 私钥持有者 | 一期实现状态 | 允许操作 |
|---|---|---|---|---|
| `NODE_IDENTITY` | 节点 Ed25519 身份密钥的公钥指纹登记与验签用途隔离 | 节点 | **PLANNED**（未实现前显示"目标能力，尚未开放"） | 验签（挑战响应）；登记/退役；**不**签发 |
| `ENROLLMENT_CA` | mTLS 客户端证书的签发 CA（平台 CA）或信任锚（企业 CA import） | 平台 CA = SEC；企业 CA = 客户 PKI | **PLANNED** | 签发/更新信任锚/吊销；**不**用于业务签名 |
```

说明补充：

```text
- `ENROLLMENT_CA.source` 取值：`PLATFORM_CA`（一期）| `ENTERPRISE_CA_IMPORT`（二期）。**同一租户只能有一个生效 source**（见 §3.2 规则 9）。
- import 模式下 SEC **不签发**、不托管企业 CA 私钥；只导入信任链、CRL/OCSP 端点与证书指纹，并做判定。
```

### 2.4 §3.2 `sec_trust_anchor` 扩字段（替换 P-B8-02 的替换文本）

```text
sec_trust_anchor
  anchor_id            TEXT PK
  tenant_id            TEXT                    -- NULL = 平台级（跨租户 CA）
  chain_id             TEXT NOT NULL           -- 信任链组；轮换产生新 anchor 但 chain_id 不变
  anchor_type          TEXT NOT NULL           -- SIGNING_KEY|MTLS_CA|NODE_IDENTITY
  key_id               TEXT                    -- 可为 NULL：企业 CA / 外部导入无 sec_key 行
  subject_dn           TEXT                    -- CA 主体（MTLS_CA）
  fingerprint_sha256   TEXT NOT NULL           -- DER/公钥的 sha256（十六进制）；页面只显示前 16 位 + 可复制全量
  chain_ref            TEXT                    -- 证书链/公钥材料引用（受限存储，非明文密钥）
  source               TEXT NOT NULL           -- PLATFORM_CA|ENTERPRISE_CA_IMPORT|FLT_NODE_KEY
  status               TEXT NOT NULL           -- TRUSTED|ROTATING|RETIRED|REVOKED|UNKNOWN
  rotating_started_at  TIMESTAMPTZ           -- 进入 ROTATING 的时点
  rotating_ends_at     TIMESTAMPTZ           -- = min(原 not_after, 切换时点+7d)；到期 RETIRED
  verification_only    BOOLEAN NOT NULL DEFAULT false -- ROTATING=true：只验签、不签发
  not_before / not_after TIMESTAMPTZ
  overlap_window_seconds INT
  crl_url / ocsp_url    TEXT
  last_synced_at        TIMESTAMPTZ
  next_sync_at          TIMESTAMPTZ
  sync_status           TEXT NOT NULL           -- OK|STALE|UNKNOWN
  revoked_count         INT DEFAULT 0
  created_at / updated_at
  UNIQUE (chain_id, fingerprint_sha256)

sec_ca_binding                              -- 新增：每租户单一生效 CA source（S-A）
  scope_key            TEXT PK              -- 'platform' 或 tenantId
  tenant_id            TEXT                 -- 'platform' 时为 NULL
  source               TEXT NOT NULL        -- PLATFORM_CA|ENTERPRISE_CA_IMPORT
  chain_id             TEXT NOT NULL        -- 当前生效链
  activated_at         TIMESTAMPTZ NOT NULL
  activated_by         TEXT NOT NULL        -- 双人：approver_1/approver_2 另存审计
  revision             INT NOT NULL DEFAULT 1
  trust_epoch          INT NOT NULL DEFAULT 1 -- 锚状态单调计数：binding 切换/ROTATING/RETIRED/REVOKED +1

-- 硬约束：ROTATING 窗口 ≤7d（H-8①）
CHECK (rotating_ends_at IS NULL OR rotating_ends_at <= rotating_started_at + interval '7 days')
```

> 唯一性由 `sec_ca_binding.scope_key` 主键天然保证（一个 scope 一行 = 一个生效 source）；`sec_trust_anchor` 可有多行（轮换/历史），但**只有 `chain_id = binding.chain_id` 的链可签发**。

> 作用域：`rotating_started_at/rotating_ends_at/verification_only` 只对 `anchor_type=MTLS_CA`（CA source 切换）生效；`NODE_IDENTITY` 的密钥轮换沿用 B8 §4.2 的 `gracePeriodSeconds`，**不受本文 7d 约束**（其窗口由 SEC 另定）。

### 2.5 §3.2 规则 5～10（替换 P-B8-03 的 5～8，并新增第 9 条与第 10 条）

```text
5. **`NODE_IDENTITY`**：只登记节点 Ed25519 **公钥指纹**与 `subject_ref`（nodeId/resourceId），用途=验签（挑战响应/复证/轮换）；**不签发、不托管、不导出**私钥；`impl_status=PLANNED`，未实现前 `409 KEY_PURPOSE_NOT_IMPLEMENTED`。密钥退役（`RETIRED`）后，用该钥签名的复证一律失败（`SHR_NODE_KEY_RETIRED`）。
6. **`ENROLLMENT_CA`**：平台 CA 时 `source=PLATFORM_CA`、`key_id` 指向 CA 签发密钥（`key_usage=CERT_ISSUE`、`impl_status=PLANNED`）；企业 CA import 时 `source=ENTERPRISE_CA_IMPORT`、`key_id=NULL`、`chain_ref` 存信任链。`sync_status∈{STALE,UNKNOWN}` 或 CRL 新鲜度 > `runtime.trustAnchorMaxStalenessSeconds`（建议 24h，压测后调）时，验签方**必须**按"不可判定"处理（fail-closed：拒绝新任务，不终止运行中；见 `b4-b7-b8/attestation-expiry-semantics.md` §3.2/§4）。
7. **吊销权威在 SEC**：证书/节点密钥/CA 的吊销状态只由 SEC 写入；FLT/GW/DELIV **只读**；吊销广播必须带 `anchorId/keyId`、`revokedAt`、`reasonCode`、`securityIncidentId`；验签方本地缓存吊销状态，**不得**因缓存命中而放行已吊销证书。
8. **私钥边界**：SEC 不保存节点私钥/客户端证书私钥；`sec_key` 只保存公钥指纹与元数据；审计/日志/事件**禁止**输出 `chain_ref` 原文或任何私钥材料。
9. **每租户单一生效 CA source（S-A）**：
   a. 任意时刻，`sec_ca_binding` 对每个 `scope_key` 只有一行；平台默认 `scope_key='platform'`，租户可覆盖为 `tenantId`。
   b. 租户级 binding 存在时，**平台 binding 对该租户不参与签发**（不允许两个 source 同时可签发）。
      切换提交时（单事务 + CAS）：
      - 旧 binding 的锚：`status=ROTATING`、`verification_only=true`、`rotating_started_at=switchedAt`、`rotating_ends_at = min(anchor.not_after, switchedAt + 7d)`；旧 source **立即**停止签发。若 `min(...) ≤ switchedAt`（旧锚已过期）→ **直接 `RETIRED`**，不产生 ROTATING 窗口。
      - 新 binding 的锚：`status=TRUSTED`、`verification_only=false`；`sec_ca_binding.trust_epoch += 1`（单调，不回退）。
      - 任一时刻"可签发" anchor 必须恰好 1 个；机读校验 `SEC_CA_DUAL_SOURCE_ACTIVE`。
      - `ROTATING` 窗口 **≤7d**（H-8①）；到期由定时任务置 `RETIRED`，**不得**自动延期，**也不得**由 `sec.ca.manage` 自行延期；如确需超过 7d，必须由 Human 重新决策。
      窗口内：旧锚签发的证书在**未被吊销**时仍可验签（避免切换瞬间全断）；窗口结束后：仍链到旧锚的证书 → 验签方 `UNKNOWN`（时效性不可判定，fail-closed：拒绝新任务、不终止运行中；运行中按 Lease TTL 到期终止）。
      两条独立失效路径 **不得合并**：
      ① **吊销**（`REVOKED`/CRL 命中）→ 安全失败（M-07，`revocationEpoch+1`，立即终止）；
      ② **旧锚窗口结束/证书过期**（非吊销）→ 时效性 `UNKNOWN`（P3 §1.1，不 bump `revocationEpoch`，不终止运行中）。
   c. 切换到企业 CA import 或回切平台 CA，均属 `sec.ca.manage`（**双人复核** + 审计 + 通知 SEC 值班）；切换不得复用旧 `chain_id`。
   d. **禁止**"双 CA 同时 TRUSTED 且都能签发"的配置；机读校验必须能检出（`SEC_CA_DUAL_SOURCE_ACTIVE`）。
10. **trustEpoch 规则（C-4）**：
    a. `sec_ca_binding.trust_epoch` 是每 `scope_key` **单调递增**的信任状态版本，初始 1；禁止回退/重置。
    b. +1 时机：binding 切换提交；锚 `TRUSTED→ROTATING`；`ROTATING→RETIRED`；锚 `REVOKED`；CA 密钥泄露/紧急轮换。
    c. **计划内轮换只 bump `trust_epoch`，不 bump `revocationEpoch`**（轮换不是授权撤销）；**CA 密钥泄露/锚 REVOKED 同时 bump 两者**（前者失效信任，后者触发 M-07 终止）。
    d. 验签证据必须记录 `trustEpoch`；本地快照带 `trustEpoch` 与吊销水位；收到更高 `trustEpoch` 广播后，旧快照一律 `UNKNOWN`。
    e. 快照仅可加速 PASS，**不得**用低 `trustEpoch` 快照放行高 epoch 的锚状态。
```

### 2.6 §3.3 信任锚 API 与错误码（替换 P-B8-04/P-B8-05 的增量）

```text
GET  /api/v1/sec/trust-anchors/{anchorId}                 （详情：指纹/链/CRL 新鲜度；提案）
GET  /api/v1/sec/trust-anchors?type=MTLS_CA|NODE_IDENTITY （按类型筛选；提案）
POST /api/v1/sec/trust-anchors/{anchorId}/sync            （触发同步；提案，NOT RUN）
GET  /api/v1/sec/ca-bindings/{scopeKey}                   （当前生效 CA source/chain；提案）
POST /api/v1/sec/ca-bindings/{scopeKey}:switch            （切换 source；双人复核，提案，NOT RUN）
POST /api/v1/sec/security-incidents                       （建号；mode=NORMAL|BREAK_GLASS；提案）
POST /api/v1/sec/dsh-auth:verify                           （M1 判定：PASS/FAIL/UNKNOWN；服务间 mTLS；提案）
```

```text
| 错误码 | HTTP | 含义 |
|---|---|---|
| `CA_NOT_CONFIGURED` | 409/503 | 未配置 `ENROLLMENT_CA` 信任锚 / 无生效 binding |
| `CA_SOURCE_CONFLICT` | 409 | 同租户已存在另一生效 source（S-A 规则 9） |
| `TRUST_ANCHOR_STALE` | 503 | 信任锚/CRL 同步过期（不可判定） |
| `CERT_REVOKED` | 403 | 客户端证书已吊销 |
| `NODE_IDENTITY_NOT_REGISTERED` | 403 | 节点公钥未登记/已退役 |
| `DUAL_CONTROL_REQUIRED` | 409/428 | 吊销/CA 切换缺第二审批人 |
| `SECURITY_INCIDENT_REQUIRED` | 400 | 缺安全事件编号 |
| `SECURITY_INCIDENT_SEQ_EXHAUSTED` | 409 | 单租户单日事件号用尽（S-D） |
| `SOD_VIOLATION` | 403 | 申请人与审批人相同 |
| `BREAK_GLASS_REVIEW_PENDING` | 409 | break-glass 后 24h 未补复核 |
| `CA_ROTATING_WINDOW_EXCEEDED` | 409 | 旧锚 ROTATING 窗口 >7d（机读校验拒绝） |
| `TRUST_ANCHOR_RETIRED` | 503 | 证书仍链到已 RETIRED 的旧锚（UNKNOWN，fail-closed：只拒新任务） |
```

> `POST /api/v1/sec/dsh-auth:verify` 为**服务间内部接口**（mTLS + 服务 principal），一期**不新增第 8 个业务 Action**；若 SEC 要求 Action 化，另议 `sec.trust.verify`（不在 S-E 的 7 个内）。

### 2.7 §4.1 签发（替换 B8 §4.1）

```text
1. 管理员在治理面创建一次性 enrollment token（tenantId/nodeId/TTL；明文只交付一次；不写 URL/日志）
2. 节点生成私钥（优先 OS keychain/TPM，禁止明文落盘）与 CSR（CN/SAN = nodeId；keyUsage=clientAuth）
3. 解析生效 CA（`sec_ca_binding`）：
   - `PLATFORM_CA`：节点调 SEC 签发端点（提案：POST /api/v1/sec/enrollment-ca/sign）
   - `ENTERPRISE_CA_IMPORT`：节点按租户配置向企业 CA 申请（SEC 不代签），SEC 只登记证书指纹与链
4. SEC 校验：token 一次性/未过期、nodeId/tenant 匹配、CSR 签名自证、SAN 规范、binding 的 source 允许签发
5. 签发/登记客户端证书（策略值：90d 有效，60d 开始轮换，7d overlap）；登记 certFingerprint(sha256 DER)
6. 返回证书链 + 指纹；私钥不出节点
```

### 2.8 §4.3 验签方如何用信任锚（替换 M1/M2 表为 S-B 定稿）

```text
**M1 集中判定 + 本地快照兜底（S-B 定稿）**

| 步骤 | 行为 |
|---|---|
| 1 | 验签方调用 SEC `dsh-auth:verify`（mTLS，服务 principal），提交 `{certChain, nodeKeyId, tenantId, resourceId, challenge?}` |
| 2 | SEC 返回 `PASS/FAIL/UNKNOWN` + `reasonCode` + `checkedAt` + `snapshotVersion`（一次性判定，不缓存授权结论） |
| 3 | SEC 不可达/超时 → 查本地快照：仅当 ① `issuedAt/expiresAt` 有效、②判定结果为 `PASS`、③ `snapshot.trustEpoch == 本地已见最高 trustEpoch`、④ `snapshot.revocationWatermark ≥ 本地已见最高吊销水位` 时放行；`FAIL` 一律拒绝；快照不含的吊销对象/旧锚证书按 `UNKNOWN` 处理 |
| 4 | 已吊销对象（广播已收到）→ **立即拒绝**，即使快照 TTL 未过 |
| 5 | 无快照/快照过期/SEC 返回 `UNKNOWN` → `UNKNOWN` → **fail-closed**：拒绝新任务，**不终止运行中**（P3） |
| 6 | 判定结果写入门禁证据（`gateDecision.checks[]` 只含 `ok/reasonCode/asOf`，不暴露证书原文） |
| 7 | 旧锚 `RETIRED` 后仍链到旧锚的证书 → `UNKNOWN`（时效性，不终止运行中）；若同时 CRL 命中 → `FAIL`（安全失败，M-07） |
```

```text
- 快照必须带 `trustEpoch` 与 `revocationWatermark`（C-4）；低 epoch/低水位的快照不得放行。
- `revocationWatermark` = SEC 吊销广播的**单调吊销序号**（`revocationSeq`，按租户）在快照生成时的最高值；与 P4 的 `revocationEpoch`（授权撤销，DELIV 维护）**不同**。`revocationSeq` 的实现（存储/并发/断线补推）属 SEC-3 范围，本文只要求快照携带水位；在 SEC 确认前该字段为**提案**。
- **不采用**纯 M2（本地验签为主）：吊销传播窗口不可控。
- 快照分发：SEC 发布签名快照（`purpose=trust-snapshot`；若 SEC 拒绝新增 purpose，则退化为 HTTPS + 短期 TTL，TTL ≤300s）。**该 purpose 是否新增由 SEC 决定（S-B-1）**。
- **SEC 高可用是前提**：M1 必须多副本；判定接口降级（只读副本/快照）不得改变 `UNKNOWN` fail-closed 语义。
```

### 2.9 §6.2 双人复核（替换"实现方式二选一"）

```text
**实现方式已定（S-C）：方案 1 —— 专用 `sec_resource_revocation`**

- **理由**：**一期改动小**（不新增审批 kind、不动审批中心四类队列、迁移面小），与 ADR-15 是否批准无关；ADR-15 仍 `proposed`，不构成硬理由。
- **二期**：并入 `approvals`（统一审批中心），保留 `revocationRequestId` 映射与历史只读。
- **P05**：审批中心增加"资源吊销"视图（请求/审批/break-glass/TTL/事件号/影响摘要）。
- **P11**：安全审计关联增加 `SECURITY_INCIDENT` 链（`link_type=SECURITY_INCIDENT`，`link_id=securityIncidentId`）。
- **不做**：不新增第 5 类审批 kind（`market-resource-revoke`）作为一期方案。
```

规则 1–8 保留 B8 原文，其中：
- 规则 2（载荷绑定）、3（TTL **15min**，S-F）、4（幂等）、5（不可逆）、6（审计）、7（break-glass **24h 复核**，S-F）、8 改为上文。
- 表 `sec_resource_revocation` 保留 B8 字段，追加：`external_incident_ref TEXT`、`second_approver_id TEXT`、`source_of_request TEXT`（`API|BREAK_GLASS`）。

### 2.10 §6.3 安全事件编号（替换 S-D 定稿）

```text
- 格式：**`sec-inc-YYYYMMDD-NNNN`**（`NNNN` 4 位；按 **UTC 日期**；租户内按日递增）。
- **唯一键：`(tenantId, id)`**（跨租户可重复；不做全局唯一）。
- 分配：`sec_security_incident_seq(tenant_id, day)` 原子自增（`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`）；禁止 `count(*)+1`。
- **保留 `externalIncidentRef`**（可空；存在时 `(tenantId, externalIncidentRef)` 唯一），用于对接 SOC/JIRA；SEC 不解析其格式。
- **break-glass 快速建号**：`POST /api/v1/sec/security-incidents`（`mode=BREAK_GLASS`）→ 立即返回事件号；随后吊销必须引用该号（**紧急也必须带事件号**）。
- 溢出：单租户单日 > 9999 → `409 SECURITY_INCIDENT_SEQ_EXHAUSTED`。
- 必填范围：`revoke`（含 break-glass）、`reasonClass=SECURITY` 的 `suspend`、CA/密钥吊销；`rotate`/池动作不需要。
- 缺失 → `400 SECURITY_INCIDENT_REQUIRED`（不得绕过）。
- 审计：`sec_audit_link.link_type=SECURITY_INCIDENT`，`link_id=securityIncidentId`，可反查全部关联动作（P11）。
```

### 2.11 §6.4 职责分离矩阵（替换表）

```text
| 动作 | 申请人 | 审批/复核人 | 执行者 | 双人？ | Action |
|---|---|---|---|---|---|
| 创建/编辑池、暂停/排空/关闭 | 平台运维 | — | FLT | 否 | `mkt.pool.manage` |
| 资源 `suspend`（维护/安全） | 平台运维/安全 | `reasonClass=SECURITY` 时 SEC 复核 | FLT | 安全类=是（简版）；维护类=否 | `mkt.resource.suspend` |
| 资源 `revoke` | 平台运维/安全响应 | **SEC 审批人（≠申请人）** | FLT | **是** | `mkt.resource.revoke.request` + `sec.resource.revoke.approve` |
| break-glass revoke | SEC 安全值班 | 事后 24h 复核 | FLT | 先斩后奏（必须带事件号） | `sec.resource.revoke.breakglass` |
| 节点密钥 `rotate-key` | 平台运维 | 通知安全（不阻塞） | FLT（验签）+ 节点（签名） | 否 | `mkt.resource.manage` |
| CA/信任锚轮换、**CA source 切换**、密钥紧急吊销 | SEC 安全管理员 | **SEC 第二人** | SEC | **是** | `sec.ca.manage` |
| 池/AUTO 调度值班 | AUTO 值班 | — | AUTO | 否 | `mkt.automation.*`（只读池） |
| 审计查看/导出 | 审计员 | 导出另授权 | SEC | 否 | `sec.audit.read`（导出 OPEN） |
```

硬约束（替换 B8 §6.4 的三条）：

```text
1. `mkt.resource.revoke.request` 与 `sec.resource.revoke.approve` **不得由同一 Principal 同时持有**（同租户）；由 PDP 校验，作为配置项 `sec.resource.revoke.sod` 登记（S-E）。
2. `sec.resource.revoke.breakglass` 与 `sec.resource.revoke.approve` 建议分离（同人不得既 break-glass 又事后复核）。
3. 审批人看不到申请人的会话/私钥等敏感信息（只看 `payloadHash` + 影响摘要）。
4. 所有动作写 `sec_audit_event`；`revoke`/CA 操作必须带 `securityIncidentId`。
```

### 2.12 §6.5 R-05 请求字段（替换，含 202）

```json
POST /api/v1/market/dsh/resources/{resourceId}/revoke
{
  "reason": "密钥泄露",
  "reasonClass": "COMPROMISE",
  "securityIncidentId": "sec-inc-20261112-0007",
  "confirmResourceId": "dshres…",
  "expectedRevision": 3,
  "breakGlass": false
}
→ **202** { "revocationRequestId": "rvk.…", "payloadHash": "sha256:…", "expiresAt": "…", "status": "REQUESTED" }
```

```text
- `suspend` 增 `reasonClass`（`MAINTENANCE|SECURITY`）+ 安全类必填 `securityIncidentId`；**`suspend` 保持 200**（可恢复）。
- `revoke` **不再直接 `200 REVOKED`**，改为 **202 REQUESTED**（R-05 变更点）；审批通过才改资源状态。
- 同步：`flt-read-apis-r09-r21.md` §15.2 按 P-S-14 修改；新错误码 `DUAL_CONTROL_REQUIRED`/`SOD_VIOLATION`/`SECURITY_INCIDENT_REQUIRED` 与 P37-04b 的 `FLT_*` 前缀映射（见 §5）。
```

### 2.13 §11 残余决策（替换 T-1～T-9 为已决/待实现）

```text
| # | 事项 | 结论 | 状态 |
|---|---|---|---|
| T-1 | 平台 CA vs 企业 CA 委托 | **一期平台 CA；企业 CA import 二期；每租户单一 source**（S-A） | **已决（Human 2026-11-12）**；实现待 SEC |
| T-2 | 证书有效期/轮换提前量/overlap | **90d / 60d / 7d**（策略值，S-F）；旧锚 `ROTATING` 窗口 **≤7d**（H-8①，与 overlap 同一值） | **已决**；实测不改策略值；7d 窗口为硬上限，不得延长 |
| T-3 | 验签模式 | **M1 + 本地快照兜底**（快照只判 PASS、带 TTL；UNKNOWN fail-closed；吊销广播）（S-B） | **已决**；SEC 高可用为前提 |
| T-4 | 双人复核实现 | **方案 1 专用 `sec_resource_revocation`**（理由：一期改动小）+ P05/P11 增视图（S-C） | **已决**；二期并入 approvals |
| T-5 | break-glass | **允许**，24h 复核 + P0（S-F）；必须带事件号 | **已决**（H-E 已定） |
| T-6 | 安全事件编号 | 自建 `sec-inc-`，唯一键 `(tenantId,id)`，保留 `externalIncidentRef`，break-glass 快速建号（S-D） | **已决**；实现待 SEC |
| T-7 | 合规声明是否硬门禁（OQ-FLT-14） | **保持 informational**（一期） | **保持 OPEN**（Human 未改） |
| T-8 | 信任锚/CRL 新鲜度 | 24h **可压测调整**；快照/企业 CA 必须缩短或要求 OCSP（S-F） | **压测值**（SEC） |
| T-9 | Action 注册 7 项 | 按 S-E 清单登记；request≠approve 同一 Principal | **已决**；SEC 落注册表 |
```

### 2.14 §12 NOT RUN（替换末条，避免"所有默认值均为建议值"的过时表述）

```text
- 未修改 `sec-read-models.md`、`execution-pool-and-dsh-registration.md`、`flt-read-apis-r09-r21.md`、SEC 注册表/代码/Migration、PD、ADR。
- 未创建 CA/证书/密钥/信任锚/`sec_ca_binding`/双人记录表；未实现签发/轮换/吊销/验签/双人复核/break-glass/快照；未对接任何企业 CA/SOC。
- 未跑 E1/E2/E3；未做安全测试/渗透/密钥泄露演练。
- **已定（Human 2026-11-12）**：S-A 平台 CA + import 二期 + 单一 source + **旧锚 ROTATING ≤7d（H-8①）**；S-B M1+快照；S-C 方案 1 + P05/P11 + R-05 202；S-D 事件号规则；S-E 7 Action + SoD；S-F 策略值（90d/60d/7d/15min/24h）。
- **仍为建议/压测值**：信任锚/CRL 同步频率（24h）、快照 TTL（300s）、判定接口性能目标——**实现后压测调整，不得反过来改策略值**。
- 未 commit / push；未伪造 Human/SEC 确认（契约决策已定，**SEC 实现与注册表登记未发生**）。
```

---

## 3. S-A～S-F / R-05 与补丁对照

| 决策 | 影响块 | 最终文本位置 |
|---|---|---|
| S-A | B8 §0 / §2 / §3.1 / §3.2（DDL+规则 9）/ §4.1 / §6.4 / §11 T-1 | §2.1 / §2.2 / §2.3 / §2.4+§2.5 / §2.7 / §2.11 / §2.13 |
| S-B | B8 §4.3 / §0 / §11 T-3/T-8 / §8 威胁表 | §2.8 / §2.1 / §2.13 |
| S-C | B8 §6.2 / §11 T-4 / §12 | §2.9 / §2.13 / §2.14 |
| S-D | B8 §6.3 / §3.3 错误码 | §2.10 / §2.6 |
| S-E | B8 §6.4 / §3.3 API | §2.11 / §2.6 |
| S-F | B8 §2 / §6.2 规则 3/7 / §11 T-2/T-8 | §2.2 / §2.9 / §2.13 |
| R-05 | B8 §6.2 流程 / §6.5 / `flt-read-apis` §15.2 | §2.9 / §2.12 / 下文 P-S-14 |

---

## 4. 依赖文档的同步补丁（不改本体，给精确文本）

### P-S-14 `flt-read-apis-r09-r21.md` §15.2（R-05 202）

**位置**：§15.2（L647–L665）。

**原文（锚点，L654–L656）**：

```text
POST /api/v1/market/dsh/resources/{resourceId}/revoke
...
→ 200 { "resourceId": "…", "registrationStatus": "REVOKED", "revision": 4, "cascade": { "assignmentsPaused": 1, "leasesInvalidated": 2, "toolGrantsInvalidated": 3, "sessionsTerminating": 1 } }
```

**替换为**：

```text
POST /api/v1/market/dsh/resources/{resourceId}/revoke
{ "reason", "reasonClass", "securityIncidentId", "confirmResourceId", "expectedRevision", "breakGlass" }
→ **202** { "revocationRequestId": "rvk.…", "payloadHash": "sha256:…", "expiresAt": "…", "status": "REQUESTED" }
  （不立即改资源状态；审批通过后由 sec.resource.revoke.approve 返回 202 + cascade 摘要）

POST /api/v1/sec/resource-revocations/{revocationRequestId}/decide
{ "decision": "APPROVE"|"REJECT", "nonce", "expectedRevision" }
→ APPROVE: 202 { resourceId, registrationStatus: "REVOKED", revision, cascade: {...} }
→ REJECT:  200 { status: "REJECTED" }
```

并在 §15.2 规则中追加：

```text
6. `revoke` 返回 **202 REQUESTED**；禁止返回 200 直接 `REVOKED`（S-C/R-05）。
7. `suspend` 保持 200；`reasonClass=SECURITY` 必须带 `securityIncidentId`。
8. 双人/SoD/事件号错误码：`FLT_DUAL_CONTROL_REQUIRED`/`FLT_SOD_VIOLATION`/`FLT_SECURITY_INCIDENT_REQUIRED`（与 SEC 侧 `DUAL_CONTROL_REQUIRED` 等同义，前缀按该文件既有 `FLT_*` 约定）。
```

### P-S-15 PD 页面（P05/P11，Owner：SEC PD）

- **P05 审批中心**：增加"资源吊销"视图（只读列表 + 决策入口）；`REQUESTED` 状态必须可见；break-glass 行标"事后复核待办（24h）"。
- **P11 安全审计关联**：`link_type` 增加 `SECURITY_INCIDENT`；缺环显示"证据缺失"（沿用现有规则，不推断）。
- **R-05 按钮**：文案从"吊销"改为"发起吊销（需二次确认）"；提交后展示 `202 REQUESTED` 而非"已吊销"。

---

## 5. 一致性与影响

| 文档 | 现状 | 本文件后 |
|---|---|---|
| `b4-b7-b8/README.md` §4.2 S-A～S-F | "均为未决" | **已决**（Human 2026-11-12 修正）；仍待 SEC 实现 |
| `b4-b7-b8/README.md` §5 第 6 点（双人是否新增第 5 类 kind） | 待第二轮 | **已答：不新增**（方案 1） |
| `design-review-decision-table.md` §S | 推荐列已含修正版 | 与本文件一致；H-A～H-F 不受影响（H-E=允许 break-glass 已定） |
| `p7-trust-root-sec.md` | purpose/归属 | 一致；本文件补 `TRUST_SNAPSHOT` 的**待定**（S-B-1） |
| `p3-attestation-and-state.md` | 安全/时效分类 | 一致（`UNKNOWN` fail-closed = 时效性） |
| `resource-manifest-contract.md` §2.2 | purpose 枚举 | P7 已含 `node-identity`/`enrollment-ca`；**若采纳 `trust-snapshot` 需一并追加** |

---

## 6. 验收（E2 级；测试 CA/测试节点必须标明，全部 NOT RUN）

1. **平台 CA 签发**：`source=PLATFORM_CA`；证书可验到平台锚；90d/60d/7d 生效（策略值，改值需审计）。
2. **企业 CA import（二期）**：`source=ENTERPRISE_CA_IMPORT` 时 SEC 不签发；只导链/CRL；证书指纹可登记。
3. **单一 source + 7d 窗口**：同租户再激活第二个 source → `409 CA_SOURCE_CONFLICT`；机读校验检出 `SEC_CA_DUAL_SOURCE_ACTIVE`；切换后旧锚 `ROTATING` 且 `rotating_ends_at ≤ switchedAt+7d`；窗口内旧证书可验签、窗口后 → `UNKNOWN`（不终止运行中）；`CA_ROTATING_WINDOW_EXCEEDED` 生效。
4. **M1 + 快照**：SEC 可达 → 判定 PASS/FAIL/UNKNOWN；SEC 不可达 + 快照 PASS 且在 TTL 内 → 放行；快照过期 → `UNKNOWN` fail-closed（不终止运行中）。
5. **吊销广播**：吊销后 ≤5s 门禁拒绝；快照 TTL 未过也必须拒绝。
6. **R-05 202**：`revoke` 返回 202 `REQUESTED`，资源状态不变；审批后 202 + `REVOKED`；单人不重复级联。
7. **事件号**：`(tenantId,id)` 唯一；跨租户同日可重复；break-glass 可快速建号；单日溢出报错。
8. **SoD**：同人 request+approve → `SOD_VIOLATION`；缺事件号 → `SECURITY_INCIDENT_REQUIRED`；两人 + 事件号 → 202 → approve → REVOKED + 级联。
9. **break-glass**：单人 + 事件号 → 立即执行 + `BREAK_GLASS` 审计；24h 未补复核 → `BREAK_GLASS_REVIEW_PENDING`。
10. **策略值不可压测改**：修改 `policy.*` 与 `runtime.*` 的审计类型不同；压测只改后者。

---

## 7. 需 SEC / Human 确认（实现前）

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| S-1 | `TRUST_SNAPSHOT` purpose 是否新增 | 新增（签名快照）；否则退化为 HTTPS + TTL ≤300s | **SEC** |
| S-2 | `dsh-auth:verify` 是否 Action 化 | 一期服务间 mTLS，不新增第 8 个 Action | SEC |
| S-3 | `sec_security_incident_seq` 的存储/并发实现 | 原子序列；避免 count | SEC |
| S-4 | 平台 CA 的 `key_usage=CERT_ISSUE` 密钥托管（HSM/软件） | HSM 优先；一期软件 + 加密存储须 Human 接受 | SEC + Human |
| S-5 | P05/P11 页面改动排期 | 与 T4-SEC 同步 | SEC PD + Manager |
| S-6 | OQ-FLT-14（合规硬门禁） | **保持 informational / OPEN**，本文件不改 | Human |
| R-1（残余风险，不重新拍板） | 旧锚窗口 7d 要求所有受影响节点在 7d 内完成换发/复证；未完成 → 该节点新任务 `UNKNOWN` 阻断（不终止运行中）。需 SEC 给出批量换发运营方案与监控 | 接受（H-8① 已定 7d，不重开） | SEC + 平台运维 |

---

## 8. NOT RUN / 未执行

- `trust-root-contract.md` §0/§2/§3.1/§3.2/§3.3/§4.1/§4.3/§6.2～§6.5/§11/§12 已按本文件 §2 替换文本应用（2026-11-13，文本级，见 `../patch-application-2-report.md`）；`flt-read-apis` §15.2 已按 P-S-14 同步。未修改 `sec-read-models.md`、`execution-pool`、PD、ADR、SEC 注册表/代码/Migration。
- 未创建 CA/证书/密钥/信任锚/`sec_ca_binding`/`sec_resource_revocation`/`sec_security_incident_seq`；未实现签发/轮换/吊销/M1/快照/双人/break-glass/事件号。
- 未跑 E1/E2/E3；未压测；未做安全测试。
- 未 commit/push；未伪造 SEC 实现确认（S-1～S-4 未决）；契约决策依据为 `adopted-decisions.md` §6（Human 2026-11-12 修正）。
