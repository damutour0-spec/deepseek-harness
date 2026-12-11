# C1 授权 B — 开窗前只读清闸（2026-12-07）

- 执行角色：EAAGP Ops/QA Agent（只读）
- Human 指令：**C1 B enforce 开窗前先做只读清闸，不改状态**
- 采集时刻：`2026-12-07T02:49Z–02:56Z`（10:49–10:56 +08），`T_clear = 2026-12-07T02:49:16Z`
- 仓库：`E:\work\deepseek harness`，开工时 HEAD **`ec31392`**（采集期间共享工作区分支已前进至 `6dbe390`，本报告提交在其之上；采集证据仍对应 `ec31392` 的同镜像部署）
- 治理面：`cocomao@10.0.6.185`；`deploy-governance-1`（镜像 `sha256:055be0b3…`，`2026-12-04T04:02:04Z` 启动，重启 0 次）、`deploy-postgres-1`（库 `mfg_governance`，70 条迁移）
- 生效模式：`RUNTIME_IDENTITY_MODE` / `AUTHZ_PEP_MODE` 均 **未设**（有效 `shadow`），`healthz=200`
- 边界：**仅 `SELECT`、匿名 `GET`、`docker inspect` / `exec date|printenv`**。未审批、未删行、未吊销、未激活、未重启、未改 `.env.prod`/compose。
- 证据包：服务器 `/opt/eaagp/evidence/c1-b-shadow/clearance/`（含 `SHA256SUMS`；文件清单见 §6）

## 0. 结论摘要

| 清闸项 | 结论 | 对 enforce 的影响 |
|---|---|---|
| 审批队列 | 物理 `PENDING=1`（`expires_at` 已过 5 天，API 投影为 `EXPIRED`）；`ACTIVATION_PENDING=24`（全部过期 4.0–8.7 天，关联对象已 `REVOKED`/`UNLISTED`）。**有效可激活审批 = 0** | 不阻断切换，但**先清计数**：否则面板/巡检把 24 条死审批当“待激活” |
| 节点普查 | `node.win.1` 在线（心跳/`last_seen` 采集时仍更新；RIT 7 天 192 次、TTL 1800s、02:54:25Z 准点续期）；`node-ui-verify-01` 为幽灵登记（空 `last_seen`、空证书指纹、能力 `[]`、RIT 签发 0 次） | 不阻断（`node.win.1` 可用）；幽灵节点需**正式处置**，无 HTTP 解登记端点（G-3） |
| 公钥端点 | 匿名 `GET /api/v1/runtime/identity/keys` → **401**（8080 与 4433 双路径一致，`healthz=200` 对照正常）。实现要求鉴权（全局 `onRequest`），契约未写明 | **不通过**：不能把 401 当“端点正常”。需**授权取数**（G-4） |
| 时钟 C1-FR-03 | 治理宿主 NTP 同步（`System clock synchronized: yes`）；容器与宿主同内核时钟（+181 ms，落在 411 ms 取样包络内）；**本机 vs 治理 = −0.659 s**（5 次中位，偏差界 ±0.235 s）≪ 60 s；`node.win.1` 本机时钟 **NOT AVAILABLE** | 不阻断 `node.win.1` 判定，但**节点侧时钟证据缺失**（G-5），不得用其他主机 0 秒顶替 |
| 裁定 | **先补证据（§3 keys 授权 + 节点侧 RIT/时钟）→ 再清计数（审批 25 行 + 幽灵节点）→ 最后 §3 enforce 窗口** | 当前**不建议**直接开窗 |

> 本次未执行任何状态变更。下文所有“建议”均为待 Human/Manager 授权的候选动作。

## 1. 审批队列盘点

### 1.1 口径

- 表：`mfg_governance.approvals`（SEC v2 审批），决策表 `approval_decisions`。
- “`ACTIVATION_PENDING`” 是 **`activation_state`**，不是 `status`：24 条均为 `status=APPROVED + activation_state=ACTIVATION_PENDING`（已批准、业务对象尚未由 MKT 激活）。
- `projectedStatus()`（[`sec-approvals.ts:167`](../../governance/src/sec-approvals.ts)）对 `status='PENDING' AND expires_at<=now()` **读取时投影为 `EXPIRED`**，但**不落库**；`POST /api/v1/approvals/expiry/sweep` 才写 `status='EXPIRED'`，且按设计由**部署方每 60 s 调用**（[`sec-approvals.ts:14`](../../governance/src/sec-approvals.ts)、[`:888`](../../governance/src/sec-approvals.ts)）。
- 本次实测：**30 天容器日志中 `/api/v1/approvals/expiry/sweep` 调用 = 0 次；无 cron；全库 `status='EXPIRED'` = 0 行**。因此物理行停留在 `PENDING`（G-1）。

### 1.2 状态计数（物理值）

| status | activation_state | 计数 |
|---|---|---|
| APPROVED | ACTIVATION_PENDING | **24** |
| STALE | PARAM_CHANGED | 7 |
| REVOKED | PARAM_CHANGED | 1 |
| PENDING | N/A | **1** |

> 7 条 `STALE` + 1 条 `REVOKED` 均为 `TEST_FIXTURE` 参数变更残留，不在本次清单内，仅计数留档。

### 1.3 逐条清单（25 条；tenant 均为 `tenant-a`）

时间均为 UTC。`link` = 关联业务对象当前状态（grant → `market_grant.status`，listing → `market_listing.status`）。`age` = 超过 `expires_at` 的天数（采集时）。

| # | approval_id | kind | subject_ref | requester | created | expires | status | activation | link | age(d) | 判定 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `apr.mwyrevdp.0cf1d83eba2f42d4` | market-listing-review | `lst_c6bd87bddb524396` | 刘国良 `00002018` | 11-27T09:08:58 | 11-28T09:08:58 | APPROVED | ACTIVATION_PENDING | UNLISTED | 8.7 | 过期残留；对象已下架，不可发布 → 需人工关单 |
| 2 | `apr.mwyrfxr3.679f4f4d71614c6e` | market-agent-grant | `agr.mwyrfxpv0d2614928b8b` | 黄国庆 `00001509` | 11-27T09:09:48 | 11-28T09:09:48 | APPROVED | ACTIVATION_PENDING | REVOKED | 8.7 | 过期残留；grant 已撤销，激活必 403 → 需人工关单 |
| 3 | `apr.mwyrkaas.8fab9929b5e34a20` | market-agent-grant | `agr.mwyrka9e79894f2ba37c` | 黄国庆 `00001509` | 11-27T09:13:10 | 11-28T09:13:10 | APPROVED | ACTIVATION_PENDING | REVOKED | 8.7 | 同上 |
| 4 | `apr.mwz1cs5c.74fd58401e4949f2` | market-listing-review | `lst_0293f6e616df41d4` | 刘国良 `00002018` | 11-27T13:47:16 | 11-28T13:47:16 | APPROVED | ACTIVATION_PENDING | UNLISTED | 8.5 | 过期残留；已下架 → 需人工关单 |
| 5 | `apr.mwz1d9y2.fe37c499659947fa` | market-agent-grant | `agr.mwz1d9wy0005ab324301` | 刘国良 `00002018` | 11-27T13:47:40 | 11-28T13:47:40 | APPROVED | ACTIVATION_PENDING | REVOKED | 8.5 | 过期残留；grant 已撤销 → 需人工关单 |
| 6 | `apr.mwz5hrrq.db27fff2bdf74b56` | market-listing-review | `lst_8bf510a41e064078` | 刘国良 `00002018` | 11-27T15:43:08 | 11-28T15:43:08 | APPROVED | ACTIVATION_PENDING | UNLISTED | 8.5 | 过期残留；已下架 → 需人工关单 |
| 7 | `apr.mwz5hrxo.8bbd6d55a47e47f3` | market-agent-grant | `agr.mwz5hrwo2614e3c9456f` | 黄国庆 `00001509` | 11-27T15:43:08 | 11-28T15:43:08 | APPROVED | ACTIVATION_PENDING | REVOKED | 8.5 | 过期残留；grant 已撤销 → 需人工关单 |
| 8 | `apr.mwz5icqn.fce23055023d400f` | market-listing-review | `lst_66f684960e8d4d61` | 刘国良 `00002018` | 11-27T15:43:35 | 11-28T15:43:35 | APPROVED | ACTIVATION_PENDING | UNLISTED | 8.5 | 过期残留；已下架 → 需人工关单 |
| 9 | `apr.mwz5icum.c04360c85eb747b0` | market-agent-grant | `agr.mwz5ictv2d8f7deb2883` | 黄国庆 `00001509` | 11-27T15:43:35 | 11-28T15:43:35 | APPROVED | ACTIVATION_PENDING | REVOKED | 8.5 | 过期残留；grant 已撤销 → 需人工关单 |
| 10 | `apr.mx2lujo2.776c7cd1bec04d59` | market-listing-review | `lst_8cd48c99c72c4303` | 刘国良 `00002018` | 11-30T01:44:16 | 12-01T01:44:16 | APPROVED | ACTIVATION_PENDING | UNLISTED | 6.0 | 过期残留；已下架 → 需人工关单 |
| 11 | `apr.mx2lujul.2fe9b0113c3049eb` | market-agent-grant | `agr.mx2lujt8159158286a54` | 黄国庆 `00001509` | 11-30T01:44:16 | 12-01T01:44:16 | APPROVED | ACTIVATION_PENDING | REVOKED | 6.0 | 过期残留；grant 已撤销 → 需人工关单 |
| 12 | `apr.mx2s7n9r.72af12dff47a4aed` | market-listing-review | `lst_03597950bd7c46c7` | 刘国良 `00002018` | 11-30T04:42:25 | 12-01T04:42:25 | APPROVED | ACTIVATION_PENDING | UNLISTED | 5.9 | 过期残留；已下架 → 需人工关单 |
| 13 | `apr.mx2s7nf2.0ad7405529bf448b` | market-agent-grant | `agr.mx2s7ndvff25e7accbf3` | 黄国庆 `00001509` | 11-30T04:42:25 | 12-01T04:42:25 | APPROVED | ACTIVATION_PENDING | REVOKED | 5.9 | 过期残留；grant 已撤销 → 需人工关单 |
| 14 | `apr.mx2td3fh.6bcaff2e03a7470e` | market-listing-review | `lst_8860e06110d74206` | 刘国良 `00002018` | 11-30T05:14:39 | 12-01T05:14:39 | APPROVED | ACTIVATION_PENDING | UNLISTED | 5.9 | 过期残留；已下架 → 需人工关单 |
| 15 | `apr.mx2tdj1b.2f9e74e26b874540` | market-listing-review | `lst_a3ca54dfd20a469e` | 刘国良 `00002018` | 11-30T05:14:59 | 12-01T05:14:59 | APPROVED | ACTIVATION_PENDING | UNLISTED | 5.9 | 过期残留；已下架 → 需人工关单 |
| 16 | `apr.mx2tdj6l.761670d9f5b04f5c` | market-agent-grant | `agr.mx2tdj5i205cb8b3a9fc` | 黄国庆 `00001509` | 11-30T05:14:59 | 12-01T05:14:59 | APPROVED | ACTIVATION_PENDING | REVOKED | 5.9 | 过期残留；grant 已撤销 → 需人工关单 |
| 17 | `apr.mx2thq2k.49f1a70eadbd4dc9` | market-listing-review | `lst_e91e496323064670` | 刘国良 `00002018` | 11-30T05:18:15 | 12-01T05:18:15 | APPROVED | ACTIVATION_PENDING | UNLISTED | 5.9 | 过期残留；已下架 → 需人工关单 |
| 18 | `apr.mx2thq8k.2ffbc52a216d4b0c` | market-agent-grant | `agr.mx2thq7hde6c28ac11c9` | 黄国庆 `00001509` | 11-30T05:18:15 | 12-01T05:18:15 | APPROVED | ACTIVATION_PENDING | REVOKED | 5.9 | 过期残留；grant 已撤销 → 需人工关单 |
| 19 | `apr.mx2uzbuc.df604c79728246c3` | market-listing-review | `lst_1f5d1a95650d46e8` | 刘国良 `00002018` | 11-30T05:59:56 | 12-01T05:59:56 | APPROVED | ACTIVATION_PENDING | UNLISTED | 5.9 | 过期残留；已下架 → 需人工关单 |
| 20 | `apr.mx2uzc3p.5f42b1ad2e7c44eb` | market-agent-grant | `agr.mx2uzc2p24d763542e65` | 黄国庆 `00001509` | 11-30T05:59:56 | 12-01T05:59:56 | APPROVED | ACTIVATION_PENDING | REVOKED | 5.9 | 过期残留；grant 已撤销 → 需人工关单 |
| 21 | `apr.mx2v4n2j.f18d32c1bc804a2f` | market-listing-review | `lst_82d574eda5bd44d9` | 刘国良 `00002018` | 11-30T06:04:04 | 12-01T06:04:04 | APPROVED | ACTIVATION_PENDING | UNLISTED | 5.9 | 过期残留；已下架 → 需人工关单 |
| 22 | `apr.mx2v4nbt.f4ab0018f5954a90` | market-agent-grant | `agr.mx2v4naq3e0e4bce9a32` | 黄国庆 `00001509` | 11-30T06:04:04 | 12-01T06:04:04 | APPROVED | ACTIVATION_PENDING | REVOKED | 5.9 | 过期残留；grant 已撤销 → 需人工关单 |
| 23 | `apr.mx41brqz.6d4616746a5343db` | market-listing-review | `lst_0a10a613a61b4420` | 刘国良 `00002018` | 12-01T01:45:20 | 12-02T01:45:20 | **PENDING**（投影 EXPIRED） | N/A | IN_REVIEW | 5.0 | **过期 + 四眼未完成（1/2）+ 测试夹具** → 需人工 reject/close，**不得批准** |
| 24 | `apr.mx5ixx4b.48a8f17292e649b6` | market-listing-review | `lst_ea9146dd4dfa4900` | 刘国良 `00002018` | 12-02T02:46:13 | 12-03T02:46:13 | APPROVED | ACTIVATION_PENDING | UNLISTED | 4.0 | 过期残留（四眼 2/2）；已下架 → 需人工关单 |
| 25 | `apr.mx5jmjan.3504407abfb94405` | market-agent-grant | `agr.mx5jmjad76099a2bc060` | 黄国庆 `00001509` | 12-02T03:05:22 | 12-03T03:05:22 | APPROVED | ACTIVATION_PENDING | REVOKED | 4.0 | 过期残留（四眼 2/2）；grant 已撤销 → 需人工关单 |

### 1.4 判定说明

1. **24 条 `ACTIVATION_PENDING` 全部不可达激活**：12 条 grant 已是 `REVOKED`（[`grant.ts:974`](../../governance/src/market/grant.ts) 直接 403 `GRANT_REVOKED`），12 条 listing 已是 `UNLISTED`（[`listing.ts:802`](../../governance/src/market/listing.ts) 要求 `IN_REVIEW`，否则 409）。它们是**已终止对象的审批残留**，不是“待上线业务”。
2. **24 条的 `expires_at` 均早于当前 4.0–8.7 天**，但 `expires_at` 只在 `PENDING` 阶段被 sweep / 惰性过期使用；**已 `APPROVED` 的激活路径不校验 `expires_at`**（[`grant.ts:1019`](../../governance/src/market/grant.ts)、[`listing.ts:823`](../../governance/src/market/listing.ts) 只校验 `status`/`activation_state`）。即“批准后无有效期上限”（G-2）。
3. **唯一条 `PENDING` 是 2026-12-01 的测试夹具**：`approval_decisions` 中仅 1 票 `APPROVE`（`00001509`，reason 明确写 `TEST_FIXTURE P1-BA-KD v2 activation`），`required_approver_count=2`，从未满足四眼；`expires_at` 已过 5 天。当前 API 读为 `EXPIRED`，物理仍 `PENDING`。
4. **处置建议（需人工；本次不执行）**：先由部署方按契约恢复 `POST /api/v1/approvals/expiry/sweep`（60 s）把 1 条 `PENDING` 落 `EXPIRED`；24 条 `APPROVED/ACTIVATION_PENDING` 需要一次**受控关单/归档**（新增维护动作或 SEC 人工流程），**不得**用批量 `UPDATE` 或 `DELETE` 清行，也不得为了方便去“批量激活”。

## 2. 节点普查

### 2.1 `node` 全表（2 条）

| id | tenant | status | last_seen | created | cert fingerprint | enrollment | capabilities | revocation_epoch |
|---|---|---|---|---|---|---|---|---|
| `node-ui-verify-01` | tenant-a | registered | **NULL** | 2026-11-19T01:26:04Z | **NULL** | enrolled | `[]` | 1 |
| `node.win.1` | tenant-a | registered | **2026-12-07T02:52:26Z** | 2026-11-19T02:43:08Z | `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A` | enrolled | `["knowledge.reference.v1","ontology.artifact.v1"]` | 1 |

### 2.2 运行时实例

| instance | node | runtime | version | status | accept_new_tasks | last_heartbeat |
|---|---|---|---|---|---|---|
| `dsh-ui-verify-01` | node-ui-verify-01 | dsh | — | `building` | false | **NULL** |
| `dsh.win.1` | node.win.1 | dsh | `0.2.2-rc.1` | `ready` | true | `2026-12-07T02:52:26Z`（与 `node.last_seen` 同秒） |

### 2.3 `node.win.1`（重点：保留并拉起）

| 项 | 值 |
|---|---|
| 心跳 | 采集期间持续更新：`02:49:11Z` → `02:52:26Z` → `02:55:41Z`；7 天 `runtime.node.heartbeat` 事件 23 154 条 |
| 注册/证书 | `registered` + `enrolled`，指纹 `C3:2B:…:CE:6A`（与 [恢复卡](node-restore-node-win-1-card.md) 记录一致），`revocation_epoch=1` |
| 能力 | `knowledge.reference.v1`、`ontology.artifact.v1`，与恢复卡验收项一致 |
| 工件 | `observed_artifact_id=ba.1795746714004`，digest `sha256:2bbf8084…`（T0 已验证与 `build_artifact`/`package_release` 一致） |
| 结论 | **保留并拉起：已在线**；不满足吊销条件（无证书异常、无跨租户、无撤销事实） |

### 2.4 `node-ui-verify-01`（重点：幽灵登记）

- `created=2026-11-19T01:26:04Z`，**`last_seen=NULL`、`runtime.last_heartbeat=NULL`、`dsh-ui-verify-01.status=building`（停留 18 天）**。
- **证书指纹为 NULL 但 `enrollment_status='enrolled'`**：mTLS 全局门按 `certificate_fingerprint` 反查节点（[`global-runtime-auth.ts:64`](../../governance/src/global-runtime-auth.ts)），NULL 永远匹配不到 → 该节点实际上**无法以节点身份认证，也无法申请 RIT**。
- **RIT 签发：全库 0 次，近 7 天 0 次**（“近 7 天无签发”成立），无任何 `runtime_audit_event` 关联该节点。
- 判定：**历史 UI 验证残留（幽灵节点）**，不参与 C1 B。建议 **正式解登记**（优先）或保留但显式排除于节点可用性统计；**不建议**对其做 RIT `revoke`（从未签发 token，epoch+1 只是装饰性变更，且会让 `revocation_epoch` 与证据更难对齐）。
- 约束：当前**没有节点解登记/吊销的 HTTP 端点**（`fleet-v1.ts` 只有 `POST /api/v1/nodes` 重登记、`GET`、心跳；RIT `revoke` 只改 epoch，不改 `node.status/enrollment_status`）。解登记需新增受控管理路径（G-3），不能靠直接 `DELETE`/`UPDATE` 处理。

### 2.5 RIT 签发摘要

| 指标 | 值 |
|---|---|
| 累计签发（全库） | **354**（`distinct jti` = 354，无重复 jti） |
| 近 7 天 | **192**，全部 `node.win.1`；`node-ui-verify-01` = **0** |
| 最近签发 | `2026-12-07T02:25:25Z`（`exp=02:55:25Z`）；**02:54:25Z 已续期**，`exp=03:24:25Z`（即 `exp−60s` 刷新，符合契约 §3.2） |
| TTL | 1799/1800 s 为主（101 + 86 条）；另有 179/180 s 共 5 条（历史短 TTL 样本） |
| audience / kind | `eaagp-gateway` / `node` |
| scope | `["qms.tool.invoke","mkt.session.read"]`（与预期一致） |
| resourceId | `dshres.tenant-a.node.win.1.dsh.win.1` |
| 签发失败 | 近 7 天 `runtime.identity.issue` 非 PERMIT = **0**；侧路非 PERMIT 事件 5 条（`RUNTIME_LEGACY_JWT_FORBIDDEN`×2、`KNOWLEDGE_ACCESS_DENIED`×1、`MANIFEST_ENTRY_MISSING`×1、`NO_MATCHING_POLICY`×1），与 RIT 签发无关 |
| 备注 | T0 记录的 `01:56:24Z` 同秒双 `jti` 仍存在（`rit_fZQw…` / `rit_XsH0…`，同 `exp`），疑似并发刷新重试；本次未复现新的重复对，仍建议 Architect 定性 |

**节点侧 `RIT ready`：NOT AVAILABLE。** 节点侧日志/进程不在可访问主机：本机 `C:\eaagp` 不存在，无 `resident.mjs` 进程；本地计划任务 `MfgDshNodeAgentResident` 指向仓库内 `node-agent\resident.mjs`，`LastTaskResult=267014`（已终止），非当前在线节点进程。需节点归属方补采（用户侧命令见 §5.2）。

## 3. 公钥端点（匿名只读请求）

### 3.1 实测

| 路径 | 请求 | 响应 |
|---|---|---|
| `http://127.0.0.1:8080/api/v1/runtime/identity/keys`（经 Caddy） | 无 `Authorization`、无客户端证书 | **401** `{"error":"unauthorized"}`，`content-length: 24`，无 `WWW-Authenticate` |
| `https://eaagp.lcetron.com:4433/api/v1/runtime/identity/keys`（TLS） | 同上 | **401**，`HTTP/2`，body 同上 |
| 对照 `http://127.0.0.1:8080/healthz` | — | **200**（排除网络/服务不可用） |

### 3.2 契约 / 代码口径

- 实现：`/api/v1/runtime/identity/keys` **不在**匿名前缀表内。匿名前缀仅 `/healthz`、`/admin`、`/auth/wecom/login`、`/auth/wecom/callback`（[`global-runtime-auth.ts:40`](../../governance/src/global-runtime-auth.ts)），其余一律先过全局 `onRequest`：mTLS 节点/服务 → 纯 Bearer RIT → human token，未通过即 401（同文件 `:65`、`:135`）。
- 路由注释明确“**认证由全局 onRequest 保证（mTLS 节点 / 服务 / human）**”（[`routes.ts:240`](../../governance/src/runtime-identity/routes.ts)）。
- 契约 §3.2 只给出 200 响应形状与轮换语义（[`phase2-p1-runtime-identity-audit.md:96`](../contracts/phase2-p1-runtime-identity-audit.md)），**未声明匿名可读，也未声明需鉴权** → 契约歧义（G-4），不是代码与契约的直接冲突。

### 3.3 判定

- **匿名访问 = 401，属实现的预期行为**（“公钥无秘密”不等于“匿名可读”）。**不记为通过**，也不据此判为实现缺口。
- **需授权取数**：用已 enrolled 节点 mTLS 证书或 human admin token 再取一次，记录 `kid/alg/publicKey/retireAt` 与 200 证据。示例（本次未执行）：

```bash
# A. 节点 mTLS（推荐：等价于节点侧取公钥）
curl -sS --cert node.crt --key node.key --cacert ca.crt \
  https://eaagp.lcetron.com:4433/api/v1/runtime/identity/keys
# B. human admin（短期 Bearer）
curl -sS -H "Authorization: Bearer <human-token>" \
  https://eaagp.lcetron.com:4433/api/v1/runtime/identity/keys
```

- **过渡证据（授权侧只读推导，不等于 HTTP 200）**：容器内由 `RUNTIME_IDENTITY_PRIVATE_KEY_FILE=/run/secrets/rit-private.pem` 导出 SPKI DER 取 sha256 前 16 hex，得 `alg=ed25519`、**`kid=rit_6f7c85af7276cf47`**（未打印任何私钥材料）。该值与 354 次签发所用的 active key 对应关系仍待授权 200 响应交叉确认。

## 4. 时钟（C1-FR-03）

要求口径：节点/治理面时钟偏移 **> 60 s** 会在 RIT 校验（`iat/nbf/exp`）上表现为 401（[`c1-enforce-readiness-package.md:326`](c1-enforce-readiness-package.md)）。

### 4.1 治理宿主 / 容器（同一时刻）

| 项 | 值 |
|---|---|
| 宿主 UTC | `2026-12-07T02:52:51.230Z` |
| 宿主时区 / RTC | `Asia/Shanghai (+0800)`，`RTC in local TZ: no` |
| NTP | `System clock synchronized: yes`，`NTP service: active`；`ntp.ubuntu.com`（stratum 2），jitter 13.988 ms，`PollInterval=34min` |
| 容器 UTC | `2026-12-07T02:52:52.369842815Z`（`/etc/timezone=Etc/UTC`） |
| 容器 − 宿主 | **+181.1 ms**，落在取样包络 411.5 ms 内 → 容器与宿主共用内核时钟，**无独立偏移** |

### 4.2 本机（Ops 工作站）vs 治理面

SSH 往返括取法，5 次（偏移 = 本机中点时刻 − 远端时刻；偏差界 = RTT/2）：

| # | RTT (ms) | offset (s) |
|---|---|---|
| 1 | 480.8 | −0.663 |
| 2 | 457.8 | −0.655 |
| 3 | 464.1 | −0.659 |
| 4 | 451.5 | −0.653 |
| 5 | 494.3 | −0.679 |

- 中位 **−0.659 s**，范围 −0.679…−0.653 s，平均 RTT 469.7 ms → 偏差界 **±0.235 s**。
- 结论：本机比治理面慢约 **0.66 s**，远小于 60 s；不构成 C1-FR-03 风险。（本机仅用于采集，不参与节点鉴权。）

### 4.3 `node.win.1` 本机时钟

**NOT AVAILABLE。** 节点执行主机不在本会话可访问范围（本机无 `C:\eaagp`、无 `resident.mjs` 进程），**不得用治理面/本机/其他主机的偏移（含 0 秒）顶替**。需节点归属方执行 §5.2 后回填。

## 5. 缺口清单与裁定建议

### 5.1 缺口

| # | 缺口 | 证据 | 影响 | 建议（需授权，本次未执行） |
|---|---|---|---|---|
| G-1 | **审批过期 sweep 未运行** | 30 天日志 sweep 调用 0；无 cron；`status='EXPIRED'` 0 行；`PENDING` 行过期 5 天 | 计数不可信、过期单永久停留 `PENDING` | 按契约恢复部署方 60 s sweep（属配置/调度变更，需变更单），再复核计数 |
| G-2 | **已批准审批无有效期上限** | 激活路径只校验 `status`/`activation_state`（grant.ts:1019 / listing.ts:823） | 24 条 4–8.7 天前的批准仍处 `ACTIVATION_PENDING`；幸而对象已终止，当前不可达 | Architect 定性：批准后是否应有独立激活有效期；如需，补契约与实现 |
| G-3 | **无节点解登记/吊销端点** | `fleet-v1.ts` 仅 create/list/heartbeat；RIT revoke 只改 epoch | 幽灵节点 `node-ui-verify-01` 无法经 API 正式处置；`enrolled` 却无证书指纹的不变量无人校验 | 增加受控管理路径 + 不变量校验；在裁决前先将其排除于统计/验收口径 |
| G-4 | **公钥端点匿名/鉴权契约未写明** | §3 实测 401；契约 §3.2 无鉴权声明；代码明确要求认证 | 无法证明“公钥可分发”，也无法判定 401 是否合规 | 补契约条款；用授权主体取 200 并记录 `kid/retireAt` |
| G-5 | **节点侧证据缺失** | 节点侧 `RIT ready` 日志、节点本机时钟、节点侧 401/证书错误日志均不可达 | C1-FR-03 与“RIT ready”只能间接证明（治理侧签发/续期） | 节点归属方按 §5.2 采集并回填 |
| G-6 | **同秒双 jti 待定性** | `01:56:24Z` 两条不同 jti、同 exp | 影响“refresh 失败 0”的口径 | Architect 判定是否属并发刷新重试 |

### 5.2 用户侧命令（节点归属方执行，回填本文件）

```powershell
# 1) 节点本机时钟 vs 治理面（C1-FR-03；三次取样）
w32tm /query /status
1..3 | ForEach-Object { (Get-Date).ToUniversalTime().ToString('o') }
# 与治理面同一时刻对比（治理面另开终端执行）：
#   ssh cocomao@10.0.6.185 "date -u +%Y-%m-%dT%H:%M:%S.%NZ"

# 2) 用 HTTP Date 头做粗校验（NTP 不通时；精度 ±1 s）
(Invoke-WebRequest -Method Head -Uri 'https://eaagp.lcetron.com:4433/healthz' -SkipCertificateCheck).Headers.Date
(Get-Date).ToUniversalTime()

# 3) 节点侧 RIT ready / 续期日志
Get-Content C:\eaagp\logs\resident.log -Tail 300 | Select-String -Pattern 'RIT|rit|identity|401|403|certificate'
Get-Content C:\eaagp\logs\node-agent.log -Tail 300 -ErrorAction SilentlyContinue | Select-String -Pattern 'RIT|identity'

# 4) 节点包/证书与系统任务
Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem' | Select-Object TaskName,State
(Get-ChildItem C:\eaagp\secrets).Name
```

### 5.3 裁定建议（顺序不可颠倒）

1. **先补证据**：G-4（授权取公钥 200 + `kid`）、G-5（节点侧 `RIT ready` + 节点时钟）、G-1（sweep 运行证据）。补不齐则 C1-FR-03 与“RIT ready/公钥分发”只能记 `NOT AVAILABLE`。
2. **再清计数**：G-1/G-2 的 25 行审批（人工关单/过期，不删行、不批量批准）；G-3 的幽灵节点处置；完成后重跑本清闸，目标 `PENDING=0`、`ACTIVATION_PENDING=0` 或每条都有业务理由。
3. **最后才进 §3 enforce 窗口**：以清闸后的新时刻为观测起点（不要沿用 T0 的 02:35Z，见 [T0 基线 §8](c1-b-t0-baseline-20261207.md)），并按降级/回滚预案执行。

> 本次只读清闸**不构成** enforce 放行结论；`node.win.1` 在线与 RIT 续期正常只是必要条件之一。

## 6. 证据与复现

服务器 `/opt/eaagp/evidence/c1-b-shadow/clearance/`（`cocomao` 可读，含 `SHA256SUMS`）：

| 文件 | 内容 |
|---|---|
| `sql/queries.sql` | 全部只读 SQL 原文 |
| `sql/approvals-queue.txt` | 25 条审批逐条 + 状态计数（机器可读 `|` 分隔） |
| `sql/nodes.txt` | node 普查 + runtime_instance + 逐节点 RIT/心跳 |
| `sql/rit.txt` | RIT 总量、TTL 分布、最近 10 次、逐日、非 PERMIT |
| `sql/rit-renewal-check.txt` | `02:54:25Z` 续期观测（`exp−60s`） |
| `keys/keys-anonymous-401.txt` | 401 全响应头/体 + 代码口径 + `kid` 只读推导 |
| `meta/clock-governance.txt` | 宿主/容器时钟、NTP、“同一时刻”括取 |
| `meta/identity.txt` | 镜像/容器/启动/重启/迁移/模式/healthz |
| `snapshot/clearance.json` | 机器可读快照（审批/节点/RIT/端点） |
| `README.md` + `SHA256SUMS` | 说明与校验和 |

关键校验和：

```
1d4d942d49129f24108108d6b80e053872bb37a488a431554ba273cb851092f7  sql/approvals-queue.txt
077a0826ea9bd1db5856d3afda6cc8bf6fc19c39235a0c5e1ccccd1d30bbaf88  sql/nodes.txt
e56f143666acc3426b8680259407b4209beb4e71682feafc03f49dbb81d36a5a  sql/rit.txt
52424c338e873ca9af92025bd4416195aa5f7b541ff47975d1ba7a6ac8a39a0e  sql/rit-renewal-check.txt
470aacefc9941995c14cd3b548ce86956a5ec04ef0a04dadeae2ba39e693a834  keys/keys-anonymous-401.txt
ce1b5bd342dc39e64d391177e25f8a81ae1019d217ae570070d218a1a89482dc  meta/clock-governance.txt
4dd7ed0e064a79cac8fd05cd657991b2e017528a3e3bfa7868345ee56d0ced16  meta/identity.txt
91fab7e0bf081da3a876d627147e48e901f78f1059b818909c9695e1a5acf103  snapshot/clearance.json
1427ea6ecefbad7920dd9e23573235a393fb0d17c21afa35b044ddc5d26be731  README.md
ed2e233aaef2cf6cef3070366d1b643be23052ad1af1eca51c57844b41c179f6  sql/queries.sql
```

复现方式见证据包 `README.md`；全部为 `SELECT`、匿名 `GET` 与 `date/inspect`，无写入。

## 7. 明确未做 / 限制

- **未审批、未拒绝、未删除审批行、未吊销、未激活、未修改任何业务/治理数据**；未改 `.env.prod`/compose/`MARKET_*`；未重启容器。
- 公钥端点**未取得 200**（匿名 401），`kid` 来自容器内只读推导，**不等于** HTTP 端点验证。
- `node.win.1` 的节点侧 `RIT ready` 与**本机时钟 NOT AVAILABLE**；未用治理面或本机偏移顶替。
- 未做节点解登记/吊销、未做回滚演练、未取得 Human 授权 C。
- 采集期间计数持续增长（心跳/审批），跨文件数值以各自 `collected_at_utc` 为准。
