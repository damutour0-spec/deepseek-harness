# GAP-C 跨域架构修正方案 v1.0

| 项 | 内容 |
|---|---|
| 文档 ID | GAP-C-REMEDIATION-1.0 |
| 状态 | 设计基线 **G0 ACCEPTED**；ADR-C01、ADR-C02、ADR-C03 **G1 ACCEPTED**。接受记录是 §0 `AC-M0-DECISION-2026-12-10`，指向本文档版本 GAP-C-REMEDIATION-1.0。该接受不是 C 消费写路径或 `pdp.ts` 的实施授权，实施任务仍未开工。2026-12-09 按 Kimi 跨域复核 CONDITIONAL PASS 修订了跨方案门、安全回滚、integration/B-1 排序、Provider 边界和两处事实；八维评级不因该次修订或本次接受而上调 |
| 日期 | 方案正文 2026-12-09。决定 2026-12-10 |
| 差距基线 | [gap-assessment.md](./gap-assessment.md)（Owner 已接受为当前差距记录）。八维评级不在本方案中上调 |
| 评审附录 | [review-addendum.md](./review-addendum.md) |
| 冻结基线 | `feat/eaagp001-ontology-skill` @ `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d`。`docs/architecture/00`–`03` 与 ADR-002，状态 FROZEN 1.0.0 |
| 代码对照 | 分支 `damutour0-spec/gap-c` @ `ffcaaf0452b21bb8e3d89891e329c066b63015e2` 所含的产品代码（与盘点时相同，本方案不改这些文件） |
| 本方案未做 | 未改产品代码、迁移 SQL、配置、gate、部署或生产策略；未连接生产；未 DROP；测试 **NOT RUN**。§0 只记录设计接受，不改变这句 |

## 0. 决策记录 AC-M0-DECISION-2026-12-10

| 项 | 内容 |
|---|---|
| ID | `AC-M0-DECISION-2026-12-10` |
| 决策人 | Owner（Home Chat item 30 event e528） |
| 日期 | 2026-12-10 |
| 性质 | 该事件明确接受下列推荐项。这不是 Worker 代签，文中不出现自然人姓名 |
| 指向版本 | 本文档 GAP-C-REMEDIATION-1.0（标题 v1.0）。G0、G1 与 ADR-C01/C02/C03 接受的是这一版本，不另起方案版本号 |
| 同一记录 | [review-addendum.md](./review-addendum.md) §8 是同一条记录，不是第二次签署 |

本决定接受的选择：

1. **ADR-C01（ACCEPTED）**。Grant 是 Assignment 的强授权依据。Assignment 保存创建快照和当前投影。一个 Grant 可以有多个 Assignment；一个 Assignment 只绑定一个 Grant，且不可改绑。撤权只影响对应 `grant_id`，历史不改写。唯一键采用方案 1：以 `(runtime_instance_id, grant_id, subject_id)` 替换现有 `(runtime_instance_id, role_id)` 约束。多岗位采用每个岗位一行，并保存服务器主体快照。不信任调用方传入的用户 ID。方案 2（同一实例、同一 role 同时只有一行）与「用 `subject_digest` 充当唯一 `subject_id`」不采用。库里的旧唯一约束在迁移落地前仍然存在；本决定不把它写成已经被替换。
2. **ADR-C02（ACCEPTED）**。C 发布 Grant 状态与 epoch。B 对每一次受保护调用产生新的 Decision。RUN 按该 Decision 所指定的策略执行。禁止重放旧的 ALLOW。PDP 不可达则失败关闭。传播时限的数值暂不承诺 SLO，在 M3 测量之后另作决定。收尾策略由 Decision 引用，不由 Runtime 临场选择。
3. **ADR-C03（ACCEPTED）**。只有 Human 业务负责人可以写入 `CONFIRMED`。支持 `REJECTED`、`NEEDS_REVIEW`、`SUPERSEDED`，修订追加审计，不改写已确认行。三层价值不合成一个分数。默认确认人与申请人、Grant 批准人、执行该 TaskRun 的 Runtime 分离。Agent 与服务账号不得确认，也不得填进 Human Actor。
4. **同步接受的推荐项**。Task Definition 归 RUN，不列入 A 的资产类型；A 只提供被引用的 Release 与 Digest，不建第二份权威（`ACX-RUN-TD-01`）。Release 四段一致性（数据库事务原子性、Artifact 存储一致性、Release 状态机、Outbox 可靠投递）以及 `release.CREATED`、`release.FROZEN`、`release.APPROVED`、`release.SIGNED`、`release.CONSUMABLE` 五态被接受；这些名字不替换 `asset_version` 的生命周期词，也不替换需求目录里已有的审批、灰度和激活用词（`ACX-A-REL-01`）。Context 纳入六类（Skill、Tool、Knowledge、Context、Ontology、Schema）；Connector 保留为交付通道，不作为第七类生产资产纳入强制矩阵；名单再变化另走 ADR（`ACX-A-TYPE-CONNECTOR`）。`ACX-B-M0`、`ACX-REQ-MAP-01`、`ACX-XREG-01` 的推荐决定一并接受，完整记录以 PR #41 为准，本文件不另写第二套正文。
5. **`GAPC-P0-05.SHAPE`（ACCEPTED）**。Decision 输入包含 grant 标识和撤权 epoch。这只是形状决定，不授权修改 `governance/src/pdp.ts`。`GAPC-P0-05.IMPL` 继续等待 integration 合入当时的当前主线并完成差异复核、B-1 窗口以及 RS 排序。B-1 的结果仍然未知。

保留的边界：八维评级不上调。E1–E9 与本方案涉及的测试仍是 **NOT RUN**。B-1 结果未知。生产 **NOT ADMITTED**。M1 仅非重叠实现，C 的消费写路径不因本决定提前。不改 PR #38 的冻结正文，不改 `docs/architecture/00`–`03` 与 ADR-002。`GAPA-R0-06` 与 `GAPA-R0-01` 不由这三份 ADR 代替。G2、G3、G4 仍是 NOT RUN。本决定不合并 PR，也不修改产品代码。

本方案服从冻结基线，不改写基线。发现冲突时，修正实现侧的设计，不把基线改成迁就 `revokeGrant` 级联停会话、调用方自报 digest，或 L0/L2/L3 全局计数。

调用顺序固定为：

A Asset Release → C RolePackage Build/Release → Listing → Application → 四眼 Approval → Grant → RUN Assignment / Manifest → TaskRun → C BusinessOutcome。

## 1. 评级、门禁、证据、风险分开

八维成熟度是**当前证据**，本方案不改变它们。门禁是**下一步能否开工或能否宣称通过**。二者不是同一个数。

| 维度 | 当前成熟度（保持） | 对应门禁未通过的原因 |
|---|---|---|
| MKT 消费界面 | S2 | 没有真实后端上的控制台会话 |
| 授权生命周期 | S3 | 四眼正向只在临时夹具上证明；续期与到期落库未做；不能写成闭环 |
| RolePackage | S2 | 上架仍信任调用方标志和 digest |
| Assignment / Manifest | S2 | Assignment 不引用 Grant |
| TaskRun | S2 | 撤权不产生新的 Decision；存量运行不按策略复检 |
| BusinessOutcome | S0 | 没有人工确认机制 |
| 运营闭环 | S2 | 全局计数不是三层价值，也没有进入新版本 |
| 安全合规 | S3 | 真实窗口的负向、跨节点和三种身份同条审计未证明 |

| 门禁 | 含义 | 当前 | 通过之前禁止的宣称 |
|---|---|---|---|
| G0 | Human 接受本方案为设计基线 | **ACCEPTED**（§0，指向 GAP-C-REMEDIATION-1.0） | 在接受前按本方案改代码。接受后仍不抬高八维评级，也不提前打开 C 消费写路径 |
| G1 | ADR-C01、ADR-C02、ADR-C03 经 Human 批准 | **ACCEPTED**（§0，同一文档版本） | 在接受前把这三份决定写成已生效。接受后它们是设计决定，不是 `pdp.ts` 或消费写路径已改的证明 |
| G2 | P0 各项在 LAB 留下正向和负向证据 | NOT RUN | 宣称 A→C、Grant→Assignment、TaskRun→Decision 已经一致 |
| G3 | P1 的人工 BusinessOutcome 与三层价值证据 | NOT RUN | 宣称业务价值闭环通过 |
| G4 | 场景 C-E2E-01 在同一 LAB 跑完 E1–E9 | NOT RUN | 宣称 C 闭环验收通过 |
| 生产准入 | 独立的 Human 决定 | **NOT ADMITTED** | 在生产执行本方案的任何写路径 |

技术 PASS 不等于生产准入。某一扇门禁通过，只说明该门禁的证据存在，不抬高上表的 S 等级，也不打开生产。

优先级：

| 优先级 | 内容 | 负向测试 |
|---|---|---|
| P0 | 跨域对象一致性：A→C 对账、Grant→Assignment、TaskRun→Decision | 与该项同时设计和同时验收，不放到 P2 再补 |
| P1 | 业务价值闭环：BusinessOutcome、三层分开计量、反馈进入新版本 | 伪造确认、用计数冒充价值，与 P1 同时验收 |
| P2 | 真实消费界面与完整场景 C-E2E-01 | P2 的排期靠后，不表示 P0/P1 的负向可以晚于对应正向 |

## 2. 对象模型

领域所有权不变：A 持有 Asset 与 Asset Release；C 持有 RolePackage Release、Listing、Application、Grant、价值复核；RUN 持有 Assignment、Manifest/Load、TaskRun 和运行证据；B 持有 Principal、Action Registry、Policy、Approval、Decision 和审计契约。B 不把业务行收进治理库。

```text
Asset Release (A, 不可变 Version + Digest)
        │ 三个核验点都回读这一行，不接受调用方自报
        ▼
RolePackage Release (C 自己的版本 ID，钉住若干 A Release)
        │ 统一 Manifest：Skill / Tool / Knowledge / Context / Ontology
        ▼
Listing Revision (C，只引用已核验的 RolePackage Release)
        ▼
Application (C，能力是 Listing 已发布能力的子集；本身不授权)
        ▼
Approval 四眼 (B 的审批事实；两名不同主体；申请人不是批准人)
        ▼
Grant (C，强授权依据；范围、期限、主体、Release、epoch)
        │ 1
        │ *
        ▼
Assignment (RUN，创建时服务器核验 Grant；保存快照 + 当前投影)
        ▼
Manifest / Load (RUN，观测 Digest 必须等于快照 Digest)
        ▼
TaskRun (RUN，历史行不删不改写)
        │ 每次受保护 Tool 调用
        ▼
Decision (B，新的一次；Grant 当前状态是输入)
        ▼
BusinessOutcome (C，只有 Human 业务负责人能 CONFIRMED)
```

### 2.1 Grant 是强授权依据

创建 Assignment 时，RUN 只信任服务端读到的 Grant 行和 A/C 的 Release 行。请求体里的状态、租户、digest、岗位、范围和有效期是候选值，不是依据。任一不一致都拒绝，并且不插入 Assignment。

服务端必须同时成立：

| 检查 | 权威来源 | 失败时 |
|---|---|---|
| Grant 当前有效状态为 ACTIVE | `market_grant` 行，加上期限的有效状态，不只看原始 status 列 | 不创建 Assignment |
| `now` 落在 `effective_at` 与 `expires_at` 内 | Grant 行上的时间列 | 过期视为无效，即使 status 仍写着 ACTIVE |
| Tenant 一致 | Grant.`tenant_id`、调用者已验证租户、目标节点租户 | 不创建，不泄露另一租户的对象是否存在 |
| RolePackage Release 一致 | Grant 所钉的 `release_id` 等于服务器上的 C Release 行 | 拒绝 |
| Digest 一致 | Grant.`release_content_digest` 等于该 Release 行的 digest，并等于所引用的 A Release digest 闭包 | 拒绝，不降级继续 |
| 岗位主体一致 | Grant 的 `subject_type` 与服务器主体快照 | 拒绝调用方自报的岗位 |
| 范围不扩大 | Assignment 能力是 Grant.`allowed_capabilities` 的子集 | 拒绝扩大 |

Assignment 保存两类事实，不能合成一列：

| 种类 | 列（建议名） | 谁写入 | 能否事后改 |
|---|---|---|---|
| 创建时授权快照 | `grant_id`，`grant_revision_at_create`，`grant_epoch_at_create`，`release_id`，`release_content_digest`，`tenant_id`，`subject_type`，`subject_id`，`subject_digest`，`scope_digest` | RUN，在核验通过的同一事务 | 否。换授权必须新建 Assignment |
| 当前投影 | `observed_grant_status`，`accept_new_tasks`，`state` | RUN，依据后来读到的 Grant 行和 Decision 更新 | 可更新。它不是授权权威 |

`subject_id` 取服务器上的主体标识。主体是单个组织岗位时，`subject_id` 是该 `position_id`。主体是一组岗位时，ADR-C01 已选定：每个岗位一行，各自保存该岗位 ID，并保存服务器复制的主体快照。不把 `subject_id` 收成 Grant 的 `subject_digest`。禁止用调用方传入的用户 ID 填 `subject_id`。

当前 Grant 是否仍然有效，权威始终是 C 的 Grant 行（`status`、`revocation_epoch`、期限）。Assignment 上的 `observed_grant_status` 只是 RUN 的投影。B 做 Decision 时读 Grant 行，不读这列投影来代替。

### 2.2 基数

| 规则 | 设计 |
|---|---|
| 一个 Grant 可以有多个 Assignment | 不设 `UNIQUE (grant_id)`。ADR-C01 已选方案 1：实施时以 `UNIQUE (runtime_instance_id, grant_id, subject_id)` 替换现有 `UNIQUE (runtime_instance_id, role_id)`（`migration-v31-detailed.sql` 第 48 行）。该旧约束今天仍在。同一实例上因另一个 Grant 或另一个岗位再插一行，在替换落地之前仍然不被现有表支持。本决定不把尚未执行的替换写成库已经允许多行 |
| 一个 Assignment 在任一时刻只依据一个有效 Grant | `grant_id` 不可空且创建后不更新。不提供「改绑到另一个 Grant」的接口 |
| 撤权只停止依赖该 Grant 的 Assignment 接新任务 | `accept_new_tasks=false` 的过滤条件是 `assignment.grant_id = 被撤权的 grant_id` |
| 其他 Grant 不受影响 | 另一 `grant_id` 的 Assignment 保持原投影，除非它自己的 Grant 失效 |
| 历史 TaskRun 不删除、不抹掉 | 撤权、退役、回滚都不执行 `DELETE` 或把 `task_run` 的 release、digest、输入改写成别的版本 |

幂等：同一租户、同一调用方键、同一业务载荷，返回第一次的 Assignment。同一键不同载荷冲突，不覆盖。不同 Assignment 使用不同键。这不承诺传输层只送达一次。

### 2.3 A 与 C 的权威对账

A 拥有 Asset Release。C 拥有 RolePackage Release。C 的版本 ID 由 C 铸造，但每一处内容引用都保存 A 的 Release ID 和 Digest，不把 A 的 ID 换成 C 的序列后再当作 A 的权威。

三个核验点都回读 A 的 Release 行：

| 节点 | 现有缺口 | 目标 |
|---|---|---|
| RolePackage 组包 | `POST /api/v1/roles/:id/packages`（`governance/src/v1.ts`）拒绝 `@latest`/`@stable`，并读取 `asset_version`。RolePackage 表没有 A Release ID。本体不写入 `role_package_assets` | 组包时解析每个组件到 A 的已发布 Release。Digest 与该行不一致则 409，不插入新包。本体进入统一 Manifest 的精确版本、Digest 和依赖闭包 |
| Listing 提交 | `assertSourceReady`（`governance/src/market/listing.ts`）只检查请求里的 `frozen`、`dependenciesClosed`、`evaluationStatus`。`releaseId` 与 digest 随请求写入 | 忽略这四个调用方字段。由服务器从 RolePackage Release 和 A Release 行计算。未核验不得进入 `IN_REVIEW` |
| Grant 钉住 | `loadPinnedRevision`（`governance/src/market/grant.ts`）保证 Grant 抄的是 Listing 行，不保证 Listing 行对得上 A | 提交和激活时再次回读 A 与 C 的 Release 行。对不上则 Grant 不进入 `PENDING_APPROVAL` 或 `ACTIVE` |

统一 Manifest 至少包含 Skill、Tool、Knowledge、Context、Ontology。每一项有精确版本 ID、Digest、以及依赖闭包。Ontology 可以继续不占用 `role_package_assets` 的旧计数行，以免改写已发布包的 digest；它必须出现在新版本的 `dependency_manifest` 里。旧包的 digest 不因补行而改变。缺本体闭包的新包不能发布。

已存在的 Listing revision 在新列 `authority_reconciled` 上保持 false，直到一次服务器回读通过。未核验的 revision 不能作为新 Grant 的钉住来源。不把历史行批量改成已核验。

Knowledge 与 Context 走内部统一的 Provider 契约，外部引擎只做可替换 Adapter。依据是 `docs/adr/0019-context-provider-vs-context-forge.md`（该 ADR 仍是 proposed，本方案不把它改成 accepted，也不改其正文）：

- 统一的是 `describe`、`checkAccess`、`resolve`。身份、版本、Digest 和是否允许，以 Asset Model V2 与 EAAGP 的 Grant / Decision 为准。
- RAGFlow、ContextForge 以及其他外部实现可以替换。它们的数据模型、表结构和 ACL 不得成为 Asset Model V2 的公共字段，也不得成为 EAAGP 的授权权威。
- 统一 Manifest 只记录精确版本、Digest 和依赖闭包，不绑定外部 Provider 的表结构。外部 ACL 不能代替一次 PDP Decision。

### 2.4 撤权：C 发布状态，B 决定，RUN 执行

今天 `revokeGrant` 在同一事务里把 `market_session` 标成 `TERMINATED`、把 `market_lease` 标成 `REVOKED`（`governance/src/market/grant.ts`）。这是 C 直接做了 Runtime 控制。目标设计拆开：

1. **C** 用 CAS 把该 Grant 从 `ACTIVE` 写成 `REVOKED`，`revocation_epoch` 加 1，追加审计，发布授权状态变化（Grant ID、epoch、租户、时间、原因）。C 不更新 `task_run`，不更新 Assignment 的运行状态，不选择终止、暂停或收尾。
2. **B** 对随后每一次受保护操作产生**新的** Decision。输入包含当前 Grant 状态和 epoch。输出是 DENY，并带 Policy ID、Decision ID 和原因。没有新 Decision，RUN 不执行。
3. **RUN** 只执行 Decision 所引用的那条明确策略：停止该 Grant 的 Assignment 接新任务；对已在运行的 TaskRun，按策略终止、暂停，或只允许非受保护收尾。收尾策略由 Decision 引用。策略 ID 写在 Decision 上。`docs/adr/0012` 只有被这条 Decision 点名时才是该次的收尾策略，不是默认算法。Runtime 不临场另选。

其他 Grant 的 Assignment 不进入停接新任务。历史 TaskRun 行保留。

PDP 与失效：

| 题目 | 方案语义 | 数值 |
|---|---|---|
| Decision 有效期 | 一条 Decision 只覆盖这一次调用，不能当作下一跳 Tool 的许可 | 已由基线冻结，本方案不放宽 |
| 缓存 | 可以缓存策略文档和「已见到的 Grant epoch」。不允许拿一条旧的 ALLOW 跳过新的评估 | 缓存键必须含 `tenant_id`、`grant_id`、`revocation_epoch`、Action、Digest、策略版本 |
| 缓存失效 | C 发布更大的 epoch 后，B 丢弃该 `grant_id` 上更小 epoch 的快照。在新快照可读之前，评估失败关闭，不用最后一次 ACTIVE 快照放行 | 立即，相对于 B 已收到的状态变化 |
| 传播时限 | RUN 若已观察到更大的 epoch，而手里的 Decision 仍引用更小的 epoch，则丢弃该 Decision 并重新询问。RUN 尚未观察到新 epoch 时，下一次受保护调用仍然必须询问 PDP，由 B 读权威 Grant 行 | ADR-C02 不承诺毫秒数，也不把它写成 SLO。数值在 M3 测量之后另作决定 |
| PDP 不可达 | 失败关闭。不产生新的有效业务结果。不得沿用缓存里的 ALLOW。已在运行的非受保护收尾，只有当一条仍对得上当前 epoch 的 Decision 明确允许该收尾动作时才执行；否则停止 | 不适用数值 |

C 的 `revokeGrant` 在目标设计里不再承担全部 Runtime 控制。会话和租约的终止是 RUN 执行策略的结果。在该拆分被实现并在 LAB 证明之前，现有级联仍然只是差距，不是目标行为。本方案不授权先删掉级联再没有 Decision。

### 2.5 BusinessOutcome

BusinessOutcome 是独立的人工业务确认，不是「有一张表」就算完成。Agent、Runtime Principal 和企业服务账号都不能把状态写成 `CONFIRMED`。

三层分开，不能相加为一个分数：

| 层 | 问题 | 谁产生事实 | 不能用来宣称 |
|---|---|---|---|
| 使用价值 | 被授权主体是否在该 Grant 和该 Digest 上执行 | RUN 的装载与 TaskRun | 岗位达标或业务成效 |
| 岗位价值 | TaskRun 是否达到 RolePackage 事先声明的标准 | 标准在 C 的 RolePackage；结果在 RUN | 业务负责人尚未确认的成效 |
| 业务价值 | 是否按既定口径被确认为有效 | C 的 BusinessOutcome，且状态为 `CONFIRMED` | HTTP 成功、模型输出、L3 完成率 |

`GET /api/v1/eval/l0`、`/l2`、`/l3`（`governance/src/eval-levels.ts`）保留为运行遥测。它们按全局事件和 `usage_log.cost` 计数，没有租户、Release 和 Grant。文档和界面不得把 L3 标成业务价值。

建议的业务事实（C 拥有，本方案不提交 SQL）：

| 字段 | 要求 |
|---|---|
| `outcome_id` | C 铸造 |
| `tenant_id` | 与 Grant、Assignment、TaskRun 相同，否则拒绝 |
| `a_release_id` / `role_package_release_id` | 两个都留下。Digest 与对应权威行一致 |
| `grant_id` | 指向产生这次使用的 Grant |
| `assignment_id` | 指向 RUN 的 Assignment |
| `task_run_id` | 指向不被改写的 TaskRun |
| `business_metric` | 事先声明的业务口径名称，不是技术 HTTP 码 |
| `baseline_value` / `observed_value` | 分开存储 |
| `measurement_window` | 窗口起止。具体阈值和样本量仍是基线 OI-3，本方案不冻结数字 |
| `evidence_refs` | 指向运行证据和审计，不内嵌一份第二套 TaskRun |
| `status` | 见下表 |
| `confirmed_by` / `confirmed_at` | 仅 `CONFIRMED` 时非空，且是已验证的 Human Actor |
| 修订审计 | 追加。记录前一状态、操作者、时间、原因。不改写已确认行的口径和数值 |

状态：

| 状态 | 谁可以进入 | 说明 |
|---|---|---|
| `DRAFT` | C 的服务，依据 RUN 事实建草稿 | 草稿不是业务价值 |
| `NEEDS_REVIEW` | C 的服务，材料齐备后 | 等待 Human |
| `CONFIRMED` | 被指定的 Human 业务负责人 | Agent 调用返回拒绝，状态不变 |
| `REJECTED` | 同一类 Human | 留下原因。不是删除 |
| `SUPERSEDED` | 打开新修订时，旧行进入此状态 | 旧行的数值和确认人仍可读 |

确认接口核对已验证身份。若主体是 Agent/Runtime Principal，或企业服务账号填进了 Human Actor 字段，拒绝。ADR-C03 已接受默认分离：确认人与申请人、批准 Grant 的人、执行该 TaskRun 的 Runtime 分开。本决定没有写出另一条可以兼任的例外。业务负责人是单独的 Human 角色。Agent 与服务账号不得确认。

### 2.6 优化链

固定顺序，不能跳步，也不能改旧 Digest：

TaskRun Feedback → Evaluation → Improvement Proposal → New Asset Version → Validation → Release。

| 步骤 | Owner | 约束 |
|---|---|---|
| Feedback | RUN 产生，A 与 C 只读 | 指向原 TaskRun 和原 Version |
| Evaluation | A | 针对新的候选内容，不回写旧版本的评估结论来改旧 Digest |
| Improvement Proposal | C 或 A 发起，须指向原 Version | 提议不是 Release，也不是 Grant |
| New Asset Version | A | 新的 Version ID 和 Digest |
| Validation | A | 未通过不得发布 |
| Release | A | 新 Release。旧 Release 的 Digest 保持不变 |

消费侧若要使用新 Release，走一遍新的 RolePackage Release、Listing 和 Grant。旧 Assignment 仍指向创建时的 digest。

## 3. 接口契约（提议，未注册）

下列路径和错误码是设计名。实施前必须先在 Action Registry 注册受策略保护的 Action。未注册则失败关闭。本方案不修改 `governance/src/action-registry.data.ts`。

普通内部读可以不进入四眼。本阶段全部 Grant 的批准仍然无条件四眼。Assignment 创建不是第二套批准；它消费已经四眼通过且仍然 ACTIVE 的 Grant。

| 操作 | 提议 | 权威行为 |
|---|---|---|
| 组包 | 现有 `POST /api/v1/roles/:id/packages` 收紧 | 回读 A Release。增加 Manifest 中的 Ontology 闭包。调用方 digest 仅作比对，不一致则 `RELEASE_AUTHORITY_MISMATCH` |
| Listing 提交 | 现有 submit | 不读取请求中的 `frozen`、`dependenciesClosed`、`evaluationStatus`、digest 作为依据。未回读成功则 `LISTING_AUTHORITY_UNVERIFIED` |
| Grant 提交 / 激活 | 现有 agent-grants submit、activate | 再次对账。失败则不进入 `PENDING_APPROVAL` / `ACTIVE` |
| 创建 Assignment | 新的 RUN 写路径，Action 待注册 | 正文 §2.1 的检查。失败码：`ASSIGNMENT_GRANT_NOT_ACTIVE`、`ASSIGNMENT_GRANT_EXPIRED`、`ASSIGNMENT_GRANT_TENANT_MISMATCH`、`ASSIGNMENT_RELEASE_DIGEST_MISMATCH`、`ASSIGNMENT_SUBJECT_MISMATCH`、`ASSIGNMENT_SCOPE_EXPANDED` |
| 撤权 | 现有 `POST /api/v1/market/agent-grants/:id/revoke` 收窄 | 只改 Grant 与 C 自己的授权投影（例如依赖该 Grant 的 Subscription 状态），并发布 epoch。不在此事务修改 TaskRun |
| 受保护 Tool 调用 | RUN 现有执行点之前 | 必须先有本次 Decision。PDP 不可达：`PDP_UNREACHABLE`，无执行 |
| 确认业务结果 | 新的 C 写路径，Action 待注册 | Human only。Agent 得到 `OUTCOME_AGENT_CONFIRM_FORBIDDEN`，行保持 `NEEDS_REVIEW` 或 `DRAFT` |

幂等键包含租户。跨租户相同调用方键不得折叠成一个对象。

审计契约沿用基线：时间、租户、动作、版本 ID、Digest、Decision 或拒绝原因、Human Actor、Agent/Runtime Principal、Enterprise Service Identity、委托。没有人类发起人时，实际发起人显式为空，不得把服务账号写入 Human Actor。允许与拒绝都追加，不改旧行。

## 4. 状态机

### 4.1 Grant（C）

保持现有状态名：`DRAFT`、`PENDING_APPROVAL`、`ACTIVE`、`REJECTED`、`REVOKED`、`EXPIRED`、`SUPERSEDED`。

修正的是转移条件，不是另起一套名字：

- 进入 `PENDING_APPROVAL` 之前，三个对账点的 Grant 点必须已经成功。
- 进入 `ACTIVE` 之前，四眼已由两名不同主体完成，申请人不在其中，payload 与 Release digest 再次一致，岗位投影仍有效。
- `ACTIVE` → `REVOKED` 只由 C 的撤权完成，并增加 epoch。
- 期限已过的读取视为无效。手工写入已经存在：`POST /api/v1/market/agent-grants/:grantId/expire`（`governance/src/market/grant-api.ts` 第 270 行，动作 `mkt.grant.manage`）。缺的是周期扫描器，以及不依赖这次手工调用的权威自动到期写入。在自动写入存在之前，Assignment 创建和 PDP 仍必须使用有效状态，不能只看 status 列，也不能把「没人调用 expire」当成仍有效。
- 不提供把 `REVOKED` 改回 `ACTIVE` 的路径。继续使用需要新的四眼 Grant。

### 4.2 Assignment（RUN）

| 状态 | 接新任务 | 进入条件 |
|---|---|---|
| `PENDING` | 否 | 服务器核验通过并插入快照，观测尚未一致 |
| `READY` | 是，且当前 Grant 仍 ACTIVE | 观测 Digest 等于快照 `release_content_digest` |
| `DRAINING` | 否 | 当前 Grant 不再是有效 ACTIVE（撤销、过期或被取代）。在途 TaskRun 按 Decision 中的策略处理 |
| `RETIRED` | 否 | 不再被选为新工作的目标。行和历史 TaskRun 保留 |

没有「删除 Assignment 以完成撤权」的状态。换 Grant 是新行，旧行进入 `DRAINING` 或 `RETIRED`。

### 4.3 TaskRun（RUN）

不新增一种会抹掉历史的终态。撤权后：

- 新的创建在 Decision 为 DENY 时不插入有效行。若实现选择先插入再标记，该行不得进入可执行状态，且证据要能证明没有有效业务结果。优先是不插入有效行。
- 已存在的行保留 ID、Release、Digest 和结果列。策略若要求终止，追加新的状态和原因，不改写原结果来伪装成从未执行。
- `GRANT_REVOKED` 可以作为终止原因出现，但只有 Decision 引用了相应策略时才能由 RUN 写入。它不是 C 在撤权事务里直接更新 `task_run` 的许可证。

### 4.4 BusinessOutcome（C）

`DRAFT` → `NEEDS_REVIEW` → `CONFIRMED` 或 `REJECTED`。`CONFIRMED` 或 `REJECTED` 再修订时，旧行 `SUPERSEDED`，新行重新从 `NEEDS_REVIEW` 开始，不能带着旧的 `confirmed_by` 自动确认。

### 4.5 改进提议（跨 A/C，不是第四套资产生命周期）

改进提议是一条指向原 Version 的记录。它不拥有 Asset ID、Version、Digest 或生命周期词表。资产仍只用 A 已有的生命周期。验证和发布是 A 的既有步骤，用新 Version 和新 Release 的 ID 引用，不在提议上再设一套 `VALIDATED` 或 `RELEASED`。

提议记录只用这些名字：

| 提议状态 | 含义 | 不表示 |
|---|---|---|
| `PROPOSAL_OPEN` | 已记下反馈和原 Version | 资产草稿或新版本已经存在 |
| `PROPOSAL_ACCEPTED` | 允许 A 另开新 Version | 新 Version 已冻结或已发布 |
| `PROPOSAL_DECLINED` | 不打开新 Version | 删除原资产或改旧 Digest |
| `PROPOSAL_CLOSED` | 一条新的 A Release 已经引用该提议 | 旧 Release 被取代或旧 Digest 已变 |

`PROPOSAL_OPEN` 可以到 `PROPOSAL_ACCEPTED` 或 `PROPOSAL_DECLINED`。只有新 Release 真实存在之后，才到 `PROPOSAL_CLOSED`。任一步都不得修改原 Version 的 Digest。

## 5. 责任边界

| 事实 | 写入者 | 明确不写 |
|---|---|---|
| Asset Release、新 Version、Validation | A | Grant、Assignment、BusinessOutcome 的确认 |
| RolePackage Release、Listing、Application、Grant、授权 epoch、BusinessOutcome | C | TaskRun 状态、运行收尾选择、PDP Decision |
| Approval、Decision、Policy ID、Action 注册名、审计字段契约 | B | Asset 行、Grant 行、Assignment 行、TaskRun 行 |
| Assignment 快照与投影、Manifest 观测、TaskRun、按策略收尾 | RUN | 自选收尾；把投影列当成 Grant 权威；删除历史 TaskRun |
| 三层里的使用事实 | RUN | 把使用事实标成 `CONFIRMED` |
| 业务确认 | Human 业务负责人，经 C 的接口 | Agent 自行确认 |
| Knowledge / Context 的 Provider 契约 | C 消费，A 提供资产身份 | 把 RAGFlow、ContextForge 或其他外部 ACL、表结构写成授权权威或 Manifest 的必填结构 |
| Runtime Identity 模式、生产策略、Secret、`AUTHZ_PEP_MODE`、现网 Gate | 不在本方案的 A/C 实施范围内 | A 或 C 为了消费链顺便修改这些开关或策略 |

A 与 C 的实施不得顺便改变 Runtime Identity 模式、生产策略、Secret、`AUTHZ_PEP_MODE` 或现网 Gate。必须改 `governance/src/runtime-identity/pep.ts`、`governance/src/pdp.ts` 或 `governance/src/route-security.ts` 时，与 B 线排序，并先满足 §7 的 integration 合入与 RS-4 前置。未满足时不改这些文件。

一条受保护调用上的顺序：识别三种身份和委托 → 识别租户 → 读取 TaskRun 所绑 Digest → 确认 Action 已注册 → 连同 Grant 当前 epoch 交给 PDP → B 写出新 Decision → 仅当 Decision 允许时 RUN 才执行。拒绝同样写审计。

## 6. 已接受的决定文本

以下三份不是 ADR-002 的修订，不放进 `docs/architecture/decisions/`，不递增基线版本。状态都是 **ACCEPTED**，记录在 §0 `AC-M0-DECISION-2026-12-10`，指向本文档版本 GAP-C-REMEDIATION-1.0。决策人是 Owner（Home Chat item 30 event e528），不是本方案的作者，也不是 Worker 代签。接受这三份不授权现在修改产品代码。

### 6.1 ADR-C01. Grant 与 Assignment 的依据和基数

- 状态：ACCEPTED（§0，GAP-C-REMEDIATION-1.0）
- 背景：盘点表明 `runtime_assignments` 没有 `grant_id`，`fleet-v1.ts` 不读 `market_grant`。基线要求 Assignment 绑定 C 的 Grant 与 Release Digest。
- 决定：Grant 是 Assignment 的强授权依据。创建时按 §2.1 由服务器核验。Assignment 同时保存创建快照和当前投影。一个 Grant 可对应多个 Assignment；一个 Assignment 只绑定一个 Grant，且不改绑。撤权只影响对应 `grant_id`。历史不改写，历史 TaskRun 不删除。
- 唯一键已选方案 1：以 `(runtime_instance_id, grant_id, subject_id)` 替换现有 `(runtime_instance_id, role_id)`。旧约束今天仍在 `migration-v31-detailed.sql` 第 48 行。P0-06 按这个选定结果写迁移；在替换落地之前，不插入会与旧约束冲突的第二行，也不宣称库已经支持同一实例多行。方案 2 不采用。
- 多岗位已选：每个岗位一行，并保存服务器主体快照。不采用把 `subject_id` 定为 `subject_digest` 的那一种。
- 备选：调用方携带 grant 声明即可创建（否决，这是当前缺口）。一个 Grant 全局只允许一个 Assignment（否决，与多实例运行冲突）。撤权时把 TaskRun 行删掉（否决，破坏审计）。不改唯一约束就宣称同一实例可以有多行（否决，与当前表冲突）。方案 2（否决，不能满足同一实例上两个 Grant 同时接新任务）。
- 后果：RUN 的写路径依赖 C 的 Grant 读模型。旧 Assignment 没有 `grant_id` 的，不能被填成猜测值。验收在迁移替换唯一键之后，才能写成已经支持多岗位或多 Grant 同行。
- 与冻结基线的关系：落实 02 §4.3 和 ADR-002 D1。不修改这两份冻结文本。

### 6.2 ADR-C02. 撤权由 C 发布、B 决定、RUN 执行

- 状态：ACCEPTED（§0，GAP-C-REMEDIATION-1.0）
- 背景：现有撤权在 C 的事务内终止会话和租约。基线要求撤权后的受保护调用重新得到 Decision，收尾来自明确策略，并且 Grant 有效性不是 PDP 之前的闸门（ADR-002 注记 N-1）。
- 决定：按 §2.4。C 发布 Grant 状态与 epoch。B 每次受保护调用产生新 Decision。RUN 按该 Decision 指定的策略执行。禁止旧 ALLOW 重放。PDP 不可达则失败关闭。传播时限的数值暂不承诺 SLO，在 M3 测量之后另作决定；本决定不把任何一个毫秒数写成已经验收。收尾策略由 Decision 引用。
- 备选：继续由 `revokeGrant` 直接停会话并视作撤权完成（否决，C 接管了 Runtime，且没有 Decision）。撤权后让在途 Tool 调用跑完且不再询问 PDP（否决，违反 T2）。在本决定里冻结一个传播毫秒数并称作 SLO（不采用，留到 M3 测量后另决）。
- 后果：会话终止从 C 的事务挪到 RUN 对 Decision 的执行。在 LAB 证明新链之前，不删除现有级联来「提前符合文档」。
- 与冻结基线的关系：落实 ADR-002 D3 的 T2 与注记 N-1。不改 ADR-002 正文。

### 6.3 ADR-C03. Human 业务负责人做最终确认

- 状态：ACCEPTED（§0，GAP-C-REMEDIATION-1.0）
- 背景：BusinessOutcome 在代码中不存在。L3 计数会被误当成业务价值。
- 决定：按 §2.5。只有 Human 业务负责人能写入 `CONFIRMED`。Agent 与服务账号不能。`REJECTED`、`NEEDS_REVIEW` 与 `SUPERSEDED` 是正式状态。修订追加审计。三层价值不合成一个分数。默认确认人与申请人、Grant 批准人、执行 Runtime 分离。优化链按 §2.6，旧 Digest 不变。
- 备选：TaskRun `completed` 即业务确认（否决）。由执行该任务的 Agent 调用确认接口（否决）。把 `eval/l3` 改名为 BusinessOutcome（否决）。让申请人、Grant 批准人或执行 Runtime 兼任确认人（不采用，本决定保持分离）。
- 后果：没有确认人的成功任务只停留在使用层或岗位层。
- 与冻结基线的关系：落实 01 §3.3。不冻结 OI-3 的数值阈值。

本方案的作者不是这三份决定的批准人。批准记录只有 §0 这一条，决策人写作 Owner（Home Chat item 30 event e528）。

## 7. 整改任务与依赖

下列任务是实施提议。G1 已由 §0 接受，但接受设计不等于这些任务可以开工写产品代码。C 的消费写路径不因此提前。`GAPC-P0-05.SHAPE` 已接受，`GAPC-P0-05.IMPL` 仍等待 integration、B-1 与 RS。本文件本身是文档任务，不占用这些 ID 的实现。M1 若开工，只做非重叠实现，不改本方案点名的 C 消费写路径。

图中的 `GAPA-*` 与 `RS-4` 是跨规划任务编号。写在这里不表示 PR #39 已合并，不表示 `GAPA-R0-06` 已通过，也不表示 B-1 已经执行或成功。这三份 ADR 不能代替 `GAPA-R0-06` 与 `GAPA-R0-01`。实施时重新核实。

```mermaid
flowchart TD
  g1[G1 Human 批准三份 ADR]
  a06[GAPA-R0-06 A 设计包 Human 接受]
  a01[GAPA-R0-01 权威模型契约]
  integ[integration 合入当前主线并完成差异复核]
  rs4[RS-4 排序]
  p01[GAPC-P0-01 A Release 读模型]
  p05[GAPC-P0-05 Decision 与 epoch]
  p02[GAPC-P0-02 RolePackage 钉住与 Manifest]
  p03[GAPC-P0-03 Listing 对账]
  p04[GAPC-P0-04 Grant 再次对账]
  p06[GAPC-P0-06 Assignment 绑定]
  p07[GAPC-P0-07 撤权拆分]
  p11[GAPC-P1-01 BusinessOutcome]
  p12[GAPC-P1-02 三层指标]
  p13[GAPC-P1-03 反馈到新版本]
  p21[GAPC-P2-01 控制台真实会话]
  r202[GAPA-R2-02 内容不可变]
  r301[GAPA-R3-01 发布原子化]
  p22[GAPC-P2-02 C-E2E-01]
  g1 --> p01
  a06 --> p01
  a01 --> p01
  g1 --> p05
  integ --> p05
  rs4 --> p05
  p01 --> p02 --> p03 --> p04
  p04 --> p06
  p05 --> p06
  p06 --> p07
  p05 --> p07
  p06 --> p11 --> p12 --> p13
  p07 --> p22
  p13 --> p22
  p04 --> p21
  p21 --> p22
  r202 --> p22
  r301 --> p22
```

`GAPC-P0-02`、`P0-03`、`P0-04` 只通过 `P0-01` 这条链继承 `GAPA-R0-06` 与 `GAPA-R0-01`。不得另开一条不经过 `P0-01` 的对账入口。`GAPC-P0-07` 继承 `P0-05` 的 integration 合入与 RS-4 前置。`GAPC-P2-02` 另须 `GAPA-R2-02` 与 `GAPA-R3-01`，否则 E2 与 E9 的 Digest 证据没有不可变和原子发布的前提。

可并行：

- `GAPC-P0-01` 与 `GAPC-P0-05.IMPL` 只有在各自前置都满足之后才可以并行。前者的 G1 已接受，仍等待 `GAPA-R0-06` 和 `GAPA-R0-01`，这两道门不由 ADR-C01/C02/C03 代替。后者的形状已接受，实现仍等待 integration 合入当前主线并完成差异复核，以及 RS-4 的排序。二者不能靠跳过这些门来并行。`GAPC-P0-05.SHAPE` 不改代码，因此不占用这条实现并行。
- `GAPC-P1-01` 的接口评审可以与 P0 后期同时进行，但写入确认的实现不得早于 `GAPC-P0-06`，否则没有稳定的 `assignment_id`。
- `GAPC-P2-01` 只能调用已经对账的 Listing 和 Grant，不得并行去加固「信任调用方标志」的旧页面。

不可并行：

- `GAPC-P0-02`、`P0-03`、`P0-04` 沿同一条 digest 信任路径，按顺序做，并且不能绕过 `P0-01` 及其 A 线前置。同时改会留下一个仍信任自报 digest 的入口。
- `GAPC-P0-06` 先于 `GAPC-P0-07`。先有带 `grant_id` 的 Assignment，再改撤权行为，否则停接新任务没有过滤键。
- `GAPC-P2-02` 最后做，并且不能早于 `GAPA-R2-02` 与 `GAPA-R3-01`。它不是 P0 负向测试的存放处。P0 每一项自己的负向必须在该项内通过。
- RS-4、RS-5、RS-6 不得提前到 B-1 窗口收口并且 integration 合入主线之前。本方案不假设 B-1 已执行或已成功。

### 7.0 integration、B-1 与重叠文件

Kimi 复核所依据的 QA 只读结果，本修订没有重新比较这两条分支：`integration` @ `e8d5e80` 相对主线 @ `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d` 当时 diverged，ahead 32、behind 143，merge-base `8bc095af`，未合入主线。这段记录不是「现在仍然如此」的证明。开工前必须重新核实分支状态。

B-1/C1 的改动范围包括 `governance/src/pdp.ts`、`governance/src/route-security.ts`、`governance/src/runtime-identity/pep.ts`、`governance/src/delivery/session-api.ts`、`node-agent.mjs`、`session-client.mjs`。本方案不把后两个文件派给某个 GAP-C 任务。若实施时必须修改它们，或者必须修改前四个文件中的任何一个，该任务与 `GAPC-P0-05` 使用同一前置：integration 先合入当时的当前主线，差异复核完成，并与 RS-4 排序。`GAPC-P0-05` 直接落在 PDP 与路由安全上。`GAPC-P0-07` 若把会话终止从 C 挪到交付或运行路径，会碰到 `delivery/session-api.ts`，因此继承同一前置，不能只做 C 侧删级联。

### 7.1 任务明细

每一项的实施角色都是职责名，不是具名的人。独立 Reviewer 由 Human 在开工时从**不拥有该任务写路径**的域指定。本表不记录签署。

证据列在实现完成前都是 NOT RUN。非安全收紧类的回滚可以停用新写路径，并回到盘点所记录的已知差距，不把回滚说成缺陷已修复。安全收紧类的回滚目标是停止新的受保护执行，不是恢复没有 Decision 的放行，见 §10。具体执行另需 Human 分阶段授权。禁止在回滚步骤里 DROP 生产表。

#### GAPC-P0-01 A Release 权威读模型

| 项 | 内容 |
|---|---|
| 域 | A |
| 优先级 | P0 |
| 前置 | G1 已由 §0 接受。另须跨规划任务 `GAPA-R0-06`（A 设计包被 Human 接受）和 `GAPA-R0-01`（权威模型契约）。这两道门不由本决定代替，本文件不把它们写成已通过。本行不表示 PR #39 已合并 |
| 现有代码 | A 的 Asset Version / Release 读路径（资产发布链）。消费侧今天不回读它 |
| 建议迁移 | 无破坏性变更。若缺「按 Release ID 返回 digest 与冻结状态」的只读形状，只加只读字段，不改已冻结行的 digest |
| 正向验收 | 给定已发布 Release，返回 A 铸造的 ID、Version、Digest、Tenant、冻结状态 |
| 负向验收 | Digest 不符、未冻结、未批准的 ID 被拒绝，且没有新的可消费 Release 被这个读模型标成可用 |
| 证据 | LAB 请求与拒绝记录，含 Release ID 与 Digest 比较结果 |
| 回滚 | 关闭新的消费侧调用方即可。A 的已发布行保持不变 |
| 实施角色 | A 域工程师 |
| Reviewer | C 域复核者，确认自己不能用自报 digest 代替这个读模型 |

#### GAPC-P0-02 RolePackage 钉住 A，本体进入 Manifest

| 项 | 内容 |
|---|---|
| 域 | C |
| 优先级 | P0 |
| 前置 | `GAPC-P0-01`。因此继承 `GAPA-R0-06` 与 `GAPA-R0-01`，不得绕过 |
| 现有代码 | `governance/src/v1.ts` 组包与 `dependency_manifest`；`role_package`、`role_package_assets`、`build_artifact`（`migration-v31.sql`、`migration-v31-detailed2.sql`） |
| 建议迁移 | 新包版本的 manifest 增加 Ontology 闭包字段。不回填旧行，不重算旧 `content_digest` |
| 正向验收 | 新 RolePackage Release 的每一项，含 Ontology，都能对上 A Release ID 与 Digest |
| 负向验收 | `@latest`、digest 不符、缺本体闭包、废弃版本，都不产生新的有效 RolePackage |
| 证据 | 新包 ID、Manifest、A Release ID、两边 Digest |
| 回滚 | 停止使用新组包路径。旧包仍按其原 digest 可读，但不得被新 Listing 当成已对账 |
| 实施角色 | C 域工程师 |
| Reviewer | A 域复核者 |

#### GAPC-P0-03 Listing 去掉自报标志

| 项 | 内容 |
|---|---|
| 域 | C |
| 优先级 | P0 |
| 前置 | `GAPC-P0-02`，再经 `P0-01` 继承 `GAPA-R0-06` 与 `GAPA-R0-01`，不得绕过 |
| 现有代码 | `governance/src/market/listing.ts` 的 `assertSourceReady`；`market_listing_revision`（`migration-v31-market-listing.sql`） |
| 建议迁移 | 增加 `authority_reconciled`，默认 false。已有行保持 false |
| 正向验收 | 提交后 revision 上的 Release ID 与 Digest 等于服务器回读结果，`authority_reconciled=true` |
| 负向验收 | 请求携带 `frozen=true` 但服务器行未冻结，或自报 digest 与权威行不同：没有新的有效 revision，标志被忽略 |
| 证据 | 拒绝体里没有采纳请求中的 digest；数据库无新的已提交 revision |
| 回滚 | 新提交路径关闭。已标 true 的实验行在 LAB 作废，不在生产批量改历史 |
| 实施角色 | C 域工程师 |
| Reviewer | B 域复核者，确认对账失败有审计 |

#### GAPC-P0-04 Grant 钉住前再次对账

| 项 | 内容 |
|---|---|
| 域 | C |
| 优先级 | P0 |
| 前置 | `GAPC-P0-03`，再经 `P0-02` 与 `P0-01` 继承 `GAPA-R0-06` 与 `GAPA-R0-01`，不得绕过 |
| 现有代码 | `governance/src/market/grant.ts` 的 `loadPinnedRevision` 与 activate；`market_grant`（`migration-v31-market-grant.sql`） |
| 建议迁移 | Grant 行保留现有 release 列。不改历史 Grant 的 digest。新 Grant 只允许 `authority_reconciled=true` 的 revision |
| 正向验收 | 新 Grant 的 `release_id` 与 `release_content_digest` 等于再次回读的 A/C 行；四眼之后才可能 ACTIVE |
| 负向验收 | 未对账 revision、digest 被改、单人批准、申请人批准自己：Grant 不进入 ACTIVE |
| 证据 | Grant ID、审批的两名主体、Digest 比较、无第二份有效 Grant |
| 回滚 | 关闭新 Grant 写路径（现有 fail-closed 开关语义）。不把实验 Grant 改回 ACTIVE |
| 实施角色 | C 域工程师 |
| Reviewer | B 域复核者 |

#### GAPC-P0-05 Decision 把 Grant epoch 当作输入

`GAPC-P0-05.SHAPE` 已由 §0 接受：Decision 输入包含 grant 标识和撤权 epoch。这只是形状决定，不授权修改 `governance/src/pdp.ts`，也不继承下面这条改文件的前置。`GAPC-P0-05.IMPL` 继续等待 integration、B-1 与 RS。父任务要等形状与实现都验收之后才算完成。B-1 结果未知。

| 项 | 内容 |
|---|---|
| 域 | B |
| 优先级 | P0 |
| 形状 | **ACCEPTED**（§0）。输入含 grant 标识与撤权 epoch。不改 `pdp.ts` |
| 实现 | `GAPC-P0-05.IMPL` 未开工。不因形状已接受而提前 |
| 前置 | 形状只要求 G1，G1 已接受。实现另须 integration 合入当时的当前主线并完成差异复核，且与 RS-4 排序。QA 只读记录见 §7.0，不证明 B-1 已执行或已成功。触及 `pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts` 时不得早于该实现前置。RS-4/5/6 也不得提前到 B-1 窗口收口且 integration 合入主线之前 |
| 现有代码 | `governance/src/sec-approvals.ts`、`sec-approval-kinds.ts`、PDP 路径。Decision 今天不是每次 Tool 调用都带着 Grant epoch |
| 建议迁移 | Decision 记录增加对 `grant_id` 与 `revocation_epoch` 的引用列（若尚无）。不改历史 Decision 的允许/拒绝。不改 Runtime Identity 模式、Secret、`AUTHZ_PEP_MODE` 或现网 Gate |
| 正向验收 | 一次允许的受保护调用有新的 Decision ID，且引用的 epoch 等于当时的 Grant 行 |
| 负向验收 | epoch 已增加后，旧 ALLOW 不被重放；PDP 不可达时没有执行，错误为失败关闭；缓存键不含 epoch 的实现被拒绝合并 |
| 证据 | Decision ID、Policy ID、Grant epoch、拒绝时无新的有效 TaskRun 或无新的有效 Tool 结果 |
| 回滚 | 停止新的受保护执行。在途 TaskRun 在下一次受保护调用处停下。全部审计保留。G2 不通过。PDP 不可达不得执行。不得关闭强制询问后回到没有 Decision 的放行。若 C 侧旧级联已经移除，本回滚必须与 `GAPC-P0-07` 整段一起退回，全程失败关闭 |
| 实施角色 | B 域工程师 |
| Reviewer | RUN 域复核者，确认自己不能在没有 Decision 时选择收尾 |

#### GAPC-P0-06 Assignment 保存 Grant 快照

| 项 | 内容 |
|---|---|
| 域 | RUN |
| 优先级 | P0 |
| 现有代码 | `runtime_assignments`（`migration-v31-detailed.sql`、`migration-v31-assignment-authority.sql`）；`governance/src/fleet-v1.ts` 的 `loadAssignment` 与创建 TaskRun |
| 建议迁移 | 为 `runtime_assignments` 增加 §2.1 的快照列，全部可空，以便旧行保留。新写入路径要求这些列非空。不回填虚构 `grant_id`。不删除旧行。按 ADR-C01 方案 1，以 `(runtime_instance_id, grant_id, subject_id)` 替换 `UNIQUE (runtime_instance_id, role_id)`。替换落地之前，不写会与现有唯一约束冲突的插入 |
| 正向验收 | 一个 ACTIVE Grant 的快照列与 Grant 行一致，观测 digest 一致后才 `READY`。方案 1 的验收要在唯一键替换之后，于同一实例插入另一个 `grant_id` 或另一个 `subject_id` 的第二行并成功。多岗位是每个岗位一行，并带有服务器主体快照 |
| 负向验收 | 非 ACTIVE、过期、跨租户、digest 不符、主体不符、范围扩大：无新 Assignment 行。在旧唯一约束仍在时，同一 `runtime_instance_id` 与 `role_id` 的第二行必须失败；这个失败只证明约束还在，不能当成目标模型已经支持多行 |
| 证据 | Assignment ID、`grant_id`、revision、epoch、digest、tenant、subject。负向用例的插入计数为 0 |
| 回滚 | 新创建路径关闭。旧无 `grant_id` 的行不得被新任务当成已授权。实验行标记 `RETIRED`，不 DELETE |
| 实施角色 | RUN 域工程师 |
| Reviewer | C 域复核者 |

#### GAPC-P0-07 撤权拆分

| 项 | 内容 |
|---|---|
| 域 | C 发布，B 决定，RUN 执行。一个任务里三边对齐，写路径按域分提交 |
| 优先级 | P0 |
| 前置 | `GAPC-P0-06`，并继承 `GAPC-P0-05` 的 integration 合入、差异复核与 RS-4 排序。若改 `delivery/session-api.ts`、`pdp.ts`、`route-security.ts` 或 `runtime-identity/pep.ts`，不得早于该前置 |
| 现有代码 | `revokeGrant` 对 `market_session` 与 `market_lease` 的同事务更新；TaskRun 创建只检查会话是否终止（`fleet-v1.ts` 的 `resolveLeaseBindingTarget`）；`task_run` 无 `grant_id` |
| 建议迁移 | 不删除 `task_run`。不在本任务 DROP 会话表。撤权事务改为只写 C 的授权状态；会话终止改由 RUN 在收到对应 Decision 后执行 |
| 正向验收 | 撤权后，依赖该 Grant 的 Assignment 变为 `DRAINING` 且不再接新任务；另一个 Grant 的 Assignment 仍可接新任务 |
| 负向验收 | 在途 TaskRun 的下一次受保护 Tool 调用得到新的 DENY Decision（Policy ID、Decision ID、原因）；没有 Decision 则不执行；历史 TaskRun 行仍在且 digest 未被改写；C 的撤权事务不再更新 TaskRun |
| 证据 | 撤权前后的 TaskRun 行数与 digest、新 Decision、另一 Grant 的新 TaskRun 仍然可以创建 |
| 回滚 | 不单独去掉 C 的旧级联。若该级联已经移除，关闭 `GAPC-P0-05` 必须与本任务整段一起退回，全程失败关闭：停止新的受保护执行，在途 TaskRun 在下一次受保护调用处停下，审计保留，PDP 不可达不得执行。不能留下「既不停会话也没有 Decision」的窗口 |
| 实施角色 | C、B、RUN 各一名工程师，按写路径拆分 |
| Reviewer | 不参与这三份写路径的复核者 |

#### GAPC-P1-01 BusinessOutcome 人工确认

| 项 | 内容 |
|---|---|
| 域 | C |
| 优先级 | P1 |
| 现有代码 | 无 BusinessOutcome。相近但不足的是 `tool_invocations.business_receipt` 文本列和 `eval/l3` |
| 建议迁移 | 新表保存 §2.5 的字段，另有追加的修订审计表。不修改 `task_run` |
| 正向验收 | Human 业务负责人把 `NEEDS_REVIEW` 写成 `CONFIRMED`，行上有 `confirmed_by` 与 `confirmed_at`，并指向 grant、assignment、task_run、release |
| 负向验收 | Agent 或服务账号调用确认：状态不变，审计为拒绝。`REJECTED` 不删除草稿。修订后旧确认仍可读 |
| 证据 | Outcome ID、确认人身份类型为 Human、伪造调用的拒绝、无第二份有效 CONFIRMED |
| 回滚 | 停用确认接口。已有 LAB 行保留为审计，不改为自动 CONFIRMED |
| 实施角色 | C 域工程师 |
| Reviewer | B 域复核者，核对 Human Actor 不是服务账号 |

#### GAPC-P1-02 三层指标与 L0/L2/L3 分离

| 项 | 内容 |
|---|---|
| 域 | C 定义口径，RUN 提供使用事实 |
| 优先级 | P1 |
| 现有代码 | `governance/src/eval-levels.ts` |
| 建议迁移 | 不改 `usage_log` 的含义。新的读取按 tenant、Release、Grant 过滤，并分三层返回。L0/L2/L3 路径保留原计算 |
| 正向验收 | 同一 Grant 上能分别读出使用、岗位、业务三层的分子和分母 |
| 负向验收 | 只有 L3 完成率时，业务层计数为 0，接口不返回一个合成总分 |
| 证据 | 三层各自的查询结果和它们引用的 ID |
| 回滚 | 新查询关闭。不得把 L3 改名后当作回滚后的业务价值 |
| 实施角色 | C 域工程师 |
| Reviewer | A 域复核者 |

#### GAPC-P1-03 反馈进入新版本

| 项 | 内容 |
|---|---|
| 域 | A 写新版本，RUN 提供反馈，C 提供提议的消费侧引用 |
| 优先级 | P1 |
| 现有代码 | A 的版本冻结与 C 的组包。没有从 TaskRun 到新 Version 的固定链 |
| 建议迁移 | 新 Asset Version 是新行。禁止更新旧版本的 digest 列 |
| 正向验收 | 反馈 ID 指向原 Version；新 Version 有新 Digest；新 Release 经过验证；旧 Digest 字节不变 |
| 负向验收 | 试图把反馈写进旧版本：拒绝，旧 Digest 不变，没有新的有效 Release 冒充旧 ID |
| 证据 | 新旧 Version ID、两份 Digest、比较结果 |
| 回滚 | 停用新版本发布。已生成的新 Version 保留，不并回旧行 |
| 实施角色 | A 域工程师 |
| Reviewer | C 域复核者 |

#### GAPC-P2-01 控制台对着真实写路径

| 项 | 内容 |
|---|---|
| 域 | C |
| 优先级 | P2 |
| 现有代码 | `console/src/components/platform/MarketLifecyclePages.tsx`、`UsageGrantPages.tsx`、`FixtureListingPage.tsx`。组件测试桩掉了 `fetch` |
| 建议迁移 | 无数据库迁移。夹具页保留为夹具，不作为验收入口 |
| 正向验收 | LAB 中真实账号完成申请与错误展示，服务端有对应对象 |
| 负向验收 | 403/409 的 `code` 来自服务端响应，而不是只存在于测试桩 |
| 证据 | 环境标签 `lab`、对象 ID、界面所示错误码与响应一致 |
| 回滚 | 界面可撤回。不改变 P0 已收紧的服务端拒绝 |
| 实施角色 | C 域工程师 |
| Reviewer | 不修改该页面的复核者 |
| 说明 | 本项靠后，不推迟 P0 各任务里的负向测试 |

#### GAPC-P2-02 场景 C-E2E-01

| 项 | 内容 |
|---|---|
| 域 | A、B、C、RUN 联合。一个场景负责人编排，不代替各域写入 |
| 优先级 | P2 |
| 依赖 | P0 全部与 P1 全部。另须跨规划任务 `GAPA-R2-02`（内容不可变）和 `GAPA-R3-01`（发布原子化），否则 E2 与 E9 的 Digest 比较没有意义。这两项保持 PENDING_HUMAN，不表示已经通过 |
| 正向验收 | 下文 E1 在同一次可追溯链中成立，并带齐 §8 的证据字段 |
| 负向验收 | E2–E9 在同一 LAB、同一套真实身份和策略下成立，各自证明没有相应的有效业务结果 |
| 证据 | 场景记录一份，分节指向 E1–E9，环境不是生产 |
| 回滚 | 场景使用的 Grant 撤权、Assignment 退役、实验 Release 停止被新任务引用。不删除 TaskRun，不改旧 Digest |
| 实施角色 | 各域工程师加上一名场景记录人 |
| Reviewer | 未参与该 LAB 写入的复核者 |

## 8. 场景 C-E2E-01 与 E1–E9

C-E2E-01 是一次 LAB 或真实集成环境中的场景包，不是生产窗口。身份和策略来自真实服务。E1 是其中的正向链。E2–E9 是同一环境中的负向或迭代链。全部 **NOT RUN**。跑完之前，C 闭环仍然不通过，S 等级不变。

每个场景的证据至少包括：对象 ID 和它们的关系；Release 与 Manifest 的 Digest 及比较结果；Human Actor、Runtime Principal、Enterprise Service Identity 和委托（没有则显式为空）；Decision ID 与 Policy ID；审批主体与审计；TaskRun 与 Tool 记录；若场景涉及业务确认，则有 BusinessOutcome 的人工确认或拒绝；若场景涉及新版本，则有新旧 Digest。

| 场景 | 证明什么 | 无有效业务结果是指 |
|---|---|---|
| E1 正常授权执行 | 从 A Release 到 Human `CONFIRMED` 的 BusinessOutcome，版本与 Digest 前后一致，Grant 经过两名不同主体 | 不适用正向。若任一步缺失，不得把残链记成 E1 通过 |
| E2 Digest 篡改 | 组包、Listing、Grant 或装载处，自报或被改的 Digest 与权威行不一致时被拒绝 | 没有新的有效 RolePackage、Listing revision、Grant、Assignment 或 TaskRun 使用被篡改的 Digest |
| E3 同主体第二票 | 同一主体不能投出四眼的两票，申请人不能批准自己的 Grant | 审批不通过，Grant 不进入 ACTIVE |
| E4 跨租户授权 | 主体、资产、Grant、Assignment、节点的租户不一致时拒绝 | 没有跨租户的 Grant、Assignment 或 TaskRun |
| E5 跨节点使用 | 节点所属租户或节点身份与 Grant、Assignment 不一致时，不能装载或执行 | 没有该节点上的有效 TaskRun，Manifest 不被标成已就绪 |
| E6 Grant 撤销 | 撤权后新任务被阻断；在途任务的下一次受保护 Tool 调用有新的 DENY Decision；其他 Grant 仍可接新任务；旧 TaskRun 还在 | 被撤权 Grant 上没有新的有效 TaskRun，也没有新的有效 Tool 结果。历史行未被删除 |
| E7 身份伪造 | 调用方自报的 Human、委托或服务账号与已验证上下文不一致 | 没有新的有效 Grant、Assignment 或 TaskRun。服务账号没有被写进 Human Actor |
| E8 业务结果伪造 | Agent 或未授权主体调用确认 | BusinessOutcome 不变成 `CONFIRMED`。L3 完成率不被写成确认 |
| E9 资产版本迭代 | 反馈生成新 Version 和新 Release，旧 Digest 不变；旧 Assignment 仍指向旧 Digest | 没有把新内容写进旧 Version ID。旧 ID 上没有一份被替换的 Digest |

E1 的对象关系必须能串起来：A Release ID → RolePackage Release ID → Listing revision → Approval ID（两名批准人）→ Grant ID → Assignment ID → Manifest Digest → TaskRun ID → Decision ID → BusinessOutcome ID（`confirmed_by` 为 Human）。E6 使用另一条 TaskRun，证明撤权前的那条行仍然可读。E9 使用 E1 的旧 Digest 作为对照。

## 9. 历史数据、标识、权限与生产兼容

| 风险 | 为什么存在 | 验证 | 不采用的做法 |
|---|---|---|---|
| 旧 Assignment 没有 `grant_id` | 表上今天没有该列 | 新列可空。新任务只选择快照完整且 Grant 仍有效的行。统计旧行数量，不猜测填充 | 用 Listing 名称或角色名匹配出一个 Grant 再回填 |
| `UNIQUE (runtime_instance_id, role_id)` | `migration-v31-detailed.sql` 第 48 行仍在。ADR-C01 已选方案 1，但库约束尚未替换 | LAB 证明替换后的 `(runtime_instance_id, grant_id, subject_id)` 允许同一实例按不同 Grant 或不同岗位多行。替换前，旧约束上的第二行失败只证明旧约束还在 | 不改约束却插入同一实例的第二行，或宣称现有约束已经支持 |
| 旧 Listing digest 来自请求 | `assertSourceReady` 信任标志 | `authority_reconciled` 默认 false。未核验不能新开 Grant | 把历史 PUBLISHED 行批量改成 true |
| 旧 TaskRun 没有 Grant 关系 | 创建路径不读 Grant | 保留全部行。不补写一段虚构的授权关系 | DELETE 或把 result 改成空 |
| ID 空间 | Grant `agr.`、Release `rel.` 加时间戳、RolePackage `id@version` 已经在用 | 新对象继续由原领域铸造，引用方保存原 ID | 把 A 的 Release ID 重编号成 C 的序列 |
| 权限 | 新的 Assignment 创建和 Outcome 确认是受策略保护的 Action | 未在 Action Registry 注册前，调用失败关闭。本方案不登记这些名字为已注册 | 用未注册的 Action 先上实验还当作通过 |
| 本体不在 `role_package_assets` | 现有注释写明旧计数不含本体 | 只在新版本 Manifest 中加入闭包。旧 digest 的字节级比较仍然稳定 | 给旧包补行并重算 digest |
| 四眼与写开关 | 2026-12-02 之后 Grant 写口的 fail-open 已另有关闭记录，但那不是消费闭环 | 新写路径默认关闭，直到该阶段的 Human 授权打开 LAB | 用生产窗口代替 LAB |
| 生产兼容 | 生产准入 NOT ADMITTED | 任何阶段的回滚口径都先在 LAB 写出：关哪个开关、哪些行保留、哪些宣称作废 | 连接生产做本方案的验证 |

标识规则：A 的 Release ID 只由 A 铸造；C 的 RolePackage Release、Listing、Grant、BusinessOutcome 由 C 铸造；Assignment 与 TaskRun 由 RUN 铸造；Decision 与 Approval 由 B 铸造。引用保存上游 ID。

## 10. 回滚与授权

每个实施阶段在开工前写出本阶段的回滚：关闭哪一个新写路径、LAB 中哪些实验对象改为 `REVOKED` 或 `RETIRED`、哪些审计必须保留。回滚之后，相应门禁回到未通过，S 等级不因「曾经开过开关」而上升。

安全收紧类回滚的目标是停止新的受保护执行，不是恢复没有 Decision 的放行。在途 TaskRun 在下一次受保护调用处停下。全部审计保留。PDP 不可达不得执行。G2 在这种回滚之后不通过。`GAPC-P0-05` 与 `GAPC-P0-07` 的顺序是：若 C 侧旧的会话和租约级联已经移除，关闭 P0-05 必须与 P0-07 整段一起退回，全程失败关闭。不能留下「既不停会话也没有 Decision」的窗口。

非安全收紧类的回滚可以停用新写路径，使系统回到盘点已经描述的差距。这不适用于强制 Decision 和撤权后的受保护执行。

回滚不包含 DROP，不包含改写历史 TaskRun，不包含修改旧 Digest，不包含 force-push。若将来 Human 单独授权清理 LAB 数据，那是另一次决定，不属于本方案的默认回滚。

阶段授权：

| 阶段 | 还需要的 Human 动作 |
|---|---|
| 现在 | G0 与 ADR-C01/C02/C03 已由 §0 接受。该接受不写产品代码，也不提前打开 C 消费写路径。M1 仅非重叠实现 |
| P0 | 按任务分阶段授权在 LAB 修改对应域。每一项带着自己的负向测试 |
| P1 | 在 P0 的对象 ID 稳定后，授权 BusinessOutcome。不授权 Agent 确认 |
| P2 | 授权完整场景。不授权生产 |
| 生产 | 仍然是独立准入。本方案不申请、也不构成准入 |

## 11. 未决事项

§0 已经关闭的选择不再列在这里。下表只保留尚未由该决定冻结的事项。C 的三份 ADR 仍然不能代替 `GAPA-R0-06` 与 `GAPA-R0-01`。

| 项 | 本方案已经定下的边界 | 仍须另行决定或核实 |
|---|---|---|
| `GAPA-R0-06`、`GAPA-R0-01`、`GAPA-R2-02`、`GAPA-R3-01` | 只作为跨规划任务编号写入 §7。ADR-C01/C02/C03 已接受，但不能代替前两道门 | 是否接受 A 的设计包、权威模型契约、内容不可变和发布原子化。本方案不表示 PR #39 已合并或这些门已通过 |
| integration 与 B-1、RS-4/5/6 | §7.0 只记录复核当时的 diverged 事实。不假设 B-1 已执行或成功。`P0-05.SHAPE` 已接受，不提前 `P0-05.IMPL` | 实施时重新核实分支是否已合入当时的主线，以及 B-1 窗口是否收口。B-1 结果未知。RS-4/5/6 不得提前 |
| Decision 传播时限的毫秒数 | ADR-C02 已接受失败关闭语义，并明确暂不承诺 SLO | 数值在 M3 测量之后另决。在那之前不得写成 SLO |
| 价值指标的阈值、窗口长度、样本量 | 三层分开记录窗口起止 | 基线 OI-3 仍开放 |
| 受保护操作全量清单 | Grant 与规定的受控发布仍然无条件四眼 | 基线 OI-1 仍开放 |
| 各 Action 的具体收尾动作 | ADR-C02 已接受：收尾策略由 Decision 引用，Runtime 不临场选择 | 可为不同 Action 登记不同策略。本决定不把「一律终止」或「一律暂停」写成唯一动作 |
| 生产准入 | NOT ADMITTED | 独立决定。八维评级、E1–E9 与测试不因 §0 改变 |

## 12. 本方案明确不声称的事

- 不声称 C 闭环验收通过。
- 不声称任一维已经高于原盘点的 S 等级。
- 不声称 2026-12-02 四眼窗口是 S4 或生产准入。
- 不声称工作区曾经缺少基线文件是当前主线缺口。
- 不把 §0 对 ADR-C01、ADR-C02、ADR-C03 的设计接受写成产品代码已改、测试已跑或生产已准入。
- 不声称 `GAPA-R0-06`、`GAPA-R0-01`、`GAPA-R2-02`、`GAPA-R3-01` 已通过，也不声称 PR #39 已合并。
- 不声称 B-1 已执行或已成功，也不声称 `integration` @ `e8d5e80` 与主线的 diverged 关系到实施时仍然不变。`GAPC-P0-05.SHAPE` 的接受不授权修改 `pdp.ts`。
- 不声称现有 `UNIQUE (runtime_instance_id, role_id)` 已经允许同一实例上的多个 Assignment。方案 1 是选定的替换，不是已经落地的迁移。
- 不声称 L0、L2、L3 是使用价值、岗位价值或业务价值。
- 不声称测试已运行。本方案涉及的全部验收都是 NOT RUN。
- 不声称已修改产品代码、迁移、配置或生产。
