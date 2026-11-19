# 截图证据（T4-SEC · pd-sec · v2 修订稿）

- 文档状态：**DRAFT / REVISED（2026-11-12）**；未冻结。
- 采集对象：[`prototype/sec-console.html`](./prototype/sec-console.html)（本地 `file://`，单文件零依赖）
- 采集工具：[`tools/capture-screenshots.mjs`](./tools/capture-screenshots.mjs)（Chrome Headless CDP；**零 npm 依赖**，不是生产代码）
- 采集结果：[`evidence/capture-result.json`](./evidence/capture-result.json)
- 采集时间：2026-11-13 10:28（Asia/Shanghai；`generatedAt` = 2026-11-13T02:28:26.713Z）
- 浏览器：`C:\Program Files\Google\Chrome\Application\chrome.exe`（Headless new）
- 视口：**1440 × 900**，`deviceScaleFactor=1`，`--hide-scrollbars`

## 1. 复现方式

```powershell
& "C:\Program Files\nodejs\node.exe" ".tasks/review/EAAGP-004-v2/pd-sec/tools/capture-screenshots.mjs"
```

- 依赖：本机 Chrome；Node.js ≥ 22（内置 `WebSocket`，不安装任何包）。Chrome 路径不同可设 `CHROME_PATH`。
- 单张复现：`prototype/sec-console.html?shot=<id>`；自检 `?selftest=1`。
- 截图锚点列表见工具内 `SHOTS` 数组（`id` 与文件名后缀一致）。

## 2. 采集结果摘要

| 指标 | 结果 |
|---|---|
| 截图数量 | **48 / 48** |
| 尺寸 | **48/48 = 1440×900**（脚本读取 PNG IHDR 校验） |
| 页面加载运行时异常 | **0** |
| 横向溢出 | **0**（48/48 `scrollWidth ≤ innerWidth`） |
| 原型自检 | **32 / 32 PASS**（[48-selftest.png](./assets/48-selftest.png)） |
| 采集失败项 | 无 |

## 3. 截图清单

`sha256` 前缀用于核对文件未被替换；完整值可由 `Get-FileHash` 复算。

| # | 文件 | 页面 / 状态 | 尺寸 | sha256（前 16） |
|---|---|---|---|---|
| 1 | [01-grant-list.png](./assets/01-grant-list.png) | P01 授权管理 · 正常（生效中/待审批/撤销/到期/取代） | 1440×900 | `151bd1ff635f328d` |
| 2 | [02-grant-detail.png](./assets/02-grant-detail.png) | P02 授权详情 · 正常（固定版本/能力裁剪/环境/运行投影/审计） | 1440×900 | `1a953dd3b8d6e002` |
| 3 | [03-grant-revoke-impact.png](./assets/03-grant-revoke-impact.png) | M01 撤销影响确认模态 · 正常（原因必填 + 二次确认） | 1440×900 | `bff67c77679118df` |
| 4 | [04-grant-list-empty.png](./assets/04-grant-list-empty.png) | P01 空数据（筛选为空 ≠ 读取失败） | 1440×900 | `2c74df9ae946a563` |
| 5 | [05-grant-list-loading.png](./assets/05-grant-list-loading.png) | P01 加载中（骨架，不显示 0 条） | 1440×900 | `b25e032865f0e4c4` |
| 6 | [06-grant-list-error.png](./assets/06-grant-list-error.png) | P01 读取失败（错误码 + requestId + 重试） | 1440×900 | `b6dc8b6e0079627c` |
| 7 | [07-grant-list-denied.png](./assets/07-grant-list-denied.png) | P01 无权限（403，不泄露对象存在性） | 1440×900 | `43f172b49e1e75e3` |
| 8 | [08-grant-list-stale.png](./assets/08-grant-list-stale.png) | P01 投影 STALE（越权审计员只读视角） | 1440×900 | `89673329f89b825a` |
| 9 | [09-revocation-board.png](./assets/09-revocation-board.png) | P03 撤权联动看板 · 正常（进行中/partial/UNKNOWN 批次） | 1440×900 | `dedd6bccc6a60460` |
| 10 | [10-revocation-board-empty.png](./assets/10-revocation-board-empty.png) | P03 空数据（近期无联动触发） | 1440×900 | `1ba9d4e30b6e7f7f` |
| 11 | [11-revocation-board-unknown.png](./assets/11-revocation-board-unknown.png) | P03 UNKNOWN 视角（回执缺失，不显示成功） | 1440×900 | `ad75adf68445266a` |
| 12 | [12-revocation-detail.png](./assets/12-revocation-detail.png) | P04 联动详情 · partial 收尾（安全点 + 补偿） | 1440×900 | `8990f15d5faaa0c1` |
| 13 | [13-revocation-detail-unknown.png](./assets/13-revocation-detail-unknown.png) | P04 联动详情 · TERMINATED_UNCERTAIN（不显示绿色成功） | 1440×900 | `a91bf216db5fcfad` |
| 14 | [14-revocation-fencing.png](./assets/14-revocation-fencing.png) | P04 联动详情 · fencing/epoch 与授权失效先于终止 | 1440×900 | `0e9e7915ffe27104` |
| 15 | [15-revocation-risk.png](./assets/15-revocation-risk.png) | P04 联动详情 · 风险处理/关闭条件（STALE 投影） | 1440×900 | `dda8f3f7be33f647` |
| 16 | [16-approval-queue.png](./assets/16-approval-queue.png) | P05 审批中心 · 正常（四类 kind 切换） | 1440×900 | `2903316ec61bf8f9` |
| 17 | [17-approval-queue-empty.png](./assets/17-approval-queue-empty.png) | P05 空数据（当前筛选无待办） | 1440×900 | `85a8dc898dbf96bc` |
| 18 | [18-approval-queue-loading.png](./assets/18-approval-queue-loading.png) | P05 加载中（骨架） | 1440×900 | `eb9f027bbb5f78a0` |
| 19 | [19-approval-grant.png](./assets/19-approval-grant.png) | P06 审批详情 · market-agent-grant（校验项全通过） | 1440×900 | `c6b03a7ab5372138` |
| 20 | [20-approval-grant-mismatch.png](./assets/20-approval-grant-mismatch.png) | P06 审批详情 · payloadHash 不一致 → INVALIDATED，禁止决策 | 1440×900 | `fcccf907311766bd` |
| 21 | [21-approval-grant-sod.png](./assets/21-approval-grant-sod.png) | P06 审批详情 · 职责分离失败（申请人=决策人） | 1440×900 | `569568f86d18f448` |
| 22 | [22-approval-subscribe.png](./assets/22-approval-subscribe.png) | P06 审批详情 · market-automation-subscribe | 1440×900 | `c779654c457d686e` |
| 23 | [23-approval-listing.png](./assets/23-approval-listing.png) | P06 审批详情 · market-listing-review | 1440×900 | `731b9fb411541c0e` |
| 24 | [24-approval-decided.png](./assets/24-approval-decided.png) | P06 审批详情 · 已决策回执（nonce 已消费 + append-only） | 1440×900 | `f8a9bd2f9152aa93` |
| 25 | [25-resource-revocation-view.png](./assets/25-resource-revocation-view.png) | P05 审批中心 · 资源吊销（双人复核）视图 | 1440×900 | `60bdc285c6acf146` |
| 26 | [26-resource-202.png](./assets/26-resource-202.png) | P05 资源吊销 · R-05 202 REQUESTED（资源状态不变） | 1440×900 | `c3cccbfad6bae79c` |
| 27 | [27-resource-sod.png](./assets/27-resource-sod.png) | P05 资源吊销 · 申请人不可审批（SoD） | 1440×900 | `402afc778d8135bd` |
| 28 | [28-resource-request-modal.png](./assets/28-resource-request-modal.png) | P05 发起吊销（需二次确认）模态 | 1440×900 | `5a9b687417429dc6` |
| 29 | [29-resource-breakglass.png](./assets/29-resource-breakglass.png) | P05 break-glass 立即吊销模态（24h 补复核） | 1440×900 | `b340bcb6c2419f95` |
| 30 | [30-activation-receipt.png](./assets/30-activation-receipt.png) | P06 审批详情 · 跨模块激活回执 RECEIPT_LOST（不显示已生效） | 1440×900 | `c27e95ef53352fb7` |
| 31 | [31-bulk-approval.png](./assets/31-bulk-approval.png) | P06 审批详情 · 批量撤权 kind（影响快照 + 二次审批） | 1440×900 | `650b1d5b2f95e8e0` |
| 32 | [32-principal-list.png](./assets/32-principal-list.png) | P09 身份与主体 · 正常（Principal Registry 查询/同步异常） | 1440×900 | `0e2792974d217cb4` |
| 33 | [33-principal-detail.png](./assets/33-principal-detail.png) | P09 主体详情 · 岗位与关联授权/同步状态 | 1440×900 | `38f9f0186a488f51` |
| 34 | [34-principal-sync-exception.png](./assets/34-principal-sync-exception.png) | P09 主体详情 · 同步异常 UNKNOWN（不显示为有效） | 1440×900 | `deb9e7450541c743` |
| 35 | [35-principal-orphaned.png](./assets/35-principal-orphaned.png) | P09 主体详情 · 归属缺失 ORPHANED + 缺环 | 1440×900 | `a962d09c53f43fbf` |
| 36 | [36-bulk-request.png](./assets/36-bulk-request.png) | P12 批量撤权申请 · 影响快照 + 二次审批（不复用 M01） | 1440×900 | `56f2f40be96bf7cb` |
| 37 | [37-bulk-execution.png](./assets/37-bulk-execution.png) | P12 批量撤权执行 · 逐 Grant 结果（部分失败可重试） | 1440×900 | `2b4995fdc6baccb3` |
| 38 | [38-action-registry.png](./assets/38-action-registry.png) | P10 Action 注册表 · 只读治理视图 | 1440×900 | `9321cd5fcdf381a3` |
| 39 | [39-audit-links.png](./assets/39-audit-links.png) | P11 安全审计关联 · Principal→Termination 链路与缺环 | 1440×900 | `c63a03ab71af6309` |
| 40 | [40-audit-incident-chain.png](./assets/40-audit-incident-chain.png) | P11 SECURITY_INCIDENT 关联链（含 break-glass 缺复核） | 1440×900 | `1745453a2ac53e7d` |
| 41 | [41-keys-overview.png](./assets/41-keys-overview.png) | P07 密钥与信任库 · 正常（purpose 隔离 / 信任锚 / 验签事件） | 1440×900 | `664309a7e70af934` |
| 42 | [42-keys-empty.png](./assets/42-keys-empty.png) | P07 空数据（未配置密钥，不提供伪造创建） | 1440×900 | `527b9521f137e35d` |
| 43 | [43-key-detail.png](./assets/43-key-detail.png) | P08 密钥详情 · 正常（公钥指纹 / 轮换历史 / 验签自检） | 1440×900 | `50dd15cc8a429bec` |
| 44 | [44-key-detail-unknown.png](./assets/44-key-detail-unknown.png) | P08 密钥详情 · 信任锚同步 UNKNOWN | 1440×900 | `46548d519a1fea04` |
| 45 | [45-key-rotate.png](./assets/45-key-rotate.png) | P08 密钥轮换模态 · 重叠窗口确认 | 1440×900 | `17f1e85a429497b3` |
| 46 | [46-key-target-disabled.png](./assets/46-key-target-disabled.png) | P08 密钥详情 · 未实现 purpose 禁用轮换/验签 | 1440×900 | `77a4f0db026287f1` |
| 47 | [47-key-emergency.png](./assets/47-key-emergency.png) | P08 密钥详情 · 紧急吊销（NOT RUN）与正常轮换分离 | 1440×900 | `2bbe3914a96ed89e` |
| 48 | [48-selftest.png](./assets/48-selftest.png) | U01 原型自检（?selftest=1） | 1440×900 | `776d06776e8b982e` |

## 4. 目视检查记录

采集脚本自动检查：尺寸、溢出、运行时异常、页面 ready。人工目视检查了本轮新增/关键截图（约 20 张）：

- 授权/撤销：01、02、03、09、14、15
- 审批：16、19、20、21、30（激活回执）、31（批量审批）
- 身份/批量/审计/注册表：32、33、34、35、36、37、38、39、40
- 资源吊销：25、26、27、28、29
- 密钥：41、43、45、46、47
- 自检：48

其余截图未逐张人工目视，依赖固定 1440×900 视口、布局复用已检查页面、脚本无溢出/异常断言。**这是设计交付检查，不是 QA 视觉验收。**

### 4.1 本轮修订中修复的问题（记录）

| 问题 | 修复 |
|---|---|
| 批量撤权目标包含 PENDING Grant（与“仅 ACTIVE 可撤销”矛盾） | 调整为 2 个 ACTIVE Grant；影响快照/审批 payload/执行结果对齐 |
| P06 仍以“前端复算 Hash”描述 | 改为 SEC-R12 服务端计算五字段（原始/期望/当前/结果/失效原因） |
| 已决策页用当前状态评价历史决策 | 保留“决策时快照（append-only）” |
| 未实现 purpose 仍可轮换/验签 | P07 标注“目标能力，尚未开放”；P08 禁用操作并区分紧急吊销（NOT RUN） |
| 无 Principal/批量/注册表/审计关联入口 | 新增 P09～P12 与对应截图 |
| 撤权页缺少责任模块/异常/fencing/风险/关闭条件 | P03/P04 增加责任模块、异常分类、fencing、风险处理与关闭条件 |
| 批量撤权复用单条撤销模态 | 独立 P12 流程 + `market-grant-bulk-revoke` 审批 + 逐 Grant 结果 |

## 5. 证据边界（NOT RUN）

- 截图来自**本地单文件原型**，不调用后端、不连接数据库、不执行真实签名验签。
- 演示数据为合成 ID/digest，不是真实治理事实。
- 自检 32/32 是原型内逻辑检查，**不是 QA/E2E、不是 E1～E3 证据、不是 Human 验收**。
- 未验证真实 API、审批事务、激活回执、批量执行、fencing/epoch、终止回证、密钥轮换。
- 未做跨浏览器/移动端截图；仅 Chrome Headless 1440×900。
