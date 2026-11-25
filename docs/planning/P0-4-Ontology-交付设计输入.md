# P0-4 Ontology 冻结到交付设计输入（ERP 工单齐套检查）

- 文档状态：**设计输入（P0-4 卡启动前冻结交付/权限/MCP 边界）**
- 日期：2026-11-24
- 输入：[P0-7 ERP 齐套检查场景 v0.1](./P0-7-ERP齐套检查场景-v1.0.md)、[P0-3 Validator 场景输入](./P0-3-Ontology-Validator-场景输入.md)、[P0-1 对象边界与契约冻结](./P0-1-对象边界与契约冻结.md)（HF-01~03/08、§4.1）、[架构草案](./EAAGP-PHASE2-架构草案-v0.1.md) §5.8/§5.9/§5.11
- 用途：P0-4 的冻结/Manifest/ARTIFACT/loadReport 设计必须覆盖本场景；P0-7 场景为 DRAFT（Q1~Q3 待确认）
- 约束：只写设计输入；不改代码/迁移/部署；不连接 ERP/MCP；生产写操作未授权，不 commit/push

## 0. 结论

1. `ONTOLOGY` Manifest Entry 承载**compiled JSON**（对象/关系/动作/Rule）；`metadata` 可带 `toolRefs[]`/counts/`schemaVersion`/`compilerVersion`/`sourceDigest`。**Entry 不是授权**：它只说明语义与绑定关系。
2. RolePackage 必须同时固定 **Ontology 精确版本** + **Tool 精确版本**；`Action.toolRef` 冻结时解析到 Tool 依赖；BuildArtifact `dependency_manifest` 包含两者；Manifest 同时出现 `ONTOLOGY`(ARTIFACT) 与 `TOOL`(GATEWAY/CONNECTOR)。
3. **Ontology 注入 ≠ 授权**：`erp.update_work_order_status` 写操作必须经 Tool Gateway → PDP/PEP →（策略要求）Approval；无权限/无审批 → 403，不产生状态变更；读工具同样走会话/工具授权，不因 Ontology 加载而绕过。
4. **MCP Adapter 边界**：ERP API → MCP（字段映射/鉴权/超时/限流/错误映射）由 Adapter 承担；EAAGP 只掌握 Tool 定义、版本、授权决策、审计与 Manifest；Adapter 不替代 PDP/PEP，不存明文凭证。
5. Q1/Q2/Q3 未确认前：P0-7 只在测试环境/只读/可配置写白名单验证；生产写 `update_work_order_status` 不执行；不把候选状态值/库存口径写成已确认事实。

## 1. ONTOLOGY Entry 设计（场景）

### 1.1 示例 Entry（P0-4 目标）

```json
{
  "type": "ONTOLOGY",
  "ref": "ontology.erp-kitting",
  "version": "0.1.0",
  "digest": "sha256:<compiledDigest>",
  "delivery": "ARTIFACT",
  "mandatory": true,
  "metadata": {
    "schemaVersion": "eaagp.ontology/v1",
    "compilerVersion": "ontology-compiler/0.1.0",
    "domain": "manufacturing",
    "sourceDigest": "sha256:<sourceDigest>",
    "objectCount": 5,
    "relationCount": 5,
    "actionCount": 5,
    "ruleCount": 2,
    "toolRefs": [
      "erp.query_work_order",
      "erp.query_work_order_materials",
      "erp.query_inventory_availability",
      "eaagp.check_kitting",
      "erp.update_work_order_status"
    ]
  }
}
```

约束：

- `digest` = `compiledDigest`；`version` = AssetVersion 的语义版本；`metadata.sourceDigest` 供追溯；**不得**放 ERP endpoint/账号/secret。
- compiled JSON 必须包含 `objects/relations/actions/rules` 及 `domain/metadata`；Rule/派生属性语义见 P0-3 设计输入（M1-A 推荐）。
- `toolRefs` 只是“绑定声明”，不能作为授权依据；真正调用时由 Tool entry + PDP/PEP 决定。
- 必填/上限：entry ≤ Manifest 限制（256 KiB/512 entries），Ontology compiled JSON ≤ 1 MiB；超限拒绝编译/冻结（P0-3）。

### 1.2 ARTIFACT 字节与校验

- 字节 = `ontology_spec.compiled` 的 canonical JSON（UTF-8，无 BOM/无尾随空白），`sha256` = Entry `digest`。
- `session-artifact-content` 需按 `entry.type` 分派：当前只支持 SKILL payload（`docs/contracts/session-artifact-content.md` AC-INV-01/§3.1），**P0-4 扩展 ONTOLOGY**：
  - 内容类型建议 `application/vnd.eaagp.ontology+json`；
  - 响应头 `X-EAAGP-Entry-Type: ONTOLOGY`、`X-EAAGP-Content-Digest`；
  - 节点复算 digest 必须相等；不一致 → `LOAD_DIGEST_MISMATCH`，不降级。
- loadReport：`loaded[]` 记录 `type=ONTOLOGY, ref, version, digest, status=LOADED` + `metadata.schemaVersion/sourceDigest/compilerVersion`；`ready-evidence` 校验 version/digest；OBS 可展示。
- capability gate：旧节点不默认下发 ONTOLOGY；v1 additive + gate，v2 仅兜底（P0-1 ADR-P2-010；P0-5 实施）。

## 2. RolePackage / BuildArtifact / Tool 绑定

### 2.1 RolePackage 引用（精确版本）

```json
{
  "assets": {
    "ontologies": [
      { "assetId": "ontology.erp-kitting", "versionId": "assetv.<...>", "usageType": "ontologies" }
    ],
    "tools": [
      { "assetId": "tool.erp.query_work_order", "versionId": "assetv.<...>" },
      { "assetId": "tool.erp.query_work_order_materials", "versionId": "assetv.<...>" },
      { "assetId": "tool.erp.query_inventory_availability", "versionId": "assetv.<...>" },
      { "assetId": "tool.eaagp.check_kitting", "versionId": "assetv.<...>" },
      { "assetId": "tool.erp.update_work_order_status", "versionId": "assetv.<...>" }
    ]
  }
}
```

- 禁止 `latest/stable`；跨租户默认拒绝；`ontologies` 精确版本必须与编译后的 `toolRefs` 绑定一致。
- Tool 命名：`toolRef` 是逻辑名（如 `erp.query_work_order`），实际 DSH/Gateway 执行名由 Tool schema `runtimeToolName`/Adapter 映射；两者在 Tool 定义中固定，不在 Ontology 中写实现细节。

### 2.2 BuildArtifact / ReleaseManifest

- BuildArtifact `dependency_manifest` 必须包含：Ontology version/digest/schemaVersion + 每个 Tool version/digest/executionMode；不把大对象塞入 manifest（只写 digest/ref）。
- ReleaseManifest entries：`ONTOLOGY`（ARTIFACT, digest=compiledDigest）+ `TOOL`（GATEWAY/CONNECTOR，按 Tool executionMode）。
- `USAGE_TYPE_TO_ENTRY` 增加 `ontologies:'ONTOLOGY'`（P0-4 代码）；`collectManifestEntries` 增加 ONTOLOGY 分支；`session-manifest`/`session-protocol` 增加 `ONTOLOGY` 与 `DELIVERY_BY_TYPE['ONTOLOGY']=['ARTIFACT']`。
- ReleaseManifest/Manifest schema：优先 v1 additive + capability gate；v2 仅兜底；旧消费者对未知 entry 必须 fail-closed/明确错误，不静默丢弃 mandatory。

## 3. 工具调用链路：Ontology 注入 ≠ 授权

### 3.1 调用链（写操作示例）

```text
Agent（已加载 Ontology 语义）
  └─ Action release_work_order（toolRef=erp.update_work_order_status）
      └─ Tool Gateway / MCP Adapter（erp.*）
          ├─ 路由 PEP：principal/session/tenant/tool/resource
          ├─ PDP 决策：ALLOW / DENY（PDP 拒绝 → 403，不调用 ERP）
          ├─ 审批策略：高风险写需 Approval（payloadHash/参数/工单）
          ├─ 幂等键：erp.update_work_order_status idempotencyKey
          ├─ ERP 写（Adapter 执行；失败不自动重试）
          └─ 审计：before/after status、decisionId、approvalId、requestId
```

关键规则：

1. **Ontology 只提供语义/对象/动作声明**；不得因 Ontology 已加载而绕过 Tool Gateway/PDP/PEP。
2. **读工具**（query_*、check_kitting）也必须经会话/工具授权；无 Grant/Policy 时按策略拒绝；不得只靠 UI 隐藏。
3. **写工具**（`erp.update_work_order_status`）必须 **PDP/PEP + 审批策略**；测试环境可否免审批由 Human 确认；生产默认需要。
4. **幂等**：同工单+同目标状态+同 `idempotencyKey` 重放 → `changed:false`/unchanged；不得重复写；不同目标状态/参数变化 → 新决策。
5. **失败**：PDP DENY → 403；Adapter 超时/ERP 错误 → 不自动改状态、不自动重试；`fromStatus` 与 `toStatus` 必须来自实际读取/返回，不伪造。
6. **审计**：查询/判定/变更分别记录 actor、tenant、工单、kitting 结论、缺料、变更前后状态、decisionId/approvalId、traceId；写操作审计不得只写“成功”。

### 3.2 负向验收（P0-4/P0-7）

| # | 场景 | 期望 |
|---|---|---|
| N-01 | 无写权限调用 `release_work_order` | PDP/PEP 403，ERP 未调用，状态不变，审计记录 |
| N-02 | 有权限但审批未通过/过期 | 拒绝，状态不变；Approval 事实与 payloadHash 可查 |
| N-03 | 同幂等键重复写 | `changed:false`，ERP 只写一次；审计可解释 |
| N-04 | 工单已处于目标状态 | unchanged，不重复写 |
| N-05 | 目标状态不在白名单（Q2） | 422/409，不写 |
| N-06 | 缺料仍尝试写状态 | 业务规则拒绝（不满足 `kitting_full`），不写 |
| N-07 | Inventory 口径与 Tool 返回不一致 | 以 Tool 返回为准，Ontology/Rule 不得臆造库存 |
| N-08 | Manifest 中 Ontology 已加载但 Tool entry 缺失/不可用 | 调用失败，不得用 Ontology 语义替代工具 |

## 4. MCP Adapter 边界

| 职责 | Adapter（ERP→MCP） | EAAGP（治理面） |
|---|---|---|
| 协议/连接 | ERP API/DB 视图 → MCP tool 适配；连接池/超时/重试策略（写默认不自动重试） | 只存 Tool 定义/版本/契约；不直连 ERP |
| 字段映射 | `sfb/sfa/img/ima` 字段 → Tool input/output；单位/状态码映射 | Ontology 只声明语义；不复制 ERP 表结构到治理库 |
| 鉴权 | 企业 API 账号/证书/SecretRef；按租户/环境隔离 | 不存明文 secret；只存 SecretRef；PDP/PEP 决定“是否允许调用” |
| 限流/配额 | Adapter 侧限流/并发/超时 | 治理面记录 Tool 风险/配额策略（P1） |
| 幂等 | 写工具接收 `idempotencyKey`；ERP 侧去重/unchanged | 传递/校验幂等键；审计事实；不伪造成功 |
| 错误映射 | ERP 错误 → 稳定 Tool 错误码（超时/限流/权限/业务） | 映射到调用结果/审计；不得把失败写成成功 |
| 读写分离 | 只读账号 vs 写账号；测试/生产环境隔离 | 授权策略/审批；P0-7 写仅测试库/显式授权 |
| 可观测 | Adapter 日志/trace（不含 secret/业务敏感原文） | OTel 埋点契约/P1；审计仍以 EAAGP DB 为准 |

**Adapter 禁止**：

- 不得自行决定“Ontology 已加载所以允许写”；不得绕过 PDP/PEP。
- 不得把 ERP 凭证/连接串写入 Ontology/Tool schema/Manifest。
- 不得自动重试写操作；不得把超时/未知结果报成成功。
- 不得把 ERP 原始行全量复制进治理库（P0-7 只做所需字段）。

## 5. P0-4 场景 E2E（测试环境，Q1~Q3 未确认前）

```text
P0-3 positive compiled JSON
  → freeze ontology AssetVersion（source/compiled digest）
  → RolePackage（ontologies + 5 tool 精确版本）
  → BuildArtifact（dependency_manifest 含 ontology/tool digest）
  → ReleaseManifest（ONTOLOGY + TOOL entries）
  → SessionManifest（gate：新节点）
  → node artifact fetch：compiled JSON digest 校验通过
  → loadReport：ONTOLOGY version/digest/schemaVersion
  → Agent 读取语义 → query_work_order/materials/inventory（读授权）
  → check_kitting 判定（齐套/缺料）
  → 齐套：release_work_order 经 PDP/PEP +（审批）→ ERP 写 → 审计
  → 不齐套：不改状态，输出缺料清单
```

证据：

- Ontology Entry/digest、artifact 字节 hash、loadReport JSON。
- Query 工具结果 / `check_kitting` 结论 / shortages。
- 写操作决策（PDP/PEP）、审批（如启用）、ERP 返回、before/after status、审计事件。
- 负向 N-01~N-08 的实际错误码/审计；同幂等键重放 unchanged。
- 环境声明：测试 ERP、测试账号、写范围；生产写 NOT RUN。

## 6. 3 个待确认点（P0-7）

| # | 问题 | 建议默认 | P0-4 影响 |
|---|---|---|---|
| Q1 | 生产订单=工单 `sfb_file`？还是另有订单父对象？ | M1 以 `WorkOrder(sfb)` 为主；订单仅 `sourceOrderNo` | 若新增 `Order`，Manifest/Ontology 对象/关系增加；Tool 契约不变 |
| Q2 | “可开工”目标 `sfb04` 值？ | 候选 3/4；白名单可配置 | `release_work_order` 参数白名单/审批策略；测试可配置，生产待确认 |
| Q3 | 库存可用口径？ | `SUM(img10) WHERE img23='Y'`；扣安全库存/MRP 仓待定 | `query_inventory_availability` Adapter 实现/测试；不得把候选口径写入 M1 Rule 固定值 |

> Q1~Q3 确认前：P0-4 只做测试环境 E2E 与只读/可配置写白名单；**不写生产 ERP**；P0-7 验收需 Human 书面确认场景/状态/口径后再升 v1.0。

## 7. P0-4 实施清单（卡内）

1. `ontology_spec`/`asset_artifact` 落库（P0-2 表）与 freeze adapter：draft → AssetVersion + compiled artifact + deps；`content_digest=compiledDigest`。
2. RolePackage `ontologies` usage type、`USAGE_TYPE_TO_ENTRY`、`collectManifestEntries` ONTOLOGY 分支。
3. `ONTOLOGY` Manifest type + `session-protocol` 常量；artifact 内容分派；loadReport 字段。
4. Tool 绑定校验：Action.toolRef ↔ Tool 精确版本；BuildArtifact/ReleaseManifest 闭包含 tool/ontology digest。
5. 授权链：不新增 PDP；Tool 调用走既有 PEP；写操作接审批策略（P1 可最小，P0 至少拒绝无权限）。
6. capability gate：旧节点不默认下发；新节点验收（P0-5 实现节点消费）。
7. 文档：`docs/contracts/phase2-ontology-artifact-delivery.md`、`phase2-cross-module-handoff.md`（HF-01/02/03/08 校准）。

## 8. NOT RUN / 边界

- 未连接 ERP/MCP、未执行任何 ERP 查询/写；Q1~Q3 未确认。
- 未实现 P0-4 code；未创建 Manifest/artifact 文件；未修改 node-agent（P0-5）。
- 未改 C2 lease/PDP/PEP 既有语义；未 commit/push。
