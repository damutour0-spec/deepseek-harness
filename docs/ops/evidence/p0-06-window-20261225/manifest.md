# window1 原始证据归档清单（P0-06-WINDOW-20261225）

- 来源目录：`/opt/eaagp/evidence/P0-06-WINDOW-20261225/`（生产主机 `10.0.6.185`，用户 `cocomao`）
- 拉取方式：只读 SSH（`ls -la` / `stat` / `sha256sum` / `cat`），文本文件经 `scp` 只读下载；未执行任何写操作
- 拉取时间：2026-12-25 10:52–10:56 CST（+08:00）
- 校验方式：远端 `sha256sum` 与本地下载后 SHA-256 逐文件比对一致；脱敏后归档文件的 SHA-256 另列

## 1. 文本证据清单（归档于本目录）

| 文件 | 原件大小 (B) | 归档大小 (B) | 原件 sha256（脱敏前） | 归档 sha256（脱敏后） | 原件 mtime（+0800） | 备注 |
|---|---:|---:|---|---|---|---|
| `preflight.txt` | 473 | 473 | `1e7d38161868f6f14cd4be83816c0c4dbe2052873a8a4c142b222922832d9122` | `1e7d38161868f6f14cd4be83816c0c4dbe2052873a8a4c142b222922832d9122` | 2026-12-25 09:40:19.115095273 | 原件 = 归档 |
| `prod-counts-window.txt` | 221 | 221 | `d4622dfd4392a7b08248cb6f757170ad3d2b4022e964e634006a423274a5a24a` | `d4622dfd4392a7b08248cb6f757170ad3d2b4022e964e634006a423274a5a24a` | 2026-12-25 09:40:19.494090176 | 原件 = 归档 |
| `window-close.txt` | 576 | 576 | `184b75ef596345ce700fea6589a7101b4fa82be9a53e0cf30a6b24b8486d6d3f` | `184b75ef596345ce700fea6589a7101b4fa82be9a53e0cf30a6b24b8486d6d3f` | 2026-12-25 10:02:11.281039563 | 原件 = 归档 |
| `window-deploy.txt` | 193 | 178 | `f5f5c3c846fe34cad359a551c583f4f514fdf8f40493588baa48f3d9df922948` | `ef553b2aaf0dc68667e4ccde34ccb4e2a17300de0d0b1d1ea0aa91d6debd8972` | 2026-12-25 09:44:01.616531911 | 已脱敏：1 处 `[sudo] password for cocomao:` → `[sudo prompt]` |
| `window-dump-meta.txt` | 135 | 135 | `a48bbea5ccb8c02cfe8a8857f7157fe6d58dbe0466f67836f42cb35c04a5f8b2` | `a48bbea5ccb8c02cfe8a8857f7157fe6d58dbe0466f67836f42cb35c04a5f8b2` | 2026-12-25 09:40:28.094975231 | 原件 = 归档 |
| `window-health-wait.txt` | 64 | 64 | `fa9b173839d0223af7a5b0d532c6c8bc9516e6f9960415d0e181c01997a7ee74` | `fa9b173839d0223af7a5b0d532c6c8bc9516e6f9960415d0e181c01997a7ee74` | 2026-12-25 09:44:03.733511098 | 原件 = 归档 |
| `window-migrate-log.txt` | 1902 | 1902 | `c09a5aee04dbff47ebe3e6ce458b53f7cf8f823aaf3890abb51809156b82faa8` | `c09a5aee04dbff47ebe3e6ce458b53f7cf8f823aaf3890abb51809156b82faa8` | 2026-12-25 09:44:04.122507280 | 原件 = 归档 |
| `window-observation.txt` | 2226 | 2226 | `de4ace525ea1e4592fd4612b72a099351e6e424316e5967de9e35dad33d677da` | `de4ace525ea1e4592fd4612b72a099351e6e424316e5967de9e35dad33d677da` | 2026-12-25 10:01:47.610134770 | 原件 = 归档 |
| `window-restore.log` | 0 | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` | 2026-12-25 09:40:31.671927859 | 原件为空（0 字节），SHA-256 为空文件值 |
| `window-restore-timing.txt` | 48 | 48 | `f17d79bb9def69a008e06e8e3cccc28bbe7eb07c4841a064312e596e7220651d` | `f17d79bb9def69a008e06e8e3cccc28bbe7eb07c4841a064312e596e7220651d` | 2026-12-25 09:41:02.788526111 | 原件 = 归档 |
| `window-restore-verify.txt` | 715 | 685 | `465793f4ab17548a03ede01c6af115d9a38d59265007ec24f1c698d9bd2d4fc7` | `48073c25525961d77f65c917460cd875c8f1836d7edee6651d7c854d9e1b8940` | 2026-12-25 09:41:05.454492534 | 已脱敏：2 处 `[sudo] password for cocomao:` → `[sudo prompt]` |
| `window-start.txt` | 288 | 288 | `d6db51b4ce0d4c06775fc739169698bdcc87e37f9305e6711d6c858a3e698789` | `d6db51b4ce0d4c06775fc739169698bdcc87e37f9305e6711d6c858a3e698789` | 2026-12-25 09:44:04.012508359 | 原件 = 归档 |
| `window-verify.txt` | 1516 | 1516 | `66984a56708a5be26b6da1d6e6eaa5e7f80275dd544dbef6a3a643398a74375d` | `66984a56708a5be26b6da1d6e6eaa5e7f80275dd544dbef6a3a643398a74375d` | 2026-12-25 09:44:30.912248953 | 原件 = 归档 |

说明：原件大小 / sha256 / mtime 来自生产主机只读 `stat` 与 `sha256sum`；归档大小 / sha256 为本目录实际文件值。本目录另含 `.gitattributes`（仅约束证据文本保留原始字节与 git 空白检查，不改变证据内容）。

## 2. dump 元数据（不入库）

| 字段 | 值 |
|---|---|
| 文件 | `pre-window-20261225.dump`（远端保留，未下载、未入库） |
| 大小 | **34,129,006 B** |
| sha256 | **`436aac15eaa1c9dfa33cf6725089bcef021aae5cd1008bcc2f1aef6e0490c468`** |
| TOC | **987** |
| 创建时间（证据记录） | 2026-12-25T01:40:26Z（`window-dump-meta.txt`） |
| mtime（只读 `stat`） | 2026-12-25 09:40:26.467996863 +0800 |
| 权限 / 属主 | `644` / `cocomao:cocomao` |

## 3. 脱敏与敏感信息检查

- 脱敏仅作用于 `window-deploy.txt`（1 处）与 `window-restore-verify.txt`（2 处）：将 sudo 提示行前缀字面量 `[sudo] password for cocomao:` 替换为 `[sudo prompt]`；其余字节保持原样（文件仍为 UTF-8 无 BOM、LF 换行）。
- 已逐文件检查全部文本证据：无真实口令、token、私钥、证书、连接串凭据；`[sudo] password for cocomao:` 仅为 sudo 提示文本，不含实际口令。
- 未将 34 MB 原始 dump 纳入仓库：仅记录 size / sha256 / TOC / mtime 元数据，dump 原件保留在生产证据目录作为窗口前回滚点。
