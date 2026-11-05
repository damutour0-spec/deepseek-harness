# 制造企业 Agent 运行平台（基于 DeepSeek Harness）

> 在 DeepSeek Harness（DSH）之上构建的制造企业数字员工运行平台。**核心方案：《企业 Agent 平台详细方案设计 v3.1》**；架构蓝图 v2.0 为历史基线，本文档为项目总入口。

## 项目定位

- **数字员工（岗位）** 编排多个 **Agent（任务）** + 协同 **人**，对岗位结果负责。
- **治理面中心化**（资产 / 策略 / 审计 / 评估），**DSH 实例边缘化**（贴近 MES / OT / 数据）。
- 借鉴 [stablyai/orca](https://github.com/stablyai/orca) 的舰队编排与观测模式（见 `docs/architecture/技术方案.md`）。

## 目录结构

| 目录 | 说明 |
|---|---|
| `docs/` | 全部文档（与代码同步，见下方铁律） |
| `docs/architecture/` | 架构蓝图、**详细方案设计 v3.1（核心）**、技术方案、架构图 |
| `docs/adr/` | 架构决策记录（ADR） |
| `docs/assets/` | 资产模型 / schema 等 |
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

1. **`docs/architecture/企业Agent平台详细方案设计-v3.1.md`** — 详细方案设计 v3.1（**核心方案**，生产级目标）
2. `docs/方案冲突与差距清单.md` — 目标 vs 现状差异 + 补全进展
3. `docs/architecture/架构蓝图.md` — 架构蓝图（v2.0 基线）
4. `docs/architecture/技术方案.md` — 技术方案（含 orca 借鉴）
5. `docs/architecture/架构图.md` / `.svg` — 架构图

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

- `AGENTS.md`：Agent 修改边界、证据和提交门禁。
- `CONTRIBUTING.md`：任务卡、分支、验证、审查和合并流程。
- `docs/多Agent协作与项目治理.md`：工作流主责、并行规则、证据分级与落地顺序。

当前最多建议 2–3 个独立工作流并行，跨模块契约和最终合并由唯一集成负责人收口。
