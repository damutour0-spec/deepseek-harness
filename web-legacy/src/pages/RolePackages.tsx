import CrudPage from '../components/CrudPage';
import { get, post } from '../api';
import { toast } from '../toast';
import { useAsync } from '../hooks';

// 岗位四对象（v3.1）：RoleDefinition 列表 + 组装 RolePackage（下拉选岗位）
function CreatePackage() {
  const { data } = useAsync<any>(() => get('/api/v1/roles'));
  const roles = data?.items ?? [];

  async function createPackage(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      await post(`/api/v1/roles/${fd.get('roleId')}/packages`, { versionLabel: String(fd.get('versionLabel')) });
      toast('岗位包已组装');
      form.reset();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  return (
    <div className="panel">
      <h2>组装岗位包（固定资产版本 + 策略 + 评测集）</h2>
      <form onSubmit={createPackage}>
        <select name="roleId" required style={{ minWidth: 260 }}>
          <option value="">选择岗位…</option>
          {roles.map((r: any) => (
            <option key={r.id} value={r.id}>{r.id}</option>
          ))}
        </select>
        <input name="versionLabel" placeholder="versionLabel（1.0.0）" required />
        <button className="action" type="submit">组装</button>
      </form>
    </div>
  );
}

export default function RolePackages() {
  return (
    <CrudPage
      title="岗位（四对象）"
      listUrl="/api/v1/roles"
      listPath={(d) => d?.items ?? []}
      columns={[
        { key: 'id', label: 'id', render: (r) => <span className="mono">{r.id}</span> },
        { key: 'name', label: '名称' },
        { key: 'status', label: '状态', render: (r) => <span className="badge-sm dim">{r.status}</span> },
      ]}
      fields={[
        { key: 'id', label: 'id（role.quality-anomaly）', required: true },
        { key: 'name', label: '名称', required: true },
      ]}
      createEndpoint="/api/v1/roles"
      extra={<CreatePackage />}
    />
  );
}
