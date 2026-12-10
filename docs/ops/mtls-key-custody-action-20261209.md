# mTLS 私钥驻留处置：`/opt/eaagp/deploy/mtls/` → `/opt/eaagp/secrets/mtls/`

- 日期：2026-12-09（CST，UTC+08:00）
- 主机：`EAAGP`（`10.0.6.185`），治理面 docker compose 项目 `deploy`
- 执行：Ops（`cocomao` → `sudo` root）
- 结论：**PASS**。2 个私钥 + 1 个含私钥的分发包已迁入 `700 root:root` 目录并 `600 root:root`；原目录已无任何私钥材料；`healthz=200`、容器未重启、节点心跳正常。**未轮换证书、未重启服务、未部署。**

---

## 0. 授权与边界

| 项 | 内容 |
|---|---|
| Human 授权 | 按建议处置 `/opt/eaagp/deploy/mtls/` 私钥驻留 |
| 允许动作 | **仅**权限调整与文件迁移；可更新必要引用 |
| 禁止动作 | 不轮换证书、不签发/吊销证书、不重启容器/服务、不部署、不改业务配置 |
| 实际动作 | 迁移 3 个含私钥文件；复制 4 个公钥证书；收紧 2 个目录；更新 9 个仓库脚本 + 1 个主机侧归档脚本的路径；隔离 2 份 `/tmp` 过期副本 |
| 服务影响 | **无**。迁移前后 `healthz` 均 200，`deploy-governance-1` / `deploy-caddy-1` `RestartCount=0`，`StartedAt` 未变 |

> 说明：本处置**不改变任何密钥/证书字节**（逐一 sha256 校验 MATCH），因此不构成“证书变更”。是否轮换见 §8。

---

## 1. 处置前只读盘点

采集时间：`2026-12-09T14:18:52+08:00`（`06:18:52Z`）。原始输出见 [`evidence/mtls-key-custody-20261209/pre-inventory.txt`](evidence/mtls-key-custody-20261209/pre-inventory.txt) 与 [`pre-refs.txt`](evidence/mtls-key-custody-20261209/pre-refs.txt)。

目录：`/opt/eaagp/deploy/mtls` = `drwxrwxr-x (775) cocomao:cocomao`；父目录 `/opt/eaagp/deploy` = **`777`**（见 §8 风险）。

| 文件 | 类型 | 处置前权限/属主 | sha256 | 说明 |
|---|---|---|---|---|
| `eaagp-ca.key` | **私钥**（PKCS#8, `BEGIN PRIVATE KEY`） | `600 cocomao:cocomao` | `ec4a288d…c83d87` | EAAGP Platform CA 私钥（4096-bit） |
| `node.win.1.key` | **私钥**（PKCS#8） | `600 cocomao:cocomao` | `e30ea407…6ac6bcd` | 节点 `node.win.1` 客户端私钥（2048-bit） |
| `node-win.1-mtls.tar.gz` | **含私钥归档** | `664 cocomao:cocomao` | `84260679…f52b9` | 内含 `node.win.1.key` + `.pem` + `server-ca.pem` |
| `eaagp-ca.pem` | CA 证书（自签，`CA:TRUE`） | `664 cocomao:cocomao` | `eea24673…b26ba2` | `CN=EAAGP Platform CA, O=EAAGP` |
| `node.win.1.pem` | 客户端叶证书（`CA:FALSE`） | `664 cocomao:cocomao` | `5f00218c…a5bf5` | `CN=node.win.1, O=EAAGP-Node`，issuer = EAAGP Platform CA |
| `server-ca.pem` | 公钥根 CA（`CA:TRUE`） | `664 cocomao:cocomao` | `5d550643…c13306` | DigiCert Global Root G2 |
| `root-only.pem` | 公钥根 CA（`CA:TRUE`） | `664 cocomao:cocomao` | `5254eeb6…dfc0a` | DigiCert Global Root G2（链中截取） |
| `node.win.1.csr` | CSR（公钥） | `664 cocomao:cocomao` | `ed62845d…495d90` | 无私钥 |
| `eaagp-ca.srl` | CA 序列号状态 | `664 cocomao:cocomao` | `41276aec…e64f6e` | 非机密，但属于 CA 签发状态 |
| `node.win.1.ext` | 证书扩展配置 | `664 cocomao:cocomao` | `9b44a438…b4cd59` | 非机密 |

分类口径：按 PEM 头/`openssl x509` 判定，**未打印任何私钥内容**；`grep -l 'PRIVATE KEY-----'` 只输出文件名。

---

## 2. 引用扫描

扫描范围：`/opt/eaagp`（排除 `node_modules`/`.git`/`backups`/密钥文件）、`/etc`、`/etc/cron*`、`/etc/systemd`、`crontab -l`。

| 位置 | 引用 | 是否生产运行路径 |
|---|---|---|
| `/opt/eaagp/evidence/p1-http-runtime-resolve/p1-http-runtime-resolve-matrix.sh` | 注释 ×2 + `MTLS_DIR` 默认值 | 归档探针工具（非服务） |
| `/opt/eaagp/deploy/*.sh`（仓库源） | 9 个脚本硬编码 `/opt/eaagp/deploy/mtls/...` | 手工探针/一次性脚本（非 cron/服务） |
| `/etc/caddy`、compose、systemd、cron | **无引用** | — |

关键结论：**没有任何常驻服务/容器/compose/cron 从该目录读取私钥**。Caddy 使用 `/opt/eaagp/deploy/certs/`（另一目录）；governance 容器只挂载 `/opt/eaagp/.runtime/security` 到 `/run/secrets`。`lsof +D` 在迁移前无打开句柄。

---

## 3. 处置动作

| 时间（CST） | 动作 | 结果 |
|---|---|---|
| 14:18:52 | 只读盘点 + 引用扫描 + 基线健康 | 10 文件、2 私钥、1 含私钥归档；healthz 200 ×3 |
| 14:19:23 | 创建 `/opt/eaagp/secrets`、`/opt/eaagp/secrets/mtls` | `700 root:root` |
| 14:19:2x | `mv` 3 个含私钥文件 → 新目录，`chown root:root`、`chmod 600` | sha256 全部 MATCH |
| 14:19:2x | `cp -p` 4 个公钥证书 → 新目录（原文件保留），`644 root:root` | 客户端可自包含 |
| 14:19:2x | 收紧原目录：`chown root:root`、`chmod 755`；逐个文件 `chown root:root`、`chmod 644` | 原目录仅存公钥材料 |
| 14:20:25 | 归档服务器证据；更新主机侧归档脚本默认路径 | 旧路径引用 0 |
| 14:21:49 | 发现并隔离 `/tmp` 2 份过期私钥副本 | `600 root:root`，源已移除 |
| 14:23:00 | 终态复验（权限/残留/mTLS/healthz/心跳） | 全部 PASS |

**迁移清单（精确）**

| 源 | 目标 | 处置后权限 | sha256 |
|---|---|---|---|
| `/opt/eaagp/deploy/mtls/eaagp-ca.key` | `/opt/eaagp/secrets/mtls/eaagp-ca.key` | `600 root:root` | `ec4a288d…c83d87`（MATCH） |
| `/opt/eaagp/deploy/mtls/node.win.1.key` | `/opt/eaagp/secrets/mtls/node.win.1.key` | `600 root:root` | `e30ea407…6ac6bcd`（MATCH） |
| `/opt/eaagp/deploy/mtls/node-win.1-mtls.tar.gz` | `/opt/eaagp/secrets/mtls/node-win.1-mtls.tar.gz` | `600 root:root` | `84260679…f52b9`（MATCH） |
| `eaagp-ca.pem` / `node.win.1.pem` / `root-only.pem` / `server-ca.pem` | 复制到 `/opt/eaagp/secrets/mtls/`，**原件保留** | `644 root:root` | 全部 MATCH |

未迁移：`eaagp-ca.srl`、`node.win.1.csr`、`node.win.1.ext`（均非私钥；见 §8 的 `.srl` 说明）。

---

## 4. 处置后状态

采集：`2026-12-09T14:23:00+08:00`。原始输出见 [`final-state.txt`](evidence/mtls-key-custody-20261209/final-state.txt)、[`post-inventory.txt`](evidence/mtls-key-custody-20261209/post-inventory.txt)、[`residual-scan.txt`](evidence/mtls-key-custody-20261209/residual-scan.txt)。

```
drwx------ 700 root:root /opt/eaagp/secrets
drwx------ 700 root:root /opt/eaagp/secrets/mtls
drwx------ 700 root:root /opt/eaagp/secrets/mtls/quarantine-20261209
drwxr-xr-x 755 root:root /opt/eaagp/deploy/mtls

# secrets/mtls (new custody)
600 eaagp-ca.key
600 node.win.1.key
600 node-win.1-mtls.tar.gz
644 eaagp-ca.pem
644 node.win.1.pem
644 root-only.pem
644 server-ca.pem

# deploy/mtls (public only, root-owned)
644 eaagp-ca.pem
644 eaagp-ca.srl
644 node.win.1.csr
644 node.win.1.ext
644 node.win.1.pem
644 root-only.pem
644 server-ca.pem
```

**残留校验（原目录，root 执行）**

- `find /opt/eaagp/deploy/mtls -type f -exec grep -l 'PRIVATE KEY-----'` → **空**
- `find … \( -name '*.key' -o -name '*key*.pem' -o -name '*mtls*.tar.gz' \)` → **空**
- 符号链接扫描 → **空**
- 迁移前 7 个文件的 sha256 与迁移后逐一比对 → **7/7 MATCH**（[`hash-equality.txt`](evidence/mtls-key-custody-20261209/hash-equality.txt)）

---

## 5. 引用更新

### 5.1 服务器侧（1 处，已改）

`/opt/eaagp/evidence/p1-http-runtime-resolve/p1-http-runtime-resolve-matrix.sh`

- 3 处 `/opt/eaagp/deploy/mtls` → `/opt/eaagp/secrets/mtls`
- before sha256 `44fead18…b2e2d6` → after sha256 `0d4bd0aa…980f06`；旧版备份于 `evidence/mtls-key-custody-20261209/backups/`
- 记录：[`reference-update.txt`](evidence/mtls-key-custody-20261209/reference-update.txt)
- 说明：该文件是**归档探针工具**（非服务）。更新仅改默认路径，不触及任何历史结果文件（`matrix-*.log`、`bodies-*` 未改）。

### 5.2 仓库侧（9 个脚本，已改）

| 脚本 | 变更 |
|---|---|
| `deploy/p1-http-runtime-resolve-matrix.sh` | `MTLS_DIR` 默认值 + 2 处注释 |
| `deploy/probe-artifact.sh` | `CERT` / `KEY` / `CA` |
| `deploy/probe-e02.sh` | `CERT` / `KEY` / `CA` |
| `deploy/register-dsh-resource.sh` | `CERT_B64` / `KEY_B64` / `CA_B64` |
| `deploy/run-e3-5.sh` | `CERT` / `KEY` / `CA` |
| `deploy/test-list-sessions.sh` | `CERT` / `KEY` / `CA` |
| `deploy/test-mtls-enroll.sh` | `CERT` / `KEY` / `CA` |
| `deploy/test-mtls-clean.sh` | `CERT` / `KEY` / `CA` |
| `deploy/setup-node-mtls.sh` | `OUT`（生成目录） |

未改：`deploy/check-server-ca.sh`、`deploy/extract-server-ca.sh`（只写公钥 CA 文件，不涉私钥）。**注意**：原目录现为 `root:root`，这类写操作今后需 root。

**行为变化**：私钥为 `600 root:root` 后，所有使用 `node.win.1.key` 的探针必须以 **root/sudo** 运行；以 `cocomao` 直接运行会 `Permission denied`，这是预期的收紧。

### 5.3 未改（历史记录）

`docs/P1-STABILITY-QA-验收记录-2026-11-24.md`、`docs/ops/p1-http-runtime-resolve-shadow.md`、`docs/ops/b-1-deployment-evidence-20261209.md`（D-5）等历史文档仍写旧路径，**按原样保留为当时事实记录**；当前有效路径以本文为准。

---

## 6. 运行验证（未重启）

| 项 | 处置前 | 处置后 | 判定 |
|---|---|---|---|
| `GET http://127.0.0.1:8080/healthz` | 200 ×3 | **200 ×3** | PASS |
| `deploy-governance-1` | running，restart=0 | running，`RestartCount=0`，`StartedAt=2026-12-09T06:00:42Z` 未变 | PASS |
| `deploy-caddy-1` | running，restart=0 | running，`RestartCount=0`，`StartedAt=2026-11-25T05:59:35Z` 未变 | PASS |
| `node.win.1` 心跳 | `last_seen` 新鲜（11.6 s） | `last_seen` 新鲜（**6.7 s**） | PASS |
| `runtime_instance dsh.win.1` | ready（11.9 s） | ready（**7.0 s**） | PASS |
| 心跳审计（近 10/15 min） | node/instance 各 90 次 | node/instance 各 **60 次**，全 `PERMIT` | PASS |
| **mTLS 探针（新路径私钥）** | — | `GET https://eaagp.lcetron.com:4433/healthz` → **HTTP 200 / verify=0**（`--cert/--key` 均取新路径） | PASS |

说明：mTLS 探针为**单次只读 `GET /healthz`**，使用迁移后的 `node.win.1.pem/.key` 与完整服务端链 `deploy/certs/lcetron.com.pem`，`rejectUnauthorized` 保持开启（`verify=0`），未发业务请求、无写入。见 [`mtls-probe.txt`](evidence/mtls-key-custody-20261209/mtls-probe.txt)。

---

## 7. 额外发现：`/tmp` 私钥副本（已隔离）

在按文件名 + 精确 sha256 全盘（`-xdev`）扫描时，发现 **2 份与 `node.win.1.key` 完全相同的副本**：

| 路径 | 发现时权限/属主 | 时间 | sha256 |
|---|---|---|---|
| `/tmp/tmp.4AQmzVVdnx/node.win.1.key` | `600 cocomao:cocomao`（目录 `700 cocomao`） | 2026-11-19 10:06 | `e30ea407…6ac6bcd` |
| `/tmp/tmp.4lHvGpjBsz/node.win.1.key` | `600 cocomao:cocomao`（目录 `700 cocomao`） | 2026-11-19 10:06 | `e30ea407…6ac6bcd` |

- 两个目录为 2026-11-23 的一次性任务夹具（含 JSON 响应），**无进程持有**、无进程 cmdline 引用；两份 key 自 2026-11-19 起驻留。
- 处置：**移入** `/opt/eaagp/secrets/mtls/quarantine-20261209/`（`700 root:root`，文件 `600 root:root`），源路径已 `ABSENT`；未删除/改动两个目录中的其他文件。
- 记录：[`stray-copies.txt`](evidence/mtls-key-custody-20261209/stray-copies.txt)。

> 该发现说明：在本次处置前，`node.win.1` 私钥至少存在 **3 份 cocomao 可读副本**（原目录 + 2 个 `/tmp` 夹具）。这是**既有暴露**，不是本次迁移造成的。

---

## 8. 风险、轮换判断与后续建议

### 8.1 是否需要轮换证书？

**本次处置本身：不需要轮换。** 理由：

1. 密钥/证书字节未变（sha256 全部 MATCH），无重新签发、无吊销、无 epoch 变更。
2. 常驻服务不读取该目录，迁移未造成可用性或信任链变化。
3. 新目录 `700 root:root`、私钥 `600 root:root`，`cocomao` 已无法读取。

**但以下情形应由 SEC 决定是否轮换：**

| 触发条件 | 建议 |
|---|---|
| SEC 认为 `cocomao` 账号可读私钥（2026-11-19 → 2026-12-09，约 20 天）不可接受 | 轮换 `node.win.1` 客户端证书（CA 重签；节点侧更新 `C:\eaagp\secrets` 并重注册/重载） |
| SEC 认为 `cocomao` 非可信运维账号，或主机存在不可信本地用户 | 同时评估轮换 `eaagp-ca.key`（影响该 CA 签发的全部客户端证书，需单独窗口） |
| 仅将 `cocomao` 视为可信运维、且主机仅授权人员可登录 | **无需轮换**；保留本次迁移与证据即可 |

本次**未执行任何轮换**；上述为决策建议，不构成本次交付的一部分。

### 8.2 遗留风险（未在本窗口处理）

| # | 风险 | 影响 | 建议 |
|---|---|---|---|
| R1 | `/opt/eaagp/deploy` 为 **`777`** | 任意本地用户可在该目录增删文件/重命名子目录；原 `mtls` 目录虽已 `755 root`，仍可被改名（公钥材料，非私钥） | 单独变更窗口收紧（如 `755 root:root`），需先核对部署脚本/容器构建依赖 |
| R2 | `/opt/eaagp` 属主 `cocomao`（`755`） | `cocomao` 可重命名/删除 `secrets` 顶层目录（DoS），但**不能读取** `700 root` 内的私钥 | 长期将 secrets 置于 root 专属父目录（如 `/etc/eaagp/secrets`）或改用 KMS/HSM |
| R3 | `eaagp-ca.srl` 留在原目录 | 若未来用新目录 CA 私钥签发且不指定 `-CAserial`，序列号可能从 01 重新开始 | 签发时显式 `-CAserial /opt/eaagp/deploy/mtls/eaagp-ca.srl`，或经批准后迁移该文件 |
| R4 | `deploy/certs/lcetron.com.key`（服务端 TLS 私钥）仍为 `600 cocomao` | 同类驻留问题（本窗口范围外） | 另立 custody 任务，同样迁入 `secrets/` |
| R5 | `node-win.1-mtls.tar.gz` 归档仍含私钥 | 已 `600 root`，但“归档即密钥” | 若不再需要分发，经批准后删除或改为加密归档；分发走一次性受控通道 |
| R6 | `cocomao` 属于 `docker` 组 | 等价 root（可挂载宿主文件系统） | 属主机基线问题，建议 SEC 评估 |
| R7 | 未扫描 docker 镜像层/卷内的历史私钥副本 | 可能存在构建期残留 | 需要时做镜像层扫描（本窗口 `NOT RUN`） |

---

## 9. 服务器证据与校验

服务器目录：`/opt/eaagp/evidence/mtls-key-custody-20261209/`（`700 root:root`，文件 `600 root:root`），含 `SHA256SUMS`。仓库副本：[`docs/ops/evidence/mtls-key-custody-20261209/`](evidence/mtls-key-custody-20261209/)。

| 文件 | 内容 |
|---|---|
| `pre-inventory.txt` | 处置前目录树、权限、sha256、类型、私钥文件清单、归档成员名 |
| `pre-refs.txt` | 引用扫描（路径行，无密钥内容） |
| `pre-health.txt` | 处置前 healthz ×3 + 容器状态 |
| `pre-lsof.txt` | 迁移前打开句柄（空） |
| `migration.log` | 迁移步骤 |
| `post-inventory.txt` | 处置后新旧目录树 + sha256 |
| `residual-scan.txt` | 原目录残留扫描（内容/文件名/符号链接） |
| `hash-equality.txt` | 7 个文件 pre/post sha256 比对（7/7 MATCH） |
| `mtls-probe.txt` | 新路径 mTLS `GET /healthz`（200 / verify=0） |
| `post-health.txt` | 处置后 healthz ×3 + 容器 restart/started |
| `post-heartbeat.txt` | `node` / `runtime_instance` 心跳与近 10 分钟审计计数 |
| `reference-update.txt` | 主机侧脚本 before/after sha256 |
| `stray-copies.txt` | `/tmp` 副本隔离记录 |
| `final-state.txt` | 终态权限、残留扫描、mTLS、healthz |
| `backups/` | 主机侧脚本改前副本 |

本地校验：`checked=16 mismatches=0`（按 `SHA256SUMS` 逐文件复核）。

---

## 10. 回滚

如需回退（仅在确认新路径不可用时）：

```bash
# 1) 停用引用（仓库脚本可 git revert）
git revert <this-commit>
# 2) 主机侧脚本恢复
sudo cp -p /opt/eaagp/evidence/mtls-key-custody-20261209/backups/p1-http-runtime-resolve-matrix.sh.before-20261209 \
  /opt/eaagp/evidence/p1-http-runtime-resolve/p1-http-runtime-resolve-matrix.sh
# 3) 私钥回迁（保持 600 root:root；原目录回 775 仅在不违反安全要求时）
sudo mv /opt/eaagp/secrets/mtls/eaagp-ca.key /opt/eaagp/secrets/mtls/node.win.1.key \
        /opt/eaagp/secrets/mtls/node-win.1-mtls.tar.gz /opt/eaagp/deploy/mtls/
```

回滚不需要重启服务；回滚后建议复验 §6。**注意**：回滚会把私钥重新放回 `cocomao` 可读的旧目录，仅在明确批准时执行。

---

## 11. 未执行 / NOT RUN

- 证书轮换、重签、吊销、CRL/OCSP 检查：**NOT RUN**（不在授权内）
- 服务重启/容器重建/部署：**NOT RUN**（未触发）
- 节点侧（`node.win.1`）证书路径与配置核查：**NOT RUN**（节点未登录；本次仅治理面主机）
- docker 镜像层/卷内私钥副本扫描：**NOT RUN**
- `/opt/eaagp/deploy`、`deploy/certs` 权限收紧：**NOT RUN**（超出本窗口范围，见 §8.2）
- 生产流量/业务请求验证：**NOT RUN**（仅 `healthz` 只读探针）

---

## 12. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-09 | 初版：完成 `deploy/mtls` 私钥迁移与目录收紧；更新 9 个仓库脚本 + 1 个主机脚本引用；隔离 2 份 `/tmp` 过期副本；`healthz=200`、心跳正常、mTLS 新路径 200；未轮换、未重启、未部署 |
