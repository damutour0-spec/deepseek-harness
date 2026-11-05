import { useState } from 'react';
import { get, post } from '../api';
import { toast } from '../toast';

export default function Authz() {
  const [check, setCheck] = useState<unknown>(null);

  async function assignRole(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      await post('/roles/assign', { userId: String(fd.get('userId')), role: String(fd.get('role')) });
      toast('已分配');
      form.reset();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  async function addPolicy(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      await post('/policy', {
        subject: String(fd.get('subject')),
        resource: String(fd.get('resource')),
        action: String(fd.get('action')),
      });
      toast('已添加');
      form.reset();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  async function doCheck(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const q = new URLSearchParams({
      user: String(fd.get('user')),
      resource: String(fd.get('resource')),
      action: String(fd.get('action')),
    });
    const scope = fd.get('scope');
    if (scope) q.set('scope', String(scope));
    try {
      setCheck(await get(`/authz/check?${q}`));
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  return (
    <div>
      <div className="panel">
        <h2>用户 → 角色</h2>
        <form onSubmit={assignRole}>
          <input name="userId" placeholder="userId" required />
          <input name="role" placeholder="role（pmc）" required />
          <button className="action" type="submit">分配</button>
        </form>
      </div>
      <div className="panel">
        <h2>策略（角色 → 资源:动作）</h2>
        <form onSubmit={addPolicy}>
          <input name="subject" placeholder="角色 pmc" required />
          <input name="resource" placeholder="资源 tool.mes.*" required />
          <input name="action" placeholder="动作 read" required />
          <button className="action" type="submit">添加</button>
        </form>
      </div>
      <div className="panel">
        <h2>授权检查</h2>
        <form onSubmit={doCheck}>
          <input name="user" placeholder="user" required />
          <input name="resource" placeholder="resource" required />
          <input name="action" placeholder="action" required />
          <input name="scope" placeholder="scope（可选）" />
          <button className="action" type="submit">检查</button>
        </form>
        {check !== null && <pre>{JSON.stringify(check, null, 2)}</pre>}
      </div>
    </div>
  );
}
