# RS-2 证据

- 日期：2026-12-09
- 基线 SHA：`dd7c83059f0b57a96aba7428c6a113fed10630b6`（与本地 `origin/feat/eaagp001-ontology-skill` 的 merge-base 相同）
- 分支：`damutour0-spec/rs-2-sharegrant`
- 本片提交：`f28a3e9bf3d968d5eba8f48b84e43cb31b910ea0`
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/36
- 产品行为：未改。没有修改 `share-grant-service.ts`、schema、`asset-production.ts`、`pdp.ts` 或 `route-security.ts`。

## 修改点

| 文件 | 改动 |
|---|---|
| `.tasks/review/EAAGP-001/ui-preview.md` | 第 91 行创建表单只写 `ast.version.read` / `ast.content.read`。第 119 行走查改为这两项。第 121 行审计 action 改为 canonical `ast.*`。第 5 节追加一句：这三行已按 A-1 改写，「行保留」只描述 Rebase 当时的快照。 |
| `governance/test/rs2-sharegrant-actions.test.mjs` | 3 条测试。文案与契约枚举、负向直调、两个 read 的对照创建。 |

契约 `data-contracts.schema.json` 的 `shareGrant.actions` 枚举已是 `ast.version.read` 与 `ast.content.read`。本片只读取并断言，不放宽。

## 命令与结果

Node `v24.19.0`（`C:\Program Files\nodejs`）。数据库是本机一次性 Docker `postgres:16`，容器 `rs2-share-pg`，`127.0.0.1:55496`，库 `rs2_lock`。不是生产库，没有跑生产迁移。跑完后删除该容器。

在 `governance/`：

```text
node --import tsx --test --test-concurrency=1 --test-timeout=120000 test/rs2-sharegrant-actions.test.mjs
```

环境变量 `RS2_DATABASE_URL=postgres://mfg:mfg@127.0.0.1:55496/rs2_lock`。

收紧断言后的最后一次结果：3 pass，0 fail，0 skipped。`duration_ms` 1851.0508。

夹具使用 `tenant_a` / `tenant_b` 与 `asset_a_skill@1.0.0`。

## 负向用例

全部是属主 `POST /api/v1/asset-shares`。拒绝发生在写入之前，`share_grant` 行数保持 0。

| 提交的 actions | 状态码 | 错误码 |
|---|---|---|
| `ast.version.consume` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `ast.version.export` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `consume` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `export` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `read` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `readContent` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `asset.version.consume` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `asset.version.export` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `asset.version.read` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `asset.consume` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `ast.version.read` + `ast.version.consume` | 422 | `SHARE_ACTION_NOT_ALLOWED` |
| `ast.version.read` + `ast.version.export` | 422 | `SHARE_ACTION_NOT_ALLOWED` |

响应 `details.allowed` 始终是 `ast.version.read`、`ast.content.read`。`details.forbidden` 是本次越界的动作。对照请求只带这两个 read，返回 200，并写入 1 行。

拒绝来自 `share-grant-service.ts` 已有的 `normalizeShareActions`，与契约枚举同一集合。不是 UI 隐藏。

## 需要另行看的点

`POST /api/v1/asset-shares` 的越界动作是 422，不是 PDP/PEP 的 403。本路由不调用 `pdp.ts`。A-1 仍写「API 校验不能替代 PEP」。本片按任务停在现成的 422，没有改 PEP。若要让创建请求再经过独立 PEP，应另开切片，并且排在 B-1 之后，因为那会碰到 `pdp.ts` 与 `route-security.ts`。

控制台没有 ShareGrant 动作多选表单。预览文案是这次对齐的 UI 入口。

## 明确未跑

- 契约脚本 `run_validation.py` 与 `cross-domain-joint-review-check.py`：NOT RUN。
- `governance` 全量 `npm test`：NOT RUN。本片只跑上面这一文件。
- 生产、窗口 SQL、真实节点：未碰。
