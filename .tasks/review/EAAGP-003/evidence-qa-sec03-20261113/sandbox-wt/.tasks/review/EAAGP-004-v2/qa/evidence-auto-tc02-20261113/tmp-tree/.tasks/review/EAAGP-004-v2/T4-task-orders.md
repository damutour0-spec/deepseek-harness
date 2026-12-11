# T4 分板块 Task Order 正文（待 Human 审批）

- 状态：DRAFT（待 Human 批准后转 `.tasks/approved/<Task-ID>/task-order.md`）
- 依据：[Task Order 标准](../../../docs/collaboration/03-TASK-ORDER-STANDARD.md)、[开发计划 v3.2](../../../docs/开发计划-v3.2.md)、[详细方案 v3.2](../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md)、[C-01~C-07 增量复核](./C-01-C-07-incremental-review.md)
- 模板：`.tasks/templates/task-order.md`

> **审批说明**：以下 10 份均为 DRAFT；**每份须 Human 明确批准后才能进入 READY**。批准后拆分为 `.tasks/approved/<Task-ID>/task-order.md`。

---

## T4-CGATE — 跨域门禁增量复核

### 1. 基本信息
- Task ID：T4-CGATE
- Title：C-01～C-07 增量扩展（注册表/schema/向量/顺序）
- Status：BACKLOG（待批准）
- Priority：P0
- Requirement IDs：M-01～M-08、D1～D6、ADR-8～14
- Background：v2.1 引入新 Action/kind/主体/签名，需对已冻结门禁做增量扩展。
- Objective：完成 C-01/02/03/05/06/07 增量扩展并通过机读检查；C-04 按已补参落地。
- Human Approver / Date：待批准
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：SEC 主责（另定）
- Base Commit / Branch / Worktree：待定

### 2. Demo Scenario
- 前置：v2.1 ADR-8～14 已批准。
- 步骤：注册 `mkt.*`/`dsh.*` Action → Principal/Decision schema v2 → 三 kind 注册 → 幂等向量 → Migration 顺序 → 跑 `cross-domain-joint-review-check.py`。
- 预期：`overall=DESIGN_ALIGNED open=0 designAligned=7`。
- 需证明：新 Action 可被 PEP 识别；schema v2 向后兼容；顺序无抢跑。
- 参考：[C-01~C-07 增量复核](./C-01-C-07-incremental-review.md)。

### 3. Task Checklist
- [ ] C-01 新增 `mkt.*`/`dsh.*` Action + `market-install` 退役标记
- [ ] C-02 Principal/Decision schema v2（向后兼容）
- [ ] C-03 三 kind 注册与 payload 校验
- [ ] C-04 运行中会话/DSH 资源撤权参数落地
- [ ] C-05 MKT 幂等向量
- [ ] C-06 Manifest 引用 RBR/AST digest
- [ ] C-07 Migration 顺序更新
- [ ] 机读检查 PASS

### 4. 技术边界
- 主责目录：`.tasks/review/EAAGP-003/`、`docs/adr/`、`.tasks/review/validation/`
- 禁止修改目录：生产代码、Migration（本任务只做设计/注册表提案）
- 允许变化的契约：Action 注册表、Principal/Decision schema、幂等向量、顺序 JSON
- 必须先更新：ADR-8～14（已批准）
- 依赖：无

### 5. Acceptance Criteria
| ID | 关联 | 可重复验收条件 | 验证方法 | 证据 |
|---|---|---|---|---|
| AC-1 | C-01 | 新 Action 全部登记且有旧名映射 | 机读检查 | 注册表 diff |
| AC-2 | C-02 | schema v2 旧字段保留、新字段可解析 | 契约测试 | schema diff |
| AC-3 | C-04 | 撤权参数含运行中会话/DSH 资源 | 人工核对 | 参数表 |
| AC-4 | C-01～07 | `cross-domain-joint-review-check.py` PASS | 命令 | 结果 JSON |

### 6. Deliverables 与验证命令
- 注册表/schema/向量/顺序更新（提案）
- 验收命令：
```powershell
python .tasks/review/cross-domain-joint-review-check.py
```

### 7. 风险、未覆盖项与回滚
- Known Risks：schema v2 破坏既有调用方 → 新版本并行 + 灰度。
- Out of Scope：生产代码实现。
- Rollback：回退 schema 解析到 v1。

### 8. 状态记录
| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-11 | BACKLOG | Manager | 待 Human 批准 | 本文件 |

---

## T4-SEC — SEC 板块（Action/kind、Principal/Decision v2、审批、密钥、撤权）

### 1. 基本信息
- Task ID：T4-SEC
- Title：SEC 平台 v2.1 扩展（Action/kind 注册、Principal/Decision v2、审批校验、密钥信任库、撤权联动）
- Status：BACKLOG（待批准）
- Priority：P0
- Requirement IDs：REQ-SEC-001～008、M-05/M-06/M-07、ADR-8/10/13/14
- Background：v2.1 新增三类审批 kind、Principal/Decision 新类型、Manifest 签名、撤权联动。
- Objective：SEC 侧完成注册/审批/Decision/密钥/撤权扩展并自测通过。
- Human Approver / Date：待批准
- Manager：Manager Agent
- Developer：SEC 主责（另定）
- Base：待定

### 2. Demo Scenario
- 前置：C-01~C-07 增量扩展通过。
- 步骤：提交 `market-agent-grant` 审批 → 校验 payloadHash/过期/职责分离 → 生成 Grant → 撤销 Grant → Lease 失效 → 运行中会话终止。
- 预期：新 kind 审批可走通；撤权后新任务 DENY、运行中终止。
- 参考：`architect/module-impact-plans/sec.md`、`architect/usage-grant-contract.md`。

### 3. Task Checklist
- [ ] Action/kind 注册（含 `market-listing-review`/`market-agent-grant`/`market-automation-subscribe`）
- [ ] Principal v2（ORG_POSITION/DSH_RESOURCE）
- [ ] Decision v2（grant/revoke/subscribe/terminate/review/dispatch）
- [ ] 审批创建 API + payloadHash/expiry/职责分离/nonce 校验
- [ ] 密钥/信任库（Manifest/Lease/ToolGrant/Ready）
- [ ] 撤权联动（Grant 撤销→Lease/ToolGrant 失效→终止推送）
- [ ] 审计事件扩展
- [ ] 自动化测试

### 4. 技术边界
- 主责目录：`governance/src/{auth,policy,approvals,v1}.ts`、`governance/src/release-signing.ts`、`governance/db/migration-*`
- 禁止修改目录：AST/RBR 主责目录、UI、MKT 新增目录（本任务）
- 允许变化的契约：Action 注册表、Principal/Decision schema、审批 API、审计事件、密钥表
- 必须先更新：ADR-8/10/13/14（已批准）
- 依赖：T4-CGATE

### 5. Acceptance Criteria
| ID | 关联 | 条件 | 验证 | 证据 |
|---|---|---|---|---|
| AC-1 | REQ-SEC-004 | 三类 kind 审批可创建/决策/消费 | E2 测试 | 测试报告 |
| AC-2 | C-02 | Principal/Decision v2 向后兼容 | 契约测试 | 结果 |
| AC-3 | M-07 | 撤权后运行中会话终止 | E2 测试 | 证据 |
| AC-4 | REQ-SEC-008 | 审计事件含新类型 | E2 | 审计导出 |

### 6. Deliverables 与验证命令
- 代码/Migration/测试/文档
```powershell
npm test -- --filter sec
python .tasks/review/cross-domain-joint-review-check.py
```

### 7. 风险、回滚
- Risks：schema v2 破坏调用方 → 并行版本。
- Rollback：关闭 v2 解析回退 v1。

### 8. 状态记录
| 日期 | 状态 | 更新人 | 备注 | 证据 |
|---|---|---|---|---|
| 2026-11-11 | BACKLOG | Manager | 待批准 | 本文件 |

---

## T4-FLT — DSH 资源注册与执行池

### 1. 基本信息
- Task ID：T4-FLT
- Title：DSHResource / attestation / 执行池
- Status：BACKLOG（待批准）
- Priority：P0
- Requirement IDs：REQ-FLT-*、ADR-10
- Background：只有已注册 DSH 资源可见市场；需 DSHResource 实体与 attestation。
- Objective：资源注册/证明/池/容量可用，市场门禁生效。
- Human Approver / Date：待批准
- Manager：Manager Agent
- Developer：FLT 主责（另定）

### 2. Demo Scenario
- 步骤：注册 DSH 资源（mTLS+节点密钥+tenant）→ 上报 attestation → 池可用性 → 未注册资源目录空/403。
- 参考：`architect/execution-pool-and-dsh-registration.md`。

### 3. Task Checklist
- [ ] DSHResource 表与 API
- [ ] attestation（mTLS/节点身份/tenant）
- [ ] 复证/轮换/吊销
- [ ] ExecutionPool（标签/容量）
- [ ] 市场门禁（未注册不可见/403）
- [ ] 测试

### 4. 技术边界
- 主责目录：`governance/src/fleet-v1.ts`、`governance/db/migration-*`、`node-agent/`
- 禁止：SEC 注册表、UI、MKT
- 依赖：T4-SEC

### 5. Acceptance Criteria
| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | 未注册资源不返回目录 | E2 | 测试 |
| AC-2 | attestation 过期 fail-closed | E2 | 测试 |
| AC-3 | 池容量/标签可查询 | E2 | API 结果 |

### 6. Deliverables
```powershell
npm test -- --filter fleet
```

### 7. 风险/回滚
- Risks：证书/密钥生命周期。
- Rollback：回退 attestation 强制（审计告警）。

### 8. 状态记录
| 2026-11-11 | BACKLOG | Manager | 待批准 | 本文件 |

---

## T4-RUN — TaskRun 状态机 v2 与 Lease

### 1. 基本信息
- Task ID：T4-RUN
- Title：TaskRun 状态机 v2（AWAITING_REVIEW/TERMINATION_*）、Lease、证据
- Status：BACKLOG（待批准）
- Priority：P0
- Requirement IDs：REQ-RUN-*、ADR-9/14
- Background：v2.1 需 AWAITING_REVIEW/TERMINATION_* 与 SessionLease。
- Objective：状态机/Lease/证据可用。
- Human Approver / Date：待批准

### 2. Demo Scenario
- 步骤：创建 Task → 调度 → RUNNING → 高风险 AWAITING_REVIEW → 复核 → 终止（安全点/partial）。
- 参考：`architect/immediate-termination.md`。

### 3. Task Checklist
- [ ] TaskRun 状态机 v2
- [ ] Lease 表与 API
- [ ] 终止安全点/partial
- [ ] 证据回写
- [ ] 测试

### 4. 技术边界
- 主责：`governance/src/fleet-v1.ts`、`governance/db/migration-*`、`node-agent/node-agent.mjs`
- 依赖：T4-SEC/T4-FLT

### 5. Acceptance Criteria
| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | AWAITING_REVIEW 可进入/退出 | E2 | 测试 |
| AC-2 | 终止安全点/partial | E2 | 证据 |
| AC-3 | Lease 到期 fail-closed | E2 | 测试 |

### 6. Deliverables
```powershell
npm test -- --filter run
```

### 7. 风险/回滚
- Risks：状态机扩展破坏旧流转。
- Rollback：保留旧状态路径。

### 8. 状态记录
| 2026-11-11 | BACKLOG | Manager | 待批准 | 本文件 |

---

## T4-MKT — 市场域（Listing/Grant/Subscription）

### 1. 基本信息
- Task ID：T4-MKT
- Title：Listing/ListingRevision、UsageGrant、AutomationSubscription
- Status：BACKLOG（待批准）
- Priority：P1
- Requirement IDs：REQ-MKT-001～010、M-01～M-08、ADR-8/13
- Background：v2.1 新增市场对象。
- Objective：上架/授权/订阅闭环可用。
- Human Approver / Date：待批准

### 2. Demo Scenario
- 步骤：上架 Listing → 审核 → 申请 Grant → 审批 → Grant ACTIVE → 申请订阅 → 审批。
- 参考：`architect/usage-grant-contract.md`、`automation-subscription-contract.md`。

### 3. Task Checklist
- [ ] Listing/Revision 表与 API
- [ ] UsageGrant 表与 API
- [ ] AutomationSubscription 表与 API
- [ ] 审批联动
- [ ] 测试

### 4. 技术边界
- 主责：`governance/src/market/`、`governance/db/migration-*`
- 依赖：T4-SEC/T4-FLT

### 5. Acceptance Criteria
| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | 上架→审核→发布 | E2 | 测试 |
| AC-2 | Grant 授权到组织岗位 | E2 | 测试 |
| AC-3 | Subscription 创建/审批 | E2 | 测试 |

### 6. Deliverables
```powershell
npm test -- --filter market
```

### 7. 风险/回滚
- Risks：与 SEC 审批耦合。
- Rollback：Grant/Subscription 表可逆。

### 8. 状态记录
| 2026-11-11 | BACKLOG | Manager | 待批准 | 本文件 |

---

## T4-AUTO — 自动化与调度

### 1. 基本信息
- Task ID：T4-AUTO
- Title：Scheduler / ExecutionPool / 配额 / 复核 / 停用
- Status：BACKLOG（待批准）
- Priority：P1
- Requirement IDs：REQ-RUN-*、ADR-9
- Background：Event 模式需调度器。
- Objective：订阅→调度→Task→复核→终止可用。

### 2. Demo Scenario
- 步骤：创建订阅 → 审批 → 触发 → 调度到池 → 建 Task → 高风险复核 → 停用终止。
- 参考：`architect/scheduling-and-capacity.md`。

### 3. Task Checklist
- [ ] Scheduler
- [ ] ExecutionPool 调度
- [ ] 配额/排队/TTL
- [ ] 复核
- [ ] 停用终止
- [ ] 测试

### 4. 技术边界
- 主责：`governance/src/automation/`
- 依赖：T4-MKT/T4-FLT/T4-RUN

### 5. Acceptance Criteria
| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | 触发幂等不重复建 Task | E2 | 测试 |
| AC-2 | 无容量排队/TTL 拒绝 | E2 | 测试 |
| AC-3 | 停用即终止 | E2 | 证据 |

### 6. Deliverables
```powershell
npm test -- --filter automation
```

### 7. 风险/回滚
- Risks：调度组件运维。
- Rollback：暂停订阅，回退到手动 Task。

### 8. 状态记录
| 2026-11-11 | BACKLOG | Manager | 待批准 | 本文件 |

---

## T4-DELIV — 会话资源交付

### 1. 基本信息
- Task ID：T4-DELIV
- Title：ReleaseManifest / SessionManifest / Loader / Ready 证据
- Status：BACKLOG（待批准）
- Priority：P1
- Requirement IDs：DD-24～DD-31、ADR-11
- Background：版本固定 + 类型化交付。
- Objective：Manifest 签发/验签/装载/Ready 证据可用。

### 2. Demo Scenario
- 步骤：发布 ReleaseManifest → 会话生成 SessionManifest → DSH 装载 → 强制项失败不 Ready → 重试 Ready → 证据。
- 参考：`architect/resource-manifest-contract.md`、`ready-evidence-schema.md`。

### 3. Task Checklist
- [ ] ReleaseManifest/SessionManifest schema
- [ ] 签名/验签/防重放
- [ ] Loader/装载
- [ ] Ready 证据
- [ ] 测试

### 4. 技术边界
- 主责：`governance/src/delivery/`、`node-agent/`
- 依赖：T4-ASSET/T4-GW

### 5. Acceptance Criteria
| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | Manifest 签名可验 | E2 | 测试 |
| AC-2 | 强制项失败不 Ready | E2 | 测试 |
| AC-3 | Ready 证据可校验 | E2 | 证据 |

### 6. Deliverables
```powershell
npm test -- --filter delivery
```

### 7. 风险/回滚
- Risks：DSH 能力待验证（V-01/V-02）。
- Rollback：关闭会话装载，回退旧激活。

### 8. 状态记录
| 2026-11-11 | BACKLOG | Manager | 待批准 | 本文件 |

---

## T4-GW — Tool Gateway / ToolGrant

### 1. 基本信息
- Task ID：T4-GW
- Title：Tool Gateway、ToolGrant、三执行模式
- Status：BACKLOG（待批准）
- Priority：P1
- Requirement IDs：DD-26、ADR-12
- Background：工具统一引用 + 本地执行受控。
- Objective：Gateway 注册/授权/ToolGrant/本地 PEP 可用。

### 2. Demo Scenario
- 步骤：注册三模式工具 → 会话申请 ToolGrant → 本地 PEP 校验 → GATEWAY 代理/LOCAL 执行/CONNECTOR → 撤销。
- 参考：`architect/tool-execution-modes.md`。

### 3. Task Checklist
- [ ] Gateway 注册
- [ ] ToolGrant 签发/校验
- [ ] 本地 PEP
- [ ] 三模式
- [ ] 测试

### 4. 技术边界
- 主责：`governance/src/`（gateway）、`mcp-connectors/`
- 依赖：T4-SEC

### 5. Acceptance Criteria
| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | ToolGrant 短 TTL 生效 | E2 | 测试 |
| AC-2 | 本地工具参数约束生效 | E2 | 测试 |
| AC-3 | GATEWAY 审计完整 | E2 | 审计 |

### 6. Deliverables
```powershell
npm test -- --filter gateway
```

### 7. 风险/回滚
- Risks：本地执行器可信性。
- Rollback：关闭 LOCAL 模式，仅 GATEWAY。

### 8. 状态记录
| 2026-11-11 | BACKLOG | Manager | 待批准 | 本文件 |

---

## T4-ASSET — Skill 内容寻址与评估绑定

### 1. 基本信息
- Task ID：T4-ASSET
- Title：Skill 内容寻址/版本化、ReleaseManifest 生成、评估绑定
- Status：BACKLOG（待批准）
- Priority：P2
- Requirement IDs：REQ-AST-*、REQ-EVA-*、TG-12
- Background：Skill 内容无 digest/版本化；ReleaseManifest 需生成。
- Objective：Skill 内容寻址 + Manifest 生成 + 评估绑定可用。

### 2. Demo Scenario
- 步骤：发布 Skill → 内容寻址 digest → ReleaseManifest 生成 → 评估绑定。
- 参考：`architect/resource-manifest-contract.md` §3.3。

### 3. Task Checklist
- [ ] Skill 内容寻址/版本化
- [ ] ReleaseManifest 生成
- [ ] 评估绑定
- [ ] 测试

### 4. 技术边界
- 主责：`governance/src/{compiler,skills,skill-studio,asset-production}.ts`
- 依赖：无

### 5. Acceptance Criteria
| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | Skill 内容有 canonical digest | E2 | 测试 |
| AC-2 | Manifest 双绑定 digest | E2 | 测试 |
| AC-3 | 评估绑定 release | E2 | 测试 |

### 6. Deliverables
```powershell
npm test -- --filter asset
```

### 7. 风险/回滚
- Risks：内容存储选型。
- Rollback：保留旧 skill 存储。

### 8. 状态记录
| 2026-11-11 | BACKLOG | Manager | 待批准 | 本文件 |

---

## T4-UI — 控制台 P15～P22 与 DSH 客户端（已取消独立任务）

> **Human 2026-11-11 决定**：T4-UI **不再作为独立 Task Order**；UI/UX 由各模块的 **Product Designer Agent** 在对应模块 Task Order 内交付（SEC/FLT/RUN/MKT/AUTO/DELIV/GW/ASSET）。以下原内容保留为历史参考。

### 1. 基本信息
- Task ID：T4-UI
- Title：P15～P22 后台 + DSH 客户端
- Status：BACKLOG（待批准）
- Priority：P2
- Requirement IDs：REQ-UI-*、EAAGP-004-v2 设计包
- Background：v2.1 新增后台页面与 DSH 消费面。
- Objective：P15～P22 与 DSH 客户端可走查。

### 2. Demo Scenario
- 步骤：后台 P15 授权管理 → P16 订阅 → P17 池 → P18 监控 → P19 复核 → P20 工具 → P21 资源 → P22 证据；DSH 客户端市场/会话。
- 参考：`.tasks/review/EAAGP-004-v2/` 设计包与原型。

### 3. Task Checklist
- [ ] P15～P22 页面
- [ ] DSH 客户端
- [ ] 真实 API 对接
- [ ] 状态覆盖
- [ ] 测试

### 4. 技术边界
- 主责：`web/`、`console/`
- 依赖：各 API 稳定（T4-SEC/FLT/RUN/MKT/AUTO/DELIV/GW）

### 5. Acceptance Criteria
| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | P15～P22 可走查 | E2 | 截图 |
| AC-2 | DSH 客户端市场/会话 | E2 | 截图 |
| AC-3 | 状态覆盖（空/加载/错误/无权限/UNKNOWN） | E2 | 矩阵 |

### 6. Deliverables
```powershell
npm run test:ui
```

### 7. 风险/回滚
- Risks：API 未稳定。
- Rollback：前端回退到上一版本。

### 8. 状态记录
| 2026-11-11 | BACKLOG | Manager | 待批准 | 本文件 |

---

## 审批汇总（待 Human）

| Task ID | 板块 | 优先级 | 依赖 | 审批 |
|---|---|---|---|---|
| T4-CGATE | 跨域门禁 | P0 | — | ✅ 批准（2026-11-11） |
| T4-SEC | SEC | P0 | CGATE | ✅ 批准（2026-11-11） |
| T4-FLT | FLT | P0 | SEC | ✅ 批准（2026-11-11） |
| T4-RUN | RUN | P0 | SEC/FLT | ✅ 批准（2026-11-11） |
| T4-MKT | MKT | P1 | SEC/FLT | ✅ 批准（2026-11-11） |
| T4-AUTO | AUTO | P1 | MKT/FLT/RUN | ✅ 批准（2026-11-11） |
| T4-DELIV | DELIV | P1 | ASSET/GW | ✅ 批准（2026-11-11） |
| T4-GW | GW | P1 | SEC | ✅ 批准（2026-11-11） |
| T4-ASSET | AST/RBR/EVA | P2 | — | ✅ 批准（2026-11-11） |
| T4-UI | UI | P2 | API | ⛔ **取消独立任务**；UI 由各模块 Product Designer Agent 在各自模块 Task Order 内交付 |

- 决策人：Human
- 日期：2026-11-11
- 说明：**9 份批准**；**T4-UI 取消独立任务**，改由各模块的 Product Designer Agent（SEC/FLT/RUN/MKT/AUTO/DELIV/GW/ASSET）在对应模块 Task Order 内交付 UI/UX。批准后 9 份拆分为 `.tasks/approved/<Task-ID>/task-order.md`，并登记 Assignment。
