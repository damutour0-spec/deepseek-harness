# DSH MCP 工具名映射与最小权限契约（task-78 / P0-7 B2）

> 状态：**ACTIVE**（2026-11-25）
> 范围：治理面 RolePackage `toolAllow` → DSH `permission-pep` 可见性/调用门；适用于所有经
> `@deepseek-ai/dsh-mcp-client` 注册的 MCP 工具（当前生产注册 `serverName=erp`）。
> 关联：`docs/contracts/phase2-erp-mcp-adapter.md` §4.7、`docs/ops/p0-7-deploy-runbook.md` §4.6.1、
> `node-agent/erp-mcp.mjs`、`bundles/permission-pep/`、`bundles/erp-mcp-tool-scope/`。
> 证据边界：本契约由本地单测 + 本地真实 DSH e2e（mock MCP）验证；**真机 E2E 复跑 NOT RUN**。

## 1. 名词与两个名字空间

| 名字 | 来源 | 示例 | 用途 |
|---|---|---|---|
| 逻辑名（governed tool identity） | Tool AssetVersion `schema.runtimeToolName`（`dsh-compiler-0.2.0+`）；`compileDshPackage` 原样写入岗位 preset 的 `permission-pep.config.toolAllow` | `erp.query_work_order`、`eaagp.check_kitting` | 治理身份、Ontology ToolRef、PDP 策略 |
| DSH 注册名（runtime public name） | `@deepseek-ai/dsh-mcp-client` 按 `mcp__<server>__<normalized raw>[_<hash12>]` 生成 | `mcp__erp__erp_query_work_order_0a27ca4f842a`、`mcp__erp__eaagp_check_kitting_e7949f4fc124` | `ctx.tools.schemas/restrict/guard`、模型可见工具名、`tool/call` 事件 |

两者**不相等**。把逻辑名直接交给 `ctx.tools.restrict()` 会被 DSH 判为「未知全局工具」并抛错；
2026-11-25 P0-7 E2E-1 实测即 `restrict-skipped`，可见工具未收窄（B2）。

### 1.1 公共名算法（与 DSH mcp-client 一致）

```text
joined     = "mcp__" + server + "__" + raw
normalized = joined 中所有 [^A-Za-z0-9_-] 替换为 "_"
若 normalized == joined 且长度 <= 64  → 公共名 = normalized
否则 → normalized.slice(0, 64 - 12 - 1) + "_" + sha256(server + "\0" + raw).hex.slice(0, 12)
```

- ERP 工具 raw name 含 `.`，因此公共名一定带 12 位哈希后缀；哈希只依赖 `(server, raw)`，不含租户/会话。
- 锁定的观测基线（P0-7 E2E-1 生产注册名）：
  - `erp.query_work_order` → `mcp__erp__erp_query_work_order_0a27ca4f842a`
  - `erp.query_work_order_materials` → `mcp__erp__erp_query_work_order_materials_0dfc59a3d7fb`
  - `erp.query_inventory_availability` → `mcp__erp__erp_query_inventory_availability_a17f6abd1da2`
  - `eaagp.check_kitting` → `mcp__erp__eaagp_check_kitting_e7949f4fc124`
  - `erp.update_work_order_status` → `mcp__erp__erp_update_work_order_status_1881142eaa1f`
- server 名由节点的 MCP 注册决定（`ERP_MCP_SERVER_NAME='erp'`），**不是**逻辑名的 namespace：
  `eaagp.check_kitting` 的 public 前缀仍是 `mcp__erp__`。因此映射不能只靠 namespace 推导。

## 2. 映射方案：在 PEP（activation 侧）解析（task-78 选型 B）

选择在 `bundles/permission-pep` 的 activation/guard 内解析，而不是：

- **A（tool-scope bundle 内映射）**：tool-scope 只负责节点级 ERP 白名单的 deny/guard，它不接收岗位
  `toolAllow`，无法替代 PEP 的岗位级可见性；在它内部再放宽 allow 会破坏「只隐藏未授权 ERP 工具」的边界。
- **C（compiler 直接输出 runtime 名）**：compiler 只有逻辑名 + namespace，拿不到节点 MCP server 名
  （`eaagp.*` 也由 `erp` server 提供）；且 governance 不应依赖 node-agent 的注册常量。若强行复制
  server 规则，会把「治理身份」与「运行时注册」耦合，换 server/多 server 即失配。

PEP 在 activation 时能看到**当前真实注册名**，用算法反查即可跨 server、无需硬编码：

1. 名字本身是已注册工具名（原生名或已是公共名）→ 原样保留；
2. 否则从 `ctx.tools.schemas()` 的已注册名中提取 MCP server（`mcp__<server>__...`），对每个 server
   计算 `mcpPublicToolName(server, 逻辑名)`，命中且唯一 → 使用该公共名；
3. 无命中 → `unresolved`；多命中 → `ambiguous`（均不进入允许集）。

实现：`bundles/permission-pep/mcp-tool-name.js`（纯函数）。规则与 `node-agent/erp-mcp.mjs` 为两份
独立副本，由契约测试 `node-agent/test/erp-mcp-tool-allow-map.test.mjs` 对 5 个工具 + 边界输入逐字节
比对锁定；任一侧漂移 CI 失败。这一复制是刻意的：避免 `permission-pep` 反向依赖 node-agent 路径。

## 3. 最小权限行为（PEP `permission-pep`）

### 3.1 纯 MCP `toolAllow`（岗位只声明 ERP/MCP 工具，例如 `role.p07.kitting`）

**不使用 `restrict.allow`**：DSH 的 allow 掩码作用于全局工具，会连 `read`/`write` 等基础工具一起隐藏
（本地真实 DSH 实测 `visibleTools` 只剩 5 个 MCP 工具），使 Ontology 无法读取。实际行为：

- `restrict({ deny: [未授权的 mcp__*] })`：从可见性中移除所有**已注册但不在允许集**的 MCP 工具；
  基础工具（`read`/`write`/…）保持可见；
- `tools.guard`：任何 `mcp__*` 调用若不在本次解析出的允许集内 → 拒绝并记
  `plugin:mfg/permission-pep/decision`（`policy=toolAllow`）。这是**动态 fail-closed**：
  即使 MCP 注册晚于 activation、可见性 deny 未覆盖，调用仍被拒绝。

### 3.2 含原生名的 `toolAllow`（历史语义）

`toolAllow` 至少包含一个非 MCP 逻辑名（不含 `.` 的原生工具名，如 `read`）时，保持既有
`restrict({ allow: [...] })` 语义：只保留允许集内的全局工具（原生 + 已映射的 MCP 公共名）。
`toolDeny` 中可解析的名字进入 deny；`FORBIDDEN_TRIGGER_TOOLS` 始终进入 deny + guard。

### 3.3 `toolAllow` 为空

不做 MCP 收窄、不安装 `toolAllow` guard（基线不变）。节点级 `@mfg/erp-mcp-tool-scope` 仍按其
自身 allowlist 收窄 `mcp__erp__*` 并 guard，二者是纵深防御。

### 3.4 QMS 节点最小权限基线（P1-16）

治理面 QMS MCP 端点只暴露 1 个只读工具，`permission-pep` 因此对 `mcp__qms__*` 增加一条**与岗位
配置无关**的硬基线（与 TC-SEC-01 的禁止触发器同口径）：

```text
QMS_MCP_SERVER_NAME            = "qms"
QMS_LOGICAL_READ_TOOLS         = ["qms.search_quality_records"]
QMS_MCP_ALLOWED_PUBLIC_TOOL_NAMES = ["mcp__qms__qms_search_quality_records_1fd2ccbc2400"]
```

- 可见性：所有已注册但不在基线内的 `mcp__qms__*` 进入 `restrict.deny`（即使 `toolAllow` 为空）；
- 调用期：`tools.guard` 对同类名字返回 `policy=qmsToolBaseline` 拒绝原因（fail-closed）；
- 只在本次会话**真的注册了** `mcp__qms__*` 时输出证据字段 `qmsMcpBaseline`
  （`serverName` / `allowedTools` / `visibleTools` / `deniedTools`），未启用 QMS 的节点
  activation 事件逐字节不变；
- 节点侧 `@mfg/qms-mcp-tool-scope` 再按同一白名单收窄/guard 一次（纵深防御）；
- 新增 QMS 工具必须显式更新 `QMS_LOGICAL_READ_TOOLS` 常量，否则新工具默认不可见/不可调用。

## 4. 未知/未映射名字：warn + fail-closed（不再静默 skip）

- `unresolved` / `ambiguous` 名字从允许集排除，并产生
  `plugin:mfg/permission-pep/toolallow-unresolved` 事件（`failClosed:true`）。
- 排除即 fail-closed：对应运行时工具若已注册，不在允许集 → 被 deny 隐藏且被 guard 拒绝；
  若尚未注册，后续注册的 `mcp__*` 也不在允许集 → guard 拒绝。
- `toolDeny` 中无法进入 DSH filter 的名字产生 `tooldeny-unresolved`（执行期写门/网关/PDP 仍生效）。
- `restrict` 本身失败不再静默：记录 `restrict-failed`（若仅因未注册的禁止触发器名失败则记录
  `restrict-not-needed`）；MCP guard 与 tool-scope guard 继续兜底。

## 5. 不改授权语义

本映射只影响**可见性与 MCP 调用前的允许集判定**，不改变：

- 写工具授权：`guardWrites`（`write/edit/pwsh/...`）与治理面 PDP/审批链；
- MCP 调用授权：`permission-pep` 的 `/gateway/mcp/check`（GW-02）与治理面工具门 PDP；
- `@mfg/erp-mcp-tool-scope` 的节点级 5 工具 allowlist 与调用 guard；
- 任何 `TARGET_ERROR_CODES` / 错误码 / API 形状。

## 6. 证据字段（stderr `MFG_POLICY_EVENT`，由节点持久化）

`plugin:mfg/permission-pep/activated.data`：

| 字段 | 含义 |
|---|---|
| `toolAllow` | 治理面下发的原始（逻辑）名单 |
| `toolAllowResolved` | 解析出的 DSH 注册名（用于证明映射与 allow 集） |
| `toolAllowUnresolved` / `toolAllowAmbiguous` | 未解析/歧义名单（fail-closed） |
| `toolAllowMappings` | 逻辑名 → 注册名（逐条证据） |
| `toolAllowMode` | `mcp-narrowing`（纯 MCP deny 收窄）/ `allow-mask`（含原生名）/ `none` |
| `restrictApplied` / `restrictFilter` | restrict 是否成功及实际 filter（可见性证据） |
| `visibleTools` | restrict 之后 Agent 实际可见工具（验收断言字段） |
| `qmsMcpBaseline` | P1-16：QMS 节点基线证据（仅当会话注册了 `mcp__qms__*` 时出现） |

验收期望（job 含 5 个 ERP 工具时）：`toolAllowResolved` = 5 个 `mcp__erp__*`；`visibleTools`
含基础工具 + 恰好 5 个 `mcp__erp__*`，不含网关之外的 ERP 工具；`toolAllowUnresolved=[]`。

## 7. 兼容与边界

- 历史 `dsh-compiler-0.1.0` 的 `toolAllow` 是 assetId（如 `tool.erp.query_work_order`），
  按本契约不可解析 → `unresolved` fail-closed；历史 Artifact 仅用于回放，需重编译为 0.2.0+。
- MCP server 名之外的逻辑名（未注册）不会猜测；不按 namespace 前缀放宽。
- 部署包必须包含 `node-agent/erp-mcp.mjs`、`node-agent/qms-mcp.mjs`、
  `bundles/permission-pep/mcp-tool-name.js`、`bundles/erp-mcp-tool-scope/`（P1-16 起另需
  `bundles/qms-mcp-tool-scope/`；node-pkg 目录结构 `node-agent/` + `bundles/`）。
- **NOT RUN**：生产真机 E2E 复跑（需节点包升级 + `DSH_MCP_GATEWAY_TOKEN` 配置）；本卡只在本地
  真实 DSH + mock MCP 上验证。

## 8. 测试与验收

```powershell
cd node-agent
node --test --test-concurrency=1 test/erp-mcp-tool-allow-map.test.mjs   # 映射/hash/最小权限/fail-closed 单测
node --test --test-concurrency=1 test/qms-mcp-tool-allow-map.test.mjs   # P1-16 QMS 基线（单工具）
node --test --test-concurrency=1 test/erp-mcp.e2e.test.mjs              # 真实 DSH + mock MCP（含第 6 个 ERP 工具）
node --test --test-concurrency=1 test/*.test.mjs                        # 全量回归
```
