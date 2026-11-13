# Session 资源下发与装载 — 运行时交付设计

- 文档状态：DRAFT（EAAGP-004-v2 阶段二增量；**Human 已确认**，见 [decision-log](./decision-log.md)；未冻结设计基线）
- 主责：Product Designer Agent；流程负责人：Manager Agent
- 上游：[product-mode-integration](./product-mode-integration.md)、[functional-spec](./functional-spec.md)、[design-handoff](./design-handoff.md)
- 效力：细化 Session-driven 的“EAAGP → DSH”资源交付与装载；Event-driven 复用同一 SessionManifest，由调度器发起。冲突时以本文件与 [product-mode-integration](./product-mode-integration.md) 为准。
- 边界：本文件是产品/接口级设计，不是最终技术架构；密钥算法、传输协议、存储选型由阶段三 Architect 确认。

## 1. 核心原则

1. **类型化交付**：RoleDefinition / Skill / Tool / Knowledge Base / Policy / Model / Memory / Runtime Config 是不同资源，**禁止打包成一个 ZIP**；用 ReleaseManifest 做索引，按类型分别下发。
2. **两级 Manifest**：ReleaseManifest（发布时、不可变、签名）+ SessionManifest（每次会话、裁剪、签名、短期）。
3. **控制面/数据面分离**：Gateway 负责注册、授权、ToolGrant、审计、撤销；执行按工具类型走代理或本地受控执行。
4. **无 secret 落地**：Manifest/Preset/Skill 不含明文凭证，只有 `secretRef`；KB/Model 统一 secret broker + 短期 token。
5. **fail-closed**：强制资源缺失/验签失败/装载失败 → 不 Ready、不启动；不允许“先启动后补”。
6. **Ready 是证据，不是信任**：DSH 必须回传可验证的装载证据（digest、connector、PEP、版本），EAAGP 校验后才激活 Lease。
7. **版本固定**：会话默认使用 Grant 固定版本；客户端不能指定任意未发布版本；禁止 latest 静默替换。

## 2. 资源类型与交付方式（Product Designer 提议方向，待 Human 确认）

| 资源 | 下发方式 | DSH 实际拿到什么 | 版本锚点 | 默认强制? | 校验/证据 |
|---|---|---|---|---|---|
| RoleDefinition | 配置快照 | 角色描述、行为规范、输入输出约束 | roleId + roleRevision + release | 是（核心） | 快照 digest、签名 |
| Skill | 文件包 / Artifact | Skill 文件、指令、依赖、版本 | skillId + version + content digest | 是（角色声明必装） | 内容寻址、验签、只读挂载 |
| Tool | 注册信息 + Gateway 引用 | Tool Schema、调用标识、参数契约；**不复制实现** | toolId + runtimeToolName + schemaDigest | **是**（Human 决策） | Gateway 注册、PEP allowlist、ToolGrant |
| Knowledge Base | 连接配置 + 凭证引用 | 知识库标识、检索接口、过滤范围 | kbId + connectorRef + secretRef | 否（角色可声明必需） | connector 健康、检索范围、审计 |
| Policy | 策略约束 + 授权引用 | 权限范围、有效期、PDP 检查要求 | policyVersion + grantId | **是**（Human 决策） | 策略快照签名、PEP 证据 |
| Model | 模型配置引用 | 模型标识、参数、服务端点（引用） | modelProfileId + params | 视角色声明（多数为是） | profile digest、端点健康、密钥引用 |
| Memory | 会话上下文引用 | 用户允许使用的历史上下文（引用） | memoryScope + consentRef | 否（用户同意） | 同意记录、租户边界、脱敏 |
| Runtime Config | 配置快照 | 超时、并发、资源限制、配额 | runtimeConfig digest | **是**（Human 决策） | 配置摘要、DSH 应用确认 |

> 强制/可选最终清单仍需确认 RoleDefinition/Skill/Model 的边界（OQ-36）；Tool/Policy/Runtime 强制为 Product Designer 提议，待 Human 确认。

## 3. 两级 Manifest

### 3.1 ReleaseManifest（发布时生成，不可变）

```text
releaseManifestId, tenantId, roleId/roleRevision, releaseId, contentDigest,
compilerVersion, runtimeRequirements,
entries[]:
  {type: ROLE|SKILL|TOOL|KB|POLICY|MODEL|MEMORY|RUNTIME,
   ref, version, digest, delivery: CONFIG|ARTIFACT|GATEWAY|CONNECTOR|REFERENCE,
   mandatory: bool, metadata}
policyRef, grantPolicyRef, createdAt, signature, signingKeyId
```

- 由 EAAGP 发布链路生成并签名；不可变；版本固定。
- 是**索引**，不是压缩包；各 entry 按 delivery 方式由不同通道交付。
- 不含 secret；只含引用。

### 3.2 SessionManifest（每次会话生成，短期）

```text
sessionManifestId, sessionId, tenantId, principal(user/orgPositions), resourceId,
roleId, releaseId, releaseManifestDigest,
resolvedVersion {revision, digest, reason},
entries[]: 从 ReleaseManifest 裁剪出的子集
  {type, ref, digest, delivery, mandatory, overrides?}
authorization {
  grantId, allowedCapabilities{skills,tools,contexts,dataScopes},
  policyVersion, toolExecutionModes, dataFlowPolicy
}
runtimeConfig, modelProfile, memoryRefs, kbRefs,
lease {leaseId, issuedAt, expiresAt, renewal, nonce},
signature, signingKeyId
```

- 会话专用、短期、签名；引用 ReleaseManifest digest 锁定版本。
- 能力裁剪只减不增；`mandatory` 决定装载失败是否允许启动。
- 不含 secret；KB/Model 只带 `secretRef`/短期 token 获取方式。

## 4. 8 步会话资源下发流程（采纳 Human 设计并细化）

```text
1. 用户在 DSH 选择 Agent（已注册资源）
2. DSH 请求创建 Session（身份/租户/角色/资源证明/会话参数）
3. EAAGP 解析 RoleDefinition → 已发布版本 → RolePackage Release
4. EAAGP 解析类型化依赖（Skill/Tool/KB/Model/Runtime/Policy/Memory）
5. EAAGP 进行权限计算（Grant/PDP → Session 级授权约束）
6. EAAGP 生成 SessionManifest（锁版本、签名、授权引用、有效期）
7. DSH 接收并按类型装载（下载/注册/连接/初始化）
8. DSH 返回 Ready + 装载证据；EAAGP 校验后激活 Lease，开始接受消息
```

### 4.1 逐步入参/出参/失败

| 步 | 输入 | 输出 | 关键校验 | 失败处理 |
|---|---|---|---|---|
| 1 选择 Agent | roleId、可用版本、Grant 列表、资源状态 | 选中的 role/版本策略 | 仅已发布/已授权；未注册资源不可见 | S-REG；无授权则引导申请 |
| 2 创建 Session | principal、tenant、roleId、resourceId/attestation、requestedRelease?、purpose、dataScope?、idempotencyKey | sessionId/创建中 | 客户端不得指定任意 digest；幂等 | 401/403；重复请求返回同一 session |
| 3 解析版本 | roleId、tenant、grant | resolvedRelease + reason | **Grant 固定版本优先**；否则租户/池发布策略；禁止 latest | 无可用版本 → 409/不可启动 |
| 4 解析依赖 | resolvedRelease、ReleaseManifest | 类型化 entries + 可用性 | 依赖闭包、强制/可选、兼容/许可、资源可用 | 强制缺失 → 失败；可选降级需记录 |
| 5 权限计算 | principal、orgPositions、grant、tenant、policy | 有效能力子集 + 数据范围 + tool 模式 + 复核要求 | Grant ACTIVE、能力子集、数据范围、池/资源 | 越权/无 Grant → 403 |
| 6 生成 Manifest | 以上结果 | SessionManifest（签名） | 摘要/签名/租约/nonce；无 secret | 生成失败 → 不创建会话 |
| 7 DSH 装载 | Manifest | loaded/failed 逐项状态 | 验签、digest、executor/connector、健康 | 强制项失败 → 不 Ready；可选降级记录 |
| 8 返回 Ready | 装载证据 | Ready 证据 + lease 激活 | 证据可验证、版本一致、PEP 证据 | 校验失败 → 不激活、会话终止；可重试 |

### 4.2 版本解析规则（Human 决策 1）

```text
1) 若 Grant 固定了 release/revision → 使用该版本
2) 否则按租户/执行池发布策略选择“已批准、已发布、兼容”的版本
3) 任何情况下都不使用 latest / 客户端指定 digest
4) 返回 resolvedRelease + resolutionReason（页面与审计展示）
```

## 5. Tool 交付与执行（Human 决策 3）

### 5.1 统一注册，执行分流

| 执行模式 | 适用工具 | 调用路径 | 强制点 | 证据 |
|---|---|---|---|---|
| `GATEWAY` | SaaS、内部 API、远程 MCP、敏感数据出口 | DSH → Gateway → 外部系统 | Gateway PDP/PEP、DLP | Gateway 调用审计 |
| `LOCAL` | 本地 shell/文件/桌面/设备/本地模型 | DSH 本地 PEP → 本地执行器 | ToolGrant + 本地 PEP + 参数约束 | 本地签名执行证据回传 |
| `CONNECTOR` | 企业 on-prem 连接器 | DSH → Gateway/Connector → 企业系统 | Gateway 授权 + connector 策略 | connector 审计 |

### 5.2 本地工具闭环

```text
Gateway 注册：toolId/runtimeToolName/schemaDigest/executionMode=LOCAL/executorRef/riskClass/paramConstraints
→ SessionManifest 带 LOCAL Tool 条目
→ DSH 校验本地执行器（版本/签名/资源注册/健康）
→ Gateway 签发 ToolGrant（短 TTL、绑定 session/resource/tool/schema）
→ 本地 PEP 校验：签名/TTL/nonce/参数约束/数据范围/配额
→ 沙箱执行 → 生成签名证据（argsHash/resultHash/resource/policyVersion）
→ 回传 Gateway 审计；高风险可逐次审批/换 token
→ 撤销：ToolGrant 失效 + 推送；运行中按安全点终止；离线到期 fail-closed
```

**信任前移**：本地执行无法由 Gateway 事后强制，必须依赖已注册资源、受信执行器、短租约、参数约束、不可绕过的本地 PEP。

### 5.3 数据外发约束

- 本地工具结果进入会话上下文/模型前，必须受 `dataFlowPolicy` 约束（可进入模型上下文？脱敏？仅摘要？）。
- 敏感工具（设备、shell、凭证访问）默认仅受管设备/专用 worker，高风险逐次审批。
- 证据默认回传哈希；全文参数/结果按策略与留存要求，避免把敏感数据复制到审计库。

## 6. Skill 下发与装载

- **下发**：ReleaseManifest 引用 Skill 内容寻址 blob；池级预分发，缺失时按签名 URL 按需拉取并验签；内容寻址缓存可多版本共存。
- **装载**：会话只读 overlay，`skill-registry` 只注册 SessionManifest 允许的 skill；**不写全局 skill 目录**，不串岗；脚本类在沙箱执行并限制资源。
- **版本**：skillId + version + digest；会话内不可切换；升级需新 Release/新 Session。

## 7. KB / Model / Memory / Runtime Config

| 资源 | 下发 | 装载 | 凭证/隐私 | 失败 |
|---|---|---|---|---|
| Knowledge Base | connector 配置 + kbId + filter + secretRef | 建立 connector、健康检查、应用过滤范围 | secret broker + 短期 token；检索审计 | 强制 KB 失败 → 不 Ready；可选 KB 降级需显式 |
| Model | modelProfileId + 参数 + endpointRef | DSH 绑定 profile/端点 | secretRef + 短期 token；数据外发策略 | 端点不可用 → 强制失败（若角色必需） |
| Memory | memoryScope + consentRef | 会话上下文按同意范围注入 | 用户同意、租户边界、脱敏、可清除 | 无同意 → 不加载 |
| Runtime Config | 配置快照（超时/并发/资源） | DSH 应用并回执 | 无 secret | 应用失败 → 不 Ready |

## 8. Ready 证明与 Lease（Human 决策 5）

DSH 返回的 Ready 必须包含可验证证据：

```text
readyEvidence {
  sessionId, sessionManifestDigest, resourceId,
  loaded: [{type, ref, digest, status, version}],
  connectors: [{ref, status, version}],
  pep: {policyVersion, evidenceRef},
  runtimeConfigApplied: true/false,
  startedAt, executorVersions, signature
}
```

- EAAGP 校验：签名、manifest digest 一致、强制项全部 loaded、版本/digest 匹配、PEP 证据有效、资源仍合规。
- 校验通过 → 激活 SessionLease；否则会话不进入可用状态，按失败处理（可重试/终止）。
- Lease 短期、可续租；撤销/停用 → 失效并下发终止；离线到期 fail-closed。

## 9. 失败矩阵

| 失败 | 强制/可选 | 表现 | 处理 |
|---|---|---|---|
| ReleaseManifest 签名/digest 不符 | 强制 | 会话创建失败 | fail-closed，不加载 |
| Skill 缺失/digest 不符 | 强制（声明必需） | 装载失败 | 不 Ready；不回退旧版本 |
| Tool 未注册/executor 不可用 | 强制（Human 决策） | 装载失败 | 不 Ready；提示执行器/资源问题 |
| Policy/Grant 缺失 | 强制 | 不创建/不启动 | 403/409 |
| Runtime Config 应用失败 | 强制 | 装载失败 | 不 Ready |
| KB/Model 凭证失败 | 视角色声明 | 可选降级或失败 | 显式状态；不静默 |
| 装载超时 | 强制项 → 失败；可选 → 降级记录 | S-LOAD 超时 | 重试/终止；不部分启动 |
| 资源离线/未注册 | 强制 | S-REG/S-NOENV | 不启动 |
| 撤销/停用 | 强制 | S-TERM | 立即终止、partial、审计 |

## 10. 页面/IA 增补

- **DSH 会话装载页/会话头部**：逐资源 loading 清单（Role/Skill/Tool/KB/Model/Policy/Memory/Runtime）、模式（Gateway/Local）、版本/digest、状态、失败原因；全部强制项 ready 后才允许输入。
- **DSH 我的岗位**：显示可用性（Grant + 资源 + 池 + 装配可用）。
- **管理后台**：工具注册表（执行模式/风险/参数约束）、本地执行器与资源健康、SessionManifest/Ready 证据查询、装载失败诊断。
- **审计**：Manifest 签发、资源下发、装载证据、ToolGrant、本地执行证据、终止。

## 11. 未决事项（阶段三前置）

| ID | 问题 | 建议 |
|---|---|---|
| OQ-36 | 强制/可选最终清单：RoleDefinition/Skill/Model 是否强制？ | 建议 Role/Skill/Policy/Tool/Runtime 强制；KB/Memory 可选；Model 视角色声明 |
| OQ-37 | 本地工具允许范围与执行器形态（受管设备/专用 worker；内置/独立 daemon） | 受管设备先行；高风险专用 worker |
| OQ-38 | 本地工具参数约束能力与证据粒度、离线策略 | 一期路径/命令白名单 + 哈希证据；高风险禁离线 |
| OQ-39 | KB connector 过滤契约、检索审计与数据边界 | 阶段三定义 connector 契约 |
| OQ-40 | Model profile/端点/密钥与数据外发契约 | 阶段三与 SEC/AI 服务确认 |
| OQ-41 | Memory 同意、租户边界、清除与审计 | 需 Human/SEC 明确 |
| OQ-42 | SessionManifest 签名密钥、验证与防重放 | 复用 release signing 体系，阶段三定 |
| OQ-43 | 装载超时/重试/PARTIAL 策略 | 强制项 fail-closed；可选降级需显式 |

## 12. 追溯

| 决策/需求 | 落点 |
|---|---|
| M-02 能力裁剪/组织岗位 | SessionManifest.authorization、Grant 子集 |
| M-03 无 per-user 安装/DSH 门禁 | 池级下发给资源、SessionManifest 不产生用户安装、资源注册 |
| M-04 池/标签 | 下发目标与可用性证据 |
| M-05 审批 kind | Grant/Subscription 审批后生成 Manifest |
| M-06 高风险复核 | 装载/执行前的 PDP/PEP 与复核 |
| M-07 立即终止 | Lease 失效 + 本地 PEP 拒绝 + 安全点终止 |
| REQ-MKT-005/008/009/010 | 证据、固定版本、能力分离、审计 |
