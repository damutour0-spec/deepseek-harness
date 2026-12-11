#!/usr/bin/env bash
# EAAGP D-H：ERP SSH 口令轮换 —— 只读 preflight / verify 检查。
#
# 范围：只读核对 ERP SSH 程序写配置与连通性；**不生成/不读取/不打印口令明文**，
#       不修改 SecretRef、.env.prod、compose，不重启服务，不执行 czzp003 程序写。
#
# 证据：输出只含主机/端口/用户/SecretRef 引用名/主机密钥指纹/hash 前缀/布尔结果。
#       可直接贴入变更证据（见 docs/ops/d-h-erp-ssh-rotation-runbook.md §10）。
#
# 依赖：在治理主机以 docker 组用户执行（无需 sudo）；容器内复用生产模块
#       /app/dist/integrations/erp-*.js（node v22）。
#
# 用法：
#   bash d-h-erp-ssh-rotation-check.sh --phase preflight
#   bash d-h-erp-ssh-rotation-check.sh --phase verify --since <T1_EPOCH> \
#        --expect-secret-sha256 <12hex> --expect-container-started-at '<StartedAt>'
#   bash d-h-erp-ssh-rotation-check.sh --phase verify --since <T1_EPOCH> \
#        --old-secret /opt/eaagp/.rotation-backup/erp-ssh.json.<TS>   # 可选，注意锁定风险
#
# 退出码：0=PASS；1=FAIL；2=参数错误；3=BLOCKED（环境不满足，未做判断）。
set -u
set -o pipefail

CONTAINER="${CONTAINER:-deploy-governance-1}"
COMPOSE_DIR="${COMPOSE_DIR:-/opt/eaagp/deploy}"
SECRET_HOST="${SECRET_HOST:-/opt/eaagp/.runtime/security/erp-ssh.json}"
SECRET_CONTAINER="${SECRET_CONTAINER:-/run/secrets/erp-ssh.json}"
SUDO_CMD="${SUDO:-sudo}"
PHASE="preflight"
SINCE=""
EXPECT_SHA=""
EXPECT_STARTED=""
OLD_SECRET=""
WORK_ORDER="${WORK_ORDER:-D-H-PREFLIGHT-0000}"
DO_SSH=1
DO_READ=1

usage() {
  cat <<'USAGE'
EAAGP D-H：ERP SSH 口令轮换 —— 只读 preflight / verify 检查（不修改任何配置、不打印口令）。

用法：
  bash d-h-erp-ssh-rotation-check.sh --phase preflight
  bash d-h-erp-ssh-rotation-check.sh --phase verify --since <T1_EPOCH> \
       --expect-secret-sha256 <12hex> --expect-container-started-at '<StartedAt>'
  bash d-h-erp-ssh-rotation-check.sh --phase verify --since <T1_EPOCH> \
       --old-secret /opt/eaagp/.rotation-backup/erp-ssh.json.<TS>

选项：
  --phase preflight|verify        preflight=轮换前；verify=轮换后（默认 preflight）
  --since <epoch>                 verify：Secret 文件 mtime 必须不早于该时间（T1）
  --expect-secret-sha256 <hex>    verify：当前 Secret 文件 sha256 前缀/全值必须匹配
  --expect-container-started-at   verify：容器 StartedAt 必须与轮换前一致（证明未重启）
  --old-secret <path>             verify：用旧口令备份尝试一次登录，期望 AUTH_FAILED
                                  （会制造失败登录；先确认 ERP 无锁定策略）
  --work-order <no>               只读 Oracle 回归用的工单号（默认合成单号）
  --container <name>              容器名（默认 deploy-governance-1）
  --compose-dir <dir>             .env.prod 所在目录（默认 /opt/eaagp/deploy）
  --secret-path <path>            宿主 Secret 路径（默认 /opt/eaagp/.runtime/security/erp-ssh.json）
  --no-ssh-probe                  跳过 SSH 登录探测（例如 T1→T2 之间的预期 AUTH_FAILED）
  --no-read-probe                 跳过 Oracle 读回归
  -h, --help                      显示本帮助

退出码：0=PASS；1=FAIL；2=参数错误；3=BLOCKED（docker/容器不满足）。
USAGE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --phase) PHASE="${2:-}"; shift 2 ;;
    --since) SINCE="${2:-}"; shift 2 ;;
    --expect-secret-sha256) EXPECT_SHA="${2:-}"; shift 2 ;;
    --expect-container-started-at) EXPECT_STARTED="${2:-}"; shift 2 ;;
    --old-secret) OLD_SECRET="${2:-}"; shift 2 ;;
    --work-order) WORK_ORDER="${2:-}"; shift 2 ;;
    --container) CONTAINER="${2:-}"; shift 2 ;;
    --compose-dir) COMPOSE_DIR="${2:-}"; shift 2 ;;
    --secret-path) SECRET_HOST="${2:-}"; shift 2 ;;
    --no-ssh-probe) DO_SSH=0; shift ;;
    --no-read-probe) DO_READ=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

case "$PHASE" in preflight|verify) ;; *) echo "--phase must be preflight|verify" >&2; exit 2 ;; esac
if [ -n "$SINCE" ] && ! printf '%s' "$SINCE" | grep -Eq '^[0-9]+$'; then
  echo "--since must be epoch seconds" >&2; exit 2
fi
if [ -n "$EXPECT_SHA" ] && ! printf '%s' "$EXPECT_SHA" | grep -Eq '^[0-9a-fA-F]{1,64}$'; then
  echo "--expect-secret-sha256 must be hex" >&2; exit 2
fi

PASS_N=0; FAIL_N=0; WARN_N=0; SKIP_N=0
RESULT="PASS"

check() { # name status [detail]
  local name="$1" status="$2" detail="${3:-}"
  case "$status" in
    PASS) PASS_N=$((PASS_N + 1)) ;;
    FAIL) FAIL_N=$((FAIL_N + 1)); RESULT="FAIL" ;;
    WARN) WARN_N=$((WARN_N + 1)) ;;
    SKIP) SKIP_N=$((SKIP_N + 1)) ;;
  esac
  if [ -n "$detail" ]; then
    printf 'CHECK[%s]=%s (%s)\n' "$name" "$status" "$detail"
  else
    printf 'CHECK[%s]=%s\n' "$name" "$status"
  fi
}

kv() { printf '%s=%s\n' "$1" "$2"; }

echo "== D-H ERP SSH rotation check =="
kv PHASE "$PHASE"
kv HOST "$(hostname 2>/dev/null || echo unknown)"
kv HOST_NOW_UTC "$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo unknown)"
kv CONTAINER "$CONTAINER"
kv READ_ONLY 1
echo

# ---------- 0. docker / 容器 ----------
if ! command -v docker >/dev/null 2>&1; then
  check docker FAIL "docker not found"
  kv RESULT BLOCKED
  exit 3
fi
check docker PASS

STATE="$(docker inspect -f '{{.State.Status}}' "$CONTAINER" 2>/dev/null || true)"
if [ -z "$STATE" ]; then
  check container.exists FAIL "container not found"
  kv RESULT BLOCKED
  exit 3
fi
kv CONTAINER_STATE "$STATE"
[ "$STATE" = "running" ] && check container.state PASS || check container.state FAIL "state=$STATE"

STARTED_AT="$(docker inspect -f '{{.State.StartedAt}}' "$CONTAINER" 2>/dev/null || true)"
RESTARTS="$(docker inspect -f '{{.RestartCount}}' "$CONTAINER" 2>/dev/null || true)"
kv CONTAINER_STARTED_AT "$STARTED_AT"
kv CONTAINER_RESTART_COUNT "$RESTARTS"

if [ -n "$EXPECT_STARTED" ]; then
  if [ "$STARTED_AT" = "$EXPECT_STARTED" ]; then
    check verify.container_started_unchanged PASS
  else
    check verify.container_started_unchanged FAIL "expected=$EXPECT_STARTED actual=$STARTED_AT"
  fi
fi

# ---------- 1. 挂载 ----------
MOUNTS="$(docker inspect -f '{{range .Mounts}}{{.Source}}=>{{.Destination}} rw={{.RW}}{{println}}{{end}}' "$CONTAINER" 2>/dev/null || true)"
if printf '%s\n' "$MOUNTS" | grep -q '=>/run/secrets rw=false'; then
  check mount.secrets_ro PASS
else
  check mount.secrets_ro FAIL "expected directory mount /run/secrets ro"
fi

# ---------- 2. 容器 env（不含口令） ----------
env_get() { docker exec "$CONTAINER" sh -c "printf '%s' \"\${$1:-}\"" 2>/dev/null || true; }

ENV_WRITE_BACKEND="$(env_get ERP_WRITE_BACKEND)"
ENV_SECRET_REF="$(env_get ERP_SSH_PASSWORD_SECRET)"
ENV_SSH_HOST="$(env_get ERP_SSH_HOST)"
ENV_SSH_PORT="$(env_get ERP_SSH_PORT)"
ENV_SSH_USER="$(env_get ERP_SSH_USER)"
ENV_PIN="$(env_get ERP_SSH_HOST_KEY_SHA256)"
ENV_ADAPTER_MODE="$(env_get ERP_ADAPTER_MODE)"
ENV_BACKEND="$(env_get ERP_BACKEND)"
SENTINEL="$(docker exec "$CONTAINER" sh -c 'if [ -n "${ERP_SSH_PASSWORD:-}" ]; then echo present; else echo absent; fi' 2>/dev/null || echo unknown)"

kv ENV_ADAPTER_MODE "${ENV_ADAPTER_MODE:-unset}"
kv ENV_BACKEND "${ENV_BACKEND:-unset}"
kv ENV_WRITE_BACKEND "${ENV_WRITE_BACKEND:-unset}"
kv ENV_SECRET_REF "${ENV_SECRET_REF:-unset}"
kv ENV_SSH "${ENV_SSH_HOST:-unset}:${ENV_SSH_PORT:-unset}/${ENV_SSH_USER:-unset}"
kv ENV_HOST_KEY_PIN "${ENV_PIN:-unset}"
kv ENV_PLAINTEXT_SENTINEL "$SENTINEL"

[ "$ENV_WRITE_BACKEND" = "ssh-program" ] && check env.write_backend PASS || check env.write_backend FAIL "expected ssh-program got=${ENV_WRITE_BACKEND:-unset}"
case "$ENV_SECRET_REF" in
  env:*|file:*) check env.secret_ref PASS ;;
  '') check env.secret_ref FAIL "ERP_SSH_PASSWORD_SECRET unset" ;;
  *) check env.secret_ref FAIL "not a SecretRef (plaintext?)" ;;
esac
[ -n "$ENV_SSH_HOST" ] && check env.ssh_host PASS || check env.ssh_host FAIL "unset"
[ -n "$ENV_SSH_USER" ] && check env.ssh_user PASS || check env.ssh_user FAIL "unset"
printf '%s' "$ENV_PIN" | grep -Eq '^(SHA256:[A-Za-z0-9+/]{43}|[0-9a-fA-F]{64})$' \
  && check env.host_key_pin_format PASS || check env.host_key_pin_format FAIL "missing/invalid pin"
case "$ENV_ADAPTER_MODE" in
  real) check env.adapter_mode PASS ;;
  *) check env.adapter_mode WARN "mode=${ENV_ADAPTER_MODE:-unset}" ;;
esac
case "$ENV_BACKEND" in
  oracle-db) check env.backend_oracle PASS ;;
  *) check env.backend_oracle WARN "backend=${ENV_BACKEND:-unset}" ;;
esac
[ "$SENTINEL" = "absent" ] && check env.plaintext_sentinel PASS || check env.plaintext_sentinel FAIL "ERP_SSH_PASSWORD must not be set"

# ---------- 3. .env.prod（只读；只打印非敏感键） ----------
ENV_FILE="$COMPOSE_DIR/.env.prod"
if [ -r "$ENV_FILE" ]; then
  kv ENV_FILE "$ENV_FILE"
  if grep -qE '^ERP_SSH_PASSWORD=' "$ENV_FILE"; then
    check env_file.plaintext_sentinel FAIL "ERP_SSH_PASSWORD present in .env.prod"
  else
    check env_file.plaintext_sentinel PASS
  fi
  for key in ERP_WRITE_BACKEND ERP_SSH_HOST ERP_SSH_PORT ERP_SSH_USER ERP_SSH_PASSWORD_SECRET ERP_SSH_HOST_KEY_SHA256; do
    line="$(grep -E "^${key}=" "$ENV_FILE" | tail -1 || true)"
    kv "ENV_FILE_${key}" "${line#*=}"
  done
else
  check env_file.readable SKIP "cannot read $ENV_FILE"
fi

# ---------- 4. Secret 文件元数据（容器内即为同一文件） ----------
SECRET_STAT="$(docker exec "$CONTAINER" stat -c '%U|%G|%a|%s|%Y|%y' "$SECRET_CONTAINER" 2>/dev/null || true)"
if [ -n "$SECRET_STAT" ]; then
  SEC_OWNER="$(printf '%s' "$SECRET_STAT" | cut -d'|' -f1):$(printf '%s' "$SECRET_STAT" | cut -d'|' -f2)"
  SEC_MODE="$(printf '%s' "$SECRET_STAT" | cut -d'|' -f3)"
  SEC_SIZE="$(printf '%s' "$SECRET_STAT" | cut -d'|' -f4)"
  SEC_MTIME="$(printf '%s' "$SECRET_STAT" | cut -d'|' -f5)"
  SEC_MTIME_HUMAN="$(printf '%s' "$SECRET_STAT" | cut -d'|' -f6)"
  kv SECRET_PATH "$SECRET_CONTAINER"
  kv SECRET_OWNER "$SEC_OWNER"
  kv SECRET_MODE "$SEC_MODE"
  kv SECRET_SIZE_BYTES "$SEC_SIZE"
  kv SECRET_MTIME_EPOCH "$SEC_MTIME"
  kv SECRET_MTIME_UTC "$SEC_MTIME_HUMAN"
  [ "$SEC_MODE" = "600" ] && check secret.mode PASS || check secret.mode FAIL "mode=$SEC_MODE"
  [ "$SEC_OWNER" = "root:root" ] && check secret.owner PASS || check secret.owner FAIL "owner=$SEC_OWNER"
  [ "$SEC_SIZE" -gt 0 ] 2>/dev/null && check secret.size PASS || check secret.size FAIL "empty"

  if [ -n "$SINCE" ]; then
    if [ "$SEC_MTIME" -ge "$SINCE" ] 2>/dev/null; then
      check verify.secret_mtime_since PASS "$SEC_MTIME >= $SINCE"
    else
      check verify.secret_mtime_since FAIL "mtime=$SEC_MTIME < since=$SINCE"
    fi
  elif [ "$PHASE" = "verify" ]; then
    check verify.secret_mtime_since FAIL "verify requires --since <T1_EPOCH>"
  fi
else
  check secret.exists FAIL "not found in container: $SECRET_CONTAINER"
fi

SEC_SHA="$(docker exec "$CONTAINER" sha256sum "$SECRET_CONTAINER" 2>/dev/null | awk '{print $1}' || true)"
if [ -n "$SEC_SHA" ]; then
  SEC_SHA12="$(printf '%s' "$SEC_SHA" | cut -c1-12)"
  kv SECRET_SHA256_PREFIX "$SEC_SHA12"
  if [ -n "$EXPECT_SHA" ]; then
    EXP_SHA12="$(printf '%s' "$EXPECT_SHA" | cut -c1-12 | tr 'A-F' 'a-f')"
    if [ "$SEC_SHA12" = "$EXP_SHA12" ]; then
      check verify.secret_hash_match PASS
    else
      check verify.secret_hash_match FAIL "expected=$EXP_SHA12 actual=$SEC_SHA12"
    fi
  fi
else
  check secret.hash FAIL "sha256sum unavailable"
fi

# 宿主侧元数据（可选，仅当路径可读；容器内为准）
if [ -e "$SECRET_HOST" ]; then
  HOST_STAT="$(stat -c '%U|%G|%a|%s|%Y' "$SECRET_HOST" 2>/dev/null || true)"
  [ -n "$HOST_STAT" ] && kv SECRET_HOST_STAT "$HOST_STAT"
fi

# ---------- 5. 容器内生产模块：配置/Secret 解析/连通/SSH/Oracle ----------
NODE_OUT="$(
  docker exec -i \
    -e D_H_WONO="$WORK_ORDER" \
    -e D_H_DO_SSH="$DO_SSH" \
    -e D_H_DO_READ="$DO_READ" \
    "$CONTAINER" node --input-type=module - <<'NODE' 2>&1
import { readFileSync } from 'node:fs';
import net from 'node:net';
import { loadErpWriteBackendSettings, parseSshCredentialPayload } from '/app/dist/integrations/erp-ssh-config.js';
import { createSsh2ProgramClient } from '/app/dist/integrations/erp-ssh-program.js';
import { createErpAdapter } from '/app/dist/integrations/erp-adapter.js';
import { createDefaultSecretResolver } from '/app/dist/integrations/erp-secret.js';

const out = (k, v) => console.log(`${k}=${v}`);
const reasonOf = (e) => (e && (e.reasonCode || e.code)) || 'UNKNOWN';

try {
  let settings = null;
  try {
    settings = loadErpWriteBackendSettings(process.env);
  } catch (e) {
    out('NODE_CONFIG_ERROR', reasonOf(e));
  }

  if (settings) {
    out('NODE_WRITE_BACKEND', settings.writeBackend);
    out('NODE_SSH_HOST', settings.ssh.host);
    out('NODE_SSH_PORT', settings.ssh.port);
    out('NODE_SSH_USER', settings.ssh.user);
    out('NODE_SSH_REF', settings.ssh.password ? `${settings.ssh.password.scheme}:${settings.ssh.password.name}` : 'none');
    out('NODE_SSH_PIN', settings.ssh.hostKeySha256 || 'unpinned');

    // Secret 内容只解析、不输出（只输出布尔与 user 一致性）。
    const ref = settings.ssh.password;
    if (ref && ref.scheme === 'file') {
      try {
        const raw = readFileSync(ref.name, 'utf8');
        out('NODE_SECRET_READABLE', 1);
        try {
          const payload = parseSshCredentialPayload(raw, settings.ssh.user);
          out('NODE_SECRET_VALID', 1);
          out('NODE_SECRET_USER_OK', payload.user === settings.ssh.user ? 1 : 0);
          out('NODE_SECRET_PASSWORD_PRESENT', payload.password.length > 0 ? 1 : 0);
        } catch (e) {
          out('NODE_SECRET_VALID', 0);
          out('NODE_SECRET_ERROR', reasonOf(e));
        }
      } catch {
        out('NODE_SECRET_READABLE', 0);
      }
    } else if (ref && ref.scheme === 'env') {
      out('NODE_SECRET_SCHEME', 'env');
    }

    // TCP 22（只连接，不认证）。
    await new Promise((resolve) => {
      const sock = net.connect({ host: settings.ssh.host, port: settings.ssh.port });
      sock.setTimeout(5000);
      const done = (ok) => {
        out('NODE_TCP', ok ? 1 : 0);
        try { sock.destroy(); } catch {}
        resolve();
      };
      sock.once('connect', () => done(true));
      sock.once('timeout', () => done(false));
      sock.once('error', () => done(false));
    });

    // SSH 只读命令（生产模块；口令只在进程内）。
    if (process.env.D_H_DO_SSH === '1') {
      const client = createSsh2ProgramClient({
        settings: settings.ssh,
        secretResolver: createDefaultSecretResolver({ env: process.env, baseDir: '/app' }),
      });
      try {
        const r = await client.exec(
          'hostname; . /u1/usr/profile/profile.topprod >/dev/null 2>&1; command -v fglrun',
          { timeoutMs: 20000 },
        );
        const lines = String(r.stdout || '').trim().split(/\r?\n/);
        out('NODE_SSH_EXIT', r.exitCode === null ? 'null' : r.exitCode);
        out('NODE_SSH_OK', r.exitCode === 0 ? 1 : 0);
        out('NODE_SSH_HOSTNAME', lines[0] || '');
        out('NODE_SSH_FGLRUN', lines.some((l) => l.endsWith('/fglrun')) ? 1 : 0);
      } catch (e) {
        out('NODE_SSH_OK', 0);
        out('NODE_SSH_REASON', reasonOf(e));
      } finally {
        client.close();
      }
    }
  }

  // Oracle 读回归（与本口令无关；证明读工具后端仍可用）。
  if (process.env.D_H_DO_READ === '1') {
    let adapter = null;
    try {
      adapter = createErpAdapter({ env: process.env });
      out('NODE_MODE', adapter.mode);
      out('NODE_BACKEND', adapter.backend);
      const cv = adapter.configView || {};
      out('NODE_WRITE_MODE', cv.writeMode || 'none');
      try {
        const r = await adapter.client.getWorkOrder(process.env.D_H_WONO);
        out('NODE_ORACLE_READ', 'ok');
        out('NODE_ORACLE_FOUND', 1);
        out('NODE_ORACLE_STATUS', r.workOrder.status);
      } catch (e) {
        if (e && e.code === 'ERP_NOT_FOUND') {
          out('NODE_ORACLE_READ', 'ok');
          out('NODE_ORACLE_FOUND', 0);
        } else {
          out('NODE_ORACLE_READ', 'error');
          out('NODE_ORACLE_CODE', reasonOf(e));
        }
      }
    } catch (e) {
      out('NODE_ORACLE_READ', 'error');
      out('NODE_ADAPTER_ERROR', reasonOf(e));
    } finally {
      if (adapter) await adapter.close().catch(() => {});
    }
  }
} catch (e) {
  out('NODE_FATAL', reasonOf(e));
}
NODE
)"
NODE_RC=$?

printf '%s\n' "$NODE_OUT" | grep -E '^NODE_' || true

node_has() { printf '%s\n' "$NODE_OUT" | grep -qE "^$1=" ; }
node_val() { printf '%s\n' "$NODE_OUT" | sed -n "s/^$1=//p" | tail -1; }

if [ "$NODE_RC" -ne 0 ] || node_has NODE_FATAL; then
  check node.probe FAIL "container module probe failed"
else
  check node.probe PASS
  [ "$(node_val NODE_SECRET_VALID)" = "1" ] && check secret.json_valid PASS || check secret.json_valid FAIL "cannot parse SecretRef payload"
  [ "$(node_val NODE_SECRET_USER_OK)" = "1" ] && check secret.user_match PASS || check secret.user_match FAIL "payload user != ERP_SSH_USER"
  [ "$(node_val NODE_TCP)" = "1" ] && check tcp.reachable PASS || check tcp.reachable FAIL "ERP host:port unreachable from governance"
  if [ "$DO_SSH" = "1" ]; then
    [ "$(node_val NODE_SSH_OK)" = "1" ] && check ssh.probe PASS || check ssh.probe FAIL "reason=$(node_val NODE_SSH_REASON)"
  else
    check ssh.probe SKIP "--no-ssh-probe"
  fi
  if [ "$DO_READ" = "1" ]; then
    [ "$(node_val NODE_ORACLE_READ)" = "ok" ] && check oracle.read PASS || check oracle.read FAIL "code=$(node_val NODE_ORACLE_CODE) $(node_val NODE_ADAPTER_ERROR)"
  else
    check oracle.read SKIP "--no-read-probe"
  fi
fi

# ---------- 6. 主机密钥 pin 与实测指纹比对（只读，不影响生产） ----------
if command -v ssh-keyscan >/dev/null 2>&1 && command -v ssh-keygen >/dev/null 2>&1 && [ -n "$ENV_SSH_HOST" ]; then
  SCAN_FP="$(timeout 20 ssh-keyscan -T 10 -t rsa "$ENV_SSH_HOST" 2>/dev/null | ssh-keygen -lf - -E sha256 2>/dev/null | awk '{print $2}' | head -1 || true)"
  if [ -n "$SCAN_FP" ]; then
    kv HOST_KEY_OBSERVED "$SCAN_FP"
    if [ "$SCAN_FP" = "$ENV_PIN" ]; then
      check host_key.pin_match PASS
    else
      check host_key.pin_match FAIL "pin mismatch (expected=$ENV_PIN observed=$SCAN_FP)"
    fi
  else
    check host_key.pin_match SKIP "ssh-keyscan unavailable/blocked"
  fi
else
  check host_key.pin_match SKIP "ssh-keyscan/ssh-keygen not installed"
fi

# ---------- 7. 旧口令失效确认（可选；默认不启用） ----------
if [ -n "$OLD_SECRET" ]; then
  if [ "$PHASE" != "verify" ]; then
    check old_secret.rejected SKIP "--old-secret only valid with --phase verify"
  elif [ ! -e "$OLD_SECRET" ]; then
    check old_secret.rejected FAIL "backup not found: $OLD_SECRET"
  else
    echo "WARN: attempting ONE auth with the old credential; failed logins may lock the ERP account." >&2
    read_old() {
      if [ -r "$OLD_SECRET" ]; then cat "$OLD_SECRET"; else $SUDO_CMD cat "$OLD_SECRET"; fi
    }
    OLD_RAW="$(read_old 2>/dev/null || true)"
    if [ -z "$OLD_RAW" ]; then
      check old_secret.rejected SKIP "cannot read backup (use sudo-capable shell)"
    else
      OLD_B64="$(printf '%s' "$OLD_RAW" | base64 -w0 2>/dev/null || printf '%s' "$OLD_RAW" | base64 | tr -d '\n')"
      unset OLD_RAW
      OLD_OUT="$(docker exec -i "$CONTAINER" node --input-type=module - <<NODE 2>&1
import { loadErpWriteBackendSettings } from '/app/dist/integrations/erp-ssh-config.js';
import { createSsh2ProgramClient } from '/app/dist/integrations/erp-ssh-program.js';
const settings = loadErpWriteBackendSettings(process.env);
const raw = Buffer.from('${OLD_B64}', 'base64').toString('utf8');
const client = createSsh2ProgramClient({
  settings: settings.ssh,
  secretResolver: { async resolve() { return raw; } },
});
try {
  await client.exec('true', { timeoutMs: 15000 });
  console.log('OLD_SECRET_ACCEPTED=1');
} catch (e) {
  console.log('OLD_SECRET_ACCEPTED=0');
  console.log('OLD_SECRET_REASON=' + ((e && e.reasonCode) || 'UNKNOWN'));
} finally {
  client.close();
}
NODE
)"
      unset OLD_B64
      printf '%s\n' "$OLD_OUT" | grep -E '^OLD_SECRET_' || true
      if printf '%s\n' "$OLD_OUT" | grep -q '^OLD_SECRET_ACCEPTED=1'; then
        check old_secret.rejected FAIL "old credential still accepted"
      elif printf '%s\n' "$OLD_OUT" | grep -q '^OLD_SECRET_REASON=AUTH_FAILED'; then
        check old_secret.rejected PASS
      else
        check old_secret.rejected FAIL "inconclusive: $(printf '%s\n' "$OLD_OUT" | grep '^OLD_SECRET_REASON=' || true)"
      fi
    fi
  fi
elif [ "$PHASE" = "verify" ]; then
  check old_secret.rejected SKIP "not requested (prefer ERP admin confirmation)"
fi

# ---------- 8. 汇总 ----------
echo
kv SUMMARY_PASS "$PASS_N"
kv SUMMARY_FAIL "$FAIL_N"
kv SUMMARY_WARN "$WARN_N"
kv SUMMARY_SKIP "$SKIP_N"
kv RESULT "$RESULT"
if [ "$RESULT" = "PASS" ]; then
  echo "OK: read-only checks passed (no changes were made)."
  exit 0
fi
echo "FAIL: see CHECK[...]=FAIL above; do not rotate/continue until fixed." >&2
exit 1
