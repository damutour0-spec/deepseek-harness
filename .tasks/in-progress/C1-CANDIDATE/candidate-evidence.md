# C1-CANDIDATE 证据（停止：cherry-pick 冲突，未强解）

日期：2026-12-03。Worktree 分支 `feat/c1-clean-candidate`，起点与当前代码树仍为 `92f05d727d3658649dd923270c75d5e16b4dd58d`（`ap1-clean` / tag `ap1-92f05d7`）。Cherry-pick 已 `git cherry-pick --abort`。未 push，未开 PR，未部署，未改 `.env.prod`，未动 `ap1-clean` 与 tag。

## 结论

候选代码没有落地。`b3a3b5d` cherry-pick 到 `92f05d7` 时，唯一冲突文件是 `docs/adr/README.md`。其余 20 个路径已自动合并。按任务红线「冲突停止并报告，不强解」，没有编辑冲突标记，没有 `--continue`，没有 `-X ours/theirs`。

## 所选提交全集（计划，未应用）

代码事实：被 `92f05d7` 删掉的 G1 源文件/测试，历史不是文档记载的三枚提交。`git log --all` 对 `audience-registry.ts`、`audit-input.ts`、`g1b-hasroute-failclosed.test.mjs` 的提交只有下面这些（外加 revert 本身）。

| 顺序 | SHA | 日期 | 主题 | 纳入理由 |
|---|---|---|---|---|
| 1 | `b3a3b5db69f01f154c1c9c41ae6c215a374bed96` | 2026-11-30 | feat(sec): G1-B endpoint audience registry | 文档记载的 G1-B 功能提交。新增 `audience-registry.ts`、ADR-0021、契约 §11、g1b-endpoint-audience-registry 测试。父提交 `80b3ea0`。 |
| 2 | `443e6d3f8c88149df518436ce642a81217c01bff` | 2026-12-01 | fix(sec): G1-B SEC review C2/C3/C5 | G1-B 的第二枚代码提交。新建 `audit-input.ts`、`g1b-audit-input-bounds.test.mjs`、`g1b-hasroute-failclosed.test.mjs`（52 行），并改 `audience-registry.ts`。没有它，五个 g1b 套件缺 hasroute，且 `2c73c65` 是在该文件上增量修改。父提交 `cb28d25`。它是 `b3a3b5d` 的后代。 |
| 3 | `b9eb468111463e759ca37f32db5400e921ba8390` | 2026-12-01 | docs(sec): close G1-B C2/C3/C5（含测试） | 同一测试文件再增加 23 行：`hasRoute()` 抛异常必须穿透、不得降级运行。Revert 删除该文件 75 行 = 443e6d3 的 52 行 + 这 23 行。同时改 ADR/契约/ops 各数行。父提交 `2b5f190`。 |
| 4 | `2c73c652fa5c2b6b1badd419611e047484bef362` | 2026-12-01 | feat(sec): G1-OL L3/O-1/O-5/O-6/O-7 | 文档记载的 G1-OL。新增 `audit-throttle.ts`、`authority.ts`、correlation 与 o7 测试。父提交 `9247283`。它是 `443e6d3` 的后代，也是 `92f05d7` 的祖先。 |
| 5 | `3abd76f7247d374fe1faccd8915b2b9f461b8c82` | 2026-12-02 | fix(sec): G1-OL O-2/R-1/R-2 | 文档记载的 followup。不是 `92f05d7` 的祖先（在 revert 的兄弟线上，父提交 `1e2ee0c`）。合并提交 `5c61337` 不单独挑选，只取这枚修复提交。 |

停在第 1 枚。第 2–5 枚没有尝试。

### 明确不纳入

- D1-3-OBS：`3cf7b0b`、`5e2a18c`（knowledge relevance / 拒答监控）。
- 纯评审文档、且基线已有对应文件的提交：`2f3fb5d`（QA 报告）、`b807cf5`（G1-B 安全评审）、`0d2b475`（remediation re-review，创建 `docs/ops/sec-g1-b-remediation-review.md`）、`5d6b7e0`（G1-OL 复评，写入 `docs/ops/sec-g1-ol-review.md`）。`92f05d7` 上这两个 review 文件仍在；revert 只从 remediation review 删了 8 行，没有删 G1-OL review。
- G-F1 `c46e174`、G-F2 `4baac7e`：已在 `92f05d7` 中，且不改 runtime-identity 源文件。
- `5c61337`：把 `3abd76f` 合入另一条线的 merge，不重复挑选。

## 冲突（唯一，未解）

文件：`docs/adr/README.md`。状态在 abort 前为 `UU`，没有第二个未合并路径。

`b3a3b5d` 在 ADR 索引表末尾追加一行：

```text
| 0021 | [端点受众注册表（G1-B：路由专用受众门）](./0021-endpoint-audience-registry.md) | accepted（实现完成；生产未部署） |
```

`92f05d7` 的同一位置已有后来的一行，来自 `54fb132`（feat(p1-d3): tenant-level config override），该提交属于基线、不是 G1/D1-3：

```text
| 0022 | [租户级配置覆盖（tenant_config：租户 > 全局 > 内置默认）](./0022-tenant-config-override.md) | accepted（实现/迁移/测试完成；生产未应用、未开启门） |
```

两边都在 `| 0020 | ... |` 之后插入，Git 标成冲突。冲突标记原文：

```text
| 0020 | [BuildArtifact contentDigest 绑定 knowledge 依赖（v2 口径）](./0020-buildartifact-content-digest-knowledge.md) | accepted |
<<<<<<< HEAD
| 0022 | [租户级配置覆盖（tenant_config：租户 > 全局 > 内置默认）](./0022-tenant-config-override.md) | accepted（实现/迁移/测试完成；生产未应用、未开启门） |
=======
| 0021 | [端点受众注册表（G1-B：路由专用受众门）](./0021-endpoint-audience-registry.md) | accepted（实现完成；生产未部署） |
>>>>>>> b3a3b5d (feat(sec): G1-B endpoint audience registry for pure-bearer runtime resolve)
```

`b3a3b5d` 当时已干净落下、未进索引的路径：

- A `docs/adr/0021-endpoint-audience-registry.md`
- M `docs/contracts/phase2-p1-runtime-identity-audit.md`
- A `docs/ops/g1-b-endpoint-audience-registry.md`
- M `docs/ops/g1-runtime-resolve-bearer-gate-review.md`
- M `governance/src/delivery/runtime-resolve.ts`
- M `governance/src/fleet-v1.ts`
- M `governance/src/gateway.ts`
- A `governance/src/global-runtime-auth.ts`
- M `governance/src/index.ts`
- M `governance/src/integrations/erp-mcp-http.ts`
- M `governance/src/integrations/qms-mcp-http.ts`
- A `governance/src/runtime-identity/audience-registry.ts`
- M `governance/src/runtime-identity/claims.ts`
- M `governance/src/runtime-identity/index.ts`
- M `governance/src/runtime-identity/pep.ts`
- A `governance/test/g1b-endpoint-audience-registry.test.mjs`
- M `governance/test/p1-16-qms-mcp-http.test.mjs`
- M `governance/test/p1-7b-bearer-rit.test.mjs`
- M `governance/test/p1-runtime-resolve.test.mjs`
- M `governance/test/p17-rit-pep.test.mjs`

这些改动随 `--abort` 全部撤掉，工作树代码与 `92f05d7` 一致。

## 范围 diff

没有相对 `92f05d7` 的代码 tree diff。Cherry-pick 未完成，不能把一次中断的合并当成范围证明。本证据提交只增加本目录两个 Markdown 文件。

未混入 D1-3-OBS，因为没有提交任何 G1 或 D1 代码。

## 测试真实输出

NOT RUN。`governance/` 下没有执行 `tsc`，也没有执行 g1b-*、p17-rit-pep、p1-7b-bearer-rit、p1-16-qms-mcp-http、p1-runtime-resolve。

本机默认 `node` 是微信开发者工具自带的 16.13.1。`C:\Program Files\nodejs\node.exe` 为 v24.19.0。测试未启动，因此没有使用该 Node。

## 镜像构建建议

不要用当前分支构建镜像。分支上没有 G1-B/G1-OL 代码。本任务本来也不构建镜像、不部署、不打 tag。

## PR

未创建。目标基线备注（供下次使用，不是本任务的 PR）：本地 `feat/eaagp001-ontology-skill` 在 `1824527`，`origin/feat/eaagp001-ontology-skill` 在 `fdc84d8`，两者与 `92f05d7` 的 merge-base 都是 `4baac7e`（revert 的父提交）。

## NOT RUN

- cherry-pick `443e6d3`、`b9eb468`、`2c73c65`、`3abd76f`
- 相对 `92f05d7` 的完整 tree diff
- `tsc -p tsconfig.json --noEmit`
- g1b 五个套件与 p17-rit-pep、p1-7b-bearer-rit、p1-16-qms-mcp-http、p1-runtime-resolve
- 镜像构建、部署、tag
- push `feat/c1-clean-candidate`
- 向 `feat/eaagp001-ontology-skill` 开 PR
- 冲突解决（故意不做）

## 回滚

代码回滚已经完成：`git cherry-pick --abort` 之后 `HEAD` 回到 `92f05d7`。`ap1-clean` 与 tag `ap1-92f05d7` 没有被移动。没有远程更新，所以没有要回滚的 origin 引用。若要丢掉这次停止记录，撤掉本证据提交即可；该提交不改 `governance/` 或 `docs/adr`。

未跟踪的 `package-lock.json` 是任务开始前就在工作区里的，本次没有加入提交。
