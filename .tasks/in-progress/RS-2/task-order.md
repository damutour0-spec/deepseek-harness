# RS-2 ShareGrant 三层一致（A-1）

- 角色：Full-stack Developer
- 日期：2026-12-09
- 基线：`feat/eaagp001-ontology-skill` @ `dd7c83059f0b57a96aba7428c6a113fed10630b6`（RS-0、RS-0-F1、RS-1 已合并）
- 分支：`damutour0-spec/rs-2-sharegrant`
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/36
- 状态：IMPLEMENTED。不是 VERIFIED，不是 ACCEPTED。测试通过不是 Human 验收。
- 依据：`slices-plan.md` 的 RS-2 与 A-1。本工作区没有 `slices-plan.md`；定义取自规划工作区 `rebase-slices-plan` 的 `.tasks/in-progress/REBASE-SLICES-PLAN/slices-plan.md`，以及 `.tasks/review/EAAGP-001/implementation-slices.md` §15.3 A-1。

## 范围

- `.tasks/review/EAAGP-001/ui-preview.md` 第 91、119、121 行改为只读口径：`ast.version.read` / `ast.content.read`，审计 action 使用 canonical `ast.*`。第 5 节只追加一句，说明这三行已按注记改写。
- 新增 `governance/test/rs2-sharegrant-actions.test.mjs`。直接提交 consume、export 与旧 `asset.*`，断言现有接口拒绝且不写 `share_grant`。
- 证据在本目录。

## 禁止

不扩大 Grant 枚举。不改 `share-grant-service.ts` 写入点。不改 schema。不改 `asset-production.ts`。不改 `pdp.ts`、`route-security.ts`。不改 PEP enforce 开关。不新建表。不夹进 B-1。不跑生产。
