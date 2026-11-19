# Interactive Prototype — EAAGP-004-v2 Marketplace（阶段二）

- 文档状态：DRAFT（待 Human 评审点三）
- 原型文件：
  - 管理后台：[prototype/index.html](./prototype/index.html)（治理面，锁定单链路 + 双模式设计中的后台部分）
  - DSH 客户端：[prototype/dsh-client.html](./prototype/dsh-client.html)（消费面，独立客户端窗口，Session 资源装载链路）
  两者均为单文件、零外部依赖、可直接双击打开；**不是同一个 UI 壳里的两个 tab**。
- 技术形态：HTML + CSS + 原生 JavaScript；无构建、无网络请求、无后端
- 数据性质：**演示数据（PROTOTYPE DATA）**。页面内的审批、安装、ready、审计均为浏览器内状态模拟，不是后端事实，也不构成 E1～E3 环境证据或验收结论。

> ⚠ **2026-11-11 产品定位调整（部分更新）**：管理后台与 DSH 是**两个独立产品面**。管理后台原型保持治理流程；DSH 消费面由独立 [dsh-client.html](./prototype/dsh-client.html) 呈现（选择 Agent → 类型化装载 → Ready → 会话/终止，自检 4/4）。**尚未包含** Event 线（订阅/池调度/高风险复核/停用终止）与管理后台 P15～P22 新页面。

## 1. 运行方式

1. 直接用浏览器打开 `prototype/index.html`（推荐 Edge/Chrome，窗口 ≥ 1280×800）。
2. 默认进入 **DEMO 步骤 1（上架）**，顶部绿色演示条可逐步走查 10 步：`上一步 / 下一步 / 重置`。
3. 右侧固定按钮「状态模拟 / 演示数据」可切换 8 类页面状态与快捷场景。
4. 右上角「身份」下拉可切换 6 个角色（发布方、审核方、业务用户、审批人、审计员、授权管理员），用于验证权限与职责分离。
5. 如需直接查看某个页面/状态，使用 URL 参数（见 §2）。
6. 管理后台自检：URL 追加 `?selftest=1`，执行 12 项演示逻辑检查。
7. **DSH 客户端**：单独打开 `prototype/dsh-client.html`；左侧「企业 Agent 市场」→「启动会话」→ 类型化装载（本地工具失败）→ 重试 → Ready → 会话 → 撤销终止；DSH 自检 `?selftest=1` 为 4/4。

> 原型的“模拟节点上报（演示）”按钮只用于展示 UNKNOWN → ready 的状态变化，按钮旁与页面说明均明确标注。真实实施不得提供该入口，也不得伪造 ready。

## 2. URL 参数（便于评审直达与截图复现）

### 2.1 管理后台 `prototype/index.html`

| 参数 | 取值示例 | 说明 |
|---|---|---|
| `shot` | `catalog`、`detail`、`detail-stale`、`editor`、`review`、`review-queue`、`acquire`、`request`、`approval`、`approval-queue`、`requests`、`installations`、`install-unknown`、`install-ready`、`publisher`、`audit`、`notfound`、`catalog-empty`、`demo` | 直达指定页面/状态 |
| `scenario` | `normal`、`empty`、`loading`、`error`、`denied`、`conflict`、`stale`、`unknown` | 覆盖页面状态 |
| `role` | `publisher`、`reviewer`、`consumer`、`approver`、`auditor`、`admin` | 覆盖当前身份 |
| `demoBar` / `panel` | `0` | 隐藏演示条 / 状态模拟按钮 |
| `selftest` | `1` | 管理后台自检（12 项） |

### 2.2 DSH 客户端 `prototype/dsh-client.html`

| 参数 | 取值示例 | 说明 |
|---|---|---|
| `shot` | `dsh-market`、`dsh-loading`、`dsh-ready`、`dsh-session`、`dsh-terminated`、`dsh-unregistered`、`dsh-agents` | 直达 DSH 消费面状态 |
| `selftest` | `1` | DSH 自检（4 项） |
| `demo` | `1` | 显示底部 DSH 四步演示条 |

示例：`index.html?shot=install-unknown&demoBar=0&panel=0`；`dsh-client.html?shot=dsh-loading`。

## 3. 覆盖范围

### 3.1 页面（14 + 404/403/自检）

| 页面 | 原型路由（内部 page） | 可交互内容 |
|---|---|---|
| P01 市场目录 | `catalog` | 搜索、领域/兼容性/风险筛选、清空、加载更多、卡片下钻 |
| P02 条目详情 | `detail` | 能力条、四个 Tab（概览/风险/修订/治理事实）、申请、新修订、下架、撤权（管理员） |
| P03 获取/升级申请 | `acquire` | 目标环境/实例、数据范围、用途校验、payloadHash 预览、提交、幂等与 409 |
| P04 我的上架 | `publisher` | 状态筛选、查看、创建新修订、下架确认、外部链接 404 演示 |
| P05 上架编辑器 | `editor` | 4 步向导、来源资格（不可选原因）、字段校验、完整性清单、提交审核 |
| P06 上架审核队列 | `review` | 队列、空状态、下钻 |
| P07 上架审核详情 | `reviewDetail` | 证据核对、修订差异、通过/驳回、职责分离、stale 需重核 |
| P08 我的获取 | `requests` | 列表、状态、下钻 |
| P09 申请详情 | `requestDetail` | 时间线、绑定信息、查看审批、开始安装、取消、对账、升级 |
| P10 市场审批队列 | `approvals` | 队列、下钻 |
| P11 审批详情 | `approvalDetail` | 固定事实核对、通过/拒绝、职责分离、过期失效 |
| P12 安装与运行 | `installations` | 双轨状态列表、下钻 |
| P13 安装详情 | `installationDetail` | 双轨卡、UNKNOWN 原因、对账、演示回执、升级 |
| P14 市场审计 | `audit` | 事件筛选、详情弹窗、导出再授权、空状态 |
| 404 | `notfound` | 隐藏/下架/无权限统一 404 |
| 403 | `denied`（状态） | 无权限面板 + requestId |
| 自检 | `selftest` | 12 项逻辑检查结果 |

### 3.1.1 DSH 消费面（独立原型 `prototype/dsh-client.html`，2026-11-11 新增）

> DSH 是独立客户端，不在管理后台 UI 内。下表 page 为 `dsh-client.html` 内部视图。

| 页面/流程 | 内部视图 | 可交互内容 |
|---|---|---|
| 企业 Agent 市场 | `market` | 已注册资源门禁、未授权/已授权、启动会话、我的岗位入口 |
| 会话装载 | `loading` | 按类型装载清单、强制/可选、失败项、重试、Ready 门禁 |
| DSH 会话 | `session` | 固定版本/Lease/数据范围、对话、Gateway/LOCAL 工具、撤销终止 |
| 我的岗位 / 自动化 | `agents` / `automation` | 授权态、Event 线占位说明 |
| DSH 自检 | `?selftest=1` | 4 项逻辑检查（装载 fail-closed、重试、Ready、终止） |

### 3.2 DEMO 10 步（与原型的对应）

| 步 | 原型起始页面 | 建议操作 | 预期 |
|---|---|---|---|
| 1 上架 | 编辑器步骤 1 | 选 `rel_001` → 下一步 → 填写/预填 → 预览 → 提交审核 | Listing=待审核，出现 SEC 上架待办 |
| 2 审核 | 审核队列 | 打开详情 → 通过；或先切到发布方验证按钮禁用 | Listing=已上架，目录出现 |
| 3 发现 | 市场目录 | 搜索「质量」/筛选；再搜不存在词看空状态 | 仅出现有权条目 |
| 4 详情 | 条目详情 | 查看三条证据与 digest、切换 Tab；状态模拟切 stale | 证据/能力/风险清晰；stale 阻断申请 |
| 5 申请 | 申请表单 | 填写用途 → 提交；再提交一次（幂等）；切冲突状态看 409 | 原申请返回 / 409 面板，无第二次副作用 |
| 6 审批 | 审批详情 | 以审批人通过；切到业务用户看自审禁用 | 申请=已批准；自审被拒 |
| 7 安装 | 申请详情 | 开始安装 → 查看 UNKNOWN → 点“模拟节点上报（演示）” | 受理≠ready；回执后才 ready |
| 8 升级 | 我的上架 | 创建 v1.3 修订 → 提交 → 审核方通过 → 业务用户发起升级 | 新修订、新申请、新审批；旧安装不变 |
| 9 撤权 | 条目详情（管理员） | 撤销授权 → 切业务用户刷新 → 尝试申请 | 申请 DENY，历史保留 |
| 10 下架 | 我的上架 | 下架（确认）→ 回目录 / 模拟外部链接 | 目录隐藏、统一 404、历史可查 |

### 3.3 状态（8 类）

正常 / 空 / 加载 / 错误 / 无权限 / 冲突 / stale / UNKNOWN 均可在「状态模拟」中切换；各页具体表现见 [ui-state-matrix](./ui-state-matrix.md)。

### 3.4 原型未覆盖（明确边界）

- 不接真实后端、SEC/RBR/FLT/AST：所有数据在浏览器内。
- 不做真实节点、真实 mTLS、企业 CA、企业微信。
- 不做跨租户共享（二期）、评价反馈、计费。
- 不实现浏览器端权限判定：角色切换只改变页面能力投影，真实授权仍由 PEP 决定。
- 不做多用户并发会话：并发冲突/幂等通过状态模拟与逻辑检查表达，不等同真实并发测试。
- 刷新浏览器会重置为步骤 1（无持久化），这是原型预期行为。

## 4. 交互实现要点（对应设计规则）

| 交互 | 原型实现 | 设计规则 |
|---|---|---|
| 来源资格 | 不合格来源 `disabled` 并显示原因；合格来源才可选中 | PR-01/02、BRB-E1 |
| 提交上架 | 必填校验 → 生成 Revision=待审核 + SEC `market-listing-review` 待办 | PR-04/07 |
| 审核职责分离 | 非审核角色决策按钮禁用 + 横幅说明；构造操作返回拒绝提示 | PR-07 |
| 申请固定版本 | Revision/Release/数据范围只读绑定 | PR-16/17 |
| 幂等 | 第二次同载荷提交提示“已提交，显示原申请”，申请数量不变 | PR-18、BRB-E3 |
| 冲突 | 载荷变化 → 409 面板，不产生第二次申请 | PR-18 |
| 审批失效 | 过期/参数变化状态 → 决策与安装禁用 | PR-20、BRB-E4 |
| 安装受理 | “开始安装”生成快照，状态 DEPLOYED / UNKNOWN，ready=false | PR-22/23、BRB-E6 |
| ready | 仅“模拟节点上报（演示）”后 Observed=Desired → ready | PR-23 |
| 升级 | 新来源 → 新修订 → 新申请 → 新审批 → 新快照；无 latest | PR-16、BRB-R4 |
| 撤权 | 确认弹窗 → 后续申请禁用 + 历史保留 | PR-24、BRB-E7 |
| 下架 | 确认弹窗列影响 → 目录隐藏、直链 404、历史保留 | PR-10、BRB-E8 |
| 审计导出 | 再授权弹窗填写原因 → 新增 AUDIT_EXPORTED | PR-24、REQ-MKT-010 |
| 统一 404 | 隐藏/下架/无权限同一页面与文案 | PR-11、BRB-E2 |

## 5. 已执行的验证与证据

> 以下为**原型自检证据**，不是后端联调、不是 QA 验收、不是 Human 业务验收。

| 检查 | 命令/方式 | 结果 | 证据 |
|---|---|---|---|
| JS 语法检查 | 分别提取两个原型的 `<script>` 后 `node --check` | PASS（`JS SYNTAX OK` ×2） | 本次会话执行记录；临时文件已清理 |
| 管理后台原型自检 | Edge Headless 打开 `index.html?selftest=1` | **12/12 PASS**（原链路 + 8 状态） | [assets/19-selftest.png](./assets/19-selftest.png) |
| DSH 客户端自检 | Edge Headless 打开 `dsh-client.html?selftest=1` | **4/4 PASS**（装载 fail-closed、重试、Ready、终止） | [assets/26-dsh-selftest.png](./assets/26-dsh-selftest.png) |
| 高保真截图 | Edge Headless `--headless=new --screenshot`，1440×900 | 26 张，均实际渲染（19 管理后台 + 6 DSH + 1 DSH 自检） | `assets/01-*.png` ～ `assets/26-*.png` |
| 手工视觉检查 | 逐张读取截图 | 无文字重叠/裁切；导航与状态可读 | 本文件与 [high-fidelity-ui](./high-fidelity-ui.md) 引用的图片 |
| 真实后端/权限/持久化 | — | **NOT RUN** | 本阶段只做产品与 UI/UX 设计，不启动实施 |
| 多用户并发、真实节点 ready | — | **NOT RUN** | 需开发阶段 E1～E3 环境执行 |

### 复现命令（Windows PowerShell / Edge）

```powershell
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$base = 'file:///E:/work/deepseek%20harness/.tasks/review/EAAGP-004-v2/prototype/index.html'
& $edge --headless=new --disable-gpu --no-first-run `
  --user-data-dir="$env:TEMP\edge-marketplace-shot" `
  --window-size=1440,900 `
  --screenshot=".\assets\02-detail.png" `
  "${base}?shot=detail&demoBar=0&panel=0"
```

> 注：连续启动 Edge 时每次使用不同 `--user-data-dir` 并间隔约 1–2 秒，避免浏览器单例竞争导致截图未生成。

## 6. 评审建议路径（约 10 分钟）

1. 打开原型 → 看步骤 1，点击不合格来源（无反应但显示原因）→ 提交合法来源。
2. 顶部 `下一步` 进入审核 → 通过 → 目录出现条目。
3. 打开条目详情 → 看证据与能力 → 状态模拟切 stale → 观察申请被阻断 → 切回正常。
4. 申请 → 重复提交（幂等）→ 进入审批 → 通过 → 开始安装 → 看 UNKNOWN → 演示回执后 ready。
5. 切到发布方 → 创建 v1.3 修订 → 审核方通过 → 业务用户升级（新审批）。
6. 切管理员撤权 → 切业务用户看申请 DENY；再下架 → 模拟外部链接看 404。
7. 管理后台打开 `?selftest=1` 查看 12 项 PASS；DSH 客户端打开 `?selftest=1` 查看 4 项 PASS。
8. 单独打开 `prototype/dsh-client.html`（DSH 客户端）：企业 Agent 市场 → 启动会话 → 装载失败（本地工具）→ 重试 → Ready → 会话 → 撤销终止。

## 7. 已知限制与改进方向（阶段三/四处理）

| 限制 | 影响 | 建议 |
|---|---|---|
| 全部为内存状态 | 不能验证持久化、幂等存储、审计完整性 | Architect 在阶段三定义数据模型与 API；Developer 在阶段六实现真实链路 |
| 无真实 PEP | 角色切换只做界面投影 | 阶段三权限矩阵 + 阶段四联合校验确认真实拒绝路径 |
| DSH 原型为独立模拟窗口 | 不验证 DSH 插件嵌入/客户端升级/本地执行器 | 阶段三确认 DSH 集成形态与执行器契约 |
| 无真实异步/轮询 | UNKNOWN 通过演示按钮推进 | 阶段三定义对账 API、超时策略与前端轮询/退避 |
| 审批 kind 过滤能力未在现有后端确认 | P10 假设 SEC 支持按 kind 查询 | 见 [open-questions](./open-questions.md) OQ-02、[design-handoff](./design-handoff.md) §5 |
| 截图仅 1440×900 | 未验证移动端/窄屏细节 | 阶段四按控制台响应式规范补测 |
