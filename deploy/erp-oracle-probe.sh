#!/bin/bash
# Oracle 只读连通性探测（从 EAAGP 服务器，临时容器 + oracledb thin）
set -u
PW="${EAAGP_SUDO_PW:?}"
ERP_HOST=192.168.1.246
ERP_USER="${ERP_USER:-tiptop}"
ERP_PW="${ERP_PW:?}"
D=/tmp/oraprobe
echo "$PW" | sudo -S rm -rf $D; echo "$PW" | sudo -S mkdir -p $D; echo "$PW" | sudo -S chmod 777 $D
cat > /tmp/oraprobe/probe.mjs <<'EOF'
import oracledb from 'oracledb';
const host = '192.168.1.246';
const user = process.env.ERP_USER;
const password = process.env.ERP_PW;
const services = ['TIPTOP','ORCL','XE','XEPDB1','PROD','GP51','TIPTOP1','DSC','TEST','GP51P'];
const tryOne = async (service) => {
  const cs = `${host}:1521/${service}`;
  try {
    const conn = await oracledb.getConnection({ user, password, connectString: cs });
    const r1 = await conn.execute('SELECT 1 AS ok FROM dual');
    let tables = [];
    for (const t of ['sfb_file','sfa_file','img_file','ima_file']) {
      try {
        const rr = await conn.execute(`SELECT COUNT(*) AS c FROM ${t}`);
        tables.push(`${t}=${rr.rows[0][0]}`);
      } catch (e) { tables.push(`${t}=ERR:${String(e.message).slice(0,60)}`); }
    }
    await conn.close();
    return { service, ok: true, dual: r1.rows[0][0], tables };
  } catch (e) {
    return { service, ok: false, error: String(e.message).slice(0, 120) };
  }
};
for (const s of services) {
  const r = await tryOne(s);
  console.log(JSON.stringify(r));
  if (r.ok) process.exit(0);
}
process.exit(2);
EOF
echo "$PW" | sudo -S chmod 644 $D/probe.mjs
echo '=== 拉取 node:22-slim + 安装 oracledb（thin）并探测 ==='
echo "$PW" | sudo -S docker run --rm -v $D:/app -w /app -e ERP_USER="$ERP_USER" -e ERP_PW="$ERP_PW" node:22-slim sh -c 'npm install oracledb --no-audit --no-fund --silent 2>&1 | tail -3; node probe.mjs' 2>&1 | tail -25
echo '=== 清理 ==='
echo "$PW" | sudo -S rm -rf $D
echo 'ORA_PROBE_DONE'
