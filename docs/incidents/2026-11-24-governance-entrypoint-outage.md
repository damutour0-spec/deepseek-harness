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

1. **生产入口必须容器级验证**：`deploy-c2b.sh` 目前只检查 healthz；应增加"容器 CMD 冒烟"（或部署后断言 `governance listening` 日志出现），否则入口类缺陷会在部署时才暴露 → 已在本记录登记，下一张部署脚本卡补
2. **部署文件固定**：生产必须使用 `docker-compose.prod.yml`；脚本不要使用 dev 版 compose（本次弯路根源）
3. **回滚镜像需与当前 schema 兼容**：旧镜像可能无法在已升级 DB 上启动；回滚前先确认 `migrate-up` 兼容性
4. **应急 override**：`docker-compose.override.yml` 可临时覆盖 command 救急，但事后必须移除并恢复正式 CMD
5. **入口判定方案**：`basename === 'migrate-and-start.mjs'` 兜底（不新增环境变量开关，避免"漏设即静默不启动"的新失败模式）；测试覆盖两条启动路径与"测试 import 不监听"
