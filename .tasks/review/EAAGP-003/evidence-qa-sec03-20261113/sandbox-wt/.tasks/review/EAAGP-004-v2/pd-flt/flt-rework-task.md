# FLT 模块设计评审返工任务（2026-11-12）

- 来源：Human FLT 评审报告（8 Blocker / 17 Major / 9 Minor）
- 结论：**现在不能冻结**；P0-1～P0-7 七项中 5 项（P0-1/3/4/5/6）存在理解偏差，即使按推荐拍板也需返工页面/原型/截图/Handoff。
- 保留：门禁先于体验、registered≠ready≠可接单、四事实分开、失败/空/UNKNOWN 不互相伪装、候选可解释、NOT RUN 边界规范。

## 1. Blocker（8 项）

| # | Blocker | Owner |
|---|---|---|
| **B1** | 池归属只在 PD 包称「Lead 确认 D1/D3」，与已 accepted ADR-9、架构包 §5.1、技术方案 §3.1 冲突；AUTO 包仍在 `/market/pools` 设计池写操作；**D1–D5 与 Decision Log Human 已确认的 D1–D5 撞号且未入 Decision Log** | Manager（重编号 FLT-D1~D5 + 入 Log）、Human（确认 D1）、Architect（修 ADR-9）、AUTO PD（删写入口） |
| **B2** | 注册向导/立即复证把节点侧密码学动作（贴公钥/challenge/提交签名）放进管理员浏览器，违背 R-01/R-02（mTLS 节点自签）；token「永不显示明文」但无交付通道 | FLT PD（重做 P07）、Architect、Runtime |
| **B3** | 管理面可见性自相矛盾（截图 10 显示 PENDING/SUSPENDED/REVOKED vs screenshot 11/wireframe 藏起）；AC-1 证据错放管理面空态；MKT 用 `X-DSH-Resource-Id` 自报识别，与「服务端解析」冲突 | FLT PD + Human/Manager（A′）+ MKT/DELIV |
| **B4** | 「成员可供并发」= Σ 成员 max，未扣 headroom/Session 预留/全局运行；截图 20 出现「运行中 24 > 成员可供 12」 | Architect（容量指标定义）+ FLT PD |
| **B5** | 池状态机不可用：PAUSED/DRAINING 对运行中语义相同，排队任务未定义；无关闭/取消排空入口；按标签 poolSelector 绕过池状态；多池共享下缩容失效；缺资源级「停止接单」 | Architect + AUTO（语义）、FLT PD（页面）、SEC（关闭权限） |
| **B6** | 读取 API 缺口致 ~25 个 MVP 功能点无 API；D5「不物化」与架构包 §5.4 `market_pool_member` 冲突；「成员」与「可调度候选」口径混同 | Architect + Manager |
| **B7** | 证明过期处理架构内部冲突（契约 §8「TTL fail-closed」vs ADR-14「立即终止」）；TTL 12h 仅出自示例时间戳；网络抖动可能批量终止 | Architect + SEC + Human |
| **B8** | 资源身份信任根无人设计（SEC 无 mTLS CA/节点身份密钥 purpose）；PR-28「合规」与 informational 张力；OQ-29 已关闭但 FLT 仍写 OPEN；吊销无双人复核 | SEC（主）、Human、Architect |

## 2. P0-1～P0-7 评审方推荐决策（待 Human/Manager 拍板）

| P0 | 推荐 | 要点 |
|---|---|---|
| **P0-1** 门禁+可见性 | **A′** | 治理面展示全量（本租户）；消费面列表 200 空 / 动作 403 + `SHR_*`；resourceId 服务端解析；MKT 请求头仅作校验 |
| **P0-2** 证明过期 | **B′** | **安全性失败**（INVALID/吊销/手动）→ 立即终止；**时效性过期**（离线/抖动）→ 只阻断新任务，运行中按 Lease TTL 到期 fail-closed；阈值配置化 |
| **P0-3** 容量口径 | **A** | 池页主数字改 `dispatchableNow`，「成员可供」降级为「成员理论槽位（共享）」；P09 增加去重全局容量摘要（MVP） |
| **P0-4** 池状态机 | **A″** | 明确 PAUSED（入队不派发）/DRAINING（拒绝新任务，运行中继续）/CLOSED（必须运行中=0，**不终止**）；写入口唯一=FLT P02；一期 poolSelector 只允许 poolId；资源级「停止接单（维护）」 |
| **P0-5** 身份/密钥 | 节点侧独占密码学动作；管理面只签发 token（一次性交付）/观察/请求/暂停/吊销；SEC 补 `NODE_IDENTITY`/`ENROLLMENT_CA` purpose；revoke 双人复核 + 安全事件编号 |
| **P0-6** 读取 API | **A** | 最小 API 集 R-09～R-19（资源列表/详情、resume/deregister、attestation/key-rotation 请求、enrollment token、池详情/状态动作、候选双视图、matched-pools、fleet capacity-summary/health、resource-access-events、pool audit） |
| **P0-7** MVP/P1 | **A** | 按切片重排 MVP-S2（门禁）/MVP-S5（池）；AC 证据改 **API 级 E2**（测试 CA + 测试节点 + 可配置 TTL），UI 截图不作 AC 证据 |

## 3. 冻结前必改清单（摘要）

| 优先级 | 改动 | Owner |
|---|---|---|
| P0-1 | D1~D5 改编号（FLT-D1~D5）并入 Decision Log；Human 确认 D1；修订 ADR-9 | Manager / Human / Architect |
| P0-2 | 架构包 §5.1/§5.4、技术方案 §3.1、切片 S5 归属更正；删 `market_pool_member`；`market_dsh_resource`→FLT；定 API/Action 命名空间 | Architect + Manager |
| P0-3 | AUTO 包删池写入口（AUTO-P04/P05/M04→深链）；关 OQ-A05；统一容量指标 | AUTO PD + Manager |
| P0-4 | 重做 P07；P06/P08 改「请求节点」；token 一次性交付；同步 FP/HO | FLT PD + Architect + Runtime |
| P0-5 | 统一管理面可见性（A′）+ 租户作用域；修 S-REG/截图 10/11/wireframe/hi-fi | FLT PD + Human/Manager |
| P0-6 | 《门禁响应规范表》；MKT 改 DSH-01~04 + 请求头；DELIV 错误码映射；定 D06 负责方 | Architect + MKT/DELIV/SEC |
| P0-7 | 《容量指标定义》→ 改 P01/P02/P04/P09 + 重渲截图 | Architect + FLT PD |
| P0-8 | 池状态机 + poolSelector 一期 poolId + 资源级「停止接单」+ P02 动作 | Architect + AUTO + FLT PD + SEC |
| P0-9 | 证明过期安全/时效分级；修订 immediate-termination §2 或契约 §8；阈值/告警 SLA | Architect + SEC + Human |
| P0-10 | SEC 补 enrollment CA/mTLS 信任锚/节点身份 purpose；PR-28「合规」书面解释；吊销双人复核 + 安全事件字段 | SEC + Human |
| P0-11 | 补齐最小 API 集并重写 Handoff | Architect |
| P1 | resume/注销/token 列表/作废/PENDING 超时；截图数据矛盾（12/13/14/17/05/18/20/21）；错误码统一；角色矩阵 AUTO 值班；OQ 清理（撞号/OQ-29/31/34）；板块图改 D1 后版本；P03 加「成员但不可派发」层；UNREACHABLE 容量口径；P10 补 nodeId/指纹；P04 DRAFT/0 候选 PAUSED；挑战失败禁用下一步；functional-points 按切片重排 + AC API 级 | FLT PD + Architect + SEC + Manager + QA |

## 4. 最终分级（Human 2026-11-12 讨论确认）

- **真阻塞（冻结前必须，4 项）**：**B1** 归属、**B4** 容量口径、**B7** 过期语义、**B8** 信任根。
- **B6 拆分**：MVP 页面依赖的读取 API 算阻塞；其余放 P1。
- **降为重要**：**B2**（P07 待 PD 本意，改文案/交互 vs 整页重做）、**B3**（A′ 已定：管理面全量 + AC-1 证据改 DSH API）、**B5**（状态机：排空时排队任务 + 关闭/取消排空入口）。

## 5. 结论

- **不冻结**；先完成上述 4 项真阻塞 + 重要项返工 + 再一轮联合校验。
- 本任务与 `joint-check-rework-task.md`（SEC/FLT 契约返工）合并执行。
- 所有改动回写后，再组织 Human 三评审点。
