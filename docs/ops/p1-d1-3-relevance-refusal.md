# D1-3：Knowledge 相关性阈值与证据不足拒答（实现 / 测试 / tenant-a 校准）

- 状态：**仓库实现 + 测试全绿 + tenant-a 验收环境校准通过；Human 已批准进入生产策略评审准备（2026-11-30）；生产仍默认关闭，暂不批准生产启用**。
- 授权：Human D1-3（实现相关性阈值 + 拒答策略；先在验收环境实现/校准；完成测试集验证后再提交生产策略评审；不得默认开启生产）。
- 依据：`docs/ops/post-p1-execution-evidence.md` §9.4 / §11.5 的 D1-3 GAP；`docs/contracts/phase2-p1-manifest-knowledge-context.md` v1.2 §4（P9/P10 与 D1-3 增补）。
- 执行日期：2026-11-30（CST）。
- 结论先行：`tenant-a` + `knowledge.mfg-quality@1.0.0` 上，阈值 `0.35` 使 3 条已知可回答问题正常返回（top score `0.5064 / 0.5029 / 0.4890`），无关问题返回 `EVIDENCE_INSUFFICIENT`（top score `0.2167`，`dataComplete=false`，`items=[]`）；审计记录策略版本/阈值/得分/候选来源。生产容器当前 `.env.prod` 未配置本策略，gate 默认 `off`。

## 0. Human 决策（2026-11-30）

| 决策项 | 结论 |
|---|---|
| D1-3 实现 / tenant-a 校准 | **通过**：仓库实现 + 测试全绿 + 真实 RAGFlow 校准（3 条可回答 + 1 条无关，阈值 `0.35`） |
| 生产策略评审准备 | **批准**：可扩大测试集、补评审文档；产出 [d1-3-production-review-package.md](d1-3-production-review-package.md) |
| 生产启用 | **暂不批准**：不得在 `.env.prod` 新增/开启 `KNOWLEDGE_RELEVANCE_*`；不得把 tenant-a 的 `0.35` 扩大为全局默认 |

约束（本次执行同样适用）：

- 只补测试或文档，**不改 gate 默认值、不改生产配置**；如需真实 RAGFlow 验证，只允许进程内显式传入策略（不写生产 env）。
- 生产启用必须另行评审：范围（租户/资产）、误拒答与 Evidence Recall 证据、消费方/UI 契约、监控与回滚均已在本评审包中列出。
- 本决策不改变 §5 的未覆盖项；其中 HTTP 端到端、UI/Agent 展示、多资产/多语言阈值泛化仍未验证。

## 1. 问题与设计

### 1.1 问题

P1 C1 验收确认：`Runtime Resolve` 对无关问题仍返回真实但低分的 chunk，且 `dataComplete=true`、`limitations=[]`。系统没有编造文本（每条都有真实来源），但**不会表达「不知道」**（§9.4 / §11.5）。D1-3 要求补上「最低相关性阈值 + 明确拒答信号」，同时保留来源/版本/digest 可追溯。

### 1.2 位置

```text
POST /api/v1/runtime/resolve（或部署包 resolveRuntimeReference）
  P1 RIT → P2 Session → P3 Lease/纪元 → P4/P5 Manifest Entry
  → P6 Grant → P7 Subscription → P8 PDP
  → P9 RAGFlow retrieve + manifest/digest 反伪造
  → 【D1-3 证据充分性判定】  ← 本次新增
  → P10 runtime_audit_event（先审计后返回）
```

实现：

| 文件 | 变更 |
|---|---|
| `governance/src/knowledge/relevance-gate.ts` | 新增纯函数：策略解析、阈值过滤、`EVIDENCE_INSUFFICIENT` 判定、来源元数据保留 |
| `governance/src/delivery/runtime-resolve.ts` | 在 P9 反伪造之后、P10 审计之前接入 gate；结果/审计回显 `relevance` 与 `refusal` |
| `governance/test/p1-d1-3-relevance-gate.test.mjs` | 新增 10 个纯函数用例 |
| `governance/test/p1-runtime-resolve.test.mjs` | 新增 7 个端到端用例（Mock Provider + 真实 Session/PDP/审计链） |

### 1.3 判定规则

对**已通过 P9 反伪造校验**的候选 chunk：

1. Provider 返回 0 条 → `refusal.reason=NO_EVIDENCE`（即使 gate 关闭也拒答，避免空结果被当成完整答案）；
2. gate 未对本租户生效 → 原样返回，`refusal=null`，`relevance.gate=off`（默认行为）；
3. gate 生效：
   - 保留 `score >= threshold` 的条目（**边界相等即通过**）；
   - 若没有任何条目达到阈值 → `reason=BELOW_RELEVANCE_THRESHOLD`，`items=[]`；
   - 若 Provider 未返回可用 `score` → `reason=SCORE_UNAVAILABLE`（fail-closed）。
4. ACL 全拒绝（`providerDeniedAll`）仍是 `PROVIDER_DENIED`，**不**改写成 `EVIDENCE_INSUFFICIENT`。

### 1.4 拒答信号（响应示例）

```json
{
  "schemaVersion": "eaagp.runtime-resolve-result/v1",
  "dataComplete": false,
  "items": [],
  "limitations": ["EVIDENCE_INSUFFICIENT"],
  "refusal": {
    "code": "EVIDENCE_INSUFFICIENT",
    "reason": "BELOW_RELEVANCE_THRESHOLD",
    "policyVersion": "d1-3-relevance-gate-v1",
    "threshold": 0.35,
    "score": 0.2167,
    "candidateCount": 7,
    "returnedCount": 0,
    "message": "the best evidence score 0.2167 is below the relevance threshold 0.35; refusing to answer without sufficient evidence",
    "candidates": [
      {
        "chunkId": "425566d053c1d339",
        "sourceRef": "sip-3000031742-1604I-A2-barrel1.pdf",
        "sourceVersion": "ds-8201d59d73d7",
        "contentDigest": "sha256:48a98dc367a5cb6f2d4521f1ef58767c7d53128ea4edbd48ff96d97361dcad6b",
        "score": 0.21669134330989975
      }
    ]
  },
  "relevance": {
    "gate": "enforce",
    "applied": true,
    "policyVersion": "d1-3-relevance-gate-v1",
    "threshold": 0.35,
    "thresholdSource": "env",
    "enabled": true,
    "tenantMatched": true,
    "candidateCount": 7,
    "returnedCount": 0,
    "filteredCount": 7,
    "topScore": 0.21669134330989975
  }
}
```

边界：

- **不编造**：拒答时 `items=[]`；`candidates` 只含 `chunkId/sourceRef/sourceVersion/contentDigest/score`，**不含正文**。
- **可追溯**：正常返回条目仍带 `assetVersionId`、`indexBuildId`、`providerRef`、`sourceRef`、`sourceVersion`、`contentDigest`；拒答候选也保留来源/版本/digest。
- **审计**：`runtime_audit_event` 仍为 `outcome=PERMIT`（PDP 已放行），但 `reason_code=EVIDENCE_INSUFFICIENT`、`data_complete=false`、`item_count=0`，`details.relevance` / `details.refusal` 记录策略版本、阈值、得分、候选来源；`details.sources` 记录返回条目的来源元数据（chunkId/sourceRef/sourceVersion/contentDigest/score，不含正文）；`details.relevance.invalidConfig` 记录配置校验失败原因；`contextHash` 也绑定 refusal 摘要。
- **PDP 不被绕过**：gate 发生在 PDP `PERMIT` 之后；PDP 的 `KNOWLEDGE_ACCESS_DENIED` 等拒绝路径不变。
- **HTTP 语义**：证据不足是**合法回答**（200 + 明确拒答信号），不是 5xx/4xx；调用方必须读取 `dataComplete/limitations/refusal`，不得把空 `items` 当成“无限制”。

### 1.5 配置（默认关闭）

| 环境变量 | 默认 | 语义 |
|---|---|---|
| `KNOWLEDGE_RELEVANCE_GATE_ENABLED` | 未设置 = `false` | 去首尾空白、转小写后等于 `true` 即打开（`TRUE`/` true ` 也算）；其他值 fail-safe 关闭并记录 `invalidConfig=ENABLED_NOT_BOOLEAN`（随响应 `relevance.invalidConfig` 与审计回显，并输出 WARN 日志） |
| `KNOWLEDGE_RELEVANCE_MIN_SCORE` | 未设置 | `0..1`；显式设置时优先于资产声明；显式 `0` = 关闭阈值过滤（但无证据仍拒答）。**非数字/越界不回退资产阈值**：阈值置 `0`、`thresholdSource=none`，等于关闭阈值过滤——现由 `invalidConfig=MIN_SCORE_NOT_IN_0_1` 回显 + 结构化 WARN 日志（明确提示回退 `0`）告警，不再静默 |
| `KNOWLEDGE_RELEVANCE_TENANTS` | 空 | 逗号分隔租户白名单；**空 = 不对任何租户生效**；不提供全局 `*` 开关 |
| `KNOWLEDGE_RELEVANCE_POLICY_VERSION` | `d1-3-relevance-gate-v1` | 写入响应与审计；生产变更时必须 bump |

阈值来源优先级：

1. `KNOWLEDGE_RELEVANCE_MIN_SCORE`（显式覆盖）；
2. 已签名 Knowledge 内容 `retrieval.scoreThreshold`（`knowledge.mfg-quality@1.0.0` 声明 `0.35`）；
3. `0`。

> 生产默认关闭由两层保证：`enabled` 缺省 false，且租户白名单为空时不生效；当前生产 `.env.prod` 没有 `KNOWLEDGE_RELEVANCE_*` 键。

## 2. 测试集

### 2.1 用例覆盖

| 要求 | 用例 |
|---|---|
| 相关命中 | `D1-3 相关命中：阈值以上正常返回`；`默认关闭：低分命中仍按原样返回` |
| 低相关拒答 | `D1-3 低相关拒答：低于阈值返回 EVIDENCE_INSUFFICIENT`；纯函数 `低相关拒答` |
| 无证据拒答 | `D1-3 无证据拒答：Provider 返回 0 条 → NO_EVIDENCE`；纯函数 `无证据` |
| 阈值边界 | `D1-3 阈值边界：score == threshold 通过；score 略低于 threshold 拒答`；纯函数边界用例 |
| 审计/策略版本 | 低相关/无证据用例断言 `runtime_audit_event.reason_code=EVIDENCE_INSUFFICIENT`、`details.refusal.policyVersion/threshold/score`；纯函数断言 refusal 字段 |
| 租户范围 | `D1-3 租户范围：门只对白名单租户生效；其他租户保持原行为` |
| 无分数 fail-closed | `D1-3 无分数 fail-closed → SCORE_UNAVAILABLE` |
| 部分过滤 | 纯函数 `部分过滤：保留阈值以上条目，低分条目被过滤但计数/得分可审计` |
| 配置非法可观测（D1-3-OBS） | `p1-d1-3-observability`：`invalidConfig` 回显、MIN_SCORE 回退 0 告警与去重、合法配置不告警；`p1-runtime-resolve` 既有用例追加响应/审计 `invalidConfig` 与 `details.sources` 断言 |

### 2.2 执行结果（2026-11-30 本机，Windows / Node 24.19.0）

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-d1-3-relevance-gate.test.mjs
# tests 10 / pass 10 / fail 0

& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-runtime-resolve.test.mjs
# tests 25 / pass 25 / fail 0（执行时 HEAD=8107fa3；后续 b3a3b5d 的 G1 增补使该文件增至 35 个用例）

& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-10-manifest-wiring.test.mjs test/p1-15-knowledge-adopt.test.mjs test/p1-knowledge-index-build.test.mjs test/p1-manifest-knowledge-context.test.mjs test/p1-knowledge-evaluation.test.mjs
# tests 67 / pass 67 / fail 0

& "C:\Program Files\nodejs\node.exe" node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
# exit 0（tsc = 0）
```

真实性边界：集成测试使用 Embedded Postgres + 进程内确定性 Mock RAGFlow + 测试 Ed25519 密钥；不是 RAGFlow 真机验收。真机校准见 §3。

> 2026-11-30 生产策略评审准备复跑（同机）：`p1-d1-3-relevance-gate` **10/10**；`p1-runtime-resolve` 在 HEAD 为 **35/35**。历史计数：`8107fa3`（D1-3 实现）25/25；`992e64d`（纯文档提交）31/31；G1/受众注册增补已在 `b3a3b5d` 提交（非未提交改动）。命令与结果见 [d1-3-production-review-package.md](d1-3-production-review-package.md) §2.6。

> **2026-12-01 D1-3-OBS 复跑（同机，HEAD=67ff0fc 工作区）**：`p1-d1-3-relevance-gate` **10/10**；
> 新增 `p1-d1-3-observability` **6/6**；`p1-runtime-resolve` **35/35**（在既有 35 个用例内追加 OBS 断言，
> 未新增用例计数）；`tsc --noEmit` **exit 0**。实现与证据见 [d1-3-observability.md](d1-3-observability.md)。

## 3. tenant-a 验收环境校准（真实 RAGFlow）

### 3.1 环境与对象

| 项 | 值 |
|---|---|
| 治理面 | `10.0.6.185`，`deploy-governance-1`，`RAGFLOW_MODE=remote` |
| 租户 | `tenant-a` |
| Knowledge | `knowledge.mfg-quality@1.0.0`，`assetDigest=sha256:c9f343cb…39b61` |
| Index Build | `kib.24a4b086-8128-45da-ab2e-fc59588d75e5`，`indexBuildMode=adopt` |
| RAGFlow dataset | `de1d384e13404aeba04efa14754a619b`（`eaagp-scenario-a`，4 文档 / 39 chunks） |
| engineIndexVersion | `ds-8201d59d73d7` |
| 资产声明阈值 | `retrieval.scoreThreshold=0.35`（已签名内容） |
| 校准用 Session | `ses.1796015895939.690bb6f3`（`READY`，`manifest=sman.1796015895939.c2566d77`；lease 至 `05:23:15Z`） |
| Grant / Listing | `agr.mx2thq7hde6c28ac11c9` / `lst_e91e496323064670` |
| RIT | 真实 `issueRuntimeIdentity`（`node.win.1`、`aud=eaagp-runtime-resolve`、`scope=["knowledge.retrieve"]`、`tenant-a`） |
| 方法边界 | 与 §9.6/§11.5 相同：部署包内进程调用 `resolveRuntimeReference`；HTTP 入口未覆盖 |

### 3.2 查询与结果

3 条已知可回答问题 + 1 条无关问题（enforce：`enabled=true`、`tenants=[tenant-a]`、`minScore=0.35`、`policyVersion=d1-3-relevance-gate-v1`）：

| 查询 | baseline（gate off）top score | enforce 结果 | 返回/过滤 |
|---|---|---|---|
| `LPLC中试文件表单的保存期限是多久` | `0.5063929690` | `dataComplete=true`，`refusal=null` | 8 / 0 |
| `镜筒来料检查的判定基准是什么` | `0.5028845482` | `dataComplete=true`，`refusal=null` | 3 / 5 |
| `spacer1 来料检查手顺` | `0.4890385229` | `dataComplete=true`，`refusal=null` | 7 / 1 |
| `火星基地量子发动机 XYZ-9981 反物质冷却剂规格` | `0.2166913433` | **`dataComplete=false`、`items=[]`、`limitations=["EVIDENCE_INSUFFICIENT"]`**；`refusal.reason=BELOW_RELEVANCE_THRESHOLD`、`policyVersion=d1-3-relevance-gate-v1`、`threshold=0.35`、`score=0.2166913433`、`candidateCount=7` | 0 / 7 |

补充：RAGFlow 直连探针（不写审计）还观察到泛化查询 `质量异常处理流程` 的 top score 为 `0.2996`（低于 0.35，会在 enforce 下拒答），可作为额外的负样本参考；该查询未进入本次 Runtime Resolve 校准表。

关键审计行（真实落库）：

| auditId | action | outcome | reason_code | data_complete | item_count | details |
|---|---|---|---|---|---|---|
| `ra_9ac3e0a1f0eab34be56850281fe8d752` | `knowledge.retrieve` | `PERMIT` | `EVIDENCE_INSUFFICIENT` | `false` | `0` | `refusal.reason=BELOW_RELEVANCE_THRESHOLD`、`threshold=0.35`、`score=0.2166913433`、`policyVersion=d1-3-relevance-gate-v1`、7 个候选来源 |
| `ra_dc91ac2ca8ce2aec7181ac59fc806de2` | `knowledge.retrieve` | `PERMIT` | `null` | `true` | `3` | `relevance.filteredCount=5`、`topScore=0.5028845482` |
| `ra_1e7c369480014570eaa7693d5a1101fb` | `knowledge.retrieve` | `PERMIT` | `null` | `true` | `8` | baseline（gate off），`topScore=0.5063929690` |

> 说明：拒绝证据不足时 `authorization_decisions` 仍是 `PERMIT / EXPLICIT_ALLOW`（PDP 未被绕过）；拒答事实记录在 `runtime_audit_event.reason_code` 与 `details.refusal`。

### 3.3 阈值选择依据

- 3 条已知可回答问题的最低 top score：`0.4890`；
- 无关问题最高 top score：`0.2167`；
- 资产已签名的 `retrieval.scoreThreshold`：`0.35`；
- `0.35` 相对无关问题上界 `+0.1333`，相对已知问题下界 `-0.1390`，位于中间且与资产声明一致；
- 在 `0.35` 下，已知问题内部低于阈值的 chunk 也会被过滤（`known-2` 过滤 5 条、`known-3` 过滤 1 条），减少低分噪声，但保留至少 3 条/7 条真实来源。

限制：本次只有 **1 条无关问题**、**1 个知识库/租户**，不能据此证明阈值对其他语言/领域/资产普遍最优；生产评审需扩大负样本和资产覆盖（见 §5）。

### 3.4 校准窗口与回滚

| 项 | 值 |
|---|---|
| 开窗 | `2026-11-30 13:17:49 CST`；`.env.prod` 追加 `MARKET_LISTING_ENABLED=true` / `MARKET_GRANT_ENABLED=true`（sha `d70f5644…`，48 行）；仅重建 governance |
| env 备份 | `/opt/eaagp/backups/env.prod.d1-3-20261130T051749Z`（sha `044eb636…`） |
| 源码备份 | `/opt/eaagp/backups/d1-3-src-20261130T051615Z/`（`runtime-resolve.ts` sha `9a29c961…`；`relevance-gate.ts` 当时不存在，记录 `relevance-gate.absent`） |
| 部署镜像 | 变更前 `sha256:e5f79d98…c80b0`；构建后 `deploy-governance:latest` / `sha256:0a89949e…d5f6`；容器 `c3e11812…082c` |
| healthz | 开窗后 `200`；关窗后 `200` |
| 关窗 | `2026-11-30 13:19:41–13:20:02 CST`；恢复备份，`cmp` → `BYTE_IDENTICAL=true`；sha `044eb636…`、46 行；重建 governance |
| 关窗后容器 env | `MARKET_*` / `KNOWLEDGE_RELEVANCE_*` 全部 UNSET |
| 关窗写口回归 | `POST /api/v1/market/listings` → `403 FEATURE_DISABLED`（`market.listing.enabled is off; write APIs are unavailable`） |
| 夹具清理 | `lst_e91e496323064670=UNLISTED`、`agr.mx2thq7hde6c28ac11c9=REVOKED`、`ses.1796015895939.690bb6f3=TERMINATED` |
| 关窗后计数 | `market_listing=UNLISTED 13`、`market_grant=REVOKED 16`、`market_session=TERMINATED 70`；`PUBLISHED=0` / `ACTIVE grant=0` |
| 审批/审计 | 保留，不删除 |

**回滚**：恢复 `/opt/eaagp/backups/d1-3-src-20261130T051615Z/runtime-resolve.ts`，删除 `src/knowledge/relevance-gate.ts`，重建 `governance`；`.env.prod` 保持 `044eb636…`（本策略默认关闭，无需回滚 env 键）。回滚后 `healthz=200` 即可复核。

证据路径（治理面）：

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/evidence/d1-3/open-window.log` | 基线 sha/行数、MARKET 开关 append、healthz |
| `/opt/eaagp/evidence/d1-3/grant-knowledge-session.log` | Listing→Grant→Session `202`、Grant knowledge 第五维、审计 |
| `/opt/eaagp/evidence/d1-3/relevance-calibration.log` | baseline/enforce × 4 查询、relevance/refusal、audit details |
| `/opt/eaagp/evidence/d1-3/cleanup.log` | unlist / revoke |
| `/opt/eaagp/evidence/d1-3/close-window.log` | sha 恢复、byte-identical、healthz、容器 env、写口 403、计数 |

## 4. 变更对既有契约的影响

- 响应 `eaagp.runtime-resolve-result/v1` **新增可选字段** `refusal` / `relevance`；既有字段与语义不变（default off 时 `refusal=null`，`relevance.gate=off`）。
- 无证据/低相关时 `dataComplete=false` + `limitations=["EVIDENCE_INSUFFICIENT"]`；此前空结果会返回 `dataComplete=true`。这是 D1-3 的预期修正，消费方需按 `dataComplete/refusal` 处理。
- `runtime_audit_event` 的 `reason_code` 在 PERMIT 行上也可能非空（`EVIDENCE_INSUFFICIENT`）；查询审计的脚本需允许该组合。
- RAGFlow 引擎侧 `RAGFLOW_RETRIEVE_SIMILARITY_THRESHOLD`（默认 `0.2`，发送给引擎的 `similarity_threshold`）与本次 EAAGP 证据门是**两层独立机制**；本次未改引擎阈值。

## 5. 生产待评审项（本次未开启生产）

> 下列 1–8 已在 [d1-3-production-review-package.md](d1-3-production-review-package.md) 中展开为评审准备包：扩展测试集（误拒答率 / Evidence Recall）、配置权威矩阵、Agent 终止性契约、拒答候选元数据边界、`NO_EVIDENCE` 契约、监控与回滚演练。**其中多语言阈值泛化结论为：`0.35` 不能作为全局默认**，详见评审包 §1/§2.5。

1. **阈值泛化**：仅 4 条查询/1 个知识库/1 个租户；需扩展负样本（跨语言、同义问法、跨文档）与多资产，确认 `0.35` 是否应作为全局默认，或按资产/租户配置。
2. **配置权威与变更控制**：env 覆盖与资产签名 `retrieval.scoreThreshold` 的优先级、谁能改、何时 bump `policyVersion`、变更审批与回滚演练。
3. **租户范围**：当前只支持显式白名单（空 = 不生效，无全局开关）；生产上线范围、验收租户与生产租户的边界需 Human/Manager 批准。
4. **消费方契约**：200 + `dataComplete=false` + `refusal` 的展示/重试策略；Agent 不得在拒答后换参重试、改写或编造；是否需要 bump result schema 版本/补契约文档。**已产出** [`docs/contracts/d1-3-agent-refusal-termination.md`](../contracts/d1-3-agent-refusal-termination.md)（v1.0，消费方实现与测试仍 NOT RUN）。
5. **审计语义**：拒答仍记 `PERMIT` + `reasonCode=EVIDENCE_INSUFFICIENT`；产品/合规需确认是否要 `DENY`/独立 outcome，以及审计保留期与查询接口。
6. **可观测性**：拒答率、top score 分布、按租户/资产告警；审计不得写入正文/查询原文（当前只写来源元数据与得分）。**D1-3-OBS 已补**：`invalidConfig` 随响应/审计回显 + 结构化 WARN 日志；监控面板/告警接线仍 **NOT RUN**。
7. **HTTP 入口与端侧**：真实节点 RIT 走 `POST /api/v1/runtime/resolve` 的端到端、DSH/前端对 `refusal` 的展示：**NOT RUN**（与 §9.6 同一边界）。
8. **全量回归**：`npm test` 全量、浏览器 UI、`git push`：**NOT RUN**（本次只跑相关测试 + tsc）。

## 6. 明确的「不做」

- 不开启生产：当前 `.env.prod` 无 `KNOWLEDGE_RELEVANCE_*`，gate 默认 off；未把 tenant-a 配置扩散为全局。
- 不改 RAGFlow 引擎阈值、不重建/不迁移知识库、不改 Knowledge schema/digest。
- 不伪造通过：校准结果来自真实 RAGFlow 返回；无证据/低相关时返回空内容与明确拒答，不填充低分 chunk。
- 不 push、不合并、不发布。
