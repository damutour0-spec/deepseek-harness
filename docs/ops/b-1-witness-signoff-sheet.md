# B-1 部署前见证人签署单（C-6 / C-5）

- 变更：B-1 节点会话发现专用路由 + policy + 节点切换 `SESSION_PENDING_ROUTE=nodes`
- 窗口：2026-12-09 14:00–15:30 CST
- 执行人：刘国良（00002018）
- 见证人：**黄国庆（00001509）**
- 性质：**开窗前准备就绪确认**，不是执行结果；签后 C-6 闭合
- 签署方式：本人勾选 + 签名/工号/时间；或企业微信书面确认（截图/邮件）
- 禁止：代签、未核对即签

## 核对项（逐项勾选）

| # | 核对项 | 期望/证据 | 确认 |
|---|---|---|---|
| W-0 | 范围与边界 | 仅 B-1；不改 MARKET_*；AUTHZ_PEP_MODE 保持 shadow | [ ] |
| W-1 | R 冻结 | tag `b1-r-0235596` → `0235596`；archive `bfeea409…` | [ ] |
| W-2 | 部署包口径 | V9 human=403；V10=NO_MATCHING_POLICY；T_switch 唯一；日志判据已修 | [ ] |
| W-3 | policy SQL | sha `ba4b2dd8…dd29`；唯一行 `node.win.1 / market-session:* / mkt.session.read / allow`；幂等；禁 market:*；selftest 13/13 | [ ] |
| W-4 | 节点包 | `eaagp-node-pkg-1.0.0-p1-25-b1.zip` sha `da353ff1…67ccb`；verify 15/15；HTTP 200 | [ ] |
| W-5 | 企业 CA 连通 | node.win.1 探针 PASS：HTTP 200、TLSv1.3、client cert SENT/AUTHORIZED=true、ERROR none | [ ] |
| W-6 | 回滚演练 | C-5 LAB：R1 163ms、R3 4.385s、healthz 恢复、逐字节恢复 | [ ] |
| W-7 | 备份/回滚 | B0 备份、旧镜像 `055be0b3…`、R1–R4 步骤、停止点 S0–S9 | [ ] |
| W-8 | 证据完整性 | `docs/ops/evidence/b-1-*`、SHA256SUMS 校验通过 | [ ] |
| W-9 | 窗口前未变更 | 未部署、未写库、未改 env/compose、未切节点 | [ ] |

## 见证人结论
- [ ] 同意：以上准备就绪，允许按 2026-12-09 14:00 窗口执行
- [ ] 不同意/保留意见（请写明）：

见证人签名：____________________  
工号：00001509  
日期/时间：____________________  
企业微信确认附件：____________________

## 签署状态（2026-12-08 14:40 CST）

- Human（li）于 2026-12-08 14:40 转达：**已与黄国庆（00001509）逐项确认 W-0…W-9，黄国庆同意 2026-12-09 14:00 窗口**。
- 记录方式：**Human 转达确认（attested relay）**；正式签名/企业微信截图作为附件补入本单。
- C-6 状态：**CLOSED（Human-attested relay）**；C-5 见证签署同步记录。
- 约束：若窗口当天 W-9（状态未变）不成立，见证人需重新确认；本记录不替代 QA/SEC 复核或生产准入。


## 关联证据
- `docs/ops/b-1-deploy-package.md`
- `deploy/b-1-apply-policy.sql`、`deploy/b-1-policy-selftest.mjs`
- `docs/ops/evidence/b-1-node-pkg-20261208/`
- `docs/ops/evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt`
- `docs/ops/b-1-lab-drill-20261209.md`

## 备注
- 本签署不替代 QA/SEC 复核，也不构成生产准入；AC7/AC8 生产验收仍在窗口后。
- 若窗口当天状态变化，W-9 需重新确认。
