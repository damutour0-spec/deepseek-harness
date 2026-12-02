# 四眼验收 E1：三人身份截图（2026-12-02）

- 用途：`docs/ops/four-eye-real-acceptance-card.md` §7 **E1**（三人 `/auth/me` 身份）的**截图**部分，供
  2026-12-02 真实四眼验收（Listing + Grant，`tenant-a`）作验收证据。
- 入库：2026-12-02，由 EAAGP 执行 Agent（T-E）从聊天附件对象库**逐字节复制**；未裁剪、未重编码、未修图。
- 来源目录：`C:\Users\刘国良\.dsh\attachments\v1\objects\`（对象文件名即该文件 sha256；本包文件名按账号命名）。
- 页面：企业资产与治理控制面 v3.1 →「岗位与发布」→「SEC 双票审批」（`SEC FOUR-EYES / APPROVALS`），
  页头标注「真实 API·未接入功能禁用」。
- 关联：[`four-eye-real-acceptance-evidence.md`](../../ops/four-eye-real-acceptance-evidence.md)、
  [`four-eye-real-acceptance-card.md`](../../ops/four-eye-real-acceptance-card.md)、
  [`four-eye-sso-readiness.md`](../../ops/four-eye-sso-readiness.md)。

## 1. 文件与身份核对

| 文件 | sha256 | 账号 | 姓名（映射来源） | 截图中 `roles=` | 尺寸 | 附件入库时间（CST） |
|---|---|---|---|---|---|---|
| `e1-auth-me-00002018.webp` | `e530c181088089ba188c079fbfb4d42b60771d0ea1580183a96e2d9bf49baed1` | `00002018` | 刘国良 | `admin, mkt-grant-approver` | 1909×892 | 2026-12-02 10:25:33 |
| `e1-auth-me-10043051.webp` | `f900180fcc6295874d43925ea439b3e99e088b2d7551de6c0d41ae99157810d3` | `10043051` | 郑茂 | `mkt-listing-reviewer, mkt-grant-approver` | 2020×783 | 2026-12-02 10:30:43 |
| `e1-auth-me-00001509.webp` | `e81ac1b76a79766e93bfa9cd2761e4a617a5d3bd7a623110fb160e2fcce71aaa` | `00001509` | 黄国庆 | `admin, mkt-listing-reviewer` | 1920×970 | 2026-12-02 10:30:43 |

- **姓名不是从截图读出的**：截图身份行只显示账号 ID、角色、租户，不显示姓名。姓名取自
  `users` 表与企业微信 `user/get` 只读核对（[`four-eye-account-10043051.md`](../../ops/four-eye-account-10043051.md)、
  [`four-eye-identity-00001481-2026-12-01.md`](../../ops/four-eye-identity-00001481-2026-12-01.md)）：
  `00002018=刘国良`、`00001509=黄国庆`、`10043051=郑茂`。
- 三人的账号/角色组合与 [`four-eye-sso-readiness.md`](../../ops/four-eye-sso-readiness.md) §2 的配置**逐项一致**；
  `10043051` 无 `admin`，截图中亦为 `mkt-listing-reviewer, mkt-grant-approver`（无 `admin`）。
- 三张均为 `tenant-a`。

## 2. 身份行原文（逐字转录）

1. `00002018`：
   `当前身份（只读，来自 /auth/me）： 00002018 · roles=admin, mkt-grant-approver · tenants=tenant-a · 授权与 SoD 由治理面裁决，本页只做事实展示与请求转发。`
2. `10043051`：
   `当前身份（只读，来自 /auth/me）： 10043051 · roles=mkt-listing-reviewer, mkt-grant-approver · tenants=tenant-a · 授权与 SoD 由治理面裁决，本页只做事实展示与请求转发。`
3. `00001509`：
   `当前身份（只读，来自 /auth/me）： 00001509 · roles=admin, mkt-listing-reviewer · tenants=tenant-a · 授权与 SoD 由治理面裁决，本页只做事实展示与请求转发。`

三张截图的筛选区均为「状态=PENDING（待决）/ 类型=全部类型 / 租户=tenant-a」，计数卡
「本页审批 / PENDING / APPROVED / 已终止」均为 **0**，列表区为「没有匹配的审批」。

## 3. 与任务卡 E1 的对应（不过度声明）

| E1 要求（card §7） | 本包状态 |
|---|---|
| 三张截屏，分别显示 `00002018` / `00001509` / `10043051` | **满足**（三张齐全，账号逐一对应） |
| 身份行角色与配置一致 | **满足**（逐字核对，见 §1/§2） |
| `/auth/me` JSON | **NOT IN PACK**（本次只入库截图，未取 JSON） |
| 「不同设备/会话」 | **NOT VERIFIED**（截图为页面局部，无设备/会话标识、无 URL 地址栏） |
| 截图时间 | 截图内**无系统时间戳**；唯一时间锚点为附件入库 mtime（CST，见 §1）与服务器审计/窗口记录（开窗 `10:39:17`，关窗 `11:21:28`） |

## 4. 边界（不得由此包推出的主张）

- 截图只证明「该页面、该浏览器会话的身份行显示为该账号 + 该角色 + `tenant-a`」；**不**证明投票行为、
  **不**证明审批结果、**不**证明三名真人会话互异、**不**证明截图由本人设备产生。
- 截图中**没有任何审批对象**（计数 0、列表为空），因此本包**不是** E2–E9（创建/两票/激活/审计）的证据；
  两链事实以 `four-eye-real-acceptance-evidence.md` §1–§5 的数据库/审计/API 复核为准。
- 未做取证级完整性保护（无签名、无第三方见证、无时间戳权威）；需要时按 Human 要求补强。
- 本 Agent 未参与三人登录、未代登、未签发 token、未截图。

## 5. 复算方式

```powershell
Get-FileHash .\docs\evidence\four-eye-2026-12-02\e1-auth-me-*.webp -Algorithm SHA256
```

应与 [`SHA256SUMS.txt`](./SHA256SUMS.txt) 一致；三份文件与附件对象库原文件**逐字节一致**（2026-12-02 复核，
sha256 同名核对）。注入/复制过程中未做任何图像重编码。
