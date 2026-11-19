import CrudPage from '../components/CrudPage';

const split = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

export default function Presets() {
  return (
    <CrudPage
      title="岗位档案"
      listUrl="/presets"
      columns={[
        { key: 'id', label: 'id', render: (r) => <span className="mono">{r.id}</span> },
        { key: 'post', label: '岗位' },
        { key: 'version', label: '版本' },
        { key: 'status', label: '状态' },
      ]}
      fields={[
        { key: 'id', label: 'id（preset.quality-inspection）', required: true },
        { key: 'post', label: '岗位名（质检员）', required: true },
        { key: 'kpi', label: 'KPI（逗号分隔）' },
        { key: 'tools', label: 'tools（逗号分隔）' },
      ]}
      createEndpoint="/presets"
      buildBody={(v) => ({ id: v.id, post: v.post, kpi: split(v.kpi), tools: split(v.tools) })}
    />
  );
}
