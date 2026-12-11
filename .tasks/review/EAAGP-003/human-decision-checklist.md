# EAAGP-003 Human 权限与审计决策签批清单

- 文档状态：`HUMAN_APPROVED`
- Human 决策记录：2026-11-06，Human 先指示“全部不签批”，随后在本会话明确更正“是批准”；以后者为准，H-SEC-01～08 均按选项 A 批准。
- 适用范围：EAAGP-003 目标设计及后续实施 Task Order 的决策输入。
- 设计依据：[设计优化报告](./design-optimization-report.md)、[目标架构](./architecture-design-package.md)、[ADR 草案](./adr-contract-drafts.md)。
- 签批规则：每项必须明确选择一个选项；空白、只写“同意整体方案”或 Architect 自填均不算批准。可在“附加条件”中缩小范围，不能在未说明的情况下扩大权限。
- 签批效力：本次为**批准推荐设计方向**记录，不等于授权立即实施，不表示生产代码、Migration、QA、INTEGRATION、E1～E3 或 ACCEPTED 已完成。正式 ADR 编号、接受状态和实施 Task Order 仍由规定流程处理。

## 1. 签批总表

| ID | 决策主题 | 已批准选项 | 批准前的保守边界（供回溯） | Human 选择 | 签批状态 |
|---|---|---|---|---|---|
| H-SEC-01 | 全局 admin 迁移与角色委派 | A：按清单迁移、租户化、限制可委派范围 | 高权角色不迁移；默认拒绝 | ☒ A　□ B　□ 附条件 | APPROVED |
| H-SEC-02 | 跨租户 ShareGrant 与 MKT | A：精确授权、固定安装快照 | 跨租户拒绝；MKT 不开放 | ☒ A　□ B　□ 附条件 | APPROVED |
| H-SEC-03 | 发布职责分离与紧急回滚 | A：统一审批、Round 一对一、禁止自审 | 自审／孤立 Round／不一致发布拒绝 | ☒ A　□ B　□ 附条件 | APPROVED |
| H-SEC-04 | R2／R3 离线边界 | A：R2 默认在线；R3 永不离线 | R2／R3 离线拒绝；仅批准的 R1 小范围 | ☒ A　□ B　□ 附条件 | APPROVED |
| H-SEC-05 | 审计保留、raw／export 与 WORM | A：分权、逐阶段再授权、外部锚定 | raw／export 不开放；缺锚点不称完整 | ☒ A　□ B　□ 附条件 | APPROVED |
| H-SEC-06 | 缓存与撤权时效 | A：普通只读≤30 秒；高风险每次重检 | 版本不明／后端不可用失败关闭 | ☒ A　□ B　□ 附条件 | APPROVED |
| H-SEC-07 | 外部 UNKNOWN 与补偿 | A：只对账；补偿新审批 | 禁止盲重试、禁止复用 nonce | ☒ A　□ B　□ 附条件 | APPROVED |
| H-SEC-08 | 企业身份、CA 与外部验收责任 | A：企业材料齐备后执行 E3 | E3 NOT RUN；不声明生产就绪 | ☒ A　□ B　□ 附条件 | APPROVED |

> 本次八项均选择 A：“批准推荐设计方向”。以下详细签批栏同步勾选 A；具体人员、时限、配额、外部材料等空白栏仍须在实施前补齐，不构成无限范围授权。

## 2. H-SEC-01 全局 admin 迁移与角色委派

### 决策内容

- **推荐 A**：仅按 Human 批准的人员／服务清单，将历史全局 admin 拆为 `platform_security_admin／tenant_admin` 等逻辑角色；角色绑定 tenant、environment、resource、dataScope 和可委派上限。
- **暂不接受 B**：不迁移高权角色；相关管理能力保持默认拒绝，等待逐项授权。
- 禁止自我提权、越租户授予、超委派范围授予；高风险角色采用双人审批和 strong authn。
- `tenantIds` 只表示成员集合，不自动授予业务 Action；break-glass 不是常驻 admin。

### 影响与证据

- 影响：Membership、RoleAssignment、PolicyVersion、身份管理 API、撤权 Outbox、权限工作区。
- 设计位置：[权限矩阵角色上限](./permission-matrix.md)、[FLOW-01](./architecture-design-package.md)。
- 实施前必须附：历史 admin 脱敏清单、目标角色／tenant／scope 对照、职责分离冲突清单。

### Human 签批

- 选择：☒ A 按推荐执行　□ B 暂不批准　□ 附条件批准
- 批准的角色／人员清单引用：________________________________
- 可委派上限及禁止角色：____________________________________
- 附加条件：__________________________________________________
- 决策人／日期：Human（li）／2026-11-17（Manager 按 li 授权代记）。

## 3. H-SEC-02 跨租户 ShareGrant 与 Marketplace 安装

### 决策内容

- **推荐 A**：跨租户仅通过 ShareGrant，精确到 sourceTenant、targetTenant／subject、resourceVersion、actions、dataScope、environment、notBefore／expiresAt。
- MKT 将 catalog.read、package.read、install.request、install.approve、install.execute 分开；安装生成目标租户固定快照和来源证明。
- 可见不隐含 raw、安装或执行；安装后仍需目标租户 `rbr.role.execute` 和 Assignment。
- 共享撤销停止新访问／下载／安装；历史安装事实保留。已部署实例是否暂停、降级或只禁止新运行，必须在附加条件中明确。
- **暂不接受 B**：跨租户和 MKT 新路由不开放。

### 影响与证据

- 影响：ShareGrant、MKT 双租户审批、安装快照、AST／RBR 依赖授权、撤权与审计。
- 设计位置：[共享与 MKT 规则](./permission-matrix.md)、[SEC-ADR-02](./adr-contract-drafts.md)。
- 实施前必须附：允许共享的资源类别、Action、最长时限、敏感原文规则、已部署实例撤权政策。

### Human 签批

- 选择：☒ A 按推荐执行　□ B 暂不批准　□ 附条件批准
- 允许共享的 Action／资源范围：仅只读元数据与正文（read 类）；禁止 export／consume／write／execute。
- 最长共享期限：90 天，到期自动失效，可显式续期。
- 敏感原文是否允许：☒ 否　□ 是，范围：不共享敏感原文／raw（raw 单独走 export 审批）。
- 已部署实例撤权政策：撤权停止新访问／下载／安装；运行中会话与 DSH 资源按 M-07 立即终止（安全点收敛＋partial 保留，参数见下节 C-04 落地表）；历史安装事实与快照只读保留，不删除、不改写。
- 决策人／业务 Owner／日期：Human／2026-11-09。

### C-04 落地：运行中会话／DSH 资源撤权参数（Human 2026-11-11 决策，T4-CGATE）

按 Decision Log `M-07`（立即终止＋安全点＋partial）把"已部署实例撤权政策"细化为可机读参数。数值是设计目标，未经实测不得声明为已达成的 SLA；契约原文由 MKT／Architect 侧维护，本表只登记 SEC 判定与审计口径。

| 参数 | 值 | SEC 判定与证据 |
|---|---|---|
| 在线撤权生效时限 | ≤5s | `revocationEpoch` 递增后新调用立即 DENY；审计记录 requestedAt→terminatedAt |
| 断线／离线 | fail-closed：短 TTL 到期即停，恢复后补记 `OFFLINE_HALTED→TERMINATED` | 高风险工具 `offlinePolicy=FORBIDDEN`；R3 永不离线（H-SEC-04 不变） |
| 高风险终止上限 | ≤45s（含宽限） | 超期转 `TERMINATED_UNCERTAIN` 并进入人工补偿，不自动判定成功 |
| 安全点分级 | `SP0`≤1s／`SP1`≤工具 timeout（默认 30s）／`SP2`≤5s＋executor／`SP3` 强制终止 | ToolRegistry 声明 `terminationPolicy` 上限，运行时不得选择更宽松级别 |
| 终止宽限 `terminationGraceMs` | 默认 10000ms | 超期→`TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN` |
| partial 语义 | 已完成步骤与产物保留并标注 `isPartial／completedSteps／totalSteps／outputHash`；禁止整体成功标记 | `onPartial=HOLD_FOR_REVIEW`；输出目标 `requireCompleted／requireReviewed` 继续生效 |
| 外部副作用 | 已发生的不可逆写不回滚；按 `compensation.mode` 处置，`REQUIRES_MANUAL` 转人工 | UNKNOWN 只对账不重试，复用 SEC-09／SEC-21 语义，不复用 nonce |
| DSH 资源撤权 | 密钥版本／epoch 推进使 `dsh.resource.attest` 拒绝；池内标记不可调度；不再签发 SessionManifest；已下发 Lease 撤销 | 资源身份与人类身份分离；留证 `attestDigest／keyVersion／leaseState` |
| 岗位失效（`org-position`） | 离岗／岗位停用即失去新会话与 `mkt.grant.*` 判定；运行中会话按同一时限收敛 | `orgPositionIds`／`membershipVersion` 变化触发重评，沿用 SEC-12 失败关闭 |
| 不自动终止 | Listing 下架不自动终止既有授权，需显式撤销 | 目录治理动作不等同于撤权事实 |
| 审计字段 | `termination.requestedAt／reason／reasonRef／deadlineAt／safePoint／safePointReachedAt／terminatedAt／status／partial／sideEffects／evidenceRef／revocationEpoch` | append-only；已完成 TaskRun、工具结果与审计不改写 |

> **SEC-01 对齐注引用（2026-11-13，只追加）**：上表第 80–83 行的终止状态（`OFFLINE_HALTED→TERMINATED`、`TERMINATED_UNCERTAIN`、`TERMINATED_PARTIAL`）与安全点分级（`SP0`～`SP3`），对 TaskRun 以对齐注为准：一期终止状态仍为 `CANCELLED`（[decision-log §6「SP3 强杀后的终止码：一期沿用 `CANCELLED`」](../EAAGP-004-v2/decisions/decision-log-2026-11-13.md)）；取消按 H-12 的 SP1→SP2→SP3 映射（[H-12](../EAAGP-004-v2/decisions/h12-h13-execution-and-review-gate.md)）。详见 [task-order.md 末尾「SEC-01 对齐注」](./task-order.md) 第 3 节第 2、3 条（对齐注依据 D-18 / TC-D3-ARC-03）。上表原文未改。

边界：终止是撤权的效果，不新增授权判定；租户停用与 Grant 撤销触发全量收敛；本表不改变判定顺序、默认拒绝与六段幂等键语义。

## 4. H-SEC-03 发布职责分离、RBR Round 与紧急回滚

### 决策内容

- **推荐 A**：RBR ApprovalRound 与 SEC ApprovalRequest 一对一、同事务；统一 ApprovalDecision／ActionExecution，不形成两套审批事实。
- requester／builder 与 approver 职责分离；高风险按不同职责组 quorum；同一审批人不得重复计入 quorum。
- artifact、evaluation、selector、dataScope、policy 或 payload 任一变化，旧 Round 转 STALE／SUPERSEDED，新建 Round／Request／nonce。
- 紧急回滚不复用旧审批或 nonce；可采用预先批准的紧急策略，但必须限定对象、动作、时效并完整审计。
- **暂不接受 B**：自审、孤立 Round、digest 不一致或跨服务投影不一致均禁止 rollout。

### 影响与证据

- 影响：Release、ApprovalRound、ApprovalRequest、nonce、rollout／rollback、业务回执。
- 设计位置：[SEQ-SEC-03／04](./sequence-diagrams.md)、[审批数据契约](./data-structures.md)。
- 实施前必须附：各风险等级 quorum、职责组、紧急回滚适用条件和旧 PENDING TaskRun 处置政策。

### Human 签批

- 选择：☒ A 按推荐执行　□ B 暂不批准　□ 附条件批准
- 发布 quorum／职责组：_________________________________________
- 紧急回滚条件：________________________________________________
- 旧 PENDING TaskRun：□ 取消重审　□ 保持冻结　□ 其他：________
- 附加条件：____________________________________________________
- 决策人／RBR Owner／日期：Human（li）／2026-11-17（Manager 按 li 授权代记）。

## 5. H-SEC-04 R2／R3 离线边界、TTL 与配额

### 决策内容

- **推荐 A**：R1 仅 `offlineEligible=true` 的白名单动作可短时有界离线；R2 默认在线，只有动作级显式例外；**R3 一律禁止离线**。
- 租约绑定 node／instance／assignment／artifact／contentDigest／policy／epoch／actions／dataScope／quota／TTL。
- 节点本地持久消费 nonce＋quota＋sequence；恢复缺事件、超配额或范围冲突进入 quarantine。
- 离线不能即时撤权；UI 和运行手册必须显示最大撤权窗口，不得宣称“撤销立即对所有离线节点生效”。
- **暂不接受 B**：R2／R3 离线拒绝；未明确的 R1 也不签租约。

### 影响与证据

- 影响：Lease Issuer、节点本地 PEP、持久台账、恢复对账、运行补偿。
- 设计位置：[租约契约](./data-structures.md)、[SEQ-SEC-07](./sequence-diagrams.md)。
- 该选择收紧历史详细设计中高风险离线表述，需明确确认，不静默改写历史。

### Human 签批

- 选择：☒ A 按推荐执行　□ B 暂不批准　□ 附条件批准
- R1 动作白名单：________________________________________________
- R2 例外动作（无则写“无”）：__________________________________
- 最大 TTL／runs／toolCalls／bytes：_______________________________
- 是否确认 R3 永不离线：□ 确认　□ 不确认（则默认 R3 拒绝）
- 决策人／业务 Owner／安全 Owner／日期：Human（li）／2026-11-17（Manager 按 li 授权代记）。

## 6. H-SEC-05 审计保留、raw／export、SOC／WORM

### 决策内容

- **推荐 A**：`sec.audit.read／sec.auditraw.read／sec.audit.export` 独立；含 raw 导出同时需要 raw＋export，目的地另需 egress。
- 导出申请、生成、下载、投递每次重新 PDP；READY 后撤权仍拒绝旧 grant；允许和拒绝都追加审计。
- 审计事件 append-only；独立 Audit 键签 checkpoint，外部 WORM 锚定链头／Merkle root；本地 hash 链不单独宣称防整链重写。
- **暂不接受 B**：raw／export 不开放；缺外部锚点不得标 VERIFIED。

### 影响与证据

- 影响：AuditEvent／Checkpoint／ExportJob、受控原文存储、SOC 服务、下载与投递、保留制度。
- 设计位置：[审计契约](./data-structures.md)、[SEQ-SEC-09](./sequence-diagrams.md)。
- 实施前必须附：保留期限、legal hold、隐私／加密擦除、raw 分类范围、导出目的地和 WORM／SOC 责任人。

### Human 签批

- 选择：☒ A 按推荐执行　□ B 暂不批准　□ 附条件批准
- 审计保留／legal hold 制度引用：_______________________________
- raw 可访问范围：________________________________________________
- 批准导出目的地：________________________________________________
- WORM／SOC 责任人与材料：_______________________________________
- 决策人／合规 Owner／安全 Owner／日期：Human（li）／2026-11-17（Manager 按 li 授权代记）。

## 7. H-SEC-06 缓存、撤权传播与故障语义

### 决策内容

- **推荐 A**：普通只读 Decision 缓存 TTL≤30 秒；高风险动作每次重新 PDP；缓存键绑定主体、三类身份版本、资源版本、Action、environment、policyDigest 和执行上下文。
- 撤权在同一事务更新权威事实、版本、未消费审批／在线租约、Outbox 与审计；不能只清进程缓存。
- 可暂停运行发送 pause／cancel，但命令已发与实际生效分事件；运行中会话与 DSH 资源的收敛时限、安全点分级与 partial 口径见 H-SEC-02 的「C-04 落地」参数表（在线 ≤5s、离线 fail-closed、高风险 ≤45s）。
  > **SEC-01 对齐注引用（2026-11-13，只追加）**：TaskRun 不支持暂停，`/pause` 返回 409 `PAUSE_NOT_SUPPORTED`，「稍后继续」统一为停止后重跑（[H-12](../EAAGP-004-v2/decisions/h12-h13-execution-and-review-gate.md) 落地约束；TC-RUN-04）。上一行中的「pause」对 TaskRun 不适用，cancel 不受影响。详见 [task-order.md 末尾「SEC-01 对齐注」](./task-order.md) 第 3 节第 1 条（对齐注依据 D-18 / TC-D3-ARC-03）。
- 身份／成员／资源／策略版本无法确认或存储不可用时，敏感动作失败关闭。
- **暂不接受 B**：不放宽缓存；版本不明继续默认拒绝。

### 影响与证据

- 影响：Decision Cache、撤权服务、审批、在线租约、运行控制、多实例运维。
- 设计位置：[Decision 缓存契约](./data-structures.md)、[SEQ-SEC-06](./sequence-diagrams.md)。
- 后续需实测多实例传播时延、缓存后端故障和撤权实际生效时间，30 秒不是已达成 SLA。

### Human 签批

- 选择：☒ A 按推荐执行　□ B 暂不批准　□ 附条件批准
- 普通只读最大 TTL：_____________________________________________
- 必须每次重检的 Action／风险：__________________________________
- 可接受的撤权传播目标（需后续测量）：__________________________
- 决策人／安全 Owner／运维 Owner／日期：Human（li）／2026-11-17（Manager 按 li 授权代记）。

## 8. H-SEC-07 外部 UNKNOWN、重试与业务补偿

### 决策内容

- **推荐 A**：审批通过、资格消费、业务成功分开；外部超时或连接断开后结果不明为 UNKNOWN。
- 只按 executionId／businessReceipt／外部查询键对账；不支持查询或幂等的 R2／R3 写禁止自动重试。
- 已确认外部写后需要反向操作时，补偿是新的审批和业务动作；不得改原审计、重开 CONSUMED 或复用 nonce／幂等键。
- **暂不接受 B**：继续禁止盲重试；UNKNOWN 不显示业务成功。

### 影响与证据

- 影响：ActionExecution、Connector、Reconciliation、Export／Provider 回执、UI UNKNOWN 状态。
- 设计位置：[SEQ-SEC-10](./sequence-diagrams.md)、[执行契约](./data-structures.md)。
- 实施前必须附：每个外部系统的幂等能力、查询键、回执格式、补偿接口和业务责任人。

### Human 签批

- 选择：☒ A 按推荐执行　□ B 暂不批准　□ 附条件批准
- 可对账的外部系统／查询键：____________________________________
- 经证明可幂等重试的例外（无则写“无”）：______________________
- 补偿责任人／流程：________________________________________________
- 决策人／业务 Owner／日期：Human（li）／2026-11-17（Manager 按 li 授权代记）。

## 9. H-SEC-08 企业身份、CA、业务系统与外部验收责任

### 决策内容

- **推荐 A**：企业材料、测试范围和责任人齐备后，按验收计划执行 E2／E3；测试 CA／模拟 OAuth 只用于相应隔离证据等级。
- 企业微信：受控应用、可信域名、HTTPS callback、测试部门／用户、调岗／离职账号和责任人。
- 企业 CA：证书链、两个测试节点 v1／v2、轮换／吊销流程、信任库分发责任人；私钥不进仓库。
- 真实业务：测试账号、最小数据范围、测试写对象、查询／回执／补偿能力、业务责任人。
- SOC／WORM：测试或企业实例、接收查询、完整性验证和企业侧签认。
- **暂不接受 B**：E3 保持 NOT RUN，不声明生产身份链、外部业务或生产就绪。

### 影响与证据

- 影响：S8、真实登录与组织撤权、证书握手轮换、业务回执、出口阻断、SOC／WORM 签认。
- 设计位置：[外部验收计划](./acceptance-plan.md)、[实施 S8](./implementation-slices.md)。

### Human 签批

- 选择：☒ A 批准准备并执行 E3　□ B 暂不执行　□ 附条件批准
- 企业微信责任人／材料位置：____________________________________
- 企业 CA 责任人／材料位置：_____________________________________
- 业务系统 Owner／测试对象：_____________________________________
- SOC／WORM Owner／测试实例：____________________________________
- 允许执行的时间窗与禁止范围：__________________________________
- 决策人／企业责任人／日期：Human（li）／2026-11-17（Manager 按 li 授权代记）。

## 10. 汇总签批与后续门禁

### 决策结果汇总

- 完全按推荐批准：H-SEC-01、H-SEC-02、H-SEC-03、H-SEC-04、H-SEC-05、H-SEC-06、H-SEC-07、H-SEC-08。
- 附条件批准：无。
- 暂不批准：无。
- 需要跨域复议：C-01～C-07 仍需按规定联合评审；Human 批准本领域决策不等于跨域契约已经对齐。

Human 总决定（与八项选择一致，并更正此前不批准记录）：

- 决策人：Human（本会话明确更正“是批准”）。
- 日期：2026-11-06（Asia／Shanghai）。
- 决策意见：**H-SEC-01～08 全部按推荐选项 A 批准**。

### 批准后的规定动作与边界

1. Manager 可据本决策组织 C-01～C-07 联合评审和后续实施规划；Architect 不自行修改 ADR 接受状态或任务状态。
2. 后续编码、Migration、生产权限变更和企业 E3 仍须各自 Task Order、实施条件和责任人；本清单不是直接生产操作授权。
3. 空白的人员清单、TTL／quota、保留制度、外部材料等必须在对应实施切片前补齐；未补齐不得解释为无限范围授权。
4. 已批准设计中的安全不变量不得降低：禁止自审、R3 永不离线、raw／export 分权、版本不明失败关闭、UNKNOWN 不盲重试。
5. DESIGN-E0 历史结果只保留为参考模型证据；E1～E3、QA、INTEGRATION、ACCEPTED 在实际完成前全部保持 NOT RUN。
6. 本文件保留“先不批准、随后明确批准”的更正痕迹；若后续变更决策，必须创建新的决策版本并逐项重新签批。

## SEC-01 引用注更正（2026-11-13）

> 只追加，不改上文：第 91 行和其他原行都没有改。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8），已获 Manager 授权。本条只更正第 91 行「SEC-01 对齐注引用」的适用范围。

1. **`CANCELLED` 只适用于 SP3 强杀后的终止码**：第 91 行把上表第 80–83 行的终止状态整体对应到 `CANCELLED`，范围写大了。decision-log §6（`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 第 144–148 行「SP3 强杀后的终止码：一期沿用 `CANCELLED`」）只覆盖 SP3 强杀路径：第 146 行是 SP3 强杀后节点上报 `cancelled` 的问题，第 147 行决定一期沿用 `CANCELLED`、不做 `TERMINATED_UNCERTAIN` + `escalatedToSp3` 改造，第 148 行写明影响范围是 TC-RUN-09 的 SP3 路径。
2. **其余终止状态以 `governance/src/task-run-state.ts` 现状为准，待 RUN 确认**：该文件（mtime 2026-11-13 11:17，UTC+8；SHA256 `4CF4A3F070C4B8BA433FAD5CD7E563270B77C5231AC7A43BCC7A778499511AFC`）的现状如下：
   - 第 4–7 行：保留历史状态（其中有 `CANCEL_REQUESTED`／`CANCELLED`），同时按 C3 接入 `TERMINATION_REQUESTED`／`TERMINATING`／`TERMINATED`／`TERMINATED_UNCERTAIN`。
   - 第 12–13 行：外部终止事件必须经 `AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED*`。
   - 第 14 行：没有 `TERMINATED_PARTIAL` 状态，partial 是 `termination.partial` 标记。
   - 第 29 行：`CANCELLED` 只能从 `CANCEL_REQUESTED` 转入。
   - 第 31–34 行：终止链转换，`TERMINATED_UNCERTAIN` 只能从 `TERMINATING` 转入。
   - 第 39–42 行：C3 的 8 个权威运行态。
   - 另外，在 `governance/src/*.ts` 中检索不到 `OFFLINE_HALTED`。

   因此，第 80 行的 `OFFLINE_HALTED→TERMINATED`、第 81 行的 `TERMINATED_UNCERTAIN`、第 83 行的 `TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN` 都不按 `CANCELLED` 对齐。它们和代码现状怎么对应，待 RUN 确认。
3. **SP 分级部分不变**：第 91 行中第 82 行安全点分级以 H-12 的 SP1→SP2→SP3 映射为准的那部分，维持原样。

## ARC-04 更正注（Manager 裁定 2026-11-13 17:22，UTC+8）

> 只追加，不改上文；第 80–83 行、第 91 行及 SEC 更正注（第 267–282 行）原文均未改。追加人：Architect。状态：**设计对齐注，待 QA 复核；本文件的数值变更待 li 在 001–003 验收时确认。** 详见 ARC-04 草稿 `./arc-draft-003-h12-diff-2026-11-13.md` 末尾「更正注（Manager 裁定 17:22 UTC+8，含 RUN 输入）」。

依据：
- decision-log §6（`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:144`「SP3 强杀后的终止码：一期沿用 `CANCELLED`」）
- H-12（`../EAAGP-004-v2/decisions/h12-h13-execution-and-review-gate.md:34-38`「取消映射保持 D1/D2 不变」）
- H-4 / OQ-50、OQ-51（`../EAAGP-004-v2/decisions/adopted-decisions.md:89`“OQ-50=10s / OQ-51=30s”）
- RUN 说明 `./run-oq-arc04-2026-11-13.md` §1–§3

1. **第 81 行「高风险终止上限」**：“≤45s（含宽限）”改为引用 **10s 停止宽限（SP1→SP2）+ 10s 终止宽限（SP2→SP3，OQ-50）+ 30s 证据截止（OQ-51）**。“超期转 `TERMINATED_UNCERTAIN`”按第 3 条处理。
2. **第 82 行「安全点分级」**：“`SP1`≤工具 timeout（默认 30s）”改为 **10s**（停止宽限）。工具 timeout 默认 30s 只是单次工具调用超时，不作取消时限。SP2 指对本任务进程发 `shutdown`；SP0 不作为一期有效级别（D1/D2）。
3. **第 80、83 行终止状态**：
   - `CANCELLED` 适用于**取消路径和 SP3 路径**（`RUNNING → CANCEL_REQUESTED → CANCELLED`）。
   - 已在 `AWAITING_REVIEW` 的外部终止走 TERMINATED 链，记 `TERMINATED`。
   - `TERMINATED_PARTIAL` 不是状态（partial 记为标记）；`TERMINATED_UNCERTAIN` 一期不写入。
   - 第 83 行的 10000ms 宽限保留。
   - 第 80 行不加 `OFFLINE_HALTED`（代码中无此状态），fail-closed 保留；离线且 Lease 到期时的终态与收口权另见 `./arc-draft-oq-offline-lease-expiry-2026-11-13.md`（DRAFT-ARC-OQ-01）。
4. **与本文件已有 SEC 注的冲突**：
   - 第 271 行“`CANCELLED` 只适用于 SP3 强杀后的终止码”比本裁定窄，本裁定还覆盖未升到 SP3 的取消路径。请 SEC 追加更正。
   - 第 281 行“待 RUN 确认”已由 RUN 说明与本裁定闭合。
   - 第 282 行“SP 分级部分不变”中的 H-12 映射保留，但第 82 行的 SP1 时限按第 2 条改为 10s。

## SEC-01 更正注二（2026-11-13，Manager 裁定）

> 只追加，不改上文：第 266–282 行的「SEC-01 引用注更正」和其他原行都没有改。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8），依据 Manager 最新裁定。**本条替代第 271 行「`CANCELLED` 只适用于 SP3 强杀后的终止码」的表述**：那句话把范围写小了，上一条更正注的其余内容不变。本条与上文「ARC-04 更正注」第 3 条一致，回应该注第 4 条中对第 271 行的更正请求。

1. **`CANCELLED` 覆盖两条路径**：
   - **取消路径**：`RUNNING → CANCEL_REQUESTED → CANCELLED`。`governance/src/fleet-v1.ts` 第 521–564 行是 `POST /api/v1/task-runs/:id/cancel`：校验发起人和原因，写 `task_cancel_request`，在第 559 行写 `authz_log`（`task.cancel`），在第 562 行转入 `CANCEL_REQUESTED`。第 565 行是节点上报的 `POST /api/v1/task-runs/:id/cancelled`，转入 `CANCELLED`。对应 `governance/src/task-run-state.ts` 第 28 行（`CANCEL_REQUESTED` 只能从 `RUNNING` 转入）和第 29 行（`CANCELLED` 只能从 `CANCEL_REQUESTED` 转入）。
   - **SP3 强杀路径**：一期沿用 `CANCELLED`（`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 第 144–148 行）。
2. **以下情况走 TERMINATED 链，不记 `CANCELLED`**：
   - 复核到期和复核驳回：`AWAITING_REVIEW → TERMINATED` 直达边，见 `task-run-state.ts` 第 33 行和第 51–54 行（`REVIEW_DIRECT_TERMINATION_REASONS`：`REVIEW_REJECTED`、`REVIEW_EXPIRED_NOT_EFFECTIVE`、`OUTPUT_DELIVERY_DENIED`）。复核到期的实现见 `governance/src/task-run-review.ts` 第 484–501 行。
   - `AWAITING_REVIEW` 下的外部终止：`AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED*`，见 `task-run-state.ts` 第 12–13 行和第 31–33 行。
3. 核对时 `task-run-state.ts` 的 SHA256 为 `4CF4A3F070C4B8BA433FAD5CD7E563270B77C5231AC7A43BCC7A778499511AFC`，`fleet-v1.ts` 的 SHA256 为 `150BAA84944F78DDB13C8B84730E573ACFA1D42331C75EB09FE3E8F8DDD67236`，均为 2026-11-13 17:3x（UTC+8）工作区文件。

## 补充注（D-20，2026-11-13 17:31 UTC+8）

> 只追加，不改上文；第 81、82 行原文仍未改。追加人：Architect。

依据：`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:286`「D-20 宽限期口径（Human CONFIRMED，2026-11-13 17:31）」，`:288`“修订 H-12:38 单段宽限。撤权强杀采用两段宽限：SP1 停止后等 10s……SP2 shutdown 后等 10s（OQ-50），然后 SP3 强杀；证据 30s 截止（OQ-51）”。

- 两段宽限已由 Human（li）采纳，修改了 H-12:38 的单段写法。
- 上方「ARC-04 更正注」中以下两条据此有效：
  - 第 294 行（第 81 行改引用 **10s 停止宽限 + 10s 终止宽限（OQ-50）+ 30s 证据截止（OQ-51）**）
  - 第 295 行（第 82 行 SP1 改为 **10s**）
- 第 305 行“第 82 行的 SP1 时限按第 2 条改为 10s”同样有效。
- CANCELLED 覆盖取消路径和 SP3 路径一条，已入账于同一决策日志 `:277-284`「Manager 裁定 2026-11-13 17:30 — CANCELLED 适用范围」，由 li 在 001–003 验收时一并确认（`:284`）。
- 第 271 行 SEC 注“`CANCELLED` 只适用于 SP3 强杀后的终止码”已由 SEC 在第 307–317 行「SEC-01 更正注二（2026-11-13，Manager 裁定）」更正（第 311 行“**`CANCELLED` 覆盖两条路径**”），与本注一致。

## OQ-52 Q4 同步注（2026-11-14，TC-P1-CLOSE-ARC-01）

> 只追加，不改上文：第 80–83 行、第 91 行、第 267–331 行各条注的原文均未改。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8）。依据：`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 第 412–421 行「OQ-52 收口（节点离线 / Lease 到期与终止码，追加，不改写原行）」，入账提交 `b7d5de4`（2026-11-13 23:29:51，UTC+8）。

1. **被取代的原句**：第 299 行末分句「`TERMINATED_UNCERTAIN` 一期不写入」。该分句来自决策日志第 281 行；决策日志第 421 行把这一分句替换为「TERMINATED_UNCERTAIN 一期写入」（方案 3）。第 299 行前半句（`TERMINATED_PARTIAL` 不是状态，partial 记为标记）不变，与决策日志第 420 行一致。
2. **第 80 行「断线／离线」**：fail-closed 保留；「恢复后补记 `OFFLINE_HALTED→TERMINATED`」中的终态，对节点离线且 Lease 到期的收口改按方案 3 读：控制面走终止链，原因 `LEASE_EXPIRED`，终态 `TERMINATED_UNCERTAIN`（OQ-52 方案页 `./arc-draft-oq-offline-lease-expiry-2026-11-13.md` 第 43–52 行选项 3 一列、第 54–59 行推荐）；不新增 `OFFLINE_HALTED`（决策日志第 419 行，与第 301 行一致）。第 301 行「另见 DRAFT-ARC-OQ-01」所指事项即 OQ-52（方案页第 112–120 行），口径以决策日志第 412–421 行为准。第 281 行「待 RUN 确认」中关于第 80 行离线终态的部分，由本条按入账口径闭合。
3. **第 81、83 行「超期转 `TERMINATED_UNCERTAIN`」／「超期→`TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN`」**：超宽限升级 SP3 的路径一期仍记 `CANCELLED`（决策日志第 144–148 行 §6，第 421 行未改 §6）。第 294–300 行、第 319–331 行的读法继续有效，Q4 不恢复这两行原写法。
4. **其余不变**：`CANCELLED` 覆盖取消路径与 SP3 路径（第 311–313 行；决策日志第 416 行）；复核到期、复核驳回、`AWAITING_REVIEW` 下外部终止走 TERMINATED 链（第 314–316 行；决策日志第 417 行）；两段 10s 宽限与 30s 证据截止（第 319–329 行；决策日志第 286–289 行 D-20）。
5. **实现状态**：控制面 Lease 到期 sweep、`CANCEL_REQUESTED` 进入终止链的新边和迟到证据事件一期均未实现（方案页第 13–24 行、第 90–108 行），本注不表示已实现。
6. **待 li 拍板（本注不自定）**：方案页 §6 第 1–3 题（第 65–74 行）勾选框仍为空，是否随「方案 3」一并视为选定；其他路径（如 30s 证据截止到期未回传，`../EAAGP-004-v2/architect/immediate-termination.md:160`）一期是否也写入 `TERMINATED_UNCERTAIN`。决策日志第 415 行的「Q1–Q3」指 `CANCELLED` 范围各条，与方案页题号不是同一组。

## 注（2026-11-14，TC-P1-DSH-01 附带）：:341 的适用范围

:341「`CANCEL_REQUESTED` 进入终止链的新边和迟到证据事件一期均未实现」：本句仅对 HEAD 成立；工作区已有 RUN-01 未提交实现（`governance/src/task-run-offline-sweep.ts` / `governance/src/task-run-late-report.ts`），待 li 授权提交，见验收包勘误（`../EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md`「更正与勘误」二-4，:176）。原行不改。
