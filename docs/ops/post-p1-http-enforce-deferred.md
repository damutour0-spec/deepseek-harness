# Post-P1 Action：HTTP Runtime Resolve 入口与 PEP enforce 验收（暂缓）

- 决策依据：Human 2026-11-30 决策 3（暂缓，保持 shadow；暂缓不代表通过）
- 责任人：Architect（方案）+ QA（验收）+ Manager（集成）；验收环境 tenant-a
- 状态：**DEFERRED（暂缓）**，不阻塞 C1 Knowledge+Tool 验收
- 范围：
  1. HTTP `POST /api/v1/runtime/resolve` 入口端到端（节点 mTLS 或经授权开关窗口，不长期开绕过开关）
  2. PEP `RUNTIME_IDENTITY_MODE=enforce`（按 D2 分阶段方案：先验收租户/Tool 范围）
  3. 拒绝路径：无/过期/跨租户/错误 scope RIT；审计 actor 六字段
  4. 回滚演练与影响面记录
- 完成条件：方案获批 + 验证矩阵全绿 + 回滚演练 + 审计证据 + Human 生产变更授权
- 证据要求：请求/响应、决策/审计行、回滚耗时、对照（shadow vs enforce）
- 关联：`docs/ops/d2-rit-enforce-staged-plan.md`、`docs/ops/post-p1-task-cards.md`
