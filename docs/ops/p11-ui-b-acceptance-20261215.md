# P11「交付/会话」UI 改造 B 线验收意见（2026-12-15）

- 验收范围：P11 UI-A（PR #115 → merge `8a465b46`）+ P11 UI-B（PR #114 → merge `ea85eb87`）
- 主线：`8a465b4`（已核两 merge 均为其祖先）
- 性质：只改 console 前端；未改 governance/node-agent/生产
- 结论：**CONDITIONAL ACCEPT（UI 范围）**；P11 生产闭环需补真后端联调/E2E

## 1. 是否接受上述口径
**有条件接受（仅 UI 行为与文案口径）**：
- 接受：只读、不伪造 Ready；Assigned/待装载 vs Loaded/Ready 区分；DEGRADED/FAILED/UNKNOWN/DRIFT 不冒充 Ready；失败原因有则显示、无则「未记录」；Grant 边界提示；不渲染 lease nonce；空/加载/403/404 状态处理；validate-ui 21 视图。
- 条件（P11 闭合前）：
  1. **真实后端联调 smoke**（非 mock）：交付投影、loadReport/loaded、失败态、租户/资源约束至少各 1 次
  2. **浏览器 E2E**（真实页面）当前 NOT RUN；需补或明确由既有 UI 验证覆盖
  3. 两卡 evidence 中 PR 状态为“未合并”的旧文本需更新（仅文档）
- 不构成生产验收；不改变准入状态。

## 2. 后端 DTO 缺字段是否列 B 线后续
**列入 B 线后续排期（不阻断本次 UI 验收）**：
| 字段 | 建议优先级 | 说明 |
|---|---|---|
| `assignmentId` / `buildArtifactId` | P1 | 追溯/深链；可先评估现有 DTO 是否已可从关联对象取得 |
| 失败原因（loadReport 外的顶层原因） | P1 | UI 现以 `skillLoad.failures/degraded` 展示；是否需顶层字段待契约统一 |
| attestation 有效性/健康字段 | P1 | 会话可观测性缺少过期/无效原因；建议与 Session/Observability DTO 一并设计 |
| 深链证据定位 | P2 | 当前仅切视图；不阻塞 |

- 原则：**一次契约变更统一评估**，避免碎片化；B 线出 schema/字段语义后再排 A/C UI。
- 未补字段前，UI 显示「未记录」是正确行为；不得推断/伪造。

## 3. 与 B 线 Session/Observability 契约冲突
**未发现硬冲突**；需确认/对齐：
1. `DEGRADED_READY`/`LOAD_FAILED`/`UNKNOWN`/`DRIFT` 的枚举/语义以 Session/Observability DTO 为准，UI 文案只做展示映射
2. `Ready` 绿色只由 `skillLoad.loaded`/`loadReport.loaded` 支撑；`session.status=READY` 单独不视为已装载——与 B 线口径一致
3. `Grant` 仅使用权、不等于数据权限（仍需 PDP/PEP）——口径正确
4. `lease.nonce` 脱敏规则由 UI 渲染前处理；后端仍不得在非必要 DTO 暴露
5. `attestation` 当前 DTO 未暴露健康字段 → UI「未记录」，不推断

## 4. 证据/验证复核
- 两 merge 已入主线；UI-A/UI-B 证据文件存在（`.tasks/in-progress/P11-UI-A/evidence.md`、`P11-UI-B/evidence.md`）
- CI：hosted ubuntu-latest 双绿（A/C 提供）；QA：Grok/DSH PASS（A/C 提供）
- 本地测试：vitest/tsc/lint/build（A/C 提供）；B 线未独立重跑
- 未跑：真实后端联调、浏览器 E2E、生产验证

## 5. 后续动作
1. A/C 更新两份 evidence 的 PR 状态文本（仅文档）
2. A/C 补真实后端 smoke / 浏览器 E2E（或说明覆盖范围）
3. B 线出 DTO 字段评估/排期（assignmentId/buildArtifactId/失败原因/attestation health）
4. 上述条件满足后转 **ACCEPT（UI+联调）**；P11 生产闭环另判
5. 生产准入不变：**CONDITIONALLY ADMITTED**
