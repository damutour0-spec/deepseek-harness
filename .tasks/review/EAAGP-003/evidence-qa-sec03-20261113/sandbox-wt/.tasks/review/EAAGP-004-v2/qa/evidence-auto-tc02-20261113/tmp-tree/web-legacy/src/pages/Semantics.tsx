import CrudPage from '../components/CrudPage';

export default function Semantics() {
  return (
    <CrudPage
      title="语义指标"
      listUrl="/semantics"
      columns={[
        { key: 'id', label: 'id', render: (r) => <span className="mono">{r.id}</span> },
        { key: 'kind', label: '类型' },
        { key: 'name', label: '名称' },
        { key: 'version', label: '版本' },
      ]}
      fields={[
        { key: 'id', label: 'id（metric.production.oee）', required: true },
        { key: 'name', label: '名称', required: true },
        { key: 'version', label: '版本', placeholder: '1.0.0' },
        { key: 'owner', label: 'owner' },
      ]}
      createEndpoint="/semantics/metrics"
    />
  );
}
