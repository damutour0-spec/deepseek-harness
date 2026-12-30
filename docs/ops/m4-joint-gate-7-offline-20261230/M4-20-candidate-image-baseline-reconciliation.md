# M4-20：B6 统一候选治理镜像构建与发布基线收敛/对账包（E0 纯离线对账）

> **边界声明**：本交付包为 **100% 纯离线只读 git 对账与构建收敛方案**；**未执行任何 `docker build`/`docker push`/`docker tag`、未连接宿主机、未替换生产镜像 `830ec81c…`、未伪造任何新候选镜像 digest**。真实候选镜像构建与 digest 固化标记为 **`NOT RUN（待 Owner 批准独立构建窗口）`**。

## 1. 原盘点条款
- **来源**：`01-M4-JOINT-GATE-RECONCILIATION-READONLY.md` §1 `M4-20`、§2.6.2。
- **原缺口**：当前跨线并存四代代码/镜像基线（生产 `830ec81c`、B-3 `43d4638d`、W4-B `0e635180`、主线 head `7f4b7b0e`→`c80f51e5`），Joint Gate B6 缺少统一冻结 commit → 单一候选治理镜像 digest 的收敛映射与验证清单。

## 2. 四代基线精确谱系与逐段 `git diff` 实证（截至 `c80f51e5`）

| 世代 | 角色 | Git Commit SHA | 镜像 Tag / Digest | 迁移数 / 末项 | 相对上一代的关键运行代码变化（实测 `git diff --stat`） |
|---|---|---|---|---|---|
| **Gen 0** | **生产现网 & 不可变回滚锚点**（10.0.6.185，W3-B 后 `eaagp_app`） | `407bc564aab01c3b046a208ead8c23e9365dca65`（PR #161） | `deploy-governance:window1-407bc56-20261225`<br>`sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917` | **88**（`migration-v82-runtime-assignment-grant-unique.sql`） | 基线锚点；全程严禁替换、重打 tag 或改动 |
| **Gen 1** | **Wave 2 B-3 attempt4 候选 LAB 镜像** | `ad240d5fbbf9b6ca0e3d93848b4b5629879ab1c1`（runner `86ac1114` PR #196） | `deploy-governance:wave2-lab-ad240d5-20261227`<br>`sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5` | **88**（v82，**0 迁移变化**） | `407bc56..ad240d5`：20 文件（`governance/src` 13 文件 + `node-agent` 2 运行文件 + 4 测试/1 README）：合入 PR #164/#166（CONTEXT metadata 白名单/错误码）、PR #170（QMS 6 字段）、PR #172（ERP 写门 6 字段）、PR #174（路由 PEP 非 Grant DENY）、PR #178（`context.provider.v1`）、PR #180（admin `tenantIds:[]` fail-closed） |
| **Gen 2** | **Wave 4 W4-B F6 attempt3 候选 LAB 镜像** | `611b85aae8eaa72b1f407e046e01d5b403f53f48`（PR #198；runner `7f4b7b0e` PR #199） | `deploy-governance:wave4-lab-611b85aa-20261229`<br>`sha256:0e6351809156844ec5168b047dc3c1d0b783e5308233eebb19e24c7a0d2459b8` | **88**（v82，**0 迁移变化**） | `ad240d5..611b85aa`：5 文件（`governance/src/integrations/erp-mcp-http.ts`、`node-agent/erp-mcp.mjs`、`node-agent/node-agent.mjs` + 2 测试）：合入 PR #198（D-W4B-F7 选项 A，ERP 真实 DSH 路径 6 字段非空 `runtimeActor`）；`611b85aa..7f4b7b0e` 仅改 W4-B 离线脚本/合约（**0 运行代码变更**） |
| **Gen 3** | **当前主线 HEAD（含 PR #200–#203）** | `c80f51e5ba8cebc20e3dc372b93b7cff1502889b`（PR #203） | **NOT BUILT / NOT RUN**（待本 PR 及冻结决策后按流程单窗构建，严禁伪造 digest） | **89**（新增 **`migration-v83-prb-im-websdk-pad-phase1.sql`**，PR #201） | `7f4b7b0e..c80f51e5`：42 文件（+10,804 / -63）：合入 PR #200（`pr-a-dag-runner-phase1`：`node-agent/dag-*.mjs`、`governance/src/fleet-v1.ts`/`task-definition.ts`）、PR #201（`pr-b-im-websdk-pad-phase1`：`governance/src/im/*`/`embed/*`/`pad/*`/`readonly-facade.ts` + **v83 迁移**）、PR #202/#203（多 Bot 治理文档） |

> **关键对账发现（v82 → v83 迁移增量）**：
> - `830ec81c` / `43d4638d` / `0e635180` 三代镜像共享同一 **88 项迁移（v82）** 数据库结构；
> - `c80f51e5` 因 PR #201（`6dca49cd`）新增了 **`governance/db/migration-v83-prb-im-websdk-pad-phase1.sql`**（总计 **89 项迁移**）；
> - 本 PR（M4 Joint Gate 7 项离线闭环）在 `c80f51e5` 上仅新增 `governance/src/pep.ts` 1 处防御性守卫/错误日志增强 + 测试/文档，**0 新增数据库迁移**（保持 89 项 / v83）。

## 3. 统一候选治理镜像离线收敛方案（待 Owner 批准构建）

### 3.1 候选冻结 Commit 选择矩阵（供 Manager / Owner 裁决）
| 候选路径 | 冻结 Commit 来源 | 迁移基线 | 优缺点与适用范围 |
|---|---|---|---|
| **方案 A（推荐：全量对齐主线）** | 本 PR 合入 `feat/eaagp001-ontology-skill`（并同步 PR #1 CI 修复）后的单一冻结 commit `<FROZEN_SHA>` | **89 项（v83）**（在隔离 LAB PG16 恢复 `current-20261225.dump` 后增量执行 `v83` 1 条迁移） | 唯一包含 PR #198 + PR #199 + PR #200 + PR #201 + 本 PR（M4-03/04/14/16/18/20/21）的全部安全与测试基线；消除所有跨线代码漂移；隔离库增量演练 v83 同时提供迁移验证证据 |
| **方案 B（最小 M4 冻结切片）** | 仅基于 `0e635180`（`611b85aa`）继续作为 M4 Joint Gate 治理镜像，不含 PR #200/#201/v83 与本 PR `pep.ts` 防御守卫 | **88 项（v82）** | 无需新构建镜像与 v83 迁移演练；但与 `c80f51e5` 主线及 PR #174 obs 2 防御加固存在基线漂移，不符合 `ACX-XREG-01` 同 commit 要求 |

### 3.2 获批后唯一候选镜像构建与核验清单（NOT RUN，零提前执行）
1. **前置门禁**：
   - 目标冻结 commit `<FROZEN_SHA>` 在 GitHub CI 三作业（`regression`、`governance-node24`、`node-pkg-lf-refreeze`）**100% 全绿**；
   - PR #1 DIRTY 冲突（`.github/workflows/regression.yml`）与 `item228` 1/256 flake 已修复合入；
   - W3-C 24h 稳态观察期与 `node.win.1` 72h 保留期均已安全满期，零并发冲突；
   - 取得 Owner 书面 L1/L2 批准（明确仅构建隔离 LAB 候选镜像，绝不触碰生产 `830ec81c` 与生产容器）。
2. **命名与不可变标签规范**：
   - 唯一候选 Tag：`deploy-governance:m4-joint-gate-<SHORT_SHA>-<YYYYMMDD>`；
   - 严禁覆盖/重打 `deploy-governance:window1-407bc56-20261225`（`sha256:830ec81c…`）、`deploy-governance:wave2-lab-ad240d5-20261227`（`43d4638d…`）、`deploy-governance:wave4-lab-611b85aa-20261229`（`0e635180…`）；
   - 构建参数记录：`--no-cache`（或锁定基础镜像 digest）、`SOURCE_COMMIT=<FROZEN_SHA>`、镜像 ID（`docker image inspect --format '{{.Id}}'`）、内置 Node 版本、`/app/dist` 校验摘要。
3. **构建后强制校验项（进 B6 联合对账前必须全绿）**：
   - `docker inspect` 确认生产 4 容器锚点（`deploy-caddy-1`/`deploy-governance-1`/`deploy-nats-1`/`deploy-postgres-1`）Image/StartedAt/RestartCount 零变化且 `healthz === 200`；
   - 在 `--network none` 下核对镜像内 `node -v`、`migrations.mjs` 计数（89/v83）与 `/app/dist/pep.js` 包含 `!result.failure && result.decision`；
   - 离线验证 `governance/config/dsh-version.lock`（`0.2.2-rc.1`、`EXACT_LOCK`）与 tarball SHA256 `ad21968a…` 一致；
   - 将实测新候选镜像 ID 写入 B6 Joint Gate `provenance-lock.json` 并通过 `--governance-image-tag` / `--governance-image-id` 传入更新后的 `w4b-dsh-harness.mjs`（M4-14 已就绪）。

## 4. 证据等级、未覆盖边界与残余事项
- **证据等级**：**E0（纯离线 git 谱系与差异对账 + 收敛方案）**。
- **未覆盖边界**：
  - 真实 Docker 构建与新候选镜像 digest 产出为 **`NOT RUN`**（需 Owner 书面批准构建窗口；本文绝不伪造 digest）；
  - 生产现网治理容器继续运行 `830ec81c…`，本方案不涉及任何生产升级或替换。
- **验收标准**：四代基线 commit/digest/迁移数（88→89）与 `git diff` 逐段实测一致（`m4-21-joint-gate-reconciliation.test.mjs` 断言 `migrations.length === 89` 且锚点不变），零 Docker/host 操作，零伪造 digest。
