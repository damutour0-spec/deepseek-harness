import hashlib, json, sys

PATH = '/opt/eaagp/deploy/.env.prod'
SIGNING_KEY_ID = 'key.00b0ae8b8f0946d0'

lines = open(PATH, encoding='utf-8').read().splitlines(True)


def get(key):
    for line in lines:
        if line.startswith(key + '='):
            return line.rstrip('\n').split('=', 1)[1]
    return None


def parse(value):
    parsed = value
    for _ in range(3):
        if isinstance(parsed, str):
            parsed = json.loads(parsed)
        else:
            break
    if isinstance(parsed, dict):
        if 'keys' in parsed:
            parsed = parsed['keys']
        else:
            parsed = [{'keyId': k, 'publicKey': v} for k, v in parsed.items()]
    return list(parsed or [])


trusted = parse(get('RELEASE_TRUSTED_PUBLIC_KEYS') or '[]')
signing_raw = get('RELEASE_SIGNING_PUBLIC_KEY') or ''
signing_pem = signing_raw.replace('\\n', '\n').strip()
computed = 'key.' + hashlib.sha256(signing_pem.encode()).hexdigest()[:16]
print('signing_key_id_computed=', computed)
if computed != SIGNING_KEY_ID:
    print('UNEXPECTED_SIGNING_KEY_ID expected', SIGNING_KEY_ID)
    sys.exit(1)

before = [item.get('keyId') for item in trusted if isinstance(item, dict)]
if SIGNING_KEY_ID not in before:
    trusted.append({'keyId': SIGNING_KEY_ID, 'publicKey': signing_pem})
merged = json.dumps(trusted, ensure_ascii=False, separators=(',', ':'))

out = []
for line in lines:
    if line.startswith('RELEASE_TRUSTED_PUBLIC_KEYS='):
        out.append('RELEASE_TRUSTED_PUBLIC_KEYS=' + merged + '\n')
    else:
        out.append(line)
open(PATH, 'w', encoding='utf-8').write(''.join(out))
print('trusted_before=', before)
print('trusted_after=', [item.get('keyId') for item in trusted])
print('ENV_UPDATED')
