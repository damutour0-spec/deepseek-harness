# node.win.1 客户端证书轮换窗口确认（Human 有条件批准 9 项）

- 窗口 ID：`CERT-ROT-20261212-01`
- 窗口：**2026-12-12（周六）14:00–15:30 CST**（90 分钟；节点中断预计 5–15 分钟；治理面不重启）
- 批准日期：2026-12-11（CST）
- 批准人：**Human / Owner（EAAGP 决策人）**
- 执行 / 见证：**刘国良**（节点 Ops，管理员 PowerShell）、**黄国庆**（见证人）
- 状态：**APPROVED — CONDITIONAL / NOT EXECUTED**（仅记录批准与执行条件；未签发、未切换、未重启、未 bump、未销毁）
- 适用对象：**仅 `node.win.1` 的客户端叶证书**（同一 `EAAGP Platform CA`）；不换 CA、不动其他节点
- 配套方案 / 一页卡：`docs/ops/node-cert-rotation-plan.md`、`docs/ops/node-cert-rotation-card.md`（当前位于 `docs/d-h-erp-ssh-rotation-runbook` 分支，commit `1cede91`；feat 主线尚未包含，本记录不复制方案全文）

> **一句话：Human 于 2026-12-11 有条件批准 `node.win.1` 叶证书轮换窗口（2026-12-12 14:00–15:30 CST），共 9 项条件。批准不等于执行：记录时未执行任何轮换动作；窗口内任一异常立即停止；本窗口不构成 AC7/AC8、生产准入、CA 轮换或 PEP/MARKET 变更。**

## 1. 批准所依据的基线（2026-12-11 只读复核）

> 以下事实引自配套方案 §0.0.2（2026-12-11 09:11–09:13Z 治理面只读复核）与 B-1 记录；**窗口 P0 必须在节点本机与治理面重新复核**，本表不作为执行时的替代。

| 项 | 值 |
|---|---|
| 节点 / 租户 / 状态 | `node.win.1` / `tenant-a` / `registered` + `enrolled` |
| 当前证书指纹（DB = 叶证书） | `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A` |
| `revocation_epoch` | `1`（本窗口如执行 RIT bump → `2`） |
| 证书 Subject / Issuer | `CN=node.win.1, O=EAAGP-Node` / `CN=EAAGP Platform CA, O=EAAGP` |
| 证书 Serial | `44:D0:79:72:E6:7A:B2:8A:2E:D0:20:F2:87:A6:36:56:F2:8B:70:64` |
| 证书有效期 | `notBefore=2026-11-19T02:06:51Z` / `notAfter=2036-11-16T02:06:51Z` |
| CA 证书 sha256 | `eea246733955a63b2391d617e06f15c7db1b2b98689f3415b0bf759f33b26ba2`（`deploy/mtls/eaagp-ca.pem` 与 Caddy trust_pool `deploy/certs/eaagp-ca.pem` 同字节） |
| CA 私钥 / CA database | `/opt/eaagp/secrets/mtls/eaagp-ca.key`，`600 root:root`；**无 `index.txt`/`crlnumber` 的 CA database → CRL `NOT AVAILABLE`** |
| 节点包 / 路由 / 配置 | `1.0.0-p1-25-b1`；`SESSION_PENDING_ROUTE=nodes`；`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env` |
| B-1 前置 | 24h 观测（技术）**PASS**：`T_switch=2026-12-10T07:31:33Z` → `2026-12-11T07:31:33Z`，O1–O8 达标；AC7/AC8、生产准入是独立门禁 |
| 治理面运行态 | `healthz=200`；`deploy-governance-1` running / restart **0**；`deploy-caddy-1` up；本窗口不重启 |
| 旧证书 CA 级状态 | **未执行 CA 吊销**；CA 无 CRL 能力；节点仍 `enrolled`；开窗前以旧证书基线 `200` 复核 |

## 2. Human 有条件批准的 9 项

> 共 **9 项**；第 9 项内含三个子条款（不含 CA/PEP/MARKET、不构成 AC7/AC8/准入、异常立即停）。9 项之外未授权。

| # | Human 有条件批准 | 窗口必须留下的证据 / 判定 |
|---|---|---|
| **1** | **窗口固定为 2026-12-12 14:00–15:30 CST**（90 分钟）；不得自行延长、提前或改期；需改期须重新取得书面批准 | 变更单/窗口授权（E0）；`T_STOP`、`T_REGISTER`、`T_START`、窗口关闭时间；超过 15:30 未完成 → 按当前状态停止/回滚，不以“再做一步”收尾 |
| **2** | **执行人/见证人：刘国良、黄国庆**；节点侧双人同时在场；Agent 不代签；签名须本人完成 | 签署表（§7）姓名/时间/结论；CA key、token、指纹切换、旧 key 销毁、RIT 撤销五个双人点均有第二人见证记录 |
| **3** | **仅轮换 `node.win.1` 的客户端叶证书，且同一 `EAAGP Platform CA`**；CN/SAN 保持 `node.win.1`；**治理面/Caddy 不重启、不部署**；不生成/读取 CA 私钥；不换服务端证书、不动其他节点；不改 policy/env/compose/migration | 新证书 subject/issuer/SAN/serial/fingerprint；CA 证书 sha256 不变；`docker ps/inspect` 的 restart 仍 0；无 `git`/env/compose/policy/migration 变更；未操作 CA 私钥 |
| **4** | **RIT bump 1→2**：预先批准 `POST /api/v1/runtime/identity/revoke`（`nodeId=node.win.1`、`tenantId=tenant-a`、reason 含窗口 ID），使 `revocation_epoch 1→2`；并验证**旧 RIT 失效、新 RIT 可用、影响可控** | 响应 `revocationEpoch=2` / `revoked=true`；审计 `runtime.identity.revoke` / `RUNTIME_IDENTITY_NODE_REVOKED`；旧 RIT 请求 → **401 `RUNTIME_IDENTITY_EPOCH_STALE`**（若无法安全保留旧 token 复放，须在证据中注明方法局限，不得写成已验证）；新 RIT 签发 `PERMIT/RUNTIME_IDENTITY_ISSUED`、epoch=2、scope 含 `qms.tool.invoke,mkt.session.read`、audience `eaagp-gateway`；心跳恢复且无 >2 分钟断档 |
| **5** | **旧证书失效的双证据**：开窗前旧证书基线 **`200`**（且未 CA 吊销）；切换后旧证书必须 **`401 node_certificate_not_enrolled`**；新证书 `200` | 旧证书基线 `GET /api/v1/nodes?tenantId=tenant-a` → 200/TLS authorized；切换后同一旧证书 → 401 且 body/错误码为 `node_certificate_not_enrolled`；新证书 → 200；DB `certificate_fingerprint` = 新指纹；旧 serial/指纹已记录 |
| **6** | **接受 `CRL NOT AVAILABLE`**：本窗口**不做 CA 级吊销**，也不宣称已吊销；只实现运行期失效（DB 指纹切换） | `crl-status.txt` 写明 `CRL_NOT_AVAILABLE: platform CA has no openssl ca database; governance/Caddy do not consume CRL/OCSP`；旧证书标记 `RETIRED / runtime-revoked; CA-CRL NOT AVAILABLE`；证据/汇报不得出现“已吊销”“CRL 已发布”“OCSP 通过” |
| **7** | **旧私钥先加密隔离 ≥24h，QA/SEC 复核签署后才销毁**；24h 内保留 R2 回滚能力；销毁节点侧与治理面副本；不得把“删除”写成“不可恢复” | 加密隔离位置/方式（AES-256 或等效）、密文哈希、密钥/口令与密文分离保管记录；≥24h 稳定性证据；QA/SEC 复核签署；销毁时间/路径/权限/操作人/见证人；实际销毁方法（`shred -u`/安全删除等）及局限；无 key 内容入证据 |
| **8** | **证据封存**：治理面证据目录 `700 root:root`（文件 `600`）；节点证据仅 `Administrators` + `SYSTEM`；生成 `SHA256SUMS`；**Ops + QA 签署**；私钥/token/`resident.env` 全文/完整 Authorization 日志不入证据、不入聊天 | 两侧目录 ACL/属主；`SHA256SUMS`/`SHA256SUMS.txt`；Ops 与 QA 具名签署（§7）；证据清单（E0–E14）逐项可核；无敏感材料 |
| **9** | **边界与停止**：①**不含 CA**（不换 CA、不生成/读取 CA 私钥、不做 CA 迁移）；②**不含 PEP**（不改 `AUTHZ_PEP_MODE`、不改 PEP/路由策略）；③**不含 MARKET**（不改 `MARKET_*`、不开/关市场开关）；④**不构成 AC7/AC8 判定、不构成生产准入、不关闭 B-1 之外的任何门禁**；⑤**异常立即停** | 窗口前后 env/compose/policy/`MARKET_*`/`AUTHZ_PEP_MODE` 快照一致；AC7/AC8/准入仍为 `NOT RUN`/`NOT ADMITTED`；出现 §5.3 任一异常 → 立即停止并按 R1/R2 处置，不跳过验证 |

### 2.1 第 4 项（RIT bump）的准确含义

- 这是**节点级 RIT 撤销**：`node.revocation_epoch` 从 `1` 增到 `2`，该节点此前签发的全部 RIT 因 epoch 落后而立即失效（认证层返回 `401 RUNTIME_IDENTITY_EPOCH_STALE`），不是“轮换 RIT 签名密钥”，也不是撤销会话/Grant/证书。
- **影响**：节点旧 RIT 立即不可用；resident 重启后必须以新证书换取 epoch=2 的新 RIT；在换取成功前，心跳/gateway/MCP 可能短暂 `401`。生产 RIT TTL 为 1800s，最大 3600s；若本项未执行或失败，旧 RIT 在 TTL 内仍可能有效，必须在证据中登记该残余风险，**不得写成已撤销**。
- **验证**：优先用窗口前/切换前签发的旧 RIT 做一次受控请求（不把 token 写入证据/聊天）；若无法安全保留旧 token，至少以 `revocation_epoch=2` + 撤销审计 + 节点重启后新 RIT epoch=2/心跳恢复为证，并明确“未直接复放旧 token”。

## 3. 开窗前必须重新确认（G0–G7）

> 任一不满足 → **S0 停止，不开窗，不改任何东西**。本节是批准条件 1–9 的执行门禁，不替代配套方案。

| 门 | 复核内容 |
|---|---|
| **G0** B-1 关闭 | B-1 24h（技术）PASS 仍成立；`1.0.0-p1-25-b1` 已安装；节点在线/心跳新鲜；无未关闭的 B-1 回滚/复开 |
| **G1** CA 结论 | SEC 2026-12-09 结论 A（保留 Platform CA、只换节点证书，有条件）仍成立；§10.3 升级条件未触发；Human 已书面接受 CRL 不可用 |
| **G2** 授权 | 本确认单 + §7 签署；窗口、范围、RIT bump、旧密钥销毁时点均已覆盖；回滚负责人已指定 |
| **G3** 节点 | 管理员 PowerShell 可登录；`MfgDshNodeAgent*` 任务名与实际配置已复核；`RESIDENT_CONFIG`/cert/key 路径与 `resident.env` 一致；无 RUNNING TaskRun；备份空间足够 |
| **G4** 治理面/CA | `healthz=200`；governance/Caddy running 且 restart=0；CA key `600 root:root`；`eaagp-ca.srl` 存在可写；Caddy 配置/trust_pool 已备份 |
| **G5** 秘密 | 新私钥只在节点生成；token 只在受控文件/内存，TTL 900s、用后删除；证据/聊天/工单不含私钥/token/`resident.env` 全文 |
| **G6** 回滚 | 旧 cert/key 已备份且 ACL 收紧；旧证书**尚未** CA 吊销；回滚 token 的取得路径已确认；R2 所需旧 key 在 24h 内可用 |
| **G7** 冻结 | 窗口内无 B-1、policy、env/compose、节点包、Caddy、其他证书变更 |

## 4. 窗口内顺序与停止点（摘要）

| 时点 | 动作 |
|---|---|
| T-24h | 确认 G0–G7；冻结变更；排空/接受在途 TaskRun；通知见证人 |
| T-60m | 治理面只读预检；CA/序列号/Caddy/DB 备份；节点 P0 预检 |
| T0 | 停 resident（`T_STOP`）；人类管理员签发一次性 token；节点用**新证书 + token** `POST /api/v1/nodes` 切 DB 指纹（`T_REGISTER`） |
| T0+2m | RIT bump 1→2；原子替换 cert/key；启动 resident（`T_START`） |
| T0+5m | 新证书 mTLS 200；旧证书 401 `node_certificate_not_enrolled`；心跳/RIT 首轮 |
| T0+15m | DB 行、审计、日志、无新增 5xx；决定继续或回滚 |
| T0+30m | 密集观察结束；签署窗口记录；进入 24h 观察 |
| T+24h | 稳定性复核；QA/SEC 复核；才可销毁旧 key/治理面副本 |

**停止点（S0–S8）与 §5.3 异常**：任一触发即停止；从发现失败起 **10 分钟内**决定 R1/R2，超时升级 Human/回滚负责人。**不得**为了“看起来成功”跳过旧证书 401、RIT、心跳或 DB 校验。

## 5. 判定、异常与回滚

### 5.1 通过判定（全部满足）

- 新证书 `200`、TLSv1.3、`authorized=true`；旧证书 `401 node_certificate_not_enrolled`（不得 200）。
- DB：`certificate_fingerprint` = 新指纹；`revocation_epoch=2`（若第 4 项执行）；`last_seen` 新鲜。
- `runtime_instance` `ready`；心跳无 >2 分钟断档；RIT `runtime.identity.issue` `PERMIT`，scope 含 `qms.tool.invoke,mkt.session.read`。
- 15–30 分钟观察无新增 5xx、无异常 DENY、resident 任务 Running；治理面 healthz 200、restart 仍 0。
- 旧证书 401 的响应体/错误码与 `node_certificate_not_enrolled` 一致；若为等价错误码，须在证据中写明实际值，不得笼统写“401 已吊销”。

### 5.2 回滚（R1–R3）

| 场景 | 动作 |
|---|---|
| **R1**：`POST /nodes` 未成功、DB 指纹未变 | 启动 resident；确认旧指纹/旧证书 200/心跳恢复；不需 DB 操作 |
| **R2**：DB 指纹已切新证书，但文件替换/启动/验证失败（旧 key 未销毁、旧证书未 CA 吊销） | 停 resident；人类管理员签发回滚 token；用**旧证书 + 回滚 token** 切回旧指纹；恢复旧 cert/key；启动并验证；≤10 分钟决定 |
| **R3**：旧 key 已销毁或旧证书已 CA 吊销 | 不可回滚；重新生成 key/CSR、签发另一张新证书并重新注册；按新变更/恢复事件处理，记录新窗口 ID |

> RIT bump 后 R2 **不会**恢复旧 RIT；新 RIT 使用 epoch=2 属预期，须在回滚记录中写明。24h 内保留旧 key 的目的就是保留 R2 能力；因此加密隔离不得阻断经批准的解封路径。

### 5.3 立即停止的异常（任一）

`healthz ≠ 200`；治理面 5xx/Caddy 502；新证书 401；心跳中断 >2 分钟；DB 指纹与预期不符；旧证书仍 200；RIT 403 或旧 epoch 未失效；私钥/token 泄露到聊天/证据/仓库；CA key 异常；未授权变更；节点 crash loop；发现窗口外变更。

## 6. NOT RUN（记录时必须保留）

- 未生成新 key/CSR；未签发新证书；未签发 enrollment token；未切换 DB 指纹；未替换 cert/key；未停/启 resident。
- 未执行 RIT bump；未验证旧 RIT 401/新 RIT；未做旧证书 401 实测；未做 24h 观察。
- 未做 CA 级吊销、未生成/发布 CRL、未做 OCSP；平台 CA 无 CA database，CRL **NOT AVAILABLE**。
- 未删除/移动/销毁任何私钥、证书、分发包或备份；未清理 `/opt/eaagp/secrets/mtls/` 旧副本。
- 未改 Caddy/Caddyfile/trust_pool、未改治理面 env/compose/policy/migration、未部署、未重启容器；未改 `AUTHZ_PEP_MODE`、`MARKET_*`。
- 未做 AC7/AC8 判定、未做生产准入、未做 QA/SEC 具名签署；本文件只记录 Human 有条件批准。
- 节点侧实际任务名/路径/ACL/当前包版本仍以窗口 P0 现场复核为准；本记录不把既有证据升级为“已复核”。

## 7. 签署

| 角色 | 姓名 / 指定 | 日期 | 结论 / 签署 |
|---|---|---|---|
| Human / Owner | Human（EAAGP 决策人） | 2026-12-11 | **有条件批准 9 项（§2）；批准不等于执行** |
| 节点 Ops | 刘国良（指定） |  | 待窗口签署（本人） |
| 见证人 | 黄国庆（指定） |  | 待窗口签署（本人） |
| QA |  |  | 待窗口后独立复核；不代签 |
| SEC |  |  | 待旧私钥销毁前/风险复核；不代签 |
| 回滚负责人 |  |  | 窗口前指定并签署 |

> 本记录由执行 Agent 整理，**Agent 不代签**。Human 批准 9 项不等于 QA/SEC 已复核，也不等于窗口内每一步已执行或通过。

## 8. 参考与关联

- 配套方案与节点侧一页卡：`docs/ops/node-cert-rotation-plan.md`、`docs/ops/node-cert-rotation-card.md`（`docs/d-h-erp-ssh-rotation-runbook` 分支，commit `1cede91`；含 P0–P7、R1–R3、E0–E14）。
- [mTLS 私钥保管复核](mtls-private-key-custody-review.md)、[私钥驻留处置（2026-12-09）](mtls-key-custody-action-20261209.md)。
- [B-1 节点侧 Ops 一页卡](b-1-node-side-ops-card.md)、[恢复 node.win.1 任务卡](node-restore-node-win-1-card.md)。
- B-1 24h 验收记录与 AC7/AC8 签认在 ops 文档分支；本记录只引用其结论，不重判。
- 同批文档：[EAAGP 集成验收追记（PR #54）](integration-acceptance-20261210.md)。

**本文结束。状态：`APPROVED — CONDITIONAL / NOT EXECUTED`；窗口 2026-12-12 14:00–15:30 CST。**
