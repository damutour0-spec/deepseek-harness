# P0-3 Ontology Compiler / Validator 契约（`eaagp.ontology/v1`）

- 状态：**P0-3 实施契约（新增域内错误码/compiled JSON/digest/API）**；不改变 P0-2 已冻结契约
- 日期：2026-11-24
- 负责卡：`EAAGP-PHASE2-P0` / P0-3
- 输入（FROZEN）：
  - [P0-3 Validator 场景输入](../planning/P0-3-Ontology-Validator-场景输入.md)（P-01~P-05 / N-01~N-13）
  - [架构草案 §5.2~§5.6](../planning/EAAGP-PHASE2-架构草案-v0.1.md)
  - [P0-4 交付设计输入](../planning/P0-4-Ontology-交付设计输入.md)
  - [P0-1 对象边界与契约冻结](../planning/P0-1-对象边界与契约冻结.md)（Type Definition / §13 错误码登记裁定）
- 决策：**Rule 表达力走 M1-A 派生属性**（`availableQty`/`shortQty` 由 `eaagp.check_kitting` 计算，Ontology 只声明），不扩展聚合语法（Manager 裁定）。
- 正式 JSON Schema：[ontology-schema-v1.json](./ontology-schema-v1.json)（与 `governance/src/ontology-schema.ts` 常量逐字节一致，测试防漂移）。

---

## 1. 范围与非目标

**本契约覆盖**：

1. Ontology YAML 六类结构与可选 `dependencies` 声明；
2. JSON Schema（`eaagp.ontology/v1`）与 L1 结构校验；
3. Compiler 流水线、规范化（Normalizer）、compiled JSON 形状、双 digest；
4. 四层 Validator：`SCHEMA_VALID` / `SEMANTIC_VALID` / `DEPENDENCY_VALID` / `READY_FOR_BUILD`；
5. 稳定 diagnostics（code/path/message/severity/stage）与域内错误码；
6. 最小 API：校验/编译/保存草稿/编译草稿/读取 compiled JSON；
7. M1-A 派生属性与 ToolRef 绑定语义。

**明确不做**（P0-4/P0-5/P0-6/P0-7）：

- 不接 ERP/MCP、不执行 Action/Rule、不查询业务数据；
- 不写 `asset_version`/`ontology_spec`/`asset_artifact`/Manifest/Release/节点/UI；
- 不实现冻结（freeze）接口；不新增 PDP/PEP；不改变 `TARGET_ERROR_CODES` 语义；
- 不引入第三方 YAML/JSON Schema 依赖（依赖评审另立卡）。

---

## 2. YAML 规范

### 2.1 顶层结构（六类 + dependencies）

```yaml
apiVersion: eaagp.io/v1          # 必填；固定
kind: Ontology                   # 必填；固定
metadata:                        # 必填
  name: erp-kitting              # ^[a-z][a-z0-9-]{1,62}$
  version: 0.1.0                 # 严格 semver（YAML 中请保留引号以外的三段式）
  description: ...               # 可选，<=2000
  labels: { domain: manufacturing, source: erp-gp51 }   # 可选，string→string
domain:                          # 必填；一个 Ontology 一个 domain
  id: manufacturing              # ^[a-z][a-z0-9-]{1,62}$
  name: 制造业务
objects: [...]                   # 必填；>=1
relations: [...]                 # 可选
actions: [...]                   # 可选
rules: [...]                     # 可选
dependencies:                    # 可选（L3 输入；P0-4 也可从 AssetVersion deps 提供）
  tenantId: tenant-a
  tools: [...]
  ontologies: [...]
```

### 2.2 ObjectType / Property

| 字段 | 规则 |
|---|---|
| `objects[].id` | PascalCase `^[A-Z][A-Za-z0-9]*$`；全局唯一 |
| `objects[].name` | 非空，<=200 |
| `objects[].primaryKey` | 字符串，或复合键字符串数组（`minItems: 2`）；每个字段必须是已声明且 `required: true` 的属性 |
| `objects[].properties[]` | >=1、<=200；`name` 小驼峰 `^[a-z][A-Za-z0-9]*$`，同一对象内唯一 |
| `properties[].type` | `string/integer/number/boolean/date/datetime/enum/reference` |
| `properties[].required` | 可选；Normalizer 补默认 `false` |
| `properties[].values` | `type=enum` 时必填、非空、元素为非空字符串且唯一（见 §8 N-08） |
| `properties[].reference` | `type=reference` 时必填，且解析到已声明 ObjectType |
| `properties[].derived` / `derivedBy` | M1-A 派生属性；见 §10 |
| 约束 | `minimum/maximum/pattern` 可选（M1 只保留，不在本卡执行数据校验） |

> 场景中 `WorkOrderMaterial` 的真实 ERP 复合主键（工单+料件）可在 M1 用
> `primaryKey: [workOrderNo, materialCode]` 声明；正向 fixture 仍按 P0-3 场景骨架使用单键。

### 2.3 Relation

| 字段 | 规则 |
|---|---|
| `id` | snake_case `^[a-z][a-z0-9_]{1,62}$`；唯一 |
| `from` / `to` | 必须是已声明 ObjectType id（双向校验） |
| `type` | `belongs_to/has_many/has_one/depends_on/related_to/refers_to/stocked_in/in` |
| `cardinality` | `one_to_one/one_to_many/many_to_one/many_to_many` |

`refers_to/stocked_in/in` 是 P0-3 新增到枚举的语义关系（ERP 齐套场景要求），不是自由字符串。

### 2.4 Action

| 字段 | 规则 |
|---|---|
| `id` | snake_case；唯一 |
| `name` | 非空 |
| `target` | 必须解析到已声明 ObjectType |
| `toolRef` | 稳定逻辑名 `^[a-z][a-z0-9]*(\.[a-z0-9_-]+)+$`（L2 校验，码 `ONT_TOOL_REF_INVALID`，见 §7） |
| `input` | 可选对象（声明性；M1 不执行） |
| `output` | 可选字符串数组；元素可为 ObjectType、primitive、`<ObjectType>[]` / `primitive[]` |

**Action 声明 ≠ 授权**：P0-3 只校验 ToolRef 格式/绑定/白名单；调用仍必须经 Tool Gateway + PDP/PEP（P0-4/P0-7）。

### 2.5 Rule（受控声明式表达式）

```yaml
- id: kitting_full
  name: 每行可用量满足应发
  severity: error                 # error|warning；默认 error
  expression:
    op: gte
    left: WorkOrderMaterial.availableQty
    right: WorkOrderMaterial.requiredQty
```

- `op` 白名单：`eq/neq/gt/gte/lt/lte/in/between/and/or/not`；
- `left/right` 操作数：
  - 字符串匹配 `ObjectType.property` → 属性引用（必须存在，类型参与检查）；
  - 其他字符串/数字/布尔 → 字面量；
  - `and/or` 使用 `operands: [Expr,...]`；`not` 使用 `operand: Expr`；
  - `in/between` 的 `right` 必须是数组字面量；
- 禁止函数/聚合/脚本：`sum(...)` 等字符串、嵌套 `{op: sum}` 均为 `ONT_RULE_OPERATOR_UNSUPPORTED`；
- 未知键（如 `scope`）为 `ONT_RULE_EXPRESSION_INVALID`；
- 类型不兼容（number vs string 等）为 `ONT_RULE_TYPE_MISMATCH`。

### 2.6 dependencies（L3 输入，不进入 compiled JSON）

```yaml
dependencies:
  tenantId: tenant-a
  tools:
    - toolRef: erp.query_work_order
      assetId: tool.erp.query_work_order
      versionId: assetv_erp_query_work_order_20261124   # 必须精确；禁止 latest/stable
      tenantId: tenant-a
  ontologies:
    - assetId: ontology.base
      versionId: assetv_base_20261124
      tenantId: tenant-a
      imports: [ontology.other]                          # 用于环检测（可选，快照可补充）
```

- 精确 versionId 规则：`^assetv[._-][A-Za-z0-9][A-Za-z0-9._-]{2,127}$`；`latest/stable/current/head/main/*/any/空` 拒绝；
- 跨租户默认拒绝（`ONT_CROSS_TENANT_DEPENDENCY`）；需要显式治理契约另议；
- 依赖快照也可由 API/AssetVersion deps 提供（`dependencySnapshot`）；**不影响 compiled JSON/digest**。

### 2.7 YAML 子集（bounded subset，fail-closed）

`governance/package.json` 当前没有 YAML 依赖，P0-3 允许改动范围不含 `package.json`/锁文件；因此本卡实现并冻结以下**有界子集**（`governance/src/ontology-yaml.ts`）：

**支持**：

- UTF-8（可含 BOM；sourceDigest 记录原始字节），单文档，可选 `---`、`...`；
- `#` 注释（引号外，行首或前导空白后）；
- 块映射（空格缩进）、块序列 `- `、序列内紧凑映射/序列；
- 流映射 `{k: v}`、流序列 `[a, b]`、可嵌套，可带单/双引号；
- 单引号 `''` 转义；双引号常用转义（`\n \t \r \\ \" \/ \uXXXX \xXX`）；
- 字面/折叠块标量 `|`、`|-`、`|+`、`>`、`>-`、`>+`；
- 标量：`null/~/true/false`、安全整数、浮点、字符串（不做 YAML 1.1 时间戳/是/否隐式转换）。

**明确拒绝**（`ONT_YAML_UNSUPPORTED`）：

- 锚点/别名/标签（`&`/`*`/`!`）、指令（`%`）、显式 key（`? `）、多文档、`---` 后内联内容；
- tab 缩进、重复 key、未闭合引号/流集合、非法转义。

> 依赖评审通过后，可在后续卡把 `parseOntologyYaml` 替换为维护良好的 `yaml` 包，但必须保持本契约的 JSON 结构与 sourceDigest 语义。

---

## 3. JSON Schema 与 L1 校验

- 正式文件：`docs/contracts/ontology-schema-v1.json`（Draft 2020-12，`$id=eaagp.ontology/v1`）；
- L1 实现：`governance/src/ontology-schema.ts`（无第三方依赖）；
- 支持关键字：`type/const/enum/required/properties/additionalProperties/items/minItems/maxItems/minLength/maxLength/minProperties/pattern/minimum/maximum/oneOf/anyOf/allOf`（契约测试断言未使用其他关键字）；
- 失败码统一 `ONT_SCHEMA_INVALID`，path 为 JSON Pointer；
- **刻意留给 L2 的两处**（保证 P0-3 场景稳定错误码）：
  - `actions[].toolRef` 的格式 → `ONT_TOOL_REF_INVALID`（N-01）；
  - `properties[].values[]` 的元素类型/唯一性 → `ONT_ENUM_VALUE_INVALID`（N-08）。

### 3.1 与 P0-2 Registry 的关系

- P0-2 迁移种子的 `asset_type_schema`（`eaagp.ontology/v1`）仍是**结构骨架**（`x-p02-skeleton`），P0-3 **不覆盖**；
- P0-3 API 通过 `assertAssetTypeRegistered('ontology')` + `resolveTypeSchemaVersion('ontology','eaagp.ontology/v1')` 复用 P0-2 的**注册状态与 limits**（sourceBytes=524288 / compiledBytes=1048576 / maxObjects=500 / maxRules=200）；
- P0-3 的正式 JSON Schema 随本契约文件与代码常量发布；P0-4 若要把正式 schema 写入 Registry，必须新增 schemaVersion 或走受控迁移（不得覆盖已注册版本）。
- **P0-2 校验入口已接入本卡（C1 / QA F-01）**：`POST /api/v1/asset-types/:code/validate` 对 `code='ontology'`
  不再使用骨架 `structuralValidate`，而是调用 `compileOntology` 产出四层报告 + `ONT_*` diagnostics；
  其他类型（`tool`/`knowledge`/`skill`）仍为结构骨架，响应显式携带 `skeleton:true`。
  P0-2 的响应字段（`code`/`schemaVersion`/`validatorId`/`valid`/`diagnostics`/`contentDigest`）与 HTTP 形状保持不变，
  `report`/`layers`/`readyForBuild`/`compiledDigest`/`firstError` 等为 additive 字段。

---

## 4. Compiler 流水线

```text
Source YAML (UTF-8 bytes)                               // SoT
  └─ L0 YAML Parser（bounded subset，语法诊断）
      └─ L1 JSON Schema（结构/类型/必填/额外字段/范围）
          └─ L2 Semantic（引用/唯一性/枚举/表达式/派生属性）
              └─ Normalizer（默认值 + 按 id 排序 + 只保留契约字段）
                  └─ Compiled JSON (canonical)
                      ├─ sourceDigest   = sha256(raw UTF-8 bytes)
                      └─ compiledDigest = sha256(canonicalJson(compiled))
                          └─ L3 Dependency（ToolRef 绑定/精确版本/租户/环）
                              └─ L4 READY_FOR_BUILD（大小/计数/digest 自洽）
```

**确定性规则**：

- 同一 source + compilerVersion 必须生成同一 compiled JSON/compiledDigest；编译器不读时钟、环境、随机数、外部系统；
- Normalizer：`objects/relations/actions/rules` 按 `id` 排序；`property.required` 默认 `false`；`rule.severity` 默认 `error`；只保留 Schema 允许字段；
- `sourceDigest` 覆盖原始字节（含格式/注释/顺序）；`compiledDigest` 覆盖规范化内容（语义等价输入可同 digest）；
- 失败不产生可冻结版本；分层报告保留所有 ERROR 诊断（含 path），调用方可 fail-closed。

---

## 5. Compiled JSON 形状

Compiled JSON **只包含语义内容**，不含 `compilerVersion`/digest/依赖精确版本（后者属于 AssetVersion deps/RolePackage，P0-4）：

```json
{
  "apiVersion": "eaagp.io/v1",
  "kind": "Ontology",
  "schemaVersion": "eaagp.ontology/v1",
  "metadata": { "name": "erp-kitting", "version": "0.1.0", "description": "...", "labels": { "...": "..." } },
  "domain": { "id": "manufacturing", "name": "制造业务" },
  "objects": [
    {
      "id": "WorkOrderMaterial",
      "name": "工单备料",
      "primaryKey": "workOrderNo",
      "description": "...",
      "properties": [
        { "name": "availableQty", "type": "number", "required": false, "derived": true, "derivedBy": "eaagp.check_kitting", "description": "..." }
      ]
    }
  ],
  "relations": [ { "id": "wo_has_materials", "from": "WorkOrder", "to": "WorkOrderMaterial", "type": "has_many", "cardinality": "one_to_many" } ],
  "actions": [
    { "id": "query_work_order", "name": "查询工单", "target": "WorkOrder", "toolRef": "erp.query_work_order", "input": { "workOrderNo": "string" }, "output": ["WorkOrder"] }
  ],
  "rules": [
    { "id": "kitting_full", "name": "每行可用量满足应发", "severity": "error",
      "expression": { "op": "gte", "left": "WorkOrderMaterial.availableQty", "right": "WorkOrderMaterial.requiredQty" } }
  ],
  "counts": { "objects": 5, "properties": 27, "relations": 5, "actions": 5, "rules": 2 },
  "toolRefs": ["eaagp.check_kitting", "erp.query_inventory_availability", "erp.query_work_order", "erp.query_work_order_materials", "erp.update_work_order_status"]
}
```

- 数组按 id 排序；对象字段顺序不参与 digest（canonical JSON 递归排序 key）；
- `toolRefs` 是 Action.toolRef 的排序去重集合，供 P0-4 `ONTOLOGY` Entry metadata 使用；**不是授权**；
- 顶层 `metadata` 只保留 `name/version/description/labels`；`domain` 只保留 `id/name`。

---

## 6. Digest 规则

| 名称 | 计算 | 用途 |
|---|---|---|
| `sourceDigest` | `sha256:` + SHA-256(原始 YAML UTF-8 字节) | 来源审计/可追溯 |
| `compiledDigest` | `sha256:` + SHA-256(canonicalJson(compiled)) | 交付内容身份（Manifest/节点校验） |
| `contentDigest` | **等于** `compiledDigest` | AssetVersion `content_digest`（P0-4 冻结时写入） |

- `canonicalJson` 复用 `governance/src/compiler.ts`：递归按 key 排序、数组保持顺序、`undefined` 省略；
- **compilerVersion 不进入 compiled JSON/digest**：记录在分层报告、`ontology_spec` 描述符、`asset_version.compiler_version`（P0-4）；升级编译器不得改变“相同内容”的 compiledDigest；
- 节点/消费者校验字节时，应以 canonical JSON 字节计算 SHA-256，与 `compiledDigest` 相等（P0-4 ARTIFACT 契约）。

**测试向量（P-01 fixture，2026-11-24）**：

```text
sourceDigest   = sha256:0236aea824e96bd9847b322f43d843bd853849fae3a7ffe32b0fae95c2d7225a
compiledDigest = sha256:e7c617d95f522541ae774c5e5e9a5841ceb33501ad3a4eabaf372620c4f60017
contentDigest  = compiledDigest
compilerVersion= ontology-compiler/0.1.0
counts         = objects 5 / properties 27 / relations 5 / actions 5 / rules 2
```

> 该向量由测试 `ontology-compiler.test.mjs` 独立复算校验；替换 fixture 时必须同步更新契约。

---

## 7. 域内错误码（登记）

依据 P0-1 §13：**允许新增域内错误码；不改既有 `TARGET_ERROR_CODES` 语义；须登记契约**。本表为 P0-3 登记结果（全部为新码，不进入 `TARGET_ERROR_CODES`）。

| 阶段 | 码 | HTTP | 触发/路径 |
|---|---|---|---|
| SCHEMA (L0) | `ONT_YAML_INVALID` | 422 | YAML 语法错误；diagnostic 带 line/column；path `/` |
| SCHEMA (L0) | `ONT_YAML_UNSUPPORTED` | 422 | 锚点/别名/标签/指令/多文档/tab 缩进等不支持构造 |
| SCHEMA (L0) | `ONT_SOURCE_ENCODING_INVALID` | 422 | 非字符串 source、NUL、孤立代理项 |
| SCHEMA (L0) | `ONT_SOURCE_TOO_LARGE` | 422 | source 字节 > 524288（Registry limits 可下调） |
| SCHEMA (L1) | `ONT_SCHEMA_INVALID` | 422 | JSON Schema 结构/类型/必填/额外字段/范围失败；path 为 JSON Pointer |
| SEMANTIC (L2) | `ONT_DUPLICATE_OBJECT_ID` | 422 | 重复对象 id；N-07 |
| SEMANTIC | `ONT_DUPLICATE_RELATION_ID` / `ONT_DUPLICATE_ACTION_ID` / `ONT_DUPLICATE_RULE_ID` / `ONT_DUPLICATE_PROPERTY` | 422 | 同类 id/属性重复 |
| SEMANTIC | `ONT_PRIMARY_KEY_INVALID` | 422 | primaryKey 未声明/未 required/复合键非法 |
| SEMANTIC | `ONT_ENUM_VALUE_INVALID` | 422 | enum 缺 values/值非字符串/空/重复；N-08 |
| SEMANTIC | `ONT_REFERENCE_UNRESOLVED` | 422 | `reference` 指向不存在对象 |
| SEMANTIC | `ONT_RELATION_ENDPOINT_UNRESOLVED` | 422 | from/to 不存在；N-05/N-06 |
| SEMANTIC | `ONT_ACTION_TARGET_UNRESOLVED` | 422 | Action.target 不存在；N-09 |
| SEMANTIC | `ONT_ACTION_IO_INVALID` | 422 | Action.output 引用未知对象/primitive |
| SEMANTIC | `ONT_TOOL_REF_INVALID` | 422 | toolRef 格式非法；N-01 |
| SEMANTIC | `ONT_PROPERTY_REF_UNRESOLVED` | 422 | Rule 引用不存在属性；N-03 |
| SEMANTIC | `ONT_RULE_OPERATOR_UNSUPPORTED` | 422 | 聚合/函数/未知 op；N-04 |
| SEMANTIC | `ONT_RULE_EXPRESSION_INVALID` | 422 | 表达式形状/未知键/数组右值非法 |
| SEMANTIC | `ONT_RULE_TYPE_MISMATCH` | 422 | 操作数类型不兼容 |
| SEMANTIC | `ONT_DERIVED_PROPERTY_INVALID` | 422 | M1-A 派生属性声明/来源非法 |
| DEPENDENCY (L3) | `ONT_DEPENDENCY_INVALID` | 422 | 依赖声明结构非法（toolRef 格式/assetId 空） |
| DEPENDENCY | `ONT_TOOL_REF_UNBOUND` | 422 | Action.toolRef 无 Tool 依赖；N-02/N-13 |
| DEPENDENCY | `ONT_TOOL_REF_NOT_ALLOWED` | 422 | 已绑定但不在 M1 白名单 |
| DEPENDENCY | `ONT_EXACT_DEPENDENCY_REQUIRED` | 422 | versionId 非精确；N-11 |
| DEPENDENCY | `ONT_CROSS_TENANT_DEPENDENCY` | 422 | 跨租户依赖；N-10 |
| DEPENDENCY | `ONT_DEPENDENCY_CYCLE` | 422 | Ontology 导入成环；N-12 |
| BUILD (L4) | `ONT_COMPILED_TOO_LARGE` | 422 | compiled 字节 > Registry limits.compiledBytes |
| BUILD | `ONT_COMPILED_DIGEST_MISMATCH` | 422 | digest 自洽失败 |
| BUILD | `ONT_READY_CHECK_FAILED` | 422 | counts 超上限等就绪检查 |
| API | `ONT_ASSET_TYPE_MISMATCH` | 422 | 非 ontology 资产写 ontology 草稿 |
| API | `ONT_ASSET_NOT_FOUND` | 404 | 资产不存在/不可见（预留；当前复用 `ASSET_NOT_FOUND`） |
| API | `ONT_DRAFT_NOT_FOUND` | 404 | 草稿不存在/不属于该资产 |
| API | `ONT_DRAFT_CONFLICT` | 409 | 草稿 id 已存在 |
| API | `ONT_DRAFT_REVISION_REQUIRED` | 422 | 更新草稿缺 revision |
| API | `ONT_DRAFT_REVISION_CONFLICT` | 409 | 乐观锁冲突 |
| API | `ONT_DRAFT_SOURCE_REQUIRED` | 422 | 缺 YAML source / 草稿无 source |
| API | `ONT_DRAFT_SOURCE_TOO_LARGE` | 422 | source 超限（API 预检） |
| API | `ONT_COMPILED_NOT_FOUND` | 404 | 草稿尚未编译 |
| API | `ONT_COMPILE_NOT_READY` | 422 | 未达 READY_FOR_BUILD 的兜底码 |

诊断形状（稳定）：

```json
{ "stage": "SEMANTIC", "code": "ONT_PROPERTY_REF_UNRESOLVED", "path": "/rules/0/expression/left", "message": "...", "severity": "ERROR" }
```

L0 错误额外带 `line`/`column`（1-based）。`stage` 与 P0-2 `TypeDiagnostic` 的四个阶段值兼容。

---

## 8. 四层 Validator 语义

| 层 | 通过标志 | 校验 | 失败后 |
|---|---|---|---|
| L0 语法 | —（计入 SCHEMA 层） | UTF-8/大小/YAML 子集/单文档 | `layers.schema=FAIL`，其余 SKIPPED |
| L1 Schema | `SCHEMA_VALID` | JSON Schema 结构 | 同上 |
| L2 Semantic | `SEMANTIC_VALID` | 引用/唯一/枚举/主键/派生/Rule 表达式类型 | `semantic=FAIL`，dependency/ready SKIPPED |
| L3 Dependency | `DEPENDENCY_VALID` | ToolRef 绑定/精确版本/租户/环/白名单 | `dependency=FAIL`，ready SKIPPED；compiled 仍可返回用于诊断 |
| L4 Ready | `READY_FOR_BUILD` | compiled 字节/计数上限/digest 自洽/content=compiled | `ready=FAIL` |

报告形状（`compileOntology().report`；API `report` 同形）：

```json
{
  "apiVersion": "eaagp.io/v1",
  "kind": "Ontology",
  "schemaVersion": "eaagp.ontology/v1",
  "validatorId": "ontology-compiler-validator/0.1.0",
  "compilerId": "ontology-compiler",
  "compilerVersion": "ontology-compiler/0.1.0",
  "valid": true,
  "readyForBuild": true,
  "layers": { "schema": "PASS", "semantic": "PASS", "dependency": "PASS", "ready": "PASS" },
  "diagnostics": [],
  "counts": { "objects": 5, "properties": 27, "relations": 5, "actions": 5, "rules": 2 },
  "sourceDigest": "sha256:...",
  "compiledDigest": "sha256:...",
  "contentDigest": "sha256:...",
  "toolRefs": ["..."],
  "dependencyClosure": { "toolVersionIds": ["..."], "ontologyVersionIds": [] }
}
```

- `layers` 取值：`PASS` / `FAIL` / `SKIPPED`；
- `valid = 无 severity=ERROR`；`readyForBuild = layers.ready === 'PASS'`；
- 数组下标定位一律使用**源文档顺序**（compile 前），compiled JSON 才按 id 排序；
- L3 失败时 compiled/digest 仍返回（供 UI/调用方定位），但 `readyForBuild=false`，API `/compile` 返回 422。

---

## 9. 依赖与 ToolRef 绑定（L3）

1. **绑定**：每个 Action 的 `toolRef` 必须在 `dependencies.tools`（或依赖快照）中存在同 `toolRef` 条目，否则 `ONT_TOOL_REF_UNBOUND`；写工具（`erp.update_work_order_status`）同样必须绑定（N-13）。
2. **精确版本**：依赖 `versionId` 必须匹配 `^assetv[._-]...`；`latest/stable/current/head/main/*/any` 或空 → `ONT_EXACT_DEPENDENCY_REQUIRED`（N-11）。
3. **租户**：依赖 `tenantId`（缺省继承根 tenant）必须等于调用方权威 tenant → 否则 `ONT_CROSS_TENANT_DEPENDENCY`（N-10）；跨租户默认拒绝，需显式治理契约另议。
4. **环**：`dependencies.ontologies[].imports`（或快照）构成导入图，禁止成环（N-12）；默认根资产 id 为 `ontology.<metadata.name>`，可由 API `assetId` 覆盖。
5. **M1 白名单**：`governance/src/ontology-validator.ts` 的 `ONTOLOGY_M1_TOOL_REF_ALLOWLIST` 固定为：
   `erp.query_work_order`、`erp.query_work_order_materials`、`erp.query_inventory_availability`、`eaagp.check_kitting`、`erp.update_work_order_status`；
   已绑定但不在白名单 → `ONT_TOOL_REF_NOT_ALLOWED`。
6. **绑定 ≠ 授权**：ToolRef 校验只证明“可追溯绑定”；真正调用由 Tool Gateway + PDP/PEP + 审批决定（P0-4/P0-7）。

**闭包**：`dependencyClosure.toolVersionIds` / `ontologyVersionIds` 为精确 versionId 的排序去重集合；P0-4 的 BuildArtifact `dependency_manifest` 必须包含同一闭包。

---

## 10. M1-A 派生属性

Manager 裁定：Rule 表达力走 M1-A，**不扩展聚合语法**。

```yaml
- { name: availableQty, type: number, derived: true, derivedBy: eaagp.check_kitting }
- { name: shortQty, type: number, derived: true, derivedBy: eaagp.check_kitting }
```

约束：

1. `derived: true` 必须声明 `derivedBy`（ToolRef），否则 `ONT_DERIVED_PROPERTY_INVALID`；
2. `derivedBy` 必须是**本 Ontology 已声明 Action 的 toolRef**（`eaagp.check_kitting`），否则同码；
3. 只有 `derivedBy` 而无 `derived: true` 同样拒绝；
4. Rule 引用派生属性是允许的（例：`availableQty >= requiredQty`、`shortQty == 0`）；
5. `sum(shortQty)` 等跨行聚合不在 M1 支持范围：需 M1-B + ADR；
6. P0-3 **不实现** `check_kitting` 运行时计算（属于 Tool/adapter/P0-7），只声明/校验语义。

---

## 11. 最小 API 契约

路由注册：`registerOntologyRoutes(app, pool)` 由 P0-2 的 `registerAssetTypeRegistry` 末尾接入（唯一接入点）。

### 11.1 纯计算（不落库）

| 方法/路径 | 说明 |
|---|---|
| `POST /api/v1/ontologies/validate` | 校验 YAML；返回 `{ valid, readyForBuild, report }`（**始终 200**，失败在 report.diagnostics） |
| `POST /api/v1/asset-types/ontology/validate` | P0-2 校验入口的 ontology 实现（C1/QA F-01）：body `{ content \| value \| source }` 为已解析 document 或 YAML source，走同一 `compileOntology` 四层流水线；成功 200（含 `valid`/`report`/`layers`/`compiledDigest`），失败 **422** `ASSET_TYPE_CONTENT_INVALID` + `error.details`（`valid=false`、`diagnostics`、`firstError`） |
| `POST /api/v1/ontologies/compile` | 编译 YAML；READY 时 200 返回 `{ report, compiled, compiledJson }`；否则 **422** + `error.details.report`/`firstError` |

请求：

```json
{
  "source": "apiVersion: eaagp.io/v1\n...",
  "dependencies": { "tenantId": "tenant-a", "tools": [], "ontologies": [] },
  "assetId": "ontology.erp-kitting",
  "toolRefAllowlist": ["erp.query_work_order"]
}
```

- `source`：必填 YAML 字符串，大小受 Registry `limits.sourceBytes` 约束；
- `dependencies`：可选依赖快照（不影响 compiled JSON/digest）；
- `assetId`：可选根资产 id（环检测）；
- `toolRefAllowlist`：可选覆盖默认 M1 白名单（测试/扩展场景用）；
- 需要已认证会话（全局 `onRequest`）；不要求资产上下文。

422 形状：

```json
{ "error": { "code": "ONT_PROPERTY_REF_UNRESOLVED", "message": "...", "requestId": "...", "details": { "report": { "...": "..." }, "firstError": { "code": "...", "path": "...", "stage": "SEMANTIC", "severity": "ERROR" } } } }
```

### 11.2 草稿（authoring 当前态，不是 AssetVersion）

| 方法/路径 | 权限 | 说明 |
|---|---|---|
| `POST /api/v1/assets/:assetId/ontology-drafts` | EDIT | 保存 YAML source（body `{source, draftId?, dependencies?, message?}`）；返回 `{ draft }` |
| `PUT /api/v1/assets/:assetId/ontology-drafts/:draftId` | EDIT | 更新 source；body 必须带 `revision`（乐观锁）；409 `ONT_DRAFT_REVISION_CONFLICT` |
| `POST /api/v1/assets/:assetId/ontology-drafts/:draftId/compile` | EDIT | 编译草稿；READY 才持久化 compiled JSON/digest，revision+1；相同 digest 重复编译返回 `idempotentReplay:true` 不 bump revision |
| `GET /api/v1/assets/:assetId/ontology-drafts/:draftId` | VIEW | 读取草稿（source + digest/层/诊断；不含 compiled 本体） |
| `GET /api/v1/assets/:assetId/ontology-drafts/:draftId/compiled` | VIEW | 读取 compiled JSON（404 `ONT_COMPILED_NOT_FOUND` 如果未编译） |

- 资产必须是 `asset_type_code='ontology'`（或兼容 `canonical_kind='ontology'`），否则 422 `ONT_ASSET_TYPE_MISMATCH`；
- 权限/租户隔离复用 P0-2 `requireAssetPermission`：无 EDIT → 403 `ASSET_PERMISSION_DENIED`；跨租户 → 404 `ASSET_NOT_FOUND`（不泄露存在性）；
- 拒绝审计由共享 `assetRouteHandler` 写 `asset_audit_event`（action 复用 `ast.draft.create/update`、`ast.asset.read`；本卡不新增 ontology 冻结/发布事件）；
- 草稿存储：既有 `asset_drafts`（P0-2 已加 `asset_type_code/schema_version`），content 形状见 §11.3；**不写 asset_version/artifact**。

### 11.3 草稿 content 形状

```json
{
  "contentVersion": "eaagp.ontology.draft/v1",
  "schemaVersion": "eaagp.ontology/v1",
  "source": { "yaml": "...", "contentType": "application/yaml" },
  "dependencies": { "tenantId": "tenant-a", "tools": [], "ontologies": [] },
  "sourceDigest": "sha256:...",
  "compiled": { "...": "compiled JSON" },
  "compiledDigest": "sha256:...",
  "contentDigest": "sha256:...",
  "compilerVersion": "ontology-compiler/0.1.0",
  "report": { "...": "分层报告（不含 compiled）" },
  "message": null,
  "updatedAt": "2026-11-24T..."
}
```

### 11.4 与 P0-4 的接口

P0-4 freeze adapter 从草稿/编译结果读取：`sourceDigest`、`compiledDigest`、`compilerVersion`、`compiled`（canonical bytes）→
写 `ontology_spec`/`asset_version.content_digest=compiledDigest`/Manifest `ONTOLOGY` Entry。
`metadata.toolRefs[]` 可直接取 compiled `toolRefs` 或 report `toolRefs`。**P0-3 不执行冻结。**

---

## 12. 兼容与约束

- 不修改 `TARGET_ERROR_CODES`、`LEGACY_ERROR_CODE_MAP`（P0-3 全部使用新 `ONT_*` 域内码）；
- 不修改 P0-2 的 `asset_type*` 种子/已注册 schema；不改 `structuralValidate`/`validateAssetTypeContent` 的既有 HTTP 契约与响应字段语义；
  其中 `code='ontology'` 的实现按 P0-3 契约改走真 Compiler/Validator（QA F-01），骨架仅保留给非 ontology 类型并显式 `skeleton:true`；
- 不修改 P0-2 `asset-*` 测试语义；`registerAssetTypeRegistry` 仅新增 ontology 路由注册；
- 旧 OWL Ontology（`eaagp.ontology.owl/v0`）不受影响；M1 只接受 `eaagp.ontology/v1`；
- Rule/Action 仅声明，不执行；Ontology 注入 ≠ 授权。

---

## 13. NOT RUN / 边界（P0-3）

- 未连接 ERP/MCP、未执行任何 ERP 查询/状态变更；P0-7 Q1~Q3 仍待 Human 确认。
- 未实现冻结/Manifest/Release/节点/UI（P0-4/P0-5/P0-6/P0-7）。
- 未写 `ontology` 业务审计事件（冻结/发布审计属 P0-4）；仅复用权限拒绝审计。
- 未引入第三方 YAML/JSON Schema 依赖；YAML 子集见 §2.7。
- 未覆盖：Rule 执行引擎、图数据库/推理、`check_kitting` 运行时计算、ERP 数据口径。

---

## 14. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-24 | P0-3 首次冻结：YAML 子集/Schema/Compiler/四层 Validator/双 digest/域内错误码/最小 API；M1-A 派生属性；P-01~P-05 / N-01~N-13 验收数据 |
| 2026-11-24 | C1 / QA F-01：`POST /api/v1/asset-types/ontology/validate` 接入 P0-3 真 Compiler/Validator（消除“缺 objects/primaryKey 仍 valid=true”的假阳性）；非 ontology 类型保留骨架并显式 `skeleton:true` |
