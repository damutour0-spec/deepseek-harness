// NATS JetStream 客户端：Outbox 只有收到服务端 PubAck 才能标记 sent。
import { connect, StringCodec, type NatsConnection } from 'nats';

let nc: NatsConnection | null = null;
let connecting: Promise<NatsConnection> | null = null;
let streamReady: Promise<void> | null = null;
const sc = StringCodec();
const STREAM = process.env.NATS_STREAM ?? 'MFG_GOVERNANCE';
// GAPA-R3-01.DELIVER：资产生命周期事件（asset.version.*）也在 Outbox 里，必须落在同一条
// JetStream stream 的 subjects 内，否则 relay 发布这些主题会因“no stream matches subject”
// 一直失败、事件永远停在 pending。新增主题只做并集，不删除已有主题。
export const OUTBOX_STREAM_SUBJECTS = Object.freeze(['releases.>', 'events.>', 'asset.>']);

export async function getNats(): Promise<NatsConnection> {
  if (nc && !nc.isClosed()) return nc;
  if (connecting) return connecting;
  const url = process.env.NATS_URL ?? 'nats://localhost:4222';
  connecting = connect({ servers: url, maxReconnectAttempts: 3, reconnectTimeWait: 1000, timeout: 2000 })
    .then((connection) => {
      nc = connection;
      void connection.closed().then(() => { nc = null; streamReady = null; });
      return connection;
    })
    .finally(() => { connecting = null; });
  return connecting;
}

async function ensureStream(connection: NatsConnection): Promise<void> {
  if (streamReady) return streamReady;
  streamReady = (async () => {
    const manager = await connection.jetstreamManager();
    try {
      const current = await manager.streams.info(STREAM);
      const subjects = [...new Set([...(current.config.subjects ?? []), ...OUTBOX_STREAM_SUBJECTS])];
      if (subjects.length !== current.config.subjects?.length) {
        await manager.streams.update(STREAM, { ...current.config, subjects });
      }
    } catch {
      await manager.streams.add({ name: STREAM, subjects: [...OUTBOX_STREAM_SUBJECTS] });
    }
  })().catch((error) => { streamReady = null; throw error; });
  return streamReady;
}

export async function publish(subject: string, data: unknown): Promise<void> {
  const connection = await getNats();
  await ensureStream(connection);
  const value = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  // 幂等键优先：同一 Outbox 事实重试发布时 msgID 不变，JetStream 可按 msgID 去重。
  const msgId = String(value.idempotencyKey ?? value.eventId ?? value.event_id ?? value.id ?? `${Date.now()}`);
  await connection.jetstream().publish(subject, sc.encode(JSON.stringify(data)), { msgID: msgId, timeout: 5000 });
}

// 订阅仍允许本地无 NATS 的开发模式；可靠发布不使用该降级路径。
export async function subscribe(subject: string, handler: (data: unknown) => void): Promise<() => void> {
  let connection: NatsConnection;
  try { connection = await getNats(); } catch { return () => {}; }
  const sub = connection.subscribe(subject);
  void (async () => {
    for await (const message of sub) {
      try { handler(JSON.parse(sc.decode(message.data))); } catch { handler(null); }
    }
  })();
  return () => sub.unsubscribe();
}
