# B4/B7/B8 契约轮交付索引（EAAGP-004-v2 · 真阻塞 4 项中的 3 项 + F-37/F-38 合并）

- 文档状态：`proposed`（**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 来源：`joint-check-rework-task.md`（P0-8/P0-10）；`pd-flt/flt-rework-task.md`（**最终分级：真阻塞 = B1/B4/B7/B8**）；`pd-flt/FLT-D1-D5-decision.md`；`architect/contract-rework/*`（11 文件）
- 边界：本目录**只含契约文档**；未修改生产代码、Migration、SEC 注册表、PD 文件、`docs/adr`、基线架构文档；未 commit / push；未伪造 Human 确认。
- **B1（归属）不在本目录**：由 Manager 执行回写（`execution-pool-owner-fix.md` F-01～F-36，其中 F-32～F-35 需 Human）。

---

## 0. 一句话结论

4 项真阻塞中，**B4/B7/B8 已具备可审阅的契约级产物**，并给出 F-37/F-38 的**逐条精确补丁**；但**仍不能宣称"可冻结"**，因为：① B7 的「时效性过期是否算 M-07 停用」**必须 Human 拍板**；② B8 的 CA 模式/双人复核实现方式/break-glass **需 SEC + Human**；③ F-37/F-38 补丁**尚未应用到契约本体**（需 Manager 授权下一轮）；④ 本目录**未经再一轮联合校验**。

---

## 1. 交付清单

| # | 文件 | 对应真阻塞 | 覆盖的 P0/任务 | 状态 | 关键结论 |
|---|---|---|---|---|---|
| 1 | [`capacity-metric-definition.md`](./capacity-metric-definition.md) | **B4** | P0-3、P0-7；OQ-FLT-18 | ✅ 契约完成（待 PD 回写/实现） | 三层指标（资源/池/舰队）+ 公式 + 数据源 + 新鲜度；`dispatchableNow` 取代「成员可供并发」；跨池不可相加；截图 20 的 24>12 定性为口径混用 |
| 2 | [`integration-of-f37-f38.md`](./integration-of-f37-f38.md) | **B4/B6**（F-37/F-38 本体） | P0-8、P0-10；OQ-FLT-08/13/17/18 | ✅ 补丁完成，**未应用** | 2 个目标文件共 16 个 hunk，每 hunk 唯一 Owner；EP-INV-08～15、R-09～R-21、`dispatchDecision` v1.1、容量限定句逐条「文件/原文/替换」 |
| 3 | [`attestation-expiry-semantics.md`](./attestation-expiry-semantics.md) | **B7** | P0-2、P0-9；OQ-FLT-05 部分 | ✅ 语义完成；**1 项待 Human** | 安全失败 → 立即终止；时效性过期 → 只阻断新任务 + Lease TTL；复证失败先分类（签名 vs 网络）；阈值配置化；群体性失效熔断；ADR-14 冲突的补丁 |
| 4 | [`trust-root-contract.md`](./trust-root-contract.md) | **B8** | P0-5、P0-10；OQ-29/OQ-FLT-14/15/16 | ✅ 契约完成（SEC 主责实现） | SEC 增补 `NODE_IDENTITY`/`ENROLLMENT_CA` purpose + 信任锚模型；mTLS 签发/轮换/吊销；FLT 只消费指纹；PR-28「合规」一期解释；吊销双人复核 + 事件号 + SoD + break-glass |
| — | 本文件 | 索引 | — | — | 阅读顺序、一致性矩阵、残余决策 |

> 图例：✅ = 本目录内可审；**没有任何一项在本轮被标记为"已验证/已实现/已批准"**。

---

## 2. 阅读顺序

1. 本文件 §3（一致性矩阵）与 §4（残余决策）→ 判断"能否提交再校验"。
2. 容量线：`capacity-metric-definition.md`（先定口径）→ `integration-of-f37-f38.md` P38-01～04（把口径写进调度契约）。
3. 契约合并线：`integration-of-f37-f38.md` §1（Hunk 所有权）→ P37-01～06 / P38-01～04 → §6 校验命令。
4. 安全线：`attestation-expiry-semantics.md`（B7）→ `trust-root-contract.md`（B8，含 SEC §8 补丁与 PR-28 解释）。
5. 交叉核对：各文件末节「与其它交付的边界」+ 本文件 §3。

---

## 3. 跨文档一致性（同一件事只在一处定义）

| 主题 | 唯一权威（本目录） | 其它文件的角色 |
|---|---|---|
| 资源/池/舰队容量口径、公式、新鲜度 | `capacity-metric-definition.md` | F-38 P38-03/P38-04 只写"替换文本"；D5 §8 待按本文改写 |
| `dispatchDecision` v1.1 结构 | `integration-of-f37-f38.md` P38-02 | B4 只定义字段语义；D5 §7 为来源 |
| EP-INV-08～15 不变量 | `integration-of-f37-f38.md` P37-01 | D5 §2（08～12）、B4 §1（13～15） |
| 证明过期：安全失败 vs 时效性 | `attestation-expiry-semantics.md` | B8 只引用；`immediate-termination.md`/契约 §8 由 B7 打补丁 |
| SEC key purpose / 信任锚 / CA | `trust-root-contract.md` | `sec-read-models.md` §8 由 B8 打补丁（P-B8-01～05） |
| PR-28「合规」一期解释 | `trust-root-contract.md` §5（P-B8-06） | D5 的 `C9 COMPLIANCE_SCOPE` 只引用 |
| 吊销双人复核/事件号/SoD | `trust-root-contract.md` §6 | R-05 字段由该文给出，`flt-read-apis` 下一轮并入 |
| OQ-29 状态 | `trust-root-contract.md` §7（回写清单） | 本目录不改任何文件；OQ-FLT-14 保持 OPEN |
| 归属（MKT→FLT） | `execution-pool-owner-fix.md`（不在本目录） | P37-06 只在契约 §1 加归属声明 |

### 3.1 补丁冲突检查（结论）

- 2 个目标文件共 **16 个 hunk**，每个 hunk 只有 1 个补丁号；B7/B8 的新增内容**已并入** F-37 的替换文本（§4.3/§6）或明确划走（§4.4/§5/§8），**无一处两改**。
- 若应用时发现行已被其它轮次改动 → **停手**，按内容重新定位（`integration-of-f37-f38.md` §0 规则 3）。

---

## 4. 残余决策（汇总；**均为未决**）

### 4.1 必须 Human 拍板

| # | 问题 | 选项/建议 | 出处 |
|---|---|---|---|
| H-A | **证明时效性过期是否算 M-07「停用」** | ☐ A 算（立即终止）　☐ **B 不算（推荐，Lease TTL）**　☐ C 分级 | `attestation-expiry-semantics.md` §8 |
| H-B | 熔断"暂停自动终止"是否接受（延迟真吊销处置） | 接受 + SEC 值班 SLA ≤15min | 同上 §11 |
| H-C | `suspend` 是否允许"维护不终止"语义 | **不允许**（维护走「停止接单」） | 同上 §2.3/§11 |
| H-D | 证明 TTL 默认值（12h 仅为示例） | 12h + 可配 + 实测后调 | 同上 §7/§11 |
| H-E | 吊销 break-glass 是否允许 + 复核 SLA | 允许，24h 复核 + P0 | `trust-root-contract.md` §11 T-5 |
| H-F | 合规声明是否升硬门禁（OQ-FLT-14，**保持 OPEN**） | 一期保持 informational | 同上 §11 T-7 |

### 4.2 必须 SEC 决策/实现

| # | 问题 | 建议 | 出处 |
|---|---|---|---|
| S-A | 平台 CA vs 企业 CA 委托（`ENROLLMENT_CA.source`） | 一期平台 CA + import 模式 | `trust-root-contract.md` §11 T-1 |
| S-B | 验签模式 M1 集中判定 vs M2 本地验签 | M1 + 本地快照兜底 | 同上 T-3 |
| S-C | 双人复核实现：专用 `sec_resource_revocation` vs 第 5 类审批 kind | 方案 1（不重开四类 kind） | 同上 T-4 |
| S-D | 安全事件编号来源（自建 vs SOC 对接） | 自建 `sec-inc-` + `externalIncidentRef` | 同上 T-6 |
| S-E | 新增 7 个 Action 登记（含 `sec.resource.revoke.approve`） | 按 §6.4 提案登记 | 同上 T-9（OQ-FLT-15） |
| S-F | 信任锚/CRL 新鲜度阈值、证书有效期/轮换 | 24h / 90d / 60d / 7d（建议值） | 同上 T-2/T-8 |

### 4.3 Manager/Owner 动作

1. **授权下一轮 Architect 应用 F-37/F-38 补丁**（`integration-of-f37-f38.md`），应用后跑 §6 校验。
2. 把 B7 §8 的 Human 决策卡纳入下一次评审（不代替 Human 填写）。
3. 组织第二轮联合校验（本目录 §5 建议重点）。
4. 推进 B1 回写（F-01～F-36）与 F-32～F-35 的 Human 批准。
5. 记录 OQ 状态：OQ-FLT-08/10/11/13/17/18 可考虑关闭（契约已写入）；OQ-FLT-14/05/15/16 与 OQ-31 保持待定/部分；**本目录不关闭任何 OQ**。

---

## 5. 建议第二轮联合校验重点（7 点）

1. `dispatchableNow` 的"两闸取小 + `Σ_member⁺` 收敛"是否被 AUTO/FLT 接受；`memberSlotsTheoretical` 是否仍被用作容量条分母（若是 → 回潮）。
2. `sessionReserved` 的 "remaining（未使用预留）" 定义是否与实现/配置一致；`defaultSessionReserveRatio=0.25` 是否可接受。
3. `dispatchDecision` v1.1 的 `candidateSetDigest` 覆盖范围能否复现排除原因（D5 §7 原问题）。
4. B7 的分类默认值（4xx→安全、5xx/超时→时效、CRL 过期→不可判定）是否被 SEC 接受；熔断阈值与值班 SLA 是否可执行。
5. B8 的 `ENROLLMENT_CA`/`NODE_IDENTITY` purpose 是否被 SEC 注册表接受；`impl_status=PLANNED` 的"禁用 + 诚实提示"是否满足 P07/P08 页面（PD 已按 5 purpose 画，是否需加"目标能力"标记）。
6. 双人复核是否新增第 5 类审批 kind（会重开 ADR-15 四类 kind 结论吗）。
7. `flt-read-apis-r09-r21.md` §15.2（R-05）是否按 B8 §6.5 改为 202 REQUESTED + 双人复核（本文未改该文件，需下一轮并入）。

---

## 6. 未做 / NOT RUN

- 未应用任何补丁到契约本体；未改 `execution-pool-and-dsh-registration.md`、`scheduling-and-capacity.md`、`immediate-termination.md`、`sec-read-models.md`、`flt-read-apis-r09-r21.md`。
- 未改生产代码/Migration/SEC 注册表/PD 文件/`docs/adr`/基线架构文档。
- 未实现/未验证任何容量、终止、分类、熔断、CA、证书、双人复核、break-glass 逻辑；未跑 E1/E2/E3；未做压测/故障注入/安全测试。
- 未 commit / push；未伪造 Human/SEC/Manager 确认；所有阈值均为建议值。
