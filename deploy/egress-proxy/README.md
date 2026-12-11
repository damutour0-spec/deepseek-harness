# GW-02 egress proxy / 防火墙部署说明

- 状态：**PROPOSED / 配置说明**；真实代理/防火墙与网络验收 **NOT RUN**。
- 关联：TC-GW-01（策略面）、TC-GW-02（网络强制/DNS rebinding/MCP 接入）。
- 代码侧：`governance/src/gateway-policy.ts`（DNS 二次校验）、`bundles/permission-pep/mcp-gateway-guard.js`（MCP hook）。

## 1. Squid 样例

```bash
# 把 squid.conf / allowlist.txt 挂载到代理容器
docker run -d --name eaagp-egress \
  -p 3128:3128 \
  -v "$PWD/squid.conf:/etc/squid/squid.conf:ro" \
  -v "$PWD/allowlist.txt:/etc/squid/allowlist.txt:ro" \
  ubuntu/squid:latest
```

- `http_access deny all` 是默认拒绝；只有 `allowed_domains` 可出站。
- 节点/DSH 设置 `HTTP_PROXY` / `HTTPS_PROXY` 指向该代理；宿主防火墙默认拒绝直连出站。
- 代理转发前仍应调用治理面 `/gateway/egress/check`，按返回的 `pinnedIp` 连接（保留 Host/SNI）；仅靠 Squid 域名 ACL 不能防 check→connect 的 DNS rebinding。

## 2. 防火墙兜底（示例）

目标：只允许节点/DSH 访问 egress proxy，阻断其他出站。以下为思路，需按实际网段/端口落地：

```bash
# 示例（Linux nftables；必须在受控环境验证后再上生产）
nft add table inet eaagp_egress
nft add chain inet eaagp_egress out '{ type filter hook output priority 0; policy drop; }'
nft add rule inet eaagp_egress out oif lo accept
nft add rule inet eaagp_egress out ip daddr <EGRESS_PROXY_IP> tcp dport 3128 accept
nft add rule inet eaagp_egress out ct state established,related accept
```

> 不要在生产直接执行未验证的防火墙规则；规则错误会切断治理面/NATS/DB 连接。真实防火墙配置与回滚 **NOT RUN**。

## 3. DNS rebinding 二次校验（已实现）

`POST /gateway/egress/check` 现在：

1. 先做域名 allow/deny、字面量私网/元数据拒绝；
2. 对域名调用 `dns.lookup(all:true, verbatim:true)` 解析全部 A/AAAA；
3. 任一结果为私网/回环/链路本地/云元数据 → `EGRESS_DNS_PRIVATE_IP_DENIED`；
4. 解析失败/无结果 → `EGRESS_DNS_RESOLUTION_FAILED`；
5. 成功返回 `resolvedIps` 与 `pinnedIp`；调用方必须连接 `pinnedIp`，不能重新解析。

**未覆盖**：代理若忽略 `pinnedIp` 仍可被 rebinding；真实 DNS 攻击/多记录轮换/缓存投毒未实测（NOT RUN）。

## 4. MCP 强制接入（已实现）

`bundles/permission-pep` 的 `tools/pre-execute` 对 `mcp__<server>__<tool>`：

- 强制 `POST <gateway>/gateway/mcp/check`；
- 网关不可达/超时/非 2xx/`allowed!==true` → 拒绝（fail-closed）；
- 非 MCP 工具不触发；
- 配置 `mcpGateway.url` 或 `DSH_MCP_GATEWAY_URL`；
- 真实 DSH MCP 客户端端到端未实测（NOT RUN）。

## 5. NOT RUN 汇总

- 真实 Squid/防火墙部署与网络隔离；
- 真实 DNS rebinding 攻击与代理 pinnedIp 行为；
- 真实 DSH MCP 客户端端到端（PEP hook 单测通过）；
- 多节点/多租户网络策略验收。

## 6. 强制出站代理 gw-egress-proxy.mjs（2026-11-13 追加，TC-GW-02）

- 状态：**PROPOSED**；E0 单测 + E1 本机冒烟已过，真实节点/防火墙/企业 CA 部署 **NOT RUN**。
- 上文 §1 的 Squid 样例**不调用** `/gateway/egress/check`、**不使用** `pinnedIp`，不能单独作为一期强制点。新增 `gw-egress-proxy.mjs`（Node 原生，无依赖）补齐：
  1. 每个 HTTP 绝对 URL / CONNECT 目标先 `POST /gateway/egress/check`；
  2. 只在网关放行时转发，且**只连接网关返回的 `pinnedIp`**（HTTP 保留 Host，CONNECT 由客户端保持 SNI）；
  3. 网关不可达/超时/401/5xx/缺 `pinnedIp`/审计失败 → **503 拒绝（fail-closed）**；网关 400/403 → 403，响应头 `x-eaagp-egress: <原因码>`；
  4. 端口白名单：CONNECT 仅 443，HTTP 仅 80；
  5. 不转发客户端自报 tenantId（租户由网关按代理身份推导）；`x-eaagp-session-id` 作为 sessionId 转给网关，并在转发上游前剥离。
- 启动示例：

```bash
GW_EGRESS_GATEWAY_URL=https://governance:3000 \
GW_EGRESS_CLIENT_CERT_FILE=/run/secrets/gw-proxy.crt \
GW_EGRESS_CLIENT_KEY_FILE=/run/secrets/gw-proxy.key \
GW_EGRESS_CA_FILE=/run/secrets/enterprise-ca.pem \
GW_EGRESS_LISTEN_HOST=10.0.0.10 GW_EGRESS_LISTEN_PORT=3128 \
node deploy/egress-proxy/gw-egress-proxy.mjs
```

- 环境变量、代理身份（服务身份/节点证书/令牌的取舍与待 FLT/SEC 对齐项）、fail-closed 对照表、“防火墙只放代理”要求、单实例部署约束：见 `.tasks/review/EAAGP-004-v2/gw/GW-deploy-notes-2026-11-13.md`。
- 测试：`governance/test/gw02-egress-proxy.test.mjs`（12 项）；冒烟证据 `.tasks/review/EAAGP-004-v2/gw/evidence-gw02-proxy-smoke-20261113.txt`（`.log` 为同内容原件，被 `.gitignore` 的 `*.log` 忽略）。
- 实环境验收方案：`.tasks/review/EAAGP-004-v2/gw/GW-D15-live-env-test-plan-2026-11-13.md`。

## 7. 更正与补充（2026-11-13 第二轮，TC-GW-02-LOG / QA 条件②③④）

> 只追加，不改上文；与上文不一致之处以本节为准。

### 7.1 监听地址（更正 §6 启动示例）

- §6 启动示例中的 `GW_EGRESS_LISTEN_HOST=10.0.0.10` 作废。**代理不认证调用方**：任何能连到监听端口的进程都能借用代理自身调用网关的身份。
- 默认只监听 `127.0.0.1`（节点本地部署）。代码文件头示例已从 `0.0.0.0` 改为 `127.0.0.1`。
- 监听非回环地址（含 `0.0.0.0`、`::`、内网地址）时，必须显式设置 `GW_EGRESS_ALLOW_NON_LOOPBACK=true`，否则**启动拒绝**（退出码 1，stderr 写 `level=error` 的 JSON 行）；允许时启动日志写 `level=warn` 告警，且必须用防火墙限定只有指定节点能访问代理端口（D-15 方案 F3/F4）。
- `GW_EGRESS_LISTEN_PORT` 非法（非整数或不在 0–65535）时启动拒绝；端口被占用 / 地址不可绑定时写 `listen failed` 错误行并退出 1。

### 7.2 `GW_EGRESS_TIMEOUT_MS`（QA 条件④）

- 取值：正整数毫秒，范围 1–60000；未设置用默认 `2000`。
- 非法值（非数字、0 或负数、小数、科学计数法、超过 60000）：**回落默认值 2000，并在 stderr 写一行告警**，代理照常启动。
- 选择回落而不是退出的理由：超时值只影响可用性；网关超时一律按拒绝处理（503 `GW_EGRESS_GATEWAY_UNAVAILABLE`），fail-closed 语义不变。

### 7.3 日志字段（TC-GW-02-LOG，SEC-05 §13(b) 接受条件）

每个允许 / 拒绝 / 失败分支都写一行 JSON 到 stdout，字段固定：

| 字段 | 含义 |
|---|---|
| `ts` | ISO 时间（UTC） |
| `kind` | `http` 或 `connect` |
| `host` / `port` | 目标；无法解析时为 `null` |
| `allowed` | 是否放行 |
| `code` | `EGRESS_ALLOWED`、网关原因码（如 `EGRESS_DOMAIN_DENIED`、`GATEWAY_AUDIT_UNAVAILABLE`）、`GATEWAY_HTTP_<status>` 或代理本地码 `GW_EGRESS_*` |
| `tenant` | 网关按代理身份判定的租户（网关响应新增的 `tenantId` 字段）；未到达网关或网关未返回时为 `null` |
| `principal` | 代理自身调用网关的身份：`GW_EGRESS_PRINCIPAL`（显式），否则 mTLS 证书 `mtls:sha256:<DER 指纹>`，否则开发令牌 `token:sha256:<前 16 位>`；**不记录令牌本身** |
| `requestId` | 网关返回的 requestId（与 `authz_log.data_scope.requestId` 一致，可关联）；网关不可用 / 无响应 / 未调用网关的本地拒绝分支由代理生成 `proxy-<uuid>` |

覆盖的分支：HTTP 非绝对 URL（400）、HTTP 端口拒绝、HTTP 网关判定（放行 / 拒绝 / 网关不可用 / 缺 `pinnedIp`）、HTTP 上游失败（502）、CONNECT 目标非法（400）、CONNECT 端口拒绝、CONNECT 网关判定、CONNECT 上游失败（502）。上游失败时会有两行：先是放行行，再是 `GW_EGRESS_UPSTREAM_FAILED` 行，二者 `requestId` 相同。拒绝响应头带 `x-request-id`，与日志一致。

- 新增环境变量 `GW_EGRESS_PRINCIPAL`（可选）：日志中的身份标识，例如 `svc:gw-proxy-plant-a`。
- 网关侧配合：`POST /gateway/egress/check` 的放行、拒绝（403）和审计失败（503）响应新增 `tenantId`、`tenantSource` 字段，原有字段不变。
- 一期这些 `GW_EGRESS_*` 只写代理日志，不回写 `authz_log`（18:11 裁定 (b)）；日志需按 H-SEC-05 口径纳入审计保留。
- 测试：`governance/test/gw02-egress-proxy-log.test.mjs`。

## 8. `/gateway/egress/check` 响应新增字段登记（2026-11-13 第二轮补充，Manager 18:54）

> 只追加，不改上文；补全 §7.3 中“网关侧配合”一条的字段含义、取值和出现范围。

- 适用接口：`POST /gateway/egress/check`（第二轮新增字段，原有字段不变；调用方可忽略未知字段）。
- `tenantId`（string 或 `null`）：网关按**调用方认证身份**判定的租户，不取请求体自报值作权威。代理身份为服务主体时是 `SERVICE_TENANT_ID` 对应的服务租户，为节点证书时是证书登记的租户；多租户用户未选择、无租户成员资格或未注入身份时为 `null`。出站代理把它写进日志的 `tenant` 字段。
- `tenantSource`（string）：`tenantId` 的来源，取值：

| 取值 | 含义 |
|---|---|
| `identity` | 由身份唯一确定（单租户用户、节点证书、服务身份；或平台管理员未选择时取其 `defaultTenantId`，没有则为 `null`） |
| `identity-verified` | 请求体带了 `tenantId`，且已校验属于调用方 |
| `identity-multi` | 多租户用户未选择租户，`tenantId=null` |
| `identity-none` | 调用方没有租户成员资格，`tenantId=null` |
| `platform-admin-selector` | 平台管理员用请求体 `tenantId` 选择的租户（未做成员校验） |
| `unauthenticated-unverified` | 未注入身份（仅进程内嵌入 / 测试；生产认证钩子已对 `/gateway/*` 强制认证），`tenantId=null` |
| `auth-disabled-unverified` | `AUTH_DISABLED=true` 开发模式，`tenantId` 为请求体自报值、未校验（生产禁止） |

- 哪些响应带这两个字段：
  - **带**：放行 `200`（`allowed:true`）；策略拒绝 `403`（域名拒绝、私网 DNS、DNS 解析失败等，`error.code` 为 `EGRESS_*`）；审计写入失败 `503 GATEWAY_AUDIT_UNAVAILABLE`。
  - **不带**：缺目标 `400 EGRESS_TARGET_REQUIRED`；租户校验失败 `403 TENANT_ACCESS_DENIED` / `400 TENANT_ID_INVALID`（此时尚未确定租户，代理日志 `tenant` 记 `null`）；认证钩子返回的 `401`。

### 8.1 已知变更：返回码（Manager 2026-11-13 19:07 裁定）

- 持有 `gateway.rules.write` 权限点、但不属于任何租户（`tenantIds` 为空）的用户写规则时，返回码由 `TENANT_MEMBERSHIP_REQUIRED` 改为 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`（仍为 403，仍写 `authz_log`），与角色路径及 SEC 授予侧使用的错误码一致（方案 C：租户级管理身份去重后必须恰好 1 个租户）。

> 响应头白名单（TC-GW-03，2026-11-13）：代理写进响应头的 `x-request-id` 只允许 UUID、`proxy-<uuid>` 或过渡期旧格式 `req-<base36>`（≤7 位），`x-eaagp-egress` 只允许 `^[A-Z0-9_]{1,64}$`；网关返回值不合规时分别替换为本地 `proxy-<uuid>` 和 `GATEWAY_RESPONSE_INVALID`，并另写一行 `code=GW_EGRESS_GATEWAY_VALUE_REPLACED`、`replaced=true` 的日志（只记原值长度和 SHA-256 前 16 位，不记原值）。
