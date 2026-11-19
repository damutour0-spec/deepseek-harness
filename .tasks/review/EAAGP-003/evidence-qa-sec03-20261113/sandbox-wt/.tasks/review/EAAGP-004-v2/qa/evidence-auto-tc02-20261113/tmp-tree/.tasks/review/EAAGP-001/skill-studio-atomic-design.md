# Skill Studio 原子级设计文档

- 状态：**READY FOR DEVELOPMENT**
- 依赖：[frontend-dev-spec.md](frontend-dev-spec.md)、[backend-dev-spec.md](backend-dev-spec.md)、[tool-studio-atomic-design.md](tool-studio-atomic-design.md)、[ontology-studio-atomic-design.md](ontology-studio-atomic-design.md)
- 预计开发时间：5-6 天

---

## 1. 组件树结构

```
SkillStudio (主组件)
├── PageHeading (页面标题)
├── Metrics (指标卡片)
├── AssetBrowser (资产浏览器)
│   ├── AssetList (资产列表)
│   ├── DraftList (草稿列表)
│   └── CreateButtons (创建按钮组)
└── StudioEditor (编辑器区域)
    ├── Tabs (Tab 切换)
    │   ├── InstructionTab (指令正文)
    │   │   ├── BasicInfoSection (基本信息)
    │   │   ├── SkillMarkdownEditor (SKILL.md 编辑器)
    │   │   │   ├── MonacoMarkdownEditor (Markdown 编辑器)
    │   │   │   ├── MarkdownPreview (预览面板)
    │   │   │   └── SyntaxCheckBar (语法检查条)
    │   │   ├── OutputSchemaEditor (输出 Schema 编辑器)
    │   │   │   ├── VisualSchemaEditor (可视化编辑器)
    │   │   │   └── JsonSchemaEditor (JSON 编辑器)
    │   │   ├── AIGenerateModal (AI 生成对话框)
    │   │   │   ├── ObjectiveInput (目标输入)
    │   │   │   ├── ExampleIOInput (示例输入输出)
    │   │   │   └── GeneratedPreview (生成预览)
    │   │   └── AIOptimizePanel (AI 优化面板)
    │   │       ├── SuggestionList (建议列表)
    │   │       ├── OptimizedPreview (优化预览)
    │   │       └── AcceptRejectActions (接受/拒绝操作)
    │   │
    │   ├── TriggerTab (触发条件)
    │   │   ├── ScenarioList (场景列表)
    │   │   │   ├── ScenarioCard (场景卡片)
    │   │   │   │   ├── ScenarioHeader (场景头部)
    │   │   │   │   ├── KeywordTags (关键词标签)
    │   │   │   │   └── ScenarioActions (场景操作)
    │   │   │   └── CreateScenarioModal (创建场景对话框)
    │   │   ├── PreconditionPanel (前置条件面板)
    │   │   │   ├── PreconditionCheckboxes (条件复选框)
    │   │   │   └── CustomConditionEditor (自定义条件编辑器)
    │   │   └── MutexRulePanel (互斥规则面板)
    │   │       ├── MutexSkillList (互斥技能列表)
    │   │       └── AddMutexRuleModal (添加互斥规则对话框)
    │   │
    │   ├── DependencyTab (资产依赖)
    │   │   ├── DependencyTable (依赖表格)
    │   │   │   ├── DependencyRow (依赖行)
    │   │   │   └── AddDependencyModal (添加依赖对话框)
    │   │   ├── DependencyClosurePanel (依赖闭包面板)
    │   │   │   ├── ClosureGraph (闭包图)
    │   │   │   └── ClosureStatistics (闭包统计)
    │   │   └── DependencyCheckResult (依赖检查结果)
    │   │
    │   ├── RegressionTab (固定回归)
    │   │   ├── FixtureList (夹具列表)
    │   │   │   ├── FixtureCard (夹具卡片)
    │   │   │   │   ├── FixtureHeader (夹具头部)
    │   │   │   │   ├── FixedInputViewer (固定输入查看器)
    │   │   │   │   ├── ExpectedOutputViewer (期望输出查看器)
    │   │   │   │   └── ForbiddenStringsList (禁止内容列表)
    │   │   │   └── CreateFixtureModal (创建夹具对话框)
    │   │   ├── RegressionRunner (回归运行器)
    │   │   │   ├── RunRegressionButton (运行回归按钮)
    │   │   │   └── RegressionResultPanel (回归结果面板)
    │   │   │       ├── ResultHeader (结果头部)
    │   │   │       ├── ActualOutputViewer (实际输出查看器)
    │   │   │       ├── ValidationChecklist (校验清单)
    │   │   │       └── QualityScoreCard (质量评分卡片)
    │   │   └── RegressionHistoryTable (回归历史表格)
    │   │
    │   └── ValidationTab (校验)
    │       ├── ValidationConfigForm (校验配置)
    │       ├── ValidationResultPanel (校验结果)
    │       └── ValidationHistoryTable (校验历史)
    │
    └── StudioActions (操作栏)
        ├── SaveDraftButton (保存草稿)
        ├── ValidateButton (运行校验)
        └── FreezeButton (冻结版本)
```

---

## 2. 组件详细设计

### 2.1 SkillStudio 主组件

```typescript
// components/studios/skill/SkillStudio.tsx
import { FC, useState, useEffect } from 'react';
import { Tabs, message, Modal, Input } from 'antd';
import { useSkillStore } from './store/skillStore';
import { PageHeading } from '../shared/PageHeading';
import { Metrics } from '../shared/Metrics';
import { AssetBrowser } from '../shared/AssetBrowser';
import { InstructionTab } from './tabs/InstructionTab';
import { TriggerTab } from './tabs/TriggerTab';
import { DependencyTab } from './tabs/DependencyTab';
import { RegressionTab } from './tabs/RegressionTab';
import { ValidationTab } from './tabs/ValidationTab';
import { StudioActions } from '../shared/StudioActions';

export const SkillStudio: FC = () => {
  const store = useSkillStore();
  const [activeTab, setActiveTab] = useState('instruction');
  const [freezeModalVisible, setFreezeModalVisible] = useState(false);
  const [freezeVersion, setFreezeVersion] = useState('1.0.0');

  useEffect(() => {
    store.loadSkills();
  }, []);

  const handleCreateSkill = async () => {
    try {
      await store.createSkill();
      message.success('技能已创建');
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

  const scenarioCount = store.activeDraft?.triggerScenarios?.length || 0;
  const dependencyCount = store.activeDraft?.dependencies?.length || 0;
  const fixtureCount = store.activeDraft?.regressionFixtures?.length || 0;
  const lastRegressionPassed = store.activeDraft?.regressionRuns?.[0]?.status === 'passed';

  const metrics = [
    { label: '技能数量', value: String(store.skills.length) },
    {
      label: '当前 Draft',
      value: store.activeDraft ? `rev.${store.activeDraft.revision}` : '—',
      note: store.activeDraft?.id
    },
    {
      label: '触发场景',
      value: String(scenarioCount)
    },
    {
      label: '资产依赖',
      value: String(dependencyCount)
    },
    {
      label: '回归夹具',
      value: String(fixtureCount),
      status: lastRegressionPassed ? 'success' : fixtureCount > 0 ? 'exception' : 'default'
    }
  ];

  return (
    <div className="skill-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="SKILL / INTELLIGENT CAPABILITY"
        title="Skill Studio"
        description="管理智能技能资产：编写 SKILL.md 指令、配置触发条件、管理依赖和固定回归测试"
        action="新建技能"
        onAction={handleCreateSkill}
      />

      <Metrics items={metrics} />

      <div className="studio-layout">
        <AssetBrowser
          kind="Skill"
          assets={store.skills}
          activeAsset={store.activeSkill}
          drafts={store.drafts}
          activeDraft={store.activeDraft}
          onAsset={store.selectSkill}
          onDraft={store.selectDraft}
          onCreateAsset={handleCreateSkill}
          onCreateDraft={store.createDraft}
          busy={store.busy}
        />

        <div className="studio-editor">
          <Tabs activeKey={activeTab} onChange={setActiveTab}>
            <Tabs.TabPane tab="指令正文" key="instruction">
              <InstructionTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="触发条件" key="trigger">
              <TriggerTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="资产依赖" key="dependency">
              <DependencyTab />
            </Tabs.TabPane>
            <Tabs.TabPane tab="固定回归" key="regression">
              <RegressionTab />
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

### 2.2 InstructionTab 组件

```typescript
// components/studios/skill/tabs/InstructionTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Space, message, Split, Tabs } from 'antd';
import {
  ThunderboltOutlined,
  CheckCircleOutlined,
  EditOutlined,
  EyeOutlined
} from '@ant-design/icons';
import { useSkillStore } from '../store/skillStore';
import { BasicInfoSection } from '../components/BasicInfoSection';
import { SkillMarkdownEditor } from '../components/SkillMarkdownEditor';
import { OutputSchemaEditor } from '../components/OutputSchemaEditor';
import { AIGenerateModal } from '../components/AIGenerateModal';
import { AIOptimizePanel } from '../components/AIOptimizePanel';

export const InstructionTab: FC = () => {
  const store = useSkillStore();
  const [aiGenerateVisible, setAiGenerateVisible] = useState(false);
  const [aiOptimizeVisible, setAiOptimizeVisible] = useState(false);
  const [editMode, setEditMode] = useState<'edit' | 'preview'>('edit');
  const [schemaMode, setSchemaMode] = useState<'visual' | 'json'>('visual');
  const [syntaxResult, setSyntaxResult] = useState<any>(null);

  const handleValidateSyntax = async () => {
    if (!store.activeDraft?.skillMarkdown) {
      message.warning('请先编写 SKILL.md');
      return;
    }

    try {
      const result = await store.validateSyntax(store.activeDraft.skillMarkdown);
      setSyntaxResult(result);
      if (result.valid) {
        message.success('语法验证通过');
      } else {
        message.error(`语法错误：${result.errors.length} 个`);
      }
    } catch (error) {
      message.error(`验证失败：${error.message}`);
    }
  };

  const handleAIGenerate = async (objective: string, exampleInput?: string, exampleOutput?: string) => {
    try {
      const result = await store.aiGenerate(objective, exampleInput, exampleOutput);
      store.updateDraft({
        ...store.activeDraft!,
        skillMarkdown: result.skillMarkdown,
        outputSchema: result.outputSchema
      });
      if (result.triggerScenarios?.length > 0) {
        for (const scenario of result.triggerScenarios) {
          await store.addTriggerScenario(scenario);
        }
      }
      setAiGenerateVisible(false);
      message.success('AI 已生成 Skill 指令');
    } catch (error) {
      message.error(`生成失败：${error.message}`);
    }
  };

  const handleAIOptimize = async () => {
    if (!store.activeDraft?.skillMarkdown) {
      message.warning('请先编写 SKILL.md');
      return;
    }

    try {
      const result = await store.aiOptimize(
        store.activeDraft.skillMarkdown,
        store.activeDraft.outputSchema
      );
      store.updateDraft({
        ...store.activeDraft!,
        skillMarkdown: result.optimizedMarkdown
      });
      setAiOptimizeVisible(true);
      message.success(`AI 优化完成，评分 ${result.overallScore}/100`);
    } catch (error) {
      message.error(`优化失败：${error.message}`);
    }
  };

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个技能</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="instruction-tab">
      <Card title="基本信息" style={{ marginBottom: 16 }}>
        <BasicInfoSection
          skillName={store.activeSkill?.name || ''}
          displayName={store.activeDraft.displayName}
          description={store.activeDraft.description}
          owner={store.activeDraft.owner}
          tags={store.activeDraft.tags}
          onChange={(updates) => store.updateDraft({ ...store.activeDraft!, ...updates })}
          disabled={store.busy}
        />
      </Card>

      <Card
        title="SKILL.md 指令正文"
        extra={
          <Space>
            <Button
              type={editMode === 'edit' ? 'primary' : 'default'}
              icon={<EditOutlined />}
              onClick={() => setEditMode('edit')}
              size="small"
            >
              编辑
            </Button>
            <Button
              type={editMode === 'preview' ? 'primary' : 'default'}
              icon={<EyeOutlined />}
              onClick={() => setEditMode('preview')}
              size="small"
            >
              预览
            </Button>
          </Space>
        }
      >
        <SkillMarkdownEditor
          value={store.activeDraft.skillMarkdown}
          onChange={(md) => store.updateDraft({ ...store.activeDraft!, skillMarkdown: md })}
          mode={editMode}
          disabled={store.busy}
        />

        <Space style={{ marginTop: 12 }}>
          <Button
            type="primary"
            icon={<ThunderboltOutlined />}
            onClick={() => setAiGenerateVisible(true)}
            disabled={store.busy}
          >
            AI 生成
          </Button>
          <Button
            icon={<CheckCircleOutlined />}
            onClick={handleAIOptimize}
            disabled={store.busy || !store.activeDraft.skillMarkdown}
          >
            AI 优化
          </Button>
          <Button
            icon={<CheckCircleOutlined />}
            onClick={handleValidateSyntax}
            disabled={store.busy || !store.activeDraft.skillMarkdown}
          >
            验证语法
          </Button>
        </Space>

        {syntaxResult && !syntaxResult.valid && (
          <Card size="small" style={{ marginTop: 12, borderColor: '#ff4d4f' }}>
            {syntaxResult.errors.map((err: any, i: number) => (
              <div key={i} style={{ color: '#ff4d4f' }}>
                行 {err.line}: {err.message}
              </div>
            ))}
          </Card>
        )}
      </Card>

      <Card title="输出 Schema" style={{ marginTop: 16 }}>
        <Tabs
          activeKey={schemaMode}
          onChange={(key) => setSchemaMode(key as 'visual' | 'json')}
          size="small"
        >
          <Tabs.TabPane tab="可视化" key="visual" />
          <Tabs.TabPane tab="JSON" key="json" />
        </Tabs>
        <OutputSchemaEditor
          schema={store.activeDraft.outputSchema}
          onChange={(schema) => store.updateDraft({ ...store.activeDraft!, outputSchema: schema })}
          mode={schemaMode}
          disabled={store.busy}
        />
      </Card>

      <AIGenerateModal
        visible={aiGenerateVisible}
        onClose={() => setAiGenerateVisible(false)}
        onGenerate={handleAIGenerate}
      />

      {aiOptimizeVisible && store.aiOptimizeResult && (
        <AIOptimizePanel
          result={store.aiOptimizeResult}
          onAccept={() => {
            setAiOptimizeVisible(false);
            message.success('已采纳优化建议');
          }}
          onReject={() => {
            store.updateDraft({
              ...store.activeDraft!,
              skillMarkdown: store.activeDraft!.skillMarkdown
            });
            setAiOptimizeVisible(false);
          }}
        />
      )}
    </div>
  );
};
```

### 2.3 SkillMarkdownEditor 组件

```typescript
// components/studios/skill/components/SkillMarkdownEditor.tsx
import { FC, useRef } from 'react';
import { Input } from 'antd';
import ReactMarkdown from 'react-markdown';

interface SkillMarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  mode: 'edit' | 'preview';
  disabled?: boolean;
}

export const SkillMarkdownEditor: FC<SkillMarkdownEditorProps> = ({
  value,
  onChange,
  mode,
  disabled = false
}) => {
  if (mode === 'preview') {
    return (
      <div className="markdown-preview" style={{ padding: 16, border: '1px solid #f0f0f0', borderRadius: 4, minHeight: 300 }}>
        <ReactMarkdown>{value || '*暂无内容*'}</ReactMarkdown>
      </div>
    );
  }

  return (
    <Input.TextArea
      value={value}
      onChange={(e) => onChange(e.target.value)}
      rows={20}
      style={{ fontFamily: 'monospace', fontSize: 13 }}
      placeholder={`# 目标\n描述该技能的目标...\n\n# 执行步骤\n1. 第一步...\n2. 第二步...\n\n# 输出约束\n- 约束条件1\n- 约束条件2\n\n# 资产依赖\n- tool.xxx @ v1.0.0\n- schema.yyy @ v2.0.0`}
      disabled={disabled}
    />
  );
};
```

### 2.4 BasicInfoSection 组件

```typescript
// components/studios/skill/components/BasicInfoSection.tsx
import { FC } from 'react';
import { Form, Input, Select, Tag } from 'antd';
import { skillValidators } from '../utils/validators';

interface BasicInfoSectionProps {
  skillName: string;
  displayName: string;
  description: string;
  owner: string;
  tags: string[];
  onChange: (updates: any) => void;
  disabled?: boolean;
}

export const BasicInfoSection: FC<BasicInfoSectionProps> = ({
  skillName,
  displayName,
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
      initialValues={{ skillName, displayName, description, owner, tags }}
      onValuesChange={handleValuesChange}
      disabled={disabled}
    >
      <Form.Item label="技能名称" name="skillName">
        <Input disabled value={skillName} />
      </Form.Item>

      <Form.Item
        label="显示名称"
        name="displayName"
        rules={[{ required: true, message: '请输入显示名称' }]}
      >
        <Input placeholder="如：根因分析技能" />
      </Form.Item>

      <Form.Item
        label="描述"
        name="description"
        rules={[{ required: true, message: '请输入描述' }]}
      >
        <Input.TextArea rows={2} placeholder="技能的功能描述" />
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
              <Tag closable={closable} onClose={onClose} style={{ marginRight: 3 }}>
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

### 2.5 AIGenerateModal 组件

```typescript
// components/studios/skill/components/AIGenerateModal.tsx
import { FC, useState } from 'react';
import { Modal, Form, Input, Button, Spin, Alert, Card } from 'antd';
import { ThunderboltOutlined } from '@ant-design/icons';

interface AIGenerateModalProps {
  visible: boolean;
  onClose: () => void;
  onGenerate: (objective: string, exampleInput?: string, exampleOutput?: string) => Promise<void>;
}

export const AIGenerateModal: FC<AIGenerateModalProps> = ({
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
      await onGenerate(values.objective, values.exampleInput, values.exampleOutput);
      form.resetFields();
    } catch (err: any) {
      setError(err.message || '生成失败');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Modal
      title="AI 生成 Skill 指令"
      open={visible}
      onOk={handleGenerate}
      onCancel={() => {
        onClose();
        form.resetFields();
        setError(null);
      }}
      confirmLoading={generating}
      width={700}
      destroyOnClose
    >
      <Spin spinning={generating}>
        <Form form={form} layout="vertical">
          <Form.Item
            label="技能目标"
            name="objective"
            rules={[{ required: true, message: '请输入技能目标' }]}
            extra="描述该技能要达成的目标，AI 将据此生成 SKILL.md"
          >
            <Input.TextArea
              rows={4}
              placeholder="如：分析系统故障的根本原因，提供可执行的修复建议"
            />
          </Form.Item>

          <Form.Item label="示例输入（JSON，可选）" name="exampleInput">
            <Input.TextArea
              rows={4}
              style={{ fontFamily: 'monospace' }}
              placeholder='{"faultDescription": "系统响应时间超过 5 秒", "startTime": "...", "endTime": "..."}'
            />
          </Form.Item>

          <Form.Item label="示例输出（JSON，可选）" name="exampleOutput">
            <Input.TextArea
              rows={6}
              style={{ fontFamily: 'monospace' }}
              placeholder='{"timeline": [...], "rootCauses": [...], "recommendations": [...]}'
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

### 2.6 AIOptimizePanel 组件

```typescript
// components/studios/skill/components/AIOptimizePanel.tsx
import { FC } from 'react';
import { Card, Button, List, Tag, Space, Typography, Progress, Divider } from 'antd';
import { CheckOutlined, CloseOutlined } from '@ant-design/icons';
import type { AIOptimizeResult } from '../types/skill';

const { Text, Paragraph } = Typography;

interface AIOptimizePanelProps {
  result: AIOptimizeResult;
  onAccept: () => void;
  onReject: () => void;
}

export const AIOptimizePanel: FC<AIOptimizePanelProps> = ({
  result,
  onAccept,
  onReject
}) => {
  const severityColor: Record<string, string> = {
    error: 'red',
    warning: 'orange',
    info: 'blue'
  };

  const typeLabels: Record<string, string> = {
    'missing-step': '缺少步骤',
    'vague-language': '模糊表述',
    'incomplete-constraint': '约束不完整',
    'redundant-content': '冗余内容',
    'best-practice': '最佳实践'
  };

  return (
    <Card
      title={
        <Space>
          AI 优化建议
          <Progress
            type="circle"
            percent={result.overallScore}
            size={40}
            status={result.overallScore >= 80 ? 'success' : result.overallScore >= 60 ? 'normal' : 'exception'}
          />
        </Space>
      }
      extra={
        <Space>
          <Button type="primary" icon={<CheckOutlined />} onClick={onAccept}>
            采纳优化
          </Button>
          <Button icon={<CloseOutlined />} onClick={onReject}>
            保持原文
          </Button>
        </Space>
      }
      style={{ marginTop: 16 }}
    >
      <Paragraph>
        <Text strong>总体评价：</Text>{result.explanation}
      </Paragraph>

      <Divider />

      <List
        header={<Text strong>优化建议 ({result.suggestions.length})</Text>}
        dataSource={result.suggestions}
        renderItem={(suggestion) => (
          <List.Item>
            <List.Item.Meta
              avatar={
                <Tag color={severityColor[suggestion.severity]}>
                  {suggestion.severity}
                </Tag>
              }
              title={
                <Space>
                  <Tag>{typeLabels[suggestion.type] || suggestion.type}</Tag>
                  <Text>{suggestion.message}</Text>
                </Space>
              }
              description={
                suggestion.fix ? (
                  <Text type="secondary">建议：{suggestion.fix}</Text>
                ) : null
              }
            />
          </List.Item>
        )}
      />
    </Card>
  );
};
```

### 2.7 TriggerTab 组件

```typescript
// components/studios/skill/tabs/TriggerTab.tsx
import { FC, useState } from 'react';
import { Card, Button, List, Tag, Modal, Form, Input, Select, Checkbox, message, Space, Popconfirm } from 'antd';
import { PlusOutlined, DeleteOutlined, EditOutlined } from '@ant-design/icons';
import { useSkillStore } from '../store/skillStore';
import type { TriggerScenario } from '../types/skill';

export const TriggerTab: FC = () => {
  const store = useSkillStore();
  const [scenarioModalVisible, setScenarioModalVisible] = useState(false);
  const [editingScenario, setEditingScenario] = useState<TriggerScenario | null>(null);
  const [scenarioForm] = Form.useForm();

  const scenarios = store.activeDraft?.triggerScenarios || [];

  const handleCreateScenario = async () => {
    try {
      const values = await scenarioForm.validateFields();
      await store.addTriggerScenario({
        name: values.name,
        keywords: values.keywords.split(',').map((k: string) => k.trim()),
        priority: values.priority,
        description: values.description
      });
      setScenarioModalVisible(false);
      scenarioForm.resetFields();
      message.success('场景已添加');
    } catch (error) {
      message.error(`添加失败：${error.message}`);
    }
  };

  const handleDeleteScenario = async (scenarioId: string) => {
    try {
      await store.removeTriggerScenario(scenarioId);
      message.success('场景已删除');
    } catch (error) {
      message.error(`删除失败：${error.message}`);
    }
  };

  const priorityColor: Record<string, string> = {
    high: 'red',
    medium: 'orange',
    low: 'blue'
  };

  const priorityLabel: Record<string, string> = {
    high: '高',
    medium: '中',
    low: '低'
  };

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个技能</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="trigger-tab">
      <Card
        title="触发场景"
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditingScenario(null);
              scenarioForm.resetFields();
              setScenarioModalVisible(true);
            }}
            disabled={store.busy}
          >
            添加场景
          </Button>
        }
      >
        <List
          dataSource={scenarios}
          locale={{ emptyText: '暂无触发场景' }}
          renderItem={(scenario) => (
            <List.Item
              actions={[
                <Popconfirm
                  key="delete"
                  title="确定删除该场景？"
                  onConfirm={() => handleDeleteScenario(scenario.id)}
                  disabled={store.busy}
                >
                  <Button
                    type="text"
                    icon={<DeleteOutlined />}
                    danger
                    size="small"
                    disabled={store.busy}
                  />
                </Popconfirm>
              ]}
            >
              <List.Item.Meta
                title={
                  <Space>
                    <span>{scenario.name}</span>
                    <Tag color={priorityColor[scenario.priority]}>
                      {priorityLabel[scenario.priority]}
                    </Tag>
                  </Space>
                }
                description={
                  <div>
                    <div style={{ marginBottom: 4 }}>
                      {scenario.keywords.map((kw, i) => (
                        <Tag key={i} style={{ marginBottom: 2 }}>{kw}</Tag>
                      ))}
                    </div>
                    {scenario.description && (
                      <div style={{ color: '#666' }}>{scenario.description}</div>
                    )}
                  </div>
                }
              />
            </List.Item>
          )}
        />
      </Card>

      <Card title="前置条件" style={{ marginTop: 16 }}>
        <Checkbox.Group
          defaultValue={['permission-check', 'dependency-active', 'input-schema']}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <Checkbox value="permission-check">用户具有 skill.execute 权限</Checkbox>
          <Checkbox value="dependency-active">所有依赖资产状态为 active</Checkbox>
          <Checkbox value="input-schema">输入数据符合 inputSchema</Checkbox>
          <Checkbox value="time-range">当前时间在允许范围内</Checkbox>
          <Checkbox value="custom">其他自定义条件</Checkbox>
        </Checkbox.Group>
      </Card>

      <Card title="互斥规则" style={{ marginTop: 16 }}>
        <List
          dataSource={store.activeDraft.mutexRules || []}
          locale={{ emptyText: '暂无互斥规则' }}
          renderItem={(rule: any) => (
            <List.Item
              actions={[
                <Button
                  key="delete"
                  type="text"
                  icon={<DeleteOutlined />}
                  danger
                  size="small"
                  onClick={() => store.removeMutexRule(rule.id)}
                  disabled={store.busy}
                />
              ]}
            >
              <List.Item.Meta
                title={<code>{rule.mutualSkillId}</code>}
                description={rule.reason}
              />
            </List.Item>
          )}
        />
        <Button
          type="dashed"
          icon={<PlusOutlined />}
          onClick={() => {
            // open add mutex rule modal
          }}
          disabled={store.busy}
          style={{ width: '100%', marginTop: 8 }}
        >
          添加互斥技能
        </Button>
      </Card>

      <Modal
        title={editingScenario ? '编辑场景' : '添加场景'}
        open={scenarioModalVisible}
        onOk={handleCreateScenario}
        onCancel={() => {
          setScenarioModalVisible(false);
          scenarioForm.resetFields();
        }}
        destroyOnClose
      >
        <Form form={scenarioForm} layout="vertical">
          <Form.Item
            label="场景名称"
            name="name"
            rules={[{ required: true, message: '请输入场景名称' }]}
          >
            <Input placeholder="如：系统故障诊断" />
          </Form.Item>

          <Form.Item
            label="触发词（逗号分隔）"
            name="keywords"
            rules={[{ required: true, message: '请输入触发词' }]}
          >
            <Input placeholder="如：故障, 异常, 错误, 问题" />
          </Form.Item>

          <Form.Item
            label="优先级"
            name="priority"
            rules={[{ required: true }]}
            initialValue="medium"
          >
            <Select>
              <Select.Option value="high">高</Select.Option>
              <Select.Option value="medium">中</Select.Option>
              <Select.Option value="low">低</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item label="场景描述" name="description">
            <Input.TextArea rows={3} placeholder="场景描述" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
```

### 2.8 DependencyTab 组件

```typescript
// components/studios/skill/tabs/DependencyTab.tsx
import { FC, useState, useEffect } from 'react';
import { Card, Button, Table, Tag, Modal, Form, Select, Input, message, Space, Collapse, Descriptions, Statistic, Row, Col } from 'antd';
import { PlusOutlined, DeleteOutlined, CheckCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { useSkillStore } from '../store/skillStore';
import type { SkillDependency, DependencyCheckResult, DependencyClosure } from '../types/skill';

export const DependencyTab: FC = () => {
  const store = useSkillStore();
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [closureVisible, setClosureVisible] = useState(false);
  const [checkResult, setCheckResult] = useState<DependencyCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [form] = Form.useForm();

  const dependencies = store.activeDraft?.dependencies || [];

  const handleAddDependency = async () => {
    try {
      const values = await form.validateFields();
      await store.addDependency({
        assetId: values.assetId,
        versionId: values.versionId,
        relationType: values.relationType,
        usageDescription: values.usageDescription
      });
      setAddModalVisible(false);
      form.resetFields();
      message.success('依赖已添加');
    } catch (error) {
      message.error(`添加失败：${error.message}`);
    }
  };

  const handleRemoveDependency = async (depId: string) => {
    try {
      await store.removeDependency(depId);
      message.success('依赖已移除');
    } catch (error) {
      message.error(`移除失败：${error.message}`);
    }
  };

  const handleCheckDependencies = async () => {
    setChecking(true);
    try {
      const result = await store.checkDependencies();
      setCheckResult(result);
      if (result.valid) {
        message.success('依赖检查通过');
      } else {
        message.error(`依赖检查失败：${result.errors.length} 个错误`);
      }
    } catch (error) {
      message.error(`检查失败：${error.message}`);
    } finally {
      setChecking(false);
    }
  };

  const handleViewClosure = async () => {
    try {
      await store.loadDependencyClosure();
      setClosureVisible(true);
    } catch (error) {
      message.error(`加载失败：${error.message}`);
    }
  };

  const columns = [
    {
      title: '资产类型',
      dataIndex: 'assetId',
      key: 'assetKind',
      width: 100,
      render: (id: string) => {
        const kind = id.split('.')[0];
        const colorMap: Record<string, string> = {
          tool: 'blue',
          schema: 'green',
          ontology: 'purple',
          connector: 'orange',
          skill: 'cyan'
        };
        return <Tag color={colorMap[kind] || 'default'}>{kind}</Tag>;
      }
    },
    {
      title: '资产 ID',
      dataIndex: 'assetId',
      key: 'assetId',
      render: (id: string) => <code>{id}</code>
    },
    {
      title: '版本',
      dataIndex: 'versionId',
      key: 'versionId',
      width: 100
    },
    {
      title: '关系',
      dataIndex: 'relationType',
      key: 'relationType',
      width: 80,
      render: (type: string) => (
        <Tag color={type === 'hard' ? 'red' : 'blue'}>{type}</Tag>
      )
    },
    {
      title: '使用说明',
      dataIndex: 'usageDescription',
      key: 'usageDescription',
      ellipsis: true
    },
    {
      title: '操作',
      key: 'actions',
      width: 80,
      render: (_: any, record: SkillDependency) => (
        <Button
          type="text"
          icon={<DeleteOutlined />}
          danger
          size="small"
          onClick={() => handleRemoveDependency(record.id)}
          disabled={store.busy}
        />
      )
    }
  ];

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个技能</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="dependency-tab">
      <Card
        title="依赖列表"
        extra={
          <Space>
            <Button
              icon={<ReloadOutlined />}
              onClick={handleCheckDependencies}
              loading={checking}
              disabled={store.busy}
            >
              检查依赖
            </Button>
            <Button
              onClick={handleViewClosure}
              disabled={store.busy || dependencies.length === 0}
            >
              查看闭包
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setAddModalVisible(true)}
              disabled={store.busy}
            >
              添加依赖
            </Button>
          </Space>
        }
      >
        <Table
          dataSource={dependencies}
          columns={columns}
          rowKey="id"
          size="small"
          loading={store.busy}
          pagination={false}
        />
      </Card>

      {checkResult && (
        <Card
          title={
            <Space>
              依赖检查结果
              {checkResult.valid ? (
                <Tag icon={<CheckCircleOutlined />} color="success">通过</Tag>
              ) : (
                <Tag color="error">失败</Tag>
              )}
            </Space>
          }
          style={{ marginTop: 16 }}
        >
          {checkResult.errors.length > 0 && (
            <Collapse
              items={[{
                key: 'errors',
                label: `错误 (${checkResult.errors.length})`,
                children: (
                  <ul>
                    {checkResult.errors.map((err, i) => (
                      <li key={i} style={{ color: '#ff4d4f' }}>{err.message}</li>
                    ))}
                  </ul>
                )
              }]}
            />
          )}
          {checkResult.warnings.length > 0 && (
            <Collapse
              style={{ marginTop: 8 }}
              items={[{
                key: 'warnings',
                label: `警告 (${checkResult.warnings.length})`,
                children: (
                  <ul>
                    {checkResult.warnings.map((w, i) => (
                      <li key={i} style={{ color: '#faad14' }}>{w.message}</li>
                    ))}
                  </ul>
                )
              }]}
            />
          )}
        </Card>
      )}

      <Modal
        title="添加依赖"
        open={addModalVisible}
        onOk={handleAddDependency}
        onCancel={() => {
          setAddModalVisible(false);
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
              <Select.Option value="Tool">Tool</Select.Option>
              <Select.Option value="Schema">Schema</Select.Option>
              <Select.Option value="Ontology">Ontology</Select.Option>
              <Select.Option value="Connector">Connector</Select.Option>
              <Select.Option value="Skill">Skill</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item
            label="资产 ID"
            name="assetId"
            rules={[{ required: true, message: '请输入资产 ID' }]}
          >
            <Input placeholder="如 tool.read-log" />
          </Form.Item>

          <Form.Item
            label="版本"
            name="versionId"
            rules={[{ required: true, message: '请输入版本号' }]}
          >
            <Input placeholder="如 v1.0.0" />
          </Form.Item>

          <Form.Item
            label="关系类型"
            name="relationType"
            rules={[{ required: true }]}
            initialValue="hard"
          >
            <Select>
              <Select.Option value="hard">hard（强依赖，必须可用）</Select.Option>
              <Select.Option value="soft">soft（弱依赖，可降级）</Select.Option>
            </Select>
          </Form.Item>

          <Form.Item
            label="使用说明"
            name="usageDescription"
            rules={[{ required: true, message: '请说明如何使用该依赖' }]}
          >
            <Input.TextArea rows={3} placeholder="在 Skill 中如何使用该依赖" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="依赖闭包"
        open={closureVisible}
        onCancel={() => setClosureVisible(false)}
        footer={null}
        width={800}
      >
        {store.dependencyClosure && (
          <div>
            <Row gutter={16} style={{ marginBottom: 16 }}>
              <Col span={8}>
                <Statistic title="依赖深度" value={store.dependencyClosure.depth} suffix="层" />
              </Col>
              <Col span={8}>
                <Statistic title="总依赖数" value={store.dependencyClosure.nodes.length} suffix="个" />
              </Col>
              <Col span={8}>
                <Statistic title="总连接数" value={store.dependencyClosure.edges.length} suffix="条" />
              </Col>
            </Row>
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="闭包摘要">
                <code>{store.dependencyClosure.closureDigest}</code>
              </Descriptions.Item>
            </Descriptions>
            <Table
              dataSource={store.dependencyClosure.nodes}
              columns={[
                { title: '节点 ID', dataIndex: 'id', key: 'id' },
                { title: '类型', dataIndex: 'kind', key: 'kind' },
                { title: '版本', dataIndex: 'version', key: 'version' }
              ]}
              rowKey="id"
              size="small"
              style={{ marginTop: 16 }}
              pagination={false}
            />
          </div>
        )}
      </Modal>
    </div>
  );
};
```

### 2.9 RegressionTab 组件

```typescript
// components/studios/skill/tabs/RegressionTab.tsx
import { FC, useState } from 'react';
import { Card, Button, List, Tag, Modal, Form, Input, message, Table, Space, Collapse, Descriptions, Progress } from 'antd';
import { PlusOutlined, PlayCircleOutlined, CheckCircleOutlined, CloseCircleOutlined } from '@ant-design/icons';
import { useSkillStore } from '../store/skillStore';
import { FixedInputEditor } from '../../tool/components/FixedInputEditor';
import { ExpectedOutputEditor } from '../../tool/components/ExpectedOutputEditor';
import type { RegressionFixture, RegressionTestRun } from '../types/skill';

export const RegressionTab: FC = () => {
  const store = useSkillStore();
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [selectedFixture, setSelectedFixture] = useState<RegressionFixture | null>(null);
  const [testResult, setTestResult] = useState<RegressionTestRun | null>(null);
  const [testing, setTesting] = useState(false);
  const [form] = Form.useForm();

  const fixtures = store.activeDraft?.regressionFixtures || [];
  const testRuns = store.activeDraft?.regressionRuns || [];

  const handleCreateFixture = async () => {
    try {
      const values = await form.validateFields();
      await store.createRegressionFixture({
        name: values.name,
        version: values.version || 'v1.0',
        fixedInput: values.fixedInput,
        expectedOutput: values.expectedOutput,
        forbiddenStrings: values.forbiddenStrings?.split('\n').filter((s: string) => s.trim()) || []
      });
      setCreateModalVisible(false);
      form.resetFields();
      message.success('夹具已创建');
    } catch (error) {
      message.error(`创建失败：${error.message}`);
    }
  };

  const handleRunRegression = async (fixture: RegressionFixture) => {
    setTesting(true);
    setSelectedFixture(fixture);
    try {
      const result = await store.runRegressionTest(fixture.id);
      setTestResult(result);
      if (result.status === 'passed') {
        message.success(`回归通过，质量评分 ${result.qualityScore}/100`);
      } else {
        message.error(`回归失败`);
      }
    } catch (error) {
      message.error(`测试失败：${error.message}`);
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
      title: '质量评分',
      dataIndex: 'qualityScore',
      key: 'qualityScore',
      width: 120,
      render: (score: number) => (
        <Progress
          percent={score}
          size="small"
          status={score >= 80 ? 'success' : score >= 60 ? 'normal' : 'exception'}
        />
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
    }
  ];

  if (!store.activeDraft) {
    return (
      <Card>
        <div className="empty-state">
          <p>请选择或创建一个技能</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="regression-tab">
      <Card
        title="回归测试夹具"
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
                  onClick={() => handleRunRegression(fixture)}
                  loading={testing && selectedFixture?.id === fixture.id}
                  disabled={store.busy}
                >
                  运行回归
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
                    <div><strong>禁止内容：</strong>{fixture.forbiddenStrings.join(', ') || '无'}</div>
                  </div>
                }
              />
            </List.Item>
          )}
        />
      </Card>

      {testResult && (
        <Card
          title={
            <Space>
              回归结果
              {testResult.status === 'passed' ? (
                <Tag icon={<CheckCircleOutlined />} color="success">通过</Tag>
              ) : (
                <Tag icon={<CloseCircleOutlined />} color="error">失败</Tag>
              )}
            </Space>
          }
          style={{ marginTop: 16 }}
        >
          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="测试 ID"><code>{testResult.id}</code></Descriptions.Item>
            <Descriptions.Item label="耗时">{testResult.durationMs}ms</Descriptions.Item>
            <Descriptions.Item label="质量评分" span={2}>
              <Progress
                percent={testResult.qualityScore}
                status={testResult.qualityScore >= 80 ? 'success' : testResult.qualityScore >= 60 ? 'normal' : 'exception'}
              />
            </Descriptions.Item>
          </Descriptions>

          <Card title="实际输出" size="small" style={{ marginTop: 16 }}>
            <pre style={{ maxHeight: 300, overflow: 'auto', backgroundColor: '#f5f5f5', padding: 12, borderRadius: 4 }}>
              {JSON.stringify(testResult.actualOutput, null, 2)}
            </pre>
          </Card>

          <Card title="校验结果" size="small" style={{ marginTop: 16 }}>
            <Space direction="vertical">
              <div>
                {testResult.validationResults.outputSchemaValid ? (
                  <CheckCircleOutlined style={{ color: '#52c41a' }} />
                ) : (
                  <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
                )}
                <span style={{ marginLeft: 8 }}>输出符合 outputSchema</span>
              </div>
              <div>
                {testResult.validationResults.noModelCalled ? (
                  <CheckCircleOutlined style={{ color: '#52c41a' }} />
                ) : (
                  <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
                )}
                <span style={{ marginLeft: 8 }}>未调用真实模型</span>
              </div>
              <div>
                {testResult.validationResults.noForbiddenContent ? (
                  <CheckCircleOutlined style={{ color: '#52c41a' }} />
                ) : (
                  <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
                )}
                <span style={{ marginLeft: 8 }}>未包含禁止内容</span>
              </div>
              <div>
                {testResult.validationResults.outputMatchesExpected ? (
                  <CheckCircleOutlined style={{ color: '#52c41a' }} />
                ) : (
                  <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
                )}
                <span style={{ marginLeft: 8 }}>输出与期望一致</span>
              </div>
            </Space>
          </Card>
        </Card>
      )}

      <Card title="回归历史" style={{ marginTop: 16 }}>
        <Table
          dataSource={testRuns}
          columns={runColumns}
          rowKey="id"
          size="small"
          pagination={{ pageSize: 10 }}
        />
      </Card>

      <Modal
        title="创建回归夹具"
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
            <Input placeholder="如：正常故障诊断" />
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

          <Form.Item
            label="禁止内容（每行一项）"
            name="forbiddenStrings"
          >
            <Input.TextArea
              rows={3}
              placeholder="如：&#10;可能&#10;也许&#10;不确定"
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
```

### 2.10 ValidationTab 组件

```typescript
// components/studios/skill/tabs/ValidationTab.tsx
import { FC, useState } from 'react';
import { Card, Button, Form, Checkbox, Table, Tag, Collapse, message, Space } from 'antd';
import { PlayCircleOutlined } from '@ant-design/icons';
import { useSkillStore } from '../store/skillStore';
import type { ValidationResult } from '../types/skill';

const SKILL_CHECKS = [
  { label: 'SKILL.md 语法检查', value: 'syntax', description: '验证 Markdown 语法、标题层级、列表格式' },
  { label: '输出 Schema 完整性', value: 'output-schema', description: '检查输出 Schema 是否定义了所有必要字段' },
  { label: '触发场景覆盖', value: 'trigger-coverage', description: '检查是否有足够的触发场景覆盖主要用例' },
  { label: '依赖闭包完整性', value: 'dependency-closure', description: '检查所有依赖是否存在且版本有效' },
  { label: '回归测试覆盖', value: 'regression-coverage', description: '检查是否有足够的回归夹具覆盖核心场景' },
  { label: '禁止内容检查', value: 'forbidden-content', description: '检查 SKILL.md 是否包含不当表述' }
];

export const ValidationTab: FC = () => {
  const store = useSkillStore();
  const [selectedChecks, setSelectedChecks] = useState<string[]>(SKILL_CHECKS.map(c => c.value));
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
              options={SKILL_CHECKS.map(c => ({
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
// components/studios/skill/store/skillStore.ts
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { skillApi } from '../api/skillApi';
import type {
  SkillAsset,
  SkillDraft,
  TriggerScenario,
  SkillDependency,
  RegressionFixture,
  RegressionTestRun,
  ValidationResult,
  JsonSchema,
  AIGenerateResult,
  AIOptimizeResult,
  DependencyCheckResult,
  DependencyClosure
} from '../types/skill';

interface SkillState {
  skills: SkillAsset[];
  drafts: SkillDraft[];
  activeSkill: SkillAsset | null;
  activeDraft: SkillDraft | null;

  aiOptimizeResult: AIOptimizeResult | null;
  dependencyClosure: DependencyClosure | null;

  validationHistory: ValidationResult[];
  latestValidation: ValidationResult | null;

  busy: boolean;
  error: string | null;

  loadSkills: () => Promise<void>;
  createSkill: () => Promise<void>;
  selectSkill: (skillId: string) => void;
  selectDraft: (draftId: string) => void;
  createDraft: () => Promise<void>;
  saveDraft: () => Promise<void>;
  updateDraft: (draft: SkillDraft) => void;
  loadDrafts: (skillId: string) => Promise<void>;

  addTriggerScenario: (scenario: Omit<TriggerScenario, 'id' | 'draftId' | 'createdBy' | 'createdAt'>) => Promise<void>;
  removeTriggerScenario: (scenarioId: string) => Promise<void>;

  addDependency: (dep: Omit<SkillDependency, 'id' | 'draftId' | 'createdBy' | 'createdAt'>) => Promise<void>;
  removeDependency: (depId: string) => Promise<void>;
  checkDependencies: () => Promise<DependencyCheckResult>;
  loadDependencyClosure: () => Promise<DependencyClosure>;

  validateSyntax: (markdown: string) => Promise<any>;
  aiGenerate: (objective: string, exampleInput?: string, exampleOutput?: string) => Promise<AIGenerateResult>;
  aiOptimize: (markdown: string, outputSchema: JsonSchema) => Promise<AIOptimizeResult>;

  createRegressionFixture: (fixture: Omit<RegressionFixture, 'id' | 'draftId' | 'createdBy' | 'createdAt'>) => Promise<void>;
  runRegressionTest: (fixtureId: string) => Promise<RegressionTestRun>;

  addMutexRule: (rule: { mutualSkillId: string; reason: string }) => Promise<void>;
  removeMutexRule: (ruleId: string) => Promise<void>;

  runValidation: (checks?: string[]) => Promise<ValidationResult>;
  freezeVersion: (version: string) => Promise<void>;
}

export const useSkillStore = create<SkillState>()(
  immer((set, get) => ({
    skills: [],
    drafts: [],
    activeSkill: null,
    activeDraft: null,
    aiOptimizeResult: null,
    dependencyClosure: null,
    validationHistory: [],
    latestValidation: null,
    busy: false,
    error: null,

    loadSkills: async () => {
      set((state) => { state.busy = true; });
      try {
        const skills = await skillApi.list();
        set((state) => {
          state.skills = skills;
          state.busy = false;
        });
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    createSkill: async () => {
      set((state) => { state.busy = true; });
      try {
        const newSkill = await skillApi.create({
          kind: 'Skill',
          name: `skill.new-${Date.now()}`,
          description: '',
          skillMarkdown: '',
          outputSchema: { type: 'object', properties: {} }
        });
        set((state) => {
          state.skills.push(newSkill);
          state.activeSkill = newSkill;
          state.busy = false;
        });
        await get().loadDrafts(newSkill.id);
      } catch (error: any) {
        set((state) => {
          state.error = error.message;
          state.busy = false;
        });
      }
    },

    selectSkill: (skillId: string) => {
      const skill = get().skills.find(s => s.id === skillId);
      set((state) => {
        state.activeSkill = skill || null;
      });
      if (skill) {
        get().loadDrafts(skill.id);
      }
    },

    selectDraft: (draftId: string) => {
      const draft = get().drafts.find(d => d.id === draftId);
      set((state) => {
        state.activeDraft = draft || null;
      });
    },

    createDraft: async () => {
      const { activeSkill } = get();
      if (!activeSkill) return;

      set((state) => { state.busy = true; });
      try {
        const draft = await skillApi.createDraft(activeSkill.id);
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

    loadDrafts: async (skillId: string) => {
      try {
        const drafts = await skillApi.listDrafts(skillId);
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
        const updated = await skillApi.updateDraft(activeDraft.id, activeDraft);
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

    addTriggerScenario: async (scenario) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const newScenario: TriggerScenario = {
        ...scenario,
        id: `scenario_${Date.now()}`,
        draftId: activeDraft.id,
        createdBy: 'current-user',
        createdAt: new Date().toISOString()
      };

      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.triggerScenarios.push(newScenario);
        }
      });
    },

    removeTriggerScenario: async (scenarioId) => {
      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.triggerScenarios = state.activeDraft.triggerScenarios.filter(
            s => s.id !== scenarioId
          );
        }
      });
    },

    addDependency: async (dep) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const newDep: SkillDependency = {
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

    checkDependencies: async () => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      return skillApi.checkDependencies(activeDraft.id);
    },

    loadDependencyClosure: async () => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      const closure = await skillApi.getDependencyClosure(activeDraft.id);
      set((state) => {
        state.dependencyClosure = closure;
      });
      return closure;
    },

    validateSyntax: async (markdown) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      return skillApi.validateSyntax(activeDraft.id, markdown);
    },

    aiGenerate: async (objective, exampleInput, exampleOutput) => {
      return skillApi.aiGenerate(objective, exampleInput, exampleOutput);
    },

    aiOptimize: async (markdown, outputSchema) => {
      const { activeDraft, activeSkill } = get();
      if (!activeDraft || !activeSkill) throw new Error('未选择草稿');

      const result = await skillApi.aiOptimize(activeSkill.id, activeDraft.id, markdown, outputSchema);
      set((state) => {
        state.aiOptimizeResult = result;
      });
      return result;
    },

    createRegressionFixture: async (fixture) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const newFixture: RegressionFixture = {
        ...fixture,
        id: `fix_${Date.now()}`,
        draftId: activeDraft.id,
        createdBy: 'current-user',
        createdAt: new Date().toISOString()
      };

      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.regressionFixtures.push(newFixture);
        }
      });
    },

    runRegressionTest: async (fixtureId) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      set((state) => { state.busy = true; });
      try {
        const result = await skillApi.runRegressionTest(activeDraft.id, fixtureId);
        set((state) => {
          if (statestate.activeDraft) {
            state.activeDraft.regressionRuns.unshift(result);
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

    addMutexRule: async (rule) => {
      const { activeDraft } = get();
      if (!activeDraft) return;

      const newRule = {
        ...rule,
        id: `mutex_${Date.now()}`,
        draftId: activeDraft.id,
        createdBy: 'current-user',
        createdAt: new Date().toISOString()
      };

      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.mutexRules.push(newRule);
        }
      });
    },

    removeMutexRule: async (ruleId) => {
      set((state) => {
        if (state.activeDraft) {
          state.activeDraft.mutexRules = state.activeDraft.mutexRules.filter(r => r.id !== ruleId);
        }
      });
    },

    runValidation: async (checks = []) => {
      const { activeDraft } = get();
      if (!activeDraft) throw new Error('未选择草稿');

      set((state) => { state.busy = true; });
      try {
        const result = await skillApi.validate({
          draftId: activeDraft.id,
          validatorVersion: 'skill-validator-v1.0',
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
        await skillApi.freezeVersion(activeDraft.id, version);
        set((state) => { state.busy = false; });
        if (get().activeSkill) {
          await get().loadDrafts(get().activeSkill.id);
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
// components/studios/skill/api/skillApi.ts
import { apiClient } from '../../../api/client';
import type {
  SkillAsset,
  SkillDraft,
  ValidationResult,
  JsonSchema,
  AIGenerateResult,
  AIOptimizeResult,
  DependencyCheckResult,
  DependencyClosure,
  RegressionTestRun
} from '../types/skill';

export const skillApi = {
  list: async (): Promise<SkillAsset[]> => {
    const response = await apiClient.get<{ items: SkillAsset[] }>('/assets?kind=Skill');
    return response.items;
  },

  get: async (id: string): Promise<SkillAsset> => {
    return apiClient.get<SkillAsset>(`/assets/${encodeURIComponent(id)}`);
  },

  create: async (data: Partial<SkillAsset>): Promise<SkillAsset> => {
    return apiClient.post<SkillAsset>('/assets', data);
  },

  listDrafts: async (assetId: string): Promise<SkillDraft[]> => {
    const response = await apiClient.get<{ items: SkillDraft[] }>(
      `/assets/${encodeURIComponent(assetId)}/drafts`
    );
    return response.items;
  },

  createDraft: async (assetId: string): Promise<SkillDraft> => {
    return apiClient.post<SkillDraft>(`/assets/${encodeURIComponent(assetId)}/drafts`);
  },

  updateDraft: async (draftId: string, data: Partial<SkillDraft>): Promise<SkillDraft> => {
    return apiClient.patch<SkillDraft>(`/assets/drafts/${encodeURIComponent(draftId)}`, data);
  },

  freezeVersion: async (draftId: string, version: string): Promise<{ versionId: string }> => {
    return apiClient.post(`/assets/drafts/${encodeURIComponent(draftId)}/freeze`, { version });
  },

  addTriggerScenario: async (draftId: string, scenario: any): Promise<{ scenarioId: string }> => {
    return apiClient.post(`/studio/skill/${encodeURIComponent(draftId)}/trigger-scenarios`, scenario);
  },

  updateTriggerScenario: async (draftId: string, scenarioId: string, updates: any): Promise<void> => {
    return apiClient.put(`/studio/skill/${encodeURIComponent(draftId)}/trigger-scenarios/${encodeURIComponent(scenarioId)}`, updates);
  },

  removeTriggerScenario: async (draftId: string, scenarioId: string): Promise<void> => {
    return apiClient.delete(`/studio/skill/${encodeURIComponent(draftId)}/trigger-scenarios/${encodeURIComponent(scenarioId)}`);
  },

  addDependency: async (draftId: string, dep: any): Promise<{ dependencyId: string }> => {
    return apiClient.post(`/studio/skill/${encodeURIComponent(draftId)}/dependencies`, dep);
  },

  removeDependency: async (draftId: string, depId: string): Promise<void> => {
    return apiClient.delete(`/studio/skill/${encodeURIComponent(draftId)}/dependencies/${encodeURIComponent(depId)}`);
  },

  getDependencyClosure: async (draftId: string): Promise<DependencyClosure> => {
    return apiClient.get<DependencyClosure>(`/studio/skill/${encodeURIComponent(draftId)}/dependency-closure`);
  },

  checkDependencies: async (draftId: string): Promise<DependencyCheckResult> => {
    return apiClient.post<DependencyCheckResult>(`/studio/skill/${encodeURIComponent(draftId)}/check-dependencies`);
  },

  validateSyntax: async (draftId: string, markdown: string): Promise<{ valid: boolean; errors: any[]; warnings: any[] }> => {
    return apiClient.post(`/studio/skill/${encodeURIComponent(draftId)}/validate-syntax`, { markdown });
  },

  createRegressionFixture: async (draftId: string, fixture: any): Promise<{ fixtureId: string }> => {
    return apiClient.post(`/studio/skill/${encodeURIComponent(draftId)}/regression-fixtures`, fixture);
  },

  getRegressionFixtures: async (draftId: string): Promise<any[]> => {
    const response = await apiClient.get<{ items: any[] }>(`/studio/skill/${encodeURIComponent(draftId)}/regression-fixtures`);
    return response.items;
  },

  runRegressionTest: async (draftId: string, fixtureId: string): Promise<RegressionTestRun> => {
    return apiClient.post<RegressionTestRun>(`/studio/skill/${encodeURIComponent(draftId)}/regression-tests`, { fixtureId });
  },

  getRegressionHistory: async (draftId: string): Promise<RegressionTestRun[]> => {
    const response = await apiClient.get<{ items: RegressionTestRun[] }>(`/studio/skill/${encodeURIComponent(draftId)}/regression-tests`);
    return response.items;
  },

  aiGenerate: async (objective: string, exampleInput?: string, exampleOutput?: string): Promise<AIGenerateResult> => {
    return apiClient.post<AIGenerateResult>('/ai/skill-generate', {
      skillName: '',
      objective,
      exampleInput: exampleInput ? JSON.parse(exampleInput) : undefined,
      exampleOutput: exampleOutput ? JSON.parse(exampleOutput) : undefined
    });
  },

  aiOptimize: async (skillId: string, draftId: string, currentMarkdown: string, outputSchema: JsonSchema): Promise<AIOptimizeResult> => {
    return apiClient.post<AIOptimizeResult>('/ai/skill-optimize', {
      skillId,
      draftId,
      currentMarkdown,
      outputSchema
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
  }
};
```

---

## 5. 类型定义

```typescript
// components/studios/skill/types/skill.ts

export type JsonSchema = {
  type: string;
  properties?: Record<string, any>;
  required?: string[];
  items?: JsonSchema;
  description?: string;
  [key: string]: any;
};

export type SkillAsset = {
  id: string;
  kind: 'Skill';
  name: string;

  description: string;
  skillMarkdown: string;

  outputSchema: JsonSchema;

  tenantId: string;
  owner: string;
  status: 'draft' | 'active' | 'deprecated';
  currentVersion: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type TriggerScenario = {
  id: string;
  draftId: string;

  name: string;
  keywords: string[];
  priority: 'high' | 'medium' | 'low';
  description?: string;

  createdBy: string;
  createdAt: string;
};

export type SkillDependency = {
  id: string;
  draftId: string;

  assetId: string;
  versionId: string;
  relationType: 'hard' | 'soft';

  usageDescription: string;

  createdBy: string;
  createdAt: string;
};

export type MutexRule = {
  id: string;
  draftId: string;

  mutualSkillId: string;
  reason: string;

  createdBy: string;
  createdAt: string;
};

export type RegressionFixture = {
  id: string;
  draftId: string;

  name: string;
  version: string;

  fixedInput: unknown;
  expectedOutput: unknown;

  forbiddenStrings: string[];

  createdBy: string;
  createdAt: string;
};

export type RegressionTestRun = {
  id: string;
  draftId: string;
  fixtureId: string;

  status: 'passed' | 'failed';

  actualOutput: unknown;

  validationResults: {
    outputSchemaValid: boolean;
    noModelCalled: boolean;
    noForbiddenContent: boolean;
    outputMatchesExpected: boolean;
  };

  qualityScore: number;

  durationMs: number;

  createdBy: string;
  createdAt: string;
};

export type SkillDraft = {
  id: string;
  skillId: string;
  revision: number;

  displayName: string;
  description: string;
  owner: string;
  tags: string[];

  skillMarkdown: string;
  outputSchema: JsonSchema;

  triggerScenarios: TriggerScenario[];
  dependencies: SkillDependency[];
  mutexRules: MutexRule[];
  regressionFixtures: RegressionFixture[];
  regressionRuns: RegressionTestRun[];

  status: 'draft' | 'frozen';
  contentDigest?: string;

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type AIGenerateResult = {
  skillMarkdown: string;
  triggerScenarios: Array<{
    name: string;
    keywords: string[];
    priority: 'high' | 'medium' | 'low';
  }>;
  outputSchema: JsonSchema;
  explanation: string;
};

export type OptimizationSuggestion = {
  type: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  path?: string;
  fix?: string;
};

export type AIOptimizeResult = {
  optimizedMarkdown: string;
  suggestions: OptimizationSuggestion[];
  overallScore: number;
  explanation: string;
};

export type DependencyNode = {
  id: string;
  kind: string;
  version: string;
};

export type DependencyEdge = {
  source: string;
  target: string;
  relationType: 'hard' | 'soft';
};

export type DependencyClosure = {
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  closureDigest: string;
  depth: number;
};

export type DependencyError = {
  assetId: string;
  message: string;
};

export type DependencyWarning = {
  assetId: string;
  message: string;
};

export type DependencyCheckResult = {
  valid: boolean;
  errors: DependencyError[];
  warnings: DependencyWarning[];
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
// components/studios/skill/utils/validators.ts

export const skillValidators = {
  skillName: [
    { required: true, message: '请输入技能名称' },
    { pattern: /^skill\.[a-z0-9-]+$/, message: '技能名称格式：skill.xxx-yyy' }
  ],

  displayName: [
    { required: true, message: '请输入显示名称' }
  ],

  validateSkillMarkdown: (markdown: string): { valid: boolean; errors: string[] } => {
    const errors: string[] = [];

    if (!markdown.trim()) {
      errors.push('SKILL.md 不能为空');
      return { valid: false, errors };
    }

    const lines = markdown.split('\n');
    let hasTarget = false;
    let hasSteps = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      if (line.startsWith('# ') && line.includes('目标')) {
        hasTarget = true;
      }
      if (line.startsWith('# ') && (line.includes('步骤') || line.includes('执行'))) {
        hasSteps = true;
      }

      if (line.startsWith('```') && !line.endsWith('```')) {
        let closed = false;
        for (let j = i + 1; j < lines.length; j++) {
          if (lines[j].trim().startsWith('```')) {
            closed = true;
            break;
          }
        }
        if (!closed) {
          errors.push(`行 ${i + 1}: 代码块未闭合`);
        }
      }
    }

    if (!hasTarget) errors.push('缺少 "# 目标" 章节');
    if (!hasSteps) errors.push('缺少 "# 执行步骤" 或 "# 执行" 章节');

    return { valid: errors.length === 0, errors };
  },

  validateTriggerKeywords: (keywords: string[]): string | null => {
    if (keywords.length === 0) return '至少需要一个触发词';
    if (keywords.some(k => k.trim().length === 0)) return '触发词不能为空';
    return null;
  },

  validateOutputSchema: (schema: any): string | null => {
    if (!schema) return '输出 Schema 不能为空';
    if (!schema.type) return '输出 Schema 必须包含 type';
    if (schema.type === 'object' && !schema.properties) return '对象类型必须包含 properties';
    return null;
  }
};
```

```typescript
// components/studios/skill/utils/markdownParser.ts

export const markdownParser = {
  extractSections: (markdown: string): Record<string, string> => {
    const sections: Record<string, string> = {};
    const lines = markdown.split('\n');
    let currentSection = '';
    let currentContent: string[] = [];

    for (const line of lines) {
      if (line.startsWith('# ')) {
        if (currentSection) {
          sections[currentSection] = currentContent.join('\n').trim();
        }
        currentSection = line.substring(2).trim();
        currentContent = [];
      } else {
        currentContent.push(line);
      }
    }

    if (currentSection) {
      sections[currentSection] = currentContent.join('\n').trim();
    }

    return sections;
  },

  extractAssetReferences: (markdown: string): Array<{ kind: string; id: string; version?: string }> => {
    const refs: Array<{ kind: string; id: string; version?: string }> = [];
    const pattern = /(tool|schema|ontology|connector|skill)\.([\w-]+)(?:\s*@\s*(v[\d.]+))?/g;
    let match;

    while ((match = pattern.exec(markdown)) !== null) {
      refs.push({
        kind: match[1],
        id: `${match[1]}.${match[2]}`,
        version: match[3]
      });
    }

    return refs;
  },

  countSteps: (markdown: string): number => {
    const lines = markdown.split('\n');
    let count = 0;
    let inStepsSection = false;

    for (const line of lines) {
      if (line.match(/^#\s*(步骤|执行)/)) {
        inStepsSection = true;
      } else if (line.startsWith('# ')) {
        inStepsSection = false;
      } else if (inStepsSection && line.match(/^\d+\./)) {
        count++;
      }
    }

    return count;
  }
};
```

---

## 7. 测试用例

```typescript
// __tests__/studios/skill/SkillStudio.test.tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SkillStudio } from '../../../components/studios/skill/SkillStudio';
import { useSkillStore } from '../../../components/studios/skill/store/skillStore';

describe('SkillStudio', () => {
  beforeEach(() => {
    useSkillStore.setState({
      skills: [],
      drafts: [],
      activeSkill: null,
      activeDraft: null,
      busy: false,
      error: null
    });
  });

  it('渲染空状态', () => {
    render(<SkillStudio />);
    expect(screen.getByText('新建技能')).toBeInTheDocument();
  });

  it('创建新技能', async () => {
    render(<SkillStudio />);
    fireEvent.click(screen.getByText('新建技能'));
    await waitFor(() => {
      expect(useSkillStore.getState().skills.length).toBe(1);
    });
  });

  it('切换 Tab', () => {
    render(<SkillStudio />);
    fireEvent.click(screen.getByText('触发条件'));
    expect(screen.getByText('触发条件')).toBeInTheDocument();
  });
});
```

```typescript
// __tests__/studios/skill/skillValidators.test.ts
import { skillValidators } from '../../../components/studios/skill/utils/validators';

describe('skillValidators', () => {
  it('验证 SKILL.md 语法', () => {
    const valid = `# 目标\n分析系统故障\n\n# 执行步骤\n1. 收集日志\n2. 分析数据`;
    const result = skillValidators.validateSkillMarkdown(valid);
    expect(result.valid).toBe(true);
  });

  it('检测缺少目标章节', () => {
    const invalid = `# 执行步骤\n1. 收集日志`;
    const result = skillValidators.validateSkillMarkdown(invalid);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('缺少 "# 目标" 章节');
  });

  it('检测代码块未闭合', () => {
    const invalid = `# 目标\n分析\n\`\`\`json\n{"key": "value"}`;
    const result = skillValidators.validateSkillMarkdown(invalid);
    expect(result.valid).toBe(false);
  });

  it('验证触发关键词', () => {
    expect(skillValidators.validateTriggerKeywords(['故障', '异常'])).toBeNull();
    expect(skillValidators.validateTriggerKeywords([])).not.toBeNull();
  });
});
```

```typescript
// __tests__/studios/skill/markdownParser.test.ts
import { markdownParser } from '../../../components/studios/skill/utils/markdownParser';

describe('markdownParser', () => {
  it('提取章节', () => {
    const md = `# 目标\n分析故障\n\n# 步骤\n1. 收集日志`;
    const sections = markdownParser.extractSections(md);
    expect(sections['目标']).toBe('分析故障');
    expect(sections['步骤']).toBe('1. 收集日志');
  });

  it('提取资产引用', () => {
    const md = `使用 tool.read-log @ v1.0.0 读取日志\n参考 schema.fault-report`;
    const refs = markdownParser.extractAssetReferences(md);
    expect(refs).toHaveLength(2);
    expect(refs[0].id).toBe('tool.read-log');
    expect(refs[0].version).toBe('v1.0.0');
  });

  it('统计步骤数', () => {
    const md = `# 目标\n分析\n\n# 执行步骤\n1. 第一步\n2. 第二步\n3. 第三步`;
    const count = markdownParser.countSteps(md);
    expect(count).toBe(3);
  });
});
```

---

## 8. 设计总结

### 8.1 组件清单

| 组件名 | 类型 | 职责 |
|--------|------|------|
| SkillStudio | 页面 | 主容器，协调各 Tab |
| InstructionTab | Tab | SKILL.md 指令编辑 |
| BasicInfoSection | 表单区 | 技能基本信息 |
| SkillMarkdownEditor | 编辑器 | Markdown 编辑/预览 |
| OutputSchemaEditor | 编辑器 | 输出 Schema 编辑 |
| AIGenerateModal | 对话框 | AI 生成指令 |
| AIOptimizePanel | 面板 | AI 优化建议展示 |
| TriggerTab | Tab | 触发条件管理 |
| DependencyTab | Tab | 资产依赖管理 |
| RegressionTab | Tab | 固定回归测试 |
| ValidationTab | Tab | 校验功能 |

### 8.2 状态管理

- **Zustand Store**：`useSkillStore` 管理技能资产、草稿、触发场景、依赖、回归夹具
- **本地状态**：对话框可见性、编辑器模式、AI 结果
- **不可变更新**：使用 immer middleware

### 8.3 API 集成

- 复用通用资产 API（`/assets`）
- 触发场景：`/studio/skill/{draftId}/trigger-scenarios`
- 依赖管理：`/studio/skill/{draftId}/dependencies`
- 依赖闭包：`/studio/skill/{draftId}/dependency-closure`
- 语法验证：`/studio/skill/{draftId}/validate-syntax`
- 回归测试：`/studio/skill/{draftId}/regression-fixtures` + `/regression-tests`
- AI 生成：`/api/v1/ai/skill-generate`
- AI 优化：`/api/v1/ai/skill-optimize`

### 8.4 关键交互流程

1. **创建技能**：填写名称/描述 → 创建技能资产
2. **编写 SKILL.md**：Markdown 编辑器 → 实时预览 → 语法检查
3. **AI 生成指令**：输入目标/示例 → AI 生成草稿 → 手动调整
4. **AI 优化指令**：点击优化 → AI 分析建议 → 采纳/拒绝
5. **定义输出 Schema**：可视化/JSON 模式 → 定义输出结构
6. **配置触发场景**：添加场景 → 设置关键词/优先级
7. **管理依赖**：添加 Tool/Schema/Ontology 依赖 → 指定版本和使用说明
8. **检查依赖闭包**：查看完整依赖图 → 检查循环依赖
9. **创建回归夹具**：定义固定输入/期望输出/禁止内容
10. **运行回归测试**：选择夹具 → 执行测试（不调用真实模型）→ 查看质量评分
11. **运行校验**：选择检查项 → 执行校验 → 查看结果
12. **冻结版本**：输入版本号 → 冻结草稿

### 8.5 依赖关系

- **依赖 Tool Studio**：Skill 通过依赖引用 Tool 资产
- **依赖 Schema Studio**：Skill 的输出 Schema 可引用 Schema 资产
- **依赖 Ontology Studio**：Skill 可引用 Ontology 术语
- **被 Knowledge Studio 依赖**：Knowledge 可引用 Skill 进行知识处理

### 8.6 开发优先级

1. **P0**：InstructionTab（SKILL.md 编辑 + AI 生成/优化）
2. **P0**：TriggerTab（触发场景管理）
3. **P0**：DependencyTab（依赖管理 + 闭包检查）
4. **P1**：RegressionTab（固定回归测试）
5. **P1**：ValidationTab（校验功能）
6. **P2**：OutputSchemaEditor 增强（嵌套对象、数组类型）
7. **P2**：依赖图可视化（D3 渲染）
