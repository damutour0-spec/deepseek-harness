# C1-IMAGE 部署包 v2 → v3 差异

- v2 原文未改：[deploy-package.md](./deploy-package.md)
- v1 原文未改：[deploy-package-v1.md](./deploy-package-v1.md)
- v2 的 QA / SEC 意见未改：[qa-review.md](./qa-review.md)、[sec-review.md](./sec-review.md)
- v3 变更单：[deploy-package-v3.md](./deploy-package-v3.md)
- 候选不变：tag `c1-56a231b`，commit `56a231b2433bf97aed28130d4c292811149a3532`
- 授权边界不变。授权 A 仍未批准，授权 B 仍未批准，决策仍是 HOLD。

## 源目录切换

v2 §2 先 `mv /opt/eaagp/governance` 到备份，再 `tar -xf` 到 `/opt/eaagp`。归档 sha 不对时不会移动目录；`tar` 成功但关键文件缺失时会把备份移回。`tar` 命令自己非零时，`set -euo pipefail` 会直接退出，正式目录可能已经不在。

v3 先把归档解进 `governance.new-$STAMP`。SHA 不匹配、`tar` 失败、关键文件缺失、顶层成员不是单一 `governance/`、或出现符号链接时，只隔离暂存目录。正式目录在这些检查全部通过之前不会被改名。

切换时如果源和目标不在同一文件系统，v3 先复制到目标文件系统并核对树哈希，再在同一文件系统里改名。v2 把 `mv` 当作始终原子。

备份改名失败，或备份路径已经存在：v3 不切换。新目录改名失败：把备份移回并核对哈希。移回也失败：写 `MANUAL_STOP.txt`，退出码 99，部署脚本不再 build、不再 up。

## R4

v2 §5 只有：

```bash
docker tag deploy-governance:pre-c1-56a231b deploy-governance:latest
docker compose ... up -d --no-deps --no-build --force-recreate governance
```

容器可以回到旧镜像，主机源目录仍是新版本。下一次不带 `--no-build` 的构建会把 `c1-56a231b` 装回去。

v3 的 `rollback-r4.sh` 在动镜像之前核对 OLD_ID 全文、回滚 tag、备份树哈希、`.env.prod` 和数据库快照。然后把新源改名为 `governance.rolled-new-$STAMP` 留证，把备份恢复成正式目录，哈希一致之后才 `docker tag` 并用 `--no-build --pull never --force-recreate`。healthz 要连续 3 次 200。有一项对不上就打印 `R4_RESULT=NOT_PASS`。

构建失败和一次性文件检查失败时，容器还没被替换。v3 只恢复源目录，并把已经被 build 挪走的 `:latest` 指回 OLD_ID，不 recreate。容器 ID 若已经变了，则停止自动处理。

## 人

v2 §0.1 写的是 Lab：操作和见证可以是同一个 worker。v3 生产签核改成操作人 Grok worker、见证人 Kimi worker、回滚执行 Grok worker、回滚结果由 Kimi worker 独立核验。脚本在 `C1_REQUIRE_WITNESS_FILE=1` 时要求见证人文件与当场 inspect 全文一致，否则不切换源目录。同一进程写两份文件不算双人见证。

## 基线

v2 用 `48684e18` 和 `044eb636` 前缀做门。v3 保留这两个前缀作为快停：前缀不对，或出现 `1e01f243`，就停止。最终比较改成完整值。`.env.prod` 的完整 SHA256 是 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行。完整 OLD_ID 不在仓库里，必须在窗口由双方独立 inspect 后写入证据。另外要记录容器 ID、源目录树哈希或 git commit、preflight 时间、以及近 24 小时审计计数和它的 SQL 来源。本包不预填审计数字。

树哈希按相对路径和文件字节计算。备份目录改名不会改变哈希。

## 没有改的部分

- 授权 A 的范围仍是「用 c1-56a231b 的源在主机重建并替换 governance」。
- 授权 B、AC7、enforce 仍独立，且未批准。
- 迁移期望仍是 `applied=0 skipped=70 total=70`，`tenant_config` 仍是 1 行，v64 仍是 1 行。
- 禁止补迁移、清表、`docker save`/scp、`docker image prune`、改 `.env.prod`。
- §7 的受众变化、Shadow 下生效、纯 Bearer 放行、mTLS 无 RIT 折叠，都保留，并写成 Human 必须逐条接受的 7 项。
- 本地候选镜像 digest 没有重算，也没有 push。
