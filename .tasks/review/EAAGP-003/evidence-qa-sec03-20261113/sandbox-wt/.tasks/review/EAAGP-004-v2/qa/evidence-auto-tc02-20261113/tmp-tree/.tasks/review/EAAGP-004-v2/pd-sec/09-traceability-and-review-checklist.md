# 追溯与评审清单（T4-SEC · pd-sec · v2 修订稿）

- 文档状态：**DRAFT / REVISED（2026-11-12）**；未冻结。
- 用途：需求/决策/ADR → 页面/状态/截图追溯；Human 走查脚本；阶段四联合校验；NOT RUN。
- 上位：[00-deliverable-index.md](./00-deliverable-index.md)、[revision-task.md](./revision-task.md)

## 1. REQ-SEC 追溯

| 需求 | 设计落点 | 证据 | 覆盖 |
|---|---|---|---|
| REQ-SEC-001 身份/组织/在职状态；离职调岗收紧 | P09 Principal Registry（来源/状态/同步异常/关联）；P03 岗位停用批次；P01 岗位筛选 | [27](./assets/32-principal-list.png) [29](./assets/34-principal-sync-exception.png) [09](./assets/09-revocation-board.png) | 设计覆盖（OQ-28 已决策；实现 NOT RUN） |
| REQ-SEC-002 Subject/Resource/Action/Environment/Context；跨租户默认拒绝；越权不泄露 | P09 主体、P10 Action、P01 环境/能力、403/404 | [07](./assets/07-grant-list-denied.png) [02](./assets/02-grant-detail.png) [33](./assets/38-action-registry.png) | 设计覆盖 |
| REQ-SEC-003 节点/人员身份分离、对象级 PEP | DSH_RESOURCE 主体、资源绑定、运行投影只读 | [27](./assets/32-principal-list.png) [02](./assets/02-grant-detail.png) | 设计覆盖（PEP NOT RUN） |
| REQ-SEC-004 审批绑定 TaskRun/动作/资源/范围/payloadHash/策略/审批人/时效/nonce；参数变化/撤权/重放拒绝 | P05/P06 四类 kind、7 项校验、INVALIDATED、SoD、nonce、批量撤权影响快照 | [19](./assets/19-approval-grant.png) [20](./assets/20-approval-grant-mismatch.png) [21](./assets/21-approval-grant-sod.png) [26](./assets/31-bulk-approval.png) | 设计覆盖；创建/校验 API EXTEND |
| REQ-SEC-005 离线租约/失败关闭 | P04 fencing/离线 fail-closed、P08 LEASE key | [14](./assets/14-revocation-fencing.png) [35](./assets/41-keys-overview.png) | 部分（独立离线租约页未建） |
| REQ-SEC-006 secretRef/轮换/版本/审计 | P07/P08 密钥/信任锚/轮换/目标能力/紧急吊销 | [35](./assets/41-keys-overview.png) [37](./assets/43-key-detail.png) [40](./assets/46-key-target-disabled.png) [41](./assets/47-key-emergency.png) | 设计覆盖（HSM/轮换 NOT RUN） |
| REQ-SEC-007 供应链固定版本/digest/签名/篡改拒绝 | P06 固定版本/Hash/信任锚；P07 验签失败 | [19](./assets/19-approval-grant.png) [35](./assets/41-keys-overview.png) | 设计覆盖（验签 NOT RUN） |
| REQ-SEC-008 审计覆盖/导出再授权 | P11 关联链、P02/P04/P06 auditRefs；导出页未建 | [34](./assets/39-audit-links.png) [15](./assets/15-revocation-risk.png) | 部分（OQ-SEC-10） |

## 2. Human 决策与修订项追溯

| 决策/修订 | 落点 | 证据 |
|---|---|---|
| H-1 OQ-SEC-02 导航归 SEC | IA §3；导航 6 项 | [27](./assets/32-principal-list.png) |
| H-2 OQ-SEC-03 扩展 approvals | 数据模型 §2.3；Handoff §7 | 文档 |
| H-3 OQ-28 岗位权威 + MKT 投影 | P09/P01 | [27](./assets/32-principal-list.png) [28](./assets/33-principal-detail.png) |
| H-4 单条撤销/批量二次审批 | M01 vs P12/P06 | [03](./assets/03-grant-revoke-impact.png) [31](./assets/36-bulk-request.png) [26](./assets/31-bulk-approval.png) |
| H-5 目标态 5 purpose/仅 Release 实现 | P07/P08 | [35](./assets/41-keys-overview.png) [40](./assets/46-key-target-disabled.png) |
| R01 Principal Registry | P09 | [27–30] |
| R02 批量撤权 | P12/P06/P03 | [31](./assets/36-bulk-request.png) [26](./assets/31-bulk-approval.png) [32](./assets/37-bulk-execution.png) |
| R03 撤权三层权威 | 定位 §4.3；P03/P04 | [09](./assets/09-revocation-board.png) [12](./assets/12-revocation-detail.png) |
| R04 fencing | P04/定位 §5.4 | [14](./assets/14-revocation-fencing.png) |
| R05 五项决策同步 | 00/01/06/07/12 | 文档 |
| R06 激活回执 | P06/P02 | [25](./assets/30-activation-receipt.png) [02](./assets/02-grant-detail.png) |
| R07 Action 注册表 | P10 | [33](./assets/38-action-registry.png) |
| R08 审计关联 | P11 | [34](./assets/39-audit-links.png) |
| R09 P01 查询/下钻 | P01 | [01](./assets/01-grant-list.png) |
| R10 P02 授权链 | P02 | [02](./assets/02-grant-detail.png) |
| R11 P04 风险处理 | P04 | [15](./assets/15-revocation-risk.png) |
| R12 Hash 服务端 | P06 | [19](./assets/19-approval-grant.png) [26](./assets/31-bulk-approval.png) |
| R13 未实现 purpose 禁用 | P07/P08 | [40](./assets/46-key-target-disabled.png) |
| R14 轮换/紧急吊销分离 | P08 | [41](./assets/47-key-emergency.png) |

## 3. ADR/PR 追溯

| 决策 | 落点 | 证据 |
|---|---|---|
| M-02 岗位主体、长期、能力裁剪 | P01/P02 | [01](./assets/01-grant-list.png) [02](./assets/02-grant-detail.png) |
| M-03 无 per-user 安装、资源门禁 | P01/P02/P06 | [01](./assets/01-grant-list.png) |
| M-05 三类 kind（+批量撤权） | P05/P06 | [16](./assets/16-approval-queue.png) [19](./assets/19-approval-grant.png) [22](./assets/22-approval-subscribe.png) [23](./assets/23-approval-listing.png) [26](./assets/31-bulk-approval.png) |
| M-06 高风险复核 | P06 subscribe 风险/复核 | [22](./assets/22-approval-subscribe.png) |
| M-07 立即终止/partial/不改写 | M01/P03/P04 | [03](./assets/03-grant-revoke-impact.png) [12](./assets/12-revocation-detail.png) [13](./assets/13-revocation-detail-unknown.png) |
| ADR-8 双模式/授权 | P02/P06 | [02](./assets/02-grant-detail.png) [22](./assets/22-approval-subscribe.png) |
| ADR-10 资源注册 | P09 DSH_RESOURCE、P04 resource suspended | [27](./assets/32-principal-list.png) [09](./assets/09-revocation-board.png) |
| ADR-11 Manifest/Lease/Ready | P07 信任链 | [35](./assets/41-keys-overview.png) |
| ADR-12 ToolGrant | P02 链/P07 purpose | [02](./assets/02-grant-detail.png) [35](./assets/41-keys-overview.png) |
| ADR-13 market-install 退役 | P05/P10 | [16](./assets/16-approval-queue.png) [33](./assets/38-action-registry.png) |
| ADR-14 安全点/离线 | P04 | [12](./assets/12-revocation-detail.png) [13](./assets/13-revocation-detail-unknown.png) [14](./assets/14-revocation-fencing.png) |
| PR-26 payload/时效/SoD | P06 | [19](./assets/19-approval-grant.png) [20](./assets/20-approval-grant-mismatch.png) [21](./assets/21-approval-grant-sod.png) |

## 4. Human 走查脚本（修订后）

1. `?shot=grant-list`：筛选/主体下钻/批量入口。
2. `?shot=principal-list` → `?shot=principal-sync-exception`：身份治理与异常。
3. `?shot=bulk-request` → `?shot=bulk-approval` → `?shot=bulk-execution`：批量撤权申请/二次审批/逐项结果。
4. `?shot=revocation-fencing` → `?shot=revocation-risk` → `?shot=revocation-detail-unknown`：fencing/风险/UNKNOWN。
5. `?shot=activation-receipt`：审批通过但回执丢失。
6. `?shot=approval-grant` → `?shot=approval-grant-mismatch` → `?shot=approval-grant-sod`：审批校验。
7. `?shot=action-registry` / `?shot=audit-links`：注册表只读/审计缺环。
8. `?shot=key-target-disabled` / `?shot=key-emergency` / `?shot=key-rotate`：目标能力禁用/紧急吊销 NOT RUN/正常轮换。
9. `?selftest=1`：32/32。
10. 状态：抽屉或 `?scenario=` 切换 8 类。

## 5. 阶段四联合校验清单

| 检查 | 状态 | 待确认 |
|---|---|---|
| 页面数据有数据模型 | 部分 | 12 §1–2；Principal/Activation/Bulk/Wave/Key 为建议模型 |
| 页面操作有 API | 部分 | 06 §1；四类 kind/批量/激活回执/Principal/Action/Audit 为 NEW/EXTEND |
| 权限 Action 明确 | 是 | 06 §5，PROPOSED_NOT_REGISTERED |
| 异步状态反馈 | 设计覆盖 | 激活回执/批量执行/终止/fencing |
| 8 状态覆盖 | 是 | 05，104 组合 |
| 失败/超时/重试 | 设计覆盖 | 06 §6/§8；真实策略待定 |
| 技术可实现性 | 待校验 | 四类 kind/Hash/回执/fencing/审计索引 |
| 测试可覆盖 | 部分 | 自检 28；E2/E3 待 QA/Developer |

## 6. Definition of Design Done 自评

| 条件 | 状态 |
|---|---|
| 业务目标/角色/流程/规则 | 部分（契约来源；岗位同步/批量规则落地待 Architect） |
| 页面结构与 IA | 是（12 页 + M01 + 自检；H-1 已定） |
| 核心页面原型 | 是（单文件 + 42 截图） |
| 主要交互路径 | 是（撤销/审批/批量/回执/fencing/轮换/审计） |
| 异常/边界状态 | 设计级覆盖；真实异常 NOT RUN |
| Human 确认/基线冻结 | **未完成（PENDING）** |
| 技术架构/API/数据模型 | 否（阶段三/四；handoff 为建议） |
| 测试/验收 | 部分（自检；E2/E3 待 Developer/QA） |

**结论**：具备评审与联合检查条件；**不满足冻结条件**，不得作为开发授权。

## 7. NOT RUN

- 生产代码/API/DB/Migration/注册表：未修改未运行。
- 真实身份同步/审批事务/payloadHash 服务端复算/批量执行/激活回执/fencing/终止/补偿/Ed25519/HSM：NOT RUN。
- 企业微信/SSO/企业 CA/生产部署：NOT RUN。
- 独立 QA/E1–E3/Human 验收/冻结：NOT RUN / PENDING。

## 8. 2026-11-13 任务卡追溯

| 卡片 | 本设计落点 | 证据 |
|---|---|---|
| TC-PD-SEC-01 资源吊销与事件关联 | P05 资源吊销子视图、P11 SECURITY_INCIDENT 链、双人复核、break-glass+24h、R-05 202；线框/流程图/状态/原型 | [13 文档](./13-resource-revocation-and-incident-design.md)、[25](./assets/25-resource-revocation-view.png) [26](./assets/26-resource-202.png) [27](./assets/27-resource-sod.png) [29](./assets/29-resource-breakglass.png) [40](./assets/40-audit-incident-chain.png) |
| TC-SEC-02（SEC 侧 UI 部分） | 双人复核 request≠approve；R-05 202；break-glass；P11 链 | 同上；实现 NOT RUN |
| TC-SEC-01 禁用 DSH 触发器 | 规格：禁用 `schedule`/`tool-schedule`/`webhook` + 升级断言 | [14 文档](./14-dsh-version-lock-and-trigger-guard.md) §3；工程 NOT RUN |
| TC-SEC-03 版本锁定 | 建议 A：锁 0.2.2-rc.1；lock 权威=GW `governance/config/dsh-version.lock` | [14 文档](./14-dsh-version-lock-and-trigger-guard.md) §2；工程 NOT RUN |

**验收（设计级）**：P05/P11 线框与流程图落盘；R-05 提交后 202 REQUESTED 且资源状态不变；申请人不能审批自己的请求；break-glass 必须带事件号并有 24h 复核提示；P11 可按事件号检索且缺环显式标“证据缺失”。实现/CI/复测均 **NOT RUN**。

## 9. 2026-11-13 实现证据（SEC）

| 卡 | 测试/断言 | 结果 |
|---|---|---|
| TC-SEC-01 | `node-agent/test/dsh-trigger-guard.test.mjs` + `artifact-contract.test.mjs`：lock=env、禁用 schedule/tool-schedule、PEP 拒绝三类 | node-agent **33/33 PASS** |
| TC-SEC-03 | `governance/test/dsh-version-lock.test.mjs`（env=lock）、`test:dsh-version`（DSH_VERSION=0.2.2-rc.1） | **5/5 PASS** + PASS |
| TC-SEC-02 | `governance/test/sec-resource-revocation.test.mjs`（嵌入 PostgreSQL）：202 REQUESTED、SoD、过期、break-glass+24h、事件号序列、DB CHECK | **7/7 PASS** |
| 全量 governance | `npm --prefix governance test` | SEC/版本相关 PASS；全量 governance 89/97（8 个失败在 `task-run-review.test.mjs`，非 SEC） |
