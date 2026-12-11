# 真实四眼三人 SSO 就绪检查（T5，只读）

- 检查时间：2026-12-01 11:40–11:47 CST（`03:40–03:47Z`）
- 执行：EAAGP 执行 Agent（T5）
- 环境：治理面 `10.0.6.185`；`deploy-governance-1`、`deploy-postgres-1`（`mfg_governance`）、`deploy-caddy-1`
- Console：`https://eaagp.lcetron.com:4433`（index `4e36e6f2…`，bundle `index-DVqt9GDl.js` / `69553c19…`）
- 仓库基线：`c274b52`（`feat/eaagp001-ontology-skill`）
- 关联：[真实四眼验收任务卡](./four-eye-real-acceptance-card.md)、[旧账号 00001481 身份证据（历史）](./four-eye-identity-00001481-2026-12-01.md)、[新账号 10043051 变更证据](./four-eye-account-10043051.md)、[B-full Console 交付](./b-full-console-four-eye.md)
- 结论：**三人的 DB 身份/租户/审批角色与上游企业微信可见范围均就绪（PASS）；SSO 入口 302 正常；Console 两个新页面已在线。实际登录、`/auth/me`、四眼投票、开窗均 NOT RUN。**
- 边界：本次**未代登、未造 token、未投票、未创建审批、未改代码/配置/数据库**；登录可用性探针会写入 `oauth_login_state` 一次性散列行（10 分钟过期，见 §2.3）。

> **2026-12-02 账号改派（覆盖本文件中的旧账号引用）**：Human 授权第三审批人由
> `00001481`（曾宇，**旧账号**）改为 `10043051`（郑茂）。DB 变更与上游只读核对见
> [`four-eye-account-10043051.md`](./four-eye-account-10043051.md)：`10043051` 为 `tenant-a` default +
> `mkt-listing-reviewer`/`mkt-grant-approver`（无 admin）；`00001481` 已置 `left` 并撤销两个审批角色。
> **§2/§2.1/§2.3/§6.1/§6.3/§7/§11/§12 已按新账号更新；§3/§4/§10 是 2026-12-01 的历史证据（含 `00001481` 当时的 active 状态），保留不改写。**

## 0. 一句话结论

三人的“可进入四眼审批”前置条件已满足：`users.status=active`、`user_tenants(tenant-a, is_default=true)`、
`role_assignment` 与任务卡矩阵逐项一致；企微应用可见范围覆盖三人的部门；`/auth/wecom/login` 返回 302 且
参数正确。**但这不等于已登录**：真实 SSO 必须由三人各自在企业微信客户端内完成，`/auth/me` 尚未在真实会话验证；
且 Console 的“路由”是视图状态而非 URL，直接打开 `/sec-approvals` / `/fixture-listing` 不会进入对应页面。

## 1. 核验范围与只读声明

### 1.1 本次做了什么（全部只读）

| # | 检查 | 方式 |
|---|---|---|
| 1 | 三人 `users.status` | `psql` 只读查询 |
| 2 | `user_tenants`（tenant-a、is_default） | `psql` 只读查询 |
| 3 | `role_assignment`（reviewer/approver）与角色映射 | `psql` + `governance/src/sec-approval-kinds.ts` 只读核对 |
| 4 | 异常项（跨租户角色、重复默认租户、admin 越权、异常 active 用户） | `psql` 只读查询 |
| 5 | 企微 `redirect_domain`、应用范围、可见部门、三人上游状态 | 容器既有凭据调用 `agent/get`、`user/get`、`department/list`（不打印 secret/token） |
| 6 | `/auth/wecom/login` 可用性 | `curl`（不跟随、不带 code） |
| 7 | `/auth/wecom/callback` 缺参错误 | `curl` |
| 8 | Console `/`、`/sec-approvals`、`/fixture-listing` HTTP 状态与未登录行为 | `curl` + 无痕 headless Chrome（CDP，无 Cookie） |
| 9 | 窗口前置基线（`.env.prod`、gate、image、healthz） | 只读命令 |

### 1.2 本次明确没做

- 没有以 `00002018` / `00001509` / `00001481` 任何人的身份登录，没有调用 `/auth/wecom/callback` 换 code，
  没有签发或读取 `mfg_token`，没有把任何 Cookie/state/nonce 写入文档或日志。
- 没有创建/审批/投票/发布/激活；没有调用 `decision-nonce` / `decide`。
- 没有修改 `.env.prod`、没有开 `MARKET_*`、没有重启容器、没有改数据库表结构或业务行。
- 没有改代码；本文件是唯一新增内容。

### 1.3 探针对 DB 的唯一副作用（如实记录）

`GET /auth/wecom/login` 每次会 `INSERT oauth_login_state`（state/nonce 的 SHA-256 散列，10 分钟过期）。
检查期间该表累计 **8 行**（含 `03:34:57Z` 一条早于本会话的行），**consumed=0**，最晚 `expires_at=03:55:14Z`；
没有 `mfg_token` 被签发、没有任何 state 被消费，说明**没有任何登录回调被完成**；`users` 行数仍为 3。
这些行会自然过期，无需清理。

## 2. 三人就绪总表

| 用户 | 姓名 | DB `users.status` | `user_tenants` | `role_assignment`（tenant-a） | 企微 `status/enable` | 部门链（→ 根） | 在应用范围 | 验收角色 |
|---|---|---|---|---|---|---|---|---|
| `00002018` | 刘国良 | active | tenant-a，default | `admin`、`mkt-grant-approver` | 1 / 1 | `766 → 7 → 192 → 1` | 是（192/1） | Listing 申请人；Grant 审批人 1 |
| `00001509` | 黄国庆 | active | tenant-a，default | `admin`、`mkt-listing-reviewer` | 1 / 1 | `778 → 777 → 766 → 7 → 192 → 1` | 是（192/1） | Listing 审批人 1；Grant 申请人 |
| `10043051` | 郑茂 | active | tenant-a，default | `mkt-listing-reviewer`、`mkt-grant-approver`（**无 admin**） | 1 / 1 | `778 → 777 → 766 → 7 → 192 → 1` | 是（192/1） | Listing 审批人 2；Grant 审批人 2 |

**结论：三人“身份 + 租户 + 角色 + 上游可见性”全部就绪。**

> 2026-12-02：上表第三行已由旧账号 `00001481`（曾宇/3515）更新为 `10043051`（郑茂/778）；
> `00001481` 现为 `status=left`、无审批角色（历史证据见 §3、§4 与
> [`four-eye-account-10043051.md`](./four-eye-account-10043051.md)）。

### 2.1 一个必须知道的结构性依赖

`10043051` 在两条链中都是**不可替代的第二票**：

- Listing：申请人是 `00002018`；`00001509` 可投第 1 票，第 2 票只能由 `10043051` 投
  （`00002018` 虽是 admin，但申请人自批被 SoD 拒绝）。
- Grant：申请人是 `00001509`；`00002018` 可投第 1 票，第 2 票只能由 `10043051` 投
  （`00001509` 是申请人，不能自批）。

因此 **`10043051` 首次登录失败 = 两条四眼链都无法完成**。窗口前必须先确认郑茂能登录并看到两个审批角色。

### 2.2 角色映射依据（只读核对源码）

`governance/src/sec-approval-kinds.ts`：

```ts
export const SEC_APPROVAL_ADMIN_ROLES = ['admin'];
export const SEC_APPROVAL_APPROVER_ROLES = {
  grant: 'mkt-grant-approver',
  listing: 'mkt-listing-reviewer',
} as const;
```

即：`mkt-listing-reviewer` 可审 `market-listing-review`，`mkt-grant-approver` 可审 `market-agent-grant`，
`admin` 也可审；SoD 与租户校验对 admin 同样生效。

### 2.3 `/auth/me` 期望值（未登录，NOT RUN）

| 用户 | 期望 `userId` | 期望 `roles`（顺序不计） | 期望 `tenantIds` | `defaultTenantId` |
|---|---|---|---|---|
| `00002018` | `00002018` | `admin`、`mkt-grant-approver` | `["tenant-a"]` | `tenant-a` |
| `00001509` | `00001509` | `admin`、`mkt-listing-reviewer` | `["tenant-a"]` | `tenant-a` |
| `10043051` | `10043051` | `mkt-grant-approver`、`mkt-listing-reviewer`（无 admin） | `["tenant-a"]` | `tenant-a` |

> 首次登录后必须逐人核对上表；若 `roles` 为空或 `tenantIds` 不含 tenant-a，停止，不要用 SQL 临时放宽。

## 3. DB 只读核验明细（2026-12-01T03:40:46Z / 11:40:46 CST）

> **历史证据（2026-12-01）**：以下 §3 与 §4 是改派前的快照，`00001481` 当时为 active + 两个审批角色；
> 它现为**旧账号**（`left`、无角色）。当前权威状态见 §2 与 [`four-eye-account-10043051.md`](./four-eye-account-10043051.md)。

### 3.1 `users`（全表仅 3 人，全部 active）

```text
    id    |  name  | dept | status |           synced_at
----------+--------+------+--------+-------------------------------
 00001481 | 曾宇   | 3515 | active | 2026-12-01 02:42:59.567554+00
 00001509 | 黄国庆 |      | active | 2026-11-18 06:11:27.624876+00
 00002018 | 刘国良 |      | active | 2026-11-30 01:33:30.967523+00
```

### 3.2 `tenants`

```text
    id    |   code   |      name      | status
----------+----------+----------------+--------
 default  | default  | Default Tenant | active
 tenant-a | tenant-a | 试点租户       | active
```

### 3.3 `user_tenants`

```text
 user_id  | tenant_id | is_default |          created_at
----------+-----------+------------+-------------------------------
 00001481 | tenant-a  | t          | 2026-12-01 02:42:59.567554+00
 00001509 | tenant-a  | t          | 2026-11-18 06:11:27.631127+00
 00002018 | tenant-a  | t          | 2026-11-18 06:11:27.631127+00
```

### 3.4 `role_assignment`

```text
 user_id  |         role         | tenant_id
----------+----------------------+-----------
 00001481 | mkt-grant-approver   | tenant-a
 00001481 | mkt-listing-reviewer | tenant-a
 00001509 | admin                | tenant-a
 00001509 | mkt-listing-reviewer | tenant-a
 00002018 | admin                | tenant-a
 00002018 | mkt-grant-approver   | tenant-a
```

### 3.5 认证钩子同口径投影（默认租户 + 该租户角色）

```text
 user_id  | tenant_id | is_default |                  roles
----------+-----------+------------+-----------------------------------------
 00001481 | tenant-a  | t          | mkt-grant-approver,mkt-listing-reviewer
 00001509 | tenant-a  | t          | admin,mkt-listing-reviewer
 00002018 | tenant-a  | t          | admin,mkt-grant-approver
```

### 3.6 异常核对

| 检查 | 结果 | 判定 |
|---|---|---|
| 三人 `status` 是否全部 active | 3/3 active | PASS |
| 每人 `is_default` 是否恰好 1 个 | 1/1/1 | PASS |
| 是否存在非 tenant-a 的角色行 | 0 行 | PASS |
| `00001481` 是否被误授 `admin` | 0 行 | PASS |
| `00001481` 是否已有投票 | `approval_decisions` 0 行 | PASS |
| 是否存在多余 active 用户 | 全表 3 人，无 | PASS |
| `users.dept` 为空（`00002018`/`00001509`） | 上游 `user/get` 有部门（766/778） | 非阻断注记：认证钩子不使用 `users.dept`；不影响 SSO/角色 |
| 是否存在未消费的遗留审批 | `apr.mx41brqz…` PENDING 1/2 | **需窗口前处置/规避，见 §6.3** |

## 4. 企业微信 SSO 只读核对（2026-12-01T03:42:30Z / 11:42:30 CST）

### 4.1 容器环境（只读，密钥不回显）

```text
WECOM_CORP_ID=ww9596cd564f80c691
WECOM_CORP_SECRET=SET(len=43)
WECOM_AGENT_ID=1000149
AUTH_REDIRECT_URI=https://eaagp.lcetron.com:4433/auth/wecom/callback
AUTH_COOKIE_SECURE=true
AUTH_DISABLED=false
JWT_SECRET=SET(len=64)
```

### 4.2 应用配置 `agent/get`（应用 1000149）

```json
{"errcode":0,"errmsg":"ok","agentid":1000149,"name":"EAAGP",
 "description":"EAAGP",
 "allow_userinfos":{"user":[]},
 "allow_partys":{"partyid":[1,192,3578]},
 "close":0,
 "redirect_domain":"eaagp.lcetron.com:4433"}
```

- **可见部门**：`[1, 192, 3578]`；**个人白名单为空**（仅按部门授权）。
- **应用状态**：`close=0`（未停用）。
- **`redirect_domain`**：`eaagp.lcetron.com:4433`，与 `AUTH_REDIRECT_URI` 的主机:端口一致。
- `agentid=1000149` 与容器 `WECOM_AGENT_ID` 一致。

### 4.3 三人上游账号 `user/get`

> 以下 JSON 是 2026-12-01 历史结果（`00001481` 为旧账号）。2026-12-02 复查：`10043051` = `郑茂`、
> `status=1`、`department=[778]`（见新文档 §6）；`00001481` 上游仍 active，但 DB 已停用。

```json
{"errcode":0,"errmsg":"ok","userid":"00002018","name":"刘国良","status":1,"department":[766],"isleader":0,"enable":1}
{"errcode":0,"errmsg":"ok","userid":"00001509","name":"黄国庆","status":1,"department":[778],"isleader":0,"enable":1}
{"errcode":0,"errmsg":"ok","userid":"00001481","name":"曾宇","status":1,"department":[3515],"isleader":0,"enable":1}
```

`status=1` 表示已激活；`enable=1` 表示账号启用。

### 4.4 部门链与可见性判定（`department/list` 共 1860 个部门）

```text
00002018: 766 → 7 → 192 → 1
00001509: 778 → 777 → 766 → 7 → 192 → 1
00001481: 3515 → 777 → 766 → 7 → 192 → 1
```

三人的部门链都命中应用可见部门 `192`（以及根 `1`），因此**三人都在应用可见范围内**；
`00001481` 的 `3515` 不是直接授权部门，但作为 `192` 的子部门被覆盖。

> 2026-12-02 复查（新账号）：`10043051` 的部门链为 `778 → 777 → 766 → 7 → 192 → 1`，同样命中 `192`，在可见范围内。

### 4.5 `/auth/wecom/login` 可用性（未跟随、未换 code）

```text
GET https://eaagp.lcetron.com:4433/auth/wecom/login
→ HTTP 302
Location: https://open.weixin.qq.com/connect/oauth2/authorize
          ?appid=ww9596cd564f80c691
          &redirect_uri=https%3A%2F%2Feaagp.lcetron.com%3A4433%2Fauth%2Fwecom%2Fcallback
          &response_type=code&scope=snsapi_base&state=<redacted>#wechat_redirect
Set-Cookie: mfg_oauth_nonce=<redacted>; HttpOnly; SameSite=Lax;
            Path=/auth/wecom/callback; Max-Age=600; Secure
```

- `appid` = `WECOM_CORP_ID`；`redirect_uri` = `AUTH_REDIRECT_URI`；`scope=snsapi_base`（静默授权）。
- 回调缺少 `code/state`：`GET /auth/wecom/callback` → **400 `{"error":"missing_code_or_state"}`**（符合预期）。

### 4.6 一个关键事实：必须在企业微信客户端内打开

直接用普通桌面浏览器打开上述 OAuth 地址，会落到企业微信提示页（GBK 解码后）：

```text
抱歉，出错了 --> 请在企业微信客户端打开链接 (jmGQDA078416-0)
```

因此登录步骤必须写明：**在手机/桌面企业微信客户端内打开 Console 链接**（工作台入口或聊天链接），
不要用普通 Chrome/Edge 直接访问后期待登录成功。

### 4.7 `redirect` 参数不被登录入口透传（回跳固定 `/`）

`console/src/api.ts` 在 401 时跳 `/auth/wecom/login?redirect=<当前路径>`，但：

- `governance/src/auth.ts` 的 `/auth/wecom/login` **不读取也不拼接** `redirect`（Location 中没有该参数）；
- 只有 `/auth/wecom/callback` 读取回调 URL 上的 `redirect` 查询参数（第 91 行），而 `AUTH_REDIRECT_URI`
  是固定的 `/auth/wecom/callback`，不带 `redirect`。

实测 `GET /auth/wecom/login?redirect=%2Fsec-approvals` 的 Location 与不带参数时完全同构（无 redirect）。
**结论：无论从哪个页面触发登录，SSO 成功后都会回到 `/`（总览），不会回到原页面。** 登录后需手动导航。

## 5. Console 页面/路由与未登录行为（2026-12-01T03:41–03:44Z）

### 5.1 HTTP 状态

| 路径 | HTTP | Content-Type | 响应体 | 说明 |
|---|---|---|---|---|
| `/` | **200** | `text/html` | 491 B，`index.html` sha256 `4e36e6f2…` | 正常入口 |
| `/sec-approvals` | **200** | `text/html` | 同上，逐字节相同 | Caddy `try_files {path} /index.html` 的 SPA 回退 |
| `/fixture-listing` | **200** | `text/html` | 同上，逐字节相同 | 同上 |

`/`、`/sec-approvals`、`/fixture-listing` 返回的是**同一个 SPA 外壳**；`index.html` 引用
`assets/index-DVqt9GDl.js`（sha256 `69553c19…`，1,241,146 B），bundle 内标记齐全：

```text
/api/v1/approvals=1  decision-nonce=1  distinctApprovers=1
TEST_FIXTURE_FOUR_EYE_20261201=1  fixture-listing=2  sec-approvals=2
```

### 5.2 “路由”实际是视图状态，不是 URL

`console/src/App.tsx` 用 `useState<PlatformView>('overview')` 切换视图，**不解析 URL**；`vite base:'./'`，
没有前端路由库。两个页面是视图 id：`sec-approvals`、`fixture-listing`，入口在
`任务、岗位与发布 → SEC 双票审批 / Listing 固定夹具`。

无痕 headless Chrome（无 Cookie、无扩展）实测：

| 场景 | 结果 |
|---|---|
| 直接打开 `/` | 停在 `/`，渲染总览（`data-current-view=overview`），**不跳 SSO** |
| 直接打开 `/sec-approvals` | URL 仍是 `/sec-approvals`，但渲染的仍是**总览**（`overview`），**不跳 SSO** |
| 直接打开 `/fixture-listing` | URL 仍是 `/fixture-listing`，渲染的仍是**总览**，**不跳 SSO** |
| 点击“任务、岗位与发布 → SEC 双票审批” | 页面挂载即请求 `/auth/me` → **401** → 跳 `/auth/wecom/login` → **302** → `open.weixin.qq.com/...`（最终 URL 为企微 OAuth 页） |
| 点击“任务、岗位与发布 → Listing 固定夹具” | 页面仅展示夹具常量与按钮，**不发请求、不跳 SSO**（`data-current-view=fixture-listing`） |
| 在固定夹具页点击“创建夹具 Listing” | 请求 `POST /api/v1/market/listings` → **401** → 跳 SSO（最终 URL 为企微 OAuth 页） |

### 5.3 未登录 API 状态

```text
GET /auth/me                  → 401 {"error":"unauthorized"}
GET /api/v1/approvals        → 401 {"error":"unauthorized"}
GET /api/v1/market/listings  → 401 {"error":"unauthorized"}
```

### 5.4 判定

- **“未登录应跳 SSO”只在发生受保护数据请求时成立**：SEC 双票审批页挂载即触发（PASS）；
  外壳 `/`、固定夹具页本身、以及两个直接 URL 都**不会**自动跳 SSO（PARTIAL）。
- 固定夹具页不跳 SSO **不构成数据泄露**：该页只渲染前端夹具常量，没有任何审批/Listing 数据；
  真正的写操作在点击后才 401 跳登录。
- **直接 URL 不是可用深链**：打开 `/sec-approvals` 会看到总览，容易被误判为“页面坏了”。
  窗口操作必须走导航；如果以后要支持深链，需要另开 Console 任务（不在本卡范围）。

## 6. 登录步骤（各人设备）

### 6.1 设备与账号分工（审批人只在本人设备操作）

| 人员 | 设备 | 企业微信账号 | 登录后要确认的 `userId` | 验收角色 |
|---|---|---|---|---|
| 刘国良 | 设备 A（手机或自己的 PC 企业微信） | 本人 | `00002018` | Listing 申请人 / Grant 审批人 1 |
| 黄国庆 | 设备 B（与 A 不同的设备或浏览器 profile） | 本人 | `00001509` | Listing 审批人 1 / Grant 申请人 |
| 郑茂 | 设备 C（与前两人不同） | 本人 | `10043051` | Listing 审批人 2 / Grant 审批人 2 |

**硬性要求**：

1. 三人**不得共用**设备、浏览器 profile、Cookie 或会话；不得由他人代登。
2. 不得截屏或导出 `mfg_token` / Cookie / DevTools Application 面板；只截“当前身份”与页面事实。
3. 每步操作前先确认页面显示的是**自己的** `userId`；发现不是本人立即退出并重登。

### 6.2 通用登录步骤（每人在自己设备上执行）

1. **确认在企业微信客户端内**（手机企业微信，或桌面企业微信内置浏览器）。普通浏览器会显示
   “请在企业微信客户端打开链接”，不要在那里反复刷新。
2. 打开 Console：`https://eaagp.lcetron.com:4433`。
   - 若工作台有 EAAGP 入口，从工作台进入；
   - 若无入口，把链接发到企业微信“文件传输助手”/仅自己的会话，在客户端内点开；
   - 必须使用 **https**（`AUTH_COOKIE_SECURE=true`，http 下 Cookie 不会生效）。
3. 页面跳到企业微信 OAuth（应用名 **EAAGP**，`agentid=1000149`，`scope=snsapi_base`），
   按提示完成授权。首次登录可能有确认页。
4. 回调 `/auth/wecom/callback` 成功后回到 **`/`（总览）**；此时应看到 Console 正常加载，**不应**再出现 401 循环。
5. 点击左侧主导航 **“任务、岗位与发布”** → 二级导航 **“SEC 双票审批”**。
6. 在页面“当前身份（只读，来自 `/auth/me`）”区块核对：
   - `userId` = 上表自己的工号；
   - `roles` = §2.3 期望值；
   - `tenantIds` 含 `tenant-a`，`defaultTenantId=tenant-a`。
7. **截屏**：页面 + 当前身份块 + 系统时间（同一屏）。每人的截图只保存在自己的证据目录，
   由窗口负责人统一收集；不要通过群聊发送含会话信息的截图。
8. 三人分别在**自己的**页面上确认“当前身份”互不相同后，才允许进入四眼业务动作。

### 6.3 `10043051` 首登注意

- DB 中已有 `10043051`，首次登录回调只会 `INSERT ... ON CONFLICT DO UPDATE SET synced_at=now()`，
  **不会改 name/status**；角色来自 `role_assignment`，不会因登录改变。
- 若首登后 `roles` 为空：检查 `user_tenants.is_default` 是否仍为 tenant-a（见 §3.5），
  不要直接 SQL 改角色；先查默认租户与同步。
- 若登录后仍停在总览：这是正常回跳（`redirect` 不透传，见 §4.7），手动点导航即可。
- 若打开 `/sec-approvals` 看到总览：也是正常的（无 URL 路由），点导航进入。

### 6.4 登录成功后仍不做的事

- 不在本卡内创建 Listing/Grant、不投任何票、不开 gate；这些属于真实四眼窗口（另一张卡）。
- 不把“能打开页面”当作“能审批”：真正的 `canDecide` 仍由治理面按角色/tenant/SoD/payloadHash 裁决。

## 7. 窗口前置（只读基线，2026-12-01T03:45:31Z / 11:45:31 CST）

### 7.1 当前基线（与验收卡 §4.1 一致）

| 项 | 当前值 | 判定 |
|---|---|---|
| `.env.prod` sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` | 与卡基线一致 |
| `.env.prod` 行数 | 46 | 一致 |
| `MARKET_*` 行数 | 0 | 一致 |
| governance image | `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490` | 一致 |
| 容器 `restart` / `started` | 0 / `2026-12-01T01:45:32.751809914Z` | 未重启 |
| `MARKET_LISTING_ENABLED` | `UNSET` | 窗口关闭 |
| `MARKET_GRANT_ENABLED` | `UNSET` | 窗口关闭 |
| `RUNTIME_IDENTITY_MODE` | `UNSET` | 一致 |
| `AUTH_DISABLED` | `false` | 真人身份生效 |
| healthz | 200 | 一致 |
| Console `index.html` | `4e36e6f2afa4b0474e42a7abebdfeaaa9df02c02a5e0f2d0a96d38f1bd94a513` | 与 B-full 部署一致 |
| bundle | `assets/index-DVqt9GDl.js` sha256 `69553c19…` | 与 B-full 构建一致 |
| 活跃人类身份 | 3（`00002018`/`00001509`/`10043051`） | 一致 |

### 7.2 开窗前必须满足

1. 三人（尤其 `10043051`）已在各自设备完成 SSO，`/auth/me` 与 §2.3 一致，并保存截屏；
2. 两名审批人可同时在线（建议窗口 ≤60 分钟，且 `mfg_token` 有效期 1 小时，尽量登录后立即开始）；
3. 窗口负责人（Human/ops）执行开窗，普通审批人不接触服务器、不改 `.env.prod`；
4. 开窗后复核 healthz 200、两个 gate 为 `true`、`AUTH_DISABLED=false`；
5. 证据目录按验收卡 §4.2 建立；关窗恢复基线并逐字节比对。

### 7.3 遗留 PENDING 审批（必须在窗口前处置）

DB 中有一条**早于本卡**的遗留审批：

```text
approval:  apr.mx41brqz.6d4616746a5343db
type:      market-listing-review
status:    PENDING
requester: 00002018
progress:  1 / 2
decision:  00001509 / APPROVE / source=API / 2026-12-01T01:45:20.801Z
expires:   2026-12-02T01:45:20.696Z
```

风险：它会出现在“SEC 双票审批”列表里；`10043051` 是唯一还能投第二票的人，**误点会把这条旧夹具审批投成
APPROVED**，污染真实验收证据（且它不属于本次四眼）。

**2026-12-02 复查结果（已过期）**：`expires_at=2026-12-02T01:45:20.696Z`（09:45:20 CST），检查时
（09:50:19 CST）已超期 4m58s；**DB 行仍为 `PENDING`**（未跑 sweep，未改状态），但读投影按 EXPIRED 处理：
`status=PENDING` 列表只返回未超期行，`status=EXPIRED` 过滤包含它，`decide` 会返回 `409 APPROVAL_EXPIRED`。
因此它已不再出现在 PENDING 列表，窗口风险按“已过期”处理；仍不得对它投票。

处置建议（三选一，由 Human/窗口负责人决定）：

- **A（推荐）**：把真实窗口安排在 `2026-12-02T01:45:20Z` 之后（该审批按 TTL 已过期），
  或至少在窗口说明中明确“禁止对 `apr.mx41brqz…` 投票”；
- **B**：由 `10043051` 在窗口内**按 approvalId 精确核对**，只在新建的真实审批上投票，绝不点列表首行旧审批；
- **C**：不删除、不改写、不补票、不提前置为 EXPIRED（保留为历史证据；本卡未执行 sweep）。

### 7.4 窗口关闭（提醒）

无论成功/失败，按验收卡 §4.3 恢复 `.env.prod`、重建 governance、healthz 200、
`BYTE_IDENTICAL=true`、`MARKET_*`=0；已产生的审批/决策不删除。

## 8. 失败排查

| 现象 | 最可能原因 | 只读检查 | 处置 |
|---|---|---|---|
| 打开链接显示“请在企业微信客户端打开链接” | 用了普通浏览器 | 地址是否在企业微信内置浏览器打开 | 改在企业微信客户端内打开；不要在此页反复刷新 |
| 跳转后 401 循环 / 一直回登录 | Cookie 未生效（http、Secure、被清理、跨客户端） | 地址是否 https；`AUTH_COOKIE_SECURE=true`；是否在 WeCom 内置浏览器完成全程 | 用 https 重新从 `/` 发起；全程不要切换浏览器/客户端 |
| `401 oauth_browser_binding_missing` | 回调时没有 `mfg_oauth_nonce` Cookie（换了浏览器/容器） | 回调是否在同一客户端；Cookie 是否被拦截 | 从 Console 重新发起登录，不要复用旧回调 URL |
| `401 invalid_or_reused_oauth_state` | state 过期（10 分钟）/已被消费/重启过登录 | 从发起登录到回调是否超过 10 分钟 | 重新从 Console 点击进入，获取新 state |
| `400 missing_code_or_state` | 直接访问回调或链接被截断 | 回调 URL 是否带 `code`/`state` | 重新走完整登录 |
| `403 user_not_active` | `users.status` 不是 active（同步/上游停用） | `SELECT status FROM users WHERE id=…`；上游 `status` | 先查上游与同步；**不要**手工改 status 绕过 |
| `/auth/me` 返回 roles 为空 | 默认租户不是 tenant-a，或角色行缺失 | §3.5 投影；`user_tenants.is_default`；`role_assignment` | 先修默认租户/角色来源；不要 SQL 临时放宽 |
| `503 wecom_not_configured` | 容器缺少 `WECOM_CORP_ID/SECRET` 或 `AUTH_REDIRECT_URI` | 容器 env presence（不回显值） | 由窗口负责人检查 `.env.prod`/容器；不改代码 |
| 登录成功但打开 `/sec-approvals` 只有总览 | 无 URL 路由（设计如此） | `data-current-view=overview` | 点主导航“任务、岗位与发布”→“SEC 双票审批” |
| 登录后没有回到原页面 | `redirect` 参数不透传（§4.7） | 回调后地址为 `/` | 手动导航；不要重复登录 |
| 固定夹具页不跳 SSO | 页面不发请求（设计如此） | 页面是否显示夹具常量 | 属预期；点“创建夹具 Listing”才会 401 跳登录 |
| 审批页能看到审批但按钮不可用 | 后端 `capabilities.canDecide=false`、SoD、已投票、非 PENDING、payloadHash 非 MATCH | 页面“审批资格/阻塞项”；`GET /api/v1/approvals/{id}` | 按页面错误码指引处理；不要换账号代投 |
| 审批列表出现旧 `apr.mx41brqz…` | 遗留 PENDING | approvalId/requester/1-of-2 | 不投它；见 §7.3 |
| 企业微信里看不到应用 | 部门不在 `allow_partys` 或应用被停用 | `agent/get` 的 `allow_partys`/`close`；`user/get` 的部门链 | 由企微管理员调整可见范围；不要改 DB 冒充 |
| 页面提示证书错误 | 终端未信任企业 CA | 浏览器证书链 | 按企业 CA 指引安装；不要用 `--ignore-certificate-errors` 长期绕过 |

## 9. NOT RUN / 开放项

1. **三人真实 SSO 登录**：NOT RUN（无代登、无 code 兑换、无 token）。
2. **真实 `/auth/me`**：NOT RUN；§2.3 是期望值，不是实测值。
3. **真实四眼投票 / Listing / Grant 写**：NOT RUN；本次 0 个新审批、0 个新决策。
4. **开窗**：NOT RUN；两个 gate 仍 `UNSET`，`.env.prod` 未改。
5. **移动端/桌面企业微信内的实际跳转截图**：NOT RUN（本次仅无痕 headless Chrome 验证 302 与页面行为）。
6. **SSO 成功后回跳原页面**：当前实现固定回 `/`；若需要深链回跳，需另开 Console 任务。
7. **生产准入**：未改变，仍 `NOT ADMITTED`。

## 10. 证据时间线

| 时间（CST） | 时间（UTC） | 动作 | 结果 |
|---|---|---|---|
| 11:40:46 | 03:40:46 | DB 三人身份/租户/角色/异常 | PASS（§3） |
| 11:41:17 | 03:41:17 | `/auth/wecom/login`、401 API、三个页面 HTTP | 302 / 401 / 200（§4.5、§5） |
| 11:42:30 | 03:42:30 | 企微 `agent/get`、三人 `user/get`、部门链 | 应用可见、三人 active、均在范围（§4.2–4.4） |
| 11:43:56 | 03:43:56 | 无痕 Chrome：导航进 SEC / 夹具页 / 点创建 | SEC→SSO；夹具页不跳；创建→SSO（§5.2） |
| 11:45:14 | 03:45:14 | bundle 标记、回调缺参、redirect 参数 | bundle 一致；400；redirect 不透传（§4.6–4.7、§5.1） |
| 11:45:31 | 03:45:31 | 窗口前置基线 | 全部与卡一致（§7.1） |
| 11:46:42 | 03:46:42 | 最终快照 | 0 新审批/0 新决策；授权投影一致（§3.5） |

## 11. 复现命令（只读）

```bash
# 1) 三人身份/租户/角色
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -P pager=off \
  -c "SELECT id,name,dept,status,synced_at FROM users WHERE id IN ('00002018','00001509','10043051') ORDER BY id;" \
  -c "SELECT user_id,tenant_id,is_default FROM user_tenants WHERE user_id IN ('00002018','00001509','10043051') ORDER BY user_id;" \
  -c "SELECT user_id,role,tenant_id FROM role_assignment WHERE user_id IN ('00002018','00001509','10043051') ORDER BY user_id,role;"

# 2) 默认租户 × 角色投影（认证钩子同口径）
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -P pager=off \
  -c "SELECT ut.user_id,ut.tenant_id,ut.is_default,coalesce(string_agg(ra.role,',' ORDER BY ra.role),'') AS roles
        FROM user_tenants ut LEFT JOIN role_assignment ra
          ON ra.user_id=ut.user_id AND ra.tenant_id=ut.tenant_id
       WHERE ut.user_id IN ('00002018','00001509','10043051') AND ut.is_default
       GROUP BY ut.user_id,ut.tenant_id,ut.is_default ORDER BY ut.user_id;"

# 3) SSO 入口（不跟随）
curl -sk -o /dev/null -w '%{http_code}\n' https://eaagp.lcetron.com:4433/auth/wecom/login   # 302
curl -sk https://eaagp.lcetron.com:4433/auth/wecom/callback                                  # 400

# 4) 页面 HTTP（三者返回同一 index.html）
for p in / /sec-approvals /fixture-listing; do
  curl -sk -o /dev/null -w "$p %{http_code} %{size_download}\n" "https://eaagp.lcetron.com:4433$p"
done

# 5) 未登录 API
for p in /auth/me /api/v1/approvals /api/v1/market/listings; do
  curl -sk -o /dev/null -w "$p %{http_code}\n" "https://eaagp.lcetron.com:4433$p"
done

# 6) 窗口基线
cd /opt/eaagp/deploy && sha256sum .env.prod && wc -l < .env.prod && grep -c '^MARKET_' .env.prod
docker exec deploy-governance-1 printenv MARKET_LISTING_ENABLED MARKET_GRANT_ENABLED AUTH_DISABLED
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
```

> 企微 `agent/get` / `user/get` / `department/list` 用容器既有凭据在 `deploy-governance-1` 内以 Node 只读调用；
> 命令不打印 `WECOM_CORP_SECRET` / `access_token`，本文也不记录。

## 12. 给 Human 的下一步

1. **先让郑茂完成首登**（设备 C），确认 `/auth/me` 为 `10043051` + 两个审批角色；这是两条链的关键路径。
2. 刘国良、黄国庆各自在自己设备登录并截屏“当前身份”；三人确认会话互不相同。
3. 决定 §7.3 遗留 `apr.mx41brqz…` 的处置（推荐等其过期或明确“禁止投票”），再约窗口。
4. 窗口仍由 Human/ops 按验收卡开/关；审批人只做页面动作，不接触服务器。
5. 如希望 `/sec-approvals`、`/fixture-listing` 支持深链或 SSO 回跳原页面，另开 Console 任务；本次不改代码。
