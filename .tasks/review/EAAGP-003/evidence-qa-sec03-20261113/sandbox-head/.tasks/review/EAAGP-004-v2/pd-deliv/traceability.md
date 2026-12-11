# DELIV 追溯矩阵（需求/决策 → 页面 → 状态 → 证据）

- 状态：DRAFT（待 Manager/Architect 联合校验；未冻结）
- 用途：证明每个 DELIV 设计要点都有来源、落点页面、状态与截图证据；反向检查页面无“无源功能”。
- 来源：T4-DELIV Task Order、Decision Log DD-24～DD-31 / M-05 / M-07、ADR-11、resource-manifest-contract、ready-evidence-schema、详细方案 v3.2。

## 1. 需求/决策 → 设计落点

| ID | 要求/决策 | 设计落点 | 页面 | 状态 | 截图证据 |
|---|---|---|---|---|---|
| DD-24 | 会话固定 Grant 版本；禁止 latest；客户端不能指定版本 | 固定版本卡（resolvedVersion + reason）、无版本选择入口、升级需新会话 | DLV-01/02/06、C01/C03 | S-MANIFEST-READY / S-ACTIVE | 01、02、06、10、12 |
| DD-25 | Tool/Policy/Runtime 缺失 fail-closed | 强制标记、门禁条、失败页无降级入口 | DLV-02/03/04 | S-LOADING / S-LOAD-FAILED / S-DEGRADED | 02、03、04 |
| DD-26 | GATEWAY / LOCAL / CONNECTOR 三执行模式 | delivery/executionMode 列、工具子集行 chip、ToolGrant 状态 | DLV-02/06 | S-LOADING / S-ACTIVE | 02、06 |
| DD-27 | KB/Model 统一 secretRef + 短期 token；Manifest 不含凭证 | 元数据只显示 secretRef；证据不落明文；页面注明“无明文凭证” | DLV-01/02/06、C01 | S-MANIFEST-READY / S-ACTIVE | 01、02、06、10 |
| DD-28 | Ready 必须携带签名/可验证证据；校验通过才激活 Lease | 证据四段 + 11 项校验 + 结论（ACTIVE/不激活） | DLV-05/05b、C01 | S-READY / S-READY-EVIDENCE-INVALID | 05、05b、10 |
| DD-29 | 两级 Manifest；类型化交付；禁止整包 ZIP | 两级 Manifest 摘要/证据链、类型化 entries、delivery 通道 | DLV-01/02、C01/C03 | S-MANIFEST-READY / S-LOADING | 01、02、10、12 |
| DD-30 | 8 步资源交付流程 | 8 步进度条（STEP1～8）在所有交付页 | DLV-01～05 | 各阶段 | 01、02、03、04、05 |
| DD-31 | 强制失败不 Ready；可选降级显式；禁止部分启动 | 失败页/降级页双策略、degraded[] 与影响、状态机 | DLV-03/04/05、C02 | S-LOAD-FAILED / S-DEGRADED | 03、04、05、11 |
| M-07 | 撤权/停用：运行中立即终止（安全点、partial、事实不改写） | 终止横幅/时间线/部分证据/输入禁用；离线与终止分离 | DLV-07/08 | S-TERMINATING / S-TERMINATED / S-OFFLINE-HALTED | 07、08 |
| ADR-11 | 会话资源交付（Manifest/Lease/Ready） | 全包（13 页） | 全部 | 全部 | 15 张 |
| INV-01 | 类型化交付，禁止 ZIP | entries 表按类型/通道；Footer 说明“不打包 ZIP” | DLV-01/02、C03 | S-LOADING | 01、02、12 |
| INV-02 | 版本固定，禁止 latest | 同 DD-24 | DLV-01/06 | S-ACTIVE | 01、06 |
| INV-03 | Manifest 不可变，变更产生新对象 | 被取代页（新旧 digest/原因链）、ReleaseManifest 取代历史 | DLV-09、C03 | S-SUPERSEDED | 09、12 |
| INV-04 | 无 secret 落地 | secretRef 展示；证据脱敏说明 | DLV-02/05、C01 | — | 02、05、10 |
| INV-05 | 能力只减不增 | 能力裁剪链（3→2→1 等）、工具子集 Grant→会话、数据范围不扩大 | DLV-02/06 | S-ACTIVE | 02、06 |
| INV-06 | fail-closed | 失败页禁止路径、门禁条禁用、无进入会话入口 | DLV-03/05b/09 | 异常状态 | 03、05b、09 |
| INV-07 | 证据先于信任 | 证据校验后才 ACTIVE；管理端结论由证据链推导 | DLV-05/05b、C01 | S-READY | 05、05b、10 |
| OQ-30 A | 安全点=当前调用完成后停止新调用 | 终止时间线与 SAFE_POINT 工具状态 | DLV-07 | S-TERMINATED | 07 |
| OQ-38 A | 高风险禁止离线；低风险到期 fail-closed | 离线页“高风险工具离线禁止/离线只读/补记终止” | DLV-08 | S-OFFLINE-HALTED | 08 |
| OQ-42 A | Ed25519 + keyId/用途隔离 | 签名信封 alg/purpose/keyId；发布/会话/证据用途分离 | DLV-01/05、C03/C04 | — | 01、05、12、13 |
| T4-DELIV AC-1 | Manifest 签名可验 | 装载前 7 项校验（含 Ed25519） | DLV-01 | S-CREATING/READY | 01 |
| T4-DELIV AC-2 | 强制项失败不 Ready | 失败页 + 门禁 | DLV-03 | S-LOAD-FAILED | 03 |
| T4-DELIV AC-3 | Ready 证据可校验 | 证据页 11 项校验 | DLV-05/05b | S-READY | 05、05b |

> AC-1/2/3 是 Task Order 的**实现验收条件**；本包只提供对应 UI 设计，不代表实现已通过验收。证据边界见 [screenshot-evidence](./screenshot-evidence.md)。

## 2. 页面 → 来源反查（无孤儿页面）

| 页面 | 主要来源 |
|---|---|
| DLV-01 | DD-24/29/30、resource-manifest-contract §4/§6.1 |
| DLV-02 | DD-25/26/29、INV-05、session-resource-delivery §2/§6/§7 |
| DLV-03 | DD-25/31、INV-06、contract §7 |
| DLV-04 | DD-28/31、ready-evidence §2/§3、OQ-43 |
| DLV-05 / 05b | DD-28、INV-07、ready-evidence §2/§5 |
| DLV-06 | DD-24/26/27、M-02、INV-05、session-resource-delivery §5/§8 |
| DLV-07 | M-07、OQ-30、ADR-14 |
| DLV-08 | OQ-38 A、contract §5.1（离线） |
| DLV-09 | INV-03、contract §7/§8、ready-evidence §6 |
| DLV-C01 | DD-28/29、ready-evidence §7、v3.2 §9.6 P22 |
| DLV-C02 | contract §7、ready-evidence §9、v3.2 P22 诊断 |
| DLV-C03 | DD-29、INV-01/03、contract §3 |
| DLV-C04 | contract §5、ready-evidence §6、v3.2 P22 Lease |

## 3. Human 评审点覆盖

| 评审点 | 覆盖材料 | 可走查页面 |
|---|---|---|
| 一、页面结构 | [page-inventory-ia](./page-inventory-ia.md)、[wireframe](./wireframe.md) | 13 页导航与层级 |
| 二、高保真界面 | [high-fidelity-ui](./high-fidelity-ui.md) + 15 张截图 | DLV-01～09、C01～C04 |
| 三、交互流程 | [interaction-spec](./interaction-spec.md)、[ui-state-matrix](./ui-state-matrix.md)、原型 | 主链路 + 6 类异常分支 |

## 4. 未覆盖/待补追溯

- DD-31 的最终结论、强制/可选清单、OQ-36 编号冲突：见 [open-questions](./open-questions.md) §1，未决前不作为“已满足”。
- 管理端聚合 API / 导出 / 原文可见范围：见 [design-handoff](./design-handoff.md) §7，待 Architect/SEC 回填后补“数据→API”追溯。
- ToolGrant 明细、资源门禁页、Event 线：不在本包范围（见 [README](./README.md) §3）。
