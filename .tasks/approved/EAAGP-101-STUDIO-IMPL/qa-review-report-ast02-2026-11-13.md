# EAAGP-101 独立复验报告（TC-D3-AST-02：E1 / F1 / B1 修复复验）

- 角色：QA Agent（独立复验；只读，未修改任何被验代码、Migration、Task Order，未 commit / push，未删除备份，未改 `governance/src/skill-studio.ts`）
- 依据：`.tasks/approved/EAAGP-101-STUDIO-IMPL/task-order.md` §5；先前 FAIL 报告 `.tasks/approved/EAAGP-101-STUDIO-IMPL/qa-review-report.md`（E1/F1/B1）；本文件为**新建**，未覆盖旧报告
- 时间：2026-11-13 16:02–16:11（Asia/Shanghai，UTC+8）
- 运行环境：Windows（DESKTOP-FM5A8SQ）；官方 Node `C:\Program Files\nodejs\node.exe` **v24.19.0**（命令执行前把 `C:\Program Files\nodejs` 前置到 PATH）
- 代码基线：`feat/eaagp001-ontology-skill` @ `d036658ece15ed2d89fda11900c4d40ba1b9a189`（全程 HEAD 未变）
- 证据目录：`.tmp/qa-ast02-2026-11-13/`（被 `.gitignore` 忽略）
- 对照备份（只读，仍在）：`console/src/App.tsx.bak-20261113-ast02`、`governance/src/knowledge-studio.ts.bak-20261113-ast02`、`.tasks/review/EAAGP-001/demo-script.md.bak-20261113-ast02`、`governance/scripts/demo-walkthrough-test.mjs.bak-20261113-ast02`

> 只记录实际执行、实际复现的结果。未把 AST 自报当作结论。未把 4xx 记成黄金路径成功。

---

## 1. 总体结论

**有条件 PASS —— 先前 FAIL 的 3 个 Demo 阻塞缺陷（E1／F1／B1）在代码与全量迁移环境中均已解除。** 按 demo-script §0.1 直接使用现有 compose 数据卷，黄金路径仍无法走通，原因是卷内缺少 Studio 表 / 列，而治理镜像未打包 `db/`、不会自动迁移；这不是路由缺失，不能再按 B1 的 404 判定。

| # | 验收项 | 判定 | 结论 |
|---|---|---|---|
| 1 | E1 seed 脚本 + demo-script 1.1 | **已解除** | 仓库根目录新建 `scripts/seed-demo-data.mjs`，与 `demo-script.md:34` 的 `node scripts/seed-demo-data.mjs` 对齐；脚本默认 `BASE_URL=http://localhost:3000`，先探 `healthz`，无真实 MySQL 时 test-connection 记 controlled；demo-script 升到 1.1，§0.1 对齐 compose :3000 与 console :5173，§0.2 保留 seed 引用；旧稿中的虚构数值（45ms/48ms/52ms、约 2 秒、12 个字段、92/100、42 个块、0.92 等）在新稿中已搜不到 |
| 2 | F1 Connector／Schema Studio 侧边栏入口 | **已解除** | `App.tsx:16` 在 `connectors` 后增加 `connector-studio` / `schema-studio`；备份中这两项不存在。路由与组件原本已有：`PlatformPage.tsx:25-26` 挂载 `ConnectorStudioPage` / `SchemaStudioPage`。console 在 :5173 起来后，经 Vite 实取模块确认标签与组件挂载，不是只加了文案 |
| 3 | B1 Knowledge 文档列表路由 | **已解除** | `knowledge-studio.ts:630-642` 新增 `GET /api/v1/knowledge-studio/drafts/:draftId/documents`，返回 `{ items, total }`（备份无此 GET）。`knowledgeApi.ts:16-17` 已指向该路径。全量迁移的源码治理面 :3001 上实测 list 为 HTTP 200 且形体为 `{ items, total }`（空草稿 `{"items":[],"total":0}`；seed 上传后 `total=1`）。compose :3000 上该路由**不再是 404**，而是 HTTP 500 `42P01 relation "knowledge_document_chunks" does not exist`（卷缺表） |
| 4 | 夹具 `demo-walkthrough-test.mjs` | **已按清单修正** | 默认端口 3000；对象类型 PascalCase `WorkOrder` / `Machine`；上传文档正文远大于 20 字；list 断言必须 200 且含 `{items,total}`；先 validate/snapshot，无 snapshotId 则 search 记 SKIP |
| 5 | 静态检查 | **PASS** | `node --check`：seed 退出码 0，walkthrough 退出码 0；`governance` tsc `--noEmit` 退出码 0；`console` tsc `--noEmit` 退出码 0 |
| 6 | 黄金路径（§0.1 compose :3000） | **已实呼，环境失败** | 重建并启动 compose 后 healthz HTTP 200；walkthrough **PASS=21 FAIL=19 SKIP=1**，失败几乎全是缺表/缺列（见 §3） |
| 7 | 黄金路径（源码 + 全量迁移，:3001） | **PASS=46 FAIL=0 SKIP=1**，退出码 0 | 为避开 compose 旧卷，用已有 `dev-demo-test.mjs`（嵌入式 PG :5433，不改 docker 卷）复跑。B1 list HTTP 200。seed 对同一环境 **ok=11 controlled=0 fail=0**，list documents HTTP 200 `total=1` |
| 8 | 范围纪律 | **遵守** | 未改被验代码；未动 `skill-studio.ts`（仍有开工前未提交改动）；未把其他模块未提交改动算进本卡 |

**E1 / F1 / B1：均已解除。** 本卡不再因这三个缺陷判 FAIL。总体为有条件 PASS，条件见 §5。

---

## 2. 静态检查（先于任何占端口步骤）

开工时仓库内仍有 `node --import tsx --test test/*.test.mjs` 全量测试（含 `market-listing.test.mjs`、`run-tenant-termination.test.mjs`）。静态检查与 tsc 在其结束后、启动 API 之前完成。全量父进程 29416 已退出、相关端口空闲后，才启动 Docker / 黄金路径。

| # | 命令 | 结果 |
|---|---|---|
| 1 | `node --check scripts/seed-demo-data.mjs`（仓库根） | 退出码 0 |
| 2 | `node --check governance/scripts/demo-walkthrough-test.mjs` | 退出码 0 |
| 3 | `governance`：`node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | 退出码 0，无输出 |
| 4 | `console`：`node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | 退出码 0，无输出 |

---

## 3. 黄金路径实呼

### 3.1 按 demo-script §0.1 的 compose 栈（治理面 :3000）

开工时 Docker Desktop 服务为 Stopped，:3000 / :5432 未监听。QA 启动了 Docker Desktop（未改 compose、未删数据卷）。已有容器因 `restart: unless-stopped` 自行恢复，其中 `deploy-governance` 镜像是 9 天前的构建。按 §0.1 执行 `docker compose up -d --build`（退出码 0），治理容器被重建。16:07:06（UTC+8）`http://127.0.0.1:3000/healthz` 返回 200 `{"status":"ok",...}`。

随后在 `governance` 目录用默认 `BASE_URL=http://localhost:3000` 跑 `scripts/demo-walkthrough-test.mjs`。

- 结果：**PASS=21  FAIL=19  SKIP=1**，退出码 1
- 日志：`.tmp/qa-ast02-2026-11-13/golden-path-walkthrough.log`
- 典型失败：`relation "ai_task_runs" does not exist`、`schema_import_runs`、`ontology_term_mappings`、`tool_connector_bindings`、`tool_test_fixtures`、`skill_trigger_scenarios`、`knowledge_parser_configs`、`knowledge_acl_rules` 等（`42P01`）；Connector 创建 HTTP 500，`column "database_config" of relation "connector" does not exist`（`42703`）
- B1 专项探活：`GET .../drafts/:draftId/documents` 为 **HTTP 500**，body `{"error":{"code":"42P01","message":"relation \"knowledge_document_chunks\" does not exist"}}`。卷内已有 `knowledge_documents`，但没有 `knowledge_document_chunks`。说明**路由已注册**，失败是 schema 陈旧，不是先前的 404。
- 原因：该 compose 卷没有 `schema_migrations` 表，未应用 `migration-v31-studio-backends.sql` 等；`governance/Dockerfile` 只复制 `src` / `config` / `public` / `dist`，**不包含 `db/`**，容器启动不会补迁移。QA **没有**向该用户数据卷执行迁移，也没有删卷。

### 3.2 源码 + 全量迁移隔离环境（:3001，不碰 docker 卷）

使用已有辅助脚本 `governance/scripts/dev-demo-test.mjs`（嵌入式 Postgres :5433，治理面源码 :3001，`AUTH_DISABLED=true`）。数据目录为已存在的 `governance/.pgdata-demo-test`。端口 3001/5433 当时空闲。

- walkthrough：`BASE_URL=http://127.0.0.1:3001 node scripts/demo-walkthrough-test.mjs`
  - **PASS=46  FAIL=0  SKIP=1**，退出码 0
  - Knowledge list documents：**HTTP 200**
  - search：**SKIP**（`no snapshotId`），不是把 4xx 记成 PASS
  - 日志：`.tmp/qa-ast02-2026-11-13/golden-path-walkthrough-3001.log`
- seed：`BASE_URL=http://127.0.0.1:3001 node scripts/seed-demo-data.mjs`（仓库根）
  - **ok=11  controlled=0  fail=0**，退出码 0
  - healthz 200；上传文档 200；**list knowledge documents HTTP 200 total=1**
  - 本环境 test-connection 实际返回 200（模拟成功），脚本按约定记为 ok，不算失败
  - 日志：`.tmp/qa-ast02-2026-11-13/seed-demo-data-3001.log`
- 形态复核（空知识草稿）：list **200** `{"items":[],"total":0}`。validate HTTP 200 但业务 `status=failed`；随后 create snapshot **409** `KNOWLEDGE_VALIDATION_REQUIRED`（message: validate the source, parser, chunking and imported documents first）。这解释了 walkthrough 中 snapshot 无 id、search 被 SKIP。日志：`.tmp/qa-ast02-2026-11-13/shape-probe.txt`

说明：该隔离环境会按当前工作树的 `migrations.mjs` 应用迁移（其中含其他模块尚未提交的文件）。只用于验证本卡代码在「迁移齐全」时的行为，不把那些迁移文件算进本卡交付。

### 3.3 夹具对照备份

相对 `demo-walkthrough-test.mjs.bak-20261113-ast02`：

- 默认 BASE 由 `:3001` 改为 `:3000`（:2-3）
- `WorkOrder` / `Machine` 改为 PascalCase（:83, :87）；create object-type 仅接受 200/201
- 上传正文改为超过 20 字的中文说明，且仅接受 200/201（:134）
- list 由「非 404 即 PASS」改为必须 200 且 `items` 为数组、`total` 为数字（:132-133）
- 先 validate、再 create snapshot，有 snapshotId 才 search（只接受 200），否则 SKIP（:139-149）

残留宽松点（不因此判 E1/F1/B1 失败，记入剩余问题）：`create snapshot` 的允许集合仍含 409，本轮该步被记为 PASS；`import-from-connector` 与 `add property` 仍允许 400 并记 PASS；`create relation` 在未拿到 `ot2Id` 时静默跳过、不进入计数。

---

## 4. F1 运行时核对（console :5173）

QA 启动了 `console` 的 `npm run dev -- --host 127.0.0.1 --port 5173`（无用户既有 :5173 占用）。

- `GET http://127.0.0.1:5173/` → 200
- `GET /src/App.tsx` → 200，源码含 `connector-studio`、`schema-studio` 以及标签 `Connector Studio`、`Schema Studio`
- `GET /src/components/platform/PlatformPage.tsx` → 200，确认 `case "connector-studio"` 挂载 `ConnectorStudioPage`（:25），`case "schema-studio"` 挂载 `SchemaStudioPage`（:26）

这是 SPA 内部 view 切换，没有独立 URL path。未再做真实浏览器点击。组件与导航 target 已对上，不是只加文案。验完后已停止该 vite 进程（:5173 已关闭）。

---

## 5. 条件与剩余问题

有条件 PASS 的条件 / 剩余问题：

1. **Human Demo 若只按 §0.1 使用现有 compose 卷，黄金路径仍然失败。** 需要在不丢失数据的前提下，把 Studio 相关迁移应用到该卷，或让镜像包含并执行 `db/` 迁移。本轮 QA 未改卷、未改 Dockerfile。重建镜像本身不够，因为旧卷 schema 不会被镜像自动补齐。
2. 全量迁移环境上 search 未真正跑通：create snapshot 因校验未通过返回 409 `KNOWLEDGE_VALIDATION_REQUIRED`；夹具正确 SKIP search，但 `create snapshot` 仍把 409 记为 PASS。
3. 夹具仍有个别步骤把受控 4xx 记为 PASS（`import-from-connector` 400、`add property` 400）。list / search 路径已不再这样做。
4. 未做完整浏览器侧边栏点击与 Knowledge 文档 Tab 的 UI 联调。
5. 任务单 `task-order.md` 台账仍写独立 QA / Human 验收未完成，本报告不代改。
6. `governance/src/skill-studio.ts` 仍有开工前未提交改动，所有权未确认；本轮未读取以外的方式触碰它，也不计入本卡。
7. 工作树中其他模块未提交改动（AUTO / FLT / RUN / MKT / SEC 等）不计入本卡。compose 重建镜像时会带上当时工作树的 `governance/src`，这是构建副作用，不是本卡范围扩大。

---

## 6. 环境处置（验后）

QA **自己启动并已停止**：

- console vite（pid 树，端口 5173）
- `dev-demo-test.mjs` 及其源码治理面 :3001、嵌入式 Postgres :5433（未删除 `.pgdata-demo-test`）

QA **启动后仍在运行**（报告时状态）：

- Docker Desktop（开工时 `com.docker.service` 为 Stopped，由本次复验拉起）
- `deploy-postgres-1`、`deploy-nats-1`、`deploy-governance-1`（后者已按 `--build` 重建并替换为当前工作树镜像；卷未删）。`http://127.0.0.1:3000/healthz` 在停止隔离环境后仍可访问。

未触碰预先已在运行的 `node-agent/resident.mjs` 等无关进程。未 commit、未 push、未 checkout/stash/reset。备份文件均仍在。

---

## 7. 证据 file:line（E1 / F1 / B1）

**E1**

- `scripts/seed-demo-data.mjs:9` 默认 `BASE_URL=http://localhost:3000`
- `scripts/seed-demo-data.mjs:53-63` 先探 `healthz`，不可达或非 2xx 则退出 1
- `scripts/seed-demo-data.mjs:76-78` test-connection：200/201 为 ok，400/422/502/503 为 controlled，不作为脚本失败
- `scripts/seed-demo-data.mjs:106` 按实际 HTTP 打印 list 结果
- `.tasks/review/EAAGP-001/demo-script.md:3` 版本 1.1（备份为 1.0）
- `demo-script.md:17-25` §0.1：`deploy/docker-compose.yml`，治理面 :3000，console :5173
- `demo-script.md:31-34` §0.2 保留 `node scripts/seed-demo-data.mjs`

**F1**

- `console/src/App.tsx:16` 侧边栏在 connectors 之后为 Connector Studio、Schema Studio（备份同行无这两项）
- `console/src/types/platform.ts:4-5` 视图联合类型已含这两项
- `console/src/components/platform/PlatformPage.tsx:13-14,25-26` 组件导入与 case 挂载（原已存在，本次确认可进入）

**B1**

- `governance/src/knowledge-studio.ts:630-642` `GET /api/v1/knowledge-studio/drafts/:draftId/documents`，`return { items: rows, total: rows.length }`（备份在 preview 之后直接进入 DELETE，无此 GET）
- `console/src/components/studios/knowledge/knowledgeApi.ts:16-17` `getDocuments` → `` `${base(draftId)}/documents` ``，类型为 `{ items, total }`

---

## 8. NOT RUN

- 完整浏览器点击与 UI 控制台联调
- 向 compose 数据卷应用迁移
- 真实 MySQL / 真实 LLM / pgvector
- governance / node-agent 全量回归（非本卡必跑；且会与嵌入式 Postgres 争用，本轮为避让未再跑）
- Human 业务验收