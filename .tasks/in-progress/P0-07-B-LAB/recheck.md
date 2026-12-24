# P0-07 B 独立复核

工作区 `p0-07-b-lab`，提交 `fb8c226`。没有使用 B 线 worktree，没有改产品代码，没有改 PR #151。

## session-decision

命令：`node --import tsx --test test/gapc-p0-07-b-session-decision.test.mjs`

库：一次性 Docker PostgreSQL 18，经 `GAPC_P0_07_B_PG_URL` 接入。本机 embedded `initdb` 无法为当前 Windows 用户创建数据目录。

结果：11 pass，0 fail，约 7.2 秒。日志：`evidence/session-decision-recheck.log`。

## test:runtime

官方 `npm run test:runtime` 在同一棵树上失败于启动：embedded `initdb` 报 `could not create directory .pgdata-test-runtime-* : Permission denied`，五套冒烟都没有开始。

等价复核使用同一迁移循环、同一 `AUTH_DISABLED=true` 的 governance 进程和同一五个脚本，库仍是一次性 Docker PostgreSQL 18，迁移 88 个文件。容器已删除。

- `asset-production-smoke.mjs`：24 通过，0 失败
- `domain-studios-smoke.mjs`：11/11
- `context-studio-smoke.mjs`：12/12
- `chain-smoke.mjs`：39 通过，0 失败
- `fleet-smoke.mjs`：19 通过，0 失败

摘要：`evidence/runtime-docker-summary.json`。官方脚本未修改。

## 已有 LAB

Q1–Q4 的结果仍是同一次 `fb8c226` 本地 lab：`report.md` 与 `evidence/results.json`。12 项 PASS，1 项产品观察 FAIL（`q3-non-grantee-position`：同租户节点只要自己有 `qms.tool.invoke` allow policy，就能调用岗位不属于自己的仍有效 Grant 会话）。这次两套测试没有发现新的产品缺陷。

不构成 M3 或生产准入。