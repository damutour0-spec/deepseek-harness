# P11-145/153 attestation lab

Local only. Reuses the P11-139 lab (`start-lab.mjs`): disposable Postgres, governance with authentication on, and a synthetic human admin cookie. That cookie is not a WeCom login and this lab is not production.

Order:

1. Start `.tasks/in-progress/P11-UI-SMOKE/lab/start-lab.mjs` and wait until it prints `LAB_READY`.
2. `node .tasks/in-progress/P11-140-153-E2E/lab/seed-attestation.mjs`
3. `node .tasks/in-progress/P11-140-153-E2E/lab/api-probe.mjs`
4. `node .tasks/in-progress/P11-140-153-E2E/lab/browser-e2e.mjs`

`seed-attestation.mjs` inserts `dshres.lab.attest.*` / `ses.lab.attest.*` rows. Restarting the P11-139 lab deletes those prefixes, so seed again after a restart.

`browser-e2e.mjs` opens headless Chrome against Vite on `127.0.0.1:5175` (override with `P11_VITE_PORT` / `P11_CDP_PORT`). For `ses.lab.attest.legacy` only, the page fetch hook deletes the nested `attestation` object so the old-DTO fallback can be checked. The API probe still records the real server body for that session.

Do not set `AUTH_DISABLED`. Do not point the database at port 5432 or a non-local host.
