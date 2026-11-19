import CrudPage from '../components/CrudPage';

export default function Audit() {
  return (
    <CrudPage
      title="审计（运行台账）"
      listUrl="/audit/events?limit=200"
      listPath={(d) => d?.events ?? []}
      columns={[
        { key: 'when_ts', label: '时间', render: (r) => new Date(r.when_ts).toLocaleString() },
        { key: 'who', label: '谁' },
        { key: 'post', label: '岗位' },
        { key: 'tools', label: '工具', render: (r) => <span className="mono">{JSON.stringify(r.tools)}</span> },
      ]}
      extra={
        <div className="panel">
          <h2>授权决策日志（SOC）</h2>
          <p className="hint">
            增量导出：<a href="/audit/authz?limit=200" target="_blank" rel="noreferrer">授权日志 JSON</a> ·{' '}
            <a href="/audit/events?limit=200" target="_blank" rel="noreferrer">运行事件 JSON</a>
          </p>
        </div>
      }
    />
  );
}
