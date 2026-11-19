# GW 模块可交互原型说明（Tool Gateway）

- 文档状态：DRAFT / PROPOSED（未经 Human 冻结）
- 原型文件：[prototype/index.html](./prototype/index.html)（单文件、零外部依赖、无构建、无网络请求）
- 数据性质：**演示数据（PROTOTYPE DATA）**。工具、执行器、Grant、证据均为浏览器内模拟，不代表后端事实，也不构成 E1～E3 环境证据或验收结论。

## 1. 运行方式

1. 直接用浏览器打开 `prototype/index.html`（推荐 Edge/Chrome，窗口 ≥ 1280×800）。
2. 左侧一级「工具网关」+ 二级 5 页；右上角可切换 5 个角色（工具管理员/平台运维/安全管理员/审计员/访客）。
3. 右下角「状态模拟」可切换正常/空/加载/错误/无权限/UNKNOWN。
4. 或使用 URL 参数直达（见 §2）。
5. 原型无后端、无持久化；刷新重置。

## 2. URL 参数

| 参数 | 取值 | 说明 |
|---|---|---|
| `shot` | `overview`、`registry`、`detail`、`executors`、`grants`、`evidence`、`registry-empty`、`registry-error`、`denied`、`unknown` | 直达页面/状态 |
| `role` | `toolAdmin`、`ops`、`security`、`auditor`、`guest` | 覆盖当前身份 |
| `panel` | `0` | 隐藏右下角状态模拟按钮（截图用） |

示例：`index.html?shot=detail&panel=0`；`index.html?shot=unknown&panel=0`。

## 3. 覆盖范围

| 页面 | 可交互内容 |
|---|---|
| P-GW-00 总览 | 指标、需要关注下钻、模式分布、刷新 |
| P-GW-01 注册表 | 搜索/模式/风险/状态筛选、清空、注册入口、打开详情 |
| P-GW-02 详情/编辑器 | Tab 切换、模式选择（DRAFT）、约束缺失提示、补全最小约束、校验、高风险激活二次确认、版本历史 |
| P-GW-03 执行器健康 | 类型/状态筛选、诊断抽屉、重试心跳（只读）、禁用 LOCAL 模式（影响确认） |
| P-GW-04 ToolGrant | 状态筛选、详情、撤销 Grant（安全管理员，二次确认 + revocationEpoch） |
| P-GW-05 证据 | 决策筛选、详情弹窗、导出再授权 |
| 全局 | 角色切换（能力裁剪）、状态模拟、403/错误/空/加载 |

## 4. 关键交互路径（建议评审）

1. **注册→校验→激活**：注册表打开 `tool.device.control v0.3.0`（DRAFT/HIGH/LOCAL）→“执行与约束”显示约束缺失 → 补全最小约束 → 校验 → 激活（二次确认）→ 状态 ACTIVE。
2. **高风险阻断**：不补全约束直接激活 → 提示校验未通过，不能激活（对应“高风险无约束不允许 ACTIVE”）。
3. **执行器 UNKNOWN**：执行器健康 → `executor.device-worker` 诊断 → 看到心跳 4m12s、版本不匹配、影响说明；运维可禁用 LOCAL（二次确认）。
4. **撤销 Grant**：切安全管理员 → ToolGrant → 撤销 `tg_9f2a` → 状态 REVOKED、epoch+1、后续调用 DENY 说明。
5. **证据**：查看 DENY 原因（参数拒绝/Grant 无效）与 `待补传`；导出需再授权。
6. **无权限**：切访客 → 工具网关 403，不泄露工具详情。
7. **状态模拟**：空/加载/错误/UNKNOWN 与正常对比，验证不把失败显示为 0、不把 UNKNOWN 当健康。

## 5. 已执行的验证与证据

> 以下为**原型级证据**，不是后端联调、不是 QA 验收、不是 Human 业务验收。

| 检查 | 方式 | 结果 |
|---|---|---|
| JS 语法检查 | 提取 `<script>` 后 `node --check` | PASS（`JS SYNTAX OK`） |
| 页面渲染/截图 | Edge Headless，1440×900 | 10 张实际渲染（见 [screenshots](./screenshots.md)） |
| 手工视觉检查 | 逐张读取截图 | 无文字重叠/裁切；模式/风险/健康/证据链可读 |
| 交互状态检查 | 手工走查 + 状态模拟 | 正常/空/加载/错误/无权限/UNKNOWN 均表现；见 [ui-state-matrix](./ui-state-matrix.md) |
| 真实 Gateway/ToolRegistry/ToolGrant/本地 PEP | — | **NOT RUN**（无后端；T4-GW 实施后另验） |
| 签名/验签、心跳、证据回传 | — | **NOT RUN** |
| 多用户并发/权限 PEP | — | **NOT RUN** |
| 移动端/无障碍专项 | — | **NOT RUN** |

**复现命令（Windows PowerShell / Edge）**

```powershell
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$base = 'file:///E:/work/deepseek%20harness/.tasks/review/EAAGP-004-v2/pd-gw/prototype/index.html'
& $edge --headless=new --disable-gpu --no-first-run `
  --user-data-dir="$env:TEMP\edge-gw-shot" `
  --window-size=1440,900 `
  --screenshot=".\assets\02-registry.png" `
  "${base}?shot=registry&panel=0"
```

> 连续截图时每次使用不同 `--user-data-dir` 并间隔 1–2 秒，避免 Edge 单例竞争。

## 6. 已知限制

- 全部为内存数据；无持久化、无真实 API、无真实权限判定。
- 注册/编辑为演示表单；未实现完整注册向导、批量导入、审批流。
- 执行器健康/证据回传未实现真实心跳/验签/对账。
- 高风险激活审批未实现（是否引入见 OQ-GW-01）。
- 未做移动端与无障碍专项测试。
