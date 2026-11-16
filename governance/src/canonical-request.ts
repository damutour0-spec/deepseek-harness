/**
 * SEC-ADR-09 canonical request hash.
 *
 * IdempotencyRecord.requestHash is an immutable comparison field; it never enters the
 * six-segment unique key. Canonical input is
 * `{method, routeTemplate, pathParameters, query?, body}`:
 *   - method is server-derived and upper-cased;
 *   - routeTemplate must be the registered Fastify template (never the real URL);
 *   - pathParameters keep the real ids;
 *   - query only carries route-allowed selectors (callers pass the sanitized object);
 *   - body is the actual business payload.
 * Idempotency-Key / Authorization / Cookie / Principal and tenant/actor self-reporting do
 * not belong to the body hash; callers strip them before calling this helper.
 */
import { digestContent } from './compiler.js';

export type CanonicalRequestInput = {
  method: string;
  routeTemplate: string;
  pathParameters?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: unknown;
};

export function canonicalRequestHash(input: CanonicalRequestInput): string {
  return digestContent({
    method: String(input.method ?? '').toUpperCase(),
    routeTemplate: String(input.routeTemplate ?? ''),
    pathParameters: input.pathParameters ?? {},
    query: input.query ?? {},
    body: input.body ?? null,
  });
}
