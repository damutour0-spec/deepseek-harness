# AC7 生产负向执行结果（2026-12-14 提前窗口）

- 执行：刘国良（node.win.1 本机）/ 测试节点 Agent；QA 黄国庆；SEC 观察
- 时间：2026-12-14 18:04–18:08 CST（原窗口 12-15 16:00 提前）
- 结论：**PARTIAL PASS**（9 MATCH + 1 N/A；PN-09/11/12 BLOCKED）
- 边界：不改生产配置；token 短 TTL 自然过期

## 结果
| 用例 | 结果 |
|---|---|
| PRE-0 healthz / PRE-1 nodes | 200 / 200；certMatchesNodeRow=true |
| PN-01 无凭据 | MATCH 401 unauthorized |
| PN-02 mTLS-only heartbeat | MATCH 401 RUNTIME_IDENTITY_REQUIRED |
| PN-03 mTLS-only gateway | MATCH 401 RUNTIME_IDENTITY_REQUIRED |
| PN-04 纯 Bearer 错受众 | MATCH 401 RUNTIME_IDENTITY_AUDIENCE_MISMATCH |
| PN-05 resolve token 打 gateway | MATCH 401 RUNTIME_IDENTITY_AUDIENCE_MISMATCH |
| PN-06 错 scope | MATCH 403 RUNTIME_IDENTITY_SCOPE_DENIED |
| PN-07 纯 Bearer 错 scope | MATCH 403 RUNTIME_IDENTITY_SCOPE_DENIED |
| PN-08 非 RIT Bearer | MATCH 401 unauthorized |
| PN-10 过期 RIT | MATCH 401 RUNTIME_IDENTITY_EXPIRED |
| NA-01 B-1 mTLS-only | **N/A_DESIGN**（200，设计接受；不写 PASS） |
| PN-09 human JWT | **BLOCKED**（策略禁止生产用户凭据） |
| PN-11 撤销 RIT | **BLOCKED**（企业微信浏览器无 Console；无 admin 撤销会话） |
| PN-12 错 tenant | **BLOCKED**（无第二租户节点） |

## Summary
```
total=10 MATCH=9 BLOCKED=0 FAIL=0 STOP=0 N/A_DESIGN=1
EXIT=0
```
> 本次运行的 10 个用例内 0 BLOCKED；PN-09/11/12 未纳入运行，单独标 BLOCKED。

## 证据
- `C:\eaagp\evidence\AC7-20261214\ac7-negative-2026-12-14T10-07-07-288Z.json`
- zip：`C:\eaagp\evidence\AC7-20261214.zip`（299,908 B）
- zip sha256：`9F302406A7AA3B91F0F703863FD0F60E64E5BE25B57862D71A77EA0451771FB7`
- 测试 token：短 TTL，写入节点 600 文件；未打印/未外发

## 偏差
- D-21：mint 初版缺 `resourceId`、resolve audience 写错；已修复并重发（sha `7bccc794…b8b2`）
- D-22：token 文件初版为嵌套结构，probe 期望扁平；已修复
- D-23：PN-10 首轮因 60s 时钟偏移 BLOCKED；等待后重跑 MATCH
- D-24：企业微信浏览器无 Console，PN-11 无法撤销；`revokedGateway` token 至 18:19 自然过期
- D-25：未指定 `--evidence-dir` 的首轮未落盘；第二轮已补

## 判定
- AC7-08：生产 token/mTLS 负向 8/8 MATCH（PN-01..08,10）
- AC7-09：B-1 路由 **N/A**；mTLS-only 双路径 401 MATCH
- AC7 整体仍 **CONDITIONAL**：PN-09/11/12 BLOCKED，需后续关闭
- 不构成生产准入

## 未决
- PN-11 撤销：需桌面浏览器登录企业微信 SSO / 另一 admin
- PN-12：需第二租户已登记节点
- PN-09：Owner 已接受 BLOCKED
- QA/SEC 具名签署
