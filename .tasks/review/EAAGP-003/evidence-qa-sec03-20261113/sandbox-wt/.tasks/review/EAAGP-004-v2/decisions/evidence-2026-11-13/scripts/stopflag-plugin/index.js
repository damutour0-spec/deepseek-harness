// Experimental SP1 stop-flag plugin (not production). Loaded only via a temporary --patch overlay.
import { appendFileSync, existsSync } from 'node:fs';

export const name = 'exp-stopflag';
export const inject = [];

export function apply(ctx, config = {}) {
  const log = process.env.EXP_STOP_LOG || 'C:\\Users\\刘国良\\AppData\\Local\\Temp\\exp-stopflag.log';
  const flag = process.env.EXP_STOP_FLAG || 'C:\\Users\\刘国良\\AppData\\Local\\Temp\\exp-stopflag.flag';
  const rec = (o) => {
    try { appendFileSync(log, JSON.stringify({ ...o, at: Date.now(), iso: new Date().toISOString() }) + '\n'); } catch {}
  };
  rec({ event: 'apply', log, flag, pid: process.pid });
  ctx.on('sdk-preset/bound', (agent, presetId) => {
    rec({ event: 'bound', presetId, expected: config.presetId, hasTools: !!agent?.ctx?.tools });
    if (presetId !== config.presetId) return;
    const tools = agent.ctx?.tools;
    if (!tools) { rec({ event: 'error', message: 'no agent tools' }); return; }
    tools.guard((execution) => {
      const tool = execution?.name ?? 'unknown';
      const stopped = existsSync(flag);
      rec({ event: 'guard', tool, stopped, flagExists: stopped });
      if (stopped) return 'STOP_REQUESTED: SP1 stop flag set; new tool calls are rejected while the in-flight call finishes';
      return undefined;
    });
    rec({ event: 'guard-installed' });
  });
}
