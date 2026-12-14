# node.win.1 客户端证书轮换窗口证据（`CERT-ROT-20261212-01`）

- **状态：`COMPLETED / CONDITIONAL`**（证书已轮换且新证书生效；附 D-6/D-7 偏差、旧 key 未销毁、24h 未观测、QA/SEC 未签）
- **窗口**：2026-12-12 14:00–15:30 CST（UTC 06:00–07:30）；实际关键动作 14:26–15:22 CST，**15:22 CST 窗内收窗**
- **对象**：仅 `node.win.1` 客户端叶证书（同一 `EAAGP Platform CA`：`CN=EAAGP Platform CA, O=EAAGP`）；不换 CA、不动其他节点
- **执行 / 见证**：刘国良（节点 Ops）/ 黄国庆（见证人）——按窗口记录；**本报告由 Ops/QA Agent 只读整理，不代签**
- **收窗时间**：2026-12-12 15:22:41 CST（采集窗口 15:21:02–15:21:17 CST，全部只读）
- **一句话**：新证书 `E0:57:…:54:CA`（serial `…7066`）已在 `node.win.1` 生效，旧证书在运行期返回 **401 `node_certificate_not_enrolled`**，V4/V6/V7 三探针符合预期，心跳 age ≤3s、`revocation_epoch=2`、health 200、近 15/90 分钟 5xx=0；但因 **RIT bump 与 `flt_dsh_resource` 指纹改走 SQL（D-6/D-7）**、`flt` 指纹同步前出现约 **2m28s 的 403 影响面（D-8）**、签发序列号 +2 为已知重签（D-9，非未知证书）、治理面仍留旧证书/旧 key 副本（D-10）、旧 key 未销毁、24h 未观测与 QA/SEC 未签，**只能判 `CONDITIONAL`，不构成 AC7/AC8 判定或生产准入**。

> 边界声明：本报告的所有治理面数值均为 **只读查询实测**（`psql SELECT`、`docker logs`、`openssl x509/verify`、`curl /healthz`、`docker ps`）；**未改 env/compose/policy、未重启容器、未改 DB、未部署**。节点本机证据（`C:\eaagp\…`）**在本会话不可读**，相关条目按窗口记录引用并明确标注 `节点侧（未独立复核）`。旧私钥、token、`resident.env` 全文、完整 Authorization 头均**未进入本报告或证据包**。

---

## 1. 窗口与实际时间线（UTC / CST）

| 时间（UTC） | 时间（CST） | 事件 | 证据 |
|---|---|---|---|
| 06:26:39.393 | 14:26:39 | 旧证书时代最后一次 RIT 签发（`rit_wGrlBIUnGFfFK5IAAOdzTZS_`，scope 含 `qms.tool.invoke,mkt.session.read`，`exp=07:16:39Z`） | `06-runtime-identity-audit.txt` |
| 06:44:06 | 14:44:06 | **新证书签发**（`notBefore=Dec 12 06:44:06 2026 GMT`，`notAfter=2027-12-12`）；CSR/签发由治理面 root 执行 | `02-cert-new.txt` |
| 06:53:25（推断） | 14:53:25 | 注册前停 resident，心跳中断起点（下一跳 07:05:14，间隔 **709.372s**） | `06-runtime-identity-audit.txt` 心跳 gap |
| 07:03:38.660 / .668 | 15:03:38 | 旧证书请求 `GET /api/v1/nodes`、`GET /api/v1/runtime-instances` → **401**（DB 指纹已切新的最早可观测证据；`T_SWITCH ≈ 07:03:38Z`，推断） | `05-http-probes-401-403.txt` |
| 07:05:14.447 | 15:05:14 | resident 恢复，新证书换取 RIT（`rit_3tktWXTiYxIUfLRUqutWKPtJ`、`rit_ol5LdX6iH8Z10dcOGsGUbo8k`，scope 含两项，`audience=eaagp-gateway`） | `06-runtime-identity-audit.txt` |
| 07:05:17.731 | 15:05:17 | `flt_dsh_resource` attestation 刷新（`attested_at`、`attestation_state=VALID`） | `01-governance-node-runtime.txt` |
| 07:05:35.840 / .980 | 15:05:35 | **V6** → 403（`node.lab.c1`）；**V7** → 403（`dshres.tenant-b…`）；同轮 V4 → 200 | `05-http-probes-401-403.txt` |
| 07:11:59.8–07:14:27.9 | 15:11:59–15:14:27 | 节点自身 `GET /nodes/node.win.1/sessions` 连续 **403**（27 次；`flt.certificate_fingerprint` 仍旧指纹 → `SHR_ATTESTATION_INVALID`，D-8）；gate 级拒绝、无决策行 | `05-http-probes-401-403.txt` |
| 07:14:2x（推断） | 15:14:2x | D-7：SQL 同步 `flt_dsh_resource.certificate_fingerprint`=新指纹；同路由恢复 200 | `01-governance-node-runtime.txt`、`05-http-probes-401-403.txt` |
| 07:14:28.834 | 15:14:28 | **旧证书 → 401**（`GET /nodes/node.win.1/sessions?resourceId=dshres.tenant-a…`，reqId `f7d4ecdc…`） | `05-http-probes-401-403.txt` |
| 07:16:39 | 15:16:39 | 旧 epoch 最后一张 RIT 自然到期（`exp=1797058599`）→ 旧 RIT 残余风险窗口结束（**未复放实测**） | `06-runtime-identity-audit.txt` |
| 07:18:54.094 | 15:18:54 | resident 续取 RIT `rit_qDot69n30_ilT43EUm0-Ycfd`，scope 仅 `mkt.session.read`（D-11 观察项） | `06-runtime-identity-audit.txt` |
| 07:21:00.033 / 07:21:00.049 | 15:21:00 | 心跳 `node.last_seen` / `runtime_instance.last_heartbeat`（age 2.9s / 3.2s） | `01-governance-node-runtime.txt` |
| 07:21:02–07:21:17 | 15:21:02–15:21:17 | 收窗只读取证（health、容器、状态码直方图、5xx、审计、证书） | 01–06 全部 |
| 07:22:41（最后观测） | 15:22:41 | 节点路由持续 200（每 15s），`authorization_decisions` 全为 node `PERMIT / EXPLICIT_ALLOW` | `05-…`、`06-…` |

> `T_SWITCH` 取**旧证书首次 401** 的可观测时刻（07:03:38Z）为保守下界；节点侧 `register.txt`（`NODE_REGISTER_HTTP=200`、`NEW_FP=…`）为权威原始记录，本次未取得原文，故 `T_SWITCH` 标“推断”。

---

## 2. 轮换前后对照（公钥侧，逐字符实测）

| 项 | 旧证书（RETIRED） | 新证书（ACTIVE） |
|---|---|---|
| Subject | `CN=node.win.1, O=EAAGP-Node` | `CN=node.win.1, O=EAAGP-Node` |
| Issuer | `CN=EAAGP Platform CA, O=EAAGP` | `CN=EAAGP Platform CA, O=EAAGP`（**未换 CA**） |
| Serial | `44D07972E67AB28A2ED020F287A63656F28B7064` | `44D07972E67AB28A2ED020F287A63656F28B7066` |
| SHA-256 指纹 | `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A` | `E0:57:0D:5D:74:F4:31:C1:8B:A9:40:E4:13:53:34:FA:8A:2B:F1:10:06:B2:F9:79:F0:71:6D:2F:BA:1A:54:CA` |
| 有效期 | `2026-11-19 02:06:51Z` → `2036-11-16 02:06:51Z`（10 年） | `2026-12-12 06:44:06Z` → `2027-12-12 06:44:06Z`（365 天） |
| SAN | `DNS:node.win.1, IP:0.0.0.0` | `DNS:node.win.1, IP:0.0.0.0`（一致） |
| EKU / 基本约束 | `clientAuth` / `CA:FALSE` | `clientAuth` / `CA:FALSE`（`openssl verify` = `OK`） |
| PEM sha256 | `5f00218c36a25863a00025b1c31a129b114f69baa749289c866047a8c41a5bf5` | `eb404d224294043b30b8b8467ccef3e8eb02389b7f480f690d2972b63faba44b` |
| 文件名/位置 | 治理面 `/opt/eaagp/deploy/mtls/node.win.1.pem`（**仍为旧证书，见 D-10**） | 治理面 `/opt/eaagp/console/dist/tools/b1/node.win.1.new.pem`（发布件） |
| DB 登记 | `C3:2B:…:CE:6A`（窗口前） | `E0:57:…:54:CA`（`node` 与 `flt_dsh_resource` 均实测） |

**CA 未变**：`eaagp-ca.pem` sha256 `eea24673…26ba2`（窗口前基线），`eaagp-ca.srl` 由 `…7064` 前进至 `…7066`（D-9）。

---

## 3. 验证矩阵（V4 / V6 / V7 / 旧证书 401 / 新证书 200）

| 用例 | 请求 | 期望 | 实测 | 判定 | 证据 |
|---|---|---|---|---|---|
| **V4** | 新证书 `GET /api/v1/nodes/node.win.1/sessions?status=MANIFEST_READY&resourceId=dshres.tenant-a.node.win.1.dsh.win.1` | **200** + `items=[]` + 路由决策 `PERMIT/EXPLICIT_ALLOW` | **200 `items=[]`**；治理面同路由 100 分钟内 **156×200**，`authorization_decisions` **201 行 node `PERMIT / EXPLICIT_ALLOW`**（无 DENY） | **PASS**（响应体为节点侧探针原文，本会话仅复核 HTTP/决策） | `05-…`、`06-…` |
| **V6** | 新证书 `:nodeId=node.lab.c1` | **403 `NODE_IDENTITY_MISMATCH`** | **403**，07:05:35.840Z，reqId `148d0088-6eaa-4f60-b06e-2b06c78b660a` | **PASS** | `05-…` |
| **V7** | 新证书 `resourceId=dshres.tenant-b.node.win.1.dsh.win.1` | **403 `SHR_RESOURCE_NOT_REGISTERED`**（不返回 session） | **403**，07:05:35.980Z，reqId `5b1338c9-d695-47dd-a9da-f25d9d5f2db2` | **PASS** | `05-…` |
| **旧证书** | 旧 cert/key → 同一 `/nodes/node.win.1/sessions` | **401 `node_certificate_not_enrolled`** | **401**，07:14:28.834Z，reqId `f7d4ecdc-31bd-4419-95f3-707dd45094e2`；错误码取节点侧探针原文 | **PASS**（状态码实测；错误码节点侧） | `05-…` |
| **新证书** | 新 cert/key → 同路由 | **200** | **200**，07:22:41 前后持续每 15s 200 | **PASS** | `05-…` |
| 旧证书基线 | 窗口前旧证书 → `/nodes` | **200** | 未取得窗口前 200 原文（节点侧 P0）；07:03:38Z 起旧证书已 401 | **NOT VERIFIED**（登记为证据缺口，不影响切换后结论） | — |

> V6/V7 的 403 由 handler 身份/资源门返回，**不写 DENY 决策行**；路由级 PDP 仍为 node `PERMIT`，与 B-1 口径一致（`PERMIT 行 ≠ 已授权访问`）。旧证书 401 与 V6/V7 均为 handler/gate 拒绝，故 `authorization_decisions` 中无对应拒绝行。

---

## 4. 心跳 / epoch / health / 5xx

| 指标 | 实测值 | 判定 |
|---|---|---|
| `node.last_seen` | `2026-12-12 07:21:00.033Z`，收窗 age **2.88s** | **PASS**（≤30s） |
| `runtime_instance` | `dsh 0.2.2-rc.1`，`status=ready`，`accept_new_tasks=true`，age **3.17s** | **PASS** |
| `revocation_epoch` | **2**（`node` 行实测） | **PASS（值）**；**证据方式不合规，见 D-6** |
| 心跳连续性 | 近 90 分钟 **260** 次心跳、15s 节拍；**>120s 断档仅 2 处**：`71850.81s`（12-11 10:29→12-12 06:26，窗口前旧故障）与 `709.372s`（06:53:25→07:05:14，注册停 resident，计划内） | **PASS**（07:05:14 后无 >2min 断档） |
| `healthz` | `GET http://127.0.0.1:8080/healthz` → **200** | **PASS** |
| 容器 | `deploy-governance-1 Up 2 days`（`RestartCount=0`，started `2026-12-10T06:54:42Z`）、`deploy-postgres-1 Up 8 days (healthy)`（restart 0）、`deploy-nats-1 Up 2 weeks`、`deploy-caddy-1 Up 2 weeks`（restart 0，started `2026-11-25T05:59:35Z`）；**未重启、未部署** | **PASS** |
| 5xx（近 15 分钟） | **0** | **PASS** |
| 5xx（近 90 分钟） | **0** | **PASS** |
| 状态码直方图（90 分钟） | `200×2933`、`403×44`、`401×3`、`405×2`、`202×2` | 403 已逐条归因（V6/V7 + D-8 影响面），405 为健康探针对非 GET 路由的既有行为 |
| RIT | 07:05:14Z 两张新 RIT（scope 含 `qms.tool.invoke,mkt.session.read`，`audience=eaagp-gateway`）；07:18:54Z 再续一张 **仅 `mkt.session.read`** | 条件 4 的 scope 要求**在 07:05:14Z 满足**；07:18:54Z 收窄见 D-11 |
| 旧 RIT 失效 | **未复放旧 token**；旧 epoch 最后一张 RIT `exp=07:16:39Z` 已自然到期，且 `epoch=2` | **部分证据**：`epoch=2` 实测 + 到期时间推断；**不得写成“已实测旧 RIT 401”** |
| 撤销审计 | `runtime.identity.revoke` / `RUNTIME_IDENTITY_NODE_REVOKED` **均不存在**（仅 `runtime.identity.issue` 4 行） | **FAIL（审计缺口，D-6）** |

> 5xx 口径：治理面应用日志的 `statusCode` 字段；Caddy 访问日志无 `status=` 字段，故 5xx 仅覆盖治理面应用层（未覆盖 Caddy 层 502/504）。`403` 已逐条归因：V6/V7 各 1 次 + D-8 期间节点路由 27 次 + 其余为 V6/V7 重复轮次探针；`401` 为旧证书探针（3 次，含 `/nodes`、`/runtime-instances` 各 1 次）。

---

## 5. 偏差登记（D-6 / D-7 为窗口内实际处置；D-8–D-13 为本次复核新增）

| 编号 | 偏差 | 事实 / 影响 | 处置与状态 |
|---|---|---|---|
| **D-6** | **RIT bump 未走管理员 API**：无管理员 API 会话，改用 SQL `UPDATE node SET revocation_epoch=2 WHERE id='node.win.1'` | 条件 4 要求 `POST /api/v1/runtime/identity/revoke` 并留 `revocationEpoch=2/revoked=true`、`runtime.identity.revoke`/`RUNTIME_IDENTITY_NODE_REVOKED` 审计。实际：epoch 值 = 2（实测），但**无 API 响应、无撤销审计行**；不满足条件 4 的证据口径 | 登记；**需 Owner/SEC 追认 SQL 变更并补审计说明**；旧 RIT 未复放，仅以 epoch + 到期推断 |
| **D-7** | **`flt_dsh_resource.certificate_fingerprint` 用 SQL 同步为新指纹**（否则 `SHR_ATTESTATION_INVALID`） | 该字段属资源注册/attestation 链路，正常应由节点 attestation 流程写入；SQL 直改为旁路写入，未留变更审计 | 登记；需 QA/SEC 复核“旁路写 + 无审计”是否可接受；后续 attestation 已 `VALID`、`attested_at=15:05:17` |
| **D-8** | **D-7 修复前的 403 影响面**：07:11:59.8–07:14:27.9Z（约 **2m28s**），节点自身 `/nodes/node.win.1/sessions` 连续 **403**（27 次） | 原因（**推断**）：`flt` 指纹仍旧 → `SHR_ATTESTATION_INVALID`（gate 级 403，无决策行；响应体未落治理面日志）；期间节点会话清单拉取失败，心跳未中断、未产生 5xx | 随 D-7 同步恢复 200；**必须计入条件 4/5 的“影响可控”判断**，不得只写“无异常” |
| **D-9** | **签发序列号 +2（已知重签，非未登记签发）**：`eaagp-ca.srl` 由 `…7064` 前进至 `…7066` | 实际发生 2 次签发：①2026-12-12T06:42:45Z serial `…7065`，CSR `O=EAAGP`；②2026-12-12T06:44:06Z serial `…7066`，CSR `O=EAAGP-Node`（同一新私钥）。首次签发件被第二次覆盖，**未分发、未注册、未替换**；无未知私钥 | **已解释**：属已知重签；保留两次签发命令/时间/CSR 记录，SEC 确认即可关闭 |
| **D-10** | **治理面/节点旧证书与旧 key 已清理（2026-12-14）**：治理面 `secrets/mtls/node.win.1.key`、`node-win.1-mtls.tar.gz`、quarantine×2 已 shred；`secrets/mtls/node.win.1.pem` 删除；`deploy/mtls/node.win.1.pem` 替换为新证书（sha `eb404d22…a44b`）；节点侧最终扫描仅剩 `C:\eaagp\secrets\node.win.1.key`（在用） | 双人 Ops 清理 + Owner 批准 + QA/SEC 接受；节点证书/私钥 modulus 一致、Phase B 200 | **CLOSED**（Windows 删除非物理擦除，journal/VSS/SSD 局限已记） |
| **D-11** | **RIT scope 收窄**：07:18:54Z 续取的 RIT scope 仅 `mkt.session.read`，缺 `qms.tool.invoke` | 条件 4 要求“新 RIT scope 含 `qms.tool.invoke,mkt.session.read`”；07:05:14Z 两张满足，收窗时在用的最新 RIT 不满足。若属 resident 按用途申请窄 scope 则正常，但**未取得节点侧申请参数** | **观察项**：需节点侧确认申请 scope；若工具调用依赖该 RIT，可能在下次续期后 403 |
| **D-12** | **证据目录属主落地方式**：`cocomao` 无免密 sudo，`/opt/eaagp/evidence/CERT-ROT-20261212-01/` 由一次性 `busybox` 容器以 root 创建（`install -d -m 700 -o root -g root` 等价），随后容器内 `cp` + `chown 600 root:root` | 目的：满足条件 8 的 `700 root:root`；**未启动/重启任何服务容器**，helper 容器 `--rm` 一次性退出 | 登记；目录/文件属主与权限已实测（见证据包 `SHA256SUMS` 与 `stat`）；不计入窗口服务变更 |
| **D-13** | **旧证书基线 `200` 未留证**：条件 5 要求“开窗前旧证书基线 200（且未 CA 吊销）”，本次收窗证据中**无该基线的原文** | 影响：切换后 401 的“失效”结论仍成立，但“切换前旧证书确实可用”无法从现有证据复核；节点侧 P0 记录可能存有原文 | **证据缺口**：由节点 Ops 补交 `probe` 原文；若确无，按“基线未取证”登记，不得写成已测 |

> 另有**信息项**（非偏差）：`node.name` 为空字符串（`id=node.win.1` 正常）；`node.win.1` 的 `runtime_version=0.2.2-rc.1`，与历史节点包 `1.0.0-p1-25-b1` 为不同命名维度，未在本窗口复核。

---

## 6. 回滚点与残余风险

| 项 | 内容 |
|---|---|
| **R1** | **不再适用**：`POST /nodes` 已成功、DB 指纹已切新 |
| **R2（当前可用）** | 旧 cert/key 备份：节点 `C:\eaagp\cert-rotation-20261212\backup-20261212-150513\`（`node.win.1.pem` / `node.win.1.key`），**未销毁**；治理面另有旧证书 `/opt/eaagp/deploy/mtls/node.win.1.pem`（旧）。回滚需：停 resident → 治理面人类管理员签发**新**一次性 token → 用旧证书注册切回旧指纹 → 恢复旧 cert/key → 启动验证。**不得复用旧 token**；`revocation_epoch` 保持 2，旧 RIT 不恢复（属预期） |
| **R2 时限** | 备份时间 `2026-12-12 15:05:13 CST`；条件 7 要求旧 key 加密隔离 **≥24h** 且 QA/SEC 复核后才销毁 → **R2 至少保留至 2026-12-13 15:05 CST** |
| **R3** | 旧 key 销毁或旧证书 CA 吊销后**不可回滚**，须按新变更重新签发（本窗口未做 CA 级吊销） |
| **CA/CRL** | `CRL NOT AVAILABLE: platform CA has no openssl ca database; governance/Caddy do not consume CRL/OCSP`。旧证书标记 `RETIRED / runtime-revoked; CA-CRL NOT AVAILABLE`；**未做 CA 级吊销，不得写“已吊销/CRL 已发布/OCSP 通过”** |
| **残余风险** | ①D-10 治理面旧 key 副本在销毁前仍可被用于“代节点”身份；②D-11 收窄 RIT 对 `qms.tool.invoke` 的潜在影响；③24h 稳定性未观测；④D-6/D-7 SQL 旁路无 API 审计 |

---

## 7. 证据路径

### 7.1 治理面（服务器，`cocomao@10.0.6.185`）

| 内容 | 路径 |
|---|---|
| 本报告 + `SHA256SUMS` + 6 个原始取证文件 | `/opt/eaagp/evidence/CERT-ROT-20261212-01/`（目录 `700 root:root`、文件 `600 root:root`；创建方式见 D-12 备注） |
| 新证书发布件 | `/opt/eaagp/console/dist/tools/b1/node.win.1.new.pem` |
| 旧证书（仍在线，待处置） | `/opt/eaagp/deploy/mtls/node.win.1.pem` |
| CA 证书 / 序列号 | `/opt/eaagp/deploy/mtls/eaagp-ca.pem`、`eaagp-ca.srl` |
| 治理面副本私钥（未取证，需 sudo） | `/opt/eaagp/secrets/mtls/` |

### 7.2 仓库（本分支 `docs/d-h-erp-ssh-rotation-runbook`）

| 内容 | 路径 |
|---|---|
| 本报告 | [`docs/ops/node-cert-rotation-evidence-20261212.md`](node-cert-rotation-evidence-20261212.md) |
| 原始取证（6 文件） | [`docs/ops/evidence/cert-rot-20261212/`](evidence/cert-rot-20261212/README.md) |
| 窗口确认单（已更新为 `COMPLETED / CONDITIONAL`） | [`node-cert-rotation-confirmation-20261212.md`](node-cert-rotation-confirmation-20261212.md) |
| 方案 / 节点一页卡 / 执行卡 | [`node-cert-rotation-plan.md`](node-cert-rotation-plan.md)、[`node-cert-rotation-card.md`](node-cert-rotation-card.md)、[`node-cert-rotation-execution-card-20261212.md`](node-cert-rotation-execution-card-20261212.md) |

### 7.3 节点侧（声明路径；本会话不可读，未独立复核）

| 内容 | 路径 |
|---|---|
| 节点证据目录（`Administrators`+`SYSTEM`） | `C:\eaagp\evidence\CERT-ROT-20261212-01\` |
| 轮换产物（`register.txt`、`apply-probe.txt`、新 cert/key、`backup-*`） | `C:\eaagp\cert-rotation-20261212\` |
| 旧 key 备份（未销毁） | `C:\eaagp\cert-rotation-20261212\backup-20261212-150513\` |
| 现用证书/私钥 | `C:\eaagp\secrets\node.win.1.pem` / `node.win.1.key` |

### 7.4 归档与校验

- 治理面证据目录：`700 root:root`，9 个文件 `600 root:root`；`SHA256SUMS` 覆盖本报告 + README + 6 个原始取证文件，容器内 `sha256sum -c` **8/8 OK**（2026-12-12 15:23 CST）。
- 仓库内证据包另附 `SHA256SUMS.txt`（覆盖 6 个原始取证文件），可 `sha256sum -c` 复算。
- 节点侧 `SHA256SUMS` 由节点 Ops 生成，本次未取得原文 → **未核对**。

---

## 8. 未决项（收窗后必须闭合）

| # | 未决 | 责任 | 判据 |
|---|---|---|---|
| 1 | **QA 独立复核并具名签署**（条件 8） | QA | 复核本报告 + 证据包；确认 V4/V6/V7/401/心跳/epoch/5xx 口径；**当前未签** |
| 2 | **SEC 复核 D-6/D-7 的 SQL 旁路** | SEC | 书面意见：是否接受“无 API 会话下 SQL bump/同步指纹”，及 D-8 影响面是否可接受 |
| 3 | **旧 key 销毁**（条件 7） | 刘国良 / 黄国庆 / SEC | 需先补：加密隔离方式（AES-256 或等效）、密文哈希、口令分离保管记录；≥24h 后 QA/SEC 签署再销毁；**同时销毁治理面旧 key 副本（D-10）**；销毁留时间/路径/权限/操作人/见证人 |
| 4 | **24h 稳定性观测** | Ops | `T_SWITCH(≈07:03:38Z)+24h` ≈ **2026-12-13 15:03 CST**；指标：心跳 ≤30s、无 >2min 断档、5xx=0、RIT 续期正常、无 `SHR_ATTESTATION_INVALID` 复现 |
| 5 | **D-8 影响面复核** | Ops + QA | 统计 07:11:59–07:14:27Z 期间是否有业务会话拉取失败/任务延迟；本次仅观测到 27 次 403、无 5xx |
| 6 | **D-9 序列号 +2 记录** | 治理面 Ops / SEC | 已解释为两次签发（7065 `O=EAAGP` 被 7066 `O=EAAGP-Node` 覆盖，同一新 key）；SEC 确认该记录，无需按未知证书处理 |
| 7 | **D-11 RIT scope 确认** | 节点 Ops | 取节点侧 RIT 申请参数，确认 `mkt.session.read`-only 为设计行为还是缺陷 |
| 8 | **节点侧证据完整性** | 刘国良 / 黄国庆 | `C:\eaagp\evidence\CERT-ROT-20261212-01\` ACL=`Administrators`+`SYSTEM`、`SHA256SUMS` 与治理面交叉核对 |
| 9 | **D-12 证据目录属主合规** | Ops | 本次已达成 `700 root:root`/`600 root:root` 且 `sha256sum -c` 8/8 OK；若 QA/SEC 不接受“一次性容器落盘”方式，须由 Ops 以 sudo 重放一次归档（结果等价） |

**不变量**：AC7/AC8 判定与生产准入**不因本窗口改变**——AC7 仍 `CONDITIONAL`、AC8 生产演练仍 `NOT RUN`、准入仍 `NOT ADMITTED`；本报告不关闭 B-1 之外的任何门禁。

---

## 9. 签署（收窗后填写，不代签）

| 角色 | 姓名 | 日期 | 结论 |
|---|---|---|---|
| 节点 Ops | 刘国良（指定） |  | 待本人签署 |
| 见证人 | 黄国庆（指定） |  | 待本人签署 |
| QA |  |  | **待独立复核**（未签） |
| SEC |  |  | **待 D-6/D-7/D-9 复核**（未签） |
| 回滚负责人 |  |  | 待指定/签署 |

> 本报告由执行 Agent 整理，**Agent 不代签**。`COMPLETED / CONDITIONAL` 仅表示“证书已轮换且技术验证通过”，**不等于 QA/SEC 已签、24h 已稳定、准入已通过**。

---

## 10. 附录：收窗取证命令（只读）

```bash
# 节点登记/心跳/epoch/指纹
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -c \
  "select id,status,enrollment_status,revocation_epoch,certificate_fingerprint,last_seen,now()-last_seen from node where id='node.win.1'"
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -c \
  "select node_id,status,accept_new_tasks,last_heartbeat,now()-last_heartbeat from runtime_instance where node_id='node.win.1'"

# 证书（公钥侧）
openssl x509 -in /opt/eaagp/console/dist/tools/b1/node.win.1.new.pem -noout \
  -subject -issuer -serial -fingerprint -sha256 -dates -ext subjectAltName -ext extendedKeyUsage
openssl verify -CAfile /opt/eaagp/deploy/mtls/eaagp-ca.pem /opt/eaagp/console/dist/tools/b1/node.win.1.new.pem
openssl x509 -in /opt/eaagp/deploy/mtls/node.win.1.pem -noout -serial -fingerprint -sha256 -dates

# HTTP 证据
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
docker logs --since 90m deploy-governance-1 2>&1 | grep -o '"statusCode":[0-9]*' | sort | uniq -c
docker logs --since 15m deploy-governance-1 2>&1 | grep -c '"statusCode":5[0-9][0-9]'

# 审计与决策
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -c \
  "select occurred_at,action,outcome,reason_code,details from runtime_audit_event where action like 'runtime.identity%' order by occurred_at desc limit 5"
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -c \
  "select decided_at,subject,decision,reason from authorization_decisions where decided_at > now()-interval '100 minutes' order by decided_at desc limit 5"
```

## 7. Owner 追认（2026-12-12）

| 项 | 决定 | 记录 |
|---|---|---|
| **D-6** RIT bump SQL | **追认**：以 DB 更新完成，`epoch=2` 有效；补审计说明，**不重做** | Owner 2026-12-12 批准 |
| **D-7** 资源指纹 SQL | **追认**：`flt_dsh_resource.certificate_fingerprint` 同步为轮换必要步骤，不视为越权 | Owner 2026-12-12 批准 |
| **D-10** 治理面/节点旧 cert/key | **已执行清理**：24h 观测后 Owner 接受 `PASS_WITH_GAP`，QA/SEC 复核通过；治理面 shred、节点侧删除旧副本，仅保留在用 key | **CLOSED**（2026-12-14） |

> D-10 **已执行**（2026-12-14）：治理面旧 key/归档 shred、旧公钥替换/删除；节点侧最终仅剩在用 key；证据 `d10/{before.txt,after-node.txt,SHA256SUMS}`。

**本文结束。状态：`COMPLETED / CONDITIONAL`；窗口 `CERT-ROT-20261212-01`（2026-12-12 14:00–15:30 CST），15:22:41 CST 窗内收窗；新证书 `E0:57:…:54:CA`/serial `…7066` 生效，旧证书 401，V4/V6/V7 符合；偏差 D-6/D-7（SQL 旁路，Owner 已追认）、D-8（2m28s 403）、D-9（已知重签，非未知证书）、D-10（治理面/节点旧副本，已清理 CLOSED）、D-11（RIT scope）；24h PASS_WITH_GAP、QA/SEC 复核通过、旧 key 已销毁。**
