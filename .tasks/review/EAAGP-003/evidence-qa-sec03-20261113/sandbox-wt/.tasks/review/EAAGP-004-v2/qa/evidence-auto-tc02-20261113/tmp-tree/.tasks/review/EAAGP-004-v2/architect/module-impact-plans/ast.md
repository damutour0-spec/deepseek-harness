# 板块影响方案：AST（资产中心）

- 文档状态：`proposed`（T3 板块影响方案；**不构成实施授权，不修改共享契约**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待 Manager 指定（AST 主责 Developer）
- 依据：[架构影响分析-v2.1](../../../../../docs/architecture/架构影响分析-v2.1.md)、[blueprint-v2.1-changes.md](../blueprint-v2.1-changes.md)、[tech-solution-v1.2-changes.md](../tech-solution-v1.2-changes.md)、[adr-drafts.md](../adr-drafts.md) ADR-8～14
- 基线：EAAGP-001 设计（C-01～C-07 已 PASS/DESIGN_ALIGNED，**未 QA/Human 验收**）

## 1. 受影响对象 / 契约 / API / 数据

| 项 | 影响 | 说明 |
|---|---|---|
| `asset_definition` / `asset_version` | 消费方扩展 | Skill 内容寻址需要 `content_digest` + 不可变内容包；现有 `asset_version.content_digest` 已有字段（`migration-v31.sql`），但 Skill 实际内容在 `skill` 表内联，需迁移为版本化内容 |
| `BuildArtifact` / `PackageRelease` | 消费方引用 | ReleaseManifest 必须引用 `artifactId + content_digest`；AST 不新增资产种类 |
| `ShareGrant` | **语义对齐** | 与 UsageGrant 并存：ShareGrant = 资产共享授权（C-04）；UsageGrant = 会话使用权（新）。二者不可混用，但撤权语义需一致 |
| Artifact / 截图引用 | 引用保持 | Listing 只引用 AST Artifact（截图），不复制二进制（沿用 D1） |
| Action 注册 | **扩展** | 新增 `mkt.*` / `dsh.*` Action 需进入 SEC 唯一注册表；AST 现有 `ast.*` 不变 |
| Closure / digest | **扩展** | ReleaseManifest 需要权威依赖闭包 digest（C-06）；AST 需暴露可引用的 closure/manifest digest |
| 内容寻址存储 | **新增** | Skill/内容包 blob（对象存储或 PG large object）+ 签名 URL；DSH 下载复算 digest |

**关键判断**：AST 的**资产模型不变**（五层不变、八类资产不变）；本变更对 AST 是"为 MKT/交付提供权威引用与内容寻址能力"，不是新增资产层。

## 2. 需新增/修改的契约（proposed）

| 契约 | 内容 | 状态 |
|---|---|---|
| AST-EXT-01 Skill 内容包引用契约 | `skillVersion` 引用 `{skillId, version, contentDigest, bundleRef, entry, filesDigest}`；内容包不可变、内容寻址；`/api/v1/assets/{id}/versions/{v}` 可返回内容引用 | proposed |
| AST-EXT-02 权威 Closure/Artifact digest 暴露 | 为 ReleaseManifest 提供 `rolePackageClosureDigest + artifactContentDigest` 只读引用；客户端自报闭包不作为权威（C-06 原则） | proposed |
| AST-EXT-03 ShareGrant 与 UsageGrant 语义边界说明 | ShareGrant 保持资产共享/撤权语义；UsageGrant 为会话使用权；撤销事件可共享审计类型但对象分离 | proposed |
| AST-EXT-04 Action 注册提案 | 新增 `mkt.*`/`dsh.*` 由 SEC 注册；AST 仅复用既有 `ast.*`，不新增别名 | proposed（PROPOSED_NOT_REGISTERED） |

> 以上均为**契约提案**，不修改 EAAGP-001 已冻结设计；正式合并需 Manager 组织变更评审。

## 3. 是否触发已冻结设计（C-01～C-07）返工

| 门禁 | 影响 | 结论 |
|---|---|---|
| C-01 Action 命名与唯一注册表 | 需在唯一注册表**追加** `mkt.*`/`dsh.*`/新审批 kind；AST 既有 `ast.*` 不变 | **不返工**，扩展注册表；MKT 只提案，SEC 注册 |
| C-02 Principal/Decision 统一 Schema | AST 侧 Principal 不变；UsageGrant 主体（组织岗位）与资源 Principal（DSHResource）属新增主体类型，需与 AST 共用同一 Principal 扩展规则 | **不返工 AST**，但需 C-02 schema 的**向后兼容扩展**（新增 subjectType/resourcePrincipal）；由 SEC 主导 |
| C-03 审批聚合/状态/一次性消费 | AST 上架审核仍 `market-listing-review`（MKT 侧），AST 不新增审批对象 | **不返工** |
| C-04 ShareGrant 与已部署实例政策 | UsageGrant 引入"会话使用权"与"运行中会话撤权"；H-SEC-02 现有四项参数是否覆盖 DSH 资源/会话需确认 | **需对齐/补参**（不返工实现；H-SEC-02 扩展由 Human/SEC） |
| C-05 幂等唯一键与 canonical 向量 | 新对象使用 `tenant+action+key` 与 canonical digest；需纳入共享测试向量的**新增用例** | **不返工**，扩展共享向量（Manager 固化） |
| C-06 权威依赖闭包与 Artifact digest | AST 是权威源；MKT ReleaseManifest 必须引用 AST/RBR 的 digest；需确认 AST 是否已有可引用的 closure digest 输出 | **消费方扩展**；若闭包契约缺 manifest 级 digest，需 AST 小幅扩展（非返工） |
| C-07 共享文件与 Migration 串行顺序 | 新 Migration 必须加入共享串行顺序；AST 迁移不被 MKT 阻塞 | **不返工**，Manager 更新顺序 |

**结论**：AST **不触发结构性返工**；触发 3 项增量工作：Action 注册扩展（C-01）、内容寻址/closure digest 暴露（支撑 C-06）、ShareGrant 语义与撤权参数对齐（C-04）。

## 4. 实施顺序与依赖

1. **AST-1**：Skill 内容寻址（版本化内容包 + digest + 签名 URL）——支撑 TG-12/ReleaseManifest。
2. **AST-2**：Closure/Artifact digest 只读暴露——支撑 ReleaseManifest/SessionManifest 校验（C-06）。
3. **AST-3**：ShareGrant 语义说明与撤权事件对齐——与 SEC/MKT 联合。
4. **AST-4**：Action 注册提案（交 SEC）——先于 MKT 审批/Action 生效。

**跨域依赖**：RBR（release digest）、SEC（Action/审批/审计）、MKT（消费引用）。不得与 MKT Migration 并发抢跑（C-07）。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| Skill 内容迁移导致历史 skill 不一致 | 双写/只读兼容：旧 `skill` 读取保留，标记 `LEGACY_UNVERSIONED` | 关闭内容寻址开关，回退旧读取路径 |
| 内容存储（blob）运维/成本 | 复用现有对象存储/签名 URL；内容寻址缓存 | 保留源内容，按需重建 |
| Closure digest 口径不一致 | 以 AST/RBR 权威输出为准，禁止 MKT 自算 | 旧 Listing 仍用原引用 |
| ShareGrant 与 UsageGrant 语义混淆 | 明确对象边界文档 + UI 区分 + 审计类型区分 | 撤销新增 UsageGrant，仅保留 ShareGrant |
| Action 注册冲突 | SEC 唯一注册表 + aliasVersion；MKT 只提案 | 回退未注册 Action |

## 6. 待 Human/SEC 决策项

| ID | 事项 | 决策人 |
|---|---|---|
| OQ-28 | 组织岗位数据源（是否由 AST/SEC 承载岗位投影） | SEC + Human |
| C-04/H-SEC-02 | 共享范围/期限/敏感原文/已部署实例撤权参数是否覆盖运行中会话与 DSH 资源 | Human |
| — | ShareGrant 与 UsageGrant 是否长期并存（还是 UsageGrant 复用 ShareGrant 子类型） | Human + SEC |
| — | Skill 内容寻址存储选型（对象存储 vs PG large object） | Architect + 运维（建议对象存储） |
| C-05 | 共享 canonical/幂等向量是否纳入 MKT 用例 | Manager + SEC |

## 7. NOT RUN

- 未修改 AST 代码/Migration/契约；未执行内容迁移、未建 blob、未跑测试。
- 未验证历史 `skill` 数据规模与迁移成本；未验证 AST 是否已有 closure digest 输出。
- 本文件为影响方案，不是 Task Order；实施须 Manager 拆解 + Human 批准。
