# EAAGP-003 差距、风险与返工闭合分析

- 状态：`proposed`；输入为指定基线静态核对，目标均未实施。
- 权威差分：[Action／PEP 矩阵](./permission-matrix.md)、[目标架构](./architecture-design-package.md)、[实施切片](./implementation-slices.md)。

## 1. 总述

当前不是“没有安全组件”，而是组件没有形成不可绕过的连续链。Fleet／事件对象归属、SSO 成员读取、生产启动检查、Release 验签、DSH 工具 PEP、动态上下文密文可复用；PDP 与资源 PEP 脱节，审批、离线、审计未绑定完整执行事实。

| 当前事实 | 风险 | 返工后的闭合位置 |
|---|---|---|
| `index.ts` 只做认证与成员读取 | 把认证误当对象授权 | 路由 security＋Resolver＋PDP＋最终 PEP，FLOW-01～07 |
| `/authz/check` 任意 user、allow-only、未被业务共同消费 | 可跳过、无 deny／对象／版本 | SEC-ADR-01／03；Action 注册表 |
| 列表 tenant 查询可选、多个对象按 ID 直读 | 跨租户枚举与读取 | 列表下推、详情统一 404、权威父子回填 |
| Studio principal／roles／scopes、审批人可自报 | 主体伪造与提权 | Principal 服务端派生；approver 只取 req.auth |
| 审批缺完整 hash／nonce／Round／结果核实 | 参数篡改、跨对象重放、假成功 | FLOW-03；SEQ-03／04／10；SEC-11 |
| 全局幂等 key 重放首响应、onSend 才写 | 跨主体泄露、异载荷、并发双写 | 六段键＋IN_PROGRESS＋409＋legacy quarantine；SEC-13 |
| 租约共享截断 HMAC、自报范围、无持久配额 | 伪造、超界、重启丢计数、恢复缺口 | lease-v2＋LeaseUsage＋sequence 对账；SEC-15 |
| 审计直查旧表、导出无分阶段授权 | 二次泄露、改写历史、READY 后撤权绕过 | append-only＋WORM＋ExportJob 再授权；SEC-14 |
| 旧界面只有概念卡片 | 拒绝／异步／恢复不可走查 | 六工作区静态图＋五个交互案例 |

## 2. REQ-SEC-001～009 差距与验证

| Requirement | P0／P1 差距 | 设计差分 | DESIGN-E0／后续证据 |
|---|---|---|---|
| REQ-SEC-001 | 管理接口过宽、角色全局、撤权未传播缓存／审批／租约 | Principal 版本化、目标 tenant 管理、撤权同事务＋Outbox | SEC-02／12；I-01～05、真实 SSO／撤权 |
| REQ-SEC-002 | Action 混用、同租户即管理、数据范围不完整 | canonical 注册表、旧别名受控、五元 PDP、独立 raw／export | SEC-01／02／10；A／R 用例 |
| REQ-SEC-003 | AST／RBR／KCX／RUN 对象旁路，MKT 无正式路由 | 每真实路由 PEP；MKT proposed 默认拒绝；内部执行点再验 | SEC-02／10；R-01～08、路由 100% |
| REQ-SEC-004 | 审批人伪造、hash／nonce／Round／幂等／结果不闭合 | ApprovalRequest／Decision／Execution＋RBR 一对一＋六段幂等 | SEC-03／04／11／12／13；P-01～07 |
| REQ-SEC-005 | 租约信任、绑定、配额、节点持久与恢复缺失 | 独立 Ed25519、R3 fail-closed、持久配额、恢复 quarantine | SEC-05／15；L-01～07、真实节点 |
| REQ-SEC-006 | Resolver／轮换／全出口未统一 | secretRef 单用途解析、Provider／遥测／MCP／SOC Egress | SEC-09；S-01～06、出口证据 |
| REQ-SEC-007 | 原文／快照／恢复存储分权不足 | search／raw／snapshot 分权，密文一次确认，敏感 SDK 阻断 | SEC-07／09；R-05、S-04 |
| REQ-SEC-008 | 审计不统一、可改写、导出不再授权、UNKNOWN 不明 | append-only＋外部锚定＋逐阶段导出审计＋对账 | SEC-06～09／13～15；AU／P／L |
| REQ-SEC-009 | 治理 UI、渐进 Migration、企业身份证据缺失 | 六工作区、expand→backfill→shadow→enforce→quarantine | 全部仅 DESIGN-E0；M／RB／浏览器／E3 NOT RUN |

## 3. P0 不可降级项

1. 请求体 tenant／principal／roles／approver／node／who 永不成为授权来源。
2. `ast.version.consume` 不等于 `ast.content.read`；`rbr.role.execute` 不等于任意 `run.tool.invoke`；目录可见不等于安装／执行。
3. 详情防枚举不妨碍内部安全审计记录真实 OBJECT_TENANT_DENIED；授权后端故障不能降级 allow。
4. 审批范围变化必须新 hash／新 Round／新 nonce；CONSUMED 不等于业务 SUCCEEDED。
5. nonce 唯一不能跨 Approval／Release；同幂等键 IN_PROGRESS 不得双业务；历史 key 不猜主体。
6. R3 一律禁止离线；离线撤权窗口不可声称为 0；恢复缺口必须 quarantine。
7. metadata／raw／export 独立；READY 后仍需下载再授权；本地 hash 链不代替 WORM。
8. 模拟 OAuth、测试 CA、静态源码、Python 参考模型均不能升级为企业 E3。

## 4. 风险登记与残余边界

| 风险 | 设计控制 | 本轮后仍未验证／残余 |
|---|---|---|
| 跨租户读取／提权 | 权威 Resolver、PDP、列表下推、404、角色上限 | 全资源 Migration、真实 API 与数据质量 NOT RUN |
| Action 映射混淆 | canonical 注册表、未知／歧义拒绝、只存 canonical | 所有旧客户端清单与弃用窗口待实施 |
| 审批竞争／参数篡改 | 唯一约束、固定锁顺序、实际 hash、当前 PDP | PostgreSQL 隔离、锁与 Connector 计数 NOT RUN |
| 撤权缓存失效 | 三类版本＋policy／resource／request 绑定、高风险重检 | 多实例传播时延与故障注入 NOT RUN |
| 外部 UNKNOWN | executionId／receipt 对账、不盲重试 | 外部系统查询／幂等能力不同，需 E3 |
| 离线超界 | 签名、白名单、quota／epoch／TTL、本地持久、对账 | 撤权窗口无法为 0；真实节点重启／断网 NOT RUN |
| 审计改写／二次泄露 | append-only、分链、签名 checkpoint、WORM、导出再授权 | 有权限者可重写本地链，必须外部锚定；WORM／SOC NOT RUN |
| 秘密／敏感原文外发 | secretRef、单用途 Resolver、Egress、SDK 阻断 | DSH／Provider 全行为需真实网络证据 |
| 迁移误授权 | expand／backfill／shadow／分域 enforce／quarantine | 历史 admin／tenant／digest 需 Human 清单与盘点 |

## 5. 迁移与回滚风险

- expand 只新增，不立即 NOT NULL；backfill 只信权威关系；shadow 只比较；enforce 分域；quarantine 持续默认拒绝。
- 回滚上一应用／策略／UI，保留新表、审计、Outbox 与隔离事实；不恢复任意 admin、不关闭认证、不重新开放旧写。
- 已发生业务写、已外发、已下载导出和离线超界不由代码回滚消除，必须独立补偿、接收方处置与安全事件流程。

## 6. 仍需 Human／外部决策

全局 admin 映射、角色可委派范围、ShareGrant／MKT 业务语义、R2 离线白名单与 TTL／quota、R3 收紧、审计保留／raw／export／WORM、UNKNOWN 重试政策、企业身份／CA／业务测试材料和责任人。未批准时按[架构设计决策卡](./architecture-design-package.md)的保守默认值拒绝。
