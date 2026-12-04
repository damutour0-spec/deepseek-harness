# EAAGP-101-REVERIFY 复验报告（E1 / F1 / B1）

- 角色：复验工程师（Grok）。只读生产代码；未改 Studio、路由、Migration、Demo 脚本或测试夹具。
- 日期：2026-12-04（Asia/Shanghai）
- 环境：Windows（DESKTOP-FM5A8SQ）；Node `C:\Program Files\nodejs\node.exe` **v24.19.0**（命令前把该目录前置到 PATH）；npm 11.17.0
- 代码基线：`1824527d3c2dd8077c0dbaef2a2ea0df9790d598`
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/17（目标分支 `feat/eaagp001-ontology-skill`）
- 远端 `feat/eaagp001-ontology-skill`：`15d34baf04651ddb08b9d69f1d971181f2fef195`（`1824527` 的后继）。下表文件与该远端 diff 为空，因此三处结论对这个远端尖也成立
- 隔离环境：一次性容器 `eaagp101-reverify-pg`（postgres:16，仅 `127.0.0.1:55471`）。`governance/scripts/migrate-up.mjs` 应用 **70/70** 个迁移后，用 `node --import tsx src/index.ts` 在 **127.0.0.1:13091** 起当前源码（`AUTH_DISABLED=true`）。未使用端口 5432，未改生产卷。测完已停进程并 `docker rm -f` 该容器
- 未跑：governance 全量 `npm test`。那些套件依赖 embedded-postgres，在本机 Windows 用户下 initdb 会因用户名不是合法 UTF-8 而失败。三处缺口改用上面的 Docker Postgres 实测

> 只记录本次实际执行的结果。

---

## 1. 总结论

**E1、F1、B1 三处旧 QA FAIL 在现行代码树上均为 PASS。** 这三项可以关闭。

seed 与黄金路径的进程退出码都是 1。唯一失败步骤是 Ontology「创建 object-type」HTTP 400（`OBJECT_TYPE_FIELDS_REQUIRED`：现行接口还要求 `source`，两个脚本都没传）。这不是原先的「脚本不存在 / 侧边栏进不去 / 文档列表 404」，不要把它算回这三处，也不要据此宣布黄金路径全绿。

| 缺口 | 判定 | 一句话 |
|---|---|---|
| E1 seed 脚本 | **PASS** | `scripts/seed-demo-data.mjs` 已在，Demo §0.2 指向它；对 :13091 实跑，知识文档上传与列表均为 HTTP 200 |
| F1 侧边栏 | **PASS** | 资产中心二级导航可点进 Connector Studio 与 Schema Studio，页面 `data-view` 与标题都换过来 |
| B1 文档列表 | **PASS** | `GET .../drafts/:draftId/documents` 空草稿为 200 `{"items":[],"total":0}`，上传后为 200 `total=1` |

---

## 2. 原始定义（复验前读到的验收）

来源：`.tasks/review/EAAGP-001/demo-script-test-report.md`（2026-11-09）与 `.tasks/approved/EAAGP-101-STUDIO-IMPL/qa-review-report.md`（2026-11-13，结论 FAIL）。

| 编号 | 当时的缺口 | 当时的验收 |
|---|---|---|
| E1 | Demo §0.2 写 `node scripts/seed-demo-data.mjs`，仓库里没有这个文件，`scripts/` 只有 `regression.mjs` | 新增 seed 脚本，或把 §0.2 改成现场「新建草稿」 |
| F1 | `PlatformPage` 已有 `connector-studio` / `schema-studio`，`App.tsx` 的 `navGroups` 没有这两项。浏览器里资产中心侧边栏进不去 | 在 `assets` 组补上这两项，并能从侧边栏进入 |
| B1 | 前端 `knowledgeApi.getDocuments` 调 `GET /api/v1/knowledge-studio/drafts/:draftId/documents`，后端没有该路由，实测 HTTP 404 | 新增该 GET，返回 `{ items, total }` |

2026-11-13 的 `qa-review-report-ast02-2026-11-13.md` 曾判有条件 PASS。本报告不沿用那次日志，全部在 2026-12-04 的现行树上重跑。

---

## 3. 逐项：缺口 → 方法 → 结果

### 3.1 E1 — PASS

**缺口。** 脚本缺失，Demo 准备步无法执行。

**方法。**

1. `git ls-files` 确认 `scripts/seed-demo-data.mjs` 与 `.tasks/review/EAAGP-001/demo-script.md` 已跟踪。脚本头注释写明仓库根执行 `node scripts/seed-demo-data.mjs`，默认 `BASE_URL=http://localhost:3000`。
2. `demo-script.md` 版本 1.1，§0.2 仍是该命令，并写明不跑 seed 时可以在各 Studio 用「新建草稿」现场创建。
3. `node --check scripts/seed-demo-data.mjs`，退出码 0。
4. 对隔离治理面实跑：`BASE_URL=http://127.0.0.1:13091 node scripts/seed-demo-data.mjs`。

**结果。** 退出码 **1**。摘要 `ok=10  controlled=0  fail=1`。

- healthz HTTP 200
- connector 草稿 HTTP 200；test-connection HTTP 200
- schema / ontology / tool / skill / knowledge 的资产和草稿均为 HTTP 200
- 知识文档上传 HTTP 200，列表 HTTP 200 `total=1`
- 唯一失败：`create object-type WorkOrder` HTTP 400

脚本已经存在，并且把 Demo 要用的连接器、各 Studio 草稿和知识文档写进去了。原缺口（文件不存在）已补上，判 **PASS**。退出码 1 的原因见 §4，不把它重新判成 E1 FAIL。

### 3.2 F1 — PASS

**缺口。** 路由有，侧边栏没有入口。

**方法。**

1. 读 `console/src/App.tsx`：`assets` 组在「资产目录与版本」之后有 `connector-studio`（Connector Studio）和 `schema-studio`（Schema Studio）。二级导航按 `navGroups` 渲染按钮并 `changeView`。
2. `PlatformPage.tsx` 的 `case 'connector-studio'` / `case 'schema-studio'` 分别挂 `ConnectorStudioPage`、`SchemaStudioPage`。两页根节点为 `section[data-view="connector-studio"]` 与 `section[data-view="schema-studio"]`，标题是对应的 `h1`。
3. 用 console 自带的 Vitest + Testing Library 渲染真实 `App`（jsdom，隔离环境）。`fetch` 被桩成返回 `{ items: [], nextCursor: null }`，避免页面去打不存在的开发服务器。步骤：点「资产中心」→ 确认两个按钮都在 → 点 Connector Studio，断言 `data-current-view`、`h1`、`section[data-view]` → 同样点 Schema Studio。该测试文件只用于本次复验，跑完已删除，未进提交。
4. 顺带跑已有前端单测：`vitest run src/components/studios/shared src/components/studios/connector`。
5. `console`：`node node_modules/typescript/bin/tsc -p tsconfig.app.json --noEmit`。

**结果。**

- 导航点击测试：**1 file / 1 test passed**（Vitest 5.1.0，约 4.35s）
- 已有 Studio 单测：**9 files / 69 tests passed**
- console tsc：退出码 0

从资产中心侧边栏可以进入两个 Studio。判 **PASS**。

### 3.3 B1 — PASS

**缺口。** draft 维度的文档列表 GET 不存在，HTTP 404。

**方法。**

1. 读 `governance/src/knowledge-studio.ts`：`GET /api/v1/knowledge-studio/drafts/:draftId/documents` 按 `draft_id` 查 `knowledge_documents`，返回 `{ items: rows, total: rows.length }`。缺草稿时走 `loadDraft`，不是未注册路由。
2. 前端 `knowledgeApi.getDocuments` 仍调用同一路径，类型为 `{ items, total }`。
3. `governance`：`node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`，退出码 0。
4. 隔离库上专用探针 `.tmp/eaagp-101-reverify/b1-probe.mjs`（gitignore，未提交）：建 knowledge 资产和草稿 → GET 列表 → 上传正文长于 20 字的文档 → 再 GET。
5. 同一治理面上跑 `governance/scripts/demo-walkthrough-test.mjs`。其中 list documents 的断言是：HTTP 200，且 `items` 为数组、`total` 为数字。

**结果。**

探针退出码 0，输出：

- 创建资产 HTTP 200，创建草稿 HTTP 200（`draft.1796351087981`）
- 空列表 HTTP 200 `{"items":[],"total":0}`
- 上传 HTTP 200（`kd.1796351088006.9175f0a4`）
- 再列表 HTTP 200，`total=1`，`items.length=1`，`title=reverify-handbook`，响应键只有 `items` 与 `total`
- 不存在的草稿 HTTP 404，body 为 `DRAFT_NOT_FOUND` / `studio draft not found`（路由已注册，不是 Fastify 的裸 404）

黄金路径里 `[Knowledge] list documents (drafts/:id/documents)` 为 **PASS，HTTP 200**。上传文档也是 HTTP 200。

判 **PASS**。

---

## 4. 残留（不改判这三处，但退出码不是 0）

### 4.1 Ontology object-type 载荷过期

`governance/src/ontology-studio.ts` 创建对象类型时要求 `name`、`uri` 和 `source` 都非空，否则 HTTP 400 `OBJECT_TYPE_FIELDS_REQUIRED`。

seed 与 walkthrough 都只传了 `uri`、`name`、`description`，没有 `source`。

| 命令 | 结果 |
|---|---|
| `BASE_URL=http://127.0.0.1:13091 node scripts/seed-demo-data.mjs` | 退出码 1；`ok=10 fail=1`；失败步 `create object-type WorkOrder` HTTP 400 |
| `BASE_URL=http://127.0.0.1:13091 node governance/scripts/demo-walkthrough-test.mjs` | 退出码 1；**PASS=44 FAIL=1 SKIP=1**；唯一 FAIL 是 `[Ontology] create object-type` HTTP 400，同一错误码 |

这是脚本载荷相对现行校验的漂移。本单按边界只报告、不改这两个脚本。

### 4.2 黄金路径里被记成 PASS 的非 2xx

walkthrough 的 `expect` 允许一部分 4xx。本次里面：

- Schema `import-from-connector` HTTP 400，因允许列表含 400，记为 PASS
- Knowledge `create snapshot` HTTP 409，记为 PASS；随后 search 为 **SKIP**（`no snapshotId`）

所以「PASS=44」不等于 44 个业务步骤都是 2xx。B1 那一条是单独的严格断言，不受这个允许列表影响。

---

## 5. 命令记录

| 命令 | 结果 |
|---|---|
| `node --check scripts/seed-demo-data.mjs` | 退出码 0 |
| `node --check governance/scripts/demo-walkthrough-test.mjs` | 退出码 0 |
| `governance`：`node scripts/migrate-up.mjs`（一次性库） | `applied=70 skipped=0 total=70`，含 `migration-v31-studio-backends.sql` |
| `governance` tsc `--noEmit` | 退出码 0 |
| `console` tsc `-p tsconfig.app.json --noEmit` | 退出码 0 |
| Vitest：资产中心点进 Connector / Schema Studio | 1/1 PASS |
| Vitest：`studios/shared` + `studios/connector` | 9 files，69/69 PASS |
| B1 探针 | 退出码 0，空列表与上传后列表均为 200 |
| seed-demo-data | 退出码 1（仅 object-type） |
| demo-walkthrough-test | 退出码 1；PASS=44 FAIL=1 SKIP=1；B1 步 PASS |

依赖：复验前 `governance` 与 `console` 均无 `node_modules`，已用 Node 24 执行 `npm ci`。未把根目录未跟踪的 `package-lock.json` 纳入提交。

---

## 6. 关单建议

1. **关闭** EAAGP-101 旧 QA 的 E1、F1、B1 三项阻塞。现行树上三处都已补上，并且本次独立跑通。
2. **不要**把 2026-11-13 那份 FAIL 报告改写成「黄金路径 44/44 且 seed 退出码 0」。本次 walkthrough 与 seed 的退出码都是 1。
3. 若 Demo 准备步必须退出码 0，另开一小单：给 seed 与 walkthrough 的 object-type 请求补上现行必填的 `source`。那不是这三处缺口的回归。

记录与结论在 PR https://github.com/damutour0-spec/deepseek-harness/pull/17 。
