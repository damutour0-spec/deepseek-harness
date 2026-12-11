# ADR-15 草案：批量撤权审批 kind `market-grant-bulk-revoke`（增量 ADR + SEC 注册表提案）

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未经 Human/Manager 审批，不构成架构事实或实施授权**）
- 日期：2026-11-12（契约返工轮）
- 主责：Architect Agent；流程负责人：Manager Agent；审批：Human（涉及审批 kind、权限、跨模块命令）
- 返工来源：`.tasks/review/EAAGP-004-v2/joint-check-rework-task.md` P0-1；`.tasks/review/EAAGP-004-v2/architect/joint-check-sec-flt.md` §1、§9.2 FIX-01、§11.2 第 1 条
- 依据：ADR-0011（`docs/adr/0011-market-install-retirement.md`，`accepted`）、Decision Log H-4、`pd-sec/11-business-flows.md` §4、`pd-sec/12-data-model-and-authority-contract.md` §2.5/§4
- 效力：本文件只提出 ADR 增补草案与 SEC 注册表种子提案；**不修改** `docs/adr/`、不修改 SEC 注册表、不写 Migration、不改 PD 文件。

---

## 0. 摘要（给 Human / Manager）

| 项 | 结论 |
|---|---|
| 问题 | ADR-0011（平台 ADR-13，`accepted`）只列 3 类审批 kind；2026-11-12 H-4 已确认批量撤权需二次审批，PD 与 Lead 已把 `market-grant-bulk-revoke` 当第 4 类使用，但 **ADR / SEC 注册表没有依据**，实现时会被 `ACTION_NOT_REGISTERED` / kind 校验拒绝 |
| 建议 | 新增 **ADR-15（proposed）**，作为 ADR-0011 的**增量扩展**；不回溯修改已 `accepted` 的 ADR-0011 |
| 为什么不是改 ADR-0011 | ADR-0011 是 Human 已批准的既成决策（3 类 kind + `market-install` 退役）。改已 accepted 的 ADR 会丢失决策时点与审批链；正确做法是“新 ADR 扩展旧 ADR”，并在 ADR 索引/Decision Log 记录 `extends` 关系 |
| 需要 Human 拍板 | ① 是否接受 ADR-15；② 批量上限（建议 ≤500）；③ 租户级批量是否强制双人；④ 批量对象归 SEC（本草案建议）还是 MKT |
| 需要 SEC 落地 | 注册表新增 1 个 approval kind + 4 个 Action（见 §4）；`sec.revocation.approve` 属高风险审批权限，需 SEC 安全负责人确认授权矩阵 |
| 影响面 | 只新增对象/表/API/注册行；不修改 Grant/Subscription 现有语义；`market-install` 仍退役 |

---

## 1. 背景

### 1.1 已接受决策（不可回溯改写）

`docs/adr/0011-market-install-retirement.md` §决策：

1. 旧安装链降级为 Event/池级部署参考；`market-install` 退役。
2. **三类审批 kind**：`market-listing-review`、`market-agent-grant`、`market-automation-subscribe`。
3. 历史审批/快照保留只读并映射到对应 Grant/Subscription（OQ-31）。
4. SEC 注册表：`market-install` 标记退役，新 kind 以 `PROPOSED_NOT_REGISTERED` 提案由 SEC 登记。

### 1.2 新事实（2026-11-12）

- H-4：单条撤权可直接执行；**批量撤权必须二次审批**，且申请人 ≠ 审批人。
- `pd-sec/11-business-flows.md` §4 已画完整流程：批量申请 → 审批 → 逐 Grant 执行 → 逐项结果 → 关闭条件。
- `pd-sec/12-data-model-and-authority-contract.md` §2.5 已定义 `BulkRevocation` / `BulkRevocationItem`；§4 把 bulk-revoke 列为第 4 类 payload。
- `pd-sec/06-design-handoff.md` §1 已把 P12 页面接到 `POST /api/v1/sec/bulk-revocations` 与 `sec.revocation.approve`。

### 1.3 缺口

- ADR-0011 的“三类”是**枚举式决策**，没有“其他 kind 可扩展”的兜底条款；第 4 类不是实现细节，而是**新的审批语义**（集合目标 + 影响快照 + 跨 Grant 执行），必须有自己的 ADR。
- SEC 注册表若没有 kind/Action 行，创建审批会被拒绝（`ACTION_NOT_REGISTERED`），批量流程无法进入 E2。
- 若不补，最坏结果是实现者私自复用 `market-agent-grant` 承载批量语义 → 审计链失真、SoD/影响快照校验失效。

**判定（沿用联合校验 SEC-JC-01）：不一致，必须由 ADR + 注册表提案收口。**

---

## 2. ADR-15 草案正文（建议编号 ADR-15；状态 `proposed`）

> 以下为可直接落入 `docs/adr/0015-bulk-revocation-approval-kind.md` 的正文草案。**本轮不落盘到 `docs/adr/`**，由 Manager 组织编号与 Human 审批。

### ADR-15：批量撤权审批 kind 与执行模型

- 状态：`proposed`
- 日期：2026-11-12
- 关系：**extends** ADR-0011（平台 ADR-13）；不推翻其 3 类 kind 与 `market-install` 退役结论
- 关联契约：`contract-rework/adr-bulk-revoke-draft.md`（本文）、`sec-approval-api-contract.md`、`sec-read-models.md` §5、`contract-rework/d5-pool-candidate-contract.md`（无关但同轮）

#### 背景

批量撤权（一次影响多个 Grant、可能跨岗位/跨部门）与单条撤权风险量级不同：目标集合、影响面（会话/Lease/ToolGrant）、执行原子性、失败重试、关闭条件都需要独立记录与审批。ADR-0011 只定义 3 类 kind，未覆盖该场景。

#### 决策

1. **新增第 4 类审批 kind**：`market-grant-bulk-revoke`。
   - `subjectType = BULK_REVOCATION`；`subjectRef = bulkRevocationId`（`bkr.<ulid>`）。
   - 审批对象是**一次批量撤权申请**，不是逐 Grant 审批；逐 Grant 执行结果记录在 `BulkRevocationItem`，不回写审批 payload。
   - `market-install` 仍为 `DEPRECATED`，不得作为新 kind 创建。
2. **canonical proposal**：`eaagp.bulk-revoke-proposal/v1`（见 §3）。
   - `targetGrantIds` 是**创建时服务端展开后的最终 Grant 集合**（集语义：去重 + 字典序）；`orgPositionIds` 只作来源/解释，不参与执行展开。
   - `payloadHash` 必须覆盖 `impactSnapshot` 与 `impactSnapshotDigest`。
3. **影响快照绑定与执行前复核**：
   - 执行前重算 `impactSnapshotDigest`；不一致 → `409 BULK_IMPACT_CHANGED`，拒绝执行，旧审批置 `INVALIDATED`，需重新提交。
   - 影响**增加**（目标数 / 影响会话 / Lease / ToolGrant / 风险等级 / 租户范围）→ 必须重新审批；影响**减少** → 审批人确认 + 审计，不重新审批；目标 Grant 已非 `ACTIVE` → 移出批次 + 审计。
4. **职责分离**：
   - 申请人 ≠ 审批人（`requester.principalId != approver.principalId`），否则 `403 BULK_APPROVAL_SOD_VIOLATION`。
   - **租户级批量**（`scope=TENANT`）要求两名不同审批人；`scope=GRANTS` 默认 1 名，可由 SEC 策略调高。
   - 审批权限：`sec.revocation.approve`（高风险管理权限，不得授予普通租户管理员）。
5. **归属与执行模型**：
   - 批量撤权申请对象归 **SEC**（`sec_bulk_revocation` / `sec_bulk_revocation_item`）：它同时是审批主体与跨 Grant 执行编排者。
   - 逐 Grant 撤权命令仍由 **MKT** 执行（内部调用既有 `POST /api/v1/market/agent-grants/{grantId}/revoke` 语义，Action `mkt.grant.revoke`），SEC 只记录 MKT 回执；不跨域直写 Grant 表。
   - 凭证失效与终止仍按既有三层权威：SEC 命令/审批 → MKT Grant/回执 → RUN/GW/DSH Lease/ToolGrant/终止；**先失效、后终止**。
   - 备选（未采用）：批量对象归 MKT。否决理由：批量是治理命令，跨多个 Grant 与租户，放 MKT 会让 MKT 承担审批编排与 SoD，越权且与 SEC 页面归属冲突。
6. **执行语义**：
   - 逐 Grant 幂等命令，**不回滚已成功项**；失败项保留 `failureCode/retryable/attempts`，可重试。
   - 不复用 M01 单条撤权的单个 wave；每个成功项各自产生/关联 `waveId`。
   - 关闭条件：全部 item 终态 + 受影响会话 `TERMINATED/PARTIAL/UNCERTAIN` 有证据 + 补偿责任明确。
7. **上限与分片**：单批 `targetGrantIds` 建议 ≤500（可配置）；超限返回 `BULK_TARGET_LIMIT_EXCEEDED`，要求拆分。租户级可分片异步执行，但**一个审批对应一个 `bulkRevocationId`**，不得拆成多个审批规避 SoD。
8. **审计**：申请、审批、逐项执行、失败重试、关闭、影响快照变化全部留证；`sec_audit_event` 关联 `link_type=BULK`。

#### 备选方案

| 方案 | 说明 | 结论 |
|---|---|---|
| A. 复用 `market-agent-grant` 承载批量 | 少一个 kind，但 payload/SoD/影响快照语义完全不同 | **否决**：审计与审批语义失真 |
| B. 逐 Grant 各建一个审批 | 无需新 kind | **否决**：无法表达“一次批量”的影响面与关闭条件；审批爆炸 |
| C. 新 ADR-15 + 第 4 类 kind（本方案） | 语义独立、可审计 | **采用** |
| D. 修改 ADR-0011 的“三类”表述 | 表面简单 | **否决**：改写已 accepted 决策，丢失审批时点 |

#### 后果

- 正面：批量撤权有合法 kind / 注册表依据；影响快照与 SoD 可校验；逐项结果可审计。
- 负面：新增 2 张 SEC 表、1 个 kind、4 个 Action、1 组 API；SEC 需扩展执行编排与 MKT 回执对账。
- 关系：ADR-0011 的“三类 kind”由本 ADR **扩展为四类**；ADR-0011 正文不改，索引/Decision Log 记录 `ADR-0015 extends ADR-0011`。

---

## 3. `eaagp.bulk-revoke-proposal/v1`（canonical schema）

```json
{
  "schemaVersion": "eaagp.bulk-revoke-proposal/v1",
  "tenantId": "tenant-a",
  "bulkRevocationId": "bkr.01J...",
  "scope": "GRANTS | TENANT",
  "targetGrantIds": ["agr_001", "agr_002"],
  "orgPositionIds": ["pos.quality.analyst"],
  "reasonCode": "SECURITY_INCIDENT | POSITION_DISABLED | TENANT_DISABLED | POLICY_CHANGE | OTHER",
  "reasonText": "……",
  "impactSnapshot": {
    "capturedAt": "2026-11-12T08:00:00Z",
    "resolvedGrantCount": 2,
    "affectedSessionCount": 3,
    "affectedLeaseCount": 4,
    "affectedToolGrantCount": 5,
    "riskLevel": "LOW | MEDIUM | HIGH",
    "targetDigest": "sha256:..."
  },
  "impactSnapshotDigest": "sha256:...",
  "requesterPrincipalId": "usr.……",
  "policyVersion": "pol_20261112",
  "requestedAt": "2026-11-12T08:00:00Z"
}
```

规则：

1. `targetGrantIds` 去重后按字典序排序；`orgPositionIds` 同理。执行时使用同一排序，避免“同一集合不同顺序”造成假失效。
2. `targetGrantIds` 必须等于服务端按 `orgPositionIds` + 显式 ID 展开后的**最终集合**；展开结果与客户端提交不一致 → `409 BULK_TARGET_CHANGED`。展开后不得在执行期重新展开（防止审批后被新 Grant 命中）。
3. `payloadHash = sha256(canonicalJson(proposal 去掉 payloadHash/signature/submittedAt/requestId))`；服务端（SEC）在创建与决策各复算一次。
4. `reasonCode` 参与权限分级与审计检索；`reasonText` 不参与权限判定。
5. `impactSnapshot.targetDigest = sha256(canonicalJson({tenantId, scope, targetGrantIds, orgPositionIds}))`。
6. `impactSnapshotDigest = sha256(canonicalJson(impactSnapshot))`；执行前复核。

**与 PD 的差异（PD 需回写，联合校验 PD-06）**：`pd-sec/06` §3 的 impactSnapshot 需显式增加 `targetDigest`；`pd-sec/12` §2.5 需补 `scope` 与“targetGrantIds 为展开后集合”的口径。本文件不改 PD。

---

## 4. SEC 注册表提案（种子数据）

> SEC 注册表是唯一权威；MKT/FLT 只能提案。本轮**不写注册表**，以下为提案行。

### 4.1 新增 `sec_approval_kind`（建议表；若 SEC 选择并入 `sec_action_registry`，字段需保留同等信息）

| kind | subject_type | canonical_schema | decision_action | required_approver_count | registration_status |
|---|---|---|---|---|---|
| `market-listing-review` | `LISTING` | `eaagp.listing-review-proposal/v1` | `mkt.listing.review` | 1 | `REGISTERED`（若已登记） |
| `market-agent-grant` | `USAGE_GRANT` | `eaagp.grant-proposal/v1` | `mkt.grant.approve` | 1 | `REGISTERED`（若已登记） |
| `market-automation-subscribe` | `AUTOMATION_SUBSCRIPTION` | `eaagp.subscription-proposal/v1` | `mkt.automation.subscribe.approve` | 1 | `REGISTERED`（若已登记） |
| **`market-grant-bulk-revoke`** | **`BULK_REVOCATION`** | **`eaagp.bulk-revoke-proposal/v1`** | **`sec.revocation.approve`** | **1（`GRANTS`）/ 2（`TENANT`）** | **`PROPOSED_NOT_REGISTERED` → 审批后 `REGISTERED`** |
| `market-install` | `TOOL_ACTION`（历史） | —（只读） | — | — | `DEPRECATED` |

> `required_approver_count` 为默认值；实际以策略 `policyVersion` 解析结果为准，但不得低于默认值。

### 4.2 新增/变更 Action 行（`sec_action_registry`）

| action_name | module | resource_type | action | risk | registration_status | requires_approval | approval_kind | 说明 |
|---|---|---|---|---|---|---|---|---|
| `mkt.grant.bulk-revoke.request` | MKT | `BULK_REVOCATION` | `revoke` | HIGH | `PROPOSED_NOT_REGISTERED` | true | `market-grant-bulk-revoke` | 创建批量撤权申请（P12） |
| `sec.revocation.approve` | SEC | `BULK_REVOCATION` | `approve` | HIGH | `PROPOSED_NOT_REGISTERED` | true | `market-grant-bulk-revoke` | 批量撤权审批（SoD） |
| `sec.bulk-revocation.read` | SEC | `BULK_REVOCATION` | `read` | MEDIUM | `PROPOSED_NOT_REGISTERED` | false | — | P12 列表/详情/逐项结果/关闭条件 |
| `sec.bulk-revocation.retry` | SEC | `BULK_REVOCATION` | `revoke` | HIGH | `PROPOSED_NOT_REGISTERED` | false | — | 失败项重试（仅 `retryable=true`） |
| `sec.revocation.read` | SEC | `REVOCATION_WAVE` | `read` | MEDIUM | `PROPOSED_NOT_REGISTERED` | false | — | P03/P04 读模型（替代 PD 的 `mkt.revocation.read`，见 `sec-read-models.md` §6） |
| `sec.approval.read` | SEC | `APPROVAL` | `read` | MEDIUM | `PROPOSED_NOT_REGISTERED` | false | — | P05/P06 列表/详情（见 `sec-read-models.md` §3） |
| `sec.approval.create` | SEC | `APPROVAL` | `write` | MEDIUM | `PROPOSED_NOT_REGISTERED` | false | — | 仅领域服务身份；浏览器不持有 |
| `sec.approval.decide` | SEC | `APPROVAL` | `approve` | HIGH | `PROPOSED_NOT_REGISTERED` | false | — | 决策；kind 再分权 |
| `sec.approval.withdraw` | SEC | `APPROVAL` | `write` | MEDIUM | `PROPOSED_NOT_REGISTERED` | false | — | 申请人撤回（flag 控制） |

**命名收敛说明**：PD 在 P03/P04 用 `mkt.revocation.read`。本提案统一为 `sec.revocation.read`（页面在安全治理中心，读模型归 SEC）。若 SEC 坚持沿用 `mkt.revocation.read`，必须同时满足：① 该 Action 的租户/角色投影与 SEC 页面一致；② 在 SEC 读模型中注明“消费 MKT 读权限”；③ `mkt.revocation.read` 不得用于任何命令。此项需 SEC 拍板（联合校验 PAA-JC-04）。

### 4.3 注册状态的语义（复用联合校验 §4.2 规则）

- `REGISTERED`：可用于创建新审批、新命令。
- `PROPOSED_NOT_REGISTERED`：可用于 UI 展示与设计评审；**不得用于新决策/新命令**（否则 `403 ACTION_NOT_REGISTERED`）。
- `DEPRECATED`：只读历史；不得创建。
- 本提案中第 4 类 kind 与 4 个 Action 在 Human 批准 ADR-15 后由 SEC 置 `REGISTERED`；之前保持 `PROPOSED_NOT_REGISTERED`。

---

## 5. 数据模型（提案，Migration 未编写）

```text
sec_bulk_revocation
  bulk_revocation_id   TEXT PK                 -- bkr.<ulid>
  tenant_id            TEXT NOT NULL
  scope                TEXT NOT NULL            -- GRANTS|TENANT
  status               TEXT NOT NULL            -- DRAFT|PENDING_APPROVAL|REJECTED|INVALIDATED|EXECUTING|PARTIALLY_SUCCEEDED|SUCCEEDED|FAILED
  target_grant_ids     TEXT[] NOT NULL          -- 展开后集合（排序去重）
  org_position_ids     TEXT[] NOT NULL DEFAULT '{}'
  reason_code          TEXT NOT NULL
  reason_text          TEXT
  impact_snapshot      JSONB NOT NULL
  impact_snapshot_digest TEXT NOT NULL
  payload_hash         TEXT NOT NULL
  approval_id          TEXT                     -- 唯一（一个 bulk 一个审批）
  requested_by         JSONB NOT NULL           -- 服务端身份快照
  requested_at         TIMESTAMPTZ NOT NULL
  execution_started_at / finished_at TIMESTAMPTZ
  summary              JSONB                    -- total/revoked/failed/skipped/conflict
  close_condition      JSONB
  revision             INT NOT NULL DEFAULT 1
  created_at / updated_at
  UNIQUE (tenant_id, approval_id)
  UNIQUE (tenant_id, bulk_revocation_id)

sec_bulk_revocation_item
  item_id              TEXT PK                  -- bri.<ulid>
  bulk_revocation_id   TEXT NOT NULL REFERENCES sec_bulk_revocation(bulk_revocation_id)
  tenant_id            TEXT NOT NULL
  grant_id             TEXT NOT NULL
  state                TEXT NOT NULL            -- PENDING|REVOKED|FAILED|SKIPPED|CONFLICT
  mkt_receipt          JSONB
  wave_id              TEXT
  failure_code         TEXT
  retryable            BOOLEAN NOT NULL DEFAULT false
  attempts             INT NOT NULL DEFAULT 0
  updated_at
  UNIQUE (bulk_revocation_id, grant_id)
```

- 归属 SEC；逐项 `wave_id` 指向 `sec_revocation_wave` 只读投影（见 `sec-read-models.md` §6）。
- 不建“批量审批明细表”；审批事实在 `approvals`/`approval_decisions`，批量对象只存 `approval_id`。

---

## 6. 对既有文档/契约的影响（提案，不本轮修改）

| 对象 | 需要的改动 | Owner |
|---|---|---|
| `docs/adr/` 新增 0015 | 落入 §2 正文；索引记录 `extends ADR-0011` | Manager（编号）+ Human（批准） |
| `docs/adr/README.md` / Decision Log | 记录 ADR-15 与 ADR-0011 的扩展关系 | Manager |
| SEC 注册表 | 种入 §4 行 | SEC |
| `usage-grant-contract.md` §5 | 补“批量经 SEC bulk 对象触发，单 Grant 仍走 G-05” | Architect（下一轮，经授权） |
| `immediate-termination.md` | 补批量场景的 wave/compensation 归集口径 | Architect（下一轮） |
| `pd-sec/06` §3、`pd-sec/12` §2.5 | 补 `scope`、`targetDigest`、展开后集合口径 | PD（联合校验 PD-06） |

---

## 7. 开放项（不阻塞本轮契约，但阻塞注册表置 `REGISTERED`）

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| B-01 | 批量上限 500 | 接受 500，可配置；超限拆分 | Human + Manager |
| B-02 | 租户级双人是否强制 | 强制；`required_approver_count=2` | SEC + Human（OQ-SEC-14） |
| B-03 | 批量对象归属 SEC 还是 MKT | SEC（本草案） | SEC + Manager |
| B-04 | 影响“减少”是否需要审批人二次确认 | 需要，但不重新审批 | Human |
| B-05 | `mkt.revocation.read` vs `sec.revocation.read` | 统一 `sec.revocation.read` | SEC |
| B-06 | 租户级分片执行的并发上限 | 待运维容量评估 | Manager + SEC |

---

## 8. NOT RUN / 未执行

- 未修改 `docs/adr/`、SEC 注册表、Migration、生产代码、PD 文件；未创建 `sec_bulk_revocation` 表或任何 API。
- 未执行批量撤权、SoD、影响快照复核、逐项执行/重试/关闭；未做 E1/E2/E3。
- 未 commit / push；未伪造 Human 确认。ADR-15 与 ADR-0011 的扩展关系需 Human 批准后才成立。

---

## 勘误注（TC-P1-IMPL-ARC-02，2026-11-14 追加）

- 来源：TC-P1-IMPL-ARC-02（Manager 2026-11-14 10:26 下发）；架构评审依据 `/workspace/impl-sec01/arc-review-sec01.md`（box，sha256 `73e72f786d232bb2047d227519748964d1bc6a58b44d1d2b36b5bab09c5811d8`）。
- 本节为追加勘误注，不改原行；原行保留作历史，阅读与实施以本节为准。不构成 ACCEPTED/FROZEN，也不代替任何 li 勾选。
- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）（评审 Q-08 第 1 条）。
- 本文件 :121 示例中的 `agr_001`、`agr_002` 一律读作 `agr.<ulid>` 形态（如 `agr.01J...`）。Grant ID 前缀以 `sec-approval-api-contract.md:265`、`approvals-schema-migration.md:237`、`../usage-grant-contract.md:41` 为准，只认 `agr.`。
