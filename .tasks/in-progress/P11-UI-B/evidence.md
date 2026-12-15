# P11 UI-B 会话可观测性证据

日期：2026-12-15。基线 `feat/eaagp001-ontology-skill` @ `f8cd041`（PR #112）。分支 `damutour0-spec/p11-ui-b-session-observability`。

状态：已合入主线（merge `ea85eb87`，https://github.com/damutour0-spec/deepseek-harness/pull/114）。CI regression（hosted ubuntu-latest）双绿：head `9df8691` 的 pull_request run `49458705589`、push run `49458677329`，均为 SUCCESS。独立 QA（DSH）PASS（A/C 提供，见该验收意见 §4）。

B 线验收：`docs/ops/p11-ui-b-acceptance-20261215.md`，结论 **CONDITIONAL ACCEPT（UI 范围）**。条件：真实后端 smoke、浏览器 E2E、两卡 evidence 的 PR 状态文本更新。不构成生产验收，不改变准入状态。

本卡只改控制台会话可观测性页。未改 `DeliverySessionPages.tsx` / `PlatformPage.tsx` / `App.tsx`，未改 governance 后端与 API 契约，未改 node-agent，未接触生产。本记录不是准入结论。

## 交付投影

- Assigned / 待装载：`SESSION_CREATING`、`MANIFEST_READY`、`LOADING`。
- Loaded / Ready：只在详情 `skillLoad` 有 `loaded` 条目，且没有 failures、degraded，状态也不是 `LOAD_FAILED` / `UNKNOWN` / `DRIFT` / `DEGRADED_READY` 时显示绿色。对应现网 `evidence.loaded`，兼容历史 `evidence.loadReport`（后端已折进 `skillLoad`）。
- 只有 Assignment 或 SessionManifest，或会话状态是 `READY` 但没有装载报告：文案为「未记录」，色调不是 success。
- `DEGRADED_READY` 文案含「降级」。`LOAD_FAILED`、`UNKNOWN`、`DRIFT` 各自标明，不冒充 Ready。
- 列表 DTO 没有 loadReport。汇总「Loaded/Ready」固定为「未记录」，不把 `session.status=READY` 计成已装载。详情上 Ready 计数只在本会话投影为 loaded 时为 1，否则为 0。

## 失败态与只读

- `skillLoad.failures` / `degraded` 显示 `code · message`。两者都空时显示「未记录」。
- `resourceId` / `nodeId` 缺失、注册状态不是 `REGISTERED`、`attestationDigest` 缺失时列出原因。
- 非 Loaded 或存在资源缺口时给出「只读排查」说明：刷新只重读治理库，不代节点重装，不提供创建、装载或终止。
- 页面不渲染 lease nonce。空列表、登录态加载、会话列表加载、5xx、403、404 仍是各自的 `EmptyBlock` / `LoadingBlock` / `SessionErrorState`。

## 命令

Node `v24.19.0`（`C:\Program Files\nodejs`）。工作目录 `console/`。

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit -p tsconfig.app.json` | exit 0 |
| `npx tsc --noEmit -p tsconfig.test.json` | exit 0 |
| `npx vitest run src/components/platform/__tests__/session-observability-page.test.tsx src/components/platform/sessionObservabilityApi.test.ts` | 2 files, 22 tests passed（页面与投影 16，既有 API 包装 6） |
| `npm run build` | vite 构建成功（1790 modules，约 4s）。既有 chunk 体积警告，非本卡引入 |

仓库根 `npm run test:ui` 是 governance 隔离浏览器回归（embedded Postgres + Chrome），不是本页单测。本机 Windows 用户名编码下 embedded-postgres initdb 已知失败，本次未启动该全量回归。相关验证是上面的 vitest。不把本次构建或单测写成准入。

## 未覆盖与 B 线后续

- 未对真实后端执行联调 smoke（非 mock）。浏览器 E2E（真实页面）NOT RUN。上面的 `test:ui` 全量回归本次未启动，不改记为通过。
- B 线后续（`docs/ops/p11-ui-b-acceptance-20261215.md` §2/§5，不阻断本次 UI 验收）：真实后端 smoke（交付投影、loadReport/loaded、失败态、租户/资源约束至少各 1 次）；浏览器 E2E；DTO 缺字段一次契约评估（`assignmentId`、`buildArtifactId`、loadReport 外的顶层失败原因、attestation 有效性/健康、深链证据定位）。未补字段前显示「未记录」，不推断、不伪造。条件满足前不转 ACCEPT（UI+联调）；P11 生产闭环另判。

## item 155 — Manifest 原文脱敏 lease.nonce

日期：2026-12-15。基线 `feat/eaagp001-ontology-skill` @ `1143392562c7f5260061d5fcb5735713caf269f9`（PR #118）。分支 `damutour0-spec/p11-ui-b-manifest-nonce`。PR：https://github.com/damutour0-spec/deepseek-harness/pull/122（未合并）。

P11-139 联调预检：`SessionObservabilityPage` 展开 Manifest 原文时直接序列化 `manifest.manifest`，DTO 若带 `lease.nonce` 会回显装载密钥。UI-A 已在渲染前用 `redactManifestNonce` 替换。本条只补会话可观测性页，不改后端、契约或其它页面。

改动文件：

- `console/src/components/platform/SessionObservabilityPage.tsx`
- `console/src/components/platform/__tests__/session-observability-page.test.tsx`

未改 `DeliverySessionPages.tsx` / `PlatformPage.tsx` / `App.tsx`，未改 `types/sessionObservability.ts`（`manifest` 已是 `Record<string, unknown>`），未改 CSS，未改 governance，未接触生产。本记录不是准入结论。

渲染 `.json-view.obs-manifest` 前深度脱敏，返回新对象，不改 DTO：

- `nonce`（含 `lease.nonce`、嵌套条目 `nonce`，大小写不敏感）走 UI-A 的 `redactManifestNonce`，非空值换成「已下发（控制台不回显）」；`null` / 空串保持原样。
- `leaseNonce` 按同一文案替换。
- `nonceHash`、`leaseId`、`audience`、`roleId` 等其它字段照常显示。
- DTO 没有这些键时不补占位文案。

### 命令

Node `v24.19.0`（`C:\Program Files\nodejs`）。工作目录 `console/`。先 `npm ci`（587 packages，patch-package 应用 esbuild@0.27.2）。

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit -p tsconfig.app.json` | exit 0 |
| `npx tsc --noEmit -p tsconfig.test.json` | exit 0 |
| `npx tsc --noEmit` | exit 0 |
| `npx vitest run src/components/platform/__tests__/session-observability-page.test.tsx src/components/platform/sessionObservabilityApi.test.ts` | 2 files, 26 tests passed（页面与投影 20，既有 API 包装 6） |
| `npm run build` | vite 构建成功（1791 modules，约 4.25s）。既有 chunk 体积警告，非本条引入 |

仓库根 `npm run test:ui` 未启动。浏览器 E2E 未跑。不把本次单测或构建写成准入。L1 需独立 QA，本分支不合并。
