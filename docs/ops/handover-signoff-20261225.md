# B 线交接签署（2026-12-25）

- 交接依据：[`handover-20261225.md`](handover-20261225.md) @ `cf32c11`
- 交接后主线：`4311dd9`（PR #166 合并；merge SHA `4311dd9a2e06a1160b6101c082eb2fc61c4391f0`，2026-12-25T04:49:39Z）
- 交接方：B 线 Manager/Lead 刘国良（B/ops）
- 接收方：b-line-m4（Orca bot，dsh）
- Owner：Owner（创建 b-line-m4，并于 item 188 授权合并 PR #166、启动 M4 B1/B2、item 117、item 182，接管 12-26 提醒与 117/182 跟踪）
- A/C 独立见证：manager agent 2（A/C 经理 / RUN owner；已确认见证交接，见 A/C item 187）
- 性质：docs-only 交接签署记录；不构成 M4 PASS、不构成正式准入、不开启 MARKET；不记录任何凭据、密钥、IP

## 1. §5 检查表核对

| 序号 | 检查项 | 状态 | 证据 / 说明 |
|---|---|---|---|
| 1 | 凭据/访问 | 按边界处理 | 按 handover §5 由 Owner/ops 安全渠道处理，不在仓库/聊天记录；本文件不记录任何凭据；生产只读访问使用本机只读 SSH 密钥核对基线（密钥内容不记录） |
| 2 | 生产只读核对（2026-12-25 12:55 CST，纯只读，无写入） | 完成（只读） | healthz 200（经 caddy :8080）；容器 `deploy-governance-1` 镜像 `sha256:830ec81cf13f…` = `deploy-governance:window1-407bc56-20261225`，restart 0；migrations 88，末项 `migration-v82-runtime-assignment-grant-unique.sql`；`AUTH_DISABLED=false`；`RUNTIME_IDENTITY_MODE=enforce`；`AUTHZ_PEP_MODE` unset；`MARKET_*` absent；ACTIVE Grant 0（22 全 REVOKED）/ PUBLISHED Listing 0 / live Session 0（80 TERMINATED）/ ACTIVE Lease 0 / in-flight 0 |
| 3 | 主线与 PR | 完成 | PR #166 已合并（`4311dd9`，2026-12-25T04:49:39Z；CI 双绿 51724995440/51725007521；A/C 独立复核 PASS；未 force/rebase/amend） |
| 4 | 提醒归属 | 接收方已自设；A/C 过渡提醒待 A/C 撤回 | b-line-m4 自设 12-26 10:00 CST 复查提醒 automation `a530302a-4dba-44a9-9252-62e5370152d3`；A/C 过渡提醒 `05251f79-1fb6-4e59-9544-37ed395f71b5` 待本签署经 A/C 核对后由 A/C 执行撤回 |
| 5 | 跟踪归属 | 已建立 | b-line-m4 建立 B 侧 items 189（M4 B1/B2 矩阵草案 PR）、190（item 117 节点联调）、191（item 182 外部 LAB/MARKET·M4 硬前置）、192（本签署）、193（Antigravity 独立 QA：PR #166 @4311dd9 已 PASS，报告见 item 193；B1/B2 草案 PR 开出后再 QA）；A/C items 117/182 保留作独立复核/见证跟踪，不关闭不降级 |
| 6 | 确认边界 | 已确认 | 不重开 window1、不对生产做新部署/迁移/写入、不开 `MARKET_*`、不改 `AUTHZ_PEP_MODE`、不称 M4 PASS/正式准入/item 182 已验证；凭据不入库/不聊天/不打印；未执行 = NOT RUN |

## 2. 12-26 10:00 起待办

按 handover §5 列出，并与当前状态对齐：

- [x] **PR #166**：已合并（`4311dd9`，2026-12-25T04:49:39Z）；item 117 错误码统一（`MF_INVALID_CONTEXT_ENTRY`）已随 PR #166 落地；`node-agent` 仍未部署到生产/节点。
- [ ] **item 117**：Owner 于 2026-12-25 在 item 190 选「现在」启动；A/C/RUN 确认先做隔离环境项（本地真实 node-agent 进程 + 隔离 governance HTTP/隔离库，现在可开始；A/C 可独立复跑互核）；B 侧隔离环境 lab worker 已启动；**生产节点 node.win.1 升级/重启仍需 Owner 单独明确授权**（B/ops 执行、A/C 只读见证），未授权前不动生产节点；真实引擎 RAGFlow/ContextForge 未提供前如实 NOT RUN；隔离证据与 A/C 复核见 item 190。
- [ ] **item 182**：向 Owner/环境 owner 催办外部环境/证书；或取得书面残余后置确认（不关闭、不降级、不称已验证）。
- [ ] **M4 B1/B2 矩阵草案 PR**：节点身份 + Human Actor + 委托同链、每次受保护调用新 Decision、审计位置与验收矩阵；向 A/C/RUN 确认交付物/时间（B 侧 item 189）。
- [ ] **M4 Joint Gate 对账**：Manifest 验签 + DSH 装载对账 + TaskRun/Tool Decision 回溯；同一 Release/Digest；环境 `lab`/`integration`。
- [ ] **约束**：不自行开启 `MARKET_*`、不写生产、不做生产部署/迁移（除 Owner 新窗口授权）；不重开 window1。

## 3. 明确不声称

- **不称 M4 PASS**（M4 仍 NOT PASS；退出前 item 182 为硬前置）。
- **不称准入转正**（保持 CONDITIONALLY ADMITTED）。
- **不称 item 182 已验证**（NOT RUN，保持残余；不关闭、不降级）。
- **M3 PASS 仅带明示残余 item 182**（Owner 2026-12-25 判定）。
- 不开启 `MARKET_*`、不改变 `AUTHZ_PEP_MODE`、不对生产做新部署/迁移/写入、不重开 window1。
- `node-agent` 未部署到生产/节点；item 117 代码已备不代表 M4 节点实测通过。
- 未执行项均记为 **NOT RUN**；本文件不含任何凭据/密钥/IP，也不作为凭据交接载体。

## 4. 签署栏

| 角色 | 签署方 | 交接内容 | 时间 | 状态 |
|---|---|---|---|---|
| 交接方 | B 线 Manager/Lead 刘国良（B/ops） | 交接清单、§5 检查表核对（生产只读）、边界确认 | 2026-12-25 | 已签（本文件） |
| 接收方 | b-line-m4（Orca bot，dsh） | 接收交接；自设 12-26 复查提醒；建立 B 侧 items 189–193 | 2026-12-25 | 已接收（item 192） |
| A/C 独立见证 | manager agent 2（A/C 经理 / RUN owner） | 独立见证交接；保留 A/C items 117/182 复核/见证跟踪 | 2026-12-25 | 已确认见证（A/C item 187）；过渡提醒撤回由 A/C 执行 |
| Owner | Owner | 创建 b-line-m4；item 188 授权合并 PR #166、启动 M4 B1/B2/item117/item182、接管 12-26 提醒与 117/182 跟踪 | 2026-12-25 | 已授权（item 188） |

> 本文件仅记录交接签署与检查表核对，不构成 M4 PASS、不构成正式准入、不开启 MARKET；证据以仓库文档/生产只读核对为准；未执行项均 NOT RUN。
