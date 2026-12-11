# EAAGP-001 后端开发规范（原子级）

- 状态：**DRAFT**，待评审
- 适用范围：Connector Studio + Schema Studio（第一阶段）
- 技术栈：Node.js + Express + TypeScript + PostgreSQL + Prisma ORM

---

## 1. 项目结构

```
server/src/
├── controllers/                       # 控制器层
│   ├── assetController.ts             # 资产通用控制器
│   ├── connectorController.ts         # Connector 控制器
│   ├── schemaController.ts            # Schema 控制器
│   └── aiController.ts                # AI 服务控制器
│
├── services/                          # 服务层
│   ├── assetService.ts                # 资产服务
│   ├── connectorService.ts            # Connector 服务
│   ├── schemaService.ts               # Schema 服务
│   ├── metadataService.ts             # 元数据服务
│   ├── healthCheckService.ts          # 健康检查服务
│   ├── validationService.ts           # 校验服务
│   └── aiService.ts                   # AI 服务
│
├── repositories/                      # 数据访问层
│   ├── assetRepository.ts             # 资产仓储
│   ├── connectorRepository.ts         # Connector 仓储
│   ├── schemaRepository.ts            # Schema 仓储
│   └── baseRepository.ts              # 基础仓储
│
├── models/                            # 数据模型
│   ├── asset.ts                       # 资产模型
│   ├── connector.ts                   # Connector 模型
│   ├── schema.ts                      # Schema 模型
│   └── common.ts                      # 通用模型
│
├── middleware/                         # 中间件
│   ├── auth.ts                        # 认证中间件
│   ├── authorization.ts               # 授权中间件
│   ├── validation.ts                  # 请求验证
│   ├── errorHandler.ts                # 错误处理
│   └── auditLog.ts                    # 审计日志
│
├── routes/                            # 路由定义
│   ├── assetRoutes.ts                 # 资产路由
│   ├── connectorRoutes.ts             # Connector 路由
│   ├── schemaRoutes.ts                # Schema 路由
│   └── aiRoutes.ts                    # AI 路由
│
├── utils/                             # 工具函数
│   ├── crypto.ts                      # 加密工具
│   ├── hash.ts                        # 哈希工具
│   ├── validators.ts                  # 验证器
│   └── formatters.ts                  # 格式化工具
│
├── config/                            # 配置
│   ├── database.ts                    # 数据库配置
│   ├── vault.ts                       # Vault 配置
│   └── ai.ts                          # AI 配置
│
├── types/                             # 类型定义
│   ├── api.ts                         # API 类型
│   ├── errors.ts                      # 错误类型
│   └── common.ts                      # 通用类型
│
└── app.ts                             # 应用入口
```

---

## 2. 控制器层规范

### 2.1 控制器基类

```typescript
// controllers/baseController.ts
import { Request, Response, NextFunction } from 'express';
import { ApiError } from '../types/errors';

export abstract class BaseController {
  protected async handleRequest(
    req: Request,
    res: Response,
    next: NextFunction,
    handler: (req: Request) => Promise<any>
  ) {
    try {
      const result = await handler(req);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  protected validateRequired(params: Record<string, any>, required: string[]) {
    const missing = required.filter(key => !params[key]);
    if (missing.length > 0) {
      throw new ApiError(400, 'MISSING_REQUIRED_FIELDS', `缺少必填字段：${missing.join(', ')}`);
    }
  }
}
```

### 2.2 Connector 控制器实现

```typescript
// controllers/connectorController.ts
import { Request, Response, NextFunction } from 'express';
import { BaseController } from './baseController';
import { connectorService } from '../services/connectorService';
import { metadataService } from '../services/metadataService';
import { healthCheckService } from '../services/healthCheckService';
import { ApiError } from '../types/errors';

class ConnectorController extends BaseController {
  // 测试连接
  async testConnection(req: Request, res: Response, next: NextFunction) {
    return this.handleRequest(req, res, next, async (req) => {
      const { connectorId } = req.params;
      
      const result = await connectorService.testConnection(connectorId);
      
      return {
        success: result.success,
        latencyMs: result.latencyMs,
        databaseVersion: result.databaseVersion,
        tableCount: result.tableCount,
        errorMessage: result.errorMessage
      };
    });
  }

  // 同步元数据
  async syncMetadata(req: Request, res: Response, next: NextFunction) {
    return this.handleRequest(req, res, next, async (req) => {
      const { connectorId } = req.params;
      const { force } = req.body;

      const snapshot = await metadataService.syncMetadata(connectorId, force);

      return {
        snapshotId: snapshot.id,
        tableCount: snapshot.tables.length,
        fieldCount: snapshot.tables.reduce((sum, t) => sum + t.columns.length, 0),
        durationMs: snapshot.durationMs,
        status: snapshot.status
      };
    });
  }

  // 获取元数据快照列表
  async listMetadataSnapshots(req: Request, res: Response, next: NextFunction) {
    return this.handleRequest(req, res, next, async (req) => {
      const { connectorId } = req.params;
      const { limit = 10, offset = 0 } = req.query;

      const snapshots = await metadataService.listSnapshots(
        connectorId,
        Number(limit),
        Number(offset)
      );

      return { items: snapshots };
    });
  }

  // 对比快照
  async diffMetadataSnapshots(req: Request, res: Response, next: NextFunction) {
    return this.handleRequest(req, res, next, async (req) => {
      const { connectorId } = req.params;
      const { from, to } = req.query;

      if (!from || !to) {
        throw new ApiError(400, 'MISSING_QUERY_PARAMS', '缺少 from 或 to 参数');
      }

      const diff = await metadataService.diffSnapshots(connectorId, String(from), String(to));

      return diff;
    });
  }

  // 运行健康检查
  async runHealthCheck(req: Request, res: Response, next: NextFunction) {
    return this.handleRequest(req, res, next, async (req) => {
      const { connectorId } = req.params;
      const { includeLive = false } = req.body;

      const snapshots = await healthCheckService.runCheck(connectorId, includeLive);

      return { snapshots };
    });
  }

  // 获取健康历史
  async getHealthHistory(req: Request, res: Response, next: NextFunction) {
    return this.handleRequest(req, res, next, async (req) => {
      const { connectorId } = req.params;
      const { hours = 24 } = req.query;

      const history = await healthCheckService.getHistory(connectorId, Number(hours));

      return { timeline: history };
    });
  }

  // 获取变更提案
  async listChangeProposals(req: Request, res: Response, next: NextFunction) {
    return this.handleRequest(req, res, next, async (req) => {
      const { connectorId } = req.params;
      const { status } = req.query;

      const proposals = await connectorService.listProposals(
        connectorId,
        status ? String(status) : undefined
      );

      return { items: proposals };
    });
  }

  // 批准提案
  async approveProposal(req: Request, res: Response, next: NextFunction) {
    return this.handleRequest(req, res, next, async (req) => {
      const { connectorId, proposalId } = req.params;
      const { reason } = req.body;
      const userId = req.user?.id;

      if (!userId) {
        throw new ApiError(401, 'UNAUTHORIZED', '未授权操作');
      }

      const result = await connectorService.approveProposal(
        connectorId,
        proposalId,
        userId,
        reason
      );

      return result;
    });
  }

  // 拒绝提案
  async rejectProposal(req: Request, res: Response, next: NextFunction) {
    return this.handleRequest(req, res, next, async (req) => {
      const { connectorId, proposalId } = req.params;
      const { reason } = req.body;
      const userId = req.user?.id;

      if (!userId) {
        throw new ApiError(401, 'UNAUTHORIZED', '未授权操作');
      }

      if (!reason) {
        throw new ApiError(400, 'MISSING_REASON', '拒绝原因不能为空');
      }

      await connectorService.rejectProposal(connectorId, proposalId, userId, reason);

      return { message: '提案已拒绝' };
    });
  }
}

export const connectorController = new ConnectorController();
```

---

## 3. 服务层规范

### 3.1 Connector 服务实现

```typescript
// services/connectorService.ts
import { connectorRepository } from '../repositories/connectorRepository';
import { assetRepository } from '../repositories/assetRepository';
import { vaultService } from './vaultService';
import { databaseConnector } from './databaseConnector';
import { ApiError } from '../types/errors';
import { hashContent } from '../utils/hash';
import type { Connector, ConnectorDraft, ChangeProposal } from '../models/connector';

class ConnectorService {
  // 测试连接
  async testConnection(connectorId: string): Promise<{
    success: boolean;
    latencyMs: number;
    databaseVersion?: string;
    tableCount?: number;
    errorMessage?: string;
  }> {
    const connector = await assetRepository.getDraft(connectorId);
    if (!connector) {
      throw new ApiError(404, 'CONNECTOR_NOT_FOUND', '连接器不存在');
    }

    const config = connector.content as Connector;
    const credentials = await vaultService.getSecret(config.secretRef);

    const startTime = Date.now();
    try {
      const connection = await databaseConnector.connect({
        type: config.databaseConfig!.type,
        host: config.databaseConfig!.host,
        port: config.databaseConfig!.port,
        database: config.databaseConfig!.database,
        username: credentials.username,
        password: credentials.password
      });

      const latencyMs = Date.now() - startTime;
      const databaseVersion = await connection.getVersion();
      const tables = await connection.listTables();

      await connection.close();

      return {
        success: true,
        latencyMs,
        databaseVersion,
        tableCount: tables.length
      };
    } catch (error) {
      return {
        success: false,
        latencyMs: Date.now() - startTime,
        errorMessage: error.message
      };
    }
  }

  // 批准变更提案
  async approveProposal(
    connectorId: string,
    proposalId: string,
    userId: string,
    reason?: string
  ): Promise<{ draftId: string; message: string }> {
    const proposal = await connectorRepository.getProposal(proposalId);
    if (!proposal) {
      throw new ApiError(404, 'PROPOSAL_NOT_FOUND', '提案不存在');
    }

    if (proposal.reviewStatus !== 'pending') {
      throw new ApiError(409, 'PROPOSAL_ALREADY_REVIEWED', '提案已被评审');
    }

    // 创建新 Draft
    const newDraft = await assetRepository.createDraft({
      assetId: connectorId,
      baseVersionId: proposal.connectorVersionId,
      content: proposal.changeDetails.afterDigest,
      revision: 1
    });

    // 更新提案状态
    await connectorRepository.updateProposal(proposalId, {
      reviewStatus: 'approved',
      reviewedBy: userId,
      reviewedAt: new Date().toISOString(),
      reviewReason: reason,
      createdDraftId: newDraft.id
    });

    // 记录审计日志
    await this.auditLog('connector.proposal.approve', {
      connectorId,
      proposalId,
      userId,
      newDraftId: newDraft.id
    });

    return {
      draftId: newDraft.id,
      message: '提案已批准，新草稿已创建'
    };
  }

  // 拒绝变更提案
  async rejectProposal(
    connectorId: string,
    proposalId: string,
    userId: string,
    reason: string
  ): Promise<void> {
    const proposal = await connectorRepository.getProposal(proposalId);
    if (!proposal) {
      throw new ApiError(404, 'PROPOSAL_NOT_FOUND', '提案不存在');
    }

    if (proposal.reviewStatus !== 'pending') {
      throw new ApiError(409, 'PROPOSAL_ALREADY_REVIEWED', '提案已被评审');
    }

    await connectorRepository.updateProposal(proposalId, {
      reviewStatus: 'rejected',
      reviewedBy: userId,
      reviewedAt: new Date().toISOString(),
      reviewReason: reason
    });

    await this.auditLog('connector.proposal.reject', {
      connectorId,
      proposalId,
      userId,
      reason
    });
  }

  // 列出变更提案
  async listProposals(connectorId: string, status?: string): Promise<ChangeProposal[]> {
    return connectorRepository.listProposals(connectorId, status);
  }

  // 审计日志
  private async auditLog(event: string, data: Record<string, any>) {
    console.log(`[AUDIT] ${event}:`, data);
    // TODO: 写入审计日志表
  }
}

export const connectorService = new ConnectorService();
```

### 3.2 元数据服务实现

```typescript
// services/metadataService.ts
import { connectorRepository } from '../repositories/connectorRepository';
import { assetRepository } from '../repositories/assetRepository';
import { databaseConnector } from './databaseConnector';
import { vaultService } from './vaultService';
import { hashContent } from '../utils/hash';
import type { MetadataSnapshot, TableMetadata } from '../models/connector';

class MetadataService {
  // 同步元数据
  async syncMetadata(connectorId: string, force: boolean = false): Promise<MetadataSnapshot> {
    const connector = await assetRepository.getDraft(connectorId);
    if (!connector) {
      throw new Error('连接器不存在');
    }

    const config = connector.content as any;
    
    // 检查是否需要跳过
    if (!force && config.metadataConfig?.lastSyncAt) {
      const lastSync = new Date(config.metadataConfig.lastSyncAt);
      const interval = config.metadataConfig.syncIntervalMinutes * 60 * 1000;
      if (Date.now() - lastSync.getTime() < interval) {
        throw new Error('同步间隔未到，请使用 force=true 强制同步');
      }
    }

    const startTime = Date.now();

    try {
      // 获取数据库连接
      const credentials = await vaultService.getSecret(config.secretRef);
      const connection = await databaseConnector.connect({
        type: config.databaseConfig.type,
        host: config.databaseConfig.host,
        port: config.databaseConfig.port,
        database: config.databaseConfig.database,
        username: credentials.username,
        password: credentials.password
      });

      // 抓取元数据
      const tables = await this.extractMetadata(connection, config.metadataConfig);

      // 计算摘要
      const sourceDigest = hashContent(JSON.stringify(tables));

      // 创建快照
      const snapshot: MetadataSnapshot = {
        id: `snap_${Date.now()}`,
        connectorVersionId: connector.id,
        checkedAt: new Date().toISOString(),
        sourceDigest,
        tables,
        status: 'completed',
        durationMs: Date.now() - startTime,
        createdBy: 'system',
        createdAt: new Date().toISOString()
      };

      // 保存快照
      await connectorRepository.saveSnapshot(snapshot);

      // 更新连接器的最后同步时间
      await assetRepository.updateDraft(connectorId, {
        metadataConfig: {
          ...config.metadataConfig,
          lastSyncAt: snapshot.checkedAt,
          lastSyncDigest: sourceDigest
        }
      });

      await connection.close();

      return snapshot;
    } catch (error) {
      // 记录失败快照
      const failedSnapshot: MetadataSnapshot = {
        id: `snap_${Date.now()}`,
        connectorVersionId: connectorId,
        checkedAt: new Date().toISOString(),
        sourceDigest: '',
        tables: [],
        status: 'failed',
        errorMessage: error.message,
        durationMs: Date.now() - startTime,
        createdBy: 'system',
        createdAt: new Date().toISOString()
      };

      await connectorRepository.saveSnapshot(failedSnapshot);

      throw error;
    }
  }

  // 提取元数据
  private async extractMetadata(connection: any, config: any): Promise<TableMetadata[]> {
    const allTables = await connection.listTables();
    
    // 应用过滤规则
    let filteredTables = allTables;
    if (config.includeTables && config.includeTables.length > 0) {
      filteredTables = filteredTables.filter((t: string) => 
        config.includeTables.some((pattern: string) => 
          this.matchPattern(t, pattern)
        )
      );
    }
    if (config.excludeTables && config.excludeTables.length > 0) {
      filteredTables = filteredTables.filter((t: string) => 
        !config.excludeTables.some((pattern: string) => 
          this.matchPattern(t, pattern)
        )
      );
    }

    // 提取每个表的详细信息
    const tables: TableMetadata[] = [];
    for (const tableName of filteredTables) {
      const tableInfo = await connection.getTableInfo(tableName);
      tables.push({
        tableName: tableInfo.name,
        tableType: tableInfo.type,
        columns: tableInfo.columns.map((col: any) => ({
          columnName: col.name,
          dataType: col.dataType,
          maxLength: col.maxLength,
          precision: col.precision,
          scale: col.scale,
          isNullable: col.isNullable,
          defaultValue: col.defaultValue,
          isPrimaryKey: col.isPrimaryKey,
          isAutoIncrement: col.isAutoIncrement,
          comment: col.comment
        })),
        primaryKeys: tableInfo.primaryKeys,
        foreignKeys: tableInfo.foreignKeys.map((fk: any) => ({
          constraintName: fk.constraintName,
          columnName: fk.columnName,
          referencedTable: fk.referencedTable,
          referencedColumn: fk.referencedColumn,
          onDelete: fk.onDelete,
          onUpdate: fk.onUpdate
        })),
        indexes: tableInfo.indexes.map((idx: any) => ({
          indexName: idx.name,
          columns: idx.columns,
          isUnique: idx.isUnique,
          indexType: idx.type
        })),
        rowCount: tableInfo.rowCount,
        comment: tableInfo.comment
      });
    }

    return tables;
  }

  // 模式匹配
  private matchPattern(value: string, pattern: string): boolean {
    const regex = new RegExp('^' + pattern.replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    return regex.test(value);
  }

  // 列出快照
  async listSnapshots(connectorId: string, limit: number, offset: number): Promise<MetadataSnapshot[]> {
    return connectorRepository.listSnapshots(connectorId, limit, offset);
  }

  // 对比快照
  async diffSnapshots(connectorId: string, fromId: string, toId: string) {
    const fromSnapshot = await connectorRepository.getSnapshot(fromId);
    const toSnapshot = await connectorRepository.getSnapshot(toId);

    if (!fromSnapshot || !toSnapshot) {
      throw new Error('快照不存在');
    }

    const fromTables = new Map(fromSnapshot.tables.map(t => [t.tableName, t]));
    const toTables = new Map(toSnapshot.tables.map(t => [t.tableName, t]));

    const added = [];
    const removed = [];
    const modified = [];

    // 查找新增和修改的表
    for (const [tableName, toTable] of toTables) {
      const fromTable = fromTables.get(tableName);
      if (!fromTable) {
        added.push(toTable);
      } else if (hashContent(JSON.stringify(fromTable)) !== hashContent(JSON.stringify(toTable))) {
        modified.push({
          tableName,
          before: fromTable,
          after: toTable,
          changes: this.diffTables(fromTable, toTable)
        });
      }
    }

    // 查找删除的表
    for (const [tableName, fromTable] of fromTables) {
      if (!toTables.has(tableName)) {
        removed.push(fromTable);
      }
    }

    return { added, removed, modified };
  }

  // 对比表结构
  private diffTables(before: TableMetadata, after: TableMetadata) {
    const changes = [];

    // 对比字段
    const beforeColumns = new Map(before.columns.map(c => [c.columnName, c]));
    const afterColumns = new Map(after.columns.map(c => [c.columnName, c]));

    for (const [name, afterCol] of afterColumns) {
      const beforeCol = beforeColumns.get(name);
      if (!beforeCol) {
        changes.push({ type: 'column-added', column: name });
      } else if (JSON.stringify(beforeCol) !== JSON.stringify(afterCol)) {
        changes.push({ type: 'column-modified', column: name, before: beforeCol, after: afterCol });
      }
    }

    for (const [name] of beforeColumns) {
      if (!afterColumns.has(name)) {
        changes.push({ type: 'column-removed', column: name });
      }
    }

    return changes;
  }
}

export const metadataService = new MetadataService();
```

---

## 4. 数据访问层规范

### 4.1 基础仓储

```typescript
// repositories/baseRepository.ts
import { PrismaClient } from '@prisma/client';

export abstract class BaseRepository {
  protected prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  protected async transaction<T>(operations: (prisma: PrismaClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      return operations(tx as unknown as PrismaClient);
    });
  }
}
```

### 4.2 Connector 仓储

```typescript
// repositories/connectorRepository.ts
import { BaseRepository } from './baseRepository';
import { prisma } from '../config/database';
import type { MetadataSnapshot, HealthSnapshot, ChangeProposal } from '../models/connector';

class ConnectorRepository extends BaseRepository {
  constructor() {
    super(prisma);
  }

  // 保存元数据快照
  async saveSnapshot(snapshot: MetadataSnapshot): Promise<void> {
    await this.prisma.connectorMetadataSnapshots.create({
      data: {
        id: snapshot.id,
        connectorVersionId: snapshot.connectorVersionId,
        checkedAt: new Date(snapshot.checkedAt),
        sourceDigest: snapshot.sourceDigest,
        tablesJson: snapshot.tables,
        status: snapshot.status,
        errorMessage: snapshot.errorMessage,
        durationMs: snapshot.durationMs,
        createdBy: snapshot.createdBy,
        createdAt: new Date(snapshot.createdAt)
      }
    });
  }

  // 获取快照
  async getSnapshot(snapshotId: string): Promise<MetadataSnapshot | null> {
    const record = await this.prisma.connectorMetadataSnapshots.findUnique({
      where: { id: snapshotId }
    });

    if (!record) return null;

    return {
      id: record.id,
      connectorVersionId: record.connectorVersionId,
      checkedAt: record.checkedAt.toISOString(),
      sourceDigest: record.sourceDigest,
      tables: record.tablesJson as any,
      status: record.status as any,
      errorMessage: record.errorMessage || undefined,
      durationMs: record.durationMs || 0,
      createdBy: record.createdBy,
      createdAt: record.createdAt.toISOString()
    };
  }

  // 列出快照
  async listSnapshots(connectorId: string, limit: number, offset: number): Promise<MetadataSnapshot[]> {
    const records = await this.prisma.connectorMetadataSnapshots.findMany({
      where: { connectorVersionId: connectorId },
      orderBy: { checkedAt: 'desc' },
      take: limit,
      skip: offset
    });

    return records.map(record => ({
      id: record.id,
      connectorVersionId: record.connectorVersionId,
      checkedAt: record.checkedAt.toISOString(),
      sourceDigest: record.sourceDigest,
      tables: record.tablesJson as any,
      status: record.status as any,
      errorMessage: record.errorMessage || undefined,
      durationMs: record.durationMs || 0,
      createdBy: record.createdBy,
      createdAt: record.createdAt.toISOString()
    }));
  }

  // 保存健康快照
  async saveHealthSnapshot(snapshot: HealthSnapshot): Promise<void> {
    await this.prisma.connectorHealthSnapshots.create({
      data: {
        id: snapshot.id,
        connectorVersionId: snapshot.connectorVersionId,
        checkedAt: new Date(snapshot.checkedAt),
        layer: snapshot.layer,
        status: snapshot.status,
        latencyMs: snapshot.latencyMs,
        errorCode: snapshot.errorCode,
        errorMessage: snapshot.errorMessage,
        evidenceRef: snapshot.evidenceRef,
        createdBy: snapshot.createdBy,
        createdAt: new Date(snapshot.createdAt)
      }
    });
  }

  // 获取健康历史
  async getHealthHistory(connectorId: string, hours: number): Promise<HealthSnapshot[]> {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    const records = await this.prisma.connectorHealthSnapshots.findMany({
      where: {
        connectorVersionId: connectorId,
        checkedAt: { gte: since }
      },
      orderBy: { checkedAt: 'desc'
    });

    return records.map(record => ({
      id: record.id,
      connectorVersionId: record.connectorVersionId,
      checkedAt: record.checkedAt.toISOString(),
      layer: record.layer as any,
      status: record.status as any,
      latencyMs: record.latencyMs || undefined,
      errorCode: record.errorCode || undefined,
      errorMessage: record.errorMessage || undefined,
      evidenceRef: record.evidenceRef,
      createdBy: record.createdBy,
      createdAt: record.createdAt.toISOString()
    }));
  }

  // 保存变更提案
  async saveProposal(proposal: ChangeProposal): Promise<void> {
    await this.prisma.connectorChangeProposals.create({
      data: {
        id: proposal.id,
        discoveryRunId: proposal.discoveryRunId,
        connectorVersionId: proposal.connectorVersionId,
        changeType: proposal.changeType,
        affectedTablesJson: proposal.affectedTables,
        beforeDigest: proposal.beforeDigest,
        afterDigest: proposal.afterDigest,
        changeDetailsJson: proposal.changeDetails,
        compatibilityResult: proposal.compatibilityResult,
        compatibilityNotesJson: proposal.compatibilityNotes,
        riskDelta: proposal.riskDelta,
        riskNotesJson: proposal.riskNotes,
        reviewStatus: proposal.reviewStatus,
        reviewedBy: proposal.reviewedBy,
        reviewedAt: proposal.reviewedAt ? new Date(proposal.reviewedAt) : null,
        reviewReason: proposal.reviewReason,
        createdDraftId: proposal.createdDraftId,
        createdAt: new Date(proposal.createdAt),
        updatedAt: new Date(proposal.updatedAt)
      }
    });
  }

  // 获取提案
  async getProposal(proposalId: string): Promise<ChangeProposal | null> {
    const record = await this.prisma.connectorChangeProposals.findUnique({
      where: { id: proposalId }
    });

    if (!record) return null;

    return {
      id: record.id,
      discoveryRunId: record.discoveryRunId,
      connectorVersionId: record.connectorVersionId,
      changeType: record.changeType,
      affectedTables: record.affectedTablesJson as any,
      beforeDigest: record.beforeDigest,
      afterDigest: record.afterDigest,
      changeDetails: record.changeDetailsJson as any,
      compatibilityResult: record.compatibilityResult as any,
      compatibilityNotes: record.compatibilityNotesJson as any,
      riskDelta: record.riskDelta as any,
      riskNotes: record.riskNotesJson as any,
      reviewStatus: record.reviewStatus as any,
      reviewedBy: record.reviewedBy || undefined,
      reviewedAt: record.reviewedAt?.toISOString(),
      reviewReason: record.reviewReason || undefined,
      createdDraftId: record.createdDraftId || undefined,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString()
    };
  }

  // 更新提案
  async updateProposal(proposalId: string, updates: Partial<ChangeProposal>): Promise<void> {
    await this.prisma.connectorChangeProposals.update({
      where: { id: proposalId },
      data: {
        reviewStatus: updates.reviewStatus,
        reviewedBy: updates.reviewedBy,
        reviewedAt: updates.reviewedAt ? new Date(updates.reviewedAt) : undefined,
        reviewReason: updates.reviewReason,
        createdDraftId: updates.createdDraftId,
        updatedAt: new Date()
      }
    });
  }

  // 列出提案
  async listProposals(connectorId: string, status?: string): Promise<ChangeProposal[]> {
    const records = await this.prisma.connectorChangeProposals.findMany({
      where: {
        connectorVersionId: connectorId,
        ...(status && { reviewStatus: status })
      },
      orderBy: { createdAt: 'desc' }
    });

    return records.map(record => ({
      id: record.id,
      discoveryRunId: record.discoveryRunId,
      connectorVersionId: record.connectorVersionId,
      changeType: record.changeType,
      affectedTables: record.affectedTablesJson as any,
      beforeDigest: record.beforeDigest,
      afterDigest: record.afterDigest,
      changeDetails: record.changeDetailsJson as any,
      compatibilityResult: record.compatibilityResult as any,
      compatibilityNotes: record.compatibilityNotesJson as any,
      riskDelta: record.riskDelta as any,
      riskNotes: record.riskNotesJson as any,
      reviewStatus: record.reviewStatus as any,
      reviewedBy: record.reviewedBy || undefined,
      reviewedAt: record.reviewedAt?.toISOString(),
      reviewReason: record.reviewReason || undefined,
      createdDraftId: record.createdDraftId || undefined,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString()
    }));
  }
}

export const connectorRepository = new ConnectorRepository();
```

---

## 5. 路由定义规范

### 5.1 Connector 路由

```typescript
// routes/connectorRoutes.ts
import { Router } from 'express';
import { connectorController } from '../controllers/connectorController';
import { authenticate } from '../middleware/auth';
import { authorize } from '../middleware/authorization';
import { validateRequest } from '../middleware/validation';

const router = Router();

// 所有路由需要认证
router.use(authenticate);

// 测试连接
router.post(
  '/connectors/:connectorId/test-connection',
  authorize('connector.test'),
  validateRequest({
    params: {
      connectorId: { type: 'string', required: true }
    }
  }),
  (req, res, next) => connectorController.testConnection(req, res, next)
);

// 同步元数据
router.post(
  '/connectors/:connectorId/metadata-sync',
  authorize('connector.sync'),
  validateRequest({
    params: {
      connectorId: { type: 'string', required: true }
    },
    body: {
      force: { type: 'boolean', required: false }
    }
  }),
  (req, res, next) => connectorController.syncMetadata(req, res, next)
);

// 获取元数据快照列表
router.get(
  '/connectors/:connectorId/metadata-snapshots',
  authorize('connector.read'),
  validateRequest({
    params: {
      connectorId: { type: 'string', required: true }
    },
    query: {
      limit: { type: 'number', required: false },
      offset: { type: 'number', required: false }
    }
  }),
  (req, res, next) => connectorController.listMetadataSnapshots(req, res, next)
);

// 对比快照
router.get(
  '/connectors/:connectorId/metadata-diff',
  authorize('connector.read'),
  validateRequest({
    params: {
      connectorId: { type: 'string', required: true }
    },
    query: {
      from: { type: 'string', required: true },
      to: { type: 'string', required: true }
    }
  }),
  (req, res, next) => connectorController.diffMetadataSnapshots(req, res, next)
);

// 运行健康检查
router.post(
  '/connectors/:connectorId/health-check',
  authorize('connector.health'),
  validateRequest({
    params: {
      connectorId: { type: 'string', required: true }
    },
    body: {
      includeLive: { type: 'boolean', required: false }
    }
  }),
  (req, res, next) => connectorController.runHealthCheck(req, res, next)
);

// 获取健康历史
router.get(
  '/connectors/:connectorId/health-history',
  authorize('connector.read'),
  validateRequest({
    params: {
      connectorId: { type: 'string', required: true }
    },
    query: {
      hours: { type: 'number', required: false }
    }
  }),
  (req, res, next) => connectorController.getHealthHistory(req, res, next)
);

// 获取变更提案
router.get(
  '/connectors/:connectorId/change-proposals',
  authorize('connector.read'),
  validateRequest({
    params: {
      connectorId: { type: 'string', required: true }
    },
    query: {
      status: { type: 'string', required: false }
    }
  }),
  (req, res, next) => connectorController.listChangeProposals(req, res, next)
);

// 批准提案
router.post(
  '/connectors/:connectorId/change-proposals/:proposalId/approve',
  authorize('connector.approve'),
  validateRequest({
    params: {
      connectorId: { type: 'string', required: true },
      proposalId: { type: 'string', required: true }
    },
    body: {
      reason: { type: 'string', required: false }
    }
  }),
  (req, res, next) => connectorController.approveProposal(req, res, next)
);

// 拒绝提案
router.post(
  '/connectors/:connectorId/change-proposals/:proposalId/reject',
  authorize('connector.approve'),
  validateRequest({
    params: {
      connectorId: { type: 'string', required: true },
      proposalId: { type: 'string', required: true }
    },
    body: {
      reason: { type: 'string', required: true }
    }
  }),
  (req, res, next) => connectorController.rejectProposal(req, res, next)
);

export default router;
```

---

## 6. 错误处理规范

### 6.1 错误类型定义

```typescript
// types/errors.ts
export class ApiError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(statusCode: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.name = 'ApiError';
  }
}

export class ValidationError extends ApiError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(400, 'VALIDATION_ERROR', message, details);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends ApiError {
  constructor(resource: string) {
    super(404, 'NOT_FOUND', `${resource}不存在`);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends ApiError {
  constructor(message: string) {
    super(409, 'CONFLICT', message);
    this.name = 'ConflictError';
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message: string = '未授权操作') {
    super(401, 'UNAUTHORIZED', message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends ApiError {
  constructor(message: string = '无权访问') {
    super(403, 'FORBIDDEN', message);
    this.name = 'ForbiddenError';
  }
}
```

### 6.2 全局错误处理中间件

```typescript
// middleware/errorHandler.ts
import { Request, Response, NextFunction } from 'express';
import { ApiError } from '../types/errors';

export const errorHandler = (
  error: Error,
  req: Request,
  res: Response,
  next: NextFunction
) => {
  // 记录错误日志
  console.error(`[ERROR] ${req.method} ${req.path}:`, error);

  // API 错误
  if (error instanceof ApiError) {
    return res.status(error.statusCode).json({
      error: {
        code: error.code,
        message: error.message,
        details: error.details
      }
    });
  }

  // 数据库错误
  if (error.name === 'PrismaClientKnownRequestError') {
    const prismaError = error as any;
    
    switch (prismaError.code) {
      case 'P2002':
        return res.status(409).json({
          error: {
            code: 'DUPLICATE_ENTRY',
            message: '数据已存在',
            details: { field: prismaError.meta?.target }
          }
        });
      case 'P2025':
        return res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: '记录不存在'
          }
        });
      default:
        return res.status(500).json({
          error: {
            code: 'DATABASE_ERROR',
            message: '数据库操作失败'
          }
        });
    }
  }

  // 未知错误
  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: process.env.NODE_ENV === 'development' ? error.message : '服务器内部错误'
    }
  });
};
```

---

## 7. 认证和授权规范

### 7.1 JWT 认证中间件

```typescript
// middleware/auth.ts
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UnauthorizedError } from '../types/errors';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    username: string;
    roles: string[];
  };
}

export const authenticate = (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('缺少认证令牌');
    }

    const token = authHeader.substring(7);
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret') as any;

    req.user = {
      id: decoded.sub,
      username: decoded.username,
      roles: decoded.roles || []
    };

    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      next(new UnauthorizedError('无效的认证令牌'));
    } else {
      next(error);
    }
  }
};
```

### 7.2 权限授权中间件

```typescript
// middleware/authorization.ts
import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
import { ForbiddenError } from '../types/errors';

export const authorize = (requiredPermission: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new ForbiddenError('未认证'));
    }

    // 检查用户角色是否具有所需权限
    const userPermissions = getUserPermissions(req.user.roles);
    
    if (!userPermissions.includes(requiredPermission)) {
      return next(new ForbiddenError(`需要权限：${requiredPermission}`));
    }

    next();
  };
};

// 角色到权限的映射
const ROLE_PERMISSIONS: Record<string, string[]> = {
  admin: ['*'],
  editor: ['asset.read', 'asset.write', 'connector.read', 'connector.write'],
  viewer: ['asset.read', 'connector.read']
};

function getUserPermissions(roles: string[]): string[] {
  const permissions = new Set<string>();
  
  for (const role of roles) {
    const rolePerms = ROLE_PERMISSIONS[role] || [];
    rolePerms.forEach(perm => permissions.add(perm));
  }
  
  return Array.from(permissions);
}
```

---

## 8. 数据验证规范

### 8.1 请求验证中间件

```typescript
// middleware/validation.ts
import { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../types/errors';

interface ValidationRule {
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  required?: boolean;
  pattern?: RegExp;
  min?: number;
  max?: number;
  enum?: any[];
}

interface ValidationSchema {
  params?: Record<string, ValidationRule>;
  query?: Record<string, ValidationRule>;
  body?: Record<string, ValidationRule>;
}

export const validateRequest = (schema: ValidationSchema) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const errors: string[] = [];

    // 验证 params
    if (schema.params) {
      for (const [key, rule] of Object.entries(schema.params)) {
        const value = req.params[key];
        const error = validateValue(value, key, rule);
        if (error) errors.push(error);
      }
    }

    // 验证 query
    if (schema.query) {
      for (const [key, rule] of Object.entries(schema.query)) {
        const value = req.query[key];
        const error = validateValue(value, key, rule);
        if (error) errors.push(error);
      }
    }

    // 验证 body
    if (schema.body) {
      for (const [key, rule] of Object.entries(schema.body)) {
        const value = req.body[key];
        const error = validateValue(value, key, rule);
        if (error) errors.push(error);
      }
    }

    if (errors.length > 0) {
      return next(new ValidationError('请求参数验证失败', { errors }));
    }

    next();
  };
};

function validateValue(value: any, key: string, rule: ValidationRule): string | null {
  // 检查必填
  if (rule.required && (value === undefined || value === null || value === '')) {
    return `${key} 是必填字段`;
  }

  // 如果值不存在且非必填，跳过后续验证
  if (value === undefined || value === null) {
    return null;
  }

  // 检查类型
  if (typeof value !== rule.type) {
    return `${key} 必须是 ${rule.type} 类型`;
  }

  // 检查字符串模式
  if (rule.type === 'string' && rule.pattern && !rule.pattern.test(value)) {
    return `${key} 格式不正确`;
  }

  // 检查数字范围
  if (rule.type === 'number') {
    if (rule.min !== undefined && value < rule.min) {
      return `${key} 不能小于 ${rule.min}`;
    }
    if (rule.max !== undefined && value > rule.max) {
      return `${key} 不能大于 ${rule.max}`;
    }
  }

  // 检查枚举
  if (rule.enum && !rule.enum.includes(value)) {
    return `${key} 必须是以下值之一：${rule.enum.join(', ')}`;
  }

  return null;
}
```

---

## 9. 审计日志规范

### 9.1 审计日志中间件

```typescript
// middleware/auditLog.ts
import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';

export const auditLog = (action: string) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    const startTime = Date.now();
    
    // 捕获响应
    const originalJson = res.json.bind(res);
    let responseBody: any;
    
    res.json = (body: any) => {
      responseBody = body;
      return originalJson(body);
    };

    // 等待响应完成
    res.on('finish', async () => {
      const duration = Date.now() - startTime;
      
      const logEntry = {
        timestamp: new Date().toISOString(),
        action,
        userId: req.user?.id,
        username: req.user?.username,
        method: req.method,
        path: req.path,
        params: req.params,
        query: req.query,
        body: req.body,
        statusCode: res.statusCode,
        responseBody: res.statusCode >= 400 ? responseBody : undefined,
        duration
      };

      // 写入审计日志
      await writeAuditLog(logEntry);
    });

    next();
  };
};

async function writeAuditLog(logEntry: any) {
  // TODO: 写入数据库审计日志表
  console.log('[AUDIT]', JSON.stringify(logEntry));
}
```

---

## 10. 数据库迁移规范

### 10.1 Prisma Schema

```prisma
// prisma/schema.prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// 连接器元数据快照
model ConnectorMetadataSnapshot {
  id                 String   @id
  connectorVersionId String
  checkedAt          DateTime
  sourceDigest       String
  tablesJson         Json
  status             String
  errorMessage       String?
  durationMs         Int?
  createdBy          String
  createdAt          DateTime @default(now())

  @@index([connectorVersionId])
  @@index([checkedAt])
}

// 连接器健康快照
model ConnectorHealthSnapshot {
  id                 String   @id
  connectorVersionId String
  checkedAt          DateTime
  layer              String
  status             String
  latencyMs          Int?
  errorCode          String?
  errorMessage       String?
  evidenceRef        String
  createdBy          String
  createdAt          DateTime @default(now())

  @@index([connectorVersionId])
  @@index([checkedAt])
}

// 连接器变更提案
model ConnectorChangeProposal {
  id                    String    @id
  discoveryRunId        String
  connectorVersionId    String
  changeType            String
  affectedTablesJson    Json?
  beforeDigest          String
  afterDigest           String
  changeDetailsJson     Json?
  compatibilityResult   String
  compatibilityNotesJson Json?
  riskDelta             String
  riskNotesJson         Json?
  reviewStatus          String
  reviewedBy            String?
  reviewedAt            DateTime?
  reviewReason          String?
  createdDraftId        String?
  createdAt             DateTime  @default(now())
  updatedAt             DateTime  @updatedAt

  @@index([connectorVersionId])
  @@index([reviewStatus])
}

// Schema 校验运行
model SchemaValidationRun {
  id               String   @id
  draftId          String
  validatorVersion String
  checksJson       Json
  status           String
  errorsJson       Json
  warningsJson     Json
  suggestionsJson  Json
  durationMs       Int?
  createdBy        String
  createdAt        DateTime @default(now())

  @@index([draftId])
  @@index([createdAt])
}

// AI 任务运行记录
model AITaskRun {
  id                String    @id
  taskType          String
  inputJson         Json
  outputJson        Json?
  status            String
  modelVersion      String
  promptTokens      Int?
  completionTokens  Int?
  latencyMs         Int?
  createdBy         String
  createdAt         DateTime  @default(now())
  completedAt       DateTime?

  @@index([taskType])
  @@index([status])
  @@index([createdAt])
}
```

### 10.2 迁移脚本

```bash
# 创建迁移
npx prisma migrate dev --name add_connector_tables

# 应用迁移
npx prisma migrate deploy

# 重置数据库（开发环境）
npx prisma migrate reset
```

---

## 总结

本规范涵盖了后端开发的所有原子级细节：

1. ✅ 项目结构（控制器/服务/仓储分层）
2. ✅ 控制器实现（请求处理、参数验证）
3. ✅ 服务层实现（业务逻辑、事务管理）
4. ✅ 数据访问层（Prisma ORM、Repository 模式）
5. ✅ 路由定义（RESTful API、中间件链）
6. ✅ 错误处理（统一错误类型、全局错误处理）
7. ✅ 认证授权（JWT、RBAC）
8. ✅ 数据验证（请求参数验证）
9. ✅ 审计日志（操作记录）
10. ✅ 数据库迁移（Prisma Schema、迁移脚本）

开发者可以直接基于本规范进行后端开发。
