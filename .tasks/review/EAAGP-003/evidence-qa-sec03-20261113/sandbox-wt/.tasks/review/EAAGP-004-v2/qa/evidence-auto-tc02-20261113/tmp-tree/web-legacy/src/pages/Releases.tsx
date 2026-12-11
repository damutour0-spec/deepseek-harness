import CrudPage from '../components/CrudPage';
import { get, post } from '../api';
import { toast } from '../toast';
import { useAsync } from '../hooks';

// 构建产物 + 发布审批（v3.1）：BuildArtifact 列表 + 构建（下拉选岗位包）+ 发布（下拉选产物）+ 审批

function CreateArtifact() {
  const { data, reload } = useAsync<any>(() => get('/api/v1/role-packages'));
  const packages = data?.items ?? [];

  async function build(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      const r = await post<{ id: string; content_digest?: string }>('/api/v1/build-artifacts', { rolePackageId: String(fd.get('rolePackageId')) });
      toast('构建产物 ' + r.id);
      form.reset();
      reload();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  return (
    <div className="panel">
      <h2>构建产物（PackageCompiler）</h2>
      <form onSubmit={build}>
        <select name="rolePackageId" required style={{ minWidth: 260 }}>
          <option value="">选择岗位包…</option>
          {packages.map((p: any) => (
            <option key={p.id} value={p.id}>{p.id}</option>
          ))}
        </select>
        <button className="action" type="submit">构建</button>
      </form>
    </div>
  );
}

function CreateRelease() {
  const { data } = useAsync<any>(() => get('/api/v1/build-artifacts'));
  const arts = data?.items ?? [];

  async function createRelease(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      await post('/api/v1/package-releases', { artifactId: String(fd.get('artifactId')) });
      toast('发布已创建（待审批）');
      form.reset();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  return (
    <div className="panel">
      <h2>创建发布</h2>
      <form onSubmit={createRelease}>
        <select name="artifactId" required style={{ minWidth: 260 }}>
          <option value="">选择构建产物…</option>
          {arts.map((a: any) => (
            <option key={a.id} value={a.id}>{a.id}</option>
          ))}
        </select>
        <button className="action" type="submit">创建发布</button>
      </form>
    </div>
  );
}

function ReleaseApprovals() {
  const { data, reload } = useAsync<any>(() => get('/api/v1/package-releases'));
  const releases = data?.items ?? [];

  async function approve(id: string) {
    try {
      const r = await post<{ signature?: string }>(`/api/v1/package-releases/${id}/approve`, { approvedBy: 'admin' });
      toast('已审批，签名 ' + (r.signature ?? ''));
      reload();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  return (
    <div className="panel">
      <h2>发布审批（绑定 contentDigest + HMAC 签名）</h2>
      {releases.length ? (
        <table>
          <thead><tr><th>发布 id</th><th>产物</th><th>状态</th><th>digest</th><th>操作</th></tr></thead>
          <tbody>
            {releases.map((r: any) => (
              <tr key={r.id}>
                <td className="mono">{r.id}</td>
                <td className="mono">{r.artifact_id}</td>
                <td><span className={`badge-sm ${r.status === 'approved' ? 'ok' : 'dim'}`}>{r.status}</span></td>
                <td className="mono">{(r.content_digest || '').slice(0, 20)}</td>
                <td>{r.status === 'draft' ? <button className="action" onClick={() => approve(r.id)}>审批</button> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="hint">暂无发布</p>}
    </div>
  );
}

export default function Releases() {
  return (
    <div>
      <CrudPage
        title="构建产物列表"
        listUrl="/api/v1/build-artifacts"
        listPath={(d) => d?.items ?? []}
        columns={[
          { key: 'id', label: 'id', render: (r) => <span className="mono">{r.id}</span> },
          { key: 'role_package_id', label: '岗位包', render: (r) => <span className="mono">{r.role_package_id}</span> },
          { key: 'runtime_version', label: 'Runtime' },
          { key: 'content_digest', label: 'digest', render: (r) => <span className="mono">{r.content_digest}</span> },
        ]}
        extra={
          <div>
            <CreateArtifact />
            <CreateRelease />
          </div>
        }
      />
      <ReleaseApprovals />
    </div>
  );
}
