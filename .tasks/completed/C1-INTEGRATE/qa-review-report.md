# C1-INTEGRATE QA 交叉验收报告

- 日期：2026-12-04
- 验收人：Kimi QA（Orca task_f463eb6cbe90）
- 对象：PR https://github.com/damutour0-spec/deepseek-harness/pull/23
- 被验分支：`feat/c1-integrate` @ `f7ba0c6f971c679503176d81eb39464f1d9e391a`
- 基线：`feat/eaagp001-ontology-skill` @ `d43bb12dbf24ee8a36b6379503430387dd6593b6`
- 性质：只读代码集成验收；未改任何产品代码；未重跑全量 `npm test`（证据与 git 事实无矛盾，按任务约定不重跑）

## 结论：PASS

六项核对全部通过，集成证据中的 git 事实声明经独立复核全部属实，回归数字自洽。

## 核对明细

### 1. 合并提交结构 — 通过

`git cat-file -p e031e0a`：

- 合并提交 `e031e0a860f01a7bdc3a614dc4d6710454be7d50`
- 第一父：`d43bb12dbf24ee8a36b6379503430387dd6593b6`（主线）✓
- 第二父：`56a231b2433bf97aed28130d4c292811149a3532`（候选）✓
- `git rev-parse 'c1-56a231b^{commit}'` = `56a231b2433bf97aed28130d4c292811149a3532`，annotated tag 指向候选提交 ✓

### 2. 相对 d43bb12 产品代码零差异 — 通过

`git diff --stat d43bb12..e031e0a`：6 files changed, 5745 insertions(+)，全部位于 `.tasks/in-progress/C1-CANDIDATE/`（候选证据）。`git diff --name-only d43bb12..f7ba0c6 | grep -v '^\.tasks/'` 输出为空：分支尖相对主线共 8 个文件、5841 行新增，全部在 `.tasks/` 下（多出的是本目录 C1-INTEGRATE 集成证据 2 个文件）。无任何产品代码差异。

### 3. G1-B 仍在 — 通过

- `governance/src/runtime-identity/audience-registry.ts` 在 `f7ba0c6` 存在，文件头注释标明 G1-B 端点受众注册表。
- `governance/src/index.ts:88` `import { assertEndpointAudienceRegistry } from './runtime-identity/index.js'`，`:209` 在所有模块注册后调用 `assertEndpointAudienceRegistry(app)`。

### 4. D1-3-OBS 仍在 — 通过

- `governance/src/knowledge/relevance-gate.ts:182` 导出 `warnInvalidKnowledgeRelevanceConfig(`，`:31` 注释说明 invalidConfig 回显与结构化告警语义。
- `governance/test/p1-d1-3-observability.test.mjs` 在 `f7ba0c6` 存在（`git cat-file -e` 通过）。

### 5. lease 与 U-11/U-12 文件未被删除或改写 — 通过

四个文件在 `d43bb12` 与 `f7ba0c6` 的 blob SHA 逐一相同：

| 路径 | blob SHA（两侧一致） |
|---|---|
| `governance/src/fleet-v1.ts` | `2ce6e05b8a5ee90ec05c59c98415522e8ac05ed8` |
| `governance/scripts/session-lease-fixture.mjs` | `790033913946bd9dc7ce12d5877f88fea094af0e` |
| `governance/src/task-run-artifact.ts` | `411ff67c3b66d3a3841ae82a072e9667440d8eda` |
| `governance/src/action-registry.data.ts` | `d94558b158363b60584262ef73d9f3842a5f5180` |

`git diff d43bb12..f7ba0c6 -- <四路径>` 输出 0 行。

### 6. 集成证据自洽性 — 通过

已通读 `.tasks/in-progress/C1-INTEGRATE/integrate-evidence.md`，其中 git 事实声明经独立复核：

- 合并提交完整 SHA `e031e0a860f01a7bdc3a614dc4d6710454be7d50` ✓（与 `git rev-parse e031e0a` 一致）
- 「相对主线 6 files changed, 5745 insertions(+)」✓（与 `git diff --stat d43bb12..e031e0a` 一致）
- merge-base `4baac7e71108c3d0923da837276cfe173b40d4d4` ✓（与 `git merge-base d43bb12 56a231b` 一致）
- PR #23 经 `gh pr view 23` 核实：base `feat/eaagp001-ontology-skill`、head `feat/c1-integrate`、headRefOid `f7ba0c6f…`、state OPEN ✓

回归数字内部自洽、无与 git 事实矛盾之处：governance test 1677 pass / 0 fail / 0 skipped；node-agent 293 pass / 0 fail / 3 skipped（跳过项为测试自身在未设 `DSH_CLI` 时的既有行为）；`test:runtime` 与 `test:mtls` 通过；console lint 0 error / 11 既有 warning；`test:ui` 首次因容器内 Chromium 沙箱失败、加 `--no-sandbox` 包装后通过，失败-原因-复跑链条完整。Windows 宿主 `initdb` UTF-8 问题而改在 `node:24` 容器内以非 root 跑全量回归的替代方案说明合理，且与 CI fail-closed 修复方向一致。

## 实际执行的核对命令

```
git cat-file -p e031e0a
git rev-parse f7ba0c6 d43bb12 56a231b e031e0a 'c1-56a231b^{commit}'
git log --oneline -5 f7ba0c6
git diff --stat d43bb12..e031e0a
git diff --name-only d43bb12..f7ba0c6 | grep -v '^\.tasks/'
git merge-base d43bb12 56a231b
git show f7ba0c6:governance/src/runtime-identity/audience-registry.ts
git show f7ba0c6:governance/src/index.ts | grep -n assertEndpointAudienceRegistry
git show f7ba0c6:governance/src/knowledge/relevance-gate.ts | grep -n warnInvalidKnowledgeRelevanceConfig
git cat-file -e f7ba0c6:governance/test/p1-d1-3-observability.test.mjs
git rev-parse d43bb12:<path> / f7ba0c6:<path>   # 上述四个 lease/U-11/U-12 文件逐一比对
git diff d43bb12..f7ba0c6 -- governance/src/fleet-v1.ts governance/scripts/session-lease-fixture.mjs governance/src/task-run-artifact.ts governance/src/action-registry.data.ts
git show f7ba0c6:.tasks/in-progress/C1-INTEGRATE/integrate-evidence.md
gh pr view 23 --repo damutour0-spec/deepseek-harness --json number,state,title,baseRefName,headRefName,headRefOid,mergeCommit
```

## 关键 SHA

| 对象 | SHA |
|---|---|
| 合并提交 | `e031e0a860f01a7bdc3a614dc4d6710454be7d50` |
| 分支尖（被验） | `f7ba0c6f971c679503176d81eb39464f1d9e391a` |
| 主线基线 | `d43bb12dbf24ee8a36b6379503430387dd6593b6` |
| 候选（tag `c1-56a231b`） | `56a231b2433bf97aed28130d4c292811149a3532` |
| merge-base | `4baac7e71108c3d0923da837276cfe173b40d4d4` |

## 未覆盖项

- 未重跑全量 `npm test` 及各模块测试（任务约定：证据与 git 事实无矛盾则不重跑）；回归数字采纳集成证据的容器内结果。
- 未核对候选证据 `.tasks/in-progress/C1-CANDIDATE/` 的内容真实性（属 C1-CANDIDATE 阶段验收范围）。
