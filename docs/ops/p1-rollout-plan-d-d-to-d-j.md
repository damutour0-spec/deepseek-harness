# P1 上线/切换计划 v1.0（D-D～D-J 决策落实）

- 日期：2026-11-26
- 决策人：Human（2026-11-26「D-D D-E D-F D-G D-H D-I D-J 按你的建议」）
- 执行：Manager（部署/运维）+ 节点机操作（Human）+ ERP 侧（Human/ERP 管理员）
- 依据：`EAAGP-PHASE2-P1-方向决策稿-v1.0.md`、P1-9 验收计划、QA 横向验收记录

## 0. 总原则
- 先代码收口（P1-10 + QA 复验）→ 再生产部署 → 再节点恢复/升级 → 再切换（enforce/灰度）→ 最后 P1-9 真机
- 每一步都有备份/回滚；不修历史；变更记录入 Task Order
- 真机环境（RAGFlow/QMS）由 Human 并行准备，不阻塞前四步

## 1. D-D P1 生产部署（建议：P1-10 验收 + QA 复验通过后立即执行）
**前置**
- P1-10 ACCEPTED（Manifest 接线/409/validate）
- QA 复验 BLOCKER-1/2 关闭（干净树）
- 全量相关测试绿：`tsc=0`、p07/p1-* 关键套件
**内容**
- 部署 HEAD 的 `governance`（含 v58–v63 迁移）到 10.0.6.185
- 迁移顺序：v58→v63（expand-only；v63 若存在）
- 同步 console dist（P1-6 UI）
- 验证：healthz 200、容器 RestartCount=0、`schema_migrations` 含 v58–v63、`adapter-status` 正常、只读接口回归
**回滚**
- 保留上一镜像 tag / git 上一 HEAD；迁移为 expand-only，回滚代码不删表；必要时 `docker compose up -d --build` 到上一提交
**窗口**
- 建议工作日低峰（如 18:00 后）；预计 5–10 分钟；执行前通知

## 2. D-E 节点恢复 + 包升级 + RIT（依赖 Human 挂载 E 盘）
**顺序**
1. Human 挂载 E 盘 → `cd C:\eaagp\node-agent; npm run resident`
2. 自检：心跳恢复、日志无 `erp MCP registration`/`DSH gateway token ready`（D1-C 保持停用）
3. 节点包升级：`deploy/dist/eaagp-node-pkg-1.0.0.zip`（sha256 `bc4f3f9b…`）→ 部署到 `C:\eaagp\node-agent`，按 INSTALL.txt
4. RIT：`RUNTIME_IDENTITY_MODE=shadow` 先跑 24h（观测决策/审计），无异常后 P1-9 前切 `enforce`
5. 验证：`/api/v1/runtime/identity/token` 可签发（mTLS/Bearer RIT）、心跳带 runtime identity、无 admin JWT 用于节点
**回滚**：恢复旧包 + `RUNTIME_IDENTITY_MODE=shadow` + 重启
**注意**：E 盘是 DSH 运行目录，未挂载时节点无法启动（已记录 2026-11-26）

## 3. D-F Legacy Approval enforce（建议：部署后观察 1–2 天再切）
- 第 1 天：`LEGACY_WRITE_GUARD_MODE=warn`（默认），观察 `legacy_approval_write_hit` 日志
- 建议 **2026-11-28** 切 `enforce`（legacy 写 410；新 API `/api/v1/approvals/legacy*` 可用）
- 回滚：改回 `warn` + 重启
- 验证：legacy 写 410 + 新 API 200；读口不受影响；ERP 写门 Approved 审批仍可用

## 4. D-G Token/Config 卫生 + 密钥轮换（节点窗口）
**迁移（建议与 D-E 同窗口）**
1. 停 resident → 备份
2. `deploy/secrets/migrate-node-secrets.ps1` dry-run → `-Apply`（创建 `C:\eaagp\secrets`、icacls 收紧、resident.env 生成、config.env 去密）
3. 设置机器级 `RESIDENT_CONFIG`；重启 resident
4. 验证：agent 能读到密钥；DSH 工作区不再含 token
**轮换（需 Human 提供新密钥）**
- `DEEPSEEK_API_KEY`：Human 在 DeepSeek 控制台生成新 key → 更新 `C:\eaagp\secrets\resident.env` → 重启 resident
- `ENROLLMENT_TOKEN`：如仍需要，由治理面重新签发 → 更新
- `erp-mcp.jwt`：已过期且不再使用（D1-C）；无需轮换
**回滚**：`-Rollback` + 恢复旧 key

## 5. D-H ERP SSH 口令轮换（需 ERP 侧配合）
1. Human/ERP 管理员在 192.168.1.246 修改 `tiptop` 口令（强口令）
2. Manager 更新服务器 SecretRef：`/opt/eaagp/.runtime/security/erp-ssh.json`（root 600）
3. 验证：治理容器 SSH 只读探测（hostname/fglrun）+ 必要时 release/issue4 冒烟（需 Human 确认写）
4. 回滚：恢复旧 SecretRef（旧口令仍有效期间）
**注意**：git 历史仍含旧口令；轮换后旧口令即失效，历史风险清零

## 6. D-I 订阅灰度（P1-9 验收需要 true）
- 生产全局保持 `market.subscription.required=false`
- P1-9 验收租户：`MARKET_SUBSCRIPTION_REQUIRED_TENANTS=tenant-a`（或验收租户）+ `market.subscription.required=true`
- 验证：tenant-a 无 ACTIVE Subscription → 创建 Session 被拒；有订阅 → 通过
- 回滚：移除 tenant 灰度 / 改回 false

## 7. D-J RIT enforce（P1-9 前）
- 节点 RIT shadow ≥24h 且审计/决策正常 → 切 `enforce`
- 过渡：`RUNTIME_IDENTITY_LEGACY_JWT=deny`（节点不再用 admin JWT）
- 回滚：`RUNTIME_IDENTITY_MODE=shadow` + 重启
- 验证：节点心跳/MCP 工具调用/PDP 决策均带 runtime identity；无 admin JWT

## 8. 时间线（建议）
| 日期 | 事项 | 依赖 |
|---|---|---|
| 今日（11-26） | P1-10 完成 + QA 复验 | P1-10 |
| 11-26 晚 | D-D 生产部署（v58–v63） | QA 复验 |
| 11-26/27 | D-E 节点恢复 + 包升级（RIT shadow） | E 盘 |
| 11-27 | D-G secrets 迁移（与节点窗口） | E 盘 |
| 11-28 | D-F enforce 切换 | 部署后观察 |
| D-H | ERP SSH 口令轮换 | Human/ERP 管理员排期 |
| P1-9 前 | D-I 灰度 + D-J enforce | 节点 RIT 稳定 |

## 9. 待 Human 提供/确认
- [ ] E 盘挂载完成时间
- [ ] ERP SSH 口令轮换时间（由谁改）
- [ ] DeepSeek 新 API Key（如需轮换；可在 D-G 窗口提供）
- [ ] P1 生产部署是否有禁用时段（默认今日 18:00 后）
- [ ] RAGFlow/QMS 环境信息（D-A/D-B，另行准备）
