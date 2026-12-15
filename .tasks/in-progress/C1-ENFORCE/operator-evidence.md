# C1-ENFORCE 操作人证据（授权 B）

- 角色：操作人 Grok worker。会话 `orca_session_id:794d34ee-d7e0-4ef4-b7f8-db47818c7288`，任务 `task_6599f2aac777`。
- 方案：`.tasks/in-progress/C1-ENFORCE/enforce-window-package.md`，PR #24，提交 `6c5e6d2`。本记录不代替见证人结论。
- 执行口令：本任务写明 Human 已签核授权 B。方案文件 §9 的签署表在 `6c5e6d2` 仍是空白。现场 §2 闸门未过，因此没有进入 §3。
- **DEPLOY_RESULT=STOP**
- 回滚：未触发。没有备份，没有追加，没有重建。结束后 `.env.prod` 仍是开窗前的 sha。

## 时间线（UTC）

| 时刻 | 动作 |
|---|---|
| 2026-12-05T06:50:42Z | 只读 preflight 开始。主机 EAAGP `10.0.6.185`，目录 `/opt/eaagp/deploy` |
| 2026-12-05T06:50:49Z | 第一轮结束。sha、镜像、健康、迁移通过；最近签发 `exp` 已过；审批计数不是 0 |
| 2026-12-05T06:52:04Z | 补读节点、签发、审批分类。仍是只读 |
| 2026-12-05T06:53:55Z | 无凭据请求 keys，得到 401。客户端普查在本机没有节点目录 |
| 2026-12-05T06:55:07Z | 收尾复核：sha 未变，`RUNTIME_IDENTITY_MODE` 计数仍是 0，`printenv` 仍为空，healthz 200，镜像未变，没有本窗口备份文件 |
| — | 未执行 §3.1 备份、§3.2 追加、§3.3 重建、§3.4 开窗后 printenv、§3.5 连续健康、AC7 |

本机 `C:\eaagp` 不存在，节点进程不在这台操作机上。节点时钟没有读到。

## Preflight

### 通过的项

| 项 | 当场值 |
|---|---|
| `.env.prod` sha256 | `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d` |
| 行数 / 大小 / 权限 | 46 行，2885 B，`600` `cocomao:cocomao` |
| 末字节 | `10` |
| `^RUNTIME_IDENTITY_MODE=` | 0 |
| `^RUNTIME_IDENTITY_LEGACY_JWT=` | 0 |
| `^RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=` | 0 |
| `^AUTH_DISABLED=` | 1，值为 `false` |
| `^MARKET_` / `^KNOWLEDGE_RELEVANCE_` | 0 / 0 |
| 相对 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`（`/home/cocomao/.ap0-rotation/env.prod.before`，46 行，2869 B，`600`） | 键名集合相同。值不同的键只有 `POSTGRES_PASSWORD`。没有打印该值 |
| 容器 | 只有 `deploy-governance-1`。`running`，创建于 `2026-12-04T04:02:03.791635885Z`，id `2b4748e4ef57…` |
| 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46` |
| `G1B_CODE` | `yes`。`/app/dist/runtime-identity/audience-registry.js` 15799 B |
| 近 10 分钟注册表断言错误 | 0。近 10 分钟没有 migrate 日志 |
| healthz | `200` |
| 迁移 / v64 / `tenant_config` | 70 / 1 / 1 |
| 24h 审计 | `HEARTBEAT_ACCEPTED|PERMIT|5298`，`RUNTIME_IDENTITY_ISSUED|PERMIT|26`。DENY、MISMATCH、DENIED 计数为 0 |
| 治理主机与容器时钟 | 两边 epoch `1796453446`，随后复读仍相同。偏移 0 秒 |
| 开窗前容器 env | `RUNTIME_IDENTITY_MODE` 未设置，`RUNTIME_IDENTITY_LEGACY_JWT` 未设置，`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未设置，`AUTH_DISABLED=false` |

### 停止项

1. **最近一条签发没有落在 TTL 内。** `runtime.identity.issue` / `PERMIT` 最新一行是 `2026-12-05 05:49:51.163+00`，身份 `runtime:node:node.win.1`，scope 为 `qms.tool.invoke` 与 `mkt.session.read`。`exp=1796451591`，读数时 `now=1796453527`，第三列是 `f`。剩余寿命约 **-1936 秒**，不满足 ≥ 120 秒。近 7 天 266 条签发都是这个节点，没有更新的一行。
2. **四眼计数不是 0。** `status='PENDING'` 为 1。`activation_state='ACTIVATION_PENDING'` 为 24。唯一 PENDING 行是 `apr.mx41brqz.6d4616746a5343db`，类型 `market-listing-review` / `LISTING`，创建 `2026-12-01 01:45:20.696+00`，`expires_at=2026-12-02 01:45:20.696+00`，`activation_state=N/A`。24 条 ACTIVATION_PENDING 全部已是 `APPROVED`：`market-listing-review`/`LISTING` 12 条，`market-agent-grant`/`USAGE_GRANT` 12 条，创建时间从 `2026-11-27` 到 `2026-12-02`。方案要求这两个计数都是 0 才继续。没有改这些行。
3. **客户端普查不完整，现网节点不是 RIT ready。** enrolled 节点两行：`node.win.1` 的 `last_seen=2026-12-05 05:09:48.907491+00`；`node-ui-verify-01` 的 `last_seen` 为空。近 6 小时心跳最后一条也是 `05:09:48Z`（节点心跳与实例心跳各 26 条）。`node-ui-verify-01` 近 7 天没有签发。实例两行：`dsh.win.1|node.win.1`，`dsh-ui-verify-01|node-ui-verify-01`。操作机没有 `C:\eaagp`，读不到 `RIT ready:` 日志，也没有 resident / DSH 子进程摘要。旧包数不能写成 0。
4. **keys 没有返回公钥。** `GET http://127.0.0.1:8080/api/v1/runtime/identity/keys` 无凭据，HTTP 401，错误码 `unauthorized`。没有 `keys` 数组，没有 kid。这只说明这次无凭据请求被拒，不能据此说密钥环是空的。通过标准要求 200 且至少一把公钥、无字段 `d`。这一条没有达到。
5. **节点 NTP 未测。** 治理主机相对容器是 0 秒。操作机相对容器大约 2 秒（`1796453522` 对 `1796453524`）。方案要求的是节点本机与容器的差。`node.win.1` 的时钟没有读到，C1-FR-03 不算通过。

## §2.6

| # | 当场 | 结果 |
|---|---|---|
| 1 | sha=`35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`，46 行，`600 cocomao:cocomao`，2885 B。相对 `044eb636…` 只变了 `POSTGRES_PASSWORD`。四条禁止项：MODE 0、LEGACY 0、ALLOW_ADMIN_ISSUE 0、`AUTH_DISABLED=true` 0 | 这项通过。不能单独开窗 |
| 2 | 备份未做。回滚锚文件不存在。`ls .env.prod.bak-c1-enforce-*` 为 NONE | 未进入备份。R1 未执行 |
| 3 | enrolled=2（`node.win.1`、`node-ui-verify-01`）。能确认 RIT ready 的客户端数=0。旧包数=未知 | STOP |
| 4 | scope 含 `qms.tool.invoke`。`exp_gt_now=f`。keys=401 `unauthorized`，无 kid | STOP |
| 5 | pending=1，activation_pending=24 | STOP |
| 6 | running governance 容器数=1，就是 `deploy-governance-1`。`G1B_CODE=yes`。节点 offset_s=未测。主机对容器 offset_s=0 | 单容器与代码通过。NTP 不算通过 |
| 7 | 任务口令写明 Human 已签核授权 B。方案 §9 表仍空白。QA 不是本操作人，本栏不代签 | 见证人与 QA 另计 |

## 备份、printenv、重建

- 备份 sha：无。按 §2.3，停止发生在备份之前。
- 追加：未做。结束后 `^RUNTIME_IDENTITY_MODE=` 仍是 0。
- 重建：未做。镜像仍是 `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`。
- 开窗前 `printenv RUNTIME_IDENTITY_MODE`：空（命令回显 `<unset>`）。没有 od 字节，因为没有进入 enforce。
- 收尾 `2026-12-05T06:55:07Z`：sha 仍是 `35f68ed1…`，`printenv` 仍为空，healthz `200`。

## AC7

生产窗口没有打开。下表全部 **NOT RUN**。没有写成 12/12。

| ID | 结果 |
|---|---|
| C1-AC7-01 授权记录 | NOT RUN。变更单范围已在方案里；现场闸门未过，窗口没有开始时刻 |
| C1-AC7-02 变更前基线 | 只读数见上。不作为开窗后的通过 |
| C1-AC7-03 镜像含 G1-B | 开窗前 `G1B_CODE=yes`，digest 未变。没有开窗后的启动日志 |
| C1-AC7-04 env 最小变更 | NOT RUN。没有追加那一行 |
| C1-AC7-05 容器生效 | NOT RUN。`printenv` 仍为空 |
| C1-AC7-06 健康 | 开窗前单次 200。没有连续 3 次的开窗后探针，没有 `HEALTHZ_OK=3` |
| C1-AC7-07 心跳 | NOT RUN。最后心跳停在 `05:09:48Z`，早于本次检查 |
| C1-AC7-07 QMS | NOT RUN。不是 OPEN 顺延，因为没有进入 enforce |
| C1-AC7-07 gateway | NOT RUN |
| C1-AC7-08 无凭据 / 无效 JWT | NOT RUN |
| C1-AC7-08 四路负向 | NOT RUN。LAB 未在本窗口复跑 |
| C1-AC7-09 mTLS-only | NOT RUN。可标 LAB，本次没有做 |
| C1-AC7-10 生产 DENY 计数 | 开窗前 24h DENY 为 0。窗口内计数 NOT RUN。LAB 的 `shadowFolded=false` 形状 NOT RUN |
| C1-AC7-11 四眼只读 | NOT RUN。没有 human SSO 读请求 |
| C1-AC7-12 无副作用 | 未改配置、未重建、未写库。迁移 70、v64 1、`tenant_config` 1、镜像 digest 与开窗前相同。这是停止后的不变，不是 AC7 通过 |
| resolve | 方案 §9.1 的书面接受项。本次没有新的签署栏 |

## 回滚

未触发。原因：停止点都在 §3 之前，生产仍是 shadow，没有残留 `RUNTIME_IDENTITY_MODE=enforce`。R1 的生产观察值留空。目标仍是 ≤15 分钟；LAB 下界仍是 PR #3 的 10.9 秒 / 约 5.2 分钟，引用 `8530c39` / `0806c26`。本操作人没有代写见证人或 QA 结论。

## 留给下一次窗口

要重新开窗，现场得同时满足方案 §2：最近一条签发的 scope 含 `qms.tool.invoke` 且 `exp` 未过、剩余 ≥ 120 秒；每个 enrolled 客户端都有不含 token 的 `RIT ready:` 摘要，或者不再把没有客户端的节点留在 enrolled；`PENDING` 与 `ACTIVATION_PENDING` 都是 0；用有身份的请求看到 keys 公钥且没有 `d`；节点本机与容器的时钟差写成秒数且 ≤ 60。这些都不是本次操作范围。
