# AP-1 真实 SSO 探针证据目录

本目录存放 [`deploy/ap1-real-sso-probe.ps1`](../../../../deploy/ap1-real-sso-probe.ps1) 生成的脱敏证据。

## 2026-12-03 实际执行（A = 真人 SSO）

本目录**未产生**脚本 JSON/TXT：本次真实 SSO 补证使用一次性同源静态页面（6 入口 `POST {}`、无 `Idempotency-Key`），黄国庆 `00001509` 本人 SSO，6/6 `403 FEATURE_DISABLED`。归档证据、完整 requestId 与服务端审计对照见 [`docs/ops/ap-1-real-sso-evidence.md`](../../ap-1-real-sso-evidence.md)；服务器证据 `/opt/eaagp/evidence/ap1-real-sso-20261203/`（root:root 600）。一次性页面/脚本/README 已从生产删除，四个 URL 仅回退 `index.html`（491 B）。下方命名/字段规则保留为 PS 脚本的历史说明。

## 2026-12-03 探针页面截图（D-4 归档）

| 项 | 值 |
|---|---|
| 文件 | `ap1-real-sso-probe-20261203T014312Z.png` |
| sha256 | `fa6c217812e635129ec04f53e0f9b37d1a38aa74c1c086974c8b857a10a85ed2` |
| 大小 / 尺寸 | 219,381 B / 1920×970 |
| 来源 | Human 提供的页面截图原附件；入库后复算 sha256 与附件 hash 逐字节一致 |
| 页面报告时间 | `2026-12-03T01:43:12.673Z`（Asia/Shanghai 09:43:12） |
| 身份 | `sub=00001509`；`roles=admin,mkt-listing-reviewer`；`tenants=tenant-a` |
| 页面判定 | 6/6 `403` + `FEATURE_DISABLED`，均 `PASS` |
| 备注 | 页面明确记录 `note=no token/cookie recorded; body={} ; no Idempotency-Key` |

截图中的 6 行 requestId（与 `ap-1-real-sso-evidence.md` §3/§5.1 逐字一致）：

| # | 入口 | Method / Path | HTTP | code | requestId |
|---|---|---|---|---|---|
| 1 | `G-F1-create` | `POST /api/v1/market/agent-grants` | 403 | `FEATURE_DISABLED` | `29ab68bd-caff-4d51-af04-50ad8e8f2e70` |
| 2 | `G-F1-submit` | `POST /api/v1/market/agent-grants/agr.ap1-probe/submit` | 403 | `FEATURE_DISABLED` | `354df184-0a57-4df6-819d-ccd0bb96ea62` |
| 3 | `G-F1-revoke` | `POST /api/v1/market/agent-grants/agr.ap1-probe/revoke` | 403 | `FEATURE_DISABLED` | `fb4acf53-8ab5-4998-8938-7845f1feff6a` |
| 4 | `G-F1-expire` | `POST /api/v1/market/agent-grants/agr.ap1-probe/expire` | 403 | `FEATURE_DISABLED` | `a6c1e8f0-423a-4099-9e41-d7843293fce1` |
| 5 | `G-F1-activate` | `POST /api/v1/market/agent-grants/agr.ap1-probe/activate` | 403 | `FEATURE_DISABLED` | `524b2ecf-e156-4e32-994f-8931f4061f3b` |
| 6 | `G-F2-submit` | `POST /api/v1/market/applications/appl.ap1-probe/submit` | 403 | `FEATURE_DISABLED` | `e3c10e21-9415-4b6f-b1ff-f064aecf2bb4` |

**证据边界**：

- 截图**仅作 Browser 交互/页面报告佐证**；服务端日志（`statusCode=403`）、`authorization_decisions`（`subject=00001509`/`human`/`tenant-a`）与只读 DB 计数为权威证据。
- 截图是 A 的页面自述，**不等于**服务端独立断言；G-F2 `details.gate/operation` 由 B 夹具同镜像覆盖，不由本截图断言。
- 截图内无 token/cookie/请求响应 body；仓库内不保存任何会话凭据。
- 建议保留至 G-F1/G-F2 关闭 + 30 天；访问控制按内部证据规范执行。

## 文件命名

每次运行生成一对同名文件（UTC 时间戳）：

- `ap1-real-sso-<yyyyMMddTHHmmssZ>.json`：机器可读证据；
- `ap1-real-sso-<yyyyMMddTHHmmssZ>.txt`：人工复核摘要。

若同一秒内重复运行，脚本会追加 `-2`、`-3` 后缀，不覆盖旧证据。

文件编码为 UTF-8（无 BOM）；如旧版编辑器显示乱码，请选择 UTF-8 打开。

## 必须包含

- `result=PASS/FAIL`、失败原因/阶段（FAIL 时）；
- 目标 URL 与期望主体 `00001509`；
- `/auth/me` 的 `sub` 与 `matched`；
- 同源 Cookie 的布尔摘要（数量、`mfg_token` 是否存在/HttpOnly/Secure/SameSite）；
- 6 个入口的 method/path/status/code/脱敏 requestId；
- `assertions`、`noWrite`（含 `dbCountCheck=NOT RUN`）、`cleanup`、`safety`；
- 脚本 sha256。

## 禁止包含

- `mfg_token` 或其他 Cookie 值；
- Bearer token、账号口令、验证码；
- 请求/响应 body；
- 完整 requestId（只允许前 8 位 + SHA-256 前 12 位）；
- 浏览器 profile 路径、临时目录中的会话文件。

## 使用与保留

- 证据是**技术探针证据**，不替代 QA/SEC 独立复核，也不构成 AP-2/C1 放行。
- 建议保留至 G-F1/G-F2 关闭 + 30 天；按内部证据规范控制访问。
- 本项已于 **2026-12-03** 达成：A（真人 SSO）`00001509`，6/6 `403 FEATURE_DISABLED`，业务表零写入；见 [`ap-1-real-sso-evidence.md`](../../ap-1-real-sso-evidence.md)。
- 若 `result=FAIL`，保留原文件，不要修改或覆盖；按 [runbook](../../ap1-real-sso-probe-runbook.md) §7/§9 处置。
