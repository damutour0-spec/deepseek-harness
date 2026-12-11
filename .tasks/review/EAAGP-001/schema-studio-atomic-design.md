# Schema Studio 原子级设计文档

- 状态：**READY FOR DEVELOPMENT**
- 依赖：[frontend-dev-spec.md](frontend-dev-spec.md)、[backend-dev-spec.md](backend-dev-spec.md)、[connector-studio-atomic-design.md](connector-studio-atomic-design.md)
- 预计开发时间：4-5 天

---

## 1. 组件树结构

```
SchemaStudio (主组件)
├── PageHeading (页面标题)
├── Metrics (指标卡片)
├── AssetBrowser (资产浏览器)
│   ├── AssetList (资产列表)
│   ├── DraftList (草稿列表)
│   └── CreateButtons (创建按钮组)
└── StudioEditor (编辑器区域)
    ├── Tabs (Tab 切换)
    │   ├── MetadataSourceTab (元数据来源)
    │   │   ├── SourceSelector (来源方式选择)
    │   │   ├── ConnectorImporter (数据库反向导入)
    │   │   │   ├── ConnectorSelector (连接器选择器)
    │   │   │   ├── TablePicker (表选择器)
    │   │   │   ├── MappingRuleEditor (映射规则编辑器)
    │   │   │   └── MappingPreview (映射预览)
    │   │   ├── FileImporter (外部文件导入)
    │   │   │   ├── FormatSelector (格式选择)
    │   │   │   ├── FileUploader (文件上传)
    │   │   │   └── ConversionPreview (转换预览)
    │   │   └── AIGenerator (AI 辅助生成)
    │   │       ├── DocumentUploader (需求文档上传)
    │   │       ├── ContextInput (补充说明输入)
    │   │       ├── GenerationProgress (生成进度)
    │   │       └── GeneratedSchemaPreview (生成结果预览)
    │   │
    │   ├── VisualEditorTab (可视化编辑)
    │   │   ├── SchemaHeaderEditor (Schema 头部信息)
    │   │   ├── FieldTable (字段表格)
    │   │   │   ├── FieldRow (字段行)
    │   │   │   └── FieldEditorModal (字段编辑对话框)
    │   │   ├── NestedObjectEditor (嵌套对象编辑器)
    │   │   │   ├── ObjectHeader (对象头部)
    │   │   │   └── FieldTable (递归)
    │   │   ├── ArrayFieldEditor (数组字段编辑器)
    │   │   └── RealtimeValidation (实时校验提示)
    │   │
    │   ├── JsonEditorTab (JSON 编辑)
    │   │   ├── MonacoJsonEditor (JSON 编辑器)
    │   │   ├── SyntaxCheckPanel (语法检查面板)
    │   │   └── JsonEditorActions (操作按钮组)
    │   │
    │   ├── ValidationTab (校验)
    │   │   ├── ValidationConfigForm (校验配置)
    │   │   ├── ValidationResultPanel (校验结果)
    │   │   │   ├── ErrorList (错误列表)
    │   │   │   ├── WarningList (警告列表)
    │   │   │   └── SuggestionList (建议列表)
    │   │   ├── AIDiagnosisModal (AI 诊断对话框)
    │   │   ├── FixSuggestionPanel (修复建议面板)
    │   │   └── ValidationHistoryTable (校验历史表格)
    │   │
    │   └── VersionHistoryTab (版本历史)
    │       ├── VersionTimeline (版本时间线)
    │       └── VersionDiffViewer (版本对比)
    │
    └── StudioActions (操作栏)
        ├── SaveDraftButton (保存草稿)
        ├── ValidateButton (运行校验)
        └── FreezeButton (冻结版本)
```

---

## 2. 组件详细设计

### 2.1 SchemaStudio 主组件

```typescript
// components/studios/schema/SchemaStudio.tsx
import { FC, useState, useEffect } from 'react';
import { Tabs, message, Modal, Input } from 'antd';
import { useSchemaStore } from './store/schemaStore';
import { PageHeading } from '../shared/PageHeading';
import { Metrics } from '../shared/Metrics';
import { AssetBrowser } from '../shared/AssetBrowser';
import { MetadataSourceTab } from './tabs/MetadataSourceTab';
import { VisualEditorTab } from './tabs/VisualEditorTab';
import { JsonEditorTab } from './tabs/JsonEditorTab';
import { ValidationTab } from './tabs/ValidationTab';
import { VersionHistoryTab } from './tabs/VersionHistoryTab';
import { StudioActions } from '../shared/StudioActions';

export const SchemaStudio: FC = () => {
  const store = useSchemaStore();
  const [activeTab, setActiveTab] = useState('source');
  const [freezeModalVisible, setFreezeModalVisible] = useState(false);
  const [freezeVersion, setFreezeVersion] = useState('1.0.0');

  useEffect(() => {
    store.loadSchemas();
  }, []);

  const handleCreateSchema = async () => {
    try {
      await store.createSchema();
      message.success('Schema 已创建');
      setActiveTab('source');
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

  const handleValidate = async () => {
    try {
      const result = await store.runValidation();
      if (result.status === 'passed') {
        message.success('校验通过');
      } else {
        message.warning(`校验失败：${result.errors.length} 个错误`);
        setActiveTab('validation');
      }
    } catch (error) {
      message.error(`校验失败：${error.message}`);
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
    { label: 'Schema 数量', value: String(store.schemas.length) },
    {
      label: '当前 Draft',
      value: store.activeDraft ? `rev.${store.activeDraft.revision}` : '—',
      note: store.activeDraft?.id
    },
    {
      label: '元数据来源',
      value: store.activeDraft?.content?.metadataSource?.sourceType || '未设置'
    },
    {
      label: '最近校验',
      value: store.latestValidation
        ? store.latestValidation.status === 'passed' ? '✓ 通过' : '✗ 失败'
        : '未校验',
      status: store.latestValidation?.status === 'passed' ? 'success' : 'default'
    }
  ];

  return (
    <div className="schema-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="SCHEMA / DATA MODEL DEFINITION"
        title="Schema Studio"
        description="管理数据模型定义，支持数据库反向生成、手动创建、外部导入和 AI 辅助生成"
        action="新建 Schema"
        onAction={handleCreateSchema}
      />

      <Metrics items={metrics} />

      <div className="studio-layout">
        <AssetBrowser
          kind="Schema"
          assets={store.schemas}
          activeAsset={store.activeSchema}
          drafts={store.drafts}
          activeDraft={store.activeDraft}
          onAsset={store.selectSchema}
          onDraft={store.selectDraft}
          onCreateAsset={handleCreateSchema}
          onCreateDraft={store.createDraft}
          busy={store.busy}
        />

        <div className="studio-editor">
          <Tabs activeKey={activeTab} onChange={setActiveTab}>
            <Tabs.TabPane tab="元数据来源" key="source">
              <MetadataSourceTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="可视化编辑" key="visual">
              <VisualEditorTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="JSON 编辑" key="json">
              <JsonEditorTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="校验" key="validation">
              <ValidationTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="版本历史" key="versions">
              <VersionHistoryTab />
            </Tabs.TabPane>
          </Tabs>

          <StudioActions
            busy={store.busy}
            onSave={handleSave}
            onValidate={handleValidate}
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
        <p>即将冻结当前草稿为不可变版本，冻结后内容不可修改。</p>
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

### 2.2 MetadataSourceTab 组件

```typescript
// components/studios/schema/tabs/MetadataSourceTab.tsx
import { FC, useState } from 'react';
import { Card, Radio, Empty } from 'antd';
import { SourceSelector } from '../components/SourceSelector';
import { ConnectorImporter } from '../components/ConnectorImporter';
import { FileImporter } from '../components/FileImporter';
import { AIGenerator } from '../components/AIGenerator';
import { useSchemaStore } from '../store/schemaStore';
import type { MetadataSourceType } from '../types/schema';

export const MetadataSourceTab: FC = () => {
  const store = useSchemaStore();
  const [selectedSource, setSelectedSource] = useState<MetadataSourceType>(
    store.activeDraft?.content?.metadataSource?.sourceType || 'connector'
  );

  if (!store.activeSchema || !store.activeDraft) {
    return (
      <Card>
        <Empty description="请选择或创建一个 Schema 资产" />
      </Card>
    );
  }

  const handleSourceConfirmed = async () => {
    await store.saveDraft();
    message.success('元数据来源已设置，请切换到「可视化编辑」或「JSON 编辑」继续完善');
  };

  return (
    <div className="metadata-source-tab">
      <Card title="选择元数据来源方式" style={{ marginBottom: 16 }}>
        <SourceSelector
          value={selectedSource}
          onChange={setSelectedSource}
          disabled={store.busy}
        />
      </Card>

      {selectedSource === 'connector' && (
        <ConnectorImporter
          onConfirmed={handleSourceConfirmed}
          disabled={store.busy}
        />
      )}

      {selectedSource === 'manual' && (
        <Card>
          <Empty description="已选择手动创建，请切换到「可视化编辑」或「JSON 编辑」Tab 开始编辑" />
        </Card>
      )}

      {selectedSource === 'import' && (
        <FileImporter
          onConfirmed={handleSourceConfirmed}
          disabled={store.busy}
        />
      )}

      {selectedSource === 'ai' && (
        <AIGenerator
          onConfirmed={handleSourceConfirmed}
          disabled={store.busy}
        />
      )}
    </div>
  );
};
```

### 2.3 SourceSelector 组件

```typescript
// components/studios/schema/components/SourceSelector.tsx
import { FC } from 'react';
import { Radio, Space, Typography } from 'antd';
import {
  DatabaseOutlined,
  EditOutlined,
  FileAddOutlined,
  RobotOutlined
} from '@ant-design/icons';
import type { MetadataSourceType } from '../types/schema';

interface SourceSelectorProps {
  value: MetadataSourceType;
  onChange: (source: MetadataSourceType) => void;
  disabled?: boolean;
}

const sourceOptions: Array<{
  value: MetadataSourceType;
  icon: React.ReactNode;
  title: string;
  description: string;
}> = [
  {
    value: 'connector',
    icon: <DatabaseOutlined />,
    title: '从数据库反向生成（推荐）',
    description: '选择已有的 Connector 连接器，从数据库元数据自动生成 Schema'
  },
  {
    value: 'manual',
    icon: <EditOutlined />,
    title: '手动创建空白 Schema',
    description: '从零开始，在可视化编辑器或 JSON 编辑器中手动定义 Schema'
  },
  {
    value: 'import',
    icon: <FileAddOutlined />,
    title: '导入外部定义文件',
    description: '支持 JSON Schema、OpenAPI、GraphQL、Avro 格式文件导入'
  },
  {
    value: 'ai',
    icon: <RobotOutlined />,
    title: 'AI 辅助生成',
    description: '上传需求文档，由 AI 自动生成 Schema 草稿'
  }
];

export const SourceSelector: FC<SourceSelectorProps> = ({
  value,
  onChange,
  disabled = false
}) => {
  return (
    <Radio.Group
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        {sourceOptions.map((option) => (
          <Radio key={option.value} value={option.value}>
            <Space>
              {option.icon}
              <div>
                <Typography.Text strong>{option.title}</Typography.Text>
                <br />
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {option.description}
                </Typography.Text>
              </div>
            </Space>
          </Radio>
        ))}
      </Space>
    </Radio.Group>
  );
};
```

### 2.4 ConnectorImporter 组件

```typescript
// components/studios/schema/components/ConnectorImporter.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Select, Table, Button, Checkbox, message, Spin, Divider } from 'antd';
import { EyeOutlined, CheckOutlined, SettingOutlined } from '@ant-design/icons';
import { useSchemaStore } from '../store/schemaStore';
import { MappingRuleEditor } from './MappingRuleEditor';
import { MappingPreview } from './MappingPreview';
import { connectorApi } from '../../connector/api/connectorApi';
import { schemaApi } from '../api/schemaApi';
import type { Connector, MetadataSnapshot, TableMetadata } from '../../connector/types/connector';
import type { MappingRules, MappingResult } from '../types/schema';

interface ConnectorImporterProps {
  onConfirmed: () => Promise<void>;
  disabled?: boolean;
}

type ImportStep = 'select' | 'configure' | 'preview' | 'confirm';

export const ConnectorImporter: FC<ConnectorImporterProps> = ({
  onConfirmed,
  disabled = false
}) => {
  const store = useSchemaStore();
  const [step, setStep] = useState<ImportStep>('select');
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [selectedConnectorId, setSelectedConnectorId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<MetadataSnapshot | null>(null);
  const [selectedTables, setSelectedTables] = useState<string[]>([]);
  const [mappingRules, setMappingRules] = useState<MappingRules>({
    tableNamePattern: 'PascalCase',
    fieldNamePattern: 'camelCase',
    typeMapping: {
      'INT': 'integer',
      'BIGINT': 'integer',
      'SMALLINT': 'integer',
      'TINYINT': 'integer',
      'VARCHAR': 'string',
      'CHAR': 'string',
      'TEXT': 'string',
      'DECIMAL': 'number',
      'NUMERIC': 'number',
      'FLOAT': 'number',
      'DOUBLE': 'number',
      'BOOLEAN': 'boolean',
      'DATETIME': 'string',
      'TIMESTAMP': 'string',
      'DATE': 'string',
      'JSON': 'object',
      'JSONB': 'object'
    },
    formatMapping: {
      'DATETIME': 'date-time',
      'TIMESTAMP': 'date-time',
      'DATE': 'date',
      'email': 'email',
      'url': 'uri'
    },
    generateDescriptions: true,
    inferConstraints: true
  });
  const [previewResult, setPreviewResult] = useState<MappingResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [showRuleEditor, setShowRuleEditor] = useState(false);

  useEffect(() => {
    loadConnectors();
  }, []);

  const loadConnectors = async () => {
    try {
      const list = await connectorApi.list();
      const dbConnectors = list.filter(c => c.connectorType === 'database' && c.status === 'active');
      setConnectors(dbConnectors);
    } catch (error) {
      message.error(`加载连接器列表失败：${error.message}`);
    }
  };

  const handleConnectorChange = async (connectorId: string) => {
    setSelectedConnectorId(connectorId);
    setLoading(true);
    try {
      const snapshots = await connectorApi.listMetadataSnapshots(connectorId);
      if (snapshots.length > 0) {
        const latest = snapshots[0];
        setSnapshot(latest);
        setSelectedVersionId(latest.connectorVersionId);
        setStep('select');
      } else {
        message.warning('该连接器尚无元数据快照，请先在 Connector Studio 中执行抓取');
      }
    } catch (error) {
      message.error(`加载元数据失败：${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handlePreviewMapping = async () => {
    if (!selectedConnectorId || selectedTables.length === 0) {
      message.warning('请先选择连接器和至少一个表');
      return;
    }

    setLoading(true);
    try {
      const result = await schemaApi.previewMapping({
        connectorId: selectedConnectorId,
        connectorVersionId: selectedVersionId!,
        tables: selectedTables,
        mappingRules
      });
      setPreviewResult(result);
      setStep('preview');
    } catch (error) {
      message.error(`预览失败：${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!selectedConnectorId || !previewResult) return;

    setLoading(true);
    try {
      await schemaApi.importFromConnector({
        connectorId: selectedConnectorId,
        connectorVersionId: selectedVersionId!,
        tables: selectedTables,
        mappingRules,
        draftId: store.activeDraft!.id
      });
      message.success('导入成功');
      await onConfirmed();
      setStep('confirm');
    } catch (error) {
      message.error(`导入失败：${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const tableColumns = [
    {
      title: '选择',
      key: 'select',
      width: 60,
      render: (_: any, record: TableMetadata) => (
        <Checkbox
          checked={selectedTables.includes(record.tableName)}
          onChange={(e) => {
            if (e.target.checked) {
              setSelectedTables([...selectedTables, record.tableName]);
            } else {
              setSelectedTables(selectedTables.filter(t => t !== record.tableName));
            }
          }}
        />
      )
    },
    {
      title: '表名',
      dataIndex: 'tableName',
      key: 'tableName'
    },
    {
      title: '类型',
      dataIndex: 'tableType',
      key: 'tableType',
      render: (type: string) => type === 'TABLE' ? '表' : '视图'
    },
    {
      title: '字段数',
      key: 'columnCount',
      render: (_: any, record: TableMetadata) => record.columns.length
    },
    {
      title: '备注',
      dataIndex: 'comment',
      key: 'comment',
      render: (comment: string) => comment || '-'
    }
  ];

  return (
    <div className="connector-importer">
      <Card title="步骤 1：选择连接器" style={{ marginBottom: 16 }}>
        <Spin spinning={loading}>
          <Select
            style={{ width: '100%', marginBottom: 16 }}
            placeholder="选择数据库连接器"
            value={selectedConnectorId}
            onChange={handleConnectorChange}
            disabled={disabled}
          >
            {connectors.map(conn => (
              <Select.Option key={conn.id} value={conn.id}>
                {conn.name} ({conn.databaseConfig?.type} - {conn.databaseConfig?.host}:{conn.databaseConfig?.port}/{conn.databaseConfig?.database})
              </Select.Option>
            ))}
          </Select>

          {snapshot && (
            <div>
              <p>最新快照：{new Date(snapshot.checkedAt).toLocaleString('zh-CN')}</p>
              <p>包含 {snapshot.tables.length} 个表</p>
            </div>
          )}
        </Spin>
      </Card>

      {snapshot && (
        <Card title="步骤 2：选择要导入的表" style={{ marginBottom: 16 }}>
          <div style={{ marginBottom: 8 }}>
            <Button
              size="small"
              onClick={() => setSelectedTables(snapshot.tables.map(t => t.tableName))}
            >
              全选
            </Button>
            <Button
              size="small"
              onClick={() => setSelectedTables([])}
              style={{ marginLeft: 8 }}
            >
              清空
            </Button>
          </div>
          <Table
            dataSource={snapshot.tables}
            columns={tableColumns}
            rowKey="tableName"
            pagination={{ pageSize: 10 }}
            size="small"
          />
        </Card>
      )}

      {selectedTables.length > 0 && (
        <Card
          title="步骤 3：配置映射规则"
          style={{ marginBottom: 16 }}
          extra={
            <Button
              icon={<SettingOutlined />}
              onClick={() => setShowRuleEditor(!showRuleEditor)}
              size="small"
            >
              {showRuleEditor ? '收起' : '展开编辑'}
            </Button>
          }
        >
          {showRuleEditor && (
            <MappingRuleEditor
              rules={mappingRules}
              onChange={setMappingRules}
            />
          )}

          <Button
            type="primary"
            icon={<EyeOutlined />}
            onClick={handlePreviewMapping}
            loading={loading}
            disabled={disabled}
          >
            预览映射结果
          </Button>
        </Card>
      )}

      {previewResult && step === 'preview' && (
        <Card title="步骤 4：确认导入">
          <MappingPreview result={previewResult} />

          <Divider />

          <Space>
            <Button
              type="primary"
              icon={<CheckOutlined />}
              onClick={handleConfirmImport}
              loading={loading}
              disabled={disabled}
            >
              确认并导入
            </Button>
            <Button onClick={() => setStep('select')}>
              返回调整
            </Button>
          </Space>
        </Card>
      )}
    </div>
  );
};
```

### 2.5 MappingRuleEditor 组件

```typescript
// components/studios/schema/components/MappingRuleEditor.tsx
import { FC } from 'react';
import { Form, Select, Input, Switch, Card, Divider, Button } from 'antd';
import { PlusOutlined, DeleteOutlined } from '@ant-design/icons';
import type { MappingRules } from '../types/schema';

interface MappingRuleEditorProps {
  rules: MappingRules;
  onChange: (rules: MappingRules) => void;
}

export const MappingRuleEditor: FC<MappingRuleEditorProps> = ({
  rules,
  onChange
}) => {
  const handlePatternChange = (key: 'tableNamePattern' | 'fieldNamePattern', value: string) => {
    onChange({ ...rules, [key]: value });
  };

  const handleTypeMappingChange = (dbType: string, schemaType: string) => {
    onChange({
      ...rules,
      typeMapping: { ...rules.typeMapping, [dbType]: schemaType }
    });
  };

  const handleAddTypeMapping = () => {
    const newType = `CUSTOM_TYPE_${Object.keys(rules.typeMapping).length + 1}`;
    onChange({
      ...rules,
      typeMapping: { ...rules.typeMapping, [newType]: 'string' }
    });
  };

  const handleRemoveTypeMapping = (dbType: string) => {
    const updated = { ...rules.typeMapping };
    delete updated[dbType];
    onChange({ ...rules, typeMapping: updated });
  };

  return (
    <div className="mapping-rule-editor">
      <Form layout="vertical">
        <Divider orientation="left">命名规则</Divider>

        <Form.Item label="表名 → Schema 名称转换规则">
          <Select
            value={rules.tableNamePattern}
            onChange={(v) => handlePatternChange('tableNamePattern', v)}
          >
            <Select.Option value="PascalCase">PascalCase (UserProfile)</Select.Option>
            <Select.Option value="camelCase">camelCase (userProfile)</Select.Option>
            <Select.Option value="snake_case">snake_case (user_profile)</Select.Option>
            <Select.Option value="keep">保持原样</Select.Option>
          </Select>
        </Form.Item>

        <Form.Item label="字段名 → Schema 属性名转换规则">
          <Select
            value={rules.fieldNamePattern}
            onChange={(v) => handlePatternChange('fieldNamePattern', v)}
          >
            <Select.Option value="camelCase">camelCase (createdAt)</Select.Option>
            <Select.Option value="snake_case">snake_case (created_at)</Select.Option>
            <Select.Option value="PascalCase">PascalCase (CreatedAt)</Select.Option>
            <Select.Option value="keep">保持原样</Select.Option>
          </Select>
        </Form.Item>

        <Divider orientation="left">类型映射</Divider>

        {Object.entries(rules.typeMapping).map(([dbType, schemaType]) => (
          <Form.Item key={dbType} label={dbType}>
            <Input.Group compact>
              <Input value={dbType} disabled style={{ width: '45%' }} />
              <span style={{ lineHeight: '32px', padding: '0 8px' }}>→</span>
              <Select
                value={schemaType}
                onChange={(v) => handleTypeMappingChange(dbType, v)}
                style={{ width: '45%' }}
              >
                <Select.Option value="string">string</Select.Option>
                <Select.Option value="integer">integer</Select.Option>
                <Select.Option value="number">number</Select.Option>
                <Select.Option value="boolean">boolean</Select.Option>
                <Select.Option value="object">object</Select.Option>
                <Select.Option value="array">array</Select.Option>
              </Select>
              <Button
                icon={<DeleteOutlined />}
                onClick={() => handleRemoveTypeMapping(dbType)}
                danger
              />
            </Input.Group>
          </Form.Item>
        ))}

        <Button
          icon={<PlusOutlined />}
          onClick={handleAddTypeMapping}
          style={{ marginBottom: 16 }}
        >
          添加类型映射
        </Button>

        <Divider orientation="left">高级选项</Divider>

        <Form.Item label="自动从数据库注释生成 description">
          <Switch
            checked={rules.generateDescriptions}
            onChange={(v) => onChange({ ...rules, generateDescriptions: v })}
          />
        </Form.Item>

        <Form.Item label="智能推断约束（如 email → format: email）">
          <Switch
            checked={rules.inferConstraints}
            onChange={(v) => onChange({ ...rules, inferConstraints: v })}
          />
        </Form.Item>
      </Form>
    </div>
  );
};
```

### 2.6 MappingPreview 组件

```typescript
// components/studios/schema/components/MappingPreview.tsx
import { FC, useState } from 'react';
import { Card, Tabs, Collapse, Tag, Typography, Space } from 'antd';
import { FileTextOutlined } from '@ant-design/icons';
import type { MappingResult, TableMapping } from '../types/schema';

interface MappingPreviewProps {
  result: MappingResult;
}

const { Panel } = Collapse;
const { Text } = Typography;

export const MappingPreview: FC<MappingPreviewProps> = ({ result }) => {
  const [activeView, setActiveView] = useState<'visual' | 'json'>('visual');

  return (
    <div className="mapping-preview">
      <Space style={{ marginBottom: 16 }}>
        <Text strong>AI 置信度：</Text>
        <Tag color={result.confidence > 0.8 ? 'green' : result.confidence > 0.5 ? 'orange' : 'red'}>
          {(result.confidence * 100).toFixed(0)}%
        </Tag>
      </Space>

      <Tabs activeKey={activeView} onChange={(k) => setActiveView(k as any)}>
        <Tabs.TabPane tab="可视化预览" key="visual">
          <Collapse defaultActiveKey={result.mappings.map((_, i) => String(i))}>
            {result.mappings.map((mapping, index) => (
              <Panel
                header={
                  <Space>
                    <FileTextOutlined />
                    <Text strong>{mapping.tableName}</Text>
                    <Text type="secondary">→</Text>
                    <Text code>{mapping.schemaName}</Text>
                  </Space>
                }
                key={String(index)}
              >
                <TableMappingDetail mapping={mapping} />
              </Panel>
            ))}
          </Collapse>
        </Tabs.TabPane>

        <Tabs.TabPane tab="JSON 预览" key="json">
          <Card>
            <pre style={{ maxHeight: 400, overflow: 'auto' }}>
              {JSON.stringify(result.generatedSchemas, null, 2)}
            </pre>
          </Card>
        </Tabs.TabPane>
      </Tabs>

      {result.aiExplanation && (
        <Card type="inner" title="AI 说明" style={{ marginTop: 16 }}>
          <Text>{result.aiExplanation}</Text>
        </Card>
      )}
    </div>
  );
};

const TableMappingDetail: FC<{ mapping: TableMapping }> = ({ mapping }) => {
  const columns = [
    {
      title: '数据库列',
      dataIndex: 'columnName',
      key: 'columnName'
    },
    {
      title: '→',
      key: 'arrow',
      width: 30,
      render: () => '→'
    },
    {
      title: 'Schema 属性',
      dataIndex: 'fieldName',
      key: 'fieldName'
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      render: (type: string) => <Tag>{type}</Tag>
    },
    {
      title: '描述',
      dataIndex: 'description',
      key: 'description'
    },
    {
      title: '约束',
      dataIndex: 'constraints',
      key: 'constraints',
      render: (constraints: Record<string, any>) => (
        <Space wrap>
          {Object.entries(constraints || {}).map(([key, value]) => (
            <Tag key={key} color="blue">
              {key}: {String(value)}
            </Tag>
          ))}
        </Space>
      )
    }
  ];

  return (
    <table className="mapping-detail-table" style={{ width: '100%' }}>
      <thead>
        <tr>
          {columns.map(col => (
            <th key={col.key} style={{ padding: '8px', textAlign: 'left' }}>
              {col.title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {mapping.fields.map((field, i) => (
          <tr key={i}>
            <td style={{ padding: '8px' }}>{mapping.fields[i].columnName}</td>
            <td style={{ padding: '8px' }}>→</td>
            <td style={{ padding: '8px' }}><Text code>{mapping.fields[i].fieldName}</Text></td>
            <td style={{ padding: '8px' }}><Tag>{mapping.fields[i].type}</Tag></td>
            <td style={{ padding: '8px' }}>{mapping.fields[i].description || '-'}</td>
            <td style={{ padding: '8px' }}>
              <Space wrap>
                {Object.entries(mapping.fields[i].constraints || {}).map(([key, value]) => (
                  <Tag key={key} color="blue">{key}: {String(value)}</Tag>
                ))}
              </Space>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};
```

### 2.7 FileImporter 组件

```typescript
// components/studios/schema/components/FileImporter.tsx
import { FC, useState } from 'react';
import { Card, Select, Upload, Button, message, Typography, List, Tag } from 'antd';
import { InboxOutlined, FileTextOutlined } from '@ant-design/icons';
import { useSchemaStore } from '../store/schemaStore';
import { schemaApi } from '../api/schemaApi';
import type { ImportFileFormat, ConversionResult } from '../types/schema';

interface FileImporterProps {
  onConfirmed: () => Promise<void>;
  disabled?: boolean;
}

const { Dragger } = Upload;
const { Text } = Typography;

export const FileImporter: FC<FileImporterProps> = ({
  onConfirmed,
  disabled = false
}) => {
  const store = useSchemaStore();
  const [format, setFormat] = useState<ImportFileFormat>('json-schema');
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const [conversionResult, setConversionResult] = useState<ConversionResult | null>(null);

  const handleFileUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      setFileContent(e.target?.result as string);
      setFileName(file.name);
      setConversionResult(null);
    };
    reader.readAsText(file);
    return false;
  };

  const handleConvert = async () => {
    if (!fileContent) {
      message.warning('请先上传文件');
      return;
    }

    setConverting(true);
    try {
      const result = await schemaApi.importFile({
        format,
        fileContent,
        fileName: fileName!
      });
      setConversionResult(result);

      if (result.errors.length > 0) {
        message.warning(`转换完成，但有 ${result.errors.length} 个错误需要处理`);
      } else {
        message.success('文件转换成功');
      }
    } catch (error) {
      message.error(`转换失败：${error.message}`);
    } finally {
      setConverting(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!conversionResult) return;

    try {
      await schemaApi.applyConversion({
        draftId: store.activeDraft!.id,
        conversionResult
      });
      await onConfirmed();
      message.success('导入成功');
    } catch (error) {
      message.error(`导入失败：${error.message}`);
    }
  };

  return (
    <div className="file-importer">
      <Card title="步骤 1：选择文件格式" style={{ marginBottom: 16 }}>
        <Select
          value={format}
          onChange={setFormat}
          style={{ width: 300 }}
          disabled={disabled}
        >
          <Select.Option value="json-schema">JSON Schema</Select.Option>
          <Select.Option value="openapi">OpenAPI (Swagger)</Select.Option>
          <Select.Option value="graphql">GraphQL SDL</Select.Option>
          <Select.Option value="avro">Apache Avro</Select.Option>
        </Select>
      </Card>

      <Card title="步骤 2：上传文件" style={{ marginBottom: 16 }}>
        <Dragger
          accept={getAcceptFormats(format)}
          beforeUpload={handleFileUpload}
          showUploadList={false}
          disabled={disabled}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p className="ant-upload-text">点击或拖拽文件到此区域</p>
          <p className="ant-upload-hint">
            支持 {getAcceptFormats(format)} 格式文件
          </p>
        </Dragger>

        {fileName && (
          <div style={{ marginTop: 16 }}>
            <Tag icon={<FileTextOutlined />} color="blue">{fileName}</Tag>
            <Button
              type="primary"
              onClick={handleConvert}
              loading={converting}
              disabled={disabled}
              style={{ marginLeft: 16 }}
            >
              开始转换
            </Button>
          </div>
        )}
      </Card>

      {conversionResult && (
        <Card title="步骤 3：确认转换结果">
          {conversionResult.errors.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <Text type="danger" strong>错误 ({conversionResult.errors.length})：</Text>
              <List
                size="small"
                dataSource={conversionResult.errors}
                renderItem={(error) => (
                  <List.Item>
                    <Text type="danger">{error.path}: {error.message}</Text>
                  </List.Item>
                )}
              />
            </div>
          )}

          {conversionResult.warnings.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <Text type="warning" strong>警告 ({conversionResult.warnings.length})：</Text>
              <List
                size="small"
                dataSource={conversionResult.warnings}
                renderItem={(warning) => (
                  <List.Item>
                    <Text type="warning">{warning.path}: {warning.message}</Text>
                  </List.Item>
                )}
              />
            </div>
          )}

          <Card type="inner" title="转换后的 JSON Schema">
            <pre style={{ maxHeight: 300, overflow: 'auto' }}>
              {JSON.stringify(conversionResult.convertedSchema, null, 2)}
            </pre>
          </Card>

          {conversionResult.conversionNotes.length > 0 && (
            <Card type="inner" title="转换说明" style={{ marginTop: 16 }}>
              <List
                size="small"
                dataSource={conversionResult.conversionNotes}
                renderItem={(note) => (
                  <List.Item><Text>{note}</Text></List.Item>
                )}
              />
            </Card>
          )}

          <div style={{ marginTop: 16 }}>
            <Button
              type="primary"
              onClick={handleConfirmImport}
              disabled={disabled || conversionResult.errors.length > 0}
            >
              确认并导入
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
};

function getAcceptFormats(format: ImportFileFormat): string {
  switch (format) {
    case 'json-schema':
    case 'openapi':
    case 'avro':
      return '.json,.yaml,.yml';
    case 'graphql':
      return '.graphql,.gql';
    default:
      return '*';
  }
}
```

### 2.8 AIGenerator 组件

```typescript
// components/studios/schema/components/AIGenerator.tsx
import { FC, useState, useEffect, useRef } from 'react';
import { Card, Upload, Input, Button, message, Progress, Typography, Spin } from 'antd';
import { InboxOutlined, RobotOutlined, StopOutlined } from '@ant-design/icons';
import { useSchemaStore } from '../store/schemaStore';
import { aiApi } from '../../shared/api/aiApi';
import type { AITaskStatus, GeneratedSchemaResult } from '../types/schema';

interface AIGeneratorProps {
  onConfirmed: () => Promise<void>;
  disabled?: boolean;
}

const { Dragger } = Upload;
const { TextArea } = Input;
const { Text } = Typography;

export const AIGenerator: FC<AIGeneratorProps> = ({
  onConfirmed,
  disabled = false
}) => {
  const store = useSchemaStore();
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [documentName, setDocumentName] = useState<string | null>(null);
  const [context, setContext] = useState('');
  const [taskId, setTaskId] = useState<string | null>(null);
  const [taskStatus, setTaskStatus] = useState<AITaskStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<GeneratedSchemaResult | null>(null);
  const pollRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const handleDocumentUpload = async (file: File) => {
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('purpose', 'schema-generation');

      const uploadResult = await aiApi.uploadDocument(formData);
      setDocumentId(uploadResult.documentId);
      setDocumentName(file.name);
      message.success('文档上传成功');
    } catch (error) {
      message.error(`文档上传失败：${error.message}`);
    }
    return false;
  };

  const handleGenerate = async () => {
    if (!documentId) {
      message.warning('请先上传需求文档');
      return;
    }

    setTaskStatus('pending');
    setProgress(0);

    try {
      const response = await aiApi.generateSchema({
        documentId,
        additionalContext: context || undefined
      });
      setTaskId(response.taskId);
      setTaskStatus('running');

      pollTaskStatus(response.taskId);
    } catch (error) {
      message.error(`启动生成任务失败：${error.message}`);
      setTaskStatus('failed');
    }
  };

  const pollTaskStatus = async (taskId: string) => {
    pollRef.current = setInterval(async () => {
      try {
        const status = await aiApi.getTaskStatus(taskId);
        setTaskStatus(status.status);
        setProgress(status.progress || 0);

        if (status.status === 'completed') {
          if (pollRef.current) clearInterval(pollRef.current);
          setResult(status.result as GeneratedSchemaResult);
          message.success('Schema 生成完成');
        } else if (status.status === 'failed') {
          if (pollRef.current) clearInterval(pollRef.current);
          message.error(`生成失败：${status.errorMessage}`);
        }
      } catch (error) {
        if (pollRef.current) clearInterval(pollRef.current);
        setTaskStatus('failed');
        message.error(`查询任务状态失败：${error.message}`);
      }
    }, 2000);
  };

  const handleCancel = () => {
    if (pollRef.current) clearInterval(pollRef.current);
    if (taskId) {
      aiApi.cancelTask(taskId).catch(() => {});
    }
    setTaskStatus('idle');
    setProgress(0);
  };

  const handleConfirmUse = async () => {
    if (!result) return;

    try {
      await store.updateDraftContent(result.schema);
      await onConfirmed();
      message.success('AI 生成的 Schema 已应用');
    } catch (error) {
      message.error(`应用失败：${error.message}`);
    }
  };

  return (
    <div className="ai-generator">
      <Card title="步骤 1：上传需求文档" style={{ marginBottom: 16 }}>
        <Dragger
          accept=".pdf,.doc,.docx,.md,.txt"
          beforeUpload={handleDocumentUpload}
          showUploadList={false}
          disabled={disabled || taskStatus === 'running'}
        >
          <p className="ant-upload-drag-icon">
            <RobotOutlined />
          </p>
          <p className="ant-upload-text">点击或拖拽需求文档到此区域</p>
          <p className="ant-upload-hint">
            支持 PDF、Word、Markdown、纯文本格式
          </p>
        </Dragger>

        {documentName && (
          <div style={{ marginTop: 16 }}>
            <Text>已上传：<Text strong>{documentName}</Text></Text>
          </div>
        )}
      </Card>

      <Card title="步骤 2：补充说明（可选）" style={{ marginBottom: 16 }}>
        <TextArea
          value={context}
          onChange={(e) => setContext(e.target.value)}
          placeholder="请补充说明 Schema 的特殊要求，例如：&#10;- 需要包含哪些字段&#10;- 字段之间的约束关系&#10;- 命名规范要求&#10;- 特定业务规则"
          rows={6}
          disabled={disabled || taskStatus === 'running'}
        />
      </Card>

      <Card title="步骤 3：生成 Schema">
        {taskStatus === 'idle' && (
          <Button
            type="primary"
            icon={<RobotOutlined />}
            onClick={handleGenerate}
            disabled={!documentId || disabled}
            size="large"
          >
            开始 AI 生成
          </Button>
        )}

        {(taskStatus === 'pending' || taskStatus === 'running') && (
          <div style={{ textAlign: 'center', padding: '24px 0' }}>
            <Spin size="large" />
            <Progress
              percent={progress}
              status="active"
              style={{ marginTop: 16, maxWidth: 400, margin: '16px auto 0' }}
            />
            <div style={{ marginTop: 16 }}>
              <Text type="secondary">
                {taskStatus === 'pending' ? '任务排队中...' : 'AI 正在分析文档并生成 Schema...'}
              </Text>
            </div>
            <Button
              icon={<StopOutlined />}
              onClick={handleCancel}
              style={{ marginTop: 16 }}
              danger
            >
              取消
            </Button>
          </div>
        )}

        {taskStatus === 'failed' && (
          <div style={{ textAlign: 'center', padding: '24px 0' }}>
            <Text type="danger">生成失败，请检查文档格式或重试</Text>
            <div style={{ marginTop: 16 }}>
              <Button onClick={() => { setTaskStatus('idle'); setProgress(0); }}>
                重试
              </Button>
            </div>
          </div>
        )}

        {taskStatus === 'completed' && result && (
          <div>
            <Card type="inner" title="生成结果预览">
              <div style={{ marginBottom: 8 }}>
                <Text>AI 置信度：</Text>
                <Progress
                  percent={Math.round(result.confidence * 100)}
                  size="small"
                  style={{ width: 200, display: 'inline-block', marginLeft: 8 }}
                  status={result.confidence > 0.8 ? 'success' : result.confidence > 0.5 ? 'normal' : 'exception'}
                />
              </div>

              <pre style={{ maxHeight: 300, overflow: 'auto', background: '#f5f5f5', padding: 12, borderRadius: 4 }}>
                {JSON.stringify(result.schema, null, 2)}
              </pre>
            </Card>

            <Card type="inner" title="AI 说明" style={{ marginTop: 16 }}>
              <Text>{result.explanation}</Text>
            </Card>

            {result.alternatives && result.alternatives.length > 0 && (
              <Card type="inner" title="备选方案" style={{ marginTop: 16 }}>
                {result.alternatives.map((alt, i) => (
                  <Card
                    key={i}
                    size="small"
                    title={`方案 ${i + 1}`}
                    style={{ marginBottom: 8 }}
                    extra={
                      <Button
                        size="small"
                        onClick={() => setResult({ ...result, schema: alt })}
                      >
                        使用此方案
                      </Button>
                    }
                  >
                    <pre style={{ maxHeight: 200, overflow: 'auto' }}>
                      {JSON.stringify(alt, null, 2)}
                    </pre>
                  </Card>
                ))}
              </Card>
            )}

            <div style={{ marginTop: 16 }}>
              <Button
                type="primary"
                onClick={handleConfirmUse}
                disabled={disabled}
                size="large"
              >
                确认使用此 Schema
              </Button>
              <Button
                onClick={() => { setTaskStatus('idle'); setResult(null); }}
                style={{ marginLeft: 8 }}
              >
                重新生成
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
};
```

### 2.9 VisualEditorTab 组件

```typescript
// components/studios/schema/tabs/VisualEditorTab.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Button, Table, Modal, Form, Input, Select, Switch, InputNumber, message, Empty, Tag, Space } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined } from '@ant-design/icons';
import { useSchemaStore } from '../store/schemaStore';
import { FieldEditorModal } from '../components/FieldEditorModal';
import { NestedObjectEditor } from '../components/NestedObjectEditor';
import { ArrayFieldEditor } from '../components/ArrayFieldEditor';
import { RealtimeValidation } from '../components/RealtimeValidation';
import { validateSchemaDraft } from '../utils/schemaValidators';
import type { JsonSchema, SchemaField, SchemaProperty } from '../types/schema';

export const VisualEditorTab: FC = () => {
  const store = useSchemaStore();
  const [fields, setFields] = useState<SchemaField[]>([]);
  const [nestedObjects, setNestedObjects] = useState<SchemaProperty[]>([]);
  const [arrayFields, setArrayFields] = useState<SchemaProperty[]>([]);
  const [fieldModalVisible, setFieldModalVisible] = useState(false);
  const [editingField, setEditingField] = useState<SchemaField | null>(null);
  const [objectModalVisible, setObjectModalVisible] = useState(false);
  const [arrayModalVisible, setArrayModalVisible] = useState(false);
  const [validationIssues, setValidationIssues] = useState<any[]>([]);

  useEffect(() => {
    if (store.activeDraft?.content?.schemaContent) {
      parseSchemaToFields(store.activeDraft.content.schemaContent);
    }
  }, [store.activeDraft]);

  const parseSchemaToFields = (schema: JsonSchema) => {
    const parsedFields: SchemaField[] = [];
    const parsedNested: SchemaProperty[] = [];
    const parsedArrays: SchemaProperty[] = [];
    const required = schema.required || [];

    if (schema.properties) {
      for (const [name, prop] of Object.entries(schema.properties)) {
        if (prop.type === 'object' && prop.properties) {
          parsedNested.push({ name, schema: prop, required: required.includes(name) });
        } else if (prop.type === 'array') {
          parsedArrays.push({ name, schema: prop, required: required.includes(name) });
        } else {
          parsedFields.push({
            name,
            type: prop.type || 'string',
            required: required.includes(name),
            description: prop.description || '',
            constraints: extractConstraints(prop),
            format: prop.format
          });
        }
      }
    }

    setFields(parsedFields);
    setNestedObjects(parsedNested);
    setArrayFields(parsedArrays);
    runRealtimeValidation(parsedFields, parsedNested, parsedArrays, schema);
  };

  const extractConstraints = (prop: any): Record<string, any> => {
    const constraints: Record<string, any> = {};
    if (prop.maxLength !== undefined) constraints.maxLength = prop.maxLength;
    if (prop.minLength !== undefined) constraints.minLength = prop.minLength;
    if (prop.minimum !== undefined) constraints.minimum = prop.minimum;
    if (prop.maximum !== undefined) constraints.maximum = prop.maximum;
    if (prop.pattern !== undefined) constraints.pattern = prop.pattern;
    if (prop.enum !== undefined) constraints.enum = prop.enum;
    if (prop.readOnly !== undefined) constraints.readOnly = prop.readOnly;
    if (prop.writeOnly !== undefined) constraints.writeOnly = prop.writeOnly;
    return constraints;
  };

  const runRealtimeValidation = (
    fields: SchemaField[],
    nested: SchemaProperty[],
    arrays: SchemaProperty[],
    schema: JsonSchema
  ) => {
    const issues = validateSchemaDraft({
      ...schema,
      properties: {
        ...schema.properties,
        ...Object.fromEntries(fields.map(f => [f.name, fieldToSchema(f)])),
        ...Object.fromEntries(nested.map(n => [n.name, n.schema])),
        ...Object.fromEntries(arrays.map(a => [a.name, a.schema]))
      },
      required: [
        ...fields.filter(f => f.required).map(f => f.name),
        ...nested.filter(n => n.required).map(n => n.name),
        ...arrays.filter(a => a.required).map(a => a.name)
      ]
    });
    setValidationIssues(issues);
  };

  const fieldToSchema = (field: SchemaField): any => {
    const prop: any = { type: field.type };
    if (field.description) prop.description = field.description;
    if (field.format) prop.format = field.format;
    Object.assign(prop, field.constraints);
    return prop;
  };

  const syncToStore = (updatedFields: SchemaField[], updatedNested: SchemaProperty[], updatedArrays: SchemaProperty[]) => {
    const schema: JsonSchema = {
      ...store.activeDraft!.content!.schemaContent!,
      type: 'object',
      properties: {},
      required: []
    };

    for (const f of updatedFields) {
      schema.properties![f.name] = fieldToSchema(f);
      if (f.required) schema.required!.push(f.name);
    }
    for (const n of updatedNested) {
      schema.properties![n.name] = n.schema;
      if (n.required) schema.required!.push(n.name);
    }
    for (const a of updatedArrays) {
      schema.properties![a.name] = a.schema;
      if (a.required) schema.required!.push(a.name);
    }

    store.updateDraftContent(schema);
    runRealtimeValidation(updatedFields, updatedNested, updatedArrays, schema);
  };

  const handleAddField = (field: SchemaField) => {
    const updated = [...fields, field];
    setFields(updated);
    syncToStore(updated, nestedObjects, arrayFields);
    setFieldModalVisible(false);
  };

  const handleEditField = (field: SchemaField) => {
    const updated = fields.map(f => f.name === field.name ? field : f);
    setFields(updated);
    syncToStore(updated, nestedObjects, arrayFields);
    setFieldModalVisible(false);
    setEditingField(null);
  };

  const handleDeleteField = (name: string) => {
    const updated = fields.filter(f => f.name !== name);
    setFields(updated);
    syncToStore(updated, nestedObjects, arrayFields);
  };

  const handleAddNestedObject = (prop: SchemaProperty) => {
    const updated = [...nestedObjects, prop];
    setNestedObjects(updated);
    syncToStore(fields, updated, arrayFields);
    setObjectModalVisible(false);
  };

  const handleAddArrayField = (prop: SchemaProperty) => {
    const updated = [...arrayFields, prop];
    setArrayFields(updated);
    syncToStore(fields, nestedObjects, updated);
    setArrayModalVisible(false);
  };

  if (!store.activeSchema || !store.activeDraft) {
    return (
      <Card>
        <Empty description="请选择或创建一个 Schema 资产" />
      </Card>
    );
  }

  const fieldColumns = [
    {
      title: '字段名',
      dataIndex: 'name',
      key: 'name',
      render: (name: string) => <code>{name}</code>
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      render: (type: string) => <Tag color="blue">{type}</Tag>
    },
    {
      title: '必填',
      dataIndex: 'required',
      key: 'required',
      render: (required: boolean) => required ? <Tag color="red">是</Tag> : <Tag>否</Tag>
    },
    {
      title: '格式',
      dataIndex: 'format',
      key: 'format',
      render: (format: string) => format || '-'
    },
    {
      title: '约束',
      key: 'constraints',
      render: (_: any, record: SchemaField) => {
        const entries = Object.entries(record.constraints || {});
        if (entries.length === 0) return '-';
        return (
          <Space wrap>
            {entries.map(([key, value]) => (
              <Tag key={key}>{key}: {String(value)}</Tag>
            ))}
          </Space>
        );
      }
    },
    {
      title: '描述',
      dataIndex: 'description',
      key: 'description',
      ellipsis: true
    },
    {
      title: '操作',
      key: 'actions',
      render: (_: any, record: SchemaField) => (
        <Space>
          <Button
            type="link"
            icon={<EditOutlined />}
            onClick={() => {
              setEditingField(record);
              setFieldModalVisible(true);
            }}
          >
            编辑
          </Button>
          <Button
            type="link"
            icon={<DeleteOutlined />}
            danger
            onClick={() => handleDeleteField(record.name)}
          >
            删除
          </Button>
        </Space>
      )
    }
  ];

  return (
    <div className="visual-editor-tab">
      <RealtimeValidation issues={validationIssues} />

      <Card title="字段定义" style={{ marginBottom: 16 }}>
        <Table
          dataSource={fields}
          columns={fieldColumns}
          rowKey="nameName"
          pagination={false}
          size="small"
        />
        <Button
          icon={<PlusOutlined />}
          onClick={() => {
            setEditingField(null);
            setFieldModalVisible(true);
          }}
          style={{ marginTop: 16 }}
          type="dashed"
          block
        >
          添加字段
        </Button>
      </Card>

      <Card title="嵌套对象" style={{ marginBottom: 16 }}>
        {nestedObjects.map((obj, index) => (
          <NestedObjectEditor
            key={obj.name}
            property={obj}
            onChange={(updated) => {
              const newNested = [...nestedObjects];
              newNested[index] = updated;
              setNestedObjects(newNested);
              syncToStore(fields, newNested, arrayFields);
            }}
            onRemove={() => {
              const newNested = nestedObjects.filter((_, i) => i !== index);
              setNestedObjects(newNested);
              syncToStore(fields, newNested, arrayFields);
            }}
          />
        ))}
        <Button
          icon={<PlusOutlined />}
          onClick={() => setObjectModalVisible(true)}
          type="dashed"
          block
        >
          添加嵌套对象
        </Button>
      </Card>

      <Card title="数组字段" style={{ marginBottom: 16 }}>
        {arrayFields.map((arr, index) => (
          <ArrayFieldEditor
            key={arr.name}
            property={arr}
            onChange={(updated) => {
              const newArr = [...arrayFields];
              newArr[index] = updated;
              setArrayFields(newArr);
              syncToStore(fields, nestedObjects, newArr);
            }}
            onRemove={() => {
              const newArr = arrayFields.filter((_, i) => i !== index);
              setArrayFields(newArr);
              syncToStore(fields, nestedObjects, newArr);
            }}
          />
        ))}
        <Button
          icon={<PlusOutlined />}
          onClick={() => setArrayModalVisible(true)}
          type="dashed"
          block
        >
          添加数组字段
        </Button>
      </Card>

      <FieldEditorModal
        visible={fieldModalVisible}
        field={editingField}
        onOk={editingField ? handleEditField : handleAddField}
        onCancel={() => {
          setFieldModalVisible(false);
          setEditingField(null);
        }}
      />

      <Modal
        title="添加嵌套对象"
        open={objectModalVisible}
        onCancel={() => setObjectModalVisible(false)}
        footer={null}
      >
        <NestedObjectForm
          onSubmit={(prop) => {
            handleAddNestedObject(prop);
            setObjectModalVisible(false);
          }}
        />
      </Modal>

      <Modal
        title="添加数组字段"
        open={arrayModalVisible}
        onCancel={() => setArrayModalVisible(false)}
        footer={null}
      >
        <ArrayFieldForm
          onSubmit={(prop) => {
            handleAddArrayField(prop);
            setArrayModalVisible(false);
          }}
        />
      </Modal>
    </div>
  );
};
```

### 2.10 FieldEditorModal 组件

```typescript
// components/studios/schema/components/FieldEditorModal.tsx
import { FC, useEffect } from 'react';
import { Modal, Form, Input, Select, Switch, InputNumber, Card, Divider } from 'antd';
import type { SchemaField } from '../types/schema';

interface FieldEditorModalProps {
  visible: boolean;
  field: SchemaField | null;
  onOk: (field: SchemaField) => void;
  onCancel: () => void;
}

const fieldTypeOptions = [
  { value: 'string', label: 'string' },
  { value: 'integer', label: 'integer' },
  { value: 'number', label: 'number' },
  { value: 'boolean', label: 'boolean' }
];

const stringFormatOptions = [
  { value: '', label: '无' },
  { value: 'date', label: 'date' },
  { value: 'date-time', label: 'date-time' },
  { value: 'time', label: 'time' },
  { value: 'email', label: 'email' },
  { value: 'uri', label: 'uri' },
  { value: 'uuid', label: 'uuid' },
  { value: 'ipv4', label: 'ipv4' },
  { value: 'ipv6', label: 'ipv6' },
  { value: 'hostname', label: 'hostname' },
  { value: 'regex', label: 'regex' }
];

export const FieldEditorModal: FC<FieldEditorModalProps> = ({
  visible,
  field,
  onOk,
  onCancel
}) => {
  const [form] = Form.useForm();
  const fieldType = Form.useWatch('type', form);

  useEffect(() => {
    if (visible && field) {
      form.setFieldsValue({
        name: field.name,
        type: field.type,
        required: field.required,
        description: field.description,
        format: field.format || '',
        maxLength: field.constraints?.maxLength,
        minLength: field.constraints?.minLength,
        minimum: field.constraints?.minimum,
        maximum: field.constraints?.maximum,
        pattern: field.constraints?.pattern,
        readOnly: field.constraints?.readOnly || false,
        enum: field.constraints?.enum?.join(', ') || ''
      });
    } else if (visible) {
      form.resetFields();
      form.setFieldsValue({ type: 'string', required: false });
    }
  }, [visible, field, form]);

  const handleOk = () => {
    form.validateFields().then((values) => {
      const constraints: Record<string, any> = {};

      if (values.type === 'string') {
        if (values.maxLength !== undefined) constraints.maxLength = values.maxLength;
        if (values.minLength !== undefined) constraints.minLength = values.minLength;
        if (values.pattern) constraints.pattern = values.pattern;
        if (values.enum) constraints.enum = values.enum.split(',').map((s: string) => s.trim()).filter(Boolean);
      }

      if (values.type === 'integer' || values.type === 'number') {
        if (values.minimum !== undefined) constraints.minimum = values.minimum;
        if (values.maximum !== undefined) constraints.maximum = values.maximum;
      }

      if (values.readOnly) constraints.readOnly = true;

      const schemaField: SchemaField = {
        name: values.name,
        type: values.type,
        required: values.required,
        description: values.description || '',
        format: values.format || undefined,
        constraints
      };

      onOk(schemaField);
    });
  };

  return (
    <Modal
      title={field ? '编辑字段' : '添加字段'}
      open={visible}
      onOk={handleOk}
      onCancel={onCancel}
      width={600}
    >
      <Form form={form} layout="vertical">
        <Form.Item
          label="字段名"
          name="name"
          rules={[
            { required: true, message: '请输入字段名' },
            { pattern: /^[a-zA-Z_][a-zA-Z0-9_]*$/, message: '字段名只能包含字母、数字和下划线，且不能以数字开头' }
          ]}
        >
          <Input placeholder="fieldName" disabled={!!field} />
        </Form.Item>

        <Form.Item
          label="类型"
          name="type"
          rules={[{ required: true, message: '请选择类型' }]}
        >
          <Select options={fieldTypeOptions} />
        </Form.Item>

        <Form.Item label="是否必填" name="required" valuePropName="checked">
          <Switch />
        </Form.Item>

        <Form.Item label="描述" name="description">
          <Input.TextArea rows={2} placeholder="字段描述" />
        </Form.Item>

        {fieldType === 'string' && (
          <>
            <Divider orientation="left">字符串约束</Divider>

            <Form.Item label="格式" name="format">
              <Select options={stringFormatOptions} allowClear placeholder="选择格式" />
            </Form.Item>

            <Form.Item label="最大长度" name="maxLength">
              <InputNumber min={0} style={{ width: '100%' }} placeholder="maxLength" />
            </Form.Item>

            <Form.Item label="最小长度" name="minLength">
              <InputNumber min={0} style={{ width: '100%' }} placeholder="minLength" />
            </Form.Item>

            <Form.Item label="正则表达式" name="pattern">
              <Input placeholder="^pattern$" />
            </Form.Item>

            <Form.Item label="枚举值（逗号分隔）" name="enum">
              <Input placeholder="value1, value2, value3" />
            </Form.Item>
          </>
        )}

        {(fieldType === 'integer' || fieldType === 'number') && (
          <>
            <Divider orientation="left">数值约束</Divider>

            <Form.Item label="最小值" name="minimum">
              <InputNumber style={{ width: '100%' }} placeholder="minimum" />
            </Form.Item>

            <Form.Item label="最大值" name="maximum">
              <InputNumber style={{ width: '100%' }} placeholder="maximum" />
            </Form.Item>
          </>
        )}

        <Divider orientation="left">其他</Divider>

        <Form.Item label="只读" name="readOnly" valuePropName="checked">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
};
```

### 2.11 JsonEditorTab 组件

```typescript
// components/studios/schema/tabs/JsonEditorTab.tsx
import { FC, useState, useEffect, useRef } from 'react';
import { Card, Button, Space, message, Typography, Alert, Empty } from 'antd';
import { FormatPainterOutlined, CheckOutlined, SyncOutlined } from '@ant-design/icons';
import { useSchemaStore } from '../store/schemaStore';
import { schemaApi } from '../api/schemaApi';
import { validateJsonSchema } from '../utils/schemaValidators';

const { Text } = Typography;

interface JsonEditorTabProps {}

export const JsonEditorTab: FC<JsonEditorTabProps> = () => {
  const store = useSchemaStore();
  const [jsonText, setJsonText] = useState('');
  const [syntaxErrors, setSyntaxErrors] = useState<Array<{ line: number; column: number; message: string }>>([]);
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<any>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (store.activeDraft?.content?.schemaContent) {
      setJsonText(JSON.stringify(store.activeDraft.content.schemaContent, null, 2));
      setSyntaxErrors([]);
      setValidationResult(null);
    }
  }, [store.activeDraft]);

  const handleTextChange = (value: string) => {
    setJsonText(value);
    checkSyntax(value);
  };

  const checkSyntax = (text: string) => {
    try {
      JSON.parse(text);
      setSyntaxErrors([]);
    } catch (error: any) {
      const match = error.message.match(/position (\d+)/);
      if (match) {
        const pos = parseInt(match[1]);
        const lines = text.substring(0, pos).split('\n');
        setSyntaxErrors([{
          line: lines.length,
          column: lines[lines.length - 1].length,
          message: error.message
        }]);
      } else {
        setSyntaxErrors([{ line: 1, column: 1, message: error.message }]);
      }
    }
  };

  const handleFormat = () => {
    try {
      const parsed = JSON.parse(jsonText);
      setJsonText(JSON.stringify(parsed, null, 2));
      setSyntaxErrors([]);
      message.success('格式化完成');
    } catch (error) {
      message.error('JSON 语法错误，无法格式化');
    }
  };

  const handleValidate = async () => {
    try {
      const schema = JSON.parse(jsonText);
      const localIssues = validateJsonSchema(schema);

      if (localIssues.length > 0) {
        setValidationResult({
          status: 'failed',
          errors: localIssues.filter(i => i.severity === 'error'),
          warnings: localIssues.filter(i => i.severity === 'warning'),
          suggestions: localIssues.filter(i => i.severity === 'suggestion')
        });
        return;
      }

      setValidating(true);
      const result = await schemaApi.validate({
        draftId: store.activeDraft!.id,
        validatorVersion: 'schema-validator-v1',
        checks: ['syntax', 'type-completeness', 'constraint-reasonability']
      });
      setValidationResult(result);
    } catch (error) {
      message.error(`校验失败：${error.message}`);
    } finally {
      setValidating(false);
    }
  };

  const handleSyncToVisual = () => {
    try {
      const schema = JSON.parse(jsonText);
      store.updateDraftContent(schema);
      message.success('已同步到可视化编辑');
    } catch (error) {
      message.error('JSON 语法错误，无法同步');
    }
  };

  if (!store.activeSchema || !store.activeDraft) {
    return (
      <Card>
        <Empty description="请选择或创建一个 Schema 资产" />
      </Card>
    );
  }

  return (
    <div className="json-editor-tab">
      <Card
        title="JSON Schema 编辑器"
        extra={
          <Space>
            <Button
              icon={<FormatPainterOutlined />}
              onClick={handleFormat}
              disabled={syntaxErrors.length > 0}
            >
              格式化
            </Button>
            <Button
              icon={<CheckOutlined />}
              onClick={handleValidate}
              loading={validating}
              disabled={syntaxErrors.length > 0}
            >
              验证 Schema
            </Button>
            <Button
              icon={<SyncOutlined />}
              onClick={handleSyncToVisual}
              disabled={syntaxErrors.length > 0}
            >
              同步到可视化编辑
            </Button>
          </Space>
        }
      >
        {syntaxErrors.length > 0 && (
          <Alert
            type="error"
            message="JSON 语法错误"
            description={
              <ul>
                {syntaxErrors.map((err, i) => (
                  <li key={i}>行 {err.line}, 列 {err.column}: {err.message}</li>
                ))}
              </ul>
            }
            style={{ marginBottom: 16 }}
          />
        )}

        <textarea
          ref={editorRef}
          value={jsonText}
          onChange={(e) => handleTextChange(e.target.value)}
          style={{
            width: '100%',
            minHeight: 500,
            fontFamily: 'monospace',
            fontSize: 13,
            padding: 12,
            border: '1px solid #d9d9d9',
            borderRadius: 4,
            resize: 'vertical',
            backgroundColor: syntaxErrors.length > 0 ? '#fff2f0' : '#fff'
          }}
          spellCheck={false}
        />
      </Card>

      {validationResult && (
        <Card title="校验结果" style={{ marginTop: 16 }}>
          <Alert
            type={validationResult.status === 'passed' ? 'success' : 'error'}
            message={validationResult.status === 'passed' ? 'Schema 校验通过' : 'Schema 校验失败'}
            style={{ marginBottom: 16 }}
          />

          {validationResult.errors?.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <Text type="danger" strong>错误 ({validationResult.errors.length})：</Text>
              <ul>
                {validationResult.errors.map((err: any, i: number) => (
                  <li key={i}><Text type="danger">{err.path}: {err.message}</Text></li>
                ))}
              </ul>
            </div>
          )}

          {validationResult.warnings?.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <Text type="warning" strong>警告 ({validationResult.warnings.length})：</Text>
              <ul>
                {validationResult.warnings.map((warn: any, i: number) => (
                  <li key={i}><Text type="warning">{warn.path}: {warn.message}</Text></li>
                ))}
              </ul>
            </div>
          )}

          {validationResult.suggestions?.length > 0 && (
            <div>
              <Text type="secondary" strong>建议 ({validationResult.suggestions.length})：</Text>
              <ul>
                {validationResult.suggestions.map((sug: any, i: number) => (
                  <li key={i}><Text type="secondary">{sug.path}: {sug.message}</Text></li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}
    </div>
  );
};
```

### 2.12 ValidationTab 组件

```typescript
// components/studios/schema/tabs/ValidationTab.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Button, Form, Select, Checkbox, Table, Tag, Modal, message, Empty, Space, Typography, Collapse } from 'antd';
import { ThunderboltOutlined, RobotOutlined, MedicineBoxOutlined } from '@ant-design/icons';
import { useSchemaStore } from '../store/schemaStore';
import { schemaApi } from '../api/schemaApi';
import { aiApi } from '../../shared/api/aiApi';
import { AIDiagnosisModal } from '../components/AIDiagnosisModal';
import { FixSuggestionPanel } from '../components/FixSuggestionPanel';
import type { ValidationRun, ValidationError, ValidationWarning, ValidationSuggestion } from '../types/schema';

const { Text } = Typography;
const { Panel } = Collapse;

const availableChecks = [
  { value: 'syntax', label: '语法检查', description: '检查 JSON Schema 语法是否符合规范' },
  { value: 'type-completeness', label: '类型完整性', description: '检查所有字段是否都有明确的类型定义' },
  { value: 'constraint-reasonability', label: '约束合理性', description: '检查约束条件是否合理（如 minLength <= maxLength）' },
  { value: 'metadata-consistency', label: '与数据库元数据一致性', description: '检查 Schema 是否与数据库实际结构一致（需要 Connector 来源）' },
  { value: 'ontology-mapping', label: '与 Ontology 术语映射一致性', description: '检查 Schema 字段是否与本体术语正确映射' }
];

const validatorVersions = [
  { value: 'schema-validator-v1', label: 'Schema Validator v1' },
  { value: 'schema-validator-v1.1', label: 'Schema Validator v1.1' },
  { value: 'schema-validator-v1.2', label: 'Schema Validator v1.2（最新）' }
];

export const ValidationTab: FC = () => {
  const store = useSchemaStore();
  const [form] = Form.useForm();
  const [validating, setValidating] = useState(false);
  const [validationHistory, setValidationHistory] = useState<ValidationRun[]>([]);
  const [selectedRun, setSelectedRun] = useState<ValidationRun | null>(null);
  const [diagnosisModalVisible, setDiagnosisModalVisible] = useState(false);
  const [diagnosisResult, setDiagnosisResult] = useState<any>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [applyingFix, setApplyingFix] = useState(false);

  useEffect(() => {
    if (store.activeDraft) {
      loadValidationHistory();
      form.setFieldsValue({
        validatorVersion: 'schema-validator-v1.2',
        checks: ['syntax', 'type-completeness', 'constraint-reasonability']
      });
    }
  }, [store.activeDraft]);

  const loadValidationHistory = async () => {
    try {
      const result = await schemaApi.getValidationHistory(store.activeDraft!.id);
      setValidationHistory(result.items);
    } catch (error) {
      // 首次可能没有历史
    }
  };

  const handleRunValidation = async () => {
    try {
      const values = await form.validateFields();
      setValidating(true);

      const result = await schemaApi.validate({
        draftId: store.activeDraft!.id,
        validatorVersion: values.validatorVersion,
        checks: values.checks
      });

      setSelectedRun(result);
      setValidationHistory([result, ...validationHistory]);

      if (result.status === 'passed') {
        message.success('校验通过');
      } else {
        message.warning(`校验完成：${result.errors.length} 个错误，${result.warnings.length} 个警告`);
      }
    } catch (error) {
      message.error(`校验失败：${error.message}`);
    } finally {
      setValidating(false);
    }
  };

  const handleAIDiagnosis = async () => {
    if (!selectedRun || selectedRun.errors.length === 0) {
      message.info('没有错误需要诊断');
      return;
    }

    setDiagnosing(true);
    try {
      const result = await aiApi.diagnoseErrors({
        validationErrors: selectedRun.errors,
        schemaContent: store.activeDraft!.content!.schemaContent!
      });
      setDiagnosisResult(result);
      setDiagnosisModalVisible(true);
    } catch (error) {
      message.error(`AI 诊断失败：${error.message}`);
    } finally {
      setDiagnosing(false);
    }
  };

  const handleApplyFix = async (fix: any) => {
    setApplyingFix(true);
    try {
      const currentSchema = store.activeDraft!.content!.schemaContent!;
      const updatedSchema = applyFixToSchema(currentSchema, fix);
      await store.updateDraftContent(updatedSchema);
      message.success('修复已应用，请重新运行校验');
      setDiagnosisModalVisible(false);
    } catch (error) {
      message.error(`应用修复失败：${error.message}`);
    } finally {
      setApplyingFix(false);
    }
  };

  const applyFixToSchema = (schema: any, fix: any): any => {
    const updated = JSON.parse(JSON.stringify(schema));
    const pathParts = fix.path.replace('$.', '').split('.');

    let current = updated;
    for (let i = 0; i < pathParts.length - 1; i++) {
      if (pathParts[i] === 'properties') continue;
      current = current[pathParts[i]];
    }

    const lastPart = pathParts[pathParts.length - 1];

    switch (fix.type) {
      case 'add-description':
        if (current.properties?.[lastPart]) {
          current.properties[lastPart].description = fix.value;
        }
        break;
      case 'add-format':
        if (current.properties?.[lastPart]) {
          current.properties[lastPart].format = fix.value;
        }
        break;
      case 'add-constraint':
        if (current.properties?.[lastPart]) {
          current.properties[lastPart][fix.constraintKey] = fix.value;
        }
        break;
      case 'rename-field':
        if (current.properties?.[lastPart]) {
          const prop = current.properties[lastPart];
          delete current.properties[lastPart];
          current.properties[fix.newName] = prop;
          if (updated.required?.includes(lastPart)) {
            updated.required = updated.required.map((r: string) => r === lastPart ? fix.newName : r);
          }
        }
        break;
    }

    return updated;
  };

  if (!store.activeSchema || !store.activeDraft) {
    return (
      <Card>
        <Empty description="请选择或创建一个 Schema 资产" />
      </Card>
    );
  }

  const historyColumns = [
    {
      title: '时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (value: string) => new Date(value).toLocaleString('zh-CN')
    },
    {
      title: '校验器',
      dataIndex: 'validatorVersion',
      key: 'validatorVersion'
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      render: (status: string) => (
        <Tag color={status === 'passed' ? 'green' : 'red'}>
          {status === 'passed' ? '✓ 通过' : '✗ 失败'}
        </Tag>
      )
    },
    {
      title: '错误',
      key: 'errors',
      render: (_: any, record: ValidationRun) => record.errors.length
    },
    {
      title: '警告',
      key: 'warnings',
      render: (_: any, record: ValidationRun) => record.warnings.length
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
      render: (_: any, record: ValidationRun) => (
        <Button type="link" onClick={() => setSelectedRun(record)}>
          查看
        </Button>
      )
    }
  ];

  return (
    <div className="validation-tab">
      <Card title="校验配置" style={{ marginBottom: 16 }}>
        <Form form={form} layout="vertical">
          <Form.Item
            label="校验器版本"
            name="validatorVersion"
            rules={[{ required: true }]}
          >
            <Select options={validatorVersions} />
          </Form.Item>

          <Form.Item
            label="校验项"
            name="checks"
            rules={[{ required: true, message: '请至少选择一项校验' }]}
          >
            <Checkbox.Group>
              <Space direction="vertical">
                {availableChecks.map(check => (
                  <Checkbox key={check.value} value={check.value}>
                    <Text strong>{check.label}</Text>
                    <br />
                    <Text type="secondary" style={{ fontSize: 12 }}>{check.description}</Text>
                  </Checkbox>
                ))}
              </Space>
            </Checkbox.Group>
          </Form.Item>

          <Form.Item>
            <Button
              type="primary"
              icon={<ThunderboltOutlined />}
              onClick={handleRunValidation}
              loading={validating}
              size="large"
            >
              运行校验
            </Button>
          </Form.Item>
        </Form>
      </Card>

      {selectedRun && (
        <Card
          title={`校验结果 - ${new Date(selectedRun.createdAt).toLocaleString('zh-CN')}`}
          style={{ marginBottom: 16 }}
          extra={
            <Space>
              <Button
                icon={<RobotOutlined />}
                onClick={handleAIDiagnosis}
                loading={diagnosing}
                disabled={selectedRun.errors.length === 0}
              >
                AI 诊断
              </Button>
              <Button
                icon={<MedicineBoxOutlined />}
                onClick={() => handleRunValidation()}
              >
                重新校验
              </Button>
            </Space>
          }
        >
          <Alert
            type={selectedRun.status === 'passed' ? 'success' : 'error'}
            message={selectedRun.status === 'passed'
              ? `校验通过（${selectedRun.warnings.length} 个警告，${selectedRun.suggestions.length} 个建议）`
              : `校验失败（${selectedRun.errors.length} 个错误，${selectedRun.warnings.length} 个警告）`
            }
            style={{ marginBottom: 16 }}
          />

          {selectedRun.errors.length > 0 && (
            <Collapse defaultActiveKey={['errors']} style={{ marginBottom: 16 }}>
              <Panel header={<Text type="danger" strong>错误 ({selectedRun.errors.length})</Text>} key="errors">
                <ErrorList errors={selectedRun.errors} />
              </Panel>
            </Collapse>
          )}

          {selectedRun.warnings.length > 0 && (
            <Collapse defaultActiveKey={['warnings']} style={{ marginBottom: 16 }}>
              <Panel header={<Text type="warning" strong>警告 ({selectedRun.warnings.length})</Text>} key="warnings">
                <WarningList warnings={selectedRun.warnings} />
              </Panel>
            </Collapse>
          )}

          {selectedRun.suggestions.length > 0 && (
            <Collapse>
              <Panel header={<Text type="secondary" strong>建议 ({selectedRun.suggestions.length})</Text>} key="suggestions">
                <SuggestionList suggestions={selectedRun.suggestions} />
              </Panel>
            </Collapse>
          )}

          <FixSuggestionPanel
            suggestions={selectedRun.suggestions}
            onApply={handleApplyFix}
            applying={applyingFix}
          />
        </Card>
      )}

      <Card title="校验历史">
        <Table
          dataSource={validationHistory}
          columns={historyColumns}
          rowKey="id"
          pagination={{ pageSize: 10 }}
          size="small"
        />
      </Card>

      <AIDiagnosisModal
        visible={diagnosisModalVisible}
        result={diagnosisResult}
        onClose={() => setDiagnosisModalVisible(false)}
        onApplyFix={handleApplyFix}
        applying={applyingFix}
      />
    </div>
  );
};

const ErrorList: FC<{ errors: ValidationError[] }> = ({ errors }) => (
  <ul style={{ listStyle: 'none', padding: 0 }}>
    {errors.map((err, i) => (
      <li key={i} style={{ padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
        <Tag color="red">{err.code}</Tag>
        <Text code>{err.path}</Text>
        <Text>：{err.message}</Text>
      </li>
    ))}
  </ul>
);

const WarningList: FC<{ warnings: ValidationWarning[] }> = ({ warnings }) => (
  <ul style={{ listStyle: 'none', padding: 0 }}>
    {warnings.map((warn, i) => (
      <li key={i} style={{ padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
        <Tag color="orange">{warn.code}</Tag>
        <Text code>{warn.path}</Text>
        <Text>：{warn.message}</Text>
      </li>
    ))}
  </ul>
);

const SuggestionList: FC<{ suggestions: ValidationSuggestion[] }> = ({ suggestions }) => (
  <ul style={{ listStyle: 'none', padding: 0 }}>
    {suggestions.map((sug, i) => (
      <li key={i} style={{ padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
        <Tag color="blue">{sug.code}</Tag>
        <Text code>{sug.path}</Text>
        <Text>：{sug.message}</Text>
        {sug.fix && <Text type="secondary"> → 建议：{sug.fix}</Text>}
      </li>
    ))}
  </ul>
);
```

### 2.13 AIDiagnosisModal 组件

```typescript
// components/studios/schema/components/AIDiagnosisModal.tsx
import { FC } from 'react';
import { Modal, Card, Typography, List, Button, Tag, Space, Divider } from 'antd';
import { RobotOutlined, MedicineBoxOutlined } from '@ant-design/icons';
import type { ErrorDiagnosis, FixSuggestion } from '../types/schema';

const { Text, Title } = Typography;

interface AIDiagnosisModalProps {
  visible: boolean;
  result: {
    diagnoses: ErrorDiagnosis[];
    fixSuggestions: FixSuggestion[];
    aiExplanation: string;
  } | null;
  onClose: () => void;
  onApplyFix: (fix: FixSuggestion) => Promise<void>;
  applying: boolean;
}

export const AIDiagnosisModal: FC<AIDiagnosisModalProps> = ({
  visible,
  result,
  onClose,
  onApplyFix,
  applying
}) => {
  if (!result) return null;

  return (
    <Modal
      title={
        <Space>
          <RobotOutlined />
          <span>AI 诊断结果</span>
        </Space>
      }
      open={visible}
      onCancel={onClose}
      footer={[
        <Button key="close" onClick={onClose}>关闭</Button>
      ]}
      width={800}
    >
      <Card type="inner" title="AI 分析说明" style={{ marginBottom: 16 }}>
        <Text>{result.aiExplanation}</Text>
      </Card>

      <Title level={5}>错误诊断 ({result.diagnoses.length})</Title>
      <List
        dataSource={result.diagnoses}
        renderItem={(diagnosis) => (
          <List.Item>
            <List.Item.Meta
              avatar={<Tag color="red">{diagnosis.errorCode}</Tag>}
              title={<Text code>{diagnosis.path}</Text>}
              description={
                <div>
                  <div><Text strong>原因：</Text>{diagnosis.explanation}</div>
                  <div><Text strong>影响：</Text>{diagnosis.impact}</div>
                  {diagnosis.relatedDocs && diagnosis.relatedDocs.length > 0 && (
                    <div>
                      <Text strong>相关文档：</Text>
                      {diagnosis.relatedDocs.map((doc, i) => (
                        <a key={i} href={doc.url} target="_blank" rel="noopener noreferrer" style={{ marginRight: 8 }}>
                          {doc.title}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              }
            />
          </List.Item>
        )}
      />

      <Divider />

      <Title level={5}>修复建议 ({result.fixSuggestions.length})</Title>
      <List
        dataSource={result.fixSuggestions}
        renderItem={(fix) => (
          <List.Item
            actions={[
              <Button
                key="apply"
                type="primary"
                icon={<MedicineBoxOutlined />}
                onClick={() => onApplyFix(fix)}
                loading={applying}
                size="small"
              >
                应用此修复
              </Button>
            ]}
          >
            <List.Item.Meta
              avatar={<Tag color="green">{fix.type}</Tag>}
              title={<Text code>{fix.path}</Text>}
              description={
                <div>
                  <div><Text>{fix.description}</Text></div>
                  <div style={{ marginTop: 4 }}>
                    <Text type="secondary">修复方案：</Text>
                    <Text code>{fix.fixCode}</Text>
                  </div>
                </div>
              }
            />
          </List.Item>
        )}
      />
    </Modal>
  );
};
```

---

## 3. 状态管理设计

### 3.1 Schema Store

```typescript
// components/studios/schema/store/schemaStore.ts
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { schemaApi } from '../api/schemaApi';
import type {
  SchemaAsset,
  SchemaDraft,
  JsonSchema,
  ValidationRun
} from '../types/schema';

interface SchemaState {
  // 数据
  schemas: SchemaAsset[];
  activeSchema: SchemaAsset | null;
  drafts: SchemaDraft[];
  activeDraft: SchemaDraft | null;
  validationHistory: ValidationRun[];
  latestValidation: ValidationRun | null;

  // UI 状态
  busy: boolean;
  error: string | null;

  // 操作
  loadSchemas: () => Promise<void>;
  selectSchema: (id: string) => void;
  createSchema: () => Promise<void>;
  createDraft: () => Promise<void>;
  selectDraft: (draftId: string) => void;
  updateDraftContent: (schema: JsonSchema) => Promise<void>;
  saveDraft: () => Promise<void>;
  freezeVersion: (version: string) => Promise<void>;

  runValidation: () => Promise<ValidationRun>;
  loadValidationHistory: () => Promise<void>;
}

export const useSchemaStore = create<SchemaState>()(
  immer((set, get) => ({
    schemas: [],
    activeSchema: null,
    drafts: [],
    activeDraft: null,
    validationHistory: [],
    latestValidation: null,
    busy: false,
    error: null,

    loadSchemas: async () => {
      set((state) => { state.busy = true; state.error = null; });
      try {
        const schemas = await schemaApi.list();
        set((state) => {
          state.schemas = schemas;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    selectSchema: (id: string) => {
      const schema = get().schemas.find(s => s.id === id);
      set((state) => {
        state.activeSchema = schema || null;
        state.activeDraft = null;
        state.drafts = [];
        state.validationHistory = [];
        state.latestValidation = null;
      });

      if (schema) {
        get().loadDrafts(schema.id);
      }
    },

    loadDrafts: async (schemaId: string) => {
      try {
        const drafts = await schemaApi.listDrafts(schemaId);
        set((state) => {
          state.drafts = drafts;
          if (drafts.length > 0) {
            state.activeDraft = drafts[0];
          }
        });
      } catch (error) {
        set((state) => { state.error = error.message; });
      }
    },

    createSchema: async () => {
      set((state) => { state.busy = true; });
      try {
        const schema = await schemaApi.create({
          name: `schema.new-${Date.now()}`,
          kind: 'Schema',
          schemaDialect: 'json-schema-2020-12',
          metadataSource: { sourceType: 'manual' }
        });
        set((state) => {
          state.schemas.push(schema);
          state.activeSchema = schema;
          state.busy = false;
        });
        await get().createDraft();
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    createDraft: async () => {
      const { activeSchema } = get();
      if (!activeSchema) return;

      set((state) => { state.busy = true; });
      try {
        const draft = await schemaApi.createDraft(activeSchema.id);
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

    selectDraft: (draftId: string) => {
      const draft = get().drafts.find(d => d.id === draftId);
      set((state) => {
        state.activeDraft = draft || null;
      });
    },

    updateDraftContent: async (schema: JsonSchema) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const updatedDraft: SchemaDraft = {
        ...activeDraft,
        content: {
          ...activeDraft.content,
          schemaContent: schema
        }
      };

      set((state) => {
        state.activeDraft = updatedDraft;
      });
    },

    saveDraft: async () => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        const updated = await schemaApi.updateDraft(activeDraft.id, activeDraft);
        set((state) => {
          state.activeDraft = updated;
          const idx = state.drafts.findIndex(d => d.id === updated.id);
          if (idx >= 0) state.drafts[idx] = updated;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    freezeVersion: async (version: string) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        await schemaApi.freezeVersion(activeDraft.id, version);
        set((state) => {
          state.busy = false;
        });
        await get().loadDrafts(get().activeSchema!.id);
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    runValidation: async () => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      set((state) => { state.busy = true; });
      try {
        const result = await schemaApi.validate({
          draftId: activeDraft.id,
          validatorVersion: 'schema-validator-v1.2',
          checks: ['syntax', 'type-completeness', 'constraint-reasonability']
        });
        set((state) => {
          state.latestValidation = result;
          state.validationHistory.unshift(result);
          state.busy = false;
        });
        return result;
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
        throw error;
      }
    },

    loadValidationHistory: async () => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      try {
        const result = await schemaApi.getValidationHistory(activeDraft.id);
        set((state) => {
          state.validationHistory = result.items;
          if (result.items.length > 0) {
            state.latestValidation = result.items[0];
          }
        });
      } catch (error) {
        set((state) => { state.error = error.message; });
      }
    }
  }))
);
```

---

## 4. API 调用层

```typescript
// components/studios/schema/api/schemaApi.ts
import { apiClient } from '../../../api/client';
import type {
  SchemaAsset,
  SchemaDraft,
  JsonSchema,
  ValidationRun,
  MappingRules,
  MappingResult,
  ImportFileFormat,
  ConversionResult
} from '../types/schema';

export const schemaApi = {
  list: async (): Promise<SchemaAsset[]> => {
    const response = await apiClient.get<{ items: SchemaAsset[] }>('/assets?kind=Schema');
    return response.items;
  },

  get: async (id: string): Promise<SchemaAsset> => {
    return apiClient.get<SchemaAsset>(`/assets/${encodeURIComponent(id)}`);
  },

  create: async (data: Partial<SchemaAsset>): Promise<SchemaAsset> => {
    return apiClient.post<SchemaAsset>('/assets', data);
  },

  listDrafts: async (assetId: string): Promise<SchemaDraft[]> => {
    const response = await apiClient.get<{ items: SchemaDraft[] }>(
      `/assets/${encodeURIComponent(assetId)}/drafts`
    );
    return response.items;
  },

  createDraft: async (assetId: string): Promise<SchemaDraft> => {
    return apiClient.post<SchemaDraft>(`/assets/${encodeURIComponent(assetId)}/drafts`);
  },

  updateDraft: async (draftId: string, data: Partial<SchemaDraft>): Promise<SchemaDraft> => {
    return apiClient.patch<SchemaDraft>(`/assets/drafts/${encodeURIComponent(draftId)}`, data);
  },

  freezeVersion: async (draftId: string, version: string): Promise<{ versionId: string }> => {
    return apiClient.post(`/assets/drafts/${encodeURIComponent(draftId)}/freeze`, { version });
  },

  previewMapping: async (params: {
    connectorId: string;
    connectorVersionId: string;
    tables: string[];
    mappingRules: MappingRules;
  }): Promise<MappingResult> => {
    return apiClient.post<MappingResult>('/studio/schema/preview-mapping', params);
  },

  importFromConnector: async (params: {
    connectorId: string;
    connectorVersionId: string;
    tables: string[];
    mappingRules: MappingRules;
    draftId: string;
  }): Promise<{ draftId: string; generatedSchema: JsonSchema; mappingReport: any }> => {
    return apiClient.post('/studio/schema/import-from-connector', params);
  },

  importFile: async (params: {
    format: ImportFileFormat;
    fileContent: string;
    fileName: string;
  }): Promise<ConversionResult> => {
    return apiClient.post<ConversionResult>('/studio/schema/import-file', params);
  },

  applyConversion: async (params: {
    draftId: string;
    conversionResult: ConversionResult;
  }): Promise<void> => {
    return apiClient.post('/studio/schema/apply-conversion', params);
  },

  validate: async (params: {
    draftId: string;
    validatorVersion: string;
    checks: string[];
  }): Promise<ValidationRun> => {
    return apiClient.post<ValidationRun>(
      `/studio/drafts/${encodeURIComponent(params.draftId)}/validate`,
      {
        validatorVersion: params.validatorVersion,
        checks: params.checks
      }
    );
  },

  getValidationHistory: async (draftId: string): Promise<{ items: ValidationRun[] }> => {
    return apiClient.get(`/studio/drafts/${encodeURIComponent(draftId)}/validations`);
  }
};
```

---

## 5. 类型定义

```typescript
// components/studios/schema/types/schema.ts

export type MetadataSourceType = 'connector' | 'manual' | 'import' | 'ai';
export type ImportFileFormat = 'json-schema' | 'openapi' | 'graphql' | 'avro';
export type SchemaDialect = 'json-schema-2020-12' | 'json-schema-draft-07';
export type AITaskStatus = 'idle' | 'pending' | 'running' | 'completed' | 'failed';
export type ValidationSeverity = 'error' | 'warning' | 'suggestion';

export interface SchemaAsset {
  id: string;
  kind: 'Schema';
  name: string;
  schemaDialect: SchemaDialect;
  rootUri?: string;
  metadataSource: SchemaMetadataSource;
  tenantId: string;
  owner: string;
  status: 'draft' | 'active' | 'deprecated';
  currentVersion: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SchemaMetadataSource {
  sourceType: MetadataSourceType;
  connectorRef?: {
    connectorId: string;
    connectorVersionId: string;
    tables: string[];
    schemaFilter?: string;
  };
  importFile?: {
    format: ImportFileFormat;
    fileName: string;
    contentDigest: string;
  };
  aiGeneration?: {
    taskId: string;
    promptDocumentId?: string;
    modelVersion: string;
    confidence: number;
  };
}

export interface SchemaDraft {
  id: string;
  assetId: string;
  revision: number;
  content: {
    schemaContent?: JsonSchema;
    metadataSource?: SchemaMetadataSource;
    validationConfig?: ValidationConfig;
  };
  updatedAt: string;
  updatedBy: string;
}

export interface JsonSchema {
  $schema?: string;
  type: string;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  description?: string;
  title?: string;
  [key: string]: any;
}

export interface JsonSchemaProperty {
  type: string;
  description?: string;
  format?: string;
  maxLength?: number;
  minLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  enum?: any[];
  readOnly?: boolean;
  writeOnly?: boolean;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  [key: string]: any;
}

export interface SchemaField {
  name: string;
  type: 'string' | 'integer' | 'number' | 'boolean';
  required: boolean;
  description: string;
  format?: string;
  constraints: Record<string, any>;
}

export interface SchemaProperty {
  name: string;
  schema: JsonSchemaProperty;
  required: boolean;
}

export interface MappingRules {
  tableNamePattern: 'PascalCase' | 'camelCase' | 'snake_case' | 'keep';
  fieldNamePattern: 'camelCase' | 'snake_case' | 'PascalCase' | 'keep';
  typeMapping: Record<string, string>;
  formatMapping: Record<string, string>;
  generateDescriptions: boolean;
  inferConstraints: boolean;
}

export interface MappingResult {
  mappings: TableMapping[];
  generatedSchemas: JsonSchema[];
  confidence: number;
  aiExplanation: string;
}

export interface TableMapping {
  tableName: string;
  schemaName: string;
  fields: FieldMapping[];
}

export interface FieldMapping {
  columnName: string;
  fieldName: string;
  type: string;
  description: string;
  constraints: Record<string, any>;
}

export interface ConversionResult {
  convertedSchema: JsonSchema;
  errors: ConversionIssue[];
  warnings: ConversionIssue[];
  conversionNotes: string[];
}

export interface ConversionIssue {
  path: string;
  message: string;
  severity: ValidationSeverity;
}

export interface ValidationConfig {
  validatorVersion: string;
  checks: string[];
}

export interface ValidationRun {
  id: string;
  draftId: string;
  validatorVersion: string;
  checks: string[];
  status: 'passed' | 'failed';
  errors: ValidationError[];
  warnings: ValidationWarning[];
  suggestions: ValidationSuggestion[];
  durationMs: number;
  createdBy: string;
  createdAt: string;
}

export interface ValidationError {
  path: string;
  code: string;
  message: string;
  severity: 'error';
  context?: Record<string, unknown>;
}

export interface ValidationWarning {
  path: string;
  code: string;
  message: string;
  severity: 'warning';
}

export interface ValidationSuggestion {
  path: string;
  code: string;
  message: string;
  severity: 'suggestion';
  fix?: string;
}

export interface ErrorDiagnosis {
  errorCode: string;
  path: string;
  explanation: string;
  impact: string;
  relatedDocs?: Array<{ title: string; url: string }>;
}

export interface FixSuggestion {
  type: 'add-description' | 'add-format' | 'add-constraint' | 'rename-field';
  path: string;
  description: string;
  fixCode: string;
  value?: string;
  constraintKey?: string;
  newName?: string;
}

export interface GeneratedSchemaResult {
  schema: JsonSchema;
  confidence: number;
  explanation: string;
  alternatives?: JsonSchema[];
}
```

---

## 6. 表单验证规则

```typescript
// components/studios/schema/utils/schemaValidators.ts
import type { JsonSchema } from '../types/schema';

interface ValidationIssue {
  severity: 'error' | 'warning' | 'suggestion';
  path: string;
  code: string;
  message: string;
}

export function validateSchemaDraft(schema: JsonSchema): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (!schema.type) {
    issues.push({ severity: 'error', path: '$', code: 'missing-type', message: 'Schema 缺少 type 定义' });
  }

  if (schema.type === 'object' && !schema.properties) {
    issues.push({ severity: 'error', path: '$', code: 'missing-properties', message: 'Object Schema 缺少 properties 定义' });
  }

  if (schema.properties) {
    for (const [name, prop] of Object.entries(schema.properties)) {
      if (!prop.type) {
        issues.push({ severity: 'error', path: `$.properties.${name}`, code: 'missing-type', message: `字段 "${name}" 缺少 type 定义` });
      }

      if (!prop.description) {
        issues.push({ severity: 'suggestion', path: `$.properties.${name}`, code: 'missing-description', message: `建议为字段 "${name}" 添加 description` });
      }

      if (prop.type === 'string') {
        if (prop.format === 'email' && !prop.maxLength) {
          issues.push({ severity: 'suggestion', path: `$.properties.${name}`, code: 'missing-maxLength', message: `建议为 email 字段 "${name}" 添加 maxLength 约束` });
        }
        if (prop.pattern) {
          try {
            new RegExp(prop.pattern);
          } catch {
            issues.push({ severity: 'error', path: `$.properties.${name}`, code: 'invalid-pattern', message: `字段 "${name}" 的 pattern 不是有效的正则表达式` });
          }
        }
      }

      if (prop.type === 'integer' || prop.type === 'number') {
        if (prop.minimum !== undefined && prop.maximum !== undefined && prop.minimum > prop.maximum) {
          issues.push({ severity: 'error', path: `$.properties.${name}`, code: 'invalid-range', message: `字段 "${name}" 的 minimum 不能大于 maximum` });
        }
      }

      if (prop.type === 'string') {
        if (prop.minLength !== undefined && prop.maxLength !== undefined && prop.minLength > prop.maxLength) {
          issues.push({ severity: 'error', path: `$.properties.${name}`, code: 'invalid-length-range', message: `字段 "${name}" 的 minLength 不能大于 maxLength` });
        }
      }
    }
  }

  if (schema.required) {
    for (const req of schema.required) {
      if (!schema.properties?.[req]) {
        issues.push({ severity: 'error', path: `$.required`, code: 'missing-required-field', message: `required 中引用的字段 "${req}" 在 properties 中不存在` });
      }
    }
  }

  return issues;
}

export function validateJsonSchema(schema: any): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (typeof schema !== 'object' || schema === null) {
    issues.push({ severity: 'error', path: '$', code: 'invalid-schema', message: 'Schema 必须是一个对象' });
    return issues;
  }

  return validateSchemaDraft(schema as JsonSchema);
}
```

```typescript
// components/studios/schema/utils/typeMapping.ts
export const defaultTypeMapping: Record<string, string> = {
  'INT': 'integer',
  'BIGINT': 'integer',
  'SMALLINT': 'integer',
  'TINYINT': 'integer',
  'MEDIUMINT': 'integer',
  'VARCHAR': 'string',
  'CHAR': 'string',
  'TEXT': 'string',
  'MEDIUMTEXT': 'string',
  'LONGTEXT': 'string',
  'DECIMAL': 'number',
  'NUMERIC': 'number',
  'FLOAT': 'number',
  'DOUBLE': 'number',
  'REAL': 'number',
  'BOOLEAN': 'boolean',
  'BOOL': 'boolean',
  'DATETIME': 'string',
  'TIMESTAMP': 'string',
  'DATE': 'string',
  'TIME': 'string',
  'JSON': 'object',
  'JSONB': 'object',
  'BLOB': 'string',
  'UUID': 'string',
  'SERIAL': 'integer',
  'BIGSERIAL': 'integer'
};

export const defaultFormatMapping: Record<string, string> = {
  'DATETIME': 'date-time',
  'TIMESTAMP': 'date-time',
  'DATE': 'date',
  'TIME': 'time',
  'UUID': 'uuid'
};

export function inferFormat(fieldName: string, fieldType: string): string | undefined {
  const lower = fieldName.toLowerCase();
  if (lower.includes('email')) return 'email';
  if (lower.includes('url') || lower.includes('uri') || lower.includes('link') || lower.includes('website')) return 'uri';
  if (lower.includes('ip')) return 'ipv4';
  if (lower === 'id' && fieldType === 'string') return 'uuid';
  return undefined;
}

export function applyNamingConvention(name: string, convention: string): string {
  switch (convention) {
    case 'camelCase':
      return name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    case 'PascalCase':
      return name.replace(/(^|_)([a-z])/g, (_, __, c) => c.toUpperCase());
    case 'snake_case':
      return name.replace(/([A-Z])/g, '_$1').toLowerCase().replace(/^_/, '');
    case 'keep':
    default:
      return name;
  }
}
```

---

## 7. 测试用例

### 7.1 单元测试

```typescript
// components/studios/schema/__tests__/FieldEditorModal.test.tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FieldEditorModal } from '../components/FieldEditorModal';

describe('FieldEditorModal', () => {
  const mockOnOk = jest.fn();
  const mockOnCancel = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders add field form when no field provided', () => {
    render(
      <FieldEditorModal
        visible={true}
        field={null}
        onOk={mockOnOk}
        onCancel={mockOnCancel}
      />
    );

    expect(screen.getByText('添加字段')).toBeInTheDocument();
    expect(screen.getByLabelText(/字段名/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/类型/i)).toBeInTheDocument();
  });

  it('renders edit field form with field data', () => {
    const field = {
      name: 'email',
      type: 'string' as const,
      required: true,
      description: '用户邮箱',
      format: 'email',
      constraints: { maxLength: 255 }
    };

    render(
      <FieldEditorModal
        visible={true}
        field={field}
        onOk={mockOnOk}
        onCancel={mockOnCancel}
      />
    );

    expect(screen.getByText('编辑字段')).toBeInTheDocument();
    expect(screen.getByDisplayValue('email')).toBeInTheDocument();
  });

  it('validates field name pattern', async () => {
    render(
      <FieldEditorModal
        visible={true}
        field={null}
        onOk={mockOnOk}
        onCancel={mockOnCancel}
      />
    );

    const nameInput = screen.getByLabelText(/字段名/i);
    fireEvent.change(nameInput, { target: { value: '123invalid' } });

    const okButton = screen.getByText('确定');
    fireEvent.click(okButton);

    await waitFor(() => {
      expect(screen.getByText(/字段名只能包含字母、数字和下划线/i)).toBeInTheDocument();
    });
  });

  it('shows string constraints when type is string', async () => {
    render(
      <FieldEditorModal
        visible={true}
        field={null}
        onOk={mockOnOk}
        onCancel={mockOnCancel}
      />
    );

    const typeSelect = screen.getByLabelText(/类型/i);
    fireEvent.change(typeSelect, { target: { value: 'string' } });

    await waitFor(() => {
      expect(screen.getByText(/字符串约束/i)).toBeInTheDocument();
    });
  });
});
```

```typescript
// components/studios/schema/__tests__/schemaValidators.test.ts
import { validateSchemaDraft } from '../utils/schemaValidators';

describe('validateSchemaDraft', () => {
  it('reports error when type is missing', () => {
    const schema: any = { properties: {} };
    const issues = validateSchemaDraft(schema);
    expect(issues.some(i => i.code === 'missing-type')).toBe(true);
  });

  it('reports error when object has no properties', () => {
    const schema: any = { type: 'object' };
    const issues = validateSchemaDraft(schema);
    expect(issues.some(i => i.code === 'missing-properties')).toBe(true);
  });

  it('reports error when required field is missing from properties', () => {
    const schema: any = {
      type: 'object',
      properties: { id: { type: 'integer' } },
      required: ['id', 'nonexistent']
    };
    const issues = validateSchemaDraft(schema);
    expect(issues.some(i => i.code === 'missing-required-field')).toBe(true);
  });

  it('reports error when minimum > maximum', () => {
    const schema: any = {
      type: 'object',
      properties: {
        age: { type: 'integer', minimum: 100, maximum: 0 }
      }
    };
    const issues = validateSchemaDraft(schema);
    expect(issues.some(i => i.code === 'invalid-range')).toBe(true);
  });

  it('suggests adding description', () => {
    const schema: any = {
      type: 'object',
      properties: {
        name: { type: 'string' }
      }
    };
    const issues = validateSchemaDraft(schema);
    expect(issues.some(i => i.code === 'missing-description' && i.severity === 'suggestion')).toBe(true);
  });

  it('passes valid schema without errors', () => {
    const schema: any = {
      type: 'object',
      properties: {
        id: { type: 'integer', description: '主键' },
        name: { type: 'string', description: '名称', maxLength: 100 }
      },
      required: ['id', 'name']
    };
    const issues = validateSchemaDraft(schema);
    expect(issues.filter(i => i.severity === 'error')).toHaveLength(0);
  });
});
```

### 7.2 集成测试

```typescript
// components/studios/schema/__tests__/SchemaStudio.integration.test.tsx
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { SchemaStudio } from '../SchemaStudio';
import { schemaApi } from '../api/schemaApi';

jest.mock('../api/schemaApi');

describe('SchemaStudio Integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('loads and displays schemas', async () => {
    (schemaApi.list as jest.Mock).mockResolvedValue([
      { id: 'schema-1', name: 'UserProfile', status: 'active' },
      { id: 'schema-2', name: 'Order', status: 'draft' }
    ]);

    render(<SchemaStudio />);

    await waitFor(() => {
      expect(screen.getByText('UserProfile')).toBeInTheDocument();
      expect(screen.getByText('Order')).toBeInTheDocument();
    });
  });

  it('creates a new schema', async () => {
    (schemaApi.create as jest.Mock).mockResolvedValue({
      id: 'schema-new',
      name: 'schema.new-123',
      status: 'draft',
      kind: 'Schema',
      schemaDialect: 'json-schema-2020-12'
    });

    render(<SchemaStudio />);

    const createButton = screen.getByText(/新建 Schema/i);
    fireEvent.click(createButton);

    await waitFor(() => {
      expect(schemaApi.create).toHaveBeenCalled();
    });
  });

  it('switches between tabs', async () => {
    (schemaApi.list as jest.Mock).mockResolvedValue([
      { id: 'schema-1', name: 'UserProfile', status: 'active' }
    ]);

    render(<SchemaStudio />);

    await waitFor(() => {
      expect(screen.getByText('UserProfile')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('UserProfile'));

    const jsonTab = screen.getByText(/JSON 编辑/i);
    fireEvent.click(jsonTab);

    await waitFor(() => {
      expect(screen.getByText(/JSON Schema 编辑器/i)).toBeInTheDocument();
    });
  });
});
```

---

## 总结

本文档提供了 Schema Studio 的完整原子级设计，包括：

1. ✅ 组件树结构（5 个 Tab、20+ 个组件）
2. ✅ 每个组件的详细实现（Props、状态、交互逻辑）
3. ✅ 状态管理设计（Zustand Store 完整实现）
4. ✅ API 调用层封装（所有端点定义）
5. ✅ 类型定义（所有实体和接口）
6. ✅ 表单验证规则和 Schema 校验工具
7. ✅ 数据库类型到 JSON Schema 类型的映射规则
8. ✅ 单元测试和集成测试用例
9. ✅ AI 辅助功能集成（智能映射、设计建议、错误诊断、Schema 生成）
10. ✅ 四种元数据来源完整实现（Connector 导入、手动创建、文件导入、AI 生成）

开发者可以直接基于本文档进行开发，无需额外的设计决策。
