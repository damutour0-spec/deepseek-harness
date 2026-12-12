# node.win.1 客户端证书轮换窗口确认（Human 决定 A：恢复 2026-12-12 窗口；收窗 `COMPLETED / CONDITIONAL`）

- 窗口 ID：**`CERT-ROT-20261212-01`**（2026-12-11 晚“决定 B 提前”期间临时使用的 `CERT-ROT-20261211-01` 已随 A 恢复而**停用**；两个 ID 下**均未签发任何证书/token**，无产物需迁移）
- 窗口：**2026-12-12（周六）14:00–15:30 CST**（90 分钟；节点中断预计 5–15 分钟；治理面不重启）
- 批准日期：2026-12-11（CST）；**最终决定：A —— 窗口保持原定 2026-12-12，2026-12-11 晚不执行**
- 批准人：**Human / Owner（EAAGP 决策人）**
- 执行 / 见证：**刘国良**（节点 Ops，管理员 PowerShell）、**黄国庆**（见证人）
- 状态：**`COMPLETED / CONDITIONAL`**（2026-12-12 15:22:41 CST 窗内收窗；证书已轮换、新证书生效、旧证书运行期 401、V4/V6/V7 符合、心跳/epoch/health 正常、5xx=0；**附 D-6/D-7 SQL 旁路偏差、D-8 约 2m28s 403 影响面、D-9 序列号跳号、D-10 治理面旧副本、旧 key 未销毁、24h 未观测、QA/SEC 未签**。原 `PREPARED / NOT RUN` 作为 §1/§7 历史保留）
- 收窗证据：**[`node-cert-rotation-evidence-20261212.md`](node-cert-rotation-evidence-20261212.md)** + [`evidence/cert-rot-20261212/`](evidence/cert-rot-20261212/README.md)；服务器归档 `/opt/eaagp/evidence/CERT-ROT-20261212-01/`
- 适用对象：**仅 `node.win.1` 的客户端叶证书**（同一 `EAAGP Platform CA`）；不换 CA、不动其他节点
- 批准条件：**原 9 项全部保留、原文不变**（§2）；无任何条件被豁免或放宽
- 配套方案 / 一页卡：`docs/ops/node-cert-rotation-plan.md`、`docs/ops/node-cert-rotation-card.md`（同分支 `docs/d-h-erp-ssh-rotation-runbook`）

> **一句话：窗口按决定 A 于 2026-12-12 14:00–15:30 CST 执行并窗内收窗，状态由 `PREPARED / NOT RUN` 转为 `COMPLETED / CONDITIONAL`。新证书 serial `…7066` / 指纹 `E0:57:…:54:CA` 已在 `node.win.1` 生效，旧证书返回 401 `node_certificate_not_enrolled`，V4 `200 items=[]`、V6 `403 NODE_IDENTITY_MISMATCH`、V7 `403 SHR_RESOURCE_NOT_REGISTERED`，心跳 age ≤3s、`revocation_epoch=2`、health 200、近 15/90 分钟 5xx=0。但 RIT bump 与 `flt_dsh_resource` 指纹同步改走 SQL（D-6/D-7）、同步前出现约 2m28s 节点路由 403（D-8）、CA 序列号跳号（D-9）、治理面仍留旧证书/旧 key 副本（D-10），且旧 key 未销毁、24h 稳定性未观测、QA/SEC 未具名签署 —— 因此不能写 PASS/准入，AC7/AC8 与生产准入结论不变。**

---

## 1. 决定时间线（如实记录 B→A）

| 时间（CST） | 事件 |
|---|---|
| 2026-12-11 18:18 | 原确认单建立：Human 有条件批准 9 项，窗口 **2026-12-12 14:00–15:30 CST**，状态 `APPROVED — CONDITIONAL / NOT EXECUTED` |
| 2026-12-11 约 20:05 | Human 指示 **决定 B：提前到现在执行**；窗口 ID 临时改为 `CERT-ROT-20261211-01` |
| 2026-12-11 20:08–20:13 | 按 B 做治理面 **只读** G0 基线预检（`12:08–12:13Z`）：10/12 项 PASS；**节点心跳自 18:29 CST 起已停（age≈1h44m）→ “节点在线”不成立**（详见 §3） |
| 2026-12-11 约 20:20 | **Human 改回决定 A**：窗口恢复 **2026-12-12 14:00–15:30 CST**，今晚不执行；状态回到 `PREPARED / NOT RUN`；9 项条件保留 |
| 2026-12-12 13:45 前 | **前置修复**：刘国良恢复 `node.win.1` resident 心跳（任务 Running、心跳 ≤30s），否则 S0 |
| 2026-12-12 13:45–14:00 | 窗口前 G0 **重新取证**（治理面只读 + 节点 P0），任一不符 → S0 |
| 2026-12-12 14:00–15:30 | 窗口（§5 顺序）；超时按条件 1 停止/回滚 |

**B 期间产生的全部动作仅为文档与只读查询**：未生成 key/CSR、未签发证书/token、未切换指纹、未替换 cert/key、未停/启 resident、未 bump RIT、未改 env/DB/policy/compose、未重启容器。A 恢复后**不需要**撤销任何操作，只需把窗口与状态改回。

---

## 2. Human 有条件批准的 9 项（全部保留，原文不变）

> 共 **9 项**；第 9 项内含五个子条款（不含 CA/PEP/MARKET、不构成 AC7/AC8/准入、异常立即停）。9 项之外未授权。

| # | 批准条件 | 窗口必须留下的证据 / 判定 |
|---|---|---|
| **1** | **窗口固定为 2026-12-12 14:00–15:30 CST**（90 分钟）；不得自行延长、提前或改期；需改期须重新取得书面批准 | 变更单/窗口授权（E0）；`T_STOP`、`T_REGISTER`、`T_START`、窗口关闭时间；超过 15:30 未完成 → 按当前状态停止/回滚，不以“再做一步”收尾 |
| **2** | **执行人/见证人：刘国良、黄国庆**；节点侧双人同时在场；Agent 不代签；签名须本人完成 | 签署表（§8）姓名/时间/结论；CA key、token、指纹切换、旧 key 销毁、RIT 撤销五个双人点均有第二人见证记录 |
| **3** | **仅轮换 `node.win.1` 的客户端叶证书，且同一 `EAAGP Platform CA`**；CN/SAN 保持 `node.win.1`；**治理面/Caddy 不重启、不部署**；不生成/读取 CA 私钥（签发时由 root 读取，不导出）；不换服务端证书、不动其他节点；不改 policy/env/compose/migration | 新证书 subject/issuer/SAN/serial/fingerprint；CA 证书 sha256 不变；`docker ps/inspect` 的 restart 仍 0；无 `git`/env/compose/policy/migration 变更 |
| **4** | **RIT bump 1→2**：预先批准 `POST /api/v1/runtime/identity/revoke`（`nodeId=node.win.1`、`tenantId=tenant-a`、reason 含窗口 ID），使 `revocation_epoch 1→2`；并验证**旧 RIT 失效、新 RIT 可用、影响可控** | 响应 `revocationEpoch=2` / `revoked=true`；审计 `runtime.identity.revoke` / `RUNTIME_IDENTITY_NODE_REVOKED`；旧 RIT 请求 → **401 `RUNTIME_IDENTITY_EPOCH_STALE`**（若无法安全保留旧 token 复放，须在证据中注明方法局限，不得写成已验证）；新 RIT 签发 `PERMIT/RUNTIME_IDENTITY_ISSUED`、epoch=2、scope 含 `qms.tool.invoke,mkt.session.read`、audience `eaagp-gateway`；心跳恢复且无 >2 分钟断档 |
| **5** | **旧证书失效的双证据**：开窗前旧证书基线 **`200`**（且未 CA 吊销）；切换后旧证书必须 **`401 node_certificate_not_enrolled`**；新证书 `200` | 旧证书基线 `GET /api/v1/nodes?tenantId=tenant-a` → 200/TLS authorized；切换后同一旧证书 → 401 且 body/错误码为 `node_certificate_not_enrolled`；新证书 → 200；DB `certificate_fingerprint` = 新指纹；旧 serial/指纹已记录 |
| **6** | **接受 `CRL NOT AVAILABLE`**：本窗口**不做 CA 级吊销**，也不宣称已吊销；只实现运行期失效（DB 指纹切换） | `crl-status.txt` 写明 `CRL_NOT_AVAILABLE: platform CA has no openssl ca database; governance/Caddy do not consume CRL/OCSP`；旧证书标记 `RETIRED / runtime-revoked; CA-CRL NOT AVAILABLE`；证据/汇报不得出现“已吊销”“CRL 已发布”“OCSP 通过” |
| **7** | **旧私钥先加密隔离 ≥24h，QA/SEC 复核签署后才销毁**；24h 内保留 R2 回滚能力；销毁节点侧与治理面副本；不得把“删除”写成“不可恢复” | 加密隔离位置/方式（AES-256 或等效）、密文哈希、密钥/口令与密文分离保管记录；≥24h 稳定性证据；QA/SEC 复核签署；销毁时间/路径/权限/操作人/见证人；实际销毁方法及局限；无 key 内容入证据 |
| **8** | **证据封存**：治理面证据目录 `700 root:root`（文件 `600`）；节点证据仅 `Administrators` + `SYSTEM`；生成 `SHA256SUMS`；**Ops + QA 签署**；私钥/token/`resident.env` 全文/完整 Authorization 日志不入证据、不入聊天 | 两侧目录 ACL/属主；`SHA256SUMS`/`SHA256SUMS.txt`；Ops 与 QA 具名签署（§8）；证据清单（E0–E14）逐项可核；无敏感材料 |
| **9** | **边界与停止**：①**不含 CA**（不换 CA、不生成/读取 CA 私钥用于迁移、不做 CA 迁移）；②**不含 PEP**（不改 `AUTHZ_PEP_MODE`、不改 PEP/路由策略）；③**不含 MARKET**（不改 `MARKET_*`、不开/关市场开关）；④**不构成 AC7/AC8 判定、不构成生产准入、不关闭 B-1 之外的任何门禁**；⑤**异常立即停** | 窗口前后 env/compose/policy/`MARKET_*`/`AUTHZ_PEP_MODE` 快照一致；AC7/AC8/准入仍为 `NOT RUN`/`NOT ADMITTED`；出现任一异常 → 立即停止并按 R1/R2 处置，不跳过验证 |

### 2.1 第 4 项（RIT bump）的准确含义

- 这是**节点级 RIT 撤销**：`node.revocation_epoch` 从 `1` 增到 `2`，该节点此前签发的全部 RIT 因 epoch 落后而立即失效（认证层 `401 RUNTIME_IDENTITY_EPOCH_STALE`），不是“轮换 RIT 签名密钥”，也不是撤销会话/Grant/证书。
- **影响**：节点旧 RIT 立即不可用；resident 重启后必须以新证书换取 epoch=2 的新 RIT；在换取成功前，心跳/gateway/MCP 可能短暂 `401`。生产 RIT TTL 1800s、最大 3600s；若本项未执行或失败，旧 RIT 在 TTL 内仍可能有效，必须在证据中登记该残余风险，**不得写成已撤销**。
- **验证**：优先用窗口前/切换前签发的旧 RIT 做一次受控请求（不把 token 写入证据/聊天）；若无法安全保留旧 token，至少以 `revocation_epoch=2` + 撤销审计 + 节点重启后新 RIT epoch=2/心跳恢复为证，并明确“未直接复放旧 token”。

---

## 3. D-1 基线预检（2026-12-11T12:08–12:13Z，治理面只读；B 期间所做，A 恢复后转为“窗口前须复检”）

- 采集：**2026-12-11T12:08–12:13Z**（20:08–20:13 CST），`ssh cocomao@10.0.6.185`（`~/.ssh/eaagp_deploy`）。
- 方式：`curl GET`、`docker ps/inspect`、`docker exec psql SELECT`、`printenv`、`openssl x509`（公钥侧）、`sha256sum`、`stat`。
- **边界：全部只读。未写入任何文件/DB/容器，未重启、未部署、未改 env/policy/compose，未读取任何私钥内容。**

| # | 检查项 | 实测值 | 判定 |
|---|---|---|---|
| 1 | 节点在线（心跳） | `node.last_seen=2026-12-11T10:29:08.624049Z`、`runtime_instance.last_heartbeat=10:29:08.639432Z`；最后心跳审计 `10:29:08.641Z`；12:13:41Z 复检仍停在此（age ≈ **1h44m**） | **FAIL（STALE）** — 节点自 **18:29 CST** 起停止心跳；治理面无报错（静默停止），原因在节点侧 |
| 2 | 节点包 `1.0.0-p1-25-b1` | 治理面无该字段；上次证据 `1.0.0-p1-25-b1`（[B-1 部署证据](b-1-deployment-evidence-20261210b.md) N1/N5） | **NOT VERIFIED（本轮）** — 12-12 节点 P0 现场复核 |
| 3 | `/nodes` 路由（mTLS `GET /api/v1/nodes`） | 需节点证书；治理面不持节点私钥；最近 30 分钟 `mkt.session.*` 决策 **0**（与心跳停止一致） | **NOT RUN** — 12-12 节点 P0 |
| 4 | 证书指纹（DB） | `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A`（95 字符）；与 `/opt/eaagp/deploy/mtls/node.win.1.pem` 的 `openssl x509 -fingerprint -sha256` **逐字符一致** | **PASS** |
| 5 | `revocation_epoch` | `1` | **PASS** |
| 6 | health | `GET http://127.0.0.1:8080/healthz` → **200** | **PASS** |
| 7 | policy target | 总数 **2**、deny **0**；目标行 `id=18` 恰 1 行（`node.win.1 / market-session:* / mkt.session.read / NULL / allow`）；基线 `id=13` 未动 | **PASS**（`policy target=1`） |
| 8 | `AUTHZ_PEP_MODE` | 容器内 `printenv` → `<unset>`；`RUNTIME_IDENTITY_MODE=enforce` | **PASS** |
| 9 | 旧证书基线 `200` | 未测（须在节点本机用旧 cert/key 发 `GET`） | **NOT RUN** — 12-12 节点 P0（条件 5 上半） |
| 10 | 容器运行态 | `deploy-governance-1` running / restart **0**（started `2026-12-10T06:54:42Z`）；`deploy-caddy-1` running / restart **0**；`deploy-postgres-1` up / healthy | **PASS** |
| 11 | 无漂移基线 | `.env.prod` sha256=`b64e2353e3f4fd8842bb50e6e006ae16f3c010ab00ead2436e87297e9eefb688`；实际 compose=`/opt/eaagp/deploy/docker-compose.prod.yml` sha256=`e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38`（均与 B-1 基线一致）；migrations **70** | **PASS（无漂移）** |
| 12 | CA 与序列号（公钥侧） | `deploy/mtls/eaagp-ca.pem` 与 `deploy/certs/eaagp-ca.pem` 同 sha256 `eea246733955a63b2391d617e06f15c7db1b2b98689f3415b0bf759f33b26ba2`、fp `02:C7:4D:BB:0C:19:65:F9:D9:7E:50:9C:CB:6E:F9:AA:EF:0B:B2:85:DF:3E:DF:44:7B:C1:84:41:FD:FD:01:60`；`eaagp-ca.srl` 当前值 `44D07972E67AB28A2ED020F287A63656F28B7064`（= 旧证书 serial） | **PASS**（签发后 serial 必须严格递增） |

### 3.1 结论与窗口前必须完成的修复

1. **唯一硬缺口：节点心跳（#1 FAIL）。** 须由刘国良在 **2026-12-12 13:45 CST 前**恢复 `node.win.1` resident（`MfgDshNodeAgent*` 任务 Running、`node.exe` 在、心跳 ≤30s），并在 12-12 13:45–14:00 的 G0 复检中以治理面 `last_seen` 复核；**未恢复 → S0，不开窗**。
2. **#2/#3/#9 属节点侧取证**（`1.0.0-p1-25-b1`、`SESSION_PENDING_ROUTE=nodes`、旧证书基线 `200`），12-12 节点 P0 完成；未取得旧证书基线 `200` 前不得停 resident、不得签发/切换。
3. **#4–#8、#10–#12 已在治理面只读确认**；12-12 窗口前需**重新取证**（同一命令），12-11 的数值仅作 D-1 基线，不能直接当作窗口 G0。
4. **心跳停止原因未知**：与最近一次成功路由决策（`10:29:11.195Z`）同时停止，治理面无 401/5xx/异常日志，属节点侧静默停止（resident 任务被停 / 机器重启或离线）。须由节点侧确认并记入窗口记录，本记录不臆测。

---

## 4. 治理面 CA 签发命令（窗口内执行；**须 root/sudo**）

> **执行时点**：2026-12-12 窗口内、节点 CSR 到位后（**今晚不签发**）。执行人：治理面会话操作员（Human 授权，sudo）；Agent 只准备命令并**校验输出**，不代签、不读取/不打印 CA 私钥内容。
> 红线：不改 Caddy/trust_pool；不改 policy/env/compose；不动其他证书；不把 CA key/token/`resident.env` 内容写入证据、聊天或工单。

### 4.1 路径与前置（已只读核实，2026-12-11）

| 项 | 值 |
|---|---|
| CA 证书 | `/opt/eaagp/secrets/mtls/eaagp-ca.pem`（sha256 `eea2467…26ba2`，`02:C7:…:01:60`） |
| CA 私钥 | `/opt/eaagp/secrets/mtls/eaagp-ca.key`（`600 root:root`，目录 `700 root:root`；**只由 root 读取，不导出**） |
| 序列号文件 | `/opt/eaagp/deploy/mtls/eaagp-ca.srl`（当前 `44D07972E67AB28A2ED020F287A63656F28B7064`；**签发前先备份**） |
| 扩展文件 | `/opt/eaagp/deploy/mtls/node.win.1.ext`（`CA:FALSE` / `digitalSignature,keyEncipherment` / `clientAuth` / `SAN=DNS:node.win.1,IP:0.0.0.0`，已核实） |
| openssl | `OpenSSL 3.0.13 30 Jan 2024`（`/usr/bin/openssl`） |
| CSR 位置 | `/opt/eaagp/evidence/CERT-ROT-20261212-01/new/node.win.1.new.csr`（受控通道送入，只传 `.csr`） |
| 证据目录 | `/opt/eaagp/evidence/CERT-ROT-20261212-01/{new,from-node,post}`，`700 root:root` |

### 4.2 命令（root 会话，逐段执行）

```bash
sudo -i
W=CERT-ROT-20261212-01; GW=/opt/eaagp/evidence/$W
umask 077
install -d -m 700 -o root -g root "$GW" "$GW/new" "$GW/from-node" "$GW/post"

# 1) CSR 到位后先验签/看主体（只读；CSR 仅含公钥）
openssl req -in "$GW/new/node.win.1.new.csr" -noout -verify -subject -text \
  | grep -E 'verify|Subject:|DNS:|Public-Key' | tee "$GW/post/csr-check.txt"

# 2) 备份 CA 序列号（签发前后对比，证明仅推进 1）
cp -p /opt/eaagp/deploy/mtls/eaagp-ca.srl "$GW/eaagp-ca.srl.before"
sha256sum /opt/eaagp/deploy/mtls/eaagp-ca.srl | tee "$GW/post/srl-before.sha256"

# 3) 签发（同一 EAAGP Platform CA、显式 -CAserial、显式 -extfile）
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

# 5) 交付节点（只回传 .pem + 哈希）
sha256sum "$GW/new/node.win.1.new.pem" "$GW/new/node.win.1.new.csr" | tee "$GW/new.sha256"
chmod 644 "$GW/new/node.win.1.new.pem" "$GW/new/node.win.1.new.csr"
```

### 4.3 签发判定（全部满足才可交付节点；任一不符 → S2，不发证）

- `openssl req -verify` = `verify OK`；CSR `Subject: CN = node.win.1, O = EAAGP-Node`。
- `openssl verify` = `OK`；`Issuer = CN = EAAGP Platform CA, O = EAAGP`。
- **新 serial ≠ 旧 serial `44:D0:79:72:E6:7A:B2:8A:2E:D0:20:F2:87:A6:36:56:F2:8B:70:64`，且严格递增**（`eaagp-ca.srl` 同步前进）。
- 新指纹 ≠ `C3:2B:…:CE:6A`；`basicConstraints = CA:FALSE`；`extendedKeyUsage = TLS Web Client Authentication`；`SAN = DNS:node.win.1, IP Address:0.0.0.0`；`notAfter` 记录在案。
- `eaagp-ca.pem` sha256 仍为 `eea2467…26ba2`（未换 CA）。
- 节点侧 sha256 必须与 `$GW/new.sha256` 逐字符相等。

---

## 5. 节点侧执行顺序（`CERT-ROT-20261212-01`；刘国良执行 / 黄国庆见证，私钥不出节点）

> 顺序固定，**不得跳步**；**不替节点操作**：本记录只给顺序与判定，节点命令由两人在节点本机执行。命令模板见[一页卡](node-cert-rotation-card.md)。证据：节点 `C:\eaagp\evidence\CERT-ROT-20261212-01\`（`Administrators`+`SYSTEM`）。

| # | 步骤 | 执行位置 | 判定 / 停止点 |
|---|---|---|---|
| 0 | **前置修复（13:45 前）**：恢复 resident（`MfgDshNodeAgent*` 任务 Running、`node.exe` 在、心跳 ≤30s），治理面 `last_seen` 复核 | 节点 | **当前心跳已停（18:29 CST 起）** → 未恢复即 **S0 不开窗** |
| 1 | **P0 预检**：任务恰 1 个活动且 Running、进程、`RESIDENT_CONFIG`/cert/key/CA 路径（与 `resident.env` 一致）、ACL、时钟、磁盘；**确认节点包 `1.0.0-p1-25-b1`**、`SESSION_PENDING_ROUTE=nodes` | 节点 | 任一不符 → S0/S1 |
| 2 | **旧证书基线 `200`**：`probe-mtls.mjs --cert $CERT --key $KEY --ca $CA --url https://eaagp.lcetron.com:4433/api/v1/nodes?tenantId=tenant-a --expect 200` | 节点 → 治理面 | 期望 `200 / TLSv1.3 / authorized=true`；记录 `openssl x509 -fingerprint -sha256` = `C3:2B:…:CE:6A`；**未取到基线不得继续** |
| 3 | **备份**旧 cert/key + `resident.env` 到 `$BK`（`backup.sha256` 只留节点） | 节点 | ACL 收紧；哈希不回传 |
| 4 | **生成新 key + CSR**（窗口内做，**今晚不生成**）：`openssl genpkey` RSA2048 + `req -new -addext subjectAltName=DNS:node.win.1,IP:0.0.0.0`；私钥只在 `$R` | 节点 | `req -verify` OK；CSR sha256 记录；**key 不出节点** |
| 5 | **上传 CSR**（只传 `.csr`，受控通道）→ 治理面 `$GW/new/node.win.1.new.csr` | 节点 → 治理面 | 两侧 sha256 一致 |
| 6 | **治理面签发**（§4，root）→ 回传 `node.win.1.new.pem` + `new.sha256` | 治理面 | 满足 §4.3；不符 → **S2** |
| 7 | **节点接收并校验新证书（不切换、不替换）**：sha256 与治理面一致；subject/issuer/serial/notAfter 一致 | 节点 | 不一致 → 停；**不要**用节点 `server-ca.pem` 验证客户端叶证书 |
| 8 | **停 resident（`T_STOP`）**：`Stop-ScheduledTask` + 确认无残留 `node.exe` | 节点 | 残留进程 → 停 |
| 9 | **人类管理员签发一次性 enrollment token**（`POST /api/v1/enrollment-tokens`，`ttlSeconds=900`；`nodeId=node.win.1`、`tenantId=tenant-a`）；经受控一次性通道给节点，**不打印** | 治理面（人类管理员） | token 只在 `$TOKEN_FILE`；用后删除 |
| 10 | **新证书 + token 注册，切 DB 指纹**：`rotate-register.mjs --cert 新.pem --key 新.key --token-file … --url https://…:4433` | 节点 | 期望 `NODE_REGISTER_HTTP=200` + `NEW_FP=<新指纹>`；失败先别重启：DB 仍旧指纹 → **R1**；已新指纹 → **R2** |
| 11 | **RIT bump 1→2**（条件 4，需预授权）：`POST /api/v1/runtime/identity/revoke`，reason 含 `cert-rotation-CERT-ROT-20261212-01` | 治理面（人类管理员） | 期望 `{"revocationEpoch":2,"revoked":true}`；未获批 → 跳过并登记“旧 RIT 在 TTL 内仍可能有效”，**不得写已撤销** |
| 12 | **原子替换 cert/key**，ACL 收紧（key 仅 SYSTEM/Administrators），替换后指纹 = 新指纹 | 节点 | 替换前 `p4-before-replace.txt` 必须仍=旧指纹 |
| 13 | **启动 resident（`T_START`）**，20s 后确认任务 Running、进程在 | 节点 | 未 Running / crash loop → **R2** |
| 14 | **验证（条件 5 下半 + 条件 4）**：新证书 `200`；**旧证书 `401 node_certificate_not_enrolled`**（旧 key 只从 `$BK` 本地读，不导出）；DB 指纹=新指纹、`revocation_epoch=2`、`last_seen ≤30s`；`runtime_instance ready`；RIT `PERMIT` epoch=2、scope 含 `qms.tool.invoke,mkt.session.read`；15–30 分钟无 >2 分钟心跳断档、无新增 5xx | 节点 + 治理面只读 | 全部满足才通过；旧证书仍 200 / 新证书 401 / 心跳断档 → **立即停止** |
| 15 | **收尾**：两侧 `SHA256SUMS`；证据 ACL（治理面 `700 root:root`、节点 `Administrators+SYSTEM`）；旧 key **加密隔离 ≥24h**（条件 7），QA/SEC 复核后才销毁；签署（条件 8） | 双方 | 私钥/token/`resident.env` 全文不入证据、不入聊天 |

**节点侧红线**：新私钥只在节点生成/保存；不把 `node.win.1.key`/新 key/token/`resident.env` 全文复制到治理面、聊天、工单、证据包或命令历史；不生成/不读取 CA 私钥；只换叶证书，不换 CA、不动 Caddy/其他节点。

---

## 6. 判定、停止与回滚（摘要；细则见[一页卡](node-cert-rotation-card.md) §7/§8）

- **通过判定**：新证书 `200/TLSv1.3/authorized=true`；旧证书 `401 node_certificate_not_enrolled`（不得 200）；DB 指纹=新指纹、`revocation_epoch=2`（若执行）、`last_seen` 新鲜；`runtime_instance ready`、心跳无 >2 分钟断档；RIT `PERMIT` epoch=2；15–30 分钟无新增 5xx；治理面 healthz 200、restart 仍 0。
- **立即停止（S0–S8）**：`healthz≠200`；治理面 5xx/Caddy 502；新证书 401；心跳 >2 分钟断档；DB 指纹与预期不符；旧证书仍 200；RIT 403 或旧 epoch 未失效；私钥/token 泄露到聊天/证据/仓库；CA key 异常；未授权变更；节点 crash loop；发现窗口外变更。
- **回滚**：**R1**（`POST /nodes` 未成功、DB 指纹未变）→ 启动 resident，确认旧指纹/旧证书 200/心跳恢复；**R2**（指纹已切新证书、旧 key 未销毁）→ 停 resident、人类管理员签发回滚 token、用旧证书+token 切回旧指纹、恢复旧 cert/key、启动验证，≤10 分钟决定；**R3**（旧 key 已销毁/旧证书已 CA 吊销）→ 不可回滚，按新变更重新签发。
- **RIT bump 后 R2 不恢复旧 RIT**：新 RIT 用 epoch=2 属预期，须在回滚记录写明；24h 内加密隔离旧 key 正是为保留 R2 能力。

---

## 7. 窗口前 NOT RUN（历史快照：截至 2026-12-11 20:25 CST；窗口内已执行部分见 §8.1）

- **2026-12-11 晚（决定 B 期间）只做了文档与治理面只读查询**：未生成 key/CSR、未签发证书、未签发 enrollment token、未切换 DB 指纹、未替换 cert/key、未停/启 resident、未 bump RIT、未做旧证书 401 实测、未做 24h 观察。
- 未做 CA 级吊销、未生成/发布 CRL、未做 OCSP（平台 CA 无 CA database，`CRL NOT AVAILABLE`）。
- 未删除/移动/销毁任何私钥、证书或备份；未清理 `/opt/eaagp/secrets/mtls/` 旧副本。
- 未改 Caddy/Caddyfile/trust_pool，未改治理面 env/compose/policy/migration，未部署、未重启容器；未改 `AUTHZ_PEP_MODE`、`MARKET_*`。
- 未做 AC7/AC8 判定、未做生产准入、未做 QA/SEC 具名签署。
- **窗口前缺口（12-12 13:45 前修复，否则 S0）**：节点心跳 stale（§3 #1）；`p1-25-b1`/`/nodes`/旧证书基线 `200` 三项待节点 P0 取证。
- 12-11 的 G0 数据仅作 D-1 基线；**窗口 G0 必须在 12-12 13:45–14:00 重新取证**。

---

## 8. 签署（窗口结束时填写，不代签）

| 角色 | 姓名 / 指定 | 日期 | 结论 / 签署 |
|---|---|---|---|
| Human / Owner | Human（EAAGP 决策人） | 2026-12-11 | **决定 A：窗口保持 2026-12-12 14:00–15:30 CST，今晚不执行；9 项条件保留（§2）** |
| 节点 Ops | 刘国良（指定） |  | 待窗口签署（本人） |
| 见证人 | 黄国庆（指定） |  | 待窗口签署（本人） |
| QA |  |  | 待窗口后独立复核；不代签 |
| SEC |  |  | 待旧私钥销毁前/风险复核；不代签 |
| 回滚负责人 |  |  | 窗口前指定并签署 |

> 本记录由执行 Agent 整理，**Agent 不代签**。Owner 批准 ≠ QA/SEC 已复核，也 ≠ 窗口内每一步已执行或通过。

---

## 8.1 收窗记录（2026-12-12 15:22:41 CST，窗内）

**状态：`COMPLETED / CONDITIONAL`**。详细证据与判定见 [`node-cert-rotation-evidence-20261212.md`](node-cert-rotation-evidence-20261212.md)（附 [`evidence/cert-rot-20261212/`](evidence/cert-rot-20261212/README.md)）；服务器归档 `/opt/eaagp/evidence/CERT-ROT-20261212-01/`（报告 + 6 份只读取证 + `SHA256SUMS`）。

| 条件 | 收窗判定 | 关键读数（2026-12-12 15:21 CST 实测） |
|---|---|---|
| 1 窗口固定 14:00–15:30 | **符合** | 关键动作 14:26–15:22，**15:22:41 窗内收窗**，未延长 |
| 2 双人 / 见证 / 不代签 | **待签署**（人员按指定，签名栏留空） | §8 未填；Agent 未代签 |
| 3 仅叶证书、同 CA、不动治理面 | **符合** | Issuer 仍 `EAAGP Platform CA`；`restart=0`（governance/caddy/postgres）；未改 env/compose/policy |
| 4 RIT bump 1→2 + 审计 | **值符合、证据不合规** | `revocation_epoch=2`（实测）；**无 `runtime.identity.revoke` 审计**；SQL 直改 = **D-6** |
| 5 旧证书 401 + 新证书 200 | **符合** | 旧证书 401（07:14:28.834Z，`f7d4ecdc…`）；新证书 200（156×）；DB 指纹 = 新 |
| 6 接受 `CRL NOT AVAILABLE` | **符合** | 未做 CA 级吊销；旧证书标记 `RETIRED / runtime-revoked; CA-CRL NOT AVAILABLE` |
| 7 旧 key 加密隔离 ≥24h | **未完成** | 备份目录 `backup-20261212-150513` 存在、**未销毁**；**加密隔离/密文哈希/口令分离未见证据** |
| 8 证据封存 + SHA256SUMS + Ops/QA 签 | **部分** | 治理面目录 `700 root:root` + `SHA256SUMS` 已落；节点侧未核；**QA 未签** |
| 9 边界与停止（不含 CA/PEP/MARKET、不构成准入） | **符合** | AC7 `CONDITIONAL` / AC8 演练 `NOT RUN` / 准入 `NOT ADMITTED` 不变 |

**收窗登记的偏差**：D-6（RIT bump 走 SQL，无撤销审计）、D-7（`flt_dsh_resource.certificate_fingerprint` 走 SQL 同步）、D-8（修复前约 2m28s 节点路由 403）、D-9（CA 序列号 `…7064→…7066` 跳号，serial `…7065` 无产物）、D-10（治理面仍留旧证书/旧 key 副本）、D-11（收窗时最新 RIT scope 仅 `mkt.session.read`）、D-12（证据目录经一次性 busybox 容器落 `root:root`）、D-13（旧证书基线 `200` 未留证）。逐条见证据报告 §5。

**收窗未决**：QA 独立复核/具名签署；SEC 对 D-6/D-7/D-9 的意见；旧证书基线 `200` 原文补交（D-13）；旧 key（含治理面副本）销毁；`T_SWITCH(≈2026-12-12 15:03:38 CST)+24h`≈**2026-12-13 15:03 CST** 的稳定性观测；节点侧证据 ACL 与 `SHA256SUMS` 交叉核对；D-11 RIT scope 确认。

> 收窗 `COMPLETED` 仅指“证书轮换本体完成且技术验证通过”；`CONDITIONAL` 指上述未决项闭合前**不得**表述为窗口 PASS、不得据此关闭 AC7/AC8 或宣告生产准入。

---

## 9. 参考与关联

- 配套方案 / 节点侧一页卡：[`node-cert-rotation-plan.md`](node-cert-rotation-plan.md)、[`node-cert-rotation-card.md`](node-cert-rotation-card.md)。
- [B-1 24h 观测验收（2026-12-11）](b-1-24h-acceptance-20261211.md)、[B-1 部署证据](b-1-deployment-evidence-20261210b.md)、[B-1 AC7/AC8 签认](b-1-ac7-ac8-signoff-20261211.md)。
- [mTLS 私钥保管复核](mtls-private-key-custody-review.md)、[私钥驻留处置（2026-12-09）](mtls-key-custody-action-20261209.md)。
- [EAAGP 集成验收追记（PR #54）](integration-acceptance-20261210.md)。

**本文结束。状态：`COMPLETED / CONDITIONAL`；窗口 `CERT-ROT-20261212-01`（2026-12-12 14:00–15:30 CST），2026-12-12 15:22:41 CST 窗内收窗；新证书 serial `44D07972E67AB28A2ED020F287A63656F28B7066` / 指纹 `E0:57:…:54:CA` 生效，旧证书 401 `node_certificate_not_enrolled`，V4/V6/V7 符合，心跳 age ≤3s、`revocation_epoch=2`、health 200、5xx=0。附 D-6/D-7 SQL 旁路、D-8 约 2m28s 403、D-9 序列号跳号、D-10 治理面旧副本、D-11 RIT scope 等偏差；旧 key 未销毁、24h 稳定性未观测、QA/SEC 未签 —— 未决项闭合前不得写 PASS、不得关闭 AC7/AC8、不得宣告生产准入。**
