# B-1 部署前 SEC+QA 独立复核与书面结论（`B-1-DEPLOY-20261208-01`）

- 复核类型：**SEC + QA 合并独立复核（只读）**——读码 + 独立复跑 + 文档逐条比对；**未部署、未写库、未改 env/compose、未重启、未连生产**
- 授权：Human 明确授权「**B-1 部署前书面结论**（只读，不改生产）」。本报告是**开窗门禁 G0-7 的输入之一**，不替代 Human 放行、不替代具名人类 QA/SEC 签署、不构成执行授权
- 复核对象：
  - [`docs/ops/b-1-deploy-package.md`](b-1-deploy-package.md)（`sha256 de2059ed…aaeb0`，842 行，状态 `PREPARED / NOT RUN`）
  - [`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql)（`sha256 ba4b2dd82f1d32539e4da554acaac34bdbb2a3555ac459528366bb2dd497dd29`，242 行）
  - [`deploy/b-1-policy-selftest.mjs`](../../deploy/b-1-policy-selftest.mjs)（`sha256 9466183b…66a488`）
  - [`docs/ops/evidence/b-1-policy-sql-20261208/README.md`](evidence/b-1-policy-sql-20261208/README.md)、[`docs/ops/evidence/c1-ac7-negative-fix-20261208/README.md`](evidence/c1-ac7-negative-fix-20261208/README.md)
  - 关联：[`b-1-get-sessions-pdp-issue.md`](b-1-get-sessions-pdp-issue.md)、[`b-1-fix-implementation.md`](b-1-fix-implementation.md)、[`c1-ac7-negative-matrix.md`](c1-ac7-negative-matrix.md)、[`c1-enforce-change-record-20261208.md`](c1-enforce-change-record-20261208.md)
- 代码基线：本会话 `HEAD = 1e686df`（docs 分支）；候选发布源 **`R = 023559646a5d08848d5ffab9f74d8485a2ffe953`** = `origin/integration/eaagp-20261207` tip
- 复核时间：`2026-12-08 13:30–13:45 +08`（只读）；目标窗口：`2026-12-09 14:00–15:30 +08`
- 环境：Windows / pwsh 7；Node `C:\Program Files\nodejs\node.exe` v24.19.0（PATH 默认 node 为 v16.13.1，**不可用**）；Git 2.55.0.windows.3；本地 `embedded-postgres`（LAB 夹具，非生产）
- 边界：**没有生产访问**。本报告不构成 `AUTHZ_PEP_MODE=enforce` 授权、不构成生产准入（维持 `NOT ADMITTED`）、不改写生产 AC7-08/09 的 `NOT RUN` 事实

> **一句话结论：`CONDITIONAL` —— 有条件允许 2026-12-09 14:00 窗口。** 变更设计本体（顺序、policy 语义、handler PDP、跨租户 403、shadow 不变量、R1–R4）**成立且可执行**；但**部署包有 4 处口径错误会在窗口内直接制造假失败/假通过**（V9 期望 200、T_switch 定义、`SESSION_FETCH_FAILED` 检索、V10 理由码），且 **S0 前置（具名见证人/QA/SEC、LAB R1+R3 演练、`R` 冻结、节点包构建、探针工具预检）在本次复核时尚未闭合**。上述 C-1…C-9 必须在 **2026-12-09 13:30 +08 前**闭合并在证据包登记；任一未闭合 → **不得开窗（S0），窗口顺延**。

> **⚠ 后续状态更新（2026-12-08 14:40 之后，以本块为准）**：本报告 §9.2 的“S0 三项在复核时未闭合”是 **13:30–13:45 复核时点**的结论，此后已发生：
> - **C-5 / C-6 → CLOSED（Human-attested relay）**：Human（li）2026-12-08 14:40 转达黄国庆（`00001509`）已逐项确认 W-0…W-9 及 C-5 LAB R1/R3 证据；记 **CLOSED（Human-attested）**，**不是本人亲笔/企业微信原件**，原件待补（[`b-1-witness-signoff-sheet.md`](b-1-witness-signoff-sheet.md) §7）。
> - **E-6 = Human override**：本窗口**豁免具名 QA/SEC 自然人签署**（接受代理复核报告 + Human 书面确认）；**不适用于生产准入，准入前必须补**，不得写成“QA/SEC 已签署”（签署单 §8）。
> - **C-9 → PASS（企业 CA 只读连通）**：`node.win.1` 实测 200/TLSv1.3/`TLS_AES_128_GCM_SHA256`/CN `*.lcetron.com`/authorized=true（[`enterprise-probe-PASS.txt`](evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt)）。
> - 本报告**仍为代理复核**，不因上述更新变成具名 QA/SEC 签署；`NOT ADMITTED` 与生产 `NOT RUN` 项不变。状态汇总见 [`b-1-c6-c7-c9-status-20261208.md`](b-1-c6-c7-c9-status-20261208.md) §4。

---

## 0. 结论摘要

| # | 复核项 | 独立结论 |
|---|---|---|
| 1 | 顺序硬约束（G0→B0→P0→部署→policy→节点切换→24h） | **PASS**；「policy 先于节点切换」的因果论证成立（§3.1） |
| 2 | 回滚 R1–R4 | **CONDITIONAL**：R1→R2→R3→R4 顺序与幂等成立；**R3 不回滚源码目录**、R1 依赖人工替换配置路径（F-5 / §3.2） |
| 3 | 停止点 S0–S9 | **PASS（口径完整）**；建议补 **S3b**（部署后 C1 运行态冒烟）与 **S10**（证据完整性）（§3.3） |
| 4 | 验证矩阵 V1–V15 | **CONDITIONAL**：V9 期望与代码矛盾（F-1）、V10 理由码过期（F-2）、V2≡V5 重复、V8 仍 `NOT RUN`（§3.4） |
| 5 | policy 唯一行 / 禁 `market:*` / 幂等 | **PASS**：SQL 与生产表结构一致、前置/后置 fail-closed、并发安全、重跑 no-op（§4） |
| 6 | handler 级 PDP（`requireNodeSessionRead`） | **PASS**：复用 route-PEP Decision 或就地求值，DENY/503 fail-closed，不重复写 Decision（§5.1） |
| 7 | 跨租户 403 | **PASS**：列表路由资源门禁 `SHR_*` + F1 `RUNTIME_IDENTITY_TENANT_MISMATCH` 双层（§5.2） |
| 8 | shadow 不变 | **PASS（含限定）**：B-1 为增量路由；F1 是**显式行为收紧**（LAB 200→403），部署即生效，需窗口内立即冒烟（F-6/§5.3） |
| 9 | 24h 观测 O1–O8 | **CONDITIONAL**：`T_switch` 定义与探针顺序自相矛盾（F-3）；O2 容差过宽、O4 含空指标（F-10/F-11） |
| 10 | **2026-12-09 14:00 窗口** | **有条件允许**：C-1…C-9 于 12-09 13:30 前闭合 → **开窗**；否则 **不开窗、顺延**（§7/§9） |
| 11 | 生产准入 / AC7 生产验收 | **不变**：`NOT ADMITTED`；生产 AC7-08/09 仍 `NOT RUN`，不得写成 PASS |
| 12 | 本次总判定 | **`CONDITIONAL`** |

任务书四项要求 → 本报告位置：① 顺序/回滚/停止点/矩阵 → §3；② policy + handler PDP + 跨租户 + shadow → §4/§5；③ 书面结论与窗口许可 → §7/§9；④ 见证人/QA 签署项 → §8。

---

## 1. 复核范围、独立性与边界

### 1.1 实际执行的只读动作

1. **仓库事实**：`git rev-parse`、`git merge-base --is-ancestor`、`git rev-parse R:governance`/`R:node-agent`、`git diff 0235596 1e686df -- governance deploy node-agent`、`git show 9cdcdf0 --stat`、`git show c96a532`（F1–F3 全量 diff）。
2. **源指纹独立复算**：`git archive --format=tar -o … 0235596 governance` → sha256/字节数；`Get-FileHash` 复算 policy SQL。
3. **代码审阅**：`governance/src/pdp.ts`（匹配面 / deny 优先 / `data_scope` / 快照 digest）、`pep.ts`（route-PEP 装配、Decision 落库、模式判定）、`route-security.ts`（`mkt.session.node.list`、`market.node-session-list` 投影、human 会话读路由）、`delivery/session-api.ts`（新 handler、`requireNodeSessionRead`、legacy handler、human 拒绝分支）、`runtime-identity/pep.ts`（F1/F2/F3）、`node-agent/session-client.mjs` + `node-agent.mjs`（`pendingRoute`、`SESSION_FETCH_FAILED`、轮询间隔）、`db/schema.sql` + `db/migration-v31-node.sql` + `db/migrations.mjs`。
4. **独立复跑（本地，非生产）**：`deploy/b-1-policy-selftest.mjs`、`governance/test/b-1-node-session-discovery.test.mjs`、`governance/test/c1-ac7-negative-matrix.test.mjs`、`node-agent/test/session-client.test.mjs`、`tsc --noEmit`（§2.2）。
5. **定向探针（内存替身）**：直接 `evaluateDecision()` 求 node 主体在 legacy 资源上的结论（§2.4，用于核对 V10 口径）。
6. **探针工具能力检查**：本机 `curl.exe` 与 Git-for-Windows `curl` 的 TLS 后端（§6 F-7）。

### 1.2 独立性

- 本报告由**独立 Agent 会话**完成；未参与 B-1 修复实现、未参与部署包编写、未使用执行人身份、未连生产。
- 与执行侧仅共享**仓库读权限**与本地 Node/embedded-PG 运行环境，不构成执行角色共享。
- **具名人类 QA/SEC 仍未签署**：本报告的代理签署只代表独立复核结论，不替代 `00001509`（见证人）与具名 QA/SEC 的人类签署（§8）。

### 1.3 本次未执行（`NOT RUN`）

1. 未连 `10.0.6.185`、未向生产发任何请求；未跑任何生产 SQL；未读生产日志/证据目录。
2. 未构建治理面镜像、未构建/发布节点包、未改 env/compose/节点配置、未重启。
3. **未做 LAB R1+R3 回滚机械演练**（部署包 §11/§14 亦自认 `NOT RUN`）——这是 S0 硬门禁。
4. 未跑「目标回归全量」（route registry / session authz / deliv session / lease / node-agent 全量）；只跑 tsc + 4 个定向套件。
5. 未验证 24h 观测、5xx=0、业务表计数、生产跨租户真实节点负向、生产 AC7-08/09。
6. 未验证生产 `policy` 表上的触发器/权限/锁等待与真实数据分布。

---

## 2. 独立复算（不引用部署包数字）

### 2.1 源与指纹

| 项 | 部署包声明（§2.3） | 本次独立复算 | 判定 |
|---|---|---|---|
| release commit `R` | `023559646a5d08848d5ffab9f74d8485a2ffe953` | `git rev-parse origin/integration/eaagp-20261207` 同值 | **一致** |
| `9cdcdf0` / `c96a532` ⊆ `R` | 是 | `merge-base --is-ancestor` 两者均 0 | **一致** |
| `R:governance` tree | `6a875d6d164d2b19b5eb442314f9906767423181` | 同值 | **一致** |
| `R:node-agent` tree | `45e623147495147d281ae7129ab191825ae80260` | 同值 | **一致** |
| `git archive R governance` | sha256 `bfeea409…7b62f04`，`10,280,960 B` | 逐字节复算同 sha、同字节；Git 2.55.0.windows.3 | **一致（可复现）** |
| policy SQL sha256 | `ba4b2dd8…dd29` | 同值 | **一致** |
| `R` 是否已冻结 | **否**（候选） | 当前远端 tip 仍为 `0235596`；**冻结动作仍未发生** | 需 C-7 落登记 |
| `R` vs 本 docs 分支 | 文档称「docs 分支不是发布源」 | `git diff 0235596 1e686df -- governance deploy node-agent` **仅新增** `deploy/b-1-apply-policy.sql`、`deploy/b-1-policy-selftest.mjs`；`governance/`、`node-agent/` **零差异** | 本次复跑对 `R` 等效（限定成立） |

### 2.2 独立复跑结果

| 套件 | 部署包声明 | 本次结果 | 判定 |
|---|---|---|---|
| `deploy/b-1-policy-selftest.mjs` | 13/13 PASS | **13/13 PASS**（apply / 重复 apply no-op / DELETE / 回滚幂等 / 重放 / `market:*` / deny / 错 scope / 重复行 / 错租户 / 缺节点 / 最终干净 apply） | **一致** |
| `governance/test/b-1-node-session-discovery.test.mjs` | 9/9 PASS | **9/9 PASS** | **一致** |
| `governance/test/c1-ac7-negative-matrix.test.mjs` | 15 tests / 15 pass，SUMMARY 14/14、0 `KNOWN_GAP` | **15/15 pass**；SUMMARY `total=14 pass=14 knownGaps=[]`；`shadowFolded` 12 行 12/12；`sessionReason=RUNTIME_SESSION_NOT_FOUND` | **一致** |
| `node-agent/test/session-client.test.mjs` | 12/12 PASS | **12/12 PASS** | **一致** |
| `tsc --noEmit` | G0-5 要求 exit 0 | **exit 0** | **一致（仅类型检查）** |
| 目标回归全量 / `npm test` | G0-5 要求 | **NOT RUN** | 保留 |

### 2.3 变更范围（与声明比对）

- `9cdcdf0`：11 文件；生产代码 = `route-security.ts`（+24）、`pdp.ts`（+10/−4）、`delivery/session-api.ts`（+139）、`node-agent/*`（+29 左右）。**无迁移、无 compose/env 变更**。
- `c96a532`：**唯一生产代码文件** `governance/src/runtime-identity/pep.ts`（+93）+ 矩阵测试；**无迁移、无 node-agent 改动**。
- 结论：部署包 §2.1 的「三部分并集、无迁移」**成立**；`G5 expected applied=0` 与 `migrations total=70`（`db/migrations.mjs` 含 `schema.sql` 共 70 条）**自洽**。

### 2.4 V10 口径的定向探针（本次新增证据）

```
buildPrincipal({nodeId:'node.win.1', tenantId:'tenant-a'})  →  kind=node, roles=[], subjectId=node.win.1
evaluateDecision(空 policy, action=mkt.session.read, resource='market:*')
  →  { effect: 'DENY', reason: 'NO_MATCHING_POLICY' }
```

`pdp.ts` 把 **node 主体**加入匹配面后，`reasonCode` 由 `NO_ROLE_ASSIGNMENT` 变为 `NO_MATCHING_POLICY`（`pdp.ts` 的 `policySubjects.length > 0` 分支）。这与修复实现文档 [`b-1-fix-implementation.md`](b-1-fix-implementation.md) §3.2/§5 的声明**一致**，与部署包 §3.3/§9.2 **不一致**（见 F-2）。

---

## 3. 顺序、回滚、停止点、验证矩阵

### 3.1 顺序硬约束

| 序 | 部署包要求 | 独立核对 | 判定 |
|---|---|---|---|
| 1 | G0 全绿才允许构建 | 门禁含源码祖先、AC7 14/14、B-1 9/9、tsc、净源归档、SEC/QA 结论 | **合理**；G0-7 即本报告（尚为 CONDITIONAL，见 §9） |
| 2 | B0 备份先于任何变更 | 镜像 tag、全库 dump、policy 快照、env/compose 指纹、节点包/配置/bundles | **合理**；应补「`RESIDENT_CONFIG` 实际路径」落证据（C-8） |
| 3 | P0 只读基线先于部署 | 容器/镜像/env/迁移/policy/节点/运行态 | **合理**；建议增列 `AUTHZ_PEP_ENFORCE_ROUTES` / `AUTHZ_PEP_SHADOW_ROUTES` 取值（W-8） |
| 4 | 治理面先部署（只加路由） | 新路由为增量；legacy handler 未改；旧节点在 shadow 下仍 200 | **成立**（代码核对） |
| 5 | policy 必须先于节点切换 | 节点切到新路由后无 policy 即 403；policy 先加而节点仍 legacy 时策略不生效 | **成立**，且为**因果必然**，不是风格偏好 |
| 6 | 负向探针 → 节点切换 → 24h | 顺序本身成立，但 `T_switch` 定义与「负向探针均在 T_switch 之前」冲突 | **CONDITIONAL**（F-3） |

补充核对（部署包未写、但影响「顺序不可交换」的成立性）：

- **policy apply 到节点切换之间存在安全中间态**：policy 已存在、节点仍 legacy → 仅多一行未被使用的授权行；此时无论 V4 成功与否都不影响业务。**该中间态可安全停留**，故「节点包未就绪」时停在 policy 之后是允许的（但不得在 24h 观测意义上宣称窗口完成）。
- **节点切换后的第一个 15s 周期**即产生新路由 PERMIT；N7 的「5 分钟内 ≥10 次 PERMIT」与 15s 轮询一致（`SESSION_POLL_MS` 默认 15000，`node-agent.mjs`）。

### 3.2 回滚 R1–R4

| 层 | 独立核对 | 判定 |
|---|---|---|
| R1 节点回 legacy | 先停任务/杀进程、备份配置、删 `SESSION_PENDING_ROUTE` 行、重启、看日志——顺序正确；**默认脚本只改 `config.env`**，若变量在 `resident.env` 需人工替换两处路径 | **CONDITIONAL**（F-5） |
| R2 删 policy | SQL 谓词精确、幂等、`DELETE 0/1` 均不报错；**必须在 R1 之后**（否则节点立刻 403） | **PASS** |
| R3 回滚镜像 | `rollback-b1` tag + `up -d --no-deps --force-recreate`（禁 `--build`）可行；compose 服务名为 `governance` → 镜像名 `deploy-governance`，retag `:latest` 生效；**不回滚 `/opt/eaagp/governance` 源码目录** | **CONDITIONAL**（F-5） |
| R4 全量恢复 | 明确「仅 R1–R3 失败且影响扩大」、需 Human/DBA 批准、禁删审计、禁改 `AUTHZ_PEP_MODE` 当回滚手段 | **PASS** |
| 演练 | 部署包自认「生产回滚未演练；LAB R1+R3 亦 `NOT RUN`」 | **S0 未闭合**（C-4） |

**R3 的残余风险（F-5）**：回滚后运行镜像回到 `055be0b3…`，但 `/opt/eaagp/governance` 仍是新源。未来任何一次 `docker compose up -d --build`（例如无关的排障重启）都会**静默重建 B-1 镜像**，形成「源码新 / 镜像旧」漂移且无人知晓。部署包仅在「`rollback-b1` 不存在」时才提到从 `pre/governance-src` 恢复。**要求**：R3 完成后必须二选一——(a) 从 `pre/governance-src` 逐字节恢复源码；或 (b) 在证据与变更单登记「源码=新 / 镜像=旧」的漂移事实并开修复单。LAB 演练必须覆盖该动作。

### 3.3 停止点 S0–S9

| 停止点 | 独立核对 | 判定 |
|---|---|---|
| S0 授权/窗口/见证人/演练/基线 | 覆盖了本次复核发现的主要前置缺口 | **完整** |
| S1 G0 未过 | 覆盖 F1–F3 未入 `R`、AC7 未 14/14、B-1 未 9/9、回归/tsc 失败 | **完整** |
| S2 归档/树/镜像标记不符、构建失败 | 完整 | **完整** |
| S3 部署后 healthz/迁移/重启 | 完整；**建议在 S3 与 S4 之间补 S3b**：部署后 5 分钟内 C1 运行态冒烟（心跳 PERMIT、RIT 续期、无 `RUNTIME_IDENTITY_TENANT_MISMATCH`）——F1 是本窗口随镜像生效的行为收紧 | **建议增补** |
| S4 无 policy 探针不是 403 | 完整（尤其 200 → R3、不插 policy） | **完整** |
| S5 policy apply 失败或探针非 200/PERMIT | 完整；措辞「R2+R3」应注明「节点尚未切换，R1 不适用（no-op）」，避免与 §11「禁止跳层」冲突 | **完整（措辞待补）** |
| S6 human/跨节点/跨租户非 403 | 完整（同上措辞） | **完整** |
| S7 节点切换失败 | 判据含「5 分钟无 PERMIT / 403 / `SESSION_FETCH_FAILED` / 心跳断档 >60s / 反复重启」；**`SESSION_FETCH_FAILED` 在日志中不可检索**（F-4） | **CONDITIONAL** |
| S8 24h 异常 | 完整；受 `T_switch` 口径影响（F-3） | **CONDITIONAL** |
| S9 范围蔓延 | 完整（禁改 `AUTHZ_PEP_MODE`/env/compose、禁删审计、禁 `market:*`） | **完整** |

建议增补 **S10（证据完整性）**：证据目录不可写、`SHA256SUMS` 校验失败、探针 `requestId` 无法与决策行一一对应、或出现「PERMIT 行被当作已授权跨节点访问」的错误归因 → **停止收窗，不签 PASS**（本窗口以证据为唯一交付物；证据不可对账时任何 PASS 都不成立）。

### 3.4 验证矩阵 V1–V15 逐项

| V | 部署包期望（原文摘要） | 独立核对 | 判定 / 修正 |
|---|---|---|---|
| V1 | 部署健康：running/restart 0/migrations 70/healthz 200 | 与 `migrate-up.mjs` 日志格式 `applied=0 skipped=70 total=70` 自洽 | **可执行** |
| V2 | 新路由存在：human → `403 NODE_IDENTITY_REQUIRED`（非 404） | handler 首查身份，正确 | **可执行**；但与 V5 完全重复（F-12） |
| V3 | 无 policy → `403 ACTION_DENIED` / `NO_MATCHING_POLICY` + 1 行 DENY | `requireNodeSessionRead` 复用 route-PEP DENY，正确 | **可执行** |
| V4 | 有 policy → 200 `items:[]`；`PERMIT/EXPLICIT_ALLOW`；`enforced=false`；`diff=MATCH` | `recordRouteDecision` 落 `subject_kind=node`、`tenant_id=tenant-a`（`buildPrincipal` node 分支）、`resource=market-session:*`；`runtimeActor=null` 已知 | **可执行**（如实记录 `runtimeActor=null`） |
| V5 | human 访问新路由 → 403 | 正确 | **可执行**（与 V2 合并） |
| V6 | 跨节点路径 → `NODE_IDENTITY_MISMATCH` | handler 在 PDP 之前比较 `auth.nodeId` 与 `:nodeId`，正确 | **可执行**；注意此时 route-PEP 可能已写 **PERMIT** 决策行（授权是 action/资源级，身份绑定在 handler），证据须按 `request_hash` 归因 |
| V7 | 跨租户资源 → `SHR_RESOURCE_NOT_REGISTERED` 或 `SHR_TENANT_MISMATCH` | 资源行不存在 → `SHR_RESOURCE_NOT_REGISTERED`（`flt-dsh-resource`），正确 | **可执行**；同样可能先产生 PERMIT 决策行，需归因说明 |
| V8 | service 身份 → 403（生产 `NOT RUN`） | 代码路径存在（`serviceId` → `NODE_IDENTITY_REQUIRED`） | **保持 `NOT RUN（生产）`** |
| V9 | **legacy human → 200（空列表/既有行为）** | **`session-api.ts` 对既非 node 也非 service 的主体直接 `403 NODE_IDENTITY_REQUIRED`（该分支存在于 `9cdcdf0^`，非 B-1 引入）**；B-1 用例与修复实现 §5 均断言 403 | **期望错误 → 必须修正（F-1）** |
| V10 | 旧包 legacy → 200；决策仍 `DENY / NO_ROLE_ASSIGNMENT` | 200 正确；**部署后理由码为 `NO_MATCHING_POLICY`**（§2.4 实测） | **期望过期 → 必须修正（F-2）** |
| V11 | 切换生效：新路由 PERMIT；legacy 新行 0 | 正确 | **可执行** |
| V12 | 24h DENY=0（「负向探针之后起算」） | 与 §10「T_switch = 首次 PERMIT」冲突 | **口径冲突 → 修正（F-3）** |
| V13 | 5xx=0；`AUTHORIZATION_UNAVAILABLE`=0 | 5xx 可查（Fastify `logger:true` 输出 `"statusCode":5xx`）；**`AUTHORIZATION_UNAVAILABLE` 只出现在响应体/错误码，不进日志** | **部分空指标 → 修正（F-11）** |
| V14 | C1 运行态未回归（心跳 ≤60s、RIT PERMIT、模式未变） | 判据正确，但仅在 24h；**F1 随镜像立即生效，应在部署后 5 分钟先冒烟** | **窗口内前移（F-6）** |
| V15 | 无副作用：policy +1，业务表不变 | 合理；建议同时断言 `policy` 行数前后的**差集恰为目标行**（而非仅总数） | **可执行（建议加强）** |

---

## 4. Policy SQL 复核

### 4.1 唯一行与表结构

| 检查 | 结论 |
|---|---|
| 目标行 | `('node.win.1','market-session:*','mkt.session.read',NULL,'allow')` |
| 生产 `policy` 表结构 | `schema.sql`：`id BIGSERIAL PK, subject/resource/action TEXT NOT NULL, data_scope TEXT, effect TEXT NOT NULL DEFAULT 'allow'`；与 INSERT 的 5 列**完全一致**；`node` 表（`migration-v31-node.sql`）`id/tenant_id/status` 与前置查询一致；无后续 `ALTER TABLE policy` |
| 唯一性 | 现有 schema **无唯一约束**；`WHERE NOT EXISTS` + 前置 `v_exact > 1` 拒绝双行，能保证「重跑后仍 1 行」 |
| 自测夹具与生产的偏差 | 夹具缺 `idx_policy_subject` 与真实数据分布（不影响语义，**不构成生产验证**） |

### 4.2 禁 `market:*` / 放宽写法

- PDP 匹配为 `$2 LIKE replace(resource,'*','%')`：`market:*` → `market:%`，会同时命中 `market-session:*`、`market-listing:*` 等；因此 §6.1 的禁止论证**成立**。
- SQL 三层拦截：前置 `v_other_allow`（同主体/同动作/`allow`/非精确行）、后置 `v_market_star`（`resource='market:*'`）、后置 `v_other_allow`；另 `\echo` 段输出宽资源检查（期望 0 行）。**实现与文档一致**。
- 注意：`market:*` 的**后置**检查只匹配字面 `'market:*'`，不含 `'*'`；但 `'*'` 已被 `v_other_allow`/`v_exact`/`v_wrong_scope` 联合拒绝（`'*'` 不满足「`resource='market-session:*' AND data_scope IS NULL`」）。**结论：`'*'` 同样被拒**，无缺口。

### 4.3 幂等与并发

- 单事务 `BEGIN … COMMIT`；`LOCK TABLE policy IN SHARE ROW EXCLUSIVE MODE` 与 PDP 的 `SELECT`（`ACCESS SHARE`）**不冲突**，只阻塞写；`NOT EXISTS` 在持锁后求值 → 并发第二次 apply 不会插第二行。**成立**。
- 重跑：`v_exact=1` → `NOTICE … idempotent no-op`，INSERT 影响 0 行，后置 `v_exact=1` 通过。**成立**（自测用例 2）。
- `psql -v ON_ERROR_STOP=1` 与文件内 `\set ON_ERROR_STOP on` 双保险；`RAISE EXCEPTION` → 非 0 退出 → S4。**成立**。
- `lock_timeout=10s` / `statement_timeout=60s`：在 70 行 policy 表上足够；若窗口内被长事务占用会 10s 失败 → 走 S4（fail-closed），可接受。

### 4.4 `data_scope` 与 deny

- route-PEP 与 handler 兜底求值**都不传 `scope`**（`pep.ts` 只传 `selectedTenantId`；`requireNodeSessionRead` 的 `evaluateDecision` 无 `scope`）→ `data_scope = $4` 恒为 `NULL` 比较 → 只有 `NULL` 或 `'*'` 可命中。**§6.1「写 `tenant-a` 永不匹配」成立**。
- 但 `data_scope='*'` **技术上可命中**（`pdp.ts` 显式允许 `'*'`）；SQL 将其视为「不同 scope」拒绝——**比必要更严，方向安全**。修复实现 §6.1 写的是「NULL / '*'」，与 SQL 的「只许 NULL」存在**文档级不一致**，不阻断（若执行前已有人工 `'*'` 行，SQL 会 STOP，正确 fail-closed）。
- deny 优先：`pdp.ts` 先分 `denyRows`；SQL 前置/后置均拒绝既有 deny。**成立**。
- 生效：`loadPolicySnapshot` 每次求值读全表并重算 digest → 写 policy 后 Decision 缓存自然失效，**无需重启**。**成立**。

### 4.5 审计口径（SEC 必读）

- 直写 `policy` **不产生** `sec.policy.write` API 审计，也不写 `authz_log`（部署包 §6.6 自认）。
- 补偿：变更单 + 执行人/见证人 + 前后快照 + SQL sha256 + psql 输出。**SEC 接受该口径的前提**：W-2（含二次 apply no-op 证据）与 W-9（封存清单）必须齐全，且证据包中**明确写「这是受控 DB 变更，不是无审计静默授权」**（§8）。
- 建议（非阻断）：把「SQL sha256 + 目标行 id + 执行人/见证人 + 时间」另存为一行自定义审计（若治理面已有受控表）或至少写入变更单正文，便于未来按行追溯。

### 4.6 前置条件的一处窄化（F-13，Low）

- SQL 的 `v_other_allow` / `v_deny` 只覆盖 `action='mkt.session.read'`。若生产已存在 `(node.win.1, <任意资源>, '*', …, allow)` 这类**动作通配**行，本 SQL **不会拒绝**，而该行会让 node 主体在 `action='*'` 下命中所有资源。
- 这不是本窗口引入的放宽，但 §6.2 的「无其他 allow」表述**过宽**。要求 W-2 额外跑一条显式查询并记录 0 行：

```sql
SELECT id, resource, action, data_scope, effect FROM policy
 WHERE subject='node.win.1' AND (action='*' OR action<>'mkt.session.read') AND effect='allow';
-- 期望 0 行；非 0 → 停下交 SEC 复核，不得直接 apply
```

---

## 5. handler PDP、跨租户 403、shadow 不变量

### 5.1 handler 级 PDP

- 顺序：身份（service/human → 403 `NODE_IDENTITY_REQUIRED`；路径 ≠ 认证节点 → 403 `NODE_IDENTITY_MISMATCH`）→ `resourceId` 必填（400）→ 租户取认证上下文（缺失 403）→ **`requireNodeSessionRead`** → 资源门禁 → 按 `tenantId + resourceId + status + 未过期` 查询。
- `requireNodeSessionRead`：route-PEP 已求值时**复用同一个 Decision**（不重复写审计）；`AUTHENTICATION_REQUIRED`→401、`AUTHORIZATION_UNAVAILABLE`→503、其余 DENY→403；PEP 不在场时就地 `evaluateDecision` 且不写 Decision 行。**fail-closed 成立**。
- 关键点：**shadow 下该 handler 也执行 PDP**，即「`enforced=false` 但 403」是**设计**而非缺陷（部署包 §9 语义前提已写明）。这是 B-1 的目的，SEC/QA 确认**接受**。
- 兼容：legacy `GET /api/v1/market/sessions` handler **未加** `requireAction`，节点 legacy 在 shadow 仍 200（V10 的 200 部分成立）。

### 5.2 跨租户 / 跨身份 403

| 场景 | 代码路径 | 结果 |
|---|---|---|
| 节点 A 请求 `:nodeId=B` | handler 身份比较（先于 `requireNodeSessionRead` 与资源门禁） | 403 `NODE_IDENTITY_MISMATCH` |
| 节点请求 tenant-b 资源 | 资源门禁按 `resource_id` 查行 → 未登记 | 403 `SHR_RESOURCE_NOT_REGISTERED` / 若登记但租户不符 → `SHR_TENANT_MISMATCH` |
| mTLS 节点 + RIT tenant 与证书节点 tenant 不符（F1） | `certificateNodeTenantOf(req)` 提升为 `expectedTenantId` → `authenticateRuntimeIdentity` claims 步 | 403 `RUNTIME_IDENTITY_TENANT_MISMATCH`（LAB N14 已复跑 PASS） |
| service 身份访问新路由 | handler 显式拒绝 | 403 `NODE_IDENTITY_REQUIRED` |
| 纯 Bearer（无指纹） | `certificateNodeTenantOf` 返回 null → 回落原 `expectedTenantId` | **既有校验逐字不变** |

结论：**跨租户/跨身份拒绝面成立**；V7 的期望码与代码一致。

### 5.3 shadow 不变量（严格表述）

1. **B-1 路由对既有流量零影响**：新增路由 + 未改 legacy handler；旧包在 shadow 下仍 200。**成立**。
2. **F1 不是纯审计改动**：LAB N14 在修复前为 200 且更新 `last_seen`，修复后为 403。生产 `RUNTIME_IDENTITY_MODE=enforce` 已生效（C1），因此**本镜像一上线，该收紧立即在生产生效**。方向正确（fail-closed），但属**行为变更**，必须在窗口内立即冒烟（F-6）。
3. **F2/F3 为审计字段变更**：`shadowFolded` 语义与 `deny.details` 白名单，不改变响应码/拒绝语义（N14/N12 响应码保持）。**成立**。
4. **理由码口径修正**：node 主体在无 policy 时由 `NO_ROLE_ASSIGNMENT` → `NO_MATCHING_POLICY`（§2.4 实测），属**标签修正**，影响 V10 与 §3.3 的期望文案（F-2），不影响 200/403。

### 5.4 policy 语义精度（F-9，SEC 记录项）

- `market-session:*` 经 `LIKE` 展开为 `market-session:%`，会匹配**所有** `mkt.session.read` 的会话资源，包括 `market-session:<sessionId>`（`market.session` resolver）。
- 因此该行的准确语义是「**node.win.1 可对 `mkt.session.read` 动作下的任意会话资源取得 PDP allow**」，**不是**「只能读自己的会话发现」。
- 实际边界由**后续 gate**提供：列表 handler 的 `assertResourceGate`（node/tenant/attestation 绑定）与 manifest handler 的 `resourceIdentityForSession`（session-bound 资源身份）。SEC 认为**可接受**（纵深防御 + 动作复用不新增 Action），但**书面结论与 W-2 必须按上述精确表述写**，不得写成「仅发现路由可读」。
- 若要更窄，只能改代码（新增专用 Action 或 resolver 带 `:nodeId`），属独立变更，**不在本窗口**。

---

## 6. 发现清单

| ID | 严重度 | 发现 | 影响 | 必须动作 |
|---|---|---|---|---|
| **F-1** | **High（阻断 gate）** | §9.2 V9 期望「human legacy → 200」，与代码（`session-api.ts` 对 human 直接 403 `NODE_IDENTITY_REQUIRED`，该分支早于 B-1）、B-1 用例、修复实现 §5 全部矛盾 | §9.4 规定「V1–V7、V9、V11–V15 全部符合」，该 200 **不可达** → 窗口永远无法判 PASS；更危险的是有人会去「修」handler 以满足 V9，从而打开 human 资源门禁 | **改期望**为 403 `NODE_IDENTITY_REQUIRED`（既有语义不变）；human 读路径改探 `GET /api/v1/tenants/:tenantId/sessions`（`mkt.tenant.session.list`，human 主体） |
| **F-2** | Medium（证据正确性） | §3.3 表与 V10 期望 legacy 节点决策 `DENY / NO_ROLE_ASSIGNMENT`；部署后 `pdp.ts` 已把 node 主体加入匹配面 → 实为 `NO_MATCHING_POLICY`（§2.4 实测；修复实现 §3.2/§5 已写明） | 见证人按 V10 取证会记为「不符预期」，或把错误理由码写进 24h 证据；与修复文档自相矛盾 | 改 §3.3/V10 文案为 `DENY / NO_MATCHING_POLICY`；历史 48,325 行仍为旧理由码，需注明「口径变更，不清理」 |
| **F-3** | Medium（口径矛盾） | §10 定义 `T_switch`＝「节点首次出现 `mkt.session.node.list` PERMIT」（即 V4 探针），又要求「负向探针 V3/V6/V7 的 DENY 全部在 `T_switch` 之前」；而 §3.2 顺序把 V4 放在 V6/V7 **之前**；V12 又写「负向探针之后起算」 | 24h O1/O2 的起算点不可唯一确定；若按字面（V4）起算，后续任何 DENY（如重跑 V3、策略被删）都会计入 24h 并被 S8 判为失败；证据无法自洽 | `T_switch` 改为 **N7 首个节点轮询 PERMIT 的 UTC 时间**，并在 O1/O2 排除窗口探针 `requestId` 清单；同步修正 V12 与 §10 措辞 |
| **F-4** | Medium（检测手段） | S7/N6/N7/§5.3/§14 以 `SESSION_FETCH_FAILED` 作为切换失败判据，但该串**只存在于错误对象 `.code`**，节点日志只打印 `error.message`（`会话清单拉取失败: list pending sessions failed: HTTP 403 …`） | 按文档 grep 恒为 0 → **假阴性**：真正的发现链路中断不会被判据捕获（比假阳性危险得多）；P0 的「无 `SESSION_FETCH_FAILED`」也成了空检查 | 判据改为检索 `会话清单拉取失败` 与/或 `list pending sessions failed`（ASCII 更稳），并辅以「5 分钟内新路由 PERMIT ≥10」的正向判据 |
| **F-5** | Medium（回滚可执行性） | (a) R3 不回滚 `/opt/eaagp/governance` 源码 → 源码/镜像漂移，未来任何 `up --build` 静默重放 B-1；(b) R1 默认只改 `config.env`，若 N5 把变量写入 `resident.env`（`RESIDENT_CONFIG`），需人工替换两处路径 | 回滚「看起来成功」但留下定时炸弹；R1 在压力下可能改错文件 → 节点仍走 nodes 路由并 403 | R3 增加「从 `pre/governance-src` 恢复源码，或登记漂移并开单」；B0 记录 `RESIDENT_CONFIG` 实际路径，R1 按该路径参数化；LAB 演练覆盖 `resident.env` 情形 |
| **F-6** | Medium（验证缺口） | F1（证书节点 tenant 权威）**随本镜像在生产生效**（`RUNTIME_IDENTITY_MODE=enforce` 已上线），但 V14 只在 24h 矩阵里；窗口顺序里没有「部署后立即 C1 冒烟」 | 若 F1 与生产某条合法链路冲突，心跳会先失败，而窗口仍按 V3→policy→V4→切换 继续推进，扩大影响面 | 部署 G4/G5 后 **5 分钟内**执行 V14 子集（心跳 `PERMIT`、RIT 续期、无 `TENANT_MISMATCH`、心跳 gap ≤60s）；失败 → S3b → R3 |
| **F-7** | Medium（探针可执行性） | 节点证书探针用 Windows 内置 `curl.exe` + 分离的 `--cert/--key/--cacert` PEM；本机 `curl 8.22.0 (Schannel)` 与 Git `curl 8.21.0 (Schannel)` **均为 Schannel 后端**，对独立私钥文件/PEM 客户端证书的支持与 OpenSSL 不同 | V4/V6/V7 可能在窗口内直接失败（连不上 → 无决策行 → S5/S6 误判回滚） | 12-09 上午做一次**只读**探针预检（同证书、同路径）；备好 `node -e` + `https.request({cert,key,ca})` 的等价探针，并在证据中标注所用工具 |
| **F-8** | Medium（构建净源） | §2.4 用 `cp -a /tmp/gov-b1/governance/. /opt/eaagp/governance/` **且明确不用 `--delete`**，理由是「保留 `.env.prod`/compose 不动」——但 `.env.prod` 与 compose 在 `/opt/eaagp/deploy`，**根本不在 `governance/` 下** | 归档叠加到旧目录：R 中已删除/改名的 `src/*` 会残留在构建上下文并被 `Dockerfile` 的 `COPY src ./src` 带入 tsc，违背 G0-6「净源」与 AP-1 的教训 | 改用全新目录或 `rsync -a --delete`（不会碰到 deploy/ 下的 env/compose）；或在构建前 `diff -r /tmp/gov-b1/governance /opt/eaagp/governance` 记录空差异（排除 `.env.prod` 不适用项） |
| **F-9** | Low（SEC 表述） | `market-session:*` 的真实语义是「action 级会话资源 allow」，不止发现路由（§5.4） | 书面结论若写成「节点只能读自己的发现」会高估最小权限 | §8/W-2 按精确语义签署 |
| **F-10** | Low（观测阈值） | O2 允许 ±20%（下限 ≈4,608 次/24h），相当于容许 **约 4.8 小时**无 PERMIT；与「无长时间为 0」自相矛盾 | 节点侧整段停摆可能不被 24h 指标捕获 | 增逐小时下限（建议 ≥200 次/h）+ 节点侧「会话清单拉取失败」计数=0 |
| **F-11** | Low（空指标） | O4/V13 的 `grep -c 'AUTHORIZATION_UNAVAILABLE'` 在容器 stdout 中**不会出现**（该串只在响应体/错误码表）；只有 `"statusCode":503` 可检出 | 「AUTHORIZATION_UNAVAILABLE=0」永远成立，提供虚假保证 | 以 `"statusCode":503` 计数替代；`AUTHORIZATION_UNAVAILABLE` 仅作响应码记录 |
| **F-12** | Info | V2 与 V5 是同一场景同一期望；S5/S6 的「R2+R3」未注明「节点尚未切换，R1 不适用」 | 证据表重复、与 §11「禁止跳层」措辞冲突 | 合并 V2/V5；S5/S6 补一句「节点未切换，R1 不适用」 |
| **F-13** | Low（SQL 前置窄化） | SQL 的 `v_other_allow`/`v_deny` 只覆盖 `action='mkt.session.read'`；`action='*'` 或其它 action 的既有 node allow **不会被拒绝**；`node.status` 也未校验；§6.2「无其他 allow」表述宽于实现（§4.6） | 若生产已有动作通配 allow，会被当成「无其他 allow」放行；已暂停节点仍可被写 policy（影响低：运行期由资源门禁/证书拦截） | W-2 增跑 §4.6 的显式查询（期望 0 行）；非 0 → 停下交 SEC 复核；§6.2 措辞改为「同 action 下无其他 allow」 |

---

## 7. 开窗前置条件（必须闭合，否则不得开窗）

| ID | 条件 | 责任人 | 截止（+08） | 证据 |
|---|---|---|---|---|
| **C-1** | 修正 **V9** 期望（→ 403 `NODE_IDENTITY_REQUIRED`）并补 human 真实读路径探针（`/api/v1/tenants/:tenantId/sessions`） | Ops + 本 SEC/QA 复核 | 12-09 **12:00** | 改后文档 diff + 复核确认 |
| **C-2** | 修正 **`T_switch`** 定义（N7 首个节点轮询 PERMIT）+ 探针 `requestId` 排除清单；同步 V12/§10 | Ops | 12-09 **12:00** | 改后 SQL 与文档 |
| **C-3** | 修正失败判据（`会话清单拉取失败` / `list pending sessions failed`），覆盖 S7/N6/N7/§5.3/§14；O4 改 503 计数 | Ops | 12-09 **12:00** | 改后文档 |
| **C-4** | 修正 V10/§3.3 理由码为 `NO_MATCHING_POLICY` | Ops | 12-09 **12:00** | 改后文档 |
| **C-5** | **LAB R1+R3 机械演练**（含 `resident.env` 情形、源码恢复、healthz 恢复），记录耗时与证据；未做 → S0 | Ops + 见证人 | 12-09 **12:30** | 演练日志/耗时/前后状态 |
| **C-6** | **具名见证人**（黄国庆 `00001509`）书面确认；**具名 QA、具名 SEC** 指定（本报告不替代） | Human | 12-09 **13:00** | 书面确认（邮件/工单/签署页） |
| **C-7** | **`R` 冻结**：确认远端 tip 仍 `0235596` 或重新冻结并复算 archive sha/tree；若 `R` 变化 → 在 `R` 上复跑 G0-3/G0-4/tsc | Ops | 12-09 **12:00** | `git rev-parse`/archive sha/测试日志 |
| **C-8** | **节点包 `1.0.0-p1-25-b1`** 构建 + `verify-node-pkg` + 发布 + zip sha 回填 §2.3；并记录 `RESIDENT_CONFIG` 实际路径 | Ops | 12-09 **13:00** | zip sha/MANIFEST/`curl -I` |
| **C-9** | **探针工具预检**（Schannel 风险）+ 备用 node https 探针 + 只读连通性验证 | Ops + 见证人 | 12-09 **12:30** | 预检输出（不含 secret） |

> **判定规则**：12-09 **13:30** 复核 C-1…C-9，全部闭合 → **允许 14:00 开窗**；任一未闭合 → **不开窗（S0），窗口顺延至下一工作日**，不得为赶窗口跳过 AC7 复跑、源指纹核对或回滚演练。

开窗后**立即执行**（新增，属窗口内强制项）：

1. **S3b**：G4/G5 后 5 分钟内 C1 冒烟（心跳 PERMIT / RIT 续期 / 无 `TENANT_MISMATCH`）——F1 行为收紧（F-6）。
2. **净源校验**：`diff -r` 或全新目录后再 `build`——F-8。
3. **W-2 扩展查询**：`action='*'` 或其他 action 的 node allow = 0 行——F-13。
4. **证据归因**：V6/V7 即使 403，也可能已产生 **PERMIT** 决策行；按 `request_hash`/`pathParameters` 归因，不得把 PERMIT 行当作「已授权跨节点访问」。

---

## 8. 必须由见证人 / QA 签署的项

> 双人规则：执行人 + 见证人；见证人独立执行只读命令核对；QA 独立复算；SEC 出书面口径。**本文件不代签。**
>
> **2026-12-08 14:40 后续**：C-5/C-6 已按 Human-attested relay 记 CLOSED（非亲笔，原件待补）；具名 QA/SEC 由 **E-6** 本窗口豁免（准入前必须补）。本表 W-0…W-9 / QA / SEC 的**编号与判据**仍是窗口内签署的权威清单，不因 E-6 而删除；窗口内见证按部署包 §12.3 / 本表继续执行。

| ID | 签署人 | 内容（期望） | 证据 |
|---|---|---|---|
| **W-0** | 见证人 | B0 完整：`old-image.txt`/`rollback-image-inspect.txt`、dump+sha、`policy-before.tsv`、env/compose sha（`b64e2353…efb688` / `e9bb19f5…6e38`）、节点备份、`RESIDENT_CONFIG` 实际路径 | `pre/*` |
| **W-1** | 见证人 | `R` 含 `9cdcdf0`+`c96a532`；archive sha `bfeea409…`、tree `6a875d6d…`；新镜像 ID；`B1_DIST_MARKERS_OK` | 构建/标记输出 |
| **W-2** | 见证人 | policy **恰 1 行** `node.win.1 / market-session:* / mkt.session.read / NULL / allow`；无 `market:*`/无 `'*'`/无 deny/无 `action='*'`；**二次 apply = no-op 且行数仍 1**；行数差集恰为目标行；按 §5.4 精确语义签署 | `policy/apply.txt`×2、前后快照 |
| **W-3** | 见证人 | 无 policy 探针 = 403 `ACTION_DENIED` / `NO_MATCHING_POLICY` + 1 行 DENY 决策 | 响应 + 决策行 |
| **W-4** | 见证人 | 有 policy 探针 = 200；决策 `PERMIT / EXPLICIT_ALLOW`、`subject_kind=node`、`tenant_id=tenant-a`、`resource=market-session:*`、`pepMode=shadow`、`enforced=false`、`diff=MATCH`；**如实记录 `runtimeActor=null`（B1-4 已知）** | 响应 + 决策样本 |
| **W-5** | 见证人 | 负向 403：human `NODE_IDENTITY_REQUIRED`、跨节点 `NODE_IDENTITY_MISMATCH`、跨租户 `SHR_*`；`requestId` ↔ 决策行一一对应（含 PERMIT 行的归因说明） | `post/v*-*.json` |
| **W-6** | 见证人 | 节点切换：zip sha 与 §2.3 一致；`SESSION_PENDING_ROUTE=nodes` 恰 1 行；`NODE_ID` 与登记一致；5 分钟 ≥10 次新路由 `PERMIT`；legacy 新行 0；**无「会话清单拉取失败」** | `node/*`、决策计数 |
| **W-7** | 见证人 | 24h：O1=0（排除探针）、O4 5xx=0、O5=0、O7 心跳/RIT、**逐小时下限** | `post/hourly-*.tsv`、`summary.txt` |
| **W-8** | 见证人 | 未变项：`AUTHZ_PEP_MODE` 仍未设；`AUTHZ_PEP_ENFORCE_ROUTES` / `AUTHZ_PEP_SHADOW_ROUTES` 取值与 P0 记录一致（未设或原值不变）；`RUNTIME_IDENTITY_MODE=enforce`；env/compose sha 不变 | `printenv` + sha |
| **W-9** | 见证人 + QA | 证据封存：`SHA256SUMS` 全 OK、无 secret 外传、README 说明边界（非生产验收） | `sha256sum -c` |
| **QA-1** | 具名 QA | 独立复算 **V1–V15 + O1–O8**；确认 V8 与生产 AC7-08/09 保持 `NOT RUN`，未写成 PASS | 复算记录 |
| **QA-2** | 具名 QA | 确认 F-1…F-4 的修正已生效（文档 diff），24h 起算点唯一可复现 | diff + O1 复算 |
| **SEC-1** | 具名 SEC | 接受「直写 policy 无 API 审计」的补偿口径（§4.5 + W-2/W-9）；确认不是无审计静默授权 | 书面口径 |
| **SEC-2** | 具名 SEC | 接受 F1 行为收紧的残余风险 + `market-session:*` 的精确语义（§5.4）；确认本窗口**不含** `AUTHZ_PEP_MODE=enforce` | 书面口径 |

---

## 9. 窗口许可与判定

### 9.1 是否允许 2026-12-09 14:00 窗口

**有条件允许（CONDITIONAL ALLOW）。**

- 允许：**2026-12-09 14:00–15:30 +08** 按部署包 §3.2 顺序执行「G0→B0→P0→部署→V3→policy→V4→负向→节点切换」，24h 观测至 `T_switch+24h`（预计 12-10 14:40），12-10 15:30 收窗签核。
- 前提：**C-1…C-9 在 12-09 13:30 前全部闭合并登记**；否则 **S0 不开窗、顺延**。
- 不允许：把本报告当作 `AUTHZ_PEP_MODE=enforce` 授权、当作生产准入、或当作「AC7 生产验收 PASS」。生产准入维持 **`NOT ADMITTED`**。

### 9.2 为什么是 CONDITIONAL 而不是 SIGNED / REFUSED

- **不是 SIGNED**：S0 三项（具名见证人/QA/SEC、LAB 回滚演练、`R` 冻结）在本次复核时**确定未闭合**（**复核时点结论**；2026-12-08 14:40 后 C-5/C-6 已按 Human-attested relay 记 CLOSED、E-6 豁免本窗口具名 QA/SEC，见文首“后续状态更新”）；且 V9/V10/`T_switch`/日志判据四处口径错误会在窗口内制造假失败或假通过。
- **不是 REFUSED**：变更设计本身正确（policy 语义、幂等、handler PDP、跨租户、回滚层次、停止点均成立），错误全在**文档/判据/演练**层，12-09 上午可全部修正，**不需要改生产代码**；拒绝会延误一个已具备条件的窗口。
- 判定口径与仓库既有做法一致：SEC 把「**变更设计正确性**」（PASS）与「**可开窗性**」（CONDITIONAL，依赖前置闭合）分开。

### 9.3 本报告的效力

- 可作为 **G0-7（SEC/QA 对 F1–F3 与 B-1 的书面结论）** 的**代理复核输入**；**不替代**具名人类 QA/SEC 签署。
- 本报告**不改变**任何 `NOT RUN`：生产 AC7-08/09、24h、5xx、业务表计数、跨租户真实节点负向、生产回滚演练，全部仍需窗口执行。

---

## 10. 未执行 / 限制（保留，不得删改）

1. 未连生产、未发生产请求、未跑生产 SQL、未读生产证据目录；所有生产事实（镜像 `055be0b3…`、`.env.prod` `b64e2353…`、迁移 70、48,325 条历史 DENY、节点 `node.win.1`）**均引自既有 C1/AP-1 证据，本次未独立复算**。
2. 未构建镜像、未构建/发布节点包、未改 env/compose/节点配置、未重启、未做 LAB 回滚演练。
3. 未跑目标回归全量（只跑 tsc + 4 个定向套件）；**不得**把本次复跑当作 G0-5 全绿。
4. 未验证 F1 真实证书握手路径（AC7 用受信代理头注入指纹；真实握手仍由 `mtls-live-check` 覆盖，本窗口不重跑）。
5. 未验证生产 `policy` 表触发器/权限/锁等待；SQL 的 13/13 是本地最小 schema 语义测试。
6. 未验证 24h 观测 SQL 在生产数据量下的性能：`authorization_decisions` 只有 `idx_authorization_decisions_tenant(tenant_id, decided_at)`（`migration-v33`），`environment->>'routeId'` **无索引**；O1/O5 的「范围 + JSON 表达式」过滤可能较慢——**建议窗口前确认该表行数与执行计划，必要时先用 `decided_at` 裁剪再做表达式过滤**。

---

## 11. 签署

```
B-1 部署前 SEC+QA 书面结论 · 变更单 B-1-DEPLOY-20261208-01

SEC+QA Agent（独立会话，只读复核）：
  结论：CONDITIONAL —— 有条件允许 2026-12-09 14:00 窗口
  签署：SEC+QA Agent（代理复核）        时间：2026-12-08（CST）
  条件：C-1…C-9 于 2026-12-09 13:30 +08 前闭合，否则不开窗

执行人：刘国良（00002018）              签名：____________  时间：______（CST）
见证人：黄国庆（00001509）              签名：____________  时间：______（CST）
        确认：☐ W-0 ☐ W-1 ☐ W-2 ☐ W-3 ☐ W-4 ☐ W-5 ☐ W-6 ☐ W-7 ☐ W-8 ☐ W-9
回滚批准人：Human                       签名：____________  时间：______（CST）
Human（批准执行窗口）：                  签名：____________  时间：______（CST）
QA（独立复算）：                         签名：____________  时间：______（CST）
SEC（书面结论）：                        签名：____________  时间：______（CST）

状态：PREPARED / NOT RUN —— 本报告未执行任何生产变更。
```

---

## 12. 参考

- 部署包 §2/§3/§9/§10/§11/§12：[`b-1-deploy-package.md`](b-1-deploy-package.md)
- 问题登记：[`b-1-get-sessions-pdp-issue.md`](b-1-get-sessions-pdp-issue.md) §2/§5/§6
- 修复实现（**V10 理由码与 human legacy 403 的权威依据**）：[`b-1-fix-implementation.md`](b-1-fix-implementation.md) §3.2/§3.3/§5
- AC7 负向矩阵（F1–F3）：[`c1-ac7-negative-matrix.md`](c1-ac7-negative-matrix.md) §4/§5/§8
- C1 Enforce 变更单：[`c1-enforce-change-record-20261208.md`](c1-enforce-change-record-20261208.md) §4/§7/§11
- 代码：`governance/src/pdp.ts`、`pep.ts`、`route-security.ts`、`delivery/session-api.ts`、`runtime-identity/pep.ts`、`node-agent/session-client.mjs`、`node-agent/node-agent.mjs`
- 表结构：`governance/db/schema.sql`、`governance/db/migration-v31-node.sql`、`governance/db/migrations.mjs`
- 自测：[`deploy/b-1-policy-selftest.mjs`](../../deploy/b-1-policy-selftest.mjs)、[`evidence/b-1-policy-sql-20261208/README.md`](evidence/b-1-policy-sql-20261208/README.md)
