# Connector Studio 原子级设计文档

- 状态：**READY FOR DEVELOPMENT**
- 依赖：[frontend-dev-spec.md](frontend-dev-spec.md)、[backend-dev-spec.md](backend-dev-spec.md)
- 预计开发时间：3-4 天

---

## 1. 组件树结构

```
ConnectorStudio (主组件)
├── PageHeading (页面标题)
├── Metrics (指标卡片)
├── AssetBrowser (资产浏览器)
│   ├── AssetList (资产列表)
│   ├── DraftList (草稿列表)
│   └── CreateButtons (创建按钮组)
└── StudioEditor (编辑器区域)
    ├── Tabs (Tab 切换)
    │   ├── ConnectionConfigTab (连接配置)
    │   │   ├── ConnectionForm (连接表单)
    │   │   │   ├── BasicInfoSection (基本信息)
    │   │   │   ├── DatabaseConfigSection (数据库配置)
    │   │   │   └── AuthSection (认证信息)
    │   │   ├── TestConnectionButton (测试连接按钮)
    │   │   └── TestResultPanel (测试结果面板)
    │   │
    │   ├── MetadataSyncTab (元数据抓取)
    │   │   ├── SyncConfigForm (同步配置表单)
    │   │   ├── SnapshotList (快照列表)
    │   │   │   └── SnapshotItem (快照项)
    │   │   ├── SnapshotDetail (快照详情)
    │   │   │   └── MetadataTable (元数据表格)
    │   │   │       ├── TableInfo (表信息)
    │   │   │       ├── ColumnList (字段列表)
    │   │   │       └── IndexList (索引列表)
    │   │   └── SnapshotDiff (快照对比)
    │   │       └── DiffViewer (差异查看器)
    │   │
    │   ├── HealthCheckTab (健康检查)
    │   │   ├── HealthPolicyForm (健康策略表单)
    │   │   ├── HealthSnapshotList (健康快照列表)
    │   │   │   └── HealthSnapshotItem (健康快照项)
    │   │   └── HealthHistoryChart (健康历史图表)
    │   │
    │   └── ChangeProposalTab (变更提案)
    │       ├── ProposalList (提案列表)
    │       │   └── ProposalItem (提案项)
    │       └── ProposalDetail (提案详情)
    │           ├── ChangeInfo (变更信息)
    │           ├── CompatibilityInfo (兼容性信息)
    │           ├── RiskInfo (风险信息)
    │           └── ProposalActions (提案操作)
    │
    └── StudioActions (操作栏)
        ├── SaveButton (保存按钮)
        ├── ValidateButton (校验按钮)
        └── FreezeButton (冻结按钮)
```

---

## 2. 组件详细设计

### 2.1 ConnectorStudio 主组件

```typescript
// components/studios/connector/ConnectorStudio.tsx
import { FC, useEffect } from 'react';
import { Tabs, message, Modal, Input } from 'antd';
import { useConnectorStore } from './store/connectorStore';
import { PageHeading } from '../shared/PageHeading';
import { Metrics } from '../shared/Metrics';
import { AssetBrowser } from '../shared/AssetBrowser';
import { ConnectionConfigTab } from './tabs/ConnectionConfigTab';
import { MetadataSyncTab } from './tabs/MetadataSyncTab';
import { HealthCheckTab } from './tabs/HealthCheckTab';
import { ChangeProposalTab } from './tabs/ChangeProposalTab';
import { StudioActions } from './components/StudioActions';

export const ConnectorStudio: FC = () => {
  const store = useConnectorStore();
  const [activeTab, setActiveTab] = useState('connection');
  const [freezeModalVisible, setFreezeModalVisible] = useState(false);
  const [freezeVersion, setFreezeVersion] = useState('1.0.0');

  useEffect(() => {
    store.loadConnectors();
  }, []);

  const handleCreateConnector = async () => {
    try {
      await store.createConnector();
      message.success('连接器已创建');
    } catch (error) {
      message.error(`创建失败：${error.message}`);
    }
  };

  const handleSave = async () => {
    try {
      await store.saveDraft();
      message.success('草稿已保存');
    } catch (error) {
      message.error(`保存失败：${error.message}`);
    }
  };

  const handleFreeze = async () => {
    try {
      await store.freezeVersion(freezeVersion);
      message.success(`版本 ${freezeVersion} 已冻结`);
      setFreezeModalVisible(false);
    } catch (error) {
      message.error(`冻结失败：${error.message}`);
    }
  };

  const metrics = [
    { label: '连接器数量', value: String(store.connectors.length) },
    { 
      label: '当前 Draft', 
      value: store.activeDraft ? `rev.${store.activeDraft.revision}` : '—',
      note: store.activeDraft?.id 
    },
    { 
      label: '健康状态', 
      value: store.healthStatus || '未检查',
      status: store.healthStatus === 'healthy' ? 'success' : 'default'
    },
    { 
      label: '待评审提案', 
      value: String(store.pendingProposals.length),
      alert: store.pendingProposals.length > 0
    }
  ];

  return (
    <div className="connector-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="CONNECTOR / DATABASE INTEGRATION"
        title="Connector Studio"
        description="管理数据库连接、元数据抓取、健康检查和变更提案"
        action="新建连接器"
        onAction={handleCreateConnector}
      />

      <Metrics items={metrics} />

      <div className="studio-layout">
        <AssetBrowser
          kind="Connector"
          assets={store.connectors}
          activeAsset={store.activeConnector}
          drafts={store.drafts}
          activeDraft={store.activeDraft}
          onAsset={store.selectConnector}
          onDraft={store.selectDraft}
          onCreateAsset={handleCreateConnector}
          onCreateDraft={store.createDraft}
          busy={store.busy}
        />

        <div className="studio-editor">
          <Tabs activeKey={activeTab} onChange={setActiveTab}>
            <Tabs.TabPane tab="连接配置" key="connection">
              <<ConnectionConfigTab />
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

          <StudioActions
            busy={store.busy}
            onSave={handleSave}
            onValidate={store.validate}
            onFreeze={() => setFreezeModalVisible(true)}
          />
        </div>
      </div>

      <Modal
        title="冻结版本"
        open={freezeModalVisible}
        onOk={handleFreeze}
        onCancel={() => setFreezeModalVisible(false)}
      >
        <Input
          value={freezeVersion}
          onChange={(e) => setFreezeVersion(e.target.value)}
          placeholder="请输入版本号，如 1.0.0"
        />
      </Modal>
    </div>
  );
};
```

### 2.2 ConnectionConfigTab 组件

```typescript
// components/studios/connector/tabs/ConnectionConfigTab.tsx
import { FC, useState } from 'react';
import { Card, Form, message } from 'antd';
import { ConnectionForm } from '../components/ConnectionForm';
import { TestResultPanel } from '../components/TestResultPanel';
import { useConnectorStore } from '../store/connectorStore';
import type { ConnectorConfig, TestResult } from '../types/connector';

export const ConnectionConfigTab: FC = () => {
  const store = useConnectorStore();
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [testing, setTesting] = useState(false);

  const config: ConnectorConfig = {
    name: store.activeConnector?.name || '',
    connectorType: store.activeConnector?.connectorType || 'database',
    databaseConfig: store.activeConnector?.databaseConfig,
    endpointRef: store.activeConnector?.endpointRef || '',
    secretRef: store.activeConnector?.secretRef || ''
  };

  const handleChange = (updatedConfig: Partial<ConnectorConfig>) => {
    store.updateDraft({
      ...store.activeDraft,
      content: { ...store.activeDraft?.content, ...updatedConfig }
    });
  };

  const handleTest = async () => {
    if (!store.activeConnector) {
      message.warning('请先选择连接器');
      return;
    }

    setTesting(true);
    try {
      const result = await store.testConnection();
      setTestResult(result);
      
      if (result.success) {
        message.success(`连接成功，延迟 ${result.latencyMs}ms`);
      } else {
        message.error(`连接失败：${result.errorMessage}`);
      }
    } catch (error) {
      message.error(`测试失败：${error.message}`);
      setTestResult({
        success: false,
        latencyMs: 0,
        errorMessage: error.message
      });
    } finally {
      setTesting(false);
    }
  };

  if (!store.activeConnector || !store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个连接器</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="connection-config-tab">
      <ConnectionForm
        config={config}
        onChange={handleChange}
        onTest={handleTest}
        testResult={testResult}
        loading={testing}
        disabled={store.busy}
      />

      {testResult && (
        <TestResultPanel
          result={testResult}
          onClose={() => setTestResult(null)}
        />
      )}
    </div>
  );
};
```

### 2.3 ConnectionForm 组件

```typescript
// components/studios/connector/components/ConnectionForm.tsx
import { FC } from 'react';
import { Form, Input, Select, Button, Card, Divider } from 'antd';
import { connectionValidators } from '../utils/validators';
import type { ConnectorConfig, TestResult } from '../types/connector';

interface ConnectionFormProps {
  config: ConnectorConfig;
  onChange: (config: Partial<ConnectorConfig>) => void;
  onTest: () => Promise<void>;
  testResult?: TestResult | null;
  loading?: boolean;
  disabled?: boolean;
  error?: string;
}

export const ConnectionForm: FC<ConnectionFormProps> = ({
  config,
  onChange,
  onTest,
  testResult,
  loading = false,
  disabled = false,
  error
}) => {
  const [form] = Form.useForm();

  const handleValuesChange = (_: any, values: any) => {
    onChange(values);
  };

  return (
    <Card title="连接配置">
      <Form
        form={form}
        layout="vertical"
        initialValues={config}
        onValuesChange={handleValuesChange}
        disabled={disabled}
      >
        <Divider orientation="left">基本信息</Divider>

        <Form.Item
          label="连接器名称"
          name="name"
          rules={connectionValidators.name}
        >
          <Input placeholder="connector.db.production" />
        </Form.Item>

        <Form.Item
          label="连接器类型"
          name="connectorType"
          rules={[{ required: true, message: '请选择连接器类型' }]}
        >
          <Select>
            <Select.Option value="database">数据库</Select.Option>
            <Select.Option value="api">API</Select.Option>
            <Select.Option value="service">服务</Select.Option>
          </Select>
        </Form.Item>

        {config.connectorType === 'database' && (
          <>
            <Divider orientation="left">数据库配置</Divider>

            <Form.Item
              label="数据库类型"
              name={['databaseConfig', 'type']}
              rules={[{ required: true, message: '请选择数据库类型' }]}
            >
              <Select placeholder="选择数据库类型">
                <Select.Option value="mysql">MySQL</Select.Option>
                <Select.Option value="postgresql">PostgreSQL</Select.Option>
                <Select.Option value="oracle">Oracle</Select.Option>
                <Select.Option value="sqlserver">SQL Server</Select.Option>
              </Select>
            </Form.Item>

            <Form.Item
              label="主机地址"
              name={['databaseConfig', 'host']}
              rules={connectionValidators.host}
            >
              <Input placeholder="192.168.1.100" />
            </Form.Item>

            <Form.Item
              label="端口"
              name={['databaseConfig', 'port']}
              rules={connectionValidators.port}
            >
              <Input type="number" placeholder="3306" />
            </Form.Item>

            <Form.Item
              label="数据库名"
              name['databaseConfig', 'database']}
              rules={connectionValidators.database}
            >
              <Input placeholder="production_db" />
            </Form.Item>

            <Form.Item
              label="默认 Schema"
              name={['databaseConfig', 'schema']}
            >
              <Input placeholder="dbo" />
            </Form.Item>

            <Divider orientation="left">认证信息</Divider>

            <Form.Item
              label="用户名"
              name={['databaseConfig', 'username']}
              rules={connectionValidators.username}
            >
              <Input placeholder="admin" />
            </Form.Item>

            <Form.Item
              label="密码"
              name={['databaseConfig', 'password']}
              rules={connectionValidators.password}
            >
              <Input.Password placeholder="••••••••" />
            </Form.Item>
          </>
        )}

        <Form.Item>
          <Button
            type="primary"
            onClick={onTest}
            loading={loading}
            disabled={disabled}
          >
            测试连接
          </Button>
        </Form.Item>

        {error && (
          <Form.Item>
            <div className="error-message" style={{ color: 'red' }}>
              {error}
            </div>
          </Form.Item>
        )}
      </Form>
    </Card>
  );
};
```

### 2.4 MetadataSyncTab 组件

```typescript
// components/studios/connector/tabs/MetadataSyncTab.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Button, Table, Modal, message, Spin } from 'antd';
import { SyncOutlined, EyeOutlined, DiffOutlined } from '@ant-design/icons';
import { useConnectorStore } from '../store/connectorStore';
import { SnapshotDetailModal } from '../components/SnapshotDetailModal';
import { SnapshotDiffModal } from '../components/SnapshotDiffModal';
import type { MetadataSnapshot } from '../types/connector';

export const MetadataSyncTab: FC = () => {
  const store = useConnectorStore();
  const [syncing, setSyncing] = useState(false);
  const [selectedSnapshot, setSelectedSnapshot] = useState<MetadataSnapshot | null>(null);
  const [detailModalVisible, setDetailModalVisible] = useState(false);
  const [diffModalVisible, setDiffModalVisible] = useState(false);
  const [compareSnapshotId, setCompareSnapshotId] = useState<string | null>(null);

  useEffect(() => {
    if (store.activeConnector) {
      store.loadMetadataSnapshots();
    }
  }, [store.activeConnector]);

  const handleSync = async () => {
    if (!store.activeConnector) {
      message.warning('请先选择连接器');
      return;
    }

    setSyncing(true);
    try {
      const snapshot = await store.syncMetadata();
      message.success(`元数据同步完成，共 ${snapshot.tables.length} 个表`);
      store.loadMetadataSnapshots();
    } catch (error) {
      message.error(`同步失败：${error.message}`);
    } finally {
      setSyncing(false);
    }
  };

  const handleViewDetail = (snapshot: MetadataSnapshot) => {
    setSelectedSnapshot(snapshot);
    setDetailModalVisible(true);
  };

  const handleCompare = (snapshotId: string) => {
    setCompareSnapshotId(snapshotId);
    setDiffModalVisible(true);
  };

  const columns = [
    {
      title: '快照 ID',
      dataIndex: 'id',
      key: 'id',
      width: 200
    },
    {
      title: '抓取时间',
      dataIndex: 'checkedAt',
      key: 'checkedAt',
      render: (value: string) => new Date(value).toLocaleString('zh-CN')
    },
    {
      title: '表数量',
      dataIndex: 'tables',
      key: 'tableCount',
      render: (tables: any[]) => tables.length
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      render: (status: string) => (
        <span style={{ color: status === 'completed' ? 'green' : 'red' }}>
          {status === 'completed' ? '✓ 成功' : '✗ 失败'}
        </span>
      )
    },
    {
      title: '耗时',
      dataIndex: 'durationMs',
      key: 'durationMs',
      render: (ms: number) => `${ms}ms`
    },
    {
      title: '操作',
      key: 'actions',
      render: (_: any, record: MetadataSnapshot) => (
        <span>
          <Button
            type="link"
            icon={<EyeOutlined />}
            onClick={() => handleViewDetail(record)}
          >
            查看
          </Button>
          <Button
            type="link"
            icon={<DiffOutlined />}
            onClick={() => handleCompare(record.id)}
          >
            对比
          </Button>
        </span>
      )
    }
  ];

  if (!store.activeConnector) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择一个连接器</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="metadata-sync-tab">
      <Card
        title="元数据抓取"
        extra={
          <Button
            type="primary"
            icon={<SyncOutlined spin={syncing} />}
            onClick={handleSync}
            loading={syncing}
            disabled={store.busy}
          >
            立即抓取
          </Button>
        }
      >
        <Table
          dataSource={store.metadataSnapshots}
          columns={columns}
          rowKey="id"
          loading={store.busy}
          pagination={{ pageSize: 10 }}
        />
      </Card>

      <SnapshotDetailModal
        visible={detailModalVisible}
        snapshot={selectedSnapshot}
        onClose={() => setDetailModalVisible(false)}
      />

      <SnapshotDiffModal
        visible={diffModalVisible}
        connectorId={store.activeConnector?.id || ''}
        snapshotId={compareSnapshotId || ''}
        onClose={() => setDiffModalVisible(false)}
      />
    </div>
  );
};
```

### 2.5 HealthCheckTab 组件

```typescript
// components/studios/connector/tabs/HealthCheckTab.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Button, Table, Switch, Modal, message, Tag } from 'antd';
import { MedicineBoxOutlined } from '@ant-design/icons';
import { useConnectorStore } from '../store/connectorStore';
import { HealthPolicyForm } from '../components/HealthPolicyForm';
import { HealthHistoryChart } from '../components/HealthHistoryChart';
import type { HealthSnapshot, HealthLayer } from '../types/connector';

export const HealthCheckTab: FC = () => {
  const store = useConnectorStore();
  const [checking, setChecking] = useState(false);
  const [includeLive, setIncludeLive] = useState(false);
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);

  useEffect(() => {
    if (store.activeConnector) {
      store.loadHealthHistory();
    }
  }, [store.activeConnector]);

  const handleCheck = async () => {
    if (!store.activeConnector) {
      message.warning('请先选择连接器');
      return;
    }

    if (includeLive) {
      setConfirmModalVisible(true);
      return;
    }

    await runCheck();
  };

  const runCheck = async () => {
    setChecking(true);
    try {
      await store.runHealthCheck(includeLive);
      message.success('健康检查完成');
      store.loadHealthHistory();
    } catch (error) {
      message.error(`检查失败：${error.message}`);
    } finally {
      setChecking(false);
      setConfirmModalVisible(false);
    }
  };

  const columns = [
    {
      title: '检查层级',
      dataIndex: 'layer',
      key: 'layer',
      render: (layer: HealthLayer) => {
        const layerNames: Record<HealthLayer, string> = {
          config: '配置完整性',
          connectivity: '网络连通性',
          auth: '认证有效性',
          capability: '能力声明',
          live: '真实调用'
        };
        return layerNames[layer] || layer;
      }
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      render: (status: string) => {
        const statusConfig: Record<string, { color: string; text: string }> = {
          healthy: { color: 'green', text: '✓ 健康' },
          degraded: { color: 'orange', text: '⚠ 降级' },
          unhealthy: { color: 'red', text: '✗ 异常' }
        };
        const config = statusConfig[status] || { color: 'default', text: status };
        return <Tag color={config.color}>{config.text}</Tag>;
      }
    },
    {
      title: '延迟',
      dataIndex: 'latencyMs',
      key: 'latencyMs',
      render: (ms: number) => ms ? `${ms}ms` : '-'
    },
    {
      title: '检查时间',
      dataIndex: 'checkedAt',
      key: 'checkedAt',
      render: (value: string) => new Date(value).toLocaleString('zh-CN')
    },
    {
      title: '错误信息',
      dataIndex: 'errorMessage',
      key: 'errorMessage',
      render: (msg: string) => msg || '-'
    }
  ];

  if (!store.activeConnector) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择一个连接器</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="health-check-tab">
      <Card
        title="健康策略"
        style={{ marginBottom: 16 }}
      >
        <HealthPolicyForm
          policy={store.activeConnector.healthPolicy}
          onChange={store.updateHealthPolicy}
          disabled={store.busy}
        />
      </Card>

      <Card
        title="当前健康状态"
        extra={
          <div>
            <Switch
              checked={includeLive}
              onChange={setIncludeLive}
              checkedChildren="含 live"
              unCheckedChildren="仅基础"
              style={{ marginRight: 16 }}
            />
            <Button
              type="primary"
              icon={<MedicineBoxOutlined />}
              onClick={handleCheck}
              loading={checking}
              disabled={store.busy}
            >
              立即检查
            </Button>
          </div>
        }
      >
        <Table
          dataSource={store.healthSnapshots}
          columns={columns}
          rowKey="id"
          loading={store.busy}
          pagination={{ pageSize: 5 }}
        />
      </Card>

      <Card
        title="健康历史（最近 24 小时）"
        style={{ marginTop: 16 }}
      >
        <HealthHistoryChart
          history={store.healthHistory}
          loading={store.busy}
        />
      </Card>

      <Modal
        title="⚠️ 警告"
        open={confirmModalVisible}
        onOk={runCheck}
        onCancel={() => setConfirmModalVisible(false)}
        okText="确认执行"
        cancelText="取消"
      >
        <p>即将执行真实数据库查询（live 层级检查）</p>
        <p>这将在生产数据库上执行 SELECT 1，可能影响性能。</p>
        <p>确认继续？</p>
      </Modal>
    </div>
  );
};
```

### 2.6 ChangeProposalTab 组件

```typescript
// components/studios/connector/tabs/ChangeProposalTab.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Button, Table, Tag, Modal, Input, message } from 'antd';
import { CheckOutlined, CloseOutlined, EyeOutlined } from '@ant-design/icons';
import { useConnectorStore } from '../store/connectorStore';
import { ProposalDetailModal } from '../components/ProposalDetailModal';
import type { ChangeProposal, ProposalStatus } from '../types/connector';

export const ChangeProposalTab: FC = () => {
  const store = useConnectorStore();
  const [selectedProposal, setSelectedProposal] = useState<ChangeProposal | null>(null);
  const [detailModalVisible, setDetailModalVisible] = useState(false);
  const [approveModalVisible, setApproveModalVisible] = useState(false);
  const [rejectModalVisible, setRejectModalVisible] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (store.activeConnector) {
      store.loadChangeProposals();
    }
  }, [store.activeConnector]);

  const handleViewDetail = (proposal: ChangeProposal) => {
    setSelectedProposal(proposal);
    setDetailModalVisible(true);
  };

  const handleApprove = async () => {
    if (!selectedProposal) return;

    try {
      await store.approveProposal(selectedProposal.id, reason);
      message.success('提案已批准');
      setApproveModalVisible(false);
      setReason('');
      store.loadChangeProposals();
    } catch (error) {
      message.error(`批准失败：${error.message}`);
    }
  };

  const handleReject = async () => {
    if (!selectedProposal || !reason.trim()) {
      message.warning('请填写拒绝原因');
      return;
    }

    try {
      await store.rejectProposal(selectedProposal.id, reason);
      message.success('提案已拒绝');
      setRejectModalVisible(false);
      setReason('');
      store.loadChangeProposals();
    } catch (error) {
      message.error(`拒绝失败：${error.message}`);
    }
  };

  const columns = [
    {
      title: '提案 ID',
      dataIndex: 'id',
      key: 'id',
      width: 150
    },
    {
      title: '变更类型',
      dataIndex: 'changeType',
      key: 'changeType',
      render: (type: string) => {
        const typeNames: Record<string, string> = {
          'table-added': '新增表',
          'table-removed': '删除表',
          'column-added': '新增字段',
          'column-removed': '删除字段',
          'column-modified': '修改字段',
          'constraint-changed': '约束变更'
        };
        return typeNames[type] || type;
      }
    },
    {
      title: '风险等级',
      dataIndex: 'riskDelta',
      key: 'riskDelta',
      render: (risk: string) => {
        const riskConfig: Record<string, { color: string; text: string }> = {
          low: { color: 'green', text: '🟢 低' },
          medium: { color: 'orange', text: '🟡 中' },
          high: { color: 'red', text: '🔴 高' }
        };
        const config = riskConfig[risk] || { color: 'default', text: risk };
        return <Tag color={config.color}>{config.text}</Tag>;
      }
    },
    {
      title: '状态',
      dataIndex: 'reviewStatus',
      key: 'reviewStatus',
      render: (status: ProposalStatus) => {
        const statusConfig: Record<ProposalStatus, { color: string; text: string }> = {
          pending: { color: 'blue', text: '待评审' },
          approved: { color: 'green', text: '已批准' },
          rejected: { color: 'red', text: '已拒绝' },
          deferred: { color: 'orange', text: '已暂缓' }
        };
        const config = statusConfig[status];
        return <Tag color={config.color}>{config.text}</Tag>;
      }
    },
    {
      title: '发现时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (value: string) => new Date(value).toLocaleDateString('zh-CN')
    },
    {
      title: '操作',
      key: 'actions',
      render: (_: any, record: ChangeProposal) => (
        <span>
          <Button
            type="link"
            icon={<EyeOutlined />}
            onClick={() => handleViewDetail(record)}
          >
            查看
          </Button>
          {record.reviewStatus === 'pending' && (
            <>
              <Button
                type="link"
                icon={<CheckOutlined />}
                style={{ color: 'green' }}
                onClick={() => {
                  setSelectedProposal(record);
                  setApproveModalVisible(true);
                }}
              >
                批准
              </Button>
              <Button
                type="link"
                icon={<CloseOutlined />}
                style={{ color: 'red' }}
                onClick={() => {
                  setSelectedProposal(record);
                  setRejectModalVisible(true);
                }}
              >
                拒绝
              </Button>
            </>
          )}
        </span>
      )
    }
  ];

  if (!store.activeConnector) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择一个连接器</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="change-proposal-tab">
      <Card title="待评审提案">
        <Table
          dataSource={store.pendingProposals}
          columns={columns}
          rowKey="id"
          loading={store.busy}
          pagination={{ pageSize: 10 }}
        />
      </Card>

      <Card title="历史提案" style={{ marginTop: 16 }}>
        <Table
          dataSource={store.completedProposals}
          columns={columns}
          rowKey="id"
          loading={store.busy}
          pagination={{ pageSize: 10 }}
        />
      </Card>

      <ProposalDetailModal
        visible={detailModalVisible}
        proposal={selectedProposal}
        onClose={() => setDetailModalVisible(false)}
      />

      <Modal
        title="批准提案"
        open={approveModalVisible}
        onOk={handleApprove}
        onCancel={() => setApproveModalVisible(false)}
        okText="确认批准"
        cancelText="取消"
      >
        <p>确认批准此变更提案？</p>
        <Input.TextArea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="批准原因（可选）"
          rows={3}
        />
      </Modal>

      <Modal
        title="拒绝提案"
        open={rejectModalVisible}
        onOk={handleReject}
        onCancel={() => setRejectModalVisible(false)}
        okText="确认拒绝"
        cancelText="取消"
        okButtonProps={{ danger: true }}
      >
        <p>请填写拒绝原因：</p>
        <Input.TextArea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="拒绝原因（必填）"
          rows={3}
          required
        />
      </Modal>
    </div>
  );
};
```

---

## 3. 状态管理设计

### 3.1 Connector Store

```typescript
// components/studios/connector/store/connectorStore.ts
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { connectorApi } from '../api/connectorApi';
import type { 
  Connector, 
  ConnectorDraft, 
  MetadataSnapshot, 
  HealthSnapshot, 
  ChangeProposal 
} from '../types/connector';

interface ConnectorState {
  // 数据
  connectors: Connector[];
  activeConnector: Connector | null;
  drafts: ConnectorDraft[];
  activeDraft: ConnectorDraft | null;
  metadataSnapshots: MetadataSnapshot[];
  healthSnapshots: HealthSnapshot[];
  healthHistory: any[];
  pendingProposals: ChangeProposal[];
  completedProposals: ChangeProposal[];
  
  // UI 状态
  busy: boolean;
  error: string | null;
  selectedTab: string;
  
  // 操作
  loadConnectors: () => Promise<void>;
  selectConnector: (id: string) => void;
  createConnector: () => Promise<void>;
  createDraft: () => Promise<void>;
  updateDraft: (draft: ConnectorDraft) => void;
  saveDraft: () => Promise<void>;
  freezeVersion: (version: string) => Promise<void>;
  
  loadMetadataSnapshots: () => Promise<void>;
  syncMetadata: () => Promise<MetadataSnapshot>;
  
  loadHealthHistory: () => Promise<void>;
  runHealthCheck: (includeLive: boolean) => Promise<void>;
  
  loadChangeProposals: () => Promise<void>;
  approveProposal: (proposalId: string, reason?: string) => Promise<void>;
  rejectProposal: (proposalId: string, reason: string) => Promise<void>;
  
  validate: () => Promise<void>;
}

export const useConnectorStore = create<ConnectorState>()(
  immer((set, get) => ({
    // 初始状态
    connectors: [],
    activeConnector: null,
    drafts: [],
    activeDraft: null,
    metadataSnapshots: [],
    healthSnapshots: [],
    healthHistory: [],
    pendingProposals: [],
    completedProposals: [],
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
        state.activeDraft = null;
        state.metadataSnapshots = [];
        state.healthSnapshots = [];
        state.healthHistory = [];
        state.pendingProposals = [];
        state.completedProposals = [];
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
    
    // 创建草稿
    createDraft: async () => {
      const { activeConnector } = get();
      if (!activeConnector) return;
      
      set((state) => { state.busy = true; });
      try {
        const draft = await connectorApi.createDraft(activeConnector.id);
        set((state) => {
          state.drafts.push(draft);
          state.activeDraft = draft;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 更新草稿
    updateDraft: (draft: ConnectorDraft) => {
      set((state) => {
        state.activeDraft = draft;
      });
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
        await connectorApi.freezeVersion(activeDraft.id, version);
        set((state) => {
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 加载元数据快照
    loadMetadataSnapshots: async () => {
      const { activeConnector } = get();
      if (!activeConnector) return;
      
      set((state) => { state.busy = true; });
      try {
        const snapshots = await connectorApi.listMetadataSnapshots(activeConnector.id);
        set((state) => {
          state.metadataSnapshots = snapshots;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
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
    },
    
    // 加载健康历史
    loadHealthHistory: async () => {
      const { activeConnector } = get();
      if (!activeConnector) return;
      
      set((state) => { state.busy = true; });
      try {
        const history = await connectorApi.getHealthHistory(activeConnector.id, 24);
        set((state) => {
          state.healthHistory = history;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 运行健康检查
    runHealthCheck: async (includeLive: boolean) => {
      const { activeConnector } = get();
      if (!activeConnector) return;
      
      set((state) => { state.busy = true; });
      try {
        const result = await connectorApi.runHealthCheck(activeConnector.id, includeLive);
        set((state) => {
          state.healthSnapshots = result.snapshots;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 加载变更提案
    loadChangeProposals: async () => {
      const { activeConnector } = get();
      if (!activeConnector) return;
      
      set((state) => { state.busy = true; });
      try {
        const [pending, completed] = await Promise.all([
          connectorApi.listChangeProposals(activeConnector.id, 'pending'),
          connectorApi.listChangeProposals(activeConnector.id, 'approved,rejected')
        ]);
        set((state) => {
          state.pendingProposals = pending;
          state.completedProposals = completed;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 批准提案
    approveProposal: async (proposalId: string, reason?: string) => {
      const { activeConnector } = get();
      if (!activeConnector) return;
      
      set((state) => { state.busy = true; });
      try {
        await connectorApi.approveProposal(activeConnector.id, proposalId, reason);
        set((state) => {
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 拒绝提案
    rejectProposal: async (proposalId: string, reason: string) => {
      const { activeConnector } = get();
      if (!activeConnector) return;
      
      set((state) => { state.busy = true; });
      try {
        await connectorApi.rejectProposal(activeConnector.id, proposalId, reason);
        set((state) => {
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },
    
    // 校验
    validate: async () => {
      const { activeDraft } = get();
      if (!activeDraft) return;
      
      set((state) => { state.busy = true; });
      try {
        await connectorApi.validate(activeDraft.id);
        set((state) => {
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    }
  }))
);
```

---

## 4. API 调用层

```typescript
// components/studios/connector/api/connectorApi.ts
import { apiClient } from '../../../api/client';
import type { 
  Connector, 
  ConnectorDraft, 
  MetadataSnapshot, 
  HealthSnapshot, 
  ChangeProposal 
} from '../types/connector';

export const connectorApi = {
  // 列表
  list: async (): Promise<Connector[]> => {
    const response = await apiClient.get<{ items: Connector[] }>('/assets?kind=Connector');
    return response.items;
  },

  // 详情
  get: async (id: string): Promise<Connector> => {
    return apiClient.get<Connector>(`/assets/${encodeURIComponent(id)}`);
  },

  // 创建
  create: async (data: Partial<Connector>): Promise<Connector> => {
    return apiClient.post<Connector>('/assets', data);
  },

  // 创建草稿
  createDraft: async (assetId: string): Promise<ConnectorDraft> => {
    return apiClient.post<ConnectorDraft>(`/assets/${encodeURIComponent(assetId)}/drafts`);
  },

  // 更新草稿
  updateDraft: async (draftId: string, data: Partial<ConnectorDraft>): Promise<ConnectorDraft> => {
    return apiClient.patch<ConnectorDraft>(`/assets/drafts/${encodeURIComponent(draftId)}`, data);
  },

  // 冻结版本
  freezeVersion: async (draftId: string, version: string): Promise<{ versionId: string }> => {
    return apiClient.post(`/assets/drafts/${encodeURIComponent(draftId)}/freeze`, { version });
  },

  // 测试连接
  testConnection: async (connectorId: string): Promise<{
    success: boolean;
    latencyMs: number;
    databaseVersion?: string;
    tableCount?: number;
    errorMessage?: string;
  }> => {
    return apiClient.post(`/connectors/${encodeURIComponent(connectorId)}/test-connection`);
  },

  // 同步元数据
  syncMetadata: async (connectorId: string): Promise<MetadataSnapshot> => {
    return apiClient.post(`/connectors/${encodeURIComponent(connectorId)}/metadata-sync`);
  },

  // 获取元数据快照列表
  listMetadataSnapshots: async (connectorId: string): Promise<MetadataSnapshot[]> => {
    const response = await apiClient.get<{ items: MetadataSnapshot[] }>(
      `/connectors/${encodeURIComponent(connectorId)}/metadata-snapshots`
    );
    return response.items;
  },

  // 对比快照
  diffMetadataSnapshots: async (
    connectorId: string,
    fromId: string,
    toId: string
  ): Promise<{ added: any[]; removed: any[]; modified: any[] }> => {
    return apiClient.get(
      `/connectors/${encodeURIComponent(connectorId)}/metadata-diff`,
      { params: { from: fromId, to: toId } }
    );
  },

  // 运行健康检查
  runHealthCheck: async (
    connectorId: string,
    includeLive: boolean = false
  ): Promise<{ snapshots: HealthSnapshot[] }> => {
    return apiClient.post(`/connectors/${encodeURIComponent(connectorId)}/health-check`, {
      includeLive
    });
  },

  // 获取健康历史
  getHealthHistory: async (
    connectorId: string,
    hours: number = 24
  ): Promise<any> => {
    return apiClient.get(`/connectors/${encodeURIComponent(connectorId)}/health-history`, {
      params: { hours }
    });
  },

  // 获取变更提案
  listChangeProposals: async (
    connectorId: string,
    status?: string
  ): Promise<ChangeProposal[]> => {
    const response = await apiClient.get<{ items: ChangeProposal[] }>(
      `/connectors/${encodeURIComponent(connectorId)}/change-proposals`,
      { params: { status } }
    );
    return response.items;
  },

  // 批准提案
  approveProposal: async (
    connectorId: string,
    proposalId: string,
    reason?: string
  ): Promise<{ draftId: string }> => {
    return apiClient.post(
      `/connectors/${encodeURIComponent(connectorId)}/change-proposals/${encodeURIComponent(proposalId)}/approve`,
      { reason }
    );
  },

  // 拒绝提案
  rejectProposal: async (
    connectorId: string,
    proposalId: string,
    reason: string
  ): Promise<void> => {
    return apiClient.post(
      `/connectors/${encodeURIComponent(connectorId)}/change-proposals/${encodeURIComponent(proposalId)}/reject`,
      { reason }
    );
  },

  // 校验
  validate: async (draftId: string): Promise<void> => {
    return apiClient.post(`/assets/drafts/${encodeURIComponent(draftId)}/validate`);
  }
};
```

---

## 5. 类型定义

```typescript
// components/studios/connector/types/connector.ts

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
  endpointRef: string;
  secretRef: string;
  databaseConfig?: DatabaseConfig;
  metadataConfig?: MetadataConfig;
  healthPolicy: HealthPolicy;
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
  username: string;
  password: string;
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

export interface ConnectorConfig {
  name: string;
  connectorType: ConnectorType;
  databaseConfig?: DatabaseConfig;
  endpointRef: string;
  secretRef: string;
}
```

---

## 6. 表单验证规则

```typescript
// components/studios/connector/utils/validators.ts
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

---

## 7. 测试用例

### 7.1 单元测试

```typescript
// components/studios/connector/__tests__/ConnectionForm.test.tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ConnectionForm } from '../components/ConnectionForm';
import { useConnectorStore } from '../store/connectorStore';

jest.mock('../store/connectorStore');

describe('ConnectionForm', () => {
  const mockOnChange = jest.fn();
  const mockOnTest = jest.fn();
  const mockConfig = {
    name: 'test-connector',
    connectorType: 'database' as const,
    databaseConfig: {
      type: 'mysql' as const,
      host: 'localhost',
      port: 3306,
      database: 'test',
      username: 'admin',
      password: 'password123'
    },
    endpointRef: 'vault://connectors/test/endpoint',
    secretRef: 'vault://connectors/test/credentials'
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (useConnectorStore as jest.Mock).mockReturnValue({
      busy: false,
      testConnection: mockOnTest
    });
  });

  it('renders form fields correctly', () => {
    render(
      <ConnectionForm
        config={mockConfig}
        onChange={mockOnChange}
        onTest={mockOnTest}
      />
    );
    
    expect(screen.getByLabelText(/连接器名称/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/数据库类型/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/主机地址/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/端口/i)).toBeInTheDocument();
  });

  it('calls onChange when field value changes', async () => {
    render(
      <ConnectionForm
        config={mockConfig}
        onChange={mockOnChange}
        onTest={mockOnTest}
      />
    );
    
    const nameInput = screen.getByLabelText(/连接器名称/i);
    fireEvent.change(nameInput, { target: { value: 'new-name' } });
    
    await waitFor(() => {
      expect(mockOnChange).toHaveBeenCalled();
    });
  });

  it('validates required fields', async () => {
    render(
      <ConnectionForm
        config={{}}
        onChange={mockOnChange}
        onTest={mockOnTest}
      />
    );
    
    const testButton = screen.getByText(/测试连接/i);
    fireEvent.click(testButton);
    
    await waitFor(() => {
      expect(screen.getByText(/请输入连接器名称/i)).toBeInTheDocument();
    });
  });

  it('disables form when busy', () => {
    (useConnectorStore as jest.Mock).mockReturnValue({
      busy: true,
      testConnection: mockOnTest
    });

    render(
      <ConnectionForm
        config={mockConfig}
        onChange={mockOnChange}
        onTest={mockOnTest}
      />
    );
    
    const nameInput = screen.getByLabelText(/连接器名称/i);
    expect(nameInput).toBeDisabled();
  });
});
```

### 7.2 集成测试

```typescript
// components/studios/connector/__tests__/ConnectorStudio.integration.test.tsx
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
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

  it('tests connection successfully', async () => {
    (connectorApi.testConnection as jest.Mock).mockResolvedValue({
      success: true,
      latencyMs: 23,
      databaseVersion: 'MySQL 8.0.32'
    });

    render(<ConnectorStudio />);

    // 选择连接器
    const connectorItem = await screen.findByText('Production DB');
    fireEvent.click(connectorItem);

    // 切换到连接配置 Tab
    const connectionTab = screen.getByText(/连接配置/i);
    fireEvent.click(connectionTab);

    // 点击测试连接
    const testButton = await screen.findByText(/测试连接/i);
    fireEvent.click(testButton);

    await waitFor(() => {
      expect(connectorApi.testConnection).toHaveBeenCalled();
      expect(screen.getByText(/连接成功/i)).toBeInTheDocument();
    });
  });
});
```

---

## 总结

本文档提供了 Connector Studio 的完整原子级设计，包括：

1. ✅ 组件树结构
2. ✅ 每个组件的详细实现（Props、状态、交互）
3. ✅ 状态管理设计（Zustand Store）
4. ✅ API 调用层封装
5. ✅ 类型定义
6. ✅ 表单验证规则
7. ✅ 单元测试和集成测试

开发者可以直接基于本文档进行开发，无需额外的设计决策。
