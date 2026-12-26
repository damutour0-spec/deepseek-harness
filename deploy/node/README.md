# Controlled node deployment scripts (item 117 / S0-3)

Status: **DRAFT / OFFLINE PREPARATION — NOT EXECUTED**. These files are
controlled repository copies prepared in item 117 phase 1 (2026-12-26) for
A/C review. No node or production operation was performed with them.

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

## Files

| File | Purpose | Status |
|---|---|---|
| `b-1-node-upgrade.ps1` | Controlled node package upgrade script (reconstructed from S0 evidence) | DRAFT / **NOT EXECUTED** / pending A/C |
| `tasks/MfgDshNodeAgentSystem.xml` | Canonical SYSTEM task XML reconstructed from the S0 exported XML (`02-tasks-detail.txt`) | RECONSTRUCTED / pending A/C |
| `install-system-task.cmd` | Registers `MfgDshNodeAgentSystem` from the exported XML (`schtasks /Create /XML`); requires explicit `/INSTALL` argument | RECONSTRUCTED / **NOT EXECUTED** / pending A/C |
| `install-resident-task.cmd` | Legacy `MfgDshNodeAgentResident` tombstone; refuses to run (exit 1) | LEGACY / DO NOT RUN |

The XML was exported as UTF-16 during the S0 read-only investigation and is
stored here as UTF-8 for review; task content is unchanged from the export
(no user name appears in the System task export).

## `b-1-node-upgrade.ps1` behavior (default = dry-run)

Run with `-Apply` only after A/C review and explicit maintenance authorization.
Without `-Apply` the script performs read-only preflight and changes nothing.

Required behavior covered:

1. Copies **both** `node-agent` and `bundles` from `-ExtractRoot` (raw bytes
   from the extracted package).
2. Never overwrites or deletes `config.env` / `resident.env`; compares their
   sha256 before/after and fails on any change.
3. Validates the extracted payload against `MANIFEST.json` (schema, file
   count, `payloadDigest`, and per-file raw size + sha256) before changing
   anything, and validates the installed tree 72/72 raw (size + sha256) before
   starting the task.
4. Enforces LF payload (no CRLF in text payload files) unless `-AllowCrlf` is
   explicitly passed with A/C approval.
5. Backs up `node-agent`, `bundles`, `config.env` and `resident.env` to
   `<InstallRoot>\backups\item117-b1-node-upgrade-<stamp>\`, records tree
   digests in `backup-info.json` and a rollback record/command in
   `ROLLBACK.txt`.
6. Cleans the two known non-manifest legacy bundle files
   `bundles/artifact-skill-provider/test/provider.test.mjs` and
   `bundles/ontology-provider/test/provider.test.mjs` (after backup); any
   other unexpected bundle file fails closed.
7. Handles existing non-manifest runtime files in `node-agent` with an
   explicit allowlist (`config.env`, `resident.env`, `artifacts/`, `.runtime/`,
   `node_modules/` by default); non-allowlisted extras are cleaned after
   backup.
8. Stops/starts the canonical scheduled task (`-TaskName`, default
   `MfgDshNodeAgentSystem`) unless `-SkipTaskStop` / `-SkipTaskStart` is used;
   automatic rollback restores the backup on failure.

Examples (documentation only; not run in phase 1):

```powershell
# Dry-run preflight
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\node\b-1-node-upgrade.ps1 `
  -ExtractRoot C:\eaagp\nodepkg-<version> -ExpectedFileCount 72 -ExpectedVersion <version>

# Apply after authorization
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\node\b-1-node-upgrade.ps1 `
  -ExtractRoot C:\eaagp\nodepkg-<version> -ExpectedFileCount 72 -ExpectedVersion <version> `
  -ExpectedZipSha256 <zip-sha256> -ZipPath C:\eaagp\<zip> -Apply

# Restore a recorded backup
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\node\b-1-node-upgrade.ps1 `
  -Rollback -Apply -BackupDir C:\eaagp\backups\item117-b1-node-upgrade-<stamp>
```

Rollback restores both directories and both config files, verifies the
restored tree digests against `backup-info.json`, and restarts the task unless
`-SkipTaskStart` is passed.

## Static validation (phase 1)

- PowerShell parser: `deploy/node/b-1-node-upgrade.ps1` parses with 0 errors.
- PSScriptAnalyzer: NOT AVAILABLE in this offline environment (module absent).
- `tasks/MfgDshNodeAgentSystem.xml`: well-formed XML, root `Task version="1.3"`.
- Scripts were **not executed**; no node/production writes occurred.
