/**
 * P1-6：Market 生命周期路由的统一装配点（Application + Subscription）。
 *
 * 为什么在这里而不是 index.ts：本卡硬约束禁止修改 `governance/src/index.ts`（生产装配入口），
 * 而 `registerGrantApi` 已经是 index.ts 与全部 MKT 测试使用的同一装配点，因此在它末尾调用本函数，
 * 能保证「生产装配」与「测试装配」拿到完全一致的路由集合（P0-4b 的防假阳性约定）。
 *
 * 幂等装配：同一 Fastify 实例重复调用只挂载一次（避免 index.ts 与测试同时显式装配时 Fastify 报重复路由）。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { registerApplicationApi, type ApplicationApiOptions } from './application-api.js';
import { registerSubscriptionApi, type SubscriptionApiOptions } from './subscription-api.js';

const MOUNTED = Symbol.for('eaagp.market.lifecycle.routes.mounted');

export type MarketLifecycleApiOptions = {
  application?: ApplicationApiOptions;
  subscription?: SubscriptionApiOptions;
};

export function registerMarketLifecycleApi(
  app: FastifyInstance,
  pool: Pool,
  options: MarketLifecycleApiOptions = {},
): void {
  const target = app as FastifyInstance & { [MOUNTED]?: boolean };
  if (target[MOUNTED]) return;
  target[MOUNTED] = true;
  registerApplicationApi(app, pool, options.application ?? {});
  registerSubscriptionApi(app, pool, options.subscription ?? {});
}

export const MARKET_APPLICATION_PATHS = Object.freeze({
  base: '/api/v1/market/applications',
  detail: (applicationId: string) => `/api/v1/market/applications/${encodeURIComponent(applicationId)}`,
  submit: (applicationId: string) => `/api/v1/market/applications/${encodeURIComponent(applicationId)}/submit`,
  withdraw: (applicationId: string) => `/api/v1/market/applications/${encodeURIComponent(applicationId)}/withdraw`,
});

export const MARKET_SUBSCRIPTION_PATHS = Object.freeze({
  base: '/api/v1/market/subscriptions',
  detail: (subscriptionId: string) => `/api/v1/market/subscriptions/${encodeURIComponent(subscriptionId)}`,
  suspend: (subscriptionId: string) => `/api/v1/market/subscriptions/${encodeURIComponent(subscriptionId)}/suspend`,
  resume: (subscriptionId: string) => `/api/v1/market/subscriptions/${encodeURIComponent(subscriptionId)}/resume`,
  cancel: (subscriptionId: string) => `/api/v1/market/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
});
