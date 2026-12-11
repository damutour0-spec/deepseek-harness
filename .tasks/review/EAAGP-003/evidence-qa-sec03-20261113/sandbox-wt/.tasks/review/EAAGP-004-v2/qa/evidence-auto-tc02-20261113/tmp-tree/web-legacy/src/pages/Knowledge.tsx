import CrudPage from '../components/CrudPage';

export default function Knowledge() {
  return (
    <CrudPage
      title="知识库"
      listUrl="/knowledge"
      columns={[
        { key: 'name', label: 'name', render: (r) => <span className="mono">{r.name}</span> },
        { key: 'title', label: '标题' },
        { key: 'category', label: '分类', render: (r) => r.category || '—' },
        { key: 'version', label: '版本' },
      ]}
      fields={[
        { key: 'name', label: 'name（kb.sop-production）', required: true },
        { key: 'title', label: '标题', required: true },
        { key: 'category', label: '分类（SOP/手册/故障案例）' },
        { key: 'content', label: '正文', required: true, type: 'textarea' },
      ]}
      createEndpoint="/knowledge"
    />
  );
}
