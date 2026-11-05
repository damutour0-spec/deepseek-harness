import CrudPage from '../components/CrudPage';
import { post } from '../api';

export default function Fleet() {
  return (
    <CrudPage
      title="实例"
      listUrl="/instances"
      columns={[
        { key: 'instance_id', label: '实例', render: (r) => <span className="mono">{r.instance_id}</span> },
        { key: 'tenant', label: '租户' },
        { key: 'post', label: '岗位' },
        { key: 'healthy', label: '存活', render: (r) => <span className={`badge-sm ${r.healthy ? 'ok' : 'bad'}`}>{r.healthy ? 'healthy' : 'down'}</span> },
        { key: 'last_heartbeat', label: '心跳', render: (r) => (r.last_heartbeat ? new Date(r.last_heartbeat).toLocaleString() : '—') },
      ]}
      fields={[
        { key: 'id', label: 'instanceId', required: true },
        { key: 'tenant', label: 'tenant（plantA）', required: true },
        { key: 'post', label: 'post（PMC）', required: true },
      ]}
      createEndpoint="/instances"
      buildBody={(v) => ({ instanceId: v.id, tenant: v.tenant, post: v.post })}
      autoRefresh={5000}
      actions={[
        { label: '心跳', run: (r) => post(`/instances/${r.instance_id}/heartbeat`, {}) },
        { label: '注销', run: (r) => post(`/instances/${r.instance_id}/deregister`, {}) },
      ]}
    />
  );
}
