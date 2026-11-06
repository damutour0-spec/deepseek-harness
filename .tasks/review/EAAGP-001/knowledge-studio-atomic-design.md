# Knowledge Studio 原子级设计文档

- 状态：**READY FOR DEVELOPMENT**
- 依赖：[frontend-dev-spec.md](frontend-dev-spec.md)、[backend-dev-spec.md](backend-dev-spec.md)
- 预计开发时间：5-6 天

---

## 1. 组件树结构

```
KnowledgeStudio (主组件)
├── PageHeading (页面标题)
├── Metrics (指标卡片)
├── AssetBrowser (资产浏览器)
│   ├── AssetList (资产列表)
│   ├── DraftList (草稿列表)
│   └── CreateButtons (创建按钮组)
└── StudioEditor (编辑器区域)
    ├── Tabs (Tab 切换)
    │   ├── DocumentManagementTab (文档管理)
    │   │   ├── DocumentTable (文档列表表格)
    │   │   │   ├── DocumentRow (文档行)
    │   │   │   └── DocumentActions (文档操作)
    │   │   ├── UploadDocumentModal (上传文档对话框)
    │   │   │   ├── FileUploader (文件上传器)
    │   │   │   ├── MetadataEditor (元数据编辑器)
    │   │   │   └── TagInput (标签输入)
    │   │   ├── ImportUrlModal (从 URL 导入对话框)
    │   │   ├── BatchImportModal (批量导入对话框)
    │   │   ├── DocumentDetailPanel (文档详情面板)
    │   │   │   ├── DocumentHeader (文档头部)
    │   │   │   ├── ChunkStatistics (分块统计)
    │   │   │   └── ChunkListView (分块列表视图)
    │   │   └── DocumentPreviewModal (文档预览对话框)
    │   │
    │   ├── ParserConfigTab (解析配置)
    │   │   ├── ParserSelector (解析器选择)
    │   │   │   ├── DefaultParserSelector (默认解析器)
    │   │   │   └── FileTypeParserSelector (按文件类型选择)
    │   │   ├── ChunkingStrategyForm (分块策略表单)
    │   │   │   ├── StrategySelector (策略选择)
    │   │   │   ├── SizeConfigInputs (大小配置)
    │   │   │   └── AdvancedOptions (高级选项)
    │   │   ├── MetadataExtractionConfig (元数据提取配置)
    │   │   └── TestParserModal (测试解析对话框)
    │   │
    │   ├── SnapshotTab (知识快照)
    │   │   ├── SnapshotTable (快照列表)
    │   │   │   ├── SnapshotRow (快照行)
    │   │   │   └── SnapshotActions (快照操作)
    │   │   ├── CreateSnapshotModal (创建快照对话框)
    │   │   ├── SnapshotDetailPanel (快照详情面板)
    │   │   ├── SnapshotDiffModal (快照对比对话框)
    │   │   │   ├── DiffSelector (对比选择器)
    │   │   │   ├── DiffStatistics (差异统计)
    │   │   │   └── DiffDetailView (详细差异视图)
    │   │   └── RollbackConfirmModal (回滚确认对话框)
    │   │
    │   ├── ACLTab (权限控制)
    │   │   ├── ACLRuleTable (ACL 规则表格)
    │   │   │   ├── ACLRuleRow (规则行)
    │   │   │   └── ACLRuleActions (规则操作)
    │   │   ├── CreateACLRuleModal (创建规则对话框)
    │   │   ├── DocumentACLTable (文档级权限表格)
    │   │   │   ├── DocumentACLRow (文档权限行)
    │   │   │   └── DocumentACLEditor (文档权限编辑器)
    │   │   └── PermissionTestPanel (权限测试面板)
    │   │       ├── TestForm (测试表单)
    │   │       └── TestResultView (测试结果视图)
    │   │
    │   └── SearchTestTab (检索测试)
    │       ├── SearchConfigForm (检索配置表单)
    │       │   ├── QueryInput (查询输入)
    │       │   ├── ModeSelector (模式选择)
    │       │   ├── FilterPanel (过滤面板)
    │       │   └── SearchActions (检索操作)
    │       ├── SearchResultList (检索结果列表)
    │       │   ├── SearchResultCard (结果卡片)
    │       │   │   ├── ResultHeader (结果头部)
    │       │   │   ├── ContentPreview (内容预览)
    │       │   │   └── ResultActions (结果操作)
    │       │   └── ContextViewerModal (上下文查看器)
    │       ├── SavedQueryList (保存的查询列表)
    │       └── SearchStatisticsPanel (检索统计面板)
    │
    └── StudioActions (操作栏)
        ├── SaveDraftButton (保存草稿)
        ├── FreezeButton (冻结版本)
        └── PublishButton (发布按钮)
```

---

## 2. 组件详细设计

### 2.1 KnowledgeStudio 主组件

```typescript
// components/studios/knowledge/KnowledgeStudio.tsx
import { FC, useState, useEffect } from 'react';
import { Tabs, message, Modal, Input } from 'antd';
import { useKnowledgeStore } from './store/knowledgeStore';
import { PageHeading } from '../shared/PageHeading';
import { Metrics } from '../shared/Metrics';
import { AssetBrowser } from '../shared/AssetBrowser';
import { DocumentManagementTab } from './tabs/DocumentManagementTab';
import { ParserConfigTab } from './tabs/ParserConfigTab';
import { SnapshotTab } from './tabs/SnapshotTab';
import { ACLTab } from './tabs/ACLTab';
import { SearchTestTab } from './tabs/SearchTestTab';
import { StudioActions } from '../shared/StudioActions';

export const KnowledgeStudio: FC = () => {
  const store = useKnowledgeStore();
  const [activeTab, setActiveTab] = useState('documents');
  const [freezeModalVisible, setFreezeModalVisible] = useState(false);
  const [freezeVersion, setFreezeVersion] = useState('1.0.0');

  useEffect(() => {
    store.loadKnowledgeAssets();
  }, []);

  const handleCreateKnowledge = async () => {
    try {
      await store.createKnowledgeAsset();
      message.success('知识库已创建');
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

  const docCount = store.activeDraft?.documents?.length || 0;
  const chunkCount = store.activeDraft?.documents?.reduce(
    (sum, doc) => sum + (doc.chunks?.length || 0), 0
  ) || 0;
  const snapshotCount = store.activeDraft?.snapshots?.length || 0;

  const metrics = [
    { label: '知识库数量', value: String(store.knowledgeAssets.length) },
    {
      label: '当前 Draft',
      value: store.activeDraft ? `rev.${store.activeDraft.revision}` : '—',
      note: store.activeDraft?.id
    },
    {
      label: '文档数',
      value: String(docCount)
    },
    {
      label: '分块数',
      value: String(chunkCount)
    },
    {
      label: '快照数',
      value: String(snapshotCount)
    }
  ];

  return (
    <div className="knowledge-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="KNOWLEDGE / DOCUMENT MANAGEMENT"
        title="Knowledge Studio"
        description="管理企业知识资产：文档导入、解析分块、快照版本、权限控制和检索测试"
        action="新建知识库"
        onAction={handleCreateKnowledge}
      />

      <Metrics items={metrics} />

      <div className="studio-layout">
        <AssetBrowser
          kind="Knowledge"
          assets={store.knowledgeAssets}
          activeAsset={store.activeKnowledge}
          drafts={store.drafts}
          activeDraft={store.activeDraft}
          onAsset={store.selectKnowledge}
          onDraft={store.selectDraft}
          onCreateAsset={handleCreateKnowledge}
          onCreateDraft={store.createDraft}
          busy={store.busy}
        />

        <div className="studio-editor">
          <Tabs activeKey={activeTab} onChange={setActiveTab}>
            <Tabs.TabPane tab="文档管理" key="documents">
              <DocumentManagementTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="解析配置" key="parser">
              <ParserConfigTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="知识快照" key="snapshots">
              <SnapshotTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="权限控制" key="acl">
              <ACLTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="检索测试" key="search">
              <SearchTestTab />
            </Tabs.TabPane>
          </Tabs>

          <StudioActions
            busy={store.busy}
            onSave={handleSave}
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

### 2.2 DocumentManagementTab 组件

```typescript
// components/studios/knowledge/tabs/DocumentManagementTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Table, Tag, Modal, Upload, Input, message, Space, Drawer, Descriptions, List, Popconfirm } from 'antd';
import {
  UploadOutlined,
  LinkOutlined,
  ImportOutlined,
  EyeOutlined,
  EditOutlined,
  DeleteOutlined,
  ReloadOutlined,
  BlockOutlined
} from '@ant-design/icons';
import { useKnowledgeStore } from '../store/knowledgeStore';
import { UploadDocumentModal } from '../components/UploadDocumentModal';
import { ImportUrlModal } from '../components/ImportUrlModal';
import { BatchImportModal } from '../components/BatchImportModal';
import { DocumentDetailPanel } from '../components/DocumentDetailPanel';
import { DocumentPreviewModal } from '../components/DocumentPreviewModal';
import type { KnowledgeDocument } from '../types/knowledge';

export const DocumentManagementTab: FC = () => {
  const store = useKnowledgeStore();
  const [uploadModalVisible, setUploadModalVisible] = useState(false);
  const [importUrlModalVisible, setImportUrlModalVisible] = useState(false);
  const [batchImportModalVisible, setBatchImportModalVisible] = useState(false);
  const [detailDrawerVisible, setDetailDrawerVisible] = useState(false);
  const [previewModalVisible, setPreviewModalVisible] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<KnowledgeDocument | null>(null);

  const documents = store.activeDraft?.documents || [];

  const handleViewDetail = (doc: KnowledgeDocument) => {
    setSelectedDocument(doc);
    setDetailDrawerVisible(true);
  };

  const handlePreview = async (doc: KnowledgeDocument) => {
    setSelectedDocument(doc);
    try {
      const preview = await store.getDocumentPreview(doc.id);
      setPreviewModalVisible(true);
    } catch (error) {
      message.error(`预览失败：${error.message}`);
    }
  };

  const handleReparse = async (doc: KnowledgeDocument) => {
    try {
      await store.reparseDocument(doc.id);
      message.success('重新解析已启动');
    } catch (error) {
      message.error(`解析失败：${error.message}`);
    }
  };

  const handleDelete = async (docId: string) => {
    try {
      await store.deleteDocument(docId);
      message.success('文档已删除');
    } catch (error) {
      message.error(`删除失败：${error.message}`);
    }
  };

  const fileTypeColor: Record<string, string> = {
    pdf: 'red',
    word: 'blue',
    markdown: 'green',
    html: 'orange',
    txt: 'default'
  };

  const parseStatusTag: Record<string, { color: string; text: string }> = {
    pending: { color: 'gold', text: '待解析' },
    parsing: { color: 'processing', text: '解析中' },
    completed: { color: 'success', text: '已完成' },
    failed: { color: 'error', text: '失败' }
  };

  const columns = [
    {
      title: '文档 ID',
      dataIndex: 'id',
      key: 'id',
      width: 120,
      render: (id: string) => <code>{id}</code>
    },
    { title: '标题', dataIndex: 'title', key: 'title', width: 200, ellipsis: true },
    {
      title: '类型',
      dataIndex: 'fileType',
      key: 'fileType',
      width: 80,
      render: (type: string) => <Tag color={fileTypeColor[type]}>{type?.toUpperCase()}</Tag>
    },
    {
      title: '大小',
      dataIndex: 'fileSize',
      key: 'fileSize',
      width: 80,
      render: (size: number) => {
        if (size < 1024) return `${size}B`;
        if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)}KB`;
        return `${(size / (1024 * 1024)).toFixed(1)}MB`;
      }
    },
    {
      title: '分块数',
      key: 'chunks',
      width: 80,
      render: (_: any, record: KnowledgeDocument) => record.chunks?.length || 0
    },
    {
      title: '状态',
      dataIndex: 'parseStatus',
      key: 'parseStatus',
      width: 80,
      render: (status: string) => {
        const config = parseStatusTag[status] || { color: 'default', text: status };
        return <Tag color={config.color}>{config.text}</Tag>;
      }
    },
    {
      title: '操作',
      key: 'actions',
      width: 200,
      render: (_: any, record: KnowledgeDocument) => (
        <Space>
          <Button type="link" size="small" icon={<EyeOutlined />} onClick={() => handleViewDetail(record)}>
            查看
          </Button>
          <Button type="link" size="small" icon={<EyeOutlined />} onClick={() => handlePreview(record)}>
            预览
          </Button>
          <Button type="link" size="small" icon={<ReloadOutlined />} onClick={() => handleReparse(record)} disabled={store.busy}>
            重新解析
          </Button>
          <Popconfirm title="确定删除该文档？" onConfirm={() => handleDelete(record.id)} disabled={store.busy}>
            <Button type="link" size="small" icon={<DeleteOutlined />} danger disabled={store.busy}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      )
    }
  ];

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个知识库</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="document-management-tab">
      <Card
        title="文档列表"
        extra={
          <Space>
            <Button type="primary" icon={<UploadOutlined />} onClick={() => setUploadModalVisible(true)} disabled={store.busy}>
              上传文档
            </Button>
            <Button icon={<LinkOutlined />} onClick={() => setImportUrlModalVisible(true)} disabled={store.busy}>
              从 URL 导入
            </Button>
            <Button icon={<ImportOutlined />} onClick={() => setBatchImportModalVisible(true)} disabled={store.busy}>
              批量导入
            </Button>
          </Space>
        }
      >
        <Table
          dataSource={documents}
          columns={columns}
          rowKey="id"
          size="small"
          loading={store.busy}
          pagination={{ pageSize: 10 }}
        />
      </Card>

      <Drawer
        title="文档详情"
        open={detailDrawerVisible}
        onClose={() => setDetailDrawerVisible(false)}
        width={600}
      >
        {selectedDocument && (
          <DocumentDetailPanel
            document={selectedDocument}
            onViewChunks={() => {
              // show chunks in drawer
            }}
          />
        )}
      </Drawer>

      <UploadDocumentModal
        visible={uploadModalVisible}
        onUpload={async (file, title, tags, metadata) => {
          try {
            await store.uploadDocument(file, title, tags, metadata);
            setUploadModalVisible(false);
            message.success('文档已上传');
          } catch (error) {
            message.error(`上传失败：${error.message}`);
          }
        }}
        onCancel={() => setUploadModalVisible(false)}
      />

      <ImportUrlModal
        visible={importUrlModalVisible}
        onImport={async (url, depth, selector) => {
          try {
            await store.importFromUrl(url, depth, selector);
            setImportUrlModalVisible(false);
            message.success('导入成功');
          } catch (error) {
            message.error(`导入失败：${error.message}`);
          }
        }}
        onCancel={() => setImportUrlModalVisible(false)}
      />

      <BatchImportModal
        visible={batchImportModalVisible}
        onImport={async (files, fileTypes, recursive) => {
          try {
            await store.batchImport(files, fileTypes, recursive);
            setBatchImportModalVisible(false);
            message.success('批量导入成功');
          } catch (error) {
            message.error(`导入失败：${error.message}`);
          }
        }}
        onCancel={() => setBatchImportModalVisible(false)}
      />

      <DocumentPreviewModal
        visible={previewModalVisible}
        document={selectedDocument}
        onClose={() => setPreviewModalVisible(false)}
      />
    </div>
  );
};
```

### 2.3 UploadDocumentModal 组件

```typescript
// components/studios/knowledge/components/UploadDocumentModal.tsx
import { FC, useState } from 'react';
import { Modal, Upload, Input, Select, Form, message, Tag } from 'antd';
import { InboxOutlined } from '@ant-design/icons';

const { Dragger } = Upload;

interface UploadDocumentModalProps {
  visible: boolean;
  onUpload: (file: File, title: string, tags: string[], metadata: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}

const ACCEPTED_TYPES = ['.pdf', '.doc', '.docx', '.md', '.html', '.txt'];

export const UploadDocumentModal: FC<UploadDocumentModalProps> = ({
  visible,
  onUpload,
  onCancel
}) => {
  const [form] = Form.useForm();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const handleOk = async () => {
    if (!selectedFile) {
      message.warning('请选择文件');
      return;
    }

    try {
      const values = await form.validateFields();
      await onUpload(
        selectedFile,
        values.title,
        values.tags || [],
        values.metadata || {}
      );
      form.resetFields();
      setSelectedFile(null);
    } catch (error: any) {
      // validation failed
    }
  };

  return (
    <Modal
      title="上传文档"
      open={visible}
      onOk={handleOk}
      onCancel={() => {
        onCancel();
        form.resetFields();
        setSelectedFile(null);
      }}
      width={600}
      destroyOnClose
    >
      <Form form={form} layout="vertical">
        <Form.Item label="选择文件" required>
          <Dragger
            accept={ACCEPTED_TYPES.join(',')}
            beforeUpload={(file) => {
              setSelectedFile(file);
              return false;
            }}
            maxCount={1}
          >
            <p className="ant-upload-drag-icon">
              <InboxOutlined />
            </p>
            <p className="ant-upload-text">点击或拖拽文件到此区域上传</p>
            <p className="ant-upload-hint">
              支持 PDF、Word、Markdown、HTML、TXT 格式
            </p>
          </Dragger>
          {selectedFile && (
            <Tag color="blue" style={{ marginTop: 8 }}>
              {selectedFile.name} ({(selectedFile.size / 1024).toFixed(1)}KB)
            </Tag>
          )}
        </Form.Item>

        <Form.Item
          label="文档标题"
          name="title"
          rules={[{ required: true, message: '请输入文档标题' }]}
        >
          <Input placeholder="如：制造流程手册" />
        </Form.Item>

        <Form.Item label="标签" name="tags">
          <Select
            mode="tags"
            placeholder="输入标签后回车"
            tokenSeparators={[',']}
          />
        </Form.Item>

        <Form.Item label="作者" name={['metadata', 'author']}>
          <Input placeholder="文档作者" />
        </Form.Item>

        <Form.Item label="部门" name={['metadata', 'department']}>
          <Input placeholder="所属部门" />
        </Form.Item>

        <Form.Item label="版本" name={['metadata', 'version']}>
          <Input placeholder="如 v1.0" />
        </Form.Item>
      </Form>
    </Modal>
  );
};
```

### 2.4 DocumentDetailPanel 组件

```typescript
// components/studios/knowledge/components/DocumentDetailPanel.tsx
import { FC } from 'react';
import { Descriptions, Tag, Card, List, Statistic, Row, Col, Button, Space } from 'antd';
import { BlockOutlined } from '@ant-design/icons';
import type { KnowledgeDocument } from '../types/knowledge';

interface DocumentDetailPanelProps {
  document: KnowledgeDocument;
  onViewChunks: () => void;
}

export const DocumentDetailPanel: FC<DocumentDetailPanelProps> = ({
  document,
  onViewChunks
}) => {
  const chunks = document.chunks || [];
  const totalChars = chunks.reduce((sum, c) => sum + c.content.length, 0);
  const avgChunkSize = chunks.length > 0 ? Math.round(totalChars / chunks.length) : 0;
  const maxChunkSize = chunks.length > 0 ? Math.max(...chunks.map(c => c.content.length)) : 0;
  const minChunkSize = chunks.length > 0 ? Math.min(...chunks.map(c => c.content.length)) : 0;

  return (
    <div className="document-detail-panel">
      <Descriptions bordered size="small" column={2}>
        <Descriptions.Item label="文档 ID"><code>{document.id}</code></Descriptions.Item>
        <Descriptions.Item label="标题">{document.title}</Descriptions.Item>
        <Descriptions.Item label="来源 URI" span={2}><code>{document.sourceUri}</code></Descriptions.Item>
        <Descriptions.Item label="文件类型">
          <Tag>{document.fileType?.toUpperCase()}</Tag>
        </Descriptions.Item>
        <Descriptions.Item label="文件大小">
          {(document.fileSize / 1024).toFixed(1)} KB
        </Descriptions.Item>
        <Descriptions.Item label="上传时间" span={2}>
          {new Date(document.createdAt).toLocaleString('zh-CN')}
        </Descriptions.Item>
        <Descriptions.Item label="内容摘要" span={2}>
          {document.contentDigest ? <code>{document.contentDigest}</code> : '-'}
        </Descriptions.Item>
      </Descriptions>

      {document.metadata && Object.keys(document.metadata).length > 0 && (
        <Card title="元数据" size="small" style={{ marginTop: 16 }}>
          <Descriptions bordered size="small" column={2}>
            {Object.entries(document.metadata).map(([key, value]) => (
              <Descriptions.Item key={key} label={key}>
                {String(value)}
              </Descriptions.Item>
            ))}
          </Descriptions>
        </Card>
      )}

      <Card title="分块统计" size="small" style={{ marginTop: 16 }}>
        <Row gutter={16}>
          <Col span={6}>
            <Statistic title="总分块数" value={chunks.length} />
          </Col>
          <Col span={6}>
            <Statistic title="平均块大小" value={avgChunkSize} suffix="字符" />
          </Col>
          <Col span={6}>
            <Statistic title="最大块" value={maxChunkSize} suffix="字符" />
          </Col>
          <Col span={6}>
            <Statistic title="最小块" value={minChunkSize} suffix="字符" />
          </Col>
        </Row>

        <Button
          type="link"
          icon={<BlockOutlined />}
          onClick={onViewChunks}
          style={{ marginTop: 8 }}
        >
          查看分块详情
        </Button>
      </Card>
    </div>
  );
};
```

### 2.5 ParserConfigTab 组件

```typescript
// components/studios/knowledge/tabs/ParserConfigTab.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Form, Select, Radio, InputNumber, Checkbox, Button, message, Space, Modal, Table } from 'antd';
import { useKnowledgeStore } from '../store/knowledgeStore';
import type { ParserConfig, DocumentChunk } from '../types/knowledge';

export const ParserConfigTab: FC = => {
  const store = useKnowledgeStore();
  const [form] = Form.useForm();
  const [testModalVisible, setTestModalVisible] = useState(false);
  const [testResult, setTestResult] = useState<{ chunks: DocumentChunk[]; durationMs: number } | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (store.activeDraft?.parserConfig) {
      form.setFieldsValue(store.activeDraft.parserConfig);
    }
  }, [store.activeDraft, form]);

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      await store.updateParserConfig(values as ParserConfig);
      message.success('配置已保存');
    } catch (error) {
      message.error(`保存失败：${error.message}`);
    }
  };

  const handleReset = () => {
    form.setFieldsValue({
      defaultParser: 'general-text-v1.2',
      chunkingStrategy: 'paragraph',
      targetChunkSize: 512,
      maxChunkSize: 800,
      minChunkSize: 100,
      overlapSize: 50,
      keepSentenceIntegrity: true,
      preserveHeadingContext: true,
      removeBlankLines: false,
      removeSpecialChars: false,
      extractTitle: true,
      extractAuthor: true,
      extractCreatedAt: true,
      extractKeywords: true,
      extractSummary: false,
      extractStructure: false
    });
  };

  const handleTestParser = async () => {
    setTesting(true);
    try {
      const result = await store.testParser();
      setTestResult(result);
      message.success(`测试完成，耗时 ${result.durationMs}ms`);
    } catch (error) {
      message.error(`测试失败：${error.message}`);
    } finally {
      setTesting(false);
    }
  };

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个知识库</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="parser-config-tab">
      <Form form={form} layout="vertical">
        <Card title="解析器选择" style={{ marginBottom: 16 }}>
          <Form.Item label="默认解析器" name="defaultParser">
            <Select>
              <Select.Option value="general-text-v1.2">通用文本解析器 v1.2</Select.Option>
              <Select.Option value="general-text-v1.1">通用文本解析器 v1.1</Select.Option>
              <Select.Option value="general-text-v1.0">通用文本解析器 v1.0</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item label="PDF 解析器" name={['fileTypeParsers', 'pdf']}>
            <Select allowClear placeholder="使用默认解析器">
              <Select.Option value="pdf-specialized-v2.0">PDF 专用解析器 v2.0</Select.Option>
              <Select.Option value="pdf-specialized-v1.5">PDF 专用解析器 v1.5</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item label="Word 解析器" name={['fileTypeParsers', 'word']}>
            <Select allowClear placeholder="使用默认解析器">
              <Select.Option value="office-v1.5">Office 解析器 v1.5</Select.Option>
              <Select.Option value="office-v1.0">Office 解析器 v1.0</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item label="Markdown 解析器" name={['fileTypeParsers', 'markdown']}>
            <Select allowClear placeholder="使用默认解析器">
              <Select.Option value="markdown-v1.0">Markdown 解析器 v1.0</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item label="HTML 解析器" name={['fileTypeParsers', 'html']}>
            <Select allowClear placeholder="使用默认解析器">
              <Select.Option value="html-v1.3">HTML 解析器 v1.3</Select.Option>
              <Select.Option value="html-v1.0">HTML 解析器 v1.0</Select.Option>
            </Select>
          </Form.Item>
        </Card>

        <Card title="分块策略" style={{ marginBottom: 16 }}>
          <Form.Item label="分块方式" name="chunkingStrategy">
            <Radio.Group>
              <Space direction="vertical">
                <Radio value="paragraph">按段落（推荐）</Radio>
                <Radio value="fixed-length">按固定长度</Radio>
                <Radio value="heading">按标题层级</Radio>
                <Radio value="custom">自定义规则</Radio>
              </Space>
            </Radio.Group>
          </Form.Item>

          <Form.Item label="块大小配置">
            <Space>
              <span>目标大小：</span>
              <Form.Item name="targetChunkSize" noStyle>
                <InputNumber min={64} max={2048} />
              </Form.Item>
              <span>字符</span>
            </Space>
          </Form.Item>

          <Form.Item>
            <Space>
              <span>最大大小：</span>
              <Form.Item name="maxChunkSize" noStyle>
                <InputNumber min={128} max={4096} />
              </Form.Item>
              <span>字符</span>
            </Space>
          </Form.Item>

          <Form.Item>
            <Space>
              <span>最小大小：</span>
              <Form.Item name="minChunkSize" noStyle>
                <InputNumber min={32} max={512} />
              </Form.Item>
              <span>字符</span>
            </Space>
          </Form.Item>

          <Form.Item>
            <Space>
              <span>重叠大小：</span>
              <Form.Item name="overlapSize" noStyle>
                <InputNumber min={0} max={256} />
              </Form.Item>
              <span>字符</span>
            </Space>
          </Form.Item>

          <Form.Item label="高级选项">
            <Space direction="vertical">
              <Form.Item name="keepSentenceIntegrity" valuePropName="checked" noStyle>
                <Checkbox>保持句子完整性</Checkbox>
              </Form.Item>
              <Form.Item name="preserveHeadingContext" valuePropName="checked" noStyle>
                <Checkbox>保留标题上下文</Checkbox>
              </Form.Item>
              <Form.Item name="removeBlankLines" valuePropName="checked" noStyle>
                <Checkbox>去除空白行</Checkbox>
              </Form.Item>
              <Form.Item name="removeSpecialChars" valuePropName="checked" noStyle>
                <Checkbox>去除特殊字符</Checkbox>
              </Form.Item>
            </Space>
          </Form.Item>
        </Card>

        <Card title="元数据提取" style={{ marginBottom: 16 }}>
          <Form.Item label="自动提取以下元数据">
            <Space direction="vertical">
              <Form.Item name="extractTitle" valuePropName="checked" noStyle>
                <Checkbox>标题（从文档属性或第一行）</Checkbox>
              </Form.Item>
              <Form.Item name="extractAuthor" valuePropName="checked" noStyle>
                <Checkbox>作者（从文档属性）</Checkbox>
              </Form.Item>
              <Form.Item name="extractCreatedAt" valuePropName="checked" noStyle>
                <Checkbox>创建时间（从文档属性）</Checkbox>
              </Form.Item>
              <Form.Item name="extractKeywords" valuePropName="checked" noStyle>
                <Checkbox>关键词（从文档属性或内容分析）</Checkbox>
              </Form.Item>
              <Form.Item name="extractSummary" valuePropName="checked" noStyle>
                <Checkbox>摘要（AI 生成，会增加解析时间）</Checkbox>
              </Form.Item>
              <Form.Item name="extractStructure" valuePropName="checked" noStyle>
                <Checkbox>章节结构（从标题层级）</Checkbox>
              </Form.Item>
            </Space>
          </Form.Item>
        </Card>
      </Form>

      <Space>
        <Button type="primary" onClick={handleSave} disabled={store.busy}>
          保存配置
        </Button>
        <Button onClick={handleReset}>
          重置为默认
        </Button>
        <Button onClick={handleTestParser} loading={testing} disabled={store.busy}>
          测试解析
        </Button>
      </Space>

      <Modal
        title="测试解析结果"
        open={testModalVisible}
        onCancel={() => setTestModalVisible(false)}
        footer={null}
        width={800}
      >
        {testResult && (
          <div>
            <p>耗时：{testResult.durationMs}ms，分块数：{testResult.chunks.length}</p>
            <Table
              dataSource={testResult.chunks}
              columns={[
                { title: '序号', dataIndex: 'chunkIndex', key: 'chunkIndex', width: 60 },
                { title: '内容', dataIndex: 'content', key: 'content', ellipsis: true },
                {
                  title: '大小',
                  key: 'size',
                  width: 80,
                  render: (_: any, record: DocumentChunk) => `${record.content.length}字符`
                }
              ]}
              rowKey="id"
              size="small"
              pagination={{ pageSize: 5 }}
            />
          </div>
        )}
      </Modal>
    </div>
  );
};
```

### 2.6 SnapshotTab 组件

```typescript
// components/studios/knowledge/tabs/SnapshotTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Table, Tag, Modal, Form, Input, message, Space, Drawer, Descriptions, Statistic, Row, Col, Popconfirm, Select } from 'antd';
import { PlusOutlined, EyeOutlined, SwapOutlined, RollbackOutlined, DownloadOutlined } from '@ant-design/icons';
import { useKnowledgeStore } from '../store/knowledgeStore';
import { SnapshotDiffModal } from '../components/SnapshotDiffModal';
import type { KnowledgeSnapshot } from '../types/knowledge';

export const SnapshotTab: FC = () => {
  const store = useKnowledgeStore();
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [detailDrawerVisible, setDetailDrawerVisible] = useState(false);
  const [diffModalVisible, setDiffModalVisible] = useState(false);
  const [selectedSnapshot, setSelectedSnapshot] = useState<KnowledgeSnapshot | null>(null);
  const [compareSnapshotId, setCompareSnapshotId] = useState<string | null>(null);
  const [form] = Form.useForm();

  const snapshots = store.activeDraft?.snapshots || [];

  const handleCreate = async () => {
    try {
      const values = await form.validateFields();
      await store.createSnapshot(values.version, values.description);
      setCreateModalVisible(false);
      form.resetFields();
      message.success('快照已创建');
    } catch (error) {
      message.error(`创建失败：${error.message}`);
    }
  };

  const handleViewDetail = (snapshot: KnowledgeSnapshot) => {
    setSelectedSnapshot(snapshot);
    setDetailDrawerVisible(true);
  };

  const handleCompare = (snapshotId: string) => {
    setSelectedSnapshot(snapshots.find(s => s.id === snapshotId) || null);
    setDiffModalVisible(true);
  };

  const handleRollback = async (snapshotId: string) => {
    try {
      await store.rollbackToSnapshot(snapshotId);
      message.success('已回滚到快照');
    } catch (error) {
      message.error(`回滚失败：${error.message}`);
    }
  };

  const handleExport = async (snapshotId: string) => {
    try {
      await store.exportSnapshot(snapshotId);
      message.success('导出成功');
    } catch (error) {
      message.error(`导出失败：${error.message}`);
    }
  };

  const columns = [
    {
      title: '快照 ID',
      dataIndex: 'id',
      key: 'id',
      width: 120,
      render: (id: string) => <code>{id}</code>
    },
    { title: '版本', dataIndex: 'version', key: 'version', width: 100 },
    { title: '文档数', dataIndex: 'documentCount', key: 'documentCount', width: 80 },
    { title: '分块数', dataIndex: 'chunkCount', key: 'chunkCount', width: 80 },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 80,
      render: (status: string) => (
        status === 'frozen'
          ? <Tag color="green">已冻结</Tag>
          : <Tag color="gold">草稿</Tag>
      )
    },
    {
      title: '时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 160,
      render: (v: string) => new Date(v).toLocaleString('zh-CN')
    },
    {
      title: '操作',
      key: 'actions',
      width: 200,
      render: (_: any, record: KnowledgeSnapshot) => (
        <Space>
          <Button type="link" size="small" icon={<EyeOutlined />} onClick={() => handleViewDetail(record)}>
            查看
          </Button>
          <Button type="link" size="small" icon={<SwapOutlined />} onClick={() => handleCompare(record.id)}>
            对比
          </Button>
          <Popconfirm
            title="确定回滚到该快照？当前草稿的所有修改将丢失。"
            onConfirm={() => handleRollback(record.id)}
            disabled={store.busy}
          >
            <Button type="link" size="small" icon={<RollbackOutlined />} disabled={store.busy}>
              回滚
            </Button>
          </Popconfirm>
          <Button type="link" size="small" icon={<DownloadOutlined />} onClick={() => handleExport(record.id)}>
            导出
          </Button>
        </Space>
      )
    }
  ];

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个知识库</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="snapshot-tab">
      <Card
        title="快照列表"
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setCreateModalVisible(true)}
            disabled={store.busy}
          >
            创建快照
          </Button>
        }
      >
        <Table
          dataSource={snapshots}
          columns={columns}
          rowKey="id"
          size="small"
          loading={store.busy}
          pagination={{ pageSize: 10 }}
        />
      </Card>

      <Drawer
        title="快照详情"
        open={detailDrawerVisible}
        onClose={() => setDetailDrawerVisible(false)}
        width={600}
      >
        {selectedSnapshot && (
          <div>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="快照 ID"><code>{selectedSnapshot.id}</code></Descriptions.Item>
              <Descriptions.Item label="版本号">{selectedSnapshot.version}</Descriptions.Item>
              <Descriptions.Item label="创建时间">{new Date(selectedSnapshot.createdAt).toLocaleString('zh-CN')}</Descriptions.Item>
              <Descriptions.Item label="创建人">{selectedSnapshot.createdBy}</Descriptions.Item>
              <Descriptions.Item label="内容摘要" span={2}><code>{selectedSnapshot.contentDigest}</code></Descriptions.Item>
            </Descriptions>

            <Row gutter={16} style={{ marginTop: 16 }}>
              <Col span={8}>
                <Statistic title="文档数" value={selectedSnapshot.documentCount} />
              </Col>
              <Col span={8}>
                <Statistic title="分块数" value={selectedSnapshot.chunkCount} />
              </Col>
              <Col span={8}>
                <Statistic title="状态" value={selectedSnapshot.status === 'frozen' ? '已冻结' : '草稿'} />
              </Col>
            </Row>
          </div>
        )}
      </Drawer>

      <Modal
        title="创建快照"
        open={createModalVisible}
        onOk={handleCreate}
        onCancel={() => {
          setCreateModalVisible(false);
          form.resetFields();
        }}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="版本号"
            name="version"
            rules={[{ required: true, message: '请输入版本号' }]}
          >
            <Input placeholder="如 v1.2.0" />
          </Form.Item>
          <Form.Item label="版本说明" name="description">
            <Input.TextArea rows={3} placeholder="描述本次快照的内容变更" />
          </Form.Item>
        </Form>
      </Modal>

      <SnapshotDiffModal
        visible={diffModalVisible}
        snapshot={selectedSnapshot}
        snapshots={snapshots}
        onClose={() => setDiffModalVisible(false)}
      />
    </div>
  );
};
```

### 2.7 ACLTab 组件

```typescript
// components/studios/knowledge/tabs/ACLTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Table, Tag, Modal, Form, Input, Select, message, Space, Popconfirm, Collapse } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined, ExperimentOutlined } from '@ant-design/icons';
import { useKnowledgeStore } from '../store/knowledgeStore';
import type { ACLRule, KnowledgeDocument } from '../types/knowledge';

export const ACLTab: FC = () => {
  const store = useKnowledgeStore();
  const [ruleModalVisible, setRuleModalVisible] = useState(false);
  const [editingRule, setEditingRule] = useState<ACLRule | null>(null);
  const [testPanelVisible, setTestPanelVisible] = useState(false);
  const [testResult, setTestResult] = useState<{ allowed: boolean; reason: string } | null>(null);
  const [form] = Form.useForm();
  const [testForm] = Form.useForm();

  const aclRules = store.activeDraft?.aclRules || [];
  const documents = store.activeDraft?.documents || [];

  const handleSaveRule = async () => {
    try {
      const values = await form.validateFields();
      if (editingRule) {
        await store.updateACLRule(editingRule.id, values);
        message.success('规则已更新');
      } else {
        await store.addACLRule(values);
        message.success('规则已添加');
      }
      setRuleModalVisible(false);
      setEditingRule(null);
      form.resetFields();
    } catch (error) {
      message.error(`操作失败：${error.message}`);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    try {
      await store.deleteACLRule(ruleId);
      message.success('规则已删除');
    } catch (error) {
      message.error(`删除失败：${error.message}`);
    }
  };

  const handleTestPermission = async () => {
    try {
      const values = await testForm.validateFields();
      const result = await store.testPermission(values.userId, values.documentId, values.action);
      setTestResult(result);
    } catch (error) {
      message.error(`测试失败：${error.message}`);
    }
  };

  const ruleColumns = [
    { title: '角色', dataIndex: 'role', key: 'role', width: 120, render: (r: string) => <Tag color="blue">{r}</Tag> },
    { title: '作用域', dataIndex: 'scope', key: 'scope', width: 200, render: (s: string) => <code>{s}</code> },
    {
      title: '权限',
      dataIndex: 'permissions',
      key: 'permissions',
      width: 150,
      render: (perms: string[]) => (
        <Space>
          {perms.map(p => {
            const colorMap: Record<string, string> = { read: 'green', write: 'orange', admin: 'red' };
            return <Tag key={p} color={colorMap[p]}>{p}</Tag>;
          })}
        </Space>
      )
    },
    { title: '说明', dataIndex: 'description', key: 'description', ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      render: (_: any, record: ACLRule) => (
        <Space>
          <Button
            type="link"
            size="small"
            icon={<EditOutlined />}
            onClick={() => {
              setEditingRule(record);
              form.setFieldsValue(record);
              setRuleModalVisible(true);
            }}
            disabled={store.busy}
          />
          <Popconfirm title="确定删除该规则？" onConfirm={() => handleDeleteRule(record.id)} disabled={store.busy}>
            <Button type="link" size="small" icon={<DeleteOutlined />} danger disabled={store.busy} />
          </Popconfirm>
        </Space>
      )
    }
  ];

  const docPermissionColumns = [
    { title: '文档 ID', dataIndex: 'id', key: 'id', width: 120 },
    { title: '标题', dataIndex: 'title', key: 'title', width: 200 },
    {
      title: '继承 ACL',
      key: 'inherit',
      width: 80,
      render: (_: any, record: KnowledgeDocument) => (
        record.acl?.inheritParent !== false
          ? <Tag color="green">是</Tag>
          : <Tag color="orange">否</Tag>
      )
    },
    {
      title: '自定义权限',
      key: 'custom',
      render: (_: any, record: KnowledgeDocument) => {
        if (!record.acl?.customRules || record.acl.customRules.length === 0) return '-';
        return record.acl.customRules.map(r => `${r.role}: ${r.permissions.join(',')}`).join('; ');
      }
    }
  ];

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个知识库</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="acl-tab">
      <Card
        title="ACL 规则"
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditingRule(null);
              form.resetFields();
              setRuleModalVisible(true);
            }}
            disabled={store.busy}
          >
            添加规则
          </Button>
        }
      >
        <Table
          dataSource={aclRules}
          columns={ruleColumns}
          rowKey="id"
          size="small"
          loading={store.busy}
          pagination={false}
        />
      </Card>

      <Card title="文档级权限" style={{ marginTop: 16 }}>
        <Table
          dataSource={documents}
          columns={docPermissionColumns}
          rowKey="id"
          size="small"
          pagination={{ pageSize: 5 }}
        />
      </Card>

      <Card title="权限测试" style={{ marginTop: 16 }}>
        <Form form={testForm} layout="inline">
          <Form.Item label="测试用户" name="userId" rules={[{ required: true }]}>
            <Input placeholder="user123" style={{ width: 150 }} />
          </Form.Item>
          <Form.Item label="测试文档" name="documentId" rules={[{ required: true }]}>
            <Select placeholder="选择文档" style={{ width: 200 }}>
              {documents.map(doc => (
                <Select.Option key={doc.id} value={doc.id}>{doc.title} ({doc.id})</Select.Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item label="测试操作" name="action" rules={[{ required: true }]} initialValue="read">
            <Select style={{ width: 100 }}>
              <Select.Option value="read">读取</Select.Option>
              <Select.Option value="write">写入</Select.Option>
              <Select.Option value="admin">管理</Select.Option>
            </Select>
          </Form.Item>
          <Form.Item>
            <Button type="primary" icon={<ExperimentOutlined />} onClick={handleTestPermission}>
              测试权限
            </Button>
          </Form.Item>
        </Form>

        {testResult && (
          <div style={{ marginTop: 16 }}>
            <Tag color={testResult.allowed ? 'green' : 'red'}>
              {testResult.allowed ? '✓ 允许' : '✗ 拒绝'}
            </Tag>
            <span style={{ marginLeft: 8 }}>{testResult.reason}</span>
          </div>
        )}
      </Card>

      <Modal
        title={editingRule ? '编辑 ACL 规则' : '添加 ACL 规则'}
        open={ruleModalVisible}
        onOk={handleSaveRule}
        onCancel={() => {
          setRuleModalVisible(false);
          setEditingRule(null);
          form.resetFields();
        }}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item label="角色" name="role" rules={[{ required: true }]}>
            <Input placeholder="如 admin, editor, reader" />
          </Form.Item>
          <Form.Item label="作用域" name="scope" rules={[{ required: true }]}>
            <Input placeholder="如 knowledge.*, knowledge.public.*" />
          </Form.Item>
          <Form.Item label="权限" name="permissions" rules={[{ required: true }]}>
            <Select mode="multiple" placeholder="选择权限">
              <Select.Option value="read">只读</Select.Option>
              <Select.Option value="write">读写</Select.Option>
              <Select.Option value="admin">全部</Select.Option>
            </Select>
          </Form.Item>
          <Form.Item label="说明" name="description">
            <Input.TextArea rows={2} placeholder="规则说明" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
```

### 2.8 SearchTestTab 组件

```typescript
// components/studios/knowledge/tabs/SearchTestTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Form, Input, Select, InputNumber, Tag, List, Progress, message, Space, Statistic, Row, Col, Collapse, Modal } from 'antd';
import { SearchOutlined, SaveOutlined, PlusOutlined } from '@ant-design/icons';
import { useKnowledgeStore } from '../store/knowledgeStore';
import type { SearchResult, SearchFilters } from '../types/knowledge';

export const SearchTestTab: FC = () => {
  const store = useKnowledgeStore();
  const [form] = Form.useForm();
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchStats, setSearchStats] = useState<{ totalHits: number; durationMs: number } | null>(null);
  const [saveQueryModalVisible, setSaveQueryModalVisible] = useState(false);
  const [contextModalVisible, setContextModalVisible] = useState(false);
  const [selectedResult, setSelectedResult] = useState<SearchResult | null>(null);

  const handleSearch = async () => {
    try {
      const values = await form.validateFields();
      setSearching(true);

      const filters: SearchFilters = {};
      if (values.documentTypes && values.documentTypes.length > 0) {
        filters.documentTypes = values.documentTypes;
      }
      if (values.tags && values.tags.length > 0) {
        filters.tags = values.tags;
      }
      if (values.timeRange) {
        filters.timeRange = values.timeRange;
      }

      const result = await store.executeSearch({
        query: values.query,
        mode: values.mode,
        limit: values.limit || 10,
        minRelevance: values.minRelevance || 0.7,
        filters
      });

      setSearchResults(result.results);
      setSearchStats({ totalHits: result.totalHits, durationMs: result.durationMs });
      message.success(`找到 ${result.totalHits} 个结果，耗时 ${result.durationMs}ms`);
    } catch (error) {
      message.error(`检索失败：${error.message}`);
    } finally {
      setSearching(false);
    }
  };

  const handleSaveQuery = async () => {
    // save query logic
    setSaveQueryModalVisible(false);
    message.success('查询已保存');
  };

  const handleViewContext = (result: SearchResult) => {
    setSelectedResult(result);
    setContextModalVisible(true);
  };

  const handleCopyContent = (content: string) => {
    navigator.clipboard.writeText(content);
    message.success('已复制到剪贴板');
  };

  const handleMarkIrrelevant = async (resultId: string) => {
    try {
      await store.submitSearchFeedback(resultId, 'not-relevant');
      message.success('反馈已记录');
    } catch (error) {
      message.error(`反馈失败：${error.message}`);
    }
  };

  const relevanceColor = (relevance: number) => {
    if (relevance >= 0.9) return '#52c41a';
    if (relevance >= 0.7) return '#1890ff';
    if (relevance >= 0.5) return '#faad14';
    return '#ff4d4f';
  };

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个知识库</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="search-test-tab">
      <Card title="检索配置">
        <Form form={form} layout="vertical">
          <Form.Item label="查询" name="query" rules={[{ required: true, message: '请输入查询内容' }]}>
            <Input placeholder="如：制造流程中的质量检验步骤" />
          </Form.Item>

          <Form.Item label="检索模式" name="mode" initialValue="semantic">
            <Select>
              <Select.Option value="keyword">关键词检索</Select.Option>
              <Select.Option value="semantic">语义检索（推荐）</Select.Option>
              <Select.Option value="hybrid">混合检索</Select.Option>
            </Select>
          </Form.Item>

          <Row gutter={16}>
            <Col span={8}>
              <Form.Item label="结果数量" name="limit" initialValue={10}>
                <InputNumber min={1} max={100} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="最小相关度" name="minRelevance" initialValue={0.7}>
                <InputNumber min={0} max={1} step={0.1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="时间范围" name="timeRange">
                <Select allowClear placeholder="全部时间">
                  <Select.Option value="7d">最近 7 天</Select.Option>
                  <Select.Option value="30d">最近 30 天</Select.Option>
                  <Select.Option value="90d">最近 90 天</Select.Option>
                </Select>
              </Form.Item>
            </Col>
          </Row>

          <Form.Item label="文档类型过滤" name="documentTypes">
            <Select mode="multiple" placeholder="全部类型" allowClear>
              <Select.Option value="pdf">PDF</Select.Option>
              <Select.Option value="word">Word</Select.Option>
              <Select.Option value="markdown">Markdown</Select.Option>
              <Select.Option value="html">HTML</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item label="标签过滤" name="tags">
            <Select mode="tags" placeholder="输入标签" tokenSeparators={[',']} />
          </Form.Item>

          <Space>
            <Button type="primary" icon={<SearchOutlined />} onClick={handleSearch} loading={searching} disabled={store.busy}>
              执行检索
            </Button>
            <Button icon={<SaveOutlined />} onClick={() => setSaveQueryModalVisible(true)} disabled={!form.getFieldValue('query')}>
              保存查询
            </Button>
          </Space>
        </Form>
      </Card>

      {searchStats && (
        <Card
          title={`检索结果（找到 ${searchStats.totalHits} 个，耗时 ${searchStats.durationMs}ms）`}
          style={{ marginTop: 16 }}
        >
          <List
            dataSource={searchResults}
            renderItem={(result, index) => (
              <List.Item>
                <List.Item.Meta
                  avatar={
                    <div style={{ textAlign: 'center', minWidth: 60 }}>
                      <div style={{ fontSize: 12, color: '#666' }}>结果 {index + 1}</div>
                      <Progress
                        type="circle"
                        percent={Math.round(result.relevance * 100)}
                        size={40}
                        strokeColor={relevanceColor(result.relevance)}
                      />
                    </div>
                  }
                  title={
                    <Space>
                      <span>{result.documentTitle}</span>
                      <Tag>{result.documentId}</Tag>
                      <Tag color="blue">{result.chunkId}</Tag>
                    </Space>
                  }
                  description={
                    <div>
                      <div style={{ marginBottom: 8 }}>{result.content}</div>
                      <Space>
                        <Button type="link" size="small" onClick={() => handleViewContext(result)}>
                          查看上下文
                        </Button>
                        <Button type="link" size="small" onClick={() => handleCopyContent(result.content)}>
                          复制
                        </Button>
                        <Button type="link" size="small" danger onClick={() => handleMarkIrrelevant(result.id)}>
                          标记为不相关
                        </Button>
                      </Space>
                    </div>
                  }
                />
              </List.Item>
            )}
          />
        </Card>
      )}

      {store.searchStatistics && (
        <Card title="检索统计" style={{ marginTop: 16 }}>
          <Row gutter={16}>
            <Col span={6}>
              <Statistic title="总查询次数" value={store.searchStatistics.totalQueries} />
            </Col>
            <Col span={6}>
              <Statistic title="平均结果数" value={store.searchStatistics.avgResults} precision={1} />
            </Col>
            <Col span={6}>
              <Statistic title="平均相关度" value={store.searchStatistics.avgRelevance} precision={2} />
            </Col>
            <Col span={6}>
              <Statistic title="平均耗时" value={store.searchStatistics.avgDuration} suffix="ms" />
            </Col>
          </Row>
        </Card>
      )}

      <Modal
        title="上下文查看"
        open={contextModalVisible}
        onCancel={() => setContextModalVisible(false)}
        footer={null}
        width={700}
      >
        {selectedResult && (
          <div>
            <p><strong>文档：</strong>{selectedResult.documentTitle}</p>
            <p><strong>分块：</strong><code>{selectedResult.chunkId}</code></p>
            <Card size="small" style={{ marginTop: 8 }}>
              <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{selectedResult.contextContent || selectedResult.content}</pre>
            </Card>
          </div>
        )}
      </Modal>

      <Modal
        title="保存查询"
        open={saveQueryModalVisible}
        onOk={handleSaveQuery}
        onCancel={() => setSaveQueryModalVisible(false)}
      >
        <Form layout="vertical">
          <Form.Item label="查询名称" name="name" rules={[{ required: true }]}>
            <Input placeholder="如：质量检验步骤查询" />
          </Form.Item>
          <Form.Item label="查询描述" name="description">
            <Input.TextArea rows={2} placeholder="描述该查询的用途" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
```

---

## 3. Zustand Store

```typescript
// components/studios/knowledge/store/knowledgeStore.ts
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { knowledgeApi } from '../api/knowledgeApi';
import type {
  KnowledgeAsset,
  KnowledgeDraft,
  KnowledgeDocument,
  DocumentChunk,
  KnowledgeSnapshot,
  ACLRule,
  ParserConfig,
  SearchResult,
  SearchQuery,
  SearchStatistics
} from '../types/knowledge';

interface KnowledgeState {
  knowledgeAssets: KnowledgeAsset[];
  drafts: KnowledgeDraft[];
  activeKnowledge: KnowledgeAsset | null;
  activeDraft: KnowledgeDraft | null;

  searchStatistics: SearchStatistics | null;

  busy: boolean;
  error: string | null;

  loadKnowledgeAssets: () => Promise<void>;
  createKnowledgeAsset: () => Promise<void>;
  selectKnowledge: (id: string) => void;
  selectDraft: (draftId: string) => void;
  createDraft: () => Promise<void>;
  saveDraft: () => Promise<void>;
  updateDraft: (draft: KnowledgeDraft) => void;
  loadDrafts: (assetId: string) => Promise<void>;

  uploadDocument: (file: File, title: string, tags: string[], metadata: Record<string, unknown>) => Promise<void>;
  importFromUrl: (url: string, depth: number, selector?: string) => Promise<void>;
  batchImport: (files: File[], fileTypes: string[], recursive: boolean) => Promise<void>;
  deleteDocument: (documentId: string) => Promise<void>;
  getDocumentPreview: (documentId: string) => Promise<{ content: string; contentType: string }>;
  getDocumentChunks: (documentId: string) => Promise<DocumentChunk[]>;
  reparseDocument: (documentId: string) => Promise<void>;

  updateParserConfig: (config: ParserConfig) => Promise<void>;
  testParser: () => Promise<{ chunks: DocumentChunk[]; durationMs: number }>;

  createSnapshot: (version: string, description?: string) => Promise<void>;
  rollbackToSnapshot: (snapshotId: string) => Promise<void>;
  exportSnapshot: (snapshotId: string) => Promise<void>;
  getSnapshotDiff: (snapshotId: string, compareId: string) => Promise<any>;

  addACLRule: (rule: Omit<ACLRule, 'id' | 'draftId' | 'createdBy' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  updateACLRule: (ruleId: string, updates: Partial<ACLRule>) => Promise<void>;
  deleteACLRule: (ruleId: string) => Promise<void>;
  testPermission: (userId: string, documentId: string, action: string) => Promise<{ allowed: boolean; reason: string }>;

  executeSearch: (query: SearchQuery) => Promise<{ results: SearchResult[]; totalHits: number; durationMs: number }>;
  submitSearchFeedback: (resultId: string, feedback: 'relevant' | 'not-relevant') => Promise<void>;
  loadSearchStatistics: () => Promise<void>;

  freezeVersion: (version: string) => Promise<void>;
}

export const useKnowledgeStore = create<KnowledgeState>()(
  immer((set, get) => ({
    knowledgeAssets: [],
    drafts: [],
    activeKnowledge: null,
    activeDraft: null,
    searchStatistics: null,
    busy: false,
    error: null,

    loadKnowledgeAssets: async () => {
      set((state) => { state.busy = true; });
      try {
        const assets = await knowledgeApi.list();
        set((state) => {
          state.knowledgeAssets = assets;
          state.busy = false;
        });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    createKnowledgeAsset: async () => {
      set((state) => { state.busy = true; });
      try {
        const newAsset = await knowledgeApi.create({
          kind: 'Knowledge',
          name: `knowledge.new-${Date.now()}`,
          description: '',
          parserVersion: 'general-text-v1.2'
        });
        set((state) => {
          state.knowledgeAssets.push(newAsset);
          state.activeKnowledge = newAsset;
          state.busy = false;
        });
        await get().loadDrafts(newAsset.id);
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    selectKnowledge: (id: string) => {
      const asset = get().knowledgeAssets.find(a => a.id === id);
      set((state) => {
        state.activeKnowledge = asset || null;
      });
      if (asset) {
        get().loadDrafts(asset.id);
      }
    },

    selectDraft: (draftId: string) => {
      const draft = get().drafts.find(d => d.id === draftId);
      set((state) => {
        state.activeDraft = draft || null;
      });
    },

    createDraft: async () => {
      const { activeKnowledge } = get();
      if (!activeKnowledge) return;

      set((state) => { state.busy = true; });
      try {
        const draft = await knowledgeApi.createDraft(activeKnowledge.id);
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

    loadDrafts: async (assetId: string) => {
      try {
        const drafts = await knowledgeApi.listDrafts(assetId);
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
        const updated = await knowledgeApi.updateDraft(activeDraft.id, activeDraft);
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

    uploadDocument: async (file, title, tags, metadata) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        const result = await knowledgeApi.uploadDocument(activeDraft.id, file, title, tags, metadata);
        const newDoc: KnowledgeDocument = {
          id: result.documentId,
          draftId: activeDraft.id,
          title,
          sourceUri: `upload://${file.name}`,
          sourceGeneration: 'draft',
          contentDigest: '',
          fileType: file.name.split('.').pop() as any,
          fileSize: file.size,
          metadata,
          parseStatus: 'pending',
          chunks: [],
          createdBy: 'current-user',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        set((state) => {
          if (state.activeDraft) {
            state.activeDraft.documents.push(newDoc);
          }
          state.busy = false;
        });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    importFromUrl: async (url, depth, selector) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        const result = await knowledgeApi.importFromUrl(activeDraft.id, url, depth, selector);
        set((state) => { state.busy = false; });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    batchImport: async (files, fileTypes, recursive) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        await knowledgeApi.batchImport(activeDraft.id, files, fileTypes, recursive);
        set((state) => { state.busy = false; });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    deleteDocument: async (documentId) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      try {
        await knowledgeApi.deleteDocument(activeDraft.id, documentId);
        set((state) => {
          if (state.activeDraft) {
            state.activeDraft.documents = state.activeDraft.documents.filter(d => d.id !== documentId);
          }
        });
      } catch (error: any) {
        set((state) => { state.error = error.message; });
      }
    },

    getDocumentPreview: async (documentId) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');
      return knowledgeApi.getDocumentPreview(activeDraft.id, documentId);
    },

    getDocumentChunks: async (documentId) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');
      return knowledgeApi.getDocumentChunks(activeDraft.id, documentId);
    },

    reparseDocument: async (documentId) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        await knowledgeApi.reparseDocument(activeDraft.id, documentId);
        set((state) => { state.busy = false; });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    updateParserConfig: async (config) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      try {
        await knowledgeApi.updateParserConfig(activeDraft.id, config);
        set((state) => {
          if (state.activeDraft) {
            state.activeDraft.parserConfig = config;
          }
        });
      } catch (error: any) {
        set((state) => { state.error = error.message; });
      }
    },

    testParser: async () => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');
      return knowledgeApi.testParser(activeDraft.id);
    },

    createSnapshot: async (version, description) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        const result = await knowledgeApi.createSnapshot(activeDraft.id, version, description);
        const newSnapshot: KnowledgeSnapshot = {
          id: result.snapshotId,
          draftId: activeDraft.id,
          version,
          description,
          sourceGeneration: 'draft',
          contentDigest: result.contentDigest,
          documentCount: activeDraft.documents.length,
          chunkCount: activeDraft.documents.reduce((sum, d) => sum + (d.chunks?.length || 0), 0),
          status: 'frozen',
          createdBy: 'current-user',
          createdAt: new Date().toISOString()
        };
        set((state) => {
          if (state.activeDraft) {
            state.activeDraft.snapshots.push(newSnapshot);
          }
          state.busy = false;
        });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    rollbackToSnapshot: async (snapshotId) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        await knowledgeApi.rollbackToSnapshot(activeDraft.id, snapshotId);
        set((state) => { state.busy = false; });
        await get().loadDrafts(get().activeKnowledge!.id);
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    exportSnapshot: async (snapshotId) => {
      const { activeDraft } = get();
      if (!activeDraft) return;
      await knowledgeApi.exportSnapshot(activeDraft.id, snapshotId);
    },

    getSnapshotDiff: async (snapshotId, compareId) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');
      return knowledgeApi.getSnapshotDiff(activeDraft.id, snapshotId, compareId);
    },

    addACLRule: async (rule) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const newRule: ACLRule = {
        ...rule,
        id: `acl_${Date.now()}`,
        draftId: activeDraft.id,
        createdBy: 'current-user',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.aclRules.push(newRule);
        }
      });
    },

    updateACLRule: async (ruleId, updates) => {
      set((state) => {
        if (state.activeDraft) {
          const rule = state.activeDraft.aclRules.find(r => r.id === ruleId);
          if (rule) {
            Object.assign(rule, updates, { updatedAt: new Date().toISOString() });
          }
        }
      });
    },

    deleteACLRule: async (ruleId) => {
      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.aclRules = state.activeDraft.aclRules.filter(r => r.id !== ruleId);
        }
      });
    },

    testPermission: async (userId, documentId, action) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');
      return knowledgeApi.testPermission(activeDraft.id, userId, documentId, action);
    },

    executeSearch: async (query) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      set((state) => { state.busy = true; });
      try {
        const result = await knowledgeApi.executeSearch(activeDraft.id, query);
        set((state) => { state.busy = false; });
        return result;
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
        throw error;
      }
    },

    submitSearchFeedback: async (resultId, feedback) => {
      const { activeDraft } = get();
      if (!activeDraft) return;
      await knowledgeApi.submitSearchFeedback(activeDraft.id, resultId, feedback);
    },

    loadSearchStatistics: async () => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      try {
        const stats = await knowledgeApi.getSearchStatistics(activeDraft.id);
        set((state) => {
          state.searchStatistics = stats;
        });
      } catch (error: any) {
        set((state) => { state.error = error.message; });
      }
    },

    freezeVersion: async (version) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      set((state) => { state.busy = true; });
      try {
        await knowledgeApi.freezeVersion(activeDraft.id, version);
        set((state) => { state.busy = false; });
        if (get().activeKnowledge) {
          await get().loadDrafts(get().activeKnowledge.id);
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
// components/studios/knowledge/api/knowledgeApi.ts
import { apiClient } from '../../../api/client';
import type {
  KnowledgeAsset,
  KnowledgeDraft,
  KnowledgeDocument,
  DocumentChunk,
  KnowledgeSnapshot,
  ACLRule,
  ParserConfig,
  SearchResult,
  SearchQuery,
  SearchStatistics
} from '../types/knowledge';

export const knowledgeApi = {
  list: async (): Promise<KnowledgeAsset[]> => {
    const response = await apiClient.get<{ items: KnowledgeAsset[] }>('/assets?kind=Knowledge');
    return response.items;
  },

  get: async (id: string): Promise<KnowledgeAsset> => {
    return apiClient.get<KnowledgeAsset>(`/assets/${encodeURIComponent(id)}`);
  },

  create: async (data: Partial<KnowledgeAsset>): Promise<KnowledgeAsset> => {
    return apiClient.post<KnowledgeAsset>('/assets', data);
  },

  listDrafts: async (assetId: string): Promise<KnowledgeDraft[]> => {
    const response = await apiClient.get<{ items: KnowledgeDraft[] }>(
      `/assets/${encodeURIComponent(assetId)}/drafts`
    );
    return response.items;
  },

  createDraft: async (assetId: string): Promise<KnowledgeDraft> => {
    return apiClient.post<KnowledgeDraft>(`/assets/${encodeURIComponent(assetId)}/drafts`);
  },

  updateDraft: async (draftId: string, data: Partial<KnowledgeDraft>): Promise<KnowledgeDraft> => {
    return apiClient.patch<KnowledgeDraft>(`/assets/drafts/${encodeURIComponent(draftId)}`, data);
  },

  freezeVersion: async (draftId: string, version: string): Promise<{ versionId: string }> => {
    return apiClient.post(`/assets/drafts/${encodeURIComponent(draftId)}/freeze`, { version });
  },

  uploadDocument: async (draftId: string, file: File, title: string, tags: string[], metadata: Record<string, unknown>): Promise<{ documentId: string; parseStatus: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('title', title);
    formData.append('tags', JSON.stringify(tags));
    formData.append('metadata', JSON.stringify(metadata));
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/documents`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },

  importFromUrl: async (draftId: string, url: string, depth: number, selector?: string): Promise<{ documentId: string; parseStatus: string }> => {
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/import-url`, { url, depth, selector });
  },

  batchImport: async (draftId: string, files: File[], fileTypes: string[], recursive: boolean): Promise<{ documentIds: string[]; parseStatus: string }> => {
    const formData = new FormData();
    files.forEach(f => formData.append('files', f));
    formData.append('fileTypes', JSON.stringify(fileTypes));
    formData.append('recursive', String(recursive));
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/batch-import`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },

  getDocuments: async (draftId: string): Promise<KnowledgeDocument[]> => {
    const response = await apiClient.get<{ items: KnowledgeDocument[] }>(
      `/studio/knowledge/${encodeURIComponent(draftId)}/documents`
    );
    return response.items;
  },

  getDocument: async (draftId: string, documentId: string): Promise<KnowledgeDocument> => {
    return apiClient.get<KnowledgeDocument>(
      `/studio/knowledge/${encodeURIComponent(draftId)}/documents/${encodeURIComponent(documentId)}`
    );
  },

  updateDocument: async (draftId: string, documentId: string, updates: Partial<KnowledgeDocument>): Promise<void> => {
    return apiClient.put(
      `/studio/knowledge/${encodeURIComponent(draftId)}/documents/${encodeURIComponent(documentId)}`,
      updates
    );
  },

  deleteDocument: async (draftId: string, documentId: string): Promise<void> => {
    return apiClient.delete(
      `/studio/knowledge/${encodeURIComponent(draftId)}/documents/${encodeURIComponent(documentId)}`
    );
  },

  getDocumentPreview: async (draftId: string, documentId: string): Promise<{ content: string; contentType: string }> => {
    return apiClient.get(
      `/studio/knowledge/${encodeURIComponent(draftId)}/documents/${encodeURIComponent(documentId)}/preview`
    );
  },

  getDocumentChunks: async (draftId: string, documentId: string): Promise<DocumentChunk[]> => {
    const response = await apiClient.get<{ items: DocumentChunk[] }>(
      `/studio/knowledge/${encodeURIComponent(draftId)}/documents/${encodeURIComponent(documentId)}/chunks`
    );
    return response.items;
  },

  reparseDocument: async (draftId: string, documentId: string): Promise<{ parseStatus: string }> => {
    return apiClient.post(
      `/studio/knowledge/${encodeURIComponent(draftId)}/documents/${encodeURIComponent(documentId)}/reparse`
    );
  },

  getParserConfig: async (draftId: string): Promise<ParserConfig> => {
    return apiClient.get<ParserConfig>(`/studio/knowledge/${encodeURIComponent(draftId)}/parser-config`);
  },

  updateParserConfig: async (draftId: string, config: ParserConfig): Promise<void> => {
    return apiClient.patch(`/studio/knowledge/${encodeURIComponent(draftId)}/parser-config`, config);
  },

  testParser: async (draftId: string): Promise<{ chunks: DocumentChunk[]; durationMs: number }> => {
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/test-parser`);
  },

  createSnapshot: async (draftId: string, version: string, description?: string): Promise<{ snapshotId: string; contentDigest: string }> => {
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/snapshots`, { version, description });
  },

  getSnapshots: async (draftId: string): Promise<KnowledgeSnapshot[]> => {
    const response = await apiClient.get<{ items: KnowledgeSnapshot[] }>(
      `/studio/knowledge/${encodeURIComponent(draftId)}/snapshots`
    );
    return response.items;
  },

  getSnapshot: async (draftId: string, snapshotId: string): Promise<KnowledgeSnapshot> => {
    return apiClient.get(
      `/studio/knowledge/${encodeURIComponent(draftId)}/snapshots/${encodeURIComponent(snapshotId)}`
    );
  },

  getSnapshotDiff: async (draftId: string, snapshotId: string, compareId: string): Promise<any> => {
    return apiClient.get(
      `/studio/knowledge/${encodeURIComponent(draftId)}/snapshots/${encodeURIComponent(snapshotId)}/diff?compare=${encodeURIComponent(compareId)}`
    );
  },

  rollbackToSnapshot: async (draftId: string, snapshotId: string): Promise<{ rolledBack: boolean }> => {
    return apiClient.post(
      `/studio/knowledge/${encodeURIComponent(draftId)}/snapshots/${encodeURIComponent(snapshotId)}/rollback`
    );
  },

  exportSnapshot: async (draftId: string, snapshotId: string): Promise<void> => {
    const response = await apiClient.get(
      `/studio/knowledge/${encodeURIComponent(draftId)}/snapshots/${encodeURIComponent(snapshotId)}/export`,
      { responseType: 'blob' }
    );
    const url = window.URL.createObjectURL(new Blob([response]));
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `snapshot-${snapshotId}.json`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },

  getACLRules: async (draftId: string): Promise<ACLRule[]> => {
    const response = await apiClient.get<{ items: ACLRule[] }>(
      `/studio/knowledge/${encodeURIComponent(draftId)}/acl-rules`
    );
    return response.items;
  },

  addACLRule: async (draftId: string, rule: any): Promise<{ ruleId: string }> => {
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/acl-rules`, rule);
  },

  updateACLRule: async (draftId: string, ruleId: string, updates: any): Promise<void> => {
    return apiClient.put(
      `/studio/knowledge/${encodeURIComponent(draftId)}/acl-rules/${encodeURIComponent(ruleId)}`,
      updates
    );
  },

  deleteACLRule: async (draftId: string, ruleId: string): Promise<void> => {
    return apiClient.delete(
      `/studio/knowledge/${encodeURIComponent(draftId)}/acl-rules/${encodeURIComponent(ruleId)}`
    );
  },

  setDocumentACL: async (draftId: string, documentId: string, acl: any): Promise<void> => {
    return apiClient.put(
      `/studio/knowledge/${encodeURIComponent(draftId)}/documents/${encodeURIComponent(documentId)}/acl`,
      acl
    );
  },

  testPermission: async (draftId: string, userId: string, documentId: string, action: string): Promise<{ allowed: boolean; reason: string }> => {
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/test-permission`, {
      userId,
      documentId,
      action
    });
  },

  executeSearch: async (draftId: string, query: SearchQuery): Promise<{ searchId: string; results: SearchResult[]; totalHits: number; durationMs: number }> => {
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/search`, query);
  },

  submitSearchFeedback: async (draftId: string, searchId: string, resultId: string, feedback: 'relevant' | 'not-relevant'): Promise<void> => {
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/search/${encodeURIComponent(searchId)}/feedback`, {
      resultId,
      feedback
    });
  },

  getSavedQueries: async (draftId: string): Promise<any[]> => {
    const response = await apiClient.get<{ items: any[] }>(
      `/studio/knowledge/${encodeURIComponent(draftId)}/saved-queries`
    );
    return response.items;
  },

  saveQuery: async (draftId: string, query: any): Promise<{ queryId: string }> => {
    return apiClient.post(`/studio/knowledge/${encodeURIComponent(draftId)}/saved-queries`, query);
  },

  getSearchStatistics: async (draftId: string): Promise<SearchStatistics> => {
    return apiClient.get<SearchStatistics>(
      `/studio/knowledge/${encodeURIComponent(draftId)}/search-statistics`
    );
  }
};
```

---

## 5. 类型定义

```typescript
// components/studios/knowledge/types/knowledge.ts

export type FileType = 'pdf' | 'word' | 'markdown' | 'html' | 'txt';
export type ParseStatus = 'pending' | 'parsing' | 'completed' | 'failed';
export type SearchMode = 'keyword' | 'semantic' | 'hybrid';

export type KnowledgeAsset = {
  id: string;
  kind: 'Knowledge';
  name: string;

  description: string;
  parserVersion: string;

  tenantId: string;
  owner: string;
  status: 'draft' | 'active' | 'deprecated';
  currentVersion: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type KnowledgeDocument = {
  id: string;
  draftId: string;

  title: string;
  sourceUri: string;
  sourceGeneration: string;

  contentDigest: string;

  fileType: FileType;
  fileSize: number;

  metadata: Record<string, unknown>;

  acl?: {
    inheritParent: boolean;
    customRules?: ACLRule[];
  };

  parseStatus: ParseStatus;
  parseError?: string;

  chunks?: DocumentChunk[];

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type DocumentChunk = {
  id: string;
  documentId: string;

  chunkIndex: number;

  content: string;
  contentDigest: string;

  sourceUri: string;
  locator: {
    parserVersion: string;
    chunk: number;
    startOffset?: number;
    endOffset?: number;
  };

  metadata?: Record<string, unknown>;

  createdAt: string;
};

export type KnowledgeSnapshot = {
  id: string;
  draftId: string;

  version: string;
  description?: string;

  sourceGeneration: string;
  contentDigest: string;

  documentCount: number;
  chunkCount: number;

  status: 'draft' | 'frozen';

  createdBy: string;
  createdAt: string;
};

export type ACLRule = {
  id: string;
  draftId: string;

  role: string;
  scope: string;
  permissions: string[];

  description?: string;

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type ParserConfig = {
  defaultParser: string;
  fileTypeParsers?: Record<string, string>;

  chunkingStrategy: 'paragraph' | 'fixed-length' | 'heading' | 'custom';
  targetChunkSize: number;
  maxChunkSize: number;
  minChunkSize: number;
  overlapSize: number;

  keepSentenceIntegrity: boolean;
  preserveHeadingContext: boolean;
  removeBlankLines: boolean;
  removeSpecialChars: boolean;

  extractTitle: boolean;
  extractAuthor: boolean;
  extractCreatedAt: boolean;
  extractKeywords: boolean;
  extractSummary: boolean;
  extractStructure: boolean;
};

export type SearchFilters = {
  documentTypes?: string[];
  tags?: string[];
  timeRange?: string;
  customFilters?: Record<string, unknown>;
};

export type SearchQuery = {
  query: string;
  mode: SearchMode;
  limit: number;
  minRelevance: number;
  filters?: SearchFilters;
};

export type SearchResult = {
  id: string;
  searchRunId: string;

  chunkId: string;
  documentId: string;
  documentTitle: string;

  content: string;
  contextContent?: string;
  contentDigest: string;

  relevance: number;

  locator: {
    parserVersion: string;
    chunk: number;
    startOffset?: number;
    endOffset?: number;
  };

  createdAt: string;
};

export type SearchStatistics = {
  totalQueries: number;
  avgResults: number;
  avgRelevance: number;
  avgDuration: number;
};

export type KnowledgeDraft = {
  id: string;
  knowledgeId: string;
  revision: number;

  documents: KnowledgeDocument[];
  parserConfig: ParserConfig;
  snapshots: KnowledgeSnapshot[];
  aclRules: ACLRule[];

  status: 'draft' | 'frozen';
  contentDigest?: string;

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};
```

---

## 6. 工具函数

```typescript
// components/studios/knowledge/utils/validators.ts

export const knowledgeValidators = {
  documentTitle: [
    { required: true, message: '请输入文档标题' },
    { max: 200, message: '标题不能超过 200 个字符' }
  ],

  scopePattern: [
    { required: true, message: '请输入作用域' },
    { pattern: /^[\w.*]+$/, message: '作用域只能包含字母、数字、点号和星号' }
  ],

  versionPattern: [
    { required: true, message: '请输入版本号' },
    { pattern: /^v?\d+\.\d+\.\d+$/, message: '版本号格式：v1.0.0 或 1.0.0' }
  ],

  validateFileType: (filename: string): boolean => {
    const ext = filename.split('.').pop()?.toLowerCase();
    return ['pdf', 'doc', 'docx', 'md', 'html', 'txt'].includes(ext || '');
  },

  validateChunkSize: (config: { targetChunkSize: number; maxChunkSize: number; minChunkSize: number; overlapSize: number }): string | null => {
    if (config.minChunkSize >= config.targetChunkSize) return '最小块大小必须小于目标大小';
    if (config.targetChunkSize >= config.maxChunkSize) return '目标块大小必须小于最大大小';
    if (config.overlapSize >= config.minChunkSize) return '重叠大小必须小于最小块大小';
    return null;
  },

  validateACLRole: (role: string): string | null => {
    if (!role) return '角色不能为空';
    if (!/^[a-z][a-z0-9_-]*$/.test(role)) return '角色名必须以小写字母开头，仅含小写字母、数字、下划线和连字符';
    return null;
  },

  validateSearchQuery: (query: string): string | null => {
    if (!query.trim()) return '查询不能为空';
    if (query.length > 1000) return '查询不能超过 1000 个字符';
    return null;
  }
};
```

```typescript
// components/studios/knowledge/utils/formatters.ts

export const knowledgeFormatters = {
  formatFileSize: (bytes: number): string => {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)}GB`;
  },

  formatDuration: (ms: number): string => {
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`;
  },

  formatRelevance: (relevance: number): string => {
    return `${Math.round(relevance * 100)}%`;
  },

  truncateContent: (content: string, maxLength: number = 200): string => {
    if (content.length <= maxLength) return content;
    return content.substring(0, maxLength) + '...';
  }
};
```

---

## 7. 测试用例

```typescript
// __tests__/studios/knowledge/KnowledgeStudio.test.tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { KnowledgeStudio } from '../../../components/studios/knowledge/KnowledgeStudio';
import { useKnowledgeStore } from '../../../components/studios/knowledge/store/knowledgeStore';

describe('KnowledgeStudio', () => {
  beforeEach(() => {
    useKnowledgeStore.setState({
      knowledgeAssets: [],
      drafts: [],
      activeKnowledge: null,
      activeDraft: null,
      busy: false,
      error: null
    });
  });

  it('渲染空状态', () => {
    render(<KnowledgeStudio />);
    expect(screen.getByText('新建知识库')).toBeInTheDocument();
  });

  it('创建新知识库', async () => {
    render(<KnowledgeStudio />);
    fireEvent.click(screen.getByText('新建知识库'));
    await waitFor(() => {
      expect(useKnowledgeStore.getState().knowledgeAssets.length).toBe(1);
    });
  });

  it('切换 Tab', () => {
    render(<KnowledgeStudio />);
    fireEvent.click(screen.getByText('解析配置'));
    expect(screen.getByText('解析配置')).toBeInTheDocument();
  });
});
```

```typescript
// __tests__/studios/knowledge/DocumentManagementTab.test.tsx
import { render, screen, fireEvent } from '@testing-library/react';
import { DocumentManagementTab } from '../../../components/studios/knowledge/tabs/DocumentManagementTab';
import { useKnowledgeStore } from '../../../components/studios/knowledge/store/knowledgeStore';

describe('DocumentManagementTab', () => {
  it('显示空状态当无草稿', () => {
    useKnowledgeStore.setState({ activeDraft: null });
    render(<DocumentManagementTab />);
    expect(screen.getByText('请选择或创建一个知识库')).toBeInTheDocument();
  });

  it('显示文档列表', () => {
    useKnowledgeStore.setState({
      activeDraft: {
        id: 'draft_1',
        documents: [
          {
            id: 'doc_1',
            title: '测试文档',
            fileType: 'pdf',
            fileSize: 1024,
            parseStatus: 'completed',
            chunks: []
          }
        ]
      } as any
    });
    render(<DocumentManagementTab />);
    expect(screen.getByText('测试文档')).toBeInTheDocument();
  });

  it('打开上传对话框', () => {
    useKnowledgeStore.setState({
      activeDraft: { id: 'draft_1', documents: [] } as any
    });
    render(<DocumentManagementTab />);
    fireEvent.click(screen.getByText('上传文档'));
    expect(screen.getByText('选择文件')).toBeInTheDocument();
  });
});
```

```typescript
// __tests__/studios/knowledge/knowledgeValidators.test.ts
import { knowledgeValidators } from '../../../components/studios/knowledge/utils/validators';

describe('knowledgeValidators', () => {
  it('验证文件类型', () => {
    expect(knowledgeValidators.validateFileType('test.pdf')).toBe(true);
    expect(knowledgeValidators.validateFileType('test.docx')).toBe(true);
    expect(knowledgeValidators.validateFileType('test.md')).toBe(true);
    expect(knowledgeValidators.validateFileType('test.exe')).toBe(false);
  });

  it('验证块大小配置', () => {
    const valid = { targetChunkSize: 512, maxChunkSize: 800, minChunkSize: 100, overlapSize: 50 };
    expect(knowledgeValidators.validateChunkSize(valid)).toBeNull();

    const invalid = { targetChunkSize: 100, maxChunkSize: 800, minChunkSize: 200, overlapSize: 50 };
    expect(knowledgeValidators.validateChunkSize(invalid)).not.toBeNull();
  });

  it('验证 ACL 角色', () => {
    expect(knowledgeValidators.validateACLRole('admin')).toBeNull();
    expect(knowledgeValidators.validateACLRole('editor-role')).toBeNull();
    expect(knowledgeValidators.validateACLRole('Admin')).not.toBeNull();
    expect(knowledgeValidators.validateACLRole('')).not.toBeNull();
  });

  it('验证搜索查询', () => {
    expect(knowledgeValidators.validateSearchQuery('测试查询')).toBeNull();
    expect(knowledgeValidators.validateSearchQuery('')).not.toBeNull();
    expect(knowledgeValidators.validateSearchQuery('a'.repeat(1001))).not.toBeNull();
  });
});
```

```typescript
// __tests__/studios/knowledge/knowledgeFormatters.test.ts
import { knowledgeFormatters } from '../../../components/studios/knowledge/utils/formatters';

describe('knowledgeFormatters', () => {
  it('格式化文件大小', () => {
    expect(knowledgeFormatters.formatFileSize(500)).toBe('500B');
    expect(knowledgeFormatters.formatFileSize(1024)).toBe('1.0KB');
    expect(knowledgeFormatters.formatFileSize(1024 * 1024)).toBe('1.0MB');
    expect(knowledgeFormatters.formatFileSize(1024 * 1024 * 1024)).toBe('1.00GB');
  });

  it('格式化耗时', () => {
    expect(knowledgeFormatters.formatDuration(500)).toBe('500ms');
    expect(knowledgeFormatters.formatDuration(1500)).toBe('1.5s');
    expect(knowledgeFormatters.formatDuration(90000)).toBe('1m 30s');
  });

  it('格式化相关度', () => {
    expect(knowledgeFormatters.formatRelevance(0.95)).toBe('95%');
    expect(knowledgeFormatters.formatRelevance(0.823)).toBe('82%');
  });

  it('截断内容', () => {
    expect(knowledgeFormatters.truncateContent('短文本')).toBe('短文本');
    expect(knowledgeFormatters.truncateContent('a'.repeat(300), 200)).toBe('a'.repeat(200) + '...');
  });
});
```

---

## 8. 设计总结

### 8.1 组件清单

| 组件名 | 类型 | 职责 |
|--------|------|------|
| KnowledgeStudio | 页面 | 主容器，协调各 Tab |
| DocumentManagementTab | Tab | 文档管理（上传/导入/预览/删除） |
| UploadDocumentModal | 对话框 | 文档上传 |
| ImportUrlModal | 对话框 | URL 导入 |
| BatchImportModal | 对话框 | 批量导入 |
| DocumentDetailPanel | 面板 | 文档详情和分块统计 |
| DocumentPreviewModal | 对话框 | 文档预览 |
| ParserConfigTab | Tab | 解析配置（解析器/分块策略/元数据提取） |
| SnapshotTab | Tab | 知识快照管理（创建/对比/回滚/导出） |
| SnapshotDiffModal | 对话框 | 快照对比 |
| ACLTab | Tab | 权限控制（ACL 规则/文档级权限/权限测试） |
| SearchTestTab | Tab | 检索测试（多模式检索/结果展示/反馈/统计） |

### 8.2 状态管理

- **Zustand Store**：`useKnowledgeStore` 管理知识库资产、草稿、文档、快照、ACL 规则、检索结果
- **本地状态**：对话框可见性、表单值、检索结果
- **不可变更新**：使用 immer middleware

### 8.3 API 集成

- 复用通用资产 API（`/assets`）
- 文档管理：`/studio/knowledge/{draftId}/documents`
- URL 导入：`/studio/knowledge/{draftId}/import-url`
- 批量导入：`/studio/knowledge/{draftId}/batch-import`
- 解析配置：`/studio/knowledge/{draftId}/parser-config`
- 知识快照：`/studio/knowledge/{draftId}/snapshots`
- ACL 规则：`/studio/knowledge/{draftId}/acl-rules`
- 检索：`/studio/knowledge/{draftId}/search`
- 检索反馈：`/studio/knowledge/{draftId}/search/{searchId}/feedback`
- 检索统计：`/studio/knowledge/{draftId}/search-statistics`

### 8.4 关键交互流程

1. **创建知识库**：填写名称/描述 → 创建知识库资产
2. **上传文档**：选择文件 → 填写标题/标签/元数据 → 上传并触发异步解析
3. **从 URL 导入**：输入 URL → 设置抓取深度和选择器 → 导入并解析
4. **批量导入**：选择文件夹 → 设置文件类型过滤 → 批量处理
5. **查看文档详情**：点击文档 → 显示详情面板 → 查看分块统计
6. **预览文档**：点击预览 → 渲染文档内容（PDF/Markdown/HTML）
7. **重新解析**：点击重新解析 → 使用当前配置重新分块
8. **配置解析器**：选择解析器 → 配置分块策略 → 设置元数据提取
9. **测试解析**：选择测试文档 → 执行解析 → 查看分块结果
10. **创建快照**：输入版本号/说明 → 冻结当前内容 → 计算 contentDigest
11. **对比快照**：选择两个快照 → 计算差异 → 显示统计和详细差异
12. **回滚快照**：确认回滚 → 恢复快照内容 → 替换当前草稿
13. **导出快照**：点击导出 → 生成 JSON 文件 → 下载
14. **管理 ACL 规则**：添加/编辑/删除规则 → 设置角色/作用域/权限
15. **设置文档级权限**：取消继承 → 自定义权限 → 保存
16. **测试权限**：选择用户/文档/操作 → 执行测试 → 查看结果
17. **执行检索**：输入查询 → 选择模式 → 设置过滤条件 → 执行检索
18. **查看检索结果**：显示结果列表 → 查看上下文 → 复制内容
19. **提交反馈**：标记结果为相关/不相关 → 记录反馈
20. **查看检索统计**：显示查询次数/平均结果数/平均相关度/平均耗时

### 8.5 依赖关系

- **相对独立**：Knowledge Studio 不依赖其他 Studio
- **被 Skill Studio 依赖**：Skill 可引用 Knowledge 进行知识处理
- **AI 服务集成**：文档摘要生成、智能问答依赖 AI Service

### 8.6 开发优先级

1. **P0**：DocumentManagementTab（文档上传/导入/管理）
2. **P0**：ParserConfigTab（解析配置 + 分块策略）
3. **P1**：SnapshotTab（快照管理 + 对比 + 回滚）
4. **P1**：ACLTab（权限控制）
5. **P1**：SearchTestTab（检索测试 + 统计）
6. **P2**：文档预览增强（PDF 渲染、HTML 渲染）
7. **P2**：检索结果可视化（相关度分布图表）
8. **P2**：AI 智能问答集成
