# P11 UI-B 会话可观测性证据

日期：2026-12-15。基线 `feat/eaagp001-ontology-skill` @ `f8cd041`（PR #112）。分支 `damutour0-spec/p11-ui-b-session-observability`。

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
