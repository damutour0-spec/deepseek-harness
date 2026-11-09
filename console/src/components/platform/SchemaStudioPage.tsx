/**
 * Schema Studio platform page - integrates the full SchemaStudio editor
 * with the shared useStudio asset/draft management.
 */
import { useState, useCallback } from 'react';
import {
  Database, Eye, Code, ShieldCheck,
  Save, FileCheck2, History,
} from 'lucide-react';
import { Metrics, PageHeading, StatusTag } from './PlatformCommon';
import { StudioAssetBrowser, StudioBoundary } from './studio-shared';
import { useStudio } from './useStudio';
import { SchemaStudio } from '../studios/schema/SchemaStudio';

type Props = { onNotify: (message: string) => void };

const schemaInitial = (assetId: string) => ({
  schema: {
    name: assetId.split('.').at(-1) ?? 'new_schema',
    version: '1.0.0',
    displayName: '',
    owner: '',
    tags: [],
    fields: [],
    source: 'manual',
  },
  deps: [],
  acl: {},
  source: { studio: 'schema', studioValidationRequired: true },
});

export function SchemaStudioPage({ onNotify }: Props) {
  const studio = useStudio('schema', schemaInitial, onNotify);
  const { activeAsset, activeDraft } = studio;
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  const saveDraft = useCallback(async () => {
    setBusy(true);
    try {
      await studio.saveDraft();
      onNotify('草稿已保存');
      setRevision((r) => r + 1);
    } catch (e) {
      onNotify(`保存失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }, [studio, onNotify]);

  const handleFreeze = useCallback(async (version: string) => {
    setBusy(true);
    try {
      await studio.freeze(version);
      onNotify(`版本 ${version} 已冻结`);
    } catch (e) {
      onNotify(`冻结失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }, [studio, onNotify]);

  const validations = studio.studio.data?.validations ?? [];

  return (
    <section className="platform-page authoring-studio" data-view="schema-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="SCHEMA AUTHORING / DATA CONTRACTS"
        title="Schema Studio"
        description="定义数据契约、可视化编辑字段、JSON Schema 校验；支持从 Connector 反向导入和 AI 生成。"
        action="新建 Schema 草稿"
        onAction={() => void studio.createDraft()}
      />
      <Metrics items={[
        { label: 'Schema 资产', value: String(studio.assets.length), note: '治理目录真实记录' },
        { label: '当前 Draft', value: activeDraft ? `rev.${activeDraft.revision}` : '—', note: activeDraft?.id ?? '未选择' },
        { label: '字段数', value: String(studio.content?.schema?.fields?.length ?? 0), note: '当前草稿' },
        { label: '校验历史', value: String(validations.length), note: '持久化运行记录' },
      ]} />
      <div className="studio-workspace">
        <StudioAssetBrowser
          kind="Schema"
          assets={studio.assets}
          activeAsset={activeAsset}
          drafts={studio.drafts.data?.items ?? []}
          activeDraft={activeDraft}
          onAsset={studio.setAssetId}
          onDraft={studio.setDraftId}
          onCreateAsset={studio.createAsset}
          onCreateDraft={studio.createDraft}
          busy={busy}
        />
        <div className="studio-editor">
          <div className="studio-editor-header">
            <div>
              <span className="eyebrow">AUTHORING / {activeDraft?.id ?? 'NO DRAFT'}</span>
              <h2>{activeAsset?.name ?? '选择或创建 Schema'}</h2>
              <code>{activeAsset?.id ?? '—'} · revision {activeDraft?.revision ?? '—'}</code>
            </div>
            <StatusTag value={activeDraft?.status ?? '草稿'} />
          </div>

          <SchemaStudio
            draftId={activeDraft?.id ?? null}
            revision={revision}
            onNotify={onNotify}
            onFreeze={handleFreeze}
          />

          {activeDraft && (
            <div className="studio-validation-footer">
              <span>Schema 变更需经过校验并记录版本历史；冻结后不可修改。</span>
              <div className="studio-action-cluster">
                <button className="button button--secondary button--small" disabled={busy} onClick={() => void saveDraft()}>
                  <Save size={12} />保存草稿
                </button>
              </div>
            </div>
          )}
        </div>
        <StudioBoundary>
          Schema 编辑支持可视化与 JSON 双模式。从 Connector 导入时需确保连接已测试通过。
        </StudioBoundary>
      </div>
    </section>
  );
}

export default SchemaStudioPage;
