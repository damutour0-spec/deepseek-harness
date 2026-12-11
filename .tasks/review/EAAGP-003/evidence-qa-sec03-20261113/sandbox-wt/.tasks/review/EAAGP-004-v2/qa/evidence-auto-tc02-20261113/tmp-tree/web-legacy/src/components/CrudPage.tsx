import { useEffect, useState, type ReactNode } from 'react';
import { useAsync } from '../hooks';
import { get, post } from '../api';
import { useAuth } from '../AuthContext';
import { toast } from '../toast';

export interface Column {
  key: string;
  label: string;
  render?: (row: any) => ReactNode;
}
export interface Field {
  key: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  type?: 'text' | 'select' | 'textarea';
  options?: string[];
}
export interface RowAction {
  label: string;
  run: (row: any) => Promise<unknown>;
}

interface CrudPageProps {
  title: string;
  listUrl: string;
  columns: Column[];
  fields?: Field[];
  createEndpoint?: string;
  buildBody?: (values: Record<string, string>) => unknown;
  listPath?: (data: any) => any[];
  actions?: RowAction[];
  extra?: ReactNode;
  pageSize?: number;
  autoRefresh?: number;
}

export default function CrudPage({
  title,
  listUrl,
  columns,
  fields = [],
  createEndpoint,
  buildBody,
  listPath,
  actions = [],
  extra,
  pageSize = 10,
  autoRefresh,
}: CrudPageProps) {
  const { isAdmin } = useAuth();
  const { data, loading, error, reload } = useAsync<any>(() => get(listUrl));
  const rows = listPath ? listPath(data) : Array.isArray(data) ? data : [];
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(reload, autoRefresh);
    return () => clearInterval(t);
  }, [autoRefresh, reload]);

  const filtered = rows.filter((r: any) => {
    if (!search) return true;
    const s = search.toLowerCase();
    return columns.some((c) => String(r[c.key] ?? '').toLowerCase().includes(s));
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const cur = Math.min(page, totalPages);
  const paged = filtered.slice((cur - 1) * pageSize, cur * pageSize);

  async function onCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget; // 保存引用：await 后 e.currentTarget 为 null（BUG-02）
    const fd = new FormData(form);
    const values: Record<string, string> = {};
    fields.forEach((f) => (values[f.key] = String(fd.get(f.key) ?? '')));
    const body = buildBody ? buildBody(values) : values;
    setCreating(true);
    try {
      await post(createEndpoint!, body);
      reload();
      form.reset();
      toast('创建成功');
    } catch (err: any) {
      toast('创建失败：' + err.message, 'error');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      {extra}
      {isAdmin && fields.length > 0 && createEndpoint && (
        <div className="panel">
          <h2>创建{title}</h2>
          <form onSubmit={onCreate}>
            {fields.map((f) =>
              f.type === 'select' ? (
                <select key={f.key} name={f.key} required={f.required}>
                  {f.options?.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea key={f.key} name={f.key} placeholder={f.placeholder ?? f.label} required={f.required} rows={3} style={{ flexBasis: '100%' }} />
              ) : (
                <input key={f.key} name={f.key} type="text" placeholder={f.placeholder ?? f.label} required={f.required} />
              ),
            )}
            <button className="action" type="submit" disabled={creating}>
              {creating ? '提交中…' : '创建'}
            </button>
          </form>
        </div>
      )}

      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>{title}列表（{filtered.length}）</h2>
          <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="搜索…" style={{ minWidth: 200 }} />
        </div>
        {loading ? (
          <p className="hint">加载中…</p>
        ) : error ? (
          <p className="hint">加载失败：{error}</p>
        ) : paged.length ? (
          <table>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
                {isAdmin && actions.length ? <th>操作</th> : null}
              </tr>
            </thead>
            <tbody>
              {paged.map((r, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key}>{c.render ? c.render(r) : (r[c.key] ?? '')}</td>
                  ))}
                  {isAdmin && actions.length ? (
                    <td>
                      {actions.map((a) => (
                        <button
                          key={a.label}
                          className="action ghost"
                          style={{ marginRight: 6 }}
                          onClick={() =>
                            a
                              .run(r)
                              .then(() => { reload(); toast(`${a.label}成功`); })
                              .catch((e) => toast(`${a.label}失败：` + e.message, 'error'))
                          }
                        >
                          {a.label}
                        </button>
                      ))}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="hint">{search ? '无匹配结果' : '暂无数据'}</p>
        )}

        {totalPages > 1 && (
          <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
            <button className="action ghost" disabled={cur <= 1} onClick={() => setPage(cur - 1)}>上一页</button>
            <span className="hint">{cur} / {totalPages}</span>
            <button className="action ghost" disabled={cur >= totalPages} onClick={() => setPage(cur + 1)}>下一页</button>
          </div>
        )}
      </div>
    </div>
  );
}
