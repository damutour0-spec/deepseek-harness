import CrudPage from '../components/CrudPage';
import { post } from '../api';

export default function Tasks() {
  return (
    <CrudPage
      title="任务"
      listUrl="/tasks"
      columns={[
        { key: 'id', label: 'id', render: (r) => <span className="mono">{r.id}</span> },
        { key: 'post', label: '岗位' },
        { key: 'status', label: '状态', render: (r) => <span className="badge-sm dim">{r.status}</span> },
        { key: 'checkpoint_ref', label: 'checkpoint', render: (r) => r.checkpoint_ref || '—' },
      ]}
      fields={[
        { key: 'instanceId', label: 'instanceId', required: true },
        { key: 'post', label: 'post', required: true },
      ]}
      createEndpoint="/tasks"
      actions={[
        { label: '暂停', run: (r) => post(`/tasks/${r.id}/pause`, {}) },
        { label: '恢复', run: (r) => post(`/tasks/${r.id}/resume`, {}) },
        { label: '归档', run: (r) => post(`/tasks/${r.id}/archive`, {}) },
      ]}
    />
  );
}
