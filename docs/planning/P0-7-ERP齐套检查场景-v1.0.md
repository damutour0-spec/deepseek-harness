# P0-7 真实场景规格 v1.0：ERP 工单齐套检查（鼎捷 GP5.1）

- 来源：Human 场景输入（2026-11-24）+ `GP51.chm` 表结构解析 + **Human 口径确认（2026-11-25）**
- 状态：**v1.0（Q1~Q3 已确认）**；用于 P0-3 Validator 用例、P0-4 Ontology 交付设计、P0-7 验收
- 范围：**仅 ERP**（MES 华磊迅拓本场景不用）；ERP 接口 API 可改造为 MCP
- 接口准备清单：`docs/planning/P0-7-ERP接口准备清单-2026-11-25.md`

## 0. Human 确认口径（2026-11-25，v1.0 固化）

| # | 问题 | 确认结果 |
|---|---|---|
| Q1 | 生产订单 | = **`sfb_file` 工单**（`sfb01` 工单号；订单仅作 `sfb22` 来源引用） |
| Q2 | "可开工"目标状态 | **`sfb04 = '4'`（已发料）** |
| Q3 | 库存可用口径 | **`img_file` 中可用仓（`img23='Y'`）的 `SUM(img10)`**；不扣安全库存、不限定 MRP 仓 |

## 1. 业务场景

> 对某生产工单执行**齐套检查**：查询工单 → 查询备料需求 → 查询库存可用量 → 判断是否齐套；**齐套则把工单状态变更为"可开工"**，不齐套则输出缺料清单且不改状态。

- 触发：人工/Agent 发起（指定工单号）
- 成功输出：齐套结论 + 缺料清单 + （齐套时）工单状态变更结果 + 审计记录
- 边界：库存查询不等于授权；写操作（改状态）必须经 PDP/PEP + 审批策略；Ontology 只提供语义，不绕过工具授权

## 2. 数据源映射（鼎捷 GP5.1 真实表/字段，来自 GP51.chm）

### 2.1 工单档 `sfb_file`（生产订单/工单主档）
| 字段 | 含义 | 用途 |
|---|---|---|
| `sfb01` | 工单编号 | 主键 |
| `sfb02` | 工单型态 | 分类（1 一般/5 再加工/7 委外/11 拆件/13 预测/15 试产） |
| `sfb04` | 工单状态 | 1 确认生产工单(firm plan) / 2 已发放(料表未列印) / 3 已发放(料表已列印) / 4 已发料 / 5 在制 / 6 完工待FQC / 7 完工入库 / 8 结案 |
| `sfb05` | 料件编号 | 生产料件 |
| `sfb07` | 版本 | |
| `sfb08` | 生产数量 | 齐套需求换算基数 |
| `sfb081` | 已发料套数 | |
| `sfb13/15` | 预计起/止生产日期 | |
| `sfb22/221` | 订单编号/项次 | 关联销售订单（生产订单来源） |
| `sfb23` | 备料档产生否 | 必须已产生 |
| `sfb87` | 确认否 | |
| `sfbacti` | 资料有效码 | 过滤有效数据 |
| `sfb102` | 生产线 | |

### 2.2 备料档 `sfa_file`（工单用料，已展开）
| 字段 | 含义 | 用途 |
|---|---|---|
| `sfa01` | 工单编号 | 关联 sfb01 |
| `sfa02` | 工单型态 | |
| `sfa03` | 料件编号 | 子件 |
| `sfa04` | 原发数量 | 应发基准 |
| `sfa05` | **应发数量** | 齐套需求量（主要口径） |
| `sfa06` | 已发数量 | |
| `sfa061` | 已领数量 | |
| `sfa062` | 超领数量 | |
| `sfa07` | 欠料数量 | 参考 |
| `sfa25` | **未备料量** | 齐套缺口参考口径（备选） |
| `sfa30/31` | 指定仓库/储位 | 库存查询过滤 |
| `sfaacti` | 资料有效码 | |

### 2.3 库存资料明细档 `img_file`
| 字段 | 含义 | 用途 |
|---|---|---|
| `img01` | 料件编号 | |
| `img02` | 仓库编号 | |
| `img03` | 储位 | |
| `img04` | 批号 | |
| `img10` | **库存数量** | 可用量基础 |
| `img23` | 是否为可用仓储 | 过滤（建议） |
| `img24` | 是否为 MRP 可用仓储 | 备选口径 |
| `img19` | 库存等级 | 可能需过滤不良品 |

### 2.4 料件资料主档 `ima_file`
| 字段 | 含义 | 用途 |
|---|---|---|
| `ima01` | 料件编号 | |
| `ima02` | 品名 | 展示 |
| `ima25` | 库存单位 | 单位校验 |
| `ima26` | MPS/MRP 可用库存数量 | 备选口径（聚合值） |
| `ima262` | **库存可用数量** | 备选口径（聚合值） |
| `ima27` | 安全库存量 | 可选扣减口径 |

## 3. 齐套检查逻辑（建议 M1 口径）

```
1) 取工单：sfb01 = :workOrderNo AND sfbacti 有效
   - 校验：工单存在；sfb04 ∈ 可检查状态；sfb23 备料档已产生；sfb08 > 0
2) 取备料：SELECT sfa03, sfa05, sfa25, sfa30 FROM sfa_file
          WHERE sfa01 = :workOrderNo AND sfaacti 有效
   - 过滤：应发数量 > 0（无需求可不参与）
3) 取可用库存：对每个 sfa03：
   SELECT COALESCE(SUM(img10),0) FROM img_file
   WHERE img01 = :料件 AND img23 = 'Y'
     AND (指定仓库为空 OR img02 = sfa30)
   （**Human 2026-11-25 确认**：不扣安全库存 ima27、不限定 MRP 仓 img24；仅 img23='Y' 可用仓）
4) 齐套判定：对每个料件 short = max(0, 需求 - 可用)
   - 全部 short = 0 → KITTED（齐套）
   - 任一 short > 0 → SHORTAGE（缺料，输出缺料清单）
5) 齐套 → 变更工单状态（写操作）：
   - **目标状态 `sfb04='4'`（已发料）——Human 2026-11-25 确认**
   - 前置：PDP/PEP 授权 + 审批策略（若策略要求）；写接口以 ERP 实际能力为准（直接改状态或等价"发料/发放"业务动作）
   - 写操作幂等：同工单同目标状态重复执行 → 返回 unchanged
   - 不齐套 → 不改状态，只返回缺料清单
6) 审计：查询/判定/变更 全部记录（actor、工单、结论、缺料、变更前后状态）
```

## 4. Ontology 设计（M1，供 P0-3/P0-4 使用）

### 4.1 ObjectType
| Object | 关键属性 | 来源 |
|---|---|---|
| `WorkOrder`（生产工单/生产订单） | workOrderNo(sfb01)、type(sfb02)、status(sfb04)、productCode(sfb05)、version(sfb07)、qty(sfb08)、plannedStart(sfb13)、sourceOrderNo(sfb22)、line(sfb102) | sfb_file |
| `WorkOrderMaterial`（工单备料） | workOrderNo、materialCode、requiredQty(sfa05)、issuedQty(sfa06)、unpreparedQty(sfa25)、warehouse(sfa30) | sfa_file |
| `Material`（料件） | materialCode(ima01)、name(ima02)、unit(ima25)、availableQty(ima262) | ima_file |
| `Inventory`（库存明细） | materialCode、warehouse(img02)、location(img03)、lot(img04)、qty(img10)、availableFlag(img23) | img_file |
| `Warehouse`（仓库） | warehouseCode、name（可通过 img02 去重或仓档待补） | img_file（最小） |

### 4.2 Relation
- `WorkOrder` --has_materials(many_to_many via WorkOrderMaterial)--> `Material`
- `WorkOrderMaterial` --belongs_to--> `WorkOrder`；`WorkOrderMaterial` --refers_to--> `Material`
- `Material` --stocked_in--> `Inventory`；`Inventory` --in--> `Warehouse`
- `WorkOrder` --created_from--> `Order`（可选，P1；M1 仅记录 sourceOrderNo）

### 4.3 Action（声明 toolRef，不直接执行）
| Action | toolRef（MCP 工具名） | 说明 |
|---|---|---|
| `query_work_order` | `erp.query_work_order` | 按工单号查工单头 |
| `query_work_order_materials` | `erp.query_work_order_materials` | 查备料行 |
| `query_inventory_availability` | `erp.query_inventory_availability` | 按料件（+仓库）查可用量 |
| `check_kitting` | 组合逻辑（无外部工具，或 `eaagp.check_kitting` 内部工具） | 判定齐套/缺料 |
| `release_work_order` | `erp.update_work_order_status` | 变更工单状态（写，需授权/审批） |

### 4.4 Rule（受控声明式，不允许脚本）
- `kitting_full`: 对每个备料行，`availableQty >= requiredQty`
- `no_shortage`: `sum(shortQty) == 0`
- 状态前置规则：`workOrder.status IN ('1','2','3')`（确认/已发放/已发放已列印 → 允许变更到 4；已是 4 则 unchanged；5 及以后拒绝）

### 4.5 Agent 读取方式（P0-7 前置，task-64 方案 A）

本场景的 Ontology 通过**签名 Manifest `ARTIFACT` 通道**下发并由节点校验落盘，Agent 读取方式为：

1. 治理面构建岗位产物时，RolePackage `assets.ontologies` 非空 → BuildArtifact `dependency_manifest`
   固定 `{assetId, version, compiledDigest, schemaVersion}`，`patch` 追加 `@mfg/ontology-provider` 行
   （参与 `content_digest`；无 ontologies 时 patch/摘要逐字节不变）；
2. 节点装载后落盘到 `<ARTIFACT_ROOT>/<INSTANCE_ID>/ontologies/<assetId>/<version>/ontology.json`
   （canonical JSON，同目录 `entry.json` 记录 digest/size/schemaVersion 等装载事实）；
3. 每次 TaskRun 的 mission prompt 追加**只读 Ontology 索引块**，每条含
   `assetId / version / path / digest / schemaVersion / sourceDigest / compilerVersion / mediaType`；
   `path` 即 `ontology.json` 绝对路径（= loadReport `path`）；
4. Agent 用自带文件读取工具打开 `path`，据块内 `digest`（`sha256(bytes)`）自证内容未被替换；
   `toolRefs` 只是语义绑定声明，**不授予**任何 ERP 工具权限；
5. 工具调用仍走 Tool Gateway/PDP/PEP：`query_work_order`/`query_inventory_availability` 为读，
   `release_work_order`（`erp.update_work_order_status`）为写，必须授权/审批。

边界：索引块只含路径与元数据（不注入 compiled 正文）；缺装载事实、digest/schema 复核失败或与
BuildArtifact 声明不一致的条目不注入（fail-closed）；DSH 尚无 `ctx.ontologies` 宿主注册点，
因此本机制不依赖宿主 provider。真机“Agent 在 DSH 会话内按 path 读取”仍待节点窗口验证（NOT RUN）。


## 5. MCP 工具契约（建议）

| 工具 | 类型 | 输入 | 输出 | 授权 |
|---|---|---|---|---|
| `erp.query_work_order` | 读 | `{workOrderNo}` | 工单头字段 | mkt/session 授权 |
| `erp.query_work_order_materials` | 读 | `{workOrderNo}` | 备料行[] | 同上 |
| `erp.query_inventory_availability` | 读 | `{materialCodes[], warehouse?}` | 每料件可用量 | 同上 |
| `eaagp.check_kitting` | 计算 | `{workOrderNo, requiredLines[]}` | `{kitted, shortages[]}` | 同上（内部） |
| `erp.update_work_order_status` | **写** | `{workOrderNo, targetStatus, reason, idempotencyKey}` | `{changed, fromStatus, toStatus}` | **PDP/PEP + 审批** |

- ERP 接口形态：API → MCP 适配（adapter 负责字段映射、鉴权、超时/重试/限流）
- 写操作必须：幂等键、变更前后状态、审计事件、失败不自动重试（人工介入）

## 6. 真实任务与验收

**任务示例**：
> "对工单 WO20261124001 执行齐套检查；若齐套，将其状态置为**已发料（sfb04=4，可开工）**，并输出结论 JSON。"

**成功标准**：
1. 返回 `{workOrderNo, kitted:true/false, shortages:[{materialCode, requiredQty, availableQty, shortQty}], statusChanged, fromStatus, toStatus}`
2. 齐套时状态确实变更且审计可追溯；不齐套时状态不变
3. 重复执行幂等（同工单同状态不重复变更）
4. 越权（无写权限/无审批）时写操作被拒，且不产生状态变更
5. Ontology 注入的语义与工具返回一致（字段名/单位/状态映射）

**负向用例（P0-3 Validator + P0-7 验收）**：
- 工单不存在 / 无效效码 / 未产生备料档 → 明确错误，不改状态
- 缺料 → kitted=false，状态不变
- 目标状态非法 → 拒绝（白名单）
- 无写权限 → 403，审计记录
- 同幂等键重复 → unchanged

## 7. Q1~Q3 确认结果（v1.0，2026-11-25）

| # | 问题 | 确认结果 |
|---|---|---|
| Q1 | 生产订单 = `sfb_file` 工单？ | **是**（`sfb01`；订单仅 `sfb22` 来源引用） |
| Q2 | "可开工"目标 `sfb04` 值？ | **`'4'`（已发料）** |
| Q3 | 库存可用口径 | **`SUM(img10) WHERE img23='Y'`**（可用仓）；不扣安全库存 ima27、不限定 MRP 仓 img24 |


## 8. 环境与约束（我补充，待你确认）

- ERP 环境：测试环境优先（读写分离；写操作仅测试库）；生产写操作需单独授权
- 账号/接口：ERP 提供的 API 账号（只读 + 写权限分开）；接口形态（REST/DB 视图/MCP 封装）
- 数据范围：仅指定工单与相关料件；不批量导出
- 写操作：默认需要 EAAGP 审批（PDP/PEP + Approval），除非你确认测试环境可免审批
- MES：本场景不使用（仅 ERP）
- 证据：查询 SQL/API 日志、齐套结果、状态变更前后、审计事件

## 9. 对 P0 卡的输入影响

- **P0-3**：Validator 需校验 `WorkOrder`/`WorkOrderMaterial`/`Material`/`Inventory` ObjectType、Relation、Action toolRef（上述 5 个工具）与 Rule 表达式
- **P0-4**：Ontology Manifest Entry 需包含该 ontology + tool 绑定；`session-artifact-content` 扩展 ONTOLOGY 时以本场景做端到端
- **P0-7**：本文件即验收场景基线（确认后升为 v1.0）
