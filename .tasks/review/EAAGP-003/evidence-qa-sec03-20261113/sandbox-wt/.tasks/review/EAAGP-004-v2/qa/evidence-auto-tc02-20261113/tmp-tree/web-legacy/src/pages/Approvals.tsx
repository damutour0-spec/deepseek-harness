import { useEffect, useState } from 'react';
import { get, post } from '../api';
import { useAuth } from '../AuthContext';
import { toast } from '../toast';

export default function Approvals() {
  const { isAdmin } = useAuth();
  const [list, setList] = useState<any[]>([]);
  const [err, setErr] = useState('');

  async function load() {
    try {
      setList(await get('/approvals?status=pending'));
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    }
  }
  useEffect(() => {
    load();
    const t = setInterval(() => load(), 5000);
    return () => clearInterval(t);
  }, []);

  async function decide(id: number, decision: 'approved' | 'rejected') {
    try {
      await post(`/approvals/${id}/decide`, { decision, decidedBy: 'admin' });
      await load();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      await post('/approvals', {
        requester: String(fd.get('requester')),
        tool: String(fd.get('tool')),
        reason: String(fd.get('reason') || '') || undefined,
        notify: String(fd.get('notify') || '') || undefined,
      });
      await load();
      form.reset();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  return (
    <div>
      {isAdmin && (
        <div className="panel">
          <h2>发起审批</h2>
          <form onSubmit={create}>
            <input name="requester" placeholder="发起者（数字员工）" required />
            <input name="tool" placeholder="工具/动作" required />
            <input name="reason" placeholder="原因" />
            <input name="notify" placeholder="通知审批人 userid（可选，配企业微信后推送）" />
            <button className="action" type="submit">发起</button>
          </form>
        </div>
      )}
      <div className="panel">
        <h2>待审批队列</h2>
        {err ? (
          <p className="hint">加载失败：{err} <button className="action ghost" onClick={load}>重试</button></p>
        ) : list.length ? (
          <table>
            <thead><tr><th>id</th><th>发起者</th><th>工具</th><th>原因</th><th>时间</th>{isAdmin && <th>操作</th>}</tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <td>{r.id}</td>
                  <td>{r.requester}</td>
                  <td className="mono">{r.tool}</td>
                  <td>{r.reason || '—'}</td>
                  <td>{new Date(r.created_at).toLocaleString()}</td>
                  {isAdmin && (
                    <td>
                      <button className="action" style={{ marginRight: 6 }} onClick={() => decide(r.id, 'approved')}>批准</button>
                      <button className="action ghost" onClick={() => decide(r.id, 'rejected')}>拒绝</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="hint">无待审批项</p>}
      </div>
    </div>
  );
}
