# AC-CI-U11-ISOLATED-PG 交付记录

日期：2026-12-11。基线：`feat/eaagp001-ontology-skill` `da9c2b1dbf5d682d9b54663af6c448292ffd26d3`。
分支：`damutour0-spec/u11-isolated-pg-fix`。PR：https://github.com/damutour0-spec/deepseek-harness/pull/55 ，base `feat/eaagp001-ontology-skill`。代码提交 `c405cbe95ac7db4f0db3c2b81c607fe721a91422`。
本记录不是 M1 验收。本切片完成不等于 M1 通过。M2 与生产不启动。未合并。

## 结论

`governance/test/task-run-artifact-u11.test.mjs` 原先在 `before()` 里断言外部 `DATABASE_URL`。self-hosted CI（PR #48，run 48725195805）没有该变量，5 个用例停在钩子上，没有执行授权、审计、撤权和无副作用断言。共享非空库还会在 `role.u11` 上触发 `23505`。

每个用例现在自行 `initialise` / `start` 一套空的 embedded PostgreSQL，执行全量迁移和 v65 重入，写入夹具，并在 `finally` 与 `t.after` 里关闭 Fastify、Pool、Client 和 Postgres，再删除数据目录。不读取外部 `DATABASE_URL`。临时环境在用例结束时按进入时的值恢复。用例串行（`concurrency: 1`），避免五套数据库同时初始化。没有 `skip`、`.only`，没有放宽原断言。去掉的只有「必须有外部 `DATABASE_URL`」这一条。

未改产品代码、workflow、runner 标签、生产 env、数据库、Secret、`AUTHZ_PEP_MODE` 或 Gate。未连接生产。未处理 PR #53 的其他 404、dependency graph，也未改 `p1-mkt-application`。

## 环境

WSL 发行版 `SUSE-Linux-Enterprise-15-SP6`，`/etc/os-release` 为 SUSE Linux Enterprise Server 15 SP6。用户 `c1test`（uid 1000）。树在 ext4 `/home/c1test/u11-isolated-pg-fix`。`LANG` 与 `LC_ALL` 为 `en_US.UTF-8`。Node `v24.19.0`（`/tmp/node-v24.19.0-linux-x64`）。`DATABASE_URL` 已 unset。日志目录：`/home/c1test/u11-pg-logs/`。

同机另有一套与本任务无关的 Postgres（`qa-pr53-kimi`，端口 35979）。本轮全量没有因端口竞态失败，没有单独补跑。

## 命令、退出码与计数

| 步骤 | 命令 | 退出码 | 计数 |
|---|---|---:|---|
| 依赖 | `governance` 下 `npm ci` | 0 | 日志 `npm-ci.txt` |
| 基线 U-11 | `unset DATABASE_URL` 后 `node --import tsx --test --test-reporter=spec test/task-run-artifact-u11.test.mjs`（改前文件） | 1 | tests 5，pass 0，fail 5，skipped 0。五条都是 `before()` 的 `DATABASE_URL is required`，耗时 0.03–0.41ms，断言体未执行。`duration_ms` 302。日志 `u11-baseline.txt` |
| 修复后 U-11 | 同上，改后文件 | 0 | tests 5，suites 1，pass 5，fail 0，skipped 0，todo 0。`duration_ms` 31798。日志 `u11-new.txt` |
| 失败路径 | 临时在第一则用例的库已启动后抛 `U11_CLEANUP_PROBE`，跑完即恢复文件，该改动未提交 | 1 | tests 1，pass 0，fail 1。日志含 initdb 与 `database system is shut down`。结束后无 `.pgdata-test-u11-*`，无对应 postgres 进程，父进程 `DATABASE_URL` 仍为 unset。日志 `u11-probe.txt` |
| tsc | `npx tsc --noEmit` | 0 | `tsc-noemit.txt` |
| build | `npm run build` | 0 | `npm-build.txt` |
| 相关回归 | `route-security-registry`、`route-security-tenant-scope`、`route-security-high-risk`、`route-pep` | 0 | tests 44，pass 44，fail 0，skipped 0。日志 `route-security.txt` |
| 全量基线 | `unset DATABASE_URL` 后 `npm test`（改前 U-11 文件） | 1 | tests 1786，pass 1781，fail 5，cancelled 0，skipped 0，todo 0。失败仅为上述 5 条钩子。`duration_ms` 308764。墙钟 18:56:48–19:01:57 +08。日志 `gov-baseline.txt` |
| 全量修复 | 同上，改后文件 | 0 | tests 1786，pass 1786，fail 0，cancelled 0，skipped 0，todo 0。`duration_ms` 257285。墙钟 19:01:57–19:06:14 +08。日志 `gov-fixed.txt`。无新增失败 |

修复后单文件五则耗时：迁移 6940ms，正常读取 5286ms，拒绝路径 9118ms，撤权 5227ms，cancelled 5054ms。Postgres 18.4 日志显示每则都启动并 fast shutdown。

## 未覆盖

- 未跑仓库根目录 `npm test`（console、浏览器、mTLS、runtime）。本任务要求的是 governance 全量、tsc/build 和相关回归。
- 未在 Windows 账户下跑 embedded-postgres。该账户名不是合法 UTF-8，initdb 会失败；验收环境是上面的 WSL。
- 未对生产库执行迁移，未改生产配置。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/55 。head `c405cbe95ac7db4f0db3c2b81c607fe721a91422`。
- push 触发的 regression run [48770299251](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48770299251) 第一次 Checkout 失败：`git upload-pack: not our ref c405cbe95ac7db4f0db3c2b81c607fe721a91422`。那一次测试没有跑，不算通过。同一 run 随后重试，Checkout 成功，并且 Run complete regression 与 Upload verification evidence 都是 success。job conclusion 为 success。
- pull_request 触发的 run [48770339176](https://github.com/damutour0-spec/deepseek-harness/actions/runs/48770339176) 随后也完成。Checkout、Run complete regression、Upload verification evidence 都是 success。job conclusion 为 success。没有 review。未合并。
- 失败路径探针只存在于 WSL 副本，跑完已从 `u11-new.test.mjs` 恢复。提交树没有这条抛错。
