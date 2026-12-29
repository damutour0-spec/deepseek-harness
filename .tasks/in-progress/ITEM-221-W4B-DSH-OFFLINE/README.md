# ITEM-221 Wave 4 W4-B Offline Test Scaffold (NOT RUN)

- **Approval Ref**: `Owner-2026-12-29T01:03CST-DA-item257-e4005-W4B-F5-F7` (F5 offline test scaffold & docs PR ONLY;承接 item 255 `e3957` F1–F4 & item 253 proposal `c721550f…`).
- **Unauthorized / NOT RUN**: PR merge, `W4B-R1` freeze, new E-00, host/SSH/production execution, image build/pull/push, independent 3h LAB window (`F6` deferred), and any Wave 3 action/cleanup.
- **Authoritative Ops & Root-Cause Report**: [`docs/ops/item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md`](../../../docs/ops/item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md).

## Offline Verification Commands

```bash
node .tasks/in-progress/ITEM-221-W4B-DSH-OFFLINE/verify-w4b-offline.mjs
node --test governance/test/item221-w4b-offline-scaffold.test.mjs
```

## Key Contents

- `w4b-provenance-lock.json` — Machine-readable F1–F4 + AC-1 provenance lock (43d4638d image pin, 830ec81c rollback anchor, Node `v22.23.5`, DSH `0.2.2-rc.1` `ad21968a…`, 3 Linux native optional addons, 80,408 B report anchor, old RUN/PREP triple anchors, superseded Stage 1 authoritative hash index).
- `w4b-contracts.mjs` — Pure offline contract & strict assertion evaluators (including F3 strict non-null 6-field `runtimeActor` and `erp_audit_event` hash-chain verifier with zero relaxation).
- `verify-w4b-offline.mjs` — Pure offline scaffold verifier (refuses `--run`/`--execute`/`--build`/`--freeze`/`--merge` with exit code 2).
- `scripts/` — Generalized `w4b-dsh-harness.mjs`, `w4b-compat-probe.mjs`, `w4b-redaction-scan.mjs`, `w4b-build-summary.mjs`, `w4b-gen-pki.mjs`, `w4b-openai-stub.mjs`.
- `w4b-run.sh`, `w4b-cleanup.sh`, `w4b-local-redaction-scan.sh`, `w4b-prestart-wrapper.sh` — Offline-prepared formal window scripts (NOT RUN; require approved new E-00 before any future F6 window). All runtime secrets, passwords, private keys, JWT secrets, password-bearing `DATABASE_URL`/`W4B_PG_ADMIN_URL`, and `W4B_ERP_DB_CONNECT_STRING` are **never** passed via `docker run -e KEY=value` or CLI argv; instead `w4b-run.sh` writes `0600` ephemeral `--env-file` files inside `0700` isolated directories (`work/ephemeral-env/` and `.w4b-scan-env.XXXXXX/`), immediately unlinks each file after container exit, `unset`s in-memory secret variables after the final host scan, and records sanitized teardown proof (`ephemeralEnvFilesResidual: 0`, `secretsPassedViaArgv: false`). `ALTER ROLE eaagp_app ... PASSWORD` is piped via stdin only into isolated PG16 running with `log_statement=none`.
- `templates/` & `evidence-schema/` — Placeholder-only compose/env/prestart templates (zero secrets, zero `erp-ssh.json`, isolated PG16 `log_statement=none`) and strict JSON schemas.
