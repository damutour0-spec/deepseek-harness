# DELIV 可交互原型说明

- 状态：DRAFT（演示原型；未冻结）
- 原型文件：[prototype/deliv-prototype.html](./prototype/deliv-prototype.html)（单文件、零外部依赖、无网络请求、无后端）
- 数据性质：**PROTOTYPE 演示数据**；页面中的签名、digest、Ready 证据、Lease 均为浏览器内状态模拟，不是后端事实，也不构成 E1/E2/E3 环境证据或验收结论。
- 参考截图：[high-fidelity-ui](./high-fidelity-ui.md)、[screenshot-evidence](./screenshot-evidence.md)

## 1. 运行方式

1. 用 Edge/Chrome 直接打开 `prototype/deliv-prototype.html`（窗口 ≥ 1280×800；推荐 1440×900）。
2. 默认进入 **DSH 客户端 · DLV-01 会话准备**；底部“导览”按钮显示原型导览条（也可 `?demo=1`）。
3. 原型包含两个产品面：**DSH 客户端**（会话交付链路 ①～⑨）与**治理控制台**（会话证据 / 诊断 / ReleaseManifest / Lease）。导览条可切换产品面。
4. 如需直达某页，使用 §2 的 URL 参数；截图复现需追加 `&shots=1`（隐藏导览条、冻结 spinner）。
5. 自检：`?selftest=1`（结果页也可 `?shot=selftest`）。

> 原型中的“模拟强制项失败 / 模拟可选降级 / 模拟证据被拒绝 / 模拟租约过期 / 手动续租”按钮均为**演示专用**，生产不得提供等价入口（尤其不得提供“强制 Ready / 跳过验签 / 忽略时钟偏差”）。

## 2. URL 参数

| 参数 | 取值示例 | 说明 |
|---|---|---|
| `shot` | `dv-01`～`dv-09`、`dv-05b`、`a1`～`a4`、`selftest`；别名：`loading`、`failed`、`degraded`、`evidence`、`evidence-invalid`、`session`、`terminated`、`offline`、`superseded`、`admin-session-evidence`、`admin-load-diagnosis`、`admin-release-manifest`、`admin-lease` | 直达页面/状态 |
| `shots` | `1` | 截图模式：隐藏导览条、冻结动画；**截图必须带此参数** |
| `demo` | `1` | 显示原型导览条（交互演示用） |
| `selftest` | `1` | 运行 21 项原型逻辑自检 |

示例：

```text
file:///.../pd-deliv/prototype/deliv-prototype.html?shot=dv-03&shots=1
file:///.../pd-deliv/prototype/deliv-prototype.html?shot=a1&shots=1
file:///.../pd-deliv/prototype/deliv-prototype.html?selftest=1
```

## 3. 覆盖范围

### 3.1 DSH 客户端（9 页 + 1 状态变体）

| 页面/状态 | 内部视图 | 可交互内容 |
|---|---|---|
| DLV-01 会话准备 / Manifest 校验 | `dv01` | 7 项校验清单（静态全过）、开始装载、“模拟被取代” |
| DLV-02 类型化装载清单 | `dv02` | 强制/可选/失败计数、装载进度、逐项状态；模拟强制失败/可选降级（演示）；强制全绿后生成 Ready |
| DLV-03 装载失败 | `dv03` | 失败详情、折叠的完整清单、重试（700ms 后变为全绿 → 返回装载）、重新获取 Manifest、放弃 |
| DLV-04 可选降级 | `dv04` | DD-31 策略开关（允许/不允许）、degraded 清单、修复可选资源、生成 Ready（按策略） |
| DLV-05 Ready 证据 | `dv05` | 证据绑定、loaded[]、签名信封、11 项校验、进入会话、模拟证据被拒绝 |
| DLV-05b 证据被拒绝 | `dv05b` | 失败校验项、错误码、重新上报（换 nonce）、终止 |
| DLV-06 DSH 会话 | `dv06` | 发送消息（Enter）、工具调用演示、手动续租（sequence+1）、查看证据、模拟租约过期、撤销并终止 |
| DLV-07 立即终止 | `dv07` | 冻结记录、时间线、查看证据、重新启动（新会话） |
| DLV-08 离线挂起 | `dv08` | 只读记录、重试连接（→ 补记终止）、新建会话 |
| DLV-09 Manifest 被取代 | `dv09` | 校验失败项、原因链、新建会话、查看证据 |

### 3.2 治理控制台（4 页）

| 页面 | 内部视图 | 可交互内容 |
|---|---|---|
| DLV-C01 会话证据 P22 | `a1` | 会话列表筛选（全部/需关注/READY/DEGRADED/LOAD_FAILED/TERMINATED）、点击行切换证据链详情（READY / DEGRADED_READY / LOAD_FAILED / MANIFEST_READY / TERMINATED 等不同详情）、导出（弹窗提示再授权） |
| DLV-C02 装载失败诊断 | `a2` | 错误码分布、失败明细、健康告警、处置建议（只读）、导出提示 |
| DLV-C03 ReleaseManifest | `a3` | 元数据、entries 表、取代历史、跳转会话证据 |
| DLV-C04 Lease 监控 | `a4` | 状态筛选（全部/需关注/ACTIVE/ISSUED/REVOKED/EXPIRED）、状态机、告警、导出提示 |

### 3.3 关键交互（按设计规则）

1. **DLV-01 → DLV-02**：只有“开始装载”推进；未校验通过不出现装载。
2. **DLV-02 强制项未全绿**：门禁条为红/琥珀，“生成 Ready”禁用；模拟可选失败 → DLV-04；模拟强制失败 → DLV-03。
3. **DLV-03 重试**：点击“重试失败项”后 attempt+1，700ms 后全绿回到 DLV-02；不改变版本/授权；不提供降级入口。
4. **DLV-04 策略开关**：选择“不允许”时横幅转红、按钮禁用、门禁文案说明“策略模拟（DD-31=不允许）”。
5. **DLV-05 进入会话**：仅在校验通过时可用（Lease 置 ACTIVE）；证据被拒绝时只能重新上报/终止。
6. **DLV-06 续租**：手动续租后 sequence+1（演示旧 Lease 立即失效的语义）；“撤销并终止”进入 DLV-07；输入禁用。
7. **DLV-08 重试连接**：进入 DLV-07 并显示“恢复后补记终止”，不复活会话。
8. **管理端只读**：所有“导出”动作弹出提示（需 `sec.audit.export` + 写 `AUDIT_EXPORTED`），原型不产生真实导出；无任何激活/强制/跳过操作。

### 3.4 原型未覆盖（明确边界）

- 真实签名/验签、Manifest 拉取、HTTP API、数据库、并发与幂等冲突。
- 真实 DSH 装载（Skill 内容寻址下载、只读 overlay、connector 建连、PEP 安装）。
- 工具调用的真实 Gateway/ToolGrant/PEP 拦截；原型仅展示状态与哈希占位。
- 多会话并发、大列表虚拟滚动、导出任务异步进度、移动端适配。
- Event 线（自动化订阅/调度/复核）——非 DELIV 本包范围。

## 4. 演示走查路径（约 8 分钟）

| 步 | 操作 | 预期 |
|---|---|---|
| 1 | 打开 `?shot=dv-01&demo=1` | 看到创建会话、7 项校验、固定版本与租约 |
| 2 | 点“开始装载 →” | 进入类型化清单，强制 3/7、可选 0/2 |
| 3 | 点“模拟强制项失败” | 进入 LOAD_FAILED，无进入会话入口，只有重试/重新获取/放弃 |
| 4 | 点“重试失败项” | attempt 2，短暂装载后全绿，可生成 Ready |
| 5 | 点“生成 Ready 并进入会话” | 证据页 11/11，Lease ACTIVE |
| 6 | 点“进入会话” | 会话页：固定版本/工具子集/数据范围/Lease；发送消息 |
| 7 | 点“撤销授权并终止” | TERMINATED partial，输入禁用，时间线/证据保留 |
| 8 | 切换“治理控制台” → 会话证据 | 查看证据链、审计、只读导出提示 |
| 9 | 打开 `?shot=dv-04&demo=1`，切换 DD-31“不允许” | 同一降级会话变为拒绝（策略模拟） |

## 5. 已执行的验证与证据

```powershell
# 在仓库根目录执行（Windows PowerShell）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".tasks\review\EAAGP-004-v2\pd-deliv\prototype\render-screenshots.ps1"
```

- 生成 15 张 1440×900 PNG 到 `assets/`，并写入 `evidence/screenshot-hashes.json`（含 sha256、字节数、URL、生成时间）。
- 生成 `evidence/selftest-dom.html`（`?selftest=1` 的 DOM 文本）；其中 PASS=21、FAIL=0（规则：`<td><span class="pill p-green">PASS</span></td>` 计数）。
- 原型 JS 通过 `node --check` 语法检查。
- 截图逐张人工检视：无文字重叠/裁切、关键区块完整、CJK 正常渲染。

详细证据与 NOT RUN 见 [screenshot-evidence](./screenshot-evidence.md)。

## 6. 评审建议路径

1. 先看 DLV-01→02→03→05（主线 + 失败分支），判断“为什么不能 Ready/怎么恢复”是否清楚。
2. 再看 DLV-04 的 DD-31 双策略，确认降级语义是否符合业务预期。
3. 再看 DLV-06/07/08，确认固定版本、工具子集、数据范围、终止与离线是否符合真实使用习惯。
4. 最后看管理端 C01～C04，确认只读边界与证据可核对性。

## 7. 已知限制与后续

| 限制 | 处理 |
|---|---|
| 演示数据非后端事实 | 文档与页面均标注 PROTOTYPE；验收须以真实环境证据为准 |
| 无真实密码学验证 | 契约见 [resource-manifest-contract](../architect/resource-manifest-contract.md)、[ready-evidence-schema](../architect/ready-evidence-schema.md)；实现另行 Task Order |
| 无真实 API 联调 | 页面—API 映射见 [design-handoff](./design-handoff.md)，待 Architect 回填 |
| DD-31 未决 | DLV-04 双策略仅为演示，最终按 Human 决策收敛 |
| 多会话/大数据量 | 后续补充列表容量与虚拟滚动设计 |
