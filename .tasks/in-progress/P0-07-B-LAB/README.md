# P0-07 B 联合 LAB

本地验证 PR-B `fb8c226`（`feat/gapc-p0-07-b-session-api-20261223`，PR #151）的 QMS 工具门 STOP 路径、认证开启下的负向访问，以及 C `revokeGrant` 旧级联之后的 B 消费。

不改产品代码，不推回 PR #151，不连接生产，不设置 `AUTH_DISABLED=true`。不构成 M3 或生产准入。

## 运行

在本目录（需要能解析 `governance/node_modules`，且本机 Docker 可拉起 `postgres:18`）：

```text
node --import tsx .\run-lab.mjs
```

Windows 上 embedded Postgres 的 `initdb` 会因当前用户名无法改数据目录权限而失败。脚本先尝试 embedded，失败后使用一次性 `postgres:18` 容器（只绑定 `127.0.0.1` 随机端口），结束时删除容器。

证据写到 `evidence/results.json` 和 `report.md`。
