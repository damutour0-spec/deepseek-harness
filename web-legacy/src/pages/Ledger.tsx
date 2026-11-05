import CrudPage from '../components/CrudPage';

export default function Ledger() {
  return (
    <CrudPage
      title="运行台账"
      listUrl="/ledger?limit=200"
      columns={[
        { key: 'when_ts', label: '时间', render: (r) => new Date(r.when_ts).toLocaleString() },
        { key: 'who', label: '谁' },
        { key: 'post', label: '岗位' },
        { key: 'instance_id', label: '实例', render: (r) => <span className="mono">{r.instance_id}</span> },
        { key: 'tools', label: '工具', render: (r) => <span className="mono">{JSON.stringify(r.tools)}</span> },
      ]}
    />
  );
}
