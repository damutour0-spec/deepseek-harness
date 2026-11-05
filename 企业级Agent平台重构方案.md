# 基于 DeepSeek Harness 架构重构企业级 Agent 平台 — 方案

> 面向场景：以 DSH 的组合式插件架构为底座，构建企业级 Agent 平台，
> 覆盖**企业数据接入**（ERP / MES / API / 数据库 / 知识库）、**权限与合规**、
> **多 Agent 协调**。本文基于本机 `@deepseek-ai/dsh@0.1.0-rc.7` 实际源码能力撰写。

---

## 一、为什么 DSH 适合做企业底座（能力盘点）

DSH 不是"一个 Agent"，而是一个**插件化 Agent 运行时 + 组合式配置体系**。
对企业而言，真正值钱的是它已经内建的一套"接缝（seam）抽象"：

| 接缝（ctx.*） | 包 | 企业价值 |
|---|---|---|
| `ctx.credentials` | dsh-credentials / -local | 凭据与代码解耦：引用式解析，可对接企业密钥库（Vault/KMS） |
| `ctx.settings` | dsh-settings-file | 用户/租户级配置，热重载 |
| `ctx.sandbox` + `ctx.approval` | dsh-sandbox-* / dsh-user-approval | 进程隔离 + 一次性审批，权限兜底 |
| `ctx.subagents` | dsh-subagent 家族 | 多 Agent 委派：spawn/fork、可续会话、深度限制、**策略继承且不可扩权** |
| `ctx.workflowEngine` | dsh-workflow / -worker-thread | 脚本化多 Agent 编排（pipeline/parallel、并发上限） |
| `ctx.tools` | dsh-tools + dsh-mcp-client | 统一工具注册表；**MCP 服务器即插即用** |
| `ctx.sessionQuery` | dsh-session-query-sqlite | 会话全文检索（SQLite FTS5） |
| `ctx.storage` | dsh-storage-* | 命名后端 KV/域数据，可换 Redis/PG 实现 |
| `ctx.llm` + `ctx.tokenMeter` | dsh-llm-* / token-meter | 多模型适配器、token 计量（成本核算基础） |
| 遥测 | dsh-session-telemetry-otel | 审计/观测已预留 OTel 通道 |

同时自带工程级保障：**配置分层覆盖**（bundle → 用户 → 运行时 patch）、
**HMR 热重载**、工具调用超时/重试、重复调用守卫、上下文压缩与溢出存储、
模型请求前的**持久化检查点**、KV-cache 友好的前缀稳定设计。

**架构对应关系（直接复用）**：

| DSH 概念 | 企业平台映射 |
|---|---|
| profile（组合包叠加） | 产品线/客户/租户的 Agent 能力基线 |
| agent preset（standard/code/minimal） | 岗位角色（分析师、运维、客服…）的工具面 |
| bundle（dsh-base/web-app/headless） | 部署形态：核心服务 / Web 控制台 / 批量任务 |
| 插件（Cordis） | 企业能力单元：连接器、策略、审计、编排 |
| 会话（事件溯源 JSONL + 检查点） | 审计留痕与断点续跑的数据基础 |

---

## 二、企业数据接入：ERP / MES / API / 数据库 / 知识库

### 2.1 总体策略：MCP 优先 + 原生插件补充 + 统一数据网关

```
┌────────────────────────── Agent 平面（每会话 preset 决定工具面） ──────────────────────────┐
│  tools: read_file  web_search  mcp__erp__get_order  mcp__mes__line_status  db__query ...   │
└───────────────┬──────────────────────────────────────────┬────────────────────────────────┘
        ctx.tools 注册表（统一命名空间，mcp__<server>__<tool>）
┌───────────────▼─────────────────────┐   ┌─────────────────▼─────────────────────┐
│  dsh-mcp-client 桥（每服务器一实例） │   │  企业原生插件（Cordis 自定义）        │
│  stdio / streamable-http            │   │  高吞吐/强事务/需深度缓存时用          │
└───────────────┬─────────────────────┘   └─────────────────┬─────────────────────┘
                │                                           │
        ┌───────▼───────────────────────────────────────────▼───────┐
        │        企业数据网关（自建，见 2.4）：身份/行级权限/脱敏/限流/审计      │
        └───────┬───────────────────┬───────────────────┬───────────┘
     ┌──────────▼──────┐   ┌────────▼────────┐   ┌───────▼────────┐
     │ ERP / MES 连接器 │   │ API 网关/ESB     │   │ 数据库（SQL/向量）│
     └─────────────────┘   └─────────────────┘   └────────────────┘
```

### 2.2 MCP 桥（推荐主路径）— 已验证能力

`dsh-mcp-client` 已是生产级：
- 传输：`stdio`（本地进程）或 `streamable-http`（远程服务），**每服务器一个插件实例**，天然模块化
- 工具以 `mcp__<serverName>__<rawName>` 命名空间注册进 `ctx.tools`，多系统同名工具不冲突
- 断线指数退避重连、`tools/list_changed` 热同步、世代级注册/回滚（不会残留半套工具）
- 连接/发现/调用超时与中止信号
- 对应企业系统：ERP（SAP/Oracle ECC）、MES、HR、CRM、票务——只要该厂商/自研提供 MCP 服务器即可接入；没有 MCP 的，用**薄包装**把 REST/SOAP/DB 包成 MCP 服务器，一次接入、多 Agent 平台复用（也符合行业趋势：Claude/Codex 同形状命名）

### 2.3 原生插件（补充路径）

MCP 覆盖不了的场景写 Cordis 插件，挂在 host 平面或 per-preset：
- 高吞吐查询（需连接池、结果缓存、批量）
- 强事务/写回企业系统（需要精确的错误语义与补偿）
- 需要注入企业上下文（当前用户、部门、单据上下文）给模型的场景

### 2.4 统一数据网关（**必须自建的核心组件**）

不要让 Agent 直连数据库/ERP。理由：模型是"不可信但强大的调用方"，直连会把
**数据权限、脱敏、限流、审计**全部压给模型自觉。网关职责：
- **身份透传**：把当前会话用户身份转成企业令牌（kerberos/OAuth2 client-credentials/用户代理）
- **行级/字段级权限**：在 SQL/API 层注入租户与角色过滤（Row-Level Security）
- **脱敏与掩码**：身份证、薪资、客户隐私字段在返回给模型前掩码
- **写操作闸门**：UPDATE/DELETE 或生产 API 写接口必须走审批（见第三节）
- **限流与配额**：保护 ERP/MES 生产系统不被 Agent 循环打爆
- **审计**：谁（用户）经哪个 Agent 访问了什么数据

网关对外以 **MCP 服务器**形态暴露给 DSH（`mcp__<serverName>__*`），对内对接各企业系统。
这样 DSH 侧零改动，网关独立演进、独立安全加固。

### 2.5 知识库接入

| 形态 | 方案 |
|---|---|
| 结构化知识（Wiki/文档/制度） | MCP 检索服务器（向量库 + 重排），工具如 `kb__search` |
| 企业内部网页/门户 | 可扩展 `ctx.web` 的 search provider（现成 DeepSeek 提供商用例，企业可加自建 provider） |
| 会话历史/专家经验 | `ctx.sessionQuery`（FTS5）跨会话检索 |
| 实时系统数据 | 走 ERP/MES MCP，不走知识库 |

### 2.6 凭据管理

`ctx.credentials` 已是引用式（settings 存引用、provider 管值）：企业应把
`dsh-credentials-local`（文件）替换为 **Vault/KMS 后端**（实现同一 seam 即可），
密钥永不出现在配置与日志。按租户/系统分命名空间。

---

## 三、权限体系：从"进程沙箱"升级到"企业 RBAC/合规"

### 3.1 DSH 现成能力（务必理解并全用上）

1. **沙箱模式**：`read-only` / `workspace-write` / `danger-full-access`（per-session，`ctx.sandbox` 强制）
2. **审批 waterfall**：`ctx.approval.request()` → 应答者链（`approval/asked` → `approval/decided` 审计事件）；
   策略 `ask` / `never`；无应答者 **fail-closed**
3. **权限预设**：`dsh-permission-presets` 把"沙箱模式 + 审批策略"打包成用户可选档位
4. **子代理策略继承（关键安全设计）**：委派时捕获父级沙箱覆盖并**固定**，
   子代理审批策略被钉为 `'never'`——子代理**无法自行扩权**，需要更宽权限时只能上报。
   这是企业多 Agent 安全的核心保障，**保留并沿用**
5. **工具过滤**：`toolFilter` 可限制子代理能见的工具面；`agent-presets` 决定每个 Agent 的工具 schema

### 3.2 需要自建/对接的部分

| 需求 | 建议实现 |
|---|---|
| 身份认证（SSO） | Host 层对接 OIDC/SAML（登录、会话、Web 界面），DSH 会话与用户绑定 |
| RBAC/ABAC 角色权限 | 用户 → 角色 → (Agent 预设, 数据网关权限域, 审批策略) 的映射表；在**会话创建时**固化为不可变快照 |
| 数据级权限 | 全部收敛到数据网关执行（模型不可见、不可绕过）；DSH 侧不做，网关做 |
| 写操作审批 | 把 `dsh-user-approval` 的应答者接上企业审批流（钉钉/飞书/邮件/工单），敏感操作强制人工；审批记录即审计 |
| 审计合规 | 启用 OTel 遥测（`DSH_TELEMETRY_MODE`），或自建审计插件消费 session/approval/tool 事件落 ES/SIEM；数据网关侧同步记录数据访问 |
| 多租户隔离 | 每租户独立 profile + 独立数据网关凭据域；沙箱 root 按租户工作区隔离 |
| 最小权限工具面 | 用 agent-preset + toolFilter 为岗位定制工具集（客服 Agent 不该有 ERP 写工具） |

### 3.3 推荐权限分层模型

```
身份层   企业 IAM (SSO) ──► 会话用户身份
策略层   RBAC/ABAC：角色 → 预设 + 权限域 + 审批档位（会话创建时快照固化）
执行层   ① 沙箱模式（文件/命令）  ② 数据网关（数据）  ③ 审批应答者（写操作/升权）
审计层   session 事件 + approval 事件 + 网关访问日志 → OTel/SIEM
```

---

## 四、多 Agent 协调

### 4.1 现成能力（按复杂度递进）

| 机制 | 包 | 用途 |
|---|---|---|
| 子代理委派（spawn/fork） | dsh-subagent | 单层拆活：父 Agent 派子 Agent 并行处理 |
| 可续子代理（continuable） | dsh-subagent | 后台长任务：子 Agent 独立存活，父级 send_message 续活、list_agents 发现、interrupt 中止 |
| 工作流脚本 | dsh-workflow / tool-workflow | 模型写 JS 编排：`pipeline`/`parallel`/`phase`，扇出多子 Agent，结果 JSON 化 |
| Goal 轮次驱动 | dsh-goal / goal-round-driver | 长期目标跨轮持续推进 |
| Ralph 循环 | dsh-tool-ralph | 全新 Agent 迭代式执行（独立上下文） |
| 定时提醒 | dsh-schedule | Agent 按时间自我唤醒 |
| 深度限制 | `subagentDepth` / `maxDepth` | 防止递归失控 |

### 4.2 企业编排模式建议

1. **编排者-工人（Orchestrator-Worker）**：平台级编排 Agent 按用户意图拆分任务，
   派给**领域工人 Agent**（ERP 域、知识域、代码域…，各自 preset 限定工具面）；
   工人只在本域内行动，越权即上报（沿用委派策略继承）。
2. **人机协同（Human-in-the-Loop）**：写操作/对外发消息/高成本操作经审批应答者
   接企业审批流；`tool-ask-user` 已提供会话内提问。
3. **长流程状态机**：跨天、跨系统、需回滚的业务流程，**不要塞进单次 Agent 会话**。
   推荐：外部编排（Temporal/Camunda/自研状态机）持有流程状态，DSH 作为"执行引擎"
   被调起（headless profile 天然支持"一条任务一个会话"的形态）；DSH 会话检查点
   保证执行可恢复。
4. **并行扇出**：workflow 的 `parallel()`/`pipeline()` 已支持多子 Agent 并发，
   注意引擎有 `AGENT_CAP`/`ITEM_CAP` 硬上限，企业应调大并按租户配额化。

### 4.3 已知差距（企业必须补）

| 差距（源码明示） | 影响 | 建议 |
|---|---|---|
| workflow 无检查点/日志化 | 进程重启后编排脚本无法续跑 | 外部状态机持有编排状态；或扩展引擎加检查点 |
| workflow 仅前台收集 | 无法"启动后轮询/分离收集" | 长流程走外部编排；短流程够用 |
| subagent 驻留仅进程内 | 无跨进程协调/租约 | 水平扩展前，先做单实例 + 会话分区 |
| 无 token 预算词汇 | 跨子 Agent 成本不可控 | 自建配额：在委派请求层限制 maxTotalAgents/深度/模型档位 |
| ACP/远程子代理未完成 | 多实例部署时子代理协调受限 | 阶段二再启用多实例；或用外部编排调度 |

---

## 五、落地路线图（建议三阶段）

### Phase 1 — 单实例 MVP（先跑通业务闭环）
- 部署 `dsh --profile web`，接入企业 IAM 登录
- 建 2~3 个 MCP 服务器：ERP 查询 + 数据库只读 + 知识库检索（全部经数据网关）
- 建 2~3 个 agent preset：通用助手 / 业务分析 / 只读数据 Agent
- 权限：会话创建时固化角色快照；审批应答者接钉钉/邮件；沙箱 workspace-write
- 遥测开启 OTel，审计进 SIEM
- 验收：一个真实业务场景端到端跑通且有完整审计链

### Phase 2 — 多 Agent 与流程增强
- 编排者-工人拓扑上线；subagent + workflow 支撑跨域任务
- 写回 ERP/MES 的写操作走审批流 + 补偿脚本
- 长流程接入外部状态机（Temporal/Camunda），DSH headless 作为执行单元
- 会话查询（FTS5）开放为"企业知识沉淀"入口

### Phase 3 — 平台化与规模化
- 多租户：租户化 profile + 数据网关凭据域 + 配额（token/并发/工具调用）
- 水平扩展：多 Host 实例 + 会话分区 + 持久化共享（JSONL 换共享存储后端，需补跨进程租约）
- 模型治理：多模型路由（llm-pi-ai 多提供商）、成本核算（token-meter）、灰度
- 高可用与灾备：检查点、备份、故障转移

---

## 六、一句话总结

**复用 DSH 的"插件接缝 + 组合配置 + 审批沙箱 + 子代理策略继承"作为平台内核；
自建三件套：数据网关（统一接入与数据权限）、企业 IAM 映射（身份与 RBAC）、
外部流程编排（长流程状态机）；长流程和规模化放在最后两个阶段，不要一开始就分布式。**

---

## 附：建议自建/改造清单速查

| 类别 | DSH 已有（直接用） | 需自建/改造 |
|---|---|---|
| 数据接入 | MCP 桥、web 检索 seam、凭据 seam | 数据网关（权限/脱敏/限流/审计）、各系统连接器 |
| 权限 | 沙箱模式、审批 waterfall、权限预设、子代理策略继承、toolFilter | IAM/SSO、RBAC 映射、企业审批流应答者、租户隔离 |
| 多 Agent | subagent(spawn/fork/continuable)、workflow 引擎、goal、schedule、Ralph | 长流程状态机、跨进程子代理协调、token 配额 |
| 审计 | OTel 遥测 seam、session 事件、approval 事件 | SIEM 对接、数据访问审计、合规报表 |
| 高可用 | 事件溯源会话、检查点、JSONL 持久化 | 共享持久化后端、跨进程租约、水平扩展 |
