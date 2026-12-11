# EAAGP-101 独立 QA 报告（TC-D3-QA-03：六个 Studio + Demo 阻塞项复验）

- 角色：QA Agent（独立复验；只读，未修改任何被验代码、Migration、Task Order）
- 依据：`.tasks/approved/EAAGP-101-STUDIO-IMPL/task-order.md`；`.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md` §3 TC-D3-QA-03（:174-179）；`.tasks/review/EAAGP-001/demo-script-test-report.md`（E1 :24、F1 :56、B1 :72）；报告格式参照 `.tasks/review/EAAGP-004-v2/qa/final-acceptance.md`
- 时间：2026-11-13 15:17–15:44（Asia/Shanghai，UTC+8）
- 运行环境：Windows（DESKTOP-FM5A8SQ）；node `C:\Program Files\nodejs\node.exe` **v24.19.0**（每条命令执行前把 `C:\Program Files\nodejs` 前置到 PATH）
- 代码基线：`feat/eaagp001-ontology-skill` @ `d036658ece15ed2d89fda11900c4d40ba1b9a189`；开工时 `git status --short` 76 条（34 M / 42 ??），**0 staged**
- 证据目录：`.tmp/qa-d3-2026-11-13/`（被 `.gitignore:14 .tmp/` 忽略）；本报告引用的日志均在该目录
- 未 commit、未 push、未 checkout/stash/reset；本报告为新建文件

> 只记录实际执行、实际复现的结果；未执行项标 `NOT RUN`。未伪造通过。

---

## 1. 总体结论

**FAIL —— 审核发现的 3 个 Demo 阻塞缺陷（E1／F1／B1）全部仍在，EAAGP-101 不能进入 Human Demo 验收。** 代码级回归（tsc、console 构建／lint／单测、node-agent）没有发现 EAAGP-101 引入的退化。

| # | 验收项 | 判定 | 结论 |
|---|---|---|---|
| 1 | E1 seed 脚本 `scripts/seed-demo-data.mjs` | **FAIL（仍在）** | 文件不存在，Demo 脚本仍引用它 |
| 2 | F1 Connector／Schema Studio 侧边栏入口 | **FAIL（仍在）** | `App.tsx` `navGroups` 没有这两个视图；路由 `case` 已存在但从侧边栏进不去 |
| 3 | B1 Knowledge 文档列表路由 `GET /api/v1/knowledge-studio/drafts/:draftId/documents` | **FAIL（仍在）** | 后端没有该路由，实测 HTTP 404 |
| 4 | 六 Studio 后端注册与 Migration | PASS | 6 个 `register*Studio` 已接入 `index.ts`，`migration-v31-studio-backends.sql` 已登记 |
| 5 | 6 Studio API 黄金路径（44 断言） | **43 PASS / 1 FAIL** | 复现原报告；唯一 FAIL 为 B1。另：断言偏宽，见 §3.5 |
| 6 | 前端单测（T0-2 共享组件） | PASS | vitest 7 文件 **56/56** |
| 7 | console `tsc`／`vite build`／`eslint` | PASS | tsc 0 错；build 成功；lint **0 error / 11 warning** |
| 8 | Demo 脚本诚信项 D1～D5、E2 | **未修（条件项）** | `demo-script.md` 自 11-09 起未改，虚构成功与数值仍在 |
| 9 | 回归：governance tsc | PASS | exit 0，无输出（基线 0） |
| 10 | 回归：governance 全量测试 | **PASS（有说明）** | 首轮 **124/124**（21 个测试文件）；基线 118 的文件集已变化，见 §2 |
| 11 | 回归：node-agent 全量测试 | PASS | **51/51**（基线 51/51） |

**阻断项（须修复后由 QA 复验，对应 TC-D3-AST-02）：** E1、F1、B1，证据见 §3.1～§3.3。
**非阻断但须在 Human 验收前处理：** D1～D5／E2 Demo 脚本修订（§3.6）；任务单台账漂移（§3.7）。

---

## 2. 必做命令（项目 node 实跑）

| # | 命令（实际执行，工作目录） | 结果 | 证据 |
|---|---|---|---|
| 1 | `governance`: `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0，无输出**（15:17；15:34 复跑仍 exit 0） | `tsc-noemit.log`、`tsc-noemit-rerun.log` |
| 2 | `governance`: `node --import tsx --test test/*.test.mjs` | **tests 124 / pass 124 / fail 0 / skipped 0**，exit 0，70.5 s（15:17–15:19，21 个测试文件） | `governance-full-tests.log` |
| 3 | `node-agent`: `node --test test/*.test.mjs` | **tests 51 / pass 51 / fail 0**，exit 0，1.8 s | `node-agent-full-tests.log` |
| 4 | `governance`: `node --import tsx --test test/studio-validation.test.mjs`（EAAGP-101 相关） | **4/4** | `gov-studio-validation.log` |
| 5 | `console`: `node node_modules/vitest/vitest.mjs run` | **Test Files 7 passed，Tests 56 passed** | `console-vitest.log` |
| 6 | `console`: `node node_modules/typescript/bin/tsc -p tsconfig.app.json --noEmit` | exit 0，无输出 | `console-tsc.log` |
| 7 | `console`: `node node_modules/vite/bin/vite.js build --outDir .tmp/qa-d3-2026-11-13/console-dist` | exit 0（仅 chunk > 500 kB 警告）；产物输出到 `.tmp`，未写 `console/dist` | `console-vite-build.log` |
| 8 | `console`: `node node_modules/eslint/bin/eslint.js .` | exit 0，**0 errors / 11 warnings**（均为 `react-hooks/exhaustive-deps`，如 `studios/tool/ToolStudio.tsx:34,38`） | `console-lint.log` |
| 9 | 黄金路径探针 `.tmp/qa-d3-2026-11-13/probe-golden-path.mjs`：临时嵌入式 PG(:5543，`governance/.pgdata-qa-d3-<pid>`，非持久) + 全量 30 个 Migration + 当前源码 governance(:3091，AUTH_DISABLED) + `governance/scripts/demo-walkthrough-test.mjs` | **PASS=43 FAIL=1 SKIP=0**；FAIL = `[Knowledge] list documents (drafts/:id/documents) HTTP 404` | `golden-path-walkthrough.log` |

**关于 118 → 124 的说明：**
- 基线 118/118 取自 `b65b784`（`final-acceptance.md:28`）。当前 HEAD `d036658` 工作树多了未跟踪测试文件：`sec-resource-revocation.test.mjs` 7、`skill-manifest.test.mjs` 16、`skill-manifest-pg.test.mjs` 2（单独实跑均全绿，见 `gov-*.log`）；`automation-dispatch.test.mjs`（已修改）单独跑 **24/24**。
- **QA 期间其他会话在同一工作树持续写入**（15:17 开工时 76 条 status；15:31 已 101 条，新增 `governance/src/fleet-v1.ts`、`task-run-review.ts` 改动，以及 `migration-v31-automation-dispatch-tenant-key.sql`、`run-tenant-termination.test.mjs`、`market-listing.test.mjs`、`governance/src/market/` 等）。因此：
  - 15:21–15:23 只跑 18 个已跟踪测试文件：**86/99，13 fail 全部在 `automation-dispatch.test.mjs`**（`there is no unique or exclusion constraint matching the ON CONFLICT specification`）。该测试文件 15:22:36 正被改写；15:24 单独复跑 **24/24**。判为并发改动导致，不归 EAAGP-101。
  - 15:35–15:40 全量复跑（此时 23 个测试文件）：**133/140，7 fail 全部在 `sec-resource-revocation.test.mjs`**，根因 `FATAL: could not create any TCP/IP sockets ... another postmaster already running on port 55452`（端口被并行进程占用）。15:42 单独复跑 **7/7**。判为环境端口冲突，不归 EAAGP-101。
- 结论：在 QA 开工时的快照上，governance 全量 **124/124、0 fail**；EAAGP-101 范围内文件（6 个 `*-studio.ts`、`App.tsx`、`PlatformPage.tsx`、`components/studios/**`）QA 期间无变化（`git diff --stat` 为空，只有 `governance/src/skill-studio.ts` 开工前就有 +126 行未提交改动，归属未核实，见 §3.7）。

**测试对工作区的影响：** 测试与探针只在 git 忽略路径下产生文件（`governance/.pgdata-test-*`、`governance/.pgdata-qa-d3-*`，被 `.gitignore:15 **/.pgdata*/` 忽略；`console/node_modules/.tmp/*.tsbuildinfo`；`.tmp/qa-d3-2026-11-13/**`）。tracked 文件零改动；status 中新增的条目全部来自其他会话（见上）。`.pgdata-test-auto-dispatch-1560`（15:23）是被中断的 automation-dispatch 运行留下的忽略目录，未删除。

---

## 3. 逐项验收

### 3.1 E1 seed 脚本 —— **仍在（FAIL）**

- `demo-script.md:29`：仍是 `node scripts/seed-demo-data.mjs`。
- 仓库根 `scripts/` 只有 `regression.mjs`；`governance/scripts/` 共 26 个脚本，没有 `seed*`。
- `git ls-files | Select-String seed` → **空**；`Get-ChildItem -Recurse -Filter seed*`（排除 node_modules/.tmp/.git）→ **空**。
- 处置建议（沿用原报告 :27）：新增 seed 脚本，或把 Demo §0.2 改成现场用「新建草稿」创建资产。

### 3.2 F1 Connector／Schema Studio 侧边栏不可达 —— **仍在（FAIL）**

- 侧边栏导航配置 `console/src/App.tsx:15-19`（`assets` 组）只有：`connectors`（资产目录与版本）、`tool-studio`、`skill-studio`、`ontology-studio`、`modeling-studio`。**没有** `connector-studio`、`schema-studio`。
- 路由表 `console/src/components/platform/PlatformPage.tsx:25-26` 已有 `case 'connector-studio'`／`case 'schema-studio'`；类型 `console/src/types/platform.ts:4-5` 已声明。
- 全量搜索 `connector-studio|schema-studio`（console/src）只出现在 `PlatformPage.tsx:25-26`、`types/platform.ts:4-5` 以及两个页面自身（`ConnectorStudioPage.tsx:53`、`SchemaStudioPage.tsx:65`、`studios/connector/ConnectorStudio.tsx:42`、`studios/schema/SchemaStudio.tsx:47`、`studios/schema/schemaApi.ts:15,25`），**没有任何导航或 `onNavigate` 入口**。
- 侧边栏由 `App.tsx:45`（`navGroups.find(...)`）和 `App.tsx:71` 渲染，只认 `navGroups`，所以这两个 Studio 从 UI 进不去。浏览器实测 `NOT RUN`（本次只做静态核查）。

### 3.3 B1 Knowledge 文档列表路由缺失 —— **仍在（FAIL）**

- 前端：`console/src/components/studios/knowledge/knowledgeApi.ts:16-17` `getDocuments` 调 `GET ${base(draftId)}/documents`，`base` 为 `/api/v1/knowledge-studio/drafts/:draftId`（`:13`）。
- 后端 `governance/src/knowledge-studio.ts` 22 个路由里，`documents` 相关只有：`GET /documents/:documentId/chunks`（:607）、`GET /documents/:documentId/preview`（:619）、`DELETE /drafts/:draftId/documents/:documentId`（:630）、`POST /drafts/:draftId/documents/:documentId/reparse`（:647）；`governance/src/domain-studios.ts:147` `POST /api/v1/knowledge-studio/documents`、`:157` `GET /api/v1/knowledge-studio/documents/:id`。**没有** draft 维度的列表 GET。
- 运行时：黄金路径探针 `[Knowledge] list documents (drafts/:id/documents) → HTTP 404`（`golden-path-walkthrough.log`）。

### 3.4 后端、Migration 与前端接入 —— PASS（附台账说明）

- 注册：`governance/src/index.ts:33-38` import，`:129-134` 调用 `registerConnectorStudio`…`registerKnowledgeStudio`。
- Migration：`governance/db/migrations.mjs:25` `'migration-v31-studio-backends.sql'`；探针按 `migrations.mjs` 顺序在空库上应用 30 个文件，无报错。
- 前端路由：`PlatformPage.tsx:25-30` 六个 `case` 齐全（Ontology／Skill 指向 `platform/OntologyWorkspace`／`SkillWorkspace`，与任务单 §3 说明一致）。
- 端点数：各文件 `app.<method>(` 注册数为 connector 16、schema 9、ontology 18、tool 22、skill 23、knowledge 22（共 110），任务单 §5 写「约 71 个」（Connector 11、Schema 8、Ontology 11、Tool 12、Skill 14、Knowledge 15）。计数口径可能不同，属台账漂移（P3），不影响判定。

### 3.5 黄金路径 44 断言 —— 43/44（断言强度说明）

- 复现结果与 `demo-script-test-report.md:15,142` 一致：**43 PASS / 1 FAIL（B1）**。
- **断言偏宽（P2，建议 TC-D3-AST-02 一并修脚本）：** `demo-walkthrough-test.mjs:27-31` 的 `expect` 把允许列表内的 4xx 也算 PASS。本次有 4 步是靠受控 4xx 记为 PASS 的，对应业务并没有走通：
  - `Schema import-from-connector → 400`（:71，允许 `[200,400,404,422,502]`）；
  - `Ontology create object-type → 422`：fixture `name: '工单'` 不符合 `ontology-studio.ts:53` 的 PascalCase 校验，导致 `add property`、`create relation`（:86、:89）**静默跳过、不计入 44**；
  - `Knowledge upload-document → 400`：fixture 内容不足 20 字符（`knowledge-studio.ts:63-64` `CONTENT_TOO_SHORT`）；
  - `Knowledge search → 400`：缺 `snapshotId`（`knowledge-studio.ts:477-478`）。
- 这些是测试夹具问题，不是产品缺陷；但「43/44」不能等同于「六个 Studio 创建流程已端到端走通」。

### 3.6 Demo 脚本诚信项（D1～D5、E2）—— 未修（条件项）

`.tasks/review/EAAGP-001/demo-script.md` 最后修改 2026-11-09 14:26（最后提交 `ac9c64f`），以下内容仍在：
- E2：`:21-22` 仍是 `npm run dev` 启动（实际为 Docker Compose 栈）。
- D1：`:54`「连接成功，显示延迟 `45ms`」；D2：`:241`「连接成功，延迟 `48ms`」；D3：`:67`「列出 3 个表的字段信息」；D4：`:138-139`「约 2 秒…8 个字段」；D5：`:338`「分块统计：42 个块」。
- E3（运行中的 Docker 镜像是旧版）：`NOT RUN`（本次未检查 Docker 栈）。

### 3.7 台账与范围观察（不影响判定）

- 孤儿／死代码仍在：`console/src/components/studios/ontology/OntologyStudio.tsx`、`studios/skill/SkillStudio.tsx` 只被各自 `index.ts:1` 导出，`studios/ontology`、`studios/skill` 全仓 0 引用；`platform/AuthoringStudios.tsx`、`platform/KnowledgeStudio.tsx` 0 引用（任务单 §3 末尾已提示「集成验收时需确认去留」）。
- `governance/src/skill-studio.ts` 有 +126 行未提交改动（开工前已存在），不在 EAAGP-101 已提交范围内。本次回归已包含它，未单独判定归属，建议 Manager 确认（疑似 T4-ASSET skill-manifest）。
- 任务单 `task-order.md:9` 仍写「独立 QA 与 Human 验收未完成」，§8 无 QA 行；本报告不代改（Manager 职权，TC-D3-MGR-01）。

---

## 4. NOT RUN

- 浏览器实测（侧边栏点击、Knowledge 文档 Tab 控制台 404）—— F1／B1 以静态核查和 API 404 为证。
- Docker Compose 栈与镜像版本（E3）。
- 真实 LLM Provider、真实 MySQL／外部连接器、pgvector 语义检索（任务单 §6 已知未覆盖）。
- `npm run test:ui`、`npm test`（根 `scripts/regression.mjs`）全量回归。
- Human 业务验收。

## 5. 复验条件（转 TC-D3-AST-02）

1. B1：新增 `GET /api/v1/knowledge-studio/drafts/:draftId/documents`，返回 `{ items, total }`。
2. F1：在 `App.tsx` `navGroups` 的 `assets` 组补 `connector-studio`、`schema-studio`（`App.tsx` 属 Manager 唯一集成文件，任务单 §2.3）。
3. E1：新增 seed 脚本，或修订 Demo §0.2。
4. D1～D5／E2：修订 Demo 脚本，去掉虚构成功与数值。
5. 建议同时把 `demo-walkthrough-test.mjs` 的夹具改成合法 payload（PascalCase、≥20 字符、先建快照再检索），把受控 4xx 和业务成功分开计数。
6. 复验标准：黄金路径 44/44 且关键创建步骤返回 2xx；Connector／Schema 能从侧边栏进入（浏览器实测）。
