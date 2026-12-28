// N9 lease timestamps. psql prints timestamptz in PostgreSQL form.
// The restore literal has to be UTC ISO-8601, which quoteTimestamp accepts.
const ISO_Z = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d{1,6})?Z$/;
const PG_TS = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d{1,6})?([+-]\d{2})(?::?(\d{2}))?$/;

export const PSQL_TIMESTAMP_SAMPLES = Object.freeze([
  { raw: '2026-12-27 13:48:55+00', iso: '2026-12-27T13:48:55Z' },
  { raw: '2026-12-27 13:48:55.123456+00', iso: '2026-12-27T13:48:55.123456Z' },
  { raw: '2026-12-27 13:48:55.123456+00:00', iso: '2026-12-27T13:48:55.123456Z' },
  { raw: '2026-12-27 13:48:55.123+00', iso: '2026-12-27T13:48:55.123Z' },
  { raw: '2026-12-27 12:48:55-01', iso: '2026-12-27T13:48:55Z' },
  { raw: '2026-12-27T13:48:55Z', iso: '2026-12-27T13:48:55Z' },
]);

function pad(value) {
  return String(value).padStart(2, '0');
}

function calendarOk(year, month, day, hour, minute, second) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

function formatUtc(ms, fraction) {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) throw Object.assign(new Error('timestamp'), { code: 'timestamp' });
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}${fraction}Z`;
}

export function normalizePsqlTimestamp(value) {
  const text = String(value ?? '').trim();
  const iso = ISO_Z.exec(text);
  if (iso) {
    const [year, month, day] = iso[1].split('-').map(Number);
    const [hour, minute, second] = iso[2].split(':').map(Number);
    if (!calendarOk(year, month, day, hour, minute, second)) {
      throw Object.assign(new Error('timestamp'), { code: 'timestamp' });
    }
    return `${iso[1]}T${iso[2]}${iso[3] ?? ''}Z`;
  }
  const pg = PG_TS.exec(text);
  if (!pg) throw Object.assign(new Error('timestamp'), { code: 'timestamp' });
  const [year, month, day] = pg[1].split('-').map(Number);
  const [hour, minute, second] = pg[2].split(':').map(Number);
  if (!calendarOk(year, month, day, hour, minute, second)) {
    throw Object.assign(new Error('timestamp'), { code: 'timestamp' });
  }
  const sign = pg[4].startsWith('-') ? -1 : 1;
  const offsetMinutes = (Number(pg[4].slice(1)) * 60) + Number(pg[5] ?? '0');
  const utc = Date.UTC(year, month - 1, day, hour, minute, second) - (sign * offsetMinutes * 60 * 1000);
  return formatUtc(utc, pg[3] ?? '');
}

export function quoteTimestamp(value) {
  const text = normalizePsqlTimestamp(value);
  if (!ISO_Z.test(text)) throw Object.assign(new Error('timestamp'), { code: 'timestamp' });
  return `'${text}'`;
}

export function quoteGeneration(value) {
  const generation = Number(value);
  if (!Number.isInteger(generation) || generation < 0) throw Object.assign(new Error('generation'), { code: 'generation' });
  return String(generation);
}

export function n9SelectSql(mode, taskRunId, sessionId = null) {
  const id = String(taskRunId ?? '');
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(id)) throw Object.assign(new Error('task-run'), { code: 'task-run' });
  const session = sessionId == null ? '' : ` AND session_id = '${String(sessionId)}'`;
  if (sessionId != null && !/^[A-Za-z0-9._:-]{1,80}$/.test(String(sessionId))) {
    throw Object.assign(new Error('session'), { code: 'session' });
  }
  const lease = `lease_id = (SELECT lease_id FROM task_run_lease_binding WHERE task_run_id = '${id}'${session} AND status = 'ACTIVE')`;
  if (mode === 'expiry') {
    return `SELECT to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM market_lease WHERE ${lease} AND status = 'ACTIVE'`;
  }
  if (mode === 'stale-generation') {
    return `SELECT lease_generation FROM market_lease WHERE ${lease} AND status = 'ACTIVE'`;
  }
  throw Object.assign(new Error('mode'), { code: 'mode' });
}

export function timestampFromPsqlStdout(stdout) {
  const text = String(stdout ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) throw Object.assign(new Error('psql-empty'), { code: 'psql-empty' });
  const line = text.split('\n').find((item) => item && !/^\(\d+ rows?\)$/.test(item));
  if (!line || line.includes('|')) throw Object.assign(new Error('psql-parse'), { code: 'psql-parse' });
  return normalizePsqlTimestamp(line);
}

export function preflightN9TimestampSamples(samples = PSQL_TIMESTAMP_SAMPLES) {
  const reasons = [];
  for (const sample of samples) {
    let literal = '';
    try {
      literal = quoteTimestamp(sample.raw);
      const fromStdout = quoteTimestamp(timestampFromPsqlStdout(`${sample.raw}\n(1 row)\n`));
      if (literal !== `'${sample.iso}'` || fromStdout !== literal) reasons.push(`literal:${sample.raw}`);
    } catch {
      reasons.push(`parse:${sample.raw}`);
      continue;
    }
    const sql = `UPDATE market_lease SET expires_at = ${literal} WHERE lease_id = (SELECT lease_id FROM task_run_lease_binding WHERE task_run_id = 'task.lab' AND status = 'ACTIVE') AND status = 'ACTIVE'`;
    if (!sql.includes(`'${sample.iso}'`) || sql.includes(';')) reasons.push(`restore:${sample.raw}`);
  }
  const select = n9SelectSql('expiry', 'task.lab');
  if (!select.includes("to_char(expires_at AT TIME ZONE 'UTC'")) reasons.push('select-to-char');
  return { ok: reasons.length === 0, reasons, execution: 'NOT_RUN' };
}
