# Task Order C1-AC8-DRILL：非生产回滚演练 + 测试矩阵复跑

你是本任务的 Full-stack Developer（Grok）。任务为 C1 Enforce 的生产前置准备，全部在本地隔离环境执行，**严禁触碰生产**。

## 红线

- 不得 SSH 或访问生产主机 10.0.6.185；不得读取/修改任何 `.env.prod`、生产密钥、证书私钥、真实 token；
- 只使用测试密钥、测试 PG、本地 Docker；
- 不得 DROP 任何生产相关物；不 amend/force-push 已 push 历史。

## 必读

worktree 内 `docs/ops/c1-enforce-readiness-package.md` 的 §4.2（AC8）、§5（测试矩阵）、§6（回滚 R1/R4、回滚验证）、§9（preflight 口径）、§11（测试矩阵复跑清单）。

## 环境注意

- 本机 Git Bash 的 PATH 会先命中腾讯目录的 Node 16（太老，跑不了本项目）。所有 node/npm 命令须显式使用 Node 24：`export PATH="/c/Program Files/nodejs:$PATH"`。
- 本地有 Docker Desktop 可用；若 Docker 不可用，隔离 PG 可用项目既有测试基建（参考 package.json 的 test 脚本）替代，并在报告中说明。

## 交付物

1. **测试矩阵复跑**：在当前 worktree `governance/` 下复跑 §11 的 9 个套件 + `tsc -p tsconfig.json --noEmit`，记录真实输出。套件：g1b-endpoint-audience-registry、g1b-audit-input-bounds、g1b-audit-denial-correlation、g1b-o7-max-param-length、g1b-hasroute-failclosed、p17-rit-pep、p1-7b-bearer-rit、p1-16-qms-mcp-http、p1-runtime-resolve。任一失败如实记录，不得隐藏。
2. **AC8 非生产回滚演练**：在本地隔离环境复刻 R1 回滚流程（§6.2/§6.3）：
   - 装配：本地起隔离治理服务（测试 PG + 测试密钥），初始为 shadow（RUNTIME_IDENTITY_MODE 未设置），记录基线 env 指纹；
   - 变更：仅新增 `RUNTIME_IDENTITY_MODE=enforce` 一行（本地测试 env，非生产文件），重启生效，printenv 核对精确值（防拼写回退 shadow）；
   - 演练前验证：矩阵中可在本地执行的负向用例（如 B1/B2 的 mTLS 无 RIT → 401、B0 全局门用例），用测试证书/测试 RIT；
   - 回滚：按 R1 恢复 env（删除该行/恢复备份），重启，验证 AC8-05（printenv 为空回默认 shadow）、AC8-06（mTLS 无 RIT 心跳恢复 200、带 RIT 仍 200、审计 shadowFolded=true）、healthz 恢复、耗时记录（目标 ≤15 分钟）；
   - 逐项对应 C1-AC8-01…08 给出 LAB 证据（AC8-07 无 DB 回退也核对）。
3. **证据归档**：`.tasks/in-progress/C1-AC8-DRILL/` 下写 task-order.md（本 spec 全文）与 execution-evidence.md（含每步命令、真实输出摘要、LAB 标注、逐项 AC8 判定、NOT RUN 清单、回滚方式），原始日志放同目录 logs/。
4. 未执行项一律标 NOT RUN / LAB，不得把本地结果表述为生产验收。

## 边界与授权

- 只在本 worktree 工作；允许新增/修改 `.tasks/in-progress/C1-AC8-DRILL/` 与为演练必需的本地测试脚本（放 `deploy/lab/` 新目录，不动既有 deploy 脚本）；
- 已授权：commit 并 push 分支到 origin，开 PR 到 `feat/eaagp001-ontology-skill`。除此之外的合并/发布/生产操作一律禁止；
- 完成后以最终报告返回：测试复跑结果、AC8 逐项判定、PR 链接、证据路径、NOT RUN 清单。你拥有该 PR 直到 ready（关注 checks/review 并修复）。

## 执行约束（本 worktree）

- 执行人：dispatched worker，Orca session `orca_session_id:4d88e583-eac3-4068-891f-c4e3d0f99189`，task `task_b5125f295411`。
- 本文件是任务规格归档，不是生产变更单，也不是 AC7/AC8 生产验收。
