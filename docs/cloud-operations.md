# Cloud startup, ingestion and recovery

## Runtime configuration

Install npm dependencies, supply a private environment bundle and its service-account JSON key, then run from the repository root:

```sh
ENV_FILE=secrets/dev.env npm run db:check
ENV_FILE=secrets/dev.env npm run cloud:check
ENV_FILE=secrets/dev.env npm run db:migrate
ENV_FILE=secrets/dev.env npm run dev
```

`ENV_FILE` is relative to `server/` (absolute paths also work). If omitted, the server reads `server/.env`. Explicit process variables take precedence. Only one env file is loaded. Google keys resolve relative to `server/`, independently of the launch directory. Keep files owner-readable only (`chmod 600`) and `server/secrets/` private (`chmod 700`). Never put keys, passwords or credential URLs in Git or `VITE_*` settings. Use the placeholders in `server/.env.example`; the supplied development password stays in the private bundle.

Normal runtime uses the in-process Cloud SQL connector with public-IP selection and the existing `postgres` login. It needs no Docker, gcloud login, external proxy or authorized-network entry. The connector supplies an encrypted stream to `pg`; SQL and GCS use the same explicit key. Hosted runtime may omit the key and use its attached identity through ADC. The app fails on missing/bad keys and inaccessible databases; storage errors propagate and never select local files. Run `cloud:check` before activation to verify object access as well as SQL.

Database names must end in the selected `_dev`, `_prod` or `_test`. GCS prefixes must be `dev/`, `prod/`, or `test/` with an optional run directory. Legacy direct development DB `skywater` is permitted only with explicit direct mode. Import/seed commands reject production. Tests require `APP_ENV=test`; the API runner chooses a unique `test/api-<uuid>/` prefix and cleans only its own objects and records. If a test run fails, its object prefix is retained for diagnosis so failed database cleanup cannot leave dangling references. `postgres` has broad SQL privileges across the instance: these guards are application safeguards, not database permissions.

The default key identity is `skywater-<APP_ENV>@skywater-pump.iam.gserviceaccount.com`. `GOOGLE_SERVICE_ACCOUNT` can explicitly name an existing identity for an administrator's selected operation; it does not grant permissions. Initial migrations and tests used the supplied development identity with this explicit override because separate test/production keys were not supplied. Do not distribute that broad development key as an isolated test or production credential.

## Access setup and current blocker

Reuse project `skywater-pump` (535097037193), region `us-central1`, instance `skywater-pump:us-central1:skywater-pump`, databases `skywater_dev`, `skywater_prod`, `skywater_test`, and bucket `skywater-pump-pump-data`. Do not create additional SQL users or alter `postgres` privileges. Migrations connect as postgres and create postgres-owned application tables.

An administrator should provision/select the environment service identities, grant each `roles/cloudsql.client` on the project, and bind `roles/storage.objectUser` on **only its matching managed folder**. That role includes object deletion. Remove or narrow broader inherited object grants that bypass managed-folder isolation, after reviewing other users of the identity. Do not remove unrelated grants. Supply each environment's key privately, or attach the appropriate identity when hosted. Private-file credentials are shared separately from this document.

Verified with the supplied dev key: SQL connection as postgres, development GCS immutable create/read/hash/delete, and access to the test folder. **Isolation blocker:** a read-only request for a random nonexistent object under `prod/` returns 404 rather than permission-denied 403, demonstrating production read permission. The key cannot inspect project or bucket IAM (403); no IAM policy was changed. `cloud:check` intentionally fails until production reads are denied for dev/test identities. Separate production/test identities and their folder grants remain to be supplied or configured by an administrator. Rerun the check after IAM repair.

Cloud SQL reports automated backups, point-in-time recovery, seven retained daily backups, seven days of transaction logs, standard backup tier, and zonal availability. Bucket soft-delete/versioning settings cannot be read by the supplied identity (403); an administrator must record them and verify retention. The console monthly estimate remains unrecorded.

## Schema and tooling

Stop app/bridge writers, run `db:migrate` for the explicitly selected environment, then restart. The same factory supplies the connector, pool and selected store to migrations, imports and API startup. All close pool and connector on completion. Migrations preserve old nulls and the `(pump_id, cycle_number, triggered_at)` identity. Migration `0006_align_bridge_field_names` renames `dispense.ref_ready_pressure_psi` to `reference_ready_pressure_psi`, preserving its values and matching the bridge JSON. Apply it before starting the updated server; the HTTP field is now `referenceReadyPressurePsi`. Legacy chunks are published and verified in the selected store before their table is dropped; failures retain source chunks. Never point an existing database at a different object prefix unless its referenced objects have been copied and verified there.

For production, use its private bundle and `APP_ENV=prod`, `DB_NAME=skywater_prod`, `GCS_PREFIX=prod/`. Run migrations only; seed/import commands reject this target. Offline `npm run db:generate` needs no network. Drizzle Studio requires an explicitly configured direct connection URL; use Cloud SQL Studio or an optional Auth Proxy for interactive tooling. Neither is a runtime requirement.

`npm run db:verify-upgrade -w server` requires an **empty** dedicated test database and refuses to reset an existing database. It constructs the previous schema, a legacy trace and saved reference, applies the migrations/externalization, verifies exact pressure preservation through the column rename and stable samples/references, and deletes only its test rows/object. For repeated upgrade verification, use a separately selected empty database ending in `_test`; do not delete shared test data to run it.

## Bridge ingestion

Example using the pinned fixture:

```sh
ENV_FILE=secrets/dev.env npm run bridge:import -- server/test/fixtures/bridge-8122fd5 ML08333/74645/dispense.json
```

The first argument is the bundle root; the second is the relative `serial/cycle/dispense.json`. `pump.json` sits at `serial/pump.json`; the trace path in dispense JSON resolves within that root. Paths with traversal, absolute paths and symlinks outside the bundle are rejected. A GCS root works too, such as `gs://skywater-pump-pump-data/dev/incoming/run-001/`; all objects must remain inside the selected environment. Reads are bounded (1 MiB JSON, 64 MiB trace/object).

The command archives original metadata JSON and waveform CSV bytes under `raw/<serial>/<capture-hash>/<bundle-hash>/`, including trigger time in capture identity. Creation is conditional and duplicate bytes are verified. Raw CSV URIs include SHA-256. After verifying the archive, the command stores the dispense metadata and CSV URI transactionally. Bridge imports do not create normalized JSON trace objects or per-channel SQL rows; the API reads channels directly from the CSV, preserving decimal strings, units, null positions, codes/bitfields and negative times. A rollback can leave an unreferenced immutable archive, never a committed reference to missing bytes.

Concurrent retries with identical dispense JSON and CSV return the same pump/dispense IDs and `duplicate` status. The shared `pump.json` can change independently: a newer `read_at` updates the pump observation without replacing the original dispense, CSV URI, archive hash or saved references. Older pump observations cannot overwrite a newer installation snapshot. The full bundle hash still verifies archive integrity, but pump metadata does not participate in capture conflict detection. Changed dispense JSON or CSV bytes raise a conflict and leave the candidate archive available for diagnosis. Existing direct-CSV or JSON-only captures without an archived bundle are compared by their samples before a duplicate is accepted. There is no automatic repaired-capture promotion.

For direct SQL/GCS writers, upload the complete CSV and insert the corresponding SQL metadata with the same identity rules. Set `trace_object_uri` to the full CSV URI within the configured environment. Companion JSON files and reconciliation are not needed. Do not set generated IDs for new rows or write reference objects yourself. Use a new URI for a changed capture.

Pump and dispense measurement columns use the names from the bridge JSON, including `reference_ready_pressure_psi`. The dispense's `serial_number` is a lookup key: resolve it against `pump.serial_number` and write the resulting `pump_id` on `dispense`. Omit null generated `pump_id`/`dispense_id` values and `pump.created_at` on inserts so PostgreSQL supplies them; retain the bridge's `dispense.recorded_at` collection time.

The API uses the same source reader for dispense details, channel lists, samples and reference creation. A CSV URI takes precedence over any old normalized JSON copy; a missing or invalid CSV returns HTTP 503 with `traceStatus: pending`, without falling back to stale JSON. Parsed samples are cached per store and metadata for up to 60 seconds (16 entries, approximately 64 MiB serialized budget), including concurrent read deduplication. Failed reads are retried on the next request.

Saving a reference creates an immutable JSON snapshot for that reference only. Existing reference versions remain readable even if the source CSV changes or becomes unavailable. JSON-only historical captures, native/demo writes and vendor example imports retain their compatibility path. The CSV cleanup preserves existing JSON objects and SQL tables; the separate field-name migration is described above. The former `--reconcile` command has been removed because bridge traces no longer need materialization.

## Tests and local fallback

```sh
npm test
npm run build
ENV_FILE=secrets/test.env npm run test:api
ENV_FILE=secrets/test.env npm run cloud:check
```

Unit tests do not need cloud credentials. API tests are separate and require an explicit test target; ordinary `npm test` does not run them. A direct test setup can use `TEST_DATABASE_URL=...` with `TRACE_STORE=local`. Explicit local development uses `DB_CONNECTION_MODE=direct`, `DATABASE_URL=...`, `TRACE_STORE=local`, and `TRACE_OBJECT_DIR=...`; Docker Compose remains optional. No cloud failure triggers that alternative automatically.

## Backup, cutover and rollback

No local records are automatically transferred, and production receives no fixtures. Before selecting any local data for transfer, stop writers and make a paired PostgreSQL custom-format dump (`pg_dump -Fc`) plus a copy of the complete trace directory. Store both privately with a manifest of SHA-256 hashes, database name, timestamp and application revision. Verify the dump with `pg_restore --list`, then restore to a separate test target and validate row counts, IDs, foreign keys, trace hashes and saved-reference samples. A file listing alone is not a restore test.

Copy every referenced immutable object, including saved-reference versions, into the destination prefix before publishing database references. Verify each byte length/hash and all IDs/counts. Keep the source database, Docker volume, trace directory and prior env file intact. No volume deletion or automatic object garbage collection is part of this migration.

Rollback: stop writers, restore the **paired** SQL/object backup or return to the intact original local database and trace directory, select explicit direct/local configuration, and restart the previous app revision. Record which environment is authoritative before resuming writes; do not run both as independent writers. If reverting code predating migration `0006` while keeping the upgraded database, reverse its column rename before restarting the previous server. Recovery retention and database/object backups must be managed together; a database restore alone does not restore missing trace objects.
