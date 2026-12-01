# Ops 文档索引（P0/P1）

> 维护规则：新增 Ops 报告/任务卡后在此登记；本索引是任务卡与生产操作证据的入口。
> 保留期限：P1 验收期证据至少保留至 **2026-12-31**（或 Human 另行指定）；测试资产处置见 `p1-retained-test-assets-registry.md`。

## P1（二期 P1）
| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-12-01 | [four-eye-real-acceptance-card.md](four-eye-real-acceptance-card.md) | **真实四眼验收任务卡**（00001481 已配置；Listing/Grant 顺序、受控窗口、证据、回滚；**NOT RUN**；Console 无 SEC 双票审批 UI，需 Human 选执行模式） |
| 2026-12-01 | [four-eye-identity-00001481-2026-12-01.md](four-eye-identity-00001481-2026-12-01.md) | **00001481 身份/角色配置证据**（users active + tenant-a default + listing-reviewer/grant-approver，无 admin；上游企业微信 active 且在可见范围；实际登录待本人 SSO） |
| 2026-11-30 | [d1-3-production-review-package.md](d1-3-production-review-package.md) | **D1-3 生产策略评审准备包**（29 条扩展测试：0.35 误拒答 22.2%、无关拒答 6/6；**不得全局默认**；配置矩阵/Agent 契约/ACL 元数据/NO_EVIDENCE/监控回滚） |
| 2026-11-30 | [g1-runtime-resolve-bearer-gate-review.md](g1-runtime-resolve-bearer-gate-review.md) | **G1 安全评审卡**（全局 Bearer 门 `eaagp-gateway` vs resolve 路由 `eaagp-runtime-resolve`；OPEN，Architect+SEC；未改代码） |
| 2026-11-30 | [p1-four-eye-approval.md](p1-four-eye-approval.md) | **四眼审批实现/测试**（listing/grant=2；2026-11-30 已部署并只读验证；真实双人 NOT RUN） |
| 2026-11-30 | [p1-http-runtime-resolve-shadow.md](p1-http-runtime-resolve-shadow.md) | **HTTP Runtime Resolve shadow 验收**（节点 mTLS+RIT PASS；纯 Bearer BLOCKED，见 G1） |
| 2026-11-30 | [p1-d1-3-relevance-refusal.md](p1-d1-3-relevance-refusal.md) | **D1-3 相关性阈值 + 证据不足拒答**（实现/测试/tenant-a 校准；Human 2026-11-30 批准评审准备、**暂不批准生产启用**） |
| 2026-11-30 | [p1-c1-knowledge-tool-e2e.md](p1-c1-knowledge-tool-e2e.md) | **C1 Knowledge+Tool 同任务真机验收**（测试 RolePackage/Release、Session READY、工具 3 条真实记录、最终关窗核验） |
| 2026-11-30 | [post-p1-execution-evidence.md](post-p1-execution-evidence.md) | **Post-P1 执行证据**（§9 B1 关闭 + C1 Session/Runtime；§10 INV-01 关闭 + 包 1.0.0-p1-23；§12 C1 Knowledge+Tool；§13 D1-3；§14 四眼部署/G1；§15 BuildArtifact contentDigest v2 + 包 1.0.0-p1-24） |
| 2026-11-30 | [node-task-0011-build-content-digest-v2.md](node-task-0011-build-content-digest-v2.md) | **节点兼容 BuildArtifact contentDigest v2**（包 1.0.0-p1-24 已构建并上传；卡已发布，待 Human 窗口） |
| 2026-11-30 | [node-task-0011-publish.md](node-task-0011-publish.md) | 0011 发布说明（卡 sha / 包 sha / HTTP 复核） |
| 2026-11-30 | [node-task-0010-knowledge-entry-support.md](node-task-0010-knowledge-entry-support.md) | **节点支持 Manifest KNOWLEDGE Entry**（包 1.0.0-p1-23 已构建并上传；卡已发布，待 Human 窗口） |
| 2026-11-30 | [node-task-0010-publish.md](node-task-0010-publish.md) | 0010 发布说明（卡 sha / 包 sha / HTTP 复核） |
| 2026-11-27 | [node-task-0009-knowledge-capability.md](node-task-0009-knowledge-capability.md) | **节点 capability `knowledge.reference.v1`**（包 1.0.0-p1-22 已构建；卡已发布，待 Human 窗口） |
| 2026-11-27 | [p1-21-qms-e2e-evidence.md](p1-21-qms-e2e-evidence.md) | QMS 真机 E2E、G1/G2、Listing 下架、QA 复核补充 |
| 2026-11-27 | [p1-21-qms-session-context.md](p1-21-qms-session-context.md) | 节点 QMS TaskRun 会话上下文根因/修复/升级/回滚 |
| 2026-11-27 | [node-task-0007-qms-context-p1-21.md](node-task-0007-qms-context-p1-21.md) | 节点包 1.0.0-p1-21 升级卡（已执行 SUCCESS） |
| 2026-11-27 | [node-task-0006-qms-mcp-enable.md](node-task-0006-qms-mcp-enable.md) | 节点 QMS MCP 启用卡（已执行） |
| 2026-11-27 | [p1-20-scenario-b-e2e-execution.md](p1-20-scenario-b-e2e-execution.md) | 场景 B 执行记录（含 BuildArtifact 工具闭包偏差） |
| 2026-11-27 | [2026-11-27-scenario-a-and-tool-v1.0.1.md](2026-11-27-scenario-a-and-tool-v1.0.1.md) | 场景 A adopt + Tool v1.0.1 冻结 |
| 2026-11-27 | [2026-11-27-rit-key-provision.md](2026-11-27-rit-key-provision.md) | RIT 签名密钥 provisioning |
| 2026-11-27 | [2026-11-27-mkt-listing-window.md](2026-11-27-mkt-listing-window.md) | 受控 Listing 窗口记录 |
| 2026-11-26 | [2026-11-26-p1-real-adapter-deploy-verify.md](2026-11-26-p1-real-adapter-deploy-verify.md) | P1 真实适配器部署/只读验证 |
| 2026-11-26 | [2026-11-26-node-attestation-repair.md](2026-11-26-node-attestation-repair.md) | 节点 attestation 修复 |
| 2026-11-27 | [p1-retained-test-assets-registry.md](p1-retained-test-assets-registry.md) | **保留测试资产登记**（处置证据/保留期限/责任） |
| 2026-11-26 | [p1-rollout-plan-d-d-to-d-j.md](p1-rollout-plan-d-d-to-d-j.md) | D-D..D-J 切换计划 |

## P0（二期 P0）
| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-11-25 | [../planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md](../planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md) | P0 结项验收 |
| 2026-11-25 | [../PHASE2-P0-7-真机验收证据-2026-11-25.md](../PHASE2-P0-7-真机验收证据-2026-11-25.md) | P0-7 真机证据包 |

## 节点卡
- 0001 publish / 0002 包升级修复 / 0003 attestation 修复 / 0004 secrets 迁移 / 0005 RIT / 0006 QMS MCP / **0007 QMS 上下文修复（已执行 SUCCESS）**
- 0008 Machine 级 `RESIDENT_CONFIG`（卡已发布）/ **0009 节点 capability `knowledge.reference.v1`（包 1.0.0-p1-22 已构建、卡已发布，待 Human 窗口）**
- **0010 节点支持 Manifest KNOWLEDGE Entry（包 1.0.0-p1-23 已构建并上传静态目录、卡已发布，待 Human 窗口）**
- **0011 节点兼容 BuildArtifact contentDigest v2（包 1.0.0-p1-24 已构建并上传静态目录、卡已发布，待 Human 窗口）**
