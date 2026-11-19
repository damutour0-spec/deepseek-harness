# GW 模块截图证据（Screenshot Evidence）

- 文档状态：DRAFT / PROPOSED
- 生成时间：2026-11-11
- 方式：Edge Headless（`--headless=new`，Chromium 内核），1440×900，直接渲染 [prototype/index.html](./prototype/index.html)；无后期合成（仅自动截图）。
- 截图数：**10 张**（`assets/01-*.png` ～ `assets/10-*.png`）
- 数据：原型演示数据，非后端事实。

| # | 文件 | 页面 / 状态 | 关键内容 | 结果 |
|---|---|---|---|---|
| 01 | [01-overview.png](./assets/01-overview.png) | P-GW-00 总览 / 正常 | 5 指标、需要关注、模式分布、最近变更 | 1440×900，已渲染 |
| 02 | [02-registry.png](./assets/02-registry.png) | P-GW-01 注册表 / 正常 | 7 个工具、三模式、风险、约束完整/缺失、状态 | 1440×900，已渲染 |
| 03 | [03-tool-detail.png](./assets/03-tool-detail.png) | P-GW-02 详情 / DRAFT+HIGH+LOCAL | 模式、执行器、约束缺失、补全入口、PEP 校验点 | 1440×900，已渲染 |
| 04 | [04-executors.png](./assets/04-executors.png) | P-GW-03 执行器健康 / 正常 | HEALTHY/DEGRADED/UNKNOWN/UNREACHABLE 计数与诊断 | 1440×900，已渲染 |
| 05 | [05-grants.png](./assets/05-grants.png) | P-GW-04 ToolGrant / 正常 | TTL、次数、状态、UNKNOWN 验签待确认 | 1440×900，已渲染 |
| 06 | [06-evidence.png](./assets/06-evidence.png) | P-GW-05 证据 / 正常 | ALLOW/DENY/TIMEOUT、哈希、副作用、证据链、回传 | 1440×900，已渲染 |
| 07 | [07-registry-empty.png](./assets/07-registry-empty.png) | P-GW-01 / 空 | 空数据解释与清空筛选 | 1440×900，已渲染 |
| 08 | [08-registry-error.png](./assets/08-registry-error.png) | P-GW-01 / 错误 | 错误码 + requestId + 重试 | 1440×900，已渲染 |
| 09 | [09-denied.png](./assets/09-denied.png) | P-GW-01 / 无权限 | 访客 403，不泄露详情 | 1440×900，已渲染 |
| 10 | [10-executors-unknown.png](./assets/10-executors-unknown.png) | P-GW-03 / UNKNOWN | UNKNOWN 横幅 + 最后心跳 + 影响，不按健康计算 | 1440×900，已渲染 |

## 1. 生成命令

```powershell
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$base = 'file:///E:/work/deepseek%20harness/.tasks/review/EAAGP-004-v2/pd-gw/prototype/index.html'
$shots = @(
  @('01-overview','overview'), @('02-registry','registry'), @('03-tool-detail','detail'),
  @('04-executors','executors'), @('05-grants','grants'), @('06-evidence','evidence'),
  @('07-registry-empty','registry-empty'), @('08-registry-error','registry-error'),
  @('09-denied','denied'), @('10-executors-unknown','unknown')
)
$i = 0
foreach ($s in $shots) {
  $i++
  & $edge --headless=new --disable-gpu --no-first-run `
    --user-data-dir="$env:TEMP\edge-gw-$i" `
    --window-size=1440,900 `
    --screenshot=".\assets\$($s[0]).png" `
    "${base}?shot=$($s[1])&panel=0"
  Start-Sleep -Seconds 2
}
```

## 2. 检查结果

- 10/10 张生成成功，分辨率 1440×900。
- 逐张读取检查：无文字重叠、越框、裁切；表头/状态/风险/模式/证据链可读。
- `09-denied.png` 使用访客身份（无 `mkt.tool.read`），页面不返回工具数据。
- `10-executors-unknown.png` 明确显示 UNKNOWN 横幅与最后心跳，状态未显示为 HEALTHY。

## 3. 证据边界

- 截图为**设计原型**证据，不是后端联调、不是独立 QA、不是 Human 验收。
- 未执行：真实 ToolRegistry/ToolGrant/本地 PEP、签名验签、心跳、证据回传、并发、E1～E3（均 `NOT RUN`）。
- 截图中的工具、执行器、Grant、证据均为演示数据；不得作为生产事实引用。
