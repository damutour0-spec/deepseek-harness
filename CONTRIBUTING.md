# 贡献与集成流程

## 1. 建立任务卡

任务卡至少包含：目标、负责目录、排除目录、输入契约、验收命令、证据要求和回滚方式。跨模块变更还需指定唯一集成负责人。

## 2. 分支开发

- 从受保护的 `main` 创建短生命周期分支：`feat/<domain>-<summary>`、`fix/<domain>-<summary>` 或 `chore/<domain>-<summary>`。
- 一个分支只承载一个可审查目标，避免同时修改无关联模块。
- 并行 Agent 使用独立 worktree／分支，不共享同一工作目录写入。
- 不直接向 `main` 提交，不自行合并其他工作流分支。

## 3. 同步契约与文档

- API、数据库、事件、Artifact、权限和发布协议变更：先更新 ADR 与契约，再改生产者和消费者。
- 新模块、接口、schema、资产和脚本必须同步 `docs/`。
- 保留历史验收记录，新结果追加或更新当前状态，不改写历史事实。

## 4. 验证

```powershell
npm ci --prefix governance
npm ci --prefix console
npm test
```

可根据改动范围先运行 `npm run test:core` 或 `npm run test:ui`，但集成前必须通过完整 `npm test`。测试端口冲突和证据位置见 `docs/测试与CI.md`。

## 5. 审查与合并

PR 必须说明：改动范围、负责目录、契约影响、测试证据、未覆盖项和回滚方式。安全、数据迁移和发布协议变更需要对应模块负责人审查；只有集成负责人可以执行合并。

建议提交格式：`type(scope): summary`，例如 `test(console): isolate browser regression`。该格式用于提高可读性，不替代审查和测试。
