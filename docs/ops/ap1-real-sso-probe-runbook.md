# AP-1 真实 SSO 探针使用说明（`ap1-real-sso-probe.ps1`）

- 状态：**EXECUTED / PASS（2026-12-03，A = 真人 SSO；一次性工具已退役）**
- 日期：2026-12-02（Asia/Shanghai）；执行/补证：**2026-12-03**（见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)）
- 适用：AP-1 部署后，用黄国庆本人真实企业微信 SSO 会话补证 G-F1 五写 + G-F2 submit 均 `403 FEATURE_DISABLED`
- 脚本：[`deploy/ap1-real-sso-probe.ps1`](../../deploy/ap1-real-sso-probe.ps1)
- 证据目录：[`docs/ops/evidence/ap1-real-sso/`](evidence/ap1-real-sso/)
- 关联：[`ap-1-deployment-evidence.md`](ap-1-deployment-evidence.md)、[`ap-1-deploy-package.md`](ap-1-deploy-package.md)、[`g-f1-grant-gate-default-failclosed.md`](g-f1-grant-gate-default-failclosed.md)、[`g-f2-application-submit-grant-gate.md`](g-f2-application-submit-grant-gate.md)、[`four-eye-real-acceptance-evidence.md`](four-eye-real-acceptance-evidence.md)、[`post-p1-open-items.md`](post-p1-open-items.md)

> **一句话：脚本只做“启动临时浏览器 → 黄国庆本人 SSO → 读取同源会话 → 校验主体 00001509 → 六个审核过的写入口各发一次 `POST {}` → 断言全部 403 → 清理并写脱敏证据”。**
> **不代登、不打印/保存 Token/Cookie、不记录响应 body、不改 env/gate、不部署、不执行 AP-2/C1。**

---

## 1. 目的与结论口径

AP-1 已部署 `92f05d7`（governance 镜像 `sha256:48684e18…`），G-F1/G-F2 的 403 已在**受控测试 JWT（方案 B，TEST FIXTURE，`00002018`）**下验证；**真实主体（A）已于 2026-12-03 由黄国庆 `00001509` 本人企业微信 SSO 补证 PASS（6/6 `403 FEATURE_DISABLED`，业务表零写入）**，见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)。

本脚本用于补这个缺口：由 **黄国庆本人**（生产 `users.status=active`，`sub=00001509`）在自己的设备上完成企业微信 SSO，脚本在**不接触账号口令、不代登**的前提下，验证：

1. `/auth/me` 返回的服务端主体确为 `00001509`；
2. 六个预先审核的写入口在真实会话下全部返回 `403 FEATURE_DISABLED`；
3. 探针没有进入任何写路径（基于 gate 位于 handler 第一行的代码事实与全部 403 的结果）；
4. 证据可归档、可复核，且不含 Token、Cookie 值、响应 body、完整 requestId。

> 本脚本的证据是**技术探针证据**，不替代 QA/SEC 的独立复核，也不构成 AP-2/C1 的放行。

---

## 2. 适用范围与硬边界

### 2.1 允许

- 启动本机 Edge/Chrome，使用**全新临时 user-data-dir** 和 `--remote-debugging-port`（仅绑定 `127.0.0.1`）。
- 打开固定目标 `https://eaagp.lcetron.com:4433/`，由黄国庆本人完成 SSO。
- 通过 CDP 读取同源 Cookie（仅内存）、调用 `GET /auth/me`、发送 6 个固定写探针。
- 在 `docs/ops/evidence/ap1-real-sso/` 写入脱敏 JSON/TXT。
- 关闭浏览器、删除临时 profile。

### 2.2 明确禁止（脚本本身不含这些动作）

- **不代登**：不填写账号/口令、不扫码、不调用 `/auth/wecom/callback` 换 code、不复用他人会话。
- **不打印/保存/上传 Token 或 Cookie 值**；不记录请求/响应 body；不记录完整 requestId。
- **不新增 Console 页面**，不改 `console/`、`web-legacy/`。
- **不执行 AP-2**（不写 `tenant-a` 覆盖行）、**不执行 C1**（不切 `RUNTIME_IDENTITY_MODE=enforce`）。
- **不改 `.env` / `.env.prod` / compose / 容器 env / Secret**，不开/关任何 `MARKET_*` gate。
- **不部署、不重建镜像、不重启服务、不执行数据库写入**。
- 不对 6 个入口之外的写路由发请求；不发送 `Idempotency-Key`；不构造有效业务 body。
- 不使用 `--ignore-certificate-errors` 等绕过证书校验的参数。

---

## 3. 前置条件

| 项 | 要求 |
|---|---|
| 授权 | Human 已批准本次真实 SSO 补证窗口；只执行本探针 |
| 执行人 | 黄国庆本人完成 SSO；Agent/操作者只运行脚本与收集证据 |
| 生产状态 | AP-1 已部署；`MARKET_GRANT_ENABLED` 为 UNSET/空（关窗态）；`AUTH_DISABLED != true` |
| 身份 | 生产 `users` 中 `00001509` 为 `active`，tenant-a default，具备登录条件 |
| 设备 | Windows 10/11；已安装 Edge 或 Chrome；能访问 `https://eaagp.lcetron.com:4433/` |
| 浏览器 | 脚本使用**临时 profile**，不读取/不影响日常浏览器 profile；关闭后删除 |
| 网络 | 能完成企业微信 OAuth；如内网证书由企业 CA 签发，本人需能确认该证书 |
| 终端 | PowerShell 5.1+（Windows 自带即可）；有仓库写权限以生成证据 |
| 时间 | 建议预留 10–15 分钟（含 SSO 与证据复核） |

> **执行前只读核对**（不构成探针）：确认 AP-1 镜像/容器状态与 `MARKET_*` 仍为 UNSET。可复用 [`deploy/ap1-verify-gf2.sh`](../../deploy/ap1-verify-gf2.sh) 的只读段，但**不要**在该脚本里传 token 执行写探针；本说明不要求执行它。

---

## 4. 脚本做了什么

### 4.1 步骤

1. **启动浏览器**：解析 Edge/Chrome 路径，创建 `%TEMP%\eaagp-ap1-real-sso-<guid>`，以 `--remote-debugging-port=<随机空闲端口>` 打开固定目标根路径。
2. **等待人工 SSO**：终端提示黄国庆本人在浏览器窗口完成企业微信 SSO；脚本每 3 秒轮询页面状态与 `/auth/me`，最长 `-LoginTimeoutSec`（默认 600 秒）。脚本不点击登录、不填写任何凭据。
3. **读取同源 Cookie**：通过 CDP `Network.getAllCookies` 读取浏览器 Cookie，过滤 `eaagp.lcetron.com` 及其父域；只保留摘要（数量、`mfg_token` 是否存在、HttpOnly、Secure、SameSite）。**Cookie 值不离开函数作用域，不打印、不落盘、不上传。**
4. **校验身份**：在同一页面上下文 `fetch('/auth/me')`，断言 HTTP 200 且 `userId === '00001509'`。`/auth/me` 的 `userId` 即服务端验签后的 token `sub`；脚本**不解码 token**。若当前登录的是其他主体（如 `00002018`），立即 FAIL，**不发送任何写探针**。
5. **发送 6 个写探针**：按固定顺序、固定方法/路由，`POST`、`Content-Type: application/json`、body 固定 `{}`、**不带 `Idempotency-Key`**、不带 `Authorization`。每个请求后立即校验；任一非 `403 FEATURE_DISABLED` 立即停止。
6. **清理与证据**：关闭浏览器、删除临时 profile；在 `docs/ops/evidence/ap1-real-sso/` 写入同名 `.json` 与 `.txt`。若 profile 删除失败，判定 FAIL 并提示人工删除。

### 4.2 六个入口（固定，不可从命令行覆盖）

| ID | Method | Path | 期望 |
|---|---|---|---|
| `G-F1-create` | POST | `/api/v1/market/agent-grants` | `403 FEATURE_DISABLED` |
| `G-F1-submit` | POST | `/api/v1/market/agent-grants/agr.ap1-probe/submit` | 同上 |
| `G-F1-revoke` | POST | `/api/v1/market/agent-grants/agr.ap1-probe/revoke` | 同上 |
| `G-F1-expire` | POST | `/api/v1/market/agent-grants/agr.ap1-probe/expire` | 同上 |
| `G-F1-activate` | POST | `/api/v1/market/agent-grants/agr.ap1-probe/activate` | 同上 |
| `G-F2-submit` | POST | `/api/v1/market/applications/appl.ap1-probe/submit` | 同上 + `details.gate=market.grant.enabled`、`details.operation=market.application.submit` |

说明：

- `agr.ap1-probe` / `appl.ap1-probe` 是**故意不存在的探针 ID**；即使 gate 意外缺失，空 body/无 key 也会在字段/幂等校验处被拒绝，不应产生业务写入。
- 使用 `{}` 而不是真正空 body：Fastify 的 JSON 解析器会在 handler 之前拒绝空 body，`{}` 是最小可解析空体，能到达 gate（与 AP-1 §6.2 口径一致）。
- 不带 `Idempotency-Key`：避免幂等存储写入，并确保 gate 先于幂等校验被观测到。
- G-F1 的 403 响应没有 `details`；G-F2 的 403 响应有 `details.gate/operation`。脚本对 G-F2 额外断言这两个字段。

### 4.3 为什么“全部 403”可以断言“未进入写路径”

G-F1 的五个写路由与 G-F2 的 submit 路由都把 `assertWritesEnabled(...)` 放在 handler 的**第一条语句**，先于 `requireAction`、租户解析、请求体校验、`Idempotency-Key` 与开事务（见 [`g-f1-grant-gate-default-failclosed.md`](g-f1-grant-gate-default-failclosed.md) §3、[`g-f2-application-submit-grant-gate.md`](g-f2-application-submit-grant-gate.md) §2.2）。因此：

- 6 个请求全部在 handler 第一行返回 403，**没有任何 handler 写路径被执行**；
- 脚本同时断言没有 2xx/3xx、没有网络错误，避免“先写后错”的假阴性；
- 但脚本是**客户端探针，不连接数据库**，所以证据中的 `noWrite.dbCountCheck` 明确标为 `NOT RUN`。若要补 DB 行数证据，按 §8 在服务器侧另行只读核对（不属于本脚本，也不属于 AP-2）。

---

## 5. 如何运行

### 5.1 打开终端

在仓库根目录执行（路径按实际仓库调整）：

```powershell
cd "E:\work\deepseek harness"
```

优先使用 PowerShell 7（若已安装）：

```powershell
pwsh -NoProfile -File .\deploy\ap1-real-sso-probe.ps1
```

Windows 自带 PowerShell 5.1 亦可（本脚本已按 5.1 兼容编写并在本机验证）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\ap1-real-sso-probe.ps1
```

> `-ExecutionPolicy Bypass` 仅对本次进程生效；不修改机器执行策略。

### 5.2 可选参数

| 参数 | 默认 | 说明 |
|---|---|---|
| `-BrowserPath` | 自动查找 Edge，其次 Chrome | 只接受 `msedge.exe` / `chrome.exe` 的完整路径 |
| `-LoginTimeoutSec` | `600` | 等待本人 SSO 的秒数（60–3600） |
| `-RequestTimeoutSec` | `20` | 单个 `/auth/me` 或写探针的超时秒数（5–120） |

示例：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\ap1-real-sso-probe.ps1 `
  -BrowserPath "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  -LoginTimeoutSec 900 `
  -RequestTimeoutSec 30
```

**目标 URL、期望主体、6 个路由均为脚本内常量，不能从命令行覆盖**；这是为了防止误指向其他环境或扩大写入口。

### 5.3 运行中的人工操作

1. 浏览器打开后，如页面显示登录/企业微信授权，由**黄国庆本人**完成 SSO。
2. 如出现证书警告，由本人确认 `eaagp.lcetron.com:4433` 的证书可信后再继续；脚本不会绕过证书校验。
3. 如打开的是欢迎页/空白页，请在该窗口打开 `https://eaagp.lcetron.com:4433/`。
4. SSO 完成后无需回到终端；脚本会自动检测并继续。
5. 在脚本输出 `RESULT=PASS` 或 `RESULT=FAIL` 前，**不要关闭浏览器窗口**（脚本会自行关闭并删除临时 profile）。

### 5.4 退出码

| 退出码 | 含义 |
|---|---|
| `0` | `RESULT=PASS`：身份、Cookie、6 个 403、G-F2 details、清理、证据全部满足 |
| `1` | `RESULT=FAIL`：身份不符、登录超时、任一探针非 403、网络异常、清理失败、证据写入失败等 |

---

## 6. 预期输出与证据

### 6.1 PASS 输出（示例，requestId 已脱敏）

```text
PASS  身份校验：/auth/me userId=00001509（期望 sub=00001509）
PASS  同源 Cookie 摘要：count=1 mfg_tokenPresent=True httpOnly=True（值未输出/未落盘）

-> G-F1-create  POST /api/v1/market/agent-grants
   PASS  HTTP 403 FEATURE_DISABLED requestId=1f3a9c2b…
...
PASS  全部 6 个写入口均为 403 FEATURE_DISABLED；未进入任何写路径。

[hh:mm:ss] 临时 profile 已删除；浏览器已关闭。

 RESULT=PASS
 证据 JSON：...\docs\ops\evidence\ap1-real-sso\ap1-real-sso-20261202T070000Z.json
 证据 TXT ：...\docs\ops\evidence\ap1-real-sso\ap1-real-sso-20261202T070000Z.txt
 未执行：AP-2、C1 enforce、env/gate 变更、部署。
```

### 6.2 证据文件

每次运行生成两个同名文件（UTC 时间戳）：

- `ap1-real-sso-<yyyyMMddTHHmmssZ>.json`
- `ap1-real-sso-<yyyyMMddTHHmmssZ>.txt`

JSON 主要字段：

| 字段 | 内容 |
|---|---|
| `schemaVersion` | `ap1-real-sso-probe/v1` |
| `result` / `failReason` / `stageAtFailure` | PASS/FAIL、失败原因（脱敏）、失败阶段 |
| `startedAtUtc` / `finishedAtUtc` / `durationSeconds` | 时间与耗时 |
| `target` | 固定 URL、origin、`expectedSub=00001509` |
| `mode` | `interactive-human-sso; agent did not authenticate` |
| `browser` | 名称、版本、调试端口（不记录 profile 路径） |
| `script` | 仓库相对路径 + 脚本 sha256 |
| `identity` | `/auth/me` 的 `sub`、期望值、`matched`、roles、tenantIds、默认租户 |
| `cookies` | 同源数量、`mfg_token` 是否存在/HttpOnly/Secure/SameSite；`valuesRecorded=false` |
| `probes[]` | 每个入口的 `id/method/path/status/code/requestIdMasked/requestIdSha256_12/gate/operation/ok` |
| `assertions` | `probeCount6`、`allHttp403`、`allFeatureDisabled`、`gf2GateDetails`、`requestIdsRecorded`、`noWrite` |
| `noWrite` | `asserted`、`basis`（gate 首行 + 全 403）、`dbCountCheck=NOT RUN` |
| `cleanup` | `browserClosed`、`profileRemoved` |
| `safety` | 不记录 token/cookie/body、无 Idempotency-Key、body `{}`、路由固定、未改 Console/env/gate、未部署、未执行 AP-2/C1 |
| `notRun` | `AP-2`、`C1 enforce`、`env/gate changes`、`deployment`、`server-side DB row-count check` |

### 6.3 脱敏规则

- **不记录**：`mfg_token` 值、任何 Cookie 值、请求/响应 body、完整 requestId、`Authorization` 头、账号口令、profile 路径。
- **requestId**：只保留前 8 位 + `…`，并附完整 requestId 的 SHA-256 前 12 位，便于与服务器日志关联但不可直接反查。
- **身份**：记录 `sub`（员工号）与角色/租户，用于证明“是谁”；这是验收必需的最小身份信息。
- **证据文件**本身不应包含任何可直接重放的会话凭据；归档前仍建议按内部证据规范控制访问。

---

## 7. 判定标准

### 7.1 PASS（必须全部满足）

- [x] 浏览器/临时 profile 正常启动，CDP 连接成功。
- [x] `/auth/me` HTTP 200，`userId == 00001509`。
- [x] 同源 Cookie 数量 ≥ 1；`mfg_token` 存在且 `HttpOnly=true`。
- [x] 6 个入口**恰好各一次**，全部 `HTTP 403` + `code=FEATURE_DISABLED`。
- [x] G-F2 响应含 `details.gate=market.grant.enabled`、`details.operation=market.application.submit`。
- [x] 每个入口都有可记录的 requestId（脱敏后）。
- [x] 没有 2xx/3xx、没有网络异常、没有身份漂移。
- [x] 浏览器关闭，临时 profile 删除成功。
- [x] JSON/TXT 证据写入成功。

### 7.2 FAIL（任一即停止）

- 身份不是 `00001509`（例如浏览器里登录了 `00002018`）。
- `/auth/me` 超时/401/403、Cookie 缺失或 `mfg_token` 非 HttpOnly。
- 任一探针为 2xx/3xx、400、401、403 但 code 不是 `FEATURE_DISABLED`、404、5xx、网络错误。
- G-F2 缺少 `details.gate/operation`。
- 页面离开目标源、CDP 断开、浏览器被关闭。
- 临时 profile 未删除、浏览器未完全关闭、证据写入失败。

> **若出现 2xx/3xx：不要重试，不要继续发送探针。** 这可能意味着 gate 缺失并已产生写入；立即保留终端输出与证据，通知 Human/ops，按 AP-1 的事件/回滚流程处置，并另行做服务器侧只读行数核对。**本脚本不会尝试删除/回滚业务数据。**

---

## 8. 无业务写入的验证边界（重要）

本脚本能证明的是：

1. 六个写入口在真实 SSO 会话下都停在 handler 第一行的 `assertWritesEnabled`，返回 `403 FEATURE_DISABLED`；
2. 没有任何请求返回 2xx/3xx，因此没有“成功写入”的响应；
3. 请求使用不存在的探针 ID、空 `{}` body、无 `Idempotency-Key`，即使 gate 缺失也不满足正常写入条件。

本脚本**不能**直接证明数据库行数未变，因为它不连接数据库。若验收要求 DB 级“零写入”证据，请在**服务器侧**另行只读核对（**不是 AP-2，不写任何数据**）：

```bash
# 示例：在 governance 主机、有 DB 只读权限的操作员执行；不要打印口令
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM market_grant;" \
  -c "SELECT count(*) FROM approvals;" \
  -c "SELECT count(*) FROM market_grant WHERE grant_id='agr.ap1-probe';" \
  -c "SELECT count(*) FROM market_application WHERE application_id='appl.ap1-probe';"
```

期望：探针前后 `market_grant` / `approvals` 计数一致；两个探针 ID 的行数均为 `0`。把前后输出附在 AP-1 证据中，并在证据说明里标注“服务器侧只读核对，独立于本 PS 脚本”。

> 该服务器侧核对已于 **2026-12-03 执行（只读）**：`market_grant` 19、`market_listing` 17、`approvals` 33、`approval_decisions` 34、`authz_log` 1520（+2 为节点 attest），`agr.ap1-probe`/`appl.ap1-probe` 0 行；详见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md) §4。

---

## 9. 故障处理

| 现象 | 处理 |
|---|---|
| `未找到 Edge/Chrome` | 安装 Edge/Chrome，或 `-BrowserPath` 指定 `msedge.exe`/`chrome.exe` 完整路径 |
| `浏览器进程提前退出` | 企业策略可能禁用远程调试或禁止临时 profile；换 Chrome/Edge 重试，或联系 IT 确认策略 |
| `等待浏览器 DevTools 端点超时` | 检查本机安全软件/防火墙是否阻止 `127.0.0.1` 随机端口；重试；不要改用公网调试端口 |
| 浏览器显示证书警告 | 由黄国庆本人确认 `eaagp.lcetron.com:4433` 证书可信后继续；脚本不绕过证书 |
| 页面一直停在欢迎页/空白页 | 在该浏览器窗口手动打开 `https://eaagp.lcetron.com:4433/`；脚本会继续轮询 |
| `登录等待超时` | 确认本人已完成 SSO、页面可访问；可增大 `-LoginTimeoutSec` 后重跑（这是只读等待，不是重发写探针） |
| `身份不符` | 当前浏览器登录了其他账号；关闭窗口，确认由黄国庆本人重新 SSO 后再跑。脚本不会代替切换账号 |
| `/auth/me` 401 持续 | SSO 未完成、账号非 active、Cookie 未写入；先人工确认登录状态，再重跑 |
| 某探针 400/404 | 可能 gate 缺失或部署版本不符；**FAIL，停止**，不要继续；核对 AP-1 镜像/路由版本 |
| 某探针 2xx/3xx | **最高优先级异常**：可能已写入；停止、保留证据、通知 Human/ops，按事件流程处理 |
| `临时 profile 未删除` | 按终端提示的手动路径删除；确认浏览器已退出；必要时注销该 SSO 会话/等待 token 过期 |
| 脚本被 Ctrl+C/强制中断 | 手动关闭临时浏览器窗口，并删除 `%TEMP%\eaagp-ap1-real-sso-*`；不要复用该 profile |
| 证据写入失败 | 检查仓库写权限/磁盘空间；失败即 FAIL，不要口头宣布 PASS |

---

## 10. 安全与合规要点

1. **不代登**：脚本从不填写凭据、不扫码、不调用 OAuth callback；只打开目标根路径并轮询 `/auth/me`。
2. **最小权限**：临时 profile 是全新会话；不使用日常浏览器 profile；`getAllCookies` 的返回在函数内过滤后即丢弃，不保留/不使用其他站点 Cookie。
3. **Cookie 只在内存**：`Network.getAllCookies` 的返回值仅在 `Get-CookieSummary` 内短暂存在；函数返回前清空引用，只输出布尔摘要。
4. **不记录 Token/body**：证据字段中没有 token、cookie 值、响应 body、完整 requestId；`safety` 段显式声明。
5. **固定路由/方法**：6 个入口硬编码；没有“自定义 URL/方法”的参数，避免误发到其他写口。
6. **无幂等 key**：不写幂等存储；gate 先于幂等校验。
7. **调试端口仅本机**：`--remote-debugging-port` 由浏览器默认绑定 `127.0.0.1`，脚本不使用 `--remote-allow-origins=*`；不要改成 `0.0.0.0`，不要把端口转发到外网。
8. **清理**：正常/异常路径都会尝试关闭浏览器并删除临时 profile；删除失败判定 FAIL。
9. **证据保留**：建议保留至 G-F1/G-F2 关闭 + 30 天；按内部证据规范控制访问；不要把证据上传到公共网盘。
10. **不扩大范围**：本脚本不执行 AP-2/C1、不改 env/gate、不部署；任何后续动作需另行授权。

---

## 11. 执行检查清单

执行前：

- [ ] Human 已批准本次真实 SSO 补证窗口。
- [ ] AP-1 已部署；`MARKET_GRANT_ENABLED` 为 UNSET/空；`AUTH_DISABLED != true`。
- [ ] 黄国庆本人可用，且知道本次只做只读探针。
- [ ] 第二人核对脚本 sha256 与 §4.2 的 6 个路由无误；只从本仓库路径运行，不使用转发的副本。
- [ ] 本机可访问 `https://eaagp.lcetron.com:4433/`。
- [ ] 已阅读 §2 边界与 §7 FAIL 处置。

执行中：

- [ ] 运行脚本，确认 Edge/Chrome 临时窗口打开。
- [ ] 由本人完成企业微信 SSO；不共享口令/验证码。
- [ ] 终端出现 `PASS 身份校验` 与 6 条 `PASS HTTP 403`。
- [ ] 终端出现 `RESULT=PASS`，且 `临时 profile 已删除`。

执行后：

- [ ] 打开 `docs/ops/evidence/ap1-real-sso/` 下最新 JSON/TXT，确认 `result=PASS`、`identity.sub=00001509`、6 个 `status=403`。
- [ ] 确认 JSON 中无 token/cookie 值/响应 body/完整 requestId。
- [ ] 如验收要求 DB 级零写入，按 §8 另行做服务器侧只读核对并归档。
- [ ] 在 AP-1/G-F1/G-F2 相关文档登记证据路径与结论。
- [ ] **STOP**：不进入 AP-2/C1，不改 env/gate，不部署。

---

## 12. 执行状态（2026-12-03 PASS）

- **真实 SSO 探针：PASS（A = 真人 SSO）**。2026-12-03T01:43:12Z，黄国庆本人（`00001509`）完成企业微信 SSO；6 个入口 **6/6 `403 FEATURE_DISABLED`**；业务表零写入；服务端 `authorization_decisions` 记录同 requestId 的 `subject=00001509`/`tenant-a` 决策（shadow DENY，审计用途）。
- **执行方式**：本次实际使用一次性静态页面 `ap1-real-sso-probe.html`（同源 fetch、6 入口 `POST {}`、无 `Idempotency-Key`），而非本 runbook 的 PS/CDP 脚本；页面/脚本/README 已随 `ap1/` 目录从生产删除，四个 URL 删除后仅回退 `index.html`（491 B，sha 与 `dist/index.html` 一致）。
- **服务器证据**：`/opt/eaagp/evidence/ap1-real-sso-20261203/`（窗口日志、requestId 摘录、`authorization_decisions`、计数、删除前后快照）；完整对照见 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)。
- **生产变更：NONE**（本次补证）。未改 `.env`/`.env.prod`/compose/容器 env/Secret，未开/关 gate，未部署/重建/重启，未执行 AP-2/C1；仅删除一次性 `tools/ap1/` 静态工具。
- **历史（编写期）静态校验**：PowerShell 解析器 `parseErrors=0`（Windows PowerShell 5.1）；本地 mock（非生产、非真实 SSO）验证 PASS、探针异常、身份不符三条路径。mock 与测试 JWT 均**不构成**真人验收。
- **未覆盖**：QA/SEC 对本次 A 证据的独立复核；真实四眼投票；AP-2/C1。

> 真实 SSO 的原始证据（页面报告/截图）以 [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md) 与服务端目录为准；本 runbook 保留为操作说明与历史记录。

---

## 13. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-02 | 首版：脚本 + 使用说明；状态 `PREPARED / NOT RUN`；明确固定 6 入口、临时 profile、CDP 同源 Cookie 内存读取、`/auth/me` 主体 00001509、全 403 断言、脱敏证据与 DB 零写入边界 |
| 2026-12-03 | 状态更新为 `EXECUTED / PASS（A = 真人 SSO）`：`00001509` 本人 SSO、6/6 403、业务表零写入；实际使用一次性静态页面；生产 `tools/ap1/` 已整体删除并验证 SPA 回退；服务器证据见 `ap-1-real-sso-evidence.md` §8 |
