# P1-6 Market Application / Subscription UI 说明

- 状态：**P1-6 最小 UI 说明**（console 内两页；复用既有组件与样式，不引入新框架）
- 日期：2026-11-25
- 代码：`console/src/components/platform/MarketLifecyclePages.tsx`（`MarketApplyPage` / `MySubscriptionsPage`）
- 接线：`console/src/components/platform/PlatformPage.tsx`（`market-apply` / `my-subscriptions`）、`console/src/App.tsx`（二级导航）、`console/src/types/platform.ts`
- API：[`../api/p1-6-market-application-subscription.md`](../api/p1-6-market-application-subscription.md)
- 截图：**NOT RUN**（本机无浏览器截图工具；见 §5 的替代证据与复现方式）

> 设计原则（与 console 既有页面一致）：**只读真实治理 API**，没有后端能力的动作不展示；不引入演示数据；
> 每页顶部明确该对象的权责边界（申请/订阅都不授予能力）。

## 1. 入口与信息架构

```text
岗位与发布（TASK, ROLE & RELEASE）
├─ 发布审批
├─ UsageGrant 使用权         （P0 既有）
├─ 能力申请                  ← 新增（market-apply）
└─ 我的订阅                  ← 新增（my-subscriptions）
```

- `App.tsx`：`navGroups.roles.items` 追加两项，图标 `Send` / `Repeat`（lucide-react，与既有图标库一致）。
- `PlatformPage.tsx`：`case 'market-apply' → <MarketApplyPage/>`、`case 'my-subscriptions' → <MySubscriptionsPage/>`。
- `types/platform.ts`：`PlatformView` 追加 `'market-apply' | 'my-subscriptions'`。

## 2. 能力申请页（`MarketApplyPage`）

### 2.1 结构

```text
页面标题（MARKET APPLICATION / P1-6）
指标条：我的申请 / 草稿 / 待审批 / 已批准+已转订阅 / 终态
筛选条：说明文案 + 刷新
[新建申请] 展开 => 创建表单
左：申请列表（applicationId · effectiveStatus · purpose · listing@rev · tenant）
右：详情
  ├ 申请主体（orgPositionIds、applicantDigest、requestedBy、authorizationBearing=否）
  ├ revision 固定（listingId / revisionNo / revisionDigest）
  ├ 申请能力四维（skills/tools/contexts/dataScopes）+ capabilityDigest
  ├ 关联证据（grantId / grant.status / approvalId / approval.status / subscriptionId / expiresAt）
  └ 状态命令（提交审批 / 撤回申请）
```

### 2.2 状态与动作矩阵（`applicationCommands`，纯函数，单测覆盖）

| effectiveStatus | 可见命令 |
|---|---|
| `DRAFT` | 提交审批、撤回 |
| `SUBMITTED` | 撤回 |
| `APPROVED` / `CONVERTED` | 无（提示去 UsageGrant 页撤销） |
| `WITHDRAWN` / `REJECTED` / `EXPIRED` | 无（终态说明） |

### 2.3 交互规则

- 创建：`POST /api/v1/market/applications`，`Idempotency-Key` 由 `newIdempotencyKey('appl')` 生成并展示，创建后自动换新 key；
- 提交：`POST .../{id}/submit`，每次命令**新 key**（K2），成功后提示 `grantId` + `approvalId`；
- 撤回：必填理由（写审计），`POST .../{id}/withdraw`；
- 错误：`ApiError.code` 与 `details` 原样展示（如 `409 APPLICATION_CAPABILITY_INVALID` 的 `drifted` 明细），不吞错、不伪造成功；
- Listing 目录「按需读取」（`GET /api/v1/market/listings?limit=100`）：无 `mkt.catalog.read` 时只提示不可用，用户仍可手填 `listingId`/`revisionNo`（合法性由治理面判定）。

## 3. 我的订阅页（`MySubscriptionsPage`）

### 3.1 结构

```text
页面标题（MY SUBSCRIPTIONS / P1-6）
指标条：本页订阅 / ACTIVE / SUSPENDED / EXPIRED / 已终止(CANCELLED+REVOKED)
筛选条：状态下拉（ALL/ACTIVE/PENDING/SUSPENDED/EXPIRED/CANCELLED/REVOKED）+ 说明 + 刷新
左：订阅列表（subscriptionId · effectiveStatus · grantId · listing@rev · tenant）
右：详情
  ├ 能力权威：UsageGrant（grantId / status / effectiveStatus / capabilitiesBearing=否）
  ├ 主体与固定版本（orgPositionIds / subjectDigest / listing / revision / applicationId）
  └ 状态命令（取消订阅，需理由）或终态说明
```

### 3.2 终止证据展示

| 状态 | 展示 |
|---|---|
| `REVOKED` | 「已撤销（源 Grant 撤销）：时间 / 原因」；不提供取消按钮 |
| `CANCELLED` | 「已取消：时间 / 理由」 |
| `SUSPENDED` | 「已暂停：时间 / 理由」 |
| `EXPIRED` | 指标条与 `effectiveStatus` 标红（读路径派生，无需扫描器） |

- 无 `mkt.grant.manage` 时点击「取消订阅」会得到 403 并原样提示（页面不隐藏按钮导致"假权限"，而是展示真实拒绝）；
  暂停/恢复按契约 §6 由管理员在治理面执行，UI 只读展示（避免把管理员动作暴露成自助动作）。

## 4. 复用与样式

| 复用项 | 来源 |
|---|---|
| 标题 / 指标 / 状态标签 | `PlatformCommon.tsx`（`PageHeading` / `Metrics` / `StatusTag`） |
| 加载 / 错误 / 空状态 / 证据字段 | `PlatformStates.tsx`（`LoadingBlock` / `ErrorBlock` / `EmptyBlock` / `Field` / `FieldGrid`） |
| 幂等键、digest 截断、时间、清单解析、列表分隔 | `market-utils.ts`（`newIdempotencyKey` / `shortDigest` / `formatDateTime` / `capabilityManifestRefs` / `splitList`） |
| 数据获取 | `hooks.ts::useFetch`；写请求 `api.ts::post`（统一错误包络） |
| 布局类名 | `App.css` 既有：`platform-page` / `metric-strip` / `filter-bar` / `task-workspace` / `task-list` / `task-detail` / `kv-grid` / `form-grid` / `chip-row` / `ref-chip` / `approval-panel` / `release-action-row` |

未新增 CSS 文件、未新增依赖、未改构建配置。

## 5. 测试与证据

| 项 | 命令 | 结果 |
|---|---|---|
| UI 单测（vitest + jsdom，mock 网络边界） | `console> node node_modules/vitest/vitest.mjs run src/components/platform/__tests__/market-lifecycle.test.tsx` | 6/6 pass（申请列表渲染、空状态、错误块、纯函数命令矩阵、订阅详情、REVOKED 证据与无取消按钮） |
| 前端构建 | `console> node scripts/build.mjs` | 见交付报告（回归项） |
| 真机/浏览器截图 | — | **NOT RUN**（无 Playwright/Puppeteer；不伪造截图） |

替代证据（可复现）：上述 vitest 用例渲染真实组件树，断言了标题、指标、`appl./sub.` id、`authorizationBearing=否`、
`capabilitiesBearing=否（能力只看 Grant）`、`已撤销（源 Grant 撤销）` 与命令按钮的有无。

如需人工截图复现：

```powershell
# 1) 治理面（需要真实 DB）
cd governance; $env:AUTH_DISABLED='true'; node --import tsx src/index.ts
# 2) 控制台
cd console; node node_modules/vite/bin/vite.js        # http://127.0.0.1:5173
# 3) 导航：岗位与发布 → 能力申请 / 我的订阅
```
