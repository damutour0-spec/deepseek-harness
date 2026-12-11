# T4-MKT S1 端口 / 退出码及覆盖补丁独立复验

- 日期：2026-11-13（Asia/Shanghai，UTC+8）
- 执行：QA 模块独立复验（只读）
- 对象：先前报告 `.tasks/review/EAAGP-004-v2/qa/mkt-t4-s1-reverify-2026-11-13.md`（有条件 PASS）中的**条件 3**（硬编码端口 55481 + before 失败时退出码可能为 0），以及本轮测试覆盖补丁
- 本报告为新建文件，未覆盖旧报告
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-mkt-t4-s1-port-20261113/`

## 1. 总体结论

**PASS。**

- 条件 3 **已解除**：已去掉硬编码 `55481`；默认走 `allocateFreePort()`（`net.createServer().listen(0)`，写法与 RUN / FLT 同类）；仍可用 `TEST_PG_PORT_MARKET_LISTING` 覆盖。快乐路径在未设置覆盖时 10/10 通过、`$LASTEXITCODE=0`；失败路径同时占用 `127.0.0.1` 与 `::1` 后再设覆盖端口，before 失败，10/10 失败且 `$LASTEXITCODE=1`，不再假通过。
- 覆盖补丁 **成立**：`LISTING_EVALUATION_NOT_CURRENT`（`evaluationStatus=FAILED`）、缺少 action 的 `AUTHZ_DENIED`、调用方自称跨租户 403（仅测试钩子可选 `x-member-tenants`）均有用例，并在快乐路径中实际通过。
- 特性开关测试只关 `MARKET_LISTING_ENABLED`、保持 `writesEnabled=true`，单独证明环境变量分支。
- 本轮只改了 `governance/test/market-listing.test.mjs`。业务代码（`listing.ts` / `listing-api.ts` / `listing-review-client.ts` / `migration-v31-market-listing.sql`）时间戳仍为 15:36，SHA256 见 §2；`migrations.mjs` 与 `index.ts` 的工作树改动属于其他模块，**未接线**市场 Listing。未接线按事先约定不因此判 FAIL，见 §4。
- 第 5、6 项（写路径缺事务、`listingFail` 抛普通对象）仍在，MKT 已声明留到接线阶段、本轮不改业务代码。S1 mock 骨架可接受，**仅作备注，不因此判 FAIL**，见 §7。

原条件 1（隔离骨架、主应用未接线，不得当成已上线 API）与原条件 2（后续注册迁移须使用独立文件名，不得覆盖 AUTO 已占用的 v31 槽位）作为未变备注保留，不构成本轮失败条件。

## 2. 范围、HEAD 与哈希核对

- 仓库：`E:\work\deepseek harness`
- 分支：`feat/eaagp001-ontology-skill`
- `git rev-parse HEAD`：`d036658ece15ed2d89fda11900c4d40ba1b9a189`（与 MKT 自称的 `d036658` 吻合）
- 范围：只评 `governance/test/market-listing.test.mjs`。用官方 Node v24.19.0（`C:\Program Files\nodejs\node.exe`），PATH 最前为 `C:\Program Files\nodejs`。

### 2.1 测试文件 SHA256

| 文件 | 字节 | SHA256 |
| --- | ---: | --- |
| 当前 `governance/test/market-listing.test.mjs` | 23148 | `C20A052F9EBA8D8DF0A4DFCA097E9F8AB233638245D9391A6219785F386F58D9` |
| 备份 `C:\Users\刘国良\AppData\Local\Temp\market-listing.test.mjs.before-qa-fix-2026-11-13` | 19939 | `83DB363C819BCAC074AD6D4AB2CDE0ED0B478E876BE7EFD9D6C7321326063768` |
| 备份 `.tasks/review/EAAGP-004-v2/qa/market-listing.test.mjs.before-qa-fix-2026-11-13` | 19939 | `83DB363C819BCAC074AD6D4AB2CDE0ED0B478E876BE7EFD9D6C7321326063768` |

当前文件 SHA256 **与 MKT 自报完全吻合**（QA 自行用 `Get-FileHash -Algorithm SHA256` 计算，不以自报为准）。两份改前备份二进制一致（`fc /b` 无差异）。当前文件为 LF、无 CR。LastWriteTime：2026-11-13 15:55:56（Asia/Shanghai）。

相对备份的主要 diff：引入 `allocateFreePort` 与 `TEST_PG_PORT_MARKET_LISTING` 覆盖；`before` 以 try/catch 在失败时先设 `process.exitCode = 1` 再抛出；测试钩子增加可选 `x-member-tenants`；特性开关测试不再把 `writesEnabled` 设为 false；补 `LISTING_EVALUATION_NOT_CURRENT`、缺 action 的 `AUTHZ_DENIED`、自称跨租户 403。用例由 8 个增至 10 个。全文已无 `55481`。

### 2.2 业务代码本轮未改

`git status`：下列文件仍为未跟踪（与上一轮隔离骨架相同），LastWriteTime 均为 2026-11-13 15:36，早于测试补丁 15:55:56。

| 文件 | 字节 | LastWriteTime | SHA256 |
| --- | ---: | --- | --- |
| `governance/src/market/listing.ts` | 30358 | 15:36:01 | `58E5699D84857236A681A0899F7196687006840639E9FFA91C01B6EB3AC5B7B4` |
| `governance/src/market/listing-api.ts` | 10863 | 15:36:01 | `F8DCA7D69A2353266461B4FB2626D28E0FD7F8CDBB3183F09A341DFC02DAB6AA` |
| `governance/src/market/listing-review-client.ts` | 8182 | 15:36:02 | `53B9F096C92F01D14FB1992C0E11828D2CBBB8C637140B968D60D4D04A552F4C` |
| `governance/db/migration-v31-market-listing.sql` | 3754 | 15:36:00 | `23E936322D5D8F0F682A88B2716E6ADB95BED3854E615D2046905E43625D5456` |

`governance/db/migrations.mjs`（tracked，工作树已改，LastWriteTime 15:47:38）与 `governance/src/index.ts`（tracked，工作树已改，LastWriteTime 13:25:30）的 diff 分别是追加 skill-manifest / SEC 吊销 / AUTO tenant-key / FLT tool-state 迁移，以及注册 `registerSecResourceRevocation`。**两处均未出现 `market-listing` / `listing-api` / `src/market`。** 与 MKT「本轮未改业务代码、未接线」的声明一致。

## 3. 清单核对（file:line + 实测）

### 3.1 已去掉硬编码 55481；`allocateFreePort()` 与 RUN 同类；仍可用环境变量覆盖 — 成立

- `market-listing.test.mjs:15` 引入 `createServer`；`:27-36` 定义 `allocateFreePort()`：`createServer().listen(0, '127.0.0.1')`，在 `close` 回调里 `resolve(port)`。
- `:124-126`：若设置 `TEST_PG_PORT_MARKET_LISTING` 则取其数值，否则 `await allocateFreePort()`。
- 全文搜索无 `55481`。
- 对照：`run-tenant-termination.test.mjs:70-79` 同样是 `TEST_PG_PORT_RUN_TENANT` 覆盖，否则 `createServer().listen(0, '127.0.0.1')`。`flt-tool-cancel.test.mjs:42-48` 同为 `listen(0, '127.0.0.1')`（无环境变量覆盖）。MKT 写法与 RUN 同类，并抽成具名函数，`close` 时若出错会 `reject`。
- 实测见 §5：快乐路径未设覆盖，Postgres 监听动态端口 **52560**；失败路径设 `TEST_PG_PORT_MARKET_LISTING=55773` 后确实打到该端口。

### 3.2 before 失败先设 `process.exitCode = 1` 再抛出；失败路径退出码非 0 — 成立

- `market-listing.test.mjs:122-161`：整个 `before` 包在 try/catch 中；`:156-160` 捕获后先 `process.exitCode = 1` 再 `throw error`。
- 实测失败路径（§5.2）：`tests 10` / `pass 0` / `fail 10`，PowerShell `$LASTEXITCODE=1`。上一轮在默认端口冲突时曾出现 fail 8 但退出码仍为 0 的假通过，本轮同样形态的冲突不再假通过。

### 3.3 特性开关测试只关 `MARKET_LISTING_ENABLED`、保持 `writesEnabled=true` — 成立

- `market-listing.test.mjs:482-526` 用例 `'write APIs are unavailable when market.listing.enabled is off'`。
- `:483-487`：保存旧值后只设 `process.env.MARKET_LISTING_ENABLED = 'false'`，并显式 `writesEnabled = true`，注释说明测试 app 的 `enabled` 回调是 `writesEnabled && isMarketListingEnabled()`（见 `:76`），从而单独证明环境变量分支。
- `:522-524` finally 中恢复环境变量与 `writesEnabled = true`。
- 对照实现：`listing.ts:41-43` `isMarketListingEnabled()` 认 `MARKET_LISTING_ENABLED` / `market.listing.enabled`；`listing-api.ts:105-107` `assertWritesEnabled` 在关闭时抛 `FEATURE_DISABLED`。
- 快乐路径中该用例通过（约 1.95ms）。

### 3.4 已补覆盖三项 — 成立

1. **`LISTING_EVALUATION_NOT_CURRENT`（`evaluationStatus=FAILED`）**  
   `market-listing.test.mjs:251` 用例标题已扩展；`:274-276`：`submitWithSource({ frozen: true, dependenciesClosed: true, evaluationStatus: 'FAILED' })` 期望 409 且 `error.code === 'LISTING_EVALUATION_NOT_CURRENT'`。实现侧 `listing.ts:305` 在非 `PASSED` 时抛出该码（业务代码本轮未改）。
2. **缺少 action 的 `AUTHZ_DENIED`**  
   新用例 `:528-548`：创建接口只给 `x-actions: mkt.catalog.read`，期望 403 `AUTHZ_DENIED`；保存草稿只给 `mkt.listing.create`（缺 `mkt.listing.update`），同样 403 `AUTHZ_DENIED`。对应 `listing-api.ts:93-97` `requireAction`（本轮未改 API）。
3. **调用方自称跨租户 403**  
   新用例 `:550-559`：`x-tenant-id: tenant-b` 且 `x-member-tenants: tenant-a`，期望 403 `AUTHZ_DENIED`。  
   `x-member-tenants` **仅出现在测试钩子**（`:66-71`）：若有该头则解析为 `req.auth.tenantIds`，否则回退为 `[x-tenant-id]`。`listing-api.ts` / `listing.ts` / `listing-review-client.ts` 均无此头；API 只读已注入的 `auth.tenantIds` 并在 `:76-83` `resolveTenant` 中，当 `x-tenant-id` 不在成员列表时抛 403 `AUTHZ_DENIED`。确认未改 API / 业务代码。

快乐路径中上述用例均通过。当前文件共 10 个 `test(...)`。

## 4. 未接线（专节，不因此 FAIL）

仍与上一轮相同，本轮未改变：

- `migrations.mjs` 未注册 `migration-v31-market-listing.sql`。测试 `before`（`:143-146`）在共享 `migrations` 列表之后自行追加该文件并 apply。
- `index.ts` 未 `import` 或 `registerListingApi`。测试在 `makeApp`（`:74-77`）里把路由注册到隔离 Fastify 实例，并注入 `MockSecApprovalClient`。
- 主应用因此没有这条写路径，不能当成已上线 API。接线时须追加**独立迁移文件名**，不得覆盖 AUTO / FLT / SEC 已占用的 v31 槽位（工作树里已有多份 `migration-v31-*.sql`）。

## 5. 独立复跑

跑测前，仓库内已有 `node --import tsx --test test/*.test.mjs`（父进程 PID 29416，约 16:01:11 启动，含子进程 `market-listing.test.mjs` 与 `run-tenant-termination.test.mjs`，以及多组 `initdb` / `postgres`）。QA **等待该套件于 16:05:41 结束**，确认 competing node 测试进程为 0、`postgres`/`initdb`/`pg_ctl` 为 0 后，才开始本卡复跑。未采信该套件的数字。

两轮命令均在 `E:\work\deepseek harness\governance` 下执行，PATH 前置官方 Node 24：

```
$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
Set-Location "E:\work\deepseek harness\governance"
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/market-listing.test.mjs
```

`node -v`：v24.19.0；`Get-Command node` => `C:\Program Files\nodejs\node.exe`。

### 5.1 快乐路径（动态端口，不设覆盖）

- 时间：16:06:05–16:06:54（Asia/Shanghai），约 49s
- `TEST_PG_PORT_MARKET_LISTING` 已显式 unset
- Embedded Postgres 日志：`listening on IPv6 address "::1", port 52560` 与 `listening on IPv4 address "127.0.0.1", port 52560`（动态端口 52560）
- 数据目录：`governance/.pgdata-test-market-listing-31508`（`persistent: false`；结束后目录已自行消失）
- 结果：`tests 10` / `pass 10` / `fail 0` / `duration_ms 48999.3589`
- `$LASTEXITCODE=0`
- 日志：`evidence-mkt-t4-s1-port-20261113/happy-path-dynamic-port.log`、`happy-path-meta.txt`
- 跑完后无残留 `postgres`/`initdb`/`pg_ctl`

### 5.2 失败路径（同时占用 127.0.0.1 与 ::1，再设覆盖端口）

- 时间：16:07:10–16:08:07（Asia/Shanghai），约 57s
- 先确认无 competing 测试、无 postgres；探测端口后占用 **55773**（`Get-NetTCPConnection`：`127.0.0.1:55773` 与 `::1:55773`，OwningProcess 为阻塞用的 PowerShell）
- `TEST_PG_PORT_MARKET_LISTING=55773`
- `initdb` 成功创建 `governance/.pgdata-test-market-listing-31360` 后，postmaster 无法绑定：
  - `could not bind IPv6 address "::1" ... port 55773`
  - `could not bind IPv4 address "127.0.0.1" ... port 55773`
  - `FATAL: could not create any TCP/IP sockets`
  - 随后 `database system is shut down`
- 结果：首个用例约 46233ms（before 起库失败），其余约 0.03–0.38ms 立刻失败，符合 before hook 失败后全部用例失败的形态。`tests 10` / `pass 0` / `fail 10` / `duration_ms 56793.4089`
- `$LASTEXITCODE=1`（非 0，条件 3 的退出码问题解除）
- 测试结束后释放 55773。`after` 未能删除数据目录；16:08:33 只删除本轮新建的 `.pgdata-test-market-listing-31360`（删除成功）。清理后 `postgres`/`initdb`/`pg_ctl` 为 none，55773 无监听。
- 事前已存在、与本轮无关的目录 `.pgdata-test-market-listing-22056`（15:47:11）与 `.pgdata-test-market-listing-22412`（15:44:50）未动。
- 日志：`evidence-mkt-t4-s1-port-20261113/fail-path-port-occupied.log`、`fail-path-meta.txt`

本轮未跑 governance 全量或 node-agent，以免再次与嵌入式 Postgres 争用；本卡范围是该隔离测试文件。

## 6. 第 5、6 项（仅备注，不判 FAIL）

业务代码本轮未改，状态与上一轮相同：

5. **写路径缺数据库事务。** `createListing`（`listing.ts:433-454`）先后 `INSERT` listing 再 `INSERT` revision，中间无 `BEGIN`/`COMMIT`。`submitListingRevision` 先 `reviewClient.createApproval`（`:640-652`）再写库（`:654-681`，更新 submitted revision、将草稿标为 SUPERSEDED、将 listing 标为 `IN_REVIEW`），同样无事务。对 `listing.ts` 搜索 `BEGIN`/`COMMIT`/`ROLLBACK` 为无。
6. **`listingFail` 抛普通对象而非 `Error`。** `listing.ts:37-38`：`export const listingFail = (...) => ({ status, code, message, details });` 返回普通对象，由调用方 `throw listingFail(...)`。API 层用 `isListingFailure`（`:34-35`）识别。

MKT 已声明留到接线阶段处理。S1 mock 骨架可接受。

## 7. 问题项汇总

| # | 项 | 本轮判定 |
| --- | --- | --- |
| 条件 3 | 硬编码 55481 + 失败退出码可能为 0 | **已解除**（§3.1、§3.2、§5） |
| 覆盖补丁 | 评价非当前 / 缺 action / 自称跨租户；特性开关只关环境变量 | **成立**（§3.3、§3.4，快乐路径 10/10） |
| 原条件 1 | 未接线，不得当成已上线 | 仍成立，按约定不判 FAIL（§4） |
| 原条件 2 | 接线时 v31 文件名不得冲突 | 仍作为后续风险备注，不判 FAIL（§4） |
| 5 | 写路径缺事务 | 仅备注，不判 FAIL（§6） |
| 6 | `listingFail` 抛普通对象 | 仅备注，不判 FAIL（§6） |

无本轮阻断缺陷。工作树中仍有其他模块未提交改动，本结论只覆盖上述测试文件补丁，不代表全仓库可提交。

## 8. 只读声明

全程只读：未修改被验代码、未修改备份、未 commit、未 push、未切换分支。仅新建本报告与 `qa/evidence-mkt-t4-s1-port-20261113/` 下的复跑日志，并在失败路径结束后删除本轮残留的 `.pgdata-test-market-listing-31360`。测试文件 SHA256 在复跑后复核仍为 `C20A052F9EBA8D8DF0A4DFCA097E9F8AB233638245D9391A6219785F386F58D9`。
