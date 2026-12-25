# item 164：P0-04 四眼 / 历史 `required_approver_count=1` 口径（2026-12-25）

- Owner 判定：item 164 为**准入转正及开启 `MARKET_*` 前必关**；B 线 12-25 提前启动
- 范围：P0-04 Grant 激活四眼校验 + 历史审批行口径；不改迁移/不写生产

## 1. 口径结论（B 线）
1. **新审批**：listing/grant 新审批由现有注册表生成 `required_approver_count=2`；四眼拒绝同一人第二票（`APPROVAL_SECOND_APPROVER_REQUIRED`/归一查重，P1 已实现）。
2. **历史 `required_approver_count=1` 行**：
   - 不追溯、不回填：行内计数保持 1；一票即 `APPROVED`/`ACTIVATION_PENDING`；读取投影 `requiredApproverCount=1`（既有 P1 兼容测试保持）；
   - **不得因此绕过 P0-04**：Grant 激活不看 `approvals.status` 自报，也不看 `required_approver_count`；固定要求 **2 名不同批准人且申请人不得为批准人**；历史 1 票 APPROVED 行激活 Grant 仍 `409 GRANT_FOUR_EYES_INCOMPLETE`（`distinctApprovers=1, requiredApproverCount=2`），Grant 保持 `PENDING_APPROVAL`；
   - 历史 `required_approver_count=1` 的 **listing 发布** 继续沿用 P1 行内兼容语义（不追溯为 2）；如需对 listing 也追溯强制 2，属另立变更（需评估历史/回滚），不在本 followup 擅自改。
3. 不修改 `approvals` 历史行；不新增加运行时降级开关；P0-04 的 2 票常量 `GRANT_FOUR_EYES=2` 保持。

## 2. 验证
- 在 `governance/test/gapc-p0-04-grant-authority.test.mjs` 新增用例：
  - 新建 grant → 一票 APPROVE → 将 approvals 行模拟为 `required_approver_count=1, status=APPROVED, activation_state=ACTIVATION_PENDING` → `activate` 仍返回 **409 `GRANT_FOUR_EYES_INCOMPLETE`**、`distinctApprovers=1`、`requiredApproverCount=2`、Grant 仍 `PENDING_APPROVAL`
- 运行：`gapc-p0-03-listing-authority` + `gapc-p0-04-grant-authority` **14/14 PASS**；`tsc --noEmit` PASS
- 既有 `sec-approvals-four-eye.test.mjs` 历史 count=1 兼容用例保持；P0-04 已有“一票即使强制 APPROVED 仍不能激活”用例继续通过
- NOT RUN：未在生产/外部审批上演练；不修改生产数据

## 3. 结论/关闭
- item 164：**口径已明确并由 P0-04 测试固化；无产品代码变更**（P0-04 既有 fail-closed 行为即所需）；待 A/C 复核关闭
- 回滚：仅测试/文档；revert 即可
