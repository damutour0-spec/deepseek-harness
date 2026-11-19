# 功能点清单（按「资源 / 证明 / 池 / 门禁」四组展开）— FLT 模块

- 文档状态：`proposed`（设计基线未冻结；定位决策 D1–D5 已由 Lead 于 2026-11-12 确认，仍待 Human 三评审点与基线冻结）
- 上游：[integration-context.md](./integration-context.md)（系统位置/集成/流程）、[ui-state-matrix.md](./ui-state-matrix.md)、[design-handoff.md](./design-handoff.md)
- 口径：页面级功能点 = 一个可独立验收的界面能力；`MVP` = 一期必须，`P1` = 可随后补齐
- 数量：4 组 / 10 个产品页面 / **68 个功能点**（资源 20 + 证明 15 + 池 21 + 门禁 8 + 跨组 4）

> **2026-11-12 返工口径（B4 / D5 / P06 / P0-7 / A1-A2-A4）**：本文部分行已按返工更新；若行内描述与 §0.1 冲突，**以 §0.1 为准**。
> 依据：[adopted-decisions.md](../decisions/adopted-decisions.md)、[flt-rework-task.md](./flt-rework-task.md)、[capacity-metric-definition.md](../architect/contract-rework/b4-b7-b8/capacity-metric-definition.md)、[d5-pool-candidate-contract.md](../architect/contract-rework/d5-pool-candidate-contract.md)、[flt-read-apis-r09-r21.md](../architect/contract-rework/flt-read-apis-r09-r21.md)。

## 0.1 2026-11-12 返工落地（本轮新增/修正）

| 项 | 返工要求 | 落地到功能点 | 状态 |
|---|---|---|---|
| **B4 容量指标** | 池页主数字改 `dispatchableNow`；「成员可供」降级为「**成员理论槽位（共享）**」；P09 增加去重全局容量摘要 | FP-POOL-01/02/03/06/07/10/13/15/19/20、FP-ATT-12；P01/P02/P04/P09 已改原型/截图 | 已落地（设计） |
| **D5 派生 + 码分离** | 成员动态派生、不物化；`member`/`eligible` 分层；候选 `CAND_*` 与门禁 `SHR_*` 分离；匹配池反查 | FP-POOL-13/14/15/18、FP-RES-09；P03 改 member/eligible 双列与 CAND_* | 已落地（设计） |
| **P06 合规** | 合规 informational 标注，不升硬门禁（H-F） | FP-ATT-03；P06 合规 Tab/资源头标“informational” | 已落地（设计） |
| **P0-7 切片** | MVP 按 S1b/S2/S5 重排；AC 证据改 **API 级 E2**（UI 截图不作 AC 证据） | §7.1 切片映射；§7 验收证据改写 | 已落地（文档） |
| **A1/A2/A4 深链** | 池定义/配置/候选归 FLT；AUTO-P01~P09 删除、仅保留调度队列/健康；MKT-10 嵌只读调度子区；池只引用 poolId 深链 FLT；MKT 保留发现/上架/申请向导/我的申请 | FP-X-01；P01/P02 页脚/副标题注明“唯一写入口=FLT，AUTO/MKT 深链只读” | 已落地（设计） |
| **二轮 FLT-R1** | B7 三分法：安全失败立即终止；时效过期只阻断新任务 + Lease TTL；S-ATT 拆两类 | FP-ATT-01/02/04/05/07/08、FP-RES-12；P06/P08 已拆 | 已落地（设计） |
| **二轮 FLT-R2** | B8 吊销：202 REQUESTED、`securityIncidentId` 必填、SEC 双人复核/SoD、break-glass+24h；P08 无直接吊销 | FP-ATT-08、FP-ATT-07；P08 吊销申请卡 | 已落地（设计） |
| **二轮 FLT-R3** | P11/N9：PAUSED 冻结排队 TTL、DRAINING/CLOSED 排队项 REJECTED、运行中不终止、不 bump epoch | FP-POOL-10/17、FP-ATT-12；P01/P02/P09 排队列 | 已落地（设计） |
| **二轮 FLT-R4** | A5：心跳 `sessionLeases[]` 只读交叉校验（LEASE_SEQUENCE_MISMATCH），不建 Lease 页 | FP-RES-07；P06 心跳卡 | 已落地（设计） |
| **二轮 FLT-R5** | N4：节点信任根/CA 由 SEC 签发登记，FLT 只消费指纹/验签结果 | FP-RES-06/10、FP-ATT-01；P06/P07 文案 | 已落地（设计） |

> 计数仍为 **68 个功能点**（含 TC-FLT-01/02 与容量约束 3 项）；页面 10 个 + 自检 1 个；截图增至 **26 张**（新增工具事件证据）。

## 0. 已确认的定位决策（D1–D5）与功能点影响

| ID | 决策 | 对功能点的直接影响 |
|---|---|---|
| **D1** | **FLT 拥有池定义/配置**（标签/兼容/容量/候选），AUTO 只做调度使用；池表归 FLT（技术方案 §8 的 MKT 归属将更正） | 池组包含**新建/编辑/暂停/排空/关闭**写操作；AUTO 页面只读池/深链；FLT 不展示调度评分与复核 |
| **D2** | **双入口同页**：运行中心为主，Agent 市场/订阅页深链同页 | 同一 pageId/路由，两个入口不同面包屑来源；订阅页深链 `?poolId=` 定位到池详情 |
| **D3** | **职责分离**：池配置=平台运维；调度=AUTO 值班 | 写按钮按 `mkt.pool.manage` 投影；AUTO 值班对池只读；资源管理=运维/安全 |
| **D4** | 既有 Node/Assignment/TaskRun **复用不重绘**，只扩展入口+深链 | 资源详情/池成员提供“去 Node/Assignment 页”深链；FLT 包不新增运行监控页面 |
| **D5** | **动态派生、不物化成员**；资源吊销/证明过期自动排除；仅调度时点物化派发决策；容量按资源全局并发扣减；池页标注「跨池不可相加」；不提供手工加/移成员 | 池页只展示派生结果与原因码；**资源详情新增「匹配的池」反查**；池列表/详情/健康/候选统一“跨池不可相加”提示；无“移除成员”按钮 |

## 1. 组 A：资源（Resource）

**页面**：FLT-P05 资源列表、FLT-P06 资源详情、FLT-P07 注册向导
**权限**：读 `mkt.resource.read`；注册 `dsh.resource.register`；管理动作 `mkt.resource.manage`
**核心原则**：资源身份 ≠ ready ≠ 可接单；未注册不可见（AC-1 的列表面）。

| FP ID | 页面 | 功能点 | 操作 | 关键字段/数据 | API（建议） | 状态 | 验收 | 优先级 |
|---|---|---|---|---|---|---|---|---|
| FP-RES-01 | P05 | 资源列表读取与筛选（租户/注册状态/证明/健康/关键字，分页） | 筛选、刷新、分页 | `resourceId, displayName, tenantId, registrationStatus, runtime{version,capabilities}, attestation{expiresAt}, health, capacity{active,max}, acceptNewTasks, lastSeen` | `GET /api/v1/market/dsh/resources`（**GAP**） | N/E/L/X/D/S/U | AC-3 支撑（资源维度） | MVP |
| FP-RES-02 | P05 | 四类统计与异常筛选 | 点击统计块筛选 | 可见数/门禁可用/临期过期/不可达 drift | 同上聚合 | N/L/S/U | AC-1/AC-2 支撑 | MVP |
| FP-RES-03 | P05 | 行状态三重编码与详情下钻 | 点击行 | 注册 pill + 证明剩余 + 健康 pill + 接单 | 路由 | 全部 | — | MVP |
| FP-RES-04 | P05 | 未注册/无可见资源空态（S-REG） | 查看解释、去注册 | 空列表语义、不显示隐藏计数 | 同上 | E/D | AC-1 | MVP |
| FP-RES-05 | P05 | 注册入口与权限禁用 | 点击/禁用 | `dsh.resource.register` 投影 | 路由 P07 | D | — | MVP |
| FP-RES-06 | P06 | 身份与租户绑定展示 | 只读 | `resourceId, tenantId, nodeId, runtimeInstanceId, tenantBinding, certFingerprint, nodeKeyId, enrolledAt` | `GET /market/dsh/resources/{id}`（**GAP**） | N/S/U | REQ-FLT-001 | MVP |
| FP-RES-07 | P06 | 容量/心跳/drift 与新鲜度；**心跳 `sessionLeases[]` 只读交叉校验** | 只读刷新 | `capacity{max,active,sessionReserved,freeGlobal}, lastSeen, drift, asOf, sessionLeases[]{leaseId,sequence}`；不一致告警 `LEASE_SEQUENCE_MISMATCH` | R-03/R-10（A5） | N/S/U | REQ-FLT-004 / A5 | MVP |
| FP-RES-08 | P06 | Assignment 与接单条件 | 只读、深链 Assignment 页 | `assignments[]{id,state,acceptNewTasks,observedAcceptNewTasks}` | `GET /runtime-assignments`（复用 EXTEND） | N/S/U | ADR-0005 / AC-3 | MVP |
| FP-RES-09 | P06 | **匹配的池反查（动态派生）** | 查看/点击进入候选 | `matchedPools[]{poolId,displayName,status,tags}`；不物化 | `GET /market/dsh/resources/{id}/matched-pools`（**GAP**） | N/E/U（无匹配时解释） | D5 / EP-INV-01 | MVP |
| FP-RES-10 | P06 | 门禁判定 5 项展示 | 只读 | mTLS/resourceId/REGISTERED/attestation/tenant 逐项结果 | 详情聚合 | S/U（失败项红） | AC-2 | MVP |
| FP-RES-11 | P06 | 操作入口（复证/轮换/暂停/吊销）按状态与权限 | 点击→确认/跳转 | 见证明组动作表 | 见证明组 | D / 状态禁用 | AC-2 | MVP |
| FP-RES-12 | P06 | 状态横幅（正常/临期/过期/不可达/暂停/吊销/待证明） | 只读 | 状态、原因、恢复动作 | 详情聚合 | 全部异常态 | AC-2 | MVP |
| FP-RES-13 | P06 | 历史实例（无 DSHResource）标记 | 只读筛选 | `legacyInstance=true` 标记（OQ-31 additive） | 列表 EXTEND | S/U | OQ-31 | P1 |
| FP-RES-14 | P07 | 创建 enrollment token（租户/节点/TTL/一次性） | 表单提交 | `tenantId,nodeId,expiresAt,oneTime` | `POST /api/v1/enrollment-tokens`（复用） | N/L/X/D | REQ-FLT-001 | MVP |
| FP-RES-15 | P07 | 挑战获取与 Ed25519 签名验证 | 获取 challenge、提交签名 | `challenge,nodePublicKey,signature,nodeKeyId` | R-01/R-02 | L/X（401/403） | REQ-FLT-001/002 | MVP |
| FP-RES-16 | P07 | 资源声明（instance/名称/版本/标签/能力） | 表单 | `runtimeInstanceId,displayName,runtime,tags,capabilities` | R-01 | N/X（409） | REQ-FLT-001 | MVP |
| FP-RES-17 | P07 | 校验清单（7 项）与注册结果 | 只读结果 | 证书/token/tenant/签名/标签/兼容/resourceId 唯一 | R-01 响应 | N/X/D | AC-2 支撑 | MVP |
| FP-RES-18 | P06 | **工具事件实时上报与落盘（TC-FLT-01）**：最后工具状态 NOT_INVOKED / INVOKED_RESULT_UNKNOWN / COMPLETED/FAILED；强杀后可见 | 只读事件、上报（节点） | `eventId,toolCallId,tool,phase,resultCode,sequence,prevEventHash,reportedVia` | `POST/GET /resources/{id}/tool-events`（**GAP**） | N/S/U | TC-FLT-01 / T-2/T-3 | MVP |
| FP-RES-19 | P06 | **取消/终止请求服务身份（TC-FLT-02）**：USER/service.sec/service.flt；原因仅 MANUAL/SAFETY_POLICY；审计发起人+原因 | 只读请求、发起取消（用户/服务） | `requestId,requestedBy{type,id},reason,via,outcome` | `POST /task-runs/{id}/cancel` 扩展（**GAP**）+ 查询 | N/S/U | TC-FLT-02 / D2 | MVP |
| FP-RES-20 | P06 | **节点容量约束（T-1）**：300MB/任务、节点上限 16（≈4.8GB）；slots=min(配置,节点上限,可用内存/300) | 只读 | `nodeCapacity{budgetMB,perTaskMB,maxConcurrent,usedMB}`；`CAND_NODE_MEMORY_INSUFFICIENT` | R-10/R-18（**EXTEND**） | N/S/U | T-1 / B4 | MVP |

**资源组动作 → API/权限/幂等/审计**

| 动作 | API | 权限 | 幂等 | 审计 |
|---|---|---|---|---|
| 创建 token | `POST /enrollment-tokens` | `dsh.resource.register` | token 一次性 | `ENROLLMENT_TOKEN_CREATED` |
| 资源注册 | `POST /market/dsh/resources/register`（R-01） | `dsh.resource.register` | 幂等键 + nonce 防重放 | `RESOURCE_REGISTERED` |
| 复证 | `POST /resources/{id}/attest`（R-02） | `dsh.resource.attest` | 幂等键 + nonce | `RESOURCE_ATTESTED` |
| 轮换密钥 | `POST /resources/{id}/rotate-key`（**GAP**） | `mkt.resource.manage` | 幂等键 | `RESOURCE_KEY_ROTATED` |
| 暂停 | `POST /resources/{id}/suspend`（R-05） | `mkt.resource.suspend` | 状态机幂等 | `RESOURCE_SUSPENDED` |
| 发起吊销请求 | `POST /resources/{id}/revoke`（R-05，**202 REQUESTED**） | `mkt.resource.revoke.request`（审批 `sec.resource.revoke.approve`） | 幂等键 + payloadHash | `RESOURCE_REVOKE_REQUESTED` |

## 2. 组 B：证明与健康（Attestation & Health）

**页面**：FLT-P06 证明 Tab、FLT-P08 生命周期、FLT-P09 健康
**权限**：读 `mkt.resource.read`；复证 `dsh.resource.attest`；轮换 `mkt.resource.manage`；暂停 `mkt.resource.suspend`；发起吊销 `mkt.resource.revoke.request`（审批 `sec.resource.revoke.approve`）
**核心原则**：证明是 TTL 证据；失败不延长；健康四条事实分开。

| FP ID | 页面 | 功能点 | 操作 | 关键字段/数据 | API（建议） | 状态 | 验收 | 优先级 |
|---|---|---|---|---|---|---|---|---|
| FP-ATT-01 | P06 | 证明证据卡（digest/challenge/最近复证/有效期） | 只读 | `attestationDigest, attestedAt, expiresAt, challenge` | R-04 `GET .../attestation` | N/S/U | AC-2 | MVP |
| FP-ATT-02 | P06/P08 | 复证历史（成功/失败，失败不延长） | 只读 | `history[]{at,result,digest,challenge,note}` | R-04 | N/S | AC-2 | MVP |
| FP-ATT-03 | P06 | 合规声明（informational，**H-F 采纳不升硬门禁**） | 只读 | `complianceClaims[]{claim,value,source,evidenceDigest}`；页头/ Tab 标 `informational` | R-04 | N/S | H-F / ADR-10 | MVP |
| FP-ATT-04 | P08 | 复证策略与当前状态（TTL/最近/下次/心跳） | 只读 | `ttlMs,lastAttestedAt,nextDueAt,lastSeen` | R-04 | N/S | AC-2 | MVP |
| FP-ATT-05 | P08 | 立即复证（演示/真实）与回执 | 提交→刷新 | challenge/signature/结果 | R-02 | L/X（401/403） | AC-2 | MVP |
| FP-ATT-06 | P08 | 轮换节点密钥（过渡期/旧钥失效） | 确认→提交 | `newNodePublicKey,gracePeriod` | `POST .../rotate-key`（**GAP**） | C（已轮换） | REQ-FLT-002 | P1 |
| FP-ATT-07 | P08 | 暂停资源（`reasonClass=MAINTENANCE|SECURITY`；安全类必填事件号） | 确认→提交 | `reason,reasonClass,securityIncidentId?` | R-05 suspend | C/D | B7/B8 | MVP |
| FP-ATT-08 | P08 | **发起吊销请求（202 REQUESTED）**：事件号必填、SEC 双人复核/SoD、break-glass+24h；不直接改状态 | 二次确认→提交→等待审批 | `reason,reasonClass,securityIncidentId,breakGlass,expectedRevision`；审批状态 REQUESTED/APPROVED/REJECTED/EXPIRED/CANCELLED/EXECUTING/DONE/FAILED | R-05 revoke（202）+ SEC decide | C/D | B8 / S-C/S-D/S-E | MVP |
| FP-ATT-09 | P08 | 生命周期时间线（ENROLLED→REGISTERED→复证→到期） | 只读 | 事件+时间+digest | R-04 | N/S | — | P1 |
| FP-ATT-10 | P08 | 级联影响清单（市场/池/Lease/ToolGrant/运行中） | 只读 | 影响项静态规则 | — | — | ADR-14 | MVP |
| FP-ATT-11 | P09 | 四条事实统计（注册/门禁可用/临期过期/不可达 drift） | 只读 | 聚合计数 | `GET /market/fleet/health`（**GAP**） | N/L/S/U | AC-1/AC-2 支撑 | MVP |
| FP-ATT-12 | P09 | **L3 去重全局容量摘要**（fleetSlots/fleetRunning/fleetFree/sessionReserved）+ 池容量/排队表 + 「跨池不可相加」 | 只读 | `fleet{slots,running,free,sessionReserved}`；`pools[]{dispatchableNow,queueDepth,...}`；不提供全池相加 | R-18 + S-04 | N/S/U | AC-3 / B4 | MVP |
| FP-ATT-13 | P09 | 资源健康明细（注册/证明/健康/最后心跳） | 点击下钻 | `resourceId,status,attestation,health,lastSeen` | 同上 | N/S/U | AC-2 | MVP |
| FP-ATT-14 | P09 | 活跃告警（严重度排序/处置建议/下钻） | 点击 | `severity,reason,at,actionHint` | 同上 | N/S/U | PR-29 | MVP |
| FP-ATT-15 | P09 | 无容量状态（EVT_NO_CAPACITY/排队/TTL） | 只读 | `queueDepth,queueTtlMs` | 同上 | C | AC-3 / PR-29 | MVP |

**证明组动作 → API/权限/幂等/审计**：复证/轮换/暂停/吊销同资源组动作表；暂停/吊销必须级联 `accept_new_tasks=false`、池排除、Lease/ToolGrant 失效、运行中按安全点终止（ADR-14）。

## 3. 组 C：执行池（Pool）

**页面**：FLT-P01 列表、FLT-P02 详情、FLT-P03 候选匹配、FLT-P04 新建/编辑
**权限**：读 `mkt.pool.read`；写 `mkt.pool.manage`（平台运维；AUTO 值班只读）
**核心原则**：池是选择器+容量策略；成员**实时派生不物化**；不绑定单客户端；跨池不可相加。

| FP ID | 页面 | 功能点 | 操作 | 关键字段/数据 | API（建议） | 状态 | 验收 | 优先级 |
|---|---|---|---|---|---|---|---|---|
| FP-POOL-01 | P01 | 池列表读取与状态筛选 | 筛选/刷新/分页 | `poolId,displayName,tenantId,tags,status,members{total,eligible},capacity{maxConcurrentRuns,dispatchableNow},queueDepth,revision` | R-06 | N/E/L/X/D/S/U | AC-3 | MVP |
| FP-POOL-02 | P01 | 池统计（池数/成员/可派发/告警） | 只读 | 聚合；**逐池 dispatchableNow 不合计** | R-06 + S-04 | N | AC-3 / B4 | MVP |
| FP-POOL-03 | P01 | 容量/排队/成员/健康列 + **跨池不可相加提示** | 只读 | `dispatchableNow / logicalMax`、`memberCount/eligibleCount`、`queueDepth`、**成员理论槽位（共享）**、asOf | R-06 + S-04 | N/S/U | AC-3 / B4 | MVP |
| FP-POOL-04 | P01 | 新建入口（权限禁用+原因） | 点击 | `mkt.pool.manage` | 路由 P04 | D | D1/D3 | MVP |
| FP-POOL-05 | P01 | 空/加载/错误/403/stale/UNKNOWN | 重试/清筛选 | 错误码/requestId | R-06 | 全部 | AC-3 | MVP |
| FP-POOL-06 | P02 | 池概览（状态/revision/容量/成员/兼容/策略） | 只读 | `capacity{maxConcurrentRuns,dispatchableNow,theoreticalSlots}`、`members{total,eligible}`、`load{activeRuns,queueDepth}` | R-13 | N/E/L/X/D/S/U | AC-3 | MVP |
| FP-POOL-07 | P02 | 容量与负载卡（dispatchableNow / 逻辑上限 / 成员理论槽位（共享） / 排队 / 预留 / headroom） | 只读 | `capacity,load,reserved`；公式与 asOf | R-13 + S-04 | N/S/U | AC-3 / B4 | MVP |
| FP-POOL-08 | P02 | 成员摘要（动态派生，不物化） | 点击进候选 | `members[]{resourceId,name,health,attestation,capacity}` | 派生查询 | N/S/U | D5 | MVP |
| FP-POOL-09 | P02 | Tab：概览/成员与候选/容量策略/审计 | 切换 | 各 Tab 读模型 | 复用详情 | N | — | P1 |
| FP-POOL-10 | P02 | 池状态动作（暂停/恢复/排空/关闭）**+ P11 排队项语义** | 二次确认→提交 | `status,reason,revision`；PAUSED 冻结 TTL；DRAINING/CLOSED 排队 REJECTED；运行中不终止、不 bump epoch | R-16 | C/D | D1 / P11 | MVP |
| FP-POOL-11 | P02 | 池审计时间线 | 只读 | 池事件+actor+时间 | `GET /pools/{id}/audit`（**GAP**） | N/L/X | EP-INV-06 | P1 |
| FP-POOL-12 | P02 | revision 冲突/404/403/错误 | 刷新/重试 | `FLT_POOL_REVISION_CONFLICT` | R-06 | C/D/X | D1 | MVP |
| FP-POOL-13 | P03 | 候选/成员列表（**member 与 eligible 分层**） | 只读/刷新 | `member,eligible,checks[]{code,layer,ok,evaluated},memberExclusionCodes,eligibleExclusionCodes,asOf` | R-14 | N/E/L/X/D/S/U | AC-3 / D5 | MVP |
| FP-POOL-14 | P03 | 过滤：全部 / 仅成员 / 仅可调度 / 成员但不可调度 | 切换 | `filter=all|member|eligible|excluded` | R-14 | E | D5 | MVP |
| FP-POOL-15 | P03 | C1–C9 判定逐条 + `CAND_*` 原因码（与 `SHR_*` 分离） | 只读/下钻 | `checks[]{code,layer,ok,detail,evaluated}`；短路 C1–C6 失败时 C7–C9 未评估 | R-14 | S/U/异常 | AC-3 / D5 | MVP |
| FP-POOL-16 | P03 | 兼容矩阵对照（池要求 vs 资源） | 只读 | `compatibility` 与资源 runtime | 候选 API | — | AC-3 | MVP |
| FP-POOL-17 | P03 | 无候选横幅（EVT_NO_CANDIDATE / EVT_NO_CAPACITY） | 查看/修复指引 | 原因码 | 候选 API | C | PR-29 | MVP |
| FP-POOL-21 | P02/P09 | **池排队项状态文案（P11/N9）**：PAUSED 冻结 TTL / DRAINING、CLOSED REJECTED / EVT_POOL_PAUSED_TIMEOUT | 只读 | `status_reason,ttl_paused_at,pool_state_at_decision` | R-16/R-18 | C | P11 / PR-29 | MVP |
| FP-POOL-18 | P03 | 动态派生说明 + 无手工成员 | 只读文案 | 规则摘要 | — | — | D5 | MVP |
| FP-POOL-19 | P04 | 6 步向导（基本信息/标签租户/兼容/容量/策略/预检） | 上一步/下一步 | 草稿字段；容量步骤含 headroom/预留/队列 TTL；**不填 dispatchableNow** | R-06/R-15 | N/L/X/D/C | D1 | MVP |
| FP-POOL-20 | P04 | 预检 + 告警知悉勾选 + 提交/草稿/编辑（幂等/409）；预检说明 dispatchableNow 创建后计算 | 勾选→提交 | 预检结果、`Idempotency-Key`、`If-Match` | R-06 / R-15 | C/D/X | AC-3 / B4 | MVP |

**池组动作 → API/权限/幂等/审计**

| 动作 | API | 权限 | 幂等 | 审计 |
|---|---|---|---|---|
| 创建池 | `POST /market/pools` | `mkt.pool.manage` | `Idempotency-Key` | `POOL_CREATED` |
| 编辑池 | `PUT /pools/{id}` | `mkt.pool.manage` | `If-Match: revision` | `POOL_UPDATED` |
| 暂停/恢复/排空/关闭 | `POST /pools/{id}/{action}` | `mkt.pool.manage` | 状态机幂等 | `POOL_PAUSED/RESUMED/DRAINING/CLOSED` |
| 候选查询 | `GET /pools/{id}/candidates` | `mkt.pool.read` | 只读 | 无（派生） |

## 4. 组 D：门禁（Gate）

**页面**：FLT-P10 门禁与拒绝审计
**权限**：`mkt.resource.read`（审计读）；导出另需授权（后续）
**核心原则**：未注册不泄露目录（AC-1）；拒绝可解释；审计可追溯。

| FP ID | 页面 | 功能点 | 操作 | 关键字段/数据 | API（建议） | 状态 | 验收 | 优先级 |
|---|---|---|---|---|---|---|---|---|
| FP-GATE-01 | P10 | 门禁判定链 5 步展示 | 只读 | 规则文本 + 判定点 | 静态/契约 | N | AC-1/AC-2 | MVP |
| FP-GATE-02 | P10 | 未注册资源访问市场语义（列表 200 空 / 动作 403） | 只读样例 | `items=[]`、`SHR_RESOURCE_NOT_REGISTERED`、Cat 审计 | R-07 | E | AC-1 | MVP |
| FP-GATE-03 | P10 | 拒绝/允许事件表（筛选/分页） | 筛选/刷新 | `time,resourceId,statusAtTime,action,decision,reasonCode,requestId,auditRef` | `GET /market/dsh/resource-access-events`（**GAP**） | N/E/L/X/D/S/U | AC-1/AC-2 | MVP |
| FP-GATE-04 | P10 | 错误码表（`SHR_*`/`EVT_*`） | 只读 | 错误码+HTTP | 契约 §6 | N | — | MVP |
| FP-GATE-05 | P10 | 禁止的回退路径（匿名/token-only/404 解释/缓存替代 PEP） | 只读 | 规则 | — | — | PR-28 | MVP |
| FP-GATE-06 | P10 | 跨模块边界说明 | 只读 | 模块职责 | — | — | 边界 | P1 |
| FP-GATE-07 | P10 | requestId 复制/审计引用 | 复制 | `requestId,auditRef` | — | N | EP-INV-06 | P1 |
| FP-GATE-08 | P10 | 空/加载/错误/403 状态 | 重试 | 错误码 | 同 API | 全部 | — | MVP |

## 5. 组 X：跨组约束（4 条）

| FP ID | 功能点 | 说明 | 关联决策/验收 |
|---|---|---|---|
| FP-X-01 | **双入口同页（A1/A2/A4）** | 运行中心为主入口；池唯一写入口=FLT P02；AUTO-P01~P09 已删除，仅调度队列/健康深链；MKT-10 订阅页只读调度子区、池只引用 `poolId` 深链 FLT；面包屑按入口来源 | D2 / A1 / A2 / A4 |
| FP-X-02 | **角色能力投影** | 池配置=平台运维可写、AUTO 值班只读；资源管理=运维/安全；审计员全只读；按钮禁用必须给原因 | D3 |
| FP-X-03 | **既有页面复用与深链** | 资源详情→Node/Assignment 页；池成员→Assignment 页；不重绘既有页面 | D4 |
| FP-X-04 | **动态派生与容量口径** | 成员/匹配池实时派生不物化；资源吊销/证明过期自动排除；容量按资源全局并发扣减；池页统一“跨池不可相加” | D5 / EP-INV-01/03/04 |

## 6. 状态覆盖映射（功能点 → 状态）

| 状态 | 覆盖功能点 |
|---|---|
| S-N 正常 | 全部列表/详情 |
| S-E 空 | FP-RES-04、FP-POOL-05/13/17、FP-GATE-08 |
| S-L 加载 | 全部列表/详情/健康 |
| S-X 错误 | FP-RES-01/12、FP-POOL-05/12、FP-GATE-08；401/403/409 各有专属文案 |
| S-D 无权限 | FP-RES-05/11、FP-POOL-04/10/12、FP-ATT-07/08、FP-GATE-08 |
| S-C 冲突 | FP-POOL-10/12/20、FP-ATT-06/08 |
| S-S stale | FP-RES-07、FP-ATT-01/02、FP-POOL-06、FP-ATT-12/13 |
| S-U UNKNOWN | FP-RES-07/09、FP-ATT-12/13、FP-POOL-06/07 |
| S-ATT-SECURITY | FP-ATT-01/02/04/05/07/08、FP-RES-10/12、FP-POOL-15 |
| S-ATT-TIMELINESS | FP-ATT-01/02/04/05/07/08、FP-RES-10/12、FP-POOL-15 |
| S-UNREACH | FP-RES-07/12、FP-ATT-13 |
| S-NOCAP | FP-POOL-08/17、FP-ATT-12/15 |
| S-REG | FP-RES-04、FP-GATE-02 |
| S-DRAIN/PAUSED | FP-POOL-06/10 |

## 7. 验收映射

| 验收/需求 | 功能点 | **API 级 E2 证据（P0-7：UI 截图不作 AC 证据）** |
|---|---|---|
| **AC-1** 未注册资源不返回目录 | FP-RES-04、FP-GATE-02/03、FP-X-04 | `GET /market/dsh/listings` 未注册 → 200 `items=[]`；动作 → 403 `SHR_*`；`resource_access` 审计含 requestId；测试节点 + 测试 CA |
| **AC-2** attestation 过期 fail-closed | FP-RES-10/12、FP-ATT-01/02/04/05/07/08、FP-POOL-15、FP-ATT-13 | 可配置 TTL 使证明过期 → 门禁 403 `SHR_ATTESTATION_EXPIRED`；候选 `CAND_ATTESTATION_EXPIRED`；复证失败不延长（digest/TTL 不变） |
| **AC-3** 池容量/标签可查询 | FP-POOL-01/02/03/06/07/13/15/16/19/20、FP-ATT-12 | `GET /pools/{id}` 返回 `dispatchableNow / memberSlotsTheoretical / member/eligible`；`/candidates` 返回 `CAND_*`；`/fleet/health` 返回去重 `fleet` 且无“全池相加”字段 |
| REQ-FLT-001（token/证书） | FP-RES-14/15/17 | token 一次性/过期；注册挑战签名验签通过；resourceId 绑定 tenant；测试 CA |
| REQ-FLT-002（轮换/吊销/注销） | FP-ATT-06/07/08 | 轮换后旧钥失效；吊销 202/REQUESTED + 双人复核；级联 `accept_new_tasks=false`/Lease 失效 |
| REQ-FLT-003/004（Assignment/Desired-Observed） | FP-RES-08、FP-RES-07 | 构造 Assignment 非 ready → `eligible=false` + `CAND_ASSIGNMENT_NOT_READY`；心跳观测与中心计数交叉校验 |
| M-03 / PR-28（不泄露目录） | FP-RES-04、FP-GATE-02/05 | 未注册列表 200 空、无隐藏计数/404 解释；Cat 审计 |
| M-04 / PR-29（池/标签、无容量不静默） | FP-POOL-13/17、FP-ATT-15 | 无容量 → 排队 + `EVT_NO_CAPACITY` + TTL 拒绝；不静默丢弃 |
| ADR-0005（registered≠ready≠可接单） | FP-RES-08、FP-RES-12 | member/eligible 分层；`eligible=true ⇒ member=true`；容量满时 `member=true, eligible=false` |
| **B4 容量公式** | FP-POOL-03/07、FP-ATT-12 | 构造 `slots/active/sessionReserved`：验证 `freeGlobal` 恒等式；构造两闸取小；跨池去重；UNKNOWN≠0 |
| **B7 过期分类（R1）** | FP-ATT-01/02/04/05/07/08、FP-RES-12 | 构造安全失败（INVALID/吊销）→ 运行中立即终止、revocationEpoch+1；构造时效过期 → 只阻断新任务、运行中保持到 Lease TTL；S-ATT 拆两类 |
| **B8 吊销（R2）** | FP-ATT-08 | `revoke` → 202 REQUESTED 不改状态；缺事件号 → `FLT_SECURITY_INCIDENT_REQUIRED`；同一人 request+approve → `FLT_SOD_VIOLATION`；break-glass 24h 未补 → `BREAK_GLASS_REVIEW_PENDING` |
| **P11 池排队（R3）** | FP-POOL-10/21 | PAUSED 冻结 TTL；DRAINING/CLOSED 排队 REJECTED；运行中不终止、revocationEpoch 不变 |
| **A5 Lease 交叉校验（R4）** | FP-RES-07 | 篡改心跳 sequence → `LEASE_SEQUENCE_MISMATCH` 告警；无 Lease 写操作 |
| **N4 信任根（R5）** | FP-RES-06/10、FP-ATT-01 | FLT 只消费指纹/验签结果；无 CA 私钥/代签 |
| FLT-D1~D5 / A1/A2/A4 | FP-POOL-04/10/19/20、FP-RES-09、FP-POOL-03/07/12、FP-X-01~04 | 池写 API 仅 FLT；AUTO/MKT 深链只读；候选派生无物化；compliance informational（H-F） |

### 7.1 MVP 切片与 P1（P0-7 重排）

| 切片 | 范围（FLT 内） | 功能点 | 验收 |
|---|---|---|---|
| **MVP-S1b** FLT 舰队资源与池基础 | 资源注册/证明/健康（P05/P06/P07/P08）+ 池定义/候选/容量（P01–P04）+ 匹配池反查 | FP-RES/FP-ATT/FP-POOL（不含 P1 项） | API 级 E2；真实 mTLS/验签用测试 CA/节点 |
| **MVP-S2** 资源门禁最小 | DSH 市场门禁消费（FP-GATE-02）、拒绝审计（FP-GATE-03） | FP-GATE-01/02/03/04/05/08 + FP-X-04 | AC-1 API E2（列表空/动作 403） |
| **MVP-S5** Event 订阅（池引用） | 池状态/容量/候选只读供订阅引用；池写入口仍在 FLT | FP-POOL-03/06/07/10/12、FP-ATT-12/15 | AC-3 API E2；池状态动作审计 |
| **P1** | 轮换密钥 UI、池审计时间线、历史实例标记、门禁导出/保留策略、AUTO 调度队列只读深链 | FP-ATT-06、FP-POOL-09/11、FP-RES-13、FP-GATE-07 | 不进入本期 AC；单独 Task Order |

> AC 证据统一为 **API 级 E2**（测试 CA + 测试节点 + 可配置 TTL），截图只用于设计评审，不作为 AC-1/2/3 证据。B7 过期语义（安全失败立即终止 / 时效过期走 Lease TTL）尚未合并进本清单，待 Architect 契约修订后补测例。

## 8. 剩余开放问题（D1–D5 之外）

| ID | 问题 | 决策人 | 影响功能点 |
|---|---|---|---|
| OQ-FLT-08 | 读取 API 缺口：R-09～R-21 已在契约中定义（资源列表/详情、池详情/候选、matched-pools、fleet health、门禁事件） | Architect | FP-RES-01/06/09、FP-POOL-06/13、FP-ATT-11/12、FP-GATE-03 | **建议关闭（待契约落盘）** |
| OQ-FLT-02 | 管理面是否展示 PENDING/SUSPENDED/REVOKED 全量资源（A′ 推荐：本租户全量，REVOKED 收历史） | Human/Manager | FP-RES-01/04、FP-ATT-13 | PARTIAL（A′ 待 Human 最终确认） |
| OQ-FLT-03 | DRAINING 期间运行中任务语义、排队项、关闭/取消排空 | Architect/AUTO + SEC | FP-POOL-10/21 | **CLOSED（P11/N9 已定；PD 侧已落地）** |
| OQ-FLT-05 | 心跳/临期/STALE 阈值（15s、3×、≤2h、90s 为建议值） | Architect/SEC | FP-RES-07、FP-ATT-04/12/13 | PARTIAL（B4 给建议值，待实测） |
| OQ-FLT-07 | 资源管理权限在运维/安全之间如何切分（配置/调度已按 D3 分离） | SEC | FP-RES-11、FP-ATT-06/07/08 | PARTIAL |
| OQ-FLT-10 | 心跳 v2 字段与兼容（R-03 / §15.1 已定义） | Architect | FP-RES-07、FP-ATT-12/13 | **建议关闭（待契约落盘）** |
| OQ-FLT-11 | 轮换密钥接口与过渡期/吊销级联（R-12 已定义） | Architect | FP-ATT-06 | **建议关闭（待 SEC purpose）** |
| OQ-FLT-12 | `resource_access` 事件字段/保留/导出授权（R-19 已定义字段） | SEC/Architect | FP-GATE-03/07 | PARTIAL（保留期/导出待 SEC） |
| OQ-FLT-13 | 池/资源 revision 与并发冲突语义（R-15/R-16 CAS 已定义） | Architect | FP-POOL-12/20 | **建议关闭（待契约落盘）** |
| OQ-FLT-14 | 合规声明是否升级硬门禁 | SEC + Human | FP-ATT-03 | **CLOSED（H-F：保持 informational，不升硬门禁）** |
| OQ-FLT-15 | Action 注册（`mkt.pool.*`/`mkt.resource.*`/`dsh.resource.*`；S-E 列 7 个） | SEC | FP-X-02 及全部写操作 | PARTIAL（S-E 已列，待注册/PDP 配置） |
| OQ-FLT-17 | 「匹配的池」反查口径 | Architect | FP-RES-09 | **CLOSED（R-11 独立 API，复用派生函数）** |
| OQ-FLT-18 | 容量“全局扣减”展示口径 | Architect | FP-POOL-03/07、FP-ATT-12 | **CLOSED（B4：资源全局并发扣减；池内/全局分层；跨池不可相加）** |
| OQ-31 | 历史 node/instance 无 DSHResource 的展示与迁移 | Manager/SEC | FP-RES-13 | OPEN（additive；P1） |

> 未执行项（`NOT RUN`）见 [open-questions.md §3](./open-questions.md)：后端/API、真实 mTLS/验签、调度器、Human 评审与基线冻结均未执行；本清单只是设计功能点，不是已实现功能。

## 9. 返工交付影响（2026-11-12）

- **原型（B4/D5/P06/A1-A4）**：P01/P02/P04/P09 主数字改 `dispatchableNow`、「成员理论槽位（共享）」、P09 去重全局容量摘要；P03 改 member/eligible 分层 + `CAND_*`；P06 合规标 informational；P01/P02 注明池唯一写入口=FLT、AUTO/MKT 深链只读。
- **截图**：重渲染 01/04/05/06/07/08/09/12/13/14/19/20 + 新增 25（compliance）= **13 张**；总截图 **26 张**（见 [screenshot-evidence](./screenshot-evidence.md)）。
- **Design Handoff**：新增 `matchedPools[]`、`member/eligible`、`checks[]`、`dispatchableNow/memberSlotsTheoretical/fleet L3`、R-09～R-21、`CAND_*`；容量按 B4 公式；池表归 FLT（FLT-D1）。
- **仍未关闭**：B5 池状态机（PD 侧已按 P11 落，AUTO 执行待落）、B8 信任根（SEC 实现/注册）、A′ 管理面可见性最终确认、B2 P07 交互重做；见 [review-agenda](./review-agenda.md) 与 [open-questions](./open-questions.md)。B7 已关闭（PD 侧落地）。
- **状态矩阵**：新增“匹配的池为空/未知”与“跨池容量口径”相关说明。
