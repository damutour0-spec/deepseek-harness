# E-6 材料包：签署时一并核对的证据索引

- 材料编号：**E-6-PACKAGE-20261208**
- 用途：具名 QA / SEC 在 [`signoff-sheet.md`](signoff-sheet.md) 落笔前，按本索引打开原文。本索引不代替签署，也不给任何一行填「已核对」。
- 基线：本文件随 PR 进入 `feat/eaagp001-ontology-skill`。生成时该分支远端尖端是 **`87d6fe7436d7a22f946e13afa0ec20394ceb92d1`**（2026-12-08 15:11 +0800，合并 PR #13）。
- 另一提交：2026-12-08 的 C1 执行记录、C1 代理复核、B-1 签署单与企业 CA 探针在本地分支 `docs/d-h-erp-ssh-rotation-runbook` 的 **`64c0b117022d12e8f13a3114c5678e00062747b7`**（工作区 `E:\work\deepseek harness`）。生成时这些路径**不在** `87d6fe7` 上。签署人打开 `64c0b11` 或其后内容相同的提交；若提交已变，先对 sha 再签。
- 生产证据在 `10.0.6.185` 的 `/opt/eaagp/evidence/`。本索引不复制服务器文件，不收录私钥、令牌或 `.env.prod` 正文。

「签署时核对」列全部留空。允许填写：`已打开原文`、`与索引不符`、`当时不存在`。不要填写 `PASS`。

## 1. 指定的五项 PR

| ID | 对象 | 位置 | 它能支持的核对 | 它不能支持的结论 | 签署时核对 |
|---|---|---|---|---|---|
| E-PR3 | C1-AC8 非生产回滚演练 | PR [#3](https://github.com/damutour0-spec/deepseek-harness/pull/3)，MERGED `2026-12-03T08:15:22Z`。证据现位于基线 `.tasks/completed/C1-AC8-DRILL/`（由 `fdc84d8` 从 in-progress 归档）。QA 报告提交 `8530c39` | LAB：env 逐字节恢复、`PRINTENV` 从 `enforce` 回到空、探针完成 `rollbackToProbesMs=10895`、迁移 sha 不变、审计只增不删。QA 结论只覆盖这份非生产交付 | 生产 AC8-01/04、生产耗时、生产错误率、生产准入。LAB 空库 `tenant_config=0` 不是生产的 1 行基线 | |
| E-PR23 | C1 候选合入主线与交叉 QA | PR [#23](https://github.com/damutour0-spec/deepseek-harness/pull/23)，MERGED `2026-12-04T05:06:05Z`，合并提交 `e4395b8`。QA 报告在基线 `.tasks/completed/C1-INTEGRATE/qa-review-report.md` | G1-B/G1-OL 与主线的合入关系，以及该次交叉 QA 的范围 | 2026-12-08 的 enforce 切换、AC7 生产十二项、具名 SEC 签署 | |
| E-PR24 | 授权 B 开窗方案与 §9.1 残余正文 | PR [#24](https://github.com/damutour0-spec/deepseek-harness/pull/24)，生成时 **OPEN**。尖端 `6c5e6d22430b21ff79bd6b505f46536339b68f9c`，分支 `damutour0-spec/c1-enforce-prep`。文件 `.tasks/in-progress/C1-ENFORCE/enforce-window-package.md` §9、§9.1；QA 前置复核同提交内的 `qa-prerequisites-review.md`（Kimi，`07f9d02` 起） | AC7 分账、零 DENY 闭环、AC8「目标 + LAB 下界 + 生产观察值」、§9.1 要接受的句子。SEC 栏写的是「七条可执行，不是开窗授权」 | Human 已签署、QA 已具名、窗口已按该方案执行。§9 签名表在该提交仍是空的。该 PR 未合并进 `87d6fe7` | |
| E-PR25 | 2026-12-05 授权 B preflight 停止 | PR [#25](https://github.com/damutour0-spec/deepseek-harness/pull/25)，生成时 **OPEN**。尖端 `cdacfb7bb32279f4030e57322e8dccae24446cb1`。文件 `.tasks/in-progress/C1-ENFORCE/operator-evidence.md` | 当日只读 preflight 停在 §3 之前：未改 `.env.prod`、未备份追加、未重建。停止信号包括过期 RIT、审批计数、`node.win.1` 心跳中断 | 2026-12-08 09:31 的 enforce 切换。两件事不要并成一次窗口。该 PR 未合并进 `87d6fe7` | |
| E-PR26 | preflight 四个停止点的归因 | PR [#26](https://github.com/damutour0-spec/deepseek-harness/pull/26)，MERGED `2026-12-08T01:37:21Z`，合并提交 `b106e44`。基线文件 `.tasks/in-progress/C1-ENFORCE/blocker-analysis.md`（提交 `c2a781c`） | `node.win.1` 当时离线、审批行是过期或终态、RIT-ready 日志在节点侧、匿名 `GET /keys` 的 401 是预期 | 节点此后已恢复、审批 PENDING 在签署当天为 0、AC7 已通过。归因不是恢复记录 | |

## 2. 24h shadow 观测

签核清单要求的连续 24h，在切 enforce 之前没有走完。Human 对例外 E1 的接受只关闭「必须连续 24h」这一项门禁，观测事实仍是 22h 05m 08s。

| ID | 对象 | 位置 | 它能支持的核对 | 它不能支持的结论 | 签署时核对 |
|---|---|---|---|---|---|
| E-SHADOW-DEF | 观测指标与放行门禁的定义 | `64c0b11`：`docs/ops/c1-b-shadow-observation-signoff.md`。基线 `87d6fe7` 上没有该文件 | 门禁原文：连续 24h、回滚演练、SEC 书面允许、变更单。清单上的勾选框在该文件里仍是空的 | 门禁已满足、QA/SEC 已签 | |
| E-SHADOW-DATA | 2026-12-07T03:00:00Z 起的小时快照 | 服务器 `/opt/eaagp/evidence/c1-b-shadow/T0-20261207-1100/hourly/`。仓库侧摘要在 `64c0b11` 的执行记录与 `sec-qa-c1-enforce-review.md` §4 E1 | T0 至 `H22` `2026-12-08T01:05:08Z`，覆盖 **22h 05m 08s（92.0%）**。缺 `H23`/`H24`。复核对 `H22` 末小时做过抽样（心跳 718、max gap 15.032s） | 「24h 观测完成」。不得把事后补写的 `H23E` 拼回窗口 | |
| E-SHADOW-E1 | Human 接受 E1 | `64c0b11` 中记录为提交 `62cff52`：不补 2h shadow、不回滚 shadow、`H23E` 不计入 | 只关闭连续 24h 这一项 | 外溢到 AC7、AC8、B-1 或生产准入 | |
| E-SHADOW-H23E | 封存包被并发写入 | 复核 §5 H-1。`H23E.txt` 已移除，`index.tsv` 恢复到 H22，另有 `INCIDENT-20261208-H23E.md` 与重封的 `SHA256SUMS`。原始 manifest 保留为 `SHA256SUMS.original-broken-20261208` | 重封后 `sha256sum -c` 在复核时为全 OK；`H22` 之前的完整性靠重封和 incident 说明，原封存哈希不能复原 | 原始 manifest 仍可逐字节对上 | |

## 3. 企业 CA 探针

| ID | 对象 | 位置 | 它能支持的核对 | 它不能支持的结论 | 签署时核对 |
|---|---|---|---|---|---|
| E-CA-PASS | `node.win.1` 只读 `GET /healthz` | `64c0b11`：`docs/ops/evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt` 与同目录 `README.md`、`SHA256SUMS` | HTTP 200、TLSv1.3、`TLS_AES_128_GCM_SHA256`、对端 CN `*.lcetron.com`、Issuer `GeoTrust G2 TLS CN RSA4096 SHA256 2022 CA1`、`valid_to=2027-03-20`、`CLIENT_CERT_SENT=true`、`CLIENT_CERT_AUTHORIZED=true`、ERROR none、ELAPSED 90 ms、RESULT PASS。探针脚本 sha256 `2ff406f4…3098` | 精确时分、`PROBE_BODY`、CRL/OCSP、代理终止、证书轮换。这些在 README 里仍是待补或 `NOT RUN`。该次不是 AC7-09 | |
| E-CA-LAB | 探针工具在 LAB test CA 上的 9 个场景 | 同目录 `lab-probe-tests.txt` | T1–T9 的工具行为（含错误 CA、无客户端证书、非 https） | 企业 CA 链。LAB CA 不是企业 CA | |

## 4. 节点恢复记录

两份记录都说当时**没有**把生产节点拉起来。此后 2026-12-08 变更前基线里 `node.win.1` 的 `last_seen` 年龄约 1 秒，那是后来的运行事实，不是这两份记录的执行结果。

| ID | 对象 | 位置 | 它能支持的核对 | 它不能支持的结论 | 签署时核对 |
|---|---|---|---|---|---|
| E-NODE-OFF | 2026-12-05 离线原因 | PR [#27](https://github.com/damutour0-spec/deepseek-harness/pull/27) 已合入基线。文件 `.tasks/in-progress/C1-ENFORCE/node-offline-analysis.md`（`c5043df`） | 生产进程不在；计划任务 `MfgDshNodeAgentResident` 指向实验室 `node-dsh-02` 与 `http://localhost:3000`，不能用来恢复 `node.win.1`。最后心跳 `2026-12-05 05:09:48Z` | 治理面拒绝了心跳或 RIT | |
| E-NODE-INV | 同日恢复盘点 | PR [#28](https://github.com/damutour0-spec/deepseek-harness/pull/28)，MERGED `2026-12-08T01:37:17Z`。基线 `.tasks/in-progress/NODE-RECOVERY/recovery-evidence.md`。远端该提交是 `33656a0`（与本地 `4012ef1` 同树不同提交 sha 的情况，以合并进基线的 `33656a0` 为准） | 材料不齐，**没有**重建 `C:\eaagp`，没有启动 node-agent/resident，没有改计划任务，没有改治理面。缺资源私钥 `key.d21428fa20f92e7c`。08:04Z 的一次心跳没有按 15 秒继续，不能写成已经恢复 | 节点已按该步骤恢复；私钥或证书内容（文件里不收录） | |
| E-NODE-LATER | 2026-12-08 变更前节点仍在心跳 | `64c0b11` 执行记录 §1：`node.win.1` registered/enrolled，`last_seen` 年龄 1s；`dsh.win.1` ready | 切换前这一时刻节点在线 | 该在线是 NODE-RECOVERY 步骤的结果 | |

## 5. 签署页还会打开的相邻证据

这些不在任务点名的四类里，但 AC7/AC8/§9.1 的空栏对得上它们。

| ID | 对象 | 位置 | 它能支持的核对 | 它不能支持的结论 | 签署时核对 |
|---|---|---|---|---|---|
| E-EXEC | C1 enforce 执行记录 | `64c0b11`：`docs/ops/c1-enforce-execution-20261208.md`。服务器 `/opt/eaagp/evidence/c1-enforce/`（复核称 23 个文件，manifest 22 条 `sha256sum -c` 当时全 OK） | 2026-12-08 09:31 CST 追加一行并重建；镜像未变；迁移 70→70；15 分钟观测；回滚脚本未执行 | 具名签署、AC7 PASS、AC8 演练、生产准入 | |
| E-CHG | 事后变更单 | `64c0b11`：`docs/ops/c1-enforce-change-record-20261208.md`，编号 `C1-ENFORCE-20261208-01` | 范围、备份名 `.env.prod.bak-c1-enforce-20261208T012950Z`、sha 前后、角色表。状态 **DRAFT / PENDING SIGNATURE** | 见证人、Human、QA、SEC 已签名 | |
| E-REV | C1 独立 QA+SEC 复核 | `64c0b11`：`docs/ops/sec-qa-c1-enforce-review.md` | 代理结论 **`CONDITIONAL`**。AC7：代理 PASS 7、PARTIAL 1（-07）、NOT RUN 2（-08、-09）、NOT VERIFIED 1（-11）、未满足 1（-01，时点在变更单补制之前）。AC8 未演练 | 把该文的 CONDITIONAL 或其中的 PASS 行抄进签署页结论栏 | |
| E-NEG | AC7-08/09 LAB 负向矩阵 | `64c0b11`：`docs/ops/c1-ac7-negative-matrix.md`。修复提交 `c96a532` | LAB 14/14、0 `KNOWN_GAP`；F1 为 403 `RUNTIME_IDENTITY_TENANT_MISMATCH`；审计 `shadowFolded=false` | 生产 AC7-08/09；enforce 进程内的真实证书握手 | |
| E-READY | AC7/AC8 判据与 SEC 前置 | 基线 `docs/ops/c1-enforce-readiness-package.md` §4、§8 | 十二项与八项的原始期望；§8.3 残余名单；四眼代码路径 §3.4 | §4.1 AC7-12 的「`tenant_config` 仍为 0 行」。生产核对线以变更单为准：迁移 70、`tenant_config` 1 | |
| E-B1-SHEET | B-1 开窗见证人签署单与 E-6 原文 | `64c0b11`：`docs/ops/b-1-witness-signoff-sheet.md` §7、§8 | E-6 = 本窗口豁免具名 QA/SEC，准入前必须补。C-6 是 Human-attested relay，亲笔/企业微信原件待补。签名栏留空 | 「QA/SEC 已签署」。本单 W-0…W-9 与窗口内见证不是同一组编号 | |
| E-B1-REV | B-1 部署前代理复核 | `64c0b11`：`docs/ops/sec-qa-b-1-deploy-review.md` | **`CONDITIONAL`**。C-1…C-9 的口径；QA-1/QA-2、SEC-1/SEC-2 的期望；V9/V10/`T_switch`/日志判据必须按 §6 修正后的句子核对 | 具名 QA/SEC 签署、生产准入、`AUTHZ_PEP_MODE=enforce` 授权 | |
| E-OL | R-3…R-10 原文 | 基线 `docs/ops/sec-g1-ol-review.md` §6。PR #24 的 §9.1 抄有同一张表 | 签署页 §9.1 要接受的句子。R-1/R-2 不在残余内 | 这些残余已经修完，或 O-7 已经实现 | |

## 6. 生产指纹（签署时重取，不要只抄本表）

材料生成时记录在案、签署时仍须当场重算的值：

| 项 | 变更前 | 变更后（2026-12-08 09:31 CST 执行记录） |
|---|---|---|
| `.env.prod` sha256 | `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d` | `b64e2353e3f4fd8842bb50e6e006ae16f3c010ab00ead2436e87297e9eefb688` |
| 行数 | 46 | 47（仅多 `RUNTIME_IDENTITY_MODE=enforce`） |
| 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46` | 同左，未重建镜像 |
| 迁移 / `tenant_config` | 70 / 1 | 70 / 1 |
| compose | `e9bb19f5…6e38`（变更单所引，未改） | 同左 |

若签署当天这些值已经变化，以当天只读输出为准，并在签署页备注写明差异。本表不更新成「当前生产」。
