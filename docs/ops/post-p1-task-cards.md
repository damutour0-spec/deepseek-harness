# Post-P1 Closure Actions — 任务卡（执行安排）

- 依据：`docs/planning/EAAGP-PHASE2-P1-结项记录-2026-11-27.md`（Human D1–D5）
- 规则：每卡必须有责任人、截止、验收证据；生产变更须单独授权；阶段关闭不代表准入。

## P1-C1 场景 A 完整会话链（D1 已确认口径）
- 责任：Architect（设计/契约）+ Developer（实现）+ QA（独立验收）；Manager 集成
- 截止：2026-12-05
- 任务：`knowledge.mfg-quality@1.0.0` + 质量岗位包；任务“依据指定版本 SIP/流程文档回答质量检查问题并引用来源”
- 技术链：Knowledge Asset → RolePackage(assets.knowledge) → BuildArtifact(`dependency_manifest.knowledge`) → ReleaseManifest KNOWLEDGE Entry → SessionManifest → Runtime Resolve → 真实任务使用
- 验收（D1）：检查项正确；来源/版本可追溯（sourceId/digest/version）；未知不编造；知识访问受权限控制（PDP/Grant）
- 证据：可复现脚本、TaskRun 事件、tool_invocations/审计、QA 报告
- 阻断：需确认岗位包命名/租户与测试环境（见确认项 Q1）

## P1-C3 D-G Machine 级配置 + 开机复核
- 责任：Human（管理员窗口）+ Manager；截止 2026-12-05
- 卡：`docs/ops/node-task-0008-machine-resident-config.md`（已发布；0008 当前 PARTIAL：无管理员权限）
- 验收：报告 SUCCESS + Machine 级 `RESIDENT_CONFIG` 可读 + 开机任务触发验证

## P1-C4a D3 验收租户配置
- 责任：Manager + Architect；截止 2026-12-12
- 方案：`docs/ops/d3-acceptance-tenant-config-plan.md`
- 验收：仅 `tenant-a` required=true；其他租户零影响；优先级说明；回滚验证
- 执行前提：方案批准（Q2）

## P1-C4b D2 RIT 分阶段 enforce
- 责任：Architect + QA + Manager；截止 2026-12-12
- 方案：`docs/ops/d2-rit-enforce-staged-plan.md`
- 首阶段范围待定（Q3：验收租户 vs 单一 Tool）
- 验收：身份映射、拒绝路径、回滚演练、审计验证；再提交生产授权

## P1-C4c D-H ERP SSH 口令轮换
- 责任：Human/ERP 管理员 + Manager；截止 2026-12-12
- 验收：改密 + SecretRef 更新 + 连通性 + 审计；无明文入库

## P1-C5 审计/回归收尾
- 责任：Developer + QA；截止 2026-12-05
- 内容：unlist 审计运行时正向验证（需受控 Listing 窗口+可弃用 Listing，Q4）；`PUBLISHED_LISTING_APPROVAL_STALE` fixture 回归
- 证据：受控窗口记录、authz_log 行、用例通过

## P1-C6 测试资产到期复核
- 责任：Manager(lead)，执行人 lead，复核 QA；到期 2026-12-31
- 验收：无 ACTIVE Grant / 无 PUBLISHED Listing / 无放行 policy；审批/审计保留
