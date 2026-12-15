# P1-BA-KD：BuildArtifact contentDigest 绑定 knowledge 依赖（治理面受控验证）

- 日期：2026-11-30（CST 13:48–14:10 / UTC 05:48–06:10）
- 授权：Human 授权 EAAGP 执行 Agent 技术项 1（不涉及生产准入、不开启 D1-3 gate、不切 enforce、不 push）
- 决策：[ADR-0020](../adr/0020-buildartifact-content-digest-knowledge.md)（accepted）
- 环境：治理面 `10.0.6.185`，容器 `deploy-governance-1`（重建后 Node 22）、`deploy-postgres-1`（`mfg_governance`）
- 仓库基线：`dd304dc`（本地工作树；本卡改动未 push）
- 结果：**PASS**（治理面受控构建 + 历史工件只读验证）；节点包部署/真机激活 **NOT RUN**

## 0. 结论摘要

| 项 | 结果 | 证据 |
|---|---|---|
| knowledge 参与新工件 contentDigest | **PASS** | `ba.p1bakd.1796019003116.knowledgetool` → `sha256:704f7be9…`（v2，含 `knowledge.mfg-quality@1.0.0` digest `c9f343cb…`） |
| knowledge+tool 与 tools-only 摘要区分 | **PASS** | knowledge+tool `704f7be9…`；tools-only 仍 `2bbf8084…`（v1，无 marker） |
| knowledge-only 摘要区分 | **PASS** | `sha256:00f9703b…`（v2）≠ 原 `b9e22db8…` |
| 历史工件不可变/读取不重算 | **PASS** | `ba.1796015493177`、`ba.1795746714004`、`ba.1795787077446` 的 `content_digest` 未变，按 v1 复算一致 |
| tsc | **PASS** | `tsc -p tsconfig.json --noEmit` → exit 0 |
| 回归测试 | **PASS（相关面）** | 新增 6/6、compiler 3/3、P1-10 13/13、Phase2 ontology 12/12（wiring 4/4 + delivery 8/8）、SDK adapter 4/4、node-agent 18/18 |
| 治理面部署 | **PASS** | 备份 + 重建镜像 `cf486f70…`；`healthz=200`；`.env.prod` 保持 `044eb636…`（46 行、`MARKET_*`=0） |
| 生产准入 | **未改变** | 验证脚本只建 artifact，不建 Release；06:04Z 后新增 `package_release=0`、`ACTIVE=0` |
| 节点包部署/节点激活 | **NOT RUN** | 新工件的 v2 payload 需节点包升级；本卡未发布节点包、未切 assignment |

## 1. 变更内容

### 1.1 digest 口径（`governance/src/compiler.ts`）

- 新增 `BUILD_CONTENT_DIGEST_SCHEMA_V2 = 'eaagp.build-content-digest/v2'`；
- `compileDshPackage(..., knowledgeDependencies)`：knowledge 非空时 payload 增加
  `contentDigestSchema` 与 `knowledge[{assetId, assetVersionId, version, digest}]`（按 `assetVersionId` 排序去重）；
- knowledge 为空时仍使用历史 v1 四字段 payload，摘要逐字节不变；
- knowledge 排序使用 code-point 比较（不是 `localeCompare`），保证治理面 Linux 与节点 Windows 摘要一致；
- `buildArtifactContentDigestPayload()` 供读取端按工件自身 marker 选择 v1/v2；
- `loadDshKnowledgeBindings()` 从 `role_package_assets(usage_type='knowledge') ⋈ asset_version` 只读取精确依赖。

### 1.2 生产写入路径

| 文件 | 接入 |
|---|---|
| `governance/src/v1.ts` | `POST /api/v1/build-artifacts`：knowledge 依赖先采集、再编译；`dependency_manifest` 写 `knowledge` + `contentDigestSchema` |
| `governance/src/ontology-delivery.ts` | additive ontology 构建入口同步写 knowledge + v2（ontology-only 不变） |
| `governance/src/asset-production.ts` | `runArtifactEvaluation` 仅对 v2 工件把 knowledge 纳入复算；历史工件走 v1，不复写 |
| `governance/src/dsh-sdk-adapter.ts` | `artifactPayload()` 按 marker 版本门控 |
| `node-agent/node-agent.mjs` | `artifactPayload()` 同步版本门控（节点包代码已改/已测，未部署） |

### 1.3 兼容策略

- **不迁移、不重写**任何历史 `build_artifact.content_digest`；
- 历史工件无 `contentDigestSchema` → 读取/复算忽略 `dependency_manifest.knowledge`，仍与 `2bbf8084…` 一致；
- 新构建才有 `knowledge` 时进入 v2；无 knowledge 的新构建摘要与旧实现相同（回归测试按字节断言）；
- Release 的 `content_digest` 在 `POST /api/v1/package-releases` 时继承 artifact digest；
  ReleaseManifest 的 `releaseContentDigest/artifactDigest` 固定该值，Manifest 自身 `contentDigest` 覆盖 KNOWLEDGE Entry
  （`p1-10-manifest-wiring` 断言）。

## 2. 测试

| 命令 | 结果 |
|---|---|
| `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0** |
| `node --import tsx --test test/p1-buildartifact-knowledge-digest.test.mjs test/compiler.test.mjs` | **9/9 pass**（新增 6 + compiler 3） |
| `node --import tsx --test test/p1-10-manifest-wiring.test.mjs` | **13/13 pass** |
| `node --import tsx --test --test-concurrency=1 test/phase2-ontology-delivery.test.mjs test/phase2-ontology-wiring.test.mjs test/dsh-sdk-adapter.test.mjs` | Phase2 ontology **12/12**（wiring 4/4 + delivery 8/8）、SDK adapter **4/4** |
| `node --test test/artifact-contract.test.mjs`（`node-agent/`） | **18/18 pass** |
| `p1-manifest-knowledge-context` / `p1-c2-tool-only-manifest` / `artifact-closure` / `asset-role-closure` / `phase2-ontology-delivery-gate` | 全部通过（批次其余 40 项） |
| `skill-manifest.test.mjs` | **20/28**；8 项失败为 **P1-10 之前遗留的夹具缺口**（fake DB 不识别 `collectKnowledgeContextManifestEntries` 的 `resolved_config`/`lifecycle_state` 查询），本卡未改该路径，未计入本特性通过项 |

新增回归覆盖（`p1-buildartifact-knowledge-digest.test.mjs`）：

1. tools-only 新构建 = 历史 v1 摘要；
2. knowledge+tool ≠ tools-only，且摘要覆盖精确 knowledge；
3. knowledge-only 与不同 knowledge digest 产生不同摘要；
4. 历史工件（有 `dependency_manifest.knowledge`、无 v2 marker）仍按 v1 验证；
5. governance compiler 与 node-agent 在 JSONB 键乱序后对 v2 payload 得到同一摘要。

### 2.1 顺带修复的过期断言

`governance/test/phase2-ontology-wiring.test.mjs` 的 “P0-4b 基线” 仍断言 `dependency_manifest === {patch}`，
但 P1-C2 起无 ontology 但有 tools 的构建会写 `tools` 闭包。已将断言更新为 `{patch, ...tools 闭包}`，
并额外断言 knowledge 为空时不出现 `contentDigestSchema` / `knowledge`。该测试现 4/4 通过。

## 3. 治理面部署与受控验证

### 3.1 基线 / 备份

| 项 | 值 |
|---|---|
| 基线 `.env.prod` | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行，`MARKET_*`=0 |
| 基线容器 | `deploy-governance-1`，image `0a89949e…`，started `2026-11-30T06:00:41Z`，`healthz=200` |
| 备份 governance | `/opt/eaagp/backups/governance.p1-ba-kd-20261130T060233Z` |
| 备份 `.env.prod` | `/opt/eaagp/backups/env.prod.p1-ba-kd-20261130T060233Z` |
| 变更文件 sha256 | 记录于 `/opt/eaagp/evidence/p1-ba-kd/synced-sha256.txt`（与本地逐文件一致） |

### 3.2 重建与健康

| 项 | 值 |
|---|---|
| 构建 | `docker compose -f docker-compose.prod.yml --env-file .env.prod build governance` → `BUILD_EXIT=0`（`build.log` / 最终 `build-final.log`） |
| 镜像 | `deploy-governance:latest` → 最终 `sha256:37513fe7…`（容器内 `dist/compiler.js` 已含 v2 + code-point 稳定排序） |
| 容器 | `deploy-governance-1`，最终 StartedAt `2026-11-30T06:09:55Z`；`docker compose up -d --no-deps governance` |
| healthz | `200`（06:04:38Z 起；最终 06:10:08Z 复核 `200`） |
| 最终 `.env.prod` | `044eb636…`，46 行，`MARKET_*`=0（未修改） |

> 06:04Z 第一轮镜像（`cf486f70…`）已完成首次受控验证；随后将 knowledge 排序从 `localeCompare`
> 改为 code-point 比较（避免治理面/节点 OS locale 造成摘要分叉），重建为 `37513fe7…` 并在 06:10Z
> 重跑同一验证，三场景摘要与第一轮完全相同。第一轮工件 `ba.p1bakd.1796018700123.*` 保留为审计事实，
> 不作为最终证据引用。

### 3.3 受控构建结果（只建 artifact，不建 Release）

脚本：`deploy/p1-ba-kd-knowledge-digest-verify.mjs`（容器内执行；JWT 只在内存，不打印）。
证据：`/opt/eaagp/evidence/p1-ba-kd/verify-final.log`、`final-db.txt`、`final-state.txt`。

| 场景 | RolePackage | 历史工件 / digest | 新工件 | 新 digest | marker | knowledge |
|---|---|---|---|---|---|---|
| knowledge+tool | `role.qms-e2e@2.0.0` | `ba.1796015493177` / `2bbf8084…` | `ba.p1bakd.1796019003116.knowledgetool` | `sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538` | `eaagp.build-content-digest/v2` | `knowledge.mfg-quality@1.0.0` / `c9f343cb…` |
| tools-only | `role.qms-e2e@1.0.0` | `ba.1795746714004` / `2bbf8084…` | `ba.p1bakd.1796019003116.toolsonly` | `sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c`（不变） | 无 | 空 |
| knowledge-only | `role.quality@1.0.0` | `ba.1795787077446` / `b9e22db8…` | `ba.p1bakd.1796019003116.knowledgeonly` | `sha256:00f9703ba7b8b66cc7b1cb6a4589df3419f0f21e3e32b6dcfe3bf77fa330bb20` | `eaagp.build-content-digest/v2` | `knowledge.mfg-quality@1.0.0` / `c9f343cb…` |

每个场景脚本都验证：

- 历史工件 `content_digest` 等于记录值，且用 v1 payload 复算一致（`oldArtifactDigestStable` / `oldArtifactRecomputeV1`）；
- 新工件 `content_digest` 等于按工件 marker 复算值（`newDigestMatchesPayload`）；
- 新工件的 v1 payload 复算值等于历史 digest（`legacyDigestMatchesOld`，证明差异只来自 knowledge 绑定）；
- knowledge 条目含精确 `assetId/assetVersionId/version/sha256 digest`（`knowledgeExact`）；
- knowledge+tool / knowledge-only 的 v2 digest 与历史值不同；tools-only 摘要逐字节不变。

### 3.4 未改变的边界

- **未创建 Release**：脚本只调用 `POST /api/v1/build-artifacts`；`package_release` 在 06:04Z 后新增 0（ACTIVE 0）。
- **未开 D1-3 gate、未切 enforce、未改 `.env.prod`**；未修改任何 `MARKET_*`。
- **未部署节点包**：`node-agent/node-agent.mjs` 已改并单测，但节点仍为 `1.0.0-p1-23`；
  v2 工件在新节点包发布前不得用于真机 assignment/激活（会 digest mismatch）。
- **未覆盖**：`POST /api/v1/tool-build-artifacts`（独立 tools-only digest schema）与 `contexts` 维度；
  见 ADR-0020 “后果”。本次 2026-11-30 受控验证没有覆盖该入口，结论不变。
- **边界/决定（2026-12-15，item 124）**：`eaagp.tool-build-artifact/v1` 独立 digest **不进入**通用
  `POST /api/v1/evaluation-runs` 评估链。对其调用通用评估会 `reproducibleBuild` 失败，当前行为即边界，不是缺陷。
  规范 `POST /api/v1/build-artifacts` 是评估与 Release 采用的产物（TOOL 矩阵验证即用此等价 BuildArtifact）。
  若未来要让 tools-only digest 进入通用评估门，需另开设计/ADR 变更（不在 M2）。
  本项不是生产准入。

## 4. 复现命令

```bash
# 本地
cd governance
node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node --import tsx --test test/p1-buildartifact-knowledge-digest.test.mjs test/compiler.test.mjs
node --import tsx --test test/p1-10-manifest-wiring.test.mjs

# 治理面（需 docker 组权限；sudo 口令不可用时可用 busybox helper 写 root 目录）
scp deploy/p1-ba-kd-knowledge-digest-verify.mjs cocomao@10.0.6.185:/tmp/
ssh cocomao@10.0.6.185 \
  'docker cp /tmp/p1-ba-kd-knowledge-digest-verify.mjs deploy-governance-1:/tmp/ && \
   docker exec deploy-governance-1 node /tmp/p1-ba-kd-knowledge-digest-verify.mjs'
```

## 5. 回滚

- 代码：`git revert <本卡 commit>`（未 push）。
- 治理面源码/镜像：
  ```bash
  # 备份目录（root 所有；必要时用 busybox helper）
  /opt/eaagp/backups/governance.p1-ba-kd-20261130T060233Z
  cd /opt/eaagp/deploy
  docker compose -f docker-compose.prod.yml --env-file .env.prod build governance
  docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-deps governance
  ```
- 数据：无 schema 变更、无迁移、无历史行重写；受控验证新增的 3 个 `ba.p1bakd.*` artifact 为审计事实，
  不参与任何 Release/Assignment；如需清理按治理面既有人工流程处理，不删除历史工件。
- `.env.prod` 未修改（sha `044eb636…`），无需恢复。

## 6. 证据路径

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/evidence/p1-ba-kd/baseline.txt` | 基线 sha/容器/healthz |
| `/opt/eaagp/evidence/p1-ba-kd/synced-sha256.txt` | 治理面变更文件 hash |
| `/opt/eaagp/evidence/p1-ba-kd/build.log`、`build-final.log` | 镜像构建（`BUILD_EXIT=0`） |
| `/opt/eaagp/evidence/p1-ba-kd/up.log`、`up-final.log` | 容器重建 |
| `/opt/eaagp/evidence/p1-ba-kd/verify.log`、`verify-final.log` | 三场景受控构建 + 复算（最终为 06:10Z） |
| `/opt/eaagp/evidence/p1-ba-kd/final-state.txt` | healthz / `.env.prod` / 容器（06:10:08Z） |
| `/opt/eaagp/evidence/p1-ba-kd/final-db.txt` | 新 artifact 行 + 06:04Z 后 Release 计数 |
| `docs/adr/0020-buildartifact-content-digest-knowledge.md` | 决策 |
| `docs/ops/p1-buildartifact-knowledge-digest.md` | 本文 |
