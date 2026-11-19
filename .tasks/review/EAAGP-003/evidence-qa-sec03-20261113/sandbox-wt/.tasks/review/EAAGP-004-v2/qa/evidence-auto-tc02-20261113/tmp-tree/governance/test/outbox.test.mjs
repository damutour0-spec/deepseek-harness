import assert from 'node:assert/strict';
import test from 'node:test';
import { outboxBackoffMs, relayOutboxOnce } from '../src/outbox.ts';

function fakePool(event) {
  const calls = [];
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.startsWith('SELECT * FROM outbox_events')) return { rows: event.status === 'pending' ? [{ ...event }] : [] };
      if (sql.startsWith("UPDATE outbox_events SET status='sent'")) event.status = 'sent';
      if (sql.startsWith('UPDATE outbox_events SET retry_count')) {
        event.retry_count += 1;
        event.last_error = params[1];
        event.backoff_ms = Number(params[2]);
      }
      return { rows: [] };
    },
    release() { calls.push({ sql: 'RELEASE', params: [] }); },
  };
  return { event, calls, async connect() { return client; } };
}

const event = () => ({ id: 'evt.1', event_type: 'events.default.task.completed', payload: { eventId: 'evt.1' }, status: 'pending', retry_count: 0 });

test('Outbox marks sent only after publisher acknowledgement', async () => {
  const pool = fakePool(event());
  const sent = await relayOutboxOnce(pool, async () => {});
  assert.equal(sent, 1);
  assert.equal(pool.event.status, 'sent');
  assert.equal(pool.event.retry_count, 0);
});

test('NATS failure keeps event pending with error and exponential retry', async () => {
  const pool = fakePool(event());
  const sent = await relayOutboxOnce(pool, async () => { throw new Error('NATS unavailable'); });
  assert.equal(sent, 0);
  assert.equal(pool.event.status, 'pending');
  assert.equal(pool.event.retry_count, 1);
  assert.equal(pool.event.last_error, 'NATS unavailable');
  assert.equal(pool.event.backoff_ms, 1000);
  assert.equal(outboxBackoffMs(1), 2000);
  assert.equal(outboxBackoffMs(20), 60000);
  assert.ok(pool.calls.some((call) => call.sql === 'COMMIT'));
});
