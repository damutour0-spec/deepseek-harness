# C1-IMAGE 部署包 v3：governance 候选 `c1-56a231b`（未执行）

- 状态：**v3 / PREPARED / NOT RUN**。本文件不授权部署，也不授权打开 enforce。
- 日期：2026-12-04（Asia/Shanghai）
- 当前决策：**HOLD**。v3 通过独立 QA 与 SEC 之前，不签署授权 A，不开部署窗口。
- 历史：v2 原文保留在 [deploy-package.md](./deploy-package.md)。v1 原文保留在 [deploy-package-v1.md](./deploy-package-v1.md)。**禁止按 v1 或 v2 的 §2 / §5 执行。**
- 源：tag `c1-56a231b` = `56a231b2433bf97aed28130d4c292811149a3532`
- 本地镜像：`eaagp-governance:c1-56a231b` = `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb`（只证明源可构建；**禁止** `docker save` / scp 这只镜像）
- 可执行步骤：
  - [switch-source-two-phase.sh](./switch-source-two-phase.sh)
  - [deploy-governance-v3.sh](./deploy-governance-v3.sh)
  - [rollback-r4.sh](./rollback-r4.sh)
  - 公共函数 [c1-v3-lib.sh](./c1-v3-lib.sh)
- 本机沙箱记录：[failure-injection-test-report.md](./failure-injection-test-report.md)。沙箱 PASS 不是生产 PASS。

## 修订说明（v2 → v3）

| # | 缺口 | v3 落实 |
|---|---|---|
| 1 | v2 §5 只把旧镜像指回 `:latest`，源目录仍是新版本。之后 `docker compose up --build` 会把已回滚的版本再构建出来。 | R4 先把新源移出正式路径留证，再把备份恢复到 `/opt/eaagp/governance`，校验树哈希，然后才 `--no-build --force-recreate`。成功标准写在 §5。 |
| 2 | v2 先移走正式目录再 `tar`。`tar` 自身失败时 `set -e` 退出，正式目录可能已经不在，恢复分支覆盖不到。 | 两阶段：归档只解到暂存目录；正式目录在阶段 A 全部通过之后才切换。切换失败立刻恢复旧目录；恢复再失败则停机人工处置，不再 build / up。 |
| 3 | v2 §0.1 允许同一个 worker 既操作又见证。 | 生产签核的操作人与见证人必须是两个主体。见证人独立核对 §0.3，不能复述操作人结论。 |
| 4 | v2 用镜像前缀和 sha 前缀做最终比较。 | 前缀只做人工快停。最终比较用完整值。仓库里没有完整 OLD_ID，窗口当场由双方独立 `docker inspect` 写入证据后再比较。 |

业务范围、迁移策略和授权边界不改。授权 A 仍然只是：用 `c1-56a231b` 的源在主机重建并替换 governance。

## 两个授权点

| 授权 | 做什么 | 本包状态 |
|---|---|---|
| **A. 部署镜像** | 用 `c1-56a231b` 的源在主机重建并替换 governance | **未授权、未执行** |
| **B. enforce 开窗** | 只改 `RUNTIME_IDENTITY_MODE=enforce`，并做 AC7 | **未授权、未执行。本包不开跑 AC7，也不标 AC7 PASS** |

只拿到 A 就停在 B 前面。A 不改 `.env.prod`，不写 `tenant_config`，不改 `schema_migrations`，不把模式切到 enforce。v3 不准备任何会自动打开 enforce 的步骤。

文档写完、沙箱通过、以后的 QA PASS 或 SEC PASS，都不等于生产已经获授权。

---

## 0. 变更单

### 0.1 字段（生产签核）

范围文字只写这一句：

> 用 c1-56a231b 的源在主机重建并替换 governance

| 字段 | 最终要求 |
|---|---|
| 操作人 | Grok worker。执行切换、构建和 `rollback-r4.sh` |
| 见证人 | Kimi worker。与操作人不是同一个主体 |
| 回滚责任人 | Grok worker 执行 `rollback-r4.sh`。Kimi worker 独立核验 R4 的前置条件和恢复结果；核验失败不得补签 |
| QA | Kimi QA |
| 集成 | Manager |
| Human 签署 | Human。须书面接受 §7 的每一条残余，而不是只签「同意部署」 |

Lab 里曾经允许同一个 worker 兼操作和见证。**生产签核不得沿用。** 不得用同一 worker 的两个身份、两张任务单或两份报告模拟双人见证。

明确不做：enforce、修改 `.env.prod`、插入/更新/删除 `tenant_config`、修改 `schema_migrations`、跑 AC7、SSH secret 轮换、`docker image prune`、生产库清理、把本地镜像 save/scp 到生产主机、改其他服务。

### 0.2 基线（只认 2026-12-03 preflight 的完整值）

不使用 2026-12-02 文档里的镜像 `sha256:1e01f243…`，也不使用「69 条迁移、v64 尚未应用、`tenant_config` 0 行」。

现场必须记录下面这些**完整值**。镜像前缀和 sha 前缀只供人眼快速识别。

| 项 | 要求 |
|---|---|
| 完整 OLD_ID | 窗口当场 `docker inspect -f '{{.Image}}' deploy-governance-1` 的全文。仓库没有这 64 位 hex 的后缀。前缀不是 `48684e18`，或全文里出现 `1e01f243`，立即停止 |
| 当前容器 ID | `docker inspect -f '{{.Id}}' deploy-governance-1` 全文 |
| 当前源代码 commit | 目录能被 git 验证时记录 `git rev-parse HEAD`。不能验证时写 `NO_GIT_METADATA`，以源目录树哈希为基线 |
| 源代码目录树哈希 | 切换前由脚本写入 `source-baseline.txt` 的 `tree_sha256`。算法见 §2.0，不是只记目录名 |
| 源目录备份路径、完成时间、完整性 | 同一份 `source-baseline.txt`：`backup_path`、`backup_finished_at`、`backup_integrity=PASS`，以及重新计算的 `backup_sha256` |
| `.env.prod` 完整 SHA256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` |
| `.env.prod` 行数 | **46** |
| `schema_migrations` | **70** 行；`max(filename)` = `migration-v64-p1-tenant-config.sql` |
| v64 迁移行 | **1** |
| `tenant_config` | **1** 行 |
| Preflight 时间戳 | 当场记录，写入证据目录 |
| 近 24 小时 `runtime_audit_event` | 计数，以及证据来自哪条只读 SQL。本包不预填这个数字。变更单上没有当场记录就停止 |

换上之后的迁移日志必须是 **`applied=0 skipped=70 total=70`**。

最终比较用完整字符串相等。现场基线与本表不一致时立即停止。不允许为了凑文档去改数据库、迁移记录或环境变量。

实验空库的 `applied=70 skipped=0 total=70` 只说明镜像里有 70 个迁移文件。生产库这 70 个已经记过，所以正确结果是一行都不新应用。

### 0.3 见证人独立核验

见证人自己执行只读命令，逐项写出自己读到的完整值。不能只抄操作人的结论。下面任何一项无法独立核验，就停止，不得补签。

1. §0.2 生产基线
2. §3 当场 preflight
3. 归档 SHA256
4. OLD_ID 完整镜像 ID
5. 回滚 tag 与 OLD_ID 一致
6. 新镜像 ID
7. 部署后迁移结果
8. healthz
9. `tenant_config` 行数
10. `.env.prod` SHA256
11. 是否触发停止条件
12. 是否需要执行 R4

操作人把 `C1_REQUIRE_WITNESS_FILE=1`，并把见证人自己写入的完整 OLD_ID 文件传给 `WITNESS_OLD_ID_FILE`。文件缺失或与操作人当场 inspect 不一致时，脚本在移动源目录之前退出。这个文件门不能代替见证人本人；沙箱里由同一进程写两边，**不算**双人见证。

---

## 1. 镜像身份（本机，供对照，不是生产 digest）

与 v2 相同，没有重打本地候选镜像。

| 项 | 值 |
|---|---|
| commit / tree | `56a231b2433bf97aed28130d4c292811149a3532` / `f101cd37600a514f3694c07c3b22fda6e09ec3d4` |
| `governance/` tree | `8641bfde755747f33858f7eab226c98b10a0f092` |
| archive sha256 | `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36`（10,158,080 B，638 文件） |
| 本地 Image ID / manifest list | `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb` |
| Base | `node:22-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da` |

生产 compose 在主机上 `build`。主机镜像 Id **另行记录**，允许与本地 `624862f2…` 不同。不得 `docker save` 或 scp 本地镜像来代替主机构建。

---

## 2. 部署步骤（授权 A + Human 已签核 §7，现在不要执行）

窗口期间禁止 `docker image prune`（含 `prune -a` 与 `system prune`）。禁止 `docker save` / scp。脚本在生产路径上拒绝 `C1_SANDBOX=1`，也拒绝沙箱专用变量 `DEPLOY_UP_COMPOSE_FILE`。

执行前，操作人和见证人分别计算下面四个脚本的 SHA256，与 [sha256-manifest-v3.txt](./sha256-manifest-v3.txt) 逐字比对。不一致就停止。工作区必须干净，HEAD 必须是已审查的那次提交。

### 2.0 源目录身份

树哈希只含相对路径和文件字节，不含目录自己的名字，也不含 owner / mtime / mode。备份从 `governance` 改名为 `governance.bak-c1-image-$STAMP` 时，哈希必须保持不变。跨文件系统复制后用同一个算法比对。Git commit 不可验证时，这份哈希就是基线。

### 2.1 阶段 A：准备新目录

`switch-source-two-phase.sh` 在正式目录仍在原地时做这些事：

1. 记录正式目录的 git commit（没有则 `NO_GIT_METADATA`）和树哈希。
2. 校验归档 SHA256 等于 `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36`。
3. 拒绝绝对路径、`..`、以及不是 `governance/` 前缀的成员。然后把归档解到暂存目录，而不是 `/opt/eaagp/governance`。
4. 检查暂存目录里非空的 `Dockerfile`、`package.json`、`src/runtime-identity/audience-registry.ts`，以及 `db/` 目录。拒绝符号链接。
5. 记录暂存目录树哈希和文件数。
6. 任一检查失败：隔离或删除暂存目录，正式目录不动，退出码 10。

### 2.2 阶段 B：切换正式目录

只有阶段 A 通过才进入。

1. 备份路径已存在，或把正式目录改名到备份路径失败：不切换，退出码 20。
2. 暂存目录和 `/opt/eaagp` 不在同一文件系统时，先 `cp -a` 到目标文件系统上的临时目录，树哈希一致之后才允许改名。不把跨设备 `mv` 当成原子操作。
3. 正式目录与 `/opt/eaagp` 不在同一文件系统时，拒绝移动并恢复现场。
4. 同一文件系统内 `mv` 正式目录到 `governance.bak-c1-image-$STAMP`，立刻重算哈希。与切换前不一致则把备份移回，退出码 20。
5. 再把已在目标文件系统上的新目录改名为 `/opt/eaagp/governance`。失败则把备份移回。移回后的哈希必须等于切换前。成功为退出码 30（正式目录已是旧源）。移回也失败则写 `MANUAL_STOP.txt`，退出码 99，之后禁止 build 和 up。
6. 切换成功后，正式目录树哈希必须等于暂存目录树哈希。证据写入 `$EVID/source-baseline.txt`。

### 2.3 构建、一次性检查、替换

`deploy-governance-v3.sh` 在切换之前只做只读门：完整 OLD_ID、见证人文件、`.env.prod` 全文哈希与 46 行、数据库 70 / v64=1 / `tenant_config`=1、回滚 tag 已经存在时必须已经指向 OLD_ID。任一失败都不移动源目录。

通过之后：

1. 调用两阶段切换。退出码不是 0 就不再 build、不再 up。退出码 99 进入人工处置。
2. `docker compose ... build governance`。失败则把新源移到 `governance.failed-$STAMP` 留证，把备份恢复为正式目录，确认容器 ID 和镜像仍是 OLD_ID。构建如果已经移动了 `:latest`，把它指回回滚 tag，但不 recreate。退出码 40。
3. `docker run --rm --entrypoint sh "$NEW_ID" -c 'test -s /app/dist/runtime-identity/audience-registry.js'`。失败则同样只恢复源目录并保持在跑容器不动。
4. `docker compose ... up -d --no-deps --no-build --pull never --force-recreate governance`。失败则执行完整 R4。
5. 验收：容器镜像等于新 ID、`running`、`RestartCount=0`、healthz 连续 3 次 200（间隔 5 秒）、`.env.prod` 与数据库快照未变。任一失败执行完整 R4。

`--force-recreate` 用来保证替换的是容器实际镜像，而不是 compose 认为配置没变时留下的旧容器。`--no-deps` 避免牵动 postgres、nats、caddy。build 不传 `--pull`，避免窗口里改拉基础镜像。

生产调用（授权 A 签署之后才在主机上跑；现在不要跑）：

```bash
export EAAGP_ROOT=/opt/eaagp
export ARCHIVE=/tmp/governance-56a231b.tar
export EXPECTED_SHA256=940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36
export CONTAINER=deploy-governance-1
export POSTGRES_CONTAINER=deploy-postgres-1
export LATEST_TAG=deploy-governance:latest
export ROLLBACK_TAG=deploy-governance:pre-c1-56a231b
export COMPOSE_DIR=/opt/eaagp/deploy
export COMPOSE_FILE=/opt/eaagp/deploy/docker-compose.prod.yml
export COMPOSE_ENV_FILE=/opt/eaagp/deploy/.env.prod
export COMPOSE_PROJECT=deploy
export ENV_PROD_PATH=/opt/eaagp/deploy/.env.prod
export ENV_PROD_SHA256=044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2
export ENV_PROD_LINES=46
export HEALTHZ_URL=http://127.0.0.1:8080/healthz
export REQUIRE_IMAGE_PREFIX=48684e18
export REJECT_IMAGE_PREFIX=1e01f243
export C1_REQUIRE_WITNESS_FILE=1
export WITNESS_OLD_ID_FILE=/opt/eaagp/evidence/witness-old-image.txt
# 双方独立 inspect 得到同一个完整 ID 之后才设置 EXPECTED_OLD_ID
# 不要设置 C1_SANDBOX，不要设置 DEPLOY_UP_COMPOSE_FILE
bash deploy-governance-v3.sh
```

操作端事先用 `git archive --format=tar -o governance-56a231b.tar c1-56a231b governance` 生成归档。sha256 必须是上面的 `EXPECTED_SHA256`。不要打包工作区。

---

## 3. 窗口当场重跑 §9（只读，过不了就不做 §2）

命令与 [`c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §9 相同。不打印 secret，不改状态。本包此前没有在生产上跑过这些命令。

当场结果必须等于 §0.2 的完整值。下面任一情况停止，不要 build：

- `.env.prod` 不是 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，或不是 46 行；
- `schema_migrations` 不是 70，或 `max(filename)` 不是 `migration-v64-p1-tenant-config.sql`，或 v64 行数不是 1；
- `tenant_config` 不是 1 行；
- 运行中镜像完整 ID 的前缀不是 `48684e18`，或全文含 `1e01f243`；
- 见证人文件里的完整 ID 与操作人 inspect 不一致；
- break-glass：`RUNTIME_IDENTITY_LEGACY_JWT=allow`、存在 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、或 `AUTH_DISABLED=true`；
- 近 24 小时审计计数没有当场记录，或与见证人独立读到的计数不一致。

换镜像**之前**，旧镜像里没有 `/app/dist/runtime-identity/audience-registry.js`。这是预期，**不是**本次停止条件。换镜像之后才要求 `G1B_CODE=yes`。

---

## 4. 部署后检查

### 4.1 授权 A 通过标准（模式仍未设置）

| 检查 | 期望 |
|---|---|
| 容器 | `running`，`RestartCount=0`，镜像完整 ID 等于 `$EVID/new-image.txt`，不是 OLD_ID |
| healthz | 200，连续 3 次，间隔 5s |
| 迁移日志 | 恰好 `applied=0 skipped=70 total=70` |
| `schema_migrations` | 仍是 70；max 仍是 `migration-v64-p1-tenant-config.sql`；v64 行数仍是 1 |
| `tenant_config` | 仍是 **1** 行 |
| G1-B | `test -s /app/dist/runtime-identity/audience-registry.js` → `G1B_CODE=yes` |
| 启动 | 日志没有 `endpoint audience registry is not consistent`；有 listening |
| 模式 | `printenv RUNTIME_IDENTITY_MODE` 为空。已是 `enforce` 则停止并 R4 |
| `.env.prod` | 全文仍是 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，仍是 46 行 |
| 源目录 | 树哈希等于切换后记录的暂存哈希，也就是 `c1-56a231b` 的归档内容 |

日志不是 `applied=0 skipped=70 total=70` 时：停止并按 §5 做完整 R4。不要手工 `npm run migrate`，不要删迁移记录，不要改 `tenant_config`。

本机实验是空库、`DEPLOYMENT_ENV=development`。它不能代替上表。

### 4.2 AC7

AC7 属于**授权 B**。本窗口不开跑，本包不标 AC7 PASS。授权 A 通过不等于 AC7 通过。

---

## 5. R4

**R4 的成功标准是恢复部署前的运行环境和可再次构建的源代码环境，而不是仅让旧容器重新运行。**

回滚后正式源目录必须是部署前的树。否则维护人员执行 `docker compose up --build` 时，会把这次已经回滚的 `c1-56a231b` 再构建进去。

R4 不修改 `.env.prod`、`tenant_config`、`schema_migrations`。不 `docker image prune`。`up` 必须带 `--no-build`。脚本里没有 build 子命令。

### 第一步：确认条件，任一失败则不自动回滚

- 证据里的 OLD_ID 是 `sha256:` 加 64 位 hex；
- `deploy-governance:pre-c1-56a231b` 的镜像 ID 等于该 OLD_ID；
- 旧源备份目录存在；
- 备份树哈希等于 `source-baseline.txt` 里的 `backup_sha256`，且 `backup_integrity=PASS`；
- `.env.prod` 全文哈希和行数仍是基线；
- 数据库仍是 70 / max=v64 文件名 / v64 行数 1 / `tenant_config` 1。

做不到就写 `MANUAL_STOP.txt`，退出码 50。不移动目录，不改 tag。

### 第二步：恢复源目录

- 把当前正式目录改名为 `governance.rolled-new-$STAMP`，留下新版本现场，不删除；
- 把旧备份恢复到 `/opt/eaagp/governance`；
- 恢复后的树哈希必须等于部署前基线；
- 留下的新源树哈希不得与正式目录相同。

两条 `mv` 都必须在同一文件系统上。跨文件系统则停止自动回滚。

### 第三步：恢复旧镜像

- `docker tag deploy-governance:pre-c1-56a231b deploy-governance:latest`
- tag 之后的 ID 必须仍是 OLD_ID，然后才允许：
- `docker compose ... up -d --no-deps --no-build --pull never --force-recreate governance`

不允许触发 Docker 构建。

### 第四步：同时满足才算 R4 PASS

| 检查项 | 通过标准 |
|---|---|
| 源目录 | 树哈希等于部署前基线 |
| 源目录 SHA256 | 与 `backup_sha256` 完全一致 |
| OLD_ID | 与部署前完整镜像 ID 一致 |
| 回滚 tag | 指向 OLD_ID |
| 实际容器镜像 | 等于 OLD_ID |
| 容器状态 | running |
| RestartCount | 0 |
| healthz | 连续 3 次 200，间隔 5 秒 |
| `.env.prod` | 全文哈希与行数未变化 |
| `tenant_config` | 仍为 1 行，且与回滚前快照一致 |
| `schema_migrations` | 仍为 70 行，max 与 v64 行数未变，且与回滚前快照一致 |

某一项无法验证时，脚本打印 `R4_RESULT=NOT_PASS`，不得记成 R4 PASS。

回到旧镜像之后，`audience-registry.js` 应不存在。这是回滚成功的样子。不改 `.env.prod`。若有人已经做了授权 B，先按就绪包 §6.2 恢复 env，再决定要不要做 R4；两步不要并成一次改配置。

触发：构建失败（只恢复源，容器未换则不 recreate）、一次性文件检查失败（同上）、容器替换失败、部署后验收失败、Human 叫停。`applied=0 skipped=70 total=70` 本身不触发 R4。

---

## 6. 停止点

| 条件 | 处置 |
|---|---|
| 没有授权 A，或 Human 未按 §7 逐条签核 | 不部署 |
| 没有授权 B | 不改 `RUNTIME_IDENTITY_MODE`，不开跑 AC7 |
| 当场 §3 与 §0.2 任一完整值不符 | 不切换源目录，不 build |
| 见证人不能独立核验 | 停止，不补签 |
| 归档 sha 不匹配 | 正式源目录不变 |
| `tar` 列出或解包失败 | 正式源目录不变 |
| 暂存目录缺关键文件或结构异常 | 隔离暂存目录，正式源目录不变 |
| 旧目录备份失败 | 不切换正式目录 |
| 新目录切换失败 | 恢复旧正式目录 |
| 切换失败且恢复也失败 | 停止后续全部部署操作，人工处置 |
| 回滚 tag 已指向别的镜像 | 不覆盖 tag，不 build |
| 新镜像构建失败 | 不替换在跑容器；恢复旧源目录；`:latest` 若已离开 OLD_ID 则指回 |
| 一次性容器文件检查失败 | 不替换在跑容器；恢复旧源目录 |
| 容器替换失败或部署后验收失败 | 完整 R4 |
| 窗口内有人要 `docker image prune` | 拒绝 |
| 有人要 `docker save` / scp 本地 `624862f2…` | 拒绝 |
| 换上后日志不是 `applied=0 skipped=70 total=70`，或 `tenant_config` 不是 1 行 | 完整 R4。禁止补迁移、禁止清表 |
| `.env.prod` 在窗口内变化 | 停止并完整 R4 |
| 换镜像前发现当前镜像没有 G1-B | **不停止**。那是旧镜像的预期 |

任何失败都不得跳过检查继续部署。

---

## 7. Human 签核时需一并书面接受的残余

签核文字必须逐条接受下面 7 项。只签「同意部署」不够。

1. 换镜像后，全局门立即按注册表选择受众。
2. 该变化在 Shadow 模式下也会生效。
3. 新增纯 Bearer、受众 `eaagp-runtime-resolve`、`POST /api/v1/runtime/resolve` 放行路径。
4. mTLS 无 RIT 的请求仍在 Shadow 下折叠。
5. 只有独立授权 B 之后才允许开启 Enforce。
6. 本次授权 A 不等于 AC7 PASS。
7. 本次授权 A 不代表所有运行行为完全不变。

v2 已经写明、本版不删减的其余残余：

- 注册表不一致时新容器起不来并重启。恢复靠完整 R4（旧镜像 tag **和** 旧源目录），不手工改 `schema_migrations`，不用全库 dump。本次无新 SQL，失败启动不会改表。
- 既有残余非本次引入：生产配置断言不检查 `ALLOW_ADMIN_ISSUE` 与 `RUNTIME_IDENTITY_MODE`（拼写回退 shadow）；shadow 下路由 PEP 折叠 scope/会话失败；G1-OL R-3…R-10。授权 B 仍受就绪包 §8 约束。
- 实验库验证是 `DEPLOYMENT_ENV=development`。生产 TLS / 企业微信断言在该镜像上 NOT RUN。首次生产启动若断言失败，进程在 listen 前退出，此时走完整 R4。
- 本地镜像无 OCI revision 标签。身份以归档 sha 加上窗口内记录的主机镜像完整 ID 为准。

---

## 8. NOT RUN

生产部署、主机重建、容器替换、当场 preflight、AC7、enforce、生产上的 R4、镜像 push、`docker save`、SSH、改 `.env.prod`、写 `tenant_config`、改 `schema_migrations`、secret 轮换、`docker image prune`、生产库清理：**全部 NOT RUN**。

本机候选镜像实验见 [build-evidence.md](./build-evidence.md)。本机故障注入见 [failure-injection-test-report.md](./failure-injection-test-report.md)。两份都不是 §4.1 的生产 PASS。

v3 的 QA 审查和 SEC 审查：**NOT RUN**（由后续独立审查填写，本包不代写）。

---

## 9. 决策门

| 验收项 | 当前 |
|---|---|
| R4 源目录恢复 | 沙箱 PASS，生产 NOT RUN |
| R4 镜像恢复 | 沙箱 PASS，生产 NOT RUN |
| 两阶段目录切换 | 沙箱 PASS，生产 NOT RUN |
| 解包失败恢复 | 沙箱 PASS，生产 NOT RUN |
| 构建失败恢复 | 沙箱 PASS，生产 NOT RUN |
| 容器替换失败恢复 | 沙箱 PASS，生产 NOT RUN |
| 操作人与见证人独立 | 变更单已分开指定；窗口见证 NOT RUN |
| 完整基线证据 | 变更单已要求；生产现场记录 NOT RUN |
| QA 审查 | NOT RUN |
| SEC 审查 | NOT RUN |
| 授权边界 | 无越权 |
| 生产操作 | NOT RUN |

QA 或 SEC 未通过时继续 HOLD。全部通过之后，只能把下面这一件事提交给 Human，并且不得与授权 B 合并：

是否批准授权 A：用 c1-56a231b 的源在主机重建并替换 governance。
