import CrudPage from '../components/CrudPage';

export default function Skills() {
  return (
    <CrudPage
      title="技能"
      listUrl="/skills"
      listPath={(d) => d?.skills ?? []}
      columns={[
        { key: 'name', label: '名称', render: (r) => <span className="mono">{r.name}</span> },
        { key: 'description', label: '描述' },
        { key: 'whenToUse', label: 'whenToUse', render: (r) => r.whenToUse || '—' },
      ]}
      fields={[
        { key: 'name', label: 'name（sop-inspection）', required: true },
        { key: 'description', label: '描述（非空）', required: true },
        { key: 'whenToUse', label: 'whenToUse（可选）' },
        { key: 'content', label: '正文（markdown）', required: true, type: 'textarea' },
      ]}
      createEndpoint="/skills"
      buildBody={(v) => ({ name: v.name, description: v.description, whenToUse: v.whenToUse || undefined, content: v.content })}
    />
  );
}
