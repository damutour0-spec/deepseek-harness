import { useEffect, useState } from 'react';
import CrudPage from '../components/CrudPage';
import { useAuth } from '../AuthContext';
import { toast } from '../toast';
import {
  checkRuleResource,
  describeError,
  GatewayApiError,
  gatewayRequest,
  loadMyTenants,
  TENANT_RULE_PREFIX,
  type TenantOption,
} from '../gatewayApi';

// TC-GW-FE-01：适配 P1-01（规则写入权限）/ P1-02（租户隔离、tenant: 前缀、新错误体）。
// 前端只做提示与基本校验，权限与租户判定以后端为准。
const TENANT_GATEWAY_ADMIN_ROLES = ['tenant-gateway-admin', 'tenant-admin'];

/** 租户列表加载失败提示：用 gatewayApi.ts 的错误解析，始终带 code 与 requestId（服务端未返回时显示“无”）。 */
function tenantsErrorText(err: unknown): string {
  let text = describeError(err);
  if (!(err instanceof GatewayApiError) || !err.code) text += '；code=无';
  if (!(err instanceof GatewayApiError) || !err.requestId) text += '；requestId=无';
  return text;
}

export default function Gateway() {
  const { isAdmin, roles } = useAuth();
  const isTenantGatewayAdmin = roles.some((r) => TENANT_GATEWAY_ADMIN_ROLES.includes(r));
  const canWriteRules = isAdmin || isTenantGatewayAdmin;

  const [maskResult, setMaskResult] = useState<unknown>(null);
  const [checkResult, setCheckResult] = useState<unknown>(null);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [tenantsError, setTenantsError] = useState('');
  const [checkResource, setCheckResource] = useState('');
  const [checkTenant, setCheckTenant] = useState('');
  const [ruleResource, setRuleResource] = useState('');
  const [creating, setCreating] = useState(false);
  const [listKey, setListKey] = useState(0);

  useEffect(() => {
    loadMyTenants()
      .then(setTenants)
      .catch((err) => setTenantsError(tenantsErrorText(err)));
  }, []);

  const defaultTenant = tenants.find((t) => t.isDefault) ?? null;
  const multiTenant = tenants.length > 1;
  const checkResourceInfo = checkRuleResource(checkResource);
  const checkIsTenantRule = checkResourceInfo.ok && checkResourceInfo.kind === 'tenant';
  const showTenantSelect = multiTenant && !checkIsTenantRule;
  const tenantSelectionRequired = showTenantSelect && !defaultTenant;
  const ruleCheck = ruleResource ? checkRuleResource(ruleResource) : null;
  const exampleTenant = defaultTenant?.tenantId ?? tenants[0]?.tenantId ?? '<租户>';

  async function doMask(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    let payload: unknown;
    try {
      payload = JSON.parse(String(fd.get('payload') || '{}'));
    } catch {
      toast('payload 不是合法 JSON', 'error');
      return;
    }
    try {
      setMaskResult(await gatewayRequest('/gateway/mask', { resource: String(fd.get('resource')), payload }));
    } catch (err) {
      toast(describeError(err), 'error');
    }
  }

  async function doCheck(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!checkResourceInfo.ok) {
      toast(checkResourceInfo.reason, 'error');
      return;
    }
    if (tenantSelectionRequired && !checkTenant) {
      toast('你属于多个租户且没有默认租户，请先选择租户', 'error');
      return;
    }
    const body: { resource: string; tenantId?: string } = { resource: checkResource };
    if (showTenantSelect && checkTenant) body.tenantId = checkTenant;
    try {
      setCheckResult(await gatewayRequest('/gateway/check', body));
    } catch (err) {
      toast(describeError(err), 'error');
    }
  }

  async function doCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget; // await 后 e.currentTarget 为 null（BUG-02）
    const fd = new FormData(form);
    const resource = ruleResource.trim();
    const parsed = checkRuleResource(resource);
    if (!parsed.ok) {
      toast(parsed.reason, 'error');
      return;
    }
    const maskFields = String(fd.get('maskFields') ?? '');
    const rateLimit = String(fd.get('rateLimit') ?? '');
    setCreating(true);
    try {
      await gatewayRequest('/gateway/rules', {
        resource,
        maskFields: maskFields.split(',').map((s) => s.trim()).filter(Boolean),
        rateLimit: Number(rateLimit || 60),
      });
      form.reset();
      setRuleResource('');
      setListKey((k) => k + 1);
      toast('创建成功');
    } catch (err) {
      toast('创建失败：' + describeError(err), 'error');
    } finally {
      setCreating(false);
    }
  }

  return (
    <CrudPage
      key={listKey}
      title="数据网关规则"
      listUrl="/gateway/rules"
      columns={[
        { key: 'resource', label: '资源', render: (r) => <span className="mono">{r.resource}</span> },
        { key: 'mask_fields', label: '脱敏字段', render: (r) => <span className="mono">{(r.mask_fields || []).join(', ') || '—'}</span> },
        { key: 'rate_limit', label: '限流/分' },
      ]}
      extra={
        <div>
          {canWriteRules && (
            <div className="panel">
              <h2>创建数据网关规则</h2>
              <p className="hint">
                租户规则：<span className="mono">{TENANT_RULE_PREFIX}&lt;租户&gt;:&lt;资源&gt;</span>，如{' '}
                <span className="mono">{`${TENANT_RULE_PREFIX}${exampleTenant}:mcp__erp__get_order`}</span>（前缀须小写）。
                不带前缀的是全局规则，仅平台管理员可写{isAdmin ? '' : '；租户网关管理员只能写自己租户的规则'}。以服务端校验为准。
              </p>
              <form onSubmit={doCreate}>
                <input
                  name="resource"
                  placeholder={`resource（${TENANT_RULE_PREFIX}<租户>:<资源>）`}
                  required
                  value={ruleResource}
                  onChange={(e) => setRuleResource(e.target.value)}
                />
                <input name="maskFields" type="text" placeholder="脱敏字段（逗号分隔，如 customer.phone）" />
                <input name="rateLimit" type="text" placeholder="60" />
                <button className="action" type="submit" disabled={creating}>
                  {creating ? '提交中…' : '创建'}
                </button>
              </form>
              {ruleCheck && !ruleCheck.ok && <p className="hint" style={{ color: '#c0392b' }}>{ruleCheck.reason}</p>}
              {ruleCheck && ruleCheck.ok && ruleCheck.kind === 'global' && !isAdmin && (
                <p className="hint" style={{ color: '#c0392b' }}>全局规则仅平台管理员可写，请使用 {TENANT_RULE_PREFIX}&lt;租户&gt;:&lt;资源&gt;</p>
              )}
              {ruleCheck && ruleCheck.ok && ruleCheck.kind === 'tenant' && tenants.length > 0 && !isAdmin
                && !tenants.some((t) => t.tenantId === ruleCheck.tenantId) && (
                <p className="hint" style={{ color: '#c0392b' }}>你不属于租户 {ruleCheck.tenantId}，服务端将拒绝</p>
              )}
            </div>
          )}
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
              <input
                name="resource"
                placeholder="resource"
                required
                value={checkResource}
                onChange={(e) => setCheckResource(e.target.value)}
              />
              {showTenantSelect && (
                <select
                  name="tenantId"
                  value={checkTenant}
                  required={tenantSelectionRequired}
                  onChange={(e) => setCheckTenant(e.target.value)}
                >
                  <option value="">{defaultTenant ? `默认租户（${defaultTenant.label}）` : '请选择租户'}</option>
                  {tenants.map((t) => (
                    <option key={t.tenantId} value={t.tenantId}>
                      {t.label}
                    </option>
                  ))}
                </select>
              )}
              <button className="action" type="submit">检查</button>
            </form>
            {checkIsTenantRule && multiTenant && (
              <p className="hint">租户规则按前缀中的租户计数，无需选择租户。</p>
            )}
            {tenantsError && <p className="hint" style={{ color: '#c0392b' }}>租户列表加载失败：{tenantsError}</p>}
            {checkResult !== null && <pre>{JSON.stringify(checkResult, null, 2)}</pre>}
          </div>
        </div>
      }
    />
  );
}
