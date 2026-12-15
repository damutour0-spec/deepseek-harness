# P11 DTO 字段映射与 140 结论（2026-12-15）

- 范围：UI-A `DeliverySessionsPage`、UI-B `SessionObservabilityPage`
- 结论：**140 以字段映射收口**；只对 attestation 健康做 P1 DTO 设计；不盲目加字段
- 139：12-16 lab/integration 联调；不用生产
- 不改变 P11 准入状态

## 1. 数据源/字段现状
| 页面 | DTO | 已有 | 缺/待确认 |
|---|---|---|---|
| UI-A 交付会话 | `GET /api/v1/market/dsh/resources` | 资源列表 | — |
| UI-A | `GET /api/v1/market/sessions` | sessionId/status/tenantId/manifestRef/expiresAt/resourceId | **failure reason / assignmentId / buildArtifactId** 不在该 DTO |
| UI-A | `GET /api/v1/market/sessions/:id/manifest` | digest/status/lease/grant/manifest | 同上；lease.nonce 不显示 |
| UI-B 可观测性 | `GET /api/v1/tenants/:tenantId/sessions` `/:sessionId` | `node.assignment.assignmentId`、artifact 相关字段、`skillLoad.failures/degraded`、`loadReport/loaded` | **attestation 只有 digest**，无 state/expiry/valid |

## 2. 140 判定
| 字段 | 结论 | 说明 |
|---|---|---|
| **attestation 健康（state/expiry/valid）** | **真缺，P1 新增** | 随 Session/Observability DTO 统一设计；字段名/语义由 B 线出契约；UI 不得推断 |
| 顶层 failure reason | **暂不新增** | `skillLoad.failures/degraded` 已覆盖 code+message；UI-A 显示「未记录」正确。若产品必须展示，另开一次契约变更（session list/manifest 单字段），避免重复 |
| `assignmentId` | **UI-B 消费现有**；UI-A **P1 可选** | Observability 已有 `node.assignment.assignmentId`；UI-A 如需展示，评估从关联对象取或一次契约变更 |
| `buildArtifactId` | **UI-B 消费现有 artifact 字段**；UI-A **P1 可选** | 统一命名；不重复造字段 |
| 深链 | **P2** | 不阻塞 |
| `lease.nonce` | 已脱敏 | 不显示、不落证据 |

## 3. 139 联调
- 环境：**lab/integration**（禁止用生产 E2E）
- 时间：**12-16**（避开 24h 观测；与 B 线字段映射对齐一次联调）
- B 线提供：本字段映射、Session/Observability 夹具字段说明、期望响应样例
- A/C 提供：可访问的真实后端环境 + 浏览器运行环境
- **环境访问方式/租户资源夹具由 Owner/环境 owner 提供**；B 线不持有 lab 环境凭据
- 联调通过后 P11 从 UI CONDITIONAL ACCEPT 转完整验收；失败按缺陷记录

## 4. 后续
1. B 线出 attestation health 字段契约（P1，独立 PR）
2. A/C 若需 UI-A failure reason/assignmentId/buildArtifactId → 提交一次契约变更请求
3. 12-16 联调：A/C 给环境，B 线给字段/夹具说明
4. 140 关闭：字段映射确认 + attestation 字段契约排期；不要求先改后端才做 139
