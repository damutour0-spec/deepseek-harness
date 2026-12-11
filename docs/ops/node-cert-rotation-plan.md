# node.win.1 客户端证书轮换方案（B-1 后 / 前置已满足 / PREPARED / NOT RUN）

> **2026-12-11 20:25 CST 更新（Owner 最终决定 A）：窗口恢复为 2026-12-12 14:00–15:30 CST、窗口 ID `CERT-ROT-20261212-01`（B 期间临时使用的 `CERT-ROT-20261211-01` 停用）；今晚不签发/不生成 CSR/不 bump RIT；9 项条件保留、命令模板不变。窗口前须先由刘国良在 12-12 13:45 CST 前恢复节点心跳（2026-12-11 晚只读预检发现心跳自 18:29 CST 停），否则 S0。执行以[执行确认单](node-cert-rotation-confirmation-20261212.md)与[节点侧一页卡](node-cert-rotation-card.md)为准。**

- 状态：**PREPARED / NOT RUN**（只准备，不执行）；**B-1 前置已满足**（`T_switch` + 24h PASS，2026-12-11）；**建议窗口 2026-12-12 14:00–15:30 CST**
- 日期：2026-12-09（初稿）；**2026-12-11 更新**（B-1 关闭状态、当前节点事实、窗口建议）
- 授权：Human 已授权 **B-1 后轮换 `node.win.1` 证书**；本文只准备方案，**未签发、未吊销、未替换、未重启、未改库、未改 CA**。窗口本身仍需 Human 书面批准（§0.0 前置清单）。
- 配套一页卡（节点侧 Ops）：[`node-cert-rotation-card.md`](node-cert-rotation-card.md)（已发布到 `/opt/eaagp/console/dist/tools/b1/`，2026-12-11）。
- 执行位置：治理面 `EAAGP`（`10.0.6.185`，只读核对）+ 节点 `node.win.1` 本机（管理员 PowerShell）。**节点私钥只允许在节点本机生成/保存**。
- 关联：[B-1 部署包](b-1-deploy-package.md)、[B-1 执行证据（ABORTED @ S4）](b-1-deployment-evidence-20261209.md)、[B-1 24h 观测验收](b-1-24h-acceptance-20261211.md)、[B-1 节点侧 Ops 一页卡](b-1-node-side-ops-card.md)、[本方案节点侧一页卡](node-cert-rotation-card.md)、[mTLS 私钥保管复核](mtls-private-key-custody-review.md)、[私钥驻留处置记录](mtls-key-custody-action-20261209.md)。

> **一句话：本方案默认只轮换 `node.win.1` 的客户端叶证书（同一 EAAGP Platform CA），由治理面人类管理员签发一次性 enrollment token，节点用“新证书 + token”执行 `POST /api/v1/nodes` 切换 DB 指纹，节点侧替换 cert/key 后重启 resident；旧证书在运行期立即 401，CA 级 CRL 当前不可用。SEC 2026-12-09 评估结论为“无需换 CA（有条件）”；若触发 §10.3 升级条件，本方案停止，转 CA 迁移窗口。**

## 0.0 2026-12-11 更新：B-1 前置已满足 / 窗口建议

### 0.0.1 B-1 已完成（`T_switch` + 24h PASS）

| 项 | 事实 | 证据 |
|---|---|---|
| `T_switch` | **`2026-12-10T07:31:33Z`**（= 15:31:33 CST；首个 nodes 路由 `PERMIT`） | [b-1-24h-acceptance-20261211.md](b-1-24h-acceptance-20261211.md) §1 |
| 24h 观察 | `2026-12-10T07:31:33Z` → `2026-12-11T07:31:33Z`（连续 24h，未拼接） | 同上 §2 |
| O1–O8 | **全部 PASS**：新路由 `DENY=0`、`PERMIT` 5,762（严格）/5,777（封版）、max lag 15.650s、5xx/503 `0/0`、legacy 新行 0、主体仅 `node.win.1/node/tenant-a`、心跳 8,637×2 全 PERMIT、env/compose/health/restart/migrations/policy 未漂移 | 同上 §2、§5.1 |
| 节点包 | 生产节点已装 **`1.0.0-p1-25-b1`**（zip `da353ff1…67ccb` / 207,318 B）；`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env` | [b-1-deployment-evidence-20261210b.md](b-1-deployment-evidence-20261210b.md) §10.1.1（N1/N5） |
| 会话路由 | **`SESSION_PENDING_ROUTE=nodes` 恰 1 行**（UTF-8 no BOM），24h 内未回退 legacy | 同上 N5/N7、24h 报告 O5 |
| 边界（不得夸大） | AC7-08/09（B-1 侧）为 **`CONDITIONAL`（代理复核）**；AC8 生产回滚演练 **`NOT RUN`**；C 类 `N/A`；**生产准入 `NOT ADMITTED`** | [b-1-ac7-ac8-signoff-20261211.md](b-1-ac7-ac8-signoff-20261211.md) |

> G0 的“B-1 已完成验收（含 24h 观察）+ 节点 p1-25-b1 已安装”**已满足**。AC7 具名 QA/SEC、AC8 生产演练、`AUTHZ_PEP_MODE=enforce`、生产准入是**独立门禁**，不属于本证书轮换窗口，也不因本窗口通过而关闭。

### 0.0.2 当前节点/证书事实（2026-12-11 09:11–09:13Z 只读复核）

| 项 | 当前值 |
|---|---|
| 节点 / 租户 / 状态 | `node.win.1` / `tenant-a` / `registered` + `enrolled` |
| `certificate_fingerprint`（DB） | `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A` |
| `revocation_epoch` | **`1`**（本轮若执行 RIT bump → `2`） |
| `last_seen` | `2026-12-11T09:12:06Z`（心跳新鲜） |
| 证书 Subject / Issuer | `CN=node.win.1, O=EAAGP-Node` / `CN=EAAGP Platform CA, O=EAAGP` |
| 证书 Serial | `44:D0:79:72:E6:7A:B2:8A:2E:D0:20:F2:87:A6:36:56:F2:8B:70:64` |
| 有效期 | `notBefore=2026-11-19T02:06:51Z` / `notAfter=2036-11-16T02:06:51Z` |
| 节点包 / 路由 | `1.0.0-p1-25-b1`；`SESSION_PENDING_ROUTE=nodes`；`NODE_ID=node.win.1`；`INSTANCE_ID=dsh.win.1` |
| CA 证书 sha256 | `eea246733955a63b2391d617e06f15c7db1b2b98689f3415b0bf759f33b26ba2`（`deploy/mtls/eaagp-ca.pem` 与 `deploy/certs/eaagp-ca.pem` 同字节） |
| CA 序列号文件 | `/opt/eaagp/deploy/mtls/eaagp-ca.srl`，sha256 `41276aec31ac35779903eea03f500fcfec3f4b99246578f696d6129520e64f6e`，当前值 `44D07972E67AB28A2ED020F287A63656F28B7064`（= 旧证书 serial），`644 root:root` |
| 治理面运行态 | `healthz=200`；`deploy-governance-1` running / restart **0**（started `2026-12-10T06:54:42Z`）；`deploy-caddy-1` up 2 weeks |

- 复核方式：治理面 SSH **只读**（`healthz`、`docker ps/inspect`、DB `SELECT`、`openssl x509`、`sha256sum`、`stat`）；**未读取任何私钥、未改任何文件/DB/容器**。私钥目录 `/opt/eaagp/secrets/mtls/` 为 `700 root:root`，`cocomao` 无读取权限（`stat` 返回 `Permission denied`，符合预期）。
- 与 2026-12-09 初稿相比：指纹、serial、CA、trust_pool **均未变**；变化仅“节点包 p1-24 → p1-25-b1、路由 legacy → nodes、B-1 从 ABORTED 变为 24h PASS”。

### 0.0.3 建议窗口与开窗前必须取得的 Human 批准项

| 项 | 建议 / 状态 |
|---|---|
| 窗口 | **2026-12-12（周六）14:00–15:30 CST**（90 分钟；节点中断预计 5–15 分钟；治理面不重启） |
| 与 SEC 30 天接受期 | 在 `2027-01-08` 之前，满足 SEC 2026-12-09 结论 A 的时限要求 |
| 前置 1：Human 批准 | **需 Human 书面批准**窗口、范围（只换叶证书/同一 CA）、RIT bump、旧密钥销毁时点 |
| 前置 2：节点侧 Ops | 刘国良现场（管理员 PowerShell）+ 具名见证人；`node.win.1` 无远程入口 |
| 前置 3：RIT bump 预授权 | `POST /api/v1/runtime/identity/revoke`（admin/tenant admin），`revocation_epoch 1→2`；未批准则跳过并登记残余风险 |
| 前置 4：旧证书失效确认 | 开窗前确认旧证书仍可用（基线 `200`）且**未** CA 吊销；切换后以 `401 node_certificate_not_enrolled` 为运行期失效证据 |
| 前置 5：CRL NOT AVAILABLE 接受 | 平台 CA 无 CA database、治理面/Caddy 不消费 CRL/OCSP；Human 书面接受“CA 级吊销本窗口不可执行” |
| 前置 6：证据封存 | 治理面 `700 root:root` + 节点 Administrators/SYSTEM；`SHA256SUMS`；私钥/token/`resident.env` 全文不入库、不入聊天 |

> **本节只更新前置与建议窗口；P0–P7、R1–R3 命令仍是方案模板，未执行。** 窗口执行以 [`node-cert-rotation-card.md`](node-cert-rotation-card.md) 为准。

---

## 0. 结论、边界与红线

1. **本次轮换不是到期驱动**：当前证书 `notAfter=2036-11-16T02:06:51Z`，距到期约 9.9 年。触发原因是 **2026-11-19→2026-12-09 私钥材料在治理面被共享运维账号 `cocomao` 可读**（节点私钥至少 3 份副本、CA 私钥同目录 600 `cocomao`）；2026-12-09 14:19 已迁移到 `700 root:root` / `600 root:root`，但**未轮换**。
2. **默认只换叶证书，不换 CA**：SEC 2026-12-09 评估结论为 **A（无需换 CA，有条件）**；新证书仍由 `EAAGP Platform CA` 签发，CN/SAN 保持 `node.win.1`，Caddy 的客户端 CA 信任池不变。若触发 §10.3 升级条件，本方案停止并转 CA 迁移。
3. **运行时“吊销”= DB 指纹切换**：当前治理面按 `node.certificate_fingerprint` 映射节点身份；新证书注册成功后，旧证书立即 `401 node_certificate_not_enrolled`。CA 侧 CRL/OCSP **当前没有实现/没有 CA database**，不得把“已吊销/已 CRL”写成已验证。
4. **新私钥只在节点生成**：治理面只接收 CSR（公钥）并签发证书；**禁止**把节点新私钥、`resident.env` 全文、enrollment token 复制到治理面、聊天、工单或证据包。
5. **B-1 前置（2026-12-11 已满足）**：生产节点已装 `1.0.0-p1-25-b1`，`T_switch=2026-12-10T07:31:33Z`，24h 观察（至 `2026-12-11T07:31:33Z`）O1–O8 **PASS**（§0.0.1）。B-1 2026-12-09 窗口的 ABORTED/R3 残留已由 2026-12-10 窗口覆盖并关闭。**本窗口只做证书轮换，不重做/不混入 B-1 变更**。
6. **不执行**：本文所有命令均为方案，未在本次会话执行；节点侧不可达，节点事实以既有证据为准，窗口前必须在节点本机复核。

### 0.1 步骤总览

| # | 阶段 | 关键动作 | 停止点 |
|---|---|---|---|
| 1 | 前置 | G0–G7：B-1 关闭/p1-25-b1 已装、CA 评估结论、窗口授权、双人、回滚就绪 | S0 |
| 2 | 节点准备 | 节点生成新 RSA key + CSR；私钥不出节点 | S1 |
| 3 | 治理面签发 | 校验 CSR；用 Platform CA + 显式 `-CAserial` 签发新叶证书；验证链/序列号/指纹 | S2 |
| 4 | 切换 | 停 resident；治理面**人类管理员**签发一次性 token；节点用**新证书 + token** `POST /nodes` 切指纹；可选 RIT epoch bump；替换 cert/key；启动 resident | S3–S5 |
| 5 | 验证 | 新证书 mTLS 200、旧证书 401、心跳/RIT/DB 一致；15–30 分钟 + 24h 观察 | S6 |
| 6 | 吊销/CRL | 运行期失效已由指纹切换实现；CA 级 CRL 当前 `NOT AVAILABLE`，不得伪造 | S7 |
| 7 | 清理 | 24h 后销毁旧 key/治理面副本；更新台账；见证/QA/SEC 签署 | S7/S8 |
| 8 | 回滚 | R1（未切换）/R2（已切换、旧 key 未销毁）/R3（不可回滚） | 任意 |

---

## 1. 现状（只读核对：2026-12-09 14:31–14:35 CST 初稿；2026-12-11 09:11–09:13Z 复核）

> 本节表格保留 2026-12-09 初稿值；**2026-12-11 复核确认所有证书/CA/指纹字段未变**，节点包与 B-1 状态以 §0.0.1/§1.3 为准。复核差异只写在对应小节。

### 1.1 节点身份与证书

治理面 DB 只读查询（`deploy-postgres-1` / `mfg_governance`）与治理面主机 `openssl x509` 结果：

| 项 | 当前值 |
|---|---|
| 节点 ID / 租户 | `node.win.1` / `tenant-a` |
| 节点状态 / 注册状态 | `registered` / `enrolled` |
| `revocation_epoch` | `1` |
| `last_seen` | `2026-12-09T06:33:05Z`（14:33 CST，心跳正常） |
| `created_at` | `2026-11-19T02:43:08Z` |
| 证书 Subject | `CN = node.win.1, O = EAAGP-Node` |
| 证书 Issuer | `CN = EAAGP Platform CA, O = EAAGP` |
| 证书序列号 | `44:D0:79:72:E6:7A:B2:8A:2E:D0:20:F2:87:A6:36:56:F2:8B:70:64` |
| 证书有效期 | `notBefore=2026-11-19T02:06:51Z` / `notAfter=2036-11-16T02:06:51Z` |
| 证书 SHA-256 指纹 | `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A` |
| 公钥 / 密钥算法 | RSA 2048（私钥标记 PKCS#8，见 custody 记录） |
| Key Usage / EKU | `digitalSignature,keyEncipherment` / `TLS Web Client Authentication` |
| SAN | `DNS:node.win.1, IP Address:0.0.0.0` |
| 节点私钥路径（目标） | `C:\eaagp\secrets\node.win.1.key` |
| 节点证书路径（目标） | `C:\eaagp\secrets\node.win.1.pem` |
| 节点校验服务端的 CA | `C:\eaagp\secrets\server-ca.pem`（DigiCert Global Root G2，非客户端 CA） |

> **2026-12-11 复核**：`last_seen` 现为 `2026-12-11T09:12:06Z`；指纹、serial、Subject/Issuer、SAN、有效期、`revocation_epoch=1` 与上表逐项一致（DB 指纹与证书指纹仍相等）。
>
> 节点侧实际文件名/路径由 `resident.env` 的 `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE` 决定。上面的 `node.win.1.*` 是 2026-11-26 迁移证据与 N7 兜底路径；**窗口 P0 必须在节点本机按实际配置复核**，不得只按本文路径操作（2026-12-10 已证实 `RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`）。

### 1.2 签发 CA 与信任链

| 项 | 当前值 |
|---|---|
| CA Subject | `CN = EAAGP Platform CA, O = EAAGP`（自签，`CA:TRUE`） |
| CA 证书 SHA-256 指纹 | `02:C7:4D:BB:0C:19:65:F9:D9:7E:50:9C:CB:6E:F9:AA:EF:0B:B2:85:DF:3E:DF:44:7B:C1:84:41:FD:FD:01:60` |
| CA 证书序列号 | `58:44:0D:9F:60:3B:BC:2F:50:52:13:AA:14:1F:9D:E5:58:E6:2E:EC` |
| CA 有效期 | `notBefore=2026-11-19T02:06:51Z` / `notAfter=2036-11-16T02:06:51Z` |
| CA 密钥 | `RSA 4096`，`/opt/eaagp/secrets/mtls/eaagp-ca.key`，`600 root:root`（迁移后） |
| CA 证书（治理面） | `/opt/eaagp/secrets/mtls/eaagp-ca.pem`，`644 root:root` |
| CA 序列号状态文件 | `/opt/eaagp/deploy/mtls/eaagp-ca.srl`，`644 root:root`（**签发时必须显式 `-CAserial` 指向它**） |
| Caddy 客户端 CA 信任池 | `/opt/eaagp/deploy/certs/eaagp-ca.pem`，文件 sha256 `eea246733955a63b2391d617e06f15c7db1b2b98689f3415b0bf759f33b26ba2`，与 `deploy/mtls/eaagp-ca.pem` **同字节** |
| Caddy 配置 | `/opt/eaagp/deploy/Caddyfile.4433`，`eaagp.lcetron.com:4433` 的 `tls { client_auth { mode request; trust_pool file /etc/caddy/certs/eaagp-ca.pem } }` |
| 治理面 mTLS 终止点 | Caddy 4433 终止 TLS，并把 `X-Client-Cert-Fingerprint` 转发给 governance；governance 容器当前**没有** `MTLS_CA_FILE` / `TLS_CERT_FILE` 环境变量（`RUNTIME_IDENTITY_MODE=enforce`） |
| 服务端证书（不轮换） | `*.lcetron.com`，Issuer `GeoTrust G2 TLS CN RSA4096 SHA256 2022 CA1`，`notAfter=2027-03-20T23:59:59Z` |

**含义**：

- 只换叶证书（同一 CA）→ Caddy trust_pool、节点 `server-ca.pem`、服务端证书都**不需要改**；只需换节点客户端 cert/key + DB 指纹。
- 换 CA → 必须同时改 Caddy trust_pool（建议新旧 CA bundle 过渡）、节点信任链/证书链、可能改治理面直连 mTLS 配置；属于另一个变更窗口（§10）。

### 1.3 节点包 / B-1 状态（重要前置）

| 项 | 当前事实 |
|---|---|
| 目标 B-1 节点包 | `eaagp-node-pkg-1.0.0-p1-25-b1.zip`，sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`，`207,318 B`，72 文件 |
| 发布状态 | 已构建/校验/发布到 `/opt/eaagp/console/dist/tools/`；URL 实测 200 / `application/zip` |
| 生产节点当前包 | **`1.0.0-p1-25-b1`（已安装并运行，2026-12-10）**；`MANIFEST.package.version=1.0.0-p1-25-b1`；`node-agent/package.json` 仍显 `1.0.0-p1-24` 属已知标注差异，不是失败 | 24h 证据 N1/N5 |
| B-1 当前状态 | **24h 观察 PASS**：`T_switch=2026-12-10T07:31:33Z` → `2026-12-11T07:31:33Z`，O1–O8 全达标；`SESSION_PENDING_ROUTE=nodes` 生效且 24h 未回退；2026-12-09 的 ABORTED @ S4 已被 2026-12-10 窗口取代 | [b-1-24h-acceptance-20261211.md](b-1-24h-acceptance-20261211.md) |
| 本方案开窗前条件 | **已满足（2026-12-11）**：B-1 24h PASS + p1-25-b1 已安装 + 节点 `ready`/心跳正常。仍需 §0.0.3 的 6 项窗口前置（Human 批准等） | §0.0.1 / §0.0.3 |

> 2026-12-10 窗口的节点侧差异（实际 `RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`、`SESSION_PENDING_ROUTE` 首次未生效后重做）只影响 P0/P4 的路径与任务名取值，不改变本方案步骤。

### 1.4 私钥驻留与暴露时间线（轮换理由）

| 时间（CST） | 事实 | 证据 |
|---|---|---|
| 2026-11-19 02:06:51Z | 平台 CA 与 `node.win.1` 证书生成；证书/CA 均 10 年有效 | 治理面 `openssl x509`（本次只读） |
| 2026-11-19 → 2026-12-09 14:19 | `node.win.1.key` 与 `eaagp-ca.key` 位于 `/opt/eaagp/deploy/mtls/`，`600 cocomao:cocomao`；节点私钥另有 2 份 `/tmp` 副本，均可被 `cocomao` 读取 | [保管复核](mtls-private-key-custody-review.md) §1/§7；[处置记录](mtls-key-custody-action-20261209.md) §1/§7 |
| 2026-12-09 14:19–14:21 | 3 个含私钥文件迁入 `/opt/eaagp/secrets/mtls/`（`700 root:root`，私钥 `600 root:root`）；2 份 `/tmp` 副本隔离；原目录只留公钥材料 | 同上 §3/§4/§7 |
| 2026-12-09 14:23 | 迁移后 `healthz=200`、容器未重启、节点心跳正常；**密钥/证书字节未变，未轮换** | 同上 §6 |
| 2026-12-09 14:25 | 复核结论：`cocomao` 共享账号 + docker 组等价 root，建议 **A（迁移 + 轮换 + 删除副本）**；是否轮换 CA 由 SEC/Human 决定 | [保管复核](mtls-private-key-custody-review.md) §4/§5/§8 |
| 2026-12-09 | SEC 评估结论：**无需换 CA（有条件）**；第一优先级是轮换节点证书；给出升级条件与 30 天风险接受有效期 | [`sec-ca-key-exposure-assessment.md`](sec-ca-key-exposure-assessment.md) §0/§4/§6/§8 |

**结论**：本次轮换的**最低目标**是让旧节点私钥不再能作为 `node.win.1` 认证。SEC 已判定当前**不需要换 CA**，但该结论是**有条件风险接受**（§10）；若 §10.3 任一升级条件成立，本方案停止并转 CA 迁移。仅换叶证书不能关闭“CA 私钥已泄露”的风险。

### 1.5 已确认 / 未确认

| 类别 | 状态 |
|---|---|
| 治理面证书/CA/DB/信任池/服务健康 | **已只读实测**（2026-12-09 14:31–14:35 CST；**2026-12-11 09:11–09:13Z 复核一致**，见 §0.0.2） |
| 节点当前包 / B-1 状态 | **已确认（证据）**：`1.0.0-p1-25-b1` 已安装；`T_switch`+24h PASS；本次未登录节点复跑，窗口 P0 仍须现场复核 |
| CA 评估结论 | **已归档**：SEC 2026-12-09 结论 A（无需换 CA，有条件）；前提/升级条件/30 天风险接受见 §10 |
| 节点 `RESIDENT_CONFIG` 路径 | **已确认（证据）**：`C:\eaagp\secrets\resident.env`（B-1 N5 实际加载路径）；窗口 P0 再确认 |
| 节点 `resident.env` 全文、任务名、`C:\eaagp\secrets` ACL | **NOT VERIFIED**（节点不可达；窗口 P0 必须复核；任务名按 `MfgDshNodeAgent*` 现场确认） |
| 节点当前 cert/key 文件哈希 | **NOT VERIFIED**（同上） |
| CA 私钥是否曾离开治理面/是否被复制 | **NOT VERIFIED**；不能凭迁移记录断定未泄露 |
| CRL/OCSP 能力 | **不存在/未实现**（§6.7、§10） |

---

## 2. 变更范围与目标态

### 2.1 范围内

1. 在节点本机生成**新 RSA 私钥 + CSR**（私钥不离开节点）。
2. 治理面用 `EAAGP Platform CA` 签发**新客户端叶证书**（同一 CA、CN/SAN 保持 `node.win.1`）。
3. 由治理面**人类管理员**（SSO，非节点证书）签发一次性 `enr.` enrollment token；节点用**新证书 + 该 token**调用 `POST /api/v1/nodes`，把 `node.certificate_fingerprint` 切到新指纹（**不直接 SQL 改**）。
4. 节点替换 `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` 指向的 cert/key，重启 resident，验证 mTLS / RIT / 心跳。
5. 建议并（经 Human 批准后）执行 **RIT 节点撤销**（`node.revocation_epoch+1`），使旧 key 可能换取的 RIT 立即失效。
6. 清理治理面旧节点私钥副本/旧分发包/隔离副本；旧证书在 CA 侧按能力处理（当前只能记“运行期失效 + CA 级 CRL NOT AVAILABLE”）。

### 2.2 目标态

| 对象 | 目标值 |
|---|---|
| 节点身份 | `node.win.1` / `tenant-a` 不变 |
| 证书签发者 | 仍是 `EAAGP Platform CA`（默认；换 CA 见 §10） |
| 证书 Subject/SAN | `CN=node.win.1, O=EAAGP-Node`；`DNS:node.win.1`（保留/按 CA 策略） |
| 证书指纹 | 新指纹（与旧指纹不同；窗口内记录） |
| DB `certificate_fingerprint` | 新指纹（由 `POST /api/v1/nodes` 写入） |
| 旧证书 | 运行期 `401`；CA 级吊销按 §6.7 记录（当前 CRL 不可用） |
| 旧节点私钥 | 节点活动路径移除；治理面副本销毁/隔离；按保留策略删除 |
| Caddy trust_pool | 不变（同一 CA） |
| 服务端证书 | 不变（DigiCert 通配符证书） |
| `RUNTIME_IDENTITY_MODE` | 保持 `enforce`，不改 |
| Policy / env / compose / 迁移 | **不变**；本窗口不写 policy、不部署治理面 |

### 2.3 明确不做（non-goals）

- 不换 CA、不导入企业 CA 作为客户端证书签发者（除非触发 §10.3 升级条件；那时本方案停止）。
- 不轮换服务端 `*.lcetron.com` 证书，不改 Caddy 4433/8080 监听。
- 不实现 CRL/OCSP、不改 `tls.ts`/Caddy 的吊销校验。
- 不升级节点包（p1-25-b1 由 B-1 负责）、不改 B-1 policy、不改 `SESSION_PENDING_ROUTE`。
- 不轮换 RIT 签名密钥（`RUNTIME_IDENTITY_*` 是另一套密钥；本方案只做节点 RIT epoch 撤销）。
- 不把本窗口当作生产准入；生产准入仍按既有 gate 单独审批。

---

## 3. 前置条件与决策门（G0–G7）

> 任一 G 不满足 → **S0 停止**，不开窗。每项必须有书面/可复核证据，不得口头“应该没问题”。

| 门 | 条件 | 复核人 | 不满足时的动作 |
|---|---|---|---|
| **G0 B-1 关闭** | **已满足（2026-12-11）**：B-1 24h 观察 PASS（`T_switch=2026-12-10T07:31:33Z` → `2026-12-11T07:31:33Z`，O1–O8）；节点包 `1.0.0-p1-25-b1` 已安装；节点在线/心跳正常；无未关闭的 S4/回滚残留。边界：AC7 具名 QA/SEC、AC8 生产演练、生产准入是独立门禁，不阻塞本窗口也不因本窗口关闭 | 治理面 Ops + 见证人 | 若复核实测不符 → S0；先修 B-1 事实，不带病开窗 |
| **G1 CA 评估结论** | SEC 2026-12-09 结论为 **A：保留 Platform CA、只换节点证书**（有条件）；Human 确认接受 §10 前提与 30 天风险接受；若触发 §10.3 升级条件 → 本方案停止，转 CA 迁移 | Human + SEC | 结论不成立/条件不满足 → 只准备，不开窗 |
| **G2 窗口授权** | Human 批准窗口、范围、RIT epoch 撤销、旧密钥销毁；指定操作人/见证人/CA 操作人/回滚负责人 | Human | 无签字 → 不开窗 |
| **G3 节点可达/可维护** | 管理员 PowerShell 可登录 `node.win.1`；计划任务名已确认；无 RUNNING/STARTED TaskRun；磁盘/备份空间足够 | 节点 Ops + 见证人 | 节点不可达 → 只做治理面准备，节点步骤 NOT RUN |
| **G4 治理面/CA 就绪** | `healthz=200`；`deploy-governance-1`/`deploy-caddy-1` running 且 restart=0；CA key `600 root:root`；`eaagp-ca.srl` 存在且可写（root）；Caddy 配置/信任池已备份 | 治理面 Ops + 见证人 | 任一异常 → S0 |
| **G5 秘密处理** | 新私钥只在节点；CSR/证书可传输；token 只在受控文件/内存，不进入聊天/日志/命令历史；证据脱敏；聊天/工单不含私钥/token/`resident.env` 全文 | 全体 | 违反 → 立即停止并事件化 |
| **G6 回滚就绪** | 旧 cert/key 已备份（节点 ACL 限制）；旧证书**尚未** CA 吊销；回滚 token 取得路径已确认（治理面管理员 SSO/受控 API） | 节点 Ops + 治理面 Ops | 回滚不可用 → 不开窗 |
| **G7 变更冻结** | 窗口内无 B-1、policy、env/compose、节点包、Caddy 其他变更；无其他证书操作 | 变更经理 | 有并行变更 → 延期 |

---

## 4. 角色、双人与职责分离

| 角色 | 职责 | 不得承担 |
|---|---|---|
| **Human 批准人** | 批准窗口、CA 方向、RIT epoch 撤销、旧密钥销毁；接受残余风险 | 不代替操作人执行命令 |
| **治理面 CA 操作人**（SEC/Ops，sudo） | 校验 CSR、备份 CA 序列号、用 CA key 签发、验证新证书、记录 CA 序列号；执行/监督 CRL（如可用） | 不同时担任节点操作人（至少见证） |
| **治理面 token 签发人**（人类管理员，SSO） | 用**人类身份**签发一次性 `enr.` token（TTL 900s）；通过受控一次性通道交付节点操作人；记录签发/到期；不把 token 写入聊天/日志 | 不用旧节点证书签发；不代签 |
| **节点操作人**（Ops，管理员 PowerShell） | 节点预检、生成新 key/CSR、停/启 resident、替换 cert/key、节点本机验证、备份/销毁旧 key | 不读取/导出 CA key；不代签 |
| **见证人**（独立具名） | 全程观察；核对指纹/序列号/时间/DB 行；签署窗口记录；发现偏差立即叫停 | 不与操作人同一人；不代签 QA/SEC |
| **治理面 DB/API 复核人** | 只读核对 `node` 行、心跳、审计、RIT epoch；执行 RIT 撤销（需 admin） | 不直接用 SQL 改指纹 |
| **QA/SEC 复核人** | 窗口后独立复核证据、残余风险、CA 评估结论；生产准入前具名签署 | 不参与本窗口操作；不得由 Agent 代签 |
| **回滚负责人** | 决定 R1/R2/R3；执行回滚；记录时间线 | 不回滚到“旧 key + 已吊销”的不可用组合 |

**双人点（至少两人同时在场/可追溯）**：

1. CA key 使用/签发（CA 操作人 + 见证人）。
2. 一次性 token 签发/交付（治理面 token 签发人 + 见证人；不与节点操作人同一人）。
3. `POST /api/v1/nodes` 指纹切换（节点操作人 + 见证人）。
4. 旧私钥销毁（节点操作人 + 见证人；治理面副本由治理面 Ops + 见证人）。
5. RIT epoch 撤销（治理面管理员 + 见证人）。

> 本项目此前 B-1 使用过 **Human-attested relay / E-6 豁免**；本方案**不沿用代理签署**。生产准入前必须补齐具名 QA/SEC 签署；本方案只提供事实证据与签署位。

---

## 5. 窗口、时序与停止点

### 5.1 窗口建议

| 项 | 建议 |
|---|---|
| 建议窗口（2026-12-11 定） | **2026-12-12（周六）14:00–15:30 CST**（90 分钟）；前置条件见 §0.0.3，未取得 Human 批准前窗口不成立 |
| 最早时间 | B-1 验收 + 24h 观察完成后；生产准入前（**已满足**） |
| 建议时长 | 90 分钟（含预检/签发/切换/验证/回滚余量） |
| 节点中断 | 预计 **5–15 分钟**（停 resident → 切换 → 启动 → 首轮心跳/RIT） |
| 治理面中断 | **无**（不重启 governance/Caddy；只读 DB + 签发文件操作） |
| 任务影响 | 窗口内不派新任务；在途 TaskRun 会被 resident 停止，需提前排空/接受失败 |
| 观察期 | 切换后 15–30 分钟密集观察 + 24h 稳定性观察；24h 内不销毁旧 key（保留回滚能力） |
| 禁止时段 | B-1 24h 观察窗口内、其他证书/CA/节点包变更窗口、业务高峰、无见证人在场 |

### 5.2 相对时序

| 时点 | 动作 | 责任 |
|---|---|---|
| T-24h | 确认 G0–G7；发窗口通知；冻结变更；确认无在途任务 | 变更经理/Ops |
| T-60m | 治理面只读预检；CA/序列号/Caddy/DB 备份；节点预检 | 治理面 + 节点 Ops |
| T-15m | 停止新任务派发；确认无 RUNNING TaskRun；备份节点 cert/key/resident.env | 节点 Ops |
| T0 | 停 resident（`T_STOP`）；人类管理员签发一次性 token；节点用新证书 + token 注册（指纹切换） | 节点 Ops + 治理面管理员 + 见证人 |
| T0+2m | RIT epoch 撤销（如批准）；替换 cert/key；启动 resident（`T_START`） | 节点 Ops + 治理面管理员 |
| T0+5m | 节点本机 mTLS 200 / 旧证书 401 / 心跳 / RIT 首轮 | 节点 Ops |
| T0+15m | DB 行、审计、日志、无 5xx/异常 DENY；决定继续或回滚 | 治理面 + 见证人 |
| T0+30m | 密集观察结束；签署窗口记录；进入 24h 观察 | 全体 |
| T+24h | 稳定性复核；旧 key 销毁/治理面副本清理；QA/SEC 复核 | 节点/治理面 Ops + QA/SEC |

### 5.3 停止点（Stop Points）

| ID | 位置 | 停止条件 | 停止后动作 |
|---|---|---|---|
| **S0** | 开窗前 | 任一 G0–G7 不满足；B-1 未验收；p1-25-b1 未安装；无见证人；CA 评估未决 | 取消/延期；不改任何东西 |
| **S1** | 节点生成 CSR 后 | OpenSSL 不可用/版本不符；CSR subject/SAN 不符；私钥 ACL 未收紧；CSR 无法验证 | 删除新 key/CSR（安全删除）；重启流程 |
| **S2** | 治理面签发后 | CSR 签名不符；新证书链验证失败；序列号未前进/重复；有效期/EKU 不符；指纹与旧相同 | 不替换节点文件；保留旧证书；销毁新 key（节点侧） |
| **S3** | 切换前 | 有 RUNNING TaskRun；备份失败；节点 cert/key 路径与 `resident.env` 不符；token 取得路径不可用 | 恢复任务派发；取消窗口 |
| **S4** | 停 resident 后 / 注册失败 | token 获取失败；`POST /nodes` 非 200；DB 指纹仍是旧值；旧证书仍 200 | 查 DB 后走 **R1**（指纹未变）；若指纹已变但脚本报错 → **R2**（见 §7.2） |
| **S5** | 注册成功、文件替换/启动失败 | 文件复制/ACL 失败；resident 启动失败；新证书 401 | 走 **R2**（用新证书/管理员 token 切回旧证书） |
| **S6** | 验证期 | 心跳 401/超时 > 2 分钟；RIT 403；Caddy/healthz 异常；DB 指纹不符；日志出现证书/身份错误 | 立即 **R2**；不要继续吊销/销毁 |
| **S7** | 吊销/清理前 | 24h 观察未过；QA/SEC 未复核；旧 key 销毁未批准 | 保留旧 key/旧证书；不得声称完成 |
| **S8** | 任何时点 | 发现私钥/token 泄露到聊天/证据/仓库；CA key 异常；未授权变更 | 立即停止；安全事件流程；不回滚到不安全的旧 key |

---

## 6. 执行步骤（P0–P7）

> 以下命令是**方案模板**，变量 `<WINDOW>`、`<TASK>`、`<CERT>`、`<KEY>`、`<CA>` 必须在 P0 按实际值填写。**未执行**。所有证据目录先创建并收紧 ACL。

### 6.0 变量与证据目录

节点（管理员 PowerShell）：

```powershell
$ErrorActionPreference = 'Stop'
$WINDOW = '<WINDOW>'                                  # 例：CERT-ROT-20261210-01
$E      = "C:\eaagp\evidence\cert-rotation-$WINDOW"    # 节点证据
$R      = "C:\eaagp\secrets\rotation-$WINDOW"          # 新 key/CSR/证书暂存
$BK     = "C:\eaagp\backups\cert-rotation-$WINDOW"     # 旧 cert/key/resident.env 备份
$TOKEN_FILE = "$R\enrollment-token.txt"                # 人类管理员签发的一次性 token（700/600 ACL，用后删除）
New-Item -ItemType Directory -Force $E, $R, $BK | Out-Null
icacls $E  /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F'
icacls $R  /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F'
icacls $BK /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F'
```

> `S-1-5-32-544` = Administrators，`S-1-5-18` = SYSTEM；用 SID 避免中英文系统组名差异。若节点代理以专用服务账号运行，P0 必须把该账号加入最小读取 ACL（不要给 Users/Everyone）。
>
> 本节到 §6.8 的命令默认在**同一个管理员 PowerShell 会话**执行；若跨会话，先从 `$E\p0-paths.txt`、`$E\p4-stop.txt` 恢复 `$CERT/$KEY/$CA/$TASK/$stamp` 等变量，不要凭记忆重打路径。

治理面（root/sudo；仅公钥/证书/序列号，不复制 CA key）：

```bash
W='<WINDOW>'
GW=/opt/eaagp/evidence/cert-rotation-$W
install -d -m 700 -o root -g root "$GW"
umask 077
```

### 6.1 P0 预检（只读，不改）

#### P0-1 治理面

```bash
# 健康与容器（只读）
curl -fsS http://127.0.0.1:8080/healthz
docker ps --filter name=deploy-governance-1 --filter name=deploy-caddy-1 \
  --format '{{.Names}} {{.Status}} {{.Image}}'
docker inspect deploy-governance-1 --format '{{.RestartCount}} {{.State.StartedAt}}'
docker inspect deploy-caddy-1   --format '{{.RestartCount}} {{.State.StartedAt}}'

# 节点行（只读；不打印任何 token/环境秘密）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -At <<'SQL'
SELECT id,tenant_id,status,enrollment_status,certificate_fingerprint,revocation_epoch,last_seen
FROM node WHERE id='node.win.1';
SQL

# 证书/CA/序列号/Caddy 信任池（只读）
openssl x509 -in /opt/eaagp/deploy/mtls/node.win.1.pem -noout \
  -subject -issuer -serial -dates -fingerprint -sha256
openssl x509 -in /opt/eaagp/deploy/mtls/eaagp-ca.pem -noout \
  -subject -issuer -serial -dates -fingerprint -sha256
sha256sum /opt/eaagp/deploy/mtls/eaagp-ca.pem \
          /opt/eaagp/deploy/certs/eaagp-ca.pem \
          /opt/eaagp/deploy/mtls/eaagp-ca.srl
stat -c '%a %U:%G %n' /opt/eaagp/deploy/mtls/eaagp-ca.srl \
  /opt/eaagp/deploy/mtls/node.win.1.pem /opt/eaagp/deploy/certs/eaagp-ca.pem

# Caddy client_auth 块（只读，确认 trust_pool 未变）
sed -n '35,50p' /opt/eaagp/deploy/Caddyfile.4433
```

> **不要** `cat /opt/eaagp/deploy/.env.prod`，**不要**打印 CA key/node key 内容。`stat`/`sha256sum`/`openssl x509` 只涉及公钥/证书/序列号。

#### P0-2 节点

```powershell
# 计划任务与进程（N2 口径）
$tasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$tasks | Select-Object TaskName,State,Principal | Tee-Object "$E\p0-tasks.txt"
$active = @($tasks | Where-Object { $_.State -in @('Running','Ready') })
if ($active.Count -ne 1) { throw "P0_ACTIVE_TASK_COUNT=$($active.Count) -> STOP" }
$TASK = $active[0].TaskName
"TASK_NAME=$TASK" | Tee-Object "$E\p0-task-name.txt"

Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  Select-Object ProcessId,CommandLine | Tee-Object "$E\p0-processes.txt"

# 实际配置路径（只打印键名+路径，不打印 token）
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = 'C:\eaagp\node-agent\resident.env' }
"RESIDENT_CONFIG=$cfg" | Tee-Object "$E\p0-config-path.txt"
Select-String -Path $cfg -Pattern '^(NODE_ID|INSTANCE_ID|CONTROL_PLANE|MTLS_CLIENT_CERT_FILE|MTLS_CLIENT_KEY_FILE|MTLS_CA_FILE)=' |
  Tee-Object "$E\p0-config-keys.txt"
$getEnv = { param($f,$k) $line=(Select-String -Path $f -Pattern "^$k=" | Select-Object -First 1); if($line){$line.Line.Substring($k.Length+1)}else{$null} }
$CERT = & $getEnv $cfg 'MTLS_CLIENT_CERT_FILE'; if (-not $CERT) { $CERT = 'C:\eaagp\secrets\node.win.1.pem' }
$KEY  = & $getEnv $cfg 'MTLS_CLIENT_KEY_FILE';  if (-not $KEY)  { $KEY  = 'C:\eaagp\secrets\node.win.1.key' }
$CA   = & $getEnv $cfg 'MTLS_CA_FILE';          if (-not $CA)   { $CA   = 'C:\eaagp\secrets\server-ca.pem' }
"CERT=$CERT`nKEY=$KEY`nCA=$CA" | Tee-Object "$E\p0-paths.txt"

# 证书元数据（不打印 key 内容）
& openssl x509 -in $CERT -noout -subject -issuer -serial -dates -fingerprint -sha256 |
  Tee-Object "$E\p0-cert.txt"
& openssl x509 -in $CERT -noout -text |
  Select-String -Pattern 'Subject Alternative Name|DNS:|IP Address|TLS Web Client Authentication' |
  Tee-Object "$E\p0-cert-ext.txt"

# 文件/ACL/磁盘
Get-Item $CERT,$KEY,$CA | Select-Object FullName,Length,LastWriteTime | Tee-Object "$E\p0-files.txt"
icacls $CERT | Tee-Object "$E\p0-acl-cert.txt"
icacls $KEY  | Tee-Object "$E\p0-acl-key.txt"
Get-PSDrive C | Select-Object Used,Free | Tee-Object "$E\p0-disk.txt"
w32tm /query /status | Tee-Object "$E\p0-time.txt"
```

**P0 判定**：

- `$CERT` / `$KEY` / `$CA` 必须存在且成对；`openssl x509` 的指纹必须等于 DB 旧指纹；`$CA` 必须是服务端 CA（DigiCert），**不是** `eaagp-ca.pem`（客户端 CA 不在节点信任库）。
- `$KEY` ACL 必须只允许 SYSTEM/Administrators/专用服务账号；若 Users/Everyone 可读 → S1 前先修复 ACL（本窗口内修复需批准）。
- 无 RUNNING/STARTED TaskRun（治理面只读确认）；有则 S3 停止。
- 失败 → **S0**。

#### P0-3 备份

节点：

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item $CERT "$BK\node.win.1.pem.$stamp" -Force
Copy-Item $KEY  "$BK\node.win.1.key.$stamp"  -Force
Copy-Item $cfg  "$BK\resident.env.$stamp"    -Force
(Get-FileHash "$BK\node.win.1.pem.$stamp" -Algorithm SHA256).Hash | Tee-Object "$BK\cert.sha256"
(Get-FileHash "$BK\node.win.1.key.$stamp"  -Algorithm SHA256).Hash | Tee-Object "$BK\key.sha256"
(Get-FileHash "$BK\resident.env.$stamp"    -Algorithm SHA256).Hash | Tee-Object "$BK\resident.sha256"
icacls $BK /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F'
```

> 私钥备份只留在节点受控目录；**不得**把 `key.sha256`/私钥文件回传治理面或聊天。备份用于 R1/R2；旧 key 在 24h 观察后销毁。

治理面：

```bash
cp -p /opt/eaagp/deploy/mtls/node.win.1.pem "$GW/old-node.win.1.pem"
cp -p /opt/eaagp/deploy/mtls/eaagp-ca.pem   "$GW/eaagp-ca.pem"
cp -p /opt/eaagp/deploy/mtls/eaagp-ca.srl   "$GW/eaagp-ca.srl.before"
cp -p /opt/eaagp/deploy/Caddyfile.4433      "$GW/Caddyfile.4433.before"
cp -p /opt/eaagp/deploy/certs/eaagp-ca.pem  "$GW/caddy-trustpool.before.pem"
```

### 6.2 P1 节点生成新 key + CSR（私钥不出节点）

```powershell
$openssl = (Get-Command openssl.exe -ErrorAction SilentlyContinue).Source
if (-not $openssl) { $openssl = 'C:\Program Files\Git\usr\bin\openssl.exe' }
if (-not (Test-Path $openssl)) { throw 'OPENSSL_NOT_FOUND' }
& $openssl version | Tee-Object "$E\p1-openssl-version.txt"

& $openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 `
  -out "$R\node.win.1.new.key"
& $openssl req -new -key "$R\node.win.1.new.key" `
  -subj '/CN=node.win.1/O=EAAGP-Node' `
  -addext 'subjectAltName=DNS:node.win.1' `
  -out "$R\node.win.1.new.csr"

& $openssl req -in "$R\node.win.1.new.csr" -noout -verify -subject |
  Tee-Object "$E\p1-csr-verify.txt"
& $openssl req -in "$R\node.win.1.new.csr" -noout -text |
  Select-String -Pattern 'Subject:|DNS:' | Tee-Object "$E\p1-csr-subject.txt"
Get-FileHash "$R\node.win.1.new.csr" -Algorithm SHA256 |
  Tee-Object "$E\p1-csr.sha256"
icacls "$R\node.win.1.new.key" /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F'
```

**说明**：

- `-addext` 需要 OpenSSL ≥ 1.1.1；若版本较老，改用临时 `openssl.cnf` 的 `[v3_req] subjectAltName=DNS:node.win.1`，并在证据中记录版本。
- 默认保留 `CN=node.win.1/O=EAAGP-Node`；SAN 默认只写 `DNS:node.win.1`。旧证书还有 `IP:0.0.0.0`，该 IP 无实际身份意义；若为“最小变更”要求保留，需在 CSR/签发 ext 中显式加入并由 SEC 确认，**不要**默默改变。
- 私钥 ACL 必须只允许 SYSTEM/Administrators（及专用服务账号）；禁止把新 key 复制到 `C:\temp`、共享目录或治理面。
- 失败 → **S1**。

### 6.3 P2 治理面签发新证书（同一 CA）

```bash
W='<WINDOW>'
GW=/opt/eaagp/evidence/cert-rotation-$W
SRC="$GW/from-node"          # 由受控通道传入的 node.win.1.new.csr（只放公钥）
OUT="$GW/new"
install -d -m 700 -o root -g root "$SRC" "$OUT"
cp -p "$SRC/node.win.1.new.csr" "$OUT/node.win.1.new.csr"

# 1) 校验 CSR：签名、subject、SAN
openssl req -in "$OUT/node.win.1.new.csr" -noout -verify -subject
openssl req -in "$OUT/node.win.1.new.csr" -noout -text | grep -E 'Subject:|DNS:'

# 2) 备份序列号/旧证书（已在 P0-3 做过一次；此处再确认）
cp -p /opt/eaagp/deploy/mtls/eaagp-ca.srl "$GW/eaagp-ca.srl.before-sign"
cp -p /opt/eaagp/deploy/mtls/node.win.1.pem "$GW/old-node.win.1.pem"

# 3) 签发（必须显式 -CAserial，禁止 -CAcreateserial）
openssl x509 -req \
  -in "$OUT/node.win.1.new.csr" \
  -CA /opt/eaagp/secrets/mtls/eaagp-ca.pem \
  -CAkey /opt/eaagp/secrets/mtls/eaagp-ca.key \
  -CAserial /opt/eaagp/deploy/mtls/eaagp-ca.srl \
  -days 365 -sha256 \
  -extfile /opt/eaagp/deploy/mtls/node.win.1.ext \
  -out "$OUT/node.win.1.new.pem"

# 4) 验证
openssl verify -CAfile /opt/eaagp/secrets/mtls/eaagp-ca.pem "$OUT/node.win.1.new.pem"
openssl x509 -in "$OUT/node.win.1.new.pem" -noout \
  -subject -issuer -serial -dates -fingerprint -sha256 -ext extendedKeyUsage
openssl x509 -in "$OUT/node.win.1.new.pem" -noout -text | grep -E 'DNS:|CA:FALSE|Digital Signature|TLS Web Client Authentication'

# 5) 记录序列号前后（必须前进，不得重复）
openssl x509 -in "$GW/old-node.win.1.pem" -noout -serial
openssl x509 -in "$OUT/node.win.1.new.pem" -noout -serial

# 6) 计算证书/链哈希，准备传给节点（公钥材料）
sha256sum "$OUT/node.win.1.new.pem" "$OUT/node.win.1.new.csr" | tee "$GW/new.sha256"
# 如 CA 需要中间证书：cat leaf + intermediate > chain；平台 CA 为自签根，默认 leaf 即可。
```

**关键约束**：

- `-days 365` 是建议值（当前叶证书 3650 天）。若 SEC/Human 要求 90 天/企业 CA 策略，改 `NEW_DAYS`；**当前没有自动续期**，365 天是人工可控的折中，必须在批准中写明。
- `-CAserial` 必须指向 `/opt/eaagp/deploy/mtls/eaagp-ca.srl`；不要在当前目录让 OpenSSL 自动找 `.srl`，否则可能从 01 重新开始（custody 记录 R3）。
- `eaagp-ca.key` 不复制、不导出；签发在 root 下进行，`umask 077`；完成后 `ls -l` 只记录权限，不打印内容。
- 新证书指纹必须与旧不同；若相同（不可能，除非 CSR/证书错）→ **S2**。
- 新证书 serial 必须与旧**不同**且大于旧（`eaagp-ca.srl` 前进）；若变小/相同 → **S2** 停止，检查 `.srl` 是否回退/被替换，不得继续。
- 失败 → **S2**，节点旧证书保留，不替换。

### 6.4 P3 证书下发/暂存（仍不切换）

```powershell
# 节点侧：从受控通道收到 new.pem（及链，如有），校验 sha256 后放入 $R
Get-FileHash "$R\node.win.1.new.pem" -Algorithm SHA256 | Tee-Object "$E\p3-new-cert.sha256"
& openssl x509 -in "$R\node.win.1.new.pem" -noout -subject -issuer -serial -dates -fingerprint -sha256 |
  Tee-Object "$E\p3-new-cert.txt"
# 客户端叶证书的链验证在治理面 P2-4 完成；不要用节点上的 $CA（服务端 CA）验证客户端证书。
```

> **注意**：节点上的 `$CA` 是**服务端证书 CA**（`server-ca.pem`），不能用来验证客户端叶证书。客户端叶证书的链验证应在治理面用 `eaagp-ca.pem` 完成（P2-4）。节点侧只校验文件哈希/Subject/指纹；不要为了验证而把 `eaagp-ca.pem` 放到节点信任库（会改变信任面）。若确实需要节点持有客户端 CA（例如未来双向链校验），必须单独评审。

**切换前检查**：

- 治理面无 RUNNING/STARTED TaskRun（Console 只读/DB 只读）。
- 节点 `$R` 下新 cert 已就位；旧 cert/key 备份已完成；`resident.env` 路径未变。
- **token 交付路径已确认（实际签发在 P4-2，TTL 900s）**：由治理面人类管理员（SSO）在 `POST /api/v1/enrollment-tokens` 签发（`nodeId=node.win.1`、`tenantId=tenant-a`、TTL 900s），通过受控一次性通道交给节点操作人，写入 `$TOKEN_FILE`（ACL 仅 Administrators/SYSTEM，`600` 等价），**不进入聊天/日志/命令历史**。旧证书**不**用于签发 token（旧 key 已视为暴露）。P3 只确认路径/人员，不提前签发，避免 token 在切换前过期。
- 回滚 token 路径已确认：治理面管理员在需要时可再签发一个新 token；R2 不依赖旧 key 自签 token。
- 失败 → **S3**，恢复任务派发，取消窗口。

### 6.5 P4 切换（停 resident → 换指纹 → 换文件 → 启动）

#### P4-1 停 resident

按 [节点侧 Ops 一页卡](b-1-node-side-ops-card.md) N2 的口径执行；不要假定只有 `MfgDshNodeAgent` 一个任务：

```powershell
$tasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$active = @($tasks | Where-Object { $_.State -in @('Running','Ready') })
if ($active.Count -ne 1) { throw "P4_ACTIVE_TASK_COUNT=$($active.Count) -> STOP" }
$TASK = $active[0].TaskName
Stop-ScheduledTask -TaskName $TASK
Start-Sleep -Seconds 5
$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
if ($procs.Count -gt 0) {
  $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Start-Sleep -Seconds 3
}
$still = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
if ($still.Count -gt 0) { throw "P4_PROCESSES_REMAIN=$($still.Count)" }
$T_STOP = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
"T_STOP_UTC=$T_STOP TASK=$TASK" | Tee-Object "$E\p4-stop.txt"
```

#### P4-2 用新证书 + 人类签发 token 切换 DB 指纹（关键步骤）

**P4-2a 签发 token（治理面人类管理员）**：在停 resident 后立即签发，TTL 900s：

```http
POST /api/v1/enrollment-tokens
Authorization: Bearer <管理员 SSO 短期 token>
Content-Type: application/json

{"nodeId":"node.win.1","tenantId":"tenant-a","ttlSeconds":900}
```

返回示例：`{"token":"enr.…","expiresAt":"…"}`。token 通过受控一次性通道交给节点操作人，写入 `$TOKEN_FILE`（ACL 限制），**不打印、不写聊天、不留在 shell history**；记录 `expiresAt` 到证据（不记录 token 本身）。

**P4-2b 节点注册**：使用节点本机 Node.js 脚本（完整模板见 Appendix A），**只使用新证书 + token**；脚本不打印 token：

```powershell
& 'C:\Program Files\nodejs\node.exe' "$R\rotate-register.mjs" `
  --cert "$R\node.win.1.new.pem" --key "$R\node.win.1.new.key" `
  --token-file $TOKEN_FILE `
  --ca $CA --url 'https://eaagp.lcetron.com:4433' `
  --node 'node.win.1' --name 'node.win.1' --tenant 'tenant-a' `
  --evidence "$E\p4-register.txt"
$rc = $LASTEXITCODE
if ($rc -ne 0) { throw "P4_REGISTER_FAILED=$rc" }
Remove-Item $TOKEN_FILE -Force
```

期望输出（示例）：

```text
NODE_REGISTER_HTTP=200
NODE_ID=node.win.1
NEW_FP=C3:...（新指纹）
REQUEST_ID=...
```

**判定**：

- `POST /nodes` 成功（200）；返回的 `certificate_fingerprint` = 新证书指纹。
- 成功后旧证书立即不再能通过节点身份校验（运行期 401）；此时节点仍停着。
- token 在成功后立即删除；若脚本失败，token 可能仍未使用，按 S4/R1 处理，token 到期自动失效，不得复用/转交。
- 失败 → **S4**。**先只读查 DB `certificate_fingerprint`**：仍是旧指纹 → **R1**（旧证书仍 enrolled，直接恢复旧文件/重启）；已经是新指纹（请求可能已在服务端成功但响应丢失）→ **R2**（不要盲目重启旧证书）。未使用的 token 立即删除，不得复用/转交。

#### P4-3 RIT 节点撤销（建议；经 Human 批准后执行）

**为什么**：证书指纹切换不会自动使已签发的 RIT 失效；旧私钥可能已换取过 RIT。`POST /api/v1/runtime/identity/revoke` 带 `nodeId` 会把 `node.revocation_epoch+1`，所有旧 epoch RIT 立即失效。

由治理面管理员（admin/tenant admin，**不是节点证书**）在 Console/受控 API 执行：

```http
POST /api/v1/runtime/identity/revoke
Authorization: Bearer <管理员短期 token>
Content-Type: application/json

{"nodeId":"node.win.1","tenantId":"tenant-a","reason":"cert-rotation-<WINDOW> old-key-exposure"}
```

期望：

```json
{"nodeId":"node.win.1","revocationEpoch":2,"revoked":true}
```

- 记录 `revocation_epoch` 从 1 → 2；审计 `runtime.identity.revoke` PERMIT；不打印 token。
- 若 Human 未批准该动作：**跳过**，在证据中登记“旧 RIT 在 TTL 内仍可能有效”的残余风险；不得写成已撤销。
- 失败：若只是 API 暂时失败，可重试；若持续失败，记录并评估是否继续启动（新证书仍可工作，但旧 RIT 风险未消除）。

#### P4-4 替换节点 cert/key

```powershell
# 再次确认当前文件就是旧文件（指纹=旧指纹）
& openssl x509 -in $CERT -noout -fingerprint -sha256 | Tee-Object "$E\p4-before-replace.txt"

# 原子替换（同目录；先复制到临时名，再 Move-Item 覆盖）
Copy-Item "$R\node.win.1.new.pem" "$CERT.new" -Force
Copy-Item "$R\node.win.1.new.key" "$KEY.new"  -Force
Move-Item "$CERT.new" $CERT -Force
Move-Item "$KEY.new"  $KEY  -Force

# ACL：与旧 key 相同的最小集合（P0 已记录；按实际服务账号调整）
icacls $KEY /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F'
icacls $CERT /inheritance:r /grant:r '*S-1-5-32-544:R' '*S-1-5-18:R'

# 校验新文件
& openssl x509 -in $CERT -noout -subject -issuer -serial -dates -fingerprint -sha256 |
  Tee-Object "$E\p4-after-replace.txt"
Get-FileHash $CERT,$KEY -Algorithm SHA256 | Tee-Object "$E\p4-file-hashes.txt"
```

**注意**：

- 若 `$CERT`/`$KEY` 指向的文件名不是 `node.win.1.*`，按实际路径替换；不要改文件名导致 `resident.env` 找不到。
- 如果必须改 `resident.env`（例如换路径），使用 UTF-8 no BOM，备份后只改 `MTLS_CLIENT_CERT_FILE`/`MTLS_CLIENT_KEY_FILE` 两行；改完 `Select-String` 确认恰 1 行；`resident.env` 其他内容不得动。
- 旧 cert/key 已在 `$BK`；节点活动目录不再保留旧文件（旧文件副本只用于回滚，ACL 限制）。
- 失败（复制/ACL/文件哈希不符）→ **S5**，走 **R2**（见 §7）。

#### P4-5 启动 resident

```powershell
Start-ScheduledTask -TaskName $TASK
$T_START = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
"T_START_UTC=$T_START TASK=$TASK" | Tee-Object "$E\p4-start.txt"
Start-Sleep -Seconds 20
Get-ScheduledTask -TaskName $TASK | Select-Object TaskName,State | Tee-Object "$E\p4-task-after.txt"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  Select-Object ProcessId | Tee-Object "$E\p4-processes-after.txt"
```

日志位置按 N6：优先 `C:\eaagp\logs\resident.log`，否则递归找 `resident*.log`；同时看 resident supervisor/agent 日志。**不要把整段日志贴到聊天**；只回传脱敏错误行/摘要。

### 6.6 P5 验证（mTLS / RIT / 心跳 / 旧证书失效）

#### P5-1 节点本机 mTLS 200（新证书）

```powershell
# 使用 Appendix B 的 probe-mtls.mjs；rejectUnauthorized 必须 true
& 'C:\Program Files\nodejs\node.exe' "$R\probe-mtls.mjs" `
  --cert $CERT --key $KEY --ca $CA `
  --url 'https://eaagp.lcetron.com:4433/api/v1/nodes?tenantId=tenant-a' `
  --expect 200 --evidence "$E\p5-new-mtls.txt"
```

期望：

```text
MTLS_HTTP=200
TLS_PROTOCOL=TLSv1.3
AUTHORIZED=true
NODE_ID=node.win.1
```

> 只读 `GET /api/v1/nodes`（节点身份只返回本节点）；不要发业务写请求。`NODE_ROUTE_HTTP=200` 是节点身份证明；B-1 policy 的 session 路由验证由 B-1 窗口负责，本窗口不重复做业务写。

#### P5-2 旧证书失效（节点本机负向）

```powershell
& 'C:\Program Files\nodejs\node.exe' "$R\probe-mtls.mjs" `
  --cert "$BK\node.win.1.pem.$stamp" --key "$BK\node.win.1.key.$stamp" --ca $CA `
  --url 'https://eaagp.lcetron.com:4433/api/v1/nodes?tenantId=tenant-a' `
  --expect 401 --evidence "$E\p5-old-cert-401.txt"
```

期望：`MTLS_HTTP=401`，错误体 `node_certificate_not_enrolled`（或等价）；**不得**出现 200。旧私钥仍在节点备份目录，只用本地读取，不导出。

#### P5-3 治理面 DB / 审计 / 心跳

```bash
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -At <<'SQL'
SELECT id,tenant_id,status,enrollment_status,certificate_fingerprint,revocation_epoch,last_seen
FROM node WHERE id='node.win.1';
SELECT id,node_id,status,last_heartbeat,accept_new_tasks
FROM runtime_instance WHERE node_id='node.win.1';
SQL
```

期望：

- `certificate_fingerprint` = 新指纹；
- `last_seen` 新鲜（≤ 30s）；
- `revocation_epoch` = 2（若执行 P4-3）；
- runtime instance `ready` / `last_heartbeat` 新鲜。

审计/日志只读：

```bash
docker logs --since 15m deploy-governance-1 2>&1 | \
  grep -E 'certificate|node_certificate|runtime.identity|heartbeat|RIT|401|403|500' | tail -100
```

> 不要把完整日志/请求头（可能含 Authorization）贴出；只保留时间、状态码、reasonCode、requestId。

#### P5-4 RIT

节点日志期望（脱敏）：

```text
RIT ready: scope=... expires=... remaining=...
```

治理面只读 `runtime_audit_event` / `authorization_decisions` 中 `runtime.identity.issue` 为 PERMIT，`runtimeIdentity=runtime:node:node.win.1`，TTL/scope 正确；不打印 token。若 P4-3 已 bump epoch，新 RIT 的 `revocationEpoch` 应为 2，旧 epoch RIT 应被拒（可用旧 token 负向测试，但不要在证据中保留 token 明文）。

#### P5-5 稳定性观察

| 观察项 | 通过标准 |
|---|---|
| 心跳 | 15–30 分钟内无 > 2 分钟中断；`last_seen` 持续新鲜 |
| RIT 刷新 | 到期前刷新成功；无 `RIT_ENDPOINT_REJECTED`/`RIT unavailable` |
| HTTP | 无新增 5xx；401/403 仅来自预期负向测试 |
| resident | 任务 Running；无 crash loop；无 `会话清单拉取失败`/`list pending sessions failed`/`digest mismatch` |
| 旧证书 | 持续 401；不得因缓存/重试变 200 |
| DB | 指纹/epoch 无回退；无手工 SQL 修改 |

失败 → **S6**，立即 **R2**；不要继续 §6.7/§6.8。

### 6.7 P6 旧证书吊销 / CRL（当前能力的真实边界）

**必须先读**：

1. 当前 `EAAGP Platform CA` 由 `deploy/setup-node-mtls.sh` 用 `openssl req -x509` + `openssl x509 -req -CAcreateserial` 生成，**没有 `index.txt` / `serial` / `crlnumber` 的 CA database**。`openssl ca -revoke` / `openssl ca -gencrl` 不能直接用于该 CA；**本窗口无法生成标准 CRL**。
2. 治理面代码与 Caddy 当前**不消费 CRL/OCSP**；即使有 CRL 文件，也不会自动拒绝客户端证书。运行期拒绝来自 `node.certificate_fingerprint` 不匹配。
3. 因此本窗口把“吊销”拆成两层：
   - **运行期失效（已实现）**：DB 指纹切换后旧证书 401（P5-2 证据）。
   - **CA 级吊销（当前 NOT AVAILABLE）**：记录旧 leaf serial + `CRL_NOT_AVAILABLE`；SEC 2026-12-09 结论 A 不要求本窗口完成 CRL，但把“缩短有效期 + 建立 CA 轮换/吊销流程”列为 P1-5。若后续要求真 CRL/OCSP，走 §10.3 升级/CA 迁移，不在本窗口伪造。

**如果未来使用企业 CA/有 CA database**（仅作依赖说明，不在本窗口执行）：

```bash
# 示例：仅在具备 openssl ca database 的 CA 上执行；当前平台 CA 不适用
# openssl ca -config /path/to/ca.cnf -revoke /path/to/old-node.win.1.pem
# openssl ca -config /path/to/ca.cnf -gencrl -out /path/to/ca.crl.pem
```

**本窗口证据**：

```bash
# 记录旧证书 serial/指纹 + 运行期 401 + CRL 不可用结论
openssl x509 -in "$GW/old-node.win.1.pem" -noout -serial -fingerprint -sha256
printf '%s\n' 'CRL_NOT_AVAILABLE: platform CA has no openssl ca database; governance/Caddy do not consume CRL/OCSP' \
  | tee "$GW/crl-status.txt"
```

> **禁止**写“旧证书已吊销/CRL 已发布/OCSP 已通过”。正确表述：**旧证书运行期已失效；CA 级吊销未执行（能力不具备）**。

### 6.8 P7 清理、销毁与关闭

**保留窗口**：切换后至少 24h 保留旧 cert/key（节点备份 + 治理面旧公钥证书），用于 R2；24h 稳定性通过、QA/SEC 复核后销毁。若 CA 评估认为旧 key 高风险，可缩短保留期，但必须书面接受“不可回滚”。

1. **节点旧 key 销毁**（节点 Ops + 见证人）：
   - 确认 R2 窗口已过、无回滚需求；
   - 删除 `$BK\node.win.1.key.*` 与旧 cert（或按保留策略加密归档）；
   - 对 SSD/机械盘的安全删除能力有限，记录实际方法（删除/加密擦除/物理销毁）；不得声称“不可恢复”除非有对应技术证据。
2. **治理面旧副本销毁**（治理面 Ops + 见证人，sudo）：
   - `/opt/eaagp/secrets/mtls/node.win.1.key`（旧节点私钥）→ `shred -u` 或批准的安全删除；删除前确认无生产脚本/探针依赖；今后节点身份探针只在节点本机执行，不得保留旧 key 供治理面“代节点”；
   - `/opt/eaagp/secrets/mtls/node-win.1-mtls.tar.gz`（含旧 key）→ 删除/加密归档；
   - `/opt/eaagp/secrets/mtls/quarantine-20261209/` 中旧 key 副本 → 按批准销毁；
   - `/opt/eaagp/deploy/mtls/node.win.1.pem` 旧公钥证书 → 替换为新证书副本（公钥可保留，但避免混淆）；
   - 证据只记录路径/权限/时间/操作人，不记录 key 内容。
3. **工作区私钥归档**：`deploy/node-win.1-mtls.tar.gz` 是 SEC 评估记录的已知第 4 份副本；2026-12-09 核查为 **ABSENT**，且 `.gitignore` 已精确忽略（`bccf0ae`）。本窗口**不得**重新引入/提交该归档；提交前 `git status` 复核，禁止 `git add -A` 把私钥带进仓库。
4. **更新记录**：
   - 证书台账/CMDB：新 serial、指纹、有效期、签发 CA、路径、负责人；
   - `docs/ops/README.md` 索引（本文件）；
   - 如 RIT epoch 已 bump：记录 `revocation_epoch=2`；
   - 旧证书 serial 标记 `RETIRED / runtime-revoked; CA-CRL NOT AVAILABLE`。
5. **窗口关闭**：见证人签署；QA/SEC 复核；如未完成，状态保持 `PARTIAL / NOT CLOSED`，不得写“生产就绪”。

---

## 7. 回滚（R1–R3）

### 7.1 R1：切换前失败（旧证书仍 enrolled）

适用：P4-2 `POST /nodes` 未成功，DB 指纹未变；或 P4-1 停 resident 后任何前置失败。

```powershell
# 旧 cert/key 未被替换（P4-4 未执行）：直接启动 resident
Start-ScheduledTask -TaskName $TASK
Start-Sleep -Seconds 20
& openssl x509 -in $CERT -noout -fingerprint -sha256   # 应仍是旧指纹
```

验证：旧指纹仍在 DB；节点心跳恢复；旧证书 `GET /nodes` 200；无新证书文件残留（新 key 在 `$R`，可安全删除/保留待下次）。**不需要 DB 操作**。

### 7.2 R2：指纹已切换后失败（旧证书仍有效、未销毁）

适用：DB 指纹已切到新证书（P4-2 成功，或服务端已成功但响应丢失），但 P4-3/P4-4/P4-5/P5 失败；旧 key 仍在 `$BK`，CA 未吊销旧证书。

1. 停 resident（P4-1 口径），确保没有进程用新/旧证书。
2. 由治理面**人类管理员**签发一个**新的回滚 token**（`POST /api/v1/enrollment-tokens`，`nodeId=node.win.1`、`tenantId=tenant-a`、TTL 900s），通过受控一次性通道交付到节点 `$R\rollback-token.txt`（ACL 限制）。**不要**用已失效/已使用的 token，也不要把 token 放到命令行/聊天。
3. 用**旧证书 + 回滚 token** 调用 `POST /api/v1/nodes`，把指纹切回旧指纹。按新文件是否已替换分两种：

```powershell
# Case A：P4-4 已执行（$CERT/$KEY 现在是新证书；旧证书在 $BK）
& 'C:\Program Files\nodejs\node.exe' "$R\rotate-register.mjs" `
  --cert "$BK\node.win.1.pem.$stamp" --key "$BK\node.win.1.key.$stamp" `
  --token-file "$R\rollback-token.txt" `
  --ca $CA --url 'https://eaagp.lcetron.com:4433' `
  --node 'node.win.1' --name 'node.win.1' --tenant 'tenant-a' --evidence "$E\p7-rollback.txt"

# Case B：P4-4 未执行（$CERT/$KEY 仍是旧证书；新证书在 $R）
& 'C:\Program Files\nodejs\node.exe' "$R\rotate-register.mjs" `
  --cert $CERT --key $KEY `
  --token-file "$R\rollback-token.txt" `
  --ca $CA --url 'https://eaagp.lcetron.com:4433' `
  --node 'node.win.1' --name 'node.win.1' --tenant 'tenant-a' --evidence "$E\p7-rollback.txt"
```

> Appendix A 的脚本只做 **`POST /api/v1/nodes`**：`--cert/--key` 指向“要恢复/注册的证书”，`--token-file` 是管理员签发的 token。Case A/B 只是证书文件位置不同；**token 由人类管理员签发**，与证书无关。成功后立即删除 `rollback-token.txt`。
4. **仅 Case A** 需要恢复旧 cert/key（Case B 文件已经是旧证书）：
   ```powershell
   Copy-Item "$BK\node.win.1.pem.$stamp" $CERT -Force
   Copy-Item "$BK\node.win.1.key.$stamp" $KEY  -Force
   # 恢复原 ACL（P0 已记录）
   ```
5. 启动 resident；验证旧指纹、心跳、RIT。
6. 如果 P4-3 已 bump RIT epoch：旧 RIT 不会恢复；新 RIT 会使用新 epoch（2），这是预期。记录 epoch 变化。
7. 清理新证书/私钥（节点侧安全删除）；窗口标记 `ROLLED BACK`；通知治理面/见证人。

**R2 前提**：旧证书**尚未 CA 吊销**、旧 key 尚未销毁。若已执行 §6.7 的 CA 吊销（未来企业 CA），R2 不成立，只能走 R3/重新签发。

### 7.3 R3：不可回滚（旧 key 已销毁或 CA 已吊销）

- 现状：旧证书运行期已失效 + 旧 key 已销毁/旧证书 CA 吊销 → 不能“切回旧证书”。
- 恢复：按本方案重新生成新 key/CSR，签发**另一张新证书**，重新注册；属于新的变更/恢复事件，不是回滚。
- 必须记录：旧 serial 不可恢复、影响、审批、新窗口 ID。

### 7.4 回滚触发与时限

| 触发 | 动作 |
|---|---|
| P4-2 失败 | R1（立即） |
| 新证书 401 / resident crash loop / 心跳 > 2 分钟 | R2（≤ 10 分钟） |
| DB 指纹与预期不符 / 旧证书仍 200 | 停止，查 DB/脚本；必要时 R2 |
| RIT 403 / 旧 epoch 未失效 | 查 P4-3；必要时 R2 + 重新 bump |
| 治理面 5xx / Caddy 502 / healthz 非 200 | 停止，回滚节点到 R1/R2；治理面按 B-1 回滚流程（本窗口不改治理面） |

**时限**：从发现失败起 10 分钟内决定 R1/R2；超时升级 Human/回滚负责人。不要为了“看起来成功”而跳过验证。

---

## 8. 影响、风险与残余风险

### 8.1 影响

| 对象 | 影响 |
|---|---|
| 节点 | 停 resident 5–15 分钟；在途 TaskRun 中断；窗口内不接新任务；心跳/RIT 短暂中断 |
| 治理面 | 无重启、无部署；DB 仅 `node.certificate_fingerprint`（+ 可选 `revocation_epoch`）变化；审计新增注册/撤销记录 |
| Caddy | 不变（同一 CA）；不 reload |
| 服务端证书 | 不变 |
| B-1 | 24h 观察**已于 2026-12-11 完成（PASS）**，本窗口不重复其变更；**不得**在窗口内改 policy/路由/节点包。若 B-1 出现新的回退/复开，本窗口暂停 |
| 生产准入 | 本窗口不构成准入；仍需 QA/SEC/其他 gate |
| 旧 key 风险 | 指纹切换后旧 key 不能作为节点认证；CA 私钥潜在暴露按 SEC 2026-12-09 结论 A 接受（有条件/30 天），若触发 §10.3 则升级换 CA |

### 8.2 主要风险

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| R-1 | 节点实际 `resident.env` 路径/任务名与文档不符 | 停错/改错文件，节点起不来 | P0 只读确认实际值；不假定 |
| R-2 | CSR/SAN/EKU 不符合 CA 策略 | 签发失败或证书不可用 | P2 校验 CSR；保留旧证书；S2 停止 |
| R-3 | `-CAserial` 未显式指定/序列号重复 | 证书序列号冲突/吊销混乱 | 备份 `.srl`；显式 `-CAserial`；记录前后 serial |
| R-4 | enrollment token 泄露/打印 | 可被用于注册恶意证书 | token 只在受控文件/进程内存，用后删除；脚本不打印；TTL 900s；窗口后失效 |
| R-5 | 指纹切换后旧证书仍被信任（Caddy 同 CA） | 旧 key 仍可发起 TLS，但治理面 401 | 这是预期；运行期靠指纹；CA 级吊销见 §6.7 |
| R-6 | 旧 key 副本未清理（治理面/备份/`/tmp`） | 轮换效果被抵消 | P7 清理 + 证据；备份/快照范围需单独审批 |
| R-7 | CA 私钥曾 `cocomao` 可读 | 仅换叶证书不足 | SEC 2026-12-09 结论 A（有条件）；若触发 §10.3 任一升级条件 → 停止并换 CA |
| R-8 | 无 CRL/OCSP | 无法对外证明旧证书吊销 | 明确记录 `CRL_NOT_AVAILABLE`；需要时走 CA 迁移/工具化 |
| R-9 | RIT 未撤销 | 旧 key 换取的 RIT 在 TTL 内可用 | P4-3 bump epoch（需批准）；否则记录残余风险 |
| R-10 | 24h 内销毁旧 key 后失败 | 不可回滚 | 24h 观察后再销毁；R3 明确不可逆 |
| R-11 | 节点时钟漂移 | RIT `iat/nbf/exp` 失败 | P0 `w32tm`；必要时先校时 |
| R-12 | 证据包含私钥/token/`resident.env` 全文 | 二次泄露 | 证据模板/见证人检查；只回传脱敏文本 |

### 8.3 残余风险（本方案默认路径下）

1. **CA 私钥潜在暴露未排除**：SEC 2026-12-09 结论为**无需换 CA（有条件）**，本方案按 A 执行；该结论依赖 `cocomao` 受信、无读取/复制证据、无未知签发/节点等前提，风险接受有效期建议 30 天（至 2027-01-08）。若触发 §10.3 任一升级条件，本方案停止并转 CA 迁移；仅换叶证书**不能**关闭 CA 私钥已泄露的风险。
2. **无 CRL/OCSP**：旧证书的 CA 级吊销没有标准证据；运行期失效是唯一强制点。
3. **旧 key 可能已存在于备份/快照/镜像层**：本窗口只清理工作副本和已知 `/tmp` 副本；备份/快照/镜像层扫描需单独批准（custody 记录 R7；SEC P1-1）。
4. **旧 RIT**：若 P4-3 未批准/失败，旧 key 换取的 RIT 在 TTL 内仍有效（最大 3600s）。
5. **节点侧事实未复跑**：本会话节点不可达；P0 必须现场复核，否则计划假设可能不成立。
6. **SEC 评估的 NOT RUN 未闭合**：CA-key 哈希全盘扫描、备份/快照/镜像层、shell history、Caddy 访问日志等仍未执行；本方案不把这些变成 PASS（§10.5）。
7. **B-1 前置与 SEC 30 天接受期**：**已解除（2026-12-11）**——B-1 24h PASS，建议窗口 2026-12-12 远早于 `2027-01-08`。若窗口延期到该期限之后，按 §10.3 第 8 项升级为换 CA 评估，不得默默延期。

---

## 9. 证据与签署

### 9.1 证据清单

| ID | 证据 | 位置（建议） | 内容/脱敏 |
|---|---|---|---|
| E0 | 窗口授权/变更单 | 仓库 `.tasks/` 或变更系统 | 窗口 ID、范围、批准人、操作人/见证人、RIT bump 授权 |
| E1 | 治理面预检 | 治理面 `$GW/preflight/` | healthz、容器、DB 行、CA/证书/序列号、Caddy 配置 |
| E2 | 节点预检 | 节点 `$E\p0-*` | 任务名、进程、路径、证书元数据、ACL、磁盘/时钟 |
| E3 | 旧证书/备份 | `$GW/old-*`、节点 `$BK` | 旧 serial/指纹/有效期；备份哈希（不公开私钥） |
| E4 | CSR | `$E\p1-*`、`$GW/new/` | CSR 验证、subject/SAN、sha256（公钥） |
| E5 | 新证书 | `$GW/new/`、节点 `$E\p3-*` | `openssl verify`、serial/指纹/有效期/EKU、sha256 |
| E6 | CA 序列号 | `$GW/*.srl.*` | 签发前后 serial 文件哈希、旧/新证书 serial |
| E7 | token 签发/注册 | `$E\p4-register.txt` + 治理面变更记录 | token 签发人/`expiresAt`（**不记录 token 值**）、注册 HTTP 码、requestId、新指纹 |
| E8 | 停/启 resident | `$E\p4-stop.txt`、`$E\p4-start.txt` | `T_STOP_UTC`、`T_START_UTC`、任务名、进程 |
| E9 | 新证书 mTLS 200 | `$E\p5-new-mtls.txt` | HTTP 200、TLS 版本、authorized、requestId |
| E10 | 旧证书 401 | `$E\p5-old-cert-401.txt` | HTTP 401、`node_certificate_not_enrolled` |
| E11 | DB/心跳/RIT | `$GW/post/` | `node` 行、`runtime_instance`、审计、RIT issue/revoke（无 token） |
| E12 | CRL 状态 | `$GW/crl-status.txt` | `CRL_NOT_AVAILABLE` + 原因（不伪造） |
| E13 | 销毁记录 | `$GW/cleanup/`、`$E\p7-cleanup.txt` | 路径、权限、时间、操作人/见证人；无 key 内容 |
| E14 | 见证/QA/SEC 签署 | 仓库/变更系统 | 具名、时间、结论、残余风险 |

**证据目录权限**：

- 治理面：`/opt/eaagp/evidence/cert-rotation-<WINDOW>/` → `700 root:root`，文件 `600 root:root`，`SHA256SUMS`。
- 节点：`C:\eaagp\evidence\cert-rotation-<WINDOW>` → Administrators/SYSTEM only；`SHA256SUMS.txt`。
- 仓库：只放**摘要与哈希**，不放私钥、token、`resident.env` 全文、完整日志；敏感证据留服务器/节点受控目录。

### 9.2 签署表（窗口时填写；本文不代签）

| 角色 | 姓名/工号 | 结论 | 签名 | 时间（CST） |
|---|---|---|---|---|
| Human 批准人 |  | 批准窗口/CA 方向/RIT bump/销毁 |  |  |
| 治理面 CA 操作人 |  | 签发/验证/序列号 |  |  |
| 节点操作人 |  | 节点替换/重启/验证 |  |  |
| 见证人 |  | 全程见证/偏差 |  |  |
| 治理面 DB/API 复核人 |  | DB/审计/RIT |  |  |
| QA 复核人 |  | 证据/AC |  |  |
| SEC 复核人 |  | 风险/CA 结论 |  |  |
| 回滚负责人 |  | 回滚/恢复 |  |  |

> 签名必须由本人完成；Agent 只能准备表格，不能代签。B-1 的 E-6 豁免不适用于本窗口的生产准入。

---

## 10. CA 评估结论与依赖

### 10.1 SEC 已给出的结论（2026-12-09）

[`SEC 评估：eaagp-ca.key 暴露是否需轮换 CA`](sec-ca-key-exposure-assessment.md) 的结论是：

> **无需换 CA（收紧 + 监控 + 轮换节点证书）**——这是**有条件风险接受**，不是“CA 未被暴露”的证明。

评估要点（与本方案直接相关）：

| 问题 | SEC 结论 |
|---|---|
| 是否已确认 CA 私钥泄露？ | **否**；属于保管失效 + 不可排除的潜在暴露（600 `cocomao`、20 天、无 per-person 审计） |
| 仅凭 CA 私钥能否冒用 `node.win.1`？ | **不能直接冒用**；治理面按 DB 指纹钉扎，注册还需一次性 `enr.` token |
| 能否用于服务端/MITM？ | **否**；平台 CA 仅用于 clientAuth，服务端是 DigiCert 通配符 |
| 是否发现滥用痕迹？ | 已审阅范围内**未发现**；但 shell history/备份/镜像层/Caddy 访问日志 **NOT RUN** |
| 当前处置 | **不换 CA**；轮换节点证书、清理节点私钥副本、收紧、补审计/监控 |
| 结论前提 | `cocomao` 受信且持有人可枚举；无 CA 私钥被读取/复制的证据；无未知节点/指纹/CA 签发产物；节点证书轮换在短窗口内完成 |
| 风险接受有效期 | 建议 **30 天（至 2027-01-08）**，或完成 P0/P1-1 后重评；到期未完成节点轮换或 CA-key 副本扫描 → 默认升级为“建议换 CA” |

### 10.2 本方案如何遵循该结论

- 本方案默认 **A：保留 Platform CA，只换 `node.win.1` 叶证书**；不换 CA、不改 Caddy trust_pool、不重签服务端证书。
- 使用**治理面人类管理员签发的一次性 token**（SEC 评估 P0-1 的口径），不使用已暴露的旧节点私钥去申请 token。
- P4-3 的 RIT epoch 撤销是额外补偿控制；SEC 评估未把它列为必须项，但因旧 key 可能已换取 RIT，本方案建议经 Human 批准后执行。
- P7 清理节点私钥副本（治理面 `secrets/mtls` 旧 key、归档、quarantine）与 SEC 评估 P0-2/P0-3 对齐；工作区 `deploy/node-win.1-mtls.tar.gz` 已于 2026-12-09 核查为 **ABSENT**，`.gitignore` 已精确忽略（`bccf0ae`）；本窗口只做复核，禁止重新引入/提交。
- **不**因为“SEC 说无需换 CA”而把 CA 残余风险写成已关闭；§8.3 保留。

### 10.3 何时必须停止本方案并升级为换 CA

按 SEC 评估 §6，出现任一条件时，**本方案停止（G1 失败）**，按 CA 迁移窗口处理：

1. 在备份/快照/镜像层/其他路径按哈希发现 `eaagp-ca.key` 副本；
2. Shell history/审计/EDR 显示 20 天内有人读取/复制 CA 私钥；
3. 发现未知 CA 签发证书、未知 `node` 行/指纹、异常 `enrollment_tokens`；
4. 主机或 `cocomao` 账号被确认攻陷；
5. 平台 CA 被用于服务端证书、其他服务或对外信任；
6. 节点数增长/多租户/外部节点导致爆炸半径变化；
7. 无法完成备份/主机日志盘点，且 Human 采用“不可证明即视为泄露”口径；
8. 30 天风险接受到期（2027-01-08）仍未完成本方案 P0-1（节点证书轮换）或 SEC P1-1（CA-key 副本扫描）。

> 升级不等于“立即断服”；除“确认滥用/主机失陷”外，可在计划窗口内完成，但旧 CA 在替换完成前仍受信任，窗口应尽量短。

### 10.4 若升级到 B/C：本方案需改动的点（依赖清单）

1. **信任锚**：Caddy `client_auth trust_pool` 从 `eaagp-ca.pem` 换成“旧 CA + 新 CA”bundle；reload Caddy；验证旧/新证书都能握手（过渡期），再移除旧 CA。
2. **治理面直连 mTLS**：若未来启用 `MTLS_CA_FILE`/直连 4433（当前由 Caddy 终止），需同步更新；`tls.ts` 只读一个 CA 文件，过渡期要用 bundle，且 `rejectUnauthorized:false` 的现状需 SEC 复核。
3. **节点信任**：`MTLS_CA_FILE` 是**服务端** CA（DigiCert），换客户端 CA 时通常不变；若服务端证书也换企业 CA，则节点 `server-ca.pem`/链必须更新，属于服务端证书变更。
4. **签发流程**：企业 CA 的 CSR 模板/CN/SAN/EKU/密钥算法/有效期由企业 PKI 决定；当前 `node.win.1.ext`（RSA/10 年）不能直接套用。
5. **CRL/OCSP**：企业 CA 可能提供 CRL/OCSP，但治理面/Caddy 当前不消费；需要实现或书面例外。不能因为“企业 CA 有 CRL”就声称治理面会拒绝吊销证书。
6. **全部证书重签**：不仅 `node.win.1`；`SERVICE_PRINCIPALS` 服务证书、其他节点/未来节点都要重签；需资产清单。
7. **CA key 托管**：新 CA 私钥应使用 HSM/KMS/专用离线 CA，不能重复 `/opt/eaagp/deploy` 共享目录模式；需 SEC 批准。
8. **轮换策略**：90d 有效/60d 轮换/7d overlap 需要应用侧双指纹/双锚支持；当前 DB 单列 `certificate_fingerprint`、无 overlap 实现，需改造或人工窗口。
9. **回滚**：换 CA 的回滚比换叶证书复杂（信任锚回退、旧 CA 证书/CRL 状态）；必须单独设计。
10. **审批**：CA 变更属于跨模块安全边界变更，按 AGENTS 先更新 ADR/契约，再改生产者和消费者；本方案不能替代 CA 迁移 runbook。

> **C-9 的边界**：2026-12-08 的 C-9 企业 CA 只读连通 PASS 只证明“节点用企业 CA 链 + 客户端证书能完成一次只读 `GET /healthz`”；它**不**证明企业 CA 已用于 `node.win.1` 客户端证书签发，也不证明 CA 替换/CRL/生产准入已完成。不得把 C-9 当作 §10 的换 CA 结论。

### 10.5 SEC 评估中仍未闭合的项（本方案不替代）

SEC 评估自身列出的 NOT RUN 仍然有效（**例外**：本文件 §1.1 已补做 `node` 行只读查询，不是 SEC 评估的 DB 快照复核）：CA-key 哈希全盘扫描、备份/快照/镜像层扫描、主机 shell history/`auth.log`、Caddy 访问日志、`node_certificate_not_enrolled` 失败尝试、节点侧 `C:\eaagp\secrets` ACL/日志、CRL/OCSP。**本方案只做节点叶证书轮换，不把这些 NOT RUN 变成 PASS。**

---

## 11. 未执行 / NOT RUN（必须保留）

- **2026-12-11 更新本身**：仅治理面**只读**查询（`healthz`、`docker ps/inspect`、DB `SELECT`、`openssl x509`、`sha256sum`、`stat`）与**静态文件发布**（`node-cert-rotation-card.md` → `/opt/eaagp/console/dist/tools/b1/`，`0644`）；未开窗、未执行卡片中任何轮换命令。
- 未生成 CSR、未签发新证书、未替换 cert/key、未停/启 resident、未切换 DB 指纹、未 bump RIT epoch。
- 未吊销旧证书、未生成/发布 CRL、未做 OCSP；当前平台 CA 无 CA database，CRL **NOT AVAILABLE**。
- 未改 Caddy/Caddyfile/trust_pool、未改治理面 env/compose、未部署、未重启容器、未写 policy、未改迁移。
- 未删除/移动/销毁任何私钥、证书、分发包或备份；未清理 `/opt/eaagp/secrets/mtls/` 旧副本。
- 未登录 `node.win.1`；节点侧路径/任务名/ACL/当前包版本以既有证据为准，窗口 P0 必须现场复核。
- 未做 24h 观察、未做 QA/SEC 具名签署、未做生产准入。
- 本文的“当前值”是 2026-12-09 14:31–14:35 CST 的治理面只读结果；节点侧值未复跑。

---

## 12. 参考

- [B-1 部署包](b-1-deploy-package.md) §0/§2.5/§8.1/§9.1/§11
- [B-1 执行证据（2026-12-09，ABORTED @ S4）](b-1-deployment-evidence-20261209.md) §0/§5/§8/§10
- [B-1 节点侧 Ops 一页卡（N1–N7 / R1）](b-1-node-side-ops-card.md)
- [mTLS 私钥保管复核](mtls-private-key-custody-review.md) §3/§4/§5/§8
- [mTLS 私钥驻留处置（2026-12-09）](mtls-key-custody-action-20261209.md) §1/§3/§7/§8
- [SEC 评估：`eaagp-ca.key` 暴露是否需轮换 CA（2026-12-09）](sec-ca-key-exposure-assessment.md) §0/§4/§6/§8
- [B-1 C-6/C-7/C-9 状态](b-1-c6-c7-c9-status-20261208.md)（C-9 企业 CA 只读连通边界）
- `governance/src/fleet-v1.ts` `POST /api/v1/enrollment-tokens` / `POST /api/v1/nodes`（指纹切换与 `CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`）
- `governance/src/runtime-identity/revocation.ts`（`revokeRuntimeIdentityNode` → `node.revocation_epoch+1`）
- `governance/src/runtime-identity/routes.ts`（`POST /api/v1/runtime/identity/revoke` 需 admin/tenant admin）
- `node-agent/resident.mjs`（resident 每次启动申请短期 enrollment token，L133–145）
- `node-agent/README.md` §启动身份恢复（L447–455）、RIT 章（L367–435）
- `deploy/setup-node-mtls.sh`（平台 CA/叶证书生成方式；10 年、无 CA database）
- 服务器 `/opt/eaagp/deploy/Caddyfile.4433`（client_auth trust_pool）
- 服务器 `/opt/eaagp/secrets/mtls/`（当前私钥托管；700 root / 600 root）

---

## Appendix A：注册脚本模板（节点本机，不打印 token）

> 文件：`C:\eaagp\secrets\rotation-<WINDOW>\rotate-register.mjs`。仅在节点本机执行；只做 `POST /api/v1/nodes`；token 由治理面人类管理员在 P3 签发并交付到 `$TOKEN_FILE`；`rejectUnauthorized:true`；不写 token 到日志；只输出安全字段。**未执行**。

```js
// rotate-register.mjs — EAAGP node.win.1 registration helper
// Usage (rotate):
//   node rotate-register.mjs --cert new.pem --key new.key --token-file token.txt \
//     --ca server-ca.pem --url https://eaagp.lcetron.com:4433 \
//     --node node.win.1 --name node.win.1 --evidence ...\p4-register.txt
// Usage (rollback): same script, --cert/--key = old cert/key, --token-file = admin-issued rollback token.
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, cur, i, arr) => {
  if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1]]);
  return acc;
}, []));
const need = ['cert', 'key', 'token-file', 'ca', 'url', 'node'];
for (const k of need) if (!args[k]) { console.error(`MISSING_ARG=${k}`); process.exit(2); }

const log = [];
const say = (line) => { log.push(line); console.log(line); };

function req({ cert, key, ca, url, method = 'GET', path, body }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const r = request({
      hostname: u.hostname, port: u.port || 4433, path, method,
      cert: readFileSync(cert), key: readFileSync(key), ca: readFileSync(ca),
      rejectUnauthorized: true,
      headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {},
    }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

try {
  const token = readFileSync(args['token-file'], 'utf8').trim();
  if (!token.startsWith('enr.')) { say('TOKEN_FORMAT_INVALID'); process.exit(1); }

  const res = await req({
    cert: args.cert, key: args.key, ca: args.ca, url: args.url, method: 'POST',
    path: '/api/v1/nodes',
    body: { id: args.node, name: args.name ?? args.node, enrollmentToken: token },
  });
  say(`NODE_REGISTER_HTTP=${res.status}`);
  const rid = res.headers['x-request-id'] || res.headers['request-id'] || '';
  say(`REQUEST_ID=${rid}`);
  if (res.status !== 200) { say(`NODE_REGISTER_BODY=${res.text.slice(0, 300)}`); process.exit(1); }

  const row = JSON.parse(res.text);
  say(`NODE_ID=${row.id ?? ''}`);
  say(`NEW_FP=${row.certificate_fingerprint ?? ''}`);
  if (!row.certificate_fingerprint) { say('NEW_FP_MISSING'); process.exit(1); }
  if (args.evidence) writeFileSync(args.evidence, log.join('\n') + '\n', { encoding: 'utf8' });
  process.exit(0);
} catch (e) {
  say(`ERROR=${e.code ?? e.message}`);
  if (args.evidence) writeFileSync(args.evidence, log.join('\n') + '\n', { encoding: 'utf8' });
  process.exit(1);
}
```

**脚本安全说明**：

- token 从 `--token-file` 读取，**不打印**；成功后由操作人删除 token 文件（`Remove-Item $TOKEN_FILE`）；证据只含状态/ID/指纹。
- 旋转与回滚使用**同一个脚本**：`--cert/--key` 指向要注册的证书（新证书或旧证书），`--token-file` 是管理员当次签发的一次性 token。
- `--ca` 是服务端 CA（`server-ca.pem`），不是客户端 CA；`rejectUnauthorized:true` 固定。
- 脚本本身放在节点受控目录（`$R`，ACL 限制），窗口后删除/归档。
- 脚本**不**负责删除 token 文件；避免请求失败时 token 被误删/重复使用。操作人按证据记录“已删除”。

## Appendix B：只读 mTLS 探针模板（`probe-mtls.mjs`）

> 用于 P5-1（新证书期望 200）与 P5-2（旧证书期望 401）。只发 `GET`，`rejectUnauthorized:true`，不发送业务写请求；不打印 token/证书内容。**未执行**。

```js
// probe-mtls.mjs — read-only mTLS probe for cert rotation verification
// Usage: node probe-mtls.mjs --cert <pem> --key <key> --ca <server-ca.pem> \
//   --url https://eaagp.lcetron.com:4433/api/v1/nodes?tenantId=tenant-a \
//   --expect 200 --evidence ...\p5-new-mtls.txt
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, cur, i, arr) => {
  if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1]]);
  return acc;
}, []));
for (const k of ['cert', 'key', 'ca', 'url']) if (!args[k]) { console.error(`MISSING_ARG=${k}`); process.exit(2); }
const expect = Number(args.expect ?? 200);
const u = new URL(args.url);
const log = [];
const say = (line) => { log.push(line); console.log(line); };

const r = request({
  hostname: u.hostname, port: u.port || 4433, path: u.pathname + u.search, method: 'GET',
  cert: readFileSync(args.cert), key: readFileSync(args.key), ca: readFileSync(args.ca),
  rejectUnauthorized: true,
}, (res) => {
  let body = '';
  res.on('data', (d) => (body += d));
  res.on('end', () => {
    const rid = res.headers['x-request-id'] || res.headers['request-id'] || '';
    say(`MTLS_HTTP=${res.statusCode}`);
    say(`TLS_PROTOCOL=${res.socket?.getProtocol?.() ?? ''}`);
    say(`AUTHORIZED=${res.socket?.authorized === true}`);
    say(`REQUEST_ID=${rid}`);
    say(`BODY_PREFIX=${body.slice(0, 200).replace(/\s+/g, ' ')}`);
    if (args.evidence) writeFileSync(args.evidence, log.join('\n') + '\n', { encoding: 'utf8' });
    process.exit(res.statusCode === expect ? 0 : 1);
  });
});
r.on('error', (e) => {
  say(`ERROR=${e.code ?? e.message}`);
  if (args.evidence) writeFileSync(args.evidence, log.join('\n') + '\n', { encoding: 'utf8' });
  process.exit(1);
});
r.end();
```

**说明**：

- `--expect 200`（新证书）或 `--expect 401`（旧证书）。
- `AUTHORIZED=true` 表示客户端对服务端证书链验证通过；服务端是否授权客户端由 HTTP 状态码/治理面判定。
- `BODY_PREFIX` 只截 200 字符，避免大响应/敏感内容；不得把 Authorization/token 写入 URL 或日志。

## Appendix C：窗口记录模板（复制到证据目录）

```text
Window: CERT-ROT-<yyyyMMdd>-<nn>
B-1 baseline: <image digest> / migrations <n> / node pkg 1.0.0-p1-25-b1
Old cert: serial=<...> fingerprint=<...> notAfter=<...>
New cert: serial=<...> fingerprint=<...> notAfter=<...> issuer=<...>
CA: EAAGP Platform CA fingerprint=<...> serial-file-before=<sha256> serial-file-after=<sha256>
T_STOP_UTC=<...> T_REGISTER_UTC=<...> T_START_UTC=<...>
TOKEN: issued_by=<...> expiresAt=<...> consumed=yes (value NOT recorded)
DB before: fingerprint=<...> revocation_epoch=<n> last_seen=<...>
DB after:  fingerprint=<...> revocation_epoch=<n> last_seen=<...>
RIT: old_epoch=<n> new_epoch=<n> issue_status=<...> revoke_status=<...>
mTLS: new=200/TLSv1.3/authorized=true old=401/node_certificate_not_enrolled
CRL: NOT AVAILABLE (no CA database; no CRL/OCSP consumer)
Rollback: NONE | R1 | R2 | R3
Residual risk: <...>
Operator/Witness/CA operator: <name/time/signature>
```

---

**本文结束。状态：PREPARED / NOT RUN；B-1 前置已满足（2026-12-11）；建议窗口 2026-12-12 14:00–15:30 CST，待 Human 批准。**
