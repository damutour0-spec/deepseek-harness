# ADR-8～14 可签批清单（Human 审批）

- 用途：供 Human 对平台级 ADR-8～14 逐项签批；签批后由 Manager 分配正式编号、写入 `docs/adr/` 并递增架构蓝图版本。
- 来源：[Architect ADR 草案](./architect/adr-drafts.md) §平台级 ADR-8～14
- 前提：架构影响分析已 CONFIRMED（平台级架构变更）；本清单签批前，所有 ADR 保持 `proposed`。
- 签批规则：每项必须明确选择「批准 / 附条件 / 驳回」；空白不算批准。

## 汇总表

| ADR | 主题 | 一句话决策 | 签批 |
|---|---|---|---|
| **ADR-8** | Session/Event 双模式与 UsageGrant/AutomationSubscription | 确立两类任务模式与两类使用权对象；共享上架/审核/目录/证据/审计，审批 kind 分开 | ✅ 批准　2026-11-11 |
| **ADR-9** | 自动化与调度板块 | 把蓝图 §7.4「任务下发」升格为独立板块（订阅生命周期/执行池/调度/配额/复核/停用） | ✅ 批准　2026-11-11 |
| **ADR-10** | DSH 资源注册与 attestation 门禁 | 新增 DSHResource 实体；mTLS + 节点身份 + tenant 绑定；未注册资源不可见/403 | ✅ 批准　2026-11-11 |
| **ADR-11** | 会话资源交付（两级 Manifest + Lease） | ReleaseManifest + SessionManifest + 短租约；类型化交付、签名、fail-closed | ✅ 批准　2026-11-11 |
| **ADR-12** | Tool Gateway / ToolGrant / 本地执行 | 三执行模式（GATEWAY/LOCAL/CONNECTOR）；Gateway 控制面 + 本地 ToolGrant + 本地 PEP | ✅ 批准　2026-11-11 |
| **ADR-13** | market-install 退役与历史迁移 | 旧安装链降级为 Event/池级部署参考；`market-install` 退役，由 grant/subscribe 取代 | ✅ 批准　2026-11-11 |
| **ADR-14** | 立即终止安全点与离线 fail-closed | 撤权/停用：安全点结束、partial 标记、已完成事实不改写；离线租约到期 fail-closed | ✅ 批准　2026-11-11 |

## 逐项详情

### ADR-8：Session/Event 双模式与 UsageGrant/AutomationSubscription
- **决策**：① `UsageGrant`（Session：组织岗位授权、长期、能力只减不增、固定版本、无 per-user 安装）；② `AutomationSubscription`（Event：触发器+模板+池/标签+调度/配额/输出/失败/复核）；③ 共享上架/审核/目录/证据/审计，审批 kind 分开。
- **备选**：单一 Grant / InstallSnapshot+mode / 两套独立系统（均不采用）。
- **权衡**：清晰可撤销；新增对象/表/API/kind。
- **待决**：OQ-28 组织岗位数据源、OQ-31 历史迁移。
- **签批**：✅ 批准　2026-11-11

### ADR-9：自动化与调度板块
- **决策**：§7.4 升格独立板块；订阅生命周期、ExecutionPool、调度（触发器→dispatchKey 幂等→候选→LOAD_AWARE→Task/TaskRun）、配额、无容量排队+告警+TTL、高风险复核、停用终止。
- **权衡**：可解释/可恢复/可扩容；新增调度组件与容量运维；需 RUN 域 TaskRun 状态扩展。
- **待决**：OQ-32 触发类型、OQ-33 复核策略、OQ-34 无容量策略。
- **签批**：✅ 批准　2026-11-11

### ADR-10：DSH 资源注册与 attestation 门禁
- **决策**：新增 `DSHResource`；mTLS 证书 + 节点 Ed25519 挑战 + tenant 绑定；复证/轮换/吊销；门禁：REGISTERED + attestation + tenant 匹配，否则目录空/403。
- **待决**：OQ-29 设备合规声明是否硬门禁（BLOCKER）。
- **签批**：✅ 批准　2026-11-11

### ADR-11：会话资源交付（两级 Manifest + Lease）
- **决策**：`eaagp.release-manifest/v1`（发布时不可变、签名、类型化 entries、delivery、mandatory、无 secret）+ `eaagp.session-manifest/v1`（每会话裁剪、签名、Lease/nonce/TTL）+ Ready 证据；fail-closed。
- **权衡**：版本固定 + 按类型交付；新增 Manifest/Lease/证据链。
- **待决**：OQ-42 签名密钥、OQ-43 装载超时。
- **签批**：✅ 批准　2026-11-11

### ADR-12：Tool Gateway / ToolGrant / 本地执行
- **决策**：三模式（GATEWAY 远程 / LOCAL 本地 / CONNECTOR 企业连接器）；Gateway 做注册/授权/ToolGrant/审计/撤销；本地工具凭短 TTL ToolGrant + 本地 PEP + 签名证据；不下发实现代码（打包 MCP Server 另议）。
- **待决**：OQ-37 本地工具范围、OQ-38 离线、OQ-40 证据粒度。
- **签批**：✅ 批准　2026-11-11

### ADR-13：market-install 退役与历史迁移
- **决策**：旧安装链降级为 Event/池级部署参考；`market-install` 退役，由 `market-agent-grant`/`market-automation-subscribe` 取代；历史审批/快照保留只读并映射。
- **待决**：OQ-31 历史迁移方案。
- **签批**：✅ 批准　2026-11-11

### ADR-14：立即终止安全点与离线 fail-closed
- **决策**：撤权/停用后新任务拒绝，运行中任务在**安全点**结束（不硬杀）、标记 partial、已完成事实不改写；离线时 Lease 到期 fail-closed。
- **待决**：OQ-30 安全点定义（BLOCKER）、OQ-43 时间窗。
- **签批**：✅ 批准　2026-11-11

## 签批后动作（Manager）

1. 为通过项分配正式 ADR 编号，写入 `docs/adr/`，状态 `proposed` → `accepted`（仅 Human 批准项）。
2. 递增架构蓝图 v2.0 → v2.1（按 ADR 增补）。
3. 更新技术方案 v1.1 → v1.2。
4. 对附条件项记录条件并转 Task Order。
5. 启动 C-01～C-07 增量复核（若 Human 同意立项）。

## Human 总签批

- 决策人：Human
- 日期：2026-11-11
- 意见：已查阅，ADR-8～14 **全部批准**
