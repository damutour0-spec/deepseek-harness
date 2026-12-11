# EAAGP-003 Acceptance Plan

- 状态：`proposed`，供后续 Developer 自测与 QA 独立验收
- 本轮仅执行 DESIGN-E0，实际结果见[场景验证报告](./scenario-validation-report.md)；E1／E2／E3、浏览器、生产源码、QA 与 Human 验收均 **NOT RUN**。
- 关联：[现状证据](./current-state-matrix.md)、[权限矩阵](./permission-matrix.md)、[目标设计](./architecture-design-package.md)、[实施切片](./implementation-slices.md)

## 0. Requirement—设计—场景—UI—后续验收追踪

| Requirement | 设计主线／时序 | DESIGN-E0 场景 | UI | 后续 E1～E3 |
|---|---|---|---|---|
| REQ-SEC-001 企业身份与租户 | FLOW-01；SEQ-01／06 | SEC-02、SEC-12、SEC-18 | A／E | I-01～I-05、M-02、真实 SSO／组织撤权 |
| REQ-SEC-002 功能与数据权限 | FLOW-01／02／06；Action 注册表 | SEC-01、SEC-02、SEC-10、SEC-19 | A／E | A-01～A-05、R-01～R-08 |
| REQ-SEC-003 对象级 PEP | FLOW-02／05／06；SEQ-01／02 | SEC-02、SEC-10、SEC-17、SEC-18、SEC-19 | E | R-01～R-08、M-04、直接 API 反例 |
| REQ-SEC-004 审批与执行 | FLOW-02／03／04；SEQ-03／04／05／06／10 | SEC-03、SEC-04、SEC-08、SEC-11～SEC-13、SEC-16、SEC-17、SEC-21、SEC-22 | B／F | P-01～P-07、并发／撤权／业务回执 |
| REQ-SEC-005 离线租约 | FLOW-05；SEQ-07 | SEC-05、SEC-15、SEC-20 | C | L-01～L-07、真实断网／重启／恢复 |
| REQ-SEC-006 秘密与出口 | FLOW-06；SEQ-08 | SEC-09 | C／F | S-01～S-06、Resolver／代理／Provider |
| REQ-SEC-007 敏感数据与上下文 | FLOW-06；SEQ-02／08 | SEC-07、SEC-09 | D | R-05、S-01～S-06、raw／SDK 阻断 |
| REQ-SEC-008 审计与导出 | FLOW-03／04／05／07；SEQ-04／05／07／09／10 | SEC-06～SEC-09、SEC-13～SEC-16、SEC-20～SEC-22 | B／C／D／F | AU-01～AU-07、P-04～P-06、L-06、WORM／SOC |
| REQ-SEC-009 UI／Migration／生产身份 | 全部 FLOW；实施 S0～S8 | 全部仅设计规则，非 Migration／E3 证据 | A～F | M-01～M-07、RB-01～05、浏览器、真实 CA／企业 SSO |

DESIGN-E0 的场景映射只证明参考模型断言存在，不能替代右侧后续验收。

## 1. 验收原则与证据等级

1. 每个允许场景必须有拒绝场景，同时断言响应、数据库副作用、Decision、AuditEvent 和必要的业务回执。
2. 越权详情不泄露对象存在性；对外 safe reasonCode 与内部详细审计分开。
3. 测试源码、历史运行记录和本轮实际结果分开报告；外部材料缺失时保留 E3 未验证，不以 mock 替代。
4. 任何“通过”必须关联当次命令、环境、时间、日志／结构化报告和未覆盖项。

| 等级 | 环境 | 必须覆盖 | 不得外推 |
|---|---|---|---|
| E0 | 纯函数／单元测试 | canonical、hash、策略 deny、状态机、配额、脱敏、错误、幂等 | DB／路由／外部系统 |
| E1 | 隔离 PostgreSQL、Fastify inject／本地服务、mock OAuth／Provider | Migration、事务并发、路由允许／拒绝、撤权、重放、审计链、模拟 SSO | 企业微信／CA／真实业务写 |
| E2 | 真实 HTTPS／mTLS、隔离 CA、真实 DSH／节点／Connector、出口代理、WORM／SOC 测试实例 | 握手轮换、Artifact／Lease 验签、离线恢复、出口阻断、外部锚定 | 企业生产身份／业务授权 |
| E3 | 企业微信、企业 CA、真实业务系统与企业安全设施 | 真实回调、组织撤权、证书签发轮换、业务回执、SOC／WORM 与责任人签认 | 未覆盖法规自动合规 |

## 2. 身份、功能权限与撤权（I／A）

| ID | 等级 | 允许场景 | 拒绝／异常场景 | 必须证据 |
|---|---|---|---|---|
| I-01 登录与无成员 | E1／E3 | 有效 SSO 和有成员用户进入授权租户 | state／nonce 缺失或重放、Provider 失败、无成员访问业务 | callback／会话结果、用户状态、Decision、审计；E3 真实回调 |
| I-02 成员管理 | E1 | 目标租户管理员授予成员／默认租户 | 他租户管理、自我提权、非 active 用户／租户 | 前后成员版本、403／404、AuditEvent |
| I-03 组织同步／revoke | E1／E3 | org_sync_service 或授权管理员执行 | 任意认证用户 sync／revoke、伪造回调、Provider 异常批量误离职 | 服务身份、回调验签／去重、sync run、错误与审计 |
| I-04 撤权传播 | E1／E2 | 合法期间动作可追溯 | 离职／调岗后新请求、未消费审批、在线租约、新高风险工具继续执行 | 状态版本、下一请求、审批 revoked、命令实际生效、租约 epoch |
| I-05 缓存与历史 | E1 | 有效版本内允许 | 版本不符／缓存后端故障时敏感动作 fail-open；删除历史掩盖撤权 | 缓存键／TTL、故障注入、历史事件与当前访问决策 |
| A-01 功能权限分离 | E0／E1 | 有精确 Action 的角色执行 | 同租户成员无 execute／manage／approve 仍操作 | Decision reason、无业务副作用、审计 |
| A-02 数据范围 | E0／E1 | dataScope 子集内访问 | scope 超集、字符串伪造、classification／environment 不符 | ABAC 输入、过滤 SQL／外部查询、结果摘要 |
| A-03 deny 与默认拒绝 | E0／E1 | 精确 allow 且无 deny | allow＋deny 命中、无 allow、敏感通配符 | 策略版本、候选规则、DENY 与审计 |
| A-04 Environment／Context | E0／E1 | prod＋强认证＋正确 TaskRun／Assignment | dev 规则用于 prod、弱认证、TaskRun／Assignment 不符 | Environment／Context、Decision obligations |
| A-05 策略管理 | E1 | 双人发布不可变版本／回滚 | 任意用户写／发策略、自我提权、无约束敏感 `*` | diff、模拟结果、审批、版本与审计 |

## 3. 资源 PEP 与跨租户（R）

| ID | 等级 | 允许场景 | 拒绝场景 | 必须证据 |
|---|---|---|---|---|
| R-01 资产列表／详情 | E1 | 本租户 list／metadata／content 分权访问 | 不传 tenant 越界列表、他租户 ID、无 content 读正文 | SQL 过滤、分页、404 防枚举、Decision／审计 |
| R-02 资产冻结／发布 | E1 | editor 冻结本租户 Draft；publisher 发布同 digest 已评估版本 | 他租户、无 Action、冻结后改内容、评估 digest 不符 | revision、digest、evaluation、前后 hash、审计 |
| R-03 RolePackage／Artifact | E1 | 同租户或精确 ShareGrant 的已发布版本组装／构建 | latest、未评估、跨租户未共享、越权知识、秘密扫描失败 | 每引用 Decision、packageDigest／contentDigest、构建日志 |
| R-04 Release／Target | E1／E2 | 批准 digest／selector／scope 后灰度到同租户实例 | 审批后改 selector、跨租户目标、跳过评估、无 rollout 权限 | 签名 v2、目标关系、Outbox、节点实际激活 |
| R-05 知识／Context | E1／E2 | search 返回 ACL 内引用；raw reader 读独立范围；runtime 一次消费密文 | 请求体伪造 roles／scopes、无 raw、跨 Snapshot、密文重放、普通 auditor 读正文 | 查询与 ACL 版本、contextHash、nonce、原文访问审计 |
| R-06 Marketplace | E1 | 共享目录可见；审批后固定快照安装目标租户 | 可见即安装、自审、跨租户改原包、安装后无 execute 直接运行 | ShareGrant、双租户审批、来源／安装 digest、执行拒绝 |
| R-07 Fleet／Event | E1／E2 | 节点操作自身 Instance／Assignment／TaskRun／Snapshot／事件 | 伪造 node／tenant、Node B→Node A、跨实例、事件覆盖 | 证书指纹、对象关系、eventId 去重、只追加事件 |
| R-08 TaskRun／工具 | E1／E2 | role.execute＋Assignment＋scope 创建；工具 envelope 合法 | 同租户无 execute、未授权版本／数据、归档后控制、匿名 Connector 旁路 | TaskRun 冻结事实、run.control Decision、工具执行回执 |

## 4. 审批、业务结果与重放（P）

| ID | 等级 | 允许场景 | 拒绝／异常场景 | 必须证据 |
|---|---|---|---|---|
| P-01 审批人与职责分离 | E1 | 有效 approver 满足 quorum | approverId 伪造、自审、同一人重复计入、越租户／risk | req.auth、决策唯一约束、审计 |
| P-02 payloadHash | E0／E1 | 完全匹配参数消费 | 工具参数、TaskRun、resource、dataScope、target、评估、策略任一变化 | canonical 测试向量、实际重算 hash、APPROVAL_PAYLOAD_MISMATCH |
| P-03 时效与取消 | E0／E1 | pending／approved 有效期内处理 | 过期、requester cancel、身份／策略撤权后消费 | 状态机、expiresAt、revoked reason、审计 |
| P-04 nonce 原子消费 | E1 | 单次 approved→consumed→execution | nonce 重放、两个并发执行、重复业务调用 | 行锁／唯一约束、仅一条 ActionExecution、外部调用计数 |
| P-05 重试与幂等 | E1 | 同主体／tenant／route／key／hash 重放同响应 | 跨主体响应重放、同 key 不同 hash 非 409、in-progress 并发重复写 | 新唯一键、409、响应相同／隔离、业务计数 |
| P-06 业务结果 | E1／E3 | approved→consumed→accepted→succeeded 有真实回执 | approve 冒充成功、failed 写成功、超时 unknown 盲目重试 | execution 状态、businessReceiptDigest、外部系统证据 |
| P-07 Release 签名 | E0／E2 | v2 完整范围与 Assignment 一致 | v1 新生产激活、未知 key、artifact／evaluation／scope 篡改 | 签名 payload、节点验签日志、激活拒绝 |

## 5. 离线、秘密、出口与审计（L／S／AU）

### 5.1 离线租约

| ID | 等级 | 允许场景 | 拒绝／异常场景 | 必须证据 |
|---|---|---|---|---|
| L-01 签名与绑定 | E0／E2 | 受信 Ed25519、Node／Instance／Assignment／Artifact／policy 一致 | 签名篡改、未知 key、复制到他节点、版本不符 | canonical lease、公钥 ID、验证结果 |
| L-02 时间与 epoch | E0／E2 | notBefore／expiresAt／epoch 有效 | 过期、时钟不可信／回拨、吊销 epoch 过期 | 节点时钟证据、epoch、拒绝事件 |
| L-03 动作与范围 | E0／E2 | 精确 R1 只读动作和 dataScope | 通配符、scope 扩大、普通 Role 权限推导离线写 | action／scope 决策、风险 ceiling |
| L-04 配额与 nonce | E1／E2 | 配额内一次执行，重启后计数保持 | 超 maxRuns／toolCalls／bytes、nonce 重放、存储不可用 fail-open | 持久计数、唯一约束、重启／故障注入 |
| L-05 R2／R3 边界 | E1／E2 | R2 仅显式离线资格 | R3 设备控制／工艺写／权限／秘密／敏感导出断网执行 | 在线 obligations、无有效凭证 fail-closed |
| L-06 恢复对账 | E1／E2 | 连续 sequence、execution 去重、业务回执吻合 | 缺事件、超配额、时间外、重复执行、冲突未 quarantine | 本地／中心 Outbox、对账差异、停止新租约 |
| L-07 撤权窗口 | E1／E2 | 在线撤销立即收紧，离线到期停止 | 宣称离线即时撤权、持续离线自动续期 | 时间线、TTL、epoch 推送与本地拒绝 |

### 5.2 秘密与数据出口

| ID | 等级 | 允许场景 | 拒绝／异常场景 | 必须证据 |
|---|---|---|---|---|
| S-01 secretRef 与扫描 | E0／E1 | Asset／Artifact／日志只存 ref | 明文凭据进入资产、构建、诊断或事件 | 扫描失败、构建无副作用、脱敏报告 |
| S-02 调用点解析 | E1／E2 | 合法 execution 内单用途短时解析 | API 读取秘密、跨 execution 重放、日志／崩溃输出 | Resolver 决策、ref／version／execution 审计，不记录值 |
| S-03 轮换 | E1／E3 | 新版本原子切换，旧版本按窗口撤销 | 未授权轮换、旧版本继续、审计含秘密值 | 版本、影响范围、操作者、结果与审计 |
| S-04 SDK 恢复存储 | E1／E2 | 显式非敏感恢复任务 | 敏感上下文写 JSONL／projection cache／崩溃转储 | classification PEP、文件扫描、拒绝事件 |
| S-05 Egress | E1／E2 | 批准 Provider／Connector／目的地／范围 | 未批准目的地、重定向绕过、Artifact 重新开启禁用遥测 | 代理最终连接、payloadDigest、阻断事件、DSH 事件 |
| S-06 本地部署边界 | E2／E3 | 业务必需模型请求符合批准范围 | 以“本地部署”为由允许未审查外发 | 出口清单、Provider／模型／Artifact 绑定、企业网络证据 |

### 5.3 审计、原文、导出与 SOC

| ID | 等级 | 允许场景 | 拒绝／异常场景 | 必须证据 |
|---|---|---|---|---|
| AU-01 全类别关联 | E1 | 身份／授权／资产／构建／评估／发布／节点／任务／工具／审批／导出／配置均有事件 | 业务成功无审计、actor／request／trace／tenant／policy 关联缺失 | 事件 Schema、trace 时间线、事务回滚无副作用 |
| AU-02 append-only | E1 | INSERT／SELECT，订正新增 correctsEventId | UPDATE／DELETE、覆盖节点事件、回滚删历史 | DB 权限测试、原始事件与订正链 |
| AU-03 完整性 | E0／E2 | 分链 hash、签名 checkpoint、WORM 锚定验证 | 改事件、断 sequence、伪造 checkpoint、缺外部锚定仍称完整 | 验证报告、Merkle／链头、WORM 证据 |
| AU-04 metadata／raw | E1 | auditor 看元数据；raw_auditor 按范围读原文并留痕 | 跨租户、普通 auditor 读 raw、秘密进入事件 | 两类 Decision、脱敏响应、raw 访问事件 |
| AU-05 导出 | E1／E2 | export＋必要 raw＋目的地授权，manifest 完整 | metadata-only 导 raw、任意目的地、导出无事件、下载链接重放 | ExportJob、过滤器／行数／digest、申请／生成／下载／投递事件 |
| AU-06 SOC | E1／E2／E3 | 服务身份按 tenant／category／classification 增量拉取 | raw／越租户／任意目的地、游标重复造成重复消费 | cursor、服务凭据、拉取审计、SOC 测试／企业证据 |
| AU-07 保留与审计员撤权 | E1／E3 | 撤权后历史仍存在且当前访问受控 | 离职删除历史、保留到期普通 UPDATE 掩盖 | 保留策略、legal hold／加密擦除记录、当前访问拒绝 |

## 6. Migration、真实 TLS 与外部 E3

### 6.1 Migration 与兼容（M）

| ID | 场景 | 通过条件 | 回滚证据 |
|---|---|---|---|
| M-01 重复迁移 | 空库、既有库、重复执行 M1～M7 | additive 可重复，无数据丢失／约束冲突 | 停止新写后旧应用不扩大权限，新表保留 |
| M-02 权威回填 | 完整父子关系、缺父、跨租户、未知 owner | 正常记录正确；冲突 quarantine，不自动 default | 未知归属仍拒绝，事件保留 |
| M-03 影子对比 | 新旧 Decision 允许／拒绝差异 | 每差异有解释，shadow 不计完成 | 回上一策略版本，不恢复全局 admin |
| M-04 分域 enforce | 每域路由清单、旧旁路直接调用 | 100% Resolver／PEP；旧写适配或 410／404 | 回最近 enforce 构建，不关闭认证 |
| M-05 幂等历史 key | legacy key、新同 key 不同主体／payload | 不猜 actor／tenant；新作用域隔离；不同 payload 409 | legacy 只读隔离，不重放他人响应 |
| M-06 签名／租约截止 | v1 Release、旧 HMAC lease、旧审批写 | 历史只读标记；截止后新生产拒绝 | 停新签／高风险执行，历史可取证 |
| M-07 UI／API 兼容 | 控制台与直接 API、旧客户端 | 同一 Decision，错误／版本／弃用明确 | UI 可回退，后端不放宽 |

### 6.2 真实 TLS／mTLS E2

必须重新执行而非只读脚本：

1. 隔离 PostgreSQL＋正式生产入口＋真实 OpenSSL 服务端／node-a v1/v2／node-b 证书。
2. 无客户端证书 HTTPS 健康检查和 Bearer SSO `/auth/me`；不受信自签证书拒绝。
3. node-a 同证书／同 token 幂等；Node B 操作 Node A 心跳／实例／事件拒绝。
4. 已使用 token＋v2 新证书拒绝；新 token＋v2 轮换成功，v1 随后失效。
5. 多租户管理员给既有节点签发其他租户 token 拒绝。
6. 报告必须标临时隔离 CA、`enterpriseCaVerified=false`、`externalWeComOAuthVerified=false`；真实 DSH／resident 范围按实际启动情况记录，不能扩大。

### 6.3 企业微信 E3 前置与步骤

材料：企业微信测试应用 CorpID、受控 Secret、AgentID、可信域名、HTTPS callback、测试部门／用户／调岗或离职账号、企业责任人。Secret 只进入企业秘密系统，不写文档／仓库。

步骤：真实登录／退出／续期→state／nonce 重放→组织同步→无成员用户→调岗／离职／成员撤销→新请求／在线动作／审批／租约收紧。保留脱敏 callback、用户／版本、request／trace、允许／拒绝与责任人签认。只有真实外部回调完成后才能把 `externalWeComOAuthVerified` 置 true。

### 6.4 企业 CA 与业务系统 E3

材料：企业 CA 链、治理面服务端证书、两个测试节点 v1／v2 客户端证书、轮换／吊销流程、信任库分发责任人、脱敏指纹；不得提交 CA／节点私钥。

步骤：企业证书真实握手→不受信证书拒绝→跨节点拒绝→同证书幂等→新 token＋v2 轮换→v1 失效→吊销／断网→恢复对账。只有企业 CA 实际签发与握手完成后才能把 `enterpriseCaVerified` 置 true。

真实业务系统还需测试账号、最小数据范围、测试写对象、幂等／业务回执和补偿负责人。审批通过与业务写结果分别取证；未批准出口需代理阻断事件。SOC／WORM 需企业侧接收、查询和完整性签认。

## 7. 浏览器、并发、故障与回滚验收

### 7.1 浏览器与直接 API

- 运行 `npm run test:ui`：登录、租户选择、资产冻结、发布审批、知识原文、MKT 安装、租约、审计导出。
- 每个 UI 允许／拒绝用直接 API 重放，验证按钮不是安全边界。
- 401 正确重登录，403 不循环；requestId／safe reasonCode 可见，敏感归属不显示。
- 审批后 UI 参数只读，但测试必须绕过 UI 修改 payload 验证后端拒绝。
- `AUTH_DISABLED` 只用于开发测试并有标识，不能作为生产身份证据。

### 7.2 并发与故障

- 两个审批人同 round 同人重复决策只计一次；两个执行者并发消费仅一个成功。
- 两个节点使用同一 lease／nonce 只能归属节点且配额不丢；节点重启后计数可恢复。
- 同一幂等 key 并发 in_progress 不产生两次业务写；同 key 不同 payload 409。
- PDP／DB／SecretResolver／Egress／WORM 故障时敏感动作失败关闭；不自动 allow。
- 中心已提交、外部超时→unknown；恢复后按 execution／businessReceipt 对账，不盲目重试。

### 7.3 回滚（RB）

| ID | 注入问题 | 必须结果 | 禁止做法 |
|---|---|---|---|
| RB-01 策略错误 | 新策略误拒绝／误允许 | 回上一不可变版本，审计保留；未知仍默认拒绝 | 恢复任意 admin、AUTH_DISABLED |
| RB-02 Migration 部分失败 | 回填冲突／约束失败 | 停止新写、冲突 quarantine、旧应用不扩大权限 | 删表／猜 default／跳过约束 |
| RB-03 审批／租约异常 | nonce 冲突、配额不一致 | 停止高风险新执行／新租约，在线对账 | 重开 consumed、复用 nonce、改台账 |
| RB-04 审计／出口异常 | 链缺口、WORM／代理不可用 | 停 raw／export／敏感调用，保存证据并告警 | 删链、关闭扫描、允许任意出口 |
| RB-05 外部业务已发生 | 代码回滚前已有写／外发 | 独立补偿／接收方处置与安全事件流程 | 把配置回滚描述成业务写已撤销 |

## 8. 测试命令、证据格式与退出门槛

后续实施按范围执行：相关模块测试；后端／构建 `npm run test:core`；浏览器 `npm run test:ui`；集成分支根 `npm test`；真实 TLS 与 E2／E3 使用各自受控脚本和结构化报告。**这些命令本轮均 NOT RUN。**

每项证据至少包含：用例 ID、Requirement、commit、环境／数据量、执行命令、时间、实际结果、request／trace／decision／execution、日志或结构化文件、敏感信息脱敏、未覆盖项和 QA 独立结论。

阶段退出：

1. E0／E1 全反例通过前不得进入分域 enforce。
2. 路由 100% PEP、Migration 无未处理冲突、旧旁路关闭前不得进入生产候选。
3. 审批／租约／审计／出口和回滚 E2 通过前不得开放高风险能力。
4. 企业微信／CA／业务系统 E3 未通过前不得声明生产身份链或外部业务验收完成。
5. QA 与 Human 未实际验收前，只能写“待评审／待验收”。
