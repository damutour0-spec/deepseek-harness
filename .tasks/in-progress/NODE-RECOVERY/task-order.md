# Task Order

## 1. 基本信息

- Task ID：NODE-RECOVERY
- Title：node.win.1 生产节点恢复运行
- Status：BLOCKED
- Priority：P0
- Requirement IDs：节点心跳 / RIT / 生产目录恢复
- Background：Human 决定暂缓 C1，先恢复 node.win.1。盘点时生产目录 `C:\eaagp` 不存在，本机无 node-agent 进程。
- Objective：用既有生产身份恢复 node.win.1 常驻进程，并留下可复核证据。不得伪造心跳或 RIT，不得用实验室配置顶替。
- Human Approver / Approval Date：Human，2026-12-05（暂缓 C1，先恢复节点）
- Manager / Integration Owner：Orca coordinator `290fab1c-5063-49e0-8c6f-e7450e72e484`
- Developer / Execution Platform：Grok，本机 Windows，worktree `node-recovery`
- Base Commit / Branch / Worktree：`1824527` / `damutour0-spec/node-recovery`

## 2. Demo Scenario

- 用户与前置条件：生产节点机应有 `C:\eaagp`、已 enrolled 的 mTLS 身份，以及与治理面 `key.d21428fa20f92e7c` 对应的资源私钥。
- 演示步骤：材料齐备后重建目录、启动 resident、观察日志与治理面 `last_seen`。
- 预期可见结果：`last_seen` 按心跳间隔持续前移，新的 `HEARTBEAT_ACCEPTED` 与 `runtime.identity.issue` PERMIT，`drift=false`，`accept_new_tasks=true`。
- 需要证明的权限、持久化或运行事实：mTLS 指纹与 `node.certificate_fingerprint` 一致；RIT scope 含 `qms.tool.invoke`；exp 落在申请的 TTL 内。
- UI / Demo / 文档参考：`docs/ops/p1-19-node-rit-client.md`，`docs/ops/2026-11-26-node-attestation-repair.md`

## 3. Task Checklist

- [x] 材料盘点（只读）
- [x] 恢复方案与 owner 缺口清单
- [ ] 重建 `C:\eaagp` 并启动节点（材料不齐，未执行）
- [ ] RIT ready / 心跳持续更新 / 新签发审计（未启动，不能记为通过）
- [x] 证据：本目录 `task-order.md` 与 `recovery-evidence.md`
- [ ] UI：不适用

## 4. 技术边界

- 主责目录：本机 `C:\eaagp`（本次未创建）；证据只写入 `.tasks/in-progress/NODE-RECOVERY/`
- 禁止修改目录：治理面配置、数据库、cron；实验室节点配置不得写入生产目录
- 允许变化的 API / Schema / 事件 / Artifact / 权限：无
- 必须先更新的 ADR / 契约：无
- Dependencies / 外部条件：owner 提供资源私钥，并确认可否把治理主机上已注册的节点客户端证书装回本机
- Environment：节点机 `DESKTOP-FM5A8SQ`；治理面 `10.0.6.185`，镜像 `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`

## 5. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | 材料 | 生产证书/密钥来源标明，实验室材料不进入生产链路 | 只读盘点 | `recovery-evidence.md` §1 |
| AC-2 | 启动 | resident 进程与日志中的 RIT ready | 未执行 | 启动后补日志摘要 |
| AC-3 | 心跳 | `node.win.1.last_seen` 连续更新，新增 `HEARTBEAT_ACCEPTED` | 只读 SQL | 本次仅有停滞后的单次突发，见 §4 |
| AC-4 | RIT | 新 `runtime.identity.issue` PERMIT，scope 含 `qms.tool.invoke`，exp 在 TTL 内 | 只读 SQL | 见 §4，不能算本任务恢复成功 |
| AC-5 | 实例 | `drift=false` 且 `accept_new_tasks=true` | 只读 SQL | `desired_release_id` 为空，计算 drift 为 false |

## 6. Deliverables 与验证命令

- 代码与 Migration：无
- 文档与 ADR：`.tasks/in-progress/NODE-RECOVERY/`
- Demo 与报告：`recovery-evidence.md`
- 验收命令：材料未齐，节点未启动。治理面查询保持只读。

## 7. 风险、未覆盖项与回滚

- Known Risks：没有资源私钥就启动会生成新的 Ed25519 密钥；若带上 `SESSION_RESOURCE_ID`，复证会与已登记的 `key.d21428fa20f92e7c` 不一致。当前 attestation 仍 VALID 至 2026-12-05 16:49:47Z。
- Explicitly Out of Scope：C1 enforce、治理面配置/数据库修改、改实验室计划任务、自签生产证书。
- Evidence Limits：Caddy 未记录真实客户端 IP。08:04:27Z 的心跳突发不是本任务进程发出的，来源未定位。
- Rollback：本次未改生产目录、未改计划任务、未改治理面，无运行态回滚。

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-12-05 | BLOCKED | Grok | 盘点与方案已写。等待 owner 补充资源私钥，并确认节点客户端证书从治理主机装回。未启动。 | `recovery-evidence.md` |
