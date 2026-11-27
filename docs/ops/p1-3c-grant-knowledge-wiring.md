# P1-3c：Grant 第五维 `knowledge` 能力接线 —— 实施与生产复验记录

- 日期：2026-11-27（UTC 15:39–15:47 部署 / 复验）
- 授权：Human 已授权 **B2**（"Grant 第五维 knowledge 能力接线"）；本文记录执行结果。
- 关联：
  - 契约说明：[`../contracts/phase2-p1-grant-knowledge-wiring.md`](../contracts/phase2-p1-grant-knowledge-wiring.md)
  - 上游契约：[`../contracts/phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md) §2.2、[`../contracts/phase2-p1-mkt-sec-run.md`](../contracts/phase2-p1-mkt-sec-run.md) §2.4
  - 偏差来源：[`post-p1-execution-evidence.md`](./post-p1-execution-evidence.md) §8.4.3 / §8.5 B2
- 结论：**B2 已修复并在生产验证**；`knowledge` 能力在 Grant 创建 → SEC 审批 → 激活 → DELIV 快照 → SessionManifest 全链保留，
  `capabilityDigest` 覆盖第五维。Session 仍被 **B1（节点未上报 `knowledge.reference.v1`）** 409 拦截，未绕过。

## 1. 代码变更（本地提交，未 push）

| 项 | 值 |
|---|---|
| commit | `f0eab52` `feat(p1-3c): Grant 第五维 knowledge 能力接线（MKT canonical/resolve/create/snapshot）` |
| 分支 | `feat/eaagp001-ontology-skill`（仅本地提交，`git push` NOT RUN） |
| 改动 | `governance/src/market/grant.ts`、`market/application.ts`、`delivery/grant-knowledge.ts`、`delivery/session-store.ts`、`test/market-grant.test.mjs`、`docs/contracts/phase2-p1-grant-knowledge-wiring.md` |
| tsc | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` → **0 错** |
| 回归 | `market-grant` 15/15、`p1-mkt-application` 11/11、`p1-manifest-knowledge-context` 18/18、`p1-10-manifest-wiring` 13/13、`deliv-session-e2` 10/10、`p1-runtime-resolve` 18/18、`session-observability` 27/27（全部通过） |

新增回归断言（`test/market-grant.test.mjs`）：

1. `revision capabilityManifest` 中的 `knowledge` 精确版本被保留（含 `contentDigest`）、集合去重、版本不符/缺版本 fail-closed；
2. `capabilityDigest` 覆盖第五维，且**不申请 knowledge 时与 P0 四维 digest 逐字节相同**（MF-14）；
3. DB 存储行可由 `grantCapabilityDigest` 复算；
4. 审批 payload 含 `knowledge` 且 `approvalPayloadHash` 一致；
5. 激活后 `grantSnapshotForSession` 输出 `knowledge`；`buildSessionManifest` 消费成功（无 `SM_KNOWLEDGE_NOT_GRANTED`）；
   反面对照：去掉 knowledge → `409 SM_KNOWLEDGE_NOT_GRANTED`（授权门仍生效）。

## 2. 部署（治理面 `10.0.6.185`）

| 项 | 值 |
|---|---|
| 制品 | `git archive --format=tar.gz HEAD:governance` → `sha256:7e2fdff424d6fd96a2f944ba62142212892402233c293c11f4afa3bafc7bb937` |
| console dist | 由服务器现有 `/opt/eaagp/console/dist` 原样重新打包（本次未改 console），`sha256:5e05e0f1503359568235a44b01a08faac6736ab9ec252b46d176ec2a7d03626d` |
| 部署脚本 | `/tmp/deploy-p1.sh`（与仓库 `deploy/deploy-p1.sh` 同 sha256 `a7a3d42c…b260feb8`） |
| 备份 | `/opt/eaagp/backups/p1-20261127-233956`（governance + console dist + `.env.prod` + compose，334 MB） |
| 容器 | `deploy-governance-1` `Status=running RestartCount=0 Started=2026-11-27T15:40:36Z` |
| healthz | `200`（`https://eaagp.lcetron.com:4433/healthz`） |
| 迁移 | v54–v63 已应用（14 行），本次无新迁移 |
| 接口回归 | `adapter-status=200` / `console_index=200` / `asset_types=200` |
| 代码核对 | 容器内 `/app/dist/market/grant.js` 含 `canonicalKnowledgeCapabilities`（3 处）、`/app/dist/delivery/grant-knowledge.js` 已为新兼容层；dist mtime `15:40` |

## 3. 受控写入窗口（创建 Grant 必需）

| 阶段 | 值 |
|---|---|
| 关窗基线（部署后） | `.env.prod` sha `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行，`MARKET_*`=0 |
| 窗口内备份 | `/opt/eaagp/backups/env.prod.p1-3c-20261127-234123`（同基线 sha） |
| 开窗 | 追加 `MARKET_LISTING_ENABLED=true`（第 47 行）、`MARKET_GRANT_ENABLED=true`（第 48 行）→ sha `d70f5644ee39cfa9e036120fa0923556da25febf6aa7830593946b25f2507548`，48 行；`docker compose … up -d --no-deps governance`；`healthz=200`；容器内两开关 `true` |
| 关窗 | 恢复备份 → sha `044eb636…`、46 行、`MARKET_*`=0；重建；`healthz=200`；容器内两开关 `UNSET` |
| 关窗回归 | `POST /api/v1/market/listings` → `403 FEATURE_DISABLED`（`market.listing.enabled is off`）；读接口 `200` |

临时审批分离（**未新增用户**，使用既有真实账号，仅测试租户夹具）：

| 动作 | 主体 | 角色依据 |
|---|---|---|
| Listing 创建/提交/发布 | `00002018` | `admin` |
| Listing 审核 APPROVE | `00001509` | `mkt-listing-reviewer`（≠ 提交人，SoD 成立） |
| Grant 创建/提交 | `00001509` | `admin`（≠ 审批人，SoD 成立） |
| Grant 审批 / 激活 / Session | `00002018` | `mkt-grant-approver` + `admin` + DSHResource owner |

## 4. 生产复验（窗口内，TEST FIXTURE）

脚本：`deploy/p1-3c-grant-knowledge-session.mjs`（容器内执行；创建夹具 → SEC 审批 → 发布 → Grant 五维 → Session）。

### 4.1 Listing（`capabilityManifest` 含 knowledge 精确版本）

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/market/listings` | `201` | `lst_66f684960e8d4d61` / `lrev_001` / digest `sha256:05e43dfcb3a873360f67041ff95acacc94a9ce752423def4f38cd9c0ac365266`；`capabilityManifest.knowledge=[{knowledgeId:"knowledge.mfg-quality",version:"1.0.0",contentDigest:"sha256:c9f343cb…39b61"}]` |
| `…/revisions/lrev_001/submit` | `202` | 审批 `apr.mwz5icqn.fce23055023d400f`，payloadHash `sha256:6d3f196d…82e5b52` |
| `/api/v1/approvals/{id}/decision-nonce` + `…/decide`（`00001509`） | `200` | `APPROVED` / `ACTIVATION_PENDING` |
| `…/listings/{id}/publish` | `200` | `PUBLISHED`（`lrev_002`，digest 不变）；revision 清单仍含 knowledge |

### 4.2 Grant（含 `knowledge` 请求）—— B2 修复的直接证据

| 步骤 | HTTP | 结果 |
|---|---|---|
| `POST /api/v1/market/agent-grants`（`allowedCapabilities.knowledge=["knowledge.mfg-quality@1.0.0"]`） | `201` | `agr.mwz5ictv2d8f7deb2883` / `DRAFT`；**返回的 `allowedCapabilities` 含第五维**：`[{knowledgeId:"knowledge.mfg-quality",version:"1.0.0",contentDigest:"sha256:c9f343cb…39b61"}]`；`capabilityDigest=sha256:caa7f543cd3dab8aadb28e13a07c9d0ef56d30b5ecbb9b56fe696a072869cbca` |
| `…/agent-grants/{id}/submit` | `202` | 审批 `apr.mwz5icum.c04360c85eb747b0`，`payloadHash=sha256:e675318b…db5a48` |
| `/api/v1/approvals/{id}/decision-nonce` + `…/decide`（`00002018`） | `200` | `APPROVED` / `ACTIVATION_PENDING` |
| `…/agent-grants/{id}/activate` | `200` | `ACTIVE`，`releaseId=rel.1795787077495`，`allowedCapabilities.knowledge` 保留，digest 同上 |

DB / dist 代码复算：

| 事实 | 值 |
|---|---|
| `market_grant.allowed_capabilities` | `{"tools":[],"skills":[],"contexts":[],"knowledge":[{"version":"1.0.0","knowledgeId":"knowledge.mfg-quality","contentDigest":"sha256:c9f343cb…39b61"}],"dataScopes":[]}` |
| `capability_digest` | `sha256:caa7f543cd3dab8aadb28e13a07c9d0ef56d30b5ecbb9b56fe696a072869cbca` |
| 部署的 `dist/market/grant.js` 复算 | `sha256:caa7f543…869cbca` → **`digestMatches=true`** |
| 审批 payload | 含同一 `knowledge` 数组与同一 `capabilityDigest`（第五维进入审批哈希） |
| `grantSnapshotForSession`（DELIV 上游投影） | `allowedCapabilities.knowledge=["knowledge.mfg-quality@1.0.0"]`，`hasKnowledgeKey=true` |

对比修复前（`post-p1-execution-evidence.md` §8.4.3）：修复前 `allowedCapabilities` 只有四维、digest 为四维口径
`sha256:f89027e3…`，请求的 knowledge 被静默丢弃；修复后同口径请求保留第五维。

### 4.3 Session（真实 `POST /api/v1/market/sessions`）—— 仍被 B1 拦截，未绕过

```text
POST /api/v1/market/sessions
{"tenantId":"tenant-a","orgPositionId":"pos.e37.quality","grantId":"agr.mwz5ictv2d8f7deb2883",
 "purpose":"…P1-3c B2…","resourceId":"dshres.tenant-a.node.win.1.dsh.win.1"}
→ HTTP 409
{"error":{"code":"SM_REQUIRED_ENTRY_UNAVAILABLE",
          "message":"required KNOWLEDGE entry knowledge.mfg-quality cannot be delivered: node capability gate is OFF",
          "details":{"entryRef":"knowledge.mfg-quality","entryType":"KNOWLEDGE",
                     "assetVersionId":"knowledge.mfg-quality@1.0.0","requiredCapability":"knowledge.reference.v1"}}}
```

- **不再是 B2 的 `SM_KNOWLEDGE_NOT_GRANTED`**：停在**节点能力门**（节点未上报 `knowledge.reference.v1`），与 A3 同期
  `SM_REQUIRED_ENTRY_UNAVAILABLE` 一致。
  注意：`buildSessionManifest` 的节点能力门**先于** Grant-knowledge 授权门执行，因此单看该 409 不能证明授权门通过——
  授权门通过的证据是 §4.2（`allowed_capabilities.knowledge` 落库 + digest 复算一致 + 快照含 knowledge）与 §4.4 的隔离诊断。
- **B1 未解除**：`node.win.1.capabilities=["ontology.artifact.v1"]`、`node-ui-verify-01=[]`，无节点上报 `knowledge.reference.v1`。
  本次**未**升级节点包、未伪造心跳、未设置任何 env 开关、未改 `allowed_capabilities`。
- 无半成品会话：`market_session WHERE grant_id IN (两次夹具) = 0`。

### 4.4 只读诊断：隔离 B1 与 B2（SIMULATED，明确标注）

为证明「Grant 授权门通过、只差节点能力」，用**真实 DB 快照 + 真实 ReleaseManifest** 调用部署包的
`buildSessionManifest`，仅把 `nodeCapabilities` 显式注入为 `["knowledge.reference.v1"]`：

| 诊断 | 结果 |
|---|---|
| `releaseManifest` | `rmf.1795787077612.365ee313`（ACTIVE，`releaseContentDigest=sha256:b9e22db8…5904`） |
| `7.diagnostic.granted` | `ok=true`；`capabilities.knowledge=["knowledge.mfg-quality@1.0.0"]`；`manifest.authorization.allowedCapabilities.knowledge` 同值；`entryTypes=["ROLE","KNOWLEDGE","POLICY","RUNTIME"]`；无 `SM_KNOWLEDGE_NOT_GRANTED` limitation |
| `7.diagnostic.control`（同 Grant 去掉 knowledge） | `ok=false` / `code=SM_KNOWLEDGE_NOT_GRANTED` / `status=409` |

> 边界：该诊断**不创建会话**、不写任何表、不改节点能力/环境变量；`nodeCapabilities` 是进程内入参（SIMULATED），
> 不作为生产节点能力结论，也不替代 B1 的节点卡。

## 5. 清理与最终状态

| 动作 | HTTP | 结果 |
|---|---|---|
| `POST …/listings/{id}/unlist`（`reason=TEST_FIXTURE_P1_3C_CLEANUP`） | `200` | 两件夹具均 `UNLISTED` |
| `POST …/agent-grants/{id}/revoke`（同 reason） | `200` | 两件夹具均 `REVOKED`，`revocation_epoch=1` |
| 保留 | — | 2 条审批（`apr.mwz5icqn…`/`apr.mwz5icum…`，`APPROVED`/`ACTIVATION_PENDING`）、authz_log 审计（`mkt.listing.publish`、`mkt.grant.request` ×2、`mkt.grant.manage`）、Grant 行（含 knowledge 事实） |
| 残留会话 | — | `0` |
| 节点能力 | — | 未变（B1 保持） |

> 说明：第一次运行使用了错误的 `source.releaseContentDigest`（取了 ReleaseManifest 的 `content_digest` 而非 body 内
> `releaseContentDigest`），Session 在 `GRANT_VERSION_MISMATCH` 处提前失败；**该失败与 knowledge 无关**，已修正夹具后重跑
> （§4 为修正后的有效运行），第一次夹具 `lst_8bf510a41e064078` / `agr.mwz5hrwo2614e3c9456f` 同样已 unlist/revoke。

## 6. 证据路径（治理面 `10.0.6.185`）

| 路径 | 内容 |
|---|---|
| `/opt/eaagp/backups/p1-20261127-233956` | 部署前 governance + console dist + `.env.prod` + compose |
| `/opt/eaagp/backups/env.prod.p1-3c-20261127-234123` | 开窗前 `.env.prod` 基线（sha `044eb636…`） |
| `/opt/eaagp/evidence/p1-3c/deploy-output.log` | 部署全量输出（备份路径、容器状态、healthz、迁移、接口回归） |
| `/opt/eaagp/evidence/p1-3c/grant-knowledge-session.log` | 有效运行（§4）全量 JSON：Listing → Grant → DB/digest → Session 409 → 诊断/对照 → 审计 |
| `/opt/eaagp/evidence/p1-3c/final-evidence.log` | 最终状态：archive sha、`.env.prod` 恢复 sha/行数、容器/healthz、dist 标记、夹具终态、B1 节点能力 |

仓库：

| 路径 | 内容 |
|---|---|
| `deploy/p1-3c-grant-knowledge-session.mjs` | 复验脚本（含 `CLEANUP=1` 清理模式） |
| `deploy/deploy-p1.sh` / `deploy/rollback-p1.sh` | 部署/回滚（本次未回滚） |
| `docs/contracts/phase2-p1-grant-knowledge-wiring.md` | 接线契约（维度/一致性/兼容/回滚） |

## 7. 复现命令（脱敏，`PW` = sudo 口令）

```bash
# 部署
git archive --format=tar.gz -o /tmp/p1-governance.tar.gz HEAD:governance
scp /tmp/p1-governance.tar.gz cocomao@10.0.6.185:/tmp/
# 服务器：用现有 console dist 重新打包（本次未改 console）
sudo tar -czf /tmp/p1-console-dist.tar.gz -C /opt/eaagp/console dist
EAAGP_SUDO_PW=… bash /tmp/deploy-p1.sh

# 复验（窗口内）
sudo docker cp /tmp/p1-3c-grant-knowledge-session.mjs deploy-governance-1:/tmp/
sudo docker exec deploy-governance-1 node /tmp/p1-3c-grant-knowledge-session.mjs
sudo docker exec -e CLEANUP=1 -e LISTING_ID=… -e GRANT_ID=… deploy-governance-1 \
  node /tmp/p1-3c-grant-knowledge-session.mjs
```

## 8. NOT RUN / 未覆盖（明确保留）

- **B1 节点能力**：节点包升级 / `knowledge.reference.v1` 上报 / 重新 attestation —— **NOT RUN**（需节点卡；本次未伪造）。
- 真实 Session 端到端（含 Runtime Resolve `knowledge.retrieve`、D1 四项）—— **NOT RUN**（无 Session）。
- 真实四眼审批：使用既有平台账号（`00002018` / `00001509`）+ 测试租户夹具，不等同生产准入评审，**不作为生产验收结论**。
- 浏览器 UI 验证、Application/Subscription 路径的 knowledge 复验 —— **NOT RUN**。
- `git push` / PR —— **NOT RUN**（按授权仅本地提交）。
- 全量 `npm test`：本轮按受影响模块回归 + tsc（见 §1），全量套件 **NOT RUN**。

## 9. 回滚

- 代码：`git revert f0eab52` 或按上述备份恢复 `/opt/eaagp/governance` 后重建；生产可用 `bash /tmp/rollback-p1.sh 20261127-233956`。
- 数据：本次无 schema 变更。**回滚代码前必须先 revoke 所有含 `knowledge` 的未终态 Grant**（旧代码无法复算五维 digest，
  `assertCapabilityIntegrity` 会 `409 GRANT_APPROVAL_PAYLOAD_MISMATCH`）；本次夹具 Grant 均已 `REVOKED`。
- 环境：`.env.prod` 已恢复基线（sha `044eb636…`，46 行），窗口开关已移除。
