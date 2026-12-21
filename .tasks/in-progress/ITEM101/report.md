# ITEM101 — task-51 startup-resilience flake

## 范围

- 基线：`origin/feat/eaagp001-ontology-skill` @ `1aeb83f`（先 fetch；远端 tip 没有比这更新的提交）。
- 只改 `node-agent/test/startup-resilience.test.mjs` 和本目录证据。
- 未改产品源码、迁移或契约。未碰生产。这不是准入结论。

## 根因

失败出在测试时序，不是「启动即退出 → 降级 → 周期重试」这条产品路径本身。

1. 「DSH 启动即退出 → 进程不退出、收敛降级并周期重试、日志含可解释原因」把默认 15s、再 5s、再 10s、再 5s 的等待叠在 `timeout: 30000` 里。全量 `node --test` 把 hosted runner 拖慢时，runner 会先杀掉测试，重试和降级断言来不及做完。
2. `spawnAgent` 原来克隆整份 `process.env`。CI 上的 `DSH_TERMINATION_GRACE_MS`（产品默认 10s）、RIT 或 ERP/QMS 探测会拉长每一轮收敛，原来的 10s 重试窗口不够。
3. 「收敛失败」和「保持降级」是两次 `console.error`。管道可能先只送到第一行。原测试一看到「收敛失败」就立刻匹配降级句。本机在改这一处之前连续跑，第 10 轮就这样失败：stderr 里已经有「收敛失败: DSH exited before replying (code 3)」，降级句还没进入缓冲区（393ms）。
4. 清理先发 SIGTERM。产品的优雅退出最长大约是终止宽限再加 2s，再加上 `server.close()` 不等待、启动器临时目录不删。`finally` 会把剩下的测试超时吃掉。

断言成立时，子进程保持存活、日志含 command/cwd/code=3/stderr 摘要、状态进入 drift、同一 artifact 会被再次下载。没有改 `node-agent.mjs`。

## 测试改动

谓词没有放宽，也没有 skip。

- 同一用例里的条件共用 25s 截止时间，测试超时改为 45s。仍然要求 command、cwd、code=3、stderr 摘要、进程存活、收敛失败、保持降级、artifact 下载不少于 2 次、drift 且 `acceptNewTasks=false`、默认没有 debug 日志。
- 降级断言改成两行都出现在缓冲区之后再 `assert.match`。
- 子进程只继承启动 Node/cmd 需要的系统变量，并显式设置 `DSH_TERMINATION_GRACE_MS=400`、`RECONCILE_MS=400`。
- 假 DSH 仍由 `bad-dsh.cmd` / `bad-dsh.sh` 拉起，内部用 `writeSync` 写下原来的 stderr 文本后 `process.exit(3)`。日志里的 command 仍是这个启动器路径。
- 清理改为 SIGKILL、关掉控制面连接，并重试删除临时目录。30s 存活用例仍观察满 30s；心跳新增不少于 20、drift、下载增加都保留。进程若提前退出，等待立刻失败。

## 本机证据

- Node v24.19.0，Windows。
- 只跑「收敛降级并周期重试」：40/40，exit 0。
- 整文件连续 10 轮：10/10，exit 0。每轮约 33.5s，其中包含 30s 存活用例。计数在 `stability-runs.txt`。每轮 spec 写在本机 `run-01.log` 到 `run-10.log`（仓库 `.gitignore` 忽略 `*.log`，不进提交）。
- `node --check node-agent/test/startup-resilience.test.mjs`：exit 0。
- `git diff --check`：exit 0。
- `npm test`（`node-agent`，330 tests）：327 pass / 3 fail，duration 约 38s。3 个失败都在 `test/erp-mcp.e2e.test.mjs`，真实 DSH 报 `sdk-preset/bound` listener failed（task-75 两条、task-78 一条）。该文件未改。同一轮里 9 个 task-51 用例全部通过。

## 未做

- 未合并。等 CI 绿和独立 QA。
- 未改产品行为。
