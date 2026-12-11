# C1-INTEGRATE 集成证据

- 日期：2026-12-04
- 分支：`feat/c1-integrate`
- 合并提交：`e031e0a860f01a7bdc3a614dc4d6710454be7d50`
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/23（基线 `feat/eaagp001-ontology-skill`）
- 第一父提交（主线）：`d43bb12dbf24ee8a36b6379503430387dd6593b6`
- 第二父提交（候选）：`56a231b2433bf97aed28130d4c292811149a3532`（annotated tag `c1-56a231b`）
- 相对主线：6 files changed, 5745 insertions(+)

## 主线对象

本地 `origin/feat/eaagp001-ontology-skill` 停在 `322d80e`。GitHub 上的分支尖是 `d43bb12`（Merge pull request #20）。`github.com:443` 的 `git fetch` 超时，`api.github.com` 可用。这 5 个已签名合并提交按 API 的 payload 与签名重放进本地对象库，`git hash-object -t commit` 与远程 SHA 一致，`git merge-tree --write-tree` 的树与 API 的 tree SHA 一致：

| SHA | 说明 |
|---|---|
| `a831e337` | Merge PR #5 `d1-3-review` |
| `beb3ff80` | Merge PR #8 `obs-1` |
| `db4675ae` | Merge PR #11 `pg-prep` |
| `84850eb7` | Merge PR #12 `c1-window` |
| `d43bb12` | Merge PR #20 `ap-0-operator` |

## 冲突与自动删除

`git merge` 只标出 2 处冲突。AP-1 revert（`92f05d7`）还在无冲突路径上删掉了主线自 merge-base `4baac7e` 以来未再改动的 D1-3-OBS。这些删除已用主线版本加回。

| 路径 | 类型 | 解法 |
|---|---|---|
| `docs/contracts/d1-3-agent-refusal-termination.md` | modify/delete | 保留主线。候选删除了该契约，主线有 2026-12-02 的消费方修订。 |
| `docs/ops/d1-3-production-review-package.md` | content，3 处 | 保留主线。候选仍写「invalidConfig 不可观测、监控未接入、Agent/UI 未实现」。主线写明 D1-3-OBS 已回显、2026-12-02 规则/导出器与消费方组件已有测试，生产面板与运行时接线仍 NOT RUN。 |
| `docs/ops/d1-3-observability.md` | 候选删除、主线未改 | 保留主线全文。 |
| `governance/test/p1-d1-3-observability.test.mjs` | 候选删除、主线未改 | 保留主线全文。 |
| `docs/contracts/phase2-p1-manifest-knowledge-context.md` | 自动合并删掉 v1.3 | 保留主线 v1.3（D1-3-OBS）。 |
| `docs/ops/README.md` | 自动合并删掉索引行 | 保留主线索引中的 D1-3-OBS 条目。 |
| `docs/ops/d1-3-review-qa-sec-precheck.md` | 自动合并删掉后续状态 | 保留主线。 |
| `docs/ops/p1-d1-3-relevance-refusal.md` | 自动合并回到「不可观测」表述 | 保留主线。 |
| `docs/ops/post-p1-execution-evidence.md` | 自动合并删掉 §13.4 | 保留主线。 |
| `docs/ops/post-p1-open-items.md` | 自动合并删掉 OBS 门禁句 | 保留主线。 |
| `governance/src/knowledge/relevance-gate.ts` | 自动合并删掉 `invalidConfig` 回显与 WARN | 保留主线。 |
| `governance/src/delivery/runtime-resolve.ts` | 自动合并删掉告警与 `details.sources` | 保留主线。 |
| `governance/src/index.ts` | 自动合并删掉启动期 WARN | 保留主线。G1-B 的 `assertEndpointAudienceRegistry` 仍在。 |
| `governance/test/p1-runtime-resolve.test.mjs` | 自动合并删掉 OBS 断言 | 保留主线。 |

runtime-identity 没有冲突。相对主线，候选在下列路径上没有额外差异：`governance/src/runtime-identity/**`、`global-runtime-auth.ts`、`gateway.ts`、`fleet-v1.ts`、G1 测试、`docs/adr/0021-endpoint-audience-registry.md`、`docs/adr/README.md`（0021 与 0022 都在）。主线与候选有差异的 G1 相关文件只有 `index.ts`、`runtime-resolve.ts`、`p1-runtime-resolve.test.mjs`、`docs/ops/post-p1-open-items.md`，差异都是主线多出来的 D1-3-OBS，不是缺 G1。

lease（`fleet-v1.ts`、`session-lease-fixture.mjs`）、U-11（`task-run-artifact.ts`、migration v65）、U-12（`action-registry.data.ts`）不在合并差异里。

## 合并结果

相对 `d43bb12` 只增加候选证据，没有产品代码差异：

```
.tasks/in-progress/C1-CANDIDATE/candidate-evidence.md
.tasks/in-progress/C1-CANDIDATE/qa-review-report.md
.tasks/in-progress/C1-CANDIDATE/task-order.md
.tasks/in-progress/C1-CANDIDATE/test-output.txt
.tasks/in-progress/C1-CANDIDATE/tree-diff-stat.txt
.tasks/in-progress/C1-CANDIDATE/tree-diff-vs-92f05d7.patch
6 files changed, 5745 insertions(+)
```

功能丢失风险：没有。G1-B/G1-OL 在合入前已经与候选逐文件一致；D1-3-OBS、lease、U-11/U-12 与 CI 修复都留在主线版本上。

## 回归

Windows 账户名会使 embedded-postgres `initdb` 因 UTF-8 非法字节失败，所以全量回归在容器里跑，等价于根目录 `npm test`（`scripts/regression.mjs`）。

- 镜像：`node:24`，容器内 Node v24.23.0，Debian 12
- 用户：`c1test`（非 root），`LANG=C.UTF-8`
- 依赖：`npm ci` 之后执行 `npm install-scripts approve --all` 并 `npm rebuild`。npm 11.21 默认不跑 `@embedded-postgres/linux-x64`、`esbuild`、`oracledb`、`ssh2`、`cpu-features` 的安装脚本；不批准则没有 `initdb`。
- U-11 要求 `DATABASE_URL`。容器内另起一套 embedded Postgres 18.4，`127.0.0.1:55499`，库 `mfg_u11`，用户 `mfg`。未使用生产库 `deploy-postgres-1`。
- 浏览器：Debian `chromium` 在容器里不带 `--no-sandbox` 时，DevTools `json/version` 超时。用包装脚本加上 `--no-sandbox --disable-dev-shm-usage` 后重跑 `test:ui`。

| 步骤 | 结果 |
|---|---|
| `governance` build（tsc） | 通过 |
| `governance` test | 1677 pass / 0 fail / 0 skipped，207s |
| `governance` test:dsh-version | 通过。未设置 `DSH_VERSION`，只核对 lock `0.2.2-rc.1` / `EXACT_LOCK`，与 CI 在变量缺省时相同 |
| `node-agent` test | 293 pass / 0 fail / 3 skipped。跳过项是「DSH CLI not found」，测试自身在未设置 `DSH_CLI` 时跳过 |
| `governance` test:runtime | 通过（输出 `Runtime regression suites passed`） |
| `governance` test:mtls | 通过（`ok: true`，测试 CA；企业 CA 与外部企微 OAuth 按脚本约定为 false） |
| `console` build | 通过（vite，1790 modules） |
| `console` lint | 0 error，11 warning。均为既有 `react-hooks/exhaustive-deps`，lint 退出码 0 |
| `governance` test:ui | 第一次因 Chromium 沙箱未监听调试端口失败；加上 `--no-sandbox` 后通过（`Hermetic UI regression suites passed`） |

未在 Windows 宿主上再跑一遍 `npm test`：同一账户下的 `initdb` 不会成功，容器结果覆盖了该命令的各个步骤。
