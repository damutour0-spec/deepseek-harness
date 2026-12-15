# P11 UI 改造 A — 交付/会话页接入与 P11 交付链/投影（console）证据

| 项 | 内容 |
|---|---|
| 任务卡 | P11 UI 改造 A — 交付/会话页接入与 P11 交付链/投影（console） |
| 依据 | `docs/planning/EAAGP-PHASE2-业务与UI草案-v0.1.md` P11、§2.3 加载失败、§3.5 交付投影（Published/Assigned/Loaded）、§1.3 HF-06/HF-08 |
| Requirement ID | P11（交付/会话）、HF-06（使用权交付）、HF-08（运行证据） |
| 状态 | 已合入主线（merge `8a465b46`）；开发自测完成，已按 Grok / QA 观察修订；CI regression（hosted ubuntu-latest）双绿；独立 QA（Grok）PASS |
| 基线 | `origin/feat/eaagp001-ontology-skill` @ `f8cd041`（fetch 后） |
| 分支 | `damutour0-spec/p11-ui-a-delivery-sessions` |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/115 （已合入主线，merge `8a465b46`） |
| CI | hosted ubuntu-latest `regression` 双绿：head `633231b` 的 pull_request run `49460884821`、push run `49460876528`，均为 SUCCESS |
| B 线验收 | `docs/ops/p11-ui-b-acceptance-20261215.md`：CONDITIONAL ACCEPT（UI 范围）。条件：真实后端 smoke、浏览器 E2E、本证据状态文本更新。不构成生产验收，不改变准入 |
| 日期 | 2026-12-15 |
| 环境 | Windows lab；Node v24.19.0；npm 11.17.0；console 依赖由 `console/package-lock.json` 的 `npm ci` 安装 |
| 证据性质 | 前端单元/组件测试、构建与静态检查；**不是生产验收**；不称准入 |

## 1. 改动范围（只 console 前端）

| 文件 | 改动 |
|---|---|
| `console/src/components/platform/DeliverySessionPages.tsx` | `DeliverySessionsPage`：交付投影、失败原因、Grant 边界提示、交付链只读证据/跳转、状态处理补齐、签名 Manifest 渲染前脱敏 `lease.nonce`；不提供创建/装载/终止/写操作 |
| `console/src/components/platform/PlatformPage.tsx` | 新增 `delivery-sessions` → `DeliverySessionsPage`，传入 `onNavigate`；保留 `sessions` → `SessionObservabilityPage` 不变 |
| `console/src/App.tsx` | 运行中心导航新增 `delivery-sessions`（label「交付会话」）；保留 `sessions`「会话可观测性」入口 |
| `console/src/types/platform.ts` | `PlatformView` 新增 `'delivery-sessions'` |
| `console/src/components/platform/market-utils.ts` | 新增纯函数：`sessionDeliveryProjection`、`sessionFailureReason`、`formatFailureReason`、`sessionDeliveryEvidence`、`redactManifestNonce` / `REDACTED_NONCE` |
| `console/src/components/platform/__tests__/delivery-sessions.test.tsx` | 新增 19 个 vitest + @testing-library/react 用例（投影文案/徽标区分、失败原因有/无、Grant 提示与只读、证据引用/缺口、Manifest nonce 脱敏、空/加载/403/404、导航接入） |
| `console/scripts/validate-ui.mjs` | 浏览器视图清单新增 `交付会话` / `delivery-sessions`（现有 20 个视图项保持不变），覆盖数检查由 20 更新为 21 |
| `.tasks/in-progress/P11-UI-A/evidence.md`、`runs/*.out.txt` | 本证据与原始命令输出 |

不做 / 未改：

- 不改 `governance/**`（后端/API 契约不变）、不改 `node-agent/**`、不碰生产。
- 不改 `SessionObservabilityPage.tsx` / `session-observability.css`（Card B 文件域）。
- 不新造视觉风格：沿用 `PlatformStates`（`EmptyBlock` / `ErrorBlock` / `LoadingBlock` / `Field` / `FieldGrid`）、`PlatformCommon`（`PageHeading` / `Metrics` / `StatusTag`）与既有 CSS 类（`platform-notice` / `task-workspace` / `build-actions` 等）。
- 不伪造 Ready/成功：`MANIFEST_READY` / `LOADING` / `SESSION_CREATING` 显示为「待装载」；只有 `READY` / `DEGRADED_READY` 显示为已装载（`DEGRADED_READY` 明示降级）；`LOAD_FAILED` 原因缺失时显示「未记录（原因未知）」。
- 不推断缺失的 `assignmentId` / `resourceId` / `grantId` / `releaseId` / `releaseManifestId` / `buildArtifactId`；缺失显示「未记录」。
- 页面无 403/404 保护性假数据：`useReadonlyQuery` 将 API 错误包络的 `code/message` 与 HTTP 状态透出到 `ErrorBlock`。

## 2. 交付投影与边界实现要点

- 投影纯函数（`market-utils.ts`）：
  - `MANIFEST_READY` → `ASSIGNED`，徽标 `待装载 · Manifest 就绪（MANIFEST_READY）`（`StatusTag` 为 warning，不出现「已装载」/「Ready（READY）」）。
  - `LOADING` / `SESSION_CREATING` → `ASSIGNED`，徽标「待装载 · 装载中 / 会话创建中」。
  - `READY` → `LOADED`，徽标 `已装载 · Ready（READY）`（success）。
  - `DEGRADED_READY` → `DEGRADED`，徽标 `已装载 · 降级就绪（DEGRADED_READY）`，明示降级（danger 语气，不显示绿色 Ready）。
  - `LOAD_FAILED` → `FAILED`，徽标 `装载失败（LOAD_FAILED）`（danger）。
  - 其余状态按真实状态显示（ACTIVE/待终止/终止中/已终止/离线停机/未知），不推断 Ready。
- 失败原因：只读取 API DTO/摘要/Manifest 中真实返回的失败字段（`failureCode`/`failureMessage`/`loadFailure`/`error` 等）；有则显示 code/message，无则「未记录（原因未知）」，不编造。
- Grant 绑定区固定提示：`Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。`（使用既有 `platform-notice` 样式）。字段 `grantId` / `grantEffectiveStatus` / `grantExpiresAt` 缺失显示「未记录」。
- 交付链只读证据：展示 `assignmentId`、`resourceId`、`grantId`、`releaseId`、`releaseManifestId`、`buildArtifactId`；有 `onNavigate` 时渲染「查看 Grant/Release/BuildArtifact/DSHResource/Assignment（只读）」按钮，否则仅显示只读 ID/引用并注释当前无跳转。证据 ID 缺失时显示「未记录」且不渲染对应跳转按钮（不推断）。
- 签名 Manifest 脱敏（QA 观察 1）：`redactManifestNonce` 在渲染 `pre.json-view` 前深度替换任意 `nonce` 字段为 `已下发（控制台不回显）`（含 `manifest.lease.nonce`），返回新对象不改原响应；页面与测试断言输出不含真实 nonce 值。
- 状态：资源加载中 / 无资源 / 未选资源 / 会话加载中 / 空 / 错误（含 403/404 与 API code/message）分别使用 `LoadingBlock` / `EmptyBlock` / `ErrorBlock`。

## 3. 验收命令与实际结果

工作目录如注明；Windows 沙箱内 vite/esbuild/vitest/eslint 子进程需提升权限运行。

| 命令 | 结果 | 原始输出 |
|---|---|---|
| `console`: `npx tsc --noEmit` | **PASS**（exit 0，无诊断） | `runs/tsc-noemit.out.txt` |
| `console`: `npx tsc --noEmit -p tsconfig.test.json` | **PASS**（exit 0，无诊断） | `runs/tsc-noemit-test.out.txt` |
| `console`: `npx vitest run src/components/platform/__tests__/delivery-sessions.test.tsx` | **PASS**（19 tests / 19 passed） | `runs/vitest-delivery.out.txt` |
| `console`: `npx vitest run`（全部 console 测试） | **PASS**（24 files / 268 tests passed） | `runs/vitest-all.out.txt` |
| `console`: `npm run build`（`tsc -b` + `vite build`） | **PASS**（exit 0；仅既有 chunk >500 kB 提示） | `runs/console-build.out.txt` |
| `console`: `npm run lint` | **PASS**（exit 0；0 errors，11 个既有 warning，均在未改文件） | `runs/console-lint.out.txt` |
| `console`: `node scripts/validate-ui.mjs`（原生 C: 路径，无 governance 后端） | **25/25 检查通过，21 个正式视图全部覆盖（含 `delivery-sessions`）**；退出码 1 仅因无后端时 API 500 计入 `runtimeErrors`（86 条），不是检查失败 | `runs/validate-ui-native.out.txt` |
| 根目录：`npm run test:ui`（原生路径） | **环境受阻（FAILED）**：`governance` 隔离 PostgreSQL `initdb` 在本机中文路径/GBK 用户名下报 `invalid byte sequence for encoding "UTF8": 0xc1 0xf5`，尚未进入浏览器阶段；与本次改动无关 | `runs/root-test-ui.out.txt` |
| 根目录：`npm run test:ui`（`subst Z:` 绕过中文路径重试） | **环境受阻（FAILED）**：PostgreSQL 初始化/迁移/governance/fixture 四步通过，第 5 步 `console/scripts/validate-ui.mjs` 在映射盘下 Vite dev 页面报 `SyntaxError: missing ) after argument list`（同一脚本在原生 C: 路径通过 25/25）；完整原始日志见右 | `runs/test-ui-subst-z.out.txt` |

`test:ui` / `validate-ui.mjs` 补充说明：

- `validate-ui.mjs` 已把 `['交付会话', 'delivery-sessions']` 加入「运行中心」清单末尾，原有 20 个视图项未动；覆盖数检查更新为 21。原始日志 `runs/validate-ui-native.out.txt` 可见 `PASS 视图渲染 · delivery-sessions`、`PASS 21 个正式视图全部覆盖`、`"viewsCovered": 21, "passed": 25, "failed": 0`。
- 原生 C: 路径 `node scripts/validate-ui.mjs` 在无 governance 后端时必然产生 API 500 的 `runtimeErrors` 并因此退出 1；该日志仅证明浏览器侧 21 视图/25 检查通过，**不当作 `npm run test:ui` 通过**。
- `subst Z:` 重试的原始日志 `runs/test-ui-subst-z.out.txt` 保存了从 `[UI 1/5]` 到 Vite 页面 `SyntaxError` 的完整输出与 `exitcode=1`。
- `npm run test:ui` 仍标记 **NOT PASSED（环境）**；本单页面导航/渲染/投影由 vitest（jsdom）覆盖，见 `runs/vitest-delivery.out.txt`。

未覆盖 / 保留项：

- 未对真实后端执行交付会话 API 联调（本单不改后端；页面按既有 `/api/v1/market/dsh/resources`、`/api/v1/market/sessions`、`…/manifest` 契约消费）。
- 真实后端当前 `/api/v1/market/sessions` 列表 DTO 无 `assignmentId`、无失败原因字段，Manifest 响应 `session` 亦无失败原因/`assignmentId`；页面按「未记录」显示，API 若返回 `assignmentId` / 失败 `code/message` 时自动展示，不推断、不编造（测试用候选 DTO 字段覆盖有/无两种情形）。
- 交叉链接按钮仅在 DTO/摘要/Manifest 真实返回对应证据 ID（`grantId` / `releaseId` / `buildArtifactId` / `resourceId` / `assignmentId`）时渲染；当前后端 DTO 未返回 `buildArtifactId` / `assignmentId` 时对应字段显示「未记录」且无跳转按钮，不编造证据 ID。
- 未覆盖真实浏览器中完整 `test:ui`（环境受阻，原因与日志见上）；不称准入。浏览器 E2E（真实页面）仍为 NOT RUN。
- B 线后续（`docs/ops/p11-ui-b-acceptance-20261215.md` §2/§5，不阻断本次 UI 验收）：真实后端 smoke（非 mock；交付投影、loadReport/loaded、失败态、租户/资源约束至少各 1 次）；浏览器 E2E；DTO 缺字段一次契约评估（`assignmentId`、`buildArtifactId`、loadReport 外的顶层失败原因、attestation 有效性/健康、深链证据定位）。未补字段前显示「未记录」，不推断、不伪造。条件满足前不转 ACCEPT（UI+联调）；P11 生产闭环另判。

## 4. 回滚方式

仅 console 前端 5 个源文件 + `console/scripts/validate-ui.mjs` + 新增测试/证据：
`DeliverySessionPages.tsx`、`PlatformPage.tsx`、`App.tsx`、`types/platform.ts`、`market-utils.ts`、`__tests__/delivery-sessions.test.tsx`、`console/scripts/validate-ui.mjs`。
回滚本分支提交即可；不改数据库/后端/API，无迁移与运行时数据变更。

## 5. item 158 追加：UI-A 真实 wire shape 夹具 + 消费已有 attestation 字段

| 项 | 内容 |
|---|---|
| 任务 | item 158 — P11 UI-A 测试/夹具改真实 wire shape + 消费已有 attestation 字段 |
| 依据 | `docs/ops/p11-ui-dto-consumption-20261215.md`、`docs/ops/p11-dto-field-map-20261215.md`；B 线 140/139 确认（`docs/ops/p11-backend-smoke-fixtures-20261216.md` 已更新为真实 DTO 形状） |
| 基线 | 开工后 fetch；从 `origin/feat/eaagp001-ontology-skill` @ `5eb6b7c`（≥ 任务指定 `853d638`）新建分支并 rebase 到该基线 |
| 分支 | `damutour0-spec/item-158-p11-ui-a-wire-shape` |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/123 |
| 范围 | 仅 `console` UI-A（`DeliverySessionPages.tsx` + 其测试）+ `.tasks/in-progress/P11-UI-A/` 证据；不改后端/DTO/契约、不改 `SessionObservabilityPage`/`PlatformPage`/`App`、不碰生产 |
| 证据性质 | console 前端单测/类型检查/构建/lint；不是真实后端 smoke、浏览器 E2E 或生产验收，不称准入 |

### 5.1 改动要点

- 类型对齐真实 DTO wire shape（依据 `governance/src/flt-dsh-resource.ts` `listItem`/`DshResourceSnapshot`、`governance/src/delivery/session-api.ts` `manifestSummary`/E-02、`governance/src/delivery/session-manifest.ts` Manifest 正文）：
  - `SessionSummary` 仅保留 `sessionId/status/tenantId/manifestRef/expiresAt/resourceId`；移除 fixture-only 的 `assignmentId/releaseId/releaseManifestId/buildArtifactId` 与 `FailureFields` 类型声明。
  - `SessionManifestResponse` 对齐 `{ manifest, session:{...,grant:{grantId,status,expiresAt},resource:DshResourceSnapshot|null}, lease, serverTime }`，无顶层 `digest/status`；`GrantBinding` 移除真实 DTO 不返回的 `effectiveStatus/grantEffectiveStatus`；`LeaseInfo` 补齐真实字段 `leaseGeneration/lastRenewedAt/renewalGraceUntil`。
  - `ResourceOption` 补齐真实 listItem 字段（`nodeId/fleetTags/runtime/attestation.{digest,state,version,attestedAt,expiresAt}/health/capacity/acceptNewTasks/lastSeen/legacyInstance/revision`）。
- 消费已有 attestation 字段（不新增后端字段、不推断）：
  - 资源区（`GET /api/v1/market/dsh/resources` 选中项）：展示 `registry.registrationStatus`、`registry.attestation.state`、`registry.attestation.expiresAt`、`registry.attestation.attestedAt`、`registry.attestation.digest`。
  - 详情（E-02 `session.resource`）：展示 `session.resource.resourceId/tenantId/status/registrationStatus/attestationState/attestationExpiresAt/attestationDigest/runtimeVersion/nodeKeyId/ownerUserId`。
  - 缺失（null/空串）统一显示「未记录」；`session.resource=null` 时不借用资源目录状态，独立显示「未记录」。
- 测试/夹具改真实 wire shape：
  - `delivery-sessions.test.tsx` 夹具改为完整真实响应样例；移除 `assignmentId`、`manifest.buildArtifactId`、`grant.effectiveStatus`、`failureCode/failureMessage` 等真实 DTO 不返回的字段 mock。
  - 新增断言：真实 DTO 缺 `assignmentId`/`buildArtifactId` 时显示「未记录」，且不渲染 BuildArtifact/Assignment 跳转按钮；真实证据跳转仅渲染 Grant/Release/DSHResource。
  - 新增断言：`LOAD_FAILED` 在真实 DTO 无失败字段时列表与详情均显示「未记录（原因未知）」，不编造失败 code/message。
  - 新增 attestation 有值/缺失两组渲染断言（含 `session.resource=null` 不从资源目录推断）。
  - 保留投影/READY/DEGRADED_READY/LOAD_FAILED/Grant 提示/nonce 脱敏/只读/空态/403/404 回归用例。

### 5.2 验收命令与实际结果

| 命令（`console` 工作目录） | 结果 | 原始输出 |
|---|---|---|
| `npx tsc --noEmit` | **PASS**（exit 0，无诊断） | `runs/item158-tsc-noemit.out.txt` |
| `npx tsc --noEmit -p tsconfig.test.json` | **PASS**（exit 0，无诊断） | `runs/item158-tsc-noemit-test.out.txt` |
| `npx vitest run src/components/platform/__tests__/delivery-sessions.test.tsx` | **PASS**（21 tests / 21 passed） | `runs/item158-vitest-delivery.out.txt` |
| `npx vitest run`（全部 console 测试） | **PASS**（25 files / 290 tests passed） | `runs/item158-vitest-all.out.txt` |
| `npm run build`（`tsc -b` + `vite build`） | **PASS**（exit 0；仅既有 chunk >500 kB 提示） | `runs/item158-console-build.out.txt` |
| `npm run lint` | **PASS**（exit 0；0 errors，11 个既有 warning，均在未改文件） | `runs/item158-console-lint.out.txt` |

环境：Windows lab；Node v24；console 依赖通过 `npm ci` 安装；沙箱下 Node/Vite/vitest 子进程需提升权限执行。

### 5.3 未覆盖 / 保留

- 未对真实后端执行 UI-A smoke / 浏览器 E2E（B 线已定 139 分工：UI-B human E2E + UI-A node mTLS API smoke，UI-A human E2E BLOCKED；非本单范围）；不构成生产验收或准入结论。
- 真实 DTO 仍不返回 `assignmentId`/`buildArtifactId`/顶层 failure reason；页面维持「未记录」「未记录（原因未知）」，不编造；如产品必须展示，按 140 结论另开契约变更。
- `session.resource`/资源目录的 attestation 字段仅按真实返回展示，不推断有效性/是否过期（attestation health P1 契约不在本单）。

### 5.4 回滚方式

仅 `console/src/components/platform/DeliverySessionPages.tsx`、`console/src/components/platform/__tests__/delivery-sessions.test.tsx` 与 `.tasks/in-progress/P11-UI-A/` 证据；回滚本 PR 提交即可，无数据库/后端/迁移/生产变更。
