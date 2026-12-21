# GAPC-P2-01 证据（本地 LAB，非生产）

环境标签：`DEPLOYMENT_ENV=lab`。未设置 `AUTH_DISABLED`。未改 P0-01..P0-04 服务端拒绝，未改迁移，未改 B 文件，未使用 `FixtureListingPage` 作为验收入口。本记录不是 M3 或准入结论。

## 启动

1. Docker Postgres 16，容器 `gapc-p2-01-pg`，库 `mfg_gapc_p2`，`127.0.0.1:55432`，用户 `mfg`。不用 embedded-postgres（Windows 中文用户名 initdb 会失败）。
2. `governance`：`node scripts/migrate-up.mjs`，applied=85，末号 `migration-v79-market-listing-authority-reconciled.sql`。
3. API：`PORT=7175`，`DATABASE_URL=postgres://mfg:mfg@127.0.0.1:55432/mfg_gapc_p2`，`DEPLOYMENT_ENV=lab`，`MARKET_LISTING_ENABLED=true`，`MARKET_GRANT_ENABLED=true`，`MARKET_APPLICATION_ENABLED=true`，`JWT_SECRET` 为本地非生产密钥。`GET /healthz` 为 `{"status":"ok"}`。
4. Console：`GOVERNANCE_API_URL=http://127.0.0.1:7175`，Vite `127.0.0.1:5173`，代理 `/api` 与 `/auth`。
5. 身份与 A 侧 release 用 SQL 写入（见下）。RolePackage、Listing 对账、四眼、发布、申请、Grant 走 HTTP。脚本：`lab.mjs`（`seed` / `drive`）、`ui-drive.mjs`。

## BLOCKED：企业微信登录

`GET http://127.0.0.1:7175/auth/wecom/login` 返回 HTTP 503，正文 `{"error":"wecom_not_configured"}`（`http-prelude.json` 的 `wecomLogin`）。这是当前代码里唯一的人类登录入口，本 LAB 没有企业微信配置，不能走浏览器 OAuth。

替代：本地脚本调用与企业微信回调相同的 `issueToken`，把 HMAC 写入 Cookie `mfg_token`。这是绕过企业微信 OAuth 的实验室合成令牌。网关只读 `mfg_token`（`global-runtime-auth.ts`、`auth.ts`），不读 `mkt_token`。不是 `AUTH_DISABLED`，也不是 `x-principal` / `x-actions`。无动作的 `u.lab.member` 仍得到 403。

账号：`u.lab.admin`（admin）、`u.lab.approver1` 与 `u.lab.approver2`（`mkt-listing-reviewer`、`mkt-grant-approver`）、`u.lab.member`（租户成员，无动作）。

## A 侧 release 的范围

`asset_version` / `ontology_spec` 按 P0-02 测试形状 SQL 插入（PUBLISHED、approval、digest）。没有走本体草稿/编译/评估/发布界面。其后的 RolePackage 钉扎、Listing `authority_reconciled`、Grant 回读都走 HTTP 与 P0 读模型。

## 对象

| 对象 | ID | 状态 |
| --- | --- | --- |
| 租户 | `tenant-lab` | SQL |
| 角色 / 包 | `role.gapc.p2` / `role.gapc.p2@1.0.0` | HTTP 200；包摘要 `sha256:3647e86f54b168a4af184ba58a6a930c35647171ce084a812da2bc1f8ef7563a` |
| Listing | `lst_0b69c047bc64497e` | `PUBLISHED`，当前 `lrev_002` |
| Revision | `lrr_986a3ecd27f54bd7` / `lrev_002` | 行状态 `SUBMITTED`，`authority_reconciled=true`，release `skill.gapc.p2@1.0.0`，摘要前缀 `sha256:d379901bc383` |
| 旧 revision | `lrr_b69e4324ac54463b` / `lrev_001` | `SUPERSEDED`，`authority_reconciled=false` |
| Listing 审批 | `apr.mxwovsro.0036eb27981e4cca` | `APPROVED`（两位审批人 HTTP decide） |
| 申请 | `appl.mxwp7xkn93c0e4d2609b` | `SUBMITTED`，岗位 `pos.lab.e`，用途 `LAB 能力申请 mxwp7ssj` |
| 申请产生的 Grant | `agr.mxwp7xv33dd2eb6bb6d0` | `PENDING_APPROVAL`，审批 `apr.mxwp7xvm.eb673defbea14e09` |
| 直接 Grant | `agr.mxwp7z6pf23b0886abd3` | `ACTIVE`，岗位 `pos.lab.c`，revision `lrev_002`，审批 `apr.mxwp7zh5.398bfea4d424474d` |

`lrev_002` 的 `release_content_digest` 与 skill release `sha256:d379901bc38391c7a4bfb38e4b44fe0de5c58c466f6a9c4006b745f97ed9767c` 前缀一致。Grant 行的 `release_id` 同为 `skill.gapc.p2@1.0.0`。

更早的界面运行还留下 `appl.mxwp0z1d599f0d09e87d` / `agr.mxwp0zb312d988630bf3`（`pos.lab.analyst`）和 `appl.mxwp64x827eb738b5eb9` / `agr.mxwp65aod51bc2e15695`（`pos.lab.b`）。这两条申请是 `SUBMITTED`，对应 Grant 是 `PENDING_APPROVAL`。正向路径以 `pos.lab.e` 与 `pos.lab.c` 为准。

## 界面与响应对照

Console 改动：`MarketLifecyclePages` 与 `UsageGrantPages` 用 `useApiResource`，把服务端 `error.code` 与 `error.message` 写成 `CODE: message`，并放在带 `data-server-code` 的 `.platform-notice` 上。短 toast 仍会消失，持久通知保留 code。

| 场景 | 界面 | 服务端 | 库 |
| --- | --- | --- | --- |
| 申请创建并提交 | `02-application-submitted.png`：`appl.mxwp7xkn93c0e4d2609b` SUBMITTED，Grant `agr.mxwp7xv33dd2eb6bb6d0` | 页面请求打到代理后的 `/api/v1/market/applications` | 两行均为 `SUBMITTED` / `PENDING_APPROVAL`，listing `lst_0b69c047bc64497e`，revision `lrev_002` |
| 申请 409 越界能力 | `03-application-409.png` toast：`APPLICATION_CAPABILITY_INVALID` | 同码来自申请创建校验（能力不是 revision 子集） | 未新增申请 |
| 申请 409 已有 Grant | `03b-application-already-granted.png` toast：`APPLICATION_ALREADY_GRANTED` | 同岗位已有 PENDING/ACTIVE Grant | `pos.lab.analyst` 仍指向 `agr.mxwp0zb312d988630bf3` |
| Grant 409 | `07-grant-409.png` toast：`GRANT_CAPABILITY_NOT_IN_REVISION` | 同码来自 Grant 创建校验 | 未用坏 skill 创建 Grant |
| Grant 创建、提交、激活 | `04` / `05` / `06-grant-activated.png`：`agr.mxwp7z6pf23b0886abd3` ACTIVE | 两位审批人走 `/api/v1/approvals/:id/decision-nonce` 与 `/decide`；页面按钮「消费审批事实并激活」 | `status=ACTIVE`，`approval_id=apr.mxwp7zh5.398bfea4d424474d` |
| 成员申请写 403 | `08-application-403.png` toast：`AUTHZ_DENIED: missing action mkt.grant.request` | `ui-evidence.json`：`POST /api/v1/market/applications` 403，正文 code 同为 `AUTHZ_DENIED`，message `missing action mkt.grant.request`，requestId `f533d019-d9d9-4272-a49a-4767b02e6ad6` | 无新申请 |
| 成员 Grant 读 403 | `09-grant-403.png` 与摘录：`AUTHZ_DENIED: missing action mkt.grant.read` | `GET /api/v1/market/agent-grants?limit=100` 403，正文 code `AUTHZ_DENIED`，requestId `892c996c-bfb6-4c03-8793-a05796e51a0b` | 无写 |

申请列表对无 read 动作的成员返回本人申请（空列表 HTTP 200），403 发生在创建。Grant 列表本身要求 `mkt.grant.read`。申请创建返回的动作名是 `mkt.grant.request`（写路径与 Grant 门同一动作），界面原样显示，没有改服务端。

UsageGrant 页面不投两票。四眼在 SEC 审批 API 上由 `u.lab.approver1` 与 `u.lab.approver2` 完成，然后界面消费审批事实并激活。Listing 发布同样是两位审批人 HTTP decide 后 `POST .../publish`（`http-prelude.json`）。

## 复核补证（同一次完整 UI 运行）

这次没有设置 `ONLY_403` 或 `ONLY_CAP`。`ui-drive.mjs` 在一次浏览器会话里走完申请提交、Grant 激活、409 和 403，并在响应结束时保存正文。写入 `ui-evidence.json` 时每条正文只保留前 4000 个字符（`slice(0, 4000)`）。申请提交的 202 被截断，前缀里仍有 `applicationId`、`status` 和 `grantId`。`network` 有 28 条，全部带这段正文，没有 `bodyError`。环境仍是 `DEPLOYMENT_ENV=lab`，非生产。本文件不称 M3 或准入通过。

正向对象（本次）：

- 申请 `appl.mxwqbpi2da5873c54274`，`POST /api/v1/market/applications` 201，正文 status `DRAFT`；`POST .../submit` 202，正文含 `applicationId` 与 `SUBMITTED`，Grant `agr.mxwqbpzqbb3d1ce485dc`。截图 `02-application-submitted.png`。
- Grant `agr.mxwqbrs357f9cb269120`，`POST /api/v1/market/agent-grants` 201 `DRAFT`；`POST .../submit` 202 `PENDING_APPROVAL`；两位审批人 `POST /decide` 均为 200；`POST .../activate` 200，正文 status `ACTIVE`。截图 `06-grant-activated.png`。

409 原文（`keyResponses`）：

- `APPLICATION_CAPABILITY_INVALID`，`POST /api/v1/market/applications` 409。截图 `03-application-409.png`，DOM `data-server-code` 同码。
- `APPLICATION_ALREADY_GRANTED`，同一路径 409。截图 `03b-application-already-granted.png`。
- `GRANT_CAPABILITY_NOT_IN_REVISION`，`POST /api/v1/market/agent-grants` 409。截图 `07-grant-409.png`。

403 原文：

- `POST /api/v1/market/applications` 403，正文 `{"error":{"code":"AUTHZ_DENIED","message":"missing action mkt.grant.request",...}}`。截图 `08-application-403.png`。
- `GET /api/v1/market/agent-grants?limit=100` 403，正文 code `AUTHZ_DENIED`，message `missing action mkt.grant.read`。截图 `09-grant-403.png`。

只读 SQL 在 `db-rows.txt`。复核点名的 `appl.mxwp7xkn93c0e4d2609b` 为 `SUBMITTED`，Grant `agr.mxwp7xv33dd2eb6bb6d0` 为 `PENDING_APPROVAL`，岗位 `pos.lab.e`，revision `lrev_002`。`agr.mxwp7z6pf23b0886abd3` 为 `ACTIVE`，岗位 `pos.lab.c`，同一 listing 与 revision。`lrr_986a3ecd27f54bd7` / `lrev_002` 的 `authority_reconciled` 为 true；`lrev_001` 为 false。审批 `apr.mxwp7zh5.398bfea4d424474d` 为 `APPROVED`，`approvals_received=2`，决策行是 `u.lab.approver1` 与 `u.lab.approver2` 的 `APPROVE`。本次新 Grant `agr.mxwqbrs357f9cb269120` 同样是 `ACTIVE`，审批 `apr.mxwqbsa1.75789e43912543cf` 为 `APPROVED` 且两票。这两条审批行的 `activation_state` 仍是 `ACTIVATION_PENDING`，`consumed` 为 false。这是现有 `activateGrant` 的常态：它只把 `market_grant.status` 更新为 `ACTIVE`，不把审批行改成 `CONSUMED`。`governance/test/market-grant.test.mjs` 第 663 行断言激活后审批仍是 `APPROVED` 且 `activationState` 为 `ACTIVATION_PENDING`，注释写明 SEC 回执尚未实现（Q-10）。四眼证据也是两票 `APPROVE` 之后 Grant 才为 `ACTIVE`。这不是本 PR 的偏差。Grant 行与界面的 `ACTIVE` 一致。未改服务端。

A 侧 release 仍是 SQL fixture。RolePackage 钉扎、Listing `authority_reconciled`、Grant 回读、申请与激活都经 HTTP，由 P0-02/P0-03/P0-04 的读模型决定。

补证后重跑：`tsc --noEmit`、`tsc -p tsconfig.test.json`、`vitest run`（25 files，290 tests）、`npm run build` 均通过。产品页面逻辑未改。

## 未跑 / 不作为验收

- 企业微信浏览器登录：BLOCKED，见上。
- `FixtureListingPage` / 「Listing 固定夹具」：保留为夹具，未用作验收入口。
- 本体发布界面、生产、`release.CONSUMABLE`：未做。
- 成员申请列表的 200 空列表不是 403；403 证据是创建与 Grant 列表。
