# 0017. MKT 使用权与 SEC 决策、ASSET 权限三权分离（Listing/Application/Grant/Subscription/PDP）

- 状态：proposed（P1-1 契约评审后转 accepted）
- 日期：2026-11-25
- 决策者：Architect
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §3.4/§6 D3（FROZEN）；`docs/adr/0010-tool-gateway-toolgrant.md`；`docs/EAAGP-Asset-Ontology-MKT-整体实施方案-2026-11-24.md` §5；P0 实现 `governance/src/market/{listing,grant}.ts`、`sec-approvals.ts`、`pdp.ts`
- 关联契约：[`phase2-p1-mkt-sec-run.md`](../contracts/phase2-p1-mkt-sec-run.md)

## 背景

P0 已有四套「像权限」的对象：`asset_permission`（资产查看/编辑/维护）、MKT `market_grant`（使用权）、SEC `approvals`/`policy`（审批与策略）、Tool Gateway `ToolGrant`（短期工具许可，ADR-0010）。它们语义不同，但都没有一个统一的「用户申请 → 审批 → 授权 → 订阅 → 会话」业务链。

P1 要打通 `Listing → Application → SEC Approval → Grant → Subscription → Session/RUN`（G4），必须先冻结谁来写哪个状态，否则会出现「审批通过即被视为可访问」「订阅存在即绕过 PDP」等越权路径。

## 决策

1. **四个对象、四个权威，互不替代**：
   | 对象 | 权威 | 回答的问题 | 不能推出 |
   |---|---|---|---|
   | `AssetPermission` | ASSET | 谁能看/改/维护这份资产内容 | 谁能运行、能调用工具、能读数据 |
   | `Application` | MKT | 某个主体对某个产品修订提出了什么使用申请 | 已获授权 |
   | `Approval` / `PolicyDecision` | SEC | 这次申请/动作是否被批准、单次操作是否允许 | 任何长期使用权 |
   | `Grant` | MKT（受 SEC 约束） | 哪个主体在什么范围内、到什么时间可以使用哪个 Release 的哪些能力 | 数据权限、工具执行许可 |
   | `Subscription` | MKT | 主体与产品之间的持续订阅关系是否有效 | 能力本身（能力仍由 Grant 固定） |
   | `PDP/PEP` | SEC | 这一**次**操作现在是否允许 | 历史或未来操作 |
2. **主链与事务边界**：`Listing(DRAFT→IN_REVIEW→PUBLISHED) → Application(DRAFT→SUBMITTED) → Grant(DRAFT→PENDING_APPROVAL) → SEC Approval(APPROVED) → Grant(ACTIVE) → Application(APPROVED) → Subscription(PENDING→ACTIVE) → Session(需要 ACTIVE Grant[+ACTIVE Subscription])`。
   - Application 提交与 Grant 草稿创建、SEC 审批创建**同事务**（沿用 P0 `submitGrant` 语义：审批通过不直接 ACTIVE，必须经 `activateGrant` 校验收据）。
   - **P1 不新增 SEC 审批 kind**：Application 不进入 SEC 枚举；它只持 `approvalId/grantId` 外键投影。SEC 的 `APPROVAL_KIND`/DB CHECK/Payload 校验在 P1 不变。
3. **能力只减不增**：Application 请求的能力必须是 ListingRevision `capabilityManifest` 的精确子集（复用 `resolveRequestedCapabilities`）；Grant 的能力是 Application 的子集；SessionManifest 的能力是 Grant 的子集。任何一层都不允许「补全」或「扩展」。
4. **Subscription 不授予能力**：Subscription 只固定「主体 ↔ ListingRevision ↔ 生效中的 Grant」关系。Subscription ACTIVE 且 Grant REVOKED → 访问仍被拒（Grant 权威）。
5. **Session 新增两道实时检查**：签发与每次 Resolve 都要校验 Grant ACTIVE（未过期/未撤销）+ Subscription 状态（当该租户/产品启用 `subscriptionRequired` 时）。检查顺序固定：身份 → 会话/Manifest → Grant → Subscription → PDP → Provider/Tool。任一失败 fail-closed。
6. **ToolGrant 与 MKT Grant 不同名不同物**：MKT Grant 表 `market_grant`（业务使用权）；Tool Gateway 短期许可沿用 ADR-0010 术语 `ToolGrant`，P1 不合并、不复用表。

## 备选方案

- **A（否决）** 以 Approval 作为访问凭据：审批是决定，不是时效与范围契约；会导致永久越权。
- **B（否决）** Grant 直接替代 PDP：Grant 是粗粒度、长时效的使用权，无法表达数据范围、参数约束与撤销即时性。
- **C（否决）** 新增 `market-application` SEC kind：会改 P0 FROZEN 的 SEC 枚举与 DB CHECK，收益仅是命名整齐，风险大于收益。
- **D（采纳）** Application 作为 MKT 业务对象 + 复用 `market-agent-grant` 审批 + Grant/Subscription 分层 + PDP 实时（本 ADR）。

## 后果

- 正面：越权/过期/撤销有三层可测的拒绝点（Grant、Subscription、PDP），并且每层错误码不同，便于 QA 定位。
- 正面：SEC 零改动，P1-6 不触碰 P0 审批契约。
- 负面：Application 与 Grant 状态存在投影一致性负担（Application 状态由 Grant + Approval 派生并落库），必须用同一事务维护，且需要一致性测试。
- 负面：Subscription 引入新的会话门；为避免破坏 P0 会话回归，P1-6 以租户/产品级开关 `market.subscription.required`（默认 false）灰度，P1-9 必须在 true 下验收，且不得把开关作为长期旁路。
- 负面：`session-api.ts` / `session-store.ts` 需增加 Subscription 与撤销纪元检查（P1-5/P1-6 协调点）。
