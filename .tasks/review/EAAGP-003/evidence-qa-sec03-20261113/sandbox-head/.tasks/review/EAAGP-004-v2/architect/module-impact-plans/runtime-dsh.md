# 板块影响方案：Runtime / DSH（运行时与消费端）

- 文档状态：`proposed`（T3 板块影响方案；**不构成实施授权，不修改共享契约/生产代码**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待 Manager 指定（Runtime/DSH 主责 Developer）
- 依据：[架构影响分析-v2.1](../../../../../docs/architecture/架构影响分析-v2.1.md)、[adr-drafts.md](../adr-drafts.md) ADR-8/10/11/12/14、[resource-manifest-contract.md](../resource-manifest-contract.md)、[ready-evidence-schema.md](../ready-evidence-schema.md)、[tool-execution-modes.md](../tool-execution-modes.md)、[immediate-termination.md](../immediate-termination.md)
- 基线：`governance/src/compiler.ts`、`dsh-sdk-adapter.ts`、`bundles/{skill-registry,permission-pep,sdk-preset-binding}`、`node-agent/node-agent.mjs`、`presets/pmc-planning.yml`、DSH `0.2.1-rc.3`

## 1. 受影响对象 / 契约 / API / 数据

| 项 | 影响 | 说明 |
|---|---|---|
| 编译产物 preset（TG-10） | **改造** | preset id 版本化；config 保留 roleId；激活证据含 presetVersion+artifactDigest；旧 artifact 兼容 |
| `skill-registry`（TG-12） | **改造** | 按 skillId+version+digest 拉取内容、复算 digest、会话级过滤；不再 `content` 无校验直出；忽略未授权 skill |
| `permission-pep` | **扩展** | 静态 preset allowlist 与会话 overlay 取交集；参数/路径/命令约束；ToolGrant 校验；终止/epoch 缓存 |
| 新增 `session-overlay` bundle（TG-11） | **新增** | 读取签名 SessionManifest，安装会话级工具/Skill/上下文过滤；不写全局目录 |
| `sdk-preset-binding` | 可能小改 | 若需携带会话上下文/版本信息 |
| `node-agent` | **扩展** | 会话创建/Manifest 获取/Ready 上报/心跳 v2/资源注册/终止处理/证据回传；执行任务仍走现有轮询 |
| DSH SDK seam | 扩展 | `--patch` 按 artifact；会话级注入/工具取消能力待验证（V-01） |
| Artifact 激活/回滚 | 小改 | 版本化 preset 后激活证据需绑定 artifactDigest；`active.json/previous.json` 保留 |
| 本地工具执行器 | 扩展 | 工具模式 LOCAL 的 executor/参数约束/证据签名/取消 |
| 离线策略 | 新增 | Lease TTL/revocationEpoch/证据补传/高风险 FORBIDDEN |
| 配置 | 扩展 | 资源 ID、证书/密钥、信任库、overlay 开关、feature flags |

**关键判断**：Runtime/DSH 是**交付与执行的最后落地层**；平台契约能否成立取决于 DSH 能力（agent 级注入、工具取消、证据签名）——这些是**待验证项 V-01/V-02**，不是既定事实。

## 2. 需新增/修改的契约（proposed）

| 契约 | 内容 | 状态 |
|---|---|---|
| RT-EXT-01 版本化 preset 契约（TG-10） | preset id = `preset-${roleId}-${releaseDigest12}`；config.roleId；presetVersion；激活证据 `{presetId,presetVersion,artifactDigest}`；冲突拒绝 | proposed |
| RT-EXT-02 会话 overlay 契约（TG-11） | 输入签名 SessionManifest；安装 agent 级 allowlist（与 preset 交集）；失败 fail-closed；不写全局 | proposed |
| RT-EXT-03 Manifest Loader 契约 | 验签/版本检查/按 delivery 拉取/内容 digest 复核/强制项判定/上报 Ready | proposed |
| RT-EXT-04 Skill 内容契约（TG-12） | skillVersion + contentDigest + filesDigest + entry；provider 过滤；只读挂载 | proposed |
| RT-EXT-05 ToolGrant/本地 PEP 契约 | 验签/TTL/audience/schema/参数/次数/epoch；证据签名/链式哈希 | proposed |
| RT-EXT-06 终止/取消契约 | 终止推送/安全点 SP0–SP3/工具取消/partial 上报/离线 halt | proposed |
| RT-EXT-07 资源注册/复证契约 | mTLS+节点 Ed25519 挑战、attestationDigest、心跳容量、复证 TTL | proposed |
| RT-EXT-08 证据签名/信任库 | 资源身份密钥、purpose、信任库分发/轮换 | proposed |

## 3. 是否触发已冻结设计（C-01～C-07）返工

| 门禁 | 影响 | 结论 |
|---|---|---|
| C-01 Action | 资源注册/会话/工具执行新增 Action（SEC 注册） | 不返工 |
| C-02 Principal/Decision | DSHResource 作为资源 Principal；本地 PEP 的决策证据需映射统一 Decision | **需对齐**（SEC 主导 C-02 扩展） |
| C-03 审批 | 逐次审批的本地证据需回传审批 ID；不改变审批模型 | 不返工（消费方） |
| C-04 撤权 | 运行中会话/工具终止；离线 fail-closed 需与 H-SEC-02 政策一致 | 需对齐（不返工） |
| C-05 幂等/canonical | 证据/Manifest/ToolGrant canonical 与幂等；共享向量新增 | 不返工，扩展向量 |
| C-06 闭包/Artifact digest | 节点激活/证据必须绑定 Release/Artifact digest（现状已有 `verifyReleaseSignature`） | 不返工（已具备基础） |
| C-07 Migration | Runtime 无 DB 迁移；配置/协议变更需排序 | 不返工 |

**结论**：Runtime/DSH **不触发已冻结设计返工**；但它是 **TG-10～13 的实现主场**，且强依赖 DSH 能力验证（V-01/V-02）。若 DSH 不支持会话级注入/工具取消，需备选方案（每会话进程隔离/仅控制面过滤）——属于设计变更，需 ADR。

## 4. 实施顺序与依赖

1. **RT-0 能力探测（前置）**：验证 DSH `0.2.1-rc.3` 的 agent 级注入、工具取消、会话上下文、同 preset id 合并语义（V-01/V-02）。
2. **RT-1**：TG-12 Skill 内容寻址 + skill-registry 改造。
3. **RT-2**：TG-10 版本化 preset + 激活证据。
4. **RT-3**：TG-11 session-overlay bundle（依赖 RT-0 结论）。
5. **RT-4**：资源注册/attestation + 心跳 v2（node-agent）。
6. **RT-5**：Manifest Loader + Ready 证据签名/上报。
7. **RT-6**：ToolGrant/本地 PEP/参数约束/证据。
8. **RT-7**：终止/取消/安全点/离线 fail-closed。
9. **RT-8**：证据补传/对账/审计接入。

**依赖**：ERC/RBR（Manifest/Release digest）、SEC（密钥/信任库/资源证明）、FLT（资源注册）、MKT（会话/工具契约）、Human（OQ-30/37/38/42）。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| DSH 不支持会话级注入（V-01） | 先探测；备选每会话进程/仅控制面过滤（需 ADR） | 回退到 preset 基线 allowlist（功能降级，不降低 PEP 强制） |
| 同 preset id 合并语义不确定（V-02） | 实验验证；必要时 profile 隔离 | 回退旧 preset id，单版本运行 |
| 工具调用不可取消 | 安全点按 SP1/SP3；标记 sideEffectUnknown | 提高宽限/人工补偿 |
| 版本化 preset 破坏升级路径（D3） | 纯插件 + 兼容读取；不 fork DSH | 关闭 `runtime.versionedPreset` |
| 节点协议变更加重运维 | 优先复用轮询/心跳；注册/复证最小新增 | 关闭资源门禁/overlay |
| 离线证据补传失败 | 本地 outbox + 告警 + 对账 | 人工补证/审计 |
| Windows 沙箱/本地工具限制 | 受管设备/专用 worker；参数白名单 | 禁用 LOCAL，回退 GATEWAY/CONNECTOR |

## 6. 待 Human/SEC 决策项

| ID | 事项 | 决策人 |
|---|---|---|
| V-01/V-02 | DSH 能力探测结论（会话注入/工具取消/preset 合并） | Architect + DSH Owner（技术验证，不是业务决策） |
| OQ-29 | 资源 attestation 机制 | SEC + Human |
| OQ-30 | 安全点/补偿/partial | Human + SEC |
| OQ-37/38 | 本地工具范围/参数约束/证据粒度/离线 | Human + SEC |
| OQ-42 | 签名密钥/信任库/轮换 | Human + SEC |
| OQ-43 | 装载超时/重试/PARTIAL | Human |
| — | 节点协议是否新增注册/复证/容量/终止通道 | Manager + DSH/FLT |
| — | DSH 客户端发行方式（独立窗口/桌面/Web） | Human + PD + DSH |

## 7. NOT RUN

- 未修改 `bundles/`、`node-agent/`、`compiler.ts`、`dsh-sdk-adapter.ts`、`presets/`；未新增 bundle。
- 未在真实 DSH 上验证 TG-10/11/12/13、工具取消、Ready 证据签名、离线策略。
- V-01/V-02 为显式待验证项；不得将设计假设当作 DSH 已支持能力。
