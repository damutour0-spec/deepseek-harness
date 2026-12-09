# RS-3 静态护栏

- 角色：Full-stack Developer。
- 日期：2026-12-09。
- 基线：`feat/eaagp001-ontology-skill` @ `dd7c83059f0b57a96aba7428c6a113fed10630b6`。
- 分支：`damutour0-spec/rs-3-static-guard`。
- 提交：`dc4f1e1cb50881452c1997444a2aaa5474f72cf6`。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/37
- 状态：IMPLEMENTED。不是 VERIFIED，不是 ACCEPTED。测试通过不是 Human 验收。
- 依赖：无。与 RS-2 并行。未改 `ui-preview.md` 及其测试。

## 范围

静态检查，不改产品行为。覆盖 slices-plan 的 RS-3（U-03、U-04、U-06），并锁住未登记 Action 字面量与架构注记条数。

- 新 SQL 必须出现在 `governance/db/migrations.mjs`。按 `migrate-up.mjs` 的规则去掉 `--` 后再看分号切分，不得含函数体或 `DO $$`。
- `npm test` 只收集 `governance/test/*.test.mjs`。`tsconfig` 的 `include` 保持 `src`。不把测试放进 `src/**/__tests__`。
- 本体术语、schema 导入、tool 绑定、skill 回归夹具、`share_grant`、v45–v47 的依赖/影响/变体/候选不得再 `CREATE TABLE`。`share_grant` 的源码插入点只留在 `assets/share-grant-service.ts`。
- `governance/src` 里新的 `action:` 字面量，以及 001 调用根目录里的 Action 字面量，必须能在 `action-registry.json` 解析。未登记的名字逐个点名。
- 架构文 `rs0-registry-citation` 的条数等于注册表现数。断言从 JSON 读取，不写死 188 或 49。

## 禁止

不改 schema，不改 `asset-production.ts`，不改 `action-registry.json`，不新建表，不改 PEP enforce 开关，不改 `migrate-up.mjs`，不跑生产，不改 `ui-preview.md`。

## 验收

见 `fix-evidence.md`。
