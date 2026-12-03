# C1-DEPLOY-V3 QA 审查报告（Kimi QA，独立于 Grok 开发）

- 结论：**PASS**（初审 CONDITIONAL PASS 的唯一条件 P2-1 已在 `2e33187` 修复并经 QA 复验关闭，见文末「复审记录」）
- 日期：2026-12-04（Asia/Shanghai）
- 审查人：Kimi QA worker（独立于 v3 开发 Grok worker）
- 对象：worktree 分支 `c1-image`（HEAD `21a1538a370b0fc3b6ded332dc985dc774a9c718`，PR #6）内 `.tasks/in-progress/C1-IMAGE/` 的 v3 交付物：`deploy-package-v3.md`、`switch-source-two-phase.sh`、`deploy-governance-v3.sh`、`rollback-r4.sh`、`c1-v3-lib.sh`、`failure-injection-test-report.md`、`sha256-manifest-v3.txt`、`v2-v3-diff.md`、`sandbox/`
- 方法：只读静态审查 + 本机沙箱动态复验。**未 SSH 生产、未修改任何生产对象、未触碰本机 `deploy-*` 容器与 `eaagp-governance:c1-56a231b` 镜像**（复跑前后 docker 对象快照一致）。
- 条件：修复 P2-1（证据清单行尾来源混杂 + 脚本未钉 LF）后可转为 PASS；修复只需重新生成清单与 `.gitattributes`，不需要改动四个部署脚本逻辑，也不需要重跑全部故障注入。

## 审查边界声明

- Human 指令书原文不在仓库内。本报告按调度任务书中的 §8.3 五点要求逐项审查；§4.3 的 10 个失败场景按 `deploy-package-v3.md` §6 停止点表与 §2 步骤重建（映射见第 2 节），10 项均能一一对应到脚本处置与沙箱证据。若指令书原文另有第 11 个场景，本报告不覆盖（见 P3-6）。
- 沙箱 PASS 不是生产 PASS。本报告不构成授权 A，也不构成授权 B。决策仍为 HOLD。

## 逐项审查（指令书 §8.3）

### 1. 脚本执行顺序：两阶段切换与跨文件系统原子性 —— 通过

`switch-source-two-phase.sh` 的顺序严格为「暂存 → 验证 → 切换」：

- 阶段 A 只做只读与暂存写：记录切换前树哈希/git commit（`switch-source-two-phase.sh:56-59`）→ 校验归档 sha256 全值（:65-70）→ `tar -tf` 成员白名单检查（拒绝绝对路径、`..`、反斜杠、非 `governance/` 前缀，:72-74 与 `c1-v3-lib.sh:138-164`）→ 解到 `extract-$STAMP` 暂存（:76-80）→ 顶层唯一性检查（:82-85）→ 关键文件非空（Dockerfile / audience-registry.ts / package.json / db/，:92-97）→ 符号链接拒绝（:99-101）→ 记录暂存树哈希。任一失败走 `phase_a_fail`：清理/隔离暂存、打印 `RESULT_TOKEN=OFFICIAL_UNCHANGED`、退出 10，**正式目录全程不被改名**。
- 阶段 B 才动正式目录：备份路径已存在则退出 20 不切换（:109-113）；跨文件系统时先 `cp -a` 到目标文件系统 `.governance.incoming-$STAMP` 并重算树哈希，一致后才允许 rename（:115-138），**不把跨设备 mv 当原子操作**；正式目录不在 `EAAGP_ROOT` 同文件系统时拒绝移动（:140-144）；`mv` 正式目录到备份后立即重算哈希，不一致则移回并退出 20（:158-189）；新目录 rename 失败则移回备份并校验移回哈希，移回也失败写 `MANUAL_STOP.txt` 退出 99（:191-208）；切换后正式目录树哈希必须等于暂存哈希（:210-223）。
- 动态证据：FI-01/02/03/04（阶段 A 失败正式目录不变）、FI-05/05b（备份失败不切换）、FI-06（切换失败恢复旧目录）、FI-06b（恢复失败 MANUAL_STOP）、FI-14（tmpfs 与 bind mount 设备号 141/72 真实跨文件系统，`CROSS_DEVICE_COPY=yes`，先复制校验再改名）。QA 复跑全部 PASS（见第 6 节）。

### 2. 失败路径：10 个失败场景的处置与可证明性 —— 通过

按 §6 停止点表重建的 10 个场景，每个都有脚本处置 + 沙箱证据，「正式源目录不变 / 恢复旧目录」均以树哈希全值证明：

| # | 场景 | 脚本处置 | 沙箱证据 | QA 复跑 |
|---|---|---|---|---|
| 1 | 归档 sha 不匹配 | 阶段 A 退出 10，正式目录不变 | FI-01：SHA_BEFORE=SHA_AFTER=`9b9eac68…` | PASS |
| 2 | tar 列出/解包失败 | 阶段 A 退出 10，正式目录不变，无暂存残留 | FI-02：同上，无 `extract-*`/`governance.new-*` | PASS |
| 3 | 暂存缺关键文件/结构异常 | 暂存进 quarantine，正式目录不变 | FI-03（缺 audience-registry.ts）、FI-04（顶层 `leak.txt` 解包前拒绝） | PASS |
| 4 | 旧目录备份失败 | 不切换，退出 20 | FI-05（备份路径已存在）、FI-05b（mv shim 注入失败） | PASS |
| 5 | 新目录切换失败 | 备份移回，退出 30，`SOURCE_RESTORED` | FI-06：恢复后树哈希=`9b9eac68…`，新树留在 `governance.new-fi06` | PASS |
| 6 | 切换失败且恢复失败 | `MANUAL_STOP.txt`，退出 99，禁 build/up | FI-06b：正式路径缺失、备份树哈希=`9b9eac68…`、证据文件已写 | PASS |
| 7 | 新镜像构建失败 | 新源移 `governance.failed-$STAMP` 留证、备份恢复、`:latest` 指回 OLD_ID、不 recreate，退出 40 | FI-07：`ABORT_BEFORE_REPLACE=build_failed`，容器 ID/镜像不变 | PASS |
| 8 | 一次性文件检查失败 | 同 7 | FI-08：新 ID `e057d2f5…` 未装上，`:latest` 指回 `56eaf9dc…` | PASS |
| 9 | 容器替换（up）失败 | 完整 R4 | FI-09：`R4_TRIGGER=compose_up_failed`→`R4_RESULT=PASS` | PASS |
| 10 | 部署后验收失败 | 完整 R4 | FI-10：`ACCEPT_FAIL=healthz`→`R4_RESULT=PASS` | PASS |

补充：`deploy-governance-v3.sh` 对切换退出码的分支（:216-227）保证非 0 不 build、不 up，99 直接人工处置。所有「不变/恢复」结论在日志里都是 64 位树哈希全值比较，不是前缀。

### 3. R4 —— 通过

- **同时恢复旧镜像与可再构建源目录（§3.2 目标）**：`rollback-r4.sh` 先把新源改名 `governance.rolled-new-$STAMP` 留证（不删除），再把备份恢复为 `/opt/eaagp/governance` 并校验树哈希等于 `backup_sha256`（:145-167），然后才 `docker tag` 回滚 tag→`:latest` 并核验 tag 后 ID 仍是 OLD_ID（:191-196），最后 `up -d --no-deps --no-build --pull never --force-recreate`（:198-205）。§5 第四步 11 项验收（源树哈希、源 sha、OLD_ID、回滚 tag、容器镜像、running、RestartCount=0、healthz 3×200@5s、.env.prod、tenant_config、schema_migrations）全部在脚本内逐项断言，任一不过打印 `R4_RESULT=NOT_PASS`。
- **四步顺序（§3.4）**：确认条件 → 恢复源目录 → 恢复旧镜像 → 同时验收，脚本顺序与之一致，且源目录恢复先于任何镜像/容器操作。
- **防 `compose up --build` 重引入（§3.5）**：R4 把旧源恢复到正式路径后，即使再构建也只会构建旧源。FI-13 直接证明：R4 后 `docker compose up -d --build --force-recreate`，运行镜像变为新 ID，但容器内 `marker.txt` 与 `audience-registry.js` 均为 `pre-deploy-92f05d7`，**不含 `c1-56a231b`**，回滚 tag 仍是 OLD_ID，源树哈希仍是 `9b9eac68…`。QA 复跑 FI-13 独立重现（重建镜像 `4d16a4a4…`，标记同样为旧版）。`rollback-r4.sh` 全文无 build 子命令，up 必带 `--no-build --pull never`。
- **前置校验失败进人工处置而非硬滚**：11 项前置（old-image.txt、source-baseline.txt、OLD_ID 为 sha256+64hex、EXPECTED_OLD_ID、回滚 tag 存在且等于 OLD_ID、备份完整性记录 PASS、备份目录存在、备份记录哈希与切换前一致、备份现算哈希一致、.env.prod 全值与行数、数据库四项计数）全部位于任何 `mv`/`docker tag` 之前（:67-132），失败走 `manual()`：写 `MANUAL_STOP.txt`、退出 50、零变更。QA 额外动态验证 3 个变体（QA-EXTRA-R4PRE，见第 6 节）：回滚 tag 缺失 / tag 指向错误镜像 / 备份树被篡改，均退出 50、`R4_RESULT=NOT_PASS`、正式目录树哈希不变、无 `rolled-new` 产生。

### 4. 部署后验收与 §0.2 完整基线证据 —— 通过（附 P3 观察）

- 脚本门全部使用完整值：OLD_ID 必须 `sha256:`+64hex（`deploy-governance-v3.sh:71-77`）、`EXPECTED_OLD_ID` 全值相等（:96-99）、见证人文件全值相等（:101-112）、`.env.prod` 64 位 sha + 46 行（:114-121）、数据库 70 / `migration-v64-p1-tenant-config.sql` / v64=1 / `tenant_config`=1（:123-131）。`REQUIRE_IMAGE_PREFIX`/`REJECT_IMAGE_PREFIX` 只作快停（:79-95），最终比较是全值，符合 §0.2/§0.3。
- 部署后验收（:266-305）：容器镜像等于新 ID、running、RestartCount=0、healthz 连续 3 次 200（间隔 5s，`c1-v3-lib.sh:210-240`）、.env.prod 与数据库快照前后不变，任一失败 `do_r4`。
- R4 的验收同样全值（`rollback-r4.sh:207-252`）。
- 观察（非阻断）：§4.1 中「迁移日志恰好 `applied=0 skipped=70 total=70`」「`RUNTIME_IDENTITY_MODE` 为空」「G1B_CODE=yes」「启动无注册表断言错误」四项是窗口人工检查，不在脚本验收内；脚本 `DEPLOY_RESULT=PASS` ≠ §4.1 全部通过。部署包把 §4.1 列为窗口检查表，分工一致，但操作端不得把脚本 PASS 当作 §4.1 完成（P3-3）。「近 24 小时 `runtime_audit_event` 计数」为变更单人工门，脚本不强制（P3-4）。

### 5. 测试证据质量与可复现性 —— 通过

- `failure-injection-test-report.md` 每项有：编号（FI-01…FI-16 含 05b/06b）、环境（Windows / Git Bash GNU tar 1.35 / Docker Desktop 29.9.2，与本机一致）、前后身份（树哈希与镜像 ID 全值）、注入方式、预期与结果、日志文件与逐日志 sha256；汇总 `results.tsv` 的 sha256 与清单一致。FI-11/FI-12 为同一次 R4 的两行断言，报告如实披露，未冒充两次独立回滚。见证人文件门「同一进程写两边不算双人见证」亦如实标注。
- 抽查日志与报告一致：FI-07（`ABORT_BEFORE_REPLACE=build_failed`、`:latest` 指回、容器不变）、FI-08（新 ID `e057d2f5…` 未装上，与 21a1538 更正一致）、FI-09（`SANDBOX_UP_FILE` 注入坏端口→完整 R4 PASS）、FI-10（healthz 500→`ACCEPT_FAIL=healthz`→R4 PASS）、FI-11（回滚前 500/新镜像，回滚后 OLD_ID/running/RestartCount=0/3×200）、FI-13（见 §3.5）、FI-14（dev 72/141 真实跨设备）。
- **QA 独立复跑**：将交付物复制到 `%TEMP%\c1v3-qa-rerun\`（不触碰 worktree 证据），脚本转为 LF（与 git blob 一致）后运行官方 `sandbox/run-failure-injection.sh` 全套：**18/18 PASS，FAIL_COUNT=0，PROD_OBJECTS=UNCHANGED**。确定性身份与归档完全一致：OLD_TREE=`9b9eac68ac58becf44f49a4fbf9dcc704f120865a967e41c081dc048184551d6`、ENV_SHA=`8d5bdc174040571bdc51a382affa3ee9b573e0b29f479386857ae090ee34f4c8`。沙箱 OLD_ID 与归档不同（`8e020c7a…` vs `56eaf9dc…`），属预期（镜像构建含时间戳，报告未声称跨次构建 ID 相同）。重点项 FI-13（回滚后再 build 不引入 `c1-56a231b`）复跑确认真实。

## 缺陷清单

### P0

无。

### P1

无。

### P2

- **P2-1（已关闭，见文末复审记录）`sha256-manifest-v3.txt` 行尾来源混杂，且部署脚本未钉 LF，清单在任何单一标准检出下都无法整体通过校验。** 实证（本 worktree，HEAD=21a1538）：4 个 .md 条目（deploy-package-v3 / v2-v3-diff / failure-injection-test-report / build-evidence）记录的是 **CRLF 内容** 的哈希（与 Windows autocrlf 工作区文件一致，与 git blob 不一致，例：deploy-package-v3.md 清单 `2ac200fe…` = CRLF 工作区，blob LF 为 `8cece603…`）；45 个脚本/日志条目记录的是 **LF 内容** 的哈希（与 git blob 一致，与 CRLF 工作区不一致，例：c1-v3-lib.sh 清单 `f3f25c1f…` = blob，CRLF 工作区为 `22937d8d…`）。后果：(a) Linux LF 检出下 4 个 .md 全部 mismatch，Windows autocrlf 检出下 45 个脚本/日志全部 mismatch，`sha256sum -c` 在任何标准检出下都失败；(b) 仓库 `.gitattributes` 只对 `deploy/*.sh` 钉 `eol=lf`，`.tasks/in-progress/C1-IMAGE/*.sh` 无保护——若脚本经 Windows autocrlf 检出再传生产主机，哈希门会停（fail-closed，方向安全）且 CRLF 脚本在 Linux bash 下本不可执行；(c) 清单文件本身在 CRLF 检出下带 `\r`，`sha256sum -c` 无法直接消费。缓解事实：生产门只比对四个脚本，其清单值与 git blob（LF）一致，Linux 主机正常 clone 可通过（QA 已实测 LF 转换后四个脚本全部 MATCH）；未发现不安全路径。修复要求（授权 A 窗口前必须完成）：为 `.tasks/**/*.sh`（或本目录）加 `.gitattributes` `text eol=lf`；以 git blob 为准重新生成 `sha256-manifest-v3.txt`（`git show`/`git archive` 内容计算）；重新生成后用 `sha256sum -c` 在干净 LF 检出整体自验一次并留证据。

### P3

- **P3-1** `switch-source-two-phase.sh:225-229` 切换后关键文件复查失败时退出 30，但此刻正式目录是新树（备份仍在 `.bak`），退出码 30 的语义（`SOURCE_RESTORED`）与该路径实际状态不符，且未打印 `RESULT_TOKEN`。该路径被 :210-223 的哈希相等断言遮蔽（post_sha==stage_sha 时关键文件必然存在），实际不可达，属纵深防御代码的语义瑕疵。
- **P3-2** `switch-source-two-phase.sh:214-222` 身份不符后的恢复路径未像 :198-204 那样重算恢复后哈希（可由「备份在 :158-163 已校验 + 同文件系统 rename 不改内容」传递保证，仅不对称）；`deploy-governance-v3.sh:173-183` 的 `abort_before_replace` 硬编码 `governance`/`governance.bak-c1-image-$STAMP`，未复用 `OFFICIAL_NAME` 参数化（生产与沙箱均用默认值，无实际影响）。
- **P3-3** §4.1 的迁移日志行、`RUNTIME_IDENTITY_MODE` 为空、G1B_CODE、启动日志断言为窗口人工项，不在脚本验收内；建议在窗口检查单上显著标注「脚本 PASS ≠ §4.1 完成」，或后续把迁移日志 grep 纳入脚本验收。
- **P3-4** 「近 24 小时 `runtime_audit_event` 计数」仅靠变更单人工记录，无脚本强制；与 §0.2 设计一致，提示见证人此项必须独立读数。
- **P3-5** R4 在源目录恢复之后失败的 `not_pass` 路径（退出 60）只打印 `R4_RESULT=NOT_PASS`，不写 `MANUAL_STOP.txt`；此刻状态为「源=旧、容器=新」的混合态，需人工继续处置，建议在包内明示退出 60 同样需要人工接管。
- **P3-6** Human 指令书（v3  rework 依据）未归档进仓库，§3.2/§3.4/§4.3/§8.3 的逐字核对只能依赖调度转述；建议归档指令书原文以便后续审查逐条对照。
- **P3-7** `c1_tree_sha256` 的 `sort -z` 未钉 `LC_ALL=C`，跨 locale 排序理论上可影响哈希；窗口内比较均为同机同时，无实际影响，建议钉 locale 以消除环境敏感性。

## 复验证据（QA 产生）

| 项 | 值 |
|---|---|
| 复跑位置 | `%TEMP%\c1v3-qa-rerun\C1-IMAGE`（worktree 证据未动；脚本转 LF 后与清单四条目全部 MATCH） |
| 全套故障注入 | 18/18 PASS，`FAIL_COUNT=0`，`PROD_OBJECTS=UNCHANGED`，LAB=`%TEMP%\c1v3-PRlEDA` |
| 确定性身份 | OLD_TREE `9b9eac68…` 与 ENV_SHA `8d5bdc17…` 与归档逐字一致 |
| FI-13 复跑 | 重建镜像 `4d16a4a4…`，容器标记 `pre-deploy-92f05d7`，JS 不含 `c1-56a231b`，回滚 tag=OLD_ID |
| QA-EXTRA-R4PRE | 3 变体（tag 缺失 / tag 错误 / 备份篡改）均退出 50、`R4_RESULT=NOT_PASS`、`MANUAL_STOP.txt` 已写、正式树哈希不变、零 docker 残留 |
| 本机生产侧对象 | 复跑前后 `deploy-governance-1`/`deploy-postgres-1`/`deploy-nats-1`/`deploy-governance:latest`/`eaagp-governance:c1-56a231b`（`624862f2…`）不变，`deploy-governance:pre-c1-56a231b` 复跑前后均不存在 |

## 转为 PASS 的条件

1. ~~修复 P2-1~~ **已修复并复验通过（`2e33187`，见下方复审记录）。**
2. P3 各项不阻断，由 Manager 决定是否纳入窗口检查单或后续包修订。

## 复审记录（2026-12-04，修复提交 `2e33187`）

修复内容：`.gitattributes` 新增 7 条作用域规则（`.tasks/**/*.sh`、清单本身、四份 v3 文档、`logs/v3-failure-injection/**`，均 `text eol=lf`）；`sha256-manifest-v3.txt` 仅改写 4 个 .md 条目为 git blob 的 LF 哈希。提交只触及这 2 个文件。

QA 复验（本机，core.autocrlf=true）：

| 检查 | 结果 |
|---|---|
| 清单 49 条目 vs `2e33187` git blob 逐一重算 | **49/49 一致**（4 个 .md 新值 `8cece603…`/`6ae695cb…`/`21a1f2e0…`/`311508ff…` 即 blob LF 哈希；45 个脚本/日志条目未变） |
| 干净 worktree 检出 `2e33187` 后 `sha256sum -c sha256-manifest-v3.txt` | **49/49 OK**，脚本/文档/日志检出均为 LF |
| eol 保护波及面 | `.tasks` 下除 C1-IMAGE 外无其他 `.sh`；全仓库 `git add --renormalize` 实测：唯一被标记的 `console/src/components/platform/OntologyWorkspace.tsx` 在修复前 `21a1538` 上同样被标记（其 blob 本身 CRLF），与本次修复无关；既有 `deploy/*.sh`、ontology 夹具规则未改 |
| 部署脚本与证据未变 | `21a1538→2e33187` 在 C1-IMAGE 内仅清单 4 行变化；四个被门控脚本条目仍为 `f3f25c1f…`/`4fb9a047…`/`d048a188…`/`80b8871f…` |

**P2-1 关闭。** 四项脚本哈希门、两阶段切换、R4、故障注入证据的结论维持不变。P3-1…P3-7 保留为不阻断观察项。

**最终结论：PASS（QA 侧）。** 本结论不构成授权 A 或授权 B；SEC 审查（Grok SEC）在本文归档时仍在进行，决策门需 QA 与 SEC 双双通过，当前仍为 HOLD。

## NOT RUN（本 QA 未执行）

生产部署、SSH、授权 A/B、AC7、enforce、生产 preflight、见证人真人独立见证、SEC 审查：均 NOT RUN。本报告只覆盖 v3 交付物的静态正确性与本机沙箱证据真实性。
