# P0-06 window1 原始证据归档（2026-12-25）

本目录为 A/C 只读复核所归档的 window1 原始证据副本，来源为生产主机只读证据目录。

## 1. 来源与拉取方式

- 来源目录：`/opt/eaagp/evidence/P0-06-WINDOW-20261225/`
- 主机 / 用户：`10.0.6.185` / `cocomao`（SSH 私钥 `~/.ssh/eaagp_deploy`，仅本地使用，未入库）
- 拉取方式：**只读 SSH**——远端仅执行 `ls -la`、`stat`、`sha256sum`、`cat`；文本文件通过 `scp` 只读下载。未执行 sudo 写操作、docker 变更、DB 写入、文件修改/删除、重启或任何生产变更。
- 拉取时间：2026-12-25 10:52–10:56 CST（+08:00）。
- 适用范围：本目录只归档文本证据与 dump 元数据；`pre-window-20261225.dump` 为 34,129,006 B 二进制 dump，**未下载、未入库**。

## 2. 目录内容

- 原始文本证据 13 个：`preflight.txt`、`prod-counts-window.txt`、`window-start.txt`、`window-deploy.txt`、`window-dump-meta.txt`、`window-health-wait.txt`、`window-migrate-log.txt`、`window-verify.txt`、`window-restore-timing.txt`、`window-restore-verify.txt`、`window-restore.log`（原件为空，0 字节）、`window-observation.txt`、`window-close.txt`
- `manifest.md`：逐文件原件（脱敏前）与归档后（脱敏后）SHA-256、大小、mtime，以及 dump 元数据（size 34,129,006 / sha256 `436aac15…` / TOC 987）
- `README.md`：本说明
- `.gitattributes`：仅用于证据文本保留原始字节（`-text`）并避免 `git diff --check` 对原始证据自带格式的误报，不改变证据内容

## 3. 脱敏说明

- `window-deploy.txt`（1 处）与 `window-restore-verify.txt`（2 处）含 sudo 提示行前缀 `[sudo] password for cocomao:`，归档时统一替换为 `[sudo prompt]`。
- 该提示行不含真实口令；其余内容保持原样（UTF-8 无 BOM、LF 换行）。
- 已检查全部文本文件：无真实密码、token、私钥、证书或连接串凭据。
- 脱敏前后的 SHA-256 与大小分别记录于 `manifest.md`，便于核对原件与归档件。

## 4. dump 未入库原因

- `pre-window-20261225.dump` 大小 34,129,006 B，为 `pg_dump -Fc` 二进制归档，不适合（也无需）纳入 git 仓库。
- 本目录仅记录其元数据：size、sha256、TOC 987、mtime（见 `manifest.md` 与 `window-dump-meta.txt`）；原件保留在生产证据目录，作为 window1 窗口前回滚点（sha256 `436aac15eaa1c9dfa33cf6725089bcef021aae5cd1008bcc2f1aef6e0490c468`）。

## 5. 口径与边界

- 本归档仅用于 A/C 只读复核与证据留存，不构成 M3 或生产准入声明，也不改变任何生产配置/数据。
- `window-restore-timing.txt` / `window-restore-verify.txt` 对应窗口前备份（migrations 70 / v64）的隔离恢复；window1 后当前状态（88 / v82）的隔离恢复另见 `docs/ops/r4-current-restore-20261225.md`（32.30s）。
- 复核结论见 `docs/ops/p0-06-window-ac-review-20261225.md`。
