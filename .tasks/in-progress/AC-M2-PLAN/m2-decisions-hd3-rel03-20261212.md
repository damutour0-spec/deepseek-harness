# M2 决策备忘：HD-3 不可变与 REL-03 暂存

| 项 | 内容 |
|---|---|
| 文档 ID | `AC-M2-DECISIONS-HD3-REL03-2026-12-12` |
| 状态 | 建议。两处决定待 Owner 确认。本文件不是签署 |
| 日期 | 2026-12-12 |
| 基线 | `feat/eaagp001-ontology-skill` @ `aab43e70da44811c272d1487c6ffbf2b54656f7c`（PR #64 合并 M2 计划） |
| 对照 | [m2-task-plan-20261212.md](./m2-task-plan-20261212.md) §8；R0 默认见 `GAP-A/remediation-plan-v1.md` 的 `GAPA-R0-02` |
| 性质 | 只比较和建议。不改产品代码，不改迁移，不跑迁移，不连生产，不切换 PEP，不设置 `MARKET_*`，不代替 Owner 签字 |
| 测试 | 本文件 **NOT RUN**。未重跑冻结，未重跑 CI |
| 生产 | **NOT ADMITTED** |

M2 门未通过。任务映射里的 M2 行仍是 BLOCKED。本文件不改那份映射。

## 1. 基线上读到的事实

产品代码在 `c36d07b` 与本 SHA 之间没有变化。中间只有 M2 计划文档和它的合并提交。下面的行号属于 `aab43e70`。

### 1.1 内容列今天仍在 INSERT 之后被 UPDATE

`freezeAssetVersion`（`governance/src/asset-production.ts`）插入 `asset_version` 时写入 `schema`、`deps`、`acl`、`source`、`content_digest`。这条 INSERT 不写 `compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version`，也不写 `lifecycle_state`。

三条路径随后改这些列。`R2-00` 的扫描在本 SHA 上还不能通过。本备忘不把扫描写成已通过。

| 路径 | 位置 | 何时写 | 改哪些内容列 |
|---|---|---|---|
| Knowledge | `governance/src/knowledge/knowledge-version.ts` 约第 130 行 | 冻结事务内，INSERT 之后、`COMMIT` 之前 | `content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version` |
| Context | `governance/src/context/context-provider-version.ts` 约第 99 行 | 同上 | 同上 |
| Tool | `governance/src/tools/tool-lifecycle.ts` 的 `stampToolAssetMetadata`，由同文件 `onSend` 调用 | 响应成功之后，与冻结 INSERT 不是同一事务 | `asset_type_code`、`type_schema_version`、`compiled_digest`，并补 `lifecycle_state` |

草稿编辑在 `asset_drafts`。`asset_version` 行一旦插入，现有冻结就把它当成已存在的版本：同 ID 再冻会得到 `ASSET_VERSION_ALREADY_EXISTS`。

投影更新必须留下来。它们不在 R0-02 的内容列清单里：

- `asset-lifecycle.ts` 的生命周期写入更新 `lifecycle_state`、`lifecycle_state_at`、`lifecycle_revision`，废弃时同步旧 `status` 与废弃字段，批准时写 `approval_id`。
- `assets/version-lifecycle.ts` 把 `status` 写成 `DEPRECATED` 并填写 `replaced_by_version_id`。
- `asset-production.ts`、`knowledge-evaluation.ts`、`ontology-delivery.ts` 更新 `eval_status`。
- `asset_definition.asset_type_code` 与 `current_version` 不是版本内容列。Tool 与 Knowledge 的冻结仍会更新定义上的类型码。

`governance/src` 没有 `DELETE FROM asset_version`。测试清理有，至少在 `governance/test/rs2-sharegrant-actions.test.mjs` 与 `governance/test/p1-knowledge-index-build.test.mjs`。

### 1.2 迁移器与数据库角色

`governance/scripts/migrate-up.mjs` 去掉 `--` 注释后按分号切分，每个文件一个事务。`migration-v38-asset-version-lifecycle.sql` 与 `migration-v53-phase2-asset-v2.sql` 都写明因此不携带 PL/pgSQL、`DO $$`、函数或触发器。列级 `GRANT` / `REVOKE` 是单条语句，现有切分器可以执行。触发器函数体不行。

`governance/db` 里没有 `CREATE ROLE`、`GRANT` 或 `REVOKE`。应用在 `governance/src/index.ts` 用同一个 `DATABASE_URL` 建池。示例串是 `postgres://mfg:mfg@localhost:5432/mfg_governance`，`mfg` 也是文档里的建库用户。迁移和应用因此以表所有者连接。

PostgreSQL 里表所有者和超级用户不受列级 `GRANT` / `REVOKE` 约束。只对 `mfg` 做 `REVOKE`，当前写路径不会因此失败。`BEFORE UPDATE` 触发器默认对表所有者也执行。超级用户把 `session_replication_role` 设为 `replica` 时可以不走普通触发器。演练之外的超级用户改写，R0 已经规定不算产品通过。

### 1.3 字节、校验与发布指针

外部字节今天只有 Skill bundle 一条路径：

- `governance/src/storage.ts` 的 `putObject` 按最终键 `writeFileSync` 到 `STORAGE_DIR`。摘要在内存里计算，写完不回读。注释写明生产换成 MinIO/S3 时保持 `put` / `get`。
- `freezeSkillBundle`（`governance/src/skill-studio.ts`）先 `putObject`，再在冻结事务里 `INSERT skill_bundle`，`object_uri` 指向该文件。事务回滚删不掉文件。`verifySkillBundle` 会回读并重算，但它不是发布指针的门。

`asset_artifact` 的 Knowledge 与 Ontology 插入走 `inline_json`，`uri` 为空。v53 把 `inline_json` 限制在 1 MiB，并禁止把文档正文、chunk、图谱和索引二进制放进版本 JSON。Knowledge 的契约校验会按已存 NDJSON 重算摘要，这是库内字节，不是对象存储。

`POST /api/v1/package-releases`（`governance/src/v1.ts`）在插入时就写入 `artifact_id`。`build_artifact` 只存编译元数据和 `content_digest`，不存对象字节。状态从 `PENDING_APPROVAL` 起，后续是既有审批、灰度、激活用词。`release.CREATED` 至 `release.CONSUMABLE` 不替换这套词。缺 `artifactId` 会得到 `ARTIFACT_REQUIRED`。发布 id 缺省是 `rel.${Date.now()}`，不是版本集合上的幂等键。

生命周期事件有 `idempotency_key` 唯一约束。`asset-lifecycle.ts` 与 `asset-production.ts` 的冻结路径没有调用 `enqueueOutbox`。评估绑定会拒绝 `artifact_id` 或 `content_digest` 与 release 行不一致（`RELEASE_ARTIFACT_MISMATCH`、`RELEASE_DIGEST_MISMATCH`）。这是读时核对，不是暂存后门。

PDP 与 `package-release-auth.ts` 核销审批时比对摘要。它们不提供列级不可变，也不移动对象指针。

## 2. HD-3

§8 的问题是：内容列自 INSERT 后不可 `UPDATE`，用列级 `REVOKE`；还是冻结之后才禁止，并为此扩展迁移器、使用触发器。

R0 默认是前者。该默认已经写进被接受的 R0 设计包，但 HD-3 这一行还没有单独关闭。两条路都不能早于 `R2-00` 扫描。都不用静默 `RULE`，都不在生产手工建触发器。

### 2.1 对比

| 维度 | A. INSERT 后不可改，列级 REVOKE | B. 冻结后才禁止，扩展迁移器并使用触发器 |
|---|---|---|
| 安全强度 | 应用角色对所有版本行的内容列都不能 `UPDATE`，也不能 `DELETE` 版本行。已插入但尚未标成 `FROZEN` 的行同样不能改。表所有者与超级用户绕过列权限。以今天的单一 `DATABASE_URL` 执行，这条 `REVOKE` 不改变运行时 | 可以写成「旧状态已是 `FROZEN` 才拒绝」。Knowledge 与 Context 的摘要对齐发生在状态写成 `FROZEN` 之前，这条条件会放行。Tool 的 `onSend` 在行已提交、状态往往仍为空时补写 `compiled_digest`，条件触发器也会放行。触发器默认挡住表所有者。超级用户仍可用复制角色绕过。列权限表达不了按行状态的差别 |
| 迁移复杂度 | 新迁移只放 `GRANT` / `REVOKE`，现有分号切分器能执行。不改 v69，不改 `migrate-up.mjs`。生效前提是另有一个非所有者的应用角色：迁移角色继续拥有表，应用池改用该角色。角色口令不进迁移文件。还要按列授予投影更新，并授予其余业务写入所需的 `INSERT` / `SELECT` | 先改迁移器，使它不再把函数体从分号处切开，并补重放测试。然后才能入库触发器。这违反 v38 与 v53 为当前切分器写的限制，影响以后所有迁移文件。条件语义本身还要定义「冻结」看 `lifecycle_state` 还是旧 `status` |
| 对既有写路径的影响 | `R2-00` 之前启用，会打断上面三处内容列 `UPDATE`，三条冻结失败。投影列、`eval_status`、废弃字段、`asset_definition` 上的类型码不在收回名单里，生命周期与评估可以继续。产品源码没有版本 `DELETE`。测试清理若仍用应用角色，会开始失败 | 同样不能早于扫描。若条件是「已经 `FROZEN`」，今天的三处内容列 `UPDATE` 多半仍能成功，Tool 的提交后补写也还在，不可变没有收口。若触发器改成「行一旦存在就拒绝内容列变更」，效果接近 A，却仍然要先扩展迁移器，并且会挡住所有者执行的日后内容列回填 |
| 回滚 | 默认不把内容列加回可更新名单，也不恢复 `DELETE`。放宽是另一次 Human 决定。`REVOKE` 尚未执行时，`APP-WRITE` 可以退回旧的 `UPDATE` 对齐。误伤的投影向前修授予名单 | 默认不 `DROP` 触发器来放行内容改写。迁移器扩展一旦合并，回滚触发器不等于回滚切分器。未确认前不派 `DB-IMMUTABLE`，也就没有需要回滚的权限或触发器 |
| 测试策略 | 隔离库、非所有者应用角色：内容列 `UPDATE` 失败，版本 `DELETE` 失败，投影列 `UPDATE` 成功，三条冻结在扫描通过后的代码上成功，重算 Digest 与原 Digest 一致。只证明已冻结行不能改、刚插入的行仍能改，不算通过。超级用户在演练之外改内容，不算通过。测试清理改用非应用角色 | 还要证明迁移器能重放函数体。若采用条件语义，负向必须覆盖「已提交且未冻结的行仍能改内容」这一口子，不能把该口子写成已关闭。同一套冻结成功与 Digest 重算仍然要有 |
| 与 R2-00、R2-02 的关系 | `R2-00.APP-WRITE` 先把三处内容列写入收进 INSERT，扫描通过之后才派 `R2-02.DB-IMMUTABLE`。该单就是这份 `REVOKE` 迁移。`NEGATIVE-TEST` 与 `RECOVERY` 跟在后面。父任务 `R2-02` 在三张子单都验收前不是 DONE | `DB-IMMUTABLE` 改为等待迁移器扩展，不提前 `REVOKE`。`R2-00` 仍然要先做：否则条件若偏严，冻结失败；条件若偏松，扫描即使通过也留着提交后的补写。`R2-02` 之后的单继续等 `R2-02` |

### 2.2 建议

采用 A。

版本行在插入时就已经是不可变事实，草稿不在这些列上。R0 的列清单和「只证明已冻结行不能改，不算通过」都按这个语义写。列权限做不到冻结前后的差别，所以 B 必须扩展迁移器。当前切分器、v38 和 v53 都把函数体排除在外。

A 要同时引入非所有者应用角色，否则 `REVOKE` 对今天的 `mfg` 连接没有效力。角色拆分是 A 的生效条件，口令留在实验室配置，不进迁移、不进生产。投影列继续授予应用角色。`R2-00` 扫描通过之前不执行 `REVOKE`。

B 留到 Owner 拒绝角色拆分、并且坚持冻结后才禁止的时候。那种情况下先扩展迁移器，再写会抛错的触发器，不用静默 `RULE`，不在生产会话里手工创建。

## 3. REL-03

§8 的问题是：Artifact 暂存放在哪里，何时校验 Digest 与大小，发布指针如何移动。

已经确定、不要重开的部分：四段划分和 `release.*` 五态已由 `ACX-A-REL-01` 接受。外部字节不进 `R3-01` 的数据库事务。`package_release` 的审批、灰度、激活用词不改名。REFERENCE 不把外部原文复制进 BuildArtifact。v53 的 1 MiB `inline_json` 上限不在本决定里放宽。

### 3.1 对比

| 维度 | 对象存储暂存（`storage.ts` 的 `put` / `get`） | 数据库内暂存 | 文件系统暂存（直接 rename） |
|---|---|---|---|
| 与现状的关系 | 接口已经存在。今天的后端是本地目录，注释要求生产换成 MinIO/S3 时保持同一接口。Skill bundle 是当前唯一的外部字节写入 | Knowledge 与 Ontology 的有界 manifest 已经用 `inline_json` 和版本行同一事务提交。大对象被 v53 排除在 JSONB 之外 | `putObject` 已经是目录写入。再做一套临时目录加 `rename`，会绕过准备换到 S3 的接口。同一卷上的 `rename` 换到对象存储后不再是原子改名 |
| Digest 与大小的校验时机 | 写入暂存键之后、移动指针之前，用 `get` 回读字节，同时核对 Digest 和 `size`。内存里先算的摘要不能代替回读。`verifySkillBundle` 今天是事后检查，要变成指针移动的前置 | 可以在同一事务里插入字节再比较。有界 `inline_json` 继续这样即可。把 Skill 文件或将来的大对象放进表里，会越过 1 MiB 上限，也会把外部字节写进 Postgres 事务 | 回读时机可以和对象存储方案相同。校验通过后的 `rename` 只保证文件名变化，不保证数据库指针已经指向它 |
| 发布指针的原子性 | 指针是数据库列（例如 `skill_bundle.object_uri`，以及日后 `release.CONSUMABLE` 所引用的已校验 URI）。校验通过后，用一条数据库事务写入指针和一并可见的发布事实。对象读写留在事务外面。今天的 `package_release.artifact_id` 在 `INSERT` 时就绑定，状态仍是 `PENDING_APPROVAL`，不能把它当成 `release.CONSUMABLE` | 字节和指针可以一次提交。这正是路线图禁止对外部对象假装的原子性。数据库提交失败会连字节一起消失，和「暂存视为孤儿、指针不指向它」不是同一条失败路径 | 文件 `rename` 与指针 `UPDATE` 是两步。先改指针，崩溃后指针指向缺文件。先改名，事务回滚后最终键上留下孤儿文件，指针还没有。对象存储没有同等的目录 `rename` |
| 幂等键 | 暂存键和最终键按内容寻址。同一版本集合加同一 Digest 的重试看见同一批字节。数据库侧用覆盖该版本集合与 Digest 的幂等键：同键同载荷返回第一次的 Release，同键不同载荷冲突拒绝。`rel.${Date.now()}` 不是这把键。生命周期的 `idempotency_key` 只管事件，不管对象指针 | 唯一约束可以和指针行放在同一事务。重试仍需要业务幂等键，只靠主键时间戳会插入第二行 | 内容寻址的文件名可以减少第二份字节。发布行的第二份事实仍要靠数据库幂等键挡住 |
| 失败回滚 | 校验失败或数据库提交失败：不写可消费指针。暂存对象视为孤儿，可以删除。不把指针改到孤儿上。已经提交的可消费指针不在对象失败时回拨。已提交的 Outbox 行留给 `R3-01.DELIVER` 重试 | 事务回滚会去掉未提交的字节和指针。外部对象若已经写出，这条回滚覆盖不到它。为了「干净」而把大对象放进事务，和四段划分冲突 | 删除临时文件容易。已经 `rename` 到最终键、指针却没提交时，删除最终键可能删掉另一次合法重试需要的内容寻址对象。处理规则会和对象存储方案分叉 |
| 与 R3-01 的关系 | `R3-01.TXN` 提交投影、生命周期事件、业务审计、Outbox。对象 `put` / `get` 不进这个事务。指针列只有在回读校验已经通过时，才可以出现在「使 `release.CONSUMABLE` 可见」的那一次提交里。投递失败不新建 Release，也不改 Digest | 若把字节写进 `R3-01` 的事务，外部存储失败会和业务事实绑成一次回滚，或者反过来在回滚后仍留下库内大对象。路线图把这两段分开 | 文件 `rename` 同样不能放进 `R3-01` 的事务。它没有减少这一段边界，只增加一种本地专有步骤 |

### 3.2 建议

采用对象存储暂存，走现有 `storage.ts` 接口。

顺序固定为：

1. 把字节写到未被发布指针引用的暂存键。
2. 回读，同时核对 Digest 与大小。任一项不符就停。
3. 只有核对通过，才在一条数据库事务里移动发布指针，并写入应与该指针一起可见的发布事实。此时下游才可以读到 `release.CONSUMABLE`。
4. 对象的 `put` / `get` 不放进 `R3-01` 的事务。`onSend` 不补这支指针。
5. 校验失败或数据库提交失败时，没有可消费指针。暂存是孤儿，可以删除。不把指针指向它。
6. 幂等键覆盖同一版本集合与 Digest。同键同载荷返回第一次的 Release。同键不同载荷拒绝，不覆盖第一次。

已经在库内、并且不超过 1 MiB 的 `inline_json` manifest 继续和版本行同一事务提交。本决定不把它们搬出数据库，也不把 Skill 字节或以后的大对象搬进 `inline_json`。

`package_release` 现有状态机保持原词。`artifact_id` 在 `PENDING_APPROVAL` 时已经绑定，只说明既有包发布行指向一条 `build_artifact` 元数据。它不是 `release.CONSUMABLE`，也不能代替回读后的指针移动。

## 4. 风险

| 风险 | 建议如何挡住 | 若已发生，回滚做什么 |
|---|---|---|
| 先 `REVOKE`、后改三条仍在 `UPDATE` 的冻结路径 | `R2-00` 扫描通过之前不派 `R2-02.DB-IMMUTABLE` | `REVOKE` 尚未执行时，应用写入可以退回旧对齐。已冻结内容不改写 |
| 只对表所有者 `REVOKE`，运行时毫无变化 | A 的迁移以非所有者应用角色为对象，并在隔离库用该角色做负向。角色不存在则迁移失败，而不是静默成功 | 不把失败的 `REVOKE` 改成对 `mfg` 再执行一遍来制造「已经保护」的记录 |
| 授予名单漏了投影列，生命周期或评估被一起拒绝 | 负向测试要求投影 `UPDATE` 成功，三条冻结成功 | 向前补授予。不把内容列加回可更新名单 |
| HD-3 改成条件语义后，提交后的 Tool 补写仍能改 Digest | 未确认前不建触发器。若确认 B，负向必须包含这条提交后窗口，不能把它写成已关闭 | 不在生产手工建触发器，不用静默 `RULE` |
| 指针先于回读，或 `package_release.artifact_id` 被当成可消费指针 | 指针事务开始于回读成功之后。可消费只认 `release.CONSUMABLE` | 放弃暂存。不把指针指向孤儿。不 `DROP` 表。不改已提交 Digest |
| 外部写入被并进 `R3-01` 的事务 | `REL-03` 与 `R3-01.TXN` 分 PR。对象调用留在事务外 | 停止新的指针移动。已提交的 Outbox 行留到下一次投递 |
| 幂等只靠 `Date.now()` 或只靠事件键 | 发布事实使用版本集合加 Digest 的幂等键。同键不同载荷冲突 | 不删除第一次的有效 Release 来让重试插入第二行 |
| 为了让比较落地去改代码、跑生产迁移或切换 PEP | 本文件停止在建议。实现仍等 §8 的两处确认，并遵守 M2 计划的禁止项 | 没有产品变更需要回滚 |

安全收紧的回滚不恢复没有 Decision 的放行。那是 M1 的规则，本决定不放松它。

## 5. 待 Owner 确认

决定人与日期留空。Worker 不代签。建议栏不是已决定。

| # | 确认什么 | 建议 | 决定 | 决定人 | 日期 |
|---|---|---|---|---|---|
| 1 | HD-3 | A。内容列自 INSERT 后不可 `UPDATE`，对非所有者应用角色做列级 `REVOKE`，并收回该角色对 `asset_version` 的 `DELETE`。`R2-00` 扫描通过之前不执行。拒绝 A 时才走 B：先扩展迁移器，再用会报错的触发器实现冻结后才禁止 |  |  |  |
| 2 | REL-03 机制 | 对象存储暂存：`storage.ts` 写入暂存键，回读核对 Digest 与大小，再在一条数据库事务里移动发布指针。对象读写不进 `R3-01`。有界 `inline_json` 维持库内同事务。不采用数据库大对象暂存，也不采用绕过 `storage.ts` 的目录 `rename` |  |  |  |

两处都确认之前，`GAPA-R2-02.DB-IMMUTABLE` 不 `REVOKE`，`ACX-A-REL-03` 不开工。`ACX-A-REL-02` 继续等 `REL-03`。

## 6. 本文件不声称的事

- 不声称 HD-3 或 REL-03 已由 Owner 决定。
- 不声称 `R2-00` 扫描已通过，不声称 `R2-02` 或 `REL-03` 已实现。
- 不声称 M2 已通过，不声称生产准入。
- 不声称本文件的测试或 CI 已运行。
- 不改产品代码，不改迁移，不连生产。
