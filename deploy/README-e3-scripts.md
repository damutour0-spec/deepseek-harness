# E3 真机验证脚本（deploy/）

本目录下的 `run-e3-*.sh`、`verify-*.sh`、`probe-*.sh`、`q-*.sh`、`create-e3-*.sh`、`e3-6-*.sh`
是 2026-11-19 E3 真机环境验证时使用的复现与取证脚本。

## 运行前提

1. 已配置 SSH 到 E3 服务器的免密/密钥登录（脚本按 `cocomao@<host>` 直连）。
2. 脚本用 `sudo` 管理 docker 容器，**需要提供 sudo 密码**：

```bash
export EAAGP_SUDO_PW='<your sudo password>'
```

脚本内统一读取 `$EAAGP_SUDO_PW`，仓库中**不保存任何凭据**。

3. 服务端 `.env.prod` 需已配置（脚本会从 `/opt/eaagp/deploy/.env.prod` 读取
   `JWT_SECRET`、`POSTGRES_PASSWORD`），该文件权限必须为 600 且不入库。

## 安全约定

- 这些脚本会直接操作 **E3 正式环境**（创建会话、撤销 grant、签发 release 签名）。
  在非 E3 环境运行前必须确认目标主机。
- 脚本中出现的 `tenant-a`、`pos.e3.quality`、`grant.e3.001`、`rel.e3.001`、
  `dshres.tenant-a.node.win.1.dsh.win.1` 均为 **E3 验证专用夹具**，不是生产数据。
- 不要把 `deploy/*.zip`、`deploy/*.tar.gz`（含 mTLS 客户端私钥）提交入库。

## 常用脚本

| 脚本 | 用途 |
|---|---|
| `create-e3-session.sh` | E-01 创建会话（human JWT） |
| `run-e3-2.sh` | E3-2 一轮完整重跑：建会话 → 等待 → 查状态/证据/请求 |
| `create-e3-task.sh` / `dispatch-e3-task.sh` | E3-3 建任务并派发 |
| `run-e3-3.sh` | E3-3 完整重跑并提取模型输出 |
| `revoke-e3-grant.sh` | E3-5 撤权并观察会话/租约 |
| `run-e3-5.sh` | E3-5 完整重跑（含夹具复位） |
| `e3-6-baseline.sh` / `e3-6-heartbeat-gap.sh` / `e3-6-verify.sh` | E3-6 断网前后取证 |
| `seed-e3-authority.mjs` / `seed-e3-artifact.mjs` / `seed-sign-release.mjs` | E3 夹具与真实产物/签名准备 |
| `e3-7-preset.mjs` | **E3-7 专用 preset 构造**：`compileDshPackage` 产物收紧为只装 `@mfg/permission-pep`，移除远程 `@mfg/skill-registry`（`/skills` 来源）；SKILL 只从 SessionManifest ARTIFACT 装载 |
| `deploy-grant-cascade.sh` | 部署撤销级联修复（重建容器 + 热替换产物） |

## 已知注意事项

- `seed-e3-*` 脚本需 `docker cp` 到 governance 容器内执行（依赖容器内 `/app/dist`）。
- `seed-e3-artifact.mjs` 现在会应用 `e3-7-preset.mjs` 的 E3-7 专用 preset（只装 `permission-pep`，不启用远程 `skill-registry`），因此 `run-seed-artifact.sh` 必须同时把两个文件复制进容器；patch 改变后 contentDigest 也会按新 patch 复算。**seed 之后必须再执行 `run-sign-release.sh` 重新签名**，否则节点 `verifyReleaseSignature` 会拒绝已变化的 digest。
- `grant.e3.001` 在 E3-5 验证后处于 `REVOKED`，重跑 E3-2/E3-3 前需执行
  `run-e3-5.sh` 第 1 步的夹具复位。
