# Task Order C1-IMAGE：候选镜像构建 + 部署包（不部署）

- 角色：Full-stack Developer（Grok）
- 状态：本单只构建候选镜像并写部署包。**不部署、不接触生产。**
- 记录日期：2026-12-03（Asia/Shanghai）

## 输入

- 部署源：tag `c1-56a231b`（= `92f05d7` ap1-clean + 仅 G1-B/G1-OL，已经 Human A4 验收）。worktree 基于 `feat/c1-clean-candidate`（HEAD 应等于 tag）。
- 参考既有做法：`docs/ops/ap-1-candidate-release.md`（AP-1 净源构建、digest 记录、R1/R2 验证方式）、`docs/ops/ap-1-deploy-package.md`、`docs/ops/c1-enforce-readiness-package.md`（§4.1 AC7、§6.4 R4 镜像回滚、§9 preflight）。

## 红线

- 不 SSH 生产、不读写 `.env.prod`、不使用真实生产密钥；不部署、不打新 tag、不动 ap1-clean 与 ap1-92f05d7；
- 不 amend/force-push 已 push 历史。

## 交付物

1. **净源构建**：从候选构建 linux/amd64 governance 镜像（本机 Docker；构建方式与 AP-1 一致，参考 `deploy/` 内 Dockerfile/脚本）。记录：源 commit/tag、commit tree、净源 archive sha、镜像 digest、base 镜像、构建命令。镜像保留在本机，不 push registry（除非既有流程要求，若有先报告）。
2. **构建验证**：本地起容器做最小验证——healthz 200、`/app/dist/runtime-identity/audience-registry.js` 存在（G1B_CODE=yes）、启动无注册表断言错误；用测试 PG（不起生产库）。记录真实输出；无法执行的部分标 NOT RUN。
3. **部署包** `.tasks/in-progress/C1-IMAGE/deploy-package.md`：含镜像 digest、部署步骤（镜像到生产的方式与既有 AP-1 流程一致）、窗口前 preflight（C1 §9）、部署后 AC7 验证清单引用、R4 镜像回滚（旧镜像 tag 备份、恢复步骤）、停止点。明确标注：部署与 enforce 开窗是两个独立授权点。
4. **证据**：`.tasks/in-progress/C1-IMAGE/` 下 task-order.md（本 spec）、build-evidence.md（构建/验证真实输出摘要、digest 全集、NOT RUN 清单）、原始日志。

## 边界与授权

- 只在本 worktree 与本机 Docker 工作；允许新增 `.tasks/in-progress/C1-IMAGE/` 与构建所需临时脚本（deploy/lab/）；
- 已授权：commit 并 push 分支（基于 feat/c1-clean-candidate 的文档/证据提交）到 origin，开 PR 到 `feat/eaagp001-ontology-skill` 供追溯。禁止部署、禁止生产操作；
- 最终报告：镜像 digest、最小验证结果、部署包路径、PR 链接、NOT RUN 清单。

## 执行时的源状态（2026-12-03）

开工时本 worktree 分支 `c1-image` 的 HEAD 是 tag 的父提交 `f59e60c`（`origin/feat/c1-clean-candidate` = tag `c1-56a231b` = `56a231b`）。两提交的 `governance/` tree 相同（`8641bfde`）。镜像按 AP-1 方式从 **tag** 做 `git archive`，不用工作区。证据提交再快进到该 tag 之上。
