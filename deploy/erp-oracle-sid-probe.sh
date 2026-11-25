#!/bin/bash
# Oracle SID 方式探测（EZConnect 不指定 service 时 listener 需 SID）
set -u
PW="${EAAGP_SUDO_PW:?}"
D=/tmp/oraprobe2
echo "$PW" | sudo -S rm -rf $D; echo "$PW" | sudo -S mkdir -p $D; echo "$PW" | sudo -S chmod 777 $D
cat > $D/probe.mjs <<'EOF'
import oracledb from 'oracledb';
const host = '192.168.1.246';
const user = process.env.ERP_USER;
const password = process.env.ERP_PW;
const candidates = ['TIP','TIPTOP','ORCL','DSC','GP','GP51','PROD','TEST','TIPTOP1','GP51P','TIPTOP2','DSC1'];
const tryOne = async (sid) => {
  const cs = `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=1521))(CONNECT_DATA=(SID=${sid})))`;
  try {
    const conn = await oracledb.getConnection({ user, password, connectString: cs });
    const r1 = await conn.execute('SELECT 1 AS ok FROM dual');
    let tables = [];
    for (const t of ['sfb_file','sfa_file','img_file','ima_file']) {
      try { const rr = await conn.execute(`SELECT COUNT(*) AS c FROM ${t}`); tables.push(`${t}=${rr.rows[0][0]}`); }
      catch (e) { tables.push(`${t}=ERR:${String(e.message).slice(0,50)}`); }
    }
    await conn.close();
    return { sid, ok: true, dual: r1.rows[0][0], tables };
  } catch (e) { return { sid, ok: false, error: String(e.message).slice(0, 140) }; }
};
for (const s of candidates) {
  const r = await tryOne(s);
  console.log(JSON.stringify(r));
  if (r.ok) process.exit(0);
}
process.exit(2);
EOF
echo "$PW" | sudo -S docker run --rm -v $D:/app -w /app -e ERP_USER="${ERP_USER:-tiptop}" -e ERP_PW="${ERP_PW:?}" node:22-slim sh -c 'npm install oracledb --no-audit --no-fund --silent 2>&1 | tail -2; node probe.mjs' 2>&1 | tail -20
echo "$PW" | sudo -S rm -rf $D
echo 'SID_PROBE_DONE'
