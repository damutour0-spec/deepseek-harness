# P11-140 证据：UI DTO 数据源 / 字段消费清单 /「未记录」归因

| 项 | 内容 |
|---|---|
| 任务 | P11-140 字段映射 — A/C 回传（docs-only） |
| 基线 | 任务指定主线 `adef7af412c3549262ed1b98fd1a7729438e2510`；工作期间主线前进至 `11b6d76`（`adef7af..11b6d76` 仅新增 `docs/ops` B 线文档，代码无变更）；本分支已 rebase 到 `11b6d76` |
| 分支 | `damutour0-spec/p11-140-ui-dto-consumption` |
| 日期 | 2026-12-15 |
| 主报告 | [`../../p11-ui-dto-consumption-20261215.md`](../../p11-ui-dto-consumption-20261215.md) |
| 原始引用 | [`code-refs.txt`](code-refs.txt)（`git grep -n` 输出，基线 `adef7af`） |
| 性质 | **源码只读核对证据**；不是运行时联调证据，不是生产验收 |

## 1. 方法

1. 从远端 fetch 后定位主线 commit `adef7af`，新建分支 `damutour0-spec/p11-140-ui-dto-consumption`。
2. 只读检查 UI-A、UI-B、API 封装、类型定义、市场工具函数，以及对应 governance DTO 实现与契约：
   - UI-A：`console/src/components/platform/DeliverySessionPages.tsx`、`market-utils.ts`、`__tests__/delivery-sessions.test.tsx`
   - UI-B：`console/src/components/platform/SessionObservabilityPage.tsx`、`sessionObservabilityApi.ts`、`console/src/types/sessionObservability.ts`
   - 后端：`governance/src/delivery/session-api.ts`、`session-store.ts`、`session-observability.ts`、`session-manifest.ts`、`governance/src/flt-dsh-resource.ts`、`fleet-v1.ts`、`route-security.ts`、`global-runtime-auth.ts`
   - 契约/依据：`docs/contracts/session-observability.md`、`docs/ops/p11-ui-b-acceptance-20261215.md`、`docs/planning/EAAGP-PHASE2-业务与UI草案-v0.1.md`、`governance/db/migration-v31-flt-dsh-resource.sql`
3. 用 `git grep -n -E` 获取关键字段/分支的精确行号，保存原始结果到 `code-refs.txt`；主报告引用均可在该文件复核。
4. 未改产品代码/后端/契约/测试；只新增本证据目录、主报告并登记 `docs/ops/README.md`。

## 2. 关键核对结果（与主报告 §1/§5 对应）

- UI-A 的 DTO 路径：`GET /api/v1/market/dsh/resources?limit=100`、`GET /api/v1/market/sessions?resourceId=…`、`GET /api/v1/market/sessions/:sessionId/manifest`。
- UI-B 的 DTO 路径：`GET /auth/me`、`GET /auth/tenants`、`GET /api/v1/tenants/:tenantId/sessions`、`GET /api/v1/tenants/:tenantId/sessions/:sessionId`。
- `assignmentId`：Observability 详情 `node.assignment.assignmentId` 存在（`loadAssignment` + `buildNode`）且 UI-B 已展示；UI-A 摘要/Manifest 响应/签名正文均无 → UI-A 显示「未记录」（真 DTO 缺字段，P1）。
- `buildArtifactId`：Observability 详情存在但命名为 `release.artifactId` / `traceability.artifactId`（`build_artifact.id`），UI-B 已展示；UI-A 的 SessionManifest 正文没有 artifact id → UI-A 显示「未记录」（P1）。
- 失败原因：Observability 详情 `skillLoad.failures/degraded` 的 `code/message` 与 `errorCode` 已覆盖节点上报失败/E-03 校验失败，**不需要**在 Observability 顶层重复新增 failure reason；但 UI-A 的摘要/Manifest DTO 没有任何失败字段，LOAD_FAILED 恒「未记录（原因未知）」（UI-A 摘要 P1 缺字段）。
- `attestation`：Observability 详情只有 `attestationDigest`，无 `state/expiresAt/valid` → **确认真缺口（P1）**；FLT 表/DTO 已有状态与有效期；UI-A 的 Manifest 响应 `session.resource` 已含 `attestationState/attestationExpiresAt`，只是 UI-A 未字段化消费。
- 深链：UI-A 按钮只切换 `PlatformView`（不带 ID），页面不接收目标 ID；UI-B 无深链按钮 → **确认 P2，不阻塞**。
- 额外风险：`GET /api/v1/market/sessions` 的 route-security 登记为 human，但非 `AUTH_DISABLED` 时 handler 对 human 返回 `403 NODE_IDENTITY_REQUIRED`；UI-A 单测 mock 了真实 DTO 不返回的 `assignmentId`/`manifest.buildArtifactId`。139 联调需按主报告 §6.3 选择身份模式并用真实 API 夹具复核。

## 3. 未执行 / 限制

- 本任务 docs-only：未执行 `npm test`、`npm run test:ui`、vitest、浏览器 E2E 或真实后端 smoke（真实联调留给 P11-139，见主报告 §6.3）。
- 未连接生产、未改生产配置/数据库/证书、未执行任何写接口。
- `code-refs.txt` 为基线 `adef7af` 的源码快照；`adef7af..11b6d76` 期间代码文件无变更（仅 `docs/ops` 新增 B 线文档），因此行号对 `11b6d76` 仍然成立；如后续代码前进，行号可能漂移，需按新 commit 复核。
- B 线已合入文档（仅作对齐引用，不是本任务证据）：`docs/ops/p11-dto-field-map-20261215.md`、`docs/ops/p11-backend-smoke-fixtures-20261216.md`；主报告 §1.4 记录了两者与现行代码事实的对齐/3 处口径修正。
- 主报告中的「未记录」归因来自代码路径静态核对；139 联调时需以真实响应复核页面实际文案并留存脱敏证据。
- 不是生产验收，不改变 `docs/ops/p11-ui-b-acceptance-20261215.md` 的 CONDITIONAL ACCEPT 与生产准入结论。
