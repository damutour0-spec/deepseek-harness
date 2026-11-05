import CrudPage from '../components/CrudPage';
import { post } from '../api';

const KINDS = ['tool', 'skill', 'ontology', 'knowledge', 'dataProduct', 'preset', 'agent'];

export default function Assets() {
  return (
    <CrudPage
      title="资产"
      listUrl="/assets"
      columns={[
        { key: 'id', label: 'id', render: (r) => <span className="mono">{r.id}</span> },
        { key: 'kind', label: '类型' },
        { key: 'name', label: '名称' },
        { key: 'version', label: '版本' },
        { key: 'status', label: '状态', render: (r) => <span className={`badge-sm ${r.status === 'active' ? 'ok' : 'dim'}`}>{r.status}</span> },
      ]}
      fields={[
        { key: 'id', label: 'id（tool.mes.read_workorder）', required: true },
        { key: 'kind', label: '类型', type: 'select', options: KINDS, required: true },
        { key: 'name', label: '名称', required: true },
        { key: 'version', label: '版本', placeholder: '1.0.0' },
        { key: 'owner', label: 'owner' },
      ]}
      createEndpoint="/assets"
      actions={[{ label: '废弃', run: (r) => post(`/assets/${r.id}/deprecate`, {}) }]}
    />
  );
}
