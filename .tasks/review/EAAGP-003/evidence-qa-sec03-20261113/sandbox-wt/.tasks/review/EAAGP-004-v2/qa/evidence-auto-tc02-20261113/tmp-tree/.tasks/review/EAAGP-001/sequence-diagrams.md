# 数字资产中心核心时序图

- 状态：`OPTIMIZED`，用于设计走查，不表示生产链路已实现。
- 走查顺序：冻结 → 共享消费 → Variant → Candidate／影响分析 → 依赖闭包 → 撤权级联。
- 统一约束：身份只信服务端 Principal（kind／subjectId／tenantIds／selectedTenantId）；Decision 只取 PERMIT／DENY；Action 使用 `<domain>.<noun>.<verb>` 格式并注册于 SEC 动作注册表；跨租户共享仅限 read 类，consume 必须先经 Variant 物化自持版本（H-SEC-02，Human 已批准 2026-11-09）。
- 优化变更：见 [design-optimization-report.md](design-optimization-report.md)。

## SEQ-AST-01 草稿冻结与并发冲突

```mermaid
sequenceDiagram
    autonumber
    actor U as 资产发布者
    participant API as Asset API (v1.ts)
    participant PEP as 对象 PEP
    participant TX as PostgreSQL 事务
    participant AUD as 审计 (追加式)
    
    U->>API: freeze(assetId, draftRevision, Idempotency-Key)
    API->>API: 构建 Principal(kind, subjectId, tenantIds, selectedTenantId)
    API->>PEP: ast.version.freeze + 资源租户 + versionId
    PEP-->>API: Decision(effect, decisionId, policyDigest)
    
    alt 拒绝或 PDP 不可用
        API->>AUD: 追加 DENY 事件
        API-->>U: 403 或 503，无版本副作用
    else 允许
        API->>TX: BEGIN + SELECT Draft FOR UPDATE
        alt revision 过期
            TX-->>API: 409 ASSET_REVISION_CONFLICT
            API-->>U: 重取最新 Draft
        else revision 匹配
            API->>TX: 规范化内容 + 秘密扫描 + 专业校验
            alt 校验通过
                API->>TX: INSERT AssetVersion + FrozenContent + Audit
                API->>TX: COMMIT
                TX-->>API: versionId + contentDigest
                API-->>U: 200 Active 版本
            end
        end
    end
```

验证点：同一 revision 只有一个冻结事务成功；同键同载荷返回首结果；数据库触发器是不可变最后防线。

## SEQ-AST-02 跨租户共享与"物化后消费"

```mermaid
sequenceDiagram
    autonumber
    actor B as 租户 B 组包者
    participant RBR as RolePackage Service
    participant AST as Asset Service
    participant PDP as 统一 PDP
    participant DB as ShareGrant/Version/Closure
    
    B->>RBR: 精确 versionIds（禁止 latest）
    RBR->>AST: batch-consume-check
    loop 逐版本校验
        AST->>DB: 读取版本+评估+闭包
        AST->>PDP: ast.version.consume
        alt 他租户版本未经物化直接请求 consume
            PDP-->>AST: DENY + reasonCode=CROSS_TENANT_CONSUME_NOT_SHAREABLE
            AST-->>RBR: 403 失败关闭
            RBR-->>B: 不创建部分包
        else read Grant 过期/已撤销
            PDP-->>AST: DENY（闭包 read 跳失败 → CLOSURE_INCOMPLETE）
            AST-->>RBR: 409，不创建部分包
        else 自持版本（同租户，或 Variant 物化产物）
            PDP-->>AST: PERMIT + decisionId（OWNER_SAME_TENANT／MATERIALIZED_OWN_VERSION）
            AST-->>RBR: 权威闭包快照（closureSnapshotId + dependencyDigest）
        end
    end
    RBR->>RBR: 冻结 RolePackage
```

验证点：跨租户 consume 永不经 ShareGrant 授予；read Grant 只给闭包可见性；撤权或过期使旧闭包失效并阻断组包；闭包由服务端权威计算。

## SEQ-AST-03 Variant 确定性物化

```mermaid
sequenceDiagram
    autonumber
    actor E as 编辑者
    participant V as Variant Service
    participant K as 物化键唯一约束
    participant VDB as Version Store
    
    E->>V: materialize(variantId, revision)
    V->>V: same-asset + kind + 禁改字段检查
    V->>K: materializationKey = SHA-256(tenant+parent+revision+overlay+rules+materializer)
    alt 键已存在
        K-->>V: 返回原 outputVersionId
    else 新键
        V->>VDB: 事务内复核 revision + 创建 FrozenContent
        VDB-->>V: outputVersionId + derived 依赖 + 审计
    end
    V-->>E: 同输入同输出
```

## SEQ-AST-04 Candidate 交接

```mermaid
sequenceDiagram
    autonumber
    actor R as 评审者
    participant C as Candidate Service
    participant G as 门禁
    participant D as Asset Draft
    
    R->>C: handoff(candidateId, revision)
    C->>G: 重取 revision + 全部门禁
    alt 证据缺失或来源撤权
        G-->>C: BLOCKED
        C-->>R: 409 CANDIDATE_GATE_BLOCKED
    else 全部通过
        C->>D: 幂等创建 AssetDraft
        D-->>R: 仅草稿，仍须冻结/评估
    end
```

## SEQ-AST-05 部分影响分析

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant A as Analyzer
    participant G as 授权图
    participant UI as Console
    
    U->>A: 创建分析
    A->>G: 逐跳按权限遍历
    alt 达到预算
        A-->>UI: partial=true
        UI-->>U: 明示不完整
    else 完整
        A-->>UI: dependencySnapshotDigest + 建议
        UI-->>U: 只读建议
    end
```

## SEQ-AST-06 依赖闭包组包重新授权（新增）

```mermaid
sequenceDiagram
    autonumber
    actor RBR as RolePackage Service
    participant AST as Asset Service
    participant AUTH as 权威闭包计算
    participant PDP as PDP
    
    RBR->>AST: batch-consume-check（携带服务端 Principal）
    AST->>AUTH: computeClosure(versionIds)
    AUTH->>PDP: ast.version.read（每一跳，逐节点判定）
    alt 某跳 DENY、节点缺失或达到预算
        AUTH-->>AST: partial=true
        AST-->>RBR: 409 CLOSURE_INCOMPLETE
    else 全部可达
        AUTH-->>AST: closureSnapshotId + dependencyDigest + aclDecisions
    end
    loop 逐版本 consume PEP（仅自持/物化版本）
        AST->>PDP: ast.version.consume
    end
    AST-->>RBR: 权威闭包快照 + PERMIT／DENY decisions
```

验证点：客户端自报闭包永不作数；read DENY 或 partial 一律 CLOSURE_INCOMPLETE；快照失效规则见 role-closure-contract.json。

## SEQ-AST-07 ShareGrant 撤权级联（新增）

```mermaid
sequenceDiagram
    autonumber
    actor Admin as 管理员
    participant API as Asset API
    participant DB as ShareGrant
    participant PDP as PDP
    participant RBR as RolePackage
    
    Admin->>API: DELETE /asset-shares/{id}（服务端 Principal 认证）
    API->>DB: UPDATE revokedAt（追加式撤权，不修改原记录）
    API-->>Admin: 200
    
    Note over RBR: 后续组包重新计算闭包
    RBR->>PDP: ast.version.read（他租户版本那一跳）
    PDP->>DB: 查询 Grant
    DB-->>PDP: revoked
    PDP-->>RBR: DENY + decisionId
    RBR-->>RBR: CLOSURE_INCOMPLETE，组包失败
    
    Note over RBR: 已创建的 RolePackage 内容保持不变；<br/>但新组包/新消费请求立即拒绝，<br/>已部署实例停止新访问/下载/安装，<br/>已在运行实例仅禁止新运行（H-SEC-02）
```

验证点：撤权即时生效于新请求；read Grant 撤权后旧闭包快照失效（见 role-closure-contract.json 失效规则）；历史 RolePackage 不被改写，审计保留。
