# C1-AC8-DRILL 独立交叉验收报告（QA：Kimi，Grok 开发的交叉平台）

- 验收对象：PR #3，分支 `c1-ac8-drill`（QA worktree HEAD `0806c26`，被测提交 `1824527`）
- 验收日期：2026-12-03
- 方式：只读证据审查 + 本地独立复验；未修改任何仓库文件、未 commit/push
- 依据：`docs/ops/c1-enforce-readiness-package.md` §4.2/§6/§11、`.tasks/in-progress/C1-AC8-DRILL/execution-evidence.md` 及 logs/

## 结论：PASS

仅针对「C1 Enforce 非生产 AC8 回滚演练 + §11 测试矩阵复跑」这一交付物。生产项（AC8-01 生产确认、AC8-04 生产容器重建、生产错误率等）按证据标注保留 NOT RUN，本 PASS 不构成任何生产验收。

## 1. 证据审查 — 通过

- `execution-evidence.md` §7 逐项覆盖 C1-AC8-01…08，每项有判定与证据指针；文首即声明 LAB、非生产验收。
- LAB/NOT RUN 标注诚实：AC8-01 生产 Human/值班确认 NOT RUN；AC8-04 标「LAB 部分满足，生产容器重建 NOT RUN」并明说未执行 compose 重建；AC8-08 生产 5 分钟错误率 NOT RUN；§8 NOT RUN 清单完整（生产主机/密钥/preflight/AC7/R4 等）。未发现把 LAB 结果表述为生产结论。
- 原始日志与结论逐项核对一致：
  - `matrix-*.txt`：11/11、10/10、12/12、2/2、4/4、19/19 pass，三套 0 pass（initdb 失败），tsc exit 0 无诊断 — 与 §1.2 表完全一致。
  - 宿主机三套失败日志含声明的 initdb 原文：`locale "Chinese (Simplified)_China.936"`、`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`。
  - `matrix-linux-pg.txt`：15/15、17/17、35/35，`EXIT_p17/p1_7b/resolve` 全 0；容器 user=node、locale "C"。
  - `drill-transcript.txt` / `serve-*.txt` / `drill-result.json` 与 §2–§6 一致：基线 env sha256 `e546bea…`（912B/11 行/MODE=0）→ enforce `ba3d48…`（942B/12 行/MODE=1，byte_append）→ 回滚 BYTE_IDENTICAL=true 回基线；PRINTENV `"enforce"` → `<unset>`；pid 34128→39044；to_first_health 797ms、探针完成 10895ms、5 分钟 10 次 healthz 全 200；DB 三次快照 70 迁移 sha `cf721d…`、v64=1、tenant_config=0、node=1、审计 0→10→13 只增不删；B7 审计 shadowFolded true→false→true，全局门 `runtime.endpoint.audience`/`endpoint-registry` 无 shadowFolded 字段，心跳 PERMIT/HEARTBEAT_ACCEPTED 三阶段均在。
- §11 数字差异（8/8→10/10、10/10→12/12）的解释属实：`c46e174..1824527` 之间 `3abd76f`（G1-OL followups）改动了这两个测试文件，是用例数增长而非改记。
- 「被测提交 `1824527` 是 `origin/feat/eaagp001-ontology-skill`（`b64cd1a`）的祖先、中间 20 个提交不改 `governance/src|test|package.json`」经 git 核实成立（merge-base 祖先关系是、计数 20、diff 为空）。

## 2. 独立复验（本人真实执行，非引用 Developer 结果）— 通过

宿主机 Node v24.19.0（`C:\Program Files\nodejs`），QA worktree `governance/`（npm ci 新装依赖）：

| 项目 | 我的结果 | Developer 声明 | 判定 |
|---|---|---|---|
| g1b-endpoint-audience-registry | 11/11 pass, exit 0 | 11/11 | 一致 |
| g1b-hasroute-failclosed | 4/4 pass, exit 0 | 4/4 | 一致 |
| tsc -p tsconfig.json --noEmit | exit 0，无诊断 | exit 0 | 一致 |

Docker 复跑（node:22-slim，容器内 node v22.23.4，user node，命名卷内全新 npm ci 取得 linux-x64 依赖，挂载本 QA worktree）：

| 项目 | 我的结果 | Developer 声明 | 判定 |
|---|---|---|---|
| p17-rit-pep | 15/15 pass，EXIT=0，duration 28.6s | 15/15 | 一致 |

- 观察（不影响结果）：本次 npm ci 后 `@embedded-postgres/linux-x64` 自带 `libpq.so.5` 等 SONAME 符号链接，`ldd initdb` 无缺失库，无需手工补链；Developer 当时需手工补。最终状态一致。
- 未亲自重跑项（任务范围为抽测）：`p1-7b-bearer-rit`、`p1-runtime-resolve` 的 Linux 17/17、35/35 及其余 5 套件仅经原始 TAP 日志核验（输出完整、EXIT 0、无失败行）。残留风险低。

## 3. 边界检查 — 通过

- PR diff（`b64cd1a...0806c26`，单提交）：23 个文件全部新增、+3466/-0，仅 `.tasks/in-progress/C1-AC8-DRILL/`（证据+日志）与 `deploy/lab/c1-ac8-drill/`（drill.mjs / serve.mjs / run-matrix.mjs / .gitignore）。
- 无 `governance/src`、`governance/test`、生产配置、`.env.prod`、既有 deploy 脚本改动。
- 测试密钥/lab env 位于被 gitignore 的 `runtime/`（`git ls-files` 核实未入库）。
- 脚本 LAB-only：serve 绑 `127.0.0.1:18080` 且拒绝 `.env.prod` 路径；drill 不 SSH、不触 `10.0.6.185`；本机既有 `deploy-*` 容器非本演练产物且未受影响；`c1-ac8-lab-pg` 已删除（docker ps 无残留）；本次 QA 自建的卷已清理。
- 仓库根存在一个先于本次验收的未跟踪 `package-lock.json`，与本 PR 无关，未动。

## 4. Developer 三项声明核实

1. 宿主机 p17/p1-7b/p1-runtime-resolve 因 Windows 账户名 initdb 问题 0 通过；Linux 容器 15/15、17/17、35/35；其余 6 套件 + tsc 在 Node 24 通过 — **属实**（日志核对 + 本人抽跑复现）。
2. R1 回滚演练在隔离 Docker PG 完成，AC8-02/03/05/06/07/08 有 LAB 证据，AC8-01/04（生产项）NOT RUN，回滚约 11 秒 — **属实**（`rollbackToProbesMs=10895`，逐项证据见第 1 节）。
3. 未触碰生产、未改 `.env.prod`、未用真实密钥 — **属实**（PR 内容无任何生产触点，脚本含 LAB 防护，密钥未入库）。

## 5. 缺陷分级

- P0 / P1 / P2：无。
- P3-1：`run-matrix.mjs` 初版正则不匹配 ANSI reporter 行，`matrix-summary.json` 的计数为事后从原始日志人工回填。已在 JSON note 与证据 §1.1 如实披露，原始日志可 corroborate。流程瑕疵，非正确性问题。
- P3-2：证据称 linux 包缺 SONAME 链接需手工补；本人 fresh npm ci 中链接已存在、`ldd` 干净。环境/打包差异，对结果无影响。

## 6. 残留 NOT RUN（按证据标注保留，不属本交付物）

生产 AC8-01（Human/值班确认）、AC8-04（生产容器重建）、生产 5 分钟错误率、§9 生产 preflight、AC7 全部、R4 镜像回滚、生产真机 mTLS 等 — 证据 §8 已如实标注，需在真实生产窗口另行验收。

## 验收结论

**PASS**。证据链完整诚实、LAB/NOT RUN 标注规范、PR 边界干净；本人独立复跑（Node 24 宿主机 2 套件 + tsc、node:22-slim 容器 p17-rit-pep）全部复现声明结果。本结论仅覆盖非生产演练交付物，生产 AC8/AC7 项仍待生产窗口验收。
