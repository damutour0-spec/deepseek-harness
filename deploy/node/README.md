# Controlled node deployment scripts (item 117 / S0-3)

Status: **2A-1(b) isolated drill PASS 31/31 at the recorded PR #183 head; A/C 2A-1(b) review was PASS WITH OBSERVATIONS and witness of the new seal is PENDING. 2A-2 has not started.**
DRAFT / OFFLINE PREPARATION. These files are controlled repository copies.
No node or production operation was performed with them. The phase 2A-1(b)
isolated drill ran only under
`C:\Users\刘国良\AppData\Local\Temp\item117-phase2a-1b-drill-r2`.
The earlier FAIL directory
`C:\Users\刘国良\AppData\Local\Temp\item117-phase2a-1b-drill`
is unchanged (REPORT.md sha256
`ea230e971d3c83a644d57e38ba7f4c5263109d0fac06280d00b1197807cd223a`).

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
| `b-1-node-upgrade.ps1` | `4335bb2dbfdc0b5f9555c6de1767adf453a7cff5531d567f9989cd8c0c5a6abd` |
| `install-system-task.cmd` | `ec7864001318dd15d3636b13c9eeceee715e697c7721b1481652b52ca7b727c2` |
| `install-resident-task.cmd` | `cc0b064b60c62ed96479897700c270f2c5eee3983454dc866ac2b2ae141f43e7` |
| `tasks/MfgDshNodeAgentSystem.xml` | `e53fd67e362d6201513ea7e42bbdd5984e581de8711c622bc58a47f2c291ac3c` |

This table excludes `README.md`; its hash is recorded in the PR/report evidence.

## Approved frozen identities (C1 LF re-freeze)

| Version | Frozen source | Files | Zip size (B) | Zip SHA256 |
|---|---|---|---|---|
| `1.0.0-p1-26-item117-lf1` | `ed05033a66843f471a412734c3a085280289a6af` | 72 | 211043 | `782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0` |
| `1.0.0-p1-25-b1-lf1` | `00dc6248a4fbf95118be20725e2688b982a9b3e0` | 72 | 206373 | `c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630` |

Under `-Role MaintenanceBaselineOnly` the target row is a forbidden identity.
The script rejects it with `BASELINE_ONLY_VERSION_REJECTED` before the
approved-identity table can accept it. The row stays in this table so the
forbidden package can be named. It is not an accepted upgrade role.

Additional hardcoded identity fields in `b-1-node-upgrade.ps1`:

- target `1.0.0-p1-26-item117-lf1`: `payloadDigest = sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8`; embedded `MANIFEST.json` size `13909` / sha256 `6a0afaae1dc3eb8c6e264cd10c8a0ae9395eeaad9c0d0884ed1ec0a1efd62e71`;
- baseline `1.0.0-p1-25-b1-lf1`: `payloadDigest = sha256:8c2844f7d494978bd8542b929a5f1d7e62e123bfbd15adec67fcc38c2c63443d`; embedded `MANIFEST.json` size `13904` / sha256 `42c6fca1b922aca0adb708b55a28139a82617ea68868cd8f29b85cd75e5feb16`.

`b-1-node-upgrade.ps1` requires `-Role MaintenanceBaselineOnly` on dry-run,
`-Apply`, and `-Rollback`. The comparison is case-sensitive (`-cne`). A
missing role is `ROLE_REQUIRED`. Any other role, including a different case
or a future target-upgrade name, is `ROLE_REJECTED`. In that role the only
accepted `-ExpectedVersion` is `1.0.0-p1-25-b1-lf1`, also case-sensitive.
Passing the target version or zip sha256 fails with
`BASELINE_ONLY_VERSION_REJECTED` before any task stop or backup. The script
also requires `-ExpectedFileCount`, `-ExpectedZipSha256`, and `-ZipPath`.
Missing, size-mismatched, or hash-mismatched values fail closed
(`MISSING_FROZEN_IDENTITY_INPUTS`, `FROZEN_FILE_COUNT_MISMATCH`,
`FROZEN_ZIP_SHA256_NOT_APPROVED`, `ZIP_SIZE_MISMATCH`,
`ZIP_SHA256_MISMATCH`). A sibling manifest next to the zip must match the
baseline sibling size and sha256
(`BASELINE_ONLY_SIBLING_MANIFEST_SIZE`,
`BASELINE_ONLY_SIBLING_MANIFEST_SHA256`). Rollback of a non-baseline
backup is `BASELINE_ONLY_ROLLBACK_REJECTED`. A backup whose
`manifestPayloadDigest` is missing is
`BASELINE_ONLY_ROLLBACK_DIGEST_MISSING`.

## Files

| File | Purpose | Status |
|---|---|---|
| `b-1-node-upgrade.ps1` | Controlled node package upgrade script (reconstructed from S0 evidence) | DRAFT / isolated 2A-1(b) drill only / A/C witness PENDING |
| `tasks/MfgDshNodeAgentSystem.xml` | Canonical SYSTEM task XML reconstructed from the S0 exported XML (`02-tasks-detail.txt`) | RECONSTRUCTED / PENDING A/C REVIEW |
| `install-system-task.cmd` | Backs up existing System task XML, checks legacy Resident task, registers `MfgDshNodeAgentSystem` from exported XML (`schtasks /Create /XML`); requires explicit `/INSTALL` + Administrator role via `WindowsPrincipal.IsInRole` | RECONSTRUCTED / **NOT EXECUTED** / PENDING A/C REVIEW |
| `install-resident-task.cmd` | Legacy `MfgDshNodeAgentResident` tombstone; refuses to run (exit 1) | LEGACY / DO NOT RUN |

The XML was exported as UTF-16 during the S0 read-only investigation and is
stored here as UTF-8 for review; task content is unchanged from the export
(no user name appears in the System task export).

## `b-1-node-upgrade.ps1` behavior (default = dry-run)

Run with `-Apply` only after A/C review and explicit maintenance authorization.
Without `-Apply` the script performs read-only preflight and changes nothing.

Required behavior covered:

1. Requires `-Role MaintenanceBaselineOnly`. A missing, unknown, or forged
   role fails closed (`ROLE_REQUIRED`, `ROLE_REJECTED`). In this role the
   only accepted identity is the baseline package `1.0.0-p1-25-b1-lf1`
   (72 files, zip sha256 `c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630`,
   payloadDigest `sha256:8c2844f7d494978bd8542b929a5f1d7e62e123bfbd15adec67fcc38c2c63443d`,
   embedded manifest `42c6fca1b922aca0adb708b55a28139a82617ea68868cd8f29b85cd75e5feb16` /
   13904 bytes, sibling manifest `b97fffeb4f6ee1c2ed21871cb36d3f0aba1382b5f5b261aa0c5f36d664073e3b` /
   14078 bytes when that sibling file is present beside the zip). The target
   package `1.0.0-p1-26-item117-lf1` / `782963ab…` is rejected
   (`BASELINE_ONLY_VERSION_REJECTED`) even if those values are passed as
   `-ExpectedVersion` and `-ExpectedZipSha256`. Dry-run, `-Apply`, and
   `-Rollback` all require this role. A target-upgrade role is not
   implemented and would need a separate authorization and commit. The
   script also requires `-ExpectedFileCount 72`, `-ExpectedZipSha256`, and
   `-ZipPath`, and verifies zip size and SHA256 before any stop, backup, or
   modify step.
2. Validates the extracted payload against `MANIFEST.json` (schema, file
   count, `payloadDigest`, and per-file raw size + sha256) **and ties
   `ExtractRoot` to the approved `ZipPath`**: it verifies the extracted
   `MANIFEST.json` size/sha256 against the approved embedded manifest, reads
   the internal `MANIFEST.json` from the approved zip, requires exact byte
   equality with the extracted manifest, verifies `payloadDigest` equals the
   approved value, and verifies every zip payload entry raw size/sha256 and
   entry list against that manifest (`ZIP_PAYLOAD_RAW_MATCH=72/72`). A
   decoupled/corrupted `ExtractRoot` manifest/payload fails closed before any
   stop/backup/modify step.
3. **Stops the scheduled task and confirms no `resident.mjs` / `node-agent.mjs`
   process is running before creating the backup**; if the early stop/quiesce
   fails, it aborts before any backup or file change and (best effort) restarts
   the previously running task to restore the original state. The pre-backup
   directory tree-manifest capture is inside the guarded backup try block, so a
   failure there also triggers the abort/restore-task path
   (`UPGRADE_ABORTED_BEFORE_MODIFY`, `TASK_RESTORE_AFTER_BACKUP_FAILURE`) with
   no program/config file modification.
4. Copies **both** `node-agent` and `bundles` from `-ExtractRoot` (raw bytes
   from the extracted package).
5. Never overwrites or deletes `config.env` / `resident.env`; compares their
   sha256 before/after and fails on any change.
6. Enforces LF payload with builder-aligned EOL rules: CRLF and lone CR both
   fail, and binary detection matches the builder (NUL byte or invalid UTF-8)
   unless `-AllowCrlf` is explicitly passed **with `-AllowCrlfApproval
   <A/C approval/waiver reference>`**; using `-AllowCrlf` without a reference
   fails closed (`ALLOW_CRLF_REQUIRES_APPROVAL_REF`) and the approval
   reference is logged/recorded in `backup-info.json`.
7. Backs up `node-agent`, `bundles`, `config.env` and `resident.env` to
   `<InstallRoot>\backups\item117-b1-node-upgrade-<stamp>\`, records tree
   digests in `backup-info.json` and a rollback record/command in
   `ROLLBACK.txt` (rollback command uses the actual script path
   `$PSCommandPath`).
8. **Restricts and verifies backup directory ACL** on every backup directory
   and file, including metadata. `icacls.exe` must be present or the script
   fails closed (`BACKUP_ACL_ICACLS_NOT_FOUND`) before it changes the backup
   DACL. The DACL write does **not** call `icacls /inheritance:r /T` before
   granting. It uses the .NET access section only: explicit FullControl allow
   ACEs for SYSTEM `S-1-5-18`, Administrators `S-1-5-32-544`, and the current
   ops user SID are added first, then inheritance is disabled. Directories
   receive ContainerInherit+ObjectInherit; files receive an explicit
   FullControl ACE with no inheritance flags. SIDs are compared as
   `SecurityIdentifier` values. Reparse points and junctions are rejected
   and are not followed. Verification requires every object to be protected,
   `AccessCount>0`, each allowed SID present as Allow FullControl, and no
   extra, unknown, inherited, or Deny ACE, and the current operator must
   actually be able to list each directory and open each file
   (`BACKUP_ACL_NOT_READABLE`). A zero-ACE object fails closed
   (`BACKUP_ACL_EMPTY_DACL` / `BACKUP_ACL_ALLOWED_SID_MISSING`). ACL or later
   backup failure restores current-ops access and removes the incomplete
   backup (`BACKUP_FAILED_CLEANUP`) so the attempt does not leave an
   unreadable `config.env` / `resident.env` / `backup-info.json` /
   `ROLLBACK.txt` copy or a half-installed tree. Evidence is recorded in
   `backup-acl.txt`. Windows regression coverage is in
   `deploy/test/b1-upgrade-failclosed.test.mjs` (5 ACL tests, Windows only;
   Linux CI still runs the dry-run fail-closed tests). The previous
   `b-1-node-upgrade.ps1` hash
   `bfbf59186a41e8a34c8f9ca12839df8a154b7517b809a4f05d36c899c051849a` is the
   pre-fix revision retained as history. The ACL-fix revision before the
   baseline-only role gate was
   `0eac78b24f1e7438c13756b52bd9b0a9c300f803b7ea58a7f6937d5d2ab35796`.
   `aa1a200957b8f49bb291abc0bd79f5698a0bea84e0e50d8acb636134c9dc0c5f` is the
   first role-gate revision, before the role check was moved ahead of path
   resolution so Linux PowerShell does not touch `C:\` first.
   `e8c910da0e5626c99f8676ac123bc9238076142ae4bda1231fdfd53373453972` is the
   revision before the exercise-path and case-sensitive role closure.
   `cdddcd08176cd95820e3f4b3af89d001c5e6080a822d03934b4c15f10bbfdf3e` is the
   revision before the case-insensitive Resident rejection and the TEMP-root
   refusal.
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
13. `ResidentEnv` precedence: `-ResidentEnv` parameter, then
    `RESIDENT_CONFIG` **Process, then Machine, then User** environment, then
    `<InstallRoot>\secrets\resident.env`. Only the path/key name is used; no
    config values are printed. `ResidentEnvSource` records the selected source
    (e.g. `RESIDENT_CONFIG-Process`, `RESIDENT_CONFIG-Machine`,
    `RESIDENT_CONFIG-User`, `default`, `param`).

2A-2 uses this script only after the Resident task has been disabled and
left in place, and after `MfgDshNodeAgentSystem` is the only Enabled task.
The script's default `-TaskName` is `MfgDshNodeAgentSystem`. It refuses
`MfgDshNodeAgentResident` (`TASK_NAME_NOT_ALLOWED`) before any scheduled-task
lookup. That name comparison is case-insensitive, matching Windows task
names, so `mfgdshnodeagentresident` and `MFGDSHNODEAGENTRESIDENT` are
rejected the same way. The script cannot stop, start, or re-enable the
legacy Resident task.
It does not call `Enable-ScheduledTask`. In the maintenance window, do not
pass `-SkipTaskStop` or `-SkipTaskStart`: the script stops System when that
task is running, upgrades the baseline package, and starts System again.
Those skip switches are only for an already-quiesced isolated drill that
uses a nonexistent fake task name. `-SkipTaskStop` still does not look up
or enable Resident. Two items remain and are not claimed as removed:
the task name is not limited to only `MfgDshNodeAgentSystem`, because the
isolated drill uses the fake name `Item117DrillTask-Nonexistent` and must
not query the real System task; the target identity record stays in the
script so the forbidden package can be named, and
`-Role MaintenanceBaselineOnly` still rejects it with
`BASELINE_ONLY_VERSION_REJECTED` before that record can be accepted.

Examples (documentation only; NOT RUN in phase 1):

```powershell
# 2A-2 dry-run. Baseline only. Default task name is MfgDshNodeAgentSystem.
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\ops\item117-<stamp>\b-1-node-upgrade.ps1 `
  -Role MaintenanceBaselineOnly `
  -ExtractRoot C:\eaagp\nodepkg-1.0.0-p1-25-b1-lf1 `
  -ZipPath C:\eaagp\eaagp-node-pkg-1.0.0-p1-25-b1-lf1.zip `
  -ExpectedVersion 1.0.0-p1-25-b1-lf1 -ExpectedFileCount 72 `
  -ExpectedZipSha256 c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630

# 2A-2 apply after A/C authorization. No -SkipTaskStop and no -SkipTaskStart.
# ... -Role MaintenanceBaselineOnly -Apply

# Restore the recorded baseline backup (command is also written in ROLLBACK.txt)
powershell -NoProfile -ExecutionPolicy Bypass -File C:\eaagp\ops\item117-<stamp>\b-1-node-upgrade.ps1 `
  -Role MaintenanceBaselineOnly -Rollback -Apply `
  -BackupDir C:\eaagp\backups\item117-b1-node-upgrade-<stamp>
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

## Maintenance-window prerequisites — Resident XML export (documentation only — NOT RUN)

Before disabling/removing the legacy `MfgDshNodeAgentResident` task in the
maintenance window, B/ops must **export and back up its XML separately** in
addition to the System task backup done by `install-system-task.cmd`
(`install-system-task.cmd` only backs up `MfgDshNodeAgentSystem` before `/F`):

1. Create a restricted backup directory, e.g.
   `C:\eaagp\backups\item117-resident-task-<stamp>\` (ACL: `inheritance:r`,
   only SYSTEM / Administrators / designated ops account FullControl; verify
   and record).
2. In Windows PowerShell as administrator, export the current legacy task XML
   **before any disable/stop change**:
   ```powershell
   Export-ScheduledTask -TaskName 'MfgDshNodeAgentResident' |
     Set-Content -LiteralPath 'C:\eaagp\backups\item117-resident-task-<stamp>\MfgDshNodeAgentResident.before.xml' -Encoding Unicode
   ```
   If the task is absent, record that fact explicitly; do not synthesize a
   replacement XML.
3. Record the XML file size/sha256, task State/LastRunTime/LastTaskResult,
   principal/trigger/settings summary, export timestamp, operator and A/C
   witness in the window evidence. Keep the backup until Owner/A/C close the
   window; do not delete evidence.
4. Track 2 documentation (PR #177 runbook) must include this Resident XML
   export prerequisite before the Resident-task disable step and repeat it in
   the maintenance-window checklist.

This prerequisite was **NOT RUN** in phase 1; no node task was read/modified
or exported by this track.

## Pre-window isolated dry-run and rollback drill

Phase 2A-1(b) ran this drill on an isolated local temp copy, not on
`node.win.1` and not with production config. The latest r2 result is PASS
31/31, FAIL 0, NOT RUN 0, at the PR #183 head recorded in the evidence
`REPORT.md`. A/C witness of that seal is **PENDING**. The original FAIL
directory was not overwritten. The procedure below is the one that was
executed, with `-Role MaintenanceBaselineOnly` and the baseline package:

Perform only on an isolated test host/copy (never the production node, never
with production config values):

1. **Isolated dry-run**: create an isolated root such as
   `C:\eaagp-lab\item117-dryrun\` with copies of `node-agent`, `bundles`,
   `secrets\resident.env` and `node-agent\config.env`; expand the approved LF1
   zip to `extract\`. Run `b-1-node-upgrade.ps1` with `-InstallRoot
   C:\eaagp-lab\item117-dryrun -ExtractRoot ...\extract -ZipPath <approved zip>
   -ExpectedVersion <approved> -ExpectedFileCount 72 -ExpectedZipSha256
   <approved>` **without `-Apply`**. Expect identity/preflight pass and zero
   file changes (no backup directory created). Evidence to retain: command,
   exit code, stdout showing `FROZEN_IDENTITY_OK`, `ZIP_PAYLOAD_RAW_MATCH=72/72`,
   `EXTRACT_MANIFEST_RAW_MATCH=72/72`, `EOL_STATS crlf=0 loneCr=0`, backup root
   absent, directory hashes before/after, timestamp, operator + A/C witness.
2. **Isolated rollback drill**: on a separate isolated copy only, run the
   script with `-Apply -SkipTaskStop -SkipTaskStart` (no resident process on
   the isolated host), then run `-Rollback -Apply -BackupDir <backup>
   -SkipTaskStop -SkipTaskStart`; expect `ROLLBACK_CONFIG_SHA256_VERIFIED=True`,
   tree digests/config sha restored, and backup ACL `inheritance:r` only allowed
   SIDs (all backup files/subdirectories). Evidence: commands, exit codes,
   `backup-info.json`, `ROLLBACK.txt`, `backup-acl.txt`, restored tree/config
   sha256 comparison, timestamp, operator + A/C witness. Do not run this drill
   on `node.win.1` or with production configs.
3. **Install-system task drill**: do not run `install-system-task.cmd` during
   phase 1; in a future authorized isolated test, verify it blocks on an
   existing non-Disabled legacy Resident task and writes the pre-overwrite
   backup XML under `C:\eaagp\backups\item117-system-task-<stamp>\` before
   `/F` replacement; verify `WindowsPrincipal.IsInRole(Administrator)` elevation
   check works even when the Server service is disabled.

The 2A-1(b) r2 evidence is
`C:\Users\刘国良\AppData\Local\Temp\item117-phase2a-1b-drill-r2`
(REPORT.md, FILELIST.txt, SHA256SUMS.txt, redaction-scan.txt,
operator-witness.json). `operator-witness.json` records
`acWitnessStatus=NOT YET WITNESSED`. That witness is still required before
2A-2. The install-system task drill in step 3 remains NOT RUN.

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
  (9485 tokens).
- PSScriptAnalyzer: **NOT AVAILABLE** in this offline environment (module absent).
- `tasks/MfgDshNodeAgentSystem.xml`: well-formed XML, root `Task version="1.3"`.
- Scripts were **not executed against any node/production path**; no
  node/production writes occurred. Fail-closed tests and the five Windows ACL
  tests use isolated temporary fixtures. `-ExerciseBackupAcl` requires
  `-Role MaintenanceBaselineOnly` and a subdirectory of `$env:TEMP`; it
  refuses the TEMP directory itself, including a trailing slash, `C:\eaagp`,
  any path outside TEMP, and a reparse point on that path. It is not a
  production mode.
- Tests at this revision: static script tests in
  `deploy/test/node-scripts.test.mjs`, and
  `deploy/test/b1-upgrade-failclosed.test.mjs` (Linux CI runs the
  non-Windows cases; the five ACL cases plus the exercise-isolation case
  run on Windows). The sealed r2 log `logs/windows-unit-tests.txt` is the
  Windows `node --test` run.
