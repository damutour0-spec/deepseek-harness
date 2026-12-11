import CrudPage from '../components/CrudPage';
import { post } from '../api';

export default function Connectors() {
  return (
    <CrudPage
      title="连接器"
      listUrl="/connectors"
      columns={[
        { key: 'name', label: 'name', render: (r) => <span className="mono">{r.name}</span> },
        { key: 'type', label: '类型' },
        { key: 'endpoint', label: 'endpoint', render: (r) => r.endpoint || '—' },
        { key: 'status', label: '状态', render: (r) => <span className={`badge-sm ${r.status === 'up' ? 'ok' : 'dim'}`}>{r.status}</span> },
      ]}
      fields={[
        { key: 'name', label: 'name', required: true },
        { key: 'type', label: 'type（mcp/native）', placeholder: 'mcp' },
        { key: 'endpoint', label: 'endpoint（stdio 命令或 http url）' },
      ]}
      createEndpoint="/connectors"
      buildBody={(v) => ({ name: v.name, type: v.type || 'mcp', endpoint: v.endpoint || undefined })}
      actions={[{ label: '心跳', run: (r) => post(`/connectors/${r.name}/heartbeat`, {}) }]}
    />
  );
}
