# M5 预热契约：ContextForge 只读治理适配器与 E-09b 离线验证说明（开关默认 OFF）

- **状态**：M5 预热 E0 离线契约与确定性单测基线（**默认 OFF，零外部网络接触**）
- **基线依据**：
  - `docs/adr/0019-context-provider-vs-context-forge.md`（ADR-0019：Context Provider 治理契约优先，ContextForge 仅作为可选 Adapter，不替代 EAAGP PDP/PEP）
  - 参考只读上游形态：`ghcr.io/ibm/mcp-context-forge:v1.1.4`（宿主机 `10.0.3.82` 隔离部署约定本机回环 `127.0.0.1:18440/health`）
- **实现模块**：
  - `governance/src/context/context-forge-readonly-adapter.ts`（M5 只读治理适配器）
  - `governance/src/context/context-forge-adapter.ts`（保留 P1 fail-closed 行为不变，仅追加 M5 只读适配器导出）
  - `governance/test/m5-context-forge-readonly-adapter.test.mjs`（100% 离线确定性单测）

> **诚实性声明（严格遵守）**
> 本 PR **仅覆盖 E0 离线契约与确定性单测通过**（注入 mock `fetch` 并断言 `globalThis.fetch` 零真实外网请求）。
> **严禁**将本 PR 结论解读为 `E-09b` 真机 PASS、真实 ContextForge 联调 PASS 或 M5 PASS；所有涉及真实 `10.0.3.82:18440`、`10.0.6.185`、真实凭据与端到端联调的项均仍为 **`NOT RUN`**，须待独立隔离 LAB 窗口另行授权验收。

---

## 1. 默认 OFF 门禁与回滚开关（全层 fail-closed）

| 环境变量 | 默认值 | 生效规则 | 关闭态行为 |
|---|---|---|---|
| `CONTEXTFORGE_ADAPTER_ENABLED` | 未设置（OFF） | **仅当严格等于 `'true'` 时启用**；未设置、空串、`'false'`、`'0'`、`'1'`、`'yes'`、`'TRUE'`、含空白字符串一律视为关闭 | 在触达 `fetch` 之前直接抛出 `503 CONTEXTFORGE_ADAPTER_DISABLED`（`fetchCalls === 0`） |
| `CONTEXTFORGE_ADAPTER_KILL_SWITCH` | 未设置（OFF） | 等于 `'true'`（不区分大小写）时**优先强制熔断**，覆盖 `CONTEXTFORGE_ADAPTER_ENABLED='true'` | 在触达 `fetch` 之前直接抛出 `503 CONTEXTFORGE_ADAPTER_KILL_SWITCH_ACTIVE`（`fetchCalls === 0`） |
| `CONTEXTFORGE_ALLOWED_ORIGINS` | 未设置（空） | 逗号分隔的精确 `http(s)://host[:port]` origin 白名单（禁止内嵌凭据、查询串、路径段） | 缺失返回 `403 CONTEXTFORGE_ALLOWLIST_REQUIRED`，未命中返回 `403 CONTEXTFORGE_ORIGIN_NOT_ALLOWED`（`fetchCalls === 0`） |
| `CONTEXTFORGE_BASE_URL` | 未设置 | 可选默认基地址（亦可由单次调用传入），须精确命中 `CONTEXTFORGE_ALLOWED_ORIGINS` | 校验失败返回 `422 CONTEXTFORGE_INVALID_INPUT` |
| `CONTEXTFORGE_TIMEOUT_MS` | `5000` | 单次请求 `AbortController` 超时（整数 `10..30000` ms） | 超范围返回 `422 CONTEXTFORGE_INVALID_INPUT` |

**零回归保证**：
- 保持 `MARKET_*` OFF、`AUTHZ_PEP_MODE` unset 与既有 `CONTEXT_FORGE_ADAPTER_MODE=disabled` 不变；
- 既有 P1 `createContextForgeAdapter` / `contextForgeAdapterFor` 与 `context-studio.ts`、RAGFlow、M4 路径零行为变更。

---

## 2. 只读端点面与传输安全守卫

参考 IBM `mcp-context-forge:v1.1.4` HTTP 只读面（如本机回环 `http://127.0.0.1:18440`）：

| 适配器方法 | HTTP 方法与路径 | 输出契约 | 异常/降级语义 |
|---|---|---|---|
| `describe()` | 无网络调用 | 返回门禁状态、`readOnly: true`、`allowedMethods: ['GET']`、`externalSystemCalled: false`、`authoritativePdp: 'eaagp'` | 同步返回，不触达外部系统，不回显凭据 |
| `checkHealth(input)` | `GET /health` | 返回 `ContextForgeHealthResult`（`healthy`, `httpStatus`, `upstreamVersion?`, `latencyMs`, `errorCode?`, `sanitizedMessage?`） | 门禁/入参/allowlist 失败先于 `fetch` 抛出；上游非 200、非 JSON/畸形、超时 `AbortController`、网络失败均脱敏降级返回 `healthy: false` |
| `discoverTools(input)` | `GET /tools` | 返回归一化只读 `ContextForgeToolDescriptor[]`（字段白名单、长度/条数受控、`truncated` 标记） | 上游非 200 / 超时 / 超大或畸形 payload / 跨租户条目一律 fail-closed 抛出 `ContextForgeReadOnlyError` |
| `discoverServers(input)` | `GET /servers` | 返回归一化只读 `ContextForgeServerDescriptor[]`（字段白名单、`toolIds` 受控） | 同上 |
| `discoverCatalog(input)` | `GET /tools` + `GET /servers` | 汇总 `{ tools, servers, totalCount, truncated }` 并标注 ADR-0019 元数据 | 任一子请求 fail-closed 即整体失败 |
| `requestReadOnly(input)` | 仅限精确 `GET` | 低层只读 JSON 请求原语 | 任何非 `GET`（`POST`/`PUT`/`PATCH`/`DELETE`/`HEAD`/`OPTIONS`/小写）在触达 `fetch` 前即抛出 `405 CONTEXTFORGE_METHOD_NOT_ALLOWED` |

**强制传输与 SSRF 防护**：
1. 底层方法白名单仅允许精确 `'GET'`，杜绝任何写操作；
2. 校验 `baseUrl` 仅允许 `http:` / `https:`，禁止内嵌 `username`/`password`、查询串、fragment 与 `..` 路径穿越；
3. 强制 `new URL(baseUrl).origin` 精确命中显式 allowlist；
4. 所有 `fetch` 请求强制传入 `redirect: 'error'`，阻断 3xx 跳转绕过 origin allowlist；
5. 强制响应大小上限（默认 `256 KiB`）与原始条目上限（默认 `500` 条），防止上游异常大包耗尽内存。

---

## 3. ADR-0019 边界、租户隔离与零凭据脱敏

1. **ADR-0019 授权边界**：
   - 所有健康检查结果与目录描述符均显式携带 `readOnly: true`、`authoritativePdp: 'eaagp'`、`externalAclIgnored: true`；
   - 归一化过程采用**严格字段白名单**，自动剥离上游可能返回的 `acl`、`permissions`、`roles`、`auth_headers`、`api_key`、`credentials`、`internal_url` 等未知或敏感字段；
   - ContextForge 仅提供只读目录元数据发现能力，任何业务授权决策必须由 EAAGP PDP/PEP 权威签发。
2. **租户隔离（fail-closed）**：
   - 每次调用必须传入符合 `^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$` 且不含 `..` 的显式 `tenantId`；
   - 请求头透传 `X-EAAGP-Tenant-Id` 与 `X-EAAGP-ReadOnly: true`；
   - 若上游响应信封或任意目录项（含 `tenantId`、`tenant_id`、`metadata.tenantId`、`metadata.tenant_id`，即使位于 `limit` 截断位置之后）携带与请求 `tenantId` 不一致的值，立即记录脱敏告警并 fail-closed 抛出 `403 CONTEXTFORGE_TENANT_ISOLATION_VIOLATION`，零条目返回。
3. **零凭据回显与日志脱敏**：
   - 可选 Bearer token 仅通过调用方安全注入的 `getAuthToken` 回调获取（绝不硬编码明文、绝不默认读取本地真实密钥路径）；
   - 非 2xx 上游响应 body 严禁进入错误对象、诊断结果或日志；
   - `sanitizeContextForgeText` 与 `formatContextForgeLogEntry` 对运行时哨兵 token、`Authorization` 明文、`Bearer`/`Basic`、JWT、URL 内嵌凭据及常见 `key=value` 秘密键执行全链路脱敏。

---

## 4. E-09b 离线契约与测试矩阵（E0 vs 真机分界）

| 用例编号 | 验证项 | 级别 | 当前状态 | 验证方式 / 证据 |
|---|---|---|---|---|
| `E-09b-E0-01` | 默认 OFF（`env: {}`/空串/`false`/`1`/`yes`/`TRUE`/空白）+ Kill-Switch 强制关闭（`fetchCalls === 0`） | E0 离线 | **PASS**（见本 PR 单测） | `governance/test/m5-context-forge-readonly-adapter.test.mjs` |
| `E-09b-E0-02` | `GET /health` 200 正常、200 unhealthy、非 200、非 JSON/缺字段、`AbortController` 超时降级 | E0 离线 | **PASS**（见本 PR 单测） | 同上 |
| `E-09b-E0-03` | `GET /tools`、`GET /servers`、`discoverCatalog` 归一化、未知/敏感字段剥离、`limit` 截断、超大/畸形 payload fail-closed | E0 离线 | **PASS**（见本 PR 单测） | 同上 |
| `E-09b-E0-04` | 传输层强制仅允许 `GET`（拒绝 `POST`/`PUT`/`PATCH`/`DELETE`/`HEAD`/`OPTIONS`/小写 `get`，`fetchCalls === 0`） | E0 离线 | **PASS**（见本 PR 单测） | 同上 |
| `E-09b-E0-05` | 入参校验与出站 allowlist / SSRF 守卫（缺 allowlist、非白名单 origin、内嵌凭据、非 http(s)、查询串/fragment、`redirect: 'error'`） | E0 离线 | **PASS**（见本 PR 单测） | 同上 |
| `E-09b-E0-06` | 租户隔离（非法 `tenantId` 拒绝、跨租户信封/条目 fail-closed 拦截）与 ADR-0019 契约字段断言 | E0 离线 | **PASS**（见本 PR 单测） | 同上 |
| `E-09b-E0-07` | 零密钥脱敏（非 200/网络异常/超时/token 回调异常场景，断言错误消息、`JSON.stringify(result)`、日志均无哨兵 token 与 `Authorization` 明文） | E0 离线 | **PASS**（见本 PR 单测） | 同上 |
| `E-09b-E0-08` | 既有 P1 `p1-context-forge-adapter.test.mjs`、`p1-context-provider.test.mjs`、`p1-runtime-resolve.test.mjs`、`p1-13-ragflow-remote.test.mjs` 回归 | E0 离线 | **PASS**（见本 PR 实测） | `governance/test/*.test.mjs` |
| `E-09b-LAB-01` | 真实 `10.0.3.82:18440`（`ghcr.io/ibm/mcp-context-forge:v1.1.4`）只读 `/health` + `/tools` + `/servers` 联调与延迟/凭据轮换验证 | 隔离 LAB 真机 | **`NOT RUN`** | 需独立 LAB 授权窗口与隔离 SecretRef |
| `E-09b-LAB-02` | Governance Runtime Resolve / Context Provider 端到端受控接入与 PDP/PEP 审计闭环验证 | 隔离 LAB 真机 | **`NOT RUN`** | 需 M5 后续 ADR 冻结与独立 LAB 窗口 |
