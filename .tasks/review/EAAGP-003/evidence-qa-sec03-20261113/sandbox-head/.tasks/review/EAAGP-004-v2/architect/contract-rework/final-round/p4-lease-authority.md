# P4 Lease 权威：数据/API 主责、Event TaskRun 是否有 Lease、验收归属

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent（契约）；任务归属回写由 Manager 执行
- 来源：`decisions/consolidated-summary.md` §3.4（A5）、§4 N7、§6 P4；`decisions/adopted-decisions.md` A5；`joint-check-rework-task.md`（Lease 相关）
- 修订对象：`resource-manifest-contract.md` §5（只读声明范围）、`execution-pool-and-dsh-registration.md` §5（心跳字段语义）、`T4-task-orders.md`（T4-RUN/T4-DELIV 归属与 AC）、`pd-baseline-summary.md` §2、`architect/module-impact-plans/mkt.md` L19/L34/L36
- 边界：**只写本文件**；不改生产代码/Migration/SEC 注册表/PD 文件/`docs/adr`；不 commit/push；不伪造 Human 确认。
- 结论性质：本文件回答 **N7（Event TaskRun 是否有 Lease）** 并给 A5 的落地口径；`baseline-summary`/`mkt.md`/T4 的回写由 **Manager** 执行（本文件只给精确文本）。

---

## 0. 一句话结论

1. **Lease = SessionLease，只属于 Session 线**。数据表与签发/续租/吊销 API 的**主责是 T4-DELIV**；RUN **只读**并在运行详情展示摘要，并在 Lease 失效时**执行终止链**（消费 DELIV 的事实）；FLT **只做心跳交叉校验**（只读）。
2. **Event TaskRun 一期没有 Lease**（无 `SessionLease`、也无 `EventLease`）。Event 的 fail-closed 由另一组机制承载（见 §3），不得在契约里"顺手加一个 Lease"。
3. T4-RUN 的 **AC-3「Lease 到期 fail-closed」拆分为**：DELIV 负责"签发/TTL/续租/吊销/fail-closed 的**产生**"（新 AC-4），RUN 负责"**消费**该事实并进入终止链"（改写后的 AC-3）；否则 AC-3 无人真正负责。

---

## 1. 事实核对（只读证据）

| # | 事实 | 位置 | 结论 |
|---|---|---|---|
| F1 | SessionLease 是**会话级**签名租约，绑定 `sessionId/sessionManifestDigest/resourceId`，可续租、带 `sequence`/`revocationEpoch` | `resource-manifest-contract.md` §5.1（L276–L307） | Lease 的对象是**会话** |
| F2 | Lease 激活条件 = Ready 证据校验通过；续租走 `E-04 heartbeat` | 同上 §5.1；`ready-evidence-schema.md` L127 | 生命周期在交付侧 |
| F3 | 心跳携带 `sessionLeases[{leaseId, sequence}]`，用于交叉校验 | `execution-pool-and-dsh-registration.md` §5 L182 | FLT 只读校验 |
| F4 | 订阅链路创建 `Task(mode=EVENT)+TaskRun`，**全流程未提 Lease** | `automation-subscription-contract.md` §6/§8/§9 | Event 无 Lease |
| F5 | 终止契约把 "Lease 过期未续租" 写成**单会话**触发源 | `immediate-termination.md` §2 L33；§7 L167 `OFFLINE_HALTED` | 仅 Session |
| F6 | 运行期 PEP 判定顺序（10 步）**不含 Lease** | `usage-grant-contract.md` §7 L268–L279 | Event 不依赖 Lease 授权 |
| F7 | `baseline-summary.md` L26 把 "终止 / Lease" 列为 **RUN** | `pd-baseline-summary.md` L26 | 与 A5 冲突，需回写 |
| F8 | T4-RUN 清单含 "Lease 表与 API"；AC-3 = "Lease 到期 fail-closed" | `T4-task-orders.md` L211/L225 | 与 A5 冲突，需拆分 |
| F9 | `module-impact-plans/mkt.md` L19 仍把 `SessionLease / ToolGrant` 列为 **MKT 新增** | `mkt.md` L19（另 L34/L36 也列 Lease） | 与 A5 冲突，需回写 |
| F10 | `T4-DELIV` 标题为 "ReleaseManifest / SessionManifest / Loader / Ready 证据"，**未列 Lease** | `T4-task-orders.md` L337–L368 | 需补 Lease 主责 |

---

## 2. 最终归属（A5 落地）

| 事项 | 权威（写入） | 只读方 | 说明 |
|---|---|---|---|
| `session_lease` 表（`leaseId/sessionId/resourceId/sequence/expiresAt/status/revocationEpoch`） | **T4-DELIV** | RUN、FLT | 物理表建议 `deliv_session_lease`（或沿用 `market_*` 前缀由 DELIV 主责），**不新建与 `policy_lease` 混用**（`resource-manifest-contract.md` §5.2） |
| Lease 签发（ISSUED→ACTIVE） | **T4-DELIV** | RUN | 由 Ready 证据校验驱动（DD-28） |
| Lease 续租（`sequence+1`、旧 Lease superseded、防重放） | **T4-DELIV** | RUN | 入口 `E-04 POST /sessions/{id}/heartbeat` |
| Lease 吊销（revoke/停用/资源 suspended/人工终止 → `revocationEpoch+1`、Lease `REVOKED`） | **T4-DELIV**（签发方） | RUN、GW、FLT | `revocationEpoch` 的单一生产者建议为 DELIV 会话服务（与 OQ-SEC-15 建议一致） |
| Lease 失效的**运行侧后果**（`OFFLINE_HALTED` → 安全点终止、`reason=LEASE_EXPIRED`、证据） | **T4-RUN** | — | RUN 消费 DELIV 的事实，不自行判定 Lease 有效性 |
| Lease 摘要读模型（RUN-01 列：`leaseId` 前 8 位/`expiresAt`/`sequence`/状态） | **T4-RUN**（只读投影） | — | 仅 Session 行展示；Event 行显示 `—（Event 无 SessionLease）` |
| 心跳 `sessionLeases[]` 交叉校验（`leaseId+sequence` 与 DELIV 记录不一致 → 告警 `LEASE_SEQUENCE_MISMATCH`） | **T4-FLT**（只读校验） | — | FLT 不签发、不吊销、不改 Lease |
| Lease 页面（会话详情/交付证据） | **T4-DELIV**（DLV-C04） | RUN 深链 | A5：页面归 DELIV |

**边界（硬）**
1. **一个写入方**：Lease 状态只能由 DELIV 写；RUN/FLT 只能读。禁止 RUN 在终止流程里 `UPDATE lease`（应由 RUN 调 DELIV 的内部命令 `POST /internal/sessions/{id}/lease:revoke`，或消费 DELIV 已发出的 `LEASE_REVOKED` 事件）。
2. **一个 epoch 生产者**：`revocationEpoch` 由 DELIV 会话服务维护并单调递增；RUN/FLT 只比较，不递增。
3. **不复制 Lease 事实**：RUN 的读模型是**投影**（可重建），不作为授权依据（PEP 仍以 DELIV/资源门禁为准）。

---

## 3. Event TaskRun 是否有 Lease（N7 答案）

### 3.1 结论

**一期没有。** `Event TaskRun` 既不签发 `SessionLease`，也不引入 `EventLease`。理由（按强度）：

1. **语义不匹配**：SessionLease 绑定 `sessionManifestDigest`（会话装载的签名索引）。Event 运行不产生 SessionManifest（订阅是授权凭证，`automation-subscription-contract.md` §1），没有可绑定的 digest。
2. **已有等价机制**：Event 的"可执行性"由 ① Assignment/心跳（派发门禁 `C7/C8`）、② ToolGrant 短 TTL（GW，`tool-execution-modes` 契约）、③ `revocationEpoch` 推送（停用/撤权）三重承载；再加 Lease 是第四套重复机制。
3. **不引入无收益的复杂度**：Event 是"自动批处理"，其 fail-closed 窗口由订阅派发门禁 + ToolGrant TTL 决定；Lease 的会话级续租模型对后台任务无对应交互面（无 UI 续租、无 Ready 握手）。
4. **契约现状一致**：订阅契约/调度契约/资源登记契约**均未给 Event 定义 Lease**（F4/F5），凭空增加会破坏"每对象一个权威"。

### 3.2 Event 的 fail-closed 由什么保证（必须写进契约，避免出现"无 Lease 就无兜底"的误解）

| 失效场景 | 兜底机制 | 最大生效窗口 | 证据 |
|---|---|---|---|
| 订阅停用/订正/租户停用 | `revocationEpoch` 推送 + 派发拒绝 + 运行中终止链（M-07） | ≤ 推送延迟（建议 ≤5s）；离线 ≤ 离线判定（≤45s） | termination 证据 |
| 工具级撤权（ToolGrant 过期/撤销） | ToolGrant TTL + 本地 PEP | ≤ ToolGrant TTL | ToolGrant 证据 |
| 节点离线/失联 | 心跳超时 → `UNREACHABLE` + Assignment 不接单 + `offlinePolicy`（高风险 `FORBIDDEN`） | ≤ 3× 心跳（默认 45s） | 心跳/审计 |
| 资源安全失败（吊销/验签失败） | 安全失败分类 → 立即终止（P3） | ≤ 推送延迟 | 资源/终止证据 |
| 资源时效性过期 | 只阻断新任务；运行中由节点 `offlinePolicy` + ToolGrant TTL 收口 | 不以 Lease 计 | B7 |
| 调度器崩溃 | `DISPATCHING` 超 `dispatchLeaseMs` 重置 QUEUED（`scheduling-and-capacity.md` §6.5） | 配置值 | dispatchDecision |

> 注意：`dispatchLeaseMs` 是**调度器的租约**，不是 TaskRun 的执行 Lease；两者不得混名（避免 PD/RUN 误解）。

### 3.3 残余风险与后续（不新开 OQ，记录即可）

| 风险 | 影响 | 处置 |
|---|---|---|
| Event 运行在节点离线期间"继续跑完"（无 Lease 强制中断） | 离线窗口内可能产生外部副作用 | 由 `offlinePolicy`（高风险 `FORBIDDEN`）+ ToolGrant TTL 收口；若 Human 要求 Event 也有强租约，**另立 ADR**（不在一期，不在本文件伪造） |
| RUN-01 的 Lease 列为空被误读为"证据缺失" | 展示歧义 | RUN-01 明确渲染 `—（Event 无 SessionLease）` + tooltip 指向本节 |

---

## 4. 验收归属（拆分 T4-RUN AC-3）

### 4.1 现状与问题

`T4-RUN` AC-3 = "Lease 到期 fail-closed"（L225），但 Lease 的表/API 在 T4-RUN 清单里（L211），而 A5 把页面与签发归 DELIV。结果是：**"fail-closed" 的产生方（DELIV）没有 AC，消费方（RUN）却持有 AC 与表**。

### 4.2 拆分结果

| Task Order | AC | 内容 | 证据 |
|---|---|---|---|
| **T4-DELIV** | **AC-4（新增）** | Lease 签发/激活/TTL/续租/吊销/`sequence` 防重放：过期未续租 → `LEASE_EXPIRED`，Lease 不可用于工具调用（fail-closed 的**产生**） | E2 测试 + Lease 事件 |
| **T4-DELIV** | **AC-5（新增）** | Ready 前不发 ACTIVE Lease；Ready 失败不激活；旧 sequence 提交 → `LEASE_STALE_SEQUENCE` | E2 测试 |
| **T4-RUN** | **AC-3（改写）** | 消费 Lease 失效事实：进入终止链、安全点、`reason=LEASE_EXPIRED`、`OFFLINE_HALTED` 证据；**不得**自行延长/续租 Lease | E2 测试 + 终止证据 |
| **T4-RUN** | **AC-4（新增）** | Event 运行不产生/不需要 Lease；RUN-01 对 Event 行显示 `—（Event 无 SessionLease）` | 截图 + API |
| **T4-FLT** | **AC-4（新增）** | 心跳 `sessionLeases[]` 的 `leaseId+sequence` 交叉校验；不一致 → `LEASE_SEQUENCE_MISMATCH` 告警 | E2 测试 |

> AC 总数变化会影响 `T4CU`/门禁统计，由 Manager 在 Task Order 回写时同步（本文件不改 Task Order 本体）。

---

## 5. 精确回写清单（Manager 执行）

### W-1 `pd-baseline-summary.md` L26

**原文（锚点）**：

```text
| P18 运行监控 / P19 复核队列 / 终止 / Lease | **RUN** | MKT 链接进入 |
```

**替换为**：

```text
| P18 运行监控 / P19 复核队列 / 终止记录 | **RUN** | MKT 链接进入 |
| Lease（SessionLease 签发/续租/吊销页 DLV-C04；RUN 只读摘要、FLT 只读校验） | **DELIV**（写）/ RUN（读） | A5；Event 无 SessionLease |
```

> 若该表结构不适合加行，则改为在 L26 行内加脚注：`Lease 的签发/续租/吊销归 DELIV，RUN 只读（A5）`。

### W-2 `architect/module-impact-plans/mkt.md` L19

**原文（锚点）**：

```text
| SessionLease / ToolGrant | 新增 | 短租约；Ready 后激活；本地 PEP 校验 |
```

**替换为**：

```text
| SessionLease | **不归 MKT 新增** | 由 DELIV 主责（`resource-manifest-contract.md` §5）；MKT 只存 `market_task_binding` 投影，不含 Lease；Event 无 SessionLease（N7） |
| ToolGrant | 新增（GW 主责） | 短 TTL；本地 PEP 校验；MKT 只引用 |
```

并同步 L34/L36（MKT-01/MKT-03 对象清单）删除 `Lease`（保留 `Manifest`）。

### W-3 `T4-task-orders.md` T4-RUN（L193/L197/L201–L202/L211/L225）

| 位置 | 原文（锚点） | 替换 |
|---|---|---|
| L193 | `## T4-RUN — TaskRun 状态机 v2 与 Lease` | `## T4-RUN — TaskRun 状态机 v2 与终止（Lease 只读消费）` |
| L197 | `Title：TaskRun 状态机 v2（AWAITING_REVIEW/TERMINATION_*）、Lease、证据` | `Title：TaskRun 状态机 v2（AWAITING_REVIEW/TERMINATION_*/TERMINATED_UNCERTAIN）、终止证据、Lease 只读消费` |
| L201 | `Background：v2.1 需 AWAITING_REVIEW/TERMINATION_* 与 SessionLease。` | `Background：v2.1 需 AWAITING_REVIEW/TERMINATION_*（partial 为标记）与"Lease 失效→终止"的消费侧；Lease 表/API 由 T4-DELIV 主责。` |
| L202 | `Objective：状态机/Lease/证据可用。` | `Objective：状态机/终止证据/Event 无 Lease 的展示可用。` |
| L211 | `- [ ] Lease 表与 API` | `- [ ] Lease 只读投影与失效联动（表/API 由 T4-DELIV 提供，见 W-4）` |
| L225 | `\| AC-3 \| Lease 到期 fail-closed \| E2 \| 测试 \|` | `\| AC-3 \| Lease 失效 → 终止链（消费 DELIV 事实） \| E2 \| 终止证据 \|` + 新增 `\| AC-4 \| Event 运行不产生/不需要 Lease；RUN-01 显示 N/A \| E2 \| API+截图 \|` |

### W-4 `T4-task-orders.md` T4-DELIV（L337–L368）

- 在 `Title`/`Objective` 增加：`SessionLease 签发/续租/吊销/防重放`。
- 交付清单追加：`- [ ] SessionLease 表与 API（签发/续租/吊销/校验；表不与 policy_lease 混用）`。
- AC 追加 `AC-4`/`AC-5`（见 §4.2）。

### W-5 `architect/module-impact-plans/mkt.md`/`pd-sec` 其它引用

- `pd-sec` 把 Lease 列为 `RUN/GW/DSH` 的表述（汇总 §3.4 记录 L28）改为 `DELIV（写）/ RUN（读）/ FLT（校验）`；所有者：SEC PD（本文件不改 PD）。

---

## 6. 契约侧补丁（Architect 下一轮应用）

### P-LS-01 `resource-manifest-contract.md` §5.1 追加归属声明

**位置**：§5.1 `- **激活条件**：…` 之前。

**插入**：

```text
- **归属（A5）**：SessionLease 的表与签发/续租/吊销 API 由 **会话资源交付（DELIV）** 主责；RUN 只读并在运行详情展示摘要、在 Lease 失效时执行终止链；FLT 仅用心跳 `sessionLeases[{leaseId,sequence}]` 做交叉校验（只读）。Event 线**不签发** SessionLease（N7），见 `final-round/p4-lease-authority.md` §3。
- **单一写入方**：Lease 状态只由 DELIV 写；`revocationEpoch` 的单一生产者为 DELIV 会话服务（单调递增）。RUN/FLT/GW 只比较，不递增、不续租。
```

### P-LS-02 `execution-pool-and-dsh-registration.md` §5 心跳字段说明

**位置**：§5 心跳示例（L175–L185）之后。

**插入**：

```text
- 心跳中的 `sessionLeases[]` 用于**交叉校验**（FLT 只读）：`(leaseId, sequence)` 与 DELIV 记录不一致 → 告警 `LEASE_SEQUENCE_MISMATCH`；FLT 不据此判定授权有效性，也不修改 Lease。Event 运行不产生 Lease 条目（N7）。
```

### P-LS-03 `resource-manifest-contract.md` §10 开放决策

**位置**：§10 表格（L372–L379）末行之后。

**插入**：

```text
| N7 | Event TaskRun 是否有 Lease | **无**（一期）；Event fail-closed 由派发门禁 + ToolGrant TTL + revocationEpoch 推送承载；如 Human 要求强租约，另立 ADR | Human（如需变更） |
```

---

## 7. 验收（E2 级）

1. **单一写入**：RUN/FLT 无法直接改 Lease（API 无写权限；越权 → 403）。
2. **fail-closed 产生**：DELIV 侧 Lease 过期 → 工具调用被拒（`LEASE_EXPIRED`），早于 RUN 终止记录。
3. **消费**：RUN 在 Lease 失效后进入终止链，`reason=LEASE_EXPIRED`，证据含 `leaseId/sequence/expiresAt`。
4. **epoch**：仅 DELIV 递增；重复撤销不重复 +1；DSH 收到更低 epoch 拒绝并告警。
5. **Event**：Event 运行的 API/页面/审计中**不出现** Lease 字段（除显式 `N/A` 文案）。
6. **交叉校验**：篡改心跳 `sequence` → `LEASE_SEQUENCE_MISMATCH` 告警，无放行。
7. **AC 归属**：T4-RUN 无"Lease 表/API"交付项；T4-DELIV 有对应 AC。

> 全部 **NOT RUN**；需测试 DB + 测试节点；未修改 Task Order 本体。

---

## 8. 未决与 NOT RUN

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| L-1 | Lease 物理表前缀/命名（`deliv_session_lease` vs `market_session_lease`） | `deliv_session_lease`（所有权清晰） | Architect + DELIV（实现前定） |
| L-2 | RUN 吊销 Lease 的方式：内部命令 vs 事件消费 | **事件消费优先**（`LEASE_REVOKED`），内部命令仅作同步补偿 | Architect + RUN/DELIV |
| L-3 | Event 是否二期需要执行租约 | 暂不需要；如需另立 ADR | Human（不在一期） |
| L-4 | `dispatchLeaseMs` 与 TaskRun Lease 的命名冲突 | 文档统一为"调度器租约"/"会话租约" | Architect |

- **NOT RUN**：未改 T4 Task Order/`baseline-summary`/`mkt.md`/PD 文件（回写由 Manager/Owner 执行）；未建表/未实现 Lease API；未跑用例；未 commit/push；未伪造 Human 确认。
