import { useState } from 'react';
import CrudPage from '../components/CrudPage';
import { get } from '../api';
import { toast } from '../toast';

export default function Eval() {
  const [gate, setGate] = useState<unknown>(null);
  const [gateForm, setGateForm] = useState({ assetId: '', version: '' });

  async function checkGate(e: React.FormEvent) {
    e.preventDefault();
    try {
      setGate(await get(`/eval/gate?assetId=${gateForm.assetId}&version=${gateForm.version}`));
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  return (
    <CrudPage
      title="评测用例"
      listUrl="/eval/cases"
      columns={[
        { key: 'id', label: 'id' },
        { key: 'scenario', label: '场景' },
        { key: 'judge', label: 'judge', render: (r) => <span className="mono">{r.judge}</span> },
      ]}
      fields={[
        { key: 'scenario', label: '场景', required: true },
        { key: 'judge', label: 'judge（rule/llm-judge）', placeholder: 'rule' },
        { key: 'goldenInput', label: 'goldenInput（JSON）', required: true, type: 'textarea' },
      ]}
      createEndpoint="/eval/cases"
      buildBody={(v) => ({
        scenario: v.scenario,
        judge: v.judge || 'rule',
        goldenInput: (() => { try { return JSON.parse(v.goldenInput || '{}'); } catch { return {}; } })(),
      })}
      extra={
        <div className="panel">
          <h2>门禁检查</h2>
          <form onSubmit={checkGate}>
            <input value={gateForm.assetId} onChange={(e) => setGateForm({ ...gateForm, assetId: e.target.value })} placeholder="assetId" required />
            <input value={gateForm.version} onChange={(e) => setGateForm({ ...gateForm, version: e.target.value })} placeholder="version" required />
            <button className="action" type="submit">检查</button>
          </form>
          {gate !== null && <pre>{JSON.stringify(gate, null, 2)}</pre>}
        </div>
      }
    />
  );
}
