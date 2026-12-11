#!/bin/bash
# 安装 Oracle Instant Client 19.28 (basiclite+sqlplus) 并测试 LCCS@topprod
set -u
PW="${EAAGP_SUDO_PW:?}"
BASE=/opt/oracle
IC=$BASE/instantclient_19_28
echo '=== 1) 下载/解压 Instant Client ==='
if [ ! -x "$IC/sqlplus" ]; then
  echo "$PW" | sudo -S mkdir -p $BASE
  echo "$PW" | sudo -S curl -sSL -o /tmp/ic-basic.zip https://download.oracle.com/otn_software/linux/instantclient/1928000/instantclient-basiclite-linux.x64-19.28.0.0.0dbru.zip
  echo "$PW" | sudo -S curl -sSL -o /tmp/ic-sqlplus.zip https://download.oracle.com/otn_software/linux/instantclient/1928000/instantclient-sqlplus-linux.x64-19.28.0.0.0dbru.zip
  echo "$PW" | sudo -S python3 -m zipfile -e /tmp/ic-basic.zip $BASE
  echo "$PW" | sudo -S python3 -m zipfile -e /tmp/ic-sqlplus.zip $BASE
  echo "$PW" | sudo -S chmod -R a+rX $IC
fi
echo "$PW" | sudo -S chmod +x $IC/sqlplus 2>/dev/null; ls -l $IC/sqlplus $IC/libclntsh.so 2>/dev/null | head -3
echo '=== 2) sqlplus 连 topprod ==='
cat > /tmp/ora-test.sql <<'EOF'
set pagesize 100 linesize 200 feedback off
select banner from v$version where rownum=1;
select user as db_user, sys_context('USERENV','CURRENT_SCHEMA') as current_schema from dual;
select 'sfb_file='||count(*) from sfb_file;
select 'sfa_file='||count(*) from sfa_file;
select 'img_file='||count(*) from img_file;
select 'ima_file='||count(*) from ima_file;
select sfb04, count(*) as cnt from sfb_file group by sfb04 order by sfb04;
exit;
EOF
export LD_LIBRARY_PATH=$IC:${LD_LIBRARY_PATH:-}
export PATH=$IC:$PATH
timeout 120 $IC/sqlplus -L -S "LCCS/${ERP_PW:?}@//192.168.1.246:1521/topprod" @/tmp/ora-test.sql 2>&1 | sed 's/^/  /' | head -40
echo '=== 3) 清理安装包 ==='
echo "$PW" | sudo -S rm -f /tmp/ic-basic.zip /tmp/ic-sqlplus.zip
echo SQLPLUS_TEST_DONE
