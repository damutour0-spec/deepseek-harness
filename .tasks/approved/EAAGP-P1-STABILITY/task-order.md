# Task Order：EAAGP-P1-STABILITY

## 1. 基本信息

- Task ID：`EAAGP-P1-STABILITY`
- Title：一期稳定性收口（节点注册令牌健壮性 + PDP 会话级授权决策持久化）
- Status：APPROVED（Human 2026-11-24「按建议继续」）→ ASSIGNED
- Priority：中（E3-7 PASS 后的稳定性/可审计性收口，不阻塞业务）
- Requirement IDs：`REQ-FLT-003`、`REQ-FLT-007`、`REQ-SEC-001~004`（PDP/PEP 审计）；缺口由 Architect 核对后补登
- Background：
  1. **P1-E3-08**：节点启动依赖 `ENROLLMENT_TOKEN`（默认 TTL 3600s），过期后节点重启在 `register()` 阶段 401 `TOKEN_EXPIRED` 直接退出；2026-11-23 已因此重新签发 30 天令牌临时绕过。
  2. **PDP 会话级决策**：治理面路由级 PDP 决策已落 `authorization_decisions`（pep.ts/policy.ts），但**E-01 建会话的授权决策未持久化/未与 session 关联**，导致 OBS 详情第 4 项长期显示 `PDP_DECISION_NOT_RECORDED`。
- Objective：消除「令牌过期导致节点无法启动」的单点；让会话级授权决策可审计、可在观测页展示。
- Human Approver / Date：li / 2026-11-24
- Manager / Integration Owner：lead
- Developer：subagent（逐卡派单）；QA：独立 subagent
- Base Commit：`aa5222c`
- 主责目录：`node-agent/`、`governance/src/fleet-v1.ts`、`governance/src/delivery/`、`governance/src/`（PDP/E-01 相关）、`governance/db/`（expand-only）、测试
- 禁止修改：`console/**`（本次无 UI 改动）、`bundles/**`、`governance/src/asset-production.ts`、`governance/src/delivery/session-access-evaluator.ts`（他人未提交）
- 契约先行：会话级决策字段/语义若需变更，先更新 `docs/contracts/session-observability.md`（OBS 第 4 项）再改代码

## 2. Demo Scenario

- **SC-1（节点令牌）**：模拟令牌过期后重启节点 → 节点不再 `process.exit`，而是按选定策略恢复注册/续期并通过心跳上报；日志可解释。
- **SC-2（会话决策）**：新建一个会话 → 观测页详情第 4 项返回真实决策（allow/deny、reason、policyVersion、决策时间），不再是 `PDP_DECISION_NOT_RECORDED`；未授权会话创建被拒且记录 deny。

## 3. Task Checklist

- [ ] P1-E3-08：过期令牌下的节点启动策略（见卡 task-5）
- [ ] P1-E3-08：自动化测试（模拟过期令牌/已 enrolled 重启/服务端幂等重注册）
- [ ] PDP 会话决策：E-01 决策落库并关联 session（见卡 task-43）
- [ ] OBS 详情第 4 项读取真实决策（契约一致）
- [ ] 全量回归（governance + node-agent）
- [ ] 文档/契约更新 + 真机验证（节点重启需 Human 窗口 → 可 NOT RUN）

## 4. 技术边界

- 允许变化：`node-agent` 启动/注册流程；`fleet-v1.ts` enrollment 校验语义（**不得放宽安全性**：过期令牌不得变成无限期凭据）；`authorization_decisions` 写入路径（仅新增 E-01 决策，不改既有路由决策语义）
- 必须收敛的原则：**安全优先** —— 过期令牌的恢复路径必须仍能证明节点身份（mTLS/已 enrolled 状态），不得引入「无凭证即可注册」
- 迁移：如需要 DB 变更，一律 expand-only
- 回滚：代码级回滚；无不可逆数据变更

## 5. Acceptance Criteria

| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | 过期令牌 + 已 enrolled 节点重启 → 节点能恢复工作（不退出） | node-agent 单测 + 模拟 | 日志/单测输出 |
| AC-2 | 过期令牌 + 未 enrolled 节点 → 仍然 fail-closed（不得绕过） | 负向测试 | 测试输出 |
| AC-3 | 服务端对「已 enrolled 同节点」重注册有明确语义（幂等或 409 可解释） | 治理端测试 | 测试输出 |
| AC-4 | 新建会话后 `authorization_decisions` 有对应记录并与 session 关联 | SQL + API | 行内容 |
| AC-5 | OBS 详情第 4 项返回真实决策（allow/deny/reason/policyVersion/时间），不再是 null+reason | 接口测试 | 响应样例 |
| AC-6 | 未授权创建会话 → 拒绝且记录 deny 决策 | 负向测试 | 测试输出 |
| AC-7 | 既有测试不回归（governance 全量 + node-agent 全量） | 全量回归 | 输出 |

## 6. 验收命令与证据

```powershell
cd governance
node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node --import tsx --test --test-concurrency=1 test/<新增测试>.test.mjs
cd ../node-agent
node --check node-agent.mjs
node --test --test-concurrency=1 test/*.test.mjs
```

- 真机：节点重启验证需 Human 提供 Windows 节点窗口（否则 NOT RUN 并说明）
- 证据：commit、测试输出、SQL/API 样例、Not-Run 清单

## 7. 风险 / 回滚

- 风险：令牌恢复策略若实现不当会削弱安全性 → 由 QA 独立验证 AC-2（未 enrolled 仍 fail-closed）
- 风险：E-01 决策写入若与现有 PEP 写入重复 → 需唯一性约束/幂等，避免审计爆炸
- 回滚：代码回滚；DB 新增列/表可保留

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-24 | APPROVED | Manager(lead) | Human「按建议继续」；先派 P1-E3-08（task-5），后派 PDP 会话决策（task-43） | 会话记录 |
| 2026-11-24 | ASSIGNED | Manager(lead) | P1-E3-08 派单实施中 | task-5 |

## 9. 实施记录

### 9.1 P1-E3-08（task-5）—— ACCEPTED（2026-11-24 09:35，commit `69863ee`）

- **方案 A**：启动先 `GET /api/v1/nodes`（服务端按 mTLS 指纹映射身份），确认 `id===NODE_ID && enrollment_status==='enrolled'` → 跳过 `POST /nodes`（不用/不消费 token），幂等 upsert `runtime_instance` 后进入心跳/收敛/复证；未确认则必须 token 首注册
- **安全论证（Manager 逐条确认）**：enrolled 判定只在服务端；跳过注册不授予任何权限（后续仍逐请求 mTLS 校验）；过期 token 仍 401 且不被消费；未 enrolled 不注册/不心跳/不写实例（降级+指数退避，不退出进程）；撤销/指纹变更使恢复路径失效
- **拒绝 B/C 的理由成立**：B 会把过期一次性令牌变成永久重注册凭据（可复活已撤销节点）；C 新增特权端点扩大攻击面且入网后本不需要 token
- 交付 6 文件（node-agent 状态机 + 8 测试、README、fleet-v1 注释、治理端 +3 测试、部署清单）
- Manager 独立复核：仅 6 文件；`tsc=0`；node-agent **143/143**；治理端 enroll/fleet **23/23**
- 行为：已 enrolled + 过期 token → `POST /nodes` 0 次、心跳到达、进程存活；未 enrolled + 过期 token → 401 `TOKEN_EXPIRED`、0 心跳、0 实例写入、进程不退出
- 接受偏差：`ENROLLMENT_TOKEN` 由「启动必填」改为「首注册必填」（目标行为）；治理端仅注释
- **真机 NOT RUN**：节点重启恢复（需 Human 窗口）、真实 mTLS+PG 端到端、governance 全量 `npm test`

### 9.2 PDP 会话级授权决策（task-42）—— 实施中

- 现状澄清：路由级 PDP 决策已落库（`pep.ts`/`policy.ts`）；缺的是 **E-01 建会话决策未持久化/未与 session 关联**（OBS 第 4 项恒 `PDP_DECISION_NOT_RECORDED`）
- 已派单：E-01 allow/deny 决策写入（含 session 关联与幂等）+ OBS 读取真实决策 + 拒绝路径 deny + 测试

### 9.3 task-42 —— ACCEPTED（2026-11-24 09:50，commit `dcfcd4c`）

- 4 文件：`session-authz-decision.ts`（新）、`session-api.ts`（E-01 接线）、`session-observability.ts`（第 4 项）、新增测试 5 用例；**无迁移**
- Manager 复核：仅 4 文件、`tsc=0`、新测试 **5/5**
- 设计：allow `resource=market-session:<sid>` + `environment.sessionId`；deny `resource=market-session-request:<digest>`（不伪造 sessionId）；内容寻址 id + `ON CONFLICT DO NOTHING` 幂等；仅 handler 403 写 deny
- **真机（部署后）**：deny 路径 ✅（403 `SHR_ATTESTATION_EXPIRED` → deny 行 46→48，action/resource/request_id 正确）；列表 200
- **allow 路径 NOT RUN（环境）**：唯一资源 attestation 于 2026-11-23 16:21Z 过期 → 资源门禁 403，非代码问题；解除条件=节点 agent 重启完成重新 attestation
- 偏差：`reasonCode` additive → task-43 契约补登记；审计写失败仅 warn（接受并写入契约）；enforce 路由级 DENY 不写决策行（既有语义，限制写入契约）；索引建议另卡

### 9.4 真机复验（2026-11-24 09:49，Human 重启节点后由 Manager 执行）

**前置事实**：唯一资源 `dshres.tenant-a.node.win.1.dsh.win.1` 的 attestation 曾于 2026-11-23 16:21Z 过期（导致 9:47 的 allow 验证被 403 拦截）。Human 重启 Windows 节点后：attestation 续期至 **2026-11-24 13:48:27Z（valid=true）**。

**P1-E3-08 真机（2026-11-24 12:3x 节点维护窗口补齐）**：
- 节点重启后恢复工作：attestation 续期、新会话被节点装载为 `READY`、`market_ready_evidence.status=READY`、`loadReport loaded=4`
- **窗口实测（无效 token）**：节点先升级到 HEAD `0da7ef9` 节点包（`node-agent.mjs` 84966 B、`ENROLLMENT_RETRY_MS` 标记 2 处、attestation ver 5→6），把 `ENROLLMENT_TOKEN` 临时改为无效值后重启：
  - ✅ 日志「已 enrolled（mTLS 证书身份由治理面确认）→ 跳过一次性 enrollment token 注册」→「启动完成」→ 心跳 → 收敛
  - ❌ 随后进程 `exit code=0`，stderr 仅 Windows 原生消息（DSH 子进程转发）→ **新发现，立 task-51**
  - ✅ **task-51 已修复并真机复测（`63a6d76`）**：修复后同一场景 `proc_alive_after_90s=1`（进程不退出）、日志显式记录 DSH 失败上下文、进入 drift 降级并每 30s 收敛重试；恢复真实令牌后 `proc_after_restore=1`
  - ✅ 恢复真实令牌重启后 `proc_running=1` 并稳定运行（节点包 2026-11-24b：`node-agent.mjs` 95957 B、keepalive 标记 5 处）
- 详见 `docs/节点维护窗口-记录-2026-11-24.md`

**task-42 真机（allow 路径补齐 ✅）**：
```
建会话 202 → sessionId=ses.1795484937570.308168b9（READY）
决策行：action=mkt.session.create | ALLOW | SESSION_CREATE_ALLOWED
        resource=market-session:<sid> | environment.sessionId=<sid> | pv=pol_9b7af5593095eb7f
OBS 详情 200：authorization.decision={decision:ALLOW, reason/reasonCode:SESSION_CREATE_ALLOWED,
        policyVersion, decidedAt:2026-11-24T01:48:57.587Z, decisionId:ad_ses_b172bd04…}
        decisionMissingReason=null；missing[] 无 authorization.decision
重放同 Idempotency-Key：决策行数 2→2（不重复）
同一 session 其他决策行：route-PEP mkt.session.read PERMIT（OBS 调用）、mkt.session.read/ready DENY(NO_ROLE_ASSIGNMENT)（node 身份，shadow 不拦截）
```

**结论**：task-42 的 allow/deny 两条路径均已在生产验证；OBS 第 4 项对**新会话**展示真实决策。P1-E3-08 真机「跳过一次性注册」行为成立（见 §9.4 窗口实测）；后续 exit 0 异常 → task-51。

### 9.5 QA 独立验收（2026-11-24 09:59）：**PASS**

QA 记录：`docs/P1-STABILITY-QA-验收记录-2026-11-24.md`（独立采集，未采信 Manager）

**通过证据**：
- 仓库：node-agent `--check` OK、全量 **143/143**；governance `tsc=0`、指定 6 文件 **96/96**（governance 全量 NOT RUN）
- **P1-E3-08 安全红线（QA 用真实节点证书 + DB 只读独立验证）**：
  - `GET /nodes` 节点身份**只返回本节点**；跨租户 403 `TENANT_ACCESS_DENIED`；无证书/伪造 `X-Client-Cert-Fingerprint` → **401**（自报身份不被信任）→ enrolled 判定确由服务端
  - 过期 token 两次实测均 **401 `TOKEN_EXPIRED`**：① 真实节点证书 + 节点过期 token（状态/指纹不变）；② 新建「创建即过期、未使用」token 被拒后 `used=false`、node/runtime_instance 0 行 → **拒绝且不消费、无副作用**
  - DB：node enrolled、心跳 ≤15s；当前 token 有效期至 2026-12-23；attestation VALID（至 13:48:27Z）
- **task-42**：QA 自建会话 → 决策行 `mkt.session.create/ALLOW/SESSION_CREATE_ALLOWED/market-session:<sid>`，`environment.sessionId` 一致；OBS 详情 6 字段齐全、`missing[]` 无该字段；deny 两条（未注册资源 403、跨租户 403）`resource=market-session-request:<24hex>`、`request_id` 一致；无 token 401、跨租户详情 403

**QA 新发现（已立卡）**：
| ID | 级别 | 内容 | 处置 |
|---|---|---|---|
| N-1 | Low | 早期 403 的 E-01 deny 行 `request_hash=NULL`，与契约 §4.3.1 登记不完全一致 | **task-45** |
| N-2 | Low（既有） | header-only `Idempotency-Key` 被旧全局 `request_idempotency` 钩子短路；**Manager 先前用 header key 的"重放"证据实际验证的是旧钩子** | **task-46**（同 C2-11 类问题） |
| N-3 | Info | route-PEP shadow 对每次成功建会话也写 `mkt.session.create DENY`；OBS 选行不受影响，按 `request_id` 审计需知晓 | 并入 task-45 文档要求 |
| N-4 | Info | 无法独立确认 Windows 节点运行的是 P1-E3-08 新代码（验证缺口） | 记录，需节点侧确认 |

**QA NOT RUN（如实）**：真机 token 过期重启、真机未 enrolled + 过期 token、真机新 token 幂等重注册、节点二进制/日志确认、governance 全量、审计写失败降级、enforce route-PEP DENY 不写行、完整 mTLS+PG 端到端。

**结论**：PASS。两张卡（P1-E3-08、task-42）与契约（task-43）收口完成。




