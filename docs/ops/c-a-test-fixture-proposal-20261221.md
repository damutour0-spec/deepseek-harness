# C-A 测试租户 / 身份 / 资产具体方案（2026-12-21）

- 依据：Owner 2026-12-21 批准 C-A（附条件）；本文为**待 Owner 确认的具体候选**，未执行任何 Listing/Grant 写入
- 只读事实来源：生产治理 DB（`tenant-a`）
- 约束：不新建表、不改 `share_grant`、不扩大租户/用户、不绕过审批/PDP/PEP、不放宽策略

## 1. 具体候选
| 维度 | 候选 | 事实 |
|---|---|---|
| **测试租户** | `tenant-a` | 当前唯一租户（role_assignment 6、grant 19、listing 17、node 2 均 tenant-a）；无 tenant-b |
| **测试资产（主）** | `lst_3e73aa65652b469e` | `EAAGP P1-20 QMS E2E Listing`，UNLISTED，lrev_002，release `rel.1795746714033`，role_package `role.qms-e2e@1.0.0`，evaluation PASSED，publisher 00002018 |
| **测试资产（备）** | `lst_0a10a613a61b4420` | `TEST_FIXTURE_P1_BA_KD_V2_ACTIVATION`，IN_REVIEW；activation probe，不适合作为业务样本 |
| **Grant 主体** | `pos.e37.quality` | 质量异常分析岗，ACTIVE；历史 QMS E2E Grant 使用该岗位（均 REVOKED） |
| **人类操作/审批人** | 刘国良 `00002018`（admin + mkt-grant-approver）；黄国庆 `00001509`（admin + mkt-listing-reviewer）；郑茂 `10043051`（reviewer + approver） | 现有账号，无新建用户 |
| **节点/运行资源** | `node-ui-verify-01`（测试节点）或 `node.win.1`（生产节点） | `node-ui-verify-01` last_seen=NULL、capabilities=[]（离线，不可装载）；仅 `node.win.1` 在线 |

## 2. 必须由 Owner 确认的点（否则 BLOCKED）
1. **租户**：确认 `tenant-a` 作为测试租户（它是生产租户；不新建 tenant-b）
2. **资产**：用 `lst_3e73…`（QMS E2E）还是 `lst_0a10…`（activation probe）？是否允许从 UNLISTED 发布/审批？
3. **身份**：是否允许用现有 3 个生产账号作为测试操作/审批人？无专用测试用户
4. **节点**：测试节点离线；是否允许**在 `node.win.1`（生产节点）上跑测试 Session**，或另起测试节点？
5. **审批/窗口**：发布/授权审批人、窗口、撤销与清理要求
6. **跨租户负向**：当前**只有 tenant-a**，无法构造真实跨租户；需 Owner 指定第二测试租户/夹具，或书面豁免该负向（不能假称已验证）
7. **QMS 真实工具**：真实 QMS 环境/工具是否可用；此前 QMS E2E 为受控窗口，不是当前常驻能力

## 3. 建议执行顺序（若 Owner 确认）
1. 发布/审批 `lst_3e73…`（listing reviewer）
2. 创建 Grant：tenant-a / `pos.e37.quality` / listing 该条 / approval（四眼？按现有）
3. 绑定测试节点（`node.win.1` 或新测试节点）→ Session → 真实 QMS 工具调用
4. 负向：
   - 无权限主体：同租户另一岗位/未授权用户 → DENY
   - 撤销后：revoke Grant → 后续调用 DENY；旧 ALLOW 不重放
   - 跨租户：**当前缺第二租户，NOT RUN / 待 Owner 指定**
5. 证据：Decision/Policy/Lease/Session/Tool/审计/无 5xx/无未授权 200
6. 清理：撤销测试 Grant、unlist/恢复、删除临时夹具（不改历史）

## 4. 当前结论
- **C-A 仍 BLOCKED**：不是没有候选，而是上述 2/4/6/7 需 Owner 明确授权；尤其**无第二租户**与**测试节点离线**是硬缺口
- 未创建任何 Listing/Grant；未写生产业务数据
- 本文件仅候选方案；Owner 确认后另开执行窗口
