# 模块任务卡：与四项实测并行推进（2026-11-13）

- 依据：H-12、H-13（CONFIRMED，2026-11-12）；C2、C3、D1、D2、G3、H-1、H-4、S-C、FLT-D1～D5、ADR-0007、ADR-0012
- 协作方式：**决策入账、按职责认领、小步闭环**；跨模块只通过对外契约 + decision-log 对齐，不改对方设计稿。
- 状态：**已认领推进（2026-11-13）**；共 **30 张卡**：18 通过 / 7 有条件通过 / 3 不通过 / 1 无证据 / 1 证据不足（详见 `acceptance-2026-11-13.md`）
- 分组：A 马上可开工；B 等实测结果；C 欠账清理；D 页面设计（由各模块 PD 在模块任务内交付，与实测同步完成落盘）。人日为估算，未经实测。

---

## A. 马上可开工（和实测结果无关）

### TC-MGR-01 回写 H-12 / H-13　✅ 已完成
- 主责：Manager
- 依据：H-12、H-13
- 内容：`decisions/h12-h13-execution-and-review-gate.md` 末尾 §L 原文贴进 `decision-log.md`；`adopted-decisions.md` H-1～H-11 后追加 H-12、H-13
- 不做：不改 ADR 正文
- 完成标准：`decision-log.md` 检索到 H-12/H-13，状态 CONFIRMED
- 估算：0.2 人日

### TC-RUN-01 终止契约补「DSH 机制映射」
- 主责：RUN（Architect 协助）
- 依据：H-12、D1、D2、H-4、ADR-0012
- 内容：`immediate-termination` 新增一节：SP1（拒绝新调用、在途跑完、停止标志待实测）/ SP2（本任务进程 `shutdown`）/ SP3（强杀整棵进程树）/ 超宽限 10s 自动升 SP3 记 `TERMINATED_UNCERTAIN`、证据截止 30s / ACP 备选切换条件
- 不做：不改 D1/D2 结论、不改 ADR-0012 正文
- 完成标准：契约新增一节，标注依赖实测的条目
- 估算：0.5 人日

### TC-RUN-02 复核契约补一期范围
- 主责：RUN（Architect 协助）
- 依据：H-13、C2、H-1
- 内容：P1 写明「一期只做结果投递闸门；工具调用闸门二期；二期前先实测会话续接（加密日志重开 or 检查点摘要开新会话）」
- 完成标准：P1 新增「一期范围与二期前提」一节
- 估算：0.3 人日

### TC-RUN-03 结果投递闸门与 ReviewHold
- 主责：RUN
- 依据：C2、H-1、H-13、C3
- 内容：结果投递前 PDP 判定高危 → `AWAITING_REVIEW`；复核期间释放执行槽位和租约、建立 `ReviewHold`；通过后按 payloadHash 投递；驳回/订阅停止按 D3 走终止链
- 依赖：SEC 的 PDP 判定接口
- 完成标准：复核前不发生任何结果投递；释放槽位后可重新调度
- 估算：4–5 人日

### TC-RUN-04 去掉暂停
- 主责：RUN（PD 配合界面）
- 依据：H-12、C3
- 内容：`/pause` 返回 409；界面不显示暂停；「稍后继续」统一为停止后重跑；`dsh-sdk-adapter.ts` 的 `pauseTask` 保留报错并改明确不支持错误
- 完成标准：任何入口都不能发起暂停
- 估算：0.5 人日

### TC-AUTO-01 派发表补硬规则
- 主责：AUTO
- 依据：ADR-0007、G3、FLT-D1
- 内容：在 `market_trigger_dispatch`、`market_dispatch_attempt` 上加：派发键去重 / TTL 超时 REJECTED（N9）/ 重试分类（只有工具未执行才自动重试、最多 3 次、每次新 TaskRun；「结果待核实」永不重试）/ 死信归 AUTO
- 不做：不新建 outbox/另一套调度器，不改表名，不碰执行池
- 完成标准：重复触发只产生一次派发；重试只发生在工具未执行时
- 估算：3–4 人日

### TC-AUTO-02 重试分类写进契约
- 主责：AUTO（Architect 协助）
- 依据：G3、p9
- 内容：G3/p9 补重试分类表（哪些失败可重试、哪些不可）
- 完成标准：契约有明确可重试错误清单
- 估算：0.3 人日

### TC-SEC-01 禁用 DSH 自带触发
- 主责：SEC
- 依据：H-12、G1、G2、OQ-32
- 内容：DSH 安全配置禁用 `schedule`、`tool-schedule`、`webhook`；加升级断言测试（DSH 升级若重新带入这些能力就 CI 失败）
- 完成标准：节点 DSH 不暴露这三项；断言测试纳入 CI
- 估算：1 人日

### TC-SEC-02 资源吊销双人复核
- 主责：SEC
- 依据：S-C、S-E
- 内容：建 `sec_resource_revocation` 双人复核；P05 资源吊销视图；P11 `SECURITY_INCIDENT` 关联链；R-05 改 202 REQUESTED
- 完成标准：`request` 与 `approve` 不能同一主体完成
- 估算：按 SEC 排期

### TC-GW-01 网关侧网络限制和 MCP 白名单
- 主责：GW
- 依据：DSH 无网络沙箱、无按服务器 MCP 白名单
- 内容：网关/部署层做出站网络与域名白名单；按工具允许/拒绝列表实现 MCP 白名单
- 完成标准：未授权域名、未授权 MCP 工具在网关被拒绝并有审计
- 估算：3–4 人日

### TC-GW-02 部署层强制检查（替代 Higress 集成）
- **主责**：GW（FLT 配合节点防火墙，SEC 配合审计）
- **依据**：D-4（2026-11-13）、ADR-0010、TC-GW-01、`deploy/README-gateway-policy.md` §4
- **内容**：
  - 所有对外出站流量统一经出站代理，代理转发前调用 `/gateway/egress/check`
  - 节点 / DSH 宿主防火墙只放行出站代理，拒绝直连外网
  - MCP 客户端调用工具前强制调用 `/gateway/mcp/check`，不能只靠工具清单
  - DNS 解析后的实际 IP 二次校验（防重新指向内网）
- **不做**：不引入 Higress，不改 TC-GW-01 的策略和审计格式，不改跨模块契约
- **完成标准**：在节点上直连未授权域名失败；绕过检查直接调用 MCP 工具失败；域名解析到私网地址被拒；以上均有审计记录
- **估算**：3–4 人日

### TC-FLT-01 工具事件实时上报与落盘
- 主责：FLT（节点侧），SEC 定义审计格式
- 依据：节点关闭 DSH 会话落盘，强杀后靠实时上报保留证据
- 内容：节点把 DSH 原生工具事件（调用开始/结束/结果码）实时上报并持久化，区分「工具已调用」与「未调用」
- 完成标准：任务被强杀后，治理侧仍能看到最后一个工具调用状态
- 估算：2–3 人日

### TC-FLT-02 取消通道的服务身份
- 主责：FLT（SEC 配合权限）
- 依据：D2、现行取消权限规则
- 内容：按现行规则核对 SEC/FLT 发起取消的路径；原因只允许 `MANUAL`、`SAFETY_POLICY`
- 完成标准：取消请求都有发起人和原因记录
- 估算：0.5 人日

---

## B. 等实测结果

| 卡号 | 主责 | 内容 | 等待的实测项 |
|---|---|---|---|
| **TC-RUN-05** | RUN | 节点改为每任务一进程：`ensureDsh()` 从单例改为按任务实例化，执行改并行 | 启动耗时和内存 |
| **TC-RUN-06** | RUN | SP1 停止标志：权限插件读取停止标志，拒绝新工具调用 | 停止标志能否实现 |
| **TC-RUN-07** | RUN | Windows 结束整棵进程树，避免孤儿进程 | 进程树结束测试 |
| **TC-RUN-08** | RUN | SP2 的超时与升级参数校准 | `shutdown` 实际行为 |
| **TC-MGR-02** | Manager | 若实测不达标，提出是否切 ACP 的决策（另加 5–8 人日） | 全部四项 |

---

## C. 欠账清理

| 卡号 | 主责 | 内容 | 状态 |
|---|---|---|---|
| **TC-ARC-01** | Architect（需 Manager 授权） | 回写 P10 W1–W3：架构包里 Pool/Lease/复核/终止不再写成归 MKT | ✅ 已完成（W1-W3） |
| **TC-ARC-02** | Architect | 回写 W4–W6：`mkt.md` 删除 Pool/Lease；切片 S5 改 `flt_pool`、不建成员表 | ✅ 已完成（W4/W5/W6） |
| **TC-MGR-03** | Manager | ADR-0007 与 FLT-D1 冲突：加解释注，不改 ADR 正文 | ✅ 已完成 |
| **TC-MGR-04** | Manager | 修正 OQ-37 撞号，同步批准记录 | ✅ 已完成（L112/L148 → OQ-45） |
| **TC-PD-01** | 各模块 PD | 页面文案按 FLT-D1、A4、A7 统一（AUTO 删池页） | ✅ 已完成（AUTO/RUN/FLT 返工） |

---

## D. 页面设计（与实测同步完成并落盘）

> 依据 T4 审批：UI/UX 由各模块 Product Designer Agent 在对应模块任务内交付，不另立 T4-UI。页面只按已确认决策设计，不宣称已实现后端。

### TC-PD-RUN-01 任务详情与终止界面
- **主责**：RUN PD
- **依据**：H-12、C3、D2、H-4
- **内容**：
  - 去掉暂停按钮，只保留停止和重新运行；「稍后继续」引导为停止后重新运行
  - 人工终止不提供级别选择；原因只给 MANUAL、SAFETY_POLICY
  - 展示 8 个状态，`TERMINATED_UNCERTAIN` 单独标识；「部分完成」作为标记，不作为状态
  - 停止过程提示：宽限 10 秒、超时自动升级的文案先写，标为待实测校准
- **待实测**：「立即停」措辞和进度时长，等 `shutdown` 实测
- **完成标准**：线框、交互说明、状态矩阵落盘；任何入口都不能发起暂停
- **估算**：1.5 人日

### TC-PD-RUN-02 结果投递复核页
- **主责**：RUN PD
- **依据**：C2、H-1、H-13、G6、D3
- **内容**：
  - `AWAITING_REVIEW` 列表、复核卡、通过 / 驳回操作
  - 显示 `ReviewHold`，以及「复核期间已释放执行槽位」
  - 筛选区分 COMPLETED（未复核）、已复核生效、投递成功、投递失败，不出现「成功」标签
  - 订阅停止时显示「终止·未生效」，复核任务关闭且不记复核人驳回
  - 一期不画工具调用前复核
- **完成标准**：线框、交互说明、状态矩阵落盘；复核前没有任何投递入口
- **估算**：2 人日

### TC-PD-AUTO-01 调度页面收口
- **主责**：AUTO PD
- **依据**：A4、G3、H-11、FLT-D1
- **内容**：只保留调度队列、调度器健康、G3 操作入口（取消排队、重试、死信重放）；删除 AUTO-P01～P09；池只显示状态徽标并深链 FLT；去重、TTL 超时为 REJECTED、「结果待核实」不可重试要在界面上体现
- **完成标准**：页面清单与 A4 一致；没有池配置入口
- **估算**：1.5 人日

### TC-PD-MKT-01 订阅页调度子区
- **主责**：MKT PD
- **依据**：A2、G1、G2、E2
- **内容**：MKT-10 嵌入 AUTO 只读调度子区；运行期只允许 `trigger.enabled` 与暂停 / 恢复订阅（这是订阅暂停，不是任务暂停，文案要区分）；不提供控制台手动触发和 P0；活动修订和待审修订并存的展示
- **完成标准**：线框落盘；任务暂停和订阅暂停文案不混淆
- **估算**：1 人日

### TC-PD-SEC-01 资源吊销与事件关联
- **主责**：SEC PD
- **依据**：S-C、S-D、S-E、H-7
- **内容**：P05 资源吊销视图；P11 `SECURITY_INCIDENT` 关联链；双人复核流程（申请人和审批人不能是同一人）；break-glass 入口和 24 小时复核提示；R-05 返回 202 REQUESTED 的界面状态
- **完成标准**：线框和流程图落盘
- **估算**：2 人日

### TC-PD-FLT-01 池页与节点页扩展
- **主责**：FLT PD
- **依据**：FLT-D1～D5、H-11
- **内容**：既有 Node、Assignment、TaskRun 页只扩展入口和深链，不重绘；P17 / P21 双入口同页；池的暂停、排空、关闭只对平台运维开放，AUTO 只读；节点页预留「每节点进程数 / 并发上限」展示位，待实测后补数值
- **待实测**：进程数和并发上限
- **完成标准**：入口和深链清单落盘
- **估算**：1 人日

> 全局文案统一已由 C 组 TC-PD-01 完成，这里不再重复立卡；新页面沿用 TC-PD-01 的口径。

### 页面卡汇总

| 卡号 | 主责 | 可否现在完成 | 估算 |
|---|---|---|---|
| TC-PD-RUN-01 | RUN PD | 可以，停止进度文案待实测校准 | 1.5 |
| TC-PD-RUN-02 | RUN PD | 可以 | 2 |
| TC-PD-AUTO-01 | AUTO PD | 可以 | 1.5 |
| TC-PD-MKT-01 | MKT PD | 可以 | 1 |
| TC-PD-SEC-01 | SEC PD | 可以 | 2 |
| TC-PD-FLT-01 | FLT PD | 可以，并发数值待实测 | 1 |


---

## 节奏建议

1. **本周**：A 类文档卡（TC-MGR-01、TC-RUN-01、TC-RUN-02、TC-AUTO-02）先完成，作为实现依据。
2. **实测期间**：A 类实现卡和 D 类页面卡并行开工，页面卡全部完成落盘。
3. **实测结果入账后**：再认领 B 类。
4. **C 类**穿插空档完成，不占主线。
5. **每周**对齐一次阻塞项和卡片状态。

## 边界

- **A 组（文档补空白）**：只改契约/PD/doc 文本，不改生产代码。
- **B 组（实现）**：**可以改生产代码**，但必须满足：① 有对应 Task Order 或本卡即授权；② **不 commit/push**；③ 提交前 **QA 独立验收**；④ **隔离其他任务的混改**（尤其 `permission-pep`）。
- 所有组：不改 SEC 注册表、`docs/adr` 正文（ADR-0012 已有勘误注）；ADR 全 `proposed`；不伪造 Human 确认。

---

## E. 二轮校正（2026-11-13 Human 复核 RUN 实现）

> Human 复核 `node-agent.mjs`、`permission-pep/index.js`、`fleet-v1.ts` 未提交改动后指出：**TC-RUN-05/06/08 未完成**，不能标完成。

### 已做到位（可保留）

- `/pause`、`/paused` → 409 `PAUSE_NOT_SUPPORTED`；
- `ensureDsh()` → 按 `taskId` 的 `rpcClients` Map，任务结束关本任务进程；
- 关进程顺序 `shutdown` → 10s → `taskkill /T /F`（参数与实测一致）；
- PEP `tools.guard` 每次工具调用前检查停止标志，拒绝新调用、在途跑完、写拒绝记录。

### 主要缺口（TC-RUN-05/06/08 未完成）

1. **SP1 没人触发**：`setTaskStopFlag()` 只定义、全文件无调用；节点无处理取消请求的代码，收到取消不会进 SP1。
2. **SP2/SP3 只在正常结束时跑**：「shutdown 等 10s 再杀树」写在 `close()` 里，只有任务跑完才执行，不是取消触发；「取消 → SP1 → SP2 → SP3」链路不存在。
3. **任务仍串行**：`await executeTask(task)` 一次一个；「执行改为并行」未做，FLT 的 300MB/任务并发上限未接入。
4. **测试只覆盖停止标志**：仅新增 `pep-stop-flag.test.mjs`；每任务进程、超时升级、杀进程树无测试。

### 小问题（顺手修）

- `pauseTask` 报错文字仍写「rc3 不支持」，改为「不支持暂停」；
- `fleet-v1.ts` 状态迁移表仍留 PAUSED；
- `if (rpcClients.has(key)) return …; const child = spawn(…)` 换行丢失；
- Linux/macOS 上 `killProcessTree` 只杀主进程，写入已知限制。

### 新增卡

| 卡号 | 主责 | 内容 | 估算 |
|---|---|---|---|
| **TC-RUN-09** | RUN | ① 加取消处理入口：收到取消先设停止标志，>10s 自动 shutdown 再到杀进程树；② 执行改为按并发上限并行；③ 补进程隔离/超时升级/杀进程树测试 | **2–3 人日** |

### 合并策略

- **本版可先合**：仅「底层函数 + 409」部分，**前提是按风险提示隔离 `index.js`**（只保留停止标志相关 diff）后单独提交；
- `index.js` 混入的其他任务改动（注释写「移除了 `agent/status` 兜底」但代码还在）必须先隔离；
- **TC-RUN-05/06/08 不标完成**，由 TC-RUN-09 补齐。
- T4-RUN-03 任务单写法没问题，依赖 SEC PDP，排在 SEC 之后。

---

## F. 跟进卡（2026-11-13，Manager 下达）

### TC-RUN-09b 旧 `/tasks/:id/resume` 统一 409　✅ QA PASS

- 主责：RUN
- 来源：架构师发现旧路由 `governance/src/tasks.ts` 的 `POST /tasks/:id/resume` 仍会把任务置为 `running`（同文件 `/pause` 已返回 409）；Manager 下达，作为 **TC-RUN-09 的跟进**（不并入已提交的 TC-RUN-09 范围）。
- 依据：项目计划 §6 RUN；H-12；`fleet-v1.ts:505-507` 对 `/api/v1/task-runs/:id/resume` 的既有口径
- 内容：只改 `governance/src/tasks.ts` 的旧 `POST /tasks/:id/resume`。对任何调用者（匿名 / 同租户 / 跨租户 / 不存在 id）统一返回 409 `PAUSE_NOT_SUPPORTED`，不查库、不改状态。响应形状与 `fleet-v1.ts:507` 一致：`{ error: { code: 'PAUSE_NOT_SUPPORTED', message: 'task pause/resume is not supported; stop and re-run instead' } }`。新增测试 `governance/test/run-legacy-resume.test.mjs`（Embedded Postgres，动态端口）。
- 不做：不改 `fleet-v1.ts`、`task-run-review.ts` 及其它模块；本卡不处理旧 `/pause` 的错误形状、全局鉴权钩子用例、以及 `tasks.ts` 里已不可达的 paused/running 状态表与过时注释（上述非阻断项并入 **TC-RUN-10**）。
- 完成标准：governance `tsc --noEmit` 0 错误；新测试与 `run-tenant-termination.test.mjs` 通过；governance 全量无回归；QA 独立复验 PASS。
- QA：报告 `.tasks/review/EAAGP-004-v2/qa/run-09b-legacy-resume-reverify-2026-11-13.md`，结论 **PASS**；证据目录 `.tasks/review/EAAGP-004-v2/qa/evidence-run09b-20261113/`。
- 状态：**QA PASS**，由 Manager 单独提交（D-16）。QA 的非阻断注记已并入 **TC-RUN-10**。
- 估算：0.3 人日（已完成）

> **更正注（2026-11-14，Manager 追加；不改写 :133 原行）**：:133 TC-MGR-04 的「✅ 已完成（L112/L148 → OQ-45）」应读作「有条件通过（见 decision-log :444），关闭见 decision-log 新增 TC-MGR-04 关闭记录」。decision-log 指 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`，关闭记录在该文件 L489–L502。实际完成范围不止 L112/L148：OQ-36～41 撞号统一更名（Manager 口径改用 OQ-44～49）并同步批准记录，见同文件 :429–:444。遗留项转后续卡 TC-MGR-07。依据：QA-04 `qa/mgr04-close-reverify-2026-11-14.md`（N1 / C1）。
