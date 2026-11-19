# EAAGP-002 岗位与发布端到端时序

- 状态：proposed，供跨域契约和实施评审；静态时序不是实际 API 或节点证据。
- 状态转换权威见 [release-state-machine.md](./release-state-machine.md) §12；字段和 digest 见 [data-structures.md](./data-structures.md) 与 [architecture-design-package.md](./architecture-design-package.md) §17–20。
- 统一事务规则：同一 RBR 数据库中的对象、Operation、Outbox、Audit 原子提交；SEC/Fleet/EVA/对象存储的跨服务调用使用 receipt/outbox 和幂等键，不能假装跨数据库原子事务。
- Principal、tenant、Action 决策由服务端身份和 SEC PDP 派生；下图中的 actor 不能自报身份或 scope。

## SEQ-RBR-01 目标路径：编辑→精确冻结→完整构建→最终评估

目标时序以 C-06 AST 字段扩展/权威映射被接受为前置条件。按当前 AST Schema，图中标出的失败分支会执行，RolePackage freeze 不会通过。

~~~mermaid
sequenceDiagram
    autonumber
    actor B as Builder
    participant UI as Role Studio / Build
    participant API as RBR API + SEC PEP
    participant AST as AST closure authority
    participant DB as RBR DB + Outbox + Audit
    participant C as PackageCompiler
    participant OBJ as Object Store
    participant EVA as Evaluation Service
    B->>UI: 编辑 RoleDefinition，提交 If-Match revision
    UI->>API: PUT /api/v1/roles/id
    API->>API: 派生 Principal；authorize rbr.role.update
    API->>DB: revision CAS，definitionDigest，Operation，Audit
    DB-->>UI: revision+1
    B->>UI: 创建固定 RolePackage
    UI->>API: POST /api/v1/roles/{id}/packages
    API->>AST: resolve exact AssetVersion + closure snapshot
    AST-->>API: ownerVersionId，closureDigest，nodes/edges，algorithmVersion，partial/truncated
    alt C-06 映射已接受且缺字段由权威来源补齐
        API->>API: 校验 closureSnapshotId、Knowledge、compatibility、ACL receipts
        API->>DB: 原子保存 frozen payload + packageDigest + Audit
    B->>UI: validate-build RolePackage
    UI->>API: POST workflow validate-build，If-Match + idempotency key
    API->>API: 复核当前权限、包 digest、兼容策略
    API->>DB: VALIDATING/BuildJob/outbox/Audit
    DB-->>C: build request
    C->>C: canonical-v1、白名单路径、秘密扫描
    C->>OBJ: 写逐文件对象
    OBJ-->>C: 回读字节与 objectDigest
    C->>DB: immutable ArtifactManifest + contentDigest；provenance 写外部证据索引
    DB->>EVA: 绑定最终 artifactId/contentDigest、dataset/gate/runtime/baseline
    EVA-->>DB: EvaluationRun + evaluationBindingDigest
    DB-->>UI: 内容 digest、评估结果、binding 和 staleReasons
    Note over UI,DB: 只有 status=COMPLETED、gateDecision=PASSED、applicability=CURRENT 且 digest 完全匹配的 EvaluationRun 能创建待审批 Release
    else 当前 AST Schema（字段不完整）
        API-->>UI: 409 C06_CONTRACT_INCOMPLETE；不创建 RolePackage
    end
~~~

## SEQ-RBR-02 SEC 唯一审批事实、payload 固定和 nonce 原子消费

~~~mermaid
sequenceDiagram
    autonumber
    actor O as Release Requester
    actor A as Independent Approver
    participant UI as Approval Center
    participant RBR as RBR Release Service
    participant SEC as SEC Approval PEP/Store
    participant DB as RBR DB
    participant SIG as Signing service
    O->>UI: 请求审批：固定 Artifact、Evaluation、scope、rollout policy
    UI->>RBR: POST package-releases
    RBR->>RBR: 重算 evaluationBindingDigest 和 rolloutPolicyDigest
    RBR->>SEC: create ApprovalRequest(correlationId, payloadHash, scope, expiry)
    SEC-->>RBR: secApprovalRequestId + nonceHash + request status
    RBR->>DB: Release=PENDING_APPROVAL + ApprovalRound + SEC IDs + Outbox + Audit
    A->>SEC: approve/deny（认证上下文提供 Principal）
    SEC->>SEC: 职责分离、PDP、payloadHash、scope、expiry 校验
    SEC-->>RBR: Decision ID + status（投影，尚未执行业务）
    RBR->>SEC: consume ActionExecution(expected request/hash/nonce)
    SEC->>SEC: 锁 request；再授权；检查状态；原子消费 nonce 唯一键
    alt 首次消费事务成功
        SEC->>DB: receipt/outbox 更新 Release + ActionExecution ID + Audit
        SEC->>SIG: 签发绑定 payloadHash 的签名
        SIG-->>SEC: signatureRef/keyId/algorithm
        SEC-->>RBR: ActionExecution business receipt
        RBR-->>UI: 已消费审批 + 签名；仍未部署
    else nonce 已消费或 request 已失效
        SEC-->>RBR: REPLAY / STALE / EXPIRED，不产生新副作用
        RBR-->>UI: 显示拒绝原因和 SEC IDs；Release 不前进
    else 请求者与审批者相同
        SEC-->>UI: 403 SEPARATION_OF_DUTIES
        Note over SEC: nonce 不消费，原申请可按规则继续或撤销
    end
    Note over RBR,SEC: RBR ApprovalRound 是关联投影，不另写 Decision/nonce 真相
~~~

**事务边界说明：** 若 SEC 与 RBR 共用数据库，消费 nonce、插入 ActionExecution、条件更新 Release、写 Operation/Outbox/Audit 必须同一 DB 事务；外部签名由事务后 worker 执行，签名未确认则状态为 SIGNING_PENDING，不能标 APPROVED_FOR_RELEASE。若 SEC/RBR 分库，由 SEC 事务拥有 nonce 和 ActionExecution，RBR 等待带唯一 correlationId 的 SEC receipt；receipt 丢失时查询/重放只返回同一 ActionExecution。网络超时显示结果未知，不能生成第二个 consume。

## SEQ-RBR-03 灰度并发扩量与部分失败恢复

~~~mermaid
sequenceDiagram
    autonumber
    actor O1 as Operator advance 1
    actor O2 as Operator advance 2
    participant R as Release service + DB
    participant F as Fleet Assignment PEP
    participant N as Node agents
    participant G as Online Gate
    O1->>R: advance If-Match rev=12, key=K1
    O2->>R: advance If-Match rev=12, key=K2
    R->>R: lock Release; verify policy values, SEC proof, gate, samples
    R->>R: CAS revision + unique (tenantId,packageReleaseId,batchNo); first batchNo=1
    alt request 1 wins
        R->>F: write next batch Desired + Outbox
        R-->>O2: 409 REVISION_CONFLICT; no second batch
    else same idempotency request races
        R-->>O2: same operation receipt; no duplicate Desired
    end
    F->>N: deliver Assignment Desired with generation
    N-->>F: Observed per target: digest, status, sequence
    F-->>R: authoritative Assignment readiness projection
    alt all required targets ready and digest matches
        R->>G: evaluate complete observation window + min sample
        G-->>R: PASS bound to release/scope/gate/window digest
        R->>R: transaction creates next batch only after rechecking revision
    else one target succeeds and one fails or drifts
        F-->>R: partial target receipts
        R->>R: Release=PAUSED; batch.status=BLOCKED, onlineDecision=FAILED
        R-->>O1: expose ready target, failed target, code, attempts; no next batch
        O1->>R: repair/retry failed target only
        R->>G: require fresh full window and sample after repair
        G-->>R: PASS required before any new batch
    else sample insufficient, window incomplete, or Human threshold null
        R-->>O1: 409 SAMPLE_INSUFFICIENT / POLICY_INCOMPLETE; no next-batch write
        Note over R,O1: WAITING_FOR_SAMPLE is derived UI text; persisted Batch is EVALUATING while window remains open, or BLOCKED + INSUFFICIENT_EVIDENCE after expiry
    end
~~~

Batch selection is deterministic from frozen eligible Assignment set and approved cumulative basis points. Active-batch uniqueness and Release revision CAS prevent parallel expansion. A test fixture may use tiny thresholds only when labeled fixtureOnly; it does not approve operational values.

## SEQ-RBR-04 Pause/resume, RUNNING/PENDING boundary

~~~mermaid
sequenceDiagram
    autonumber
    actor O as Operator
    participant R as Release service
    participant F as Fleet
    participant T as Task scheduler
    O->>R: pause(expectedRevision, reason)
    R->>R: CAS PAUSED + block next batch + audit/outbox
    R->>F: stop new Desired; publish acceptNewTasks=false policy
    F-->>T: assignment generation changed
    Note over T: RUNNING retains pinned artifact/release/runtime
    Note over T: PENDING is checked once at dispatch; mismatch fails closed
    O->>R: resume(expectedRevision)
    R->>R: recheck SEC proof, signature, key, evaluation, scope, policy, health, drift
    alt every guard passes
        R->>F: resume only the same approved scope and next eligible step
    else any guard fails or is unknown
        R-->>O: remain PAUSED with field-specific staleReasons/blockingReasons
    end
~~~

## SEQ-RBR-05 重复回滚、目标兼容与 Assignment 不收敛

~~~mermaid
sequenceDiagram
    autonumber
    actor O1 as Rollback request 1
    actor O2 as Retry / competing request
    participant R as Release service + DB
    participant SEC as SEC approval
    participant F as Fleet Assignment PEP
    participant T as Task scheduler
    O1->>R: rollback(source,target,scope,key=K)
    R->>R: verify target signature/artifact/evaluation/runtime compatibility
    R->>R: create new rollback Release + source/target lineage
    O2->>R: same key + same requestHash
    R-->>O2: same rollback Release and operation
    O2->>R: competing key for active same source/target/scope
    R-->>O2: 409 ROLLBACK_ALREADY_ACTIVE
    R->>SEC: request independent approval with new payloadHash
    SEC-->>R: SEC IDs + Decision + consume receipt
    R->>F: set Desired target digest, generation+1, stop new tasks as needed
    F-->>R: per Assignment Observed receipt
    alt every required Assignment ready and target digest converged
        R->>R: rollback Release ACTIVE; source SUPERSEDED
        T->>F: new task dispatch reads converged Assignment
    else one Assignment remains stale or incompatible
        R->>R: rollback Release PAUSED; source stays suspended; no false ACTIVE
        T-->>R: old PENDING fails closed; old RUNNING remains pinned
        R-->>O1: show Desired vs Observed, staleReasons, external compensation status
    end
~~~

## SEQ-RBR-06 Manifest canonical 篡改拒绝

~~~mermaid
sequenceDiagram
    autonumber
    actor B as Builder
    participant C as Compiler
    participant OBJ as Object Store
    participant R as RBR verifier
    B->>C: construct canonical file list and manifest
    C->>C: validate POSIX paths, NFC, order, duplicate aliases
    C->>OBJ: persist raw bytes with objectDigest
    OBJ-->>C: read-back bytes
    C->>C: calculate contentDigest over canonical manifest without digest field
    B->>R: request evaluation/build completion using artifact reference
    R->>OBJ: retrieve all manifest files
    R->>R: independently recompute per-file objectDigest and full contentDigest
    alt every digest matches
        R-->>B: artifact is integrity-valid and may be evaluated
    else byte tamper, missing file, alias, or digest mismatch
        R-->>B: 422 ARTIFACT_INTEGRITY_FAILED; no evaluation/approval/release
        Note over R: preserve evidence and audit; never rewrite manifest in place
    end
~~~

