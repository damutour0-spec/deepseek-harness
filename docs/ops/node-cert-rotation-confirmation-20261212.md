# node.win.1 客户端证书轮换执行确认（Owner 批准提前 / IN PROGRESS）

- 窗口 ID：**`CERT-ROT-20261211-01`**（2026-12-12 窗口的 `CERT-ROT-20261212-01` **作废**，不再使用；证据目录/理由字段/reason 一律用新 ID）
- 窗口：**2026-12-11（周五）现在起 CST**（本记录建立时 `2026-12-11T20:08Z+08`；目标在 **≤90 分钟**内完成，超出即按条件 1 停止/回滚）
- 批准日期：2026-12-11（CST）；**Owner 决定：B —— 提前到现在执行**（原计划窗口 2026-12-12 14:00–15:30 CST 取消）
- 批准人：**Human / Owner（EAAGP 决策人）**
- 执行 / 见证：**刘国良**（节点 Ops，管理员 PowerShell）、**黄国庆**（见证人）
- 状态：**`IN PROGRESS — CONDITIONAL / NOT SIGNED`**（G0 已做治理面只读预检；**节点侧未完成**：心跳已停、CSR 未到；**未签发、未切换、未替换、未重启、未 bump、未销毁**）
- 适用对象：**仅 `node.win.1` 的客户端叶证书**（同一 `EAAGP Platform CA`）；不换 CA、不动其他节点
- 批准条件：**原 9 项全部保留**（§2），仅第 1 项的“窗口时点”经 Owner 书面批准提前；第 2–9 项**逐字不变**
- 文件名说明：本文件沿用历史文件名 `...confirmation-20261212.md`；**窗口与窗口 ID 以本页为准**
- 配套方案 / 一页卡：`docs/ops/node-cert-rotation-plan.md`、`docs/ops/node-cert-rotation-card.md`（同分支 `docs/d-h-erp-ssh-rotation-runbook`；一页卡内 `$WINDOW` 已同步为 `CERT-ROT-20261211-01`）

> **一句话：Owner 选 B，把 `node.win.1` 叶证书轮换窗口提前到 2026-12-11 现在（CST）执行；9 项条件全部保留，只有“窗口时点”被批准提前。当前状态 IN PROGRESS：治理面 G0 只读预检已完成（发现节点心跳自 18:29 CST 起已停，G0“节点在线”不成立 → 待节点侧恢复），节点侧尚未生成/送达 CSR，**未签发、未切换、未 bump、未改 env/DB**。**

---

## 1. 本次变更摘要（相对 2026-12-11 原确认单）

| 项 | 原记录 | 现在 |
|---|---|---|
| 窗口 | 2026-12-12（周六）14:00–15:30 CST | **2026-12-11 现在（CST）** |
| 窗口 ID | `CERT-ROT-20261212-01` | **`CERT-ROT-20261211-01`**（旧 ID 作废） |
| 决定 | Human 有条件批准 9 项 | **Owner 决定 B：提前执行**；9 项条件**保留**，仅窗口时点变更 |
| 状态 | `APPROVED — CONDITIONAL / NOT EXECUTED` | **`IN PROGRESS — CONDITIONAL / NOT SIGNED`** |
| 治理面 | 未动 | **G0 只读预检已做**（§3，仅读；无写入/无重启） |
| 节点侧 | 未动 | 刘国良现场生成新 key+CSR（进行中）；**心跳/CSR 未就绪前不签发** |

- 变更依据：Human 直接指令（2026-12-11 晚，CST），窗口提前不改变范围/红线/9 项条件。
- **不替节点操作**：节点侧每一步由刘国良（管理员 PowerShell）+ 黄国庆（见证）执行；本记录只提供顺序、命令与判定，不代签、不远程操作节点、不生成/读取节点私钥。
- 原方案 §0.0.3 的 6 项前置与本确认单 9 项条件并存，**以更严者为准**。

---

## 2. Owner 有条件批准的 9 项（全部保留；仅第 1 项窗口时点被批准提前）

> 共 **9 项**；第 1 项的时间被 Owner 决定 B 正式提前（不是执行方自行改期），第 2–9 项**不变**。9 项之外未授权。

| # | 批准条件 | 窗口必须留下的证据 / 判定 |
|---|---|---|
| **1** | **窗口 = 2026-12-11 现在（CST）**，目标 ≤90 分钟；不得自行延长/再次改期（再改期须重新取得 Owner 书面批准）；超时按当前状态停止/回滚，不以“再做一步”收尾。~~原定 2026-12-12 14:00–15:30 CST~~（Owner 决定 B 提前） | 本记录（E0）+ `T_STOP`/`T_REGISTER`/`T_START`/窗口关闭时间；超过 90 分钟未完成 → 停止/回滚 |
| **2** | **执行人/见证人：刘国良、黄国庆**；节点侧双人同时在场；Agent 不代签；签名须本人完成 | 签署表（§7）姓名/时间/结论；CA key、token、指纹切换、旧 key 销毁、RIT 撤销五个双人点均有第二人见证记录 |
| **3** | **仅轮换 `node.win.1` 的客户端叶证书，且同一 `EAAGP Platform CA`**；CN/SAN 保持 `node.win.1`；**治理面/Caddy 不重启、不部署**；不生成/读取 CA 私钥；不换服务端证书、不动其他节点；不改 policy/env/compose/migration | 新证书 subject/issuer/SAN/serial/fingerprint；CA 证书 sha256 不变；`docker ps/inspect` 的 restart 仍 0；无 `git`/env/compose/policy/migration 变更；未操作 CA 私钥（仅 root 签发时读取） |
| **4** | **RIT bump 1→2**：预先批准 `POST /api/v1/runtime/identity/revoke`（`nodeId=node.win.1`、`tenantId=tenant-a`、reason 含窗口 ID），使 `revocation_epoch 1→2`；并验证**旧 RIT 失效、新 RIT 可用、影响可控** | 响应 `revocationEpoch=2` / `revoked=true`；审计 `runtime.identity.revoke` / `RUNTIME_IDENTITY_NODE_REVOKED`；旧 RIT 请求 → **401 `RUNTIME_IDENTITY_EPOCH_STALE`**（若无法安全保留旧 token 复放，须注明方法局限，不得写成已验证）；新 RIT 签发 `PERMIT/RUNTIME_IDENTITY_ISSUED`、epoch=2、scope 含 `qms.tool.invoke,mkt.session.read`、audience `eaagp-gateway`；心跳恢复且无 >2 分钟断档 |
| **5** | **旧证书失效的双证据**：开窗前旧证书基线 **`200`**（且未 CA 吊销）；切换后旧证书必须 **`401 node_certificate_not_enrolled`**；新证书 `200` | 旧证书基线 `GET /api/v1/nodes?tenantId=tenant-a` → 200/TLS authorized；切换后同一旧证书 → 401 且 body/错误码为 `node_certificate_not_enrolled`；新证书 → 200；DB `certificate_fingerprint` = 新指纹；旧 serial/指纹已记录 |
| **6** | **接受 `CRL NOT AVAILABLE`**：本窗口**不做 CA 级吊销**，也不宣称已吊销；只实现运行期失效（DB 指纹切换） | `crl-status.txt` 写明 `CRL_NOT_AVAILABLE: platform CA has no openssl ca database; governance/Caddy do not consume CRL/OCSP`；旧证书标记 `RETIRED / runtime-revoked; CA-CRL NOT AVAILABLE`；证据/汇报不得出现“已吊销”“CRL 已发布”“OCSP 通过” |
| **7** | **旧私钥先加密隔离 ≥24h，QA/SEC 复核签署后才销毁**；24h 内保留 R2 回滚能力；销毁节点侧与治理面副本；不得把“删除”写成“不可恢复” | 加密隔离位置/方式（AES-256 或等效）、密文哈希、密钥/口令与密文分离保管记录；≥24h 稳定性证据；QA/SEC 复核签署；销毁时间/路径/权限/操作人/见证人；实际销毁方法及局限；无 key 内容入证据 |
| **8** | **证据封存**：治理面证据目录 `700 root:root`（文件 `600`）；节点证据仅 `Administrators` + `SYSTEM`；生成 `SHA256SUMS`；**Ops + QA 签署**；私钥/token/`resident.env` 全文/完整 Authorization 日志不入证据、不入聊天 | 两侧目录 ACL/属主；`SHA256SUMS`/`SHA256SUMS.txt`；Ops 与 QA 具名签署（§7）；证据清单（E0–E14）逐项可核；无敏感材料 |
| **9** | **边界与停止**：①**不含 CA 迁移**（同一 CA、不换 CA、不生成/读取 CA 私钥用于迁移）；②**不含 PEP**（不改 `AUTHZ_PEP_MODE`、不改 PEP/路由策略）；③**不含 MARKET**（不改 `MARKET_*`、不开/关市场开关）；④**不构成 AC7/AC8 判定、不构成生产准入、不关闭 B-1 之外的任何门禁**；⑤**异常立即停** | 窗口前后 env/compose/policy/`MARKET_*`/`AUTHZ_PEP_MODE` 快照一致；AC7/AC8/准入仍为 `NOT RUN`/`NOT ADMITTED`；出现任一异常 → 立即停止并按 R1/R2 处置，不跳过验证 |

### 2.1 第 4 项（RIT bump）的准确含义（不变）

- 这是**节点级 RIT 撤销**：`node.revocation_epoch` 从 `1` 增到 `2`，该节点此前签发的全部 RIT 因 epoch 落后立即失效（认证层 `401 RUNTIME_IDENTITY_EPOCH_STALE`），不是“轮换 RIT 签名密钥”，也不是撤销会话/Grant/证书。
- **影响**：节点旧 RIT 立即不可用；resident 重启后必须以新证书换取 epoch=2 的 RIT；换取成功前心跳/gateway/MCP 可能短暂 `401`。生产 RIT TTL 1800s、最大 3600s；若未执行或失败，旧 RIT 在 TTL 内仍可能有效，必须在证据中登记该残余风险，**不得写成已撤销**。

---

## 3. G0 治理面只读预检（`CERT-ROT-20261211-01`，本次实测）

- 采集：**2026-12-11T12:08–12:11Z**（20:08–20:11 CST），`ssh cocomao@10.0.6.185`（`~/.ssh/eaagp_deploy`）。
- 方式：`curl GET`、`docker ps/inspect`、`docker exec psql SELECT`、`printenv`、`openssl x509`（公钥侧）、`sha256sum`、`stat`。
- **边界：全部只读。未写入任何文件/DB/容器，未重启、未部署、未改 env/policy/compose，未读取任何私钥内容（CA key 目录 `700 root:root`，`cocomao` 无权限）。**

| # | 检查项 | 实测值 | 判定 |
|---|---|---|---|
| 1 | 节点在线（心跳） | `node.last_seen=2026-12-11T10:29:08.624049Z`、`runtime_instance.last_heartbeat=10:29:08.639432Z`；最后一次心跳审计 `10:29:08.641Z`；截至预检时 **age ≈ 1h41m** | **FAIL（STALE）** — 节点自 **18:29 CST** 起停止心跳；治理面无报错（静默停止） |
| 2 | 节点包 `p1-25-b1` | 治理面无该字段；上次证据 `1.0.0-p1-25-b1`（[B-1 部署证据](b-1-deployment-evidence-20261210b.md) N1/N5） | **NOT VERIFIED（本轮）** — 待节点 P0 现场复核 |
| 3 | `/nodes` 路由 | 需节点证书 mTLS，治理面不持节点私钥；最近 30 分钟 `mkt.session.*` 决策 **0** | **NOT RUN** — 待节点 P0 现场 |
| 4 | 证书指纹（DB） | `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A`（95 字符）；与 `/opt/eaagp/deploy/mtls/node.win.1.pem` 的 `openssl x509 -fingerprint -sha256` **逐字符一致** | **PASS** |
| 5 | `revocation_epoch` | `1` | **PASS** |
| 6 | health | `GET http://127.0.0.1:8080/healthz` → **200** | **PASS** |
| 7 | policy target | 总数 **2**、deny **0**；目标行 `id=18` 恰 1 行（`node.win.1 / market-session:* / mkt.session.read / NULL / allow`）；基线 `id=13` 未动 | **PASS**（`policy target=1`） |
| 8 | `AUTHZ_PEP_MODE` | 容器内 `printenv` → `<unset>`；`RUNTIME_IDENTITY_MODE=enforce` | **PASS** |
| 9 | 旧证书基线 `200` | 未测（须在节点本机用旧 cert/key 发 `GET`） | **NOT RUN — 待节点侧** |
| 10 | 容器运行态 | `deploy-governance-1` running / restart **0**（started `2026-12-10T06:54:42Z`）；`deploy-caddy-1` running / restart **0**；`deploy-postgres-1` up / healthy | **PASS** |
| 11 | 无漂移基线 | `.env.prod` sha256=`b64e2353e3f4fd8842bb50e6e006ae16f3c010ab00ead2436e87297e9eefb688`；实际 compose=`/opt/eaagp/deploy/docker-compose.prod.yml` sha256=`e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38`（均与 B-1 基线逐字节一致）；migrations **70** | **PASS（无漂移）** |
| 12 | CA 与序列号（公钥侧） | `deploy/mtls/eaagp-ca.pem` 与 `deploy/certs/eaagp-ca.pem` 同 sha256 `eea246733955a63b2391d617e06f15c7db1b2b98689f3415b0bf759f33b26ba2`、fp `02:C7:4D:BB:0C:19:65:F9:D9:7E:50:9C:CB:6E:F9:AA:EF:0B:B2:85:DF:3E:DF:44:7B:C1:84:41:FD:FD:01:60`；`eaagp-ca.srl` 当前值 `44D07972E67AB28A2ED020F287A63656F28B7064`（= 旧证书 serial） | **PASS**（签发后 serial 必须严格递增） |

### 3.1 G0 结论

- **治理面侧 10/12 项 PASS，2 项属节点侧（#2/#3）本轮无法在治理面取证，1 项明确 FAIL（#1 节点心跳）。**
- **G0 判定：`CONDITIONAL（未通过）`** —— 条件 1 的“节点在线/心跳新鲜”不成立，**开窗前必须由节点侧恢复 resident 并确认心跳 ≤30s**；否则按 §5 停止（S0），不进入签发/切换。
- 心跳停止时间与最近一次成功路由决策（`10:29:11.195Z`）一致，治理面侧无 401/5xx/异常日志，**原因在节点侧（resident 任务被停/机器重启/离线三者之一），须刘国良现场确认并记录**；本记录不臆测原因。
- 另：`p1-25-b1`、`/nodes` 路由、旧证书基线 `200` 三项**不在本轮治理面取证范围**，必须在节点 P0（§4 步骤 1）取得。

---

## 4. 治理面 CA 签发命令（就绪，等节点 CSR；**必须 root 执行**）

> **前置：CSR 到位后才执行**。执行人：治理面 root（Human/授权管理员）。**本会话无 sudo 口令**（`sudo -n` 全部拒绝），因此签发由人类操作员执行；执行完把 §4.3 输出回传，我负责校验并登记证据。
> 红线：**不打印/不复制 CA 私钥内容**；不 `cat` key；不改 Caddy/trust_pool；不改 policy/env/compose；不动其他证书。

### 4.1 路径与前置（已只读核实）

| 项 | 值 |
|---|---|
| CA 证书 | `/opt/eaagp/secrets/mtls/eaagp-ca.pem`（sha256 `eea2467…26ba2`） |
| CA 私钥 | `/opt/eaagp/secrets/mtls/eaagp-ca.key`（`600 root:root`，目录 `700 root:root`） |
| 序列号文件 | `/opt/eaagp/deploy/mtls/eaagp-ca.srl`（当前 `44D07972E67AB28A2ED020F287A63656F28B7064`，**签发前先备份**） |
| 扩展文件 | `/opt/eaagp/deploy/mtls/node.win.1.ext`（`CA:FALSE` / `digitalSignature,keyEncipherment` / `clientAuth` / `SAN=DNS:node.win.1,IP:0.0.0.0`）——**已核实内容，与本窗口一致** |
| openssl | `OpenSSL 3.0.13 30 Jan 2024`（`/usr/bin/openssl`，`cocomao` 可用；`sudo` 下同样版本） |
| CSR 预期位置 | `/opt/eaagp/evidence/CERT-ROT-20261211-01/new/node.win.1.new.csr`（受控通道送入） |
| 证据目录 | `/opt/eaagp/evidence/CERT-ROT-20261211-01/{new,from-node,post}`，`700 root:root` |

### 4.2 命令（root 会话，逐段执行）

```bash
# 0) root 会话（口令只经人工输入/密码库注入，不写命令行、不入 history）
sudo -i
W=CERT-ROT-20261211-01; GW=/opt/eaagp/evidence/$W
umask 077
install -d -m 700 -o root -g root "$GW" "$GW/new" "$GW/from-node" "$GW/post"

# 1) 送入 CSR（受控通道，只传 .csr；建议先在节点算 sha256 并对齐）
#    例：scp node.win.1.new.csr cocomao@10.0.6.185:/tmp/ && sudo mv /tmp/node.win.1.new.csr "$GW/new/"
openssl req -in "$GW/new/node.win.1.new.csr" -noout -verify -subject -text | grep -E 'verify|Subject:|DNS:|Public-Key' | tee "$GW/post/csr-check.txt"

# 2) 备份 CA 序列号（签发前后对比，证明仅本窗口推进 1）
cp -p /opt/eaagp/deploy/mtls/eaagp-ca.srl "$GW/eaagp-ca.srl.before"
sha256sum /opt/eaagp/deploy/mtls/eaagp-ca.srl | tee "$GW/post/srl-before.sha256"

# 3) 签发（同一 EAAGP Platform CA、显式 -CAserial、显式 -extfile；不读/不打印 CA key 内容）
openssl x509 -req -in "$GW/new/node.win.1.new.csr" \
  -CA /opt/eaagp/secrets/mtls/eaagp-ca.pem \
  -CAkey /opt/eaagp/secrets/mtls/eaagp-ca.key \
  -CAserial /opt/eaagp/deploy/mtls/eaagp-ca.srl \
  -days 365 -sha256 \
  -extfile /opt/eaagp/deploy/mtls/node.win.1.ext \
  -out "$GW/new/node.win.1.new.pem" 2>&1 | tee "$GW/post/sign.txt"

# 4) 校验（链、序列号递进、指纹、EKU、SAN、有效期）
openssl verify -CAfile /opt/eaagp/secrets/mtls/eaagp-ca.pem "$GW/new/node.win.1.new.pem" | tee "$GW/post/verify.txt"
openssl x509 -in "$GW/new/node.win.1.new.pem" -noout \
  -subject -issuer -serial -dates -fingerprint -sha256 \
  -ext basicConstraints -ext keyUsage -ext extendedKeyUsage -ext subjectAltName | tee "$GW/post/new-cert.txt"
echo "SRL_AFTER=$(cat /opt/eaagp/deploy/mtls/eaagp-ca.srl)" | tee "$GW/post/srl-after.txt"

# 5) 交付节点（只回传 .pem + 哈希；权限 644 仅本窗口证据目录）
sha256sum "$GW/new/node.win.1.new.pem" "$GW/new/node.win.1.new.csr" | tee "$GW/new.sha256"
chmod 644 "$GW/new/node.win.1.new.pem" "$GW/new/node.win.1.new.csr"
```

### 4.3 签发判定（全部满足才可交付节点；任一不符 → S2，不发证）

- `openssl req -verify` = `verify OK`；CSR `Subject: CN = node.win.1, O = EAAGP-Node`。
- `openssl verify` = `OK`；`Issuer = CN = EAAGP Platform CA, O = EAAGP`。
- **新 serial ≠ 旧 serial `44:D0:79:72:E6:7A:B2:8A:2E:D0:20:F2:87:A6:36:56:F2:8B:70:64`，且严格大于**（`eaagp-ca.srl` 同步前进）。
- 新指纹 ≠ `C3:2B:…:CE:6A`；`basicConstraints = CA:FALSE`；`extendedKeyUsage = TLS Web Client Authentication`；`SAN = DNS:node.win.1, IP Address:0.0.0.0`；`notAfter` 记录在案。
- `ca.pem` sha256 仍为 `eea2467…26ba2`（未换 CA）。
- 回传 `$GW/new.sha256` 的 pem 哈希；节点侧必须与之逐字符相等。
- **不得**把 CA key 内容、CSR 私钥、token、`resident.env` 全文写入证据/聊天/工单。

---

## 5. 节点侧执行顺序（`CERT-ROT-20261211-01`；刘国良执行 / 黄国庆见证，私钥不出节点）

> 顺序固定，**不得跳步、不得并行合并**。每步产出写节点证据 `C:\eaagp\evidence\CERT-ROT-20261211-01\`（`Administrators`+`SYSTEM`）。命令模板见[一页卡](node-cert-rotation-card.md)（`$WINDOW` 已改新 ID）；此处给顺序与判定。

| # | 步骤 | 执行位置 | 判定 / 停止点 |
|---|---|---|---|
| 0 | 变量与目录：`$WINDOW='CERT-ROT-20261211-01'`，建 `$E/$R/$BK`，ACL 收紧 | 节点 | 路径与 `resident.env` 一致（`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`） |
| 1 | **P0 预检 + 恢复在线**：确认 `MfgDshNodeAgent*` 恰 1 个活动任务且 Running、`node.exe` 进程存在、cert/key/CA 路径、ACL、时钟；**确认节点包 `1.0.0-p1-25-b1`**；确认 `SESSION_PENDING_ROUTE=nodes` | 节点 | **当前心跳已停（18:29 CST 起）** → 先恢复 resident 并确认治理面 `last_seen ≤30s`；否则 **S0 不开窗** |
| 2 | **旧证书基线 200**（条件 5 上半）：`probe-mtls.mjs --cert $CERT --key $KEY --ca $CA --url https://eaagp.lcetron.com:4433/api/v1/nodes?tenantId=tenant-a --expect 200` | 节点 → 治理面 | 期望 `200 / TLSv1.3 / authorized=true`；同时记录 `openssl x509 -fingerprint -sha256` = `C3:2B:…:CE:6A`；**不得**在基线未取到时继续 |
| 3 | **备份**旧 cert/key + `resident.env` 到 `$BK`，私钥哈希只留节点 | 节点 | `backup.sha256` 只存 `$BK`，不回传 |
| 4 | **生成新 key + CSR**（RSA2048，`-addext subjectAltName=DNS:node.win.1,IP:0.0.0.0`；**私钥只在节点** `$R`） | 节点（刘，进行中） | `req -verify` OK；CSR sha256 记录；**key 不出节点** |
| 5 | **上传 CSR**（只传 `.csr`，受控通道）→ 治理面 `$GW/new/node.win.1.new.csr` | 节点 → 治理面 | 两侧 sha256 一致 |
| 6 | **治理面签发**（§4，root 执行）→ 回传 `node.win.1.new.pem` + `new.sha256` | 治理面 | 满足 §4.3；任一不符 → **S2，不发证** |
| 7 | **节点接收新证书并校验（不切换、不替换）**：sha256 必须等于治理面；`subject/issuer/serial/notAfter` 与签发输出一致 | 节点 | 不一致 → 停（S2）；**不要**用节点 `server-ca.pem` 验证客户端叶证书 |
| 8 | **停 resident（`T_STOP`）**：`Stop-ScheduledTask` + 确认无残留 `node.exe` | 节点 | 残留进程 → 停 |
| 9 | **人类管理员签发一次性 enrollment token**（`POST /api/v1/enrollment-tokens`，`ttlSeconds=900`，`nodeId=node.win.1`、`tenantId=tenant-a`），经受控一次性通道给节点；**不打印 token** | 治理面（人类管理员） | token 只在 `$TOKEN_FILE`；用后 `Remove-Item` |
| 10 | **新证书 + token 注册，切 DB 指纹**：`rotate-register.mjs --cert 新.pem --key 新.key --token-file … --url https://…:4433` | 节点 | 期望 `NODE_REGISTER_HTTP=200` + `NEW_FP=<新指纹>`；失败先别重启：DB 仍旧指纹 → **R1**；已新指纹 → **R2** |
| 11 | **RIT bump 1→2**（条件 4，需预授权）：`POST /api/v1/runtime/identity/revoke`，reason 含 `cert-rotation-CERT-ROT-20261211-01` | 治理面（人类管理员） | 期望 `{"revocationEpoch":2,"revoked":true}`；未获批准 → 跳过并登记“旧 RIT 在 TTL 内仍可能有效”，**不得写已撤销** |
| 12 | **原子替换 cert/key**（`$CERT`/`$KEY`），ACL 收紧（key 仅 SYSTEM/Administrators），确认替换后指纹 = 新指纹 | 节点 | 替换前 `p4-before-replace.txt` 必须仍=旧指纹 |
| 13 | **启动 resident（`T_START`）**，20s 后确认任务 Running、进程在 | 节点 | 任务未 Running / crash loop → **R2** |
| 14 | **验证（条件 5 下半 + 条件 4 验证）**：新证书 `200`；**旧证书 `401 node_certificate_not_enrolled`**（旧 key 仅从 `$BK` 本地读，不导出）；DB `certificate_fingerprint`=新指纹、`revocation_epoch=2`、`last_seen ≤30s`；`runtime_instance ready`；RIT `PERMIT` epoch=2、scope 含 `qms.tool.invoke,mkt.session.read`；15–30 分钟无 >2 分钟心跳断档、无新增 5xx | 节点 + 治理面只读 | 全部满足才算通过；旧证书仍 200 / 新证书 401 / 心跳断档 → **立即停止（S6）** |
| 15 | **收尾**：两侧 `SHA256SUMS`；证据目录 ACL（治理面 `700 root:root`、节点 `Administrators+SYSTEM`）；旧 key **加密隔离 ≥24h**（条件 7），QA/SEC 复核后才销毁；窗口记录签署（条件 8） | 双方 | 私钥/token/`resident.env` 全文不入证据、不入聊天 |

**节点侧红线（复述）**：新私钥只在节点生成/保存；不把 `node.win.1.key`/新 key/token/`resident.env` 全文复制到治理面、聊天、工单、证据包或命令历史；不生成/不读取 CA 私钥；只换叶证书，不换 CA、不动 Caddy/其他节点。

---

## 6. 判定、停止与回滚（摘要；细则见[一页卡](node-cert-rotation-card.md) §7/§8）

- **通过判定**：新证书 `200/TLSv1.3/authorized=true`；旧证书 `401 node_certificate_not_enrolled`（不得 200）；DB 指纹=新指纹、`revocation_epoch=2`（若执行）、`last_seen` 新鲜；`runtime_instance ready`、心跳无 >2 分钟断档；RIT `PERMIT` epoch=2；15–30 分钟无新增 5xx；治理面 healthz 200、restart 仍 0。
- **立即停止（S0–S8）**：`healthz≠200`；治理面 5xx/Caddy 502；新证书 401；心跳 >2 分钟断档；DB 指纹与预期不符；旧证书仍 200；RIT 403 或旧 epoch 未失效；私钥/token 泄露到聊天/证据/仓库；CA key 异常；未授权变更；节点 crash loop；发现窗口外变更。
- **回滚**：**R1**（`POST /nodes` 未成功、DB 指纹未变）→ 启动 resident，确认旧指纹/旧证书 200/心跳恢复；**R2**（指纹已切新证书、旧 key 未销毁）→ 停 resident、人类管理员签发回滚 token、用旧证书+token 切回旧指纹、恢复旧 cert/key、启动验证，≤10 分钟决定；**R3**（旧 key 已销毁/旧证书已 CA 吊销）→ 不可回滚，按新变更重新签发。
- **RIT bump 后 R2 不恢复旧 RIT**：新 RIT 用 epoch=2 属预期，须在回滚记录写明；24h 内加密隔离旧 key 正是为保留 R2 能力。

---

## 7. NOT RUN / 未执行（截至本记录建立：2026-12-11 20:15 CST）

- **G0 只读预检已完成**（§3），仅读取；未写入、未重启、未改 env/DB/policy/compose。
- **未生成新 key/CSR**（节点侧进行中，本记录建立时未收到）；**未签发新证书**；**未签发 enrollment token**；**未切换 DB 指纹**；**未替换 cert/key**；**未停/启 resident**。
- **未执行 RIT bump**；未验证旧 RIT 401/新 RIT；未做旧证书 401 实测；未做 24h 观察。
- 未做 CA 级吊销、未生成/发布 CRL、未做 OCSP（平台 CA 无 CA database，`CRL NOT AVAILABLE`）。
- 未删除/移动/销毁任何私钥、证书或备份；未清理 `/opt/eaagp/secrets/mtls/` 旧副本。
- 未改 Caddy/Caddyfile/trust_pool，未改治理面 env/compose/policy/migration，未部署、未重启容器；未改 `AUTHZ_PEP_MODE`、`MARKET_*`。
- 未做 AC7/AC8 判定、未做生产准入、未做 QA/SEC 具名签署。
- **G0 未通过项**：节点心跳 stale（§3 #1）→ 开窗前提未成立，**在节点恢复心跳并取得旧证书基线 200 前不签发、不切换**。
- 注意：`docs/ops/node-cert-rotation-plan.md` 正文仍写原窗口 2026-12-12 的“建议窗口”表述（方案模板未改）；**执行以本确认单与一页卡（新窗口 ID）为准**，方案正文待窗口关闭后统一回填。

---

## 8. 签署（窗口结束时填写，不代签）

| 角色 | 姓名 / 指定 | 日期 | 结论 / 签署 |
|---|---|---|---|
| Human / Owner | Human（EAAGP 决策人） | 2026-12-11 | **决定 B：提前执行；9 项条件保留（§2）** |
| 节点 Ops | 刘国良（指定） |  | 待窗口签署（本人） |
| 见证人 | 黄国庆（指定） |  | 待窗口签署（本人） |
| QA |  |  | 待窗口后独立复核；不代签 |
| SEC |  |  | 待旧私钥销毁前/风险复核；不代签 |
| 回滚负责人 |  |  | 窗口前指定并签署 |

> 本记录由执行 Agent 整理，**Agent 不代签**。Owner 批准提前 ≠ QA/SEC 已复核，也 ≠ 窗口内每一步已执行或通过。

---

## 9. 参考与关联

- 配套方案 / 节点侧一页卡：[`node-cert-rotation-plan.md`](node-cert-rotation-plan.md)、[`node-cert-rotation-card.md`](node-cert-rotation-card.md)。
- [B-1 24h 观测验收（2026-12-11）](b-1-24h-acceptance-20261211.md)、[B-1 部署证据](b-1-deployment-evidence-20261210b.md)、[B-1 AC7/AC8 签认](b-1-ac7-ac8-signoff-20261211.md)。
- [mTLS 私钥保管复核](mtls-private-key-custody-review.md)、[私钥驻留处置（2026-12-09）](mtls-key-custody-action-20261209.md)。
- [EAAGP 集成验收追记（PR #54）](integration-acceptance-20261210.md)。

**本文结束。状态：`IN PROGRESS — CONDITIONAL / NOT SIGNED`；窗口 `CERT-ROT-20261211-01`（2026-12-11 现在，CST）；G0 治理面只读预检见 §3（节点心跳 stale 未通过），等节点 CSR 后由 root 按 §4 签发。**
