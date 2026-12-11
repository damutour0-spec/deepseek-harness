# PD-RUN-01 / TC-RUN-09 / D-14 S9 执行证据索引（2026-11-13）

本目录只存放 RUN 模块本轮新建证据，不覆盖既有验收文档。时间均为 Asia/Shanghai（UTC+8）。

## 回归日志

| 文件 | 用途 | 结果 |
|---|---|---|
| `baseline-gov-tsc.log` | 改动前 `governance` `tsc --noEmit` | 空文件，exit 0（0 错误） |
| `baseline-gov-test.log` | 改动前 `node --import tsx --test test/*.test.mjs` | **124/124** 通过（约 15:07:30） |
| `baseline-node-agent-test.log` | 改动前 `node --test test/*.test.mjs` | **51/51** 通过（约 15:07:32） |
| `after-gov-tsc.log` | 改动后 tsc | 空文件，exit 0 |
| `after-gov-test.log` | 改动后全量 | **140/140** 通过（含本轮新建 6 项 + 工作区既有未提交项） |
| `after-node-agent-test.log` | 改动后 node-agent | **51/51** 通过 |
| `after-dsh-version.log` | `scripts/assert-dsh-version.mjs` | lock=`0.2.2-rc.1`，upgradePolicy=EXACT_LOCK |

说明：验收记录写的基线是 governance 118/118。改动前在当前工作树实跑已是 **124/124**（工作区已有其他模块未提交测试，本轮未改那些文件）。140 = 当时工作树 134 项既有 + 本轮 `run-tenant-termination.test.mjs` 新增 6 项。此后 AUTO/Manager 可能继续改测试端口或 AUTO 文件，本目录数字以当时实跑为准。

命令（node 固定 `C:\Program Files\nodejs\node.exe`）：

```text
governance: node node_modules\typescript\bin\tsc --noEmit -p tsconfig.json
governance: node --import tsx --test test/*.test.mjs
governance: node --import tsx scripts/assert-dsh-version.mjs
node-agent: node --test test/*.test.mjs
```

## PD-RUN-01 截图

详见 `../pd-run/assets/recapture-20261113/README.md`。脚本：`recapture-pd-run-screenshots.ps1`。