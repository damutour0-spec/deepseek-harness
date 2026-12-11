# 数据契约：`POST /gateway/egress/check` 响应字段 `tenantId` / `tenantSource`

- 日期：2026-11-13
- 状态：已按源文档现文收录；引用行号已按 QA 建议修订，待针对性复验
- 说明：本文件是网关域 data-contracts 正文。仓库内已有的 `data-contracts.schema.json` 仅存在于 `.tasks/review/EAAGP-001`～`EAAGP-004`，经检索均未登记 `POST /gateway/egress/check` 的响应结构（001 为数字资产、002 为岗位与发布、003 为权限与审计域对象、004 为市场对象）。`.tasks/review/EAAGP-004-v2` 此前没有 data-contracts 文件。为避免把 HTTP 响应字段插入到无关域的封闭 schema，本文件作为网关域契约的首次落点；不改 001–004 设计包原文，不改网关代码，不改决策日志。

## 1. 出处（以 README 现文为准）

1. `deploy/egress-proxy/README.md:129-150`，小节「## 8. `/gateway/egress/check` 响应新增字段登记（2026-11-13 第二轮补充，Manager 18:54）」。决策日志曾写这两个字段先登记在 README §7；现文完整定义在 §8。`README.md:125`（§7.3）仅有配合说明：「网关侧配合：`POST /gateway/egress/check` 的放行、拒绝（403）和审计失败（503）响应新增 `tenantId`、`tenantSource` 字段，原有字段不变。」
2. `.tasks/review/EAAGP-004-v2/gw/GW-deploy-notes-2026-11-13.md:178-199`，小节「### 5.7 `/gateway/egress/check` 响应新增字段：`tenantId`、`tenantSource`（2026-11-13 第二轮补充，Manager 18:54）」。该节引用块（`:180`）写明「与 `deploy/egress-proxy/README.md` §8 内容一致。」

## 2. 两份源文档的差异

对字段定义正文（`README.md:133-150` 与 `GW-deploy-notes-2026-11-13.md:182-199`）逐段核对，类型、是否可空、取值枚举、含义、出现条件均一致，无需要和解的定义冲突。

仅有上下文差异，不影响字段定义：

- 标题层级与用语不同（README 为 §8 登记，GW-deploy-notes 为 §5.7）。
- 引用块不同：`README.md:131` 写「补全 §7.3 中“网关侧配合”一条」；`GW-deploy-notes-2026-11-13.md:180` 写「与 README.md §8 内容一致」。
- `README.md:151-153` 另有「### 8.1 已知变更：返回码」，内容是规则写入时的 `TENANT_ADMIN_SINGLE_TENANT_REQUIRED`，不属于这两个响应字段的定义，本文不收录为字段条款。
- `GW-deploy-notes-2026-11-13.md:79`（§2.3）写「代理**不转发客户端自报的 tenantId**；租户完全由网关按代理自身的认证身份推导（P1-02：`tenantSource=identity`）。」这是部署与身份约束，与 §5.7 / README §8 中「不取请求体自报值作权威」一致，不是定义冲突。

以 `deploy/egress-proxy/README.md` §8 现文为权威；GW-deploy-notes §5.7 作核对来源。

## 3. 适用接口

`POST /gateway/egress/check`（第二轮新增字段，原有字段不变；调用方可忽略未知字段）。

原有字段以既有调用约定及 README §3 / §8 为准，本文不重定义、不变更。

## 4. 新增字段定义

以下条款摘录并结构化自 `README.md:134-149`（与 `GW-deploy-notes-2026-11-13.md:183-198` 相同）。

### 4.1 `tenantId`

- 类型：string 或 `null`
- 是否必选：在第 4.3 节所列「带」的响应中出现；在「不带」的响应中不出现。
- 含义：网关按**调用方认证身份**判定的租户，不取请求体自报值作权威。代理身份为服务主体时是 `SERVICE_TENANT_ID` 对应的服务租户，为节点证书时是证书登记的租户；多租户用户未选择、无租户成员资格或未注入身份时为 `null`。出站代理把它写进日志的 `tenant` 字段。

### 4.2 `tenantSource`

- 类型：string
- 是否必选：与 `tenantId` 相同，随「带 / 不带」条件一并出现或一并缺席。源文档未将此字段标为可空；取值为下列枚举之一。
- 含义：`tenantId` 的来源。

| 取值 | 含义 |
|---|---|
| `identity` | 由身份唯一确定（单租户用户、节点证书、服务身份；或平台管理员未选择时取其 `defaultTenantId`，没有则为 `null`） |
| `identity-verified` | 请求体带了 `tenantId`，且已校验属于调用方 |
| `identity-multi` | 多租户用户未选择租户，`tenantId=null` |
| `identity-none` | 调用方没有租户成员资格，`tenantId=null` |
| `platform-admin-selector` | 平台管理员用请求体 `tenantId` 选择的租户（未做成员校验） |
| `unauthenticated-unverified` | 未注入身份（仅进程内嵌入 / 测试；生产认证钩子已对 `/gateway/*` 强制认证），`tenantId=null` |
| `auth-disabled-unverified` | `AUTH_DISABLED=true` 开发模式，`tenantId` 为请求体自报值、未校验（生产禁止） |

### 4.3 出现条件

- **带**：放行 `200`（`allowed:true`）；策略拒绝 `403`（域名拒绝、私网 DNS、DNS 解析失败等，`error.code` 为 `EGRESS_*`）；审计写入失败 `503 GATEWAY_AUDIT_UNAVAILABLE`。
- **不带**：缺目标 `400 EGRESS_TARGET_REQUIRED`；租户校验失败 `403 TENANT_ACCESS_DENIED` / `400 TENANT_ID_INVALID`（此时尚未确定租户，代理日志 `tenant` 记 `null`）；认证钩子返回的 `401`。

## 5. 收录范围说明

本文只收录上述两个新增响应字段及其出现条件，不把 README §8.1 的规则写入返回码变更、也不把代理日志字段（README §7.3 的 `tenant` / `principal` 等）写进本接口响应契约。
