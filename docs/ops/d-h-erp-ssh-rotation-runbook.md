# D-H：ERP SSH 口令轮换 + SecretRef 更新 runbook（PREPARED / NOT RUN）

- 状态：**PREPARED / NOT RUN**（只准备；**未改密、未改 `.env.prod`/Secret、未重启服务、未执行 ERP 程序写**）
- 编制时间：2026-12-02T05:51Z（CST 13:51）
- 仓库 HEAD：`1e2ee0c`（编制时）
- 任务卡：Post-P1 Closure P1-C4c（D-H）；截止 **2026-12-12**
- 关联：
  - [Post-P1 未完成项 §4.1 D-H](post-p1-open-items.md)
  - [P0-7 部署 runbook §12（ERP SSH 程序写）](p0-7-deploy-runbook.md)
  - [ERP 适配器契约 §5.4/§6](../contracts/phase2-erp-mcp-adapter.md)
  - [PG 口令轮换 runbook](pg-password-rotation-runbook.md)（同类流程参照，**不是同一口令**）
  - 只读检查脚本：[`deploy/d-h-erp-ssh-rotation-check.sh`](../../deploy/d-h-erp-ssh-rotation-check.sh)
- 只读核对依据：2026-12-02 对治理面 `10.0.6.185` 的 `deploy-governance-1` 容器、宿主
  `/opt/eaagp/.runtime/security/`、ERP 主机 `192.168.1.246:22` 的只读探测（§1.3）。
  **本文不含任何口令、口令哈希或 Secret 内容。**

> 一句话：本次只轮换 **ERP 主机 `tiptop` 的 SSH 登录口令**（`czzp003` 程序写用）。
> 口令只存在于宿主 `erp-ssh.json`（root 0600，容器只读挂载）；
> **仅换口令内容时不需要重启，也不需要重建镜像**；改 SecretRef 路径/主机/pin 才需要重建。

---

## 0. 执行摘要（一页）

| 问题 | 结论 |
|---|---|
| 改什么 | ERP 主机 `tiptop` 的 SSH 登录口令；SecretRef 文件 `/opt/eaagp/.runtime/security/erp-ssh.json`（容器内 `/run/secrets/erp-ssh.json`） |
| 不改什么 | Oracle 口令（`erp-oracle.json`）、PG `POSTGRES_PASSWORD`、`.env.prod` 中的 `ERP_SSH_*`（口令轮换不需要改 env）、compose、代码 |
| 谁能改 | ERP 管理员改 ERP 端口令；Manager/Ops 改 SecretRef；Human 批准窗口；**双人**（改密人 ≠ 复核人） |
| 写工具影响 | `erp.update_work_order_status` 在 T1（换 SecretRef）与 T2（ERP 改密）之间 **fail-closed**（`ERP_PROGRAM_FAILED`/`AUTH_FAILED`），不会静默回落 `db-update`/mock |
| 读工具影响 | **无**。读工具走 Oracle（`ERP_BACKEND=oracle-db`），与 SSH 口令无关 |
| 是否需要重启 | **不需要**（仅换口令内容）。每次程序写新建 SSH 连接并在连接时解析 SecretRef；文件替换后下一次写即生效。**证据**：`erp-ssh-program.ts` 的 writer 每次 `execute()` 新建 client 并 `close()`；`createSsh2ProgramClient` 在 `connect()` 时才 `secretResolver.resolve()`；文件解析器每次 `readFile()` |
| 何时必须重启 | 改 `ERP_SSH_PASSWORD_SECRET` 的 **scheme/路径**、`ERP_SSH_HOST/PORT/USER`、`ERP_SSH_HOST_KEY_SHA256`、超时；这些在 adapter 构造期读取（`erp-adapter.ts` → `loadErpWriteBackendSettings`） |
| 回滚点 | T1 后 T2 前：**恢复旧 SecretRef 即完成回滚**（ERP 旧口令仍有效）。T2 后：旧口令已失效，回滚必须 **ERP 管理员恢复旧口令 + 恢复旧 SecretRef** 两侧同时做 |
| 旧口令确认 | 首选 ERP 管理员 `passwd` 重置（旧口令立即失效）+ ERP 认证日志；脚本 `--old-secret` 只作为备选（会制造一次失败登录，可能触发锁定） |
| 当前状态 | 口令轮换 **NOT RUN**；本文件只是准备件；脚本可随时只读执行 |

---

## 1. 只读核对结论（2026-12-02）

### 1.1 连接配置（代码事实 + 生产实际值）

| 项 | 值 | 来源 |
|---|---|---|
| 写后端 | `ssh-program`（默认；`db-update` 仅作回滚开关） | `erp-ssh-config.ts` `ERP_WRITE_BACKENDS`；生产 env/`.env.prod` 均为 `ERP_WRITE_BACKEND=ssh-program` |
| 认证方式 | **SSH 密码认证**（`ssh2`），不是密钥 | `erp-ssh-program.ts#connect`（`username`+`password`） |
| ERP 主机 | `192.168.1.246:22`，用户 `tiptop` | 生产 env |
| 事实版本 | `SSH-2.0-OpenSSH_5.3`（RSA 2048 主机密钥） | 2026-12-02 `ssh-keyscan` 只读探测 |
| 主机密钥 pin | `SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE`（与 2026-11-25 文档一致） | `.env.prod` / 容器 env；2026-12-02 `ssh-keygen -lf` 复核一致 |
| SecretRef | `file:/run/secrets/erp-ssh.json` | 生产 env |
| Secret 文件 | 宿主 `/opt/eaagp/.runtime/security/erp-ssh.json`：`root:root 0600`、41 字节、mtime `2026-11-25 14:21:46 +0800` | 2026-12-02 `stat` |
| 容器内可见性 | `/run/secrets/erp-ssh.json` 存在、`root:root 0600`、可读（容器进程 uid=0） | 2026-12-02 `docker exec` |
| 挂载 | `../.runtime/security → /run/secrets`，**`rw=false`**（目录级绑定挂载） | 2026-12-02 `docker inspect .Mounts` |
| Secret 载荷格式 | 纯口令，或 `{"user":"tiptop","password":"..."}`；`user` 必须与 `ERP_SSH_USER` 一致 | `erp-ssh-config.ts#parseSshCredentialPayload` |
| 明文哨兵 | `ERP_SSH_PASSWORD` 出现即 `ERP_CONFIG_INVALID`（生产已确认 **不存在**） | `erp-ssh-config.ts#loadErpSshSettings`；容器 env 核对 |
| 超时 | `ERP_SSH_READY_TIMEOUT_MS`/`ERP_SSH_EXEC_TIMEOUT_MS` 未设置 → 默认各 `60000` | 容器 env（未列出即缺省） |

> 口令内容**未被读取、未被记录**。只读核对仅使用 `stat`/`ls`/`env`/`ssh-keyscan` 与
> 生产模块的“读连接 + 只读命令”，见 §1.3。

### 1.2 使用点与依赖服务（谁会因此受影响）

| 层 | 位置 | 与口令的关系 |
|---|---|---|
| 写工具 | `erp.update_work_order_status`（MCP `POST /api/v1/integrations/erp/mcp`） | **唯一使用者**：`createSshProgramErpDataSource` 只覆盖 `updateWorkOrderStatus` |
| 程序写执行器 | `governance/src/integrations/erp-ssh-program.ts`（`createErpSshProgramWriter` → `createSsh2ProgramClient`） | 每次 `execute()` 新建 SSH client，`finally` 关闭 |
| SecretRef 解析 | `governance/src/integrations/erp-secret.ts`（`createFileSecretResolver`） | 每次 `connect()` 调用 `readFile()`；替换文件即生效 |
| 适配器装配 | `governance/src/integrations/erp-adapter.ts`（`createErpAdapter`）→ `erp-client.ts#applyWriteBackend` | 构造期读 env（host/pin/ref 路径）；**不读口令内容** |
| 读工具 | `erp.query_work_order` / `erp.query_work_order_materials` / `erp.query_inventory_availability`、`eaagp.check_kitting` | **走 Oracle**（`erp-oracle.json`），与 SSH 口令无关 |
| 写链依赖 | PDP（`authorization_decisions`）、非自审审批、幂等（`erp_write_idempotency`）、审计（`erp_audit_event`） | 口令错误在“程序执行”阶段失败，前置门不受影响 |
| 治理面依赖 | `deploy-governance-1`（Fastify）、`deploy-postgres-1`（决策/审计/幂等）、`deploy-caddy-1`（TLS 入口） | 只需 governance 进程可达 ERP:22 |
| 节点侧 | `node-agent/erp-mcp.mjs` 仅**注册**治理面 ERP MCP 端点 | 不直连 ERP、不持有该口令 |

代码事实（参数化摘要）：

- `erp-ssh-config.ts`：`ERP_SSH_PASSWORD_SECRET` 默认 `file:/run/secrets/erp-ssh.json`；
  明文拒绝；`assertErpSshConfiguration` 在**首次写**才校验（读工具不受写配置缺失影响）。
- `erp-ssh-program.ts#createSsh2ProgramClient`：`connect()` 内 `await secretResolver.resolve(passwordRef)`
  → `parseSshCredentialPayload` → `ssh2.Client.connect({password})`；`hostVerifier` 精确比对 pin。
- `erp-ssh-program.ts#createErpSshProgramWriter.execute`：`owned = injectedClient === null`；
  `const client = injectedClient ?? createSsh2ProgramClient(...)`；`finally { if (owned) client.close(); }`。
  **即：每次程序写 = 新建连接 = 重新读取 SecretRef。**
- `erp-adapter.ts#createErpAdapter`：`loadErpWriteBackendSettings(env)` 在**构造期**解析
  host/port/user/ref/pin/超时；口令值不解析。适配器 runtime 由 `erp-mcp-http.ts` **懒构造并缓存**
  （首次 MCP 调用后）；因此运行中替换文件内容生效，替换 **ref 路径** 不生效（需重建）。

### 1.3 2026-12-02 只读探测证据（本次新增）

| 检查 | 方法（只读） | 结果 |
|---|---|---|
| 容器 | `docker ps` / `docker inspect` | `deploy-governance-1` **running**，`StartedAt=2026-12-02T03:21:39Z`，`RestartCount=0`，无 healthcheck |
| 容器用户 | `docker exec ... id` | `uid=0(root)`（可读 root 0600 Secret） |
| ERP env | `docker exec ... env`（只过滤 `^ERP_`） | `real` / `oracle-db` / `ssh-program` / `file:/run/secrets/erp-ssh.json` / pin 一致；**无 `ERP_SSH_PASSWORD`** |
| Secret 元数据 | 宿主 `stat` + 容器 `ls -l` | 41 字节，`root:root 0600`，两侧 mtime 一致（`Nov 25 06:21Z`） |
| 挂载 | `docker inspect .Mounts` | `/opt/eaagp/.runtime/security => /run/secrets rw=false` |
| 主机密钥 | `ssh-keyscan -t rsa` + `ssh-keygen -lf -E sha256` | `2048 SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE`，与 pin **一致** |
| TCP 连通 | 宿主 `nc -zv` 22/1521 | 两个端口均 `succeeded` |
| SSH 登录 + 只读命令 | 生产模块 `createSsh2ProgramClient`（容器内，口令只在进程内） | exit=0；`hostname=erp`；profile 后 `command -v fglrun=/u1/genero/fgl/bin/fglrun` |
| Oracle 读路径 | 生产模块 `createErpAdapter` + `client.getWorkOrder`（不存在的合成单号） | 查询成功，`ERP_NOT_FOUND`（证明 Oracle 连接正常；未读真实工单） |
| 程序写 | — | **NOT RUN**（本任务不执行） |

> 上述探测全部只读：未改任何文件/环境变量/容器，未执行 `czzp003`，未产生 ERP 写。

### 1.4 轮换语义（三个必须知道的事实）

1. **热生效**：只替换 `/opt/eaagp/.runtime/security/erp-ssh.json` 的**内容**（同一路径），
   下一次 `erp.update_work_order_status` 就会用新口令；**不需要** `--force-recreate`、
   不需要重建镜像、不需要重启进程。依据见 §1.2 的 writer/connect 代码路径。
2. **目录级绑定挂载**：compose 挂的是**目录** `../.runtime/security:/run/secrets:ro`，
   因此同目录内 `mv` 原子替换对容器可见。**不要**改成单文件 bind mount（单文件挂载会钉住旧 inode，
   替换后容器仍读旧内容）。
3. **失败即停**：口令错误 → `ERP_PROGRAM_FAILED`（`details.reason=AUTH_FAILED`），
   **不会**回落 `db-update`、不会回落 mock、不会静默成功。读工具与治理面其他功能不受影响。

---

## 2. 影响、风险与限制

| # | 风险 | 触发 | 影响 | 处置 |
|---|---|---|---|---|
| R1 | 写工具短时不可用 | T1（换 SecretRef）→ T2（ERP 改密）之间；或 T2 后未换文件 | `ERP_PROGRAM_FAILED`（fail-closed），无数据破坏 | 窗口内冻结写、两步紧邻执行；脚本验证 |
| R2 | 旧口令在 T2 后立即失效 | ERP 管理员 `passwd` 重置 | 恢复旧 SecretRef **不再可用** | 回滚必须 ERP 管理员恢复旧口令；见 §9 |
| R3 | ERP 口令策略未知 | 长度截断（老 UNIX `crypt` 8 字符）、历史口令、有效期、复杂度 | 生成的口令可能被截断/拒绝；实际熵下降 | 窗口前由 ERP 管理员确认 min/max/history/expiry；**不假设 24 字符都有效** |
| R4 | 账户锁定 | 口令错误多次 / 旧口令探测 | `tiptop` 被锁，写与人工登录都失败 | 确认锁定策略；旧口令测试最多 1 次（默认不测）；失败立即停 |
| R5 | 口令泄漏渠道 | shell history、`ps`、聊天/工单、剪贴板、日志 | 凭据暴露 | §5 的生成/传递规范；禁止明文入参数；脚本不打印口令 |
| R6 | 备份本身是凭据副本 | §4 备份 `erp-ssh.json` | 旧口令材料留存 | root 0700 目录、0600 文件；窗口结束确认旧口令失效后 `shred -u` |
| R7 | 重启判断错误 | 改的是 ref 路径/主机/pin/超时 | 只换文件不生效 | §1.4 的分界；改 env 后必须 `up -d --force-recreate governance` |
| R8 | ERP 主机重装/换机 | 非本任务 | pin 不匹配 → `HOST_KEY_MISMATCH`（fail-closed） | 重新 `ssh-keyscan` 核对并更新 pin（需另行授权） |
| R9 | 无 ERP 侧日志权限 | 本任务只有治理面 | 旧口令失效/登录审计无法直接从 ERP 取证 | 由 ERP 管理员提供 `last`/认证日志摘要（只读，不含口令） |
| R10 | 并发写 | 窗口内他人触发写 | 可能用旧口令成功一次，或失败 | 窗口前通知并冻结 Human 发放确认；T1 前确认无进行中任务 |
| R11 | `.env.prod` 权限偏宽（现状 0664） | 预存问题，不是本任务引入 | 本机其他用户可读 env（但**不含** SSH 口令） | **本任务不改**；记录为已知风险，另案处理 |
| R12 | 口令经 `.env.prod` 传递 | 误把 `ERP_SSH_PASSWORD` 写进 env | 启动即 `ERP_CONFIG_INVALID`，且明文入库 | 禁止；只用 SecretRef；脚本检查哨兵 |

**明确不在本任务范围**：Oracle 口令轮换、PG 口令轮换、ERP 程序语义/写门变更、pin 变更、
`.env.prod` 权限整改、真实发放/发料写。

---

## 3. 授权点与角色

| 角色 | 职责 | 授权/边界 |
|---|---|---|
| Human（业务/系统负责人） | 批准 D-H 窗口与变更单；指定双人 | 未批准不得进入窗口；本文件不构成执行授权 |
| ERP 管理员 | 在 ERP 主机执行 `passwd tiptop`；确认口令策略；提供旧口令失效与登录日志 | 只改口令，不改 EAAGP 配置 |
| Manager / Ops（执行人） | 备份、替换 SecretRef、跑 preflight/verify、写证据 | 不读取/不记录口令明文；不把口令贴到聊天/工单 |
| 复核人（第二人） | 复核备份、文件权限、hash 前缀、verify 输出 | 与执行人不同人；不接触口令明文（除密码库授权） |
| 审计/证据 | 变更记录 + 脚本输出 + ERP 管理员确认 | 只存 hash 前缀，不存口令 |

- **双人规则**：生成/入库（一人）与替换/复核（另一人）分离；ERP 改密由 ERP 管理员执行。
- **变更单**须写明：窗口、执行人/复核人、ERP 管理员、回滚批准人、影响工具、证据路径。
- 本仓库协作约定（`AGENTS.md`）：未经所有者明确要求不执行生产变更；D-H 的执行放行**不是**
  本准备任务的授权。

---

## 4. 备份（T-0，改任何东西之前）

在治理主机执行（`sudo` 口令按现有运维方式注入，不写入脚本/history）：

```bash
TS=$(date -u +%Y%m%dT%H%M%SZ)
sudo install -d -m 0700 -o root -g root /opt/eaagp/.rotation-backup
sudo cp -a /opt/eaagp/.runtime/security/erp-ssh.json \
            /opt/eaagp/.rotation-backup/erp-ssh.json.$TS
sudo chown root:root /opt/eaagp/.rotation-backup/erp-ssh.json.$TS
sudo chmod 0600       /opt/eaagp/.rotation-backup/erp-ssh.json.$TS
sudo ls -l            /opt/eaagp/.rotation-backup/erp-ssh.json.$TS   # 期望 -rw------- root root
sudo sha256sum        /opt/eaagp/.rotation-backup/erp-ssh.json.$TS | cut -c1-12  # 记入证据
```

同时记录（不读内容）：

```bash
stat -c '%n|%U|%G|%a|%s|%y' /opt/eaagp/.runtime/security/erp-ssh.json
docker inspect -f '{{.State.StartedAt}}|{{.RestartCount}}' deploy-governance-1
sha256sum /opt/eaagp/deploy/.env.prod | cut -c1-12     # .env.prod 基线（本任务不应改变它）
```

要求：

- 备份目录 `0700 root:root`，备份文件 `0600 root:root`；**不得**放进
  `/opt/eaagp/.runtime/security/`（该目录会以只读方式挂进容器）；
- 不把备份复制进仓库、工单、聊天、对象存储；
- 备份 = 旧口令的等价凭据：**T2 成功后它已失效**，按 §6 Step 9 销毁；
- 备份路径与 hash 前缀写入证据（路径可写，内容不写）。

---

## 5. 新口令生成与保管

### 5.1 生成（二选一，优先密码管理器）

- **首选**：在团队密码库生成 24–32 字符随机口令（字母+数字，可含 `-_.@#%+`），
  保存为 `EAAGP/ERP/tiptop-ssh` 新条目，并给 ERP 管理员一次性访问。
- **备选**（在治理主机生成，不落盘）：

  ```bash
  # 32 hex（128-bit 熵）；不打印到终端时先写入密码库再读取
  openssl rand -hex 16
  ```

- **字符集/长度**：以 ERP 实际策略为准（先问 ERP 管理员）：
  - 不要用 `"`、`\`、换行、空格、`$`、反引号、单引号（减少 JSON/shell 风险）；
  - 若系统按 8 字符截断（老 `crypt`），**实际有效熵只有 8 字符**，必须在变更单中记录该限制，
    并评估是否改用 SSH 密钥（**本任务不做**，需另行授权）；
  - 不得与 Oracle/PG/企业微信等任何现有口令复用。

### 5.2 传递与保管禁令

- 禁止：聊天/邮件/工单/截图/命令行参数/`export`/`.env.prod`/compose/脚本/日志；
- 允许：密码库共享（一次性链接）、`read -rs` 交互输入（不回显、不进 history）；
- 执行人输入后立即 `unset`；终端 scrollback 不作为传递渠道；
- 复核人只需核对 **sha256 前 12 位**，不需要知道口令。

---

## 6. 轮换步骤（维护窗口，按序执行）

> 窗口内**冻结** `erp.update_work_order_status` 的 Human 发放确认与审批；读工具可正常使用。
> 所有命令在治理主机执行（`docker` 组用户即可；`sudo` 仅用于 Secret 文件）。

### Step 0：preflight（T-0，改任何值之前）

```bash
cd /opt/eaagp/deploy            # 或脚本所在目录；docker 组用户即可，无需 sudo
bash d-h-erp-ssh-rotation-check.sh --phase preflight
```

（脚本可从仓库 `deploy/` 拷贝/直接运行；只读，不修改任何东西。）

通过标准：`RESULT=PASS`，且至少包含（键名与脚本实际输出一致）：

```text
CONTAINER_STATE=running
CHECK[mount.secrets_ro]=PASS
SECRET_MODE=600
SECRET_OWNER=root:root
NODE_SECRET_VALID=1
NODE_SECRET_USER_OK=1
ENV_WRITE_BACKEND=ssh-program
ENV_SECRET_REF=file:/run/secrets/erp-ssh.json
ENV_PLAINTEXT_SENTINEL=absent
CHECK[host_key.pin_match]=PASS
CHECK[ssh.probe]=PASS   (NODE_SSH_HOSTNAME=erp, NODE_SSH_FGLRUN=1)
CHECK[oracle.read]=PASS (NODE_ORACLE_READ=ok)
```

任一项 FAIL → **停止**，不要进入 Step 1；先修复（读路径/容器/pin/网络）。

记录基线：`SECRET_SHA256_PREFIX`、`SECRET_MTIME_EPOCH`、`CONTAINER_STARTED_AT`、
`.env.prod` hash 前 12 位。**不要**把 `--old-secret` 放进 preflight。

### Step 1：备份（§4）

完成 §4，确认备份文件存在且 `0600 root:root`。

### Step 2：生成/入库新口令（§5）

在密码库生成并保存；把新口令交给 ERP 管理员（一次性链接）。执行人自己**不要**把它贴到终端。

### Step 3：暂存新 SecretRef 文件（不生效）并校验

先记下暂存时间（verify 的 `--since` 用它；`mv` 会保留暂存文件的 mtime）：

```bash
T_STAGE=$(date +%s); echo "T_STAGE_EPOCH=$T_STAGE"     # 记入证据
```

在**同一目录**写暂存文件（同目录才能原子 `mv`；该目录只读挂载到容器，暂存名不会被应用读取）：

```bash
STAGE=/opt/eaagp/.runtime/security/.erp-ssh.json.new
umask 077
read -rs -p 'New ERP SSH password: ' NEWPW; echo
printf '{"user":"tiptop","password":"%s"}\n' "$NEWPW" \
  | sudo install -m 0600 -o root -g root /dev/stdin "$STAGE"
unset NEWPW
sudo ls -l "$STAGE"                       # 期望 -rw------- root root
```

在**容器内**校验暂存文件（不打印口令）：

```bash
docker exec -i deploy-governance-1 node --input-type=module - <<'NODE'
import { readFileSync } from 'node:fs';
import { parseSshCredentialPayload } from '/app/dist/integrations/erp-ssh-config.js';
const raw = readFileSync('/run/secrets/.erp-ssh.json.new', 'utf8');
try {
  const c = parseSshCredentialPayload(raw, 'tiptop');
  console.log(`STAGED_OK=1 user=${c.user} passwordPresent=${c.password.length > 0}`);
} catch (e) {
  console.log(`STAGED_OK=0 error=${e?.code ?? e?.name ?? 'unknown'}`);
}
NODE
```

期望：`STAGED_OK=1 user=tiptop passwordPresent=true`。失败 → 删除暂存文件、停止（旧文件未动）。

### Step 4：原子切换 SecretRef（T1）

```bash
sudo mv -f /opt/eaagp/.runtime/security/.erp-ssh.json.new \
           /opt/eaagp/.runtime/security/erp-ssh.json
sudo ls -l /opt/eaagp/.runtime/security/erp-ssh.json
docker exec deploy-governance-1 sh -lc 'test -r /run/secrets/erp-ssh.json && echo readable'
```

此时：新口令**尚未**在 ERP 生效 → 任何写尝试都会 `AUTH_FAILED`（预期）。
**立即进入 Step 5**，不要在此停留做无关操作。

### Step 5：ERP 端口令切换（T2）

由 ERP 管理员在 ERP 主机执行（交互式，不回显）：

```text
passwd tiptop
```

（若 ERP 有集中认证/域账号，按 ERP 管理员的标准流程执行；本 runbook 不假设具体实现。）

要求：

- ERP 管理员确认：**旧口令已失效、新口令已生效、账户未锁定**；
- 记录执行人、时间（UTC/CST）、ERP 主机名；
- 不改 ERP 其他配置、不新建账号、不改 sudo/authorized_keys。

### Step 6：热加载确认（无需重启）

- **只换口令内容** → 不需要任何重启；下一次写自动生效（§1.4）。
- 复核容器未被重启（与基线一致）：

  ```bash
  docker inspect -f '{{.State.StartedAt}}|{{.RestartCount}}' deploy-governance-1
  ```

- **仅当**本次同时改了 `ERP_SSH_PASSWORD_SECRET`（scheme/路径）或 `ERP_SSH_HOST/PORT/USER`/
  `ERP_SSH_HOST_KEY_SHA256`/超时（即改了 `.env.prod`）才需要：

  ```bash
  cd /opt/eaagp/deploy
  docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --force-recreate governance
  ```

  重启会延长写不可用时间；**口令轮换本身不需要它**。

### Step 7：只读验证（脚本 + 适配器状态）

```bash
# --since 用 Step 3 记录的 T_STAGE_EPOCH（暂存文件 mtime 的下界；mv 保留该 mtime）
bash d-h-erp-ssh-rotation-check.sh --phase verify \
  --since <T_STAGE_EPOCH> \
  --expect-secret-sha256 <新文件 sha256 前 12 位> \
  --expect-container-started-at '<Step 0 记录的 StartedAt>'
```

通过标准：`RESULT=PASS`，关键项：

```text
CHECK[ssh.probe]=PASS
CHECK[oracle.read]=PASS
CHECK[verify.secret_mtime_since]=PASS
CHECK[verify.secret_hash_match]=PASS
CHECK[verify.container_started_unchanged]=PASS
SECRET_SHA256_PREFIX=<期望值>
CONTAINER_STARTED_AT=<与基线一致>
```

可选（需要有效登录凭据/JWT，不强制）：

```bash
curl -sS -H "authorization: Bearer <JWT>" \
  https://eaagp.lcetron.com:4433/api/v1/integrations/erp/adapter-status
# 期望：adapterMode=real、backend=oracle-db、writeBackend=ssh-program、
#       writeMode=ssh-program、sshHostKeyPinned=true；响应无任何口令字段
```

只读工具回归（任选其一，均为 Oracle 读，不触发写）：

- 通过 MCP `erp.query_work_order`（需 RIT/授权）；或
- 脚本内置的 `ORACLE_READ=ok`（生产模块 `getWorkOrder`，合成单号）。

**不做**真实 `czzp003` 写验证：发放/发料需要 Human 明确确认 + 第二人审批，不属于 D-H 范围（见 §12）。

### Step 8：旧口令失效确认

首选（推荐）：ERP 管理员 `passwd` 重置即已使旧口令失效；请其提供只读证据：

- ERP 认证日志中旧会话/新会话摘要（不含口令）；
- `last`/登录记录（如可提供）；
- 明确书面确认：“`tiptop` 旧口令已失效，新口令已生效”。

备选（脚本，**默认不启用**）：

```bash
bash d-h-erp-ssh-rotation-check.sh --phase verify \
  --old-secret /opt/eaagp/.rotation-backup/erp-ssh.json.<TS> \
  --expect-secret-sha256 <新 hash 前 12> --since <T_STAGE_EPOCH>
```

期望 `OLD_SECRET_ACCEPTED=0` + `OLD_SECRET_REASON=AUTH_FAILED`。

> 警告：这会制造 **1 次失败登录**。若 ERP 有账户锁定策略，可能锁住 `tiptop`；
> 执行前必须由 ERP 管理员确认“失败 1 次不会锁定”，否则**不要**跑该测试。

若旧口令仍被接受 → 视为**轮换未完成**：停止、保留证据、按 §9 处理（不要继续写）。

### Step 9：证据与清理

1. 保存脚本两次输出（preflight / verify）到证据文件（§10）；
2. 记录新旧 Secret 的 **sha256 前 12 位**、文件 mtime、容器 `StartedAt`；
3. 确认旧口令失效后销毁备份：

   ```bash
   sudo shred -u /opt/eaagp/.rotation-backup/erp-ssh.json.<TS>
   sudo rmdir /opt/eaagp/.rotation-backup 2>/dev/null || true
   ```

4. 确认没有把口令写入任何文件/日志/工单；
5. 更新 [Post-P1 未完成项 §4.1](post-p1-open-items.md) 的 D-H 状态与证据链接（**只在窗口完成后**）；
6. 在 `erp_audit_event` 中抽查：窗口内**没有**新增 `erp.work_order.status_change` FAILED/SUCCEEDED
   （除非另有授权写）。

---

## 7. 验证矩阵（全部通过才算成功）

| # | 检查 | 方法 | 期望 | 失败动作 |
|---|---|---|---|---|
| V1 | Secret 文件存在/权限 | `stat` | `root:root 0600`，size>0 | 停止；不要改 ERP |
| V2 | Secret JSON 合法/用户一致 | 容器内 `parseSshCredentialPayload` | `STAGED_OK=1` / `SECRET_JSON_VALID=1` | 停止；删暂存 |
| V3 | 容器内可读 | `docker exec test -r` | `readable` | 停止；查挂载 |
| V4 | 挂载只读 | `docker inspect .Mounts` | `rw=false` | 停止；查 compose |
| V5 | 明文哨兵 | `docker exec` 检查 `ERP_SSH_PASSWORD` | `absent` | 立即停止并清 env |
| V6 | 写后端 | env / adapter-status | `ssh-program`（非 `db-update`/mock） | 停止；查 `.env.prod` |
| V7 | pin | `ssh-keyscan` 指纹 | 与 `ERP_SSH_HOST_KEY_SHA256` 一致 | 停止；重新核对（需授权） |
| V8 | TCP 22 | 脚本（容器内 node net） | `TCP_OK=1` | 查网络/ERP |
| V9 | SSH 新口令 | 脚本（生产模块） | `SSH_PROBE=ok`（exit 0，`hostname=erp`，`fglrun` 路径） | 见 §9 |
| V10 | Oracle 读路径 | 脚本（生产模块） | `ORACLE_READ=ok` | 查 Oracle/Secret（与本口令无关） |
| V11 | 旧口令失效 | ERP 管理员确认 / `--old-secret` | 旧口令被拒 | 停止、升级 |
| V12 | 容器未重启 | `StartedAt` 对比 | 与基线一致 | 若计划外重启，查日志并记录 |
| V13 | 无写副作用 | `erp_audit_event` 抽查 | 窗口内无未授权写事件 | 升级 |
| V14 | 适配器状态（可选） | `GET adapter-status` | 无口令字段、writeBackend/ pin 正确 | 记录并复核 |

脚本把 V1–V10/V12 合成为 `CHECK[...]` 行与最终 `RESULT`；V11/V13/V14 为人工/可选。

---

## 8. 旧口令失效确认（详解）

| 方式 | 证据强度 | 风险 | 适用 |
|---|---|---|---|
| ERP 管理员 `passwd` 重置 + 书面确认 | 强（服务端状态即事实） | 无 | **默认** |
| ERP 管理员提供认证日志/`last` 摘要 | 中（可佐证新登录） | 无 | 默认（补充） |
| 脚本 `--old-secret` 尝试登录 | 强（直接拒绝） | 1 次失败登录，可能锁定 | 仅在确认锁定策略后 |
| 新口令能登录 + 旧口令备份不再被任何系统引用 | 中 | 无 | 辅助（不能单独作为旧口令失效证据） |

注意：

- T2 之后旧 SecretRef 备份**已经无效**，它不能再用于登录；仍按凭据副本销毁；
- 不要把旧口令写进证据文件“以备回滚”；回滚由 ERP 管理员**重置**旧口令完成；
- 如果 ERP 管理员无法确认旧口令失效，D-H **不得关闭**。

---

## 9. 失败与回滚

### 9.1 判定表

| 失败点 | 现象 | 回滚/处置 |
|---|---|---|
| Step 3 暂存校验失败 | `STAGED_OK=0` | 删除暂存文件；旧 Secret 未动；修复后重来 |
| Step 4 `mv` 失败 | 权限/磁盘错误 | 旧文件未动；检查属主/空间后重试 |
| T1 后、T2 前放弃 | 写 `AUTH_FAILED` | **恢复旧 SecretRef**（旧口令仍有效）→ preflight/verify → 重排窗口 |
| T2 失败（ERP 改密未生效） | 新口令登录失败 | 恢复旧 SecretRef（旧口令仍有效）→ 验证 → 停止 |
| T2 成功但 Step 7 失败 | 新口令登录失败/文件错 | **不要盲目恢复旧 SecretRef**（旧口令已失效）。先修文件/网络/pin；若无法修复，请 ERP 管理员恢复旧口令 + 恢复旧 SecretRef |
| 旧口令仍可用（Step 8） | `OLD_SECRET_ACCEPTED=1` | 视为未完成；ERP 管理员重新改密或排查集中认证；不要继续写 |
| 写工具持续 `AUTH_FAILED` | 审计 `reason=AUTH_FAILED` | 检查 SecretRef 内容/权限/容器挂载；必要时按 9.2 回滚 |
| 容器异常重启 | `RestartCount` 增加 | 查 `docker logs`；确认 env/Secret 未被破坏；记录 |

### 9.2 恢复旧 SecretRef（T2 前有效）

```bash
RESTORE_EPOCH=$(date +%s)
sudo cp -a /opt/eaagp/.rotation-backup/erp-ssh.json.<TS> \
           /opt/eaagp/.runtime/security/erp-ssh.json
sudo chown root:root /opt/eaagp/.runtime/security/erp-ssh.json
sudo chmod 0600       /opt/eaagp/.runtime/security/erp-ssh.json
sudo touch            /opt/eaagp/.runtime/security/erp-ssh.json   # 让 mtime 反映本次恢复
sudo ls -l            /opt/eaagp/.runtime/security/erp-ssh.json
bash d-h-erp-ssh-rotation-check.sh --phase verify --since "$RESTORE_EPOCH"
```

（`cp` 覆盖同一路径 = 内容替换，容器下一次连接即读到旧内容；**无需重启**。）

### 9.3 T2 后的“完整回滚”（需 ERP 管理员）

1. ERP 管理员把 `tiptop` 口令**重置回旧口令**（交互式，不复述口令）；
2. 执行人按 9.2 恢复旧 SecretRef；
3. 脚本 `--phase verify`（新=旧）通过；
4. 证据记录：回滚原因、时间、双方操作人；
5. 重新评估窗口（旧口令已暴露在备份中，是否仍接受）。

### 9.4 不要做的事

- 不要用 `ERP_WRITE_BACKEND=db-update` 作为“口令轮换失败”的回滚——它只是**停写开关**
  （把写切回旧 Oracle UPDATE），与口令无关，且会改变写语义（需另行授权）；
- 不要删除/改写审计、幂等表行；
- 不要为“让写恢复”而放宽 pin、跳过认证或改用 `StrictHostKeyChecking=no` 类无条件接受；
- 不要把旧口令重新写进 `.env.prod`/compose。

---

## 10. 审计与证据

### 10.1 证据清单（窗口后落盘）

| 项 | 内容 | 是否含密 |
|---|---|---|
| 变更单 | 窗口、执行人/复核人、ERP 管理员、批准人、影响工具 | 否 |
| preflight 输出 | 脚本全文（含 hash 前缀/时间戳/检查项） | 否 |
| 备份记录 | 路径、`sha256sum` 前 12 位、`stat` 输出 | 否（仅 hash） |
| 新旧 Secret hash | 旧/新文件 sha256 **前 12 位**（任务卡要求） | 否 |
| T1/T2 时间 | UTC/CST、操作人 | 否 |
| verify 输出 | 脚本全文 + `adapter-status`（可选） | 否 |
| 旧口令失效 | ERP 管理员确认/日志摘要（不含口令） | 否 |
| 容器状态 | `StartedAt`/`RestartCount`（证明未重启） | 否 |
| 审计抽查 | `erp_audit_event` / `authorization_decisions` 查询结果 | 否 |
| 销毁记录 | `shred` 时间、备份路径 | 否 |

建议证据文件：`docs/ops/2026-12-XX-d-h-erp-ssh-rotation-evidence.md`（窗口后创建；
本准备任务**未创建**，避免伪造未执行证据）。

### 10.2 关联审计点

- **EAAGP 审计**：`erp_audit_event`（工具审计）、`authorization_decisions`（PDP）、
  `erp_write_idempotency`（写幂等）；口令错误只体现在写失败的 `reason`（`AUTH_FAILED`），
  **不记录口令**。
- **系统审计**：容器日志 `docker logs deploy-governance-1`（`erp.adapter.*` 启动/运行事件）；
  Caddy 访问日志（adapter-status/MCP 调用）。
- **ERP 侧**：`tiptop` 的 sshd/认证日志、`last`；由 ERP 管理员提供摘要。
- **变更审计**：本仓库 `docs/ops/README.md` 索引 + 证据文件 + `post-p1-open-items.md` D-H 行。

---

## 11. 窗口 checklist

### T-7d（准备）

- [ ] Human 批准窗口与变更单；指定执行人/复核人/ERP 管理员/回滚批准人
- [ ] ERP 管理员确认口令策略：min/max 长度、截断、历史、有效期、锁定阈值
- [ ] ERP 管理员确认 `tiptop` 账户状态正常、可用于程序写
- [ ] 密码库新建条目并授权给需要的两人
- [ ] 通知相关方：窗口内冻结发放确认/审批；写工具短时不可用
- [ ] 确认窗口内无计划内 ERP 写、无其他变更（PG/AP-1 等）叠加
- [ ] 审阅本 runbook + 脚本；确认回滚人可到场

### T-24h（预检）

- [ ] 跑 `--phase preflight`，保存输出（`RESULT=PASS`）
- [ ] 记录 Secret hash 前缀/mtime、容器 `StartedAt`/`RestartCount`、`.env.prod` hash 前缀
- [ ] 按 §4 备份并核对权限/hash
- [ ] 确认 ERP:22 从治理面可达（脚本 `TCP_OK=1`）
- [ ] 确认没有未完成的发放审批/进行中写任务
- [ ] 确认密码库条目可被 ERP 管理员打开（一次性链接未过期）

### T-0（执行）

- [ ] 双人到场；开始录屏/记录（不含口令）
- [ ] Step 0 preflight 复跑 PASS
- [ ] Step 1 备份复核（第二人看 `ls -l` 与 hash 前缀）
- [ ] Step 3 记录 `T_STAGE_EPOCH`，暂存文件 `STAGED_OK=1`
- [ ] Step 4 原子切换（记录 T1 epoch）
- [ ] Step 5 ERP 管理员改密（记录 T2、确认旧口令失效）
- [ ] Step 6 确认容器 `StartedAt` 未变（热加载）
- [ ] Step 7 `--phase verify --since "$T_STAGE_EPOCH"` PASS
- [ ] Step 8 旧口令失效确认（ERP 确认；如用 `--old-secret` 先确认锁定策略）
- [ ] 结束前再次确认无未授权写、无异常审计

### T+1h（观察）

- [ ] `adapter-status`（如可用）仍为 `real/oracle-db/ssh-program/pin=true`
- [ ] `docker logs` 无 `AUTH_FAILED`/`ERP_PROGRAM_FAILED` 异常峰值
- [ ] 只读工具抽测（Oracle 读）正常
- [ ] 若有写请求：确认失败为预期且已通知业务，或（经 Human 确认+审批）成功一次并核对审计

### T+1d（收尾）

- [ ] 旧口令失效证据已归档
- [ ] 备份已 `shred`，无残留副本
- [ ] 证据文件 + `docs/ops/README.md` 索引 + `post-p1-open-items.md` D-H 状态更新
- [ ] 变更单关闭；遗留项（如 8 字符限制、`.env.prod` 权限）另案登记

---

## 12. 演练与 NOT RUN 边界

| 项 | 状态 | 说明 |
|---|---|---|
| 桌面演练（步骤/角色/命令走查） | 可即时进行 | 不触碰生产 |
| 生产只读 preflight（脚本） | **可执行**（只读） | 不改任何东西；已验证脚本逻辑 |
| 生产窗口轮换 | **NOT RUN** | 需 Human 批准 + ERP 管理员排期 |
| ERP 侧无生产/预发双环境 | — | 无法做“非生产全链路演练”；只能桌面演练 + 生产窗口 |
| 真实程序写（release/issue4） | **NOT RUN** | 不属 D-H；需 Human 明确“发放/确认发放”+ 第二人审批 |
| 旧口令失效的脚本测试 | **NOT RUN** | 默认不启用（锁定风险） |
| pin 变更/ERP 换机 | **NOT RUN** | 超出本任务 |
| 8 字符截断/口令策略 | **未验证** | 待 ERP 管理员确认 |

**结论边界**：本文件是准备件；所有“执行类”步骤（改密、换 Secret、验证、回滚）均 **NOT RUN**。
脚本可安全地只读执行，但其输出在窗口前不能当作“轮换成功”证据。

---

## 13. 附录：命令速查

```bash
# 只读 preflight / verify
bash deploy/d-h-erp-ssh-rotation-check.sh --phase preflight
bash deploy/d-h-erp-ssh-rotation-check.sh --phase verify \
  --since <T_STAGE_EPOCH> --expect-secret-sha256 <12hex> \
  --expect-container-started-at '<StartedAt>'

# 只读探测旧口令（默认不启用；先确认无锁定策略）
bash deploy/d-h-erp-ssh-rotation-check.sh --phase verify \
  --old-secret /opt/eaagp/.rotation-backup/erp-ssh.json.<TS> --since <T_STAGE_EPOCH>

# 当前配置（不含口令）
docker exec deploy-governance-1 env | grep -E '^ERP_'
docker exec deploy-governance-1 sh -lc 'test -r /run/secrets/erp-ssh.json && echo readable'
docker inspect -f '{{.State.StartedAt}}|{{.RestartCount}}' deploy-governance-1

# 适配器状态（需 JWT）
curl -sS -H "authorization: Bearer <JWT>" \
  https://eaagp.lcetron.com:4433/api/v1/integrations/erp/adapter-status

# 仅在改 env 后需要（口令内容轮换不需要）
cd /opt/eaagp/deploy
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --force-recreate governance

# 审计抽查（示意；按实际只读查询方式）
#   erp_audit_event: event_type='erp.work_order.status_change' AND created_at >= '<T0>'
#   authorization_decisions: 窗口内 ERP 工具决策
```

**最后提醒**：口令只经密码库与 `read -rs` 传递；任何日志、工单、聊天、脚本、`.env.prod`、
compose、镜像层都不得出现明文；发现明文立即停止并按安全事件处理。
