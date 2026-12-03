# C1-IMAGE 部署包 v2：governance 候选 `c1-56a231b`（未执行）

- 状态：**v2 / PREPARED / NOT RUN**。本文件不授权部署，也不授权打开 enforce。
- 日期：2026-12-03（Asia/Shanghai）
- 修订：SEC 复核 v1 为 CONDITIONAL。v1 原文在 [deploy-package-v1.md](./deploy-package-v1.md)，**禁止按 v1 的迁移数字执行**。
- 源：tag `c1-56a231b` = `56a231b2433bf97aed28130d4c292811149a3532`
- 本地镜像：`eaagp-governance:c1-56a231b` = `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb`（只证明源可构建；**禁止** `docker save` / scp 这只镜像）
- 证据：[build-evidence.md](./build-evidence.md)
- 对照：本分支 [`docs/ops/c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §4.1 / §6.4 / §9。§9 里「镜像不含 G1-B 就停止」在本窗口的读法见 §3，不沿用原文当停止条件。

## 修订说明（v1 → v2，对应 SEC 五条）

| # | SEC 条件 | 落实位置 |
|---|---|---|
| 1 | 基线只认 2026-12-03 preflight：旧镜像 `48684e18…`（源 `92f05d7`），不认 `1e01f243…`；`.env.prod` sha `044eb636…`、46 行；`schema_migrations` 70，max 为 `migration-v64-p1-tenant-config.sql`，v64 行数 1；换上后日志必须是 `applied=0 skipped=70 total=70`；`tenant_config` 保持 1 行。删掉「applied=1 skipped=69、tenant_config 0 行」。禁止按旧数字补迁移或清表。 | §0.2、§4.1、§6 |
| 2 | build 前 `deploy-governance:pre-c1-56a231b` 的 Id 必须等于当时的 OLD_ID，tag 指向别的镜像就停止；窗口内禁止 `docker image prune`；`up` 使用 `--no-deps --no-build`；`up` 前用一次性容器确认新镜像里 `audience-registry.js` 非空，缺文件不替换在跑容器。 | §2 步骤 3–5 |
| 3 | 命令非零即停；归档 sha 必须是 `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36` 才解包；解包结果必须是 `/opt/eaagp/governance`，否则把 `.bak` 移回并停止；禁止 `docker save`/scp 本地 `624862f2…`；主机重建后的 digest 另行记录，允许与本地不同。 | §2 脚本 `set -euo pipefail`、步骤 1–4 |
| 4 | 变更单写明操作人、见证人、回滚责任人、Human 签署。Lab：worker 操作+见证、Kimi QA、Manager 集成、Human 签核。范围只写「用 c1-56a231b 的源在主机重建并替换 governance」。不做 enforce、不改 `.env.prod`、不写 `tenant_config`、AC7 不开跑。§9「镜像不含 G1-B 就停止」改为换镜像前的预期，不是本次停止条件。 | §0.1、§3、§4.2 |
| 5 | 窗口当场重跑 §9：env sha、迁移 max、break-glass（`LEGACY_JWT=allow`、`ALLOW_ADMIN_ISSUE`、`AUTH_DISABLED=true`）或 24h 审计与基线不一致即停止。 | §3 |

## 两个授权点

| 授权 | 做什么 | 本包状态 |
|---|---|---|
| **A. 部署镜像** | 用 `c1-56a231b` 的源在主机重建并替换 governance | **未授权、未执行** |
| **B. enforce 开窗** | 只改 `RUNTIME_IDENTITY_MODE=enforce`，并做 AC7 | **未授权、未执行。本包不开跑 AC7，也不标 AC7 PASS** |

只拿到 A 就停在 B 前面。A 不改 `.env.prod`，不写 `tenant_config`，不把模式切到 enforce。

---

## 0. 变更单

### 0.1 字段（Lab 模式）

范围文字只写这一句，不加别的变更：

> 用 c1-56a231b 的源在主机重建并替换 governance

| 字段 | Lab 填写 |
|---|---|
| 操作人 | worker（操作） |
| 见证人 | worker（见证；Lab 里操作和见证是同一 worker） |
| 回滚责任人 | worker（按 §5 执行 R4） |
| QA | Kimi QA |
| 集成 | Manager |
| Human 签署 | Human 签核。签核时一并书面接受 §7 残余 |

明确不做：enforce、修改 `.env.prod`、插入/更新/删除 `tenant_config`、跑 AC7。AC7 属于授权 B。

### 0.2 基线（只认 2026-12-03 preflight）

不使用 2026-12-02 文档里的镜像 `sha256:1e01f243…`，也不使用「69 条迁移、v64 尚未应用、`tenant_config` 0 行」。

| 项 | 2026-12-03 基线 |
|---|---|
| 运行中镜像 | Id 含 `48684e18`，源 `92f05d7`。不是 `1e01f243` |
| `.env.prod` | sha256 以 `044eb636` 开头，**46** 行。窗口内不得变化 |
| `schema_migrations` | **70** 行；`max(filename)` = `migration-v64-p1-tenant-config.sql` |
| v64 迁移行 | **1** |
| `tenant_config` | **1** 行。不插入、不更新、不删除 |
| 换上之后的迁移日志 | **`applied=0 skipped=70 total=70`** |

任一数字与上表不符即停止。禁止为了凑成 v1 的 `applied=1 skipped=69` 去手工补迁移，禁止删 `schema_migrations` 行，禁止把 `tenant_config` 清成 0 行或删表。

实验空库的 `applied=70 skipped=0 total=70` 只说明镜像里有 70 个迁移文件。生产库这 70 个已经记过，所以正确结果是一行都不新应用。

---

## 1. 镜像身份（本机，供对照，不是生产 digest）

| 项 | 值 |
|---|---|
| commit / tree | `56a231b2433bf97aed28130d4c292811149a3532` / `f101cd37600a514f3694c07c3b22fda6e09ec3d4` |
| `governance/` tree | `8641bfde755747f33858f7eab226c98b10a0f092` |
| archive sha256 | `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36`（10,158,080 B，638 文件） |
| 本地 Image ID / manifest list | `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb` |
| linux/amd64 manifest | `sha256:300120b9c16ee2dcc5a812bffaff29da024be662ec0065e4e90ba41fd0384d20` |
| Image config | `sha256:c52b14952256b818c56a9d01644c495253202c38c5f448d44e57d8d0a87cd24b` |
| Attestation manifest | `sha256:4ace58150264b249ffba31dd00ebfe2843d0263a3c44fe9011265a757fdfd71d` |
| Base | `node:22-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da` |
| OCI revision 标签 | 无。身份以归档 sha 加上窗口内记下的**主机**镜像 Id 为准 |

生产 compose 在主机上 `build`。主机镜像 Id **另行记录**，允许与本地 `624862f2…` 不同。不得 `docker save` 或 scp 本地镜像来代替主机构建。

---

## 2. 部署步骤（授权 A + Human 已签核，现在不要执行）

下面整段在主机上跑。`set -euo pipefail`：任一条非零就停，不要跳过失败行继续。窗口期间禁止 `docker image prune`（含 `prune -a` 与 `system prune`）。

```bash
#!/bin/bash
# 范围：用 c1-56a231b 的源在主机重建并替换 governance
# 禁止：enforce、改 .env.prod、写 tenant_config、AC7、docker save/scp 本地 624862f2、docker image prune、手工补迁移、清表
set -euo pipefail
cd /opt/eaagp/deploy
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
EVID="/opt/eaagp/evidence/c1-image-$STAMP"
sudo mkdir -p "$EVID"

# 0) 当场 preflight 的硬门在 §3。这里只接住已经核对过的 OLD_ID。
OLD_ID=$(docker inspect -f '{{.Image}}' deploy-governance-1)
printf '%s\n' "$OLD_ID" | tee "$EVID/old-image.txt"
case "$OLD_ID" in
  *48684e18*) ;;
  *) echo "STOP: running image is not baseline 48684e18"; exit 1 ;;
esac
case "$OLD_ID" in
  *1e01f243*) echo "STOP: refused 2026-12-02 image 1e01f243"; exit 1 ;;
esac

# 1) 归档 sha 全字匹配才解包。不匹配则不动 /opt/eaagp/governance。
EXPECTED=940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36
GOT=$(sha256sum /tmp/governance-56a231b.tar | awk '{print $1}')
if [ "$GOT" != "$EXPECTED" ]; then
  echo "STOP: archive sha $GOT"
  exit 1
fi
sudo mv /opt/eaagp/governance "/opt/eaagp/governance.bak-c1-image-$STAMP"
sudo tar -xf /tmp/governance-56a231b.tar -C /opt/eaagp
if [ ! -s /opt/eaagp/governance/Dockerfile ] || [ ! -s /opt/eaagp/governance/src/runtime-identity/audience-registry.ts ]; then
  sudo rm -rf /opt/eaagp/governance
  sudo mv "/opt/eaagp/governance.bak-c1-image-$STAMP" /opt/eaagp/governance
  echo "STOP: extract did not land on /opt/eaagp/governance; bak restored"
  exit 1
fi

# 2) build 前：回滚 tag 必须等于刚读到的 OLD_ID。已指向别的镜像则停止，不要覆盖 tag，不要 build。
if docker image inspect deploy-governance:pre-c1-56a231b >/dev/null 2>&1; then
  TAG_ID=$(docker image inspect -f '{{.Id}}' deploy-governance:pre-c1-56a231b)
  if [ "$TAG_ID" != "$OLD_ID" ]; then
    echo "STOP: pre-c1-56a231b is $TAG_ID, not OLD_ID $OLD_ID"
    exit 1
  fi
else
  docker tag "$OLD_ID" deploy-governance:pre-c1-56a231b
fi
TAG_ID=$(docker image inspect -f '{{.Id}}' deploy-governance:pre-c1-56a231b)
if [ "$TAG_ID" != "$OLD_ID" ]; then
  echo "STOP: tag Id != OLD_ID after tag"
  exit 1
fi

# 3) 主机重建。失败则不要 up，在跑容器仍是 OLD_ID。
docker compose --env-file .env.prod -f docker-compose.prod.yml build governance
NEW_ID=$(docker image inspect deploy-governance --format '{{.Id}}')
printf '%s\n' "$NEW_ID" | tee "$EVID/new-image.txt"
# NEW_ID 允许与本地 sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb 不同。

# 4) up 之前用一次性容器看新镜像。缺文件则不替换在跑容器，并把源目录移回。
if ! docker run --rm --entrypoint sh "$NEW_ID" -c 'test -s /app/dist/runtime-identity/audience-registry.js'; then
  sudo rm -rf /opt/eaagp/governance
  sudo mv "/opt/eaagp/governance.bak-c1-image-$STAMP" /opt/eaagp/governance
  echo "STOP: new image missing audience-registry.js; running container not replaced"
  exit 1
fi

# 5) 只用已经建好的镜像替换 governance。--no-build 避免 up 再构建一次。
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --no-build governance
```

操作端事先用 `git archive --format=tar -o governance-56a231b.tar c1-56a231b governance` 生成归档，sha256 必须是上面的 `EXPECTED`，再放到主机 `/tmp/governance-56a231b.tar`。不要打包工作区。不要把本地 `624862f2…` save/scp 上去。

---

## 3. 窗口当场重跑 §9（只读，过不了就不做 §2）

命令与 [`c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §9 相同：env 指纹、容器镜像、关键变量、healthz、迁移、近 24 小时 `runtime_audit_event`。不打印 secret，不改状态。本包此前没有在生产上跑过这些命令。

当场结果必须等于 §0.2。下面任一情况停止，不要 build：

- `.env.prod` 的 sha256 不以 `044eb636` 开头，或不是 46 行；
- `schema_migrations` 不是 70，或 `max(filename)` 不是 `migration-v64-p1-tenant-config.sql`，或 v64 行数不是 1；
- `tenant_config` 不是 1 行；
- 运行中镜像 Id 不含 `48684e18`，或含 `1e01f243`；
- break-glass：`RUNTIME_IDENTITY_LEGACY_JWT=allow`、存在 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、或 `AUTH_DISABLED=true`；
- 近 24 小时审计计数与 2026-12-03 preflight 记录不一致。本包不另写一套审计数字；变更单上没有那份记录就停止。

换镜像**之前**，`48684e18…`（源 `92f05d7`）里没有 `/app/dist/runtime-identity/audience-registry.js`。这是预期，**不是**本次停止条件。就绪包 §9 那句「镜像不含 G1-B 就停止」不适用于换镜像之前的这一步。换镜像之后才要求 `G1B_CODE=yes`。

---

## 4. 部署后检查

### 4.1 授权 A 通过标准（模式仍未设置）

| 检查 | 期望 |
|---|---|
| 容器 | `running`，`RestartCount=0`，镜像 Id 等于 `$EVID/new-image.txt`，不是 `48684e18…` |
| healthz | 200，连续 3 次，间隔 5s |
| 迁移日志 | 恰好 `applied=0 skipped=70 total=70`。不是 `applied=1`，也不是 `skipped=69` |
| `schema_migrations` | 仍是 70；max 仍是 `migration-v64-p1-tenant-config.sql`；v64 行数仍是 1 |
| `tenant_config` | 仍是 **1** 行。行数变化即失败。不插入、不更新、不删除 |
| G1-B | `docker exec deploy-governance-1 test -s /app/dist/runtime-identity/audience-registry.js` → `G1B_CODE=yes` |
| 启动 | 日志没有 `endpoint audience registry is not consistent`；有 listening |
| 模式 | `printenv RUNTIME_IDENTITY_MODE` 为空。已是 `enforce` 则停止 |
| `.env.prod` | sha 仍以 `044eb636` 开头，仍是 46 行 |

日志不是 `applied=0 skipped=70 total=70` 时：停止并按 §5 回到 OLD_ID。不要手工 `npm run migrate`，不要删迁移记录，不要改 `tenant_config`。

本机实验是空库、`DEPLOYMENT_ENV=development`。它不能代替上表。

### 4.2 AC7

AC7 清单仍在就绪包 **§4.1**（`C1-AC7-01` … `C1-AC7-12`），属于**授权 B**。本窗口不开跑，本包不标 AC7 PASS。授权 A 通过不等于 AC7 通过。

---

## 5. R4 镜像回滚

注册表不一致时新容器起不来并重启。恢复用回滚 tag，不手工改 `schema_migrations`，不用全库 dump。本次没有新 SQL，失败启动不会改表。v64 表和那 1 行 `tenant_config` 保持不动。

```bash
set -euo pipefail
cd /opt/eaagp/deploy
# OLD_ID 与 deploy-governance:pre-c1-56a231b 已在 §2 build 前核对为同一 Id
docker tag deploy-governance:pre-c1-56a231b deploy-governance:latest
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --no-build --force-recreate governance
test "$(docker inspect -f '{{.Image}}' deploy-governance-1)" = "$(docker image inspect -f '{{.Id}}' deploy-governance:pre-c1-56a231b)"
```

回到 `48684e18…` 之后，`audience-registry.js` 应不存在。这是回滚成功的样子，不要再要求 G1-B 文件仍在。不改 `.env.prod`。若有人已经做了授权 B，先按就绪包 §6.2 恢复 env，再决定要不要做 R4；两步不要并成一次改配置。

触发：换上后健康检查或 §4.1 数字失败、注册表断言失败、重启循环、`tenant_config` 行数变了、`.env.prod` sha 变了、Human 叫停。`applied=0 skipped=70 total=70` 本身不触发 R4。

---

## 6. 停止点

| 条件 | 处置 |
|---|---|
| 没有授权 A，或 Human 未签核 §7 | 不部署 |
| 没有授权 B | 不改 `RUNTIME_IDENTITY_MODE`，不开跑 AC7 |
| 当场 §3 与 §0.2 有任一数字不符，或 break-glass / 24h 审计不符 | 不 build |
| 归档 sha 不是 `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36` | 不解包 |
| 解包结果不是 `/opt/eaagp/governance` | 把 `.bak` 移回并停止 |
| `deploy-governance:pre-c1-56a231b` 已指向别的镜像 | 不覆盖 tag，不 build |
| 窗口内有人要 `docker image prune` | 拒绝 |
| 新镜像一次性检查没有非空 `audience-registry.js` | 不 `up`，在跑容器保持 OLD_ID |
| 有人要 `docker save` / scp 本地 `624862f2…` | 拒绝。主机 Id 另记，允许不同 |
| 换上后日志不是 `applied=0 skipped=70 total=70`，或 `tenant_config` 不是 1 行 | R4。禁止补迁移、禁止清表 |
| healthz 非 200、断言错误、重启循环 | R4 |
| `.env.prod` 的 sha 或行数在窗口内变化 | 停止并 R4 |
| 换镜像前发现当前镜像没有 G1-B | **不停止**。那是 `48684e18…` 的预期 |

---

## 7. Human 签核时需一并书面接受的残余

- 换镜像后全局门立即按注册表选受众（即使仍 shadow）；唯一新增放行是纯 Bearer + 受众 eaagp-runtime-resolve + POST /api/v1/runtime/resolve；mTLS 无 RIT 继续 shadow 折叠，等授权 B 才变 401。这是 G1-B 设计差异非 break-glass。
- 注册表不一致时新容器起不来并重启，恢复靠 R4 旧镜像 tag，不手工改 schema_migrations、不用全库 dump；本次无新 SQL，失败启动不会改表。
- 既有残余非本次引入：生产配置断言不检查 ALLOW_ADMIN_ISSUE 与 RUNTIME_IDENTITY_MODE（拼写回退 shadow）；shadow 下路由 PEP 折叠 scope/会话失败；G1-OL R-3…R-10。授权 B 仍受就绪包 §8 约束，本包不标 AC7 PASS。
- 实验库验证是 DEPLOYMENT_ENV=development，生产 TLS/企业微信断言在该镜像上 NOT RUN；首次生产启动若断言失败，进程在 listen 前退出，旧 tag 可回滚。
- 本地镜像无 OCI revision 标签，身份以归档 sha + 窗口内记录的主机镜像 Id 为准。

---

## 8. NOT RUN

生产部署、主机重建、容器替换、当场 preflight、AC7、enforce、R4 实操、镜像 push、`docker save`、SSH、改 `.env.prod`、写 `tenant_config`：**全部 NOT RUN**。本机实验库验证见 [build-evidence.md](./build-evidence.md)，不能当成 §4.1 的生产 PASS。
