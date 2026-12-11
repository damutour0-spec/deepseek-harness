# DELIV 页面状态矩阵（UI State Matrix）

- 状态：DRAFT（待 Human 评审点三；未冻结）
- 上游：[ui-state-matrix（全局）](../ui-state-matrix.md)、[ready-evidence-schema §3/§5](../architect/ready-evidence-schema.md)、[Resource Manifest §7](../architect/resource-manifest-contract.md)
- 说明：本文件覆盖 DELIV 13 页的**正常/空/加载/错误/无权限/冲突/stale/UNKNOWN** 八类通用状态，以及会话交付特有的**装载/证据/Lease/终止**状态；原型可逐项复现（见 §6）。

## 1. 状态的统一表达规则

| 规则 | 要求 |
|---|---|
| 三重编码 | 每个状态 = 颜色 + 文本 + 符号/形状；不得只靠颜色（与全局 REQ-UI-006 一致） |
| 结论句 | 异常状态首屏必须有一句“发生了什么 + 能否继续”，不能只有错误码 |
| 允许动作 | 每个异常状态必须显式给出可执行动作（重试/重建/等待/联系），以及禁止动作 |
| 不误导 | UNKNOWN/降级/DEGRADED 不使用绿色；不出现“已完成/成功”字样 |
| 证据可核对 | ID/digest/时间用等宽字体，长值省略但保留 `title` 全值 |
| fail-closed | 强制项失败、证据无效、Lease 失效时不出现可进入会话的入口 |

**状态词汇表**

| 前缀 | 含义 | 使用页面 |
|---|---|---|
| S-N / S-L / S-E / S-X / S-D / S-C / S-S / S-U | 正常 / 加载 / 空 / 错误 / 无权限 / 冲突 / stale / UNKNOWN | 管理端与 DSH 通用 |
| S-CREATING | 创建会话、解析版本/依赖 | DLV-01 |
| S-MANIFEST-READY | Manifest 已签发/校验通过，可装载 | DLV-01 |
| S-LOADING | 类型化装载进行中 | DLV-02 |
| S-LOAD-FAILED | 强制项失败/验签失败/超时 → 不 Ready | DLV-03 |
| S-DEGRADED | 强制项通过 + 可选失败显式 → DEGRADED_READY | DLV-04 |
| S-READY | 证据校验通过 → Lease ACTIVE | DLV-05/06 |
| S-READY-EVIDENCE-INVALID | 证据绑定/签名/时钟/PEP 校验失败 | DLV-05b |
| S-ACTIVE | 会话可用 | DLV-06 |
| S-TERMINATING / S-TERMINATED | 终止中 → 已终止（partial） | DLV-07 |
| S-OFFLINE-HALTED | 租约过期且无法续租 | DLV-08 |
| S-SUPERSEDED | Manifest 被新件取代 | DLV-09 |
| S-RESOURCE-NOT-ELIGIBLE | 资源未注册/attestation 无效/被 suspend | DLV-09（说明） |
| S-MANIFEST-ISSUED / S-LEASE-ACTIVE / S-LEASE-REVOKED / S-LEASE-EXPIRED | 管理端证据链/Lease 状态 | C01/C04 |

## 2. 总矩阵（页面 × 状态）

> `●` = 原型已可复现；`○` = 设计已定义、原型未单独出图；`—` = 不适用。

| 页面 | N 正常 | L 加载 | E 空 | X 错误 | D 无权限 | C 冲突 | S stale | U UNKNOWN | DELIV 专属 |
|---|---|---|---|---|---|---|---|---|---|
| DLV-01 准备/校验 | — | ● S-CREATING | — | ○ MF_SIGNATURE_INVALID / MF_DIGEST_MISMATCH | ○ 资源身份不符 | ○ 幂等返回已有 session | ○ Manifest 将过期 | ○ resolve 原因未知 | ● S-MANIFEST-READY（校验清单全过） |
| DLV-02 装载清单 | — | ● S-LOADING | — | ○ LOAD_OPTIONAL_FAILED（→降级） | — | ○ 同键异载荷 409 | ○ 装载超时临近 | ○ entry 状态未知 | ● 强制/可选计数、门禁禁用 |
| DLV-03 装载失败 | — | ○ 重试装载中 | — | ● S-LOAD-FAILED | — | ○ 重试上限已达 | — | ○ 执行器健康 UNKNOWN | ● 失败明细 + 重试/放弃 |
| DLV-04 可选降级 | — | ○ 修复后重载 | — | ○ 可选资源仍失败 | — | ○ degraded 未声明 → 拒绝 | — | ○ 可选资源状态未知 | ● S-DEGRADED + DD-31 双策略 |
| DLV-05 Ready 证据 | ● S-READY | ○ 校验中 | — | ● 证据被拒绝 | ○ 非绑定资源读取 | ○ nonce 重放/sequence 不符 | ○ 证据将过期 | ○ 证据未上报 | ● S-READY-EVIDENCE-INVALID |
| DLV-06 会话 | ● S-ACTIVE | ○ 工具调用中 | ● 无消息（新会话） | ○ 工具调用失败 | ○ 工具 DENY（PEP） | ○ ToolGrant/版本冲突 | ○ Lease 临近到期 | ○ 工具结果 UNKNOWN | ● Lease TTL/sequence/epoch |
| DLV-07 终止 | — | ○ TERMINATING（安全点中） | — | ○ 终止请求失败 | — | ○ 已终止不可再终止 | — | ○ 安全点未确认 | ● S-TERMINATED(partial) |
| DLV-08 离线挂起 | — | ○ 重连中 | — | ○ 控制面不可达 | — | ○ 恢复后补记终止 | — | ○ 恢复时间未知 | ● S-OFFLINE-HALTED / LEASE_EXPIRED |
| DLV-09 被取代/资格 | — | ○ 校验中 | — | ● S-SUPERSEDED | ○ READY_RESOURCE_NOT_ELIGIBLE 403 | ○ 新旧 Manifest 并存 | — | ○ 取代原因未知 | ● 拒绝装载，只能新建会话 |
| DLV-C01 会话证据 | ● 列表+详情 | ○ 骨架 | ○ 无会话 | ○ 读取失败 | ○ 无 mkt.session.read | ○ 证据摘要与签发记录不一致 | ○ 证据将被归档 | ○ Ready 未上报 | ● 失败清单/证据链 trace |
| DLV-C02 失败诊断 | ● 聚合+明细 | ○ 骨架 | ○ 无失败 | ○ 聚合读取失败 | ○ 无权限 | ○ 重试期间状态变化 | — | ○ 执行器健康 UNKNOWN | ● 错误码分布/处置建议 |
| DLV-C03 ReleaseManifest | ● 元数据+entries | ○ 骨架 | ○ 无 entries（拒绝空强制清单） | ○ 读取失败 | ○ 无权限 | ○ 已被新件取代 | ○ 旧 window 内可读 | ○ 签名状态未知 | ● 取代历史/签名信封 |
| DLV-C04 Lease 监控 | ● 列表+状态机 | ○ 骨架 | ○ 无 Lease | ○ 读取失败 | ○ 无权限 | ○ 续租 sequence 冲突 | ○ 60s 内到期 | ○ clockSkew UNKNOWN | ● ACTIVE/ISSUED/REVOKED/EXPIRED/OFFLINE |

## 3. 逐状态详细表现

### 3.1 S-CREATING（DLV-01）

| 项 | 内容 |
|---|---|
| 触发 | 用户选择 Agent 启动会话；服务端解析版本/依赖/权限并签发 Manifest |
| 表现 | 蓝色 info 横幅“会话创建中”；7 项校验清单全绿；8 步进度停在 5/8；产物摘要只读 |
| 允许动作 | 等待；“开始装载”（校验全过时） |
| 禁止 | 输入会话内容；指定版本/digest；跳过校验 |
| 结果 | 全部通过 → S-MANIFEST-READY → S-LOADING；任一失败 → S-LOAD-FAILED（不创建可用会话） |

### 3.2 S-LOADING（DLV-02）

| 项 | 内容 |
|---|---|
| 触发 | Manifest 验签通过，按 delivery 通道逐项装载 |
| 表现 | KPI 强制/可选/失败/Lease；进度条 + 当前项；行级 spinner/`LOADED`/`PENDING`；门禁条红色/琥珀色 |
| 允许动作 | 等待；演示用“模拟失败/模拟降级”（生产不出现） |
| 禁止 | 输入；跳过未完成项；把 PENDING 显示为成功 |
| 完成条件 | 强制项全部 `LOADED`/`APPLIED` → 可生成 Ready；强制失败 → S-LOAD-FAILED；可选失败 → S-DEGRADED 路径 |

### 3.3 S-LOAD-FAILED（DLV-03）

| 项 | 内容 |
|---|---|
| 触发 | 强制 entry 缺失/digest 不符/执行器不可用/验签失败/超时 |
| 视觉 | 红色横幅 + 第 6 步红 + 失败资源卡（错误码 + 原因 + 是否可重试）+ 折叠的完整清单 |
| 用户动作 | 重试失败项（新 nonce、不变版本）；重新获取 Manifest；放弃会话（进入 LOAD_FAILED 终态） |
| 禁止 | “降级启动/跳过强制项/回退旧版本/先启动后补装” |
| 重试 | 上限 3 次（契约建议，参数待冻结）；每次尝试计数可见；超过则进入终态 |

### 3.4 S-DEGRADED（DLV-04，DD-31 PENDING）

| 项 | 内容 |
|---|---|
| 触发 | 强制项全部通过，可选资源失败且已写入 `degraded[]` |
| 视觉 | 琥珀横幅 + degraded 清单（类型/资源/状态/影响/证据）+ 可用能力变化 |
| 策略 A（契约建议） | 允许进入 ACTIVE：显示“可生成 Ready”，结果 `DEGRADED_READY`；降级影响与审计可见 |
| 策略 B（若 Human 定为不允许） | 页面显示“策略模拟：LOAD_FAILED”，生成 Ready 按钮禁用，Lease 不激活 |
| 禁止 | 静默降级；把 DEGRADED 显示为 READY；可选失败不声明 |

### 3.5 S-READY / S-READY-EVIDENCE-INVALID（DLV-05 / 05b）

| 项 | S-READY | S-READY-EVIDENCE-INVALID |
|---|---|---|
| 触发 | 11 项 EAAGP 校验全部通过 | 绑定/签名/PEP/runtimeConfig/时钟/重放任一失败 |
| 视觉 | 绿色横幅 + 证据四段 + 11 项全绿 + “进入会话” | 红色横幅 + 失败项 + 错误码（READY_NONCE_INVALID 等）+ 禁止进入 |
| Lease | ISSUED → ACTIVE | 保持 ISSUED/REVOKED，不激活 |
| 动作 | 进入会话 | 重新上报（新 nonce）；终止会话 |
| 禁止 | — | 复用 nonce、忽略签名、先激活后补证 |
| 复现 | `?shot=dv-05` | `?shot=dv-05b` |

### 3.6 S-ACTIVE（DLV-06）

| 项 | 内容 |
|---|---|
| 触发 | Ready 校验通过、Lease ACTIVE |
| 表现 | 会话头含 Lease/版本/数据范围；右侧固定版本、工具子集、数据范围、Lease TTL；输入可用 |
| 允许动作 | 发送消息、工具调用、查看证据、续租（演示）、撤销并终止 |
| 禁止 | 切换版本/指定 latest；超出 Grant 的工具或数据范围；无 ToolGrant 的 LOCAL 调用 |
| 临近到期 | TTL 显示为琥珀（<60s）；续租失败 → 降级提示，最终 OFFLINE_HALTED |
| 复现 | `?shot=dv-06` |

### 3.7 S-TERMINATING / S-TERMINATED（DLV-07）

| 项 | 内容 |
|---|---|
| 触发 | 撤权/停用/人工终止 → 控制面推送；或离线恢复后补记 |
| 表现 | 红色横幅；冻结对话；系统终止消息；Lease REVOKED；输入/发送禁用；时间线与 partial 标记 |
| 允许动作 | 查看证据、查看时间线、重新启动（新会话，重新授权） |
| 禁止 | 显示为“正常完成”；继续输入/调用工具；本会话内恢复授权；删除历史 |
| 复现 | `?shot=dv-07` |

### 3.8 S-OFFLINE-HALTED（DLV-08）

| 项 | 内容 |
|---|---|
| 触发 | 控制面不可达；`expiresAt + clockSkew(≤60s)` 后仍未续租 |
| 表现 | 红色横幅；Lease EXPIRED；只读会话；被拒绝的输入提示；离线允许/禁止/恢复三栏 |
| 允许动作 | 查看结果、导出本地证据摘要、重试连接、新建会话 |
| 禁止 | 新工具调用；高风险离线执行；伪造 Ready；离线续租 |
| 恢复 | 控制面恢复后补记 TERMINATED 并写审计；不自动复活 |
| 复现 | `?shot=dv-08` |

### 3.9 S-SUPERSEDED / S-RESOURCE-NOT-ELIGIBLE（DLV-09）

| 项 | S-SUPERSEDED | S-RESOURCE-NOT-ELIGIBLE |
|---|---|---|
| 触发 | 装载期间 Manifest 被新件取代 | 资源未注册 / attestation 过期 / tenant 不符 / suspend |
| 视觉 | 校验失败清单（Manifest 未 SUPERSEDED ✕）+ 原因链 | 资源资格失败说明（403）+ 处理入口 |
| 动作 | 新建会话（新 Manifest/新 nonce） | 重新注册/合规修复；联系资源管理员 |
| 禁止 | 继续装载/续租；回退旧版；复用旧 Manifest | 显示为可重试的“装载失败”；用旧证据绕过 |
| 复现 | `?shot=dv-09` | 本页“资源不 eligible 的界面”卡片（未单独出图） |

### 3.10 管理端状态（C01～C04）

| 状态 | 表现 | 动作 |
|---|---|---|
| S-N | 列表 + 明细 + 结论；证据链 trace | 筛选、切换会话、导出（再授权） |
| S-L | 卡片骨架/表格占位；不显示“0 条” | 等待 |
| S-E | 空状态解释（无会话/无失败/无 Lease），与读取失败区分 | 放宽筛选 |
| S-X | 读取失败面板 + requestId + 重试 | 重试 |
| S-D | 403 面板：缺少 `mkt.session.read` / `sec.audit.read` | 申请权限 |
| S-C | 证据摘要与签发记录不一致（如会话过期、证据被取代） | 刷新/查看审计；不手工改状态 |
| S-S | 旧 window 内可读、标记“将被归档”；> 保留期显示 410 | 导出需再授权 |
| S-U | Ready 未上报 / 执行器健康 UNKNOWN / clockSkew UNKNOWN | 明确显示 UNKNOWN，不显示成功 |

## 4. 状态与业务规则映射

| 状态 | 业务规则 | 依据 |
|---|---|---|
| S-LOADING 门禁 | 强制项未全部 LOADED 不可 Ready | DD-25、INV-06 |
| S-LOAD-FAILED | 强制失败 → 不 Ready、不启动、不回退旧版 | DD-31、INV-06 |
| S-DEGRADED | 可选降级必须显式、可审计；DD-31 待 Human | DD-31（PENDING） |
| S-READY | Ready 是签名证据，EAAGP 校验后才激活 Lease | DD-28、INV-07 |
| S-READY-EVIDENCE-INVALID | 签名/绑定/nonce/时钟不符 → 不激活 | ready-evidence §2/§5 |
| S-ACTIVE 版本 | 会话固定 Grant 版本，禁止 latest/客户端指定 | DD-24、INV-02 |
| S-ACTIVE 能力 | 能力 = Release ∩ Grant ∩ 租户策略，只减不增 | M-02、INV-05 |
| S-ACTIVE 工具 | Tool/Policy/Runtime 强制；三执行模式；LOCAL 需 ToolGrant+PEP | DD-25/26 |
| S-ACTIVE 数据 | dataScopes 不扩大；dataFlowPolicy 生效 | DD-27、INV-05 |
| S-TERMINATED | 撤权/停用/人工 → 立即终止（安全点、partial、证据保留） | M-07、OQ-30 |
| S-OFFLINE-HALTED | 低风险离线到期 fail-closed；高风险禁止离线 | OQ-38 A |
| S-SUPERSEDED | Manifest 不可变；取代后拒绝装载/续租 | INV-03、ready §6 |
| S-RESOURCE-NOT-ELIGIBLE | 资源资格失败 → 403 不 Ready | ready §5 第 4 步 |

## 5. 状态机

### 5.1 会话装载与就绪（与 ready-evidence-schema §3 一致）

```mermaid
stateDiagram-v2
  [*] --> SESSION_CREATING: 启动会话
  SESSION_CREATING --> MANIFEST_READY: 解析/签发成功
  SESSION_CREATING --> LOAD_FAILED: 解析/签发失败
  MANIFEST_READY --> LOADING: DSH 获取 Manifest 并验签
  LOADING --> READY: 证据校验通过 + Lease ACTIVE
  LOADING --> DEGRADED_READY: 强制通过 + 可选失败显式（DD-31 允许时）
  LOADING --> LOAD_FAILED: 强制失败/验签失败/超时/被取代
  READY --> ACTIVE: 进入会话
  DEGRADED_READY --> ACTIVE: 进入会话（若策略允许）
  DEGRADED_READY --> LOAD_FAILED: 若 DD-31 不允许降级
  ACTIVE --> TERMINATION_REQUESTED: 撤销/停用/人工/到期
  ACTIVE --> OFFLINE_HALTED: Lease 过期且无法续租
  TERMINATION_REQUESTED --> TERMINATING: 到达安全点
  TERMINATING --> TERMINATED: partial 标记
  LOAD_FAILED --> [*]
  TERMINATED --> [*]
  OFFLINE_HALTED --> TERMINATED: 恢复后补记终止
```

> `DEGRADED_READY → ACTIVE` 是否合法由 **DD-31** 决定（PENDING）。DLV-04 用策略开关演示两种结果。

### 5.2 SessionLease（与 resource-manifest-contract §5 一致）

```mermaid
stateDiagram-v2
  [*] --> ISSUED: 签发（Ready 前不得用于工具调用）
  ISSUED --> ACTIVE: Ready 证据校验通过
  ACTIVE --> ACTIVE: heartbeat 续租（sequence+1，旧 Lease superseded）
  ACTIVE --> REVOKED: 撤销（revocationEpoch+1）
  ACTIVE --> EXPIRED: 到期未续租
  EXPIRED --> OFFLINE_HALTED: 超过 clockSkew 仍不可达
  ISSUED --> REVOKED: 撤销/会话失败
  REVOKED --> [*]
  OFFLINE_HALTED --> TERMINATED: 恢复后补记
  TERMINATED --> [*]
```

**UI 映射**：DLV-06 显示 ACTIVE/sequence/TTL；DLV-07 REVOKED；DLV-08 EXPIRED/OFFLINE_HALTED；DLV-C04 全量监控。界面不提供手工状态迁移（无“强制续租/手工激活”）。

## 6. 原型状态复现清单

| 状态 | URL（`prototype/deliv-prototype.html`） |
|---|---|
| S-CREATING / Manifest 校验 | `?shot=dv-01` |
| S-LOADING（强制 3/7，可选 0/2） | `?shot=dv-02` |
| S-LOAD-FAILED（强制 6/7） | `?shot=dv-03` |
| S-DEGRADED（DD-31 允许） | `?shot=dv-04`；页面内切换“不允许” |
| S-READY（11/11） | `?shot=dv-05` |
| S-READY-EVIDENCE-INVALID（7/11） | `?shot=dv-05b`；或页面内“模拟证据被拒绝” |
| S-ACTIVE | `?shot=dv-06` |
| S-TERMINATED(partial) | `?shot=dv-07` |
| S-OFFLINE-HALTED | `?shot=dv-08` |
| S-SUPERSEDED | `?shot=dv-09` |
| C01 证据链 | `?shot=a1`（surface=admin 自动） |
| C02 失败诊断 | `?shot=a2` |
| C03 ReleaseManifest | `?shot=a3` |
| C04 Lease 监控 | `?shot=a4` |
| 自检 | `?selftest=1` 或 `?shot=selftest` |

> 截图复现需追加 `&shots=1`（关闭演示条/动画，供 headless 渲染）。

## 7. 走查判定标准

1. 13 页在各自主状态下均有**明确标题 + 状态 + 允许动作**，不存在“只有错误码没有出路”的页面。
2. 强制失败、可选降级、证据无效、被取代四类异常互不混淆；每类都有“能否继续”的结论句。
3. 任何状态下都不会出现“强制项失败仍可进入会话”的入口；`进入会话` 仅在证据校验通过后可用。
4. DEGRADED 不显示为 READY；UNKNOWN/降级不使用绿色。
5. 终止后不显示“正常完成”；离线挂起与主动终止分开呈现。
6. 管理端全部页面只读；导出必须提示再授权与审计。
7. 状态切换不产生重复提交/二次激活/静默改写历史。

## 8. DD-31 双策略（待 Human 决策）

| 策略 | DLV-04 表现 | 后续页面 | 影响 |
|---|---|---|---|
| A. 允许 DEGRADED → ACTIVE（契约建议） | 琥珀横幅 + degraded 清单 + “生成 Ready”可用 | DLV-05 `result=DEGRADED` → DLV-06 可用；可用能力下降 | 保留可用性，但要求显式记录与审计 |
| B. 不允许（DEGRADED → LOAD_FAILED） | 红色横幅 + “生成 Ready”禁用 + 修复/终止 | 不进入 DLV-06；证据 `result=FAILED`（或按最终契约定义） | 更严格，可能降低可用性 |

> 本包**不预设结论**，也不把策略 A 写成 Human 已确认。若 Human 选择 B，DLV-04 的默认态与状态机需改为“拒绝降级”，并同步更新 [ui-state-matrix](./ui-state-matrix.md) 与原型。

## 9. 未覆盖状态（明确边界）

- 多会话并发/多资源同屏时的列表容量与虚拟滚动（原型固定演示数据）。
- 真实网络抖动下的重试退避动画与重连进度。
- 资源门禁（未注册/attestation）完整页面——由 FLT/SEC/MKT 设计包覆盖，本包只给状态说明。
- 工具调用失败/参数约束拒绝的完整交互——由 GW 设计包主责，本包只展示会话内工具子集与证据引用。
- 管理端导出任务的异步进度与结果下载。
