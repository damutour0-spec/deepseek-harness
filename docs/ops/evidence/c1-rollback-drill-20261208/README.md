# C1 回滚演练证据（LAB，2026-12-08）

本目录是 [`docs/ops/c1-rollback-drill.md`](../../c1-rollback-drill.md) 的机器可读证据子集，来源为本机隔离 LAB（compose project `c1rb-drill`），**不涉及生产**。

- run_id：`20261208T020451Z`（UTC）
- 演练窗口：`2026-12-08T02:04:49Z → 02:05:04Z`（`10:04:49–10:05:04 +08`）
- 镜像：`eaagp-governance:c1-56a231b`，image id `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb`
- 数据库：compose project 内 `postgres:16`，迁移 70（与生产同数量）

## 文件

| 文件 | 内容 |
|---|---|
| `baseline-key.txt` | 变更前（shadow）关键字段：容器/镜像/config-hash、env 摘要、healthz、迁移账本、行为探针 |
| `enforce-key.txt` | `RUNTIME_IDENTITY_MODE=enforce` 生效后的同一组字段 |
| `rollback-key.txt` | 恢复 shadow 后的同一组字段 |
| `timeline.txt` | enforce 应用与回滚的 UTC 时间线、耗时、容器/数据库不变量 |
| `compare.txt` | 三阶段不变量对比、env diff、耗时结论 |
| `enforce-up.txt` / `rollback-up.txt` | 两次 `docker compose up -d --no-deps governance` 的进度行（去掉 PowerShell stderr 包装） |

`*-key.txt` 只保留关键字段；**容器 env 键值、JWT/DB 开发口令、运行时密钥材料均未写入本目录**。完整原始捕获（含 env 列表）保留在本机 `.runtime/c1-rollback-drill/evidence/`，该目录被 `.gitignore` 忽略，不提交。

`env_sorted_sha256` 的计算口径：容器 `env` 排序后、排除随容器 ID 变化的 `HOSTNAME`，对 UTF-8 文本做 SHA-256。

## 校验

```powershell
Get-FileHash -Algorithm SHA256 * | Format-Table -AutoSize
```

`SHA256SUMS` 为同一组哈希的 `sha256sum` 兼容格式。

## 复现（LAB）

```powershell
# 1) 隔离栈（宿主端口错开；独立卷 c1rb-drill_pgdata）
cd "E:\work\deepseek harness\deploy"
docker compose -p c1rb-drill -f docker-compose.yml `
  -f ..\.runtime\c1-rollback-drill\override.yml up -d

# 2) 等 healthz
curl.exe -s -o NUL -w "%{http_code}`n" http://127.0.0.1:13000/healthz

# 3) enforce（只重建 governance）
docker compose -p c1rb-drill -f docker-compose.yml `
  -f ..\.runtime\c1-rollback-drill\override.yml `
  -f ..\.runtime\c1-rollback-drill\override-enforce.yml `
  up -d --no-deps governance

# 4) 回滚 shadow（去掉 enforce 覆盖层）
docker compose -p c1rb-drill -f docker-compose.yml `
  -f ..\.runtime\c1-rollback-drill\override.yml up -d --no-deps governance
```

> `override.yml` / `override-enforce.yml` 与 `capture.ps1` / `drill.ps1` / `compare.ps1` 都是本机未提交脚本；它们只修改 compose project `c1rb-drill`，不触碰已运行的 `deploy` 栈、`.env.prod` 或任何远程主机。
