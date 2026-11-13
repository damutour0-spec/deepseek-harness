# 设计评审回复：A–G 拍板清单（FLT 视角）

- 评审人：设计评审（FLT：DSH 资源注册 / attestation / 执行池 / 健康 / 市场门禁）
- 日期：2026-11-12
- 输入：`decisions/decision-list-from-user.md`；对照 `OQ-closure-and-parallel-plan.md`（下称 OQ-closure）、`decision-log.md`、`architect/*`、`pd-flt/`、`pd-mkt/`、`pd-auto/`、`pd-sec/`、`pd-deliv/`；FLT 评审报告 `/workspace/flt-review/FLT-design-review.md`
- 结论统计（共 24 条）：同意 8（均附 FLT 补充）｜修改 2（A4、D2）｜无意见 14｜A 组建议新增 A7 池归属；末节另列 4 个补充拍板项和 1 个附带项
- 口径说明：`docs/adr/*`、`docs/architecture/技术方案.md`、蓝图原文不在本目录，凡引用它们的内容均转引自 `architect/joint-check-sec-flt.md`，标“转引”。

## A. 页面归属

| 条目 | 结论 | 建议 | 理由 | 依据 |
|---|---|---|---|---|
| A1 授权/审批页归 SEC | 无意见 | — | 不涉及 FLT 对象 | — |
| A2 订阅页 MKT 申请/详情、AUTO 调度/配额子区 | 无意见 | （附注）订阅里的 poolSelector 只引用 poolId，深链到 FLT 池页，不复制池详情 | 每对象一个权威 | OQ-closure §5 原则 L108；joint-check §6.4 L995（poolId 软引用） |
| A3 P14 市场审计归 SEC | 无意见 | — | — | — |
| A4 AUTO 独立页面只留调度队列/调度器健康 | **修改** | 同意 AUTO 只保留调度队列和调度器健康。但"其余组件嵌入"要把池排除在外：AUTO-P04 池列表、AUTO-P05 池详情、AUTO-M04 DRAINING 弹窗**删除，不是嵌入**，统一由 FLT 池页（P01/P02）承载；AUTO 只显示池状态徽标、深链 FLT，AUTO 值班对池只读 | AUTO 包仍在 `/market/pools` 做池列表、详情和排空，和 FLT 重复，也违反 D3 的职责分离 | pd-auto/01-page-inventory-and-ia.md L76–77、L85；OQ-closure §5 OQ-A05 L104（DRAINING 页归 FLT）、§7 D1 L124、D3 L126 |
| A5 Lease 由 DELIV 建、RUN 只读 | 同意 | FLT 同样只读：心跳 v2 只携带 `sessionLeases[{leaseId,sequence}]` 做交叉校验，不建也不续 Lease | 证明过期按 Lease TTL fail-closed（见 D 组），需要 Lease 权威唯一 | execution-pool-and-dsh-registration.md L182；module-impact-plans/flt.md L29 |
| A6 P18/P19 归 RUN | 无意见 | — | 已由 OQ-PDRUN-01 定 | OQ-closure §5 L101 |
| **A7（建议新增）池归属** | — | 写入 Decision Log：**FLT-D1 `execution_pool` 定义/配置归 FLT，AUTO 只调度使用**；同时回写仍写"归 MKT"的文档 | 清单里没有这一条，但实现迁移顺序取决于它。技术方案 §8 已改成 FLT（转引），其他文档没跟上 | OQ-closure §7 D1 L124、L129；joint-check §0.2 P0-9、§6.2 L970–979；tech-solution-v1.2-changes.md L78；architecture-design-package.md L182、L283；adr-drafts.md L103；module-impact-plans/flt.md L18 |

## B. Session 申请入口

| 条目 | 结论 | 建议 | 理由 | 依据 |
|---|---|---|---|---|
| B1 业务用户在 DSH 申请 | 同意 | 补两点：①DSH 端申请接口同样走资源门禁（服务端解析身份，未注册时动作返回 403）；②Grant 绑定的是岗位，不是资源，换机不需要重新申请 | 与 M-03"只有已注册资源可见市场"保持一致，也不把授权和设备耦合 | decision-log.md M-02/M-03 L24–25；execution-pool-and-dsh-registration.md §4.4 L148–160 |
| B2 多岗位时会话绑定单一岗位 | 无意见 | — | — | — |

## C. 状态模型

| 条目 | 结论 | 建议 | 理由 | 依据 |
|---|---|---|---|---|
| C1 审批≠生效 | 无意见 | — | — | — |
| C2 AWAITING_REVIEW 位置 | 无意见 | — | — | — |
| C3 终止走完整状态链 | 同意 | 补 FLT 侧：①终止原因码增加资源类 `RESOURCE_REVOKED` / `RESOURCE_SUSPENDED` / `ATTESTATION_INVALID`；②**证明到期不进入 TERMINATION_REQUESTED**，走 `OFFLINE_HALTED`/Lease 路径（见 D 组补充）；③FLT 资源页吊销后显示"终止中 N"，直到各会话回证 | 资源吊销是异步传播的，不能把"已吊销"显示成"已无运行" | immediate-termination.md §3.1 L44–49、§3.2、§8 |

## D. 终止/撤权语义

| 条目 | 结论 | 建议 | 理由 | 依据 |
|---|---|---|---|---|
| D1 默认安全点 SP1 | 同意 | 明确 SP1 是**平台默认下限**，不是上限：工具在 ToolRegistry 声明的 terminationPolicy 更强时，以声明为准 | OQ-30 已按 A 批准，A 就是 SP1；契约规定运行时不得选低于工具声明的级别 | OQ-closure §2 #3 L46；immediate-termination.md §4.2 L111、L115–116 |
| D2 人工终止不可选安全点，固定 SP1 | **修改** | 同意"一期不给选择 UI"，但实际级别改为 **max(SP1, 工具声明级别)**，grace 超时自动升级到 SP3 / TERMINATED_UNCERTAIN。FLT 场景里管理员因密钥泄露、安全事件吊销资源，同样不受"固定 SP1"限制 | "固定 SP1"会违反 L115（遇到声明 SP2/SP3 的高风险工具时）；资源密钥泄露要求所有门禁立即拒绝 | immediate-termination.md §4.2 L113、L115–117；execution-pool-and-dsh-registration.md §8 L235 |
| D3 停用订阅时 AWAITING_REVIEW 处置 | 无意见 | — | — | — |

## E. 版本/升级

| 条目 | 结论 | 建议 | 理由 | 依据 |
|---|---|---|---|---|
| E1 Listing 下架后订阅继续 | 无意见 | — | 与终止契约"下架不自动终止"一致 | immediate-termination.md §2 L29 |
| E2 编辑 ACTIVE 订阅时旧 revision 继续 | 无意见 | — | — | — |

## F. DSH 门禁/会话入口

| 条目 | 结论 | 建议 | 理由 | 依据 |
|---|---|---|---|---|
| F1 列表 200 空 | 同意 | 补充：①身份**由服务端解析**（mTLS 证书加服务端绑定关系），不以客户端自报为权威；②动作类返回 403 `SHR_*`；③**MKT 需改**：DSH-01 用客户端请求头 `X-DSH-Resource-Id` 识别资源、未注册时整页 403，这两处都和契约相反；④AC-1 证据改在 DSH 端 API 上取（列表 200 `items=[]`、动作 403、审计记录），不用管理面空态；⑤DSH 端"本机资源状态/门禁原因"页面需定归属，建议语义归 FLT、在 DSH 客户端渲染。现有契约里没有资源自查状态的接口（R-04 是管理面 SSO 接口），需补接口或复用心跳响应 | 防止目录泄露，防止身份伪造；T4-FLT 原文"目录空/403"有歧义，需按 §4.4 收口 | execution-pool-and-dsh-registration.md §4.4 L150–158、§6 R-04 L194；pd-mkt/06-design-handoff.md L28；pd-mkt/01 G-8 L81、03 L178；pd-flt/ui-state-matrix.md S-REG L24、L54；T4-task-orders.md L156、AC-1 |
| F2 会话启动用 DELIV `POST /sessions` | 同意 | 补充：①E-01 路径是 `/market/sessions`，**不在** §4.4 的 `/market/dsh/*` 门禁范围内，需写明 E-01、E-03、E-04 同样执行资源门禁（REGISTERED ∧ attestation 未过期 ∧ tenant 匹配），失败返回 403 `SHR_*`；②请求体里的 resourceId/attestation 只能做参考，权威来自服务端解析；③G-09 `POST /dsh/tasks` 和 design-handoff L230 要标为 SUPERSEDED；路径前缀问题（OQ-PD-DLV-16）一起收口 | attestation 是会话启动的门禁输入之一，换了路径不能绕过门禁 | ready-evidence-schema.md L124–127；architecture-design-package.md L325；usage-grant-contract.md G-09 L224；design-handoff.md L230；pd-deliv/open-questions.md L31 |

## G. 其他产品决策

| 条目 | 结论 | 建议 | 理由 | 依据 |
|---|---|---|---|---|
| G1 控制台手动触发 | 无意见 | — | — | — |
| G2 P0 优先级准入 | 无意见 | — | — | — |
| G3 重试/死信重放/取消排队归 AUTO | 同意 | 补充：①每次重试或"换资源"都要重新过 FLT 候选判定，原因码用 `CAND_*`，不能复用首次结果；②**池状态对排队项的影响**由 FLT 定义语义、AUTO 执行：PAUSED/DRAINING 时排队项保持 QUEUED、不派往该池，超过 TTL 返回 REJECTED（不静默丢弃）；CLOSED 时排队项显式 CANCELLED/REJECTED 并附原因码。目前 PAUSED 和 DRAINING 的语义重叠，排队项处理也没定义 | 池状态机里排队任务的语义是空白（FLT 评审 B5、OQ-FLT-03） | execution-pool-and-dsh-registration.md L67；scheduling-and-capacity.md L85、L173、L189–197；joint-check §5.3 L779–803；pd-flt/open-questions.md OQ-FLT-03 L17 |
| G4 AUTO 值班人员/权限 | 同意 | 一并明确：池的暂停/排空/关闭/恢复由**平台运维**持有（写权限 `mkt.pool.manage`），AUTO 值班只读，如需处置走申请。引用时写 FLT-D3，避免和 Decision Log 的 D3 撞号 | FLT-D3 已定"配置=平台运维，调度=AUTO 值班" | OQ-closure §7 D3 L126；joint-check §6.1 L959 |
| G5 Event 能力裁剪、业务负责人字段 | 无意见 | — | — | — |
| G6 不设"成功"标签 | 无意见 | — | — | — |

## FLT 视角建议补充的拍板项

1. **FLT 决策重编号并入 Decision Log**：OQ-closure §7 的 D1–D5 是 li 确认的（2026-11-12），改编为 **FLT-D1～FLT-D5** 补入 Decision Log，避免和阶段一 D1–D5（decision-log.md §A L12–16）撞号。D5（池成员动态派生、不物化）对应删除 `market_pool_member`。依据：OQ-closure §7.1 L131–143；joint-check §5.2 L738–739。
2. **池归属**：即上文 A7。
3. **证明过期语义（三分）**：池关闭只停止派发、不终止任务；资源吊销或安全失败按 M-07 立即终止；**证明到期不算撤权**，不再派新任务，运行中任务按 Lease TTL fail-closed，跑到 Lease 到期或安全点为止，高风险工具按 OQ-38 立即拒绝。复证失败要分开处理：验签失败（`SHR_ATTESTATION_INVALID`）按安全失败，网络不可达按到期。需同步修改 immediate-termination.md §2 L31（现在把"attestation 过期"列为立即终止），使之与 execution-pool-and-dsh-registration.md §8 L229（"运行中会话按 TTL fail-closed"）和 OQ-38 批准项（OQ-closure L49）一致。TTL 12h、心跳 15s/3× 等数值仍是建议值，未实测。
4. **信任根归属**：节点 mTLS CA 和节点身份密钥由谁签发、轮换、吊销，目前没有 owner。SEC 的 5 类 purpose 是 Release/Manifest/Lease/ToolGrant/Ready，不含节点身份；`sec_trust_anchor` 已列入 M9。建议定为 **SEC 持有信任锚和节点身份 purpose，FLT 消费**；资源批量吊销是否走二次审批，参照 OQ-SEC-05/08。依据：pd-sec/02-wireframe.md L183；joint-check §3.3 L499；OQ-closure §2 #2、#7 L45、L50，§6 #4 L117；execution-pool-and-dsh-registration.md L241。
5. （附带，属"用户可直接处理"）池/资源的 Action 命名（目前是 `mkt.pool.*`、`mkt.resource.*`）在统一命名空间时按"每对象一个权威"一起定，并与 C-01 已批注册保持一致（decision-log.md §H L95）。
