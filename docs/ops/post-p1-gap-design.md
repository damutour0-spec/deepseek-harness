# Post-P1 差异设计与执行准备（D2/D3/C1/Q4）

## D3 租户级配置差异（待批准实现）
- 现状：无租户级配置表/字段；`required` 语义仅全局。
- 需新增：租户级覆盖（key/tenant/value/source/version），优先级 **租户 > 全局**，默认回落全局。
- 验证：仅 tenant-a 生效；其他租户对照；历史 Session 不回溯；回滚删除覆盖行。
- 状态：**不执行配置变更，等实现方案批准**。

## D2 Tool 级 RIT enforce 差异
- 现状：`RUNTIME_IDENTITY_MODE` 仅全局 off/shadow/enforce。
- 需新增：`RIT_ENFORCE_SCOPE`/override（按 Tool 或租户），优先级 Tool > 租户 > 全局；未匹配保持 shadow。
- 验证：qms.tool.invoke 路径必经 RIT/PEP（无旁路）、拒绝矩阵、回滚、审计。
- 状态：**保持 shadow；实现前不切换**。

## C1 岗位包建设
- 新建 `role.quality@1.0.0`：assets.knowledge 绑定 `knowledge.mfg-quality@1.0.0`；assets.tools 按需。
- 步骤：岗位包→BuildArtifact（含 knowledge 依赖）→ReleaseManifest KNOWLEDGE Entry→SessionManifest→Runtime Resolve→任务。
- 验收：D1 四项（检查项/来源版本/未知不编造/权限）。

## Q4 unlist 审计窗口脚本
- 开窗 `MARKET_LISTING_ENABLED`→创建 `TEST_FIXTURE_UNLIST_AUDIT` Listing→测试审批发布→unlist→验证 `authz_log`（`mkt.listing.unlist`，actor 00002018）→关窗恢复 env→保留审计。
- 约束：不开放申请/订阅；不绑生产敏感资产；完成后 UNLISTED。
