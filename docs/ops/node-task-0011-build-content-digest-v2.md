# 节点任务卡 0011：node-agent 兼容 BuildArtifact contentDigest v2（升级到 1.0.0-p1-24）

- `taskId`：`node-task-0011-build-content-digest-v2`
- 适用：测试节点 `node.win.1`（Windows，`C:\eaagp`，**管理员 PowerShell**）
- 目标：升级节点包到 **1.0.0-p1-24**，使节点能校验/激活治理面新构建的
  `eaagp.build-content-digest/v2` 工件（`contentDigest` 已绑定 knowledge 精确依赖）。
- 前置：卡 0010（包 1.0.0-p1-23，Manifest KNOWLEDGE Entry）已执行 `SUCCESS`；
  卡 0008 的 Machine 级 `RESIDENT_CONFIG` 遗留项按现场状态处理（不阻塞本卡）。
- 相关：ADR-0020、[`p1-buildartifact-knowledge-digest.md`](p1-buildartifact-knowledge-digest.md)。

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变本卡 2026-11-30 历史包/记录）**：唯一规范任务为 **`MfgDshNodeAgentSystem`**（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；遗留 `MfgDshNodeAgentResident` 由 Owner 2A-2 独立节点维护窗口备份 XML 后禁用（不删除），**不新增 Logon 触发**；启停请用规范任务并显式过滤 Disabled 遗留任务（避免 MATCH_COUNT=2）；PR #183 `install-resident-task.cmd`（tombstone）与 `install-system-task.cmd`（按导出 XML、需 `/INSTALL`，RECONSTRUCTED/PENDING A/C REVIEW）均未执行。本卡历史包 `1.0.0-p1-24`/`9ba1b281…` 保留历史；item 117 阶段 1 新 C1 LF 身份见 PR #177 §2.3；S0-4 配置收敛在Owner 2A-2 独立节点维护窗口，升级窗口维持零配置变更；阶段 1 零节点/零生产写入、全部 NOT RUN。
>
> **2026-12-26 最终值补充（WO 关闭修复；B 同步）**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（CI 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；13 文件/9 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；受控脚本最终哈希/交付/ACL/隔离演练见 PR #177 §2.3/§2.5.1；**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**。

## 0. 背景与故障语义（先读，避免误判为治理面回归）

- 治理面从 2ff2b67 起，**新构建**且 knowledge 非空的 BuildArtifact 在 `dependency_manifest` 写
  `contentDigestSchema: "eaagp.build-content-digest/v2"` 与 `knowledge[{assetId, assetVersionId, version, digest}]`，
  `content_digest` 覆盖这四个 knowledge 字段（按 `assetVersionId` code-point 排序去重）。
- 节点在 `deploy()` 中按工件**自身**的 payload 复算摘要并与 `content_digest` 比对（不一致即
  `digest mismatch: …`，fail-closed，不激活）。p1-23 的 `artifactPayload()` 只算 v1 四字段
  （`patch/profileBundleRefs/compilerVersion/runtimeVersion`），因此对 v2 工件会算出与治理面不同的摘要，
  **升级前无法激活任何 v2 工件**。
- p1-24 的改动就是**按 marker 版本门控**：仅当工件声明 `eaagp.build-content-digest/v2` 且 knowledge 非空时，
  节点 payload 追加同样的 `contentDigestSchema` + `knowledge`；历史工件（无 marker）payload 逐字节不变、
  读取不重算。治理面 `governance/src/dsh-sdk-adapter.ts` 与节点 `node-agent.mjs` 同口径。
- **不是** KNOWLEDGE Entry / 能力门 / MKT / Grant 问题；也**不**改任何配置、能力声明、PDP、RIT scope。
- 兼容矩阵（升级前后）：

| 工件类型 | p1-23 节点 | p1-24 节点 |
|---|---|---|
| v1（无 `contentDigestSchema`，含历史工件 `ba.1796015493177` 等） | 校验通过（不变） | 校验通过（payload 逐字节不变） |
| v2（knowledge 非空，如 `ba.p1bakd.1796019003116.knowledgetool` / `.knowledgeonly`） | **`digest mismatch`，拒绝激活** | 按 v2 复算通过，可激活 |
| tools-only / knowledge 为空的新构建（仍 v1） | 校验通过 | 校验通过（摘要与旧实现相同） |

## 1. 下载并校验（包由 Manager 构建/发布，已上传静态目录）

```powershell
$base = "https://eaagp.lcetron.com:4433/tools"
Invoke-WebRequest "$base/eaagp-node-pkg-1.0.0-p1-24.zip" -OutFile "$env:TEMP\eaagp-node-pkg-1.0.0-p1-24.zip" -UseBasicParsing
(Get-FileHash "$env:TEMP\eaagp-node-pkg-1.0.0-p1-24.zip" -Algorithm SHA256).Hash.ToLower()
# 期望 9ba1b281aee36389fab7b6031f272d0f4d35785bfdc0f4c1ce434d5b1ee2b38f（205653 B，72 files）
```

- 服务器路径：`/opt/eaagp/console/dist/tools/eaagp-node-pkg-1.0.0-p1-24.zip`（`0644`；同目录 `.sha256`/`.manifest.json`）。
- **sha256 不符**：停止并回传实际 sha；不得继续解包。
- 构建/校验记录（Manager，2026-11-30）：`node deploy/pkg/build-node-pkg.mjs --version 1.0.0-p1-24` →
  `deploy/dist/eaagp-node-pkg-1.0.0-p1-24.zip`；`node deploy/pkg/verify-node-pkg.mjs <zip>` **15/15 PASS**，
  secret scan 0 findings；`payloadDigest=sha256:984c4703ca2869f55b973fa4d8678f26170fdfae9ec073245ba00f06a7c8708d`。

## 2. 备份 + 停 resident（管理员）

```powershell
$stamp = Get-Date -Format yyyyMMdd-HHmmss
$backup = "C:\eaagp\backups\node-p1-24-$stamp"
New-Item -ItemType Directory -Path $backup -Force | Out-Null
Copy-Item "C:\eaagp\node-agent" $backup -Recurse -Force
Copy-Item "C:\eaagp\secrets\resident.env" "$backup\resident.env" -Force
"BACKUP=$backup"

cd C:\eaagp\node-agent
npm run resident:stop
Start-Sleep -Seconds 3
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*resident.mjs*' -or $_.CommandLine -like '*node-agent.mjs*' } | Select-Object ProcessId
# 期望无输出
```

- 若 resident 由计划任务托管（当前唯一规范任务 `MfgDshNodeAgentSystem`，见卡 0008 同步注记；遗留 `MfgDshNodeAgentResident` 已禁用、不得启动），先 `Stop-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'`（并记录遗留任务 Disabled），避免停掉后又被任务拉起导致文件占用。
- 本卡**不修改** `resident.env` / `config.env`；包不覆盖这两个文件。

## 3. 解包并复制 payload（保留 config/resident.env）

```powershell
$tmp = "$env:TEMP\p1-24-pkg"
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive "$env:TEMP\eaagp-node-pkg-1.0.0-p1-24.zip" -DestinationPath $tmp -Force
if (Test-Path "$tmp\payload") { $payload = "$tmp\payload" } else { $payload = $tmp }

Copy-Item "$payload\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force -Exclude "config.env","resident.env"
if (Test-Path "$payload\bundles") { Copy-Item "$payload\bundles\*" "C:\eaagp\bundles\" -Recurse -Force }

(Get-Content "C:\eaagp\node-agent\package.json" -Raw | ConvertFrom-Json).version
# 期望 1.0.0-p1-24
Select-String -Path "C:\eaagp\node-agent\node-agent.mjs" -Pattern "eaagp.build-content-digest/v2"
# 期望命中 3 行（常量定义 + 2 处门控），行号约 863 / 888 / 891
```

- 包内保留了 p1-23 的 KNOWLEDGE/CONTEXT REFERENCE 通道（`session-protocol.mjs`/`session-loader.mjs`），
  本卡不改变 Manifest 行为。

## 4. 本地自检（不建会话、不写文件）

```powershell
cd C:\eaagp\node-agent
node --check node-agent.mjs

# v2 摘要门控：同一 knowledge 依赖下 v2 payload 含 contentDigestSchema+knowledge，无 marker 则不含
node -e "import('file:///C:/eaagp/node-agent/node-agent.mjs').then(m=>{const k={assetId:'knowledge.mfg-quality',assetVersionId:'knowledge.mfg-quality@1.0.0',version:'1.0.0',digest:'sha256:'+'c'.repeat(64)};const base={patch:[],profile_bundle_refs:[],compiler_version:'cv',runtime_version:'rv'};const v2=m.artifactPayload({...base,dependency_manifest:{patch:[],contentDigestSchema:'eaagp.build-content-digest/v2',knowledge:[k]}});const v1=m.artifactPayload({...base,dependency_manifest:{patch:[],knowledge:[k]}});if(v2.contentDigestSchema!=='eaagp.build-content-digest/v2'||!Array.isArray(v2.knowledge)||v2.knowledge.length!==1){console.error('V2_GATE_FAIL');process.exit(1);}if(Object.hasOwn(v1,'knowledge')||Object.hasOwn(v1,'contentDigestSchema')){console.error('LEGACY_SHAPE_CHANGED');process.exit(1);}console.log('V2_GATE_OK',m.digestOf(v2).slice(0,24),m.digestOf(v1).slice(0,24));})"
# 期望 V2_GATE_OK sha256:… sha256:…
```

> 自检只证明包内代码按 marker 门控（与治理面同口径），**不替代** v2 工件的真机激活（见第 5 步）。

## 5. 启动并验证（节点侧）

```powershell
cd C:\eaagp\node-agent
$env:RESIDENT_CONFIG = 'C:\eaagp\secrets\resident.env'
npm run resident
Start-Sleep -Seconds 30
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 80
```

若 resident 由计划任务托管，改回 `Start-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'` 启动（遗留 `MfgDshNodeAgentResident` 保持 Disabled，不得启动），不重复拉进程。

期望：
- 启动正常、心跳持续（无 401 / `RUNTIME_LEGACY_JWT_FORBIDDEN` / `RUNTIME_AUDIT_UNAVAILABLE`）；
  RIT 正常（日志含 `source=rit`，**无 token 明文**）；
- **不得**出现 `digest mismatch`、`release/artifact digest mismatch`、`MF_*` 校验失败；
- 现有 v1 assignment 行为不变（未切换 Release 时不应发生重新激活/回滚）；
- 节点日志/心跳保持 `["knowledge.reference.v1","ontology.artifact.v1"]`，attestation 持续续期。

v2 工件激活验证（需要 Manager/治理面把**新的 v2 Release** 绑到本节点，或 Human 授权的受控窗口）：
- 期望节点 `deploy()` 复算的 `contentDigest` 与 Release/Artifact 的 `content_digest` 一致并激活；
- 若仍报 `digest mismatch: sha256:704f… vs sha256:2bbf…`，说明仍是 p1-23 代码（检查第 3 步版本与 marker），
  不要再重试激活。

## 6. 治理面验证（Manager / 服务器侧，只读）

```bash
# 心跳：升级后 last_seen 应持续更新；能力声明不变
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -A -F ' | ' -c \
  "SELECT id, capabilities, last_seen FROM node WHERE id='node.win.1';"

# 资源 attestation
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -A -F ' | ' -c \
  "SELECT resource_id, attestation_state, attestation_expires_at FROM flt_dsh_resource
    WHERE resource_id='dshres.tenant-a.node.win.1.dsh.win.1';"
```

## 7. 回传报告

```powershell
$r = @{ reportId=[guid]::NewGuid().ToString(); taskId='node-task-0011-build-content-digest-v2'; status='SUCCESS';
  startedAt=(Get-Date).ToUniversalTime().ToString('o'); finishedAt=(Get-Date).ToUniversalTime().ToString('o');
  steps=@(
    @{name='download-verify';status='SUCCESS';detail='p1-24 sha256 9ba1b281...'},
    @{name='backup';status='SUCCESS';detail=$backup},
    @{name='stop-resident';status='SUCCESS';detail='stopped'},
    @{name='copy-payload';status='SUCCESS';detail='1.0.0-p1-24'},
    @{name='v2-gate-check';status='SUCCESS';detail='V2_GATE_OK; marker eaagp.build-content-digest/v2'},
    @{name='start-verify';status='SUCCESS';detail='resident started, heartbeat ok, no digest mismatch'}
  );
  summary='node-agent verifies BuildArtifact contentDigest v2 (knowledge-bound) while legacy v1 payload is unchanged; package 1.0.0-p1-24';
  evidence=@{ backupDir=$backup; version='1.0.0-p1-24'; zipSha256='9ba1b281aee36389fab7b6031f272d0f4d35785bfdc0f4c1ce434d5b1ee2b38f';
              v2GateCheck='V2_GATE_OK'; logTail='<see report note>' } } | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0011-build-content-digest-v2/report" `
  -Headers @{ 'x-node-task-token' = '<Manager 下发 token>' } -ContentType 'application/json' -Body $r
```

- token 由 Manager 经安全通道单独下发，**不写进卡片、不进日志**。

## 8. 回滚

```powershell
cd C:\eaagp\node-agent
npm run resident:stop
Copy-Item "$backup\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force
Copy-Item "$backup\resident.env" "C:\eaagp\secrets\resident.env" -Force
npm run resident
```

- 回滚后节点回到 p1-23：v1 工件正常；**v2 工件会 `digest mismatch` 拒绝激活**（已知的旧行为，不是新故障）。
- 不影响 KNOWLEDGE Entry（p1-23 已支持）、ONTOLOGY、RIT、QMS/ERP MCP、能力声明、attestation。
- 失败最多重试 2 次；持续失败回传日志 tail + 治理面查询结果后停止，不删备份、不改 secrets。

## 9. 权限与红线

- **管理员权限**：`C:\eaagp`（程序目录/计划任务）写入、`npm run resident:stop` 停 SYSTEM/计划任务托管的
  resident、查看 `C:\eaagp\runtime\*.log` 均需**提升的 PowerShell**。
- 不打印/回传 token、私钥、证书内容；不上传 `C:\eaagp\secrets` 内容。
- 不删除备份；不改 `resident.env`（本卡无配置项变更）；不发布未经 sha 校验的包。
- 不在本卡内创建/绕过 Grant、PDP policy、RIT scope，不修改治理面数据。

## 附录 A：代码改动（1.0.0-p1-23 → 1.0.0-p1-24）

| 文件 | 改动 |
|---|---|
| `node-agent/node-agent.mjs` | `artifactPayload()` 新增 v2 marker 门控：仅当 `dependency_manifest.contentDigestSchema === 'eaagp.build-content-digest/v2'` 且 knowledge 非空时追加 `contentDigestSchema` + `knowledge[{assetId, assetVersionId, version, digest}]`（按 `assetVersionId` code-point 排序去重）；历史 payload 四字段逐字节不变（2ff2b67） |
| `node-agent/test/artifact-contract.test.mjs` | 新增 1 项 v2 门控回归：v2 形状、legacy 不含 `knowledge`/`contentDigestSchema`（2ff2b67） |
| `node-agent/package.json` | `version`：`1.0.0-p1-23` → `1.0.0-p1-24` |
| `node-agent/README.md` | 测试计数 295 → 296；补充 v2 门控与历史工件兼容说明 |

- 运行路径边界未变：MANIFEST 验签、Ready 11 步、ONTOLOGY/SKILL/TOOL/CONNECTOR 装载、KNOWLEDGE/CONTEXT 登记全部沿用原逻辑。
- 验证证据（Manager 侧，2026-11-30）：`node --test 'test/*.test.mjs'` **296/296 pass**；
  `verify-node-pkg` **15/15 PASS**；治理面同 fixture 摘要一致（见 `post-p1-execution-evidence.md` §15）。
- 上游证据：`p1-buildartifact-knowledge-digest.md`（治理面 v2 构建/历史工件只读验证 PASS；节点包部署/激活当时 **NOT RUN**）。

## 附录 B：完成后（Manager 执行）

- 节点报告 0011 归档到 `/opt/eaagp/evidence/node-tasks/node-task-0011-build-content-digest-v2/`。
- 在受控窗口把含 v2 工件的 Release 绑到节点，验证 `deploy()` 摘要一致、激活成功；记录 artifactId/digest。
- 回滚入口：本卡第 8 步；节点包历史：`p1-23 134be5d3…`、`p1-22 60f3b923…`、`p1-21 0537316a…`。
- 生产准入/正式启用 v2 构建策略不在本卡范围。
