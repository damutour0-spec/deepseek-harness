# Ontology 骨架（P0 开工文件）

> 对应《Ontology建设思路与技术路线》3.4 建设步骤的 **Step 1 ~ Step 5**，
> 与《企业级Agent平台重构方案-v2-Palantir融合》P0 阶段对齐。
> 本目录提供**可编辑的模板与代码骨架**，不是完整实现——照着填充业务即可跑通最小闭环。

## 目录结构

```
ontology/
├── README.md              # 本说明
├── ontology.yaml          # 本体 DSL 模板（销售履约域示例，可直接改造成真实模型）
├── validator-rules.md     # 语义校验器规则清单（CI 阶段执行）
└── src/
    ├── types.ts           # 本体领域模型类型（DSL → TS 类型）
    ├── validator.ts       # 校验器骨架（YAML 解析 + 规则执行）
    ├── engine.ts          # 本体引擎：函数执行器 + 动作执行器（五段管线）
    └── gateway.ts         # MCP 网关：从模型自动派生工具（@modelcontextprotocol/sdk）
```

## P0 开工步骤（对照技术路线 3.4）

| 步骤 | 做什么 | 用本目录的什么 |
|---|---|---|
| Step 0 | 元数据盘点（目标域表/字段/血缘） | 产出建模输入清单，填入 `ontology.yaml` |
| Step 1 | 本体 DSL + 校验器 | 改 `ontology.yaml`；跑 `validator.ts`（规则见 `validator-rules.md`） |
| Step 2 | 对象仓库 + 物化 | `engine.ts` 的 `ObjectStore` 接 PostgreSQL/Redis |
| Step 3 | 函数执行器 | `engine.ts` 的 `FunctionExecutor` 实现 `impl` 路由 |
| Step 4 | 动作管线 | `engine.ts` 的 `ActionExecutor` 五段管线（鉴权→校验→审批→执行→审计→补偿） |
| Step 5 | MCP 网关 | `gateway.ts` 启动 MCP 服务器；DSH 侧用 `dsh-mcp-client` 接入 |

## 与 DSH 的对接

```yaml
# dsh profile 的 cordis.patch.yml 中追加（示例）
- insert:
    - id: mcp-ontology
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: ontology
        transport: stdio
        command: node
        args: ['dist/gateway.js']
        env:
          ONTOLOGY_MODEL: './ontology.yaml'
          DATABASE_URL: 'postgres://...'
```

模型工具以 `mcp__ontology__query_*` / `mcp__ontology__action_*` 出现在 Agent 工具目录。

## 骨架代码的运行方式（开发期）

```sh
# 校验本体模型
npx tsx src/validator.ts ontology.yaml

# 以 stdio MCP 服务器启动网关（DSH dsh-mcp-client 直接对接）
npx tsx src/gateway.ts --model ontology.yaml
```

> 依赖：`@modelcontextprotocol/sdk`、`zod`、`yaml`、`tsx`。
> 骨架中所有 `TODO(impl)` 标注处即为需按企业实际情况填充的实现点。
