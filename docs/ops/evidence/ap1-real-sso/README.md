# AP-1 真实 SSO 探针证据目录

本目录存放 [`deploy/ap1-real-sso-probe.ps1`](../../../../deploy/ap1-real-sso-probe.ps1) 生成的脱敏证据。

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
- 只有真实 SSO 生成的 `PASS` 证据才能把 AP-1 的“A（真人 SSO）”从 `NOT RUN` 改为 `PASS`；本地 mock / 测试 JWT 不算。
- 若 `result=FAIL`，保留原文件，不要修改或覆盖；按 [runbook](../../ap1-real-sso-probe-runbook.md) §7/§9 处置。
