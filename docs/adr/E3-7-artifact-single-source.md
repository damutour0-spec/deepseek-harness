# ADR：E3-7 会话 Skill 内容采用 ARTIFACT 单一来源

- 状态：`proposed`（待 Manager/Human 审批；未生效，不作为实施授权）
- 日期：2026-11-23
- 任务：E3-7 #3（task-3）；建议正式编号：`0013`（本文件按任务指定路径命名，编号由 Manager 固化）
- 决策者：待 Human 指定（E3-7 技术评审结论 + Manager）
- 关联：[0003 五层资产模型](0003-five-layer-asset-model.md)、[0009 会话资源交付](0009-session-resource-delivery.md)、[E3-7 代码事实核对](../E3-7-代码事实核对-2026-11-23.md) §2.5/§4、[E3-7 验收单与实施计划](../E3-7-验收单与实施计划-2026-11-23.md) §5、[会话 ARTIFACT 内容下载契约](../contracts/session-artifact-content.md)

## 背景

E3-7 要求打通「治理面 ARTIFACT 交付 → DSH 节点装载 → Agent 发现/执行 Skill」。代码事实核对确认存在**两条并存的 Skill 来源**：

| 来源 | 机制 | 证据 |
|---|---|---|
| 远程技能库 `/skills` | `bundles/skill-registry` 的 SkillProvider 从 `GET /skills`（`governance/src/skills.ts`）按 name 拉取 `content`，与 Manifest/Session 无绑定 | `bundles/skill-registry/index.js:27-70`；`governance/src/skills.ts:18` |
| ARTIFACT 交付 | SessionManifest 的 SKILL entry（`delivery=ARTIFACT`、`digest=buildSkillBundle(...).contentDigest`）由节点下载后按字节复算 sha256。**提交基线 `a117bb2e` 缺下载路由与生产 fetcher 注入；当前工作区 task-1 已实现（未提交）**：`delivery/session-artifact-content.ts`、`governance/src/index.ts:189`、`node-agent/node-agent.mjs:228-249` | `governance/src/asset-production.ts:521-523`；`node-agent/session-loader.mjs:103-129`；`node-agent/session-client.mjs:44-68`；工作区 `governance/src/delivery/session-artifact-content.ts:261-324` |

该并存导致以下风险（代码事实核对 §4 #4）：

1. **版本错配**：SessionManifest 固定的是 ARTIFACT 的 `assetVersionId/version/digest`，但 DSH 实际可能从 `/skills` 加载**另一版本**（按 name 解析、无 digest 绑定），验收记录却指向 ARTIFACT 版本。
2. **假绿**：`LOADED` 只证明某来源装载成功，不能证明「Manifest 绑定的那份 Skill」生效。
3. **回退掩盖**：若 ARTIFACT 失败后静默回退到 `/skills`，会绕过内容寻址与版本固定（违反 DD-24/DD-29 与 ADR-0009）。
4. **审计断链**：无法从 Task → Manifest entry → assetVersionId → evaluationRun 形成单一可验证链。

同时，治理面已具备 ARTIFACT 所需的全部素材：`skill_bundle` 冻结（`skill-studio.ts:95`、`migration-v31-skill-manifest.sql`）、Manifest entry digest（`asset-production.ts:521-523`）、节点装载器与内容下载客户端（`session-loader.mjs`、`session-client.mjs`）。提交基线的唯一缺口是**治理面内容下载路由未实现**；截至本文，工作区已有 task-1 在途实现（未提交，`delivery/session-artifact-content.ts` + `index.ts` 注册 + `node-agent.mjs` 注入），仍需完成 route-security 注册与测试（详见 [契约](../contracts/session-artifact-content.md) §7/§11）。

## 决策

**一期（E3-7）只允许 ARTIFACT 作为会话 Skill 的权威内容来源；`/skills` 远程来源不在 E3-7 会话链路中启用。**

具体约束：

1. **单一来源**：E3-7 使用**专用 preset**（仅 `@mfg/permission-pep` + ARTIFACT 装载），**不启用** `bundles/skill-registry`；同一会话不得同时暴露两条 Skill 来源。
2. **内容入口唯一**：会话内 SKILL 内容只经 `GET /api/v1/market/sessions/:sessionId/entries/:entryRef/content` 下载；该路由返回 canonical payload JSON 字节，`sha256(bytes) == entry.digest`（详见下载契约 §3）。
3. **版本/digest 绑定**：DSH 只装载 SessionManifest 指定的 `assetVersionId + version + digest`；`LOADED` 必须对应 Manifest 条目，不得用 name 解析替代。
4. **fail-closed，无回退**：ARTIFACT 下载/验签/digest 失败 → 该条目失败（强制项则不 Ready）；**禁止**回退到 `/skills` 或旧缓存版本。
5. **`/skills` 的定位**：作为**旧链路/非 E3-7** 的远程技能注册表保留（已有 canonical `content_digest` 与不可变版本约束），但**不作为 E3-7 会话 Skill 来源**；E3-7 验收不得引用 `/skills` 作为证据。
6. **审计**：会话内容下载、装载成功/失败、digest 校验均记录 resourceId/sessionId/entryRef/digest；验收以「Manifest digest ↔ 下载字节 ↔ 落盘字节」三段一致为准。

## 备选方案

| 方案 | 说明 | 结论 |
|---|---|---|
| A. 保持双来源，按配置选择 | 改动最小，但版本错配/假绿风险无法从机制上排除；验收证据不可信 | **否决**（不满足 DD-24/DD-29 与 E3-7 验收） |
| B. 只保留 `/skills` | 复用现有 provider，但 `/skills` 按 name/内容非物化版本，无法表达 per-session 固定版本与内容寻址；与 Manifest/评估绑定脱节 | **否决** |
| C. 一期 ARTIFACT 单一来源（本 ADR） | 满足固定版本、内容寻址、可审计；代价是 E3-7 需专用 preset + 新下载路由 + 节点 fetcher | **采纳（一期）** |
| D. 一期直接统一：把 `skill-registry` 改造为 ARTIFACT/manifest 驱动 | 目标正确，但涉及 provider/DSH overlay/兼容与回归，范围大于 E3-7 #3，且与 dev-deliv 在途工作冲突 | **延后到二期**（见下） |

## 后果

### 正面

- 会话 Skill 内容有唯一权威来源与内容寻址 digest，版本固定可验证；消除「Manifest 版本 ≠ 实际加载版本」的假绿。
- 可从 `Task → TaskRun → SessionManifest entry(digest/assetVersionId) → content bytes → asset_version → evaluation_run` 形成单链追溯。
- 复用既有 `skill_bundle`/Manifest/装载器，无需新 blob 存储。

### 负面 / 代价

- E3-7 需要**专用 preset**（不加载 skill-registry），并在节点注入 ARTIFACT fetcher；preset 管理需明确隔离，避免误用通用 preset 导致双来源。
- `/skills` 旧链路与 E3-7 新链路在一期**并存**（不同 preset/不同入口），文档与验收必须显式区分，防止再次混淆。
- ARTIFACT 下载路由成为新单点；需鉴权（节点 mTLS + 会话资源绑定）、审计、失败可诊断。
- 节点侧 `LOADED` 仍只证明「字节与摘要一致」，不等于「Agent 实际调用成功」；E3-7 验收必须保留 L3 执行级验证（验收单 §1）。

## 二期统一路线（proposed，不在 E3-7 实施）

目标：**ARTIFACT 成为唯一内容来源，`/skills` 退化为只读 legacy/管理入口**。建议分三步，每步独立 ADR/Task Order：

1. **内容层统一**：以内容下载路由（或等价内容寻址接口）作为唯一内容来源；`skill-registry` provider 不再按 name 拉取任意 active 内容，而是按 `skillId + version + contentDigest` 从 ARTIFACT/内容寻址层取。
2. **会话层统一**：由 SessionManifest/会话 overlay 驱动 skill 注册（会话级 allowlist + digest 校验），彻底移除全局 `/skills` 对会话的影响；`/skills` 仅保留列表/管理/旧 agent 兼容读取。
3. **治理层收敛**：`skill` 旧表的 active 行与 `asset_version`/`skill_bundle` 建立映射或冻结为 legacy；新 Skill 一律走 AssetVersion + skill_bundle 发布；`/skills` 写入路径标记 legacy，禁止用于新会话。

**统一的前置条件**：下载路由与节点 fetcher 稳定（E3-7）；SessionManifest/overlay 在 DSH 侧可用（TG-11）；有回归与兼容测试证明旧 agent 不受影响；Human/Manager 批准二期范围。

## 决策点（供 Manager 同步给开发）

| # | 决策 | 归属 |
|---|---|---|
| 1 | E3-7 专用 preset 不启用 `@mfg/skill-registry`；同一会话双来源禁止 | DELIV/Agent owner |
| 2 | 内容字节只由 `asset_version.schema` 复算（canonical payload JSON），不读 `skill_bundle.object_uri` | DELIV/治理面 |
| 3 | 路由 `principal=node` + 会话资源绑定 + 未终止；复用 Action `mkt.session.read` | DELIV/SEC |
| 4 | 失败 fail-closed，禁止回退 `/skills` 或旧缓存 | DELIV/节点 |
| 5 | 验收证据必须来自 Manifest/下载/落盘三段一致，不得引用 `/skills` | QA |
| 6 | 二期统一另立 ADR/Task Order，不在 E3-7 范围 | Manager/Human |

## 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 专用 preset 被误替换为通用 preset，重新引入双来源 | preset 命名/清单审计；启动自检（会话不应同时出现 skill-registry 与 ARTIFACT SKILL）；验收检查 | 禁用对应 preset，回退到 E3-7 专用 preset |
| 下载路由故障导致 SKILL 全部不可用 | fail-closed 明确、可诊断；重试；状态监控 | 会话不 Ready（不回退来源）；修复路由后重试 |
| 节点缓存旧 ARTIFACT 冒充新会话 | 会话目录隔离 + digest 复算 + nonce/会话绑定 | 清理会话目录；重新装载 |
| `/skills` 旧链路继续漂移 | 文档/验收标注 legacy；二期统一 | 不影响 E3-7；二期迁移 |

## 一致性自查（与 `docs/E3-7-代码事实核对`）

| 事实 | 本 ADR 处理 |
|---|---|
| 双来源确认成立（事实核对 §2.5） | 采纳并作为决策背景 |
| 生产缺 fetcher/下载路由（提交基线） | 工作区已有 task-1 在途实现（未提交）；仍需 route-security 注册 + 测试；本 ADR 明确路由为唯一入口 |
| `skill-studio.ts:95` 写 object storage 但无节点路由 | 一期不以 object_uri 为字节源（下载契约 §3） |
| `LOADED ≠ 可执行`（事实核对 §2.5 第 5 点） | 保留 L3 执行级验收要求，ADR 不宣称 LOADED 即通过 |
| 既有 `/skills` 已有 canonical content_digest | 承认其改进，但不作为 E3-7 会话来源；二期统一 |

## NOT RUN

- 未修改代码/preset；未部署；未在真实 DSH 上验证单来源行为。
- 本 ADR 为 `proposed`，待审批；审批前不得据此宣布 E3-7 设计完成或实施。
