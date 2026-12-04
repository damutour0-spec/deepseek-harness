# C1-CANDIDATE 独立交叉验收报告（QA：Kimi，Grok 开发的交叉平台）

日期：2026-12-03。对象：worktree `c1-candidate-qa`（HEAD `f59e60c`，内容 = `feat/c1-clean-candidate` tip）。
方式：只读 + 本地独立复验；未修改仓库文件、未 commit/push；验收后工作区恢复原状（git status 与接手时一致，仅既有 `?? package-lock.json`）。

## 总结论：PASS

四项验收点全部独立复核通过，Developer 声明与实测一致；证据文件诚实（含对不利事实的披露）。无 P0–P2 缺陷，2 项 P3 观察。

## 逐项理由

### 1. 范围独立复核 — PASS

- `git diff 92f05d7...HEAD`（merge-base 即 92f05d7，两点/三点等价）：37 文件 +9567/−157，其中 5 个为 `.tasks/in-progress/C1-CANDIDATE/` 证据归档；**排除 `.tasks` 后恰为 32 文件 +3872/−157**，与声明逐字一致。
- 归档 patch（`tree-diff-vs-92f05d7.patch`）与现跑 `git diff 92f05d7 HEAD -- docs governance` 全文一致（仅文件头多一个 UTF-8 BOM）；`tree-diff-stat.txt` 与实测 stat 一致。
- 无 D1-3-OBS：diff 中无 `relevance-gate.ts`、`p1-d1-3-observability.test.mjs`、knowledge relevance 监控任何踪迹；命中"OBS-1/5/6/7"的行均为 G1-OL 安全观察项改名（命名重叠，非 D1-3-OBS 功能）。与声称 tip `3abd76f` 的树对比进一步证实：HEAD 相对它恰少 D1-3-OBS/AP-1 内容（relevance-gate 告警、observability 测试、AP-1 文档脚本），G1-B/G1-OL 本体文件（audience-registry/audit-input/audit-throttle/authority/global-runtime-auth/pep + 5 个 g1b 测试）与原始提交**逐字相同**。
- 无 .env/密钥/生产配置混入：新增行密钥模式扫描（password/secret/private key/IP/连接串）仅命中文档中的设计叙述；无 .env/.pem/.key/credential 路径。
- 提交祖先链：HEAD = 92f05d7 + **8** 提交 = 5 枚 G1 cherry-pick（ad2abd2/c8b1962/31c9e61/93487ee/2967399）+ 3 枚纯 `.tasks` 证据文档提交（98cafb3/61f6583/f59e60c，经核实不触碰任何代码/文档路径）。任务书所列 5 枚 SHA（b3a3b5d…3abd76f）为**主线原始提交**，存在于对象库但非本分支祖先；证据文件 §所选提交全集 已透明给出原始↔分支 SHA 映射及挑选/不挑选理由（D1-3-OBS `3cf7b0b`/`5e2a18c` 未挑选，与 diff 实证一致）。
- ADR 索引同时保留 0021/0022，与声明一致；0022 为基线既有，候选仅新增 0021。

### 2. 独立复验 — PASS（全部真实执行，非引用声明）

| 环境 | 内容 | 结果 |
|---|---|---|
| Windows 宿主机，Node v24.19.0（`C:\Program Files\nodejs`） | `tsc -p tsconfig.json --noEmit`（governance/） | exit 0 |
| 同上 | 6 个假 DB 套件（5×g1b + p1-16）`node --import tsx --test` | 58/58 pass，0 fail |
| WSL SUSE（c1test，ext4 新副本，Node v24.19.0 新装） | 全 9 套件 | **125/125 pass，0 fail，exit 0** |
| Docker `node:22-slim` 容器（--user node，依赖经 WSL 预装 Linux x64） | p17-rit-pep + p1-7b + p1-runtime-resolve（3 个真实 PG 套件） | **67/67 pass，0 fail，exit 0** |

- 58 + 67 = 125，与证据的分文件计数（11/10/12/4/2/17/19/35/15）完全吻合。
- 诚实性反向验证：在 Windows 宿主机实跑 p17-rit-pep，复现证据所述环境失败——initdb `FATAL: invalid byte sequence for encoding "UTF8": 0xc1 0xf5`（非 ASCII 账户名 GBK 字节），before 钩子 0/15。证明证据中"Windows 失败系环境限制而非断言失败"的陈述属实。
- 注：Docker daemon 可用但容器/宿主机当前均无法直连 npm registry（透明代理 502/ECONNRESET），容器内 `npm ci` 不可行；改用 WSL 预装依赖打包挂载进容器，测试本身在 node:22-slim 内真实执行。容器内 Node 为 v22.23.4。

### 3. 证据审查 — PASS（诚实、一致）

- `candidate-evidence.md` 的提交清单、cherry-pick 映射、冲突处理记录（ADR README 保留 0021+0022、`post-p1-open-items.md` 自动合并范围）与 git 实证一致。
- 归档 `test-output.txt` 含真实 TAP 输出（125 条 ok、Postgres 启停日志、`TEST_EXIT 0`），非伪造摘要。
- NOT RUN（镜像构建/部署/tag/生产 SSH/.env.prod/D1-3-OBS）与实际一致：`ap1-clean` 仍指 92f05d7，tag `ap1-92f05d7` 解引用 = 92f05d7，均未移动；无生产变更痕迹。
- 回归红灯披露诚实：push 触发的 regression 11 fail + 11 cancel，证据声明为既有失败且不在候选 diff——抽查证实 `flt-tool-cancel`/QMS MySQL 适配器/ReleaseManifest 相关文件 0 个出现在候选 diff；`fleet-v1.ts` 虽在 diff 中（+27/−4，心跳端点受众声明），但不含 `runtime_session_ref` 任何改动，证据解释成立。PR #4 CONFLICTING 与任务书预期一致，不作缺陷。

### 4. 缺陷分级

- P0：无。P1：无。P2：无。
- P3-1：任务书/口头声明的"提交全集"列原始 SHA（b3a3b5d…），分支实为 cherry-pick 后的新 SHA + 3 枚证据提交（共 8 枚）。证据文件已透明披露映射，不构成误导，但引用口径宜统一为"原始 SHA（分支 SHA）"。
- P3-2：归档 `tree-diff-vs-92f05d7.patch` 文件头含 UTF-8 BOM（Windows 写出所致），内容与实测 diff 逐字一致；对 `git apply` 类消费可能有影响，建议后续归档时去 BOM。

## 遗留（非本任务范围）

- 镜像构建、部署、tag 均为 NOT RUN，待 Human 验收后由 Manager 按证据 §镜像构建建议 从代码 tip `2967399` 构建。
- 既有回归红灯（flt-tool-cancel 等 22 条）非本候选引入，需主线另行处理。
