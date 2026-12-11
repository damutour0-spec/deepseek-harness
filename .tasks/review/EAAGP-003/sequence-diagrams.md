# EAAGP-003 连续认证、授权、事务与审计时序

- 状态：`proposed`；对象字段以[数据契约](./data-structures.md)为准，Action 与真实路由定位以[权限矩阵](./permission-matrix.md)为准。
- 所有 Principal／ResourceRef／payloadHash 由服务端权威事实生成；外部副作用不在 DB 事务中。

## SEQ-SEC-01 SSO 到 AST 业务事务的连续链路

```mermaid
sequenceDiagram
    autonumber
    actor U as 浏览器用户
    participant BFF as Console BFF
    participant IDP as 企业 SSO（E3 外部）
    participant AUTH as index.ts onRequest
    participant RES as AST ResourceResolver
    participant PDP as Versioned PDP
    participant TX as v1.ts Draft 事务
    participant AUD as AuditEvent／Outbox
    U->>BFF: /auth/wecom/login
    BFF->>BFF: 生成高熵 state／nonce，只存散列＋短时 HttpOnly Cookie
    BFF->>IDP: 重定向认证
    IDP-->>BFF: callback + code + state
    BFF->>BFF: 原子消费 state，再交换 code；失败不建会话
    BFF-->>U: Secure／HttpOnly／SameSite 会话
    U->>AUTH: PATCH /api/v1/asset-drafts/:id + selectedTenant + 参数
    AUTH->>AUTH: Bearer／会话认证；DB 派生 subjectId、tenantIds、角色与版本
    AUTH->>RES: path draftId；不信 body tenant／principal
    RES->>RES: Draft→AssetVersion→Asset 得 tenant／owner／digest
    RES->>PDP: Principal + ast.draft.write + ResourceRef + env + requestHash
    alt 无成员／无 Action／deny／归属或版本不明
        PDP-->>U: 403 ACTION_DENIED／404／503；不进入业务写
        PDP->>AUD: DENY + decisionId + safeReasonCode
    else PERMIT
        PDP-->>TX: Decision + obligations
        TX->>TX: 锁 Draft；复核 tenant、revision、resourceDigest、policyDigest
        TX->>AUD: Draft 更新＋beforeHash／afterHash＋Audit＋Outbox 同事务
        TX-->>U: 更新后的 revision；onSend 只做脱敏
    end
```

列表同样经过 PDP，但 tenant／ABAC／ShareGrant 必须下推 SQL 后再分页。无成员用户进入“待分配”，不自动加入 default。

## SEQ-SEC-02 节点 mTLS 到 Fleet／RUN 执行点

```mermaid
sequenceDiagram
    autonumber
    participant N as Node Agent
    participant TLS as 真实 mTLS
    participant AUTH as fleet-auth.ts
    participant RES as Fleet Resolver
    participant PDP as PDP
    participant H as fleet-v1.ts／events-v1.ts
    participant RUN as TaskRun／Tool PEP
    N->>TLS: 客户端证书＋请求
    TLS-->>AUTH: 仅 socket 派生证书指纹
    AUTH->>AUTH: 指纹=enrolled Node，构造 node Principal／tenant／statusVersion
    AUTH->>RES: instanceId／assignmentId／taskRunId
    RES->>RES: Instance→Node；Assignment→Instance；TaskRun→Assignment
    RES->>PDP: fleet.assignment.sync 或 run.event.append＋自身对象
    alt Node B 冒用 Node A／证书撤销／跨 Assignment
        PDP-->>N: 403／404；追加 DENY，不写业务事件
    else 合法同步
        PDP-->>H: PERMIT；H 复核 Assignment／Artifact／epoch
        H-->>N: DesiredState；Observed 由节点另事件追加
    else 合法工具执行
        H->>RUN: TaskRun＋Assignment＋Artifact＋run.tool.invoke＋payloadHash
        RUN->>RUN: 独立检查 approval／lease；role.execute 不隐含任意工具
    end
```

## SEQ-SEC-03 RBR ApprovalRound 与 SEC ApprovalRequest 一对一

```mermaid
sequenceDiagram
    autonumber
    actor M as Release Manager
    participant API as v1.ts Release API
    participant TX as 同一 DB 事务
    participant SEC as ApprovalRequest
    actor A as Release Approver
    participant X as Rollout PEP
    M->>API: 创建 Release＋round 1（artifact／evaluation／selector／policy）
    API->>TX: 校验 rbr.release.create 与所有 digest
    TX->>TX: 插入 RBR Round；唯一(releaseId,round)、rbrRoundId
    TX->>SEC: 插入一对一 ApprovalRequest；唯一 approvalRequestId、新 nonceHash
    TX->>TX: 写 Audit／Outbox 后提交
    A->>SEC: approve；approverSubjectId 只取 req.auth
    SEC->>TX: 锁 Round＋Request；职责分离、quorum、hash、时效、撤权重检
    TX->>TX: 追加 ApprovalDecision；同步 Round／Request=APPROVED
    M->>API: 修改 targetSelector
    API->>TX: 旧 Round=SUPERSEDED／STALE；新建 round 2＋新 Request／nonce
    M->>X: 尝试用 round 1 执行 round 2 参数
    X-->>M: 409 APPROVAL_PAYLOAD_MISMATCH／STALE；零业务调用
    Note over TX,SEC: 跨服务只能版本化事件投影；孤立／digest 不一致→QUARANTINED，禁止 rollout
```

## SEQ-SEC-04 nonce 跨对象竞争与原子消费

```mermaid
sequenceDiagram
    autonumber
    actor X as Executor
    participant P as Connector 前 PEP
    participant DB as PostgreSQL 事务
    participant O as Outbox
    participant C as Connector
    par 请求 A：approval_A／nonce_A／payload_A
        X->>P: consume A
        P->>DB: 锁 Idempotency→Approval_A→nonce／Execution→业务对象
        DB->>DB: 当前 PDP；重算 payload_A；检查 APPROVED／TTL／round
        DB->>DB: 唯一(tenant,nonceHash_A)、唯一 Execution.approvalId=A
        DB->>O: Request_A=CONSUMED＋actionExecutionId=execution_A＋consumedAt；RBR Round 同步 CONSUMED；Execution＋Audit 同事务提交
    and 请求 B：approval_B／相同 nonce／payload_B
        X->>P: consume B
        P->>DB: 相同锁顺序；尝试消费 nonceHash_A
        DB-->>P: 唯一冲突 APPROVAL_REPLAYED；回滚 B，无 Outbox
    end
    P->>C: 仅 execution_A 固定参数；B 不调用
    Note over DB: nonce 不能跨 approval／Release 转移；每轮新 nonce；审计只存 nonceHash
```

## SEQ-SEC-05 幂等 IN_PROGRESS 并发、异载荷与历史 key

```mermaid
sequenceDiagram
    autonumber
    actor A as Actor A
    actor B as Actor A 并发请求
    actor C as Actor B
    participant I as Idempotency Store
    participant TX as Business Tx
    A->>I: 原子 INSERT scope_A／K／hash10／IN_PROGRESS
    B->>I: 原子 INSERT 同 scope_A／K／hash10
    I-->>B: 409 IDEMPOTENCY_IN_PROGRESS；零业务调用
    C->>I: scope_B／K／hash10
    I->>TX: 独立记录；不回放 A 的响应
    A->>I: 同 scope_A／K／hash11
    I-->>A: 409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD
    A->>TX: 原 hash10 业务＋响应摘要＋executionId＋Audit 提交
    TX->>I: SUCCEEDED
    A->>I: 完成后重放 scope_A／K／hash10
    I-->>A: 返回首次响应；不第二次业务执行
    Note over I: 历史全局 K=LEGACY_QUARANTINED；不猜 tenant／actor，不与新六段键合并
```

## SEQ-SEC-06 撤权、缓存失效与在途执行

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Tenant Admin
    participant TX as Membership／Role Tx
    participant C as Decision Cache
    participant P as PDP／PEP
    participant A as Approval／Lease
    participant R as Running Task
    Admin->>TX: 撤销 user_a 的角色／成员
    TX->>TX: 权威事实＋status/membership/roleVersion 递增＋Outbox＋Audit 原子提交
    TX->>A: 未消费 Request→REVOKED；在线 Lease→REVOKED／epoch+1
    TX->>C: 版本化失效通知；不是唯一安全措施
    actor U as user_a
    U->>P: 下一请求（可带旧会话／旧缓存键）
    P->>P: 重读当前版本；旧 cacheKey 不匹配；高风险每次重检
    P-->>U: DENY；不泄露撤权之外的对象信息
    P->>R: 按策略发 pause／cancel commandId
    R-->>P: 实际 PAUSED／CANCELLED 另事件；命令已发≠已生效
    Note over A: 已签发离线租约无法即时撤回；仅 TTL／quota／epoch／恢复对账收缩
```

## SEQ-SEC-07 OfflineLease 验签、持久配额与恢复对账

```mermaid
sequenceDiagram
    autonumber
    participant I as sec.lease.issue 中心执行点
    participant N as Node Local PEP
    participant L as 节点持久 LeaseUsage／Outbox
    participant R as 中心 Reconciliation
    I->>I: 校验 node／instance／assignment／artifact／policy／epoch／action／scope
    I-->>N: Ed25519 完整签名 lease-v2；R1／批准 R2；R3 不签
    N->>N: 验 keyId／签名／可信时间／绑定／白名单／constraints
    alt R3／篡改／过期／他节点／epoch 不符
        N-->>N: fail-closed；本地 DENY 事件
    else 合法动作
        N->>L: 同一持久事务消费 nonce＋quota＋sequence＋executionId＋Outbox
        L-->>N: 提交后才执行；重启计数不丢
    end
    N->>R: 恢复上传连续 sequence／payloadHash／quotaDelta／businessReceipt
    alt 缺 sequence／超配额／范围或 digest 冲突
        R->>R: quarantine＋停止新租约＋安全事件
        R-->>N: LEASE_RECONCILIATION_REQUIRED
    else 重复 executionId
        R-->>N: 去重确认；不重复业务执行
    else 一致
        R->>R: 追加 VERIFIED 对账事实；不改写原事件
    end
```

## SEQ-SEC-08 secretRef 与 Provider／遥测／MCP 统一出口

```mermaid
sequenceDiagram
    autonumber
    participant T as Tool／Connector
    participant P as 最终执行 PEP
    participant S as SecretResolver
    participant E as Egress PEP／Proxy
    participant D as Provider／MCP／SOC／Telemetry
    T->>P: execution envelope＋secretRef＋destination＋payloadDigest
    P->>P: 当前 Decision＋approval／lease＋TaskRun／dataScope／classification
    P->>S: executionId＋secretRef version＋destination 单用途资格
    S-->>T: 仅受控内存解析；API／日志／Audit 不见值
    T->>E: 请求正文＋最终 destination／证书／payloadDigest
    E->>E: 检查 allowlist、重定向、分类、范围、hash、policy
    alt 未批准／重定向逃逸／hash 改变
        E-->>T: EGRESS_DENIED；正文未发送；阻断审计不含秘密
    else 允许
        E->>D: 发送批准 payload
        D-->>E: receiptDigest／结果；另追加业务事件
    end
```

## SEQ-SEC-09 审计导出申请后撤权与下载再授权

```mermaid
sequenceDiagram
    autonumber
    actor X as Audit Exporter
    participant E as Export API
    participant P as PDP
    participant J as ExportJob
    participant G as Generator
    actor Admin as Security Admin
    X->>E: 申请 filter＋includesRaw＋destination
    E->>P: sec.audit.export；含 raw 另查 sec.auditraw.read；目的地查 egress
    P-->>J: PERMIT；写 REQUESTED／AUTHORIZED＋导出审计
    G->>P: 生成阶段重新 PDP＋固定 filterHash
    G->>J: READY＋manifestDigest＋短时 downloadGrantHash；写生成审计
    Admin->>P: 撤销 X 的 export／raw 角色，版本递增
    X->>E: 使用 READY 前旧 grant 下载
    E->>P: 重新读取 Principal／版本／filter／classification／destination
    P-->>X: 403 ACTION_DENIED；Job=REVOKED；写下载拒绝事件
    X->>E: 若未撤权且 grant 有效，再次请求
    E->>P: 每次下载／投递都重新 PDP
    P-->>X: 允许则写 DOWNLOADED／DELIVERED＋receiptDigest；拒绝也写事件
```

## SEQ-SEC-10 外部 UNKNOWN、结果核实与补偿边界

```mermaid
sequenceDiagram
    autonumber
    participant DB as Approval／Execution DB
    participant C as Connector
    participant B as 外部业务系统
    participant R as Reconciliation
    participant UI as Console
    DB->>DB: CONSUMED＋ACCEPTED＋Outbox 提交
    DB->>C: executionId＋固定 payload（事务外）
    C->>B: 真实业务写
    alt 明确 businessReceipt
        B-->>C: receipt＋外部对象 ID
        C->>DB: 追加 SUCCEEDED／FAILED＋receiptDigest
    else 超时／连接断开后结果不明
        C->>DB: 追加 UNKNOWN＋reconciliationState=PENDING
        DB-->>UI: 202 UNKNOWN；显示“结果未知，需对账”
        R->>B: 按 executionId／外部查询键核实，不再次写
        B-->>R: 已写／未写／仍未知
        R->>DB: state 保持 UNKNOWN；仅 reconciliationState→RECONCILED_SUCCEEDED／FAILED 并追加对账事件
        alt 相同 executionId＋相同回执重复上传
            DB-->>R: 幂等确认；不重复追加、不再次业务写
        else 相同 executionId＋冲突回执
            DB-->>R: quarantine＋安全事件；不覆盖原 reconciliationState
        end
    end
    Note over DB,B: 不支持查询／幂等的 R2／R3 不盲重试；补偿是新审批／新业务动作，不改原审计；RECONCILED 不属于 Execution.state
```

## ARC-04 更正注（Manager 裁定 2026-11-13 17:22，UTC+8）

> 只追加，不改上文；第 166、167 行原文未改。追加人：Architect。状态：**设计对齐注，待 QA 复核；`human-decision-checklist.md` 的数值变更待 li 在 001–003 验收时确认。** 详见 ARC-04 草稿 `./arc-draft-003-h12-diff-2026-11-13.md` 末尾「更正注（Manager 裁定 17:22 UTC+8，含 RUN 输入）」第 3 节。

依据：
- decision-log §6（`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:144`「SP3 强杀后的终止码：一期沿用 `CANCELLED`」）
- H-12（`../EAAGP-004-v2/decisions/h12-h13-execution-and-review-gate.md:39`“`/pause` 返回 409”）
- OQ-51（`../EAAGP-004-v2/decisions/adopted-decisions.md:89`）
- RUN 说明 `./run-oq-arc04-2026-11-13.md`

- **第 166 行**“P->>R: 按策略发 pause／cancel commandId”：改读为 P 只发 **cancel** commandId，不发 pause。
- **第 167 行**“R-->>P: 实际 PAUSED／CANCELLED 另事件；命令已发≠已生效”：改读为 R 回报实际 `CANCELLED`（取消/SP3 路径）作为另一事件，“命令已发 ≠ 已生效”保留。若任务已在 `AWAITING_REVIEW`，则走 TERMINATED 链，记 `TERMINATED`。TaskRun 不再有 `PAUSED`。
- 第 168 行离线租约无法即时撤回的情形，其 TaskRun 终态另见 `./arc-draft-oq-offline-lease-expiry-2026-11-13.md`（DRAFT-ARC-OQ-01）。

## 补充注（D-20，2026-11-13 17:31 UTC+8）

> 只追加，不改上文。追加人：Architect。

- 依据：`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:286`「D-20 宽限期口径（Human CONFIRMED，2026-11-13 17:31）」。
- 两段宽限（SP1 后等 10s → SP2 `shutdown` 后等 10s（OQ-50）→ SP3；证据 30s 截止（OQ-51））已由 Human（li）采纳，修改了 H-12:38 的单段写法。上方「ARC-04 更正注」未写宽限数值，本条只作同步。
- 第 167 行取消后终态记 `CANCELLED`（取消/SP3 路径）的口径，已入账于同一决策日志 `:277-284`「Manager 裁定 2026-11-13 17:30 — CANCELLED 适用范围」。

## 更正注（2026-11-16，RBR 两阶段投影）

- 本文 L113「RBR Round 同步 CONSUMED」应读作：Round 先 `CONSUME_PENDING`，核实 receipt 后才 `CONSUMED`。依据同上。
