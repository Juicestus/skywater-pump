# SkyWater Pump Portal

## Current status

The React frontend is a demo with mock charts and a placeholder login. The Express
backend connects to PostgreSQL using Drizzle. Pump, dispense, and native trace read
APIs, database migrations, and a development sample importer are implemented. Production
pump data will come through the Entegris bridge as polled streams. Bridge
collection and frontend integration remain to be built. The database trace format
stores decoded measurements independently of their input source.

`bridge/Docs/SampleProfile.csv` is an example vendor export for understanding the
measurements and seeding development data. CSV is not the pump interface. Its file
metadata and raw contents are isolated from the domain records and public API.
The sample importer's transactions and file deduplication do not define how bridge
ingestion will work; that design awaits actual bridge responses.

## Local development

Use Node.js 22.12+ and npm. Docker Desktop is an optional way to run PostgreSQL
on a developer's computer. The app itself runs directly in Node.js and connects
to any reachable PostgreSQL server through settings. Docker is not required on
the eventual deployment computer.

From the repository root:

```bash
git submodule update --init --recursive
npm install
cp server/.env.example server/.env
npm run db:local:up
npm run db:migrate
npm run db:seed
npm run dev
```

The frontend normally opens at http://localhost:5173. The server defaults to port
5000; change `PORT` in `server/.env` if another application uses that port.
`GET /api/health` checks the HTTP server and `GET /api/health/db` checks the live
database connection (returns HTTP 503 when unavailable).

The optional local database uses PostgreSQL 18, listens only on
`127.0.0.1:5432`, and keeps data in a Docker volume. `npm run db:local:down`
stops it without deleting the volume. Override `LOCAL_POSTGRES_PORT` or
`LOCAL_POSTGRES_PASSWORD` when starting it if necessary, and update
`server/.env` to match. Changing the password setting does not change the
password in an already initialized database volume.

The client demo can still run on its own with `npm run dev -w client`.

## Application database settings

Copy `server/.env.example` to `server/.env`, or set environment variables directly:

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL, including host, port, database, user, and password. |
| `DATABASE_POOL_MAX` | Maximum server database connections; defaults to 10. |
| `PORT` | HTTP server port; defaults to 5000. |
| `CLIENT_URL` | Allowed frontend origin; defaults to http://localhost:5173. |

The server reads `server/.env` regardless of its working directory. Process
environment variables override the file. Keep `.env` private; only the example
settings are committed. Use URL-encoded credentials when they contain special
characters. For a remote database, use the provider's connection settings and TLS
parameters in `DATABASE_URL` (for example `sslmode=verify-full`, with
`sslrootcert` if a private CA is required).

To use an existing local, on-premises, or cloud PostgreSQL server, set
`DATABASE_URL`, run `npm run db:migrate`, and start the app. None of the app's
startup or migration commands invoke Docker.

```bash
npm run build
npm run start -w server
```

## Schema and migrations

The schema is defined in `server/src/db/schema.ts`. Domain tables are `pump`,
`pump_status`, `alarm_event`, `dispense`, `dispense_trace`, and
`dispense_trace_object`. Measurements and reported reference
values are queryable columns. A dispense can be recorded and queried without any
file, export header, hash, or CSV data. `recordedAt` is when the record was saved;
`triggeredAt` is when the pump action occurred.

The separate `sample_profile_export` table retains development example files and
their provenance. Its header and trace text reproduce the original UTF-8 export;
no application compression is used. It has no public API and is not required for
native traces. CSV is an optional development adapter; bridge data does not need
to become CSV.

Each native `dispense_trace` describes one channel: a stable `channelKey`, its
`unit`, `valueKind` (`measurement`, `code`, or `bitfield`), sample count, and timing.
Offsets are milliseconds relative to the dispense trigger and may be negative.
Regular series store `startOffsetMs` and `sampleIntervalMs`; irregular series use
explicit offsets and a null interval. Channels may have different timing and
sample counts; the database does not impose a particular firmware's channel list.

Each dispense points to one immutable, versioned JSON object containing all of
its channels and sample arrays. `dispense_trace_object` stores its object key,
SHA-256 checksum, byte length, and format version; `dispense_trace` contains only
channel metadata. The samples live outside PostgreSQL. The local adapter writes
under `server/data/trace-objects` by default; set `TRACE_OBJECT_DIR` in
`server/.env` or the process environment to change it. Relative paths resolve
against `server/`, regardless of the launch directory. This requires no Docker
or cloud account. `TraceObjectStore` is the boundary for a future S3/GCS adapter;
no cloud adapter is implemented yet.

The object format is independent of CSV and bridge protocols: decimal values
are strings, missing values are null, and channels carry regular or explicit
timing. No application compression is used. Summary and channel-list endpoints
read PostgreSQL only. Sample requests read and verify the whole local object,
then return the requested channel/page as ordinary JSON. Pagination limits the
response size; it does not currently limit object-file reads or parsing.

`saveNativeTraces(db, dispenseId, channels, store)` in `server/src/db/traces.ts`
saves all decoded channels of one dispense together. `insertNativeTraces` accepts
an existing database transaction. These are persistence helpers, not a bridge
polling or ingestion pipeline. They validate finite decimal values, code/bitfield
integers, positive intervals, and strictly increasing explicit offsets. A
completed dispense object cannot be silently replaced or appended to; future
collection must assemble it before saving. Polling, assembly, retry, and
checkpoint behavior remain undecided.

Objects are published atomically and durably before their database references
commit. Checksums detect missing or corrupted data on reads. A failed transaction
or a deleted dispense may leave an unreferenced object; automatic object deletion
is deliberately absent because content-addressed objects may be shared by
several records. Back up the object directory together with PostgreSQL. Restoring
only the database does not restore trace samples.

Stop the server before running `npm run db:migrate`. That command applies SQL
migrations and externalizes existing numeric trace chunks, preserving trace IDs,
metadata, and exact decimal samples. It verifies object writes before removing
the legacy sample table. Failed writes/verifications retain the original samples
and can be retried with the same command. Use this command rather than calling
the Drizzle SQL migrator directly: the filesystem migration is part of the upgrade.

All profiles use the same dispense tables; there are no separate reference-profile
tables. Reference measurements remain on the dispense record.
`numeric` measurement fields return decimal strings to preserve precision.

```bash
npm run db:generate  # Generate SQL after changing the TypeScript schema
npm run db:migrate   # Apply reviewed migrations to the configured database
npm run db:check     # Verify database connectivity
npm run db:studio    # Inspect the configured database with Drizzle Studio
```

Commit schema changes and generated migration files together. Migrations run
explicitly rather than automatically at app startup, and also work with existing
PostgreSQL servers. Generating migrations does not require a running database.

## Seed development data from an example export

Initialize the bridge submodule if it is not already available:

```bash
git submodule update --init --recursive
npm run db:seed
```

`db:seed` imports `bridge/Docs/SampleProfile.csv`. This is a development utility,
not the production collection path. For another example vendor export:

```bash
npm run db:import -- "/absolute/path/to/profile.csv"
```

The sample importer validates the file, then saves the pump, summary, native
channels, and example export in one transaction. An exact repeat is skipped.
A different file with the same pump,
cycle, and trigger time is rejected without overwriting the stored event. Trigger
time is part of the identity because cycle counters can reset. Importing history
does not overwrite an existing pump's current installation or create fabricated
live status readings. Export-specific provenance, hashes, and unknown header fields
remain in `sample_profile_export`; cycle and reference measurements populate domain
columns. The adapter also converts recognized example channels into native numeric
traces with their units and actual timing. An exact repeat can backfill an older
development record with no native channels, without replacing existing channels.
The bridge collector will have its own ingestion logic.

## Database read API

All routes below are read-only. They query PostgreSQL directly; they do not poll
NCS, ingest data, or depend on the frontend. Use IDs returned by the list endpoints.

| Route | Response |
| --- | --- |
| `GET /api/pumps` | Paginated pump identity and installation information, ordered by ID ascending. |
| `GET /api/pumps/:pumpId` | One pump's stored metadata, excluding connection configuration. |
| `GET /api/pumps/:pumpId/dispenses` | Paginated dispense summaries, newest trigger time first, then ID descending. |
| `GET /api/dispenses/:dispenseId` | Stored dispense metadata, timing, measurements, reference values, recording time, and native trace metadata in `traces`. |
| `GET /api/dispenses/:dispenseId/traces` | Native channel metadata in `{ "items": [...] }`; no sample arrays. |
| `GET /api/dispenses/:dispenseId/traces/:traceId/samples` | A bounded page of sample values and offsets for that channel. |

Pump and dispense-history lists return `{ "items": [...], "nextCursor": "123" }`.
`nextCursor` is `null` when there are no more results. These two routes accept `limit` (default 50,
maximum 200) and `cursor`. For the next page, pass the returned `nextCursor` as
`cursor`; keep the same pump and date filters. Pagination uses database keys
rather than offsets, including an ID tie-breaker for equal trigger times.

Dispense history also accepts `from` (inclusive) and `to` (exclusive). Supply full
ISO timestamps with a timezone, for example `2026-04-20T00:00:00Z`, with up to
three fractional-second digits. URL-encode `+` in positive timezone offsets.
An existing pump without dispenses returns an empty list.

History contains IDs, cycle and reference cycle numbers, trigger time, recipe,
pressure/flow match percentages, motor volume, average dispense pressure, and
cycle duration. Retrieve the detail endpoint for all stored summary fields.
Neither endpoint reads the development export table or returns CSV provenance.

Measurement decimals are JSON strings, preserving PostgreSQL `numeric` precision.
Dates are UTC ISO strings; absent values are `null`. These endpoints expose stored
records, not fabricated live status readings. The trace endpoints return domain
data and never read CSV text, source headers, file hashes, or export metadata.
Original-file downloads are not exposed.

Trace sample requests accept `startIndex` (zero-based, default 0) and `limit`
(default 1000, maximum 4096). Responses contain `trace` (channel metadata),
`startIndex`, `offsetsMs` (decimal strings), `values` (decimal strings or null), and
`nextStartIndex`. The arrays are aligned: each value belongs to the offset at the
same position. Pass `nextStartIndex` to get the next page; it is null at the end.
An index at or beyond the sample count returns empty arrays. A dispense without
native traces has an empty metadata list. Trace IDs are checked against their
parent dispense; they cannot be used under a different dispense URL.

Invalid IDs, limits, cursors, date ranges, repeated parameters, and unknown query
parameters return HTTP 400 with `{ "message": "..." }`. Missing pumps, dispenses,
traces, and routes return HTTP 404. Unexpected database or object-storage failures return HTTP 500
without exposing connection details.

## Validation

```bash
npm test
npm run build
```

Integration tests use a separate PostgreSQL database. For the optional local
Docker setup, create it once and run:

```bash
docker compose -f compose.local.yml exec -T postgres createdb -U skywater skywater_test
TEST_DATABASE_URL=postgresql://skywater:skywater_dev@127.0.0.1:5432/skywater_test npm run test:integration
```

These tests apply migrations, verify exact development export preservation, duplicate and
concurrent imports, transaction rollback, cycle-counter reuse, database
constraints, and the database health endpoint. They also exercise the read APIs,
pagination with timestamp ties and microsecond precision, date filters, decimal
measurements, records without any CSV fixture, and HTTP error responses. Native
trace tests cover exact object data, regular/irregular timing, missing values,
sample pagination, concurrent immutable writes, corruption/missing-object errors,
transaction rollback, reference cascades, and concurrent development backfills. A migration
test verifies that existing example exports and recording times survive separation
from the domain tables; another verifies that native sample migration keeps the
original database data on storage failures and can safely retry. Test files run
sequentially because the rollback test temporarily installs a database trigger.
They remove their own test records and use temporary object directories.

## Description

During photolithography, front-end and back-end pumps work together, but they run on separate software systems that do not communicate with each other. This project delivers a React, Express, Node.js, and PostgreSQL web portal that aggregates pump data into one accessible database, allowing maintenance staff to use information that was previously difficult to access.

This project combines full-stack development, database design, systems integration, and industrial data in a real wafer-manufacturing enviornment.


## Design documentation

- [Proposed pump data model and ERD](docs/database/README.md) — draft for discussion; includes the diagram and Python generator.

## Team

| Role              | Name                  | Email                                    |
| ---               | ---                   | ---                                      |
| Team Member       | Justus Languell       | <justus@tamu.edu>                        |
| Team Member       | Jacob Daniels         | <jrd5235@tamu.edu>                       |
| Team Member       | Owen Cai              | <billert@tamu.edu>                       |
| Team Member       | Junseok Kim           | <kjs@tamu.edu>                           |
| SkyWater Lead     | Carson Laughery       | <carson.laughery@skywatertechnology.com> |
| SkyWater Sponsor  | Raul Montano          | <raul.montano@skywatertechnology.com>    |
| Professor         | Dr. Tracy Hammond     | <hammond@tamu.edu>                       |
| TA                | Fatemeh Mirhosseini   | <fatemeh.mirhosseini@tamu.edu>           |
