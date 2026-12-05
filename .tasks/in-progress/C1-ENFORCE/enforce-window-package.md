# C1-ENFORCE 开窗执行方案（授权 B）

- 状态：**PREPARED / NOT RUN**
- 日期：2026-12-05（Asia/Shanghai）
- 变更编号：G1B-C1 / 授权 B（`RUNTIME_IDENTITY_MODE=enforce`）
- 方案作者：Grok worker（方案任务；**不是**本窗口的生产操作人）
- 依据：[`docs/ops/c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §1、§2、§3、§4、§5、§6、§8、§9
- 代码事实（本工作区 `pep.ts`）：`runtimeIdentityMode()` 对进程 env 做 `trim` + `toLowerCase`，只接受 `off` / `shadow` / `enforce`；其余值（含空串、拼写错误）回退 `shadow`。回退是误放，不是报错。
- 生产准入：仍为 **NOT ADMITTED**。本文件不构成 Human 签署、SEC 签核或开窗许可。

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
| SEC | 按就绪包 §8 复核后，才允许进入 enforce | 既有结论仍是 CONDITIONAL。本方案不代替 SEC 签核 |
| QA | 独立复核 AC7/AC8 原始记录 | 待指派。操作人不得自任 QA |

双人规则：操作人与见证人必须是两个 worker。一个人不得同时扮演操作人和见证人，也不得自己写见证人记录再当作第二人。`EAAGP_SUDO_PW` 只经密码库注入，不进命令行、证据或聊天。证据里不贴 `.env.prod` 正文、口令、私钥、RIT 原文。

### 1.5 开窗前提（缺一不可，否则不得进入 §3）

1. §9 签署栏已有 Human 姓名、时间，以及「范围仅一行 `RUNTIME_IDENTITY_MODE=enforce`」的书面句子。
2. 见证人已到场，并且与操作人不是同一个 worker。
3. §2 preflight 与 §1.2 基线一致，RIT ready 复核通过。
4. 备份已做成、模式为 `600`、sha 与当场基线一致，`cmp` 通过。
5. 回滚责任人三栏（确认 / 执行 / 见证）已填实名。
6. 四眼真实投票窗口不与本窗口重叠；无待处理审批被拿来当成本窗口的失败。

---

## 2. 窗口前 preflight（当场重跑）

就绪包 §9 的检查在开窗当天重跑，只读，不改状态。结果与下面的 **24h 观测基线** 逐项对照。对照失败就停止，不在窗口里「改基线再继续」。

### 2.1 24h 观测基线（对照用；本方案没有重新查询）

任务单记录的观测（shadow，镜像 `055be0b…` 已在跑）：

| 项 | 基线 |
|---|---|
| 模式 | `RUNTIME_IDENTITY_MODE` 未设置（代码默认 shadow） |
| 24h 审计 | **零 DENY**；**零未解释 mismatch** |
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
- 24h 查询出现 DENY，或出现说不清来源的 `AUDIENCE_MISMATCH` / scope 拒绝。零 DENY、零未解释 mismatch 必须在当场查询里再次成立。
- `docker ps` 里 governance 不止 `deploy-governance-1` 一个（组 C，C1-FR-10）。多副本时各副本 env 必须先被证明一致，否则停止。预期就是这一个容器。
- 备份做不成，或备份 sha 与当场 `.env.prod` 不一致。

### 2.4 RIT ready 复核（节点 / resident / DSH）

就绪包 §8.2 S1。只记录不含 token 的摘要。禁止 `printenv` 或写日志带出 `ERP_MCP_TOKEN`、`QMS_MCP_TOKEN`、`DSH_MCP_GATEWAY_TOKEN` 的值。

| 对象 | 当场要看到的事实 | 不符时 |
|---|---|---|
| 节点 `node.win.1` | `RUNTIME_IDENTITY_ENABLED=true`。`describeRitState` 摘要以 `RIT ready:` 开头，scope 含 `qms.tool.invoke` 与 `mkt.session.read`，`remaining` ≥ 120s。日志不是 `RIT disabled`、`RIT misconfigured`、`RIT unavailable`。近 24h 心跳审计为 PERMIT | 停止。旧包或未启用 RIT 会在 enforce 下把 mTLS 心跳打成 401（C1-FR-04） |
| resident | 同一套开关。supervisor 日志里是 `RIT ready:`，不是 disabled。离线心跳路径会带 RIT（`resident.mjs` 在 enforce 下必须带） | 停止。先升级/打开 RIT，不在本窗口「带病切换」 |
| DSH 子进程 | spawn 走 `ritSpawnEnv`，三个槽位名存在且非空即可，**值不记录**。QMS 仍是唯一有生产用量的 MCP；ERP 保持 disabled | 槽位缺失则停止。不要为了验收去启用 ERP |
| 签发链 | `runtime.identity.issue` 近 24h 有 PERMIT；公钥端点可返回公钥（不记录私钥路径之外的材料） | 停止 |
| 刷新健康 | phase 不是持续 `renewing` 失败，`failures` 没有在涨（C1-FR-02）。退避期间过期 token 在 enforce 下会让心跳 401，shadow 下 mTLS 仍能心跳 | 停止，等节点恢复到 `RIT ready` 再另约窗口 |

长任务超过 RIT 剩余寿命时，`/gateway/mcp/check` 会在**全局门** 401。shadow 下同样如此，不记成 C1 新误拒（C1-FR-01）。窗口前只记录当前 `remaining` 和是否有已知长任务，不在本窗口改 `RIT_TTL_SECONDS`（生产值 1800，上限 3600）。

### 2.5 组 C 的窗口前检查（时钟 / 旧包 / 多副本）

| ID | 检查 | 通过标准 | 执行面 |
|---|---|---|---|
| C1-FR-03 | 节点时钟与 governance 容器 `date -u` 的偏差 | ≤ 60s。纯 Bearer 超差时两种模式都在全局门 401；mTLS+RIT 超差时 enforce 才在路由级 401 | 生产可执行，只读 |
| C1-FR-04 | 节点包与 resident 是否启用 RIT | 全部生产客户端 `RUNTIME_IDENTITY_ENABLED=true`，摘要为 `RIT ready:`。有旧包则先升级，不开窗 | 生产可执行，只读 |
| C1-FR-10 | 副本与 env 是否一致 | governance 容器数 = 1，且就是 `deploy-governance-1`。若发现多副本，逐个 `printenv RUNTIME_IDENTITY_MODE`，有空有值则停止 | 生产可执行，只读 |
| C1-FR-06 | legacy JWT | `printenv RUNTIME_IDENTITY_LEGACY_JWT` 为空或 `deny` | 生产可执行 |
| C1-FR-07 | break-glass | `ALLOW_ADMIN_ISSUE` 未设置 | 生产可执行 |
| C1-FR-08 / 09 | `runtime.resolve` | 节点 scope 没有 `knowledge.retrieve` / `context.resolve`，受众是 `eaagp-gateway`。resolve 保持不可用。不纳入本窗口正向验收，也不在本窗口修 | 书面接受，不发修复 |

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

禁止：`--build`、不带 `--no-deps` 的 up、对其它服务 up、`docker compose build`、改 compose、改源码目录。

### 3.4 printenv 精确值

重建之后、宣布开窗之前做。healthz 200 不能代替这一步：拼错时进程仍是 shadow，healthz 一样是 200，那是误放。

```bash
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE | od -An -tx1
docker inspect -f '{{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1
```

通过标准：`od` 输出是 `65 6e 66 6f 72 63 65 0a`（`enforce` 加换行），没有空格、没有引号、没有大写。镜像仍是 `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`。状态 `running`，`RestartCount=0`。

见证人用自己的会话再读一次 `printenv`，把同一组字节写入见证人记录。操作人的回显不算见证。

不是这 7 个字节：立即 R1。不要在线上改成「差不多」的拼写再重建第二次，除非 Human 明确要求按 R1 回到基线之后另开窗口。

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

现网节点的 RIT 不摘。mTLS 无 RIT、错误受众、不足 scope 用受控测试材料，标 LAB。不要把 `node.win.1` 打成业务中断来完成负向。

| ID | 检查 | 期望 | 执行面 | 结果 |
|---|---|---|---|---|
| C1-AC7-01 | 授权记录 | 本变更单含窗口 ID、范围仅 `RUNTIME_IDENTITY_MODE`、操作人 Grok worker、见证人 Kimi worker、回滚责任人、Human 签署 | 变更单 | NOT RUN |
| C1-AC7-02 | 变更前基线 | §2 的 sha、行数、权限、容器关键 env、镜像 digest、healthz、24h 审计计数，与 §2.1 一致 | 生产只读 | NOT RUN |
| C1-AC7-03 | 镜像含 G1-B/G1-OL | `audience-registry.js` 非空；启动无注册表断言错误；digest 仍是 `055be0b…` | 生产只读 | NOT RUN |
| C1-AC7-04 | env 变更最小 | 只多一行精确的 `RUNTIME_IDENTITY_MODE=enforce`；去掉该行后 sha = 备份；无 `AUTH_DISABLED=true`，无 `ALLOW_ADMIN_ISSUE` | 生产 | NOT RUN |
| C1-AC7-05 | 容器生效 | `running`，`RestartCount=0`；`printenv` 原始值精确 `enforce`；`LEGACY_JWT` 为空或 `deny` | 生产 | NOT RUN |
| C1-AC7-06 | 健康 | `/healthz` 连续 3 次 200，间隔 5s；无启动断言/迁移错误 | 生产 | NOT RUN |
| C1-AC7-07 | 正向 | 节点带 RIT：两个心跳 200；QMS `tools/call` 200；`/gateway/mcp/check` 200；审计 PERMIT | 生产（观察既有流量；不新造业务写入） | NOT RUN |
| C1-AC7-08 | 负向 | mTLS 无 RIT → 401 `RUNTIME_IDENTITY_REQUIRED`；mTLS + 错误受众 → 401 `AUDIENCE_MISMATCH`；mTLS + scope 不足 → 403 `RUNTIME_IDENTITY_SCOPE_DENIED`；human JWT → 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | 负向三路 LAB；human JWT 用测试令牌，不用在职审批人会话 | NOT RUN |
| C1-AC7-09 | mTLS-only | 已登记节点证书、无 RIT 的心跳/工具调用 → 401，不再折叠 | **LAB**（受控证书；记录指纹，不写私钥） | NOT RUN |
| C1-AC7-10 | 审计 | DENY/PERMIT 含 actor 六字段（可用时）、`reason_code`、`requestIdTag`、`shadowFolded=false`；无 token/密钥明文 | 生产抽查窗口内新行 | NOT RUN |
| C1-AC7-11 | 四眼不受影响 | human SSO 只读 `GET /api/v1/approvals` 与 Listing/Grant 读页 → 200，响应里没有 `RUNTIME_IDENTITY_REQUIRED`。无审批、投票、nonce 写入 | 生产只读 | NOT RUN |
| C1-AC7-12 | 无副作用 | `MARKET_*` / `KNOWLEDGE_RELEVANCE_*` / `AUTH_DISABLED` 未变；`tenant_config` 仍为 1；`schema_migrations` 仍为 70，v64 仍为 1；镜像 digest 未变 | 生产只读 | NOT RUN |

AC7 PASS 的条件：01–12 全部满足，且没有说不清的 401/403/5xx 增长。已知的 resolve 缺口（没有 `knowledge.retrieve` / `context.resolve`，受众仍是 gateway）保持不可用，记为书面接受，不算 AC7 失败，也不算 AC7 正向通过。

---

## 5. AC8 回滚（R1）

非生产演练已经在 PR #3 完成（LAB，隔离 Postgres，生产未碰）。那次演练不代替生产回滚。生产上只有真的触发 §5.3 时才执行本节，并记时间线。目标：自 Human/值班 Ops 确认触发起 **≤15 分钟** 回到 shadow，healthz 连续 3 次 200，`printenv` 为空。

### 5.1 R1 步骤

首选是逐字节恢复备份，不是把值改成 `shadow` 或 `off`。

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
| 1 | `.env.prod` sha | 等于开窗前基线；`cmp` 与备份一致；行数回到 46 |
| 2 | 权限 | `600` `cocomao:cocomao` |
| 3 | 容器 | `running`，`RestartCount=0`，镜像仍是 `055be0b…` |
| 4 | 容器 env | `printenv RUNTIME_IDENTITY_MODE` 为空（代码默认 shadow）。不是字符串 `shadow`，除非 Human 另纸批准 R2 |
| 5 | healthz | 连续 3 次 200 |
| 6 | mTLS 无 RIT 心跳 | 200（shadow 折叠恢复）。这一条用与 AC7-09 相同的 LAB 探针，不摘现网节点 RIT |
| 7 | 带 RIT 的心跳 / QMS | 200；审计 PERMIT |
| 8 | 错误受众 | 仍 401（全局门与 mode 无关）；mTLS 路径上的受众拒绝审计 `shadowFolded=true` |
| 9 | 无凭据 | 仍 401 `unauthorized` |
| 10 | 四眼 | 只读 `GET /api/v1/approvals` 200；无新的 `RUNTIME_IDENTITY_REQUIRED` |
| 11 | 数据 | 不删审批、审计、Grant、Session；`tenant_config` 仍为 1；迁移仍为 70 |
| 12 | 耗时 | 触发确认、R1 开始、healthz 恢复、结束后 5 分钟错误率。目标 ≤15 分钟 |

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

---

## 6. 测试矩阵执行表

环境顺序：先在开窗前的 shadow 基线上把能在生产做的项记一笔对照，enforce 后再复跑。到不了路由 PEP 的全局门拒绝（无凭据、坏签名、纯 Bearer 受众错误）两种模式相同。C1 的差异在 mTLS 流量，以及已经通过全局门、但在路由级 scope/会话失败的纯 Bearer。

列「结果」今天全部是 **NOT RUN**。

### 组 A 正向（必须放行）

| ID | 请求 | enforce 期望 | 执行面 | 结果 |
|---|---|---|---|---|
| A1 | 节点 RIT（aud=gateway，scope 含 `qms.tool.invoke`）→ `POST /api/v1/nodes/node.win.1/heartbeat` | 200，审计 PERMIT | 生产。观察既有心跳 | NOT RUN |
| A2 | 同上 → `POST /api/v1/runtime-instances/<id>/heartbeat` | 200，PERMIT | 生产。实例归属一致 | NOT RUN |
| A3 | 节点 RIT → QMS `tools/call` | 200，PERMIT | 生产。当前唯一 MCP 用量；不新造业务副作用 | NOT RUN |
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
| `printenv` 不是精确 `enforce` | R1（误放优先于「服务看起来是好的」） |
| `.env.prod` sha 的变化不是且不仅是追加 `RUNTIME_IDENTITY_MODE=enforce` 这一行；或权限/属主离开 `600` `cocomao:cocomao` | 还没重建就盖回备份并停止；已经重建则 R1 |
| 镜像 digest 变化 | R1，并停止。本窗口没有换镜像的授权。镜像回滚（就绪包 R4）不在本方案里执行 |

开窗前的 §2 停止点不叫回滚：还没有变更，盖回备份（若已复制）后结束窗口。

### 7.2 证据（窗口当天由见证人落盘；本方案不创建）

建议目录：`/opt/eaagp/evidence/c1-enforce-<UTC>/`。目录权限不得让 `.env.prod` 备份变成可被其他人读取。备份本身留在 `/opt/eaagp/deploy/.env.prod.bak-c1-enforce-<UTC>`，模式 `600`。

见证人记录至少包括：

- 窗口 ID、开始/结束时间、操作人、见证人、Human 签署引用。
- preflight 全表：sha、行数、末字节、权限、关键 env 是否设置（不打印值）、镜像 digest、`G1B_CODE`、healthz、迁移 70、v64=1、`tenant_config=1`、24h 审计聚合。
- RIT 摘要原文（`RIT ready:` 那一行）、时钟偏差秒数、governance 容器个数。
- 备份路径、备份 sha、`BYTE_IDENTICAL=true`。
- 追加后的键计数、行数、去掉该行后的 sha。不贴 diff 正文。
- `printenv` 的 `od` 字节，操作人与见证人各一份。
- healthz 每次的 code，以及 `HEALTHZ_OK=3`。
- AC7 十二行的原始状态码、错误码、审计主键或计数。LAB 项标明 LAB。
- 若发生 R1：触发时间、确认人、恢复后的 sha、`printenv` 为空、healthz 恢复时间、总耗时。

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
- 未请 Human 签署。§9 为空。没有 SEC 新签核。
- 未把本方案当作生产准入。准入维持 **NOT ADMITTED**。

---

## 9. 签署栏（空白；填写后才允许 §3）

| 栏 | 内容 |
|---|---|
| Human 姓名 | |
| 签署时间（UTC） | |
| 范围确认 | 我确认本窗口只追加一行 `RUNTIME_IDENTITY_MODE=enforce`，权限保持方案 A（`600` `cocomao:cocomao`），不改其它配置、不换镜像、不动数据库。 |
| 回滚确认人 | |
| 操作人（Grok worker，任务/会话标识） | |
| 见证人（Kimi worker，任务/会话标识） | |
| SEC 是否接受进入本窗口 | 未签。既有结论 CONDITIONAL，不能从本文件推断为已签 |
| QA 复核人 | |

未填完上一表之前，§3 的命令保持 NOT RUN。
