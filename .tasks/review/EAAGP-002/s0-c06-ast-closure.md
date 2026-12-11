# EAAGP-002 S0：C-06 主合同与 AST 权威依赖闭包契约

- 文档编号：`EAAGP-002-S0-C06-CLOSURE-v1`
- 文档状态：**`SUBMITTED_FOR_ACCEPTANCE`**（不是 accepted，不关闭 C-06，不授权实施、Migration、Task Order 或生产发布）
- 日期：2026-11-17（Asia/Shanghai）
- 执行者：Architect Agent（EAAGP 平台）
- 任务依据：EAAGP-002 S0 契约（C-06 + AST 闭包契约）；Dev 评审 [dev-feasibility-001-003-2026-11-16.md](../EAAGP-004-v2/dev-feasibility-001-003-2026-11-16.md) §4.1／§4.2／§6
- 工作区实测 HEAD：`c2ffc7f`（`docs(deploy): 企业内网非标端口方案（80/443 不可用）`，2026-11-17 17:41 +08）；工作区存在 367 项未提交／未跟踪文件，本文件只新增自身，不清理、不提交
- 设计基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`（2026-11-06）；跨域复审输入执行时间：`2026-11-12T11:06:46+08:00`（[results](../cross-domain-joint-review-results.json) `:3`）
- 工具：项目 Node `C:\Program Files\nodejs\node.exe` = **v24.19.0**（只读 JSON／哈希检查；未使用系统 Node v16）
- 严格边界（本轮已遵守）：**只读设计 + 新增本文件 1 个**；未改生产代码、Migration、任何契约正文、`role-closure-contract.json`、Action 注册表、Task Order、ADR 状态；未 commit／push；未运行会改写共享产物的脚本。

## 0. 结论摘要

1. **C-06 当前不是「未做」，而是「材料已有、消费映射未闭环、验收未在当前输入上重跑」。** `role-closure-contract.json` 已含 7 个 C-06 字段（M-01 PASS），003 的 Principal／Decision 与 001 镜像逐字段一致（M-07／M-08 PASS），4 个闭包 Action 已注册（M-06 PASS）。但 18 项机读检查 **8 PASS／10 FAIL**（§5.1）：字段映射、消费落库、投影类型集、Decision v2、输入哈希新鲜度、生产方归属仍未闭合。
2. **C-06 的唯一权威生产方是 EAAGP-001 资产域服务端**，消费方是 002；003 提供 Principal／Decision／Action。客户端自报闭包、RBR 自行推造 snapshot／ACL／兼容结论一律失败关闭。
3. **最小可开工路径存在，但必须先接受契约。** 接受（S0-C）后 002 可先做**不依赖闭包字段**的 S0 增量（RoleDefinition revision／If-Match／编辑器）；依赖闭包的冻结、`role_package` expand、闭包预览必须等 AST 生产端（G2）就绪（§4.3）。
4. **生产端目前没有实现、也没有切片归属。** `governance/src` 无 `batch-consume-check`／`resolveRoleClosure`；`EAAGP-001/implementation-slices.md` 全文未出现该端点；最接近的 001 S7 只列 `/dependencies`、`/dependency-graph`、`/impact-analyses`（[implementation-slices.md](../EAAGP-001/implementation-slices.md):507-532）。这是跨包排期的真实缺口 G-DEP-01，而不是 002 能自行补的。
5. **本文件只提交接受包，不代替 Manager／001／003／Human 接受。** 结论状态：**`CHANGES_REQUIRED`（契约层）**；按 §1.6 与 §4.2 关闭后，才可把 C-06 记为 `C06-CONTRACT-ACCEPTED`。

### 0.1 待裁定的关键决定（详见 §3.6、§7）

| ID | 决定 | 建议 | 阻断 |
|---|---|---|---|
| D-S0-01 | `role-closure-contract.json` 状态 `proposed → accepted` | Manager 接受本文件 §1／§2 后同步 | S0 全部 |
| D-S0-02 | `resolveRoleClosure` 命名与 HTTP 路径 | 服务函数名 `resolveRoleClosure`；HTTP `POST /api/v1/asset-versions/batch-consume-check`；002 只认此二者 | S0 契约测试 |
| D-S0-03 | versionId 形态（`av_…` 契约 vs 代码 `assetId@version`） | 以代码现状 `assetId@version` 为准，契约示例与正则同步；或明确「旧 ID 兼容映射」并写死 | 闭包节点与冻结绑定 |
| D-S0-04 | Principal 投影范围（5 字段投影 vs 003 12 字段全量） | 003 全量权威；001／002 只保存投影，投影 kind 集必须等于 003 的 6 类 | 闭包请求与审计 |
| D-S0-05 | 评估证据是否进入快照 digest | 新增独立 `evaluationDigest`（不改变 `dependencyDigest` 六输入算法），RBR 双绑定 | 失效规则可执行性 |
| D-S0-06 | `derived` 边是否参与递归 | 建议参与（与 AST-14 参考模型和 001 示例一致），同步修契约文字「只沿 hard 边」 | 闭包节点集 |
| D-S0-07 | 知识快照 ACL 的 Action | `kcx.snapshot.read`；需放宽 `aclDecision.action` 的 `^ast\.` 限制或单独字段承载 | 知识 ACL 证据 |
| D-S0-08 | 生产端实施归属 | 在 001 新增独立「闭包权威」切片，或从 S7 拆出端点与快照表；排在 002 S0 冻结前 | G2 |

### 0.2 标注口径

| 标注 | 含义 |
|---|---|
| **契约已写** | 设计文件有字段、算法或失败语义，但未实施、未验收 |
| **已实现** | 当前工作区代码／表／路由可静态核实 |
| **未实现** | 契约已写、代码与路由均不存在 |
| **缺失** | 契约正文本身未定义，归属未定 |
| **PASS／FAIL** | 仅指本文件 §1.6 的机读检查结果（DESIGN-E0），不指实现、QA 或 Human 验收 |

### 0.3 输入与基线哈希（本节固定本轮事实）

| # | 输入 | SHA-256 | 用途 |
|---|---|---|---|
| I-01 | [EAAGP-001/role-closure-contract.json](../EAAGP-001/role-closure-contract.json) | `e1ee4493305590c107a9396ba8d931efe1ef28f2e4692011d4fccaa7d239a1c5` | 生产方闭包契约（`contractId=eaagp-role-closure-contract-2026-11-09`，`closureSchemaVersion=closure-v1`，`status=proposed`） |
| I-02 | [EAAGP-001/architecture-design-package.md](../EAAGP-001/architecture-design-package.md) §4.8 | `5a9dfa7ee6d1f0197b67df2c5042e70f8f02776621d949dd66c538a4f2579794` | 组包前置检查接口与失败行为 |
| I-03 | [EAAGP-001/data-contracts.schema.json](../EAAGP-001/data-contracts.schema.json) | `1f389888addae847f20d8bda28beec99336487f7acc375cf6fc5d5cbad59e8c8` | `dependencyClosure`／`aclDecision`／Principal／Decision 镜像 |
| I-04 | [EAAGP-001/data-structures.md](../EAAGP-001/data-structures.md) | `995b03496974adae3629bd3ddfc2786a57593c7640b74c66b8e7d8600797006f` | digest／snapshotId 派生与跨对象关系 |
| I-05 | [EAAGP-002/architecture-design-package.md](./architecture-design-package.md) | `60111665769015daeb33ad4908e34c268b4accb2eaa66258a116256a2771b8a8` | 消费方 §4.2／§15.1／§16 |
| I-06 | [EAAGP-002/data-contracts.schema.json](./data-contracts.schema.json) | `47f5749cd9e9cc3a28e5dfb598e2a1023e5fd2e2992306c8f6bb8090037ad45f` | `rolePackage`／`artifactManifest`／`secAuthorizationDecision` |
| I-07 | [EAAGP-002/data-structures.md](./data-structures.md) §2.2 | `4fc508c7dce64b2106e3d9a8ba3abc045c1256ff55b71066e93c30fc1ac3b649` | 消费映射与冻结守卫 |
| I-08 | [EAAGP-003/data-contracts.schema.json](../EAAGP-003/data-contracts.schema.json) | `1910e8302be719ebe422ca6989c7684d6c361ae7e8444ccd5c1b2b830bf6296c` | Principal／Decision／authorizationRequest 唯一机读权威 |
| I-09 | [EAAGP-003/action-registry.json](../EAAGP-003/action-registry.json) | `08a3e70f8635df32edee144b5ffa8c9d2e3bb72517ed2962456f11c7820e758c` | canonical Action 唯一注册表（183 条，`aliases-v2`，`status=proposed`） |
| I-10 | [validation/ast_scenarios.py](../validation/ast_scenarios.py) AST-14／AST-09 | — | C-06 设计参考模型（闭包、自报不信任、失效轮换） |
| I-11 | [validation/rbr_scenarios.py](../validation/rbr_scenarios.py) RBR-13 | — | 消费方并发冻结参考 |
| I-12 | [cross-domain-joint-review.md](../cross-domain-joint-review.md) §3.6／§10 | `ad101596acc08a1b56932dba8516a09246b9b9ebbb475a7ac0a37aa3dd51e320` | C-06 关闭条件与 2026-11-10 PASS 结论 |
| I-13 | [cross-domain-joint-review-results.json](../cross-domain-joint-review-results.json) | — | C-06 结构化结果与输入哈希 |
| I-14 | [dev-feasibility-001-003-2026-11-16.md](../EAAGP-004-v2/dev-feasibility-001-003-2026-11-16.md) | `db21d916fe90a65308d8abc81f13a4774a9e3d3774f18780d883a2944c13f5ec` | 002「0 个切片可开工」结论 |

> I-13 记录的 13 个输入哈希中，**当前有 7 个已漂移**（见 §5.2）。`cross-domain-joint-review.md` §7 明确「任何输入变化都必须重新评估结论和哈希，不得静默沿用本轮结果」；因此 2026-11-10 的 C-06 PASS **不能直接作为当前输入的接受证据**。

---

## 1. C-06 契约（主合同）

### 1.1 定义、权威与边界

**C-06 是跨域设计门禁，不是运行时接口。** 它回答一个问题：**EAAGP-002 能否只凭 EAAGP-001 提供的权威依赖闭包快照，冻结一个可复算、可失效、不可伪造的 RolePackage，并在构建与发布链路上按同一快照 ID 与 digest 对账？**

| 项 | 定义 |
|---|---|
| 门禁 ID | `C-06`（[cross-domain-joint-review.md](../cross-domain-joint-review.md) §3.6） |
| 名称 | 权威依赖闭包与 Artifact digest 对接 |
| 生产方 | EAAGP-001 资产域服务端（唯一计算权威） |
| 消费方 | EAAGP-002 RBR（RolePackage 冻结、ArtifactManifest 绑定）；004／MKT 为下游只读消费者 |
| 安全基础设施 | EAAGP-003：Principal／Decision／Action 注册表／审计；002 不另造 Decision |
| 门禁产物 | 版本化闭包契约 + 消费映射 + 失败语义 + 可复算向量 + 重跑结果 |
| 明确不是 | ①不是 002 本地闭包计算；②不是 003 的审批或授权 Decision；③不是 001 S7 影响分析接口；④不是「字段存在即通过」的文件存在性检查 |

**权威顺序（冲突时）**：003 `data-contracts.schema.json` 的 `$defs.principal`／`$defs.decision`／`authorizationRequest` ＞ 003 `action-registry.json` ＞ 001 `role-closure-contract.json` ＞ 001 `data-contracts.schema.json` 的 `dependencyClosure` ＞ 002 `rolePackage.frozenPayload`。001／002 的同名字段只能是镜像或投影，不能新增第二套语义。

### 1.2 C-06 输入

| ID | 输入 | 最低要求 | 当前状态 |
|---|---|---|---|
| I-C06-01 | 版本化权威 Role Closure 契约 | 有 `contractId`、`closureSchemaVersion`、生产方／消费方、字段语义、失效规则、失败码；状态为 `accepted` 或由 Manager 书面接受 | 字段齐全；**`status=proposed`**（M-17 FAIL） |
| I-C06-02 | 生产方接口定义 | HTTP 方法／路径、服务函数名、请求／响应 Schema、身份派生规则、错误码 | 001 §4.8 已写；**无实现、无切片归属**（M-16／M-18 FAIL） |
| I-C06-03 | 闭包字段全集 | 至少覆盖 `closureSnapshotId`、`dependencyDigest`、`closureSchemaVersion`、`resolvedAt`、`knowledgeSnapshots`、`compatibilityResults`、`aclDecisions`；并与 001 `dependencyClosure` 的 14 必填字段对齐 | 7 字段 PASS；`ownerVersionId`／`closureDigest`／`algorithmVersion` **未进契约**（M-03 FAIL） |
| I-C06-04 | 消费方绑定 | 002 `rolePackage.frozenPayload` 保存 `dependencyClosureSnapshotId`＋`dependencyDigest`；`artifactManifest` 复用同一 `dependencyDigest` | 已写（M-02 PASS）；**不保存 ACL／兼容／consume decision**（M-13 FAIL） |
| I-C06-05 | 字段映射 | 闭包节点→`assets[]`、知识→`knowledgeSnapshots[]`、ACL／consume→持久证据、兼容→门禁输入，逐字段可判定 | 部分（节点名与必填集不匹配，M-04 FAIL）；见附录 A |
| I-C06-06 | 失效规则 | 依赖边、ShareGrant／ACL、知识快照、版本状态、评估证据、算法版本任一变化使旧包失效 | 契约已写 5 条；**评估证据未进 digest，规则不可执行**（G-AST-05） |
| I-C06-07 | 可复算向量 | canonical 规则、排序、digest、snapshotId、至少一组正例／反例 | AST-14 有参考模型；本文件 §5.4 给出可复算向量 |
| I-C06-08 | Action 与 Principal／Decision 依赖 | 4 个闭包 Action 已注册；Principal／Decision 字段集与 003 一致 | Action PASS（M-06）；Principal／Decision 12/12 一致（M-07／M-08）；投影 kind 集 4 vs 6（M-10 FAIL） |
| I-C06-09 | 当前输入哈希 | 门禁结果对应本轮输入；任何漂移重跑 | **7/13 漂移**（M-15 FAIL） |
| I-C06-10 | 消费方失败关闭行为 | 缺字段／未知版本／digest 不符时返回 `C06_CONTRACT_INCOMPLETE` 或对应错误，**不生成 RolePackage** | 002 §15.1／§16／时序已写；无实现 |

### 1.3 C-06 输出

| ID | 输出 | 形式 | 验收含义 |
|---|---|---|---|
| O-C06-01 | 门禁结论 | `PASS`／`CHANGES_REQUIRED`／`BLOCKED`；附 `closedForImplementation=false` | 不自动等于实施授权 |
| O-C06-02 | 已接受的契约 bundle | `contractId`、`closureSchemaVersion=closure-v1`、接受人／日期、变更记录 | 002 只能引用该版本；未知版本失败关闭 |
| O-C06-03 | 双向字段映射 | 附录 A 的机器可读表（closure→RBR→Artifact） | M-04／M-13 必须转为 PASS 或显式弃用 |
| O-C06-04 | 失败码映射 | 闭包失败码→HTTP→RBR 错误码→UI 文案（附录 B） | 每个闭包失败路径有唯一终态 |
| O-C06-05 | 失效／重验矩阵 | 变化类型→是否新 snapshot→旧包状态→构建／发布行为 | AST-14 与 RBR-13 可复跑 |
| O-C06-06 | 门禁结果对象 | §1.6 的 18 项检查 + 输入哈希 + `notRun` | 可重跑、可 diff、可审计 |
| O-C06-07 | S0 移交包 | 002 S0 的 in／out、G1／G2／G3 门禁、Task Order 责任目录与禁止目录 | Manager 可直接排期 |

**门禁结果对象（建议结构，非新契约族）**：

```json
{
  "gate": "C-06",
  "contractId": "eaagp-role-closure-contract-2026-11-09",
  "closureSchemaVersion": "closure-v1",
  "executedAt": "2026-11-17T00:00:00+08:00",
  "inputSha256": { "<path>": "<sha256>" },
  "status": "CHANGES_REQUIRED",
  "closedForImplementation": false,
  "checks": [
    { "id": "M-01", "status": "PASS", "actual": "all 7 present" },
    { "id": "M-13", "status": "FAIL", "actual": "rolePackage has no consumeDecisions/aclDecisions field" }
  ],
  "notRun": ["production AST closure", "PostgreSQL migration", "Fastify route", "browser"]
}
```

### 1.4 C-06 前置

| ID | 前置 | 判据 | 当前状态 | 未满足的后果 |
|---|---|---|---|---|
| P-C06-01 | C-01 Action canonical 化 | 闭包用到的 `ast.version.read`／`ast.version.consume`／`ast.content.read`／`ast.dependency.readgraph` 在注册表且为 canonical | **满足**（M-06 PASS；`aliases-v2`） | 未注册→PEP fail-closed 403 |
| P-C06-02 | C-02 Principal／Decision 权威 | 003 是唯一权威；001 镜像 12 必填一致；请求体身份不得成为权威 Principal | **满足**（M-07／M-08；001 schema `:32-124`） | 决策对象不可比、审计断链 |
| P-C06-03 | Principal 投影声明 | 5 字段投影明确「非授权输入」；投影 kind 集＝003 的 6 类 | **部分**（M-09 PASS；M-10 FAIL） | 4 类 kind 之外的 Principal 无法表达 |
| P-C06-04 | 契约接受 | `role-closure-contract.json` 状态或 Manager 书面接受 | **未满足**（M-17 FAIL） | 002 只能按「未接受」失败关闭 |
| P-C06-05 | 生产方接口归属 | 001 有明确切片／Task Order 实现端点与快照持久化 | **未满足**（M-16 FAIL） | 002 冻结无可用生产端 |
| P-C06-06 | versionId 形态裁定 | 契约、代码、Demo 三处一致 | **未满足**（X-6／D-S0-03） | 闭包节点与 `assets[]` 无法稳定对齐 |
| P-C06-07 | 命名裁定 | `resolveRoleClosure` 与 HTTP 路径唯一 | **未满足**（名称在 001／代码 0 次出现） | 跨包调用无落点 |
| P-C06-08 | C-05 幂等基座 | 闭包调用与冻结命令使用六段键；requestHash 独立 | 设计对齐（共享向量已存在） | 重放产生重复快照／重复冻结 |
| P-C06-09 | C-07 共享文件顺序 | `asset-production.ts`／`v1.ts`／`index.ts` 单写者；Migration runner 最后登记 | 设计对齐；实施未开始 | 并发改同一文件 |
| P-C06-10 | 002 消费 Schema 目标 | P1-7 legacy `role_package`→`frozenPayload` 反算规则已给 | **未满足**（Dev P1-7） | 无法 expand／回填 |

> 前置不是「全 PASS 才能讨论」，而是**未满足项必须在 S0-C 里被明确裁定**：要么关闭，要么带 fail-closed 行为降级并记录为残留风险。不得用「设计已对齐」替代。

### 1.5 C-06 失败语义

**门禁级失败**（设计／评审阶段）：

| 失败码 | 触发 | 门禁结果 | 后续动作 |
|---|---|---|---|
| `C06_CONTRACT_MISSING` | 契约文件缺失、无 `contractId` 或无版本 | `BLOCKED` | 停止 002 S0 |
| `C06_CONTRACT_UNACCEPTED` | 契约状态 `proposed` 且无 Manager 接受记录 | `BLOCKED` | 只允许契约测试，不允许冻结实现 |
| `C06_FIELD_MAPPING_INCOMPLETE` | 任一 C-06 字段无消费映射或必填集不匹配 | `CHANGES_REQUIRED` | 修订映射后重跑 |
| `C06_CONSUMER_BINDING_MISSING` | 消费方无法持久化 snapshotId／digest／decision 证据 | `CHANGES_REQUIRED` | 补 Schema／表，或显式弃用该证据 |
| `C06_DIGEST_UNDEFINED` | digest 输入、排序、canonical 或 snapshotId 派生未定义 | `CHANGES_REQUIRED` | 冻结算法版本后再接受 |
| `C06_INPUT_DRIFT` | 输入哈希与门禁结果不一致 | `CHANGES_REQUIRED`（旧 PASS 作废） | 重跑全部检查 |
| `C06_PRODUCER_UNOWNED` | 无切片／Task Order 实现生产端 | `ACCEPTED_FOR_DESIGN_ONLY` | 002 冻结 E1 不得开始 |
| `C06_SCHEMA_UNSUPPORTED` | 消费方遇到未知 `closureSchemaVersion` | 运行时 422 | 不解析、不降级 |

**运行时失败**在 §2.5 定义；门禁级失败与运行时失败不得混用：前者是设计文档结论，后者是接口返回。

### 1.6 C-06 验收判据（机器可检）

**通过规则**：M-01～M-18 **全部 PASS**，或每个 FAIL 都有 Manager 签字的「接受为已知限制 + 失败关闭行为 + 目标版本」；否则 C-06 维持 `CHANGES_REQUIRED`。

| ID | 检查 | 当前 | 事实 |
|---|---|---|---|
| M-01 | 契约含 7 个 C-06 字段 | **PASS** | 7/7 |
| M-02 | 002 `frozenPayload` 必填绑定 snapshotId＋digest | **PASS** | 2/2（`rolePackage` `:763-778`） |
| M-03 | 契约覆盖 001 `dependencyClosure` 全部必填 | **FAIL** | 缺 `ownerVersionId`、`closureDigest`、`algorithmVersion` |
| M-04 | 闭包节点字段＝002 `assets[]` 必填字段 | **FAIL** | 节点 `versionId/contentDigest/canonicalKind/lifecycleStatus/ownerTenantId` vs `assetVersionId/contentDigest/usageType/sequence` |
| M-05 | 知识快照字段一致 | **PASS** | `snapshotId/contentDigest/aclDigest` |
| M-06 | 4 个闭包 Action＋`rbr.package.create` 已注册 | **PASS** | 无缺失 |
| M-07 | 001／003 Principal 必填集一致 | **PASS** | 12/12 |
| M-08 | 001／003 Decision 必填集一致 | **PASS** | 12/12 |
| M-09 | 5 字段 Principal 投影已声明 | **PASS** | `principalSummary` |
| M-10 | 投影 kind 集＝003 kind 集 | **FAIL** | 4 vs 6（缺 `org-position`、`dsh-resource`） |
| M-11 | 002 `rolePackage.createdBy.kind`＝003 kind 集 | **FAIL** | 4 vs 6 |
| M-12 | 002 授权 Decision 接受 `decision-v2` | **FAIL** | `const decision-v1` vs 003 `enum v1/v2` |
| M-13 | 002 持久化 ACL／兼容／consume decision 证据 | **FAIL** | `rolePackage` 无对应字段 |
| M-14 | 契约声明与消费方字段一致 | **PASS（机读；语义反证）** | 契约称「RolePackage 保存 consumeDecisions 的 decisionId 列表」，消费方无此字段；机读只看到声明，故为假阳性 |
| M-15 | 门禁输入哈希未漂移 | **FAIL** | 7/13 漂移 |
| M-16 | 001 切片覆盖生产端 | **FAIL** | 全文无 `batch-consume-check`／`resolveRoleClosure` |
| M-17 | 契约状态已接受 | **FAIL** | `status=proposed` |
| M-18 | 生产端已实现 | **FAIL** | `asset-production.ts` 无该端点 |

> M-14 的机读判定是「契约是否声明 consume 映射」，因此为 PASS；但消费方并无对应字段，语义上不成立。二者合起来正好证明「契约声明了、消费方没落库」。本文件把 **M-13 FAIL + M-14 假阳性** 并列记录，不把 M-14 的 PASS 当作可接受证据；§0 与 §5.1 的 8 PASS／10 FAIL 是机读计数，不是验收通过数。

### 1.7 与 C-01～C-07 的关系（口径对齐）

| 门禁 | 与本合同关系 | 对本合同的要求 | 当前 |
|---|---|---|---|
| C-01 Action | 前置 | 闭包 4 个 Action canonical、已注册、别名只作边界 | PASS（M-06） |
| C-02 Principal／Decision | 前置 | 003 全量权威；001／002 只投影；`PERMIT/DENY`；`decisionId` 审计映射 | PASS（M-07／M-08）；投影缺口 M-10 |
| C-03 审批／一次性消费 | 无直接依赖 | RolePackage 冻结不是 SEC 审批；不得把 ApprovalDecision 混作授权 Decision | 不适用 |
| C-04 ShareGrant | 输入政策 | 跨租户只 read；consume 必须本租户物化版本；H-SEC-02 参数 | 设计已对齐 |
| C-05 幂等 | 前置 | 闭包调用与冻结命令六段键；requestHash 独立 | 设计对齐 |
| **C-06** | **本合同** | 见 §1.2～§1.6 | **CHANGES_REQUIRED** |
| C-07 共享文件顺序 | 实施约束 | `asset-production.ts` 阶段 3；`v1.ts`／`index.ts` 唯一集成人；runner 最后登记 | 设计对齐；实施未开始 |

**C-06 不是孤立项**：C-01 的 Action 名错、C-02 的 Principal 错、C-05 的幂等缺失都会让 C-06 的「快照可复算、决策可审计」失效；反过来，C-06 的 `dependencyDigest` 又是 C-07 下游 Artifact／Release 的输入。任何一项被单独宣布 PASS，都必须同时说明其输入门禁状态。

### 1.8 C-06 非目标

1. 不在 002 内重新计算依赖闭包；不在 002 内复制 PEP／PDP。
2. 不把 001 的 S7 影响分析接口当作组包前置检查接口。
3. 不把 `closureSnapshotId`／`dependencyDigest` 的存在当成「API 已实现」或「已联调」。
4. 不以本文替代独立 QA、Manager 集成验收、Human 目标设计验收或实施授权。

---

## 2. AST 闭包契约（生产方接口）

### 2.1 端点、命名与版本

| 项 | 取值 | 状态 |
|---|---|---|
| 服务函数名 | `resolveRoleClosure`（002 侧只认此名；旧文案 `batch-consume-check` 视为同一能力的接口名） | 名称未落地（001 全文 0 次） |
| HTTP | `POST /api/v1/asset-versions/batch-consume-check` | 未实现（M-18 FAIL） |
| 版本 | 请求 `schemaVersion=role-closure-request-v1`（建议）；响应 `closureSchemaVersion=closure-v1` | 请求版本缺失（G-AST-09） |
| 内容类型 | `application/json`；UTF-8；NFC | — |
| 幂等 | `Idempotency-Key` 六段键；同键同载荷返回同快照／同 `requestId` 响应 | 设计已对齐 C-05 |
| 授权 | 调用方 Principal 由认证上下文派生；Action `ast.version.consume` 等逐跳 PDP | 契约已写 |

> **命名裁定（D-S0-02）**：`resolveRoleClosure` 在 001 设计与代码中都不存在，002 却引用 5 处（Dev P1-9／U-08）。本文件把它固定为**服务函数名**，HTTP 路径固定为 001 §4.8 的路径；两者同时接受，不再允许第三种叫法。若 Manager 选择反向命名，必须同时改 001 契约与 002 全部引用。

### 2.2 输入契约

**请求（002 → 001）**：

```json
{
  "schemaVersion": "role-closure-request-v1",
  "versionIds": ["asset_input_schema_01@1.0.0", "asset_tool_qms_01@2.1.0"],
  "knowledgeSnapshotIds": ["ks_sop_2026_01"],
  "consumerContext": {
    "rolePackageId": "rp_quality_anomaly_v1",
    "purpose": "role_package_create"
  },
  "requestId": "req_018f0c2e"
}
```

| 字段 | 必填 | 约束 | 说明 |
|---|---|---|---|
| `schemaVersion` | 是 | `const role-closure-request-v1` | 防止旧客户端静默降级 |
| `versionIds` | 是 | 1..N（建议 N≤200）；精确版本；禁止 `latest`／`stable`／通配；去重 | 闭包根集合；每项必须能解析为已冻结 `AssetVersion` |
| `knowledgeSnapshotIds` | 条件 | 若 RoleDefinition 的 `contextPolicy` 引用知识快照则必填 | 当前契约未定义（G-AST-09）；无知识引用时可为空数组 |
| `consumerContext.rolePackageId` | 是 | 与 002 待冻结对象一致 | 审计关联；不得作为授权依据 |
| `consumerContext.purpose` | 是 | `role_package_create`／`role_package_build_recheck` | 区分冻结与构建复核 |
| `requestId` | 是 | 全局唯一、可追溯 | 审计／幂等关联 |

**闭包计算输入对象（Principal／Decision／资源图）**：

| 对象 | 来源 | 权威 | 在闭包中的用途 | 禁止 |
|---|---|---|---|---|
| **Principal** | 认证上下文 → 003 `$defs.principal` 全量 12 字段 | 服务端（003 定义） | 逐跳 PDP 的 subject／tenant／role 输入 | 请求体自报身份、RBR 自造超权 service principal |
| **Decision** | 003 PDP 对 `ast.version.read`／`ast.version.consume`／`ast.dependency.readgraph`／`kcx.snapshot.read` 的返回 | 003（12 字段全量） | 决定节点可见性、consume 是否 PERMIT；其 5／6 字段投影写入 `aclDecisions`／`consumeDecisions` | 把 ApprovalDecision 当授权 Decision；用 `allowed` 布尔代替 Decision |
| **资源图** | `AssetVersion`＋`AssetDependency`（hard／weak／derived）＋`ShareGrant`＋`KnowledgeSnapshot`＋兼容验证结果 | 001／KCX／Schema／Ontology | 节点、边、跨租户 read、知识绑定、兼容结论 | 客户端传入图；RBR 推造 missing 节点或 ACL |
| **请求参数** | `versionIds`、`knowledgeSnapshotIds`、`consumerContext`、`requestId` | 调用方（仅作输入） | 根集合、用途、审计关联 | 作为授权依据；携带 tenant／digest 覆盖服务端值 |
| **客户端自报闭包** | 请求体（若未来兼容旧客户端而存在） | **不可信** | 仅与权威结果比对 | 覆盖服务端快照；作为冻结依据 |

**身份规则（强制）**：

1. 请求体**不得**携带 `actor`／`tenant`／`principal`／`closureDigest`／`dependencyDigest`；携带即视为提示，服务端不得采用。
2. 服务端从认证上下文构造 **003 `$defs.principal` 全量 12 字段** Principal：`schemaVersion`、`kind`、`subjectId`、`tenantIds`、`selectedTenantId`、`roles`、`attributes`、`statusVersion`、`membershipVersion`、`roleVersion`、`authn`、`runtimeBinding`。
3. `selectedTenantId` 必须解析为 RolePackage 的目标租户；`tenantIds` 必须包含它；资源归属租户 `ownerTenantId` 由服务端按版本解析，**二者不得混用**（001 §4.8）。
4. **禁止代理升级**：RBR 不得用比调用者更宽的 service principal 代替调用者取闭包；若为机器发起，Principal 就是该 service principal，且其可访问范围受 `tenantIds`／`roles` 约束。001 契约示例中的 `rbr-rolesvc` 只是夹具，不是扩大权限的依据。
5. 请求体自报身份只可写审计的「提示」字段，且不得进入 Decision 输入。

**002 侧构造的 `authorizationRequest`（PEP → PDP）**：003 `$defs.authorizationRequest` 7 必填字段（`schemaVersion`、`action`、`selector`、`environment`、`scope`、`context`、`tenant`），**不含身份**；身份来自 Principal。001 对每个根版本执行 `ast.version.consume`，对每个节点执行 `ast.version.read`，对依赖图执行 `ast.dependency.readgraph`，对知识快照执行 `kcx.snapshot.read`（D-S0-07）。

### 2.3 处理算法（服务端权威）

| 步骤 | 动作 | 失败码 |
|---|---|---|
| 1 | 认证；构造 003 全量 Principal；校验 `selectedTenantId ∈ tenantIds` 且等于目标租户 | `AUTHENTICATION_REQUIRED`／`PRINCIPAL_TENANT_SELECTION_INVALID` |
| 2 | 校验请求 Schema、版本精确性、去重、上限、`requestId` | `EXACT_VERSION_REQUIRED`／`CLOSURE_REQUEST_INVALID` |
| 3 | 加载每个根版本与依赖边；缺根或悬空边 | `CLOSURE_MISSING_TARGET`（建议新增；参考模型已用） |
| 4 | 从根出发遍历。**hard 边必须递归**；`derived` 边是否递归见 D-S0-06（建议递归并作为证据）；`weak` 只记录不递归；`visited` 去重；硬环防御性拒绝 | `CLOSURE_CYCLE`（建议新增；正常应由冻结期环检测阻止） |
| 5 | 对每一跳执行 `ast.dependency.readgraph` 可见性过滤；对每个节点执行 `ast.version.read`；跨租户只允许有效 ShareGrant 的 `ast.version.read`／`ast.content.read` | 任一 read DENY → `CLOSURE_INCOMPLETE` |
| 6 | 对每个根执行 `ast.version.consume`；跨租户 consume 一律 DENY（H-SEC-02） | DENY → `CONSUME_DENIED` |
| 7 | 逐节点检查 `lifecycleStatus=ACTIVE`、无 deprecated、评估证据有效 | `DEPRECATED_VERSION`／`EVALUATION_INVALID` |
| 8 | 聚合兼容结论；`incompatible` 或 `unknown` 阻止生产消费 | `CLOSURE_INCOMPATIBLE`（建议新增） |
| 9 | 解析知识快照及 ACL；计算 `aclDigest` | `CLOSURE_INCOMPLETE`／`AUTHORIZATION_UNAVAILABLE` |
| 10 | 达到节点／边预算 → `partial=true`、`truncated=true`，**整体失败**，不返回部分成功 | `CLOSURE_INCOMPLETE` |
| 11 | 生成 `dependencyDigest` 与 `closureSnapshotId`（§2.4）；持久化不可变快照 | 存储失败 → `CLOSURE_SNAPSHOT_PERSIST_FAILED` |
| 12 | 写审计（Decision ID、snapshotId、requestId、根版本、结果）并返回 | 审计失败 → fail-closed |

**digest 算法（冻结）**：

```text
dependencyDigest = "sha256:" + SHA256(canonical({
  nodes:                  sort_by(versionId),
  edges:                  sort_by(sourceVersionId, targetVersionId),
  knowledgeSnapshots:     sort_by(snapshotId),
  compatibilityResults:   sort_by(subjectVersionId),
  aclDecisions:           sort_by(versionId, action),
  algorithmVersion:       "closure-v1"
}))
canonical = UTF-8 JSON，key 按 Unicode code point 升序，无空格，数组顺序按上述 sort
closureSnapshotId = "dcs_" + dependencyDigest 的 64 位 hex 前 16 位
closureDigest = SHA-256(canonical({nodes, edges}))   // 兼容旧字段；不参与 dependencyDigest
```

> `closureSnapshotId` 的 16 位截断只作稳定标签；**权威是完整 `dependencyDigest`**。冻结绑定必须同时校验 ID 与 digest。`closureDigest` 在 001 `data-structures.md:58` 有定义但未进契约（M-03），需在契约中补声明或标记 deprecated。
>
> `closureDigest` 的输入对象形状在 001 只写作 `nodes+edges`，未写 JSON key；本文件按 `{nodes, edges}` 提案，**待 001 owner 确认**。若 001 采用其他形状，必须以新算法版本号区分，不得同名混用。
>
> **记号澄清**：001 `data-structures.md:57` 写作 `"dcs_" + dependencyDigest[:16]`。若按字面取含 `sha256:` 前缀的前 16 字符，会得到 `dcs_sha256:…`，与 `^dcs_` 和参考模型不符；[ast_scenarios.py](../validation/ast_scenarios.py):181 的实际实现是 `dependency_digest.split(":", 1)[1][:16]`（取 hex 前 16 位）。本文件按参考模型冻结为「hex 前 16 位」；001 契约需消除该记号歧义（G-AST-02）。

**预算**：`maxNodes`／`maxEdges` 必须版本化并进入 `algorithmVersion`（例如 `closure-v1` 内的配置摘要），不得用隐式常量。当前参考模型 `max_nodes=10`（[ast_scenarios.py](../validation/ast_scenarios.py):149），生产预算未定 → G-AST-08。

### 2.4 输出契约

**成功响应（002 可消费）**：

```json
{
  "schemaVersion": "role-closure-response-v1",
  "allowed": true,
  "closureSnapshot": {
    "closureSnapshotId": "dcs_ceb68ebd9992ca4b",
    "closureSchemaVersion": "closure-v1",
    "resolvedAt": "2026-11-17T10:00:00Z",
    "dependencyDigest": "sha256:ceb68ebd9992ca4bb1d7900684ce6d7d12f90b8015448024eea9ff7448033517",
    "ownerVersionId": "asset_input_schema_01@1.0.0",
    "closureDigest": "sha256:1108e54b200cf055b18685fcc42f3bba9608a0c479ab851689092974088dce05",
    "nodes": [],
    "edges": [],
    "knowledgeSnapshots": [],
    "compatibilityResults": [],
    "aclDecisions": [],
    "evaluationEvidence": [],
    "algorithmVersion": "closure-v1",
    "partial": false,
    "truncated": false
  },
  "consumeDecisions": [],
  "requestId": "req_018f0c2e"
}
```

| 字段 | 类型 | 必填 | 语义 | 002 消费 |
|---|---|---|---|---|
| `closureSnapshotId` | string `^dcs_` | 是 | 稳定快照标签，由 digest 派生 | 存入 `dependencyClosureSnapshotId` |
| `closureSchemaVersion` | const `closure-v1` | 是 | 结构版本；未知版本失败关闭 | 校验，不落库 |
| `resolvedAt` | date-time | 是 | 解析时间；不参与 digest | 审计／失效追溯 |
| `dependencyDigest` | `sha256:…` | 是 | 六输入 canonical 摘要 | 存入 `dependencyDigest`；ArtifactManifest 复用 |
| `ownerVersionId` | string | 是 | 闭包根；单根时应等于请求 `versionIds[0]`；**多根时语义未定义（G-AST-13）** | 与 `assets[]` 根对齐 |
| `closureDigest` | `sha256:…` | 条件 | `nodes+edges` 兼容摘要 | 可选校验；不作为权威 |
| `nodes[]` | array | 是 | 每个节点 `versionId`、`contentDigest`、`canonicalKind`、`lifecycleStatus`、`ownerTenantId` | 生成 `assets[]`（需补 `usageType`／`sequence`，见附录 A） |
| `edges[]` | array | 是 | `sourceVersionId`、`targetVersionId`、`relationType ∈ hard/weak/derived` | 依赖证据；不直接进 `frozenPayload` |
| `knowledgeSnapshots[]` | array | 是 | `snapshotId`、`contentDigest`、`aclDigest` | 原样进 `frozenPayload.knowledgeSnapshots` |
| `compatibilityResults[]` | array | 是 | `subjectVersionId`、`validationId`、`result ∈ compatible/incompatible/unknown`、`validatorVersion` | 门禁输入；不直接落 `frozenPayload` |
| `aclDecisions[]` | array | 是 | `versionId`、`action`、`effect ∈ PERMIT/DENY`、`reasonCode`、`decisionId` | 证据；002 需可持久化 decisionId（G-AST-04） |
| `evaluationEvidence[]` | array | **建议新增** | 每个节点的评估证据摘要（`versionId`、`evaluationId`、`status`、`digest`） | 支撑失效规则（D-S0-05） |
| `algorithmVersion` | string | 是 | 遍历／预算／排序算法版本 | 版本升级使旧包失效 |
| `partial` / `truncated` | boolean | 是 | 任一 true → 整体失败 | 拒绝冻结 |
| `consumeDecisions[]` | array | 是 | 每个根版本的 consume Decision 投影（`versionId`、`effect`、`decisionId`、`policyVersion`、`policyDigest`、`reasonCode`） | 审计／证据；002 需可持久化（M-13 FAIL） |
| `allowed` | boolean | 是 | **便利投影，非权威**；002 必须用 closure＋decisions 重新判定 | 不得只看 `allowed` |

**非权威声明**：`allowed`、`partial`、`truncated`、`closureDigest` 都不能单独作为冻结依据；002 必须校验 §2.4 必填字段、§2.5 失败条件、`closureSchemaVersion`、`dependencyDigest` 复算、`partial/truncated=false`、全部 compatibility 为 compatible、全部 consumeDecision 为 PERMIT。

### 2.5 失败语义（运行时）

| 失败码 | HTTP | 触发 | 副作用 | 002 映射 | 可重试 |
|---|---|---|---|---|---|
| `AUTHENTICATION_REQUIRED` | 401 | 无有效认证 | 无快照 | 401 | 否 |
| `AUTHORIZATION_UNAVAILABLE` | 503 | PDP 不可用 | 无快照；写操作 fail-closed | 503 `AUTHORIZATION_UNAVAILABLE` | 是（退避） |
| `CONSUME_DENIED` | 403 | 任一版本 consume DENY | 无快照；审计 DENY | 403 `ASSET_CONSUME_DENIED` | 否 |
| `CLOSURE_INCOMPLETE` | 422 | read DENY、撤权、预算耗尽、partial/truncated | 无快照 | 422 `DEPENDENCY_NOT_CLOSED` | 修复后新请求 |
| `CLOSURE_MISMATCH` | 409 | 客户端自报闭包／digest 与权威不一致 | 无快照；审计拒绝 | 409 `CLOSURE_MISMATCH` | 否 |
| `EVALUATION_INVALID` | 422 | 任一节点评估证据无效 | 无快照 | 422 `EVALUATION_INVALID` | 否 |
| `DEPRECATED_VERSION` | 422 | 任一节点 deprecated | 无快照 | 422 `DEPRECATED_VERSION` | 否 |
| `CLOSURE_MISSING_TARGET`（建议） | 422 | 根／传递依赖不存在 | 无快照 | 422 `DEPENDENCY_NOT_FOUND` | 否 |
| `CLOSURE_INCOMPATIBLE`（建议） | 422 | `incompatible`／`unknown` | 无快照 | 422 `INCOMPATIBLE_RUNTIME` | 否 |
| `CLOSURE_CYCLE`（建议） | 422 | 硬环 | 无快照 | 422 `DEPENDENCY_CYCLE` | 否 |
| `CLOSURE_SCHEMA_UNSUPPORTED`（建议） | 422 | 未知 `closureSchemaVersion` | 无快照 | 409 `C06_CONTRACT_INCOMPLETE` | 否 |
| `CLOSURE_SNAPSHOT_PERSIST_FAILED`（建议） | 500 | 快照持久化失败 | 无成功响应 | 502 `CLOSURE_UNAVAILABLE` | 是 |

**强制不变量**：

1. 任一失败都**不创建** RolePackage、BuildJob、Artifact、Release 或部分快照；不允许「先冻结后补闭包」。
2. `partial=true` 或 `truncated=true` 一律整体失败，即使 `allowed=true`。
3. 客户端自报的 `closureDigest`／`dependencyDigest`／`closureSnapshotId` 与权威不一致 → `CLOSURE_MISMATCH`，且旧自报值永不覆盖服务端快照。
4. PDP 不可用 → 503，不得以缓存决策或空闭包继续（001 契约 `pdpAvailability`）。
5. 失败响应不得回显跨租户资源内容或未授权节点的 digest。

### 2.6 幂等、一致性与审计

| 项 | 规则 |
|---|---|
| 幂等键 | `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段；`requestHash` 独立；同键同载荷返回原 `requestId`／原快照；同键异载荷 409 |
| 快照不可变 | 同一 `closureSnapshotId` 的内容不可 UPDATE／DELETE；状态变化必须生成新快照与新 digest |
| 持久化 | 建议表 `asset_dependency_closure_snapshot(snapshot_id PK, schema_version, dependency_digest, payload JSONB, resolved_at, algorithm_version)`；只追加（G-DEP-02） |
| 可回查 | `GET /api/v1/asset-closure-snapshots/{id}`，Action `ast.dependency.readgraph`（R1）；若要独立权限点则新增 `ast.closure.read`（需 003 注册）。返回原快照并允许重算 digest（G-DEP-03） |
| 审计 | 每次调用写 `authzDecisionId`、`requestId`、`snapshotId`、`dependencyDigest`、根版本、outcome；字段以 003 `$defs.auditEvent` 为权威 |
| 缓存 | Decision 缓存按 003 H-SEC-06：普通只读 ≤30s，高风险每次重检；缓存不得改变闭包结果 |

### 2.7 002 消费绑定（冻结／构建）

**冻结 `POST /api/v1/roles/{id}/packages`**：

1. PEP `rbr.package.create`；读取 RoleDefinition 并用 `If-Match` 校验 revision。
2. 服务端从 RoleDefinition 解析**精确** `versionIds` 与 `knowledgeSnapshotIds`；拒绝 `latest`／`stable`。
3. 调 `resolveRoleClosure`；校验 §2.4 必填字段、版本、digest 复算、`partial/truncated=false`、无 deprecated、兼容全 compatible、consume 全 PERMIT。
4. 将 `dependencyClosureSnapshotId`＋`dependencyDigest` 写入 `frozenPayload`；`assets[]` 由 `nodes[]` 按 `usageType`／`sequence` 映射（附录 A）。
5. 计算 `packageDigest = SHA-256(canonical({schemaVersion:"rbr-package-v1", frozenPayload}))`；原子写 RolePackage、审计、Outbox。
6. 任一失败 → 结构化错误，**不生成 RolePackage**；契约级缺失 → 409 `C06_CONTRACT_INCOMPLETE`。

**构建复核 `POST /api/v1/release-workflows/{id}:validate-build`**：

1. 重新取当前权威闭包（`purpose=role_package_build_recheck`）。
2. 比较当前 `dependencyDigest` 与冻结值；不一致 → 409 `CLOSURE_STALE`（建议新增），不创建 BuildJob。
3. 一致 → `ArtifactManifest.dependencyDigest` 复用冻结值；构建产物不可变。
4. 旧 Artifact 不删除；标记 `STALE` 或保留只读，不进入新发布。

**失效矩阵**：

| 变化 | 新 snapshot？ | 旧 RolePackage | 构建 | 运行中 |
|---|---|---|---|---|
| 依赖边增删改 | 是 | STALE | 拒绝 | 已固定版本不变 |
| ShareGrant／ACL 创建／撤权／到期 | 是 | STALE | 拒绝 | 撤权在新请求生效 |
| 知识快照内容／ACL | 是 | STALE | 拒绝 | 已固定版本不变 |
| 节点 deprecated／评估失效／contentDigest 变化 | 是 | STALE | 拒绝 | 按 Release 策略处理 |
| `closureSchemaVersion`／`algorithmVersion` 升级 | 是（版本变化） | STALE | 必须重新冻结 | 不混用版本 |

### 2.8 契约澄清与缺口（需 owner 修订，不在本文件改正文）

| ID | 缺口 | 事实 | 风险 | 建议／责任 |
|---|---|---|---|---|
| G-AST-01 | 契约缺 `ownerVersionId`／`closureDigest`／`algorithmVersion` | 001 schema 必填 14 字段；契约只列 11（M-03） | 消费方无法按契约复算全部字段 | 001 owner 补声明；`closureDigest` 标兼容或 deprecated |
| G-AST-02 | `closureSnapshotId` 派生只在 001 `data-structures.md:57`，契约未写 | 契约只说「内容变化生成新标识」 | 不同实现可能生成不同 ID | 契约写死 `dcs_`+digest[:16]；或改为服务端不透明 ID + 唯一约束 |
| G-AST-03 | `knowledgeSnapshots.aclDigest` 算法未定义 | 契约只给字段 | ACL 变化无法稳定触发 digest 变化 | 定义为「该快照 ACL 决策有序列表的 canonical SHA-256」 |
| G-AST-04 | 契约称 RolePackage 保存 `consumeDecisions.decisionId` 列表，002 无字段 | M-13／M-14 | 无法回溯消费决策 | 002 增 `role_package_decisions` 只读表或 `frozenPayload.consumeDecisionIds`；二者选一并写失效规则 |
| G-AST-05 | 评估证据未进入 digest，但失效规则要求评估失效使旧包失效 | 契约 `invalidationRules[3]`；digest 六输入不含 evaluation | 规则不可执行 | 新增 `evaluationEvidence[]`＋独立 `evaluationDigest`（D-S0-05） |
| G-AST-06 | 「只沿 hard 边递归」与示例／参考模型（含 derived）矛盾 | 契约语义；001 示例 nodes 含 derived 目标；AST-14 遍历 hard+derived | 闭包节点集不确定 | 建议 hard+derived，weak 不递归；修契约文字（D-S0-06） |
| G-AST-07 | `compatibilityResults` 的生产来源未定义 | 001 有 `studio_validation_runs`／`schema_import_runs`，未映射 | 兼容结论无法权威生成 | 001 定义从验证运行到 `validationId` 的映射与版本 |
| G-AST-08 | 遍历预算未版本化 | 参考模型 `max_nodes=10`；契约无预算字段 | partial 行为不可复现 | 预算写入 `algorithmVersion` 或响应字段 |
| G-AST-09 | 请求缺 `schemaVersion`／`knowledgeSnapshotIds` | 契约请求只有 `versionIds`＋`consumerContext`＋`requestId` | 知识快照根无法传入；旧客户端无法拒绝 | 增两个字段，保持向后兼容（新版本） |
| G-AST-10 | `aclDecision.action` 只允许 `^ast\.` | 001 schema `:145`；知识 ACL 需 `kcx.snapshot.read` | 知识决策无法入 aclDecisions | 放宽 Action 域或单独 `knowledgeAclDecisions` |
| G-AST-11 | `allowed` 布尔在成功／失败响应中语义不同 | 001 §4.8 成功 `allowed:true`，失败 `allowed:false`＋`failureReason` | 消费方可能只看布尔 | 002 明确禁止只看 `allowed`；契约标「非权威」 |
| G-AST-12 | 响应缺 `consumeDecisions` 与 `evaluationEvidence` 的 Schema 定义 | 001 schema `dependencyClosure` 只有 14 字段；顶层响应无 Schema | 无法机读校验 | 001 补 response Schema 与示例 |
| G-AST-13 | `ownerVersionId` 单值 vs 多根请求 | 请求 `versionIds` 是数组（RoleDefinition 通常有 input/output schema、tool 等多个根）；响应只有单个 `ownerVersionId` | 多根时无法表达根集合 | 改为 `rootVersionIds[]`，或明确只允许单根并以 `nodes` 根标记补充 |

---

## 3. 与 EAAGP-001／003 的依赖

### 3.1 001 资产字段集（闭包消费）

| 001 对象／字段 | 闭包用途 | 当前状态 | 备注 |
|---|---|---|---|
| `AssetVersion.id`（`versionId`） | 根／节点标识 | 契约 `assetVersion.id` 为 `^av_`；**代码实际 `${assetId}@${version}`**（[asset-production.ts](../../../governance/src/asset-production.ts):73） | X-6／D-S0-03；三处形态不一致 |
| `tenantId` | 资源租户，与 `selectedTenantId` 分离 | 契约有 | 不得混用 |
| `canonicalKind` | 节点类别 | 契约枚举 6 类（skill/prompt/tool/schema/ontology/context） | Dev C-5 指出缺 knowledge 等；闭包节点按该枚举输出 |
| `lifecycleStatus` | deprecated 检查 | `ACTIVE/DEPRECATED` | 任一 deprecated 失败 |
| `contentDigest` | 节点内容绑定 | `sha256:…` | 变化使旧快照失效 |
| `AssetDependency.relationType` | 遍历策略 | `hard/weak/derived` | G-AST-06 待裁定 |
| `AssetEvaluationRun`／`asset_evaluation_runs` | 评估证据 | 表存在；闭包响应无字段 | G-AST-05 |
| `ShareGrant.actions` | 跨租户 read | 仅 `ast.version.read`／`ast.content.read`；最长 90 天；撤权 | H-SEC-02 已批准 |
| `KnowledgeSnapshot` | 知识绑定 | `snapshotId/contentDigest/aclDigest`；来源与 ACL 算法未定义 | G-AST-03；KCX 归属 |
| `SchemaValidation`／`studio_validation_runs` | 兼容结论 | 表存在；到 `compatibilityResults` 映射未定义 | G-AST-07 |
| `AssetVersionContent` | 原文 | 不进入闭包；raw 走 `ast.content.read` | 闭包不返回正文 |
| `role_definition.tenant_id` | 002 冻结租户来源 | 表存在 | P1-7 回填来源 |

**001 侧实现现状（静态核对）**：

- `freezeAssetVersion()` 已做 secret 扫描、精确版本、跨租户拒绝、环检测、`content_digest`（[asset-production.ts](../../../governance/src/asset-production.ts):55-95）；**没有**权威闭包、快照持久化、逐跳 PEP、`batch-consume-check`。
- `governance/src` 全文检索 `batch-consume-check`／`resolveRoleClosure`：**0 命中**（M-18）。
- 001 `implementation-slices.md` 全文无该端点（M-16）；S7 只列 `/dependencies`、`/dependency-graph`、`/impact-analyses`，新增 `closure-service.ts` 但未声明组包前置检查 API 与快照表（[implementation-slices.md](../EAAGP-001/implementation-slices.md):507-532）。

### 3.2 001 Action 与接口就绪度

| 能力 | Action | 注册表 | 生产端实现 | 归属 |
|---|---|---|---|---|
| 依赖图可见性 | `ast.dependency.readgraph`（R1，别名 `asset.readGraph`） | 有 | 无闭包端点；仅有 `/asset-dependencies`、`/assets/:id/impact` | 001 S7 |
| 节点读 | `ast.version.read`（R0） | 有 | 无逐跳 PEP | 001 S7／S1 |
| 正文读 | `ast.content.read`（R2；别名含旧 `readContent`） | 有 | 无闭包路径 | 001 S1 |
| 消费 | `ast.version.consume`（R1；别名 `asset.consume`） | 有 | `freezeAssetVersion` 的跨租户检查，非 PEP | 001 S2 |
| 快照回查（建议） | `ast.dependency.readgraph`（R1） | 有 | 无路由；建议新增 `ast.closure.read`（未注册） | 001 新切片 |
| 002 冻结 | `rbr.package.create`（R2） | 有 | `POST /api/v1/roles/:id/packages` 存在 | 002 S0 |
| 知识快照 | `kcx.snapshot.read`（R2） | 有 | 无闭包接入 | KCX／001 |

> 结论：**Action 不缺；缺的是生产端接口、快照持久化与切片归属。** 这与「C-01 未通过」不是同一问题，不能混为一谈。

### 3.3 003 Principal／Decision 字段集（唯一权威）

**Principal（`$defs.principal`，12 必填，`additionalProperties:false`）**：

| # | 字段 | 类型／约束 | 闭包用途 |
|---|---|---|---|
| 1 | `schemaVersion` | `principal-v1/principal-v2` | 版本协商 |
| 2 | `kind` | `human/node/service/runtime/org-position/dsh-resource` | 主体类型；投影必须支持 6 类 |
| 3 | `subjectId` | string | 审计主体 |
| 4 | `tenantIds` | string[] | 可访问租户 |
| 5 | `selectedTenantId` | string｜null | 当前操作租户；必须等于目标租户 |
| 6 | `roles` | string[] | 策略输入 |
| 7 | `attributes` | object | 策略属性 |
| 8 | `statusVersion` | integer≥1 | 状态失效 |
| 9 | `membershipVersion` | integer≥0 | 成员变更 |
| 10 | `roleVersion` | integer≥0 | 角色变更 |
| 11 | `authn` | `{method,strength,credentialId,authenticatedAt}` | 认证强度；高风险动作要求 |
| 12 | `runtimeBinding` | `{taskRunId,assignmentId,artifactId,contentDigest}`｜null | 运行绑定的节点主体 |

可选：`subjectRef`、`orgPositionIds`、`resourceDigest`。

**Decision（`$defs.decision`，12 必填）**：

| # | 字段 | 闭包用途 |
|---|---|---|
| 1 | `schemaVersion` | `decision-v1/decision-v2` |
| 2 | `effect` | `PERMIT/DENY`；不得小写 allow |
| 3 | `reasonCode` | 拒绝／放行原因 |
| 4 | `decisionId` | 审计关联；`aclDecisions`／`consumeDecisions` 引用 |
| 5 | `policyVersion` | 策略版本 |
| 6 | `policyDigest` | 策略摘要 |
| 7 | `evaluatedAt` | 评估时间 |
| 8 | `resourceDigest` | 资源摘要（闭包节点绑定） |
| 9 | `requestHash` | 请求指纹 |
| 10 | `cacheKey` | 缓存键（可为 null） |
| 11 | `cacheExpiresAt` | 缓存过期（可为 null） |
| 12 | `obligations` | `approvalRequired/onlineRequired/leaseRequired/mfaRequired/auditProfile/redactionProfile` |

可选：`decisionType`、`subjectKind`、`subjectId`、`action`、`reasonCodes`。

**authorizationRequest（7 必填，不含身份）**：`schemaVersion`、`action`、`selector`（`resourceType/resourceId/parentRefs/selectorDigest`）、`environment`、`scope`、`context`、`tenant`。

### 3.4 投影规则（关闭 C-9／C-10）

| 对象 | 全量权威 | 投影 | 字段数 | 允许用途 | 禁止用途 |
|---|---|---|---|---|---|
| Principal | 003 `$defs.principal`（12） | 001 `principalSummary`／契约 `principalSchema`（5） | 5 vs 12 | 展示、审计摘要、闭包响应中的 `principalSummary` | 作为 PDP 请求、作为授权依据、替代全量 Principal |
| Decision | 003 `$defs.decision`（12） | `decisionSummary`（5）／`aclDecisions`（5）／`consumeDecisions`（6） | 5/6 vs 12 | 证据链、审计关联、回放 | 反向发送给 003 作为授权输入；反向覆盖权威 Decision |
| AuditEvent | 003 `$defs.auditEvent`（25） | 001 `assetAuditEvent` 镜像 | 25 | 追加式审计 | 新增 AST-only 字段 |

**硬规则**：

1. 001／002 只能保存投影；投影必须带 `decisionId`，完整 Decision 由 003 保存并按需查询。
2. 投影 `kind` 集必须等于 003 的 6 类；当前契约 4 类（M-10）必须补齐或明确「仅历史四类」。
3. 002 `rolePackage.createdBy.kind` 4 类（M-11）必须与 003 对齐；`createdBy` 不是授权依据。
4. 002 `secAuthorizationDecision.schemaVersion` 只允许 `decision-v1`（M-12）；003 允许 `decision-v2`。002 必须接受 v2 或明确「只消费 v1」并在 003 升级时失败关闭。
5. 任何「请求体身份」都不得写进 Principal／Decision；001 schema 的 `$comment` 已明确 5 字段摘要不得作为授权输入（[data-contracts.schema.json](../EAAGP-001/data-contracts.schema.json):75-87）。

### 3.5 003 Action 注册表现状

| 指标 | 值 | 证据 |
|---|---|---|
| `registryId` | `eaagp-action-registry-2026-11-06` | `action-registry.json` |
| `aliasVersion` | `aliases-v2` | 同上 |
| `status` | `proposed` | 同上 |
| canonical 总数 | **183** | 机读计数 |
| 域分布 | ast 44／rbr 35／sec 31／mkt 45／dsh 4／fleet 8／run 9／kcx 7 | 同上 |
| 闭包相关 | `ast.version.read`、`ast.version.consume`、`ast.content.read`、`ast.dependency.readgraph`、`ast.version.readreferences`、`kcx.snapshot.read` | 均存在 |

> 注册表 `status=proposed` 不阻断 C-06 设计；但 002／001 运行时必须 fail-closed：未注册 Action 一律 403，不能静默别名解析。

### 3.6 依赖缺口清单

| ID | 缺口 | 严重度 | Owner | 影响 | S0 处理 |
|---|---|---|---|---|---|
| G-DEP-01 | 001 无切片实现闭包生产端（端点＋快照表） | **P0** | 001／Manager | 002 冻结 E1 无法开始 | 裁定归属与排期（D-S0-08） |
| G-DEP-02 | 无闭包快照持久化表 | **P0** | 001 | 无法按 snapshotId 回查／复算 | 新增只追加表 |
| G-DEP-03 | 无快照回查 API | **P0** | 001 | 构建复核／审计无法对账 | `GET /asset-closure-snapshots/{id}` |
| G-DEP-04 | 001 契约状态 `proposed` | **P0** | Manager／001 | 002 只能失败关闭 | D-S0-01 |
| G-DEP-05 | versionId 形态冲突（`av_` vs `assetId@version`） | **P0** | 001／002／Manager | 节点与 `assets[]` 无法对齐 | D-S0-03 |
| G-DEP-06 | 评估证据未进 snapshot／digest | **P0** | 001 | 失效规则不可执行 | D-S0-05 |
| G-DEP-07 | 兼容结论来源未定义 | P1 | 001／Schema／Ontology | 兼容门禁无权威数据 | 001 补映射 |
| G-DEP-08 | 知识 ACL Action／digest 未定 | P1 | 001／KCX／003 | 知识快照证据不可校验 | D-S0-07 |
| G-DEP-09 | 002 无 ACL／consume 决策持久化 | P1 | 002 | 契约声明无法落地 | 新增只读表或扩展 frozenPayload |
| G-DEP-10 | 002 文档对 C-06 状态自相矛盾 | P1 | 002 | Developer 按旧文案阻塞 | 以本文件为准，统一 §4.2／§15.1／§16／时序 |
| G-DEP-11 | 002 `secAuthorizationDecision` 只接受 v1 | P2 | 002／003 | 003 升级 v2 时不可消费 | 接受 v2 或失败关闭 |
| G-DEP-12 | 001／002 的 Principal 投影 kind 集 4 类 | P2 | 002／Manager | 新主体类型无法表达 | 对齐 6 类或声明限制 |

### 3.7 命名与 ID 的裁定需求

| 裁定 | 选项 | 推荐 | 影响面 |
|---|---|---|---|
| X-4 `resolveRoleClosure` | A 新增该名；B 002 改指 001 §4.8 路径；C 两者都保留 | A＋固定 HTTP 路径 | 001 契约、002 5 处引用、代码函数 |
| X-6 versionId | A 以代码 `assetId@version` 为准；B 保留 `av_` 并在边界映射；C 新表新 ID、旧 ID 兼容 | A；若必须保留 `av_`，则冻结时生成稳定映射并写进闭包节点 | 001 schema 正则、Demo、002 `assets[]`、闭包 digest |
| X-3 Principal | A 全量 12 字段；B 5 字段投影＋PDP 补全 | A 权威＋B 仅展示 | 001／002 Schema、审计、PDP 请求 |

---

## 4. EAAGP-002 S0：范围与完成判据

### 4.1 S0 范围

**In scope（S0）**：

1. C-06 主合同与 AST 闭包契约（本文件）。
2. RoleDefinition revision／`definitionJson`／If-Match／409 冲突。
3. RolePackage 冻结的闭包绑定、`packageDigest`、不可变约束（依赖 G2）。
4. 消费端失败关闭：`C06_CONTRACT_INCOMPLETE`、`CLOSURE_MISMATCH`、`CLOSURE_STALE`（建议）、`CLOSURE_INCOMPLETE`。
5. 浏览器：Role Studio 编辑、冲突对比、闭包预览、冻结包只读（闭包预览依赖 G2）。
6. E0／E1 测试与证据；E2 不在 S0。

**Out of scope**：构建 Job／Artifact Manifest（S1）、评估／审批／签名（S2）、Release 状态机（S3）、多节点灰度（S4）、回滚（S5）、生产端实现（001 主责）、003 审批实现。

### 4.2 S0 完成判据

**S0-C（契约完成，设计门禁）**：

| ID | 判据 | 证据 | 当前 |
|---|---|---|---|
| S0-C1 | 本文件交付，含 C-06 输入／输出／前置／失败语义、AST 闭包接口、001／003 依赖字段集、S0 判据、NOT RUN | 本文件 | **已交付** |
| S0-C2 | Manager 接受 C-06 bundle；`role-closure-contract.json` 状态改为 accepted 或有等价书面接受 | 接受记录／契约变更 | **NOT DONE** |
| S0-C3 | §0.1 的 D-S0-01～D-S0-08 全部裁定；P0 缺口有 owner／目标版本／失败关闭行为 | 决策记录 | **NOT DONE** |
| S0-C4 | §1.6 的 M-01～M-18 在当前输入哈希上 18/18 PASS，或每个 FAIL 有书面例外 | 检查输出 + 输入哈希 | **8/18 PASS** |
| S0-C5 | 001 owner 确认生产端归属、契约状态、快照持久化与回查 | 001 书面确认 | **NOT DONE** |
| S0-C6 | 003 owner 确认 Principal／Decision 投影、`kcx.snapshot.read`、Decision v2 | 003 书面确认 | **NOT DONE** |
| S0-C7 | 输入哈希冻结；任何变化触发重跑 | 哈希表 | **当前 7/13 漂移** |
| S0-C8 | 002 文档统一（§4.2／§15.1／§16／时序不再写「未接受」与「已 PASS」并存） | 文档 diff | **NOT DONE** |

**S0-I（实施完成，代码／证据门禁）**：

| ID | 判据 | 证据级别 | 依赖 |
|---|---|---|---|
| S0-I1 | RoleDefinition revision／If-Match／409、编辑器、审计 | E0＋E1 | S0-C |
| S0-I2 | 冻结绑定 snapshotId＋digest、`packageDigest` 复算、DB 不可变（UPDATE／DELETE 拒绝） | E1 | S0-C＋G2 |
| S0-I3 | 失败关闭：缺字段／未知版本／digest 不符／partial／deprecated／不兼容均不生成包 | E1 | S0-C＋G2 |
| S0-I4 | 构建复核 `CLOSURE_STALE`；ArtifactManifest 复用冻结 digest | E1 | S0-I2＋G2＋G3 |
| S0-I5 | 浏览器：无权限、加载失败、冲突、闭包预览、冻结只读 | E1 | S0-I2／I3 |
| S0-I6 | REQ-RBR-001／002、AC-06／07 的 E0／E1 用例通过；`RBR-002-D01` digest 向量通过 | E1 | S0-I1～I5 |
| S0-I7 | 交付报告分「本轮新增／复用已验证」；未执行项 NOT RUN | 报告 | 全部 |

**S0 退出规则**：

- S0-C 未完成 → 不得发 002 S0 实施 Task Order；不得把「设计已对齐」写成「可实施」。
- S0-C 完成、G2 未就绪 → 只允许 S0-I1（非闭包增量）＋契约测试；`role_package` 闭包列与冻结 E1 保持 NOT RUN。
- S0-I 任一 P0 失败 → 停止新冻结写入口，保留旧只读；不得用模拟闭包冒充 E1。
- S0 退出后，S1 仍不得自动开始；按切片串行。

### 4.3 S0 最小可开工路径（回答「0 个切片可开工」）

**门禁代号**：**G1**＝S0-C 契约接受（本文件 + D-S0 裁定 + 18 项检查或书面例外）；**G2**＝001 生产端就绪（端点 + 快照持久化 + 回查 + E0／E1 测试）；**G3**＝002 消费端就绪（映射、证据持久化、失败关闭通过 RBR 契约测试）。G1 未完成不得进入任何实施阶段。

| 阶段 | 可开工条件 | 可交付 | 明确不做 |
|---|---|---|---|
| **A. 契约接受** | 本文件 + S0-C2／C3 | 契约 bundle、映射表、失败码、决策记录 | 任何代码／Migration |
| **B. 非闭包增量** | S0-C 完成；Task Order 批准；001 生产端可未就绪 | RoleDefinition `definitionJson/revision`、If-Match、409、编辑器、审计、契约测试（mock 闭包仅 E0） | `role_package` 闭包列、真实冻结、闭包预览 E1 |
| **C. 闭包冻结** | G2：001 端点 + 快照持久化 + 回查上线；G3：002 消费映射接受 | 冻结绑定、`packageDigest`、不可变、失败关闭、浏览器闭包预览、RBR-002-N01／A02／I02 | 构建复核（等 D 阶段） |
| **D. 构建复核** | C 完成；ArtifactManifest 契约接受 | `CLOSURE_STALE`、Manifest 复用 digest、RBR-002-D01 | S1 构建 Job 全量 |

> 这是本文件对 Dev「0 个切片可开工」的正面回答：**B 阶段不需要等生产端**；但 B 阶段不能宣称完成 RolePackage 冻结，也不能把 mock 闭包当 E1 证据。

### 4.4 S0 实施前置（Task Order 必填）

| 项 | 内容 |
|---|---|
| 责任目录 | `governance/src/v1.ts`（仅路由注册）、`governance/src/role-release.ts`（若结构评审确认）、`governance/db/migration-v32-rbr-*.sql`、`governance/db/migrations.mjs`（仅集成人）、`governance/test/*.test.mjs`、`console/src/**`（S0 页面） |
| 禁止修改 | `governance/src/asset-production.ts`（001 主责）、`governance/src/sec-approvals.ts`、`governance/src/sec-approval-kinds.ts`、`governance/src/approvals.ts`、`governance/src/fleet-v1.ts`、`console/src/App.tsx`（唯一集成人）、003 契约与 Action 注册表 |
| 接口影响 | 002 → 001 闭包调用；002 → 003 PDP；`role_package` expand；`v1.ts` 路由 |
| 验收命令 | `cd governance && node --import tsx --test test/<name>.test.mjs`；根 `npm test` 由集成分支执行 |
| 证据 | E0／E1 命令、结果、DB 约束、浏览器、Digest 向量、未覆盖项 |
| 回滚 | 停止新冻结写入口，保留旧只读与新审计；不 DROP 新表；不删除已冻结包 |

### 4.5 S0 停止条件

1. C-06 契约被任一 owner 判为 `REJECTED`。
2. 001 生产端归属未定，或实现方案会改变 §2.4 字段集。
3. 003 Principal／Decision 升版导致 002 不可消费且无失败关闭。
4. 发现 002 自行计算闭包或伪造 digest 的实现路径。
5. 任何 Migration 试图在契约接受前创建闭包列／回填。

---

## 5. 实际执行与证据（DESIGN-E0）

### 5.1 C-06 机读检查（18 项）

**执行方式**：项目 Node v24.19.0，只读解析 I-01／I-03／I-06／I-08／I-09／I-13 与 001 切片／代码；不写文件、不连数据库。**结果：8 PASS／10 FAIL。**

| 结果 | 检查 | 事实 |
|---|---|---|
| PASS | M-01 | 7 个 C-06 字段齐全 |
| PASS | M-02 | `frozenPayload` 绑定 snapshotId＋digest |
| FAIL | M-03 | 契约缺 `ownerVersionId`／`closureDigest`／`algorithmVersion` |
| FAIL | M-04 | 闭包节点与 `assets[]` 字段名／必填集不匹配 |
| PASS | M-05 | 知识快照字段一致 |
| PASS | M-06 | 4 个闭包 Action＋`rbr.package.create` 已注册 |
| PASS | M-07 | 001／003 Principal 12/12 |
| PASS | M-08 | 001／003 Decision 12/12 |
| PASS | M-09 | 5 字段投影已声明 |
| FAIL | M-10 | 投影 kind 4 类 vs 003 6 类 |
| FAIL | M-11 | 002 `createdBy.kind` 4 类 vs 003 6 类 |
| FAIL | M-12 | 002 只接受 `decision-v1` |
| FAIL | M-13 | 002 不持久化 ACL／兼容／consume 决策 |
| PASS（假阳性） | M-14 | 契约声明 consume decisionId 落库，消费方无字段 |
| FAIL | M-15 | 7/13 输入哈希漂移 |
| FAIL | M-16 | 001 切片无生产端 |
| FAIL | M-17 | 契约 `status=proposed` |
| FAIL | M-18 | `asset-production.ts` 无端点 |

### 5.2 输入哈希漂移（对照 2026-11-12 结果）

| 文件 | 2026-11-12 记录 | 当前 | 结论 |
|---|---|---|---|
| `EAAGP-001/adr-contract-drafts.md` | `cb0555…` | `132c6b…` | 漂移 |
| `EAAGP-001/data-contracts.schema.json` | `f41a54…` | `1f3898…` | 漂移 |
| `EAAGP-002/data-contracts.schema.json` | `b08c0b…` | `47f574…` | 漂移 |
| `EAAGP-003/permission-matrix.md` | `d15a13…` | `766f1b…` | 漂移 |
| `EAAGP-003/data-structures.md` | `acf291…` | `05ec44…` | 漂移 |
| `EAAGP-003/data-contracts.schema.json` | `6af279…` | `1910e8…` | 漂移 |
| `EAAGP-003/human-decision-checklist.md` | `c613c7…` | `97b0c2…` | 漂移 |
| 其余 6 个 | — | — | 一致 |
| **汇总** | **13** | **6 一致／7 漂移** | **旧 C-06 PASS 不可直接沿用** |

### 5.3 静态事实

| 事实 | 证据 |
|---|---|
| `batch-consume-check`／`resolveRoleClosure` 在 `governance/src` 0 命中 | 全文检索 |
| `freezeAssetVersion` 的 versionId = `${assetId}@${version}` | [asset-production.ts](../../../governance/src/asset-production.ts):73 |
| 001 `role_definition`／`role_package` 现存列无 `tenant_id`／`frozen`／`frozenPayload` | [migration-v31.sql](../../../governance/db/migration-v31.sql):59-69；Dev P1-7 |
| 002 现有 `POST/GET /api/v1/roles`、`POST /api/v1/roles/:id/packages` | `v1.ts`；implementation-slices §11.2 |
| 002 文档对 C-06 的矛盾 | `architecture-design-package.md:135,779,807` 写「未接受」；`adr-contract-drafts.md:341-347` 写「已 PASS」 |

### 5.4 可复算闭包向量（E0，不是生产证据）

输入（与 [ast_scenarios.py](../validation/ast_scenarios.py):449-492 同形，ID 使用契约示例形态）：

```json
{
  "nodes": [
    {"versionId":"av_001","contentDigest":"sha256:aaaaaaaa…","canonicalKind":"skill","lifecycleStatus":"ACTIVE","ownerTenantId":"tenant_a"},
    {"versionId":"av_002","contentDigest":"sha256:bbbbbbbb…","canonicalKind":"skill","lifecycleStatus":"ACTIVE","ownerTenantId":"tenant_b"},
    {"versionId":"av_schema","contentDigest":"sha256:cccccccc…","canonicalKind":"schema","lifecycleStatus":"ACTIVE","ownerTenantId":"tenant_b"}
  ],
  "edges": [
    {"sourceVersionId":"av_002","targetVersionId":"av_001","relationType":"derived"},
    {"sourceVersionId":"av_002","targetVersionId":"av_schema","relationType":"hard"}
  ],
  "knowledgeSnapshots":[{"snapshotId":"ks_1","contentDigest":"sha256:kkkk…","aclDigest":"sha256:qqqq…"}],
  "compatibilityResults":[{"subjectVersionId":"av_schema","validationId":"sval_1","result":"compatible","validatorVersion":"jsonschema-validator-v1"}],
  "aclDecisions":[
    {"versionId":"av_001","action":"ast.version.read","effect":"PERMIT","reasonCode":"EXPLICIT_SHARE_GRANT_READ","decisionId":"dec_001"},
    {"versionId":"av_002","action":"ast.version.read","effect":"PERMIT","reasonCode":"OWNER_SAME_TENANT","decisionId":"dec_002"},
    {"versionId":"av_schema","action":"ast.version.read","effect":"PERMIT","reasonCode":"OWNER_SAME_TENANT","decisionId":"dec_003"}
  ],
  "algorithmVersion":"closure-v1"
}
```

计算（Node 24，canonical＝key 升序、无空格、UTF-8；排序规则见 §2.3）：

```text
dependencyDigest = sha256:ceb68ebd9992ca4bb1d7900684ce6d7d12f90b8015448024eea9ff7448033517
closureSnapshotId = dcs_ceb68ebd9992ca4b
closureDigest     = sha256:1108e54b200cf055b18685fcc42f3bba9608a0c479ab851689092974088dce05
```

> 该向量用于验证 canonical／排序／截断规则；不证明真实 AST 生产端、数据库或节点。复算时的完整取值为：`av_001.contentDigest = "sha256:" + 64 个 "a"`，`av_002` 用 64 个 `"b"`，`av_schema` 用 64 个 `"c"`，`ks_1.contentDigest` 用 64 个 `"k"`，`ks_1.aclDigest` 用 64 个 `"q"`；其余字段与上方 JSON 完全一致。任何人可在项目 Node 下复算。

---

## 6. NOT RUN

以下均为 **NOT RUN**，不得据本文件推断为已执行、已通过或已验收：

1. `npm test`／`npm run test:core`／`npm run test:ui`：未执行（本卡只读设计）。
2. `python .tasks/review/validation/run_validation.py --domain all`：未执行；该脚本会改写三包 `scenario-validation-report.md` 与 `results/*.json`，超出「只写 1 个文件」边界。
3. `python .tasks/review/cross-domain-joint-review-check.py`：未执行；会改写共享 `cross-domain-joint-review-results.json`。本文件只做只读静态复算，不代替重跑。
4. 真实 AST 闭包计算、`batch-consume-check` HTTP 调用、Fastify 路由启动：未执行（端点不存在）。
5. PostgreSQL Migration、expand／backfill、不可变约束实测：未执行。
6. 数据库直连 UPDATE／DELETE 冻结内容、并发冻结、revision CAS：未执行。
7. 浏览器 Role Studio／闭包预览／错误态：未执行。
8. 真实 DSH 节点、对象存储、Fleet／Runtime、SEC PDP 联调：未执行。
9. Manager 对 C-06 的接受、001／003 owner 书面确认、QA 独立验收、Human 目标设计验收：均未发生。
10. 实施 Task Order 批准、生产发布、E1～E3：均未发生。
11. 本文件 §5.4 向量只由 Node 本地复算；未与 001 生产实现比对。

---

## 7. 待裁定与下一步

### 7.1 Manager

1. 裁定 D-S0-01～D-S0-08；优先 D-S0-01（契约接受）、D-S0-03（ID）、D-S0-04（Principal）、D-S0-08（生产端归属）。
2. 决定 C-06 是否要求 M-01～M-18 全 PASS，还是允许「带失败的接受」；若允许，必须写明例外、失败关闭行为与目标版本。
3. 明确 001 生产端切片归属与排期（G-DEP-01），否则 002 只能停在 B 阶段。
4. 统一 002 文档口径（G-DEP-10）；不再让 `adr-contract-drafts.md` 的「已 PASS」与 `architecture-design-package.md` 的「未接受」并存。

### 7.2 EAAGP-001（AST）

1. 接受或修订 `role-closure-contract.json`：补 `ownerVersionId`／`closureDigest`／`algorithmVersion`；写死 snapshotId 派生；定义 `knowledgeSnapshots.aclDigest`；补 `evaluationEvidence`／`evaluationDigest`（D-S0-05）；裁定 derived 遍历（D-S0-06）。
2. 实现 `POST /api/v1/asset-versions/batch-consume-check` + 快照持久化 + 回查；补切片与 Task Order。
3. 定义 `compatibilityResults` 来源（验证运行→`validationId`）与知识 ACL 的 Action（D-S0-07）。
4. 修正 versionId 形态与 schema 正则（D-S0-03）。

### 7.3 EAAGP-003（SEC）

1. 确认 Principal／Decision 投影规则；确认 002 接受 `decision-v2` 或明确 v1-only + 失败关闭。
2. 确认 `kcx.snapshot.read` 用于知识 ACL；如需放宽 `aclDecision.action` 域，按契约变更流程处理。
3. 保持 Action 注册表为唯一来源；C-06 的 4 个 Action 已注册；快照回查可复用 `ast.dependency.readgraph`，若需独立权限点则新增 `ast.closure.read` 并走注册流程。

### 7.4 EAAGP-002（RBR）

1. 在 C-06 接受后更新 `architecture-design-package.md` §4.2／§15.1／§16、`data-structures.md` §2.2、`sequence-diagrams.md` 的「未接受」旧文案；**本文件不改这些正文**。
2. 补消费端证据持久化（G-AST-04／G-DEP-09）；补 `createdBy.kind` 与 Decision v2（G-DEP-11／12）。
3. 按 §4.3 的 B 阶段先做非闭包增量；不得在 G2 前创建闭包列或回填。
4. 冻结实现前重跑 §5.1 检查并记录输入哈希。

---

## 附录 A：字段映射表（closure → 002 → Artifact）

| 闭包字段 | 002 `frozenPayload` | 002 `assets[]` | `artifactManifest` | 说明 |
|---|---|---|---|---|
| `closureSnapshotId` | `dependencyClosureSnapshotId` | — | — | 必填；字符串 |
| `dependencyDigest` | `dependencyDigest` | — | `dependencyDigest` | 三处必须相同 |
| `closureSchemaVersion` | —（校验） | — | — | 只接受 `closure-v1` |
| `resolvedAt` | —（审计） | — | — | 记录解析时间 |
| `nodes[].versionId` | — | `assetVersionId` | — | 需 ID 形态裁定（D-S0-03） |
| `nodes[].contentDigest` | — | `contentDigest` | — | 逐版本固定 |
| `nodes[].canonicalKind` | — | —（可由 RoleDefinition 推导） | — | 只作校验 |
| `nodes[].lifecycleStatus` | —（校验） | — | — | 必须 ACTIVE |
| `nodes[].ownerTenantId` | —（校验） | — | — | 不得与 `selectedTenantId` 混用 |
| `knowledgeSnapshots[]` | `knowledgeSnapshots[]` | — | — | 三字段同构 |
| `compatibilityResults[]` | —（门禁输入） | — | — | `incompatible/unknown` 拒绝 |
| `aclDecisions[]` | —（证据） | — | — | 002 需持久化 decisionId（G-AST-04） |
| `consumeDecisions[]` | —（证据） | — | — | 002 需持久化 decisionId（M-13） |
| `evaluationEvidence[]`（建议） | —（门禁／失效） | — | — | D-S0-05 |
| `algorithmVersion` | —（校验） | — | — | 升级使旧包失效 |

**`assets[]` 必填补齐规则（当前缺口 M-04）**：

1. `assetVersionId` ← `nodes[].versionId`。
2. `contentDigest` ← `nodes[].contentDigest`。
3. `usageType` ← RoleDefinition `assetRequirements[].usageType`（服务端按 versionId 关联；不得由客户端传）。
4. `sequence` ← RoleDefinition `assetRequirements[].sequence`；根版本必须出现在 `assets[]`。
5. 若同一 versionId 在 RoleDefinition 中出现多次，按最小 `sequence` 去重，并保留全部引用关系为审计证据。

## 附录 B：失败码映射

| 闭包码（001） | HTTP | RBR 错误码（建议） | UI 文案（建议） | 可重试 |
|---|---|---|---|---|
| `AUTHENTICATION_REQUIRED` | 401 | `AUTHENTICATION_REQUIRED` | 请重新登录 | 否 |
| `AUTHORIZATION_UNAVAILABLE` | 503 | `AUTHORIZATION_UNAVAILABLE` | 权限服务暂不可用，未冻结 | 是 |
| `CONSUME_DENIED` | 403 | `ASSET_CONSUME_DENIED` | 无该资产的使用授权 | 否 |
| `CLOSURE_INCOMPLETE` | 422 | `DEPENDENCY_NOT_CLOSED` | 依赖不完整或已撤权 | 修复后 |
| `CLOSURE_MISMATCH` | 409 | `CLOSURE_MISMATCH` | 闭包与权威不一致 | 否 |
| `EVALUATION_INVALID` | 422 | `EVALUATION_INVALID` | 评估证据无效 | 否 |
| `DEPRECATED_VERSION` | 422 | `DEPRECATED_VERSION` | 含已废弃版本 | 否 |
| `CLOSURE_MISSING_TARGET` | 422 | `DEPENDENCY_NOT_FOUND` | 依赖版本不存在 | 否 |
| `CLOSURE_INCOMPATIBLE` | 422 | `INCOMPATIBLE_RUNTIME` | 依赖不兼容 | 否 |
| `CLOSURE_CYCLE` | 422 | `DEPENDENCY_CYCLE` | 依赖成环 | 否 |
| `CLOSURE_SCHEMA_UNSUPPORTED` | 422 | `C06_CONTRACT_INCOMPLETE` | 闭包契约版本不支持 | 否 |
| `CLOSURE_SNAPSHOT_PERSIST_FAILED` | 500 | `CLOSURE_UNAVAILABLE` | 闭包不可用，未冻结 | 是 |
| （消费端）缺字段／未知版本 | 409 | `C06_CONTRACT_INCOMPLETE` | 闭包契约不完整 | 否 |
| （消费端）digest 变化 | 409 | `CLOSURE_STALE`（建议） | 闭包已变化，请重新冻结 | 重新冻结 |

> 新增码（`CLOSURE_MISSING_TARGET`、`CLOSURE_INCOMPATIBLE`、`CLOSURE_CYCLE`、`CLOSURE_SCHEMA_UNSUPPORTED`、`CLOSURE_SNAPSHOT_PERSIST_FAILED`、`CLOSURE_STALE`）需 001／002 owner 接受；在未接受前，可按最接近的既有码失败关闭，但不得静默成功。

## 附录 C：机器检查复现口径

本文件 §5.1 的 18 项检查可用同一口径复现：

1. 解析 I-01、I-03、I-06、I-08、I-09、I-13；比较必填集／字段名／枚举／状态。
2. 对 I-13 的 `inputSha256` 逐项重算当前文件哈希。
3. 在 001 `implementation-slices.md` 检索 `batch-consume-check|resolveRoleClosure`。
4. 在 `governance/src/asset-production.ts` 检索同名字符串。
5. 输出每项 `PASS/FAIL` 与事实；不写文件。

复现时应使用项目 Node（`C:\Program Files\nodejs\node.exe`），并对输出记录执行时间与输入哈希；若输入变化，旧结果自动作废。

---

## 变更记录

| 日期 | 版本 | 变更 | 状态 |
|---|---|---|---|
| 2026-11-17 | v1 | 首次提交 C-06 主合同、AST 闭包接口、001／003 依赖字段集、S0 判据、18 项机读检查与 NOT RUN | `SUBMITTED_FOR_ACCEPTANCE` |
