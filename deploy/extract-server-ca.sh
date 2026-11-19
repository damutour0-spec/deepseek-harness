#!/bin/bash
# 从系统 CA store 提取 DigiCert Global Root CA，组成 server-ca.pem
cd /opt/eaagp/deploy/mtls
rm -f server-ca.pem
python3 - <<'PY' 2>/dev/null || true
import re, subprocess, sys
bundle = open('/etc/ssl/certs/ca-certificates.crt','rb').read().decode('utf-8','ignore')
certs = re.findall(r'-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----', bundle, re.S)
out = []
for c in certs:
    try:
        r = subprocess.run(['openssl','x509','-noout','-subject'], input=c.encode(), capture_output=True)
        subj = r.stdout.decode('utf-8','ignore')
    except Exception:
        continue
    if 'DigiCert Global Root CA' in subj or 'DigiCert Global Root G2' in subj:
        out.append(c)
open('server-ca.pem','w').write('\n'.join(out)+'\n')
print(f'extracted {len(out)} certs')
PY
echo "server-ca certs=$(grep -c 'BEGIN CERTIFICATE' server-ca.pem)"
openssl crl2pkcs7 -nocrl -certfile server-ca.pem 2>/dev/null | openssl pkcs7 -print_certs -noout 2>/dev/null | grep subject | head -5
echo '=== verify ==='
echo | openssl s_client -connect 127.0.0.1:4433 -servername eaagp.lcetron.com -CAfile server-ca.pem 2>&1 | grep -E 'Verify return code' | head -1
