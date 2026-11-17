# 企业 CA mTLS 接入说明

- 文档状态：工作区草稿（未提交）；按 D-16 先过 QA 复验再单独提交。
- 日期：2026-11-13（Asia/Shanghai）
- 作者：FLT 模块
- 依据：`decision-log-2026-11-13.md` §8 **D-15**（CONFIRMED：90 天只读试点启动前，企业 CA mTLS 必须完成实环境测试，不得只凭代码级验收）；`project-plan-2026-11-13.md` **M4 实环境验证**；ADR-0008（`docs/adr/0008-dsh-resource-registration.md`，accepted）；`architect/execution-pool-and-dsh-registration.md`；`architect/joint-check-sec-flt.md`；`architect/contract-rework/b4-b7-b8/trust-root-contract.md`；`architect/contract-rework/final-round/p7-trust-root-sec.md`。
- 代码出处以仓库当前实现为准。契约中尚未落地的能力一律标「待实现/待确认」，不把草案写成已实现。

---

## 1. 适用范围

本说明覆盖 **治理面（governance）作为 TLS 服务端、node-agent 作为 TLS 客户端** 的双向认证，以及把已验证的客户端证书映射为节点或服务身份的方式。适用于：

- 节点注册：`POST /api/v1/nodes`（enrollment token + 对端证书指纹）
- 注册之后的节点 API（心跳、实例、任务、工具事件等）：身份来自指纹 → `node.certificate_fingerprint` 且 `enrollment_status='enrolled'`
- 服务间身份：`SERVICE_PRINCIPALS` 把证书指纹映射为 `sec` 或 `flt`
- 人员身份：短期 Bearer / SSO，**不持客户端证书**（见 `governance/src/tls.ts` 注释）

本说明 **不** 把下列事项写成已经可用的企业 CA 能力：

- `dsh.resource.register` / `attest` / `heartbeat` 与 `DSHResource` 实体（注册表有条目，治理面无对应路由，见同目录 `dsh-resource-actions-ledger.md`）
- SEC 信任库表 `sec_trust_anchor` / `ENROLLMENT_CA` / `NODE_IDENTITY` purpose（契约为 **PLANNED**，`trust-root-contract.md` §3 与文末「未创建 CA/证书/密钥/信任锚」）
- CRL/OCSP、证书 SAN 中的 tenant 绑定校验、Ed25519 节点身份挑战响应（ADR-0008 决策 2 的目标能力，代码未实现）

现有隔离测试 `governance/scripts/mtls-live-check.mjs` 使用**临时自建测试 CA**，脚本开头写明「This is not an enterprise CA or external WeCom OAuth acceptance test」，报告字段 `enterpriseCaVerified: false`。它只能作为实环境方案的参照，**不能**代替 D-15 / M4 的企业 CA 实测。

---

## 2. 信任链与职责

以契约与代码分别陈述，避免把未实现的 SEC 信任库写成现状。

### 2.1 契约口径（尚未全部落地）

`trust-root-contract.md` L15、L42、L50、L64 与 `p7-trust-root-sec.md` L210：

- 资源身份信任根 = **SEC 签发或导入的 mTLS 客户端证书（purpose `ENROLLMENT_CA`）** + **SEC 登记的节点 Ed25519 公钥（purpose `NODE_IDENTITY`）** + **tenant 绑定**。
- **SEC** 持有并维护信任锚与客户端证书策略（平台 CA 签发，或企业 CA import 时只导锚、不代签、不托管企业 CA 私钥）；吊销裁决也在 SEC。
- **FLT / GW / DELIV** 只读消费判定结果；FLT **不持有 CA 私钥、不验签私钥、不代签**，管理面只展示指纹/状态。
- 一期默认 `source=PLATFORM_CA`；企业 CA 走 `source=ENTERPRISE_CA_IMPORT`（契约写明为**二期**）。每租户同一时间只能有一个生效 `ENROLLMENT_CA.source`。
- `ENROLLMENT_CA` 与 `NODE_IDENTITY` 在契约中均为 **`impl_status=PLANNED`**；未实现前应禁用并返回 `409 KEY_PURPOSE_NOT_IMPLEMENTED`（`p7-trust-root-sec.md` L209）。

`joint-check-sec-flt.md` M9：`sec_key` / `sec_trust_anchor` / `sec_verify_event` 中，**仅 Release purpose 有实现**。

### 2.2 仓库当前实现（FLT 实际使用的信任锚）

运行中的信任锚是**进程环境里的一份 CA 文件**，不是 `sec_trust_anchor` 表：

| 角色 | 配置项 | 代码 |
|---|---|---|
| 治理面信任客户端证书的锚 | `MTLS_CA_FILE` | `governance/src/tls.ts` `tlsServerOptions()`：存在该文件时作为 `https.ca`，并 `requestCert: true` |
| 治理面服务端证书 | `TLS_CERT_FILE` / `TLS_KEY_FILE` | 同上；二者必须成对出现 |
| 节点出示的客户端证书 | `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` | `node-agent/transport.mjs` `nodeMtlsOptions()` |
| 节点校验服务端证书的锚 | `MTLS_CA_FILE` | 同上，作为客户端 `ca` |

身份映射（`governance/src/index.ts` L65–86，`governance/src/tls.ts` `peerCertificateFingerprint`）：

1. 从 TLS socket 取对端证书。若 `socket.authorized === false`，指纹视为空（不把未通过 CA 校验的证书当节点身份）。
2. 指纹优先用 `certificate.fingerprint256`，否则对 DER 做 SHA-256 并格式化为冒号分隔大写十六进制。
3. 若指纹出现在 `SERVICE_PRINCIPALS`（JSON，键为证书 SHA-256 指纹，值为 `sec` 或 `flt`），则记为服务身份，`serviceTenantId` 取 `SERVICE_TENANT_ID`（缺省 `default`）。**不接受请求体/请求头自报。**
4. `POST /api/v1/nodes` 在出示了有效指纹时可进入注册通道（`nodeEnrollment: true`）。
5. 其他请求：`SELECT id,tenant_id FROM node WHERE certificate_fingerprint=$1 AND enrollment_status='enrolled'`；没有命中则 `401 node_certificate_not_enrolled`。租户以 **node 表的 `tenant_id`** 为准（来自签发 enrollment token 时的租户，见 `fleet-v1.ts` 注册逻辑），**不从证书字段解析 tenant**。

生产启动门禁（`DEPLOYMENT_ENV=production`）：

- 治理面：`governance/src/production-config.ts` 要求 `TLS_CERT_FILE`、`TLS_KEY_FILE`、`MTLS_CA_FILE`、`MTLS_REQUIRE_CLIENT_CERT=true`，且禁止 `AUTH_DISABLED=true`。
- 节点：`node-agent/transport.mjs` `assertNodeProductionConfig()` 要求 `CONTROL_PLANE` 为 `https://`，且三项 mTLS 文件齐全。

**重要实现细节（不要按「TLS 层直接拒绝」来理解）：** `tlsServerOptions()` 在配置了 `MTLS_CA_FILE` 时设置 `requestCert: true`，但 **`rejectUnauthorized: false`**，注释写明原因：浏览器 SSO 不持客户端证书，节点身份由路由鉴权强制。因此握手可以在没有客户端证书、或客户端证书未通过 CA 校验时仍然完成；拒绝发生在应用层（无指纹 → 走 Bearer，或注册接口在 `MTLS_REQUIRE_CLIENT_CERT=true` 时返回 `401 CLIENT_CERTIFICATE_REQUIRED`）。`MTLS_REQUIRE_CLIENT_CERT` **不会**把 TLS 层改成 `rejectUnauthorized: true`，它只在注册路由与生产启动检查中使用。

---

## 3. 企业 CA 要求

下列「契约策略值」来自 `trust-root-contract.md` §4 / T-2（Human 2026-11-12，S-F：90d / 60d / 7d）。**治理面当前不解析、不强制这些字段**；接入企业 CA 时由 SEC/PKI 按策略签发，FLT 侧验收以实测为准。

| 项 | 契约要求 | 当前代码 |
|---|---|---|
| 证书字段 / SAN | CSR 的 CN/SAN = `nodeId`（`trust-root-contract.md` L243） | **待实现**：不读取 CN/SAN，只存指纹 |
| tenant 绑定 | 证书/绑定关系 + 服务端记录；不以客户端自报为权威 | **部分实现**：绑定在 `enrollment_tokens.tenant_id` → `node.tenant_id`；**待实现** 从证书 SAN/扩展解析 tenant |
| EKU / keyUsage | 客户端 `keyUsage=clientAuth`（契约 L243）；测试脚本签发时写 `extendedKeyUsage=clientAuth`，服务端写 `serverAuth`（`mtls-live-check.mjs`） | **待实现**：运行时不校验 EKU |
| 密钥算法 | 契约未把企业 CA 的算法写成硬性实现；隔离测试使用 **RSA 2048** | **待确认**（SEC）：企业 CA 允许的算法与密钥长度；代码未限制 |
| 有效期与轮换 | 策略值：90 天有效、第 60 天开始轮换、7 天 overlap | **待实现** 策略引擎与 overlap 窗口；节点换证流程见 §5（新 enrollment token） |
| 证书链 | 应验到 SEC 登记的 `ENROLLMENT_CA` 锚 | 现状：只配置**一份** `MTLS_CA_FILE`。中间证书如何打包 **待确认**（SEC）：放入节点/服务端 CA 文件，还是另有链文件 |
| 吊销 | CRL/OCSP + SEC 吊销表双写（契约 §4.4） | **待实现** |

设备合规声明（OS、磁盘加密等）按 ADR-0008 / 契约 §5：默认 **informational**，是否硬门禁由 SEC/Human 决定（OQ-FLT-14），本说明不把它当作 mTLS 接入前置。

---

## 4. 配置步骤

### 4.1 服务端（governance）

1. 准备服务端证书与私钥，以及企业 CA（或平台 CA）用于校验客户端证书的信任锚文件。
2. 设置环境变量（名称以代码为准）：

| 变量 | 作用 | 缺省/约束 |
|---|---|---|
| `DEPLOYMENT_ENV` | 为 `production` 时启用 fail-closed 启动检查 | 非 production 不强制 |
| `TLS_CERT_FILE` | 服务端证书 | 与 `TLS_KEY_FILE` 必须成对 |
| `TLS_KEY_FILE` | 服务端私钥 | 成对 |
| `MTLS_CA_FILE` | 校验客户端证书的 CA（当前唯一信任锚） | 生产必填；`MTLS_REQUIRE_CLIENT_CERT=true` 时亦必填（`tls.ts`） |
| `MTLS_REQUIRE_CLIENT_CERT` | 生产必须为 `true`；注册接口缺少对端证书时 `401 CLIENT_CERTIFICATE_REQUIRED` | **不会**把 `rejectUnauthorized` 改为 `true` |
| `SERVICE_PRINCIPALS` | JSON：`{ "<指纹>": "sec" \| "flt" }` | 缺省 `{}`；解析失败当空对象 |
| `SERVICE_TENANT_ID` | 服务身份租户 | 缺省 `default` |
| `AUTH_DISABLED` | 生产禁止为 `true` | 开发调试用 |
| `DATABASE_URL` | 库连接（node 指纹登记在 `node` 表） | 生产必填 |
| `PORT` | 监听端口 | 见 `src/index.ts` 启动方式 |

3. 管理员（SSO，角色需能签发 enrollment token）为每个节点签发一次性 token：`POST /api/v1/enrollment-tokens`，body 含 `nodeId`（可选绑定）、`ttlSeconds`（缺省 3600）。租户取认证上下文，不接受跨租户自报（`mtls-live-check.mjs` 中跨租户签发为 `403 TENANT_ACCESS_DENIED`）。
4. 节点用自己的客户端证书调用 `POST /api/v1/nodes`，body 为 `{ id, name, enrollmentToken }`。证书指纹**只从 TLS socket 提取**（`fleet-v1.ts` L106–107：「请求体不能绑定或轮换证书」）。`node-agent.mjs` 虽在 body 里带 `certificateFingerprint: null`，服务端忽略该字段。
5. 成功后 `node.certificate_fingerprint`、`tenant_id`、`enrollment_status='enrolled'` 落库。之后该证书即可调用节点 API。

同一证书、同一 token 的重复注册是幂等的。**更换证书必须签发新的一次性 token**，否则 `403 CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`。轮换成功后，旧证书心跳返回 `401`（`mtls-live-check.mjs` `newTokenRotatesAndRevokesOldCertificate`）。

### 4.2 节点端（node-agent）

`node-agent/config.env.example` 中的真实变量名：

| 变量 | 作用 |
|---|---|
| `DEPLOYMENT_ENV` | `production` 时强制 HTTPS + 三项 mTLS 文件 |
| `CONTROL_PLANE` | 治理面基址；生产必须 `https://` |
| `MTLS_CLIENT_CERT_FILE` | 节点客户端证书 |
| `MTLS_CLIENT_KEY_FILE` | 节点客户端私钥；必须与证书成对出现，否则启动抛错 |
| `MTLS_CA_FILE` | 校验治理面服务端证书的 CA |
| `NODE_ID` / `INSTANCE_ID` | 节点与运行实例 ID |
| `ENROLLMENT_TOKEN` | 治理面签发、绑定 `NODE_ID` 的一次性令牌（必填） |

所有控制面 HTTP 走 `transport.mjs` `transportRequest()`，与常驻进程共用，避免绕过 mTLS。

CSR 在节点生成、私钥进 OS keychain/TPM、禁止明文落盘：这是 `trust-root-contract.md` L243 的**目标要求**，**待实现/待确认**——当前 node-agent 只是读取已有证书/私钥文件路径，没有内置 CSR/申请流程。

---

## 5. 轮换与吊销

### 5.1 已实现：节点客户端证书轮换

1. 管理员签发绑定同一 `nodeId` 的**新** enrollment token。
2. 节点用**新**客户端证书调用 `POST /api/v1/nodes`。
3. 服务端更新 `node.certificate_fingerprint`；旧证书不再能通过已注册节点查找（心跳 `401`）。

这是「换指纹」，不是契约中的 7 天 overlap 双证并行，也不是 CA 锚轮换。overlap **待实现**。

### 5.2 未实现：CRL / OCSP 与 SEC 吊销广播

- 代码中 **没有** CRL 分发、OCSP 查询、吊销列表热更新。
- 契约（`trust-root-contract.md` §4.3–4.4）：证书吊销 = CRL/OCSP + SEC 吊销表双写；信任锚/CRL 新鲜度超阈值视为不可判定（建议 24h，S-F 压测值）；SEC 不可达时查本地快照，`UNKNOWN` **fail-closed：拒绝新任务，不终止运行中**；CRL 命中则按安全失败（M-07）立即终止。
- SEC 侧资源吊销审批入口（工作区未提交的 `governance/src/sec-resource-revocation.ts`）是 `POST /api/v1/market/dsh/resources/:resourceId/revoke`（R-05，202 REQUESTED + 双人复核），**不替代**企业 CA 对证书的 CRL/OCSP 吊销，且依赖尚未落地的 `DSHResource`。

在 CRL/OCSP 落地前，运维上只能通过「不再把该指纹视为 enrolled」（换证或人工改库，后者不作为正式流程）让旧证失效。这写进实测方案的缺口，不当作已验收能力。

---

## 6. 与 Ed25519 节点身份密钥的关系

ADR-0008 决策 2 与执行池契约方案 A：注册 = **mTLS 客户端证书** + **节点 Ed25519 身份密钥的挑战响应** + **tenant 绑定**。挑战格式在 `execution-pool-and-dsh-registration.md` §4.3：`Ed25519(nodeKey, "EAAGP/RESOURCE-ATTEST/v1\n" + tenantId + "/" + resourceId + "/" + challenge)`。

仓库里现有的 Ed25519 **不是**这个用途：

| 现有 Ed25519 | 用途 | 位置 |
|---|---|---|
| PackageRelease / ReleaseManifest 验签 | 发布物完整性 | `governance/src/release-signing.ts`、`node-agent` 验签、`release-trusted-public-keys.json` |
| 契约 `NODE_IDENTITY` purpose | 节点身份挑战响应 | **PLANNED，未实现**（`trust-root-contract.md` §3） |

另有 **X25519** 用于上下文投递加密（`context-delivery.ts` / `node-agent/context-delivery.mjs`），与身份证明无关，不得混用。

结论：企业 CA mTLS 只解决传输层「这张证书由受信任 CA 签发，且指纹已登记」。ADR-0008 的节点身份密钥是第二条根，由 SEC 登记公钥、节点持有私钥；**在 `NODE_IDENTITY` 实现前，不能声称已完成方案 A 的完整注册/复证。** 也不得用 Release 密钥代替节点身份（`p7-trust-root-sec.md` L209）。

---

## 7. 故障排查

| 现象 | 可能原因 | 建议核对 |
|---|---|---|
| 治理面生产启动失败，提示缺 TLS/mTLS 配置 | `assertProductionConfig()` | `TLS_CERT_FILE`、`TLS_KEY_FILE`、`MTLS_CA_FILE`、`MTLS_REQUIRE_CLIENT_CERT=true` |
| 节点生产启动失败 | `assertNodeProductionConfig()` | `CONTROL_PLANE` 是否 `https://`；三项 mTLS 文件是否都存在；证书与私钥是否成对 |
| `401 CLIENT_CERTIFICATE_REQUIRED` | 注册时对端证书未被应用层视为已验证 | CA 是否包含签发该客户端证书的锚；证书是否过期/链不完整（`authorized===false` 则指纹为空） |
| `401 node_certificate_not_enrolled` | 指纹未登记或 `enrollment_status` 不是 `enrolled` | 是否完成注册；刚轮换后是否仍在用旧证 |
| `401 INVALID_ENROLLMENT_TOKEN` / `TOKEN_EXPIRED` / `TOKEN_NODE_MISMATCH` | token 不存在、过期或绑了别的 nodeId | 重新签发 token |
| `403 CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN` | 用已使用的 token 换新证 | 签发新 token 再注册 |
| `403 NODE_OBJECT_ACCESS_DENIED` | 证书属于另一节点 | 用本节点自己的证访问（`mtls-live-check` 已覆盖） |
| `403 TENANT_ACCESS_DENIED` | 跨租户签发 token 等 | 管理员租户范围 |
| SSO 浏览器无法访问 | 预期：人员无客户端证书 | 正是 `rejectUnauthorized: false` 的原因；不要为了「TLS 层强制客户端证书」把浏览器通道一起关掉 |
| 服务间调用未被识别为 `sec`/`flt` | `SERVICE_PRINCIPALS` 键必须是运行时算出的指纹格式 | 用与 `peerCertificateFingerprint()` 相同的 SHA-256 冒号十六进制 |

`node-agent/README.md` 也写明：生产 mTLS 的真实 CA、握手和证书轮换仍未验收。

---

## 8. 实测方案（D-15 / M4）

### 8.1 测试环境与前置条件

- **环境**：与试点同拓扑的实环境（企业 CA 或即将用于试点的 CA；真实 DNS/负载均衡；治理面 `DEPLOYMENT_ENV=production`；至少一台将用于试点的 Windows 节点）。隔离测试 CA **不算**本方案通过。
- **前置**：
  1. SEC 提供企业 CA 信任链、客户端证书签发/吊销途径，并书面确认锚文件内容与中间证书打包方式。
  2. 治理面已配置 §4.1 变量并能稳定启动；`GET /healthz` 经 HTTPS 可达。
  3. 已为测试节点签发 enrollment token，节点已配置三项 mTLS 文件。
  4. 准备对照材料：由该企业 CA 签发的合法客户端证书、由**另一 CA** 签发的证书、一张过期证书、一张已吊销证书、一张绑定其他 tenant/nodeId 的证书（若企业 CA 能在 SAN 写入 nodeId；否则在「tenant 不匹配」用例中改用 token 租户对照，并记录证书侧缺口）。
  5. 证据目录：握手日志、OpenSSL `s_client`/`x509` 输出、治理面访问日志、`node` 表指纹、（若已启用）CRL/OCSP 查询记录。
- **本方案与现有脚本的关系**：先在测试床复跑 `npm run test:mtls`（`governance/scripts/mtls-live-check.mjs`）确认软件路径未回归；再用企业 CA 按下列用例逐条实测。前者通过 ≠ D-15 通过。

### 8.2 用例

#### TC-CA-01 正常握手

- 负责方：**FLT**
- 步骤：节点用企业 CA 签发的客户端证书访问 `GET /healthz` 与 `POST /api/v1/nodes`（有效 token），再 `POST /api/v1/nodes/{id}/heartbeat`。
- 预期：握手成功；注册 200；`node.certificate_fingerprint` 与对端证书 SHA-256 一致；心跳 200。
- 证据：TLS 会话日志、注册响应、`node` 表行、心跳响应。

#### TC-CA-02 非企业 CA 证书拒绝

- 负责方：**FLT**
- 步骤：用不受 `MTLS_CA_FILE` 信任的证书访问注册或心跳。
- 预期：应用层拿不到有效指纹；注册在 `MTLS_REQUIRE_CLIENT_CERT=true` 时为 `401 CLIENT_CERTIFICATE_REQUIRED`；已注册路径为 `401`（不会被认成该节点）。不得出现 200 的节点身份。
- 证据：访问日志中无 enrolled 命中；响应码与错误体。参照隔离测试 `untrustedCertificateRejected`。

#### TC-CA-03 过期证书

- 负责方：**FLT**（证书由 **SEC** 提供）
- 步骤：出示企业 CA 签发但已过期的客户端证书，访问注册/心跳。
- 预期：`authorized === false` 或等价校验失败，指纹为空，行为与 TC-CA-02 相同（401）。**待确认**：若企业中间件在握手层直接断开，记录实际断开点。
- 证据：证书 `notAfter`、握手/应用错误、响应码。

#### TC-CA-04 已吊销证书

- 负责方：**SEC**（提供吊销与 CRL/OCSP 或判定接口），**FLT** 观察门禁结果
- 步骤：对一张先前已能握手的证书执行企业 CA 吊销；按 SEC 指定的传播路径（CRL/OCSP/广播，**当前代码未实现**）等待或触发刷新；再用该证书访问心跳与（若存在）市场/接单接口。
- 预期（契约）：拒绝新请求（`CERT_REVOKED` / 403 或等价）；运行中按安全失败处理。**现状：治理面不会因 CRL/OCSP 自动拒绝**——若本步失败，记为 D-15 缺口，不得标通过。
- 证据：吊销记录、CRL/OCSP 或 SEC 判定响应、治理面是否仍 200。

#### TC-CA-05 tenant 不匹配

- 负责方：**FLT**
- 步骤 A（已实现路径）：管理员试图为节点签发**其他租户**的 enrollment token。预期 `403 TENANT_ACCESS_DENIED`。
- 步骤 B（证书字段，**待实现**）：若企业 CA 在 SAN/扩展中写入 tenant 或 nodeId，出示与 `node.tenant_id` 不一致的证书。预期应拒绝。若代码仍只认指纹、忽略 SAN，记录「证书侧 tenant 绑定未实现」，不作为通过项。
- 证据：token 签发响应；证书字段与 `node.tenant_id` 对照。

#### TC-CA-06 轮换不中断

- 负责方：**FLT**（节点证），**SEC**（若涉及 CA 锚轮换）
- 步骤：在旧证仍有效时签发新 token，用新证完成 `POST /api/v1/nodes`；轮换窗口内尽量使心跳/任务上报连续。
- 预期（现状）：切换指纹的瞬间，旧证立即 401、新证 200；**没有** 7 天双证 overlap 的实现。若试点要求不中断，需 SEC/FLT 确认临时并行方案（例如切换前完成新证注册的运维窗口），或等待契约 overlap **落地后再测**。
- CA 锚轮换（旧锚 `ROTATING` ≤7d）：**待实现**，本用例若只测节点换证须在证据中写明范围。
- 证据：新旧指纹、心跳时间序列、是否出现业务中断。

#### TC-CA-07 CA 不可达时 fail-closed

- 负责方：**SEC**（判定/CRL/OCSP 可达性），**FLT**（治理面启动与门禁表现）
- 步骤 A（已实现）：生产配置缺少或不可读 `MTLS_CA_FILE`。预期治理面**拒绝启动**（`tls.ts` / `production-config.ts`）。
- 步骤 B（契约，**待实现**）：运行中 CRL/OCSP 或 SEC 判定接口不可达。预期按 `UNKNOWN` fail-closed：拒绝新任务，不终止运行中（`trust-root-contract.md` §4.3）。当前无该分支，本步应标 NOT RUN 并列入缺口。
- 证据：启动错误日志；若做了步骤 B，记录实际行为与契约差异。

### 8.3 通过标准

D-15 通过需要：TC-CA-01、TC-CA-02、TC-CA-03、TC-CA-05 步骤 A 在**企业 CA 实环境**取得 E2 证据；TC-CA-04、TC-CA-06 overlap、TC-CA-07 步骤 B 若未实现，必须在风险登记中写明「未通过 / NOT RUN」及对试点的影响，由 Human 决定是否豁免。不得用 `mtls-live-check.mjs` 或单元测试代替。

---

## 9. 需 SEC 模块确认的问题

1. 试点是否提前启用契约中的 **企业 CA import（二期）**，还是先用平台 CA、把企业 CA 仅作为 `MTLS_CA_FILE` 的文件导入？若走 import，`sec_trust_anchor` / `ENROLLMENT_CA` 的落地排期是什么？
2. 企业 CA 的证书配置文件应包含哪些内容：仅根，还是根+中间？治理面与 node-agent 是否使用同一份锚文件？
3. 客户端证书算法、密钥长度、是否强制 SAN=`nodeId`、是否写入 tenant？SEC 是否要求 FLT 在应用层校验这些字段（当前只比指纹）？
4. CRL / OCSP 的端点、刷新频率（契约 24h 为压测值）以及「CA/判定不可达」时的权威接口？在这些接口落地前，D-15 的吊销用例如何取证？
5. `rejectUnauthorized: false` 是否被 SEC 接受（为兼容浏览器 SSO）？是否要求另外终结点对节点强制 TLS 层拒证？
6. `NODE_IDENTITY`（Ed25519 挑战响应）与企业 CA mTLS 的先后顺序：D-15 是否只验收传输层 mTLS，身份密钥是否另卡？
7. 服务身份 `SERVICE_PRINCIPALS` 的证书是否也由同一企业 CA 签发？指纹格式与轮换流程由谁维护？
8. 证书 90d/60d/7d overlap 是否在试点前必须由 PKI 执行？应用侧 overlap（双指纹并行）是否要 FLT 改 `node` 表后再测 TC-CA-06？
9. 信任锚 `STALE/UNKNOWN` 时「拒绝新任务、不终止运行中」由 SEC 判定接口下发，还是 FLT 本地实现？与资源吊销（R-05 / `sec_resource_revocation`）的职责怎么切。

---

## 10. 出处索引

| 主题 | 出处 |
|---|---|
| D-15 / M4 | `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`；`.tasks/review/project-plan-2026-11-13.md` |
| 注册与门禁决策 | `docs/adr/0008-dsh-resource-registration.md` |
| 建议 API 与挑战格式 | `architect/execution-pool-and-dsh-registration.md` §4–6 |
| 信任根与职责 | `architect/contract-rework/b4-b7-b8/trust-root-contract.md`；`p7-trust-root-sec.md` |
| 仅 Release purpose 已实现 | `architect/joint-check-sec-flt.md` M9 |
| 服务端 TLS/指纹 | `governance/src/tls.ts`、`index.ts`、`production-config.ts`、`fleet-v1.ts` |
| 节点传输 | `node-agent/transport.mjs`、`config.env.example`、`node-agent.mjs` |
| 隔离测试（非企业 CA） | `governance/scripts/mtls-live-check.mjs` |

---

## 11. 平台 CA 一期口径（依 2026-11-13 22:08 裁定，TC-P1-CLOSE-CA-01 追加）

> 本节于 2026-11-14（Asia/Shanghai）由任务卡 TC-P1-CLOSE-CA-01 追加，只追加，不改上文任何一行。与本节冲突处，签发方与试点准入以本节及裁定原文为准。

- 裁定位置：`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 第 391～401 行「22:08 裁定（li 22:05 提出，Manager 记录：平台 CA 一期产品口径）」，入库提交 `9122ed6`。
- §2.1 第 42 行所写 `ENROLLMENT_CA` 为 `impl_status=PLANNED`：一期改为必须实现 `source=PLATFORM_CA` 的签发链路（「申请—签发—登记—轮换—吊销」），不再停留在 PLANNED。企业 CA import（`source=ENTERPRISE_CA_IMPORT`）仍为二期。
- §9 第 1 问：一期先用平台 CA；企业 CA import 放二期。把企业 CA 仅作为 `MTLS_CA_FILE` 的文件导入，或任何人工配 PEM 的做法，在链路跑通前都不作为试点准入。
- §9 第 4 问：一期不上完整企业 CRL/OCSP，吊销走 SEC 广播。
- §9 第 8 问：第 60 天自动轮换、保留 7 天双证并行，由平台 CA 链路自动执行；应用侧双指纹并行需要改造节点证书登记（现 `node.certificate_fingerprint` 单列），属实现切片。
- 现有 enrollment token 与「从 TLS 连接提取指纹」沿用，但含义改为「凭令牌向平台 CA 申请签发」；私钥由节点本机生成并进入钥匙串或 TPM，不出节点。
- §8 第 261 行「D-15 通过需要……在企业 CA 实环境取得 E2 证据」原文不改。就签发方与试点准入而言按本节理解；TC-CA-01～07 是否及如何改为平台 CA 链路取证，需与 GW 的 D-15 实测方案同步，待 Manager 协调、li 拍板。
- §9 第 6 问（`NODE_IDENTITY` 与 mTLS 的先后）不在 22:08 裁定内，仍待 li 拍板。
