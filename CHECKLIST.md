# Cloud migration implementation checklist

Implement [SPEC.md](SPEC.md) on `gcpmig` in approximately five reviewable commits. The branch was created from refreshed `master` at `23cd807`. Each group includes its own relevant validation; the last group adds cloud and end-to-end verification. Implementation progress and verification are recorded below. Resource details are in SPEC section 3; live evidence and outstanding blockers are in [docs/cloud-verification.md](docs/cloud-verification.md).

Jacob has reported the project `skywater-pump` (`535097037193`) and Cloud SQL instance `skywater-pump:us-central1:skywater-pump` running PostgreSQL 18.6. He has confirmed databases `skywater_dev`, `skywater_prod`, and `skywater_test`, plus bucket `skywater-pump-pump-data` in `us-central1` with Uniform access, public access prevention, and managed folders `dev/`, `prod/`, and `test/`. These details no longer need confirmation. The supplied `skywater-dev` JSON key is stored in ignored `server/secrets/skywater-dev.json`, alongside `dev.env` with the supplied `postgres` credentials. The private active `server/.env` now selects cloud development; the previous local configuration is retained in ignored `server/secrets/local-before-cloud.env`. Jacob explicitly chose the existing administrator for app access and migrations, with no extra SQL users or migration credential file. SQL credentials therefore do not enforce separation between databases. Application changes and SQL/storage verification are complete. Environment-scoped IAM, bucket recovery visibility and browser acceptance remain open as detailed below.

## Commit 1 — Support bridge metadata in the database

Suggested subject: `Add bridge pump and dispense metadata contracts`

- [x] Continue on the prepared `gcpmig` branch; verify the recorded portal/UI baselines and pin representative bridge fixtures from commit `8122fd5` without silently changing the submodule.
- [x] Define a complete mapping for all 20 pump and 37 dispense source fields, including generated IDs, serial-number lookup, source timestamps, and the existing reference-ready-pressure alias.
- [x] Add the pump observation/clock/diagnostic fields and the dispense capture, phase-index, volume, recipe, quality, and raw-object metadata with appropriate nullable types and JSONB validation.
- [x] Generate an additive Drizzle migration and metadata snapshots; preserve legacy records, current uniqueness constraints, existing measurements, and reference relationships.
- [x] Implement bridge-specific metadata parsing that preserves units, nulls, collection time, and diagnostic structures while rejecting invalid identities and contradictory values.
- [x] Preserve existing read/write API shapes and private-field filtering; ensure new JSON fields validate correctly and raw source data cannot expose connection details through API responses.
- [x] Validate migrations on empty and pre-change databases and add focused metadata/contract tests, including incomplete headers, clock fields, generated IDs, and counter resets.

Verification: pinned all three source captures and manifest; metadata contract tests (4) and server TypeScript build pass. Live migration verification subsequently passed on empty dev/prod and a representative pre-change test schema, preserving decimal/null legacy samples and an existing saved reference.

## Commit 2 — Add GCS storage and consistent environment configuration

Suggested subject: `Store immutable trace objects in GCS`

- [x] Add the GCS dependency and shared validated environment configuration, including database connection mode/settings, credential-file path, store selection, bucket, and prefix; keep example secrets as placeholders.
- [x] Implement a GCS `TraceObjectStore` using the existing canonical JSON encoding, SHA-256 references, conditional creation, duplicate verification, and read integrity checks.
- [x] Keep logical keys as `traces/<sha256>.json`; apply environment/run prefixes in the adapter and preserve compatibility with dispense and saved-reference constraints.
- [x] Add one store factory and wire it into API startup, trace helpers, migrations, legacy externalization, import scripts, and checks; cloud errors must never silently select local storage.
- [x] Support private raw-capture uploads and bounded object reads within the selected environment, using immutable capture identities and rejecting path/prefix escapes.
- [x] Load private-file credentials before client creation, resolve key paths against the server directory, add the private key directory to ignore rules, and keep secrets out of frontend bundles/logs; retain explicit local test storage.
- [x] Test local/GCS serialization parity, duplicate and concurrent writes, missing/corrupt objects, denied access, and prefix isolation without requiring cloud access for unit tests.

Verification: 18 server unit tests and TypeScript build pass. GCS tests exercise the actual adapter against an injected Google client, including 412 races, 403/404 propagation, bounded reads, corruption and canonical local parity. Live SQL preflight connects as postgres to skywater_dev. Live checks confirmed development round trips but failed the production read-denial check; see the IAM blocker below.

## Commit 3 — Ingest bridge bundles into chart-ready records

Suggested subject: `Import bridge captures and normalize waveform traces`

- [x] Add a bridge CSV adapter using JSON identity metadata; preserve every supported channel's units, exact decimal values, blank samples, and negative pre-trigger timestamps.
- [x] Validate the JSON/CSV agreement and sample boundaries, including the pinned 2,145-sample fixture and additional captures with different lengths or incomplete headers.
- [x] Add an explicit ingestion command/service function for local bundles and configured GCS sources; archive raw JSON/CSV and return useful ingestion results.
- [x] Resolve/upsert pumps by serial number using observation time, preserve dispense identity and collection time, and publish normalized objects plus trace metadata transactionally without dangling references.
- [x] Make identical retries and concurrent imports idempotent; report different contents for an existing materialized capture as a conflict and preserve all existing saved reference objects.
- [x] Provide reconciliation for direct bridge SQL/GCS uploads that lack normalized traces; document the required normalization step and make pending/failed trace behavior explicit through the existing API.
- [x] Exercise ingestion through the read/reference APIs, covering nulls, blank channels, diagnostics, invalid paths, rollback/retry, counter resets, conflicts, and stable reference snapshots.

Verification: 22 server unit tests and build pass, including three pinned captures, a short incomplete-header capture, decimal/null/code validation, JSON/CSV disagreements and symlink/path escapes. Bridge API integration now passes against the guarded Cloud SQL/GCS test target, including concurrency, conflicts, reconciliation and stable saved references.

## Commit 4 — Connect to Cloud SQL in code and configure access

Suggested subject: `Add Cloud SQL connector and private-file authentication`

- [x] Add the Node Cloud SQL connector to the shared database factory, using the recorded instance name and private-file credentials; adapt async initialization and close both pool/connector in the app, imports, migrations, checks, and tests.
- [x] Document initialization with the supplied `postgres` login for app access and migrations; establish schema ownership and explicit environment selection without provisioning extra SQL users.
- [ ] Configure/document environment-scoped service accounts, Cloud SQL Client access, managed-folder grants, and private JSON/.env bundles for the app/bridge; accurately document the administrator's broad SQL access.
- [x] Add environment-target checks and cloud preflight checks for SQL connectivity and a bounded GCS round trip; verify GCS permission boundaries and command target guards without claiming SQL isolation for `postgres`.
- [x] Update npm/README and example configuration using the confirmed resource names so normal startup needs only npm dependencies and private files; keep direct PostgreSQL/tooling paths explicit and make Docker, gcloud login, and a standalone proxy optional.
- [x] Initialize the empty dev/prod/test databases through migrations using the supplied `postgres` login; keep fixtures and seed/reset commands out of production and record backup/recovery settings.
- [x] Test effective SQL/object access, migration ownership, target guards, missing or wrong credentials, connector cleanup, and startup without personal gcloud credentials or an external proxy.


Verification: all three Cloud SQL databases migrated using the existing postgres administrator; no SQL users or privileges changed. The empty/pre-change upgrade check preserved exact samples and saved references. Connector cleanup and configuration unit tests pass. Development GCS round trip passes. IAM isolation is blocked: the dev identity can read production objects and cannot inspect project/bucket IAM. Test/prod identities, bucket recovery metadata and the console cost estimate remain unverified.

## Commit 5 — Verify cloud operation and document the cutover

Suggested subject: `Validate cloud ingestion and document the storage cutover`

- [x] Run the existing unit suites and production build, then run API integration and GCS smoke tests against explicitly confirmed test resources with cleanup limited to their own data.
- [ ] Demonstrate a real bridge bundle flowing through GCS, Cloud SQL, paginated sample APIs, Profiling, and saved references, including exact sample/time/unit checks and a repeat import.
- [x] Verify private-file startup on a fresh machine/environment and confirm the app, ingestion, example imports, and migration/externalization use the intended cloud targets without gcloud login, an external proxy, or unnoticed local trace files.
- [ ] Recheck the current UI branch's API assumptions and file overlap; validate a temporary integration with its latest changes for sidebar selection and URL restoration without prematurely merging it into `master`.
- [x] Prepare and verify paired local database/trace backups; if existing records are selected for transfer, copy their objects and validate hashes, IDs, counts, references, and rollback while retaining the originals.
- [ ] Confirm production is clean of development fixtures, verify command target guards, GCS permission boundaries, and backup/recovery configuration, and record any live-cloud checks that remain blocked rather than marking them complete.
- [ ] Finish the cloud startup, migration, ingestion, reconciliation, and rollback instructions; prepare Justus's non-secret connection/access handoff and deliver any credentials separately through the agreed mechanism.

Verification: unit and API suites and both production builds pass; final counts below. A clean npm install with only private files connected, migrated, imported and served cloud data. A dev fixture and saved reference are retained and repeat import is idempotent. Local backup restore/count/hash checks passed; no local data was transferred. Production remains schema-only. Temporary ui2 build/client tests pass with no file overlap; live browser checks remain pending at Jacob's explicit request. Startup, reconciliation, rollback and Justus's non-secret handoff are documented; credential distribution is deferred to the agreed private mechanism.

Open acceptance items remain unchecked when they include browser interaction, environment-scoped IAM/recovery verification, or private credential delivery. SQL/GCS round trips passing do not imply those items passed.

Final automated results: **13 client unit tests, 25 server unit tests, 21 Cloud SQL/GCS API integration checks**, all passing; client/server production builds pass. Temporary ui2 integration: 13 client tests and build pass. The final API run cleaned 25 objects from its unique test prefix and left no test pump/dispense/reference rows. Live production import/bridge/test commands reject before mutation.
