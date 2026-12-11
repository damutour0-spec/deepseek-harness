# EAAGP-001 前端开发规范（原子级）

- 状态：**DRAFT**，待评审
- 适用范围：Connector Studio + Schema Studio（第一阶段）
- 技术栈：React 18 + TypeScript + Ant Design 5 + Zustand + React Query

---

## 1. 文件目录结构

```
console/src/
├── components/
│   └── studios/
│       ├── shared/                          # 共享组件
│       │   ├── AssetBrowser.tsx             # 资产浏览器
│       │   ├── DraftEditor.tsx              # 草稿编辑器
│       │   ├── ValidationPanel.tsx          # 校验面板
│       │   ├── StatusTag.tsx                # 状态标签
│       │   ├── Metrics.tsx                  # 指标卡片
│       │   ├── PageHeading.tsx              # 页面标题
│       │   └── StudioBoundary.tsx           # Studio 边界提示
│       │
│       ├── connector/                       # Connector Studio
│       │   ├── ConnectorStudio.tsx          # 主组件
│       │   ├── tabs/
│       │   │   ├── ConnectionConfigTab.tsx  # 连接配置 Tab
│       │   │   ├── MetadataSyncTab.tsx      # 元数据抓取 Tab
│       │   │   ├── HealthCheckTab.tsx       # 健康检查 Tab
│       │   │   ├── ChangeProposalTab.tsx    # 变更提案 Tab
│       │   │   └── VersionHistoryTab.tsx    # 版本历史 Tab
│       │   ├── components/
│       │   │   ├── ConnectionForm.tsx       # 连接表单
│       │   │   ├── TestConnectionButton.tsx # 测试连接按钮
│       │   │   ├── MetadataTable.tsx        # 元数据表格
│       │   │   ├── HealthSnapshotList.tsx   # 健康快照列表
│       │   │   ├── ProposalDetail.tsx       # 提案详情
│       │   │   └── ProposalActions.tsx      # 提案操作
│       │   ├── hooks/
│       │   │   ├── useConnector.ts          # Connector 数据 Hook
│       │   │   ├── useMetadataSync.ts       # 元数据同步 Hook
│       │   │   ├── useHealthCheck.ts        # 健康检查 Hook
│       │   │   └── useChangeProposals.ts    # 变更提案 Hook
│       │   ├── store/
│       │   │   └── connectorStore.ts        # Zustand Store
│       │   ├── api/
│       │   │   └── connectorApi.ts          # API 调用层
│       │   ├── types/
│       │   │   └── connector.ts             # 类型定义
│       │   └── utils/
│       │       ├── validators.ts            # 表单验证
│       │       └── formatters.ts            # 数据格式化
│       │
│       └── schema/                          # Schema Studio
│           ├── SchemaStudio.tsx             # 主组件
│           ├── tabs/
│           │   ├── MetadataSourceTab.tsx    # 元数据来源 Tab
│           │   ├── VisualEditorTab.tsx      # 可视化编辑 Tab
│           │   ├── JsonEditorTab.tsx        # JSON 编辑 Tab
│           │   ├── ValidationTab.tsx        # 校验 Tab
│           │   └── VersionHistoryTab.tsx    # 版本历史 Tab
│           ├── components/
│           │   ├── SourceSelector.tsx       # 来源选择器
│           │   ├── ConnectorImporter.tsx    # Connector 导入器
│           │   ├── FileImporter.tsx         # 文件导入器
│           │   ├── AIGenerator.tsx          # AI 生成器
│           │   ├── VisualSchemaEditor.tsx   # 可视化编辑器
│           │   ├── JsonSchemaEditor.tsx     # JSON 编辑器
│           │   ├── FieldEditor.tsx          # 字段编辑器
│           │   ├── MappingPreview.tsx       # 映射预览
│           │   └── ValidationResult.tsx     # 校验结果
│           ├── hooks/
│           │   ├── useSchema.ts             # Schema 数据 Hook
│           │   ├── useMetadataImport.ts     # 元数据导入 Hook
│           │   ├── useSchemaValidation.ts   # Schema 校验 Hook
│           │   └── useAIAssist.ts           # AI 辅助 Hook
│           ├── store/
│           │   └── schemaStore.ts           # Zustand Store
│           ├── api/
│           │   └── schemaApi.ts             # API 调用层
│           ├── types/
│           │   └── schema.ts                # 类型定义
│           └── utils/
│               ├── schemaValidators.ts      # Schema 验证
│               └── typeMapping.ts           # 类型映射规则
│
├── api/
│   ├── client.ts                            # HTTP 客户端
│   ├── endpoints.ts                         # 端点定义
│   └── interceptors.ts                      # 拦截器
│
├── hooks/
│   ├── useFetch.ts                          # 数据获取 Hook
│   ├── useMutation.ts                       # 数据变更 Hook
│   └── useNotification.ts                   # 通知 Hook
│
├── store/
│   ├── authStore.ts                         # 认证状态
│   └── appStore.ts                          # 应用状态
│
├── types/
│   ├── api.ts                               # API 类型
│   ├── asset.ts                             # 资产类型
│   └── common.ts                            # 通用类型
│
└── utils/
    ├── formatters.ts                        # 格式化工具
    ├── validators.ts                        # 验证工具
    └── constants.ts                         # 常量定义
```

---

## 2. 组件设计规范

### 2.1 组件结构模板

```typescript
// ConnectorStudio.tsx
import { FC, useState } from 'react';
import { Tabs, message } from 'antd';
import { useConnectorStore } from './store/connectorStore';
import { ConnectionConfigTab } from './tabs/ConnectionConfigTab';
import { MetadataSyncTab } from './tabs/MetadataSyncTab';
import { HealthCheckTab } from './tabs/HealthCheckTab';
import { ChangeProposalTab } from './tabs/ChangeProposalTab';
import { AssetBrowser } from '../shared/AssetBrowser';
import { PageHeading } from '../shared/PageHeading';
import { Metrics } from '../shared/Metrics';

export const ConnectorStudio: FC = () => {
  const [activeTab, setActiveTab] = useState('connection');
  const store = useConnectorStore();

  const handleTabChange = (key: string) => {
    setActiveTab(key);
  };

  const handleSave = async () => {
    try {
      await store.saveDraft();
      message.success('草稿已保存');
    } catch (error) {
      message.error(`保存失败：${error.message}`);
    }
  };

  const handleFreeze = async (version: string) => {
    try {
      await store.freezeVersion(version);
      message.success(`版本 ${version} 已冻结`);
    } catch (error) {
      message.error(`冻结失败：${error.message}`);
    }
  };

  return (
    <div className="connector-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="CONNECTOR / DATABASE INTEGRATION"
        title="Connector Studio"
        description="管理数据库连接、元数据抓取、健康检查和变更提案"
        action="新建连接器"
        onAction={store.createConnector}
      />

      <Metrics items={[
        { label: '连接器数量', value: String(store.connectors.length) },
        { label: '当前 Draft', value: store.activeDraft ? `rev.${store.activeDraft.revision}` : '—' },
        { label: '健康状态', value: store.healthStatus || '未检查' },
        { label: '待评审提案', value: String(store.pendingProposals.length) }
      ]} />

      <div className="studio-layout">
        <AssetBrowser
          kind="Connector"
          assets={store.connectors}
          activeAsset={store.activeConnector}
          drafts={store.drafts}
          activeDraft={store.activeDraft}
          onAsset={store.selectConnector}
          onDraft={store.selectDraft}
          onCreateAsset={store.createConnector}
          onCreateDraft={store.createDraft}
          busy={store.busy}
        />

        <div className="studio-editor">
          <Tabs activeKey={activeTab} onChange={handleTabChange}>
            <Tabs.TabPane tab="连接配置" key="connection">
              <ConnectionConfigTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="元数据抓取" key="metadata">
              <MetadataSyncTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="健康检查" key="health">
              <HealthCheckTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="变更提案" key="proposals">
              <ChangeProposalTab />
            </Tabs.TabPane>
          </Tabs>

          <div className="studio-actions">
            <button onClick={handleSave} disabled={store.busy}>
              保存草稿
            </button>
            <button onClick={() => handleFreeze('1.0.0')} disabled={store.busy}>
              冻结版本
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
```

### 2.2 Props 接口设计规范

```typescript
// ✅ 正确：明确的 Props 接口
interface ConnectionFormProps {
  config: ConnectorConfig;
  onChange: (config: ConnectorConfig) => void;
  onTest: () => Promise<TestResult>;
  testResult?: TestResult;
  loading?: boolean;
  disabled?: boolean;
  error?: string;
}

// ✅ 正确：使用泛型
interface DataTableProps<T> {
  data: T[];
  columns: ColumnDef<T>[];
  loading?: boolean;
  onRowClick?: (row: T) => void;
  pagination?: PaginationConfig;
}

// ❌ 错误：使用 any
interface BadProps {
  data: any;
  onChange: any;
}

// ❌ 错误：Props 过多（应该拆分组件）
interface TooManyProps {
  // 超过 10 个 props 时考虑拆分
  field1: string;
  field2: string;
  // ... 15 more fields
}
```

### 2.3 状态管理规范（Zustand）

```typescript
// connectorStore.ts
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { connectorApi } from '../api/connectorApi';
import type { Connector, ConnectorDraft, MetadataSnapshot } from '../types/connector';

interface ConnectorState {
  // 数据
  connectors: Connector[];
  activeConnector: Connector | null;
  drafts: ConnectorDraft[];
  activeDraft: ConnectorDraft | null;
  metadataSnapshots: MetadataSnapshot[];
  
  // UI 状态
  busy: boolean;
  error: string | null;
  selectedTab: string;
  
  // 操作
  loadConnectors: () => Promise<void>;
  selectConnector: (id: string) => void;
  createConnector: () => Promise<void>;
  createDraft: () => Promise<void>;
  saveDraft: () => Promise<void>;
  freezeVersion: (version: string) => Promise<void>;
  testConnection: () => Promise<TestResult>;
  syncMetadata: () => Promise<MetadataSnapshot>;
}

export const useConnectorStore = create<ConnectorState>()(
  immer((set, get) => ({
    // 初始状态
    connectors: [],
    activeConnector: null,
    drafts: [],
    activeDraft: null,
    metadataSnapshots: [],
    busy: false,
    error: null,
    selectedTab: 'connection',
    
    // 加载连接器列表
    loadConnectors: async () => {
      set((state) => { state.busy = true; state.error = null; });
      try {
        const connectors = await connectorApi.list();
        set((state) => {
          state.connectors = connectors;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 选择连接器
    selectConnector: (id: string) => {
      const connector = get().connectors.find(c => c.id === id);
      set((state) => {
        state.activeConnector = connector || null;
      });
    },
    
    // 创建连接器
    createConnector: async () => {
      set((state) => { state.busy = true; });
      try {
        const connector = await connectorApi.create({
          name: `connector.new-${Date.now()}`,
          kind: 'Connector',
          connectorType: 'database'
        });
        set((state) => {
          state.connectors.push(connector);
          state.activeConnector = connector;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 保存草稿
    saveDraft: async () => {
      const { activeDraft } = get();
      if (!activeDraft) return;
      
      set((state) => { state.busy = true; });
      try {
        const updated = await connectorApi.updateDraft(activeDraft.id, activeDraft);
        set((state) => {
          state.activeDraft = updated;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 冻结版本
    freezeVersion: async (version: string) => {
      const { activeDraft } = get();
      if (!activeDraft) return;
      
      set((state) => { state.busy = true; });
      try {
        const versionData = await connectorApi.freezeVersion(activeDraft.id, version);
        set((state) => {
          state.busy = false;
        });
        return versionData;
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 测试连接
    testConnection: async () => {
      const { activeConnector } = get();
      if (!activeConnector) throw new Error('未选择连接器');
      
      set((state) => { state.busy = true; });
      try {
        const result = await connectorApi.testConnection(activeConnector.id);
        set((state) => { state.busy = false; });
        return result;
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
        throw error;
      }
    },
    
    // 同步元数据
    syncMetadata: async () => {
      const { activeConnector } = get();
      if (!activeConnector) throw new Error('未选择连接器');
      
      set((state) => { state.busy = true; });
      try {
        const snapshot = await connectorApi.syncMetadata(activeConnector.id);
        set((state) => {
          state.metadataSnapshots.push(snapshot);
          state.busy = false;
        });
        return snapshot;
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
        throw error;
      }
    }
  }))
);
```

---

## 3. API 调用层规范

### 3.1 HTTP 客户端封装

```typescript
// api/client.ts
import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import { message } from 'antd';

class ApiClient {
  private client: AxiosInstance;

  constructor() {
    this.client = axios.create({
      baseURL: '/api/v1',
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json'
      }
    });

    // 请求拦截器
    this.client.interceptors.request.use(
      (config) => {
        // 添加认证 token
        const token = localStorage.getItem('auth_token');
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
      },
      (error) => Promise.reject(error)
    );

    // 响应拦截器
    this.client.interceptors.response.use(
      (response) => response,
      (error) => {
        if (error.response) {
          const { status, data } = error.response;
          
          // 统一错误处理
          switch (status) {
            case 401:
              message.error('未授权，请重新登录');
              // 跳转到登录页
              window.location.href = '/login';
              break;
            case 403:
              message.error('无权执行此操作');
              break;
            case 404:
              message.error('资源不存在');
              break;
            case 409:
              message.error(`冲突：${data.message || '数据已被修改'}`);
              break;
            case 500:
              message.error('服务器错误，请稍后重试');
              break;
            default:
              message.error(data.message || '请求失败');
          }
        } else if (error.request) {
          message.error('网络错误，请检查连接');
        }
        
        return Promise.reject(error);
      }
    );
  }

  async get<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
    const response: AxiosResponse<T> = await this.client.get(url, config);
    return response.data;
  }

  async post<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
    const response: AxiosResponse<T> = await this.client.post(url, data, config);
    return response.data;
  }

  async put<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
    const response: AxiosResponse<T> = await this.client.put(url, data, config);
    return response.data;
  }

  async patch<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
    const response: AxiosResponse<T> = await this.client.patch(url, data, config);
    return response.data;
  }

  async delete<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
    const response: AxiosResponse<T> = await this.client.delete(url, config);
    return response.data;
  }
}

export const apiClient = new ApiClient();
```

### 3.2 API 调用层实现

```typescript
// connector/api/connectorApi.ts
import { apiClient } from '../../../api/client';
import type { Connector, ConnectorDraft, MetadataSnapshot, HealthSnapshot, ChangeProposal } from '../types/connector';

export const connectorApi = {
  // 列表
  list: async (): Promise<Connector[]> => {
    return apiClient.get<Connector[]>('/assets?kind=Connector');
  },

  // 详情
  get: async (id: string): Promise<Connector> => {
    return apiClient.get<Connector>(`/assets/${encodeURIComponent(id)}`);
  },

  // 创建
  create: async (data: Partial<Connector>): Promise<Connector> => {
    return apiClient.post<Connector>('/assets', data);
  },

  // 更新草稿
  updateDraft: async (draftId: string, data: Partial<ConnectorDraft>): Promise<ConnectorDraft> => {
    return apiClient.patch<ConnectorDraft>(`/assets/drafts/${encodeURIComponent(draftId)}`, data);
  },

  // 冻结版本
  freezeVersion: async (draftId: string, version: string): Promise<{ versionId: string; contentDigest: string }> => {
    return apiClient.post(`/assets/drafts/${encodeURIComponent(draftId)}/freeze`, { version });
  },

  // 测试连接
  testConnection: async (connectorId: string): Promise<{ success: boolean; latencyMs: number; databaseVersion: string }> => {
    return apiClient.post(`/connectors/${encodeURIComponent(connectorId)}/test-connection`);
  },

  // 同步元数据
  syncMetadata: async (connectorId: string): Promise<MetadataSnapshot> => {
    return apiClient.post(`/connectors/${encodeURIComponent(connectorId)}/metadata-sync`);
  },

  // 获取元数据快照列表
  listMetadataSnapshots: async (connectorId: string): Promise<MetadataSnapshot[]> => {
    return apiClient.get(`/connectors/${encodeURIComponent(connectorId)}/metadata-snapshots`);
  },

  // 对比快照
  diffMetadataSnapshots: async (connectorId: string, fromId: string, toId: string): Promise<{ added: any[]; removed: any[]; modified: any[] }> => {
    return apiClient.get(`/connectors/${encodeURIComponent(connectorId)}/metadata-diff`, {
      params: { from: fromId, to: toId }
    });
  },

  // 健康检查
  runHealthCheck: async (connectorId: string, includeLive: boolean = false): Promise<{ snapshots: HealthSnapshot[] }> => {
    return apiClient.post(`/connectors/${encodeURIComponent(connectorId)}/health-check`, { includeLive });
  },

  // 获取健康历史
  getHealthHistory: async (connectorId: string, hours: number = 24): Promise<any> => {
    return apiClient.get(`/connectors/${encodeURIComponent(connectorId)}/health-history`, {
      params: { hours }
    });
  },

  // 获取变更提案
  listChangeProposals: async (connectorId: string, status?: string): Promise<ChangeProposal[]> => {
    return apiClient.get(`/connectors/${encodeURIComponent(connectorId)}/change-proposals`, {
      params: { status }
    });
  },

  // 批准提案
  approveProposal: async (connectorId: string, proposalId: string, reason?: string): Promise<{ draftId: string }> => {
    return apiClient.post(`/connectors/${encodeURIComponent(connectorId)}/change-proposals/${encodeURIComponent(proposalId)}/approve`, { reason });
  },

  // 拒绝提案
  rejectProposal: async (connectorId: string, proposalId: string, reason: string): Promise<void> => {
    return apiClient.post(`/connectors/${encodeURIComponent(connectorId)}/change-proposals/${encodeURIComponent(proposalId)}/reject`, { reason });
  }
};
```

---

## 4. 类型定义规范

### 4.1 Connector 类型

```typescript
// connector/types/connector.ts

export type ConnectorType = 'database' | 'api' | 'service';
export type DatabaseType = 'mysql' | 'postgresql' | 'oracle' | 'sqlserver';
export type HealthLayer = 'config' | 'connectivity' | 'auth' | 'capability' | 'live';
export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy';
export type RiskLevel = 'low' | 'medium' | 'high';
export type ProposalStatus = 'pending' | 'approved' | 'rejected' | 'deferred';

export interface Connector {
  id: string;
  kind: 'Connector';
  name: string;
  connectorType: ConnectorType;
  
  // 连接配置
  endpointRef: string;
  secretRef: string;
  databaseConfig?: DatabaseConfig;
  
  // 元数据配置
  metadataConfig?: MetadataConfig;
  
  // 健康策略
  healthPolicy: HealthPolicy;
  
  // 资产通用字段
  tenantId: string;
  owner: string;
  status: 'draft' | 'active' | 'deprecated';
  currentVersion: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DatabaseConfig {
  type: DatabaseType;
  host: string;
  port: number;
  database: string;
  schema?: string;
}

export interface MetadataConfig {
  autoSync: boolean;
  syncIntervalMinutes: number;
  includeTables: string[];
  excludeTables: string[];
  lastSyncAt?: string;
  lastSyncDigest?: string;
}

export interface HealthPolicy {
  checkInterval: string;
  timeoutMs: number;
  requiredLayers: HealthLayer[];
}

export interface ConnectorDraft {
  id: string;
  assetId: string;
  revision: number;
  content: Partial<Connector>;
  updatedAt: string;
  updatedBy: string;
}

export interface MetadataSnapshot {
  id: string;
  connectorVersionId: string;
  checkedAt: string;
  sourceDigest: string;
  tables: TableMetadata[];
  status: 'completed' | 'failed';
  errorMessage?: string;
  durationMs: number;
  createdBy: string;
  createdAt: string;
}

export interface TableMetadata {
  tableName: string;
  tableType: 'TABLE' | 'VIEW';
  columns: ColumnMetadata[];
  primaryKeys: string[];
  foreignKeys: ForeignKeyMetadata[];
  indexes: IndexMetadata[];
  rowCount?: number;
  comment?: string;
}

export interface ColumnMetadata {
  columnName: string;
  dataType: string;
  maxLength?: number;
  precision?: number;
  scale?: number;
  isNullable: boolean;
  defaultValue?: string;
  isPrimaryKey: boolean;
  isAutoIncrement: boolean;
  comment?: string;
}

export interface ForeignKeyMetadata {
  constraintName: string;
  columnName: string;
  referencedTable: string;
  referencedColumn: string;
  onDelete: 'CASCADE' | 'SET NULL' | 'RESTRICT' | 'NO ACTION';
  onUpdate: 'CASCADE' | 'SET NULL' | 'RESTRICT' | 'NO ACTION';
}

export interface IndexMetadata {
  indexName: string;
  columns: string[];
  isUnique: boolean;
  indexType: 'BTREE' | 'HASH' | 'FULLTEXT';
}

export interface HealthSnapshot {
  id: string;
  connectorVersionId: string;
  checkedAt: string;
  layer: HealthLayer;
  status: HealthStatus;
  latencyMs?: number;
  errorCode?: string;
  errorMessage?: string;
  evidenceRef: string;
  createdBy: string;
  createdAt: string;
}

export interface ChangeProposal {
  id: string;
  discoveryRunId: string;
  connectorVersionId: string;
  changeType: string;
  affectedTables: string[];
  beforeDigest: string;
  afterDigest: string;
  changeDetails: {
    added?: TableMetadata[];
    removed?: TableMetadata[];
    modified?: any[];
  };
  compatibilityResult: 'compatible' | 'partially-compatible' | 'incompatible';
  compatibilityNotes: string[];
  riskDelta: RiskLevel;
  riskNotes: string[];
  reviewStatus: ProposalStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewReason?: string;
  createdDraftId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TestResult {
  success: boolean;
  latencyMs: number;
  databaseVersion?: string;
  tableCount?: number;
  errorMessage?: string;
}
```

---

## 5. 表单验证规范

### 5.1 验证规则定义

```typescript
// connector/utils/validators.ts
import { Rule } from 'antd/es/form';

export const connectionValidators = {
  name: [
    { required: true, message: '请输入连接器名称' },
    { pattern: /^[a-z0-9.-]+$/, message: '名称只能包含小写字母、数字、点和连字符' },
    { max: 128, message: '名称不能超过 128 个字符' }
  ] as Rule[],

  host: [
    { required: true, message: '请输入主机地址' },
    { pattern: /^[a-zA-Z0-9.-]+$/, message: '主机地址格式不正确' }
  ] as Rule[],

  port: [
    { required: true, message: '请输入端口号' },
    { type: 'number', min: 1, max: 65535, message: '端口号必须在 1-65535 之间' }
  ] as Rule[],

  database: [
    { required: true, message: '请输入数据库名' },
    { pattern: /^[a-zA-Z0-9_]+$/, message: '数据库名只能包含字母、数字和下划线' }
  ] as Rule[],

  username: [
    { required: true, message: '请输入用户名' },
    { max: 128, message: '用户名不能超过 128 个字符' }
  ] as Rule[],

  password: [
    { required: true, message: '请输入密码' },
    { min: 8, message: '密码至少 8 个字符' }
  ] as Rule[]
};

export const metadataValidators = {
  syncInterval: [
    { required: true, message: '请输入同步间隔' },
    { type: 'number', min: 1, message: '同步间隔至少 1 分钟' }
  ] as Rule[],

  tableFilter: [
    { 
      validator: (_, value) => {
        if (!value) return Promise.resolve();
        const tables = value.split(',').map(t => t.trim());
        if (tables.some(t => !/^[a-zA-Z0-9_*?]+$/.test(t))) {
          return Promise.reject('表名只能包含字母、数字、下划线和通配符');
        }
        return Promise.resolve();
      }
    }
  ] as Rule[]
};
```

### 5.2 表单组件实现

```typescript
// connector/components/ConnectionForm.tsx
import { FC } from 'react';
import { Form, Input, Select, Button, message } from 'antd';
import { connectionValidators } from '../utils/validators';
import { useConnectorStore } from '../store/connectorStore';

interface ConnectionFormProps {
  config: ConnectorConfig;
  onChange: (config: ConnectorConfig) => void;
}

export const ConnectionForm: FC<ConnectionFormProps> = ({ config, onChange }) => {
  const [form] = Form.useForm();
  const store = useConnectorStore();

  const handleTest = async () => {
    try {
      await form.validateFields();
      const result = await store.testConnection();
      if (result.success) {
        message.success(`连接成功，延迟 ${result.latencyMs}ms`);
      } else {
        message.error(`连接失败：${result.errorMessage}`);
      }
    } catch (error) {
      message.error('表单验证失败');
    }
  };

  return (
    <Form
      form={form}
      layout="vertical"
      initialValues={config}
      onValuesChange={(_, values) => onChange(values)}
    >
      <Form.Item label="连接器名称" name="name" rules={connectionValidators.name}>
        <Input placeholder="connector.db.production" />
      </Form.Item>

      <Form.Item label="数据库类型" name={['databaseConfig', 'type']} rules={[{ required: true }]}>
        <Select>
          <Select.Option value="mysql">MySQL</Select.Option>
          <Select.Option value="postgresql">PostgreSQL</Select.Option>
          <Select.Option value="oracle">Oracle</Select.Option>
          <Select.Option value="sqlserver">SQL Server</Select.Option>
        </Select>
      </Form.Item>

      <Form.Item label="主机" name={['databaseConfig', 'host']} rules={connectionValidators.host}>
        <Input placeholder="192.168.1.100" />
      </Form.Item>

      <Form.Item label="端口" name={['databaseConfig', 'port']} rules={connectionValidators.port}>
        <Input type="number" placeholder="3306" />
      </Form.Item>

      <Form.Item label="数据库名" name={['databaseConfig', 'database']} rules={connectionValidators.database}>
        <Input placeholder="production_db" />
      </Form.Item>

      <Form.Item label="用户名" name={['databaseConfig', 'username']} rules={connectionValidators.username}>
        <Input placeholder="admin" />
      </Form.Item>

      <Form.Item label="密码" name={['databaseConfig', 'password']} rules={connectionValidators.password}>
        <Input.Password placeholder="••••••••" />
      </Form.Item>

      <Button onClick={handleTest} loading={store.busy}>
        测试连接
      </Button>
    </Form>
  );
};
```

---

## 6. 错误处理规范

### 6.1 错误类型定义

```typescript
// types/api.ts
export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export class ApiClientError extends Error {
  code: string;
  details?: Record<string, unknown>;

  constructor(error: ApiError) {
    super(error.message);
    this.code = error.code;
    this.details = error.details;
  }
}

// 错误码映射
export const ERROR_MESSAGES: Record<string, string> = {
  'ASSET_NOT_FOUND': '资产不存在',
  'ASSET_REVISION_CONFLICT': '数据已被修改，请刷新后重试',
  'CONNECTOR_TEST_FAILED': '连接测试失败',
  'METADATA_SYNC_FAILED': '元数据同步失败',
  'VALIDATION_FAILED': '校验失败',
  'UNAUTHORIZED': '未授权操作',
  'FORBIDDEN': '无权访问'
};
```

### 6.2 错误处理 Hook

```typescript
// hooks/useApiError.ts
import { useState, useCallback } from 'react';
import { message } from 'antd';
import { ApiClientError, ERROR_MESSAGES } from '../types/api';

export const useApiError = () => {
  const [error, setError] = useState<ApiClientError | null>(null);

  const handleError = useCallback((err: unknown) => {
    if (err instanceof ApiClientError) {
      setError(err);
      const userMessage = ERROR_MESSAGES[err.code] || err.message;
      message.error(userMessage);
    } else if (err instanceof Error) {
      message.error(err.message);
    } else {
      message.error('未知错误');
    }
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  return { error, handleError, clearError };
};
```

---

## 7. 加载状态规范

### 7.1 Loading 组件

```typescript
// components/shared/Loading.tsx
import { FC } from 'react';
import { Spin, Skeleton } from 'antd';

interface LoadingProps {
  type?: 'spinner' | 'skeleton';
  rows?: number;
}

export const Loading: FC<LoadingProps> = ({ type = 'spinner', rows = 3 }) => {
  if (type === 'skeleton') {
    return <Skeleton active paragraph={{ rows }} />;
  }
  
  return (
    <div style={{ textAlign: 'center', padding: '40px' }}>
      <Spin size="large" />
    </div>
  );
};
```

### 7.2 异步加载 Hook

```typescript
// hooks/useAsync.ts
import { useState, useEffect, useCallback } from 'react';

interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
}

export const useAsync = <T,>(asyncFunction: () => Promise<T>) => {
  const [state, setState] = useState<AsyncState<T>>({
    data: null,
    loading: false,
    error: null
  });

  const execute = useCallback(async () => {
    setState({ data: null, loading: true, error: null });
    try {
      const data = await asyncFunction();
      setState({ data, loading: false, error: null });
      return data;
    } catch (error) {
      setState({ data: null, loading: false, error });
      throw error;
    }
  }, [asyncFunction]);

  return { ...state, execute };
};
```

---

## 8. 响应式设计规范

### 8.1 断点定义

```typescript
// utils/constants.ts
export const BREAKPOINTS = {
  mobile: 576,
  tablet: 768,
  desktop: 992,
  largeDesktop: 1200
};

export const MEDIA_QUERIES = {
  mobile: `@media (max-width: ${BREAKPOINTS.mobile}px)`,
  tablet: `@media (max-width: ${BREAKPOINTS.tablet}px)`,
  desktop: `@media (min-width: ${BREAKPOINTS.desktop}px)`,
  largeDesktop: `@media (min-width: ${BREAKPOINTS.largeDesktop}px)`
};
```

### 8.2 响应式布局

```css
/* styles/studio.css */
.studio-layout {
  display: grid;
  grid-template-columns: 300px 1fr;
  gap: 16px;
}

@media (max-width: 768px) {
  .studio-layout {
    grid-template-columns: 1fr;
  }
}

.studio-editor {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.studio-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

@media (max-width: 576px) {
  .studio-actions {
    flex-direction: column;
  }
  
  .studio-actions button {
    width: 100%;
  }
}
```

---

## 9. 无障碍设计规范

### 9.1 ARIA 标签

```typescript
// ✅ 正确：使用 aria-label
<button aria-label="保存草稿" onClick={handleSave}>
  <SaveIcon />
</button>

// ✅ 正确：使用 aria-describedby
<input 
  id="host-input"
  aria-describedby="host-help"
  placeholder="192.168.1.100"
/>
<span id="host-help">请输入数据库主机地址</span>

// ❌ 错误：缺少无障碍支持
<button onClick={handleSave}>
  <SaveIcon />
</button>
```

### 9.2 键盘导航

```typescript
// ✅ 正确：支持键盘操作
<div 
  role="tablist"
  onKeyDown={(e) => {
    if (e.key === 'ArrowLeft') selectPreviousTab();
    if (e.key === 'ArrowRight') selectNextTab();
  }}
>
  <button role="tab" aria-selected={activeTab === 'connection'}>
    连接配置
  </button>
  <button role="tab" aria-selected={activeTab === 'metadata'}>
    元数据抓取
  </button>
</div>
```

---

## 10. 测试规范

### 10.1 单元测试

```typescript
// connector/__tests__/ConnectionForm.test.tsx
import { render, screen, fireEvent } from '@testing-library/react';
import { ConnectionForm } from '../components/ConnectionForm';
import { useConnectorStore } from '../store/connectorStore';

jest.mock('../store/connectorStore');

describe('ConnectionForm', () => {
  const mockOnChange = jest.fn();
  const mockConfig = {
    name: 'test-connector',
    databaseConfig: {
      type: 'mysql',
      host: 'localhost',
      port: 3306,
      database: 'test'
    }
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (useConnectorStore as jest.Mock).mockReturnValue({
      busy: false,
      testConnection: jest.fn()
    });
  });

  it('renders form fields', () => {
    render(<ConnectionForm config={mockConfig} onChange={mockOnChange} />);
    
    expect(screen.getByLabelText(/连接器名称/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/主机/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/端口/i)).toBeInTheDocument();
  });

  it('calls onChange when field value changes', () => {
    render(<ConnectionForm config={mockConfig} onChange={mockOnChange} />);
    
    const nameInput = screen.getByLabelText(/连接器名称/i);
    fireEvent.change(nameInput, { target: { value: 'new-name' } });
    
    expect(mockOnChange).toHaveBeenCalled();
  });

  it('validates required fields', async () => {
    render(<ConnectionForm config={{}} onChange={mockOnChange} />);
    
    const submitButton = screen.getByText(/测试连接/i);
    fireEvent.click(submitButton);
    
    expect(await screen.findByText(/请输入连接器名称/i)).toBeInTheDocument();
  });
});
```

### 10.2 集成测试

```typescript
// connector/__tests__/ConnectorStudio.integration.test.tsx
import { render, screen, waitFor } from '@testing-library/react';
import { ConnectorStudio } from '../ConnectorStudio';
import { connectorApi } from '../api/connectorApi';

jest.mock('../api/connectorApi');

describe('ConnectorStudio Integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('loads and displays connectors', async () => {
    (connectorApi.list as jest.Mock).mockResolvedValue([
      { id: 'conn-1', name: 'Production DB', status: 'active' },
      { id: 'conn-2', name: 'Staging DB', status: 'draft' }
    ]);

    render(<ConnectorStudio />);

    await waitFor(() => {
      expect(screen.getByText('Production DB')).toBeInTheDocument();
      expect(screen.getByText('Staging DB')).toBeInTheDocument();
    });
  });

  it('creates a new connector', async () => {
    (connectorApi.create as jest.Mock).mockResolvedValue({
      id: 'conn-new',
      name: 'connector.new-123',
      status: 'draft'
    });

    render(<ConnectorStudio />);

    const createButton = screen.getByText(/新建连接器/i);
    fireEvent.click(createButton);

    await waitFor(() => {
      expect(connectorApi.create).toHaveBeenCalled();
    });
  });
});
```

---

## 总结

本规范涵盖了前端开发的所有原子级细节：

1. ✅ 文件目录结构
2. ✅ 组件设计规范（Props 接口、状态管理）
3. ✅ API 调用层封装
4. ✅ 类型定义规范
5. ✅ 表单验证规范
6. ✅ 错误处理规范
7. ✅ 加载状态规范
8. ✅ 响应式设计规范
9. ✅ 无障碍设计规范
10. ✅ 测试规范

开发者可以直接基于本规范进行 Connector Studio 和 Schema Studio 的开发。
