# SkyWater Pump Portal

## Current status

The React frontend is a demo with mock charts and a placeholder login. The Express
backend now connects to PostgreSQL using Drizzle. The database schema, migrations,
vendor CSV importer, and database read APIs are implemented. Pump collection and
connecting the frontend to these APIs are still to be built.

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

The schema is defined in `server/src/db/schema.ts`. It contains `pump`,
`pump_status`, `alarm_event`, `dispense`, and `dispense_trace`. Summary
measurements and reported reference values are queryable columns. Each trace is
one uncompressed CSV text record, stored separately so summary queries do not
load thousands of samples. Its header is retained separately; concatenating the
header and trace reproduces the original UTF-8 export. No application compression
or per-sample tables are used. PostgreSQL may manage large text values internally.

All profiles use the same dispense tables; there are no separate reference-profile
tables. Historical metadata is retained on each dispense, even if a pump moves.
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

## Import a dispense profile

Initialize the bridge submodule if it is not already available:

```bash
git submodule update --init --recursive
npm run db:seed
```

`db:seed` imports `bridge/Docs/SampleProfile.csv`. For another vendor export:

```bash
npm run db:import -- "/absolute/path/to/profile.csv"
```

The importer validates the file, then saves the pump, summary, and full trace in
one transaction. An exact repeat is skipped. A different file with the same pump,
cycle, and trigger time is rejected without overwriting the stored event. Trigger
time is part of the identity because cycle counters can reset. Importing history
does not overwrite an existing pump's current installation or create fabricated
live status readings. The importer preserves unknown header fields and both the
cycle and reference summary values.

## Database read API

All routes below are read-only. They query PostgreSQL directly; they do not poll
NCS, ingest data, or depend on the frontend. Use IDs returned by the list endpoints.

| Route | Response |
| --- | --- |
| `GET /api/pumps` | Paginated pump identity and installation information, ordered by ID ascending. |
| `GET /api/pumps/:pumpId` | One pump's stored metadata, excluding private connection settings. |
| `GET /api/pumps/:pumpId/dispenses` | Paginated dispense summaries, newest trigger time first, then ID descending. |
| `GET /api/dispenses/:dispenseId` | Complete stored dispense summary, reference measurements, source metadata, `traceAvailable`, and `sampleCount`. |
| `GET /api/dispenses/:dispenseId/trace` | JSON containing `dispenseId`, `sampleCount`, `sourceHeaderCsv`, and `traceCsv`. |
| `GET /api/dispenses/:dispenseId/trace.csv` | Download of the original CSV, reconstructed from its stored header and trace. |

Lists return `{ "items": [...], "nextCursor": "123" }`. `nextCursor` is `null`
when there are no more results. Both list routes accept `limit` (default 50,
maximum 200) and `cursor`. For the next page, pass the returned `nextCursor` as
`cursor`; keep the same pump and date filters. Pagination uses database keys
rather than offsets, including an ID tie-breaker for equal trigger times.

Dispense history also accepts `from` (inclusive) and `to` (exclusive). Supply full
ISO timestamps with a timezone, for example `2026-04-20T00:00:00Z`, with up to
three fractional-second digits. URL-encode `+` in positive timezone offsets.
An existing pump without dispenses returns an empty list.

History contains IDs, cycle and reference cycle numbers, trigger time, recipe,
pressure/flow match percentages, motor volume, average dispense pressure, and
cycle duration. Full trace text and source metadata are excluded from history;
retrieve a dispense's details or trace separately. A stored summary without a
trace returns `traceAvailable: false` and `sampleCount: null`.

Measurement decimals are JSON strings, preserving PostgreSQL `numeric` precision.
Dates are UTC ISO strings; absent values are `null`. Trace JSON contains raw CSV
text, not parsed chart points. CSV downloads preserve the source file's UTF-8
bytes and line endings. These endpoints expose stored records, not fabricated
live status readings.

Invalid IDs, limits, cursors, date ranges, repeated parameters, and unknown query
parameters return HTTP 400 with `{ "message": "..." }`. Missing pumps, dispenses,
traces, and routes return HTTP 404. Unexpected database failures return HTTP 500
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

These tests apply migrations, verify exact trace retrieval, duplicate and
concurrent imports, transaction rollback, cycle-counter reuse, database
constraints, and the database health endpoint. They also exercise the read APIs,
pagination with timestamp ties and microsecond precision, date filters, decimal
measurements, exact CSV downloads, and HTTP error responses. Test files run
sequentially because the rollback test temporarily installs a database trigger.
They remove their own test records.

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
