# EAAGP-001 legacy `/assets` 下线卡（独立卡）

- 状态：`PROPOSED`（未获 Task Order，不构成编码授权）
- 提出：Full-stack Developer Agent，2026-11-17
- 来源：Dev 可实施性评审 P0-1／U-01（[评审文件](../EAAGP-004-v2/dev-feasibility-001-003-2026-11-16.md)）
- 关系：本卡与 [implementation-slices.md](./implementation-slices.md) S1 **分开实施**；S1 只扩展 `/api/v1/assets*`，本卡只处理 legacy `/assets` 下线，二者不得混做。

## 1. 现状

legacy `/assets` 路由族在 `governance/src/assets.ts:22/36/50/75`，由 `governance/src/index.ts:116` 的 `registerAssets` 注册：

| 方法 | 路径 | 行为 |
|---|---|---|
| GET | `/assets` | 单表 `asset` 列表，可按 `kind` 过滤 |
| GET | `/assets/:id` | 读取，默认最新 semver，`?version=` 指定 |
| POST | `/assets` | 注册（kind 前缀 + semver 校验） |
| POST | `/assets/:id/deprecate` | 置 `asset.status='deprecated'` |

canonical 替代族是 `/api/v1/assets*`（`v1.ts` + `asset-production.ts`，`index.ts:136-137`），已支持五层模型、draft／freeze、评估、依赖与 publish。两族当前并存，legacy 不是 S1 的承载面。

已知消费方（2026-11-17 检索）：

- `web-legacy/src/pages/Assets.tsx:10/25/26`：`listUrl="/assets"`、`createEndpoint="/assets"`、`POST /assets/:id/deprecate`。
- `governance/public/admin.html:140/143`：`POST /assets`、`GET /assets`。
- `web-legacy/src/pages/AssetsV1.tsx` 与 `console/src` 已走 `/api/v1/assets`，不在本卡范围。

## 2. 目标与非目标

**目标**：在不产生第二套资产事实源的前提下，把 legacy `/assets` 收敛为明确的下线入口；写操作先 410，读操作保留受控只读窗口，最终移除或永久 410。

**非目标**：

- 不在本卡新增／修改 `/api/v1/assets*` 行为（属 S1）。
- 不做数据迁移（legacy `asset` 表与 `asset_definition` 的映射不在本卡；如需迁移另开数据卡）。
- 不删除 `asset` 表与历史审计；不把 410 伪装成数据已清理。

## 3. 建议实施步骤（需另获 Task Order）

1. **清点消费方**：仓库内检索 + 运行期访问日志，形成调用方清单；不在清单内的调用默认按外部未知处理。
2. **标注废弃**：legacy 全部响应加 `Deprecation: true`、`Sunset: <date>`、`Link: </api/v1/assets>; rel="successor-version"`（GET 也加，便于调用方发现）。
3. **写入口 410**：迁移完已知消费方后，`POST /assets`、`POST /assets/:id/deprecate` 返回 `410 DEPRECATED_ENDPOINT`，错误体带 `successor: /api/v1/assets`。
4. **只读窗口**：GET 保留一个由 Human 批准的窗口；期间禁止双写、禁止在 legacy 上新增字段或业务。
5. **收口**：窗口结束后 GET 一并 410，或按 Human 决定物理移除；移除前保留路由层 410 兜底，避免 404 被误判为「资产不存在」。
6. **回滚**：以 feature flag（如 `LEGACY_ASSETS_MODE=read_only|410|off`）控制；回滚只恢复入口，不恢复旧写入语义，不重建第二套事实源。

## 4. 验收与证据（建议）

- E0：路由级用例断言写入口 410、错误码与 `successor` 字段；GET 窗口内仍可读且带 `Deprecation`／`Sunset` 头。
- E1：消费方迁移后回归（`web-legacy` 资产页不再调用 legacy；`admin.html` 切到 `/api/v1/assets` 或明确下线）。
- 证据：调用方清单、路由测试输出、窗口起止与批准记录、回滚演练记录。
- **NOT RUN（2026-11-17）**：本卡为设计卡，未改代码、未启动服务、未执行迁移或浏览器验收。

## 5. 风险

| 风险 | 处置 |
|---|---|
| 外部脚本仍调用 legacy 写入口 | 先 410 并保留明确错误体，不做静默 404；观察期后再移除 |
| 误把 legacy 当 canonical 继续开发 | 本卡与 S1 分卡；S1 禁止注册 `/assets`；评审门禁检查路由树 |
| 410 被理解成资产已删除 | 错误体写 `successor` 与「legacy endpoint only」，审计记录调用方 |
