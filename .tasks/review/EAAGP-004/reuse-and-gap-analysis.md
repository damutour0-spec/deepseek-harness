# EAAGP-004 复用与差距分析

**1. 复用边界 (AST/RBR/SEC/Fleet/RUN/UI)**

- AST: 只读引用 RoleDefinition/AssetVersion/DependencyClosure 与 digest; C-06 权威闭包契约缺失时 fail-closed。
- RBR: 复用 RolePackage/PackageRelease/ApprovalRound/RuntimeAssignment 血缘与 release-state-machine; C-03 两阶段投影已对齐。
- SEC: 复用 Principal/Decision、六段幂等键、ApprovalRequest/Decision/ActionExecution、AuditEvent、ShareGrant 撤权; C-01/C-02/C-04/C-05 未关闭。
- Fleet: 复用 Assignment Desired/Observed/ready 权威; ready 只由 Fleet 计算。
- UI: 新增 Marketplace 工作区; 共享 App.tsx/api.ts 仅串行增量建议。

**2. 方案比较 (上架对象)**

- A RoleDefinition: 拒绝; 非冻结、无 Artifact/评估绑定，可造空 Agent。
- B RolePackage: 权威但非 MKT 拥有; 直接引用避免第二权威。
- C 受控投影 (推荐): Listing 引用 RolePackage + PackageRelease + EvaluationRun 的 ID 与 digest，仅存 MKT 事实。

**3. 开放决策与风险**

- H-SEC-02 四项参数空白; 跨租户可见与撤权默认拒绝。
- 共享幂等向量未固化; 六段键仅 SEC 草案输入。
- 新 Action 提案全部 PROPOSED_NOT_REGISTERED，未登记前生产实施阻塞。

**4. 明确非范围**

- 公开互联网市场、计费分账、任意代码上传执行、生产安装、静默自动升级。
