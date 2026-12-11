import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import Fastify from 'fastify';
import { verifyToken } from '../src/auth-tokens.ts';

const keys = ['WECOM_CORP_ID', 'WECOM_CORP_SECRET', 'AUTH_REDIRECT_URI', 'AUTH_COOKIE_SECURE', 'JWT_SECRET', 'AUTH_DISABLED'];
const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
afterEach(() => {
  for (const key of keys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
  mock.restoreAll();
});

function oauthPool() {
  const states = new Map();
  const users = new Map();
  const calls = [];
  return { states, users, calls, pool: { query: async (sql, args = []) => {
    calls.push({ sql, args });
    if (sql.startsWith('DELETE FROM oauth_login_state')) return { rows: [] };
    if (sql.startsWith('INSERT INTO oauth_login_state')) {
      states.set(args[0], { browserNonceHash: args[1], consumed: false });
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE oauth_login_state')) {
      const state = states.get(args[0]);
      if (!state || state.consumed || state.browserNonceHash !== args[1]) return { rows: [] };
      state.consumed = true;
      return { rows: [{ state_hash: args[0] }] };
    }
    if (sql.startsWith('INSERT INTO users')) {
      users.set(args[0], { id: args[0], name: args[1], status: 'active' });
      return { rows: [] };
    }
    if (sql.startsWith('SELECT status FROM users')) return { rows: users.has(args[0]) ? [{ status: users.get(args[0]).status }] : [] };
    throw new Error(`unexpected query: ${sql}`);
  } } };
}

async function configuredAuthApp() {
  Object.assign(process.env, {
    WECOM_CORP_ID: 'lab-corp', WECOM_CORP_SECRET: 'lab-secret',
    AUTH_REDIRECT_URI: 'https://agent.example.test/auth/wecom/callback',
    AUTH_COOKIE_SECURE: 'true', JWT_SECRET: 'oauth-flow-test-secret-at-least-32-characters', AUTH_DISABLED: 'false',
  });
  const { registerAuth } = await import('../src/auth.ts');
  const harness = oauthPool();
  const app = Fastify({ logger: false });
  registerAuth(app, harness.pool);
  await app.ready();
  return { app, harness };
}

function loginValues(response) {
  const location = new URL(response.headers.location);
  const cookie = response.headers['set-cookie'];
  const nonce = cookie.match(/mfg_oauth_nonce=([^;]+)/)?.[1];
  return { state: location.searchParams.get('state'), nonce, cookie };
}

test('OAuth callback contract issues a signed token and consumes browser-bound state once', async () => {
  const { app, harness } = await configuredAuthApp();
  const provider = mock.method(globalThis, 'fetch', async (url) => {
    const target = String(url);
    if (target.includes('/gettoken?')) return new Response(JSON.stringify({ access_token: 'lab-access-token' }));
    if (target.includes('/getuserinfo?')) return new Response(JSON.stringify({ UserId: 'alice' }));
    throw new Error(`unexpected provider call: ${target}`);
  });
  try {
    const login = await app.inject({ method: 'GET', url: '/auth/wecom/login' });
    assert.equal(login.statusCode, 302);
    assert.match(login.headers['set-cookie'], /Secure/);
    const { state, nonce, cookie } = loginValues(login);
    assert.ok(state && nonce);
    assert.equal(harness.states.has(state), false, 'plaintext state must not be persisted');
    assert.equal([...harness.states.values()][0].browserNonceHash.includes(nonce), false, 'plaintext nonce must not be persisted');
    const callbackUrl = `/auth/wecom/callback?code=lab-code&state=${encodeURIComponent(state)}`;
    const callback = await app.inject({ method: 'GET', url: callbackUrl, headers: { cookie } });
    assert.equal(callback.statusCode, 302, callback.body);
    const callbackCookies = String(callback.headers['set-cookie']);
    assert.match(callbackCookies, /mfg_token=/);
    assert.equal(verifyToken(decodeURIComponent(callbackCookies.match(/mfg_token=([^;]+)/)[1])).sub, 'alice');
    assert.equal(harness.users.get('alice').status, 'active');
    assert.equal(harness.calls.some((call) => call.sql.includes('INSERT INTO user_tenants')), false, 'new SSO users require explicit tenant assignment');
    const replay = await app.inject({ method: 'GET', url: callbackUrl, headers: { cookie } });
    assert.equal(replay.statusCode, 401);
    assert.equal(replay.json().error, 'invalid_or_reused_oauth_state');
    assert.equal(provider.mock.callCount(), 2, 'replay must be rejected before provider calls');
  } finally { await app.close(); }
});

test('OAuth callback without its browser nonce fails before consuming state or calling provider', async () => {
  const { app, harness } = await configuredAuthApp();
  const provider = mock.method(globalThis, 'fetch', async () => { throw new Error('provider must not be called'); });
  try {
    const login = await app.inject({ method: 'GET', url: '/auth/wecom/login' });
    const { state } = loginValues(login);
    const callback = await app.inject({ method: 'GET', url: `/auth/wecom/callback?code=lab-code&state=${encodeURIComponent(state)}` });
    assert.equal(callback.statusCode, 401);
    assert.equal(callback.json().error, 'oauth_browser_binding_missing');
    assert.equal([...harness.states.values()][0].consumed, false);
    assert.equal(provider.mock.callCount(), 0);
  } finally { await app.close(); }
});
