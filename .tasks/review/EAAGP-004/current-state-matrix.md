# EAAGP-004 Enterprise Agent Marketplace - 现状与差分矩阵

- 状态: `proposed` (本任务交付物; 非已实现能力)
- 基线 HEAD: `37e31c4f9e3adad7e056092a8fcace26cac3e10b` (已由 git 复核一致)
- 分支: `feat/eaagp001-studio-backends`
- 需求: REQ-MKT-001 ~ 010

## 1. 事实结论

1. 当前不存在 Marketplace 实现: `governance/src/` 约 60 个 .ts 文件中无 `marketplace.ts`; `console/src` 与 `governance/db` 均无 marketplace / Listing / MarketplacePackage / InstallRequest / InstallSnapshot / mkt. 命中 (grep No matches found)。MKT 是零到一的新增领域。
2. SEC 注册表已登记 6 个 MKT Action (唯一机读来源 `.tasks/review/EAAGP-003/action-registry.json`)。
3. 上游依赖门禁未关闭: C-01 / C-02 / C-04 / C-05 / C-06 共 5 项 OPEN; C-03 / C-07 设计对齐。


## 2. 已登记 MKT Action 的注册事实 (逐项核对)

| canonical Action | resource | risk | 本设计采用语义 | 是否足够 |
|---|---|---|---|---|
| `mkt.catalog.read` | `Catalog` | R1 | 授权目录检索/筛选/计数/分页的可见投影 | 足够覆盖目录读取; 防枚举需 PDP 下推 |
| `mkt.package.read` | `MarketplacePackage` | R1 | 授权详情读取 (元数据 + 证据 digest)，不含 raw 原文 | 足够覆盖详情; raw 需另提案 |
| `mkt.package.publish` | `MarketplacePackage` | R3 | 发布方提交/发布 Listing Revision | 覆盖上架; 审核是独立动作 (另提案) |
| `mkt.install.request` | `InstallRequest` | R2 | 使用方提交获取/安装申请 | 足够覆盖申请; intent 区分 ACQUIRE/UPGRADE |
| `mkt.install.approve` | `InstallRequest` | R3 | 目标租户审批人决定 (复用 SEC ApprovalDecision) | 覆盖审批; 职责分离由 SEC PEP |
| `mkt.install.execute` | `InstallSnapshot` | R3 | 执行服务原子消费审批 -> 生成固定快照 -> 调用 RBR | 覆盖执行; 不得直接写节点 |

语义澄清 (关键): 注册表中 `mkt.package.*` 的 resource=MarketplacePackage 保持 SEC 已登记语义，不是 RBR 的 RolePackage。RBR 的 RolePackage 继续由 `rbr.package.*` 治理; MKT 只引用 sourceRolePackageId + sourceRolePackageDigest，不复制资产。


## 3. REQ-MKT 10/10 差分矩阵

分类: 复用 / 扩展 / 新增 / 非范围。

| ID | 目标要求 | 分类 | 复用与新增 | 证据 | 差距与未复验项 |
|---|---|---|---|---|---|
| REQ-MKT-001 | 上架来源绑定可治理 RoleDefinition/RolePackage + 精确版本 | 复用+新增 | 复用 RBR RolePackage/PackageRelease/EvaluationRun 不可变血缘; 新增 Listing/ListingRevision 受控投影 | RBR data-structures §2.2 §2.4; AST data-structures §1 | 无 Listing 对象; C-06 权威闭包缺失时 freeze 须 fail-closed |
| REQ-MKT-002 | 元数据 + 修订; 已发布内容修改成新 Revision; 历史不改写 | 新增 | 新增不可变 ListingRevision; 审计 append-only | SEC data-structures §7.1 | 无 Revision 机制; 截图附件敏感边界需 raw 再授权 |
| REQ-MKT-003 | 草稿/评审/已上架/已下架生命周期 + 职责分离 | 新增+复用 | 新增 Listing 状态机; 复用 SEC 审批职责分离 | SEC permission-matrix §4; RBR release-state-machine §12 | 发布方自审须拒绝; 审核动作未注册 |
| REQ-MKT-004 | 目录检索 + 隐藏条目防泄露 | 复用+新增 | 复用 SEC PDP tenant/ShareGrant/classification 下推; 新增 catalog 查询投影 | SEC permission-matrix §1 | 无 catalog 路由; 计数分页不得泄露隐藏条目 |
| REQ-MKT-005 | 详情固定版本/digest/依赖/兼容/评估/风险可回查 | 复用+新增 | 复用 RBR digest 链与 EvaluationRun 适用性; 新增 detail 证据投影 | RBR data-structures §3.3 §2.4 | stale/样本不足/UNKNOWN 禁止显示笼统安全结论 |
| REQ-MKT-006 | 版本固定不可变; 禁止 latest 静默替换 | 复用 | 复用 RBR INV-01 不可变内容 + contentDigest; MKT 申请 pin 精确版本 | RBR architecture §3 §14 方案 B | 升级 = 新评估/审批/决策; 不实现 latest |
| REQ-MKT-007 | 申请绑定申请人/租户/版本/目标/数据范围/用途/payloadHash; 幂等 | 复用+新增 | 复用 SEC 六段幂等键 + payloadHash; 新增 AcquisitionRequest | SEC data-structures §5 §3.1 | 无申请对象; 同键异载荷 409、IN_PROGRESS 无双写 |
| REQ-MKT-008 | 获批调用现有 Release/Assignment，不直接写节点 | 复用+新增 | 复用 RBR PackageRelease/RuntimeAssignment、Fleet Desired/Observed; 新增 InstallSnapshot 桥接 | RBR release-state-machine §1; SEC permission-matrix §3.5 | 受理/审批/Desired/Observed/ready 分开展示 |
| REQ-MKT-009 | 可见/申请/安装/执行权限分离; 撤权不影响历史 | 复用 | 复用 SEC PDP 四层权限 + ShareGrant 撤权 | SEC permission-matrix §3.4 §5; H-SEC-02 | 安装不等于执行; 缓存失效不替代实际 PEP |
| REQ-MKT-010 | 上架/审核/敏感查看/申请/审批/安装/升级/下架审计; 导出再授权 | 复用 | 复用 SEC AuditEvent append-only + sec.audit.export 再授权 | SEC data-structures §7 | raw/export 再授权; 拒绝也留审计 |


## 4. 关联需求采用状态

| 关联需求 | 采用 | 备注 |
|---|---|---|
| REQ-AST-001~004 | 只读引用 (RoleDefinition/AssetVersion/DependencyClosure) | C-01/C-02/C-06 未关闭 |
| REQ-RBR-001~008 | 复用 Release/Approval/Assignment 血缘 | C-03 已对齐 |
| REQ-SEC-001~004/008 | 复用 Principal/Decision/PDP/审计/撤权 | C-02/C-04 未关闭 |
| REQ-FLT-003~006 | 复用 Assignment Desired/Observed/ready | ready 只由 Fleet 计算 |
| REQ-UI-001~007 | 新增 Marketplace 工作区 | 共享 App.tsx/api.ts 仅串行增量建议 |

## 5. 未复验项与证据边界

- 生产源码、PostgreSQL、Migration、Fastify/API、浏览器、真实 DSH/多节点、企业身份/CA、外部系统: NOT RUN。
- 本矩阵的复用基于 EAAGP-001~003 设计包 (proposed) 而非已实现代码。


## 6. REQ 到场景/页面/验收追踪

| REQ | 场景 ID | UI 章节 | 数据契约 | E1~E3 验收 |
|---|---|---|---|---|
| REQ-MKT-001 | MKT-01, MKT-02 | ui-preview §2.1 | listing/listingRevision | E1 来源冻结拒绝 |
| REQ-MKT-002 | MKT-03, MKT-04 | ui-preview §2.2 | listingRevision | E1 必填/修订 |
| REQ-MKT-003 | MKT-04 | ui-preview §2.3 | listing.status | E1 状态机非法流转 |
| REQ-MKT-004 | MKT-05 | ui-preview §3.1 | catalog | E1 防枚举 |
| REQ-MKT-005 | MKT-06 | ui-preview §3.2 | 证据投影 | E1 stale/UNKNOWN |
| REQ-MKT-006 | MKT-13 | ui-preview §3.5 | 固定版本 | E1 无 latest |
| REQ-MKT-007 | MKT-07, MKT-08, MKT-09 | ui-preview §3.3 | acquisitionRequest | E1 幂等/payloadHash |
| REQ-MKT-008 | MKT-10, MKT-11, MKT-12 | ui-preview §3.4 | installSnapshot | E2 Assignment ready |
| REQ-MKT-009 | MKT-14, MKT-15 | ui-preview §4 | permission-matrix | E2 撤权 PEP |
| REQ-MKT-010 | MKT-17 | ui-preview §3.6 | auditEvent | E1 审计 hash |

