# NODE-RECOVERY 证据

- 节点：`node.win.1` / `dsh.win.1` / `tenant-a`
- 执行机：`DESKTOP-FM5A8SQ`（用户 `刘国良`）
- 治理面：`cocomao@10.0.6.185`，只读 SSH
- 结论：材料不齐，**没有重建 `C:\eaagp`，没有启动 node-agent/resident，没有改计划任务，没有改治理面**。
- 盘点窗口：2026-12-05T07:59:30Z 至 2026-12-05T08:07:43Z

实验室配置与实验室 CA 只作识别，不进入生产链路。下文不记录令牌、私钥或 API key 的内容。

## 1. 材料盘点

### 1.1 仓库约定

| 项 | 位置 | 结论 |
|---|---|---|
| 非密配置样例 | `node-agent/config.env.example` | `production` 强制 HTTPS、客户端证书/私钥/CA、发布验签 |
| 监督配置样例 | `node-agent/resident.env.example` | 生产路径 `C:\eaagp\secrets\resident.env`，由 `RESIDENT_CONFIG` 指向 |
| 密钥卫生 | `docs/ops/node-token-hygiene.md`、任务卡 0004 | 密钥不放在 `C:\eaagp\node-agent` |
| RIT | `node-agent/rit.mjs`，`docs/ops/p1-19-node-rit-client.md` | 用已 enrolled 的 mTLS 向 `/api/v1/runtime/identity/token` 换票；签发私钥留在治理面 |
| runtimePatch | `node-agent/README.md` | 签名 Artifact 与安全覆盖之后追加 MCP 行；token 只进子进程环境 |
| 资源身份 | `node-agent/session-protocol.mjs` `loadOrCreateResourceIdentity` | 缺文件时**会生成新的** Ed25519 私钥。复证路径在设置了 `SESSION_RESOURCE_ID` 时调用它 |
| 启动方式 | `node-agent/install-resident-task.cmd` | 任务名 `MfgDshNodeAgentResident`，当前用户 ONLOGON / LIMITED |
| 历史生产形态 | `docs/ops/post-p1-execution-evidence.md` 0008 | 曾成功为 SYSTEM + AtStartup，`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env` |
| 节点包 | 本仓库 `node-agent/package.json` | `1.0.0-p1-24`。`E:\work\deepseek harness\deploy\dist\eaagp-node-pkg-1.0.0-p1-24.zip` 存在（205653 字节，2026-11-30） |

`deploy/setup-node-mtls.sh` 会**新生成** `node.win.1.key`。本次未运行，也不能用来冒充已注册身份。

### 1.2 本机

2026-12-05T07:59:30Z：

| 检查 | 结果 |
|---|---|
| `C:\eaagp` 及 `secrets` / `node-agent` / `artifacts` / `backups` / `runtime` | 不存在 |
| `C:\mfg`、`D:\eaagp`、`E:\eaagp`、`D:\node-agent` | 不存在 |
| `C:\Program Files\DeepSeek Harness` | 不存在 |
| DSH CLI | 存在：`C:\Users\刘国良\AppData\Local\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd` |
| Node | `C:\Program Files\nodejs\node.exe` 存在 |
| 进程 | 无命令行含 `node-agent.mjs` 或 `resident.mjs` 的进程。08:05Z 复查仍无 |
| `RESIDENT_CONFIG`、`NODE_ID`、`CONTROL_PLANE`、mTLS 文件变量、`ENROLLMENT_TOKEN` | Process / User / Machine 均未设置 |
| 证书存储中主题或颁发者含 eaagp / node.win / lcetron 的项 | 无 |
| 本机到 `10.0.6.185:4433` 的 TCP | 无。仅有一条到该主机 22 端口的 SSH |

计划任务（唯一名称命中）：

| 字段 | 值 |
|---|---|
| 名称 | `MfgDshNodeAgentResident` |
| 状态 | Ready，Enabled |
| 主体 | `刘国良`，Limited，Interactive |
| 触发 | LogonTrigger |
| 动作 | `C:\Program Files\nodejs\node.exe "E:\work\deepseek harness\node-agent\resident.mjs"` |
| 上次运行 | 2026-12-01T11:30:25Z，结果 267014（任务被终止） |
| 时限 | PT72H |
| 日志 | `E:\work\deepseek harness\.runtime\logs\node-agent-resident.out.log` / `.err.log` 最后写入 2026-12-04 19:30（本地） |

该任务指向的配置是实验室节点，不是生产：

| 键 | `E:\work\deepseek harness\node-agent\config.env` 与 `resident.env` |
|---|---|
| `CONTROL_PLANE` | `http://localhost:3000` |
| `NODE_ID` / `INSTANCE_ID` | `node-dsh-02` |
| mTLS | 无 |
| 监督状态文件 | `nodeId=node-dsh-02`，`updatedAt=2026-12-02T04:23:55.849Z` |

`config.env` 里有一段 enrollment token（未读取、未复制）。错误日志尾部是对 localhost 控制面超时，与 `node.win.1` 无关。

`C:\Users\刘国良\.dsh\mobile-access\tls\` 下有另一套 CA（`ca.pem` / `ca-key.pem` / server cert）。这是 **LAB** 移动访问材料，未使用。

用户级 `DEEPSEEK_API_KEY` 已设置（长度 35）。未读取，也不能据此认定它就是生产 resident 的模型密钥。

本机与 `E:\work\deepseek harness\node-agent\artifacts` 下没有 `resource-key.ed25519.pkcs8`。全用户目录的宽搜索已停止，没有发现生产资源私钥。

### 1.3 治理主机上的生产身份（只读，未复制）

`/opt/eaagp/deploy/mtls/`（属主 cocomao，2026-11-19 10:06–10:09）：

| 文件 | 模式 | 本窗口 |
|---|---|---|
| `node.win.1.pem` | 0664，可读 | 只取了主题、颁发者、有效期、SHA-256 指纹 |
| `node.win.1.key` | 0600，cocomao 可读 | **未读取、未复制** |
| `server-ca.pem` | 0664，可读 | 未展示内容 |
| `eaagp-ca.pem` | 0664 | 客户端证书的签发 CA 公钥 |
| `eaagp-ca.key` | 0600，cocomao 可读 | 平台 CA **私钥**。不得装到节点。未读取、未复制 |
| `node-win.1-mtls.tar.gz` | 0664 | 未解包 |
| `/tmp/node-win.1-mtls.tar.gz` | 可读 | 未解包 |

客户端证书公开字段：

```
subject = CN=node.win.1, O=EAAGP-Node
issuer  = CN=EAAGP Platform CA, O=EAAGP
notBefore = Nov 19 02:06:51 2026 GMT
notAfter  = Nov 16 02:06:51 2036 GMT
sha256 Fingerprint = C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A
```

该指纹与 `node.certificate_fingerprint` **逐字相同**，也与 2026-11-24 维护记录里的 `C3:2B:…` 一致。这是已注册的生产客户端证书，不是本次新签的证书。

`/opt/eaagp`、`/home/cocomao`、`/tmp` 下没有文件名 `resource-key*`、`*d21428fa*` 或 `resident.env`。

RIT 签发私钥属于治理面。节点不需要它。本次未查找、未导出。

Enrollment：行状态已是 `enrolled`。已 enrolled 的重启走 mTLS，不需要新的 enrollment token。本次未签发令牌。

### 1.4 治理面只读快照

镜像：`sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`（`deploy-governance-1`）。`http://127.0.0.1:8080/healthz` 返回 200。容器与宿主机上都没有 node-agent / resident 进程。

2026-12-05T08:03:53Z，`node` 行仍是任务单里的停滞点：

| 列 | 值 |
|---|---|
| id | `node.win.1` |
| tenant | `tenant-a` |
| status | `registered` |
| enrollment_status | `enrolled` |
| last_seen | `2026-12-05 05:09:48.907491+00` |
| certificate_fingerprint | 与 §1.3 指纹相同 |

随后出现**一次**不是本任务发出的请求突发（治理日志 `remoteAddress=172.18.0.5`，即 Caddy 容器；Caddy 本身无访问日志，conntrack 不可读，真实客户端 IP 未拿到）。本机当时没有到 4433 的连接。

2026-12-05T08:04:27Z 审计（无 token 字段；details 只有 jti/scope/exp/resource/audience/nodeId）：

| occurred_at | action | outcome | reason |
|---|---|---|---|
| 08:04:27.544Z | `runtime.identity.issue` | PERMIT | `RUNTIME_IDENTITY_ISSUED` |
| 08:04:27.694Z / .740Z | `runtime.node.heartbeat` | PERMIT | `HEARTBEAT_ACCEPTED` |
| 08:04:27.716Z / .759Z | `runtime.instance.heartbeat` | PERMIT | `HEARTBEAT_ACCEPTED` |

这次签发的公开声明：

| 字段 | 值 |
|---|---|
| scope | `qms.tool.invoke`, `mkt.session.read` |
| audience | `eaagp-gateway` |
| resourceId | `dshres.tenant-a.node.win.1.dsh.win.1` |
| nodeId | `node.win.1` |
| exp | `1796459667` = 2026-12-05T08:34:27Z（签发时刻起 1800 秒） |

更早的同类签发：04:49:47Z（exp 05:19:47Z）、05:49:51Z（exp 06:19:51Z）。scope 相同。

08:07:43Z 复查：`last_seen` 仍是 `2026-12-05 08:04:27.739236+00`，年龄 3 分 16 秒。心跳**没有**按 15 秒间隔继续更新。不能把这一次突发写成节点已恢复。

实例与资源（08:04Z 查询）：

| 对象 | 状态 |
|---|---|
| `dsh.win.1` | `ready`，`accept_new_tasks=true`，`runtime_version=0.2.2-rc.1`，`last_heartbeat=2026-12-05 08:04:27.757413+00` |
| desired | `desired_release_id` 为空，因此 drift 表达式为 false |
| observed | artifact `ba.1795746714004`，digest `sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c` |
| `flt_dsh_resource` `dshres.tenant-a.node.win.1.dsh.win.1` | `VALID`，`node_key_id=key.d21428fa20f92e7c`，`attested_at=2026-12-05 04:49:47.365+00`，`attestation_expires_at=2026-12-05 16:49:47.365+00` |

## 2. 缺口（等待 owner）

未启动，因为下面两项同时缺，强行启动会要么顶替实验室配置，要么换掉仍在有效期内的资源密钥。

1. **资源私钥** `key.d21428fa20f92e7c`，历史路径 `C:\eaagp\artifacts\dsh.win.1\resource-key.ed25519.pkcs8`。本机和治理主机上述目录都没有。没有它就不能设置 `SESSION_RESOURCE_ID` 后启动：`loadOrCreateResourceIdentity` 会写出新私钥，下一次复证与登记公钥不一致。修复登记需要改治理面数据库，本次禁止。
2. **书面确认**：可以把 `/opt/eaagp/deploy/mtls/node.win.1.pem`、`node.win.1.key`、`server-ca.pem` 装到 `C:\eaagp\secrets\`。指纹已经对上。不要复制 `eaagp-ca.key`。
3. 生产 `resident.env` 备份（若还有）：至少核对 `DEEPSEEK_API_KEY`、`QMS_MCP_ENABLED`、`SESSION_PROTOCOL_ENABLED`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE`。用户环境里的模型 key 未验证。
4. 08:04:27Z 突发的来源。在来源未明之前，不要再起第二个使用同一客户端证书的进程。
5. 若生产任务要恢复为 SYSTEM + AtStartup：现有同名任务是实验室 ONLOGON，改它需要管理员，并且要先导出 XML。本次未改。

不需要新的 enrollment token，也不需要把 RIT 签发私钥放到节点上。

## 3. 恢复步骤（未执行）

材料到齐之后，按这个顺序做。每一步失败就停，不要改治理面来迁就新密钥。

1. 导出并保留现有计划任务 XML，确认没有别的 `node.win.1` 进程。
2. 建目录：`C:\eaagp\node-agent`、`C:\eaagp\bundles`、`C:\eaagp\secrets`、`C:\eaagp\artifacts\dsh.win.1`、`C:\eaagp\runtime`、`C:\eaagp\backups`。`secrets` 与资源私钥 ACL 收紧到管理员、SYSTEM 和节点账号。
3. 只复制三个身份文件到 `C:\eaagp\secrets\`：`node.win.1.pem`、`node.win.1.key`、`server-ca.pem`。把 owner 提供的资源私钥放到 `C:\eaagp\artifacts\dsh.win.1\resource-key.ed25519.pkcs8`，启动前用公钥算出的 keyId 必须仍是 `key.d21428fa20f92e7c`。
4. 用仓库节点包 `1.0.0-p1-24` 填充 `node-agent` 与 `bundles`。不要复制 `E:\work\deepseek harness\node-agent\config.env` 或 `resident.env`。
5. `config.env` 只放非密项。`resident.env` 放在 `C:\eaagp\secrets\resident.env`。生产值：

```
DEPLOYMENT_ENV=production
CONTROL_PLANE=https://eaagp.lcetron.com:4433
NODE_ID=node.win.1
INSTANCE_ID=dsh.win.1
TENANT_ID=tenant-a
MTLS_CLIENT_CERT_FILE=C:\eaagp\secrets\node.win.1.pem
MTLS_CLIENT_KEY_FILE=C:\eaagp\secrets\node.win.1.key
MTLS_CA_FILE=C:\eaagp\secrets\server-ca.pem
REQUIRE_RELEASE_SIGNATURE=true
DSH_CLI=C:\Users\刘国良\AppData\Local\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd
DSH_RUNTIME_VERSION=0.2.2-rc.1
DSH_BUNDLE_ROOT=C:\eaagp\bundles
DSH_CWD=C:\eaagp\node-agent
ARTIFACT_ROOT=C:\eaagp\artifacts
SESSION_RESOURCE_ID=dshres.tenant-a.node.win.1.dsh.win.1
SESSION_TENANT_ID=tenant-a
RUNTIME_IDENTITY_ENABLED=true
RIT_SCOPES=qms.tool.invoke,mkt.session.read
RIT_RESOURCE_ID=dshres.tenant-a.node.win.1.dsh.win.1
RIT_TTL_SECONDS=1800
RIT_LEGACY_FALLBACK=false
QMS_MCP_ENABLED=true
ERP_MCP_ENABLED=false
HEARTBEAT_MS=15000
RESIDENT_LOG_DIR=C:\eaagp\runtime
```

   文件用 UTF-8 无 BOM。不要写入 enrollment token。`QMS_MCP_ENABLED` 若与 owner 的备份冲突，以备份为准。
6. 先手动启动，不改计划任务：`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`，在 `C:\eaagp\node-agent` 执行 `node resident.mjs`。日志里应出现 RIT ready，且不能印出 token。
7. 连续两个心跳间隔后做只读验证（§4 的查询）。通过后，再单独决定计划任务：优先沿用已验证过的 SYSTEM / AtStartup；若暂时没有管理员，用现有 ONLOGON 约定另建任务，不要覆盖仍指向 `node-dsh-02` 的那个任务。改任务前导出 XML 到 `C:\eaagp\backups`。
8. 启动失败：停进程，保留 `C:\eaagp\backups` 与日志。不要运行 `setup-node-mtls.sh`，不要更新 `flt_dsh_resource`。

## 4. 验证输出

本任务没有启动进程，所以没有 supervisor/agent 的新日志，也没有新的、可持续的心跳。

只读查询在 2026-12-05T08:07:43Z 的结果：

- `node.win.1.last_seen` = `2026-12-05 08:04:27.739236+00`，之后 3 分钟没有更新。
- 08:04:27Z 有 `HEARTBEAT_ACCEPTED` 与 `runtime.identity.issue` PERMIT；scope 含 `qms.tool.invoke`；exp 在 1800 秒 TTL 内。这不是本任务写入的，且没有后续心跳。
- `accept_new_tasks=true`。`desired_release_id` 为空，drift 为 false。
- 资源 attestation 仍 VALID 至 2026-12-05 16:49:47Z，keyId 仍是 `key.d21428fa20f92e7c`。

## 5. 时间线

| UTC | 事件 |
|---|---|
| 2026-12-05 05:09:48 | 任务单记录的最后心跳。08:03:53Z 复查时仍是这一行 |
| 2026-12-05 07:59:30 | 本机无 `C:\eaagp`、无 node-agent 进程；计划任务指向实验室 `node-dsh-02` |
| 2026-12-05 08:01:53 | 读到治理主机上的生产客户端证书指纹，与数据库一致。未复制密钥 |
| 2026-12-05 08:04:27 | 未知客户端经 Caddy 打出一轮 RIT 与心跳。本机无 4433 连接 |
| 2026-12-05 08:05 | 复查本机仍无 node-agent，`C:\eaagp` 仍不存在 |
| 2026-12-05 08:07:43 | `last_seen` 停在 08:04:27Z。判定未恢复，停止在方案 |
