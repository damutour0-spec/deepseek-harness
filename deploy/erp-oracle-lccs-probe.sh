#!/bin/bash
# Oracle LCCS@topprod 只读核对（服务器临时容器 + oracledb thin）
set -u
PW="${EAAGP_SUDO_PW:?}"
D=/tmp/oraprobe-lccs
echo "$PW" | sudo -S rm -rf $D; echo "$PW" | sudo -S mkdir -p $D; echo "$PW" | sudo -S chmod 777 $D
cat > $D/probe.mjs <<'EOF'
import oracledb from 'oracledb';
const user = process.env.ERP_USER;
const password = process.env.ERP_PW;
const connectString = '192.168.1.246:1521/topprod';
const out = { connect: null, tables: {}, samples: {}, schemaOwner: null, dbInfo: null };
let conn;
try {
  conn = await oracledb.getConnection({ user, password, connectString });
  out.connect = 'ok';
  const dbv = await conn.execute("SELECT banner FROM v$version WHERE ROWNUM=1");
  out.dbInfo = dbv.rows[0][0];
  const me = await conn.execute("SELECT USER, SYS_CONTEXT('USERENV','CURRENT_SCHEMA') FROM dual");
  out.schemaOwner = me.rows[0];
  for (const t of ['sfb_file','sfa_file','img_file','ima_file']) {
    try {
      const r = await conn.execute(`SELECT COUNT(*) FROM ${t}`);
      out.tables[t] = r.rows[0][0];
    } catch (e) { out.tables[t] = 'ERR:' + String(e.message).slice(0,80); }
  }
  // 样本：工单头（列名大小写按 Tiptop 习惯）
  try {
    const r = await conn.execute(
      `SELECT * FROM (SELECT sfb01,sfb02,sfb04,sfb05,sfb08,sfb23 FROM sfb_file ORDER BY sfb01 DESC) WHERE ROWNUM<=5`);
    out.samples.sfb = r.rows;
  } catch (e) { out.samples.sfb = 'ERR:' + String(e.message).slice(0,120); }
  try {
    const r = await conn.execute(
      `SELECT * FROM (SELECT sfa01,sfa03,sfa04,sfa05,sfa06,sfa25,sfa30 FROM sfa_file ORDER BY sfa01 DESC) WHERE ROWNUM<=5`);
    out.samples.sfa = r.rows;
  } catch (e) { out.samples.sfa = 'ERR:' + String(e.message).slice(0,120); }
  try {
    const r = await conn.execute(
      `SELECT * FROM (SELECT img01,img02,img10,img23 FROM img_file WHERE ROWNUM<=5)`);
    out.samples.img = r.rows;
  } catch (e) { out.samples.img = 'ERR:' + String(e.message).slice(0,120); }
  // 状态分布
  try {
    const r = await conn.execute(`SELECT sfb04, COUNT(*) FROM sfb_file GROUP BY sfb04 ORDER BY sfb04`);
    out.samples.sfb04_dist = r.rows;
  } catch (e) { out.samples.sfb04_dist = 'ERR:' + String(e.message).slice(0,120); }
} catch (e) {
  out.connect = 'ERR:' + String(e.message).slice(0, 200);
} finally {
  if (conn) { try { await conn.close(); } catch {} }
}
console.log(JSON.stringify(out, null, 2));
EOF
echo "$PW" | sudo -S docker run --rm -v $D:/app -w /app -e ERP_USER="${ERP_USER:-LCCS}" -e ERP_PW="${ERP_PW:?}" node:22-slim sh -c 'npm install oracledb --no-audit --no-fund --silent 2>&1 | tail -2; node probe.mjs' 2>&1 | tail -70
echo "$PW" | sudo -S rm -rf $D
echo LCCS_PROBE_DONE
