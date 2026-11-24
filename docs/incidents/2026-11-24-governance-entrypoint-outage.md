# 生产部署事故记录：governance 启动入口判定缺陷（2026-11-24）

- 时间：2026-11-24 15:49–15:57（Asia/Shanghai）
- 影响：治理面 API 全量不可用（`/healthz` 502，容器重启循环），约 **7 分钟**
- 严重级别：P1（生产中断，已恢复）
- 关联：P0-4b（commit `47feae7`）、热修 commit `0a3cee3`

## 1. 经过

1. 部署 P0 到生产：重新打包 `governance` 源码 → 服务器解包 → `deploy-c2b.sh` 重建镜像并启动
2. 镜像构建成功，容器启动后**反复重启**（`Restarting (0)`），`/healthz` = **502**
3. 容器日志只有 `[migrate] 完成 applied=2 skipped=58` 后循环，**没有任何 `governance listening`**

## 2. 根因

P0-4b 重构 `governance/src/index.ts` 时引入：

```ts
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  return pathToFileURL(entry).href === import.meta.url;
}
```

生产容器 CMD 是 `node scripts/migrate-and-start.mjs`，该脚本执行 `await runMigrations()` 后 `await import('../dist/index.js')`。此时：
- `process.argv[1]` = `/app/scripts/migrate-and-start.mjs`
- `import.meta.url` = `file:///app/dist/index.js`

两者永不相等 → 主进程（Pool / `app.listen` / outbox）**不启动** → Node 无活动句柄 → **exit 0** → 容器按 restart policy 循环重启。

## 3. 恢复过程（含两次弯路）

| 步骤 | 动作 | 结果 |
|---|---|---|
| 1 | 回滚到上一个镜像 `d7860924`（2026-11-23 C2 期） | ❌ 旧镜像 `migrate-up.mjs` 与当前 DB 不兼容：`Client has already been connected. You cannot reuse a client.` |
| 2 | 新镜像 + override `command: node dist/index.js`（直接启动，跳过 migrate） | ⚠️ 容器起来且 healthz=200，但 DB 报 `password authentication failed for user "mfg"` |
| 3 | 排查：误用了 **dev 版 `docker-compose.yml`**（DATABASE_URL 硬编码 `mfg:mfg`） | 发现生产实际使用 `docker-compose.prod.yml` |
| 4 | 用 **prod compose + override**（`node dist/index.js`）重建 | ✅ healthz=200、`governance listening on :3000`、DB 心跳正常（恢复服务） |
| 5 | 热修提交 `0a3cee3`（`isEntryPoint` 增加 `basename === 'migrate-and-start.mjs'` 兜底 + 5 个测试） | tsc=0、5/5 |
| 6 | 移除临时 override，`deploy-c2b.sh` 重建 + prod compose 正常启动 | ✅ CMD 恢复 `node scripts/migrate-and-start.mjs`、健康、无重启 |

### 3.1 历史子步骤证据说明（C4-2 补充，2026-11-24）

步骤 1–3 发生在应急窗口，**当时未保存日志/截图附件**；下表区分「可独立复核」与「仅依据当时终端输出」：

| 子步骤 | 现象（记录） | 证据附件 | 可复核性 |
|---|---|---|---|
| 1 旧镜像回滚失败 | `Client has already been connected. You cannot reuse a client.` | **无附件**；依据当时终端输出 | 镜像存在性可复核（`deploy-governance:9fc69cb6…`，ImageId 前缀 `d7860924`，2026-11-23 创建）；失败现象不可独立复现（需在生产 DB 上启动旧镜像，属写操作/QA 红线） |
| 2 override 直启（跳过 migrate） | healthz=200，但 DB `password authentication failed for user "mfg"` | **无附件**；依据当时终端输出 | 不可独立复核（临时 override 已移除） |
| 3 误用 dev compose | `docker-compose.yml` 硬编码 `mfg:mfg`，与 prod `.env.prod` 凭据不一致 | **无附件**；依据当时终端输出；仓库 dev compose 硬编码可佐证 | 部分可复核（`deploy/docker-compose.yml` 可见硬编码），但当时执行命令未留存 |

> 结论：步骤 1–3 的事实描述保留（来自当时终端输出），但证据链只能标注「无附件/不可独立复核」；可独立复核的是步骤 4–6（prod compose 启动、`0a3cee3` 热修、§4 恢复后验证表）。后续同类事故应留存：命令、完整输出、时间戳、操作人。

### 3.2 影响评估（C4-2 补充）

- **停机窗口**：15:49:52Z（v53/v54 迁移写入）→ 15:56:57Z（容器正常启动）→ 15:57 恢复验证结束，约 7 分钟；与 QA 独立取证的时间线一致。
- **写入完整性**：故障容器在迁移完成后即 `exit 0`，`app.listen`/outbox 从未启动 → 停机期间**没有经过治理面应用逻辑的业务写入**（迁移本身已提交，`applied=2`）；恢复后 `/healthz=200`、DB 心跳/会话详情正常。
- **在途会话/租约**：治理面不可用期间，节点心跳、Lease 续租、任务轮询均失败；节点侧有退避重试与本地宽限，不会因治理面 502 自行终止。**停机窗口的在途会话数/租约到期数未采集（NOT RUN）**——监控指标未归档，事后无法从 DB 还原；**SLA 是否违约同样无数据（NOT RUN）**，需运维从监控补齐。
- **数据后果**：无第二套 `*_v2` 表、无脏数据；`asset_type=4`、既有回归（sessions/assets/OBS 会话详情）恢复后实测通过（QA §3 B7/B6）。


## 4. 恢复后验证

| 项 | 结果 |
|---|---|
| `/healthz` | 200 |
| 容器 | running、`Restarting=false`、CMD 恢复正式入口 |
| DB | 节点心跳/会话详情正常；`asset_type` 4 类种子存在 |
| 新端点 | `GET /api/v1/asset-types` = 200（knowledge/ontology/skill/tool） |
| Ontology 校验 | `POST /api/v1/ontologies/validate` = 200 + 分层报告（缺 `primaryKey` 时正确 FAIL 并定位 `/objects/0/primaryKey`） |
| Ontology 编译 | `POST /api/v1/ontologies/compile` = 422 + 结构化 `ONT_SCHEMA_INVALID`（符合负向语义） |
| 既有回归 | `sessions` / `assets` = 200；OBS 会话详情 = 200（`authorization.decision=ALLOW`） |
| Console | 新 bundle `assets/index-br-dgqJY.js` 已上线（200，1,140,776 B） |

## 5. 教训与后续动作

1. **生产入口必须容器级验证**：`deploy-c2b.sh` **实际并非"只检查 healthz"**（QA P0 F-05 更正）——它已有容器 `.State.Status` 轮询（8×10s）、`docker logs` 日志 `grep -iE "migrat|schema|error|listening|ready"`、`/healthz` HTTP 码输出，以及 3 条迁移/表/索引 psql 查询。但这些检查**均非阻断**：轮询超时后不失败退出、日志 `grep` 带 `|| true`、healthz 只打印 `%{http_code}` 不与 200 比较、psql 查询只输出不断言 → **缺硬门禁**的结论成立（本次容器重启循环仍被当作部署完成）。应增加"容器 CMD 冒烟 + 强制断言 `governance listening` 日志 + healthz=200"并以失败退出码阻断，→ 已在本记录登记，下一张部署脚本卡补
2. **部署文件固定**：生产必须使用 `docker-compose.prod.yml`；脚本不要使用 dev 版 compose（本次弯路根源）
3. **回滚镜像需与当前 schema 兼容**：旧镜像可能无法在已升级 DB 上启动；回滚前先确认 `migrate-up` 兼容性
4. **应急 override**：`docker-compose.override.yml` 可临时覆盖 command 救急，但事后必须移除并恢复正式 CMD
5. **入口判定方案**：`basename === 'migrate-and-start.mjs'` 兜底（不新增环境变量开关，避免"漏设即静默不启动"的新失败模式）；测试覆盖两条启动路径与"测试 import 不监听"

### 5.1 后续动作与 Owner（C4-2 补充）

| 动作 | Owner | 时限/状态 |
|---|---|---|
| 部署脚本加硬门禁（容器 CMD 断言、强制 `governance listening`、`healthz`=200 非零退出） | Developer（部署脚本） | 下一张部署脚本卡；截至 2026-11-24 **未排期** |
| 迁移断言列名 `version`→`filename` 并去掉 `2>/dev/null` 静默吞错 | Developer（部署脚本） | **已完成（QA P0 C4-1，`deploy-phase2-p0.sh`/`p0-smoke.sh` 等）** |
| 事故证据留存规范（命令/完整输出/时间戳/操作人） | Manager/运维 | 下次生产部署前 |
| 停机窗口在途会话/租约/SLA 指标回填 | 运维/QA | 有监控数据时补；当前 **NOT RUN** |
