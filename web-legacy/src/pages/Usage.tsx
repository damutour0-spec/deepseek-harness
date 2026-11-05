import { useEffect, useState } from 'react';
import { get, post } from '../api';
import { toast } from '../toast';
import { useAuth } from '../AuthContext';

export default function Usage() {
  const { isAdmin } = useAuth();
  const [summary, setSummary] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [err, setErr] = useState('');

  async function load() {
    try {
      setSummary(await get('/usage/summary'));
      setLogs(await get('/usage'));
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    }
  }
  useEffect(() => { load(); }, []);

  async function record(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      await post('/usage', {
        who: String(fd.get('who')),
        model: String(fd.get('model') || ''),
        post: String(fd.get('post') || '') || undefined,
        inputTokens: Number(fd.get('inputTokens') || 0),
        outputTokens: Number(fd.get('outputTokens') || 0),
        cost: Number(fd.get('cost') || 0),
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
          <h2>记录用量</h2>
          <form onSubmit={record}>
          <input name="who" placeholder="who" required />
          <input name="model" placeholder="model（deepseek-chat）" />
          <input name="post" placeholder="post（可选）" />
          <input name="inputTokens" placeholder="输入 token" type="number" />
          <input name="outputTokens" placeholder="输出 token" type="number" />
          <input name="cost" placeholder="成本" type="number" step="0.0001" />
          <button className="action" type="submit">记录</button>
          </form>
        </div>
      )}

      <div className="panel">
        <h2>按模型汇总（用量/成本）</h2>
        {err ? (
          <p className="hint">加载失败：{err} <button className="action ghost" onClick={load}>重试</button></p>
        ) : summary.length ? (
          <table>
            <thead><tr><th>模型</th><th>调用数</th><th>输入 token</th><th>输出 token</th><th>成本</th></tr></thead>
            <tbody>
              {summary.map((r) => (
                <tr key={r.model}>
                  <td className="mono">{r.model}</td><td>{r.calls}</td>
                  <td>{r.input_tokens}</td><td>{r.output_tokens}</td><td>{r.cost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="hint">暂无用量</p>}
      </div>

      <div className="panel">
        <h2>明细（最近 200 条）</h2>
        {logs.length ? (
          <table>
            <thead><tr><th>时间</th><th>谁</th><th>岗位</th><th>模型</th><th>输入</th><th>输出</th><th>成本</th></tr></thead>
            <tbody>
              {logs.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.when_ts).toLocaleString()}</td><td>{r.who}</td><td>{r.post || '—'}</td>
                  <td className="mono">{r.model || '—'}</td><td>{r.input_tokens}</td><td>{r.output_tokens}</td><td>{r.cost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="hint">暂无明细</p>}
      </div>
    </div>
  );
}
