# AC7 生产负向窗口卡（2026-12-15 16:00–17:00 CST）

- 窗口：**AC7-20261215-01**
- 执行：刘国良（Ops + admin 会话）
- QA：黄国庆；SEC：观察；Owner：放行
- 目标：AC7-08/09 生产负向；只读/负向，不部署
- 边界：不切 `AUTHZ_PEP_MODE`、不开 `MARKET_*`、不改 policy/DB 配置、不伪造证据

## 0. Owner 已定
| 项 | 决定 |
|---|---|
| PN-09 human JWT | **接受 BLOCKED**（禁止生产用户凭据） |
| PN-11 撤销 | 刘国良/治理面 admin 执行 |
| PN-12 错 tenant | **无第二租户节点 → BLOCKED** |
| node.win.1 测试证书 | **授权本机只读使用**，私钥不出机 |
| 窗口 | **12-15 16:00–17:00** |

## 1. 开窗前置（S0，缺一 NO-GO）
1. `healthz=200`、`restart=0`、migrations 70
2. `RUNTIME_IDENTITY_MODE=enforce`；`AUTHZ_PEP_MODE` unset；`MARKET_*` unset
3. node.win.1 在线、新证书 `E0:57:…:54:CA`、epoch=2、nodes 4/min
4. harness：`deploy/ac7-production-negative-probe.mjs` sha 记录；`--dry-run` READY
5. **人类 admin 会话：刘国良（00002018，admin/tenant-a）本人登录企业微信 SSO 提供**；不可用 → S0 NO-GO
6. 测试证书：`C:\eaagp\secrets\node.win.1.pem/.key` + `server-ca.pem`，权限 600
7. token 文件 ACL 600，不写日志；证据目录 700
8. 双人/QA/SEC 在线

## 2. 测试 RIT 签发（治理面 admin）
| token | 要求 |
|---|---|
| `gateway` | aud=gateway，TTL 300 |
| `gatewayNarrowScope` | scope=mkt.session.read，TTL 300 |
| `resolveAudience` | aud=resolve，TTL 300 |
| `expiredGateway` | TTL 2，签发后等 ≥90s |
| `revokedGateway` | TTL 900，用于 PN-11 |
| `crossTenant` | **BLOCKED**（无第二租户节点） |

- 只走 `POST /api/v1/runtime/identity/token`
- 不落库、不打印 token；文件 600
- 记录 jti/exp/aud/scope（不含 token）

## 3. 执行
```powershell
node C:\eaagp\ac7-production-negative-probe.mjs --dry-run
node C:\eaagp\ac7-production-negative-probe.mjs `
  --base https://eaagp.lcetron.com:4433 `
  --cert C:\eaagp\secrets\node.win.1.pem `
  --key C:\eaagp\secrets\node.win.1.key `
  --ca C:\eaagp\secrets\server-ca.pem `
  --tokens C:\eaagp\tmp\ac7-tokens.json `
  --expect-mode enforce
```
- 仅负向/只读；默认遇 2xx 立即 STOP
- 结果 MATCH/FAIL/BLOCKED/STOP；503 fail-closed 不算 PASS

## 4. 用例
| # | 用例 | 期望 |
|---|---|---|
| PN-01 | 无凭据 | 401 |
| PN-02/03 | mTLS-only 心跳/gateway | 401 `RUNTIME_IDENTITY_REQUIRED` |
| PN-04 | 纯 Bearer 错 audience | 401 `AUDIENCE_MISMATCH` |
| PN-05 | mTLS+resolve token 打 gateway | 401 |
| PN-06/07 | 错 scope | 403 `SCOPE_DENIED` |
| PN-08 | 非 RIT Bearer | 401 |
| PN-09 | human JWT | **BLOCKED（Owner 接受）** |
| PN-10 | 过期 RIT | 401 `EXPIRED` |
| PN-11 | 撤销 RIT | 401 `REVOKED` |
| PN-12 | 错 tenant | **BLOCKED（无第二租户）** |
| NA-01 | B-1 路由 mTLS-only | **N/A_DESIGN，不写 PASS** |

## 5. 撤销与审计
- Ops 用 admin 会话 `POST /api/v1/runtime/identity/revoke`（jti）
- 记录 `runtime.identity.revoke`/`RUNTIME_IDENTITY_TOKEN_REVOKED` 审计
- **禁止 SQL 改 epoch**
- 结束后撤销所有测试 token

## 6. 停止条件
- 负向返回 2xx（STOP）
- 503 fail-closed（不算 PASS）
- admin 会话不可用
- 审计缺失/requestId 无法关联
- 心跳断档 >5min、5xx 激增、非目标节点受影响
→ 立即停、保留证据、Owner 决策

## 7. 证据
- harness JSON、HTTP/error/requestId、token jti/exp（无 token）
- DB 只读审计/决策
- 双人/QA/SEC 签署
- 明确 **AC7-09 B-1 路由 N/A**；PN-09/PN-12 BLOCKED
- 不构成准入

## 8. 未决
- 若 admin 会话无法提供 → 窗口 NO-GO
- PN-11 撤销审计需 admin 会话
- 事后补 `docs/ops/README.md` 索引
