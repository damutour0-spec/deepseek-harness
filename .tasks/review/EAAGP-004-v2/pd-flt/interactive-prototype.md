# 可交互原型 — FLT 模块

- 文档状态：`proposed`（待 Human 评审点三）
- 原型文件：[`prototype/flt-prototype.html`](./prototype/flt-prototype.html)（**单文件 HTML**，无外部依赖、无网络请求、可直接 `file://` 打开）
- 渲染证据：[screenshot-evidence.md](./screenshot-evidence.md)（26 张 1440×900 实机截图）
- 边界：原型是**设计交互演示**，使用演示数据；不连接治理服务、不执行真实 mTLS/Ed25519/调度/落库。所有“演示”按钮不产生真实副作用。

## 1. 打开与走查

1. 用浏览器打开 `flt-prototype.html`（推荐 Edge/Chrome，宽度 ≥1440px）。
2. 顶栏右上角切换身份：**平台运维 / 安全管理员 / 审计员（只读）/ 业务用户**；页面按钮按能力投影禁用并给原因。
3. 右下角「状态模拟 / 评审工具」切换当前页状态：`正常 N / 空 E / 加载 L / 错误 X / 无权限 D / 冲突 C / stale S / UNKNOWN U / 无容量`。
4. 顶部绿色「演示路径」提供 ①～⑩ 快速跳转。评审时建议顺序：

```text
① 执行池 → ② 池详情（暂停/排空确认）→ ③ 候选匹配（仅被排除）
→ ④ DSH 资源 → ⑤ 资源详情（证明过期 / 不可达）→ ⑥ 注册向导（挑战失败）
→ ⑦ 生命周期（吊销确认）→ ⑧ 健康（无容量）→ ⑨ 门禁（拒绝审计）→ ⑩ 自检
```

## 2. 可交互能力清单

| 能力 | 位置 | 行为（原型） | 生产要求（Handoff） |
|---|---|---|---|
| 导航/下钻 | 全局 | 池/资源行、按钮、面包屑均可跳转 | 服务端读取，禁止用列表缓存替代详情 |
| 状态切换 | 右下角面板 | 8 类状态 + 无容量，重渲染当前页 | 状态来自真实响应/错误码，不前端编造 |
| 身份切换 | 顶栏/面板 | 能力投影变化，无权限页 403、按钮禁用 | 服务端能力投影；前端不推断 |
| 池详情 Tab | P02 | 概览/成员与候选/容量与策略/审计 | 只读 Tab 不重复请求；写入需 `mkt.pool.manage` |
| 暂停/排空/关闭 | P02 | 二次确认弹窗 → 改状态 + toast | `POST /pools/{id}/{action}` + 审计 |
| 候选过滤 | P03 | 全部/仅成员/仅被排除 | 服务端候选判定，前端只展示 |
| 新池向导 | P04 | 6 步切换、表单输入、预检清单、知悉勾选后提交 | `POST /pools` 幂等键 + revision |
| 资源复证 | P06/P08 | 「立即复证（演示）」延长 TTL + 更新历史 | `POST /resources/{id}/attest`，失败不延长 |
| 密钥轮换 | P06/P08 | 确认弹窗 → toast（演示） | `POST /resources/{id}/rotate-key`（`PROPOSED_GAP`） |
| 暂停/吊销 | P06/P08 | 确认弹窗；吊销需输入 resourceId 才可确认 | `POST /resources/{id}/suspend|revoke` + 审计/级联 |
| 注册向导 | P07 | 4 步；挑战失败可重新获取；完成后回到资源列表 | `POST /resources/register`（mTLS+token+挑战） |
| 自检 | P11 | 运行 22 条原型断言并展示 PASS/FAIL | 不进入生产；仅评审工具 |

## 3. 状态与身份模拟（评审工具，生产不出现）

- `?scenario=normal|empty|loading|error|denied|conflict|stale|unknown|nocapacity`
- `?role=ops|sec|auditor|viewer`
- `?shot=<slug>`（截图模式：隐藏演示条/面板，按 slug 预置状态）
- 例：`flt-prototype.html?page=resourceDetail&res=dshres.tenant-a.node-03.dsh-01&scenario=stale`
- 例：`flt-prototype.html?shot=21-gate-denied-events`

## 4. 原型自检（22 条，仅原型逻辑）

`#selftest` 页由原型内 JS 实时计算，结果 **25/25 PASS**：

1. 成员判定为 AND：全部检查通过才 MEMBER
2. attestation 过期资源不进入候选（fail-closed）
3. 心跳 > 3×15s 判定 UNREACHABLE 且不接单
4. 跨租户资源被排除（SHR_TENANT_MISMATCH）
5. PENDING 资源不返回目录条目（空列表 + 200）
6. SUSPENDED / REVOKED 动作返回 403
7. 池容量取「池上限 / 成员可供 / 订阅」最小值展示
8. 无容量 → 排队 + 告警，不静默丢弃
9. 复证成功后 attestation 有效期延长（演示计算）
10. 复证失败不延长有效期
11. 心跳与证明分离：证明有效但 UNREACHABLE 不接单
12. 状态三重编码（文本 + 图标/符号 + 颜色）
13. 无 manage 权限时危险按钮禁用并给出原因
14. 容量/负载 UNKNOWN 不显示为 0
15. 池 revision 冲突不覆盖（409 语义）
16. 门禁拒绝事件包含 requestId 与审计引用
17. 未注册资源不泄露目录（空列表，不显示计数）
18. 知识边界：本原型不实现真实 mTLS/验签/调度

> 自检只证明**原型状态逻辑自洽**；不证明 API、数据库、mTLS、attestation、调度器或审计落库。未执行项见 [open-questions §3](./open-questions.md)。

## 5. 截图的生成与复现

- 26 张截图均使用 Edge Headless 渲染 `?shot=<slug>` 页面（1440×900）。
- 一键重渲染脚本：[`prototype/render-screenshots.ps1`](./prototype/render-screenshots.ps1)；命令与 slug 对照见 [screenshot-evidence.md](./screenshot-evidence.md) §2。
- 原型与截图的对应字段以 [design-handoff.md](./design-handoff.md) 为准；若改原型，必须同步重渲染截图并在 `screenshot-evidence.md` 注明变更。

## 6. 已知限制（NOT RUN / 待验证）

| 项 | 状态 | 说明 |
|---|---|---|
| 真实后端联调 | `NOT RUN` | 未实现 DSHResource/ExecutionPool/attestation API |
| 真实 mTLS / Ed25519 / nonce | `NOT RUN` | 原型仅模拟挑战成功/失败与 401 文案 |
| 调度器评分/容量收敛 | `NOT RUN` | 容量、排队为静态演示数据 |
| 1024px 以下响应式 | `NOT RUN` | 原型桌面优先；真实控制台需按响应式规范验收 |
| 浏览器矩阵 | 部分 | 仅 Edge Headless 1440×900 截图验证；未跑 Safari/Firefox |
| 无障碍自动化检测 | `NOT RUN` | 仅保留原生控件与文本+符号+颜色三重编码 |
| Human 评审 | 未开始 | 三评审点未确认，设计基线未冻结 |
