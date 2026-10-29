# Cloud storage and bridge ingestion specification

Status: implementation plan; Jacob has confirmed the initial Cloud SQL instance, three databases, private GCS bucket, managed folders, and creation of the `skywater-dev` service account. Its JSON key and the supplied `postgres` credentials are stored in ignored local files. Remaining service identities/IAM, application changes, and live connectivity still need configuration or validation.
Prepared: 2026-10-28. Implementation work is grouped in [CHECKLIST.md](CHECKLIST.md).

## 1. Outcome

Run the portal against Google Cloud SQL for PostgreSQL and Google Cloud Storage (GCS), with separate development, production, and test data. Normal development must work without Docker, an interactive Google login, or a separately running SQL proxy. The backend authenticates in code using an environment-specific private credential file and database settings. Accept the pump metadata, dispense metadata, and waveform CSV produced by Justus's bridge, and make an ingested capture available through the existing Profiling and reference APIs.

Production starts with the current schema and no sample/development records. Existing local data stays intact until any selected data transfer has been verified. Jacob has supplied the initial cloud resource identifiers and confirmed the database names, bucket location/access settings, and managed-folder status. Use these values when preparing configuration; access setup and live validation remain implementation work.

## 2. Baseline and scope

- The inspected portal baseline is `master` at `23cd807`. Docker currently runs PostgreSQL 18 only; React and Express run on the host.
- PostgreSQL access already uses `DATABASE_URL` and Drizzle. Trace samples currently use `LocalTraceObjectStore`, with immutable JSON objects and database references.
- The inspected `origin/ui2` tip is `4ee6f24`. Its three commits change only `client/src/App.tsx`, `client/src/App.css`, `client/src/ChoiceMenu.tsx`, and `client/src/ProfilingPage.tsx`.
- The bridge fixture source is commit `8122fd5`, newer than the portal's pinned bridge commit `e8260b7`. Pin test fixtures to the source revision; do not silently update the submodule or treat a moving branch as a stable contract.
- Continue implementation on `gcpmig`, the branch Jacob explicitly requested. It was created from `master` after a fresh fetch and fast-forward-only pull; `master` matched `origin/master` at `23cd807`. Preserve the current frontend API contract so the UI branch can merge independently. Recheck branch overlap before integration.
- Scope includes schema migrations, ingestion, GCS storage, cloud connection configuration, access setup scripts, tests, and the development/cutover instructions.
- Public hosting of the frontend/API, a continuously running bridge collector, queue/event infrastructure, changes to pump decoding, and new UI features are outside this implementation. Cloud database/storage setup does not itself deploy a website.

## 3. Cloud resource inventory and remaining confirmations

The starting layout is one Cloud SQL instance with three databases and one private GCS bucket with three managed folders. This separates data locations while sharing instance compute, maintenance, and outages. Jacob chose the `postgres` administrator login for app access and migrations, so SQL credentials do not enforce separation between these databases. GCS managed-folder IAM remains independently scoped. This initial deployment is zonal, without high availability.

The inventory below records Jacob's supplied configuration, not an independent live-cloud verification. Values still in angle brackets remain unconfirmed.

| Setting | Planned value | User-reported value / status |
| --- | --- | --- |
| Google Cloud project name | User-selected display name | `Skywater Pump` |
| Google Cloud project ID | User-selected project with billing enabled | `skywater-pump` |
| Google Cloud project number | Assigned by Google Cloud | `535097037193` |
| Region / zone | `us-central1`; single zone initially | `us-central1` / `us-central1-c` |
| Cloud SQL instance ID | `skywater-pump` | `skywater-pump` |
| Instance connection name | `PROJECT_ID:REGION:INSTANCE_ID` | `skywater-pump:us-central1:skywater-pump` |
| PostgreSQL version | 18, matching the existing local database | PostgreSQL `18.6` |
| Edition / machine / availability | Enterprise; small initial configuration; single zone | Enterprise, 2 vCPUs, 8 GB RAM, zonal, not highly available |
| Database storage | SSD with storage growth tracked | 10 GB SSD; automatic storage increase enabled |
| Public IP / PostgreSQL port | Connect through the in-process Cloud SQL connector | `34.55.186.240` / `5432` |
| Outgoing IP | Inventory only; not the client connection destination | `34.71.125.248` |
| Development database | `skywater_dev` | `skywater_dev`; creation confirmed by Jacob |
| Production database | `skywater_prod` | `skywater_prod`; creation confirmed by Jacob |
| Test database | `skywater_test` | `skywater_test`; creation confirmed by Jacob |
| GCS bucket | One private bucket | `skywater-pump-pump-data` |
| GCS environment prefixes | `dev/`, `prod/`, `test/` | All three managed folders confirmed by Jacob |
| GCS location / access | Same region; Uniform access; public access prevention | `us-central1`; Uniform access and public access prevention enabled, confirmed by Jacob |
| GCS object recovery | Record soft-delete / versioning settings during setup validation | `<OBJECT_RECOVERY_SETTINGS>` |
| Database backup / recovery | Automated backups and recorded recovery settings | Standard backup tier; automated backups and point-in-time recovery enabled |
| Database deletion protection | Preserve the instance and recovery options | Instance deletion prevention and backup retention after deletion enabled |
| Database IAM authentication flag | Record availability; configure identities separately | `cloudsql.iam_authentication=on` |
| Additional integrations | Not required by this feature | Vertex AI disabled; Knowledge Catalog enabled |
| Instance cost estimate | Record the console estimate for the selected configuration | `<MONTHLY_ESTIMATE>` |
| Development app service account | `skywater-dev` | `skywater-dev@skywater-pump.iam.gserviceaccount.com`, identified from the supplied JSON key; permissions and live connectivity remain unverified |
| Development credential file | Ignored local file | `server/secrets/skywater-dev.json`; supplied key copied locally with owner-only permissions; no private key material belongs in this document |
| Additional service identities | Configure when their environment is needed | Development can begin with the supplied `skywater-dev` identity; production/test identities and permissions remain unconfirmed |
| PostgreSQL login | Reuse the existing administrator for app and migrations | `postgres`; password supplied privately and stored in ignored `server/secrets/dev.env`; no new database user is required |

Jacob has confirmed that `skywater_dev`, `skywater_prod`, and `skywater_test` exist inside the instance, and that the bucket is in `us-central1` with Uniform access, public access prevention, and management enabled for all three environment folders. Do not ask for these confirmations again. Record object recovery settings, the cost estimate, and the eventual service identities/roles when available; connectivity and effective permissions still require live checks.

Placeholders are not runnable configuration. Store confirmed resource names in documentation and example configuration; keep passwords, access tokens, private keys, and credential-bearing URLs out of committed files. Service account keys for the requested private-file workflow are provisioned during access setup and remain separate from these documents.

Use the instance connection name above with `@google-cloud/cloud-sql-connector` inside the Node backend, selecting public IP connectivity. The connector manages the authenticated encrypted connection and supplies connection options to the existing `pg` driver and Drizzle. Do not hard-code either reported IP as the application's database host or add open authorized networks. Browser JavaScript continues to call Express and never receives database or GCS credentials. The external bridge can use its language's connector with the provided development service-account credentials and the selected `postgres` login; a standalone Auth Proxy remains an optional tool rather than a portal runtime dependency.

## 4. Environment configuration and access

Provide one validated configuration path used by the API, import commands, migration commands, and operational checks. Proposed settings are `APP_ENV=dev|prod|test`, `DB_CONNECTION_MODE=cloudsql|direct`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_APPLICATION_CREDENTIALS`, `INSTANCE_CONNECTION_NAME`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `TRACE_STORE=gcs|local`, `GCS_BUCKET`, and `GCS_PREFIX`. Keep `DATABASE_URL` for explicitly selected direct PostgreSQL connections and `TRACE_OBJECT_DIR` for explicit local storage/tests. Resource names remain configurable; the names above are defaults for this project.

### Private-file startup contract

The normal portable setup consists of the checkout, installed npm dependencies, a private `server/.env`, and an environment-specific service-account JSON key. A teammate with the permitted development files can run the backend on another computer without installing gcloud, performing a personal login, or starting a proxy. Google client libraries read the key through Application Default Credentials (ADC); ADC does not require the gcloud login method.

The supplied development key is stored at `server/secrets/skywater-dev.json`. A private draft configuration at `server/secrets/dev.env` contains the known development settings, `DB_USER=postgres`, and the supplied password. Jacob explicitly chose this existing administrator for both app access and migrations. No new database user or separate migration credential file is required; the earlier new-user setup script was removed without execution. The current application does not load this draft; the existing `server/.env` is preserved. Activating cloud configuration requires the planned connector/storage implementation and a successful connection check. Keep the actual password out of documentation and committed examples.

Example `server/.env` for the implementation to support; the password remains a placeholder here:

```dotenv
APP_ENV=dev
DB_CONNECTION_MODE=cloudsql
GOOGLE_CLOUD_PROJECT=skywater-pump
GOOGLE_APPLICATION_CREDENTIALS=secrets/skywater-dev.json
INSTANCE_CONNECTION_NAME=skywater-pump:us-central1:skywater-pump
DB_NAME=skywater_dev
DB_USER=postgres
DB_PASSWORD=<DEV_DB_PASSWORD>
TRACE_STORE=gcs
GCS_BUCKET=skywater-pump-pump-data
GCS_PREFIX=dev/
```

Load environment settings before initializing either Google client. Resolve a relative credential path against the server package directory, then provide the absolute path to Google's authentication library; accept an absolute path for credentials stored outside the checkout. The local `server/secrets/` directory and all of its contents are ignored by Git. Keep committed examples limited to placeholders. None of these secrets belongs in a `VITE_*` variable or the frontend bundle.

Use the same scoped service-account file for SQL connection authorization and GCS access within the selected environment. PostgreSQL privileges are determined independently by the SQL login. Use the supplied `postgres` credentials for both app access and migrations, as requested. Sharing this bundle gives recipients broad SQL access across the instance even when its default database is `skywater_dev`; changing `DB_NAME` is not a permission boundary. Keep database/prefix validation in the application and managed-folder grants in GCS IAM. Do not require extra SQL users or a separate migration password unless Jacob requests a different access model.

Initialize the Cloud SQL connector and `pg.Pool` through the shared database factory, adapting callers to asynchronous initialization. Close both pool and connector on shutdown, command completion, or failed initialization. Run Drizzle migrations through this same connection path. Offline migration generation must remain usable; document Cloud SQL Studio or an optional proxy for tools that only accept a connection URL instead of making those tools a normal startup prerequisite.

On a future Google-hosted deployment, allow ADC to use an attached service identity without a downloaded key. Personal gcloud login can remain an optional administrator/developer method, but runtime acceptance must be demonstrated with the private-file workflow and no pre-existing gcloud credentials.

### Access requirements

- Cloud-backed development is the documented default. Missing cloud settings, denied access, or an unreachable resource must fail clearly without silently using local files or mock data. Existing explicit `?demo=1` behavior remains available.
- Validate the selected database and storage prefix as one environment pair. Dev/test commands must reject production targets before mutation. With the chosen `postgres` login, SQL separation is an application safeguard, not a database permission guarantee. GCS IAM still enforces managed-folder access independently.
- Use Application Default Credentials with the configured private JSON file for the portable local workflow. Grant its service account only the required environment access, and support attached identities for later hosted deployments. Missing or invalid explicit credential files must fail clearly rather than silently using a different identity.
- Use `postgres` for runtime and migrations, including ownership of migrated objects. Document startup with the existing user instead of provisioning additional SQL users. Additional grants are needed only if a distinct reader/writer role is introduced later.
- Keep app, import, and test targets explicit. The administrator can access all three databases; do not claim a SQL permission boundary between them. Test scripts must explicitly select `skywater_test` and reject production targets before mutation.
- Grant `roles/cloudsql.client` to identities that use the connector. This is connection authorization, not PostgreSQL table authorization. The initial SQL login is the supplied `postgres` administrator.
- The reported IAM authentication flag makes IAM database login available; it does not create identities or table grants. The initial database login uses the supplied SQL username/password through the connector; automatic IAM database login can be introduced separately if deliberately configured and tested.
- Scope GCS access to the relevant managed folder. `roles/storage.objectUser` can satisfy the bridge's requested object access; account for its deletion permission when defining who gets it. Avoid project-wide storage grants that would defeat environment isolation.
- Preserve the chosen `postgres` administrator and its privileges. Do not create replacement SQL users, remove administrator membership, or change database-wide access policies as part of this implementation. Verify and document effective access without treating administrator privileges as a setup error.
- Migrations and dev/test seed/reset commands print the non-secret target and reject mismatched environments. Production never receives automatic fixture imports. Tests require an explicit test target.

## 5. Bridge metadata contract

Reference fixtures, pinned to the inspected bridge revision:

- [pump.json](https://github.com/Juicestus/entegris-bridge/blob/8122fd5/testing/3/ML08333/pump.json)
- [dispense.json](https://github.com/Juicestus/entegris-bridge/blob/8122fd5/testing/3/ML08333/74645/dispense.json)
- [trace.csv](https://github.com/Juicestus/entegris-bridge/blob/8122fd5/testing/3/ML08333/74645/trace.csv)
- [Record definitions and timestamp meanings](https://github.com/Juicestus/entegris-bridge/blob/8122fd5/py/render.py)

Support every supplied field through a documented column or mapping. Keep snake_case at the bridge boundary and existing camelCase response names at the portal boundary. A bridge bundle is not a valid body for the current generic write routes without translation. Preserve the original JSON bytes alongside the raw CSV in private object storage for provenance.

### Pump fields

These 16 fields already have corresponding SQL columns: `pump_id`, `serial_number`, `pump_name`, `model_name`, `firmware_version`, `customer_name`, `fab_name`, `tool_name`, `coater_name`, `nozzle_name`, `resist_name`, `fluid_name`, `system_address`, `connection_details`, `module_type`, and `created_at`.

| Additional field | Required representation |
| --- | --- |
| `serial_number_from_status` | Nullable text; retain disagreements with the canonical serial number. |
| `read_at` | Nullable timestamp with timezone for the pump metadata observation. |
| `pump_clock_offset_sec` | Nullable numeric value; preserve the measured offset without applying it to recorded times. |
| `problems` | Validated JSONB array of diagnostic entries. |

Resolve pump identity by the unique `serial_number`. Treat null `pump_id` and `created_at` as database-managed placeholders, not values to insert. Update an existing pump's observed metadata using `read_at` ordering so an older capture cannot overwrite a newer installation snapshot. Keep `connection_details` and archived source payloads out of public API responses.

### Dispense fields

These 11 fields already have corresponding SQL columns: `dispense_id`, `pump_id`, `cycle_number`, `triggered_at`, `recipe_number`, `job_info`, `reference_cycle_number`, `firmware_version`, `sample_interval_ms`, `recorded_at`, and `ready_pressure_psi`.

| Additional field(s) | Required representation or mapping |
| --- | --- |
| `serial_number` | Resolve and validate `pump_id`; retain the reported value in the archived source JSON rather than introducing a second independent pump identity. |
| `trace_object_uri` | Store the resolved raw waveform object location, including a stable version/hash identity. A relative bridge path is input to resolve, not an arbitrary server filesystem path. |
| `sample_count` | Nullable positive integer describing the capture; validate against CSV rows and per-channel trace metadata. |
| `start_of_cycle_sample`, `dispense_end_sample`, `filtration_end_sample`, `fill_end_sample`, `end_of_cycle_sample` | Nullable integer sample indexes. Preserve them separately from existing seconds-based phase fields. |
| `profile_type`, `encoding`, `slot_id` | Nullable integer metadata. |
| `recipe_title` | Nullable text, separate from `job_info` even when the values happen to match. |
| `dispense_volume_setpoint_ul`, `dispense_volume_measured_ml` | Separate numeric measurements with their supplied units. Do not assume the measured value is equivalent to an existing motor/flow-volume field. |
| `confirmation_pct` | Nullable numeric measurement; do not substitute it for pressure/flow comparison percentages. |
| `reference_ready_pressure_psi` | Map to the existing `ref_ready_pressure_psi`; do not create competing writable copies of the same measurement. |
| `header_available`, `reconstructed` | Nullable booleans for legacy rows; preserve supplied bridge values. |
| `newest_cycle_at_collection`, `cycles_behind`, `retries`, `failed_chunks`, `decoder_version` | Validated integer metadata/counters with suitable ranges. |
| `repairs`, `blank_traces`, `problems` | Validated JSONB arrays; preserve repair objects and blank channel identifiers. |

The mapping must account for all 37 source fields. Missing legacy facts remain unknown, not invented zeros or successful-capture flags. Schema changes are additive; retain existing measurements, names, constraints, and reference tables. New metadata must allow existing rows and incomplete bridge captures to remain valid.

Preserve `triggered_at` as the pump-reported clock time and `recorded_at` as the bridge collection time. Add a separate ingestion timestamp if arrival time is needed; never substitute arrival time for a supplied collection time. The generic API's managed timestamp policy can remain unchanged; the bridge-specific import path must accept the source timestamp.

Preserve identity as `(pump_id, cycle_number, triggered_at)`. Counters can reset, so neither SQL uniqueness nor GCS naming may rely solely on serial number plus cycle number. Omit generated IDs on insert, resolve the pump foreign key, and validate any non-null caller IDs rather than trusting them.

## 6. Raw captures, normalized traces, and ingestion

The supported initial ingestion workflow is an explicit command/service function that accepts a bridge bundle from local files or the configured GCS environment. It may be invoked after collection; a permanent scheduler or upload notification system is not required in this phase.

1. Read `pump.json`, `dispense.json`, and the referenced CSV. Validate that serial number, cycle, timestamps, sample count, and interval agree where both sources provide them. Reject paths outside the input bundle or configured GCS environment.
2. Preserve raw source artifacts under an immutable capture-specific prefix. Include a capture identity or content hash so counter resets and later recaptures do not overwrite old files.
3. Parse the bridge CSV using its own adapter. The existing vendor-example importer requires `SYSTEMSERIALNUMBER` inside the CSV; this bridge puts identity in JSON, so changing one filename or routing it unchanged through that importer is insufficient.
4. Normalize channels into the existing `TraceDocument` representation. Preserve decimal samples, units, missing values, and negative pre-trigger times. Map all supported CSV channels, including measurement, code, and bitfield channels, to stable existing channel keys.
5. Publish and verify the immutable normalized object before committing its database reference. Store pump/dispense metadata, per-channel `dispense_trace` rows, and `dispense_trace_object` together consistently. Rollback may leave an unreferenced immutable object; it must not leave a committed reference to missing bytes.
6. Return the pump ID, dispense ID, ingestion status, and trace counts. Repeating an identical import returns the same identity without duplicating records or samples. Concurrent imports of the same capture must behave consistently.

Justus may write metadata and upload raw files directly using the documented SQL field mappings and grants. That route must also invoke the normalization step. Provide a reconciliation command that can finish ingestion for a selected dispense or discover rows with raw trace locations but missing normalized objects. Uploading a CSV and inserting a row alone must not be described as completed ingestion. Keep SQL/API handling of pending or failed traces explicit so the UI does not present missing samples as a successful empty waveform.

For this phase, differing trace contents for an already materialized dispense are a reported conflict, not an automatic overwrite. Retain the new raw capture for diagnosis. Automatic promotion of repaired/redecoded captures is deferred until a version/quality policy is agreed. Existing saved reference versions must always retain their original objects and samples.

The fixture at cycle 74645 has 2,145 samples at 5 ms intervals, a trigger sample index of 399, and a first sample at -1.995 seconds. Verify these values through the normalized API without imposing them as constants on other captures. Null values and blank traces must remain distinct from measured zero.

## 7. GCS storage behavior

Implement GCS behind `TraceObjectStore` and select it through one factory. Wire the same factory into application startup, bridge ingestion, the example importer, migration/externalization, and operational commands. Keep the local implementation for explicit local tests/fallback use, with no implicit production fallback.

Use this logical layout, with actual names supplied later:

```text
gs://<GCS_BUCKET>/
  dev/
    raw/<serial>/<capture-identity>/<bundle-hash>/pump.json
    raw/<serial>/<capture-identity>/<bundle-hash>/dispense.json
    raw/<serial>/<capture-identity>/<bundle-hash>/trace.csv
    traces/<sha256>.json
  prod/...
  test/<test-run-id>/...
```

The normalized database `object_key` remains `traces/<sha256>.json`. The adapter adds the configured environment prefix; do not prepend `dev/` or `prod/` inside the logical key because current dispense and reference constraints require the existing key shape. Canonical serialization and SHA-256 calculation must remain identical between local and GCS storage.

Use conditional create semantics for immutable objects, verify already-existing objects before reuse, and verify byte length/hash and document format on reads. Preserve saved reference objects across imports and migration. Missing objects, corruption, denied access, and invalid configuration are distinct actionable failures. Avoid logging credential-bearing URLs or source connection details.

Do not add lifecycle deletion of referenced objects in this phase. Document retention, soft-delete settings, and backup/restore expectations for database rows and their objects together. All storage remains private; the existing Express sample API mediates chart access.

## 8. Cloud bootstrap and Docker transition

The initial browser-created resources are recorded in section 3, including Jacob's confirmation of the three databases and private bucket with managed environment folders. Reuse them rather than creating duplicate resources. Validate API availability, the supplied `postgres` login, and effective service-account access during implementation preflight. Document service-account bindings and private-file configuration without requiring new SQL users or changes to existing administrator privileges.

Supply bootstrap/check commands or scripts that:

- Establish schema ownership using the supplied `postgres` app/migration login, and verify that commands select the intended environment without requiring another SQL user.
- Configure or document service identities and managed-folder IAM, and verify GCS access boundaries independently of the administrator's SQL access.
- Run existing and new Drizzle migrations against the explicitly selected empty database using the supplied `postgres` login.
- Check SQL connectivity plus a bounded GCS write/read round trip in a designated check path without touching production captures.
- Report non-secret configuration and actionable missing-access errors.

Use the in-process Cloud SQL connector and authenticated GCS client for the normal local workflow. Replace Docker-first README/npm setup with private-file configuration, migration, and startup steps. Docker Compose and the standalone Cloud SQL Auth Proxy may remain explicitly optional tools; no normal app, import, migration, or cloud-test command may depend on Docker, a running external proxy, or an interactive personal login.

Do not automatically copy the local database into production. Production receives schema migrations only. Development may receive explicit sample imports or selected useful local records. Any transfer of existing records must include their immutable trace/reference objects, preserve IDs where required, and verify object hashes and foreign-key integrity. Back up the local database and trace directory together before a transfer. Keep the source database/volume/files until validation is complete.

Local SQL and GCS configuration must be recoverable for rollback. Stop writers during any selected data cutover and record which environment is authoritative. Never run a volume deletion or data cleanup merely as part of switching the default workflow.

## 9. Compatibility and validation

- Preserve the current `/api/pumps`, pump/dispense lookup, paginated history, trace samples, and reference endpoints and their existing response fields. Add metadata without renaming fields or changing ID/decimal/timestamp semantics.
- Preserve pump discovery's latest-dispense behavior and the `getPump`/`getDispenses` contract used by `ui2` URL restoration. Existing profile selection and reference comparisons must still work.
- Run schema upgrades on both an empty database and a representative pre-change database. Existing fixture imports, saved references, and sample retrieval must survive.
- Test the pinned bridge bundle, incomplete-header captures, blank channels, diagnostics, malformed metadata, serial mismatch, counter reset, duplicate retries, concurrency, and conflicting recaptures.
- Test the GCS adapter's conditional writes, duplicate reuse, integrity verification, error propagation, and environment prefix handling. Unit tests must not need live cloud credentials.
- Run the existing API integration suites against a dedicated test database and test storage. Ordinary `npm test` alone does not cover these suites. Live smoke tests must identify the target and clean up only their own objects/records.
- Verify dev/test command guards reject production database targets and scoped GCS identities cannot access production objects. SQL permission denial is not an acceptance criterion with the requested `postgres` login. Confirm normal startup, imports, and migrations use the selected store without a hidden local fallback.
- Verify startup on a fresh machine/environment using only the environment's private files and npm dependencies, with no gcloud credentials or external proxy. Test relative/absolute key paths, missing/wrong-environment credentials, asynchronous database initialization, and connector cleanup.
- Validate a complete bridge import through the current UI; after the UI branch is actually integrated, validate sidebar pump selection and refresh/URL restoration against the same read API. Do not claim compatibility solely from a conflict-free Git merge.

## 10. Completion and handoff

The work is complete when a developer can start the portal using its private environment files without Docker, gcloud login, or a separately running proxy, ingest the pinned bridge bundle into development, view its exact traces, and create/read a stable saved reference; production is initialized without fixtures; tests use guarded test targets and scoped GCS access; and cloud setup/cutover instructions are reproducible. Document the shared administrator's SQL access accurately.

Prepare a non-secret handoff for Justus containing project/region, instance connection name, database names, selected database username and its privilege scope, bucket and prefixes, service account identity, ingestion/normalization instructions, and tested connection examples. Deliver passwords or keys through the agreed private mechanism, separately from this documentation. Cloud SQL Client permission and effective database access must both be verified before claiming writer access is ready.

## 11. Setup references

- [Cloud SQL browser quickstart](https://docs.cloud.google.com/sql/docs/postgres/create-query-database)
- [Create databases](https://docs.cloud.google.com/sql/docs/postgres/create-manage-databases)
- [Cloud SQL Node.js connector](https://github.com/GoogleCloudPlatform/cloud-sql-nodejs-connector)
- [Application Default Credentials and credential files](https://docs.cloud.google.com/docs/authentication/application-default-credentials)
- [Optional Cloud SQL Auth Proxy](https://docs.cloud.google.com/sql/docs/postgres/connect-auth-proxy)
- [Cloud SQL users and roles](https://docs.cloud.google.com/sql/docs/postgres/create-manage-users)
- [Create a private GCS bucket](https://docs.cloud.google.com/storage/docs/creating-buckets)
- [Create managed folders](https://docs.cloud.google.com/storage/docs/creating-managing-managed-folders)
- [Storage IAM roles](https://docs.cloud.google.com/storage/docs/access-control/iam-roles)
- [Service account key guidance](https://docs.cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys)
