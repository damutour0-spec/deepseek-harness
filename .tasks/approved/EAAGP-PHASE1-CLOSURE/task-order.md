# Task Order：EAAGP-PHASE1-CLOSURE

## 1. 基本信息

- Task ID：`EAAGP-PHASE1-CLOSURE`
- Title：一期闭环收尾（幂等一致性 + 审计细节 + 性能卫生 + 验收归档）
- Status：APPROVED（Human 2026-11-24「按你的建议，完成一期闭环」）→ ASSIGNED
- Priority：中（收口质量项，非新功能）
- Requirement IDs：`REQ-SEC-001~004`（PDP/PEP 审计与幂等）、`REQ-FLT-003/007`；文档归档不引入新需求
- Background：E3-7 PASS、C2 CLOSED、OBS PASS 后，剩若干低风险收尾项（QA 新发现 + backlog）
- Objective：完成一期范围内可闭环的质量项；对不闭环项给出书面理由与归属阶段
- Human Approver / Date：li / 2026-11-24
- Manager / Integration Owner：lead
- Base Commit：`e425713`
- 主责目录：`governance/src/v1.ts`、`governance/src/delivery/`、`governance/src/pep.ts`（仅索引评估）、`governance/db/`（expand-only）、`docs/`、测试
- 禁止修改：`console/**`（本轮无 UI）、`bundles/**`、`node-agent/**`（无节点改动）、`asset-production.ts`、`session-access-evaluator.ts`

## 2. 范围

### 2.1 本期闭环（在范围）

| 卡 | 内容 | 依据 |
|---|---|---|
| task-46 | E-01 会话路由 header `Idempotency-Key` 被旧全局钩子短路（与 C2-11 同类）→ 豁免或明确契约 | P1-STABILITY QA N-2 |
| task-45 | E-01 早期 403 deny 行 `request_hash` 缺失；route-PEP shadow 与 E-01 ALLOW 并存语义入契约 | QA N-1 / N-3 |
| task-33 | C2-13 跨会话幂等 guard 原子性（advisory lock / 唯一约束） | QA O-3 |
| task-44（仅索引） | `authorization_decisions` 索引评估 + （如需要）expand-only 迁移 | task-43 §4.3.5 |

### 2.2 明确不在一期闭环（延迟并写明理由与归属）

| 项 | 理由 | 归属 |
|---|---|---|
| task-10 技能正文编码 | Human 已豁免 E3-7 该项；修复只影响**新建**资产版本，需重跑 seed→产物→评估→会话全链，属内容质量专项 | 二期或专门窗口 |
| enforce 模式 route-PEP DENY 决策行 | 会改变 PEP 拒绝路径语义，需 SEC/Human 确认 | 二期（task-44 第 2 项保留） |
| 真机 token 过期重启 / 未 enrolled 场景 | 需构造过期令牌或改 PKI；且需节点窗口 | 运维窗口 |
| AC-7（宽限→终止）/ AC-12（授权反例）真机 | Human 已接受 NOT RUN | 运维/专项 |
| node-agent 二进制版本确认 | 需节点主机会话 | 节点维护窗口 |
| governance 全量 npm test（QA） | 已由 Manager 多轮全量覆盖；QA 按卡定向 | 记录 |

## 3. Acceptance Criteria

| ID | 条件 |
|---|---|
| AC-1 | task-46：同 header key 异载荷/跨路由 → 409 或明确隔离；既有路由行为不变；回归绿 |
| AC-2 | task-45：早期 403 deny 行 `request_hash` 补齐（或契约明确豁免并给读取方式）；route-PEP 与 E-01 并存语义写入契约 |
| AC-3 | task-33：并发同 key 续租恰好一个成功；既有幂等语义回归绿 |
| AC-4 | task-44：给出 `EXPLAIN` 前后对比；若加索引则 expand-only 且不阻断既有查询 |
| AC-5 | 全部改动 `tsc=0` + 相关测试绿；提交带显式 pathspec |
| AC-6 | 一期闭环总结文档 `docs/一期闭环-2026-11-24.md`：交付清单/证据/未闭环项与归属 |

## 4. 风险与回滚

- 风险：`v1.ts` 全局钩子改动影响其他路由 → 必须跑 `sec-pdp-idempotency`、`route-pep` 等回归，按路径豁免不放宽全局
- 风险：advisory lock 可能引入锁等待 → 需超时/只在续租事务内使用
- 回滚：代码级回滚；索引可保留（expand-only）

## 5. 状态记录

| 日期 | 状态 | 更新人 | 内容 |
|---|---|---|---|
| 2026-11-24 | APPROVED | Manager(lead) | Human「按建议完成一期闭环」；2.1 四项在范围，2.2 项延迟并写明理由 |
| 2026-11-24 | ASSIGNED | Manager(lead) | task-46 派单中；task-45 契约部分派 Architect |
