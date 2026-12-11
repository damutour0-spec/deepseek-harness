# task-83 真实 SSH 只读探测证据（2026-11-25）

> 范围：ERP 写路径改为 SSH 程序更新（`fglrun czzp003`）的**只读连通性/环境探测**。
> **真实程序写 NOT RUN**；本文不含任何口令。执行环境：Windows 开发机（Node 24）→ `192.168.1.246:22`。
> 探测代码：生产模块 `governance/src/integrations/erp-ssh-program.ts#createSsh2ProgramClient`
> （密码认证 + `ssh-rsa` 旧算法 + `hostVerifier` SHA256 pin），临时脚本在 `governance/.tmp/`（已忽略，未提交）。
> 口令只经进程环境注入（一次性；探测后清除），**未写入仓库/脚本/日志**。

## 1. 目标与 pin

| 项 | 值 |
|---|---|
| 主机 | `192.168.1.246:22` |
| 用户 / shell | `tiptop` / `/bin/ksh` |
| 主机密钥 | RSA 2048 |
| `ssh-keyscan -t rsa` 指纹 | `SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE` |
| 程序 | `/u1/topprod/topcust/czz/42r/czzp003.42r` |
| profile | `/u1/usr/profile/profile.topprod` |

## 2. 负向：错误 pin 必须 fail-closed

使用故意错误的 pin（`SHA256:AAAA...`）连接：

```text
WRONG_PIN=HOST_KEY_MISMATCH
```

结论：`hostVerifier` 精确比对失败 → 不建立会话（`ErpSshError.reasonCode=HOST_KEY_MISMATCH`），符合“不盲目 accept”。

## 3. 正向：pin 正确时的只读探测

执行的命令（**不含 czzp003**）：

```text
hostname; command -v fglrun; . /u1/usr/profile/profile.topprod >/dev/null 2>&1; command -v fglrun
```

实测输出：

```text
READONLY_EXIT=0
READONLY_STDOUT="erp\n/u1/genero/fgl/bin/fglrun\n"
READONLY_STDERR=""
```

解读：

- `hostname=erp`；
- profile 之前 `command -v fglrun` 为空（PATH 未加载）；
- `. /u1/usr/profile/profile.topprod` 之后 `fglrun=/u1/genero/fgl/bin/fglrun`（Genero DVM 2.40.03，与 Manager 实测一致）；
- `exit=0`；stderr 为空。

## 4. SecretRef 放置状态（阻塞真实写）

探测时服务器 `/opt/eaagp/.runtime/security/` 只有 `erp-oracle.json` 与发布签名文件，
**`erp-ssh.json` 尚未放置**；容器内 `/run/secrets/erp-ssh.json` 不存在。
因此本次探测的口令来自 Human 在任务中提供的凭证（仅进程内存），**不是**从 SecretRef 文件读取。

部署真实写之前，Manager 必须按 [runbook §12.2](./p0-7-deploy-runbook.md) 放置：

```text
/opt/eaagp/.runtime/security/erp-ssh.json   root:root 0600
{"user":"tiptop","password":"..."}
```

## 5. NOT RUN

- **真实程序写 `fglrun ./czzp003.42r <工单号>`：NOT RUN**（等 Human 授权测试工单 + 第二人审批）；
- `.env.prod` 更新 / 容器重建 / 生产部署：NOT RUN；
- 超时/认证失败的**真实**网络场景：未专门构造（由 fake ssh2 单测覆盖）。

## 6. 相关命令（fake 单测）

```bash
cd governance
node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node --import tsx --test --test-concurrency=1 test/p07-erp-ssh-program.test.mjs   # 13/13
```
