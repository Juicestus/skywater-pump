# Cloud startup, ingestion and recovery

## Runtime configuration

Install npm dependencies, supply a private environment bundle and its service-account JSON key, then run from the repository root:

```sh
ENV_FILE=secrets/dev.env npm run db:check
ENV_FILE=secrets/dev.env npm run db:migrate
ENV_FILE=secrets/dev.env npm run dev
```

`ENV_FILE` is relative to `server/` (absolute paths also work). If omitted, the server reads `server/.env`. Explicit process variables take precedence. Only one env file is loaded. Google keys resolve relative to `server/`, independently of the launch directory. Keep files owner-readable only (`chmod 600`) and `server/secrets/` private (`chmod 700`). Never put keys, passwords or credential URLs in Git or `VITE_*` settings. Use the placeholders in `server/.env.example`; the supplied development password stays in the private bundle.

Normal runtime uses the in-process Cloud SQL connector with public-IP selection and the existing `postgres` login. It needs no Docker, gcloud login, external proxy or authorized-network entry. The connector supplies an encrypted stream to `pg`; SQL and GCS use the same explicit key. Hosted runtime may omit the key and use its attached identity through ADC. The app fails on missing/bad keys and inaccessible databases; storage errors propagate and never select local files. `cloud:check` separately tests SQL, GCS operations, and credential isolation; its current isolation failure is explained below.

Database names must end in the selected `_dev`, `_prod` or `_test`. GCS prefixes must be exactly `dev/` or `prod/`; only `test/` permits a run subdirectory. Legacy direct development DB `skywater` is permitted only with explicit direct mode. Import/seed commands reject production. Tests require `APP_ENV=test`; the API runner chooses a unique `test/api-<uuid>/` prefix and cleans only its own objects and records. If a test run fails, its object prefix is retained for diagnosis so failed database cleanup cannot leave dangling references. `postgres` has broad SQL privileges across the instance: these guards are application safeguards, not database permissions.

The default key identity is `skywater-<APP_ENV>@skywater-pump.iam.gserviceaccount.com`. `GOOGLE_SERVICE_ACCOUNT` can explicitly name an existing identity for a selected operation; it does not grant permissions. The supplied key is `skywater-dev@skywater-pump.iam.gserviceaccount.com`. Selecting test or production with this shared key requires that explicit override, as shown below. Separate test/production keys have not been supplied.

## Current infrastructure

The existing project is `skywater-pump` (535097037193), region `us-central1`. The instance ID is `skywater-pump`, its connection name is `skywater-pump:us-central1:skywater-pump`, and its database engine is PostgreSQL. The SQL user is `postgres`; the bucket is `skywater-pump-pump-data`.

| Environment | Database | GCS location |
| --- | --- | --- |
| Development | `skywater_dev` | `gs://skywater-pump-pump-data/dev/` |
| Production | `skywater_prod` | `gs://skywater-pump-pump-data/prod/` |
| Test | `skywater_test` | `gs://skywater-pump-pump-data/test/` |

For the bridge handoff, share `DB_PASSWORD` from private `server/secrets/dev.env` and the service-account key `server/secrets/skywater-dev.json` separately. Neither file belongs in Git. Reuse the existing SQL user; migrations create `postgres`-owned tables.

## Access verification and isolation

Verified access includes SQL connections to all three databases, GCS immutable create/read/hash/delete in development, and effective object create/get/list/update/delete permissions on the dev/prod managed folders and the bucket. The shared key also has access to the test folder. Its project and bucket IAM policy reads returned 403, so the exact assigned **Cloud SQL Client** and **Storage Object User** roles could not be independently confirmed. No IAM policy was changed.

The databases and folder prefixes separate stored data, but the current shared credential can access multiple environments. Run the diagnostic separately from startup:

```sh
ENV_FILE=secrets/dev.env npm run cloud:check
```

It currently exits nonzero after its functional checks because dev/test production-read denial is also required by the script. A random absent production object returns 404 rather than permission-denied 403. This reports missing IAM isolation; the database rollout and observed SQL/GCS access are complete.

For environment-specific IAM isolation, an administrator can provision separate identities, grant `roles/cloudsql.client` on the project, and bind `roles/storage.objectUser` on only each identity's matching managed folder. Broader grants must also be reviewed because they can bypass folder isolation. Supply the corresponding keys privately or attach the identities when hosted, then rerun `cloud:check`.

Cloud SQL reports automated backups, point-in-time recovery, seven retained daily backups, seven days of transaction logs, standard backup tier, and zonal availability. Bucket soft-delete/versioning settings cannot be read by the supplied identity (403); an administrator must record them and verify retention. The console monthly estimate remains unrecorded.

## Schema and tooling

Stop app/bridge writers, run `db:migrate` for the explicitly selected environment, then restart. The same factory supplies the connector, pool and selected store to migrations, imports and API startup. All close pool and connector on completion. Migration `0006_align_bridge_field_names` renames `dispense.ref_ready_pressure_psi` to `reference_ready_pressure_psi`, preserving its values and matching the bridge JSON; the HTTP field is `referenceReadyPressurePsi`. Migration `0007_unique_pump_cycle` replaces the three-column unique index with the named `dispense_pump_cycle_key` constraint on `(pump_id, cycle_number)`. Duplicate pairs cause the migration to fail without deleting or merging records. Apply migrations before starting the updated server/importers. Legacy chunks are published and verified in the selected store before their table is dropped; failures retain source chunks. Never point an existing database at a different object prefix unless its referenced objects have been copied and verified there.

For production, select `APP_ENV=prod`, `DB_NAME=skywater_prod`, and `GCS_PREFIX=prod/`. With the currently supplied shared credential, the explicit migration command is:

```sh
ENV_FILE=secrets/dev.env APP_ENV=prod DB_NAME=skywater_prod GCS_PREFIX=prod/ \
  GOOGLE_SERVICE_ACCOUNT=skywater-dev@skywater-pump.iam.gserviceaccount.com npm run db:migrate
```

`db:migrate` skips already-applied migrations. Seed/import commands reject production. A separately provisioned production env/key bundle can replace the shared bundle and identity override. Offline `npm run db:generate` needs no network. Drizzle Studio requires an explicitly configured direct connection URL; use Cloud SQL Studio or an optional Auth Proxy for interactive tooling. Neither is a runtime requirement.

`npm run db:verify-upgrade -w server` requires an **empty** dedicated test database and refuses to reset an existing database. It constructs the previous schema, a legacy trace and saved reference, checks that duplicate pump/cycle pairs block the upgrade without data loss, then removes its conflicting test row and verifies the successful upgrade, named constraint, exact pressure and stable samples/references. It deletes only its test rows/object. For repeated upgrade verification, use a separately selected empty database ending in `_test`; do not delete shared test data to run it.

## Bridge ingestion

Initialize the pinned bridge with `git submodule update --init --recursive`. Install `bridge/py/requirements.txt` in a Python virtual environment. Its collector runs with:

```sh
python bridge/py/bridge.py --config /path/to/pumps.csv --out /path/to/out --nopush --once
```

Omit `--once` for periodic collection using each pump's `frequency_s`. To push directly to Cloud SQL/GCS, replace `--nopush` with `--env /absolute/path/to/bridge.env`. The bridge uses the same cloud setting names as the server, but resolves `GOOGLE_APPLICATION_CREDENTIALS` relative to its env file, whereas the server resolves it relative to `server/`. Use an absolute key path in the bridge env file. The bridge does not enforce the server's `APP_ENV` guards, so explicitly select the intended database and prefix in that private file. Python installations without a configured CA bundle need their certificate setup completed before cloud connections will work; retain TLS verification.

The current FileDBWriter layout stores pump rows at `tables/pump/<serial>.json`, dispense rows at `tables/dispense/<serial>_<cycle>.json`, and waveform-only CSVs at `objects/profiles/<serial>/<cycle>.csv`. Import a row from that output root:

```sh
ENV_FILE=secrets/dev.env npm run bridge:import -- /path/to/out tables/dispense/ML08333_74645.json
```

The original bundle layout remains supported. Example using the older pinned fixture:

```sh
ENV_FILE=secrets/dev.env npm run bridge:import -- server/test/fixtures/bridge-8122fd5 ML08333/74645/dispense.json
```

The first argument is the bundle root; the second is the relative dispense JSON path. For the original layout, `pump.json` sits at `serial/pump.json`; for the table layout, the dispense's serial selects its pump row. The trace path in dispense JSON resolves within the root. Paths with traversal, absolute paths and symlinks outside the local bundle are rejected. Either layout can also be loaded from a GCS root, such as `gs://skywater-pump-pump-data/dev/incoming/run-001/`; all objects must remain inside the selected environment. Reads are bounded (1 MiB JSON, 64 MiB trace/object).

The command archives original metadata JSON and waveform CSV bytes under `raw/<serial>/<capture-hash>/<bundle-hash>/`. Archive paths retain the serial, cycle and trigger-time hash; SQL capture identity is the pump/cycle pair. Creation is conditional and duplicate bytes are verified. Raw CSV URIs include SHA-256. After verifying the archive, the command stores the dispense metadata and CSV URI transactionally. Bridge imports do not create normalized JSON trace objects or per-channel SQL rows; the API reads channels directly from the CSV, preserving decimal strings, units, null positions, codes/bitfields and negative times. A rollback can leave an unreferenced immutable archive, never a committed reference to missing bytes.

Concurrent retries with identical dispense JSON and CSV return the same pump/dispense IDs and `duplicate` status. The shared `pump.json` can change independently: a newer `read_at` updates the pump observation without replacing the original dispense, CSV URI, archive hash or saved references. Older pump observations cannot overwrite a newer installation snapshot. The full bundle hash still verifies archive integrity, but pump metadata does not participate in capture conflict detection. Reusing a pump/cycle pair with a different trigger time, changed dispense JSON or changed CSV bytes raises a conflict and leaves the candidate archive available for diagnosis. Existing direct-CSV or JSON-only captures without an archived bundle must have the same trigger time and samples before a duplicate is accepted. There is no automatic repaired-capture promotion.

The pinned bridge's direct GCP writer uploads waveform CSVs to `<prefix>profiles/<serial>/<cycle>.csv`, then upserts the SQL metadata using the pump/cycle key. It resolves serials to generated pump IDs and omits generated IDs on inserts. Companion JSON files and reconciliation are not needed. Unlike the immutable bundle importer, the direct writer can replace the CSV and metadata for an existing cycle, including repaired captures. Its local collection history avoids replacing cleaner captures with worse ones, but does not coordinate multiple writers; use one collector per pump. Source CSVs are cached by the API for up to 60 seconds, and selected source profiles refresh every 60 seconds. Saved reference versions retain their immutable snapshots.

The CSV can start directly with the `Time(sec)` and channel-name row, followed by samples. This waveform-only layout uses `sample_interval_ms` from SQL; sample counts, timing, phase indexes and channel values are still validated against the stored metadata. The original export layout with metadata followed by `END OF HEADER` is also supported, and its header fields are checked against the supplied metadata.

Direct writers can target `ON CONFLICT (pump_id, cycle_number)` or `ON CONFLICT ON CONSTRAINT dispense_pump_cycle_key`. The pinned bridge uses `DO UPDATE`; writers that must preserve existing captures can use `DO NOTHING` and a new URI for an explicit replacement. The write API returns HTTP 409 for a second insert of the same pump/cycle, even if its trigger time differs. Different pumps may use the same cycle number.

Pump and dispense measurement columns use the names from the bridge JSON, including `reference_ready_pressure_psi`. The dispense's `serial_number` is a lookup key: resolve it against `pump.serial_number` and write the resulting `pump_id` on `dispense`. Omit null generated `pump_id`/`dispense_id` values and `pump.created_at` on inserts so PostgreSQL supplies them; retain the bridge's `dispense.recorded_at` collection time.

The API uses the same source reader for dispense details, channel lists, samples and reference creation. A CSV URI takes precedence over any old normalized JSON copy; a missing or invalid CSV returns HTTP 503 with `traceStatus: pending`, without falling back to stale JSON. Parsed samples are cached per store and metadata for up to 60 seconds (16 entries, approximately 64 MiB serialized budget), including concurrent read deduplication. Failed reads are retried on the next request.

Saving a reference creates an immutable JSON snapshot for that reference only. Existing reference versions remain readable even if the source CSV changes or becomes unavailable. JSON-only historical captures, native/demo writes and vendor example imports retain their compatibility path. The CSV cleanup preserves existing JSON objects and SQL tables; the separate field-name migration is described above. The former `--reconcile` command has been removed because bridge traces no longer need materialization.

## Tests and local fallback

```sh
npm test
npm run build
```

API tests against the existing cloud test database, using the supplied shared key:

```sh
ENV_FILE=secrets/dev.env APP_ENV=test DB_NAME=skywater_test GCS_PREFIX=test/ \
  GOOGLE_SERVICE_ACCOUNT=skywater-dev@skywater-pump.iam.gserviceaccount.com npm run test:api
```

Unit tests do not need cloud credentials. API tests are separate and require an explicit test target; ordinary `npm test` does not run them. A direct test setup can use `TEST_DATABASE_URL=...` with `TRACE_STORE=local`. Explicit local development uses `DB_CONNECTION_MODE=direct`, `DATABASE_URL=...`, `TRACE_STORE=local`, and `TRACE_OBJECT_DIR=...`; Docker Compose remains optional. No cloud failure triggers that alternative automatically.

## Backup, cutover and rollback

No local records are automatically transferred, and production receives no fixtures. Before selecting any local data for transfer, stop writers and make a paired PostgreSQL custom-format dump (`pg_dump -Fc`) plus a copy of the complete trace directory. Store both privately with a manifest of SHA-256 hashes, database name, timestamp and application revision. Verify the dump with `pg_restore --list`, then restore to a separate test target and validate row counts, IDs, foreign keys, trace hashes and saved-reference samples. A file listing alone is not a restore test.

Copy every referenced immutable object, including saved-reference versions, into the destination prefix before publishing database references. Verify each byte length/hash and all IDs/counts. Keep the source database, Docker volume, trace directory and prior env file intact. No volume deletion or automatic object garbage collection is part of this migration.

Rollback: stop writers, restore the **paired** SQL/object backup or return to the intact original local database and trace directory, select explicit direct/local configuration, and restart the previous app revision. Record which environment is authoritative before resuming writes; do not run both as independent writers. Reverting code predating `0007` requires restoring `dispense_identity_idx` on `(pump_id, cycle_number, triggered_at)` and removing `dispense_pump_cycle_key` before restarting the old importers. If reverting code predating `0006`, also reverse its column rename before restarting the previous server. Recovery retention and database/object backups must be managed together; a database restore alone does not restore missing trace objects.
