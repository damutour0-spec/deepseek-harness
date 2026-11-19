# EAAGP-004 界面与交互原子级规格

- 状态: proposed; 与 data-structures.md / data-contracts.schema.json / permission-matrix.md / sequence-diagrams.md 同一组字段
- 说明: 每个元素绑定一个数据字段、一个 canonical Action、一个 PEP 守卫、一组状态与错误码。静态规格不等于浏览器验收。

## 1. 导航与路由

| 路由 | 工作区 | 入口权限 | 主 Action |
|---|---|---|---|
| /marketplace/publish/sources | 发布方-来源选择 | market_publisher | mkt.listing.create (PROPOSED) |
| /marketplace/publish/draft/:listingId | 发布方-草稿 | market_publisher | mkt.listing.update (PROPOSED) |
| /marketplace/publish/review | 审核方-审核台 | 审核角色 | mkt.listing.review (PROPOSED) |
| /marketplace/publish/unlist/:listingId | 发布方-下架 | market_publisher | mkt.listing.unlist (PROPOSED) |
| /marketplace/catalog | 使用方-目录 | mkt.catalog.read | mkt.catalog.read |
| /marketplace/listing/:listingId | 使用方-详情 | mkt.package.read | mkt.package.read |
| /marketplace/acquisition/new | 使用方-申请 | mkt.install.request | mkt.install.request |
| /marketplace/acquisition/:acqId | 使用方-审批/部署状态 | mkt.install.read (PROPOSED) | mkt.install.read |
| /marketplace/upgrade/:listingId | 使用方-升级 | mkt.install.request | mkt.install.request (intent=UPGRADE) |

## 2. 发布方工作区

### 2.1 来源选择页 (Source Selection)

| 元素 | 类型 | 绑定字段 | 校验 | 交互 | API+Action | 状态/错误 |
|---|---|---|---|---|---|---|
| 岗位包搜索框 | text input | - | - | 输入后触发列表刷新 | GET /api/v1/marketplace/sources (只读候选) | 加载/空 |
| 候选包列表 | table | sourceRolePackageId | - | 每行显示合格标识 | 同上 | - |
| 合格标识 | badge | sourceEvaluationRunId | 非空且评估 PASSED | 只读 | - | 合格/不合格/闭包缺失 |
| 精确版本 | text (只读) | sourceRolePackageDigest + sourceContentDigest | sha256 前缀 | 只读，可复制 | - | digest 不符 409 |
| 兼容性 | badge | sourceEvaluationBindingDigest | 非空 | 只读 | - | UNKNOWN 不显示合格 |
| 创建草稿 | button | - | 来源合格+冻结+闭包闭合 | 点击 | POST /api/v1/marketplace/listings | 未冻结/越权/不合格 403/422 |

### 2.2 草稿编辑页 (Draft Editor)

| 元素 | 类型 | 绑定字段 | 校验 | 交互 | API+Action | 状态/错误 |
|---|---|---|---|---|---|---|
| 标题 | text input | title | 必填 | 输入 | - | 缺必填 422 |
| 摘要 | textarea | summary | 必填 | 输入 | - | 缺必填 422 |
| 用途说明 | textarea | description | 可选 | 输入 | - | - |
| 适用场景 | tag input | scenarios[] | 至少 1 | 增删标签 | - | 空 422 |
| 标签 | tag input | tags[] | 可选 | 增删 | - | - |
| 所有者 | text (服务端派生) | ownerDisplay | 只读 | 显示 | - | 不接收客户端 owner |
| 支持方式 | text input | supportInfo | 必填 | 输入 | - | 缺必填 422 |
| 许可/来源 | text input | licenseSource | 必填 | 输入 | - | 缺必填 422 |
| 风险声明 | textarea | riskStatement | 必填 | 输入 | - | 缺必填 422 |
| 数据范围声明 | textarea | dataScopeStatement | 必填 | 输入 | - | 缺必填 422 |
| 截图/附件 | file upload | screenshotRefs[] | objectDigest+classification | 上传前脱敏 | 上传走受控存储 | 敏感原文拒绝 |
| 保存草稿 | button | - | - | 点击 | PUT /api/v1/marketplace/listings/:id/revisions/:rev | revision 409 |
| 提交审核 | button | - | 必填齐全 | 点击 | POST /api/v1/marketplace/listings/:id/submit | 自审 403; 必填缺失 422 |

### 2.3 审核台 (Reviewer)

| 元素 | 类型 | 绑定字段 | 校验 | 交互 | API+Action | 状态/错误 |
|---|---|---|---|---|---|---|
| 待审列表 | table | listingId + revisionNo | - | 每行进入详情 | GET 只读 | 加载/空 |
| 修订对比 | diff 视图 | 新旧 Revision | - | 高亮差异 | - | - |
| 证据下钻 | 链接 | sourceEvaluationRunId + bindingDigest | - | 打开评估详情 | 复用 rbr.evaluation.read | 无权限 403 |
| 通过 | button | - | 职责分离 + 非自审 | 点击 | POST .../review (mkt.listing.review) | 自审 403 |
| 驳回 | button + 原因输入 | reviewerNote | 必填原因 | 点击 | POST .../review | 缺原因 422 |
| 状态 | badge | status | IN_REVIEW/APPROVED/REJECTED | 只读 | - | 颜色区分 |

### 2.4 Revision 历史页

| 元素 | 类型 | 绑定字段 | 交互 | API+Action | 状态 |
|---|---|---|---|---|---|
| 版本列表 | table | revisionNo/status/publishedAt/revisionDigest | 每行可查看 | mkt.package.read | 只读 |
| 版本摘要 | text | revisionDigest | 可复制完整值 | - | 摘要可复制 |

### 2.5 下架页

| 元素 | 类型 | 绑定字段 | 交互 | API+Action | 状态/错误 |
|---|---|---|---|---|---|
| 下架确认 | button + 原因 | - | 二次确认 | POST .../unlist (mkt.listing.unlist) | 无权限 403 |
| 下架后状态 | badge | status=UNLISTED | 只读 | - | 历史安装保留 |

## 3. 使用方工作区

### 3.1 目录页 (Catalog)

| 元素 | 类型 | 绑定字段 | 交互 | API+Action | 状态/错误 |
|---|---|---|---|---|---|
| 名称搜索 | text input | title/tags | 防枚举 | GET /api/v1/marketplace/catalog (mkt.catalog.read) | 空/加载/失败 |
| 领域/场景/标签筛选 | select | scenarios/tags | 下推 | 同上 | - |
| 所有者/风险/兼容筛选 | select | ownerDisplay/risk/兼容 | 下推 | 同上 | - |
| 排序 | select | name/risk/updatedAt | - | 同上 | - |
| 分页 | pager | cursor | 计数与分页不泄露隐藏条目 | 同上 | 无权限 403/隐藏 404 |
| 条目卡片 | card | title/summary/tags | 点击进详情 | - | - |
| 空态 | empty state | - | - | - | 与无权限区分 |

### 3.2 详情页 (Detail)

| 元素 | 类型 | 绑定字段 | 交互 | API+Action | 状态/错误 |
|---|---|---|---|---|---|
| 固定版本 | text | sourceRolePackageDigest + sourceContentDigest | 可复制 | GET .../listing/:id (mkt.package.read) | digest 不符 409 |
| 依赖 | 列表 | 闭包证据 | 下钻 | 复用 ast.dependency.readgraph | 闭包缺失 |
| Runtime 兼容 | badge | compatibilityEvidence | 下钻 | 复用 rbr.evaluation.read | UNKNOWN 不显示兼容 |
| 评估证据 | 列表 | evaluationEvidence | 下钻 | 复用 rbr.evaluation.read | stale 显示失效 |
| 权限与数据风险 | badge | dataScopeStatement | 只读 | - | - |
| 样本不足 | badge | 评估样本 | 只读 | - | 不显示安全结论 |
| 申请按钮 | button | - | 点击跳申请 | mkt.install.request | 无权限/不兼容 403 |
| raw/截图查看 | button | screenshotRefs | 再授权 | mkt.catalog.raw.read (PROPOSED) | 拒绝留审计 |

### 3.3 申请页 (Acquisition)

| 元素 | 类型 | 绑定字段 | 校验 | 交互 | API+Action | 状态/错误 |
|---|---|---|---|---|---|---|
| 目标环境 | select | targetEnvironment | 必填 | 选择 | - | 缺必填 422 |
| 实例选择器 | select | targetInstanceSelector | 必填 | 选择 | - | 无兼容实例 422 |
| 数据范围 | select | dataScope | 必填+越权拒绝 | 选择 | - | 越权 403 |
| 用途 | textarea | purpose | 必填 | 输入 | - | 缺必填 422 |
| 固定版本 | text 只读 | sourceContentDigest | 禁止改 | 只读 | - | 不实现 latest |
| payloadHash | text 只读 | payloadHash | 服务端重算 | 只读可复制 | - | 与服务端不符 409 |
| 提交申请 | button | - | - | 点击 | POST .../acquisitions (mkt.install.request) | 同键异载荷 409; IN_PROGRESS |

### 3.4 审批/部署状态页

| 元素 | 类型 | 绑定字段 | 状态 | API+Action | 错误 |
|---|---|---|---|---|---|
| 申请受理 | badge | status=DRAFT/PENDING_APPROVAL | 已受理未审批 | mkt.install.read | - |
| 审批通过 | badge | status=APPROVED | 审批通过未执行 | 同上 | - |
| 快照已建 | badge | status=SNAPSHOT_CREATED | 固定快照已生成 | 同上 | - |
| 已交付 Release | badge | status=RELEASED | 已调用 RBR | 同上 | - |
| 部署中 | badge | installSnapshot.state=CONSUMED | Desired 已写 | 同上 | - |
| Observed 回执 | badge | targetAssignmentIds 回执 | 节点上报 | 复用 fleet | - |
| 实例 ready | badge | ready=true | Fleet 计算 | 复用 fleet.assignment.sync | 不伪造 |
| Assignment ready | badge | assignmentReady | Fleet 计算 | 同上 | - |
| UNKNOWN | badge | reconciliationState=PENDING | 结果未知 | 对账 | 不显示成功 |

### 3.5 升级页

| 元素 | 类型 | 绑定字段 | 交互 | API+Action | 状态 |
|---|---|---|---|---|---|
| 选择新版本 | select | 新 listingRevisionNo | 选择 | - | 新版本需新评估 |
| 升级申请 | button | intent=UPGRADE | 点击 | mkt.install.request | 需新审批 |

### 3.6 历史页

| 元素 | 类型 | 绑定字段 | 交互 | API+Action | 状态 |
|---|---|---|---|---|---|
| 申请历史 | table | acqId/status/payloadHash | 查看 | mkt.install.read | 只读 |
| 安装历史 | table | snapshotDigest/targetReleaseId | 查看 | mkt.install.read | 下架后仍可查 |
| 审计 | table | eventHash/actor/action | 查看 | sec.audit.read | raw 需再授权 |

## 4. 通用状态原子表

| 状态 | 触发 | 元素表现 | 不误显示 |
|---|---|---|---|
| 加载 | 请求中 | 骨架屏 | 不显示空 |
| 空 | 无数据且有权限 | 空态文案 | 不等于无权限 |
| 失败 | 5xx/网络 | 错误+重试 | 不显示成功 |
| 无权限 | 403 ACTION_DENIED | 无权限提示 | 不泄露存在性 |
| 隐藏条目 | 404 RESOURCE_NOT_FOUND | 与不存在同文案 | 不泄露 owner/名称 |
| 冲突 | 409 | 冲突提示+当前 revision | 不自动覆盖 |
| 审核中 | IN_REVIEW | 审核中徽标 | 不可发布 |
| stale | 评估失效 | 失效徽标+原因 | 不显示安全 |
| 样本不足 | 样本不足 | 证据不足徽标 | 不显示通过 |
| 不兼容 | 兼容 UNKNOWN | 不兼容徽标 | 不显示兼容 |
| UNKNOWN | 外部结果未知 | 对账徽标 | 不显示成功 |
| 部分完成 | 部分目标失败 | 部分徽标+范围 | 不显示全部成功 |
| 撤权 | ShareGrant 撤销 | 撤权提示 | 后续动作拒绝 |
| 已下架 | UNLISTED | 下架徽标 | 历史仍可查 |

## 5. 字段-元素-API-权限-错误 映射

标题 title -> 草稿输入框 -> mkt.listing.update -> market_publisher -> 缺必填 422; 目标环境 targetEnvironment -> 申请下拉 -> mkt.install.request -> installer -> 无兼容实例 422; 版本 sourceContentDigest -> 详情只读 -> mkt.package.read -> 有权限者 -> digest 不符 409; 数据范围 dataScope -> 申请下拉 -> mkt.install.request -> installer+ShareGrant -> 越权 403; 状态 status -> 徽标 -> 各 Action -> 相应 PEP -> 非法流转 409; 审计 eventHash -> 审计表 -> sec.audit.read -> auditor -> raw 另需 sec.auditraw.read。
