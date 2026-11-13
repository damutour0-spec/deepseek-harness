# 设计决策与开放问题（T4-SEC · pd-sec · v2 修订稿）

- 文档状态：**DRAFT / REVISED（2026-11-12）**。以下 `DD-SEC-*` 为 Product Designer 设计建议（**PROPOSED，除注明外未批准**）；`OQ-SEC-*` 区分「Human 已决策（2026-11-11/12）」与「Architect 技术契约待定」。
- 本文件不代替 Decision Log；正式决策由 Manager 汇总、Human 确认。
- 依据：[revision-task.md](./revision-task.md)、[OQ 闭环与并行计划 §2/§6](../OQ-closure-and-parallel-plan.md)、[Decision Log](../decision-log.md)、ADR-8/10/11/12/13/14

## 1. Human 已决策（已同步，不再 OPEN）

| # | 决策 | 结论 | 日期/来源 | 设计落点 |
|---|---|---|---|---|
| H-1 | OQ-SEC-02 导航归属 | SEC 页面归**治理中心·安全与审批**；MKT 只保留申请向导 + 我的申请状态，审批/授权链接到 SEC | 2026-11-12（OQ 计划 §6） | IA 导航、P09～P11、Handoff |
| H-2 | OQ-SEC-03 审批存储 | **扩展 `approvals`**；`approval` 简化表**退役/合并**，不并存两套 | 2026-11-12 | 数据模型 §2.3、Handoff GAP-05 |
| H-3 | OQ-28 组织岗位数据源 | **SEC/企业身份权威 + MKT 只读投影** | 2026-11-11（OQ 计划 §2） | P09 Principal Registry、P01 岗位筛选/下钻 |
| H-4 | OQ-SEC-05/08 撤销角色与批量 | 授权管理员可**单条撤销**；**批量/租户级需二次审批**（职责分离） | 2026-11-12 | M01（单条）vs P12（批量）+ `market-grant-bulk-revoke` |
| H-5 | OQ-SEC-06 密钥一期范围 | 按目标态画 **5 类 purpose**，标注「仅 Release 已实现，其余 NOT RUN」；未实现 purpose 禁用操作 | 2026-11-12 | P07/P08、Handoff GAP-12 |
| H-6 | OQ-29/30/33/37/38/42 | attestation 强度、安全点、风险复核、Session 位置、离线 fail-closed、密钥体系（复用 Release Ed25519 + keyId/purpose 隔离） | 2026-11-11（OQ 计划 §2） | P04/P07/P08、定位文档 §5 |

> 以上均来自既有 Human 决策记录；本修订只同步，不新增/改写决策。

## 2. 设计决策（DD-SEC·v2）

| ID | 主题 | 决定 | 理由 | 状态 |
|---|---|---|---|---|
| DD-SEC-01 | SEC 定位 | 从"审批模块"升级为**企业安全治理控制面**（六类能力） | Human 评审意见；避免把 SEC 缩成审批页 | **已按评审修订**（PROPOSED） |
| DD-SEC-02 | SEC/PDP/PEP 三层 | SEC=治理事实；PDP=策略计算；PEP=执行拦截；SEC Decision ≠ PDP Policy Decision | 防止把审批结论当运行期 allow | **已修订** |
| DD-SEC-03 | 撤权三层权威 | MKT Grant 事实；RUN/GW/DSH 凭证/epoch/fencing/终止；SEC 命令/审批/证据 | R03；禁止 SEC 记已撤而 RUN 仍执行 | **已修订** |
| DD-SEC-04 | Principal Registry | 新增 P09；只读治理视图，不维护主数据；同步异常不显示 ACTIVE | R01；OQ-28 | **已新增** |
| DD-SEC-05 | 批量撤权 | 新增独立 P12 + `market-grant-bulk-revoke` kind + impactSnapshot + 二次审批 + 逐 Grant 结果；**不复用 M01** | R02；OQ-SEC-05/08 | **已新增** |
| DD-SEC-06 | 单条撤销 | 保留 M01（影响预览+原因+勾选）；由授权管理员直接执行 | 单条风险可控；批量才需审批 | 保留（PROPOSED） |
| DD-SEC-07 | 激活回执 | Approval 与 Grant 分状态：APPROVED→ACTIVATION_PENDING→ACTIVE/FAILED/RECEIPT_LOST/PARAM_CHANGED | R06；审批通过≠生效 | **已新增** |
| DD-SEC-08 | fencing 顺序 | 授权失效（epoch/fencing）先于终止回执；在途调用按 sideEffectUnknown；离线 fail-closed | R04；ADR-14 | **已新增** |
| DD-SEC-09 | Hash 展示 | 服务端计算五字段（原始/期望/当前/结果/失效原因），前端只展示 | R12；避免前后端不一致 | **已修订** |
| DD-SEC-10 | Action 注册表 | 新增 P10 只读视图；PROPOSED_NOT_REGISTERED 与 DEPRECATED 可见；注册写入口不在 UI | R07；C-01 | **已新增** |
| DD-SEC-11 | 审计关联 | 新增 P11 关联链检索；缺环显式标"证据缺失"，不推断 | R08；REQ-SEC-008 | **已新增** |
| DD-SEC-12 | 密钥生命周期 | 正常轮换（ACTIVE→ROTATING→RETIRED）与紧急吊销分离；紧急吊销 NOT RUN；未实现 purpose 禁用操作 | R13/R14；OQ-SEC-06 | **已修订** |
| DD-SEC-13 | 页面扩展方式 | 保留 P01–P08 骨架，新增 P09–P12；不推翻重做 | Human"保留 8 页结构" | **已执行** |
| DD-SEC-14 | 状态语义 | 8 状态扩展为跨模块组合（审批/激活/凭证/终止分开显示），不折叠成单一绿色徽标 | R03/R06；REQ-UI-002/006 | **已修订** |
| DD-SEC-15 | 设计质量门禁 | 单文件原型 + 32 项自检 + 48 张 1440×900 截图 | 可复现评审 | **已执行** |

## 3. 剩余开放问题

### 3.1 Blocker / Major（需 Architect 或 Human）

| ID | 问题 | 建议 | 决策人 | 状态 |
|---|---|---|---|---|
| OQ-SEC-07 | 终止证据/补偿队列归属：SEC 聚合读模型 vs RUN 提供 | 建议 SEC 聚合展示、RUN 提供事实；补偿队列归 RUN，SEC 只读+决策入口 | Architect + RUN + SEC | OPEN |
| OQ-SEC-09 | `market-install` 历史审批只读映射范围 | 只读历史视图，不做等价迁移（承接 OQ-31） | Manager + SEC | OPEN |
| OQ-SEC-10 | 审计导出再授权入口 | 独立审计工作区；本模块不做导出 | Human + SEC | OPEN |
| OQ-SEC-14 | 批量撤权 impactSnapshot 变化后的重审批阈值 | 任何目标/影响增加即重新审批；减少需审批人确认 | Architect + SEC | OPEN |
| OQ-SEC-15 | revocationEpoch/fencing 本地缓存持久化与防回滚 | 单调持久化 + 签名时间戳 + 启动校验；离线 fail-closed | Architect + SEC | OPEN |

### 3.2 Architect 技术契约（阶段三/四联合检查，不属 Human 业务决策）

| TC-1 | 四类 kind（含 bulk-revoke）payload/Hash/审批字段 |
|---|---|
| TC-2 | ActivationReceipt 接口、幂等键、异常码 |
| TC-3 | `approvals` 扩展字段与 `approval` 退役/合并 Migration 顺序（C-07） |
| TC-4 | Principal Registry 读模型与同步异常来源 |
| TC-5 | Action 注册表字段/注册状态（C-01） |
| TC-6 | 审计关联索引/关联键 |
| TC-7 | 密钥/信任锚 API 与未实现 purpose 的禁用约定 |
| TC-8 | 批量执行任务/逐 Grant 结果/重试的数据结构 |

## 4. 设计取舍（业务影响）

1. **批量撤权多两步入审批**：单条 4 次点击；批量 5 步 + 二次审批。换来可控的组织级撤权与逐项结果，符合 Human 决策 H-4。
2. **激活回执丢失不显示"已生效"**：审批已通过但业务可能未生效；页面显示 RECEIPT_LOST + 幂等查询，避免误判。
3. **撤权页按责任模块展示**：可能比单一状态更"复杂"，但这是 R03 要求的权威边界；否则用户无法判断"命令发了但 RUN 没执行"。
4. **Principal Registry 只读**：不提供主数据编辑；异常处置依赖企业身份同步，避免形成第二套身份体系。
5. **密钥目标能力画但禁用**：页面完整但操作禁用 + NOT RUN 标注；若 Human 希望一期只画已实现部分，可裁剪（见 H-5 的子决策）。
6. **Action 注册表 0 已注册**：演示当前代码尚未注册任何 `sec.*`/`mkt.*`，全部标 PROPOSED_NOT_REGISTERED；不伪造成已上线。

## 5. 追溯

| 决策/问题 | 关联 | 落点 |
|---|---|---|
| H-1～H-5 | OQ 计划 §2/§6、Decision Log | 00/01/06/07/12、原型 |
| R01～R14 | revision-task.md §2/§3 | 00 §4、01、06、10、11、12、原型、截图 |
| DD-SEC-01～15 | Human 评审意见 + 既有 DD/ADR | 本文件、Handoff、原型 |
| OQ-SEC-07/09/10/14/15 | RUN/Manager/SEC/Architect | 待联合检查 |

## 6. 2026-11-13 新增决策（S-C/S-D/S-E 与 TC-SEC-03）

| # | 决策 | 状态 | 设计落点 |
|---|---|---|---|
| S-C | 专用 `sec_resource_revocation` 双人复核；P05 资源吊销视图；P11 `SECURITY_INCIDENT` 链；R-05 改 202 REQUESTED；二期并入 approvals | **Human 已决策**（2026-11-12） | 13 文档、P05 子视图、P11 链、原型 |
| S-D | 事件号 `sec-inc-YYYYMMDD-NNNN`（tenantId+id 唯一）；保留 externalIncidentRef；break-glass 快速建号 | **Human 已决策** | 13 §4/§5、P05/P11 |
| S-E | 7 Action；`request`/`approve` 不同 Principal；break-glass 与事后复核分离 | **Human 已决策** | 13 §3、P05 SoD、原型 |
| S-F | 证书 90d/轮换 60d/overlap 7d；吊销请求 TTL 15min；break-glass 24h 复核 | **Human 已决策** | 13 §4、P05 TTL/倒计时 |
| TC-SEC-03 | DSH 定锁建议 **0.2.2-rc.1**（方案 A），唯一 lock = `governance/config/dsh-version.lock`；工程 NOT RUN | **SEC 建议，待 Human/Manager 确认** | 14 文档；与 GW 对齐 |

**R-05 语义**：提交吊销 → 202 REQUESTED（资源状态不变、TTL 15min）→ 另一主体审批 → 执行+级联；页面不得在 REQUESTED 阶段显示“已吊销”。break-glass 立即执行但必须带事件号并在 24h 内补复核。

新增开放问题：V-1（方案 A 是否批准）、V-2（webhook 按工具名 deny 是否足够/CI 归属）。

## 7. 2026-11-13 实施状态（SEC Developer 执行）

| 卡 | 状态 | 证据 |
|---|---|---|
| TC-SEC-03 | **已实现**：Human 批准方案 A；GW lock = 0.2.2-rc.1；node-agent env/default/fixture/README 同步 | `governance/config/dsh-version.lock`；版本断言 5/5 PASS |
| TC-SEC-01 | **已实现**：`dshSecurityPatch()` 禁用 schedule/tool-schedule；PEP guard 拒绝 schedule/tool-schedule/webhook；升级断言测试 | node-agent 33/33 PASS |
| TC-SEC-02 | **已实现（SEC 侧）**：`sec_resource_revocation` + `sec_security_incident_seq`/`sec_security_incident` + 双人决策表；R-05 202；request≠approve | 迁移 `governance/db/migration-v31-sec-resource-revocation.sql`；嵌入 PG 测试 7/7 PASS |
| 全量 governance | SEC/版本相关 PASS；全量 governance 89/97（8 个失败在 `task-run-review.test.mjs`，非 SEC） | 测试输出 |

**仍 NOT RUN**：生产 DSH 升级演练、远端 CI 流水线、真实资源吊销执行/级联、生产部署验收。
