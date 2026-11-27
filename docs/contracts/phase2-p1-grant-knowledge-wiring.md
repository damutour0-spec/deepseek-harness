# P1-3c：Grant 第五维 `knowledge` 接线契约说明（D-04 落地）

- 状态：accepted（Human 2026-11-27 授权 EAAGP Post-P1 B2；"Grant 第五维 knowledge 能力接线"）
- 日期：2026-11-27
- 上游依据：
  - `docs/contracts/phase2-p1-manifest-knowledge-context.md` §2.2（capability 维度扩展，必修）；
  - `docs/contracts/phase2-p1-mkt-sec-run.md` §2.4（Grant 追加 `knowledge` 维度、元素形状、兼容规则）；
  - `docs/contracts/phase2-p1-manifest-knowledge-context-implementation-notes.md` §3（DELIV 侧先行实现与已知偏差）；
  - `docs/ops/post-p1-execution-evidence.md` §8.4.3 / §8.5 B2（实测偏差证据）。

> 本文不是新的架构决策（D-04 决策与契约 §2.2/§2.4 已在库），而是**把已批准契约接线到 MKT 生产入口**的实现契约：
> 记录维度、形状、与 `capabilityManifest`/Listing 的一致性、向后兼容边界、失效的临时实现与回滚方式。

## 1. 背景：接线前的偏差

- `governance/src/market/grant.ts` 的 `normalizeCapabilityManifest`（旧 `:112–146`）与 `resolveRequestedCapabilities`（旧 `:195–253`）只处理 `skills/tools/contexts/dataScopes`；
  `createGrantInTx`（旧 `:646`）调用上述两者并用 `capabilityDigestOf`（四维）生成 digest。
- 结果：`POST /api/v1/market/agent-grants` 请求体里的 `knowledge` 被**静默丢弃**，`market_grant.allowed_capabilities` 落库无 `knowledge` 键。
- DELIV 侧 `governance/src/delivery/grant-knowledge.ts` 已按契约先做了「canonical/digest 兼容实现 + 只读投影 `attachGrantKnowledgeCapabilities`」，
  并在头注释登记偏差「待 MKT 所有者把 knowledge 维度接入……本模块的 attach 可删」。
- 生产实测（`docs/ops/post-p1-execution-evidence.md` §8.4.3）：Grant 请求携带 `knowledge.mfg-quality@1.0.0`，
  返回的 `allowedCapabilities` 只有四维、`capabilityDigest=sha256:f89027e3…`（四维口径）。即使节点能力具备，Session 也会在
  `SM_KNOWLEDGE_NOT_GRANTED` fail-closed（B2）。

## 2. 决策（本切片）

### 2.1 维度与元素形状

`AllowedCapabilities` 追加**可选第五维** `knowledge`，元素与 `tools` 同构：

```ts
type KnowledgeCapability = {
  knowledgeId: string;          // 资产 id，如 knowledge.mfg-quality
  version: string;              // 精确版本（不接受 latest）
  contentDigest: string | null; // sha256:<64hex> 或 null
};
```

- 唯一权威定义落在 **MKT**：`governance/src/market/grant.ts`（`KnowledgeCapability` / `normalizeKnowledgeCapabilities` /
  `canonicalKnowledgeCapabilities`）；`delivery/grant-knowledge.ts` 改为**委托 re-export**，不再保留第二份实现。
- 输入形态兼容（fail-closed，非法项丢弃而非整体 500）：
  - 对象：`{knowledgeId|assetId|ref, version, contentDigest|digest}`；
  - 字符串：`<knowledgeId>@<version>`。

### 2.2 能力只减不增（GR-INV-02 同口径）

`resolveRequestedCapabilities` 新增 knowledge 分支：

| 情形 | 结果 |
|---|---|
| 精确 `id@version` 命中 revision `capabilityManifest.knowledge` | 保留（连同 `contentDigest` 一起写入 Grant） |
| 缺 `@version` | `409 GRANT_CAPABILITY_NOT_IN_REVISION`，`rejected[].reason=KNOWLEDGE_REF_REQUIRES_EXACT_VERSION` |
| 版本不符 / 清单未声明 | `409 GRANT_CAPABILITY_NOT_IN_REVISION`，`rejected[].reason=NOT_IN_CAPABILITY_MANIFEST`，`dimension=knowledge` |

不允许按 `ref` 模糊匹配（`contexts` 的历史宽松语义**不**适用于 knowledge：契约要求精确版本）。

### 2.3 与 `capabilityManifest` / Listing 的一致性

- ListingRevision 的 `capability_manifest` 是**自由 JSONB**，无需 schema 迁移即可携带 `knowledge`；Listing 的
  `capabilityManifestDigest` 仍按原始 JSON 计算（`market/listing.ts`），因此**已有 Listing 的 digest 不变**。
- Grant 的 knowledge 只能来自 revision 清单：`normalizeCapabilityManifest` 负责把 revision 清单规范化为五维，
  `resolveRequestedCapabilities` 只做精确子集解析。**Grant ⊆ Application ⊆ Revision** 不变。
- Application 路径（P1-6）自动继承：`normalizeCapabilityManifest` / `resolveRequestedCapabilities` / `capabilityDigestOf` /
  `capabilityRefsOf` 全部五维化；`application.ts` 提交时的「落库能力仍 ⊆ 当前 revision」漂移检查增加 knowledge 分支。

### 2.4 `capabilityDigest` 兼容规则（MF-14 锁定）

- `canonicalCapabilities` 仅在 `knowledge` **非空**时输出该键；`knowledge: []` / 缺省与 P0 四维逐字节相同。
- `capabilityDigestOf` 继续是唯一 digest 口径（内部调用 `canonicalCapabilities`），因此：
  - 历史 P0 Grant（无 `knowledge`）：`capabilityDigest` **逐字节不变**，`submit` 的 `assertCapabilityIntegrity` 仍可通过；
  - P1 Grant（含 `knowledge`）：digest 覆盖第五维；`assertCapabilityIntegrity` / `grantSnapshotForSession` / 读模型 / 审批 proposal 全部同口径。
- `canonicalJson`（`compiler.ts`）对键排序，所以 canonical 输出里 `knowledge` 的插入位置不影响 digest。

### 2.5 投影与 Session 消费

- `grantSnapshotForSession`（MKT，DELIV S3.1 上游）在 knowledge 非空时输出 `allowedCapabilities.knowledge = ["<id>@<version>"]`；
  为空时**不输出该键**（历史快照形状不变）。
- DELIV `buildSessionManifest` 早已按契约 §2.2 消费该维度（`capabilityIndex.KNOWLEDGE`、`effectiveCapabilities`、
  `SM_KNOWLEDGE_NOT_GRANTED` / `SM_CAPABILITY_ESCALATION`）；本次只补上游。
- MKT 投影接线后，`attachGrantKnowledgeCapabilities` **不再是签发路径的一部分**（`session-store.ts` 已移除该调用）；
  函数保留为兼容/诊断导出，标注 `@deprecated`。
- fail-closed 语义不变：Grant 未声明 KNOWLEDGE Entry → `required=true` 时 `409 SM_KNOWLEDGE_NOT_GRANTED`，
  `required=false` 时裁掉并记 limitation；Grant 声明 Release 未包含的 knowledge → `409 SM_CAPABILITY_ESCALATION`。

### 2.6 SEC 审批

`market-agent-grant` 审批 payload 校验（`sec-approval-kinds.ts` 的 `capabilities()`）只校验既有四维的**存在性/类型**，
不对 `allowedCapabilities` 施加 `additionalProperties:false`，因此 `knowledge` 作为追加键可原样进入
`approvalPayloadHash`，无需 SEC 契约变更；MKT 与 SEC 仍用同一 `approvalPayloadHash(proposal)` 重算比对。

## 3. 备选方案（未采用）

| 方案 | 不采用原因 |
|---|---|
| 只在 DELIV 用 `attachGrantKnowledgeCapabilities` 补齐 | 生产事实仍错：`market_grant.allowed_capabilities` 没有 knowledge，审批 payload 与 digest 不覆盖第五维；属于「读侧掩盖写侧缺陷」 |
| 在 `delivery/grant-knowledge.ts` 里维护第二份 canonical/digest | 两套口径迟早漂移；契约要求 MKT 是 `AllowedCapabilities` 权威 |
| `knowledge: []` 恒输出（改变历史 digest） | 违反 MF-14 兼容锁定，会使已签发/已审批的历史 Grant 无法复算 |
| 为 Listing capabilityManifest 增加 JSON Schema 强校验 | 超出 B2 范围；Listing 清单本就是自由 JSONB，Grant 侧已 fail-closed |

## 4. 后果

正面：

- knowledge 能力在 **创建 → 审批 → 激活 → 快照 → Session** 全链可追溯；`capabilityDigest` 覆盖第五维；
- 历史 Grant 的 canonical/digest 与读模型形状零变化（含 `allowedCapabilities` 键集）；
- 单一实现：DELIV 不再持有 canonical 副本，减少契约漂移面。

负面 / 约束：

- 新增「knowledge 可进审批 payload」这一事实，评审需知道 SEC 校验是宽松的追加键语义（非新风险，但记录在案）；
- `canonicalCapabilities` 的输出类型变为可选 `knowledge`，所有消费方必须按「可能不存在」处理（本切片已覆盖 MKT/DELIV）；
- 生产复验仍受 **B1（节点未上报 `knowledge.reference.v1`）+ 没有存量 ACTIVE Grant** 限制：Session 仍会 409
  `SM_REQUIRED_ENTRY_UNAVAILABLE`（节点能力门先于 knowledge 授权门），见 `docs/ops/p1-3c-grant-knowledge-wiring.md`。

## 5. 回滚

- 代码：回退本切片提交即回到「四维 + DELIV 只读投影」状态；**已写入的含 knowledge 的 Grant 行回退后不可再被旧代码复算 digest**
  （旧 `assertCapabilityIntegrity` 会 `409 GRANT_APPROVAL_PAYLOAD_MISMATCH`）——因此回滚前必须确认无 PENDING/待激活的含 knowledge Grant，
  或先将其 revoke。生产部署回滚见 `deploy/rollback-p1.sh`。
- 数据：本切片不新增表/列/迁移，无 schema 回滚。

## 6. 验证

- 回归：`governance/test/market-grant.test.mjs`（knowledge 保留 / 版本精确性 / digest 兼容 / 审批 / 快照 / Session 消费）、
  `governance/test/p1-manifest-knowledge-context.test.mjs`（DELIV 契约锁定）、`governance/test/p1-10-manifest-wiring.test.mjs`。
- 生产：见 `docs/ops/p1-3c-grant-knowledge-wiring.md`（部署备份、healthz、窗口内 Grant 复验与 Session 结果、清理）。
