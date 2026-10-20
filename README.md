# SkyWater Pump Portal

## For DB-UI Demo Only

The client is a React demo. The Profiling page and sidebar pump picker read pumps
and dispenses from the backend API (PostgreSQL/Drizzle) on demand. Pump searches
and history are paginated; selecting a profile downloads all points of each selected
trace. Errors appear beside the affected picker or profile. Open `?demo=1` to use
explicitly labeled mock data. The Status, Confirm, and Export Data pages are not connected yet, and live
Entegris collection through the bridge remains to be implemented.

### Prerequisites

- **Node.js 20.19+ or 22.12+**
- npm (comes with Node)
- **Docker Desktop**, only for the local database (see [Backend development](#backend-development))

### Quick start (mock data only)

1. Install dependencies from the repo root:
   ```bash
   npm install
   ```

2. Start the client:
   ```bash
   npm run dev -w client
   ```

3. Open **http://localhost:5173/?demo=1** (or add `?demo=1` to the URL shown).
   Demo mode uses built-in sample data without a backend.

To see real data from the database, follow [Backend development](#backend-development)
instead, which starts the client and server together.

## Backend development

After installing dependencies, configure the server and start it with the client:

```bash
cp server/.env.example server/.env
npm run db:local:up
npm run db:migrate
npm run dev
```

NOTE: If you already have a `server/.env` from an earlier version, re-copy it from `server/.env.example` or update it to match (`PORT=5001` and `DATABASE_URL`).

`db:local:up` uses Docker for a local development database. To use an existing
PostgreSQL server, set `DATABASE_URL` in `server/.env` and skip that step.
Docker is not required on the deployment computer. Stop the server before running
migrations. The API defaults to port 5001 (macOS AirPlay Receiver uses 5000).

Optionally initialize the bridge submodule with `git submodule update --init --recursive`
and run `npm run db:seed` to load the example CSV. Production data will come through
the bridge. Trace samples are local files under `server/data/trace-objects`
(configurable with `TRACE_OBJECT_DIR`); back them up together with PostgreSQL.

To add custom demo records through the API, use the standard-library Python CLI:

```bash
python3 scripts/demo_data.py pump --serial DEMO-001 --name 'Demo pump' --chemical NEG
# Use the returned pump ID:
python3 scripts/demo_data.py dispense --pump-id 1 --cycle 101 --phase 90
```

See [demo data and write API](docs/demo-data.md) for waveform options, multiple
channels, status/alarm records, and arbitrary field input. Use Refresh in the
dispense history to see newly added records, or reopen a pump picker.

## Profiling data loading

The application shell opens immediately. Pickers request one page of up to 25
pump or chemical summaries and search on the server. Add new profile opens a
pump's recent dispense history; Older/Newer load one history page at a time.
Cycle-number searches can return multiple records after a pump counter resets.
The table uses global database dispense IDs and displays the pump cycle and
recording timestamp separately. Latest means newest `triggeredAt`, with database
ID breaking timestamp ties.

Profiling first selects one base dispense, using a pump's latest dispense or a
paged history lookup. Reference profiles are added afterward. Pump discovery
remains paged and searchable for a 200-pump fleet; it never downloads every pump's
history or samples. None of these discovery requests read trace sample files.

Only visible, selected profiles and enabled trace channels download samples.
Every original point is fetched through all sample pages, including decimal
strings, null readings, and original regular or irregular time offsets. No
downsampling or point limit is applied to a selected trace. Plotting uses the
original timestamps rather than resampling onto a regular grid. Failed or
incomplete traces show a local error and can be retried while other profiles
remain usable. Chart axes, tooltips, and table readings use each trace's recorded
unit. Different units use separate scales; missing units are labeled explicitly.
No unit conversion or normalization is applied. Hiding/removing a profile or
disabling a channel cancels unused requests and releases its samples. Requests
are deduplicated while active, at most six HTTP reads run together, and inactive
query data is released.

Read API additions (all discovery endpoints keep page-size limits):

| Route | Query / response |
| --- | --- |
| `GET /api/pumps` | `q` searches serial/name literally; `chemical` filters the UI chemical grouping; `hasDispenses=true` skips pumps without history. Each pump includes nullable `latestDispense` identity/timestamp metadata. Existing `limit`/`cursor` pagination is unchanged. |
| `GET /api/chemicals` | Distinct chemical names with `q`, `limit`, and an opaque text `cursor`; returns `{items, nextCursor}`. Grouping uses resist name, then fluid name, then `Unknown`. |
| `GET /api/pumps/:id/dispenses` | Adds optional `cycleNumber`; returns every matching record through the existing cursor pages, newest timestamp first. |

Existing dispense detail/trace metadata and paginated raw-sample endpoints remain
available. Sample pagination limits each response, never the number of points
loaded for a selected trace. The current file store still reads and verifies the
whole dispense object for each sample page; it does not support partial file reads.

## Portal comparison references

Profiling opens with just a **Base dispense** pump picker. Selecting a pump uses its
latest stored dispense; **Browse** selects an older one. Once a base is chosen,
add any stored dispense as reference A, B, and so on.
The page uses a plain table, the existing chart, and compact selection controls.

The saved-reference library and save controls are not exposed in the UI. Backend
endpoints for named references and immutable versions remain available. Reference
uploading is not supported. All selected
traces keep every original point and timestamp. The base and reference rows retain
their original pump-reported DC and reference cycles. Comparison choices live only
in the current page and clear on reload.

Run `npm run db:migrate` to create the reference tables, and include the complete
`TRACE_OBJECT_DIR` directory in database backups.

See [reference behavior, storage, and endpoints](docs/parallel-reference-system-notes/README.md).

## Description

During photolithography, front-end and back-end pumps work together, but they run on separate software systems that do not communicate with each other. This project delivers a React, Express, Node.js, and PostgreSQL web portal that aggregates this pump data into one accessible online database. This allows maintenance staff to use information that was previously difficult to access.

This project combines full-stack development, database design, systems integration, and industrial data in a real wafer-manufacturing environment.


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
