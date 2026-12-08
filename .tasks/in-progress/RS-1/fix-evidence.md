# RS-1 证据

- 日期：2026-12-08
- 基线 SHA：`87d6fe7436d7a22f946e13afa0ec20394ceb92d1`（`feat/eaagp001-ontology-skill`，PR #13 合并）
- 本片提交：`8d0c6972cda75bdc98c04071ba922f2a1b2a6028`
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/32
- 工作分支在该提交上快进后再加本片测试。本片开始时工作区停在祖先 `1824527`；`idempotency.ts`、`v1.ts`、`approvals.ts`、`asset-production.ts` 与 `87d6fe7` 无差异。最终测试在快进后的树上重跑。
- 产品行为：未改。没有修改钩子、路由注册或迁移。

## 新增测试

`governance/test/rs1-idempotency-route-lock.test.mjs`，15 条：

| 项 | 断言 |
|---|---|
| U-02 静态 | 六段键表名 `idempotency_record`；前缀恰好是 `/api/v1/assets`、`/api/v1/asset-shares`、`/api/v1/asset-versions`、`/api/v1/knowledge`；幂等表只有 `request_idempotency`、`idempotency_record`、`erp_write_idempotency`；`governance/db` 无 `CREATE TRIGGER` / `CREATE FUNCTION`；`v1.ts` 保留旧钩子并在资产路由返回，且不注册无前缀 `/assets` |
| U-05 文档 | `governance/docs` 不把当前实现写成数据库约束已经挡住改写；生命周期文档仍写触发器未交付；`asset_version.content_digest` 在 `migration-v31.sql` 是可空 `TEXT` |
| U-07 静态 | `approvals` / `approval_decisions` / `approval_nonce` 的写 SQL 只出现在 `sec-approvals.ts`、`sec-approval-kinds.ts`、`action-execution.ts`；`sec-approval-kinds.ts` 无 SQL；decide 路由在 `sec-approvals.ts`；`approvals.ts` 与 `v1.ts` 不注册该 decide 路由 |
| U-02 同键同体 | 200，响应头 `x-idempotency-replayed: true`，不写 `request_idempotency` |
| U-02 异体 | 409 `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`，第二次不入库 |
| U-02 进行中 | 409 `IDEMPOTENCY_IN_PROGRESS`，不执行第二次写入 |
| U-02 他租户同键 | 各自 200，无重放头，响应体不是对方的首响应，两条 `idempotency_record` |
| U-02 旧键 | 409，`legacyState=LEGACY_QUARANTINED`，记录 `FAILED_FINAL`，不回放旧响应，不创建资产 |
| U-02 非资产 POST | `POST /api/v1/roles` 同键异体仍回放首响应，无 `x-idempotency-replayed`，只写旧表，第二个 role 不创建 |
| U-01 路由 | 同时就绪：`GET/POST /assets`，`GET/POST /api/v1/assets`，`POST /api/v1/asset-shares`，`GET /api/v1/asset-audit-events`。只挂 `v1` 与身份路由时没有无前缀 `/assets` |
| U-01 无成员 | 403 `TENANT_MEMBERSHIP_REQUIRED`，`share_grant` 不增加 |
| U-01 他租户 share | 404 `ASSET_VERSION_NOT_FOUND`，`share_grant` 不增加 |
| U-05 L1 API | 属主与非属主再提交同一版本都是 409 `ASSET_VERSION_ALREADY_EXISTS`，`content_digest` 与 schema 不变 |
| U-05 库 | 直接 `UPDATE asset_version.content_digest` 成功（`rowCount=1`），`asset_version` 上没有用户触发器 |
| U-07 负向 | 非审批人 `POST /api/v1/approvals/:id/decide` 为 403 `AUTHZ_DENIED` |

## 命令与结果

Node `v24.19.0`（`C:\Program Files\nodejs`）。数据库是本机一次性 Docker `postgres:16`，容器 `rs1-idem-pg`，`127.0.0.1:55498`，库 `rs1_lock`。不是生产库，没有跑生产迁移。

在 `governance/`：

```text
node --import tsx --test --test-concurrency=1 --test-timeout=120000 test/rs1-idempotency-route-lock.test.mjs
```

环境变量 `RS1_DATABASE_URL=postgres://mfg:mfg@127.0.0.1:55498/rs1_lock`。

快进到 `87d6fe7` 并重建空库后的结果：15 pass，0 fail，0 skipped。`duration_ms` 4495.9029。

## 负向用例

| 用例 | 状态码 | 错误码 |
|---|---|---|
| 他租户同键 | 200（独立记录） | 无。响应头没有 `x-idempotency-replayed`，响应体不是本租户首响应 |
| 无租户成员资格创建 share | 403 | `TENANT_MEMBERSHIP_REQUIRED` |
| 他租户创建 share | 404 | `ASSET_VERSION_NOT_FOUND` |
| 非审批人 decide | 403 | `AUTHZ_DENIED` |
| 非属主改冻结内容 | 409 | `ASSET_VERSION_ALREADY_EXISTS` |
| 非资产 POST | 200 首响应 | 旧表 `request_idempotency`，不进 `idempotency_record` |

## 与 rebase §3.3 / §4 的对照

未发现需要另开修复、也未在本片改钩子的行为差。下面三条是对照时核对过的现状，测试按代码已经对齐的语义锁住：

1. 他租户创建 share 返回 404 `ASSET_VERSION_NOT_FOUND`，不写 `share_grant`。这是资产 scope 的存在性隐藏，与 S1 跨租户读一致。无成员资格才是 403。rebase U-01 没有要求他租户必须 403。
2. API 拒绝改写已冻结版本。直接 SQL 仍能改 `content_digest`，`governance/db` 没有触发器或函数。生命周期文档写明不可变触发器未交付。`migration-v31.sql` 的建表注释写了 immutable content，列本身是可空 `TEXT`，没有约束。本片不改迁移。
3. SEC 创建与 decide 在 `sec-approvals.ts`，种类在 `sec-approval-kinds.ts`（无 SQL）。`action-execution.ts` 只是既有消费写者（把审批标为 CONSUMED），白名单与 `sec-approvals-boundary.test.mjs` 相同。`approvals.ts` 不写这三张 SEC 表。本片不改 `approvals.ts`。

## 明确未跑

- 契约脚本 `run_validation.py` 与 `cross-domain-joint-review-check.py`：NOT RUN。
- `governance` 全量 `npm test`：NOT RUN。本片只跑上面这一文件。
- 生产、窗口 SQL、真实节点：未碰。
- legacy `/assets` 的 deprecate/410、`approvals.ts` 的 410、L2 触发器：未做。
