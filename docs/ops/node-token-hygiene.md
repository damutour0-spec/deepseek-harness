# 节点 token / config 暴露治理（task-82）

> 范围：P0-7 收口后的节点凭据安全治理（task-82）。本文是**建议方案 + 操作手册 + 模板**，
> **不是已执行的变更**：迁移、轮换、历史事件清理、MCP 停用均 **NOT RUN**。
> 现状事实来自 P0-7 E2E-1 真机执行记录（[P0-7-E2E-1-执行记录-2026-11-25.md](../planning/P0-7-E2E-1-执行记录-2026-11-25.md)
> §8.9 / §9.7 / §9.10.8）与 2026-11-25 Human 安全处置决定（见 §1.3）。
> 本文编写环境**没有节点机、生产 DB、生产 Caddy 的访问权限**；节点路径/文件的描述来自 E2E 现场证据，
> 未在本机复核。执行任何一步前需 Human 授权并留窗口与回滚。

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变历史暴露事实与授权边界）**：① 唯一规范任务为 **`MfgDshNodeAgentSystem`**（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；遗留 `MfgDshNodeAgentResident` 由 Owner 2A-2 独立节点维护窗口备份 XML 后禁用（不删除），**不新增 Logon 触发**；启停用规范任务并显式过滤 Disabled 遗留任务（避免 MATCH_COUNT=2）；PR #183 `deploy/node/install-resident-task.cmd` 为 tombstone（拒绝注册/运行），`install-system-task.cmd` 按导出 XML 注册且需显式 `/INSTALL`（RECONSTRUCTED/PENDING A/C REVIEW），均未执行。② S0-4 方案 1：受限 `resident.env` 必须含 `SESSION_PROTOCOL_ENABLED=true` 与 `SESSION_TRUSTED_PUBLIC_KEYS_FILE` 绝对路径（`_FILE` 优先）；生成受限 `session-trusted-public-keys.json`（JSON 合法、严格 ACL：仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL）、key 名非空；非打印 keyId/指纹核验）；同批卫生：移除 `config.env` inline `SESSION_TRUSTED_PUBLIC_KEYS` 残留、收紧 ACL、UTF-8 无 BOM、归档/移除陈旧 `node-agent\resident.env`；`RELEASE_TRUSTED_PUBLIC_KEYS` 迁移与 `task_run_lease_binding` ACTIVE=23 另案。③ 配置收敛与任务修改在**Owner 2A-2 独立节点维护窗口**，**升级窗口维持零配置变更**；④ S0-3 C1 LF1 新包身份见 PR #177 §2.3（旧 p1-25-b1 superseded）；⑤ 阶段 1 零节点/零生产写入、全部 NOT RUN。
>
> **2026-12-26 最终值补充（WO 关闭修复；B 同步）**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（CI 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；13 文件/9 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；受控脚本最终哈希/交付/ACL/隔离演练见 PR #177 §2.3/§2.5.1；**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**。

---

## 1. 结论摘要

### 1.1 问题

节点机 `C:\eaagp\node-agent` 是 node-agent 的安装目录；node-agent 与它启动的 DSH 会话以同一账号运行，
E2E 中 Agent 已读取过该目录内的 `config.env`、`erp-mcp.jwt`（绝对路径），明文进入了生产
`task_run.result.events`（不可变任务证据）。因此该目录必须按"DSH 可读"对待。

```
C:\eaagp\node-agent\
  config.env          # DEEPSEEK_API_KEY / ENROLLMENT_TOKEN / DSH_MCP_GATEWAY_TOKEN_FILE=...\erp-mcp.jwt
  erp-mcp.jwt         # 同时被用作 ERP MCP Bearer 与 permission-pep /gateway/mcp/check 的网关 token
  resident.env        # 非密配置（NODE_ID/INSTANCE_ID/...）
  ...
```

### 1.2 关键判断（先说结论，避免"移个目录就安全了"的误解）

1. **只把文件移出 `C:\eaagp\node-agent` 不是完整修复**。`DSH_CWD` 只是 SDK initialize 的工作目录，
   **不是文件沙箱**；E2E 中 Agent 读取的是安装目录内的文件，按绝对路径读取的可行性不能靠"移出 cwd"
   排除。而 `config.env` 里的 `*_FILE=C:\eaagp\secrets\...` 本身会泄露路径。**必须同时把路径指针移出
   Agent 可读目录**（推荐用 `RESIDENT_CONFIG` 指向 `C:\eaagp\secrets\resident.env`，由 supervisor 注入 env）。
2. **同账号下 ACL 挡不住 Agent**：node-agent 与 DSH 子进程同账号；node-agent 能读的文件，DSH 工具也能读。
   ACL 的价值是限制**其他账号/误操作**，不是限制 Agent。真正的边界需要独立账号 + 凭据代理（P1，见 §7）。
3. **子进程环境变量也是暴露面**：node-agent 把 `DEEPSEEK_API_KEY`、`DSH_MCP_GATEWAY_TOKEN` 等注入 DSH
   子进程 env（`node-agent.mjs` spawn 处 `env: { ...process.env, ... }`）；能执行 `pwsh` 的岗位可以读 env。
4. 因此治理是**分层**的：先消除"顺手可读的文件/路径"（P0），再缩短凭据寿命、收窄工具面、最终用本地
   凭据代理让 DSH 子进程完全拿不到长期密钥（P1）。

### 1.3 当前处置决定（Human，2026-11-25，**已生效，勿重复改**）

| # | 决定 | 含义 |
|---|---|---|
| ① | token **暂不轮换** | `erp-mcp.jwt` 有效期至 `2026-11-25T15:40:42Z`，到期自然失效；`DEEPSEEK_API_KEY` / `ENROLLMENT_TOKEN` 的暴露风险 Human 自担并记录在案 |
| ② | 临时写策略 `policy.id=2` 已清理 | 与本文无关，仅说明生产状态 |
| ③ | **历史 task 事件中的 token 明文不修改** | 视为不可变审计/任务历史；依赖令牌过期 + 后续最小化（本文档化） |
| ④ | gateway token 过期后**停用节点 MCP 注册**（D1 选 C） | 见 §6 开关 |

> 因此：**本文的轮换/历史清理步骤是"将来要做时"的手册与授权模板，不代表当前要求立即执行**。
> 当前唯一建议按窗口执行的是 §6（token 到期后停用 MCP）与 §3 的目录治理（可分批）。

---

## 2. 现状与证据

### 2.1 暴露清单

| 凭据 | 节点位置 | 用途 | 生命周期 / 签发 | 已发生的暴露 |
|---|---|---|---|---|
| `DEEPSEEK_API_KEY` | `config.env`（与 DSH 会话同目录） | node-agent 调模型 Provider（DSH 子进程继承 env） | 平台侧长期 key，需手工轮换 | 被 Agent `read` 读入生产 task events（E2E-1 §9.7） |
| `ENROLLMENT_TOKEN` | `config.env` | 首次注册节点；格式 `enr.<32 hex>` | 治理面 `POST /api/v1/enrollment-tokens` 签发，默认 TTL 3600s；一次性 | 同上 |
| `erp-mcp.jwt` | `C:\eaagp\node-agent\erp-mcp.jwt` | 同时作为 `ERP_MCP_TOKEN_FILE`（MCP Bearer）与 `DSH_MCP_GATEWAY_TOKEN_FILE`（PEP `/gateway/mcp/check`） | HS256 JWT，E2E 时 `sub=00002018`、12h，至 `2026-11-25T15:40:42Z`；`deploy/publish-p07b.sh` 现场签发 | `run.1795584008152` seq 92、更早 `run.1795583656040` 等；明文进入生产 `task_run.result.events` |
| mTLS 客户端私钥 / CA（若 `config.env` 配置了 `MTLS_CLIENT_KEY_FILE`） | 需现场确认路径 | 生产 mTLS | 企业 CA 签发 | 未读取记录；**若与 node-agent 同目录，按同一方案迁移** |

### 2.2 证据（可复核，不含令牌明文）

- 节点目录读取（E2E-1 §9.5）：`config.env:25` 为
  `DSH_MCP_GATEWAY_TOKEN_FILE=C:\eaagp\node-agent\erp-mcp.jwt`；目录内同时存在 `erp-mcp.jwt`。
- Agent `read` 行为：`run.1795584008152` 内 `read erp-mcp.jwt`（seq 92），明文进入
  `task_run.result.events`（E2E-1 §9.10.8）；更早同类问题见 §8.9 / §9.7。
- 本机 `.tmp/e2e-p07-r2`、`r3` 的证据日志中同一 JWT 已全量替换为 `<REDACTED-JWT>`（E2E-1 §8.9/§9.7）。
- 代码事实：
  - `node-agent/node-agent.mjs` 启动时自动加载同目录 `config.env`，只填充**未设置**的 env；
  - DSH 子进程 spawn 时 `env: { ...process.env, ...gatewayTokenEnv, ...erpMcpEnv }`
    （`node-agent.mjs` 约 909/964 行）→ 长期 key 与网关 token 进入子进程 env；
  - `gateway-token.mjs` 优先 `DSH_MCP_GATEWAY_TOKEN`，其次 `*_FILE`，解析结果只在子进程 env 中出现，
    **不写日志/patch**（这是已经做对的部分；暴露来自 Agent 主动读取文件和 env）。

### 2.3 威胁模型（为什么这些路径算"DSH 可读"）

| 向量 | 说明 | 现有控制 | 缺口 |
|---|---|---|---|
| A. 同目录文件 | `read`/`grep` 可列举并读取 `C:\eaagp\node-agent` 下的 `config.env`、`erp-mcp.jwt` | DSH 工具的岗位可见性（`visibleTools`） | 只要岗位有 `read`，目录内文件即可读；E2E 已实证 |
| B. 配置里的路径 | `config.env` 含 `*_FILE` 绝对路径；读到 config 即知道 secrets 位置 | 无 | 迁移后必须同时隐藏路径指针（否则 B 仍成立） |
| C. 子进程 env | `DEEPSEEK_API_KEY`、`DSH_MCP_GATEWAY_TOKEN`、`ERP_MCP_TOKEN` 进入 DSH 子进程 env | 无（`pwsh` 岗位可 `$env:` 读出） | 需独立账号/代理；短期靠岗位工具面收窄 |
| D. 事件与日志持久化 | tool/result 文本进入 `task_run.result.events`、节点日志、本机取证日志 | 本机取证日志已脱敏 | 生产事件按 Human 决定不修改（§5） |

---

## 3. 目标态：目录迁移与配置引用（建议，**NOT RUN**）

### 3.1 目录与 ACL

目标：长期密钥放在 `C:\eaagp\secrets\`，与 DSH 工作目录分离；节点代理用**独立服务账号**运行
（若暂时仍用当前登录用户，见 3.1 末尾的限制说明）。

```powershell
# 以管理员 PowerShell 执行；$opsAccount 填明确指定的节点本机 ops/交互账户（DOMAIN\user；P0/W-2 记录并强制实际值；禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user/不可解析；该账户仅允许 Read/ReadAndExecute 只读白名单位掩码（Synchronize 允许），其它权限位 FAIL；额外/未知主体 FAIL）
$opsAccount = 'DOMAIN\user'   # 实际值由 P0 记录；示例占位
$secrets = 'C:\eaagp\secrets'
New-Item -ItemType Directory -Force $secrets | Out-Null

# 1) 断开继承 → 只保留 SYSTEM/Administrators Full，再加明确指定的节点本机 ops/交互账户只读
icacls $secrets /inheritance:r
icacls $secrets /grant:r "NT AUTHORITY\SYSTEM:(OI)(CI)F" "BUILTIN\Administrators:(OI)(CI)F"
icacls $secrets /grant:r "${opsAccount}:(OI)(CI)R"

# 2) 显式移除宽泛主体（存在则移除；不存在会提示失败，可忽略）
icacls $secrets /remove:g "BUILTIN\Users" "NT AUTHORITY\Authenticated Users" "Everyone"

# 3) 逐文件收紧（示例：两个 token 文件）
icacls "$secrets\erp-mcp.jwt" /inheritance:r
icacls "$secrets\erp-mcp.jwt" /grant:r "NT AUTHORITY\SYSTEM:F" "BUILTIN\Administrators:F" "${opsAccount}:R"
icacls "$secrets\dsh-mcp-gateway.jwt" /inheritance:r
icacls "$secrets\dsh-mcp-gateway.jwt" /grant:r "NT AUTHORITY\SYSTEM:F" "BUILTIN\Administrators:F" "${opsAccount}:R"

# 4) 复核（记录输出作为证据；不要打印文件内容）
icacls $secrets
Get-ChildItem $secrets | Select-Object Name,Length,LastWriteTime
```

> **重要限制**：如果 node-agent 与 DSH 仍以同一账号运行（历史为当前用户 ONLOGON `MfgDshNodeAgentResident`；
> 2026-12-26 定案唯一规范任务为 `MfgDshNodeAgentSystem`，SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许；遗留 Resident 由 Owner 2A-2 独立节点维护窗口备份 XML 后禁用、不删除；不新增 Logon 触发），ACL 不能阻止该账号下的 Agent 读取；它只阻止其他账号。真正的隔离需要
> "节点代理账号 ≠ 可执行任务的 Agent 账号"或 §7 的本地凭据代理。

### 3.2 配置文件布局

推荐把**路径指针与密钥**一起放到 secrets 目录，由 resident supervisor 注入；`config.env` 只留非密配置：

```text
C:\eaagp\secrets\
  resident.env          # NODE_ID/INSTANCE_ID/TENANT_ID + secret env（含 *_FILE 指针）  ACL 受限
  session-trusted-public-keys.json  # S0-4 方案 1 会话信任库（JSON 合法；严格 ACL：仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL）；key 名非空）
  erp-mcp.jwt           # ERP MCP Bearer
  dsh-mcp-gateway.jwt   # permission-pep /gateway/mcp/check Bearer（建议与 erp-mcp 分开）

C:\eaagp\node-agent\
  config.env            # 仅非密：CONTROL_PLANE/NODE_ID/INSTANCE_ID/DSH_*/ERP_MCP_ENABLED 等；S0-4 卫生后无 inline SESSION_TRUSTED_PUBLIC_KEYS、UTF-8 无 BOM、ACL 收紧
  resident.env          # 历史副本；推荐整体迁到 secrets 并用 RESIDENT_CONFIG 指向；S0-4 要求归档/移除陈旧 node-agent\resident.env
```

> **S0-4 方案 1 配置口径（2026-12-26；NOT RUN，Owner 2A-2 独立节点维护窗口）**：`C:\eaagp\secrets\resident.env` 必须含 `SESSION_PROTOCOL_ENABLED=true` 与 `SESSION_TRUSTED_PUBLIC_KEYS_FILE`（绝对路径，`_FILE` 优先）；信任库 `session-trusted-public-keys.json` 须存在/可读/JSON 合法/严格 ACL（仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL））/key 名非空；验证后移除 `config.env` inline `SESSION_TRUSTED_PUBLIC_KEYS` 残留、收紧 `config.env` ACL、UTF-8 无 BOM、归档/移除陈旧 `node-agent\resident.env`；只记录键名/存在性/sha/ACL，不打印内容；`RELEASE_TRUSTED_PUBLIC_KEYS` 迁移另案；`task_run_lease_binding` ACTIVE=23 另案。

节点计划任务/启动脚本设置（机器级或任务级，二者择一）：

```text
RESIDENT_CONFIG=C:\eaagp\secrets\resident.env
```

`C:\eaagp\secrets\resident.env`（示例；不要把真实值提交仓库/写报告）：

```text
NODE_ID=node.win.1
INSTANCE_ID=dsh.win.1
TENANT_ID=tenant-a
ERP_MCP_ENABLED=true
ERP_MCP_URL=https://eaagp.lcetron.com:4433/api/v1/integrations/erp/mcp
ERP_MCP_TOKEN_FILE=C:\eaagp\secrets\erp-mcp.jwt
DSH_MCP_GATEWAY_TOKEN_FILE=C:\eaagp\secrets\dsh-mcp-gateway.jwt
# DEEPSEEK_API_KEY=  ← 若必须落盘，放本文件；推荐机器级 env（见 §3.3）
```

`C:\eaagp\node-agent\config.env`（迁移后，只留非密项）：

```text
DEPLOYMENT_ENV=production
CONTROL_PLANE=https://eaagp.lcetron.com:4433
NODE_ID=node.win.1
INSTANCE_ID=dsh.win.1
DSH_CLI=C:\Program Files\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd
DSH_CWD=C:\eaagp\node-agent\work
# 不再出现 ENROLLMENT_TOKEN / DEEPSEEK_API_KEY / *_FILE 指针
```

> `DSH_CWD` 建议指向独立的空工作目录（如 `C:\eaagp\node-agent\work`），不要把安装目录当工作目录。
> 这不能阻止绝对路径读取，但能减少"顺手读到"和 Agent 生成物污染安装目录。
>
> **直接运行 vs resident**：上表依赖 `resident.mjs` 把 `resident.env` 合并进子进程 env
> （`spawn(..., { env: { ...config, ENROLLMENT_TOKEN: ... } })`）。若节点未用 resident、直接
> `node node-agent.mjs`，则 `*_FILE` 指针只能放在 `config.env` / 机器级 env —— 前者仍在 Agent 可读目录
> （路径泄露），后者任何本机进程可读；**因此推荐统一用 resident + `RESIDENT_CONFIG` 指向 secrets 目录**。
>
> `config.env` 的 `DSH_CLI` 含中文用户名，编辑必须 UTF-8 无 BOM（见 §7 R7）。

### 3.3 `DEEPSEEK_API_KEY` 与 `ENROLLMENT_TOKEN` 的去向

| 项 | 建议 | 说明 |
|---|---|---|
| `ENROLLMENT_TOKEN` | **从持久化配置删除**（`-Action set -Key ENROLLMENT_TOKEN -Value ""`，或手改删除该行） | 已 enrolled 节点靠启动身份恢复（`GET /api/v1/nodes` + mTLS 指纹），不再需要；使用 `resident.mjs` 时由 supervisor 每次按需签发短期 token，只注入子进程 env |
| `DEEPSEEK_API_KEY` | 放机器级 env 或 `C:\eaagp\secrets\resident.env`；**不要放 `C:\eaagp\node-agent\config.env`** | DSH 模型调用必须拿到 key，因此最终仍会进入 DSH 子进程 env（向量 C）；这是**已知残余风险**，靠轮换、限额、岗位工具面收窄缓解。若公司有网关/STS，优先改为短期 key 或代理 |

机器级 env 示例（管理员；注意机器级 env 所有本机进程可读，仍属向量 C）：

```powershell
# 值从受控来源读取，不写入脚本/历史；仅示例结构
[Environment]::SetEnvironmentVariable('DEEPSEEK_API_KEY', '<rotated-key>', 'Machine')
```

---

## 4. 轮换步骤（模板，**NOT RUN**；需 Human 授权 + 维护窗口）

### 4.1 影响面

| 动作 | 影响 | 建议窗口 |
|---|---|---|
| 重启节点代理 | 心跳短暂中断；正在跑的 TaskRun 可能失败（节点无任务时最安全） | 先置 `accept_new_tasks=false`/确认无 RUNNING 任务，再停 |
| 轮换 ERP MCP / gateway token | 旧 token 过期/替换前未重启 → PEP 401 fail-closed、MCP 工具全部 DENY（不伪造数据，任务会显式失败） | 与重启同窗口，重启后立即验证 |
| 轮换 `DEEPSEEK_API_KEY` | 未更新前 DSH 模型调用 401/失败；各节点独立 | 逐个节点滚动 |
| 轮换/删除 `ENROLLMENT_TOKEN` | 已 enrolled 节点无影响；未 enrolled 节点无法首注册 | 无窗口要求 |
| 迁移目录 | 配置路径错误会导致 MCP/网关不可用（fail-closed）或 DSH 启动失败（中文路径编码陷阱） | 维护窗口，保留备份 |

### 4.2 顺序

```text
0) 授权与备份：记录 task-82 变更单；按字节备份 config.env / resident.env / secrets 文件
1) 签发新凭据（旧凭据仍有效，便于回滚）
2) 新文件落到 C:\eaagp\secrets\，逐文件 ACL 收紧，校验（不打印内容）
3) 用安全编辑器改配置（UTF-8 无 BOM；优先 deploy/node-config-env-edit.txt）
4) 停止节点代理 → 确认进程退出 → 启动（或重启计划任务）
5) 验证：启动日志 gateway token ready / MCP probe ok / 心跳 / 一次只读 MCP TaskRun
6) 旧凭据处置：JWT 等自然过期（无状态 JWT 无吊销端点）；API key 在平台侧 revoke
7) 记录台账（§4.5），观察 ≥1 个心跳周期；再删除旧文件/旧备份
```

### 4.3 命令模板（节点机 PowerShell）

```powershell
Set-Location C:\eaagp\node-agent

# ---- 0) 备份（按字节，不要文本重写）----
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$cfg = 'C:\eaagp\node-agent\config.env'
Copy-Item -LiteralPath $cfg -Destination "$cfg.bak-$stamp"
# 若使用 resident：Copy-Item C:\eaagp\secrets\resident.env C:\eaagp\secrets\resident.env.bak-$stamp

# ---- 2) 校验 secrets 布局与 ACL（不打印文件内容）----
icacls C:\eaagp\secrets
Get-ChildItem C:\eaagp\secrets | Select-Object Name,Length

# ---- 3) 改配置：UTF-8 安全编辑器（工具见 deploy/node-config-env-edit.txt）----
# 先 verify（会检查 DSH_CLI/MTLS 等路径存在性，但不打印敏感值）
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-config-env-edit.ps1 -Action verify
# 设置新值（自动备份、UTF-8 无 BOM）
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-config-env-edit.ps1 -Action set -Key ERP_MCP_TOKEN_FILE -Value 'C:\eaagp\secrets\erp-mcp.jwt'
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-config-env-edit.ps1 -Action set -Key DSH_MCP_GATEWAY_TOKEN_FILE -Value 'C:\eaagp\secrets\dsh-mcp-gateway.jwt'
# 若指针在 C:\eaagp\secrets\resident.env，追加 -Path 指定文件（工具默认只改 node-agent\config.env）：
#   ... -Path C:\eaagp\secrets\resident.env -Action set -Key ERP_MCP_TOKEN_FILE -Value 'C:\eaagp\secrets\erp-mcp.jwt'
# 清空一次性 enrollment token（已 enrolled 后）
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-config-env-edit.ps1 -Action set -Key ENROLLMENT_TOKEN -Value ''

# ---- 4) 重启 ----
npm run resident:stop
# 确认无残留：Get-Process node | Where-Object { $_.Path -like '*node-agent*' }
npm run resident
# 或在规范任务下（2026-12-26 同步：唯一规范任务 MfgDshNodeAgentSystem/SYSTEM；遗留 ONLOGON Resident 已禁用、不得启动）：
# schtasks /End /TN "MfgDshNodeAgentSystem"; schtasks /Run /TN "MfgDshNodeAgentSystem"
# （启停前显式过滤 Disabled 遗留任务并记录；两个入口共享锁，不得同时启动）

# ---- 5) 验证（不打印 token）----
Get-Content C:\eaagp\node-agent\.runtime\node-agent-resident.out.log -Tail 50 |
  Select-String 'DSH gateway token|erp MCP|activate|ready'
# 期望包含：DSH gateway token ready ... (source=file)；erp MCP registration enabled + probe ok
```

验收（任一失败按 §4.4 回滚）：

- 节点心跳恢复、`observed.status=ready`；
- 启动日志出现 `[node-agent] DSH gateway token ready for permission-pep /gateway/mcp/check (source=file)`；
- ERP MCP `probe ok: tools=5 (whitelist match)`；
- 用只读任务验证：PEP `decision=allow, requestId≠null`、`tool_invocations>0`、`_meta.adapterMode=real|mock` 与后端一致；
- 治理面日志不再出现该节点的 `/gateway/mcp/check` 401。

### 4.4 回滚

```powershell
# 变量沿用 §4.3（$cfg/$stamp）；新开会话时先重新设置：
#   Set-Location C:\eaagp\node-agent
#   $cfg = 'C:\eaagp\node-agent\config.env'; $stamp = '<§4.3 输出的备份时间戳>'
npm run resident:stop
Copy-Item -LiteralPath "$cfg.bak-$stamp" -Destination $cfg -Force
npm run resident
```

- 旧 JWT 在过期前仍然有效，所以"恢复旧文件"即可回退（**前提是没有提前 revoke**）；
- 若已轮换 `DEEPSEEK_API_KEY` 并 revoke 旧 key，回滚需恢复平台侧旧 key 或再次签发；
- 迁移目录的回滚：把 `*_FILE` 指回 `C:\eaagp\node-agent\...`（或恢复备份的 `config.env`/`resident.env`）并重启；
- 回滚后仍要复核启动日志与一次只读调用，不能只看进程存在。

### 4.5 轮换台账（写入 ops 记录，不写令牌本身）

| 字段 | 示例 |
|---|---|
| 时间 / 操作人 | `2026-11-26T02:00Z` / ops-xx |
| 凭据类型 | `erp-mcp.jwt` / `dsh-mcp-gateway.jwt` / `DEEPSEEK_API_KEY` / `ENROLLMENT_TOKEN` |
| 旧值指纹 | `sha256:<前 12 位>`（从文件计算，不打印明文） |
| 新值指纹 | `sha256:<前 12 位>` |
| 到期时间 | JWT `exp`；API key 平台策略 |
| 验证证据 | 启动日志行 + 一次只读 TaskRun id + PEP requestId |
| 回滚截止 | 旧值过期/revoke 前 |

---

## 5. 历史事件清理（**默认不执行**；需 Human 单独授权）

### 5.1 现状与默认决定

- Human 2026-11-25 决定：**不修改** `task_run.result.events` 中的历史明文，视其为不可变审计/任务历史；
  依赖令牌自然过期 + 后续最小化。
- 本节 SQL/模板仅作为**将来若合规要求必须清理**时的受控预案，**不自动执行、不在本轮执行**。
- 重要事实：清理只会改 `task_run.result`，**改不到**已经派生的副本（会话摘要接口输出、评测候选样本、
  节点/本机日志、数据库备份、导出文件）。因此"清理"不能替代轮换/过期。

### 5.2 只读盘点（可安全执行；不返回明文）

```sql
-- 1) 哪些 TaskRun 的 result 含疑似凭据（JWT / enrollment token / API key）
SELECT id, status, created_at, length(result::text) AS result_bytes
FROM task_run
WHERE result IS NOT NULL
  AND result::text ~ '(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|enr\.[0-9a-f]{32}|sk-[A-Za-z0-9_-]{16,})'
ORDER BY created_at DESC;

-- 2) 按事件计数（定位 seq，便于报告；仍不返回文本）
SELECT tr.id,
       count(*) FILTER (WHERE e::text ~ '(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|enr\.[0-9a-f]{32}|sk-[A-Za-z0-9_-]{16,})') AS suspect_events,
       count(*) AS total_events
FROM task_run tr
CROSS JOIN LATERAL jsonb_array_elements(tr.result->'events') e
WHERE tr.id IN ('run.1795584008152')   -- 人工填：来自第 1 步的 id，先小范围
GROUP BY tr.id;
```

> 第 1 步的 `result::text` 会扫描大字段，生产上请在低峰/只读副本执行；`id` 以现场实际为准，
> 不要直接把本文示例 id 当完整清单（E2E-1 记录了多轮同类事件）。

### 5.3 受控清理模板（**不自动执行**）

模板文件：[`deploy/token-hygiene-redact-task-events.template.sql`](../../deploy/token-hygiene-redact-task-events.template.sql)

模板特性：

- 默认整段包在 `BEGIN; ... ROLLBACK;` 中——直接运行**不会落库**，必须人工把结尾改为 `COMMIT;`；
- 更新前把原 `result` 复制到 `task_run_result_redaction_backup` 备份表（含操作者、时间）；
- 递归遍历 JSONB，只把匹配 JWT / `enr.` / `sk-` 的**字符串值**替换为 `[REDACTED]`，保留事件结构与其余文本；
- 只处理人工列出的 `id` 白名单，不做"全表正则替换"；
- 执行后仍保持 `updated_at` 不变（避免伪装成业务更新），并在 ops 记录中登记清理原因、授权人、行数、备份表名；
- 需要 Human 授权 + 第二人复核；生产 DB 备份已包含明文，备份保留策略需同步评估。

### 5.4 推荐

1. **默认不做**（与 Human 决定一致）；
2. 若必须做：先在只读副本验证 SQL 与预期行数，再在窗口内按模板执行，保留备份表与变更记录；
3. 无论是否清理，都按 §4 完成过期/轮换，否则"清完又被读一次"没有意义。

---

## 6. E2E 结束后停用 MCP 注册（开关与步骤）

### 6.1 开关语义（代码事实）

- `ERP_MCP_ENABLED=false`（或删除该行）→ `resolveErpMcpRegistration()` 返回 `disabled`：
  **不注册 MCP、不探测端点、不读 `ERP_MCP_TOKEN(_FILE)`**（`node-agent/erp-mcp.mjs`）。
- **但** `DSH_MCP_GATEWAY_TOKEN` / `DSH_MCP_GATEWAY_TOKEN_FILE` 的解析与注入**与 ERP_MCP_ENABLED 无关**
  （`node-agent.mjs` 的 `dshGatewayTokenEnv()` 在每次 spawn 时都会执行）→ 只关 `ERP_MCP_ENABLED`
  仍会把 gateway token 放进 DSH 子进程 env。**停用必须同时移除/清空 gateway token 配置**。
- 停用后持久化的 `erp-mcp.jwt` 若仍留在磁盘，Agent 仍可 `read`（无用途但仍是泄露面）→ 删除或移出。

### 6.2 步骤（节点机，维护窗口）

```powershell
Set-Location C:\eaagp\node-agent

# 0) 备份
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item -LiteralPath 'C:\eaagp\node-agent\config.env' -Destination "C:\eaagp\node-agent\config.env.bak-$stamp"
# 若指针在 secrets/resident.env：同步备份

# 1) 关闭 MCP 注册（UTF-8 安全编辑）
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-config-env-edit.ps1 -Action set -Key ERP_MCP_ENABLED -Value 'false'

# 2) 移除网关 token 配置（二选一；推荐清空并另存文件后删除）
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-config-env-edit.ps1 -Action set -Key DSH_MCP_GATEWAY_TOKEN_FILE -Value ''
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\node-config-env-edit.ps1 -Action set -Key DSH_MCP_GATEWAY_TOKEN -Value ''

# 3) 重启节点代理（让 env/配置重新解析）
npm run resident:stop
npm run resident
#   计划任务（2026-12-26 同步）：schtasks /End /TN "MfgDshNodeAgentSystem"; schtasks /Run /TN "MfgDshNodeAgentSystem"
#   （遗留 MfgDshNodeAgentResident 已按Owner 2A-2 独立节点维护窗口禁用、不得启动；启停前显式过滤 Disabled 遗留任务；共享锁，不得同时启动）

# 4) 验证（期望：没有 erp MCP registration / probe 行；有 gateway token not-injected 一次性告警或完全无该行）
Get-Content C:\eaagp\node-agent\.runtime\node-agent-resident.out.log -Tail 80 |
  Select-String 'erp MCP|DSH gateway token'
# 再用一个只读任务/会话确认工具列表不含 mcp__erp__*（任务输出中 visibleTools 无 ERP 工具）

# 5) 令牌文件处置：确认文件已过期（见 §6.3）后删除；仍在有效期内则先移出/ACL 收紧
#    迁移前在 C:\eaagp\node-agent\erp-mcp.jwt；迁移后在 C:\eaagp\secrets\erp-mcp.jwt（按现场路径处理）
Remove-Item -LiteralPath 'C:\eaagp\secrets\erp-mcp.jwt' -Force   # 仅在确认过期/已迁移后
```

### 6.3 期望时间线

| 时间 | 状态 |
|---|---|
| `2026-11-25T15:40:42Z` 之后 | `erp-mcp.jwt` 自然过期 → 即便未停用，PEP/MCP 401 fail-closed（任务显式失败，不伪造数据） |
| 停用后 | DSH 会话不再注册 ERP MCP；无 `mcp__erp__*` 工具；不再向治理面发 `/gateway/mcp/check` |
| 恢复启用 | 重新配置 `ERP_MCP_ENABLED=true` + 有效 `*_FILE`，重启；按 §4.3 验证 |

> 停用 MCP 不影响节点心跳、Artifact 收敛、普通（非 ERP MCP）任务；影响面仅"会话内 ERP 工具"。
> 回滚：恢复 `config.env.bak-$stamp`/secrets 备份 → 重启 → 按 §4.3 验证。

---

## 7. 残余风险与 P1 建议

| # | 残余风险 | 现状 | 建议（P1） |
|---|---|---|---|
| R1 | 同账号 Agent 可读长期密钥文件 | 迁移 + ACL 只降低"顺手读"；同账号仍可读 | **本地凭据代理**：node-agent 起 loopback 代理持有 JWT，DSH 只连 `http://127.0.0.1:<port>`（无 token），代理加 `Authorization`；PEP gateway 也走代理（插件 `gatewayUrl` 可配） |
| R2 | 子进程 env 暴露 `DEEPSEEK_API_KEY` / `DSH_MCP_GATEWAY_TOKEN` | 模型调用必须 key，短期无法消除 | 短期：岗位工具面禁止 `pwsh`/宽 `read`；长期：① 供应商短期 STS key；② 模型调用走企业网关，节点不持长期 key |
| R3 | 网关 token 是 **admin human JWT**（`sub=00002018`），审计 actor 记成人类 | E2E 临时做法 | 签发 **service principal / 短 TTL（≤15min）** token；治理面按服务身份审计；过期自动续签 |
| R4 | token 轮换无自动机制 | 手工窗口 | resident 定期续签 + 到期前告警；JWT 缩短 TTL 并容忍滚动重启 |
| R5 | 历史事件明文 | Human 决定不修改 | 依赖过期 + 最小化；若合规要求，按 §5 授权模板处理 |
| R6 | `ENROLLMENT_TOKEN` 写入持久化 config | 当前有 | 迁移后删除；resident 按需签发（README 已说明） |
| R7 | 中文路径编码陷阱导致改配置后 DSH 起不来 | 已发生过（`docs/节点维护窗口-记录-2026-11-24.md` §5.1） | 必须用 UTF-8 无 BOM 编辑（`deploy/node-config-env-edit.txt`）；改后 `-Action verify` |
| R8 | 配置分源 + `config.env` 宽 ACL/inline 信任库/BOM + 陈旧 `node-agent\resident.env` | S0-4 只读调查确认（2026-12-26） | Owner 2A-2 独立节点维护窗口按 S0-4 方案 1 收敛（`_FILE` 优先 + 受限 `session-trusted-public-keys.json` + 卫生项）；**升级窗口零配置变更，当前 NOT RUN**；`RELEASE_TRUSTED_PUBLIC_KEYS` 迁移另案 |

---

## 8. 验收与 NOT RUN

### 8.1 本轮（task-82）实际执行

- 文档与模板落地（本文件、runbook §11、`node-agent/README.md` 指引、脚本/ SQL 模板）；
- `bash -n` 校验新增 shell 脚本（模板语法，不连服务器）；
- 模板 SQL 未连接任何数据库执行（静态审阅）；
- 未改生产 Caddy / secrets / 节点 / 数据库，未执行真实 ERP 写，未 push/部署。

### 8.2 NOT RUN（明确保留）

| 项 | 原因 |
|---|---|
| `C:\eaagp\secrets` 创建与 ACL 收紧 | 无节点机访问权限；需 Human/节点负责人执行 |
| 任何 token 轮换 / 删除 / 迁移 | Human 决定暂不轮换；需窗口与授权 |
| 历史 `task_run.result.events` 清理 | Human 决定不修改；模板仅预案 |
| 停用节点 MCP（`ERP_MCP_ENABLED=false`） | 需在 `erp-mcp.jwt` 过期后由节点负责人执行（§6） |
| 生产 DB 盘点 SQL 实跑 | 无生产 DB 直连授权；SQL 仅静态审阅 |
| 节点 ACL 有效性 / 独立账号验证 | 未在真机验证；ACL 对同账号无隔离效力已注明 |

### 8.3 证据引用

- `docs/planning/P0-7-E2E-1-执行记录-2026-11-25.md` §8.9 / §9.5 / §9.7 / §9.10.8；
- `docs/PHASE2-P0-7-真机验收证据-2026-11-25.md`（token 暴露行）；
- `docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md`（遗留/决定）；
- `docs/节点维护窗口-记录-2026-11-24.md` §5.1（config.env 编码陷阱）；
- `node-agent/README.md`（`ERP_MCP_*` / `DSH_MCP_GATEWAY_TOKEN*` 语义）；
- `deploy/node-config-env-edit.txt`（UTF-8 安全编辑工具）、`deploy/publish-p07b.sh`（E2E JWT 签发方式）。

---

## 9. P1-8b 后续落地（脚本化，仍默认 NOT RUN）

本节只补充**可执行脚本与节点包流水线**，不改变 §1.3 的 Human 决定与 §8.2 的 NOT RUN 边界。

| 交付 | 位置 | 说明 |
|---|---|---|
| secrets 迁移脚本 | [`deploy/secrets/migrate-node-secrets.ps1`](../../deploy/secrets/migrate-node-secrets.ps1) | 创建 `C:\eaagp\secrets`、ACL 收紧、移动 token/私钥、`config.env` 去密、写 `resident.env`、设置 `RESIDENT_CONFIG`、按字节回滚；**默认 dry-run** |
| erp-mcp.jwt 退役脚本 | [`deploy/secrets/retire-erp-mcp-token.ps1`](../../deploy/secrets/retire-erp-mcp-token.ps1) | `ERP_MCP_ENABLED=false` + 清空 4 个 token 键 + 过期后删除令牌文件 + 回滚；**默认 dry-run** |
| 节点包构建/校验 | `deploy/build-node-pkg.ps1` / `deploy/verify-node-pkg.ps1` | 可复现 zip + `MANIFEST.json` + sha256 + 凭证扫描；输出 `deploy/dist/`（gitignored） |
| 运行手册 | [`p1-8b-node-pkg-and-token-retirement.md`](./p1-8b-node-pkg-and-token-retirement.md) | 迁移/轮换/停用/回滚/D1-C 验证命令与本次证据 |

与本文既有步骤的对应关系：

- §3.1 目录与 ACL → `migrate-node-secrets.ps1`（`icacls /inheritance:r` + 逐文件收紧）；
- §3.2 配置布局 → 脚本写 `secrets\resident.env` 并从 `config.env` 删除密文与 `*_FILE` 指针；
  脚本的 `-SetMachineEnv` 只设置 `RESIDENT_CONFIG`，不自动重启；
- §4 轮换 → 本阶段**不做**（Human 决定暂不轮换）；脚本只迁移，不签发新凭据；
- §6 停用 MCP → `retire-erp-mcp-token.ps1`（同时处理 `config.env` 与 `resident.env`）。

节点包流水线内容与 `node-pkg-20261125d.zip` 一类手工包的差异：脚本从仓库当前
`node-agent/` 与 `bundles/` 直接构建，自动包含 `erp-mcp.mjs`、`gateway-token.mjs`、
`ontology-*.mjs`、`permission-pep`、`erp-mcp-tool-scope`、`ontology-provider` 等；
不再依赖本机临时目录与手工复制。构建与校验命令见运行手册 §4。
