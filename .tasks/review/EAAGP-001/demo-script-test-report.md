# EAAGP-001 Demo 脚本测试报告

- 版本：1.0
- 日期：2026-11-09
- 测试人：Manager Agent（集成验收视角）
- 被测对象：`.tasks/review/EAAGP-001/demo-script.md` v1.0
- 测试方法：环境实测 + 浏览器实测 + 6 Studio API 黄金路径自动走查（44 项断言）

## 结论摘要

Demo 脚本整体**方向正确、覆盖完整**，但存在 **1 个阻塞性代码缺陷、1 个路由缺口、若干脚本描述与实际行为不符**。当前 `demo-script.md` 不可直接用于正式演示，需先修订并补齐缺陷。

| 维度 | 结果 |
|---|---|
| 6 Studio 后端黄金路径（44 断言） | **43 PASS / 1 FAIL** |
| 前端可达性（浏览器） | 4/6 可达，**Connector/Schema Studio 侧边栏不可达** |
| 控制台错误（当前源码 + 空库） | 干净，无错误 |
| Demo 脚本与真实环境/行为一致性 | **存在 5 处不符** |

---

## 一、环境与脚本准备阶段问题（Demo §0）

### E1【阻塞】`scripts/seed-demo-data.mjs` 不存在
Demo §0.2 指示 `node scripts/seed-demo-data.mjs` 导入演示数据，但该脚本在仓库中**不存在**。`scripts/` 目录仅有 `regression.mjs`。
- **影响**：无法按脚本准备演示数据。
- **建议**：要么新增该 seed 脚本，要么删除 §0.2 改为"通过各 Studio『新建草稿』按钮现场创建演示资产"（后者更符合 Demo 的创建流演示意图）。

### E2【描述错误】启动方式与实际环境不符
Demo §0.1 写 `cd governance && npm run dev` + `cd console && npm run dev`。实测环境是 **Docker Compose 栈**：
```
deploy-governance-1  -> 0..0.0:3000
deploy-postgres-1    -> 0.0.0.0:5432 (postgres:16)
deploy-nats-1        -> 0.0.0.0:4222
```
- **影响**：照脚本命令启动会与 Docker 已占用端口冲突。
- **建议**：§0.1 补充说明真实运行态为 Docker Compose，或明确 `docker compose up` 的启停命令。

### E3【阻塞演示】运行中的 `deploy-governance` 镜像是旧版本
Docker 里运行的治理镜像**落后于当前源码**，对 skill/ontology/knowledge Studio 的子路由返回 404：
```
/api/v1/skill-studio/drafts/:id/trigger-scenarios    404（源码已实现）
/api/v1/ontology-studio/drafts/:id/relation-graph     404（源码已实现）
/api/v1/knowledge-studio/drafts/:id/documents         404
```
这些路由在源码里都存在，用**当前源码**起服务即全部正常。
- **影响**：直接拿现有 Docker 栈演示，多个 Studio 会报 404、控制台刷错。
- **建议**：演示前必须 `docker compose build governance && docker compose up -d` 重建镜像。

> 本次测试通过嵌入式 Postgres(:5433) + 全量迁移 + 源码 governance(:3001) + vite 代理，规避旧镜像完成验证。辅助脚本：`governance/scripts/dev-demo-test.mjs`、`governance/scripts/demo-walkthrough-test.mjs`。

---

## 二、前端可达性问题

### F1【阻塞】Connector Studio / Schema Studio 侧边栏不可达
`PlatformPage.tsx` 已注册 `case 'connector-studio'` 与 `case 'schema-studio'`（T4-1 新增），但 `App.tsx` 的 `navGroups` 二级导航**未包含这两个视图**。实测资产中心侧边栏只有：资产目录与版本、Tool Studio、Skill Studio、Ontology Studio、AI Modeling Studio。
- **影响**：Demo §1（Connector Studio）、§2（Schema Studio）无法从 UI 导航进入，正式演示时这两章打不开。
- **归属**：T4-1 集成遗漏。
- **建议**：在 `App.tsx` `navGroups` 的 `assets` 组补 `{ id: 'connector-studio' }` 与 `{ id: 'schema-studio' }` 两项。

### F2【次要】存在未被引用的重复实现（死代码）
- `console/src/components/platform/AuthoringStudios.tsx`（内含 tool-studio/skill-studio 旧版整页）未被任何文件 import。
- `console/src/components/platform/KnowledgeStudio.tsx` 未被 PlatformPage/App import（实际用 `KnowledgeStudioPage.tsx`）。
- **影响**：不影响运行，但易误导维护者改错文件。
- **建议**：确认后删除，或标注 superseded。

---

## 三、后端缺陷

### B1【阻塞】Knowledge 文档列表路由缺失
- 前端调用：`console/src/components/studios/knowledge/knowledgeApi.ts:17` → `GET /api/v1/knowledge-studio/drafts/:draftId/documents`
- 后端现状：只有 `GET /api/v1/knowledge-studio/documents/:id`（单文档）、`POST /documents`、`DELETE /drafts/:draftId/documents/:documentId`，**没有** draft 维度的列表 GET。
- 实测：该调用返回 **404**；浏览器打开 Knowledge Studio 文档 Tab 时控制台报 404。
- **影响**：Demo §6 文档列表、上传后刷新列表无法显示已上传文档。
- **归属**：Developer D（Knowledge）。
- **建议**：新增 `GET /api/v1/knowledge-studio/drafts/:draftId/documents`，`SELECT ... FROM knowledge_documents WHERE draft_id=$1`，返回 `{ items, total }`。

### B2【已澄清为测试夹具问题，非产品缺陷】Studio kind 大小写
初次走查对 ontology/tool/skill/knowledge 子路由报 `KIND_MISMATCH`，根因是测试脚本用了首字母大写的 kind（`'Ontology'`）。后端按小写严格校验（`draft.kind !== 'ontology'`），**真实前端 `useStudio('ontology', …)` 传的就是小写**，故线上无此问题。改用小写后 8 项全部转 PASS。
- **建议**（可选健壮性）：后端对 kind 做 `toLowerCase()` 归一，或 `POST /api/v1/assets` 入库时归一 kind，避免大小写脆弱。非阻塞。

---

## 四、Demo 脚本"预期结果"与真实行为不符（演示诚信）

> 这些是脚本写法问题——脚本展示了"成功 + 虚构数值"，违背系统"无真实回执不得声称成功"的设计边界。

### D1 §1.1 连接测试"✅ 连接成功，延迟 45ms"
真实无外部 MySQL 时，`test-connection` 返回：
```json
{ "status": "error", "latencyMs": 0, "details": { "error": "no connection endpoint configured" } }
```
系统**正确地不伪造成功**。脚本应改为演示"无真实端点→受控失败回执"，或预先接入一个真实/沙箱 MySQL。

### D2 §4.3 Tool 绑定"✅ 连接成功，延迟 48ms"
同 D1，Tool 的 `test-connection` 在无真实连接器回执时不得显示成功。脚本数值 48ms 为虚构。

### D3 §1.2 元数据同步"完成后列出 3 个表的字段信息"
无真实数据库时 `metadata-sync` 返回 `status: unchanged` 而非真实字段。需真实源或明确标注为沙箱数据。

### D4 §2.4 / §5 / §6 各 AI 功能（生成/匹配/摘要）
需要模型 Provider；空环境或无 Provider 时这些是受控失败/未执行。脚本给出"约 2 秒生成 8 个字段"属示意，演示须真实接入或明确标注。

### D5 §6.1 上传 `manufacturing-handbook.pdf` "分块统计：42 个块"
42 块为示意数值；且上传走 `upload-document` 需要正确 payload（实测空/错 payload 返回 400）。演示前需备好真实文件与元数据。

---

## 五、通过项（当前源码 + 空库）

- 前端可正常加载，总览页在空库下优雅显示"当前 API 数据中没有漂移…"，**控制台无错误**。
- 5 个可达 Studio（Tool/Skill/Ontology/Knowledge + 资产目录）页面与 Tab 正常渲染。
- 6 Studio 后端黄金路径 **43/44 PASS**：资产/草稿创建、各专项子资源 CRUD、validate、跨 Studio 链路（Connector→Schema 导入、Tool→Connector 绑定、Skill 依赖闭包、Knowledge 快照/ACL/检索端点）均可达且语义正确。
- 安全边界得到验证：连接类操作在无真实回执时返回受控 error，不伪造成功。

---

## 六、修订建议清单（按优先级）

| 优先级 | 编号 | 动作 | 归属 |
|---|---|---|---|
| P0 | B1 | 补 `GET /api/v1/knowledge-studio/drafts/:draftId/documents` | Developer D |
| P0 | F1 | App.tsx navGroups 补 connector-studio / schema-studio | Manager(T4-1) |
| P0 | E3 | 演示前重建 governance Docker 镜像 | Manager/运维 |
| P1 | E1 | 新增 seed-demo-data.mjs 或改写 §0.2 | Manager |
| P1 | D1–D5 | 修订脚本"预期结果"，去除虚构成功/数值 | Manager(文档) |
| P2 | F2 | 删除未引用死代码 | Developer C/D |
| P2 | B2 | kind 大小写归一（健壮性） | Developer A |

## 附录：可复现测试

```bash
# 1. 起当前源码环境（不影响 Docker 栈）
cd governance && node scripts/dev-demo-test.mjs        # PG:5433 + gov:3001
# 2. 起前端指向源码
cd console && GOVERNANCE_API_URL=http://localhost:3001 node node_modules/vite/bin/vite.js
# 3. 6 Studio API 黄金路径走查（44 断言）
cd governance && BASE_URL=http://localhost:3001 node scripts/demo-walkthrough-test.mjs
```
当前结果：`PASS=43 FAIL=1 SKIP=0`（唯一 FAIL 为 B1）。
