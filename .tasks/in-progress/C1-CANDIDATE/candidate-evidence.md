# C1-CANDIDATE 证据

日期：2026-12-03。分支 `feat/c1-clean-candidate`。代码起点 `92f05d727d3658649dd923270c75d5e16b4dd58d`（`ap1-clean` / tag `ap1-92f05d7`）。未部署，未 SSH，未改 `.env.prod`，未打 tag，未移动 `ap1-clean` 与 tag。

## 结论

候选已落到本分支。相对 `92f05d7` 的 `docs/` + `governance/` 只增加 G1-B/G1-OL 的代码、测试和它们自带的文档。没有 D1-3-OBS（`relevance-gate` 的监控/告警、`p1-d1-3-observability` 测试、拒答契约增量都不在 diff 里）。本目录的证据文件是任务要求的归档，不是运行时代码。

`tsc -p tsconfig.json --noEmit` 退出码 0。指定的 9 个测试文件 125/125 通过、0 失败。

## 所选提交全集

文档只点了三枚提交。文件历史显示 G1 源文件与 g1b 测试还经过另外两枚，否则五个 g1b 套件不齐，`2c73c65` 也无法落在 `audit-input.ts` 上。五枚都已 cherry-pick。D1-3-OBS（`3cf7b0b`、`5e2a18c`）没有挑选。纯评审文档且基线已经有对应文件的提交（`2f3fb5d`、`b807cf5`、`0d2b475`、`5d6b7e0`）没有挑选。G-F1 `c46e174` 与 G-F2 `4baac7e` 已在 `92f05d7` 中。merge 提交 `5c61337` 不重复挑选，只取其中的 `3abd76f`。

| 顺序 | 原始 SHA | 本分支 SHA | 主题 | 理由 |
|---|---|---|---|---|
| 1 | `b3a3b5db69f01f154c1c9c41ae6c215a374bed96` | `ad2abd23eac8ed27bcf806c4b2ba014f24ffa12b` | feat(sec): G1-B endpoint audience registry | 文档记载的 G1-B。新增 `audience-registry.ts`、ADR-0021、契约 §11、`g1b-endpoint-audience-registry`。 |
| 2 | `443e6d3f8c88149df518436ce642a81217c01bff` | `c8b19629e16b85d73c49ec0615b3fcaf7179280b` | fix(sec): G1-B C2/C3/C5 | G1-B 第二枚代码提交。新建 `audit-input.ts`、`g1b-audit-input-bounds.test.mjs`、`g1b-hasroute-failclosed.test.mjs`。 |
| 3 | `b9eb468111463e759ca37f32db5400e921ba8390` | `31c9e613726f9114f3435bd747293e3c335733af` | docs(sec): close G1-B C2/C3/C5 | 给 hasroute 测试增加「`hasRoute()` 抛异常必须穿透」23 行。Revert 删掉的 75 行 = 443e6d3 的 52 行 + 这 23 行。 |
| 4 | `2c73c652fa5c2b6b1badd419611e047484bef362` | `93487ee266b3a82cad6ba2fa383c5ab39eb20b9e` | feat(sec): G1-OL | 文档记载的 G1-OL。新增 `audit-throttle.ts`、correlation 与 o7 测试。 |
| 5 | `3abd76f7247d374fe1faccd8915b2b9f461b8c82` | `2967399dec88458de1b563358645535db9041c8c` | fix(sec): G1-OL O-2/R-1/R-2 | 2026-12-02 followup。不是 `92f05d7` 的祖先。 |

`98cafb3e4c614eaadeddf6c2f201faafbfd51c0d` 是上一轮「冲突停止」记录，本文件替换其结论。

## 文档索引归并（按授权处理，不是代码冲突）

`b3a3b5d` 只在 `docs/adr/README.md` 冲突。基线已有 ADR 0022（`54fb132` 租户配置），进入的提交追加 ADR 0021。两行都保留，按编号 0021 然后 0022。其余 20 个路径自动合并。处理之后，该 README 与原始 `3abd76f` 上的 README 一致（`git diff 3abd76f HEAD -- docs/adr/README.md` 为空）。

后续四枚 cherry-pick 没有再冲突。Git 自动合并了两处，没有手工改冲突标记：

- `2c73c65` 与 `3abd76f` 自动合并 `docs/ops/post-p1-open-items.md`。相对 `92f05d7` 只改了 G1-OL 状态（`FIXED` 定义、OBS 行改为 G1-OL、§2.3）。基线里的 G-F2「FIXED / PENDING DEPLOY」措辞保留；`3abd76f` 父线上更晚的 `af83683`（G-F2 SEC PASS、D1-3-OBS 监控句）没有带入。
- `2c73c65` 自动合并 `governance/test/p1-runtime-resolve.test.mjs`。

`b9eb468` 对 `docs/ops/sec-g1-b-remediation-review.md` 的补丁是空的：`92f05d7` 已保留该评审稿（revert 只删过 8 行，那 8 行由后面的 G1-OL 补回）。本分支该文件与 `3abd76f` 一致。本分支这次提交因此是 4 个文件，原始提交是 5 个文件。

## 范围证明

`git diff 92f05d7 HEAD -- docs governance`：

- 统计：`.tasks/in-progress/C1-CANDIDATE/tree-diff-stat.txt`（32 files，+3872 / −157）
- 全文：`.tasks/in-progress/C1-CANDIDATE/tree-diff-vs-92f05d7.patch`

新增或修改的运行时与测试路径：`audience-registry.ts`、`audit-input.ts`、`audit-throttle.ts`、`authority.ts`、`global-runtime-auth.ts`、`pep.ts`，以及 gateway / fleet / runtime-resolve / ERP / QMS / `index.ts` 上的 G1 接线；测试为五个 `g1b-*` 加上 `p1-7b-bearer-rit`、`p1-16-qms-mcp-http`、`p1-runtime-resolve`、`p17-rit-pep`。

与原始 followup 树 `3abd76f` 对比，`governance/` 只少 D1-3-OBS 那一段（`3abd76f` 的父线还没做 `92f05d7` 的 revert）：

- `governance/src/knowledge/relevance-gate.ts` 多 68 行 `warnInvalidKnowledgeRelevanceConfig`
- `governance/src/index.ts` 多启动期告警
- `governance/src/delivery/runtime-resolve.ts` 多 `sources` 元数据与 invalidConfig 告警
- `governance/test/p1-d1-3-observability.test.mjs` 整文件
- `p1-runtime-resolve.test.mjs` 里两段 D1-3-OBS 断言

这些不在本分支。`git diff 92f05d7 HEAD` 的路径里没有 `relevance-gate`、`d1-3-observability` 或 knowledge relevance 监控。`92f05d7` 与 HEAD 都有 revert 之后留下的 `relevance-gate.ts`，本分支没有改它。

## 测试真实输出

权威一次在 SUSE WSL（用户 `c1test`，家目录 ext4 上的源码副本，Node `v24.19.0`）。`/mnt/c` 上 initdb 不能 chmod，所以数据目录不能放在 Windows 盘。日志：`.tasks/in-progress/C1-CANDIDATE/test-output.txt`。

```
NODE v24.19.0 USER c1test
TSC_EXIT 0
# tests 125
# pass 125
# fail 0
# skipped 0
# duration_ms 8354.178653
TEST_EXIT 0
```

| 文件 | 结果 |
|---|---|
| `g1b-endpoint-audience-registry.test.mjs` | 11 通过 |
| `g1b-audit-input-bounds.test.mjs` | 10 通过 |
| `g1b-audit-denial-correlation.test.mjs` | 12 通过 |
| `g1b-hasroute-failclosed.test.mjs` | 4 通过 |
| `g1b-o7-max-param-length.test.mjs` | 2 通过 |
| `p1-7b-bearer-rit.test.mjs` | 17 通过 |
| `p1-16-qms-mcp-http.test.mjs` | 19 通过 |
| `p1-runtime-resolve.test.mjs` | 35 通过 |
| `p17-rit-pep.test.mjs` | 15 通过 |

Windows 上同一棵源码、`C:\Program Files\nodejs` 的 Node `v24.19.0` 先跑过 `tsc -p tsconfig.json --noEmit`，退出码 0。接着跑这 9 个文件时，五个 g1b 与 `p1-16`（假 DB）通过，共 58；`p1-7b` 17、`p17-rit-pep` 15、`p1-runtime-resolve` 35 在 `before` 钩子失败。原因是 embedded-postgres 的 initdb 把 Windows 账户名（非 ASCII，GBK 字节 `0xc1 0xf5`）写进 UTF8 集群：`invalid byte sequence for encoding "UTF8"`。这是环境限制，不是这批补丁的断言失败。SUSE 上同一套测试 125/125 通过，其中包含真实 Postgres 的启动和关闭日志。

## 镜像构建建议

不要用本任务构建镜像，也不要部署、不要打 tag。Human 验收后，由 Manager 从本分支代码 tip `2967399dec88458de1b563358645535db9041c8c` 构建（其后的证据提交不改 `governance/`）。镜像应含 `dist/runtime-identity/audience-registry.js`。tag 不在本任务。

## NOT RUN

- 镜像构建、部署、tag、生产 SSH、`.env.prod`
- D1-3-OBS 提交（故意不纳入）
- 本机 Windows 账户下的 embedded-postgres 套件（环境失败，已用 SUSE 跑通同一套）

## PR 与回归检查

PR：https://github.com/damutour0-spec/deepseek-harness/pull/4
基线 `feat/eaagp001-ontology-skill`（`fdc84d8`）。GitHub 显示 `mergeable: CONFLICTING`。分叉点是 `4baac7e`，基线另有 41 个提交不在本分支。没有把基线合进来，因为那会带入 G1-B/G1-OL 以外的提交。是否合并由 Human 定。

push `61f6583` 触发的 regression run `47108105397`：`npm test` 1653 项里 1631 通过、11 失败、11 取消（日志里 22 条 not ok）。G1 套件没有失败（同一日志里 L3 用例为 ok）。这 22 条是：

- `flt-tool-cancel.test.mjs` TC-FLT-02 两条：`column "runtime_session_ref" does not exist`，期望 200 得到 500。这条 UPDATE 在 `92f05d7` 的 `fleet-v1.ts` 里已经存在；本分支对该文件的 diff 只加了心跳端点的受众声明，没有改这条 SQL。
- QMS MySQL 适配器一组：`Promise resolution is still pending but the event loop has already resolved`。这些测试文件不在相对 `92f05d7` 的 diff 里。
- ReleaseManifest 一组：假 DB 报 `unhandled sql` / `knowledge version kb.pg@1.0.0 is unknown`。这些文件也不在 diff 里。

随后的 artifact 上传失败是因为测试非 0，没有产出 `.runtime/*verification.json`。同一 workflow 在 `feat/eaagp001-ontology-skill` 上最近四次也是 failure。本任务没有为了把这条既有红灯改绿而扩大候选范围。

## 回滚

`ap1-clean` 与 tag `ap1-92f05d7` 仍指向 `92f05d7`。没有生产变更。放弃候选时不要合并 PR。不要 force-push 已发布历史。
