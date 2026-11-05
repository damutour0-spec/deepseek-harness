import CrudPage from '../components/CrudPage';
import { get, post } from '../api';
import { toast } from '../toast';
import { useAsync } from '../hooks';

// 五层资产模型（v3.1）页面：Asset 定义列表 + 版本创建 + 版本发布（下拉选资产，避免手填 id 出错）
const KINDS = ['tool', 'skill', 'knowledge', 'context', 'dataProduct', 'preset'];

function VersionManager() {
  const { data, reload } = useAsync<any>(() => get('/api/v1/assets'));
  const assets = data?.items ?? [];

  async function createVersion(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      await post(`/api/v1/assets/${fd.get('assetId')}/versions`, { version: String(fd.get('version')) });
      toast('版本已创建');
      form.reset();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  async function publishVersion(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      await post(`/api/v1/assets/${fd.get('assetId')}/versions/${fd.get('version')}/publish`, {});
      toast('已发布');
      form.reset();
      reload();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  const selector = (
    <select name="assetId" required style={{ minWidth: 260 }}>
      <option value="">选择资产…</option>
      {assets.map((a: any) => (
        <option key={a.id} value={a.id}>{a.id}</option>
      ))}
    </select>
  );

  return (
    <div>
      <div className="panel">
        <h2>创建资产版本（不可变内容）</h2>
        <form onSubmit={createVersion}>
          {selector}
          <input name="version" placeholder="version（1.0.0）" required />
          <button className="action" type="submit">创建版本</button>
        </form>
      </div>
      <div className="panel">
        <h2>发布版本（评估通过 → active）</h2>
        <form onSubmit={publishVersion}>
          {selector}
          <input name="version" placeholder="version（已创建的版本号）" required />
          <button className="action" type="submit">发布</button>
        </form>
      </div>
    </div>
  );
}

export default function AssetsV1() {
  return (
    <CrudPage
      title="资产（五层模型）"
      listUrl="/api/v1/assets"
      listPath={(d) => d?.items ?? []}
      columns={[
        { key: 'id', label: 'id', render: (r) => <span className="mono">{r.id}</span> },
        { key: 'kind', label: '类型' },
        { key: 'name', label: '名称' },
        { key: 'current_version', label: '当前版本', render: (r) => r.current_version || '—' },
        { key: 'status', label: '状态', render: (r) => <span className={`badge-sm ${r.status === 'active' ? 'ok' : 'dim'}`}>{r.status}</span> },
      ]}
      fields={[
        { key: 'id', label: 'id（tool.qms.read_record）', required: true },
        { key: 'kind', label: '类型', type: 'select', options: KINDS, required: true },
        { key: 'name', label: '名称', required: true },
        { key: 'tenantId', label: 'tenantId', placeholder: 'default' },
      ]}
      createEndpoint="/api/v1/assets"
      buildBody={(v) => ({ id: v.id, kind: v.kind, name: v.name, tenantId: v.tenantId || 'default' })}
      extra={<VersionManager />}
    />
  );
}
