/**
 * Connector Studio platform page - integrates the full ConnectorStudio editor
 * with the shared useStudio asset/draft management.
 */
import { useState, useCallback } from 'react';
import {
  Save, FileCheck2, ShieldCheck,
} from 'lucide-react';
import { Metrics, PageHeading, StatusTag } from './PlatformCommon';
import { StudioAssetBrowser, StudioBoundary } from './studio-shared';
import { useStudio } from './useStudio';
import { ConnectorStudio } from '../studios/connector/ConnectorStudio';
import { connectorInitial } from '../studios/connector/defaults';

type Props = { onNotify: (message: string) => void };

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

  const validateDraft = useCallback(async () => {
    setBusy(true);
    try {
      await studio.validate();
      onNotify('专项校验完成');
    } catch (e) {
      onNotify(`校验失败: ${e instanceof Error ? e.message : String(e)}`);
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
        { label: '专项校验', value: String(validations.length), note: '冻结前必须通过' },
        { label: '校验状态', value: validations[0]?.status ?? '未校验', note: '当前草稿最新记录' },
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
            connectorName={activeAsset?.name ?? null}
            draftContent={studio.content}
            onNotify={onNotify}
          />

          {activeDraft && (
            <div className="studio-validation-footer">
              <span>Connector 配置变更需经过健康检查和变更提案评审；冻结前先运行专项校验。</span>
              <div className="studio-action-cluster">
                <button className="button button--secondary button--small" disabled={busy} onClick={() => void saveDraft()}>
                  <Save size={12} />保存草稿
                </button>
                <button className="button button--secondary button--small" disabled={busy} onClick={() => void validateDraft()}>
                  <ShieldCheck size={12} />运行校验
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
