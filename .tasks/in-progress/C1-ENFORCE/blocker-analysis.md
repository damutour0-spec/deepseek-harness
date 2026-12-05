# C1-ENFORCE preflight 四阻塞点归因

- 角色：只读归因（Grok）。生产未改。
- 主机：EAAGP `10.0.6.185`，容器 `deploy-governance-1`。
- 核对时刻：`2026-12-05T07:06:07Z`（库内 `now()`）。keys 与 healthz 紧随其后。
- 对照：操作人 `2026-12-05T06:50:49Z` 的 preflight（`DEPLOY_RESULT=STOP`）与方案 `6c5e6d2` 的 §2.4 / §2.5。本文件不代替见证人，也不改方案原文。
- 当场不变：镜像 `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`；`RUNTIME_IDENTITY_MODE` 未设置（代码默认 shadow）；`AUTH_DISABLED=false`；`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 与 `RUNTIME_IDENTITY_LEGACY_JWT` 均未设置；healthz `200`。近 24 小时 `runtime_audit_event` 的 DENY 为 0。

判定只用两类：**真实风险须处置**，或 **测量/格式问题**。清障只写不越权、且能让方案现有闸门变真的做法。需要改方案条文或改生产数据的，标成 Human 决策，不在本窗口里口头放行。

## 结论

| # | 停止点 | 判定 | 清障方向 |
|---|---|---|---|
| 1 | 最近一条 `runtime.identity.issue` 的 `exp` 已过 | **真实离线，不是 C1-FR-02 刷新停滞** | 由现有节点进程自己重新签发。健康时段间隔已是 1741 秒 |
| 2 | `PENDING=1`、`ACTIVATION_PENDING=24` | **测量口径**。不构成仍可投票的四眼窗口 | 过期 PENDING 按读投影计 0；24 条业务对象都已终态。要让现有 SQL 变 0，须 Human 先改闸门或另授权写库 |
| 3 | 两个 enrolled 节点都没有 `RIT ready:` | **采集路径不符，外加节点离线** | 摘要只在节点本机、且只在状态变化时打一行。`node-ui-verify-01` 没有客户端 |
| 4 | `GET /api/v1/runtime/identity/keys` 无凭据 401 | **测量方法** | 全局门拒绝匿名请求。用节点 mTLS、gateway 受众 RIT，或已有 human 会话再读 |

同一次 preflight 还有一条不在这四点里、仍然开着：节点本机与容器的时钟差没有读到（C1-FR-03）。治理主机对容器是 0 秒，不能代替节点。

---

## 1. 签发过期

### 判定

真实情况是 `node.win.1` 已经不在心跳，所以最新令牌过期。不是「进程还在、刷新卡住」（C1-FR-02）。

最近 5 条 `runtime.identity.issue` / `PERMIT`（未取 token、未取 jti）：

| occurred_at (UTC) | 节点 | scope | audience | exp (UTC) | 签发 TTL |
|---|---|---|---|---|---|
| 2026-12-05 05:49:51 | node.win.1 | `qms.tool.invoke`, `mkt.session.read` | eaagp-gateway | 2026-12-05 06:19:51 | 1800s |
| 2026-12-05 04:49:47 | node.win.1 | 同上 | eaagp-gateway | 2026-12-05 05:19:47 | 1800s |
| 2026-12-05 04:04:20 | node.win.1 | 同上 | eaagp-gateway | 2026-12-05 04:34:20 | 1799s |
| 2026-12-05 03:09:40 | node.win.1 | 同上 | eaagp-gateway | 2026-12-05 03:39:40 | 1799s |
| 2026-12-04 23:49:39 | node.win.1 | 同上 | eaagp-gateway | 2026-12-05 00:19:39 | 1799s |

07:06Z 时最新 `exp` 剩余约 **-2776 秒**。操作人 06:50Z 读到的是约 **-1936 秒**，同一行，只是又过了一段时间。scope 含 `qms.tool.invoke`，这一半是通过的；第三列 `exp > now()` 为假，所以 §2.4 停止是对的。

刷新没有在「还活着」的时段停滞：

- 节点代码：`pulse()` 只在剩余寿命 ≤ `RIT_REFRESH_BEFORE_SECONDS`（默认 60）时才重新签发。TTL 1800 时，理论间隔约 **1740 秒**，连续 24 小时约 **49.7 次 / 节点**。
- 实测：`2026-12-04 01:51:24Z` 到 `12:58:46Z` 连续 22 次间隔都是 **1741 秒**，TTL 1799 或 1800。这就是 1800−60 的刷新窗，不是退避。
- 这段时间心跳约 **360 次/小时**（10 秒一次）。签发与心跳绑在一起。
- 历史签发只有 `node.win.1`（累计 335 条，自 `2026-11-27`）。`node-ui-verify-01` 从未签发。
- 近 24 小时签发 PERMIT **26**，与操作人 06:50Z 的 26 相同；签发 DENY 为 0。26 低于约 48，是因为节点从 `2026-12-04T13:00Z` 起不再连续在线（13:00 只剩约 2 分钟心跳，之后是数分钟的短启动）。容器自 `2026-12-04T04:02:03Z` 起来的小时桶合计约 31 条，对得上任务单里的「24h 32 次」。那是在线时长不够，不是每节点每 30 分钟少签了一半。

心跳没有在过期之后继续：

| 窗口 | node heartbeat PERMIT | instance heartbeat PERMIT | 签发 PERMIT |
|---|---|---|---|
| 近 1 小时（至 07:06Z） | **0** | **0** | **0** |
| 近 24 小时 | 2554 | 2554 | 26 |
| 最后一条 | 2026-12-05 05:09:48Z | 2026-12-05 05:09:48Z | 2026-12-05 05:49:51Z |

操作人 06:50Z 的 24 小时心跳合计 5298，比 07:06Z 的 5108 多出约 16 分钟的健康心跳，口径一致。任务单里的 8694 对得上「大约一整天、10 秒一次」的健康窗口，不是这次停止时的近 1 小时。

`node.last_seen` 停在 `2026-12-05 05:09:48Z`，比最新签发早约 40 分钟。05:49 那一次签发之后没有心跳。到 06:19 令牌到期，之后也没有新签发。shadow 下心跳不依赖 RIT 仍能 PERMIT；现在连心跳都没有，所以不是「刷新失败但 mTLS 心跳还在」。C1-FR-02 要等节点回到连续心跳之后再看 `phase` / `failures`。当前没有可看的节点日志（见第 3 点），审计侧没有签发 DENY，也没有「心跳还在、签发中断超过一个 TTL」的小时。

### 如何让 preflight 通过

在**已经跑着 `node.win.1` 的那台机器**上把现有 resident 拉起来（操作机和治理机都没有这个进程）。不要用 admin JWT 代签，不要打开 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`。节点用自己的已登记证书去 `POST /api/v1/runtime/identity/token` 即可。

然后再跑 §2.4 那条 SQL：最新一行 scope 仍含 `qms.tool.invoke`，`exp > now()`，并且剩余 ≥ 120 秒。稳妥的证据是重新出现约 1741 秒的间隔，同时心跳回到约 360 次/小时。节点还停着的时候，这条闸门应当继续失败。

---

## 2. 待处理审批

### 判定

**测量口径。** 方案 §2.5 数的是原始列：`status='PENDING'` 与 `activation_state='ACTIVATION_PENDING'`。这两个数确实是 1 和 24。它们不是一个还能投完的四眼窗口，也不让 Listing/Grant 处于发布或生效。

全表：`PUBLISHED` Listing = 0，`ACTIVE` Grant = 0。Listing 为 UNLISTED 16、IN_REVIEW 1。Grant 为 REVOKED 19。

`GET` 读投影 `projectedStatus`：`PENDING` 且 `expires_at <= now()` 显示为 `EXPIRED`，不写库。写路径（决策）会惰性把该行收成 `EXPIRED` 并返回 409 `APPROVAL_EXPIRED`。所以这 1 条不能再补第二票。

#### PENDING = 1

| 字段 | 值 |
|---|---|
| id | `apr.mx41brqz.6d4616746a5343db` |
| kind | `market-listing-review` / `LISTING` |
| 对象 | `lst_0a10a613a61b4420`，Listing 状态 **IN_REVIEW** |
| status / activation | `PENDING` / `N/A` |
| tenant | tenant-a |
| 申请人 | `00002018` |
| created_at | 2026-12-01 01:45:20Z |
| expires_at | 2026-12-02 01:45:20Z（核对时已过期约 3 天） |
| 票数 | required 2，received 1。唯一决策：`00001509` APPROVE（API，2026-12-01 01:45:20Z） |

申请人与已投票人不是同一人。第二票不存在。登记册 `docs/ops/p1-retained-test-assets-registry.md` **没有**这条，也没有这个 Listing。它是过期 TTL 仍留在 `PENDING` 的历史行，和任务单里举的 `apr.mx41brqz…` 是同一条。按读投影它已经是 EXPIRED。按方案的原始 `count(*)` 它仍是 1。

#### ACTIVATION_PENDING = 24

24 条全部已经是 `APPROVED`，tenant 都是 tenant-a，`expires_at` 都已过去。业务对象全部终态：Listing 均为 UNLISTED，Grant 均为 REVOKED。激活子状态停在 `ACTIVATION_PENDING`，是因为审批通过后要等 MKT 回执才离开这个子状态；随后测试清场走的是 unlist/revoke，没有把审批行改掉。这不是待投的第二票。

其中 5 条已在登记册：

| id | kind | 对象终态 | 登记 |
|---|---|---|---|
| `apr.mwyrevdp.0cf1d83eba2f42d4` | listing | UNLISTED `TEST_FIXTURE_APPROVAL` | §4，C 用例 |
| `apr.mwyrfxr3.679f4f4d71614c6e` | grant | REVOKED `TEST_FIXTURE_APPROVAL` | §4 |
| `apr.mwyrkaas.8fab9929b5e34a20` | grant | REVOKED，负向收窄 | §4 |
| `apr.mx5ixx4b.48a8f17292e649b6` | listing | UNLISTED `TEST_FIXTURE_FOUR_EYE_20261201` | §8，2/2 |
| `apr.mx5jmjan.3504407abfb94405` | grant | REVOKED `TEST_FIXTURE_SCOPE` | §8，2/2 |

其余 19 条是同一类清场残留，登记册还没有逐条写上。申请人：Listing 为 `00002018`，Grant 除 `apr.mwz1d9y2` 为 `00002018` 外均为 `00001509`。required 多为历史值 1（代码保留已写入的 1，不追溯改成 2）；只有 §8 那两条是 2/2。

| id | kind | created_at (UTC) | 对象 | 终态原因 |
|---|---|---|---|---|
| `apr.mwz1cs5c.74fd58401e4949f2` | listing | 2026-11-27 13:47:16 | `lst_0293f6e616df41d4` | `TEST_FIXTURE_C1_A3_CLEANUP` |
| `apr.mwz1d9y2.fe37c499659947fa` | grant | 2026-11-27 13:47:40 | `agr.mwz1d9wy0005ab324301` | 同上 |
| `apr.mwz5hrrq.db27fff2bdf74b56` | listing | 2026-11-27 15:43:08 | `lst_8bf510a41e064078` | `TEST_FIXTURE_P1_3C_CLEANUP` |
| `apr.mwz5hrxo.8bbd6d55a47e47f3` | grant | 2026-11-27 15:43:08 | `agr.mwz5hrwo2614e3c9456f` | 同上 |
| `apr.mwz5icqn.fce23055023d400f` | listing | 2026-11-27 15:43:35 | `lst_66f684960e8d4d61` | 同上 |
| `apr.mwz5icum.c04360c85eb747b0` | grant | 2026-11-27 15:43:35 | `agr.mwz5ictv2d8f7deb2883` | 同上 |
| `apr.mx2lujo2.776c7cd1bec04d59` | listing | 2026-11-30 01:44:16 | `lst_8cd48c99c72c4303` | 同上 |
| `apr.mx2lujul.2fe9b0113c3049eb` | grant | 2026-11-30 01:44:16 | `agr.mx2lujt8159158286a54` | 同上 |
| `apr.mx2s7n9r.72af12dff47a4aed` | listing | 2026-11-30 04:42:25 | `lst_03597950bd7c46c7` | 同上 |
| `apr.mx2s7nf2.0ad7405529bf448b` | grant | 2026-11-30 04:42:25 | `agr.mx2s7ndvff25e7accbf3` | 同上 |
| `apr.mx2td3fh.6bcaff2e03a7470e` | listing | 2026-11-30 05:14:39 | `lst_8860e06110d74206` | `TEST_FIXTURE_P1_C1_CLEANUP` |
| `apr.mx2tdj1b.2f9e74e26b874540` | listing | 2026-11-30 05:14:59 | `lst_a3ca54dfd20a469e` | 同上 |
| `apr.mx2tdj6l.761670d9f5b04f5c` | grant | 2026-11-30 05:14:59 | `agr.mx2tdj5i205cb8b3a9fc` | 同上 |
| `apr.mx2thq2k.49f1a70eadbd4dc9` | listing | 2026-11-30 05:18:15 | `lst_e91e496323064670` | `TEST_FIXTURE_P1_3C_CLEANUP` |
| `apr.mx2thq8k.2ffbc52a216d4b0c` | grant | 2026-11-30 05:18:15 | `agr.mx2thq7hde6c28ac11c9` | 同上 |
| `apr.mx2uzbuc.df604c79728246c3` | listing | 2026-11-30 05:59:56 | `lst_1f5d1a95650d46e8` | `TEST_FIXTURE_P1_HTTP_RESOLVE_CLEANUP` |
| `apr.mx2uzc3p.5f42b1ad2e7c44eb` | grant | 2026-11-30 05:59:56 | `agr.mx2uzc2p24d763542e65` | 同上 |
| `apr.mx2v4n2j.f18d32c1bc804a2f` | listing | 2026-11-30 06:04:04 | `lst_82d574eda5bd44d9` | 同上 |
| `apr.mx2v4nbt.f4ab0018f5954a90` | grant | 2026-11-30 06:04:04 | `agr.mx2v4naq3e0e4bce9a32` | 同上 |

四眼隔离：C1 的路由 PEP 不经过审批表。这 25 行里没有「同一人两票」，也没有一张还能投完的未过期 PENDING。`ACTIVATION_PENDING` 表示审批已经结束、激活子状态还停着，不能把它读成待决的四眼。书面登记**可以**作为下一版闸门的依据。它**不能**让现在的两条 `count(*)` 变成 0。方案 §1.5 写明有待处理审批就停止，不在窗口里再解释。所以登记之后还要 Human 改闸门条文，才能在不写库的前提下开窗。

### 如何让 preflight 通过

不在本窗口改审批行，不补票，不删审计。

下一版 §2.5（Human 先改方案，再开窗）建议改成与读投影一致：

- `PENDING` 只计 `status='PENDING' AND expires_at > now()`。按 07:06Z 的数据，这个数是 **0**。
- `ACTIVATION_PENDING` 只计业务对象还不是 UNLISTED / REVOKED 的行。按 07:06Z 的数据，这个数是 **0**。
- 把上面 19 条清场行和 `apr.mx41brqz…` / `lst_0a10a613a61b4420` 补进保留资产登记（保留到 2026-12-31，不参与准入）。`IN_REVIEW` 的 Listing 没有发布路径被这条过期审批重新打开。

若 Human 坚持原始 `count(*)` 必须为 0，那是另一次授权的写库（走应用自己的过期/收口，而不是手改状态），不属于这次只读清障。

---

## 3. RIT ready 摘要

### 判定

**采集路径与方案预期不符，同时 `node.win.1` 当前确实不在线。** 不是两台节点的 RIT 都刷新失败。

`describeRitState` 的就绪行是：

```text
RIT ready: scope=<逗号分隔> expires=<ISO> remaining=<秒>s
```

两处写法：

- supervisor：`<ISO> [resident] RIT ready: ...`，落在节点上的 `node-agent-resident-supervisor.log`（默认目录是 resident 旁的 `.runtime`；运行手册还写过 `C:\eaagp\node-agent\.runtime\` 与 `C:\eaagp\runtime\`）。
- node-agent：`[node-agent] RIT ready: ...`，打到 stdout。`logRitState` 用 `phase|hasValidToken` 去重，**只有进入 ready 时打一行**，之后每 1741 秒的成功续期不再打。

因此：

- 治理容器近 48 小时日志里 `RIT ready` 出现 **0** 次。这行本来就不会出现在 `deploy-governance-1`。
- 操作机没有 `C:\eaagp`，读不到节点日志。操作人记录的「客户端数 = 0」是没读到文件，不是读到了 `RIT unavailable`。
- 尾部 grep 即使上了节点，也会漏掉几小时前那条唯一的 ready 行。应用审计里的 1741 秒签发间隔代替「当前仍 ready」。
- `node-ui-verify-01`（显示名是 UI 验证节点）`2026-11-19` 登记，`enrollment_status=enrolled`，`last_seen` 为空，`capabilities=[]`，从未签发。它没有 resident，不可能有 `RIT ready:`。方案要求「每一个 enrolled id 都有摘要」，所以这一行会永远卡住普查。文档里它是知识检索的无策略负例，不是生产 runtime。
- `node.win.1` 的 capabilities 为 `knowledge.reference.v1` 与 `ontology.artifact.v1`，`last_seen` 停在 05:09:48Z。进程不在时，本机日志里也不该有一条 `remaining ≥ 120` 的当前摘要。第 1 点的过期是同一事实。

实例两行与操作人一致：`dsh.win.1` 属于 `node.win.1`，`dsh-ui-verify-01` 属于 `node-ui-verify-01`。后者没有心跳可跟。

### 如何让 preflight 通过

1. 到 `node.win.1` 所在机器读 supervisor 日志和 agent stdout，只抄 `describeRitState` 那一行（phase、scope、expires、remaining、failures）。不要抄 token，不要 `printenv` 三个 MCP 槽。进程已停就先按第 1 点拉起，再抄新的 `RIT ready:`，`remaining ≥ 120`，scope 含 `qms.tool.invoke`。
2. 不要把 `node-ui-verify-01` 算进「必须有 resident 的生产客户端」。Human 选择写进方案的豁免名单（保留 enrolled，因为它仍是负例节点），或另授权取消登记。取消登记是生产写入，本文件不做。
3. 在节点本机读 `date -u +%s`，减容器的 `date -u +%s`，把秒数写入 §2.6。绝对值 ≤ 60 才算 C1-FR-03。这次没有读到节点时钟。

---

## 4. keys 401

### 判定

**测量方法。** 无凭据 401 是全局门的设计，不是密钥环为空。

当场复读：`GET http://127.0.0.1:8080/api/v1/runtime/identity/keys` 无 `Authorization`、无客户端证书，HTTP **401**，正文 `{"error":"unauthorized"}`。没有 `keys`，也没有 kid。与操作人 06:53Z 的结果相同。healthz 仍是 200。

代码：

- `PUBLIC_PREFIXES` 只有 `/healthz`、`/admin`、`/auth/wecom/login`、`/auth/wecom/callback`。keys 不在其中。匿名请求走到 human 分支，`verifyToken` 失败即 401 `unauthorized`（就绪包 B0-1）。这发生在路由函数之前。
- 路由 `GET` 本身不再查角色。注释写明认证由全局 `onRequest` 保证，响应是公钥 JWKS，`cache-control: no-store`。
- `RUNTIME_AUDIENCE_REGISTRY` **没有**登记 `GET /api/v1/runtime/identity/keys`。未登记端点的纯 Bearer RIT 使用默认受众 `eaagp-gateway`。resolve 受众打这个 URL 会在全局门 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`。
- 能合法读到 200 的凭据，由全局门的顺序决定：
  1. 已 enrolled 节点的 mTLS 客户端证书（指纹映射到 `node` 行）。这是节点签发 RIT 已经在用的身份，keys 与签发走同一道门。
  2. `aud=eaagp-gateway` 的有效 RIT（节点默认受众就是这个）。
  3. 已有的 human 会话：`Authorization: Bearer` 或 cookie `mfg_token`，用户 `status=active`。路由不要求 admin。
- `AUTH_DISABLED` 在生产是 `false`。不要为了读公钥把它改成 `true`，也不要开 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`。

因此这次 401 只证明「匿名被拒绝」。它没有检查密钥环。方案通过标准是 200、`keys.length ≥ 1`、每把有 `kty` 和 `kid`、没有私钥字段 `d`。只记录把数和 kid。

### 如何让 preflight 通过

在持有 `node.win.1` 证书的那台机器上，用现有 mTLS 再 `GET` 一次；或带上该节点当前的 gateway 受众 RIT；或用一把已经存在的 human 控制台会话。期望 200。把数和 kid 写入 §2.6，不记录 PEM，不记录字段 `d`。节点还没拉起来时，用已有 human 会话即可先证明密钥环，不必为此签发新 RIT。匿名 401 保持为负向对照，不要当成密钥失败。

---

## Human 决策

1. **下一窗口的开始条件。** `node.win.1` 需先回到连续心跳，并出现一条未过期、剩余 ≥ 120 秒、scope 含 `qms.tool.invoke` 的签发。节点停着时开 enforce，不会新造一场心跳中断（心跳已经停了），但过不了 §2.4，也看不到 C1-FR-02 的 `phase`/`failures`。
2. **`node-ui-verify-01`。** 保留 enrolled 并写入普查豁免，或另授权取消登记。建议保留：它是既有负例节点，没有 runtime 客户端。豁免要写进方案，不能只在窗口聊天里说明。
3. **审批闸门。** 书面登记这 19 条清场行和过期的 `apr.mx41brqz…` 之后，Human 修改 §1.5 / §2.5，使计数与读投影和终态对象一致。登记本身不把 SQL 变成 0。若坚持原始计数为 0，需要另一次写授权，本调查不执行。
4. **keys 由谁读。** 节点证书持有者，或一把已有 human 会话。不要新开 break-glass。
5. **C1-FR-03。** 仍须在节点本机读时钟。治理主机与容器相差 0 秒不算通过。
