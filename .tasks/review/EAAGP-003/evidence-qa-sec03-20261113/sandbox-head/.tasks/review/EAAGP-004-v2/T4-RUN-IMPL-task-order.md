# Task Order: T4-RUN-IMPL（节点执行模型实现）

- 状态：DRAFT（Manager 起草，**待 Human 审批**）
- 来源：`decisions/task-cards-2026-11-13.md` §B（TC-RUN-04~08）
- 依据：H-12、H-13、D-1、D-2、ADR-0012、四项实测 PASS（T-1~T-4）
- 主责：RUN（Developer 主责 + 集成）

## 范围

| 卡 | 内容 | 代码落点 |
|---|---|---|
| TC-RUN-04 | 去掉暂停：`/pause`、`/paused` → 409 `PAUSE_NOT_SUPPORTED`；`pauseTask` 明确报错 | `governance/src/fleet-v1.ts`、`dsh-sdk-adapter.ts` |
| TC-RUN-05 | 每任务一进程：`ensureDsh()` 单例 → 按 taskId `rpcClients` Map；任务结束关闭本任务进程 | `node-agent/node-agent.mjs` |
| TC-RUN-06 | SP1 停止标志：`tools.guard` 检查 `<STOP_FLAG_DIR>/<sessionId>.stop`，拒绝新调用、在途跑完 | `bundles/permission-pep/index.js`、node-agent |
| TC-RUN-07 | Windows 整树：`killProcessTree()` 用 `taskkill /T /F` | `node-agent/node-agent.mjs` |
| TC-RUN-08 | SP2 超时升级：`shutdown` → 等 grace 10s → 未退则 taskkill | `node-agent/node-agent.mjs` |

> **覆盖边界（2026-11-13 Human 复核校正）**：本 Task Order 只覆盖「底层函数 + 409」；**取消链路（SP1 触发 → 升 SP2 → 杀树）、按并发上限并行、进程隔离/超时/杀树测试**由 **TC-RUN-09**（2–3 人日）另行完成。**TC-RUN-05/06/08 不标完成**。

## 负责目录 / 禁止修改

- **负责**：`node-agent/`、`governance/src/fleet-v1.ts`、`bundles/permission-pep/`、`dsh-sdk-adapter.ts`
- **禁止**：契约文件、PD 设计稿、其他模块代码

## 验收命令

- `node-agent` 测试 26/26（含新增 `pep-stop-flag.test.mjs`）
- `governance` `tsc --noEmit` 0
- 语法 check 0

## 证据

- 测试日志、tsc 输出、链接检查

## 回滚

- 未 commit，回滚 = 丢弃工作区改动

## 风险（重要）

- `bundles/permission-pep/index.js` 混有其他任务的历史未提交改动 → **必须先隔离**，只保留 stop-flag 相关 diff；
- 多 agent 并行改同一 worktree → 需在独立分支/隔离后提交。

## 审批

- Human 审批：**✅ 同意（2026-11-13，全按推荐）**
- 批准范围：仅「底层函数 + 409」；取消链路/并行/测试由 TC-RUN-09 补齐。
