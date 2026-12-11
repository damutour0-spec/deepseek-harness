# S9 独立复验报告（404 与身份契约后续改动）

- 卡片：RUN / S9（D-16 独立复验，含本轮「404 与身份契约」后续改动）
- 结论：**PASS**
- 日期：2026-11-13（Asia/Shanghai）
- 仓库：`E:\work\deepseek harness`
- 分支：`feat/eaagp001-ontology-skill`
- HEAD：`d036658ece15ed2d89fda11900c4d40ba1b9a189`（短 SHA `d036658`）
- Node：`C:\Program Files\nodejs\node.exe`（v24.19.0），PATH 已将该目录置于最前
- 本报告为新建文件，不覆盖上一份暂缓报告 `.tasks/review/EAAGP-004-v2/qa/run-s9-tc09-pd01-reverify-2026-11-13.md`
- 全程只读：未修改被验代码，未 git commit / push / checkout / stash / reset，未改分支
- TC-RUN-09、PD-RUN-01 本轮未重开完整复验；仅核对 `/resume` 回归，结论见第 7 条

## 1. 复验范围与备份对照

对照备份（均存在）：

- `governance/src/task-run-review.ts` ← `.bak-20261113-s9sec`（2026-11-13 15:22:54，Asia/Shanghai）
- `governance/test/run-tenant-termination.test.mjs` ← `.bak-20261113-s9sec`（2026-11-13 15:34:46，Asia/Shanghai）

相对备份的实质改动：

- 新增 `requireTerminationPrincipal` / `authorizeTerminationTenant` / `writeAuthzLog`。跨租户对外改 404 `RUN_NOT_FOUND`，审计仍记 `TENANT_ACCESS_DENIED` 或 `TENANT_MISMATCH`；无成员先走 `tenantScope`，对外与审计均为 403 `TENANT_MEMBERSHIP_REQUIRED`；成功路径补 `authz_log.allowed=true`。
- `/termination-request` 允许已认证 `serviceId`，租户只取 `serviceTenantId`，不取 `body.tenantId`；节点证书拒绝。`/terminate` 仍走人工 `requireUser()`，拒绝 service 冒充与节点证书。
- 测试由先前 6 项扩为 11 项，覆盖上述口径及 `/resume` 回归。

工作树中还有其他模块未提交改动（AUTO、FLT、MKT、AST 等），不计入本卡。本卡只评上述两个文件相对 `.bak-20261113-s9sec` 的差异。

## 2. 七条口径逐条核对

每条均以实现 file:line 与独立复跑证据为准，不采信 RUN 自称数字。隔离复跑 11/11、全量中本卡 11 项全部通过。

### 2.1 跨租户：HTTP 404 `RUN_NOT_FOUND`，审计记真实拒绝原因，状态与复核任务不变 — 成立

- 实现：`governance/src/task-run-review.ts:811` 将 `TENANT_ACCESS_DENIED` / `TENANT_MISMATCH` 视为跨租户拒绝；`:875-880` 先写审计再对外改抛 `404 RUN_NOT_FOUND`；`:849` 注释明确审计不改写为 `RUN_NOT_FOUND`。
- `/termination-request` 与 `/terminate` 均经 `authorizeTerminationTenant`（`:1013`、`:985`）。
- 测试：`run-tenant-termination.test.mjs:137-158`（termination-request：404 `RUN_NOT_FOUND`，run 仍 `AWAITING_REVIEW`，复核仍 `PENDING`，`data_scope=TENANT_ACCESS_DENIED` 且 `!== 'RUN_NOT_FOUND'`）；`:224-238`（`/terminate` 同样 404，审计 action=`task.terminate`，`data_scope=TENANT_ACCESS_DENIED`，`allowed=false`）。

### 2.2 无成员：已有 run 与未知 id 均为 403 `TENANT_MEMBERSHIP_REQUIRED`（先校成员资格再查 run） — 成立

- 实现：`authorizeTerminationTenant` 先调用无参 `tenantScope(req)`（`:864-870`），失败即按原码拒绝并审计，不会进入随后的 `authorizeTask`（`:873-881`）。`fleet-auth.ts:48-50` 在无 `tenantIds` 时抛 403 `TENANT_MEMBERSHIP_REQUIRED`，此时尚未查 run。
- 测试：`:161-176`（termination-request，existing + unknown 均为 403，两条审计 `data_scope=TENANT_MEMBERSHIP_REQUIRED` 且 `allowed=false`，已有 run 状态不变）；`:258-268`（`/terminate` 同样对已有与未知 id 均 403）。

### 2.3 有成员访问真正未知 id：404，审计可为 `RUN_NOT_FOUND` — 成立

- 实现：成员资格通过后，`authorizeTask`（`fleet-auth.ts:106-113`）查无记录时 `deny('RUN_NOT_FOUND', ..., 404)`。该码不在 `CROSS_TENANT_DENY_CODES` 中，故 `:876-881` 只记审计并原样抛出，不改写。
- 测试：`:179-187`，404 `RUN_NOT_FOUND`，审计为 `['RUN_NOT_FOUND', false]`。

### 2.4 同租户成功：`authz_log.allowed=true`，action 分别为 `task.termination_request` / `task.terminate` — 成立

- 实现：成功写入见 `:995-1001`（`task.terminate`，`allowed: true`）与 `:1023-1029`（`task.termination_request`，`allowed: true`）。
- 测试：`:190-206`（termination-request 成功，`allowed=true`，actor=`u.operator-a`，走完 D3 链至 `TERMINATED`）；`:241-255`（`/terminate` 成功，`allowed=true`，actor=`u.owner-a`）。

### 2.5 `/terminate` 与 `termination-request` 对外错误码、检查顺序一致；拒绝审计 action=`task.terminate`；进程内 `allowedTenantIds` 钉住仍 403 — 成立

- 两条 HTTP 路由检查顺序相同：`requireTerminationPrincipal` → `authorizeTerminationTenant`（先 `tenantScope` 再 `authorizeTask`）→ `requestTermination`。对外错误码由同一辅助函数决定，仅 `kind` / `action` / `scope` 不同（`:982-1003`、`:1010-1030`）。
- `/terminate` 拒绝审计 action 为 `task.terminate`：`:985` 传入该 action，测试 `:224-238` 已核对。`termination-request` 拒绝审计为 `task.termination_request`（`:1013`，测试 `:151-158`、`:172-176`）。
- 进程内钉住：`requestTermination` 在事务内按 node 归属复核 `allowedTenantIds`，不匹配仍 403 `TENANT_ACCESS_DENIED`（`:684-694`），不会走 HTTP 层的 404 改写。测试 `:209-221`：钉在 `TENANT_B` 或空数组均 403，同租户钉住可终止。

### 2.6 已认证 `serviceId` + 匹配 `serviceTenantId` 可终止；`body.tenantId` 无效；`x-node-id` 必须被拒 — 成立

含 Manager 补充：`/termination-request` 允许已认证 `serviceId`，租户只取 `serviceTenantId`（`body.tenantId` 无效）；节点证书拒绝。

- 身份：`requireTerminationPrincipal(..., 'system')` 在 `:834-835` 接受 `auth.serviceId`，actor 为 `service.${serviceId}`；无 user、无 service 时 401 `HUMAN_OR_SERVICE_IDENTITY_REQUIRED`（`:837-838`），据此拒绝只有 `nodeId` 的节点证书。`/terminate` 走 `'human'`，经 `requireUser()`（`fleet-auth.ts:21-23`）对节点证书返回 401 `HUMAN_IDENTITY_REQUIRED`（`:840`、`:983`）。
- 租户来源：`authorizeTerminationTenant` 调用 `tenantScope(req)` 不传 requested / body（`:866`）。`fleet-auth.ts:37-40` 对 service 只取 `auth.serviceTenantId`（或环境变量默认值），不读请求体。路由里 `body` 只取 `reason` / `reasonRef`（`:1014-1020`），没有把 `body.tenantId` 交给授权或终止逻辑。
- 测试：`:271-299`，`serviceB` 且 `body.tenantId=TENANT_A` 仍 404，审计 `user_id=service.sec`、`data_scope=TENANT_ACCESS_DENIED`；`serviceA` 且 `body.tenantId=TENANT_B` 仍 200 并终止，成功审计 `allowed=true`。`:301-315`，节点证书调用 termination-request 为 401 `HUMAN_OR_SERVICE_IDENTITY_REQUIRED`，调用 `/terminate` 为 401 `HUMAN_IDENTITY_REQUIRED`，run 状态不变。

### 2.7 `/resume` 对匿名/同租户/跨租户/未知 id 仍统一 409 `PAUSE_NOT_SUPPORTED`，不查库 — 成立（resume 回归仍通过）

- 本轮 S9 未改 `governance/src/fleet-v1.ts`。实现仍为 `:505-507`：路由直接 `409 PAUSE_NOT_SUPPORTED`，处理函数不使用 `req` 查库、不迁状态。
- 测试：`run-tenant-termination.test.mjs:318-337`，匿名 / 同租户 / 跨租户 / 未知 id 均为 409 `PAUSE_NOT_SUPPORTED`，既有 run 状态不变。隔离与全量中该项均通过。
- 因此不升级为问题，也不重开 TC-RUN-09；仅在本报告记「resume 回归仍通过」。

## 3. 独立复跑结果

命令均在指定目录执行，官方 Node v24.19.0，PATH 前置 `C:\Program Files\nodejs`。开跑前确认无其他 QA 全量或嵌入式 Postgres 占用。证据目录（新建，未覆盖既有日志）：`.tasks/review/EAAGP-004-v2/qa/evidence-s9-sec-reverify-20261113/`。

| 命令 | 工作目录 | 结果 | 退出码 |
| --- | --- | --- | --- |
| `node --import tsx --test test/run-tenant-termination.test.mjs` | `governance` | **11/11 通过**（fail 0），约 64132 ms；动态端口 53217 | **0** |
| `node .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit` | `governance` | **0 错误** | **0** |
| `node --import tsx --test test/*.test.mjs` | `governance` | **163 tests，pass 162，fail 1**，约 202357 ms | **1** |
| `node --test test/*.test.mjs` | `node-agent` | **51/51 通过**（fail 0），约 4257 ms | **0** |

说明：

- 隔离文件 11 项与全量中的同名 11 项（10 个 `S9:` + 1 个 `/resume`）全部 `✔`，见全量日志约第 491–501 行。
- RUN 自称全量为 161 tests / 160 pass / 1 fail。本次独立复跑为 **163 / 162 / 1**，多出的 2 项来自工作树中其他模块未提交测试，不计入本卡，也不改结论。
- 不以 RUN 自称的 11/11、tsc 0、51/51 为据；以上数字均由本次复跑得出，并与其一致的部分已交叉核对。

## 4. 全量中那 1 项 AUTO G2 失败：另计，不计入 S9

- 失败用例：`governance/test/automation-dispatch.test.mjs:434`「G2：乱序事件（新调用只有 FINISHED）不把 INVOKED 改回可重试」。
- 断言位置：同文件 `:452`，`AssertionError: 回退被拒须写审计`（期望审计含 `result=REJECTED_REGRESSION` 且 `to=NOT_INVOKED`，实际为 false）。
- 与 S9 无关：本卡只改 `task-run-review.ts` 与 `run-tenant-termination.test.mjs`，未改 `automation-dispatch` 或 `flt-tool-events.ts`。该失败与已知项一致——FLT 不再下发回退中的 `NOT_INVOKED`，AUTO 断言待其自身修改。按 Manager 口径此项另计，不计入 S9，本次也不当作 G2 补验，未改 AUTO 测试。
- S9 的 11 项在全量中全部通过。

## 5. 问题项

- 本卡范围内无阻断缺陷，七条口径及 Manager 补充的身份 / 成功审计要求均成立。
- 已知、不计入本卡：AUTO G2 断言失败（见第 4 节），待 AUTO 自行改断言后再补验。
- 非本卡：工作树其余未提交改动、全量 163 与 RUN 自称 161 的差数。

## 6. 结论

**PASS**。S9 已按入账五条及本轮「404 与身份契约」后续改动实现；独立复跑隔离 11/11、tsc 0 错误、node-agent 51/51；全量中本卡 11 项全部通过。`/resume` 回归仍通过。AUTO G2 失败另计。
