# EAAGP · MKT 模块 Product Designer 设计包（EAAGP-004-v2 / 阶段二 · 返工版 2026-11-12，任务卡更新 2026-11-13）

- 文档状态：**DRAFT（阶段二返工交付；设计基线未冻结，待复审与 Human 签批）**
- 任务：EAAGP-004-v2 MKT 模块 UI/UX（Task Order [T4-MKT](../../../approved/T4-MKT/task-order.md)，REQ-MKT-001～010）
- 返工依据：Human 采纳的四方调和决策（[adopted-decisions.md](../decisions/adopted-decisions.md)）、[design-review-decision-table.md](../design-review-decision-table.md)、评审报告 [09-mkt-design-review.md](./09-mkt-design-review.md)
- 返工响应：逐项对照见 [10-rework-response.md](./10-rework-response.md)；第二轮定点返工（MKT-R1～R4）见 10 §8
- 页面任务卡：**TC-PD-MKT-01 订阅页调度子区（2026-11-13）** 落实见 10 §9；线框见 [02 §10.1～§10.5](./02-wireframe.md)
- 日期：2026-11-12（任务卡更新 2026-11-13）
- 效力声明：本设计包为**设计提议与可评审原型**，不是已冻结设计基线，不构成开发授权，也不代表 Human 已确认。设计基线须经 Human 评审后由 Manager 冻结。

## 1. 交付清单

| # | 交付物 | 文件 | 内容 | 状态 |
|---|---|---|---|---|
| 1 | 页面清单与 IA | [01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md) | 双端 18 页、归属/深链、导航、角色、追溯 | 返工完成 |
| 2 | Wireframe | [02-wireframe.md](./02-wireframe.md) | 18 页低保真线框 + 标注 | 返工完成 |
| 3 | 高保真 UI（截图） | [03-high-fidelity-ui.md](./03-high-fidelity-ui.md) + [`screenshots/`](./screenshots/) | 设计系统、状态视觉、49 张 1440×900 截图 | 返工完成 |
| 4 | 可交互原型 | [prototype-mkt.html](./prototype-mkt.html) | 单文件 HTML（内联 CSS/JS），双端 18 页 + 状态/角色/变体 | 返工完成 |
| 5 | 交互规格 | [04-interaction-spec.md](./04-interaction-spec.md) | effectiveState、SoD、向导、E-01、E1/E2、D3、C2、危险操作 | 返工完成 |
| 6 | 页面状态矩阵 | [05-ui-state-matrix.md](./05-ui-state-matrix.md) | 18 页 × 状态；effectiveState / S-REG / S-NOENV / S-TERM | 返工完成 |
| 7 | Design Handoff | [06-design-handoff.md](./06-design-handoff.md) | 页面→读模型→API→权限→深链→审计→错误码→回填 | 返工完成 |
| 8 | 截图证据 | [07-screenshot-evidence.md](./07-screenshot-evidence.md) | 49 张截图 URL/尺寸/SHA-256、E0 定级、NOT RUN | 返工完成 |
| 9 | 开放问题与 NOT RUN | [08-open-questions-and-not-run.md](./08-open-questions-and-not-run.md) | 已裁定/仍待决/未执行 | 返工完成 |
| 10 | 返工响应 | [10-rework-response.md](./10-rework-response.md) | A1/A2/B1/C1/C2/D3/E1/E2/F2/G5 + P0/P1/P2 逐项落实 | 返工完成 |

- 页面数：**18**（控制台 10 + DSH 8）；截图 **49** 张；原型为单文件、零外部依赖。
- 原型入口：`prototype-mkt.html?p=mkt-catalog`（直接双击打开）。

## 2. 范围、归属与关键设计结论

### 2.1 归属边界（按 Human 采纳决策）

| 域 | 归属 | MKT 页面中的体现 |
|---|---|---|
| 发现/上架/申请/我的申请/我的订阅/申请方只读详情 | **MKT** | 18 个页面全部为 MKT 设计 |
| 审批中心 / 审批详情 / 授权管理 / 单条与批量撤销 | **SEC**（P05/P06/P01/P02/P12） | 只读 + 深链；MKT 不建页、不提供决策/撤销操作 |
| 市场审计 | **SEC**（A3） | 只读深链 `/audit/market` |
| 订阅调度队列/调度决策/配额/重试/死信/取消排队 | **AUTO**（A2/A4） | MKT-10 只读嵌入调度子区 + 深链 |
| 运行/复核/终止投影 | **RUN**（P18/P19） | 只读投影 + 深链；终止链状态只读展示 |
| 池/容量/资源注册与证明 | **FLT** | 池只引用 poolId（R-06）；资源门禁基于 FLT 资源自检 |
| 会话启动/装载/Ready/Lease | **DELIV**（E-01 唯一入口） | DSH-07 调 `POST /api/v1/market/sessions`；G-09 SUPERSEDED |

### 2.2 关键设计结论

1. **审批 ≠ 生效（C1）**：全包渲染服务端 `effectiveState`；审批通过进入 `ACTIVATION_PENDING`，只有激活回执 ACTIVE 才「已生效」；`ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED` 不显示成功；重试激活不新建审批。
2. **三条使用权链路**：Listing（上架→SEC 审核/发布回执）、UsageGrant（申请→SEC 审批→激活→DSH 我的岗位）、AutomationSubscription（申请→SEC 审批→激活→AUTO 调度→RUN 执行/复核）。
3. **能力只减不增**：Grant 与 Event 订阅都默认最小集（全不选）、按 capabilityManifest 裁剪、capabilityDigest 纳入 payloadHash、运行期 PEP 校验。
4. **固定版本**：所有页面展示 `revisionNo + revisionDigest + Release digest`；新版本需新申请/新审批/新修订，不自动升级。
5. **组织岗位主体 + 负责人**：授权主体为组织岗位（业务用户仅本人岗位；管理员可代申请但不得自审）；订阅另设负责人用户（联系/告警/复核 SoD，不作授权主体）。
6. **DSH 资源门禁 fail-closed**：列表 200 + 空（不泄露目录）、动作 403 `SHR_*`；资源自检四态（未注册/暂停/吊销/证明过期）+ 自检不可用；不存在「只读目录」。
7. **终止语义**：撤权/停用 → 终止链（REQUESTED → TERMINATING → TERMINATED（可带 isPartial 标记）/ TERMINATED_UNCERTAIN / OFFLINE_HALTED）；停用订阅派生展示「终止 · 未生效」（effectiveState=STOPPED）；PAUSED 时复核照常。
8. **版本并存（E2）**：编辑订阅生成待审修订，活动修订继续运行；同一时刻最多一个待审修订；通过后原子切换。
9. **下架语义（E1）**：下架后已生效订阅继续运行，只禁止新申请/编辑订阅。
10. **状态三表达**：颜色 + 文本 + 图标，不仅靠颜色。

## 3. 原型使用说明

- 直接打开 `prototype-mkt.html`（无需构建、无外部依赖、无网络请求）。
- URL 参数：
  - `p`：页面 ID（见 [01 页面清单](./01-page-inventory-and-ia.md) §2）。
  - `s`：状态 `normal | empty | loading | error | denied | conflict | stale | unknown`。
  - `v`：向导步骤 / 详情变体，如 `?p=mkt-grant-wizard&v=step3`、`?p=mkt-grant-detail&v=activation-failed`、`?p=mkt-sub-detail&v=auto`、`?p=dsh-market&v=not_registered`。
  - `role`：`applicant | admin | publisher | reviewer`（默认 applicant）。
  - `dock=1`：右下角页面/状态切换器（截图默认隐藏）。
- 侧边导航、向导步骤、页签、角色切换、裁剪勾选、触发器开关、决策单选（SEC 页面外不出现）均可交互；`data-demo` 提示为原型文案。
- 原型不连接真实 API、登录、权限或持久化；界面中的 SEC/AUTO/FLT/RUN/DELIV 深链以提示展示目标路由。

## 4. 证据分级

- 截图均为 **原型渲染证据（E0）**：headless Chrome 对 `prototype-mkt.html` 指定页面/状态截图，**不是**运行系统、API/DB/DSH 联调或验收证据。
- 生成环境：Windows + Google Chrome 156.0.8078.76，viewport 1440×900，DSF=1。
- 49 张截图清单、URL、尺寸、SHA-256 见 [07](./07-screenshot-evidence.md)。

## 5. 边界与合规声明

- 只写 `.tasks/review/EAAGP-004-v2/pd-mkt/` 内设计材料；**未修改**生产代码、Migration、SEC 注册表、Architect 契约、其他模块 PD 文件、Task Order、Decision Log。
- **未执行** `git commit` / `git push` / 分支合并。
- 未伪造「Human 已确认」；本包所有 Human 相关表述均为「待 Human 评审/签批」。
- 引用的 API、Action（`mkt.*`）、审批 kind 均为**建议契约**（`PROPOSED_NOT_REGISTERED`），以 Architect 契约与 SEC 注册为准。

## 6. 自检结果（本包内）

| 检查 | 方法 | 结果 |
|---|---|---|
| 原型脚本语法 | `node --check`（构建前内联脚本） | PASS |
| 18 页面渲染 | headless Chrome `--dump-dom`，检查 `#app` 与标题 | PASS（18/18） |
| 截图 | 49 个 URL 逐个截图，文件 > 50 KB | PASS（49/49） |
| 文档链接 | 相对链接存在性检查 | PASS |
| 越界修改 | 仅写入 pd-mkt；其他目录未写入 | PASS |

## 7. 后续与待确认（摘要）

- Human 三评审点：页面结构、高保真界面、交互流程（清单见 [08](./08-open-questions-and-not-run.md) §4）。
- 仍待 Architect/Manager/Human：S-A～S-F 签批；N6/N7/N10/N11；OQ-31 历史映射口径（与 usage-grant §10.6「不迁移」冲突）；D06 通知归属；下架影响面统计口径。
- 设计基线冻结后，Manager 方可拆开发任务；本包不进入实现。
