# T4-MKT S1（D-17）Listing / Revision 骨架隔离复验

- 复验对象：T4-MKT S1（D-17，Listing/Revision 骨架）
- QA 角色：独立 QA（只读；未修改被验代码 / 未 commit / 未 push / 未改分支）
- 复验时间：2026-11-13 15:42–15:47（Asia/Shanghai）
- 运行环境：DESKTOP-FM5A8SQ；官方 Node `C:\Program Files\nodejs\node.exe` **v24.19.0**（PATH 前置官方 Node 24，未使用微信开发者工具 Node 16）
- 仓库：`E:\work\deepseek harness`
- 代码基线：`feat/eaagp001-ontology-skill` @ `d036658ece15ed2d89fda11900c4d40ba1b9a189`
- 工作树：含大量未提交改动；本卡范围内 5 个文件均为未跟踪新建。`governance/db/migrations.mjs` 与 `governance/src/index.ts` 有他模块未提交改动，但**不含**本卡接线。
- Manager 口径：未接线是故意的，不得因此判 FAIL；须单列「未接线」专节。AUTO D-14 的 v31 编号冲突只作备注或有条件项，不自动因「未接线」判 FAIL。

> 本报告只记录实际执行结果；未伪造通过。首次默认端口复跑因端口占用失败，以第二次独立端口复跑为准。

---

## 1. 总体结论

**有条件 PASS。**

隔离骨架在独立复跑中 **8/8 通过、退出码 0**。关键 Listing/Revision 行为有测试覆盖，范围内未见应把本卡直接打成 FAIL 的功能缺陷。本结论附带以下条件，满足后方可把本切片视为「骨架验收通过」，**不得**视为已接入生产主应用。

| # | 验收项 | 判定 | 一句话结论 |
|---|---|---|---|
| 1 | 范围内文件存在且路径正确 | **PASS** | 5 个新建未跟踪文件均在约定路径（见 §2） |
| 2 | 隔离测试独立复跑 | **PASS** | 官方 Node 24 + tsx，8/8，退出码 0（端口 55681；见 §3） |
| 3 | 未接线（故意） | **已确认，不因此 FAIL** | `migrations.mjs` 未注册本迁移；`index.ts` 未注册路由；测试自行 apply 并在测试 app 里注册（见 §4） |
| 4 | 与 AUTO D-14 的 v31 编号 | **备注 / 条件项，不因此 FAIL** | 两个 `migration-v31-*.sql` 并存；AUTO 已写入 `migrations.mjs:32`，MKT 未注册；隔离测试在已含 AUTO v31 的列表之后追加本迁移，仍 8/8 通过。接线时必须单独追加文件名，不得占用或覆盖 AUTO 槽位（见 §5） |
| 5 | Listing/Revision 关键行为覆盖 | **PASS** | 创建与 CAS、D1 引用而非二进制、提交门禁、SoD mock、租户隔离、下架、visibility 惰性、特性开关均有 file:line 覆盖（见 §6） |
| 6 | 范围内明显缺陷 | **无阻断项** | 有测试隔离与覆盖缺口备注（见 §7），不构成本卡 FAIL |

**可合入性（仅本切片）：** 有条件可以接受为「隔离骨架完成」。条件：

1. 本结论只覆盖隔离骨架，**生产主应用尚未接线**，不得当成已上线 API。
2. 后续把 `migration-v31-market-listing.sql` 写入 `migrations.mjs` 时，必须作为**新的独立列表项追加**，不得替换或复用 AUTO 已注册的 `migration-v31-automation-dispatch-tenant-key.sql`（`migrations.mjs:32`），也不得假设「v31」是唯一版本号。
3. 隔离测试默认端口硬编码为 `55481`（`market-listing.test.mjs:19`）。并行任务占用该端口时会误失败（本轮第一次复跑即如此）。合入或持续复验时应使用空闲端口（如 `TEST_PG_PORT_MARKET_LISTING`）或改为动态端口。

---

## 2. 范围与路径核对

| 路径 | 工作区状态 | 核对结果 |
|---|---|---|
| `governance/db/migration-v31-market-listing.sql` | 未跟踪（`??`） | 存在，84 行 |
| `governance/src/market/listing.ts` | 未跟踪（`?? governance/src/market/`） | 存在，767 行 |
| `governance/src/market/listing-api.ts` | 同上 | 存在，281 行；路径与任务单一致，无需改判 |
| `governance/src/market/listing-review-client.ts` | 同上 | 存在，232 行；路径与任务单一致，为 mock SEC |
| `governance/test/market-listing.test.mjs` | 未跟踪（`??`） | 存在，489 行 |

`git rev-parse HEAD` = `d036658ece15ed2d89fda11900c4d40ba1b9a189`  
`git branch --show-current` = `feat/eaagp001-ontology-skill`

---

## 3. 独立复跑

环境确认：

```
$env:PATH = 'C:\Program Files\nodejs;' + $env:PATH
& 'C:\Program Files\nodejs\node.exe' --version
# v24.19.0
# Get-Command node => C:\Program Files\nodejs\node.exe
```

为避免 `npx` 选错运行时，使用官方 Node 直接调用仓库内 tsx：

```
& 'C:\Program Files\nodejs\node.exe' 'E:\work\deepseek harness\governance\node_modules\tsx\dist\cli.mjs' 'governance/test/market-listing.test.mjs'
```

工作目录：仓库根目录 `E:\work\deepseek harness`。

### 3.1 第一次（默认端口 55481）——环境失败，不以本结果否定实现

- 开始：2026-11-13 15:42:35（Asia/Shanghai）
- 结束：2026-11-13 15:45:00（Asia/Shanghai）
- 结果：`tests 8` / `pass 0` / `fail 8`；PowerShell `$LASTEXITCODE` 为 0（见 §7 备注）
- 根因：embedded Postgres 无法绑定 `127.0.0.1:55481` / `::1:55481`。日志（15:44:50 CST）：

```
could not bind IPv4 address "127.0.0.1": Only one usage of each socket address ...
HINT: Is another postmaster already running on port 55481?
FATAL: could not create any TCP/IP sockets
```

首个用例耗时约 134s，其余约 0.04–0.08ms，符合 `before` 钩子起库失败后全部用例立刻失败的形态。这是测试端口硬编码导致的环境冲突，不是本卡业务逻辑失败。复跑结束时 55481 已空闲。

### 3.2 第二次（独立端口 55681）——作为正式复验结果

命令同上，额外设置：

```
$env:TEST_PG_PORT_MARKET_LISTING = '55681'
```

- Postgres 成功监听 `127.0.0.1:55681` 与 `::1:55681`（日志 15:46:23 CST）
- 耗时 `duration_ms 21309.9008`
- **结果：tests 8 / pass 8 / fail 0 / 退出码 0**

通过用例（与测试标题一致）：

1. same tenant can create a listing and draft revision lrev_001; CAS conflict returns 409 and does not overwrite
2. sources store references only; market tables have no binary columns and reject binary screenshot payloads (D1)
3. submit is rejected when the source is unfrozen, dependencies are open, or evaluation is STALE
4. submit moves the listing to IN_REVIEW, creates lrev_002, calls the mock SEC client, and blocks self-review (SoD)
5. catalog and detail are tenant-scoped; cross-tenant and unlisted/hidden items return 404 without leaking existence
6. after unlist the item leaves the catalog, history revisions remain, and relist / new-revision APIs are absent or rejected
7. reserved visibility column stays inert and has no API switch (OQ-05)
8. write APIs are unavailable when market.listing.enabled is off

与 MKT 自称「退出码 0、8/8 通过」一致；以本轮第二次独立复跑为准。

---

## 4. 未接线（专节）

按 Manager 口径，本切片故意不改 `migrations.mjs` 与 `index.ts`，**不因此判 FAIL**。证据如下。

### 4.1 `migrations.mjs` 未注册本迁移

当前工作区 `governance/db/migrations.mjs` 导出的 `migrations` 数组止于：

- `migrations.mjs:31` `'migration-v31-automation-dispatch.sql'`
- `migrations.mjs:32` `'migration-v31-automation-dispatch-tenant-key.sql'`（AUTO D-14 已注册）
- `migrations.mjs:33` `'migration-v31-flt-tool-state-sync-failed.sql'`（FLT，非本卡）

全文检索 `market-listing` / `market_listing` / `listing`：**无命中**。本卡文件 `migration-v31-market-listing.sql` **不在**该列表中。

对该文件的 `git diff` 只新增了 skill-manifest、sec-resource-revocation、automation-dispatch-tenant-key、flt-tool-state-sync-failed，**没有** market-listing。这些是他模块改动，不是本卡接线。

### 4.2 `index.ts` 未注册路由

`governance/src/index.ts`（151 行）全文检索 `market` / `listing` / `registerListing`：**无命中**。

已有的 `register*` 调用包括 `registerFleetV1`、`registerFltToolEvents`、`registerSecResourceRevocation`、`registerAutomationDispatch` 等，**没有** `registerListingApi`，也没有 `./market/` 导入。`git status` 显示该文件已修改，但与本卡 Listing API 无关。

### 4.3 测试如何自行 apply 迁移

`governance/test/market-listing.test.mjs:100-129` 的 `before` 钩子：

- `:103-111` 启动 embedded Postgres（数据目录 `.pgdata-test-market-listing-${pid}`，端口见 `:19`）
- `:117` 动态 `import('../db/migrations.mjs')` 读取**现有**共享列表
- `:118-120` 注释写明本切片不改 `migrations.mjs`；执行 `const files = [...migrations, MARKET_MIGRATION];`，其中 `MARKET_MIGRATION` 在 `:24` 定义为 `'migration-v31-market-listing.sql'`
- `:121-125` 按顺序读 SQL 并逐条 `client.query`

因此新迁移只在本隔离测试中应用，不会进入主迁移清单。

### 4.4 测试如何自行注册路由

- `:43-57` `makeApp()` 创建独立 Fastify 实例，用测试 hook 注入 `req.auth`（`:45-50`），然后调用 `registerListingApi(instance, pool, { reviewClient, enabled })`（`:52-55`）
- `:129` `app = await makeApp(pool)`
- 路由定义在 `listing-api.ts:154-274`（`POST/GET /api/v1/market/listings` 等），仅经上述测试 app 注册
- `listing-api.ts:276` 明确不提供 relist / 下架后再开新修订的路由

生产 `index.ts` 不调用该注册函数，故主进程不会暴露这些 API。

---

## 5. 与 AUTO D-14 的 v31 编号

### 5.1 两个 v31 文件是否并存

**是，当前工作区并存**（均为未跟踪）：

- `governance/db/migration-v31-market-listing.sql`（本卡，未写入 `migrations.mjs`）
- `governance/db/migration-v31-automation-dispatch-tenant-key.sql`（AUTO D-14，已写入 `migrations.mjs:32`）

同目录还有更多 `migration-v31-*.sql`。其中「v31」是既有文件名前缀惯例（清单里从 `migration-v31.sql` 一直排到 automation-dispatch），**不是**单一整数版本槽。工作区里另外未跟踪并已部分注册的还有 `migration-v31-flt-tool-state-sync-failed.sql`、`migration-v31-sec-resource-revocation.sql`、`migration-v31-skill-manifest.sql` 等，不在本卡范围内，仅作背景。

### 5.2 是否构成冲突

- **文件名**：前缀同为 `migration-v31-`，但完整文件名不同，磁盘上不互相覆盖。
- **注册槽**：AUTO 已占用 `migrations.mjs:32`；MKT 尚未注册，所以**此刻没有清单冲突**。
- **DDL 对象**：AUTO 迁移面向 automation dispatch 的租户键；MKT 迁移创建 `market_listing` / `market_listing_revision`（`migration-v31-market-listing.sql:9-84`），对象名不重叠。
- **隔离测试**：第二次复跑按 `[...migrations, MARKET_MIGRATION]` 执行，即先跑已包含 AUTO v31 的共享列表，再跑市场迁移，**仍 8/8 通过**。说明在当前工作树下，两份 SQL 可以顺序共存，隔离测试能独立通过。

### 5.3 条件 / 后续风险

接线时若有人把「v31」当成唯一版本、用本卡文件替换 `migrations.mjs:32` 的 AUTO 项，或把两份 SQL 合并进同一个已占用文件，才会变成真正冲突。本报告将此列为**有条件项**，不将本卡判为 FAIL。

---

## 6. 关键行为与测试覆盖（file:line）

| 行为 | 实现 | 测试 |
|---|---|---|
| 同租户创建条目，首个草稿 `lrev_001`（方案 A，待 OQ-12） | `listing.ts:148-149,431-456` | `market-listing.test.mjs:138-147` |
| CAS：If-Match 命中可写，冲突 409 且不覆盖 | `listing.ts:483-548`；API `listing-api.ts:136-147,209-230` | `market-listing.test.mjs:150-179` |
| D1：只存引用，表无 bytea/blob，拒绝非字符串截图载荷 | 迁移无二进制列（`migration-v31-market-listing.sql:9-81`）；`listing.ts:159-165,167-173` 抛 `SCREENSHOT_REFS_INVALID` | `market-listing.test.mjs:182-216` |
| 源未冻结 / 依赖未关闭 / 评估 STALE 时拒绝提交 | `listing.ts:294-306,593` | `market-listing.test.mjs:219-240` |
| 提交后条目 `IN_REVIEW`，新建 `lrev_002`，调用 mock SEC | `listing.ts:563-683`；mock `listing-review-client.ts:123-171` | `market-listing.test.mjs:243-268` |
| SoD：发布者不能审自己；即使他人 decide，mock 仍保持 PENDING | `listing-review-client.ts:195-231`（`:218-221` 抛 `SOD_VIOLATION`） | `market-listing.test.mjs:271-287` |
| 历史修订保留（`lrev_001` 变为 SUPERSEDED） | `listing.ts:671-673,756-766` | `market-listing.test.mjs:289-291,383-386` |
| 目录与详情按租户过滤；跨租户 / 未上架项 404，不泄露存在 | 查询带 `tenant_id`（`listing.ts:309-315,724-730`）；详情 404 策略 `listing-api.ts:183-201` | `market-listing.test.mjs:294-346` |
| 下架后离开目录，拒绝 relist / 再开新修订 | `listing.ts:686-709,472-473,576-577`；无 relist 路由 `listing-api.ts:276` | `market-listing.test.mjs:349-412` |
| visibility 预留且惰性，无 API 开关（OQ-05） | 创建时写 `NULL`（`listing.ts:436-437`）；API 忽略 body/query 中的 visibility（`listing-api.ts:113-114,172-175`） | `market-listing.test.mjs:415-443` |
| `market.listing.enabled` 默认关闭；关闭时写接口 403 `FEATURE_DISABLED` | `listing.ts:40-44`；`listing-api.ts:16-17,105-108,156` | `market-listing.test.mjs:446-487` |

测试本身注明：动作用例待 SEC 冻结（`market-listing.test.mjs:4-6`）；`PUBLISHED` 状态用 SQL 直接提升（`:94-97`），因为本切片没有真实 SEC decide / publish API。这与 mock 客户端声明（`listing-review-client.ts:1-20`）一致，不视为缺陷。

---

## 7. 备注与非阻断问题

下列问题**不**把本卡打成 FAIL，但应在后续接线或测试加固时处理。

1. **隔离测试默认端口硬编码 55481**（`market-listing.test.mjs:19`）。本轮第一次复跑因此 8/8 失败。虽可用环境变量 `TEST_PG_PORT_MARKET_LISTING` 覆盖，默认值在并行复验时不安全。建议改为动态端口或启动前探测。
2. **失败时退出码可能仍为 0。** 第一次复跑 `fail 8`，但 `node <tsx/cli.mjs> governance/test/market-listing.test.mjs` 的 `$LASTEXITCODE` 为 0。若 CI 只看该命令退出码，可能把失败当成通过。更稳妥：`& 'C:\Program Files\nodejs\node.exe' --import tsx --test governance/test/market-listing.test.mjs`（本轮未改命令重跑失败场景，此项保留为风险）。
3. **特性开关测试不够纯。** `market-listing.test.mjs:447-449` 同时设置 `MARKET_LISTING_ENABLED='false'` 和 `writesEnabled=false`。测试 app 的 enabled 回调是 `writesEnabled && isMarketListingEnabled()`（`:54`），任一为假都会 403，无法单独证明环境变量分支。
4. **覆盖缺口（实现有、测试未直接打到）：** `LISTING_EVALUATION_NOT_CURRENT`（`listing.ts:304-306`，非 PASSED 且非 STALE）；缺少 action 时的 `AUTHZ_DENIED`（`listing-api.ts:93-97`）；调用方租户不匹配时的 403（`listing-api.ts:76-84`）。跨租户测试走的是「tenant-b 成员查 tenant-a 条目 → 404」，不是「自称跨租户 → 403」。
5. **写路径缺少数据库事务。** `createListing`（`listing.ts:433-454`）与 `submitListingRevision`（先 `createApproval` 再 INSERT/UPDATE，`:638-681`）不是一个事务。失败时可能留下孤立草稿行或孤立 mock approval。对 S1 mock 骨架可接受，接线后应补事务或补偿。
6. **`listingFail` 抛出普通对象而非 `Error`**（`listing.ts:37-38`）。API 层用 `isListingFailure` 捕获（`listing-api.ts:162-164`），测试路径可工作；若有未覆盖的抛出点漏到 Fastify，错误形态可能不稳。
7. 本轮 QA 在 `governance/` 下留下 ephemeral 目录 `.pgdata-test-market-listing-22412`（失败场）与 `.pgdata-test-market-listing-21020`（成功场）。未删除，未改被验代码。

---

## 8. 只读声明

- 未修改任何被验代码，未 git commit / push / checkout / stash / reset，未改分支。
- 本文件为新建：`.tasks/review/EAAGP-004-v2/qa/mkt-t4-s1-reverify-2026-11-13.md`（写入前确认不存在，故未加后缀）。
- 编码：UTF-8 无 BOM，换行 LF。
