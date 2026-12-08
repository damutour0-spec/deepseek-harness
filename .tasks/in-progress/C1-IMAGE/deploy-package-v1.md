# 已废止（v1 原文，禁止执行）

本文件是 2026-12-03 首版原文，只作档案。其中「`applied=1 skipped=69 total=70`」和「`tenant_config` 0 行」是 2026-12-02 旧基线。按那些数字验收会把已经迁过 v64 的正确部署判成失败。现行步骤只看 [deploy-package.md](./deploy-package.md)（v2）。

---

# C1-IMAGE 部署包：governance 候选 `c1-56a231b`（未执行）

- 状态：**PREPARED / NOT RUN**。本机镜像已构建并完成实验库最小验证。**没有人被本文件授权去部署，也没有人被授权去打开 enforce。**
- 日期：2026-12-03（Asia/Shanghai）
- 源：tag `c1-56a231b` = `56a231b2433bf97aed28130d4c292811149a3532`（`origin/feat/c1-clean-candidate`）
- 本地镜像：`eaagp-governance:c1-56a231b` = `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb`
- 证据：[build-evidence.md](./build-evidence.md)
- 对照：`docs/ops/ap-1-candidate-release.md` 与 `docs/ops/ap-1-deploy-package.md` 在提交 `a2102be`（本候选分支没有这两份文件）；本分支上的 [`docs/ops/c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §4.1 / §6.4 / §9

## 两个授权点

| 授权 | 做什么 | 本包状态 |
|---|---|---|
| **A. 部署镜像** | 把本候选同步到生产主机，按 AP-1 方式在**主机上重建** governance 并替换容器 | **未授权、未执行** |
| **B. enforce 开窗** | 只改 `RUNTIME_IDENTITY_MODE=enforce` 并做 AC7 | **未授权、未执行** |

部署镜像不会把模式切到 enforce。打开 enforce 也不会换镜像。两件事都要单独的 Human 授权、窗口和回滚责任人。只拿到其中一个，就停在另一个前面。

授权 A 仍然会带上代码与迁移，而不只是「换一个 G1-B 文件」：

- 候选 = ap1-clean `92f05d7`（v64 + G-F1 + G-F2）+ G1-B/G1-OL。
- 容器入口先跑未应用的迁移。实验空库结果是 `applied=70 skipped=0 total=70`，其中包含 `migration-v64-p1-tenant-config.sql`。
- 若生产仍是 2026-12-02 文档基线（69 条迁移、无 v64），授权 A 的预期是 `applied=1 skipped=69 total=70`。这与 C1 包 §7.2 的部署耦合相同。
- 未设置 `RUNTIME_IDENTITY_MODE` 时代码默认 **shadow**。授权 A 不得顺手写入该变量。

若 Human 没有同时接受「v64 迁移 + G-F1/G-F2/G1-B/G1-OL」，授权 A 不成立，停止。

---

## 1. 镜像身份（本机，2026-12-03）

| 项 | 值 |
|---|---|
| commit | `56a231b2433bf97aed28130d4c292811149a3532` |
| commit tree | `f101cd37600a514f3694c07c3b22fda6e09ec3d4` |
| `governance/` tree | `8641bfde755747f33858f7eab226c98b10a0f092` |
| archive sha256 | `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36` |
| archive 大小 | 10,158,080 B；638 个文件 |
| Image ID / manifest list | `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb` |
| linux/amd64 manifest | `sha256:300120b9c16ee2dcc5a812bffaff29da024be662ec0065e4e90ba41fd0384d20` |
| Image config | `sha256:c52b14952256b818c56a9d01644c495253202c38c5f448d44e57d8d0a87cd24b` |
| Attestation manifest | `sha256:4ace58150264b249ffba31dd00ebfe2843d0263a3c44fe9011265a757fdfd71d` |
| 平台 / 大小 / 创建 | `linux/amd64`；390,561,003 B；`2026-12-03T14:40:24.241508682Z` |
| Base | `node:22-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da`（镜像内 Node `v22.23.4`） |
| 推送 | **未 push** |

生产 compose 使用 `build: ../governance`，**不会**拉取这只本地镜像。主机必须从同一归档重建。因构建时间与缓存不同，**生产 digest 不会等于上面的本地 digest**。本地 digest 只证明这份源能做出含 G1-B 的 linux/amd64 镜像。不得 `docker save` / scp 本地镜像来代替主机构建（AP-1 包 §1.3；本包同样不采用）。

2026-12-02 文档里的生产镜像是 `sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490`。本单没有 SSH，**没有复核它是否仍在跑**。回滚目标以窗口前 preflight 当场读到的镜像为准。ap1-clean 本地镜像 `sha256:61875d75…` 当时未部署，不能当成当前生产镜像。

---

## 2. 部署步骤（授权 A，NOT RUN）

与 AP-1 包 §4.2 相同的主机路径。下面命令是给已授权窗口用的，**现在不要执行**。

```bash
# 0) 授权 A 已书面覆盖：源 c1-56a231b、v64 迁移、G-F1/G-F2/G1-B/G1-OL。
#    授权 B（enforce）不在本步骤。preflight（§3）已通过。B0/备份按当时变更单，不在本文件里补做。

# 1) 操作端净源（不要打包工作区）
git archive --format=tar -o governance-56a231b.tar c1-56a231b governance
# sha256 必须等于 940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36
# 再 scp 到主机 /tmp/governance-56a231b.tar（沿用现有运维账号与 runbook，不在本文写主机秘密）

# 2) 主机核对并换源。/opt/eaagp/governance 在 AP-1 记录里是 root:root，同步需要 sudo。
sha256sum /tmp/governance-56a231b.tar
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
sudo mv /opt/eaagp/governance "/opt/eaagp/governance.bak-c1-image-$STAMP"
sudo tar -xf /tmp/governance-56a231b.tar -C /opt/eaagp
test -s /opt/eaagp/governance/Dockerfile
test -s /opt/eaagp/governance/src/runtime-identity/audience-registry.ts
# 解包路径若不是 /opt/eaagp/governance，停止并把 .bak 移回。不要把源解到别的目录。

# 3) 记下旧镜像并打回滚 tag（R4 用这个 tag，不用本文里的历史 digest）
cd /opt/eaagp/deploy
sudo mkdir -p "/opt/eaagp/evidence/c1-image-$STAMP"
OLD_ID=$(docker inspect -f '{{.Image}}' deploy-governance-1)
echo "$OLD_ID" | tee "/opt/eaagp/evidence/c1-image-$STAMP/old-image.txt"
docker tag "$OLD_ID" deploy-governance:pre-c1-56a231b

# 4) 主机重建。失败时旧容器仍在跑，迁移不会应用。
docker compose --env-file .env.prod -f docker-compose.prod.yml build governance
docker image inspect deploy-governance --format '{{.Id}}' | tee /tmp/c1-image-new-image.txt

# 5) 只替换 governance。不改 .env.prod，不加 --build 以外的 gate。
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance

# 6) 看迁移与注册表。断言失败时进程起不来。
docker logs --since 10m deploy-governance-1 2>&1 | grep -E '\[migrate\]|endpoint audience registry|governance listening' | tail -40
```

不要在宿主机手工 `npm run migrate`。不要在授权 A 里修改 `.env.prod` 或 compose。

---

## 3. 窗口前 preflight（C1 §9，只读，NOT RUN）

在治理主机执行。不打印 secret，不改任何状态。命令与 [`c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §9 一致，这里不另写一套。

必查并写入窗口证据：

1. `.env.prod` 的 sha256 与行数；`RUNTIME_IDENTITY_MODE`、`RUNTIME_IDENTITY_LEGACY_JWT`、`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、`AUTH_DISABLED`、`MARKET_`、`KNOWLEDGE_RELEVANCE_` 的键计数（不打印值，`AUTH_DISABLED` 只确认不是 `true`）。
2. `deploy-governance-1` 的状态、重启次数、**镜像 digest**、创建时间。这个 digest 就是 R4 的 `OLD_ID`。
3. 容器内 `RUNTIME_IDENTITY_MODE` / `LEGACY_JWT` / `ALLOW_ADMIN_ISSUE` / `AUTH_DISABLED`（只列这几项）。
4. `audience-registry.js` 是否已在**当前**生产镜像里，以及近 10 分钟日志有没有注册表断言或迁移错误。
5. healthz。
6. `schema_migrations` 的 count 与 max(filename)；v64 行数。
7. 近 24 小时 `runtime_audit_event` 按 reason_code / outcome 计数。

停止条件沿用 §9：指纹与基线不符、legacy JWT allow、admin issue 打开、`AUTH_DISABLED=true`、当前镜像与变更单假设不符、迁移数对不齐、RIT/误拒未清零、备份不可读。本单没有跑这些命令。

---

## 4. 部署后检查

### 4.1 授权 A 落地（模式仍是 shadow / 未设置）

| 检查 | 期望 |
|---|---|
| 容器 | `running`，`RestartCount=0`，镜像等于主机本次构建记录，**不是** preflight 的 `OLD_ID` |
| healthz | 200，连续 3 次，间隔 5s |
| 迁移日志 | 与 preflight 的 pending 一致。基线若仍是 69 条：`applied=1 skipped=69 total=70` |
| v64 | 恰好 1 行；`tenant_config` 存在且 **0 行**（本窗口不写覆盖行） |
| G1-B | `docker exec deploy-governance-1 test -s /app/dist/runtime-identity/audience-registry.js` → `G1B_CODE=yes` |
| 启动 | 日志没有 `endpoint audience registry is not consistent`；有 listening |
| 模式 | `printenv RUNTIME_IDENTITY_MODE` 为空。若已是 `enforce`，说明有人做了授权 B 之外的变更，停止 |
| env / compose | sha 与 preflight 相同 |

本机实验（空库、`DEPLOYMENT_ENV=development`、回环端口）只覆盖了 healthz、`G1B_CODE=yes` 和「无断言错误」。它**不能**代替上表的生产结果。

### 4.2 AC7（授权 B 才做）

完整清单是 [`c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) **§4.1**，ID `C1-AC7-01` … `C1-AC7-12`。授权 A 完成不等于 AC7 PASS。

与镜像直接相关、授权 B 仍要复读的两项：

- **C1-AC7-03**：镜像含 G1-B/G1-OL；`audience-registry.js` 存在；启动无注册表断言错误；记录 digest 与源提交 `56a231b`。
- **C1-AC7-06**：healthz 200 ×3；无启动断言或迁移错误。

其余 AC7（授权单、env 只多 enforce 一行、容器内模式为 enforce、正负向路径、mTLS-only、审计、四眼只读、无副作用）属于 **授权 B**，本包不执行。判定标准见该文 §4.3。

---

## 5. R4 镜像回滚

C1 包 §6.4：回滚镜像，不手工改 `schema_migrations`，不用全库 dump 撤回这次发布（会丢掉期间的其他写入）。v64 若已应用则留表；旧代码忽略该表（AP-1 包 §2.7）。

```bash
# 授权 A 开始前已做：
#   OLD_ID=$(docker inspect -f '{{.Image}}' deploy-governance-1)
#   docker tag "$OLD_ID" deploy-governance:pre-c1-56a231b

# 1) 先留证，不要先删容器或备份目录
docker inspect -f '{{.Image}} {{.Created}}' deploy-governance-1
docker logs --since 30m deploy-governance-1 > /tmp/c1-image-failure.log 2>&1

# 2) 把旧镜像装回去。不要 --build。
docker tag deploy-governance:pre-c1-56a231b deploy-governance:latest
cd /opt/eaagp/deploy
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --no-build --force-recreate governance

# 3) 核对
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
docker inspect -f '{{.Image}}' deploy-governance-1   # 必须等于 OLD_ID
```

§6.4 要求回滚后再跑 `g1b-endpoint-audience-registry` / `p1-runtime-resolve` / `p17-rit-pep`。若 `OLD_ID` 是尚无 G1-B 的镜像，`audience-registry.js` 应消失，G1-B 用例不能再被当成「代码仍在」的通过条件；把「文件不存在 + healthz 200 + 镜像回到 OLD_ID」写进证据。

只做了授权 A、模式仍为空：R4 只换镜像，不动 `.env.prod`。若授权 B 已经把模式改成 enforce，先按 C1 包 §6.2 把 env 恢复到开窗前备份，再决定要不要做 R4。env 回滚与镜像回滚是两步，不要并成一次「顺手改配置」。

触发条件用 C1 包 §6.5（误放、非预期 401、四眼/控制台被拒、healthz 不稳、断言失败、审计异常、窗口外的 env 变更、Human 叫停）。

---

## 6. 停止点

| 条件 | 处置 |
|---|---|
| 没有授权 A | 不部署 |
| 没有授权 B | 不改 `RUNTIME_IDENTITY_MODE`，不做 AC7 开窗 |
| 授权 A 的文字没有覆盖 v64 与 G-F1/G-F2/G1-B/G1-OL | 不部署 |
| preflight 与变更单基线不符，或读到的旧镜像没有记录 | 不部署 |
| archive sha 不是 `940c2bfe…`，或解包后没有 `audience-registry.ts` | 停止，恢复 `.bak` 源目录 |
| 主机构建失败，或新镜像里没有 `audience-registry.js` | 停止；不要 `up` |
| `up` 之后断言错误、迁移计数不符、healthz 非 200、重启循环 | 按 §5 回到 `OLD_ID` |
| `.env.prod` 或 compose 的 sha 在授权 A 期间变化 | 停止；这是窗口外变更 |
| 有人提议用本地 `624862f2…` 灌进生产 | 拒绝；主机自行构建并另记生产 digest |
| 授权 A 的验证还没完就打开 enforce | 停止 |

---

## 7. NOT RUN

生产部署、主机重建、容器替换、preflight、AC7、enforce、R4 实操、镜像 push、`docker save`、SSH、`.env.prod`、生产库：**全部 NOT RUN**。本机实验库验证见 [build-evidence.md](./build-evidence.md)，不能当成生产 PASS。
