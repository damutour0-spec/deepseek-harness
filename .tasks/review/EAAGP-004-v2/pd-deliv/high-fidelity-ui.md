# DELIV High-fidelity UI（高保真界面）

- 状态：DRAFT（待 Human 评审点二；未冻结）
- 上游：[Wireframe](./wireframe.md)、[Page Inventory / IA](./page-inventory-ia.md)、[High-fidelity UI（EAAGP 全局）](../high-fidelity-ui.md)
- 高保真来源：可交互原型 [prototype/deliv-prototype.html](./prototype/deliv-prototype.html) 的实机渲染（Edge headless，1440×900，`?shot=…&shots=1`）
- 截图目录：[assets/](./assets/)（15 张；每张均为原型实际渲染，不是手绘概念图）
- 数据性质：**PROTOTYPE 演示数据**；签名/digest/证据/Lease 均为演示值，不代表后端事实。

## 1. 设计语言与视觉规范

复用 EAAGP 控制台既有视觉体系（`console/src/App.css` CSS 变量与密度），DSH 客户端复用宿主 DSH 深色 rail + 浅色工作区；DELIV 不引入新主题。

| Token | 值 | 用途 |
|---|---|---|
| `--navy` | `#12141f` | 控制台顶栏/侧栏、DSH rail |
| `--canvas` | `#f4f5f6` | 工作区底色 |
| `--paper` | `#ffffff` | 卡片/表格/表单容器 |
| `--line` / `--line2` | `#dfe2e5` / `#c9cdd2` | 1px 分隔线、输入框边框 |
| `--ink` / `--muted` / `--subtle` | `#181818` / `#68707c` / `#8a919b` | 主文本 / 次要文本 / 辅助信息 |
| `--accent` | `#0f766e` | 选中态、进度、主强调（非成功语义） |
| 成功 | 绿 `#047857` / 底 `#d9f2e5` | READY / ACTIVE / LOADED / 完成 |
| 待处理/降级/UNKNOWN | 琥珀 `#b45309` / 底 `#fdf0d2` | DEGRADED / 临近到期 / 需关注 |
| 失败/风险/撤销 | 红 `#b91c1c` / 底 `#fde4e4` | LOAD_FAILED / REVOKED / EXPIRED / 证据无效 |
| 处理中/信息 | 蓝 `#1d4ed8` / 底 `#e3ebfd` | LOADING / ISSUED / 中性说明 |
| 字体 | Inter / PingFang SC / Microsoft YaHei，基准 12.5px（DSH）/ 12px（控制台） | 与控制台一致 |
| 等宽 | JetBrains Mono / Consolas | ID、digest、hash、时间、状态码 |
| 圆角 / 阴影 | 5px / 仅窗口阴影 | 信息密度优先 |

**视觉层次原则**

1. **结论先于细节**：每个异常页面首屏先给一句“发生了什么 + 能否继续”，再给错误码与明细。
2. **状态三重编码**：颜色 + 文本 + 符号（● / ✓ / ✕ / ⚠ / spinner），不依赖颜色（REQ-UI-006）。
3. **证据只读但可核对**：digest 用等宽小字并与对象 ID 成对出现；长值省略保留 `title` 全值。
4. **主操作唯一**：失败页主按钮=重试失败项；证据页主按钮=进入会话；管理端无写操作主按钮。
5. **危险操作弱化但明确**：“撤销授权并终止”为描边红按钮，二次确认（原型以直接动作演示）。
6. **禁止用绿色表达不确定**：DEGRADED/临近到期/UNKNOWN 一律 amber；红色只用于失败/撤销/终止。

**桌面栅格**：1440 视口下 DSH 内容区 1156px（rail 218 + padding 36 + 边框 2）；异常页/证据页双栏 = `1fr + 336px`，会话页 = `1fr + 344px`；控制台主列 + 414px 侧列。

## 2. 关键界面截图与说明

### 2.1 DLV-01 会话准备 · Manifest 校验

![DLV-01 会话准备 / Manifest 校验](assets/01-manifest-verify.png)

- 蓝色横幅说明“创建会话中”，并明确 **验签失败即 LOAD_FAILED**；8 步进度停在 STEP 5，用户知道“还没到会话”。
- 7 项装载前校验（schemaVersion / contentDigest / Ed25519 / audience+tenant / Lease 未过期+nonce / entry digest / 非 latest）逐项 ✓，全部通过才出现“开始装载”。
- 右栏 SessionManifest 摘要把 `resolvedVersion.reason=GRANT_PINNED`、工具执行模式、数据范围、revocationEpoch、签名密钥放在一屏；底部明确“不含明文凭证、只有 secretRef”。
- 右下“边界”提示：界面不提供“指定版本/digest”入口、不回退 latest（DD-24）。

### 2.2 DLV-02 类型化装载清单（强制 / 可选）

![DLV-02 类型化装载清单](assets/02-loading.png)

- KPI 区把“强制 3/7、可选 0/2、失败 0、Lease ISSUED”并列，避免把“装载中”误读为“可用”。
- 清单按 type 分组顺序（ROLE→SKILL→TOOL→KB→POLICY→MODEL→MEMORY→RUNTIME），每行含 ref·version·digest、delivery（LOCAL 工具显示 `CONFIG / LOCAL`）与强制/可选 tag；行内 spinner 表示进行中。
- 右栏“Manifest 与租约”展示 manifestDigest、固定版本 reason、Lease ISSUED（Ready 前不激活）、nonce、PEP 要求；“能力裁剪链”用 3→2→1 展示 Release→Grant→会话只减不增。
- 门禁条（红）：强制项未完成 → 不允许输入、不允许“先启动后补装”。

### 2.3 DLV-03 装载失败（强制项 fail-closed）

![DLV-03 装载失败](assets/03-load-failed.png)

- 红色横幅给出结论“强制资源 1 项失败（6/7）”，并连续列出 4 条禁止（不进入会话 / 不先启动后补装 / 不回退旧版 / 不静默降级）。
- 失败卡展示：`tool.local.excel-process@1.0.0`、`LOAD_MANDATORY_FAILED`、`MKT_TOOL_EXECUTOR_UNAVAILABLE`、执行器 2.0.0 < 要求 3.0.0、entry digest、schemaDigest、失败阶段、是否可重试。
- 完整 9 项清单折叠为“▸ 全部资源状态（展开查看）”，让首屏聚焦“为什么失败 + 怎么办”；本页**没有任何“进入会话/降级”入口**。
- 右栏“为什么不能 Ready”四条规则（强制项、Lease、其余就绪、未换版本）+“重试与终态”（上限 3 次/第 1 次/换 nonce/120s/终态/审计），与契约 §7/§10 对应。

### 2.4 DLV-04 可选降级（DEGRADED_READY，DD-31 待决）

![DLV-04 可选降级](assets/04-degraded.png)

- 琥珀横幅明确“强制 7/7 通过，可选 1 项失败且已显式记录”，并标注 **DD-31 PENDING、最终以 Human 决策为准**。
- 页面提供策略开关（允许 / 不允许）演示两种结果；选择“不允许”时横幅转红、生成 Ready 禁用（原型内可切换，不预设结论）。
- degraded 表显示 KB `kb.qms.sop`、`FAILED`、影响“检索不可用，降级为无 KB”、证据“写入 degraded[]”；下方说明“未声明即视为隐瞒，EAAGP 拒绝 Ready”。
- 右栏 Ready 预览 `result=DEGRADED` 与“降级后可用能力”，确保用户知道会话仍可用但能力下降。

### 2.5 DLV-05 Ready 证据（校验通过）

![DLV-05 Ready 证据](assets/05-ready-evidence.png)

- 绿色横幅：证据有效、Lease ISSUED→ACTIVE、证据摘要入审计（保留期 ≥180 天，待 SEC 确认）；并给出 manifestDigest/sequence/nonce 绑定摘要。
- 左列四段：证据绑定（session/manifest/lease/nonce/sequence/resource/attestation/skew/result/窗口）→ loaded[] 逐项回执（9 项）→ connectors/PEP/runtimeConfig → 签名信封。
- 右列 11 项 EAAGP 校验清单（与 ready-evidence-schema §5 对齐）逐项 ✓；下方“校验结论与后续”给出 Lease/续租/撤销。
- 明确“证据 vs 信任”：界面展示证据与校验，不宣称安全承诺；原型不做真实密码学运算。

### 2.6 DLV-05b Ready 证据被拒绝

![DLV-05b Ready 证据被拒绝](assets/05b-ready-evidence-invalid.png)

- 红色横幅：Lease 未激活（保持 ISSUED/REVOKED），会话不可用；错误 `READY_NONCE_INVALID / READY_SIGNATURE_INVALID / READY_CLOCK_SKEW`；要求重新上报（新 nonce），禁止先激活后补证。
- 校验清单 7/11：第 2、3、9、11 项失败，其余通过——让用户/审计能定位“是绑定/签名/时钟问题”，而不是笼统“失败”。
- 动作仅“重新上报（换 nonce）/ 终止会话”。

### 2.7 DLV-06 DSH 会话（固定版本 / 工具子集 / 数据范围 / Lease）

![DLV-06 DSH 会话](assets/06-session.png)

- 会话头常驻 `Lease ACTIVE / sessionId / leaseId / rev3 / 数据范围 / GRANT_PINNED`，并注明“会话内不可切换版本”。
- 对话区工具调用返回带哈希证据（argsHash/resultHash），体现“证据先于信任”。
- 右栏四卡：会话与 Lease（sequence、TTL、renewAfter、epoch、手动续租演示）→ 固定版本（releaseId、resolvedVersion、reason、客户端不可换版本）→ 工具子集（CONNECTOR MES / LOCAL 本地 Excel + ToolGrant 状态）→ 数据范围与策略（dataScopes、dataFlowPolicy、offlinePolicy、高风险离线禁止、PEP）。
- 头部“撤销授权并终止”为唯一危险操作；另有“查看 Ready 证据”“模拟租约过期（演示）”。

### 2.8 DLV-07 立即终止（TERMINATED partial）

![DLV-07 立即终止](assets/07-terminated.png)

- 红色横幅：停止新消息/新工具调用、当前调用完成到安全点、partial 标记、历史不改写、不显示为“正常完成”；附终止请求/安全点/完成时间。
- 冻结的对话记录保留用户与助手消息，系统终止消息说明“Lease 失效、后续 DENY、partial 终止”；输入与发送禁用、TTL 归零。
- 下方“终止时刻的工具与证据”用哈希记录（MES SUCCESS / 本地 Excel SAFE_POINT），说明不硬杀、外部副作用补偿。
- 右栏终止时间线（请求→Lease REVOKED→安全点→TERMINATED）、终止事实、用户可见影响（能看历史/不能继续/不能本会话恢复）。

### 2.9 DLV-08 离线挂起（OFFLINE_HALTED）

![DLV-08 离线挂起](assets/08-offline-halted.png)

- 红色横幅：Lease 过期且无法续租 → 停止所有新工具调用（fail-closed）；高风险工具离线禁止；标注 expiresAt + skew 与本地时间。
- 只读对话 + 被拒绝的请求 + 过期 TTL；输入禁用。
- “离线期间允许 / 禁止 / 恢复”三栏：允许看结果/导出摘要；禁止新调用/高风险离线；恢复后补记终止/新会话需新 Manifest。
- 右栏区分“主动终止”与“离线挂起”，避免把网络故障误读为人工撤销；恢复路径明确“不自动复活、不伪造 Ready”。

### 2.10 DLV-09 Manifest 被取代 / 资源资格失败

![DLV-09 Manifest 被取代](assets/09-manifest-superseded.png)

- 红色横幅：装载期间 Manifest 被新件取代，停止装载/续租、不进入会话、不回退旧版；给出旧/新 digest 与原因（Release 重新签发 rev3→rev4）。
- 装载前校验 5/7：`Manifest 未 SUPERSEDED`（✕）与 `Lease 仍有效但不得继续装载`（✕）被单独标红，其余通过 → 指向明确。
- 被取代原因链（rmf…A1A → rev3 → 重新签发 → rmf…B2B → rev4）；同类失败对照（SUPERSEDED / RESOURCE_NOT_ELIGIBLE / UNSUPPORTED_VERSION / SIGNATURE_INVALID）。
- 右栏“下一步”只允许新建会话（新 Manifest/新 nonce）；“资源不 eligible 的界面”给出状态、显示、动作、禁止项。

### 2.11 DLV-C01 会话证据 P22（治理控制台）

![DLV-C01 会话证据](assets/10-admin-session-evidence.png)

- KPI 条（近 24h 会话 128 / Ready·Degraded 121 / 装载失败 15 / 证据链完整率 94.5% / 证据保留 ≥180d 待 SEC）。
- 会话列表含状态、Ready、Lease、更新时间；点击行切换下方“证据链详情”，三列分别展示 SessionManifest / ReadyEvidence / SessionLease 与证据链 trace。
- 右栏“校验结论”（证据链完整 → Lease 已激活）+ 审计事件时间线 + 只读/再授权说明；不提供任何写操作。

### 2.12 DLV-C02 装载失败诊断

![DLV-C02 装载失败诊断](assets/11-admin-load-diagnosis.png)

- KPI（失败会话 15 / 强制项失败 11 / 可选降级 4 / 重试后成功 8 / 受影响资源 3）。
- 错误码分布按子因拆分（执行器 / digest），失败明细给出失败项、说明、次数、资源、处置建议；脚注说明“可选降级不计入失败”。
- 右栏“执行器与资源健康”（本地执行器 2.0.0 不满足、connector.qms 失败率 12%、dsh-07 时钟偏差 82,000ms）+ 只读处置建议 + 边界（不提供强制 Ready/跳过验签/伪造证据）。

### 2.13 DLV-C03 ReleaseManifest 详情

![DLV-C03 ReleaseManifest](assets/12-admin-release-manifest.png)

- 元数据三列（schema/release/role、digests/compiler/createdAt、runtimeRequirements/签名）；说明“Manifest 是索引不是压缩包，digest 覆盖 entries”。
- 9 个类型化 entries 表（类型/ref/version/delivery/强制/digest）；取代历史链（rev2 SUPERSEDED → rev3 ACTIVE）；右栏关联会话、签名信封、四种交付通道说明、契约状态提示。

### 2.14 DLV-C04 SessionLease 监控

![DLV-C04 SessionLease 监控](assets/13-admin-lease-monitor.png)

- KPI（ACTIVE 96 / ISSUED 2 / 60s 内到期 3 / 撤销待生效 1 / 时钟偏差告警 1）。
- Lease 状态机条 + 列表（leaseId/session/资源/status/sequence/issuedAt/expiresAt/renewAfter/epoch/clockSkew；82,000ms 标红）；筛选可切换。
- 右栏告警与处置（dsh-07 时钟偏差、3 个到期、1 个撤销待安全点、1 个 ISSUED 超 5 分钟）+ 续租规则 + 与 policy_lease 的区别。

### 2.15 原型自检（可执行性证据）

![DELIV 原型自检](assets/14-selftest.png)

- 21 / 21 PASS：强制失败不可 Ready、可选失败显式 DEGRADED、证据绑定/篡改/重放/PEP/runtimeConfig/时钟/强制项缺失拒绝、Lease 只由证据激活、终止 REVOKED、离线 fail-closed、工具子集与数据范围只减不增、被取代不可重试、版本固定。
- 该自检只证明**原型状态逻辑可运行**，不是后端联调或验收证据；未执行项见 [screenshot-evidence](./screenshot-evidence.md) §5。

## 3. 关键组件规范

| 组件 | 规格 | 使用位置 |
|---|---|---|
| 状态 Pill | 20px 高、圆点+文本、语义色底；文本可独立理解（READY / LOAD_FAILED / ISSUED / EXPIRED…） | 全页面 |
| 结论横幅 | 图标 + 结论句 + 细节行；四色（info/ok/warn/danger）；异常必须给“能否继续” | DLV-01~09、C01~C04 |
| 8 步进度条 | 8 段等宽；done 绿 / now 青下划线 / fail 红；每段含步骤名与关键对象 | DLV-01~05 |
| KPI 条 | 4 格（DSH）/ 5 格（控制台），label 9px + mono 16px 数值 | DLV-02~04、C01~C04 |
| 装载行 | 5 列网格：类型 / ref·version·digest / delivery·mode / 强制|可选 / 状态；失败行浅红底 + 错误行 | DLV-02/03/04 |
| 强制/可选 Tag | `强制` 红描边、`可选` 灰描边；与计数（7/7、0/2）一致 | DLV-02~04 |
| 能力裁剪链 | 四行三列（Release / Grant / 会话生效），末列加粗青色 | DLV-02、DLV-06 |
| 证据卡 | 绑定 kv + loaded[] 表 + connectors/PEP/runtimeConfig 三栏 + 签名信封等宽块 | DLV-05/05b、C01 |
| 校验清单 | 11 行；✓ 绿 / ✕ 红；每行含规则名与判定依据 | DLV-05/05b |
| Lease 卡 | 状态 + sequence + TTL 条（绿/琥珀/灰）+ renewAfter + epoch | DLV-06/08、C04 |
| 工具子集行 | 模式 chip（GATEWAY 蓝 / LOCAL 琥珀 / CONNECTOR 青）+ 名称 + ToolGrant 状态 | DLV-06 |
| 终止时间线 | done 绿 / now 琥珀 / err 红圆点 + 时间 + 说明 | DLV-07 |
| 空/错误/无权限面板 | 图形 + 标题 + 解释 + 恢复动作；错误附 requestId | C01~C04、DLV-06 空会话 |
| 折叠区块 | `▸ 全部资源状态（展开查看）`；默认收起，避免失败页首屏过长 | DLV-03 |

## 4. 可访问性与可读性

- 文本与背景对比度满足常规正文可读；状态不只靠颜色（文字 + 符号 + 颜色）。
- 交互控件高度 26–31px；表格行可键盘聚焦（原型保留原生 button/input/summary）。
- 关键 ID/digest 用等宽字体；长值省略 + `title` 全值，避免溢出且可核对。
- 表格在窄屏允许横向滚动，不隐藏状态/Lease/强制列。
- 禁用按钮旁有原因文本（如“强制项未完成前不允许输入”），不依赖 tooltip 单独传达。
- 失败页不做“红色闪烁”等干扰性动效；spinner 在截图模式冻结。

## 5. 响应式

| 宽度 | 行为 |
|---|---|
| ≥ 1440px | 设计目标；双栏（清单/会话 + 侧卡/校验） |
| 1180–1439px | DSH 侧栏移到主列下方；控制台右侧结论列下移；表格横向滚动 |
| < 1180px | 原型按桌面优先不做完整适配；实施按宿主 DSH/控制台规范另行验收 |

## 6. 与既有设计包的关系与差异

| 既有材料 | 本包关系 |
|---|---|
| [EAAGP-004-v2 high-fidelity-ui](../high-fidelity-ui.md) §2.20~2.26（DSH 4 步最小链路） | 本包**替换/深化** 会话交付段：从“4 张简化页”扩展为 9 页完整状态机（含证据拒绝、被取代、离线、降级双策略） |
| [ui-state-matrix](../ui-state-matrix.md) §8 会话资源装载状态 | 本包补齐逐页矩阵、状态机、复现 URL、判定标准；状态名与全局一致 |
| [wireframe](../wireframe.md) §14 | 本包细化为 13 页结构线框 + 状态线框 |
| [design-handoff](../design-handoff.md) §10 | 本包补齐页面→读模型→API/Action 映射与字段来源、失败码映射、待回填清单 |
| 管理端 P22“会话证据” | 本包给出可评审高保真（C01~C04），并明确只读与再授权边界 |

**避免的旧包问题**：不把多个状态塞进一张图；每页独立实机截图；字段均有 schema 来源；异常状态均给恢复路径；不只展示 happy path。

## 7. 评审提示

- 重点看：DLV-03 的 fail-closed 是否“没有后门”；DLV-04 的降级是否“显式可审计”；DLV-05 的校验因果是否清楚；DLV-06 的版本/工具/数据/Lease 是否一眼可确认；DLV-07/08 的终止与离线是否区分。
- 所有截图可用 `?shot=<page>&shots=1` 重新生成；命令见 [interactive-prototype](./interactive-prototype.md) §5 与 [screenshot-evidence](./screenshot-evidence.md) §2。
