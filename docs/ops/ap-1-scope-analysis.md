# AP-1 发布范围分析（版本范围 / 依赖 / 干净候选 / B0）

- 状态：**分析完成；AP-1 维持 STOP**（不部署、不开窗、不改 `.env.prod`/compose/gate）
- 日期：2026-12-02（Asia/Shanghai）
- 仓库：`E:\work\deepseek harness`；HEAD `af83683`；branch `feat/eaagp001-ontology-skill`
- 生产：治理面 `10.0.6.185`，`deploy-governance-1` 镜像 `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490`
- 关联：[`ap-1-deploy-package.md`](./ap-1-deploy-package.md)、[`d3-change-package.md`](./d3-change-package.md)、[`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md)、[`d1-3-observability.md`](./d1-3-observability.md)

> **一句话结论：`14e3c9c..HEAD` 只有 5 个提交，不等于 AP-1 的真实发布范围；G1-B/G1-OL/D1-3-OBS 都在 `14e3c9c` 之前，已包含在该基线里。生产实际基线是 `2ff2b67`，到 HEAD 共 42 个提交（7 个 governance 代码提交）。其中只有 D3 v64、G-F1、G-F2 三项获批，其余 4 个代码提交（G1-B×2、G1-OL、D1-3-OBS）必须显式授权或剥离。干净候选已建成并通过构建/回归：`ap1-clean` = `92f05d7`，其 `governance/` 相对 `2ff2b67` 恰好只剩 3 项获批变更。**

---

## 1. 结论与决策要点

| # | 结论 | 影响 |
|---|---|---|
| 1 | **`14e3c9c..HEAD` 不是正确范围**：只有 `c46e174`（G-F1）、`3fae4c8`（文档）、`ff8b781`（文档）、`4baac7e`（G-F2）、`af83683`（文档）5 个提交，**没有任何非批准代码提交** | 若用 `14e3c9c` 当“发布起点”，会低估生产 delta 4 个代码提交 |
| 2 | 生产部署基线是 **`2ff2b67`**（`p1-four-eye-deploy-2026-11-30.md` §1/§2：仓库基线 `2ff2b67`，镜像 `1e01f243…`）；到 HEAD **42 个提交**，其中 **7 个 governance 代码提交** | AP-1 的真实代码 delta = 7 个提交，不是 3 个 |
| 3 | 获批目标 = **D3 `54fb132` + G-F1 `c46e174` + G-F2 `4baac7e`**；未获批 = **G1-B `b3a3b5d`/`443e6d3`、G1-OL `2c73c65`、D1-3-OBS `3cf7b0b`** | 从 `4baac7e` 直接构建**必然捆绑**未批准提交（§3/§4） |
| 4 | **干净候选可行**：`ap1-clean` = `92f05d7`（父 `4baac7e`），逐个反向 revert 4 个未批准提交；`governance/` tree `6e359d28…` | 相对 `2ff2b67` 仅 15 个文件：v64 + G-F1 + G-F2（+ `.env.example`/README 文案）；**无 G1-B/G1-OL/D1-3-OBS 代码** |
| 5 | 干净候选验证：`tsc` 0；目标回归 **82/82**；受影响 runtime 回归 **76/76** | 证明剥离后仍可构建、D3/G-F1/G-F2 行为测试通过 |
| 6 | **B0 已备份并校验**：`/opt/eaagp/backups/ap1-b0-20261202T045549Z`；dump `9,621,215 B`、sha256 `362ad573…`；manifest/逐文件 SHA-256 全部 OK | **R1/R2 按 Human STOP 未执行**；B0 不是包定义的“B0 PASS” |
| 7 | 生产状态未改变：镜像 `1e01f243…`、69 迁移、v64=0、`tenant_config` NULL、`.env.prod` `044eb636…`、compose `e9bb19f5…`、healthz 200 | 本分析未部署、未重启、未改 env/compose/gate |
| 8 | 干净候选是**新 SHA**，不是已批准发布物；如采用，必须重新授权该 SHA（含 revert 说明）并重新出镜像指纹 | 不能把 `92f05d7` 当作 `4baac7e` 的替代品直接部署 |

---

## 2. 版本范围：三个不同的“起点”

### 2.1 提交拓扑（线性）

```text
2ff2b67  production baseline (deployed image 1e01f243…, 2026-11-30 14:59 CST)
  │
  ├─ 6a0bab6 … 80b3ea0        docs（四眼部署证据 / G1 评审 / D1-3 评审包）
  ├─ b3a3b5d                 G1-B 端点受众注册表            ← 未批准
  ├─ 443e6d3                 G1-B C2/C3/C5 整改             ← 未批准
  ├─ c274b52, 9247283        Console B-full / B-full-P2      ← 未批准（不在 governance 镜像）
  ├─ 54fb132                 D3 v64 tenant_config            ← 已批准
  ├─ 3cf7b0b                 D1-3-OBS                        ← 未批准
  ├─ 2c73c65                 G1-OL                           ← 未批准
  ├─ 14e3c9c                 docs（四眼真实验收/G-F1 登记）  ← 用户提到的“起点”
  ├─ c46e174                 G-F1                            ← 已批准
  ├─ 3fae4c8, ff8b781        docs
  ├─ 4baac7e                 G-F2                            ← 已批准
  └─ af83683                 docs（G-F2 复评/AP-1 前置包）    ← HEAD
```

### 2.2 三个范围对照

| 范围 | 提交数 | governance 代码提交 | 说明 |
|---|---:|---|---|
| `14e3c9c..HEAD` | **5** | **2**（G-F1、G-F2） | 仅覆盖最后两项；G1-B/G1-OL/D1-3-OBS/D3 已在 `14e3c9c` 的祖先里 |
| `2ff2b67..HEAD`（**生产真实 delta**） | **42** | **7** | 生产基线到 HEAD；AP-1 应按此评估 |
| `4baac7e..HEAD` | 1 | 0 | 仅 G-F2 复评/AP-1 前置包文档 |

> 验证：`git rev-list --count 14e3c9c..HEAD` = 5；`git rev-list --count 2ff2b67..HEAD` = 42；`git merge-base --is-ancestor b3a3b5d 14e3c9c` 为真。

### 2.3 生产基线证据

| 项 | 值 | 来源 |
|---|---|---|
| 部署基线 commit | `2ff2b67` | `docs/ops/p1-four-eye-deploy-2026-11-30.md` §1/§2 |
| 部署镜像 | `sha256:1e01f243…` | 同上 §3；本次 2026-12-02 只读复核一致 |
| 已含代码 | four-eye `2218c1b`、D1-3 relevance `8107fa3`、HTTP resolve 测试 `f84c1b4` | 同上 §1 |
| 未含代码 | G1-B/G1-OL/D1-3-OBS/D3/G-F1/G-F2（`audience-registry.js`、`tenant-config.js`、G-F2 gate 文案均不存在） | `ap-1-deploy-package.md` §0.3；本次只读核对 |

---

## 3. 42 个提交的分类与依赖

### 3.1 governance 代码提交（7 个，按时间）

| # | commit | 类型 | 变更文件（governance/src·db） | 迁移 | 依赖 | 授权 |
|---|---|---|---|---|---|---|
| 1 | `b3a3b5d` | G1-B 端点受众注册表 | `runtime-identity/audience-registry.ts`(新 391)、`global-runtime-auth.ts`(新 158)、`index.ts`、`pep.ts`、`claims.ts`、`fleet-v1.ts`、`gateway.ts`、`delivery/runtime-resolve.ts`、`integrations/erp-mcp-http.ts`、`integrations/qms-mcp-http.ts`、`runtime-identity/index.ts` | **无** | 自身 | **未批准** |
| 2 | `443e6d3` | G1-B C2/C3/C5 整改 | `global-runtime-auth.ts`、`audience-registry.ts`、`audit-input.ts`(新 85)、`pep.ts`、`runtime-identity/index.ts` | **无** | 依赖 #1 | **未批准** |
| 3 | `54fb132` | **D3 v64** | `config/tenant-config.ts`(新 322)、`market/subscription.ts`、`delivery/session-store.ts`、`db/migration-v64…sql`、`db/migrations.mjs` | **v64（expand-only）** | 自身 | **已批准** |
| 4 | `3cf7b0b` | D1-3-OBS | `knowledge/relevance-gate.ts`、`delivery/runtime-resolve.ts`、`index.ts` | **无** | 与 #1 同改 `runtime-resolve.ts`/`index.ts`（文本相邻） | **未批准** |
| 5 | `2c73c65` | G1-OL | `runtime-identity/pep.ts`(+300)、`audit-input.ts`、`audit-throttle.ts`(新 133)、`authority.ts`(新 87)、`global-runtime-auth.ts`、`runtime-identity/index.ts` | **无** | **强依赖 #1/#2** | **未批准** |
| 6 | `c46e174` | **G-F1** | `market/grant.ts` | **无** | 自身 | **已批准** |
| 7 | `4baac7e` | **G-F2** | `market/application.ts`、`market/application-api.ts`、`market/api-common.ts` | **无** | 依赖 G-F1 gate 函数 | **已批准** |

**范围内迁移只有 v64 一个**：`git diff 2ff2b67..HEAD -- governance/db` 仅 `migration-v64-p1-tenant-config.sql`(+37) 与 `migrations.mjs`(+5)；G1-B/G1-OL/D1-3-OBS/G-F1/G-F2 均无 DDL。

### 3.2 非 governance 代码提交（2 个 Console）

| commit | 内容 | 与 AP-1 的关系 |
|---|---|---|
| `c274b52` | Console SEC 双票审批页 + 固定夹具 Listing 页 | **不在 governance 镜像构建上下文**；若 AP-1 同时更新 Console，需单独列范围和授权 |
| `9247283` | Console SEC 审批分页 + withdraw + REJECT 契约单测 | 同上 |

### 3.3 文档/证据提交（33 个）

纯 `docs/`（含 `governance/README.md`、`.env.example` 文案）提交，不改变构建产物运行行为。主要节点：

```text
6a0bab6 992e64d ce40778 7e7a3a6 80b3ea0 2f3fb5d b807cf5 682a971
2f90399 cb28d25 0d2b475 9a6478a ff5b9d5 2b5f190 b9eb468 72d0939
fc8950c bca7719 e201883 3d2dfd6 8501b5a b82a625 67ff0fc cd12536
ac4e485 5d6b7e0 8ee7a39 d55b57b d29408b 14e3c9c 3fae4c8 ff8b781
af83683
```

> `b9eb468` 虽为 docs 提交，但同时给 `governance/test/g1b-hasroute-failclosed.test.mjs` 追加了 23 行；该测试文件由 G1-B 提交引入，随 G1-B 一起回退（§5.2）。

### 3.4 依赖图

```text
b3a3b5d (G1-B registry + global gate)
   └── 443e6d3 (G1-B C2/C3/C5: audit-input / fail-closed hasRoute)
          └── 2c73c65 (G1-OL: pep/audit correlation/throttle/authority)

54fb132 (D3 v64 + tenant-config)        [独立]
3cf7b0b (D1-3-OBS)                     [仅文本上与 G1-B 同改 runtime-resolve/index；无逻辑依赖]
c46e174 (G-F1 gate)                    [独立]
4baac7e (G-F2 gate)                    [依赖 G-F1 的 isMarketGrantEnabled]
```

**结论**：G1-B → G1-OL 是一条强依赖链；不能只摘 G1-OL。D1-3-OBS 与三者无逻辑依赖，但与 G1-B 共享 `runtime-resolve.ts`/`index.ts`，剥离时需按文件回退。

---

## 4. 未批准提交的生产影响

### 4.1 G1-B（`b3a3b5d` + `443e6d3`）

| 维度 | 评估 |
|---|---|
| 功能 | 把全局 `onRequest` 纯 Bearer RIT 门从 `index.ts` 抽到 `global-runtime-auth.ts`；新增端点受众注册表（`{method, path, audience}`），按 Fastify 路由模板为每个请求选**唯一**受众：`/api/v1/runtime/resolve` → `eaagp-runtime-resolve`；gateway/ERP/QMS/心跳 → `eaagp-gateway`；未登记 → `eaagp-gateway` |
| 行为变化（正） | 纯 Bearer（无 mTLS）调用 `POST /api/v1/runtime/resolve` 从“全局门与路由受众互斥、必然 401”变为“可按 resolve 受众放行”（仍走路由级 session/tenant/scope/PDP） |
| 行为变化（风险） | 若生产仍有客户端用 `eaagp-gateway` 受众 token 调 `resolve` → **401 `AUDIENCE_MISMATCH`**；`fleet-v1.ts` 的 token 签发允许调用方在允许集内选 `audience`（L1 边界），令牌受众选择面变大 |
| 启动风险 | `buildGovernanceApp()` 在全部路由注册后断言“注册表 ↔ 路由声明 ↔ 实际路由”；缺失/多余/受众不一致/`hasRoute` 不可用 → **启动失败**（fail-closed）。生产首次以该源启动前必须确认断言通过 |
| 审计 | 受众拒绝写可辨识 DENY（`runtime_audit_event`，`audienceGate`/`shadowFolded`）；C3 对 `resource`/`requestUrl` 做边界 |
| 迁移 | **无** |
| env | **无新增/无必改**；`RUNTIME_IDENTITY_MODE` 保持未设置（shadow）；但“强制隔离”依赖 `enforce`，属 C1 独立授权 |
| 回滚 | 代码回退；无 schema 残余 |
| 生产影响结论 | **中**：正常网关/ERP/QMS 流量预期不变；`resolve` 纯 Bearer 流量与令牌受众选择是新增面；启动断言是新的 fail-closed 停止点。无迁移，回滚只回镜像 |

### 4.2 G1-OL（`2c73c65`）

| 维度 | 评估 |
|---|---|
| 功能 | 受众拒绝审计的会话关联（L3）、`details` 字段顺序/`requestIdTag`（O-1）、未路由路径拒绝限速（20 行/60s，O-5）、`requestUrl`/query 脱敏（O-6）、O-7 记录为应用层 NOT POSSIBLE |
| 行为变化 | **不改变放行/拒绝语义与错误码**；新增 `audit-throttle.ts`、`authority.ts`，改写 `pep.ts`/`audit-input.ts`/`global-runtime-auth.ts` |
| 生产影响 | 仅审计写入形态/量（拒绝突发时限速聚合）与会话关联；不改 auth 决策；无迁移、无 env |
| 依赖 | **强依赖 G1-B**（`global-runtime-auth.ts`/`audit-input.ts`/`pep.ts`）；无 G1-B 不能单独部署 |
| 风险 | 低（审计/可观测性）；但若审计写失败，enforce 下 503 语义不变；shadow 下折叠 |
| 回滚 | 代码回退；无 schema 残余 |

### 4.3 D1-3-OBS（`3cf7b0b`）

| 维度 | 评估 |
|---|---|
| 功能 | `relevance.invalidConfig` 回显（响应 + 审计）、结构化 WARN（同进程同配置去重）、启动期 WARN、审计 `details.sources`（≤50，不含正文）、新增 Agent/UI 终止性契约文档 |
| 行为变化 | **不改变判定语义**；`enabled` 缺省仍 `false`、阈值缺省 0、租户白名单空；仅新增响应字段/日志/审计字段 |
| 生产影响 | 低；`KNOWLEDGE_RELEVANCE_*` 仍为空 → gate off；新增 `invalidConfig` 字段对旧消费方向后兼容（忽略未知字段） |
| 迁移/env | 无；无 `.env` 变更 |
| 依赖 | 无逻辑依赖；与 G1-B 同改 `runtime-resolve.ts`/`index.ts`，剥离时按文件回退 |
| 回滚 | 代码回退；无 schema 残余 |

### 4.4 三项叠加后的 AP-1 捆绑风险

| 风险 | 说明 | 缓解/停止点 |
|---|---|---|
| RIT `resolve` 401 激增 | G1-B 受众选择变化 | 部署前确认无 gateway 受众 token 调 resolve；部署后监控 401 / `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` |
| 启动失败 | G1-B 注册表断言 | AP1-08 检查启动无断言失败；失败回滚镜像 |
| 审计写入量 | G1-OL 新增拒绝审计 + 限速 | 观察 `runtime_audit_event` 增长；无 schema 变更 |
| 配置可观测性噪声 | D1-3-OBS WARN（每进程每配置一次） | gate off 下仅启动/请求时告警；不影响业务 |
| 回滚 fail-open | 回滚到旧镜像后 G-F1/F2 gate 消失、G1-B/OL/D1-3-OBS 代码消失 | 回滚只回镜像；不得顺手改 env；记录 §4.6 残余 |

---

## 5. 干净候选 `ap1-clean`

### 5.1 分支与结果

| 项 | 值 |
|---|---|
| 分支 | `ap1-clean`（本地 + `origin/ap1-clean`；**已 push**） |
| commit | `92f05d727d3658649dd923270c75d5e16b4dd58d` |
| 父提交 | `4baac7e71108c3d0923da837276cfe173b40d4d4` |
| `governance/` tree | `6e359d28de89775e3307791ad6f8f39d528c11db` |
| 工作树 | `E:\work\deepseek harness\.tmp\worktrees\ap1-clean`（独立 worktree，不污染原分支） |
| 结论 | **可行**：可构建、目标回归全绿、相对生产基线只剩 3 项获批变更 |

### 5.2 回退顺序与冲突处理

按**逆时间顺序**执行 `git revert --no-commit`：

| 顺序 | commit | 结果 | 冲突/处理 |
|---:|---|---|---|
| 1 | `2c73c65` G1-OL | 干净 | 无 |
| 2 | `3cf7b0b` D1-3-OBS | 冲突 1 处 | `docs/ops/README.md`：删除 D1-3-OBS 索引行，保留 `sec-g1-ol-review` 行（该行由 docs 提交 `5d6b7e0` 引入，未回退） |
| 3 | `443e6d3` G1-B 整改 | 冲突 4 处 | `docs/adr/0021…`、`docs/ops/g1-b…` → 删除（G1-B 文件）；`g1b-hasroute-failclosed.test.mjs` → 删除（modify/delete）；`docs/contracts/phase2-p1-runtime-identity-audit.md` → 暂留 HEAD，下一步统一回退 |
| 4 | `b3a3b5d` G1-B 注册表 | 冲突 2 处 | `docs/adr/README.md`：只保留 `0022`，删除 `0021`；`docs/contracts/phase2-p1-runtime-identity-audit.md`：取 `b3a3b5d^` 版本（生产基线版本） |

**未回退**：`54fb132`（D3 v64）、`c46e174`（G-F1）、`4baac7e`（G-F2）；`docs/` 中由 docs-only 提交引入的 G1-B/G1-OL 评审记录保留（仅文档，不参与构建），因此干净候选的文档索引不是完整“删除所有 G1-B 痕迹”，**构建输入以 `governance/` 为准**。

### 5.3 干净性证明

```text
git diff --stat 2ff2b67..ap1-clean -- governance
  governance/.env.example                           |   3 +-
  governance/README.md                              |   4 +-
  governance/db/migration-v64-p1-tenant-config.sql  |  37 ++
  governance/db/migrations.mjs                      |   5 +
  governance/src/config/tenant-config.ts            | 322 +++++
  governance/src/delivery/session-store.ts          |   3 +-
  governance/src/market/api-common.ts               |   4 +-
  governance/src/market/application-api.ts          |  15 +-
  governance/src/market/application.ts              |  20 +-
  governance/src/market/grant.ts                    |  14 +-
  governance/src/market/subscription.ts             |  68 +++-
  governance/test/market-grant.test.mjs             |  88 +++
  governance/test/p1-d3-tenant-config-gate.test.mjs | 436 +++++
  governance/test/p1-mkt-application.test.mjs       | 107 ++-
  governance/test/tenant-config.test.mjs            | 261 +++
  15 files changed, 1369 insertions(+), 18 deletions(-)
```

- **没有** `audience-registry.ts`、`global-runtime-auth.ts`、`audit-throttle.ts`、`authority.ts`、`audit-input.ts`、`relevance-gate.ts` 的 G1-B/G1-OL/D1-3-OBS 变更；
- v64、G-F1、G-F2 文件与 `4baac7e` 逐字节一致（`git diff --stat 4baac7e..ap1-clean -- <approved paths>` 为空）；
- v64 是范围内唯一迁移，仍保留在 `migrations.mjs`。

### 5.4 构建与回归证据

> 本机 Windows 的 embedded PostgreSQL `initdb` 在当前环境无法创建数据目录（`Permission denied`，TEMP 下同样失败；属本机执行环境限制，非代码失败）。因此 DB-backed 测试在**本地 Docker Desktop 的 Linux `node:22-slim` 容器**内运行；容器内 `npm ci` + `tsc` + 测试，**未 push、未连生产**。

| 检查 | 命令/环境 | 结果 |
|---|---|---|
| tsc（本地 Node 24.19.0） | `node node_modules/typescript/bin/tsc -p tsconfig.json` | **exit 0** |
| tsc（Linux node:22） | 容器内 `npx tsc -p tsconfig.json` | **exit 0** |
| `market-grant` | `node --import tsx --test test/market-grant.test.mjs` | **16/16 PASS** |
| `market-listing` | 同上 | **11/11 PASS** |
| `p1-mkt-application` | 同上 | **12/12 PASS** |
| `p1-mkt-subscription` | 同上 | **15/15 PASS** |
| `p1-d3-tenant-config-gate`（含 v64 迁移/表/优先级/回滚） | 同上 | **12/12 PASS** |
| `tenant-config`（纯函数） | 同上 | **16/16 PASS** |
| `p1-runtime-resolve`（受 G1-B 回退影响） | 同上 | **31/31 PASS** |
| `p1-7b-bearer-rit` | 同上 | **13/13 PASS** |
| `p17-rit-pep` | 同上 | **14/14 PASS** |
| `p1-16-qms-mcp-http` | 同上 | **18/18 PASS** |

合计：目标回归 **82/82**；受影响 runtime 回归 **76/76**；无失败。

### 5.5 干净候选的限制与代价

| 限制 | 说明 |
|---|---|
| 新 SHA | `92f05d7` 是新的发布候选，不是 `4baac7e`；AP-1 授权/变更单必须写这个 SHA 与 revert 说明，镜像 digest 需重新构建记录 |
| 文档一致性 | 只回退了与代码同文件的文档；docs-only 提交仍保留 G1-B/G1-OL 评审索引。构建只用 `governance/`，但评审者需知悉 |
| 未跑全量 | 未跑 `npm test` 全量、UI/浏览器、生产装配 smoke 之外的 E2E；未构建镜像、未部署 |
| 测试环境 | Linux 容器测试，不等于生产主机；生产构建/启动断言仍需 AP-1 窗口验证 |
| G1-B 回退面 | G1-B 改动 `index.ts`/`runtime-resolve.ts`/`fleet-v1.ts`/`gateway.ts`/ERP/QMS 等 11 个文件；已用 tsc + 4 套 runtime 回归覆盖，但未做生产流量对比 |
| 维护成本 | 后续若重新引入 G1-B/G1-OL，需要重放这 4 个提交并解决与干净候选的冲突 |

### 5.6 备选：接受捆绑

若 Human 不接受新 SHA/重跑构建，则只能按 `4baac7e` 捆绑部署，并至少补齐：

1. 书面授权覆盖 G1-B/G1-OL/D1-3-OBS（含 G1-B 的 `resolve` 受众变化、启动断言）；
2. 生产 `resolve` 纯 Bearer 客户端清单/流量确认（不接触 token 值）；
3. 部署后 401 / `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` 监控与停止点；
4. D1-3-OBS 的 gate off 证据、G1-OL 审计量观察；
5. 回滚演练（回到 `1e01f243…`，v64 表保留）。

---

## 6. B0 备份证据

| 项 | 值 |
|---|---|
| 目录 | `/opt/eaagp/backups/ap1-b0-20261202T045549Z` |
| 时间 | 2026-12-02T04:55:49Z–04:56:01Z（CST 12:55–12:56） |
| 权限 | 目录 `cocomao:cocomao 700`；文件 `600` |
| 全库 dump | `mfg_governance.pre-ap1.dump`，`pg_dump -Fc`，**9,621,215 B**，magic `PGDMP` |
| dump sha256 | `362ad573f3ff6ef543bc8b90033fe1c3a65bc9abdb3bdff60aaf5f1888d3b005` |
| SHA256SUMS | 16 个文件（dump + 7 表 data-only dump + 7 表 CSV + `schema_migrations.list`）；`sha256sum -c` 全部 **OK** |
| SHA256SUMS sha256 | `e6b042cd92e3c37a95e64342f1ec70a4f72b58fcf514ba3df6e074eaa7bdb669` |
| 目录总大小 | **17,920,758 B**（约 17.1 MiB） |
| 关键表快照 | `approvals`、`approval_decisions`、`market_listing`、`market_grant`、`task_run`、`authz_log`、`schema_migrations`（每表 data-only `-Fc` + CSV） |
| 表计数 | tenants **2**、approvals **33**、approval_decisions **34**、market_listing **17**、market_grant **19**、task_run **42**、authz_log **1518**、schema_migrations **69** |
| 迁移 | 69；v64=**0**；`tenant_config`=**NULL** |
| `.env.prod` | sha256 `044eb636…`、46 行、`MARKET_*` 0 行（未读取内容） |
| compose | sha256 `e9bb19f5…` |
| 镜像/容器 | `sha256:1e01f243…`；running、restarts 0、healthz 200 |
| R1（只读 TOC） | **PASS（2026-12-02，操作端本地 B0 副本）**：exit 0、971 entries、168 表、8/8 关键表；见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md) §4 |
| R2（一次性 PG16 恢复演练） | **PASS（2026-12-02，操作端本地隔离容器）**：exit 0、0 输出、8/8 计数一致、168 表、v64=0、`tenant_config`=NULL；容器/卷/网络已删除；见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md) §5 |
| 历史备份 | **未删除/未覆盖**；父目录原有备份保持不变 |
| 校验记录 | 同目录 `MANIFEST.txt`、`SHA256SUMS`、`VERIFY-B0.txt` |

> **B0 状态判定**：**CAPTURED / CHECKSUM VERIFIED**；R1/R2 已于 2026-12-02 在操作端本地对 B0 副本执行并 **PASS**（R1 exit 0；R2 隔离 PG16 8/8 计数一致），B0 恢复可用性已证明。R1/R2 非生产主机路径，B1 未执行，仍不构成开窗授权。

---

## 7. 生产状态（备份前后未变）

| 项 | 实测 |
|---|---|
| 镜像 | `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490` |
| 容器 | `deploy-governance-1` running、restarts **0**、started `2026-12-02T03:21:39Z` |
| healthz | **200** |
| `schema_migrations` | **69**；v64 **0**；`tenant_config` **NULL** |
| `.env.prod` | sha `044eb636…`、46 行、`MARKET_*` 0 |
| compose | sha `e9bb19f5…` |
| DB/磁盘 | 150 MB / 169 GB 可用 |
| 代码/配置变更 | **无**；未部署、未重启、未 push 镜像、未改 gate |

---

## 8. STOP 状态与下一步

### 8.1 当前状态

| 项 | 状态 |
|---|---|
| AP-1 部署/开窗 | **STOP**（Human 决策） |
| 版本范围 | **已澄清**：真实 delta `2ff2b67..HEAD` = 42 提交 / 7 governance 代码提交；获批 3 / 未获批 4 |
| 干净候选 | **已建成并验证**：`ap1-clean` `92f05d7`；相对 `2ff2b67` 仅 15 文件；已净源构建镜像（`61875d75…`，未 push） |
| B0 | **已备份/校验**；R1/R2 **PASS**（本地 B0 副本） |
| `.env.prod`/compose/容器 env | **未改** |
| 镜像构建/推送 | **候选本地构建已完成**（`eaagp-governance:ap1-clean-92f05d7`，未 push）；生产构建未执行 |
| 新分支/文档 push | **已 push**：`origin/ap1-clean` = `92f05d7`；`origin/feat/eaagp001-ontology-skill` = `1e2ee0c`（本候选文档随 docs 分支后续提交） |

### 8.2 需 Human 决策

1. **范围选择**：采用干净候选 `92f05d7`（新 SHA；已构建 + R1/R2 PASS，仍需重新授权），还是接受 `4baac7e` 捆绑（需补 G1-B/G1-OL/D1-3-OBS 授权与兼容证据）？
2. **B0 补验**：**已完成**——R1（只读 `pg_restore -l`）与 R2（一次性隔离 PG16 恢复演练）均 PASS；见 [`ap-1-candidate-release.md`](./ap-1-candidate-release.md)。生产主机恢复路径仍属 AP-1 窗口。
3. **文档/分支发布**：**已完成**——`origin/ap1-clean` = `92f05d7`，docs 分支 = `1e2ee0c`（本候选文档后续提交）。
4. **若走干净候选**：确认 AP-1 变更单写明 `92f05d7`、revert 清单、`governance/` tree `6e359d28…`；镜像 digest 已记录（`61875d75…`）；剩余为重新授权 + 生产构建/部署 + 生产探针。

### 8.3 任一停止点

- 未明确范围（干净 vs 捆绑）→ 不部署；
- 生产主机 B0 恢复演练（R1/R2 的生产路径）未执行 → 不部署（本地副本 PASS 不替代生产主机演练）；
- 干净候选未重新授权 → 不部署（已构建，授权仍 PENDING）；
- G1-B 捆绑但无 `resolve` 客户端/401 监控 → 不部署；
- `.env.prod`/compose sha 变化 → 停止并重新评审。

---

## 9. 复现命令（只读/本地）

```powershell
cd 'E:\work\deepseek harness'

# 范围
git rev-list --count 14e3c9c..HEAD
git rev-list --count 2ff2b67..HEAD
git log --reverse --format='%h %s' 2ff2b67..HEAD -- governance

# 干净候选（独立 worktree）
git worktree add -b ap1-clean 'E:\work\deepseek harness\.tmp\worktrees\ap1-clean' 4baac7e
cd 'E:\work\deepseek harness\.tmp\worktrees\ap1-clean'
git revert --no-commit 2c73c65
git revert --no-commit 3cf7b0b
git revert --no-commit 443e6d3
git revert --no-commit b3a3b5d
# 冲突按 §5.2 处理后：
git commit -m "revert(ap1): clean candidate ..."

# 干净性
git diff --stat 2ff2b67..HEAD -- governance   # 期望仅 15 个批准变更文件

# 构建/测试（Linux 容器；Windows initdb 受限）
docker run --rm --shm-size=512m -v '<worktree>\governance:/src:ro' node:22-slim ...
```

---

## 10. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-02 | 首版：澄清 `14e3c9c..HEAD` ≠ 真实范围（生产基线 `2ff2b67`，42 提交/7 代码提交）；逐项分析 G1-B/G1-OL/D1-3-OBS 代码/迁移/依赖/生产影响；建成并验证干净候选 `ap1-clean` `92f05d7`（tsc 0，目标 82/82，runtime 76/76）；记录 B0 路径/sha/计数与 R1/R2 NOT RUN；AP-1 维持 STOP，未部署、未改 env/compose/gate、未 push |
| 2026-12-02 | 候选发布补记：`92f05d7` 净源构建（镜像 `61875d75…`，未 push）；B0 副本 R1/R2 PASS（R1 exit 0/971 entries/168 表；R2 隔离 PG16 8/8 计数一致）；已 push `origin/ap1-clean` 与 docs 分支；AP-1 部署仍 STOP |
