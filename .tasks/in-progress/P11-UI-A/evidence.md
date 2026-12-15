# P11 UI 改造 A — 交付/会话页接入与 P11 交付链/投影（console）证据

| 项 | 内容 |
|---|---|
| 任务卡 | P11 UI 改造 A — 交付/会话页接入与 P11 交付链/投影（console） |
| 依据 | `docs/planning/EAAGP-PHASE2-业务与UI草案-v0.1.md` P11、§2.3 加载失败、§3.5 交付投影（Published/Assigned/Loaded）、§1.3 HF-06/HF-08 |
| Requirement ID | P11（交付/会话）、HF-06（使用权交付）、HF-08（运行证据） |
| 状态 | 开发自测完成；独立 QA 尚未执行；PR 未合并（不合并） |
| 基线 | `origin/feat/eaagp001-ontology-skill` @ `f8cd041`（fetch 后） |
| 分支 | `damutour0-spec/p11-ui-a-delivery-sessions` |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/115 （未合并） |
| 日期 | 2026-12-15 |
| 环境 | Windows lab；Node v24.19.0；npm 11.17.0；console 依赖由 `console/package-lock.json` 的 `npm ci` 安装 |
| 证据性质 | 前端单元/组件测试、构建与静态检查；**不是生产验收**；不称准入 |

## 1. 改动范围（只 console 前端）

| 文件 | 改动 |
|---|---|
| `console/src/components/platform/DeliverySessionPages.tsx` | `DeliverySessionsPage`：交付投影、失败原因、Grant 边界提示、交付链只读证据/跳转、状态处理补齐；不提供创建/装载/终止/写操作 |
| `console/src/components/platform/PlatformPage.tsx` | 新增 `delivery-sessions` → `DeliverySessionsPage`，传入 `onNavigate`；保留 `sessions` → `SessionObservabilityPage` 不变 |
| `console/src/App.tsx` | 运行中心导航新增 `delivery-sessions`（label「交付会话」）；保留 `sessions`「会话可观测性」入口 |
| `console/src/types/platform.ts` | `PlatformView` 新增 `'delivery-sessions'` |
| `console/src/components/platform/market-utils.ts` | 新增纯函数：`sessionDeliveryProjection`、`sessionFailureReason`、`formatFailureReason`、`sessionDeliveryEvidence` |
| `console/src/components/platform/__tests__/delivery-sessions.test.tsx` | 新增 17 个 vitest + @testing-library/react 用例（投影文案/徽标区分、失败原因有/无、Grant 提示与只读、证据引用/缺口、空/加载/403/404、导航接入） |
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
- 交付链只读证据：展示 `assignmentId`、`resourceId`、`grantId`、`releaseId`、`releaseManifestId`、`buildArtifactId`；有 `onNavigate` 时渲染「查看 Grant/Release/BuildArtifact/DSHResource/Assignment（只读）」按钮，否则仅显示只读 ID/引用并注释当前无跳转。
- 状态：资源加载中 / 无资源 / 未选资源 / 会话加载中 / 空 / 错误（含 403/404 与 API code/message）分别使用 `LoadingBlock` / `EmptyBlock` / `ErrorBlock`。

## 3. 验收命令与实际结果

工作目录如注明；Windows 沙箱内 vite/esbuild/vitest/eslint 子进程需提升权限运行。

| 命令 | 结果 | 原始输出 |
|---|---|---|
| `console`: `npx tsc --noEmit` | **PASS**（exit 0，无诊断） | `runs/tsc-noemit.out.txt` |
| `console`: `npx tsc --noEmit -p tsconfig.test.json` | **PASS**（exit 0，无诊断） | `runs/tsc-noemit-test.out.txt` |
| `console`: `npx vitest run src/components/platform/__tests__/delivery-sessions.test.tsx` | **PASS**（17 tests / 17 passed） | `runs/vitest-delivery.out.txt` |
| `console`: `npx vitest run`（全部 console 测试） | **PASS**（24 files / 266 tests passed） | `runs/vitest-all.out.txt` |
| `console`: `npm run build`（`tsc -b` + `vite build`） | **PASS**（exit 0；仅既有 chunk >500 kB 提示） | `runs/console-build.out.txt` |
| `console`: `npm run lint` | **PASS**（exit 0；0 errors，11 个既有 warning，均在未改文件） | `runs/console-lint.out.txt` |
| 根目录：`npm run test:ui` | **环境受阻（FAILED）**：`governance` 隔离 PostgreSQL `initdb` 在本机中文路径/GBK 用户名下报 `invalid byte sequence for encoding "UTF8": 0xc1 0xf5`，尚未进入浏览器阶段；与本次改动无关 | `runs/root-test-ui.out.txt` |

`test:ui` 补充说明：

- 为绕过中文路径，使用 ASCII 盘符 `subst Z:` 重试：PostgreSQL/迁移/governance/fixture 四步通过，但第 5 步 `console/scripts/validate-ui.mjs` 在映射盘下 Vite dev 页面报 `SyntaxError: missing ) after argument list`（同一脚本在原生 C: 路径可运行）；因此未取得完整 `test:ui` 通过结果，标记 **NOT PASSED（环境）**。
- 原生 C: 路径直接运行 `node console/scripts/validate-ui.mjs`（无 governance 后端）：24/24 浏览器检查通过，但退出码非 0（无后端时 API 500 计入 `runtimeErrors`），仅作环境对比，不当作 `test:ui` 通过。
- 既有 `validate-ui.mjs` 的视图清单未包含新增 `delivery-sessions`；该页的导航与渲染由本单 vitest（jsdom）覆盖：`PlatformPage view="delivery-sessions"` 渲染与 App 运行中心同时存在「交付会话」「会话可观测性」入口并点击跳转。

未覆盖 / 保留项：

- 未对真实后端执行交付会话 API 联调（本单不改后端；页面按既有 `/api/v1/market/dsh/resources`、`/api/v1/market/sessions`、`…/manifest` 契约消费；当前后端 Manifest/列表 DTO 未返回失败原因与 assignmentId，前端按「未记录」显示，返回时自动展示）。
- 未覆盖真实浏览器中的 `test:ui`（环境受阻，原因见上）。
- 未合并 PR，待独立 QA / L1 验收。

## 4. 回滚方式

仅 console 前端 5 个改动文件（加测试与证据）：
`DeliverySessionPages.tsx`、`PlatformPage.tsx`、`App.tsx`、`types/platform.ts`、`market-utils.ts`、`__tests__/delivery-sessions.test.tsx`。
回滚本分支提交即可；不改数据库/后端/API，无迁移与运行时数据变更。
