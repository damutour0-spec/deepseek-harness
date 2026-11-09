# 贡献与集成流程

## 1. 建立需求与 Task Order

- 在 `docs/requirements/` 确认或新增 Requirement ID，明确业务目标、范围和最低验收条件。
- 从 `.tasks/templates/task-order.md` 创建任务，至少包含 Demo、目标、负责/排除目录、输入契约、验收命令、证据和回滚方式。
- Task Order 经 Human 审批后才进入 `READY`；跨模块变更必须指定唯一 Manager／集成负责人。

## 2. Full-stack 分支开发

- 从受保护的 `main` 创建短生命周期分支，建议 `feature/<task-id>-<summary>` 或 `fix/<task-id>-<summary>`。
- 一个分支只承载一个可审查的完整业务切片，避免同时修改无关联模块。
- Full-stack Developer 对任务涉及的 UI、API、Service、DB、权限、安全、联调、测试、文档和 Demo 负责，不按技术层转交剩余责任。
- 并行 Agent 使用独立 Worktree／分支，不共享同一工作目录写入；同一核心文件原则上串行。
- 不直接向 `main` 提交，不自行合并其他工作流分支。commit、push、合并和发布需要所有者明确授权。

## 3. 同步契约与文档

- API、数据库、事件、Artifact、权限和发布协议变更：先更新 ADR 与契约，再改生产者和消费者。
- 新模块、接口、schema、资产和脚本必须同步 `docs/`；需求或验收变化同步 Requirement ID 与 Task Order。
- 保留历史验收记录，新结果追加或更新当前状态，不改写历史事实。

## 4. 验证与交付

```powershell
npm ci --prefix governance
npm ci --prefix console
npm test
```

可根据改动范围先运行 `npm run test:core` 或 `npm run test:ui`，但集成前必须通过完整 `npm test`。测试端口冲突和证据位置见 `docs/测试与CI.md`。

Developer 完成自测后使用 `.tasks/templates/task-completion-report.md` 提交验收；未执行命令标记 `NOT RUN`，不得用 Mock、截图或模拟外部系统替代强制验收。

## 5. 独立审查与集成

- QA 使用 `.tasks/templates/qa-review-report.md` 独立复验需求、Demo、质量、权限、测试和证据边界。
- Manager 负责跨模块契约、兼容性、完整回归和集成验收；单个 Developer 自测通过不等于可集成。
- PR 必须说明 Requirement ID、改动范围、负责目录、契约影响、测试证据、未覆盖项和回滚方式。
- 安全、数据迁移和发布协议变更需要对应专项审查；只有集成负责人在获得授权后执行合并。
- Human 完成最终业务验收后任务才能进入 `ACCEPTED`。

建议提交格式：`type(scope): summary`，例如 `test(console): isolate browser regression`。该格式用于提高可读性，不替代审查和测试。
