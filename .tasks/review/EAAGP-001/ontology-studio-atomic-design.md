# Ontology Studio 原子级设计文档

- 状态：**READY FOR DEVELOPMENT**
- 依赖：[frontend-dev-spec.md](frontend-dev-spec.md)、[backend-dev-spec.md](backend-dev-spec.md)、[schema-studio-atomic-design.md](schema-studio-atomic-design.md)
- 预计开发时间：4-5 天

---

## 1. 组件树结构

```
OntologyStudio (主组件)
├── PageHeading (页面标题)
├── Metrics (指标卡片)
├── AssetBrowser (资产浏览器)
│   ├── AssetList (资产列表)
│   ├── DraftList (草稿列表)
│   └── CreateButtons (创建按钮组)
└── StudioEditor (编辑器区域)
    ├── Tabs (Tab 切换)
    │   ├── ObjectTypeTab (对象类型)
    │   │   ├── ObjectTypeList (对象类型列表)
    │   │   │   └── ObjectTypeListItem (对象类型项)
    │   │   ├── ObjectTypeDetail (对象详情面板)
    │   │   │   ├── ObjectTypeHeader (基本信息)
    │   │   │   ├── PropertyTable (属性表格)
    │   │   │   │   ├── PropertyRow (属性行)
    │   │   │   │   └── PropertyEditorModal (属性编辑对话框)
    │   │   │   ├── RelationTable (关系表格)
    │   │   │   │   ├── RelationRow (关系行)
    │   │   │   │   └── RelationEditorModal (关系编辑对话框)
    │   │   │   └── ObjectTypeActions (对象操作按钮组)
    │   │   ├── CreateObjectTypeModal (新建对象类型对话框)
    │   │   └── RelationGraph (可视化关系图)
    │   │       ├── GraphNode (图节点)
    │   │       ├── GraphEdge (图边)
    │   │       └── GraphControls (图控制工具栏)
    │   │
    │   ├── TermMappingTab (术语映射)
    │   │   ├── MappingSourceSelector (映射来源选择)
    │   │   │   ├── SchemaSelector (Schema 选择器)
    │   │   │   └── SchemaVersionSelector (版本选择器)
    │   │   ├── MappingImportActions (导入操作)
    │   │   │   ├── ImportFieldsButton (从 Schema 导入)
    │   │   │   └── AIMatchButton (AI 自动匹配)
    │   │   ├── MappingTable (映射列表)
    │   │   │   ├── MappingRow (映射行)
    │   │   │   ├── MappingStatusTag (状态标签)
    │   │   │   └── MappingActions (行操作)
    │   │   ├── ManualMappingModal (手动映射对话框)
    │   │   ├── AIMatchPanel (AI 匹配建议面板)
    │   │   │   ├── MatchSuggestionCard (匹配建议卡片)
    │   │   │   └── MatchReviewActions (评审操作)
    │   │   └── MappingStatistics (映射统计)
    │   │
    │   ├── ValidationTab (校验)
    │   │   ├── ValidationConfigForm (校验配置)
    │   │   ├── ValidationResultPanel (校验结果)
    │   │   │   ├── ErrorList (错误列表)
    │   │   │   ├── WarningList (警告列表)
    │   │   │   └── SuggestionList (建议列表)
    │   │   └── ValidationHistoryTable (校验历史)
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

### 2.1 OntologyStudio 主组件

```typescript
// components/studios/ontology/OntologyStudio.tsx
import { FC, useState, useEffect } from 'react';
import { Tabs, message, Modal, Input } from 'antd';
import { useOntologyStore } from './store/ontologyStore';
import { PageHeading } from '../shared/PageHeading';
import { Metrics } from '../shared/Metrics';
import { AssetBrowser } from '../shared/AssetBrowser';
import { ObjectTypeTab } from './tabs/ObjectTypeTab';
import { TermMappingTab } from './tabs/TermMappingTab';
import { ValidationTab } from './tabs/ValidationTab';
import { VersionHistoryTab } from './tabs/VersionHistoryTab';
import { StudioActions } from '../shared/StudioActions';

export const OntologyStudio: FC = () => {
  const store = useOntologyStore();
  const [activeTab, setActiveTab] = useState('objectTypes');
  const [freezeModalVisible, setFreezeModalVisible] = useState(false);
  const [freezeVersion, setFreezeVersion] = useState('1.0.0');

  useEffect(() => {
    store.loadOntologies();
  }, []);

  const handleCreateOntology = async () => {
    try {
      await store.createOntology();
      message.success('本体已创建');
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

  const mappingCount = store.activeDraft?.mappings?.length || 0;
  const confirmedMappingCount = store.activeDraft?.mappings?.filter(
    m => m.reviewStatus === 'confirmed'
  ).length || 0;

  const metrics = [
    { label: '本体数量', value: String(store.ontologies.length) },
    {
      label: '当前 Draft',
      value: store.activeDraft ? `rev.${store.activeDraft.revision}` : '—',
      note: store.activeDraft?.id
    },
    {
      label: '对象类型',
      value: String(store.activeDraft?.objectTypes?.length || 0)
    },
    {
      label: '术语映射',
      value: `${confirmedMappingCount}/${mappingCount}`,
      note: mappingCount > 0 ? `${Math.round(confirmedMappingCount / mappingCount * 100)}% 已确认` : '无映射'
    }
  ];

  return (
    <div className="ontology-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="ONTOLOGY / DOMAIN MODEL"
        title="Ontology Studio"
        description="管理领域本体模型、对象类型、关系定义和术语映射"
        action="新建本体"
        onAction={handleCreateOntology}
      />

      <Metrics items={metrics} />

      <div className="studio-layout">
        <AssetBrowser
          kind="Ontology"
          assets={store.ontologies}
          activeAsset={store.activeOntology}
          drafts={store.drafts}
          activeDraft={store.activeDraft}
          onAsset={store.selectOntology}
          onDraft={store.selectDraft}
          onCreateAsset={handleCreateOntology}
          onCreateDraft={store.createDraft}
          busy={store.busy}
        />

        <div className="studio-editor">
          <Tabs activeKey={activeTab} onChange={setActiveTab}>
            <Tabs.TabPane tab="对象类型" key="objectTypes">
              <ObjectTypeTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="术语映射" key="termMapping">
              <TermMappingTab />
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

### 2.2 ObjectTypeTab 组件

```typescript
// components/studios/ontology/tabs/ObjectTypeTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Split, message } from 'antd';
import { PlusOutlined, ApartmentOutlined } from '@ant-design/icons';
import { useOntologyStore } from '../store/ontologyStore';
import { ObjectTypeList } from '../components/ObjectTypeList';
import { ObjectTypeDetail } from '../components/ObjectTypeDetail';
import { CreateObjectTypeModal } from '../components/CreateObjectTypeModal';
import { RelationGraph } from '../components/RelationGraph';

export const ObjectTypeTab: FC = () => {
  const store = useOntologyStore();
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [showGraph, setShowGraph] = useState(false);
  const [selectedObjectTypeId, setSelectedObjectTypeId] = useState<string | null>(null);

  const objectTypes = store.activeDraft?.objectTypes || [];
  const selectedObjectType = objectTypes.find(ot => ot.id === selectedObjectTypeId) || null;

  const handleCreate = async (values: { name: string; uri: string; description: string; parentTypeId?: string }) => {
    try {
      const objectTypeId = await store.createObjectType(values);
      setSelectedObjectTypeId(objectTypeId);
      setCreateModalVisible(false);
      message.success(`对象类型 ${values.name} 已创建`);
    } catch (error) {
      message.error(`创建失败：${error.message}`);
    }
  };

  const handleDelete = async (objectTypeId: string) => {
    try {
      await store.deleteObjectType(objectTypeId);
      if (selectedObjectTypeId === objectTypeId) {
        setSelectedObjectTypeId(null);
      }
      message.success('对象类型已删除');
    } catch (error) {
      message.error(`删除失败：${error.message}`);
    }
  };

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个本体</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="object-type-tab">
      <div className="tab-toolbar">
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => setCreateModalVisible(true)}
          disabled={store.busy}
        >
          新建对象类型
        </Button>
        <Button
          icon={<ApartmentOutlined />}
          onClick={() => setShowGraph(!showGraph)}
        >
          {showGraph ? '隐藏关系图' : '显示关系图'}
        </Button>
      </div>

      <div className="tab-content">
        <Split className="object-type-split">
          <Split.Panel defaultSize="30%" min="200px">
            <ObjectTypeList
              objectTypes={objectTypes}
              selectedId={selectedObjectTypeId}
              onSelect={setSelectedObjectTypeId}
              onDelete={handleDelete}
              busy={store.busy}
            />
          </Split.Panel>

          <Split.Panel>
            {selectedObjectType ? (
              <ObjectTypeDetail
                objectType={selectedObjectType}
                allObjectTypes={objectTypes}
                onUpdate={store.updateObjectType}
                busy={store.busy}
              />
            ) : (
              <Card>
                <div className="empty-state">
                  <p>选择一个对象类型查看详情</p>
                </div>
              </Card>
            )}
          </Split.Panel>
        </Split>

        {showGraph && (
          <Card title="关系图" className="relation-graph-card">
            <RelationGraph
              objectTypes={objectTypes}
              onNodeClick={setSelectedObjectTypeId}
              selectedNodeId={selectedObjectTypeId}
            />
          </Card>
        )}
      </div>

      <CreateObjectTypeModal
        visible={createModalVisible}
        existingNames={objectTypes.map(ot => ot.name)}
        baseUri={store.activeOntology?.baseUri || 'domain:'}
        onSubmit={handleCreate}
        onCancel={() => setCreateModalVisible(false)}
      />
    </div>
  );
};
```

### 2.3 ObjectTypeList 组件

```typescript
// components/studios/ontology/components/ObjectTypeList.tsx
import { FC } from 'react';
import { List, Button, Popconfirm, Tag } from 'antd';
import { DeleteOutlined, EditOutlined } from '@ant-design/icons';
import type { ObjectType } from '../types/ontology';

interface ObjectTypeListProps {
  objectTypes: ObjectType[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  busy?: boolean;
}

export const ObjectTypeList: FC<ObjectTypeListProps> = ({
  objectTypes,
  selectedId,
  onSelect,
  onDelete,
  busy = false
}) => {
  return (
    <List
      className="object-type-list"
      dataSource={objectTypes}
      renderItem={(item) => (
        <List.Item
          className={`object-type-list-item ${selectedId === item.id ? 'selected' : ''}`}
          onClick={() => onSelect(item.id)}
          actions={[
            <Popconfirm
              key="delete"
              title={`确定删除对象类型 ${item.name}？`}
              onConfirm={(e) => {
                e?.stopPropagation();
                onDelete(item.id);
              }}
              onCancel={(e) => e?.stopPropagation()}
              disabled={busy}
            >
              <Button
                type="text"
                icon={<DeleteOutlined />}
                size="small"
                danger
                onClick={(e) => e.stopPropagation()}
                disabled={busy}
              />
            </Popconfirm>
          ]}
        >
          <List.Item.Meta
            title={
              <span>
                {item.name}
                {item.parentTypeId && (
                  <Tag color="blue" style={{ marginLeft: 8 }}>
                    继承
                  </Tag>
                )}
              </span>
            }
            description={item.uri}
          />
        </List.Item>
      )}
      locale={{ emptyText: '暂无对象类型' }}
    />
  );
};
```

### 2.4 ObjectTypeDetail 组件

```typescript
// components/studios/ontology/components/ObjectTypeDetail.tsx
import { FC, useState } from 'react';
import { Card, Form, Input, Button, Table, Modal, Select, InputNumber, Switch, message, Descriptions } from 'antd';
import { PlusOutlined, SaveOutlined } from '@ant-design/icons';
import { PropertyEditorModal } from './PropertyEditorModal';
import { RelationEditorModal } from './RelationEditorModal';
import type { ObjectType, Property, Relation } from '../types/ontology';

interface ObjectTypeDetailProps {
  objectType: ObjectType;
  allObjectTypes: ObjectType[];
  onUpdate: (objectTypeId: string, updates: Partial<ObjectType>) => Promise<void>;
  busy?: boolean;
}

export const ObjectTypeDetail: FC<ObjectTypeDetailProps> = ({
  objectType,
  allObjectTypes,
  onUpdate,
  busy = false
}) => {
  const [editingName, setEditingName] = useState(objectType.name);
  const [editingDescription, setEditingDescription] = useState(objectType.description);
  const [propertyModalVisible, setPropertyModalVisible] = useState(false);
  const [relationModalVisible, setRelationModalVisible] = useState(false);
  const [editingProperty, setEditingProperty] = useState<Property | null>(null);
  const [editingRelation, setEditingRelation] = useState<Relation | null>(null);

  const handleSaveHeader = async () => {
    try {
      await onUpdate(objectType.id, {
        name: editingName,
        description: editingDescription
      });
      message.success('已保存');
    } catch (error) {
      message.error(`保存失败：${error.message}`);
    }
  };

  const handleAddProperty = (property: Property) => {
    const updated = [...(objectType.properties || []), property];
    onUpdate(objectType.id, { properties: updated });
    setPropertyModalVisible(false);
  };

  const handleEditProperty = (index: number, property: Property) => {
    const updated = [...(objectType.properties || [])];
    updated[index] = property;
    onUpdate(objectType.id, { properties: updated });
    setPropertyModalVisible(false);
    setEditingProperty(null);
  };

  const handleDeleteProperty = (index: number) => {
    const updated = (objectType.properties || []).filter((_, i) => i !== index);
    onUpdate(objectType.id, { properties: updated });
  };

  const handleAddRelation = (relation: Relation) => {
    const updated = [...(objectType.relations || []), relation];
    onUpdate(objectType.id, { relations: updated });
    setRelationModalVisible(false);
  };

  const handleDeleteRelation = (index: number) => {
    const updated = (objectType.relations || []).filter((_, i) => i !== index);
    onUpdate(objectType.id, { relations: updated });
  };

  const propertyColumns = [
    { title: '属性名', dataIndex: 'name', key: 'name', width: 150 },
    {
      title: '类型',
      dataIndex: 'dataType',
      key: 'dataType',
      width: 100,
      render: (type: string) => <code>{type}</code>
    },
    {
      title: '必填',
      dataIndex: 'isRequired',
      key: 'isRequired',
      width: 60,
      render: (v: boolean) => v ? '是' : '否'
    },
    {
      title: '约束',
      key: 'constraints',
      width: 200,
      render: (_: any, record: Property) => {
        if (!record.constraints) return '-';
        const parts: string[] = [];
        if (record.constraints.maxLength) parts.push(`maxLen=${record.constraints.maxLength}`);
        if (record.constraints.minimum !== undefined) parts.push(`min=${record.constraints.minimum}`);
        if (record.constraints.maximum !== undefined) parts.push(`max=${record.constraints.maximum}`);
        if (record.constraints.pattern) parts.push(`pattern=${record.constraints.pattern}`);
        if (record.constraints.enum) parts.push(`enum=[${record.constraints.enum.join(',')}]`);
        return parts.join(', ') || '-';
      }
    },
    { title: '描述', dataIndex: 'description', key: 'description', ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      render: (_: any, __: any, index: number) => (
        <span>
          <Button
            type="link"
            size="small"
            onClick={() => {
              setEditingProperty(objectType.properties![index]);
              setPropertyModalVisible(true);
            }}
            disabled={busy}
          >
            编辑
          </Button>
          <Button
            type="link"
            size="small"
            danger
            onClick={() => handleDeleteProperty(index)}
            disabled={busy}
          >
            删除
          </Button>
        </span>
      )
    }
  ];

  const otherObjectTypes = allObjectTypes.filter(ot => ot.id !== objectType.id);

  const relationColumns = [
    { title: '关系名', dataIndex: 'name', key: 'name', width: 150 },
    {
      title: '目标对象',
      dataIndex: 'targetObjectTypeId',
      key: 'targetObjectTypeId',
      width: 150,
      render: (id: string) => otherObjectTypes.find(ot => ot.id === id)?.name || id
    },
    {
      title: '基数',
      dataIndex: 'cardinality',
      key: 'cardinality',
      width: 80,
      render: (c: string) => <Tag>{c}</Tag>
    },
    {
      title: '必填',
      dataIndex: 'isRequired',
      key: 'isRequired',
      width: 60,
      render: (v: boolean) => v ? '是' : '否'
    },
    { title: '描述', dataIndex: 'description', key: 'description', ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      width: 80,
      render: (_: any, __: any, index: number) => (
        <Button
          type="link"
          size="small"
          danger
          onClick={() => handleDeleteRelation(index)}
          disabled={busy}
        >
          删除
        </Button>
      )
    }
  ];

  return (
    <Card className="object-type-detail">
      <Descriptions title="基本信息" bordered column={2} size="small">
        <Descriptions.Item label="名称">
          <Input
            value={editingName}
            onChange={(e) => setEditingName(e.target.value)}
            disabled={busy}
          />
        </Descriptions.Item>
        <Descriptions.Item label="URI">
          <code>{objectType.uri}</code>
        </Descriptions.Item>
        <Descriptions.Item label="描述" span={2}>
          <Input.TextArea
            value={editingDescription}
            onChange={(e) => setEditingDescription(e.target.value)}
            rows={2}
            disabled={busy}
          />
        </Descriptions.Item>
        {objectType.parentTypeId && (
          <Descriptions.Item label="父对象">
            {allObjectTypes.find(ot => ot.id === objectType.parentTypeId)?.name || objectType.parentTypeId}
          </Descriptions.Item>
        )}
      </Descriptions>

      <Button
        type="primary"
        icon={<SaveOutlined />}
        onClick={handleSaveHeader}
        disabled={busy}
        style={{ marginTop: 16 }}
      >
        保存基本信息
      </Button>

      <Card
        title="属性"
        size="small"
        style={{ marginTop: 24 }}
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            size="small"
            onClick={() => {
              setEditingProperty(null);
              setPropertyModalVisible(true);
            }}
            disabled={busy}
          >
            添加属性
          </Button>
        }
      >
        <Table
          dataSource={objectType.properties || []}
          columns={propertyColumns}
          rowKey="name"
          size="small"
          pagination={false}
          loading={busy}
        />
      </Card>

      <Card
        title="关系"
        size="small"
        style={{ marginTop: 24 }}
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            size="small"
            onClick={() => {
              setEditingRelation(null);
              setRelationModalVisible(true);
            }}
            disabled={busy}
          >
            添加关系
          </Button>
        }
      >
        <Table
          dataSource={objectType.relations || []}
          columns={relationColumns}
          rowKey="name"
          size="small"
          pagination={false}
          loading={busy}
        />
      </Card>

      <PropertyEditorModal
        visible={propertyModalVisible}
        property={editingProperty}
        onSubmit={editingProperty
          ? (prop) => handleEditProperty(objectType.properties!.indexOf(editingProperty), prop)
          : handleAddProperty
        }
        onCancel={() => {
          setPropertyModalVisible(false);
          setEditingProperty(null);
        }}
      />

      <RelationEditorModal
        visible={relationModalVisible}
        relation={editingRelation}
        targetObjectTypes={otherObjectTypes}
        onSubmit={handleAddRelation}
        onCancel={() => {
          setRelationModalVisible(false);
          setEditingRelation(null);
        }}
      />
    </Card>
  );
};
```

### 2.5 CreateObjectTypeModal 组件

```typescript
// components/studios/ontology/components/CreateObjectTypeModal.tsx
import { FC, useEffect } from 'react';
import { Modal, Form, Input, Select } from 'antd';
import type { ObjectType } from '../types/ontology';

interface CreateObjectTypeModalProps {
  visible: boolean;
  existingNames: string[];
  baseUri: string;
  onSubmit: (values: { name: string; uri: string; description: string; parentTypeId?: string }) => void;
  onCancel: () => void;
  parentObjectTypes?: ObjectType[];
}

export const CreateObjectTypeModal: FC<CreateObjectTypeModalProps> = ({
  visible,
  existingNames,
  baseUri,
  onSubmit,
  onCancel,
  parentObjectTypes = []
}) => {
  const [form] = Form.useForm();

  useEffect(() => {
    if (visible) {
      form.resetFields();
    }
  }, [visible, form]);

  const handleOk = async () => {
    try {
      const values = await form.validateFields();
      const name = values.name.trim();

      if (existingNames.includes(name)) {
        form.setFields([{ name: 'name', errors: ['名称已存在'] }]);
        return;
      }

      const uri = values.uri || `${baseUri}${name}`;

      onSubmit({
        name,
        uri,
        description: values.description || '',
        parentTypeId: values.parentTypeId
      });
    } catch {
      // validation failed
    }
  };

  const nameValue = Form.useWatch('name', form);

  return (
    <Modal
      title="新建对象类型"
      open={visible}
      onOk={handleOk}
      onCancel={onCancel}
      destroyOnClose
    >
      <Form form={form} layout="vertical">
        <Form.Item
          label="名称"
          name="name"
          rules={[
            { required: true, message: '请输入名称' },
            { pattern: /^[A-Z][a-zA-Z0-9]*$/, message: '名称必须以大写字母开头，仅含字母和数字' }
          ]}
        >
          <Input placeholder="如 BusinessObject" />
        </Form.Item>

        <Form.Item
          label="URI"
          name="uri"
          initialValue={nameValue ? `${baseUri}${nameValue}` : ''}
        >
          <Input placeholder={`${baseUri}BusinessObject`} addonBefore="" />
        </Form.Item>

        <Form.Item label="描述" name="description">
          <Input.TextArea rows={3} placeholder="对象类型的描述" />
        </Form.Item>

        {parentObjectTypes.length > 0 && (
          <Form.Item label="父对象类型" name="parentTypeId">
            <Select placeholder="选择父对象（可选）" allowClear>
              {parentObjectTypes.map(ot => (
                <Select.Option key={ot.id} value={ot.id}>
                  {ot.name} ({ot.uri})
                </Select.Option>
              ))}
            </Select>
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
};
```

### 2.6 PropertyEditorModal 组件

```typescript
// components/studios/ontology/components/PropertyEditorModal.tsx
import { FC, useEffect } from 'react';
import { Modal, Form, Input, Select, InputNumber, Switch, Card } from 'antd';
import type { Property } from '../types/ontology';

interface PropertyEditorModalProps {
  visible: boolean;
  property: Property | null;
  onSubmit: (property: Property) => void;
  onCancel: () => void;
}

const DATA_TYPES = ['string', 'integer', 'number', 'boolean', 'datetime', 'object', 'array'];

export const PropertyEditorModal: FC<PropertyEditorModalProps> = ({
  visible,
  property,
  onSubmit,
  onCancel
}) => {
  const [form] = Form.useForm();
  const isEdit = property !== null;
  const dataType = Form.useWatch('dataType', form);

  useEffect(() => {
    if (visible) {
      if (property) {
        form.setFieldsValue({
          name: property.name,
          dataType: property.dataType,
          isRequired: property.isRequired,
          description: property.description,
          ...property.constraints
        });
      } else {
        form.resetFields();
        form.setFieldsValue({ dataType: 'string', isRequired: false });
      }
    }
  }, [visible, property, form]);

  const handleOk = async () => {
    try {
      const values = await form.validateFields();
      const constraints: Property['constraints'] = {};

      if (values.dataType === 'string') {
        if (values.maxLength !== undefined) constraints.maxLength = values.maxLength;
        if (values.minLength !== undefined) constraints.minLength = values.minLength;
        if (values.pattern) constraints.pattern = values.pattern;
      }
      if (values.dataType === 'integer' || values.dataType === 'number') {
        if (values.minimum !== undefined) constraints.minimum = values.minimum;
        if (values.maximum !== undefined) constraints.maximum = values.maximum;
      }
      if (values.enumValues) {
        constraints.enum = values.enumValues.split(',').map((s: string) => s.trim());
      }

      const newProperty: Property = {
        name: values.name,
        dataType: values.dataType,
        isRequired: values.isRequired || false,
        description: values.description || undefined,
        constraints: Object.keys(constraints).length > 0 ? constraints : undefined
      };

      onSubmit(newProperty);
    } catch {
      // validation failed
    }
  };

  return (
    <Modal
      title={isEdit ? '编辑属性' : '添加属性'}
      open={visible}
      onOk={handleOk}
      onCancel={onCancel}
      destroyOnClose
    >
      <Form form={form} layout="vertical">
        <Form.Item
          label="属性名"
          name="name"
          rules={[
            { required: true, message: '请输入属性名' },
            { pattern: /^[a-z][a-zA-Z0-9]*$/, message: '属性名必须以小写字母开头' }
          ]}
        >
          <Input placeholder="如 firstName" disabled={isEdit} />
        </Form.Item>

        <Form.Item
          label="数据类型"
          name="dataType"
          rules={[{ required: true }]}
        >
          <Select disabled={isEdit}>
            {DATA_TYPES.map(t => (
              <Select.Option key={t} value={t}>{t}</Select.Option>
            ))}
          </Select>
        </Form.Item>

        <Form.Item label="是否必填" name="isRequired" valuePropName="checked">
          <Switch />
        </Form.Item>

        <Form.Item label="描述" name="description">
          <Input.TextArea rows={2} placeholder="属性描述" />
        </Form.Item>

        {dataType === 'string' && (
          <Card title="字符串约束" size="small">
            <Form.Item label="最大长度" name="maxLength">
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="最小长度" name="minLength">
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="正则表达式" name="pattern">
              <Input placeholder="如 ^[a-z]+$" />
            </Form.Item>
          </Card>
        )}

        {(dataType === 'integer' || dataType === 'number') && (
          <Card title="数值约束" size="small">
            <Form.Item label="最小值" name="minimum">
              <InputNumber style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="最大值" name="maximum">
              <InputNumber style={{ width: '100%' }} />
            </Form.Item>
          </Card>
        )}

        <Form.Item label="枚举值（逗号分隔）" name="enumValues">
          <Input placeholder="如 value1, value2, value3" />
        </Form.Item>
      </Form>
    </Modal>
  );
};
```

### 2.7 RelationEditorModal 组件

```typescript
// components/studios/ontology/components/RelationEditorModal.tsx
import { FC, useEffect } from 'react';
import { Modal, Form, Input, Select, Switch } from 'antd';
import type { ObjectType, Relation } from '../types/ontology';

interface RelationEditorModalProps {
  visible: boolean;
  relation: Relation | null;
  targetObjectTypes: ObjectType[];
  onSubmit: (relation: Relation) => void;
  onCancel: () => void;
}

const CARDINALITY_OPTIONS = ['1:1', '1:N', 'N:1', 'N:M'];

export const RelationEditorModal: FC<RelationEditorModalProps> = ({
  visible,
  relation,
  targetObjectTypes,
  onSubmit,
  onCancel
}) => {
  const [form] = Form.useForm();

  useEffect(() => {
    if (visible) {
      if (relation) {
        form.setFieldsValue(relation);
      } else {
        form.resetFields();
        form.setFieldsValue({ cardinality: '1:N', isRequired: false });
      }
    }
  }, [visible, relation, form]);

  const handleOk = async () => {
    try {
      const values = await form.validateFields();
      const newRelation: Relation = {
        name: values.name,
        targetObjectTypeId: values.targetObjectTypeId,
        cardinality: values.cardinality,
        isRequired: values.isRequired || false,
        description: values.description || undefined
      };
      onSubmit(newRelation);
    } catch {
      // validation failed
    }
  };

  return (
    <Modal
      title="添加关系"
      open={visible}
      onOk={handleOk}
      onCancel={onCancel}
      destroyOnClose
    >
      <Form form={form} layout="vertical">
        <Form.Item
          label="关系名"
          name="name"
          rules={[
            { required: true, message: '请输入关系名' },
            { pattern: /^[a-z][a-zA-Z0-9]*$/, message: '关系名必须以小写字母开头' }
          ]}
        >
          <Input placeholder="如 hasOrder" />
        </Form.Item>

        <Form.Item
          label="目标对象类型"
          name="targetObjectTypeId"
          rules={[{ required: true, message: '请选择目标对象类型' }]}
        >
          <Select placeholder="选择目标对象">
            {targetObjectTypes.map(ot => (
              <Select.Option key={ot.id} value={ot.id}>
                {ot.name}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>

        <Form.Item
          label="基数"
          name="cardinality"
          rules={[{ required: true }]}
        >
          <Select>
            {CARDINALITY_OPTIONS.map(c => (
              <Select.Option key={c} value={c}>{c}</Select.Option>
            ))}
          </Select>
        </Form.Item>

        <Form.Item label="是否必填" name="isRequired" valuePropName="checked">
          <Switch />
        </Form.Item>

        <Form.Item label="描述" name="description">
          <Input.TextArea rows={2} placeholder="关系描述" />
        </Form.Item>
      </Form>
    </Modal>
  );
};
```

### 2.8 RelationGraph 组件

```typescript
// components/studios/ontology/components/RelationGraph.tsx
import { FC, useRef, useEffect, useState, useCallback } from 'react';
import * as d3 from 'd3';
import type { ObjectType } from '../types/ontology';

interface RelationGraphProps {
  objectTypes: ObjectType[];
  onNodeClick?: (objectTypeId: string) => void;
  selectedNodeId?: string | null;
}

interface GraphNode extends d3.SimulationNodeDatum {
  id: string;
  name: string;
  uri: string;
}

interface GraphLink extends d3.SimulationLinkDatum<GraphNode> {
  name: string;
  cardinality: string;
}

export const RelationGraph: FC<RelationGraphProps> = ({
  objectTypes,
  onNodeClick,
  selectedNodeId
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 400 });

  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setDimensions({
          width: entry.contentRect.width,
          height: Math.max(400, entry.contentRect.height)
        });
      }
    });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const buildGraph = useCallback(() => {
    if (!svgRef.current || objectTypes.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const nodes: GraphNode[] = objectTypes.map(ot => ({
      id: ot.id,
      name: ot.name,
      uri: ot.uri
    }));

    const links: GraphLink[] = [];
    objectTypes.forEach(ot => {
      (ot.relations || []).forEach(rel => {
        if (nodes.find(n => n.id === rel.targetObjectTypeId)) {
          links.push({
            source: ot.id,
            target: rel.targetObjectTypeId,
            name: rel.name,
            cardinality: rel.cardinality
          });
        }
      });
    });

    const simulation = d3.forceSimulation<GraphNode>(nodes)
      .force('link', d3.forceLink<GraphNode, GraphLink>(links).id(d => d.id).distance(150))
      .force('charge', d3.forceManyBody().strength(-300))
      .force('center', d3.forceCenter(dimensions.width / 2, dimensions.height / 2));

    const g = svg.append('g');

    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 3])
      .on('zoom', (event) => g.attr('transform', event.transform));
    svg.call(zoom);

    svg.append('defs').append('marker')
      .attr('id', 'arrowhead')
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 30)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-5L10,0L0,5')
      .attr('fill', '#999');

    const link = g.append('g')
      .selectAll('line')
      .data(links)
      .join('line')
      .attr('stroke', '#999')
      .attr('stroke-width', 1.5)
      .attr('marker-end', 'url(#arrowhead)');

    const linkLabel = g.append('g')
      .selectAll('text')
      .data(links)
      .join('text')
      .attr('font-size', 10)
      .attr('fill', '#666')
      .attr('text-anchor', 'middle')
      .text(d => `${d.name} [${d.cardinality}]`);

    const node = g.append('g')
      .selectAll('g')
      .data(nodes)
      .join('g')
      .attr('cursor', 'pointer')
      .on('click', (_, d) => onNodeClick?.(d.id))
      .call(d3.drag<SVGGElement, GraphNode>()
        .on('start', (event, d) => {
          if (!event.active) simulation.alphaTarget(0.3).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on('drag', (event, d) => {
          d.fx = event.x;
          d.fy = event.y;
        })
        .on('end', (event, d) => {
          if (!event.active) simulation.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        })
      );

    node.append('circle')
      .attr('r', 24)
      .attr('fill', d => d.id === selectedNodeId ? '#1890ff' : '#e6f7ff')
      .attr('stroke', d => d.id === selectedNodeId ? '#1890ff' : '#91d5ff')
      .attr('stroke-width', 2);

    node.append('text')
      .attr('dy', 4)
      .attr('text-anchor', 'middle')
      .attr('font-size', 10)
      .attr('font-weight', 'bold')
      .attr('fill', d => d.id === selectedNodeId ? '#fff' : '#333')
      .text(d => d.name.length > 8 ? d.name.slice(0, 7) + '…' : d.name);

    node.append('title').text(d => `${d.name}\n${d.uri}`);

    simulation.on('tick', () => {
      link
        .attr('x1', (d: any) => d.source.x)
        .attr('y1', (d: any) => d.source.y)
        .attr('x2', (d: any) => d.target.x)
        .attr('y2', (d: any) => d.target.y);

      linkLabel
        .attr('x', (d: any) => (d.source.x + d.target.x) / 2)
        .attr('y', (d: any) => (d.source.y + d.target.y) / 2);

      node.attr('transform', d => `translate(${d.x},${d.y})`);
    });

    return () => { simulation.stop(); };
  }, [objectTypes, selectedNodeId, dimensions, onNodeClick]);

  useEffect(() => {
    buildGraph();
  }, [buildGraph]);

  return (
    <div ref={containerRef} style={{ width: '100%', height: 400, border: '1px solid #f0f0f0', borderRadius: 4 }}>
      <svg ref={svgRef} width={dimensions.width} height={dimensions.height} />
    </div>
  );
};
```

### 2.9 TermMappingTab 组件

```typescript
// components/studios/ontology/tabs/TermMappingTab.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Button, Table, Tag, Modal, message, Progress, Select, Space } from 'antd';
import {
  ThunderboltOutlined,
  ImportOutlined,
  PlusOutlined,
  CheckOutlined,
  CloseOutlined
} from '@ant-design/icons';
import { useOntologyStore } from '../store/ontologyStore';
import { MappingSourceSelector } from '../components/MappingSourceSelector';
import { ManualMappingModal } from '../components/ManualMappingModal';
import { AIMatchPanel } from '../components/AIMatchPanel';
import { MappingStatistics } from '../components/MappingStatistics';
import type { OntologyMapping, SchemaField } from '../types/ontology';

export const TermMappingTab: FC = () => {
  const store = useOntologyStore();
  const [manualModalVisible, setManualModalVisible] = useState(false);
  const [aiPanelVisible, setAiPanelVisible] = useState(false);
  const [aiMatching, setAiMatching] = useState(false);
  const [selectedSchemaId, setSelectedSchemaId] = useState<string | null>(null);
  const [selectedSchemaVersionId, setSelectedSchemaVersionId] = useState<string | null>(null);
  const [importedFields, setImportedFields] = useState<SchemaField[]>([]);

  const mappings = store.activeDraft?.mappings || [];

  const handleImportFields = async () => {
    if (!selectedSchemaId || !selectedSchemaVersionId) {
      message.warning('请先选择 Schema 和版本');
      return;
    }

    try {
      const fields = await store.importSchemaFields(selectedSchemaId, selectedSchemaVersionId);
      setImportedFields(fields);
      message.success(`已导入 ${fields.length} 个字段`);
    } catch (error) {
      message.error(`导入失败：${error.message}`);
    }
  };

  const handleAIMatch = async () => {
    if (!selectedSchemaId || !store.activeOntology) {
      message.warning('请先选择 Schema');
      return;
    }

    setAiMatching(true);
    try {
      const result = await store.runAIMatch({
        schemaId: selectedSchemaId,
        schemaVersionId: selectedSchemaVersionId!,
        ontologyId: store.activeOntology.id,
        ontologyDraftId: store.activeDraft!.id,
        fields: importedFields,
        terms: store.activeDraft?.terms || []
      });
      setAiPanelVisible(true);
      message.success(`AI 匹配完成，总体置信度 ${result.overallConfidence}`);
    } catch (error) {
      message.error(`AI 匹配失败：${error.message}`);
    } finally {
      setAiMatching(false);
    }
  };

  const handleAcceptMatch = async (mapping: Omit<OntologyMapping, 'id' | 'draftId' | 'createdBy' | 'createdAt' | 'updatedAt'>) => {
    try {
      await store.createMapping({
        ...mapping,
        reviewStatus: 'confirmed'
      });
      message.success('映射已确认');
    } catch (error) {
      message.error(`操作失败：${error.message}`);
    }
  };

  const handleRejectMatch = (fieldPath: string) => {
    store.updateMappingStatus(fieldPath, 'rejected');
  };

  const handleConfirmMapping = async (mappingId: string) => {
    try {
      await store.reviewMapping(mappingId, 'confirmed');
      message.success('映射已确认');
    } catch (error) {
      message.error(`操作失败：${error.message}`);
    }
  };

  const columns = [
    {
      title: 'Schema 字段',
      dataIndex: 'schemaFieldPath',
      key: 'schemaFieldPath',
      width: 200,
      render: (path: string) => <code>{path}</code>
    },
    {
      title: 'Ontology 术语',
      dataIndex: 'ontologyTermUri',
      key: 'ontologyTermUri',
      width: 200,
      render: (uri: string) => uri ? <code>{uri}</code> : <span style={{ color: '#999' }}>未映射</span>
    },
    {
      title: '关系',
      dataIndex: 'relationType',
      key: 'relationType',
      width: 120,
      render: (type: string) => {
        const colorMap: Record<string, string> = {
          exactMatch: 'green',
          closeMatch: 'blue',
          relatedMatch: 'orange'
        };
        return type ? <Tag color={colorMap[type]}>{type}</Tag> : '-';
      }
    },
    {
      title: '置信度',
      dataIndex: 'confidence',
      key: 'confidence',
      width: 120,
      render: (val: number | null) => val !== null ? (
        <Progress
          percent={Math.round(val * 100)}
          size="small"
          status={val >= 0.9 ? 'success' : val >= 0.7 ? 'normal' : 'exception'}
        />
      ) : '-'
    },
    {
      title: '状态',
      dataIndex: 'reviewStatus',
      key: 'reviewStatus',
      width: 100,
      render: (status: string) => {
        const config: Record<string, { color: string; text: string }> = {
          pending: { color: 'gold', text: '待评审' },
          confirmed: { color: 'green', text: '已确认' },
          rejected: { color: 'red', text: '已拒绝' }
        };
        const c = config[status] || { color: 'default', text: status };
        return <Tag color={c.color}>{c.text}</Tag>;
      }
    },
    {
      title: '操作',
      key: 'actions',
      width: 160,
      render: (_: any, record: OntologyMapping) => (
        <Space>
          {record.reviewStatus === 'pending' && (
            <>
              <Button
                type="link"
                size="small"
                icon={<CheckOutlined />}
                onClick={() => handleConfirmMapping(record.id)}
                disabled={store.busy}
              >
                确认
              </Button>
              <Button
                type="link"
                size="small"
                icon={<CloseOutlined />}
                danger
                onClick={() => store.reviewMapping(record.id, 'rejected')}
                disabled={store.busy}
              >
                拒绝
              </Button>
            </>
          )}
        </Space>
      )
    }
  ];

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个本体</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="term-mapping-tab">
      <Card title="映射来源" size="small" style={{ marginBottom: 16 }}>
        <MappingSourceSelector
          selectedSchemaId={selectedSchemaId}
          selectedSchemaVersionId={selectedSchemaVersionId}
          onSchemaChange={(id, versionId) => {
            setSelectedSchemaId(id);
            setSelectedSchemaVersionId(versionversionId);
          }}
          onImport={handleImportFields}
          onAIMatch={handleAIMatch}
          aiMatching={aiMatching}
          importedFieldCount={importedFields.length}
        />
      </Card>

      <Card
        title="映射列表"
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setManualModalVisible(true)}
            disabled={store.busy}
          >
            手动映射
          </Button>
        }
      >
        <Table
          dataSource={mappings}
          columns={columns}
          rowKey="id"
          size="small"
          loading={store.busy}
          pagination={{ pageSize: 15 }}
        />
      </Card>

      <MappingStatistics mappings={mappings} />

      {aiPanelVisible && (
        <AIMatchPanel
          matches={store.aiMatchResults || []}
          onAccept={handleAcceptMatch}
          onReject={handleRejectMatch}
          onClose={() => setAiPanelVisible(false)}
        />
      )}

      <ManualMappingModal
        visible={manualModalVisible}
        fields={importedFields}
        terms={store.activeDraft?.terms || []}
        onSubmit={async (values) => {
          try {
            await store.createMapping(values);
            setManualModalVisible(false);
            message.success('映射已创建');
          } catch (error) {
            message.error(`创建失败：${error.message}`);
          }
        }}
        onCancel={() => setManualModalVisible(false)}
      />
    </div>
  );
};
```

### 2.10 MappingSourceSelector 组件

```typescript
// components/studios/ontology/components/MappingSourceSelector.tsx
import { FC, useEffect, useState } from 'react';
import { Select, Button, Space, Tag } from 'antd';
import { ImportOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { schemaApi } from '../../schema/api/schemaApi';
import type { SchemaAsset } from '../../schema/types/schema';

interface MappingSourceSelectorProps {
  selectedSchemaId: string | null;
  selectedSchemaVersionId: string | null;
  onSchemaChange: (schemaId: string, versionId: string) => void;
  onImport: () => void;
  onAIMatch: () => void;
  aiMatching?: boolean;
  importedFieldCount?: number;
}

export const MappingSourceSelector: FC<MappingSourceSelectorProps> = ({
  selectedSchemaId,
  selectedSchemaVersionId,
  onSchemaChange,
  onImport,
  onAIMatch,
  aiMatching = false,
  importedFieldCount = 0
}) => {
  const [schemas, setSchemas] = useState<SchemaAsset[]>([]);
  const [versions, setVersions] = useState<{ id: string; version: string }[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const loadSchemas = async () => {
      setLoading(true);
      try {
        const list = await schemaApi.list();
        setSchemas(list);
      } catch {
        // silently fail
      } finally {
        setLoading(false);
      }
    };
    loadSchemas();
  }, []);

  useEffect(() => {
    if (!selectedSchemaId) {
      setVersions([]);
      return;
    }
    const loadVersions = async () => {
      try {
        const vs = await schemaApi.listVersions(selectedSchemaId);
        setVersions(vs);
        if (vs.length > 0) {
          onSchemaChange(selectedSchemaId, vs[0].id);
        }
      } catch {
        // silently fail
      }
    };
    loadVersions();
  }, [selectedSchemaId]);

  return (
    <Space wrap>
      <span>选择 Schema：</span>
      <Select
        style={{ width: 280 }}
        placeholder="选择 Schema 资产"
        loading={loading}
        value={selectedSchemaId}
        onChange={(val) => {
          const schema = schemas.find(s => s.id === val);
          if (schema) {
            onSchemaChange(val, selectedSchemaVersionId || '');
          }
        }}
        allowClear
        showSearch
        optionFilterProp="children"
      >
        {schemas.map(s => (
          <Select.Option key={s.id} value={s.id}>
            {s.name} ({s.id})
          </Select.Option>
        ))}
      </Select>

      <Select
        style={{ width: 160 }}
        placeholder="选择版本"
        value={selectedSchemaVersionId}
        onChange={(val) => selectedSchemaId && onSchemaChange(selectedSchemaId, val)}
        disabled={!selectedSchemaId}
      >
        {versions.map(v => (
          <Select.Option key={v.id} value={v.id}>
            {v.version}
          </Select.Option>
        ))}
      </Select>

      <Button
        icon={<ImportOutlined />}
        onClick={onImport}
        disabled={!selectedSchemaId}
      >
        从 Schema 导入字段
      </Button>

      <Button
        type="primary"
        icon={<ThunderboltOutlined />}
        onClick={onAIMatch}
        loading={aiMatching}
        disabled={!selectedSchemaId || importedFieldCount === 0}
      >
        AI 自动匹配
      </Button>

      {importedFieldCount > 0 && (
        <Tag color="blue">已导入 {importedFieldCount} 个字段</Tag>
      )}
    </Space>
  );
};
```

### 2.11 AIMatchPanel 组件

```typescript
// components/studios/ontology/components/AIMatchPanel.tsx
import { FC } from 'react';
import { Card, Button, Tag, Space, Collapse, Typography, Divider } from 'antd';
import { CheckOutlined, CloseOutlined, EditOutlined } from '@ant-design/icons';
import type { AIMatchResult, OntologyMapping } from '../types/ontology';

const { Text, Paragraph } = Typography;

interface AIMatchPanelProps {
  matches: AIMatchResult[];
  onAccept: (mapping: Omit<OntologyMapping, 'id' | 'draftId' | 'createdBy' | 'createdAt' | 'updatedAt'>) => void;
  onReject: (fieldPath: string) => void;
  onClose: () => void;
}

export const AIMatchPanel: FC<AIMatchPanelProps> = ({
  matches,
  onAccept,
  onReject,
  onClose
}) => {
  const confidenceColor = (val: number) => {
    if (val >= 0.9) return 'green';
    if (val >= 0.7) return 'blue';
    if (val >= 0.5) return 'orange';
    return 'red';
  };

  const relationTypeColor: Record<string, string> = {
    exactMatch: 'green',
    closeMatch: 'blue',
    relatedMatch: 'orange'
  };

  return (
    <Card
      title="AI 匹配建议"
      extra={<Button onClick={onClose}>关闭</Button>}
      style={{ marginTop: 16 }}
    >
      <Collapse
        items={matches.map((match, index) => ({
          key: String(index),
          label: (
            <Space>
              <Text code>{match.field}</Text>
              <span>→</span>
              <Text code>{match.term}</Text>
              <Tag color={relationTypeColor[match.relationType]}>{match.relationType}</Tag>
              <Tag color={confidenceColor(match.confidence)}>
                {Math.round(match.confidence * 100)}%
              </Tag>
            </Space>
          ),
          children: (
            <div>
              <Paragraph>
                <Text strong>理由：</Text>{match.reasoning}
              </Paragraph>
              <Divider />
              <Space>
                <Button
                  type="primary"
                  icon={<CheckOutlined />}
                  onClick={() => onAccept({
                    schemaFieldPath: match.fieldPath,
                    ontologyTermUri: match.termUri,
                    relationType: match.relationType,
                    confidence: match.confidence,
                    reviewStatus: 'pending',
                    evidence: match.reasoning
                  })}
                >
                  接受
                </Button>
                <Button
                  icon={<EditOutlined />}
                  onClick={() => {
                    // open manual edit with pre-filled values
                  }}
                >
                  修改后接受
                </Button>
                <Button
                  danger
                  icon={<CloseOutlined />}
                  onClick={() => onReject(match.fieldPath)}
                >
                  拒绝
                </Button>
              </Space>
            </div>
          )
        }))}
      />
    </Card>
  );
};
```

### 2.12 ManualMappingModal 组件

```typescript
// components/studios/ontology/components/ManualMappingModal.tsx
import { FC, useEffect } from 'react';
import { Modal, Form, Select, Input, Slider, InputNumber } from 'antd';
import type { SchemaField, OntologyTerm } from '../types/ontology';

interface ManualMappingModalProps {
  visible: boolean;
  fields: SchemaField[];
  terms: OntologyTerm[];
  onSubmit: (values: any) => void;
  onCancel: () => void;
}

export const ManualMappingModal: FC<ManualMappingModalProps> = ({
  visible,
  fields,
  terms,
  onSubmit,
  onCancel
}) => {
  const [form] = Form.useForm();

  useEffect(() => {
    if (visible) {
      form.resetFields();
      form.setFieldsValue({ relationType: 'exactMatch', confidence: 0.8 });
    }
  }, [visible, form]);

  const handleOk = async () => {
    try {
      const values = await form.validateFields();
      onSubmit({
        schemaFieldPath: values.schemaFieldPath,
        ontologyTermUri: values.ontologyTermUri,
        relationType: values.relationType,
        confidence: values.confidence / 100,
        evidence: values.evidence,
        reviewStatus: 'pending' as const
      });
    } catch {
      // validation failed
    }
  };

  return (
    <Modal
      title="手动映射"
      open={visible}
      onOk={handleOk}
      onCancel={onCancel}
      destroyOnClose
    >
      <Form form={form} layout="vertical">
        <Form.Item
          label="Schema 字段"
          name="schemaFieldPath"
          rules={[{ required: true, message: '请选择 Schema字段' }]}
        >
          <Select placeholder="选择字段" showSearch optionFilterProp="children">
            {fields.map(f => (
              <Select.Option key={f.path} value={f.path}>
                {f.path} ({f.type})
              </Select.Option>
            ))}
          </Select>
        </Form.Item>

        <Form.Item
          label="Ontology 术语"
          name="ontologyTermUri"
          rules={[{ required: true, message: '请选择术语' }]}
        >
          <Select placeholder="选择术语" showSearch optionFilterProp="children">
            {terms.map(t => (
              <Select.Option key={t.stableUri} value={t.stableUri}>
                {t.label} ({t.stableUri})
              </Select.Option>
            ))}
          </Select>
        </Form.Item>

        <Form.Item
          label="关系类型"
          name="relationType"
          rules={[{ required: true }]}
        >
          <Select>
            <Select.Option value="exactMatch">exactMatch（精确匹配）</Select.Option>
            <Select.Option value="closeMatch">closeMatch（近似匹配）</Select.Option>
            <Select.Option value="relatedMatch">relatedMatch（相关匹配）</Select.Option>
          </Select>
        </Form.Item>

        <Form.Item label="置信度（%）" name="confidence" rules={[{ required: true }]}>
          <Slider min={0} max={100} marks={{ 0: '0%', 50: '50%', 100: '100%' }} />
        </Form.Item>

        <Form.Item label="证据/理由" name="evidence">
          <Input.TextArea rows={3} placeholder="说明映射理由" />
        </Form.Item>
      </Form>
    </Modal>
  );
};
```

### 2.13 MappingStatistics 组件

```typescript
// components/studios/ontology/components/MappingStatistics.tsx
import { FC } from 'react';
import { Card, Row, Col, Statistic, Progress } from 'antd';
import type { OntologyMapping } from '../types/ontology';

interface MappingStatisticsProps {
  mappings: OntologyMapping[];
}

export const MappingStatistics: FC<MappingStatisticsProps> = ({ mappings }) => {
  const total = mappings.length;
  const confirmed = mappings.filter(m => m.reviewStatus === 'confirmed').length;
  const pending = mappings.filter(m => m.reviewStatus === 'pending').length;
  const rejected = mappings.filter(m => m.reviewStatus === 'rejected').length;
  const unmapped = total - confirmed - pending - rejected;

  const avgConfidence = total > 0
    ? mappings.reduce((sum, m) => sum + (m.confidence || 0), 0) / total
    : 0;

  const coveragePercent = total > 0 ? Math.round((confirmed / total) * 100) : 0;

  return (
    <Card title="映射统计" size="small" style={{ marginTop: 16 }}>
      <Row gutter={16}>
        <Col span={4}>
          <Statistic title="总字段数" value={total} />
        </Col>
        <Col span={4}>
          <Statistic title="已确认" value={confirmed} valueStyle={{ color: '#3f8600' }} />
        </Col>
        <Col span={4}>
          <Statistic title="待评审" value={pending} valueStyle={{ color: '#cf1322' }} />
        </Col>
        <Col span={4}>
          <Statistic title="已拒绝" value={rejected} />
        </Col>
        <Col span={4}>
          <Statistic title="未映射" value={unmapped} />
        </Col>
        <Col span={4}>
          <div>
            <div style={{ marginBottom: 4, fontSize: 14, color: 'rgba(0,0,0,0.45)' }}>覆盖率</div>
            <Progress type="circle" percent={coveragePercent} size={60} />
          </div>
        </Col>
      </Row>
      <Row gutter={16} style={{ marginTop: 16 }}>
        <Col span={8}>
          <Statistic
            title="平均置信度"
            value={Math.round(avgConfidence * 100)}
            suffix="%"
            precision={0}
          />
        </Col>
      </Row>
    </Card>
  );
};
```

### 2.14 ValidationTab 组件

```typescript
// components/studios/ontology/tabs/ValidationTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Form, Checkbox, Table, Tag, Collapse, message, Space } from 'antd';
import { PlayCircleOutlined } from '@ant-design/icons';
import { useOntologyStore } from '../store/ontologyStore';
import type { ValidationResult, ValidationError, ValidationWarning } from '../types/ontology';

const ONTOLOGY_CHECKS = [
  { label: 'URI 唯一性', value: 'uri-uniqueness', description: '检查所有对象类型和术语的 URI 是否唯一' },
  { label: '关系完整性', value: 'relation-integrity', description: '检查所有关系的目标对象是否存在' },
  { label: '继承合法性', value: 'inheritance-validity', description: '检查继承关系是否形成环' },
  { label: '属性类型一致性', value: 'property-type-consistency', description: '检查属性类型是否合法' },
  { label: '术语映射覆盖', value: 'mapping-coverage', description: '检查 Schema 字段是否都有对应术语' },
  { label: '命名规范', value: 'naming-convention', description: '检查对象/属性/关系命名是否符合规范' }
];

export const ValidationTab: FC = () => {
  const store = useOntologyStore();
  const [selectedChecks, setSelectedChecks] = useState<string[]>(ONTOLOGY_CHECKS.map(c => c.value));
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
              options={ONTOLOGY_CHECKS.map(c => ({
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

### 2.15 VersionHistoryTab 组件

```typescript
// components/studios/ontology/tabs/VersionHistoryTab.tsx
import { FC, useEffect, useState } from 'react';
import { Card, Timeline, Tag, Button, Modal, Diff as DiffViewer, message, Empty } from 'antd';
import { ClockCircleOutlined, EyeOutlined } from '@ant-design/icons';
import { useOntologyStore } from '../store/ontologyStore';
import type { OntologyVersion } from '../types/ontology';

export const VersionHistoryTab: FC = () => {
  const store = useOntologyStore();
  const [versions, setVersions] = useState<OntologyVersion[]>([]);
  const [diffModalVisible, setDiffModalVisible] = useState(false);
  const [selectedVersions, setSelectedVersions] = useState<[string, string] | null>(null);

  useEffect(() => {
    if (store.activeOntology) {
      store.loadVersionHistory(store.activeOntology.id).then(setVersions);
    }
  }, [store.activeOntology]);

  const handleCompare = (v1: string, v2: string) => {
    setSelectedVersions([v1, v2]);
    setDiffModalVisible(true);
  };

  if (!store.activeOntology) {
    return (
      <Card>
        <Empty description="请选择一个本体" />
      </Card>
    );
  }

  return (
    <div className="version-history-tab">
      <Card title="版本历史">
        <Timeline
          items={versions.map((v, index) => ({
            color: index === 0 ? 'green' : 'blue',
            dot: <ClockCircleOutlined />,
            children: (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>
                    <Tag color="blue">{v.version}</Tag>
                    <span style={{ marginLeft: 8 }}>{v.description || '无说明'}</span>
                  </span>
                  <span>
                    <Tag>{v.status}</Tag>
                    <span style={{ marginLeft: 8, color: '#999' }}>
                      {new Date(v.createdAt).toLocaleString('zh-CN')}
                    </span>
                    {index < versions.length - 1 && (
                      <Button
                        type="link"
                        size="small"
                        icon={<EyeOutlined />}
                        onClick={() => handleCompare(v.id, versions[index + 1].id)}
                      >
                        与上一版本对比
                      </Button>
                    )}
                  </span>
                </div>
                <div style={{ marginTop: 4, color: '#666', fontSize: 12 }}>
                  对象类型：{v.objectTypeCount} 个 | 术语映射：{v.mappingCount} 个 | 创建人：{v.createdBy}
                </div>
              </div>
            )
          }))}
        />
        {versions.length === 0 && <Empty description="暂无版本历史" />}
      </Card>
    </div>
  );
};
```

---

## 3. Zustand Store

```typescript
// components/studios/ontology/store/ontologyStore.ts
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { ontologyApi } from '../api/ontologyApi';
import type {
  OntologyAsset,
  OntologyDraft,
  ObjectType,
  Property,
  Relation,
  OntologyMapping,
  OntologyTerm,
  SchemaField,
  AIMatchResult,
  AIMatchRequest,
  ValidationResult,
  OntologyVersion
} from '../types/ontology';

interface OntologyState {
  ontologies: OntologyAsset[];
  drafts: OntologyDraft[];
  activeOntology: OntologyAsset | null;
  activeDraft: OntologyDraft | null;

  aiMatchResults: AIMatchResult[];

  validationHistory: ValidationResult[];
  latestValidation: ValidationResult | null;

  busy: boolean;
  error: string | null;

  loadOntologies: () => Promise<void>;
  createOntology: () => Promise<void>;
  selectOntology: (ontologyId: string) => void;
  selectDraft: (draftId: string) => void;
  createDraft: () => Promise<void>;
  saveDraft: () => Promise<void>;

  createObjectType: (values: { name: string; uri: string; description: string; parentTypeId?: string }) => Promise<string>;
  updateObjectType: (objectTypeId: string, updates: Partial<ObjectType>) => Promise<void>;
  deleteObjectType: (objectTypeId: string) => Promise<void>;

  importSchemaFields: (schemaId: string, versionId: string) => Promise<SchemaField[]>;
  runAIMatch: (request: AIMatchRequest) => Promise<{ matches: AIMatchResult[]; overallConfidence: number }>;
  createMapping: (mapping: Omit<OntologyMapping, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  updateMappingStatus: (fieldPath: string, status: 'pending' | 'confirmed' | 'rejected') => void;
  reviewMapping: (mappingId: string, status: 'pending' | 'confirmed' | 'rejected') => Promise<void>;

  runValidation: (checks?: string[]) => Promise<ValidationResult>;
  loadVersionHistory: (ontologyId: string) => Promise<OntologyVersion[]>;
  freezeVersion: (version: string) => Promise<void>;
}

export const useOntologyStore = create<OntologyState>()(
  immer((set, get) => ({
    ontologies: [],
    drafts: [],
    activeOntology: null,
    activeDraft: null,
    aiMatchResults: [],
    validationHistory: [],
    latestValidation: null,
    busy: false,
    error: null,

    loadOntologies: async () => {
      set((state) => { state.busy = true; });
      try {
        const ontologies = await ontologyApi.list();
        set((state) => {
          state.ontologies = ontologies;
          state.busy = false;
        });
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    createOntology: async () => {
      set((state) => { state.busy = true; });
      try {
        const newOntology = await ontologyApi.create({
          kind: 'Ontology',
          name: `ontology.new-${Date.now()}`,
          baseUri: 'domain:',
          ontologyDialect: 'custom'
        });
        set((state) => {
          state.ontologies.push(newOntology);
          state.activeOntology = newOntology;
          state.busy = false;
        });
        await get().loadDrafts(newOntology.id);
      } catch (error) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    selectOntology: (ontologyId: string) => {
      const ontology = get().ontologies.find(o => o.id === ontologyId);
      set((state) => {
        state.activeOntology = ontology || null;
      });
      if (ontology) {
        get().loadDrafts(ontology.id);
      }
    },

    selectDraft: (draftId: string) => {
      const draft = get().drafts.find(d => d.id === draftId);
      set((state) => {
        state.activeDraft = draft || null;
      });
    },

    createDraft: async () => {
      const { activeOntology } = get();
      if (!activeOntology) return;

      set((state) => { state.busy = true; });
      try {
        const draft = await ontologyApi.createDraft(activeOntology.id);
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

    loadDrafts: async (ontologyId: string) => {
      try {
        const drafts = await ontologyApi.listDrafts(ontologyId);
        set((state) => {
          state.drafts = drafts;
          if (drafts.length > 0 && !state.activeDraft) {
            state.activeDraft = drafts[0];
          }
        });
      } catch (error) {
        set((state) => { state.error = error.message; });
      }
    },

    saveDraft: async () => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        const updated = await ontologyApi.updateDraft(activeDraft.id, activeDraft);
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

    createObjectType: async (values) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      const objectTypeId = `ot_${Date.now()}`;
      const newObjectType: ObjectType = {
        id: objectTypeId,
        draftId: activeDraft.id,
        name: values.name,
        uri: values.uri,
        description: values.description,
        parentTypeId: values.parentTypeId,
        properties: [],
        relations: [],
        createdBy: 'current-user',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.objectTypes.push(newObjectType);
        }
      });

      return objectTypeId;
    },

    updateObjectType: async (objectTypeId, updates) => {
      set((state) => {
        if (state.activeDraft) {
          const idx = state.activeDraft.objectTypes.findIndex(ot => ot.id === objectTypeId);
          if (idx >= 0) {
            Object.assign(state.activeDraft.objectTypes[idx], updates, {
              updatedAt: new Date().toISOString()
            });
          }
        }
      });
    },

    deleteObjectType: async (objectTypeId) => {
      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.objectTypes = state.activeDraft.objectTypes.filter(
            ot => ot.id !== objectTypeId
          );
        }
      });
    },

    importSchemaFields: async (schemaId, versionId) => {
      const fields = await ontologyApi.importSchemaFields(schemaId, versionId);
      return fields;
    },

    runAIMatch: async (request) => {
      set((state) => { state.busy = true; });
      try {
        const result = await ontologyApi.aiMatch(request);
        set((state) => {
          state.aiMatchResults = result.matches;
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

    createMapping: async (mapping) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const newMapping: OntologyMapping = {
        ...mapping,
        id: `map_${Date.now()}`,
        draftId: activeDraft.id,
        createdBy: 'current-user',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.mappings.push(newMapping);
        }
      });
    },

    updateMappingStatus: (fieldPath, status) => {
      set((state) => {
        if (state.activeDraft) {
          const mapping = state.activeDraft.mappings.find(m => m.schemaFieldPath === fieldPath);
          if (mapping) {
            mapping.reviewStatus = status;
            mapping.updatedAt = new Date().toISOString();
          }
        }
      });
    },

    reviewMapping: async (mappingId, status) => {
      set((state) => {
        if (state.activeDraft) {
          const mapping = state.activeDraft.mappings.find(m => m.id === mappingId);
          if (mapping) {
            mapping.reviewStatus = status;
            mapping.reviewedBy = 'current-user';
            mapping.reviewedAt = new Date().toISOString();
            mapping.updatedAt = new Date().toISOString();
          }
        }
      });
    },

    runValidation: async (checks = []) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      set((state) => { state.busy = true; });
      try {
        const result = await ontologyApi.validate({
          draftId: activeDraft.id,
          validatorVersion: 'ontology-validator-v1.0',
          checks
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

    loadVersionHistory: async (ontologyId) => {
      try {
        return await ontologyApi.getVersionHistory(ontologyId);
      } catch (error) {
        set((state) => { state.error = error.message; });
        return [];
      }
    },

    freezeVersion: async (version) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        await ontologyApi.freezeVersion(activeDraft.id, version);
        set((state) => { state.busy = false; });
        if (get().activeOntology) {
          await get().loadDrafts(get().activeOntology.id);
        }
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
// components/studios/ontology/api/ontologyApi.ts
import { apiClient } from '../../../api/client';
import type {
  OntologyAsset,
  OntologyDraft,
  OntologyMapping,
  SchemaField,
  AIMatchRequest,
  AIMatchResult,
  ValidationResult,
  OntologyVersion
} from '../types/ontology';

export const ontologyApi = {
  list: async (): Promise<OntologyAsset[]> => {
    const response = await apiClient.get<{ items: OntologyAsset[] }>('/assets?kind=Ontology');
    return response.items;
  },

  get: async (id: string): Promise<OntologyAsset> => {
    return apiClient.get<OntologyAsset>(`/assets/${encodeURIComponent(id)}`);
  },

  create: async (data: Partial<OntologyAsset>): Promise<OntologyAsset> => {
    return apiClient.post<OntologyAsset>('/assets', data);
  },

  listDrafts: async (assetId: string): Promise<OntologyDraft[]> => {
    const response = await apiClient.get<{ items: OntologyDraft[] }>(
      `/assets/${encodeURIComponent(assetId)}/drafts`
    );
    return response.items;
  },

  createDraft: async (assetId: string): Promise<OntologyDraft> => {
    return apiClient.post<OntologyDraft>(`/assets/${encodeURIComponent(assetId)}/drafts`);
  },

  updateDraft: async (draftId: string, data: Partial<OntologyDraft>): Promise<OntologyDraft> => {
    return apiClient.patch<OntologyDraft>(`/assets/drafts/${encodeURIComponent(draftId)}`, data);
  },

  freezeVersion: async (draftId: string, version: string): Promise<{ versionId: string }> => {
    return apiClient.post(`/assets/drafts/${encodeURIComponent(draftId)}/freeze`, { version });
  },

  importSchemaFields: async (schemaId: string, versionId: string): Promise<SchemaField[]> => {
    return apiClient.get<SchemaField[]>(
      `/assets/${encodeURIComponent(schemaId)}/versions/${encodeURIComponent(versionId)}/fields`
    );
  },

  aiMatch: async (request: AIMatchRequest): Promise<{ matches: AIMatchResult[]; overallConfidence: number; unmatchedFields: string[]; unmatchedTerms: string[] }> => {
    return apiClient.post('/ai/ontology-match', request);
  },

  createMapping: async (draftId: string, mapping: Omit<OntologyMapping, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>): Promise<{ mappingId: string }> => {
    return apiClient.post(`/studio/ontology/${encodeURIComponent(draftId)}/mappings`, mapping);
  },

  updateMapping: async (draftId: string, mappingId: string, updates: Partial<OntologyMapping>): Promise<void> => {
    return apiClient.put(`/studio/ontology/${encodeURIComponent(draftId)}/mappings/${encodeURIComponent(mappingId)}`, updates);
  },

  getMappings: async (draftId: string): Promise<OntologyMapping[]> => {
    const response = await apiClient.get<{ items: OntologyMapping[] }>(
      `/studio/ontology/${encodeURIComponent(draftId)}/mappings`
    );
    return response.items;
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

  getVersionHistory: async (ontologyId: string): Promise<OntologyVersion[]> => {
    const response = await apiClient.get<{ items: OntologyVersion[] }>(
      `/assets/${encodeURIComponent(ontologyId)}/versions`
    );
    return response.items;
  }
};
```

---

## 5. 类型定义

```typescript
// components/studios/ontology/types/ontology.ts

export type OntologyDialect = 'owl-2' | 'rdfs' | 'custom';

export type OntologyAsset = {
  id: string;
  kind: 'Ontology';
  name: string;

  baseUri: string;
  ontologyDialect: OntologyDialect;

  tenantId: string;
  owner: string;
  status: 'draft' | 'active' | 'deprecated';
  currentVersion: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type Property = {
  name: string;
  dataType: 'string' | 'integer' | 'number' | 'boolean' | 'datetime' | 'object' | 'array';
  isRequired: boolean;
  constraints?: {
    maxLength?: number;
    minLength?: number;
    minimum?: number;
    maximum?: number;
    pattern?: string;
    enum?: string[];
  };
  description?: string;
};

export type Relation = {
  name: string;
  targetObjectTypeId: string;
  cardinality: '1:1' | '1:N' | 'N:1' | 'N:M';
  isRequired: boolean;
  description?: string;
};

export type ObjectType = {
  id: string;
  draftId: string;

  name: string;
  uri: string;
  description: string;

  parentTypeId?: string;

  properties: Property[];
  relations: Relation[];

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type OntologyTerm = {
  id: string;
  ontologyVersionId: string;

  stableUri: string;
  termVersionId: string;

  label: string;
  definition: string;
  status: 'active' | 'deprecated';
  replacedByTermVersionId?: string;

  dataType?: string;

  createdBy: string;
  createdAt: string;
};

export type OntologyMapping = {
  id: string;
  draftId: string;

  schemaFieldPath: string;
  ontologyTermUri: string;

  relationType: 'exactMatch' | 'closeMatch' | 'relatedMatch';
  confidence: number;

  reviewStatus: 'pending' | 'confirmed' | 'rejected';
  reviewedBy?: string;
  reviewedAt?: string;

  evidence?: string;

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type OntologyDraft = {
  id: string;
  ontologyId: string;
  revision: number;

  objectTypes: ObjectType[];
  terms: OntologyTerm[];
  mappings: OntologyMapping[];

  status: 'draft' | 'frozen';
  contentDigest?: string;

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type SchemaField = {
  path: string;
  name: string;
  type: string;
  description?: string;
  required?: boolean;
};

export type AIMatchRequest = {
  schemaId: string;
  schemaVersionId: string;
  ontologyId: string;
  ontologyDraftId: string;
  fields: SchemaField[];
  terms: OntologyTerm[];
};

export type AIMatchResult = {
  field: string;
  fieldPath: string;
  term: string;
  termUri: string;
  relationType: 'exactMatch' | 'closeMatch' | 'relatedMatch';
  confidence: number;
  reasoning: string;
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

export type OntologyVersion = {
  id: string;
  ontologyId: string;
  version: string;
  description?: string;
  status: 'active' | 'deprecated';
  objectTypeCount: number;
  mappingCount: number;
  contentDigest: string;
  createdBy: string;
  createdAt: string;
};
```

---

## 6. 工具函数

```typescript
// components/studios/ontology/utils/validators.ts

export const ontologyValidators = {
  objectTypeName: [
    { required: true, message: '请输入对象类型名称' },
    { pattern: /^[A-Z][a-zA-Z0-9]*$/, message: '名称必须以大写字母开头，仅含字母和数字' }
  ],

  propertyName: [
    { required: true, message: '请输入属性名' },
    { pattern: /^[a-z][a-zA-Z0-9]*$/, message: '属性名必须以小写字母开头' }
  ],

  relationName: [
    { required: true, message: '请输入关系名' },
    { pattern: /^[a-z][a-zA-Z0-9]*$/, message: '关系名必须以小写字母开头' }
  ],

  uri: [
    { required: true, message: '请输入 URI' },
    { pattern: /^[a-z]+:[\w.]+$/, message: 'URI 格式不正确' }
  ],

  validateObjectTypeName: (name: string): string | null => {
    if (!name) return '名称不能为空';
    if (!/^[A-Z][a-zA-Z0-9]*$/.test(name)) return '名称必须以大写字母开头，仅含字母和数字';
    return null;
  },

  validatePropertyName: (name: string): string | null => {
    if (!name) return '属性名不能为空';
    if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) return '属性名必须以小写字母开头';
    return null;
  },

  validateUri: (uri: string, baseUri: string): string | null => {
    if (!uri) return 'URI 不能为空';
    if (!uri.startsWith(baseUri)) return `URI 必须以 ${baseUri} 开头`;
    return null;
  },

  validateNoCircularInheritance: (objectTypes: Array<{ id: string; parentTypeId?: string }>): string[] => {
    const errors: string[] = [];
    const visited = new Set<string>();

    for (const ot of objectTypes) {
      if (!ot.parentTypeId) continue;

      visited.clear();
      let current: string | undefined = ot.id;

      while (current) {
        if (visited.has(current)) {
          errors.push(`对象类型 ${ot.id} 存在循环继承`);
          break;
        }
        visited.add(current);
        const parent = objectTypes.find(o => o.id === current);
        current = parent?.parentTypeId;
      }
    }

    return errors;
  },

  validateRelationTargets: (objectTypes: Array<{ id: string; relations: Array<{ targetObjectTypeId: string }> }>): string[] => {
    const errors: string[] = [];
    const ids = new Set(objectTypes.map(ot => ot.id));

    for (const ot of objectTypes) {
      for (const rel of ot.relations) {
        if (!ids.has(rel.targetObjectTypeId)) {
          errors.push(`对象类型 ${ot.id} 的关系 ${rel.name} 指向不存在的目标 ${rel.targetObjectTypeId}`);
        }
      }
    }

    return errors;
  }
};
```

```typescript
// components/studios/ontology/utils/uriBuilder.ts

export const uriBuilder = {
  buildObjectUri: (baseUri: string, name: string): string => {
    return `${baseUri}${name}`;
  },

  buildPropertyUri: (objectUri: string, propertyName: string): string => {
    return `${objectUri}.${propertyName}`;
  },

  buildRelationUri: (objectUri: string, relationName: string): string => {
    return `${objectUri}.${relationName}`;
  },

  parseUri: (uri: string): { namespace: string; localName: string; path: string[] } => {
    const colonIndex = uri.indexOf(':');
    if (colonIndex === -1) {
      return { namespace: '', localName: uri, path: [] };
    }

    const namespace = uri.substring(0, colonIndex + 1);
    const rest = uri.substring(colonIndex + 1);
    const path = rest.split('.');
    const localName = path[path.length - 1];

    return { namespace, localName, path };
  },

  isChildOf: (childUri: string, parentUri: string): boolean => {
    return childUri.startsWith(parentUri + '.');
  }
};
```

---

## 7. 测试用例

```typescript
// __tests__/studios/ontology/OntologyStudio.test.tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { OntologyStudio } from '../../../components/studios/ontology/OntologyStudio';
import { useOntologyStore } from '../../../components/studios/ontology/store/ontologyStore';

describe('OntologyStudio', () => {
  beforeEach(() => {
    useOntologyStore.setState({
      ontologies: [],
      drafts: [],
      activeOntology: null,
      activeDraft: null,
      busy: false,
      error: null
    });
  });

  it('渲染空状态', () => {
    render(<OntologyStudio />);
    expect(screen.getByText('新建本体')).toBeInTheDocument();
  });

  it('创建新本体', async () => {
    render(<OntologyStudio />);
    fireEvent.click(screen.getByText('新建本体'));
    await waitFor(() => {
      expect(useOntologyStore.getState().ontologies.length).toBe(1);
    });
  });

  it('切换 Tab', () => {
    render(<OntologyStudio />);
    fireEvent.click(screen.getByText('术语映射'));
    expect(screen.getByText('术语映射')).toBeInTheDocument();
  });
});
```

```typescript
// __tests__/studios/ontology/ObjectTypeTab.test.tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ObjectTypeTab } from '../../../components/studios/ontology/tabs/ObjectTypeTab';
import { useOntologyStore } from '../../../components/studios/ontology/store/ontologyStore';

describe('ObjectTypeTab', () => {
  it('显示空状态当无草稿', () => {
    useOntologyStore.setState({ activeDraft: null });
    render(<ObjectTypeTab />);
    expect(screen.getByText('请选择或创建一个本体')).toBeInTheDocument();
  });

  it('打开新建对象类型对话框', () => {
    useOntologyStore.setState({
      activeDraft: { id: 'draft_1', objectTypes: [], mappings: [], terms: [] } as any,
      activeOntology: { id: 'ont_1', baseUri: 'domain:' } as any
    });
    render(<ObjectTypeTab />);
    fireEvent.click(screen.getByText('新建对象类型'));
    expect(screen.getByText('名称')).toBeInTheDocument();
  });

  it('创建对象类型', async () => {
    useOntologyStore.setState({
      activeDraft: { id: 'draft_1', objectTypes: [], mappings: [], terms: [] } as any,
      activeOntology: { id: 'ont_1', baseUri: 'domain:' } as any
    });
    render(<ObjectTypeTab />);

    fireEvent.click(screen.getByText('新建对象类型'));
    fireEvent.change(screen.getByPlaceholderText('如 BusinessObject'), { target: { value: 'User' } });
    fireEvent.click(screen.getByText('确定'));

    await waitFor(() => {
      expect(useOntologyStore.getState().activeDraft?.objectTypes.length).toBe(1);
    });
  });
});
```

```typescript
// __tests__/studios/ontology/TermMappingTab.test.tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TermMappingTab } from '../../../components/studios/ontology/tabs/TermMappingTab';
import { useOntologyStore } from '../../../components/studios/ontology/store/ontologyStore';

describe('TermMappingTab', () => {
  it('显示空状态当无草稿', () => {
    useOntologyStore.setState({ activeDraft: null });
    render(<TermMappingTab />);
    expect(screen.getByText('请选择或创建一个本体')).toBeInTheDocument();
  });

  it('显示映射列表', () => {
    useOntologyStore.setState({
      activeDraft: {
        id: 'draft_1',
        mappings: [
          {
            id: 'map_1',
            schemaFieldPath: '$.email',
            ontologyTermUri: 'domain:User.emailAddress',
            relationType: 'closeMatch',
            confidence: 0.88,
            reviewStatus: 'pending'
          }
        ]
      } as any
    });
    render(<TermMappingTab />);
    expect(screen.getByText('$.email')).toBeInTheDocument();
    expect(screen.getByText('domain:User.emailAddress')).toBeInTheDocument();
  });

  it('打开手动映射对话框', () => {
    useOntologyStore.setState({
      activeDraft: { id: 'draft_1', mappings: [], terms: [] } as any
    });
    render(<TermMappingTab />);
    fireEvent.click(screen.getByText('手动映射'));
    expect(screen.getByText('Schema 字段')).toBeInTheDocument();
  });
});
```

```typescript
// __tests__/studios/ontology/ontologyValidators.test.ts
import { ontologyValidators } from '../../../components/studios/ontology/utils/validators';

describe('ontologyValidators', () => {
  it('验证对象类型名称', () => {
    expect(ontologyValidators.validateObjectTypeName('User')).toBeNull();
    expect(ontologyValidators.validateObjectTypeName('BusinessObject')).toBeNull();
    expect(ontologyValidators.validateObjectTypeName('user')).not.toBeNull();
    expect(ontologyValidators.validateObjectTypeName('')).not.toBeNull();
  });

  it('验证属性名', () => {
    expect(ontologyValidators.validatePropertyName('firstName')).toBeNull();
    expect(ontologyValidators.validatePropertyName('email')).toBeNull();
    expect(ontologyValidators.validatePropertyName('FirstName')).not.toBeNull();
  });

  it('检测循环继承', () => {
    const objectTypes = [
      { id: 'A', parentTypeId: 'B' },
      { id: 'B', parentTypeId: 'C' },
      { id: 'C', parentTypeId: 'A' }
    ];
    const errors = ontologyValidators.validateNoCircularInheritance(objectTypes);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('验证关系目标存在性', () => {
    const objectTypes = [
      { id: 'A', relations: [{ name: 'hasB', targetObjectTypeId: 'B' }] },
      { id: 'B', relations: [] }
    ];
    const errors = ontologyValidators.validateRelationTargets(objectTypes);
    expect(errors.length).toBe(0);

    const badTypes = [
      { id: 'A', relations: [{ name: 'hasC', targetObjectTypeId: 'C' }] }
    ];
    const errors2 = ontologyValidators.validateRelationTargets(badTypes);
    expect(errors2.length).toBe(1);
  });
});
```

---

## 8. 设计总结

### 8.1 组件清单

| 组件名 | 类型 | 职责 |
|--------|------|------|
| OntologyStudio | 页面 | 主容器，协调各 Tab |
| ObjectTypeTab | Tab | 对象类型管理 |
| ObjectTypeList | 列表 | 展示所有对象类型 |
| ObjectTypeDetail | 详情 | 编辑对象类型属性/关系 |
| CreateObjectTypeModal | 对话框 | 创建新对象类型 |
| PropertyEditorModal | 对话框 | 编辑属性 |
| RelationEditorModal | 对话框 | 编辑关系 |
| RelationGraph | 可视化 | D3 关系图 |
| TermMappingTab | Tab | 术语映射管理 |
| MappingSourceSelector | 选择器 | Schema 来源选择 |
| AIMatchPanel | 面板 | AI 匹配建议展示 |
| ManualMappingModal | 对话框 | 手动创建映射 |
| MappingStatistics | 统计 | 映射覆盖率统计 |
| ValidationTab | Tab | 校验配置和结果 |
| VersionHistoryTab | Tab | 版本历史时间线 |

### 8.2 状态管理

- **Zustand Store**：`useOntologyStore` 管理本体资产、草稿、对象类型、映射、校验结果
- **本地状态**：对话框可见性、表单值、UI 交互状态
- **不可变更新**：使用 immer middleware 确保状态更新可追踪

### 8.3 API 集成

- 复用通用资产 API（`/assets`）
- 对象类型 CRUD：`/studio/ontology/{draftId}/object-types`
- 术语映射 CRUD：`/studio/ontology/{draftId}/mappings`
- AI 匹配：`/api/v1/ai/ontology-match`
- 校验：`/studio/drafts/{draftId}/validate`

### 8.4 关键交互流程

1. **创建对象类型**：填写名称/URI/描述 → 自动生成 URI → 创建对象
2. **编辑属性**：选择数据类型 → 动态显示约束配置 → 保存属性
3. **编辑关系**：选择目标对象 → 选择基数 → 更新关系图
4. **从 Schema 导入**：选择 Schema → 导入字段 → 显示未映射字段列表
5. **AI 自动匹配**：点击 AI 匹配 → 调用 AI 服务 → 显示建议 → 逐条评审
6. **手动映射**：选择字段和术语 → 设置关系类型和置信度 → 创建映射
7. **评审映射**：查看 AI 建议 → 确认/拒绝/修改 → 更新映射状态
8. **运行校验**：选择检查项 → 执行校验 → 显示错误和警告
9. **冻结版本**：输入版本号 → 冻结草稿 → 创建版本快照

### 8.5 依赖关系

- **依赖 Schema Studio**：术语映射需要从 Schema 导入字段
- **被 Skill Studio 依赖**：Skill 可以引用 Ontology 术语
- **AI 服务集成**：术语自动匹配依赖 AI Service

### 8.6 开发优先级

1. **P0**：ObjectTypeTab（对象类型 CRUD + 关系图）
2. **P0**：TermMappingTab（术语映射 + AI 匹配）
3. **P1**：ValidationTab（校验功能）
4. **P1**：VersionHistoryTab（版本历史）
5. **P2**：RelationGraph 优化（缩放、拖拽、高亮）
6. **P2**：AI 匹配结果批量操作
