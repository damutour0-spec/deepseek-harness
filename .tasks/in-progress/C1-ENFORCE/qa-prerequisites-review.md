# C1-ENFORCE 授权 B 开窗前三项独立复核（QA：Kimi）

- 复核人：Kimi worker（独立 QA；不是方案作者，不是窗口操作人）
- 日期：2026-12-05（Asia/Shanghai）
- 复核对象：`.tasks/in-progress/C1-ENFORCE/enforce-window-package.md`（PR #24，分支 `damutour0-spec/c1-enforce-prep`，HEAD `88da765`）及就绪包 `docs/ops/c1-enforce-readiness-package.md`
- 授权背景：Human 授权 B = CONDITIONAL HOLD。本报告只做只读复核与文档产出，**不批准生产执行、不构成 SEC 签核、不代替 Human 签署**。
- 方式：只读代码审查（`governance/src` 当前 HEAD）+ 本人独立执行验证（解析逻辑逐字复跑、调用点 grep 全仓库核对）+ 既有 LAB 证据比对（PR #3，`c1-ac8-drill` `0806c26` / 交叉 QA `8530c39`）。
- 边界：未 SSH 到 `10.0.6.185`，未读取生产 `.env.prod`，未重建任何容器，未执行 AC7/AC8 任何一项。本文全部生产命令仍为 NOT RUN。

---

## 复核一：`runtimeIdentityMode` 的读取时机与生效边界 — **PASS**（方案设计正确，附 2 条补强建议）

### 1.1 读取时机：每请求读取，不是启动时读一次

代码事实（`governance/src/runtime-identity/pep.ts:65-68`）：

```ts
export function runtimeIdentityMode(env: NodeJS.ProcessEnv = process.env): RuntimeIdentityMode {
  const raw = String(env[RUNTIME_IDENTITY_MODE_ENV] ?? 'shadow').trim().toLowerCase();
  return raw === 'off' || raw === 'enforce' || raw === 'shadow' ? raw : 'shadow';
}
```

默认参数 `process.env` 在**每次调用时**求值，函数内无缓存。全仓库 grep 确认调用点全部在请求路径上，无模块级（启动时）调用：

| 调用点 | 位置 | 时机 |
|---|---|---|
| `authorizeRuntimeOperation` | `pep.ts:457` | 每请求（6 个路由的 handler 内：gateway.ts:686、fleet-v1.ts:593/684、erp-mcp-http.ts:318、qms-mcp-http.ts:508、runtime-resolve.ts:682） |
| 受众拒绝审计 details | `pep.ts:416` | 每拒绝事件 |
| 全局门 attach | `global-runtime-auth.ts:103` | 每请求（onRequest hook 内，仅作诊断标记） |

governance 进程不加载 dotenv（`governance/src` 无 dotenv 引用），没有任何热更新机制。

### 1.2 生效边界：代码每请求读 ≠ 改主机文件即生效

`process.env` 是**进程 spawn 时的环境快照**；Docker 容器的环境在**容器创建时**由 compose 把 `env_file: .env.prod` 解析进容器配置（`deploy/docker-compose.prod.yml:32-33`）。因此：

- 改主机上的 `.env.prod` 对**运行中**的 governance 进程零影响——必须重建容器（`up -d --no-deps --no-build governance`，compose 检测到 env 变化会 recreate）。
- **警示**：`docker compose restart` 只重启进程、不重建容器、不重读 env_file，改 env 后用它等于没改。方案 §3.3 指定的是 `up -d`（正确），建议在方案中显式补一句「禁止用 restart 代替 up 重建」。
- compose 的 `environment:` 块不含 `RUNTIME_IDENTITY_MODE`（grep 确认），不存在 environment 覆盖 env_file 的冲突；容器值就是 `.env.prod` 行的值（经 compose env_file 解析）。
- `docker exec ... printenv` 读到的是容器配置 env，与 Node 进程启动时所见一致，所以它是「重建是否生效」的权威核对点。
- 单进程内无半切状态：重建后所有请求从同一 `process.env` 读，要么全 enforce 要么全不是。真正的生效边界风险在**多副本**（C1-FR-10），方案用「容器数=1」preflight 覆盖，QA 认可。

### 1.3 拼写/大小写/空值的实际回退行为（本人逐字复跑 `pep.ts:66-67` 逻辑实测）

| 输入值 | trim+toLowerCase 后 | 解析结果 | 性质 |
|---|---|---|---|
| 未设置 | `shadow`（`??` 默认） | `shadow` | 正常默认 |
| 空串 `""` / 纯空白 `" "` | `""` | **`shadow`（静默回退）** | 误放 |
| `enforce` | `enforce` | `enforce` | 唯一符合变更单的写法 |
| `ENFORCE` / `Enforce` | `enforce` | `enforce` | **功能上生效**（大小写被折叠），但违反变更单「精确小写」要求 |
| `" enforce "` / `enforce\t` / `enforce\n` | `enforce` | `enforce` | 同上：首尾空白被折叠，功能生效但字节不精确 |
| `enforced` / `enfore` 等拼写错误 | 原样 | **`shadow`（静默回退）** | 误放 |
| `"enforce"`（带引号） | `"enforce"`（引号不剥） | **`shadow`（静默回退）** | 误放；防 compose/编辑器引号残留 |
| `off` / `OFF` | `off` | `off` | 合法值；本 PEP 中放行/折叠与 shadow 相同，仅审计 mode 字面值不同（方案 §1.3 表述与代码一致） |

关键点：回退方向是**误放**（回 shadow 放行），不是报错；且 `assertProductionConfig`（`production-config.ts:4-26`）**不校验** `RUNTIME_IDENTITY_MODE`（就绪包 §8.3 已列为残余），启动断言兜不住拼写错误。大小写/空白变体虽然功能上等于 enforce，但会让「容器 env 精确字节」与变更单不符，属于变更单范围偏差，同样必须拦。

### 1.4 healthz 200 为什么不能证明 enforce 已生效

三个独立理由，任一成立即足够：

1. **healthz 不过 PEP**：`/healthz` 在 `index.ts:114` 注册，**早于** `registerGlobalRuntimeIdentityGate`（`index.ts:118`；Fastify hook 只对之后注册的路由生效），且在公开前缀表（`global-runtime-auth.ts:41`）。它永不触发 `authorizeRuntimeOperation`，也就永不读 `runtimeIdentityMode`。
2. **handler 是静态应答**：`async () => ({ status: 'ok', ts: Date.now() })`，不查库、不检查任何开关。
3. **拼错时进程同样健康**：值拼错静默回退 shadow，进程无任何异常，healthz 照样 200——这正是 C1-FR-05 的误放场景。授权 A 也实测过「healthz 200 时模式仍是 shadow」（现网基线即如此）。

### 1.5 对窗口 printenv 精确值核对的结论

**必要，且方案的规定是正确的最低标准。** printenv od 字节核对是窗口内唯一能区分「enforce 已生效」与「静默回退 shadow」的 artifact（healthz 不能，启动日志不能，启动断言不能）。方案期望字节 `65 6e 66 6f 72 63 65 0a`（`enforce`+printenv 自带换行）经核对无误；它能同时识别空值、引号、大小写、首尾空白、拼写错误。边界要说清：printenv 证明的是「容器拿到了正确的 env」，是 enforce 生效的**必要非充分**条件——行为层的充分证明仍靠 AC7-08/09 的负向 401（`RUNTIME_IDENTITY_REQUIRED`）。方案 §3.4（printenv）+ §4（负向）的双层结构正确，「空值即停、禁止第二次 `--build`」的处置与代码行为（空值=shadow，不是镜像缺 env）一致。

### 1.6 补强建议（不阻塞窗口）

1. `runtimeIdentityMode()` 的解析/回退**无直接单测**（grep 全部 `governance/test` 确认；`route-pep.test.mjs:170` 的「非法值回退 shadow」测的是另一个函数 `pepMode()`，不是本解析器）。现有测试只间接覆盖 enforce/shadow 两值。建议窗口后补一组参数化单测（上表 1.3 的输入矩阵），防止未来重构改变回退方向。
2. 方案 §3.3 补一句「禁止 `docker compose restart` 代替 `up -d` 重建」（restart 不重读 env_file）。

---

## 复核二：AC7 独立复核 — **需补充**（方案可执行，4 条补充项落实后可签）

### 2.1 分组判定：Production Window Validation（PV）vs LAB Security Regression（LAB）

| ID | 检查 | 分组 | 理由 |
|---|---|---|---|
| C1-AC7-01 | 授权记录 | **PV** | 变更单 artifact，只对本次生产窗口有意义 |
| C1-AC7-02 | 变更前基线 | **PV** | 生产只读重取，LAB 无对应物 |
| C1-AC7-03 | 镜像含 G1-B/G1-OL | **PV** | 证明的是生产镜像 digest `055be0b…` 内含注册表代码 |
| C1-AC7-04 | env 变更最小 | **PV** | 生产 `.env.prod` 的 sha/行数/权限 |
| C1-AC7-05 | 容器生效 | **PV** | 生产容器 printenv/inspect |
| C1-AC7-06 | 健康 | **PV** | 生产 healthz 3×200 |
| C1-AC7-07 | 正向路径 | **PV** | 生产观察既有心跳/QMS 流量（见补充项 2） |
| C1-AC7-08 | 负向路径 | **混合** | 无凭据 401（B0-1）、无效 JWT 401（B0-2）与 mode 无关、无副作用，**生产窗口可取证**；mTLS 无 RIT / 错误受众 / scope 不足 / human JWT 四路**只能 LAB**（受控证书与测试令牌，不摘 `node.win.1` 的 RIT，不用在职会话） |
| C1-AC7-09 | mTLS-only 拒绝 | **LAB** | 同上；记录证书指纹不写私钥 |
| C1-AC7-10 | 审计证据 | **PV 为主** | 抽查窗口内生产新行；但 DENY 形状（`shadowFolded=false`）可能依赖 LAB（见补充项 1） |
| C1-AC7-11 | 四眼不受影响 | **PV** | 生产只读 GET，不投票 |
| C1-AC7-12 | 无副作用 | **PV** | 生产只读计数（迁移 70 / v64=1 / tenant_config=1 / digest 不变） |

### 2.2 两组证据的记录规则（不得混合统计）

1. **两本账**：PV 证据以窗口 ID 归档（见证人记录，方案 §7.2）；LAB 证据以演练/测试运行编号归档（PR #3 的 `C1-AC8-DRILL` 证据包及后续 LAB 复跑）。两本账各自有签核人：PV 由见证人（Kimi worker）记录、QA 复核；LAB 由 LAB QA 复核（已有 `c1-ac8-drill-qa` `8530c39` 交叉 QA PASS 可作引用），操作人均不得自签。
2. **方案 §4 的 AC7 表只有一列「结果」**，建议填写时每行加来源标注（PV 证据号 / LAB 证据号），最终 AC7 结论写成**合取式**：「PV 项全绿 ∧ LAB 回归全绿（引用编号）」，禁止合并计数成一句「12/12 通过」——两组证据的证明对象不同（本次生产变更 vs 代码安全回归），混计会让 LAB 的旧证据被读成生产事实。
3. LAB 证据版本锚定：PR #3 矩阵从**源码**（tsx）跑出——6 套件在 Windows Node 24，3 个 PG 套件在 `node:22-slim`（Node 22.23.4，与生产镜像 `node:22-slim` 同 major）；**未执行生产镜像内的编译 dist**。镜像 digest ↔ 源码的绑定由授权 A 部署证据承担（`G1B_CODE=yes` 证明注册表文件在镜像内）。可接受，但签核表述必须写明这一层间接性，不得写成「生产镜像实测」。

### 2.3 resolve 缺口的「书面接受」记在哪一组

记入 **PV 组**，作为 Human 签署的残余接受项（方案 §9.1 第三条、签署条件 7），落窗口证据包。理由：它是对**本次生产变更范围**的接受决定（「本窗口不修 resolve，接受其保持不可用」），不是一项测试结果。它**不进** LAB 回归统计，也**不计入** AC7 正/负向通过数；其行为层面的证据（B5/B11，enforce 下 resolve 的 401/409 形状）留在 LAB 组备查。AC7 判定行应写「书面接受（PV 签署项）」，不写 PASS/FAIL。

### 2.4 复核意见：方案可执行，4 条补充项

1. **AC7-10 的 DENY 半项可能无对象（建议必补）**：窗口顺利时生产零 DENY，`shadowFolded=false` 的 DENY 行无从抽查，该项将既非 PASS 也非 FAIL。需预先约定闭环规则，建议：窗口内无自然 DENY 时，以 LAB 负向产生的 DENY 行形状证据 + 「窗口内零 DENY」的生产审计计数记录共同闭环，并在签核中写明；若窗口内出现自然 DENY，则按原标准抽查。
2. **AC7-07 依赖既有流量（建议必补）**：「观察既有流量，不新造业务写入」意味着若窗口内没有自然 QMS `tools/call`，A3 无证据。需预定义最短观察时长（覆盖至少一次心跳周期 + 一次 QMS 调用）或顺延规则（顺延到下一个有流量的窗口补证据，而不是宣布通过）。
3. **AC7-05 的 `RestartCount=0` 是弱信号**：重建产生新容器，RestartCount 恒为 0，不构成稳定性证据。真正的信号是 healthz 连续 3×200 + 窗口期内无重启循环。建议在证据模板注明，避免见证人把 RestartCount=0 当作健康证据引用。
4. **LAB 组引用既有交叉 QA**：`8530c39`（Kimi QA 对 PR #3 的独立复验，PASS）应作为 LAB 回归的独立复核引用写入证据包，满足「操作人不得自任 QA」的隔离要求。

无漏项级别的结构问题：12 条对就绪包 §4.1 的覆盖完整，v64 口径修正（`tenant_config` 1 行而非 0 行）正确，负向不摘现网节点 RIT 的边界正确。

---

## 复核三：AC8 非生产演练与生产 Compose 操作的等价性 — **有风险**（可接受，时限须按「目标+观察值」签）

### 3.1 演练能证明什么（等价部分）

对照 PR #3 证据（`0806c26`，LAB，隔离 Postgres，未触生产）与本方案 §5 R1：

| 环节 | 演练 | 生产 R1 | 等价性 |
|---|---|---|---|
| 备份→逐字节恢复 | 备份字节覆盖，`BYTE_IDENTICAL=true`，sha 回基线 | `cp -p` 备份盖回 + sha/cmp | **等价**（同字节语义） |
| 追加一行方式 | 文件尾追加一行（byte_append 验证） | `printf ... >> .env.prod` | **等价** |
| 生效核对 | serve.mjs 启动打印自身 `process.env`（`"enforce"`→`<unset>`） | `docker exec printenv` + od | **语义等价**（都是读进程实际 env） |
| 行为翻转预测 | B1 200↔401、B7 审计 `shadowFolded` true↔false、B0-3 恒 401，全部实测符合代码预测 | §5.2 期望表 | **强证据**：回滚后行为与代码预测逐条吻合 |
| healthz 判定 | 连续 3×200、间隔 5s | 同（§3.5） | **等价** |
| DB 不动 | 迁移集 sha 三次快照不变、审计只增不删 | AC8-07 / §5.2-11 | **等价**（且生产多了 tenant_config=1 的口径修正） |

### 3.2 演练不能证明什么（差异与不确定性）

1. **compose 重建机制未演练**：演练的「重建」是宿主机进程重启（pid 34128→39044），**从未执行** `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --no-build governance`（证据 §7 AC8-04 已诚实标注 NOT RUN）。`--no-deps --no-build` 组合未在任何环境跑过；「compose 检测 env_file 变化并 recreate 容器」这一环节本身无证据。缓解：镜像在本地（现网容器正在跑同一 digest），`--no-build` 只是禁止构建，失败模式是「不重建」而非「换镜像」，且 printenv 核对能发现未重建。残余风险低但非零。
2. **env 注入路径不同**：演练是进程 spawn 读文件；生产是 compose 解析 env_file → 容器配置 → 进程。compose env_file 的引号/转义解析层未被演练覆盖。printenv od 字节核对正是这一层的兜底，方案把它列为空值即停点，处置正确。
3. **生产启动断言面未在演练中执行**：演练未设 `DEPLOYMENT_ENV=production`，`assertProductionConfig` 与受众注册表启动断言未在演练路径上跑。该断言面与本次变更无交互（不校验 `RUNTIME_IDENTITY_MODE`），且同一镜像已在生产通过启动（授权 A），但「改 env 后重建」的完整生产启动序列只在真窗口才第一次发生。
4. **单容器假设**：演练天然单进程；生产的单容器前提靠 C1-FR-10 preflight（`docker ps` 计数=1）保证。等价性成立的条件是该 preflight 当场执行且通过——方案已列为停止点，QA 背书。
5. **Caddy 预热**：演练无 Caddy；生产重建后第一下 healthz 可能是 502（授权 A 实测观察到 502→200），方案 §3.5 已正确建模，不算缺口。
6. **15 分钟时钟的构成不同**：演练计时是纯脚本（回滚开始→探针完成 **10.9 秒**，含 5 分钟保持观察 **约 5.2 分钟**）；生产时钟从 Human/值班 Ops **确认触发**起算，含人的判断、SSH 操作、compose 重建、Caddy 预热。演练给出的是下界，不是生产分布。

### 3.3 15 分钟目标的签核表述建议

证据强度：LAB 实测支持「步骤本身秒级完成、15 分钟裕量充足」；对生产它证明的是**可行性**，不是**时限承诺**。建议签核中：

- 表述为**目标时限（target）**：「目标 ≤15 分钟」，并保留方案 §5 的现行规则——超时必须记入证据、不得改时钟。承诺的对象是「超时必记录、必复盘」，**不是**「保证 15 分钟内完成」。
- LAB 观察值（10.9s / 5.2min）作为**观察值下界**写入证据包，标注 LAB，不外推为生产实测。
- 生产实际耗时作为**观察值**记录（触发确认、R1 开始、healthz 恢复、结束后 5 分钟错误率，§5.2-12 已覆盖）。
- 「回滚责任人当场在场」（方案 §1.5-5）是该时限成立的前提，签署时应与七条条件一并确认——方案已写，QA 背书。

结论：非生产演练 + 方案 R1 的组合**足以支持开窗**，前提是签核按上述口径表述时限，且 preflight 的单容器/镜像 digest/备份锚三条当场重核。

---

## 总结论

| 复核项 | 判定 | 条件 |
|---|---|---|
| 1. runtimeIdentityMode 读取时机与生效边界 | **PASS** | 方案设计（printenv 字节核对 + 空值即停）正确；建议补 2 条（解析器单测、禁 restart 警示），不阻塞 |
| 2. AC7 分组复核 | **需补充** | 4 条补充（AC7-10 零 DENY 闭环规则、AC7-07 观察时长/顺延规则、证据模板注明 RestartCount 弱信号、引用 `8530c39` 作 LAB 独立复核）落实后可执行 |
| 3. AC8 演练等价性 | **有风险（可接受）** | 时限按「目标 ≤15 分钟 + LAB 观察值下界 + 生产观察值记录」签，不表述为承诺；单容器/镜像/备份锚当场重核 |

**对「条件齐备后可否提交 Human 最终签署」的建议**：可以提交。前提是：(a) 方案 §1.5 七条条件全部当场填实；(b) 本报告复核二的 4 条补充落进窗口证据模板与签核口径；(c) 复核三的时限表述按 §3.3 写入签署文本。本报告是 QA 独立复核意见，不构成 SEC 签核，不批准生产执行；Human 签署前，全部生产命令保持 NOT RUN。

---

## 附：复核依据与独立验证记录

- 代码（本 worktree HEAD `88da765`）：`governance/src/runtime-identity/pep.ts:65-68,416,457`、`global-runtime-auth.ts:41,103`、`index.ts:114,118`、`gateway.ts:686`、`fleet-v1.ts:593`、`production-config.ts:4-26`、`deploy/docker-compose.prod.yml:29-35`；调用点经全仓库 grep 核对（`runtimeIdentityMode` / `RUNTIME_IDENTITY_MODE`）。
- 独立执行验证：按 `pep.ts:66-67` 逐字逻辑在 Node 下复跑 16 组输入（§1.3 表），结果与代码阅读一致。
- LAB 证据：PR #3 `.tasks/in-progress/C1-AC8-DRILL/execution-evidence.md` + logs（`c1-ac8-drill` `0806c26`）；交叉 QA 报告 `8530c39`（`c1-ac8-drill-qa`）。
- 就绪包：`docs/ops/c1-enforce-readiness-package.md` §2.1/§4/§5/§6/§8/§9。
- 未执行：任何生产命令、任何 AC7/AC8 用例、任何容器/数据库操作。governance 依赖未在本 worktree 安装（`node_modules` 不存在），§1.3 的执行为逐字逻辑复跑而非 tsx 源码调用；该 3 行函数行为另由 PR #3 进程级证据（`PRINTENV "enforce"`/`<unset>`） corroborate。
