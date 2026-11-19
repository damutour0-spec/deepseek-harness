# 契约返工交付索引（EAAGP-004-v2 · Architect 契约返工轮）

- 文档状态：`proposed`（P0 契约返工产物；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 来源：`.tasks/review/EAAGP-004-v2/joint-check-rework-task.md`（10 项 P0）；`.tasks/review/EAAGP-004-v2/architect/joint-check-sec-flt.md`（1318 行联合校验）
- 边界：本目录**只包含契约返工文档**；未修改生产代码、Migration、SEC 注册表、PD 文件、`docs/adr`；未 commit / push；未伪造 Human 确认。

---

## 0. 一句话结论

10 项 P0 均已有**可审阅的契约级**产物；但**还不能进入 Human 设计基线冻结**，原因不在本目录，而在：ADR-15/SEC 注册表尚未批准、`execution_pool` 归属回写尚未执行（Manager 负责）、OQ-SEC-10 仍 OPEN、Human 三评审点未进行、本目录未经第二轮联合校验。

---

## 1. 交付清单与状态

| # | 交付 | 覆盖 P0 | 状态 | 关键结论 |
|---|---|---|---|---|
| 1 | [`adr-bulk-revoke-draft.md`](./adr-bulk-revoke-draft.md) | P0-1 | ✅ 契约完成（待 Human/SEC） | 新增 **ADR-15（proposed，extends ADR-0011）**，第 4 类 kind `market-grant-bulk-revoke` + `eaagp.bulk-revoke-proposal/v1` + SEC 注册表种子（1 kind / 4 Action） |
| 2 | [`sec-approval-api-contract.md`](./sec-approval-api-contract.md) | P0-2 | ✅ 契约完成 | 创建/列表/详情/决策/撤回/nonce 全定义；校验顺序固定；事务边界（进程内 `createApproval(tx)`）；四类 canonical payload（含新增 listing-review schema）；**ACTIVE 不得由决策直接写入** |
| 3 | [`approvals-schema-migration.md`](./approvals-schema-migration.md) | P0-3 | ✅ 契约完成（DDL 草案） | `approvals` 加列/约束/部分幂等索引；`approval_decisions` 扩展；`approval_nonce`；统一枚举（代码权威 + DB CHECK）；三层枚举冲突收敛表 |
| 4 | [`activation-receipt-contract.md`](./activation-receipt-contract.md) | P0-4 | ✅ 契约完成 | `sec_activation_receipt` 表；`market.activation.receipt.v1` 事件；GET/refresh API；签名/完整性级别；幂等；LOST 服务端判定；对账 |
| 5 | [`grant-subscription-state-machine.md`](./grant-subscription-state-machine.md) | P0-5 | ✅ 契约完成 | Grant/订阅状态机 + `activation_state` 子状态；`ACTIVATION_PENDING`；回执驱动；撤销优先；`effectiveState` |
| 6 | [`approval-migration-order.md`](./approval-migration-order.md) | P0-6 | ✅ 契约完成 | M0–M11 顺序；Node 回填脚本规则；`web-legacy`/`approvals.ts` 兼容；C-07 共享顺序；退役需 Human |
| 7 | [`sec-read-models.md`](./sec-read-models.md) | P0-7 | ✅ 契约完成 | Principal/Action/Audit/Bulk/Wave/Key 读模型 + 必备命令；SEC 12 页 API 矩阵；Action 命名收敛 |
| 8 | [`d5-pool-candidate-contract.md`](./d5-pool-candidate-contract.md) | P0-8 | ✅ 契约完成 | 删除/降级 `market_pool_member`/`pool_member`；`member` vs `eligible`；C1–C9 + `CAND_*`；候选/matched-pools API；`dispatchDecision` v1.1；容量口径 |
| 9 | [`execution-pool-owner-fix.md`](./execution-pool-owner-fix.md) | P0-9 | ⏳ 清单完成，**回写由 Manager 执行** | 38 条精确补丁（文件/行/原文/替换）；含本轮发现的“技术方案增补 §3.1 已部分修正” |
| 10 | [`flt-read-apis-r09-r21.md`](./flt-read-apis-r09-r21.md) | P0-10 | ✅ 契约完成 | R-09～R-21 全量；R-03/R-05/S-04 补丁；revision/CAS；challenge 两阶段；错误码/权限 |

> 图例：✅ = 本目录内契约已可审；⏳ = 依赖其他 Owner 执行；**没有任何一项在本轮被标记为“已验证/已实现”**。

---

## 2. 阅读顺序（给 Human / SEC / Manager / 下一轮校验）

1. 先读本文件 §4（冻结门禁自评）与 §5（残余决策），判断“能否进入再校验”。
2. 安全/审批线：`adr-bulk-revoke-draft.md` → `sec-approval-api-contract.md` → `approvals-schema-migration.md` → `approval-migration-order.md` → `activation-receipt-contract.md` → `grant-subscription-state-machine.md` → `sec-read-models.md`。
3. FLT 线：`d5-pool-candidate-contract.md` → `flt-read-apis-r09-r21.md` → `execution-pool-owner-fix.md`。
4. 交叉检查：§3 一致性矩阵 + §6 本轮核对记录。

---

## 3. 跨文档一致性矩阵（避免“同一件事三处定义”）

| 主题 | 唯一权威文档 | 其他文档的角色 |
|---|---|---|
| 审批生命周期/API/决策校验 | `sec-approval-api-contract.md` | `grant-subscription-state-machine.md` 引用；`activation-receipt-contract.md` 只定义回执 |
| `approvals` 字段/枚举/DDL | `approvals-schema-migration.md` | `approval-migration-order.md` 定义顺序；API 契约引用枚举 |
| Migration 执行顺序/兼容/回滚 | `approval-migration-order.md` | `approvals-schema-migration.md` 只给 DDL |
| ActivationReceipt | `activation-receipt-contract.md` | 状态机引用；审批 API 只写 `activationState` |
| Grant/订阅状态机 | `grant-subscription-state-machine.md` | 回执契约定义事件；审批契约定义决策 |
| 批量撤权 kind/payload/执行 | `adr-bulk-revoke-draft.md` | `sec-read-models.md` §6 定义读/命令；审批 API 引用 |
| SEC 读模型 | `sec-read-models.md` | 审批详情复用 API 契约 §6 |
| 池候选 `member/eligible/CAND_*` | `d5-pool-candidate-contract.md` | FLT API 契约引用 R-14/R-11 |
| FLT API 端点/字段 | `flt-read-apis-r09-r21.md` | D5 契约引用候选语义 |
| 归属（MKT→FLT） | `execution-pool-owner-fix.md`（执行清单） | 基准 = `docs/architecture/技术方案.md` §8 |

### 3.1 统一命名（全目录一致）

| 项 | 取值 |
|---|---|
| 审批 kind | `market-listing-review` / `market-agent-grant` / `market-automation-subscribe` / `market-grant-bulk-revoke`；`market-install` 退役 |
| 审批状态 | `PENDING/APPROVED/REJECTED/EXPIRED/INVALIDATED/WITHDRAWN`（+ `UNKNOWN` 仅历史） |
| 决策 | `APPROVE/REJECT`（输入兼容旧值） |
| `activationState` | `N/A/ACTIVATION_PENDING/ACTIVE/ACTIVATION_FAILED/RECEIPT_LOST/PARAM_CHANGED` |
| 回执状态 | `state=PENDING/RECEIVED/FAILED/LOST`；`mkt_status=PENDING/ACTIVE/FAILED/PARAM_CHANGED/UNKNOWN` |
| 池候选原因码 | `CAND_*`（门禁仍用 `SHR_*`） |
| FLT 错误码 | `FLT_*` |
| 物理表 | `sec_*`（SEC）、`flt_pool`/`flt_dsh_resource`/`flt_resource_attestation`（FLT）、`market_*`（MKT） |
| ID 前缀 | `apr.` / `agr.` / `sub.` / `bkr.` / `act.` / `chl.` / `evt.` / `dshres.` / `pool.` |

### 3.2 本轮已消除的语义冲突

| 冲突（联合校验） | 处理 |
|---|---|
| 三套 decision 枚举 | 对外 `APPROVE/REJECT`；输入兼容；DB CHECK（`approvals-schema-migration.md` §4.4） |
| 审批通过 = ACTIVE | 拆 `status` + `activation_state`；回执驱动（`grant-subscription-state-machine.md`） |
| `state` 与 `mkt_status` 混用 | 事件只带 `outcome`；投影表两轴（`activation-receipt-contract.md` §2/§4） |
| `member` 单布尔 | `member` + `eligible`（`d5-pool-candidate-contract.md` §3） |
| `market_pool_member` 物化 | 不建；EP-INV-08（`d5-pool-candidate-contract.md` §1/§2） |
| `PENDING` 审批却有 `ACTIVATION_PENDING` | 审批未决 `activationState=N/A`；APPROVED 后才转（已在本轮修订） |

---

## 4. 冻结门禁自评（对应联合校验 §11.2）

| # | 门禁 | 本目录状态 | 还差什么 | 判定 |
|---|---|---|---|---|
| 1 | ADR 第 4 类 kind + SEC 注册表 | 草案完成（ADR-15 + 注册表种子） | Human 批准 ADR；SEC 落注册表 | **未闭合**（契约级已满足） |
| 2 | SEC 审批/回执契约 | 审批 API + 回执契约完成 | 第二轮联合校验 | **契约级满足** |
| 3 | activation 状态机 | Grant/订阅状态机完成 | 回执表/消费者落地 | **契约级满足** |
| 4 | approvals 迁移顺序 | M0–M11 + 回填 + 兼容完成 | SEC/Manager 确认 C-07；Human 批准退役 | **契约级满足** |
| 5 | SEC 读模型 | 6 类读模型 + 12 页矩阵完成 | SEC 确认 Action 命名（`mkt.revocation.read` vs `sec.revocation.read`） | **契约级满足（1 项待 SEC）** |
| 6 | D5 候选契约 | member/eligible/CAND_*/dispatchDecision v1.1 完成 | FLT 实现；PD 字段回写 | **契约级满足** |
| 7 | execution_pool 归属回写 | 38 条补丁清单完成 | **Manager 执行回写**；蓝图/ADR 需 Human | **未闭合** |
| 8 | FLT R-09～R-21 | 全量完成 | FLT 实现 | **契约级满足** |
| 9 | OQ 处置 | 见 §5 | OQ-SEC-10 保持 OPEN；若干 OQ 待 Human/SEC | **部分闭合** |
| 10 | Human 三评审点 | **未进行**（本目录不替代） | Human | **未闭合** |

**结论**：1/7/10 未闭合（均非本目录可单独完成）；6/9 部分闭合；2/3/4/5/8 在契约级已满足。**不满足“可冻结”条件**，但**满足“提交第二轮联合校验”的条件**（见 §7）。

---

## 5. OQ 处置（按任务 §3 + 联合校验 §10）

| OQ | 处置 | 本目录落点 | 状态 |
|---|---|---|---|
| OQ-SEC-07（wave/补偿归属） | 事实归 RUN/GW/DSH；SEC 只读投影；waveId 由 MKT 回执返回 | `sec-read-models.md` §7 | **建议关闭**（待 RUN 字段确认） |
| OQ-SEC-09（market-install 历史） | 只读视图、不迁移、不新建等价 Grant | `adr-bulk-revoke-draft.md` §3、`approval-migration-order.md` §3 | **建议关闭** |
| OQ-SEC-10（审计导出） | 保持 OPEN；导出独立工作区 + 再授权；不阻塞本期 | `sec-read-models.md` §5.1 | **保持 OPEN** |
| OQ-SEC-14（批量重审批阈值） | 增加→INVALIDATED；减少→确认；目标非 ACTIVE→移出；租户级双人 | `adr-bulk-revoke-draft.md` §2 决策 3/4 | **建议关闭**（Human 确认双人） |
| OQ-SEC-15（epoch 生产者/防回滚） | 按联合检查口径**建议关闭**：单一生产者（建议 MKT/DELIV 会话服务）维护 **per-resource** 单调 epoch；Lease/ToolGrant 携带 `revocationEpoch + issuedAt + nonce`；DSH 本地持久化最大 epoch，收到更低 epoch 拒绝并告警；本地状态损坏 → fail-closed | 联合校验 §10.1（本目录未展开新契约；生产者归属待 SEC/RUN/GW 确认） | **建议关闭**（按任务 §3；实现前需确认生产者） |
| OQ-FLT-08（读 API） | R-09～R-21 写入契约 | `flt-read-apis-r09-r21.md` | **建议关闭** |
| OQ-FLT-10（心跳 v2） | additive；缺字段 UNKNOWN 不填 0；权威分离 | 同上 §15.1 | **建议关闭** |
| OQ-FLT-11（rotate-key） | R-12 + R-21 挑战；过渡期/级联 | 同上 §5/§14 | **建议关闭**（SEC 确认密钥 purpose） |
| OQ-FLT-13（revision/CAS） | 池/资源各自 revision；`If-Match`/`expectedRevision` | 同上 §1/§8/§15 | **建议关闭** |
| OQ-FLT-17（matched-pools） | 独立 API、复用派生、`noMatchReason` | `d5-pool-candidate-contract.md` §6 | **建议关闭** |
| OQ-FLT-18（容量口径） | 资源全局并发扣减；池页展示；跨池不可相加；全局去重 | 同上 §8、`flt-read-apis-r09-r21.md` §15.3 | **建议关闭** |
| OQ-FLT-02/03/05/07/12/14/15/16、OQ-31 | 不因本目录关闭 | 各契约标注“待 Human/SEC/Manager” | **保持 OPEN** |

> 说明：任务 §3 把 OQ-FLT-08/10/11/13/17/18 写为“写入契约后关闭”。本目录已完成写入；是否正式关闭需 Manager 在 Decision Log 记录，**本文件不代替 Manager 关闭**。

---

## 6. 本轮核对记录（只读证据）

| 核对项 | 结果 |
|---|---|
| 读了 `joint-check-rework-task.md`、`joint-check-sec-flt.md`（1318 行） | ✅ |
| 读了 `pd-sec/11`、`pd-sec/12`、`pd-sec/06`；`pd-flt/functional-points`、`review-focus`、`design-handoff`（部分） | ✅ |
| 读了 `usage-grant-contract.md`、`automation-subscription-contract.md`、`execution-pool-and-dsh-registration.md`、`scheduling-and-capacity.md`、`architecture-design-package.md`（相关节）、`implementation-slices.md`、`module-impact-plans/flt.md`、`module-impact-plans/mkt.md`、`adr-drafts.md`、`tech-solution-v1.2-changes.md`、`architect-assignment.md`（相关节） | ✅ |
| 读了 `docs/adr/0006`～`0012`、`docs/architecture/技术方案.md` §8、`docs/architecture/架构蓝图.md` L118–190 | ✅ |
| 读了现状代码/迁移：`governance/src/v1.ts` L355–377、`approvals.ts` L1–60、`migration-v31-detailed.sql` L125–160、`migration-p2.sql` L38、`schema.sql` L224、`web-legacy/src/pages/Approvals.tsx` | ✅ |
| **发现**：`tech-solution-v1.2-changes.md` §3.1 行 5/6 已标 **FLT**（与联合校验记录“归 MKT”不同） | 已写入 `execution-pool-owner-fix.md` §7 |
| **发现**：`架构蓝图.md` L184 仍写“三 kind” | 已写入 `execution-pool-owner-fix.md` F-34 |
| **发现**：`module-impact-plans/mkt.md` L16–17 仍把 Pool/Resource 列为 MKT 新增（联合校验未列） | 已写入 F-30 |

---

## 7. 是否满足“再一轮联合校验”

**满足**（10 项 P0 均有可核对产物，且互相引用一致），但请联合校验重点核查以下 8 点：

1. ADR-15 与 ADR-0011 的 `extends` 关系是否被接受；第 4 类 kind 的归属（SEC vs MKT）是否认同。
2. 审批未决 `activationState=N/A`、审批通过转 `ACTIVATION_PENDING` 的时序是否与 PD 的“待审批/等待激活”文案一致。
3. Listing 也走 ActivationReceipt（`subjectType=LISTING`）是否被 SEC/MKT 接受；若不接受，需在契约中明确“Listing 无回执”的例外。
4. `activation_state` 放在业务表 + 审批投影两处同值，是否会被实现成双写不一致；是否应只保留一处权威。
5. 批量撤权对象归 SEC（`sec_bulk_revocation`）与 PD 的 `mkt.grant.bulk-revoke.request` 命名是否冲突。
6. `sec.revocation.read` 取代 PD 的 `mkt.revocation.read` 是否被 SEC 接受。
7. `dispatchDecision` v1.1 的 `candidateSetDigest` 覆盖范围是否足以复现排除原因。
8. `execution-pool-owner-fix.md` 的 38 条补丁是否有遗漏/误伤（尤其技术方案增补已部分回写的状态）。

---

## 8. 残余问题（需 Human / SEC / Manager 决策）

| # | 问题 | 建议 | 决策人 |
|---|---|---|---|
| R-01 | ADR-15 是否接受；是否需 Human 新 ADR 编号 | 接受；编号 ADR-15 | Human + Manager |
| R-02 | 批量上限 500、租户级双人是否强制 | 500；TENANT 强制 2 人 | Human + SEC |
| R-03 | 批量对象归属 SEC 还是 MKT | SEC | SEC + Manager |
| R-04 | Listing 是否必须有回执 | 必须（统一链） | SEC + MKT |
| R-05 | `activation_state` 权威位置（业务表 vs 审批投影） | 业务表权威；审批投影只读同步 | SEC + Architect |
| R-06 | `sec.revocation.read` vs `mkt.revocation.read` | 统一 `sec.*` | SEC |
| R-07 | WITHDRAWN 是否 MVP | flag 默认 off；契约保留 | Human + SEC |
| R-08 | `approval` 退役的 Human 批准与备份 | Manager 组织 | Human + Manager |
| R-09 | 审计导出/保留（OQ-SEC-10） | 保持 OPEN；独立工作区 | Human + SEC |
| R-10 | 管理面全量可见（OQ-FLT-02） | 管理面全量 + 审计；DSH 门禁空列表 | Human + Manager |
| R-11 | DRAINING 运行中语义（OQ-FLT-03） | 继续运行、不接新任务、可恢复 | Manager + AUTO |
| R-12 | 心跳/临期阈值（OQ-FLT-05） | 15s/3×/2h 配置化，先按建议值 | Architect + SEC（实测后调） |

---

## 9. NOT RUN / 未执行（全目录）

- 未修改生产代码、Migration、SEC 注册表、PD 文件、`docs/adr`、架构基线。
- 未创建任何表/API/Action/事件/消费者；未执行审批、激活、回执、批量撤权、候选、调度、轮换、挑战。
- 未跑测试（E1/E2/E3）、未做容量/性能实测、未做 E2E/QA/Human 验收。
- 未 commit / push；未伪造 Human 确认、SEC 登记或 Manager 关闭 OQ。
- 所有文档状态为 `proposed`；ADR-15 亦为 `proposed`。
