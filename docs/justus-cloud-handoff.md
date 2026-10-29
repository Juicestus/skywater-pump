# Bridge cloud handoff

Prepared October 28, 2026 (America/Chicago). No credentials are included or transmitted with this document.

| Setting | Value |
| --- | --- |
| Project | `skywater-pump` / number `535097037193` |
| Region | `us-central1` |
| Cloud SQL connection name | `skywater-pump:us-central1:skywater-pump` |
| Engine | PostgreSQL 18.6 |
| Databases | `skywater_dev`, `skywater_prod`, `skywater_test` |
| SQL username | Existing `postgres`, for app and migrations |
| SQL privilege scope | Administrator across the instance; choosing dev is not a permission boundary |
| Bucket | `skywater-pump-pump-data` |
| Environment folders | `dev/`, `prod/`, `test/`; automated tests add a unique run folder |
| Supplied identity | `skywater-dev@skywater-pump.iam.gserviceaccount.com` |
| Pinned bridge source | `8122fd5` (fixture manifest includes the full revision and SHA-256 hashes) |

The supplied key successfully authorizes the in-process Cloud SQL connector, and the postgres login successfully reads/writes/migrates the selected databases. All application tables are owned by postgres. Development and test GCS writes, reads, hash verification and deletion of test objects were exercised. Production contains schema only.

**Access is not ready for isolated distribution:** the dev identity can read production objects. It cannot inspect project/bucket IAM, so an administrator must review inherited grants, restrict access to the intended managed folder, and supply separate test/production identities. Do not create SQL users or remove postgres administrator privileges. `roles/cloudsql.client` authorizes the connector; PostgreSQL privileges remain independent. Storage Object User includes deletion and should be scoped to the managed folder. Bucket recovery settings also require administrator verification.

Use the environment's private env/key files from the agreed private channel. The development files on this workstation are ignored `server/secrets/dev.env` and `server/secrets/skywater-dev.json`; the prior local settings were preserved separately. Passwords/keys have not been sent to anyone by this implementation. Never put them in Git, browser variables or this handoff.

## Tested connection and import commands

From the repository root with npm dependencies installed:

```sh
ENV_FILE=secrets/dev.env npm run db:check
ENV_FILE=secrets/dev.env npm run cloud:check
ENV_FILE=secrets/dev.env npm run bridge:import -- server/test/fixtures/bridge-8122fd5 ML08333/74645/dispense.json
```

The first and third commands pass. `cloud:check` performs the SQL and storage round trip successfully but exits nonzero for the production-read permission blocker. Relative and absolute key paths work; no personal gcloud login, external proxy or Docker is needed. Follow [cloud operations](cloud-operations.md) for configuration, migrations, guarded test commands and rollback.

Use [the field mapping](database/bridge-mapping.md) for all 20 pump and 37 dispense fields. Resolve pumps by unique serial. Leave generated IDs null; preserve `triggered_at` (pump clock) and `recorded_at` (collection clock). Do not apply `pump_clock_offset_sec` to source timestamps. Use `(pump_id, cycle_number, triggered_at)` as capture identity because counters reset.

The preferred handoff is an immutable JSON/CSV bundle followed by explicit `bridge:import`. A local bundle root contains `<serial>/pump.json` and `<serial>/<cycle>/{dispense.json,trace.csv}`. A root inside the selected GCS environment also works. Import archives the source, validates JSON/CSV agreement and publishes all ten normalized channels for the existing APIs. Identical retries reuse identity; conflicting materialized captures are retained as diagnostic archives and reported, never promoted over saved reference objects.

If writing SQL and raw objects directly, place `pump.json`, `dispense.json` and `trace.csv` together at an immutable private location and set the pending row's `trace_object_uri` to the CSV. Then run `bridge:import -- --reconcile DISPENSE_ID`. Until normalization succeeds, waveform reads return 503 with pending status. Uploading raw CSV alone does not make it chart-ready.

The verified dev fixture is pump 1 (`ML08333`), dispense 1 (cycle 74645), with 10 traces and 2,145 samples at 5 ms. Its pressure channel begins at −1.995 seconds with `1.99` psi and reaches time zero at index 399. Saved reference 1/version 1 (`ML08333 bridge baseline`) retains those samples after a duplicate import. Live browser validation is pending at Jacob's request; API verification is complete.
