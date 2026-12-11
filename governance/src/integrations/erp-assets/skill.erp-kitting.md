# SKILL：ERP 工单齐套检查（`skill.erp-kitting`）

- 版本：0.1.0（P0-7 / task-67）
- 关联 Ontology：`ontology.erp-kitting@0.2.0`（`governance/src/integrations/erp-assets/ontology.erp-kitting.yaml`）
- 实现：`governance/src/integrations/erp-skill.ts`（`runErpKittingSkill`）
- 契约：`docs/contracts/phase2-erp-mcp-adapter.md` §10
- 状态：**mock 全链已实现并有测试**；真实 ERP 联调 **NOT RUN**

> 本文件是 Skill 的语义说明（资产文档），不是 DSH SKILL provider 的注册内容；
> P0-7 不改既有 SKILL provider 语义，也不注册新宿主服务。

## 1. 用途

对某个生产工单执行齐套检查：

1. 读工单（`sfb_file`）；
2. 读备料行（`sfa_file`，应发数量 `sfa05`）；
3. 按料件（必要时按 `sfa30` 指定仓库）读可用库存（`img_file` 中 `img23='Y'` 的 `SUM(img10)`）；
4. 判定齐套/缺料；
5. **齐套** → 将工单状态改为 `sfb04='4'`（已发料/可开工，Human 2026-11-25 Q2）；
   **不齐套** → 只输出缺料清单，**不改状态**。

## 2. 输入

```json
{
  "workOrderNo": "WO20261124001",
  "actor": { "subjectId": "u-123", "kind": "human", "tenantId": "tenant-a", "roles": ["kitting-operator"] },
  "approvalId": "appr-...",
  "idempotencyKey": "eaagp-kitting:WO20261124001:4",
  "reason": "kitting check passed"
}
```

- `actor` 必须来自服务端认证上下文，不接受请求体自报；
- `approvalId` 在审批策略要求时必填（默认 `ERP_REQUIRE_WRITE_APPROVAL=true`）；
- `idempotencyKey` 缺省为 `eaagp-kitting:<workOrderNo>:4`（同一工单重复执行天然幂等）。

## 3. 流程（严格按 Ontology 语义）

```
读 Ontology（compiled JSON）
  ├─ 断言 5 对象 / 5 Action.toolRef / 2 Rule / M1-A 派生属性（不匹配 → ERP_ONTOLOGY_MISMATCH，未调用任何工具）
  └─ 用 Action.toolRef 依次调用 MCP 工具：
       erp.query_work_order
       erp.query_work_order_materials
       erp.query_inventory_availability（按 sfa30 分组；无仓库则查全部可用仓）
       eaagp.check_kitting（纯计算）
       if kitted && status ∈ 1/2/3:
         erp.update_work_order_status（PDP/PEP + 审批 + 幂等 + 审计）
```

前置校验：工单存在 / `sfbacti` 有效 / `sfb23='Y'`（备料档已产生）/ `sfb08>0` / `sfb04 ∈ 1..4`；
`5+`（在制/完工/结案）不再判定“可开工”，返回 `ERP_WORK_ORDER_STATUS_NOT_CHECKABLE`。

## 4. 输出

成功（齐套）：

```json
{
  "workOrderNo": "WO20261124001",
  "kitted": true,
  "shortages": [],
  "statusChanged": true,
  "fromStatus": "2",
  "toStatus": "4",
  "adapterMode": "mock",
  "idempotencyKey": "eaagp-kitting:WO20261124001:4",
  "ontology": { "assetId": "ontology.erp-kitting", "version": "0.2.0", "schemaVersion": "eaagp.ontology/v1", "compiledDigest": "sha256:...", "derivedBy": "eaagp.check_kitting" },
  "auditEventIds": ["audit_..."],
  "toolCalls": ["erp.query_work_order", "..."]
}
```

不齐套：

```json
{
  "workOrderNo": "WO20261124002",
  "kitted": false,
  "shortages": [{ "materialCode": "M-2001", "requiredQty": 40, "availableQty": 10, "shortQty": 30 }],
  "statusChanged": false,
  "fromStatus": "1",
  "toStatus": "1",
  "notice": "SHORTAGE_NO_STATUS_CHANGE"
}
```

- 前 6 个字段是验收必需字段；其余为 additive 证据字段（mock/real 标记、Ontology 来源、审计 id、工具调用顺序）；
- 失败（工具错误/授权拒绝/审批缺失/状态非法/写失败/审计不可用）**抛错，不返回成功 JSON**。

## 5. 授权与边界

- Ontology 注入 ≠ 授权：Skill 只编排工具，工具调用仍由 Tool Gateway/PDP/PEP 决定；
- 写工具每次调用都要求 PDP `PERMIT` + 审批策略通过，否则 403 且状态不变；
- 幂等：同键同载荷重放返回首结果，不重复写 ERP；失败键需人工介入后换新键；
- 审计：查询/判定/写全部落 `audit-chain.ts` 的哈希链，链可自校验；
- mock 输出必须带 `adapterMode:'mock'` 与 `fixture`，**不得当作真机验收**。

## 6. NOT RUN

- 真实 ERP（鼎捷 GP5.1）读写联调：**NOT RUN**（待 Human 提供测试环境/接口文档/凭证）；
- 真实 DSH 会话内 Agent 按 prompt `path` 读取 Ontology 并驱动本 Skill：**NOT RUN**（需节点窗口）；
- 真实 EAAGP Approval 服务对接：**NOT RUN**（当前审批校验器只校验审批单号非空，接入点已留）。
