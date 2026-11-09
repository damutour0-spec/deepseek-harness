/**
 * Connector Studio platform page - integrates the full ConnectorStudio editor
 * with the shared useStudio asset/draft management.
 */
import { useState, useCallback } from 'react';
import {
  Save, FileCheck2,
} from 'lucide-react';
import { Metrics, PageHeading, StatusTag } from './PlatformCommon';
import { StudioAssetBrowser, StudioBoundary } from './studio-shared';
import { useStudio } from './useStudio';
import { ConnectorStudio } from '../studios/connector/ConnectorStudio';

type Props = { onNotify: (message: string) => void };

const connectorInitial = (assetId: string) => ({
  schema: {
    type: 'database',
    host: '',
    port: 5432,
    database: '',
    username: '',
    password: '',
    displayName: assetId.split('.').at(-1) ?? 'New Connector',
    owner: '',
    tags: [],
  },
  deps: [],
  acl: {},
  source: { studio: 'connector', studioValidationRequired: true },
});

export function ConnectorStudioPage({ onNotify }: Props) {
  const studio = useStudio('connector', connectorInitial, onNotify);
  const { activeAsset, activeDraft } = studio;
  const [busy, setBusy] = useState(false);

  const saveDraft = useCallback(async () => {
    setBusy(true);
    try {
      await studio.saveDraft();
      onNotify('草稿已保存');
    } catch (e) {
      onNotify(`保存失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }, [studio, onNotify]);

  const validations = studio.studio.data?.validations ?? [];

  return (
    <section className="platform-page authoring-studio" data-view="connector-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="CONNECTOR AUTHORING / DATA SOURCES"
        title="Connector Studio"
        description="配置数据库连接、元数据同步、健康检查与变更提案；所有连接测试均记录审计日志。"
        action="新建 Connector 草稿"
        onAction={() => void studio.createDraft()}
      />
      <Metrics items={[
        { label: 'Connector 资产', value: String(studio.assets.length), note: '治理目录真实记录' },
        { label: '当前 Draft', value: activeDraft ? `rev.${activeDraft.revision}` : '—', note: activeDraft?.id ?? '未选择' },
        { label: '健康检查', value: String(validations.filter((v) => (v as unknown as { type?: string }).type === 'health').length), note: '最近 24 小时' },
        { label: '变更提案', value: String(validations.filter((v) => (v as unknown as { type?: string }).type === 'proposal').length), note: '待评审' },
      ]} />
      <div className="studio-workspace">
        <StudioAssetBrowser
          kind="Connector"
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
              <h2>{activeAsset?.name ?? '选择或创建 Connector'}</h2>
              <code>{activeAsset?.id ?? '—'} · revision {activeDraft?.revision ?? '—'}</code>
            </div>
            <StatusTag value={activeDraft ? `rev.${activeDraft.revision}` : '草稿'} />
          </div>

          <ConnectorStudio
            connectorId={activeDraft?.id ?? null}
            onNotify={onNotify}
          />

          {activeDraft && (
            <div className="studio-validation-footer">
              <span>Connector 配置变更需经过健康检查和变更提案评审。</span>
              <div className="studio-action-cluster">
                <button className="button button--secondary button--small" disabled={busy} onClick={() => void saveDraft()}>
                  <Save size={12} />保存草稿
                </button>
                <button className="button button--primary button--small" disabled={busy} onClick={() => void studio.freeze('1.0.0').catch(() => {})}>
                  <FileCheck2 size={12} />冻结版本
                </button>
              </div>
            </div>
          )}
        </div>
        <StudioBoundary>
          Connector 测试只验证配置正确性和连接可达性。生产环境元数据同步需另有调度任务。
        </StudioBoundary>
      </div>
    </section>
  );
}

export default ConnectorStudioPage;
