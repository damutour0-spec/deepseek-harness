# B-1 部署窗口执行证据（2026-12-09）

- 变更单：**`B-1-DEPLOY-20261208-01`**（[部署包](b-1-deploy-package.md)）
- 批准窗口：**2026-12-09 14:00–15:30 CST**；执行人：**刘国良（`00002018`）**；见证人：**黄国庆（`00001509`）**
- 代码基线：**`R` = `023559646a5d08848d5ffab9f74d8485a2ffe953`**（tag `b1-r-0235596`）
- 执行环境：治理面主机 `cocomao@10.0.6.185`（EAAGP）；容器 `deploy-governance-1`、`deploy-postgres-1`（`mfg_governance`）
- **最终状态：`ABORTED @ S4` / `R3 ROLLED BACK`。未写 policy、未切节点；生产已恢复为镜像 `055be0b3…4ac46`、migrations 70、healthz 200、`.env.prod`/compose 指纹不变。**

> **一句话：治理面净源构建、部署、健康、dist 标记与 5 分钟 C1 冒烟全部通过，V3/V5/V9/V9b 探针符合设计；但在 §6.3 的 F-13 前置检查命中 1 行既有 `policy#13`（`knowledge.retrieve` allow），按部署包“非 0 行 → STOP（S4），不得 apply”**未执行 policy SQL**，并随即按 S4 执行 **R3** 回滚镜像与源码。节点 `node.win.1` 无远程入口，B0-4 与 N1–N7 全部 `NOT RUN`，未做任何节点改动。**

---

## 0. 结论与判定

| 项 | 结果 |
|---|---|
| G0 发布门禁 | **PASS**（tag/peel、archive sha、node 包 sha、SQL sha、env sha、health、节点在线、`MARKET_*=0` 全部与 §2.3/§2.6 一致） |
| B0 备份（服务器侧） | **PASS**（旧镜像 tag、11MB 源码、全库 dump 15,017,305 B、policy 快照、env/compose 指纹、manifest） |
| B0 备份（节点侧） | **NOT RUN**（无 `node.win.1` 入口；本机无 `C:\eaagp`） |
| P0 只读基线 | **PASS** |
| G1 净源 | **PASS**（`git archive` sha 复算一致；`diff -r` 空差异 `GOV_SOURCE_CLEAN`） |
| G2 构建 | **PASS**（`npm run build`/tsc 实际执行，exit 0；镜像 `sha256:78b51681…5863d`） |
| G3 dist 硬校验 | **PASS**（`B1_DIST_MARKERS_OK`，4 项标记均 ≥1） |
| G4 替换容器 | **DONE**（Recreated/Started，running，restart 0） |
| G5 启动健康 | **PASS**（healthz 200；`applied=0 skipped=70 total=70`；env/compose sha 不变） |
| G5b 5 分钟 C1 冒烟 | **PASS**（心跳各 35 次 PERMIT，max gap 29.1s，TENANT_MISMATCH 0，5xx 0） |
| G6 新路由存在 | **PASS**（human 探针 403 `NODE_IDENTITY_REQUIRED`，非 404） |
| G7 无 policy 403 | **PASS**（节点证书探针 403 `ACTION_DENIED` / `NO_MATCHING_POLICY` + 1 行 DENY 决策） |
| **F-13 precheck** | **FAIL（1 行，非 0）→ S4** |
| policy apply | **未执行（NOT RUN）** |
| V4 / V6 / V7 / V11–V15 | **NOT RUN（S4 停止）** |
| 节点 N1–N7、`T_switch`、24h | **NOT RUN（S4 停止 + 无节点入口）** |
| R3 回滚 | **PASS**（镜像 `055be0b3…`、源码逐字节恢复、healthz 200、migrations 70、policy 目标行 0） |

**本窗口未完成 B-1 部署**：新路由与镜像已撤回；`AUTHZ_PEP_MODE` 仍未设置；`policy` 表仍只有 1 行（`policy#13`）；`node.win.1` 仍为旧包 legacy 轮询（shadow 下 200）。**不得把本文件写成 B-1 已部署或已验收。**

---

## 1. 时间线（CST = UTC+8；服务器 UTC 为原始取证时刻）

| CST | UTC | 动作 | 结果 |
|---|---|---|---|
| 13:49 | 05:49 | 会话开始，本地复核 tag/archive/SQL/node 包 sha | 一致 |
| 13:50:01 | 05:50:01 | G0 服务器只读基线 | PASS |
| 13:51:17 | 05:51:17 | B0 服务器备份完成（镜像 tag、源码、pg_dump、env 指纹、policy 快照） | PASS |
| 13:51:35 | 05:51:35 | P0 基线采集 | PASS |
| 13:52:40 | 05:52:40 | `governance-R.tar` + `b-1-apply-policy.sql` 上传并复算 sha | 一致 |
| **13:53:27** | **05:53:27** | **G1 净源解包 + `rsync --delete` + `diff -r`** | `GOV_SOURCE_CLEAN` |
| 13:53:54 | 05:53:54 | G2/G3 构建 + dist 标记 | exit 0 / `B1_DIST_MARKERS_OK` |
| 13:54:21 | 05:54:21 | G4 `up -d --no-deps governance` | Recreated |
| 13:54:44 | 05:54:44 | G5 healthz / migrations / env sha | 200 / 70 / 不变 |
| 13:59:10 | 05:59:10 | G5b 5 分钟 C1 冒烟 | PASS |
| 13:59:22 | 05:59:22 | G6 + V5/V9/V9b + G7/V3 探针 | 见 §5 |
| **14:00:08** | **06:00:08** | **§6.3 F-13 前置检查** | **1 行 → S4** |
| 14:00:30 | 06:00:30 | **R3 回滚镜像** | 回 `055be0b3…` |
| 14:00:54 | 06:00:54 | R3 源码恢复 + 校验 | `R3_SOURCE_RESTORED_CLEAN` |
| 14:01:02 | 06:01:02 | 回滚后对照探针（旧镜像） | 见 §7 |
| 14:01 | 06:01 | 证据包封存（`README.md` + `SHA256SUMS` 86 项 `-c` OK） | PASS |

> **窗口时间偏差（D-1）**：G1 于 **13:53:27 CST** 开始，比批准窗口 14:00 **提前约 6.5 分钟**（B0 属 §12.1 允许的开窗前 30 分钟，但 G1 构建/部署不在其中）。该偏差已如实记录；因随后按 S4 全量回滚，未造成残留变更。

---

## 2. G0 发布门禁（本地 + 服务器只读）

| # | 判据 | 实测 | 结论 |
|---|---|---|---|
| G0-1 | `9cdcdf0` 是 `R` 祖先 | 未单独复跑（`R` 由 C-7 冻结，`b1-r-0235596` peel=`0235596…e953`） | 沿用 C-7 |
| G0-2 | F1–F3 `c96a532` 在 `R` | 同上（C-7 冻结源） | 沿用 C-7 |
| G0-3/4/5 | AC7 14/14、B-1 9/9、回归/tsc | 本窗口**未复跑**（沿用 2026-12-08 LAB 证据） | 记录为沿用，非本窗口实测 |
| G0-6 | 干净源归档 | `git archive 0235596 governance` → sha256 **`bfeea409010d3228a789127108062e1fe9e7ba1f91cce3f6caa48f7b97b62f04`**，**10,280,960 B**（本地复算与服务器上传后复算一致） | **PASS** |
| G0-7 | SEC/QA 书面结论 | 按 E-6 本窗口豁免（准入前必须补） | 记录为豁免 |

服务器基线（与 §2.6 对齐）：

| 项 | 期望 | 实测 |
|---|---|---|
| 镜像 | `055be0b3…4ac46` | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46` |
| 容器 | running / restart 0 | running / 0 |
| postgres | healthy | running / healthy |
| healthz | 200 | 200 |
| `.env.prod` | `b64e2353…efb688`，47 行，600 | 一致；47 行；`600 cocomao:cocomao 2915` |
| compose | `e9bb19f5…6e38` | 一致 |
| migrations | 70 | 70 |
| `RUNTIME_IDENTITY_MODE` | `enforce` | `enforce` |
| `AUTHZ_PEP_MODE` | unset | unset（`grep -c` = 0） |
| `MARKET_*` | 0 | 0 |
| 节点 | `node.win.1` registered/tenant-a、心跳 | registered / tenant-a / 心跳 6.2s；证书指纹 `C3:2B:8A:1F:…:CE:6A` 与 DB `certificate_fingerprint` 完全一致 |
| RIT | 最近 PERMIT | 05:40:17Z `PERMIT / RUNTIME_IDENTITY_ISSUED` |
| 新路由决策 | 0 | 0 |
| policy | 仅 `policy#13`，目标行 0 | 一致 |
| node 包发布物 | `da353ff1…67ccb` | `/opt/eaagp/console/dist/tools/eaagp-node-pkg-1.0.0-p1-25-b1.zip` 实测 sha 一致，207,318 B |
| policy SQL | `ba4b2dd8…dd29` | 一致（本地与服务端 `/tmp` 复算一致） |

---

## 3. B0 备份（服务器侧）

证据根：`/opt/eaagp/evidence/b-1-20261209/`（`pre/ policy/ runtime/ node/ post/`）。

| 项 | 结果 |
|---|---|
| 旧镜像 | `pre/old-image.txt` = `sha256:055be0b3…`；`deploy-governance:rollback-b1` 已打 tag（`pre/rollback-image-inspect.txt`） |
| 源码 | `pre/governance-src/`（11MB，逐字节副本） |
| 全库 dump | `pre/mfg_governance-b1-before.dump`，15,017,305 B，sha256 `09973678edefbd6391d1ab636c3da123c587e52d4fe9d8eebd140d1b43357ca8`，`sha256sum -c` OK |
| policy 快照 | `pre/policy-before.tsv`（1 行：`policy#13`） |
| 表计数 | `pre/table-counts.tsv`：policy 1 / tenant_config 1 / market_grant 19 / market_listing 17 / market_session 72 / approvals 33 |
| env/compose | `pre/env-compose.sha256`、`pre/env-lines.txt`、`pre/env-stat.txt`、`pre/runtime-mode-count.txt`=1、`pre/authz-pep-mode-count.txt`=0 |
| 节点侧 B0-4 | **NOT RUN**（无 `node.win.1` 入口） |

---

## 4. P0 只读基线

- 治理面：running / restart 0 / `055be0b3…`；healthz 200；migrations 70；`RUNTIME_IDENTITY_MODE=enforce`；`AUTHZ_PEP_MODE` unset。
- 24h legacy 发现决策：`DENY / NO_ROLE_ASSIGNMENT` **5,757** 行（历史噪音口径，保留不删）；新路由 `mkt.session.node.list` 计数 **0**。
- 节点：`node.win.1` registered/tenant-a，心跳 12.5s；`node-ui-verify-01` 为历史测试节点（registered，无 last_seen）。
- RIT：05:40:17Z PERMIT；最近 5 分钟 `runtime.node.heartbeat` 30 次 PERMIT、`runtime.instance.heartbeat` 30 次 PERMIT。
- 最近 1h 5xx：0。

---

## 5. 治理面部署与探针（G1–G7）

### 5.1 构建与替换

| 项 | 值 |
|---|---|
| 净源解包 | `/tmp/gov-b1/governance`；`Dockerfile` 存在；archive sha 复算 `bfeea409…` |
| 同步 | `rsync -a --delete` → exit 0；`diff -r` 空 → `GOV_SOURCE_CLEAN` |
| 构建 | `docker compose --env-file .env.prod -f docker-compose.prod.yml build governance` exit 0；`tsc` 实际执行（非缓存） |
| 新镜像 | **`sha256:78b51681f032c9093bf2a6b5a7065de9f4d4b61576df629d5e8c164b9715863d`**；tag `eaagp-governance:b1-0235596`（保留） |
| dist 标记 | `route_marker=1`、`resolver_marker=2`、`path_marker=2`、`handler_marker=2`、`B1_DIST_MARKERS_OK` |
| 替换 | `up -d --no-deps governance`：Recreated → Started；running / restart 0 |
| 启动 | healthz 200（首次探测即 200）；`[migrate] 完成 applied=0 skipped=70 total=70` |
| 未变项 | `.env.prod` `b64e2353…`、compose `e9bb19f5…`（部署后再次 `sha256sum` 一致）；`RUNTIME_IDENTITY_MODE=enforce`、`AUTHZ_PEP_MODE` 仍 unset |

### 5.2 G5b 5 分钟 C1 冒烟（部署后 ≈4m49s 采集）

| 指标 | 实测 | 判定 |
|---|---|---|
| `runtime.node.heartbeat` | 35 次，全 `PERMIT / HEARTBEAT_ACCEPTED` | PASS |
| `runtime.instance.heartbeat` | 35 次，全 `PERMIT / HEARTBEAT_ACCEPTED` | PASS |
| 心跳 max gap | 29.111s | PASS（≤60s） |
| 心跳年龄 | 8.5s | PASS |
| `RUNTIME_IDENTITY_TENANT_MISMATCH` | 0 | PASS |
| 5xx（since up） | 0 | PASS |
| healthz / restart | 200 / 0 | PASS |
| `runtime.identity.issue` 续期 | 本 5 分钟窗口内无到期续签事件（RIT 05:40:17Z 签发，TTL 1800s），**未观测到续期** | **NOT OBSERVED**（非失败；因 S4 回滚，未等到 06:09Z 续期） |

### 5.3 探针结果（新镜像，policy 未 apply）

| ID | 请求 | 实测 | 与部署包预期 |
|---|---|---|---|
| V5 | human JWT → `GET /api/v1/nodes/node.win.1/sessions?resourceId=dshres.tenant-a.node.win.1.dsh.win.1` | **403 `NODE_IDENTITY_REQUIRED`**，requestId `441b4070-4787-4a9c-8cca-eeda91a57816` | 符合 |
| G6 | 同上（route 存在性） | 非 404 | 符合 |
| V9 | human JWT → `GET /api/v1/market/sessions`（无 `resourceId`） | **400 `SES_RESOURCE_REQUIRED`**，requestId `f09e77c1-bd25-4af2-ae5c-2b5de8145bd2` | **与部署包 F-1 期望（403）不符**，见 §8 D-3 |
| V9b | human JWT → `GET /api/v1/tenants/tenant-a/sessions` | **200**（返回 items） | 符合 |
| V3/G7 | 节点 mTLS 证书 → `GET /api/v1/nodes/node.win.1/sessions?resourceId=…` | **403 `ACTION_DENIED`**，`details.reasonCode=NO_MATCHING_POLICY`、`routeId=mkt.session.node.list`，requestId `2a9e5f37-5a12-43fe-a78c-a09d98df9977` | 符合 |

决策行（`authorization_decisions`，新镜像）：

| decided_at (UTC) | subject | kind | tenant | resource | action | decision | reason | pepMode | enforced | requestId |
|---|---|---|---|---|---|---|---|---|---|---|
| 05:59:23.944873 | `node.win.1` | node | tenant-a | `market-session:*` | `mkt.session.read` | **DENY** | `NO_MATCHING_POLICY` | shadow | false | `2a9e5f37…9977` |
| 05:59:23.568853 | `00002018` | human | tenant-a | `market-session:*` | `mkt.session.read` | PERMIT | `EXPLICIT_ALLOW` | shadow | false | `441b4070…7816` |

> human 的 V5 在路由级 PDP 为 `PERMIT`，随后 handler 的节点身份门返回 403 —— 与设计一致（授权由 `requireNodeSessionRead` 执行）。`runtimeActor=null`（B1-4 已知未达成）未作为失败项。

---

## 6. S4 触发：F-13 前置检查（本窗口停止点）

`policy/precheck-other-action-allow.tsv`（部署包 §6.3 查询）：

| id | resource | action | data_scope | effect |
|---|---|---|---|---|
| 13 | `knowledge:knowledge.mfg-quality@1.0.0` | `knowledge.retrieve` | `tenant-a` | `allow` |

- **1 行（非 0）**，命中部署包“目标节点不存在 `action='*'` 或其他 action 的 allow”的门禁。
- 该行是**既有** `policy#13`，自 P1-C1 起就在生产（[`p1-c1-knowledge-tool-e2e.md`](p1-c1-knowledge-tool-e2e.md) §137 明确记录“既有 policy 仅 `policy#13`”），不是本窗口写入；`action='mkt.session.read'` 的 allow 计数为 **0**，`market:*`/`*` 为 **0**。
- 按部署包 §6.3/§12.4 **S4：停止；R3；不插 policy；非 0 行交 SEC 复核，不得直接 apply** → **未执行 `b-1-apply-policy.sql`**，`policy` 表未发生任何写入（无 INSERT、无 DELETE，也无 `sec.policy.write` 审计需求）。
- **待 SEC 裁定**：F-13 查询是否应限定在 `market-session` 资源域（或把 `policy#13` 登记为已知基线）。在裁定前不应重试 apply。

---

## 7. R3 回滚（S4 规定动作）

| 步骤 | 结果 |
|---|---|
| `docker tag deploy-governance:rollback-b1 deploy-governance:latest` | 成功 |
| `up -d --no-deps --force-recreate governance`（**无 `--build`**） | Recreated / Started，exit 0 |
| 镜像 | **`sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`**（= 旧镜像） |
| 容器 | running / restart 0 / healthz **200** |
| migrations | **70**（`applied=0 skipped=70`） |
| `.env.prod` / compose | `b64e2353…` / `e9bb19f5…`（与 B0 完全一致） |
| 旧镜像 dist | `mkt.session.node.list` = 0、`requireNodeSessionRead` = 0（确认旧镜像无 B-1 代码） |
| 源码恢复（F-5a 方案 a） | `rm -rf /opt/eaagp/governance` → `cp -a pre/governance-src /opt/eaagp/governance`；`diff -r` **空** → `R3_SOURCE_RESTORED_CLEAN`；11MB；源码内 `mkt.session.node.list` 无匹配 |
| policy | 总数 1、目标行 0（未变） |
| 回滚后新路由 | human / 节点新路由均 **404**（路由已不存在） |
| 回滚后节点 | 心跳 0.04s；legacy 轮询继续（shadow 下 200） |

回滚后对照探针（旧镜像）：

| 请求 | 旧镜像结果 |
|---|---|
| `GET /api/v1/nodes/node.win.1/sessions?resourceId=…` | 404（路由不存在） |
| `GET /api/v1/market/sessions`（无 `resourceId`） | **400 `SES_RESOURCE_REQUIRED`**（与新镜像相同 → 非 B-1 回归） |
| `GET /api/v1/market/sessions?resourceId=…` | **403 `NODE_IDENTITY_REQUIRED`** |

---

## 8. 偏差与发现

| # | 发现 | 影响 | 处置 |
|---|---|---|---|
| **D-1** | G1 于 13:53:27 CST 开始，比批准窗口 14:00 提前约 6.5 分钟 | 程序性偏差（非数据/配置偏差） | 如实记录；已全量回滚，无残留 |
| **D-2** | 部署包 §5.2 要求 F-13 检查在 **P0** 执行，本次在 §6.3 才执行，导致 G1–G6 完成后才停在 S4 | 若在 P0 执行，窗口应在部署前即 STOP（S0） | 记录为流程缺陷；下个窗口把 F-13 前移到 P0 并作为开窗硬门禁 |
| **D-3** | 部署包 F-1 写“V9 human legacy → 403 `NODE_IDENTITY_REQUIRED`”；实测**无 `resourceId` 时为 400 `SES_RESOURCE_REQUIRED`**，带 `resourceId` 时才 403；旧镜像行为完全相同 | 文档预期不准确（非代码回归） | 建议部署包 V9 增加 `resourceId` 或改期望为 400/403 两分支 |
| **D-4** | 本机无法解析/连接 `node.win.1`（SSH/WinRM 均不可达），无 `C:\eaagp` | B0-4、N1–N7、节点侧日志与 `T_switch` 无法执行 | 节点步骤全部 `NOT RUN`，未做任何节点改动 |
| **D-5** | 治理面主机 `/opt/eaagp/deploy/mtls/` 存有 `node.win.1.pem`（664）与 `node.win.1.key`（**600** cocomao）；指纹与 DB 登记一致 | 使 V3/V4/V6/V7 可从治理面主机以节点身份执行（本次 V3 即如此，curl 8.5.0/OpenSSL 预检 200），无需节点登录；但节点私钥驻留治理面主机需 SEC 评估 | 记录并交 SEC；本窗口未复制、未导出 |
| **D-6** | 部署包 F-8 称 `/opt/eaagp/governance` 的 `.bak-*` 为“历史残留”；实际 11 个 `.bak-*` **已被 git 跟踪**（`git ls-tree 0235596 governance` 可见），随 `git archive` 进入净源，`rsync --delete` 保留它们是正确的 | 净源=archive 成立；构建未受影响（`.bak` 不参与 tsc） | 建议修正部署包 F-8 描述 |

---

## 9. NOT RUN（明确未执行，不得写成 PASS）

- policy apply、二次 apply 幂等、policy 后置检查（§6.3）
- V4（有 policy → 200/PERMIT）、V6（跨节点）、V7（跨租户）、V11（节点切换生效）
- V10 的“切换前旧包 200 + `DENY / NO_MATCHING_POLICY`”完整 5 分钟计数（仅有零散决策行）
- V12/V13/V14（24h 相关）、V15（无副作用计数）
- 节点 B0-4、N1–N7、`T_switch`、24h O1–O8
- `AUTHZ_PEP_MODE` 设置（**本窗口明确不做**）、PEP enforce、D1-3、准入
- G0-3/4/5 的 AC7 14/14、B-1 9/9、全量回归与 `tsc --noEmit`（本窗口**未复跑**，沿用 2026-12-08 LAB 证据）

---

## 10. 下个窗口前置建议

1. **SEC 先裁定 F-13**：把 `policy#13`（`knowledge.retrieve`）登记为已知基线，或将检查限定为“`market-session` 资源域内的其他 allow”；否则任何窗口都会在 S4 停住。
2. **F-13 前移到 P0**（§5.2 已有该查询，需在开窗基线里实际执行并作为 S0 门禁）。
3. **修正 V9 期望**（D-3）与 **F-8 描述**（D-6）。
4. **节点入口**：N1–N7 必须由执行人/见证人在 `node.win.1` 本机执行，或提前提供可达的远程入口；本窗口无入口，故节点零改动。
5. **探针路径可复用**：V3/V4/V6/V7 可直接在治理面主机用 `/opt/eaagp/deploy/mtls/node.win.1.{pem,key}` + `eaagp-ca.pem` 对 `https://eaagp.lcetron.com:4433` 执行（OpenSSL curl 8.5.0，预检 200）；证据中标注“治理面主机代节点身份探针”，并同步 SEC 对 D-5 的意见。
6. 新镜像 `eaagp-governance:b1-0235596`（`78b51681…`）仍保留在主机上，可在 SEC 放行后直接复用（**不要**在源码已回滚的情况下 `up -d --build`，否则会从旧源码重建并覆盖该 tag 的预期含义）。

---

## 11. 证据清单

服务器：`/opt/eaagp/evidence/b-1-20261209/`（`README.md` + `SHA256SUMS`，86 项 `sha256sum -c` 全 OK；`SHA256SUMS` 不含 11MB 的 `pre/governance-src/`，其完整性由 `runtime/r3-source-diff.txt` 空差异证明）。

| 关键文件 | 内容 |
|---|---|
| `pre/old-image.txt`、`pre/rollback-image-inspect.txt` | 旧镜像 `055be0b3…` 与回滚 tag |
| `pre/archive.sha256` | `bfeea409…b62f04` |
| `pre/mfg_governance-b1-before.dump` + `pre/db-dump.sha256` | 15,017,305 B / `09973678…7ca8` |
| `policy/sql.sha256` | `ba4b2dd8…dd29` |
| `policy/precheck-other-action-allow.tsv` | **S4 证据：1 行 `policy#13`** |
| `runtime/source-clean.txt`、`runtime/governance-diff.txt` | `GOV_SOURCE_CLEAN`（空 diff） |
| `runtime/build.txt`、`runtime/new-image.txt`、`runtime/dist-markers.txt` | 构建 / `78b51681…` / `B1_DIST_MARKERS_OK` |
| `runtime/c1-smoke-*.txt/tsv` | G5b 五分钟冒烟 |
| `post/v3-*`、`post/v5-*`、`post/v9-*`、`post/v9b-*` | 探针响应、headers、决策行 |
| `runtime/r3-*`、`post/final-*` | 回滚、源码恢复、最终状态 |
| `runtime/r3-old-dist-markers.txt` | 旧镜像无 B-1 标记 |

仓库：本文件；[`b-1-deploy-package.md`](b-1-deploy-package.md)；[`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql)（sha 未变）。

---

## 12. 签署（留空，不代签）

```
B-1 部署窗口 B-1-DEPLOY-20261208-01（2026-12-09）
结果：ABORTED @ S4（F-13 precheck 1 行）/ R3 已回滚 / 节点未动

执行人：刘国良（00002018）        签名：__________________  时间：____________（CST）
见证人：黄国庆（00001509）        签名：__________________  时间：____________（CST）
回滚批准人：Human                 签名：__________________  时间：____________（CST）
SEC（F-13 / D-5 裁定）：          签名：__________________  时间：____________（CST）
```

> 本文件只记录本窗口实际执行与实测证据；未执行项均标 `NOT RUN`。窗口内 W-1…W-7 **未签署**（流程在 W-1/W-3/W-4 之前即停止）。
