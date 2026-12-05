# C1-ENFORCE 开窗执行方案（授权 B）

- 状态：**PREPARED / NOT RUN**
- 日期：2026-12-05（Asia/Shanghai）
- 变更编号：G1B-C1 / 授权 B（`RUNTIME_IDENTITY_MODE=enforce`）
- 方案作者：Grok worker（方案任务；**不是**本窗口的生产操作人）
- 依据：[`docs/ops/c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §1、§2、§3、§4、§5、§6、§8、§9
- 代码事实（本工作区 `pep.ts`）：`runtimeIdentityMode()` 对进程 env 做 `trim` + `toLowerCase`，只接受 `off` / `shadow` / `enforce`；其余值（含空串、拼写错误）回退 `shadow`。回退是误放，不是报错。
- SEC 复核：Grok SEC 正式复核结论为七条已可执行。残余以补齐后的 §9.1 为准。Human 签署该清单后，SEC 侧不再另设门。此结论不是开窗授权。
- QA 复核：Kimi 的开窗前三项复核见 [`qa-prerequisites-review.md`](qa-prerequisites-review.md)（`07f9d02`）。本文件按该报告把 AC7 分账、四条补充和 AC8 时限口径写进方案与 [`evidence-template.md`](evidence-template.md)。QA 报告不批准生产执行。
- 生产准入：仍为 **NOT ADMITTED**。本文件不构成开窗许可。

> 本方案**不执行**任何生产动作：不 SSH、不改 `/opt/eaagp/deploy/.env.prod`、不重建容器、不切 enforce、不跑 AC7/AC8。下面的命令是窗口当天给操作人与见证人用的，今天一条都没有跑。

---

## 0. 结论

授权 B 只做一件事：在现网 `.env.prod` 末尾追加一行 `RUNTIME_IDENTITY_MODE=enforce`，然后以 `--no-deps --no-build` 重建 `governance`，并用容器 `printenv` 核对精确值。

镜像已经是含 G1-B/G1-OL 的 `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`（2026-12-04 授权 A 重试，`DEPLOY_RESULT=PASS`）。本窗口不换镜像、不改源码、不跑迁移。候选代码已合入 `feat/eaagp001-ontology-skill`（PR #23，2026-12-04 合并）。非生产 AC8 回滚演练已完成（PR #3）。这两项都不代替本窗口的 Human 签署。

权限用 **方案 A**（与 AP-0 相同）：`.env.prod` 与它的备份保持 `600` `cocomao:cocomao`。不改用 root 属主，不换路径，不改 cron。

---

## 1. 变更单

### 1.1 窗口标识（开窗当天填写；现在留空）

| 项 | 值 |
|---|---|
| 窗口 ID | `C1-ENFORCE-<UTC>`（Human 签署后由见证人填写） |
| 主机 | EAAGP `10.0.6.185`，SSH 身份 `cocomao`（uid 1000，组含 `docker`） |
| 工作目录 | `/opt/eaagp/deploy` |
| 容器 | `deploy-governance-1` |
| 变更文件 | `/opt/eaagp/deploy/.env.prod` |
| 计划开始 / 结束 | 空白。未签署不得填写「已开始」 |

### 1.2 范围（仅此一行）

| 对象 | 开窗前基线（须当场重核，不符即停止） | 本窗口目标 |
|---|---|---|
| `.env.prod` 内容 | 无 `RUNTIME_IDENTITY_MODE` 行。sha256 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`，46 行，2885 B（AP-0，2026-12-04，只改过 `POSTGRES_PASSWORD` 一行） | **只追加**一行 `RUNTIME_IDENTITY_MODE=enforce`。行数 46 → 47。其余字节不变 |
| `.env.prod` 权限 | `600` `cocomao:cocomao`（方案 A） | 保持 `600` `cocomao:cocomao`。备份同权限 |
| 容器 env | 未设置 → 代码默认 `shadow` | `printenv RUNTIME_IDENTITY_MODE` 的原始字节精确等于 `enforce` |
| 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`，`G1B_CODE=yes` | **同一 digest**。禁止 `--build`、禁止换 tag、禁止动 `/opt/eaagp/governance` |
| 数据库 | 迁移 70（含 v64 一行），`tenant_config=1` | 行数不变。本窗口不应用迁移、不写覆盖行 |
| 其他开关 | 无 break-glass：`AUTH_DISABLED` 非 `true`；`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未设置；`RUNTIME_IDENTITY_LEGACY_JWT` 未设置或 `deny` | 全部保持。preflight 计数不符即停止 |

业务开关只有 `RUNTIME_IDENTITY_MODE=enforce`。它不改 TLS/mTLS、PDP、市场链、审批链、知识/上下文键，也不新增数据库写入。

就绪包 §4.1 的 C1-AC7-12 写过「v64 应用后 `tenant_config` 仍为 0 行」。该句已过时。本窗口的无副作用标准是 **迁移保持 70、`tenant_config` 保持 1**。不得把 0 行当成通过。

### 1.2.1 相对 `044eb636…` 的键级差额

本窗口的回滚锚是 AP-0 之后的现行文件，不是更早的那一版。

| 文件 | sha256 | 行数 | 权限 | 键级内容 |
|---|---|---|---|---|
| AP-0 之前 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` | 46 | 当时 `664` `cocomao:cocomao`；**不是**现行文件 | 旧口令 |
| 本窗口基线 / 回滚锚 | `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d` | 46 | `600` `cocomao:cocomao`，2885 B | 见下一行 |

AP-0 证据写明：两版都是 46 行，键集合没有变，**只改了 `POSTGRES_PASSWORD` 这一行的值**。权限从 `664` 收到 `600` 是方案 A 的元数据，不在文件哈希里多出一个键。

相对 `044eb636…`，差额里**不得**出现下面任何一项。preflight 用计数确认，不打印值：

| 禁止项 | 当场计数 |
|---|---|
| `RUNTIME_IDENTITY_MODE` 行 | `grep -c '^RUNTIME_IDENTITY_MODE='` = 0（追加之前） |
| `RUNTIME_IDENTITY_LEGACY_JWT=allow` | 该键计数为 0，或值不是 `allow` |
| `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=true` | 计数为 0 |
| `AUTH_DISABLED=true` | 计数为 0，且值不是 `true` |

sha 等于 `35f68ed1…`、行数 46、上表四项都不存在，这三件一起才说明差额仍只是 `POSTGRES_PASSWORD`。sha 对不上就停止，不要在主机上做会打出整行的 diff。`/home/cocomao/.ap0-rotation/env.prod.before` 仍是 `044eb636…`（2869 B），它不是本窗口的基线。

### 1.3 明确不做

本窗口不做下列任何一项。出现其中一项，见证人宣布停止；若已经改过 env 或重建过容器，走 §5 的 R1。

- 不改 `MTLS_REQUIRE_CLIENT_CERT`、证书、Caddy、指纹转发。
- 不把 `RUNTIME_IDENTITY_LEGACY_JWT` 设为 `allow`。
- 不设置 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`（break-glass 不得常开）。
- 不把 `AUTH_DISABLED` 设为 `true`。
- 不改 `MARKET_*`、`KNOWLEDGE_RELEVANCE_*`、`POSTGRES_PASSWORD`、JWT/WeCom/节点令牌。
- 不写 `tenant_config` 覆盖行（D3 AP-2，另授权）。
- 不补迁移、不清表、不改 `schema_migrations`、不用全库 dump 回滚。
- 不换镜像、不 `docker compose build`、不 `up --build`、不 pull、不 prune、不动回滚 tag `deploy-governance:pre-c1-56a231b`（它仍应指向授权 A 之前的旧镜像，本窗口既不使用也不改它）。
- 不重建 postgres、nats、caddy。
- 不改 cron、健康检查脚本、compose 文件。
- 不做四眼投票、不写审批/nonce/decide。
- 不在生产上制造审计存储故障、不摘掉现网节点 `node.win.1` 的 RIT 来做负向用例。
- 不把 `RUNTIME_IDENTITY_MODE` 写成 `ENFORCE`、`enforce `、`enforced`、空串或 `off`。解析器会把大小写和首尾空白折成 `enforce`，但变更单只允许精确小写 `enforce`；其它拼写回退 `shadow`。
- 不把 R2（改成 `shadow` 但留下该行）或 R3（改成 `off`）当作本窗口的回滚。`off` 在本 PEP 里与 `shadow` 的放行/折叠相同，只是审计里的 mode 字面值不同。

### 1.4 角色与签署

| 角色 | 指定 | 本方案状态 |
|---|---|---|
| Human（业务/生产负责人） | 批准窗口、范围、回滚责任人；签署后才允许执行 | **未签署**（§9 空白） |
| 操作人 | Grok worker（窗口执行任务）。只执行已签署的命令 | 待开窗指派。本方案作者不执行 |
| 见证人 | Kimi worker。独立记录窗口 ID、命令、输出、sha；不代执行、不代签 | 待开窗指派 |
| 回滚责任人 | **触发确认**：Human / 值班 Ops（就绪包 §6.5）。**R1 执行**：操作人 Grok worker。**R1 见证**：Kimi worker | 未签署。目标自触发确认起 ≤15 分钟 |
| SEC | 七条已可执行；残余以 §9.1 为准。Human 签署该清单后不再另设门 | 此结论不是开窗授权。准入仍为 NOT ADMITTED |
| QA | 独立复核 AC7/AC8 原始记录和 §2.6 七条 | 待指派。操作人不得自任，也不得代签 |

双人规则：操作人与见证人必须是两个 worker。一个人不得同时扮演操作人和见证人，也不得自己写见证人记录再当作第二人。`EAAGP_SUDO_PW` 只经密码库注入，不进命令行、证据或聊天。证据里不贴 `.env.prod` 正文、口令、私钥、RIT 原文。

### 1.5 开窗前提（缺一不可，否则不得进入 §3）

1. §9 的条件清单七条都已勾上，Human 签了姓名和时间，并写明范围只追加一行 `RUNTIME_IDENTITY_MODE=enforce`。残余按 §9.1 书面接受。
2. 见证人已到场，并且与操作人不是同一个 worker。
3. §2.6 七条当场记录都已填实，并且与 §1.2 / §1.2.1 一致。
4. 回滚锚是本次窗口里对现行文件的逐字节备份，sha 为 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`，模式 `600` `cocomao:cocomao`。不得改用 `044eb636…` 或 `/home/cocomao/.ap0-rotation/env.prod.before`。
5. 回滚责任人已到场：触发确认的 Human / 值班 Ops、执行 R1 的操作人、见证 R1 的 Kimi worker 都在这个窗口会话里，能在确认触发后 15 分钟内把模式收回 shadow。只在纸上写了名字、人没到，不得进入 §3。
6. 四眼没有重叠的投票窗口，`approvals` 里 `status='PENDING'` 的行数是 0。有待处理审批就停止，不把它们留到窗口里再解释。
7. QA 复核人已指定，并且不是操作人。操作人的记录不能当成 QA 签名。

---

## 2. 窗口前 preflight（当场重跑）

就绪包 §9 的检查在开窗当天重跑，只读，不改状态。结果与下面的 **24h 观测基线** 逐项对照。对照失败就停止，不在窗口里「改基线再继续」。

### 2.1 24h 观测基线（对照用；本方案没有重新查询）

任务单记录的观测（shadow，镜像 `055be0b…` 已在跑）：

| 项 | 基线 |
|---|---|
| 模式 | `RUNTIME_IDENTITY_MODE` 未设置（代码默认 shadow） |
| 24h 审计 | **零 DENY**；**零未解释受众 mismatch**。这只覆盖受众拒绝。shadow 会折叠路由级 scope 失败，所以零 DENY **不能**证明没有 scope 盲区。scope 用 §2.4 最近一条签发 PERMIT 的 `details.scope` 补 |
| healthz | 200 |
| `.env.prod` | sha256 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`，46 行，`600` `cocomao:cocomao` |
| break-glass | 无 |
| 迁移 / `tenant_config` | 70 / 1 |
| 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46` |

这组数字来自任务单与 AP-0 已归档证据，不是本方案当天的主机读数。窗口前必须重取。重取结果写入见证人记录；本文件不预填「已通过」。

### 2.2 只读命令（NOT RUN）

在治理主机执行。不打印 `.env.prod` 正文，不导出全部 env。

```bash
cd /opt/eaagp/deploy
sha256sum .env.prod
wc -l < .env.prod
stat -c '%a %U:%G %s' .env.prod
tail -c 1 .env.prod | od -An -tu1
grep -c '^RUNTIME_IDENTITY_MODE=' .env.prod || true
grep -c '^RUNTIME_IDENTITY_LEGACY_JWT=' .env.prod || true
grep -c '^RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=' .env.prod || true
grep -c '^AUTH_DISABLED=' .env.prod || true
grep -c '^MARKET_' .env.prod || true
grep -c '^KNOWLEDGE_RELEVANCE_' .env.prod || true

docker inspect -f '{{.State.Status}} restart={{.RestartCount}} image={{.Image}} created={{.Created}}' deploy-governance-1
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE || echo '<unset>'
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_LEGACY_JWT || echo '<unset>'
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE || echo '<unset>'
docker exec deploy-governance-1 printenv AUTH_DISABLED || echo '<unset>'
docker exec deploy-governance-1 test -s /app/dist/runtime-identity/audience-registry.js && echo G1B_CODE=yes
docker logs --since 10m deploy-governance-1 2>&1 | grep -E 'endpoint audience registry|migrate' | tail -20
curl -s -o /dev/null -w '%{http_code}\n' --max-time 10 http://127.0.0.1:8080/healthz

docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM schema_migrations;"
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM schema_migrations WHERE filename='migration-v64-p1-tenant-config.sql';"
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM tenant_config;"
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT reason_code, outcome, count(*)
  FROM runtime_audit_event
 WHERE occurred_at > now() - interval '24 hours'
 GROUP BY reason_code, outcome ORDER BY 3 DESC;"
```

`schema_migrations` 上不加过滤的 `max(filename)` 会落到种子行 `schema.sql`（字母序 s > m）。那不是失败。停止条件用三条计数：迁移总数 70、v64 文件行数 1、`tenant_config` 1。

`docker exec -i` 会吃掉 `ssh bash -s` 的其余 stdin。脚本要先放到主机上再跑，或者把 psql 的 stdin 从 `/dev/null` 重定向。不要在一条 ssh 里把后续命令接在 `docker exec -i` 后面。

### 2.3 与基线的停止点

任一命中即停止，不备份、不追加、不重建：

- sha 不是 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`，或行数不是 46，或模式不是 `600` `cocomao:cocomao`。
- 文件末字节不是 `10`（`0x0a`）。46 行的 `wc -l` 预期文件以换行结束。末字节不是换行就停止，避免追加时把上一行粘住或悄悄改掉上一行的字节。
- 已经存在 `RUNTIME_IDENTITY_MODE` 行。
- `RUNTIME_IDENTITY_LEGACY_JWT` 计数不是 0 且值不是 `deny`；`ALLOW_ADMIN_ISSUE` 计数不是 0；`AUTH_DISABLED=true`。
- 镜像 digest 不是 §1.2 那条，`G1B_CODE` 不是 `yes`，或近 10 分钟日志有受众注册表断言错误。
- healthz 不是 200。
- 迁移不是 70，v64 行不是 1，`tenant_config` 不是 1。
- 24h 查询出现 DENY，或出现说不清来源的 `AUDIENCE_MISMATCH`。零 DENY 只说明受众 mismatch 没有落成拒绝；看不到 `SCOPE_DENIED` 不算 scope 通过。scope 以 §2.4 最近一条签发为准，不符合就停止。
- `docker ps` 里 governance 不止 `deploy-governance-1` 一个（组 C，C1-FR-10）。多副本时各副本 env 必须先被证明一致，否则停止。预期就是这一个容器。
- 备份做不成，或备份 sha 与当场 `.env.prod` 不一致。

### 2.4 S1 客户端普查、签发 scope 与公钥

就绪包 §8.2 S1。普查的是**全部**生产 runtime 客户端，不是只看 `node.win.1`。只记录不含 token 的摘要。禁止 `printenv` 或写日志带出 `ERP_MCP_TOKEN`、`QMS_MCP_TOKEN`、`DSH_MCP_GATEWAY_TOKEN` 的值。

先列出已注册节点，再逐个要 RIT 摘要。查询多出来的 id 没有摘要，或者摘要只写了 `node.win.1` 而查询不止一行，都算普查不完整，停止。

```bash
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -c \
  "SELECT id FROM node WHERE enrollment_status='enrolled' ORDER BY id;"
```

| 对象 | 当场要看到的事实 | 不符时 |
|---|---|---|
| 每一个 enrolled 节点 | `RUNTIME_IDENTITY_ENABLED=true`。`describeRitState` 以 `RIT ready:` 开头，scope 含 `qms.tool.invoke`，`remaining` ≥ 120s。日志不是 `RIT disabled`、`RIT misconfigured`、`RIT unavailable`。包版本不是未启用 RIT 的旧包 | 停止（C1-FR-04）。有旧包先升级，不开窗 |
| 每一个节点上的 resident | 同一套开关。supervisor 日志是 `RIT ready:`。离线心跳在 enforce 下必须带 RIT | 停止 |
| 每一个节点上的 DSH 子进程 | spawn 走 `ritSpawnEnv`。用 `RIT ready:` 的 scope 证明槽位有令牌，**不记录三个槽的值**。QMS 仍是唯一有生产用量的 MCP；ERP 保持 disabled | 缺槽则停止。不要为了验收去启用 ERP |
| 最近一条签发 | 下面的 SQL：最新一行 `outcome=PERMIT`，`details.scope` 含 `qms.tool.invoke`，`details.exp` 大于当前时间 | 停止。过期的旧 PERMIT 不能顶替最近一条 |
| 公钥 | `GET /api/v1/runtime/identity/keys` 返回 200，`keys` 长度 ≥ 1，每把有 `kty` 和 `kid`，没有私钥字段 `d`。只记录把数和 kid | 401、503 或空 `keys` 则停止 |
| 刷新健康 | phase 不是持续 `renewing` 失败，`failures` 没有在涨（C1-FR-02） | 停止，等回到 `RIT ready` 再另约窗口 |

```bash
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c \
  "SELECT occurred_at, details->'scope', (details->>'exp')::bigint > extract(epoch FROM now())::bigint
     FROM runtime_audit_event
    WHERE action='runtime.identity.issue' AND outcome='PERMIT'
    ORDER BY occurred_at DESC
    LIMIT 1;"
```

通过标准是一行，scope 数组里有 `qms.tool.invoke`，第三列是 `t`。零行、scope 不含 `qms.tool.invoke`、或第三列是 `f`，都停止。不要把 `jti` 或 token 选出来。

零 DENY 补不上这一行。shadow 把路由级 scope 失败折叠掉，审计里可以既没有 DENY 也没有 `SCOPE_DENIED`，而签发 scope 仍然不够。本窗口用这一条 PERMIT 补这个盲区。

长任务超过 RIT 剩余寿命时，`/gateway/mcp/check` 会在**全局门** 401。shadow 下同样如此，不记成 C1 新误拒（C1-FR-01）。窗口前只记录当前 `remaining` 和是否有已知长任务，不在本窗口改 `RIT_TTL_SECONDS`（生产值 1800，上限 3600）。

### 2.5 组 C 的窗口前检查（时钟 / 旧包 / 多副本）

| ID | 检查 | 通过标准 | 执行面 |
|---|---|---|---|
| C1-FR-03 | 节点时钟与 governance 容器 `date -u` 的偏差 | ≤ 60s，并且把秒数写进 §2.6，不只有「通过」。纯 Bearer 超差时两种模式都在全局门 401；mTLS+RIT 超差时 enforce 才在路由级 401 | 生产可执行，只读 |
| C1-FR-04 | 节点包与 resident 是否启用 RIT | §2.4 普查里的每一个客户端都是 `RIT ready:`，旧包数 = 0 | 生产可执行，只读 |
| C1-FR-10 | 副本与 env 是否一致 | `docker ps` 里名字含 governance 的容器数 = 1，且就是 `deploy-governance-1`。`G1B_CODE=yes` 写进 §2.6。多于一个则停止 | 生产可执行，只读 |
| C1-FR-06 | legacy JWT | `printenv RUNTIME_IDENTITY_LEGACY_JWT` 为空或 `deny` | 生产可执行 |
| C1-FR-07 | break-glass | `ALLOW_ADMIN_ISSUE` 未设置 | 生产可执行 |
| C1-FR-08 / 09 | `runtime.resolve` | 节点 scope 没有 `knowledge.retrieve` / `context.resolve`，受众是 `eaagp-gateway`。resolve 保持不可用。不纳入本窗口正向验收，也不在本窗口修 | 书面接受，不发修复 |

四眼隔离和单容器一起记：

```bash
docker ps --filter name=governance --format '{{.Names}} {{.Image}} {{.Status}}'
docker exec deploy-governance-1 test -s /app/dist/runtime-identity/audience-registry.js && echo G1B_CODE=yes
docker exec deploy-governance-1 date -u +%s
date -u +%s
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -c \
  "SELECT count(*) FROM approvals WHERE status='PENDING';"
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -c \
  "SELECT count(*) FROM approvals WHERE activation_state='ACTIVATION_PENDING';"
```

上面两行 `date` 是治理主机和 governance 容器。节点本机的 UTC 秒数另读一行，和容器秒数相减，绝对值写入 §2.6。只比较治理主机和容器、不读节点，不算 C1-FR-03 通过。大于 60 秒停止。`PENDING` 或 `ACTIVATION_PENDING` 不是 0 也停止。容器列表不是恰好 `deploy-governance-1` 一行，停止。

### 2.6 SEC 七条当场记录（空白；未填不得进入 §3）

| # | 条件 | 当场填写 | 结果 |
|---|---|---|---|
| 1 | sha256 / 行数 / `600` `cocomao:cocomao`；相对 `044eb636…` 的键级差额只有 `POSTGRES_PASSWORD`，四条禁止项计数为 0 | sha= / 行数= / mode= | NOT RUN |
| 2 | 回滚锚是本次 `35f68ed1…` 逐字节备份，不是 `044eb636…`；回滚责任人已到场；R1 时限 ≤15 分钟 | 备份 sha= / 到场人= | NOT RUN |
| 3 | 全部 enrolled 客户端 RIT ready，旧包数 = 0 | 客户端数= / 旧包数= | NOT RUN |
| 4 | 最近一条签发 PERMIT 的 scope 含 `qms.tool.invoke` 且 `exp` 未过；keys 返回公钥 | scope= / exp_gt_now= / keys= | NOT RUN |
| 5 | 无重叠投票窗口；待处理审批 = 0 | pending= / activation_pending= | NOT RUN |
| 6 | 单容器 + `G1B_CODE` + NTP 偏移秒数 | containers= / G1B_CODE= / offset_s= | NOT RUN |
| 7 | Human 按 §9 签署；QA 不是操作人，且没有代签 | Human= / QA= | NOT RUN |

---

## 3. 执行步骤（Human 签署且 §2 通过之后；本方案 NOT RUN）

操作人执行，见证人逐条复读输出。任何一步失败：若还没重建，用备份盖回 `.env.prod` 并停止；若已经重建，走 §5 R1。

### 3.1 备份（600）

```bash
cd /opt/eaagp/deploy
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
cp -p .env.prod .env.prod.bak-c1-enforce-$STAMP
chmod 600 .env.prod.bak-c1-enforce-$STAMP
chown cocomao:cocomao .env.prod.bak-c1-enforce-$STAMP
sha256sum .env.prod .env.prod.bak-c1-enforce-$STAMP
cmp -s .env.prod .env.prod.bak-c1-enforce-$STAMP && echo BYTE_IDENTICAL=true
stat -c '%a %U:%G' .env.prod .env.prod.bak-c1-enforce-$STAMP
```

两条 sha 必须都是当场基线（预期 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`），`BYTE_IDENTICAL=true`，两边都是 `600 cocomao:cocomao`。备份不放进任何 644/755 目录，也不进聊天。

### 3.2 追加一行

文件必须以换行结束（§2.3）。用追加，不用会重写全文件的编辑器，不跑 `dos2unix`。

```bash
printf 'RUNTIME_IDENTITY_MODE=enforce\n' >> .env.prod
chmod 600 .env.prod
chown cocomao:cocomao .env.prod
grep -c '^RUNTIME_IDENTITY_MODE=' .env.prod
grep -cx 'RUNTIME_IDENTITY_MODE=enforce' .env.prod
wc -l < .env.prod
stat -c '%a %U:%G' .env.prod
# 删掉这一精确行再取 sha，必须等于备份 sha。不要把 grep 的正文落盘或贴进证据。
grep -vx 'RUNTIME_IDENTITY_MODE=enforce' .env.prod | sha256sum
```

通过标准：

- 键计数 = 1，精确行计数 = 1，行数 = 47。
- 去掉该行后的 sha = 备份 sha。
- 模式仍是 `600 cocomao:cocomao`。
- 新文件 sha **必须变**。这个变化只能来自这一行。若去掉该行后的 sha 对不上，立即 `cp -p` 备份盖回，`chmod 600`，确认 sha 回到基线，然后停止。此时还没有重建，不要进入 3.3。

### 3.3 重建 governance

只重建 governance。compose 里 `governance` 带有 `build: ../governance`，主机习惯的 `up --build` 会用当前源码重打镜像。本窗口禁止 build。

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --no-build governance
```

往 enforce 方向只跑这一次。禁止：`--build`、不带 `--no-deps` 的 up、对其它服务 up、`docker compose build`、改 compose、改源码目录。也禁止用 `docker compose restart` 代替这次 `up -d`：restart 只重启进程，不重建容器，不重读 `env_file`，主机上改过的 `.env.prod` 不会进进程。`printenv` 若是空值，不得再往 enforce 方向跑第二次，也不得把第二次改成 `up --build`。空值的下一步只是 §5 的 R1。R1 可以再执行同一条带 `--no-deps --no-build` 的命令，用来回到备份，不得借回滚把 `--build` 加回去。

### 3.4 printenv 精确值

重建之后、宣布开窗之前做。healthz 200 不能代替这一步：拼错时进程仍是 shadow，healthz 一样是 200，那是误放。

```bash
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE | od -An -tx1
docker inspect -f '{{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1
```

通过标准：`od` 输出是 `65 6e 66 6f 72 63 65 0a`（`enforce` 加换行），没有空格、没有引号、没有大写。镜像仍是 `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`。状态 `running`。`RestartCount=0` 可以记下来，但重建会换一个新容器，这个计数开头就是 0，不能拿来当健康证据。健康看 §3.5 的连续 3 次 200，以及窗口内没有重启循环。

见证人用自己的会话再读一次 `printenv`，把同一组字节写入见证人记录。操作人的回显不算见证。

空值即停。`printenv` 退出码非 0、输出为空、或只打出 `<unset>`，都表示进程仍是 shadow。这时停止，走 R1 把 `35f68ed1…` 备份盖回去。不要补第二次 `docker compose up`，尤其不要补 `--build`。空值不是「镜像没编进 env」的信号，再构建一次只会换掉本窗口不许换的镜像。拼写不是这 7 个字节时同样 R1，不要在线上改成接近的写法再重建。

同时再确认三个伴随变量仍符合 §1.2：`LEGACY_JWT` 为空或 `deny`，`ALLOW_ADMIN_ISSUE` 未设置，`AUTH_DISABLED` 不是 `true`。

### 3.5 healthz

授权 A 重试里，重建后第一下 healthz 可以是 Caddy 的 502（governance 还没监听 :3000），随后连续 200。000、空响应和 502 视为尚未就绪；其它非 200 立即进入回滚判断。

```bash
ok=0
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:8080/healthz || true)
  echo "try=$i code=$code"
  if [ "$code" = "200" ]; then ok=$((ok+1)); else ok=0; fi
  if [ "$ok" -ge 3 ]; then echo HEALTHZ_OK=3; break; fi
  case "$code" in
    200|000|"") ;;
    502) ;;
    *) echo HEALTHZ_FAIL=$code; break ;;
  esac
  sleep 5
done
```

通过标准：90 秒内连续 3 次 200，间隔 5 秒（C1-AC7-06）。到点没有 `HEALTHZ_OK=3`，或出现 502/000 以外的非 200：R1。启动日志不得出现受众注册表断言错误或新的迁移错误。本窗口预期迁移日志仍是跳过已应用的 70 条，不是 `applied>0`。

---

## 4. AC7 验收（C1-AC7-01 … 12）

全部在窗口内取证。下表「结果」今天都是 **NOT RUN**。负向用例要同时有 HTTP 状态、错误码、审计行。只看到 401 不算通过。任一负向用例被放行：FAIL，R1，不得留在 enforce。

现网节点的 RIT 不摘。AC7-09 和 AC7-08 的四路负向（mTLS 无 RIT、错误受众、scope 不足、human JWT）归 LAB，用受控证书和测试令牌。不要把 `node.win.1` 打成业务中断来完成负向。

分组按 Kimi QA（`07f9d02`）固定。生产窗口验证组（PV）是 01–07、10、11、12。08 是混合。09 和 08 的四路负向是 LAB。两本账分开记，规则在 §4.1，空表在 [`evidence-template.md`](evidence-template.md)。

| ID | 检查 | 分组 | 期望 | 账本 | 结果 |
|---|---|---|---|---|---|
| C1-AC7-01 | 授权记录 | PV | 本变更单含窗口 ID、范围仅 `RUNTIME_IDENTITY_MODE`、操作人 Grok worker、见证人 Kimi worker、回滚责任人、Human 签署 | PV | NOT RUN |
| C1-AC7-02 | 变更前基线 | PV | §2 的 sha、行数、权限、容器关键 env、镜像 digest、healthz、24h 审计计数，与 §2.1 一致 | PV | NOT RUN |
| C1-AC7-03 | 镜像含 G1-B/G1-OL | PV | `audience-registry.js` 非空；启动无注册表断言错误；digest 仍是 `055be0b…` | PV | NOT RUN |
| C1-AC7-04 | env 变更最小 | PV | 只多一行精确的 `RUNTIME_IDENTITY_MODE=enforce`；去掉该行后 sha = 备份；无 `AUTH_DISABLED=true`，无 `ALLOW_ADMIN_ISSUE` | PV | NOT RUN |
| C1-AC7-05 | 容器生效 | PV | `running`；`printenv` 原始值精确 `enforce`；`LEGACY_JWT` 为空或 `deny`。`RestartCount=0` 只作弱信号，见 §4.1 | PV | NOT RUN |
| C1-AC7-06 | 健康 | PV | `/healthz` 连续 3 次 200，间隔 5s；无启动断言/迁移错误 | PV | NOT RUN |
| C1-AC7-07 | 正向 | PV | 节点带 RIT：两个心跳 200；QMS `tools/call` 200；`/gateway/mcp/check` 200；审计 PERMIT。观察时长与顺延见 §4.1 | PV | NOT RUN |
| C1-AC7-08 | 负向 | 混合 | 无凭据 → 401 `unauthorized`；无效 JWT → 401 `unauthorized`（这两路进 PV）。mTLS 无 RIT → 401 `RUNTIME_IDENTITY_REQUIRED`；错误受众 → 401 `AUDIENCE_MISMATCH`；scope 不足 → 403 `RUNTIME_IDENTITY_SCOPE_DENIED`；human JWT → 401 `RUNTIME_LEGACY_JWT_FORBIDDEN`（这四路进 LAB，不用在职审批人会话） | PV 与 LAB 各记各的 | NOT RUN |
| C1-AC7-09 | mTLS-only | LAB | 已登记节点证书、无 RIT 的心跳/工具调用 → 401，不再折叠。记录证书指纹，不写私钥 | LAB | NOT RUN |
| C1-AC7-10 | 审计 | PV | 窗口内新 PERMIT 可抽查。DENY 形状按 §4.1 的零 DENY 闭环，不把「没有自然 DENY」写成失败，也不把 LAB 行算进生产计数 | PV 计数 + LAB 形状，分账 | NOT RUN |
| C1-AC7-11 | 四眼不受影响 | PV | human SSO 只读 `GET /api/v1/approvals` 与 Listing/Grant 读页 → 200，响应里没有 `RUNTIME_IDENTITY_REQUIRED`。无审批、投票、nonce 写入 | PV | NOT RUN |
| C1-AC7-12 | 无副作用 | PV | `MARKET_*` / `KNOWLEDGE_RELEVANCE_*` / `AUTH_DISABLED` 未变；`tenant_config` 仍为 1；`schema_migrations` 仍为 70，v64 仍为 1；镜像 digest 未变 | PV | NOT RUN |

resolve 缺口（没有 `knowledge.retrieve` / `context.resolve`，受众仍是 gateway）不进这张表的 PASS/FAIL。它是 PV 组的书面接受，写在 §9.1，判定行写「书面接受（PV 签署项）」。B5/B11 的 401/409 形状留在 LAB 账备查，不计入 AC7 正负向通过数。

### 4.1 分账与四条补充

两本账不得混合计数。PV 用窗口 ID 归档，见证人记录，QA 另复核。LAB 用演练或测试运行编号归档。最终结论只写成合取：PV 项全绿，并且 LAB 回归全绿（写出 LAB 编号）。禁止写成「12/12 通过」。LAB 的旧证据不能被读成这次生产事实。

1. **AC7-10 零 DENY 闭环。** 窗口顺利时生产可以是零 DENY，这时没有 `shadowFolded=false` 的生产 DENY 行可抽。闭环是两半：PV 账记下窗口内 DENY 计数 = 0；LAB 账用负向用例的 DENY 行证明形状（`reason_code`、`requestIdTag`、`shadowFolded=false`、无 token）。两半都齐才闭环。LAB 的 DENY 行不得加进生产 DENY 计数。窗口里若出现自然 DENY，改在 PV 账按原标准抽查那一行；非预期的大面积 401 仍走 R1，抽查不能把它变成通过。
2. **AC7-07 观察或顺延。** 只认 `printenv` 精确 `enforce` 且 `HEALTHZ_OK=3` 之后的新 PERMIT。节点心跳默认 `HEARTBEAT_MS=15000`。窗口内要看到该时刻之后的节点心跳和实例心跳各至少一条。生效后 2 分钟仍没有心跳 PERMIT，按误拒走 R1，不叫顺延。QMS `tools/call` 不新造业务写入。有自然 PERMIT 就记入 PV。窗口结束仍没有自然 QMS 调用时，这一半保持 OPEN，顺延到下一个有自然 QMS 流量的窗口补记。不得把缺 QMS 写成 PASS。
3. **`RestartCount=0` 是弱信号。** 重建得到新容器，计数从 0 开始，不证明稳定。证据模板里可以填写这个数，但见证人不得把它引成健康证据。健康证据是连续 3 次 healthz 200，加上窗口内没有重启循环。
4. **LAB 独立复核引用 `8530c39`。** 这是 `c1-ac8-drill-qa` 上 Kimi 对 PR #3 的交叉 QA，结论 PASS。操作人不得用自己的演练记录代替它。PR #3 的矩阵从源码跑出，没有在生产镜像的编译 dist 里执行；镜像里有注册表文件靠授权 A 的 `G1B_CODE=yes`。签核要写明这层间接性，不得写成「生产镜像实测」。

AC7 的合取成立，还要没有说不清的 401/403/5xx 增长。QMS 半项仍是 OPEN 时，不得宣布 AC7 已通过。

---

## 5. AC8 回滚（R1）

非生产演练已经在 PR #3 完成（LAB，隔离 Postgres，生产未碰；交叉 QA `8530c39`）。那次演练证明步骤能跑完，不把回滚锚改成 `044eb636…`，也不代替生产上的责任人到场。生产上只有真的触发 §5.3 时才执行本节。回滚责任人当时必须在场；人不在就不要开窗。

时限不是承诺。签核写成三截，证据模板各留一栏：

- **目标**：从 Human / 值班 Ops 确认触发，到 healthz 连续 3 次 200 且 `printenv` 为空，目标 ≤15 分钟。超过 15 分钟必须写入证据，不得改时钟。要保证的是超时必记录、必复盘，不是保证 15 分钟内完成。
- **LAB 观察值下界**：PR #3 里回滚脚本从开始到探针完成是 10.9 秒；含 5 分钟保持观察约 5.2 分钟。这是 LAB 下界，不外推成生产实测。
- **生产观察值**：真触发时才填。栏位是触发确认、R1 开始、healthz 恢复、结束后 5 分钟错误率。今天是空的。

演练没覆盖的边界见 §5.4。这四项不把演练判成无效，但签核不得把它们说成已经在生产路径上量过。

### 5.1 R1 步骤

首选是逐字节恢复**本次**备份。备份 sha 必须是 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`。禁止把回滚源换成 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，也禁止 `cp` `/home/cocomao/.ap0-rotation/env.prod.before`。那份是轮换前的旧口令，盖回去会让数据库认证失败，而且超出本窗口范围。也不要把值改成 `shadow` 或 `off`。

```bash
cd /opt/eaagp/deploy
# 回滚前留证：当前 sha、printenv、healthz、近窗口审计计数。不打印文件正文。
sha256sum .env.prod .env.prod.bak-c1-enforce-$STAMP
cp -p .env.prod.bak-c1-enforce-$STAMP .env.prod
chmod 600 .env.prod
chown cocomao:cocomao .env.prod
sha256sum .env.prod
cmp -s .env.prod .env.prod.bak-c1-enforce-$STAMP && echo BYTE_IDENTICAL=true
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --no-build governance
docker inspect -f '{{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE || echo 'RUNTIME_IDENTITY_MODE=<unset>'
```

healthz 仍按 §3.5 的连续 3 次 200 判定，000/502 在 90 秒内视为尚未就绪。

若备份损坏：删除那一行 `RUNTIME_IDENTITY_MODE=enforce`，使去掉该行后的 sha 等于开窗前基线 `35f68ed1…`，模式仍是 `600` `cocomao:cocomao`，然后再重建。做不到逐字节一致就停止并交给 Human，不要改用 R2/R3 把窗口「凑过去」。

### 5.2 回滚后要看到的行为

| # | 验证 | 期望 |
|---|---|---|
| 1 | `.env.prod` sha | 等于 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`，不是 `044eb636…`；`cmp` 与本次备份一致；行数回到 46 |
| 2 | 权限 | `600` `cocomao:cocomao` |
| 3 | 容器 | `running`，镜像仍是 `055be0b…`。`RestartCount=0` 只说明新容器还没重启过，不作为稳定性证据 |
| 4 | 容器 env | `printenv RUNTIME_IDENTITY_MODE` 为空（代码默认 shadow）。不是字符串 `shadow`，除非 Human 另纸批准 R2 |
| 5 | healthz | 连续 3 次 200 |
| 6 | mTLS 无 RIT 心跳 | 200（shadow 折叠恢复）。这一条用与 AC7-09 相同的 LAB 探针，不摘现网节点 RIT |
| 7 | 带 RIT 的心跳 / QMS | 200；审计 PERMIT |
| 8 | 错误受众 | 仍 401（全局门与 mode 无关）；mTLS 路径上的受众拒绝审计 `shadowFolded=true` |
| 9 | 无凭据 | 仍 401 `unauthorized` |
| 10 | 四眼 | 只读 `GET /api/v1/approvals` 200；无新的 `RUNTIME_IDENTITY_REQUIRED` |
| 11 | 数据 | 不删审批、审计、Grant、Session；`tenant_config` 仍为 1；迁移仍为 70 |
| 12 | 耗时 | 目标 ≤15 分钟，加上 LAB 下界（10.9 秒 / 约 5.2 分钟）和生产观察值。超时记入证据。这不是完成时限的承诺 |

### 5.3 回滚触发（任一即 R1）

来自就绪包 §6.5，并加上本任务的停止条件：

- 负向用例被放行（误放）。
- `printenv` 不是精确的 `enforce`（含空串、拼写错误、多空格、带引号）。这会静默回到 shadow。
- `.env.prod` 的 sha 变化超出「追加那一行」。并发改动、多改了别的键、权限不再是 `600` `cocomao:cocomao`，都算。
- 现网节点或 resident 出现**非预期**的大面积 401，心跳或工具调用不可用。
- 四眼、控制台或审批出现 `RUNTIME_IDENTITY_REQUIRED`，或只读页不再是 200。
- healthz 不稳、容器重启循环、启动断言失败。
- 审计行缺失或与 HTTP 错误码不一致，或审计存储 503 持续。
- Human / 值班 Ops 判定业务不可接受。

回滚不是失败记录被抹掉。回到 shadow，留下证据，按 §6 组 C 查误拒原因。禁止删除 `runtime_audit_event`、审批或业务数据。

### 5.4 演练没有覆盖的边界

PR #3 与生产 R1 在字节恢复、追加一行、printenv 语义、healthz 3×200、不改数据库这几处等价。下面四项演练没跑到，签核时要写出来：

1. **compose 重建没演练。** 演练的重建是宿主机进程换 pid，没有执行 `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --no-build governance`。`--no-build` 失败时是不重建，不是换镜像。printenv 对不上就能看出来。
2. **env_file 解析层没演练。** 演练是进程直接读文件。生产是 compose 解析 `env_file` 再注入容器。引号和转义没在演练里走过。printenv 的 od 字节是这一层的停止点。
3. **生产启动断言面没在演练路径上跑。** 演练没有 `DEPLOYMENT_ENV=production`，`assertProductionConfig` 和受众注册表启动断言不在那条路径上。这两处都不检查 `RUNTIME_IDENTITY_MODE`。同一镜像已在授权 A 之后在生产启动过。改 env 之后的完整生产启动序列，要到真窗口才第一次发生。
4. **15 分钟时钟没演练。** 演练计时是脚本（10.9 秒，含保持观察约 5.2 分钟）。生产时钟从人确认触发算起，里面有判断、SSH、compose 重建和 Caddy 预热。LAB 数字只是下界。

---

## 6. 测试矩阵执行表

环境顺序：先在开窗前的 shadow 基线上把能在生产做的项记一笔对照，enforce 后再复跑。到不了路由 PEP 的全局门拒绝（无凭据、坏签名、纯 Bearer 受众错误）两种模式相同。C1 的差异在 mTLS 流量，以及已经通过全局门、但在路由级 scope/会话失败的纯 Bearer。

列「结果」今天全部是 **NOT RUN**。

### 组 A 正向（必须放行）

| ID | 请求 | enforce 期望 | 执行面 | 结果 |
|---|---|---|---|---|
| A1 | 节点 RIT（aud=gateway，scope 含 `qms.tool.invoke`）→ `POST /api/v1/nodes/node.win.1/heartbeat` | 200，审计 PERMIT | 生产。观察既有心跳 | NOT RUN |
| A2 | 同上 → `POST /api/v1/runtime-instances/<id>/heartbeat` | 200，PERMIT | 生产。实例归属一致 | NOT RUN |
| A3 | 节点 RIT → QMS `tools/call` | 200，PERMIT | 生产。只观察自然流量。窗口内没有则 AC7-07 这一半 OPEN 并顺延，不写成 PASS | NOT RUN |
| A4 | 节点 RIT（scope 含四者之一）→ `/gateway/mcp/check` | 200 | 生产。DSH 工具门 | NOT RUN |
| A5 | 节点 RIT → ERP `tools/call` | 200 仅当 ERP 启用 | **LAB**。生产 ERP disabled，不在本窗口启用 | NOT RUN |
| A6 | human SSO → `GET /api/v1/approvals`、Listing/Grant 读 | 200 | 生产只读。不投票 | NOT RUN |

### 组 B0 全局门（与 mode 无关，必须保持）

| ID | 请求 | 期望（两种模式相同） | 执行面 | 结果 |
|---|---|---|---|---|
| B0-1 | 无 Authorization、无客户端证书 → 受保护路由 | 401 `unauthorized` | 生产可执行。无副作用 | NOT RUN |
| B0-2 | 无效 human JWT | 401 `unauthorized` | 生产可执行。用明显无效的测试串，不用真人会话 | NOT RUN |
| B0-3 | 纯 Bearer resolve 受众 → `/gateway/mcp/check` | 401 `AUDIENCE_MISMATCH` | LAB | NOT RUN |
| B0-4 | 纯 Bearer gateway 受众 → `/api/v1/runtime/resolve` | 401 `AUDIENCE_MISMATCH` | LAB | NOT RUN |
| B0-5 | 纯 Bearer 过期 RIT → 心跳 | 401 `RUNTIME_IDENTITY_EXPIRED` | LAB | NOT RUN |
| B0-6 | 纯 Bearer 已撤销 RIT → 心跳 | 401 `RUNTIME_IDENTITY_REVOKED` | LAB | NOT RUN |
| B0-7 | 纯 Bearer 未知 kid / 坏签名 | 401 `RUNTIME_KEY_UNKNOWN` / `RUNTIME_IDENTITY_INVALID` | LAB | NOT RUN |
| B0-8 | 纯 Bearer 的 tenant 与 enrolled node 不一致 | 403 `RUNTIME_IDENTITY_TENANT_MISMATCH` | LAB | NOT RUN |
| B0-9 | 有效 human JWT → 心跳 / 工具门 | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | LAB。测试 JWT，不用在职审批人会话 | NOT RUN |

### 组 B C1 差异

| ID | 请求 | enforce 期望 | shadow 对照 | 执行面 | 结果 |
|---|---|---|---|---|---|
| B1 | mTLS、无 RIT → 心跳 | 401 `RUNTIME_IDENTITY_REQUIRED` | 200 | LAB。不摘 `node.win.1` | NOT RUN |
| B2 | 同上 → `/gateway/mcp/check` | 401 `RUNTIME_IDENTITY_REQUIRED` | 200（折叠） | LAB | NOT RUN |
| B3 | 同上 → QMS `tools/call` | 401 `RUNTIME_IDENTITY_REQUIRED` | 折叠后可能再被后续门拒绝 | LAB | NOT RUN |
| B4 | 同上 → ERP `tools/call` | 401 `RUNTIME_IDENTITY_REQUIRED` | 同 B3 | LAB。生产 ERP disabled | NOT RUN |
| B5 | mTLS、无 RIT → resolve | 401 `RUNTIME_IDENTITY_REQUIRED` | 401，原因不同（折叠后 identity=null） | LAB | NOT RUN |
| B6 | mTLS + 过期 RIT → 心跳 | 401 `RUNTIME_IDENTITY_EXPIRED` | 200（折叠） | LAB | NOT RUN |
| B7 | mTLS + resolve 受众 → gateway check | 401 `AUDIENCE_MISMATCH` | 200（以证书节点身份继续） | LAB | NOT RUN |
| B8 | mTLS + 缺 `qms.tool.invoke` → QMS `tools/call` | 403 `RUNTIME_IDENTITY_SCOPE_DENIED` | 200（折叠） | LAB | NOT RUN |
| B9 | mTLS + nodeId 不一致 → 心跳 | 409 `RUNTIME_DELEGATION_MISMATCH` | 409（有效身份时同样校验） | LAB | NOT RUN |
| B10 | 纯 Bearer 有效 gateway RIT，缺 `qms.tool.invoke` → QMS `tools/call` | 403 `RUNTIME_IDENTITY_SCOPE_DENIED` | 200（shadow 绕过点） | LAB。避免在生产把工具调用打成真实副作用 | NOT RUN |
| B11 | 纯 Bearer 有效 RIT + Session 已终止 → resolve | 409 `RT_SESSION_NOT_ACTIVE` | 401 `RUNTIME_IDENTITY_REQUIRED` | LAB | NOT RUN |
| B12 | mTLS + RIT tenant 与证书节点不一致 → 心跳 | 按实际校验记录 409/403 | 可能折叠 | LAB。不得据此声称跨租户已阻断 | NOT RUN |
| B13 | 审计存储不可用 + 受众拒绝 | 503 `RUNTIME_AUDIT_UNAVAILABLE` | 折叠；审计失败不改变折叠 | LAB / 单测。**禁止在生产制造** | NOT RUN |

### 组 C 误拒（窗口前写清，窗口里只观察）

| ID | 场景 | enforce 结果 | 本窗口处置 | 执行面 | 结果 |
|---|---|---|---|---|---|
| C1-FR-01 | DSH 长任务超过 RIT 剩余寿命 | 全局门 401 | 既有风险，两种模式相同。不改 TTL，不记成 C1 新误拒 | 书面 + 窗口前记录 `remaining` | NOT RUN |
| C1-FR-02 | RIT 刷新失败，token 过期 | 心跳 401 | C1 新增误拒。preflight 已要求 `RIT ready`。窗口中 phase/failures 变坏 → R1 | 生产观察，不制造过期 | NOT RUN |
| C1-FR-03 | 时钟偏移 > 60s | mTLS 路径上是 C1 新增 401 | 窗口前 NTP。超差则不开窗 | 生产只读 | NOT RUN |
| C1-FR-04 | resident 或旧包未启用 RIT | 心跳 401 | 窗口前清点。有旧包则不开窗 | 生产只读 | NOT RUN |
| C1-FR-05 | 拼写错误或空串 | 回退 shadow（误放） | `printenv` 必须是精确 `enforce`，否则 R1 | 生产 | NOT RUN |
| C1-FR-06 | `LEGACY_JWT=allow` | human JWT 被放行 | preflight 禁止。出现则停止/R1 | 生产 | NOT RUN |
| C1-FR-07 | `ALLOW_ADMIN_ISSUE=true` | 管理 JWT 可签发 RIT | preflight 必须未设置 | 生产 | NOT RUN |
| C1-FR-08 | 节点 RIT 打 resolve | 401/403，enforce 更精确 | 已知缺口。不纳入正向验收 | 书面接受 | NOT RUN |
| C1-FR-09 | mTLS + gateway 受众打 resolve | 401 `AUDIENCE_MISMATCH` | 设计如此。不豁免 | 书面接受 | NOT RUN |
| C1-FR-10 | 多副本 env 不一致 | 部分 200、部分 401 | 窗口前确认只有一个 governance。窗口后 digest 与 printenv 仍只对这一个容器 | 生产 | NOT RUN |

### 组 D 误放防线（必须拒绝）

| ID | 条件 | 期望 | 执行面 | 结果 |
|---|---|---|---|---|
| D1 | 过期 / 撤销 / 坏签名仍被放行 | 不得发生；401 | LAB（对应 B0-5/6/7、B6） | NOT RUN |
| D2 | resolve token 重放到 gateway/ERP/QMS | 不得发生；401 `AUDIENCE_MISMATCH` | LAB | NOT RUN |
| D3 | human JWT 当作运行身份 | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | LAB（B0-9） | NOT RUN |
| D4 | 跨租户 token | 403 `TENANT_MISMATCH` 或 409 | LAB（B0-8、B12） | NOT RUN |
| D5 | 审计失败仍放行 | 503（RI-12） | LAB。禁止在生产制造 | NOT RUN |
| D6 | enforce 下无 RIT 的 mTLS 被当作已认证 | 不得发生；401 | LAB（B1–B4，即 AC7-09） | NOT RUN |

### 组 E 审计

| ID | 检查 | 期望 | 执行面 | 结果 |
|---|---|---|---|---|
| E1 | DENY 行 | `reason_code` 与 HTTP 错误码一致；`requestIdTag` 可关联；无 token 明文 | 生产抽查窗口内新行 | NOT RUN |
| E2 | 受众拒绝 | `details.audienceGate`、`tokenAudience`、`tokenAudienceRegistered`、`shadowFolded=false` | 生产抽查（LAB 负向若打到生产审计库，则看那些行） | NOT RUN |
| E3 | 会话关联 | 已验签且 Manifest 复核通过时才补 `sessionId/taskId/grantId/delegatedBy` | 有则记录，不编造 | NOT RUN |
| E4 | 行数边界 | 未路由拒绝按窗口限速；已路由拒绝仍逐请求写 | 观察，不在本窗口改限速 | NOT RUN |
| E5 | 审计不可用 | 503，不得静默放行 | LAB。禁止在生产制造 | NOT RUN |

---

## 7. 停止条件与证据

### 7.1 停止即回滚

下列任一成立，操作人执行 R1，见证人记时。不等到「再观察一会儿」。

| 条件 | 动作 |
|---|---|
| 误拒大面积 401（现网心跳、QMS 或 gateway 非预期失败） | R1 |
| healthz 不稳（90 秒内没有连续 3 次 200，或出现 502/000 以外的非 200，或重启循环） | R1 |
| 四眼或控制台只读被拒，或出现 `RUNTIME_IDENTITY_REQUIRED` | R1 |
| 应有的 DENY/PERMIT 审计缺失，错误码对不上，或审计 503 持续 | R1 |
| `printenv` 不是精确 `enforce`，包括空值 | R1。空值即停，不补第二次 `up`，不补 `--build` |
| `.env.prod` sha 的变化不是且不仅是追加 `RUNTIME_IDENTITY_MODE=enforce` 这一行；或权限/属主离开 `600` `cocomao:cocomao` | 还没重建就盖回备份并停止；已经重建则 R1 |
| 镜像 digest 变化 | R1，并停止。本窗口没有换镜像的授权。镜像回滚（就绪包 R4）不在本方案里执行 |

开窗前的 §2 停止点不叫回滚：还没有变更，盖回备份（若已复制）后结束窗口。

### 7.2 证据（窗口当天由见证人落盘；本方案不创建生产目录）

空白分账表是 [`evidence-template.md`](evidence-template.md)。PV 与 LAB 各一本，禁止把两边的通过数加在一起。

生产目录建议：`/opt/eaagp/evidence/c1-enforce-<UTC>/`。目录权限不得让 `.env.prod` 备份变成可被其他人读取。备份本身留在 `/opt/eaagp/deploy/.env.prod.bak-c1-enforce-<UTC>`，模式 `600`。今天没有创建这个目录。

见证人记录至少包括：

- 窗口 ID、开始/结束时间、操作人、见证人、Human 签署引用。
- preflight 全表：sha、行数、末字节、权限、关键 env 是否设置（不打印值）、镜像 digest、`G1B_CODE`、healthz、迁移 70、v64=1、`tenant_config=1`、24h 审计聚合。
- §2.6 七条的原始填写：完整 sha、46 行、`600`、禁止键计数、备份 sha（必须是 `35f68ed1…`）、到场的回滚责任人、客户端普查行数、最近签发的 scope 与 `exp` 是否未过、keys 的把数和 kid、`PENDING` 计数、容器数、`G1B_CODE`、NTP 偏移秒数。
- 每一个 enrolled 节点的 `RIT ready:` 摘要，不是只贴 `node.win.1`。
- 备份路径、备份 sha、`BYTE_IDENTICAL=true`。
- 追加后的键计数、行数、去掉该行后的 sha。不贴 diff 正文。
- `printenv` 的 `od` 字节，操作人与见证人各一份。
- healthz 每次的 code，以及 `HEALTHZ_OK=3`。
- AC7 按证据模板分账：PV 行只引用窗口 ID，LAB 行只引用 LAB 编号（含 `8530c39`）。不得写「12/12」。
- AC7-07 的心跳时刻与 QMS 是 PASS 还是 OPEN。AC7-10 的生产 DENY 计数，以及 LAB 上的 DENY 形状编号。
- `RestartCount` 可以填写，旁边注明它不是健康证据。
- 若发生 R1：触发确认、R1 开始、healthz 恢复、总耗时。这是生产观察值。目标仍是 ≤15 分钟，超时照记。LAB 下界不改写这栏。

禁止写入：`.env.prod` 全文、口令、私钥、RIT、三个 MCP token 槽的值、`EAAGP_SUDO_PW`。

---

## 8. NOT RUN

本方案编写于 2026-12-05。下列事项**没有做**：

- 未 SSH 到 `10.0.6.185`，未读取生产 `.env.prod`，未改权限，未做备份。
- 未追加 `RUNTIME_IDENTITY_MODE`，未重建 governance，未 `printenv` 现网容器，未探测现网 healthz。
- 未执行 AC7（C1-AC7-01 … 12），未执行生产 AC8。
- 未跑 §6 矩阵的生产项或 LAB 项。PR #3 的非生产回滚演练是既有证据，不是本次执行。
- 未签发测试 RIT，未使用节点证书，未做 mTLS-only 拒绝。
- 未改镜像、源码、compose、cron、数据库、`tenant_config`。
- 未请 Human 签署。§9 的 Human 栏仍为空。SEC 对七条的复核已闭合为可执行，残余以 §9.1 为准；这不是开窗授权。
- 未把本方案当作生产准入。准入维持 **NOT ADMITTED**。
- 2026-12-05 第二次修订只补变更单文本：键级差额、`35f68ed1…` 回滚锚、S1 普查、最近签发 scope、四眼隔离、单容器 / `G1B_CODE` / NTP 记录、Human 条件清单与 QA 不得自签，以及空 `printenv` 禁止第二次 `--build`。这些检查都还是 NOT RUN。
- 2026-12-05 第三次修订按 Kimi QA `07f9d02` 补了 AC7 分账、四条补充、AC8 的「目标 + LAB 下界 + 生产观察值」，以及空白证据模板。没有执行模板里的任何一栏。
- 2026-12-05 第四次修订只补 §9.1 的 O-7、全局 enforce、I2/I3/I4 和 R-3 至 R-10 原文，并把 §9 的 SEC 栏改成可执行结论。没有生产动作，Human 仍未签署。

---

## 9. 签署栏（空白；填写后才允许 §3）

Human 签署是条件清单，不是一句「同意」。下面七条都要在 §2.6 有当场记录之后再签。缺一条就不要签，签了也不构成开窗。

| # | Human 确认的条件 | 签 |
|---|---|---|
| 1 | 现行 `.env.prod` 是 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`，46 行，`600` `cocomao:cocomao`。相对 `044eb636…` 的键级差额只有 `POSTGRES_PASSWORD`，没有 `RUNTIME_IDENTITY_MODE`、`LEGACY_JWT=allow`、`ALLOW_ADMIN_ISSUE=true`、`AUTH_DISABLED=true` | |
| 2 | 回滚锚是这次对 `35f68ed1…` 的逐字节备份。不用 `044eb636…`，不用 AP-0 的 `env.prod.before`。回滚责任人已到场。时限按「目标 ≤15 分钟 + LAB 下界 10.9 秒 / 约 5.2 分钟 + 生产观察值」。这不是 15 分钟完成承诺。§5.4 的四条边界已读过 | |
| 3 | S1 普查覆盖全部生产 runtime 客户端，每一条都是 RIT ready，没有旧包 | |
| 4 | 最近一条 `runtime.identity.issue` PERMIT 的 `details.scope` 含 `qms.tool.invoke`，且 `exp` 仍在 TTL 内。`GET /api/v1/runtime/identity/keys` 返回了公钥 | |
| 5 | 没有重叠的四眼投票窗口，没有待处理审批 | |
| 6 | governance 只有 `deploy-governance-1` 一个容器，`G1B_CODE=yes`，NTP 偏移秒数已写入且 ≤60 | |
| 7 | §9.1 残余已书面接受。QA 由操作人以外的人独立复核，操作人不自签、不代签 | |

| 栏 | 内容 |
|---|---|
| Human 姓名 | |
| 签署时间（UTC） | |
| 范围确认 | 我确认本窗口只追加一行 `RUNTIME_IDENTITY_MODE=enforce`，权限保持方案 A（`600` `cocomao:cocomao`），不改其它配置、不换镜像、不动数据库。上表七条我都看过当场记录。 |
| 回滚确认人（须到场） | |
| 操作人（Grok worker，任务/会话标识） | |
| 见证人（Kimi worker，任务/会话标识） | |
| SEC | Grok SEC 复核结论为七条已可执行；残余以补齐后的 §9.1 为准；Human 签署该清单后，SEC 侧不再另设门。此栏不是开窗授权，准入仍为 NOT ADMITTED |
| QA 复核人 | 必须不是操作人。操作人把本栏留空 |

未填完上一表、七条里有空签、或 QA 栏写的是操作人，§3 的命令保持 NOT RUN。

### 9.1 须书面接受的残余

这些不挡住把七条写进变更单，但 Human 不接受就不能开窗：

- 零 DENY 只覆盖受众 mismatch。scope 是否够用只看最近一条签发的 `details.scope`，不看「没有 SCOPE_DENIED」。
- `runtime.resolve` 仍然不可用（没有 `knowledge.retrieve` / `context.resolve`，节点受众是 gateway）。这是 PV 组签署残余，判定写「书面接受（PV 签署项）」，不进 LAB 计数，也不进 AC7 正负向通过数。行为形状 B5/B11 只留在 LAB 账备查。本窗口不修。
- AC7-09 和 AC7-08 的四路负向在 LAB 做，不摘现网节点的 RIT。LAB 独立复核引用 `8530c39`，操作人不得自签。
- 生产 AC8 没有在现网先演练一遍。PR #3 给出的是 LAB 下界。现网只在真触发时记生产观察值。目标 ≤15 分钟不是完成承诺。compose `--no-deps --no-build`、env_file 解析、生产启动断言面和 15 分钟时钟都还没在演练里跑过（§5.4）。
- 非法的 `RUNTIME_IDENTITY_MODE` 会静默回到 shadow。所以空 `printenv` 即停，禁止用第二次 `--build` 去补。
- 就绪包 §8.3 的 I5：`ALLOW_ADMIN_ISSUE` 不在生产配置断言里。preflight 用人工计数挡住，不在本窗口改代码。

(a) O-7：路由器层 414 在应用层钩子之前返回，应用层不能写这行审计。G1-OL 对 O-7 的关闭口径是 NOT POSSIBLE。拒绝仍然发生，不构成绕过。本窗口不修。签核不得写成 O-7 已实现。

(b) 全局 enforce：本窗口没有按租户或按 Tool 的局部开关。RUNTIME_IDENTITY_MODE=enforce 对进程内全部路由级 PEP 生效。D2 S1 的局部 enforce 未实现，不在本窗口。接受这一行，就是接受全局收紧：纯 mTLS 且没有 RIT 的心跳和 tools/call，从 shadow 的放行变为 401 RUNTIME_IDENTITY_REQUIRED；mTLS 加错误受众从折叠变为 401。这是这一窗要买的控制。

(c) I2、I3、I4 各一句（不得只留编号）：I2：审计关联不证明会话属于该 token 的 node。同租户同资源下，A 的拒绝行可能记到 B 的 ACTIVE 会话，只影响审计归属，不授权、不放行。I3：PUBLIC_PREFIXES 仍是前缀匹配。当前没有借这条旁路暴露的受保护路由。本窗口不改匹配方式。I4：shadow 下受众拒绝审计吞掉写入异常。审计存储故障时可以没有 DENY 行。本次零 DENY 连同这条盲区一起接受。

(d) R-3…R-10：签署时接受的是 docs/ops/sec-g1-ol-review.md §6 里 R-3 至 R-10 的原文（R-1/R-2 已修复不在残余内）：含 R-4 聚合窗口起点最多错 60 秒、R-6 enforce 下受众拒绝且审计写失败走到 503 的分支没有用例、R-7 同租户同资源的审计会话归属上限、R-8 状态标签早于签核、R-9 测试用限速 API 仍经 runtime-identity/index.ts 进入生产 barrel、R-10 多副本各自限速。

下文是该节 R-3 至 R-10 的原文，签的是这些句子，不是编号：

| ID | 级别 | 内容 | 影响 | 建议 |
|---|---|---|---|---|
| **R-3** | 低 | 条件省略字段可被调用方 `details` 覆盖：`requestUrl`/`requestUrlTruncated`（`req.url` 缺失时）、`denialAggregation`（无聚合时）；`tokenAudience` 在未验签时回退调用方值（`pep.ts:402`） | 现有两个调用点都不传这些键 → 目前不可利用；但契约 §11.7.2「调用方不能覆盖这些字段」表述过宽，未来新调用点可能踩坑 | 无条件写出服务端键（缺失写 `null`），或对 `details` 做键白名单；契约改为「已构造的服务端事实不可覆盖」 |
| **R-4** | 低（可诊断性） | `denialAggregation.windowStart` 取的是**新窗口**起点（`audit-throttle.ts:110-113` 先覆盖再返回），而不是发生抑制的窗口 | 排障时聚合行时间戳与 `suppressedCount` 所属窗口错位最多 60s；测试未断言该字段 | 返回覆盖前的 `windowStartSeconds`，或改名为 `aggregationRowWindowStart` 并新增 `suppressedWindowStart`；补一条断言 |
| **R-5** | 信息 | query 键 `decodeURIComponent` 失败时回退原文（`audit-input.ts:86-96`），`?token%zz=secret` 因此不脱敏；与注释「宁可多脱敏」冲突 | 需客户端自己把凭据放在畸形键名下；实际泄露面很小，但属策略不一致 | 解码失败时也对原文（去分隔符/小写）做敏感判定，失败即脱敏 |
| **R-6** | 低（覆盖缺口） | 新增的「enforce 受众拒绝 + 审计写失败 → 503」分支（`pep.ts:470-474`）无自动化用例；现有 RI-12 用例（`p17-rit-pep.test.mjs:341-362`）用的是**受众匹配**的 gateway token，其 503 来自 handler 的 `gateway.ts:743-760`。另：`RuntimeAudienceDenialAuditInput.expectedTenantId` 被两个调用点传入但入口从未使用（`pep.ts:271` 声明、正文无引用） | 代码语义经审阅正确（与旧路径等价：写失败 → 503），但回归保护缺失；死参数会让人误以为有租户交叉校验 | 补 1 条用例（failingPool + 受众不匹配 token → 503）；删除或实现 `expectedTenantId` |
| **R-7** | 低（审计归属） | L3 关联不校验「会话属于该 token 的 node/主体」：`bindRuntimeSession` 只校验租户/资源/纪元/Grant/状态/租约，`delegatedBy` 仅在请求自报时比对；`market_session` 无 node 绑定字段（继承既有 I2「声明与路由绑定强度」） | 同租户同资源下，A 的拒绝行可能被归属到 B 的 ACTIVE 会话（仅审计归属，不授权、不放行） | 在契约 §11.7.1 明写该上限（「关联字段证明会话与 token 同租户同资源，不证明同一 node」）；或要求 `delegatedBy` 必填后再比对 |
| **R-8** | 信息（治理口径） | ADR-0021 把 L3 标为「**已关闭**」、`post-p1-open-items.md` 把 O-1/O-5/O-6 标为 `FIXED`，均发生在 SEC 复评之前；`sec-g1-b-remediation-review.md` 的开发者增补则写「以 SEC 复评为准」 | 状态标签早于签核，容易被读成「已验收」 | 以本报告为关闭依据；状态建议写 `FIXED (SEC-reviewed 2026-12-01, 附残余 R-x)`；O-2 仍为「未做」 |
| **R-9** | 信息 | 测试专用 API（`resetRuntimeAudienceDenialAuditThrottle` / `runtimeAudienceDenialAuditThrottleSize`）经 `runtime-identity/index.ts` 进入生产 barrel | 生产 handler 可清空限速状态（当前无调用点） | 用 `@internal` 注释隔离或从生产 barrel 移出 |
| **R-10** | 信息 | 多副本各自限速（已记录于契约 §11.7.3）；`1024` 键上限的淘汰策略可被「大量主体」重置他人窗口（需大量合法 token） | 与 R-1 叠加时总上限 = 副本数 × 方法数 × 20 / 窗口 | 与 R-1 一并在卡里评估；契约已如实登记，无需新增 |
