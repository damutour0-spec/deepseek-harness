# P0-3 Ontology Compiler / Validator 场景设计输入（ERP 工单齐套检查）

- 文档状态：**设计输入（P0-3 卡启动前冻结用例基线）**
- 日期：2026-11-24
- 输入：[P0-7 ERP 齐套检查场景 v0.1](./P0-7-ERP齐套检查场景-v0.1.md)、[GP5.1 表结构摘录](./P0-7-ERP表结构摘录-GP51.md)、[P0-1 对象边界与契约冻结](./P0-1-对象边界与契约冻结.md) §4.1、[架构草案](./EAAGP-PHASE2-架构草案-v0.1.md) §5
- 用途：P0-3 必须把本文件的正/负向用例作为验收数据；P0-7 场景为 **DRAFT（Q1~Q3 待 Human 确认）**，本文不把未确认口径写成生产事实
- 约束：只写设计输入；不改代码/迁移/部署；不连接 ERP；不 commit/push

## 0. 结论

1. Ontology M1 的 Validator 以 ERP 齐套检查场景作为**真实语义 fixture**：5 个 ObjectType、5 条 Relation、5 个 Action、2 条 Rule，正向必须全部 PASS，负向必须可定位报错。
2. 场景暴露了 **M1 Rule 表达力缺口**：`sum(shortQty)==0` 这类跨行聚合不能直接用 `Object.property` 二元表达式表达。P0-3 需在两种方案中冻结一种：
   - **推荐 M1-A（派生属性）**：`WorkOrderMaterial.availableQty`/`shortQty` 声明为“派生属性”，由 `eaagp.check_kitting` 计算并在运行上下文提供；Rule 只做逐行/同对象比较（`availableQty >= requiredQty`、`shortQty == 0`）。
   - M1-B（扩展语法）：为 Rule 增加 `scope`/聚合算子（`sum/count/min/max`）；需 ADR，P0-3 工期/语义风险更高。
3. 场景要求的 `refers_to`/`stocked_in`/`in` 关系类型需纳入 Relation type 枚举（已同步到架构草案 §5.3）；不得用自由字符串绕过。
4. 本场景的 **toolRef 校验**需要“Tool 定义/依赖”fixture；P0-3 只校验 Action → Tool 依赖/白名单，不执行 ERP，不接 MCP。
5. Q1（生产订单=工单？）/Q2（目标状态值）/Q3（库存口径）**不阻塞结构校验**；fixture 用可替换字段/枚举/参数占位，不得把候选值写成已确认事实。

## 1. 场景 Ontology fixture（正向基线）

### 1.1 ObjectType（必填属性 + 来源）

| ObjectType | 属性（名称: 类型，必填） | 来源/说明 |
|---|---|---|
| `WorkOrder` | `workOrderNo:string`、`status:enum`、`productCode:string`、`qty:number`、`plannedStart:date?`、`sourceOrderNo:string?`、`line:string?` | `sfb_file` sfb01/sfb04/sfb05/sfb08/sfb13/sfb22/sfb102；Q1：是否等同“生产订单”待确认 |
| `WorkOrderMaterial` | `workOrderNo:string`、`materialCode:string`、`requiredQty:number`、`issuedQty:number?`、`unpreparedQty:number?`、`warehouse:string?`、`availableQty:number?`（派生）、`shortQty:number?`（派生） | `sfa_file` sfa01/sfa03/sfa05/sfa06/sfa25/sfa30；派生属性由 `check_kitting` 计算（M1-A） |
| `Material` | `materialCode:string`、`name:string?`、`unit:string?`、`availableQty:number?` | `ima_file` ima01/ima02/ima25/ima262；聚合口径 Q3 待定 |
| `Inventory` | `materialCode:string`、`warehouse:string`、`location:string?`、`lot:string?`、`qty:number`、`availableFlag:string?` | `img_file` img01/img02/img03/img04/img10/img23；`img23='Y'` 过滤待确认 |
| `Warehouse` | `warehouseCode:string`、`name:string?` | `img02` 去重；仓档待补（M1 最小） |

`WorkOrder.status` 的 enum 候选（ERP sfb04 已知码，Q2 目标值待确认）：
`"1" 确认生产工单`、`"2" 已发放(料表未列印)`、`"3" 已发放(料表已列印)`、`"4" 已发料`、`"5" 在制`、`"6" 完工待FQC`、`"7" 完工入库`、`"8" 结案`。
P0-3 只校验 enum 合法性，不把“可开工”目标写死；P0-4/P0-7 用可配置白名单。

### 1.2 Relation

| id | from | to | type | cardinality | 来源语义 |
|---|---|---|---|---|---|
| `wo_has_materials` | `WorkOrder` | `WorkOrderMaterial` | `has_many` | `one_to_many` | 工单→备料行 |
| `material_belongs_to_wo` | `WorkOrderMaterial` | `WorkOrder` | `belongs_to` | `many_to_one` | 备料行→工单 |
| `material_refers_to_material` | `WorkOrderMaterial` | `Material` | `refers_to` | `many_to_one` | 备料行→料件 |
| `material_stocked_in_inventory` | `Material` | `Inventory` | `stocked_in` | `one_to_many` | 料件→库存明细 |
| `inventory_in_warehouse` | `Inventory` | `Warehouse` | `in` | `many_to_one` | 库存→仓库 |

> 关系类型枚举已扩展到 `refers_to/stocked_in/in`（架构草案 §5.3）；若 P0-3 决定只用通用 `depends_on/related_to`，必须在契约中明确语义映射，不能自由字符串。

### 1.3 Action（toolRef 必须与 Tool 定义/依赖一致）

| Action id | target | toolRef | 读/写 | 输入（最小） | 输出（最小） |
|---|---|---|---|---|---|
| `query_work_order` | `WorkOrder` | `erp.query_work_order` | 读 | `{workOrderNo:string}` | `WorkOrder` |
| `query_work_order_materials` | `WorkOrderMaterial` | `erp.query_work_order_materials` | 读 | `{workOrderNo:string}` | `WorkOrderMaterial[]` |
| `query_inventory_availability` | `Inventory` | `erp.query_inventory_availability` | 读 | `{materialCodes:string[], warehouse?:string}` | `{materialCode,availableQty}[]`（Q3 口径待定） |
| `check_kitting` | `WorkOrderMaterial` | `eaagp.check_kitting` | 内部计算 | `{workOrderNo:string, lines:object[]}` | `{kitted:boolean, shortages:object[], lines:object[]}` |
| `release_work_order` | `WorkOrder` | `erp.update_work_order_status` | **写** | `{workOrderNo:string, targetStatus:string, reason:string, idempotencyKey:string}` | `{changed:boolean, fromStatus, toStatus}` |

### 1.4 Rule

| rule id | 语义 | M1-A 表达式（推荐） | 说明 |
|---|---|---|---|
| `kitting_full` | 每行可用量 ≥ 应发量 | `op:gte, left:WorkOrderMaterial.availableQty, right:WorkOrderMaterial.requiredQty` | `availableQty` 为派生属性（由 `check_kitting` 计算） |
| `no_shortage` | 无缺料 | `op:eq, left:WorkOrderMaterial.shortQty, right:0` | 若需 `sum(shortQty)==0`，走 M1-B 聚合扩展 ADR |

状态前置规则（Q2 待定）不写死在 fixture；P0-4 用 Tool/Policy 白名单参数化，P0-3 可只校验“引用属性存在/类型正确”。

## 2. YAML fixture 骨架（P0-3 正向基线）

> 完整 fixture 放 `governance/test/fixtures/ontology/p0-7-kitting.positive.yaml`（P0-3 实施时创建）；下面是结构要点，正式字段以 P0-3 冻结 JSON Schema 为准。

```yaml
apiVersion: eaagp.io/v1
kind: Ontology
metadata:
  name: erp-kitting
  version: 0.1.0                 # P0-7 场景草案版本；正式生产版本由 P0-7 确认后定
  description: ERP 工单齐套检查语义（鼎捷 GP5.1）
  labels: { domain: manufacturing, source: erp-gp51 }
domain:
  id: manufacturing
  name: 制造业务
objects:
  - id: WorkOrder
    name: 生产工单
    primaryKey: workOrderNo
    properties:
      - { name: workOrderNo, type: string, required: true }
      - { name: status, type: enum, values: ["1","2","3","4","5","6","7","8"] }
      - { name: productCode, type: string, required: true }
      - { name: qty, type: number, required: true }
      - { name: plannedStart, type: date }
      - { name: sourceOrderNo, type: string }
      - { name: line, type: string }
  - id: WorkOrderMaterial
    name: 工单备料
    primaryKey: workOrderNo
    properties:
      - { name: workOrderNo, type: string, required: true }
      - { name: materialCode, type: string, required: true }
      - { name: requiredQty, type: number, required: true }
      - { name: issuedQty, type: number }
      - { name: unpreparedQty, type: number }
      - { name: warehouse, type: string }
      - { name: availableQty, type: number }   # 派生（check_kitting）
      - { name: shortQty, type: number }       # 派生（check_kitting）
  - id: Material
    name: 料件
    primaryKey: materialCode
    properties:
      - { name: materialCode, type: string, required: true }
      - { name: name, type: string }
      - { name: unit, type: string }
      - { name: availableQty, type: number }
  - id: Inventory
    name: 库存明细
    primaryKey: materialCode
    properties:
      - { name: materialCode, type: string, required: true }
      - { name: warehouse, type: string, required: true }
      - { name: location, type: string }
      - { name: lot, type: string }
      - { name: qty, type: number, required: true }
      - { name: availableFlag, type: string }
  - id: Warehouse
    name: 仓库
    primaryKey: warehouseCode
    properties:
      - { name: warehouseCode, type: string, required: true }
      - { name: name, type: string }
relations:
  - { id: wo_has_materials, from: WorkOrder, to: WorkOrderMaterial, type: has_many, cardinality: one_to_many }
  - { id: material_belongs_to_wo, from: WorkOrderMaterial, to: WorkOrder, type: belongs_to, cardinality: many_to_one }
  - { id: material_refers_to_material, from: WorkOrderMaterial, to: Material, type: refers_to, cardinality: many_to_one }
  - { id: material_stocked_in_inventory, from: Material, to: Inventory, type: stocked_in, cardinality: one_to_many }
  - { id: inventory_in_warehouse, from: Inventory, to: Warehouse, type: in, cardinality: many_to_one }
actions:
  - id: query_work_order
    name: 查询工单
    target: WorkOrder
    toolRef: erp.query_work_order
    input: { workOrderNo: string }
    output: [WorkOrder]
  - id: query_work_order_materials
    name: 查询备料
    target: WorkOrderMaterial
    toolRef: erp.query_work_order_materials
    input: { workOrderNo: string }
    output: [WorkOrderMaterial]
  - id: query_inventory_availability
    name: 查询可用库存
    target: Inventory
    toolRef: erp.query_inventory_availability
    input: { materialCodes: array, warehouse: string }
    output: [Inventory]
  - id: check_kitting
    name: 齐套判定
    target: WorkOrderMaterial
    toolRef: eaagp.check_kitting
    input: { workOrderNo: string }
    output: [WorkOrderMaterial]
  - id: release_work_order
    name: 变更工单状态
    target: WorkOrder
    toolRef: erp.update_work_order_status
    input: { workOrderNo: string, targetStatus: string, reason: string, idempotencyKey: string }
    output: [WorkOrder]
rules:
  - id: kitting_full
    name: 每行可用量满足应发
    expression: { op: gte, left: WorkOrderMaterial.availableQty, right: WorkOrderMaterial.requiredQty }
  - id: no_shortage
    name: 无缺料
    expression: { op: eq, left: WorkOrderMaterial.shortQty, right: 0 }
```

> 注：`input`/`output` 的具体 JSON 表达式形式以 P0-3 冻结 schema 为准；若 schema 不允许 `array` 这类简写，fixture 改为 JSON Schema 片段。`WorkOrderMaterial.primaryKey` 在真实 ERP 是复合键（工单+料件），M1 用 `workOrderNo+materialCode` 复合主键需在 P0-3 schema 中支持或声明为业务键。

## 3. Validator 用例矩阵（P0-3 验收）

### 3.1 正向用例

| # | Fixture | 期望 |
|---|---|---|
| P-01 | `p0-7-kitting.positive.yaml`（上文完整） | L1 Schema PASS；L2 Semantic PASS（5 Object/5 Relation/5 Action/2 Rule）；L3 Dependency PASS（5 toolRef 均绑定 Tool 依赖）；L4 READY_FOR_BUILD PASS |
| P-02 | 同 P-01，Tool 依赖使用精确 versionId | L3 PASS，closure 含 5 个 Tool AssetVersion |
| P-03 | 同 P-01，重复编译 | `sourceDigest`/`compiledDigest` 稳定；同输入同输出 |
| P-04 | 同 P-01，仅改 `metadata.version` | compiledDigest 必变；sourceDigest 必变 |
| P-05 | 同 P-01，未使用 `WorkOrder` 的 `sourceOrderNo` | 仍 PASS（可选属性） |

### 3.2 负向用例

| # | 变异 | 期望阶段/错误码（稳定） | 备注 |
|---|---|---|---|
| N-01 | `toolRef: erp-unknown`（格式非法） | L2 `ONT_TOOL_REF_INVALID` / 字段路径 `/actions/<i>/toolRef` | 不得静默通过 |
| N-02 | `toolRef: erp.unknown_tool`（合法格式但无 Tool 依赖） | L3 `ONT_TOOL_REF_UNBOUND` | Action 声明≠授权，但必须可追溯绑定 |
| N-03 | `Rule kitting_full` 引用 `WorkOrderMaterial.availableQtyX` | L2 `ONT_PROPERTY_REF_UNRESOLVED` / 路径 `/rules/0/expression/left` | Rule 引用不存在属性 |
| N-04 | `Rule no_shortage` 使用 `sum(shortQty)` 但 P0-3 未启用聚合 | L2 `ONT_RULE_OPERATOR_UNSUPPORTED` | 逼出 M1-A/M1-B 决策；推荐 M1-A |
| N-05 | Relation `from: WorkOrderX`（不存在） | L2 `ONT_RELATION_ENDPOINT_UNRESOLVED` | from/to 不存在 |
| N-06 | Relation `to: MaterialX`（不存在） | 同上 | 端点双向校验 |
| N-07 | 两个 Object 同名 id | L2 `ONT_DUPLICATE_OBJECT_ID` | 全局唯一 |
| N-08 | `WorkOrder.status` enum 加入非法值（如 `"99"`） | L2 `ONT_ENUM_VALUE_INVALID` | 若 enum 允许自由值则需说明 |
| N-09 | `Action.target: WorkOrderX` | L2 `ONT_ACTION_TARGET_UNRESOLVED` | target 必须存在 |
| N-10 | Ontology import 指向另一租户的 Tool/Ontology | L3 `ONT_CROSS_TENANT_DEPENDENCY` | 默认拒绝；显式治理契约另议 |
| N-11 | Tool 依赖 versionId 非精确（latest） | L3 `ONT_EXACT_DEPENDENCY_REQUIRED` | 与 AST 精确版本一致 |
| N-12 | 循环依赖（Ontology A imports B、B imports A） | L3 `ONT_DEPENDENCY_CYCLE` | 复用一期环检测 |
| N-13 | `release_work_order` 未绑定写 Tool 依赖 | L3 `ONT_TOOL_REF_UNBOUND` | 写工具同样要绑定；授权另在 PDP/PEP |

> 错误码为 P0-3 建议命名；实施时须与 P0-1 §13 约定一致（域内新错误码，不改 `TARGET_ERROR_CODES`），并登记 `docs/contracts/phase2-asset-type-registry.md`/ontology 契约。

## 4. P0-3 实现边界（不得跨卡）

| 可做 | 不做 |
|---|---|
| YAML parser/normalizer、JSON Schema、四层 Validator、source/compiled digest、fixture/负向测试、稳定诊断码 | 不接 ERP/MCP、不执行 Action/Rule、不写 `asset_version`/Manifest/节点/UI |
| 支持 `refers_to/stocked_in/in` 关系枚举（契约同步） | 不扩展图数据库/推理引擎；不引入任意脚本 |
| M1-A 派生属性语义（`availableQty/shortQty`） | 不在 P0-3 实现 `check_kitting` 运行时计算（属于 Tool/adapter/P0-7） |
| ToolRef 校验用 fixture Tool 定义/依赖 | 不把 Tool 绑定当授权；不验证 ERP 凭证 |

## 5. 验收命令建议

```text
node --import tsx --test test/ontology-*.test.mjs
# 或项目既定 ontology compiler 测试入口；以 P0-3 Task Order 为准
```

证据：

- 正向 fixture 的四层 PASS 报告（含 digest 向量）。
- 负向 N-01~N-13 每条的实际诊断码/路径（失败用例表）。
- 同输入重复编译 digest 稳定；改字段 digest 变化。
- 与 P0-7 场景 §4 对象/关系/动作/Rule 的逐条对照（本文 §1）。

## 6. Q1~Q3 对 P0-3 的影响

| # | 待确认 | P0-3 处理 |
|---|---|---|
| Q1 生产订单=工单？ | fixture 以 `WorkOrder(sfb)` 为主；若另有 `Order` 父对象，P0-3 需增加 ObjectType/Relation（不阻塞当前结构校验） |
| Q2 目标状态值？ | P0-3 不写死；`status` enum 用已知 sfb04 码，`release_work_order` 目标值由 P0-4/P0-7 白名单配置；Rule 前置不在此卡 |
| Q3 库存可用口径？ | P0-3 不执行 ERP；`query_inventory_availability` 的输入/输出约定可先按场景建议；实际 SUM/扣减在 P0-4/adapter/P0-7 验证 |

## 7. NOT RUN / 边界

- 未连接 ERP、未调用 MCP、未执行 `update_work_order_status`；场景 Q1~Q3 未确认。
- 未实现 P0-3 code；未创建 fixture 文件；未改 JSON Schema 正式文件（P0-3 实施时落地）。
- 未改 P0-1/P0-2 语义；未 commit/push。
