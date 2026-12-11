import { useEffect, useState } from 'react';
import { get } from '../api';

interface Summary {
  instances?: { total?: number; alive?: number };
  totals?: { total_runs?: number; runners?: number; registered_users?: number };
  runsByPost?: { post: string; runs: number }[];
  recentRuns?: { id: number; when_ts: string; who: string; post: string; instance_id: string }[];
}

export default function Dashboard() {
  const [data, setData] = useState<Summary | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    get<Summary>('/dashboard/summary').then(setData).catch((e) => setErr(e.message));
  }, []);

  if (err) return <p className="hint">加载失败：{err}</p>;
  if (!data) return <p className="hint">加载中…</p>;

  const inst = data.instances ?? {};
  const totals = data.totals ?? {};

  return (
    <div>
      <div className="grid">
        <div className="card"><h3>实例（在线/总）</h3><div className="num">{inst.alive ?? 0} / {inst.total ?? 0}</div></div>
        <div className="card"><h3>运行总数</h3><div className="num">{totals.total_runs ?? 0}</div></div>
        <div className="card"><h3>运行人员</h3><div className="num">{totals.runners ?? 0}</div></div>
        <div className="card"><h3>注册用户</h3><div className="num">{totals.registered_users ?? 0}</div></div>
      </div>

      <div className="panel">
        <h2>按岗位运行数</h2>
        {data.runsByPost?.length ? (
          <div>
            {data.runsByPost.map((r) => {
              const max = Math.max(...data.runsByPost!.map((x) => x.runs), 1);
              return (
                <div key={r.post} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                  <span style={{ width: 130, flexShrink: 0 }}>{r.post}</span>
                  <div style={{ flex: 1, background: '#eef0f3', borderRadius: 4, height: 18 }}>
                    <div style={{ width: `${(r.runs / max) * 100}%`, background: '#1f4e79', height: 18, borderRadius: 4 }} />
                  </div>
                  <span style={{ width: 40, textAlign: 'right', fontWeight: 600 }}>{r.runs}</span>
                </div>
              );
            })}
          </div>
        ) : <p className="hint">暂无</p>}
      </div>

      <div className="panel">
        <h2>最近运行</h2>
        {data.recentRuns?.length ? (
          <table>
            <thead><tr><th>时间</th><th>谁</th><th>岗位</th><th>实例</th></tr></thead>
            <tbody>
              {data.recentRuns.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.when_ts).toLocaleString()}</td>
                  <td>{r.who}</td>
                  <td>{r.post}</td>
                  <td className="mono">{r.instance_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="hint">暂无</p>}
      </div>
    </div>
  );
}
