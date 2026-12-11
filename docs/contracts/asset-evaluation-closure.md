# 资产评估闭包契约（assetEvaluationClosure / closure_digest）

- 文档状态：`proposed`（契约文档；实现已落地于 `a117bb2e`，工作区另有未提交增量：`assets[].digest` 别名——见 §3/§9 D-2；**本文件只固化口径，不改代码**）
- 日期：2026-11-23
- 任务：E3-7 #2（闭包结构化，已由 lead 实现并部署验证）+ task-3 文档固化
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：[E3-7 代码事实核对](../E3-7-代码事实核对-2026-11-23.md) §2.2/§2.3/§5、[E3-7 验收单与实施计划](../E3-7-验收单与实施计划-2026-11-23.md) §4、[migration-v49-artifact-closure.sql](../../governance/db/migration-v49-artifact-closure.sql)
- 代码事实（权威，逐项给 `file:line`；行号基于 2026-11-23 工作区快照，含未提交改动，提交后可能漂移）：
  - 结构构建：[asset-production.ts](../../governance/src/asset-production.ts) `buildAssetEvaluationClosure` L179–217；`declaredAssetTotal` L152。
  - 生成/落库：`runArtifactEvaluation` L219–294（closure 写入 `checks` 第 4 项 L254–260、`evaluation_runs.closure/closure_digest` L287–289）。
  - 审批强制：`assertArtifactApprovedEvaluation` L379–394；approve 路由 [v1.ts](../../governance/src/v1.ts) L293–319。
  - ReleaseManifest 绑定：`issueReleaseManifest` L576–645（`evaluationDigest` L602）。

## 1. 范围与定位

`assetEvaluationClosure` 是**产物评估（artifact evaluation）对 RolePackage 所引用资产的闭包快照**：逐项固定「精确 assetVersionId + version + contentDigest + 资产级评估 id」，并校验「声明的资产总数 == 实际引用行数」。

它回答三个问题：

1. 这次产物评估**基于哪些资产的哪些精确版本与内容摘要**？
2. 这些资产**是否都通过了资产级技术评估**（`asset_evaluation_runs.status='passed'` 且 `content_digest` 一致）？
3. 评估当时**声明的资产是否全部被真正引用**（防止「声明了 3 个 skill，只引用 1 个也通过」）？

`closure_digest` 是该闭包快照的 canonical 摘要，用于审计与绑定；**审批与 Manifest 绑定以评估状态 + 绑定 digest 为主**（见 §7）。

## 2. 数据载体（代码事实）

| 载体 | 位置 | 说明 |
|---|---|---|
| `evaluation_runs.closure` | `JSONB`（migration-v49） | 结构化闭包对象；历史行为 `NULL`（expand-only 兼容） |
| `evaluation_runs.closure_digest` | `TEXT`（migration-v49） | `digestContent(closure)`；历史行为 `NULL` |
| `evaluation_runs.checks[]` | 既有 `JSONB` | 同一 closure 对象同时作为 `checks` 的第 4 项写入（L254–260） |
| `evaluation_runs.status` | 既有列 | `passed` / `failed`；闭包失败会使该项 `passed=false` → 整体 `failed` |
| `gate_decisions` | 既有表 | 每次产物评估写 `decision=passed/failed`，`reasons={checks}`（L291） |

> 历史兼容：v49 之前创建的 `evaluation_runs` 行 `closure/closure_digest` 为 `NULL`；读取侧/审批侧不得因 NULL 直接崩溃，也不得把 NULL 当作「闭包通过」。E3-7 新建产物评估必须由 `runArtifactEvaluation` 写入非空 closure（验收要求；代码路径天然满足）。

## 3. Schema（实际实现，`eaagp.asset-evaluation-closure/v1`）

```json
{
  "key": "assetEvaluationClosure",
  "passed": true,
  "status": "passed",
  "evaluatedAt": "2026-11-23T10:00:00.000Z",
  "artifactDigest": "sha256:...",
  "declaredTotal": 2,
  "referencedTotal": 2,
  "assets": [
    {
      "assetId": "skill.quality.anomaly-analysis",
      "assetVersionId": "av.quality.anomaly.1",
      "version": "1.0.0",
      "contentDigest": "sha256:...",
      "digest": "sha256:...",
      "usageType": "skills",
      "evaluationId": "aer.quality.anomaly.1",
      "evaluationStatus": "passed"
    },
    {
      "assetId": "skill.quality.spc",
      "assetVersionId": "av.quality.spc.1",
      "version": "1.0.0",
      "contentDigest": "sha256:...",
      "digest": "sha256:...",
      "usageType": "skills",
      "evaluationId": "aer.quality.spc.1",
      "evaluationStatus": "passed"
    }
  ],
  "failures": []
}
```

| 字段 | 类型 | 必填 | 规则（代码事实） |
|---|---|---|---|
| `key` | string | 是 | 固定 `"assetEvaluationClosure"` |
| `passed` | boolean | 是 | `failures.length === 0` |
| `status` | `"passed" \| "failed"` | 是 | `passed ? 'passed' : 'failed'` |
| `evaluatedAt` | RFC3339 string | 是 | 评估生成时刻 `new Date().toISOString()`（**volatile**，见 §5） |
| `artifactDigest` | `sha256:<64hex>` | 是 | 被评估 BuildArtifact 的 `content_digest`（**不是** release digest） |
| `declaredTotal` | number | 是 | `role_package.assets` 中 `skills + tools + contexts + knowledge` 四个数组长度之和（`declaredAssetTotal` L152） |
| `referencedTotal` | number | 是 | `role_package_assets` 实际行数（`refs.length`） |
| `assets[]` | array | 是 | 由 `role_package_assets JOIN asset_version` 生成，按 `asset_version_id` 升序（L228–236） |
| `assets[].assetId` | string\|null | 否 | `asset_version.asset_id` |
| `assets[].assetVersionId` | string | 是 | `role_package_assets.asset_version_id` |
| `assets[].version` | string\|null | 否 | `asset_version.version`（NULL → `CLOSURE_ASSET_UNRESOLVED`） |
| `assets[].contentDigest` | string\|null | 否 | `asset_version.content_digest`（NULL → `CLOSURE_ASSET_UNRESOLVED`）；**消费方以此为准** |
| `assets[].digest` | string\|null | 否 | **工作区未提交增量**：`= contentDigest` 的别名；提交基线 `a117bb2e` 无此字段 |
| `assets[].usageType` | string\|null | 否 | `role_package_assets.usage_type`（`skills`/`tools`/`knowledge`/`contexts`） |
| `assets[].evaluationId` | string\|null | 否 | 同 asset_version 且 **`status='passed'` 且 `content_digest` 相同**的最新一条 `asset_evaluation_runs.id`（查询内子查询）；缺失 → `CLOSURE_ASSET_EVALUATION_MISSING` |
| `assets[].evaluationStatus` | string\|null | 否 | `asset_version.eval_status`（可能为 `passed`/`failed`/`NULL`；不作为唯一判据，须有 `evaluationId`） |
| `failures[]` | string[] | 是 | 失败码去重集合（保持首次出现顺序，`Set` 去重 L201） |

## 4. 生成口径（必须与代码一致）

```text
输入：role_package(id)、build_artifact(id, content_digest)、role_package.assets、role_package_assets 行
1. declaredTotal = len(assets.skills) + len(assets.tools) + len(assets.contexts) + len(assets.knowledge)
2. 查询 role_package_assets JOIN asset_version（L228–236），逐行生成 assets[]：
   - 若 assetVersionId / version / contentDigest 任一缺失 → failures += CLOSURE_ASSET_UNRESOLVED
   - 若 eval_status != 'passed' 或 evaluationId 为空 → failures += CLOSURE_ASSET_EVALUATION_MISSING
   - assets[].digest = contentDigest（工作区未提交别名；提交基线无此字段）
3. 若 refs.length != declaredTotal → failures += CLOSURE_DECLARED_ASSETS_MISMATCH
4. failures 去重；status/passed 由 failures 是否为空决定
5. closure_digest = digestContent(closure)     // canonical JSON
6. checks[3] = closure；passed(整体) = 所有 checks.passed
7. 顺序写 evaluation_runs.closure / closure_digest / status / checks，再写 gate_decisions
   （代码事实：两步为独立 pool.query，无显式 BEGIN/COMMIT；若第二步失败，会留下无 gate 行的评估行，
    审批因缺少 passed gate 而 fail-closed。该行为按现状记录，不在本契约内改造。）
```

**失败码（数据级，非 HTTP 错误码）**

| code | 触发 | 后果 |
|---|---|---|
| `CLOSURE_ASSET_UNRESOLVED` | 引用版本缺少 `version`/`contentDigest`（无法固定精确内容） | closure failed → 评估 failed |
| `CLOSURE_ASSET_EVALUATION_MISSING` | 资产未 passed 或无匹配 `asset_evaluation_runs`（含 digest 不一致） | closure failed → 评估 failed |
| `CLOSURE_DECLARED_ASSETS_MISMATCH` | `declaredTotal != referencedTotal` | closure failed → 评估 failed |

> 这些码**不直接返回给调用方**。`POST /api/v1/evaluation-runs` 返回的评估行包含 `status`、`closure`、`closureDigest`；失败时 `status='failed'`、`closure.status='failed'`、`closure.failures` 列出上述码，`gateDecision='failed'`。

**空闭包语义（重要修正）**

- `declaredTotal=0 && referencedTotal=0` 是**合法**的「无资产岗位包」（例如 `rpkg.001`），closure `passed=true`，**不是缺陷**。
- 真正的缺陷是**声明与实际引用不一致**（`declaredTotal>0` 但 `referencedTotal=0`，或数量不等）→ `CLOSURE_DECLARED_ASSETS_MISMATCH`。
- 该修正来自 [E3-7 验收单与实施计划](../E3-7-验收单与实施计划-2026-11-23.md) §4.1，本契约采纳。

## 5. `closure_digest` 口径与使用边界

```text
closure_digest = "sha256:" + sha256(UTF8(canonicalJson(closure)))
canonicalJson：对象键排序、数组保序、undefined 丢弃、null 保留、无空白（与 compiler.ts 一致）
```

**使用边界（关键，避免误用）**

1. `closure` 内含 `evaluatedAt`（每次评估的当前时间），因此**同一批资产多次评估得到的 `closure_digest` 不同**；它是「本次评估快照的摘要」，**不是内容寻址 digest**。
2. 不得用 `closure_digest` 做跨评估去重/缓存键/内容比对；跨运行比对请用 `artifactDigest + assets[].contentDigest`。
3. `closure_digest` 可用于：评估行防篡改核对、审计留痕、ReleaseManifest `evaluationDigest` 的间接绑定（见 §6）、争议时复核「评估当时闭包」。
4. 同一 `evaluation_runs` 行内，`checks` 中的 closure 与 `closure` 列应完全一致（同一对象写入）；读取侧如发现不一致，以 `closure` 列为准并告警。

## 6. 与 Manifest / 评估绑定 digest 的关系（避免混淆）

| digest | 覆盖内容 | 生成点 | 用途 |
|---|---|---|---|
| `asset_version.content_digest` | 单个资产版本内容 | AST 冻结 | 资产内容寻址 |
| `asset_evaluation_runs.content_digest` | 被评估的资产版本内容 | 资产评估 | 资产级评估绑定 |
| `build_artifact.content_digest` | DSH 构建产物（patch+refs+compiler/runtime） | compiler | 产物内容寻址 |
| `evaluation_runs.closure_digest` | 本次产物评估的闭包快照（含 `evaluatedAt`） | 本契约 | 闭包审计/绑定 |
| `evaluation_runs` applicability 的 `evaluationBindingDigest` | Artifact/Dataset/Gate/Runtime/Baseline | `computeEvaluationBindingDigest`（L311–320） | 评估是否 CURRENT |
| `ReleaseManifest.evaluationDigest` | `{id, contentDigest, datasetVersion, gateVersion, status, checks}`（checks 内含 closure） | `issueReleaseManifest` L602 | Manifest 绑定评估证据 |

要点：

- **Manifest 不直接签 `closure_digest`**；它签 `evaluationDigest`，而 `evaluationDigest` 覆盖 `checks`（含 closure 对象）→ 闭包被**传递绑定**。因此闭包内容变化会改变 `evaluationDigest`（即使 closure_digest 未直接出现在 Manifest 中）。
- `closure_digest` 是独立列，供审计/查询；不等同于 `evaluationDigest`。

## 7. 审批强制条件（与代码事实）

### 7.1 实际强制链（approve）

`POST /api/v1/package-releases/:id/approve`（v1.ts L293–319）在事务内：

1. `assertArtifactApprovedEvaluation(client, artifact_id, content_digest)`（L302）：
   - 候选 = `evaluation_runs` 中 `artifact_id` 与 `content_digest` **精确匹配**、`status='passed'`、且存在 `gate_decisions.decision='passed'` 的记录（L382–387）；
   - 取最新一条 `applicability=CURRENT`（按 binding digest / latest evaluation 判定，L389–391）；
   - 无候选 → `409 ARTIFACT_EVALUATION_REQUIRED`；有候选但均非 CURRENT → `409 EVALUATION_STALE`。
2. 固定 `evaluation_run_id`、签名（`signPackageRelease`）、状态转 `APPROVED`、写 Outbox（L303–311）。

**因此闭包失败的影响路径**：closure failed → `closure.passed=false` → `checks.every` false → `evaluation_runs.status='failed'` → `gate_decisions.decision='failed'` → 审批无 passed 候选 → **409**。这就是「闭包失败 → 评估 failed → 审批 409」的实际机制。

### 7.2 代码事实中的边界（与验收计划草稿的差异）

| 项 | 验收计划 §4.4 期望 | 当前代码事实 | 契约口径 |
|---|---|---|---|
| 审批时单独复核 `closure_digest` | 建议「closure_digest 非空则复核」 | **未实现**：approve 不读取 `closure/closure_digest`；依赖评估 status + gate + applicability | 以 status/gate/applicability 为强制条件；closure_digest 为审计证据。是否加严由后续 Task Order 决定（见 §9 D-1） |
| 历史 NULL closure | 「记 warning 不阻断」 | **未实现 warning**；null closure 也能通过（若 status/gate/applicability 满足） | 兼容现状；E3-7 新建评估必须非空（验收要求，非审批强制） |
| 闭包失败独立审计事件 | 计划「拒绝审计（顺带补 P1）」 | **未看到** `runArtifactEvaluation` 写 `asset_audit_event`；失败事实在 evaluation 行/checks/gate_decisions 中 | 以评估行 + gate_decisions 为审计证据；独立审计事件列为待办 |
| 评估读接口 | 未明确 | `GET /api/v1/evaluation-runs` 返回 `SELECT *`，包含 `closure/closure_digest` | 可用于查询闭包；租户过滤依赖既有实现（不在本契约扩张） |

### 7.3 契约要求的审批前置（汇总）

一次 Release 审批必须同时满足：

1. `package_release.artifact_id` 与 `content_digest` 指向精确构建产物；
2. 存在**精确 artifact+digest** 的 `evaluation_runs.status='passed'`；
3. 该评估存在 `gate_decisions.decision='passed'`；
4. 该评估 `applicability=CURRENT`（绑定 digest 未变、无更新的同绑定失败评估）；
5. 闭包（若存在）必须 `passed=true`（由 2 自然蕴含；闭包失败必为 failed，不满足 2）；
6. 历史 NULL closure 兼容（不因缺闭包直接判 failed，但 E3-7 新评估不得为 NULL）。

## 8. 失败语义与调用方处理

| 场景 | 评估返回 | 调用方（发布/审批）表现 |
|---|---|---|
| 声明数与引用数不一致 | `status=failed`，`closure.failures=[CLOSURE_DECLARED_ASSETS_MISMATCH]` | 不可审批；`ARTIFACT_EVALUATION_REQUIRED` |
| 资产版本不可解析（缺 version/contentDigest） | failed，`CLOSURE_ASSET_UNRESOLVED` | 不可审批 |
| 资产未过资产级评估 / digest 不一致 | failed，`CLOSURE_ASSET_EVALUATION_MISSING` | 不可审批 |
| 闭包通过但其他 check 失败（可复现构建/运行时固定/依赖清单/秘密扫描） | failed（非 closure 失败） | 不可审批；需看 `checks` 定位 |
| 闭包通过、其他 check 通过 | `status=passed` | 可进入审批（仍需 digest/applicability 校验） |
| 历史 NULL closure（v49 前） | 无 closure 字段/为 NULL | 兼容；建议补评估（见 §9） |

**禁止**：把 closure `failures` 当 HTTP 错误码透传给前端；对外统一用评估状态与审批错误码（现有 `ARTIFACT_EVALUATION_REQUIRED` / `EVALUATION_STALE`），闭包细节在评估详情/审计中展示。

## 9. 与既有文档/验收计划的差异登记

| # | 差异 | 代码事实 | 处理 |
|---|---|---|---|
| D-1 | 审批不单独校验 `closure_digest` | approve 仅用 status/gate/applicability | 契约以代码为准；加严建议列入后续 Task Order（非 E3-7 必需） |
| D-2 | 闭包字段名 | 实现为 `declaredTotal/referencedTotal/assets[]{contentDigest,digest(工作区新增),usageType}`；**无 `declared{skills...}` 结构** | 契约采用实现字段；验收计划 §4.2 的字段名为草案，应更新；消费方以 `contentDigest` 为准，`digest` 为兼容别名 |
| D-3 | 失败码命名 | 实现为 `CLOSURE_DECLARED_ASSETS_MISMATCH` / `CLOSURE_ASSET_UNRESOLVED` / `CLOSURE_ASSET_EVALUATION_MISSING` | 契约采用实现命名；计划 §4.3 的 `CLOSURE_DECLARED_ASSETS_MISSING`/`CLOSURE_ASSET_DIGEST_MISMATCH` 作废 |
| D-4 | 存储位置 | closure 同时写 `checks[]` 与独立列；非独立表 | 契约按双写描述；读取以独立列为准 |
| D-5 | 空闭包语义 | 空包合法（declared=0/ref=0 通过） | 已按计划 §4.1 修正采纳 |
| D-6 | 独立失败审计事件 | 未见实现 | 列为待办；当前以 evaluation/gate_decisions 为证据 |
| D-7 | `closure_digest` 稳定性 | 含 `evaluatedAt`，跨评估不稳定 | 契约明确禁止跨运行去重使用 |
| D-8 | 资产级评估 id 选取 | 取「同 content_digest 的最新 passed」；校验 `eval_status` + `evaluationId` 双条件 | 契约按此描述；仅 `eval_status='passed'` 但无评估行 → failure |
| D-9 | `declaredTotal` 统计范围 | 仅 `skills/tools/contexts/knowledge` 四键 | role_package.assets 其他键不计入；若未来新增 usage 类型需同步扩展（否则引用行数可能 > 声明数） |

## 10. 一致性自查（对照 `docs/E3-7-代码事实核对`）

| 事实核对结论 | 本契约 |
|---|---|
| §2.2 R03：旧闭包只有 `{id,passed}` | 已记录为历史；新结构见 §3 |
| §3 契约表：闭包存于 checks、无 digest 校验 | 已按 v49/实现更新；closure_digest 已落列；审批不单独校验的差异见 D-1 |
| §2.3 R05：审批绑定 artifact digest + passed 评估 | §7.1 准确描述；补充 gate/applicability |
| §4 #1「闭包为空即空过」 | §4「空闭包语义」修正为「declared=0/ref=0 合法」 |
| §4 #2「闭包无 digest」 | 已由 v49 + 本契约解决（closure_digest） |
| §5 P0 #2 建议结构 | 与本契约 §3 有字段差异，已登记 D-2/D-3，以代码为准 |

## 11. NOT RUN

- 未运行 `runArtifactEvaluation`、未查询真实 `evaluation_runs.closure`、未验证 v49 迁移在生产库已应用（仅核对代码与迁移文件）。
- 未验证审批拒绝的端到端表现；未验证 `GET /api/v1/evaluation-runs` 的租户过滤。
- 本契约不构成实施授权；审批加严（D-1）与独立审计事件（D-6）需另建 Task Order。
