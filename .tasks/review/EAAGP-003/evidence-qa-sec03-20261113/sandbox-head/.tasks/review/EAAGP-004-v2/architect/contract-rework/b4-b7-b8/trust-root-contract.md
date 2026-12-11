# 资源身份信任根契约（B8：SEC CA/节点身份 purpose、mTLS 信任锚、PR-28 合规解释、吊销双人复核）

- 文档状态：`proposed`（EAAGP-004-v2 B8 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（B4/B7/B8 契约轮）
- 主责：**SEC**（CA/密钥 purpose/信任锚/吊销裁决）+ **Architect**（契约与边界）+ **Human**（强度/双人范围/是否硬门禁）
- 返工来源：`pd-flt/flt-rework-task.md` **B8**（真阻塞）、P0-5/P0-10；`joint-check-rework-task.md` P0-10；`pd-flt/FLT-D1-D5-decision.md` §4
- 上游事实：`docs/adr/0008`（ADR-10，accepted，方案 A）、`docs/adr/0010`（ADR-12，ToolGrant）、`open-questions.md` §5.4（OQ-29 Human 已批准 A）、`sec-read-models.md` §8（Key/TrustAnchor 现状）、`pd-sec/06` P07/P08
- 效力：只定义契约与补丁；**不改** `sec-read-models.md`、`execution-pool-and-dsh-registration.md`、SEC 注册表/代码/Migration/PD/ADR；**不代替 SEC 实现**。
- 补丁应用：2026-11-13 已应用 `final-round/s-sec-decisions.md` §2 的 S 修正版文本（S-A～S-F + R-05 202；文本级替换本文件对应块；仍为 `proposed`，见 `final-round/patch-application-2-report.md`）。

---

## 0. 一句话结论

资源身份信任根 = **SEC 签发的 mTLS 客户端证书（`ENROLLMENT_CA`）** + **SEC 登记的节点 Ed25519 公钥（`NODE_IDENTITY`）** + **tenant 绑定**；**私钥只在节点侧**，管理面（含浏览器）**不接触私钥/不代签**，FLT **只消费并展示指纹**。

- **CA 模式（S-A）**：一期 **平台 CA**（`source=PLATFORM_CA`）；企业 CA 走 **import 模式**（`source=ENTERPRISE_CA_IMPORT`，二期），SEC 不代签、只导锚。**每租户同一时间只能有一个生效 `ENROLLMENT_CA.source`**；旧锚仅以 `ROTATING` 验签 **≤7d**（H-8①），到期 `RETIRED`。
- **验签模式（S-B）**：**M1 集中判定 + 本地快照兜底**；快照**只判 PASS**、带 TTL；吊销靠**广播推送**；SEC 不可用时 **`UNKNOWN` 按 fail-closed**（拒绝新任务，不终止运行中）。
- **吊销（S-C）**：**专用 `sec_resource_revocation` 双人复核**（理由：一期改动小；二期并入 `approvals`），补 P05 资源吊销视图、P11 `SECURITY_INCIDENT` 关联链；**R-05 吊销请求 202 REQUESTED**。
- **事件号（S-D）**：`sec-inc-YYYYMMDD-NNNN`，唯一键 `(tenantId, id)`；保留 `externalIncidentRef`；break-glass 可快速建号（仍必须带事件号）。
- **PR-28 的"合规"**在一期 = **已注册 + 证明有效 + tenant 绑定 + 证书未吊销**，设备合规声明 **informational**。

---

## 1. B8 的四个子问题与本文落点

| # | 子问题（flt-rework-task B8） | 本文落点 | 门禁/冻结相关性 |
|---|---|---|---|
| 1 | SEC 无 mTLS CA / 节点身份密钥 purpose | §3（新增 `NODE_IDENTITY`/`ENROLLMENT_CA` purpose + 信任锚模型） | **冻结前必须**（契约级） |
| 2 | PR-28「合规」与 informational 张力 | §5（一期解释 + 精确插入文本 + 追溯） | 冻结前必须（书面解释） |
| 3 | OQ-29 已关闭但 FLT 仍写 OPEN | §7（逐文件回写清单） | 冻结前必须（一致性） |
| 4 | 吊销无双人复核 | §6（双人复核 + 安全事件编号 + SoD + break-glass） | 冻结前必须（契约级） |

---

## 2. 信任根对象模型（先分清 4 个东西）

| 对象 | 谁生成/持有私钥 | 谁登记/签发 | 生命周期（策略值） | 用途 |
|---|---|---|---|---|
| **mTLS 客户端证书** | 节点（CSR 在节点生成私钥） | 一期：SEC 平台 CA（`PLATFORM_CA`）；二期：企业 CA（`ENTERPRISE_CA_IMPORT`，SEC 只登记） | 90d / 60d 轮换 / 7d overlap | 传输层双向认证；绑定 node/tenant |
| **节点身份密钥**（Ed25519） | 节点（私钥不出节点） | 节点自生成；公钥经 R-20 注册；SEC 登记 `nodeKeyId` | 长期，`rotate-key`（R-12）轮换 | 挑战响应签名（注册/复证/轮换） |
| **信任锚**（CA/公钥） | —（公钥材料） | **SEC 维护** `sec_trust_anchor` + `sec_ca_binding` | 与 CA/密钥同步；`TRUSTED/ROTATING/RETIRED/REVOKED/UNKNOWN` | 验签方（FLT/GW/DELIV）只读消费 |
| **DSHResource 记录** | — | FLT 登记（`flt_dsh_resource`） | 注册→吊销 | 门禁/候选/审计的事实来源 |

**边界（硬）**

1. 私钥**永不**进入治理面 DB、日志、审计、浏览器、Manifest（沿用 EP-INV-07）。
2. 管理面只做四件事：**签发一次性 enrollment token、展示指纹/状态、发起请求（暂停/吊销/轮换）、看回执**。
3. 浏览器**不执行**任何节点密码学动作（贴公钥、签名、challenge 提交都是节点侧；B2 的根因在此被消除）。
4. FLT **不验签私钥**、**不代签**、**不持有 CA 私钥**；FLT 只调用 SEC 的验签/吊销判定结果（M1 集中判定 + 本地快照兜底，见 §4.3）。

---

## 3. SEC 侧契约增补（P07/P08）

### 3.1 Purpose 注册（新增 2 个）

| purpose | 含义 | 私钥持有者 | 一期实现状态 | 允许操作 |
|---|---|---|---|---|
| `NODE_IDENTITY` | 节点 Ed25519 身份密钥的公钥指纹登记与验签用途隔离 | 节点 | **PLANNED**（未实现前显示"目标能力，尚未开放"） | 验签（挑战响应）；登记/退役；**不**签发 |
| `ENROLLMENT_CA` | mTLS 客户端证书的签发 CA（平台 CA）或信任锚（企业 CA import） | 平台 CA = SEC；企业 CA = 客户 PKI | **PLANNED** | 签发/更新信任锚/吊销；**不**用于业务签名 |

- `ENROLLMENT_CA.source` 取值：`PLATFORM_CA`（一期）| `ENTERPRISE_CA_IMPORT`（二期）。**同一租户只能有一个生效 source**（见 §3.2 规则 9）。
- import 模式下 SEC **不签发**、不托管企业 CA 私钥；只导入信任链、CRL/OCSP 端点与证书指纹，并做判定。

> 一期"仅 Release `impl_status=IMPLEMENTED`"的事实不变；新增 purpose 一律 `impl_status=PLANNED`，**未实现时禁用轮换/验签并返回 `409 KEY_PURPOSE_NOT_IMPLEMENTED`**（沿用 `sec-read-models.md` §8.2 规则 1 的诚实约定）。**不得**用 Release 密钥代替节点身份/CA。

### 3.2 精确补丁：`sec-read-models.md` §8

#### P-B8-01 §8.1 `sec_key` 的 purpose 枚举

**原文（锚点）**：

```text
  purpose             TEXT NOT NULL            -- RELEASE|MANIFEST|LEASE|TOOL_GRANT|READY|ACTIVATION_RECEIPT
```

**替换为**：

```text
  purpose             TEXT NOT NULL            -- RELEASE|MANIFEST|LEASE|TOOL_GRANT|READY|ACTIVATION_RECEIPT|NODE_IDENTITY|ENROLLMENT_CA
  key_usage           TEXT NOT NULL            -- SIGN|VERIFY|CERT_ISSUE（NODE_IDENTITY=VERIFY；ENROLLMENT_CA=CERT_ISSUE；其余=SIGN）
  subject_ref          TEXT                    -- NODE_IDENTITY: nodeId/resourceId；ENROLLMENT_CA: caId；其余 NULL
```

#### P-B8-02 §8.1 `sec_trust_anchor` 扩字段（支持 CA 与节点公钥）

**原文（整块）**：

```text
sec_trust_anchor
  anchor_id           TEXT PK
  key_id              TEXT NOT NULL REFERENCES sec_key(key_id)
  source              TEXT NOT NULL
  fingerprint         TEXT NOT NULL
  status              TEXT NOT NULL            -- TRUSTED|RETIRED|REVOKED|UNKNOWN
  valid_from/to
  overlap_window_seconds INT
```

**替换为**：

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

#### P-B8-03 §8.2 规则：追加 purpose/CA/吊销规则

**原文（锚点，规则 4）**：

```text
4. 回执签名 purpose 新增 `ACTIVATION_RECEIPT`（见 `activation-receipt-contract.md` §4.3），与 Release/Manifest 密钥分离。
```

**替换为**：

```text
4. 回执签名 purpose 新增 `ACTIVATION_RECEIPT`（见 `activation-receipt-contract.md` §4.3），与 Release/Manifest 密钥分离。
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

#### P-B8-04 §8.2 API 追加

**原文（锚点，API 块最后一行）**：

```text
POST /api/v1/sec/keys/{keyId}/revoke      （紧急吊销；NOT RUN，返回 409）
```

**替换为**：

```text
POST /api/v1/sec/keys/{keyId}/revoke      （紧急吊销；NOT RUN，返回 409）
GET  /api/v1/sec/trust-anchors/{anchorId}                 （详情：指纹/链/CRL 新鲜度；提案）
GET  /api/v1/sec/trust-anchors?type=MTLS_CA|NODE_IDENTITY （按类型筛选；提案）
POST /api/v1/sec/trust-anchors/{anchorId}/sync            （触发同步；提案，NOT RUN）
GET  /api/v1/sec/ca-bindings/{scopeKey}                   （当前生效 CA source/chain；提案）
POST /api/v1/sec/ca-bindings/{scopeKey}:switch            （切换 source；双人复核，提案，NOT RUN）
POST /api/v1/sec/security-incidents                       （建号；mode=NORMAL|BREAK_GLASS；提案）
POST /api/v1/sec/dsh-auth:verify                           （M1 判定：PASS/FAIL/UNKNOWN；服务间 mTLS；提案）
```

> `POST /api/v1/sec/dsh-auth:verify` 为**服务间内部接口**（mTLS + 服务 principal），一期**不新增第 8 个业务 Action**；若 SEC 要求 Action 化，另议 `sec.trust.verify`（不在 S-E 的 7 个内）。

> 权限：读 `sec.key.read`；`sync`/CA 轮换 `sec.key.manage`（建议再细分为 `sec.ca.manage`，见 §6.4）。

#### P-B8-05 §8.3 错误码追加

**原文（锚点，最后一行）**：

```text
| `KEY_REVISION_CONFLICT` | 409 | `expectedRevision` 不符 |
```

**替换为**：

```text
| `KEY_REVISION_CONFLICT` | 409 | `expectedRevision` 不符 |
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

---

## 4. mTLS 客户端信任锚：签发 / 轮换 / 吊销 / 分发

### 4.1 签发（enrollment）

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

### 4.2 轮换

- 提前 **60d** 自动/手动轮换（策略值，S-F）：新证书先 `ACTIVE`，旧证书 `overlap`（**7d**）后 `RETIRED`；
- 轮换**不**改变 `resourceId`/`nodeKeyId`（证书轮换 ≠ 节点身份轮换；后者走 R-12）；
- 证书轮换失败不影响节点身份密钥；但 `cert expired` 会阻断 mTLS → 属时效性过期（B7 §2.2）。

### 4.3 验签方如何用信任锚（S-B 定稿：M1 集中判定 + 本地快照兜底）

| 步骤 | 行为 |
|---|---|
| 1 | 验签方调用 SEC `dsh-auth:verify`（mTLS，服务 principal），提交 `{certChain, nodeKeyId, tenantId, resourceId, challenge?}` |
| 2 | SEC 返回 `PASS/FAIL/UNKNOWN` + `reasonCode` + `checkedAt` + `snapshotVersion`（一次性判定，不缓存授权结论） |
| 3 | SEC 不可达/超时 → 查本地快照：仅当 ① `issuedAt/expiresAt` 有效、②判定结果为 `PASS`、③ `snapshot.trustEpoch == 本地已见最高 trustEpoch`、④ `snapshot.revocationWatermark ≥ 本地已见最高吊销水位` 时放行；`FAIL` 一律拒绝；快照不含的吊销对象/旧锚证书按 `UNKNOWN` 处理 |
| 4 | 已吊销对象（广播已收到）→ **立即拒绝**，即使快照 TTL 未过 |
| 5 | 无快照/快照过期/SEC 返回 `UNKNOWN` → `UNKNOWN` → **fail-closed**：拒绝新任务，**不终止运行中**（P3） |
| 6 | 判定结果写入门禁证据（`gateDecision.checks[]` 只含 `ok/reasonCode/asOf`，不暴露证书原文） |
| 7 | 旧锚 `RETIRED` 后仍链到旧锚的证书 → `UNKNOWN`（时效性，不终止运行中）；若同时 CRL 命中 → `FAIL`（安全失败，M-07） |

- 快照必须带 `trustEpoch` 与 `revocationWatermark`（C-4）；低 epoch/低水位的快照不得放行。
- `revocationWatermark` = SEC 吊销广播的**单调吊销序号**（`revocationSeq`，按租户）在快照生成时的最高值；与 P4 的 `revocationEpoch`（授权撤销，DELIV 维护）**不同**。`revocationSeq` 的实现（存储/并发/断线补推）属 SEC-3 范围，本文只要求快照携带水位；在 SEC 确认前该字段为**提案**。
- **不采用**纯 M2（本地验签为主）：吊销传播窗口不可控。
- 快照分发：SEC 发布签名快照（`purpose=trust-snapshot`；若 SEC 拒绝新增 purpose，则退化为 HTTPS + 短期 TTL，TTL ≤300s）。**该 purpose 是否新增由 SEC 决定（S-B-1）**。
- **SEC 高可用是前提**：M1 必须多副本；判定接口降级（只读副本/快照）不得改变 `UNKNOWN` fail-closed 语义。
- FLT 的 `gateDecision.checks[]` 中 `mTLS`/`ATTESTATION`/`RESOURCE_REGISTERED`/`TENANT_MATCH` 四项的 `ok` 只反映**判定结果**，不暴露证书原文（R-10）。

### 4.4 吊销（证书/节点密钥/CA）

1. **证书吊销**：CRL/OCSP + SEC 吊销表双写；验签方按 §4.3 读取；吊销后 `SHR_CERT_REVOKED`，运行中按**安全失败**处理（B7 §2.1）。
2. **节点密钥吊销/退役**：`sec_key.status=REVOKED|RETIRED`；`keyId` 立即不可验签；已签发的 Lease/ToolGrant 级联失效（`revocationEpoch+1`）。
3. **CA 吊销**（根/中间）：`sec_trust_anchor.status=REVOKED`；**所有**依赖该锚的证书立即不可验 → 批量安全失败 → **必须**触发 B7 §5 熔断 + SEC P0 事件；恢复需新锚 + 重新签发（runbook，本轮不写操作步骤）。
4. **级联顺序**：`SEC 吊销记录 → 吊销广播（锚/keyId） → FLT 门禁拒绝 → Lease/ToolGrant 失效 → 运行中终止`（与 `immediate-termination.md` §8 一致）。
5. **不可逆**：`REVOKED` 不可恢复；恢复 = 重新注册（新证书 + 新密钥）。

---

## 5. PR-28「合规」一期解释（书面）

### 5.1 张力

- PR-28 原文要求"只有已注册 DSH 资源可见市场"，`execution-pool-and-dsh-registration.md` §4.2 又写设备合规声明"默认 informational"。
- PD（`pd-flt/design-handoff.md` L74、`functional-points.md` FP-ATT-03）据此画了"合规声明（informational，非硬门禁）"。
- 读完容易误解为"PR-28 不要求合规"或"合规做了也不算门禁"。

### 5.2 一期解释（结论）

> **PR-28 的"合规"在一期指：`REGISTERED` + `attestation` 有效 + `tenant` 绑定正确 + 客户端证书未吊销。** 设备/OS 合规声明（`complianceClaims`）是**附加证据**，`informational`，**不构成门禁条件**、不影响目录可见性与池候选。若 Human 决定升级为硬门禁（OQ-FLT-14），需启用 `C9 COMPLIANCE_SCOPE` 与 `CAND_COMPLIANCE_DENIED`、同步 PD 页面与 AC。

### 5.3 精确插入文本（`execution-pool-and-dsh-registration.md`）

#### P-B8-06 §4.4 之后新增 §4.5

**位置**：§4.4 最后一个 bullet 之后、`## 5. 资源健康、容量与调度输入` 之前。

**原文（锚点）**：

```text
- 资源状态与市场可见性：只有 REGISTERED 资源能看到企业 Agent 市场清单；`SUSPENDED` 立即不可见且不可启动新会话；运行中按终止策略处理。
```

**替换为（原文 + 新小节）**：

```text
- 资源状态与市场可见性：只有 REGISTERED 资源能看到企业 Agent 市场清单；`SUSPENDED` 立即不可见且不可启动新会话；运行中按终止策略处理（安全失败=立即终止；时效性过期=只阻断新任务，见 `b4-b7-b8/attestation-expiry-semantics.md`）。

### 4.5 PR-28「合规」一期解释

- **PR-28 的"合规"在一期 = `REGISTERED` + attestation 有效 + tenant 绑定正确 + 客户端证书未吊销**（即 §4.4 的门禁四项）。满足即"合规资源"，可见市场、可入候选。
- **设备/OS 合规声明（`complianceClaims`）为 informational 附加证据**：只读展示（P06 合规卡）、可审计、可用于事后取证；**不作为**门禁、目录可见性、池候选或调度评分条件。
- **不得**把 `complianceClaims` 缺失/为 `false` 渲染成"未注册/不可用"；也不得把 informational 解释为"无需合规"——合规由"注册+证明+tenant+证书"承载。
- 若 SEC/Human 决定升级为硬门禁（OQ-FLT-14 仍 OPEN）：启用 C9 `COMPLIANCE_SCOPE` 与 `CAND_COMPLIANCE_DENIED`，新增硬门禁标记/阻断文案，同步 PD 与 AC；**在此之前不得实现硬门禁**。
- 追溯：PR-28 → EP-INV-02/04/06、§4.4 四项门禁；AC-1（不泄露目录）、AC-2（证明 fail-closed）；ADR-10 决策 2/4。
```

### 5.4 追溯与不再冲突说明

| 引用 | 落点 |
|---|---|
| PR-28（未注册不泄露目录） | §4.4 列表 200 空 / 动作 403；EP-INV-02 |
| ADR-10 决策 2（合规声明附加证据） | §4.5 第 2 条 |
| ADR-10 决策 4（门禁四项） | §4.5 第 1 条 |
| OQ-29（已决 A） | §4.5 + §7 回写清单 |
| OQ-FLT-14（合规是否硬门禁） | **保持 OPEN**；§4.5 第 4 条给升级路径 |

> 结论：**informational 与 PR-28 不冲突**——PR-28 的合规由"注册+证明+tenant+证书"承载，`complianceClaims` 只是附加证据。该解释写入契约后即消除张力；**不需要**改 ADR-10 正文。

---

## 6. 吊销双人复核 + 安全事件编号 + 职责分离

### 6.1 为什么必须（威胁）

单人可以吊销任意资源 → 内部人可制造生产停摆（一次 revoke 会终止运行中任务、清空池候选、触发市场不可见）。因此 revoke 是**高风险不可逆动作**，必须双人 + 事件编号 + 职责分离；`suspend`（可恢复）与 `rotate`（不中断）可单人 + 审计。

### 6.2 双人复核流程（二期可并入审批中心）

```text
[申请人] POST /api/v1/market/dsh/resources/{resourceId}/revoke
  { reason, reasonClass: SECURITY|COMPROMISE|DECOMMISSION, securityIncidentId,
    confirmResourceId, expectedRevision, Idempotency-Key }
  → 202 { revocationRequestId: "rvk.…", payloadHash, expiresAt, status: "REQUESTED" }
     （**不立即改状态**；资源保持原状态，直到审批通过）

[审批人 A≠申请人] POST /api/v1/sec/resource-revocations/{revocationRequestId}/decide
  { decision: "APPROVE"|"REJECT", nonce, expectedRevision }
  → APPROVE: 202 { resourceId, registrationStatus: "REVOKED", revision, cascade: {…} }
  → REJECT:  200 { status: "REJECTED" }

[任一] POST /api/v1/sec/resource-revocations/{revocationRequestId}/cancel → CANCELLED
```

**规则**

1. **SoD**：`requesterId ≠ approverId`（**同一自然人**，不是"两个角色"）；同租户；任一为 SEC 审批人角色。
2. **绑定**：审批绑定 `payloadHash`（`resourceId+expectedRevision+reason+securityIncidentId`）；载荷变化 → 旧请求 `INVALIDATED`，重新申请。
3. **过期**：请求 TTL 默认 15min；过期 `EXPIRED`，需重新申请。
4. **幂等**：同一 `Idempotency-Key` 返回同一请求；重复 approve → `200` 当前状态（不重复级联）。
5. **不可逆**：`REVOKED` 后不可恢复；`REJECTED/EXPIRED/CANCELLED` 不改变资源状态。
6. **审计**：`RESOURCE_REVOKE_REQUESTED/APPROVED/REJECTED/EXECUTED/FAILED` + `sec_audit_link(SECURITY_INCIDENT)`。
7. **break-glass**：紧急场景允许**单人**执行，但必须 `breakGlass:true` + `securityIncidentId` + 理由；审计标 `BREAK_GLASS`；**24h 内**补第二人复核，未补 → `BREAK_GLASS_REVIEW_PENDING` 告警并上报 SEC；权限 `sec.resource.revoke.breakglass`（比常规更高风险）。
8. **实现方式已定（S-C）：方案 1 —— 专用 `sec_resource_revocation`**
   - **理由**：**一期改动小**（不新增审批 kind、不动审批中心四类队列、迁移面小），与 ADR-15 是否批准无关；ADR-15 仍 `proposed`，不构成硬理由。
   - **二期**：并入 `approvals`（统一审批中心），保留 `revocationRequestId` 映射与历史只读。
   - **P05**：审批中心增加"资源吊销"视图（请求/审批/break-glass/TTL/事件号/影响摘要）。
   - **P11**：安全审计关联增加 `SECURITY_INCIDENT` 链（`link_type=SECURITY_INCIDENT`，`link_id=securityIncidentId`）。
   - **不做**：不新增第 5 类审批 kind（`market-resource-revoke`）作为一期方案。

```text
sec_resource_revocation（提案，未建）
  revocation_request_id TEXT PK          -- rvk.
  tenant_id             TEXT NOT NULL
  resource_id           TEXT NOT NULL
  requested_by          TEXT NOT NULL
  requested_at          TIMESTAMPTZ
  reason                TEXT NOT NULL
  reason_class          TEXT NOT NULL    -- SECURITY|COMPROMISE|DECOMMISSION
  security_incident_id  TEXT NOT NULL
  expected_revision     INT NOT NULL
  payload_hash          TEXT NOT NULL
  status                TEXT NOT NULL    -- REQUESTED|APPROVED|REJECTED|EXPIRED|CANCELLED|EXECUTING|DONE|FAILED
  approved_by / approved_at
  break_glass           BOOLEAN DEFAULT false
  review_due_at         TIMESTAMPTZ
  external_incident_ref TEXT
  second_approver_id    TEXT
  source_of_request     TEXT NOT NULL    -- API|BREAK_GLASS
  executed_at / result_digest
```

### 6.3 安全事件编号（必填）

- 格式：**`sec-inc-YYYYMMDD-NNNN`**（`NNNN` 4 位；按 **UTC 日期**；租户内按日递增）。
- **唯一键：`(tenantId, id)`**（跨租户可重复；不做全局唯一）。
- 分配：`sec_security_incident_seq(tenant_id, day)` 原子自增（`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`）；禁止 `count(*)+1`。
- **保留 `externalIncidentRef`**（可空；存在时 `(tenantId, externalIncidentRef)` 唯一），用于对接 SOC/JIRA；SEC 不解析其格式。
- **break-glass 快速建号**：`POST /api/v1/sec/security-incidents`（`mode=BREAK_GLASS`）→ 立即返回事件号；随后吊销必须引用该号（**紧急也必须带事件号**）。
- 溢出：单租户单日 > 9999 → `409 SECURITY_INCIDENT_SEQ_EXHAUSTED`。
- 必填范围：`revoke`（含 break-glass）、`reasonClass=SECURITY` 的 `suspend`、CA/密钥吊销；`rotate`/池动作不需要。
- 缺失 → `400 SECURITY_INCIDENT_REQUIRED`（不得绕过）。
- 审计：`sec_audit_link.link_type=SECURITY_INCIDENT`，`link_id=securityIncidentId`，可反查全部关联动作（P11）。

### 6.4 职责分离矩阵（D3 + B8）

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

**硬约束**

1. `mkt.resource.revoke.request` 与 `sec.resource.revoke.approve` **不得由同一 Principal 同时持有**（同租户）；由 PDP 校验，作为配置项 `sec.resource.revoke.sod` 登记（S-E）。
2. `sec.resource.revoke.breakglass` 与 `sec.resource.revoke.approve` 建议分离（同人不得既 break-glass 又事后复核）。
3. 审批人看不到申请人的会话/私钥等敏感信息（只看 `payloadHash` + 影响摘要）。
4. 所有动作写 `sec_audit_event`；`revoke`/CA 操作必须带 `securityIncidentId`。

### 6.5 R-05 请求字段增补（已由 `flt-read-apis` §15.2 的 P-S-14 同步）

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
→ 202 { "revocationRequestId": "rvk.…", "payloadHash": "sha256:…", "expiresAt": "…", "status": "REQUESTED" }
```

- `suspend` 增 `reasonClass`（`MAINTENANCE|SECURITY`）+ 安全类必填 `securityIncidentId`；**`suspend` 保持 200**（可恢复）。
- `revoke` **不再直接 `200 REVOKED`**，改为 **202 REQUESTED**（R-05 变更点）；审批通过才改资源状态。
- 同步：`flt-read-apis-r09-r21.md` §15.2 已按 P-S-14 修改；新错误码 `DUAL_CONTROL_REQUIRED`/`SOD_VIOLATION`/`SECURITY_INCIDENT_REQUIRED` 与 P37-04b 的 `FLT_*` 前缀映射（见 §5）。

---

## 7. OQ-29 状态一致性回写清单（不改文件，只给补丁）

> 事实：`open-questions.md` §5.4 与 `OQ-closure-and-parallel-plan.md` §2 记录 **OQ-29 = RESOLVED（Human 2026-11-11，方案 A：mTLS + 节点身份 + tenant；设备合规 informational）**；但 Architect/FLT 文档仍写"待决/BLOCKER"。以下按**内容匹配**替换（行号为 grep 定位参考）。
> **应用状态（2026-11-13）**：OQ29-1～4 已应用到 `architect/execution-pool-and-dsh-registration.md`；OQ29-5～11（模块影响计划/架构包/adr 草案/PD）**仍待 Manager/PD 执行**。

| # | 文件 | 原文（锚点） | 替换 | Owner |
|---|---|---|---|---|
| OQ29-1 | `architect/execution-pool-and-dsh-registration.md` L6 | `OQ-29（待决）` | `OQ-29（2026-11-11 Human 已批准方案 A；实现细节待 SEC/Architect）` | Architect |
| OQ29-2 | 同上 L8 | `资源注册与门禁的最终机制由 OQ-29 决策（本文给方案比较与推荐，不代决策）` | `资源注册与门禁机制已按 OQ-29 方案 A 决策；本文给出落地契约，SEC 负责 CA/purpose/信任锚实现（见 b4-b7-b8/trust-root-contract.md）` | Architect |
| OQ29-3 | 同上 §4.2 标题 | `### 4.2 资源身份与 attestation 方案比较（OQ-29，待 SEC/Human 决策）` | `### 4.2 资源身份与 attestation 方案比较（OQ-29 已决：方案 A；保留比较供审计）` | Architect |
| OQ29-4 | 同上 §9 表 | `\| OQ-29 \| 资源注册/attestation 机制（BLOCKER） \| … \| SEC + Human \|` | `\| OQ-29 \| 资源注册/attestation 机制 \| **已决（Human 2026-11-11，方案 A）**；CA/purpose/吊销实现待 SEC \| SEC（实现）+ Architect（契约） \|` | Architect |
| OQ29-5 | `architect/module-impact-plans/flt.md` L74 | `\| OQ-29 \| 注册/attestation 机制（mTLS/节点身份/设备合规/tenant 绑定）（BLOCKER） \| SEC + Human \|` | `\| OQ-29 \| 已决 A（mTLS/节点身份/tenant；合规 informational）；实现见 trust-root-contract \| SEC（实现） \|` | Architect |
| OQ29-6 | `architect/module-impact-plans/sec.md` L80 | `\| OQ-29 \| 资源 attestation 强度；设备合规声明是否硬门禁（BLOCKER） \| SEC + Human \|` | `\| OQ-29 \| 已决 A（合规 informational）；是否升硬门禁= **OQ-FLT-14 仍 OPEN** \| SEC + Human（仅硬门禁） \|` | Architect |
| OQ29-7 | `architect/architecture-design-package.md` L562 | `\| OQ-29 \| DSH 资源注册/attestation \| mTLS+节点密钥+tenant 绑定；合规声明 informational \| SEC + Human \| BLOCKER \|` | `\| OQ-29 \| DSH 资源注册/attestation \| 已决（Human 2026-11-11）：mTLS+节点密钥+tenant 绑定；合规声明 informational \| SEC（实现） \| RESOLVED \|` | Architect |
| OQ29-8 | `architect/adr-drafts.md` L37 | `状态：\`proposed\`（OQ-29 BLOCKER，最终机制待 SEC/Human）` | `状态：\`proposed\`（OQ-29 已决 A；落地待 SEC 注册表/CA 实现）` | Architect |
| OQ29-9 | 同上 L152–153 | `需 SEC 确认合规声明强度（OQ-29 BLOCKER）` / `Open：OQ-29` | `合规声明强度=informational（OQ-29 已决）；Open：OQ-FLT-14（是否升硬门禁）` | Architect |
| OQ29-10 | `pd-flt/design-handoff.md` L74 | `默认 informational（OQ-29）` | `默认 informational（OQ-29 已决）；PR-28 合规解释见契约 §4.5` | FLT PD |
| OQ29-11 | `pd-flt/functional-points.md` FP-ATT-03 | `OQ-29 / ADR-10` | `ADR-10 / 契约 §4.5（OQ-29 已决）` | FLT PD |

> 仅 OQ-29；**OQ-FLT-14（合规硬门禁）保持 OPEN**，不得借本清单关闭。

---

## 8. 威胁与边界（高层，非操作手册）

| 威胁 | 缓解 | 残留风险 |
|---|---|---|
| 节点私钥泄露 | 私钥不出节点（keychain/TPM）；`rotate-key` 快速轮换；吊销 keyId | 轮换窗口内仍可用旧钥（grace） |
| enrollment token 泄露 | 一次性 + 短 TTL + 绑定 nodeId/tenant + 签发审计 | 交付通道（下载一次）仍是风险点，需 PD/运维流程约束 |
| 证书伪造 | mTLS + 信任锚 + 证书链校验 + CRL | CA 被攻破 → 批量（见 runbook/熔断） |
| 重放 | challenge 一次性 + TTL ≤5min + nonce + 签名域分隔 | 时钟依赖（容差 60s） |
| 内部人滥用 revoke | 双人复核 + 事件号 + SoD | break-glass 滥用（24h 复核兜底） |
| 信任锚同步失败被当"受信" | `syncStatus=STALE/UNKNOWN` → fail-closed（拒绝新任务） | 可用性下降（需告警） |
| 浏览器侧窃取 | 管理面不做密码学动作、不显示私钥/token 二次读取 | 管理员终端被控（超出本契约） |

**禁止路径**：匿名目录、token-only 回退、用 Manifest 自证身份、把 `complianceClaims` 当身份、把 `UNKNOWN` 当 `PASS`、把私钥/证书私钥写入任何存储或日志。

---

## 9. 与其它交付的边界（避免重复打补丁）

| 内容 | 本文 | 其它 |
|---|---|---|
| `execution-pool` §4.3 注册两阶段（含信任根校验） | 提供内容 | **已并入** `integration-of-f37-f38.md` **P37-03**（不另打补丁） |
| `execution-pool` §6 错误码（`SHR_CERT_REVOKED` 等） | 提供码 | **已并入** P37-04b |
| `execution-pool` §4.4 门禁清单 | **P-B8-07**（本文件） | — |
| `execution-pool` §4.5 PR-28 解释 | **P-B8-06**（本文件） | — |
| `sec-read-models.md` §8 | **P-B8-01～05**（本文件） | SEC 执行 |
| R-05 双人复核字段 | §6.5 给出请求样例 | `flt-read-apis` 下一轮并入（本文不改） |
| 证明过期语义（安全/时效） | 只引用 | `attestation-expiry-semantics.md` |
| 容量口径 | 只引用 | `capacity-metric-definition.md` |

### P-B8-07 `execution-pool-and-dsh-registration.md` §4.4 门禁清单

**位置**：§4.4 的有序列表（5 项）。

**原文（整块）**：

```text
- 所有 `/api/v1/market/dsh/*` 必须：
  1. mTLS 客户端证书有效（传输层）；
  2. 解析出 `resourceId`（证书/请求头 + 服务端绑定关系，**不以客户端自报为权威**）；
  3. 资源 `status=REGISTERED` 且 `attestationExpiresAt > now` 且 tenant 匹配；
  4. 请求 tenant == 资源 tenant（selector 只能收窄，不能越权）；
  5. 每次访问记录 `resource_access` 审计（允许/拒绝、原因码、requestId）。
```

**替换为**：

```text
- 所有 `/api/v1/market/dsh/*` 必须：
  1. mTLS 客户端证书有效（传输层）：证书链可验到 SEC `ENROLLMENT_CA` 信任锚，未过期，**未吊销**（CRL/OCSP 或 SEC 判定）；信任锚/CRL 新鲜度超阈值 → `503 SHR_TRUST_ANCHOR_STALE`（不可判定，fail-closed）；
  2. 解析出 `resourceId`（证书 SAN/绑定关系 + 请求头仅作校验，**不以客户端自报为权威**）；
  3. 资源 `status=REGISTERED`；`attestation` 有效（`attestationExpiresAt > now`，且未被判安全失败）；tenant 匹配；
     证明/证书的失败分类（安全失败 vs 时效性过期）见 `b4-b7-b8/attestation-expiry-semantics.md` §2——**门禁一律拒绝**，但只有安全失败才触发运行中立即终止；
  4. 请求 tenant == 资源 tenant（selector 只能收窄，不能越权）；
  5. 该资源的节点密钥未 `RETIRED/REVOKED`（`SHR_NODE_KEY_RETIRED`）、未登记给其他资源（`SHR_RESOURCE_CONFLICT`）；
  6. 每次访问记录 `resource_access` 审计（允许/拒绝、原因码、requestId、证书指纹前 16 位）；
  7. 列表类仍 `200 items=[]`、动作类 403（不泄露）；不得有"匿名只读"或"token-only 回退"路径。
```

---

## 10. 验收（E2 级；测试 CA/测试节点必须标明）

1. **注册**：无有效证书 → 拒绝；证书链不在信任锚 → 拒绝；证书吊销 → `SHR_CERT_REVOKED`。
2. **节点身份**：私钥错误 → `SHR_ATTESTATION_INVALID`（安全失败）；公钥未登记 → `NODE_IDENTITY_NOT_REGISTERED`；退役钥签名 → `SHR_NODE_KEY_RETIRED`。
3. **信任锚过期**：`syncStatus=STALE` → `503 SHR_TRUST_ANCHOR_STALE` + 阻断新任务 + 不终止运行中。
4. **双人复核**：同一用户 request+approve → `FLT_SOD_VIOLATION`；缺事件号 → `FLT_SECURITY_INCIDENT_REQUIRED`；两人 + 事件号 → `202` → approve → `REVOKED` + 级联。
5. **break-glass**：单人 + 事件号 → 立即执行 + `BREAK_GLASS` 审计；24h 未补复核 → `BREAK_GLASS_REVIEW_PENDING` 告警。
6. **PR-28 解释**：`complianceClaims=[]` 不影响可见性/候选；`complianceClaims={disk.encrypted:false}` 仍可见（informational），页面有"informational"标注。
7. **私钥边界**：DB/日志/事件/审计/API 响应中**无**私钥或证书私钥；管理面无法代签。
8. **CA 吊销**：根 CA 置 `REVOKED` → 依赖证书全部不可验 → 熔断触发、告警 P0、无自动批量终止。

> 全部 **NOT RUN**；需测试 CA + 测试节点；不得用生产 CA/节点充当验收。

---

## 11. 残余决策（S-A～S-F 已按 Human 2026-11-12 修正版定稿；实现待 SEC）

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

---

## 12. NOT RUN / 未执行

- 未修改 `sec-read-models.md`、`execution-pool-and-dsh-registration.md`、`flt-read-apis-r09-r21.md`、SEC 注册表/代码/Migration、PD、ADR。
- 未创建 CA/证书/密钥/信任锚/`sec_ca_binding`/双人记录表；未实现签发/轮换/吊销/验签/双人复核/break-glass/快照；未对接任何企业 CA/SOC。
- 未跑 E1/E2/E3；未做安全测试/渗透/密钥泄露演练。
- **已定（Human 2026-11-12）**：S-A 平台 CA + import 二期 + 单一 source + **旧锚 ROTATING ≤7d（H-8①）**；S-B M1+快照；S-C 方案 1 + P05/P11 + R-05 202；S-D 事件号规则；S-E 7 Action + SoD；S-F 策略值（90d/60d/7d/15min/24h）。
- **仍为建议/压测值**：信任锚/CRL 同步频率（24h）、快照 TTL（300s）、判定接口性能目标——**实现后压测调整，不得反过来改策略值**。
- 未 commit / push；未伪造 Human/SEC 确认（契约决策已定，**SEC 实现与注册表登记未发生**）。
