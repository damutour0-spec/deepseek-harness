# Task Order

## 1. 基本信息

- Task ID：CI-REGRESSION-FIX
- Title：主线 regression CI 修复
- Status：IN_PROGRESS
- Priority：P0（主线 `feat/eaagp001-ontology-skill` 的 regression 已连续失败）
- Requirement IDs：无新需求。修复基线既有回归失败，不引入功能。
- Background：近期文档 PR 的 regression 与基线 run 47030250856 失败签名一致（`not ok 286/287` TC-FLT-02、`826–836` QMS_DB、缺列 `tool_state_sync_failed_at` / `runtime_session_ref`，合计 11 失败 + 11 取消）。失败在基线分支上独立复现，不是某个新文档 PR 引入。
- Objective：在主线 HEAD 上复现、定位并修复这些回归。不得删除用例、降低断言或隐藏失败。确属本机环境限制的项写入证据，不在测试里静默跳过。
- Human Approver / Approval Date：本任务已授权 commit / push / 开 PR 到 `feat/eaagp001-ontology-skill`；禁止生产操作、禁止合并。
- Manager / Integration Owner：Orca coordinator `orca_session_id:290fab1c-5063-49e0-8c6f-e7450e72e484`
- Developer / Execution Platform：Full-stack Developer（Grok），Orca worker `orca_session_id:c1f67bad-5a25-4642-9022-e4342126fac7`
- Base Commit / Branch / Worktree：基线 `origin/feat/eaagp001-ontology-skill` @ `fdc84d8`；分支 `ci-regression-fix`；Worktree `C:/Users/刘国良/orca/workspaces/deepseek harness/ci-regression-fix`

## 2. Demo Scenario

- 用户与前置条件：干净 checkout、Node 24（CI 为 Node 22）、隔离 PostgreSQL。不连接生产库。
- 演示步骤：按根 README 与 `docs/测试与CI.md` 执行 `npm test`（或先 `npm run test:core`）。
- 预期可见结果：governance 单元测试不再出现上述 11 失败 + 11 取消。TC-FLT-02 取消返回 200；QMS 超时用例在 deadline 内失败返回而不是取消同文件；ReleaseManifest 签发产出 `KNOWLEDGE` 而不是历史 `KB`。
- 需要证明的权限、持久化或运行事实：取消写入 `CANCEL_REQUESTED` 且不伪造 `runtime_session_ref`；知识版本必须已发布并有唯一 PUBLISHED index build 才能进入新清单。
- UI / Demo / 文档参考：`.tasks/in-progress/CI-REGRESSION-FIX/fix-evidence.md`

## 3. Task Checklist

- [x] 复现基线失败签名（CI run 47030250856 + 本机可运行子集）
- [x] 修复 TC-FLT-02 夹具缺列
- [x] 修复 QMS 查询超时定时器在空闲事件循环中不触发
- [x] 修复 ReleaseManifest 夹具仍按历史 KB 路径签发
- [x] 复验可在本机执行的子集，并在隔离 Postgres 上核对两条数据库路径
- [x] 证据文档
- [ ] PR CI 全量回归（本机 Windows 账户名无法启动 embedded-postgres，见 fix-evidence NOT RUN）

## 4. 技术边界

- 主责目录：`governance/src/integrations/qms-mysql-adapter.ts`、`governance/test/flt-tool-cancel.test.mjs`、`governance/test/skill-manifest.test.mjs`、`governance/test/skill-manifest-pg.test.mjs`、`governance/scripts/asset-production-smoke.mjs`、`governance/scripts/context-studio-smoke.mjs`、`governance/scripts/chain-smoke.mjs`、`governance/scripts/fleet-smoke.mjs`、`governance/scripts/ui-fixture.mjs`、`governance/scripts/session-lease-fixture.mjs`、`governance/scripts/test-runtime.mjs`、`governance/scripts/test-ui-runtime.mjs`、`console/scripts/validate-assets.mjs`、`console/scripts/validate-asset-production.mjs`、本任务档案
- 禁止修改目录：生产数据、生产迁移执行、无关重构
- 共享文件：未改 `governance/src/index.ts`、`v1.ts` 或共享测试配置。生产代码只改 QMS deadline 定时器的引用计数
- 允许变化的 API / Schema / 事件 / Artifact / 权限：无契约变更。数据库迁移文件未改；测试夹具补上代码路径已经依赖的列与已发布知识构建
