# Task Order C1-CANDIDATE：干净候选构建（AP-1 基线 + G1-B/G1-OL）

你是本任务的 Full-stack Developer（Grok）。目标：为 C1 Enforce 准备干净的生产候选代码线，**只构建与验证，不部署**。

## 背景

- 生产当前镜像对应 `ap1-clean` = `92f05d7`（tag `ap1-92f05d7`），它是干净候选：相对生产基线仅含 v64 + G-F1 + G-F2，revert 掉了 G1-B/G1-OL/D1-3-OBS。
- C1 的 AC7-03 要求镜像含 G1-B/G1-OL 代码（`dist/runtime-identity/audience-registry.js` 等）。Human 已决定：新候选 = AP-1 候选基线 + 仅 G1-B/G1-OL（含其 2026-12-02 followup 修复），不带入 D1-3-OBS 或其他未批代码。

## 红线

- 不部署、不 SSH 生产、不碰 `.env.prod`/生产密钥；不 amend/force-push 已 push 历史；不动 `ap1-clean` 分支和 tag 本身。

## 要求

1. **提交选择**：从 `92f05d7`（ap1-clean）切新分支 `feat/c1-clean-candidate`。用 git log/show 核实 G1-B（文档记载 `b3a3b5d`）、G1-OL（`2c73c65`）及 G1-OL followup（`3abd76f`，O-2/R-1/R-2 修复）的原始提交，逐个 cherry-pick 或等效 re-apply；若提交选择有歧义（如 G1-B 实际为两个提交），以代码事实为准并在报告中说明所选提交全集。冲突停止并报告，不强解。
2. **范围证明**：产出相对 `92f05d7` 的完整 tree diff 报告——只应新增 G1-B/G1-OL 相关代码与测试（runtime-identity、audience-registry、audit-input 等及其测试），不得混入 D1-3-OBS（knowledge relevance 监控）或其他内容。
3. **验证**：在 worktree `governance/` 下执行 `tsc -p tsconfig.json --noEmit`（须 exit 0）+ G1-B/G1-OL 相关套件（g1b-* 5 个、p17-rit-pep、p1-7b-bearer-rit、p1-16-qms-mcp-http、p1-runtime-resolve），记录真实结果。注意本机 Git Bash 须 `export PATH="/c/Program Files/nodejs:$PATH"` 使用 Node 24。
4. **证据归档**：`.tasks/in-progress/C1-CANDIDATE/` 下 task-order.md（本 spec 全文）+ candidate-evidence.md（所选提交清单及理由、tree diff 统计与全文链接、测试真实输出、镜像构建建议、NOT RUN 清单、回滚方式）。
5. 本任务不构建镜像、不部署、不打 tag（tag 由 Manager 在 Human 验收后处理）。

## 边界与授权

- 只在本 worktree 工作；允许修改：新分支的代码（cherry-pick 范围）与 `.tasks/in-progress/C1-CANDIDATE/`；
- 已授权：commit 并 push 新分支到 origin，开 PR 到 `feat/eaagp001-ontology-skill`（供评审追溯，合并与否由 Human 定）。禁止其他写操作；
- 最终报告：所选提交全集、范围 diff 结论、测试结果、PR 链接、证据路径、NOT RUN 清单。你拥有该 PR 直到 ready（关注 checks/review 并修复）。
