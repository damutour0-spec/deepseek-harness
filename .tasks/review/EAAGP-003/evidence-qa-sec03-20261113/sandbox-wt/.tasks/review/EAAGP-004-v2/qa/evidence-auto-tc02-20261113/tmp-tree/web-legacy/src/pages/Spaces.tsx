import CrudPage from '../components/CrudPage';

export default function Spaces() {
  return (
    <CrudPage
      title="团队空间"
      listUrl="/spaces"
      columns={[
        { key: 'id', label: 'id', render: (r) => <span className="mono">{r.id}</span> },
        { key: 'name', label: '名称' },
        { key: 'owner', label: 'owner' },
      ]}
      fields={[
        { key: 'name', label: '名称', required: true },
        { key: 'owner', label: 'owner', required: true },
      ]}
      createEndpoint="/spaces"
    />
  );
}
