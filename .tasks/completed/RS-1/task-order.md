# RS-1 幂等与路由锁

- 角色：Full-stack Developer
- 日期：2026-12-08
- 基线：`feat/eaagp001-ontology-skill` @ `87d6fe7436d7a22f946e13afa0ec20394ceb92d1`
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/32
- 状态：IMPLEMENTED。不是 VERIFIED，不是 ACCEPTED。测试通过不是 Human 验收。
- 目标：用测试锁住已经对齐的 U-01、U-02、U-05 L1、U-07，防止后续切片再引入第二套协议。

## 范围

- 新增 `governance/test/rs1-idempotency-route-lock.test.mjs`。
- 证据在本目录。
- 不改 `idempotency.ts`、`v1.ts`、`approvals.ts`、`asset-production.ts`、schema 或迁移。

## 禁止

第二张幂等表；替换非资产 POST 的旧钩子；在 `v1.ts` 再注册无前缀 `/assets`；把 legacy `/assets` 的 deprecate/410 并进本片；改 `approvals.ts`；L2 触发器、函数、RLS、GRANT；改 runner 以支持 `DO $$`。

## 验收

见 `fix-evidence.md`。契约脚本 NOT RUN。不部署，不连生产库。
