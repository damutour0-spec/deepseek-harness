# UI State Matrix — FLT 模块

- 文档状态：`proposed`（待 Human 评审点三）
- 上游：[Functional Spec](../functional-spec.md)（MKT-F22 / PR-29）、[Interaction Spec](../interaction-spec.md)、[Wireframe](./wireframe.md)
- 覆盖要求：正常、空、加载、错误、无权限、冲突、stale、UNKNOWN（BRB §10；EAAGP-HAS §6；REQ-UI-002）
- 状态命名：`S-N` 正常 / `S-E` 空 / `S-L` 加载 / `S-X` 错误 / `S-D` 无权限 / `S-C` 冲突 / `S-S` stale / `S-U` UNKNOWN；FLT 专有：`S-ATT-SECURITY`、`S-ATT-TIMELINESS`、`S-REVOKE-REQUEST`、`S-LEASE-MISMATCH`、`S-UNREACH`、`S-NOCAP`、`S-REG`、`S-DRAIN`、`S-PAUSED`
- 原型验证：`?scenario=normal|empty|loading|error|denied|conflict|stale|unknown|nocapacity`，或页面右下角「状态模拟」。

## 1. 状态的统一表达规则

| 状态 | 视觉 | 文案要求 | 允许的操作 | 禁止的表现 |
|---|---|---|---|---|
| S-N 正常 | 白底卡片/表格 + 状态 pill | 展示数据时间/新鲜度 | 全部合法操作 | 用占位数据冒充真实；把“注册/兼容”写成“就绪” |
| S-E 空 | 虚线容器 + 图形 + 标题 + 解释 | “没有…/尚未…”+ 原因 + 下一步 | 清空筛选、去注册/新建 | 显示为“0 个”指标；把无权限伪装成空；泄露隐藏数量 |
| S-L 加载 | 骨架屏（统计/表格/证据行） | “读取治理事实…” | 等待、返回 | 显示 0 条或旧值；加载中可提交危险操作 |
| S-X 错误 | 红色/中性错误面板 | 错误码 + 业务解释 + requestId + 重试 | 重试、返回、复制 requestId | 错误伪装为空数据；只给技术堆栈 |
| S-D 无权限 | 403 面板；按钮禁用 + 原因 | 缺少的能力名；不泄露对象名/数量 | 返回、申请授权 | 暴露池/资源数量或名称 |
| S-C 冲突 | 页面内琥珀/红横幅 | 冲突对象、旧/新 revision、是否产生副作用 | 刷新、基于最新 revision 重试 | 静默覆盖；重复提交产生第二次副作用 |
| S-S stale | 琥珀横幅 + `STALE/临期` 标签 | 哪个证据/数据过期、影响什么、如何恢复 | 刷新、复证、按策略阻断 | 继续显示绿色“正常/兼容”；把 stale 当正常 |
| S-U UNKNOWN | 琥珀横幅/卡片 + 问号/警告 | 缺少哪类回执、最后观测时间、对账方式 | 只读刷新/对账 | 显示绿色成功/ready；把未知当 0 |
| S-ATT-SECURITY | 红色横幅 + `SECURITY_FAILURE` pill | 安全失败类型、`revocationEpoch+1`、**运行中立即终止**（安全点）、不可自动恢复 | 查看证据、重新注册/人工解除 | 只阻断新任务；显示为时效过期；显示“可恢复” |
| S-ATT-TIMELINESS | 琥珀/红横幅 + `TIMELINESS_EXPIRY` pill | TTL 到期/离线/抖动：**只阻断新任务**、不主动终止、按 Lease TTL 300s 到期 fail-closed | 复证（成功自动恢复）、查看 Lease | 立即终止运行中；bump `revocationEpoch`；显示“已吊销” |
| S-REVOKE-REQUEST | 琥珀横幅 + `REQUESTED` pill | 202、`securityIncidentId`、申请人 ≠ 审批人（SoD）、请求 TTL 15min、break-glass 24h 补复核 | 查看请求/取消、等待 SEC 审批 | 资源立即 REVOKED；跳过事件号；同一人审批 |
| S-LEASE-MISMATCH | 琥珀告警（不阻断运行） | 心跳 `sessionLeases[]` 的 `(leaseId,sequence)` 与 DELIV 记录不一致 → `LEASE_SEQUENCE_MISMATCH`；FLT 只告警不改 Lease | 对账、查看 DELIV 记录 | 由 FLT 改 Lease/判授权；建 Lease 页面 |
| S-UNREACH | 红色健康 pill + 琥珀横幅 | 最后心跳、阈值、容量为最后已知值 | 刷新、排查节点 | 把容量当 0；继续接单 |
| S-NOCAP | 红色横幅 + 排队位次 | `EVT_NO_CAPACITY`、TTL、拒绝语义 | 查看容量/调整策略 | 静默丢弃；伪造调度成功 |
| S-REG | 资源页空态 + 门禁页样例 | 未注册不可见、不泄露目录、注册指引 | 注册、刷新 | 返回部分目录；用 404 解释 |
| S-DRAIN | 蓝色 `DRAINING 排空中` pill | 拒绝新任务、等待运行中完成 | 查看证据、等待 | 继续接新任务；显示为 ACTIVE |

> 状态必须“文本 + 颜色 + 图标/符号”三重表达（REQ-UI-006）。

## 2. 总矩阵（页面 × 状态）

图例：`N` 正常 · `E` 空 · `L` 加载 · `X` 错误 · `D` 无权限 · `C` 冲突 · `S` stale · `U` UNKNOWN · `—` 不适用（附原因）

| 页面 | N | E | L | X | D | C | S | U |
|---|---|---|---|---|---|---|---|---|
| FLT-P01 执行池列表 | 统计+池表 | 还没有执行池 + 新建/去资源 | 4 统计骨架 + 表骨架 | `FLT_POOL_LIST_UNAVAILABLE` + requestId | 403 `mkt.pool.read` | revision 冲突横幅 + 行标 | 成员健康过期：容量为最后已知值 | 该池容量/排队 `UNKNOWN` |
| FLT-P02 执行池详情 | 容量/成员/兼容/状态 | 池不存在 → 统一 404 | 卡片骨架 | 详情读取失败 + 重试 | 403 `mkt.pool.read` | `FLT_POOL_REVISION_CONFLICT`（409） | 成员心跳/证明过期，容量 stale | 容量/负载 UNKNOWN |
| FLT-P03 池成员与候选 | 候选表 + 矩阵 | 无候选（`EVT_NO_CANDIDATE`）或筛选为空 | 表骨架 | 候选读取失败 | 403 `mkt.pool.read` | 池 revision 变化，候选集已变 | 成员证明临期 | 资源心跳未知，健康 UNKNOWN |
| FLT-P04 池新建/编辑 | 6 步表单 | 无合格来源/标签不在允许集合 | 预检骨架 | 保存/提交失败 | 403 `mkt.pool.manage` | 保存 revision CAS 409 | 成员证明临期（预检告警） | 容量/候选状态未知 |
| FLT-P05 DSH 资源列表 | 统计 + 资源表 | 当前租户无可见资源（S-REG） | 骨架 | `FLT_RESOURCE_LIST_UNAVAILABLE` | 403 `mkt.resource.read` | 资源 revision 与缓存不一致 | 证明临期/过期标签 | 心跳/容量 UNKNOWN |
| FLT-P06 DSH 资源详情 | 门禁 5 项 + 证据 | 资源不存在 → 统一 404 | 卡片骨架 | 详情/证明读取失败 | 403 `mkt.resource.read` | 证明 revision 变化（需刷新） | 证明临期/过期横幅（**S-ATT-SECURITY / S-ATT-TIMELINESS**） | 心跳丢失：UNREACHABLE，容量最后已知 |
| FLT-P07 资源注册 | 4 步向导 | 无可用 enrollment token | 挑战/校验中 | `SHR_TOKEN_INVALID` / `SHR_CHALLENGE_EXPIRED` 401 | 403 `dsh.resource.register` | `SHR_RESOURCE_CONFLICT` 409 | 已有证书临期（需续证） | 注册结果未知（按幂等键查询） |
| FLT-P08 生命周期 | 复证/密钥/吊销申请/危险区 | 无复证历史/无吊销申请 | 复证中 | 复证/吊销请求失败 | 403 `mkt.resource.suspend` / `mkt.resource.revoke.request` | 吊销 CAS/已吊销 409 | 证明临期提示 | 复证/审批回执未知；`REQUESTED` 不走终态 |
| FLT-P09 舰队健康 | 统计 + 池容量 + 告警 | 无资源/无池 | 骨架 | `FLT_FLEET_HEALTH_UNAVAILABLE` | 403 `mkt.resource.read` | 指标与详情不一致（需刷新） | 指标 STALE | 部分指标 UNKNOWN |
| FLT-P10 门禁与拒绝审计 | 门禁链 + 事件表 | 近期无拒绝事件 | 表骨架 | `FLT_GATE_AUDIT_UNAVAILABLE` | 403 `mkt.resource.read` | 审计事件延迟/断链告警 | 事件回填延迟 | 导出/对账状态未知 |

## 3. FLT 专有状态明细

| 状态 | 触发 | 界面表现 | 允许操作 | 禁止 |
|---|---|---|---|---|
| S-ATT-SECURITY | 安全失败（INVALID/吊销/手动/越权/密钥退役） | 红色横幅 + `SECURITY_FAILURE`；门禁 403；`revocationEpoch+1`；**运行中立即终止**（安全点） | 查看证据、重新注册/人工解除 | 只阻断新任务；显示可自动恢复 |
| S-ATT-TIMELINESS | 时效过期（TTL/离线/抖动/控制面不可达） | 琥珀/红横幅 + `TIMELINESS_EXPIRY`；只阻断新任务；**不主动终止**；Lease TTL 300s 到期 fail-closed | 复证（成功自动恢复）、查看 Lease | 立即终止运行中；bump epoch；显示“已吊销” |
| S-ATT-EXPIRING | 剩余 ≤2h | 琥珀 `证明临期`；详情提示“到期按时效性处理” | 复证；继续使用（未到期） | 把临期显示为正常绿色 |
| S-UNREACH | `lastSeen > 3×15s` | 红色 `UNREACHABLE`；容量/负载标注最后已知；不接单 | 刷新、排查节点、复证 | 把容量当 0；继续接新任务；伪造心跳 |
| S-NOCAP | `dispatchableNow=0` 且队列 >0 | 池详情红色横幅 + 排队位次；健康页红色容量条 + `容量告警` | 查看、调整策略/标签、扩容（另任务） | 静默丢弃；显示“调度成功” |
| S-REG | 资源 `PENDING` 或未注册 | 资源列表空态/不可见；门禁页 `200 items=[]` + `403` 样例；不显示隐藏数量 | 完成注册/attestation | 返回部分目录；404 解释；显示“暂无数据”掩盖门禁 |
| S-DRAIN | 池 `DRAINING` | 蓝色 pill；无“排空”按钮；**排队项立即 REJECTED(EVT_POOL_DRAINING)**；运行中继续、不终止、不 bump epoch | 查看、等待、恢复 | 继续接新任务；终止运行中；当作 ACTIVE |
| S-PAUSED | 池 `PAUSED` | 琥珀 pill；出现“恢复调度”；**排队项冻结 TTL**，超 maxPauseHoldMs(24h) → REJECTED | 恢复、编辑 | 继续新建任务；把冻结当取消 |
| S-REVOKE-REQUEST | 资源吊销申请 `REQUESTED` | 琥珀横幅 + `REQUESTED`；resource 保持原状态；`securityIncidentId` 必填；申请人≠审批人；请求 TTL 15min；break-glass 24h 补复核 | 查看请求/取消、等待 SEC 审批 | 资源立即 REVOKED；跳过事件号；同一人审批 |
| S-REVOKED | 资源 `REVOKED`（审批通过后） | 红色 pill；门禁全拒绝；吊销原因/事件号可见 | 查看历史证据、重新注册（另资源） | 恢复原 resourceId；显示为暂停；直接由申请人置为 REVOKED |
| S-LEASE-MISMATCH | 心跳 `sessionLeases[]` 与 DELIV 不一致 | 琥珀告警 `LEASE_SEQUENCE_MISMATCH`；不阻断运行、不改 Lease | 对账、查看 DELIV 记录 | FLT 改 Lease/判授权；建 Lease 页面 |
| S-TOOL-NOT-INVOKED | 无该 toolCallId 的 STARTED | 显示“未调用”；可按 AUTO 规则安全重试 | 重试（AUTO 规则）、查看事件 | 显示成功/未知；把无事件当已调用 |
| S-TOOL-UNKNOWN | 有 STARTED、无 FINISHED（强杀/失联/断线） | 显示“已调用·结果未知”；不显示成功、不自动重试；缺口告警 `TOOL_EVENT_GAP` | 恢复重放、RUN 判定 TERMINATED_UNCERTAIN、人工核实 | 假设成功/未调用；自动重试；丢事件不告警 |
| S-TOOL-COMPLETED | FINISHED + resultCode | 显示 SUCCESS/FAILED/TIMEOUT/TERMINATED/DENIED 与结果摘要 | 查看证据/运行详情 | 无 FINISHED 显示成功 |
| S-CANCEL-FORBIDDEN | 服务身份/原因不合规（TC-FLT-02） | 400 `TERMINATION_REASON_NOT_ALLOWED` / 403 `CANCEL_FORBIDDEN`；审计拒绝 | 人工 MANUAL/SAFETY_POLICY；SEC/FLT 仅 SAFETY_POLICY | 允许匿名/自报服务身份；服务身份传 MANUAL |
| S-NODE-MEM | 节点内存/并发上限（300MB/任务、16） | 节点容量显示 4.8GB/300MB/16；不足 → `CAND_NODE_MEMORY_INSUFFICIENT`，不派发 | 排队/告警、扩容 | 超卖；显示 0/UNKNOWN 当可用 |
| S-MATCH-EMPTY | 资源不满足任何池选择器 | 资源详情「匹配的池」条显示“未被任何池命中”，给首要原因（标签/证明/健康） | 改标签、修复状态后自动生效 | 手工添加成员；把空匹配显示为错误/0 |
| S-CAP-SCOPE | 资源被多池共享 | 池页容量卡显示 `dispatchableNow` 主数字 + **成员理论槽位（共享）**，固定提示“跨池不可相加；资源槽位全局扣减” | 查看池内与 L3 全局口径 | 把各池数字相加当全局容量；显示为单一绿色总量 |
| S-CAP-UNKNOWN | 容量/心跳缺失（B4） | 池/资源容量显示 `UNKNOWN` 或 `—` + 原因，**不填 0、不默认满容量可用** | 刷新、排查心跳 | 把 UNKNOWN 当 0；继续派发 |
| S-CAP-STALE | `asOf` > 90s（B4） | 标注 `STALE` + 时间；调度时点必须重算 | 刷新/重算 | 用缓存快照派发；显示为 FRESH |
| S-CAND-LAYER | 成员但不可调度（D5） | P03 显示 `member=true, eligible=false` + `CAND_*`（Assignment/容量/合规），不显示为“非成员” | 修复 Assignment/容量 | 把 eligible=false 当 member=false；用 `SHR_*` 作候选原因 |

## 4. 逐类状态的页面细节

### 4.1 S-E 空数据

| 页面 | 空状态文案方向 | 主操作 |
|---|---|---|
| P01 | “还没有执行池…创建前先完成资源注册与 attestation” | 新建执行池 / 查看 DSH 资源 |
| P03 | “没有符合筛选的资源；筛选为空不代表池没有候选” | 查看全部 |
| P05 | “当前租户没有可见的 DSH 资源（不等于不存在）” | 开始注册资源 |
| P10 | “近期没有拒绝事件；不等于门禁关闭” | 刷新 |

**禁止**：把空状态做成“0 个”指标；把无权限伪装成空状态；在 P05 泄露隐藏资源数量。

### 4.2 S-L 加载

- 骨架与最终布局一致（统计块/表格/证据行），避免加载后跳动。
- 加载完成前不可提交；不显示 0 或旧值。
- 超时（建议 15s）→ S-X，重试不产生副作用。

### 4.3 S-X 错误

| 错误码（建议） | 文案方向 |
|---|---|
| `FLT_POOL_LIST_UNAVAILABLE` | 池列表读取失败；不把失败显示为 0 个池 |
| `FLT_POOL_REVISION_CONFLICT`（409） | 池已被他人更新；刷新后基于最新 revision 重试 |
| `FLT_RESOURCE_LIST_UNAVAILABLE` | 资源列表读取失败；不使用缓存资源列表 |
| `FLT_GATE_AUDIT_UNAVAILABLE` | 审计读取失败；显示为失败而非“0 条拒绝” |
| `SHR_CHALLENGE_EXPIRED`（401） | 挑战 nonce 过期/重放；重新获取 challenge |
| `SHR_RESOURCE_CONFLICT`（409） | resourceId 已绑定其他 tenant/node；需人工介入 |
| `SHR_RUNTIME_INCOMPATIBLE`（409） | 运行时不满足池/订阅要求；候选页给出原因 |
| `EVT_NO_CAPACITY`（503/202） | 无容量：排队 + 告警 + TTL 拒绝 |

### 4.4 S-D 无权限

- 整页 403 面板：能力名 + 角色 + requestId；**不渲染**对象数量/名称。
- 按钮级：禁用 + 原因文本（“缺少 mkt.pool.manage”），不依赖 tooltip。
- 详情对象无权限统一走 404（不泄露存在性）——本包页面均为管理面，采用 403 面板；DSH 消费面按 MKT/DELIV 规范。

### 4.5 S-C 冲突

- 池编辑：携带 `If-Match: revision`，服务端 409 时不覆盖，显示旧/新 revision 与刷新动作。
- 资源证明：列表缓存与详情 revision 不一致时提示刷新，不以缓存为准。
- 吊销：已吊销对象再次吊销返回 409，不重复产生副作用。
- 注册：resourceId 已绑定其他 tenant/node → 409 `SHR_RESOURCE_CONFLICT`，需人工。

### 4.6 S-U UNKNOWN

- 心跳缺失/容量未知时显示 `UNKNOWN`，**不显示 0、不显示绿色**。
- 提供“最后观测时间/对账方式”；不自动重试产生副作用。
- 提交结果未知时按幂等键查询，不重复提交。

## 5. 角色 × 页面权限状态

| 页面 | 平台运维 | 安全管理员 | 审计员 | 业务用户 |
|---|---|---|---|---|
| P01–P03 | 正常 | 正常（写按钮禁用+原因） | 正常（只读） | 403 |
| P04 | 正常 | 403 | 403 | 403 |
| P05–P06 | 正常 | 正常 | 正常 | 403 |
| P07 | 正常 | 正常 | 403 | 403 |
| P08 | 正常 | 正常 | 403（可看 P06） | 403 |
| P09–P10 | 正常 | 正常 | 正常 | 403 |

> 前端不推断权限；能力投影由服务端返回，按钮禁用只是展示层兜底。

## 6. 原型截图对应

| 状态 | 截图 |
|---|---|
| S-N 池列表/详情/资源/健康/门禁 | 01、04、10、12、17、19、21 |
| S-E 池/资源 | 02、11 |
| S-L 池 | 03 |
| S-X 错误 | 16（401 挑战）、23（列表读取失败） |
| S-D 无权限 | 22 |
| S-S 证明过期/临期 | 13（过期）、05（成员 stale）、06/07（原因码） |
| S-U UNREACHABLE | 14 |
| S-NOCAP | 20 |
| S-C 预检冲突/告警 | 09（容量告警）；冲突横幅可在原型状态模拟中查看 |
| S-DRAIN | 05 |

## 7. 走查判定

1. 证明过期资源不得出现在池候选、不得接单、不得显示绿色（AC-2）。
2. 未注册资源不得返回任何目录条目；列表空、动作 403，不泄露存在性（AC-1）。
3. 容量/标签/排队必须可查询且区分“逻辑上限/成员可供/排队”（AC-3）。
4. 无容量必须可见（S-NOCAP），不得静默丢弃（PR-29）。
5. 心跳中断与证明过期必须分开表达，不能互相掩盖。
6. 任何页面的错误/空/无权限/UNKNOWN 不得互相伪装。
