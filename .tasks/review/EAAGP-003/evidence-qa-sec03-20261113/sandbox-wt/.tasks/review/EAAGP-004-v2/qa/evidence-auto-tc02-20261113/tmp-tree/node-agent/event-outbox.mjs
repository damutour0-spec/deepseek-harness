// 节点证据持久 Outbox：先落盘再发送，进程重启与断网后按 eventId 幂等补传。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const eventBackoffMs = (attempts, maxMs = 60000) => Math.min(maxMs, 1000 * (2 ** Math.max(0, Math.min(attempts, 16))));

export function createEventOutbox({ directory, send, now = () => Date.now(), maxBackoffMs = 60000, orderBy = null }) {
  mkdirSync(directory, { recursive: true });
  const fileFor = (eventId) => join(directory, createHash('sha256').update(eventId).digest('hex') + '.json');
  const writeAtomic = (file, value) => {
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(value));
    renameSync(temp, file);
  };
  const enqueue = (event) => {
    if (!event?.eventId || !event?.eventType) throw new Error('eventId/eventType are required');
    const file = fileFor(event.eventId);
    if (!existsSync(file)) writeAtomic(file, { event, attempts: 0, nextAttemptAt: 0 });
    return file;
  };
  const flush = async () => {
    let sent = 0;
    let pending = 0;
    const files = readdirSync(directory).filter((name) => name.endsWith('.json')).sort();
    const records = [];
    for (const name of files) {
      const file = join(directory, name);
      let record;
      try { record = JSON.parse(readFileSync(file, 'utf8')); } catch {
        // 损坏记录保留为诊断证据，不静默丢弃。
        pending += 1;
        continue;
      }
      records.push({ file, record });
    }
    // 工具事件需要按 sequence 重放；其他证据保持既有文件名顺序。
    if (orderBy) records.sort((a, b) => orderBy(a.record.event, b.record.event));
    for (const { file, record } of records) {
      if (record.nextAttemptAt > now()) { pending += 1; continue; }
      try {
        await send(record.event);
        rmSync(file, { force: true });
        sent += 1;
      } catch (error) {
        record.attempts = Number(record.attempts ?? 0) + 1;
        record.lastError = String(error?.message ?? error).slice(0, 1000);
        record.nextAttemptAt = now() + eventBackoffMs(record.attempts - 1, maxBackoffMs);
        writeAtomic(file, record);
        pending += 1;
      }
    }
    return { sent, pending };
  };
  const size = () => readdirSync(directory).filter((name) => name.endsWith('.json')).length;
  return { enqueue, flush, size };
}
