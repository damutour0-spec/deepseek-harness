import { useState } from 'react';
import CrudPage from '../components/CrudPage';
import { post } from '../api';
import { toast } from '../toast';

export default function Gateway() {
  const [maskResult, setMaskResult] = useState<unknown>(null);
  const [checkResult, setCheckResult] = useState<unknown>(null);

  async function doMask(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    try {
      const payload = JSON.parse(String(fd.get('payload') || '{}'));
      setMaskResult(await post('/gateway/mask', { resource: String(fd.get('resource')), payload }));
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  async function doCheck(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    try {
      setCheckResult(await post('/gateway/check', { resource: String(fd.get('resource')) }));
    } catch (err: any) {
      toast(err.message, 'error');
    }
  }

  return (
    <CrudPage
      title="数据网关规则"
      listUrl="/gateway/rules"
      columns={[
        { key: 'resource', label: '资源', render: (r) => <span className="mono">{r.resource}</span> },
        { key: 'mask_fields', label: '脱敏字段', render: (r) => <span className="mono">{(r.mask_fields || []).join(', ') || '—'}</span> },
        { key: 'rate_limit', label: '限流/分' },
      ]}
      fields={[
        { key: 'resource', label: 'resource（mcp__erp__get_order）', required: true },
        { key: 'maskFields', label: '脱敏字段（逗号分隔，如 customer.phone）' },
        { key: 'rateLimit', label: '限流/分', placeholder: '60' },
      ]}
      createEndpoint="/gateway/rules"
      buildBody={(v) => ({
        resource: v.resource,
        maskFields: v.maskFields.split(',').map((s) => s.trim()).filter(Boolean),
        rateLimit: Number(v.rateLimit || 60),
      })}
      extra={
        <div>
          <div className="panel">
            <h2>脱敏测试</h2>
            <form onSubmit={doMask}>
              <input name="resource" placeholder="resource" required />
              <textarea name="payload" placeholder='payload JSON（{"customer":{"phone":"138..."}}）' rows={2} required style={{ flexBasis: '100%' }} />
              <button className="action" type="submit">脱敏</button>
            </form>
            {maskResult !== null && <pre>{JSON.stringify(maskResult, null, 2)}</pre>}
          </div>
          <div className="panel">
            <h2>限流检查</h2>
            <form onSubmit={doCheck}>
              <input name="resource" placeholder="resource" required />
              <button className="action" type="submit">检查</button>
            </form>
            {checkResult !== null && <pre>{JSON.stringify(checkResult, null, 2)}</pre>}
          </div>
        </div>
      }
    />
  );
}
