# Controlled node deployment scripts (item 117 / S0-3)

Status: **PENDING A/C REVIEW — 2026-12-26 A/C review fixes applied**
DRAFT / OFFLINE PREPARATION — **NOT EXECUTED**. These files are controlled
repository copies prepared in item 117 phase 1 for A/C review. No node or
production operation was performed with them. Track 1 review "needs fixes"
items (CLI `summary.version`, pre-backup stop order, backup ACL, mandatory
frozen identity, rollback config verification, XML/legacy pre-checks) are
addressed in PR #183 and remain subject to A/C re-review.

## Why these copies exist

The S0-3 root-cause investigation (see the item 117 S0 read-only evidence
`S0-investigation-20261226/03-bundles-eol-analysis.md`) found that the script
actually executed on `node.win.1` (`C:\eaagp\b-1-node-upgrade.ps1`, not kept
in this repository) only ran `robocopy` on `node-agent` and never copied
`bundles`. The installation therefore retained older LF bundles while the
package/MANIFEST recorded CRLF bytes, and the deployment missed the two
non-manifest files under `bundles/*/test/`.

The packaged copies under `node-agent/` (`install-resident-task.cmd`,
`install-system-task.cmd`) belong to the frozen source payload for commit
`ed05033a66843f471a412734c3a085280289a6af`. They are intentionally left
unchanged so the LF re-freeze payload stays byte-identical after EOL
normalization; they are superseded by the controlled files here.

## Controlled file SHA256 (to verify before any delivery/use)

| File | SHA256 |
|---|---|
| `b-1-node-upgrade.ps1` | `d09fa08ce9df626505b9e2c6fc98c040f60cdd36ca69e63cbfe1563bf6cbd6ba` |
| `install-system-task.cmd` | `901e1271bdaaf80b871341e8e78ac1e9d168c545e9359ae800dd52ce1f41fb10` |
| `install-resident-task.cmd` | `cc0b064b60c62ed96479897700c270f2c5eee3983454dc866ac2b2ae141f43e7` |
| `tasks/MfgDshNodeAgentSystem.xml` | `e53fd67e362d6201513ea7e42bbdd5984e581de8711c622bc58a47f2c291ac3c` |

This table excludes `README.md`; its hash is recorded in the PR/report evidence.

## Approved frozen identities (C1 LF re-freeze)

| Version | Frozen source | Files | Zip size (B) | Zip SHA256 |
|---|---|---|---|---|
| `1.0.0-p1-26-item117-lf1` | `ed05033a66843f471a412734c3a085280289a6af` | 72 | 211043 | `782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0` |
| `1.0.0-p1-25-b1-lf1` | `00dc6248a4fbf95118be20725e2688b982a9b3e0` | 72 | 206373 | `c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630` |

`b-1-node-upgrade.ps1` requires all four identity arguments on every upgrade
run (dry-run and `-Apply`): `-ExpectedVersion`, `-ExpectedFileCount`,
`-ExpectedZipSha256`, `-ZipPath`. Missing, unapproved, size-mismatched or
hash-mismatched values fail before stopping the task or creating a backup.
The two identities above are hardcoded in the script; any other version or
hash is rejected (`MISSING_FROZEN_IDENTITY_INPUTS`, `UNAPPROVED_FROZEN_VERSION`,
`FROZEN_FILE_COUNT_MISMATCH`, `FROZEN_ZIP_SHA256_NOT_APPROVED`,
`ZIP_SIZE_MISMATCH`, `ZIP_SHA256_MISMATCH`).

## Files

| File | Purpose | Status |
|---|---|---|
| `b-1-node-upgrade.ps1` | Controlled node package upgrade script (reconstructed from S0 evidence) | DRAFT / **NOT EXECUTED** / PENDING A/C REVIEW |
| `tasks/MfgDshNodeAgentSystem.xml` | Canonical SYSTEM task XML reconstructed from the S0 exported XML (`02-tasks-detail.txt`) | RECONSTRUCTED / PENDING A/C REVIEW |
| `install-system-task.cmd` | Backs up existing System task XML, checks legacy Resident task, registers `MfgDshNodeAgentSystem` from exported XML (`schtasks /Create /XML`); requires explicit `/INSTALL` | RECONSTRUCTED / **NOT EXECUTED** / PENDING A/C REVIEW |
| `install-resident-task.cmd` | Legacy `MfgDshNodeAgentResident` tombstone; refuses to run (exit 1) | LEGACY / DO NOT RUN |

The XML was exported as UTF-16 during the S0 read-only investigation and is
stored here as UTF-8 for review; task content is unchanged from the export
(no user name appears in the System task export).

## `b-1-node-upgrade.ps1` behavior (default = dry-run)

Run with `-Apply` only after A/C review and explicit maintenance authorization.
Without `-Apply` the script performs read-only preflight and changes nothing.

Required behavior covered:

1. Requires the approved frozen identity (`-ExpectedVersion`,
   `-ExpectedFileCount 72`, `-ExpectedZipSha256`, `-ZipPath`) and verifies the
   zip size and SHA256 before any stop/backup/modify step.
2. Validates the extracted payload against `MANIFEST.json` (schema, file
   count, `payloadDigest`, and per-file raw size + sha256) before changing
   anything.
3. **Stops the scheduled task and confirms no `resident.mjs` / `node-agent.mjs`
   process is running before creating the backup**; if the early stop/quiesce
   fails, it aborts before any backup or file change and (best effort) restarts
   the previously running task to restore the original state.
4. Copies **both** `node-agent` and `bundles` from `-ExtractRoot` (raw bytes
   from the extracted package).
5. Never overwrites or deletes `config.env` / `resident.env`; compares their
   sha256 before/after and fails on any change.
6. Enforces LF payload with builder-aligned EOL rules: CRLF and lone CR both
   fail, and binary detection matches the builder (NUL byte or invalid UTF-8)
   unless `-AllowCrlf` is explicitly passed with A/C approval.
7. Backs up `node-agent`, `bundles`, `config.env` and `resident.env` to
   `<InstallRoot>\backups\item117-b1-node-upgrade-<stamp>\`, records tree
   digests in `backup-info.json` and a rollback record/command in
   `ROLLBACK.txt` (rollback command uses the actual script path
   `$PSCommandPath`).
8. **Restricts and verifies backup directory ACL** (`inheritance:r`; only
   SYSTEM `S-1-5-18`, Administrators `S-1-5-32-544`, and the current ops user
   SID allowed; recursive verification) and records `backup-acl.txt`; ACL
   failure fails closed and removes the incomplete backup.
9. Cleans the two known non-manifest legacy bundle files
   `bundles/artifact-skill-provider/test/provider.test.mjs` and
   `bundles/ontology-provider/test/provider.test.mjs` (after backup); any
   other unexpected bundle file fails closed.
10. Handles existing non-manifest runtime files in `node-agent` with an
    explicit allowlist (`config.env`, `resident.env`, `artifacts/`,
    `.runtime/`, `node_modules/` by default); non-allowlisted extras are
    cleaned after backup.
11. Validates the installed tree 72/72 raw (size + sha256) and LF before
    starting the task; automatic rollback stops the task, confirms no process,
    restores both directories and both config files, verifies restored tree
    digests **and** restored `config.env`/`resident.env` sha256 against
    `backup-info.json`, then restarts the task unless `-SkipTaskStart`.
12. `-SkipTaskStop` is for already-quiesced hosts; it still requires no
    resident/node-agent process before backup and emits explicit safety
    warnings before apply/auto-rollback.
13. `ResidentEnv` default precedence: `-ResidentEnv` parameter, then
    `RESIDENT_CONFIG` (Process, then Machine environment), then
    `<InstallRoot>\secrets\resident.env`. Only the path/key name is used; no
    config values are printed.

Examples (documentation only; NOT RUN in phase 1):

```powershell
# Dry-run preflight (identity arguments are mandatory)
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\ops\item117-<stamp>\b-1-node-upgrade.ps1 `
  -ExtractRoot C:\eaagp\nodepkg-1.0.0-p1-26-item117-lf1 `
  -ZipPath C:\eaagp\eaagp-node-pkg-1.0.0-p1-26-item117-lf1.zip `
  -ExpectedVersion 1.0.0-p1-26-item117-lf1 -ExpectedFileCount 72 `
  -ExpectedZipSha256 782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0

# Apply after authorization (same identity arguments + -Apply)
# ... -Apply

# Restore a recorded backup (script path is the one recorded in ROLLBACK.txt)
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\ops\item117-<stamp>\b-1-node-upgrade.ps1 `
  -Rollback -Apply -BackupDir C:\eaagp\backups\item117-b1-node-upgrade-<stamp>
```

## Delivery to node (documentation only — NOT RUN)

No copy to `node.win.1` was performed in phase 1. After A/C review and
authorization, B/ops may deliver the controlled directory by an approved
out-of-band channel:

1. Copy the `deploy/node/` tree to a restricted ops location on the node, e.g.
   `C:\eaagp\ops\item117-<stamp>\` (do not overwrite packaged
   `C:\eaagp\node-agent\install-*.cmd`).
2. Restrict the ops directory and files with `icacls`: remove inheritance
   (`/inheritance:r`) and allow FullControl only to SYSTEM, Administrators and
   the designated ops account; verify with `icacls` / `Get-Acl` and record the
   output in the maintenance evidence (no Users/Authenticated Users access).
3. Verify the controlled files against the SHA256 table above (and the PR
   evidence hashes) before use; fail closed on mismatch.
4. Deliver the approved LF1 zip and its extracted package into a controlled
   staging path; verify the zip SHA256/size and `MANIFEST.json` against the
   approved identity before preflight.
5. Run the dry-run preflight first, record output (`FROZEN_IDENTITY_OK`,
   `EXTRACT_MANIFEST_RAW_MATCH=72/72`, `EOL_STATS ... loneCr=0`, exit 0), and
   have A/C witness; only then proceed in the authorized window.
6. Keep `backup-info.json`, `ROLLBACK.txt`, `backup-acl.txt`, `backup-*` and
   old packages until Owner/A/C close the window.

## Pre-window isolated dry-run and rollback drill (documentation only — NOT RUN)

Perform only on an isolated test host/copy (never the production node, never
with production config values), and only after A/C review:

1. **Isolated dry-run**: create an isolated root such as
   `C:\eaagp-lab\item117-dryrun\` with copies of `node-agent`, `bundles`,
   `secrets\resident.env` and `node-agent\config.env`; expand the approved LF1
   zip to `extract\`. Run `b-1-node-upgrade.ps1` with `-InstallRoot
   C:\eaagp-lab\item117-dryrun -ExtractRoot ...\extract -ZipPath <approved zip>
   -ExpectedVersion <approved> -ExpectedFileCount 72 -ExpectedZipSha256
   <approved>` **without `-Apply`**. Expect identity/preflight pass and zero
   file changes (no backup directory created).
2. **Isolated rollback drill**: on a separate isolated copy only, run the
   script with `-Apply -SkipTaskStop -SkipTaskStart` (no resident process on
   the isolated host), then run `-Rollback -Apply -BackupDir <backup>
   -SkipTaskStop -SkipTaskStart`; expect `ROLLBACK_CONFIG_SHA256_VERIFIED=True`,
   tree digests/config sha restored, and backup ACL `inheritance:r` only allowed
   SIDs. Do not run this drill on `node.win.1` or with production configs.
3. **Install-system task drill**: do not run `install-system-task.cmd` during
   phase 1; in a future authorized isolated test, verify it blocks on an
   existing non-Disabled legacy Resident task and writes the pre-overwrite
   backup XML under `C:\eaagp\backups\item117-system-task-<stamp>\` before
   `/F` replacement.

These drill steps are **NOT RUN** in phase 1.

## Legacy packaged `node-agent/install-*.cmd` risk (FORBIDDEN)

The packaged copies under `node-agent/` remain in the frozen `ed05033` payload
only for byte-identity of the LF1 package and **must not be run**:

- `node-agent/install-resident-task.cmd` registers the legacy
  `MfgDshNodeAgentResident` current-user ONLOGON task (default 72h limit,
  battery stop, no restart) — do not run or reinstall.
- `node-agent/install-system-task.cmd` uses `schtasks /Create /SC ONSTART`
  without the exported XML's `PT0S` / `RestartOnFailure` / `MultipleInstances`
  settings — do not run; use `deploy/node/install-system-task.cmd /INSTALL`
  after A/C review and authorization.

Track 2 documentation (PR #177) should repeat this legacy-risk warning.

## Static validation (phase 1)

- PowerShell parser: `deploy/node/b-1-node-upgrade.ps1` parses with **0 errors**
  (6467 tokens).
- PSScriptAnalyzer: **NOT AVAILABLE** in this offline environment (module absent).
- `tasks/MfgDshNodeAgentSystem.xml`: well-formed XML, root `Task version="1.3"`.
- Scripts were **not executed**; no node/production writes occurred.
- Static/deployment tests: `node --test deploy/test/node-scripts.test.mjs`
  (and the full new-test command) pass; no node execution is performed by the
  tests.
