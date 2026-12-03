# C1-IMAGE v3 故障注入测试记录

- 日期：2026-12-04（Asia/Shanghai）
- 结论：下面 17 项在本机沙箱达到预期。这不是生产部署，也不是授权 A。
- 执行脚本：[sandbox/run-failure-injection.sh](./sandbox/run-failure-injection.sh)
- 原始日志：[logs/v3-failure-injection/](./logs/v3-failure-injection/)
- 汇总：[logs/v3-failure-injection/results.tsv](./logs/v3-failure-injection/results.tsv)，sha256 `c58704087912774b6077ae3d21a3ccb37642ae667d7c21af44b87ec323821441`

## 环境

Windows 本机，Git Bash（GNU tar 1.35），Docker Desktop 29.9.2。没有 SSH，没有连接生产主机 `10.0.6.185`，没有读写生产 `.env.prod`。

沙箱根在一次运行的临时目录（`logs/v3-failure-injection/lab-path.txt`）。Docker 对象只用 `c1v3lab-governance`、`c1v3lab-governance-1`、`c1v3lab-pg`、网络 `c1v3lab-net`。测试结束已删除这些对象。没有执行 `docker image prune` 或 `docker builder prune`。

本机 Docker Desktop 上原来就有 `deploy-governance-1`、`deploy-postgres-1`、`deploy-nats-1`、`deploy-governance:latest`、`eaagp-governance:c1-56a231b`。测试前后的 inspect 快照相同，`prod-objects-before.txt` 与 `prod-objects-after.txt` 的 sha256 都是 `7dc07fcce2b07b8acff31ca762e2c78f1ded44cab77bb4ca57c33139491bbfdc`。`deploy-governance:pre-c1-56a231b` 测试前后都不存在。

源目录身份是相对路径加文件字节的树哈希，不含目录自己的名字。沙箱旧树哈希：

`9b9eac68ac58becf44f49a4fbf9dcc704f120865a967e41c081dc048184551d6`

这是沙箱夹具，不是生产 `/opt/eaagp/governance` 的哈希。旧夹具标记是 `pre-deploy-92f05d7`。新夹具标记是 `c1-56a231b`。

沙箱镜像 OLD_ID：

`sha256:56eaf9dcbece9799d8ba7cc5b575858994b67b4956e506eed556f9e9b36213d6`

它来自沙箱 Dockerfile 和 `node:22-slim`，不是生产镜像，也不是本地候选 `eaagp-governance:c1-56a231b`。

数据库是单独的 `c1v3lab-pg`（`postgres:16`，端口不发布）。里面是夹具：`schema_migrations` 70 行，max 为 `migration-v64-p1-tenant-config.sql`，v64 行数 1，`tenant_config` 1 行。`.env.prod` 是 46 行占位文本，sha256 `8d5bdc174040571bdc51a382affa3ee9b573e0b29f479386857ae090ee34f4c8`。healthz 使用脚本默认的连续 3 次、间隔 5 秒。FI-11 日志里三次都是 `code=200`。

见证人文件门在 FI-15 / FI-16 由同一测试进程写入。这只证明脚本会在文件缺失或不一致时停。它不是 Kimi worker 的独立见证。

## 结果

旧树哈希下文记为 `OLD_TREE`。OLD_ID 记为 `56eaf9dc…`。

| 编号 | 注入 | 之后的源目录 | 之后的镜像 | 预期 |
|---|---|---|---|---|
| FI-01 | 归档 SHA 配成 64 个 0 | `OLD_TREE` | 无容器 | 正式目录不变。PASS |
| FI-02 | 归档是随机文本，`tar -tf` 失败，未解包 | `OLD_TREE` | 无容器 | 正式目录不变，没有暂存目录。PASS |
| FI-03 | 归档缺少 `audience-registry.ts` | `OLD_TREE` | 无容器 | 暂存目录进 quarantine，正式目录不变。PASS |
| FI-04 | 归档另有顶层 `leak.txt` | `OLD_TREE` | 无容器 | 成员检查在解包前拒绝。PASS |
| FI-05 | 备份路径预先放了一个普通文件 | `OLD_TREE` | 无容器 | 退出码 20，不切换。PASS |
| FI-05b | PATH 上的 `mv` 在目标名为 `governance.bak-*` 时失败 | `OLD_TREE` | 无容器 | 正式目录还在，备份目录没创建。PASS |
| FI-06 | `mv` 在源名为 `governance.new-*` 时失败 | `OLD_TREE` | 无容器 | 退出码 30，旧目录已移回；新树留在 `governance.new-*`。PASS |
| FI-06b | 任何改名为 `governance` 的 `mv` 都失败 | 正式路径不存在；备份树哈希等于 `OLD_TREE` | 无容器 | 退出码 99，`MANUAL_STOP.txt` 已写。PASS |
| FI-14 | 容器里 tmpfs 与 bind mount 的设备号是 141 和 72 | 正式目录换成新树；备份保留旧标记 | 无容器 | 日志有 `CROSS_DEVICE_COPY=yes`，先复制再改名。PASS |
| FI-15 | `C1_REQUIRE_WITNESS_FILE=1` 且不提供见证人文件 | `OLD_TREE` | 容器 ID 仍是 `0ed8987553933a5ba38006ed0a75ebe3de23d07cd0da983db4fce37bd258305d`，镜像仍是 OLD_ID | 退出码 1，未切换。PASS |
| FI-16 | 见证人文件是另一个全零 sha256 | `OLD_TREE` | 仍是 OLD_ID | 退出码 1，未切换。PASS |
| FI-07 | Dockerfile `RUN exit 1` | `OLD_TREE`；新树留在 `governance.failed-fi07`，标记 `c1-56a231b` | 容器镜像与容器 ID 都未变，仍是 OLD_ID | 退出码 40，`ABORT_BEFORE_REPLACE=build_failed`。PASS |
| FI-08 | 镜像构建成功但不含 `audience-registry.js` | `OLD_TREE`；新树留在 `governance.failed-fi08` | 容器未 recreate；`:latest` 被指回 OLD_ID。构建出的新 ID `sha256:720582d4598f9ee5c49222058d9253e5c5b99525e7c3eb06bd74121e62c60e87` 没有装上 | 退出码 40。PASS |
| FI-09 | 好的新源通过了文件检查；`up` 使用发布端口 `70000` 的 compose 文件 | `OLD_TREE`；新树留在 `governance.rolled-new-fi09` | 完整 R4 之后容器镜像回到 OLD_ID | `R4_RESULT=PASS`。PASS |
| FI-10 | 新镜像 `/healthz` 返回 500 | `OLD_TREE`，标记回到 `pre-deploy-92f05d7` | 完整 R4 之后回到 OLD_ID | 日志有 `ACCEPT_FAIL=healthz` 和 `R4_RESULT=PASS`。PASS |
| FI-11 | 直接调用 `rollback-r4.sh`。回滚前 healthz 为 500，容器镜像是 `sha256:cf3eaf79db54d6404a85736cee5fba6c42bb5668b9639b7a0ee76960240db6f0` | 恢复为 `OLD_TREE`；`governance.rolled-new-fi11` 的标记仍是 `c1-56a231b` | `sha256:56eaf9dc…`，status `running`，RestartCount `0`，healthz 三次 200 | 源目录恢复 PASS |
| FI-12 | 与 FI-11 同一次执行，单独核对镜像 | 同 FI-11 | 回滚 tag 与容器镜像都等于 OLD_ID | 镜像恢复 PASS |
| FI-13 | R4 之后执行 `docker compose up -d --build --pull never --force-recreate --no-deps` | 仍是 `OLD_TREE`，磁盘标记 `pre-deploy-92f05d7` | 运行镜像变成 `sha256:6521c6e4b45be9288dd728009fedbad85fd80857b6376974457b6c037d4fa009`。容器内 `marker.txt` 是 `pre-deploy-92f05d7`。`audience-registry.js` 是 `export const marker = "pre-deploy-92f05d7";`，不含 `c1-56a231b`。回滚 tag 仍是 OLD_ID | 再构建没有装回新版本标记。PASS |

FI-11 与 FI-12 的日志 sha256 相同：`f5393f73945a2504e7af8723da6cf45c9ea07e2b08ab33202d66d890cd27dffd`。这是一次 R4，两行断言，不是两次独立回滚。

## 日志 SHA256

| 文件 | sha256 |
|---|---|
| `FI-01.log` | `d3ebe051540c2849cf964bfbfacafdfd7b783e3cfd86ac11c19df274fed5e3c6` |
| `FI-02.log` | `3bfd7166a4590090cf59275fb73caf0c760d7b1d0996cd385a1bed594a25a634` |
| `FI-03.log` | `4159e43f70c21e0ea3cf25eaed4bd873a143457c8b445e1e5826644e68b04e26` |
| `FI-04.log` | `cae57f9cec6a8d7c804308a85de8503e2d2d64bef344f2ce8aa7adc7f965664c` |
| `FI-05.log` | `0c72def7277cbb1ec3cf2e7eb8dcb0bafd26bd4bdc484b3a32fb6213edc0750e` |
| `FI-05b.log` | `6b579cef5f457bdc06dc744909d3ff4dc96c1ab3aa2b918b06734d4d8fff8a09` |
| `FI-06.log` | `1bb5f32c92e9a7af0df3c938a72e4dd59a5c29d837bd379835a2ce0f292f1cde` |
| `FI-06b.log` | `7346b41046ac11ae5723cb50b7c59cfdef6ba88dab9823b5df065494538e9d65` |
| `FI-07.log` | `2ef78dc18287f6c6d094cee4629d1c8cb677aed64a5df610620837a5ad4e14d4` |
| `FI-08.log` | `aacd969db1341096a0c639a40cb1ec8e803f239b100b9be6146aa2ed01e272e4` |
| `FI-09.log` | `7fbcbadbde5a2a617490f08685d6472263f8b548bfc38dcdde2c39570c16966c` |
| `FI-10.log` | `306af5aeaf42ee1867d0a8c981fd20c3f709d37393fffbd2ec3e4b39364c7376` |
| `FI-11.log` / `FI-12.log` | `f5393f73945a2504e7af8723da6cf45c9ea07e2b08ab33202d66d890cd27dffd` |
| `FI-13.log` | `e095fcb0a33ee94dd8b67ac9270bdaf4a711626e834d1828ebea5cf57fdf2394` |
| `FI-14.log` | `a4c6d19cbed07536c9e02fd2de5c0896825a9ec6ba548bf9152f786d6ff6d86b` |
| `FI-15.log` | `9b0b6e71dd4472420638b59037759cc257d7153ad7dabed86777046ab499b2be` |
| `FI-16.log` | `c09179ddc91ef5ea15e941fb21cdce0f9a3033f23affe8a7dc40f58ec6579fac` |

同目录还有 `*.deploy.txt`、数据库初始化输出和前后快照。完整列表在 `logs/v3-failure-injection/sha256-logs.txt`。

## 未跑

生产路径、生产容器、生产数据库、授权 A、授权 B、AC7、enforce、SSH、见证人真人独立核验、QA 审查、SEC 审查：都未跑。沙箱通过不能用来签署授权 A。
