# 修订说明：A-08 / E2E-A 历史 BLOCKED（2026-12-23）

P11-139 当次原始证据（`.tasks/in-progress/P11-UI-SMOKE/evidence.md`）把下列两项记为 BLOCKED：

- A-08 human：human admin `GET /api/v1/market/sessions` 返回 403 `NODE_IDENTITY_REQUIRED`
- E2E-A：同一原因，UI-A 浏览器流程没有跑

计划出处是 `docs/ops/p11-backend-smoke-plan-20261216.md` §2.2、§4.2 A-08、§5.3。那些原始单元格和计划原文没有改写。`lab/api-smoke.mjs` 也仍按当时的 403 预期断言，它不是当前口径的通过条件。

item 160（PR #144，合入 `0b14ff5`）之后，合法 human 读取本租户列表和 Manifest 走 PDP 与租户成员。跨租户和非成员仍是 403/404。节点 mTLS 路径保持原行为。复跑记录在 `.tasks/in-progress/P11-144-HUMAN-E2E/evidence.md`（主线 `555bcad`，本机 lab，合成 human 会话，`AUTH_DISABLED=false`）。

这次修订不是生产验收，不改变 P11 准入状态。
