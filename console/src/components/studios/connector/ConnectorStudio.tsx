import { useState, useEffect, useCallback } from 'react';
import {
  Plug, Database, HeartPulse, FileText,
  Save, Play, CheckCircle2, XCircle, AlertTriangle,
  RefreshCw, ArrowLeftRight, ThumbsUp, ThumbsDown,
} from 'lucide-react';
import { useConnector } from './hooks/useConnector';
import { useConnectorStore } from './connectorStore';
import { connectorCreatePayload } from './defaults';
import type { Connector } from './types';

type Tab = 'config' | 'metadata' | 'health' | 'proposals';

interface Props {
  /** AssetDraft id：后端按 Connector 实体 id 或 draft_id 解析。 */
  connectorId: string | null;
  /** 当前资产名称，用于自动创建 Connector 实体时的默认 name。 */
  connectorName?: string | null;
  /** 当前 AssetDraft 内容（connectorInitial），用于自动创建时的默认连接配置。 */
  draftContent?: unknown;
  onNotify: (message: string) => void;
}

export function ConnectorStudio({ connectorId, connectorName, draftContent, onNotify }: Props) {
  const createDefaults = useCallback(() => connectorCreatePayload({
    draftId: connectorId ?? '',
    assetName: connectorName,
    content: draftContent,
  }), [connectorId, connectorName, draftContent]);
  const connector = useConnector(connectorId, createDefaults);
  const { connector: data, snapshots, healthHistory, proposals, testResult, syncResult, diffResult, busy, error } = useConnectorStore();
  const [tab, setTab] = useState<Tab>('config');

  useEffect(() => {
    // 切换草稿时清空上一份连接数据，避免旧实体内容串到新草稿。
    connector.reset();
    if (!connectorId) return;
    let cancelled = false;
    void (async () => {
      // 先确保实体存在（不存在会自动创建），再加载依赖实体的快照/健康/提案，
      // 否则三个并发请求会先于创建完成返回 404，覆盖掉真正的错误状态。
      const loaded = await connector.loadConnector();
      if (!loaded || cancelled) return;
      await Promise.all([
        connector.loadSnapshots(),
        connector.loadHealthHistory(),
        connector.loadProposals(),
      ]);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectorId]);

  if (!connectorId) {
    return (
      <div className="studio-test-empty">
        <Plug size={26} />
        <p>选择或创建一个 Connector 以开始配置。</p>
      </div>
    );
  }

  return (
    <div className="connector-studio" data-view="connector-studio">
      {error && <div className="studio-error-banner">{error}</div>}

      <div className="studio-tabs">
        <button className={tab === 'config' ? 'is-active' : ''} onClick={() => setTab('config')}>
          <Database size={13} />连接配置
        </button>
        <button className={tab === 'metadata' ? 'is-active' : ''} onClick={() => setTab('metadata')}>
          <ArrowLeftRight size={13} />元数据同步
        </button>
        <button className={tab === 'health' ? 'is-active' : ''} onClick={() => setTab('health')}>
          <HeartPulse size={13} />健康检查
        </button>
        <button className={tab === 'proposals' ? 'is-active' : ''} onClick={() => setTab('proposals')}>
          <FileText size={13} />变更提案
        </button>
      </div>

      <div className="studio-tab-content">
        {tab === 'config' && data && (
          <ConfigTab
            key={data.id}
            connector={data}
            onSave={connector.saveConnector}
            onTest={connector.testConnection}
            testResult={testResult}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'config' && !data && busy && (
          <div className="studio-test-empty">
            <RefreshCw size={26} />
            <p>正在初始化 Connector 配置实体…</p>
          </div>
        )}
        {tab === 'config' && !data && !busy && (
          <div className="studio-test-empty">
            <AlertTriangle size={26} />
            <p>{error ? `连接配置实体加载失败：${error}` : '连接配置实体尚未创建。'}</p>
            <button className="button button--primary button--small" onClick={() => void connector.loadConnector()}>
              <Plug size={12} />创建 / 重试
            </button>
          </div>
        )}
        {tab === 'metadata' && (
          <MetadataTab snapshots={snapshots} syncResult={syncResult} diffResult={diffResult} onSync={connector.syncMetadata} onDiff={connector.loadDiff} busy={busy} onNotify={onNotify} />
        )}
        {tab === 'health' && (
          <HealthTab healthHistory={healthHistory} onRunCheck={connector.runHealthCheck} busy={busy} onNotify={onNotify} />
        )}
        {tab === 'proposals' && (
          <ProposalsTab proposals={proposals} onApprove={connector.approveProposal} onReject={connector.rejectProposal} busy={busy} />
        )}
      </div>

      <div className="studio-validation-footer">
        <span>Connector 配置修改后需重新测试连接；元数据变更需通过提案审批。</span>
        <div className="studio-action-cluster">
          <button className="button button--secondary button--small" disabled={busy} onClick={() => connector.testConnection()}>
            <Play size={12} />测试连接
          </button>
          <button className="button button--secondary button--small" disabled={busy} onClick={() => connector.syncMetadata()}>
            <RefreshCw size={12} />同步元数据
          </button>
        </div>
      </div>
    </div>
  );
}

function ConfigTab({ connector, onSave, onTest, testResult, busy, onNotify }: {
  connector: Connector;
  onSave: (data: Partial<Connector>) => Promise<Connector | null>;
  onTest: () => Promise<unknown>;
  testResult: { status: string; latencyMs: number } | null;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [form, setForm] = useState({
    name: connector.name,
    type: connector.type,
    endpoint: connector.endpoint ?? '',
    description: connector.description ?? '',
    authType: connector.authType ?? 'none',
    host: connector.databaseConfig?.host ?? '',
    port: connector.databaseConfig?.port ?? 5432,
    database: connector.databaseConfig?.database ?? '',
    username: connector.databaseConfig?.username ?? '',
    ssl: connector.databaseConfig?.ssl ?? false,
  });

  const handleSave = async () => {
    const saved = await onSave({
      name: form.name,
      type: form.type,
      endpoint: form.endpoint || null,
      description: form.description,
      authType: form.authType,
      databaseConfig: { host: form.host, port: form.port, database: form.database, username: form.username, ssl: form.ssl },
    });
    onNotify(saved ? '配置已保存' : '配置保存失败');
  };

  const handleTest = async () => {
    const result = await onTest();
    onNotify(result ? '连接测试完成' : '连接测试失败');
  };

  return (
    <div className="studio-form-workbench">
      <h3>连接配置</h3>
      <label>名称
        <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <div className="form-row">
        <label>类型
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            <option value="mysql">MySQL</option>
            <option value="postgresql">PostgreSQL</option>
            <option value="mssql">SQL Server</option>
            <option value="oracle">Oracle</option>
            <option value="api">REST API</option>
            <option value="grpc">gRPC</option>
          </select>
        </label>
        <label>认证方式
          <select value={form.authType} onChange={(e) => setForm({ ...form, authType: e.target.value })}>
            <option value="none">无认证</option>
            <option value="basic">Basic Auth</option>
            <option value="token">Token</option>
            <option value="certificate">证书认证</option>
          </select>
        </label>
      </div>
      <label>端点
        <input value={form.endpoint} onChange={(e) => setForm({ ...form, endpoint: e.target.value })} placeholder="https://host:port" />
      </label>
      <label>描述
        <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </label>

      <h4>数据库配置</h4>
      <div className="form-row">
        <label>主机
          <input value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} />
        </label>
        <label>端口
          <input type="number" value={form.port} onChange={(e) => setForm({ ...form, port: Number(e.target.value) })} />
        </label>
        <label>数据库名
          <input value={form.database} onChange={(e) => setForm({ ...form, database: e.target.value })} />
        </label>
      </div>
      <div className="form-row">
        <label>用户名
          <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
        </label>
        <label className="check-inline">
          <input type="checkbox" checked={form.ssl} onChange={(e) => setForm({ ...form, ssl: e.target.checked })} />
          SSL
        </label>
      </div>

      <div className="form-actions">
        <button className="button button--primary" disabled={busy} onClick={handleSave}>
          <Save size={13} />保存配置
        </button>
        <button className="button button--secondary" disabled={busy} onClick={handleTest}>
          <Play size={13} />测试连接
        </button>
      </div>

      {testResult && (
        <div className={`test-result ${testResult.status === 'ok' ? 'success' : 'error'}`}>
          {testResult.status === 'ok' ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          <span>状态: {testResult.status} · 延迟: {testResult.latencyMs}ms</span>
        </div>
      )}
    </div>
  );
}

function MetadataTab({ snapshots, syncResult, diffResult, onSync, onDiff, busy, onNotify }: {
  snapshots: { id: string; snapshotVersion: number; tableCount: number; columnCount: number; capturedAt: string }[];
  syncResult: { status: string; tableCount?: number; columnCount?: number; message?: string } | null;
  diffResult: { changes: { type: string; table: string; column?: string }[]; summary: { added: number; removed: number; modified: number } } | null;
  onSync: () => Promise<unknown>;
  onDiff: (from: string, to: string) => Promise<unknown>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [diffFrom, setDiffFrom] = useState('');
  const [diffTo, setDiffTo] = useState('');

  const handleSync = async () => {
    await onSync();
    onNotify('元数据同步完成');
  };

  const handleDiff = () => {
    if (diffFrom && diffTo) onDiff(diffFrom, diffTo);
  };

  return (
    <div className="metadata-tab">
      <div className="tab-toolbar">
        <h3>元数据同步</h3>
        <button className="button button--primary button--small" disabled={busy} onClick={handleSync}>
          <RefreshCw size={12} />立即同步
        </button>
      </div>

      {syncResult && (
        <div className="sync-result-banner">
          <span>同步状态: {syncResult.status}</span>
          {syncResult.tableCount !== undefined && <span>表: {syncResult.tableCount}</span>}
          {syncResult.columnCount !== undefined && <span>列: {syncResult.columnCount}</span>}
          {syncResult.message && <span>{syncResult.message}</span>}
        </div>
      )}

      <div className="diff-controls">
        <h4>快照对比</h4>
        <select value={diffFrom} onChange={(e) => setDiffFrom(e.target.value)} aria-label="起始快照">
          <option value="">选择起始快照</option>
          {snapshots.map((s) => (
            <option key={s.id} value={s.id}>v{s.snapshotVersion} ({s.capturedAt})</option>
          ))}
        </select>
        <select value={diffTo} onChange={(e) => setDiffTo(e.target.value)} aria-label="目标快照">
          <option value="">选择目标快照</option>
          {snapshots.map((s) => (
            <option key={s.id} value={s.id}>v{s.snapshotVersion} ({s.capturedAt})</option>
          ))}
        </select>
        <button className="button button--secondary button--small" disabled={busy || !diffFrom || !diffTo} onClick={handleDiff}>
          <ArrowLeftRight size={12} />对比
        </button>
      </div>

      {diffResult && (
        <div className="diff-result-panel">
          <div className="diff-summary">
            <span className="diff-added">+{diffResult.summary.added}</span>
            <span className="diff-removed">-{diffResult.summary.removed}</span>
            <span className="diff-modified">~{diffResult.summary.modified}</span>
          </div>
          {diffResult.changes.map((change, i) => (
            <div key={i} className={`diff-item diff-${change.type}`}>
              <span className="diff-type">{change.type}</span>
              <span>{change.table}{change.column ? `.${change.column}` : ''}</span>
            </div>
          ))}
        </div>
      )}

      <div className="snapshot-list">
        <h4>历史快照</h4>
        {snapshots.length === 0 ? (
          <p className="empty-hint">暂无快照记录</p>
        ) : snapshots.map((s) => (
          <div key={s.id} className="snapshot-card">
            <strong>v{s.snapshotVersion}</strong>
            <span>表: {s.tableCount} · 列: {s.columnCount}</span>
            <span>{new Date(s.capturedAt).toLocaleString()}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function HealthTab({ healthHistory, onRunCheck, busy, onNotify }: {
  healthHistory: { id: string; status: string; latencyMs: number; error: string | null; checkedAt: string }[];
  onRunCheck: () => Promise<unknown>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const handleCheck = async () => {
    await onRunCheck();
    onNotify('健康检查完成');
  };

  const latest = healthHistory[0];

  return (
    <div className="health-tab">
      <div className="tab-toolbar">
        <h3>健康检查</h3>
        <button className="button button--primary button--small" disabled={busy} onClick={handleCheck}>
          <HeartPulse size={12} />运行检查
        </button>
      </div>

      {latest && (
        <div className={`health-status-card ${latest.status === 'healthy' ? 'success' : 'error'}`}>
          {latest.status === 'healthy' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
          <div>
            <strong>{latest.status.toUpperCase()}</strong>
            <span>延迟: {latest.latencyMs}ms</span>
            {latest.error && <span className="health-error">{latest.error}</span>}
            <span>{new Date(latest.checkedAt).toLocaleString()}</span>
          </div>
        </div>
      )}

      <div className="health-history">
        <h4>检查历史</h4>
        {healthHistory.length === 0 ? (
          <p className="empty-hint">暂无检查记录</p>
        ) : healthHistory.slice(0, 20).map((h) => (
          <div key={h.id} className={`history-item ${h.status}`}>
            {h.status === 'healthy' ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
            <span>{h.status}</span>
            <span>{h.latencyMs}ms</span>
            <span>{new Date(h.checkedAt).toLocaleString()}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProposalsTab({ proposals, onApprove, onReject, busy }: {
  proposals: { id: string; title: string; description: string; status: string; diffItems: { type: string; table: string; column?: string }[]; createdAt: string }[];
  onApprove: (id: string, reason?: string) => void;
  onReject: (id: string, reason?: string) => void;
  busy: boolean;
}) {
  const [reason, setReason] = useState('');

  return (
    <div className="proposals-tab">
      <h3>变更提案</h3>
      {proposals.length === 0 ? (
        <p className="empty-hint">暂无变更提案</p>
      ) : proposals.map((p) => (
        <div key={p.id} className={`proposal-card proposal-${p.status}`}>
          <div className="proposal-header">
            <strong>{p.title}</strong>
            <span className={`badge badge--${p.status}`}>{p.status}</span>
          </div>
          <p>{p.description}</p>
          {p.diffItems.length > 0 && (
            <div className="proposal-diff">
              {p.diffItems.map((d, i) => (
                <div key={i} className={`diff-item diff-${d.type}`}>
                  <span>{d.type}: {d.table}{d.column ? `.${d.column}` : ''}</span>
                </div>
              ))}
            </div>
          )}
          <span className="proposal-date">{new Date(p.createdAt).toLocaleString()}</span>
          {p.status === 'pending' && (
            <div className="proposal-actions">
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="审批意见（可选）" aria-label="审批意见" />
              <button className="button button--primary button--small" disabled={busy} onClick={() => { onApprove(p.id, reason || undefined); setReason(''); }}>
                <ThumbsUp size={12} />通过
              </button>
              <button className="button button--danger button--small" disabled={busy} onClick={() => { onReject(p.id, reason || undefined); setReason(''); }}>
                <ThumbsDown size={12} />拒绝
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export default ConnectorStudio;
