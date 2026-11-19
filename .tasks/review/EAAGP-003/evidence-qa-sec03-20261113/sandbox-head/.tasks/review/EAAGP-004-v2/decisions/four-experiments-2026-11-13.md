# D-1「每任务一个独立 DSH 进程」四项实测报告（T-1～T-4）

- 文档状态：`CONFIRMED`（Human 2026-11-13 确认）— 实测记录，不含生产实现授权
- 日期：2026-11-13（Asia/Shanghai）
- 依据：[experiment-plan-2026-11-13.md](./experiment-plan-2026-11-13.md)、[h12-h13-execution-and-review-gate.md](./h12-h13-execution-and-review-gate.md)
- Owner：RUN（PD）＋本机 Windows 环境
- 边界：只做实测；**未改生产代码/契约/注册表**；未 commit/push；实验脚本在 `.tmp/exp-d1-20261113/`，证据副本见 [evidence-2026-11-13](./evidence-2026-11-13)
- 环境：Windows 11 Pro 10.0.26200 · Intel i7-12700F（12C/20T）· 31.8 GB RAM · DSH 0.2.2-rc.1 · DSH 内置 Node 24.21.0 · PowerShell 5.1 · `dsh --profile sdk`（stdio JSON-RPC）· model `deepseek-official/deepseek-chat` · telemetry disabled

> 启动耗时定义为：spawn `dsh.cmd` → SDK `initialize` 返回（运行时就绪边界）；内存读取的是真正的 DSH runtime 子进程（`DeepSeek Harness.exe` 在 `ELECTRON_RUN_AS_NODE` 下），不是外层 `cmd.exe`。
> 由于 Windows 无 `drop_caches`，本报告“冷启动”= 无预热的首个进程（OS 文件缓存仍可能命中）；“热启动”= 随后轮次。

## T-1 单进程启动耗时和内存

**方法**：启动 1 个冷进程；再并发启动 8 个独立进程；另顺序启动 5 个进程。每个进程只做 `initialize`，空闲 6 秒后采样 `WorkingSet64 / PeakWorkingSet64 / PrivateMemorySize64`，随后 `shutdown`。

**命令**：

```powershell
node .tmp\exp-d1-20261113\t1-startup.mjs cold      # 冷启动 1 个
node .tmp\exp-d1-20261113\t1-startup.mjs warm 8    # 热启动 8 个并发
1..5 | % { node .tmp\exp-d1-20261113\t1-startup.mjs warm 1 }  # 热启动 5 个顺序
```

**实际值**：

| 轮次 | 进程数 | initialize 耗时 | 常驻 RSS | 峰值 RSS | Private |
|---|---|---|---|---|---|
| 冷启动 | 1 | **2,325 ms** | 281.2 MB | 288.5 MB | 215.2 MB |
| 热启动·顺序 | 5 | 2,202 / 2,317 / 2,332 / 2,365 / 2,443 ms | 281 MB | 288.5 MB | 215 MB |
| 热启动·并发 | 8 | 2,734 / 2,714 / 2,708 / 2,706 / 3,003 / 2,694 / 2,770 / 2,695 ms | avg **281.0**，max 282.1 MB | avg **288.4**，max 289.5 MB | avg 214.4 MB |
| 合计（13 次热启动） | 13 | **P50 2,695 ms / P95 3,003 ms**（min 2,202，max 3,003） | — | — | — |

- 8 个并发进程常驻合计约 **2.25 GB**（281 MB × 8）；峰值合计约 2.3 GB。
- 8 个并发时 initialize 仍为 2.7–3.0 s，未出现线性恶化；冷/热差异约 0.4 s。

**建议阈值**（先测基线后定）：热启动 P95 ≤ **3.5 s**；单进程 RSS ≤ **350 MB**、峰值 ≤ **400 MB**；节点按每任务 300 MB 预留并设并发上限（16 并发 ≈ 4.8 GB）。

**结论**：**PASS**（实测 P95 3.0 s、RSS 281 MB，均低于建议阈值）。代价：每任务固定 ~281 MB 与 ~2.7 s 启动延迟，FLT 需按内存重算节点并发上限。

## T-2 `shutdown` 行为

**方法**：任务提示模型调用一次 `pwsh` 执行 `Start-Sleep -Seconds 60`（结束后写 marker 文件）；观察到 `tool/call` 事件、处于在途工具时发送 JSON-RPC `shutdown`，测量回执、进程退出、marker 是否生成（工具是否完成）。

**命令**：

```powershell
node .tmp\exp-d1-20261113\t2-shutdown.mjs 4   # 共跑 4/5/6/7 四轮
```

**实际值（4 轮）**：

| 轮次 | tool/call | 发送 shutdown | shutdown 回执 | 进程退出 | exitCode | 工具完成 marker |
|---|---|---|---|---|---|---|
| #4 | 4,867 ms | 4,961 ms | **139 ms** | 187 ms | **0** | false |
| #5 | 12,310 ms | 12,410 ms | **157 ms** | 208 ms | **0** | false |
| #6 | 5,557 ms | 5,656 ms | **130 ms** | 191 ms | **0** | false |
| #7 | 7,423 ms | 7,431 ms | **15 ms** | 98 ms | **0** | false |

- 行为：**立即中断**（不等待当前这一轮/工具跑完）；`shutdown` 返回 `{}`，进程约 0.1–0.23 s 内以 exitCode 0 退出（governed dispose，不是被强杀）。
- 在途工具：`tool/call` + `job/registered` 已出现，但 60 s 命令未完成（marker=false），说明工具被中止。
- partial：无终止记录、无 partial 产物；不产生 `TERMINATED_*` 回执（节点侧应记录“进程被 shutdown，结果未知/未完成”，由上层状态机判定）。

**结论**：**PASS**（行为可预期=立即中断，且有可观测的 `shutdown` 回执；无 partial）。注意这不等同 SP1/SP2 语义：shutdown 是进程级立即中断，SP1 的“仅拒绝新调用、在途跑完”需要 T-4 的停止标志。

## T-3 Windows 结束整棵进程树

**方法**：起一个 DSH 任务，用 `pwsh` 后台运行 `spawn-tree.mjs`：root → child → grandchild（grandchild 监听 127.0.0.1:3987x）。分别用三种方式终止，检查 runtime、child、grandchild 是否存活及端口占用：

1. `Stop-Process` 只杀外层 `cmd.exe`（launcher）
2. `Stop-Process` 只杀 DSH runtime
3. `taskkill /PID <launcher> /T /F`

**命令**：

```powershell
node .tmp\exp-d1-20261113\t3-kill.mjs 5 launcher
node .tmp\exp-d1-20261113\t3-kill.mjs 6 runtime
node .tmp\exp-d1-20261113\t3-kill.mjs 7 tree
```

**实际值**：

| kill 方式 | runtime | child/grand（kill 前） | child/grand（kill 后） | 孤儿 | 端口 39876→ | 结果 |
|---|---|---|---|---|---|---|
| Stop-Process launcher | true → **false** | true / true | **false / false** | **0** | true → **false** | 整树结束 |
| Stop-Process runtime | true → **false** | true / true | **false / false** | **0** | true → **false** | 整树结束 |
| taskkill /T /F launcher | true → **false** | true / true | **false / false** | **0** | true → **false** | 整树结束 |

- `taskkill /T /F` 输出显示 runtime、`pwsh`、node 子/孙进程均被终止。
- 残留句柄：未安装 `handle.exe`，**未直接测量**；以“进程消失 + 监听端口释放”为替代证据（如实保留为未测项）。
- 说明：本轮子进程是普通继承子进程（非 detached/breakaway）。Windows Job Object 对普通子进程有效；若未来工具会 `CREATE_BREAKAWAY_FROM_JOB`，需另测，并建议固定 `KILL_ON_JOB_CLOSE` 作为兜底。

**结论**：**PASS**（三种方式均无孤儿进程，端口释放）。残余风险：detached/breakaway 子进程未测；建议仍启用 Windows Job Object。

## T-4 SP1 依赖的停止标志

**方法**：实现一个**实验插件**（不进入生产），在 `agent/created`/`sdk-preset/bound` 后调用公开的 `ctx.tools.guard`：每次工具执行前同步检查停止标志文件；存在则返回 `STOP_REQUESTED...` 拒绝该调用；标志由外部写入。任务要求模型顺序调用 `pwsh` 三次（step1 睡 4 s、step2/3 各 1 s，分别写文件），在第一次工具在途时写入停止标志。

**命令**：

```powershell
node .tmp\exp-d1-20261113\t4-stopflag.mjs 2   # 另跑 3/4
```

**实际值（3 轮）**：

| 轮次 | 首次 guard（工具在途） | 写入停止标志 | 首次拒绝（下一轮调用） | 停止延迟 | 标志后放行调用 | 副作用文件 |
|---|---|---|---|---|---|---|
| #2 | 工具 step1 在途 | step1 剩余约 3 s 时 | step1 完成、模型下一步 | **5,384 ms** | **0** | step1 存在 / step2、3 不存在 |
| #3 | 工具 step1 在途 | step1 剩余约 3 s 时 | step1 完成、模型下一步 | **7,640 ms** | **0** | step1 存在 / step2、3 不存在 |
| #4 | 工具 step1 在途 | step1 剩余约 3 s 时 | step1 完成、模型下一步 | **5,881 ms** | **0** | step1 存在 / step2、3 不存在 |

- `ctx.tools.guard` 在每次工具调用前触发（日志：`{"event":"guard","tool":"pwsh","stopped":false}` → `stopped:true`）。
- 标志写入后：**0 次工具被放行**；在途 step1 完成（文件存在）；step2/3 未执行。
- 停止延迟 5.4–7.6 s = 在途工具剩余时间 + 下一轮模型决策时间；拒绝本身在 guard 调用时同步生效（微秒级）。
- 单次超长工具不会被 SP1 打断（符合 SP1 定义：等在途工具跑完）；超过 grace（OQ-50=10 s）才升级 SP2/SP3。

**结论**：**PASS**（能可靠在工具调用间隙停止；延迟 ≤ 7.6 s，低于 10 s grace；无标志后副作用）。实现路径为公开 `tools.guard`，生产化只需把同一检查放进 PEP/agent 插件，不改契约。

## 汇总结论

| 项 | 结果 | 关键实测 | 建议阈值/验收 |
|---|---|---|---|
| T-1 启动/内存 | **PASS** | 冷 2.3 s；热 P50 2.7 s / P95 3.0 s；RSS 281 MB / 峰值 288.5 MB | P95 ≤ 3.5 s；RSS ≤ 350 MB |
| T-2 shutdown | **PASS** | 立即中断；回执 15–194 ms；exit 0；无 partial | 行为可预期 + 有回执 |
| T-3 进程树 | **PASS** | 三种 kill 均无孤儿，端口释放 | 整树结束、无孤儿 |
| T-4 SP1 停止标志 | **PASS** | 标志后 0 次放行；step1 完成、step2/3 未执行；延迟 5.4–7.6 s | ≤ 10 s grace 内 |

**结论：四项均通过** → 按 D-1「每任务一个独立 DSH 进程」推进；不触发 ACP 切换。

**落地约束（必须带入实现排期）**：

1. **容量**：每任务 ~281 MB RSS，FLT 需按 300 MB/任务预留并设节点并发上限（16 并发 ≈ 4.8 GB）；启动 P95 3.0 s 计入任务延迟。
2. **取消映射**：SP1 用 `tools.guard` 停止标志（每次工具调用前检查）；SP2 发 `shutdown`（立即中断，已验证）；SP3 `taskkill /T /F` 整树（已验证）；建议启用 Job Object 兜底 detached 子进程。
3. **状态机**：`shutdown` 是进程级立即中断，没有 partial 回执；上层需把“在途工具未完成”记为 `TERMINATED_UNCERTAIN` 或按安全点判定，不能假设工具已完成。
4. **未测/残余风险**：句柄级泄漏未用 handle.exe 测量；detached/breakaway 子进程未测；冷启动无法真正清 OS 缓存；未做 8 个进程同时跑真实模型任务的压测（本轮只测 initialize 就绪 + 单任务工具）。

## NOT RUN

- 未接治理面/FLT 调度、未验证节点并发上限、未做长时间稳定性/内存泄漏/压力测试；
- 未改生产代码或契约；T-4 仅为实验插件（file URL + 临时 profile patch），不是生产实现；
- 未验证 detached/breakaway 子进程、句柄计数、真实多任务并发；
- 未 commit/push；结论以本机环境实测为限。

## 证据

| 项 | 截图 | 原始数据/日志 |
|---|---|---|
| T-1 | [screenshots/t1.png](./evidence-2026-11-13/screenshots/t1.png) | `raw/t1-cold-1.json`、`t1-warm-8.json`、`t1-seq-1..5.json`、`summary.json` |
| T-2 | [screenshots/t2.png](./evidence-2026-11-13/screenshots/t2.png) | `raw/t2-shutdown-4..7.json` |
| T-3 | [screenshots/t3.png](./evidence-2026-11-13/screenshots/t3.png) | `raw/t3-launcher-5.json`、`t3-runtime-6.json`、`t3-tree-7.json` |
| T-4 | [screenshots/t4.png](./evidence-2026-11-13/screenshots/t4.png) | `raw/t4-stopflag-2..4.json`、`raw/t4-stopflag.log` |
| 复现脚本 | — | `scripts/*.mjs`、`scripts/stopflag-plugin/index.js`、`scripts/stopflag-patch.json` |
