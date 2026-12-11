# DSH 版本锁定与触发能力禁用（TC-SEC-03 / TC-SEC-01）

- 文档状态：**REVISED / IMPLEMENTED（2026-11-13）**；Human 已批准方案 A，GW lock 已改 0.2.2-rc.1；SEC 侧实现与断言已完成。
- 任务来源：`decisions/decision-log-2026-11-13.md` §版本口径（L101）、`task-cards-2026-11-13.md` TC-SEC-01、Lead 2026-11-13（TC-SEC-03）。
- 依据：四项实测 `decisions/four-experiments-2026-11-13.md`（DSH **0.2.2-rc.1**，T-1～T-4 全 PASS）、`decisions/evidence-2026-11-13/raw/summary.json`、现行锁定配置 `node-agent/config.env`、`node-agent/resident.env`、`node-agent/README.md`、`node-agent/node-agent.mjs`（默认 `0.2.1-rc.2`）、DSH 安装包清单（`@deepseek-ai/dsh-schedule`、`@deepseek-ai/dsh-tool-schedule`）。
- 边界：本文件给**锁定决策、证据、断言规格与工程改动清单**；实际改配置/写 CI/跑升级断言属 **SEC Developer 执行**，本轮 **NOT RUN**（未改生产代码/环境变量/CI）。

## 1. 事实核对

| 项 | 事实 | 证据 |
|---|---|---|
| 实测版本 | **DSH 0.2.2-rc.1**（内置 Node 24.21.0） | `four-experiments-2026-11-13.md` §环境；`raw/summary.json` |
| 现行锁定 | **0.2.1-rc.3**（`DSH_RUNTIME_VERSION`） | `node-agent/config.env`、`resident.env`；`README.md` |
| 代码默认 | `node-agent.mjs` 默认 `0.2.1-rc.2`；单测也用 rc.2 | `node-agent/node-agent.mjs` L451；`test/artifact-contract.test.mjs` L41/L48 |
| 本机安装 | `dsh --version` → **0.2.2-rc.1** | 本轮只读执行 `dsh.cmd --version`（见命令输出记录） |
| 触发器 | DSH 包含 `@deepseek-ai/dsh-schedule`、`@deepseek-ai/dsh-tool-schedule`；`webhook` 未找到同名插件包（按工具名处置） | 安装包清单；app.asar 插件清单 |

**结论**：锁定与实际/实测不一致，必须定锁；否则"实测通过"无法归因到被锁定版本。

## 2. 锁定决策：采用方案 A（**Human 2026-11-13 已批准**）

**决定：锁定 `0.2.2-rc.1`**。理由：

1. 四项实测（T-1～T-4）均在该版本完成并通过；方案 B 会使"实测通过"与生产锁定脱节。
2. 0.2.1-rc.3 未完成同口径四项实测；继续锁旧版本等于把结论建立在未测版本上。
3. 改动面小：仅锁版本号 + 复测回归 + CI 断言；不涉及业务代码。
4. 与 TC-SEC-01 升级断言联动：**版本号单一来源**，CI 同时校验"安装版本 = 锁版本"与"禁用能力未被重新带入"。

**执行条件（必须同时满足）**：

- 将下列位置的版本统一为 `0.2.2-rc.1`：
  - `node-agent/config.env`、`node-agent/resident.env`（`DSH_RUNTIME_VERSION`）
  - `node-agent/node-agent.mjs` 默认值（`?? '0.2.2-rc.1'`）
  - `node-agent/README.md`（默认值/示例）
  - `node-agent/test/artifact-contract.test.mjs`（fixture 版本）
- 按 0.2.2-rc.1 复跑既有集成/回归（至少：`npm test -- --filter node`、权限生效、artifact 加载、Ready 证据）；
- CI 断言：版本 = 锁版本，且禁止触发器未被启用；
- 若复测失败：回退方案 B（结论仅对 0.2.2-rc.1 成立，0.2.1-rc.3 另测），不得静默改锁。

> **Human/Manager 确认点**：方案 A 是 SEC/GW 建议；最终由 Human 确认版本冻结。本文件不声称已获批准。

## 3. TC-SEC-01 触发能力禁用规格

### 3.1 目标

节点 DSH **不暴露** `schedule`、`tool-schedule`、`webhook` 三类能力；DSH 升级若重新带入 → **CI 失败**，不允许静默恢复。

### 3.2 禁用位置（纵深防御）

| 层 | 改动（建议） | 说明 |
|---|---|---|
| DSH patch | 在 `node-agent.mjs` 的 `dshSecurityPatch()` 增加禁用的插件行：`schedule` / `@deepseek-ai/dsh-schedule`、`tool-schedule` / `@deepseek-ai/dsh-tool-schedule`；若存在 webhook 插件则同样禁用 | 与现有 session 日志/持久化禁用同一机制；`disabled: true` |
| PEP | `permission-pep` 增加**内置触发工具默认拒绝**：`schedule`、`tool-schedule`、`webhook`（不依赖岗位策略） | 即使插件被升级带回，工具调用仍被本地 PEP 拦截；同时记录 deny 证据 |
| 部署/配置 | 节点安全配置显式列出禁止能力；启动自检失败即拒绝启动 | 防止 patch 被覆盖/绕过 |
| 断言 | 升级断言测试（见 §3.3） | CI 门禁 |

> `webhook` 未发现同名 DSH 插件包，按**工具名**在 PEP deny 列表处置；若后续升级出现同名插件，断言测试按插件清单将其纳入禁止集合。

### 3.3 升级断言测试（CI 规格）

新增 `node-agent/test/dsh-security-baseline.test.mjs`（建议）或并入现有 `artifact-contract.test.mjs`：

1. `runtimePatch(payload)` 输出中，`schedule`、`tool-schedule`（以及存在的 webhook）对应行 `disabled: true`；
2. `permission-pep` 激活时，`visibleTools` 不含 `schedule`/`tool-schedule`/`webhook`；调用时返回 deny 且有审计事件；
3. **版本断言**：`dsh --version`（或 `DSH_RUNTIME_VERSION`）严格等于锁定常量 `DSH_LOCKED_VERSION = '0.2.2-rc.1'`；
4. **升级回归**：读取安装包插件清单，若出现 `schedule|tool-schedule|webhook` 且未被禁用/拒绝 → assert fail（防升级静默带入）；
5. 失败信息必须包含：实际版本、锁版本、未覆盖的触发器名、建议动作（更新 deny 列表或回退版本）。

### 3.4 验收

- [ ] 节点 DSH 不暴露三类能力（启动自检 + 实际工具列表）
- [ ] CI 断言纳入（版本 + 禁用能力）
- [ ] 锁版本单一来源（env/默认/fixture/文档一致）
- [ ] 0.2.2-rc.1 复测记录（至少既有回归 + 权限/artifact/Ready）

## 4. 与 TC-SEC-02 / TC-PD-SEC-01 的关系

- 本卡只解决"版本口径/触发能力"；资源吊销双人复核（P05/P11/R-05）见 [13-resource-revocation-and-incident-design.md](./13-resource-revocation-and-incident-design.md)。
- 版本锁定变更时，TC-SEC-01 的断言与资源吊销无关；但二者同属 SEC/GW 安全基线，需在同一次发布检查中一起跑。

## 5. NOT RUN / 待执行（工程侧）

- **已改**：`node-agent/config.env`、`resident.env`、`config.env.example`、`resident.env.example`、`node-agent.mjs` 默认、README、fixture；`dshSecurityPatch()`；`permission-pep` guard；`scripts/regression.mjs`；新增断言测试。
- **已跑**：node-agent 33/33；governance 版本断言 5/5；`DSH_VERSION=0.2.2-rc.1` PASS；SEC 资源吊销测试 7/7。
- **仍 NOT RUN**：生产 DSH 升级演练、远端 CI 流水线、真实资源吊销执行/级联、生产部署验收。
- 未 commit/push。

## 6. 待确认

| # | 事项 | 决策人 |
|---|---|---|
| V-1 | 锁定 0.2.2-rc.1（方案 A）是否批准 | Human/Manager |
| V-2 | `webhook` 按工具名 deny 是否足够（无同名插件包） | SEC/GW + Architect |
| V-3 | 升级断言放入现有 node-agent 测试还是独立 CI job | Manager/QA |
| V-4 | 0.2.2-rc.1 复测范围（仅既有回归 vs 四项实测重跑） | RUN/SEC |

## 7. 实施记录（2026-11-13，已执行）

| 项 | 结果 | 证据 |
|---|---|---|
| Human 批准方案 A | ✅ `0.2.2-rc.1`；GW lock 已更新 | `governance/config/dsh-version.lock` |
| node-agent 版本同步 | `config.env` / `resident.env` / `config.env.example` / `resident.env.example` / `node-agent.mjs` 默认 / README / fixture 均 = `0.2.2-rc.1` | 文件内容 |
| DSH 触发器禁用 | `dshSecurityPatch()` 增加 `schedule`、`tool-schedule`（disabled）；`webhook` 由 PEP 工具 deny/guard 兜底 | `node-agent/node-agent.mjs`；`bundles/permission-pep/index.js` |
| 升级断言 CI | 新增 `node-agent/test/dsh-trigger-guard.test.mjs`：lock=env、禁用行、PEP 拒绝三类；`governance/test/dsh-version-lock.test.mjs` 校验 env=lock；`scripts/regression.mjs` core 增加 `test:dsh-version` | 测试文件 |
| 测试结果 | node-agent：**33/33 PASS**；governance 版本断言：**5/5 PASS**（含 env=lock）；`DSH_VERSION=0.2.2-rc.1` 断言 PASS | 本机执行 |
| QA P1-4 修复 | 禁止触发器合并进 `tools.restrict({deny})`，并从 `visibleTools` 过滤；测试断言 `visibleTools=[read]` + deny 含三类 | `bundles/permission-pep/index.js`；`dsh-trigger-guard.test.mjs` |
| 实际 DSH 版本 | `dsh --version` = `0.2.2-rc.1` | 本机执行 |
| 全量 governance 测试 | SEC/版本相关 PASS；全量 governance 89/97，8 个失败在 `task-run-review.test.mjs`（TC-RUN-03/09 并行改动，非 SEC） | 测试输出 |

**仍 NOT RUN**：真实生产发布环境的 DSH 升级演练、CI 远端流水线、生产部署验证；本地测试为静态/集成级证据。
