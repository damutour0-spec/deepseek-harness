# P1 真实适配器部署与只读验证（2026-11-26）

- 部署：2026-11-26T06:17:34Z（容器 StartedAt），HEAD `b8e7269`（P1-13/14/15/16/17）
- 备份：`/opt/eaagp/backups/p1-20261126-141633`
- 回滚：`bash /tmp/rollback-p1.sh 20261126-141633`
- 健康：`healthz=200`、`RestartCount=0`；迁移 v58–v63 已存在（未重复应用）

## 环境变量（.env.prod 已设置）
```
RAGFLOW_MODE=remote
RAGFLOW_BASE_URL=http://10.0.3.82:9380
RAGFLOW_API_KEY_SECRET=file:/run/secrets/ragflow.json
RAGFLOW_PARSER_ID=naive
QMS_DB_MODE=mysql
QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json
```

## 真实只读验证 1：QMS MySQL
- `GET /api/v1/integrations/qms/adapter-status` → 200：
  `adapterMode=mysql`、`runtime=initialized`、`poolState=uninitialized`（懒建池）、
  `configView.readOnly=true/statements=["SELECT"]/table=qpm_incoming_material_problem`、`configError=null`
- 直接适配器查询（容器内）：
  `searchRecords({productNo:"3000042352",batch:"26092204",limit:3})` → **3 条真实记录**
  - `29274 | 宽度不良 | 宽度偏小 | 3000042352 | 26092204 | 不合格 | 鹰潭市泓盛微型元件有限公司 | badAmount=2`
  - `29273 | 划伤`
  - `29272 | 位置度偏大`
- `POST /api/v1/integrations/qms/mcp` + human admin JWT → **401 `RUNTIME_LEGACY_JWT_FORBIDDEN`**
  → 符合 P1-16 设计（QMS MCP 仅接受 RIT；节点 RIT 接入尚未实现，见下）

## 真实只读验证 2：RAGFlow
- 容器内 `createRagFlowAdapterFromEnv()` → `mode=remote`、`providerRef=ragflow-provider@1.0.0`
- `getDataset({engineDatasetId:'de1d384e13404aeba04efa14754a619b'})`：
  `name=eaagp-scenario-a`、`documentCount=4`、`chunkCount=39`、
  `embeddingModel=text-embedding-v4@default@Tongyi-Qianwen`、`engineIndexVersion=ds-8201d59d73d7`
- `retrieve(scope='adopt', query='隔圈 检查手顺 外观 尺寸', topK=3)`：
  `hits=3`，返回真实 SIP 内容；首条 `sourceId=sip-3000031744-1600I-A2-spacer2.pdf`、
  `contentDigest=sha256:fe87f18b…048e`、`score=0.5886`
  → 来源/版本/digest 全链路真实可用

## 结论
- **P1-13/15/17 RAGFlow 真实读路径 PASS**
- **P1-14 QMS 真实读路径 PASS**
- 真实写路径未执行（RAGFlow upload/parse 属 P1-15b；QMS 只读设计）

## 待办（真实 MCP E2E 阻塞项）
1. **节点 RIT 接入**（P1-19）：node-agent 需获取/续期 RIT 并用其调用 QMS/ERP MCP（当前节点仍用 legacy admin JWT，被 `RUNTIME_LEGACY_JWT_FORBIDDEN` 拒）
2. **Tool v1.0.1**：freeze/发布 + RolePackage/ReleaseManifest/SessionManifest 重签（runbook §10）
3. **场景 A**：Knowledge Asset/Version/IndexBuild(adopt `eaagp-scenario-a`) → Runtime Resolve
4. **节点包升级**：P1-16 增加 `qms-mcp.mjs`/`qms-mcp-tool-scope`，需用新包升级节点
5. 场景 B 真实 E2E（依赖 1+2+4）
