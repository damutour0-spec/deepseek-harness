# EAAGP-003 精确实施切片、迁移与回滚边界

- 状态：`proposed`；S0 为本轮设计，S1～S8 必须另获 Task Order 与人员分派。
- 建议唯一实施主责：Full-stack Developer C 按依赖串行；Manager 唯一集成，QA 独立验收。
- 关联：[目标架构](./architecture-design-package.md)、[Action／PEP 矩阵](./permission-matrix.md)、[验收计划](./acceptance-plan.md)。

## 1. 依赖、完整交付与共享单写者

```text
S0 契约批准
 → S1 expand／身份／幂等／Audit 初表
 → S2 Resolver／PDP＋AST／RBR backfill＋shadow
 → S3 KCX／MKT 数据权限
 → S4 审批／RBR Round／Execution
 → S5 Fleet／RUN 租约与恢复
 → S6 审计锚定／秘密／出口
 → S7 分域旧写禁用＋共享 UI 收口
 → S8 E2／E3
```

每片包含其 UI、API、Service、Migration、权限、安全、联调、自动化测试、文档、Demo、证据和回滚，不能只交单层。设计评审可并行，生产共享文件不可并行写。`enforce` 按 Fleet→身份→AST→RBR→KCX／MKT→RUN／工具→审计逐域门禁，不等待最后一次性开启。

| 共享区域 | 允许写入切片／顺序 | 精确边界与禁止事项 |
|---|---|---|
| `governance/src/index.ts`、Principal／Decision 类型 | S1 建立；S2 只兼容扩展；后续锁定 | onRequest 只认证／上下文；不得在全局 Hook 猜测所有资源；漏配 security 默认拒绝 |
| `policy.ts`、`fleet-auth.ts` | S1 身份／策略；S2 PDP；S5 节点扩展 | 保留 Fleet 对象链；旧 `/authz/check` 不得成为可绕过的唯一 PEP |
| `v1.ts` | S2 AST／RBR Resolver；S4 Release／审批；S7 旧写禁用 | 同一文件串行；S2 不同时重写审批；S4 不放宽 AST／RBR 动作 |
| `asset-production.ts`／Release 签名 | S2 构建 PEP；S4 签名 v2 | 先 digest／对象权限，再 approval／round 绑定；v1 只历史回放 |
| `context-studio.ts`、`domain-studios.ts`、warehouse／MCP | S3 权威 Principal；S4 envelope；S6 出口 | 顺序不可反；禁止匿名旧资产 API 和 body roles／scopes 旁路 |
| `approvals.ts`／Execution／Outbox | S4 唯一主责 | 同一消费事务、唯一约束和外部 UNKNOWN；不在 DB 事务调用 Connector |
| `lease-v1.ts`、node-agent、Fleet 恢复 | S5 中心→节点→恢复串行 | 不把 `ctxlease` 冒充授权租约；密钥／证书不入库入仓 |
| `audit.ts`、ledger、ExportJob、SDK adapter | S1 初表；S4／S5 事件；S6 完整性／raw／export／敏感阻断 | 历史只追加；前期事件不能成为“WORM 已完成”证据 |
| `console/src/App.tsx`、`api.ts`、共享组件 | 各片最小兼容；S7 唯一收口 | 权限仅投影；拒绝／UNKNOWN／quarantine 同步实现；直接 API 反例不可省 |
| Migration | 当前切片唯一 Migration writer；Manager 串行合并 | expand 先上线；backfill 独立；约束只在 shadow 达标后启用；回滚不 DROP |

## 2. S0：契约、路由清单与 Human 决策

- **交付**：canonical Action／旧别名、Principal／Decision／Approval／Round／Execution／Idempotency／Lease／Audit／Export Schema、真实路由—Resolver 表、错误、UI 状态、E0 场景。
- **路由清单门禁**：每个 AST／RBR／SEC／Fleet／RUN／KCX 现有路由有当前执行点与目标 PEP；MKT 标无路由／proposed；内部 Connector 和节点也列入，不只盘点 HTTP。
- **Demo**：Action 混淆拒绝、RBR 改 selector 新轮次、nonce 跨对象拒绝、撤权缓存、IN_PROGRESS、导出撤权、租约缺 sequence。
- **验收**：REQ-SEC 9/9 追踪；C-01～C-07 有闭合设计；所有 ADR 仍 proposed。
- **回滚**：撤回设计，无运行影响。

## 3. S1：expand、身份、撤权与幂等基座

### DB／Migration

1. `expand`：新增租户化 RoleAssignment、PolicyVersion、ShareGrant、三类身份版本、Approval／Execution／Lease／Audit／Export 初表、新 IdempotencyRecord；资源权威 tenant／digest 字段先可空＋索引。
2. 历史全局幂等 key 复制为 `LEGACY_QUARANTINED` 只读证据，不猜 actor／tenant；新六段唯一键独立。
3. `backfill` 只根据 User／Membership／Role 权威关系；全局 admin 等待 Human 清单，缺失／冲突 quarantine。
4. 回滚 Migration 不 DROP；停止新写、回应用，保留事件和隔离记录。

### API／Service／UI

- Principal Factory、BFF／会话、身份同步／revoke 管理 Action、目标 tenant 成员／角色管理、可委派上限、撤权 Outbox。
- 处理前原子 IN_PROGRESS；同键同载荷完成重放、进行中 409、异载荷 409；外部 UNKNOWN 保留 executionId。
- UI：登录／租户选择／无成员待分配／角色 diff／安全错误／撤权版本；开发身份明确标识。

### 验证与回滚

- E0 canonical／缓存键／幂等向量；E1 空库／既有库／重复 Migration、mock OAuth、跨主体 key、双线程 IN_PROGRESS、历史 key、撤权后下一请求与审批 REVOKED。
- Demo：管理员撤权→旧页面直接 API 拒绝；同 key 两主体不共享响应。
- 回滚上一应用／策略，禁止恢复任意用户 sync／revoke、任意 admin 或弱认证。

## 4. S2：PDP＋AST／RBR 权威回填与 shadow

### DB／Resolver

- 按 AssetVersion→Asset、Variant→Asset、RolePackage→Role、Artifact→Package、Release→Artifact、Target→Instance→Node 回填 tenant／parent／digest。
- 孤立父对象、跨租户未共享、digest 不明进入 quarantine；禁止 default。冲突清零或显式禁访后才加 FK／NOT NULL。

### API／PEP／UI

- 路由 security、Action 注册、版本化 PDP、deny／env／context／obligations、Decision 缓存与审计。
- AST list／read／draft／freeze／publish／deprecate／consume；RBR role／compose／build／release／target 全路由 Resolver。
- 列表授权下推再分页；详情 404 防枚举；compose 逐依赖 PDP；写事务复核 revision／tenant／policy。
- UI 资产／岗位／构建／发布按 Action 投影，safe reason／requestId；无 raw 不显示正文。

### shadow→enforce

1. shadow 同时计算旧／新 Decision，只记录，不以 shadow PERMIT 放行。
2. 输出每路由 allow／deny 差异、资源归属缺口、Resolver／PDP p95／p99、数据量和查询计划；每个差异有负责人和解释。
3. AST、RBR 分别满足路由 100% Resolver／PEP、直接旧 API 反例通过后，逐域 enforce；失败只回该域最近 enforce 构建。
4. Demo：本租户冻结资产；他租户 ID 404；consume-only 读 raw 403；未共享依赖不能 compose。

## 5. S3：KCX／MKT 数据权限与 Connector 主体传播

- **DB**：KnowledgeSource／Document／Snapshot／ContextProvider 权威 tenant／classification／权限版本回填；ShareGrant 约束；MKT 安装快照／来源证明新增表。
- **KCX**：检索从 req.auth／Runtime Principal 派生；ACL＋ABAC 下推；search／raw／snapshot／preview／resolve 分权；Context nonce 一次确认。
- **MKT**：当前无路由，只有批准后才新增 catalog／package／install API；可见、申请、审批、执行分离；固定双 tenant／digest；安装后仍需 `rbr.role.execute`。
- **Connector**：warehouse／MCP envelope 传播 Principal／TaskRun／Assignment／Artifact／dataScope／payloadHash／policy，禁止匿名旧 API。
- **UI**：知识片段／原文、Context 来源与 budget、MKT 来源／目标／安装状态；越权片段不返回，不只隐藏。
- **测试**：伪造 roles／scopes、search-only raw、跨 Snapshot、目录可见不可安装、安装后不可执行、Connector 旁路。
- **回滚**：关闭 raw／跨租户安装／受影响 Connector 新调用；保留元数据与安装事实，不删除证据。

## 6. S4：统一审批、RBR Round 与一次性执行

- **Migration**：ApprovalRequest／Decision／Execution、三个 Round 唯一键、决策／nonce／approval 唯一键、payloadHash、Outbox；历史两套审批只读映射，冲突 quarantine。
- **申请／决策**：approver 只取 req.auth；职责分离／quorum／strong authn；canonical hash；状态含 STALE／SUPERSEDED；修改新建 Round／Request／nonce。
- **同事务**：RBR Round 与 Request 一对一；若未来跨服务，只版本化事件投影并对账，不一致禁止 rollout。
- **消费**：固定锁顺序，重读 Principal／Resource／policy，重算实际 hash，唯一 nonce＋Execution，CONSUMED＋Audit／Outbox；提交后才 Connector。
- **结果**：ACCEPTED／RUNNING／SUCCEEDED／FAILED／UNKNOWN 分事件；明确 receipt 才成功；UNKNOWN 对账。
- **Release 签名 v2**：绑定 round／approval／evaluation／selector／scope／risk／policy／payloadHash；v1 只历史回放。
- **UI**：canonical diff、Round／Decision／Execution／receipt 分行，审批后只读，UNKNOWN 对账按钮。
- **测试**：自审、同人重复 quorum、跨对象 nonce、两请求消费、selector 变化、过期／撤权、业务 UNKNOWN、外部调用计数。
- **回滚**：停受影响高风险新执行；保留 Request／Execution／Outbox；不重开 CONSUMED、不复用 nonce。

## 7. S5：Fleet／RUN 租约与恢复

- **Migration**：独立租约键元数据、lease-v2 绑定、quota／epoch、节点 LeaseUsage／nonce／sequence、中心对账／quarantine；旧 HMAC 租约停新签，历史只读。
- **中心**：签发前校验 Node／Instance／Assignment／Artifact／policy／Action／scope／risk；在线 revoke＋epoch；R3 永不签。
- **节点**：受信 Ed25519 公钥、完整签名、可信时钟、绑定、白名单；本地持久事务消费 nonce＋quota＋sequence＋Outbox，重启不丢。
- **RUN**：TaskRun 创建独立 `rbr.role.execute`＋`run.task.create`，控制 `run.task.control`，工具 `run.tool.invoke`；事件只追加。
- **恢复**：连续 sequence、配额、范围、digest、businessReceipt 对账；缺失／超界 quarantine；重复只去重。
- **UI**：租约全绑定、配额、TTL、撤权窗口、sequence 缺口、R3 无离线按钮、quarantine。
- **测试**：E1 签名／配额／撤权；E2 真实节点断网／重启／篡改／超配额／R3／恢复冲突。
- **回滚**：停新租约与离线动作，在线对账；已发生业务写走补偿，不改台账。

## 8. S6：审计、秘密与统一出口

- **DB**：AuditEvent 全类别、分链／Checkpoint、ExportJob、secretVersion、EgressPolicy、SOC 游标；应用角色 INSERT／SELECT。
- **Audit**：本地业务＋审计同事务；订正新增 correctsEventId；独立 Audit 键签名＋WORM 锚点；缺锚点不 VERIFIED。
- **raw／export**：独立 Action；申请／生成／下载／投递每次 PDP；含 raw 双权限；目的地 Egress；每次动作再审计。
- **SecretResolver**：executionId 单用途短时解析；值不进 API／日志／审计；轮换只记 ref／version。
- **Egress**：Provider／Web／MCP／warehouse／SOC／遥测／导出检查目的地／证书／重定向／分类／范围／hash；敏感 SDK 恢复任务代码阻断。
- **UI**：时间线／trace／raw 申请／ExportJob／撤权后下载拒绝／WORM 状态／secretRef／出口阻断。
- **测试**：append-only、链篡改、缺锚点、READY 后撤权、重定向逃逸、秘密扫描、SDK 敏感阻断；E2 测试 WORM／SOC。
- **回滚**：停 raw／export／敏感调用；保留链／checkpoint；不删事件或关闭扫描。

## 9. S7：共享 UI 收口、分域旧写禁用

- **后端**：旧 assets／tasks／ledger／审批写口适配上文同一 PEP，或明确 410／404；内部 Connector 直接调用也纳入。
- **UI**：六个治理工作区与业务页共享 `DecisionView／ApprovalState／ExecutionState／LeaseState／AuditExportState` 组件；字段与 Schema 对齐。
- **会话**：BFF／HttpOnly／CSRF／state／nonce；401 重登录、403 不循环、404 防枚举、503 授权不可用、UNKNOWN 对账。
- **测试**：`npm run test:ui`＋真实浏览器；每个 UI 用直接 API 重放允许／拒绝；旧写口、无运行时异常、可访问性。
- **回滚**：只回 UI；后端 enforce 与旧写禁用不放宽。

## 10. S8：E2／E3 与投产门禁

- E2：真实 HTTPS／mTLS、隔离 CA、DSH／节点／Connector／出口代理、WORM／SOC 测试实例。
- E3：企业微信、企业 CA、真实业务写／回执、SOC／WORM 企业材料与责任人签认。
- 执行相关模块测试、core／ui、集成 `npm test`、全 Migration、真实 TLS、故障与回滚；每项记录当次命令、环境、数据和证据。
- 外部失败停相关高风险能力，不回退弱认证；测试 CA／mock OAuth 永不填写 enterpriseVerified=true。

## 11. 每片退出与回滚证据

Completion Report 必须包含 Requirement ID、负责目录、接口／Migration 影响、实际路由 PEP、权限与审计、测试命令与结果、证据路径、未覆盖项、外部条件、回滚和 QA 结论。以下任一项缺失不得声称切片完成：

1. expand 可重复、backfill 冲突有清单、shadow 差异有解释、enforce 路由 100%、quarantine 仍默认拒绝。
2. 允许与拒绝同时断言响应、DB 副作用、Audit、Outbox 和外部调用计数。
3. 回滚保留新表／事件，不关闭认证／PEP，不恢复全局任意 admin。
4. 已外发／已写业务不被技术回滚伪装为已撤销；进入独立补偿流程。
