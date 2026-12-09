# SEC 评估：`eaagp-ca.key` 暴露是否需轮换 CA

- 日期：2026-12-09（CST，UTC+08:00）
- 评估人：SEC Agent（受 Human 授权，只读评估，不执行轮换）
- 对象：治理面主机 `EAAGP`（`10.0.6.185`）上的 `eaagp-ca.key`（EAAGP Platform CA 私钥）
- 触发：[`mtls-key-custody-action-20261209.md`](mtls-key-custody-action-20261209.md)（2026-12-09 私钥迁移/收紧）与 [`mtls-private-key-custody-review.md`](mtls-private-key-custody-review.md)
- 性质：**只读评估**。未连接生产、未读取任何私钥内容、未改权限、未改 DB、未轮换/签发/吊销证书、未重启服务。
- 结论：**无需换 CA（收紧 + 监控 + 轮换节点证书）**——但这是**有条件风险接受**，不是“CA 未被暴露”的证明；触发条件见 §6。

---

## 0. 结论摘要

| 问题 | 结论 | 依据 |
|---|---|---|
| 是否已确认 `eaagp-ca.key` 泄露？ | **否**。属于**保管失效 + 不可排除的潜在暴露**，不是已证实的泄露 | 私钥 `600 cocomao`、目录 `775`、父目录 `777`；`/tmp` 两份副本是 **`node.win.1.key` 而非 CA 私钥**；CA 私钥不在分发包、不在仓库、未被常驻服务引用 |
| 持有 CA 私钥能否签发任意节点证书？ | **技术上可以签发任意客户端证书**；但**签发的证书不能直接成为可用节点身份** | Caddy 只做证书链校验；治理面按 DB `certificate_fingerprint` + `enrollment_status='enrolled'` 判定节点身份；新节点还需一次性 `enr.` 注册令牌 |
| 能否冒用现有 `node.win.1`？ | **仅凭 CA 私钥不能**；需要 `node.win.1` 私钥（该私钥另有已确认的多副本暴露） | 新证书指纹必然变化，DB 指纹不匹配；重签同指纹证书仍需节点私钥才能完成 mTLS |
| 是否可用于服务端身份/MITM？ | **否** | 4433 服务端证书是 DigiCert `*.lcetron.com`；平台 CA 未进入节点/浏览器信任库；平台 CA 只用于 **clientAuth** |
| 是否发现滥用痕迹？ | **已审阅范围内未发现**；但不能证明没有 | 节点表仍 2 行（仅 1 个真实节点）、指纹未变、RIT/审计主体只有 `node.win.1`；主机日志/备份/Caddy 访问日志未审 |
| 是否有私钥访问审计？ | **没有** | 仓库/证据中无 auditd/FIM 规则、无私钥读取日志；`cocomao` 为共享账号且属 docker 组，无法按人归因 |
| 是否需要换 CA？ | **当前无需换 CA**；必须轮换 **`node.win.1` 证书/私钥**、收紧、补审计与监控 | 见 §4、§5 |
| 何时改为“建议换 CA/必须立即换 CA”？ | 见 §6 升级条件 | — |

> **一句话：** `eaagp-ca.key` 的暴露面比 `node.win.1.key` 小得多——它没有 `/tmp` 副本、没有进入分发归档、没有被服务读取；而“CA 私钥单独不足以冒用已登记节点”由治理面的指纹钉扎 + 注册令牌保证。真正已确认的暴露是**节点私钥**（迁移前主机 1 份 + `/tmp` 2 份 + 本工作区归档 1 份），因此本窗口的第一优先级是**轮换节点证书**，不是换 CA。

---

## 1. 授权、范围与方法

### 1.1 授权边界

| 项 | 内容 |
|---|---|
| Human 授权 | 评估 `eaagp-ca.key` 暴露是否需轮换 CA |
| 允许 | 只读查阅仓库文档/证据/代码；只读核对公开证书元数据；产出本评估并 commit |
| 禁止 | 轮换/签发/吊销证书；改主机权限/配置/DB；重启服务；复制或导出私钥；执行任何生产变更 |
| 本次实际 | 文档与证据复核；公开证书（`node.win.1.pem`）日期/序列号/指纹读取；仓库工作区密钥文件存在性检查；未执行任何生产命令 |

### 1.2 证据等级

| 等级 | 含义 | 本文示例 |
|---|---|---|
| **实测** | 有主机侧或仓库证据文件支持 | 权限/属主、sha256、节点证书 `notBefore/notAfter`、归档成员 |
| **代码事实** | 仓库代码/脚本可直接证明 | Caddy `client_auth`、治理面指纹查询、注册令牌校验 |
| **推断** | 由脚本顺序/参数推断，未直接取证 | CA 证书有效期、CA 生成时刻 |
| **NOT RUN** | 本次未执行，结论不得当作已验证 | 备份/快照扫描、shell history、Caddy 访问日志、DB 实时查询 |

> 本文未打印任何私钥内容；引用的 sha256 是文件摘要，不是密钥材料。

### 1.3 关键 NOT RUN（详见 §9）

主机 `auth.log`/`last`、`cocomao` shell history、备份/VM 快照、docker 镜像层/卷、Caddy 访问日志、DB 实时 `node`/`enrollment_tokens` 查询、节点侧文件与日志、CRL/OCSP 检查——**均未执行**。因此“未发现滥用”只代表**已审阅证据范围内**没有痕迹，不等于“绝对没有被读取”。

---

## 2. 事实基线

### 2.1 `eaagp-ca.key` 的驻留时间线

| 时间（CST） | 事实 | 证据 |
|---|---|---|
| 2026-11-19 10:06（约） | CA 与 `node.win.1` 证书同批生成；节点证书 `notBefore=2026-11-19T02:06:51Z`（=10:06:51 CST）；脚本先生成 CA、后签发节点证书 | [`setup-node-mtls.sh`](../../deploy/setup-node-mtls.sh)；节点证书实测 |
| 2026-11-19 → 2026-12-09 14:19 | `eaagp-ca.key` 位于 `/opt/eaagp/deploy/mtls/`，**`600 cocomao:cocomao`**；目录 `775 cocomao`；父目录 `/opt/eaagp/deploy` = **`777`** | [`pre-inventory.txt`](evidence/mtls-key-custody-20261209/pre-inventory.txt) |
| 2026-12-09 14:19 | 迁入 `/opt/eaagp/secrets/mtls/`，目录 `700 root:root`，私钥 **`600 root:root`**；sha256 不变 | [`hash-equality.txt`](evidence/mtls-key-custody-20261209/hash-equality.txt)、[`final-state.txt`](evidence/mtls-key-custody-20261209/final-state.txt) |

- 暴露窗口约 **20 天 4 小时**（2026-11-19 10:06 → 2026-12-09 14:19）。
- `600` 的含义：**不是 world-readable**；能读的集合 = `cocomao` 账号持有人 + `root` + `docker` 组（`cocomao` 属 docker 组，等价 root 级能力）。
- 生成时脚本在签发后执行 `chmod 600`；生成瞬间的 umask 中间态未取证（不影响“20 天窗口内为 600”的主结论）。

### 2.2 `/tmp` 副本：是节点私钥，不是 CA 私钥

本次处置在 `/tmp` 发现 2 份 **`node.win.1.key`** 的完全相同副本：

| 路径 | 权限/属主 | 时间 | sha256 |
|---|---|---|---|
| `/tmp/tmp.4AQmzVVdnx/node.win.1.key` | `600 cocomao`（目录 `700`） | 2026-11-19 10:06 | `e30ea407…6ac6bcd` |
| `/tmp/tmp.4lHvGpjBsz/node.win.1.key` | `600 cocomao`（目录 `700`） | 2026-11-19 10:06 | `e30ea407…6ac6bcd` |

- 两份均为 `node.win.1.key`，**不是 `eaagp-ca.key`**；已移入 `quarantine-20261209`（`600 root:root`），源路径 `ABSENT`。
- 证据：[`stray-copies.txt`](evidence/mtls-key-custody-20261209/stray-copies.txt)。

> **需要纠正的常见误读：** “`/tmp` 有 CA 私钥副本”**不成立**。`/tmp` 暴露的是节点私钥；CA 私钥是否有 `/tmp`/其他副本，本次**未做 CA-key 哈希全盘扫描**（NOT RUN），不能据此说“没有”，但也不能说“有”。

### 2.3 分发包与仓库

| 检查 | 结果 | 证据 |
|---|---|---|
| `node-win.1-mtls.tar.gz` 是否含 CA 私钥？ | **否**。成员只有 `node.win.1.pem`、`node.win.1.key`、`server-ca.pem` | `tar -tzf` 实测 |
| CA 私钥是否被任何常驻服务/容器/cron 引用？ | **否**。只有归档探针脚本默认路径与仓库手工脚本引用节点私钥；`/etc`、compose、systemd、cron 无引用 | [`pre-refs.txt`](evidence/mtls-key-custody-20261209/pre-refs.txt) |
| CA 私钥是否在 git 跟踪文件中？ | **否**。`git ls-files` 无 `.key/.pem/.p12/.pfx/.tar.gz`；历史新增检查无密钥文件 | `git ls-files` / `git log --all --diff-filter=A` 实测 |
| 本工作区是否有 `eaagp-ca.key`？ | **未发现**以 `eaagp-ca` 命名的文件 | 文件名扫描实测；未做全盘哈希扫描（NOT RUN） |
| 本工作区是否有节点私钥归档？ | **有**：`deploy/node-win.1-mtls.tar.gz`（未跟踪、未被 `.gitignore` 覆盖），sha256 `8426067981d9…f52b9` 与主机归档**完全一致**；含 `node.win.1.key` | 实测 |

> **工作区风险（独立于 CA）：** `deploy/node-win.1-mtls.tar.gz` 是生产节点私钥的**第 4 份已知副本**（主机 + 2 个 `/tmp` + 本工作区），且 `.gitignore` 只忽略 `*.zip`、未忽略 `*.tar.gz`；一次 `git add -A` 就可能把节点私钥提交进仓库。**本次不删除、不提交该文件**；建议立即移入受控加密存储并补 ignore 规则（见 §5 P0-3）。

### 2.4 CA 证书与节点证书

| 项 | 值 | 证据 |
|---|---|---|
| CA 主体 | `CN=EAAGP Platform CA, O=EAAGP`，自签，`CA:TRUE` | [`pre-inventory.txt`](evidence/mtls-key-custody-20261209/pre-inventory.txt) 分类 |
| CA 密钥 | RSA 4096-bit，PKCS#8 | 处置记录 §1 |
| CA 有效期 | 按脚本 `-days 3650` 推断为 **10 年**（约 2026-11-19 → 2036-11-16）；未读取 CA 证书原文 | [`setup-node-mtls.sh`](../../deploy/setup-node-mtls.sh)（推断） |
| 节点证书主体 | `CN=node.win.1, O=EAAGP-Node`，`CA:FALSE`，`extendedKeyUsage=clientAuth` | 公开证书实测 |
| 节点证书密钥 | RSA 2048-bit | 处置记录 §1 |
| 节点证书有效期 | **`notBefore=2026-11-19T02:06:51Z`，`notAfter=2036-11-16T02:06:51Z`（10 年）** | 公开证书实测 |
| 节点证书序列号 | `44D07972E67AB28A2ED020F287A63656F28B7064` | 公开证书实测 |
| 节点证书 SHA-256 指纹 | `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A` | 实测；与 DB `certificate_fingerprint` 一致（[`C1-B 只读清闸`](c1-b-readonly-clearance-20261207.md) §2.1） |

> 10 年有效期且无 CRL/OCSP：一旦私钥泄露，**无法单张吊销**，只能更换 CA/信任锚。这是本文建议把“缩短有效期 + 建立 CA 轮换”纳入 PKI 改进项的原因，但不等于本次必须立即换 CA。

### 2.5 CA 使用范围

| 用途 | 是否使用平台 CA | 证据 |
|---|---|---|
| 签发节点**客户端**证书 | **是**（唯一签发脚本：`setup-node-mtls.sh`） | [`setup-node-mtls.sh`](../../deploy/setup-node-mtls.sh) `openssl x509 -req -CAkey eaagp-ca.key` |
| Caddy 4433 校验**客户端**证书链 | **是**（`client_auth { mode request; trust_pool file /etc/caddy/certs/eaagp-ca.pem }`） | [`Caddyfile.4433`](../../deploy/Caddyfile.4433) |
| 4433 **服务端** TLS 证书 | **否**。服务端是 DigiCert `*.lcetron.com`（issuer `GeoTrust G2 TLS CN RSA4096 SHA256 2022 CA1`，`valid_to=2027-03-20`） | [`B-1 C-9 证据`](evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt) |
| 治理面 3000 直连 TLS | **否作为强制校验**。`tlsServerOptions` 为 `requestCert:true, rejectUnauthorized:false`；生产 compose 未映射 3000 | [`tls.ts`](../../governance/src/tls.ts)；[`docker-compose.prod.yml`](../../deploy/docker-compose.prod.yml) |
| 节点 `MTLS_CA_FILE`（校验服务端） | **否**。节点信任的是服务端 CA（DigiCert/企业 CA），不是平台 CA | [`node-agent/transport.mjs`](../../node-agent/transport.mjs)、节点分发包成员 `server-ca.pem` |
| 服务间 `SERVICE_PRINCIPALS`（sec/flt） | **没有证据表明由该 CA 签发**；且其身份由环境变量中的指纹白名单决定，不靠 CA 主体名 | [`global-runtime-auth.ts`](../../governance/src/global-runtime-auth.ts) |

**结论：** 平台 CA 是**纯 clientAuth 信任锚 + 节点客户端证书签发者**；不用于服务端身份、不用于浏览器/节点校验服务端、不构成对外 MITM 能力。

### 2.6 签发记录与节点数量

| 项 | 事实 |
|---|---|
| 签发脚本 | 仅 `deploy/setup-node-mtls.sh`；手工执行，无 API/自动化，无签发台账 |
| CA 序列状态 | `eaagp-ca.srl` 41 B（单值，40 hex + 换行）；长度与节点证书序列号 `44D0…7064`（40 hex）一致；**它是“最后签发序列”，不是签发日志**（未读取 `.srl` 原文，按文件长度推断） |
| 主机上可见的节点证书 | 1 张 `node.win.1.pem`（另 1 份在分发归档中）；无其他 `*.pem` 叶证书证据 |
| DB 节点表 | **2 行**：`node.win.1`（真实、enrolled、指纹 `C3:2B:…:CE:6A`）；`node-ui-verify-01`（幽灵登记，指纹 **NULL**，无法以节点身份认证） |
| 生产可用节点 | **1 个**：`node.win.1`（`dsh.win.1`） |
| RIT 签发 | 累计 354，近 7 天 192，**全部 `node.win.1`**；幽灵节点 0 次 |

证据：[`C1-B 只读清闸`](c1-b-readonly-clearance-20261207.md) §2.1/§2.5；[`B-1 部署包`](b-1-deploy-package.md)（“本窗口只有 `node.win.1` 一个生产节点”）。

> **签发记录结论：** 可证的签发是 **1 张节点客户端证书**；由于没有 CA 签发日志，**无法从现有证据证明历史上没有其他签发**。但任何“其他证书”要在平台生效，必须同时出现在 `node.certificate_fingerprint` 且 `enrollment_status='enrolled'`——当前 DB 只有 1 个真实指纹。

### 2.7 滥用痕迹（已审阅范围）

| 检查 | 结果 | 说明 |
|---|---|---|
| 是否有未知节点行/指纹？ | **未发现**。仅 `node.win.1` 有真实指纹；幽灵节点 NULL 指纹无法认证 | DB 快照（2026-12-07） |
| `node.win.1` 指纹是否被改过？ | **未见变更**。自 2026-11-19 起为 `C3:2B:…:CE:6A`，与当前证书一致 | C1-B、B-1 证据 |
| 是否有未知主体的 mTLS 流量？ | **未发现**。审计主体只有 `node.win.1`；RIT 只签发给它 | C1-B T0/审计 |
| 是否有新的 CA 签发产物？ | **未发现**。`deploy/mtls` 目录只有 1 张叶证书 + 1 个归档；其他路径未扫描 | pre-inventory |
| 是否有异常 401 / 未登记证书尝试？ | **未审**。`node_certificate_not_enrolled` 分支不写 `authz_log`，无法从审计反查 | 代码事实 |
| Caddy 访问日志 / 主机 `auth.log` / `last` | **NOT RUN** | 未取证 |
| 备份/快照/镜像层中的 CA 私钥副本 | **NOT RUN** | 未取证 |

> **结论：** 已审阅范围内**没有滥用证据**；但由于失败 mTLS 尝试不落审计、主机日志未审、备份未扫，**不能把“没有痕迹”当作“没有被尝试/读取”**。

### 2.8 私钥访问审计

| 项 | 事实 |
|---|---|
| auditd / 文件完整性监控 | 仓库与证据中**未见**对 `/opt/eaagp/deploy/mtls` 或 `secrets/mtls` 的 audit 规则 |
| 私钥读取日志 | **无**。没有记录“谁、何时、哪个进程”读取 `eaagp-ca.key` |
| 迁移前打开句柄 | `lsof +D` 为空（仅证明迁移瞬间无进程持有，不证明 20 天内没读过） |
| 账号可归因性 | `cocomao` 是共享运维账号，且在 `docker` 组；多人/多 Agent 共用，**无法按人归因** |
| Shell history / SSH 登录记录 | **NOT RUN** |

> **结论：** 在 2026-11-19 → 2026-12-09 窗口内，**不存在可证明“未被读取”的技术证据**；只能证明文件权限是 `600`、没有常驻进程持有。风险接受必须建立在这一事实上，而不是“600 就等于安全”。

---

## 3. 风险分析

### 3.1 是否构成“CA 泄露”？

**不构成已确认的 CA 私钥泄露；构成保管失效与不可排除的潜在暴露。**

支持“未确认泄露”的事实：

1. 私钥文件 `600`，属主 `cocomao`；不是 world-readable。
2. `/tmp` 两份副本是 `node.win.1.key`，**不是 CA 私钥**。
3. CA 私钥**不在**分发归档（归档仅含节点证书/私钥 + DigiCert 根 CA）。
4. CA 私钥**不在** git 跟踪/历史；本工作区未发现以 `eaagp-ca` 命名的文件（未扫描工作区内归档内容、未做全盘哈希扫描）。
5. 没有任何常驻服务/容器/cron 读取 CA 私钥（引用扫描）。

支持“不能排除暴露”的事实：

1. 20 天窗口内，`cocomao` 共享账号 + `docker` 组均可读；无 per-person 审计。
2. 父目录 `/opt/eaagp/deploy` 为 `777`（本地用户可以替换/改名目录；不能直接读 `600` 文件，但扩大攻击面）。
3. 未扫描备份/VM 快照/镜像层；CA 私钥曾位于部署目录，存在被备份带走的可能。
4. 未做 CA-key 哈希全盘扫描；不能证明没有其他副本。
5. 同目录的节点私钥已确认至少有 3 份主机侧副本（`deploy/mtls` + 2 个 `/tmp`），另有本工作区归档，说明该目录的日常操作并不严谨。

### 3.2 持有 CA 私钥能做什么、不能做什么

| 攻击路径 | 仅持有 CA 私钥是否可行？ | 原因 |
|---|---|---|
| 冒用现有 `node.win.1` | **否** | 新证书指纹变化，DB 指纹钉扎不匹配；要重签“同指纹”证书仍需节点私钥完成握手 |
| 新建一个被平台接受的节点 | **否（单独）** | 需要一次性 `enr.` 注册令牌 + `POST /api/v1/nodes`；令牌由人类或已登记节点签发，CA 私钥不能生成 |
| 通过 Caddy TLS 层（拿到 4433 入口） | **是** | Caddy 只校验证书链；但随后治理面按指纹查 DB，未登记则 401 `node_certificate_not_enrolled` |
| 伪造服务端 / MITM 节点 | **否** | 节点信任的是 DigiCert/企业服务端 CA；平台 CA 不在节点信任库 |
| 读取业务数据 | **否（单独）** | 需要已登记节点身份或人类 token |
| 对平台做 DoS/探测 | **有限** | 可持有效链证书发起请求；未登记请求 401；限流/告警未评估 |

关键代码事实：

- Caddy：`client_auth { mode request; trust_pool file /etc/caddy/certs/eaagp-ca.pem }`——只把平台 CA 作为**客户端证书链**信任锚。
- 治理面：`SELECT id,tenant_id FROM node WHERE certificate_fingerprint=$1 AND enrollment_status=$2`（`enrolled`）——**指纹钉扎**，不认 CA 主体名/CN。
- 注册：`POST /api/v1/nodes` 必须带 `enrollmentToken`；证书指纹只从 TLS socket/Caddy 头提取，请求体不能自报；换证书必须**新的一次性 token**。
- 令牌：`enr.` + 16 字节随机（2^128），DB 存储、TTL 默认 3600 s；签发需要人类身份或已登记节点 mTLS。

> 因此，“CA 私钥 = 任意节点证书 = 接管平台”**不成立**。CA 私钥的边际能力是：**签发能通过 TLS 层的客户端证书**；要变成可用身份，仍需**令牌 + DB 指纹绑定**。

### 3.3 与“主机/账号已被攻陷”的关系

- `cocomao` 在 `docker` 组 = 可挂载宿主文件系统 = **root 等价**；同一账号还能读 DB、`JWT_SECRET`、节点私钥。
- 如果 `cocomao` 账号或主机已被攻陷，攻击者**不需要 CA 私钥**就能以节点身份/人类身份操作；此时“在同一台主机上换 CA”**不能恢复信任**——新 CA 私钥同样可被读取。
- 因此 CA 轮换只对“**短暂访问后失去主机权限、但带走了 CA 私钥**”这类场景有价值；这类场景无法从现有证据排除，但也没有证据支持。

### 3.4 长期风险：10 年 CA + 无吊销

- CA 与节点证书均为 **10 年**有效期；没有 CRL/OCSP，也没有证书吊销流程。
- 一旦 CA 私钥在任一时点泄露，攻击者可持续签发新客户端证书，直到 CA 被替换；**无法单张吊销**。
- 这是本文把“缩短有效期 + 建立 CA 轮换/签发台账”列为 P1 改进项的原因；它不构成本次“立即换 CA”的证据，但意味着**不能无限期维持现状**。

### 3.5 风险评级

| 维度 | CA 私钥 | 节点私钥 |
|---|---|---|
| 已确认暴露 | 潜在（600、无副本证据、无审计） | **已确认**（主机 + 2 个 `/tmp` + 工作区归档） |
| 可能性 | 中（共享账号、20 天、无审计） | 高（多副本、无审计） |
| 影响 | 中（受指纹钉扎 + 令牌限制；不能服务端 MITM） | 高（可直接冒用 `node.win.1`） |
| 综合 | **中（潜在）** | **高（已确认）** |

---

## 4. 决策与理由

### 4.1 结论

> **无需换 CA（收紧 + 监控 + 轮换节点证书）。**
>
> 不是“CA 绝对安全”，而是：**当前证据不支持“CA 私钥已泄露/已被滥用”，且 CA 单独不足以冒用节点；而节点私钥的暴露是已确认的、影响更大的事实。** 先用低成本、低风险的动作把已确认的风险关掉，同时用审计/监控/升级条件覆盖 CA 的残余不确定性。

### 4.2 为什么不是“建议换 CA”

1. **没有已确认的 CA 私钥外流**：`600`、无 `/tmp` 副本、不在分发归档、不在仓库、无常驻服务引用。
2. **CA 单独不能冒用节点**：指纹钉扎 + 一次性注册令牌；新证书不等于可用身份。
3. **不能用于服务端/MITM**：平台 CA 只用于 clientAuth；服务端是 DigiCert。
4. **没有滥用痕迹**：节点表/指纹/RIT/审计主体均只有 `node.win.1`。
5. **暴露集合本身已是 root 等价**：`cocomao` + docker 组；若该集合不可信，换 CA 也挡不住（新 CA 同样可读）；应先修账号/主机。
6. **换 CA 有真实的前置与窗口成本**：节点当前无远程入口（B-1 D-4），换 CA 必须节点侧配合；在没有证据的情况下先做，收益/风险比不高。

### 4.3 为什么必须轮换节点证书

- `node.win.1.key` 在迁移前已确认存在 **4 个已知位置**：`/opt/eaagp/deploy/mtls`、2 个 `/tmp` 夹具、本工作区 `deploy/node-win.1-mtls.tar.gz`；迁移后又进入 `secrets/mtls` 与 quarantine。
- 节点私钥是**实际身份锚点**；持有它即可直接冒用 `node.win.1`，不需要 CA。
- 20 天窗口 + 无审计 + 共享账号 → **必须视为已暴露**。
- 轮换节点证书成本低（1 个节点、同一 CA、Caddy 不用改信任锚），且能通过 DB 指纹更新让旧证书立即失效。

### 4.4 结论的前提（必须由 SEC/Human 确认）

本结论成立的前提：

1. `cocomao` 被视为**受信运维账号**，其持有人清单可枚举；主机无不可信本地用户。
2. 没有证据表明 `eaagp-ca.key` 在 20 天内被读取/复制（shell history、审计、备份扫描至少完成一次）。
3. 没有未知节点/指纹/CA 签发产物。
4. 节点证书轮换在本窗口或下一个短窗口内完成。

**若上述任一前提不成立 → 本结论失效，按 §6 升级。**

---

## 5. 处置建议（不换 CA；本窗口不执行，供 Human 批准）

### 5.1 P0（先做，直接关闭已确认风险）

| # | 动作 | 目的 | 验收 |
|---|---|---|---|
| P0-1 | **轮换 `node.win.1` 证书/私钥**：在节点本机生成新密钥对（私钥不出节点），用平台 CA 签发新客户端证书（`CN=node.win.1`、`clientAuth`、**缩短有效期**），用人类身份签发新的一次性 `enr.` token，节点更新配置并重注册，DB 指纹更新；旧证书因指纹不匹配立即失效 | 关闭已确认的节点私钥暴露 | 节点心跳/RIT/会话恢复；旧证书请求 401；DB 指纹为新值；旧 key 副本清理 |
| P0-2 | **清理节点私钥副本**：主机 `secrets/mtls` 只保留新 key；quarantine 中的旧 key 按留存策略销毁；`/tmp` 已隔离；**本工作区 `deploy/node-win.1-mtls.tar.gz` 移入受控加密存储或销毁** | 防止继续扩散 | `find` 仅见新 key；工作区无旧归档；证据记录 |
| P0-3 | **防止误提交**：把 `deploy/node-win.1-mtls.tar.gz` 从工作区移除；`.gitignore` 增加 `*.tar.gz`/`*.tgz` 或精确路径规则；提交前 `git status` 复核 | 防止节点私钥进仓库 | `git check-ignore` 命中；`git ls-files` 无密钥 |
| P0-4 | **收紧 `/opt/eaagp/deploy` 777 → 755 root:root**；确认 `secrets` 父目录不被 `cocomao` 改写（R2） | 消除目录替换/DoS 面 | `stat` 755 root；`secrets` 700 root |
| P0-5 | **CA 私钥访问审计**：对 `/opt/eaagp/secrets/mtls/eaagp-ca.key` 加 auditd/FIM（读/写/属性变更），日志集中留存；对 `openssl ... -CAkey` 执行加审计 | 补上“谁读过 CA 私钥” | audit 规则生效；一次测试读取产生事件 |

### 5.2 P1（本窗口后 2–4 周）

| # | 动作 | 目的 |
|---|---|---|
| P1-1 | **CA-key 副本扫描**：按 `ec4a288d…c83d87` 哈希扫描 `/opt/eaagp/backups`、VM 快照清单、docker 镜像层/卷、`/home`、`/tmp`、`/var/tmp`；只输出路径/权限，不读内容 | 确认是否存在 CA 私钥副本；若发现 → §6 升级 |
| P1-2 | **账号基线**：枚举 `cocomao` 持有人、`authorized_keys`、docker 组成员；建立专用、非共享的密钥保管账号；最小化 docker 组 | 缩小“600 到底保护了谁”的集合 |
| P1-3 | **监控告警**：未知 `X-Client-Cert-Fingerprint`、`node_certificate_not_enrolled` 突增、新 `node` 行/指纹变更、非窗口期 `enrollment_tokens` 创建；Caddy 访问日志留存 | 让“尝试冒用/新登记”可见 |
| P1-4 | **签发台账**：CA 签发必须记录 serial/CN/指纹/用途/审批人/时间；`setup-node-mtls.sh` 改为显式 `-CAserial`，禁止重复使用旧 `.srl` 导致序列回退 | 让“签发过什么”可审计 |
| P1-5 | **PKI 改进**：新证书默认 ≤1 年（CA 建议 ≤3 年或纳入企业 PKI）；建立 CA 轮换/吊销流程；目标态 KMS/HSM 或节点 TPM | 降低长期不可吊销风险 |
| P1-6 | **网络隔离复核**：确认 governance 3000 只在 docker 内网可达，`X-Client-Cert-Fingerprint` 只能由 Caddy 注入；防止绕过 Caddy 直接伪造指纹 | 防止“无证书冒充节点”的旁路 |

### 5.3 不做什么

- **不**在本窗口换 CA、不重签/吊销现有 CA 证书、不改 Caddy 信任锚。
- **不**把“600 + 迁移完成”当作合规结论；残余风险需 Human/SEC 书面接受（§8）。
- **不**用“未发现滥用”替代“没有滥用”的证明。

---

## 6. 升级条件：何时改为“建议换 CA / 必须立即换 CA”

| 触发条件（任一） | 升级结论 | 附加动作 |
|---|---|---|
| 在备份/快照/镜像层/其他路径发现 `eaagp-ca.key`（按哈希） | **建议换 CA**（计划窗口） | 同时清理副本；评估备份留存周期 |
| Shell history/审计/EDR 显示 20 天内有人读取/复制 CA 私钥 | **建议换 CA**（计划窗口）；若行为可疑 → **必须立即** | 启动事件响应；保全日志 |
| 发现未知的 CA 签发证书、未知 `node` 行/指纹、异常 `enrollment_tokens` | **必须立即换 CA** | 吊销/隔离、事件响应、通知 Human |
| 主机或 `cocomao` 账号被确认攻陷 | **必须立即换 CA** | 全量轮换（CA + 节点 + 其他密钥）、主机重建 |
| 平台 CA 被用于服务端证书、其他服务或对外信任 | **建议换 CA** | 重新界定 CA 用途/隔离 |
| 节点数增长、或出现多租户/外部节点 | **建议换 CA**（重新评估爆炸半径） | 建立正式 PKI/CA 层级 |
| 无法完成备份/主机日志盘点，且 Human 采用“不可证明即视为泄露”口径 | **建议换 CA** | 按 §7 执行 |

> 升级不等于“立即断服”：除“确认滥用/主机失陷”外，均可在计划窗口内完成；但**旧 CA 在替换完成前仍受信任**，窗口应尽量短。

---

## 7. 若决定换 CA：影响、成本、前置（备选方案，本次不执行）

### 7.1 影响

| 维度 | 影响 |
|---|---|
| **所有节点** | 当前 **1 个**生产节点（`node.win.1`）；换 CA 后其旧客户端证书在旧 CA 从 Caddy 信任池移除后失效，必须用新 CA 重签并重新注册 |
| **信任链** | 仅影响 **clientAuth** 信任锚：Caddy `trust_pool` 从旧 `eaagp-ca.pem` 切到新 CA（过渡期可放新旧双 CA bundle）；**不影响** 4433 服务端 DigiCert 证书、不影响浏览器/human SSO |
| **窗口** | 准备 0.5–1 人日；变更窗口约 **30–60 分钟**（Caddy reload 无停机；节点重启会有秒级–分钟级心跳空档）；需节点侧配合 |
| **服务影响** | 无 human SSO/控制台影响；节点在重启/重注册期间短暂离线；RIT/会话/心跳在恢复后正常 |
| **回滚** | 保留旧 CA 证书/旧节点证书与旧 trust bundle；验证失败时恢复 Caddy 配置 + 节点旧配置；旧 CA 私钥在验证通过前不销毁 |
| **数据/审计** | 需记录新 CA 指纹、新节点证书指纹、DB 指纹变更、窗口时间、验证结果 |

### 7.2 成本

| 项 | 估算 |
|---|---|
| 人力 | 0.5–1 人日（CA 生成/保管 + Caddy + 节点 + 证据） |
| 变更审批 | 1 次 SEC/Human 审批 + 变更单 |
| 停机 | 无 Caddy 停机；节点重启短暂离线 |
| 风险 | 节点不可达（当前无远程入口）是最大前置风险；旧 CA 未移除前仍受信任 |

### 7.3 前置

1. **Human 批准**换 CA 及窗口；指定执行人/见证人。
2. **节点访问**：`node.win.1` 当前无 SSH/WinRM 入口（B-1 D-4），必须由节点归属方在本机执行；否则换 CA 无法完成。
3. **新 CA 仪式**：离线/受控生成 4096-bit 新 CA，私钥 `600 root` 或 HSM/KMS，**不得**放在共享账号可读目录；确定有效期（建议 ≤3 年）。
4. **Caddy 变更**：把新 CA 证书加入 `trust_pool`（过渡期新旧 bundle），reload，验证旧/新证书行为符合预期。
5. **节点重签/重注册**：节点本机生成新 keypair → 新 CSR → 新 CA 签发 → 人类签发新 `enr.` token → `POST /api/v1/nodes` 更新指纹 → 重启 resident → 心跳/RIT/会话验证。
6. **旧 CA 退役**：确认新链全绿后，从 Caddy `trust_pool` 移除旧 CA（保留旧证书文件作证据），销毁旧 CA 私钥；处理含旧 CA 的备份/快照（旧 CA 被 distrust 后，备份中的旧私钥不再有签发价值）。
7. **文档/脚本**：更新 `setup-node-mtls.sh`、Caddyfile、节点恢复卡、runbook；登记新 CA 指纹/序列/有效期。
8. **回滚**：保留旧 CA 证书 + 旧节点证书 + 旧 trust bundle；回滚步骤与验证命令预先写入变更单。

> **注意：** 如果只换节点证书（不换 CA），旧 CA 私钥仍可签发新证书；如果只换 CA（不换节点证书），旧节点私钥仍可冒用。**两者必须一起做**才闭合。

---

## 8. 残余风险与风险接受

选择“无需换 CA”后，以下残余风险**仍然存在**，需 SEC/Human 书面接受：

| # | 残余风险 | 影响 | 补偿控制 |
|---|---|---|---|
| R1 | CA 私钥可能在 20 天内被读取/复制，现有证据无法排除 | 攻击者持有“可签发客户端证书”的长期能力（至 2036） | 审计/监控 + 备份扫描 + 升级条件；下一窗口评估换 CA |
| R2 | 备份/快照中可能存在 CA 私钥副本 | 同上；且删除工作副本不能消除 | P1-1 哈希扫描；发现即升级 |
| R3 | 无 CRL/OCSP，10 年有效期 | 单张证书不可吊销，只能换 CA | P1-5 缩短有效期 + 建轮换流程 |
| R4 | `cocomao` 共享账号 + docker 组 + 无 per-person 审计 | 无法归因；主机失陷即全失陷 | P1-2 账号基线 + auditd；P0-5 |
| R5 | `/opt/eaagp/deploy` 777、`secrets` 父目录可被 `cocomao` 改名 | DoS/替换风险（不能直接读 600 私钥） | P0-4 收紧 |
| R6 | 本工作区 `deploy/node-win.1-mtls.tar.gz` 未忽略 | 误提交节点私钥 | P0-2/P0-3 |
| R7 | 治理面信任 `X-Client-Cert-Fingerprint` 头（仅应由 Caddy 注入） | 若 3000 端口可达，可绕过 Caddy 伪造节点身份 | P1-6 网络隔离复核 |

**风险接受有效期：** 建议 **30 天**（至 2027-01-08）或“完成 P0/P1-1 后重新评估”，以先到者为准。到期未完成 P0-1（节点证书轮换）或 P1-1（CA-key 副本扫描）→ 默认升级为“建议换 CA”。

---

## 9. 未执行 / NOT RUN

以下项目本次**未执行**，不得把本文结论当作这些项目的验证结果：

- 主机 `auth.log`、`last`、`cocomao` shell history、SSH `authorized_keys` 内容级复核：**NOT RUN**
- `eaagp-ca.key` 哈希全盘扫描（`/opt/eaagp/backups`、VM 快照、docker 镜像层/卷、`/home`、`/tmp`）：**NOT RUN**
- 备份/快照清单与留存周期核查：**NOT RUN**
- Caddy 访问日志、`node_certificate_not_enrolled` 失败尝试统计：**NOT RUN**
- DB 实时 `node` / `enrollment_tokens` / `authz_log` 查询（本文用的是 2026-12-07 快照）：**NOT RUN**
- 节点侧 `C:\eaagp\secrets` 文件/ACL/日志核查：**NOT RUN**（节点无远程入口）
- CRL/OCSP/吊销状态检查：**NOT RUN**
- CA 证书原文 `notAfter` 读取（本文按脚本 3650 天推断）：**NOT RUN**
- 任何证书轮换、签发、吊销、Caddy 重载、服务重启、DB 变更：**NOT RUN**（授权边界内不执行）

---

## 10. 参考

### 10.1 本仓库文档

- [mTLS 私钥驻留处置（2026-12-09）](mtls-key-custody-action-20261209.md)——本次事实基线
- [mTLS 私钥保管复核](mtls-private-key-custody-review.md)——风险分析与处置选项
- [B-1 执行证据（2026-12-09）](b-1-deployment-evidence-20261209.md)——D-4 节点无入口、D-5 私钥驻留
- [B-1 节点侧 Ops 一页卡](b-1-node-side-ops-card.md)——节点私钥边界
- [C1-B 只读清闸（2026-12-07）](c1-b-readonly-clearance-20261207.md)——节点表/指纹/RIT 基线
- [B-1 部署包](b-1-deploy-package.md)——单节点生产事实

### 10.2 证据文件

- [`pre-inventory.txt`](evidence/mtls-key-custody-20261209/pre-inventory.txt)——权限/属主/sha256/分类
- [`pre-refs.txt`](evidence/mtls-key-custody-20261209/pre-refs.txt)——引用扫描
- [`stray-copies.txt`](evidence/mtls-key-custody-20261209/stray-copies.txt)——`/tmp` 节点私钥副本
- [`hash-equality.txt`](evidence/mtls-key-custody-20261209/hash-equality.txt)——迁移前后哈希一致
- [`residual-scan.txt`](evidence/mtls-key-custody-20261209/residual-scan.txt)——原目录残留扫描
- [`final-state.txt`](evidence/mtls-key-custody-20261209/final-state.txt)——终态权限与 mTLS 探针
- [`README.txt`](evidence/mtls-key-custody-20261209/README.txt)——处置摘要

### 10.3 代码/配置事实

- [`deploy/setup-node-mtls.sh`](../../deploy/setup-node-mtls.sh)——CA/节点证书生成与签发
- [`deploy/Caddyfile.4433`](../../deploy/Caddyfile.4433)——`client_auth` / `trust_pool`
- [`governance/src/global-runtime-auth.ts`](../../governance/src/global-runtime-auth.ts)——指纹钉扎与节点身份
- [`governance/src/fleet-v1.ts`](../../governance/src/fleet-v1.ts)——注册令牌/证书轮换语义
- [`governance/src/tls.ts`](../../governance/src/tls.ts)——`requestCert:true, rejectUnauthorized:false` 与代理指纹头
- [`governance/src/production-config.ts`](../../governance/src/production-config.ts)——生产 mTLS 配置门禁
- [`deploy/docker-compose.prod.yml`](../../deploy/docker-compose.prod.yml)——仅 Caddy 暴露 4433/8080，governance 不映射端口

---

## 11. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-09 | 初版：基于私钥迁移证据、CA 使用范围、节点数量、滥用痕迹与访问审计，结论为“无需换 CA（收紧+监控+轮换节点证书）”；列出升级条件、换 CA 影响/成本/前置、残余风险与 NOT RUN |
