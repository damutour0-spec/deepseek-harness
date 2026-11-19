import CrudPage from '../components/CrudPage';

export default function Users() {
  return (
    <CrudPage
      title="用户"
      listUrl="/users"
      columns={[
        { key: 'id', label: 'id', render: (r) => <span className="mono">{r.id}</span> },
        { key: 'name', label: '名称' },
        { key: 'dept', label: '部门', render: (r) => r.dept || '—' },
        { key: 'status', label: '状态', render: (r) => <span className={`badge-sm ${r.status === 'active' ? 'ok' : 'bad'}`}>{r.status}</span> },
      ]}
    />
  );
}
