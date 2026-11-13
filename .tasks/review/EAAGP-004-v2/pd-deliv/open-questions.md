# DELIV 开放问题（Open Questions）

- 状态：DRAFT（Product Designer 提出；待 Manager / Human / Architect / SEC 处理）
- 原则：本文件只登记**设计无法自行决定**的事项；未决前界面采用“显式标注 + 不预设结论”的策略，不把提议写成已确认。
- 已关闭项只引用既有结论，不重复决策。

## 1. 阻塞/高优先（影响设计基线冻结）

| ID | 问题 | 为什么重要 | 本包当前处理 | 建议/候选 | 决策人 |
|---|---|---|---|---|---|
| OQ-PD-DLV-01 | **DD-31：DEGRADED 是否允许进入 ACTIVE？** | 决定 DLV-04 默认态、状态机、`result` 枚举、Lease 是否激活 | DLV-04 提供两种策略开关演示；文档明确 PENDING，不预设结论 | 契约建议：允许但必须显式记录 + 可审计；不允许则 DEGRADED→LOAD_FAILED | Human |
| OQ-PD-DLV-02 | **强制/可选最终清单**：RoleDefinition/Skill/Model 是否强制？KB/Memory 是否允许降级？ | 影响装载门禁、失败/降级路径、审计口径 | UI 完全按 `entry.mandatory` 渲染，不硬编码；文档引用 DD-25（Tool/Policy/Runtime 强制） | 契约建议：Role/Skill/Tool/Policy/Runtime 强制；KB/Memory 可选；Model 视角色声明 | Human |
| OQ-PD-DLV-03 | **OQ-36 编号冲突**：`open-questions.md` 中 OQ-36 = “制品分发（池级预分发/按需/混合）”；`resource-manifest-contract` / `session-resource-delivery` 中 OQ-36 = “强制/可选清单” | 追溯与决策引用会指向不同问题，评审/开发易误读 | 本包不引用 OQ-36 作为强制清单依据，改用 DD-25 + `entry.mandatory`；在 [design-handoff §7](./design-handoff.md) 单独列缺口 | Manager 消歧：保留一个编号，另一个改用新编号（如 OQ-44） | Manager |
| OQ-PD-DLV-04 | **TOOL `executionMode=LOCAL` 的 `delivery` 取值**：契约 §3.3 TOOL 仅列 GATEWAY/CONNECTOR | 装载清单的 delivery 列与失败分类依赖该枚举 | 原型 LOCAL 工具显示 `CONFIG / LOCAL` 并加注；文档标记未冻结 | 明确 LOCAL 工具 delivery=CONFIG（仅注册信息）或新增枚举 | Architect |
| OQ-PD-DLV-05 | **`resolvedVersion.reason` 枚举**（示例仅 `GRANT_PINNED`） | 会话页/证据页需展示固定版本原因；中文解释需权威映射 | 原样展示 reason code；未翻译其他候选值 | 冻结枚举 + 中文解释表（GRANT_PINNED / POOL_POLICY / …） | Architect |

## 2. 契约/API 缺口（影响实现映射）

| ID | 问题 | 影响页面 | 当前处理 | 建议 | 决策人 |
|---|---|---|---|---|---|
| OQ-PD-DLV-06 | 重试“换新 nonce”缺少 API（E-02 只读，E-04 心跳不含换发） | DLV-03、DLV-05b | 页面提供“重新获取 Manifest / 重新上报（新 nonce）”，语义按契约；接口待补 | 定义 `POST /sessions/{id}/manifest/reissue` 或重试端点，明确幂等键 | Architect |
| OQ-PD-DLV-07 | 装载超时/重试上限/退避参数未冻结（120s/3 次为建议） | DLV-03 | UI 显示“建议值/待冻结”，不写死承诺 | OQ-43 已设计层关闭，参数由 Architect 冻结 | Architect |
| OQ-PD-DLV-08 | 管理端聚合 API：会话证据列表、失败诊断、Lease 列表均未定义 | C01/C02/C04 | 页面按“只读投影”设计，演示数据；文档 §7 列出缺口 | 冻结列表/统计/筛选接口与权限 | Architect |
| OQ-PD-DLV-09 | 管理端 ReleaseManifest 读取 API 未定义 | C03 | 同上 | 只读接口按 `releaseManifestId` | Architect |
| OQ-PD-DLV-10 | 导出 API、敏感字段脱敏、有效期未定义 | C01/C02/C04 | 导出按钮只提示“需再授权 + 写 AUDIT_EXPORTED”，不产生真实导出 | 定义导出任务与字段白名单 | SEC + Architect |
| OQ-PD-DLV-11 | ReadyEvidence 原文可见范围（审计员能看到哪些字段） | C01 | 默认摘要可见，原文需额外授权；未列字段白名单 | SEC 给出敏感字段清单与查看审计要求 | SEC |
| OQ-PD-DLV-12 | 若 DD-31 不允许降级，`DEGRADED_READY` 是否保留在状态机/`result` 枚举 | DLV-04/05、C01 | 页面两种策略均可演示；文档标注待定 | Human 决策后同步契约/状态机/原型 | Human + Architect |
| OQ-PD-DLV-13 | 错误码注册：`MKT_TOOL_EXECUTOR_UNAVAILABLE` 等设计示例码不在统一错误码表 | DLV-03/C02 | 原型使用示例码并标注“示例，未冻结” | 由 T4-CGATE 统一登记错误码 | Architect + SEC |
| OQ-PD-DLV-14 | 会话证据保留期（≥180 天建议）、归档/410 策略 | C01 | UI 显示“≥180 天（待 SEC 确认）” | SEC 确认审计保留期 | SEC |
| OQ-PD-DLV-15 | `sessionManifest.contentDigest` 字段名与 `X-EAAGP-Manifest-Digest` 一致性 | DLV-01/05 | 原型使用 `digest` 简化展示；文档标注字段名待冻结 | 冻结字段名/响应头语义 | Architect |
| OQ-PD-DLV-16 | 路径前缀不一致：ready-evidence 契约 `POST /api/v1/market/sessions` vs v3.2 §6.7 `POST /dsh/sessions` | DLV-01、handoff | 文档两者并列，标为提案 | 统一 API 路径前缀 | Architect |
| OQ-PD-DLV-26 | 单会话 `GET /sessions/{id}/evidence`、`/lease` 未在 ready-evidence 契约定义（仅 v3.2 §6.7 提及） | C01、C04 | 页面按“只读投影”设计；文档标为提案 | 冻结只读接口的请求/响应/权限 | Architect |

## 3. 体验/业务口径问题（需 Human 确认）

| ID | 问题 | 背景 | 本包处理 | 建议 |
|---|---|---|---|---|
| OQ-PD-DLV-17 | 失败首屏是否需要展示“完整 9 项清单”还是折叠 | 失败页信息量大，完整清单会淹没“为什么失败/怎么办” | 折叠为“▸ 全部资源状态（展开查看）”，默认收起 | 保持折叠；若 Human 更关注逐项核对，可默认展开 |
| OQ-PD-DLV-18 | DEGRADED 会话是否需要在会话页常驻“降级横幅” | 用户可能在会话过程中忘记 KB 不可用 | 当前只在 DLV-04/05 显式展示；会话页未常驻 | 建议 DLV-06 增加“降级中”提示（待 DD-31 决策后定） |
| OQ-PD-DLV-19 | 终止后是否允许“导出本次会话证据摘要”给业务用户 | 涉及敏感数据与审计授权 | 当前只给“查看证据/重新启动”，导出归管理端再授权 | 若业务需要，需 SEC 授权规则 |
| OQ-PD-DLV-20 | Lease 倒计时展示口径（服务端时间 vs 本地时钟；离线时如何提示偏差） | 时钟偏差 >60s 会影响可信度 | DLV-06 显示剩余 TTL；DLV-08 显示过期事实；管理端显示 clockSkew | 明确“以服务端为准 + 本地偏差提示” |
| OQ-PD-DLV-21 | 管理端是否允许“代用户重新上报 Ready”（运维排障） | 当前设计为完全只读，避免伪造证据 | 只读；无代操作入口 | 建议保持禁止；排障通过“用户重试 + 诊断”完成 |

## 4. 范围/归属确认

| ID | 问题 | 本包立场 |
|---|---|---|
| OQ-PD-DLV-22 | 资源门禁页（未注册/attestation 失败）归 DELIV 还是 FLT/SEC/MKT UI？ | 本包只给“资源不 eligible”的状态说明（DLV-09 相关卡），不重复设计门禁页；建议归 FLT/SEC 或 MKT 入场页 |
| OQ-PD-DLV-23 | ToolGrant 明细（参数约束、逐次复核）归 GW，DELIV 只展示状态？ | 本包只展示工具子集与 ToolGrant 状态引用；明细归 T4-GW |
| OQ-PD-DLV-24 | 会话列表（最近会话）与“我的岗位”归宿主 DSH/MKT？ | 本包只作为外壳占位；不重复设计 |
| OQ-PD-DLV-25 | DSH 客户端能否在会话页显示“证据查看”入口（资源身份权限）？ | 原型提供；需 Architect 确认 `mkt.session.read` 对资源身份的授权范围 |

## 5. 已关闭/已确认依据（不作为开放项）

| 事项 | 结论 | 来源 |
|---|---|---|
| 类型化交付、禁止整包 ZIP | CONFIRMED | DD-29、INV-01 |
| 版本固定、禁 latest | CONFIRMED | DD-24、INV-02、OQ-41 |
| Tool/Policy/Runtime 强制 | CONFIRMED | DD-25 |
| 三执行模式 | CONFIRMED | DD-26 |
| secretRef、无明文凭证 | CONFIRMED | DD-27、INV-04 |
| Ready 证据 + Lease 激活 | CONFIRMED | DD-28、INV-07 |
| 8 步流程 | CONFIRMED | DD-30 |
| 立即终止（安全点/partial） | CONFIRMED | M-07、OQ-30 |
| 离线策略（高风险禁止离线；低风险到期 fail-closed） | CONFIRMED | OQ-38 A |
| 签名密钥复用 Ed25519 + 用途隔离 | CONFIRMED（实现细节待 SEC/Architect） | OQ-42 A |
| 组织岗位数据源 | CONFIRMED | OQ-28 A |
| attestation 强度 | CONFIRMED | OQ-29 A |
| 装载超时策略（强制超时失败/可选超时降级） | RESOLVED（设计层） | OQ-43（参数待 Architect） |

## 6. 处理建议与顺序

1. **先决策阻塞项**：OQ-PD-DLV-01（DD-31）、OQ-PD-DLV-02（强制清单）、OQ-PD-DLV-03（编号冲突）。
2. **再冻结契约缺口**：OQ-PD-DLV-04/05/06/07/08/09/15/16（Architect），OQ-PD-DLV-10/11/14（SEC）。
3. **最后确认体验口径**：OQ-PD-DLV-17～21（Human），按结论更新原型/状态矩阵/截图。
4. 任一决策变化都可能影响 13 页中的 DLV-03/04/05/06/C01/C02；变更需按 [设计协作规范 §8](../../../../docs/collaboration/06-DESIGN-COLLABORATION.md) 走 Change Request，不直接改已批准基线。
