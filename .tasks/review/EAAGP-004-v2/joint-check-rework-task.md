# SEC/FLT 联合校验返工任务（2026-11-12）

- 来源：`.tasks/review/EAAGP-004-v2/architect/joint-check-sec-flt.md`（1318 行）
- 结论：**需返工项，不可直接进入 Human 设计基线冻结**
- P0 阻塞：**10 项**
- 返工后需**再一轮联合校验**；**当前不得向 Human 表述「可冻结」**。

## 1. P0 返工清单（含 Owner）

| # | 阻塞 | 返工内容 | Owner |
|---|---|---|---|
| 1 | 第 4 类 kind 无 ADR 依据 | 增补 ADR-11/13（或新 ADR）收录 `market-grant-bulk-revoke` + SEC 注册表提案 | Architect + SEC |
| 2 | SEC 无审批创建 API 契约 | 定义创建审批 API（MKT 如何创建/事务边界/幂等）；decide 校验 kind/payloadHash/expiry/SoD/nonce | Architect + SEC |
| 3 | `approvals` 字段不足 + 三层枚举冲突 | 统一 `v1.ts`/`approvals.ts`/PD/DB 枚举；字段扩展 | SEC + Architect |
| 4 | 无 ActivationReceipt 契约 | 表/事件/API/错误码/传输/签名/幂等 | Architect |
| 5 | `usage-grant`/`automation-subscription` 缺 ACTIVATION_PENDING | 补状态机 + 回执（审批通过 ≠ ACTIVE） | Architect |
| 6 | `approval` 退役/`approvals` 扩展 Migration 顺序 | 定义顺序；`web-legacy` + `approvals.ts` 迁移兼容，禁止直接 DROP | SEC + Architect |
| 7 | SEC 读模型 API 缺失 | Principal/Action/Audit/Bulk/Wave/Key 读模型契约（12 页中 8 页无契约） | Architect + SEC |
| 8 | D5 未正式落契约 | 删除/降级 `market_pool_member`；定义候选 API `checks[]`/`exclusionCodes[]`；区分「池成员」与「可调度候选」（PD 现混为一个布尔） | Architect + FLT |
| 9 | `execution_pool` 归属 MKT→FLT 未回写 | 修正 `tech-solution-v1.2-changes.md` §3.1/§3.4、`architecture-design-package.md` §5.4、`module-impact-plans/flt.md` L18、`implementation-slices.md` S2/S6；**技术方案 v1.2 §8 为唯一权威** | **Manager（我方）** |
| 10 | FLT 读取 API 缺口 | R-09～R-21：资源列表/详情、池详情/候选、matched-pools、舰队健康、门禁事件、rotate-key、challenge | Architect |

## 2. 已确认一致（无需返工）

Grant/Subscription/Listing payload 方向；固定版本/能力裁剪/payloadHash 绑定；`(approvalId,payloadHash)` 幂等键；撤权「先失效后终止」；D5 不物化/不手工加成员/资源吊销自动排除；D1 池归 FLT（技术方案 §8 已正确）；未注册资源空列表/403 门禁语义。

## 3. OQ 处置

| OQ | 处置 |
|---|---|
| OQ-SEC-07/09/14/15 | 建议关闭（按联合检查口径） |
| OQ-SEC-10 | **保持 OPEN**（审计导出再授权） |
| OQ-FLT-08/10/11/13/17/18 | 写入契约后关闭 |
| OQ-FLT-02/03/05/07/12/14/15/16、OQ-31 | 待 Human/SEC/Manager |

## 4. 冻结门禁（联合检查 §11.2）

1. ADR 第 4 kind
2. SEC 审批/回执契约
3. activation 状态机
4. approvals 迁移顺序
5. SEC 读模型
6. D5 候选契约
7. execution_pool 归属回写
8. FLT R-09～R-21
9. OQ 处置
10. Human 三评审点完成

## 5. 下一步（Manager）

1. **先指派契约返工 owner**（Architect 主责 1/2/4/5/7/8/10；SEC 主责 3/6；Manager 负责 9）。
2. 返工完成后 → **再一轮联合校验**。
3. 通过后再组织 Human 三评审点 → 冻结。
