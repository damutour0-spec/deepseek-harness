# 07 · 截图证据（Screenshot Evidence）— MKT 模块（返工版）

- 文档状态：DRAFT（2026-11-12 返工交付证据）
- 证据主体：[prototype-mkt.html](./prototype-mkt.html)（SHA-256 `962883bd7b269549d1a4dd6e436c736b7c793d76974fbf8bff4fe6788a9f337b`，213,808 bytes）
- 截图目录：[`screenshots/`](./screenshots/)（49 张 PNG，1440×900）
- 生成时间：2026-11-12（Asia/Shanghai）
- **证据级别：E0（设计原型渲染证据）**。不是运行系统证据，不是 API/DB/DSH 联调证据，不得用于验收「功能已实现」。

## 1. 生成方法（可复现）

环境：Windows；Google Chrome 156.0.8078.76；Chrome 原生 headless（本机无 Playwright/Puppeteer）。

```powershell
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$base   = "<工作目录>\.tasks\review\EAAGP-004-v2\pd-mkt"
$url    = "file:///E:/work/deepseek%20harness/.tasks/review/EAAGP-004-v2/pd-mkt/prototype-mkt.html?p=mkt-catalog&s=normal"
& $chrome --headless=new --disable-gpu --hide-scrollbars `
  --force-device-scale-factor=1 --window-size=1440,900 `
  --screenshot="$base\screenshots\01-mkt-catalog-normal.png" $url
```

要点：输出使用绝对路径；页面/状态/变体/角色全部由 URL 参数确定；页面无外部网络请求，结果确定。

## 2. 截图清单（49 张）

> URL 相对 `pd-mkt/`；`sha256` 为前 16 位（完整值可用 `Get-FileHash` 复算）。默认 `role=applicant`。

| # | 文件 | 页面 | 视图/状态 | 原型 URL | 字节 | SHA-256(前16) |
|---|---|---|---|---|---|---|
| 01 | `01-mkt-catalog-normal.png` | MKT-01 | 正常 | `prototype-mkt.html?p=mkt-catalog` | 138,407 | `582638b36c5cda1d` |
| 02 | `02-mkt-catalog-empty.png` | MKT-01 | 空 | `...?p=mkt-catalog&s=empty` | 64,453 | `2eb97a226b1f4c97` |
| 03 | `03-mkt-catalog-loading.png` | MKT-01 | 加载 | `...?p=mkt-catalog&s=loading` | 55,159 | `0dcfcb2b7b1bfa9c` |
| 04 | `04-mkt-catalog-denied.png` | MKT-01 | 无权限 | `...?p=mkt-catalog&s=denied` | 71,181 | `f81ecef23405b705` |
| 05 | `05-mkt-listing-normal.png` | MKT-02 | 正常（含新版本） | `...?p=mkt-listing` | 141,312 | `483b99bcc228b429` |
| 06 | `06-mkt-listing-stale.png` | MKT-02 | STALE | `...?p=mkt-listing&s=stale` | 141,438 | `0449664d4c2c2b4e` |
| 07 | `07-mkt-my-listings.png` | MKT-03 | 正常（活动+待审） | `...?p=mkt-my-listings` | 109,321 | `62c180cad9f5fe92` |
| 08 | `08-mkt-listing-editor-source.png` | MKT-04 | 步骤 1 来源 | `...?p=mkt-listing-editor&v=step1` | 101,796 | `8595adbda3d9bd67` |
| 09 | `09-mkt-listing-editor-modes.png` | MKT-04 | 步骤 3 模式/能力 | `...?p=mkt-listing-editor&v=step3` | 117,375 | `b960b57f2f023110` |
| 10 | `10-mkt-my-grants.png` | MKT-05 | 正常（effectiveState） | `...?p=mkt-my-grants` | 161,972 | `e03a403131ccddb1` |
| 11 | `11-mkt-my-grants-empty.png` | MKT-05 | 空 | `...?p=mkt-my-grants&s=empty` | 62,083 | `5e7255fa8efec0b9` |
| 12 | `12-mkt-grant-wizard-identity.png` | MKT-06 | 步骤 2 主体/岗位 | `...?p=mkt-grant-wizard&v=step2` | 99,640 | `5387da57c9c72977` |
| 13 | `13-mkt-grant-wizard-trim.png` | MKT-06 | 步骤 3 裁剪（默认 0/10） | `...?p=mkt-grant-wizard&v=step3` | 145,142 | `9dabd1cefd2ba0c0` |
| 14 | `14-mkt-grant-wizard-preview.png` | MKT-06 | 步骤 5 预览/激活预期 | `...?p=mkt-grant-wizard&v=step5` | 135,146 | `3bc8adb80792d094` |
| 15 | `15-mkt-grant-detail-waiting.png` | MKT-07 | WAITING_APPROVAL | `...?p=mkt-grant-detail&v=waiting` | 134,443 | `7cc0fedd0953e505` |
| 16 | `16-mkt-grant-detail-activation-pending.png` | MKT-07 | ACTIVATION_PENDING | `...?p=mkt-grant-detail&v=activation-pending` | 139,877 | `4fa1810a4e08ca7c` |
| 17 | `17-mkt-grant-detail-activation-failed.png` | MKT-07 | ACTIVATION_FAILED（管理员重试） | `...?p=mkt-grant-detail&v=activation-failed&role=admin` | 147,780 | `3a3d7842e3a1d77e` |
| 18 | `18-mkt-grant-detail-receipt-lost.png` | MKT-07 | RECEIPT_LOST | `...?p=mkt-grant-detail&v=receipt-lost` | 138,630 | `53e053340b749c2e` |
| 19 | `19-mkt-grant-detail-param-changed.png` | MKT-07 | PARAM_CHANGED | `...?p=mkt-grant-detail&v=param-changed` | 141,773 | `e7734f6bcaaf0197` |
| 20 | `20-mkt-grant-detail-active.png` | MKT-07 | ACTIVE（新版本提示） | `...?p=mkt-grant-detail&v=active` | 138,869 | `40a7c8af6e2e6db4` |
| 21 | `21-mkt-grant-detail-revoked.png` | MKT-07 | REVOKED（终止链） | `...?p=mkt-grant-detail&v=revoked` | 135,717 | `3563e90fe541d645` |
| 22 | `22-mkt-grant-wizard-admin.png` | MKT-06 | 管理员代申请（SoD） | `...?p=mkt-grant-wizard&v=step2&role=admin` | 107,652 | `d300a2a493cb5630` |
| 23 | `23-mkt-grant-wizard-conflict.png` | MKT-06 | 冲突（参数变化） | `...?p=mkt-grant-wizard&v=step3&s=conflict` | 146,245 | `1a6c1c2f34978a9d` |
| 24 | `24-mkt-grant-wizard-stale.png` | MKT-06 | STALE | `...?p=mkt-grant-wizard&v=step1&s=stale` | 103,175 | `754fec26289be073` |
| 25 | `25-mkt-my-subs.png` | MKT-08 | 正常（双修订） | `...?p=mkt-my-subs` | 151,795 | `6c05f4c1e8de2416` |
| 26 | `26-mkt-sub-wizard-trigger.png` | MKT-09 | 步骤 2 触发器 | `...?p=mkt-sub-wizard&v=step2` | 106,415 | `676802b376ba73c6` |
| 27 | `27-mkt-sub-wizard-config.png` | MKT-09 | 步骤 5 配额/输出/复核 | `...?p=mkt-sub-wizard&v=step5` | 106,743 | `cb7b4f3f8b3e9520` |
| 28 | `28-mkt-sub-wizard-trim.png` | MKT-09 | 步骤 6 Event 裁剪/负责人 | `...?p=mkt-sub-wizard&v=step6` | 132,330 | `aa5c7a11aee6f25e` |
| 29 | `29-mkt-sub-detail-active.png` | MKT-10 | ACTIVE（配置） | `...?p=mkt-sub-detail&v=active` | 165,083 | `a910bf503c39aa8f` |
| 30 | `30-mkt-sub-detail-auto.png` | MKT-10 | AUTO 只读调度子区 | `...?p=mkt-sub-detail&v=auto` | 131,261 | `b49ccd70a23ffa17` |
| 31 | `31-mkt-sub-detail-dual.png` | MKT-10 | E2 活动+待审修订 | `...?p=mkt-sub-detail&v=dual` | 172,770 | `c969ed962cd538c1` |
| 32 | `32-mkt-sub-detail-paused.png` | MKT-10 | PAUSED（复核照常） | `...?p=mkt-sub-detail&v=paused` | 168,486 | `c0345a7d6c29f4ac` |
| 33 | `33-mkt-sub-detail-stopped.png` | MKT-10 | STOPPED（派生：终止 · 未生效，D3） | `...?p=mkt-sub-detail&v=stopped` | 161,864 | `668bd11e707baac0` |
| 34 | `34-mkt-sub-detail-unlisted.png` | MKT-10 | E1 下架后继续运行 | `...?p=mkt-sub-detail&v=active-unlisted` | 168,713 | `6a3e28742f8148b6` |
| 35 | `35-mkt-sub-detail-activation-failed.png` | MKT-10 | ACTIVATION_FAILED（管理员重试） | `...?p=mkt-sub-detail&v=activation-failed&role=admin` | 146,103 | `01ab5b90824b96df` |
| 36 | `36-dsh-market-normal.png` | DSH-01 | 正常（资源自检通过） | `...?p=dsh-market` | 106,300 | `0dcbbd7a9cf47380` |
| 37 | `37-dsh-market-empty.png` | DSH-01 | 资源 OK 但无可见条目 | `...?p=dsh-market&s=empty` | 55,025 | `74a72788888362fb` |
| 38 | `38-dsh-gate-not-registered.png` | DSH-01 | 未注册门禁 | `...?p=dsh-market&v=not_registered` | 72,390 | `f8a00e4ceb6fc56d` |
| 39 | `39-dsh-gate-suspended.png` | DSH-01 | 暂停门禁 | `...?p=dsh-market&v=suspended` | 70,151 | `6ee9ef673579c6ee` |
| 40 | `40-dsh-gate-attestation-expired.png` | DSH-01 | 证明过期门禁 | `...?p=dsh-market&v=attestation_expired` | 68,067 | `0a3237a06f06f4fd` |
| 41 | `41-dsh-listing.png` | DSH-02 | 条目详情（未授权） | `...?p=dsh-listing` | 95,111 | `bae7dcfecc211e0e` |
| 42 | `42-dsh-grant-wizard-trim.png` | DSH-03 | 本人岗位裁剪（默认最小） | `...?p=dsh-grant-wizard&v=step2` | 65,212 | `74300d6d7a0e701b` |
| 43 | `43-dsh-requests.png` | DSH-04 | 我的申请（effectiveState） | `...?p=dsh-requests` | 88,417 | `8d050df56138bdee` |
| 44 | `44-dsh-request-detail-activation-failed.png` | DSH-05 | 申请详情（激活失败） | `...?p=dsh-request-detail&v=activation-failed` | 94,054 | `5d63022555b56011` |
| 45 | `45-dsh-agents.png` | DSH-06 | 我的岗位（S-NOENV/到期） | `...?p=dsh-agents` | 79,255 | `43caa1dc9c13572d` |
| 46 | `46-dsh-agent-detail.png` | DSH-07 | 启动前校验（E-01） | `...?p=dsh-agent-detail` | 116,802 | `8df7115db0d53fc6` |
| 47 | `47-dsh-agent-detail-noenv.png` | DSH-07 | S-NOENV（启动禁用） | `...?p=dsh-agent-detail&v=noenv` | 125,640 | `dedd86844f0b5d1c` |
| 48 | `48-dsh-agent-detail-expiring.png` | DSH-07 | 即将到期（提示不阻断） | `...?p=dsh-agent-detail&s=stale` | 123,126 | `918f019b36b9e359` |
| 49 | `49-dsh-automation.png` | DSH-08 | 自动化只读投影 | `...?p=dsh-automation` | 80,450 | `0bea6482b5aea965` |

## 3. 覆盖统计

| 维度 | 数量 |
|---|---|
| 页面 | 18（控制台 10 + DSH 8） |
| 截图 | 49 |
| 覆盖状态 | S-N/S-E/S-L/S-X(代表)/S-D/S-C/S-S/S-U(内嵌)、S-REG 四态、S-NOENV、S-TERM |
| 激活/生命周期变体 | WAITING/ACTIVATION_PENDING/ACTIVATION_FAILED/RECEIPT_LOST/PARAM_CHANGED/ACTIVE/REVOKED；订阅 ACTIVE/PAUSED/STOPPED/DUAL/UNLISTED |
| DSH 门禁 | 未注册 / 暂停 / 证明过期 / 自检不可用（可 `v=check_unavailable` 复现） |
| 分辨率 | 1440×900（`--window-size=1440,900`，DSF=1） |
| 体积 | 55,025 ～ 161,972 bytes / 张 |

## 4. NOT RUN（证据层面）

- **NOT RUN**：未连接真实治理服务/数据库/SEC 审批/FLT 资源/RUN/AUTO/DSH；截图为静态原型渲染，无真实 API 响应。
- **NOT RUN**：未执行浏览器自动化交互测试；未验证点击链路、角色切换、表单校验、并发/幂等/激活回执。
- **NOT RUN**：未做多分辨率/响应式、暗色模式、浏览器兼容性、性能与可访问性工具审计。
- **NOT RUN**：未在真实 DSH 0.2.1-rc.3 上验证资源自检/门禁/会话启动（E-01）。
- 上述需在阶段四联合校验或实施后由 Developer/QA 以 E2 证据补足；本包不据此宣称功能可用。

## 5. 证据使用边界

- 可用于：评审页面结构/视觉/交互、Design Handoff 对照、开发实现参考、QA 设计一致性检查。
- 不可用于：功能验收、性能验收、安全验收、真实业务 Demo。
- 截图与原型中的企业/岗位/审批数据均为**设计样例**（虚构演示数据），不代表真实企业数据。