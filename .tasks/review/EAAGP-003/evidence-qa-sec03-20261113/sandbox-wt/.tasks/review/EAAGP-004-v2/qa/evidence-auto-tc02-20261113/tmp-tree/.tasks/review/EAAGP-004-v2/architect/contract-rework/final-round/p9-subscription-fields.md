# P9 订阅契约补字段：能力裁剪 / 主体与负责人 / 下架规则 / P0 拒绝码

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent（契约）；MKT 主责字段语义；SEC 会签主体/审批载荷
- 来源：`decisions/consolidated-summary.md` §3.12（G5）、§3.2（E1 补充）、§4 N10/N12、§6 P9；`decisions/adopted-decisions.md` G5/E1/G2/N10/N12；`decision-log.md` M-02（CONFIRMED）、OQ-28（Human A）、OQ-35（Manager RESOLVED）
- 修订对象：`automation-subscription-contract.md` §2（不变量）、§3.1（对象）、§3.2（模板/去重）、§5（审批载荷）、§9（失败/死信）、§10（API/错误码）、§12（开放决策）
- 边界：**只写本文件**；不改代码/Migration/注册表/PD/`docs/adr`；不 commit/push；不伪造 Human 确认。
- Hunk 所有权：`automation-subscription-contract.md` §3.1/§5/§9/§12 未被其它 final-round 文件占用；§2 的不变量表由 **P1（AS-INV-06）** 与 **本文件（AS-INV-10～12）** 分段追加，互不重叠；§10 错误码表按 **P-RV-06 → P-RG-06 → P-SB-06** 顺序合并。

---

## 0. 一句话结论

补齐订阅契约四个缺口：① **能力裁剪** `allowedCapabilities ⊆ capabilityManifest` + `capabilityDigest` 纳入 `payloadHash`，运行期 PEP 逐次校验（G5）；② **主体**（组织岗位/组织单元，SEC 同步）+ **负责人用户**（只做联系/告警/复核 SoD 比较，**不是**授权主体）；③ **下架规则**：ACTIVE 订阅继续、只禁新申请，下架后编辑订阅等同新申请应拒绝（E1）；④ **P0 拒绝码**（G2：一期不开放 P0，向导不提供、服务端拒绝）。另补 **死信不可关闭**（N12）与**主体岗位失效**的过渡口径（N10 待 Human）。

---

## 1. 缺口核对（只读证据）

| # | 事实 | 位置 |
|---|---|---|
| S1 | 订阅 JSON 只有 `requestedBy`，**无主体/负责人/能力裁剪** | `automation-subscription-contract.md` §3.1 L95 |
| S2 | 审批载荷 `proposal` 不含 `allowedCapabilities`/`capabilityDigest`/`subject`/`owner` | 同 §5 L214–L217 |
| S3 | 订阅契约**没有下架（UNLISTED）规则** | 同 §4（状态机无 UNLISTED 相关边） |
| S4 | `dispatchPolicy.priority` 允许 `P0..P3`，未写"一期拒绝 P0" | 同 §3.1 L67；`scheduling` §3 L83 "P0 仅限安全/生产关键自动化，需审批通过" |
| S5 | G2 采纳：P0 准入一期不开放；向导不提供 P0、服务端拒绝；关闭 OQ-A04 | `decisions/adopted-decisions.md` G2 |
| S6 | M-02/OQ-35：能力可在 RolePackage 声明范围内裁剪（只减不增），四维独立、默认空 | `decision-log.md` M-02；`open-questions.md` §5.3 OQ-35 |
| S7 | OQ-28 Human A：SEC 从企业身份同步岗位/人员归属；MKT 建只读投影 | `open-questions.md` §5.4 |
| S8 | E1 采纳：下架后 ACTIVE 订阅继续，只禁新申请；**下架后编辑订阅等同新申请，应拒绝**；安全吊销不适用；订阅契约补下架规则 | `decisions/adopted-decisions.md` E1 |
| S9 | G5：主体为组织岗位/组织单元，另设负责人用户字段；主体岗位失效处理**待 Human**（N10） | `decisions/adopted-decisions.md` G5/N10 |
| S10 | N12："关闭死信"契约中没有；死信不自动重放，需人工重放（授权 + 审计） | `automation-subscription-contract.md` §9 L277 |
| S11 | G3：取消排队/重试/死信重放归 AUTO；重放保留原 dispatchKey/eventId；一律用当前 ACTIVE revision | `decisions/adopted-decisions.md` G3 |

---

## 2. 字段模型（新增/修改）

### 2.1 新增字段（§3.1 对象）

```json
{
  "subject": {
    "type": "ORG_POSITION | ORG_UNIT",
    "orgPositionIds": ["pos.quality.manager"],
    "orgUnitIds": [],
    "source": "SEC | MKT_PROJECTION",
    "subjectDigest": "sha256:...",
    "subjectState": "ACTIVE | PARTIAL_INACTIVE | INACTIVE | UNKNOWN"
  },
  "owner": {
    "userId": "lisi",
    "displayName": "李四",
    "contact": { "email": "lisi@example.com", "wecom": "lisi" },
    "purpose": "订阅联系人 / 告警接收 / 复核职责分离比较（**非授权主体**）"
  },
  "listingRef": {
    "listingId": "lst_001",
    "revisionNo": 3,
    "revisionDigest": "sha256:...",
    "listingStateAtSubmit": "PUBLISHED",
    "listingStateAtActivation": "PUBLISHED | UNLISTED"
  },
  "allowedCapabilities": {
    "skills":   [{ "skillId": "skill.quality.anomaly-analysis", "version": "1.4.0", "contentDigest": "sha256:..." }],
    "tools":    [{ "toolId": "tool.mes.write_workorder", "version": "2.1.0", "schemaDigest": "sha256:...", "executionMode": "CONNECTOR" }],
    "contexts": [{ "contextRef": "ctx.quality.workorder", "version": "1.0.0" }],
    "dataScopes": ["QMS-READ"]
  },
  "capabilityDigest": "sha256:...",
  "priorityClass": "P1 | P2 | P3",
  "priorityClassRequested": "P0"
}
```

### 2.2 字段规则

| 字段 | 规则 |
|---|---|
| `subject` | 必填；`type=ORG_POSITION` 时 `orgPositionIds` 非空；`type=ORG_UNIT` 时 `orgUnitIds` 非空；两者不得同时为空。**主体必须 ⊆ 订阅申请人（`requestedBy`）所属岗位/单元**，否则 `400 SUB_SUBJECT_INVALID`（不得替他人申请超出自己范围的主体） |
| `subject.source` | 一期只允许 `SEC`（OQ-28）；`MKT_PROJECTION` 仅用于读模型，**不得**作为审批载荷来源 |
| `subject.subjectDigest` | `digest(canonical(subject 去掉 subjectState))`；审批与运行期均校验；主体变化 = 新待审修订（P2） |
| `owner` | **必填**；只作联系/告警/SoD 比较；**不得**作为授权主体、不得扩大能力、不得单独作为复核人（复核人由 `reviewPolicy.reviewerRole` 决定，且 `owner.userId ≠ reviewerId`） |
| `listingRef` | 提交时冻结 `revisionNo + revisionDigest`；激活时记录 `listingStateAtActivation`（用于下架规则判定） |
| `allowedCapabilities` | 四维独立；**空数组 = 无该维度能力**（默认最小集，不隐式"全部"）；每项必须 ⊆ ListingRevision 的 `capabilityManifest`（精确版本 + digest），否则 `409 SUB_CAPABILITY_OUT_OF_SCOPE` |
| `capabilityDigest` | `digest(canonical(allowedCapabilities))`；**必须进 payloadHash**；运行期 PEP 用它做缓存键，不得用缓存替代校验 |
| `priorityClass` | 一期只允许 `P1/P2/P3`；`P0` → `400 SUB_PRIORITY_NOT_ALLOWED`（G2） |
| `priorityClassRequested` | 只读回显用户请求值（如向导被绕过传了 P0），供审计；**不参与调度** |

### 2.3 审批载荷（`eaagp.subscription-proposal/v1.1`）

```text
proposal = { schemaVersion:"eaagp.subscription-proposal/v1.1", tenantId,
             subject, owner,
             listing{, revisionDigest}, source,
             trigger, taskTemplate + templateDigest,
             allowedCapabilities + capabilityDigest,
             poolSelector, dispatchPolicy, quotas, outputTarget, failurePolicy, reviewPolicy }
payloadHash = digest(proposal)
```

- **v1 → v1.1 是向后兼容扩展**（新增字段；旧 payload 视为"无裁剪能力"，需重新提交，不得默认全量）。
- 审批待办必须展示：主体（岗位/单元）、负责人、**裁剪后能力清单**、数据范围、池/配额、输出目标、失败/复核策略、来源证据。
- **payloadHash 覆盖能力裁剪**：`payloadHash` 变化即视为新待审修订（P2），不得"批后加能力"。

### 2.4 运行期校验（PEP）

```text
1. 订阅 status=ACTIVE（PAUSED 时拒绝新派发）且 activeRevision 匹配
2. subjectState=ACTIVE（或 PARTIAL_INACTIVE 时按 N10 口径，见 §5）
3. 本次工具调用：toolId@version ∈ allowedCapabilities.tools（精确版本 + schemaDigest）
4. 本次 skill/context/dataScope ∈ 对应维度
5. capabilityDigest 与审批载荷一致；不一致 → DENY（CAPABILITY_DRIFT）
6. 复核（P1）与配额/终止判定在能力判定之后
```

- 能力判定失败 → `403 CAPABILITY_NOT_GRANTED`；**不得**降级为"仅记录"。
- `capabilityDigest` 缓存 TTL ≤30s，**仅用于 UI 投影**；工具调用必须实时/短 TTL 校验。

---

## 3. 下架（UNLISTED）规则（E1）

### 3.1 规则表

| 场景 | 行为 | 错误码 |
|---|---|---|
| Listing 下架时存在 ACTIVE 订阅 | **订阅继续运行**（含触发器、派发、复核、输出）；不自动暂停、不自动终止 | — |
| 下架后**新申请**订阅 | **拒绝**（等同新申请） | `409 SUB_LISTING_UNLISTED` |
| 下架后**编辑** ACTIVE 订阅（生成待审修订） | **拒绝**（等同新申请，E1 明确） | `409 SUB_LISTING_UNLISTED` |
| 下架后暂停/恢复/停用/撤销订阅 | **允许**（治理动作不受下架影响） | — |
| 下架后 `trigger.enabled` 开关 | **允许**（运行期开关，不改变审批参数） | — |
| 安全吊销（Grant/订阅撤销、资源吊销） | **不受本条限制**（安全侧优先） | — |
| 重新上架（relist） | 走新修订/新流程（OQ-11 仍 OPEN）；重新上架后**新**申请可提交；**已下架期间被拒的编辑不自动恢复**，需重新发起 | — |
| Listing `SUPERSEDED`（新 revision 发布） | 已 ACTIVE 订阅**保持固定 revision**（DD-24/AS-INV-01），不热切换；升级走新订阅/SUPERSEDE 路径 | — |

### 3.2 判定时点

- **提交审批时**：`listingStateAtSubmit` 必须为 `PUBLISHED`，否则拒绝。
- **激活/切换时**（P2 切换点）：若 Listing 已 `UNLISTED` → **待审修订激活失败**（`SUB_LISTING_UNLISTED`），丢弃待审修订，**活动修订继续**（不因激活失败停跑）。
- **运行期**：不因下架终止运行中任务（E1）；但**不得**因下架放开能力裁剪。

---

## 4. P0 与优先级（G2）

| 规则 | 内容 |
|---|---|
| 向导 | **不提供** P0 选项（MKT-10 订阅表单、DSH 申请向导同） |
| 服务端 | `priorityClass=P0` 或 `dispatchPolicy.priority=P0` → `400 SUB_PRIORITY_NOT_ALLOWED`（**不是** 403/409：这是参数非法） |
| 存量 | 无存量（P0 从未开放）；`priorityClasses` 配置里保留 P0 但禁用 |
| 调度契约 | `scheduling-and-capacity.md` §3 L83 "P0 仅限…"改为"**P0 二期开放；一期服务端拒绝**"（P-SB-05） |
| 审计 | 每次拒绝写 `SUBSCRIPTION_PRIORITY_REJECTED`（tenant/subscription/requestedBy/值） |
| OQ-A04 | 建议关闭（G2） |

---

## 5. 主体岗位失效（N10，待 Human）

> 本节**不替 Human 决定**；给出过渡口径 + 三个选项。过渡口径必须在 Human 拍板前实现（否则 `subjectState` 无行为）。

### 5.1 过渡口径（默认，保守可回退）

| 项 | 行为 |
|---|---|
| `subjectState` 计算 | 定时/事件驱动：`ACTIVE`（全部有效）/`PARTIAL_INACTIVE`（部分失效）/`INACTIVE`（全部失效）/`UNKNOWN`（SEC 不可达） |
| 新派发 | `INACTIVE`/`PARTIAL_INACTIVE` → **拒绝新派发**（`EVT_SUBJECT_POSITION_INACTIVE`）；`UNKNOWN` → fail-closed 拒绝 |
| 运行中任务 | **不主动终止**（过渡期）；继续按终止/Lease 规则 |
| 订阅 status | **不自动改变**（避免在未拍板前改动状态机） |
| 告警/通知 | 通知 `owner` + 订阅管理员；页面显示"主体岗位已失效，新任务已暂停派发" |
| 复核 | 待复核的 gate **不自动通过**；按 P1 超时规则 |

### 5.2 三个选项（Human）

| 选项 | 内容 | 影响 |
|---|---|---|
| **A（MKT 建议）** | 自动 `PAUSED` + 通知；恢复需主体重新有效 + 手动恢复 | 状态机加"系统暂停"原因；不与 STOPPED 混淆 |
| **B（对齐 Grant）** | 视为撤权 → 进终止链（`SUBJECT_POSITION_INVALID`） | 与 M-07 一致，但可能大面积误停（组织调整） |
| **C（过渡口径）** | 只阻断新派发 + 告警，不改状态 | 最保守；但"失效主体仍保留 ACTIVE 订阅"需审计解释 |

> 决策人：**Human**（SEC/MKT 会签）；拍板前按 **C** 实现，不得按 A/B 先行。

---

## 6. 死信（N12）

| 规则 | 内容 |
|---|---|
| `failurePolicy.deadLetter.enabled` | **一期强制 `true`**；提交 `false` → `400 SUB_DEAD_LETTER_REQUIRED`（死信是审计/合规必需，不允许关闭） |
| 保留期 | 默认 30 天（可配 7–90）；到期归档不删除（审计可查） |
| 重放 | 人工动作（AUTO），需 `mkt.automation.dispatch.replay` 权限（**提案**，见 P5）+ 审计；重放保留原 `dispatchKey`/`eventId`，`attemptNo+1`，使用**当前 ACTIVE revision**（G3/P2；C-5 命名收敛） |
| 自动重放 | **禁止** |
| 死信读取 | 只读 + 深链到运行详情；不在订阅页提供"一键清空" |

### 6.1 重试分类补充（TC-AUTO-02，2026-11-13）

> 本节为任务卡 TC-AUTO-02 的补充，已并入 `automation-subscription-contract.md` §9.1；不改变本节 N12 结论。

| 分类 | 自动重试 | 人工重试/重放 | 说明 |
|---|---|---|---|
| 派发/执行前失败且工具未执行（`NOT_INVOKED`） | ✓，最多 3 次 | ✓ | 同 `dispatchKey`、`attemptNo+1`、新 `market_dispatch_attempt` + 新 TaskRun；当前 ACTIVE revision；重新候选 |
| 工具已执行但失败（`INVOKED`） | ✗ | ✗ | 进死信/补偿 |
| 结果待核实（`INVOKED_RESULT_UNKNOWN`） | ✗ | ✗ | **永不重试/重放**；死信只读，人工核实/补偿 |
| 池/TTL/配额/输入/订阅非 ACTIVE | ✗ | ✗ | 终态或回 MKT 修复 |

- 重试/重放不新增 dispatch 行；不新建 outbox/第二套调度器；不改表名；不碰执行池。

---

## 7. 精确补丁

### P-SB-01 `automation-subscription-contract.md` §2 不变量追加

**位置**：§2 表格 `AS-INV-09` 行（L26）之后。

**原文（锚点）**：

```text
| AS-INV-09 | 输出必须绑定"已完成/已复核"结果；partial/待复核结果不得作为正常输出投递 |
```

**替换为**：

```text
| AS-INV-09 | 输出必须绑定"已完成/已复核"结果；partial/待复核结果不得作为正常输出投递 |
| AS-INV-10 | **能力裁剪只减不增**：订阅 `allowedCapabilities ⊆ ListingRevision.capabilityManifest`（精确版本 + digest）；`capabilityDigest` 纳入 `payloadHash`；运行期 PEP 逐次校验，不得以缓存替代（M-02/OQ-35/G5） |
| AS-INV-11 | **主体与负责人分离**：授权主体是 SEC 同步的组织岗位/组织单元（`subject`）；`owner` 只用于联系、告警与复核职责分离比较，**不是**授权主体、不扩大能力（OQ-28/G5） |
| AS-INV-12 | **下架不追溯**：Listing 下架不终止已 ACTIVE 订阅，只禁新申请；**下架后编辑订阅等同新申请，必须拒绝**；安全吊销不受本条限制（E1） |
| AS-INV-13 | **优先级准入**：一期不接受 `P0`（向导不提供、服务端 `400 SUB_PRIORITY_NOT_ALLOWED`）；理由与开放时间见 OQ-A04（G2） |
```

### P-SB-02 §3.1 对象定义插入字段

**位置**：§3.1 JSON 中 `"approval": {...}` 之前。

**原文（锚点）**：

```json
  "approval": { "approvalId": "apr_...", "kind": "market-automation-subscribe", "payloadHash": "sha256:...", "status": "APPROVED" },
  "requestedBy": { "userId": "lisi", "orgPositionIds": ["pos.quality.manager"] },
```

**替换为**：

```json
  "subject": {
    "type": "ORG_POSITION",
    "orgPositionIds": ["pos.quality.manager"],
    "orgUnitIds": [],
    "source": "SEC",
    "subjectDigest": "sha256:...",
    "subjectState": "ACTIVE"
  },
  "owner": {
    "userId": "lisi",
    "displayName": "李四",
    "contact": { "email": "lisi@example.com", "wecom": "lisi" },
    "purpose": "联系/告警/复核 SoD 比较（非授权主体）"
  },
  "listingRef": {
    "listingId": "lst_001", "revisionNo": 3, "revisionDigest": "sha256:...",
    "listingStateAtSubmit": "PUBLISHED", "listingStateAtActivation": "PUBLISHED"
  },
  "allowedCapabilities": {
    "skills":   [{ "skillId": "skill.quality.anomaly-analysis", "version": "1.4.0", "contentDigest": "sha256:..." }],
    "tools":    [{ "toolId": "tool.mes.write_workorder", "version": "2.1.0", "schemaDigest": "sha256:...", "executionMode": "CONNECTOR" }],
    "contexts": [{ "contextRef": "ctx.quality.workorder", "version": "1.0.0" }],
    "dataScopes": ["QMS-READ"]
  },
  "capabilityDigest": "sha256:...",
  "priorityClass": "P2",
  "priorityClassRequested": "P2",
  "approval": { "approvalId": "apr_...", "kind": "market-automation-subscribe", "payloadHash": "sha256:...", "status": "APPROVED" },
  "requestedBy": { "userId": "lisi", "orgPositionIds": ["pos.quality.manager"] },
```

> 同时把 §3.1 `"status"` 之后按 P2 增加 `activeRevisionNo/pendingRevisionNo/activation`（由 P-RV-02 负责，本文件不重复）。

### P-SB-03 §5 审批载荷

**位置**：§5 代码块（L213–L218）。

**原文（锚点）**：

```text
proposal = { schemaVersion:"eaagp.subscription-proposal/v1", tenantId, listing, source,
             trigger, taskTemplate + templateDigest, poolSelector, dispatchPolicy,
             quotas, outputTarget, failurePolicy, reviewPolicy }
payloadHash = digest(proposal)
```

**替换为**：

```text
proposal = { schemaVersion:"eaagp.subscription-proposal/v1.1", tenantId,
             subject + subjectDigest, owner,
             listing + listingRef{revisionNo,revisionDigest},
             source, trigger, taskTemplate + templateDigest,
             allowedCapabilities + capabilityDigest,
             priorityClass, poolSelector, dispatchPolicy,
             quotas, outputTarget, failurePolicy, reviewPolicy }
payloadHash = digest(proposal)
```

并在 §5 bullet 追加：

```text
- **能力裁剪进审批**：`allowedCapabilities` 四维独立、默认最小集；`capabilityDigest` 与 `payloadHash` 绑定，批后加能力 = 新待审修订（P2）。
- **主体与负责人**：审批待办展示主体（岗位/单元）与负责人；`owner.userId` 不得作为审批人（SoD）；主体必须 ⊆ 申请人所属范围。
- **下架**：`listingStateAtSubmit` 必须为 `PUBLISHED`；下架后编辑/新申请一律 `409 SUB_LISTING_UNLISTED`。
- **P0**：`priorityClass=P0` 一律 `400 SUB_PRIORITY_NOT_ALLOWED`。
```

### P-SB-04 §9 死信规则

**位置**：§9 `**死信**` 段（L277）。

**原文（锚点）**：

```text
**死信**：保留 payload 引用、失败原因、尝试次数、任务/运行 ID、`requestId`；保留期默认 30 天（可配）；死信不自动重放，需人工"重放"动作（授权 + 审计）。
```

**替换为**：

```text
**死信**：保留 payload 引用、失败原因、尝试次数、任务/运行 ID、`requestId`；保留期默认 30 天（可配 7–90，到期归档不删除）；死信不自动重放，需人工"重放"动作（授权 + 审计，Action `mkt.automation.dispatch.replay` 提案）。
- **不可关闭**：一期 `failurePolicy.deadLetter.enabled` 强制 `true`；提交 `false` → `400 SUB_DEAD_LETTER_REQUIRED`（N12）。不提供"关闭死信"或"一键清空"入口。
- **重放语义**：保留原 `dispatchKey`/`eventId`，`attemptNo+1`，使用订阅**当前 ACTIVE revision**；每次重放重做候选判定（G3/P2）。
```

### P-SB-05 `scheduling-and-capacity.md` §3 入队规则第 3 条

**位置**：§3 入队规则第 3 条（L83）。

**原文（锚点）**：

```text
3. 优先级：订阅 `dispatchPolicy.priority`（P0 最高）；P0 仅限安全/生产关键自动化，需审批通过。
```

**替换为**：

```text
3. 优先级：订阅 `dispatchPolicy.priority`（P1/P2/P3）；**P0 一期不开放**——向导不提供、服务端 `400 SUB_PRIORITY_NOT_ALLOWED`（G2，OQ-A04 关闭）；P0 的开放条件与审批要求另定（二期）。
```

### P-SB-06 §10 错误码追加

**位置**：§10 错误码表末行（与 P-RV-06/P-RG-06 合并，按"P-RV-06 → P-RG-06 → P-SB-06"顺序）。

```text
| `SUB_CAPABILITY_OUT_OF_SCOPE` | 409 | 裁剪项不在 ListingRevision 能力清单/版本不符 |
| `SUB_CAPABILITY_MISSING` | 400 | `allowedCapabilities`/`capabilityDigest` 缺失或 digest 不符 |
| `SUB_SUBJECT_INVALID` | 400 | 主体为空/类型不符/超出申请人所属范围/非 SEC 来源 |
| `SUB_SUBJECT_POSITION_INACTIVE` | 403 | 主体岗位失效（新派发拒绝；状态变更待 N10 拍板） |
| `SUB_OWNER_REQUIRED` | 400 | 缺负责人用户 |
| `SUB_LISTING_UNLISTED` | 409 | Listing 已下架：新申请/编辑订阅一律拒绝 |
| `SUB_PRIORITY_NOT_ALLOWED` | 400 | 请求 P0（一期不开放） |
| `SUB_DEAD_LETTER_REQUIRED` | 400 | `deadLetter.enabled=false`（不允许关闭） |
| `CAPABILITY_NOT_GRANTED` | 403 | 运行期工具/技能/上下文/数据范围不在能力子集 |
| `CAPABILITY_DRIFT` | 409 | `capabilityDigest` 与审批载荷不一致 |
```

### P-SB-07 §12 开放决策

**位置**：§12 表（L318–L323）末行之后。

```text
| N10 | 订阅主体岗位失效处理 | 过渡口径 C（只阻断新派发 + 告警）；A/B 待 Human | Human + SEC + MKT |
| N12 | 死信不可关闭；重放 Action 命名 | 强制 true；重放用 `mkt.automation.dispatch.replay`（提案） | Human + SEC |
| 新 | 订阅 `subject.type=ORG_UNIT` 的容量/配额归属（按单元聚合？） | 一期只做主体声明，不按单元聚合配额 | Architect + MKT |
```

---

## 8. 影响与回写清单

| 文件/产物 | 影响 | Owner |
|---|---|---|
| `usage-grant-contract.md` | Grant 已有 `allowedCapabilities/capabilityDigest/subject`，订阅侧对齐字段名与 digest 口径 | Architect |
| `grant-subscription-state-machine.md` | 订阅表新增 `subject/owner/allowedCapabilities/capabilityDigest/listingRef` 列；`effectiveState` 需含"主体失效"提示 | Architect |
| `scheduling-and-capacity.md` §3 | P0 口径（P-SB-05） | Architect |
| MKT-10 订阅表单/DSH 申请向导 | 不提供 P0；展示能力裁剪（只读审批参数）；主体选择；负责人字段 | MKT PD |
| T4-MKT / T4-AUTO | 字段、`SUB_*` 码、死信不可关闭、重放 Action | Manager |
| Decision Log | OQ-A04 建议关闭；N10 待 Human；`mkt.automation.dispatch.replay` 待登记 | Manager |

---

## 9. 验收（E2 级）

1. **裁剪越界**：`allowedCapabilities` 含未声明工具 → 409 `SUB_CAPABILITY_OUT_OF_SCOPE`。
2. **digest 绑定**：批后修改裁剪 → 新待审修订（P2）；运行期 `capabilityDigest` 不符 → `CAPABILITY_DRIFT`。
3. **运行期**：调用不在子集的工具 → 403 `CAPABILITY_NOT_GRANTED`（不降级）。
4. **主体**：主体超出申请人范围 → 400；缺负责人 → 400；负责人=复核人 → SoD 拒绝。
5. **下架**：下架后 ACTIVE 订阅继续派发；新申请/编辑 → 409 `SUB_LISTING_UNLISTED`；暂停/停用仍允许。
6. **P0**：任何入口传 P0 → 400；审计有记录；向导无 P0。
7. **死信**：`enabled=false` → 400；重放保留 dispatchKey、`attemptNo+1`、用当前 ACTIVE revision。
8. **岗位失效（过渡口径）**：新派发拒绝、运行中不终止、订阅状态不变、告警发给 owner。

> 全部 **NOT RUN**；需测试 DB + 测试审批链。

---

## 10. 未决与 NOT RUN

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| N10 | 主体岗位失效 A/B/C | C 过渡 | **Human** |
| N12 | 重放 Action 命名/是否走审批 | `mkt.automation.dispatch.replay`（AUTO，审计） | Human + SEC（P5） |
| G2 | OQ-A04 关闭 | 关闭 | Manager |
| — | `ORG_UNIT` 主体的配额聚合 | 一期不聚合 | Architect + MKT |

- **NOT RUN**：`automation-subscription-contract.md`/`scheduling-and-capacity.md` 本体已按 P-SB-01～07 / P-SB-05 应用（2026-11-13，文本级，见 `../patch-application-2-report.md`）；未建表；未改注册表；未跑用例；未 commit/push；未伪造 Human 确认（N10 三选项未决）。
