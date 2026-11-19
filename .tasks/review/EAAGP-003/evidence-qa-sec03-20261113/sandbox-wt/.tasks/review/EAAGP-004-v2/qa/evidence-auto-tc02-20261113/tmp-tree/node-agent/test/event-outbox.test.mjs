import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createEventOutbox, eventBackoffMs } from '../event-outbox.mjs';

const event = { eventId: 'evt.run.1.completed', eventType: 'task.completed', taskRunId: 'run.1' };

test('event outbox persists across instances and removes only acknowledged events', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'node-event-outbox-'));
  let available = false;
  let now = 100000;
  const received = [];
  const send = async (value) => { if (!available) throw new Error('offline'); received.push(value); };
  const first = createEventOutbox({ directory, send, now: () => now });
  first.enqueue(event);
  assert.equal(first.size(), 1);
  assert.deepEqual(await first.flush(), { sent: 0, pending: 1 });
  const file = join(directory, readdirSync(directory)[0]);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).attempts, 1);
  assert.equal(eventBackoffMs(1), 2000);

  available = true;
  now += 1000;
  const restarted = createEventOutbox({ directory, send, now: () => now });
  restarted.enqueue(event);
  assert.equal(restarted.size(), 1, 'same eventId is not duplicated');
  const result = await restarted.flush();
  assert.equal(result.sent, 1);
  assert.equal(restarted.size(), 0);
  assert.deepEqual(received, [event]);
});
