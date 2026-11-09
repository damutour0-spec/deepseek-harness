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
- 决策人／日期：________________________________________________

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
- 允许共享的 Action／资源范围：_______________________________
- 最长共享期限：________________________________________________
- 敏感原文是否允许：□ 否　□ 是，范围：________________________
- 已部署实例撤权政策：__________________________________________
- 决策人／业务 Owner／日期：____________________________________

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
- 决策人／RBR Owner／日期：_____________________________________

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
- 决策人／业务 Owner／安全 Owner／日期：__________________________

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
- 决策人／合规 Owner／安全 Owner／日期：__________________________

## 7. H-SEC-06 缓存、撤权传播与故障语义

### 决策内容

- **推荐 A**：普通只读 Decision 缓存 TTL≤30 秒；高风险动作每次重新 PDP；缓存键绑定主体、三类身份版本、资源版本、Action、environment、policyDigest 和执行上下文。
- 撤权在同一事务更新权威事实、版本、未消费审批／在线租约、Outbox 与审计；不能只清进程缓存。
- 可暂停运行发送 pause／cancel，但命令已发与实际生效分事件。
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
- 决策人／安全 Owner／运维 Owner／日期：__________________________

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
- 决策人／业务 Owner／日期：______________________________________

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
- 决策人／企业责任人／日期：______________________________________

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
