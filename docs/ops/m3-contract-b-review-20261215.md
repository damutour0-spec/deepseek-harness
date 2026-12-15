# AC-M3 契约 B 线复核意见（PR #118，2026-12-15）

- 输入：PR #118（head `af61224`，base `2425c29`）
- 范围：`AC-M3-CONTRACT/contract.md`、`fixtures.md`
- 结论：**B1–B12 原则同意，附 4 项修订；W3 在契约修订 + RUN R1–R13 确认后开**
- RUN 项 R1–R13 由 **RUN owner** 确认，B 线不代签

## 1. B1–B12 逐项
| # | 结论 | 说明/修订 |
|---|---|---|
| B1 | 同意 | Grant 行唯一 epoch 权威；Assignment 只保存创建快照/投影；Decision 每次读权威 Grant 行；READY 需观测 digest 一致 + Grant 有效 ACTIVE |
| B2 | 同意 | v78 expand（可空、无回填、无 `DO $$`）+ v79 swap；旧行 NULL 且新 TaskRun 排除；不虚构 grant_id |
| B3 | 同意 | T0 统一核验写快照；T1 观测一致才 READY；T2 投影随 Grant 变化；T3 Decision 引 grant_id+当前 epoch |
| B4 | **同意，措辞须改** | Decision 由 PDP/PEP 路径产生；`session-api.ts` **只消费** Decision 并终止会话，不得在 session-api 内“产出/铸造”Decision。其余（缓存键、PDP 不可达失败关闭）同意 |
| B5 | 同意 | 三 PR 独立、文件互不覆盖；B+RUN LAB 证明后 C 才移除旧级联；回滚整段退回、不改历史 |
| B6 | 同意，附条件 | Decision 的 `grant_id`/`revocation_epoch` 由 P0-05.IMPL 定稿；必须是**可查询、可审计**字段（新列或明确 environment 路径+索引/检索口径），不得只留不透明 blob；snake/camel 映射一致 |
| B7 | 同意 | DELIV 单一写入方：B `session-api` 经既有终止/释放路径终止 session + 结算 lease；RUN 不写 lease；C 不再写 |
| B8 | 同意 | C 移除旧级联前 B+RUN 新链须 LAB 证明；回滚关闭 P0-05+P0-07 整段，不留“既不停会话也无 Decision” |
| B9 | 同意 | B 注册 Action/Policy；Decision 引 Policy ID；RUN 只执行该 Decision 引用策略，不临场选策略 |
| B10 | 同意，附条件 | C 可更新其自有 `market_subscription` 投影；**不得**写 session/lease/task_run；不得让订阅更新失败造成“Grant 已撤但无补偿/无审计”；与 B/RUN 无关 |
| B11 | 同意，补证据 | 见 §2 补充证据项；夹具仅为接口确认，非 S4/准入 |
| B12 | 同意 | 仅文档/夹具；W3 待契约修订 + RUN 确认；不改 `AUTHZ_PEP_MODE`/`MARKET_*`/生产；M3 不因本确认通过 |

## 2. B11 证据补充（写入契约/后续测试）
1. Decision 证据必须含：`grant_id`、`revocation_epoch`（新旧）、Policy ID、Decision ID、effect/原因；旧 ALLOW 重放被拒的记录
2. `session-api` 终止证据：session 终止 + lease 释放/失效 + 审计；**Lease ≠ Decision**
3. PDP 不可达：无执行、无新业务结果；缓存失效不替代 PEP
4. 旧行（无 grant_id）**不被新 TaskRun/调度当作已授权**；旧约束未替换前冲突第二行失败仅证明旧约束仍在
5. 状态词表：夹具/代码中 `state` 大小写映射（`ready` vs `READY`）需在 R5 定稿并保持单一映射；不要同一层混用
6. 多岗位/多 Grant：同实例不同 grant_id 或 subject_id 多行；同三元组重复拒绝

## 3. RUN R1–R13（不由 B 线确认）
- 需 RUN owner 逐项确认，尤其：R2 role_id/release_id、R4 唯一键切换、R5 state 词表、R6 observed epoch、R8 未装配错误码、R11 旧行错误码、R12 单一 epoch、R13 文件边界
- B 线意见（非代签）：R4/R5/R11/R12 与 B 线 B2/B3/B6 一致；R6 若 RUN 需 `observed_grant_epoch` 应作为投影另列，不替代 B 读取权威 Grant；R8 未装配不调度需与 TD-02 验收一致

## 4. W3 启动条件
1. A/C 按 B4/B6/B10/B11 修订契约（文档）
2. RUN owner 确认 R1–R13（至少 R4/R5/R8/R11/R12/R13）
3. B 线复核修订 commit 后 → 同意开 W3；**不要求先改实现**
4. W3 编码前 P0-05.IMPL 需完成/排定，B 线门与 RS-4 顺序不变

## 5. 最终复核（修订 commit 8964e8f）
- 已复核 PR #118 head `8964e8f`（rebase 到 `11b6d76`）
- B4 已改为“Decision 由 PDP/PEP 产生；session-api 只消费并终止会话”
- B6 已加入“可查询/可审计（新列或明确 environment 路径+索引/检索）”
- B10 已加入“C 可更新自有 subscription；不得写 session/lease/task_run；不得因订阅失败造成 Grant 已撤但无补偿/审计”
- B11 六项证据已写入 §3.4；迁移号已改为 **v79 expand / v80 swap**（v78 归 P0-02）
- RUN R1–R13 确认已写入（R6 observed_grant_epoch 仅投影；R8 与 TD-02 一致）
- **B 线结论：同意；PR #118 可合入；W3 可开**（P0-06 → TD-02 → LEASE-M3 + P0-07 RUN 侧）
- 生产准入不变：CONDITIONALLY ADMITTED；M3 未通过
