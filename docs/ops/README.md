# Ops 文档索引（P0 / P1 / Post-P1）

> 维护规则：新增 Ops 报告/任务卡后在此登记；本索引是任务卡、生产操作证据与未完成项的入口。
> 保留期限：P1 验收期证据至少保留至 **2026-12-31**（或 Human 另行指定）；测试资产处置见
> [`p1-retained-test-assets-registry.md`](p1-retained-test-assets-registry.md)。
> 最新未完成项总表：[`post-p1-open-items.md`](post-p1-open-items.md)（2026-12-03；状态以此为准，
> 历史文档中的“待执行”不自动等于当前状态）。

## Post-P1：2026-12-09

| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-12-09 | [b-1-deployment-evidence-20261209.md](b-1-deployment-evidence-20261209.md) | **B-1 部署窗口（EXECUTED / ABORTED @ S4）** — 治理面净源 G1–G5b 通过；V3/V5/V9/V9b 符合设计；**F-13 前置检查命中 1 行既有 `policy#13`（`knowledge.retrieve` allow）→ S4，未 apply policy**；随即 R3 回滚镜像（`055be0b3…`）与源码（逐字节恢复）、healthz 200、迁移 70、policy 仍 1 行；节点无入口，B0-4/N1–N7/`T_switch`/24h **NOT RUN**；偏差 D-1 G1 提前 6.5 分钟、D-2 F-13 未前移、D-3 V9 实为 400（无 resourceId）、D-5 治理面存 node 私钥、D-6 `.bak-*` 已跟踪 |
| 2026-12-09 | [b-1-deploy-package.md](b-1-deploy-package.md) | **B-1 部署包 v2（`PREPARED v2 / NOT RUN`）** — **F-13 采用 Human 裁定 A**：`policy#13` 登记已知基线、检查限 `market-session:*`/`mkt.session.read`、前移 P0 前（S0）；**V9 双分支**（无 `resourceId` 400 `SES_RESOURCE_REQUIRED`；有 `resourceId` 403 `NODE_IDENTITY_REQUIRED`）；**G1 严格 >14:00:00 CST 并留证，提前即 S0**；**F-8 修正**（`.bak-*` 为 git 跟踪发布源，88 个；`rsync --delete` 清未跟踪残留）；新增 **§8.1 节点侧 Ops N1–N7**，明确**不得在治理面主机使用 node 私钥**；未改 SQL（`ba4b2dd8…dd29`）、未执行 |
| 2026-12-09 | [b-1-node-side-ops-card.md](b-1-node-side-ops-card.md) | **B-1 节点侧 Ops 一页卡（N1–N7）** — 下载/校验 p1-25-b1（sha/size/manifest/B-1 标记）、备份、按实际任务名停/启 resident、替换、写 `SESSION_PENDING_ROUTE=nodes`（UTF-8 no BOM）、节点本机 mTLS 200、`N6_START_UTC`、脱敏证据回传、R1 回滚；**PERMIT 由治理面 DB 确认**；**不代签 W/QA/SEC**；**私钥不出节点** |
| 2026-12-09 | [mtls-private-key-custody-review.md](mtls-private-key-custody-review.md) | **mTLS 私钥保管复核（ANALYSIS / NOT RUN）** — `/opt/eaagp/deploy/mtls/node.win.1.key`（600 `cocomao`）驻留治理面主机的风险：破坏“私钥只在节点”、共享账号/docker 组可读、`subject=node.win.1` 不可归因、`register-dsh-resource.sh` base64 传参、`setup-node-mtls.sh` 打包私钥、可能第二副本/CA 私钥；给出 **A 迁移+轮换+删除（推荐）**、B 过渡收紧、C 秘管/HSM、D 现状接受；**未执行任何迁移/删除/轮换** |

## Post-P1：2026-12-08

| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-12-08 | [b-1-witness-signoff-sheet.md](b-1-witness-signoff-sheet.md) | **B-1 开窗见证人 / QA / SEC 签署单（W-0…W-9，C-6）** — 逐项列“期望 / 实际 / 证据路径”：`R` 冻结、部署包口径（F-1…F-4）、policy SQL、节点包、**企业 CA 只读连通（C-9 PASS）**、LAB 回滚演练（C-5）、B0/回滚/停止点、证据完整性、窗口前未变更；QA-1/2、SEC-1/2 与 Human 批准栏；**签名/时间全部留空，不代签**；明确本单编号与窗口内见证编号不同；**C-6 = CLOSED（Human-attested relay，2026-12-08 14:40，非亲笔）+ E-6 本窗口 QA/SEC 具名签署豁免（准入前必须补）** |
| 2026-12-08 | [b-1-c6-c7-c9-status-20261208.md](b-1-c6-c7-c9-status-20261208.md) | **B-1 C-6/C-7/C-9 状态：C-7 技术闭合、C-9 PASS（企业 CA 只读连通）、C-6/C-5 CLOSED（Human-attested relay）+ E-6** — `R`=`0235596` 冻结为 annotated tag `b1-r-0235596`（对象 `350cf99a…2bbf`，peel `0235596…e953`）并 push origin；`git archive 0235596 governance` 复算 sha256 `bfeea409…7b62f04`/10,280,960 B、`R:governance`=`HEAD:governance`=`6a875d6d…`、policy SQL `ba4b2dd8…dd29` 未变；**`R` 非工作分支 HEAD 祖先（merge-base `b55226c`），部署须用 tag/archive**；C-9 企业 CA 只读探针在 `node.win.1` 实测 `https://eaagp.lcetron.com:4433/healthz` **200 / TLSv1.3 / `TLS_AES_128_GCM_SHA256` / CN `*.lcetron.com` / SENT+AUTHORIZED=true / 90 ms / ERROR none / PASS**（归档 `enterprise-probe-PASS.txt`），LAB 9/9 + 发布 `/tools/b1/`（200/`text/javascript`/sha `2ff406f4…`）维持；**C-6 = CLOSED（Human-attested relay，2026-12-08 14:40，非亲笔，原件待补）、C-5 见证确认同记 CLOSED；E-6 豁免本窗口具名 QA/SEC（准入前必须补，不得写成已签）**；**未部署/未改生产；本会话未连接生产 healthz** |
| 2026-12-08 | [evidence/b-1-c9-enterprise-probe-20261208/README.md](evidence/b-1-c9-enterprise-probe-20261208/README.md) | **C-9 企业 CA 探针证据（LAB test CA + 企业 CA 实测 + 静态发布）** — 9 场景：正向 **200/TLSv1.3/authorized=true**（Node 24 与 16）、错误 CA `SELF_SIGNED_CERT_IN_CHAIN`、无客户端证书 `ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED`（alert 116）、404 `HTTP_404`、参数/URL/PEM 错误均 exit 2；服务端日志 `GET /healthz` + `authHeader=ABSENT`（无 token）；发布 `/opt/eaagp/console/dist/tools/b1/` 服务器/本机 HTTPS 均 **200**、探针 `text/javascript; charset=utf-8` 9,248 B、README `text/markdown` 5,362 B、sha 一致且 `cmp` 逐字节相同；**企业 CA 只读连通 2026-12-08 `node.win.1` 实测 PASS**（`enterprise-probe-PASS.txt`：200/TLSv1.3/`TLS_AES_128_GCM_SHA256`/CN `*.lcetron.com`/SENT+AUTHORIZED=true/90 ms/ERROR none；精确时分/`PROBE_BODY` 待补）；**C-6 CLOSED（Human-attested relay，非亲笔）+ E-6 豁免本窗口 QA/SEC 签署（准入前必须补）** |
| 2026-12-08 | [b-1-lab-drill-20261209.md](b-1-lab-drill-20261209.md) | **B-1 开窗前 LAB C-5/C-9（EXECUTED；机械 PASS，待见证人）** — R1 `resident.env` nodes→legacy：路径 `/nodes/node.win.1/sessions`→`/market/sessions`，配置回滚+进程+行为 **163.83 ms**，resident 前后 sha `75B001B2…26FD8F` 逐字节恢复；R3 新 tag→旧 tag：compose 3.875 s / 总 **4.385 s**，healthz 200、节点路由 403→404，恢复新 tag 4.245 s，迁移均 70；源码恢复 `6238fd8`←`00dc624` **303.10 ms** 清单一致、B-1 标记 0；C-9 证实 Windows/Git curl Schannel 分离 PEM **exit 58**、PFX **exit 35**，Node `deploy/b-1-mtls-probe.mjs` 对 test CA mTLS **200/TLSv1.3/authorized**，错误 CA exit 2；**test CA fixture、旧 tag 非生产镜像；生产 R1/R3 仍 NOT RUN；C-5 见证确认已记 CLOSED（Human-attested relay）；企业 CA 只读连通已于 2026-12-08 在 `node.win.1` PASS（见 [签署单](b-1-witness-signoff-sheet.md) / [状态](b-1-c6-c7-c9-status-20261208.md)）**；证据 [`evidence/b-1-lab-drill-20261209/`](evidence/b-1-lab-drill-20261209/README.md) |
| 2026-12-08 | [b-1-deploy-package.md](b-1-deploy-package.md) | **B-1 部署包（`PREPARED / NOT RUN`，只准备）** — 治理面源码固定为 **`9cdcdf0` + F1–F3（`c96a532`）**，候选 `R` = `0235596`（**已冻结 annotated tag `b1-r-0235596`**），LAB AC7 **14/14 PASS**；给出 G0 发布门禁、净源 archive + 主机构建/旧镜像回滚 tag、B0（全库 dump + policy 快照 + env/compose sha + 节点备份）与 P0 只读基线；policy 幂等 SQL [`b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql)（`node.win.1 / market-session:* / mkt.session.read / data_scope NULL / allow`，禁止 `market:*`；前置/后置 fail-closed；[自测 13/13](evidence/b-1-policy-sql-20261208/README.md)）；节点从 legacy 切 `SESSION_PENDING_ROUTE=nodes`（治理面先部署 → 无 policy 403 → policy → 200/PERMIT → 节点切换 → 24h）；V1–V15 矩阵、O1–O8 24h、R1–R4 回滚、W-1…W-7、S0–S9；**`AUTHZ_PEP_MODE` 仍不动（shadow）**；未执行 SQL/未改 env/未重启/未部署，生产 AC7 与 24h 仍 `NOT RUN` |
| 2026-12-08 | [sec-qa-b-1-deploy-review.md](sec-qa-b-1-deploy-review.md) | **B-1 部署前 SEC+QA 独立复核：`CONDITIONAL` — 有条件允许 2026-12-09 14:00 窗口** — 只读复核部署包 / policy SQL / selftest / V1–V15；独立复跑 selftest **13/13**、B-1 **9/9**、AC7 矩阵 **15/15**（SUMMARY 14/14、0 `KNOWN_GAP`）、node-agent **12/12**、`tsc` **0**；独立复算 `R`=`0235596`、archive `bfeea409…`/10,280,960 B、`R:governance` tree `6a875d6d…`、SQL `ba4b2dd8…` 均与文档一致；**4 项阻断级口径错误**：V9「human legacy → 200」与代码 403 `NODE_IDENTITY_REQUIRED` 矛盾、§10 `T_switch` 定义与探针顺序自相矛盾（V12 亦冲突）、`SESSION_FETCH_FAILED` 在 `resident.log` 不可检索（只打印 message）、V10 理由码部署后应为 `NO_MATCHING_POLICY`；另记 R3 不回滚源码漂移、F1 行为收紧需部署后 5 分钟冒烟、节点证书探针 Schannel 风险、`cp -a` 破坏「净源」、O2 容差过宽、O4 空指标；**C-1…C-9 须 2026-12-09 13:30 前闭合，否则不开窗（S0）顺延**；W-0…W-9 + QA-1/2 + SEC-1/2 待具名人类签署（本报告为代理复核，不代签）；**2026-12-08 14:40 后续：C-6/C-5 CLOSED（Human-attested relay，非亲笔）+ E-6 本窗口 QA/SEC 具名签署豁免（准入前必须补）；生产准入仍 `NOT ADMITTED`** |
| 2026-12-08 | [b-1-node-pkg-20261208/README.md](evidence/b-1-node-pkg-20261208/README.md) | **B-1 C-8 节点包 `1.0.0-p1-25-b1`：BUILT / VERIFIED / PUBLISHED（未部署节点）** — 从 `HEAD=00dc624` 干净检出构建（`node-agent`/`bundles` 树与 `R=0235596` 逐字节一致）；zip sha256 **`da353ff1…67ccb`** / **207,318 B** / 72 文件 / payloadDigest `8e97ac33…` / secret scan 0；`verify-node-pkg` **15/15 PASS**，确定性重建同 sha；node-agent 全量 **298/298 PASS**；发布到 `/opt/eaagp/console/dist/tools/`（zip+manifest+sha256，644），`https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-25-b1.zip` 实测 **200 / `application/zip` / 207,318 B / 下载 sha 一致且与已安装文件逐字节相同**；`MANIFEST.components.nodeAgent.version` 仍显示 `1.0.0-p1-24` 属已知标注差异；**未部署节点、未改配置、未部署治理面、未写库**；C-8 的 `RESIDENT_CONFIG` 实际路径取证 **NOT RUN**（需在 `node.win.1` 执行） |
| 2026-12-08 | [c1-enforce-change-record-20261208.md](c1-enforce-change-record-20261208.md) | **C1 Enforce 正式变更单（C-5 事后补制；`DRAFT / PENDING SIGNATURE`）** — `C1-ENFORCE-20261208-01`：`.env.prod` 追加唯一一行 `RUNTIME_IDENTITY_MODE=enforce`，**2026-12-08 09:31 CST**（窗口 09:28–09:49 CST）执行；执行人 **刘国良 `00002018`**，见证人 **黄国庆 `00001509` — 待签署（未代签）**；前后 sha `35f68ed1…e91d6d`→`b64e2353…fb688`（46→47 行/2 885→2 915 B/mode 600），**append-only：删除该行后逐字节 = 备份**；镜像 `055be0b3…` 未变、迁移 70→70（`applied=0`）、healthz 200（重建后约 14 s）、15 分钟观测全 PASS（心跳 max gap 15 s、RIT 1 次 `PERMIT` TTL 1799、5xx 0、401 仅探测、审计 DENY 0）；备份 `.env.prod.bak-c1-enforce-20261208T012950Z` 与 `rollback.sh` 就绪（R1 未触发；生产文件级回滚仍 `NOT RUN`）；见证人五项确认 W-1…W-5 待其本人勾选；E1 **Human accepted/override**（`62cff52`）、E2–E5 如实保留；**"enforce 生效" ≠ "生产准入"（仍 `NOT ADMITTED`）** |
| 2026-12-08 | [c1-rollback-drill.md](c1-rollback-drill.md) | **C1 非生产回滚演练（LAB / EXECUTED PASS）** — 隔离 compose project `c1rb-drill`（镜像 `c1-56a231b`、70 迁移）：enforce **4.21 s** 生效、回滚 shadow **4.49 s**（目标 <5 min，余量 66.8×）；回滚后 env 摘要 / config-hash / 镜像 / 迁移账本（70、md5 `bd85933d…`、`applied=0`）/ postgres 容器全部回到基线，无凭据心跳 `401 RUNTIME_IDENTITY_REQUIRED`→`404 NODE_NOT_FOUND`；**未连接生产、未改 `.env.prod`**；AC8-06 全矩阵、生产文件级 env 恢复、恢复后 5 分钟错误率仍 `NOT RUN`；证据 [`evidence/c1-rollback-drill-20261208/`](evidence/c1-rollback-drill-20261208/README.md) |
| 2026-12-08 | [sec-qa-c1-enforce-review.md](sec-qa-c1-enforce-review.md) | **C1 Enforce 独立 QA+SEC 复核：`CONDITIONAL`** — Human 授权"enforce 后补签"，只读复算 `RUNTIME_IDENTITY_MODE=enforce` 生产变更（执行记录 [`c1-enforce-execution-20261208.md`](c1-enforce-execution-20261208.md)，服务器证据 `/opt/eaagp/evidence/c1-enforce/` 23 文件、manifest 22 条 `sha256sum -c` 全 OK）：**生效性 PASS** — `.env.prod` `b64e2353…efb688`/47 行/mode 600，**删除该行后逐字节 = 备份 `35f68ed1…e91d6d`（append-only 独立成立）**；容器 running/restart 0/`printenv=enforce`/容器内 `runtimeIdentityMode()=enforce`/`audience-registry.js` 存在；镜像 `055be0b3…` 与 compose `e9bb19f5…` 未变；healthz 200；迁移 70；心跳 298（max gap 15.007 s，`>300 s` 0）；RIT 1 次 `PERMIT`（TTL 1799，audience/scope 正确），72 h 非 `PERMIT` 0；5xx 0、401 均归因探测；审计 299 全 `PERMIT`/`DENY` 0；业务表 19/17/33/34/72/tenant_config 1 未变；**验收完整性 NOT PASS** — 签核清单 1（22 h 05 m，缺 H23/H24；**Human 已接受为例外，`62cff52`**）、4（无回滚演练）、7（无变更单/见证人）未满足，5 仅本次代理签署；AC7-08/09 负向矩阵与 AC8 全项 `NOT RUN`；E1 **Human accepted / override**（不补 2 h、不回滚 shadow、H23E 不计入；本次另独立复现 H22 末点值）/ E2 接受为 N/A / E3 接受为既有残余需定性 / E4 需补证 / E5 接受为授权事实；**H-1 已收口**（复核期间 `01:57:16+08` 有进程补写 `c1-b-shadow/.../H23E.txt` 并改坏该包 `hourly/index.tsv` → 已移除并留 `INCIDENT-20261208-H23E.md`、原始破损 manifest 存档、重封后 `sha256sum -c` 全 OK；残余为原哈希不可复原）；O-1 已解决（执行记录 `9d698fa`/`62cff52` 入库）；**enforce 已生效 ≠ 生产准入**，生产准入仍 `NOT ADMITTED`；建议按 C-1…C-7 收尾（最大缺口：回滚演练 / 负向矩阵 / B-1 定性 / 变更单与具名签署） |
| 2026-12-08 | [c1-ac7-negative-matrix.md](c1-ac7-negative-matrix.md) | **C1 AC7-08/09 负向矩阵（LAB / EXECUTED；`CONDITIONAL PASS`）** — 独立 Node 测试进程 + 本地 embedded PG（**未连接生产、未改 `.env.prod`、未切 enforce**）：14 用例 **13 PASS + 1 `KNOWN_GAP`**；无凭据→401 `unauthorized`、human JWT→401 `RUNTIME_LEGACY_JWT_FORBIDDEN`、纯 Bearer 错受众→401 `AUDIENCE_MISMATCH`（双向 + mTLS route PEP）、mTLS-only→401 `RUNTIME_IDENTITY_REQUIRED`（心跳/gateway，不再折叠）、mTLS 缺 scope/纯 Bearer 缺 scope→403 `SCOPE_DENIED`、RIT 过期/撤销→401 `EXPIRED`/`REVOKED`、Session 不存在→409 `RT_SESSION_NOT_ACTIVE`、纯 Bearer 错 tenant→403 `TENANT_MISMATCH`；**F1 `KNOWN_GAP`：mTLS + 已签名 RIT `tenantId` 与已登记节点不一致 → 200（防御纵深缺口，非外部伪造）**；**F2 审计 `shadowFolded=false` 仅 1/3 受众行、0/8 非受众行**；**F3 session 失败审计 reason_code=`RUNTIME_IDENTITY_INVALID` ≠ 响应 `RT_SESSION_NOT_ACTIVE`**；审批 nonce 重放套件 13/13 PASS（RIT 无 nonce）；真实 mTLS 握手另证（shadow）；证据 [`evidence/c1-ac7-negative-20261208/`](evidence/c1-ac7-negative-20261208/README.md)；**C-3 核心拒绝路径 LAB PASS，但 AC7-08 全项/AC7-10 仍 CONDITIONAL，生产 AC7-08/09 仍 `NOT RUN`、准入 `NOT ADMITTED`** |

## Post-P1：2026-12-03

| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-12-03 | [sec-qa-ap-2-signoff.md](sec-qa-ap-2-signoff.md) §四/§六；[ap-2-execution-evidence.md](ap-2-execution-evidence.md) §15 | **Human 确认 AP-2 → `CLOSED (DB/domain verified; T3/T4 NOT RUN)`；O-1 证据目录加固闭环** — Human 2026-12-03 确认 `D3-20261203-03` 终态与独立复核结论；明确排除 T3/T4（保持 `NOT RUN`，不得写成 PASS）、C1 四眼/AP-5/任何 Grant-Subscription-Session-审批-Listing 写入，生产准入仍 `NOT ADMITTED`；O-1 由 Ops 将 `/opt/eaagp/evidence/ap-2-apply/` 由 `777` 改为 **`750 root:root`**（`ls -ld`：`drwxrwxrwx` → `drwxr-x---`）；加固前后 `sha256sum -c 00-MANIFEST.txt` 一致（34 条记录 33 `OK` + 1 条已登记历史记录；AP-4 段 20/20 `OK`；manifest 自哈希 `78196ba4…` 未变），34 条目 `mode·属主·字节·mtime` 零差异、**文件内容零改动**，非 root 列目录/读取被拒；未改 `tenant_config`/env/gate、未部署、未重启 |
| 2026-12-03 | [sec-qa-ap-2-review.md](sec-qa-ap-2-review.md) | **AP-2 独立 SEC+QA 复核：SIGNED** — Human 授权替代黄国庆技术复核；`D3-20261203-03` 行/元数据（`revision=1`、`updated_by=00002018`、`note` 含窗口/操作人）、T2 容器实跑（tenant-a `true/tenant`、default `false/global`）、T5 19/17/33/34/1520/1/70、env `044eb636…`/46 行、`MARKET_*`/RIT UNSET、镜像 `48684e18…`、healthz 200 逐项独立复算；证据 34 文件 / manifest 33 条 / §14.9 **19/19** 一致；T3/T4 `NOT RUN` 记录准确；残余 T3/T4、R-1/R-4 及新发现 O-1（证据目录 777）；生产准入不变 |
| 2026-12-03 | [sec-qa-ap-2-signoff.md](sec-qa-ap-2-signoff.md) | **AP-2 独立 QA/SEC 签署单：SIGNED → Human 已确认（2026-12-03）** — 18 项事实逐项 PASS 或记录准确；确认 AP-2 `D3-20261203-03` 配置与证据；T3/T4 保持 `NOT RUN`、R-1/R-4 保留；原 R-3 黄国庆签署单转历史存档；Human 2026-12-03 确认 → AP-2 **`CLOSED (DB/domain verified; T3/T4 NOT RUN)`**；O-1 加固执行记录见 §六 |
| 2026-12-03 | [ap-2-execution-evidence.md](ap-2-execution-evidence.md) §14 | **AP-4 回滚 + 脚本 v1.0.2 重写（EXECUTED / PASS）**：Human 选 B（批准回滚 + 修复 + 重写）；`D3-20261203-02` 回滚 `ROLLED_BACK`（`DELETE … RETURNING` 记录删除行 `revision=1`，`tenant_config` 归 0，T5 不变）；脚本 v1.0.2 `c01b85df…`（F-3 修复：SQL 改为参数解析后构造、`RETURNING updated_by,note`、`verify_metadata` 断言、只读 `--print-sql`；离线自检 10/10、`bash -n`、dry-run 零写入）；`D3-20261203-03` 重写 `APPLIED_AND_VERIFIED`（`revision=1`、boolean、`updated_by=00002018`、`note=D3 acceptance window=D3-20261203-03 operator=00002018`）；独立 T1 21/21（含元数据）、T2 `tenant-a true/tenant` + `default false/global`、T5 19/0/72/17/33/34/1520/1/70 全 PASS；`.env.prod` `044eb636…`/46 行、compose、镜像、`RestartCount=0`、迁移 70、healthz 200 不变；T3 `NOT RUN`（ACTIVE Grant=0），T4 按实际（窗口内仅既有后台 `mkt.session.read` 探针，`mkt.session.create`=0）；残余 R-1 回滚 manifest compose 指纹空、R-3 复核人签署待补；服务器证据 `/opt/eaagp/evidence/ap-2-apply/ap4-*`（19 文件） |
| 2026-12-03 | [ap-2-execution-evidence.md](ap-2-execution-evidence.md) | **AP-2 执行证据（EXECUTED / `APPLIED_AND_VERIFIED`；T1 元数据缺陷，已由 AP-4 处置）**：按批准范围写 `tenant-a / market.subscription.required=true` 单行（`revision=1`、boolean、`tenant_config` 0→1、`other=0`）；T2 `tenant-a true/tenant`、`default false/global`；T5 19/0/72/17/33/34/1520/70 逐项不变；`.env.prod` `044eb636…`/46 行、compose `e9bb19f5…`、镜像 `48684e18…`、`RestartCount=0`、迁移 70、healthz 200 均不变；T3 HTTP 403（ACTIVE Grant=0）与 T4 拒绝审计 `NOT RUN`；**偏差**：F-2 `--operator 刘国良` 被 ASCII 白名单拒绝（exit 2，零写入）→ 用 `00002018`；F-3 脚本 v1.0.1 `SQL_APPLY` 在参数解析前构造，`updated_by=''`/`note='D3 acceptance window= operator='`（S10 级审计缺陷；已由 AP-4 回滚并以 v1.0.2 重写处置，见上一行/§14）；备份 `/opt/eaagp/backups/d3-tenant-config/20261203T032415Z-D3-20261203-01/`（全库 dump 10,864,694 B / TOC 987）；服务器证据 `/opt/eaagp/evidence/ap-2-apply/`；**未改 env/脚本/未重启、未做 C1/四眼/Grant/Subscription/Session** |
| 2026-12-03 | [sec-ap-1-real-sso-signoff.md](sec-ap-1-real-sso-signoff.md) | **SEC+QA 第二签署人独立签署：SIGNED** — 服务器 7 文件 sha/字节、`/auth/me` + 7 requestId 决策（`00001509`/human/tenant-a）、6/6 `403`、业务表 19/17/33/34、探针 ID 0、shadow 14 条 human + 节点 100 + B 32、`authz_log` +2、删除后 URL 491 B/sha 逐项复算；**G-F1/G-F2 关闭措辞在限定范围内准确；T3/受控开窗 NOT RUN 与 shadow 多行非业务写入记录准确**；残余 R-1…R-7（P3/Info，非阻断；Listing 字节一致等价证据、A 的 `code` 归属、SEC §10/§11 口径）；声明独立于 `11fe8960`/`3c14d904`；生产准入仍 `NOT ADMITTED` |
| 2026-12-03 | [qa-ap-1-real-sso-countersign.md](qa-ap-1-real-sso-countersign.md) | **QA 复核签署 AP-1 修正（单 Agent 自查；非独立第二人）**：D-1 `authorization_decisions` 改为归档 7 + 同窗口 7 = **14 条 human DENY**（另节点 `mkt.session.read` 后台 DENY、B 夹具 32 条）；D-2 `env-healthz.txt` 如实标注（不含 `MARKET_*`/RIT；5 项 UNSET 为实时 `printenv`）；D-4 截图 `fa6c2178…`（219,381 B）入库并补 README；**G-F1 → `CLOSED (real SSO verified)`；G-F2 → `CLOSED (A verified 403+code; B verified details)`**；双签仍 PENDING |
| 2026-12-03 | [sec-qa-ap-1-real-sso-review.md](sec-qa-ap-1-real-sso-review.md) | **SEC+QA 独立复核 AP-1 真人 SSO 证据：CONDITIONAL PASS** — 服务器 7 文件大小/sha256 与文档一致；`00001509` `/auth/me` 200、6/6 `403`、业务表零写入、requestId↔`authorization_decisions` 7/7 对账；`authz_log` +2 为节点 attest；**G-F1 可关闭，G-F2 附限定关闭（details 由 B 夹具同镜像覆盖，A 未断言）**；残余 D-1…D-6（`authorization_decisions` 同一 SSO 窗口实为 14 条 human DENY 非 7、`env-healthz.txt` 未捕获 `MARKET_*`/`RUNTIME_IDENTITY_MODE`、页面报告/截图未归档、QA/SEC 双签）；**D-1/D-2/D-4 已由 countersign 修正，D-3 以关闭措辞限定，D-5 已补** |
| 2026-12-03 | [ap-2-preflight-20261203.md](ap-2-preflight-20261203.md) | **AP-2 窗口前 preflight（PREFLIGHT PASS / `READY_TO_APPLY`，只读）**：v64=1 / 迁移 70、`tenant_config` 0 行、tenant-a 无行、`.env.prod` `044eb636…`/46 行、容器 `MARKET_*`=0、`RUNTIME_IDENTITY_MODE` 未设、tenant-a ACTIVE Grant=0、镜像 `48684e18…`、healthz 200；官方脚本 preflight 20 PASS、failCount=0 / warnCount=0；**发现并修复** v1.0.0 运行时探针 `/tmp` 落盘缺陷（v1.0.1 `89f1890f…`；否则 `--mode verify` 必失败，S11）；含 15:00 执行包（参数/确认串、T1/T2/T5、T4 口径、DELETE 回滚、S1–S15、30 分钟时序）；服务器证据 `/opt/eaagp/evidence/ap-2-preflight/`；**未写库、未改 env、未重启、未执行 apply/verify/rollback** |
| 2026-12-03 | [ap-2-tenant-subscription-application.md](ap-2-tenant-subscription-application.md) | **AP-2 变更申请（PREPARED / NOT RUN；申请不授权执行）**：`tenant-a / market.subscription.required=true` 单行写入（唯一键 `(tenant_id, config_key)`、`ON CONFLICT` 幂等、`revision`）；变更前 `tenant_config` 0 行 / tenant-a `false/global` → 变更后 1 行 `true/tenant`；影响仅 tenant-a 订阅门（当前 `ACTIVE Grant=0`，新 Session 可能 403；resolve P7 交集如实披露），四眼/Listing/Grant/C1/RIT 不变；写后只读 DB/运行时解析/API 探针（夹具不足 `NOT RUN`）/审计/计数；`DELETE` 回滚（revision 记录）与停止点；**AP-2 需 Human 单独批准** |
| 2026-12-03 | [ap-1-real-sso-evidence.md](ap-1-real-sso-evidence.md) | **AP-1 真人 SSO 403 补证 PASS（A = 真人 SSO）**：黄国庆 `00001509` 本人企微 SSO；6 入口 **6/6 `403 FEATURE_DISABLED`**；`market_grant` 19 / `market_listing` 17 / `approvals` 33 / `approval_decisions` 34 不变（`authz_log` 1518→1520，+2 为节点 attest，探针后 0 行）；`authorization_decisions`：归档轮次 7 + 同窗口 `01:41` 轮 7 = **14 条 human DENY**，另节点后台 DENY、B 夹具 32 条（业务表零写入）；requestId 与服务端审计对照；页面截图 `fa6c2178…` 入库并补 README；一次性 `tools/ap1/` 4 文件删除，URL 仅回退 `index.html`（491 B，sha 与 index 一致）；服务器证据 `/opt/eaagp/evidence/ap1-real-sso-20261203/`；**G-F1/G-F2 已 CLOSED，未执行 AP-2/C1** |
| 2026-12-03 | [post-p1-open-items.md](post-p1-open-items.md) | **状态更新**：G-F1 → `CLOSED (real SSO verified)`；G-F2 → `CLOSED (A verified 403+code; B verified details)`（A 未断言 details，details 归因 B 夹具）；对应 AP-1 部署 + 真人 SSO 证据 + SEC/QA 复核修正 |

## Post-P1：2026-12-02

| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-12-02 | [ap1-real-sso-probe-runbook.md](ap1-real-sso-probe-runbook.md) | **AP-1 真实 SSO 探针（EXECUTED / PASS，2026-12-03；一次性工具已退役）**：`deploy/ap1-real-sso-probe.ps1` 启动 Edge/Chrome 临时 profile，由黄国庆本人完成企微 SSO；CDP 读取同源 Cookie（仅内存，不打印/落盘）→ `/auth/me` 校验 `sub=00001509` → 仅 6 个审核写入口（G-F1 五写 + G-F2 submit，`POST {}`、无 Idempotency-Key）→ 全 `403 FEATURE_DISABLED` 断言；脱敏 JSON/TXT 至 `docs/ops/evidence/ap1-real-sso/`；任一异常/写入/身份不符立即 FAIL；**实际执行使用一次性静态页面（6/6 403），页面/脚本/README 已删除；未改 env/gate、未部署、未执行 AP-2/C1** |
| 2026-12-02 | [ap-1-deployment-evidence.md](ap-1-deployment-evidence.md) | **AP-1 执行完成（EXECUTED / PASS，窗口 STOP）**：候选 `92f05d7`（tree `6e359d28…`，archive `44de782b…`）→ 生产镜像 `1e01f243…`→`48684e18…`；v64 应用 69→70、`tenant_config` 7 列/0 行；`.env.prod` `044eb636…`/46 行、compose `e9bb19f5…`、容器 `MARKET_*`=0 全部未变；G-F1 五写 + G-F2 submit 均 `403 FEATURE_DISABLED`（**A 真人 SSO NOT RUN；B TEST FIXTURE `00002018` TTL 300**），业务表零写入；B1 dump `9,686,971 B` + R2 隔离恢复 70/v64=1/空表 PASS；记录验证脚本 G-F1 details 参数缺陷（首轮假 FAIL）与修复复跑 |
| 2026-12-02 | [d-h-erp-ssh-rotation-runbook.md](d-h-erp-ssh-rotation-runbook.md) | **D-H ERP SSH 口令轮换 runbook（PREPARED / NOT RUN）**：只读核对（`ssh-program`、SecretRef `file:/run/secrets/erp-ssh.json`、每次程序写新建连接、仅换口令**无需重启**）、备份/口令生成/原子替换/ERP 改密/只读验证/旧口令失效/双人回滚/审计证据/窗口 checklist；检查脚本 [`deploy/d-h-erp-ssh-rotation-check.sh`](../../deploy/d-h-erp-ssh-rotation-check.sh)（只读 preflight/verify；2026-12-02 preflight **PASS 22/22**）；**未改密、未改 `.env.prod`/Secret、未重启、未执行程序写** |
| 2026-12-02 | [d1-3-production-readiness.md](d1-3-production-readiness.md) | **D1-3 生产就绪剩余（代码/测试完成；生产未部署、gate off、`.env.prod` 未改）**：拒答率/top score/invalidConfig 监控汇总与 Prometheus 导出（只读审计，CLI 有 critical 退出 2）；告警规则（`MIN_SCORE_NOT_IN_0_1` 立即 critical + 配置门禁脚本）；Console/Agent 拒答终止守卫 + `dataComplete/limitations/refusal` 展示组件 + 11 契约测试；gate 10/10、OBS 6/6、monitoring 8/8、runtime-resolve 35/35、tsc 0；生产面板/页面接线/HTTP e2e NOT RUN |
| 2026-12-02 | [ap-1-scope-analysis.md](ap-1-scope-analysis.md) | **AP-1 范围/依赖/干净候选/B0 分析（STOP）**：`14e3c9c..HEAD` 仅 5 提交，G1-B/G1-OL/D1-3-OBS 均在其之前；真实生产基线 `2ff2b67`，`2ff2b67..HEAD` = 42 提交/7 个 governance 代码提交，获批 3/未批 4；干净候选 `ap1-clean` `92f05d7`（`governance/` tree `6e359d28…`；相对生产仅 v64+G-F1+G-F2；tsc 0、目标 82/82、runtime 76/76）；B0 `ap1-b0-20261202T045549Z`（dump 9,621,215 B / sha `362ad573…`，7 表快照，SHA 全 OK，R1/R2 NOT RUN）；未部署/未改 env/未 push |
| 2026-12-02 | [sec-g-f2-review.md](sec-g-f2-review.md) | **G-F2（`4baac7e`）SEC 独立复评：代码/测试 PASS，总体 CONDITIONAL（未部署）** — 双层 gate（HTTP 首行 + `submitApplication` 开事务前）、`isMarketGrantEnabled` 矩阵、无新增 Application gate、5 Grant 写 + Application submit 全覆盖；withdraw/subscription 终止/回填边界；复跑 12/12、16/16、15/15、11/11、`tsc` 0；服务层 null-pool 与本地镜像 `dist` 双重补证；生产旧镜像仍 fail-open，G-F2 关闭需部署后 403 探针 + 无写入证据 |
| 2026-12-02 | [ap-1-deploy-package.md](ap-1-deploy-package.md) | **AP-1 前置包（STOP；B0 DONE / R1/R2 NOT RUN）**：源固定 `4baac7e`（tree `5be7253…`/archive `649fb7a…`）+ 本地 governance 镜像 digest（`ab7b0cfa…`，净源构建，未 push）；v64 DDL/expand-only/runner/影响/回滚；B0–B3 与 R1/R2 恢复核验；应用/DB 兼容、停止点、回滚；`MARKET_*` 生产只读基线（`.env.prod` `044eb636…`/46 行、容器 UNSET、69 迁移/v64=0）；部署后验证脚本 [`deploy/ap1-verify-gf2.sh`](../../deploy/ap1-verify-gf2.sh)（healthz、G-F1/F2 403、v64 70、配置/无写入；A 真人 JWT / B 受控 admin 夹具）；**AP-1 捆绑 G1-B/G1-OL/D1-3-OBS/D3/G-F1，授权须覆盖 → 已 STOP；范围复核见 ap-1-scope-analysis.md** |
| 2026-12-02 | [c1-enforce-readiness-package.md](c1-enforce-readiness-package.md) | **C1 Enforce 变更包（PREPARED / NOT RUN）**：`RUNTIME_IDENTITY_MODE=enforce` 的路由/受众/scope 范围（含 mTLS 分支、gateway/ERP/QMS、心跳、resolve）、shadow 证据（G1-B/G1-OL、四眼不受影响）、AC7/AC8、正/负/误拒测试矩阵、回滚开关与验证、SEC 前置、preflight；**代码判定：C1 不依赖 v64/D3，但按 HEAD 部署会顺带应用 v64** |
| 2026-12-02 | [d3-change-package.md](d3-change-package.md) | **D3 变更包（PREPARED / NOT RUN）**：v64 `tenant_config` 内容/影响/兼容、B0–B3 备份与 R1/R2 恢复验证、AP-1 部署兼容/健康/停止点、AP-2 SQL 幂等/唯一约束/前后核对/停止点、失败恢复与回滚；**AP-1/AP-2 独立授权**；未部署、未迁移、未写覆盖行 |
| 2026-12-02 | [sec-g-f1-review.md](sec-g-f1-review.md) | **G-F1（`c46e174`）SEC 独立复评：CONDITIONAL** — 代码修复 PASS（判定矩阵、五写路由 403 先于路由级授权/字段校验、读路径与 Listing gate 不变）；复跑 `market-grant` 16/16、`market-listing` 11/11、`p1-mkt-subscription` 15/15、`tsc` 0、`p1-mkt-application` 9/11（父提交 `c46e174^` 同样 9/11，pre-existing 已证）；**生产未部署、G-F2 Application 间接写 Grant 未裁决** → 允许进入部署验证（§10 条件）、**不得关闭 G-F1、不构成 Enforce**；残余 R-1…R-6 |
| 2026-12-02 | [g-f1-grant-gate-default-failclosed.md](g-f1-grant-gate-default-failclosed.md) | **G-F1 修复（FIXED / PENDING SEC REVIEW，未部署）**：`isMarketGrantEnabled()` 空值改 fail-closed（仅显式 true 开启）；五写路由默认 `403 FEATURE_DISABLED`、读路径与 Listing gate 不变；调用点审查（含 Application 间接写 Grant 残余）、兼容/部署/回滚、测试证据与 NOT RUN |
| 2026-12-02 | [g-f2-application-submit-grant-gate.md](g-f2-application-submit-grant-gate.md) | **G-F2 修复（FIXED / PENDING DEPLOY，未部署）**：`submitApplication` 与 HTTP submit 路由接入同一 `isMarketGrantEnabled()` gate（空/非法/显式 false → `403 FEATURE_DISABLED`，先于鉴权/请求体/Idempotency-Key）；草稿/读/撤回/订阅回填边界；调用点全审查（5 Grant 写路由 + Application 间接写 + withdraw/project/subscription）；修复 four-eye 双票夹具，`p1-mkt-application` 12/12、`market-grant` 16/16、`p1-mkt-subscription` 15/15、`tsc` 0 |
| 2026-12-02 | [four-eye-account-10043051.md](four-eye-account-10043051.md) | **四眼第三审批人账号改派 `00001481`（旧）→ `10043051`（郑茂）**：事务化 SQL（sha `3262d8c0…`）、DB 前后状态（新账号 active/tenant-a default/两角色/无 admin；旧账号 `left`/无角色/users 行保留）、`authz_log` id 1498/1499、上游企微只读核对、遗留审批 `apr.mx41brqz…` 已过期（TTL）但 DB 行仍 PENDING、未创建审批/未投票、真实 SSO NOT RUN |

## Post-P1：2026-12-01

| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-12-01 | [sec-g1-ol-review.md](sec-g1-ol-review.md) | **G1-OL（`2c73c65`）SEC 独立复评**（PASS：L3/O-1/O-5/O-6 关闭、O-7 以应用层 NOT POSSIBLE 关闭；10/10、8/8、2/2、11/11、35/35、17/17、15/15、19/19 与 tsc 0 复跑一致；残余 R-1…R-10；四眼窗口不依赖 G1-OL；生产仍 NOT ADMITTED） |
| 2026-12-01 | [d3-production-apply-runbook.md](d3-production-apply-runbook.md) | **D3 生产应用 runbook（PREPARED / NOT RUN）**：`deploy/d3-apply-tenant-config.sh/.mjs`（默认 dry-run、备份、写入、验证、回滚）；当前 v64/代码未部署，preflight `BLOCKED`；授权点/证据/演练计划 |
| 2026-12-01 | [pg-password-rotation-runbook.md](pg-password-rotation-runbook.md) | **PG `POSTGRES_PASSWORD` 轮换 runbook v0.3（PREPARED / NOT RUN；Human 已同意单独窗口，执行未放行）**：v0.2 全部要点（口令生成/传递禁令、依赖服务与更新顺序、备份→`\password`→`.env.prod`→重建→新/旧口令 TCP 验证→读/写探针、旧口令失效确认与副本处置、回滚、AP-1..AP-6、检查清单）+ 05:38Z 二次只读复核（142 MB/69 迁移/168 表、`pg.Pool` 默认、`DATABASE_URL` 未 URL 编码、审计查询 `GET /audit/events` 走 pool 且未认证 401）、**OBS-1** `.env.prod` 01:45Z 整体重写待 AP-1 解释、**OBS-2** 每日 09:00 巡检 cron 与 `.env.prod` 权限方案冲突、单独窗口排期约束（§2.7）、AP-0 执行放行与 G-9/G-10；**不含口令明文、未执行轮换** |
| 2026-12-01 | [2026-12-01-d3-pg-readonly-baseline.md](2026-12-01-d3-pg-readonly-baseline.md) | **D3 + PG 只读基线**：v64 未应用（v63/69 条）、`tenant_config` 不存在、D3 代码未部署、全局 gate off；PG 16.16/`mfg`/scram/`pg_hba`；D3 dry-run 实测（无写入） |
| 2026-12-01 | [d1-3-observability.md](d1-3-observability.md) | **D1-3-OBS**（配置非法不再静默：`relevance.invalidConfig` 随响应/审计回显 + 结构化 WARN；审计 `details.sources` 补来源元数据；Agent/UI 终止性契约；gate 默认关闭、生产未部署） |
| 2026-12-01 | [d3-tenant-config-implementation.md](d3-tenant-config-implementation.md) | **D3 租户级配置覆盖实现/验证**（v64 `tenant_config` + `resolveTenantConfig`：租户 > 全局 > 默认；tenant-a 覆盖可表达、其他租户回落；16+12 测试全绿；**生产未应用、未开启 required、未改 `.env.prod`**） |
| 2026-12-01 | [four-eye-sso-readiness.md](four-eye-sso-readiness.md) | **真实四眼三人 SSO 就绪检查（T5，只读）**：三人 DB 身份/tenant-a/角色与企微可见范围均就绪；`/auth/wecom/login` 302；Console 两页在线但无 URL 路由、未登录仅数据页跳 SSO；实际登录/投票 NOT RUN；遗留 PENDING 审批需窗口前规避 |
| 2026-12-01 | [post-p1-open-items.md](post-p1-open-items.md) | **Post-P1 未完成项清单**（C1/C4、真实四眼、D1-3 生产、D-H、PG 口令、v2 市场链、O-1/5/6/7、残留夹具、P1-C3/C4a/C5/C6；责任/依赖/状态） |
| 2026-12-01 | [four-eye-real-acceptance-card.md](four-eye-real-acceptance-card.md) | **真实四眼验收任务卡**（§3 已更新：B-full 已交付，默认页面点击；保留旧“无 UI”事实为历史注记；E1–E11、开/关窗、回滚；真实投票 **NOT RUN**） |
| 2026-12-01 | [four-eye-identity-00001481-2026-12-01.md](four-eye-identity-00001481-2026-12-01.md) | **`00001481` 身份/角色配置证据（2026-12-01 历史；该账号自 2026-12-02 起为旧账号）**：users active + tenant-a default + listing-reviewer/grant-approver，无 admin；上游企业微信 active；本人 SSO 待完成。当前账号见 [four-eye-account-10043051.md](four-eye-account-10043051.md) |
| 2026-12-01 | [b-full-console-four-eye.md](b-full-console-four-eye.md) | **B-full 交付**：Console SEC 双票审批页 + 固定夹具 Listing 页（`sec-approvals` / `fixture-listing`；vitest 208、浏览器 e2e 26/26、静态部署、回滚包；真实双人投票 NOT RUN） |
| 2026-12-01 | [b-full-console-four-eye-evidence.json](b-full-console-four-eye-evidence.json) | B-full e2e 逐项断言与 API 调用序列（stub 后端，E0；入库 JSON） |
| 2026-12-01 | [post-p1-decisions-2026-12-01.md](post-p1-decisions-2026-12-01.md) | **Post-P1 决策**：残留夹具等自然过期（A）；v2 市场链暂不完成（C）；C1/C4 维持 shadow，属 D2 独立授权 |
| 2026-12-01 | [g1-b-endpoint-audience-registry.md](g1-b-endpoint-audience-registry.md) | **G1-B 实现/测试/设计**（端点受众注册表、默认策略、启动断言；C2/C3/C5 整改关闭 O-3/O-4；生产 NOT ADMITTED） |
| 2026-12-01 | [sec-g1-b-endpoint-audience-registry.md](sec-g1-b-endpoint-audience-registry.md) | **G1-B SEC 独立安全评审**（CONDITIONAL；代码/测试 SIGNED；C1–C5 前置条件与观察项） |
| 2026-12-01 | [sec-g1-b-remediation-review.md](sec-g1-b-remediation-review.md) | **G1-B C2/C3/C5 整改复评**（PASS；O-3/O-4 关闭；O-1/O-5/O-6/O-7 仅观察；C1/C4 NOT RUN） |
| 2026-12-01 | [qa-g1-b-endpoint-audience-registry.md](qa-g1-b-endpoint-audience-registry.md) | **G1-B QA 独立验收**（PASS WITH GAPS；13 套件 182/182、tsc 0；AC7/AC8 NOT RUN；8 项缺口） |
| 2026-12-01 | [p1-ba-kd-v2-activation.md](p1-ba-kd-v2-activation.md) | **v2 工件 Release + tenant-a 真机激活**（Release/Manifest/verify + v2 `704f…` 激活 PASS；Listing/Grant/Session 被四眼人数阻断） |
| 2026-12-01 | [post-p1-execution-evidence.md](post-p1-execution-evidence.md) | **Post-P1 跨期执行证据总表**（§0–§16；§9 B1、§12 C1、§13 D1-3、§14 四眼部署/G1、§15 p1-24、§16 v2 激活；无 §17） |

## Post-P1：2026-11-30

| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-11-30 | [p1-four-eye-deploy-2026-11-30.md](p1-four-eye-deploy-2026-11-30.md) | **四眼生产部署 + 只读验证**（image `1e01f243…`；listing/grant=2；`.env.prod` 未改；真实双人 NOT RUN） |
| 2026-11-30 | [p1-four-eye-approval.md](p1-four-eye-approval.md) | **四眼审批实现/测试**（distinctApprovers、同人第二票 409、SoD 403；10/10；生产部署与真实双人 NOT RUN） |
| 2026-11-30 | [p1-http-runtime-resolve-shadow.md](p1-http-runtime-resolve-shadow.md) | **HTTP Runtime Resolve shadow 验收**（节点 mTLS+RIT PASS；纯 Bearer 被全局受众门阻断 → G1） |
| 2026-11-30 | [g1-runtime-resolve-bearer-gate-review.md](g1-runtime-resolve-bearer-gate-review.md) | **G1 安全评审卡**（全局 Bearer 门 vs resolve 受众；方案 B；生产未部署） |
| 2026-11-30 | [p1-d1-3-relevance-refusal.md](p1-d1-3-relevance-refusal.md) | **D1-3 相关性阈值 + 证据不足拒答**（实现/测试/tenant-a 校准；Human 批准评审准备、暂不批准生产启用） |
| 2026-11-30 | [d1-3-production-review-package.md](d1-3-production-review-package.md) | **D1-3 生产策略评审准备包**（29 条扩展：0.35 误拒答 22.2%、无关 6/6；配置矩阵/Agent 契约/ACL/NO_EVIDENCE/监控回滚；生产未启用） |
| 2026-11-30 | [p1-c1-knowledge-tool-e2e.md](p1-c1-knowledge-tool-e2e.md) | **C1 Knowledge+Tool 同任务真机验收**（测试 RolePackage/Release、Session READY、工具 3 条真实记录、关窗核验） |
| 2026-11-30 | [node-task-0011-build-content-digest-v2.md](node-task-0011-build-content-digest-v2.md) | **节点兼容 BuildArtifact contentDigest v2**（包 1.0.0-p1-24 已构建/上传；节点执行 **SUCCESS**，见 §16 / `p1-ba-kd-v2-activation.md`） |
| 2026-11-30 | [node-task-0011-publish.md](node-task-0011-publish.md) | 0011 发布说明（卡 sha / 包 sha / HTTP 复核） |
| 2026-11-30 | [node-task-0010-knowledge-entry-support.md](node-task-0010-knowledge-entry-support.md) | **节点支持 Manifest KNOWLEDGE Entry**（包 1.0.0-p1-23 已构建/上传；节点执行 **SUCCESS**，见 0011 卡前置与 §15/§16） |
| 2026-11-30 | [node-task-0010-publish.md](node-task-0010-publish.md) | 0010 发布说明（卡 sha / 包 sha / HTTP 复核） |

## Post-P1 计划 / 任务卡（2026-11-27 起）

| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-11-27 | [post-p1-task-cards.md](post-p1-task-cards.md) | **Post-P1 Closure Actions 任务卡**（P1-C1/C3/C4a/C4b/C4c/C5/C6；责任/截止/证据） |
| 2026-11-27 | [post-p1-gap-design.md](post-p1-gap-design.md) | **Post-P1 差异设计**（D3 租户配置、D2 Tool 级 RIT enforce、C1 岗位包、Q4 unlist 窗口） |
| 2026-11-27 | [d2-rit-enforce-staged-plan.md](d2-rit-enforce-staged-plan.md) | **D2 RIT enforce 分阶段方案 v0.1**（S0 shadow → S1 tenant-a/单一 Tool → S3 全局；未执行切换） |
| 2026-11-27 | [d3-acceptance-tenant-config-plan.md](d3-acceptance-tenant-config-plan.md) | **D3 验收租户配置方案 v0.1**（仅 tenant-a `required=true`；优先级/影响面/回滚；**实现已落地**见 `d3-tenant-config-implementation.md`，生产未应用） |
| 2026-11-27 | [post-p1-http-enforce-deferred.md](post-p1-http-enforce-deferred.md) | **HTTP resolve 入口 + PEP enforce 验收（DEFERRED）**（保持 shadow；不阻塞 C1） |
| 2026-11-27 | [p1-retained-test-assets-registry.md](p1-retained-test-assets-registry.md) | **保留测试资产登记**（Listing/Grant/Session/审批；保留至 2026-12-31；处置/复核责任） |

## P1 执行与证据（2026-11-26 ~ 2026-11-27）

| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-11-27 | [p1-3c-grant-knowledge-wiring.md](p1-3c-grant-knowledge-wiring.md) | B2：Grant 第五维 knowledge 接线 + 生产复验 |
| 2026-11-27 | [p1-3b-knowledge-evaluation-gate.md](p1-3b-knowledge-evaluation-gate.md) | Knowledge 评估门实现/部署 |
| 2026-11-27 | [p1-c2-build-artifact-tool-closure.md](p1-c2-build-artifact-tool-closure.md) | BuildArtifact tools 闭包 |
| 2026-11-27 | [p1-buildartifact-knowledge-digest.md](p1-buildartifact-knowledge-digest.md) | BuildArtifact knowledge digest |
| 2026-11-27 | [p1-21-qms-e2e-evidence.md](p1-21-qms-e2e-evidence.md) | QMS 真机 E2E、G1/G2、Listing 下架、QA 复核补充 |
| 2026-11-27 | [p1-21-qms-session-context.md](p1-21-qms-session-context.md) | 节点 QMS TaskRun 会话上下文根因/修复/升级/回滚 |
| 2026-11-27 | [node-task-0007-qms-context-p1-21.md](node-task-0007-qms-context-p1-21.md) | 节点包 1.0.0-p1-21 升级卡（已执行 SUCCESS） |
| 2026-11-27 | [node-task-0006-qms-mcp-enable.md](node-task-0006-qms-mcp-enable.md) | 节点 QMS MCP 启用卡（已执行） |
| 2026-11-27 | [node-task-0009-knowledge-capability.md](node-task-0009-knowledge-capability.md) | 节点 capability `knowledge.reference.v1`（包 1.0.0-p1-22，报告 **SUCCESS**） |
| 2026-11-27 | [p1-20-scenario-b-e2e-execution.md](p1-20-scenario-b-e2e-execution.md) | 场景 B 执行记录（含 BuildArtifact 工具闭包偏差） |
| 2026-11-27 | [2026-11-27-scenario-a-and-tool-v1.0.1.md](2026-11-27-scenario-a-and-tool-v1.0.1.md) | 场景 A adopt + Tool v1.0.1 冻结 |
| 2026-11-27 | [2026-11-27-rit-key-provision.md](2026-11-27-rit-key-provision.md) | RIT 签名密钥 provisioning |
| 2026-11-27 | [2026-11-27-mkt-listing-window.md](2026-11-27-mkt-listing-window.md) | 受控 Listing 窗口记录 |
| 2026-11-26 | [2026-11-26-p1-production-deploy.md](2026-11-26-p1-production-deploy.md) | P1 生产部署 |
| 2026-11-26 | [2026-11-26-p1-real-adapter-deploy-verify.md](2026-11-26-p1-real-adapter-deploy-verify.md) | P1 真实适配器部署/只读验证 |
| 2026-11-26 | [2026-11-26-d1c-node-erp-mcp-disabled.md](2026-11-26-d1c-node-erp-mcp-disabled.md) | D1-C：节点 ERP MCP 停用 |
| 2026-11-26 | [2026-11-26-node-attestation-repair.md](2026-11-26-node-attestation-repair.md) | 节点 attestation 修复 |
| 2026-11-26 | [p1-rollout-plan-d-d-to-d-j.md](p1-rollout-plan-d-d-to-d-j.md) | D-D..D-J 切换计划（含 D-G/D-H 未完成项） |

## P0（二期 P0）

| 日期 | 文档 | 内容 |
|---|---|---|
| 2026-11-25 | [../planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md](../planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md) | P0 结项验收 |
| 2026-11-25 | [../PHASE2-P0-7-真机验收证据-2026-11-25.md](../PHASE2-P0-7-真机验收证据-2026-11-25.md) | P0-7 真机证据包 |

## 节点卡（历史）

- 0001 publish / 0002 包升级修复 / 0003 attestation 修复 / 0004 secrets 迁移 / 0005 RIT / 0006 QMS MCP /
  **0007 QMS 上下文修复（已执行 SUCCESS）**
- 0008 Machine 级 `RESIDENT_CONFIG`（**PARTIAL**：缺 AtStartup/SYSTEM，见未完成项 P1-C3）
- 0009 节点 capability `knowledge.reference.v1`（包 1.0.0-p1-22，报告 **SUCCESS**）
- 0010 节点支持 Manifest KNOWLEDGE Entry（包 1.0.0-p1-23，报告 **SUCCESS**）
- 0011 节点兼容 BuildArtifact contentDigest v2（包 1.0.0-p1-24，报告 **SUCCESS**；v2 激活见 `p1-ba-kd-v2-activation.md`）

## 运行手册（部署/运维）

| 主题 | 文档 |
|---|---|
| 节点任务报告 | [node-task-report-runbook.md](node-task-report-runbook.md) |
| 节点 token/config 卫生 | [node-token-hygiene.md](node-token-hygiene.md) |
| 节点包与 token 退役 | [p1-8b-node-pkg-and-token-retirement.md](p1-8b-node-pkg-and-token-retirement.md) |
| RIT 签发/轮换/撤销 | [p1-7-runtime-identity-runbook.md](p1-7-runtime-identity-runbook.md) |
| Context Provider | [p1-4-context-provider-runbook.md](p1-4-context-provider-runbook.md) |
| Manifest/Knowledge/Context | [p1-5-manifest-knowledge-context-runbook.md](p1-5-manifest-knowledge-context-runbook.md)、[p1-5-scenario-a-knowledge-context-usage.md](p1-5-scenario-a-knowledge-context-usage.md) |
| 市场申请/订阅 | [p1-6-mkt-application-subscription-runbook.md](p1-6-mkt-application-subscription-runbook.md) |
| 旧审批迁移 | [p1-8a-legacy-approval-migration-runbook.md](p1-8a-legacy-approval-migration-runbook.md) |
| RAGFlow 远程/知识 | [p1-13-ragflow-remote-runbook.md](p1-13-ragflow-remote-runbook.md)、[p1-knowledge-ragflow-runbook.md](p1-knowledge-ragflow-runbook.md)、[p1-15-knowledge-adopt-runbook.md](p1-15-knowledge-adopt-runbook.md)、[p1-knowledge-v60-migration.md](p1-knowledge-v60-migration.md) |
| QMS 工具 | [p1-tool-qms-runbook.md](p1-tool-qms-runbook.md) |
| 节点 RIT client | [p1-19-node-rit-client.md](p1-19-node-rit-client.md) |
| P0-7 部署 | [p0-7-deploy-runbook.md](p0-7-deploy-runbook.md) |
| 节点任务卡模板 | [node-task-card-template.md](node-task-card-template.md) |
