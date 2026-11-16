# T4-CGATE 交付报告 — C-01～C-07 跨域门禁增量扩展（提案）

- 任务：`T4-CGATE`（P0，Task Order 状态 READY，Human 2026-11-11 批准）
- 角色：SEC Full-stack Developer Agent
- 日期：2026-11-12
- 分支／基线：`feat/eaagp001-ontology-skill` @ `b65b784`（开工前 HEAD，未变）
- 平台：win32／Git Bash／Python 3.15.1／Node v24.18.0，工作目录 `E:\work\deepseek harness`
- 证据级别：**DESIGN-E0 设计层提案**；未触碰生产代码、Migration、路由与配置；**未 commit、未 push**
- 主责目录：`.tasks/review/EAAGP-003/`、`.tasks/review/validation/`、`docs/adr/`（本任务实际未修改 `docs/adr/`，ADR-8～14 已存在且只读引用）

## 1. 变更清单（按门禁项）

### C-01 Action 注册表扩展 + market-install 退役

| 文件 | 变更 |
|---|---|
| [action-registry.json](./action-registry.json) | 132 → **171** Action（新增 36 个 `mkt.*` + 3 个 `dsh.*`）；`schemaVersion` → `action-registry-v2`，`aliasVersion` → `aliases-v2`，**`registryId` 保持 `eaagp-action-registry-2026-11-06` 不变**；新增 `v2Changes` 说明与 `retirements` 块（4 条）；`mkt.install.request/approve/execute` 标 `status=deprecated`，其旧别名 `market.install.*` 保留仅供回放 |
| [action-registry.schema.json](./action-registry.schema.json) | `domain` 枚举与 `action.pattern` 加入 `dsh`；新增可选 `v2Changes`；新增 `$defs.retirement`（`kind`／`replacedBy`／`adr`／`scope` 必填，`scope ∈ newWritesForbidden／readAndReplayOnly`）；顶层 `required` 未扩，v1 注册表文档继续通过 |
| [permission-matrix.md](./permission-matrix.md) | §1 域清单加入 `dsh`；§2 `market.install.*` 三行改为退役只读映射；§2.1 同步 MKT 全 42 条并新增 DSH 3 条；§3.4 补 16 行 MKT 目标 Action 矩阵（全部标注"无路由，默认拒绝"）；新增 §3.4.1 DSH 资源域 |
| [sec_scenarios.py](../validation/sec_scenarios.py) | L22 `ACTION_PATTERN` 加入 `dsh`（否则注册表加载即 `ACTION_INVALID_CANONICAL`，22 个 SEC 场景全崩） |
| [cross-domain-joint-review-check.py](../cross-domain-joint-review-check.py) | L57 `canonical_pattern` 加入 `dsh`（Manager 确认项 A 明确授权） |

退役映射：`market-install`（approvalKind）→ `market-agent-grant`／`market-automation-subscribe`，`scope=readAndReplayOnly`，ADR-13；`mkt.install.execute／request／approve`（action）→ `mkt.grant.*`／`mkt.automation.subscribe`，`scope=newWritesForbidden`。

AC-1「旧名映射」口径：39 个新增 v2.1 Action **没有历史名称**，因此 aliases 为空——这不是遗漏，MKT v1 只存在 6 个 Action；文档中出现的 `market.listing.enabled` 等是特性开关／事件名，不得当别名。新 Action 的权威映射是路由表（R-01～R-08／T-01～T-05／E-01～E-06／G-09），已落入权限矩阵 §3.4／§3.4.1 与 C-05 向量草案的 `routeTemplates`。

### C-02 Principal／Decision Schema v2（向后兼容）

| 位置 | 变更 |
|---|---|
| `$defs.principal` | `schemaVersion` `const` → `enum[principal-v1, principal-v2]`；`kind` 4 → **6**（+`org-position`、`dsh-resource`）；`authn.method` +`dsh-resource-attestation`；新增**可选** `subjectRef`／`orgPositionIds`／`resourceDigest` |
| `$defs.decision` | `schemaVersion` `const` → `enum[decision-v1, decision-v2]`；新增**可选** `decisionType`（8 值：authorize／grant／revoke／subscribe／approve／terminate／review／dispatch）、`subjectKind`／`subjectId`／`action`（含 `dsh` 模式）／`reasonCodes` |
| `$defs.idempotencyRecord`／`$defs.auditEvent` | `actorKind`／`actorType` 枚举随 Principal.kind 同步 4 → 6 |
| 文档 | [data-structures.md](./data-structures.md) §2 字段表＋新增 §2.2（扩展方式、版本协商、kind 语义、与 SEC-EXT-01/02 映射、缓存与重评、退役边界、回滚） |

**不新增任何必填字段**（Principal 12 项、Decision 12 项不变）；v1 数据继续通过同一 Schema——EAAGP-001 参考模型仍产出 `principal-v1` 且 14/14 PASS，即为兼容性实测证据。

### C-03 三类审批 kind 与 payload 校验

- `approvalRequest.schemaVersion` → `enum[approval-v1, approval-v2]`；`kind` 4 → **7**（新增 `market-listing-review`／`market-agent-grant`／`market-automation-subscribe`，`market-install` 保留只读）；`action` 模式加入 `dsh`。
- 新增 3 个 payload `$defs`：`approvalPayloadMarketListingReview`、`approvalPayloadMarketAgentGrant`、`approvalPayloadMarketAutomationSubscribe`，字段取自 MKT 权威契约（GR-INV-01～04 固定版本／能力子集／岗位；trigger 类型、templateDigest、parameterDigest、maxRuns、reviewMode）。
- [data-structures.md](./data-structures.md) §3.1.1 登记 kind→Action→payload→nonce 一次性消费绑定表，并显式说明**不用 `oneOf`／`anyOf` 表达分派**（本仓库手写校验器不求值组合子，用组合子只会造成常量自证）。
- `approvalRequest` 必填 24 项未变，C-03 机读判定（RBR 投影字段完备性）不受影响。

### C-04 运行中会话／DSH 资源撤权参数落地

- [human-decision-checklist.md](./human-decision-checklist.md) H-SEC-02：把"已部署实例撤权政策"从"仅禁止新运行"改为 M-07 口径（运行中会话与 DSH 资源立即终止＋安全点＋partial），并新增「C-04 落地」参数表 11 行：在线 ≤5s、离线 fail-closed（短 TTL 到期即停）、高风险 ≤45s、`SP0`≤1s／`SP1`≤30s／`SP2`≤5s＋executor／`SP3`、`terminationGraceMs` 默认 10000ms、partial 语义、不可逆副作用不回滚、DSH 资源 epoch／密钥版本、岗位失效、Listing 下架不自动终止、审计字段清单。
- H-SEC-06 增补交叉引用；[architecture-design-package.md](./architecture-design-package.md) §4.3 新增第 6 条（收敛口径＋"未实测不得当 SLA"）。
- 门禁要求的 4 个参数行与非空判定、以及"H-SEC-01～08 全部按推荐选项 A 批准"字面串均保持有效。

### C-05 MKT 幂等向量

- 新增 [idempotency-vector-mkt-draft.json](./idempotency-vector-mkt-draft.json)：`status=PROPOSED_MKT_DRAFT_NOT_SHARED_AUTHORITY`，9 个向量 `MKT-IDEM-01～09`，同一六段唯一键与同一 canonical 算法，`requestHash` 全部由 `validation/common.py::digest` **实算并复算校验**（0 mismatch）；覆盖岗位／资源主体隔离（对应 C-02 新 kind）、DSH 注册重试、订阅参数变更重审、路由模板归一、退役 `market-install` 全局 key 隔离。
- 与共享权威文件既有 8 个 `IDEM-*` **ID 零重叠、内容零修改**；`routeTemplates` 5 条逐条对账到注册表 canonical Action。
- 文档：data-structures.md 新增 §5.1、[adr-contract-drafts.md](./adr-contract-drafts.md) §10 顺序／向量段、[verification-guide.md](./verification-guide.md) 第 6 行。

### C-06 Manifest 引用 RBR／AST 权威 digest（消费方扩展）

- [data-structures.md](./data-structures.md) 新增 §3.3：市场类审批与 SessionManifest／ReleaseManifest／ToolGrant 的 canonicalPayload 必须**同时**携带 RBR 侧（`releaseId`／`releaseContentDigest`／`artifactId`／`contentDigest`）与 AST 侧（`dependencyClosureSnapshotId`／`dependencyDigest`）事实，缺任一侧默认拒绝；`payloadHash` 单点锁住两侧，任一 digest 变化产生新 Request＋新 nonce。
- 权威字段名逐一核对 AST 侧 `$defs.dependencyClosure`（13 字段）与 [role-closure-contract.json](../EAAGP-001/role-closure-contract.json)（`closure-v1`）；`partial`／`truncated` 为真时不得当完整闭包使用。
- SEC 只做消费方校验，**未修改 AST／RBR 任何文件**；C-06 门禁（exit gate）继续由 AST 闭包字段与契约文件存在性判定。

### C-07 Migration 顺序扩展（提案）

- 新增 [migration-sequence-extension-proposal.json](./migration-sequence-extension-proposal.json)：7 个 v2.1 wave `V01S`（SEC 契约 v2）→`V02K`（Listing／审核 kind）→`V03K`（Grant／订阅／池／会话）→`V04D`（DSH 注册与证明）→`V05F`（Fleet／RUN 终止扩展）→`V06K`（MKT Console）→`V07S`（SEC enforce ＋ market-install 新写禁用），插入点为 W13C／W10F 之后、W14M 之前；amendment 把 **W14M 的 `dependsOn` 扩为包含全部 V* wave**（MKT／DSH Migration 不得抢跑 `migrations.mjs` 登记）。
- 图自洽校验通过：ID 与既有 19 wave 零冲突、依赖全部可解析、无环、同一 wave 内无重复写入主责。
- **共享顺序文件 `.tasks/review/cross-domain-implementation-sequence.json` 未修改**（仍为 19 wave、`globalBlockers=[]`、`status=DESIGN_ALIGNED_NOT_IMPLEMENTATION_AUTHORIZATION`）：它位于主责目录之外且由 Manager 唯一集成人持有。

### 其他（防止文档自相矛盾）

- `sec_scenarios.py` SEC-19 摘要文案的 Action 数改为**动态取注册表长度**（原硬编码 132 会随扩展失真）；`verification-guide.md` 第 1 行改为 171 并标注 `dsh`／退役。
- `design-optimization-report.md`、`manager-rework-response.md` 中的 132 是当轮历史证据快照，**保留不改**。

## 2. 机读检查结果（全部本次实际执行）

| # | 命令 | 结果 |
|---|---|---|
| 1 | `python .tasks/review/cross-domain-joint-review-check.py` | `overall=DESIGN_ALIGNED open=0 designAligned=7`；C-01～C-06 PASS（exit gate）、C-07 PASS（advisory）→ [结果 JSON](../cross-domain-joint-review-results.json) |
| 2 | `python .tasks/review/validation/run_validation.py --domain all` | `EAAGP-001: schema=4/4 scenarios=14/14 overall=PASS`；`EAAGP-002: 4/4 · 13/13 PASS`；`EAAGP-003: 4/4 · 22/22 PASS`（含 SEC-19 注册表冲突、SEC-22 共享向量） |
| 3 | `python .tasks/review/EAAGP-003/manager-design-acceptance-check.py` | `overall=PASS P1=0 P2=0`；MGR-SEC-08 `checkedLinks=225, broken=[]` |
| 4 | 注册表审计（内联 python） | 171 Action；`bad_canonical=[]`、`dup_canonical=[]`、`dup_alias=[]`、`alias_canon_collision=[]`；域分布 ast44／rbr35／sec23／mkt42／dsh3／fleet8／run9／kcx7；对 `action-registry.schema.json` 逐关键字校验 `schema_errors=NONE`；`retirements` 4 条必填齐备 |
| 5 | MKT 向量校验 | 9 向量 `hash_mismatches=[]`；与共享权威 8 向量 `id overlap=∅`；5 条路由模板 Action 全部已注册 |
| 6 | 顺序提案图校验 | `errors=[]`；`V02K depends on V01S = True`；基线文件未变（19 wave） |

每步复跑：C-01→C-07 逐项落地过程中，上述 1／2／3 命令在每一项完成后均重新执行，结果始终保持 `open=0 designAligned=7`，既有 Action、场景与必填字段零破坏。

## 3. 提案边界与需 Manager 处理项

| 项 | 状态 | 需要的动作 |
|---|---|---|
| C-05 MKT 9 向量 | 草案（SEC 侧） | 由 Manager 冻结并并入 `validation/cross-domain-idempotency-vectors.json`（唯一集成人持有） |
| C-07 V01S～V07S | 提案（未应用） | 由 Manager 应用至共享顺序 JSON，含 W14M `dependsOn` 收口与 MKT owner 命名确认 |
| `dsh` canonical 模式跨域同步 | **残留不一致，本任务无权修改** | `.tasks/review/EAAGP-002/data-contracts.schema.json:1831` 与 `.tasks/review/validation/ast_scenarios.py:13` 的域枚举仍缺 `dsh`。当前不报错（RBR/AST 示例未使用 `dsh.*`），但任一域若引用 `dsh.*` 将被拒；建议 Manager 派发给 RBR／AST 主责 |
| SEC-ADR-10～14 | `PROPOSED_NOT_REGISTERED` | 正式 ADR 编号分配与跨任务协调（登记于 [adr-contract-drafts.md](./adr-contract-drafts.md) §1／§12） |
| `docs/adr/0006～0012` | 只读引用，未修改 | 如需把退役映射写进 ADR-13 正文，须由 ADR 所有者执行 |

## 4. NOT RUN 项（明确保留）

- 生产代码、HTTP 路由、DB Migration、Fastify／PostgreSQL 并发与撤权传播实测 —— 本任务边界禁止（AC 全部为设计层）。
- MKT／DSH 向量未接入参考模型执行：只做了 canonical 算法实算与结构对账，未实现 `IdempotencyStore` 对 MKT 路由的模拟（避免新增 SEC-23 场景号、改变既有 22 场景计数）。
- C-04 各时限（≤5s／≤45s／grace 10s）与 C-06 闭包对账均为设计目标，**无实测数据**；不声明 SLA 达成。
- 三个新审批 kind 的反例（参数变更 STALE、自审 409、payload 缺侧拒绝）未写成可执行场景，仅作为 QA 验收条件登记在 SEC-ADR-11／13。
- 浏览器／多节点／企业身份／真实 CA、独立 QA、Human 目标设计验收、实施 Task Order 批准 —— 全部 NOT RUN。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| Schema v2 影响既有调用方 | 只放宽 `const→enum`、只加可选字段、必填集合零变更；AST 参考模型实测仍走 v1 并通过 | 撤销可选字段声明、枚举成员回退、`schemaVersion` 收窄回 `const`（关闭 v2 解析即回退 v1） |
| 新 kind 被误当已注册开放 | 全部标注 `PROPOSED_NOT_REGISTERED`；MKT 路由仍"无路由即默认拒绝" | 删除三个 kind 与 payload `$defs`，kind 回到四值集合 |
| `dsh` 域扩散后其它域校验器拒绝 | 已同步 SEC 参考模型与跨域检查脚本（授权项 A）；残留两处已上报 Manager | 移除 `dsh` 枚举与模式成员 |
| 顺序提案被误读为实施授权 | 提案文件 `status=PROPOSED_SEC_EXTENSION_NOT_APPLIED`，`authorityNote` 显式声明；共享顺序文件未改 | 删除提案文件即回到 19-wave 既有顺序 |
| 向量草案被当成共享权威 | `status=PROPOSED_MKT_DRAFT_NOT_SHARED_AUTHORITY`＋SEC-22 对草案状态的既有断言未受影响 | 删除草案文件 |
| 退役 Action 被新写入复用 | 注册表 `retirements`＋`status=deprecated`＋权限矩阵别名行改写 | 无需回滚动作；只读事实保持 |

## 6. 工作树归属说明

- 本任务手写改动共 **11 个已跟踪文件（+323／−38）** ＋ **3 个新文件**（MKT 向量草案、顺序提案、本报告），全部位于 `.tasks/review/EAAGP-003/`、`.tasks/review/validation/`（含授权修改的 `cross-domain-joint-review-check.py:57`）。
- `docs/adr/` 虽在主责目录内，本任务**未改动**：ADR-8～14（`docs/adr/0006～0012`）与 `docs/adr/README.md` 索引由 2026-11-11 另一会话写入，仍属未提交状态，只作只读引用。
- 机读检查自动重写的产物（`manager-design-acceptance-results.json`、`cross-domain-joint-review-results.json`、`validation/results/*.json`、三个 `scenario-validation-report.md`）按 Manager 确认项 C 属预期，不需回滚；`EAAGP-001/002` 两份报告差异仅为 `executedAt` 时间戳。
- 工作树中另有他任务遗留的未提交改动（`bundles/**`、`docs/architecture/**`、`governance/src/**`、`governance/db/migrations.mjs`、`.tasks/approved/T4-*`、`EAAGP-004-v2/**`、新增 ADR 文件等），**本任务未创建也未修改**，不纳入本次交付判定。
- 按要求**未 commit、未 push**；`.tasks/approved/T4-CGATE/task-order.md` §8 状态记录更新属 Manager 职权，未代改。

## 7. C-05 向量措辞更正（2026-11-13）

> 只追加，不改上文；第 53、82 行原文保留。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。依据：TC-D3-SEC-03（Manager 2026-11-13 17:19 裁定，属实施口径；见 [SEC-03 对账结果](./sec-03-reconcile-2026-11-13.md)）；`./qa-t4-cgate.md` 第 86 行。

- 第 53 行「9 个向量……`requestHash` 全部由 `validation/common.py::digest` 实算」、第 82 行「9 向量 `hash_mismatches=[]`」应更正为：**9 个向量中，实算哈希的是 8 个（MKT-IDEM-01～08）。它们带 `request`，`requestHash` 由 `validation/common.py::digest` 实算，复算无不一致。MKT-IDEM-09-LEGACY-INSTALL-KEY-QUARANTINE 是结构性向量（历史全局安装 key 只读隔离），没有 `request`，也没有 `requestHash`，只校验 `expected` 中的 `outcome=LEGACY_QUARANTINED`、`guessPrincipal`、`replayLegacyResponse`、`mergeIntoNewScope`、`replacementRoutes`。** 向量总数仍为 9。
- 实算命令（在仓库根目录执行，只读）：

```bash
cd .tasks/review/validation && python - <<'PY'
import json, sys; sys.path.insert(0, '.')
from common import digest
j = json.load(open('../EAAGP-003/idempotency-vector-mkt-draft.json', encoding='utf-8'))
for v in j['vectors']:
    if 'request' in v and 'requestHash' in v.get('expected', {}):
        print(v['id'], digest(v['request']) == v['expected']['requestHash'])
    else:
        print(v['id'], 'NO request/requestHash')
PY
```

- 2026-11-13 实算结果：MKT-IDEM-01～08 均为 `True`；MKT-IDEM-09 输出 `NO request/requestHash`。所用文件的 SHA256：`idempotency-vector-mkt-draft.json` = `55b6e2c885fc36cfeabb5688e9e7b80a0d5f5ae8fb39bc44e6f520821878440c`，`validation/common.py` = `cfe4ea30f7e4912e44f595f15f405a6b1d17228fd472adadf56ec8e066f1899e`。

## 勘误（2026-11-16，TC-MGR-07；只追加，不改上文）

- §2 表 `action-registry.json` 行（L17）的「132 → **171** Action（新增 36 个 `mkt.*` + 3 个 `dsh.*`）」是本卡交付时点的数字。当前 HEAD 实测 **180 个** Action、**4 个** `dsh.*`（SEC-03 增量与 `dsh` 命名空间对齐批 `dda3c6d` 之后）。同行的 `schemaVersion`／`aliasVersion`／`registryId` 不变、`retirements` 4 条、`mkt.install.*` deprecated 均仍成立。
- 依据：`../EAAGP-004-v2/qa/dsh-cgate-batch-2026-11-14.md` §2.2、§6 X2；2026-11-16 只读实测 `action-registry.json`。
