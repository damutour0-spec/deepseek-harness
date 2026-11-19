# AUTO 模块截图证据（返工版 v3）

- 文档状态：`draft-for-human-review`
- 模块：T4-AUTO（调度队列 / 调度器健康 / G3 操作 / 嵌入组件）
- 对应高保真：[03-high-fidelity-ui.md](./03-high-fidelity-ui.md)
- 原型：[prototype/auto-console.html](./prototype/auto-console.html)
- 产物：[assets/](./assets/)；清单：[evidence/screenshot-manifest.csv](./evidence/screenshot-manifest.csv)；脚本：[evidence/capture-screenshots.ps1](./evidence/capture-screenshots.ps1)

> **效力声明**：23 张截图均由本地单文件原型在 Chrome Headless 中渲染，**数据为演示数据**；不是后端联调、真实 G3 回执、压测或验收证据。未执行项见 §6 `NOT RUN`。

## 1. 采集方法与环境

| 项 | 值 |
|---|---|
| 渲染引擎 | Google Chrome Headless（`--headless=new`） |
| 视口 | 1440×900，`--force-device-scale-factor=1`，`--hide-scrollbars` |
| 页面 | `file:///.../pd-auto/prototype/auto-console.html?shot=<preset>` |
| 等待 | `--virtual-time-budget=3500ms` |
| 截图 | PNG，1440×900 |
| 数据 | 原型内置演示数据；固定时间 `2026-11-12 08:00:12` |
| 网络 | 无（无外部资源/接口） |
| 采集时间 | 见清单 `capturedAt` |

单张复现：

```powershell
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$proto = "file:///E:/work/deepseek%20harness/.tasks/review/EAAGP-004-v2/pd-auto/prototype/auto-console.html"
& $chrome --headless=new --disable-gpu --no-first-run --hide-scrollbars `
  --window-size=1440,900 --force-device-scale-factor=1 --virtual-time-budget=3500 `
  --user-data-dir="$env:TEMP\chrome-auto-v3" `
  --screenshot="out.png" "$proto?shot=<shot>"
```

全量：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .tasks\review\EAAGP-004-v2\pd-auto\evidence\capture-screenshots.ps1
```

> 脚本会清空并重建 `assets/*.png`、重写 `screenshot-manifest.csv`。原型修改后必须重跑并更新本文件。

## 2. 产物清单（23 张）

| # | 文件 | shot | 尺寸 | 字节 | SHA256（前16） | 采集时间 | 页面 / 状态 |
|---|---|---|---|---|---|---|---|
| 1 | [01-dispatch-queue.png](assets/01-dispatch-queue.png) | `dispatch-queue` | 1440×900 | 154,855 | `be9f50e428ebdc6b…` | 2026-11-13T10:28:04+08:00 | AUTO-01 调度队列 · 正常（统计/分栏/池徽标/attemptNo/RUN 深链） |
| 2 | [02-dispatch-queue-queued.png](assets/02-dispatch-queue-queued.png) | `queue-queued` | 1440×900 | 138,279 | `471244ab875165c2…` | 2026-11-13T10:28:05+08:00 | 调度队列 · 排队中（位次/TTL；PAUSED 池 TTL 冻结） |
| 3 | [03-dispatch-queue-rejected.png](assets/03-dispatch-queue-rejected.png) | `queue-errors` | 1440×900 | 157,800 | `aed351a610489550…` | 2026-11-13T10:28:07+08:00 | 调度队列 · 拒绝/跳过（EVT_* / EVT_POOL_* / CAND_* 分开） |
| 4 | [04-dispatch-queue-deadletter.png](assets/04-dispatch-queue-deadletter.png) | `queue-deadletter` | 1440×900 | 126,503 | `7814525bc89fe637…` | 2026-11-13T10:28:10+08:00 | 死信（不可关闭；结果待核实永不重试/重放） |
| 5 | [05-dispatch-detail-decision.png](assets/05-dispatch-detail-decision.png) | `dispatch-drawer` | 1440×900 | 173,121 | `b28e4584ae348ed1…` | 2026-11-13T10:28:12+08:00 | AUTO-03 派发详情 · dispatchDecision + 工具执行/重试分类 |
| 6 | [06-dispatch-detail-queued.png](assets/06-dispatch-detail-queued.png) | `dispatch-drawer-queued` | 1440×900 | 137,175 | `a0e8a3453a870bad…` | 2026-11-13T10:28:14+08:00 | AUTO-03 派发详情 · 排队中（attempt 模型） |
| 7 | [07-modal-cancel.png](assets/07-modal-cancel.png) | `modal-cancel` | 1440×900 | 142,707 | `a20fdd09213e28f9…` | 2026-11-13T10:28:15+08:00 | M01 取消排队确认 |
| 8 | [08-modal-retry.png](assets/08-modal-retry.png) | `modal-retry` | 1440×900 | 173,451 | `78893b4bd3dc66af…` | 2026-11-13T10:28:17+08:00 | M02 重试确认（仅工具未执行；同 dispatchKey/attemptNo+1） |
| 9 | [09-modal-replay.png](assets/09-modal-replay.png) | `modal-replay` | 1440×900 | 136,637 | `d417a8d645af7f28…` | 2026-11-13T10:28:19+08:00 | M03 死信重放确认（非结果待核实；不可关闭） |
| 10 | [10-scheduler-health.png](assets/10-scheduler-health.png) | `scheduler-health` | 1440×900 | 133,179 | `5e0243dd800dce78…` | 2026-11-13T10:28:22+08:00 | AUTO-02 调度器健康（DEGRADED） |
| 11 | [11-scheduler-health-cross-sub.png](assets/11-scheduler-health-cross-sub.png) | `scheduler-scroll` | 1440×900 | 108,999 | `e210630754305037…` | 2026-11-13T10:28:24+08:00 | 调度器健康 · 跨订阅/触发拒绝（滚动） |
| 12 | [12-scheduler-health-degraded.png](assets/12-scheduler-health-degraded.png) | `scheduler-degraded` | 1440×900 | 136,856 | `7e499228c5851bac…` | 2026-11-13T10:28:26+08:00 | 调度器健康 · DEGRADED 状态 |
| 13 | [13-component-run-dispatch-card.png](assets/13-component-run-dispatch-card.png) | `component-run-card` | 1440×900 | 117,882 | `e29d38268875a8db…` | 2026-11-13T10:28:29+08:00 | AUTO-C01 调度决策卡（嵌入 RUN-02 预览） |
| 14 | [14-component-subscription-subarea.png](assets/14-component-subscription-subarea.png) | `component-subarea` | 1440×900 | 111,938 | `dc4443ecdf7a8a9c…` | 2026-11-13T10:28:30+08:00 | AUTO-C02 订阅调度运行态子区（嵌入 MKT-11 预览） |
| 15 | [15-state-empty.png](assets/15-state-empty.png) | `state-empty` | 1440×900 | 85,867 | `bf73275e6781cc39…` | 2026-11-13T10:28:32+08:00 | S-E 空数据 |
| 16 | [16-state-loading.png](assets/16-state-loading.png) | `state-loading` | 1440×900 | 58,910 | `857b4a379d84f3b8…` | 2026-11-13T10:28:33+08:00 | S-L 加载中 |
| 17 | [17-state-error.png](assets/17-state-error.png) | `state-error` | 1440×900 | 69,279 | `06102ae493234734…` | 2026-11-13T10:28:35+08:00 | S-X 读取失败 |
| 18 | [18-state-denied.png](assets/18-state-denied.png) | `state-denied` | 1440×900 | 72,589 | `beee6ca9aef9d9c1…` | 2026-11-13T10:28:38+08:00 | S-D 无权限 |
| 19 | [19-state-partial.png](assets/19-state-partial.png) | `state-partial` | 1440×900 | 150,849 | `43bae7b0ebe47fc2…` | 2026-11-13T10:28:40+08:00 | S-PART 部分降级（FLT 候选不可用） |
| 20 | [20-state-stale.png](assets/20-state-stale.png) | `state-stale` | 1440×900 | 152,638 | `a659ab9a67dde421…` | 2026-11-13T10:28:43+08:00 | S-S STALE（指标过旧） |
| 21 | [21-state-unknown-down.png](assets/21-state-unknown-down.png) | `state-unknown` | 1440×900 | 87,602 | `8d8abda8e8d36e43…` | 2026-11-13T10:28:44+08:00 | S-U 调度器 DOWN/不可达 |
| 22 | [22-state-capability.png](assets/22-state-capability.png) | `state-capability` | 1440×900 | 134,199 | `0c87b52c7a750386…` | 2026-11-13T10:28:46+08:00 | S-CAP 能力不支持（死信重放未开通） |
| 23 | [23-selftest.png](assets/23-selftest.png) | `selftest` | 1440×900 | 179,847 | `a824510f86553653…` | 2026-11-13T10:28:47+08:00 | 原型自检 22/22 PASS（前端模型逻辑） |

## 3. 截图预设（`?shot=`）

| shot | 页面/状态 | 角色 | 截图 |
|---|---|---|---|
| `dispatch-queue` | AUTO-01 调度队列（正常） | AUTO 值班 | 01 |
| `queue-queued` | 排队中（位次/TTL；PAUSED 池 TTL 冻结） | AUTO 值班 | 02 |
| `queue-errors` | 拒绝/跳过（`EVT_*` / `EVT_POOL_*` / `CAND_*`） | AUTO 值班 | 03 |
| `queue-deadletter` | 死信（不可关闭；结果待核实永不重试/重放） | AUTO 值班 | 04 |
| `dispatch-drawer` | 派发详情 + 决策卡 + 工具执行/重试分类（滚动） | AUTO 值班 | 05 |
| `dispatch-drawer-queued` | 派发详情 · 排队中（attempt 模型） | AUTO 值班 | 06 |
| `modal-cancel` | M01 取消排队 | AUTO 值班 | 07 |
| `modal-retry` | M02 重试（仅工具未执行；同 dispatchKey/attemptNo+1） | AUTO 值班 | 08 |
| `modal-replay` | M03 死信重放（非结果待核实；不可关闭） | AUTO 值班 | 09 |
| `scheduler-health` | AUTO-02 健康（DEGRADED） | AUTO 值班 | 10 |
| `scheduler-scroll` | 健康 · 跨订阅/触发拒绝（滚动） | AUTO 值班 | 11 |
| `scheduler-degraded` | 健康 · DEGRADED 模拟 | AUTO 值班 | 12 |
| `component-run-card` | AUTO-C01 嵌入 RUN-02 | AUTO 值班 | 13 |
| `component-subarea` | AUTO-C02 嵌入 MKT-10 | AUTO 值班 | 14 |
| `state-empty` | S-E 空 | AUTO 值班 | 15 |
| `state-loading` | S-L 加载 | AUTO 值班 | 16 |
| `state-error` | S-X 错误 | AUTO 值班 | 17 |
| `state-denied` | S-D 无权限 | 受限访问 | 18 |
| `state-partial` | S-PART 部分降级 | AUTO 值班 | 19 |
| `state-stale` | S-S STALE | AUTO 值班 | 20 |
| `state-unknown` | S-U 调度器 DOWN | AUTO 值班 | 21 |
| `state-capability` | S-CAP 能力不支持 | AUTO 值班 | 22 |
| `selftest` | 原型自检 22/22 | AUTO 值班 | 23 |

## 4. 覆盖矩阵

| 交付项 | 截图 |
|---|---|
| 调度队列（全部/状态/统计/池徽标/RUN 深链） | 01–04 |
| 池状态对排队项（PAUSED 冻结 / DRAINING/CLOSED 拒绝 / PAUSED_TIMEOUT） | 02–04 |
| 重试分类（工具未执行可重试 / 已执行不重试 / 结果待核实永不重试） | 04–06、08–09 |
| 派发详情（决策卡/attempt/池/执行事实/死信/审计） | 05–06 |
| G3 取消排队 | 07 |
| G3 重试（同 dispatchKey + attemptNo+1 + 新 attempt + 当前 ACTIVE revision） | 08 |
| G3 死信重放（同 dispatchKey + attempt(REPLAY) + 原 eventId；不可关闭） | 09 |
| 调度器健康（指标/告警/实例/跨订阅/触发拒绝/趋势） | 10–12 |
| 嵌入组件（RUN-02 决策卡、MKT-10 子区） | 13–14 |
| 通用状态 + S-CAP/S-PART | 15–22 |
| 原型可执行性 | 23 |

## 5. 校验记录

| 校验 | 方法 | 结果 |
|---|---|---|
| 截图数量 | 清单计数 | 23 张 |
| 尺寸 | 1440×900 固定视口 | 23/23 |
| JS 语法 | 提取 `<script>` + `node --check` | PASS |
| 原型自检 | `?shot=selftest` / “自检” | 22/22 PASS（前端模型） |
| 自检落盘 | `#selftest-marker` | `SELFTEST: 22/22 PASS`（`--dump-dom`） |
| 文档链接 | `python .tasks/review/check-design-document-links.py` | 本次 `checkedLinks=2083 broken=0`（pd-auto 无断链） |

## 6. NOT RUN / 限制

- **NOT RUN**：未连接后端；未验证真实取消/重试/死信重放/候选判定/幂等/并发；未压测；未跨浏览器/移动端验证；未验证池状态/候选接口真实行为。
- 截图中的队列数字、指标、错误码、审计均为演示数据，不得引用为性能或验收结论。
- Chrome Headless 字体渲染可能与生产浏览器略有差异。
- 原型修改后必须重跑采集并更新本文件与清单。

## 7. 证据完整性

- 每张图 SHA256 见清单与 §2；可确认引用截图未被替换。
- 本次交付文件哈希（SHA256）：
  - `prototype/auto-console.html`：`57bb329a57709a02a6f9720d59e3139e12cf5524e6104fba41c5a56c6a3795e5`（128,695 bytes）
  - `evidence/capture-screenshots.ps1`：`6aa72f53bdb141ff691e9c8c996fbbadf381ca84bbda0f9341bffa1ec83c252a`（4,171 bytes）
  - `evidence/screenshot-manifest.csv`：`203448fbae28a9775f31a91599d1678170986e5d337c8572308223cb5606a678`（6,290 bytes）
- 证据链：`prototype/auto-console.html` + `evidence/capture-screenshots.ps1` → `assets/*.png` + `screenshot-manifest.csv` → `03-high-fidelity-ui.md` / 本文件。
- 截图不包含真实个人信息、密钥、Token 或生产数据；角色均为演示身份。



