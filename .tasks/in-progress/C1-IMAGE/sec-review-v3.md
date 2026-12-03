# C1-DEPLOY-V3 SEC 审查意见

- 审查人：Grok SEC（意见层）。Human 最终签核。
- 对象：HEAD `21a1538a370b0fc3b6ded332dc985dc774a9c718`。本工作区分支名是 `c1-v3-sec`，`origin/c1-image` 在审查时指向同一提交。
- 文件：`deploy-package-v3.md`、`rollback-r4.sh`、`switch-source-two-phase.sh`、`deploy-governance-v3.sh`、`c1-v3-lib.sh`、`failure-injection-test-report.md`、`sha256-manifest-v3.txt`、`v2-v3-diff.md`、`sandbox/`。对照了仓库里的 `governance/Dockerfile`、`governance/scripts/migrate-and-start.mjs`、`governance/scripts/migrate-up.mjs`、`governance/db/migrations.mjs`、`governance/src/runtime-identity/pep.ts`、`deploy/docker-compose.prod.yml`。
- 结论：**CONDITIONAL**
- 本意见不签署授权 A，不签署授权 B，不打开 enforce，不把沙箱 PASS 写成生产 PASS。
- 做法：只读。未改文件，未 commit，未 push，未 SSH，未碰生产主机。
- 归档说明：正文是对 21a1538 的审查时点记录。2e33187 已按 git blob 的 LF 重算清单（49/49 自验通过）。残余第 5 条及文中关于清单换行的说明保持原文。

四个脚本和全部故障注入日志的清单 SHA256 等于 HEAD 的 git blob（LF）。`deploy-package-v3.md`、`v2-v3-diff.md`、`failure-injection-test-report.md`、`build-evidence.md` 这四行清单值等于当前工作区的 CRLF 字节，不等于 LF blob。生产主机按 LF 核对四个脚本可以通过。整份清单拿去对 Markdown 时，文档行会对不上。对不上时停止，不要改脚本，也不要跳过脚本那四行。

## 总判

按 `deploy-package-v3.md` §2.3 的示例命令执行时，脚本在源切换失败、构建失败、文件检查失败、替换失败和验收失败之后都不会打印 `DEPLOY_RESULT=PASS`。R4 在动目录和动 tag 之前检查证据、备份哈希、`.env.prod` 和数据库计数，对不上就写 `MANUAL_STOP.txt` 并以 50 退出。新源是改名留在 `governance.rolled-new-*` 或 `governance.failed-*`，删除白名单不包括这些名字。`RUNTIME_IDENTITY_MODE` 在这四个脚本、当前 Dockerfile 和当前 `docker-compose.prod.yml` 里都没有赋值。相对 `92f05d7`，`runtimeIdentityMode()` 仍是未设置时 `shadow`，非法值也回到 `shadow`。

因此不判 BLOCKED，也不判 SIGNED。下面六项目有机制缺口。Human 要把「签核时必须写上的句子」逐条写进签核。只写「同意部署」不够。

## 1. 操作人与见证人

§0.1 写明操作人是 Grok worker，见证人是 Kimi worker，两者不是同一个主体。回滚由 Grok 执行，Kimi 独立核验前置条件和结果，核验失败不得补签。同一 worker 的两个身份、两张任务单或两份报告模拟双人，变更单明文禁止。v2「Lab 里操作和见证是同一 worker」保留在 `deploy-package.md`，v3 写明生产不得沿用，并禁止按 v1/v2 的 §2/§5 执行。

§0.3 的十二项和脚本的关系：

| # | 见证人要独立读到的内容 | 脚本 |
|---|---|---|
| 1 | §0.2 生产基线，含 24 小时审计计数 | 脚本记录镜像、容器 ID、环境哈希、库计数和树哈希。不读 `runtime_audit_event`，不要求见证人的基线文件 |
| 2 | §3 当场 preflight | 脚本不查 break-glass |
| 3 | 归档 SHA256 | 脚本比较操作人导出的 `EXPECTED_SHA256`。没有见证人的第二份归档哈希 |
| 4 | OLD_ID 全文 | 仅当 `C1_REQUIRE_WITNESS_FILE=1` 时，比较 `WITNESS_OLD_ID_FILE` 第一行与当场 inspect |
| 5 | 回滚 tag 等于 OLD_ID | 脚本自己查。没有见证人文件 |
| 6 | 新镜像 ID | 写入 `new-image.txt`。没有见证人文件 |
| 7 | 部署后迁移结果 | 脚本不读容器日志 |
| 8 | healthz | 脚本自己请求连续 3 次 200。没有见证人文件 |
| 9 | `tenant_config` 行数 | 脚本自己 `SELECT count(*)`。没有见证人文件 |
| 10 | `.env.prod` SHA256 | 脚本自己算。没有见证人文件 |
| 11 | 是否触发停止条件 | 靠日志里的 STOP 行。见证人要自己看 |
| 12 | 是否需要 R4 | 靠 `R4_TRIGGER` / `R4_RESULT`。见证人要自己看 |

`deploy-governance-v3.sh` 第 101 行把见证人文件门的默认值写成 0。示例命令导出了 `C1_REQUIRE_WITNESS_FILE=1`。去掉这个变量再跑，脚本在移动源目录之前不做见证人比较。文件门只比较字符串，不看写入者。操作人可以把自己的 inspect 写进 `WITNESS_OLD_ID_FILE`。沙箱 FI-15 / FI-16 就是同一测试进程写这个文件；`failure-injection-test-report.md` 写了这不算 Kimi 见证。生产脚本没有「同一进程自动写两份报告」的路径。残留路径是：不导出该变量，或者操作人自己写见证人文件。

## 2. 回滚权限和边界

`rollback-r4.sh` 在打印 `R4_PRECONDITIONS=PASS` 之前，下列任一项都走 `manual()`：退出码 50，`R4_RESULT=NOT_PASS`，写 `MANUAL_STOP.txt`，不移动目录，不改 tag。

- `old-image.txt` 或 `source-baseline.txt` 不在
- OLD_ID 不是 `sha256:` 加 64 个字符
- 可选的 `EXPECTED_OLD_ID` 与证据不一致
- 回滚 tag 不存在或不等于 OLD_ID
- `backup_integrity` 不是 PASS，备份目录不在，记录的备份哈希不等于切换前树哈希，或当场重算不等于记录
- `.env.prod` 哈希或行数偏离基线
- 数据库快照读不出，或不是 70 / max 为 v64 文件名 / v64 行数 1 / `tenant_config` 1

前置条件通过之后，脚本把正式目录改名为 `governance.rolled-new-$STAMP`，再把备份移回正式路径。两条都要求与 `EAAGP_ROOT` 同一文件系统，否则 `manual()`，此时还没改名。改名失败则退出 99，不继续 `docker tag`。新目录留在 `rolled-new` 路径。`c1_rm_tree_if_safe` 只允许删除 `governance.new-*`、`extract-*`、`.governance.incoming-*`、`quarantine-*`。

恢复后的树哈希必须等于记录的备份哈希，留下的新树哈希还必须和正式目录不同。然后才 `docker tag` 回滚 tag 到 `:latest`，并用 `--no-deps --no-build --pull never --force-recreate`。脚本里没有 build 子命令。healthz、环境哈希、库快照任一项失败都是 `R4_RESULT=NOT_PASS`，退出码 60。部署脚本把 R4 的 0 也当成部署失败：`DEPLOY_FAILED_R4_PASS=1` 然后退出 1。成功回滚不会变成 `DEPLOY_RESULT=PASS`。

和变更单 §6 有一处执行差异。§6 写「`.env.prod` 在窗口内变化」或库计数不符时做完整 R4。代码在验收失败时会调用 R4，而 R4 发现环境或库已经偏离就在移动之前停在人工。此时新容器可能已经在跑，`:latest` 可能已经指向新镜像，源目录也还是新树。退出码非 0 表示自动回滚没有做完。见证人要再 inspect 容器镜像，不能把非 0 理解成已经回到 OLD_ID。这符合「前置条件不足就人工处置」，和 §6 那两行「完整 R4」的字面不完全相同。

构建失败和镜像内文件检查失败走 `abort_before_replace`：新源改名为 `governance.failed-$STAMP`，备份移回，确认容器 ID 和镜像仍是 OLD_ID。`:latest` 若已离开 OLD_ID，只把 tag 指回去，不 recreate。容器已经变了则退出 99。

## 3. 源代码与镜像身份

示例命令把归档 SHA256 钉为 `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36`。变量空着时脚本因 `:?` 直接退出。解包前拒绝绝对路径、`..` 和 `governance/` 以外的成员，解到暂存目录，拒绝符号链接，并检查 Dockerfile、`audience-registry.ts`、`package.json`、`db/`。切换后正式目录的树哈希必须等于暂存哈希。树哈希含相对路径和文件字节，不含目录名、owner、mtime、mode。同一文件系统上的改名不会改变哈希。

相对 `92f05d7`，`governance/db`、`Dockerfile`、`migrate-and-start.mjs`、`migrate-up.mjs`、`docker-compose.prod.yml` 无差异。`migrations.mjs` 以 `schema.sql` 开头、以 `migration-v64-p1-tenant-config.sql` 结尾，`migration-*.sql` 69 条，合计 70。`pep.ts` 有 G1-B 差异；模式函数的默认值没有改。

身份还没有在脚本里全部钉死：

- 示例命令把 `EXPECTED_OLD_ID` 留在注释里。不导出时，部署脚本只做可选的子串检查：`REQUIRE_IMAGE_PREFIX=48684e18` 用的是 `*"$REQUIRE_IMAGE_PREFIX"*`，不是从 `sha256:` 后锚定的前缀。见证人文件只证明两份字符串相同，不证明它们等于窗口开始前双方各自记下的那条生产镜像 ID。完整值门要靠当次命令导出 `EXPECTED_OLD_ID`。
- 部署脚本只要求 OLD_ID 以 `sha256:` 开头。64 字符长度检查在 R4 里。R4 的格式检查是前 8 位十六进制再加长度，不检查后 56 位都是十六进制。tag 对不上时会停在人工。
- 文档里的 governance tree `8641bfde…` 和 commit `56a231b…` 不由脚本重算。`git archive` 不含 `.git`。新源身份靠归档 SHA256。
- 当前 compose 的 governance 服务是 `build: ../governance`，没有 `image:` 键。示例里 `COMPOSE_DIR=/opt/eaagp/deploy` 时，上下文就是被切换的 `/opt/eaagp/governance`。脚本不读取 compose 文件，也不核对 build 上下文。
- 新镜像只检查 `/app/dist/runtime-identity/audience-registry.js` 非空，不核对文件哈希。主机镜像 ID 允许不同于本地 `624862f2…`，包内已经写明。Dockerfile 仍是 `FROM node:22-slim`，构建命令没有 `--pull never`。
- 树哈希用 `sort -z`，脚本不设置 `LC_ALL=C`。部署和回滚的 locale 不同时，同一棵树会得到两个哈希，R4 会把完好备份看成不匹配并停在人工。

切换中的空窗：正式目录改名为备份之后、新目录改名为正式目录之前，进程若被杀掉，正式路径会暂时不存在。部署脚本把非 0 当成不再 build。恢复要靠备份目录，不会自动打上 `MANUAL_STOP`。

## 4. 停止条件

沿示例命令走完失败分支时，没有看到「命令失败后仍进入 `DEPLOY_RESULT=PASS`」的路径。`set +e` 只包住两阶段切换和 R4 的调用，返回码会再判断。切换返回 99 时不 build、不 up。其他非 0 同样不 build。

跨文件系统：设备号不同时先 `cp -a` 再比树哈希，然后在目标文件系统上改名。正式目录和 `EAAGP_ROOT` 不在同一文件系统时，在改名之前退出。FI-14 覆盖了「先复制再改名」。阶段 A 失败时，把暂存目录移进 `quarantine/` 的那次 `mv` 没有做同文件系统检查；这时正式目录还没有动。

仍存在的绕过或缺口：

- 见证人文件门默认关闭。审计计数、break-glass（`RUNTIME_IDENTITY_LEGACY_JWT=allow`、存在 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、`AUTH_DISABLED=true`）、容器内 `printenv RUNTIME_IDENTITY_MODE`、迁移日志原文，都写在 §3/§4.1/§6，执行脚本不查。只跑 §2.3 的命令块时，这些停止条件靠人事前做完 §3。
- `switch-source-two-phase.sh` 在树哈希已经一致之后，若 Dockerfile 或 `audience-registry.ts` 变为空文件，以退出码 30 结束，不把备份移回。30 在「切换失败并已恢复旧目录」时也使用。部署脚本两种 30 都不 build。文档 §2.2 把 30 解释成正式目录已是旧源。哈希一致之后文件又被清空，才会走到这条；正常归档到不了。真走到时，要以目录树哈希判断现场，不能只看退出码。
- 身份不符时有一次 `mv "$official" "$rolled" || true`。这次失败不会被当成成功，随后恢复失败会退出 99。
- 沙箱变量 `C1_INJECT_FAIL` 和 `DEPLOY_UP_COMPOSE_FILE` 在 `C1_SANDBOX` 不是 1 时会拒绝执行。`C1_SANDBOX=1` 拒绝 `/opt/eaagp`、`deploy-governance-1`、`deploy-postgres-1` 和带 `deploy-governance` 的 tag。

## 5. Enforce

四个脚本不写 `RUNTIME_IDENTITY_MODE`，不跑 AC7，不改模式的默认值。Dockerfile 里没有这个变量。当前 `docker-compose.prod.yml` 的 `environment:` 和 `env_file:` 都没有这个键。`runtimeIdentityMode()` 与 `92f05d7` 相同：未设置是 `shadow`，只有字符串 `enforce` 才是 enforce。

G1-B 使全局受众门在 shadow 下也按注册表选择受众。这是 `deploy-package-v3.md` §7 第 1、2 条已经要求 Human 接受的行为，不是把模式写成 enforce。

脚本不回读容器内的 `printenv`。验收可以在模式已经是 `enforce` 时仍打印 `DEPLOY_RESULT=PASS`。能把模式变成 enforce 的剩余路径，是主机上的 compose 文件或 `.env.prod` 里已经有这个键。`.env.prod` 被完整哈希钉住。compose 文件不在归档 SHA256 里，脚本也不哈希它。仓库里的这份 compose 没有该键。见证人要在窗口对主机文件做一次确认。

本意见不授权、也不签核授权 B。

## 6. 环境变量和数据库

四个脚本对 `.env.prod` 只做 SHA256 和行数。对数据库只做四条 `SELECT`：`schema_migrations` 行数、`max(filename)`、v64 行数、`tenant_config` 行数。没有 `INSERT`、`UPDATE`、`DELETE`，没有 `npm run migrate`。切换前、R4 前和成功路径结束前都会比对。部署后还用 `cmp` 比较前后快照。

容器入口是另一条路径。`Dockerfile` 的 `CMD` 是 `node scripts/migrate-and-start.mjs`。每次 `up --force-recreate` 成功，入口都会连接数据库、拿 advisory lock、执行 `CREATE TABLE IF NOT EXISTS schema_migrations`，再跳过已记录的迁移文件。已有 70 行且清单仍停在 v64 时，不会插入新行，也不会写 `tenant_config`。`CREATE TABLE IF NOT EXISTS` 在表已存在时不改行。失败的迁移文件会 `ROLLBACK` 并让进程退出，服务不会起来。

这条入口在故障注入里没有跑。沙箱镜像的 `CMD` 是 `node /app/server.js`。因此沙箱 PASS 没有证明生产入口对真实库是只读的。就这份钉死的归档而言，`db/` 与 `92f05d7` 无差异，预期日志是 `applied=0 skipped=70 total=70`。

若新镜像真的多应用了一条迁移，计数会变，验收会调用 R4，R4 又会因基线不符在改目录之前停下。新容器可能已经通过 healthz 并在服务。shell 本身没有改表。见证人要摘录迁移日志原文；脚本不解析这行字。

`ENV_PROD_PATH` 和 `COMPOSE_ENV_FILE` 在示例里是同一个路径。脚本不检查它们是不是同一个文件。示例之外把哈希检查指到一份副本、把 compose 指到另一份文件，可以让检查和实际注入分开。当次命令应保持示例里的同一路径。

## 故障注入证据

报告写 17 项达到沙箱预期，并写明不是生产 PASS。FI-11 与 FI-12 是同一次 R4。本审查没有重跑沙箱。核对了这些字节：

- 四个脚本及 `logs/v3-failure-injection/` 下清单内日志的 SHA256 与 HEAD blob 一致，包括 `results.tsv` 的 `c58704087912774b6077ae3d21a3ccb37642ae667d7c21af44b87ec323821441`。
- FI-08 日志里构建出的 `sha256:e057d2f5d95570dcb28180fc604a3ab6784cfb5e28d7e601f5d728b32da6dce8` 出现在 `NEW_ID`，随后 `ABORT_BEFORE_REPLACE=image_file_missing`，`LATEST_TAG_AFTER_ABORT` 和 `CONTAINER_IMAGE_AFTER` 都回到 `sha256:56eaf9dcbece9799d8ba7cc5b575858994b67b4956e506eed556f9e9b36213d6`。与报告一致。
- `prod-objects-compare.txt` 为 `PROD_OBJECTS=UNCHANGED`。前后快照 blob 都是 `7dc07fcce2b07b8acff31ca762e2c78f1ded44cab77bb4ca57c33139491bbfdc`。

FI-13 说明 R4 之后若有人再执行 `up --build`，运行镜像会变成新的 ID，磁盘标记仍是旧夹具，回滚 tag 仍是 OLD_ID。v3 的 R4 脚本本身不 build。窗口纪律仍然要禁止不带 `--no-build` 的 up。

## Human 签核时要逐条写上的句子

下面几句不作为可以省略的残余。当次证据对不上，就视为停止条件被跳过，授权 A 的这一次执行不能记为通过。

1. 操作人是 Grok worker，见证人是 Kimi worker。当次部署日志含有 `WITNESS_OLD_ID=MATCH`。Kimi 另交 §0.3 十二项的原始命令输出，包括 24 小时 `runtime_audit_event` 计数和所用的只读 SQL。Grok 自己写入的见证人文件不算双人见证。
2. 当次命令导出了双方分别 `docker inspect -f '{{.Image}}' deploy-governance-1` 得到的同一个 `EXPECTED_OLD_ID`（`sha256:` 加 64 位十六进制）。§2.3 里被注释掉的那一行不算已经设置。
3. 部署和 R4 开始前都执行了 `export LC_ALL=C`。
4. `DEPLOY_RESULT=PASS` 不等于 §4.1 通过。Kimi 另记：容器内 `printenv RUNTIME_IDENTITY_MODE` 为空；迁移日志恰好是 `applied=0 skipped=70 total=70`；§3 的三项 break-glass 与变更单一致。模式已是 `enforce` 时停止并进入人工处置，本签核不打开 enforce，也不标 AC7 PASS。
5. 出现 `MANUAL_STOP` 或 `R4_RESULT=NOT_PASS` 时，以当场的容器镜像 ID 为准。新容器可能仍在运行。新源保留在 `governance.rolled-new-*` 或 `governance.failed-*`，不删除，不 `docker image prune`。
6. Kimi 记录主机 `/opt/eaagp/deploy/docker-compose.prod.yml` 的 SHA256，并确认文件里没有 `RUNTIME_IDENTITY_MODE`。`ENV_PROD_PATH` 与 `COMPOSE_ENV_FILE` 是同一路径。
7. `deploy-package-v3.md` §7 原有 7 条照单接受：受众门在换镜像后立即生效，shadow 下也生效，新增纯 Bearer 放行路径，mTLS 无 RIT 在 shadow 下折叠，只有独立授权 B 才能打开 enforce，授权 A 不是 AC7 PASS，授权 A 不代表运行行为完全不变。

## 可以写入残余接受的内容

- 树哈希不含 owner、mtime、mode。跨设备复制后只比文件字节。
- 主机重建的镜像 ID 可以不同于本地 `sha256:624862f2…`。身份是归档 SHA256 加上窗口里记录的主机镜像全文。基础镜像标签仍是 `node:22-slim`，构建日志里不应出现窗口内重新拉取该基础镜像。
- 见证人文件门不能证明写入者。这一条由上面的第 1 句补上，不单独放过。
- 沙箱没有运行生产入口 `migrate-and-start.mjs`。对当前归档，预期是跳过已记录的 70 个文件。入口仍会连接数据库并执行一次 `CREATE TABLE IF NOT EXISTS schema_migrations`。
- 清单里四份 Markdown 是 CRLF 工作区的哈希。四个脚本的清单值是 LF blob，与 HEAD 一致。执行前只核对四个脚本。Markdown 行对不上 LF 检出时，不要因此更换或跳过脚本。
- 切换成功后、`docker compose build` 之前没有第二次树哈希。示例命令在同一进程里紧接着构建。
- 退出码 30 的两条含义要靠 `RESULT_TOKEN` 和树哈希区分，不能只看数字。

## 仍未执行

生产部署、主机重建、生产 preflight、生产 R4、AC7、enforce、SSH、改 `.env.prod`、写 `tenant_config`、改 `schema_migrations`、Kimi 在生产窗口的十二项核验：都未跑。`deploy-package-v3.md` §9 里的「SEC 审查：NOT RUN」是包内原文；本意见不改那个文件。
