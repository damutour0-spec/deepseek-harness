# P11-140/153（并入 140）A/C UI 消费 attestation health 字段 — 证据

| 项 | 内容 |
|---|---|
| 任务 | P11-145/153（并入 140）A/C UI 消费 attestation health 字段 + 测试/证据 |
| 依据契约 | `docs/contracts/p11-140-153-attestation-health.md`（B 线 PR #145 已合入；DTO additive） |
| B 线证据 | `docs/ops/p11-140-attestation-health-evidence-20261223.md` |
| 基线 | 主线最新 `feat/eaagp001-ontology-skill` @ `af8459b`（PR #147 merge；开工时 fetch 核对） |
| 分支 | `feat/p11-140-153-ui-attestation-health-20261223`（从 `af8459b` 新建；不 force、不推主线） |
| 范围 | 仅 `console/**`（UI-A/UI-B + TS 类型 + 测试）+ `.tasks/in-progress/P11-140-153/` 证据 + `docs/ops/p11-ui-dto-consumption-20261215.md` 消费清单更新 |
| 未改 | `governance/**`、`node-agent/**`、迁移、错误码、契约语义、运行时配置、生产环境（未部署/未碰生产） |
| 状态 | **IMPLEMENTED / 本地组件测试与类型检查完成，待 PR 复核与独立 QA**；真实浏览器 lab E2E 为 **NOT RUN**（见 §5） |

## 1. 改动文件

| 文件 | 变更 |
|---|---|
| `console/src/types/attestationHealth.ts` | 新增共享映射：item-153 `state` 枚举 → 文案/tone、`valid`/`expiresAt` 服务端如实展示、`missing[]` 的 `node.attestation`/`ATTESTATION_NOT_RECORDED` 强制未记录、旧 DTO 缺字段回退未记录；不读 digest/expiresAt 推断有效 |
| `console/src/components/platform/AttestationHealthBadge.tsx` | 新增健康徽标（文案 + `data-attestation-state`/`data-attestation-tone`，便于静态/DOM 断言） |
| `console/src/types/sessionObservability.ts` | `SessionListNode`/`SessionNode` 增加可选 `attestation?: AttestationHealth \| null`（旧 DTO 兼容）；`MISSING_REASON_LABELS` 增 `ATTESTATION_NOT_RECORDED`；`resourceAvailabilityGaps` 增健康 gap（EXPIRED/REVOKED/UNKNOWN/未记录），保留既有 digest gap |
| `console/src/components/platform/SessionObservabilityPage.tsx` | **UI-B**：列表新增 Attestation 列；详情 §5 新增 `attestation.state`/`expiresAt`/`valid` 字段；保留 `attestationDigest` 与 `registrationStatus`；`missing[]` 标记时按未记录；提示 SUSPENDED 不等同 REVOKED |
| `console/src/components/platform/DeliverySessionPages.tsx` | **UI-A**：E-02 `session.resource` 快照新增 `attestation.state`/`expiresAt`/`valid` 字段；保留既有扁平 `attestationState`/`attestationExpiresAt`/`attestationDigest`；旧响应无嵌套 `attestation` 时新字段按未记录、既有扁平字段继续回退展示 |
| `console/src/components/platform/__tests__/attestation-health.test.ts` | 新增纯函数单测（10 例）：五值枚举 + null、字段缺失、missing reason 强制未记录、valid/expiresAt 不推算、非法/未知 state fail-closed |
| `console/src/components/platform/__tests__/session-observability-page.test.tsx` | 新增 UI-B 测试：列表/详情全状态、digest 非空但 EXPIRED 不绿、旧 DTO/null/missing reason、SUSPENDED 不映射 REVOKED、gap 映射；既有 20 例保留 |
| `console/src/components/platform/__tests__/delivery-sessions.test.tsx` | 新增 UI-A 测试：session.resource.attestation 全状态 + null、digest 非空但 EXPIRED 不绿、旧响应回退既有展示、SUSPENDED 不映射 REVOKED；既有 21 例保留 |
| `docs/ops/p11-ui-dto-consumption-20261215.md` | 顶部补充 2026-12-23 UI 消费更新指向本证据（历史评估保留） |

## 2. 契约字段 → UI 字段/文案映射

契约：`attestation = { state, expiresAt, valid }`（item-153 枚举；`expiresAt` UTC ISO/`null`；`valid` 服务端 bool）。

| 契约字段/值 | UI-A 字段（`DeliverySessionPages.tsx`） | UI-B 字段（`SessionObservabilityPage.tsx`） | 展示文案 | tone |
|---|---|---|---|---|
| `state=VALID` | `session.resource.attestation.state` | 详情 `attestation.state`；列表 Attestation 列 | 有效（附原值 `VALID`） | `success` |
| `state=EXPIRING` | 同上 | 同上 | 即将过期（仍有效）（附 `EXPIRING`） | `warning` |
| `state=EXPIRED` | 同上 | 同上 | 已过期（附 `EXPIRED`） | `danger` |
| `state=UNKNOWN` | 同上 | 同上 | 未知（不显示有效）（附 `UNKNOWN`） | `warning` |
| `state=REVOKED` | 同上 | 同上 | 已吊销/安全失效（附 `REVOKED`） | `danger` |
| `state=null` | 同上 | 同上 | 未记录 | `neutral` |
| `attestation` 字段缺失（旧 DTO/旧环境） | 同上 | 同上 | 未记录（旧响应同时在 UI-A 回退既有扁平字段展示） | `neutral` |
| `expiresAt` | `session.resource.attestation.expiresAt` | 详情 `attestation.expiresAt` | 原样展示 UTC ISO 字符串；`null`/缺失 → 未记录（仅展示） | 不据其判有效 |
| `valid` | `session.resource.attestation.valid` | 详情 `attestation.valid` | 原样展示服务端 `true`/`false`；缺失 → 未记录 | 不自行推算 |
| `node.attestationDigest` / `session.resource.attestationDigest`（既有） | 保留原字段与原测试 | 保留原字段与原测试 | 既有 `shortDigest` 展示 | 非空不代表有效 |
| `registrationStatus`（既有） | 保留 `session.resource.registrationStatus` | 保留 `registrationStatus` | 原样展示（`SUSPENDED` 显示 SUSPENDED，不映射 REVOKED） | 独立于 attestation |

### 2.1 不推断与缺字段回退

- 新增映射只读取 `attestation.state`/`expiresAt`/`valid` 三个服务端字段；**不读取 digest 或 expiresAt 推导有效**。`valid` 展示服务端布尔（`true`/`false`），字段缺失时显示「未记录」。
- digest 非空但 `state=EXPIRED/REVOKED/UNKNOWN`：显示对应失效文案与 `danger`/`warning` tone，不出现 success 绿色（UI-A/UI-B 组件测试 + 纯函数测试覆盖）。
- `state=null`、`attestation` 字段缺失（旧 DTO）、或 `missing[]` 含 `{field:'node.attestation', reason:'ATTESTATION_NOT_RECORDED'}` → 显示「未记录」，tone `neutral`；即使对象里带 `VALID` 也被 `missing` reason 强制降为未记录。
- 旧 DTO 兼容：
  - UI-B 旧 `node` 无 `attestation` 字段：`attestation.state/expiresAt/valid` 显示未记录，既有 `attestationDigest` 仍展示；既有测试夹具无需修改即可通过。
  - UI-A 旧 E-02 响应 `session.resource` 无嵌套 `attestation`：新字段显示未记录；既有扁平 `attestationState/attestationExpiresAt/attestationDigest` 继续展示（既有断言保留）。
- `SUSPENDED`：`registrationStatus=SUSPENDED` 单独字段展示，attestation 状态仍按服务端 `attestation.state` 展示（VALID 仍为有效证明，null 为未记录），不映射为 REVOKED；`resourceAvailabilityGaps` 仍以 `NODE_NOT_REGISTERED` 表达暂停，不产生 `ATTESTATION_REVOKED`。
- UI-B `resourceAvailabilityGaps` 新增健康 gap：`ATTESTATION_EXPIRED`/`ATTESTATION_REVOKED`/`ATTESTATION_UNKNOWN`；未记录时 `ATTESTATION_NOT_RECORDED`（与既有 digest 缺失去重，不改变既有用例的 4 项顺序与内容）。

## 3. 实际执行的测试与结果

工作环境：Windows；Node v24.19.0；npm 11.17.0；`console/node_modules` 指向同 `package-lock.json` 的既有依赖目录（链接本身被 `.gitignore` 忽略，不提交）。由于沙箱禁止 Node/Vite/esbuild 子进程 `spawn`，测试/构建/校验命令以授权方式在 `console` 目录执行。

| 命令（`console` 目录） | 结果 | 原始输出/证据 |
|---|---|---|
| `node node_modules/vitest/vitest.mjs run src/components/platform/__tests__/attestation-health.test.ts src/components/platform/__tests__/session-observability-page.test.tsx src/components/platform/__tests__/delivery-sessions.test.tsx` | **PASS**：3 files / **61 tests passed**（新纯函数 10 + UI-B 26 + UI-A 25） | `runs/targeted-vitest.out.txt` |
| `node node_modules/typescript/bin/tsc --noEmit` | **PASS**（exit 0，无诊断） | `runs/tsc-noemit.out.txt` |
| `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.test.json` | **PASS**（exit 0，无诊断） | `runs/tsc-noemit-test.out.txt` |
| `node node_modules/vitest/vitest.mjs run`（全部 console 测试） | **PASS**：26 files / **311 tests passed** | `runs/vitest-all.out.txt` |
| `node node_modules/eslint/bin/eslint.js .` | **PASS**（exit 0；0 errors，11 个既有 warning，均在未改文件） | `runs/console-lint.out.txt` |
| `node scripts/build.mjs` | **PASS**（exit 0；vite 构建成功，仅既有 chunk >500 kB 提示） | `runs/console-build.out.txt` |
| `node scripts/validate-ui.mjs`（原路径 C:，无 governance 后端） | **检查项 25/25 PASS、21/21 正式视图覆盖（含 `delivery-sessions`）**；脚本 exit 1 仅因无后端时 2 条 API 404 记入 `runtimeErrors`（非检查失败） | `runs/validate-ui.out.txt`、`runs/validate-ui-result.json`、`screenshots/delivery-sessions-validate-ui.png` |
| `git diff --check` | **PASS**（无空白错误） | 见交付说明/终端记录 |

UI 测试覆盖矩阵：

| 场景 | 覆盖 |
|---|---|
| VALID / EXPIRING / EXPIRED / UNKNOWN / REVOKED / `null` 全枚举 | 纯函数 10 例 + UI-B 详情循环 5 值 + 列表/详情 null + UI-A 详情循环 5 值 + null |
| digest 非空但 `state=EXPIRED` 不显示有效/绿色 | UI-B 详情 + UI-A 详情（断言 danger tone、无 success class、`valid=false`、digest 仍展示） |
| 字段缺失回退「未记录」（旧环境/旧 DTO） | 纯函数 + UI-B 详情/列表（旧 node 无 attestation）+ UI-A 旧响应（无嵌套 attestation 时既有扁平字段仍展示） |
| `missing[]` 含 `node.attestation` / `ATTESTATION_NOT_RECORDED` 按未记录 | 纯函数 + UI-B gap + UI-B 列表/详情强制未记录 |
| `SUSPENDED` 不映射 REVOKED | UI-B 详情（VALID 与 null 两种，含 `NODE_NOT_REGISTERED`/无 `ATTESTATION_REVOKED`）+ UI-A 详情 |
| 旧 DTO 兼容 / 既有断言保留 | 既有 20（UI-B）+ 21（UI-A）+ 已存测试全部通过，未删除/弱化既有断言 |
| 既有 attestationDigest / registrationStatus 保留 | UI-B 详情循环断言、UI-A 详情循环与旧响应断言 |

## 4. 静态/渲染证据

- 浏览器静态截图：`screenshots/delivery-sessions-validate-ui.png`（`validate-ui.mjs` 无头 Chrome 渲染「运行中心 → 交付会话」；因无 governance 后端显示真实 API 404 空状态，不作为数据渲染证据）。
- DOM 级本地 mock 渲染证据：`attestation-health.test.ts`、`session-observability-page.test.tsx`、`delivery-sessions.test.tsx` 使用真实响应形状 mock（含旧 DTO 与新增嵌套字段）断言文案/tone/字段/缺字段回退。
- 注：`console/scripts/validate-ui.mjs` 的 21 视图清单当前只含 `delivery-sessions`（不含 `sessions` 会话可观测性）；UI-B 页面由组件测试覆盖。

## 5. 未覆盖 / NOT RUN（如实保留）

| 项 | 状态 |
|---|---|
| 真实浏览器 lab E2E（真实 governance + embedded-postgres/隔离库 + F7 过期夹具 + 登录态，逐状态截图） | **NOT RUN**；本任务仅本地 mock 组件测试 + `validate-ui.mjs` 无后端静态渲染；由另一路 P11-139/lab 证据补齐，或后续在 lab 环境单独执行；**不称生产验收/准入** |
| 真实后端 smoke（新字段真实 HTTP 到 UI） | **NOT RUN**（本任务不启动 governance/数据库；B 线真实 HTTP 证据见 `docs/ops/p11-140-attestation-health-evidence-20261223.md`） |
| 浏览器 E2E 会话可观测性页（`sessions` 视图） | **NOT RUN**（现有 `validate-ui.mjs` 未包含该视图；组件测试覆盖） |
| 根目录 `npm run test:ui` / `npm run test:core` / 全量 `npm test` | **NOT RUN**（本任务仅改 `console/**`，运行了 console 全量 vitest 与构建；全量留给 CI/集成窗口） |
| 生产部署/生产验证/开关变更 | **未做**（不部署、不碰生产） |
| FLT canonical 资源目录显示改造 | **未做/不在范围**：保留既有 canonical `registry.attestation.state` 展示与断言（§4.1 映射仅供消费参考；不改变 FLT DTO） |

## 6. 回滚

纯前端 + 测试/证据/文档改动，无数据库迁移、无后端变更、无生产配置。回滚本 PR 提交即可恢复；已持久化数据不受影响。

## 7. 复现命令

```powershell
cd console
node node_modules/vitest/vitest.mjs run src/components/platform/__tests__/attestation-health.test.ts src/components/platform/__tests__/session-observability-page.test.tsx src/components/platform/__tests__/delivery-sessions.test.tsx
node node_modules/typescript/bin/tsc --noEmit
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.test.json
node node_modules/vitest/vitest.mjs run
node node_modules/eslint/bin/eslint.js .
node scripts/build.mjs
node scripts/validate-ui.mjs
```
