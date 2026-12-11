# EAAGP-001 API 文档

- 版本：1.0
- 日期：2026-11-09
- 基础 URL：`/api/v1`

---

## 目录

1. [通用说明](#1-通用说明)
2. [Connector Studio API](#2-connector-studio-api)
3. [Schema Studio API](#3-schema-studio-api)
4. [Ontology Studio API](#4-ontology-studio-api)
5. [Tool Studio API](#5-tool-studio-api)
6. [Skill Studio API](#6-skill-studio-api)
7. [Knowledge Studio API](#7-knowledge-studio-api)
8. [AI 服务 API](#8-ai-服务-api)

---

## 1. 通用说明

### 1.1 认证

所有 API 需要 Bearer Token 认证：

```http
Authorization: Bearer <token>
```

### 1.2 响应格式

成功响应：
```json
{
  "id": "xxx",
  "data": {},
  "metadata": {}
}
```

错误响应：
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Error description"
  }
}
```

### 1.3 分页

列表接口支持游标分页：
```http
GET /api/v1/assets?limit=50&cursor=xxx
```

响应：
```json
{
  "items": [],
  "nextCursor": "xxx" | null
}
```

### 1.4 幂等性

POST 请求支持幂等键：
```http
POST /api/v1/assets
Idempotency-Key: unique-request-id
```

---

## 2. Connector Studio API

### 2.1 获取 Connector

```http
GET /api/v1/studio/connector/:draftId
```

**响应**：
```json
{
  "id": "conn_xxx",
  "draft_id": "draft_xxx",
  "type": "database",
  "config": {
    "host": "localhost",
    "port": 3306,
    "database": "test"
  },
  "status": "active",
  "created_at": "2026-11-09T10:00:00Z"
}
```

### 2.2 更新 Connector

```http
PUT /api/v1/studio/connector/:draftId
Content-Type: application/json

{
  "config": {
    "host": "192.168.1.100",
    "port": 3306
  }
}
```

### 2.3 测试连接

```http
POST /api/v1/studio/connector/:draftId/test-connection
```

**响应**：
```json
{
  "status": "ok",
  "latencyMs": 45,
  "serverVersion": "8.0.32"
}
```

### 2.4 抓取元数据

```http
POST /api/v1/studio/connector/:draftId/fetch-metadata
Content-Type: application/json

{
  "tables": ["work_orders", "products"],
  "includeColumns": true
}
```

**响应**：
```json
{
  "snapshotId": "snap_xxx",
  "tables": [
    {
      "name": "work_orders",
      "columns": [
        {"name": "id", "type": "INT", "primaryKey": true},
        {"name": "status", "type": "VARCHAR(50)"}
      ]
    }
  ]
}
```

### 2.5 健康检查

```http
GET /api/v1/studio/connector/:draftId/health
```

**响应**：
```json
{
  "status": "healthy",
  "lastCheck": "2026-11-09T14:00:00Z",
  "responseTime": 52,
  "history": []
}
```

### 2.6 变更提案

```http
GET /api/v1/studio/connector/:draftId/proposals
POST /api/v1/studio/connector/:draftId/proposals
PUT /api/v1/studio/connector/:draftId/proposals/:proposalId
DELETE /api/v1/studio/connector/:draftId/proposals/:proposalId
```

---

## 3. Schema Studio API

### 3.1 获取 Schema

```http
GET /api/v1/studio/schema/:draftId
```

### 3.2 从数据库导入

```http
POST /api/v1/studio/schema/:draftId/import-from-database
Content-Type: application/json

{
  "connectorId": "conn_xxx",
  "tables": ["work_orders"],
  "options": {
    "includeForeignKeys": true,
    "generateDescriptions": true
  }
}
```

### 3.3 从文件导入

```http
POST /api/v1/studio/schema/:draftId/import-from-file
Content-Type: multipart/form-data

file: <schema.json>
format: json | yaml | xsd
```

### 3.4 校验 Schema

```http
POST /api/v1/studio/schema/:draftId/validate
```

**响应**：
```json
{
  "valid": true,
  "errors": [],
  "warnings": [
    {"code": "MISSING_DESCRIPTION", "path": "/properties/status"}
  ]
}
```

### 3.5 版本历史

```http
GET /api/v1/studio/schema/:draftId/versions
GET /api/v1/studio/schema/:draftId/versions/diff?from=v1.0.0&to=v1.1.0
```

---

## 4. Ontology Studio API

### 4.1 对象类型管理

```http
GET /api/v1/studio/ontology/:draftId/object-types
POST /api/v1/studio/ontology/:draftId/object-types
PUT /api/v1/studio/ontology/:draftId/object-types/:typeId
DELETE /api/v1/studio/ontology/:draftId/object-types/:typeId
```

**创建对象类型**：
```json
{
  "uri": "http://example.com/ontology/WorkOrder",
  "name": "工单",
  "description": "制造执行系统中的生产工单",
  "properties": [
    {"name": "orderId", "type": "string", "required": true},
    {"name": "status", "type": "enum", "values": ["pending", "completed"]}
  ]
}
```

### 4.2 关系管理

```http
GET /api/v1/studio/ontology/:draftId/relations
POST /api/v1/studio/ontology/:draftId/relations
```

**创建关系**：
```json
{
  "sourceType": "WorkOrder",
  "targetType": "Machine",
  "name": "producedOn",
  "cardinality": "N:1"
}
```

### 4.3 术语映射

```http
GET /api/v1/studio/ontology/:draftId/mappings
POST /api/v1/studio/ontology/:draftId/mappings
```

**创建映射**：
```json
{
  "sourceField": "schema:work_orders.status",
  "targetTerm": "ontology:WorkOrder.status",
  "mappingType": "exactMatch",
  "confidence": 0.95
}
```

### 4.4 校验

```http
POST /api/v1/studio/ontology/:draftId/validate
```

**校验项**：
- URI 唯一性
- 循环继承检测
- 关系目标存在性
- 属性类型一致性

### 4.5 统计

```http
GET /api/v1/studio/ontology/:draftId/statistics
```

**响应**：
```json
{
  "objectTypeCount": 12,
  "relationCount": 28,
  "mappingCount": 45,
  "unmappedFields": 3
}
```

---

## 5. Tool Studio API

### 5.1 I/O Schema

```http
GET /api/v1/studio/tool/:draftId/io-schema
PUT /api/v1/studio/tool/:draftId/io-schema
Content-Type: application/json

{
  "inputSchema": {
    "type": "object",
    "properties": {
      "query": {"type": "string"}
    },
    "required": ["query"]
  },
  "outputSchema": {
    "type": "object",
    "properties": {
      "results": {"type": "array"}
    }
  }
}
```

### 5.2 Connector 绑定

```http
GET /api/v1/studio/tool/:draftId/connector-binding
POST /api/v1/studio/tool/:draftId/connector-binding
Content-Type: application/json

{
  "connectorId": "conn_xxx",
  "purpose": "default",
  "callConfig": {
    "timeout": 5000,
    "retry": 3
  }
}
```

**测试绑定**：
```http
POST /api/v1/studio/tool/:draftId/connector-binding/:bindingId/test
```

### 5.3 Fixture 测试

```http
GET /api/v1/studio/tool/:draftId/fixtures
POST /api/v1/studio/tool/:draftId/fixtures
Content-Type: application/json

{
  "name": "查询待处理工单",
  "fixedInput": {"status": "pending"},
  "expectedOutput": {"items": [], "total": 0},
  "expectedBehaviors": ["no_side_effects"]
}
```

**运行测试**：
```http
POST /api/v1/studio/tool/:draftId/fixtures/:fixtureId/run
```

**响应**：
```json
{
  "status": "passed",
  "actualOutput": {"items": [], "total": 0},
  "checks": [
    {"key": "output_match", "passed": true},
    {"key": "no_external_calls", "passed": true}
  ]
}
```

### 5.4 校验

```http
POST /api/v1/studio/tool/:draftId/validate
```

**校验项**：
- JSON Schema 语法
- 运行时工具名称规范
- 风险级别声明
- Side Effects 完整性

---

## 6. Skill Studio API

### 6.1 触发场景

```http
GET /api/v1/studio/skill/:draftId/triggers
POST /api/v1/studio/skill/:draftId/triggers
Content-Type: application/json

{
  "name": "用户询问工单",
  "description": "当用户询问工单相关信息时触发",
  "keywords": ["工单", "生产进度", "制造"],
  "priority": "high",
  "preconditions": ["user_authenticated"]
}
```

### 6.2 依赖闭包

```http
GET /api/v1/studio/skill/:draftId/dependency-closure
```

**响应**：
```json
{
  "closure": [
    {"assetId": "tool.queryWorkOrders", "kind": "tool", "depth": 1},
    {"assetId": "connector.manufacturing-mysql", "kind": "connector", "depth": 2}
  ],
  "hasCycle": false,
  "totalDepth": 2
}
```

### 6.3 回归测试

```http
POST /api/v1/studio/skill/:draftId/regression
Content-Type: application/json

{
  "fixtures": [
    {
      "name": "基础查询",
      "input": {"userQuery": "查询待处理工单"},
      "expectedOutput": {"contains": ["工单列表"]}
    }
  ]
}
```

**响应**：
```json
{
  "runId": "run_xxx",
  "status": "passed",
  "results": [
    {"fixture": "基础查询", "passed": true, "score": 95}
  ],
  "qualityScore": 92
}
```

### 6.4 互斥规则

```http
GET /api/v1/studio/skill/:draftId/mutex-rules
POST /api/v1/studio/skill/:draftId/mutex-rules
Content-Type: application/json

{
  "skillId": "skill_xxx",
  "mutexWith": ["skill_yyy"],
  "reason": "功能重叠"
}
```

---

## 7. Knowledge Studio API

### 7.1 文档管理

**上传文档**：
```http
POST /api/v1/studio/knowledge/:draftId/documents
Content-Type: multipart/form-data

file: <document.pdf>
metadata: {"title": "制造手册", "tags": ["制造", "工艺"]}
```

**获取文档**：
```http
GET /api/v1/studio/knowledge/:draftId/documents/:documentId
```

**获取分块**：
```http
GET /api/v1/studio/knowledge/:draftId/documents/:documentId/chunks
```

**删除文档**：
```http
DELETE /api/v1/studio/knowledge/:draftId/documents/:documentId
```

### 7.2 解析配置

```http
GET /api/v1/studio/knowledge/:draftId/parser-config
PUT /api/v1/studio/knowledge/:draftId/parser-config
Content-Type: application/json

{
  "parserType": "pdf-smart",
  "chunkingStrategy": {
    "method": "paragraph",
    "maxChars": 1200,
    "overlap": 200
  },
  "metadataExtraction": {
    "enabled": true,
    "fields": ["title", "author", "date"]
  }
}
```

### 7.3 快照管理

**创建快照**：
```http
POST /api/v1/studio/knowledge/:draftId/snapshots
Content-Type: application/json

{
  "version": "1.0.0",
  "description": "初始版本"
}
```

**获取快照列表**：
```http
GET /api/v1/studio/knowledge/:draftId/snapshots
```

**快照对比**：
```http
GET /api/v1/studio/knowledge/:draftId/snapshots/:snapshotId/diff?compareWith=:otherSnapshotId
```

**回滚到快照**：
```http
POST /api/v1/studio/knowledge/:draftId/rollback
Content-Type: application/json

{
  "snapshotId": "snap_xxx"
}
```

**导出快照**：
```http
GET /api/v1/studio/knowledge/:draftId/snapshots/:snapshotId/export
```

### 7.4 ACL 权限

**获取规则**：
```http
GET /api/v1/studio/knowledge/:draftId/acl-rules
```

**添加规则**：
```http
POST /api/v1/studio/knowledge/:draftId/acl-rules
Content-Type: application/json

{
  "role": "engineer",
  "scope": "knowledge:*",
  "permissions": ["read"],
  "description": "工程师只读权限"
}
```

**测试权限**：
```http
POST /api/v1/studio/knowledge/:draftId/test-permission
Content-Type: application/json

{
  "userId": "user_xxx",
  "documentId": "doc_xxx",
  "action": "read"
}
```

**响应**：
```json
{
  "allowed": true,
  "reason": "User has role 'engineer' with 'read' permission"
}
```

### 7.5 检索

**执行检索**：
```http
POST /api/v1/studio/knowledge/:draftId/search
Content-Type: application/json

{
  "query": "如何调整设备参数",
  "mode": "hybrid",
  "limit": 10,
  "minRelevance": 0.7,
  "filters": {
    "documentTypes": ["pdf", "markdown"],
    "tags": ["工艺", "设备"]
  }
}
```

**响应**：
```json
{
  "searchId": "search_xxx",
  "results": [
    {
      "chunkId": "chunk_xxx",
      "documentId": "doc_xxx",
      "content": "...",
      "relevance": 0.92,
      "metadata": {}
    }
  ],
  "totalHits": 5,
  "durationMs": 120
}
```

**反馈**：
```http
POST /api/v1/studio/knowledge/:draftId/search/:searchId/feedback
Content-Type: application/json

{
  "resultId": "chunk_xxx",
  "feedback": "relevant"
}
```

### 7.6 统计

```http
GET /api/v1/studio/knowledge/:draftId/search-statistics
```

**响应**：
```json
{
  "totalSearches": 150,
  "averageResults": 8.5,
  "averageDenied": 0.2,
  "recentSearches": []
}
```

---

## 8. AI 服务 API

### 8.1 Schema 生成

```http
POST /api/v1/ai/schema-generate
Content-Type: application/json

{
  "description": "生成一个产品质量检测报告的 Schema",
  "examples": []
}
```

**响应**：
```json
{
  "schema": {
    "type": "object",
    "properties": {
      "reportId": {"type": "string"},
      "inspectionItems": {"type": "array"}
    }
  },
  "confidence": 0.89
}
```

### 8.2 Ontology 匹配

```http
POST /api/v1/ai/ontology-match
Content-Type: application/json

{
  "draftId": "draft_xxx",
  "sourceFields": ["work_orders.status"],
  "targetOntology": "ontology_xxx"
}
```

**响应**：
```json
{
  "matches": [
    {
      "source": "work_orders.status",
      "target": "WorkOrder.status",
      "mappingType": "exactMatch",
      "confidence": 0.95
    }
  ]
}
```

### 8.3 Tool Schema 生成

```http
POST /api/v1/ai/tool-schema-generate
Content-Type: application/json

{
  "description": "查询工单列表，支持状态过滤和分页"
}
```

### 8.4 Skill 生成

```http
POST /api/v1/ai/skill-generate
Content-Type: application/json

{
  "objective": "帮助用户查询和分析制造工单数据",
  "examples": [
    {"input": "查询待处理工单", "output": "工单列表..."}
  ]
}
```

**响应**：
```json
{
  "skillMarkdown": "# 目标\n\n...",
  "triggers": [
    {"keywords": ["工单", "查询"], "priority": "high"}
  ],
  "confidence": 0.87
}
```

### 8.5 Skill 优化

```http
POST /api/v1/ai/skill-optimize
Content-Type: application/json

{
  "draftId": "draft_xxx",
  "currentSkill": "# 目标\n\n...",
  "optimizationGoals": ["提高准确性", "减少步骤"]
}
```

### 8.6 文档摘要

```http
POST /api/v1/ai/document-summarize
Content-Type: application/json

{
  "documentId": "doc_xxx",
  "content": "...",
  "maxLength": 500
}
```

**响应**：
```json
{
  "summary": "本文档介绍了...",
  "confidence": 0.92
}
```

### 8.7 知识问答

```http
POST /api/v1/ai/knowledge-qa
Content-Type: application/json

{
  "draftId": "draft_xxx",
  "question": "如何调整设备参数？",
  "context": {
    "searchResults": []
  }
}
```

**响应**：
```json
{
  "answer": "根据文档，调整设备参数的步骤是...",
  "sources": [
    {"documentId": "doc_xxx", "chunkId": "chunk_xxx", "relevance": 0.91}
  ],
  "confidence": 0.88
}
```

---

## 错误码参考

| 错误码 | HTTP 状态 | 说明 |
|--------|-----------|------|
| ASSET_NOT_FOUND | 404 | 资产不存在 |
| DRAFT_NOT_FOUND | 404 | 草稿不存在 |
| DOCUMENT_NOT_FOUND | 404 | 文档不存在 |
| ASSET_FIELDS_REQUIRED | 400 | 缺少必填字段 |
| DRAFT_REVISION_CONFLICT | 409 | 草稿版本冲突 |
| VALIDATION_REQUIRED | 409 | 需要先通过校验 |
| PERMISSION_DENIED | 403 | 权限不足 |
| UNAUTHORIZED | 401 | 未认证 |

---

**文档版本**：1.0
**最后更新**：2026-11-09
**维护人**：Manager Agent (T4-3)
