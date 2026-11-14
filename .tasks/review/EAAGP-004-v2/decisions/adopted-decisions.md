# 四方调和后的采纳决策（2026-11-12）

- 来源：`decisions/consolidated-summary.md`（RUN/AUTO/MKT/FLT 四方对《需拍板清单》的调和）
- 采纳方式：Manager 按四方「建议拍板版本」落决策；最终 Human 签批以用户确认为准。
- 状态：ADOPTED（Manager），待 Human 签批。

## 1. 直接拍板（13 项，附四方补充）

| 编号 | 采纳决策 |
|---|---|
| **A3** | 市场审计归 SEC，MKT 深链；回写 REQ-MKT-010、MKT-API 19/20；SEC P11 扩到市场事件 |
| **A6** | P18/P19 归 RUN，AUTO 改深链；RUN 接收 AUTO 的调度决策卡、输出投递、复核超时 ESCALATE |
| **B2** | 启动时选岗位、绑定单一岗位；只有一个候选时自动带入；E-01 增加 `orgPositionId`；岗位失效走终止链 |
| **C1** | 接入 `effectiveState`（激活四态）；前端只渲染服务端 effectiveState |
| **C3** | 按终止契约走完整状态链；partial 是标记不是状态；TERMINATED_UNCERTAIN 补进 TaskRun；派发层用 CANCELLED |
| **D1** | SP1 是平台默认**下限**；工具声明更强时以声明为准（OQ-30=A） |
| **D2** | 一期人工终止**不提供选择**；实际 = `max(SP1, 工具声明级别)`；超 grace 自动升级 SP3 + `TERMINATED_UNCERTAIN`；原因只允许 MANUAL / SAFETY_POLICY |
| **E1** | 下架后 ACTIVE 订阅继续，只禁新申请；下架后编辑订阅等同新申请应拒绝；安全吊销不适用；订阅契约补下架规则 |
| **F1** | 列表 200 空、动作 403 `SHR_*`；resourceId 服务端解析；MKT DSH-01 需改 |
| **G1** | 控制台手动触发一期不开放；删除 AUTO-M03 或标二期 |
| **G2** | P0 准入一期不开放；向导不提供 P0、服务端拒绝；关闭 OQ-A04 |
| **G3** | Event 线取消排队/重试/死信重放归 AUTO；一律用订阅当前 ACTIVE revision；每次重试重做候选判定；Action SEC 注册；RUN 只读深链；补偿死信随 OQ-SEC-07；Session 线无重试 |
| **G6** | 不设"成功"标签；筛选至少区分 COMPLETED（未复核）/已复核生效/投递成功/投递失败；系统 IA §10.2 P18 的"成功"删除 |

## 2. 按调和版本拍板（10 项，§3 详解）

| 编号 | 采纳决策（摘要） |
|---|---|
| **A1** | 按 OQ-SEC-02 原文：MKT-05/06/08/11/12 归 SEC；MKT 保留发现、上架编辑、**申请向导（控制台+DSH）**、我的申请、申请方只读详情（审批/撤销深链 SEC） |
| **A2** | 订阅对象/页面归 MKT（MKT-08/09/10）；AUTO 在 MKT-10 嵌入**只读**调度子区（排队/调度决策/配额）；审批参数只读，修改走 MKT 新 revision 重审；运行期只允许 `trigger.enabled` 与暂停/恢复；池只引用 poolId 深链 FLT |
| **A4** | AUTO 只保留**调度队列 + 调度器健康 + G3 操作入口**；调度决策卡嵌入 RUN-02、运行态子区嵌入 MKT-10；**AUTO-P01~P09 删除**（订阅→MKT、池→FLT、P06~P09→RUN），AUTO 只显示池状态徽标深链 |
| **A5** | Lease **页面**归 DELIV（DLV-C04）；RUN 显示只读摘要、FLT 只读校验；修改 baseline-summary §2 与 `mkt.md` L19；T4-RUN/T4-DELIV 写明数据/API 主责；Event TaskRun 是否有 Lease 交 Architect |
| **B1** | 业务用户在 DSH 以本人岗位申请；授权管理员可在控制台代申请但不得审批同一申请；审批归 SEC；**DSH 申请向导与"我的申请"由 MKT 设计实现**；DSH 申请接口执行资源门禁；Grant 绑定岗位不绑定设备 |
| **C2** | 复核闸门 = **副作用/生效前闸门**：PDP 高危 → PEP 在第一个外部副作用调用或输出投递处阻断 → AWAITING_REVIEW → 通过后按 payloadHash 执行；复核前不得有任何外部副作用；不设通用"创建即待复核"；Architect 修订订阅 §6 L232 与调度 §2；无法挂起的工具按 PR-41 逐次审批；占槽位由 Architect 定（AUTO 建议释放+上限） |
| **D3** | 订阅 STOPPED/EXPIRED/撤销时，AWAITING_REVIEW 运行进终止链，终态"终止·未生效"（`SUBSCRIPTION_STOPPED`），副作用不执行、复核任务关闭（不记复核人驳回）、结果只读保留；确需使用由持有效 Grant 用户在 DSH 转会话；**PAUSED 时复核照常**；"异步停用"不作一期默认 |
| **E2** | 采用「**活动修订 + 待审修订并存**」：编辑生成待审修订、活动修订照常运行；通过激活后原子切换、运行中任务不热切换；驳回/过期/激活失败直接丢弃；同一时刻最多一个待审修订；派发记录与 TaskRun 记录 `subscriptionRevision`；Architect 改 AS-INV-03/L193/A-04 的"旧审批失效"；dispatchKey 谱系交 Architect |
| **F2** | 会话启动唯一入口 E-01 `POST /sessions`（路径前缀按 OQ-PD-DLV-16 收口）；G-09 标 SUPERSEDED；E-01/E-03/E-04 执行与 `/dsh/*` 相同资源门禁；E-01 增加 `orgPositionId`；RUN 在同一幂等键下创建/绑定 Task(mode=SESSION) |
| **G5** | Event 适用裁剪：订阅 proposal 增加 `allowedCapabilities ⊆ capabilityManifest` + `capabilityDigest` 纳入 payloadHash、运行期 PEP 校验；主体为 SEC 同步的组织岗位/组织单元（OQ-28），另设**负责人用户**字段（联系/告警/复核 SoD 比较，不作授权主体）；主体岗位失效处理**待 Human 另定**（MKT 建议自动暂停+通知） |

## 3. 采纳的新拍板项（N1~N12）

| # | 采纳 |
|---|---|
| N1 | A7 池归属写入 Decision Log：`execution_pool` 定义/配置归 FLT，AUTO 只调度 |
| N2 | FLT-D1~D5 重编号并补 Decision Log（**已完成**） |
| N3 | 证书/证明过期三分法（池关闭只停派发；吊销/验签失败按 M-07 立即终止；到期走 Lease TTL）交 Architect 修订 L31 后 Human 确认 |
| N4 | 节点信任根归 SEC（OQ-42 扩展）；批量吊销参照 OQ-SEC-05/08 二次审批 |
| N5 | **新开 OQ**：终止宽限 10s / 证据截止 30s（交 Human） |
| N6 | 复核期间是否占槽位/Lease 交 Architect 给方案 |
| N7 | Event TaskRun 是否有 Lease 交 Architect |
| N8 | DSH 本机资源状态/门禁原因页归 FLT；MKT 改 DSH-01（去掉 `X-DSH-Resource-Id` 权威用法） |
| N9 | 池状态对排队项影响：FLT 定义语义、AUTO 执行；超 TTL 返回 REJECTED |
| N10 | 订阅主体岗位失效处理**待 Human 另定** |
| N11 | E2 切换点 dispatchKey 谱系口径交 Architect |
| N12 | 订阅契约补下架规则、能力裁剪字段；"关闭死信"与补偿队列归属（OQ-SEC-07）列入 Architect/SEC 待办 |

## 4. 「可直接处理」三项的风险（不直接改）

| 项 | 结论 |
|---|---|
| Action 命名空间统一 | **不直接改**（涉及 Human 已批 C-01「新增 mkt.*/dsh.*」）；先由 Architect+SEC 定 ReviewTask/TerminationRecord/Compensation/Pool/Resource 权威，再统一命名 |
| OQ 编号冲突 | **不直接改**（Human 按旧号批准；重编号需同步改批准记录）；终止宽限/证据截止**新开 OQ**（N5） |
| 追溯 ID/错误码/截图 | 退回 PD，但 F-B5/F-B6 等语义项待 C3/D2 定后再改；错误码先定权威（`SHR_*`） |

## 5. 需 Architect/SEC/Manager 先行确认（P1~P11）

P1 订阅 §6/调度 §2 复核闸门；P2 AS-INV-03 表述+dispatchKey；P3 证明过期 L31+L229+状态图；P4 Lease 主责+Event Lease；P5 对象权威+Action 命名（需 Human）；P6 新开 OQ + 重编号同步批准记录；P7 节点信任根归 SEC；P8 E-01 路径/门禁/Task 绑定；P9 订阅契约补字段；P10 A7/FLT-D1~D5 入 Log（已完成）；P11 池状态对排队项。

## 6. B8 SEC 决策（**冻结前必须**，2026-11-12 Human 修正）

> 来源：`trust-root-contract.md` 原文 + Human 修正。**S-A～S-F 属「冻结前必须」，不是 P1；S-A、S-C 须冻结前定。**

| # | 决策 |
|---|---|
| **S-A** | **一期平台 CA**（`ENROLLMENT_CA` 为 PLANNED）；**企业 CA 走 import 模式**（二期）。理由：企业 CA 优先需对接每家客户 PKI 与 CRL/OCSP，范围失控，且客户 CRL 挂掉会按 24h fail-closed 拦掉所有新任务。**补规则：每租户同一时间只能有一个生效的 `ENROLLMENT_CA.source`**（同一租户双 CA 同时受信会使攻击面翻倍）。 |
| **S-B** | **M1 集中判定 + 本地快照兜底**：快照只能用于判 **PASS** 且带 **TTL**；吊销靠**广播推送**，不能等快照过期；SEC 不可用时返回 **`UNKNOWN` 按 fail-closed**；SEC 需高可用（否则兜底退化为 M2 的吊销传播窗口）。 |
| **S-C** | **专用 `sec_resource_revocation` 双人复核**（真实理由：**一期改动小**；"避免重开 ADR-15"不算硬理由，因 ADR-15 仍 proposed）。补：**P05 增加资源吊销视图**；**P11 增加 `SECURITY_INCIDENT` 关联链**；注明**二期并入 `approvals`**；**R-05 由 200 改为 202 REQUESTED**（接口契约变更点）。 |
| **S-D** | SEC 生成事件号 `sec-inc-YYYYMMDD-NNNN`（租户内按日递增，唯一键 **`tenantId + id`**）；**保留 `externalIncidentRef`** 对接 SOC；补 **break-glass 快速建号入口**（紧急时也必须带事件号）。 |
| **S-E** | 7 个 Action 列明：`mkt.resource.suspend`、`mkt.resource.revoke.request`、`sec.resource.revoke.approve`、`sec.resource.revoke.breakglass`、`sec.ca.manage`、`mkt.resource.manage`（已有/拆分）、`sec.audit.read`（已有）；**`request` 与 `approve` 不得由同一 Principal 持有**，作为 PDP 配置一并登记。 |
| **S-F** | **策略值**（压测不可测）：证书 **90d** / 轮换 **60d** / overlap **7d**；**新增** 吊销请求 TTL **15min**、break-glass **24h** 复核。**压测可定**：CRL/信任锚同步频率（24h 在 M1+实时广播下可接受；走快照或企业 CA 须缩短或要求 OCSP）。 |

## 7. H-1~H-11 Human 决策（2026-11-12 全部同意）

| # | 决策 |
|---|---|
| **H-1** | **A**：复核期间释放槽位 + Lease + `ReviewHold` |
| **H-2** | **B**：时效性过期不算 M-07「停用」，走 Lease TTL fail-closed |
| **H-3** | **方案 A**：`mkt.*` 保留 + 注册表 `owner`；补偿走 `sec.compensation.approve`；`mkt.revocation.read`→`sec.revocation.read`；一期不拆 `run.review.read` |
| **H-4** | **OQ-50=10s / OQ-51=30s** |
| **H-5** | **C 过渡**：一期只阻断新派发 + 告警，不自动暂停/终止 |
| **H-6** | 保持 **informational**（OQ-FLT-14 不升硬门禁） |
| **H-7** | **允许 break-glass** + 24h 复核（留痕） |
| **H-8** | **① 旧锚窗口 ≤7d**（保留"单 source"理由） |
| **H-9** | **授权 Manager 批量回写**页面 ID 映射并冻结映射表 |
| **H-10** | Manager 加 **ADR-0012 编号勘误注**（不改决策正文） |
| **H-11** | 采用 AUTO 权限草案；池的暂停/排空/关闭由平台运维，AUTO 只读 |
| **H-12** | 每个 TaskRun 一个**独立 DSH 进程**；取消按 SP1→SP2→SP3 升级；**ACP 为备选，一期不采用** |
| **H-13** | 一期复核**只做结果投递闸门**（沿用 C2）；工具调用前复核放**二期**，先实测会话续接 |

## 注（2026-11-14，TC-P1-CLOSE-ARC-01 第三轮）：D2 中 SP3 终态的一期读法

> 只追加，不改写上文任何原行。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8），经 Manager 授权在本文件追加。本文件不是决策日志本身；本注不改决策日志。

- **:17（D2）**原文：「| **D2** | 一期人工终止**不提供选择**；实际 = `max(SP1, 工具声明级别)`；超 grace 自动升级 SP3 + `TERMINATED_UNCERTAIN`；原因只允许 MANUAL / SAFETY_POLICY |」。
- 其中「超 grace 自动升级 SP3 + `TERMINATED_UNCERTAIN`」的终态部分，一期已被 `decision-log-2026-11-13.md:144-148`（§6「SP3 强杀后的终止码：一期沿用 `CANCELLED`」）取代：SP3 强杀路径一期记 `CANCELLED`。「超 grace 自动升级 SP3」本身不变。
- `TERMINATED_UNCERTAIN` 一期只用于 OQ-52 Q4 的节点离线／Lease 到期路径（`decision-log-2026-11-13.md:412-421`，提交 `b7d5de4`；:421「TERMINATED_UNCERTAIN 一期写入（方案 3）」），触发范围待 li 确认。
- D2 其余内容（不提供选择、`max(SP1, 工具声明级别)`、原因只允许 MANUAL / SAFETY_POLICY）不受本注影响。原行不改。

## 更正（2026-11-14，TC-P1-CLOSE-ARC-02）：:106 的「只用于」

> 只追加，不改写上文任何原行。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8）。

- **被更正的行**：:106「`TERMINATED_UNCERTAIN` 一期只用于 OQ-52 Q4 的节点离线／Lease 到期路径（`decision-log-2026-11-13.md:412-421`，提交 `b7d5de4`；:421「TERMINATED_UNCERTAIN 一期写入（方案 3）」），触发范围待 li 确认。」
- **更正**：这句写法超出了 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md:421`。:421 只把 :281「TERMINATED_UNCERTAIN 一期不写入」改为「一期写入（方案 3）」，没有写「只用于」。应读作：`TERMINATED_UNCERTAIN` 一期**至少**用于 OQ-52 方案 3 的节点离线且 Lease 到期路径；一期触发范围待 li 定，包括 30s 证据截止（OQ-51）到期仍未回传这条路径是否也落 `TERMINATED_UNCERTAIN`（`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md:465` B4 为 Manager 裁定，不是 li 确认；验收包 `.tasks/review/EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md:76`、`:153` 待 li 勾选）。依据：`.tasks/review/EAAGP-003/qa-review-report.md:127-131`（§6.2 第 2 条）。
- :105「SP3 强杀路径一期记 `CANCELLED`」引用的是 `decision-log-2026-11-13.md:144-148`，出处正确，不受本更正影响。原行不改。
