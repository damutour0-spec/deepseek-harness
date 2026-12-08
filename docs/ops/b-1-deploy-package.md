# B-1 部署包：节点会话发现专用路由 + 节点 policy + 节点切换

- 变更编号：**`B-1-DEPLOY-20261208-01`**
- 文档状态：**`PREPARED / NOT RUN`（只准备，不执行）**
- 日期：2026-12-08（Asia/Shanghai）
- 代码基线：`9cdcdf0`（B-1 修复）+ **F1–F3（`c96a532`）**，均已合入 `origin/integration/eaagp-20261207`（**候选 `R` = `0235596`**，窗口前冻结）
- 关联：[B-1 问题登记](b-1-get-sessions-pdp-issue.md)、[B-1 修复实现](b-1-fix-implementation.md)、[C1 AC7 负向矩阵](c1-ac7-negative-matrix.md)、[C1 Enforce 变更单](c1-enforce-change-record-20261208.md)
- 交付物：本文件 + [`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql) + [`deploy/b-1-policy-selftest.mjs`](../../deploy/b-1-policy-selftest.mjs)（复跑脚本）+ [`policy SQL 自测证据`](evidence/b-1-policy-sql-20261208/README.md)

> **一句话：本包把 B-1 变成一次可回滚的“治理面加路由 → 单行 policy → 节点切发现路由”的变更；执行顺序、停止点、回滚与 24h 验证矩阵已固定，但本次只准备，未执行任何 SQL、未改 env/compose、未重启、未部署、未在治理面或节点制造请求。**
>
> **本文件不是执行授权。** 实际执行需 Human 对具体窗口单独放行，并由执行人 + 见证人按 §12 签署后开窗。

---

## 0. 执行前置状态（本包完成时）

| 项 | 状态 | 说明 |
|---|---|---|
| B-1 代码（`9cdcdf0`） | **已提交（LAB）** | 新路由、handler 级 `mkt.session.read`、node 主体 policy 匹配、节点侧 `SESSION_PENDING_ROUTE` 均已在代码中 |
| F1–F3 修复 | **已合入 integration（`c96a532`）** | 来自 [C1 AC7 负向矩阵](c1-ac7-negative-matrix.md) §4 的 F1/F2/F3；已修复并 LAB 回归 **14/14 PASS / 0 KNOWN_GAP**（`c1-ac7-negative-matrix.md` §8）；`origin/integration/eaagp-20261207` tip `0235596` 已同时包含 `9cdcdf0` + `c96a532`（候选 `R`，窗口前冻结） |
| 治理面镜像 | **NOT BUILT** | 生产当前镜像 `sha256:055be0b3…4ac46`；本包未构建、未 push、未部署 |
| policy 行 | **NOT APPLIED** | 未写 DB；SQL 仅在本地 embedded PostgreSQL 做过 13/13 自测（§6.4） |
| 节点包 p1-25 | **NOT BUILT** | 生产节点当前为 `1.0.0-p1-24`；本包未构建、未发布、未升级 |
| 节点切换 | **NOT RUN** | 未改 `C:\eaagp\node-agent\config.env`、未重启 resident |
| `AUTHZ_PEP_MODE` | **未设（shadow）** | 本包**不设置、不修改**；新路由仍以 handler 级 PDP 执行授权 |
| `RUNTIME_IDENTITY_MODE` | **`enforce`（C1，既有）** | 本包**不动**；F1–F3 合入后需回归 C1 运行态（§9 V14） |
| 生产连接/请求 | **NONE** | 未连接 10.0.6.185、未向生产发请求；事实来自仓库代码与 2026-12-08 既有 C1 证据 |

---

## 1. 范围、边界与不做什么

### 1.1 本包覆盖

1. 将治理面源码固定为 **`R` = 含 `9cdcdf0` + F1–F3 的 release commit**，并给出可复核的镜像构建计划。
2. 为 `node.win.1` 登记唯一一条最小 policy：`market-session:*` / `mkt.session.read` / `data_scope=NULL` / `allow`。
3. 把 `node.win.1` 的会话发现从 legacy `/api/v1/market/sessions` 切到 `GET /api/v1/nodes/node.win.1/sessions`。
4. 固定验证矩阵、24h 观测指标、停止点、回滚顺序、见证人确认项与证据清单。

### 1.2 硬边界（本包明确不做）

| # | 不做 | 原因 |
|---|---|---|
| 1 | **不设置/不修改 `AUTHZ_PEP_MODE`** | 本窗口只修 B-1 的路由/handler 授权；全局 PEP enforce 是独立变更，仍需单独授权 |
| 2 | 不改 `.env.prod`、compose、`RUNTIME_IDENTITY_MODE`、`AUTH_DISABLED`、`MARKET_*`、`RIT*` | 控制变量；B-1 无 env 依赖 |
| 3 | 不执行 DB migration、不改 schema、不删历史审计 | B-1 无迁移；48,325 条历史 DENY 是证据，保留 |
| 4 | 不使用 `market:*`、`*`、`market-session` 等放宽写法 | 会同时放宽 legacy 集合读语义；SQL 前置/后置检查会拒绝 |
| 5 | 不在生产“制造请求复现”B-1 | 只做窗口内的受控探针（§9），每个探针都记录 requestId |
| 6 | 不把本地镜像 `docker save`/`scp` 到生产替代主机构建 | 沿用 AP-1 口径：生产在主机上从同一源构建，digest 允许不同 |
| 7 | 不因本窗口顺带修 legacy human 路由 / 不改 human `/market/sessions` 语义 | 保持兼容；legacy 节点路径在 shadow 下仍 200，enforce 前由本窗口完成节点切换 |

---

## 2. 版本固定与构建计划

### 2.1 源码组成

发布源只允许是以下三部分的并集，**不接受工作区、未提交文件、未列出的分支**：

| 组成 | 内容 | 状态 |
|---|---|---|
| B-1 | `9cdcdf0`：`mkt.session.node.list` 路由、`requireNodeSessionRead`、pdp node 主体、node-agent `pendingRoute` | **已提交（已合入 integration）** |
| F1–F3 | `c96a532`：mTLS + RIT 的 tenant 交叉校验（N14 → 403 `RUNTIME_IDENTITY_TENANT_MISMATCH`）、全部 enforce DENY 审计 `shadowFolded=false`、session 失败审计 `reason_code/details` 对齐 | **已提交（`c96a532`，已合入 integration）**；LAB 14/14 PASS |

F1–F3 的代码落点（以实际合入为准）：
`governance/src/runtime-identity/pep.ts`（唯一生产代码文件）+ `governance/test/c1-ac7-negative-matrix.test.mjs`；**无 DB migration、无 node-agent 改动、无路由语义变更**。修复与回归明细见 `c1-ac7-negative-matrix.md` §8、[`evidence/c1-ac7-negative-fix-20261208/`](evidence/c1-ac7-negative-fix-20261208/README.md)。

### 2.2 发布门禁 G0（全部满足才允许构建）

| # | 门禁 | 判据 | 证据 |
|---|---|---|---|
| G0-1 | `9cdcdf0` 是 `R` 的祖先 | `git merge-base --is-ancestor 9cdcdf0 <R>` = 0（候选 `0235596` 已满足） | 命令输出 |
| G0-2 | F1–F3 已进入 `R` 且 SHA 已登记 | `c96a532` 是 `R` 的祖先（候选 `0235596` 已满足；冻结时重新确认） | `git log` / `git merge-base` |
| G0-3 | AC7 负向矩阵 **14/14 PASS** | N14 = 403；`shadowFolded=false` 覆盖 12/12 DENY 行；N12 审计 `reason_code=RUNTIME_SESSION_NOT_FOUND` — **LAB 已在 `c96a532` 取得（0 KNOWN_GAP）**；若 `R` 的代码与 `c96a532` 不同，必须在 `R` 上复跑 | `matrix.json` + `test-run.txt` |
| G0-4 | B-1 用例复跑 9/9 | `governance/test/b-1-node-session-discovery.test.mjs` | 本次准备已复跑 9/9 PASS（`c96a532`，F1–F3 合入后，见 [证据](evidence/b-1-policy-sql-20261208/README.md) §4） |
| G0-5 | 目标回归全绿 | route registry / route PEP / session authz / deliv session / lease / node-agent 全量；`tsc --noEmit` exit 0 | 测试日志 |
| G0-6 | 干净源归档 | `git archive R governance` 的 sha256 + `governance/` tree 已记录；工作区未跟踪文件未入包 | §2.3 |
| G0-7 | SEC/QA 对 F1–F3 与 B-1 的书面结论 | F1 tenant 交叉校验、F2 审计字段、F3 reason_code；B-1 路由/主体边界 | 独立复核记录 |

> **任一不满足 → STOP（S1），不得“先构建再说”。** F1–F3 未进入 `R` 时，生产镜像会缺少 C1 AC7 的三项修复；本包不把“B-1 已修”当作“AC7 已全绿”。

### 2.3 冻结源指纹（以 `R = 0235596` 为准；若窗口前远端 tip 前进，重新冻结并重算）

| 项 | 值 |
|---|---|
| release commit `R` | **`023559646a5d08848d5ffab9f74d8485a2ffe953`**（`origin/integration/eaagp-20261207` tip，2026-12-08 准备时；窗口前重新核对远端 tip，若已前进则重新冻结并重算本表） |
| `9cdcdf0` 完整 SHA | `9cdcdf0d51fb474bb4a719292f0769ac5b425bd1` |
| F1 / F2 / F3 commit | `c96a532`（F1–F3 同一提交；文档提交 `b55226c`） |
| F1–F3 修复后回归证据 | `docs/ops/evidence/c1-ac7-negative-fix-20261208/`（14/14 PASS、`shadowFolded` 12/12） |
| `governance/` tree（`git rev-parse R:governance`） | `6a875d6d164d2b19b5eb442314f9906767423181` |
| `git archive --format=tar -o governance-R.tar R governance` | sha256 `bfeea409010d3228a789127108062e1fe9e7ba1f91cce3f6caa48f7b97b62f04`，**10,280,960 B**（Git 2.55.0.windows.3；同源复算两次一致） |
| `node-agent/` tree（`git rev-parse R:node-agent`） | `45e623147495147d281ae7129ab191825ae80260` |
| 节点包 zip | `eaagp-node-pkg-1.0.0-p1-25-b1.zip`，sha256 `<NODE_ZIP_SHA>`（构建后填） |

> **发布源只认上述 `R` 的 `git archive`**；本准备会话所在的 docs 分支不是发布源（即使它包含同一 `c96a532`）。构建前用 `git merge-base --is-ancestor 9cdcdf0 R` 与 `c96a532 R` 双重确认。

### 2.4 治理面镜像构建（固定步骤）

> 构建上下文必须是 `git archive` 净源；**不得**直接以工作区 `governance/` 构建（AP-1 曾混入未跟踪文件）。生产 compose 使用 `build: ../governance`，因此必须在生产主机上从同一归档重建；本地/生产 digest 不同属预期。

```bash
# 0) 在构建机/服务器上，先记录旧镜像（回滚锚点）
OLD_IMAGE_ID=$(docker inspect -f '{{.Image}}' deploy-governance-1)
echo "$OLD_IMAGE_ID" | tee /opt/eaagp/evidence/b-1-<window>/pre/old-image.txt
docker tag "$OLD_IMAGE_ID" deploy-governance:rollback-b1   # 固定引用，避免被 prune

# 1) 净源归档（在仓库主机，R 已冻结）
git archive --format=tar -o governance-R.tar <R> governance
sha256sum governance-R.tar | tee /opt/eaagp/evidence/b-1-<window>/pre/archive.sha256
scp governance-R.tar <user>@10.0.6.185:/tmp/

# 2) 服务器：备份现有源码目录，解包净源到独立目录
cd /opt/eaagp
mkdir -p "backups/b-1-<window>"
cp -a governance "backups/b-1-<window>/governance-src"
mkdir -p /tmp/gov-b1 && tar -xf /tmp/governance-R.tar -C /tmp/gov-b1
sha256sum /tmp/governance-R.tar
test -s /tmp/gov-b1/governance/Dockerfile

# 3) 同步到部署源码目录（保留 .env.prod / compose 不动；不使用 --delete）
cp -a /tmp/gov-b1/governance/. /opt/eaagp/governance/

# 4) 构建 + 记录镜像 ID（不 push；无 registry）
cd /opt/eaagp/deploy
docker compose --env-file .env.prod -f docker-compose.prod.yml build governance 2>&1 | tee /opt/eaagp/evidence/b-1-<window>/runtime/build.txt
docker image inspect deploy-governance --format '{{.Id}}' | tee /opt/eaagp/evidence/b-1-<window>/runtime/new-image.txt
docker tag deploy-governance:latest eaagp-governance:b1-$(echo <R> | cut -c1-7)
```

**构建产物硬校验**（镜像内 `dist`，全部必须通过）：

```bash
docker run --rm --entrypoint sh eaagp-governance:b1-<short> -c '
  set -e
  test -f /app/dist/delivery/session-api.js
  grep -c "mkt.session.node.list" /app/dist/route-security.js
  grep -c "market.node-session-list" /app/dist/route-security.js
  grep -c "nodes/:nodeId/sessions" /app/dist/delivery/session-api.js
  grep -c "requireNodeSessionRead" /app/dist/delivery/session-api.js
  echo B1_DIST_MARKERS_OK
' | tee /opt/eaagp/evidence/b-1-<window>/runtime/dist-markers.txt
```

- 期望：每条 grep ≥ 1，末行 `B1_DIST_MARKERS_OK`；任一失败 → STOP（S2）。
- **可追溯性缺口（记录，不阻断）**：镜像无 `org.opencontainers.image.revision` label；以“归档 sha256 + `governance/` tree + 构建日志 + dist 标记”补偿。本窗口不改 Dockerfile。
- 生产镜像 digest 由主机构建产生；**不要**用本地构建的 digest 冒充生产镜像。

### 2.5 节点包构建（p1-25-b1）

```powershell
# 仓库根目录，release commit R 的干净工作区
$node = 'C:\Program Files\nodejs\node.exe'
& $node deploy/pkg/build-node-pkg.mjs --version 1.0.0-p1-25-b1 --out-dir deploy/dist
(Get-FileHash deploy/dist/eaagp-node-pkg-1.0.0-p1-25-b1.zip -Algorithm SHA256).Hash.ToLower()
& $node deploy/pkg/verify-node-pkg.mjs `
  (Join-Path $PWD 'deploy/dist/eaagp-node-pkg-1.0.0-p1-25-b1.zip')
```

| 项 | 要求 |
|---|---|
| 版本 | **`1.0.0-p1-25-b1`**（显式 `--version`；`node-agent/package.json` 仍是 `1.0.0-p1-24`，MANIFEST 的 `components.nodeAgent.version` 显示 p1-24，属已知标注差异，不是缺陷） |
| 内容 | 必须含 B-1 的 `node-agent/session-client.mjs`（`nodeSessions` / `pendingRoute`）与 `node-agent/node-agent.mjs` |
| 校验 | `verify-node-pkg.mjs` 全项 PASS；`MANIFEST.json` 的 payloadDigest、文件 sha256 一致；secret scan 0 |
| 发布 | 复制到服务器 `/opt/eaagp/console/dist/tools/`（Caddy `/srv/console`），URL `https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-25-b1.zip` |
| 留证 | zip sha256、manifest、发布后 `curl -I` 的 200/Content-Length |

### 2.6 生产基线（执行前必须只读复核，与 C1 证据对齐）

| 项 | 期望基线（2026-12-08 C1 证据） |
|---|---|
| 主机 / 目录 | `10.0.6.185` / `/opt/eaagp/deploy`、`/opt/eaagp/governance` |
| 容器 | `deploy-governance-1` running、`RestartCount=0`；`deploy-postgres-1` healthy |
| 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46` |
| `.env.prod` | sha256 `b64e2353e3f4fd8842bb50e6e006ae16f3c010ab00ead2436e87297e9eefb688`，47 行，mode 600；含 `RUNTIME_IDENTITY_MODE=enforce`；**无 `AUTHZ_PEP_MODE`** |
| compose | `docker-compose.prod.yml` sha256 `e9bb19f5…6e38`（前缀与 C1 一致） |
| migrations | **70**，最新 v64；无待应用迁移（B-1 无迁移） |
| 节点 | `node.win.1` registered/enrolled、tenant-a、证书指纹 `C3:2B:…:6A`；`dsh.win.1` ready；节点包 `1.0.0-p1-24` |
| 资源 | `dshres.tenant-a.node.win.1.dsh.win.1`，attestation VALID |
| RIT | 最近签发 PERMIT；scope 含 `mkt.session.read`；TTL 1800s |
| 历史 B-1 噪音 | `mkt.session.list` 自 2026-11-19 累计 DENY 48,325（T0 值），**保留不删** |

> 任何一项与上表不符（尤其是 `.env.prod` 多/少行、镜像已变、迁移 ≠ 70、`AUTHZ_PEP_MODE` 出现）→ STOP（S0），先查明再开窗。

---

## 3. 变更对象、顺序与兼容性

### 3.1 变更对象

| 对象 | 变更前 | 变更后 | 回滚 |
|---|---|---|---|
| 治理面代码/镜像 | `055be0b3…`（无 B-1 路由、无 F1–F3） | `R` 构建的新镜像（含 B-1 + F1–F3） | R3：旧镜像 tag 回切 |
| DB `policy` | 无 `node.win.1` 的 `mkt.session.read` allow | **恰好 1 行** `market-session:* / mkt.session.read / NULL / allow` | R2：DELETE 该行 |
| 节点包 | `1.0.0-p1-24` | `1.0.0-p1-25-b1` | R1：恢复 `node-agent/` + `bundles/` 备份 |
| 节点配置 | 无 `SESSION_PENDING_ROUTE`（默认 legacy） | `SESSION_PENDING_ROUTE=nodes`（`NODE_ID=node.win.1` 不变） | R1：删除该行并重启 |
| `.env.prod` / compose / schema | — | **不变** | — |
| `AUTHZ_PEP_MODE` | UNSET（shadow） | **UNSET（不变）** | — |

### 3.2 强制顺序（不可交换）

1. **G0 门禁**（§2.2）→ 2. **B0 备份**（§4）→ 3. **P0 只读基线**（§5）
4. **治理面部署**（§7；此步只加路由，节点仍在 legacy，shadow 下行为不变）
5. **无 policy 探针 403**（§9 V3）→ **policy apply + 后置检查**（§6）→ **200/PERMIT 探针**（V4）
6. **human/跨节点/跨租户负向探针**（V5–V7）
7. **节点包升级 + `SESSION_PENDING_ROUTE=nodes` + 重启**（§8）
8. **24h 观测**（§10）→ 签署收窗

**为什么 policy 必须在节点切换之前**：节点一旦走新路由，没有 policy 就立即 403，发现链路中断；反过来，先加 policy、节点仍走 legacy 时 policy 不生效（legacy 按 human 主体登记），对现有行为无影响，是安全的“先备后切”。

### 3.3 旧节点包兼容说明（必须写入交接）

| 节点包 | `SESSION_PENDING_ROUTE` | 实际发现路径 | `AUTHZ_PEP_MODE=shadow`（本窗口） | 未来 `enforce`（不在本窗口） |
|---|---|---|---|---|
| p1-24（旧） | 未设 | legacy `/market/sessions` | **200**，每次仍写 `DENY / NO_ROLE_ASSIGNMENT` 审计 | **403**（旧路径未修） |
| p1-24（旧） | 误设 `nodes` | legacy（旧代码不认识该变量） | 200，DENY 噪音继续 | 403 |
| p1-25-b1（新） | 未设 / `legacy` | legacy | 200，DENY 噪音继续 | 403 |
| p1-25-b1（新） | `nodes` | **新 `/nodes/node.win.1/sessions`** | **200 / PERMIT**；有 policy | **200 / PERMIT**（enforce 可放行） |

结论：

- **治理面先部署不会破坏旧节点**：新路由是增量，legacy handler 未改；旧包在 shadow 下仍 200。
- **旧包不能被“配置”切到新路由**：`nodes` 需要新包代码；因此所有生产节点必须在任何未来 `AUTHZ_PEP_MODE=enforce` 之前完成本切换。
- 本窗口只有 `node.win.1` 一个生产节点；不存在“部分节点已切、部分未切”的混合生产状态。若未来新增节点，必须逐节点重复“policy → 节点包 → 切换 → 观察”。

---

## 4. B0 备份（开窗第一步，全部留证）

证据根目录（服务器）：`/opt/eaagp/evidence/b-1-<window>/`，子目录 `pre/ policy/ runtime/ node/ post/`。

### 4.1 B0-1 回滚锚点（镜像 + 源码）

```bash
set -euo pipefail
E=/opt/eaagp/evidence/b-1-<window>
mkdir -p "$E"/{pre,policy,runtime,node,post}
cd /opt/eaagp/deploy

# 旧镜像（回滚 R3 的锚点）
docker inspect -f '{{.Image}}' deploy-governance-1 | tee "$E/pre/old-image.txt"
docker tag "$(cat "$E/pre/old-image.txt")" deploy-governance:rollback-b1
docker image inspect deploy-governance:rollback-b1 --format '{{.Id}} {{.Created}}' | tee "$E/pre/rollback-image-inspect.txt"

# 源码目录（回滚 R3 的“重建”路径）
cp -a /opt/eaagp/governance "$E/pre/governance-src"
du -sh "$E/pre/governance-src" | tee "$E/pre/governance-src-size.txt"
```

### 4.2 B0-2 env / compose 指纹（不改，只证明没改）

```bash
cd /opt/eaagp/deploy
sha256sum .env.prod docker-compose.prod.yml | tee "$E/pre/env-compose.sha256"
wc -l .env.prod | tee "$E/pre/env-lines.txt"
stat -c '%a %U:%G %s %y' .env.prod | tee "$E/pre/env-stat.txt"
grep -c '^RUNTIME_IDENTITY_MODE=' .env.prod | tee "$E/pre/runtime-mode-count.txt"   # 1
grep -c '^AUTHZ_PEP_MODE=' .env.prod | tee "$E/pre/authz-pep-mode-count.txt"       # 0
```

### 4.3 B0-3 数据库（全库 + policy 单表）

```bash
cd /opt/eaagp/deploy
docker exec deploy-postgres-1 pg_dump -U mfg -d mfg_governance -Fc \
  > "$E/pre/mfg_governance-b1-before.dump"
sha256sum "$E/pre/mfg_governance-b1-before.dump" | tee "$E/pre/db-dump.sha256"
ls -l "$E/pre/mfg_governance-b1-before.dump"

# policy 前后快照（可读文本）
docker exec -i deploy-postgres-1 psql -X -A -F $'\t' -U mfg -d mfg_governance \
  -c "SELECT id,subject,resource,action,COALESCE(data_scope,'<NULL>'),effect FROM policy ORDER BY id" \
  | tee "$E/pre/policy-before.tsv"
```

### 4.4 B0-4 节点（包 + 配置 + bundles）

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$bk = "C:\eaagp\backups\b1-node-$stamp"
New-Item -ItemType Directory -Force $bk | Out-Null
Copy-Item -Recurse -Force C:\eaagp\node-agent (Join-Path $bk 'node-agent')
Copy-Item -Recurse -Force C:\eaagp\bundles   (Join-Path $bk 'bundles')
Copy-Item C:\eaagp\node-agent\config.env     (Join-Path $bk 'config.env')
# supervisor 实际加载的 resident 配置（可能位于 secrets 或 node-agent；以 RESIDENT_CONFIG 为准）
foreach ($r in @('C:\eaagp\secrets\resident.env','C:\eaagp\node-agent\resident.env')) {
  if (Test-Path $r) {
    $tag = if ($r -like '*\secrets\*') { 'resident-secrets.env' } else { 'resident-node-agent.env' }
    Copy-Item $r (Join-Path $bk $tag)
  }
}
Get-ChildItem $bk | Select-Object Name,Length
(Get-FileHash C:\eaagp\node-agent\session-client.mjs -Algorithm SHA256).Hash
```

- `resident.env` 只备份、不打印、不复制到证据 zip；证据只记录其 sha256（可选）与键名存在性。
- 记录节点包版本：`(Get-Content C:\eaagp\node-agent\package.json -Raw | ConvertFrom-Json).version` → 期望 `1.0.0-p1-24`。
### 4.5 B0-5 校验

```bash
# 服务器：dump 可读、env 指纹与基线一致
sha256sum -c "$E/pre/db-dump.sha256"
cd /opt/eaagp/deploy && sha256sum -c "$E/pre/env-compose.sha256"
```

> 期望 `.env.prod` = `b64e2353…efb688`、compose = `e9bb19f5…6e38`；不一致 → STOP（S0/S3）。

---

## 5. P0 变更前只读基线

### 5.1 治理面

```bash
cd /opt/eaagp/deploy
docker inspect -f 'status={{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1
curl -sS -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8080/healthz       # 200
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE                        # enforce
docker exec deploy-governance-1 printenv AUTHZ_PEP_MODE || echo 'AUTHZ_PEP_MODE=<unset>'
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance \
  -c "SELECT count(*) FROM schema_migrations"                                        # 70
docker logs --tail 50 deploy-governance-1 2>&1 | grep -E '\[migrate\]|error' | tail -5
```

### 5.2 policy 基线

```sql
-- 期望 0 行：目标节点尚无 mkt.session.read allow
SELECT count(*) FROM policy
 WHERE subject='node.win.1' AND action='mkt.session.read';

-- 期望 0 行：不存在任何 market:* / 更宽 allow
SELECT id, subject, resource, action, data_scope, effect
  FROM policy
 WHERE subject='node.win.1' AND action='mkt.session.read'
   AND effect='allow'
   AND resource IN ('market:*','*');

-- 记录现有 policy 总数（用于前后对照）
SELECT count(*) FROM policy;
```

### 5.3 节点（不打印 secret）

```powershell
(Get-Content C:\eaagp\node-agent\package.json -Raw | ConvertFrom-Json).version      # 1.0.0-p1-24
[Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')                   # supervisor 实际加载的 resident.env
Get-Content C:\eaagp\node-agent\config.env | Select-String -Pattern '^(NODE_ID|INSTANCE_ID|SESSION_PROTOCOL_ENABLED|SESSION_RESOURCE_ID|SESSION_TENANT_ID|SESSION_API_BASE|SESSION_PENDING_ROUTE)='
foreach ($r in @('C:\eaagp\secrets\resident.env','C:\eaagp\node-agent\resident.env')) {
  if (Test-Path $r) { "FILE=$r"; Select-String -Path $r -Pattern '^(NODE_ID|INSTANCE_ID|TENANT_ID|CONTROL_PLANE|SESSION_PENDING_ROUTE)=' | ForEach-Object { $_.Line } }
}   # 仅非 secret 键；不得打印整文件
Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem' | Select-Object TaskName,State
Get-Content C:\eaagp\logs\resident.log -Tail 30
```

期望：`NODE_ID=node.win.1`；`SESSION_PROTOCOL_ENABLED=true`；`SESSION_RESOURCE_ID=dshres.tenant-a.node.win.1.dsh.win.1`；`SESSION_PENDING_ROUTE` 不存在（默认 legacy）；resident 日志无 `digest mismatch` / mTLS 错误 / `SESSION_FETCH_FAILED`。

> **配置优先级**：`resident.env` 由 supervisor 注入为进程 env，`config.env` 只在变量“未设置”时补充。因此若 `resident.env` 已含 `SESSION_PENDING_ROUTE`，必须改 `resident.env`（改 `config.env` 不会生效）。P0 必须确认它只在 `config.env` 中设置。

### 5.4 运行态基线

```sql
-- 24h 内 legacy 发现请求与决策（快照，不删）
SELECT decision, reason, count(*)
  FROM authorization_decisions
 WHERE action='mkt.session.read'
   AND environment->>'routeId'='mkt.session.list'
   AND decided_at >= now() - interval '24 hours'
 GROUP BY 1,2;

-- 新路由基线（应为 0，证明尚未有流量）
SELECT count(*) FROM authorization_decisions
 WHERE environment->>'routeId'='mkt.session.node.list';
```

记录：节点 `last_seen` 年龄、`dsh.win.1` ready、最近 RIT PERMIT、最近 1h 5xx=0。任一异常 → 先查，不带着问题开窗。

---

## 6. Policy SQL（幂等）

### 6.1 唯一目标行

```sql
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('node.win.1', 'market-session:*', 'mkt.session.read', NULL, 'allow');
```

| 字段 | 值 | 依据 |
|---|---|---|
| subject | `node.win.1` | B-1 后 node 主体可被 DB policy 直接指向（`pdp.ts`）；节点 id 是 `node` 表主键（全局唯一） |
| resource | `market-session:*` | resolver `market.node-session-list` 的投影；**不是** `market:*` |
| action | `mkt.session.read` | 复用已注册 Action，不新增 SEC 批次 |
| data_scope | **NULL** | 路由级 PEP 调用 `evaluateDecision` 不传 `scope`；写 `tenant-a` 会导致永不匹配 |
| effect | `allow` | 无行即 DENY；内置基线不为 node 放行 |

**为什么禁止 `market:*`**：PDP 用 `requested_resource LIKE replace(policy.resource,'*','%')` 匹配；`market:*` 会同时命中 legacy 集合读和其他 `market:` 资源，把“节点只能读自己的会话发现”扩成“节点可读整个 market 命名空间”。SQL 的前置/后置检查会拒绝任何 `market:*`、`*`、或不同 `data_scope` 的既有行。

### 6.2 幂等与 fail-closed 设计（[SQL 文件](../../deploy/b-1-apply-policy.sql)）

| 环节 | 行为 |
|---|---|
| 事务 | 单 `BEGIN … COMMIT`；任何 `RAISE` 回滚整个事务 |
| 并发 | `LOCK TABLE policy IN SHARE ROW EXCLUSIVE MODE`（不阻塞 PDP 的 SELECT） |
| 前置 | `policy`/`node` 表存在；`node.win.1` 已登记且 tenant-a；无其他 allow、无 deny、无重复精确行 |
| 写入 | `INSERT … WHERE NOT EXISTS`，最多 1 行 |
| 后置 | 精确行 = 1、`data_scope IS NULL`、无 `market:*`、无其他 allow/deny；失败回滚 |
| 重跑 | 已存在精确行 → `NOTICE` + no-op；不会产生第二行 |
| 生效 | policy 快照 digest 变化 → Decision 缓存自然失效；**无需重启治理面** |

### 6.3 执行（窗口内，执行人 + 见证人）

```bash
E=/opt/eaagp/evidence/b-1-<window>
# 前置：在仓库主机 scp deploy/b-1-apply-policy.sql <user>@10.0.6.185:/tmp/b-1-apply-policy.sql
cp /tmp/b-1-apply-policy.sql /tmp/b-1-apply-policy.sql.$(date -u +%Y%m%dT%H%M%SZ)
sha256sum /tmp/b-1-apply-policy.sql | tee "$E/policy/sql.sha256"   # 期望 ba4b2dd8…dd29
docker exec -i deploy-postgres-1 psql -X -v ON_ERROR_STOP=1 -U mfg -d mfg_governance \
  < /tmp/b-1-apply-policy.sql 2>&1 | tee "$E/policy/apply.txt"
echo "PSQL_EXIT=${PIPESTATUS[0]}"
```

期望输出（关键行）：

```
NOTICE:  B1-APPLY: exact allow row absent; will insert one row
NOTICE:  B1-APPLY: post-conditions PASS (exact=1, data_scope=NULL, no market:*, no deny)
--- B1 policy after apply (expect exactly one row) ---
 id | subject | resource | action | data_scope | effect
----+---------+---------+--------+------------+--------
 .. | node.win.1 | market-session:* | mkt.session.read | (null) | allow
(1 row)
```

- `PSQL_EXIT` 必须为 0；任何 `ERROR:` / `B1-PRECONDITION` / `B1-POSTCONDITION` → STOP（S4），不改节点、不继续。
- 再跑一次同一文件：期望 `NOTICE ... already exists; idempotent no-op`，行数仍 1（作为幂等证据）。

### 6.4 本地自测（已执行，LAB；不连生产）

- 命令（仓库根目录）：`node deploy/b-1-policy-selftest.mjs`（脚本：[`deploy/b-1-policy-selftest.mjs`](../../deploy/b-1-policy-selftest.mjs)）。
- 方式：独立 Node 进程 + `embedded-postgres`（本地临时库），最小 `policy`/`node` 表；直接执行 SQL 文件去除 psql 元命令后的语句。
- 结果：**13/13 PASS**（apply、重复 apply、DELETE 回滚、回滚幂等、回滚后重放，以及 broad `market:*`、deny、错 scope、重复行、错租户、缺节点六类拒绝）。
- 输出：[`evidence/b-1-policy-sql-20261208/README.md`](evidence/b-1-policy-sql-20261208/README.md)；SQL sha256 `ba4b2dd82f1d32539e4da554acaac34bdbb2a3555ac459528366bb2dd497dd29`。
- **真实性边界**：这是本地最小 schema 的 SQL 语义测试，不是生产库测试；生产执行仍以 §6.3 的 psql 输出为准。

### 6.5 回滚 DELETE（R2）

**顺序：先回节点到 legacy（§11 R1），再删 policy。** 否则仍在 nodes 路由的节点会立刻 403。

```bash
docker exec -i deploy-postgres-1 psql -X -v ON_ERROR_STOP=1 -U mfg -d mfg_governance <<'SQL'
BEGIN;
DELETE FROM policy
 WHERE subject='node.win.1'
   AND resource='market-session:*'
   AND action='mkt.session.read'
   AND effect='allow'
   AND data_scope IS NULL;
COMMIT;
SQL
```

期望 `DELETE 1`（若已不存在则 `DELETE 0`，幂等）。回滚后核对：

```sql
SELECT count(*) FROM policy
 WHERE subject='node.win.1' AND action='mkt.session.read';   -- 期望 0
```

### 6.6 审计口径说明（SEC 必读）

直接 SQL 写 `policy` **不会**产生 `sec.policy.write` API 审计行，也不会写 `authz_log`。补偿措施：

1. 变更单 + 执行人/见证人签署；
2. 执行前后 `policy` 全表/目标行快照（§4.3、§6.3）；
3. psql 输出与 SQL sha256 入证据包；
4. 口径写入 SEC 复核：这是受控 DB 变更，不是“无审计的静默授权”。

---

## 7. 治理面部署（G1–G7）

> 前置：G0 通过、B0 完成、P0 无异常。部署期间节点仍走 legacy，**预期无业务影响**。

| # | 动作 | 命令/检查 | 期望 |
|---|---|---|---|
| G1 | 同步净源 | §2.4 步骤 1–3 | archive sha 与 §2.3 一致；`/opt/eaagp/governance` 文件时间更新 |
| G2 | 构建 | `docker compose ... build governance` | exit 0；新镜像 ID 记录 |
| G3 | dist 硬校验 | §2.4 的 `docker run ... grep` | `B1_DIST_MARKERS_OK` |
| G4 | 替换容器 | `docker compose ... up -d --no-deps governance` | Recreated/Started；`RestartCount=0` |
| G5 | 启动健康 | `docker logs` + `curl /healthz` | `applied=0 skipped=70 total=70`；healthz 200（≤60s） |
| G6 | 路由存在（human 探针） | §9 V5 的 human 请求 | **403 `NODE_IDENTITY_REQUIRED`**（若 404 → 路由未部署，STOP） |
| G7 | 无 policy 探针 | §9 V3 的节点证书请求 | **403 `ACTION_DENIED` + `NO_MATCHING_POLICY`**；审计 1 行 DENY |

- G5 若看到 migration 数 ≠ 70 或启动断言失败 → R3 回滚镜像，**不执行 policy**。
- G4 后 `.env.prod` / compose 的 sha 必须与 B0 完全一致（再次 `sha256sum` 并 diff 证据）。
- 记录部署前后 `authorization_decisions` 新路由行数（G7 应恰好 +1 DENY）。

---

## 8. 节点切换（N1–N7）

> 前置：G7 已 403、policy 已 apply 且后置 PASS、V4 已 200/PERMIT。**顺序不可颠倒。**

| # | 动作 | 命令/检查 | 期望 |
|---|---|---|---|
| N1 | 校验节点包 | 构建机已跑 `verify-node-pkg.mjs`；节点侧下载 `/tools/eaagp-node-pkg-1.0.0-p1-25-b1.zip` 并 `Get-FileHash` | sha = §2.3；`MANIFEST.json` payloadDigest 一致；含 `session-client.mjs` |
| N2 | 停 resident | `Stop-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'`；确认无 `resident.mjs`/`node-agent.mjs` 进程 | 进程 0；最后心跳 ≤ 30s 前 |
| N3 | 备份 | §4.4（若开窗时未做） | 目录、config/resident、bundles 均在 |
| N4 | 解包 + 复制 | `Expand-Archive` 到 `C:\eaagp\nodepkg-1.0.0-p1-25-b1`；复制 `node-agent\*` 到 `C:\eaagp\node-agent`；复制 `bundles\*` | **保留** `config.env` / `resident.env`（不覆盖） |
| N5 | 改配置 | 在 supervisor **实际加载**的 resident 配置（`RESIDENT_CONFIG`；默认 `C:\eaagp\node-agent\resident.env`）中增加一行 `SESSION_PENDING_ROUTE=nodes`；若 P0 证明该变量只由 `config.env` 提供，则写 `config.env`。确认 `NODE_ID=node.win.1` 且与治理面登记一致 | `Select-String -Pattern '^SESSION_PENDING_ROUTE='` 恰好 1 行；`NODE_ID` 一致；不打印文件其他内容 |
| N6 | 启动 | `Start-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'`；看 `resident.log` | 任务 Running；无 `SESSION_FETCH_FAILED` / mTLS / digest 错误 |
| N7 | 路径与授权 | 治理面决策：`routeId=mkt.session.node.list`、`decision=PERMIT`、`reason=EXPLICIT_ALLOW`；legacy `mkt.session.list` 新行停止增长 | 15s 级轮询出现；5 分钟内 ≥ 10 次 PERMIT；legacy delta = 0 |

节点侧静态核对（不打印 secret）：

```powershell
(Get-Content C:\eaagp\node-agent\package.json -Raw | ConvertFrom-Json).version   # 1.0.0-p1-24（包内 package.json 未随 --version 改；以 zip sha 为准）
Select-String -Path C:\eaagp\node-agent\session-client.mjs -Pattern 'nodeSessions|pendingRoute' | Measure-Object | Select-Object Count
Get-Content C:\eaagp\node-agent\config.env | Select-String -Pattern '^SESSION_PENDING_ROUTE='
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = 'C:\eaagp\node-agent\resident.env' }
if (Test-Path $cfg) { "RESIDENT_CONFIG=$cfg"; Select-String -Path $cfg -Pattern '^SESSION_PENDING_ROUTE=' }
```

> `package.json` 版本仍是 `1.0.0-p1-24` 是因为构建用 `--version` 覆盖了包版本、未改源码；**发布物身份以 zip sha256 + MANIFEST.package.version + `session-client.mjs` 的 B-1 标记为准**。若要消除该标注差异，另立一行 `package.json` 版本提交，不在本窗口夹带。

> **`NODE_ID` 是发现路径的来源**：节点用 `NODE_ID` 构造 `/nodes/<NODE_ID>/sessions`，该值必须与 mTLS 证书在治理面登记的节点 id 一致。本窗口 `NODE_ID=node.win.1` **保持不变**；若 P0/N6 发现不一致，**停止**并先查注册/证书，不得通过改 `NODE_ID` 绕过（否则只会得到 `403 NODE_IDENTITY_MISMATCH` 或错误节点身份）。

**节点切换失败判据（任一 → R1）**：5 分钟内无 `mkt.session.node.list` PERMIT；出现 403/`ACTION_DENIED`；`SESSION_FETCH_FAILED`；心跳断档 > 60s；`resident` 反复重启。

---

## 9. 验证矩阵（窗口内，全部留 requestId / 决策 ID）

> 语义前提：`AUTHZ_PEP_MODE` **仍为 shadow**。因此合法请求的审计行是 `enforced=false`、`pepMode=shadow`；**不要**把 `enforced=false` 误读为“未生效”——授权由 handler 的 `requireNodeSessionRead` 执行。

### 9.1 探针准备

节点证书探针（在 `node.win.1` 本机，使用其 mTLS 证书；只读 GET）：

```powershell
$base = 'https://eaagp.lcetron.com:4433'
$resource = 'dshres.tenant-a.node.win.1.dsh.win.1'
$cert = 'C:\eaagp\secrets\node.crt'; $key = 'C:\eaagp\secrets\node.key'; $ca = 'C:\eaagp\secrets\ca.crt'
# 仅确认证书路径存在，不打印内容
Get-Item $cert,$key,$ca | Select-Object Name,Length
```

> 若实际证书文件名为 `node.pem`/`server.pem`，以 P0 记录的实际路径为准；**不得**复制/伪造他节点证书。

### 9.2 矩阵

| ID | 场景 | 方法 | 期望 | 证据 |
|---|---|---|---|---|
| V1 | 部署健康 | §7 G5 | 容器 running/restart 0；migrations 70；healthz 200 | `runtime/*.txt` |
| V2 | 新路由存在 | human 探针（下表 9.3 A） | **403 `NODE_IDENTITY_REQUIRED`**（非 404） | 响应 + requestId |
| V3 | 无 policy → 403 | 节点证书探针（B），policy 尚未 apply | **403 `ACTION_DENIED`**，`details.reasonCode=NO_MATCHING_POLICY` | 响应 + 决策行 DENY |
| V4 | 有 policy → 200/PERMIT | 节点证书探针（B），policy 已 apply | **200** `items:[…]`；决策 `PERMIT / EXPLICIT_ALLOW`；`enforced=false`、`pepMode=shadow`、`diff=MATCH` | 响应 + 决策样本 |
| V5 | human 访问新路由 | human 探针（A） | **403 `NODE_IDENTITY_REQUIRED`** | 响应 |
| V6 | 跨节点路径 | 节点证书探针（B）但 `:nodeId=node.lab.c1` | **403 `NODE_IDENTITY_MISMATCH`** | 响应 |
| V7 | 跨租户资源 | 节点证书探针（B）但 `resourceId=dshres.tenant-b.node.win.1.dsh.win.1` | **403 `SHR_RESOURCE_NOT_REGISTERED` 或 `SHR_TENANT_MISMATCH`**，不返回任何 session | 响应 + 决策 |
| V8 | service 身份 | 生产无可用 service 证书；**NOT RUN（生产）**，由 LAB 9/9 覆盖 | 403 `NODE_IDENTITY_REQUIRED` | LAB 证据 |
| V9 | legacy human 路由不变 | human `GET /api/v1/market/sessions` | **200**（空列表/既有行为），语义不变 | 响应 |
| V10 | 旧节点兼容 | 节点切换前，旧包 legacy 轮询 | 200；决策仍 `DENY / NO_ROLE_ASSIGNMENT`（预期噪音） | 决策计数 |
| V11 | 节点切换生效 | N7 | 新路由 PERMIT；legacy `mkt.session.list` 新行 0 | 决策计数 |
| V12 | 24h DENY=0 | §10 O1 | 新路由 `DENY=0`（负向探针之后起算） | SQL |
| V13 | 24h 5xx=0 | §10 O4 | `statusCode` 5xx **0**；`AUTHORIZATION_UNAVAILABLE` 0 | 日志/SQL |
| V14 | C1 运行态未回归 | 心跳/RIT/gateway 检查 | `node.win.1` registered、心跳 max gap ≤ 60s；RIT 续期 `PERMIT`；`RUNTIME_IDENTITY_MODE=enforce` 未变；`AUTHZ_PEP_MODE` 仍 unset | 决策/日志 |
| V15 | 无副作用 | 表计数 | `policy` 仅 +1 目标行；`tenant_config`/`market_grant`/`market_listing`/`approvals`/`market_session` **不变**（除非会话链路自然产生，需逐项解释） | SQL |

### 9.3 探针命令

**A. human 探针（403 预期）**

优先用真人 SSO cookie（只读）；若窗口内无法取得，可用受控短时 JWT 夹具（`sub=00002018`、`aud=mfg-console`、TTL ≤ 300s），并在证据中标注 `TEST FIXTURE`，不得当作真实 SSO 验收：

```bash
# 服务器：容器自身已有 JWT_SECRET，直接在容器内生成夹具（不落盘、不打印 secret；仅窗口内使用）
TOKEN=$(docker exec deploy-governance-1 node -e '
const {createHmac}=require("crypto");const now=Math.floor(Date.now()/1000);
const p={sub:"00002018",iat:now,nbf:now,exp:now+300,iss:"mfg-governance",aud:"mfg-console"};
const b=Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256",process.env.JWT_SECRET).update(b).digest("base64url"));')
curl -sS -o /tmp/v5.json -w 'V5_HTTP=%{http_code}\n' \
  -H "Authorization: Bearer $TOKEN" \
  "https://eaagp.lcetron.com:4433/api/v1/nodes/node.win.1/sessions?resourceId=dshres.tenant-a.node.win.1.dsh.win.1"
cat /tmp/v5.json
```

**B. 节点证书探针（200/403 预期）**

```powershell
$u = "$base/api/v1/nodes/node.win.1/sessions?resourceId=$resource&status=MANIFEST_READY"
curl.exe -sS -o v4.json -w "V4_HTTP=%{http_code}`n" --cert $cert --key $key --cacert $ca $u
Get-Content v4.json
# 决策：取响应 requestId（若无，取最近 1 分钟 mkt.session.node.list 行）
```

```sql
SELECT decided_at, subject, subject_kind, tenant_id, resource, action, decision, reason,
       environment->>'pepMode' AS pep_mode,
       environment->>'enforced' AS enforced,
       environment->>'diff' AS diff,
       environment->>'requestId' AS request_id
  FROM authorization_decisions
 WHERE environment->>'routeId'='mkt.session.node.list'
 ORDER BY decided_at DESC
 LIMIT 5;
```

期望（V4）：`subject=node.win.1`、`subject_kind=node`、`tenant_id=tenant-a`、`resource=market-session:*`、`decision=PERMIT`、`reason=EXPLICIT_ALLOW`、`pep_mode=shadow`、`enforced=false`、`diff=MATCH`。
`runtimeActor` 为 `null` 属 **B1-4 已知未达成**（纯 mTLS 无 RIT binding），**不作为本窗口失败项**，但必须在证据中如实记录。

### 9.4 判定

- **V1–V7、V9、V11–V15 全部符合**才算窗口验证通过；V8 明确 `NOT RUN（生产）`，不得写 PASS。
- 任一 403/500 非预期、或 V4 不是 PERMIT、或 V12/V13 非 0 → 按 §11 回滚对应层，并 STOP（S4–S8）。

---

## 10. 24h 观测（O1–O8）

**起算点 `T_switch`**：节点首次出现 `mkt.session.node.list` PERMIT 的时间（UTC）。所有 24h 统计从 `T_switch` 起算，**不包含**窗口内的负向探针（V3/V6/V7 的 DENY）；负向探针必须全部在 `T_switch` 之前完成。下文 `:'T_switch'` 为 psql 变量，执行前先 `\set T_switch '2026-12-09T06:40:00Z'`（示例，填实际 UTC）。

| # | 指标 | SQL / 命令 | 通过阈值 |
|---|---|---|---|
| O1 | 新路由 DENY 数 | `SELECT count(*) FROM authorization_decisions WHERE environment->>'routeId'='mkt.session.node.list' AND decision='DENY' AND decided_at >= :'T_switch'` | **0** |
| O2 | 新路由 PERMIT 数 / 频率 | 同条件 `decision='PERMIT'` 计数 + 逐小时 | ≈ 5,760/24h（15s 轮询；允许 ±20% 与重启空档），无长时间为 0 |
| O3 | 轮询间隔 | `PERMIT` 决策的 `lag` 最大间隔 | ≤ 60s；`>300s` = 0 |
| O4 | 5xx / 审计失败 | `docker logs --since "$T_switch" deploy-governance-1 2>&1 \| grep -c '"statusCode":5'`；`grep -c 'AUTHORIZATION_UNAVAILABLE'` | **0 / 0** |
| O5 | legacy 新行 | `routeId='mkt.session.list' AND decided_at >= :'T_switch'` | **0**（节点不再轮询 legacy） |
| O6 | 主体/租户 | `SELECT DISTINCT subject, subject_kind, tenant_id` | 仅 `node.win.1 / node / tenant-a` |
| O7 | 心跳 / RIT | §5.4 的心跳 gap、RIT `PERMIT` | 心跳 max gap ≤ 60s；RIT 续期无失败；`>300s` = 0 |
| O8 | 开关未变 | `printenv AUTHZ_PEP_MODE`（应无输出）；`printenv RUNTIME_IDENTITY_MODE`（enforce）；`.env.prod` sha 不变 | 三项全部不变 |

逐小时证据：`O1/O2` 每小时快照一条，保存为 `post/hourly-<HH>.tsv`；24h 结束后生成 `post/summary.txt` 并计算 `sha256sum`。

**24h 内出现任一情况 → 立即停止观测并上报/回滚**：O1 > 0（无法归因）、O4 > 0、O5 > 0、O7 心跳断档 > 5min、healthz 非 200 连续 > 1min、发现未登记的 env/compose 变更、节点被重注册/证书变更。

> **观测完成 ≠ 生产准入。** 本窗口只关闭 B-1 的部署与 24h 稳定性；`AUTHZ_PEP_MODE=enforce`、C1 AC7 全绿、C1 AC8 回滚演练、具名 QA/SEC 签核仍是独立门禁。

---

## 11. 回滚（按顺序，禁止跳层）

### R1 节点回 legacy（最快止血，先做）

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Stop-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
Start-Sleep -Seconds 3
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# 1) 从实际加载的 resident 配置删除 SESSION_PENDING_ROUTE 行（改前先备份）
#    若 P0 显示该变量写在 resident.env，请把下面两处 config.env 换成 resident.env（只改这一行，不打印/不外传）
$bk = "C:\eaagp\backups\b1-node-$stamp"
New-Item -ItemType Directory -Force $bk | Out-Null
Copy-Item C:\eaagp\node-agent\config.env (Join-Path $bk 'config.env.b1')
(Get-Content C:\eaagp\node-agent\config.env) | Where-Object { $_ -notmatch '^SESSION_PENDING_ROUTE=' } |
  Set-Content C:\eaagp\node-agent\config.env -Encoding UTF8

# 2) 如需包级回滚：恢复 node-agent 与 bundles 备份
# Copy-Item -Recurse -Force "C:\eaagp\backups\b1-node-$stamp\node-agent\*" C:\eaagp\node-agent
# Copy-Item -Recurse -Force "C:\eaagp\backups\b1-node-$stamp\bundles\*"   C:\eaagp\bundles

Start-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
Start-Sleep -Seconds 20
Get-Content C:\eaagp\logs\resident.log -Tail 30
```

验证：节点重新出现 `mkt.session.list` 200（shadow）；`mkt.session.node.list` 不再新增。

### R2 删除 policy

节点已回 legacy 后执行 §6.5 的 DELETE；验证目标行 0、节点 legacy 仍 200。

### R3 回滚治理面镜像

```bash
cd /opt/eaagp/deploy
docker tag deploy-governance:rollback-b1 deploy-governance:latest
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --force-recreate governance
# 注意：不要加 --build；加 --build 会从当前源码重建，回滚失效
docker inspect -f 'status={{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1
curl -sS -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8080/healthz
```

- 期望：镜像回到 `055be0b3…`，migrations 仍 70（无迁移要回），`.env.prod` sha 不变。
- 若 `rollback-b1` 不存在：从 `/opt/eaagp/backups/b-1-<window>/governance-src` 恢复源码并 `build`（较慢，但确定）；**不得**用全库 dump 恢复来“回滚代码”。

### R4 全量恢复（灾难）

仅当 R1–R3 均失败且影响扩大：恢复 B0 dump（会丢失窗口后写入，需 Human/DBA 批准），并恢复源码/节点备份。**不得**删除审计、不得改 `AUTHZ_PEP_MODE` 作为“回滚手段”。

### 回滚演练要求

- 本窗口前，至少完成一次 **非生产 LAB** 的 R1+R3 机械演练（节点配置回 legacy、镜像 tag 回切、healthz 恢复），记录耗时；未演练 → STOP（S0）。
- 生产 R1/R2/R3 仅为脚本与命令就绪，**未执行**；本包不把“命令可读”当作“已演练”。

---

## 12. 变更单、角色、见证人与停止点

### 12.1 变更单

| 项 | 值 |
|---|---|
| 编号 | `B-1-DEPLOY-20261208-01` |
| 类型 | 生产代码部署（治理面镜像）+ DB 单行 policy + 节点包/配置切换 |
| 影响面 | `node.win.1` 会话发现路由；治理面新增只读路由；不改变 human 路由、不改 env/compose/schema |
| 变更前 | 见 §2.6 / §5 基线 |
| 变更后 | 见 §3.1 |
| 回滚 | R1→R2→R3（§11） |
| 窗口 | **建议 2026-12-09（周三）14:00–15:30 CST**；24h 观测至 **2026-12-10 14:40 CST**（以 `T_switch` 为准）；收窗签核 12-10 15:30 CST |
| 备份窗口 | 开窗前 30 分钟完成 B0；B0 未完成不开窗 |
| 通信 | 开窗前通知 Manager/SEC/QA；窗口内禁止其他治理面/节点变更；结束发“完成/回滚”通报 |

**窗口选择理由**：F1–F3 已修复并合入 `integration/eaagp-20261207`（候选 `R` = `0235596`，LAB AC7 14/14），12-09 上午只需重新核对远端 tip、冻结 `R` 与源指纹；14:00 开窗可在当日工作时间内完成大部分验证与回滚支持；24h 观测覆盖一个完整工作日。若 `R` 未在 12-09 12:00 前冻结，窗口顺延到下一个工作日，**不得**跳过 AC7 复跑或源指纹核对赶窗口。

### 12.2 角色

| 角色 | 具名人 | 职责 | 状态 |
|---|---|---|---|
| Human（批准人） | Human | 批准窗口/范围/回滚；接受残余风险 | 本次仅授权“准备”；执行需另行放行 |
| 执行人（Ops） | 刘国良（`00002018`） | B0、构建、部署、policy、节点切换、验证、留证 | 待执行 |
| 见证人（第二人） | 黄国庆（`00001509`） | 独立核对 W-1…W-7，签署 | **待指定确认/待签**（本包不代签） |
| 回滚批准人 | Human | 触发 R1–R4 的最终决定 | 待授权 |
| QA | 具名 QA | 独立复算验证矩阵与 24h 数据 | 待指定 |
| SEC | 具名 SEC | F1–F3、B-1 主体/资源边界、直写 policy 的审计口径 | 待指定 |
| DBA（如需） | — | 全库 dump/恢复（仅 R4） | 待指定 |

> 双人规则：执行人 + 见证人；见证人独立执行只读命令核对，不替代 QA 复算与 SEC 书面结论。**本文件所有签署栏留空。**

### 12.3 见证人确认项（W-1…W-7）

| # | 确认项 | 期望 |
|---|---|---|
| W-1 | 源与镜像 | `R` 含 `9cdcdf0` + F1–F3；archive sha 与 §2.3 一致；新镜像 ID 已记录；dist 标记通过 |
| W-2 | policy 行 | 恰好 1 行：`node.win.1 / market-session:* / mkt.session.read / NULL / allow`；无 `market:*`、无 deny |
| W-3 | 无 policy 403 | 节点证书探针 403 `ACTION_DENIED` / `NO_MATCHING_POLICY`，有决策行 |
| W-4 | 有 policy 200/PERMIT | 探针 200；决策 `PERMIT / EXPLICIT_ALLOW`、`pepMode=shadow`、`enforced=false` |
| W-5 | 负向 403 | human 403 `NODE_IDENTITY_REQUIRED`；跨节点 403 `NODE_IDENTITY_MISMATCH`；跨租户 403 `SHR_*` |
| W-6 | 节点切换 | `SESSION_PENDING_ROUTE=nodes` 恰好 1 行；新路由 PERMIT 出现；legacy 新行 0 |
| W-7 | 24h 与未变项 | O1=0、O4=0、O5=0；`AUTHZ_PEP_MODE` 仍 unset、`RUNTIME_IDENTITY_MODE=enforce` 未变、env/compose sha 未变 |

### 12.4 停止点（STOP）

| # | 条件 | 动作 |
|---|---|---|
| S0 | 授权/窗口/见证人缺失；B0 未完成；回滚演练未做；基线不符（env、镜像、migrations、`AUTHZ_PEP_MODE`） | **不开窗** |
| S1 | G0 未过：F1–F3 未进入 `R`、AC7 未 14/14、B-1 9/9 或回归/tsc 失败 | **停止构建**；不部署 |
| S2 | 源归档/树/镜像标记不符；构建失败 | 停止；不替换容器 |
| S3 | 部署后 healthz ≠ 200、migrations ≠ 70、容器 restart > 0 | **R3** 回滚镜像 |
| S4 | 无 policy 探针不是 403（尤其 200） | 停止；**R3**；不插 policy |
| S5 | policy apply 报错，或无 policy→有 policy 探针不是 200/PERMIT | **R2 + R3** |
| S6 | human/跨节点/跨租户任一不是 403 | 停止；**R2 + R3** |
| S7 | 节点切换后 5 分钟无 PERMIT、出现 403、`SESSION_FETCH_FAILED`、心跳断档 > 60s | **R1**（节点回 legacy） |
| S8 | 24h 内 O1>0（非负向）、O4>0、O5>0、healthz 异常 | **R1→R2→R3（按需）**；上报 Human/SEC |
| S9 | 任何人提出顺带改 `AUTHZ_PEP_MODE`、改 env/compose、删审计、放宽 `market:*` | **拒绝并记录**；不在本窗口范围 |

### 12.5 签署（留空，不代签）

```
B-1 部署窗口 B-1-DEPLOY-20261208-01

执行人：刘国良（00002018）        签名：__________________  时间：____________（CST）
见证人：黄国庆（00001509）        签名：__________________  时间：____________（CST）
                                  确认：☐ W-1 ☐ W-2 ☐ W-3 ☐ W-4 ☐ W-5 ☐ W-6 ☐ W-7
回滚批准人：Human                 签名：__________________  时间：____________（CST）
Human（批准执行窗口）：            签名：__________________  时间：____________（CST）
QA（独立复算）：                   签名：__________________  时间：____________（CST）
SEC（书面结论）：                  签名：__________________  时间：____________（CST）

状态：PREPARED / NOT RUN — 本包未执行、未部署、未改 env、未写库。
```

---

## 13. 证据清单

### 13.1 服务器证据（`/opt/eaagp/evidence/b-1-<window>/`）

| 文件 | 内容 |
|---|---|
| `pre/old-image.txt`、`pre/rollback-image-inspect.txt` | 旧镜像 ID / created；回滚 tag |
| `pre/env-compose.sha256`、`pre/env-lines.txt`、`pre/runtime-mode-count.txt`、`pre/authz-pep-mode-count.txt` | env/compose 指纹；证明未改 |
| `pre/mfg_governance-b1-before.dump` + `.sha256` | 全库备份 |
| `pre/policy-before.tsv` | policy 前快照 |
| `pre/archive.sha256`、`pre/governance-src/` | 净源/源码备份 |
| `policy/sql.sha256`、`policy/apply.txt` | SQL 指纹与 psql 输出（含前后行） |
| `runtime/build.txt`、`runtime/new-image.txt`、`runtime/dist-markers.txt`、`runtime/up.txt` | 构建/替换/启动 |
| `node/` | 节点包 sha、config 前后（脱敏）、日志片段、任务状态 |
| `post/v1..v15-*.json/txt` | 每个探针的响应 + requestId/决策 ID |
| `post/hourly-*.tsv`、`post/summary.txt` | 24h 逐小时与汇总 |
| `README.md` + `SHA256SUMS` | 封存清单（`sha256sum -c` 全 OK） |

### 13.2 仓库证据

| 文件 | 内容 |
|---|---|
| [`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql) | 幂等 SQL（sha256 `ba4b2dd8…dd29`） |
| [`deploy/b-1-policy-selftest.mjs`](../../deploy/b-1-policy-selftest.mjs) | 可复跑的 SQL 自测（embedded PG；13/13 PASS） |
| [`evidence/b-1-policy-sql-20261208/README.md`](evidence/b-1-policy-sql-20261208/README.md) | SQL 本地自测 13/13 输出摘要与边界 |
| 本文件 | 部署包/矩阵/回滚/停止点 |
| G0 测试日志（执行时归档） | B-1 9/9、AC7 14/14、回归、tsc |

---

## 14. 未做 / 限制（必须保留）

- **未执行**：未连生产、未跑 SQL、未改 env/compose、未构建/部署镜像、未构建/发布节点包、未重启、未在治理面/节点发请求。
- **F1–F3 已修复并合入 `origin/integration/eaagp-20261207`（`c96a532`）**：LAB AC7 **14/14 PASS、0 `KNOWN_GAP`**（`shadowFolded` 12/12、N14 403、N12 `RUNTIME_SESSION_NOT_FOUND`）；生产 AC7-08/09 仍 **NOT RUN**，不得把 LAB 写成生产验收。
- **`R` 尚未正式冻结**：候选 `0235596` 已同时包含 `9cdcdf0 + c96a532`；窗口前必须重新核对远端 tip 并冻结完整 SHA，不允许用会移动的分支名作为发布源。
- **SQL 仅本地最小 schema 自测**（13/13），不是生产库执行；生产结果以 §6.3 psql 输出为准。
- **B-1 已知未达成 B1-4**：纯 mTLS 节点无 RIT `runtimeBinding` → `environment.runtimeActor=null`；本窗口不修，证据中如实记录。
- **V8（service 身份 403）生产 NOT RUN**；由 LAB 9/9 覆盖，不得写生产 PASS。
- **生产回滚未演练**（仅命令/脚本就绪）；非生产 LAB 的 R1+R3 演练为窗口前置（S0），**本轮亦未执行（NOT RUN）**。
- **24h 观测、5xx=0、业务表计数、跨租户真实节点负向**全部为 **NOT RUN**，需窗口执行。
- **未删除** 48,325 条历史 DENY；未改 legacy human 路由；未启用 `AUTHZ_PEP_MODE`。

---

## 15. 参考

- [B-1 问题登记](b-1-get-sessions-pdp-issue.md) §2/§5/§6
- [B-1 修复实现](b-1-fix-implementation.md) §3/§5/§6/§8
- [C1 AC7 负向矩阵](c1-ac7-negative-matrix.md) §4（F1/F2/F3）、§5
- [C1 Enforce 变更单](c1-enforce-change-record-20261208.md) §4（append-only/生效证明）、§7（R1 回滚）、§11（只读复现）
- [C1 非生产回滚演练](c1-rollback-drill.md)
- 代码：`governance/src/route-security.ts`（`mkt.session.node.list`）、`governance/src/delivery/session-api.ts`（`NODE_SESSION_PATHS` / `requireNodeSessionRead`）、`governance/src/pdp.ts`（node 主体匹配）、`node-agent/session-client.mjs`（`pendingRoute`）
- SQL：[`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql)

---

## 16. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-08 | 初版：固定 R/构建门禁、B0/P0、幂等 policy SQL 与本地 13/13 自测、治理面/节点切换步骤、V1–V15 矩阵、24h O1–O8、R1–R4 回滚、W-1…W-7、S0–S9；**只准备，未执行** |
