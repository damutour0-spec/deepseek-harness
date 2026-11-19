# Tool Studio 原子级设计文档

- 状态：**READY FOR DEVELOPMENT**
- 依赖：[frontend-dev-spec.md](frontend-dev-spec.md)、[backend-dev-spec.md](backend-dev-spec.md)、[connector-studio-atomic-design.md](connector-studio-atomic-design.md)
- 预计开发时间：4-5 天

---

## 1. 组件树结构

```
ToolStudio (主组件)
├── PageHeading (页面标题)
├── Metrics (指标卡片)
├── AssetBrowser (资产浏览器)
│   ├── AssetList (资产列表)
│   ├── DraftList (草稿列表)
│   └── CreateButtons (创建按钮组)
└── StudioEditor (编辑器区域)
    ├── Tabs (Tab 切换)
    │   ├── RuntimeContractTab (运行契约)
    │   │   ├── BasicInfoForm (基本信息表单)
    │   │   ├── RuntimeConfigSection (运行时配置)
    │   │   │   ├── RiskLevelSelector (风险级别选择)
    │   │   │   ├── TimeoutConfig (超时配置)
    │   │   │   └── ConcurrencyConfig (并发配置)
    │   │   ├── SideEffectDeclaration (副作用声明)
    │   │   │   └── SideEffectCheckbox (副作用复选框)
    │   │   └── DependencyList (依赖列表)
    │   │       ├── DependencyItem (依赖项)
    │   │       └── AddDependencyModal (添加依赖对话框)
    │   │
    │   ├── IOSchemaTab (输入输出 Schema)
    │   │   ├── SchemaEditorPanel (Schema 编辑面板)
    │   │   │   ├── VisualSchemaEditor (可视化编辑器)
    │   │   │   │   ├── FieldTable (字段表格)
    │   │   │   │   │   ├── FieldRow (字段行)
    │   │   │   │   │   └── FieldEditorModal (字段编辑对话框)
    │   │   │   │   └── NestedObjectEditor (嵌套对象编辑器)
    │   │   │   ├── MonacoJsonEditor (JSON 编辑器)
    │   │   │   └── SchemaEditorToggle (编辑模式切换)
    │   │   ├── SchemaValidationPanel (Schema 验证面板)
    │   │   ├── SchemaCompatibilityCheck (兼容性检查)
    │   │   └── AISchemaGenerator (AI Schema 生成器)
    │   │       ├── ToolDescriptionInput (工具描述输入)
    │   │       ├── ExampleIOInput (示例输入输出)
    │   │       └── GeneratedSchemaPreview (生成结果预览)
    │   │
    │   ├── ConnectorBindingTab (连接器绑定)
    │   │   ├── BindingList (绑定列表)
    │   │   │   ├── BindingCard (绑定卡片)
    │   │   │   │   ├── ConnectorSelector (连接器选择器)
    │   │   │   │   ├── VersionSelector (版本选择器)
    │   │   │   │   ├── CallConfigForm (调用配置表单)
    │   │   │   │   └── BindingActions (绑定操作)
    │   │   │   └── AddBindingModal (添加绑定对话框)
    │   │   ├── TestConnectionButton (测试连接按钮)
    │   │   └── TestHistoryTable (测试历史表格)
    │   │
    │   ├── FixtureTestTab (固定测试)
    │   │   ├── FixtureList (夹具列表)
    │   │   │   ├── FixtureCard (夹具卡片)
    │   │   │   │   ├── FixtureHeader (夹具头部)
    │   │   │   │   ├── FixedInputEditor (固定输入编辑器)
    │   │   │   │   ├── ExpectedOutputEditor (期望输出编辑器)
    │   │   │   │   └── ExpectedBehaviorCheckboxes (期望行为复选框)
    │   │   │   └── CreateFixtureModal (创建夹具对话框)
    │   │   ├── TestRunner (测试运行器)
    │   │   │   ├── RunTestButton (运行测试按钮)
    │   │   │   └── TestResultPanel (测试结果面板)
    │   │   │       ├── ResultHeader (结果头部)
    │   │   │       ├── ActualOutputViewer (实际输出查看器)
    │   │   │       └── ValidationChecklist (校验清单)
    │   │   └── TestHistoryTable (测试历史表格)
    │   │
    │   └── ValidationTab (校验)
    │       ├── ValidationConfigForm (校验配置)
    │       ├── ValidationResultPanel (校验结果)
    │       │   ├── ErrorList (错误列表)
    │       │   ├── WarningList (警告列表)
    │       │   └── SuggestionList (建议列表)
    │       └── ValidationHistoryTable (校验历史)
    │
    └── StudioActions (操作栏)
        ├── SaveDraftButton (保存草稿)
        ├── ValidateButton (运行校验)
        └── FreezeButton (冻结版本)
```

---

## 2. 组件详细设计

### 2.1 ToolStudio 主组件

```typescript
// components/studios/tool/ToolStudio.tsx
import { FC, useState, useEffect } from 'react';
import { Tabs, message, Modal, Input } from 'antd';
import { useToolStore } from './store/toolStore';
import { PageHeading } from '../shared/PageHeading';
import { Metrics } from '../shared/Metrics';
import { AssetBrowser } from '../shared/AssetBrowser';
import { RuntimeContractTab } from './tabs/RuntimeContractTab';
import { IOSchemaTab } from './tabs/IOSchemaTab';
import { ConnectorBindingTab } from './tabs/ConnectorBindingTab';
import { FixtureTestTab } from './tabs/FixtureTestTab';
import { ValidationTab } from './tabs/ValidationTab';
import { StudioActions } from '../shared/StudioActions';

export const ToolStudio: FC = () => {
  const store = useToolStore();
  const [activeTab, setActiveTab] = useState('contract');
  const [freezeModalVisible, setFreezeModalVisible] = useState(false);
  const [freezeVersion, setFreezeVersion] = useState('1.0.0');

  useEffect(() => {
    store.loadTools();
  }, []);

  const handleCreateTool = async () => {
    try {
      await store.createTool();
      message.success('工具已创建');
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
        message.error(`校验失败：${result.errors.length} 个错误`);
      }
      setActiveTab('validation');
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

  const bindingCount = store.activeDraft?.connectorBindings?.length || 0;
  const fixtureCount = store.activeDraft?.testFixtures?.length || 0;
  const lastTestPassed = store.activeDraft?.testRuns?.[0]?.status === 'passed';

  const metrics = [
    { label: '工具数量', value: String(store.tools.length) },
    {
      label: '当前 Draft',
      value: store.activeDraft ? `rev.${store.activeDraft.revision}` : '—',
      note: store.activeDraft?.id
    },
    {
      label: '连接器绑定',
      value: String(bindingCount)
    },
    {
      label: '测试夹具',
      value: String(fixtureCount),
      status: lastTestPassed ? 'success' : fixtureCount > 0 ? 'exception' : 'default',
      note: fixtureCount > 0 ? (lastTestPassed ? '最近测试通过' : '最近测试失败') : '无测试'
    }
  ];

  return (
    <div className="tool-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="TOOL / EXTERNAL INTEGRATION"
        title="Tool Studio"
        description="管理外部工具/函数的运行时绑定、输入输出 Schema、连接器集成和固定测试"
        action="新建工具"
        onAction={handleCreateTool}
      />

      <Metrics items={metrics} />

      <div className="studio-layout">
        <AssetBrowser
          kind="Tool"
          assets={store.tools}
          activeAsset={store.activeTool}
          drafts={store.drafts}
          activeDraft={store.activeDraft}
          onAsset={store.selectTool}
          onDraft={store.selectDraft}
          onCreateAsset={handleCreateTool}
          onCreateDraft={store.createDraft}
          busy={store.busy}
        />

        <div className="studio-editor">
          <Tabs activeKey={activeTab} onChange={setActiveTab}>
            <Tabs.TabPane tab="运行契约" key="contract">
              <RuntimeContractTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="输入输出 Schema" key="ioSchema">
              <IOSchemaTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="连接器绑定" key="bindings">
              <ConnectorBindingTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="固定测试" key="fixtures">
              <FixtureTestTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="校验" key="validation">
              <ValidationTab />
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

### 2.2 RuntimeContractTab 组件

```typescript
// components/studios/tool/tabs/RuntimeContractTab.tsx
import { FC } from 'react';
import { Card, message } from 'antd';
import { useToolStore } from '../store/toolStore';
import { BasicInfoForm } from '../components/BasicInfoForm';
import { RuntimeConfigSection } from '../components/RuntimeConfigSection';
import { SideEffectDeclaration } from '../components/SideEffectDeclaration';
import { DependencyList } from '../components/DependencyList';
import type { ToolDraft, ToolRuntimeConfig, SideEffects } from '../types/tool';

export const RuntimeContractTab: FC = () => {
  const store = useToolStore();

  const handleBasicInfoChange = (updates: Partial<ToolDraft>) => {
    store.updateDraft({ ...store.activeDraft!, ...updates });
  };

  const handleRuntimeConfigChange = (config: ToolRuntimeConfig) => {
    store.updateDraft({
      ...store.activeDraft!,
      runtimeConfig: config
    });
  };

  const handleSideEffectChange = (sideEffects: SideEffects) => {
    store.updateDraft({
      ...store.activeDraft!,
      sideEffects
    });
  };

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个工具</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="runtime-contract-tab">
      <Card title="基本信息" style={{ marginBottom: 16 }}>
        <BasicInfoForm
          toolName={store.activeTool?.name || ''}
          displayName={store.activeDraft.displayName}
          runtimeToolName={store.activeDraft.runtimeToolName}
          description={store.activeDraft.description}
          owner={store.activeDraft.owner}
          tags={store.activeDraft.tags}
          onChange={handleBasicInfoChange}
          disabled={store.busy}
        />
      </Card>

      <Card title="运行时配置" style={{ marginBottom: 16 }}>
        <RuntimeConfigSection
          config={store.activeDraft.runtimeConfig}
          onChange={handleRuntimeConfigChange}
          disabled={store.busy}
        />
      </Card>

      <Card title="副作用声明" style={{ marginBottom: 16 }}>
        <SideEffectDeclaration
          sideEffects={store.activeDraft.sideEffects}
          onChange={handleSideEffectChange}
          disabled={store.busy}
        />
      </Card>

      <Card title="依赖声明">
        <DependencyList
          dependencies={store.activeDraft.dependencies}
          onAdd={async (dep) => {
            try {
              await store.addDependency(dep);
              message.success('依赖已添加');
            } catch (error) {
              message.error(`添加失败：${error.message}`);
            }
          }}
          onRemove={async (depId) => {
            try {
              await store.removeDependency(depId);
              message.success('依赖已移除');
            } catch (error) {
              message.error(`移除失败：${error.message}`);
            }
          }}
          disabled={store.busy}
        />
      </Card>
    </div>
  );
};
```

### 2.3 BasicInfoForm 组件

```typescript
// components/studios/tool/components/BasicInfoForm.tsx
import { FC } from 'react';
import { Form, Input, Tag, Select } from 'antd';
import { toolValidators } from '../utils/validators';

interface BasicInfoFormProps {
  toolName: string;
  displayName: string;
  runtimeToolName: string;
  description: string;
  owner: string;
  tags: string[];
  onChange: (updates: any) => void;
  disabled?: boolean;
}

export const BasicInfoForm: FC<BasicInfoFormProps> = ({
  toolName,
  displayName,
  runtimeToolName,
  description,
  owner,
  tags,
  onChange,
  disabled = false
}) => {
  const [form] = Form.useForm();

  const handleValuesChange = (_: any, values: any) => {
    onChange(values);
  };

  return (
    <Form
      form={form}
      layout="vertical"
      initialValues={{ toolName, displayName, runtimeToolName, description, owner, tags }}
      onValuesChange={handleValuesChange}
      disabled={disabled}
    >
      <Form.Item
        label="工具名称"
        name="toolName"
      >
        <Input disabled value={toolName} />
      </Form.Item>

      <Form.Item
        label="显示名称"
        name="displayName"
        rules={[{ required: true, message: '请输入显示名称' }]}
      >
        <Input placeholder="如：读取文件工具" />
      </Form.Item>

      <Form.Item
        label="运行时名称"
        name="runtimeToolName"
        rules={toolValidators.runtimeToolName}
        extra="Skill 调用时使用的名称，驼峰式命名"
      >
        <Input placeholder="如：readFile" />
      </Form.Item>

      <Form.Item
        label="描述"
        name="description"
        rules={[{ required: true, message: '请输入描述' }]}
      >
        <Input.TextArea rows={3} placeholder="工具的功能描述" />
      </Form.Item>

      <Form.Item label="负责人" name="owner">
        <Input placeholder="负责人姓名" />
      </Form.Item>

      <Form.Item label="标签" name="tags">
        <Select
          mode="tags"
          placeholder="输入标签后回车"
          tokenSeparators={[',']}
          tagRender={(props) => {
            const { label, closable, onClose } = props;
            return (
              <Tag
                closable={closable}
                onClose={onClose}
                style={{ marginRight: 3 }}
              >
                {label}
              </Tag>
            );
          }}
        />
      </Form.Item>
    </Form>
  );
};
```

### 2.4 RuntimeConfigSection 组件

```typescript
// components/studios/tool/components/RuntimeConfigSection.tsx
import { FC } from 'react';
import { Form, Select, InputNumber, Radio, Card, Row, Col } from 'antd';
import type { ToolRuntimeConfig } from '../types/tool';

interface RuntimeConfigSectionProps {
  config: ToolRuntimeConfig;
  onChange: (config: ToolRuntimeConfig) => void;
  disabled?: boolean;
}

export const RuntimeConfigSection: FC<RuntimeConfigSectionProps> = ({
  config,
  onChange,
  disabled = false
}) => {
  const [form] = Form.useForm();

  const handleValuesChange = (_: any, values: any) => {
    onChange({ ...config, ...values });
  };

  return (
    <Form
      form={form}
      layout="vertical"
      initialValues={config}
      onValuesChange={handleValuesChange}
      disabled={disabled}
    >
      <Form.Item
        label="风险级别"
        name="riskLevel"
        rules={[{ required: true, message: '请选择风险级别' }]}
      >
        <Radio.Group>
          <Radio.Button value="read-only">只读 (read-only)</Radio.Button>
          <Radio.Button value="managed-write">受控写入 (managed-write)</Radio.Button>
          <Radio.Button value="recommend-only">仅推荐 (recommend-only)</Radio.Button>
        </Radio.Group>
      </Form.Item>

      <Row gutter={16}>
        <Col span={8}>
          <Form.Item
            label="超时时间（毫秒）"
            name="timeoutMs"
            rules={[{ required: true, message: '请输入超时时间' }]}
          >
            <InputNumber min={100} max={300000} step={1000} style={{ width: '100%' }} />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item
            label="重试次数"
            name="retryCount"
            rules={[{ required: true, message: '请输入重试次数' }]}
          >
            <InputNumber min={0} max={10} style={{ width: '100%' }} />
          </Form.Item>
        </Col>
        <Col span={8}>
          <Form.Item
            label="并发限制"
            name="concurrencyLimit"
            rules={[{ required: true, message: '请输入并发限制' }]}
          >
            <InputNumber min={1} max={1000} style={{ width: '100%' }} />
          </Form.Item>
        </Col>
      </Row>

      {config.riskLevel === 'managed-write' && (
        <Card size="small" title="受控写入配置" style={{ marginTop: 8 }}>
          <Form.Item
            label="写入范围"
            name="writeScope"
          >
            <Select
              mode="multiple"
              placeholder="选择允许的写入范围"
              options={[
                { label: '文件系统', value: 'filesystem' },
                { label: '数据库', value: 'database' },
                { label: '外部 API', value: 'external-api' },
                { label: '消息队列', value: 'message-queue' }
              ]}
            />
          </Form.Item>
          <Form.Item
            label="审批要求"
            name="approvalRequired"
            valuePropName="checked"
          >
            <Radio.Group>
              <Radio value={true}>需要审批</Radio>
              <Radio value={false}>无需审批</Radio>
            </Radio.Group>
          </Form.Item>
        </Card>
      )}
    </Form>
  );
};
```

### 2.5 SideEffectDeclaration 组件

```typescript
// components/studios/tool/components/SideEffectDeclaration.tsx
import { FC } from 'react';
import { Checkbox, Input, Card, Space } from 'antd';
import type { SideEffects } from '../types/tool';

interface SideEffectDeclarationProps {
  sideEffects: SideEffects;
  onChange: (sideEffects: SideEffects) => void;
  disabled?: boolean;
}

export const SideEffectDeclaration: FC<SideEffectDeclarationProps> = ({
  sideEffects,
  onChange,
  disabled = false
}) => {
  const hasAnySideEffect =
    sideEffects.modifiesFileSystem ||
    sideEffects.callsExternalAPI ||
    sideEffects.writesToDatabase ||
    sideEffects.sendsMessages ||
    (sideEffects.other && sideEffects.other.length > 0);

  const handleChange = (key: keyof SideEffects, value: boolean | string[]) => {
    onChange({ ...sideEffects, [key]: value });
  };

  return (
    <div className="side-effect-declaration">
      <p style={{ marginBottom: 16, color: '#666' }}>
        该工具是否会执行以下操作？请如实声明，用于安全审计和运行时监控。
      </p>

      <Space direction="vertical" style={{ width: '100%' }}>
        <Checkbox
          checked={sideEffects.modifiesFileSystem}
          onChange={(e) => handleChange('modifiesFileSystem', e.target.checked)}
          disabled={disabled}
        >
          修改文件系统（创建、删除、修改文件）
        </Checkbox>

        <Checkbox
          checked={sideEffects.callsExternalAPI}
          onChange={(e) => handleChange('callsExternalAPI', e.target.checked)}
          disabled={disabled}
        >
          调用外部 API（HTTP 请求第三方服务）
        </Checkbox>

        <Checkbox
          checked={sideEffects.writesToDatabase}
          onChange={(e) => handleChange('writesToDatabase', e.target.checked)}
          disabled={disabled}
        >
          写入数据库（INSERT、UPDATE、DELETE）
        </Checkbox>

        <Checkbox
          checked={sideEffects.sendsMessages}
          onChange={(e) => handleChange('sendsMessages', e.target.checked)}
          disabled={disabled}
        >
          发送消息/邮件（通知、推送）
        </Checkbox>

        <Card size="small" title="其他副作用" style={{ marginTop: 8 }}>
          <Select
            mode="tags"
            style={{ width: '100%' }}
            placeholder="输入其他副作用描述后回车"
            value={sideEffects.other || []}
            onChange={(values) => handleChange('other', values)}
            disabled={disabled}
          />
        </Card>
      </Space>

      {!hasAnySideEffect && (
        <Card size="small" style={{ marginTop: 16, backgroundColor: '#f6ffed', borderColor: '#b7eb8f' }}>
          <Checkbox
            checked={!hasAnySideEffect}
            disabled
          >
            ✓ 该工具无副作用（只读操作）
          </Checkbox>
        </Card>
      )}
    </div>
  );
};
```

### 2.6 DependencyList 组件

```typescript
// components/studios/tool/components/DependencyList.tsx
import { FC, useState } from 'react';
import { List, Button, Tag, Modal, Form, Select, Input, Popconfirm, message } from 'antd';
import { PlusOutlined, DeleteOutlined } from '@ant-design/icons';
import type { ToolDependency } from '../types/tool';

interface DependencyListProps {
  dependencies: ToolDependency[];
  onAdd: (dep: Omit<ToolDependency, 'id' | 'draftId' | 'createdBy' | 'createdAt'>) => Promise<void>;
  onRemove: (depId: string) => Promise<void>;
  disabled?: boolean;
}

export const DependencyList: FC<DependencyListProps> = ({
  dependencies,
  onAdd,
  onRemove,
  disabled = false
}) => {
  const [modalVisible, setModalVisible] = useState(false);
  const [form] = Form.useForm();

  const handleAdd = async () => {
    try {
      const values = await form.validateFields();
      await onAdd({
        assetId: values.assetId,
        versionId: values.versionId,
        relationType: values.relationType
      });
      setModalVisible(false);
      form.resetFields();
    } catch {
      // validation failed
    }
  };

  const handleRemove = async (depId: string) => {
    try {
      await onRemove(depId);
      message.success('依赖已移除');
    } catch (error) {
      message.error(`移除失败：${error.message}`);
    }
  };

  const relationTypeColor: Record<string, string> = {
    hard: 'red',
    soft: 'blue'
  };

  return (
    <div className="dependency-list">
      <List
        dataSource={dependencies}
        locale={{ emptyText: '暂无依赖' }}
        renderItem={(dep) => (
          <List.Item
            actions={[
              <Popconfirm
                key="delete"
                title="确定移除该依赖？"
                onConfirm={() => handleRemove(dep.id)}
                disabled={disabled}
              >
                <Button
                  type="text"
                  icon={<DeleteOutlined />}
                  danger
                  size="small"
                  disabled={disabled}
                />
              </Popconfirm>
            ]}
          >
            <List.Item.Meta
              title={
                <span>
                  <code>{dep.assetId}</code>
                  <Tag color={relationTypeColor[dep.relationType]} style={{ marginLeft: 8 }}>
                    {dep.relationType}
                  </Tag>
                </span>
              }
              description={`版本：${dep.versionId}`}
            />
          </List.Item>
        )}
      />

      <Button
        type="dashed"
        icon={<PlusOutlined />}
        onClick={() => setModalVisible(true)}
        disabled={disabled}
        style={{ width: '100%', marginTop: 8 }}
      >
        添加依赖
      </Button>

      <Modal
        title="添加依赖"
        open={modalVisible}
        onOk={handleAdd}
        onCancel={() => {
          setModalVisible(false);
          form.resetFields();
        }}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="资产类型"
            name="assetKind"
            rules={[{ required: true, message: '请选择资产类型' }]}
          >
            <Select placeholder="选择资产类型">
              <Select.Option value="Connector">Connector</Select.Option>
              <Select.Option value="Schema">Schema</Select.Option>
              <Select.Option value="Ontology">Ontology</Select.Option>
              <Select.Option value="Tool">Tool</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item
            label="资产 ID"
            name="assetId"
            rules={[{ required: true, message: '请输入资产 ID' }]}
          >
            <Input placeholder="如 connector.file-system" />
          </Form.Item>

          <Form.Item
            label="版本"
            name="versionId"
            rules={[{ required: true, message: '请输入版本号' }]}
          >
            <Input placeholder="如 v1.0.0" />
          </Form.Item>

          <Form.Item
            label="依赖类型"
            name="relationType"
            rules={[{ required: true, message: '请选择依赖类型' }]}
            initialValue="hard"
          >
            <Select>
              <Select.Option value="hard">hard（强依赖，必须可用）</Select.Option>
              <Select.Option value="soft">soft（弱依赖，可降级）</Select.Option>
            </Select>
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
```

### 2.7 IOSchemaTab 组件

```typescript
// components/studios/tool/tabs/IOSchemaTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Tabs, message, Space, Tag } from 'antd';
import { CodeOutlined, AppstoreOutlined, CheckCircleOutlined } from '@ant-design/icons';
import { useToolStore } from '../store/toolStore';
import { SchemaEditorPanel } from '../components/SchemaEditorPanel';
import { SchemaValidationPanel } from '../components/SchemaValidationPanel';
import { AISchemaGenerator } from '../components/AISchemaGenerator';
import type { JsonSchema } from '../types/tool';

export const IOSchemaTab: FC = () => {
  const store = useToolStore();
  const [editMode, setEditMode] = useState<'visual' | 'json'>('visual');
  const [aiGeneratorVisible, setAiGeneratorVisible] = useState(false);
  const [validationResult, setValidationResult] = useState<any>(null);
  const [validating, setValidating] = useState(false);

  const inputSchema = store.activeDraft?.inputSchema;
  const outputSchema = store.activeDraft?.outputSchema;

  const handleSchemaChange = (type: 'input' | 'output', schema: JsonSchema) => {
    if (!store.activeDraft) return;
    store.updateDraft({
      ...store.activeDraft,
      [type === 'input' ? 'inputSchema' : 'outputSchema']: schema
    });
  };

  const handleValidate = async () => {
    if (!inputSchema || !outputSchema) {
      message.warning('请先定义输入和输出 Schema');
      return;
    }

    setValidating(true);
    try {
      const result = await store.validateSchemas(inputSchema, outputSchema);
      setValidationResult(result);
      if (result.valid) {
        message.success('Schema 验证通过');
      } else {
        message.error(`验证失败：${result.errors.length} 个错误`);
      }
    } catch (error) {
      message.error(`验证失败：${error.message}`);
    } finally {
      setValidating(false);
    }
  };

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个工具</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="io-schema-tab">
      <Space style={{ marginBottom: 16 }}>
        <Button
          type={editMode === 'visual' ? 'primary' : 'default'}
          icon={<AppstoreOutlined />}
          onClick={() => setEditMode('visual')}
        >
          可视化编辑
        </Button>
        <Button
          type={editMode === 'json' ? 'primary' : 'default'}
          icon={<CodeOutlined />}
          onClick={() => setEditMode('json')}
        >
          JSON 编辑
        </Button>
        <Button
          onClick={() => setAiGeneratorVisible(true)}
        >
          AI 生成
        </Button>
        <Button
          type="primary"
          icon={<CheckCircleOutlined />}
          onClick={handleValidate}
          loading={validating}
          disabled={store.busy}
        >
          验证 Schema
        </Button>
      </Space>

      <Tabs defaultActiveKey="input">
        <Tabs.TabPane
          tab={
            <span>
              输入 Schema (Input)
              {inputSchema && <Tag color="green" style={{ marginLeft: 8 }}>已定义</Tag>}
            </span>
          }
          key="input"
        >
          <SchemaEditorPanel
            schema={inputSchema || { type: 'object', properties: {} }}
            onChange={(schema) => handleSchemaChange('input', schema)}
            mode={editMode}
            disabled={store.busy}
          />
        </Tabs.TabPane>

        <Tabs.TabPane
          tab={
            <span>
              输出 Schema (Output)
              {outputSchema && <Tag color="green" style={{ marginLeft: 8 }}>已定义</Tag>}
            </span>
          }
          key="output"
        >
          <SchemaEditorPanel
            schema={outputSchema || { type: 'object', properties: {} }}
            onChange={(schema) => handleSchemaChange('output', schema)}
            mode={editMode}
            disabled={store.busy}
          />
        </Tabs.TabPane>
      </Tabs>

      {validationResult && (
        <SchemaValidationPanel
          result={validationResult}
          style={{ marginTop: 16 }}
        />
      )}

      <AISchemaGenerator
        visible={aiGeneratorVisible}
        onClose={() => setAiGeneratorVisible(false)}
        onGenerate={async (description, exampleInput, exampleOutput) => {
          try {
            const result = await store.generateSchemas(description, exampleInput, exampleOutput);
            handleSchemaChange('input', result.inputSchema);
            handleSchemaChange('output', result.outputSchema);
            setAiGeneratorVisible(false);
            message.success('Schema 已生成');
          } catch (error) {
            message.error(`生成失败：${error.message}`);
          }
        }}
      />
    </div>
  );
};
```

### 2.8 SchemaEditorPanel 组件

```typescript
// components/studios/tool/components/SchemaEditorPanel.tsx
import { FC, useState } from 'react';
import { Card, Table, Button, Modal, Form, Input, Select, Switch, InputNumber, Space } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined } from '@ant-design/icons';
import type { JsonSchema, SchemaField } from '../types/tool';

interface SchemaEditorPanelProps {
  schema: JsonSchema;
  onChange: (schema: JsonSchema) => void;
  mode: 'visual' | 'json';
  disabled?: boolean;
}

export const SchemaEditorPanel: FC<SchemaEditorPanelProps> = ({
  schema,
  onChange,
  mode,
  disabled = false
}) => {
  const [fieldModalVisible, setFieldModalVisible] = useState(false);
  const [editingField, setEditingField] = useState<SchemaField | null>(null);
  const [form] = Form.useForm();

  const fields: SchemaField[] = Object.entries(schema.properties || {}).map(([name, def]) => ({
    name,
    ...def,
    required: (schema.required || []).includes(name)
  }));

  const handleAddField = () => {
    setEditingField(null);
    form.resetFields();
    form.setFieldsValue({ type: 'string', required: false });
    setFieldModalVisible(true);
  };

  const handleEditField = (field: SchemaField) => {
    setEditingField(field);
    form.setFieldsValue(field);
    setFieldModalVisible(true);
  };

  const handleDeleteField = (fieldName: string) => {
    const newProperties = { ...schema.properties };
    delete newProperties[fieldName];
    const newRequired = (schema.required || []).filter(r => r !== fieldName);
    onChange({ ...schema, properties: newProperties, required: newRequired });
  };

  const handleSaveField = async () => {
    try {
      const values = await form.validateFields();
      const newProperties = { ...schema.properties };
      newProperties[values.name] = {
        type: values.type,
        description: values.description,
        ...(values.enum ? { enum: values.enum.split(',').map((s: string) => s.trim()) } : {}),
        ...(values.format ? { format: values.format } : {}),
        ...(values.default !== undefined ? { default: values.default } : {})
      };

      let newRequired = schema.required || [];
      if (values.required && !newRequired.includes(values.name)) {
        newRequired = [...newRequired, values.name];
      } else if (!values.required) {
        newRequired = newRequired.filter(r => r !== values.name);
      }

      if (editingField && editingField.name !== values.name) {
        delete newProperties[editingField.name];
        newRequired = newRequired.filter(r => r !== editingField.name);
        if (values.required) newRequired.push(values.name);
      }

      onChange({ ...schema, properties: newProperties, required: newRequired });
      setFieldModalVisible(false);
    } catch {
      // validation failed
    }
  };

  const columns = [
    { title: '字段名', dataIndex: 'name', key: 'name', width: 150 },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      width: 100,
      render: (type: string) => <code>{type}</code>
    },
    {
      title: '必填',
      dataIndex: 'required',
      key: 'required',
      width: 60,
      render: (v: boolean) => v ? '是' : '否'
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
      width: 120,
      render: (_: any, record: SchemaField) => (
        <Space>
          <Button
            type="link"
            icon={<EditOutlined />}
            size="small"
            onClick={() => handleEditField(record)}
            disabled={disabled}
          />
          <Button
            type="link"
            icon={<DeleteOutlined />}
            size="small"
            danger
            onClick={() => handleDeleteField(record.name)}
            disabled={disabled}
          />
        </Space>
      )
    }
  ];

  if (mode === 'json') {
    return (
      <Card>
        <Input.TextArea
          value={JSON.stringify(schema, null, 2)}
          onChange={(e) => {
            try {
              const parsed = JSON.parse(e.target.value);
              onChange(parsed);
            } catch {
              // invalid JSON, ignore
            }
          }}
          rows={20}
          style={{ fontFamily: 'monospace' }}
          disabled={disabled}
        />
      </Card>
    );
  }

  return (
    <div className="schema-editor-panel">
      <Card
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={handleAddField}
            disabled={disabled}
          >
            添加字段
          </Button>
        }
      >
        <Table
          dataSource={fields}
          columns={columns}
          rowKey="name"
          size="small"
          pagination={false}
          loading={disabled}
        />
      </Card>

      <Modal
        title={editingField ? '编辑字段' : '添加字段'}
        open={fieldModalVisible}
        onOk={handleSaveField}
        onCancel={() => setFieldModalVisible(false)}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="字段名"
            name="name"
            rules={[
              { required: true, message: '请输入字段名' },
              { pattern: /^[a-z][a-zA-Z0-9]*$/, message: '字段名必须以小写字母开头' }
            ]}
          >
            <Input placeholder="如 filePath" disabled={!!editingField} />
          </Form.Item>

          <Form.Item
            label="数据类型"
            name="type"
            rules={[{ required: true }]}
          >
            <Select>
              <Select.Option value="string">string</Select.Option>
              <Select.Option value="integer">integer</Select.Option>
              <Select.Option value="number">number</Select.Option>
              <Select.Option value="boolean">boolean</Select.Option>
              <Select.Option value="object">object</Select.Option>
              <Select.Option value="array">array</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item label="是否必填" name="required" valuePropName="checked">
            <Switch />
          </Form.Item>

          <Form.Item label="描述" name="description">
            <Input.TextArea rows={2} placeholder="字段描述" />
          </Form.Item>

          <Form.Item label="枚举值（逗号分隔）" name="enum">
            <Input placeholder="如 value1, value2, value3" />
          </Form.Item>

          <Form.Item label="格式" name="format">
            <Select placeholder="选择格式（可选）" allowClear>
              <Select.Option value="date-time">date-time</Select.Option>
              <Select.Option value="date">date</Select.Option>
              <Select.Option value="email">email</Select.Option>
              <Select.Option value="uri">uri</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item label="默认值" name="default">
            <Input placeholder="默认值" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
```

### 2.9 ConnectorBindingTab 组件

```typescript
// components/studios/tool/tabs/ConnectorBindingTab.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Button, List, Tag, Modal, Form, Select, Input, InputNumber, message, Table, Space, Popconfirm } from 'antd';
import { PlusOutlined, DeleteOutlined, ApiOutlined, HistoryOutlined } from '@ant-design/icons';
import { useToolStore } from '../store/toolStore';
import type { ConnectorBinding, TestHistoryItem } from '../types/tool';

export const ConnectorBindingTab: FC = () => {
  const store = useToolStore();
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [testHistoryVisible, setTestHistoryVisible] = useState(false);
  const [testHistory, setTestHistory] = useState<TestHistoryItem[]>([]);
  const [testing, setTesting] = useState<string | null>(null);
  const [form] = Form.useForm();

  const bindings = store.activeDraft?.connectorBindings || [];

  useEffect(() => {
    if (store.activeDraft) {
      store.loadTestHistory(store.activeDraft.id).then(setTestHistory);
    }
  }, [store.activeDraft]);

  const handleAddBinding = async () => {
    try {
      const values = await form.validateFields();
      await store.addConnectorBinding({
        connectorId: values.connectorId,
        connectorVersionId: values.connectorVersionId,
        purpose: values.purpose,
        callConfig: {
          operationType: values.operationType,
          endpoint: values.endpoint,
          targetTable: values.targetTable,
          timeoutMs: values.timeoutMs || 5000,
          retryCount: values.retryCount || 2
        }
      });
      setAddModalVisible(false);
      form.resetFields();
      message.success('连接器绑定已添加');
    } catch (error) {
      message.error(`添加失败：${error.message}`);
    }
  };

  const handleTestConnection = async (bindingId: string) => {
    setTesting(bindingId);
    try {
      const result = await store.testConnection(bindingId);
      if (result.success) {
        message.success(`连接成功，延迟 ${result.latencyMs}ms`);
      } else {
        message.error(`连接失败：${result.errorMessage}`);
      }
    } catch (error) {
      message.error(`测试失败：${error.message}`);
    } finally {
      setTesting(null);
    }
  };

  const handleRemoveBinding = async (bindingId: string) => {
    try {
      await store.removeConnectorBinding(bindingId);
      message.success('绑定已移除');
    } catch (error) {
      message.error(`移除失败：${error.message}`);
    }
  };

  const historyColumns = [
    {
      title: '时间',
      dataIndex: 'testedAt',
      key: 'testedAt',
      render: (v: string) => new Date(v).toLocaleString('zh-CN')
    },
    {
      title: '连接器',
      dataIndex: 'connectorId',
      key: 'connectorId',
      render: (id: string) => <code>{id}</code>
    },
    {
      title: '状态',
      dataIndex: 'success',
      key: 'success',
      render: (v: boolean) => v ? <Tag color="green">成功</Tag> : <Tag color="red">失败</Tag>
    },
    {
      title: '延迟',
      dataIndex: 'latencyMs',
      key: 'latencyMs',
      render: (ms: number) => ms ? `${ms}ms` : '-'
    },
    {
      title: '错误',
      dataIndex: 'errorMessage',
      key: 'errorMessage',
      ellipsis: true
    }
  ];

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个工具</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="connector-binding-tab">
      <Card
        title="连接器绑定"
        extra={
          <Space>
            <Button
              icon={<HistoryOutlined />}
              onClick={() => setTestHistoryVisible(true)}
            >
              测试历史
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setAddModalVisible(true)}
              disabled={store.busy}
            >
              添加连接器绑定
            </Button>
          </Space>
        }
      >
        <List
          dataSource={bindings}
          locale={{ emptyText: '暂无连接器绑定' }}
          renderItem={(binding) => (
            <Card size="small" style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <Space>
                    <Tag color="blue">{binding.connectorId}</Tag>
                    <Tag>v{binding.connectorVersionId}</Tag>
                  </Space>
                  <div style={{ marginTop: 8, color: '#666' }}>
                    用途：{binding.purpose}
                  </div>
                  <div style={{ marginTop: 4, fontSize: 12, color: '#999' }}>
                    调用配置：
                    {binding.callConfig.operationType && <span>操作={binding.callConfig.operationType} </span>}
                    {binding.callConfig.endpoint && <span>端点={binding.callConfig.endpoint} </span>}
                    {binding.callConfig.targetTable && <span>表={binding.callConfig.targetTable} </span>}
                    超时={binding.callConfig.timeoutMs}ms
                    重试={binding.callConfig.retryCount}次
                  </div>
                </div>
                <Space>
                  <Button
                    icon={<ApiOutlined />}
                    onClick={() => handleTestConnection(binding.id)}
                    loading={testing === binding.id}
                    disabled={store.busy}
                  >
                    测试连接
                  </Button>
                  <Popconfirm
                    title="确定移除该绑定？"
                    onConfirm={() => handleRemoveBinding(binding.id)}
                    disabled={store.busy}
                  >
                    <Button
                      icon={<DeleteOutlined />}
                      danger
                      disabled={store.busy}
                    />
                  </Popconfirm>
                </Space>
              </div>
            </Card>
          )}
        />
      </Card>

      <Modal
        title="添加连接器绑定"
        open={addModalVisible}
        onOk={handleAddBinding}
        onCancel={() => {
          setAddModalVisible(false);
          form.resetFields();
        }}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="连接器"
            name="connectorId"
            rules={[{ required: true, message: '请选择连接器' }]}
          >
            <Select placeholder="选择连接器" showSearch optionFilterProp="children">
              {store.availableConnectors.map(c => (
                <Select.Option key={c.id} value={c.id}>
                  {c.name} ({c.id})
                </Select.Option>
              ))}
            </Select>
          </Form.Item>

          <Form.Item
            label="版本"
            name="connectorVersionId"
            rules={[{ required: true, message: '请输入版本号' }]}
          >
            <Input placeholder="如 1.0.0" />
          </Form.Item>

          <Form.Item
            label="用途"
            name="purpose"
            rules={[{ required: true, message: '请说明用途' }]}
          >
            <Input.TextArea rows={2} placeholder="说明该连接器在此工具中的用途" />
          </Form.Item>

          <Form.Item label="操作类型" name="operationType">
            <Select placeholder="选择操作类型" allowClear>
              <Select.Option value="SELECT">SELECT</Select.Option>
              <Select.Option value="INSERT">INSERT</Select.Option>
              <Select.Option value="POST">POST</Select.Option>
              <Select.Option value="GET">GET</Select.Option>
              <Select.Option value="PUT">PUT</Select.Option>
              <Select.Option value="DELETE">DELETE</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item label="端点" name="endpoint">
            <Input placeholder="如 /api/users" />
          </Form.Item>

          <Form.Item label="目标表" name="targetTable">
            <Input placeholder="如 users" />
          </Form.Item>

          <Form.Item label="超时（毫秒）" name="timeoutMs" initialValue={5000}>
            <InputNumber min={100} max={300000} style={{ width: '100%' }} />
          </Form.Item>

          <Form.Item label="重试次数" name="retryCount" initialValue={2}>
            <InputNumber min={0} max={10} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="连接测试历史"
        open={testHistoryVisible}
        onCancel={() => setTestHistoryVisible(false)}
        footer={null}
        width={800}
      >
        <Table
          dataSource={testHistory}
          columns={historyColumns}
          rowKey="id"
          size="small"
          pagination={{ pageSize: 10 }}
        />
      </Modal>
    </div>
  );
};
```

### 2.10 FixtureTestTab 组件

```typescript
// components/studios/tool/tabs/FixtureTestTab.tsx
import { FC, useState } from 'react';
import { Card, Button, List, Tag, Modal, Form, Input, message, Table, Space, Collapse, Descriptions } from 'antd';
import { PlusOutlined, PlayCircleOutlined, CheckCircleOutlined, CloseCircleOutlined } from '@ant-design/icons';
import { useToolStore } from '../store/toolStore';
import { FixedInputEditor } from '../components/FixedInputEditor';
import { ExpectedOutputEditor } from '../components/ExpectedOutputEditor';
import { ExpectedBehaviorCheckboxes } from '../components/ExpectedBehaviorCheckboxes';
import { TestResultPanel } from '../components/TestResultPanel';
import type { TestFixture, ToolTestRun } from '../types/tool';

export const FixtureTestTab: FC = () => {
  const store = useToolStore();
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [selectedFixture, setSelectedFixture] = useState<TestFixture | null>(null);
  const [testResult, setTestResult] = useState<ToolTestRun | null>(null);
  const [testing, setTesting] = useState(false);
  const [form] = Form.useForm();

  const fixtures = store.activeDraft?.testFixtures || [];
  const testRuns = store.activeDraft?.testRuns || [];

  const handleCreateFixture = async () => {
    try {
      const values = await form.validateFields();
      await store.createTestFixture({
        name: values.name,
        version: values.version || 'v1.0',
        fixedInput: values.fixedInput,
        expectedOutput: values.expectedOutput,
        expectedBehaviors: values.expectedBehaviors || []
      });
      setCreateModalVisible(false);
      form.resetFields();
      message.success('测试夹具已创建');
    } catch (error) {
      message.error(`创建失败：${error.message}`);
    }
  };

  const handleRunTest = async (fixture: TestFixture) => {
    setTesting(true);
    setSelectedFixture(fixture);
    try {
      const result = await store.runTest(fixture.id);
      setTestResult(result);
      if (result.status === 'passed') {
        message.success(`测试通过，耗时 ${result.durationMs}ms`);
      } else {
        message.error(`测试失败`);
      }
    } catch (error) {
      message.error(`测试执行失败：${error.message}`);
    } finally {
      setTesting(false);
    }
  };

  const runColumns = [
    {
      title: '测试 ID',
      dataIndex: 'id',
      key: 'id',
      width: 120
    },
    {
      title: '夹具',
      dataIndex: 'fixtureId',
      key: 'fixtureId',
      width: 150,
      render: (id: string) => fixtures.find(f => f.id === id)?.name || id
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 80,
      render: (status: string) => (
        status === 'passed'
          ? <Tag icon={<CheckCircleOutlined />} color="success">通过</Tag>
          : <Tag icon={<CloseCircleOutlined />} color="error">失败</Tag>
      )
    },
    {
      title: '耗时',
      dataIndex: 'durationMs',
      key: 'durationMs',
      width: 80,
      render: (ms: number) => `${ms}ms`
    },
    {
      title: '时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (v: string) => new Date(v).toLocaleString('zh-CN')
    },
    {
      title: '操作',
      key: 'actions',
      width: 80,
      render: (_: any, record: ToolTestRun) => (
        <Button
          type="link"
          size="small"
          onClick={() => setTestResult(record)}
        >
          详情
        </Button>
      )
    }
  ];

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个工具</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="fixture-test-tab">
      <Card
        title="测试夹具"
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setCreateModalVisible(true)}
            disabled={store.busy}
          >
            新建夹具
          </Button>
        }
      >
        <List
          dataSource={fixtures}
          locale={{ emptyText: '暂无测试夹具' }}
          renderItem={(fixture) => (
            <List.Item
              actions={[
                <Button
                  key="run"
                  type="primary"
                  icon={<PlayCircleOutlined />}
                  onClick={() => handleRunTest(fixture)}
                  loading={testing && selectedFixture?.id === fixture.id}
                  disabled={store.busy}
                >
                  运行测试
                </Button>
              ]}
            >
              <List.Item.Meta
                title={
                  <Space>
                    <span>{fixture.name}</span>
                    <Tag>{fixture.version}</Tag>
                  </Space>
                }
                description={
                  <div>
                    <div><strong>固定输入：</strong><code>{JSON.stringify(fixture.fixedInput).slice(0, 80)}...</code></div>
                    <div><strong>期望行为：</strong>{fixture.expectedBehaviors.join(', ') || '无'}</div>
                  </div>
                }
              />
            </List.Item>
          )}
        />
      </Card>

      {testResult && (
        <TestResultPanel
          result={testResult}
          onClose={() => setTestResult(null)}
          style={{ marginTop: 16 }}
        />
      )}

      <Card title="测试历史" style={{ marginTop: 16 }}>
        <Table
          dataSource={testRuns}
          columns={runColumns}
          rowKey="id"
          size="small"
          pagination={{ pageSize: 10 }}
        />
      </Card>

      <Modal
        title="创建测试夹具"
        open={createModalVisible}
        onOk={handleCreateFixture}
        onCancel={() => {
          setCreateModalVisible(false);
          form.resetFields();
        }}
        width={700}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="夹具名称"
            name="name"
            rules={[{ required: true, message: '请输入名称' }]}
          >
            <Input placeholder="如：正常文件读取" />
          </Form.Item>

          <Form.Item label="夹具版本" name="version" initialValue="v1.0">
            <Input placeholder="如 v1.0" />
          </Form.Item>

          <Form.Item
            label="固定输入（JSON）"
            name="fixedInput"
            rules={[{ required: true, message: '请输入固定输入' }]}
          >
            <FixedInputEditor />
          </Form.Item>

          <Form.Item
            label="期望输出（JSON）"
            name="expectedOutput"
            rules={[{ required: true, message: '请输入期望输出' }]}
          >
            <ExpectedOutputEditor />
          </Form.Item>

          <Form.Item label="期望行为" name="expectedBehaviors">
            <ExpectedBehaviorCheckboxes />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
```

### 2.11 FixedInputEditor / ExpectedOutputEditor / ExpectedBehaviorCheckboxes

```typescript
// components/studios/tool/components/FixedInputEditor.tsx
import { FC, useState } from 'react';
import { Input, Typography } from 'antd';

const { Text } = Typography;

interface FixedInputEditorProps {
  value?: any;
  onChange?: (value: any) => void;
}

export const FixedInputEditor: FC<FixedInputEditorProps> = ({ value, onChange }) => {
  const [error, setError] = useState<string | null>(null);
  const textValue = typeof value === 'string' ? value : JSON.stringify(value, null, 2) || '';

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const text = e.target.value;
    try {
      const parsed = JSON.parse(text);
      setError(null);
      onChange?.(parsed);
    } catch {
      setError('JSON 格式不正确');
      onChange?.(text);
    }
  };

  return (
    <div>
      <Input.TextArea
        value={textValue}
        onChange={handleChange}
        rows={8}
        style={{ fontFamily: 'monospace' }}
        placeholder='{"filePath": "/tmp/test.txt", "encoding": "utf-8"}'
      />
      {error && <Text type="danger" style={{ fontSize: 12 }}>{error}</Text>}
    </div>
  );
};
```

```typescript
// components/studios/tool/components/ExpectedOutputEditor.tsx
import { FC, useState } from 'react';
import { Input, Typography } from 'antd';

const { Text } = Typography;

interface ExpectedOutputEditorProps {
  value?: any;
  onChange?: (value: any) => void;
}

export const ExpectedOutputEditor: FC<ExpectedOutputEditorProps> = ({ value, onChange }) => {
  const [error, setError] = useState<string | null>(null);
  const textValue = typeof value === 'string' ? value : JSON.stringify(value, null, 2) || '';

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const text = e.target.value;
    try {
      const parsed = JSON.parse(text);
      setError(null);
      onChange?.(parsed);
    } catch {
      setError('JSON 格式不正确');
      onChange?.(text);
    }
  };

  return (
    <div>
      <Input.TextArea
        value={textValue}
        onChange={handleChange}
        rows={8}
        style={{ fontFamily: 'monospace' }}
        placeholder='{"content": "Hello, World!", "size": 13}'
      />
      {error && <Text type="danger" style={{ fontSize: 12 }}>{error}</Text>}
    </div>
  );
};
```

```typescript
// components/studios/tool/components/ExpectedBehaviorCheckboxes.tsx
import { FC } from 'react';
import { Checkbox, Space } from 'antd';

interface ExpectedBehaviorCheckboxesProps {
  value?: string[];
  onChange?: (values: string[]) => void;
}

const BEHAVIOR_OPTIONS = [
  { label: '不调用真实外部系统', value: 'no-external-call' },
  { label: '返回固定输出', value: 'fixed-output' },
  { label: '验证输入 Schema', value: 'input-schema-validation' },
  { label: '验证输出 Schema', value: 'output-schema-validation' },
  { label: '输出与期望一致', value: 'output-matches-expected' },
  { label: '不修改文件系统', value: 'no-filesystem-modification' },
  { label: '不写入数据库', value: 'no-database-write' }
];

export const ExpectedBehaviorCheckboxes: FC<ExpectedBehaviorCheckboxesProps> = ({
  value = [],
  onChange
}) => {
  return (
    <Space direction="vertical">
      <Checkbox.Group
        options={BEHAVIOR_OPTIONS}
        value={value}
        onChange={(vals) => onChange?.(vals as string[])}
      />
    </Space>
  );
};
```

### 2.12 TestResultPanel 组件

```typescript
// components/studios/tool/components/TestResultPanel.tsx
import { FC } from 'react';
import { Card, Descriptions, Tag, List, Space, Button } from 'antd';
import { CheckCircleOutlined, CloseCircleOutlined } from '@ant-design/icons';
import type { ToolTestRun } from '../types/tool';

interface TestResultPanelProps {
  result: ToolTestRun;
  onClose: () => void;
  style?: React.CSSProperties;
}

export const TestResultPanel: FC<TestResultPanelProps> = ({ result, onClose, style }) => {
  const validationItems = [
    { label: '输入 Schema 校验', passed: result.validationResults.inputSchemaValid },
    { label: '输出 Schema 校验', passed: result.validationResults.outputSchemaValid },
    { label: '未调用外部系统', passed: result.validationResults.noExternalSystemCalled },
    { label: '输出与期望一致', passed: result.validationResults.outputMatchesExpected }
  ];

  return (
    <Card
      title={
        <Space>
          测试结果
          {result.status === 'passed' ? (
            <Tag icon={<CheckCircleOutlined />} color="success">通过</Tag>
          ) : (
            <Tag icon={<CloseCircleOutlined />} color="error">失败</Tag>
          )}
        </Space>
      }
      extra={<Button onClick={onClose}>关闭</Button>}
      style={style}
    >
      <Descriptions bordered size="small" column={2}>
        <Descriptions.Item label="测试 ID"><code>{result.id}</code></Descriptions.Item>
        <Descriptions.Item label="耗时">{result.durationMs}ms</Descriptions.Item>
        <Descriptions.Item label="夹具 ID"><code>{result.fixtureId}</code></Descriptions.Item>
        <Descriptions.Item label="执行时间">{new Date(result.createdAt).toLocaleString('zh-CN')}</Descriptions.Item>
      </Descriptions>

      <Card title="实际输出" size="small" style={{ marginTop: 16 }}>
        <pre style={{ maxHeight: 300, overflow: 'auto', backgroundColor: '#f5f5f5', padding: 12, borderRadius: 4 }}>
          {JSON.stringify(result.actualOutput, null, 2)}
        </pre>
      </Card>

      <Card title="校验结果" size="small" style={{ marginTop: 16 }}>
        <List
          dataSource={validationItems}
          renderItem={(item) => (
            <List.Item>
              <Space>
                {item.passed ? (
                  <CheckCircleOutlined style={{ color: '#52c41a' }} />
                ) : (
                  <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
                )}
                <span>{item.label}</span>
              </Space>
            </List.Item>
          )}
        />
      </Card>
    </Card>
  );
};
```

### 2.13 AISchemaGenerator 组件

```typescript
// components/studios/tool/components/AISchemaGenerator.tsx
import { FC, useState } from 'react';
import { Modal, Form, Input, Button, Card, Spin, Alert } from 'antd';
import { ThunderboltOutlined } from '@ant-design/icons';

interface AISchemaGeneratorProps {
  visible: boolean;
  onClose: () => void;
  onGenerate: (description: string, exampleInput?: string, exampleOutput?: string) => Promise<void>;
}

export const AISchemaGenerator: FC<AISchemaGeneratorProps> = ({
  visible,
  onClose,
  onGenerate
}) => {
  const [form] = Form.useForm();
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = async () => {
    try {
      const values = await form.validateFields();
      setGenerating(true);
      setError(null);
      await onGenerate(values.description, values.exampleInput, values.exampleOutput);
      form.resetFields();
    } catch (err: any) {
      setError(err.message || '生成失败');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Modal
      title="AI 生成 Schema"
      open={visible}
      onOk={handleGenerate}
      onCancel={() => {
        onClose();
        form.resetFields();
        setError(null);
      }}
      confirmLoading={generating}
      width={600}
      destroyOnClose
    >
      <Spin spinning={generating}>
        <Form form={form} layout="vertical">
          <Form.Item
            label="工具描述"
            name="description"
            rules={[{ required: true, message: '请输入工具描述' }]}
            extra="详细描述工具的功能，AI 将据此生成输入输出 Schema"
          >
            <Input.TextArea
              rows={4}
              placeholder="如：读取指定路径的文件内容，支持多种编码格式，返回文件内容和元信息"
            />
          </Form.Item>

          <Form.Item
            label="示例输入（JSON，可选）"
            name="exampleInput"
          >
            <Input.TextArea
              rows={3}
              style={{ fontFamily: 'monospace' }}
              placeholder='{"filePath": "/tmp/test.txt"}'
            />
          </Form.Item>

          <Form.Item
            label="示例输出（JSON，可选）"
            name="exampleOutput"
          >
            <Input.TextArea
              rows={3}
              style={{ fontFamily: 'monospace' }}
              placeholder='{"content": "Hello", "size": 5}'
            />
          </Form.Item>
        </Form>

        {error && (
          <Alert
            message="生成失败"
            description={error}
            type="error"
            showIcon
            style={{ marginTop: 16 }}
          />
        )}
      </Spin>
    </Modal>
  );
};
```

### 2.14 ValidationTab 组件

```typescript
// components/studios/tool/tabs/ValidationTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Form, Checkbox, Table, Tag, Collapse, message, Space } from 'antd';
import { PlayCircleOutlined } from '@ant-design/icons';
import { useToolStore } from '../store/toolStore';
import type { ValidationResult } from '../types/tool';

const TOOL_CHECKS = [
  { label: 'Schema 语法检查', value: 'schema-syntax', description: '验证输入输出 JSON Schema 语法正确性' },
  { label: '运行时配置完整性', value: 'runtime-config', description: '检查风险级别、超时、重试等配置是否完整' },
  { label: '副作用声明一致性', value: 'side-effect-consistency', description: '检查副作用声明与风险级别是否一致' },
  { label: '依赖版本有效性', value: 'dependency-validity', description: '检查所有依赖的版本是否存在且有效' },
  { label: '连接器绑定测试', value: 'connector-binding-test', description: '测试所有连接器绑定的连通性' },
  { label: '固定测试覆盖', value: 'fixture-coverage', description: '检查是否有足够的测试夹具覆盖核心场景' }
];

export const ValidationTab: FC = () => {
  const store = useToolStore();
  const [selectedChecks, setSelectedChecks] = useState<string[]>(TOOL_CHECKS.map(c => c.value));
  const [validating, setValidating] = useState(false);
  const [result, setResult] = useState<ValidationResult | null>(null);

  const handleRun = async () => {
    if (selectedChecks.length === 0) {
      message.warning('请至少选择一个检查项');
      return;
    }

    setValidating(true);
    try {
      const validationResult = await store.runValidation(selectedChecks);
      setResult(validationResult);
      if (validationResult.status === 'passed') {
        message.success('校验通过');
      } else {
        message.warning(`校验完成：${validationResult.errors.length} 个错误，${validationResult.warnings.length} 个警告`);
      }
    } catch (error) {
      message.error(`校验失败：${error.message}`);
    } finally {
      setValidating(false);
    }
  };

  const errorColumns = [
    { title: '检查项', dataIndex: 'check', key: 'check', width: 150 },
    { title: '错误信息', dataIndex: 'message', key: 'message' },
    {
      title: '位置',
      dataIndex: 'location',
      key: 'location',
      width: 200,
      render: (loc: string) => <code>{loc}</code>
    },
    {
      title: '严重度',
      dataIndex: 'severity',
      key: 'severity',
      width: 80,
      render: (s: string) => <Tag color="red">{s}</Tag>
    }
  ];

  const warningColumns = [
    { title: '检查项', dataIndex: 'check', key: 'check', width: 150 },
    { title: '警告信息', dataIndex: 'message', key: 'message' },
    {
      title: '位置',
      dataIndex: 'location',
      key: 'location',
      width: 200,
      render: (loc: string) => <code>{loc}</code>
    },
    {
      title: '严重度',
      dataIndex: 'severity',
      key: 'severity',
      width: 80,
      render: (s: string) => <Tag color="orange">{s}</Tag>
    }
  ];

  return (
    <div className="validation-tab">
      <Card title="校验配置">
        <Form layout="vertical">
          <Form.Item label="选择检查项">
            <Checkbox.Group
              options={TOOL_CHECKS.map(c => ({
                label: `${c.label} — ${c.description}`,
                value: c.value
              }))}
              value={selectedChecks}
              onChange={(vals) => setSelectedChecks(vals as string[])}
            />
          </Form.Item>
          <Button
            type="primary"
            icon={<PlayCircleOutlined />}
            onClick={handleRun}
            loading={validating}
            disabled={store.busy || !store.activeDraft}
          >
            运行校验
          </Button>
        </Form>
      </Card>

      {result && (
        <Card
          title={
            <Space>
              校验结果
              <Tag color={result.status === 'passed' ? 'green' : 'red'}>
                {result.status === 'passed' ? '通过' : '失败'}
              </Tag>
            </Space>
          }
          style={{ marginTop: 16 }}
        >
          <Collapse
            items={[
              {
                key: 'errors',
                label: `错误 (${result.errors.length})`,
                children: (
                  <Table
                    dataSource={result.errors}
                    columns={errorColumns}
                    rowKey={(_, i) => String(i)}
                    size="small"
                    pagination={false}
                  />
                )
              },
              {
                key: 'warnings',
                label: `警告 (${result.warnings.length})`,
                children: (
                  <Table
                    dataSource={result.warnings}
                    columns={warningColumns}
                    rowKey={(_, i) => String(i)}
                    size="small"
                    pagination={false}
                  />
                )
              }
            ]}
          />
        </Card>
      )}
    </div>
  );
};
```

---

## 3. Zustand Store

```typescript
// components/studios/tool/store/toolStore.ts
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { toolApi } from '../api/toolApi';
import type {
  ToolAsset,
  ToolDraft,
  ToolDependency,
  ConnectorBinding,
  TestFixture,
  ToolTestRun,
  ValidationResult,
  JsonSchema,
  SideEffects,
  ToolRuntimeConfig,
  ConnectorAsset
} from '../types/tool';

interface ToolState {
  tools: ToolAsset[];
  drafts: ToolDraft[];
  activeTool: ToolAsset | null;
  activeDraft: ToolDraft | null;
  availableConnectors: ConnectorAsset[];

  validationHistory: ValidationResult[];
  latestValidation: ValidationResult | null;

  busy: boolean;
  error: string | null;

  loadTools: () => Promise<void>;
  createTool: () => Promise<void>;
  selectTool: (toolId: string) => void;
  selectDraft: (draftId: string) => void;
  createDraft: () => Promise<void>;
  saveDraft: () => Promise<void>;
  updateDraft: (draft: ToolDraft) => void;
  loadDrafts: (toolId: string) => Promise<void>;

  addDependency: (dep: Omit<ToolDependency, 'id' | 'draftId' | 'createdBy' | 'createdAt'>) => Promise<void>;
  removeDependency: (depId: string) => Promise<void>;

  addConnectorBinding: (binding: Omit<ConnectorBinding, 'id' | 'draftId' | 'createdBy' | 'createdAt'>) => Promise<void>;
  removeConnectorBinding: (bindingId: string) => Promise<void>;
  testConnection: (bindingId: string) => Promise<{ success: boolean; latencyMs: number; errorMessage?: string }>;
  loadTestHistory: (draftId: string) => Promise<any[]>;
  loadAvailableConnectors: () => Promise<void>;

  createTestFixture: (fixture: Omit<TestFixture, 'id' | 'draftId' | 'createdBy' | 'createdAt'>) => Promise<void>;
  runTest: (fixtureId: string) => Promise<ToolTestRun>;

  validateSchemas: (inputSchema: JsonSchema, outputSchema: JsonSchema) => Promise<any>;
  generateSchemas: (description: string, exampleInput?: string, exampleOutput?: string) => Promise<{ inputSchema: JsonSchema; outputSchema: JsonSchema }>;

  runValidation: (checks?: string[]) => Promise<ValidationResult>;
  freezeVersion: (version: string) => Promise<void>;
}

export const useToolStore = create<ToolState>()(
  immer((set, get) => ({
    tools: [],
    drafts: [],
    activeTool: null,
    activeDraft: null,
    availableConnectors: [],
    validationHistory: [],
    latestValidation: null,
    busy: false,
    error: null,

    loadTools: async () => {
      set((state) => { state.busy = true; });
      try {
        const tools = await toolApi.list();
        set((state) => {
          state.tools = tools;
          state.busy = false;
        });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    createTool: async () => {
      set((state) => { state.busy = true; });
      try {
        const newTool = await toolApi.create({
          kind: 'Tool',
          name: `tool.new-${Date.now()}`,
          runtimeToolName: `newTool${Date.now()}`,
          description: '',
          inputSchema: { type: 'object', properties: {} },
          outputSchema: { type: 'object', properties: {} },
          riskLevel: 'read-only',
          timeoutMs: 10000,
          retryCount: 3,
          concurrencyLimit: 10,
          sideEffects: {
            modifiesFileSystem: false,
            callsExternalAPI: false,
            writesToDatabase: false,
            sendsMessages: false,
            other: []
          }
        });
        set((state) => {
          state.tools.push(newTool);
          state.activeTool = newTool;
          state.busy = false;
        });
        await get().loadDrafts(newTool.id);
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    selectTool: (toolId: string) => {
      const tool = get().tools.find(t => t.id === toolId);
      set((state) => {
        state.activeTool = tool || null;
      });
      if (tool) {
        get().loadDrafts(tool.id);
      }
    },

    selectDraft: (draftId: string) => {
      const draft = get().drafts.find(d => d.id === draftId);
      set((state) => {
        state.activeDraft = draft || null;
      });
    },

    createDraft: async () => {
      const { activeTool } = get();
      if (!activeTool) return;

      set((state) => { state.busy = true; });
      try {
        const draft = await toolApi.createDraft(activeTool.id);
        set((state) => {
          state.drafts.push(draft);
          state.activeDraft = draft;
          state.busy = false;
        });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    loadDrafts: async (toolId: string) => {
      try {
        const drafts = await toolApi.listDrafts(toolId);
        set((state) => {
          state.drafts = drafts;
          if (drafts.length > 0 && !state.activeDraft) {
            state.activeDraft = drafts[0];
          }
        });
      } catch (error: any) {
        set((state) => { state.error = error.message; });
      }
    },

    saveDraft: async () => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        const updated = await toolApi.updateDraft(activeDraft.id, activeDraft);
        set((state) => {
          state.activeDraft = updated;
          const idx = state.drafts.findIndex(d => d.id === updated.id);
          if (idx >= 0) state.drafts[idx] = updated;
          state.busy = false;
        });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    updateDraft: (draft) => {
      set((state) => {
        state.activeDraft = draft;
      });
    },

    addDependency: async (dep) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const newDep: ToolDependency = {
        ...dep,
        id: `dep_${Date.now()}`,
        draftId: activeDraft.id,
        createdBy: 'current-user',
        createdAt: new Date().toISOString()
      };

      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.dependencies.push(newDep);
        }
      });
    },

    removeDependency: async (depId) => {
      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.dependencies = state.activeDraft.dependencies.filter(d => d.id !== depId);
        }
      });
    },

    addConnectorBinding: async (binding) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const newBinding: ConnectorBinding = {
        ...binding,
        id: `bind_${Date.now()}`,
        draftId: activeDraft.id,
        createdBy: 'current-user',
        createdAt: new Date().toISOString()
      };

      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.connectorBindings.push(newBinding);
        }
      });
    },

    removeConnectorBinding: async (bindingId) => {
      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.connectorBindings = state.activeDraft.connectorBindings.filter(b => b.id !== bindingId);
        }
      });
    },

    testConnection: async (bindingId) => {
      return toolApi.testConnection(bindingId);
    },

    loadTestHistory: async (draftId) => {
      return toolApi.getTestHistory(draftId);
    },

    loadAvailableConnectors: async () => {
      try {
        const connectors = await toolApi.listConnectors();
        set((state) => {
          state.availableConnectors = connectors;
        });
      } catch (error: any) {
        set((state) => { state.error = error.message; });
      }
    },

    createTestFixture: async (fixture) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const newFixture: TestFixture = {
        ...fixture,
        id: `fix_${Date.now()}`,
        draftId: activeDraft.id,
        createdBy: 'current-user',
        createdAt: new Date().toISOString()
      };

      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.testFixtures.push(newFixture);
        }
      });
    },

    runTest: async (fixtureId) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      set((state) => { state.busy = true; });
      try {
        const result = await toolApi.runTest(activeDraft.id, fixtureId);
        set((state) => {
          if (state.activeDraft) {
            state.activeDraft.testRuns.unshift(result);
          }
          state.busy = false;
        });
        return result;
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
        throw error;
      }
    },

    validateSchemas: async (inputSchema, outputSchema) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      return toolApi.validateSchemas(activeDraft.id, inputSchema, outputSchema);
    },

    generateSchemas: async (description, exampleInput, exampleOutput) => {
      return toolApi.generateSchemas(description, exampleInput, exampleOutput);
    },

    runValidation: async (checks = []) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      set((state) => { state.busy = true; });
      try {
        const result = await toolApi.validate({
          draftId: activeDraft.id,
          validatorVersion: 'tool-validator-v1.0',
          checks
        });
        set((state) => {
          state.latestValidation = result;
          state.validationHistory.unshift(result);
          state.busy = false;
        });
        return result;
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
        throw error;
      }
    },

    freezeVersion: async (version) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        await toolApi.freezeVersion(activeDraft.id, version);
        set((state) => { state.busy = false; });
        if (get().activeTool) {
          await get().loadDrafts(get().activeTool.id);
        }
      } catch (error: any) {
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
// components/studios/tool/api/toolApi.ts
import { apiClient } from '../../../api/client';
import type {
  ToolAsset,
  ToolDraft,
  ToolTestRun,
  ValidationResult,
  JsonSchema,
  ConnectorAsset
} from '../types/tool';

export const toolApi = {
  list: async (): Promise<ToolAsset[]> => {
    const response = await apiClient.get<{ items: ToolAsset[] }>('/assets?kind=Tool');
    return response.items;
  },

  get: async (id: string): Promise<ToolAsset> => {
    return apiClient.get<ToolAsset>(`/assets/${encodeURIComponent(id)}`);
  },

  create: async (data: Partial<ToolAsset>): Promise<ToolAsset> => {
    return apiClient.post<ToolAsset>('/assets', data);
  },

  listDrafts: async (assetId: string): Promise<ToolDraft[]> => {
    const response = await apiClient.get<{ items: ToolDraft[] }>(
      `/assets/${encodeURIComponent(assetId)}/drafts`
    );
    return response.items;
  },

  createDraft: async (assetId: string): Promise<ToolDraft> => {
    return apiClient.post<ToolDraft>(`/assets/${encodeURIComponent(assetId)}/drafts`);
  },

  updateDraft: async (draftId: string, data: Partial<ToolDraft>): Promise<ToolDraft> => {
    return apiClient.patch<ToolDraft>(`/assets/drafts/${encodeURIComponent(draftId)}`, data);
  },

  freezeVersion: async (draftId: string, version: string): Promise<{ versionId: string }> => {
    return apiClient.post(`/assets/drafts/${encodeURIComponent(draftId)}/freeze`, { version });
  },

  addDependency: async (draftId: string, dep: any): Promise<{ dependencyId: string }> => {
    return apiClient.post(`/studio/tool/${encodeURIComponent(draftId)}/dependencies`, dep);
  },

  removeDependency: async (draftId: string, depId: string): Promise<void> => {
    return apiClient.delete(`/studio/tool/${encodeURIComponent(draftId)}/dependencies/${encodeURIComponent(depId)}`);
  },

  addConnectorBinding: async (draftId: string, binding: any): Promise<{ bindingId: string }> => {
    return apiClient.post(`/studio/tool/${encodeURIComponent(draftId)}/connector-bindings`, binding);
  },

  updateConnectorBinding: async (draftId: string, bindingId: string, updates: any): Promise<void> => {
    return apiClient.put(`/studio/tool/${encodeURIComponent(draftId)}/connector-bindings/${encodeURIComponent(bindingId)}`, updates);
  },

  removeConnectorBinding: async (draftId: string, bindingId: string): Promise<void> => {
    return apiClient.delete(`/studio/tool/${encodeURIComponent(draftId)}/connector-bindings/${encodeURIComponent(bindingId)}`);
  },

  testConnection: async (bindingId: string): Promise<{ success: boolean; latencyMs: number; errorMessage?: string }> => {
    return apiClient.post(`/studio/tool/bindings/${encodeURIComponent(bindingId)}/test`);
  },

  getTestHistory: async (draftId: string): Promise<any[]> => {
    const response = await apiClient.get<{ items: any[] }>(
      `/studio/tool/${encodeURIComponent(draftId)}/connector-bindings/test-history`
    );
    return response.items;
  },

  createTestFixture: async (draftId: string, fixture: any): Promise<{ fixtureId: string }> => {
    return apiClient.post(`/studio/tool/${encodeURIComponent(draftId)}/test-fixtures`, fixture);
  },

  getTestFixtures: async (draftId: string): Promise<any[]> => {
    const response = await apiClient.get<{ items: any[] }>(
      `/studio/tool/${encodeURIComponent(draftId)}/test-fixtures`
    );
    return response.items;
  },

  runTest: async (draftId: string, fixtureId: string): Promise<ToolTestRun> => {
    return apiClient.post<ToolTestRun>(`/studio/tool/${encodeURIComponent(draftId)}/tests`, { fixtureId });
  },

  getTestRuns: async (draftId: string): Promise<ToolTestRun[]> => {
    const response = await apiClient.get<{ items: ToolTestRun[] }>(
      `/studio/tool/${encodeURIComponent(draftId)}/tests`
    );
    return response.items;
  },

  validateSchemas: async (draftId: string, inputSchema: JsonSchema, outputSchema: JsonSchema): Promise<any> => {
    return apiClient.post(`/studio/tool/${encodeURIComponent(draftId)}/validate-schema`, {
      inputSchema,
      outputSchema
    });
  },

  generateSchemas: async (description: string, exampleInput?: string, exampleOutput?: string): Promise<{ inputSchema: JsonSchema; outputSchema: JsonSchema; explanation: string }> => {
    return apiClient.post('/ai/tool-schema-generate', {
      toolDescription: description,
      exampleInput: exampleInput ? JSON.parse(exampleInput) : undefined,
      exampleOutput: exampleOutput ? JSON.parse(exampleOutput) : undefined
    });
  },

  validate: async (params: {
    draftId: string;
    validatorVersion: string;
    checks: string[];
  }): Promise<ValidationResult> => {
    return apiClient.post<ValidationResult>(
      `/studio/drafts/${encodeURIComponent(params.draftId)}/validate`,
      {
        validatorVersion: params.validatorVersion,
        checks: params.checks
      }
    );
  },

  listConnectors: async (): Promise<ConnectorAsset[]> => {
    const response = await apiClient.get<{ items: ConnectorAsset[] }>('/assets?kind=Connector');
    return response.items;
  }
};
```

---

## 5. 类型定义

```typescript
// components/studios/tool/types/tool.ts

export type RiskLevel = 'read-only' | 'managed-write' | 'recommend-only';

export type SideEffects = {
  modifiesFileSystem: boolean;
  callsExternalAPI: boolean;
  writesToDatabase: boolean;
  sendsMessages: boolean;
  other: string[];
};

export type ToolRuntimeConfig = {
  riskLevel: RiskLevel;
  timeoutMs: number;
  retryCount: number;
  concurrencyLimit: number;
  writeScope?: string[];
  approvalRequired?: boolean;
};

export type JsonSchema = {
  type: string;
  properties?: Record<string, any>;
  required?: string[];
  items?: JsonSchema;
  description?: string;
  [key: string]: any;
};

export type SchemaField = {
  name: string;
  type: string;
  description?: string;
  required?: boolean;
  enum?: string[];
  format?: string;
  default?: any;
};

export type ToolAsset = {
  id: string;
  kind: 'Tool';
  name: string;

  runtimeToolName: string;
  description: string;

  inputSchema: JsonSchema;
  outputSchema: JsonSchema;

  riskLevel: RiskLevel;
  timeoutMs: number;
  retryCount: number;
  concurrencyLimit: number;

  sideEffects: SideEffects;

  tenantId: string;
  owner: string;
  status: 'draft' | 'active' | 'deprecated';
  currentVersion: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type ToolDependency = {
  id: string;
  draftId: string;

  assetId: string;
  versionId: string;
  relationType: 'hard' | 'soft';

  createdBy: string;
  createdAt: string;
};

export type CallConfig = {
  operationType?: string;
  endpoint?: string;
  targetTable?: string;
  timeoutMs: number;
  retryCount: number;
};

export type ConnectorBinding = {
  id: string;
  draftId: string;

  connectorId: string;
  connectorVersionId: string;

  purpose: string;

  callConfig: CallConfig;

  createdBy: string;
  createdAt: string;
};

export type TestFixture = {
  id: string;
  draftId: string;

  name: string;
  version: string;

  fixedInput: unknown;
  expectedOutput: unknown;

  expectedBehaviors: string[];

  createdBy: string;
  createdAt: string;
};

export type ToolTestRun = {
  id: string;
  draftId: string;
  fixtureId: string;

  status: 'passed' | 'failed';

  actualOutput: unknown;

  validationResults: {
    inputSchemaValid: boolean;
    outputSchemaValid: boolean;
    noExternalSystemCalled: boolean;
    outputMatchesExpected: boolean;
  };

  durationMs: number;

  createdBy: string;
  createdAt: string;
};

export type ToolDraft = {
  id: string;
  toolId: string;
  revision: number;

  displayName: string;
  runtimeToolName: string;
  description: string;
  owner: string;
  tags: string[];

  runtimeConfig: ToolRuntimeConfig;
  sideEffects: SideEffects;

  inputSchema: JsonSchema;
  outputSchema: JsonSchema;

  dependencies: ToolDependency[];
  connectorBindings: ConnectorBinding[];
  testFixtures: TestFixture[];
  testRuns: ToolTestRun[];

  status: 'draft' | 'frozen';
  contentDigest?: string;

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type ConnectorAsset = {
  id: string;
  name: string;
  kind: 'Connector';
  status: string;
};

export type TestHistoryItem = {
  id: string;
  bindingId: string;
  connectorId: string;
  success: boolean;
  latencyMs: number;
  errorMessage?: string;
  testedAt: string;
};

export type ValidationError = {
  check: string;
  message: string;
  location: string;
  severity: 'error';
};

export type ValidationWarning = {
  check: string;
  message: string;
  location: string;
  severity: 'warning';
};

export type ValidationResult = {
  id: string;
  draftId: string;
  status: 'passed' | 'failed';
  errors: ValidationError[];
  warnings: ValidationWarning[];
  checkedAt: string;
  validatorVersion: string;
};
```

---

## 6. 工具函数

```typescript
// components/studios/tool/utils/validators.ts

export const toolValidators = {
  runtimeToolName: [
    { required: true, message: '请输入运行时名称' },
    { pattern: /^[a-z][a-zA-Z0-9]*$/, message: '运行时名称必须以小写字母开头，仅含字母和数字（驼峰式）' }
  ],

  toolName: [
    { required: true, message: '请输入工具名称' },
    { pattern: /^tool\.[a-z0-9-]+$/, message: '工具名称格式：tool.xxx-yyy' }
  ],

  timeoutMs: [
    { required: true, message: '请输入超时时间' },
    { type: 'number', min: 100, max: 300000, message: '超时时间范围：100-300000 毫秒' }
  ],

  retryCount: [
    { required: true, message: '请输入重试次数' },
    { type: 'number', min: 0, max: 10, message: '重试次数范围：0-10' }
  ],

  concurrencyLimit: [
    { required: true, message: '请输入并发限制' },
    { type: 'number', min: 1, max: 1000, message: '并发限制范围：1-1000' }
  ],

  validateRuntimeToolName: (name: string): string | null => {
    if (!name) return '运行时名称不能为空';
    if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) return '运行时名称必须以小写字母开头，仅含字母和数字';
    return null;
  },

  validateJsonSchema: (schema: any): string | null => {
    if (!schema) return 'Schema 不能为空';
    if (!schema.type) return 'Schema 必须包含 type 字段';
    if (schema.type === 'object' && !schema.properties) return '对象类型 Schema 必须包含 properties';
    return null;
  },

  validateTestFixture: (fixture: any): string[] => {
    const errors: string[] = [];
    if (!fixture.name) errors.push('夹具名称不能为空');
    if (!fixture.fixedInput) errors.push('固定输入不能为空');
    if (!fixture.expectedOutput) errors.push('期望输出不能为空');
    return errors;
  }
};
```

```typescript
// components/studios/tool/utils/schemaConverter.ts

import type { JsonSchema } from '../types/tool';

export const schemaConverter = {
  jsonToVisualFields: (schema: JsonSchema): Array<{ name: string; type: string; required: boolean; description?: string }> => {
    if (!schema.properties) return [];
    const required = new Set(schema.required || []);
    return Object.entries(schema.properties).map(([name, def]) => ({
      name,
      type: def.type || 'string',
      required: required.has(name),
      description: def.description
    }));
  },

  visualFieldsToJson: (fields: Array<{ name: string; type: string; required: boolean; description?: string; enum?: string[] }>): JsonSchema => {
    const properties: Record<string, any> = {};
    const required: string[] = [];

    for (const field of fields) {
      properties[field.name] = {
        type: field.type,
        ...(field.description ? { description: field.description } : {}),
        ...(field.enum ? { enum: field.enum } : {})
      };
      if (field.required) required.push(field.name);
    }

    return {
      type: 'object',
      properties,
      ...(required.length > 0 ? { required } : {})
    };
  },

  validateSchemaSyntax: (schema: JsonSchema): { valid: boolean; errors: string[] } => {
    const errors: string[] = [];

    if (!schema.type) {
      errors.push('缺少 type 字段');
    }

    if (schema.type === 'object') {
      if (!schema.properties) {
        errors.push('对象类型必须包含 properties');
      } else {
        for (const [name, def] of Object.entries(schema.properties)) {
          if (!def.type) {
            errors.push(`属性 ${name} 缺少 type`);
          }
        }
      }
    }

    if (schema.type === 'array' && !schema.items) {
      errors.push('数组类型必须包含 items');
    }

    return { valid: errors.length === 0, errors };
  }
};
```

---

## 7. 测试用例

```typescript
// __tests__/studios/tool/ToolStudio.test.tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ToolStudio } from '../../../components/studios/tool/ToolStudio';
import { useToolStore } from '../../../components/studios/tool/store/toolStore';

describe('ToolStudio', () => {
  beforeEach(() => {
    useToolStore.setState({
      tools: [],
      drafts: [],
      activeTool: null,
      activeDraft: null,
      busy: false,
      error: null
    });
  });

  it('渲染空状态', () => {
    render(<ToolStudio />);
    expect(screen.getByText('新建工具')).toBeInTheDocument();
  });

  it('创建新工具', async () => {
    render(<ToolStudio />);
    fireEvent.click(screen.getByText('新建工具'));
    await waitFor(() => {
      expect(useToolStore.getState().tools.length).toBe(1);
    });
  });

  it('切换 Tab', () => {
    render(<ToolStudio />);
    fireEvent.click(screen.getByText('输入输出 Schema'));
    expect(screen.getByText('输入输出 Schema')).toBeInTheDocument();
  });
});
```

```typescript
// __tests__/studios/tool/RuntimeContractTab.test.tsx
import { render, screen, fireEvent } from '@testing-library/react';
import { RuntimeContractTab } from '../../../components/studios/tool/tabs/RuntimeContractTab';
import { useToolStore } from '../../../components/studios/tool/store/toolStore';

describe('RuntimeContractTab', () => {
  it('显示空状态当无草稿', () => {
    useToolStore.setState({ activeDraft: null });
    render(<RuntimeContractTab />);
    expect(screen.getByText('请选择或创建一个工具')).toBeInTheDocument();
  });

  it('显示基本信息表单', () => {
    useToolStore.setState({
      activeDraft: {
        id: 'draft_1',
        displayName: '测试工具',
        runtimeToolName: 'testTool',
        description: '测试描述',
        runtimeConfig: { riskLevel: 'read-only', timeoutMs: 10000, retryCount: 3, concurrencyLimit: 10 },
        sideEffects: { modifiesFileSystem: false, callsExternalAPI: false, writesToDatabase: false, sendsMessages: false, other: [] },
        dependencies: [],
        connectorBindings: [],
        testFixtures: [],
        testRuns: []
      } as any
    });
    render(<RuntimeContractTab />);
    expect(screen.getByDisplayValue('测试工具')).toBeInTheDocument();
  });
});
```

```typescript
// __tests__/studios/tool/IOSchemaTab.test.tsx
import { render, screen, fireEvent } from '@testing-library/react';
import { IOSchemaTab } from '../../../components/studios/tool/tabs/IOSchemaTab';
import { useToolStore } from '../../../components/studios/tool/store/toolStore';

describe('IOSchemaTab', () => {
  it('显示空状态当无草稿', () => {
    useToolStore.setState({ activeDraft: null });
    render(<IOSchemaTab />);
    expect(screen.getByText('请选择或创建一个工具')).toBeInTheDocument();
  });

  it('切换编辑模式', () => {
    useToolStore.setState({
      activeDraft: {
        id: 'draft_1',
        inputSchema: { type: 'object', properties: {} },
        outputSchema: { type: 'object', properties: {} }
      } as any
    });
    render(<IOSchemaTab />);
    fireEvent.click(screen.getByText('JSON 编辑'));
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });
});
```

```typescript
// __tests__/studios/tool/toolValidators.test.ts
import { toolValidators } from '../../../components/studios/tool/utils/validators';

describe('toolValidators', () => {
  it('验证运行时名称', () => {
    expect(toolValidators.validateRuntimeToolName('readFile')).toBeNull();
    expect(toolValidators.validateRuntimeToolName('queryDatabase')).toBeNull();
    expect(toolValidators.validateRuntimeToolName('ReadFile')).not.toBeNull();
    expect(toolValidators.validateRuntimeToolName('')).not.toBeNull();
  });

  it('验证 JSON Schema', () => {
    expect(toolValidators.validateJsonSchema({ type: 'object', properties: {} })).toBeNull();
    expect(toolValidators.validateJsonSchema({ type: 'object' })).not.toBeNull();
    expect(toolValidators.validateJsonSchema(null)).not.toBeNull();
  });

  it('验证测试夹具', () => {
    const validFixture = { name: 'test', fixedInput: {}, expectedOutput: {} };
    expect(toolValidators.validateTestFixture(validFixture)).toEqual([]);

    const invalidFixture = { name: '', fixedInput: null, expectedOutput: null };
    expect(toolValidators.validateTestFixture(invalidFixture).length).toBe(3);
  });
});
```

```typescript
// __tests__/studios/tool/schemaConverter.test.ts
import { schemaConverter } from '../../../components/studios/tool/utils/schemaConverter';

describe('schemaConverter', () => {
  it('JSON Schema 转可视化字段', () => {
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string', description: '名称' },
        age: { type: 'integer' }
      },
      required: ['name']
    };
    const fields = schemaConverter.jsonToVisualFields(schema);
    expect(fields).toHaveLength(2);
    expect(fields[0].name).toBe('name');
    expect(fields[0].required).toBe(true);
    expect(fields[1].name).toBe('age');
    expect(fields[1].required).toBe(false);
  });

  it('可视化字段转 JSON Schema', () => {
    const fields = [
      { name: 'name', type: 'string', required: true, description: '名称' },
      { name: 'age', type: 'integer', required: false }
    ];
    const schema = schemaConverter.visualFieldsToJson(fields);
    expect(schema.type).toBe('object');
    expect(schema.properties.name.type).toBe('string');
    expect(schema.required).toContain('name');
    expect(schema.required).not.toContain('age');
  });

  it('验证 Schema 语法', () => {
    const valid = schemaConverter.validateSchemaSyntax({ type: 'object', properties: { name: { type: 'string' } } });
    expect(valid.valid).toBe(true);

    const invalid = schemaConverter.validateSchemaSyntax({ type: 'object' });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThan(0);
  });
});
```

---

## 8. 设计总结

### 8.1 组件清单

| 组件名 | 类型 | 职责 |
|--------|------|------|
| ToolStudio | 页面 | 主容器，协调各 Tab |
| RuntimeContractTab | Tab | 运行契约管理 |
| BasicInfoForm | 表单 | 工具基本信息编辑 |
| RuntimeConfigSection | 配置区 | 风险级别、超时、并发配置 |
| SideEffectDeclaration | 声明区 | 副作用复选框 |
| DependencyList | 列表 | 依赖管理 |
| IOSchemaTab | Tab | 输入输出 Schema 管理 |
| SchemaEditorPanel | 编辑器 | 可视化/JSON 双模式编辑 |
| SchemaValidationPanel | 面板 | Schema 验证结果展示 |
| AISchemaGenerator | 生成器 | AI 辅助生成 Schema |
| ConnectorBindingTab | Tab | 连接器绑定管理 |
| FixtureTestTab | Tab | 固定测试管理 |
| FixedInputEditor | 编辑器 | 固定输入 JSON 编辑 |
| ExpectedOutputEditor | 编辑器 | 期望输出 JSON 编辑 |
| ExpectedBehaviorCheckboxes | 复选框 | 期望行为选择 |
| TestResultPanel | 面板 | 测试结果展示 |
| ValidationTab | Tab | 校验配置和结果 |

### 8.2 状态管理

- **Zustand Store**：`useToolStore` 管理工具资产、草稿、依赖、绑定、夹具、测试运行
- **本地状态**：对话框可见性、表单值、编辑模式、测试结果
- **不可变更新**：使用 immer middleware 确保状态更新可追踪

### 8.3 API 集成

- 复用通用资产 API（`/assets`）
- 依赖管理：`/studio/tool/{draftId}/dependencies`
- 连接器绑定：`/studio/tool/{draftId}/connector-bindings`
- 测试夹具：`/studio/tool/{draftId}/test-fixtures`
- 测试运行：`/studio/tool/{draftId}/tests`
- Schema 验证：`/studio/tool/{draftId}/validate-schema`
- AI 生成：`/api/v1/ai/tool-schema-generate`

### 8.4 关键交互流程

1. **创建工具**：填写名称/运行时名/描述 → 创建工具资产
2. **配置运行时**：设置风险级别 → 配置超时/重试/并发 → 声明副作用
3. **管理依赖**：添加 Connector/Schema/Ontology 依赖 → 指定版本
4. **编辑 Schema**：选择可视化/JSON 模式 → 定义输入输出结构 → 验证语法
5. **AI 生成 Schema**：输入工具描述 → 可选提供示例 → AI 生成草稿 → 手动调整
6. **绑定连接器**：选择 Connector → 配置调用参数 → 测试连接
7. **创建测试夹具**：定义固定输入/期望输出 → 选择期望行为 → 保存夹具
8. **运行固定测试**：选择夹具 → 执行测试（不调用真实外部系统）→ 查看结果
9. **运行校验**：选择检查项 → 执行校验 → 查看错误和警告
10. **冻结版本**：输入版本号 → 冻结草稿 → 创建版本快照

### 8.5 依赖关系

- **依赖 Connector Studio**：工具通过连接器绑定访问外部系统
- **依赖 Schema Studio**：工具的输入输出可引用 Schema 资产
- **被 Skill Studio 依赖**：Skill 通过运行时名称调用工具

### 8.6 开发优先级

1. **P0**：RuntimeContractTab（运行契约 + 依赖管理）
2. **P0**：IOSchemaTab（输入输出 Schema 编辑 + AI 生成）
3. **P0**：ConnectorBindingTab（连接器绑定 + 测试连接）
4. **P1**：FixtureTestTab（固定测试 + 测试结果）
5. **P1**：ValidationTab（校验功能）
6. **P2**：Schema 可视化编辑器增强（嵌套对象、数组类型）
7. **P2**：测试历史图表化展示
