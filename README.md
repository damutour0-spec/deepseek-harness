# 制造企业 Agent 运行平台（基于 DeepSeek Harness）

> 在 DeepSeek Harness（DSH）之上构建的制造企业数字员工运行平台。**核心方案：《企业 Agent 平台详细方案设计 v3.1》**；架构蓝图 v2.0 为历史基线，本文档为项目总入口。

## 项目定位

- **数字员工（岗位）** 编排多个 **Agent（任务）** + 协同 **人**，对岗位结果负责。
- **治理面中心化**（资产 / 策略 / 审计 / 评估），**DSH 实例边缘化**（贴近 MES / OT / 数据）。
- 借鉴 [stablyai/orca](https://github.com/stablyai/orca) 的舰队编排与观测模式（见 `docs/architecture/技术方案.md`）。

## 目录结构

| 目录 | 说明 |
|---|---|
| `docs/` | 全部文档（与代码同步，见下方铁律；总索引为 `docs/README.md`） |
| `docs/requirements/` | 按业务能力拆分的需求基线、Requirement ID 与验收追踪 |
| `docs/architecture/` | 架构蓝图、**详细方案设计 v3.1（核心）**、技术方案、架构图 |
| `docs/adr/` | 架构决策记录（ADR） |
| `docs/collaboration/` | Human / Manager / Full-stack Developer / QA 协作与验收规范 |
| `docs/assets/` | 资产模型 / schema 等 |
| `.tasks/` | Task Order、交付报告、QA 报告及任务状态目录 |
| `governance/` | 治理面（中心服务，TypeScript） |
| `console/` | **主前端控制台**（React 19 + Tailwind，20 个正式视图，接真实后端） |
| `web-legacy/` | 旧前端（React 18，21 页，**已弃用**，保留作参考） |
| `mcp-connectors/` | MCP 工具连接器（Python） |
| `bundles/` | DSH 插件 / Bundle |
| `presets/` | 数字员工岗位档案（YAML） |
| `skills/` | 技能库 |
| `eval/` | 评测集 + 评估脚本 |
| `deploy/` | K8s / 部署清单 |
| `ontology/` | 领域本体 / 语义（已有） |

## 文档与开发同步（四条铁律）

1. **文档即代码**：文档与代码同仓管理、同 PR 评审，不接受「代码先行、文档后补」。
2. **架构变更走 ADR**：任何架构 / 关键决策变更，先写 `docs/adr/NNNN-标题.md` 再改代码。
3. **代码必须有文档**：新增模块 / 接口 / schema / 资产，必须在 `docs/` 下同步更新对应文档。
4. **版本绑定**：文档版本与发布版本绑定，`docs/architecture/架构蓝图.md` 为唯一基线。

## 阅读顺序

1. **`docs/项目归档-2026-11-04.md`** — 当前真实完成度、证据边界与后续优先级。
2. **`docs/requirements/README.md`** — 按业务域拆分的需求入口；目标需求不等于已完成能力。
3. **`docs/architecture/企业Agent平台详细方案设计-v3.1.md`** — 详细方案设计 v3.1（**核心方案**，生产级目标）。
4. `docs/开发计划-v3.1.md` 与 `docs/方案冲突与差距清单.md` — 阶段计划、目标与现状差异。
5. `docs/architecture/架构蓝图.md`、`docs/architecture/技术方案.md`、`docs/architecture/架构图.md` — 架构基线、落地设计与架构图。
6. `docs/collaboration/01-COLLABORATION-STANDARD.md` — 开发协作、任务审批和验收流程。

## 一键回归与 CI

```powershell
npm ci --prefix governance
npm ci --prefix console
npm test
```

- `npm run test:core`：构建、单元测试、后端全链路、真实 mTLS 和 Web lint。
- `npm run test:ui`：独立 PostgreSQL 与治理 API 上的完整浏览器回归。
- CI：`.github/workflows/regression.yml` 在 push、PR 和手动触发时执行同一入口。

详见 `docs/测试与CI.md`。

## 协作与项目治理

- `AGENTS.md`：Agent 执行入口、Full-stack 交付责任、修改边界和证据门禁。
- `CONTRIBUTING.md`：Task Order、分支、验证、审查和集成流程。
- `docs/collaboration/`：七份协作规范（`01–07`）与 `BOT-REGISTRY.md`，覆盖角色、任务订单、交付验收、跨平台执行、六阶段设计协作及可扩展多 Bot 运行契约。
- `docs/requirements/`：需求拆分与追踪；`.tasks/`：具体任务执行和验收记录。
- `docs/多Agent协作与项目治理.md`：治理摘要与规范入口。

当前采用 **Human 决策、五平面可扩展 N-Bot 协同（Control / Decision / Execution / Assurance / Design-Specialist）、Full-stack Developer 端到端交付、QA 独立验收**；对 Human 常规沟通严格收敛为双出口，共享互斥资源与最终合并由唯一控制面与授权门禁收口（详见 `docs/collaboration/07-MULTI-BOT-OPERATIONS.md` 与 `docs/collaboration/BOT-REGISTRY.md`）。
