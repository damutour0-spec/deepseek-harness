# DELIV 页面清单与信息架构（IA）

- 状态：DRAFT（Product Designer 交付，待 Human 评审点一；未冻结）
- 上游：[README](./README.md)、[Session 资源下发与装载](../session-resource-delivery.md) §10、[详细方案设计 v3.2 §9.6](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md)
- 口径：DSH 客户端与治理控制台是**两个独立产品面**（M-08、[product-mode-integration](../product-mode-integration.md)），不共享 UI 壳，只共享 API / SSO / 审批链 / 审计。

## 1. 在整体 IA 中的位置

```text
EAAGP 治理控制台                                DSH 客户端（独立应用）
├── 治理                                        ├── 最近会话
├── 市场与授权（MKT）                            ├── 企业 Agent 市场（MKT）
├── 执行与调度（FLT / RUN / AUTO）               ├── 我的岗位（MKT）
├── 会话交付（DELIV）  ← 本包                    ├── 自动化（AUTO）
│   ├── 会话证据 P22        DLV-C01              └── 会话运行（DELIV）
│   ├── 装载失败诊断         DLV-C02                  ├── 会话准备 / Manifest 校验   DLV-01
│   ├── ReleaseManifest     DLV-C03                  ├── 类型化装载清单             DLV-02
│   └── SessionLease 监控   DLV-C04                  ├── 装载失败（fail-closed）    DLV-03
└── 安全与审计（SEC）                                  ├── 可选降级（DD-31）          DLV-04
                                                     ├── Ready 证据与校验           DLV-05 / DLV-05b
                                                     ├── 会话（版本/工具/数据/Lease） DLV-06
                                                     ├── 立即终止                   DLV-07
                                                     ├── 离线挂起                   DLV-08
                                                     └── Manifest 被取代 / 资源资格 DLV-09
```

- DLV-01～DLV-09 是**线性会话交付链路**（8 步流程的第 5～8 步界面），失败/终止/离线是分支而非独立流程。
- DLV-C01～C04 是**治理面只读投影**：数据来自 SessionManifest / ReadyEvidence / SessionLease / 审计，不产生新的运行时事实。

## 2. 页面清单（13 页）

### 2.1 DSH 客户端（9 页 + 1 状态变体 DLV-05b，变体不另计页面）

| ID | 页面 | 触发/入口 | 原型路由 | 主状态 | 关键信息 | 主要操作 |
|---|---|---|---|---|---|---|
| DLV-01 | 会话准备 · Manifest 校验 | 选择 Agent → 启动会话（MKT 页发起） | `?shot=dv-01` | S-CREATING → S-MANIFEST-READY | 8 步进度、7 项装载前校验、resolve 结果、SessionManifest 摘要 | 开始装载（校验全通过才可用） |
| DLV-02 | 类型化装载清单 | DLV-01 校验通过 | `?shot=dv-02` | S-LOADING | 9 类 entries、delivery 通道、强制/可选、逐项状态/digest、Manifest 摘要、能力裁剪链 | 等待 / 模拟失败（演示）→ 生成 Ready（强制项全绿后） |
| DLV-03 | 装载失败（fail-closed） | 强制项 LOADED 校验失败 | `?shot=dv-03` | S-LOAD-FAILED | 失败项、错误码、执行器/资源原因、尝试次数、重试策略、为什么不能 Ready | 重试失败项 / 重新获取 Manifest / 放弃会话 |
| DLV-04 | 可选降级（DEGRADED_READY） | 强制项通过 + 可选失败已显式记录 | `?shot=dv-04` | S-DEGRADED | degraded[] 清单与影响、强制资源 7/7、策略开关（DD-31 双策略）、Ready 预览 | 修复可选资源 / 生成 Ready（策略允许时） |
| DLV-05 | Ready 证据与校验 | 生成 Ready / 查看证据 | `?shot=dv-05` | S-READY / S-DEGRADED | 绑定、loaded[] 回执、connectors/PEP/runtimeConfig、签名信封、EAAGP 11 项校验、结论 | 进入会话（校验通过）/ 重新上报 / 终止 |
| DLV-05b | Ready 证据被拒绝 | 证据绑定/签名/时钟校验失败 | `?shot=dv-05b` | S-READY-EVIDENCE-INVALID | 失败校验项、错误码（READY_NONCE_INVALID / SIGNATURE / CLOCK_SKEW）、不激活 Lease | 重新上报（新 nonce）/ 终止 |
| DLV-06 | DSH 会话（版本/工具/数据/Lease） | Ready 通过、Lease ACTIVE | `?shot=dv-06` | S-ACTIVE | 固定版本与 reason、工具子集与执行模式、ToolGrant 状态、数据范围/dataFlowPolicy/offlinePolicy、Lease TTL/sequence/epoch | 发送消息、工具调用、续租（演示）、查看证据、撤销并终止 |
| DLV-07 | 立即终止 | 撤权/停用/人工终止 → 推送终止 | `?shot=dv-07` | S-TERMINATING → S-TERMINATED(partial) | 终止原因、时间线、安全点、Lease REVOKED、partial、证据保留、不可恢复 | 查看证据 / 重新启动（新会话） |
| DLV-08 | 离线挂起 | Lease 到期且控制面不可达（超过 skew） | `?shot=dv-08` | S-OFFLINE-HALTED | 过期事实、续租失败次数、离线允许/禁止、恢复路径 | 重试连接 / 补记终止 / 新建会话 |
| DLV-09 | Manifest 被取代 / 资源资格失败 | 装载期间 Manifest 被新件取代，或资源不 eligible | `?shot=dv-09` | S-SUPERSEDED / S-RESOURCE-NOT-ELIGIBLE | 校验失败项、原因链、禁止“回退旧版/重用旧 Manifest”、同类失败对照 | 新建会话 / 联系资源管理员 |

### 2.2 治理控制台（4 页，P22 族）

| ID | 页面 | 入口 | 原型路由 | 关键信息 | 主要操作 |
|---|---|---|---|---|---|
| DLV-C01 | 会话证据 P22 | 运行与会话 → 会话证据 | `?shot=a1` | 会话列表（状态/Ready/Lease）、证据链详情（SessionManifest / ReadyEvidence / SessionLease）、校验结论、审计事件 | 筛选、切换会话（只读）、导出摘要（再授权） |
| DLV-C02 | 装载失败诊断 | 会话交付 → 装载失败诊断 | `?shot=a2` | 失败会话/强制失败/可选降级/重试成功、错误码分布、失败明细、执行器与资源健康、处置建议 | 筛选/下钻（只读）、导出诊断（再授权） |
| DLV-C03 | ReleaseManifest 详情 | 会话交付 → ReleaseManifest；或从 DLV-C01 证据下钻 | `?shot=a3` | Manifest 元数据、9 个类型化 entries、取代历史、关联会话、签名信封、交付通道说明 | 只读；查看会话证据 |
| DLV-C04 | SessionLease 监控 | 会话交付 → SessionLease 监控 | `?shot=a4` | ACTIVE/ISSUED/到期/撤销/时钟偏差 KPI、Lease 列表、状态机、告警与处置、续租规则 | 筛选、导出报告（再授权） |

## 3. 页面层级与导航关系

### 3.1 DSH 客户端（线性 + 分支）

```mermaid
flowchart LR
  A["DLV-01 准备/校验"] --> B["DLV-02 类型化装载"]
  B -->|"强制项失败"| C["DLV-03 装载失败"]
  B -->|"可选失败且显式"| D["DLV-04 可选降级"]
  B -->|"全部就绪"| E["DLV-05 Ready 证据"]
  D --> E
  C -->|"重试成功"| B
  C -->|"放弃"| X["LOAD_FAILED 终态"]
  E -->|"校验通过"| F["DLV-06 会话"]
  E -->|"校验失败"| E2["DLV-05b 证据被拒绝"]
  E2 -->|"新 nonce 重新上报"| E
  F -->|"撤权/停用/人工"| G["DLV-07 立即终止"]
  F -->|"租约到期+不可达"| H["DLV-08 离线挂起"]
  B -->|"Manifest 被取代"| I["DLV-09 被取代/资源资格"]
  H -->|"恢复后补记"| G
  G -->|"新会话"| A
  I -->|"新建会话"| A
```

导航规则：

1. 会话交付链路只能用“前进/回退到安全分支”，**不能跳步**（未 Ready 不可进入会话）。
2. DLV-06 是唯一可输入会话内容的页面；其余页面输入框禁用或不出现。
3. DLV-03/05b/07/08/09 的恢复动作都收敛到“重试 / 重新获取 Manifest / 新建会话 / 查看证据”，不提供绕过门禁的路径。
4. 管理端与 DSH 之间不互相跳转页面，只通过“证据/诊断”引用同一 `sessionId`（DSH 头/管理端列表展示同一 ID）。

### 3.2 治理控制台（查询 → 下钻）

```text
会话证据 P22 (C01)
  ├── 会话行 → 证据链详情（同页右侧/下方）
  ├── 证据链 → ReleaseManifest (C03)         [以 releaseManifestId 关联]
  ├── 失败会话 → 装载失败诊断 (C02)           [以错误码/资源关联]
  └── Lease 状态 → SessionLease 监控 (C04)    [以 leaseId/sessionId 关联]
```

## 4. 菜单、角色与权限可见性

### 4.1 DSH 客户端

| 元素 | 可见条件 | 说明 |
|---|---|---|
| 最近会话 / 新建会话 | 已注册且合规的 DSH 资源 | 资源门禁由 FLT/SEC 与 MKT 页面承担；DELIV 只处理“已进入会话交付”之后 |
| 会话交付链路导航（①～⑨） | 原型演示用；生产不出现“跳页”菜单 | 生产由会话状态驱动页面，不允许用户任意跳到其他会话阶段 |
| 企业 Agent 市场 / 我的岗位 / 自动化 | 已注册资源 + 授权 | 由 MKT/AUTO 设计包覆盖，DELIV 不重复设计 |
| 会话内“查看证据” | 该会话所属资源身份 | 只能看本资源会话；`GET /sessions/{id}/manifest` 只对绑定资源开放 |

### 4.2 治理控制台

| 页面 | 权限（建议） | 说明 |
|---|---|---|
| 会话证据 P22 | `mkt.session.read` | 只读摘要与失败清单 |
| 原始证据查看 | `mkt.session.read` + `sec.audit.read` + 敏感查看审计 | 本包只给出入口约束，不定义敏感字段清单 |
| 导出证据/诊断/Lease 报告 | `sec.audit.export`（导出另授权） | 写 `AUDIT_EXPORTED`；原型用弹窗提示，不产生真实导出 |
| 装载失败诊断 | `mkt.session.read`（聚合只读） | 聚合 API 尚未冻结（见 [open-questions](./open-questions.md) OQ-PD-DLV-08） |
| ReleaseManifest / Lease 监控 | `mkt.session.read` | 只读；不含写操作 |

## 5. 各页面信息结构（区块优先级）

### DLV-01 会话准备
1. 当前阶段横幅（S-CREATING/MANIFEST_READY）+ 8 步进度
2. Manifest 装载前校验清单（7 项，全过才进装载）
3. 解析结果（会话/两级 Manifest/固定版本/租约/能力裁剪）
4. SessionManifest 摘要（schema/principal/role/grant/policy/模式/数据范围/epoch/签名密钥）
5. 边界说明（不提供版本/digest 选择，回退 latest 禁止）

### DLV-02 类型化装载清单
1. 8 步进度 + KPI（强制/可选/失败/Lease）
2. 装载进度与当前项
3. 逐项清单（类型 / ref·version·digest / delivery·executionMode / 强制|可选 / 状态 / 失败原因）
4. Manifest 与租约摘要（manifestDigest、固定版本 reason、Lease ISSUED、nonce、PEP 要求）
5. 能力裁剪链（Release→Grant→会话，只减不增）
6. 门禁条 + 说明（fail-closed、Ready→Lease）

### DLV-03 装载失败
1. 红色横幅：强制项失败（6/7）、fail-closed、不回退旧版、不静默降级
2. 8 步进度（第 6 步红）
3. 失败资源详情（tool.local.excel-process、错误码、原因、digest、执行器要求、失败阶段、是否可重试）
4. 全部资源状态（折叠，默认收起）
5. 右栏：为什么不能 Ready（4 条规则）、重试与终态（上限/attempt/nonce/超时/审计）、操作按钮
6. 边界提示：可选失败 ≠ 强制失败

### DLV-04 可选降级
1. 横幅：DEGRADED_READY（强制 7/7；可选 1 项失败已显式记录）
2. 策略开关（DD-31：允许 / 不允许，两种结果演示）
3. 8 步进度
4. degraded[] 清单（类型/资源/状态/影响/证据）+ 强制资源清单
5. 门禁条 + 按钮（允许时才可生成 Ready）
6. 右栏：Ready 预览（result=DEGRADED）、会话可用能力（降级后）、DD-31 待确认说明

### DLV-05 Ready 证据
1. 结论横幅（有效/被拒绝）+ 绑定摘要
2. 证据绑定（sessionId/manifestId/digest/leaseId/nonce/sequence/resource/attestation/skew/result/窗口）
3. loaded[] 逐项回执（9 项，LOADED/FAILED）
4. connectors / PEP / runtimeConfig 摘要 + degraded[]（若有）
5. 签名信封（alg/purpose/keyId/signedAt/value、域分隔说明）
6. 右栏：EAAGP 11 项校验清单 + 校验结论与后续
7. 证据 vs 信任说明

### DLV-06 DSH 会话
1. 头部：会话 ACTIVE、Lease、固定 release rev、数据范围、不可切换版本
2. 左侧：对话区、Lease 剩余 TTL、输入框
3. 右栏：会话与 Lease（ID/sequence/TTL/epoch/续租）、固定版本（含 reason 与“不可换版本”）、工具子集（模式/ToolGrant）、数据范围与策略（dataScopes/dataFlowPolicy/offlinePolicy/PEP）
4. 头部操作：查看 Ready 证据、模拟租约过期（演示）、撤销授权并终止

### DLV-07 立即终止
1. 红色横幅：停止新调用、安全点、partial、证据保留、不显示为“正常完成”
2. 冻结的对话记录 + 系统终止消息（输入禁用、Lease REVOKED）
3. 终止时刻工具与证据（哈希）
4. 右栏：终止时间线、终止事实、用户可见影响、与离线差异提示

### DLV-08 离线挂起
1. 红色横幅：Lease 过期且无法续租，停止新工具调用
2. 只读对话 + 被拒绝消息 + 过期 TTL
3. 离线期间允许 / 禁止 / 恢复三栏
4. 右栏：Lease 过期事实、与主动终止的区别、恢复路径、安全边界说明

### DLV-09 Manifest 被取代
1. 红色横幅：SM_SUPERSEDED，停止装载/续租，不回退旧版
2. 装载前校验（7 项，5/7 通过：Manifest 未 SUPERSEDED 与 Lease 仍有效 → fail）
3. 被取代原因链（旧→新 Manifest/release 重新签发）
4. 同类失败对照（SUPERSEDED / RESOURCE_NOT_ELIGIBLE / UNSUPPORTED_VERSION / SIGNATURE_INVALID）
5. 右栏：下一步（只能新建会话）、资源不 eligible 的界面口径、审计

### DLV-C01 会话证据 P22
1. KPI（近 24h 会话、Ready/Degraded、装载失败、证据链完整率、证据保留）
2. 会话列表（筛选：全部/需关注/READY/DEGRADED/LOAD_FAILED/TERMINATED；会话状态/Ready/Lease）
3. 证据链详情（SessionManifest / ReadyEvidence / SessionLease 三列 + 证据链 trace + 失败清单）
4. 右栏：校验结论、审计事件、只读与授权说明

### DLV-C02 装载失败诊断
1. KPI（失败会话、强制项失败、可选降级、重试后成功、受影响资源）
2. 错误码分布（含 LOAD_MANDATORY_FAILED 子类）
3. 失败明细（错误码 / 失败项 / 说明 / 次数 / 资源 / 处置建议）
4. 右栏：执行器与资源健康、处置建议（只读）、边界

### DLV-C03 ReleaseManifest
1. Manifest 元数据（schema/release/role/runtimeRequirements/签名）
2. 类型化 entries（9，强制 7 / 可选 2，delivery）
3. 取代历史（不覆盖，保留历史）
4. 右栏：关联会话、签名信封、类型化交付说明、契约状态提示

### DLV-C04 SessionLease 监控
1. KPI（ACTIVE / ISSUED / 60s 内到期 / 撤销待生效 / 时钟偏差告警）
2. Lease 状态机（ISSUED→ACTIVE→seq+1→REVOKED/EXPIRED→OFFLINE_HALTED）
3. Lease 列表（ID/session/资源/status/seq/issuedAt/expiresAt/renewAfter/epoch/clockSkew）
4. 右栏：告警与处置、续租规则、与 policy_lease 的区别

## 6. 跨页面数据传递与状态关系

| 数据 | 来源 | 传递 | 使用页面 |
|---|---|---|---|
| `sessionId` | `POST /sessions`（E-01） | 全链路主键 | DLV-01～09、C01/C04 |
| `sessionManifestId` / digest | SessionManifest | DLV-01 → 02 → 05 → C01 | 装载、证据、审计 |
| `releaseManifestId` / digest | ReleaseManifest | DLV-02/05 → C01 → C03 | 固定版本证据链 |
| `resolvedVersion{releaseId,revision,digest,reason}` | SessionManifest | DLV-01/02/06/C01 | 版本固定展示 |
| `authorization{dataScopes,toolExecutionModes,dataFlowPolicy,offlinePolicy}` | SessionManifest | DLV-02/06/C01 | 能力裁剪、会话约束 |
| `entries[]`（typed） | ReleaseManifest ∩ Grant | DLV-02/03/04/C03 | 装载清单 |
| `loaded[]` / `degraded[]` | ReadyEvidence | DLV-05/05b/C01 | 证据与降级 |
| `lease{leaseId,nonce,sequence,expiresAt,renewAfter}` | SessionManifest / SessionLease | DLV-02/05/06/08/C01/C04 | Lease 状态 |
| `revocationEpoch` | SessionLease / 控制面 | DLV-06/07/C01/C04 | 撤销与终止 |
| 失败码 / requestId | EAAGP 错误响应 | DLV-03/05b/09/C02 | 诊断与恢复 |
| 审计事件 | 审计（SEC） | C01/C02 | 只读时间线 |

## 7. 全局元素

- DSH：标题栏（资源徽标 + `PROTOTYPE · 演示数据`）、左侧 rail（最近会话 / 会话交付链路 / 其他产品面占位）、主区标题+状态 pill。
- 治理控制台：深色顶栏（面包屑 + 租户 + 身份/权限）、左侧主导航（MKT/FLT/RUN/DELIV/SEC 分组；非本模块置灰）。
- 两端的“原型数据”标识常驻，避免把演示数据误读为事实。

## 8. 响应式与密度

| 宽度 | 行为 |
|---|---|
| ≥ 1440px | 设计目标视口；DSH 双栏（清单 + 摘要/侧卡）；控制台双栏（列表/明细 + 结论） |
| 1180–1439px | DSH 右栏移到主列下方；控制台右栏下移；表格允许横向滚动 |
| < 1180px | 原型不承诺完整适配；实施需按 DSH 客户端/控制台响应式规范另行验收 |

## 9. IA 评审要点

1. 会话交付链路是否“一条主线 + 明确分支”，用户是否始终知道“现在在哪一步、能不能进入会话”。
2. 强制/可选与 fail-closed 是否足够显眼，是否会被误读成“可以跳过”。
3. Ready 证据页的信息层级是否让“证据 → 校验 → Lease 激活”的因果关系清楚。
4. 会话页是否把“固定版本 / 工具子集 / 数据范围 / Lease / 终止”放在可快速确认的位置。
5. 管理端是否严格只读，是否与 DSH 端职责分离清楚。
6. 13 页是否有重复或缺失（尤其“装载中/失败/降级”三个近邻状态的区分）。

## 10. IA 追溯

| 依据 | 落点 |
|---|---|
| DD-24 固定版本 | 全局：DLV-01/02/06/C01 展示 resolvedVersion.reason；无版本选择入口 |
| DD-25 Tool/Policy/Runtime 强制 | DLV-02/03 的强制标记与失败阻断；清单最终边界待确认 |
| DD-26 三执行模式 | DLV-02 delivery/executionMode、DLV-06 工具子集（GATEWAY/LOCAL/CONNECTOR） |
| DD-27 secretRef | DLV-02 元数据只显示 secretRef；无明文凭证 |
| DD-28 Ready 证据 | DLV-05/05b、C01 |
| DD-29 两级 Manifest | DLV-01 摘要、C01/C03 |
| DD-30 8 步流程 | DLV-01 步骤条、DLV-02 装载、DLV-05 证据 |
| DD-31 失败/部分装载 | DLV-03/04（双策略）、C02 |
| M-07 立即终止 | DLV-07/08、C01 |
| ADR-11 会话资源交付 | 全包 |
