# M3 RUN 线执行口径 · B 线确认（2026-12-15）

- 依据：Owner 2026-12-15 决定：RUN 域卡由 A/C 的 DSH/Grok worker 以 RUN 域角色执行；B 线负责复核/证明；Owner 验收
- 结论：**B 线同意该分工与窗口**；不改变 P0-05/RS-4 的 B 线主责
- 生产准入不变：CONDITIONALLY ADMITTED；本计划不涉及生产变更

## 1. 分工确认
| 卡 | 执行 | B 线职责 |
|---|---|---|
| RS-4 闭包与许可分离 | B 线 | 主责实现（W1） |
| GAPC-P0-02/03/04 | A/C | 不重叠，B 线不介入 |
| GAPC-P0-05.IMPL | B 线 | 主责实现 + 当前 main 6 文件差异复核（W2） |
| GAPC-P0-06 | A/C RUN 域 | **B 线复核**：快照列/唯一键/迁移/回滚/与 P0-05 epoch 对齐 |
| ACX-RUN-TD-02 | A/C RUN 域 | B 线确认 Task Definition 装配前置；不跳装配 |
| ACX-RUN-LEASE-M3 | A/C RUN 域 | **B 线证明**：Lease ≠ Decision；无有效绑定/无新 Decision 不执行 |
| GAPC-P0-07 | C 为主；RUN/B 分侧 | **session-api 侧由 B 线改**；C/RUN 侧分开 PR |
| ACX-B-M3 | B 线 | 撤权后新 Decision 新 epoch、旧 ALLOW 不重放（W4） |

## 2. 窗口确认（同意）
- **W1**：B 线 RS-4 || A/C P0-02→03→04
- **W2**：B 线 P0-05.IMPL + main 差异复核 || A/C 出 P0-06/07 契约（item 150）
- **W3**：A/C RUN 域 P0-06 → TD-02 → LEASE-M3 + P0-07 三边分 PR
- **W4**：B 线 ACX-B-M3 + 独立 QA
- 前置：W3 编码在 **item 150 契约经 B/RUN 确认后**开始；W2 差异复核覆盖 `pdp.ts`/`route-security.ts`/`pep.ts`/`session-api.ts`/`node-agent.mjs`/`session-client.mjs`

## 3. item 150 契约 B 线复核清单
发出后 B 线在 1 个工作日内确认：
- **P0-06**：
  - 快照列：grant id/version/revocation_epoch/role/subject 等；单一 epoch 来源
  - 唯一键 `(runtime_instance_id, grant_id, subject_id)`，旧 `(runtime_instance_id, role_id)` 如何退役
  - 迁移登记 `migrations.mjs`、backfill、回滚、无函数体/`DO $$`
  - 与 P0-04/P0-05 的时序；不复制 Grant 权威
- **P0-07**：
  - 三边写路径（C/B/RUN）边界、session-api 终止路径、epoch 传播
  - 历史 TaskRun/Release 不改写；缓存失效不替代 PEP
  - 三 PR 顺序、回滚、互不覆盖
- **验收**：每卡字段/时序/回滚/证据；不把未确认契约带进 W3

## 4. B 线证明口径
- **LEASE-M3**：Lease 不是 Decision；无新 Decision/Lease 失效时受保护调用不得执行；历史 TaskRun 不改写
- **P0-06 复核**：Assignment 固定 Grant/Release/策略快照；撤权不重放旧 ALLOW
- **session-api 侧**：撤权/终止路径由 B 线改，与 C/RUN 分 PR；不改写历史
- **ACX-B-M3**：新 Decision 引用新 epoch + Policy ID；旧 ALLOW 不重放；其他 Grant 不受影响

## 5. 边界
- 不改 `AUTHZ_PEP_MODE`/`MARKET_*`；不碰生产
- B 线不接管 RUN 域实现；RUN worker 执行，Owner 验收
- 未确认契约前不开 W3；未满足 M3 强制清单不记 M3 PASS
- 生产准入状态不因本确认改变
