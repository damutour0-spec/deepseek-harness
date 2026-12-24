# P0-07 C 联合 LAB

本地验证 PR #156 `feat/gapc-p0-07-c-grant-revocation-20261225` @ `f5c7acc` 叠在最新 mainline 上的临时树。

C 撤权只写 C 授权状态。撤权之后的新 DENY 来自 QMS 工具门的真实 PDP（`evaluateToolDecision` / `evaluateDecision`），不调用 `recordToolDecision` 直接写 Decision。

认证保持 `AUTH_DISABLED=false`。数据库是一次性 Docker `postgres:18`，迁移到 v82。不连接生产，不改产品，不推回 PR #156。不构成 M3 或生产准入。

## 运行

在仓库根目录：

```text
node --import tsx .tasks/in-progress/P0-07-C-LAB/run-lab.mjs
```

证据写到 `evidence/results.json` 和 `report.md`。
